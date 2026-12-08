import { QuizsError, SCHEMA_VERSION } from './index.ts';
import type { JsonObject } from './index.ts';
import { closedObject, countSchema, createSchemaValidator, digestSchema, idSchema, JSON_SCHEMA_DIALECT, nullableCountSchema, textSchema, utcSchema } from './schema.ts';
import { providerProfileSchema } from './profile-schema.ts';
import { usageSchema } from './usage-schema.ts';
import { localAuthorizationSchema, simulatedAuthorizationSchema, readonlyAuthorizationSchema, readOnlyToolContextSchema, worktreeAuthorizationSchema, worktreeToolContextSchema } from './authorization.ts';
import {nativeEvidenceSchema} from './response-schema.ts';
const {$id:_profileId,...embeddedProfileSchema}=providerProfileSchema;
const thinkingLevel={enum:['off','low','medium','high','xhigh','max']};
export const thinkingSchema=closedObject({requested:thinkingLevel,mapped:thinkingLevel,effective:{enum:[...thinkingLevel.enum,null]},
  verification_status:{enum:['mapped_only','unknown','simulated_confirmed','provider_reported']},mapping_rule_ref:idSchema,
  degradation:{anyOf:[{type:'null'},closedObject({reason:{type:'string',minLength:1,maxLength:1024},policy:{const:'cap'}})]}});
const positive={type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER};
export const budgetsSchema=closedObject({max_requests:positive,max_tool_calls:countSchema,max_input_bytes:positive,max_response_bytes:positive,
  max_object_bytes:{type:'integer',minimum:4096,maximum:8*1024*1024},tool_preview_bytes:positive,heartbeat_ms:{type:'integer',minimum:1,maximum:60000},final_reserve_ms:positive});
export const sourceSchema=closedObject({source_id:idSchema,kind:{const:'explicit_file'},path:{type:'string',minLength:1,maxLength:32767},digest:digestSchema,layer:{enum:['L1','L2','L3','L4']}});
export const usageSummarySchema=closedObject({total_input:nullableCountSchema,cache_read:nullableCountSchema,cache_write:nullableCountSchema,output:nullableCountSchema,reasoning:nullableCountSchema,
  cost_microusd:{anyOf:[{type:'null'},{type:'string',pattern:'^(0|[1-9][0-9]*)$'}]},cost_source:{enum:['simulated','unknown']},currency:{const:'USD'},unknown_attempts:countSchema});
export const finalResponseDecisionSchema=closedObject({phase:{enum:['tools','draft','repair']},trigger:{enum:['tools','request_limit','time_reserve','repair']},remaining_ms:countSchema,reserve_ms:positive});
const requestIds={logical_request_id:idSchema,physical_attempt_id:idSchema};
const emptyList={type:'array',maxItems:0};
const metadata={type:'object',additionalProperties:true};
const toolName={enum:['read','write','ls','grep','find','edit','bash']};
const rejectedCall=(name:Record<string,unknown>,reason:Record<string,unknown>)=>closedObject({call_id:idSchema,name,arguments_digest:digestSchema,reason,
  effect_status:{const:'not_started'},field:{type:['string','null'],maxLength:64}},['call_id','name','arguments_digest','reason','effect_status']);
