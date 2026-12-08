import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { freezeShadowPlan, scheduledPairs } from '@themis/quizs-shadow/experiment';
import { evaluatePairedRuns, resampleTaskClusters } from '@themis/quizs-shadow/evaluation';
import { planInput, completedPair, hash } from './helpers/shadow-plan.ts';

test('freeze copies nested identities and deterministic seeded AB BA schedule covers each case', ()=>{
  const input=planInput();input.cases=Array.from({length:20},(_,i)=>({id:`c${i}`,taskCluster:`t${i}`,taskDigest:i.toString(16).padStart(64,'0')}));
  const frozen=freezeShadowPlan(input), before=frozen.digest;
  input.arms.A.model='changed';input.thresholds.qualityNonInferiorityMargin=1;
  assert.equal(frozen.plan.arms.A.model,'fixed-model');assert.equal(frozen.plan.thresholds.qualityNonInferiorityMargin,0.1);
  assert.equal(frozen.digest,before);assert.equal(Object.isFrozen(frozen.plan.common.tools),true);
  const schedule=scheduledPairs(frozen);assert.equal(schedule.length,20);
  assert.deepEqual(schedule,scheduledPairs(frozen));assert.equal(new Set(schedule.map(p=>p.order.join(''))).size,2);
  assert.notEqual(schedule[0]!.bindings.A,schedule[0]!.bindings.B);
  assert.throws(()=>scheduledPairs({...frozen,digest:hash}),/digest/);
});

test('freeze rejects duplicate case IDs, unequal budget and unbounded analysis', ()=>{
  const input=planInput();input.cases.push({...input.cases[0]!});assert.throws(()=>freezeShadowPlan(input),/case/);
  const unequal=planInput();unequal.arms.B.budget={...unequal.arms.B.budget,maxRequests:2};
  assert.throws(()=>freezeShadowPlan(unequal),/matched/);
  const enormous=planInput();enormous.thresholds.bootstrapSamples=1e9;assert.throws(()=>freezeShadowPlan(enormous),/bootstrap/);
});

test('all failed pairs retain all business denominators and zero-success costs are undefined', ()=>{
  const {frozen,runs,oracle}=completedPair(planInput(),false), result=evaluatePairedRuns(frozen,runs,oracle);
  assert.deepEqual(result.qualityTable,{bothPass:0,onlyA:0,onlyB:0,bothFail:1});
  assert.equal(result.arms.A.planned,1);assert.equal(result.arms.B.failed,1);
  assert.equal(result.arms.A.costPerBusinessSuccessMicrounits,null);
  assert.equal(result.engineering.complete,true);assert.equal(result.migration.decision,'reject');
});

test('missing arms, altered bindings and duplicate outcomes cannot disappear from coverage', ()=>{
  const {frozen,runs,oracle}=completedPair();
  const missing=evaluatePairedRuns(frozen,runs.slice(0,1),{...oracle,assessments:oracle.assessments.slice(0,1)});
  assert.equal(missing.arms.B.planned,1);assert.equal(missing.arms.B.missing,1);assert.equal(missing.engineering.complete,false);
  assert.deepEqual(missing.qualityTable,{bothPass:0,onlyA:1,onlyB:0,bothFail:0});
  assert.throws(()=>evaluatePairedRuns(frozen,[...runs,runs[0]!],oracle),/duplicate/);
  assert.throws(()=>evaluatePairedRuns(frozen,[{...runs[0]!,bindingDigest:hash},runs[1]!],oracle),/binding/);
});

test('unknown spend and timeout remain observable; timeout latency is right censored', ()=>{
  const {frozen,runs,oracle}=completedPair();
  runs[1]={...runs[1]!,outcome:'timeout',outputDigest:null,durationMs:1000,
    attempts:[{id:'timeout',outcome:'timeout',remoteOutcome:'unknown',costMicrounits:null}]};
  oracle.assessments=oracle.assessments.filter(row=>row.arm==='A');
  const result=evaluatePairedRuns(frozen,runs,oracle);
  assert.equal(result.arms.B.totalCostMicrounits,null);assert.equal(result.arms.B.knownCostMicrounits,'0');
  assert.equal(result.arms.B.unknownCostAttempts,1);assert.equal(result.arms.B.censored,1);
  assert.equal(result.paired.latencyRatio,null);assert.equal(result.paired.latencyRatioInterval,null);
  assert.equal(result.arms.B.attempts,1);assert.equal(result.engineering.complete,true);
  assert.ok(result.migration.reasons.includes('unknown_remote_outcome'));
});

