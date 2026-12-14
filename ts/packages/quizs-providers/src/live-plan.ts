import {canonicalJson,digest,parseJson} from '@themis/quizs-base/encoding';
import type {BudgetLimits} from '@themis/quizs-base/spend-budget';
import {QuizsError} from '@themis/quizs-contracts';
import {closedObject,createSchemaValidator,digestSchema} from '@themis/quizs-contracts/schema';
import {freezeJson} from './prepared.ts';
import {isKnownSubscriptionModel, SUBSCRIPTION_ROUTES, subscriptionRouteByEndpoint} from './subscription-routes.ts';

export const LIVE_API_MODELS: readonly string[] = Object.freeze([
  'step-5',
  'deepseek-flash',
  'MiniMax-M3.1-Flash',
  'glm-5.4',
]);

export function knownRegistryModels(): readonly string[] {
  const models = new Set<string>(LIVE_API_MODELS);
  for (const route of Object.values(SUBSCRIPTION_ROUTES)) {
    for (const model of route.defaultModels) {
      models.add(model);
    }
  }
  return [...models];
}

export interface LivePlan {
  schema_version:'quizs.live-plan.v1';plan_id:string;purpose:'qualification'|'qualified';
  endpoint:string;model:string;credential_ref:string;account_partition:string;authorization_digest:string;
  expires_at_ms:number;max_requests:number;max_attempts:number;
  cost_policy:'bounded_microusd'|'user_unbounded';max_cost_microusd:string|null;
  max_tool_calls:number;max_input_bytes:number;max_response_bytes:number;max_object_bytes:number;max_output_tokens:number;
  context_limit_tokens:number;window_policy:'require_verified_bound'|'observe_qualification'|'accept_unverified_window';queue_timeout_ms:number;turn_timeout_ms:number;
  cache:{mode:'automatic_prefix';max_ttl_seconds:null;max_storage_microusd:'0'};
  response_format?:{type:'json_object'};
  final_response_policy?:'last_request_without_tools'|'json_final_only_v1'|'fenced_json_final_once_v1';
  final_response_reserve_ms?:number;
}
const integer=(maximum:number,minimum=1)=>({type:'integer',minimum,maximum});
const livePlanProperties={
  schema_version:{const:'quizs.live-plan.v1'},plan_id:{type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'},
  purpose:{enum:['qualification','qualified']},endpoint:{type:'string',minLength:1,maxLength:2048},
  model:{type:'string',minLength:1,maxLength:256},credential_ref:{type:'string',pattern:'^quizs:(?:provider|account):[a-z0-9][a-z0-9_.-]{0,95}$'},
  account_partition:digestSchema,authorization_digest:digestSchema,expires_at_ms:integer(8640000000000000),
  max_requests:integer(1000000),max_attempts:integer(1000000),
  cost_policy:{enum:['bounded_microusd','user_unbounded']},max_cost_microusd:{type:['string','null'],pattern:'^[1-9][0-9]{0,29}$'},
  // ThemisTally's exec post: 142 pi attempts used a median of 74 tool calls, p90 139, at most 214 (2026-11-23).
  max_tool_calls:integer(512,0),max_input_bytes:integer(4194304),max_response_bytes:integer(8388608),max_object_bytes:integer(8388608),
  max_output_tokens:integer(64000),context_limit_tokens:integer(1000000),window_policy:{enum:['require_verified_bound','observe_qualification','accept_unverified_window']},
  queue_timeout_ms:integer(2147483647),turn_timeout_ms:integer(2147483647),
  cache:closedObject({mode:{const:'automatic_prefix'},max_ttl_seconds:{type:'null'},max_storage_microusd:{const:'0'}}),
  response_format:closedObject({type:{const:'json_object'}}),
  final_response_policy:{enum:['last_request_without_tools','json_final_only_v1','fenced_json_final_once_v1']},
  final_response_reserve_ms:integer(2147483647),
};
export const livePlanSchema=closedObject(livePlanProperties,Object.keys(livePlanProperties).filter(key=>!['response_format','final_response_policy','final_response_reserve_ms'].includes(key)));
const validate=createSchemaValidator().compile<LivePlan>(livePlanSchema);
export function httpsEndpoint(endpoint:string):string {
  try{
    const url=new URL(endpoint);
    if(url.protocol!=='https:'||url.href!==endpoint||url.username||url.password||url.search||url.hash||/%|\\/.test(endpoint)||!url.hostname)throw 0;
    return url.href;
  }catch{throw new QuizsError('LIVE_PLAN','Expected canonical HTTPS endpoint without credentials, query, fragment or escapes',2);}
}
export function assertLivePlan(value:unknown,now=Date.now()):asserts value is LivePlan {
  let copy:unknown;
  try{copy=parseJson(canonicalJson(value));}catch{throw new QuizsError('LIVE_PLAN','Expected a pure JSON probe plan',2);}
  if(!validate(copy))throw new QuizsError('LIVE_PLAN','Invalid or incomplete approved probe plan',2);
  const plan=copy as LivePlan;httpsEndpoint(plan.endpoint);
  if(plan.model.trim().length===0)throw new QuizsError('LIVE_PLAN','Approved probe plan requires a non-empty model',2);
  const isAccountRef=plan.credential_ref.startsWith('quizs:account:');
  const subRoute=subscriptionRouteByEndpoint(plan.endpoint);
  if(!isAccountRef&&!subRoute&&!LIVE_API_MODELS.includes(plan.model)&&!isKnownSubscriptionModel(plan.model)){
    throw new QuizsError('LIVE_PLAN','Model is not registered in the live provider registry',2);
  }
  if((plan.cost_policy==='user_unbounded')!==(plan.max_cost_microusd===null))throw new QuizsError('LIVE_PLAN','Money policy and limit disagree',2);
  if(plan.max_attempts<plan.max_requests||plan.max_input_bytes>plan.max_object_bytes)throw new QuizsError('LIVE_PLAN','Inconsistent plan limits',2);
  if(plan.window_policy==='observe_qualification'&&plan.purpose!=='qualification')throw new QuizsError('LIVE_PLAN','Unverified token observation is restricted to explicit qualification probes',2);
  if(plan.window_policy==='accept_unverified_window'&&plan.purpose!=='qualified')throw new QuizsError('LIVE_PLAN','Context risk acceptance belongs to an explicit ordinary-worker plan',2);
  if(plan.final_response_policy==='last_request_without_tools'&&plan.purpose!=='qualified')throw new QuizsError('LIVE_PLAN','Final-response policy belongs to an explicit ordinary-worker plan',2);
  if(plan.final_response_policy==='fenced_json_final_once_v1'&&(plan.purpose!=='qualified'||plan.max_requests<2||plan.response_format!==undefined))throw new QuizsError('LIVE_PLAN','Fenced JSON final policy requires a qualified text plan with at least two requests',2);
  if(plan.final_response_reserve_ms!==undefined&&(plan.final_response_policy!=='fenced_json_final_once_v1'||plan.final_response_reserve_ms>=plan.turn_timeout_ms))throw new QuizsError('LIVE_PLAN','Final-response time reserve requires a fenced policy and must fit the turn timeout',2);
  if(plan.final_response_policy==='json_final_only_v1'&&plan.response_format?.type!=='json_object')throw new QuizsError('LIVE_PLAN','Final-only JSON policy requires its frozen JSON output contract',2);
  if(!Number.isFinite(now)||plan.expires_at_ms<=now)throw new QuizsError('LIVE_PLAN_EXPIRED','Approved probe plan has expired',5);
}
export function freezeLivePlan(value:unknown):LivePlan {assertLivePlan(value);return freezeJson(value);}
export function livePlanDigest(value:unknown):string {return digest('approved-live-plan',value);}
export function budgetLimitsForPlan(plan:LivePlan):BudgetLimits {
  assertLivePlan(plan);
  return {plan_id:plan.plan_id,binding_digest:livePlanDigest(plan),max_requests:plan.max_requests,max_attempts:plan.max_attempts,
    max_cost_microusd:plan.max_cost_microusd,expires_at_ms:plan.expires_at_ms,
    ...(plan.cost_policy==='user_unbounded'?{cost_policy:'user_unbounded' as const}:{})};
}