const payloads:Record<string,Record<string,unknown>>={
  init:{test_only:{type:'boolean'},provider:idSchema,model:idSchema,tools:{type:'array',maxItems:7,items:closedObject({name:toolName,schema_digest:digestSchema})},
    tools_digest:digestSchema,context_manifest:{type:'array',maxItems:256,items:sourceSchema},mcp_servers:emptyList,rules:emptyList,memory_files:emptyList,skills:emptyList,extensions:emptyList,
    thinking:thinkingSchema,registry_version:{enum:['quizs.local-registry.v2','quizs.provider-registry.v3']},profile:embeddedProfileSchema,profile_digest:digestSchema,policy_status:{enum:['test_only','official_api']},
    budgets:budgetsSchema,session_revision:countSchema,stable_prefix_digest:digestSchema,provider_provenance:metadata,
    authorization:localAuthorizationSchema,authorization_digest:digestSchema,
    provider_concurrency:closedObject({scope:digestSchema,capacity:{type:'integer',minimum:1,maximum:1024},state_directory_digest:digestSchema})},
  request:{...requestIds,prepared:closedObject({body_digest:digestSchema,ir_digest:digestSchema,native_digest:digestSchema,profile_digest:digestSchema,stable_prefix_digest:digestSchema,
    count:closedObject({kind:{const:'exact'},unit:{enum:['fixture_utf8_bytes','http_body_bytes']},value:countSchema,input_digest:digestSchema}),
    response_byte_limit:{type:'integer',minimum:1,maximum:8*1024*1024},enforced_output_limit:nullableCountSchema,output_limit_unit:{const:'tokens'},wire_observability:{enum:['simulated','captured']}},
    ['body_digest','ir_digest','native_digest','profile_digest','stable_prefix_digest','count','response_byte_limit','enforced_output_limit','wire_observability'])},
  queued:{...requestIds,scope:digestSchema,position:countSchema,occupied:countSchema,capacity:{type:'integer',minimum:1,maximum:1024}},
  transport:{...requestIds,transport:{enum:['http_sse','https_sse']},endpoint_digest:digestSchema,sent_body_digest:digestSchema,response_body_digest:digestSchema,
    response_bytes:countSchema,http_status:{type:['integer','null'],minimum:100,maximum:599},protocol_completed:{type:'boolean'}},
  usage:{...requestIds,observation:usageSchema},
  provider_response:{...requestIds,evidence:nativeEvidenceSchema},
  message_start:{...requestIds,role:{const:'assistant'}},
  message_delta:{text:textSchema},
  message_end:{model:idSchema,complete:{const:true},tool_calls:countSchema},
  tool_call:{call_id:idSchema,name:toolName,arguments_digest:digestSchema,authorized:{const:true}},
  tool_result:{call_id:idSchema,effect_status:{const:'completed'},object_ref:digestSchema,preview:textSchema,truncated:{type:'boolean'},total_bytes:countSchema},
  // Q3 E-12: a native business error that proves zero publication is returned to the model as evidence,
  // together with a not_started result for every call the stopped batch never executed. POLICY denials,
  // UNKNOWN effects and provider-format defects never use this event; they still end the turn. TT M21: except a
  // read-only call the native backend refused by policy (error_class POLICY, reason REPARSE_POINT, HARD_LINK, ALIAS
  // or PATH) while the worktree face's denial bound is above 0.
  tool_error:{...requestIds,call_id:idSchema,name:toolName,arguments_digest:digestSchema,
    error_class:{type:'string',minLength:1,maxLength:128},effect_status:{enum:['failed','not_started']},
    reason:{type:['string','null'],maxLength:64},object_ref:digestSchema,preview:textSchema,truncated:{type:'boolean'},total_bytes:countSchema},
  tool_batch_rejected:{...requestIds,calls:{type:'array',minItems:1,maxItems:256,items:{anyOf:[
    // TT M11: COMMAND_DENIED, a bash call the argv policy refused while the turn's command-denial bound is above 0. TT M17:
    // PATH_FORM_DENIED, a path or glob the path rules refused under the same bound.
    rejectedCall(toolName,{enum:['INVALID_REGEX','PATH_ABSENT','BATCH_REJECTED','INVALID_ARGUMENT_JSON','ARGUMENT_SCHEMA','ARGUMENTS_TOO_LARGE','NOT_A_FILE_PATH',
      'COMMAND_DENIED','PATH_FORM_DENIED']}),
    // TT M17: TOOL_NOT_AUTHORIZED, a call to a tool outside the approved set under that bound, keeps the name the model sent.
    rejectedCall(idSchema,{const:'TOOL_NOT_AUTHORIZED'})]}}},
  // TT M7: a fenced final answer that parsed but missed the caller's --final-schema. 'repair' spends the turn's one
  // format-correction request on it; 'deliver' passes the parsed answer on unchanged for the caller's own verification.
  final_schema_rejected:{...requestIds,errors:{type:'array',minItems:1,maxItems:8,items:{type:'string',minLength:1,maxLength:300}},
    action:{enum:['repair','deliver']}},
  // TT M8: with --final-schema, a fenced final that does not parse spends the one correction on a message naming what is wrong.
  final_format_rejected:{...requestIds,errors:{type:'array',minItems:1,maxItems:8,items:{type:'string',minLength:1,maxLength:300}}},
  // TT M9: an overloaded provider refused the request before any generation (MiniMax HTTP 529 overloaded_error); the same
  // request goes out again after wait_ms as a new physical attempt. Nothing ran, so no tool is replayed. TT M19 adds two
  // variants with reason upstream_unavailable (see quizsEventSchema).
  retry:{logical_request_id:idSchema,previous_attempt_id:idSchema,next_attempt_no:{type:'integer',minimum:2,maximum:16},
    reason:{const:'overloaded_error'},wait_ms:countSchema},
  heartbeat:{phase:{enum:['initializing','queued','provider','tools']},elapsed_ms:countSchema,remaining_ms:countSchema},
};
const envelope={schema_version:{const:SCHEMA_VERSION},event_id:{type:'string',pattern:'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'},
  session_id:{type:'string',pattern:'^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$'},turn_id:idSchema,seq:positive,at:utcSchema};