function pairWithPrebudgetRejection(){
  const fixture=completedPair(planInput(),false),run=fixture.runs[0]!;
  run.outcome='rejected';
  run.attempts=Array.from({length:4},(_,index)=>({id:`reserved-${index}`,outcome:'success' as const,
    remoteOutcome:'complete' as const,costMicrounits:'10'}));
  run.attempts.push(Object.assign({id:'unreserved-last',outcome:'rejected' as const,
    remoteOutcome:'not_sent' as const,costMicrounits:null},
    {reservation:{status:'rejected_before_reservation' as const,evidenceDigest:hash}}));
  return fixture;
}

test('pre-reservation budget rejection preserves every candidate and counts reserved attempts separately', ()=>{
  const {frozen,runs,oracle}=pairWithPrebudgetRejection();
  let result!:ReturnType<typeof evaluatePairedRuns>;
  assert.doesNotThrow(()=>{result=evaluatePairedRuns(frozen,runs,oracle);});
  assert.equal(result.engineering.complete,true);
  assert.equal(result.arms.A.attempts,5);assert.equal(result.arms.A.reservedAttempts,4);
  assert.equal(result.arms.A.unreservedRejections,1);assert.equal(result.arms.A.failed,1);
  assert.equal(result.arms.A.censored,0);assert.equal(result.arms.A.knownCostMicrounits,'40');
  assert.equal(result.arms.A.unknownCostAttempts,1);assert.equal(result.arms.A.totalCostMicrounits,null);
  assert.equal(runs[0]!.attempts.length,5);assert.notEqual(result.migration.decision,'eligible');
});

test('ordinary not-sent attempts and excess reserved attempts still consume the frozen attempt budget', ()=>{
  const ordinary=pairWithPrebudgetRejection();
  delete (ordinary.runs[0]!.attempts.at(-1)! as {reservation?:unknown}).reservation;
  assert.throws(()=>evaluatePairedRuns(ordinary.frozen,ordinary.runs,ordinary.oracle),/attempt budget/);
  const excessive=pairWithPrebudgetRejection();
  excessive.runs[0]!.attempts.splice(4,0,{id:'extra-reserved',outcome:'failure',remoteOutcome:'not_sent',costMicrounits:null});
  assert.throws(()=>evaluatePairedRuns(excessive.frozen,excessive.runs,excessive.oracle),/attempt budget/);
});

test('unreserved evidence cannot exempt sent, unknown, successful or malformed candidates', ()=>{
  const mutations=[
    (item:Record<string,unknown>)=>{item.remoteOutcome='complete';},
    (item:Record<string,unknown>)=>{item.remoteOutcome='unknown';},
    (item:Record<string,unknown>)=>{item.outcome='success';},
    (item:Record<string,unknown>)=>{item.reservation=null;},
    (item:Record<string,unknown>)=>{item.reservation={status:'reserved',evidenceDigest:hash};},
    (item:Record<string,unknown>)=>{item.reservation={status:'rejected_before_reservation',evidenceDigest:'unverified'};},
    (item:Record<string,unknown>)=>{item.reservation={status:'rejected_before_reservation',evidenceDigest:hash,ignored:true};}
  ];
  for(const mutate of mutations){const {frozen,runs,oracle}=pairWithPrebudgetRejection();
    runs[0]!.attempts.shift(); // Stay within the old count bound so each invalid claim is exercised.
    mutate(runs[0]!.attempts.at(-1)! as unknown as Record<string,unknown>);
    assert.throws(()=>evaluatePairedRuns(frozen,runs,oracle),/reservation|unreserved/);}
});

test('pre-reservation rejection is a single terminal candidate and cannot certify a successful or absent run', ()=>{
  for(const outcome of ['success','gap'] as const){const {frozen,runs,oracle}=pairWithPrebudgetRejection();
    runs[0]!.attempts.shift();
    runs[0]!.outcome=outcome;runs[0]!.outputDigest=outcome==='success'?hash:null;
    assert.throws(()=>evaluatePairedRuns(frozen,runs,oracle),/unreserved/);}
  const moved=pairWithPrebudgetRejection(),attempts=moved.runs[0]!.attempts;
  attempts.shift();
  attempts.unshift(attempts.pop()!);
  assert.throws(()=>evaluatePairedRuns(moved.frozen,moved.runs,moved.oracle),/unreserved/);
  const duplicate=pairWithPrebudgetRejection(),second={...duplicate.runs[0]!.attempts.at(-1)!,id:'another-unreserved'};
  duplicate.runs[0]!.attempts.splice(3,1,second);
  duplicate.runs[0]!.attempts.shift();
  assert.throws(()=>evaluatePairedRuns(duplicate.frozen,duplicate.runs,duplicate.oracle),/unreserved/);
});

