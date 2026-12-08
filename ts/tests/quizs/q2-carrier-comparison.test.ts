import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {freezeCarrierPlan,freezeShadowPlan,scheduledPairs} from '@themis/quizs-shadow/experiment';
import {evaluatePairedRuns} from '@themis/quizs-shadow/evaluation';
import type {ShadowRun} from '@themis/quizs-shadow/evaluation';
import {evaluateCarrierComparison} from '@themis/quizs-shadow/carrier-comparison';
import type {CarrierReview,FailureCause} from '@themis/quizs-shadow/carrier-comparison';
import {planInput,hash,completedPair,carrierThresholds as thresholds} from './helpers/shadow-plan.ts';

const output='b'.repeat(64),reviewers=['r1','r2'] as const;
// A number is both reviewers' passed DoD items out of twelve; a pair gives each reviewer's count separately.
type Cell=number|[number,number]|'timeout'|'failure'|'insufficient';
type Spec=Record<string,Record<'A'|'B',Cell[]>>;
function carrierPlan(clusters:string[],repeats=2){
  return {...planInput(),version:3 as const,cases:clusters.flatMap((cluster,index)=>Array.from({length:repeats},(_,repeat)=>
    ({id:`${cluster}-r${repeat+1}`,taskCluster:cluster,taskDigest:String(index+1).repeat(64)}))),thresholds};
}
// Each repeat r takes 1000r ms on Pi (A) and 100 ms longer on Quizs (B); every attempt costs `cost` unless costs are unknown.
function observed(spec:Spec,attributions:Record<string,FailureCause>={},{cost={A:'1000',B:'1000'} as Record<'A'|'B',string|null>,slowB=100}={}){
  const frozen=freezeCarrierPlan(carrierPlan(Object.keys(spec))),runs:ShadowRun[]=[],review:CarrierReview={digest:hash,assessments:[],failureAttributions:[]};
  for(const pair of scheduledPairs(frozen))for(const arm of ['A','B'] as const){
    const repeat=Number(pair.caseId.split('-r')[1]),cell=spec[pair.taskCluster]![arm][repeat-1]!,success=cell!=='timeout'&&cell!=='failure';
    const outcome=success?'success' as const:cell as 'timeout'|'failure';
    runs.push({caseId:pair.caseId,arm,bindingDigest:pair.bindings[arm],outcome,durationMs:arm==='B'?1000*repeat+slowB:1000*repeat,outputDigest:success?output:null,
      attempts:[{id:`${pair.caseId}-${arm}`,outcome,remoteOutcome:'complete',costMicrounits:cost[arm]}]});
    if(success)review.assessments.push({caseId:pair.caseId,arm,outputDigest:output,reviews:reviewers.map((reviewer,index)=>{
      const passed=typeof cell==='number'?cell:Array.isArray(cell)?cell[index]!:10;
      return {reviewer,independentReviewDigest:hash,criteria:Array.from({length:12},(_,item)=>
        ({id:`D${String(item+1).padStart(2,'0')}`,status:cell==='insufficient'&&item===11?'insufficient' as const:item<passed?'pass' as const:'fail' as const}))};})});
    const cause=attributions[`${pair.caseId}:${arm}`];if(cause)review.failureAttributions.push({caseId:pair.caseId,arm,cause,independentReviewDigest:hash});
  }
  return {frozen,runs,review};
}
const evaluate=(input:ReturnType<typeof observed>)=>evaluateCarrierComparison(input.frozen,input.runs,input.review);
const steady={A:[6,7],B:[7,7]};

test('carrier comparison is eligible only when items, latency and known cost all stay within the registered bounds', ()=>{
  const result=evaluate(observed({task1:{A:[8,9],B:[9,8]},task2:steady}));
  assert.deepEqual(result.clusters.map(cluster=>[cluster.taskCluster,cluster.status,cluster.reviewers.map(item=>item.noiseItems)]),[['task1','non_inferior',[1,1]],['task2','non_inferior',[1,1]]]);
  assert.deepEqual(result.migration,{decision:'eligible',reasons:[]});
  assert.equal(result.arms.A.businessPass,0);assert.equal(result.arms.B.businessPass,0);
  assert.equal(result.latency.ratio,6400/6000);assert.deepEqual(result.latency.interval,[6400/6000,6400/6000]);
  assert.equal(result.latency.B.totalMs/result.latency.A.totalMs,result.latency.ratio,'totals and ratio share one pair set');
  assert.deepEqual(result.pairs.map(pair=>[pair.caseId,pair.latencyDifferenceMs,pair.costDifferenceMicrounits]),[['task1-r1',100,'0'],['task1-r2',100,'0'],['task2-r1',100,'0'],['task2-r2',100,'0']]);
  assert.deepEqual([result.cost.coverage,result.cost.knownItems,result.cost.totalItems,result.cost.ratio],['complete',8,8,1]);
});

