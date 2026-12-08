import { canonicalJson, digest } from '@themis/quizs-base/encoding';

export type ShadowArm = 'A'|'B';
export interface ShadowBudget {
  maxRequests:number; maxAttempts:number; maxInputBytes:number; maxOutputTokens:number;maxToolCalls:number;
  maxResponseBytes:number;maxObjectBytes:number;contextWindowTokens:number;
  windowPolicy:'accept_unverified_window'|'require_verified_bound';deadlineMs:number; maxCostMicrounits:string|null;
}
export interface ShadowArmIdentity {
  carrier:string; endpoint:string; model:string; thinking:string; budget:ShadowBudget;
  finalResponsePolicy?:'last_request_without_tools'|'fenced_json_final_once_v1';
  finalResponseReserveMs?:number;
  runtimeDigest:string; binaryDigest:string; dependenciesDigest:string; profileDigest:string;
}
export interface ShadowTaskInputs {role:string;promptDigest:string;snapshotDigest:string;oracleDigest:string}
export interface ShadowCase { id:string; taskCluster:string; taskDigest:string; inputs?:ShadowTaskInputs }
export interface PairedThresholds {
  minTaskClusters:number;qualityNonInferiorityMargin:number;maxLatencyRatio:number;maxCostRatio:number;
  confidence:number;bootstrapSamples:number;stoppingRule:'complete_frozen_slice';
}
// Version 3 compares carriers by reviewed DoD items; margins and noise are whole items out of each cluster's criteria. The latency,
// cost and interval keys keep the values version 1 registered before any carrier batch ran.
export interface CarrierThresholds {
  minTaskClusters:number;itemMarginItems:number;itemNoiseCapItems:number;minBaselineItems:number;
  maxLatencyRatio:number;maxCostRatio:number;confidence:number;bootstrapSamples:number;stoppingRule:'complete_frozen_slice';
}
export interface ShadowPlan<Version extends 1|3=1> {
  version:Version; phase:'pilot'|'formal'; seed:number; cases:ShadowCase[];
  common:{role:string;promptDigest:string;snapshotDigest:string;toolsDigest:string;oracleDigest:string;
    tools:string[];cacheCondition:string};
  arms:Record<ShadowArm,ShadowArmIdentity>;
  thresholds:Version extends 1?PairedThresholds:CarrierThresholds;
}
export type AnyShadowPlan=ShadowPlan<1>|ShadowPlan<3>;
export interface FrozenShadowPlan<Plan extends AnyShadowPlan=ShadowPlan> { readonly plan:Plan; readonly digest:string }
export interface ScheduledPair {caseId:string;taskCluster:string;order:ShadowArm[];bindings:Record<ShadowArm,string>}

export function freezeShadowPlan(input:unknown):FrozenShadowPlan {return freeze(input,1) as FrozenShadowPlan;}
export function freezeCarrierPlan(input:unknown):FrozenShadowPlan<ShadowPlan<3>> {return freeze(input,3) as FrozenShadowPlan<ShadowPlan<3>>;}

function freeze(input:unknown,version:1|3):FrozenShadowPlan<AnyShadowPlan> {
  const plan=JSON.parse(canonicalJson(input)) as AnyShadowPlan;
  validatePlan(plan,version);
  return immutable({plan,digest:digest('shadow-plan',plan)});
}

export function scheduledPairs(frozen:FrozenShadowPlan<AnyShadowPlan>):ScheduledPair[] {
  assertFrozenPlan(frozen);
  return frozen.plan.cases.map(item=>({caseId:item.id,taskCluster:item.taskCluster,
    order:parseInt(digest('shadow-order',[frozen.plan.seed,item.id]).slice(0,8),16)%2===0?['A','B']:['B','A'],
    bindings:{A:digest('shadow-run-binding',[frozen.digest,item.id,'A']),B:digest('shadow-run-binding',[frozen.digest,item.id,'B'])}}));
}

export function assertFrozenPlan(frozen:FrozenShadowPlan<AnyShadowPlan>):void {
  validatePlan(frozen.plan,frozen.plan.version);
  if(digest('shadow-plan',frozen.plan)!==frozen.digest)throw new Error('shadow plan digest mismatch');
}