test('single task repeated successes cannot establish migration eligibility', ()=>{
  const input=planInput();input.cases.push({id:'repeat',taskCluster:'task1',taskDigest:hash});
  const {frozen,runs,oracle}=completedPair(input), result=evaluatePairedRuns(frozen,runs,oracle);
  assert.equal(result.taskClusters,1);assert.equal(result.paired.qualityDifferenceInterval,null);
  assert.equal(result.migration.decision,'observe');assert.equal(result.engineering.complete,true);
  assert.ok(result.migration.reasons.includes('insufficient_independent_task_clusters'));
});

test('the same task digest cannot be relabeled as independent clusters', ()=>{
  const input=planInput();input.cases.push({id:'renamed',taskCluster:'misleading-independent-name',taskDigest:hash});
  assert.throws(()=>freezeShadowPlan(input),/same task digest/);
});

test('successful runs require a completed successful task attempt', ()=>{
  const {frozen,runs,oracle}=completedPair();
  runs[0]!.attempts=[{id:'not-sent',outcome:'rejected',remoteOutcome:'not_sent',costMicrounits:'0'}];
  assert.throws(()=>evaluatePairedRuns(frozen,runs,oracle),/successful.*attempt/);
});

test('a successful attempt cannot have an unknown or not-sent remote outcome', ()=>{
  for(const remoteOutcome of ['unknown','not_sent'] as const){
    const {frozen,runs,oracle}=completedPair();runs[0]!.attempts[0]!.remoteOutcome=remoteOutcome;
    runs[0]!.outcome='failure';runs[0]!.outputDigest=null;oracle.assessments=oracle.assessments.filter(row=>row.arm!=='A');
    assert.throws(()=>evaluatePairedRuns(frozen,runs,oracle),/successful.*attempt/);
  }
});

test('hand-computable four-cell table and cluster means use complete task blocks', ()=>{
  const input=planInput();input.cases=[{id:'c1',taskCluster:'task1',taskDigest:hash},
    {id:'c2',taskCluster:'task1',taskDigest:hash},{id:'c3',taskCluster:'task2',taskDigest:'b'.repeat(64)}];
  const {frozen,runs,oracle}=completedPair(input);
  oracle.assessments.find(row=>row.caseId==='c2'&&row.arm==='B')!.pass=false;
  const result=evaluatePairedRuns(frozen,runs,oracle);
  assert.deepEqual(result.qualityTable,{bothPass:2,onlyA:1,onlyB:0,bothFail:0});
  assert.equal(result.paired.qualityDifference,-0.25);
  assert.equal(result.paired.latencyRatio,1);assert.equal(result.paired.costRatio,1.5);
  const samples=resampleTaskClusters([[1,2],[3]],19,30);
  assert.ok(samples.some(sample=>sample.flat().length!==3));
  for(const sample of samples){assert.equal(sample.flat().filter(x=>x===1).length,sample.flat().filter(x=>x===2).length);}
  assert.deepEqual(samples,resampleTaskClusters([[1,2],[3]],19,30));
});

test('oracle is output-bound independent evidence and unknown judgments block eligibility', ()=>{
  const {frozen,runs,oracle}=completedPair();oracle.assessments[0]!.outputDigest='b'.repeat(64);
  assert.throws(()=>evaluatePairedRuns(frozen,runs,oracle),/oracle output/);
  oracle.assessments[0]!.outputDigest=hash;oracle.assessments[0]!.independentReviewDigest=null;
  const result=evaluatePairedRuns(frozen,runs,oracle);assert.equal(result.arms.A.businessUnknown,1);
  assert.ok(result.migration.reasons.includes('unresolved_business_oracle'));
});

test('known all-pass independent clusters can satisfy frozen engineering and economic gates', ()=>{
  const input=planInput();input.cases.push({id:'c2',taskCluster:'task2',taskDigest:'b'.repeat(64)});
  const {frozen,runs,oracle}=completedPair(input), result=evaluatePairedRuns(frozen,runs,oracle);
  assert.equal(result.migration.decision,'eligible');assert.deepEqual(result.paired.qualityDifferenceInterval,[0,0]);
  assert.deepEqual(result.paired.latencyRatioInterval,[1,1]);assert.deepEqual(result.paired.costRatioInterval,[1,1]);
});

