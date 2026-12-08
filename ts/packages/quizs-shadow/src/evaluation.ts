import { scheduledPairs, immutable, sha, text, integer, money } from './experiment.ts';
import type { AnyShadowPlan, FrozenShadowPlan, ShadowArm } from './experiment.ts';

export type RunOutcome='success'|'failure'|'timeout'|'rejected'|'gap';
export interface ShadowAttempt {
  id:string;outcome:Exclude<RunOutcome,'gap'>;remoteOutcome:'complete'|'not_sent'|'unknown';costMicrounits:string|null;
  kind?:'task'|'warmup'|'summary';
  reservation?:{status:'rejected_before_reservation';evidenceDigest:string};
}
export interface ShadowRun {
  caseId:string;arm:ShadowArm;bindingDigest:string;outcome:RunOutcome;durationMs:number;
  outputDigest:string|null;attempts:ShadowAttempt[];
  expenses?:{id:string;kind:'storage';costMicrounits:string|null}[];
}
export interface OracleAssessment {
  digest:string;assessments:{caseId:string;arm:ShadowArm;outputDigest:string;pass:boolean|null;independentReviewDigest:string|null}[];
}
export interface ArmSummary {
  planned:number;observed:number;missing:number;successful:number;failed:number;gaps:number;censored:number;
  businessPass:number;businessFail:number;businessUnknown:number;attempts:number;unknownRemoteAttempts:number;
  reservedAttempts:number;unreservedRejections:number;
  knownCostMicrounits:string;totalCostMicrounits:string|null;unknownCostAttempts:number;
  costPerBusinessSuccessMicrounits:number|null;
}
interface Observation {pass:boolean;known:boolean;run:ShadowRun|undefined;cost:bigint|null}
interface PairObservation {A:Observation;B:Observation}
export interface Ratio {numerator:bigint;denominator:bigint}
export interface PairedEvaluation {
  engineering:{complete:boolean;plannedRuns:number;observedRuns:number;missingRuns:number};
  arms:Record<ShadowArm,ArmSummary>;taskClusters:number;
  qualityTable:{bothPass:number;onlyA:number;onlyB:number;bothFail:number};
  paired:{qualityDifference:number;qualityDifferenceInterval:[number,number]|null;latencyRatio:number|null;
    latencyRatioInterval:[number,number]|null;costRatio:number|null;costRatioInterval:[number,number]|null};
  coverage:{caseId:string;A:RunOutcome|'missing';B:RunOutcome|'missing'}[];
  migration:{decision:'observe'|'reject'|'eligible';reasons:string[]};
  limitations:string[];
}

