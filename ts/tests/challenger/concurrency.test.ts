import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import { openSqlite } from '@themis/base/sqlite';
import type { V2LaunchManifest } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS, type V2ToolResultEnvelope } from '@themis/contracts/quizs/v2-tools';
import { BrokerAdjudicator } from '@themis/broker/adjudicator';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import { createBrokerIpcEndpoint } from '@themis/broker/ipc';
import { BrokerKernel } from '@themis/broker/launcher';
import { issueLaunchTicket } from '@themis/broker/ticket';
import { ProviderPermitStore } from '@themis/quizs-base/permits';
import { SpendBudgetStore, type BudgetLimits } from '@themis/quizs-base/spend-budget';
import { SessionStore } from '@themis/quizs-base/store';
import { BrokerIpcClient } from '@themis/quizs-core/ipc-client';
import { fixtureSnapshot } from '../quizs/helpers/fixture-state.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const TS_ROOT = join(REPO_ROOT, 'ts');
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');

function runBunInline(code: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolveDone) => {
    const child = spawn(process.execPath, ['-e', code, ...args], {
      cwd: TS_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('close', (exitCode) => resolveDone({ code: exitCode, stdout, stderr }));
  });
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function queryWin32ProcessStartId(pid: number): Promise<string> {
  const ffi = await import('bun:ffi');
  const T = ffi.FFIType;
  const k32 = ffi.dlopen('kernel32.dll', {
    OpenProcess: { args: [T.u32, T.i32, T.u32], returns: T.i64 },
    GetProcessTimes: { args: [T.i64, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
    CloseHandle: { args: [T.i64], returns: T.i32 },
  });
  const sym = k32.symbols as unknown as {
    OpenProcess(a: number, inh: number, pid: number): bigint;
    GetProcessTimes(h: bigint, c: Uint32Array, e: Uint32Array, kt: Uint32Array, u: Uint32Array): number;
    CloseHandle(h: bigint): number;
  };
  const h = sym.OpenProcess(0x1000, 0, pid);
  if (h === 0n || h === -1n) throw new Error(`OpenProcess failed for pid ${pid}`);
  try {
    const c = new Uint32Array(2);
    const e = new Uint32Array(2);
    const kt = new Uint32Array(2);
    const u = new Uint32Array(2);
    if (!sym.GetProcessTimes(h, c, e, kt, u)) throw new Error('GetProcessTimes failed');
    return ((BigInt(c[1]!) << 32n) | BigInt(c[0]!)).toString();
  } finally {
    sym.CloseHandle(h);
  }
}

function makeSeededAdjudicator(dir: string, useWorktreeFs: boolean) {
  const srcDir = join(dir, 'src');
  const buildDir = join(dir, 'build');
  const tmpDir = join(dir, 'tmp');
  const draftDir = join(dir, 'draft');
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });
  mkdirSync(draftDir, { recursive: true });

  const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
  const attemptId = `att_${randomUUID()}`;
  const taskId = `task_${randomUUID()}`;
  const kernelEpoch = `ep_${randomUUID()}`;
  const manifest: V2LaunchManifest = {
    schema_version: '2.0',
    launch_id: `lch_${randomUUID()}`,
    project_id: 'proj_chal',
    task_id: taskId,
    attempt_id: attemptId,
    worker_name: 'exec-step',
    role: 'executor',
    attempt_purpose: 'STAGE',
    session_id: `sess_${taskId}`,
    phase: 'EXECUTE',
    stage_revision: 1,
    state_version: 2,
    kernel_epoch: kernelEpoch,
    fence: 1,
    config_revision: 1,
    policy_sha256: sha256Prefixed('policy'),
    prompt_artifact_id: 'art_prompt',
    context_artifact_ids: [],
    source_manifest_sha256: sha256Prefixed('src'),
    role_tools: [...V2_TOOLS],
    read_roots: ['src', 'build', 'tmp', 'draft'],
    write_rules: [{ root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] }],
    deny_rules: [],
    backend_profile: 'TOOLS_ONLY',
    provider_ref: 'loopback-sse',
    model_id: 'loopback-v1',
    requested_thinking_level: 'off',
    degradation_policy: 'reject',
    limits: {
      timeout_ms: 60_000,
      command_timeout_ms: 10_000,
      memory_limit_bytes: 512 * 1024 * 1024,
      pids_limit: 32,
      max_tool_calls: 128,
      max_inference_calls: 16,
      log_limit_bytes: 1024 * 1024,
      total_log_limit_bytes: 4 * 1024 * 1024,
      context_budget_tokens: 32_000,
      output_budget_tokens: 4_096,
    },
    inbox_msg_ids: [],
    carry_source: null,
  };
  const manifestSha = sha256Prefixed(canonicalJson(manifest));
  const now = utcNow();

  controlDb.db
    .prepare(
      `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
       VALUES(?, ?, 'EXECUTE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
    )
    .run(taskId, manifest.project_id, manifest.policy_sha256, now, now);
  controlDb.db
    .prepare('INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)')
    .run(manifest.session_id, taskId, manifest.role, now);
  controlDb.db
    .prepare(
      `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
       VALUES(?, ?, ?, 'w_chal', 'executor', 'EXECUTE', 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
    )
    .run(attemptId, taskId, manifest.session_id, kernelEpoch, Math.floor(performance.now() + 60_000), manifestSha, sha256Prefixed('ws0'), now);

  const adjudicator = new BrokerAdjudicator({
    controlDb,
    repoRoot: dir,
    kernelEpoch,
    ...(useWorktreeFs && existsSync(WORKTREE_FS_EXE) ? { worktreeFsExe: WORKTREE_FS_EXE } : {}),
  });
  adjudicator.registerAttempt({
    manifest,
    launchManifestSha256: manifestSha,
    roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
    turnDeadlineMonoMs: performance.now() + 60_000,
  });
  const ticket = issueLaunchTicket(controlDb, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });

  return { dir, srcDir, controlDb, attemptId, kernelEpoch, manifestSha, adjudicator, ticket };
}

