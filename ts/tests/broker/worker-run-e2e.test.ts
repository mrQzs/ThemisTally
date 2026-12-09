import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { V2_NORMALIZED_EXIT_CODES } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS, type V2ToolResultEnvelope } from '@themis/contracts/quizs/v2-tools';
import { sha256Prefixed } from '@themis/broker/control-db';
import { BrokerKernel } from '@themis/broker/launcher';
import { end, event, serve, sseHeaders, start } from '../quizs/helpers/http-server.ts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');
const CLI_ENTRY = fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

function assertNativeBinariesExist(): void {
  if (process.platform === 'win32') {
    assert.equal(existsSync(BROKER_PIPE_EXE), true, `Missing native binary: ${BROKER_PIPE_EXE}`);
    assert.equal(existsSync(WORKTREE_FS_EXE), true, `Missing native binary: ${WORKTREE_FS_EXE}`);
  }
}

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

describe('BrokerKernel + quizs worker run end-to-end acceptance', () => {
  test('executes fs_write -> fs_read -> state_record -> terminal mail_send via --launch-fd and exits 0', async () => {
    const p = setupProjectDir('themis-e2e-ok-');
    const server = await serve((_req, res, index) => {
      sseHeaders(res);
      if (index === 1) {
        res.end(
          start() +
            event('tool_call_delta', {
              index: 0,
              id: 'call_w1',
              name: 'fs_write',
              arguments: JSON.stringify({
                path: 'src/hello.txt',
                mode: 'CREATE_ONLY',
                content: 'hello broker v2',
                expected_sha256: null,
                expected_generation: 0,
              }),
            }) +
            end('tool_calls'),
        );
      } else if (index === 2) {
        res.end(
          start() +
            event('tool_call_delta', {
              index: 0,
              id: 'call_r1',
              name: 'fs_read',
              arguments: JSON.stringify({ path: 'src/hello.txt' }),
            }) +
            event('tool_call_delta', {
              index: 1,
              id: 'call_s1',
              name: 'state_record',
              arguments: JSON.stringify({
                did: 'wrote hello.txt',
                result: 'verified via fs_read',
                next: 'deliver terminal mail',
                uncertainties: '',
              }),
            }) +
            end('tool_calls'),
        );
      } else if (index === 3) {
        res.end(
          start() +
            event('tool_call_delta', {
              index: 0,
              id: 'call_m1',
              name: 'mail_send',
              arguments: JSON.stringify({
                to: 'womovie-c8',
                in_reply_to: null,
                kind: 'DELIVERY',
                disposition: 'DELIVERED',
                summary: 'completed hello.txt',
                verification: 'fs_read verified',
                deviation: '无',
                decision_needed: '无',
                evidence_ids: [],
                candidate_manifest_sha256: sha256Prefixed('hello-manifest'),
                commit_oid: null,
              }),
            }) +
            end('tool_calls'),
        );
      } else {
        res.end(start() + event('text_delta', { text: 'done' }) + end('stop'));
      }
    });

    try {
      assertNativeBinariesExist();
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_e2e_ok',
          projectId: 'proj_e2e',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Create src/hello.txt, verify it, record state, and send terminal mail.',
          roleTools: [...V2_TOOLS],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [{ root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] }],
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

        assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
        assert.equal(outcome.rawExitCode, 0);
        assert.equal(outcome.finalized, true);
        assert.equal(outcome.logicalDisposition, 'DELIVERED');
        assert.equal(readFileSync(join(p.srcDir, 'hello.txt'), 'utf8'), 'hello broker v2');

        const attempt = kernel.controlDb.getAttempt(outcome.attemptId)!;
        assert.equal(attempt.status, 'FINALIZED');
        assert.equal(attempt.slot_released, 1);

        const stateJson = JSON.parse(readFileSync(join(p.dir, '.agent', 'mailbox', 'ledger', 'state.json'), 'utf8')) as {
          tasks: Record<string, { v2_status: string }>;
        };
        assert.ok(stateJson.tasks['task_e2e_ok'] !== undefined);
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 30_000);

  test('INV-09 complete-response barrier blocks tool dispatch when SSE stream ends incomplete', async () => {
    const p = setupProjectDir('themis-e2e-inv09-');
    const server = await serve((_req, res) => {
      sseHeaders(res);
      // Emit tool_call_delta WITHOUT end('tool_calls') -> complete: false
      res.end(
        start() +
          event('tool_call_delta', {
            index: 0,
            id: 'call_incomplete',
            name: 'fs_write',
            arguments: JSON.stringify({
              path: 'src/should_not_exist.txt',
              mode: 'CREATE_ONLY',
              content: 'incomplete must never execute',
              expected_sha256: null,
              expected_generation: 1,
            }),
          }),
      );
    });

    try {
      assertNativeBinariesExist();
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_e2e_inv09',
          projectId: 'proj_e2e',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Attempt incomplete response.',
          roleTools: ['fs_write', 'mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [{ root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] }],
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

        assert.equal(outcome.finalized, false);
        assert.notEqual(outcome.normalizedCode, 0);
        assert.equal(existsSync(join(p.srcDir, 'should_not_exist.txt')), false);

        const toolEvents = kernel.controlDb.db
          .prepare("SELECT kind FROM events WHERE attempt_id = ? AND kind LIKE 'tool.fs_write.%'")
          .all(outcome.attemptId);
        assert.equal(toolEvents.length, 0);
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 30_000);

  test('2-retry Exit Trap recovers when terminal mail_send arrives on retry 2 (exit 0)', async () => {
    const p = setupProjectDir('themis-e2e-trap-ok-');
    const server = await serve((_req, res, index) => {
      sseHeaders(res);
      if (index <= 2) {
        res.end(start() + event('text_delta', { text: `no mail yet (${index})` }) + end('stop'));
      } else if (index === 3) {
        res.end(
          start() +
            event('tool_call_delta', {
              index: 0,
              id: 'call_trap_recover',
              name: 'mail_send',
              arguments: JSON.stringify({
                to: 'womovie-c8',
                in_reply_to: null,
                kind: 'DELIVERY',
                disposition: 'DELIVERED',
                summary: 'recovered on exit trap retry 2',
                verification: 'ok',
                deviation: '无',
                decision_needed: '无',
                evidence_ids: [],
                candidate_manifest_sha256: sha256Prefixed('trap-manifest'),
                commit_oid: null,
              }),
            }) +
            end('tool_calls'),
        );
      } else {
        res.end(start() + event('text_delta', { text: 'finalized' }) + end('stop'));
      }
    });

    try {
      assertNativeBinariesExist();
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_e2e_trap_ok',
          projectId: 'proj_e2e',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Deliver on second exit trap retry.',
          roleTools: ['fs_read', 'mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [],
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

        assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
        assert.equal(outcome.rawExitCode, 0);
        assert.equal(outcome.finalized, true);
        assert.ok(server.requests.length >= 3);
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 30_000);

  test('2-retry Exit Trap exhaustion exits with normalized code 12 (EXIT_TRAP_EXHAUSTED)', async () => {
    const p = setupProjectDir('themis-e2e-trap-exhaust-');
    const server = await serve((_req, res, index) => {
      sseHeaders(res);
      res.end(start() + event('text_delta', { text: `plain text without mail_send (${index})` }) + end('stop'));
    });

    try {
      assertNativeBinariesExist();
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_e2e_trap_12',
          projectId: 'proj_e2e',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Fail to send terminal mail.',
          roleTools: ['fs_read', 'mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [],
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

        assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.EXIT_TRAP_EXHAUSTED);
        assert.equal(outcome.rawExitCode, 12);
        assert.equal(outcome.finalized, false);
        // Initial inference + 2 exit-trap retries = 3 requests
        assert.equal(server.requests.length, 3);
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 30_000);

  test('P1-7: loopback-SSE E2E verifies 7-tool adjudication, TQ-11 model_match, TQ-10 thinking 3-tuple (null when unreported), and INV-07 UsageLedger', async () => {
    const p = setupProjectDir('themis-e2e-p17-ok-');
    writeFileSync(join(p.srcDir, 'seed.txt'), 'seed line\n', 'utf8');
    let observedSha = '';
    const server = await serve((req, res, index) => {
      if (index === 2 && req.body) {
        const body = JSON.parse(req.body) as { messages?: Array<{ role?: string; content?: string }> };
        const writeMsg = body.messages?.find((m) => m.role === 'tool' && String(m.content).includes('new_sha256'));
        if (writeMsg) {
          const parsedEnv = JSON.parse(String(writeMsg.content)) as V2ToolResultEnvelope;
          observedSha = String(parsedEnv.data?.['new_sha256'] ?? '');
        }
      }
      sseHeaders(res);
      if (index === 1) {
        res.end(
          start() +
            event('usage', {
              observation_id: 'u1',
              counter_epoch: 'e1',
              mode: 'final',
              total_input: 120,
              cache_read: 20,
              cache_write: 0,
              output: 40,
              reasoning: 10,
              cost_microusd: '1200',
            }) +
            event('tool_call_delta', {
              index: 0,
              id: 'c_list',
              name: 'fs_list',
              arguments: JSON.stringify({ dir: 'src/' }),
            }) +
            event('tool_call_delta', {
              index: 1,
              id: 'c_write',
              name: 'fs_write',
              arguments: JSON.stringify({
                path: 'src/app.txt',
                mode: 'CREATE_ONLY',
                content: 'line1\nline2\n',
                expected_sha256: null,
                expected_generation: 0,
              }),
            }) +
            end('tool_calls'),
        );
      } else if (index === 2) {
        res.end(
          start() +
            event('usage', {
              observation_id: 'u2',
              counter_epoch: 'e2',
              mode: 'final',
              total_input: 80,
              cache_read: 10,
              cache_write: 0,
              output: 25,
              reasoning: 5,
              cost_microusd: '800',
            }) +
            event('tool_call_delta', {
              index: 0,
              id: 'c_patch',
              name: 'fs_patch',
              arguments: JSON.stringify({
                path: 'src/app.txt',
                expected_sha256: observedSha,
                expected_generation: 1,
                patches: [{ search_block: 'line2\n', replace_block: 'line2_patched\n' }],
              }),
            }) +
            event('tool_call_delta', {
              index: 1,
              id: 'c_read',
              name: 'fs_read',
              arguments: JSON.stringify({ path: 'src/app.txt' }),
            }) +
            event('tool_call_delta', {
              index: 2,
              id: 'c_bash',
              name: 'bash_exec',
              arguments: JSON.stringify({
                runner_profile: 'bun_ro',
                argv: ['--version'],
                cwd: 'build/',
                timeout_ms: 5000,
              }),
            }) +
            event('tool_call_delta', {
              index: 3,
              id: 'c_state',
              name: 'state_record',
              arguments: JSON.stringify({
                did: 'all 7 tools',
                result: 'ok',
                next: 'mail_send',
                uncertainties: '',
              }),
            }) +
            end('tool_calls'),
        );
      } else {
        res.end(
          start() +
            event('usage', {
              observation_id: 'u3',
              counter_epoch: 'e3',
              mode: 'final',
              total_input: 50,
              cache_read: 0,
              cache_write: 0,
              output: 15,
              reasoning: 0,
              cost_microusd: '500',
            }) +
            event('tool_call_delta', {
              index: 0,
              id: 'c_mail',
              name: 'mail_send',
              arguments: JSON.stringify({
                to: 'womovie-c8',
                in_reply_to: null,
                kind: 'DELIVERY',
                disposition: 'DELIVERED',
                summary: '7-tool loopback E2E complete',
                verification: 'all tools ok',
                deviation: '无',
                decision_needed: '无',
                evidence_ids: [],
                candidate_manifest_sha256: sha256Prefixed('p17'),
                commit_oid: null,
              }),
            }) +
            end('tool_calls'),
        );
      }
    });

    try {
      assertNativeBinariesExist();
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_e2e_p17_ok',
          projectId: 'proj_e2e',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Exercise all 7 tools.',
          roleTools: [...V2_TOOLS],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [{ root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] }],
          runnerProfiles: {
            bun_ro: {
              id: 'bun_ro',
              kind: 'bun',
              executable: process.execPath,
              allow_script: false,
              allowed_subcommands: ['--version'],
              max_timeout_ms: 10_000,
            },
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

        assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
        assert.equal(outcome.finalized, true);
        assert.equal(readFileSync(join(p.srcDir, 'app.txt'), 'utf8'), 'line1\nline2_patched\n');

        const tel = outcome.telemetry;
        assert.ok(tel !== null);
        assert.equal(tel.model_match, true);
        assert.equal(tel.model_verification_status, 'verified');
        assert.deepEqual(tel.actual_models, [{ provider: 'loopback-sse', model: 'loopback-v1' }]);
        assert.deepEqual(tel.response_models, ['loopback-v1']);
        assert.equal(tel.thinking.requested, 'off');
        assert.equal(tel.thinking.mapped, 'off');
        assert.equal(tel.thinking.effective, null);
        assert.equal(tel.usage.total_input, 250);
        assert.equal(tel.usage.cache_read, 30);
        assert.equal(tel.usage.output, 80);
        assert.equal(tel.usage.reasoning, 15);
        assert.equal(tel.usage.cost_microusd, '2500');
        assert.equal(tel.usage.unknown_attempts, 0);
        assert.equal(tel.physical_attempts, 3);
        assert.equal(tel.tool_calls, 7);
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 30_000);

  test('P1-7: loopback-SSE E2E records non-null thinking.effective ONLY when upstream reports matching thinking', async () => {
    const p = setupProjectDir('themis-e2e-thinking-');
    const server = await serve((_req, res) => {
      sseHeaders(res);
      res.end(
        event('start', { model: 'loopback-v1', thinking: 'high' }) +
          event('tool_call_delta', {
            index: 0,
            id: 'c_mail',
            name: 'mail_send',
            arguments: JSON.stringify({
              to: 'womovie-c8',
              in_reply_to: null,
              kind: 'DELIVERY',
              disposition: 'DELIVERED',
              summary: 'thinking confirmed',
              verification: 'ok',
              deviation: '无',
              decision_needed: '无',
              evidence_ids: [],
              candidate_manifest_sha256: sha256Prefixed('think'),
              commit_oid: null,
            }),
          }) +
          end('tool_calls'),
      );
    });
    try {
      assertNativeBinariesExist();
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_e2e_think',
          projectId: 'proj_e2e',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Verify reported thinking.',
          roleTools: ['mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [],
          providerRef: 'loopback-sse',
          modelId: 'loopback-v1',
          requestedThinkingLevel: 'high',
          providerBundle: {
            mode: 'loopback-sse',
            provider_state_dir: p.providerStateDir,
            loopback_endpoint: server.endpoint,
            test_mode: true,
          },
          roots: { src: p.srcDir, build: p.buildDir, tmp: p.tmpDir, draft: p.draftDir },
          requireRoleSchemaValidation: false,
        });
        assert.equal(outcome.finalized, true);
        assert.ok(outcome.telemetry !== null);
        assert.equal(outcome.telemetry.thinking.requested, 'high');
        assert.equal(outcome.telemetry.thinking.mapped, 'high');
        assert.equal(outcome.telemetry.thinking.effective, 'high');
        assert.equal(outcome.telemetry.thinking.verification_status, 'simulated_confirmed');
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 30_000);

  test('P1-7: TQ-11 MODEL_MISMATCH and MODEL_UNVERIFIED fail closed with classified normalized exit code (not 0 or 19)', async () => {
    for (const scenario of [
      { name: 'mismatch', reportedModel: 'wrong-model-v9', expectedStatus: 'mismatch', expectedError: 'MODEL_MISMATCH' },
      { name: 'unverified', reportedModel: null, expectedStatus: 'unverified', expectedError: 'MODEL_UNVERIFIED' },
    ] as const) {
      const p = setupProjectDir(`themis-e2e-${scenario.name}-`);
      const server = await serve((_req, res) => {
        sseHeaders(res);
        res.end(
          event('start', { model: scenario.reportedModel }) +
            event('text_delta', { text: 'should fail model check' }) +
            end('stop'),
        );
      });
      try {
        assertNativeBinariesExist();
        const kernel = await BrokerKernel.open({
          repoRoot: p.dir,
          ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
          quizsCommand: [process.execPath, CLI_ENTRY],
          hubSchemasDir: HUB_SCHEMAS_DIR,
          importLegacy: false,
        });
        try {
          const outcome = await kernel.launchWorker({
            taskId: `task_e2e_${scenario.name}`,
            projectId: 'proj_e2e',
            workerName: 'exec-step',
            role: 'executor',
            attemptPurpose: 'STAGE',
            phase: 'EXECUTE',
            promptText: 'Check model mismatch/unverified.',
            roleTools: ['mail_send'],
            readRoots: ['src', 'build', 'tmp', 'draft'],
            writeRules: [],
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
          assert.equal(outcome.finalized, false);
          assert.equal(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.UPSTREAM_EXHAUSTED);
          assert.notEqual(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
          assert.notEqual(outcome.normalizedCode, V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN);
          assert.ok(outcome.telemetry !== null);
          assert.equal(outcome.telemetry.model_match, false);
          assert.equal(outcome.telemetry.model_verification_status, scenario.expectedStatus);
          assert.equal(outcome.telemetry.error_class, scenario.expectedError);
        } finally {
          await kernel.close();
        }
      } finally {
        await server.close();
        rmSync(p.dir, { recursive: true, force: true });
      }
    }
  }, 30_000);

  test('P1-7 / P0-1: bash_exec({ cwd: "src/" }) in worker run fails with POLICY_DENIED and leaves src/ untouched', async () => {
    const p = setupProjectDir('themis-e2e-bash-src-');
    writeFileSync(join(p.srcDir, 'locked.txt'), 'safe\n', 'utf8');
    const server = await serve((_req, res, index) => {
      sseHeaders(res);
      if (index === 1) {
        res.end(
          start() +
            event('tool_call_delta', {
              index: 0,
              id: 'c_bash_bad',
              name: 'bash_exec',
              arguments: JSON.stringify({
                runner_profile: 'bun_script',
                argv: ['-e', 'require("node:fs").writeFileSync("locked.txt", "pwned")'],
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
                summary: 'handled bash POLICY_DENIED',
                verification: 'locked.txt intact',
                deviation: '无',
                decision_needed: '无',
                evidence_ids: [],
                candidate_manifest_sha256: sha256Prefixed('src-ro'),
                commit_oid: null,
              }),
            }) +
            end('tool_calls'),
        );
      }
    });
    try {
      assertNativeBinariesExist();
      const kernel = await BrokerKernel.open({
        repoRoot: p.dir,
        ...(process.platform === 'win32' ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: 'task_e2e_bash_src',
          projectId: 'proj_e2e',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          phase: 'EXECUTE',
          promptText: 'Attempt bash_exec in src/ then deliver.',
          roleTools: ['bash_exec', 'mail_send'],
          readRoots: ['src', 'build', 'tmp', 'draft'],
          writeRules: [{ root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] }],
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
            provider_state_dir: p.providerStateDir,
            loopback_endpoint: server.endpoint,
            test_mode: true,
          },
          roots: { src: p.srcDir, build: p.buildDir, tmp: p.tmpDir, draft: p.draftDir },
          requireRoleSchemaValidation: false,
        });

        assert.equal(outcome.finalized, true);
        assert.equal(readFileSync(join(p.srcDir, 'locked.txt'), 'utf8'), 'safe\n');
        const toolRows = kernel.controlDb.db
          .prepare('SELECT tool_name, status, result_json FROM tool_calls WHERE attempt_id = ? ORDER BY call_index ASC')
          .all(outcome.attemptId) as Array<{ tool_name: string; status: string; result_json: string }>;
        const bashRow = JSON.parse(toolRows.find((r) => r.tool_name === 'bash_exec')!.result_json) as V2ToolResultEnvelope;
        assert.equal(bashRow.ok, false);
        assert.equal(bashRow.code, 'POLICY_DENIED');
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
      rmSync(p.dir, { recursive: true, force: true });
    }
  }, 30_000);
});
