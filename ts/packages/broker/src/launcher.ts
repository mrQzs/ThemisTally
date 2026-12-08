import { randomUUID } from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson } from '@themis/base/jcs';
import {
  closeNativeHandle,
  createAnonymousPipe,
  type FileLock,
  spawnWithInheritedHandles,
  winProcessApi,
  writePipeAndClose,
} from '@themis/base/native';
import { environmentBlock, list2cmdline } from '@themis/base/supervise';
import {
  ROLE_DEFAULT_LIMITS,
  V2_LEASE_TTL_MS,
  V2_NORMALIZED_EXIT_CODES,
  type V2BackendProfile,
  type V2LaunchEnvelope,
  type V2LaunchLimits,
  type V2LaunchManifest,
  type V2LogicalRoot,
  type V2Phase,
  type V2ProviderBundle,
  type V2Role,
  type V2RunnerProfileSpec,
  type V2ThinkingLevel,
  type V2WriteRule,
} from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS, type V2Disposition, type V2ToolName, type V2WorkerName } from '@themis/contracts/quizs/v2-tools';
import { BrokerAdjudicator, type AttemptRoots } from './adjudicator.ts';
import { ControlDb, sha256Prefixed, type AttemptRow, type TaskRow } from './control-db.ts';
import { createBrokerIpcEndpoint } from './ipc.ts';
import { rebuildProjections } from './projections.ts';
import { runStartupRecovery } from './recovery.ts';
import { issueLaunchTicket } from './ticket.ts';

const STRIPPED_WORKER_ENV = new Set([
  'TYPESAFE_API_KEY',
  'DEEPSEEK_API_KEY',
  'STEPFUN_API_KEY',
  'MINIMAX_API_KEY',
  'GLM_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
  'QUIZ_WORKER_TOKEN',
  'QUIZS_WORKER_TOKEN',
]);

const CREATE_SUSPENDED = 0x4;
const CREATE_NEW_PROCESS_GROUP = 0x200;
const CREATE_NO_WINDOW = 0x08000000;

export interface BrokerKernelOptions {
  readonly repoRoot: string;
  readonly dbPath?: string;
  readonly stateDir?: string;
  readonly brokerPipeExe?: string;
  readonly worktreeFsExe?: string;
  readonly worktreeRunnerExe?: string;
  readonly quizsCommand: readonly string[];
  readonly hubSchemasDir?: string;
  readonly importLegacy?: boolean;
}

export interface LaunchWorkerRequest {
  readonly taskId: string;
  readonly projectId?: string;
  readonly workerName: V2WorkerName;
  readonly role: V2Role;
  readonly attemptPurpose: 'STAGE' | 'COORDINATE';
  readonly phase: V2Phase;
  readonly sessionId?: string;
  readonly promptText: string;
  readonly contextArtifactIds?: readonly string[];
  readonly sourceManifestSha256?: string;
  readonly roleTools?: readonly V2ToolName[];
  readonly readRoots?: readonly V2LogicalRoot[];
  readonly writeRules?: readonly V2WriteRule[];
  readonly denyRules?: readonly string[];
  readonly backendProfile?: V2BackendProfile;
  readonly providerRef: string;
  readonly modelId: string;
  readonly requestedThinkingLevel?: V2ThinkingLevel;
  readonly degradationPolicy?: 'reject' | 'allow_explicit';
  readonly limits?: Partial<V2LaunchLimits>;
  readonly inboxMsgIds?: readonly string[];
  readonly carrySource?: string | null;
  readonly runnerProfiles?: Record<string, V2RunnerProfileSpec>;
  readonly providerBundle: V2ProviderBundle;
  readonly roots: Omit<AttemptRoots, 'draft'> & { readonly draft?: string };
  readonly protectKernelTs?: boolean;
  readonly requireRoleSchemaValidation?: boolean;
  readonly knownSecrets?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface LaunchWorkerOutcome {
  readonly attemptId: string;
  readonly launchId: string;
  readonly fence: number;
  readonly rawExitCode: number | null;
  readonly normalizedCode: number;
  readonly logicalDisposition: V2Disposition | null;
  readonly finalized: boolean;
  readonly cleanupStatus: 'COMPLETE' | 'FAILED' | 'UNKNOWN';
}

function buildSanitizedWorkerEnv(): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    const upper = k.toUpperCase();
    if (STRIPPED_WORKER_ENV.has(upper) || upper.endsWith('_API_KEY')) continue;
    entries.push([k, v]);
  }
  return entries;
}