describe('Challenger Gate 2 concurrency, crash recovery & SQLite contention regressions', () => {
  test('IPC worker.tool enforces idempotency replay/conflict and parallel fs_write CAS', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'themis-chal-ipc-'));
    const h = makeSeededAdjudicator(dir, true);
    const endpoint = createBrokerIpcEndpoint({
      stateDir: join(dir, '.agent', 'broker'),
      attemptId: h.attemptId,
      ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
      handler: (method, params, peer) => h.adjudicator.handleRpc(method, params, peer),
    });
    await endpoint.start();
    const client = new BrokerIpcClient(endpoint.pipePath);
    try {
      await client.connect();
      await client.call('worker.bootstrap', {
        ticket: h.ticket.plaintextToken,
        pid: process.pid,
        process_start_id: '1',
        launch_manifest_sha256: h.manifestSha,
      });

      const writeArgs = {
        path: 'src/idem.txt',
        mode: 'CREATE_ONLY',
        content: 'v1',
        expected_sha256: null,
        expected_generation: 0,
      };
      const first = await client.call<V2ToolResultEnvelope>('worker.tool', {
        attempt_id: h.attemptId,
        kernel_epoch: h.kernelEpoch,
        fence: 1,
        call_id: 'c1',
        accepted_response_id: 'resp_1',
        call_index: 0,
        operation_key: 'op_1',
        tool: 'fs_write',
        arguments: writeArgs,
      });
      assert.equal(first.result.ok, true);

      const replay = await client.call<V2ToolResultEnvelope>('worker.tool', {
        attempt_id: h.attemptId,
        kernel_epoch: h.kernelEpoch,
        fence: 1,
        call_id: 'c1_rep',
        accepted_response_id: 'resp_1',
        call_index: 0,
        operation_key: 'op_1',
        tool: 'fs_write',
        arguments: writeArgs,
      });
      assert.deepEqual(replay.result, first.result);
      assert.equal(h.controlDb.getAttempt(h.attemptId)!.workspace_generation, 1);

      const mutated = await client.call<V2ToolResultEnvelope>('worker.tool', {
        attempt_id: h.attemptId,
        kernel_epoch: h.kernelEpoch,
        fence: 1,
        call_id: 'c1_mut',
        accepted_response_id: 'resp_1',
        call_index: 0,
        operation_key: 'op_1',
        tool: 'fs_write',
        arguments: { ...writeArgs, content: 'mutated' },
      });
      assert.equal(mutated.result.ok, false);
      assert.equal(mutated.result.code, 'IDEMPOTENCY_CONFLICT');

      // Parallel fs_write CAS race at expected_generation=1
      const racers = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          client.call<V2ToolResultEnvelope>('worker.tool', {
            attempt_id: h.attemptId,
            kernel_epoch: h.kernelEpoch,
            fence: 1,
            call_id: `race_${i}`,
            accepted_response_id: `resp_race_${i}`,
            call_index: 0,
            operation_key: `op_race_${i}`,
            tool: 'fs_write',
            arguments: {
              path: `src/race_${i}.txt`,
              mode: 'CREATE_ONLY',
              content: `val_${i}`,
              expected_sha256: null,
              expected_generation: 1,
            },
          }),
        ),
      );
      const oks = racers.filter((r) => r.result.ok);
      const casFails = racers.filter((r) => !r.result.ok && r.result.code === 'CAS_CONFLICT');
      assert.equal(oks.length, 1);
      assert.equal(casFails.length, 7);
      assert.equal(h.controlDb.getAttempt(h.attemptId)!.workspace_generation, 2);
    } finally {
      await client.close();
      await endpoint.close();
      h.controlDb.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  test('REGRESSION: BrokerAdjudicator.handleRpc concurrent fs_write CAS race and identical idempotency key race', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'themis-chal-adj-race-'));
    const h = makeSeededAdjudicator(dir, true);
    try {
      await h.adjudicator.handleRpc(
        'worker.bootstrap',
        {
          ticket: h.ticket.plaintextToken,
          pid: process.pid,
          process_start_id: '1',
          launch_manifest_sha256: h.manifestSha,
        },
        { clientPid: process.pid, processStartId: '1' },
      );

      // 1. Concurrent fs_write calls with distinct operation_keys targeting expected_generation=0:
      // only 1 must succeed and advance workspace_generation to 1; all others must fail CAS_CONFLICT without writing.
      const casRacers = await Promise.all(
        Array.from({ length: 4 }, (_, i) =>
          h.adjudicator.handleRpc(
            'worker.tool',
            {
              attempt_id: h.attemptId,
              kernel_epoch: h.kernelEpoch,
              fence: 1,
              call_id: `adj_cas_${i}`,
              accepted_response_id: `adj_resp_${i}`,
              call_index: 0,
              operation_key: `adj_op_${i}`,
              tool: 'fs_write',
              arguments: {
                path: `src/adj_cas_${i}.txt`,
                mode: 'CREATE_ONLY',
                content: `content_${i}`,
                expected_sha256: null,
                expected_generation: 0,
              },
            },
            { clientPid: process.pid, processStartId: '1' },
          ),
        ),
      );
      const casEnvs = casRacers.map((r) => r.result as V2ToolResultEnvelope);
      const casOks = casEnvs.filter((e) => e.ok);
      const casConflicts = casEnvs.filter((e) => !e.ok && e.code === 'CAS_CONFLICT');
      assert.equal(casOks.length, 1, `Expected exactly 1 CAS winner, got ${JSON.stringify(casEnvs.map((e) => e.code))}`);
      assert.equal(casConflicts.length, 3);
      assert.equal(h.controlDb.getAttempt(h.attemptId)!.workspace_generation, 1);

      // 2. Concurrent identical idempotency key calls must never throw SQLITE_CONSTRAINT / UNIQUE constraint failed.
      const idemRacers = await Promise.all(
        Array.from({ length: 4 }, () =>
          h.adjudicator.handleRpc(
            'worker.tool',
            {
              attempt_id: h.attemptId,
              kernel_epoch: h.kernelEpoch,
              fence: 1,
              call_id: 'adj_idem_same',
              accepted_response_id: 'adj_resp_same',
              call_index: 0,
              operation_key: 'adj_op_same',
              tool: 'fs_write',
              arguments: {
                path: 'src/adj_idem.txt',
                mode: 'CREATE_ONLY',
                content: 'once',
                expected_sha256: null,
                expected_generation: 1,
              },
            },
            { clientPid: process.pid, processStartId: '1' },
          ),
        ),
      );
      const idemEnvs = idemRacers.map((r) => r.result as V2ToolResultEnvelope);
      assert.ok(idemEnvs.some((e) => e.ok && e.data?.['new_generation'] === 2));
      assert.equal(h.controlDb.getAttempt(h.attemptId)!.workspace_generation, 2);
    } finally {
      h.controlDb.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });

  test('REGRESSION: ControlDb.open concurrent cold-start initialization across processes does not fail schema DDL', async () => {
    const workerCode = `
      import { join } from 'node:path';
      import { ControlDb, CORE_SCHEMA_USER_VERSION } from '@themis/broker/control-db';
      const dir = process.argv[1];
      const cdb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        if (cdb.db.pragma('user_version', { simple: true }) !== CORE_SCHEMA_USER_VERSION) throw new Error('bad version');
      } finally {
        cdb.close();
      }
    `;
    for (let round = 0; round < 3; round++) {
      const dir = mkdtempSync(join(tmpdir(), `themis-chal-cdbcold-${round}-`));
      try {
        const results = await Promise.all(Array.from({ length: 8 }, () => runBunInline(workerCode, [dir])));
        const failures = results.filter((r) => r.code !== 0);
        assert.equal(
          failures.length,
          0,
          `ControlDb.open cold-start race failed on round ${round}: ${failures.map((f) => f.stderr).join('\n')}`,
        );
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      }
    }
  }, 20_000);

  test('BrokerKernel.open §16.1 startup crash recovery terminates live orphan, preserves PID-reused process, and recovers dead attempt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'themis-chal-recovery-'));
    const liveChild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    const reusedVictim = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    const deadChild = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore', windowsHide: true });
    try {
      assert.ok(liveChild.pid && reusedVictim.pid && deadChild.pid);
      const liveStartId = process.platform === 'win32' ? await queryWin32ProcessStartId(liveChild.pid) : 'start_live';
      await new Promise<void>((r) => deadChild.once('exit', () => r()));
      await new Promise((r) => setTimeout(r, 100));

      const dbPath = join(dir, '.agent', 'control.db');
      const cdb = ControlDb.open(dbPath);
      const now = utcNow();
      const sha = sha256Prefixed('manifest');
      for (const [tid, sid, aid, role, phase] of [
        ['t_live', 's_live', 'att_live', 'executor', 'EXECUTE'],
        ['t_dead', 's_dead', 'att_dead', 'planner', 'PLAN'],
        ['t_reused', 's_reused', 'att_reused', 'contractor', 'CONTRACT'],
      ] as const) {
        cdb.db
          .prepare(
            `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
             VALUES(?, 'proj', ?, 'ACTIVE', 1, 1, 1, 0, ?, '{}', ?, ?)`,
          )
          .run(tid, phase, sha, now, now);
        cdb.db.prepare('INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)').run(sid, tid, role, now);
        cdb.db
          .prepare(
            `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
             VALUES(?, ?, ?, 'w', ?, ?, 1, 1, 'ep_crashed', 9999999, ?, 0, ?, 'ALLOCATED', 0, ?)`,
          )
          .run(aid, tid, sid, role, phase, sha, sha, now);
        cdb.db.prepare("UPDATE attempts SET status = 'RUNNING' WHERE attempt_id = ?").run(aid);
      }
      cdb.db
        .prepare(
          `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, observed_at, detail_json)
           VALUES
           ('obs_live', 'att_live', 'STARTED', ?, ?, ?, '{}'),
           ('obs_dead', 'att_dead', 'STARTED', ?, 'dead_start', ?, '{}'),
           ('obs_reused', 'att_reused', 'STARTED', ?, '99999999999999999', ?, '{}')`,
        )
        .run(liveChild.pid, liveStartId, now, deadChild.pid, now, reusedVictim.pid, now);
      issueLaunchTicket(cdb, { attemptId: 'att_live', kernelEpoch: 'ep_crashed', grantManifestSha256: sha });
      cdb.close();

      const kernel = await BrokerKernel.open({
        repoRoot: dir,
        ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        quizsCommand: [process.execPath],
        importLegacy: false,
      });
      try {
        await new Promise((r) => setTimeout(r, 100));
        assert.notEqual(kernel.kernelEpoch, 'ep_crashed');
        assert.equal(isPidAlive(liveChild.pid), false);
        if (process.platform === 'win32') {
          assert.equal(isPidAlive(reusedVictim.pid), true);
        }
        assert.equal(
          (kernel.controlDb.db.prepare("SELECT COUNT(*) cnt FROM launch_tickets WHERE status = 'ISSUED'").get() as { cnt: number }).cnt,
          0,
        );
        for (const aid of ['att_live', 'att_dead', 'att_reused']) {
          const att = kernel.controlDb.getAttempt(aid)!;
          assert.equal(att.status, 'LOST');
          assert.equal(att.slot_released, 1);
        }
        const stateJson = JSON.parse(readFileSync(join(dir, '.agent', 'mailbox', 'ledger', 'state.json'), 'utf8')) as {
          tasks: Record<string, { v2_status: string }>;
        };
        assert.equal(stateJson.tasks['t_live']?.v2_status, 'READY');
      } finally {
        await kernel.close();
      }
    } finally {
      try {
        liveChild.kill();
      } catch {
        // ignore
      }
      try {
        reusedVictim.kill();
      } catch {
        // ignore
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }, 15_000);

  test('REGRESSION: ProviderPermitStore and SpendBudgetStore tolerate 12-process cold-start and contention without SQLITE_BUSY', async () => {
    const permitWorker = `
      import { ProviderPermitStore } from '@themis/quizs-base/permits';
      const [dir, idx] = process.argv.slice(1);
      const store = new ProviderPermitStore(dir);
      try {
        const ac = new AbortController();
        for (let i = 0; i < 6; i++) {
          const p = await store.acquire({ scope: 'stepfun/step-5', capacity: 3, attemptId: 'att_' + idx + '_' + i, signal: ac.signal });
          p.dispatch();
          await new Promise((r) => setTimeout(r, 15));
          p.finish('complete');
        }
      } finally {
        store.close();
      }
    `;
    const budgetWorker = `
      import { createHash } from 'node:crypto';
      import { SpendBudgetStore } from '@themis/quizs-base/spend-budget';
      const [dir, idx, limitsJson] = process.argv.slice(1);
      const store = new SpendBudgetStore(dir, JSON.parse(limitsJson));
      try {
        for (let i = 0; i < 6; i++) {
          const lid = 'req_' + idx + '_' + i;
          const aid = 'att_' + idx + '_' + i;
          const dig = createHash('sha256').update(lid).digest('hex');
          store.reserve(lid, aid, '100', dig);
          store.dispatch(aid);
          await new Promise((r) => setTimeout(r, 10));
          store.complete(aid, '100');
        }
      } finally {
        store.close();
      }
    `;

    const permitDir = mkdtempSync(join(tmpdir(), 'themis-chal-permits-'));
    const budgetDir = mkdtempSync(join(tmpdir(), 'themis-chal-budget-'));
    try {
      const permitRes = await Promise.all(Array.from({ length: 12 }, (_, i) => runBunInline(permitWorker, [permitDir, String(i)])));
      const permitFails = permitRes.filter((r) => r.code !== 0);
      assert.equal(
        permitFails.length,
        0,
        `ProviderPermitStore 12-proc contention failed: ${permitFails.map((f) => f.stderr).join('\n')}`,
      );

      const limits: BudgetLimits = {
        plan_id: 'plan_chal_12',
        binding_digest: 'c'.repeat(64),
        max_requests: 200,
        max_attempts: 200,
        max_cost_microusd: '200000',
        expires_at_ms: Date.now() + 600_000,
      };
      const budgetRes = await Promise.all(
        Array.from({ length: 12 }, (_, i) => runBunInline(budgetWorker, [budgetDir, String(i), JSON.stringify(limits)])),
      );
      const budgetFails = budgetRes.filter((r) => r.code !== 0);
      assert.equal(
        budgetFails.length,
        0,
        `SpendBudgetStore 12-proc contention failed: ${budgetFails.map((f) => f.stderr).join('\n')}`,
      );
      const checkBudget = new SpendBudgetStore(budgetDir, limits);
      try {
        assert.equal(checkBudget.snapshot().requests, 72);
        assert.equal(checkBudget.snapshot().spent_microusd, '7200');
        assert.equal(checkBudget.snapshot().held_microusd, '0');
      } finally {
        checkBudget.close();
      }
    } finally {
      rmSync(permitDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      rmSync(budgetDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }, 30_000);

  test('SQLite busy_timeout and SessionStore multi-process claimTurn race behave cleanly', async () => {
    const busyDir = mkdtempSync(join(tmpdir(), 'themis-chal-busy-'));
    const sessDir = mkdtempSync(join(tmpdir(), 'themis-chal-sess-'));
    try {
      const db1 = openSqlite(join(busyDir, 'b.sqlite'));
      const db2 = openSqlite(join(busyDir, 'b.sqlite'), { timeout: 120 });
      try {
        db1.exec('CREATE TABLE t(x INTEGER)');
        db1.exec('BEGIN IMMEDIATE; INSERT INTO t VALUES (1);');
        const t0 = performance.now();
        assert.throws(() => db2.exec('BEGIN IMMEDIATE'), /locked|busy/i);
        assert.ok(performance.now() - t0 >= 80);
        db1.exec('COMMIT;');
      } finally {
        db1.close();
        db2.close();
      }

      const seed = new SessionStore(sessDir);
      try {
        seed.createSession('shared_sess', fixtureSnapshot() as never);
      } finally {
        seed.close();
      }
      const claimWorker = `
        import { SessionStore } from '@themis/quizs-base/store';
        const [dir, idx] = process.argv.slice(1);
        const s = new SessionStore(dir);
        try {
          try {
            s.claimTurn('shared_sess', 'turn_' + idx, 0, process.pid);
            process.stdout.write('WON\\n');
          } catch (e) {
            process.stdout.write('ERR:' + String(e) + '\\n');
          }
        } finally {
          s.close();
        }
      `;
      const claimRes = await Promise.all(Array.from({ length: 8 }, (_, i) => runBunInline(claimWorker, [sessDir, String(i)])));
      assert.equal(claimRes.filter((r) => r.code !== 0).length, 0);
      assert.equal(claimRes.filter((r) => r.stdout.trim() === 'WON').length, 1);
    } finally {
      rmSync(busyDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      rmSync(sessDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }, 20_000);
});
