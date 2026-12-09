import { QuizsError } from '@themis/quizs-contracts';
import { V2_NORMALIZED_EXIT_CODES, type V2NormalizedExitCode } from '@themis/contracts/quizs/v2-launch-manifest';
import { IpcRpcError } from './ipc-client.ts';

export const MAX_EXIT_TRAP_RETRIES = 2;

export const EXIT_TRAP_PROMPT = [
  '[SYSTEM TRAP] 本回合尚未完成被内核接受的终结交割。',
  '请按角色权限补齐报告与证据，并调用 mail_send：',
  'disposition 必须为 DELIVERED、BLOCKED、QUESTION 或 HANDOFF。',
  'PROGRESS/STARTED/WAITING 不结束回合。缺少证据时报告阻塞或问题，禁止编造。',
].join('\n');

export function mapErrorToNormalizedExitCode(error: unknown): V2NormalizedExitCode {
  if (error instanceof IpcRpcError) {
    const code = typeof error.data?.['code'] === 'string' ? error.data['code'] : '';
    if (error.code === -32001 || code === 'AUTH_REQUIRED') return V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
    if (code === 'PERMISSION_DENIED') return V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT;
    if (code === 'STATE_CONFLICT' || code === 'STALE_FENCE') return V2_NORMALIZED_EXIT_CODES.STATE_MACHINE_REJECTED;
    if (code === 'LEASE_EXPIRED' || code === 'BUDGET_EXCEEDED') return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
    return V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
  }

  if (error instanceof QuizsError) {
    const ec = error.errorClass;
    if (
      ec === 'CREDENTIAL_MISSING' ||
      ec === 'CREDENTIAL_BINDING' ||
      ec === 'CREDENTIAL_BOUNDARY' ||
      ec === 'CREDENTIAL_INPUT' ||
      ec === 'CREDENTIAL_LIMIT' ||
      ec === 'CREDENTIAL_PLATFORM' ||
      ec === 'CREDENTIAL_REF' ||
      ec === 'CREDENTIAL_UNAVAILABLE' ||
      ec === 'AUTH' ||
      ec === 'AUTH_FAILED'
    ) {
      return V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID;
    }
    if (ec === 'POLICY' || ec === 'POLICY_DENIED' || ec === 'POLICY_REVOKED' || ec === 'SECRET_BOUNDARY' || ec === 'SECRET_SCAN_INPUT' || ec === 'POLICY_AUTHORITY') {
      return V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT;
    }
    if (
      ec === 'RATE_LIMIT' ||
      ec === 'QUOTA' ||
      ec === 'BILLING' ||
      ec === 'UPSTREAM' ||
      ec === 'UPSTREAM_CONNECTION' ||
      ec === 'UPSTREAM_TLS' ||
      ec === 'REFUSAL' ||
      ec === 'MODEL_UNVERIFIED' ||
      ec === 'MODEL_MISMATCH' ||
      ec === 'THINKING_MISMATCH' ||
      ec === 'PROVIDER_FORMAT' ||
      ec === 'TRANSPORT' ||
      ec === 'TRANSPORT_BINDING' ||
      ec === 'REDIRECT_REFUSED' ||
      ec === 'CONTINUATION_MISSING' ||
      ec === 'USAGE_FORMAT' ||
      ec === 'USAGE_RESET'
    ) {
      return V2_NORMALIZED_EXIT_CODES.UPSTREAM_EXHAUSTED;
    }
    if (
      ec === 'TIMEOUT' ||
      ec === 'BUDGET_EXHAUSTED' ||
      ec === 'CONTEXT_BUDGET_EXCEEDED' ||
      ec === 'RESPONSE_TOO_LARGE' ||
      ec === 'QUEUE_TIMEOUT' ||
      ec === 'LIVE_PLAN_EXPIRED' ||
      ec === 'OUTPUT_BOUND_VIOLATION' ||
      ec === 'OUTPUT_BUDGET_EXCEEDED' ||
      ec === 'OBJECT_BUDGET' ||
      ec === 'OBJECT_BUDGET_EXCEEDED' ||
      ec === 'BUDGET_BOUND_VIOLATION'
    ) {
      return V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
    }
    if (ec === 'CANCELLED') {
      return error.details?.cancel_source === 'deadline'
        ? V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT
        : V2_NORMALIZED_EXIT_CODES.CANCELLED;
    }
    if (
      ec === 'ISOLATION_UNRESTORED' ||
      ec === 'PERMIT_STORE' ||
      ec === 'BUDGET_STORE' ||
      ec === 'USAGE_CONFLICT' ||
      ec === 'USAGE_OVERFLOW' ||
      ec === 'USAGE_ERROR' ||
      ec.startsWith('USAGE_')
    ) {
      return V2_NORMALIZED_EXIT_CODES.PERSISTENCE_FAILURE;
    }
    if (
      ec === 'UNSUPPORTED_THINKING' ||
      ec === 'UNSUPPORTED_PROVIDER' ||
      ec === 'USAGE' ||
      ec === 'LIVE_PLAN' ||
      ec === 'PROFILE_SCHEMA' ||
      ec === 'PROFILE_EXPIRED' ||
      ec === 'ROUTE_BINDING' ||
      ec === 'UNQUALIFIED_PROVIDER' ||
      ec === 'RUNTIME_UNSUPPORTED' ||
      ec === 'COUNT_UNVERIFIED' ||
      ec === 'PRICE_UNVERIFIED' ||
      ec === 'TEST_ONLY' ||
      ec === 'ATTEMPT_REQUIRED' ||
      ec === 'PROFILE_CHANGED' ||
      ec === 'PREPARED_MISMATCH' ||
      ec === 'CONTINUATION_REQUIRED' ||
      ec === 'CONTINUATION_BINDING' ||
      ec === 'CONTINUATION_MISMATCH' ||
      ec.startsWith('QUALIFICATION_')
    ) {
      return V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED;
    }
    return V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
  }

  return V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
}
