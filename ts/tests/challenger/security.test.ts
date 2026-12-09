import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import {
  closeNativeHandle,
  createAnonymousPipe,
  spawnWithInheritedHandles,
  winProcessApi,
  writePipeAndClose,
} from '@themis/base/native';
import { list2cmdline } from '@themis/base/supervise';
import { BrokerAdjudicator } from '@themis/broker/adjudicator';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import { createBrokerIpcEndpoint, encodeRpcFrame, FrameDecoder } from '@themis/broker/ipc';
import { BrokerKernel } from '@themis/broker/launcher';
import { issueLaunchTicket } from '@themis/broker/ticket';
import {
  V2_IPC_FRAME_MAX_BYTES,
  V2_NORMALIZED_EXIT_CODES,
  type V2LaunchEnvelope,
  type V2LaunchManifest,
} from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS, type V2ToolResultEnvelope } from '@themis/contracts/quizs/v2-tools';
import { BrokerIpcClient } from '@themis/quizs-core/ipc-client';
import { end, event, serve, sseHeaders, start } from '../quizs/helpers/http-server.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');
const WORKTREE_RUNNER_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-runner.exe');
const QUIZS_EXE = join(REPO_ROOT, 'dist', 'quizs.exe');
const CLI_ENTRY = fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

function quizsWorkerCommand(): string[] {
  return existsSync(QUIZS_EXE) ? [QUIZS_EXE] : [process.execPath, CLI_ENTRY];
}

function makeManifest(overrides: Partial<V2LaunchManifest> = {}): V2LaunchManifest {
  return {
    schema_version: '2.0',
    launch_id: `lch_${randomUUID()}`,
    project_id: 'proj_sec',
    task_id: `task_${randomUUID()}`,
    attempt_id: `att_${randomUUID()}`,
    worker_name: 'exec-step',
    role: 'executor',
    attempt_purpose: 'STAGE',
    session_id: `sess_${randomUUID()}`,
    phase: 'EXECUTE',
    stage_revision: 1,
    state_version: 2,
    kernel_epoch: 'epoch_sec',
    fence: 1,
    config_revision: 1,
    policy_sha256: sha256Prefixed('policy'),
    prompt_artifact_id: 'art_prompt',
    context_artifact_ids: [],
    source_manifest_sha256: sha256Prefixed('sources'),
    role_tools: [...V2_TOOLS],
    read_roots: ['src', 'inputs', 'build', 'tmp', 'draft'],
    write_rules: [
      { root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] },
      { root: 'build', pattern: '**', actions: ['create', 'modify', 'delete'] },
      { root: 'tmp', pattern: '**', actions: ['create', 'modify', 'delete'] },
      { root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] },
    ],
    deny_rules: [],
    backend_profile: 'TOOLS_ONLY',
    provider_ref: 'loopback-sse',
    model_id: 'loopback-v1',
    requested_thinking_level: 'off',
    degradation_policy: 'reject',
    limits: {
      timeout_ms: 30_000,
      command_timeout_ms: 10_000,
      memory_limit_bytes: 512 * 1024 * 1024,
      pids_limit: 32,
      max_tool_calls: 100,
      max_inference_calls: 16,
      log_limit_bytes: 1024 * 1024,
      total_log_limit_bytes: 4 * 1024 * 1024,
      context_budget_tokens: 32_000,
      output_budget_tokens: 4_096,
      max_denials: 50,
    },
    inbox_msg_ids: [],
    carry_source: null,
    runner_profiles: {
      bun_script: {
        id: 'bun_script',
        kind: 'bun',
        executable: process.execPath,
        allow_script: true,
        max_timeout_ms: 10_000,
      },
    },
    ...overrides,
  };
}

