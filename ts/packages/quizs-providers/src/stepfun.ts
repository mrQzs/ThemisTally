import {canonicalJson,byteDigest,digest,parseJson} from '@themis/quizs-base/encoding';
import {QuizsError} from '@themis/quizs-contracts';
import type {JsonObject} from '@themis/quizs-contracts';
import type {ProviderInput,ProviderProfile,PreparedRequest} from '@themis/quizs-contracts/provider';
import {assertProviderProfile} from '@themis/quizs-contracts/profile-schema';
import {createSchemaValidator} from '@themis/quizs-contracts/schema';
import {continuationSchema} from '@themis/quizs-contracts/continuation-schema';
import {assertLivePlan} from './live-plan.ts';
import type {LivePlan} from './live-plan.ts';
import {freezeJson,validatePrepared} from './prepared.ts';
import {JSON_FINAL_RESPONSE_POLICY,FINAL_RESPONSE_MESSAGE,assertFinalResponsePayload} from './final-response.ts';
import {STEPFUN_HTTP_ERRORS} from './live-transport.ts';
import type {HttpErrorPolicy} from './live-transport.ts';

export const STEPFUN_ENDPOINT='https://api.stepfun.com/step_plan/v1/chat/completions';
// Account identity is not returned by this route. All Step Plan credentials share
// one local scope; profile capacity defaults to 1 with an explicit shadow opt-in to 2 or the exec post's opt-in to 4.
export const STEPFUN_CONCURRENCY_SCOPE='stepfun-cn-step-plan:local-authority';
/** What differs between the approved Chat Completions routes; request shape, origin binding, gates and decoder are shared. */
export interface ChatRoute {
  readonly profileId:string;readonly endpoint:string;readonly concurrencyScope:string;
  /** The fixed native reasoning control sent beside reasoning_effort, which carries the mapped Quizs level. */
  readonly reasoning:JsonObject;
  readonly dialect:'stepfun'|'deepseek'|'minimax'|'glm';readonly httpErrors:HttpErrorPolicy;
}
export const STEPFUN_ROUTE:ChatRoute=Object.freeze({profileId:'stepfun-cn-step-plan',endpoint:STEPFUN_ENDPOINT,concurrencyScope:STEPFUN_CONCURRENCY_SCOPE,
  reasoning:Object.freeze({reasoning_format:'deepseek-style'}),dialect:'stepfun',httpErrors:STEPFUN_HTTP_ERRORS});
