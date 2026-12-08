import { scheduledPairs, immutable, sha, text } from './experiment.ts';
import type { FrozenShadowPlan, ShadowPlan, ShadowArm, CarrierThresholds } from './experiment.ts';
import { validateEvidence, summarize, runKey, runCost, resampleTaskClusters, interval, compareRatios, decimalRatio, approximateRatio } from './evaluation.ts';
import type { ShadowRun, ArmSummary, Ratio } from './evaluation.ts';

export type FailureCause='model'|'provider'|'harness_limit'|'carrier';
type ItemStatus='pass'|'fail'|'insufficient';
export interface ItemReview {reviewer:string;independentReviewDigest:string;criteria:{id:string;status:ItemStatus}[]}
export interface CarrierReview {
  digest:string;
  assessments:{caseId:string;arm:ShadowArm;outputDigest:string;reviews:ItemReview[]}[];
  failureAttributions:{caseId:string;arm:ShadowArm;cause:FailureCause;independentReviewDigest:string}[];
}
export interface ArmRuns {completed:number;censored:number;failed:number;unrun:number}
export type ClusterStatus='non_inferior'|'inferior'|'unresolved_review'|'insufficient_scored_runs'|'uninformative_baseline'|'repeat_noise_exceeds_cap'|'reviewer_disagreement';
export interface ReviewerComparison {reviewer:string;A:number[];B:number[];noiseItems:number|null;status:ClusterStatus}
export interface ClusterComparison {
  taskCluster:string;items:number|null;A:ArmRuns;B:ArmRuns;reviewers:ReviewerComparison[];
  agreement:{judged:number;agreed:number;kappa:number|null};status:ClusterStatus;
}
interface FourFold {bothPass:number;onlyA:number;onlyB:number;bothFail:number;unresolved:number}
interface LatencyTotals {completed:number;censored:number;totalMs:number}
interface PairArm {outcome:string;durationMs:number;costMicrounits:string|null}
export interface PairDifference {caseId:string;taskCluster:string;A:PairArm|null;B:PairArm|null;latencyDifferenceMs:number|null;costDifferenceMicrounits:string|null}
export interface CarrierEvaluation {
  scope:string;
  engineering:{complete:boolean;plannedRuns:number;observedRuns:number;missingRuns:number};
  arms:Record<ShadowArm,ArmSummary>;clusters:ClusterComparison[];
  quality:{strictPairs:FourFold;itemPairs:FourFold;itemDifference:number|null;itemDifferenceInterval:[number,number]|null};
  failures:{caseId:string;arm:ShadowArm;outcome:string;cause:FailureCause|null}[];
  pairs:PairDifference[];
  latency:{A:LatencyTotals;B:LatencyTotals;ratio:number|null;interval:[number,number]|null};
  cost:{knownItems:number;totalItems:number;coverage:'complete'|'insufficient';ratio:number|null;interval:[number,number]|null};
  migration:{decision:'observe'|'reject'|'eligible';reasons:string[]};
  limitations:string[];
}
interface PairRuns {taskCluster:string;A:ShadowRun|undefined;B:ShadowRun|undefined;difference:number|null}

