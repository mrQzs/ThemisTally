import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import { BrokerAdjudicator } from '@themis/broker/adjudicator';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import { BrokerKernel } from '@themis/broker/launcher';
import { issueLaunchTicket } from '@themis/broker/ticket';
import { V2_NORMALIZED_EXIT_CODES, type V2LaunchManifest } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS } from '@themis/contracts/quizs/v2-tools';
import { serve, sseHeaders, start } from '../quizs/helpers/http-server.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');
const CLI_ENTRY = fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

function setupProjectDir(prefix: string): {
  dir: string;
  srcDir: string;
  buildDir: string;
  tmpDir: string;
  draftDir: string;
  providerStateDir: string;
} {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const srcDir = join(dir, 'src');
  const buildDir = join(dir, 'build');
  const tmpDir = join(dir, 'tmp');
  const draftDir = join(dir, 'draft');
  const providerStateDir = join(dir, 'provider-state');
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });
  mkdirSync(draftDir, { recursive: true });
  mkdirSync(providerStateDir, { recursive: true });
  return { dir, srcDir, buildDir, tmpDir, draftDir, providerStateDir };
}

describe('BrokerKernel active lease watchdog (P1-10) & exit classification (P2-12)', () => {
  test('P1-10: expireAttemptLease bumps attempts.fence + tasks.fence, releases LEASED inbox rows, revokes launch_tickets, and appends attempt.lease_expired', () => {
    const dir = mkdtempSync(join(tmpdir(), 'themis-lease-db-'));
    try {
      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        const now = utcNow();
        const sha = sha256Prefixed('lease-test');
        controlDb.db
          .prepare(
            `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
             VALUES('t_lease', 'proj_1', 'EXECUTE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
          )
          .run(sha, now, now);
        controlDb.db
          .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES('s_lease', 't_lease', 'executor', ?)")
          .run(now);
        controlDb.db
          .prepare(
            `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
             VALUES('att_lease', 't_lease', 's_lease', 'exec-step', 'executor', 'EXECUTE', 1, 1, 'ep_1', 500, ?, 0, ?, 'ALLOCATED', 0, ?)`,
          )
          .run(sha, sha, now);
        controlDb.db
          .prepare(
            `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
             VALUES('msg_l1', 't_lease', NULL, 'womovie-c8', 'exec-step', 'kernel', 'STARTED', 0, NULL, '{}', ?, 'DELIVERED', ?)`,
          )
          .run(sha, now);
        controlDb.db
          .prepare(
            `INSERT INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at)
             VALUES('exec-step', 'msg_l1', 't_lease', 'LEASED', 'att_lease', 1, NULL)`,
          )
          .run();

        const tkt = issueLaunchTicket(controlDb, {
          attemptId: 'att_lease',
          kernelEpoch: 'ep_1',
          grantManifestSha256: sha,
        });

        // Before deadline -> no-op
        const before = controlDb.expireAttemptLease({ attemptId: 'att_lease', nowMonoMs: 400 });
        assert.equal(before.expired, false);

        // At/after deadline -> atomic fence bump, inbox release, ticket revoke
        const after = controlDb.expireAttemptLease({ attemptId: 'att_lease', nowMonoMs: 600 });
        assert.equal(after.expired, true);
        if (after.expired) {
          assert.equal(after.previousFence, 1);
          assert.equal(after.newFence, 2);
          assert.equal(after.stateVersionBefore, 2);
          assert.equal(after.stateVersionAfter, 3);
        }

        const att = controlDb.getAttempt('att_lease')!;
        assert.equal(att.fence, 2);
        assert.equal(att.status, 'ABORTED');

        const task = controlDb.getTask('t_lease')!;
        assert.equal(task.fence, 2);
        assert.equal(task.state_version, 3);

        const inbox = controlDb.db
          .prepare('SELECT status, claim_attempt_id, claim_fence FROM inbox WHERE msg_id = ?')
          .get('msg_l1') as { status: string; claim_attempt_id: string | null; claim_fence: number | null };
        assert.deepEqual(inbox, { status: 'READY', claim_attempt_id: null, claim_fence: null });

        const ticketRow = controlDb.db
          .prepare('SELECT status FROM launch_tickets WHERE ticket_id = ?')
          .get(tkt.ticketId) as { status: string };
        assert.equal(ticketRow.status, 'REVOKED');

        const ev = controlDb.db
          .prepare("SELECT kind, state_version_before, state_version_after FROM events WHERE attempt_id = ? AND kind = 'attempt.lease_expired'")
          .get('att_lease') as { kind: string; state_version_before: number; state_version_after: number } | undefined;
        assert.ok(ev !== undefined);
        assert.equal(ev.state_version_before, 2);
        assert.equal(ev.state_version_after, 3);
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('P1-10: abortAttempt immediately aborts registered attempt and rejects subsequent tool dispatch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'themis-abort-att-'));
    try {
      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        const now = utcNow();
        const manifest: V2LaunchManifest = {
          schema_version: '2.0',
          launch_id: `lch_${randomUUID()}`,
          project_id: 'proj_1',
          task_id: 't_abort',
          attempt_id: 'att_abort',
          worker_name: 'exec-step',
          role: 'executor',
          attempt_purpose: 'STAGE',
          session_id: 'sess_abort',
          phase: 'EXECUTE',
          stage_revision: 1,
          state_version: 2,
          kernel_epoch: 'ep_abort',
          fence: 1,
          config_revision: 1,
          policy_sha256: sha256Prefixed('p'),
          prompt_artifact_id: 'art_p',
          context_artifact_ids: [],
          source_manifest_sha256: sha256Prefixed('s'),
          role_tools: [...V2_TOOLS],
          read_roots: ['src', 'build', 'tmp', 'draft'],
          write_rules: [{ root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] }],
          deny_rules: [],
          backend_profile: 'TOOLS_ONLY',
          provider_ref: 'loopback-sse',
          model_id: 'loopback-v1',
          requested_thinking_level: 'off',
          degradation_policy: 'reject',
          limits: {
            timeout_ms: 15_000,
            command_timeout_ms: 10_000,
            memory_limit_bytes: 512 * 1024 * 1024,
            pids_limit: 32,
            max_tool_calls: 10,
            max_inference_calls: 10,
            log_limit_bytes: 1024 * 1024,
            total_log_limit_bytes: 4 * 1024 * 1024,
            context_budget_tokens: 32_000,
            output_budget_tokens: 4_096,
          },
          inbox_msg_ids: [],
          carry_source: null,
        };
        const sha = sha256Prefixed(canonicalJson(manifest));
        controlDb.db
          .prepare(
            `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
             VALUES('t_abort', 'proj_1', 'EXECUTE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
          )
          .run(manifest.policy_sha256, now, now);
        controlDb.db
          .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES('sess_abort', 't_abort', 'executor', ?)")
          .run(now);
        controlDb.db
          .prepare(
            `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
             VALUES('att_abort', 't_abort', 'sess_abort', 'exec-step', 'executor', 'EXECUTE', 1, 1, 'ep_abort', 9999999, ?, 0, ?, 'ALLOCATED', 0, ?)`,
          )
          .run(sha, sha, now);

        const adjudicator = new BrokerAdjudicator({ controlDb, repoRoot: dir, kernelEpoch: 'ep_abort' });
        const abortCtrl = new AbortController();
        adjudicator.registerAttempt({
          manifest,
          launchManifestSha256: sha,
          roots: { src: join(dir, 'src'), build: join(dir, 'build'), tmp: join(dir, 'tmp'), draft: join(dir, 'draft') },
          turnDeadlineMonoMs: performance.now() + 30_000,
          abortController: abortCtrl,
        });

        adjudicator.abortAttempt('att_abort', 'lease_expired');
        assert.equal(abortCtrl.signal.aborted, true);
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('P1-10: active lease watchdog fires on unrenewed lease, fences task/attempt, releases inbox, terminates worker early, and records LEASE_EXPIRED', async () => {
    const p = setupProjectDir('themis-watchdog-live-');
    // Hold SSE response open until closed so worker sits in-flight without sending heartbeats (heartbeat is 5000ms)
    const server = await serve((_req, res) => {
      sseHeaders(res);
      res.write(start());
      // Intentionally leave stream open
    });

    try {
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        ...(process.platform === 'win32' && existsSync(WORKTREE_FS_EXE) ? { worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        // Seed a READY inbox message to verify lease expiry releases it
        const now = utcNow();
        kernel.ensureTask({ taskId: 'task_watchdog_1', projectId: 'proj_w', phase: 'EXECUTE' });
        kernel.controlDb.db
          .prepare(
            `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
             VALUES('msg_wd_1', 'task_watchdog_1', NULL, 'womovie-c8', 'exec-step', 'kernel', 'STARTED', 0, NULL, '{}', ?, 'DELIVERED', ?)`,
          )
          .run(sha256Prefixed('{}'), now);
        kernel.controlDb.db
          .prepare(
            `INSERT INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at)
             VALUES('exec-step', 'msg_wd_1', 'task_watchdog_1', 'READY', NULL, NULL, NULL)`,
          )
          .run();

        const t0 = performance.now();
        const outcome = await kernel.launchWorker({
          taskId: 'task_watchdog_1',
          projectId: 'proj_w',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Hang waiting for provider.',
          roleTools: ['mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [],
          inboxMsgIds: ['msg_wd_1'],
          leaseTtlMs: 200,
          limits: {
            timeout_ms: 15_000,
            command_timeout_ms: 10_000,
          },
          providerRef: 'loopback-sse',
          modelId: 'loopback-v1',
          requestedThinkingLevel: 'off',
          providerBundle: {
            mode: 'loopback-sse',
            provider_state_dir: p.providerStateDir,
            loopback_endpoint: server.endpoint,
            test_mode: true,
          },
          roots: { src: p.srcDir, build: p.buildDir, tmp: p.tmpDir, draft: p.draftDir },
          requireRoleSchemaValidation: false,
        });
        const elapsedMs = performance.now() - t0;

        assert.ok(elapsedMs < 8_000, `Expected immediate termination on lease expiry, took ${elapsedMs}ms`);
        assert.equal(outcome.leaseExpired, true);
        assert.equal(outcome.finalized, false);
        assert.equal(outcome.fence, 2);
        assert.equal(outcome.exitReason, 'TIMEOUT');
        assert.equal(outcome.subReason, 'LEASE_EXPIRED');
        assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT);

        const task = kernel.controlDb.getTask('task_watchdog_1')!;
        assert.equal(task.fence, 2);
        assert.equal(task.status, 'READY');

        const inbox = kernel.controlDb.db
          .prepare('SELECT status, claim_attempt_id, claim_fence FROM inbox WHERE msg_id = ?')
          .get('msg_wd_1') as { status: string; claim_attempt_id: string | null; claim_fence: number | null };
        assert.deepEqual(inbox, { status: 'READY', claim_attempt_id: null, claim_fence: null });

        const exitedObs = kernel.controlDb.db
          .prepare("SELECT exit_reason, detail_json FROM process_observations WHERE attempt_id = ? AND kind = 'EXITED'")
          .get(outcome.attemptId) as { exit_reason: string; detail_json: string } | undefined;
        assert.ok(exitedObs !== undefined);
        assert.equal(exitedObs.exit_reason, 'TIMEOUT');
        const detail = JSON.parse(exitedObs.detail_json) as Record<string, unknown>;
        assert.equal(detail['sub_reason'], 'LEASE_EXPIRED');
        assert.equal(detail['lease_expired'], true);
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 20_000);

  test('P2-12: launcher preserves rawExitCode, rawSignal, exitReason, and subReason across non-zero exit, cancel, and spawn error', async () => {
    // 1. Non-zero exit from worker process (rawExitCode=42 -> exitReason='NORMAL', subReason='NONZERO_EXIT')
    const p1 = setupProjectDir('themis-exit-nz-');
    try {
      const dummyScript = join(p1.dir, 'exit42.mjs');
      writeFileSync(dummyScript, 'process.exit(42);\n', 'utf8');
      const kernel = await BrokerKernel.open({
        repoRoot: p1.dir,
        ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        quizsCommand: [process.execPath, dummyScript],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_p212_nz',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'exit 42',
          providerRef: 'loopback-sse',
          modelId: 'loopback-v1',
          providerBundle: { mode: 'loopback-sse', provider_state_dir: p1.providerStateDir, loopback_endpoint: 'http://127.0.0.1:1/x', test_mode: true },
          roots: { src: p1.srcDir, build: p1.buildDir, tmp: p1.tmpDir, draft: p1.draftDir },
        });
        assert.equal(outcome.rawExitCode, 42);
        assert.equal(outcome.rawSignal, null);
        assert.equal(outcome.exitReason, 'NORMAL');
        assert.equal(outcome.subReason, 'NONZERO_EXIT');
        assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN);

        const obs = kernel.controlDb.db
          .prepare("SELECT raw_exit_code, exit_reason, detail_json FROM process_observations WHERE attempt_id = ? AND kind = 'EXITED'")
          .get(outcome.attemptId) as { raw_exit_code: number | null; exit_reason: string; detail_json: string };
        assert.equal(obs.raw_exit_code, 42);
        assert.equal(obs.exit_reason, 'NORMAL');
        assert.equal((JSON.parse(obs.detail_json) as Record<string, unknown>)['sub_reason'], 'NONZERO_EXIT');
      } finally {
        await kernel.close();
      }
    } finally {
      rmSync(p1.dir, { recursive: true, force: true });
    }

    // 2. AbortController cancel -> exitReason='KILLED', subReason='CANCELLED', normalizedCode=16
    const p2 = setupProjectDir('themis-exit-cancel-');
    try {
      const sleepScript = join(p2.dir, 'sleep.mjs');
      writeFileSync(sleepScript, 'setTimeout(() => {}, 30000);\n', 'utf8');
      const kernel = await BrokerKernel.open({
        repoRoot: p2.dir,
        ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        quizsCommand: [process.execPath, sleepScript],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const ac = new AbortController();
        setTimeout(() => ac.abort('user_cancelled'), 150);
        const outcome = await kernel.launchWorker({
          taskId: 'task_p212_cancel',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'cancel me',
          signal: ac.signal,
          providerRef: 'loopback-sse',
          modelId: 'loopback-v1',
          providerBundle: { mode: 'loopback-sse', provider_state_dir: p2.providerStateDir, loopback_endpoint: 'http://127.0.0.1:1/x', test_mode: true },
          roots: { src: p2.srcDir, build: p2.buildDir, tmp: p2.tmpDir, draft: p2.draftDir },
        });
        assert.equal(outcome.exitReason, 'KILLED');
        assert.equal(outcome.subReason, 'CANCELLED');
        assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.CANCELLED);
        assert.equal(outcome.leaseExpired, false);
      } finally {
        await kernel.close();
      }
    } finally {
      rmSync(p2.dir, { recursive: true, force: true });
    }
  }, 20_000);

  test('P2-12 REGRESSION (Challenger Shard 2): missing executable resolves cleanly as UNKNOWN/PROCESS_ERROR, revokes ticket, releases slot, and allows subsequent valid launchWorker on same taskId', async () => {
    const p3 = setupProjectDir('themis-exit-spawn-err-');
    const server = await serve((_req, res) => {
      sseHeaders(res);
      res.end(
        `event: start\ndata: ${JSON.stringify({ model: 'loopback-v1' })}\n\n` +
          `event: tool_call_delta\ndata: ${JSON.stringify({
            index: 0,
            id: 'c_mail_ok',
            name: 'mail_send',
            arguments: JSON.stringify({
              to: 'womovie-c8',
              in_reply_to: null,
              kind: 'DELIVERY',
              disposition: 'DELIVERED',
              summary: 'recovered after spawn error',
              verification: 'ok',
              deviation: '无',
              decision_needed: '无',
              evidence_ids: [],
              candidate_manifest_sha256: sha256Prefixed('p212-recover'),
              commit_oid: null,
            }),
          })}\n\n` +
          `event: end\ndata: ${JSON.stringify({ finish_reason: 'tool_calls' })}\n\n`,
      );
    });
    try {
      const taskId = 'task_p212_spawn_err';
      const kernelBad = await BrokerKernel.open({
        repoRoot: p3.dir,
        ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        ...(process.platform === 'win32' && existsSync(WORKTREE_FS_EXE) ? { worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [join(p3.dir, 'nonexistent-quizs-binary.exe')],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      let badAttemptId = '';
      try {
        const outcome = await kernelBad.launchWorker({
          taskId,
          projectId: 'proj_p212',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'missing executable should not throw',
          roleTools: ['mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [],
          providerRef: 'loopback-sse',
          modelId: 'loopback-v1',
          requestedThinkingLevel: 'off',
          providerBundle: {
            mode: 'loopback-sse',
            provider_state_dir: p3.providerStateDir,
            loopback_endpoint: server.endpoint,
            test_mode: true,
          },
          roots: { src: p3.srcDir, build: p3.buildDir, tmp: p3.tmpDir, draft: p3.draftDir },
          requireRoleSchemaValidation: false,
        });
        badAttemptId = outcome.attemptId;

        assert.equal(outcome.exitReason, 'UNKNOWN');
        assert.equal(outcome.subReason, 'PROCESS_ERROR');
        assert.equal(outcome.rawExitCode, null);
        assert.equal(outcome.finalized, false);

        const task = kernelBad.controlDb.getTask(taskId)!;
        assert.equal(task.status, 'READY');

        const att = kernelBad.controlDb.getAttempt(badAttemptId)!;
        assert.equal(att.slot_released, 1);

        const ticket = kernelBad.controlDb.db
          .prepare('SELECT status FROM launch_tickets WHERE attempt_id = ?')
          .get(badAttemptId) as { status: string } | undefined;
        assert.equal(ticket?.status, 'REVOKED');

        const obs = kernelBad.controlDb.db
          .prepare("SELECT exit_reason, detail_json FROM process_observations WHERE attempt_id = ? AND kind = 'EXITED'")
          .get(badAttemptId) as { exit_reason: string; detail_json: string } | undefined;
        assert.ok(obs !== undefined);
        assert.equal(obs.exit_reason, 'UNKNOWN');
        assert.equal((JSON.parse(obs.detail_json) as Record<string, unknown>)['sub_reason'], 'PROCESS_ERROR');
      } finally {
        await kernelBad.close();
      }

      // Subsequent valid launchWorker on the same taskId must succeed
      const kernelGood = await BrokerKernel.open({
        repoRoot: p3.dir,
        ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        ...(process.platform === 'win32' && existsSync(WORKTREE_FS_EXE) ? { worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const okOutcome = await kernelGood.launchWorker({
          taskId,
          projectId: 'proj_p212',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'recover on same taskId',
          roleTools: ['mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [],
          providerRef: 'loopback-sse',
          modelId: 'loopback-v1',
          requestedThinkingLevel: 'off',
          providerBundle: {
            mode: 'loopback-sse',
            provider_state_dir: p3.providerStateDir,
            loopback_endpoint: server.endpoint,
            test_mode: true,
          },
          roots: { src: p3.srcDir, build: p3.buildDir, tmp: p3.tmpDir, draft: p3.draftDir },
          requireRoleSchemaValidation: false,
        });
        assert.equal(okOutcome.finalized, true);
        assert.equal(okOutcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
      } finally {
        await kernelGood.close();
      }
    } finally {
      await server.close();
      rmSync(p3.dir, { recursive: true, force: true });
    }
  }, 30_000);
});
