import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BrokerKernel,
  ControlDb,
  createBrokerIpcEndpoint,
  issueLaunchTicket,
  runStartupRecovery,
  sha256Prefixed,
} from '../src/index.ts';
import { BrokerIpcClient, IpcRpcError } from '@themis/quizs-core/ipc-client';
import { BrokerAdjudicator } from '../src/adjudicator.ts';
import { V2_NORMALIZED_EXIT_CODES, type V2LaunchManifest } from '@themis/contracts/quizs/v2-launch-manifest';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../../', import.meta.url)));
const DIST_NATIVE = join(REPO_ROOT, 'dist', 'native');
const WORKTREE_FS_EXE = join(DIST_NATIVE, 'worktree-fs.exe');
const WORKTREE_RUNNER_EXE = join(DIST_NATIVE, 'worktree-runner.exe');
const BROKER_PIPE_EXE = join(DIST_NATIVE, 'broker-pipe.exe');
const QUIZS_MAIN_TS = join(REPO_ROOT, 'ts', 'packages', 'quizs-cli', 'src', 'main.ts');
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runWorktreeFs(args: string[], stdinText = ''): { status: number | null; json: Record<string, unknown> } {
  const res = spawnSync(WORKTREE_FS_EXE, args, {
    input: stdinText,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  const line = (res.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('{'));
  if (!line) {
    throw new Error(`worktree-fs produced no JSON (status=${String(res.status)}, stderr=${res.stderr})`);
  }
  return { status: res.status, json: JSON.parse(line) as Record<string, unknown> };
}

beforeAll(() => {
  if (process.platform === 'win32') {
    expect(existsSync(WORKTREE_FS_EXE)).toBe(true);
    expect(existsSync(WORKTREE_RUNNER_EXE)).toBe(true);
    expect(existsSync(BROKER_PIPE_EXE)).toBe(true);
  }
});

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('M2 worktree-fs.exe extensions', () => {
  it('supports create-only, replace CAS, multi-patch, delete, and 8 MiB read cap', () => {
    if (process.platform !== 'win32') return;
    const root = makeTempDir('m2-wtfs-');

    // 1. write --mode create-only
    const initText = 'alpha\nbeta\ngamma\ndelta\n';
    const initB64 = Buffer.from(initText, 'utf8').toString('base64') + '\n';
    const w1 = runWorktreeFs(['--operation', 'write', '--mode', 'create-only', '--root', root, '--path', 'test.txt'], initB64);
    expect(w1.status).toBe(0);
    expect(w1.json['ok']).toBe(true);
    const sha1 = w1.json['sha256'] as string;
    expect(sha1).toMatch(/^[0-9a-f]{64}$/);

    // Duplicate create-only must fail with EXISTS
    const wDup = runWorktreeFs(['--operation', 'write', '--mode', 'create-only', '--root', root, '--path', 'test.txt'], initB64);
    expect(wDup.json['ok']).toBe(false);
    expect(wDup.json['reason']).toBe('EXISTS');

    // 2. replace with stale sha fails STALE
    const wStale = runWorktreeFs(
      ['--operation', 'write', '--mode', 'replace', '--expected-sha256', '0'.repeat(64), '--root', root, '--path', 'test.txt'],
      initB64,
    );
    expect(wStale.json['ok']).toBe(false);
    expect(wStale.json['reason']).toBe('STALE');

    // 3. multi-block patch
    const patchStdin = [
      Buffer.from('alpha', 'utf8').toString('base64'),
      Buffer.from('ALPHA', 'utf8').toString('base64'),
      Buffer.from('gamma', 'utf8').toString('base64'),
      Buffer.from('GAMMA', 'utf8').toString('base64'),
    ].join('\n') + '\n';
    const p1 = runWorktreeFs(['--operation', 'patch', '--expected-sha256', sha1, '--root', root, '--path', 'test.txt'], patchStdin);
    expect(p1.status).toBe(0);
    expect(p1.json['ok']).toBe(true);
    expect(p1.json['applied_patch_count']).toBe(2);
    const sha2 = p1.json['sha256'] as string;
    expect(readFileSync(join(root, 'test.txt'), 'utf8')).toBe('ALPHA\nbeta\nGAMMA\ndelta\n');

    // Overlapping patches rejected
    const overlapStdin = [
      Buffer.from('ALPHA\nbeta', 'utf8').toString('base64'),
      Buffer.from('X', 'utf8').toString('base64'),
      Buffer.from('beta\nGAMMA', 'utf8').toString('base64'),
      Buffer.from('Y', 'utf8').toString('base64'),
    ].join('\n') + '\n';
    const pOverlap = runWorktreeFs(['--operation', 'patch', '--expected-sha256', sha2, '--root', root, '--path', 'test.txt'], overlapStdin);
    expect(pOverlap.json['ok']).toBe(false);
    expect(pOverlap.json['reason']).toBe('PATCH_OVERLAP');

    // 4. delete with stale sha fails, matching sha deletes
    const dStale = runWorktreeFs(['--operation', 'delete', '--expected-sha256', sha1, '--root', root, '--path', 'test.txt']);
    expect(dStale.json['ok']).toBe(false);
    expect(dStale.json['reason']).toBe('STALE');

    const dOk = runWorktreeFs(['--operation', 'delete', '--expected-sha256', sha2, '--root', root, '--path', 'test.txt']);
    expect(dOk.status).toBe(0);
    expect(dOk.json['ok']).toBe(true);
    expect(existsSync(join(root, 'test.txt'))).toBe(false);

    // 5. 5 MiB read succeeds (cap raised to 8 MiB), 9 MiB fails SIZE
    const fiveMb = Buffer.alloc(5 * 1024 * 1024, 0x61);
    writeFileSync(join(root, 'big5.txt'), fiveMb);
    const r5 = runWorktreeFs(['--operation', 'read', '--root', root, '--path', 'big5.txt']);
    expect(r5.status).toBe(0);
    expect(r5.json['ok']).toBe(true);
    expect(r5.json['bytes']).toBe(5 * 1024 * 1024);

    const nineMb = Buffer.alloc(9 * 1024 * 1024, 0x61);
    writeFileSync(join(root, 'big9.txt'), nineMb);
    const r9 = runWorktreeFs(['--operation', 'read', '--root', root, '--path', 'big9.txt']);
    expect(r9.json['ok']).toBe(false);
    expect(r9.json['reason']).toBe('SIZE');
  });
});

describe('M2 control.db Appendix B, legacy import, recovery, and one-time ticket', () => {
  it('initializes Appendix B schema, imports legacy state.json, and recovers crashed attempts', async () => {
    const repo = makeTempDir('m2-db-');
    const mailboxDir = join(repo, '.agent', 'mailbox');
    mkdirSync(join(mailboxDir, 'ledger'), { recursive: true });
    mkdirSync(join(mailboxDir, 'inbox', 'planner-opus', 'new'), { recursive: true });
    writeFileSync(
      join(mailboxDir, 'ledger', 'state.json'),
      JSON.stringify({
        tasks: {
          T001: { status: 'active', stages: { '1-plan': { status: 'idle' } } },
        },
      }),
    );
    writeFileSync(join(mailboxDir, 'ledger', 'events.jsonl'), JSON.stringify({ event: 'task.new', at: '2026-12-08T00:00:00Z', task_id: 'T001' }) + '\n');
    writeFileSync(join(mailboxDir, 'inbox', 'planner-opus', 'new', 'msg-legacy-1.md'), 'Legacy brief');

    const controlDb = ControlDb.open(join(repo, '.agent', 'control.db'));
    expect(controlDb.db.pragma('user_version', { simple: true })).toBe(201);
    const tables = controlDb.db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name)).toEqual([
      'artifacts',
      'attempts',
      'events',
      'evidence',
      'inbox',
      'launch_tickets',
      'outbox',
      'process_observations',
      'receipts',
      'requests',
      'sessions',
      'tasks',
      'tool_calls',
    ]);

    const imported = controlDb.importLegacyMailbox(mailboxDir, 'proj_1');
    expect(imported.importedTasks).toBe(1);
    expect(imported.importedEvents).toBe(1);
    expect(imported.importedMessages).toBe(1);

    // Simulate a crashed RUNNING attempt with ISSUED ticket
    const now = new Date().toISOString();
    const zeroSha = sha256Prefixed('');
    controlDb.db.prepare(`UPDATE tasks SET status='ACTIVE', state_version=2, fence=1 WHERE task_id='T001'`).run();
    controlDb.db.prepare(`INSERT INTO sessions(session_id, task_id, role, created_at) VALUES('s1', 'T001', 'planner', ?)`).run(now);
    controlDb.db
      .prepare(
        `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, logical_disposition, cleanup_status, slot_released, created_at)
         VALUES('att_crashed', 'T001', 's1', 'planner-opus', 'planner', 'PLAN', 1, 1, 'ep_old', 999999, ?, 0, ?, 'ALLOCATED', NULL, 'PENDING', 0, ?)`,
      )
      .run(zeroSha, zeroSha, now);
    controlDb.db.prepare(`UPDATE attempts SET status='RUNNING' WHERE attempt_id='att_crashed'`).run();
    issueLaunchTicket(controlDb, {
      attemptId: 'att_crashed',
      kernelEpoch: 'ep_old',
      grantManifestSha256: zeroSha,
    });

    const recovery = await runStartupRecovery(controlDb, repo);
    try {
      expect(recovery.revokedTickets).toBe(1);
      expect(recovery.lostAttempts).toBe(1);
      const att = controlDb.getAttempt('att_crashed');
      expect(att?.status).toBe('LOST');
      expect(att?.cleanup_status).toBe('COMPLETE');
      expect(att?.slot_released).toBe(1);
      const task = controlDb.getTask('T001');
      expect(task?.status).toBe('READY');
      expect(existsSync(join(repo, '.agent', 'broker', 'projections', 'state.json'))).toBe(true);
      expect(existsSync(join(repo, '.agent', 'broker', 'projections', 'events.jsonl'))).toBe(true);
      expect(existsSync(join(repo, '.agent', 'mailbox', 'ledger', 'state.json'))).toBe(true);
      expect(existsSync(join(repo, '.agent', 'runs', 'T001', 'att_crashed', 'result.json'))).toBe(true);
    } finally {
      await recovery.lock.release();
      controlDb.close();
    }
  });

  it('consumes one-time ticket once and rejects replay with -32001', async () => {
    const repo = makeTempDir('m2-ticket-');
    const stateDir = join(repo, '.agent', 'broker');
    mkdirSync(stateDir, { recursive: true });
    const controlDb = ControlDb.open(join(repo, '.agent', 'control.db'));
    const epoch = 'ep_test_replay';
    const adjudicator = new BrokerAdjudicator({
      controlDb,
      repoRoot: repo,
      kernelEpoch: epoch,
      hubSchemasDir: HUB_SCHEMAS_DIR,
    });

    const now = new Date().toISOString();
    const zeroSha = sha256Prefixed('');
    controlDb.db
      .prepare(
        `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
         VALUES('T_RPL', 'p1', 'PLAN', 'ACTIVE', 1, 1, 1, 0, ?, '{}', ?, ?)`,
      )
      .run(zeroSha, now, now);
    controlDb.db.prepare(`INSERT INTO sessions(session_id, task_id, role, created_at) VALUES('s_rpl', 'T_RPL', 'planner', ?)`).run(now);

    const manifest: V2LaunchManifest = {
      schema_version: '2.0',
      launch_id: 'lch_1',
      project_id: 'p1',
      task_id: 'T_RPL',
      attempt_id: 'att_rpl',
      worker_name: 'planner-opus',
      role: 'planner',
      attempt_purpose: 'STAGE',
      session_id: 's_rpl',
      phase: 'PLAN',
      stage_revision: 1,
      state_version: 1,
      kernel_epoch: epoch,
      fence: 1,
      config_revision: 1,
      policy_sha256: zeroSha,
      prompt_artifact_id: 'art_p',
      context_artifact_ids: [],
      source_manifest_sha256: zeroSha,
      role_tools: ['fs_read', 'mail_send'],
      read_roots: ['src'],
      write_rules: [],
      deny_rules: [],
      backend_profile: 'TOOLS_ONLY',
      provider_ref: 'fake',
      model_id: 'fake-v1',
      requested_thinking_level: 'high',
      degradation_policy: 'reject',
      limits: {
        timeout_ms: 60_000,
        command_timeout_ms: 10_000,
        memory_limit_bytes: 512 * 1024 * 1024,
        pids_limit: 16,
        max_tool_calls: 20,
        max_inference_calls: 20,
        log_limit_bytes: 1024 * 1024,
        total_log_limit_bytes: 4 * 1024 * 1024,
        context_budget_tokens: 32000,
        output_budget_tokens: 4096,
      },
      inbox_msg_ids: [],
      carry_source: null,
    };
    const manifestArt = controlDb.storeArtifact('launch_manifest', JSON.stringify(manifest), 'art_m');
    controlDb.db
      .prepare(
        `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, logical_disposition, cleanup_status, slot_released, created_at)
         VALUES('att_rpl', 'T_RPL', 's_rpl', 'planner-opus', 'planner', 'PLAN', 1, 1, ?, 999999999, ?, 0, ?, 'ALLOCATED', NULL, 'PENDING', 0, ?)`,
      )
      .run(epoch, manifestArt.sha256, zeroSha, now);

    adjudicator.registerAttempt({
      manifest,
      launchManifestSha256: manifestArt.sha256,
      roots: { src: repo, build: repo, tmp: repo, draft: repo },
      turnDeadlineMonoMs: performance.now() + 60_000,
    });

    const ticket = issueLaunchTicket(controlDb, {
      attemptId: 'att_rpl',
      kernelEpoch: epoch,
      grantManifestSha256: manifestArt.sha256,
    });

    const ipc1 = createBrokerIpcEndpoint({
      stateDir,
      attemptId: 'att_rpl_1',
      ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
      handler: (m, p, peer) => adjudicator.handleRpc(m, p, peer),
    });
    await ipc1.start();
    const client1 = new BrokerIpcClient(ipc1.pipePath);
    await client1.connect();
    const okBoot = await client1.call('worker.bootstrap', {
      ticket: ticket.plaintextToken,
      pid: process.pid,
      process_start_id: '1',
      launch_manifest_sha256: manifestArt.sha256,
    });
    expect((okBoot.result as { accepted: boolean }).accepted).toBe(true);
    await client1.close();
    await ipc1.close();

    // Replay same ticket on second connection -> must fail with -32001
    const ipc2 = createBrokerIpcEndpoint({
      stateDir,
      attemptId: 'att_rpl_2',
      ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
      handler: (m, p, peer) => adjudicator.handleRpc(m, p, peer),
    });
    await ipc2.start();
    const client2 = new BrokerIpcClient(ipc2.pipePath);
    await client2.connect();
    let caught: unknown;
    try {
      await client2.call('worker.bootstrap', {
        ticket: ticket.plaintextToken,
        pid: process.pid,
        process_start_id: '1',
        launch_manifest_sha256: manifestArt.sha256,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(IpcRpcError);
    expect((caught as IpcRpcError).code).toBe(-32001);
    await client2.close();
    await ipc2.close();
    controlDb.close();
  });
});

describe('M2 End-to-End quizs worker run via TT Broker', () => {
  it('executes 7 tools, recovers from POLICY_DENIED & Exit Trap, and atomically commits terminal mail_send', async () => {
    const repo = makeTempDir('m2-e2e-');
    const worktreeSrc = join(repo, 'worktree');
    const buildDir = join(repo, 'build');
    const tmpDir = join(repo, 'tmp');
    const stateDir = join(repo, '.agent', 'broker');
    mkdirSync(worktreeSrc, { recursive: true });
    mkdirSync(buildDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });

    const helloText = 'Hello from M2 src\n';
    const helloSha = sha256Prefixed(helloText);
    const deleteText = 'Delete me\n';
    const deleteSha = sha256Prefixed(deleteText);
    writeFileSync(join(worktreeSrc, 'hello.txt'), helloText, 'utf8');
    writeFileSync(join(worktreeSrc, 'deleteme.txt'), deleteText, 'utf8');

    const createdText = 'line one\nline two\n';
    const createdSha = sha256Prefixed(createdText);
    const patchedText = 'line ONE\nline two\n';

    const kernel = await BrokerKernel.open({
      repoRoot: repo,
      stateDir,
      brokerPipeExe: BROKER_PIPE_EXE,
      worktreeFsExe: WORKTREE_FS_EXE,
      worktreeRunnerExe: WORKTREE_RUNNER_EXE,
      quizsCommand: [process.execPath, QUIZS_MAIN_TS],
      hubSchemasDir: HUB_SCHEMAS_DIR,
    });

    try {
      kernel.ensureTask({ taskId: 'T_M2_E2E', projectId: 'proj_m2', phase: 'EXECUTE' });

      // Seed an inbox message to verify atomic ACK on terminal mail_send
      const msgInId = 'msg_in_1';
      const inBody = JSON.stringify({ summary: 'Implement feature X' });
      kernel.controlDb.db
        .prepare(
          `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
           VALUES(?, 'T_M2_E2E', NULL, 'womovie-c8', 'exec-step', 'kernel', 'STARTED', 0, NULL, ?, ?, 'DELIVERED', ?)`,
        )
        .run(msgInId, inBody, sha256Prefixed(inBody), new Date().toISOString());
      kernel.controlDb.db
        .prepare(`INSERT INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at) VALUES('exec-step', ?, 'T_M2_E2E', 'READY', NULL, NULL, NULL)`)
        .run(msgInId);

      // Seed an evidence record
      const evArt = kernel.controlDb.storeArtifact('test_output', 'initial evidence', 'art_ev_1');
      kernel.controlDb.db
        .prepare(
          `INSERT INTO evidence(evidence_id, task_id, artifact_id, kind, producer_phase, producer_attempt_id, issuer_kind, stage_revision, binding_json, binding_sha256, completeness, validity, created_at)
           VALUES('ev_1', 'T_M2_E2E', ?, 'PLAN_CONTRACT', 'CONTRACT', NULL, 'KERNEL_VALIDATION', 1, '{}', ?, 'COMPLETE', 'VALID', ?)`,
        )
        .run(evArt.artifact_id, sha256Prefixed('{}'), new Date().toISOString());

      const fakeFixture = {
        schema_version: 'quizs.fake.v1',
        responses: [
          {
            model: 'fake-v1',
            thinking: 'high',
            text: '',
            tool_calls: [
              { id: 'c1', name: 'fs_list', arguments: JSON.stringify({ dir: 'src/' }) },
              { id: 'c2', name: 'fs_read', arguments: JSON.stringify({ path: 'src/hello.txt' }) },
            ],
          },
          {
            model: 'fake-v1',
            thinking: 'high',
            text: '',
            tool_calls: [
              // CREATE_ONLY (gen 0 -> 1)
              {
                id: 'c3',
                name: 'fs_write',
                arguments: JSON.stringify({
                  path: 'src/created.txt',
                  content: createdText,
                  mode: 'CREATE_ONLY',
                  expected_sha256: null,
                  expected_generation: 0,
                }),
              },
              // PATCH (gen 1 -> 2)
              {
                id: 'c4',
                name: 'fs_patch',
                arguments: JSON.stringify({
                  path: 'src/created.txt',
                  expected_sha256: createdSha,
                  expected_generation: 1,
                  patches: [{ search_block: 'line one', replace_block: 'line ONE' }],
                }),
              },
              // DELETE (gen 2 -> 3)
              {
                id: 'c5',
                name: 'fs_write',
                arguments: JSON.stringify({
                  path: 'src/deleteme.txt',
                  content: null,
                  mode: 'DELETE',
                  expected_sha256: deleteSha,
                  expected_generation: 2,
                }),
              },
              // Protected write -> POLICY_DENIED in-turn without crashing!
              {
                id: 'c6',
                name: 'fs_write',
                arguments: JSON.stringify({
                  path: 'src/AGENTS.md',
                  content: 'evil override',
                  mode: 'CREATE_ONLY',
                  expected_sha256: null,
                  expected_generation: 3,
                }),
              },
              // bash_exec via registered bun-check profile
              {
                id: 'c7',
                name: 'bash_exec',
                arguments: JSON.stringify({
                  runner_profile: 'bun-check',
                  argv: ['-e', "console.log('ok-from-bash')"],
                  cwd: 'build/',
                }),
              },
              // state_record checkpoint
              {
                id: 'c8',
                name: 'state_record',
                arguments: JSON.stringify({
                  did: 'Created and patched src/created.txt, deleted src/deleteme.txt, ran bun-check',
                  result: 'All checks passed',
                  next: 'Deliver to coordinator',
                  uncertainties: '',
                }),
              },
            ],
          },
          // Trigger Exit Trap by returning END_TURN without terminal mail_send
          {
            model: 'fake-v1',
            thinking: 'high',
            text: 'Almost done, forgot mail_send',
            tool_calls: [],
          },
          // Recover from Exit Trap with terminal mail_send
          {
            model: 'fake-v1',
            thinking: 'high',
            text: '',
            tool_calls: [
              {
                id: 'c9',
                name: 'mail_send',
                arguments: JSON.stringify({
                  to: 'womovie-c8',
                  in_reply_to: msgInId,
                  kind: 'DELIVERY',
                  disposition: 'DELIVERED',
                  summary: 'Completed M2 smoke task',
                  verification: 'bun-check exited 0',
                  deviation: 'none',
                  decision_needed: 'none',
                  evidence_ids: ['ev_1'],
                  candidate_manifest_sha256: sha256Prefixed('candidate'),
                  commit_oid: '0'.repeat(40),
                }),
              },
            ],
          },
        ],
      };

      const outcome = await kernel.launchWorker({
        taskId: 'T_M2_E2E',
        projectId: 'proj_m2',
        workerName: 'exec-step',
        role: 'executor',
        attemptPurpose: 'STAGE',
        phase: 'EXECUTE',
        promptText: 'Execute M2 smoke task.',
        roleTools: ['fs_read', 'fs_list', 'fs_write', 'fs_patch', 'bash_exec', 'state_record', 'mail_send'],
        readRoots: ['src', 'inputs', 'deps', 'build', 'tmp', 'draft'],
        writeRules: [
          { root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] },
          { root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] },
        ],
        denyRules: ['**/.agent/**'],
        providerRef: 'fake',
        modelId: 'fake-v1',
        requestedThinkingLevel: 'high',
        inboxMsgIds: [msgInId],
        runnerProfiles: {
          'bun-check': {
            id: 'bun-check',
            kind: 'bun',
            executable: process.execPath,
            allow_script: false,
            max_timeout_ms: 30_000,
          },
        },
        providerBundle: {
          mode: 'fake',
          provider_state_dir: join(repo, '.agent', 'quizs-state'),
          fake_fixture: fakeFixture,
          test_mode: true,
        },
        roots: {
          src: worktreeSrc,
          build: buildDir,
          tmp: tmpDir,
        },
      });

      expect(outcome.rawExitCode).toBe(0);
      expect(outcome.normalizedCode).toBe(V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
      expect(outcome.finalized).toBe(true);
      expect(outcome.logicalDisposition).toBe('DELIVERED');
      expect(outcome.cleanupStatus).toBe('COMPLETE');

      // Check filesystem side effects
      expect(readFileSync(join(worktreeSrc, 'created.txt'), 'utf8')).toBe(patchedText);
      expect(existsSync(join(worktreeSrc, 'deleteme.txt'))).toBe(false);
      expect(existsSync(join(worktreeSrc, 'AGENTS.md'))).toBe(false);

      // Check SQLite authoritative records
      const att = kernel.controlDb.getAttempt(outcome.attemptId);
      expect(att?.status).toBe('FINALIZED');
      expect(att?.logical_disposition).toBe('DELIVERED');
      expect(att?.workspace_generation).toBe(3);
      expect(att?.slot_released).toBe(1);

      const inboxRow = kernel.controlDb.db.prepare('SELECT status FROM inbox WHERE msg_id = ?').get(msgInId) as { status: string };
      expect(inboxRow.status).toBe('ACKED');

      const rcpt = kernel.controlDb.db
        .prepare('SELECT receipt_kind, source, disposition FROM receipts WHERE attempt_id = ?')
        .get(outcome.attemptId) as { receipt_kind: string; source: string; disposition: string };
      expect(rcpt.receipt_kind).toBe('LOGICAL');
      expect(rcpt.source).toBe('kernel_finalize');
      expect(rcpt.disposition).toBe('DELIVERED');

      const toolRows = kernel.controlDb.db
        .prepare('SELECT tool_name, status, result_json FROM tool_calls WHERE attempt_id = ? ORDER BY created_at ASC')
        .all(outcome.attemptId) as Array<{ tool_name: string; status: string; result_json: string }>;
      expect(toolRows.length).toBe(9);
      const policyDenied = toolRows.find((r) => r.tool_name === 'fs_write' && r.result_json.includes('POLICY_DENIED'));
      expect(policyDenied).toBeDefined();
      const bashRow = toolRows.find((r) => r.tool_name === 'bash_exec');
      expect(bashRow?.result_json).toContain('ok-from-bash');
    } finally {
      await kernel.close();
    }
  });

  it('exits with code 12 (EXIT_TRAP_EXHAUSTED) when model never sends terminal mail_send', async () => {
    const repo = makeTempDir('m2-trap-');
    const worktreeSrc = join(repo, 'worktree');
    const buildDir = join(repo, 'build');
    const tmpDir = join(repo, 'tmp');
    mkdirSync(worktreeSrc, { recursive: true });
    mkdirSync(buildDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });

    const kernel = await BrokerKernel.open({
      repoRoot: repo,
      brokerPipeExe: BROKER_PIPE_EXE,
      worktreeFsExe: WORKTREE_FS_EXE,
      quizsCommand: [process.execPath, QUIZS_MAIN_TS],
      hubSchemasDir: HUB_SCHEMAS_DIR,
    });

    try {
      kernel.ensureTask({ taskId: 'T_M2_TRAP', projectId: 'proj_m2', phase: 'PLAN' });
      const outcome = await kernel.launchWorker({
        taskId: 'T_M2_TRAP',
        projectId: 'proj_m2',
        workerName: 'planner-opus',
        role: 'planner',
        attemptPurpose: 'STAGE',
        phase: 'PLAN',
        promptText: 'Return end_turn without mail_send',
        roleTools: ['fs_read', 'mail_send'],
        providerRef: 'fake',
        modelId: 'fake-v1',
        requestedThinkingLevel: 'high',
        providerBundle: {
          mode: 'fake',
          provider_state_dir: join(repo, '.agent', 'quizs-state'),
          fake_fixture: {
            schema_version: 'quizs.fake.v1',
            responses: [
              { model: 'fake-v1', thinking: 'high', text: 'Done 1', tool_calls: [] },
              { model: 'fake-v1', thinking: 'high', text: 'Done 2', tool_calls: [] },
              { model: 'fake-v1', thinking: 'high', text: 'Done 3', tool_calls: [] },
            ],
          },
          test_mode: true,
        },
        roots: {
          src: worktreeSrc,
          build: buildDir,
          tmp: tmpDir,
        },
      });

      expect(outcome.rawExitCode).toBe(V2_NORMALIZED_EXIT_CODES.EXIT_TRAP_EXHAUSTED);
      expect(outcome.normalizedCode).toBe(12);
      expect(outcome.finalized).toBe(false);
    } finally {
      await kernel.close();
    }
  });

  it('streams SSE via LoopbackSseProvider, enforces complete-response barrier, and finalizes via mail_send', async () => {
    const repo = makeTempDir('m2-sse-');
    const worktreeSrc = join(repo, 'worktree');
    const buildDir = join(repo, 'build');
    const tmpDir = join(repo, 'tmp');
    mkdirSync(worktreeSrc, { recursive: true });
    mkdirSync(buildDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(join(worktreeSrc, 'note.txt'), 'hello sse\n', 'utf8');

    const { createServer } = await import('node:http');
    let reqCount = 0;
    const server = createServer((_req, res) => {
      reqCount++;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      if (reqCount === 1) {
        // Complete SSE response calling fs_read then terminal mail_send
        res.write('event: start\ndata: {"model":"loopback-v1","thinking":"high"}\n\n');
        res.write('event: tool_call_delta\ndata: {"index":0,"id":"s1","name":"fs_read","arguments":"{\\"path\\":\\"src/note.txt\\"}"}\n\n');
        res.write(
          `event: tool_call_delta\ndata: {"index":1,"id":"s2","name":"mail_send","arguments":${JSON.stringify(
            JSON.stringify({
              to: 'womovie-c8',
              in_reply_to: null,
              kind: 'DELIVERY',
              disposition: 'DELIVERED',
              summary: 'SSE delivery complete',
              verification: 'read note.txt',
              deviation: 'none',
              decision_needed: 'none',
              evidence_ids: [],
              candidate_manifest_sha256: null,
              commit_oid: null,
            }),
          )}}\n\n`,
        );
        res.write('event: end\ndata: {"finish_reason":"tool_calls"}\n\n');
      }
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;

    const kernel = await BrokerKernel.open({
      repoRoot: repo,
      brokerPipeExe: BROKER_PIPE_EXE,
      worktreeFsExe: WORKTREE_FS_EXE,
      quizsCommand: [process.execPath, QUIZS_MAIN_TS],
      hubSchemasDir: HUB_SCHEMAS_DIR,
    });

    try {
      kernel.ensureTask({ taskId: 'T_M2_SSE', projectId: 'proj_m2', phase: 'PLAN' });
      const outcome = await kernel.launchWorker({
        taskId: 'T_M2_SSE',
        projectId: 'proj_m2',
        workerName: 'planner-opus',
        role: 'planner',
        attemptPurpose: 'STAGE',
        phase: 'PLAN',
        promptText: 'Read src/note.txt and deliver via mail_send.',
        roleTools: ['fs_read', 'mail_send'],
        requireRoleSchemaValidation: false,
        providerRef: 'loopback-sse',
        modelId: 'loopback-v1',
        requestedThinkingLevel: 'high',
        providerBundle: {
          mode: 'loopback-sse',
          provider_state_dir: join(repo, '.agent', 'quizs-state'),
          loopback_endpoint: `http://127.0.0.1:${port}/sse`,
          test_mode: true,
        },
        roots: {
          src: worktreeSrc,
          build: buildDir,
          tmp: tmpDir,
        },
      });
      expect(outcome.rawExitCode).toBe(0);
      expect(outcome.finalized).toBe(true);
      expect(outcome.logicalDisposition).toBe('DELIVERED');
      expect(reqCount).toBe(1);
    } finally {
      await kernel.close();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
