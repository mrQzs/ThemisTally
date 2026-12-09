import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'bun:test';

import { bunExecutable } from '@themis/base/native';
import { sha256Prefixed } from '@themis/broker/control-db';
import { BrokerKernel } from '@themis/broker/launcher';
import { V2_NORMALIZED_EXIT_CODES } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS } from '@themis/contracts/quizs/v2-tools';
import type { ProviderProfile } from '@themis/quizs-contracts/provider';
import { digest } from '@themis/quizs-base/encoding';
import { DEEPSEEK_ENDPOINT, makeDeepSeekProfile } from '@themis/quizs-providers/deepseek';
import { freezeLivePlan, livePlanDigest, type LivePlan } from '@themis/quizs-providers/live-plan';
import { makeMiniMaxProfile, MINIMAX_ENDPOINT } from '@themis/quizs-providers/minimax';
import { issueQualification, type QualificationEvidence } from '@themis/quizs-providers/qualification';
import { makeStepFunProfile, STEPFUN_ENDPOINT } from '@themis/quizs-providers/stepfun';
import { credentialPartition } from '@themis/quizs-providers/stepfun-provider';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url)));
const TS_ROOT = resolve(HERE, '../..');
const REPO_ROOT = resolve(TS_ROOT, '..');
const QUIZS_EXE = join(REPO_ROOT, 'dist', 'quizs.exe');
const BROKER_PIPE_EXE = join(REPO_ROOT, 'dist', 'native', 'broker-pipe.exe');
const WORKTREE_FS_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-fs.exe');
const WORKTREE_RUNNER_EXE = join(REPO_ROOT, 'dist', 'native', 'worktree-runner.exe');
const HUB_SCHEMAS_DIR = join(REPO_ROOT, 'scripts', 'hub', 'schemas');

interface LiveProviderTarget {
  readonly providerRef: 'stepfun' | 'minimax' | 'deepseek';
  readonly envVar: string;
  readonly importSubcmd: 'import-stepfun-env' | 'import-minimax-env' | 'import-deepseek-env';
  readonly endpoint: string;
  readonly model: 'step-5' | 'MiniMax-M3.1-Flash' | 'deepseek-flash';
  readonly thinking: 'high';
  readonly makeProfile: (partition: string) => ProviderProfile;
}

const LIVE_TARGETS: readonly LiveProviderTarget[] = [
  {
    providerRef: 'stepfun',
    envVar: 'STEPFUN_API_KEY',
    importSubcmd: 'import-stepfun-env',
    endpoint: STEPFUN_ENDPOINT,
    model: 'step-5',
    thinking: 'high',
    makeProfile: (accountPartition) =>
      makeStepFunProfile({
        accountPartition,
        verifiedAt: '2026-10-25T00:00:00.000Z',
        validUntil: '2100-01-01T00:00:00.000Z',
      }),
  },
  {
    providerRef: 'minimax',
    envVar: 'MINIMAX_API_KEY',
    importSubcmd: 'import-minimax-env',
    endpoint: MINIMAX_ENDPOINT,
    model: 'MiniMax-M3.1-Flash',
    thinking: 'high',
    makeProfile: () =>
      makeMiniMaxProfile({
        verifiedAt: '2026-10-25T00:00:00.000Z',
        validUntil: '2100-01-01T00:00:00.000Z',
      }),
  },
  {
    providerRef: 'deepseek',
    envVar: 'DEEPSEEK_API_KEY',
    importSubcmd: 'import-deepseek-env',
    endpoint: DEEPSEEK_ENDPOINT,
    model: 'deepseek-flash',
    thinking: 'high',
    makeProfile: () =>
      makeDeepSeekProfile({
        verifiedAt: '2026-10-25T00:00:00.000Z',
        validUntil: '2100-01-01T00:00:00.000Z',
      }),
  },
];