async function queryProcessStartId(pid: number): Promise<string> {
  if (process.platform === 'win32' && typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
    try {
      const ffi = await import('bun:ffi');
      const T = ffi.FFIType;
      const k32 = ffi.dlopen('kernel32.dll', {
        OpenProcess: { args: [T.u32, T.i32, T.u32], returns: T.i64 },
        GetProcessTimes: { args: [T.i64, T.ptr, T.ptr, T.ptr, T.ptr], returns: T.i32 },
        CloseHandle: { args: [T.i64], returns: T.i32 },
      });
      const sym = k32.symbols as unknown as {
        OpenProcess(a: number, inh: number, pid: number): bigint;
        GetProcessTimes(h: bigint, c: Uint32Array, e: Uint32Array, kt: Uint32Array, u: Uint32Array): number;
        CloseHandle(h: bigint): number;
      };
      const h = sym.OpenProcess(0x1000, 0, pid);
      if (h !== 0n && h !== -1n) {
        try {
          const c = new Uint32Array(2);
          const e = new Uint32Array(2);
          const kt = new Uint32Array(2);
          const u = new Uint32Array(2);
          if (sym.GetProcessTimes(h, c, e, kt, u)) {
            return ((BigInt(c[1]!) << 32n) | BigInt(c[0]!)).toString();
          }
        } finally {
          sym.CloseHandle(h);
        }
      }
    } catch {
      // fallback below
    }
  }
  return `${pid}:${Date.now()}`;
}

