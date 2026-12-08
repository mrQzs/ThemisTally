export const SCHEMA_VERSION = 'quizs.prototype.v3';
export type ExitCode = 0 | 2 | 3 | 4 | 5 | 6 | 7;
export function stopReason(exitCode:ExitCode):string {
  return {0:'COMPLETED',2:'USAGE_ERROR',3:'QUOTA_HELD',4:'UPSTREAM_ERROR',5:'CANCELLED',6:'POLICY_DENIED',7:'INTERNAL_ERROR'}[exitCode];
}
export type Thinking = 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type JsonObject = Record<string, unknown>;
export class QuizsError extends Error {
  readonly errorClass: string;
  readonly exitCode: ExitCode;
  readonly details: JsonObject;
  constructor(errorClass: string, message: string, exitCode: ExitCode = 7, details: JsonObject = {}) {
    super(message);
    this.name = 'QuizsError';
    this.errorClass = errorClass;
    this.exitCode = exitCode;
    this.details = details;
  }
}
export interface QuizsEvent extends JsonObject {
  schema_version: string;
  event_id: string;
  session_id: string;
  turn_id: string;
  seq: number;
  type: string;
  at: string;
}
export interface ToolCall { id: string; name: string; arguments: string }
export interface ToolDefinition { name: string; effect: 'read' | 'write'; description: string; schema: JsonObject }
export interface Message {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
  call_id?: string;
  continuation?: ProviderContinuation;
}
export interface ProviderContinuation {
  binding_digest:string;
  protocol:'stepfun.chat.v1'|'deepseek.chat.v1'|'minimax.chat.v1'|'glm.chat.v1';
  message:JsonObject;
}
export interface Source { source_id: string; kind: string; path: string; digest: string; layer: string }
export interface StableContext {
  provider: string; model: string; system: string; tools: ToolDefinition[];
  cwd: string; readonly_root: string; sources: Source[]; profile_revision: string;
  provider_binding_digest:string;authorization:LocalAuthorization;
  tool_context?:{kind:'git_snapshot';manifest_ref:string}|
    {kind:'worktree';command_profile_digest:string;output_limits:{raw_bytes:number;summary_bytes:number;envelope_bytes:number}};
}
export interface Snapshot { stable: StableContext; messages: Message[]; files: Record<string, string> }
export interface UsageObservation {
  observation_id: string;
  counter_epoch: string;
  mode: 'delta' | 'cumulative' | 'final';
  total_input?: number | null;
  cache_read?: number | null;
  cache_write?: number | null;
  output?: number | null;
  reasoning?: number | null;
  cost_microusd?: string | null;
}
export interface UsageSummary {
  total_input: number | null; cache_read: number | null; cache_write: number | null;
  output: number | null; reasoning: number | null; cost_microusd: string | null;
  cost_source: 'simulated' | 'unknown'; currency: 'USD'; unknown_attempts: number;
}
export interface FakeResponse {
  model: string;
  thinking?: Thinking | null;
  text?: string;
  chunks?: string[];
  tool_calls?: ToolCall[];
  complete?: boolean;
  delay_ms?: number;
  usage?: UsageObservation[];
  error?: { class: 'RATE_LIMIT' | 'QUOTA' | 'AUTH' | 'UPSTREAM' | 'TIMEOUT' | 'REFUSAL'; retry_at?: string | null };
}
export interface FakeFixture { schema_version: 'quizs.fake.v1'; files?: Record<string, string>; responses: FakeResponse[] }
export interface Budgets {
  max_requests: number; max_tool_calls: number; max_input_bytes: number;
  max_response_bytes: number; max_object_bytes: number; tool_preview_bytes: number;
  heartbeat_ms: number; final_reserve_ms: number;
}
export const DEFAULT_BUDGETS: Budgets = {
  max_requests: 8, max_tool_calls: 32, max_input_bytes: 512 * 1024,
  max_response_bytes: 256 * 1024, max_object_bytes: 4 * 1024 * 1024,
  tool_preview_bytes: 4096, heartbeat_ms: 1000, final_reserve_ms: 25,
};
import type { LocalAuthorization } from './authorization.ts';