export const RESERVED_EVENT_FIELDS=new Set([...Object.keys(envelope),'type']);
const resultCore={stop_reason:{enum:['COMPLETED','USAGE_ERROR','QUOTA_HELD','UPSTREAM_ERROR','CANCELLED','POLICY_DENIED','INTERNAL_ERROR']},
  exit_code:{enum:[0,2,3,4,5,6,7]},error_class:{type:['string','null'],minLength:1,maxLength:128},final_text:textSchema};
const resultStats={thinking:thinkingSchema,actual_model:{type:['string','null'],minLength:1,maxLength:128},usage:usageSummarySchema,
  physical_attempts:countSchema,tool_calls:countSchema,test_only:{type:'boolean'},external_requests:countSchema,external_cost_microusd:{type:['string','null'],pattern:'^(0|[1-9][0-9]*)$'},local_http_attempts:countSchema,
  cache:closedObject({observed:{type:['boolean','null']},source:{enum:['unknown','provider_reported']}}),elapsed_ms:countSchema};
const errorFields={cancel_source:{enum:['signal','deadline','budget_controller']},cancel_reason:idSchema,call_id:idSchema,
  retry_at:{anyOf:[{type:'null'},utcSchema]},retry_at_source:{enum:['unknown','http_header']},http_status:{type:'integer',minimum:100,maximum:599},error_details:metadata};