test('unknown attempt cost keeps the comparison observed and reports its coverage', ()=>{
  const result=evaluate(observed({task1:{A:[8,9],B:[9,8]},task2:steady},{},{cost:{A:null,B:null}}));
  assert.deepEqual(result.migration,{decision:'observe',reasons:['unknown_cost','economic_bound_unproven']});
  assert.deepEqual([result.cost.coverage,result.cost.knownItems,result.cost.totalItems,result.cost.ratio,result.cost.interval],['insufficient',0,8,null,null]);
  assert.ok(result.pairs.every(pair=>pair.costDifferenceMicrounits===null&&pair.A!.costMicrounits===null&&pair.latencyDifferenceMs===100));
});

test('latency or cost beyond the registered ratio rejects the candidate carrier', ()=>{
  const slow=evaluate(observed({task1:{A:[8,9],B:[9,8]},task2:steady},{},{slowB:2000}));
  assert.deepEqual(slow.migration,{decision:'reject',reasons:['latency_threshold_exceeded','latency_bound_unproven']});
  const costly=evaluate(observed({task1:{A:[8,9],B:[9,8]},task2:steady},{},{cost:{A:'1000',B:'1300'}}));
  assert.deepEqual(costly.migration,{decision:'reject',reasons:['cost_threshold_exceeded','economic_bound_unproven']});
  const within=evaluate(observed({task1:{A:[8,9],B:[9,8]},task2:steady},{},{cost:{A:'1000',B:'1200'}}));
  assert.deepEqual(within.migration,{decision:'eligible',reasons:[]},'the frozen 1.2 bound is inclusive');
});

test('item inferiority beyond max(margin, noise) rejects while the exact boundary does not', ()=>{
  const rejected=evaluate(observed({task1:{A:[8,9],B:[5,6]},task2:steady}));
  assert.equal(rejected.clusters[0]!.status,'inferior');assert.deepEqual(rejected.migration,{decision:'reject',reasons:['item_inferiority']});
  assert.equal(evaluate(observed({task1:{A:[8,8],B:[7,7]},task2:steady})).clusters[0]!.status,'non_inferior');
  assert.equal(evaluate(observed({task1:{A:[8,8],B:[6,7]},task2:steady})).clusters[0]!.status,'inferior');
  assert.equal(evaluate(observed({task1:{A:[8,10],B:[7,8]},task2:steady})).clusters[0]!.status,'non_inferior');
});

test('a near-zero baseline or noisy repeats cannot pass the item comparison vacuously', ()=>{
  const uninformative=evaluate(observed({task1:{A:[0,1],B:[0,0]},task2:steady}));
  assert.equal(uninformative.clusters[0]!.status,'uninformative_baseline');assert.deepEqual(uninformative.migration,{decision:'observe',reasons:['uninformative_baseline']});
  const noisy=evaluate(observed({task1:{A:[3,9],B:[6,6]},task2:steady}));
  assert.deepEqual([noisy.clusters[0]!.status,noisy.clusters[0]!.reviewers[0]!.noiseItems],['repeat_noise_exceeds_cap',6]);assert.deepEqual(noisy.migration.reasons,['repeat_noise_exceeds_cap']);
});

test('reviewers reaching different cluster statuses keep the comparison observed and their agreement is reported', ()=>{
  const result=evaluate(observed({task1:{A:[8,9],B:[[9,5],[8,5]]},task2:steady}));
  assert.deepEqual(result.clusters[0]!.reviewers.map(item=>[item.reviewer,item.status]),[['r1','non_inferior'],['r2','inferior']]);
  assert.equal(result.clusters[0]!.status,'reviewer_disagreement');assert.deepEqual(result.migration,{decision:'observe',reasons:['reviewer_disagreement']});
  assert.deepEqual([result.clusters[0]!.agreement.judged,result.clusters[0]!.agreement.agreed],[48,41]);
  assert.ok(result.clusters[0]!.agreement.kappa!>0&&result.clusters[0]!.agreement.kappa!<1);
  assert.deepEqual(result.clusters[1]!.agreement,{judged:48,agreed:48,kappa:1});
});

test('the paired quality tables and the cluster-resampled item difference are reported without deciding', ()=>{
  const result=evaluate(observed({task1:{A:[8,9],B:[9,8]},task2:steady}));
  assert.deepEqual(result.quality.strictPairs,{bothPass:0,onlyA:0,onlyB:0,bothFail:4,unresolved:0});
  const items=result.quality.itemPairs;assert.equal(items.bothPass+items.onlyA+items.onlyB+items.bothFail+items.unresolved,4*2*12);
  // task1 swaps one item each repeat for both reviewers; task2 gains one item on the first repeat.
  assert.deepEqual([items.onlyA,items.onlyB],[2,2+2]);
  assert.equal(result.quality.itemDifference,0.25);
  const [low,high]=result.quality.itemDifferenceInterval!;assert.ok(low<=0.25&&0.25<=high);
});

