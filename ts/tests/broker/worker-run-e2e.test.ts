import { describe, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { V2_NORMALIZED_EXIT_CODES } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS } from '@themis/contracts/quizs/v2-tools';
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
});