const validateContinuation=createSchemaValidator().compile(continuationSchema);
// ThemisTally's exec post runs step-5 (the user, 2026-12-01: "step更新了 使用最新的模型"). The Step Plan lists Step 5 beside Step 5
// Preview on this endpoint and credit rule, and a reconnaissance that day saw step-5 stream like step-5-preview: the same envelope,
// choice, delta and usage keys, identical reasoning aliases, length stops, and the model field exactly "step-5".
export function makeStepFunProfile(options:{accountPartition:string;verifiedAt:string;validUntil:string;shadowCapacity?:2;capacity?:4}):ProviderProfile {
  if(!/^[a-f0-9]{64}$/.test(options.accountPartition))throw new QuizsError('PROFILE_SCHEMA','Expected a bound account partition',2);
  if(options.shadowCapacity!==undefined&&options.shadowCapacity!==2)throw new QuizsError('PROFILE_SCHEMA','Shadow capacity opt-in must be exactly 2',2);
  if(options.capacity!==undefined&&(options.capacity!==4||options.shadowCapacity!==undefined))
    throw new QuizsError('PROFILE_SCHEMA','StepFun capacity opt-in must be exactly 4, without the shadow opt-in',2);
  const profile:ProviderProfile={id:'stepfun-cn-step-plan',revision:'stepfun-chat-v2-20261201',model:'step-5',endpoint:STEPFUN_ENDPOINT,
    test_only:false,transport:'https_sse',protocol:'stepfun.chat.v1',policy_status:'official_api',thinking:['low','medium','high'],
    counting:'exact_http_body_bytes_tokens_unverified',cache:'automatic_prefix_lru',pricing:'step_plan_credits_unknown',
    // 4 when the qualification approval records it for ThemisTally's exec post (2026-11-23): up to four parallel exec attempts,
    // as the post ran through pi without any limit.
    concurrency_scope:STEPFUN_CONCURRENCY_SCOPE,concurrency_limit:options.capacity??options.shadowCapacity??1,usage_scope:'attempt_with_zero_baseline',
    registry_version:'quizs.provider-registry.v3',verified_at:options.verifiedAt,valid_until:options.validUntil,
    context_limit_tokens:1000000,output_limit_tokens:64000,image_input:false,thinking_confirmation:'unreported',
    capabilities:{text:true,tool_calls:true,streaming:'complete_response_only',host_filesystem:false,shell:false,remote_cache:true,compaction:false,strict_window:false},
    usage_mapping:{total_input:'includes_cache',cache_read:'input_subset',cache_write:'input_subset',reasoning:'output_subset',source:'provider_reported'},
    billing:'step_plan_credits',risk_acceptance:{accepted:false,source:null},evidence_refs:[
      'https://platform.stepfun.com/docs/zh/step-plan/overview','https://platform.stepfun.com/docs/zh/step-plan/pricing',
      'https://platform.stepfun.com/docs/zh/guides/models/step-5','https://platform.stepfun.com/docs/zh/api-reference/token-count',
      'ts/tests/quizs/fixtures/stepfun/recon.sse']};
  assertProviderProfile(profile);return freezeJson(profile);
}
export function stepFunBinding(profile:ProviderProfile,plan:LivePlan):string {
  return digest('stepfun-continuation-origin',{profile_digest:digest('profile',profile),endpoint:plan.endpoint,model:plan.model,
    protocol:profile.protocol,account_partition:plan.account_partition,credential_ref:plan.credential_ref,
    ...(plan.response_format?{response_format:plan.response_format}:{}),
    ...(plan.final_response_policy?{final_response_policy:plan.final_response_policy}:{}),
    ...(plan.final_response_reserve_ms!==undefined?{final_response_reserve_ms:plan.final_response_reserve_ms}:{})});
}
export function assertStepFunRoute(profile:ProviderProfile,plan:LivePlan):void {assertChatRoute(STEPFUN_ROUTE,profile,plan);}
export function assertChatRoute(route:ChatRoute,profile:ProviderProfile,plan:LivePlan):void {
  assertProviderProfile(profile);assertLivePlan(plan);
  if(profile.test_only||profile.id!==route.profileId||plan.endpoint!==route.endpoint||plan.model!==profile.model||profile.endpoint!==plan.endpoint||
    profile.concurrency_scope!==route.concurrencyScope){
    throw new QuizsError('ROUTE_BINDING','The approved live route or model changed',2);
  }
  if(profile.valid_until===null||Date.now()>=Date.parse(profile.valid_until))throw new QuizsError('PROFILE_EXPIRED','Live profile verification expired',2);
}
export function prepareStepFunRequest(input:ProviderInput,profile:ProviderProfile,plan:LivePlan):PreparedRequest {return prepareChatRequest(STEPFUN_ROUTE,input,profile,plan);}
export function prepareChatRequest(route:ChatRoute,input:ProviderInput,profile:ProviderProfile,plan:LivePlan):PreparedRequest {
  assertChatRoute(route,profile,plan);
  if(input.model!==profile.model||!profile.thinking.includes(input.thinking))throw new QuizsError('USAGE','Unsupported model or reasoning effort for this route',2);
  if(!Number.isSafeInteger(input.output_limit_bytes)||input.output_limit_bytes<1||input.output_limit_bytes>plan.max_response_bytes)throw new QuizsError('USAGE','Response byte limit exceeds approved plan',2);
  const binding=stepFunBinding(profile,plan),messages:JsonObject[]=[{role:'system',content:input.system}];
  for(const message of input.messages){
    if(message.role==='user'){
      if(message.continuation||message.tool_calls||message.call_id)throw new QuizsError('CONTINUATION_MISMATCH','Invalid user history fields',2);
      messages.push({role:'user',content:message.content});
    }else if(message.role==='tool'){
      if(!message.call_id||message.continuation||message.tool_calls)throw new QuizsError('CONTINUATION_MISMATCH','Invalid tool result history',2);
      messages.push({role:'tool',content:message.content,tool_call_id:message.call_id});
    }else if(message.role==='assistant'){
      if(!message.continuation)throw new QuizsError('CONTINUATION_REQUIRED','Native assistant state is required for live continuation',2);
      if(message.continuation.binding_digest!==binding)throw new QuizsError('CONTINUATION_BINDING','Native state belongs to a different route, account or credential binding',2);
      if(!validateContinuation(message.continuation))throw new QuizsError('CONTINUATION_MISMATCH','Invalid native assistant continuation',2);
      const native=message.continuation.message;
      const calls=message.tool_calls?.map(call=>({id:call.id,type:'function',function:{name:call.name,arguments:call.arguments}}))??[];
      if(message.call_id||native.content!==message.content||canonicalJson(native.tool_calls??[])!==canonicalJson(calls)){
        throw new QuizsError('CONTINUATION_MISMATCH','Native state disagrees with semantic assistant history',2);
      }
      messages.push(native);
    }else throw new QuizsError('USAGE','Unsupported history role',2);
  }
  const finalJson=input.tools.length===0&&canonicalJson(input.messages.at(-1)??null)===canonicalJson(FINAL_RESPONSE_MESSAGE);
  const outputFormat=plan.final_response_policy===JSON_FINAL_RESPONSE_POLICY&&!finalJson?undefined:plan.response_format;
  const native={model:input.model,messages,reasoning_effort:input.thinking,...route.reasoning,
    stream:true,stream_options:{include_usage:true},max_tokens:plan.max_output_tokens,
    ...(outputFormat?{response_format:outputFormat}:{}),
    ...(input.tools.length?{tools:input.tools.map(tool=>({type:'function',function:{name:tool.name,description:tool.description,parameters:tool.schema}}))}:{})};
  const body=canonicalJson(native),bytes=Buffer.from(body),hash=byteDigest(bytes);
  if(bytes.length>plan.max_input_bytes)throw new QuizsError('CONTEXT_BUDGET_EXCEEDED','Final native request exceeds approved input bytes',2);
  return freezeJson({body,body_digest:hash,ir_digest:digest('semantic-ir',input),native_digest:digest('native-payload',native),
    profile_digest:digest('profile',profile),stable_prefix_digest:input.stable_prefix_digest,
    count:{kind:'exact',unit:'http_body_bytes',value:bytes.length,input_digest:hash},response_byte_limit:input.output_limit_bytes,
    enforced_output_limit:plan.max_output_tokens,output_limit_unit:'tokens',wire_observability:'captured'});
}
export function validateStepFunPrepared(request:PreparedRequest,profile:ProviderProfile,plan:LivePlan):void {validateChatPrepared(STEPFUN_ROUTE,request,profile,plan);}
export function validateChatPrepared(route:ChatRoute,request:PreparedRequest,profile:ProviderProfile,plan:LivePlan):void {
  assertChatRoute(route,profile,plan);validatePrepared(request,profile);
  const native=parseJson(request.body) as JsonObject;
  assertChatNativeContract(route,native,plan);
  if(native.model!==profile.model||native.max_tokens!==plan.max_output_tokens||request.enforced_output_limit!==plan.max_output_tokens||
    request.output_limit_unit!=='tokens'||request.count.unit!=='http_body_bytes'||native.stream!==true||
    Object.entries(route.reasoning).some(([key,value])=>canonicalJson(native[key]??null)!==canonicalJson(value))||
    !profile.thinking.includes(native.reasoning_effort as ProviderInput['thinking'])||request.native_digest!==digest('native-payload',native)||
    Buffer.byteLength(request.body)>plan.max_input_bytes||request.response_byte_limit>plan.max_response_bytes){
    throw new QuizsError('PREPARED_MISMATCH','Prepared live request differs from approved native limits');
  }
}
export function assertStepFunNativeContract(native:JsonObject,plan:LivePlan,errorClass='PREPARED_MISMATCH'):void {assertChatNativeContract(STEPFUN_ROUTE,native,plan,errorClass);}
export function assertChatNativeContract(route:ChatRoute,native:JsonObject,plan:LivePlan,errorClass='PREPARED_MISMATCH'):void {
  const allowed=['model','messages','reasoning_effort',...Object.keys(route.reasoning),'stream','stream_options','max_tokens','tools','response_format'];
  if(plan.final_response_policy===JSON_FINAL_RESPONSE_POLICY){
    const final=(!Array.isArray(native.tools)||native.tools.length===0)&&Array.isArray(native.messages)&&
      canonicalJson(native.messages.at(-1)??null)===canonicalJson(FINAL_RESPONSE_MESSAGE);
    if(Object.keys(native).some(key=>!allowed.includes(key))||
      (final?canonicalJson(native.response_format??null)!==canonicalJson({type:'json_object'}):
        Object.hasOwn(native,'response_format')||!Array.isArray(native.tools)||native.tools.length===0)){
      throw new QuizsError(errorClass,'Native request differs from the frozen JSON response phase',2);
    }
    if(final)assertFinalResponsePayload(native,errorClass);
    return;
  }
  if(Object.keys(native).some(key=>!allowed.includes(key))||
    canonicalJson(native.response_format??null)!==canonicalJson(plan.response_format??null)||
    (Object.hasOwn(native,'response_format')&&native.response_format===null)){
    throw new QuizsError(errorClass,'Native request differs from the frozen output contract',2);
  }
}