export function immutable<T>(value:T):T {
  if(value!==null&&typeof value==='object'){
    for(const child of Object.values(value))immutable(child);
    Object.freeze(value);
  }
  return value;
}

function validatePlan(plan:AnyShadowPlan,version:1|3):void {
  if(!plan||plan.version!==version||!['pilot','formal'].includes(plan.phase))throw new Error('invalid shadow plan version/phase');
  integer(plan.seed,0,0xffffffff,'seed');
  if(!Array.isArray(plan.cases)||plan.cases.length<1||plan.cases.length>500)throw new Error('invalid case count');
  const seen=new Set<string>(),clusters=new Map<string,string>(),taskClusters=new Map<string,string>(),clusterSizes=new Map<string,number>();
  for(const item of plan.cases){
    text(item.id,'case id');text(item.taskCluster,'task cluster');sha(item.taskDigest,'task digest');
    if(seen.has(item.id))throw new Error('duplicate case id');seen.add(item.id);
    const previous=clusters.get(item.taskCluster);
    if(previous!==undefined&&previous!==item.taskDigest)throw new Error('task cluster digest changed');
    const previousCluster=taskClusters.get(item.taskDigest);
    if(previousCluster!==undefined&&previousCluster!==item.taskCluster)throw new Error('same task digest cannot belong to independent clusters');
    clusters.set(item.taskCluster,item.taskDigest);
    taskClusters.set(item.taskDigest,item.taskCluster);
    clusterSizes.set(item.taskCluster,(clusterSizes.get(item.taskCluster)??0)+1);
  }
  if(!plan.common||!plan.arms||!plan.thresholds)throw new Error('missing shadow bindings');
  text(plan.common.role,'role');text(plan.common.cacheCondition,'cache');
  for(const key of ['promptDigest','snapshotDigest','toolsDigest','oracleDigest'] as const)sha(plan.common[key],key);
  validateTaskInputs(plan);
  if(!Array.isArray(plan.common.tools)||[...plan.common.tools].sort().join(',')!=='find,grep,ls,read')throw new Error('readonly tools must match');
  for(const arm of ['A','B'] as const){
    const identity=plan.arms[arm];if(!identity||!identity.budget)throw new Error('missing arm identity');
    if(identity.finalResponsePolicy!==undefined&&identity.finalResponsePolicy!=='last_request_without_tools'&&identity.finalResponsePolicy!=='fenced_json_final_once_v1')throw new Error('invalid final response policy');
    for(const key of ['carrier','endpoint','model','thinking'] as const)text(identity[key],key);
    for(const key of ['runtimeDigest','binaryDigest','dependenciesDigest','profileDigest'] as const)sha(identity[key],key);
    for(const key of ['maxRequests','maxAttempts','maxInputBytes','maxOutputTokens','maxToolCalls','maxResponseBytes','maxObjectBytes','contextWindowTokens','deadlineMs'] as const)integer(identity.budget[key],1,Number.MAX_SAFE_INTEGER,key);
    if(identity.budget.maxAttempts<identity.budget.maxRequests)throw new Error('budget attempts must cover requests');
    if(identity.finalResponsePolicy==='fenced_json_final_once_v1'&&identity.budget.maxRequests<2)throw new Error('fenced final policy requires at least two requests');
    if(identity.finalResponseReserveMs!==undefined){integer(identity.finalResponseReserveMs,1,identity.budget.deadlineMs-1,'finalResponseReserveMs');if(identity.finalResponsePolicy!=='fenced_json_final_once_v1')throw new Error('time reserve requires fenced final policy');}
    if(identity.budget.maxInputBytes>identity.budget.maxObjectBytes||identity.budget.maxResponseBytes>identity.budget.maxObjectBytes)throw new Error('byte budget exceeds object bound');
    if(identity.budget.maxOutputTokens>=identity.budget.contextWindowTokens)throw new Error('output cap must be below declared context window');
    if(!['accept_unverified_window','require_verified_bound'].includes(identity.budget.windowPolicy))throw new Error('invalid window policy');
    money(identity.budget.maxCostMicrounits,'budget cost');
  }
  const a=plan.arms.A,b=plan.arms.B;
  if(a.endpoint!==b.endpoint||a.model!==b.model||a.thinking!==b.thinking||a.finalResponsePolicy!==b.finalResponsePolicy||a.finalResponseReserveMs!==b.finalResponseReserveMs||canonicalJson(a.budget)!==canonicalJson(b.budget))throw new Error('matched arm conditions differ');
  integer(plan.thresholds.minTaskClusters,2,500,'minTaskClusters');
  if(plan.thresholds.stoppingRule!=='complete_frozen_slice')throw new Error('unsupported stopping rule');
  if(plan.version===3){
    // Same-arm repeats are the only noise estimate, so every formal cluster must be scheduled at least twice; a pilot only checks the harness.
    if(plan.phase==='formal'&&[...clusterSizes.values()].some(size=>size<2))throw new Error('formal carrier comparison needs repeated cases per task cluster');
    const c=plan.thresholds;
    if(Object.keys(c).sort().join(',')!=='bootstrapSamples,confidence,itemMarginItems,itemNoiseCapItems,maxCostRatio,maxLatencyRatio,minBaselineItems,minTaskClusters,stoppingRule')throw new Error('invalid carrier thresholds');
    integer(c.itemMarginItems,0,1000,'itemMarginItems');integer(c.itemNoiseCapItems,0,1000,'itemNoiseCapItems');integer(c.minBaselineItems,1,1000,'minBaselineItems');
  }else if(!Number.isFinite(plan.thresholds.qualityNonInferiorityMargin)||plan.thresholds.qualityNonInferiorityMargin<0||plan.thresholds.qualityNonInferiorityMargin>=1)throw new Error('invalid quality margin');
  const t=plan.thresholds;integer(t.bootstrapSamples,100,20000,'bootstrap');
  if(t.bootstrapSamples*clusters.size*Math.max(...clusterSizes.values())>2_000_000)throw new Error('bootstrap workload bound');
  if(!Number.isFinite(t.confidence)||t.confidence<0.8||t.confidence>0.999)throw new Error('invalid confidence');
  for(const ratio of [t.maxLatencyRatio,t.maxCostRatio])if(!Number.isFinite(ratio)||ratio<=0)throw new Error('invalid ratio threshold');
}