export function evaluatePairedRuns(frozen:FrozenShadowPlan,runs:ShadowRun[],oracle:OracleAssessment):PairedEvaluation {
  if(frozen.plan.version!==1)throw new Error('paired evaluation requires shadow plan version 1');
  const schedule=scheduledPairs(frozen);
  const {runMap,judgments}=validateEvidence(frozen,runs,oracle);
  const arms={A:summarize('A',frozen,runs,judgments),B:summarize('B',frozen,runs,judgments)};
  const clusters=new Map<string,PairObservation[]>(),qualityTable={bothPass:0,onlyA:0,onlyB:0,bothFail:0};
  const coverage:PairedEvaluation['coverage']=[];
  for(const pair of schedule){
    const observed={} as PairObservation;
    for(const arm of ['A','B'] as const){
      const key=runKey(pair.caseId,arm),run=runMap.get(key),judgment=judgments.get(key);
      observed[arm]={run,pass:run?.outcome==='success'&&judgment===true,
        known:run?.outcome!=='success'||judgment!==undefined,cost:run?runCost(run):null};
    }
    const a=observed.A.pass,b=observed.B.pass;
    qualityTable[a?(b?'bothPass':'onlyA'):(b?'onlyB':'bothFail')]++;
    const group=clusters.get(pair.taskCluster)??[];group.push(observed);clusters.set(pair.taskCluster,group);
    coverage.push({caseId:pair.caseId,A:observed.A.run?.outcome??'missing',B:observed.B.run?.outcome??'missing'});
  }
  const blocks=[...clusters.values()],metrics=pairedMetrics(blocks);
  const sufficient=blocks.length>=frozen.plan.thresholds.minTaskClusters;
  const samples=sufficient?resampleTaskClusters(blocks,frozen.plan.seed,frozen.plan.thresholds.bootstrapSamples).map(pairedMetrics):[];
  const confidence=frozen.plan.thresholds.confidence;
  const oracleComplete=arms.A.businessUnknown+arms.B.businessUnknown===0;
  const costInterval=oracleComplete?interval(samples.map(row=>row.costRatio),confidence,compareRatios):null;
  const paired={...metrics,costRatio:metrics.costRatio===null?null:approximateRatio(metrics.costRatio),
    qualityDifferenceInterval:oracleComplete?interval(samples.map(row=>row.qualityDifference),confidence,(a,b)=>a-b):null,
    latencyRatioInterval:interval(samples.map(row=>row.latencyRatio),confidence,(a,b)=>a-b),
    costRatioInterval:costInterval===null?null:[approximateRatio(costInterval[0]),approximateRatio(costInterval[1])] as [number,number]};
  const missingRuns=arms.A.missing+arms.B.missing;
  const engineering={complete:missingRuns===0,plannedRuns:2*schedule.length,observedRuns:runs.length,missingRuns};
  const reasons:string[]=[];let reject=false;
  if(!engineering.complete)reasons.push('incomplete_frozen_slice');
  if(arms.A.gaps+arms.B.gaps>0)reasons.push('unexecuted_frozen_runs');
  if(frozen.plan.phase!=='formal')reasons.push('pilot_only');
  if(!sufficient)reasons.push('insufficient_independent_task_clusters');
  if(arms.A.businessUnknown+arms.B.businessUnknown>0)reasons.push('unresolved_business_oracle');
  if(arms.A.unknownCostAttempts+arms.B.unknownCostAttempts>0)reasons.push('unknown_cost');
  if(arms.A.unknownRemoteAttempts+arms.B.unknownRemoteAttempts>0)reasons.push('unknown_remote_outcome');
  if(arms.A.censored+arms.B.censored>0)reasons.push('censored_latency');
  if(arms.B.businessPass===0){reasons.push('zero_candidate_business_success');reject=engineering.complete&&arms.B.businessUnknown===0;}
  const t=frozen.plan.thresholds;
  const costThreshold=decimalRatio(t.maxCostRatio);
  if(paired.qualityDifferenceInterval!==null&&paired.qualityDifferenceInterval[1]<-t.qualityNonInferiorityMargin){reasons.push('quality_inferiority');reject=true;}
  if(paired.qualityDifferenceInterval===null||paired.qualityDifferenceInterval[0]<-t.qualityNonInferiorityMargin)reasons.push('quality_noninferiority_unproven');
  if(paired.latencyRatioInterval===null||paired.latencyRatioInterval[1]>t.maxLatencyRatio)reasons.push('latency_bound_unproven');
  if(paired.latencyRatioInterval!==null&&paired.latencyRatioInterval[0]>t.maxLatencyRatio){reasons.push('latency_threshold_exceeded');reject=true;}
  if(costInterval===null||compareRatios(costInterval[1],costThreshold)>0)reasons.push('economic_bound_unproven');
  if(costInterval!==null&&compareRatios(costInterval[0],costThreshold)>0){reasons.push('cost_threshold_exceeded');reject=true;}
  return immutable({engineering,arms,taskClusters:blocks.length,qualityTable,paired,coverage,
    migration:{decision:reject?'reject':reasons.length?'observe':'eligible',reasons},limitations:[
      'Intervals are deterministic percentile whole-task-cluster bootstrap estimates, conditional on representative independent task clusters.',
      'Quality difference weights each task cluster equally; latency and cost ratios compare whole-slice totals with all recorded repeated runs retained.',
      'Missing and GAP runs remain business non-successes with unknown total cost and latency; a timeout duration is a censoring bound, never an exact completion latency.',
      'Cost per success includes all recorded attempts and storage; completeness/truthfulness of external ledgers and oracle independence require separate audit.',
      'Displayed cost ratios and costs per success are approximate numbers; economic gates order exact integer ratios against the frozen canonical decimal threshold.',
      'A pre-reservation rejection remains an attempted candidate; exemption from reserved-attempt limits requires separately audited evidence bound by its digest.',
      'Engineering completion means every frozen arm has one recorded outcome; it does not establish business success or authorize migration.'
    ]});
}

export function resampleTaskClusters<T>(clusters:T[][],seed:number,count:number):T[][][] {
  integer(seed,0,0xffffffff,'seed');integer(count,1,20000,'bootstrap count');
  if(clusters.length<1||clusters.length>500||clusters.some(block=>block.length<1))throw new Error('invalid cluster blocks');
  if(count*clusters.length*Math.max(...clusters.map(block=>block.length))>2_000_000)throw new Error('bootstrap workload bound');
  let state=seed>>>0;
  const samples:T[][][]=[];
  for(let sample=0;sample<count;sample++){
    const blocks:T[][]=[];
    for(let draw=0;draw<clusters.length;draw++){
      state=(Math.imul(state,1664525)+1013904223)>>>0;
      blocks.push([...clusters[Math.floor(state/0x100000000*clusters.length)]!]);
    }
    samples.push(blocks);
  }
  return samples;
}

