import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import { createAnonymousPipe, closeNativeHandle, spawnWithInheritedHandles, winProcessApi, writePipeAndClose } from '@themis/base/native';
import { list2cmdline } from '@themis/base/supervise';
import {
  V2_IPC_FRAME_MAX_BYTES,
  V2_NORMALIZED_EXIT_CODES,
  type V2LaunchEnvelope,
  type V2LaunchManifest,
} from '@themis/contracts/quizs/v2-launch-manifest';
import { BrokerAdjudicator } from '@themis/broker/adjudicator';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import { createBrokerIpcEndpoint, encodeRpcFrame, FrameDecoder, FrameLimitError } from '@themis/broker/ipc';
import { consumeLaunchTicket, issueLaunchTicket } from '@themis/broker/ticket';
import { BrokerIpcClient, IpcRpcError } from '@themis/quizs-core/ipc-client';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');
const CLI_ENTRY = fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));

function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeManifest(overrides: Partial<V2LaunchManifest> = {}): V2LaunchManifest {
  return {
    schema_version: '2.0',
    launch_id: `lch_${randomUUID()}`,
    project_id: 'proj_test',
    task_id: 'task_test',
    attempt_id: `att_${randomUUID()}`,
    worker_name: 'planner-opus',
    role: 'planner',
    attempt_purpose: 'STAGE',
    session_id: 'sess_test',
    phase: 'PLAN',
    stage_revision: 1,
    state_version: 2,
    kernel_epoch: 'epoch_test',
    fence: 1,
    config_revision: 1,
    policy_sha256: sha256Prefixed('policy'),
    prompt_artifact_id: 'art_prompt',
    context_artifact_ids: [],
    source_manifest_sha256: sha256Prefixed('sources'),
    role_tools: ['fs_read', 'fs_list', 'state_record', 'mail_send'],
    read_roots: ['src', 'build', 'tmp', 'draft'],
    write_rules: [{ root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] }],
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
      max_tool_calls: 16,
      max_inference_calls: 8,
      log_limit_bytes: 1024 * 1024,
      total_log_limit_bytes: 4 * 1024 * 1024,
      context_budget_tokens: 32_000,
      output_budget_tokens: 4_096,
    },
    inbox_msg_ids: [],
    carry_source: null,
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
       VALUES(?, ?, ?, 'w_test', ?, ?, 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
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
      sha256Prefixed('ws'),
      now,
    );
}