function validateTaskInputs(plan:AnyShadowPlan):void {
  const byTask=new Map<string,string>(),explicitClusters=new Map<string,string>();
  if(plan.cases.some(item=>item.inputs!==undefined)&&plan.cases.some(item=>item.inputs===undefined))throw new Error('task inputs must be explicit for all cases');
  for(const item of plan.cases){
    const inputs=item.inputs??{role:plan.common.role,promptDigest:plan.common.promptDigest,
      snapshotDigest:plan.common.snapshotDigest,oracleDigest:plan.common.oracleDigest};
    if(item.inputs!==undefined){
      if(!item.inputs||typeof item.inputs!=='object'||Array.isArray(item.inputs)||
        Object.keys(item.inputs).sort().join(',')!=='oracleDigest,promptDigest,role,snapshotDigest')throw new Error('invalid task inputs');
      text(inputs.role,'task inputs role');
      for(const key of ['promptDigest','snapshotDigest','oracleDigest'] as const)sha(inputs[key],'task inputs '+key);
    }
    const identity=canonicalJson(inputs),previous=byTask.get(item.taskDigest);
    if(previous!==undefined&&previous!==identity)throw new Error('task inputs changed within repeated task identity');
    byTask.set(item.taskDigest,identity);
    if(item.inputs!==undefined){
      const cluster=explicitClusters.get(identity);
      if(cluster!==undefined&&cluster!==item.taskCluster)throw new Error('same task inputs cannot belong to independent clusters');
      explicitClusters.set(identity,item.taskCluster);
    }
  }
}

export function sha(value:unknown,label:string):asserts value is string {
  if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw new Error(`invalid ${label}`);
}
export function text(value:unknown,label:string):asserts value is string {
  if(typeof value!=='string'||value.length<1||value.length>1024)throw new Error(`invalid ${label}`);
}
export function integer(value:unknown,min:number,max:number,label:string):asserts value is number {
  if(!Number.isSafeInteger(value)||(value as number)<min||(value as number)>max)throw new Error(`invalid ${label}`);
}
export function money(value:unknown,label:string):asserts value is string|null {
  if(value!==null&&(typeof value!=='string'||!/^(0|[1-9][0-9]{0,29})$/.test(value)))throw new Error(`invalid ${label}`);
}