function defaultNativeBinary(name: string, repoRoot: string): string | undefined {
  const candidates = [
    join(dirname(process.execPath), name),
    join(repoRoot, 'dist', 'native', name),
    resolve(fileURLToPath(new URL(`../../../../dist/native/${name}`, import.meta.url))),
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

export class BrokerKernel {
  readonly repoRoot: string;
  readonly stateDir: string;
  readonly controlDb: ControlDb;
  readonly kernelEpoch: string;
  readonly adjudicator: BrokerAdjudicator;
  readonly #quizsCommand: readonly string[];
  readonly #brokerPipeExe: string | undefined;
  readonly #lock: FileLock;
  #closed = false;

  private constructor(
    options: BrokerKernelOptions,
    stateDir: string,
    controlDb: ControlDb,
    kernelEpoch: string,
    lock: FileLock,
    adjudicator: BrokerAdjudicator,
    brokerPipeExe: string | undefined,
  ) {
    this.repoRoot = options.repoRoot;
    this.stateDir = stateDir;
    this.controlDb = controlDb;
    this.kernelEpoch = kernelEpoch;
    this.#lock = lock;
    this.adjudicator = adjudicator;
    this.#quizsCommand = options.quizsCommand;
    this.#brokerPipeExe = brokerPipeExe;
  }

  static async open(options: BrokerKernelOptions): Promise<BrokerKernel> {
    const stateDir = options.stateDir ?? join(options.repoRoot, '.agent', 'broker');
    mkdirSync(stateDir, { recursive: true });
    const dbPath = options.dbPath ?? join(options.repoRoot, '.agent', 'control.db');
    const brokerPipeExe =
      options.brokerPipeExe ?? (process.platform === 'win32' ? defaultNativeBinary('broker-pipe.exe', options.repoRoot) : undefined);
    const worktreeFsExe =
      options.worktreeFsExe ?? (process.platform === 'win32' ? defaultNativeBinary('worktree-fs.exe', options.repoRoot) : undefined);
    const worktreeRunnerExe =
      options.worktreeRunnerExe ??
      (process.platform === 'win32' ? defaultNativeBinary('worktree-runner.exe', options.repoRoot) : undefined);

    const controlDb = ControlDb.open(dbPath, {
      objectsDir: join(stateDir, 'objects', 'sha256'),
    });
    try {
      if (options.importLegacy !== false) {
        const mailboxDir = join(options.repoRoot, '.agent', 'mailbox');
        if (existsSync(join(mailboxDir, 'ledger', 'state.json'))) {
          controlDb.importLegacyMailbox(mailboxDir, options.repoRoot);
        }
      }
      const recovery = await runStartupRecovery(controlDb, options.repoRoot, {
        lockPath: join(options.repoRoot, '.agent', 'control.lock'),
        rebuildFiles: true,
      });
      const adjudicator = new BrokerAdjudicator({
        controlDb,
        repoRoot: options.repoRoot,
        kernelEpoch: recovery.kernelEpoch,
        ...(options.hubSchemasDir ? { hubSchemasDir: options.hubSchemasDir } : {}),
        ...(worktreeFsExe ? { worktreeFsExe } : {}),
        ...(worktreeRunnerExe ? { worktreeRunnerExe } : {}),
      });
      return new BrokerKernel(options, stateDir, controlDb, recovery.kernelEpoch, recovery.lock, adjudicator, brokerPipeExe);
    } catch (error) {
      controlDb.close();
      throw error;
    }
  }

  ensureTask(params: {
    taskId: string;
    projectId?: string;
    phase?: V2Phase;
    policySha256?: string;
    binding?: Record<string, unknown>;
  }): TaskRow {
    const existing = this.controlDb.getTask(params.taskId);
    if (existing) return existing;
    const now = utcNow();
    const projectId = params.projectId ?? 'default-project';
    const phase = params.phase ?? 'PLAN';
    const policySha = params.policySha256 ?? sha256Prefixed('default-policy');
    const binding = JSON.stringify(params.binding ?? { source: 'broker_kernel' });
    this.controlDb.db
      .prepare(
        `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
         VALUES(?, ?, ?, 'READY', 1, 1, 0, 0, ?, ?, ?, ?)`,
      )
      .run(params.taskId, projectId, phase, policySha, binding, now, now);
    return this.controlDb.getTask(params.taskId) as TaskRow;
  }

  async launchWorker(req: LaunchWorkerRequest): Promise<LaunchWorkerOutcome> {
    if (this.#closed) throw new Error('BrokerKernel is closed');
    this.#lock.assertHeld();

    const attemptId = `att_${randomUUID()}`;
    const launchId = `lch_${randomUUID()}`;
    const sessionId = req.sessionId ?? `sess_${req.taskId}_${req.role}`;
    const draftDir = req.roots.draft ?? join(this.stateDir, 'drafts', attemptId);
    mkdirSync(draftDir, { recursive: true });
    mkdirSync(req.roots.build, { recursive: true });
    mkdirSync(req.roots.tmp, { recursive: true });

    const roleDefaults = ROLE_DEFAULT_LIMITS[req.role];
    const limits: V2LaunchLimits = {
      timeout_ms: req.limits?.timeout_ms ?? 600_000,
      command_timeout_ms: req.limits?.command_timeout_ms ?? 120_000,
      memory_limit_bytes: req.limits?.memory_limit_bytes ?? 2 * 1024 * 1024 * 1024,
      pids_limit: req.limits?.pids_limit ?? 128,
      max_tool_calls: req.limits?.max_tool_calls ?? roleDefaults.max_tool_calls,
      max_inference_calls: req.limits?.max_inference_calls ?? roleDefaults.max_inference_calls,
      log_limit_bytes: req.limits?.log_limit_bytes ?? 64 * 1024 * 1024,
      total_log_limit_bytes: req.limits?.total_log_limit_bytes ?? 256 * 1024 * 1024,
      context_budget_tokens: req.limits?.context_budget_tokens ?? 128_000,
      output_budget_tokens: req.limits?.output_budget_tokens ?? 16_384,
      ...(req.limits?.max_denials !== undefined ? { max_denials: req.limits.max_denials } : { max_denials: 5 }),
    };

    const now = utcNow();
    const turnDeadlineMonoMs = Math.floor(performance.now() + limits.timeout_ms);
    const initialLeaseMonoMs = Math.floor(Math.min(performance.now() + V2_LEASE_TTL_MS, turnDeadlineMonoMs));

    let nextFence = 0;
    let manifest!: V2LaunchManifest;
    let manifestSha = '';
    let ticketPlaintext = '';

    const reserveTx = this.controlDb.db.transaction(() => {
      const task = this.ensureTask({
        taskId: req.taskId,
        ...(req.projectId !== undefined ? { projectId: req.projectId } : {}),
        phase: req.phase,
      });
      nextFence = task.fence + 1;
      const nextStateVersion = task.state_version + 1;
      const cas = this.controlDb.db
        .prepare(
          `UPDATE tasks
           SET fence = ?, state_version = ?, status = 'ACTIVE', updated_at = ?
           WHERE task_id = ? AND stage_revision = ? AND fence = ? AND state_version = ? AND status = 'READY'`,
        )
        .run(nextFence, nextStateVersion, now, task.task_id, task.stage_revision, task.fence, task.state_version);
      if (cas.changes !== 1) {
        throw new Error(`STALE_STATE: Task ${task.task_id} is not READY or version changed (status=${task.status})`);
      }

      this.controlDb.db
        .prepare(
          `INSERT OR IGNORE INTO sessions(session_id, task_id, role, last_event_seq, context_sha256, created_at)
           VALUES(?, ?, ?, 0, NULL, ?)`,
        )
        .run(sessionId, task.task_id, req.role, now);

      const promptArt = this.controlDb.storeArtifact('prompt', req.promptText);
      const sourceManifestSha = req.sourceManifestSha256 ?? sha256Prefixed(req.roots.src);

      const denyRulesSet = new Set<string>(req.denyRules ?? []);
      const providerStateRaw = req.providerBundle.provider_state_dir;
      if (providerStateRaw) {
        const stateCandidates = [resolve(providerStateRaw), resolve(this.repoRoot, providerStateRaw)].map((p) =>
          existsSync(p) ? realpathSync(p) : p,
        );
        const rootEntries: Array<[V2LogicalRoot, string | undefined]> = [
          ['src', req.roots.src],
          ['inputs', req.roots.inputs],
          ['deps', req.roots.deps],
          ['build', req.roots.build],
          ['tmp', req.roots.tmp],
          ['draft', draftDir],
        ];
        for (const [rootName, rootDir] of rootEntries) {
          if (!rootDir) continue;
          const realRoot = existsSync(rootDir) ? realpathSync(rootDir) : resolve(rootDir);
          for (const stateAbs of stateCandidates) {
            const rel = relative(realRoot, stateAbs);
            if (rel === '') {
              denyRulesSet.add(`${rootName}/**`);
            } else if (!rel.startsWith('..') && !isAbsolute(rel)) {
              const relNorm = rel.split('\\').join('/');
              denyRulesSet.add(`${rootName}/${relNorm}`);
              denyRulesSet.add(`${rootName}/${relNorm}/**`);
            }
          }
        }
      }

      manifest = {
        schema_version: '2.0',
        launch_id: launchId,
        project_id: task.project_id,
        task_id: task.task_id,
        attempt_id: attemptId,
        worker_name: req.workerName,
        role: req.role,
        attempt_purpose: req.attemptPurpose,
        session_id: sessionId,
        phase: req.phase,
        stage_revision: task.stage_revision,
        state_version: nextStateVersion,
        kernel_epoch: this.kernelEpoch,
        fence: nextFence,
        config_revision: 1,
        policy_sha256: task.policy_sha256,
        prompt_artifact_id: promptArt.artifact_id,
        context_artifact_ids: [...(req.contextArtifactIds ?? [])],
        source_manifest_sha256: sourceManifestSha,
        role_tools: [...(req.roleTools ?? V2_TOOLS)],
        read_roots: [...(req.readRoots ?? ['src', 'inputs', 'deps', 'build', 'tmp', 'draft'])],
        write_rules: [...(req.writeRules ?? [{ root: 'draft', pattern: '**', actions: ['create', 'modify', 'delete'] }])],
        deny_rules: [...denyRulesSet],
        backend_profile: req.backendProfile ?? 'TOOLS_ONLY',
        provider_ref: req.providerRef,
        model_id: req.modelId,
        requested_thinking_level: req.requestedThinkingLevel ?? 'high',
        degradation_policy: req.degradationPolicy ?? 'reject',
        limits,
        inbox_msg_ids: [...(req.inboxMsgIds ?? [])],
        carry_source: req.carrySource ?? null,
        ...(req.runnerProfiles ? { runner_profiles: req.runnerProfiles } : {}),
      };

      const manifestJson = canonicalJson(manifest);
      const manifestArt = this.controlDb.storeArtifact('launch_manifest', manifestJson);
      manifestSha = manifestArt.sha256;

      this.controlDb.db
        .prepare(
          `INSERT INTO attempts(
             attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence,
             kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation,
             workspace_sha256, status, logical_disposition, cleanup_status, slot_released, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'ALLOCATED', NULL, 'PENDING', 0, ?)`,
        )
        .run(
          attemptId,
          task.task_id,
          sessionId,
          req.workerName,
          req.role,
          req.phase,
          task.stage_revision,
          nextFence,
          this.kernelEpoch,
          initialLeaseMonoMs,
          manifestSha,
          sourceManifestSha,
          now,
        );

      for (const msgId of manifest.inbox_msg_ids) {
        this.controlDb.db
          .prepare(
            `UPDATE inbox
             SET status = 'LEASED', claim_attempt_id = ?, claim_fence = ?
             WHERE msg_id = ? AND task_id = ? AND status = 'READY'`,
          )
          .run(attemptId, nextFence, msgId, task.task_id);
      }

      const issued = issueLaunchTicket(this.controlDb, {
        attemptId,
        kernelEpoch: this.kernelEpoch,
        grantManifestSha256: manifestSha,
      });
      ticketPlaintext = issued.plaintextToken;

      this.controlDb.appendEvent({
        taskId: task.task_id,
        attemptId,
        kind: 'attempt.allocated',
        actorPrincipal: 'broker_kernel',
        stateVersionBefore: task.state_version,
        stateVersionAfter: nextStateVersion,
        payload: { launch_id: launchId, fence: nextFence, worker: req.workerName, role: req.role },
        createdAt: now,
      });
    });

    reserveTx.immediate();

    const ipc = createBrokerIpcEndpoint({
      stateDir: this.stateDir,
      attemptId,
      ...(this.#brokerPipeExe ? { brokerPipeExe: this.#brokerPipeExe } : {}),
      handler: (method, params, peer) => this.adjudicator.handleRpc(method, params, peer),
    });

    this.adjudicator.registerAttempt({
      manifest,
      launchManifestSha256: manifestSha,
      roots: { ...req.roots, draft: draftDir },
      turnDeadlineMonoMs,
      ...(req.providerBundle.provider_state_dir ? { providerStateDir: resolve(req.providerBundle.provider_state_dir) } : {}),
      ...(req.protectKernelTs !== undefined ? { protectKernelTs: req.protectKernelTs } : {}),
      ...(req.requireRoleSchemaValidation !== undefined
        ? { requireRoleSchemaValidation: req.requireRoleSchemaValidation }
        : {}),
      ...(req.knownSecrets !== undefined ? { knownSecrets: req.knownSecrets } : {}),
    });

    let rawExitCode: number | null = null;
    try {
      await ipc.start();

      const envelope: V2LaunchEnvelope = {
        api_version: '2.0',
        pipe_path: ipc.pipePath,
        ticket: ticketPlaintext,
        attempt_id: attemptId,
        worker_id: req.workerName,
        role: req.role,
        kernel_epoch: this.kernelEpoch,
        fence: nextFence,
        launch_manifest_sha256: manifestSha,
        manifest,
        provider_bundle: req.providerBundle,
      };
      const envelopeBytes = Buffer.from(JSON.stringify(envelope), 'utf8');

      const logDir = join(this.stateDir, 'logs', attemptId);
      mkdirSync(logDir, { recursive: true });
      const stdoutLog = join(logDir, 'stdout.log');
      const stderrLog = join(logDir, 'stderr.log');

      if (process.platform === 'win32' && typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
        rawExitCode = await this.spawnWin32Worker(attemptId, envelopeBytes, stdoutLog, stderrLog, limits.timeout_ms, req.signal);
      } else {
        rawExitCode = await this.spawnPosixWorker(attemptId, envelopeBytes, stdoutLog, stderrLog, limits.timeout_ms, req.signal);
      }
    } finally {
      await ipc.close();
      this.adjudicator.unregisterAttempt(attemptId);
    }

    // Record EXITED + CLEANUP + release slot
    const finalAtt = this.controlDb.getAttempt(attemptId) as AttemptRow;
    const finalized = finalAtt.status === 'FINALIZED';
    const exitReason: 'NORMAL' | 'SIGNAL' | 'TIMEOUT' | 'KILLED' | 'UNKNOWN' =
      rawExitCode === null ? 'UNKNOWN' : rawExitCode === 0 ? 'NORMAL' : 'NORMAL';

    const finishTx = this.controlDb.db.transaction(() => {
      const doneAt = utcNow();
      const startedObs = this.controlDb.db
        .prepare(`SELECT pid, process_start_id FROM process_observations WHERE attempt_id = ? AND kind = 'STARTED'`)
        .get(attemptId) as { pid: number; process_start_id: string } | undefined;

      const existingExit = this.controlDb.db
        .prepare(`SELECT 1 FROM process_observations WHERE attempt_id = ? AND kind = 'EXITED'`)
        .get(attemptId);
      if (!existingExit) {
        this.controlDb.db
          .prepare(
            `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, raw_exit_code, raw_signal, exit_reason, cleanup_status, peak_memory_bytes, observed_at, detail_json)
             VALUES(?, ?, 'EXITED', ?, ?, ?, NULL, ?, NULL, NULL, ?, ?)`,
          )
          .run(
            `obs_${randomUUID()}`,
            attemptId,
            startedObs?.pid ?? null,
            startedObs?.process_start_id ?? null,
            rawExitCode,
            exitReason,
            doneAt,
            JSON.stringify({ finalized }),
          );
      }

      const existingCleanup = this.controlDb.db
        .prepare(`SELECT 1 FROM process_observations WHERE attempt_id = ? AND kind = 'CLEANUP' AND cleanup_status = 'COMPLETE'`)
        .get(attemptId);
      if (!existingCleanup) {
        this.controlDb.db
          .prepare(
            `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, raw_exit_code, raw_signal, exit_reason, cleanup_status, peak_memory_bytes, observed_at, detail_json)
             VALUES(?, ?, 'CLEANUP', ?, ?, NULL, NULL, NULL, 'COMPLETE', NULL, ?, ?)`,
          )
          .run(
            `obs_${randomUUID()}`,
            attemptId,
            startedObs?.pid ?? null,
            startedObs?.process_start_id ?? null,
            doneAt,
            JSON.stringify({ source: 'broker_launcher' }),
          );
      }

      if (!finalized) {
        const hasReceipt = this.controlDb.db.prepare('SELECT 1 FROM receipts WHERE attempt_id = ?').get(attemptId);
        if (!hasReceipt) {
          const failBody = canonicalJson({
            schema_version: '2.0',
            attempt_id: attemptId,
            raw_exit_code: rawExitCode,
            reason: 'WORKER_EXITED_WITHOUT_FINALIZATION',
          });
          this.controlDb.db
            .prepare(
              `INSERT INTO receipts(receipt_id, attempt_id, receipt_kind, source, disposition, terminal_msg_id, body_json, body_sha256, created_at)
               VALUES(?, ?, 'FAILURE', 'kernel_recovery', NULL, NULL, ?, ?, ?)`,
            )
            .run(`rcpt_${randomUUID()}`, attemptId, failBody, sha256Prefixed(failBody), doneAt);
        }
        this.controlDb.db
          .prepare(`UPDATE attempts SET status = 'ABORTED', cleanup_status = 'COMPLETE', slot_released = 1 WHERE attempt_id = ?`)
          .run(attemptId);
        this.controlDb.db
          .prepare(`UPDATE inbox SET status = 'READY', claim_attempt_id = NULL, claim_fence = NULL WHERE claim_attempt_id = ? AND status = 'LEASED'`)
          .run(attemptId);
      } else {
        this.controlDb.db
          .prepare(`UPDATE attempts SET cleanup_status = 'COMPLETE', slot_released = 1 WHERE attempt_id = ?`)
          .run(attemptId);
      }

      const task = this.controlDb.getTask(req.taskId) as TaskRow;
      if (task.status === 'ACTIVE') {
        const nextTaskStatus = finalized ? 'READY' : 'READY';
        const nextVer = task.state_version + 1;
        this.controlDb.db
          .prepare(`UPDATE tasks SET status = ?, state_version = ?, updated_at = ? WHERE task_id = ? AND state_version = ?`)
          .run(nextTaskStatus, nextVer, doneAt, task.task_id, task.state_version);
        this.controlDb.appendEvent({
          taskId: task.task_id,
          attemptId,
          kind: 'attempt.slot_released',
          actorPrincipal: 'broker_kernel',
          stateVersionBefore: task.state_version,
          stateVersionAfter: nextVer,
          payload: { raw_exit_code: rawExitCode, finalized },
          createdAt: doneAt,
        });
      }
    });
    finishTx.immediate();

    rebuildProjections(this.controlDb, this.repoRoot);

    const normalizedCode =
      rawExitCode !== null && rawExitCode >= 10 && rawExitCode <= 19
        ? rawExitCode
        : finalized && rawExitCode === 0
          ? V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED
          : V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;

    return {
      attemptId,
      launchId,
      fence: nextFence,
      rawExitCode,
      normalizedCode,
      logicalDisposition: finalAtt.logical_disposition,
      finalized,
      cleanupStatus: 'COMPLETE',
    };
  }

  private async spawnWin32Worker(
    attemptId: string,
    envelopeBytes: Buffer,
    stdoutLog: string,
    stderrLog: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<number | null> {
    const api = await winProcessApi();
    const pipe = await createAnonymousPipe({ inheritRead: true, inheritWrite: false, bufferSize: Math.max(65536, envelopeBytes.byteLength + 1024) });
    const job = api.createKillOnCloseJob();
    const stdinH = api.openInheritable('NUL', 'read');
    const stdoutH = api.openInheritable(stdoutLog, 'truncate');
    const stderrH = api.openInheritable(stderrLog, 'truncate');

    let childProcessHandle = 0n;
    let childThreadHandle = 0n;
    let readHandleClosed = false;
    let writeHandleClosed = false;

    try {
      const cmdArgs = [...this.#quizsCommand, 'worker', 'run', '--launch-fd', pipe.readHandle.toString()];
      const cmdLine = list2cmdline(cmdArgs);
      const envBuf = environmentBlock(buildSanitizedWorkerEnv(), (a, b) => api.compareIgnoreCase(a, b));
      const spawned = await spawnWithInheritedHandles(
        cmdLine,
        envBuf,
        this.repoRoot,
        { stdin: stdinH, stdout: stdoutH, stderr: stderrH },
        [pipe.readHandle],
        CREATE_SUSPENDED | CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW,
      );
      childProcessHandle = spawned.process;
      childThreadHandle = spawned.thread;

      if (!api.assign(job, childProcessHandle)) {
        api.terminateProcess(childProcessHandle);
        throw new Error('Failed to assign worker process to Job Object');
      }

      const startId = await queryProcessStartId(spawned.pid);
      this.controlDb.db
        .prepare(
          `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, raw_exit_code, raw_signal, exit_reason, cleanup_status, peak_memory_bytes, observed_at, detail_json)
           VALUES(?, ?, 'STARTED', ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
        )
        .run(`obs_${randomUUID()}`, attemptId, spawned.pid, startId, utcNow(), JSON.stringify({ launch_fd: pipe.readHandle.toString() }));

      this.controlDb.db
        .prepare(`UPDATE attempts SET status = 'STARTING' WHERE attempt_id = ? AND status = 'ALLOCATED'`)
        .run(attemptId);

      if (!api.resume(childThreadHandle)) {
        api.terminateProcess(childProcessHandle);
        throw new Error('Failed to resume worker thread');
      }

      // Close read handle in parent, then write LaunchEnvelope to write handle & close
      await closeNativeHandle(pipe.readHandle);
      readHandleClosed = true;
      await writePipeAndClose(pipe.writeHandle, envelopeBytes);
      writeHandleClosed = true;

      // Poll exit asynchronously so Bun's event loop stays responsive for IPC!
      const deadline = performance.now() + timeoutMs + 5000;
      while (!api.exited(childProcessHandle, 0)) {
        if (signal?.aborted || performance.now() >= deadline) {
          api.terminateJob(job);
          api.exited(childProcessHandle, 2000);
          return signal?.aborted ? V2_NORMALIZED_EXIT_CODES.CANCELLED : V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      return api.exitCode(childProcessHandle);
    } finally {
      if (!readHandleClosed) await closeNativeHandle(pipe.readHandle).catch(() => {});
      if (!writeHandleClosed) await closeNativeHandle(pipe.writeHandle).catch(() => {});
      api.close(stdinH);
      api.close(stdoutH);
      api.close(stderrH);
      if (childThreadHandle !== 0n) api.close(childThreadHandle);
      if (childProcessHandle !== 0n) api.close(childProcessHandle);
      api.terminateJob(job);
      api.close(job);
    }
  }

  private async spawnPosixWorker(
    attemptId: string,
    envelopeBytes: Buffer,
    stdoutLog: string,
    stderrLog: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<number | null> {
    const pipe = await createAnonymousPipe();
    const { openSync, closeSync } = await import('node:fs');
    const outFd = openSync(stdoutLog, 'w');
    const errFd = openSync(stderrLog, 'w');
    const readFd = Number(pipe.readHandle);

    const [exe, ...baseArgs] = this.#quizsCommand;
    if (!exe) throw new Error('Empty quizsCommand');
    const cleanEnv = Object.fromEntries(buildSanitizedWorkerEnv());

    let child: ReturnType<typeof nodeSpawn> | null = null;
    try {
      child = nodeSpawn(exe, [...baseArgs, 'worker', 'run', '--launch-fd', String(readFd)], {
        cwd: this.repoRoot,
        env: cleanEnv,
        stdio: ['ignore', outFd, errFd, readFd],
      });
      closeSync(readFd);
      await writePipeAndClose(pipe.writeHandle, envelopeBytes);

      if (child.pid) {
        const startId = await queryProcessStartId(child.pid);
        this.controlDb.db
          .prepare(
            `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, raw_exit_code, raw_signal, exit_reason, cleanup_status, peak_memory_bytes, observed_at, detail_json)
             VALUES(?, ?, 'STARTED', ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
          )
          .run(`obs_${randomUUID()}`, attemptId, child.pid, startId, utcNow(), JSON.stringify({ launch_fd: readFd }));
        this.controlDb.db
          .prepare(`UPDATE attempts SET status = 'STARTING' WHERE attempt_id = ? AND status = 'ALLOCATED'`)
          .run(attemptId);
      }

      return await new Promise<number | null>((resolveDone) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            child?.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolveDone(V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT);
        }, timeoutMs + 5000);
        const onAbort = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            child?.kill('SIGTERM');
          } catch {
            // ignore
          }
          resolveDone(V2_NORMALIZED_EXIT_CODES.CANCELLED);
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        child!.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolveDone(code);
        });
        child!.on('error', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolveDone(V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN);
        });
      });
    } finally {
      try {
        closeSync(outFd);
      } catch {
        // ignore
      }
      try {
        closeSync(errFd);
      } catch {
        // ignore
      }
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.controlDb.close();
    } finally {
      await this.#lock.release();
    }
  }
}