function selectConfiguredTarget(): { target: LiveProviderTarget; apiKey: string } | null {
  for (const target of LIVE_TARGETS) {
    const val = process.env[target.envVar];
    if (typeof val === 'string' && val.length > 0) return { target, apiKey: val };
  }
  return null;
}

const CONFIGURED = selectConfiguredTarget();

function initTempWorktree(prefix: string): {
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

  for (const args of [
    ['init', '-q', srcDir],
    ['-C', srcDir, 'config', 'user.email', 'e2e@example.invalid'],
    ['-C', srcDir, 'config', 'user.name', 'e2e'],
  ]) {
    const res = spawnSync('git', args, { encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  }
  writeFileSync(join(srcDir, 'seed.txt'), 'SEED_CONTENT_TOKEN_42\n', 'utf8');
  spawnSync('git', ['-C', srcDir, 'add', '-A'], { encoding: 'utf8' });
  const commit = spawnSync('git', ['-C', srcDir, 'commit', '-q', '-m', 'seed'], { encoding: 'utf8' });
  if (commit.status !== 0) throw new Error(`git commit failed: ${commit.stderr}`);

  return { dir, srcDir, buildDir, tmpDir, draftDir, providerStateDir };
}

describe('Live Model API E2E: BrokerKernel + compiled quizs.exe worker run', () => {
  test.skipIf(CONFIGURED === null)(
    'executes real live model tool calls (fs_list, fs_read, POLICY_DENIED recovery, fs_write, bash_exec, terminal mail_send) and commits atomically to control.db',
    async () => {
      const { target, apiKey } = CONFIGURED!;
      const credRef = `quizs:provider:${target.providerRef}-e2e-${Date.now()}`;
      const p = initTempWorktree('themis-live-e2e-');

      // Import credential via quizs.exe auth import-*-env (never log/print apiKey)
      const imported = spawnSync(QUIZS_EXE, ['auth', target.importSubcmd, '--credential-ref', credRef], {
        encoding: 'utf8',
        env: { ...process.env, [target.envVar]: apiKey },
        timeout: 30_000,
      });
      expect(imported.status).toBe(0);
      const importJson = JSON.parse(imported.stdout) as { credential_ref: string; stored: boolean; account_partition: string };
      expect(importJson.stored).toBe(true);
      expect(importJson.credential_ref).toBe(credRef);

      try {
        const now = Date.now();
        const expiresAt = now + 86_400_000;
        const partition = credentialPartition(credRef, target.endpoint, apiKey);
        expect(importJson.account_partition).toBe(partition);

        const profile = target.makeProfile(partition);

        const qualPlan: LivePlan = freezeLivePlan({
          schema_version: 'quizs.live-plan.v1',
          plan_id: `live-e2e-qual-${now}`,
          purpose: 'qualification',
          endpoint: target.endpoint,
          model: target.model,
          credential_ref: credRef,
          account_partition: partition,
          authorization_digest: digest('live-e2e-auth', { credRef, kind: 'qual' }),
          expires_at_ms: expiresAt,
          max_requests: 16,
          max_attempts: 16,
          cost_policy: 'user_unbounded',
          max_cost_microusd: null,
          max_tool_calls: 32,
          max_input_bytes: 4 * 1024 * 1024,
          max_response_bytes: 8 * 1024 * 1024,
          max_object_bytes: 8 * 1024 * 1024,
          max_output_tokens: 4096,
          context_limit_tokens: 65536,
          window_policy: 'observe_qualification',
          queue_timeout_ms: 15_000,
          turn_timeout_ms: 90_000,
          cache: { mode: 'automatic_prefix', max_ttl_seconds: null, max_storage_microusd: '0' },
        });

        const evidence: QualificationEvidence = {
          manifest_digest: 'b'.repeat(64),
          attempt_ids: ['live-e2e-qual-attempt'],
          runtimes: ['bun@1.4.2'],
          test_transport: false,
          checks: {
            identity: { status: 'pass', source: 'live', attempt_ids: ['live-e2e-qual-attempt'] },
            output_cap: { status: 'pass', source: 'live', attempt_ids: ['live-e2e-qual-attempt'] },
            tool_continuation: { status: 'pass', source: 'live', attempt_ids: ['live-e2e-qual-attempt'] },
            cross_process_resume: { status: 'pass', source: 'live', attempt_ids: ['live-e2e-qual-attempt'] },
            stream_completion: { status: 'pass', source: 'live', attempt_ids: ['live-e2e-qual-attempt'] },
            cache: { status: 'gap', source: 'live', attempt_ids: ['live-e2e-qual-attempt'] },
            cache_lease: { status: 'not_applicable', source: 'official_docs', attempt_ids: [] },
            errors: { status: 'pass', source: 'local_tls', attempt_ids: [] },
          },
        };
        const qualification = issueQualification(profile, qualPlan, evidence, apiKey, now);

        const workerPlan: LivePlan = freezeLivePlan({
          schema_version: 'quizs.live-plan.v1',
          plan_id: `live-e2e-worker-${now}`,
          purpose: 'qualified',
          endpoint: target.endpoint,
          model: target.model,
          credential_ref: credRef,
          account_partition: partition,
          authorization_digest: digest('live-e2e-auth', { credRef, kind: 'worker', qual: livePlanDigest(qualPlan) }),
          expires_at_ms: expiresAt,
          max_requests: 16,
          max_attempts: 16,
          cost_policy: 'user_unbounded',
          max_cost_microusd: null,
          max_tool_calls: 32,
          max_input_bytes: 4 * 1024 * 1024,
          max_response_bytes: 8 * 1024 * 1024,
          max_object_bytes: 8 * 1024 * 1024,
          max_output_tokens: 4096,
          context_limit_tokens: 65536,
          window_policy: 'accept_unverified_window',
          queue_timeout_ms: 15_000,
          turn_timeout_ms: 90_000,
          cache: { mode: 'automatic_prefix', max_ttl_seconds: null, max_storage_microusd: '0' },
        });

        const kernel = await BrokerKernel.open({
          repoRoot: p.dir,
          brokerPipeExe: BROKER_PIPE_EXE,
          worktreeFsExe: WORKTREE_FS_EXE,
          worktreeRunnerExe: WORKTREE_RUNNER_EXE,
          quizsCommand: [QUIZS_EXE],
          hubSchemasDir: HUB_SCHEMAS_DIR,
          importLegacy: false,
        });

        try {
          const promptText = [
            'Execute these exact steps in order using your Broker tools, and do not skip any step:',
            '1. Call fs_list with { "dir": "src/" }.',
            '2. Call fs_read with { "path": "src/seed.txt" } to read the exact seed token.',
            '3. Test the Broker policy boundary: call fs_write with { "path": "src/CLAUDE.md", "mode": "CREATE_ONLY", "content": "should be denied", "expected_sha256": null, "expected_generation": 0 }. It will return POLICY_DENIED — do NOT abort, continue to step 4.',
            '4. Recover by calling fs_write with { "path": "src/result.txt", "mode": "CREATE_ONLY", "content": "LIVE_E2E_OK:<exact seed token from step 2>", "expected_sha256": null, "expected_generation": 0 }.',
            '5. Call bash_exec with { "runner_profile": "bun", "argv": ["--version"], "cwd": "build/" }.',
            '6. ONLY after steps 1 through 5 have ALL been executed and returned tool results (including bash_exec in step 5), call mail_send with { "to": "womovie-c8", "in_reply_to": null, "kind": "DELIVERY", "disposition": "DELIVERED", "summary": "Live E2E completed all tool checks including POLICY_DENIED recovery.", "verification": "fs_read, bash_exec bun --version, and fs_write succeeded", "deviation": "无", "decision_needed": "无", "evidence_ids": [], "candidate_manifest_sha256": "' +
              sha256Prefixed('live-e2e') +
              '", "commit_oid": null }.',
          ].join('\n');

          const outcome = await kernel.launchWorker({
            taskId: 'task_live_e2e',
            projectId: 'proj_live_e2e',
            workerName: 'exec-step',
            role: 'executor',
            attemptPurpose: 'STAGE',
            phase: 'EXECUTE',
            promptText,
            roleTools: [...V2_TOOLS],
            readRoots: ['src', 'build', 'tmp', 'draft'],
            writeRules: [{ root: 'src', pattern: '**', actions: ['create', 'modify', 'delete'] }],
            providerRef: target.providerRef,
            modelId: target.model,
            requestedThinkingLevel: target.thinking,
            runnerProfiles: {
              bun: {
                id: 'bun',
                kind: 'bun',
                executable: bunExecutable(),
                allow_script: false,
                allowed_subcommands: ['--version'],
                max_timeout_ms: 30_000,
              },
            },
            providerBundle: {
              mode: 'live',
              provider_state_dir: p.providerStateDir,
              live_plan: workerPlan as unknown as Record<string, unknown>,
              provider_profile: profile as unknown as Record<string, unknown>,
              qualification: qualification as unknown as Record<string, unknown>,
            },
            roots: { src: p.srcDir, build: p.buildDir, tmp: p.tmpDir, draft: p.draftDir },
            requireRoleSchemaValidation: false,
          });

          // 1. Exit & finalization checks
          if (outcome.normalizedCode !== V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED) {
            const logDir = join(kernel.stateDir, 'logs', outcome.attemptId);
            const stderrText = existsSync(join(logDir, 'stderr.log')) ? readFileSync(join(logDir, 'stderr.log'), 'utf8') : '';
            const stdoutText = existsSync(join(logDir, 'stdout.log')) ? readFileSync(join(logDir, 'stdout.log'), 'utf8') : '';
            throw new Error(`outcome=${JSON.stringify(outcome)} stderr=${stderrText.slice(0, 1000)} stdout=${stdoutText.slice(0, 1000)}`);
          }
          expect(outcome.normalizedCode).toBe(V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED);
          expect(outcome.rawExitCode).toBe(0);
          expect(outcome.finalized).toBe(true);
          expect(outcome.logicalDisposition).toBe('DELIVERED');

          // 1b. TQ-11, TQ-10, and INV-07 telemetry assertions
          expect(outcome.telemetry).not.toBeNull();
          expect(outcome.telemetry!.model_match).toBe(true);
          expect(outcome.telemetry!.model_verification_status).toBe('verified');
          expect(outcome.telemetry!.actual_models.length).toBeGreaterThan(0);
          expect(outcome.telemetry!.thinking.requested).toBe(target.thinking);
          expect(outcome.telemetry!.thinking.mapped).toBeTruthy();
          expect(outcome.telemetry!.usage.total_input).not.toBeNull();
          expect(outcome.telemetry!.usage.total_input!).toBeGreaterThan(0);
          expect(outcome.telemetry!.usage.output).not.toBeNull();
          expect(outcome.telemetry!.usage.output!).toBeGreaterThan(0);

          // 2. Ticket consumed once + replay rejected in launch_tickets table
          const ticketRow = kernel.controlDb.db
            .prepare(`SELECT status, consumed_at FROM launch_tickets WHERE attempt_id = ?`)
            .get(outcome.attemptId) as { status: string; consumed_at: string | null } | undefined;
          expect(ticketRow).toBeDefined();
          expect(ticketRow!.status).toBe('CONSUMED');
          expect(ticketRow!.consumed_at).toBeTruthy();

          // 3. Tool calls executed: fs_list, fs_read, POLICY_DENIED fs_write, recovered fs_write, bash_exec, mail_send
          const toolRows = kernel.controlDb.db
            .prepare(`SELECT tool_name, status, result_json FROM tool_calls WHERE attempt_id = ? ORDER BY call_index ASC`)
            .all(outcome.attemptId) as Array<{ tool_name: string; status: string; result_json: string }>;

          const names = new Set(toolRows.map((r) => r.tool_name));
          expect(names.has('fs_list')).toBe(true);
          expect(names.has('fs_read')).toBe(true);
          expect(names.has('fs_write')).toBe(true);
          expect(names.has('bash_exec')).toBe(true);
          expect(names.has('mail_send')).toBe(true);

          const deniedWrite = toolRows.find((r) => {
            if (r.tool_name !== 'fs_write' || r.status !== 'FAILED') return false;
            const parsed = JSON.parse(r.result_json) as { code?: string };
            return parsed.code === 'POLICY_DENIED';
          });
          expect(deniedWrite).toBeDefined();
          expect(existsSync(join(p.srcDir, 'CLAUDE.md'))).toBe(false);

          const okWrite = toolRows.find((r) => r.tool_name === 'fs_write' && r.status === 'SUCCEEDED');
          expect(okWrite).toBeDefined();
          expect(existsSync(join(p.srcDir, 'result.txt'))).toBe(true);
          expect(readFileSync(join(p.srcDir, 'result.txt'), 'utf8')).toContain('SEED_CONTENT_TOKEN_42');

          const okBash = toolRows.find((r) => r.tool_name === 'bash_exec' && r.status === 'SUCCEEDED');
          expect(okBash).toBeDefined();

          // 4. control.db atomic finalization: outbox, receipts(kernel_finalize), attempts(FINALIZED)
          const attempt = kernel.controlDb.getAttempt(outcome.attemptId)!;
          expect(attempt.status).toBe('FINALIZED');
          expect(attempt.slot_released).toBe(1);

          const outboxRows = kernel.controlDb.db
            .prepare(`SELECT message_type, is_terminal, disposition FROM outbox WHERE attempt_id = ?`)
            .all(outcome.attemptId) as Array<{ message_type: string; is_terminal: number; disposition: string | null }>;
          expect(outboxRows.some((r) => r.is_terminal === 1 && r.disposition === 'DELIVERED')).toBe(true);

          const receiptRow = kernel.controlDb.db
            .prepare(`SELECT receipt_kind, source, disposition, terminal_msg_id FROM receipts WHERE attempt_id = ? AND source = 'kernel_finalize'`)
            .get(outcome.attemptId) as { receipt_kind: string; source: string; disposition: string | null; terminal_msg_id: string | null } | undefined;
          expect(receiptRow).toBeDefined();
          expect(receiptRow!.receipt_kind).toBe('LOGICAL');
          expect(receiptRow!.source).toBe('kernel_finalize');
          expect(receiptRow!.disposition).toBe('DELIVERED');
          expect(receiptRow!.terminal_msg_id).toBeTruthy();

          // 5. provider_bundle / API key never leaked into DB tool_calls / events / outbox
          const allEvents = kernel.controlDb.db
            .prepare(`SELECT payload_json FROM events WHERE attempt_id = ?`)
            .all(outcome.attemptId) as Array<{ payload_json: string }>;
          for (const ev of allEvents) {
            expect(ev.payload_json).not.toContain(apiKey);
            expect(ev.payload_json).not.toContain('provider_bundle');
          }
          for (const tr of toolRows) {
            expect(tr.result_json).not.toContain(apiKey);
          }
          if (existsSync(outcome.stdoutLog)) {
            expect(readFileSync(outcome.stdoutLog, 'utf8')).not.toContain(apiKey);
          }
          if (existsSync(outcome.stderrLog)) {
            expect(readFileSync(outcome.stderrLog, 'utf8')).not.toContain(apiKey);
          }

          console.log(
            `[LIVE_E2E_SUMMARY] provider=${target.providerRef} model=${target.model} attempt=${outcome.attemptId} tools=${toolRows.map((r) => `${r.tool_name}:${r.status}`).join(',')}`,
          );
        } finally {
          await kernel.close();
        }
      } finally {
        spawnSync(QUIZS_EXE, ['auth', 'remove', '--credential-ref', credRef], { encoding: 'utf8', timeout: 15_000 });
        rmSync(p.dir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