test('timeouts are right censored rather than wrong answers and lower completion stays visible', ()=>{
  const result=evaluate(observed({task1:{A:[8,9],B:[9,'timeout']},task2:steady},{'task1-r2:B':'harness_limit'}));
  assert.deepEqual([result.clusters[0]!.status,result.clusters[0]!.reviewers[0]!.B,result.clusters[0]!.B.censored],['non_inferior',[9],1]);
  assert.deepEqual(result.migration,{decision:'observe',reasons:['lower_candidate_completion','censored_latency','latency_bound_unproven']});
  assert.equal(result.latency.ratio,null);assert.deepEqual([result.latency.B.censored,result.pairs[1]!.latencyDifferenceMs],[1,null]);
  const unattributed=evaluate(observed({task1:{A:[8,9],B:[9,'timeout']},task2:steady}));
  assert.deepEqual(unattributed.migration.reasons,['unattributed_failure','lower_candidate_completion','censored_latency','latency_bound_unproven']);
});

test('only an independently reviewed carrier cause on the candidate arm rejects a failure', ()=>{
  const spec={task1:{A:[8,9],B:[9,'failure' as const]},task2:steady};
  for(const [cause,decision] of [['carrier','reject'],['model','observe'],['provider','observe']] as const)
    assert.equal(evaluate(observed(spec,{'task1-r2:B':cause})).migration.decision,decision,cause);
  assert.equal(evaluate(observed({task1:{A:[8,'failure'],B:[9,8]},task2:steady},{'task1-r2:A':'carrier'})).migration.decision,'eligible');
});

test('an unresolved criterion keeps the cluster unresolved', ()=>{
  const result=evaluate(observed({task1:{A:[8,9],B:['insufficient',8]},task2:steady}));
  assert.equal(result.clusters[0]!.status,'unresolved_review');assert.deepEqual(result.migration,{decision:'observe',reasons:['unresolved_review']});
});

test('carrier plans require repeated cases and each evaluator accepts only its own plan version', ()=>{
  assert.throws(()=>freezeCarrierPlan(carrierPlan(['task1','task2'],1)),/repeated cases/);
  assert.doesNotThrow(()=>freezeCarrierPlan({...carrierPlan(['task1','task2'],1),phase:'pilot'}),'a pilot only checks the harness and may run each cluster once');
  assert.throws(()=>freezeShadowPlan(carrierPlan(['task1','task2'])),/version/);
  assert.throws(()=>freezeCarrierPlan(planInput()),/version/);
  const {itemMarginItems,itemNoiseCapItems,minBaselineItems,minTaskClusters,stoppingRule}=thresholds;
  assert.throws(()=>freezeCarrierPlan({...carrierPlan(['task1','task2']),version:2,thresholds:{itemMarginItems,itemNoiseCapItems,minBaselineItems,minTaskClusters,stoppingRule}}),/version/,'the failed version 2 batch stays bound to its own archived source');
  assert.throws(()=>freezeCarrierPlan({...carrierPlan(['task1','task2']),thresholds:{itemMarginItems,itemNoiseCapItems,minBaselineItems,minTaskClusters,stoppingRule}}),/thresholds/);
  const {frozen,runs,review}=observed({task1:{A:[8,9],B:[9,8]},task2:steady}),legacy=completedPair();
  assert.throws(()=>evaluatePairedRuns(frozen as never,runs,{digest:hash,assessments:[]}),/version/);
  assert.throws(()=>evaluateCarrierComparison(legacy.frozen as never,legacy.runs,review),/version/);
});

test('review evidence needs two reviewers per output, one panel and criterion set per cluster, and attributions bound to failed runs once', ()=>{
  const base=observed({task1:{A:[8,9],B:[9,'failure']},task2:steady},{'task1-r2:B':'model'});
  const single=structuredClone(base.review);single.assessments[0]!.reviews.pop();
  assert.throws(()=>evaluateCarrierComparison(base.frozen,base.runs,single),/two independent reviewers/);
  const same=structuredClone(base.review);same.assessments[0]!.reviews[1]!.reviewer='r1';
  assert.throws(()=>evaluateCarrierComparison(base.frozen,base.runs,same),/two independent reviewers/);
  const swapped=structuredClone(base.review);swapped.assessments[0]!.reviews[1]!.reviewer='r3';
  assert.throws(()=>evaluateCarrierComparison(base.frozen,base.runs,swapped),/panel/);
  const success={...base.review,failureAttributions:[...base.review.failureAttributions,{caseId:'task1-r1',arm:'A' as const,cause:'model' as const,independentReviewDigest:hash}]};
  assert.throws(()=>evaluateCarrierComparison(base.frozen,base.runs,success),/attribution/);
  const duplicate={...base.review,failureAttributions:[...base.review.failureAttributions,...base.review.failureAttributions]};
  assert.throws(()=>evaluateCarrierComparison(base.frozen,base.runs,duplicate),/attribution/);
  const renamed=structuredClone(base.review);renamed.assessments[0]!.reviews[0]!.criteria[0]!.id='X01';
  assert.throws(()=>evaluateCarrierComparison(base.frozen,base.runs,renamed),/criteria/);
});