export function validateEvidence(frozen:FrozenShadowPlan<AnyShadowPlan>,runs:ShadowRun[],oracle:OracleAssessment) {
  if(oracle.digest!==frozen.plan.common.oracleDigest)throw new Error('oracle digest mismatch');
  if(!Array.isArray(runs)||runs.length>2*frozen.plan.cases.length)throw new Error('duplicate or extra run outcomes');
  const pairs=new Map(scheduledPairs(frozen).map(pair=>[pair.caseId,pair]));
  const runMap=new Map<string,ShadowRun>(),attemptIds=new Set<string>();
  for(const run of runs){
    const pair=pairs.get(run.caseId);
    if(!pair||!['A','B'].includes(run.arm))throw new Error('unplanned case/arm');
    const key=runKey(run.caseId,run.arm);if(runMap.has(key))throw new Error('duplicate run outcome');
    if(run.bindingDigest!==pair.bindings[run.arm])throw new Error('run binding mismatch');
    if(!['success','failure','timeout','rejected','gap'].includes(run.outcome))throw new Error('invalid run outcome');
    integer(run.durationMs,0,Number.MAX_SAFE_INTEGER,'duration');
    if(run.outcome==='success')sha(run.outputDigest,'successful output');
    else if(run.outputDigest!==null)sha(run.outputDigest,'output');
    if(!Array.isArray(run.attempts)||run.attempts.length>frozen.plan.arms[run.arm].budget.maxAttempts+1)throw new Error('attempt budget exceeded');
    let unreserved=0;
    for(const [index,attempt] of run.attempts.entries()){
      if(attempt.reservation===undefined)continue;
      const reservation=attempt.reservation;
      if(reservation===null||typeof reservation!=='object'||Array.isArray(reservation)||
        Object.keys(reservation).length!==2||reservation.status!=='rejected_before_reservation')throw new Error('invalid reservation evidence');
      sha(reservation.evidenceDigest,'reservation evidence');
      if(attempt.remoteOutcome!=='not_sent'||attempt.outcome==='success'||index!==run.attempts.length-1||
        !['failure','timeout','rejected'].includes(run.outcome)||++unreserved>1)throw new Error('invalid unreserved terminal rejection');
    }
    if(run.attempts.length-unreserved>frozen.plan.arms[run.arm].budget.maxAttempts)throw new Error('attempt budget exceeded');
    if(run.attempts.filter(attempt=>attempt.remoteOutcome!=='not_sent').length>frozen.plan.arms[run.arm].budget.maxRequests)throw new Error('request budget exceeded');
    if(run.outcome==='success'&&!run.attempts.some(attempt=>attempt.outcome==='success'&&attempt.remoteOutcome==='complete'&&(attempt.kind===undefined||attempt.kind==='task')))throw new Error('successful run needs a completed successful task attempt');
    for(const attempt of run.attempts){
      text(attempt.id,'attempt id');if(attemptIds.has(attempt.id))throw new Error('duplicate attempt id');attemptIds.add(attempt.id);
      if(!['success','failure','timeout','rejected'].includes(attempt.outcome)||!['complete','not_sent','unknown'].includes(attempt.remoteOutcome))throw new Error('invalid attempt evidence');
      if(attempt.outcome==='success'&&attempt.remoteOutcome!=='complete')throw new Error('successful attempt needs a complete remote outcome');
      money(attempt.costMicrounits,'attempt cost');
    }
    if(run.expenses){
      if(run.expenses.length>500)throw new Error('expense bound');
      for(const expense of run.expenses){text(expense.id,'expense id');money(expense.costMicrounits,'expense cost');
        if(expense.kind!=='storage'||attemptIds.has(expense.id))throw new Error('invalid/duplicate expense');attemptIds.add(expense.id);}
    }
    runMap.set(key,run);
  }
  if(!Array.isArray(oracle.assessments)||oracle.assessments.length>runs.length)throw new Error('duplicate oracle evidence');
  const judgments=new Map<string,boolean>(),seen=new Set<string>();
  for(const row of oracle.assessments){
    const key=runKey(row.caseId,row.arm),run=runMap.get(key);
    if(seen.has(key))throw new Error('duplicate oracle assessment');seen.add(key);
    if(!run||run.outcome!=='success'||row.outputDigest!==run.outputDigest)throw new Error('oracle output binding mismatch');
    if(row.pass!==true&&row.pass!==false&&row.pass!==null)throw new Error('invalid oracle judgment');
    if(row.independentReviewDigest!==null)sha(row.independentReviewDigest,'independent review');
    if(row.pass!==null&&row.independentReviewDigest!==null)judgments.set(key,row.pass);
  }
  return {runMap,judgments};
}