export function evaluateCarrierComparison(frozen:FrozenShadowPlan<ShadowPlan<3>>,runs:ShadowRun[],review:CarrierReview):CarrierEvaluation {
  if(frozen.plan.version!==3)throw new Error('carrier comparison requires shadow plan version 3');
  if(!review||!Array.isArray(review.assessments)||!Array.isArray(review.failureAttributions))throw new Error('invalid carrier review');
  for(const row of review.assessments){
    // Two independent reviewers per output; a cluster counts only when both reach the same comparison.
    if(!Array.isArray(row.reviews)||row.reviews.length!==2||row.reviews[0]!.reviewer===row.reviews[1]?.reviewer)throw new Error('carrier review needs two independent reviewers');
    for(const item of row.reviews){
      text(item.reviewer,'reviewer');sha(item.independentReviewDigest,'independent review');
      if(!Array.isArray(item.criteria)||item.criteria.length<1||item.criteria.length>1000)throw new Error('invalid review criteria');
      for(const criterion of item.criteria){text(criterion.id,'criterion id');if(!['pass','fail','insufficient'].includes(criterion.status))throw new Error('invalid criterion status');}
      if(new Set(item.criteria.map(criterion=>criterion.id)).size!==item.criteria.length)throw new Error('duplicate review criteria');
    }
  }
  // The shared validator binds each reviewed output to one successful planned run and enforces run budgets and identities.
  const strictPass=(row:CarrierReview['assessments'][number])=>{const all=row.reviews.flatMap(item=>item.criteria);
    return all.every(item=>item.status==='pass')?true:all.some(item=>item.status==='fail')?false:null;};
  const {runMap,judgments}=validateEvidence(frozen,runs,{digest:review.digest,assessments:review.assessments.map(row=>({caseId:row.caseId,arm:row.arm,
    outputDigest:row.outputDigest,independentReviewDigest:row.reviews[0]!.independentReviewDigest,pass:strictPass(row)}))});
  const causes=new Map<string,FailureCause>();
  for(const row of review.failureAttributions){
    const key=runKey(row.caseId,row.arm),run=runMap.get(key);
    if(!run||!['failure','timeout','rejected'].includes(run.outcome)||causes.has(key)||!['model','provider','harness_limit','carrier'].includes(row.cause))throw new Error('invalid failure attribution');
    sha(row.independentReviewDigest,'failure attribution review');causes.set(key,row.cause);
  }
  const reviews=new Map(review.assessments.map(row=>[runKey(row.caseId,row.arm),row]));
  const clusters=new Map<string,ClusterComparison>(),panels=new Map<string,string>(),criteriaSets=new Map<string,string>(),unreviewed=new Set<string>();
  const scored=new Map<string,Map<string,{A:number[];B:number[];unresolved:boolean}>>(),votes=new Map<string,[string,string][]>();
  const failures:CarrierEvaluation['failures']=[],latency={A:{completed:0,censored:0,totalMs:0},B:{completed:0,censored:0,totalMs:0}};
  const strictPairs=emptyTable(),itemPairs=emptyTable(),pairs:PairRuns[]=[],differences:PairDifference[]=[];
  const schedule=scheduledPairs(frozen),t=frozen.plan.thresholds;
  for(const pair of schedule){
    const cluster=clusters.get(pair.taskCluster)??{taskCluster:pair.taskCluster,items:null,A:emptyRuns(),B:emptyRuns(),reviewers:[],agreement:{judged:0,agreed:0,kappa:null},status:'non_inferior' as ClusterStatus};
    clusters.set(pair.taskCluster,cluster);
    const byReviewer=scored.get(pair.taskCluster)??new Map();scored.set(pair.taskCluster,byReviewer);
    for(const arm of ['A','B'] as const){
      const key=runKey(pair.caseId,arm),run=runMap.get(key),side=cluster[arm];
      if(!run||run.outcome==='gap'){side.unrun++;continue;}
      if(run.outcome!=='success'){
        if(run.outcome==='timeout')side.censored++;else side.failed++;
        failures.push({caseId:pair.caseId,arm,outcome:run.outcome,cause:causes.get(key)??null});continue;
      }
      side.completed++;
      const row=reviews.get(key);
      if(!row){unreviewed.add(pair.taskCluster);continue;}
      const panel=row.reviews.map(item=>item.reviewer).sort().join('\n'),previousPanel=panels.get(pair.taskCluster);
      if(previousPanel!==undefined&&previousPanel!==panel)throw new Error('review panel differs within a task cluster');
      panels.set(pair.taskCluster,panel);
      for(const item of row.reviews){
        const ids=item.criteria.map(criterion=>criterion.id).sort().join('\n'),previous=criteriaSets.get(pair.taskCluster);
        if(previous!==undefined&&previous!==ids)throw new Error('review criteria differ within a task cluster');
        criteriaSets.set(pair.taskCluster,ids);cluster.items=item.criteria.length;
        const scores=byReviewer.get(item.reviewer)??{A:[],B:[],unresolved:false};byReviewer.set(item.reviewer,scores);
        if(item.criteria.some(criterion=>criterion.status==='insufficient'))scores.unresolved=true;
        else scores[arm].push(item.criteria.filter(criterion=>criterion.status==='pass').length);
      }
      const [first,second]=row.reviews.map(item=>new Map(item.criteria.map(criterion=>[criterion.id,criterion.status])));
      const pairsOfVotes=votes.get(pair.taskCluster)??[];votes.set(pair.taskCluster,pairsOfVotes);
      for(const [id,status] of first!)pairsOfVotes.push([status,second!.get(id)!]);
    }
    const a=reviews.get(runKey(pair.caseId,'A')),b=reviews.get(runKey(pair.caseId,'B'));
    const strict=(arm:ShadowArm,row:typeof a)=>runMap.get(runKey(pair.caseId,arm))?.outcome!=='success'?false:row?strictPass(row):null;
    tally(strictPairs,strict('A',a),strict('B',b));
    if(a&&b)for(const reviewer of a.reviews){
      const other=b.reviews.find(item=>item.reviewer===reviewer.reviewer)!,statusB=new Map(other.criteria.map(item=>[item.id,item.status]));
      for(const item of reviewer.criteria){const right=statusB.get(item.id);
        tally(itemPairs,item.status==='insufficient'?null:item.status==='pass',right===undefined||right==='insufficient'?null:right==='pass');}
    }
    // Latency totals and the ratio use the same pairs: both arms ran to an outcome. A timeout contributes its elapsed time as a
    // lower bound and censors the ratio; an unrun or missing arm leaves the ratio unknown.
    const pairRuns=(['A','B'] as const).map(arm=>runMap.get(runKey(pair.caseId,arm))),ran=pairRuns.every(run=>run!==undefined&&run.outcome!=='gap');
    if(ran)for(const [index,arm] of (['A','B'] as const).entries()){const run=pairRuns[index]!;latency[arm].totalMs+=run.durationMs;latency[arm][run.outcome==='timeout'?'censored':'completed']++;}
    const costs=pairRuns.map(run=>run?runCost(run):null),costA=costs[0]??null,costB=costs[1]??null;
    const side=(run:ShadowRun|undefined,cost:bigint|null)=>run?{outcome:run.outcome,durationMs:run.durationMs,costMicrounits:cost===null?null:cost.toString()}:null;
    differences.push({caseId:pair.caseId,taskCluster:pair.taskCluster,A:side(pairRuns[0],costA),B:side(pairRuns[1],costB),
      latencyDifferenceMs:ran&&pairRuns.every(run=>run!.outcome!=='timeout')?pairRuns[1]!.durationMs-pairRuns[0]!.durationMs:null,
      costDifferenceMicrounits:costA!==null&&costB!==null?(costB-costA).toString():null});
    pairs.push({taskCluster:pair.taskCluster,A:pairRuns[0],B:pairRuns[1],difference:null});
  }
  const compared=[...clusters.values()];
  for(const cluster of compared){
    const byReviewer=[...(scored.get(cluster.taskCluster)??new Map()).entries()].sort(([left],[right])=>left.localeCompare(right));
    cluster.reviewers=byReviewer.map(([reviewer,scores])=>{const result:ReviewerComparison={reviewer,A:scores.A,B:scores.B,noiseItems:null,status:'unresolved_review'};
      if(!scores.unresolved&&!unreviewed.has(cluster.taskCluster))result.status=compareItems(result,t);return result;});
    const statuses=new Set(cluster.reviewers.map(item=>item.status));
    cluster.status=unreviewed.has(cluster.taskCluster)||statuses.has('unresolved_review')?'unresolved_review':cluster.reviewers.length===0?'insufficient_scored_runs':
      statuses.size>1?'reviewer_disagreement':[...statuses][0]!;
    cluster.agreement=agreement(votes.get(cluster.taskCluster)??[]);
    // Each reviewer compares the arms on the same outputs; the cluster difference averages the reviewers' mean item gaps.
    const gaps=cluster.reviewers.filter(item=>item.A.length&&item.B.length).map(item=>mean(item.B)-mean(item.A));
    const difference=cluster.status==='unresolved_review'||gaps.length!==cluster.reviewers.length?null:mean(gaps);
    for(const pair of pairs)if(pair.taskCluster===cluster.taskCluster)pair.difference=difference;
  }
  const blocks=compared.map(cluster=>pairs.filter(pair=>pair.taskCluster===cluster.taskCluster)),slice=sliceMetrics(blocks);
  const samples=resampleTaskClusters(blocks,frozen.plan.seed,t.bootstrapSamples).map(sliceMetrics);
  const latencyInterval=interval(samples.map(row=>row.latencyRatio),t.confidence,(left,right)=>left-right);
  const costInterval=interval(samples.map(row=>row.costRatio),t.confidence,compareRatios);
  const arms={A:summarize('A',frozen,runs,judgments),B:summarize('B',frozen,runs,judgments)};
  const costItems=runs.flatMap(run=>[...run.attempts,...(run.expenses??[])]),knownItems=costItems.filter(item=>item.costMicrounits!==null).length;
  const plannedRuns=2*schedule.length,observedRuns=runs.length;
  const rejections:string[]=[],reasons:string[]=[];
  if(observedRuns<plannedRuns)reasons.push('incomplete_frozen_slice');
  if(arms.A.gaps+arms.B.gaps>0)reasons.push('unexecuted_frozen_runs');
  if(frozen.plan.phase!=='formal')reasons.push('pilot_only');
  if(compared.length<t.minTaskClusters)reasons.push('insufficient_independent_task_clusters');
  if(arms.A.unknownRemoteAttempts+arms.B.unknownRemoteAttempts>0)reasons.push('unknown_remote_outcome');
  if(failures.some(item=>item.cause===null))reasons.push('unattributed_failure');
  if(failures.some(item=>item.arm==='B'&&item.cause==='carrier'))rejections.push('carrier_attributed_candidate_failure');
  for(const cluster of compared){
    if(cluster.status==='inferior'){if(!rejections.includes('item_inferiority'))rejections.push('item_inferiority');}
    else if(cluster.status!=='non_inferior'&&!reasons.includes(cluster.status))reasons.push(cluster.status);
  }
  if(compared.some(cluster=>cluster.B.completed<cluster.A.completed))reasons.push('lower_candidate_completion');
  // Latency and cost gates follow quality and keep version 1's registered thresholds and interval rule.
  if(latency.A.censored+latency.B.censored>0)reasons.push('censored_latency');
  if(latencyInterval===null||latencyInterval[1]>t.maxLatencyRatio)reasons.push('latency_bound_unproven');
  if(latencyInterval!==null&&latencyInterval[0]>t.maxLatencyRatio)rejections.push('latency_threshold_exceeded');
  const costThreshold=decimalRatio(t.maxCostRatio);
  if(knownItems<costItems.length)reasons.push('unknown_cost');
  if(costInterval===null||compareRatios(costInterval[1],costThreshold)>0)reasons.push('economic_bound_unproven');
  if(costInterval!==null&&compareRatios(costInterval[0],costThreshold)>0)rejections.push('cost_threshold_exceeded');
  return immutable({scope:'Carrier comparison on the frozen model, route and task inputs; a role migration that also changes model or provider needs separate evidence.',
    engineering:{complete:observedRuns===plannedRuns,plannedRuns,observedRuns,missingRuns:plannedRuns-observedRuns},arms,clusters:compared,
    quality:{strictPairs,itemPairs,itemDifference:slice.itemDifference,itemDifferenceInterval:interval(samples.map(row=>row.itemDifference),t.confidence,(left,right)=>left-right)},
    failures,pairs:differences,latency:{...latency,ratio:slice.latencyRatio,interval:latencyInterval},
    cost:{knownItems,totalItems:costItems.length,coverage:knownItems===costItems.length?'complete' as const:'insufficient' as const,
      ratio:slice.costRatio===null?null:approximateRatio(slice.costRatio),interval:costInterval===null?null:[approximateRatio(costInterval[0]),approximateRatio(costInterval[1])] as [number,number]},
    migration:{decision:rejections.length?'reject':reasons.length?'observe':'eligible',reasons:[...rejections,...reasons]},
    limitations:[
      'Item scores count pass criteria per independent reviewer; a reviewer insufficient leaves the cluster unresolved, and reviewers reaching different cluster statuses leave the comparison observed.',
      'Noise is the largest same-arm repeat range in a cluster; it is a frozen descriptive bound, not a sampling-error theorem.',
      'Strict all-criteria business pass is reported in arm summaries and the paired table but does not decide the carrier comparison.',
      'Intervals resample whole task clusters with the frozen seed; with few clusters they are descriptive, and only the latency and cost gates use them.',
      'Latency is each worker process wall time including in-process permit waits; arms run one at a time, so no queue exists outside the worker. A timeout censors the ratio.',
      'The cost ratio compares whole-slice totals; any attempt with unknown cost leaves the economic bound unproven.',
      'The slice covers the T001 desktop document task and two kit review tasks; the original seven TT tasks are not reproduced because their task bank was unavailable.'
    ]});
}