test('every failed attempt and storage expense contributes to cost per business success', ()=>{
  const {frozen,runs,oracle}=completedPair();
  runs[1]!.attempts.unshift({id:'first-failed',outcome:'failure',remoteOutcome:'complete',costMicrounits:'25'});
  runs[1]!.expenses=[{id:'storage',kind:'storage',costMicrounits:'5'}];
  const result=evaluatePairedRuns(frozen,runs,oracle);
  assert.equal(result.arms.B.attempts,2);assert.equal(result.arms.B.totalCostMicrounits,'40');
  assert.equal(result.arms.B.costPerBusinessSuccessMicrounits,40);assert.equal(result.paired.costRatio,4);
});

test('physical attempt count cannot exceed the frozen request budget', ()=>{
  const input=planInput();input.arms.A.budget.maxRequests=1;
  const {frozen,runs,oracle}=completedPair(input);
  runs[0]!.attempts.push({id:'extra',outcome:'failure',remoteOutcome:'complete',costMicrounits:'1'});
  assert.throws(()=>evaluatePairedRuns(frozen,runs,oracle),/request budget/);
});

test('unresolved semantic judgments never become statistical evidence of inferiority', ()=>{
  const input=planInput();input.cases.push({id:'c2',taskCluster:'task2',taskDigest:'b'.repeat(64)});
  const {frozen,runs,oracle}=completedPair(input);
  for(const judgment of oracle.assessments)if(judgment.arm==='B')judgment.independentReviewDigest=null;
  const result=evaluatePairedRuns(frozen,runs,oracle);
  assert.equal(result.paired.qualityDifferenceInterval,null);assert.equal(result.migration.decision,'observe');
});

test('a confidence interval crossing the latency threshold calls for observation, not a proven regression', ()=>{
  const input=planInput();input.cases.push({id:'c2',taskCluster:'task2',taskDigest:'b'.repeat(64)});
  const {frozen,runs,oracle}=completedPair(input);
  runs.find(run=>run.caseId==='c1'&&run.arm==='B')!.durationMs=80;
  runs.find(run=>run.caseId==='c2'&&run.arm==='B')!.durationMs=140;
  const result=evaluatePairedRuns(frozen,runs,oracle);
  assert.deepEqual(result.paired.latencyRatioInterval,[0.8,1.4]);
  assert.equal(result.migration.decision,'observe');assert.ok(result.migration.reasons.includes('latency_bound_unproven'));
});

test('frozen byte budgets and declared window policy retain the actual verification limits', ()=>{
  const input=planInput();input.arms.A.budget.maxRequests=5;
  assert.throws(()=>freezeShadowPlan(input),/attempts.*requests/);
  const oversized=planInput();oversized.arms.A.budget.maxInputBytes=oversized.arms.A.budget.maxObjectBytes+1;
  assert.throws(()=>freezeShadowPlan(oversized),/object/);
  const response=planInput();response.arms.A.budget.maxResponseBytes=response.arms.A.budget.maxObjectBytes+1;
  assert.throws(()=>freezeShadowPlan(response),/object/);
  const window=planInput();window.arms.A.budget.maxOutputTokens=window.arms.A.budget.contextWindowTokens;
  assert.throws(()=>freezeShadowPlan(window),/declared context/);
  const unverified=planInput();unverified.arms.A.budget.windowPolicy='invent_verified_bound' as never;
  assert.throws(()=>freezeShadowPlan(unverified),/window policy/);
});

test('GAP rows retain coverage and known spend but cannot establish completed economics or migration', ()=>{
  const input=independentPlan();
  input.cases.push({...input.cases[0]!,id:'gap1'},{...input.cases[1]!,id:'gap2'});
  const {frozen,runs,oracle}=completedPair(input);
  for(const run of runs)if(run.caseId.startsWith('gap')){
    run.outcome='gap';run.durationMs=0;run.outputDigest=null;run.attempts=[];
    run.expenses=[{id:run.caseId+run.arm+'-storage',kind:'storage',costMicrounits:'7'}];
  }
  oracle.assessments=oracle.assessments.filter(row=>!row.caseId.startsWith('gap'));
  const result=evaluatePairedRuns(frozen,runs,oracle);
  assert.equal(result.migration.decision,'observe');assert.ok(result.migration.reasons.includes('unexecuted_frozen_runs'));
  assert.equal(result.engineering.complete,true);assert.equal(result.coverage.length,4);
  assert.deepEqual(result.qualityTable,{bothPass:2,onlyA:0,onlyB:0,bothFail:2});
  for(const arm of ['A','B'] as const){
    assert.equal(result.arms[arm].planned,4);assert.equal(result.arms[arm].gaps,2);
    assert.equal(result.arms[arm].businessPass,2);assert.equal(result.arms[arm].businessFail,2);
    assert.equal(result.arms[arm].knownCostMicrounits,'34');assert.equal(result.arms[arm].unknownCostAttempts,0);
    assert.equal(result.arms[arm].totalCostMicrounits,null);assert.equal(result.arms[arm].costPerBusinessSuccessMicrounits,null);
  }
  assert.equal(result.paired.latencyRatio,null);assert.equal(result.paired.latencyRatioInterval,null);
  assert.equal(result.paired.costRatio,null);assert.equal(result.paired.costRatioInterval,null);
});

