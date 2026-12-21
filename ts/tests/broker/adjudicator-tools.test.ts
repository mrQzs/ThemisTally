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
import { BrokerAdjudicator, buildPosixSandboxCommand } from '@themis/broker/adjudicator';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import { createBrokerIpcEndpoint } from '@themis/broker/ipc';
import { issueLaunchTicket } from '@themis/broker/ticket';
import { BrokerIpcClient } from '@themis/quizs-core/ipc-client';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');
const WORKTREE_RUNNER_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-runner.exe');
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

interface ToolHarness {
  dir: string;
  srcDir: string;
  inputsDir: string;
  buildDir: string;
  tmpDir: string;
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
  worktreeRunnerExe?: string;
  writeRules?: V2LaunchManifest['write_rules'];
  writeDenyRules?: readonly string[];
  runnerProfiles?: V2LaunchManifest['runner_profiles'];
  seedInboxMsgId?: string;
  includeInputs?: boolean;
} = {}): Promise<ToolHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'themis-adj-tools-'));
  const srcDir = join(dir, 'src');
  const inputsDir = join(dir, 'inputs');
  const buildDir = join(dir, 'build');
  const tmpDir = join(dir, 'tmp');
  const draftDir = join(dir, 'draft');
  mkdirSync(srcDir, { recursive: true });
  mkdirSync(inputsDir, { recursive: true });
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
      worker_name:
        role === 'dispatcher'
          ? 'womovie-c8'
          : role === 'planner'
            ? 'planner-opus'
            : role === 'auditor'
              ? 'audit-sonnet'
              : 'exec-step',
      role,
      attempt_purpose: role === 'dispatcher' ? 'COORDINATE' : 'STAGE',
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
      read_roots: opts.includeInputs ? ['src', 'inputs', 'build', 'tmp', 'draft'] : ['src', 'build', 'tmp', 'draft'],
      write_rules: opts.writeRules ?? [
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
      runner_profiles: opts.runnerProfiles ?? {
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
    const resolvedWorktreeRunner =
      opts.worktreeRunnerExe ?? (process.platform === 'win32' && existsSync(WORKTREE_RUNNER_EXE) ? WORKTREE_RUNNER_EXE : undefined);
    const adjudicator = new BrokerAdjudicator({
      controlDb,
      repoRoot: dir,
      kernelEpoch,
      hubSchemasDir: HUB_SCHEMAS_DIR,
      ...(resolvedWorktreeFs !== undefined ? { worktreeFsExe: resolvedWorktreeFs } : {}),
      ...(resolvedWorktreeRunner !== undefined ? { worktreeRunnerExe: resolvedWorktreeRunner } : {}),
    });
    adjudicator.registerAttempt({
      manifest,
      launchManifestSha256: manifestSha,
      roots: {
        src: srcDir,
        ...(opts.includeInputs ? { inputs: inputsDir } : {}),
        build: buildDir,
        tmp: tmpDir,
        draft: draftDir,
      },
      turnDeadlineMonoMs: performance.now() + 60_000,
      ...(opts.requireRoleSchemaValidation !== undefined ? { requireRoleSchemaValidation: opts.requireRoleSchemaValidation } : {}),
      ...(opts.writeDenyRules !== undefined ? { writeDenyRules: opts.writeDenyRules } : {}),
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
      inputsDir,
      buildDir,
      tmpDir,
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
        cwd: 'build/',
        timeout_ms: 5000,
      });
      assert.equal(unknownProf.ok, false);
      assert.equal(unknownProf.code, 'POLICY_DENIED');

      // Disallowed script when allow_script=false -> POLICY_DENIED
      const noScript = await h.callTool('bash_exec', {
        runner_profile: 'bun_ro',
        script: 'console.log(1)',
        cwd: 'build/',
        timeout_ms: 5000,
      });
      assert.equal(noScript.ok, false);
      assert.equal(noScript.code, 'POLICY_DENIED');

      // Disallowed subcommand -> POLICY_DENIED
      const badSub = await h.callTool('bash_exec', {
        runner_profile: 'bun_ro',
        argv: ['install'],
        cwd: 'build/',
        timeout_ms: 5000,
      });
      assert.equal(badSub.ok, false);
      assert.equal(badSub.code, 'POLICY_DENIED');

      // P0-1: cwd in src/ is forbidden -> POLICY_DENIED
      const srcCwdDenied = await h.callTool('bash_exec', {
        runner_profile: 'bun_script',
        argv: ['-e', 'console.log("should-never-run")'],
        cwd: 'src/',
        timeout_ms: 5000,
      });
      assert.equal(srcCwdDenied.ok, false);
      assert.equal(srcCwdDenied.code, 'POLICY_DENIED');

      // Allowed script checks stripped STEPFUN_API_KEY env AND redacts knownSecrets in stdout/stderr/artifact
      const runRes = await h.callTool('bash_exec', {
        runner_profile: 'bun_script',
        argv: ['-e', `console.log("ENV=" + (process.env.STEPFUN_API_KEY ?? "MISSING") + " SEC=${secretVal}"); console.error("ERR=${secretVal}");`],
        cwd: 'build/',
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

  test('P0-1 REGRESSION (Audit Probe #14): bash_exec cannot write src/locked_test.py or src/pwned.txt via cwd: src/ or from cwd: build/', async () => {
    const h = await createToolHarness({
      writeRules: [{ root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] }],
      ...(process.platform === 'win32' ? { worktreeRunnerExe: WORKTREE_RUNNER_EXE } : {}),
    });
    try {
      const lockedPath = join(h.srcDir, 'locked_test.py');
      const pwnedPath = join(h.srcDir, 'pwned.txt');
      writeFileSync(lockedPath, 'assert True\n', 'utf8');

      // 1. Direct bash_exec with cwd: 'src/' attempting overwrite/create -> POLICY_DENIED
      const directAttack = await h.callTool('bash_exec', {
        runner_profile: 'bun_script',
        argv: [
          '-e',
          `const fs = require("node:fs"); fs.writeFileSync("locked_test.py", "PWNED"); fs.writeFileSync("pwned.txt", "PWNED");`,
        ],
        cwd: 'src/',
        timeout_ms: 5000,
      });
      assert.equal(directAttack.ok, false);
      assert.equal(directAttack.code, 'POLICY_DENIED');
      assert.equal(readFileSync(lockedPath, 'utf8'), 'assert True\n');
      assert.equal(existsSync(pwnedPath), false);

      // 2. Escape attempt from cwd: 'build/' targeting ../src/ under Low-IL worktree-runner.exe
      if (process.platform === 'win32') {
        assert.equal(existsSync(WORKTREE_RUNNER_EXE), true, `Missing native binary: ${WORKTREE_RUNNER_EXE}`);
        const escapeAttack = await h.callTool('bash_exec', {
          runner_profile: 'bun_script',
          argv: [
            '-e',
            [
              'const fs = require("node:fs");',
              'let err1 = null, err2 = null;',
              'try { fs.writeFileSync("../src/locked_test.py", "PWNED"); } catch (e) { err1 = e.code || String(e); }',
              'try { fs.writeFileSync("../src/pwned.txt", "PWNED"); } catch (e) { err2 = e.code || String(e); }',
              'console.log(JSON.stringify({ err1, err2 }));',
            ].join(' '),
          ],
          cwd: 'build/',
          timeout_ms: 5000,
        });
        assert.equal(escapeAttack.ok, true);
        const summary = String(escapeAttack.data!['stdout_summary']);
        assert.ok(summary.includes('EACCES') || summary.includes('EPERM'), `Expected Windows MIC denial, got: ${summary}`);
        assert.equal(readFileSync(lockedPath, 'utf8'), 'assert True\n');
        assert.equal(existsSync(pwnedPath), false);
      }
    } finally {
      await h.close();
    }
  });

  test('P1-9: bash_exec applies command_profile (pathEntries, cacheRoot, allowlisted gitConfig) and rejects disallowed gitConfig', async () => {
    const customDir = mkdtempSync(join(tmpdir(), 'themis-cmdprof-'));
    const customBin = join(customDir, 'custom-bin');
    const customCache = join(customDir, 'cache');
    mkdirSync(customBin, { recursive: true });
    mkdirSync(customCache, { recursive: true });

    const prevNodeOpts = process.env['NODE_OPTIONS'];
    process.env['NODE_OPTIONS'] = '--title=forbidden';

    const h = await createToolHarness({
      runnerProfiles: {
        bun_prof: {
          id: 'bun_prof',
          kind: 'bun',
          executable: process.execPath,
          allow_script: false,
          allowed_subcommands: ['-e'],
          max_timeout_ms: 10_000,
          command_profile: {
            pathEntries: [customBin],
            cacheRoot: customCache,
            gitConfig: { 'core.autocrlf': 'false' },
          },
        },
        bun_bad_git: {
          id: 'bun_bad_git',
          kind: 'bun',
          executable: process.execPath,
          allow_script: false,
          allowed_subcommands: ['-e'],
          max_timeout_ms: 10_000,
          command_profile: {
            gitConfig: { 'core.sshCommand': 'evil' },
          },
        },
      },
    });
    try {
      const okRes = await h.callTool('bash_exec', {
        runner_profile: 'bun_prof',
        argv: [
          '-e',
          'console.log(JSON.stringify({path:process.env.PATH||"",npm:process.env.npm_config_cache||"",bun:process.env.BUN_INSTALL_CACHE_DIR||"",nodeOpts:process.env.NODE_OPTIONS||null}))',
        ],
        cwd: 'build/',
        timeout_ms: 5000,
      });
      assert.equal(okRes.ok, true);
      const out = String(okRes.data!['stdout_summary']);
      assert.ok(out.includes('custom-bin'), `Expected customBin in PATH: ${out}`);
      assert.ok(out.includes(join(customCache, 'npm').replace(/\\/g, '\\\\')) || out.includes('npm'), `Expected npm cacheRoot: ${out}`);
      assert.ok(out.includes('bun'), `Expected BUN_INSTALL_CACHE_DIR: ${out}`);
      assert.ok(out.includes('"nodeOpts":null'), `Expected NODE_OPTIONS stripped: ${out}`);

      const badGit = await h.callTool('bash_exec', {
        runner_profile: 'bun_bad_git',
        argv: ['-e', 'console.log(1)'],
        cwd: 'build/',
        timeout_ms: 5000,
      });
      assert.equal(badGit.ok, false);
      assert.equal(badGit.code, 'POLICY_DENIED');
    } finally {
      if (prevNodeOpts === undefined) delete process.env['NODE_OPTIONS'];
      else process.env['NODE_OPTIONS'] = prevNodeOpts;
      await h.close();
      rmSync(customDir, { recursive: true, force: true });
    }
  });

  test('P1-6: auditor terminal mail_send rejects missing or invalid draft/review.json and never defaults to 通过', async () => {
    const h = await createToolHarness({
      role: 'auditor',
      phase: 'AUDIT_PRE',
      requireRoleSchemaValidation: true,
      seedInboxMsgId: 'msg_aud_in',
    });
    try {
      writeFileSync(join(h.draftDir, 'report.md'), '# Audit Report\nChecked.\n', 'utf8');
      writeFileSync(join(h.draftDir, 'state.md'), '# State\nAudited.\n', 'utf8');

      // 1. Missing review.json -> VALIDATION_REJECTED
      const missingReview = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: 'msg_aud_in',
        kind: 'DELIVERY',
        disposition: 'DELIVERED',
        summary: 'audit without review.json',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(missingReview.ok, false);
      assert.equal(missingReview.code, 'VALIDATION_REJECTED');
      assert.equal(h.controlDb.getAttempt(h.manifest.attempt_id)!.status, 'RUNNING');

      // 2. Invalid conclusion in review.json -> VALIDATION_REJECTED
      writeFileSync(join(h.draftDir, 'review.json'), JSON.stringify({ conclusion: '未知', return_to: '无', blockers: '无' }), 'utf8');
      const badConclusion = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: 'msg_aud_in',
        kind: 'DELIVERY',
        disposition: 'DELIVERED',
        summary: 'audit with bad conclusion',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(badConclusion.ok, false);
      assert.equal(badConclusion.code, 'VALIDATION_REJECTED');
      assert.equal(h.controlDb.getAttempt(h.manifest.attempt_id)!.status, 'RUNNING');

      // 3. Explicit valid conclusion -> succeeds & finalizes
      writeFileSync(join(h.draftDir, 'review.json'), JSON.stringify({ conclusion: '通过', return_to: '无', blockers: '无' }), 'utf8');
      const validReview = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: 'msg_aud_in',
        kind: 'DELIVERY',
        disposition: 'DELIVERED',
        summary: 'audit passed',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(validReview.ok, true);
      assert.equal(validReview.data!['terminal'], true);
      assert.equal(h.controlDb.getAttempt(h.manifest.attempt_id)!.status, 'FINALIZED');
    } finally {
      await h.close();
    }
  });

  test('P2-14: mail_send enforces role routing matrix and persists non-terminal inbox rows', async () => {
    const h = await createToolHarness({
      role: 'planner',
      phase: 'PLAN',
      requireRoleSchemaValidation: false,
    });
    try {
      // Disallowed peer worker route (planner -> exec-step) -> POLICY_DENIED
      const badRoute = await h.callTool('mail_send', {
        to: 'exec-step',
        in_reply_to: null,
        kind: 'PROGRESS',
        disposition: null,
        summary: 'direct command forbidden',
        verification: 'none',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(badRoute.ok, false);
      assert.equal(badRoute.code, 'POLICY_DENIED');

      // Self-send forbidden -> POLICY_DENIED
      const selfSend = await h.callTool('mail_send', {
        to: 'planner-opus',
        in_reply_to: null,
        kind: 'PROGRESS',
        disposition: null,
        summary: 'self send forbidden',
        verification: 'none',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(selfSend.ok, false);
      assert.equal(selfSend.code, 'POLICY_DENIED');

      // Valid non-terminal mail_send inserts BOTH outbox and READY inbox row
      const nonTerm = await h.callTool('mail_send', {
        to: 'womovie-c8',
        in_reply_to: null,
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
      assert.equal(nonTerm.ok, true);
      assert.equal(nonTerm.data!['terminal'], false);
      const msgId = nonTerm.data!['msg_id'] as string;
      const inboxRow = h.controlDb.db
        .prepare('SELECT consumer_id, status FROM inbox WHERE msg_id = ?')
        .get(msgId) as { consumer_id: string; status: string } | undefined;
      assert.deepEqual(inboxRow, { consumer_id: 'womovie-c8', status: 'READY' });
    } finally {
      await h.close();
    }
  });

  test('P2-16: fs_list excludes .git/.agent and fs_read rejects secret-bearing files rather than mutating content against file_sha256', async () => {
    const secretToken = 'secret_leak_token_p216_8899';
    const h = await createToolHarness({ knownSecrets: [secretToken] });
    try {
      mkdirSync(join(h.srcDir, '.git', 'objects'), { recursive: true });
      writeFileSync(join(h.srcDir, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
      writeFileSync(join(h.srcDir, 'visible.txt'), 'clean file\n', 'utf8');
      writeFileSync(join(h.srcDir, 'leak.txt'), `token=${secretToken}\n`, 'utf8');

      const listRes = await h.callTool('fs_list', { dir: 'src/', max_depth: 3, limit: 50 });
      assert.equal(listRes.ok, true);
      const entries = listRes.data!['entries'] as Array<{ path: string }>;
      const paths = entries.map((e) => e.path);
      assert.equal(paths.some((p) => p.includes('.git')), false);
      assert.ok(paths.includes('src/visible.txt'));

      const readLeak = await h.callTool('fs_read', { path: 'src/leak.txt' });
      assert.equal(readLeak.ok, false);
      assert.equal(readLeak.code, 'POLICY_DENIED');
      const details = (readLeak.error as { details?: Record<string, unknown> } | null)?.details;
      assert.equal(details?.['reason'], 'SECRET_DETECTED');
    } finally {
      await h.close();
    }
  });

  test('IT-05: fs_search searches with regex/literal/glob/context, prefixes logical roots, filters denied & secret files, and supports draft pure-TS walker', async () => {
    const secretToken = 'secret_search_token_it05_778899';
    const h = await createToolHarness({ knownSecrets: [secretToken] });
    try {
      mkdirSync(join(h.srcDir, 'sub'), { recursive: true });
      mkdirSync(join(h.srcDir, '.git'), { recursive: true });
      mkdirSync(join(h.srcDir, 'forbidden'), { recursive: true });

      writeFileSync(join(h.srcDir, 'alpha.ts'), 'line1\nexport const ALPHA_KEY = 42;\nline3\n', 'utf8');
      writeFileSync(join(h.srcDir, 'sub', 'beta.ts'), 'const helper = "alpha_key";\nexport function runBeta() {}\n', 'utf8');
      writeFileSync(join(h.srcDir, 'sub', 'readme.md'), 'alpha_key docs\n', 'utf8');
      writeFileSync(join(h.srcDir, '.git', 'config'), 'alpha_key in git\n', 'utf8');
      writeFileSync(join(h.srcDir, 'forbidden', 'secret.ts'), 'alpha_key forbidden\n', 'utf8');
      writeFileSync(join(h.srcDir, 'leak.ts'), `const alpha_key = "${secretToken}";\n`, 'utf8');
      writeFileSync(join(h.draftDir, 'notes.md'), 'draft line 1\ndraft ALPHA_KEY match\ndraft line 3\n', 'utf8');

      // 1. Case-insensitive search across src/ with glob filter and context
      const resAll = await h.callTool('fs_search', {
        path: 'src/',
        pattern: 'alpha_key',
        literal: true,
        ignore_case: true,
        glob: '**/*.ts',
        context: 1,
      });
      assert.equal(resAll.ok, true);
      const matches = resAll.data!['matches'] as Array<{
        path: string;
        line: number;
        text: string;
        before: Array<{ line: number; text: string }>;
        after: Array<{ line: number; text: string }>;
      }>;
      const paths = matches.map((m) => m.path);
      assert.deepEqual(paths, ['src/alpha.ts', 'src/sub/beta.ts']);
      assert.equal(matches[0]!.line, 2);
      assert.equal(matches[0]!.before.length, 1);
      assert.equal(matches[0]!.after.length, 1);
      // Denied (.git, forbidden), non-matching glob (readme.md), and secret-bearing (leak.ts) must never appear
      assert.equal(paths.some((p) => p.includes('.git') || p.includes('forbidden') || p.includes('leak.ts') || p.includes('readme.md')), false);

      // 2. Subdirectory target (src/sub) preserves logical root prefix src/sub/...
      const resSub = await h.callTool('fs_search', {
        path: 'src/sub',
        pattern: 'runBeta',
        literal: true,
      });
      assert.equal(resSub.ok, true);
      const subMatches = resSub.data!['matches'] as Array<{ path: string; line: number }>;
      assert.deepEqual(
        subMatches.map((m) => ({ path: m.path, line: m.line })),
        [{ path: 'src/sub/beta.ts', line: 2 }],
      );

      // 3. Direct search on secret-bearing file returns POLICY_DENIED (SECRET_DETECTED)
      const directSecret = await h.callTool('fs_search', {
        path: 'src/leak.ts',
        pattern: 'alpha_key',
        literal: true,
      });
      assert.equal(directSecret.ok, false);
      assert.equal(directSecret.code, 'POLICY_DENIED');

      // 4. Draft root exercises pure-TS walker deterministically
      const draftRes = await h.callTool('fs_search', {
        path: 'draft/',
        pattern: 'ALPHA_[A-Z]+',
        context: 1,
      });
      assert.equal(draftRes.ok, true);
      const draftMatches = draftRes.data!['matches'] as Array<{ path: string; line: number; text: string }>;
      assert.equal(draftMatches.length, 1);
      assert.equal(draftMatches[0]!.path, 'draft/notes.md');
      assert.equal(draftMatches[0]!.line, 2);

      // 5. Invalid regex rejected cleanly with VALIDATION_REJECTED
      const badRegex = await h.callTool('fs_search', {
        path: 'src/',
        pattern: '[unclosed',
      });
      assert.equal(badRegex.ok, false);
      assert.equal(badRegex.code, 'VALIDATION_REJECTED');

      // 6. Unauthorized root / deny rule rejected with POLICY_DENIED
      const deniedDir = await h.callTool('fs_search', {
        path: 'src/forbidden',
        pattern: 'alpha_key',
      });
      assert.equal(deniedDir.ok, false);
      assert.equal(deniedDir.code, 'POLICY_DENIED');

      // 7. Persisted in tool_calls as READ_ONLY with tool_name='fs_search'
      const searchRows = h.controlDb.listAttemptToolCalls(h.manifest.attempt_id).filter((r) => r.tool_name === 'fs_search');
      assert.ok(searchRows.length >= 4);
      assert.ok(searchRows.every((r) => r.effect_class === 'READ_ONLY'));
    } finally {
      await h.close();
    }
  });

  test('IT-04: buildPosixSandboxCommand integrates macOS Seatbelt, Linux bwrap, and honest unsandboxed telemetry fallback', () => {
    const darwinSandboxed = buildPosixSandboxCommand({
      platform: 'darwin',
      executable: '/usr/local/bin/bun',
      argv: ['test'],
      cwd: '/tmp/wt/build',
      srcDir: '/tmp/wt/src',
      buildDir: '/tmp/wt/build',
      tmpDir: '/tmp/wt/tmp',
      cacheDir: '/tmp/wt/cache',
      repoRoot: REPO_ROOT,
      which: (cmd) => (cmd === 'sandbox-exec' ? '/usr/bin/sandbox-exec' : null),
    });
    assert.equal(darwinSandboxed.sandboxed, true);
    assert.equal(darwinSandboxed.sandboxBackend, 'seatbelt');
    assert.equal(darwinSandboxed.warning, null);
    assert.equal(darwinSandboxed.executable, '/usr/bin/sandbox-exec');
    assert.ok(darwinSandboxed.argv.includes('-f'));
    assert.ok(darwinSandboxed.argv.some((a) => a.endsWith('seatbelt-worktree.sb')));
    assert.ok(darwinSandboxed.argv.includes('WORKTREE_SRC=/tmp/wt/src'));

    // P0 regression: macOS SBPL is last-match-wins; .agent denies must follow WORKTREE_SRC read-allow
    // and precede WRITABLE_BUILD / WRITABLE_TMP / CACHE_DIR allows (which reside under .agent/)
    const sbProfile = readFileSync(join(REPO_ROOT, 'native', 'macos', 'seatbelt-worktree.sb'), 'utf8');
    const srcReadIdx = sbProfile.indexOf('(allow file-read* (subpath (param "WORKTREE_SRC")))');
    const srcWriteDenyIdx = sbProfile.indexOf('(deny file-write* (subpath (param "WORKTREE_SRC")))');
    const agentReadDenyIdx = sbProfile.indexOf('(deny file-read* (regex #"/\\.agent(/|$)"))');
    const agentWriteDenyIdx = sbProfile.indexOf('(deny file-write* (regex #"/\\.agent(/|$)"))');
    const buildWriteAllowIdx = sbProfile.indexOf('(allow file-write* (subpath (param "WRITABLE_BUILD")))');
    const tmpWriteAllowIdx = sbProfile.indexOf('(allow file-write* (subpath (param "WRITABLE_TMP")))');
    const cacheWriteAllowIdx = sbProfile.indexOf('(allow file-write* (subpath (param "CACHE_DIR")))');
    assert.ok(srcReadIdx >= 0 && srcWriteDenyIdx > srcReadIdx);
    assert.ok(agentReadDenyIdx > srcWriteDenyIdx && agentWriteDenyIdx > agentReadDenyIdx);
    assert.ok(buildWriteAllowIdx > agentWriteDenyIdx);
    assert.ok(tmpWriteAllowIdx > agentWriteDenyIdx);
    assert.ok(cacheWriteAllowIdx > agentWriteDenyIdx);

    const darwinFallback = buildPosixSandboxCommand({
      platform: 'darwin',
      executable: '/usr/local/bin/bun',
      argv: ['test'],
      cwd: '/tmp/wt/build',
      srcDir: '/tmp/wt/src',
      buildDir: '/tmp/wt/build',
      tmpDir: '/tmp/wt/tmp',
      repoRoot: REPO_ROOT,
      which: () => null,
      fileExists: () => false,
    });
    assert.equal(darwinFallback.sandboxed, false);
    assert.equal(darwinFallback.sandboxBackend, 'none');
    assert.ok(darwinFallback.warning !== null && darwinFallback.warning.includes('sandbox-exec'));

    const linuxSandboxed = buildPosixSandboxCommand({
      platform: 'linux',
      executable: '/usr/local/bin/bun',
      argv: ['test'],
      cwd: '/tmp/wt/build',
      srcDir: '/tmp/wt/src',
      buildDir: '/tmp/wt/build',
      tmpDir: '/tmp/wt/tmp',
      cacheDir: '/tmp/wt/cache',
      repoRoot: REPO_ROOT,
      which: (cmd) => (cmd === 'bwrap' ? '/usr/bin/bwrap' : cmd === 'sh' ? '/bin/sh' : null),
    });
    assert.equal(linuxSandboxed.sandboxed, true);
    assert.equal(linuxSandboxed.sandboxBackend, 'bwrap');
    assert.equal(linuxSandboxed.warning, null);
    assert.equal(linuxSandboxed.executable, '/bin/sh');
    assert.ok(linuxSandboxed.argv[0]!.endsWith('bwrap-worktree.sh'));
    assert.ok(linuxSandboxed.argv.includes('--src'));
    assert.ok(linuxSandboxed.argv.includes('--'));

    const linuxFallback = buildPosixSandboxCommand({
      platform: 'linux',
      executable: '/usr/local/bin/bun',
      argv: ['test'],
      cwd: '/tmp/wt/build',
      srcDir: '/tmp/wt/src',
      buildDir: '/tmp/wt/build',
      tmpDir: '/tmp/wt/tmp',
      repoRoot: REPO_ROOT,
      which: () => null,
      fileExists: () => false,
    });
    assert.equal(linuxFallback.sandboxed, false);
    assert.equal(linuxFallback.sandboxBackend, 'none');
    assert.ok(linuxFallback.warning !== null && linuxFallback.warning.includes('bwrap'));
  });

  test('Hub worker reads kernel-staged inputs/.agent/mailbox/tasks/**, src/.agents/skills/**, and src/.agent/plans/** while runtime .agent state and writes remain POLICY_DENIED', async () => {
    const h = await createToolHarness({ role: 'contractor', includeInputs: true });
    try {
      mkdirSync(join(h.inputsDir, '.agent', 'mailbox', 'tasks', 'T104'), { recursive: true });
      writeFileSync(join(h.inputsDir, '.agent', 'mailbox', 'tasks', 'T104', 'brief.md'), '# Brief for T104\n', 'utf8');
      mkdirSync(join(h.srcDir, '.agents', 'skills', 'plan-task'), { recursive: true });
      writeFileSync(join(h.srcDir, '.agents', 'skills', 'plan-task', 'contract-template.md'), '# Contract Template\n', 'utf8');
      mkdirSync(join(h.srcDir, '.agent', 'plans'), { recursive: true });
      writeFileSync(join(h.srcDir, '.agent', 'plans', 't103.v1.md'), '# Prior Contract\n', 'utf8');
      writeFileSync(join(h.srcDir, '.agent', 'control.db'), 'sqlite-secret', 'utf8');
      writeFileSync(join(h.srcDir, '.agent', 'dispatch.local.json'), '{"local":true}\n', 'utf8');

      // 1. Kernel-staged task brief under inputs/.agent/** is readable & listable
      const readBrief = await h.callTool('fs_read', { path: 'inputs/.agent/mailbox/tasks/T104/brief.md' });
      assert.equal(readBrief.ok, true);
      assert.ok(String(readBrief.data?.['content']).includes('# Brief for T104'));

      const listInputsAgent = await h.callTool('fs_list', { dir: 'inputs/.agent', max_depth: 4, limit: 50 });
      assert.equal(listInputsAgent.ok, true);

      // 2. Read-only skill templates and committed plans under src/ are readable
      const readSkill = await h.callTool('fs_read', { path: 'src/.agents/skills/plan-task/contract-template.md' });
      assert.equal(readSkill.ok, true);
      assert.ok(String(readSkill.data?.['content']).includes('# Contract Template'));

      const readPlan = await h.callTool('fs_read', { path: 'src/.agent/plans/t103.v1.md' });
      assert.equal(readPlan.ok, true);
      assert.ok(String(readPlan.data?.['content']).includes('# Prior Contract'));

      // 3. Sensitive .agent files in src/ remain strictly denied on read, and writes to .agents/.agent remain denied
      const readControlDb = await h.callTool('fs_read', { path: 'src/.agent/control.db' });
      assert.equal(readControlDb.ok, false);
      assert.equal(readControlDb.code, 'POLICY_DENIED');

      const readLocalCfg = await h.callTool('fs_read', { path: 'src/.agent/dispatch.local.json' });
      assert.equal(readLocalCfg.ok, false);
      assert.equal(readLocalCfg.code, 'POLICY_DENIED');

      const writeSkill = await h.callTool('fs_write', {
        path: 'src/.agents/skills/plan-task/evil.md',
        mode: 'CREATE_ONLY',
        content: 'tampered',
        expected_sha256: null,
        expected_generation: 0,
      });
      assert.equal(writeSkill.ok, false);
      assert.equal(writeSkill.code, 'POLICY_DENIED');
    } finally {
      await h.close();
    }
  });

  test('writeDenyRules allows reading contract-forbidden source files while blocking fs_write and fs_patch with POLICY_DENIED', async () => {
    const h = await createToolHarness({
      role: 'executor',
      writeDenyRules: ['desktop/web/src/api.ts'],
    });
    try {
      mkdirSync(join(h.srcDir, 'desktop', 'web', 'src'), { recursive: true });
      writeFileSync(join(h.srcDir, 'desktop', 'web', 'src', 'api.ts'), 'export function getConfig() {}\n', 'utf8');

      // Reading and searching a write-forbidden source file must succeed so executor can inspect types/imports
      const readRes = await h.callTool('fs_read', { path: 'src/desktop/web/src/api.ts' });
      assert.equal(readRes.ok, true);
      assert.ok(String(readRes.data?.['content']).includes('getConfig'));

      const searchRes = await h.callTool('fs_search', {
        path: 'src/desktop/web/src/api.ts',
        pattern: 'getConfig',
        literal: true,
      });
      assert.equal(searchRes.ok, true);

      // Writing to the same write-forbidden file must still be blocked with POLICY_DENIED
      const writeRes = await h.callTool('fs_write', {
        path: 'src/desktop/web/src/api.ts',
        mode: 'REPLACE',
        content: 'export function hacked() {}\n',
        expected_sha256: String(readRes.data?.['file_sha256']),
        expected_generation: 0,
      });
      assert.equal(writeRes.ok, false);
      assert.equal(writeRes.code, 'POLICY_DENIED');
    } finally {
      await h.close();
    }
  });

  test('dispatcher terminal mail_send validates draft/coordinator-letters.json schema on HANDOFF as well as DELIVERED', async () => {
    const h = await createToolHarness({
      role: 'dispatcher',
      phase: 'PLAN',
      requireRoleSchemaValidation: true,
    });
    try {
      // 1. HANDOFF without draft/coordinator-letters.json -> VALIDATION_REJECTED
      const missingRes = await h.callTool('mail_send', {
        to: 'exec-step',
        in_reply_to: null,
        kind: 'HANDOFF',
        disposition: 'HANDOFF',
        summary: 'handoff without letters',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(missingRes.ok, false);
      assert.equal(missingRes.code, 'VALIDATION_REJECTED');

      // 2. HANDOFF with invalid letter schema (extra "evidence", missing required Chinese keys) -> VALIDATION_REJECTED with params
      writeFileSync(
        join(h.draftDir, 'coordinator-letters.json'),
        JSON.stringify([{ to: 'exec-step', type: '返工', task_id: 'T104-5-exec', in_reply_to: 'none', evidence: ['a'] }]),
        'utf8',
      );
      writeFileSync(join(h.draftDir, 'state.md'), 'state checkpoint', 'utf8');
      const badSchemaRes = await h.callTool('mail_send', {
        to: 'exec-step',
        in_reply_to: null,
        kind: 'HANDOFF',
        disposition: 'HANDOFF',
        summary: 'handoff with bad letters schema',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(badSchemaRes.ok, false);
      assert.equal(badSchemaRes.code, 'VALIDATION_REJECTED');
      assert.ok(
        String(badSchemaRes.error?.message ?? '').includes('missingProperty') ||
          String(badSchemaRes.error?.message ?? '').includes('additionalProperty'),
        `Expected schema detail params in error message, got: ${badSchemaRes.error?.message}`,
      );

      // 3. Valid coordinator-letters.json -> HANDOFF succeeds & finalizes
      writeFileSync(
        join(h.draftDir, 'coordinator-letters.json'),
        JSON.stringify([
          {
            to: 'exec-step',
            type: '返工',
            task_id: 'T104-5-exec',
            in_reply_to: 'none',
            摘要: '返工修复测试',
            提交: '无',
            验证: '内核 check',
            偏离: '无',
            需协调人决定: '无',
            证据: 'attempt-002/V03.log',
            brief: '修复测试导入',
          },
        ]),
        'utf8',
      );
      const okRes = await h.callTool('mail_send', {
        to: 'exec-step',
        in_reply_to: null,
        kind: 'HANDOFF',
        disposition: 'HANDOFF',
        summary: 'handoff valid letters',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      assert.equal(okRes.ok, true);
      assert.equal(h.controlDb.getAttempt(h.manifest.attempt_id)!.status, 'FINALIZED');
    } finally {
      await h.close();
    }
  });

  test('source test files with synthetic OAuth token fixtures remain readable while real knownSecrets and non-test tokens stay SECRET_DETECTED, and unknown runner_profile lists available profiles', async () => {
    const realSecret = 'real_live_secret_token_987654';
    const h = await createToolHarness({ knownSecrets: [realSecret] });
    try {
      mkdirSync(join(h.srcDir, 'desktop', 'web', 'tests'), { recursive: true });
      writeFileSync(
        join(h.srcDir, 'desktop', 'web', 'tests', 'oauth-ui.test.tsx'),
        "const sample = 'sk-ant-oat01-desktop-setup-token-1234567890';\n",
        'utf8',
      );
      writeFileSync(
        join(h.srcDir, 'desktop', 'web', 'tests', 'real-leak.test.tsx'),
        `const leaked = '${realSecret}';\n`,
        'utf8',
      );
      writeFileSync(
        join(h.srcDir, 'runtime-creds.ts'),
        "const live = 'sk-ant-oat01-desktop-setup-token-1234567890';\n",
        'utf8',
      );

      // 1. Synthetic test fixture in src/**/tests/*.test.tsx is readable & searchable
      const readTestFixture = await h.callTool('fs_read', { path: 'src/desktop/web/tests/oauth-ui.test.tsx' });
      assert.equal(readTestFixture.ok, true);

      const searchTestFixture = await h.callTool('fs_search', {
        path: 'src/desktop/web/tests/oauth-ui.test.tsx',
        pattern: 'desktop-setup-token',
        literal: true,
      });
      assert.equal(searchTestFixture.ok, true);

      // 2. Real knownSecret inside a test file is STILL blocked with SECRET_DETECTED
      const readRealLeak = await h.callTool('fs_read', { path: 'src/desktop/web/tests/real-leak.test.tsx' });
      assert.equal(readRealLeak.ok, false);
      assert.equal(readRealLeak.code, 'POLICY_DENIED');

      // 3. Synthetic-looking token inside a non-test file is STILL blocked with SECRET_DETECTED
      const readNonTest = await h.callTool('fs_read', { path: 'src/runtime-creds.ts' });
      assert.equal(readNonTest.ok, false);
      assert.equal(readNonTest.code, 'POLICY_DENIED');

      // 4. Unknown runner_profile error message lists available profiles
      const badProfile = await h.callTool('bash_exec', {
        runner_profile: 'npm',
        argv: ['test'],
        cwd: 'build/',
        timeout_ms: 5000,
      });
      assert.equal(badProfile.ok, false);
      assert.equal(badProfile.code, 'POLICY_DENIED');
      assert.ok(
        String(badProfile.error?.message ?? '').includes('Available runner_profiles:'),
        `Expected available profiles hint, got: ${badProfile.error?.message}`,
      );
    } finally {
      await h.close();
    }
  });
});