function emptyRuns():ArmRuns {return {completed:0,censored:0,failed:0,unrun:0};}
function emptyTable():FourFold {return {bothPass:0,onlyA:0,onlyB:0,bothFail:0,unresolved:0};}
function tally(table:FourFold,a:boolean|null,b:boolean|null):void {
  if(a===null||b===null)table.unresolved++;else table[a?(b?'bothPass':'onlyA'):(b?'onlyB':'bothFail')]++;
}
function mean(values:number[]):number {return values.reduce((sum,value)=>sum+value,0)/values.length;}

// Cohen's kappa over pass/fail/insufficient; undefined when chance agreement is already certain.
function agreement(votes:[string,string][]):ClusterComparison['agreement'] {
  const judged=votes.length,agreed=votes.filter(([left,right])=>left===right).length;
  if(judged===0)return {judged,agreed,kappa:null};
  const share=(index:0|1,status:string)=>votes.filter(vote=>vote[index]===status).length/judged;
  const chance=['pass','fail','insufficient'].reduce((sum,status)=>sum+share(0,status)*share(1,status),0);
  return {judged,agreed,kappa:chance===1?null:(agreed/judged-chance)/(1-chance)};
}

function sliceMetrics(blocks:PairRuns[][]):{itemDifference:number|null;latencyRatio:number|null;costRatio:Ratio|null} {
  let latencyA=0,latencyB=0,latencyKnown=true,costA=0n,costB=0n,costKnown=true,difference=0,differenceKnown=true;
  for(const block of blocks){
    if(block[0]!.difference===null)differenceKnown=false;else difference+=block[0]!.difference;
    for(const pair of block){
      if(!pair.A||!pair.B||[pair.A.outcome,pair.B.outcome].some(outcome=>outcome==='timeout'||outcome==='gap'))latencyKnown=false;
      else {latencyA+=pair.A.durationMs;latencyB+=pair.B.durationMs;}
      const a=pair.A?runCost(pair.A):null,b=pair.B?runCost(pair.B):null;
      if(a===null||b===null)costKnown=false;else {costA+=a;costB+=b;}
    }
  }
  return {itemDifference:differenceKnown?difference/blocks.length:null,latencyRatio:latencyKnown&&latencyA>0?latencyB/latencyA:null,
    costRatio:costKnown&&costA>0n?{numerator:costB,denominator:costA}:null};
}

function compareItems(result:ReviewerComparison,t:CarrierThresholds):ClusterStatus {
  const {A,B}=result;
  if(A.length<1||B.length<1||(A.length<2&&B.length<2))return 'insufficient_scored_runs';
  const noise=Math.max(...[A,B].filter(scores=>scores.length>=2).map(scores=>Math.max(...scores)-Math.min(...scores)));
  result.noiseItems=noise;
  const sumA=A.reduce((sum,value)=>sum+value,0),sumB=B.reduce((sum,value)=>sum+value,0),nA=A.length,nB=B.length;
  if(sumA<t.minBaselineItems*nA)return 'uninformative_baseline';
  if(noise>t.itemNoiseCapItems)return 'repeat_noise_exceeds_cap';
  // Exact integer form of mean(B) < mean(A) - max(margin, noise).
  return sumB*nA<sumA*nB-Math.max(t.itemMarginItems,noise)*nA*nB?'inferior':'non_inferior';
}