const resultExtra={...errorFields,not_started_tool_calls:{anyOf:[{type:'null'},{type:'array',maxItems:128,items:closedObject({call_id:idSchema,name:toolName})}]},not_started_tool_calls_count:countSchema};
const detailsValidator=createSchemaValidator();
const detailFields=Object.entries(errorFields).filter(([key])=>key!=='error_details').map(([key,schema])=>[key,detailsValidator.compile(schema)] as const);
export function reportErrorDetails(details:JsonObject):JsonObject {
  if(Object.keys(details).length===0)return {};
  const summary:JsonObject={error_details:details};
  for(const [key,valid] of detailFields)if(Object.hasOwn(details,key)&&valid(details[key]))summary[key]=details[key];
  return summary;
}
const matchingOutcome={oneOf:Object.entries({0:'COMPLETED',2:'USAGE_ERROR',3:'QUOTA_HELD',4:'UPSTREAM_ERROR',5:'CANCELLED',6:'POLICY_DENIED',7:'INTERNAL_ERROR'}).map(([code,reason])=>({
  properties:{exit_code:{const:Number(code)},stop_reason:{const:reason},...(code==='0'?{error_class:{type:'null'}}:{final_text:{const:''},error_class:{type:'string'}})},required:['exit_code','stop_reason'],
}))};
const validateTurnResult=createSchemaValidator().compile({...closedObject({...resultCore,...resultStats,...resultExtra},[...Object.keys(resultCore),...Object.keys(resultStats)]),...matchingOutcome});
export function assertTurnResult(value:unknown):void {
  if(!validateTurnResult(value))throw new QuizsError('EVENT_SCHEMA','Turn result does not match the versioned local protocol');
  assertStats(value as JsonObject);
}
function assertStats(value:JsonObject):void {
  if((value.test_only===true&&(value.external_requests!==0||value.external_cost_microusd!=='0'))||
    (typeof value.external_requests==='number'&&typeof value.physical_attempts==='number'&&value.external_requests>value.physical_attempts)){
    throw new QuizsError('EVENT_SCHEMA','Contradictory test-only or external request accounting');
  }
}
function event(type:string,payload:Record<string,unknown>,optional:Record<string,unknown>={}) {
  return closedObject({...envelope,type:{const:type},...payload,...optional},[...new Set([...Object.keys(envelope),'type',...Object.keys(payload)])]);
}
export const quizsEventSchema={
  $schema:JSON_SCHEMA_DIALECT,$id:'https://quizs.local/schemas/events.v3',
  oneOf:[
    ...Object.entries(payloads).filter(([type])=>type!=='init').map(([type,payload])=>event(type,payload,type==='request'?{final_response_decision:finalResponseDecisionSchema}:{})),
    // TT M19: a thrown gateway failure (its HTTP status, 502 or 503) or a connection failure before anything went out (attempt
    // outcome not_sent), resent like an overload. No output of the failed attempt reached the turn, so no tool is replayed.
    event('retry',{...payloads.retry!,reason:{const:'upstream_unavailable'},http_status:{enum:[502,503]}}),
    event('retry',{...payloads.retry!,reason:{const:'upstream_unavailable'},attempt_outcome:{const:'not_sent'}}),
    event('init',{...payloads.init!,authorization:simulatedAuthorizationSchema,
      tools:{type:'array',maxItems:3,items:closedObject({name:{enum:['read','write','ls']},schema_digest:digestSchema})}}),
    event('init',{...payloads.init!,authorization:readonlyAuthorizationSchema,tool_context:readOnlyToolContextSchema,
      tools:{type:'array',maxItems:4,items:closedObject({name:{enum:['read','grep','find','ls']},schema_digest:digestSchema})}}),
    event('init',{...payloads.init!,authorization:worktreeAuthorizationSchema,tool_context:worktreeToolContextSchema,
      tools:{type:'array',maxItems:7,items:closedObject({name:{enum:['bash','edit','find','grep','ls','read','write']},schema_digest:digestSchema})}}),
    {...event('result',{...resultCore,...resultStats},resultExtra),...matchingOutcome},
    event('result',{...resultCore,stop_reason:{const:'INTERNAL_ERROR'},error_class:{const:'RECOVERY_UNKNOWN'},exit_code:{const:7},final_text:{const:''},recovery:{type:'string',minLength:1,maxLength:1024}}),
    {...event('result',{...resultCore,exit_code:{enum:[2,3,4,5,6,7]},session_id:{type:'null'},turn_id:{type:'null'},seq:{const:1}}),...matchingOutcome},
  ],
};
const validate=createSchemaValidator().compile(quizsEventSchema);
/** Lexical JSON/Unicode/depth checks occur at the encoding boundary before this structural check. */
export function assertQuizsEvent(value:unknown):void {
  if(!validate(value))throw new QuizsError('EVENT_SCHEMA','Event does not match the versioned local protocol');
  const event=value as JsonObject;if(event.type==='result'&&Object.hasOwn(event,'test_only'))assertStats(event);
}
