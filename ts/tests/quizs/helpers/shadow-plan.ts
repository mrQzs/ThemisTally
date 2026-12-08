import { freezeShadowPlan, scheduledPairs } from '@themis/quizs-shadow/experiment';
import type { ShadowPlan } from '@themis/quizs-shadow/experiment';
import type { ShadowRun, OracleAssessment } from '@themis/quizs-shadow/evaluation';

export const hash = 'a'.repeat(64);
export function planInput(): ShadowPlan {
  const arm = { carrier:'quizs', endpoint:'https://api.example.test/v1', model:'fixed-model', thinking:'high',
    budget:{maxRequests:4,maxAttempts:4,maxInputBytes:10000,maxOutputTokens:2000,maxToolCalls:16,
      maxResponseBytes:8192,maxObjectBytes:16384,contextWindowTokens:65536,
      windowPolicy:'accept_unverified_window' as const,deadlineMs:1000,maxCostMicrounits:null},
    runtimeDigest:hash,binaryDigest:hash,dependenciesDigest:hash,profileDigest:hash };
  return {version:1,phase:'formal',seed:314159,cases:[{id:'c1',taskCluster:'task1',taskDigest:hash}],
    common:{role:'audit-post',promptDigest:hash,snapshotDigest:hash,toolsDigest:hash,oracleDigest:hash,
      tools:['read','grep','find','ls'],cacheCondition:'cold_intended'},
    arms:{A:{...arm,carrier:'pi'},B:arm},
    thresholds:{minTaskClusters:2,qualityNonInferiorityMargin:0.1,maxLatencyRatio:1.2,maxCostRatio:1.2,
      confidence:0.95,bootstrapSamples:500,stoppingRule:'complete_frozen_slice'}};
}
export const carrierThresholds = {minTaskClusters:2,itemMarginItems:1,itemNoiseCapItems:2,minBaselineItems:1,maxLatencyRatio:1.5,maxCostRatio:1.2,
  confidence:0.95,bootstrapSamples:1000,stoppingRule:'complete_frozen_slice' as const};
export function completedPair(input=planInput(), success=true) {
  const frozen=freezeShadowPlan(input), pairs=scheduledPairs(frozen);
  const runs:ShadowRun[]=pairs.flatMap(pair=>(['A','B'] as const).map(arm=>({caseId:pair.caseId,arm,
    bindingDigest:pair.bindings[arm],outcome:success?'success':'failure',durationMs:100,
    outputDigest:success?hash:null,attempts:[{id:`${pair.caseId}-${arm}`,outcome:success?'success':'failure',
      remoteOutcome:'complete',costMicrounits:'10'}]})));
  const oracle:OracleAssessment={digest:hash,assessments:runs.filter(run=>run.outcome==='success').map(run=>({
    caseId:run.caseId,arm:run.arm,outputDigest:hash,pass:true,independentReviewDigest:hash}))};
  return {frozen,runs,oracle};
}