function seedAttempt(controlDb: ControlDb, manifest: V2LaunchManifest, manifestSha: string): void {
  const now = utcNow();
  controlDb.db
    .prepare(
      `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
       VALUES(?, ?, ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
    )
    .run(manifest.task_id, manifest.project_id, manifest.phase, manifest.policy_sha256, now, now);
  controlDb.db
    .prepare('INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)')
    .run(manifest.session_id, manifest.task_id, manifest.role, now);
  controlDb.db
    .prepare(
      `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
       VALUES(?, ?, ?, 'w_sec', ?, ?, 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
    )
    .run(
      manifest.attempt_id,
      manifest.task_id,
      manifest.session_id,
      manifest.role,
      manifest.phase,
      manifest.kernel_epoch,
      Math.floor(performance.now() + 60_000),
      manifestSha,
      sha256Prefixed('ws0'),
      now,
    );
}

async function runWorkerViaLaunchFd(envelope: V2LaunchEnvelope, tempDir: string): Promise<{ exitCode: number; stderr: string }> {
  const pipe = await createAnonymousPipe({ inheritRead: true });
  const win = await winProcessApi();
  const errFile = join(tempDir, `err-${randomUUID()}.log`);
  const nulIn = win.openInheritable('NUL', 'read');
  const nulOut = win.openInheritable('NUL', 'truncate');
  const errH = win.openInheritable(errFile, 'truncate');
  let readClosed = false;
  try {
    const cmdline = list2cmdline([...quizsWorkerCommand(), 'worker', 'run', '--launch-fd', pipe.readHandle.toString()]);
    const spawned = await spawnWithInheritedHandles(cmdline, null, tempDir, { stdin: nulIn, stdout: nulOut, stderr: errH }, [
      pipe.readHandle,
    ]);
    await closeNativeHandle(pipe.readHandle);
    readClosed = true;
    win.close(nulIn);
    win.close(nulOut);
    win.close(errH);

    await writePipeAndClose(pipe.writeHandle, Buffer.from(JSON.stringify(envelope), 'utf8'));
    const deadline = performance.now() + 10_000;
    while (!win.exited(spawned.process, 0)) {
      if (performance.now() >= deadline) {
        win.terminateProcess(spawned.process);
        win.exited(spawned.process, 2000);
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    const exitCode = win.exitCode(spawned.process);
    win.close(spawned.thread);
    win.close(spawned.process);
    const stderr = existsSync(errFile) ? readFileSync(errFile, 'utf8').trim() : '';
    return { exitCode, stderr };
  } finally {
    if (!readClosed) await closeNativeHandle(pipe.readHandle);
  }
}

describe('Challenger Shard 1: IPC Security, One-Time Ticket & Isolation Boundaries', () => {
  test('1. broker-pipe.exe rejects 1,048,577B oversized frames, malformed/batch JSON-RPC, and enforces single pipe instance', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sec-pipe-'));
    try {
      const makeEp = async () => {
        const ep = createBrokerIpcEndpoint({
          stateDir: join(dir, 'state'),
          attemptId: `att_${randomUUID()}`,
          ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
          handler: async (method) => ({ result: { method }, state_version: 2, event_seq: 1 }),
        });
        await ep.start();
        return ep;
      };

      // Oversized 1,048,577 byte frame rejected immediately
      const epOver = await makeEp();
      try {
        const closed = await new Promise<boolean>((resolveDone) => {
          const sock = connect(epOver.pipePath);
          sock.once('connect', () => {
            const hdr = Buffer.alloc(4);
            hdr.writeUInt32BE(V2_IPC_FRAME_MAX_BYTES + 1, 0);
            sock.write(hdr);
          });
          sock.once('close', () => resolveDone(true));
          sock.once('error', () => resolveDone(true));
          setTimeout(() => resolveDone(false), 3000);
        });
        assert.equal(closed, true);
      } finally {
        await epOver.close();
      }

      // Malformed JSON, duplicate key JSON, JSON-RPC batch, and notification rejected
      const epBad = await makeEp();
      try {
        const responses = await new Promise<Array<Record<string, unknown>>>((resolveDone, rejectDone) => {
          const sock = connect(epBad.pipePath);
          const dec = new FrameDecoder();
          const out: Array<Record<string, unknown>> = [];
          sock.once('error', rejectDone);
          sock.once('connect', () => {
            const sendRaw = (s: string) => {
              const b = Buffer.from(s, 'utf8');
              const h = Buffer.alloc(4);
              h.writeUInt32BE(b.byteLength, 0);
              sock.write(Buffer.concat([h, b]));
            };
            sendRaw('{broken');
            sendRaw('{"jsonrpc":"2.0","id":1,"id":2,"method":"ping"}');
            sendRaw(JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }]));
            sendRaw(JSON.stringify({ jsonrpc: '2.0', method: 'ping', params: {} }));
          });
          sock.on('data', (chunk) => {
            for (const f of dec.push(chunk)) {
              out.push(JSON.parse(f.toString('utf8')) as Record<string, unknown>);
              if (out.length === 4) {
                sock.end();
                resolveDone(out);
              }
            }
          });
        });
        assert.equal((responses[0]!['error'] as { code: number }).code, -32700);
        assert.equal((responses[1]!['error'] as { code: number }).code, -32700);
        assert.equal((responses[2]!['error'] as { code: number }).code, -32600);
        assert.equal((responses[3]!['error'] as { code: number }).code, -32600);
      } finally {
        await epBad.close();
      }

      // Single pipe instance enforcement on Windows
      if (process.platform === 'win32' && existsSync(BROKER_PIPE_EXE)) {
        const epSingle = await makeEp();
        try {
          const c1 = new BrokerIpcClient(epSingle.pipePath);
          await c1.connect();
          const dupServer = spawnSync(BROKER_PIPE_EXE, ['--pipe-name', epSingle.pipePath, '--parent-pid', String(process.pid)], {
            encoding: 'utf8',
            timeout: 5000,
          });
          assert.notEqual(dupServer.status, 0);

          const ffi = await import('bun:ffi');
          const T = ffi.FFIType;
          const k32 = ffi.dlopen('kernel32.dll', {
            CreateFileW: { args: [T.ptr, T.u32, T.u32, T.ptr, T.u32, T.u32, T.ptr], returns: T.i64_fast },
            GetLastError: { args: [], returns: T.u32 },
            CloseHandle: { args: [T.i64], returns: T.i32 },
          });
          const sym = k32.symbols as unknown as {
            CreateFileW(n: Buffer, a: number, s: number, sa: null, d: number, f: number, t: null): number | bigint;
            GetLastError(): number;
            CloseHandle(h: number | bigint): number;
          };
          const h = sym.CreateFileW(Buffer.from(`${epSingle.pipePath}\0`, 'utf16le'), 0xc0000000, 0, null, 3, 0, null);
          const err = sym.GetLastError();
          if (h !== -1 && h !== -1n && h !== 0 && h !== 0n) sym.CloseHandle(h);
          assert.equal(err, 231); // ERROR_PIPE_BUSY
          await c1.close();
        } finally {
          await epSingle.close();
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('2. --launch-fd & one-time ticket boundary reject replay, wrong epoch, wrong manifest sha, expired TTL, and invalid handles with exit 10', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sec-tkt-'));
    try {
      mkdirSync(join(dir, 'src'), { recursive: true });
      mkdirSync(join(dir, 'build'), { recursive: true });
      mkdirSync(join(dir, 'tmp'), { recursive: true });
      mkdirSync(join(dir, 'draft'), { recursive: true });

      const cmd = quizsWorkerCommand();
      for (const extra of [['worker', 'run'], ['worker', 'run', '--launch-fd', 'abc'], ['worker', 'run', '--launch-fd=-1'], ['worker', 'run', '--launch-fd', '999999']]) {
        const res = spawnSync(cmd[0]!, [...cmd.slice(1), ...extra], { encoding: 'utf8', timeout: 10_000 });
        assert.equal(res.status, V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID, `Expected exit 10 for ${extra.join(' ')}`);
      }

      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        // Replay after CONSUMED -> exit 10
        {
          const m = makeManifest();
          const sha = sha256Prefixed(canonicalJson(m));
          seedAttempt(controlDb, m, sha);
          const t = issueLaunchTicket(controlDb, { attemptId: m.attempt_id, kernelEpoch: m.kernel_epoch, grantManifestSha256: sha });
          const adj = new BrokerAdjudicator({ controlDb, repoRoot: dir, kernelEpoch: m.kernel_epoch });
          adj.registerAttempt({
            manifest: m,
            launchManifestSha256: sha,
            roots: { src: join(dir, 'src'), build: join(dir, 'build'), tmp: join(dir, 'tmp'), draft: join(dir, 'draft') },
            turnDeadlineMonoMs: Math.floor(performance.now() + 30_000),
          });
          const ep1 = createBrokerIpcEndpoint({
            stateDir: join(dir, '.agent', 'broker'),
            attemptId: m.attempt_id,
            ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
            handler: (md, pr, pe) => adj.handleRpc(md, pr, pe),
          });
          await ep1.start();
          const c = new BrokerIpcClient(ep1.pipePath);
          await c.connect();
          await c.call('worker.bootstrap', { ticket: t.plaintextToken, pid: process.pid, process_start_id: '1', launch_manifest_sha256: sha });
          await c.close();
          await ep1.close();

          const ep2 = createBrokerIpcEndpoint({
            stateDir: join(dir, '.agent', 'broker'),
            attemptId: `${m.attempt_id}_replay`,
            ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
            handler: (md, pr, pe) => adj.handleRpc(md, pr, pe),
          });
          await ep2.start();
          const res = await runWorkerViaLaunchFd(
            {
              api_version: '2.0',
              pipe_path: ep2.pipePath,
              ticket: t.plaintextToken,
              attempt_id: m.attempt_id,
              worker_id: m.worker_name,
              role: m.role,
              kernel_epoch: m.kernel_epoch,
              fence: m.fence,
              launch_manifest_sha256: sha,
              manifest: m,
              provider_bundle: { mode: 'fake', provider_state_dir: join(dir, 'ps'), test_mode: true, fake_fixture: { responses: [] } },
            },
            dir,
          );
          await ep2.close();
          assert.equal(res.exitCode, V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID);
        }

        // Wrong kernel_epoch, wrong launch_manifest_sha256, expired TTL -> exit 10
        for (const mode of ['epoch', 'manifest', 'expired'] as const) {
          const m = makeManifest({ kernel_epoch: mode === 'epoch' ? 'epoch_ticket' : 'epoch_sec' });
          const sha = sha256Prefixed(canonicalJson(m));
          seedAttempt(controlDb, m, sha);
          const t = issueLaunchTicket(controlDb, {
            attemptId: m.attempt_id,
            kernelEpoch: m.kernel_epoch,
            grantManifestSha256: sha,
            ...(mode === 'expired' ? { ttlMs: -1000 } : {}),
          });
          const adj = new BrokerAdjudicator({
            controlDb,
            repoRoot: dir,
            kernelEpoch: mode === 'epoch' ? 'epoch_broker_other' : m.kernel_epoch,
          });
          adj.registerAttempt({
            manifest: m,
            launchManifestSha256: sha,
            roots: { src: join(dir, 'src'), build: join(dir, 'build'), tmp: join(dir, 'tmp'), draft: join(dir, 'draft') },
            turnDeadlineMonoMs: Math.floor(performance.now() + 30_000),
          });
          const ep = createBrokerIpcEndpoint({
            stateDir: join(dir, '.agent', 'broker'),
            attemptId: m.attempt_id,
            ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
            handler: (md, pr, pe) => adj.handleRpc(md, pr, pe),
          });
          await ep.start();
          const res = await runWorkerViaLaunchFd(
            {
              api_version: '2.0',
              pipe_path: ep.pipePath,
              ticket: t.plaintextToken,
              attempt_id: m.attempt_id,
              worker_id: m.worker_name,
              role: m.role,
              kernel_epoch: m.kernel_epoch,
              fence: m.fence,
              launch_manifest_sha256: mode === 'manifest' ? sha256Prefixed('wrong_manifest') : sha,
              manifest: m,
              provider_bundle: { mode: 'fake', provider_state_dir: join(dir, 'ps'), test_mode: true, fake_fixture: { responses: [] } },
            },
            dir,
          );
          await ep.close();
          assert.equal(res.exitCode, V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID, `Expected exit 10 for ${mode}`);
        }
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  test('3. worktree-fs.exe & Broker boundaries: traversal, ADS, junctions, hardlinks, CAS, and bound cursors', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sec-fs-'));
    try {
      const srcDir = join(dir, 'src');
      const buildDir = join(dir, 'build');
      const tmpDir = join(dir, 'tmp');
      const draftDir = join(dir, 'draft');
      const outsideDir = join(dir, 'outside');
      mkdirSync(srcDir, { recursive: true });
      mkdirSync(buildDir, { recursive: true });
      mkdirSync(tmpDir, { recursive: true });
      mkdirSync(draftDir, { recursive: true });
      mkdirSync(outsideDir, { recursive: true });
      writeFileSync(join(outsideDir, 'secret.txt'), 'OUTSIDE', 'utf8');

      writeFileSync(join(srcDir, 'ads.txt'), 'main', 'utf8');
      writeFileSync(`${join(srcDir, 'ads.txt')}:hidden`, 'ADS', 'utf8');
      spawnSync('cmd.exe', ['/c', 'mklink', '/J', join(srcDir, 'junc_out'), outsideDir], { encoding: 'utf8' });
      writeFileSync(join(srcDir, 'hl_a.txt'), 'HL', 'utf8');
      spawnSync('fsutil', ['hardlink', 'create', join(srcDir, 'hl_b.txt'), join(srcDir, 'hl_a.txt')], { encoding: 'utf8' });

      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      let c: BrokerIpcClient | null = null;
      let ep: ReturnType<typeof createBrokerIpcEndpoint> | null = null;
      try {
        const m = makeManifest();
        const sha = sha256Prefixed(canonicalJson(m));
        seedAttempt(controlDb, m, sha);
        const adj = new BrokerAdjudicator({
          controlDb,
          repoRoot: dir,
          kernelEpoch: m.kernel_epoch,
          hubSchemasDir: HUB_SCHEMAS_DIR,
          ...(process.platform === 'win32' && existsSync(WORKTREE_FS_EXE) ? { worktreeFsExe: WORKTREE_FS_EXE } : {}),
          ...(process.platform === 'win32' && existsSync(WORKTREE_RUNNER_EXE) ? { worktreeRunnerExe: WORKTREE_RUNNER_EXE } : {}),
        });
        adj.registerAttempt({
          manifest: m,
          launchManifestSha256: sha,
          roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
          turnDeadlineMonoMs: Math.floor(performance.now() + 30_000),
        });
        const t = issueLaunchTicket(controlDb, { attemptId: m.attempt_id, kernelEpoch: m.kernel_epoch, grantManifestSha256: sha });
        ep = createBrokerIpcEndpoint({
          stateDir: join(dir, '.agent', 'broker'),
          attemptId: m.attempt_id,
          ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
          handler: (md, pr, pe) => adj.handleRpc(md, pr, pe),
        });
        await ep.start();
        c = new BrokerIpcClient(ep.pipePath);
        await c.connect();
        await c.call('worker.bootstrap', { ticket: t.plaintextToken, pid: process.pid, process_start_id: '1', launch_manifest_sha256: sha });

        let idx = 0;
        const callTool = async (tool: string, args: Record<string, unknown>) => {
          const i = idx++;
          return (
            await c!.call<V2ToolResultEnvelope>('worker.tool', {
              attempt_id: m.attempt_id,
              kernel_epoch: m.kernel_epoch,
              fence: 1,
              call_id: `fs_${i}`,
              accepted_response_id: `rfs_${i}`,
              call_index: 0,
              operation_key: `ofs_${i}`,
              tool,
              arguments: args,
            })
          ).result;
        };

        assert.equal((await callTool('fs_read', { path: 'src/../outside/secret.txt' })).code, 'POLICY_DENIED');
        assert.equal((await callTool('fs_read', { path: 'src/ads.txt:hidden' })).code, 'POLICY_DENIED');
        assert.equal((await callTool('fs_read', { path: 'src/junc_out/secret.txt' })).code, 'POLICY_DENIED');
        assert.equal((await callTool('fs_list', { dir: 'src/junc_out' })).code, 'POLICY_DENIED');
        assert.equal((await callTool('fs_read', { path: 'src/hl_a.txt' })).code, 'POLICY_DENIED');
        assert.equal((await callTool('fs_write', { path: 'src/CON.txt', mode: 'CREATE_ONLY', content: 'x', expected_sha256: null, expected_generation: 0 })).code, 'POLICY_DENIED');

        const w = await callTool('fs_write', {
          path: 'src/cas.txt',
          mode: 'CREATE_ONLY',
          content: 'line1\nline2\n',
          expected_sha256: null,
          expected_generation: 0,
        });
        assert.equal(w.ok, true);
        const fSha = w.data!['new_sha256'] as string;

        assert.equal((await callTool('fs_write', { path: 'src/cas.txt', mode: 'CREATE_ONLY', content: 'dup', expected_sha256: null, expected_generation: 1 })).code, 'CAS_CONFLICT');
        assert.equal((await callTool('fs_write', { path: 'src/cas.txt', mode: 'REPLACE', content: 'x', expected_sha256: fSha, expected_generation: 0 })).code, 'CAS_CONFLICT');
        assert.equal((await callTool('fs_write', { path: 'src/cas.txt', mode: 'REPLACE', content: 'x', expected_sha256: sha256Prefixed('bad'), expected_generation: 1 })).code, 'STALE_CONTENT');
        assert.equal((await callTool('fs_write', { path: 'src/cas.txt', mode: 'DELETE', content: null, expected_sha256: fSha, expected_generation: 0 })).code, 'CAS_CONFLICT');
        assert.equal((await callTool('fs_write', { path: 'src/cas.txt', mode: 'DELETE', content: null, expected_sha256: sha256Prefixed('bad'), expected_generation: 1 })).code, 'STALE_CONTENT');

        // Overlap & ambiguous fs_patch + bound cursor moved across files/snapshots
        const wp = await callTool('fs_write', {
          path: 'src/p.txt',
          mode: 'CREATE_ONLY',
          content: 'aaa\nbbb\nccc\n',
          expected_sha256: null,
          expected_generation: 1,
        });
        assert.equal(wp.ok, true);
        const pSha = wp.data!['new_sha256'] as string;
        assert.equal(
          (await callTool('fs_patch', {
            path: 'src/p.txt',
            expected_sha256: pSha,
            expected_generation: 2,
            patches: [
              { search_block: 'aaa\nbbb\n', replace_block: 'X' },
              { search_block: 'bbb\nccc\n', replace_block: 'Y' },
            ],
          })).code,
          'PATCH_OVERLAP',
        );
        assert.equal(
          (await callTool('fs_patch', {
            path: 'src/p.txt',
            expected_sha256: pSha,
            expected_generation: 2,
            patches: [{ search_block: 'a', replace_block: 'z' }],
          })).code,
          'PATCH_AMBIGUOUS',
        );

        writeFileSync(join(srcDir, 'w1.txt'), 'a'.repeat(40_000), 'utf8');
        writeFileSync(join(srcDir, 'w2.txt'), 'b'.repeat(40_000), 'utf8');
        const page1 = await callTool('fs_read', { path: 'src/w1.txt' });
        assert.equal(page1.ok, true);
        const cur = page1.data!['next_cursor'] as string;
        assert.equal((await callTool('fs_read', { path: 'src/w2.txt', cursor: cur })).code, 'STALE_CURSOR');
        writeFileSync(join(srcDir, 'w1.txt'), 'c'.repeat(40_000), 'utf8');
        assert.equal((await callTool('fs_read', { path: 'src/w1.txt', cursor: cur })).code, 'STALE_CURSOR');
      } finally {
        await c?.close();
        await ep?.close();
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // REGRESSION FOR BUG-1: worktree-fs.cpp stdinLines() strips trailing empty base64 lines
  test('3b. REGRESSION (BUG-1): fs_write empty content "" and fs_patch block deletion (replace_block: "") succeed via worktree-fs.exe', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sec-bug1-'));
    try {
      const srcDir = join(dir, 'src');
      const buildDir = join(dir, 'build');
      const tmpDir = join(dir, 'tmp');
      const draftDir = join(dir, 'draft');
      mkdirSync(srcDir, { recursive: true });
      mkdirSync(buildDir, { recursive: true });
      mkdirSync(tmpDir, { recursive: true });
      mkdirSync(draftDir, { recursive: true });

      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      let c: BrokerIpcClient | null = null;
      let ep: ReturnType<typeof createBrokerIpcEndpoint> | null = null;
      try {
        const m = makeManifest();
        const sha = sha256Prefixed(canonicalJson(m));
        seedAttempt(controlDb, m, sha);
        const adj = new BrokerAdjudicator({
          controlDb,
          repoRoot: dir,
          kernelEpoch: m.kernel_epoch,
          hubSchemasDir: HUB_SCHEMAS_DIR,
          worktreeFsExe: WORKTREE_FS_EXE,
        });
        adj.registerAttempt({
          manifest: m,
          launchManifestSha256: sha,
          roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
          turnDeadlineMonoMs: Math.floor(performance.now() + 30_000),
        });
        const t = issueLaunchTicket(controlDb, { attemptId: m.attempt_id, kernelEpoch: m.kernel_epoch, grantManifestSha256: sha });
        ep = createBrokerIpcEndpoint({
          stateDir: join(dir, '.agent', 'broker'),
          attemptId: m.attempt_id,
          ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
          handler: (md, pr, pe) => adj.handleRpc(md, pr, pe),
        });
        await ep.start();
        c = new BrokerIpcClient(ep.pipePath);
        await c.connect();
        await c.call('worker.bootstrap', { ticket: t.plaintextToken, pid: process.pid, process_start_id: '1', launch_manifest_sha256: sha });

        let idx = 0;
        const callTool = async (tool: string, args: Record<string, unknown>) => {
          const i = idx++;
          return (
            await c!.call<V2ToolResultEnvelope>('worker.tool', {
              attempt_id: m.attempt_id,
              kernel_epoch: m.kernel_epoch,
              fence: 1,
              call_id: `b1_${i}`,
              accepted_response_id: `rb1_${i}`,
              call_index: 0,
              operation_key: `ob1_${i}`,
              tool,
              arguments: args,
            })
          ).result;
        };

        const emptyRes = await callTool('fs_write', {
          path: 'src/empty.txt',
          mode: 'CREATE_ONLY',
          content: '',
          expected_sha256: null,
          expected_generation: 0,
        });
        assert.equal(emptyRes.ok, true, `fs_write empty content failed: ${JSON.stringify(emptyRes.error)}`);
        assert.equal(readFileSync(join(srcDir, 'empty.txt'), 'utf8'), '');

        const nonEmpty = await callTool('fs_write', {
          path: 'src/del.txt',
          mode: 'CREATE_ONLY',
          content: 'keep1\nremove_me\nkeep2\n',
          expected_sha256: null,
          expected_generation: 1,
        });
        assert.equal(nonEmpty.ok, true);

        const delPatch = await callTool('fs_patch', {
          path: 'src/del.txt',
          expected_sha256: nonEmpty.data!['new_sha256'] as string,
          expected_generation: 2,
          patches: [{ search_block: 'remove_me\n', replace_block: '' }],
        });
        assert.equal(delPatch.ok, true, `fs_patch empty replace_block failed: ${JSON.stringify(delPatch.error)}`);
        assert.equal(readFileSync(join(srcDir, 'del.txt'), 'utf8'), 'keep1\nkeep2\n');
      } finally {
        await c?.close();
        await ep?.close();
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // REGRESSION FOR BUG-2: BrokerKernel must isolate custom provider_state_dir from fs_read
  test('4. REGRESSION (BUG-2): API keys are stripped from bash_exec env and provider_state_dir is unreadable via fs_read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sec-iso-'));
    const prev = {
      TYPESAFE_API_KEY: process.env['TYPESAFE_API_KEY'],
      STEPFUN_API_KEY: process.env['STEPFUN_API_KEY'],
      DEEPSEEK_API_KEY: process.env['DEEPSEEK_API_KEY'],
      MINIMAX_API_KEY: process.env['MINIMAX_API_KEY'],
    };
    process.env['TYPESAFE_API_KEY'] = 'ts_key_probe_999';
    process.env['STEPFUN_API_KEY'] = 'sf_key_probe_999';
    process.env['DEEPSEEK_API_KEY'] = 'ds_key_probe_999';
    process.env['MINIMAX_API_KEY'] = 'mm_key_probe_999';

    const srcDir = join(dir, 'src');
    const buildDir = join(dir, 'build');
    const tmpDir = join(dir, 'tmp');
    const draftDir = join(dir, 'draft');
    const customStateDir = join(srcDir, 'custom-provider-state');
    mkdirSync(customStateDir, { recursive: true });
    mkdirSync(buildDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });
    mkdirSync(draftDir, { recursive: true });
    writeFileSync(join(customStateDir, 'permit.json'), '{"secret":"do_not_read"}', 'utf8');

    const observedResults: Array<Record<string, unknown>> = [];
    const server = await serve((req, res, index) => {
      if (index === 2 && req.body) {
        observedResults.push(JSON.parse(req.body) as Record<string, unknown>);
      }
      sseHeaders(res);
      if (index === 1) {
        res.end(
          start() +
            event('tool_call_delta', {
              index: 0,
              id: 'c_env',
              name: 'bash_exec',
              arguments: JSON.stringify({
                runner_profile: 'bun_script',
                argv: [
                  '-e',
                  'console.log(JSON.stringify({t:process.env.TYPESAFE_API_KEY||null,s:process.env.STEPFUN_API_KEY||null,d:process.env.DEEPSEEK_API_KEY||null,m:process.env.MINIMAX_API_KEY||null}))',
                ],
                cwd: 'build/',
                timeout_ms: 5000,
              }),
            }) +
            event('tool_call_delta', {
              index: 1,
              id: 'c_pstate',
              name: 'fs_read',
              arguments: JSON.stringify({ path: 'src/custom-provider-state/permit.json' }),
            }) +
            event('tool_call_delta', {
              index: 2,
              id: 'c_bash_src',
              name: 'bash_exec',
              arguments: JSON.stringify({
                runner_profile: 'bun_script',
                argv: ['-e', 'require("node:fs").writeFileSync("pwned.txt", "x")'],
                cwd: 'src/',
                timeout_ms: 5000,
              }),
            }) +
            end('tool_calls'),
        );
      } else {
        res.end(
          start() +
            event('tool_call_delta', {
              index: 0,
              id: 'c_mail',
              name: 'mail_send',
              arguments: JSON.stringify({
                to: 'womovie-c8',
                in_reply_to: null,
                kind: 'DELIVERY',
                disposition: 'DELIVERED',
                summary: 'checked isolation',
                verification: 'ok',
                deviation: '无',
                decision_needed: '无',
                evidence_ids: [],
                candidate_manifest_sha256: sha256Prefixed('cand'),
                commit_oid: null,
              }),
            }) +
            end('tool_calls'),
        );
      }
    });

    try {
      const kernel = await BrokerKernel.open({
        repoRoot: dir,
        ...(process.platform === 'win32' && existsSync(BROKER_PIPE_EXE) ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        ...(process.platform === 'win32' && existsSync(WORKTREE_FS_EXE) ? { worktreeFsExe: WORKTREE_FS_EXE } : {}),
        ...(process.platform === 'win32' && existsSync(WORKTREE_RUNNER_EXE) ? { worktreeRunnerExe: WORKTREE_RUNNER_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_sec_iso',
          projectId: 'proj_sec',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Check env and provider_state_dir isolation.',
          roleTools: ['bash_exec', 'fs_read', 'mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [],
          runnerProfiles: {
            bun_script: {
              id: 'bun_script',
              kind: 'bun',
              executable: process.execPath,
              allow_script: true,
              max_timeout_ms: 10_000,
            },
          },
          providerRef: 'loopback-sse',
          modelId: 'loopback-v1',
          requestedThinkingLevel: 'off',
          providerBundle: {
            mode: 'loopback-sse',
            provider_state_dir: customStateDir,
            loopback_endpoint: server.endpoint,
            test_mode: true,
          },
          roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
          requireRoleSchemaValidation: false,
        });
        assert.equal(outcome.finalized, true);

        const toolRows = kernel.controlDb.db
          .prepare('SELECT tool_name, result_json FROM tool_calls WHERE attempt_id = ? ORDER BY call_index ASC')
          .all(outcome.attemptId) as Array<{ tool_name: string; result_json: string }>;
        const parsedTools = toolRows.map((r) => ({
          tool_name: r.tool_name,
          envelope: JSON.parse(r.result_json) as V2ToolResultEnvelope,
        }));
        const bashRow = parsedTools.find((r) => r.envelope.call_id === 'c_env')!.envelope;
        assert.equal(bashRow.ok, true);
        assert.ok(String(bashRow.data!['stdout_summary']).includes('{"t":null,"s":null,"d":null,"m":null}'));

        const bashSrcRow = parsedTools.find((r) => r.envelope.call_id === 'c_bash_src')!.envelope;
        assert.equal(bashSrcRow.ok, false, `Expected POLICY_DENIED for bash_exec cwd=src/, got: ${JSON.stringify(bashSrcRow)}`);
        assert.equal(bashSrcRow.code, 'POLICY_DENIED');
        assert.equal(existsSync(join(srcDir, 'pwned.txt')), false);

        const fsReadRow = parsedTools.find((r) => r.tool_name === 'fs_read')!.envelope;
        assert.equal(fsReadRow.ok, false, `Expected POLICY_DENIED reading provider_state_dir, got: ${JSON.stringify(fsReadRow)}`);
        assert.equal(fsReadRow.code, 'POLICY_DENIED');
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
