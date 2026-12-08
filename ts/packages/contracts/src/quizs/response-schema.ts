import { ProviderFailure } from './provider.ts';
import type { ProviderResponse, TransportEvidence } from './provider.ts';
import { closedObject, countSchema, createSchemaValidator, digestSchema, idSchema, JSON_SCHEMA_DIALECT, textSchema, utcSchema } from './schema.ts';
import { usageSchema } from './usage-schema.ts';
import {continuationSchema} from './continuation-schema.ts';
export const transportEvidenceSchema=closedObject({transport:{enum:['http_sse','https_sse']},endpoint_digest:digestSchema,sent_body_digest:digestSchema,response_body_digest:digestSchema,
  response_bytes:countSchema,http_status:{type:['integer','null'],minimum:100,maximum:599},protocol_completed:{type:'boolean'}});
export const nativeEvidenceSchema=closedObject({response_id:idSchema,model:{type:['string','null'],minLength:1,maxLength:128},finish_reason:{enum:['stop','tool_calls','length','content_filter','sensitive','model_context_window_exceeded']},usage:{type:['object','null']}});
export const providerResponseSchema={
  $schema:JSON_SCHEMA_DIALECT,$id:'https://quizs.local/schemas/provider-response.v3',
  ...closedObject({
    model:{type:['string','null'],minLength:1,maxLength:128},thinking:{enum:['off','low','medium','high','xhigh','max',null]},text:textSchema,complete:{type:'boolean'},
    tool_calls:{type:'array',maxItems:128,items:closedObject({id:idSchema,name:idSchema,arguments:textSchema})},
    usage:{type:'array',maxItems:10000,items:usageSchema},
    error:closedObject({class:{enum:['RATE_LIMIT','QUOTA','BILLING','AUTH','UPSTREAM','TIMEOUT','REFUSAL']},retry_at:{anyOf:[{type:'null'},utcSchema]},
      provider_code:{type:['string','null'],minLength:1,maxLength:128},retry_at_source:{enum:['unknown','http_header']}},['class']),
    transport_evidence:transportEvidenceSchema,
    continuation:continuationSchema,
    native_evidence:nativeEvidenceSchema,
  },['model','text','complete','tool_calls','usage']),
};
const validate=createSchemaValidator().compile<ProviderResponse>(providerResponseSchema);
export function assertProviderResponse(value:unknown):asserts value is ProviderResponse {
  if(!validate(value))throw new ProviderFailure('PROVIDER_FORMAT','Invalid normalized provider response',4,'unknown',{format_reason:'NORMALIZED_RESPONSE'});
  const response=value;
  const wire=response.transport_evidence;
  if(response.complete&&wire&&!(wire.protocol_completed&&wire.http_status===200)&&
    !(response.error&&wire.transport==='https_sse'&&!wire.protocol_completed&&wire.http_status!==null&&wire.http_status>=400)){
    throw new ProviderFailure('PROVIDER_FORMAT','Contradictory provider completion evidence',4,'unknown',{format_reason:'COMPLETION_EVIDENCE'});
  }
}
export interface ProviderFailureState {attemptOutcome:'not_sent'|'complete'|'unknown';transportEvidence:TransportEvidence|null}
const validateFailureState=createSchemaValidator().compile<ProviderFailureState>(closedObject({attemptOutcome:{enum:['not_sent','complete','unknown']},
  transportEvidence:{anyOf:[{type:'null'},transportEvidenceSchema]}}));
export function assertProviderFailureState(value:unknown,transport:'in_process_fixture'|'http_sse'|'https_sse'):asserts value is ProviderFailureState {
  if(!validateFailureState(value))throw new ProviderFailure('PROVIDER_FORMAT','Invalid provider failure outcome',4,'unknown');
  const evidence=value.transportEvidence;
  if((value.attemptOutcome==='not_sent'&&evidence!==null)||
    (value.attemptOutcome==='complete'&&((transport!=='in_process_fixture'&&evidence===null)||(evidence!==null&&(!evidence.protocol_completed||evidence.http_status!==200))))){
    throw new ProviderFailure('PROVIDER_FORMAT','Contradictory provider failure outcome',4,'unknown');
  }
}