export function summarize(arm:ShadowArm,frozen:FrozenShadowPlan<AnyShadowPlan>,runs:ShadowRun[],judgments:Map<string,boolean>):ArmSummary {
  const selected=runs.filter(run=>run.arm===arm);
  const summary:ArmSummary={planned:frozen.plan.cases.length,observed:selected.length,missing:frozen.plan.cases.length-selected.length,
    successful:0,failed:0,gaps:0,censored:0,businessPass:0,businessFail:0,businessUnknown:0,attempts:0,reservedAttempts:0,unreservedRejections:0,
    unknownRemoteAttempts:0,knownCostMicrounits:'0',totalCostMicrounits:'0',unknownCostAttempts:0,costPerBusinessSuccessMicrounits:null};
  let known=0n;
  for(const run of selected){
    if(run.outcome==='success')summary.successful++;else if(run.outcome==='gap')summary.gaps++;else summary.failed++;
    if(run.outcome==='timeout')summary.censored++;
    const judgment=judgments.get(runKey(run.caseId,arm));
    if(run.outcome!=='success')summary.businessFail++;else if(judgment===true)summary.businessPass++;
    else if(judgment===false)summary.businessFail++;else summary.businessUnknown++;
    summary.attempts+=run.attempts.length;
    const unreserved=run.attempts.filter(attempt=>attempt.reservation!==undefined).length;
    summary.reservedAttempts+=run.attempts.length-unreserved;summary.unreservedRejections+=unreserved;
    for(const attempt of run.attempts)if(attempt.remoteOutcome==='unknown')summary.unknownRemoteAttempts++;
    for(const item of [...run.attempts,...(run.expenses??[])]){
      if(item.costMicrounits===null)summary.unknownCostAttempts++;else known+=BigInt(item.costMicrounits);
    }
  }
  summary.businessFail+=summary.missing;summary.knownCostMicrounits=known.toString();
  summary.totalCostMicrounits=summary.unknownCostAttempts||summary.missing||summary.gaps?null:known.toString();
  summary.costPerBusinessSuccessMicrounits=summary.totalCostMicrounits!==null&&summary.businessPass>0?Number(known)/summary.businessPass:null;
  return summary;
}

function pairedMetrics(blocks:PairObservation[][]) {
  let qualityDifference=0,latencyA=0,latencyB=0,latencyKnown=true,costA=0n,costB=0n,costKnown=true,passA=0,passB=0;
  for(const block of blocks){
    qualityDifference+=block.reduce((sum,pair)=>sum+Number(pair.B.pass)-Number(pair.A.pass),0)/block.length;
    for(const pair of block){
      if(!pair.A.run||!pair.B.run||pair.A.run.outcome==='timeout'||pair.B.run.outcome==='timeout'||pair.A.run.outcome==='gap'||pair.B.run.outcome==='gap')latencyKnown=false;
      else {latencyA+=pair.A.run.durationMs;latencyB+=pair.B.run.durationMs;}
      if(pair.A.cost===null||pair.B.cost===null)costKnown=false;
      else {costA+=pair.A.cost;costB+=pair.B.cost;}
      passA+=Number(pair.A.pass);passB+=Number(pair.B.pass);
    }
  }
  return {qualityDifference:qualityDifference/blocks.length,latencyRatio:latencyKnown&&latencyA>0?latencyB/latencyA:null,
    costRatio:costKnown&&passA>0&&passB>0&&costA>0n?{numerator:costB*BigInt(passA),denominator:costA*BigInt(passB)}:null};
}

export function runCost(run:ShadowRun):bigint|null {
  if(run.outcome==='gap')return null;
  let total=0n;
  for(const item of [...run.attempts,...(run.expenses??[])]){if(item.costMicrounits===null)return null;total+=BigInt(item.costMicrounits);}
  return total;
}
export function interval<T>(values:(T|null)[],confidence:number,compare:(a:T,b:T)=>number):[T,T]|null {
  if(values.length===0||values.some(value=>value===null))return null;
  const sorted=(values as T[]).sort(compare),tail=(1-confidence)/2;
  return [sorted[Math.floor(tail*(sorted.length-1))]!,sorted[Math.ceil((1-tail)*(sorted.length-1))]!];
}
export function compareRatios(a:Ratio,b:Ratio):number {
  const left=a.numerator*b.denominator,right=b.numerator*a.denominator;
  return left<right?-1:left>right?1:0;
}
export function decimalRatio(value:number):Ratio {
  // The frozen plan binds the canonical JSON decimal, not its binary floating-point expansion.
  const [coefficient,exponent='0']=value.toString().split('e');
  const power=Number(exponent)-(coefficient!.split('.')[1]?.length??0),numerator=BigInt(coefficient!.replace('.',''));
  return power>=0?{numerator:numerator*10n**BigInt(power),denominator:1n}:{numerator,denominator:10n**BigInt(-power)};
}
export function approximateRatio(value:Ratio):number {return Number(value.numerator)/Number(value.denominator);}
export function runKey(caseId:string,arm:ShadowArm):string {return JSON.stringify([caseId,arm]);}
