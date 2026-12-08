import { QuizsError } from './index.ts';
import type { JsonObject, Message, Thinking, ToolCall, ToolDefinition, UsageObservation, ProviderContinuation } from './index.ts';

export interface ProviderProfile {
  readonly id:string; readonly revision:string; readonly model:string; readonly endpoint:string|null;
  readonly test_only:boolean; readonly transport:'in_process_fixture'|'http_sse'|'https_sse'; readonly protocol:string;
  readonly policy_status:'test_only'|'official_api'; readonly thinking:readonly Thinking[];
  readonly counting:string; readonly cache:string; readonly pricing:string; readonly concurrency_scope:string;
  readonly concurrency_limit:number;
  readonly usage_scope:'attempt_with_zero_baseline'|'unknown';
  readonly registry_version:'quizs.local-registry.v2'|'quizs.provider-registry.v3';readonly verified_at:string;readonly valid_until:string|null;
  readonly context_limit_tokens:number|null;readonly output_limit_tokens:number|null;readonly image_input:false;readonly thinking_confirmation:'synthetic_report'|'unreported';
  readonly capabilities:Readonly<{text:true;tool_calls:true;streaming:'complete_response_only';host_filesystem:false;shell:false;remote_cache:boolean;compaction:false;strict_window?:false}>;
  readonly usage_mapping:Readonly<{total_input:'includes_cache';cache_read:'input_subset';cache_write:'input_subset';reasoning:'output_subset';source:'synthetic'|'provider_reported'}>;
  readonly billing:'none_test_only'|'step_plan_credits'|'deepseek_prepaid_balance'|'minimax_m_plan'|'glm_coding_plan';readonly risk_acceptance:Readonly<{accepted:false;source:null}>;readonly evidence_refs:readonly string[];
}
export interface ProviderInput {
  readonly model:string; readonly system:string; readonly tools:readonly ToolDefinition[]; readonly messages:readonly Message[];
  readonly thinking:Thinking; readonly output_limit_bytes:number; readonly stable_prefix_digest:string;
}
export interface PreparedRequest {
  readonly body:string; readonly body_digest:string; readonly ir_digest:string; readonly native_digest:string;
  readonly profile_digest:string; readonly stable_prefix_digest:string;
  readonly count:Readonly<{kind:'exact';unit:'fixture_utf8_bytes'|'http_body_bytes';value:number;input_digest:string}>;
  readonly response_byte_limit:number;
  readonly enforced_output_limit:number|null;
  readonly output_limit_unit?:'tokens';
  readonly wire_observability:'simulated'|'captured';
}
export interface TransportEvidence {
  transport:'http_sse'|'https_sse'; endpoint_digest:string; sent_body_digest:string; response_body_digest:string;
  response_bytes:number; http_status:number|null; protocol_completed:boolean;
}
export interface ProviderResponse {
  model:string|null; thinking?:Thinking|null; text:string; tool_calls:ToolCall[]; usage:UsageObservation[]; complete:boolean;
  error?:{class:'RATE_LIMIT'|'QUOTA'|'BILLING'|'AUTH'|'UPSTREAM'|'TIMEOUT'|'REFUSAL';retry_at?:string|null;provider_code?:string|null;retry_at_source?:'unknown'|'http_header'};
  transport_evidence?:TransportEvidence;
  continuation?:ProviderContinuation;
  native_evidence?:{response_id:string;model:string|null;finish_reason:string;usage:JsonObject|null};
}
export interface ProviderAdapter {
  readonly profile:ProviderProfile;
  readonly provenance:JsonObject;
  prepare(input:ProviderInput):PreparedRequest;
  complete(request:PreparedRequest,signal:AbortSignal,attempt?:ProviderAttemptContext):Promise<ProviderResponse>;
}
export interface ProviderAttemptContext {
  logical_request_id:string;physical_attempt_id:string;
  /** Same-process performance.now() cutoff, including the caller's finalization reserve. */
  deadline_monotonic_ms:number;
}
export class ProviderFailure extends QuizsError {
  readonly attemptOutcome:'not_sent'|'complete'|'unknown';
  readonly transportEvidence:TransportEvidence|null;
  constructor(errorClass:string,message:string,exitCode:2|3|4|5|6|7,attemptOutcome:'not_sent'|'complete'|'unknown',
    details:JsonObject={},transportEvidence:TransportEvidence|null=null) {
    super(errorClass,message,exitCode,details);
    this.attemptOutcome=attemptOutcome;
    this.transportEvidence=transportEvidence;
  }
}
