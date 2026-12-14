import { describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BUILD_ID } from '@themis/quizs-base/build-identity';
import { byteDigest, canonicalJson, decodeUtf8, digest, encodeEvent, parseJson } from '@themis/quizs-base/encoding';
import { providerPermitScope } from '@themis/quizs-base/permit-scope';
import {
  DEFAULT_SUBSCRIPTION_CONCURRENCY,
  MIN_SUBSCRIPTION_CONCURRENCY,
  ProviderPermitStore,
  resolveSubscriptionCapacity,
} from '@themis/quizs-base/permits';
import { SpendBudgetStore } from '@themis/quizs-base/spend-budget';
import { SessionStore, assertSessionId } from '@themis/quizs-base/store';
import { QuizsError } from '@themis/quizs-contracts';

describe('@themis/quizs-base unit suite', () => {
  test('encoding helpers produce deterministic canonical JSON and digests', () => {
    expect(BUILD_ID).toMatch(/^[a-f0-9]{64}$/);
    const a = canonicalJson({ b: 1, a: [2, 3] });
    const b = canonicalJson({ a: [2, 3], b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":[2,3],"b":1}');
    expect(parseJson(a)).toEqual({ a: [2, 3], b: 1 });
    expect(digest('unit-domain', { k: 'v' })).toMatch(/^[a-f0-9]{64}$/);
    expect(digest('unit-domain', { k: 'v' })).not.toBe(digest('other-domain', { k: 'v' }));
    expect(byteDigest(Buffer.from('hello', 'utf8'))).toMatch(/^[a-f0-9]{64}$/);
    expect(decodeUtf8(Buffer.from('hello', 'utf8'))).toBe('hello');
    expect(encodeEvent({ x: 1 })).toBe('{"x":1}\n');
  });

  test('providerPermitScope isolates provider, scope, and account_id', () => {
    const base = providerPermitScope({ id: 'claude-sub', concurrency_scope: 'claude-sub:account-authority' });
    const acctA = providerPermitScope({
      id: 'claude-sub',
      concurrency_scope: 'claude-sub:account-authority',
      account_id: 'acct-a',
    });
    const acctB = providerPermitScope({
      id: 'claude-sub',
      concurrency_scope: 'claude-sub:account-authority',
      account_id: 'acct-b',
    });
    expect(base).toMatch(/^[a-f0-9]{64}$/);
    expect(acctA).not.toBe(base);
    expect(acctA).not.toBe(acctB);
  });

  test('ProviderPermitStore enforces capacity, occupancy, and unknown_remote reconciliation', async () => {
    expect(resolveSubscriptionCapacity(undefined)).toBe(DEFAULT_SUBSCRIPTION_CONCURRENCY);
    expect(resolveSubscriptionCapacity(1)).toBe(MIN_SUBSCRIPTION_CONCURRENCY);
    expect(resolveSubscriptionCapacity(8)).toBe(8);
    expect(resolveSubscriptionCapacity(9999)).toBe(1024);

    const tmp = mkdtempSync(join(tmpdir(), 'quizs-base-permits-'));
    const store = new ProviderPermitStore(tmp);
    try {
      const scope = 'test-scope-1';
      expect(store.occupancy(scope, 2)).toMatchObject({ registered: false, capacity: 2, occupied: 0, orphaned: 0 });

      const ac = new AbortController();
      const permit = await store.acquire({ scope, capacity: 1, attemptId: 'att-1', signal: ac.signal });
      expect(store.inspect(scope)).toMatchObject({ capacity: 1, occupied: 1 });
      permit.dispatch();
      permit.finish('unknown_remote');
      expect(store.listOpen().map((p) => [p.attempt_id, p.state])).toEqual([['att-1', 'unknown_remote']]);

      const receipt = store.releaseUnknownRemote('att-1', new Date('2026-12-14T00:00:00.000Z'));
      expect(receipt).toMatchObject({
        schema_version: 'quizs.permit-reconciliation.v1',
        attempt_id: 'att-1',
        from: 'unknown_remote',
        to: 'complete',
        operator_confirmed: true,
      });
      expect(existsSync(join(tmp, 'permit-reconciliations', 'att-1.json'))).toBe(true);
      expect(store.inspect(scope).occupied).toBe(0);
    } finally {
      store.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('SpendBudgetStore enforces reserve/dispatch/complete, notSent refund, and budget caps', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'quizs-base-budget-'));
    const now = 1_700_000_000_000;
    const binding = 'a'.repeat(64);
    const reqDigest = 'b'.repeat(64);
    const store = new SpendBudgetStore(
      tmp,
      {
        plan_id: 'plan-unit-1',
        binding_digest: binding,
        max_requests: 2,
        max_attempts: 3,
        max_cost_microusd: '1000',
        expires_at_ms: now + 60_000,
      },
      () => now,
    );
    try {
      store.reserve('req-1', 'att-1', '400', reqDigest);
      expect(store.snapshot()).toMatchObject({ requests: 1, attempts: 1, held_microusd: '400', spent_microusd: '0' });
      store.notSent('att-1');
      expect(store.snapshot().held_microusd).toBe('0');

      store.reserve('req-1', 'att-2', '600', reqDigest);
      store.dispatch('att-2');
      store.complete('att-2', '500');
      expect(store.snapshot()).toMatchObject({ requests: 1, attempts: 2, held_microusd: '0', spent_microusd: '500' });

      // Exceeding remaining cost cap fails closed
      expect(() => store.reserve('req-2', 'att-3', '600', 'c'.repeat(64))).toThrow(QuizsError);
    } finally {
      store.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('SessionStore validates session IDs and round-trips content-addressed objects', () => {
    expect(() => assertSessionId('valid_session-1.0')).not.toThrow();
    expect(() => assertSessionId('../escape')).toThrow(QuizsError);

    const tmp = mkdtempSync(join(tmpdir(), 'quizs-base-store-'));
    const store = new SessionStore(tmp);
    try {
      const ref = store.putObject('{"hello":"world"}');
      expect(ref).toMatch(/^[a-f0-9]{64}$/);
      expect(store.getObject(ref)).toBe('{"hello":"world"}');
      expect(store.integrity()).toEqual({ integrity: 'ok', foreign_keys: 0 });
    } finally {
      store.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