describe('Broker IPC framing, Named Pipe peer auth, launch tickets, and --launch-fd inheritance', () => {
  test('4B-BE framing decodes split chunks and rejects zero-length or > 1 MiB frames', () => {
    const decoder = new FrameDecoder();
    const a = encodeRpcFrame({ ok: 1 });
    const b = encodeRpcFrame({ ok: 2 });
    const combined = Buffer.concat([a, b]);
    const out: Buffer[] = [];
    for (let i = 0; i < combined.length; i += 3) {
      out.push(...decoder.push(combined.subarray(i, i + 3)));
    }
    assert.equal(out.length, 2);
    assert.deepEqual(JSON.parse(out[0]!.toString('utf8')), { ok: 1 });
    assert.deepEqual(JSON.parse(out[1]!.toString('utf8')), { ok: 2 });

    const zeroHeader = Buffer.alloc(4);
    zeroHeader.writeUInt32BE(0, 0);
    assert.throws(() => new FrameDecoder().push(zeroHeader), FrameLimitError);

    const overMaxHeader = Buffer.alloc(4);
    overMaxHeader.writeUInt32BE(V2_IPC_FRAME_MAX_BYTES + 1, 0);
    assert.throws(() => new FrameDecoder().push(overMaxHeader), FrameLimitError);
  });

  test('Named Pipe server authenticates peer, validates JSON-RPC methods, and rejects > 1 MiB frames without crashing', async () => {
    const dir = makeTempDir('themis-ipc-pipe-');
    try {
      const stateDir = join(dir, 'broker-state');
      const makeEndpoint = async () => {
        if (process.platform === 'win32') {
          assert.equal(existsSync(BROKER_PIPE_EXE), true, `Missing native binary: ${BROKER_PIPE_EXE}`);
          assert.equal(existsSync(WORKTREE_FS_EXE), true, `Missing native binary: ${WORKTREE_FS_EXE}`);
        }
        const ep = createBrokerIpcEndpoint({
          stateDir,
          attemptId: `att_${randomUUID()}`,
          ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
          handler: async (method, params, peer) => {
            if (method === 'ping') {
              return {
                result: { echo: params['msg'], clientPid: peer.clientPid, processStartId: peer.processStartId },
                state_version: 2,
                event_seq: 1,
              };
            }
            throw new Error(`Unexpected method ${method}`);
          },
        });
        await ep.start();
        return ep;
      };

      // 1. Valid client call + peer identity check
      const ep1 = await makeEndpoint();
      try {
        const client = new BrokerIpcClient(ep1.pipePath);
        await client.connect();
        try {
          const res = await client.call<{ echo: string; clientPid: number | null; processStartId: string | null }>('ping', { msg: 'hello' });
          assert.equal(res.result.echo, 'hello');
          assert.equal(res.result.clientPid, process.pid);
        } finally {
          await client.close();
        }
      } finally {
        await ep1.close();
      }

      // 2. Invalid JSON -> -32700, notification (missing id) -> -32600
      const ep2 = await makeEndpoint();
      try {
        await new Promise<void>((resolveTest, rejectTest) => {
          const sock = connect(ep2.pipePath);
          const dec = new FrameDecoder();
          const responses: Array<Record<string, unknown>> = [];
          sock.once('error', rejectTest);
          sock.once('connect', () => {
            const badJson = Buffer.from('{not-json', 'utf8');
            const badHeader = Buffer.alloc(4);
            badHeader.writeUInt32BE(badJson.byteLength, 0);
            sock.write(Buffer.concat([badHeader, badJson]));
            sock.write(encodeRpcFrame({ jsonrpc: '2.0', method: 'ping', params: {} }));
          });
          sock.on('data', (chunk) => {
            for (const f of dec.push(chunk)) {
              responses.push(JSON.parse(f.toString('utf8')) as Record<string, unknown>);
              if (responses.length >= 2) {
                sock.end();
                try {
                  assert.equal((responses[0]!['error'] as { code: number }).code, -32700);
                  assert.equal((responses[1]!['error'] as { code: number }).code, -32600);
                  resolveTest();
                } catch (e) {
                  rejectTest(e);
                }
              }
            }
          });
        });
      } finally {
        await ep2.close();
      }

      // 3. Oversized > 1 MiB frame closes offending connection cleanly
      const ep3 = await makeEndpoint();
      try {
        await new Promise<void>((resolveTest) => {
          const sock = connect(ep3.pipePath);
          sock.once('connect', () => {
            const hdr = Buffer.alloc(4);
            hdr.writeUInt32BE(V2_IPC_FRAME_MAX_BYTES + 1, 0);
            sock.write(hdr);
          });
          sock.once('close', () => resolveTest());
          sock.once('error', () => resolveTest());
        });
      } finally {
        await ep3.close();
      }

      // 4. Subsequent endpoint remains healthy
      const ep4 = await makeEndpoint();
      try {
        const afterOversize = new BrokerIpcClient(ep4.pipePath);
        await afterOversize.connect();
        try {
          const ping2 = await afterOversize.call<{ echo: string }>('ping', { msg: 'still-alive' });
          assert.equal(ping2.result.echo, 'still-alive');
        } finally {
          await afterOversize.close();
        }
      } finally {
        await ep4.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('one-time launch ticket succeeds once and rejects replay, wrong epoch, wrong manifest, and expiry with -32001', async () => {
    const dir = makeTempDir('themis-ticket-');
    try {
      const controlDb = ControlDb.open(join(dir, '.agent', 'control.db'));
      try {
        const manifest = makeManifest();
        const manifestSha = sha256Prefixed(canonicalJson(manifest));
        seedAttempt(controlDb, manifest, manifestSha);

        const t1 = issueLaunchTicket(controlDb, {
          attemptId: manifest.attempt_id,
          kernelEpoch: manifest.kernel_epoch,
          grantManifestSha256: manifestSha,
        });

        const wrongEpoch = consumeLaunchTicket(controlDb, {
          plaintextToken: t1.plaintextToken,
          kernelEpoch: 'epoch_wrong',
          launchManifestSha256: manifestSha,
          boundPeerId: 'peer1',
        });
        assert.equal(wrongEpoch.ok, false);
        if (!wrongEpoch.ok) assert.equal(wrongEpoch.reason, 'EPOCH_MISMATCH');

        const wrongManifest = consumeLaunchTicket(controlDb, {
          plaintextToken: t1.plaintextToken,
          kernelEpoch: manifest.kernel_epoch,
          launchManifestSha256: sha256Prefixed('other'),
          boundPeerId: 'peer1',
        });
        assert.equal(wrongManifest.ok, false);
        if (!wrongManifest.ok) assert.equal(wrongManifest.reason, 'MANIFEST_MISMATCH');

        // Expired ticket on separate task/attempt (active slot per task_id is UNIQUE)
        const manifestExp = makeManifest({ task_id: 'task_exp', session_id: 'sess_exp' });
        const manifestExpSha = sha256Prefixed(canonicalJson(manifestExp));
        seedAttempt(controlDb, manifestExp, manifestExpSha);
        const expired = issueLaunchTicket(controlDb, {
          attemptId: manifestExp.attempt_id,
          kernelEpoch: manifestExp.kernel_epoch,
          grantManifestSha256: manifestExpSha,
          ttlMs: 1,
        });
        await new Promise((r) => setTimeout(r, 20));
        const expiredRes = consumeLaunchTicket(controlDb, {
          plaintextToken: expired.plaintextToken,
          kernelEpoch: manifestExp.kernel_epoch,
          launchManifestSha256: manifestExpSha,
          boundPeerId: 'peer1',
        });
        assert.equal(expiredRes.ok, false);
        if (!expiredRes.ok) assert.equal(expiredRes.reason, 'EXPIRED');

        // Live IPC worker.bootstrap + replay rejection (-32001)
        const adjudicator = new BrokerAdjudicator({
          controlDb,
          repoRoot: dir,
          kernelEpoch: manifest.kernel_epoch,
        });
        mkdirSync(join(dir, 'src'), { recursive: true });
        mkdirSync(join(dir, 'build'), { recursive: true });
        mkdirSync(join(dir, 'tmp'), { recursive: true });
        mkdirSync(join(dir, 'draft'), { recursive: true });
        adjudicator.registerAttempt({
          manifest,
          launchManifestSha256: manifestSha,
          roots: { src: join(dir, 'src'), build: join(dir, 'build'), tmp: join(dir, 'tmp'), draft: join(dir, 'draft') },
          turnDeadlineMonoMs: performance.now() + 60_000,
        });

        if (process.platform === 'win32') {
          assert.equal(existsSync(BROKER_PIPE_EXE), true, `Missing native binary: ${BROKER_PIPE_EXE}`);
          assert.equal(existsSync(WORKTREE_FS_EXE), true, `Missing native binary: ${WORKTREE_FS_EXE}`);
        }
        const endpoint = createBrokerIpcEndpoint({
          stateDir: join(dir, '.agent', 'broker'),
          attemptId: manifest.attempt_id,
          ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
          handler: (method, params, peer) => adjudicator.handleRpc(method, params, peer),
        });
        await endpoint.start();
        try {
          const c1 = new BrokerIpcClient(endpoint.pipePath);
          await c1.connect();
          try {
            const boot = await c1.call<{ accepted: boolean }>('worker.bootstrap', {
              ticket: t1.plaintextToken,
              pid: process.pid,
              process_start_id: '1',
              launch_manifest_sha256: manifestSha,
            });
            assert.equal(boot.result.accepted, true);

            // Replay of already-used ticket must reject with -32001
            await assert.rejects(
              () =>
                c1.call('worker.bootstrap', {
                  ticket: t1.plaintextToken,
                  pid: process.pid,
                  process_start_id: '1',
                  launch_manifest_sha256: manifestSha,
                }),
              (err: unknown) => err instanceof IpcRpcError && err.code === -32001,
            );
          } finally {
            await c1.close();
          }
        } finally {
          await endpoint.close();
        }
      } finally {
        controlDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('worker run enforces --launch-fd handle inheritance and rejects missing/extra flags or broken fd', async () => {
    const missing = spawnSync(process.execPath, [CLI_ENTRY, 'worker', 'run'], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(missing.status, V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID);

    const extra = spawnSync(process.execPath, [CLI_ENTRY, 'worker', 'run', '--provider', 'fake'], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(extra.status, V2_NORMALIZED_EXIT_CODES.CONFIG_OR_CAPABILITY_UNSUPPORTED);

    // Real anonymous pipe handle inheritance -> invalid launch envelope exits AUTH_OR_TOKEN_INVALID (10)
    const dir = makeTempDir('themis-launch-fd-');
    try {
      const pipe = await createAnonymousPipe({ inheritRead: true });
      const win = await winProcessApi();
      const nulIn = win.openInheritable('NUL', 'read');
      const nulOut = win.openInheritable('NUL', 'truncate');
      const nulErr = win.openInheritable('NUL', 'truncate');
      let readClosed = false;
      try {
        const cmdline = list2cmdline([process.execPath, CLI_ENTRY, 'worker', 'run', '--launch-fd', pipe.readHandle.toString()]);
        const spawned = await spawnWithInheritedHandles(
          cmdline,
          null,
          dir,
          { stdin: nulIn, stdout: nulOut, stderr: nulErr },
          [pipe.readHandle],
        );
        await closeNativeHandle(pipe.readHandle);
        readClosed = true;
        win.close(nulIn);
        win.close(nulOut);
        win.close(nulErr);

        const fakeEnvelope: Partial<V2LaunchEnvelope> = { api_version: '2.0', pipe_path: '\\\\.\\pipe\\nonexistent' };
        await writePipeAndClose(pipe.writeHandle, Buffer.from(JSON.stringify(fakeEnvelope), 'utf8'));

        const finished = win.exited(spawned.process, 10_000);
        assert.equal(finished, true);
        const exitCode = win.exitCode(spawned.process);
        win.close(spawned.thread);
        win.close(spawned.process);
        assert.equal(exitCode, V2_NORMALIZED_EXIT_CODES.AUTH_OR_TOKEN_INVALID);
      } finally {
        if (!readClosed) await closeNativeHandle(pipe.readHandle);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);

  test('worker.heartbeat bypasses IPC queue while a long-running worker.tool is in flight', async () => {
    const dir = makeTempDir('themis-ipc-hb-');
    try {
      const stateDir = join(dir, 'broker-state');
      let resolveStarted!: () => void;
      const slowToolStarted = new Promise<void>((r) => {
        resolveStarted = r;
      });
      let releaseSlowTool!: () => void;
      const slowToolGate = new Promise<void>((r) => {
        releaseSlowTool = r;
      });

      const ep = createBrokerIpcEndpoint({
        stateDir,
        attemptId: `att_${randomUUID()}`,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE } : {}),
        handler: async (method) => {
          if (method === 'worker.tool') {
            resolveStarted();
            await slowToolGate;
            return { result: { done: true }, state_version: 2, event_seq: 2 };
          }
          if (method === 'worker.heartbeat') {
            return { result: { alive: true }, state_version: 2, event_seq: 1 };
          }
          throw new Error(`Unexpected method ${method}`);
        },
      });
      await ep.start();
      const client = new BrokerIpcClient(ep.pipePath);
      try {
        await client.connect();
        const slowPromise = client.call<{ done: boolean }>('worker.tool', { slow: true }, 10_000);
        await slowToolStarted;
        const hbStart = performance.now();
        const hbRes = await client.call<{ alive: boolean }>('worker.heartbeat', {}, 2_000);
        const hbElapsed = performance.now() - hbStart;
        assert.equal(hbRes.result.alive, true);
        assert.equal(hbElapsed < 1_500, true, `Heartbeat waited ${hbElapsed}ms behind slow worker.tool`);
        releaseSlowTool();
        const toolRes = await slowPromise;
        assert.equal(toolRes.result.done, true);
      } finally {
        await client.close();
        await ep.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
