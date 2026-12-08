import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import type { V2LaunchManifest } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS, type V2ToolResultEnvelope } from '@themis/contracts/quizs/v2-tools';
import { BrokerAdjudicator } from '@themis/broker/adjudicator';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import { createBrokerIpcEndpoint } from '@themis/broker/ipc';
import { issueLaunchTicket } from '@themis/broker/ticket';
import { BrokerIpcClient } from '@themis/quizs-core/ipc-client';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

interface ToolHarness {
  dir: string;
  srcDir: string;
  draftDir: string;
  controlDb: ControlDb;
  client: BrokerIpcClient;
  manifest: V2LaunchManifest;
  callTool(toolName: string, args: Record<string, unknown>, callId?: string): Promise<V2ToolResultEnvelope>;
  close(): Promise<void>;
}

async function createToolHarness(opts: {
  role?: V2LaunchManifest['role'];
  phase?: V2LaunchManifest['phase'];
  requireRoleSchemaValidation?: boolean;
  knownSecrets?: string[];
  worktreeFsExe?: string;
  seedInboxMsgId?: string;
} = {}): Promise<ToolHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'themis-adj-tools-'));
  const srcDir = join(dir, 'src');
  const buildDir = join(dir, 'build');
  const tmpDir = join(dir, 'tmp');
  const draftDir = join(dir, 'draft');
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(buildDir, { recursive: true });
  mkdirSync(tmpDir, { recursive: true });
  mkdirSync(draftDir, { recursive: true });

  const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
  try {
    const role = opts.role ?? 'executor';
    const phase = opts.phase ?? 'EXECUTE';
    const attemptId = `att_${randomUUID()}`;
    const taskId = 'task_tools_1';
    const kernelEpoch = 'epoch_tools_1';
    const manifest: V2LaunchManifest = {
      schema_version: '2.0',
      launch_id: `lch_${randomUUID()}`,
      project_id: 'proj_tools',
      task_id: taskId,
      attempt_id: attemptId,
      worker_name: role === 'planner' ? 'planner-opus' : 'exec-step',
      role,
      attempt_purpose: 'STAGE',
      session_id: `sess_${taskId}`,
      phase,
      stage_revision: 1,
      state_version: 2,
      kernel_epoch: kernelEpoch,
      fence: 1,
      config_revision: 1,
      policy_sha256: sha256Prefixed('policy'),
      prompt_artifact_id: 'art_prompt',
      context_artifact_ids: [],
      source_manifest_sha256: sha256Prefixed('sources'),
      role_tools: [...V2_TOOLS],
      read_roots: ['src', 'build', 'tmp', 'draft'],
      write_rules: [
        { root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] },
        { root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] },
      ],
      deny_rules: ['src/forbidden/**'],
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
        max_tool_calls: 64,
        max_inference_calls: 16,
        log_limit_bytes: 1024 * 1024,
        total_log_limit_bytes: 4 * 1024 * 1024,
        context_budget_tokens: 32_000,
        output_budget_tokens: 4_096,
      },
      inbox_msg_ids: opts.seedInboxMsgId ? [opts.seedInboxMsgId] : [],
      carry_source: null,
      runner_profiles: {
        bun_ro: {
          id: 'bun_ro',
          kind: 'bun',
          executable: process.execPath,
          allow_script: false,
          allowed_subcommands: ['--version', '-e'],
          max_timeout_ms: 10_000,
        },
        bun_script: {
          id: 'bun_script',
          kind: 'bun',
          executable: process.execPath,
          allow_script: true,
          max_timeout_ms: 10_000,
        },
      },
    };
    const manifestSha = sha256Prefixed(canonicalJson(manifest));
    const now = utcNow();

    controlDb.db
      .prepare(
        `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
         VALUES(?, ?, ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
      )
      .run(taskId, manifest.project_id, phase, manifest.policy_sha256, now, now);
    controlDb.db
      .prepare('INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)')
      .run(manifest.session_id, taskId, role, now);
    controlDb.db
      .prepare(
        `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
         VALUES(?, ?, ?, 'w_tools', ?, ?, 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
      )
      .run(attemptId, taskId, manifest.session_id, role, phase, kernelEpoch, Math.floor(performance.now() + 60_000), manifestSha, sha256Prefixed('ws0'), now);

    if (opts.seedInboxMsgId) {
      controlDb.db
        .prepare(
          `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
           VALUES(?, ?, NULL, 'womovie-c8', ?, 'kernel', 'STARTED', 0, NULL, '{}', ?, 'DELIVERED', ?)`,
        )
        .run(opts.seedInboxMsgId, taskId, manifest.worker_name, sha256Prefixed('{}'), now);
      controlDb.db
        .prepare(
          `INSERT INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at)
           VALUES(?, ?, ?, 'LEASED', ?, 1, NULL)`,
        )
        .run(manifest.worker_name, opts.seedInboxMsgId, taskId, attemptId);
    }

    if (process.platform === 'win32') {
      assert.equal(existsSync(BROKER_PIPE_EXE), true, `Missing native binary: ${BROKER_PIPE_EXE}`);
      assert.equal(existsSync(WORKTREE_FS_EXE), true, `Missing native binary: ${WORKTREE_FS_EXE}`);
    }

    const resolvedWorktreeFs = opts.worktreeFsExe ?? (process.platform === 'win32' ? WORKTREE_FS_EXE : undefined);
    const adjudicator = new BrokerAdjudicator({
      controlDb,
      repoRoot: dir,
      kernelEpoch,
      hubSchemasDir: HUB_SCHEMAS_DIR,
      ...(resolvedWorktreeFs !== undefined ? { worktreeFsExe: resolvedWorktreeFs } : {}),
    });
    adjudicator.registerAttempt({
      manifest,
      launchManifestSha256: manifestSha,
      roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
      turnDeadlineMonoMs: performance.now() + 60_000,
      ...(opts.requireRoleSchemaValidation !== undefined ? { requireRoleSchemaValidation: opts.requireRoleSchemaValidation } : {}),
      ...(opts.knownSecrets ? { knownSecrets: opts.knownSecrets } : {}),
    });

    const ticket = issueLaunchTicket(controlDb, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });
    const endpoint = createBrokerIpcEndpoint({
      stateDir: join(dir, '.agent', 'broker'),
      attemptId,
      ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
      handler: (method, params, peer) => adjudicator.handleRpc(method, params, peer),
    });
    await endpoint.start();

    const client = new BrokerIpcClient(endpoint.pipePath);
    await client.connect();
    await client.call('worker.bootstrap', {
      ticket: ticket.plaintextToken,
      pid: process.pid,
      process_start_id: '1',
      launch_manifest_sha256: manifestSha,
    });

    let callCounter = 0;
    return {
      dir,
      srcDir,
      draftDir,
      controlDb,
      client,
      manifest,
      async callTool(toolName, args, callId) {
        const idx = callCounter++;
        const cid = callId ?? `call_${idx}_${randomUUID()}`;
        const res = await client.call<V2ToolResultEnvelope>('worker.tool', {
          attempt_id: attemptId,
          kernel_epoch: kernelEpoch,
          fence: 1,
          call_id: cid,
          accepted_response_id: `resp_${idx}`,
          call_index: 0,
          operation_key: cid,
          tool: toolName,
          arguments: args,
        });
        return res.result;
      },
      async close() {
        await client.close();
        await endpoint.close();
        controlDb.close();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    controlDb.close();
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

describe('Broker real-time adjudication for all 7 Appendix A tools', () => {
  test('fs_read enforces 8 MiB file limit, 32 KiB slicing, bound cursors, and protected path denial', async () => {
    const h = await createToolHarness();
    try {
      // Empty file
      writeFileSync(join(h.srcDir, 'empty.txt'), '', 'utf8');
      const emptyRes = await h.callTool('fs_read', { path: 'src/empty.txt' });
      assert.equal(emptyRes.ok, true);
      assert.equal(emptyRes.data!['total_lines'], 0);
      assert.equal(emptyRes.data!['eol'], 'NONE');

      // > 8 MiB rejection
      writeFileSync(join(h.srcDir, 'huge.txt'), 'a'.repeat(8 * 1024 * 1024 + 64), 'utf8');
      const hugeRes = await h.callTool('fs_read', { path: 'src/huge.txt' });
      assert.equal(hugeRes.ok, false);
      assert.equal(hugeRes.code, 'PAYLOAD_TOO_LARGE');

      // > 32 KiB single-line slicing with UTF-8 multibyte chars + bound cursor
      const multiLine = 'é'.repeat(20_000); // 40,000 UTF-8 bytes (> 32 KiB)
      writeFileSync(join(h.srcDir, 'wide.txt'), multiLine, 'utf8');
      writeFileSync(join(h.srcDir, 'other.txt'), 'other', 'utf8');

      const page1 = await h.callTool('fs_read', { path: 'src/wide.txt' });
      assert.equal(page1.ok, true);
      assert.equal(page1.data!['truncated'], true);
      const cursor1 = page1.data!['next_cursor'] as string;
      assert.ok(typeof cursor1 === 'string' && cursor1.length > 0);
      assert.ok(Buffer.byteLength(page1.data!['content'] as string, 'utf8') <= 32 * 1024);

      // Cursor bound to path: using cursor on another file fails with STALE_CURSOR
      const wrongPath = await h.callTool('fs_read', { path: 'src/other.txt', cursor: cursor1 });
      assert.equal(wrongPath.ok, false);
      assert.equal(wrongPath.code, 'STALE_CURSOR');

      // Page 2 resumes and completes full UTF-8 string cleanly
      const page2 = await h.callTool('fs_read', { path: 'src/wide.txt', cursor: cursor1 });
      assert.equal(page2.ok, true);
      assert.equal(page2.data!['truncated'], false);
      assert.equal(`${page1.data!['content'] as string}${page2.data!['content'] as string}`, multiLine);

      // Mutating file invalidates previously issued cursor -> STALE_CURSOR
      writeFileSync(join(h.srcDir, 'wide.txt'), `${multiLine}x`, 'utf8');
      const mutated = await h.callTool('fs_read', { path: 'src/wide.txt', cursor: cursor1 });
      assert.equal(mutated.ok, false);
      assert.equal(mutated.code, 'STALE_CURSOR');

      // Unauthorized root / protected path / deny rule -> POLICY_DENIED
      const unauthRoot = await h.callTool('fs_read', { path: 'inputs/secret.txt' });
      assert.equal(unauthRoot.ok, false);
      assert.equal(unauthRoot.code, 'POLICY_DENIED');

      const dotGit = await h.callTool('fs_read', { path: 'src/.git/config' });
      assert.equal(dotGit.ok, false);
      assert.equal(dotGit.code, 'POLICY_DENIED');

      mkdirSync(join(h.srcDir, 'forbidden'), { recursive: true });
      writeFileSync(join(h.srcDir, 'forbidden', 'a.txt'), 'nope', 'utf8');
      const deniedRule = await h.callTool('fs_read', { path: 'src/forbidden/a.txt' });
      assert.equal(deniedRule.ok, false);
      assert.equal(deniedRule.code, 'POLICY_DENIED');
    } finally {
      await h.close();
    }
  });

  test('fs_list paginates deterministically and rejects stale cursor when directory changes', async () => {
    const h = await createToolHarness();
    try {
      mkdirSync(join(h.srcDir, 'sub'), { recursive: true });
      writeFileSync(join(h.srcDir, 'a.ts'), '1', 'utf8');
      writeFileSync(join(h.srcDir, 'b.ts'), '2', 'utf8');
      writeFileSync(join(h.srcDir, 'sub', 'c.ts'), '3', 'utf8');

      const p1 = await h.callTool('fs_list', { dir: 'src/', max_depth: 2, limit: 2 });
      assert.equal(p1.ok, true);
      assert.equal((p1.data!['entries'] as unknown[]).length, 2);
      const cursor = p1.data!['next_cursor'] as string;
      assert.ok(typeof cursor === 'string' && cursor.length > 0);

      const p2 = await h.callTool('fs_list', { dir: 'src/', cursor });
      assert.equal(p2.ok, true);
      assert.equal((p2.data!['entries'] as unknown[]).length, 2);
      assert.equal(p2.data!['next_cursor'], null);

      // Mutate directory and replay cursor -> STALE_CURSOR
      writeFileSync(join(h.srcDir, 'd.ts'), '4', 'utf8');
      const stale = await h.callTool('fs_list', { dir: 'src/', cursor });
      assert.equal(stale.ok, false);
      assert.equal(stale.code, 'STALE_CURSOR');
    } finally {
      await h.close();
    }
  });

  test('fs_write supports CREATE_ONLY, REPLACE, DELETE, CAS_CONFLICT, STALE_CONTENT, and protected-path denial', async () => {
    const h = await createToolHarness();
    try {
      const c1 = await h.callTool('fs_write', {
        path: 'src/mod.ts',
        mode: 'CREATE_ONLY',
        content: 'export const x = 1;\n',
        expected_sha256: null,
        expected_generation: 0,
      });
      assert.equal(c1.ok, true);
      assert.equal(c1.data!['new_generation'], 1);
      const sha1 = c1.data!['new_sha256'] as string;

      // Duplicate CREATE_ONLY -> CAS_CONFLICT
      const dup = await h.callTool('fs_write', {
        path: 'src/mod.ts',
        mode: 'CREATE_ONLY',
        content: 'dup',
        expected_sha256: null,
        expected_generation: 1,
      });
      assert.equal(dup.ok, false);
      assert.equal(dup.code, 'CAS_CONFLICT');

      // Wrong expected_generation -> CAS_CONFLICT
      const badGen = await h.callTool('fs_write', {
        path: 'src/mod.ts',
        mode: 'REPLACE',
        content: 'export const x = 2;\n',
        expected_sha256: sha1,
        expected_generation: 0,
      });
      assert.equal(badGen.ok, false);
      assert.equal(badGen.code, 'CAS_CONFLICT');

      // Wrong expected_sha256 -> STALE_CONTENT
      const badSha = await h.callTool('fs_write', {
        path: 'src/mod.ts',
        mode: 'REPLACE',
        content: 'export const x = 2;\n',
        expected_sha256: sha256Prefixed('wrong'),
        expected_generation: 1,
      });
      assert.equal(badSha.ok, false);
      assert.equal(badSha.code, 'STALE_CONTENT');

      // Valid REPLACE -> gen 2
      const rep = await h.callTool('fs_write', {
        path: 'src/mod.ts',
        mode: 'REPLACE',
        content: 'export const x = 2;\n',
        expected_sha256: sha1,
        expected_generation: 1,
      });
      assert.equal(rep.ok, true);
      assert.equal(rep.data!['new_generation'], 2);
      const sha2 = rep.data!['new_sha256'] as string;

      // Valid DELETE -> gen 3
      const del = await h.callTool('fs_write', {
        path: 'src/mod.ts',
        mode: 'DELETE',
        content: null,
        expected_sha256: sha2,
        expected_generation: 2,
      });
      assert.equal(del.ok, true);
      assert.equal(existsSync(join(h.srcDir, 'mod.ts')), false);

      // Protected paths (CLAUDE.md, kernel ts/packages/broker/*) -> POLICY_DENIED
      const claudeMd = await h.callTool('fs_write', {
        path: 'src/CLAUDE.md',
        mode: 'CREATE_ONLY',
        content: 'hijack',
        expected_sha256: null,
        expected_generation: 3,
      });
      assert.equal(claudeMd.ok, false);
      assert.equal(claudeMd.code, 'POLICY_DENIED');

      const kernelTs = await h.callTool('fs_write', {
        path: 'src/ts/packages/broker/pwn.ts',
        mode: 'CREATE_ONLY',
        content: 'hijack',
        expected_sha256: null,
        expected_generation: 3,
      });
      assert.equal(kernelTs.ok, false);
      assert.equal(kernelTs.code, 'POLICY_DENIED');
    } finally {
      await h.close();
    }
  });

  test('fs_patch applies multi-block patches atomically and rejects no-match, ambiguous, overlap, and CAS conflicts', async () => {
    const h = await createToolHarness();
    try {
      const initial = 'const a = 1;\nconst b = 2;\nconst dup = 0;\nconst dup = 0;\n';
      const w = await h.callTool('fs_write', {
        path: 'src/patch.ts',
        mode: 'CREATE_ONLY',
        content: initial,
        expected_sha256: null,
        expected_generation: 0,
      });
      const sha = w.data!['new_sha256'] as string;

      // PATCH_NO_MATCH
      const noMatch = await h.callTool('fs_patch', {
        path: 'src/patch.ts',
        expected_sha256: sha,
        expected_generation: 1,
        patches: [{ search_block: 'nonexistent', replace_block: 'x' }],
      });
      assert.equal(noMatch.ok, false);
      assert.equal(noMatch.code, 'PATCH_NO_MATCH');

      // PATCH_AMBIGUOUS
      const ambig = await h.callTool('fs_patch', {
        path: 'src/patch.ts',
        expected_sha256: sha,
        expected_generation: 1,
        patches: [{ search_block: 'const dup = 0;', replace_block: 'const dup = 9;' }],
      });
      assert.equal(ambig.ok, false);
      assert.equal(ambig.code, 'PATCH_AMBIGUOUS');

      // PATCH_OVERLAP
      const overlap = await h.callTool('fs_patch', {
        path: 'src/patch.ts',
        expected_sha256: sha,
        expected_generation: 1,
        patches: [
          { search_block: 'const a = 1;\nconst b = 2;', replace_block: 'A' },
          { search_block: 'const b = 2;\nconst dup = 0;', replace_block: 'B' },
        ],
      });
      assert.equal(overlap.ok, false);
      assert.equal(overlap.code, 'PATCH_OVERLAP');
      assert.equal(readFileSync(join(h.srcDir, 'patch.ts'), 'utf8'), initial);

      // Valid multi-block patch
      const patched = await h.callTool('fs_patch', {
        path: 'src/patch.ts',
        expected_sha256: sha,
        expected_generation: 1,
        patches: [
          { search_block: 'const a = 1;', replace_block: 'const a = 10;' },
          { search_block: 'const b = 2;', replace_block: 'const b = 20;' },
        ],
      });
      assert.equal(patched.ok, true);
      assert.equal(patched.data!['new_generation'], 2);
      assert.equal(readFileSync(join(h.srcDir, 'patch.ts'), 'utf8'), 'const a = 10;\nconst b = 20;\nconst dup = 0;\nconst dup = 0;\n');
    } finally {
      await h.close();
    }
  });

  test('bash_exec enforces runner_profiles allowlist, strips secret env vars, and redacts knownSecrets from summaries & artifacts', async () => {
    const secretVal = 'super_secret_token_998877';
    const prevStepfun = process.env['STEPFUN_API_KEY'];
    process.env['STEPFUN_API_KEY'] = 'stepfun_env_secret_12345';
    const h = await createToolHarness({ knownSecrets: [secretVal] });
    try {
      // Unknown profile -> POLICY_DENIED
      const unknownProf = await h.callTool('bash_exec', {
        runner_profile: 'nonexistent',
        argv: ['--version'],
        cwd: 'src/',
        timeout_ms: 5000,
      });
      assert.equal(unknownProf.ok, false);
      assert.equal(unknownProf.code, 'POLICY_DENIED');

      // Disallowed script when allow_script=false -> POLICY_DENIED
      const noScript = await h.callTool('bash_exec', {
        runner_profile: 'bun_ro',
        script: 'console.log(1)',
        cwd: 'src/',
        timeout_ms: 5000,
      });
      assert.equal(noScript.ok, false);
      assert.equal(noScript.code, 'POLICY_DENIED');

      // Disallowed subcommand -> POLICY_DENIED
      const badSub = await h.callTool('bash_exec', {
        runner_profile: 'bun_ro',
        argv: ['install'],
        cwd: 'src/',
        timeout_ms: 5000,
      });
      assert.equal(badSub.ok, false);
      assert.equal(badSub.code, 'POLICY_DENIED');

      // Allowed script checks stripped STEPFUN_API_KEY env AND redacts knownSecrets in stdout/stderr/artifact
      const runRes = await h.callTool('bash_exec', {
        runner_profile: 'bun_script',
        argv: ['-e', `console.log("ENV=" + (process.env.STEPFUN_API_KEY ?? "MISSING") + " SEC=${secretVal}"); console.error("ERR=${secretVal}");`],
        cwd: 'src/',
        timeout_ms: 5000,
      });
      assert.equal(runRes.ok, true);
      const stdoutSummary = runRes.data!['stdout_summary'] as string;
      const stderrSummary = runRes.data!['stderr_summary'] as string;
      assert.ok(stdoutSummary.includes('ENV=MISSING'));
      assert.ok(stdoutSummary.includes('[REDACTED]'));
      assert.equal(stdoutSummary.includes(secretVal), false);
      assert.ok(stderrSummary.includes('[REDACTED]'));
      assert.equal(stderrSummary.includes(secretVal), false);

      // Stored artifact also has redacted output
      const logArtIds = runRes.data!['log_artifact_ids'] as string[];
      assert.equal(logArtIds.length, 1);
      const art = h.controlDb.readArtifactText(logArtIds[0]!);
      assert.equal(art.text.includes(secretVal), false);
      assert.ok(art.text.includes('[REDACTED]'));
    } finally {
      if (prevStepfun === undefined) delete process.env['STEPFUN_API_KEY'];
      else process.env['STEPFUN_API_KEY'] = prevStepfun;
      await h.close();
    }
  });

  test('state_record stores sealed artifact and writes checkpoint state.md', async () => {
    const h = await createToolHarness();
    try {
      const sr = await h.callTool('state_record', {
        did: 'implemented module',
        result: 'tests green',
        next: 'deliver mail',
        uncertainties: '',
      });
      assert.equal(sr.ok, true);
      const artId = sr.data!['artifact_id'] as string;
      const art = h.controlDb.readArtifactText(artId);
      assert.equal(art.row.kind, 'state_record');
      assert.ok(art.text.includes('implemented module'));

      const stateMdPath = join(h.dir, '.agent', 'mailbox', 'turns', 'exec-step', h.manifest.attempt_id, 'state.md');
      assert.equal(existsSync(stateMdPath), true);
      assert.ok(readFileSync(stateMdPath, 'utf8').includes('tests green'));
    } finally {
      await h.close();
    }
  });

  test('mail_send handles non-terminal progress, rejects invalid terminal schema recoverably, and atomically commits valid terminal delivery', async () => {
    const h = await createToolHarness({
      role: 'planner',
      phase: 'PLAN',
      requireRoleSchemaValidation: true,
      seedInboxMsgId: 'msg_in_1',
    });
    try {
      // 1. Non-terminal progress mail keeps attempt RUNNING
      const progress = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: 'msg_in_1',
        kind: 'PROGRESS',
        disposition: null,
        summary: 'working on plan',
        verification: 'none',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(progress.ok, true);
      assert.equal(progress.data!['terminal'], false);
      assert.equal(h.controlDb.getAttempt(h.manifest.attempt_id)!.status, 'RUNNING');

      // 2. Terminal mail missing required draft/report.md against planner.json -> retryable error, NOT finalized
      const invalidTerminal = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: 'msg_in_1',
        kind: 'DELIVERY',
        disposition: 'DELIVERED',
        summary: 'plan ready',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(invalidTerminal.ok, false);
      assert.equal(invalidTerminal.retryable, true);
      assert.equal(h.controlDb.getAttempt(h.manifest.attempt_id)!.status, 'RUNNING');

      // Write required draft deliverable report.md + state.md + external-facts.json
      writeFileSync(join(h.draftDir, 'report.md'), '# Plan Report\nAll tasks planned.\n', 'utf8');
      writeFileSync(join(h.draftDir, 'state.md'), '# State\nDone.\n', 'utf8');
      writeFileSync(join(h.draftDir, 'external-facts.json'), '[]', 'utf8');

      // 3. Unknown evidence_ids rejected
      const badEvidence = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: 'msg_in_1',
        kind: 'DELIVERY',
        disposition: 'DELIVERED',
        summary: 'plan ready',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: ['art_missing'],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(badEvidence.ok, false);

      // 4. Valid terminal mail_send -> atomic commit updates outbox, receipts, inbox ACK, attempt FINALIZED, task state_version
      const validTerminal = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: 'msg_in_1',
        kind: 'DELIVERY',
        disposition: 'DELIVERED',
        summary: 'plan ready',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(validTerminal.ok, true);
      assert.equal(validTerminal.data!['terminal'], true);

      const att = h.controlDb.getAttempt(h.manifest.attempt_id)!;
      assert.equal(att.status, 'FINALIZED');
      assert.equal(att.logical_disposition, 'DELIVERED');

      const inboxRow = h.controlDb.db.prepare('SELECT status, acked_at FROM inbox WHERE msg_id = ?').get('msg_in_1') as {
        status: string;
        acked_at: string | null;
      };
      assert.equal(inboxRow.status, 'ACKED');
      assert.ok(inboxRow.acked_at !== null);

      const rcpt = h.controlDb.db
        .prepare('SELECT disposition FROM receipts WHERE attempt_id = ?')
        .get(h.manifest.attempt_id) as { disposition: string } | undefined;
      assert.equal(rcpt?.disposition, 'DELIVERED');
      assert.equal(h.controlDb.getTask(h.manifest.task_id)!.state_version, 3);
    } finally {
      await h.close();
    }
  });
});
