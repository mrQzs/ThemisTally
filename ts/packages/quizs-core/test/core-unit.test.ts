import { describe, expect, test } from 'bun:test';

import { V2_NORMALIZED_EXIT_CODES } from '@themis/contracts/quizs/v2-launch-manifest';
import { SecretGuard } from '@themis/quizs-auth/secrets';
import { QuizsError } from '@themis/quizs-contracts';
import { EXIT_TRAP_PROMPT, MAX_EXIT_TRAP_RETRIES, mapErrorToNormalizedExitCode } from '@themis/quizs-core/exit-trap';
import { normalizeFailure } from '@themis/quizs-core/failure';
import { IpcRpcError } from '@themis/quizs-core/ipc-client';
import { LocalPermissions } from '@themis/quizs-core/permissions';
import { UsageLedger } from '@themis/quizs-core/usage';

describe('@themis/quizs-core unit suite', () => {
  test('UsageLedger aggregates delta/cumulative/final observations and enforces monotonic & subset invariants', () => {
    const ledger = new UsageLedger();
    ledger.startAttempt('a1', 'zero');
    ledger.observe('a1', {
      observation_id: 'obs-1',
      counter_epoch: 'ep-1',
      mode: 'delta',
      total_input: 100,
      cache_read: 20,
      cache_write: 10,
      output: 50,
      reasoning: 15,
      cost_microusd: '250',
    });
    // Idempotent duplicate observation is ignored
    ledger.observe('a1', {
      observation_id: 'obs-1',
      counter_epoch: 'ep-1',
      mode: 'delta',
      total_input: 100,
      cache_read: 20,
      cache_write: 10,
      output: 50,
      reasoning: 15,
      cost_microusd: '250',
    });
    // Conflicting duplicate observation throws USAGE_CONFLICT
    expect(() =>
      ledger.observe('a1', {
        observation_id: 'obs-1',
        counter_epoch: 'ep-1',
        mode: 'delta',
        total_input: 200,
      }),
    ).toThrow(QuizsError);

    ledger.observe('a1', {
      observation_id: 'obs-2',
      counter_epoch: 'ep-1',
      mode: 'delta',
      total_input: 50,
      cache_read: 10,
      cache_write: 0,
      output: 30,
      reasoning: 5,
      cost_microusd: '150',
    });
    expect(ledger.snapshot()).toEqual({
      total_input: 150,
      cache_read: 30,
      cache_write: 10,
      output: 80,
      reasoning: 20,
      cost_microusd: '400',
      cost_source: 'simulated',
      currency: 'USD',
      unknown_attempts: 0,
    });

    // Epoch change rejected
    expect(() =>
      ledger.observe('a1', {
        observation_id: 'obs-3',
        counter_epoch: 'ep-2',
        mode: 'final',
        total_input: 200,
      }),
    ).toThrow(QuizsError);

    // Cache read > total input rejected
    const badSubset = new UsageLedger();
    badSubset.startAttempt('a2', 'zero');
    expect(() =>
      badSubset.observe('a2', {
        observation_id: 'obs-bad',
        counter_epoch: 'ep-1',
        mode: 'final',
        total_input: 50,
        cache_read: 80,
      }),
    ).toThrow(QuizsError);
  });

  test('LocalPermissions enforces granted tools and revocation', () => {
    const perms = new LocalPermissions({ taskId: 'T001', roleId: 'exec', tools: ['write', 'read'] });
    expect(perms.snapshot().granted_tools).toEqual(['read', 'write']);
    expect(() => perms.assertTools(['read'])).not.toThrow();
    expect(() => perms.assertTools(['ls'])).toThrow(QuizsError);

    perms.revoke();
    expect(perms.signal.aborted).toBe(true);
    expect(() => perms.assertActive()).toThrow(QuizsError);
  });

  test('mapErrorToNormalizedExitCode maps IpcRpcError, QuizsError, and unknown errors accurately', () => {
    expect(MAX_EXIT_TRAP_RETRIES).toBe(2);
    expect(EXIT_TRAP_PROMPT).toContain('mail_send');

    expect(mapErrorToNormalizedExitCode(new IpcRpcError(-32001, 'auth'))).toBe(
      V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID,
    );
    expect(mapErrorToNormalizedExitCode(new IpcRpcError(-32000, 'denied', { code: 'PERMISSION_DENIED' }))).toBe(
      V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT,
    );
    expect(mapErrorToNormalizedExitCode(new IpcRpcError(-32000, 'stale', { code: 'STALE_FENCE' }))).toBe(
      V2_NORMALIZED_EXIT_CODES.STATE_MACHINE_REJECTED,
    );
    expect(mapErrorToNormalizedExitCode(new IpcRpcError(-32000, 'lease', { code: 'LEASE_EXPIRED' }))).toBe(
      V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT,
    );

    expect(mapErrorToNormalizedExitCode(new QuizsError('AUTH', 'bad token', 2))).toBe(
      V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID,
    );
    expect(mapErrorToNormalizedExitCode(new QuizsError('POLICY_DENIED', 'nope', 6))).toBe(
      V2_NORMALIZED_EXIT_CODES.SANDBOX_VIOLATION_ABORT,
    );
    expect(mapErrorToNormalizedExitCode(new QuizsError('RATE_LIMIT', '429', 3))).toBe(
      V2_NORMALIZED_EXIT_CODES.UPSTREAM_EXHAUSTED,
    );
    expect(mapErrorToNormalizedExitCode(new QuizsError('CANCELLED', 'deadline', 5, { cancel_source: 'deadline' }))).toBe(
      V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT,
    );
    expect(mapErrorToNormalizedExitCode(new QuizsError('CANCELLED', 'user', 5))).toBe(
      V2_NORMALIZED_EXIT_CODES.CANCELLED,
    );
    expect(mapErrorToNormalizedExitCode(new QuizsError('USAGE_CONFLICT', 'dup', 7))).toBe(
      V2_NORMALIZED_EXIT_CODES.PERSISTENCE_FAILURE,
    );
    expect(mapErrorToNormalizedExitCode(new QuizsError('UNSUPPORTED_THINKING', 'nope', 2))).toBe(
      V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED,
    );
    expect(mapErrorToNormalizedExitCode(new Error('unexpected'))).toBe(V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN);

    const guard = new SecretGuard();
    guard.register('super-secret-token-value-123');
    const normalized = normalizeFailure(new QuizsError('RATE_LIMIT', 'slow down', 3), guard);
    expect(normalized.errorClass).toBe('RATE_LIMIT');
    expect(normalized.exitCode).toBe(3);

    const leaked = normalizeFailure(new QuizsError('UPSTREAM', 'contains super-secret-token-value-123', 4), guard);
    expect(leaked.errorClass).toBe('SECRET_BOUNDARY');
    expect(leaked.exitCode).toBe(6);
  });
});
