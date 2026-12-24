// T110 G2: Broker contractor / gate-pre 草稿 Schema 双路径校验与 renewToolLease 关闭库防崩测试
import { afterEach, describe, expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import { BrokerAdjudicator } from '@themis/broker/adjudicator';
import { ControlDb, sha256Prefixed } from '@themis/broker/control-db';
import type { PeerIdentity } from '@themis/broker/ipc';
import { BrokerKernel } from '@themis/broker/launcher';
import { issueLaunchTicket } from '@themis/broker/ticket';
import type { V2LaunchManifest, V2Role } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS } from '@themis/contracts/quizs/v2-tools';
import { maybePromoteGatePreTmpPatchForTurn, readDraftDeliverable } from '@themis/hub/turn';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

const tempDirs: string[] = [];
const openDbs: ControlDb[] = [];

afterEach(() => {
  while (openDbs.length > 0) {
    try {
      openDbs.pop()!.close();
    } catch {
      // ignore already closed
    }
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function setupBrokerAttempt(
  role: 'contractor' | 'gate-pre',
  draftFiles: Record<string, string>,
): {
  dir: string;
  db: ControlDb;
  adj: BrokerAdjudicator;
  peer: PeerIdentity;
  attemptId: string;
  kernelEpoch: string;
  draftDir: string;
  srcDir: string;
  tmpDir: string;
  bootstrap: () => Promise<void>;
} {
  const dir = mkdtempSync(join(tmpdir(), `broker-g2-${role}-`));
  tempDirs.push(dir);
  const srcDir = join(dir, 'src');
  const buildDir = join(dir, 'build');
  const tmpDir = join(dir, 'tmp');
  const draftDir = join(dir, 'draft');
  for (const d of [srcDir, buildDir, tmpDir, draftDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(draftDir, 'report.md'), '# report\n', 'utf8');
  writeFileSync(join(draftDir, 'state.md'), '# state\n', 'utf8');
  for (const [rel, content] of Object.entries(draftFiles)) {
    writeFileSync(join(draftDir, rel), content, 'utf8');
  }

  const db = ControlDb.open(join(dir, 'control.db'));
  openDbs.push(db);
  const now = utcNow();
  const attemptId = `att_${randomUUID()}`;
  const taskId = role === 'contractor' ? 'T110-2-contract' : 'T110-3-gate-pre';
  const sessionId = `sess_${randomUUID()}`;
  const kernelEpoch = 'epoch_g2';
  const phase = role === 'contractor' ? 'CONTRACT' : 'GATE_PRE';
  const workerName = role === 'contractor' ? 'contract-glm' : 'gate-sonnet';

  const manifest: V2LaunchManifest = {
    schema_version: '2.0',
    launch_id: `lch_${randomUUID()}`,
    project_id: 'proj_g2',
    task_id: taskId,
    attempt_id: attemptId,
    worker_name: workerName,
    role: role as V2Role,
    attempt_purpose: 'STAGE',
    session_id: sessionId,
    phase,
    stage_revision: 1,
    state_version: 2,
    kernel_epoch: kernelEpoch,
    fence: 1,
    config_revision: 1,
    policy_sha256: sha256Prefixed('policy_g2'),
    prompt_artifact_id: 'art_prompt',
    context_artifact_ids: [],
    source_manifest_sha256: sha256Prefixed('src_g2'),
    role_tools: [...V2_TOOLS],
    read_roots: ['src', 'build', 'tmp', 'draft'],
    write_rules: [
      { root: 'draft', pattern: '**', actions: ['create', 'modify'] },
      ...(role === 'gate-pre' ? [{ root: 'src' as const, pattern: 'positive.patch', actions: ['create' as const, 'modify' as const] }] : []),
    ],
    deny_rules: [],
    backend_profile: 'TOOLS_ONLY',
    provider_ref: 'loopback-sse',
    model_id: 'mock-model',
    requested_thinking_level: 'off',
    degradation_policy: 'reject',
    limits: {
      timeout_ms: 60_000,
      command_timeout_ms: 10_000,
      memory_limit_bytes: 536_870_912,
      pids_limit: 32,
      max_tool_calls: 64,
      max_inference_calls: 16,
      log_limit_bytes: 1_048_576,
      total_log_limit_bytes: 4_194_304,
      context_budget_tokens: 32_000,
      output_budget_tokens: 4_096,
    },
    inbox_msg_ids: [],
    carry_source: null,
    runner_profiles: {},
  };
  const manifestSha = sha256Prefixed(canonicalJson(manifest));

  db.db
    .prepare(
      `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
       VALUES(?, 'proj_g2', ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
    )
    .run(taskId, phase, manifest.policy_sha256, now, now);
  db.db.prepare('INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)').run(sessionId, taskId, role, now);
  db.db
    .prepare(
      `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
       VALUES(?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
    )
    .run(attemptId, taskId, sessionId, workerName, role, phase, kernelEpoch, Math.floor(performance.now()) + 60_000, manifestSha, sha256Prefixed('ws'), now);

  const adj = new BrokerAdjudicator({
    controlDb: db,
    repoRoot: dir,
    kernelEpoch,
    hubSchemasDir: HUB_SCHEMAS_DIR,
  });
  adj.registerAttempt({
    manifest,
    launchManifestSha256: manifestSha,
    roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
    turnDeadlineMonoMs: Math.floor(performance.now()) + 60_000,
    requireRoleSchemaValidation: true,
  });

  const peer: PeerIdentity = { clientPid: process.pid, processStartId: `proc_${randomUUID()}` };
  const bootstrap = async (): Promise<void> => {
    const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });
    const res = await adj.handleRpc(
      'worker.bootstrap',
      {
        ticket: ticket.plaintextToken,
        pid: peer.clientPid,
        process_start_id: peer.processStartId,
        launch_manifest_sha256: manifestSha,
      },
      peer,
    );
    expect('error' in res).toBe(false);
  };

  return { dir, db, adj, peer, attemptId, kernelEpoch, draftDir, srcDir, tmpDir, bootstrap };
}

async function sendTerminalMail(
  fx: ReturnType<typeof setupBrokerAttempt>,
  overrides: { kind?: string; disposition?: string } = {},
) {
  await fx.bootstrap();
  const rpc = await fx.adj.handleRpc(
    'worker.tool',
    {
      attempt_id: fx.attemptId,
      kernel_epoch: fx.kernelEpoch,
      fence: 1,
      call_id: `call_${randomUUID()}`,
      accepted_response_id: 'resp_1',
      call_index: 0,
      operation_key: `op_${randomUUID()}`,
      tool: 'mail_send',
      arguments: {
        to: 'womovie-c8',
        kind: overrides.kind ?? 'DELIVERY',
        disposition: overrides.disposition ?? 'DELIVERED',
        summary: '交付',
        verification: '已自查',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        in_reply_to: null,
        candidate_manifest_sha256: null,
        commit_oid: null,
      },
    },
    fx.peer,
  );
  const status = (fx.db.db.prepare('SELECT status FROM attempts WHERE attempt_id = ?').get(fx.attemptId) as { status: string }).status;
  return { rpc, status };
}

describe('T110 B2: Broker contractor draft/contract-meta.json 校验与 Hub 双路径一致', () => {
  test('合法 contract-meta.json（含 surface_policy/public_surface/gate_compat/downstream_notes）通过且与 Hub 提取一致', async () => {
    const meta = {
      surface_policy: 'FROZEN_PUBLIC_SURFACE',
      public_surface: [
        {
          surface_id: 'PS-1',
          kind: 'EXPORT_SYMBOL',
          entry_path: 'ts/packages/hub/src/surface.ts',
          exact_signature: 'export function parseConfig(v: string): string',
        },
      ],
      gate_compat: [
        { file: 'tests/test_gate_t105_baseline.py', test: 'test_a', old: 'old', new: 'new' },
      ],
      downstream_notes: '请门禁端绑定 PS-1',
    };
    const fx = setupBrokerAttempt('contractor', {
      'contract.md': '# TASK: t110\n',
      'contract-meta.json': JSON.stringify(meta),
    });
    const { rpc, status } = await sendTerminalMail(fx);
    expect('result' in rpc).toBe(true);
    if ('result' in rpc) {
      expect((rpc.result as { ok: boolean }).ok).toBe(true);
    }
    expect(status).toBe('FINALIZED');

    const hubOut = readDraftDeliverable('contractor', fx.draftDir, null, fx.srcDir) as Map<string, unknown>;
    expect(hubOut.get('surface_policy')).toBe('FROZEN_PUBLIC_SURFACE');
    const items = hubOut.get('public_surface') as Array<Map<string, unknown>>;
    expect(items.length).toBe(1);
    expect(items[0]!.get('surface_id')).toBe('PS-1');
  });

  test('无 contract-meta.json 时旧 contract.md 路径保持向后兼容', async () => {
    const fx = setupBrokerAttempt('contractor', { 'contract.md': '# TASK: t110\n' });
    const { rpc, status } = await sendTerminalMail(fx);
    expect('result' in rpc).toBe(true);
    if ('result' in rpc) expect((rpc.result as { ok: boolean }).ok).toBe(true);
    expect(status).toBe('FINALIZED');
  });

  test('畸形/未知键/错类型 contract-meta.json 在 Broker 当场可恢复拒收且归因到文件名，Hub 返回 null 不回退 contract.json', async () => {
    const badPayloads = [
      '   \n',
      '{broken json',
      '[]',
      JSON.stringify({ unknown_key: 1 }),
      JSON.stringify({ downstream_notes: 123 }),
      JSON.stringify({ surface_policy: 'INVALID_POLICY', public_surface: [] }),
      JSON.stringify({
        surface_policy: 'FROZEN_PUBLIC_SURFACE',
        public_surface: [{ surface_id: 'PS-0', kind: 'EXPORT_SYMBOL', entry_path: 'a.ts', exact_signature: 'export const x: number' }],
      }),
      JSON.stringify({
        surface_policy: 'FROZEN_PUBLIC_SURFACE',
        public_surface: [{ surface_id: 'PS-1', kind: 'EXPORT_SYMBOL', entry_path: 'a.ts', exact_signature: 'export const x: number', extra: true }],
      }),
    ];
    for (const raw of badPayloads) {
      const fx = setupBrokerAttempt('contractor', {
        'contract.md': '# TASK: t110\n',
        'contract.json': JSON.stringify({ surface_policy: 'CLI_OR_HTTP_SURFACE', public_surface: [] }),
        'contract-meta.json': raw,
      });
      const { rpc, status } = await sendTerminalMail(fx);
      expect('result' in rpc).toBe(true);
      if ('result' in rpc) {
        const res = rpc.result as { ok: boolean; code: string; retryable: boolean; error: { message: string } };
        expect(res.ok).toBe(false);
        expect(res.code).toBe('VALIDATION_REJECTED');
        expect(res.retryable).toBe(true);
        expect(res.error.message).toContain('draft/contract-meta.json');
      }
      expect(status).toBe('RUNNING');
    }

    // Hub 畸形 contract-meta.json 绝不回退 contract.json
    const fxBroken = setupBrokerAttempt('contractor', {
      'contract.md': '# TASK: t110\n',
      'contract.json': JSON.stringify({ surface_policy: 'CLI_OR_HTTP_SURFACE', public_surface: [] }),
      'contract-meta.json': '{not-json',
    });
    expect(readDraftDeliverable('contractor', fxBroken.draftDir, null, fxBroken.srcDir)).toBeNull();
  });
});

describe('T110 B2 + 运行时修复 #1: gate-pre 新字段校验与 renewToolLease 关闭数据库防崩', () => {
  test('gate-pre 合法 BLOCKED_SIGNATURE_GAP 与 signature_gaps 通过，畸形/越界被归因拒收', async () => {
    const validGap = {
      gate_pre_status: 'BLOCKED_SIGNATURE_GAP',
      bound_surface_ids: ['PS-1'],
      signature_gaps: [
        {
          dod_id: 'D01',
          normative_quote: '冻结 parseConfig 的公开签名',
          missing_aspect: 'EXPORT_NAME',
          target_path_hint: 'pkg/base.ts',
          gap_detail: '合同未给出可测导出函数的精确签名',
        },
      ],
    };
    const fxOk = setupBrokerAttempt('gate-pre', { 'gate-pre.json': JSON.stringify(validGap) });
    const okRes = await sendTerminalMail(fxOk);
    expect('result' in okRes.rpc).toBe(true);
    if ('result' in okRes.rpc) expect((okRes.rpc.result as { ok: boolean }).ok).toBe(true);
    expect(okRes.status).toBe('FINALIZED');

    const badGaps = [
      JSON.stringify({ gate_pre_status: 'BAD_STATUS' }),
      JSON.stringify({ bound_surface_ids: ['PS-0'] }),
      JSON.stringify({ bound_surface_ids: ['ps-1'] }),
      JSON.stringify({ signature_gaps: [{ dod_id: 'D01' }] }),
      JSON.stringify({
        signature_gaps: [{
          dod_id: 'D01',
          normative_quote: 'short',
          missing_aspect: 'EXPORT_NAME',
          target_path_hint: 'pkg/base.ts',
          gap_detail: '合同未给出可测导出函数的精确签名',
        }],
      }),
      JSON.stringify({
        signature_gaps: [{
          dod_id: 'D01',
          normative_quote: '冻结 parseConfig 的公开签名',
          missing_aspect: 'EXPORT_NAME',
          target_path_hint: 'pkg/base.ts',
          gap_detail: '合同未给出可测导出函数的精确签名',
          extra_key: 'bad',
        }],
      }),
    ];
    for (const raw of badGaps) {
      const fxBad = setupBrokerAttempt('gate-pre', { 'gate-pre.json': raw });
      const badRes = await sendTerminalMail(fxBad);
      expect('result' in badRes.rpc).toBe(true);
      if ('result' in badRes.rpc) {
        const res = badRes.rpc.result as { ok: boolean; code: string; error: { message: string } };
        expect(res.ok).toBe(false);
        expect(res.code).toBe('VALIDATION_REJECTED');
        expect(res.error.message).toContain('draft/gate-pre.json');
      }
      expect(badRes.status).toBe('RUNNING');
    }
  });

  test('renewToolLease 在 control.db 已关闭时安全退出且不抛 RangeError: Cannot use a closed database', async () => {
    const fx = setupBrokerAttempt('contractor', { 'contract.md': '# TASK: t110\n' });
    await fx.bootstrap();

    const originalSetInterval = globalThis.setInterval;
    const capturedCallbacks: Array<() => void> = [];
    globalThis.setInterval = ((cb: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      capturedCallbacks.push(() => cb(...args));
      return originalSetInterval(() => {}, ms);
    }) as typeof setInterval;

    let toolResp: unknown = null;
    try {
      toolResp = await fx.adj.handleRpc(
        'worker.tool',
        {
          attempt_id: fx.attemptId,
          kernel_epoch: fx.kernelEpoch,
          fence: 1,
          call_id: `call_${randomUUID()}`,
          accepted_response_id: 'resp_lease',
          call_index: 0,
          operation_key: `op_${randomUUID()}`,
          tool: 'fs_list',
          arguments: { dir: 'draft/' },
        },
        fx.peer,
      );
    } finally {
      globalThis.setInterval = originalSetInterval;
    }

    expect(toolResp).not.toBeNull();
    expect((toolResp as { result?: { ok?: boolean } }).result?.ok).toBe(true);
    expect(capturedCallbacks.length).toBeGreaterThan(0);
    // 数据库打开时手动触发一次 renewToolLease 必须成功续租，不抛错
    for (const cb of capturedCallbacks) {
      expect(() => cb()).not.toThrow();
    }
    // 注销 attempt 后触发 renewToolLease 必须立即停止且不抛错
    fx.adj.unregisterAttempt(fx.attemptId);
    for (const cb of capturedCallbacks) {
      expect(() => cb()).not.toThrow();
    }
    fx.db.close();
    // 模拟数据库关闭后定时器延迟触发：不得抛 RangeError: Cannot use a closed database
    for (const cb of capturedCallbacks) {
      expect(() => cb()).not.toThrow();
    }
  });

  test('gate-pre 以 kind=BLOCKED & disposition=BLOCKED 交差时：存在 draft/gate-pre.json 仍过静态 Schema 校验，缺文件则保持旧行为', async () => {
    const validGap = {
      gate_pre_status: 'BLOCKED_SIGNATURE_GAP',
      signature_gaps: [
        {
          dod_id: 'D01',
          normative_quote: '冻结 parseConfig 的公开签名',
          missing_aspect: 'EXPORT_NAME',
          target_path_hint: 'pkg/base.ts',
          gap_detail: '合同未给出可测导出函数的精确签名',
        },
      ],
    };
    const fxOk = setupBrokerAttempt('gate-pre', { 'gate-pre.json': JSON.stringify(validGap) });
    const okRes = await sendTerminalMail(fxOk, { kind: 'BLOCKED', disposition: 'BLOCKED' });
    expect('result' in okRes.rpc).toBe(true);
    if ('result' in okRes.rpc) expect((okRes.rpc.result as { ok: boolean }).ok).toBe(true);
    expect(okRes.status).toBe('FINALIZED');

    for (const raw of ['{bad', JSON.stringify({ unexpected: 1 }), JSON.stringify({ gate_pre_status: 'INVALID' })]) {
      const fxBad = setupBrokerAttempt('gate-pre', { 'gate-pre.json': raw });
      const badRes = await sendTerminalMail(fxBad, { kind: 'BLOCKED', disposition: 'BLOCKED' });
      expect('result' in badRes.rpc).toBe(true);
      if ('result' in badRes.rpc) {
        const res = badRes.rpc.result as { ok: boolean; code: string; retryable: boolean; error: { message: string } };
        expect(res.ok).toBe(false);
        expect(res.code).toBe('VALIDATION_REJECTED');
        expect(res.retryable).toBe(true);
        expect(res.error.message).toContain('draft/gate-pre.json');
      }
      expect(badRes.status).toBe('RUNNING');
    }

    // 普通环境阻塞（未写 draft/gate-pre.json）：向后兼容放行
    const fxPlain = setupBrokerAttempt('gate-pre', {});
    const plainRes = await sendTerminalMail(fxPlain, { kind: 'BLOCKED', disposition: 'BLOCKED' });
    expect('result' in plainRes.rpc).toBe(true);
    if ('result' in plainRes.rpc) expect((plainRes.rpc.result as { ok: boolean }).ok).toBe(true);
    expect(plainRes.status).toBe('FINALIZED');
  });

  test('真实 ControlDb + BrokerAdjudicator tool_calls/outbox 行接入 maybePromoteGatePreTmpPatchForTurn：区分 tmp 同步、fs_write 较新保护与 BLOCKED 跳过', async () => {
    const patchFromTmp = 'diff --git a/pkg/a.ts b/pkg/a.ts\n--- /dev/null\n+++ b/pkg/a.ts\n@@ -0,0 +1 @@\n+export const fromTmp = 1;\n';
    const patchFromFsWrite = 'diff --git a/pkg/a.ts b/pkg/a.ts\n--- /dev/null\n+++ b/pkg/a.ts\n@@ -0,0 +1 @@\n+export const fromFsWrite = 2;\n';

    // 1. 仅写 tmp/positive.patch 并 DELIVERED 交差 -> 真实 outboxRow + toolRows 触发免转录同步
    const fx1 = setupBrokerAttempt('gate-pre', {
      'gate-pre.json': JSON.stringify({
        static_tests: ['tests/test_gate_t110_baseline.py::test_s'],
        dynamic_tests: [],
        positive_patch_file: 'positive.patch',
      }),
    });
    writeFileSync(join(fx1.tmpDir, 'positive.patch'), patchFromTmp, 'utf8');
    const r1 = await sendTerminalMail(fx1);
    expect(r1.status).toBe('FINALIZED');
    const outbox1 = fx1.db.getTerminalOutboxMessage(fx1.attemptId);
    const tools1 = fx1.db.listAttemptToolCalls(fx1.attemptId);
    const promo1 = maybePromoteGatePreTmpPatchForTurn(fx1.tmpDir, fx1.srcDir, fx1.draftDir, outbox1, tools1);
    expect(promo1.promoted).toBe(true);
    expect(readFileSync(join(fx1.srcDir, 'positive.patch'), 'utf8')).toBe(patchFromTmp);

    // 2. 同回合通过真实 fs_write 写入较新的 src/positive.patch -> tool_calls.result_json 命中，不被旧 tmp 覆盖
    const fx2 = setupBrokerAttempt('gate-pre', {
      'gate-pre.json': JSON.stringify({
        static_tests: ['tests/test_gate_t110_baseline.py::test_s'],
        dynamic_tests: [],
        positive_patch_file: 'positive.patch',
      }),
    });
    await fx2.bootstrap();
    writeFileSync(join(fx2.tmpDir, 'positive.patch'), patchFromTmp, 'utf8');
    const past = new Date(Date.now() - 5000);
    utimesSync(join(fx2.tmpDir, 'positive.patch'), past, past);
    const writeRes = await fx2.adj.handleRpc(
      'worker.tool',
      {
        attempt_id: fx2.attemptId,
        kernel_epoch: fx2.kernelEpoch,
        fence: 1,
        call_id: `call_${randomUUID()}`,
        accepted_response_id: 'resp_w',
        call_index: 0,
        operation_key: `op_${randomUUID()}`,
        tool: 'fs_write',
        arguments: {
          path: 'src/positive.patch',
          mode: 'CREATE_ONLY',
          content: patchFromFsWrite,
          expected_sha256: null,
          expected_generation: 0,
        },
      },
      fx2.peer,
    );
    expect('result' in writeRes && (writeRes.result as { ok: boolean }).ok).toBe(true);
    const mailRes2 = await fx2.adj.handleRpc(
      'worker.tool',
      {
        attempt_id: fx2.attemptId,
        kernel_epoch: fx2.kernelEpoch,
        fence: 1,
        call_id: `call_${randomUUID()}`,
        accepted_response_id: 'resp_m',
        call_index: 1,
        operation_key: `op_${randomUUID()}`,
        tool: 'mail_send',
        arguments: {
          to: 'womovie-c8',
          kind: 'DELIVERY',
          disposition: 'DELIVERED',
          summary: '交付',
          verification: '已自查',
          deviation: '无',
          decision_needed: '无',
          evidence_ids: [],
          in_reply_to: null,
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      },
      fx2.peer,
    );
    expect('result' in mailRes2 && (mailRes2.result as { ok: boolean }).ok).toBe(true);
    const outbox2 = fx2.db.getTerminalOutboxMessage(fx2.attemptId);
    const tools2 = fx2.db.listAttemptToolCalls(fx2.attemptId);
    const promo2 = maybePromoteGatePreTmpPatchForTurn(fx2.tmpDir, fx2.srcDir, fx2.draftDir, outbox2, tools2);
    expect(promo2.promoted).toBe(false);
    expect(promo2.reason).toBe('src_newer');
    expect(readFileSync(join(fx2.srcDir, 'positive.patch'), 'utf8')).toBe(patchFromFsWrite);

    // 3. BLOCKED 交差 -> 不得同步 tmp/positive.patch
    const fx3 = setupBrokerAttempt('gate-pre', {});
    writeFileSync(join(fx3.tmpDir, 'positive.patch'), patchFromTmp, 'utf8');
    await sendTerminalMail(fx3, { kind: 'BLOCKED', disposition: 'BLOCKED' });
    const outbox3 = fx3.db.getTerminalOutboxMessage(fx3.attemptId);
    const tools3 = fx3.db.listAttemptToolCalls(fx3.attemptId);
    const promo3 = maybePromoteGatePreTmpPatchForTurn(fx3.tmpDir, fx3.srcDir, fx3.draftDir, outbox3, tools3);
    expect(promo3.promoted).toBe(false);
    expect(promo3.reason).toBe('non_delivery_disposition');
    expect(existsSync(join(fx3.srcDir, 'positive.patch'))).toBe(false);
  });

  test('BrokerKernel launcher checkLease 在 control.db 已关闭时安全退出且不抛 RangeError', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'broker-watchdog-closed-'));
    tempDirs.push(dir);
    for (const sub of ['src', 'build', 'tmp', 'draft']) mkdirSync(join(dir, sub), { recursive: true });
    const kernel = await BrokerKernel.open({
      repoRoot: dir,
      quizsCommand: ['__nonexistent_quizs_binary_for_watchdog_test__'],
      hubSchemasDir: HUB_SCHEMAS_DIR,
      importLegacy: false,
      rebuildLegacyMailboxProjections: false,
    });
    const originalSetInterval = globalThis.setInterval;
    const capturedWatchdogs: Array<() => void> = [];
    globalThis.setInterval = ((cb: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      capturedWatchdogs.push(() => cb(...args));
      return originalSetInterval(() => {}, ms);
    }) as typeof setInterval;
    try {
      kernel.ensureTask({ taskId: 'T110-watchdog', phase: 'GATE_PRE' });
      await kernel.launchWorker({
        taskId: 'T110-watchdog',
        workerName: 'gate-sonnet',
        role: 'gate-pre',
        attemptPurpose: 'STAGE',
        phase: 'GATE_PRE',
        sessionId: `sess_${randomUUID()}`,
        promptText: 'test',
        roleTools: ['fs_read', 'mail_send'],
        readRoots: ['src', 'build', 'tmp', 'draft'],
        writeRules: [{ root: 'draft', pattern: '**', actions: ['create'] }],
        denyRules: [],
        backendProfile: 'TOOLS_ONLY',
        providerRef: 'loopback-sse',
        modelId: 'mock',
        requestedThinkingLevel: 'off',
        degradationPolicy: 'reject',
        limits: { timeout_ms: 5000, command_timeout_ms: 2000 },
        providerBundle: {
          mode: 'loopback-sse',
          provider_state_dir: dir,
          loopback_endpoint: 'http://127.0.0.1:1/x',
          test_mode: true,
        },
        roots: {
          src: join(dir, 'src'),
          build: join(dir, 'build'),
          tmp: join(dir, 'tmp'),
          draft: join(dir, 'draft'),
        },
      });
    } finally {
      globalThis.setInterval = originalSetInterval;
      await kernel.close();
    }
    expect(capturedWatchdogs.length).toBeGreaterThan(0);
    for (const tick of capturedWatchdogs) {
      expect(() => tick()).not.toThrow();
    }
  });
});