test('economic gates distinguish exact costs at 2^53 and retain the full 30-digit money domain', ()=>{
  for(const [a,b,decision] of [
    ['9007199254740992','9007199254740993','reject'],
    ['9007199254740992','9007199254740991','eligible'],
    ['9007199254740993','9007199254740993','eligible'],
    ['999999999999999999999999999998','999999999999999999999999999999','reject'],
  ] as const){
    const input=independentPlan();input.thresholds.maxCostRatio=1;
    const {frozen,runs,oracle}=completedPair(input);
    for(const run of runs)run.attempts[0]!.costMicrounits=run.arm==='A'?a:b;
    const result=evaluatePairedRuns(frozen,runs,oracle);
    assert.equal(result.migration.decision,decision,`${b}/${a}`);
    assert.equal(result.migration.reasons.includes('cost_threshold_exceeded'),decision==='reject');
  }
});

test('economic gates compare the frozen decimal threshold exactly including equality and exponent notation', ()=>{
  for(const [threshold,a,b,decision] of [
    [1.1,'90071992547409920','99079191802150913','reject'],
    [1.1,'90071992547409920','99079191802150912','eligible'],
    [1.1,'90071992547409920','99079191802150911','eligible'],
    [1e-7,'100000000000000000000000000000','10000000000000000000001','reject'],
    [1e-7,'100000000000000000000000000000','10000000000000000000000','eligible'],
    [Number.MAX_SAFE_INTEGER,'1','9007199254740992','reject'],
    [Number.MAX_SAFE_INTEGER,'1','9007199254740991','eligible'],
    [Number.MIN_VALUE,'1','0','eligible'],
    [Number.MIN_VALUE,'1','1','reject'],
  ] as const){
    const input=independentPlan();input.thresholds.maxCostRatio=threshold;
    const {frozen,runs,oracle}=completedPair(input);
    for(const run of runs)run.attempts[0]!.costMicrounits=run.arm==='A'?a:b;
    assert.equal(evaluatePairedRuns(frozen,runs,oracle).migration.decision,decision,`${b}/${a} vs ${threshold}`);
  }
});

test('economic bootstrap endpoints use exact ratio order when rounded costs and denominators coincide', ()=>{
  for(const seed of [0,1,2,3,314159]){
    const input=independentPlan();input.seed=seed;input.thresholds.maxCostRatio=1;
    const {frozen,runs,oracle}=completedPair(input);
    for(const run of runs)run.attempts[0]!.costMicrounits=(run.caseId==='c1')===(run.arm==='A')?'9007199254740992':'9007199254740993';
    const result=evaluatePairedRuns(frozen,runs,oracle);
    assert.equal(result.migration.decision,'observe',`seed ${seed}`);
    assert.ok(result.migration.reasons.includes('economic_bound_unproven'));
    assert.equal(result.migration.reasons.includes('cost_threshold_exceeded'),false);
  }
});

test('exact economics retain business-success denominators and every recorded failed-attempt charge', ()=>{
  const input=independentPlan();input.thresholds.maxCostRatio=1;
  input.cases.push({...input.cases[0]!,id:'repeat1'},{...input.cases[1]!,id:'repeat2'});
  const {frozen,runs,oracle}=completedPair(input);
  for(const run of runs){
    run.attempts[0]!.costMicrounits=run.arm==='A'?'4503599627370496':'9007199254740992';
  }
  for(const row of oracle.assessments)if(row.arm==='A'&&row.caseId.startsWith('repeat'))row.pass=false;
  assert.equal(evaluatePairedRuns(frozen,runs,oracle).migration.decision,'eligible');
  for(const run of runs)if(run.arm==='B')run.attempts.push({id:run.caseId+'-failed',outcome:'failure',remoteOutcome:'complete',costMicrounits:'1'});
  const result=evaluatePairedRuns(frozen,runs,oracle);
  assert.equal(result.arms.A.businessPass,2);assert.equal(result.arms.B.businessPass,4);
  assert.equal(result.migration.decision,'reject');assert.ok(result.migration.reasons.includes('cost_threshold_exceeded'));
});

function independentPlan(){
  const input=planInput();input.cases.push({id:'c2',taskCluster:'task2',taskDigest:'b'.repeat(64)});
  return input;
}
