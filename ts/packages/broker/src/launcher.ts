import { randomUUID } from 'node:crypto';
import { spawn as nodeSpawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson, decodeUtf8, parseJson } from '@themis/base/jcs';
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
import { queryProcessStartId, runStartupRecovery } from './recovery.ts';
import { issueLaunchTicket } from './ticket.ts';

const STRIPPED_WORKER_ENV = new Set([
  'TYPESAFE_API_KEY',
  'DEEPSEEK_API_KEY',
  'STEPFUN_API_KEY',
  'MINIMAX_API_KEY',
  'GLM_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'CLAUDE_SETUP_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CODEX_OAUTH_TOKEN',
  'OPENAI_ACCESS_TOKEN',
  'OPENAI_REFRESH_TOKEN',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_OAUTH_TOKEN',
  'THEMIS_SETUP_TOKEN',
  'THEMIS_OAUTH_TOKEN',
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
  'QUIZ_WORKER_TOKEN',
  'QUIZS_WORKER_TOKEN',
]);

function isStrippedWorkerEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    STRIPPED_WORKER_ENV.has(upper) ||
    upper.endsWith('_API_KEY') ||
    upper.endsWith('_OAUTH_TOKEN') ||
    upper.endsWith('_SETUP_TOKEN') ||
    upper.endsWith('_ACCESS_TOKEN') ||
    upper.endsWith('_REFRESH_TOKEN') ||
    upper.endsWith('_AUTH_TOKEN')
  );
}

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
  readonly rebuildLegacyMailboxProjections?: boolean;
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
  readonly writeDenyRules?: readonly string[];
  readonly requireRoleSchemaValidation?: boolean;
  readonly knownSecrets?: readonly string[];
  readonly leaseTtlMs?: number;
  readonly signal?: AbortSignal;
}

export interface BrokerWorkerTelemetry {
  schema_version: '2.0';
  provider: string;
  requested_model: string;
  actual_models: Array<{ provider: string; model: string }>;
  response_models: string[];
  model_match: boolean;
  model_verification_status: 'verified' | 'unverified' | 'mismatch';
  thinking: {
    requested: string;
    mapped: string;
    effective: string | null;
    verification_status: 'mapped_only' | 'unknown' | 'simulated_confirmed' | 'provider_reported';
    mapping_rule_ref: string;
    degradation: { reason: string; policy: 'cap' } | null;
  };
  usage: {
    total_input: number | null;
    cache_read: number | null;
    cache_write: number | null;
    output: number | null;
    reasoning: number | null;
    cost_microusd: string | null;
    cost_source: 'simulated' | 'unknown';
    currency: 'USD';
    unknown_attempts: number;
  };
  physical_attempts: number;
  tool_calls: number;
  exit_code: number;
  stop_reason: string;
  error_class: string | null;
}

export type BrokerExitReason = 'NORMAL' | 'SIGNAL' | 'TIMEOUT' | 'KILLED' | 'UNKNOWN';
export type BrokerExitSubReason = 'LEASE_EXPIRED' | 'TURN_TIMEOUT' | 'CANCELLED' | 'NONZERO_EXIT' | 'PROCESS_ERROR';

export interface LaunchWorkerOutcome {
  readonly attemptId: string;
  readonly launchId: string;
  readonly fence: number;
  readonly rawExitCode: number | null;
  readonly rawSignal: string | null;
  readonly normalizedCode: number;
  readonly exitReason: BrokerExitReason;
  readonly subReason: BrokerExitSubReason | null;
  readonly leaseExpired: boolean;
  readonly logicalDisposition: V2Disposition | null;
  readonly finalized: boolean;
  readonly cleanupStatus: 'COMPLETE' | 'FAILED' | 'UNKNOWN';
  readonly stdoutLog: string;
  readonly stderrLog: string;
  readonly telemetry: BrokerWorkerTelemetry | null;
}

interface SpawnWorkerResult {
  readonly rawExitCode: number | null;
  readonly rawSignal: string | null;
  readonly terminatedBy: 'NONE' | 'LEASE_EXPIRED' | 'CANCELLED' | 'TURN_TIMEOUT' | 'PROCESS_ERROR';
}

type AbortableAdjudicator = BrokerAdjudicator & {
  abortAttempt?: (attemptId: string, reason: 'lease_expired' | 'cancelled' | 'shutdown') => void;
};

function collectKnownSecrets(extraSecrets?: readonly string[]): string[] {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(process.env)) {
    if (!v || v.length < 6) continue;
    if (isStrippedWorkerEnvName(k)) {
      out.add(v);
    }
  }
  if (extraSecrets) {
    for (const s of extraSecrets) {
      if (s && s.length >= 6) out.add(s);
    }
  }
  return [...out];
}

const LAUNCHER_OAUTH_TOKEN_RE_G =
  /(?:\bBearer\s+[A-Za-z0-9._~+/=-]{12,}|\bsk-ant-(?:oat|api)[A-Za-z0-9._-]{8,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|\b(?:themis_stub_(?:atok|rtok)|oauth_tok|setup_tok)_[A-Za-z0-9._-]{8,})/gi;
const LAUNCHER_OAUTH_JSON_FIELD_RE_G =
  /("(?:access_token|refresh_token|setup_token|id_token)"\s*:\s*")([^"]+)(")/gi;

function redactSecretsInText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) {
    if (out.includes(s)) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  out = out.replace(LAUNCHER_OAUTH_JSON_FIELD_RE_G, '$1[REDACTED]$3');
  out = out.replace(LAUNCHER_OAUTH_TOKEN_RE_G, '[REDACTED]');
  return out;
}

function appendRedactedErrorToStderr(stderrLog: string, error: unknown, secrets: readonly string[]): void {
  const rawMsg = error instanceof Error ? (error.stack ?? error.message) : String(error);
  const safeMsg = redactSecretsInText(rawMsg, secrets);
  try {
    appendFileSync(stderrLog, `${safeMsg}\n`, 'utf8');
  } catch {
    // ignore log write failure
  }
}

function redactSecretsDeep<T>(value: T, secrets: readonly string[]): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactSecretsInText(value, secrets) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => redactSecretsDeep(item, secrets)) as unknown as T;
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactSecretsDeep(v, secrets);
    }
    return out as T;
  }
  return value;
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asNullableString(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function normalizeThinkingVerificationStatus(
  v: unknown,
): BrokerWorkerTelemetry['thinking']['verification_status'] {
  if (v === 'mapped_only' || v === 'unknown' || v === 'simulated_confirmed' || v === 'provider_reported') {
    return v;
  }
  return 'unknown';
}

function normalizeModelVerificationStatus(
  v: unknown,
  modelMatch: boolean,
  hasActualModels: boolean,
): BrokerWorkerTelemetry['model_verification_status'] {
  if (v === 'verified' || v === 'unverified' || v === 'mismatch') return v;
  if (!hasActualModels) return 'unverified';
  return modelMatch ? 'verified' : 'mismatch';
}

function parseTelemetryFromStdoutLog(
  stdoutLogPath: string,
  req: LaunchWorkerRequest,
  secrets: readonly string[],
  fallbackExitCode: number,
  fallbackStopReason: string,
  fallbackErrorClass: string | null,
): BrokerWorkerTelemetry | null {
  if (!existsSync(stdoutLogPath)) return null;
  let text = '';
  try {
    text = decodeUtf8(readFileSync(stdoutLogPath));
  } catch {
    return null;
  }
  const providerResponses: Array<Record<string, unknown>> = [];
  let resultObj: Record<string, unknown> | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('{')) continue;
    let parsed: unknown;
    try {
      parsed = parseJson(trimmed);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    const obj = parsed as Record<string, unknown>;
    if (obj['type'] === 'provider_response') {
      providerResponses.push(obj);
    } else if (obj['type'] === 'result') {
      resultObj =
        obj['telemetry'] && typeof obj['telemetry'] === 'object' && !Array.isArray(obj['telemetry'])
          ? (obj['telemetry'] as Record<string, unknown>)
          : obj;
    }
  }

  if (resultObj !== null) {
    const provider = typeof resultObj['provider'] === 'string' ? resultObj['provider'] : req.providerRef;
    const requestedModel =
      typeof resultObj['requested_model'] === 'string' ? resultObj['requested_model'] : req.modelId;
    const rawActualModels = Array.isArray(resultObj['actual_models']) ? resultObj['actual_models'] : [];
    const actualModels = rawActualModels
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .map((item) => ({
        provider: typeof item['provider'] === 'string' ? item['provider'] : provider,
        model: typeof item['model'] === 'string' ? item['model'] : '',
      }))
      .filter((item) => item.model.length > 0);
    const responseModels = Array.isArray(resultObj['response_models'])
      ? resultObj['response_models'].filter((m): m is string => typeof m === 'string' && m.length > 0)
      : [...new Set(actualModels.map((m) => m.model))];
    const modelMatch =
      typeof resultObj['model_match'] === 'boolean'
        ? resultObj['model_match']
        : actualModels.length > 0 && actualModels.every((m) => m.model === requestedModel);
    const modelVerStatus = normalizeModelVerificationStatus(
      resultObj['model_verification_status'],
      modelMatch,
      actualModels.length > 0,
    );

    const rawThinking =
      resultObj['thinking'] && typeof resultObj['thinking'] === 'object' && !Array.isArray(resultObj['thinking'])
        ? (resultObj['thinking'] as Record<string, unknown>)
        : {};
    const rawDeg =
      rawThinking['degradation'] && typeof rawThinking['degradation'] === 'object' && !Array.isArray(rawThinking['degradation'])
        ? (rawThinking['degradation'] as Record<string, unknown>)
        : null;
    const rawUsage =
      resultObj['usage'] && typeof resultObj['usage'] === 'object' && !Array.isArray(resultObj['usage'])
        ? (resultObj['usage'] as Record<string, unknown>)
        : {};

    const normalized: BrokerWorkerTelemetry = {
      schema_version: '2.0',
      provider,
      requested_model: requestedModel,
      actual_models: actualModels,
      response_models: responseModels,
      model_match: modelMatch,
      model_verification_status: modelVerStatus,
      thinking: {
        requested:
          typeof rawThinking['requested'] === 'string'
            ? rawThinking['requested']
            : (req.requestedThinkingLevel ?? 'high'),
        mapped:
          typeof rawThinking['mapped'] === 'string' ? rawThinking['mapped'] : (req.requestedThinkingLevel ?? 'high'),
        effective: asNullableString(rawThinking['effective']),
        verification_status: normalizeThinkingVerificationStatus(rawThinking['verification_status']),
        mapping_rule_ref:
          typeof rawThinking['mapping_rule_ref'] === 'string' ? rawThinking['mapping_rule_ref'] : 'unknown',
        degradation:
          rawDeg && typeof rawDeg['reason'] === 'string'
            ? { reason: rawDeg['reason'], policy: 'cap' }
            : null,
      },
      usage: {
        total_input: asNullableNumber(rawUsage['total_input']),
        cache_read: asNullableNumber(rawUsage['cache_read']),
        cache_write: asNullableNumber(rawUsage['cache_write']),
        output: asNullableNumber(rawUsage['output']),
        reasoning: asNullableNumber(rawUsage['reasoning']),
        cost_microusd:
          typeof rawUsage['cost_microusd'] === 'string'
            ? rawUsage['cost_microusd']
            : typeof rawUsage['cost_microusd'] === 'number' && Number.isFinite(rawUsage['cost_microusd'])
              ? String(Math.trunc(rawUsage['cost_microusd']))
              : null,
        cost_source: rawUsage['cost_source'] === 'simulated' ? 'simulated' : 'unknown',
        currency: 'USD',
        unknown_attempts:
          typeof rawUsage['unknown_attempts'] === 'number' && Number.isFinite(rawUsage['unknown_attempts'])
            ? rawUsage['unknown_attempts']
            : 0,
      },
      physical_attempts:
        typeof resultObj['physical_attempts'] === 'number' && Number.isFinite(resultObj['physical_attempts'])
          ? resultObj['physical_attempts']
          : providerResponses.length,
      tool_calls:
        typeof resultObj['tool_calls'] === 'number' && Number.isFinite(resultObj['tool_calls'])
          ? resultObj['tool_calls']
          : 0,
      exit_code:
        typeof resultObj['exit_code'] === 'number' && Number.isFinite(resultObj['exit_code'])
          ? resultObj['exit_code']
          : fallbackExitCode,
      stop_reason:
        typeof resultObj['stop_reason'] === 'string' ? resultObj['stop_reason'] : fallbackStopReason,
      error_class: asNullableString(resultObj['error_class']) ?? fallbackErrorClass,
    };
    return redactSecretsDeep(normalized, secrets);
  }

  if (providerResponses.length === 0) return null;

  const responseModels: string[] = [];
  let allMatched = true;
  let lastThinking: Record<string, unknown> | null = null;
  let totalInput: number | null = null;
  let cacheRead: number | null = null;
  let cacheWrite: number | null = null;
  let output: number | null = null;
  let reasoning: number | null = null;
  let costMicroUsdSum: bigint | null = null;
  let unknownAttempts = 0;

  for (const pr of providerResponses) {
    const actualModel = typeof pr['actual_model'] === 'string' ? pr['actual_model'] : null;
    if (actualModel && !responseModels.includes(actualModel)) {
      responseModels.push(actualModel);
    }
    if (pr['model_match'] !== true || !actualModel || actualModel !== req.modelId) {
      allMatched = false;
    }
    if (pr['thinking'] && typeof pr['thinking'] === 'object' && !Array.isArray(pr['thinking'])) {
      lastThinking = pr['thinking'] as Record<string, unknown>;
    }
    const u =
      pr['usage_observation'] && typeof pr['usage_observation'] === 'object' && !Array.isArray(pr['usage_observation'])
        ? (pr['usage_observation'] as Record<string, unknown>)
        : null;
    const inVal = u ? asNullableNumber(u['total_input']) : null;
    if (inVal === null) {
      unknownAttempts++;
    } else {
      totalInput = (totalInput ?? 0) + inVal;
      const cr = asNullableNumber(u?.['cache_read']);
      if (cr !== null) cacheRead = (cacheRead ?? 0) + cr;
      const cw = asNullableNumber(u?.['cache_write']);
      if (cw !== null) cacheWrite = (cacheWrite ?? 0) + cw;
      const outVal = asNullableNumber(u?.['output']);
      if (outVal !== null) output = (output ?? 0) + outVal;
      const reasVal = asNullableNumber(u?.['reasoning']);
      if (reasVal !== null) reasoning = (reasoning ?? 0) + reasVal;
      const rawCost = u?.['cost_microusd'];
      if (typeof rawCost === 'string' && /^-?[0-9]+$/.test(rawCost)) {
        costMicroUsdSum = (costMicroUsdSum ?? 0n) + BigInt(rawCost);
      } else if (typeof rawCost === 'number' && Number.isFinite(rawCost)) {
        costMicroUsdSum = (costMicroUsdSum ?? 0n) + BigInt(Math.trunc(rawCost));
      }
    }
  }

  const actualModels = responseModels.map((model) => ({ provider: req.providerRef, model }));
  const modelMatch = responseModels.length > 0 && allMatched;
  const synthesized: BrokerWorkerTelemetry = {
    schema_version: '2.0',
    provider: req.providerRef,
    requested_model: req.modelId,
    actual_models: actualModels,
    response_models: responseModels,
    model_match: modelMatch,
    model_verification_status: responseModels.length === 0 ? 'unverified' : modelMatch ? 'verified' : 'mismatch',
    thinking: {
      requested:
        lastThinking && typeof lastThinking['requested'] === 'string'
          ? lastThinking['requested']
          : (req.requestedThinkingLevel ?? 'high'),
      mapped:
        lastThinking && typeof lastThinking['mapped'] === 'string'
          ? lastThinking['mapped']
          : (req.requestedThinkingLevel ?? 'high'),
      effective: lastThinking ? asNullableString(lastThinking['effective']) : null,
      verification_status: normalizeThinkingVerificationStatus(lastThinking?.['verification_status']),
      mapping_rule_ref:
        lastThinking && typeof lastThinking['mapping_rule_ref'] === 'string'
          ? lastThinking['mapping_rule_ref']
          : 'unknown',
      degradation: null,
    },
    usage: {
      total_input: totalInput,
      cache_read: cacheRead,
      cache_write: cacheWrite,
      output,
      reasoning,
      cost_microusd: costMicroUsdSum !== null ? costMicroUsdSum.toString() : null,
      cost_source: 'unknown',
      currency: 'USD',
      unknown_attempts: unknownAttempts,
    },
    physical_attempts: providerResponses.length,
    tool_calls: 0,
    exit_code: fallbackExitCode,
    stop_reason: fallbackStopReason,
    error_class: fallbackErrorClass,
  };
  return redactSecretsDeep(synthesized, secrets);
}

function sleepInterruptible(ms: number, signals: readonly (AbortSignal | undefined)[]): Promise<void> {
  for (const s of signals) {
    if (s?.aborted) return Promise.resolve();
  }
  return new Promise<void>((resolveSleep) => {
    let settled = false;
    const cleanup = () => {
      for (const s of signals) {
        s?.removeEventListener('abort', onAbort);
      }
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolveSleep();
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolveSleep();
    }, ms);
    for (const s of signals) {
      s?.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function buildSanitizedWorkerEnv(): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (isStrippedWorkerEnvName(k)) continue;
    entries.push([k, v]);
  }
  return entries;
}

async function trySetCloseOnExec(fd: number): Promise<void> {
  if (process.platform === 'win32' || fd < 0 || typeof (globalThis as { Bun?: unknown }).Bun === 'undefined') {
    return;
  }
  try {
    const ffi = await import('bun:ffi');
    const T = ffi.FFIType;
    const libs = process.platform === 'darwin' ? ['libc.dylib', 'libSystem.B.dylib'] : ['libc.so.6', 'libc.so'];
    // FIOCLEX takes no variadic third argument, avoiding arm64 Darwin variadic ABI mismatch.
    const fioclex = process.platform === 'darwin' ? 0x20006601n : 0x5451n;
    for (const lib of libs) {
      try {
        const libc = ffi.dlopen(lib, {
          ioctl: { args: [T.i32, T.i64], returns: T.i32 },
        });
        try {
          const sym = libc.symbols as unknown as { ioctl(fd: number, req: bigint): number };
          sym.ioctl(fd, fioclex);
        } finally {
          libc.close();
        }
        return;
      } catch {
        // try next libc name
      }
    }
  } catch {
    // best-effort
  }
}

function defaultNativeBinary(name: string, repoRoot: string): string | undefined {
  const candidates = [
    join(dirname(process.execPath), name),
    join(dirname(process.execPath), 'service', name),
    join(dirname(process.execPath), 'native', name),
    join(repoRoot, 'scripts', name),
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
  readonly #rebuildLegacyMailboxProjections: boolean;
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
    this.#rebuildLegacyMailboxProjections = options.rebuildLegacyMailboxProjections ?? true;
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
        rebuildLegacyMailboxProjections: options.rebuildLegacyMailboxProjections ?? true,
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

  reopenTaskIfWaitingOrBlocked(taskId: string, actorPrincipal = 'broker_kernel'): TaskRow {
    const { task } = this.controlDb.transitionTaskStatus({
      taskId,
      fromStatuses: ['WAITING_INPUT', 'BLOCKED'],
      toStatus: 'READY',
      actorPrincipal,
      eventKind: 'task.reopened',
    });
    return task;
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
    const leaseTtlMs = Math.max(100, req.leaseTtlMs ?? V2_LEASE_TTL_MS);
    const initialLeaseMonoMs = Math.floor(Math.min(performance.now() + leaseTtlMs, turnDeadlineMonoMs));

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
      ...(req.writeDenyRules !== undefined ? { writeDenyRules: req.writeDenyRules } : {}),
      ...(req.requireRoleSchemaValidation !== undefined
        ? { requireRoleSchemaValidation: req.requireRoleSchemaValidation }
        : {}),
      ...(req.knownSecrets !== undefined ? { knownSecrets: req.knownSecrets } : {}),
    });

    const logDir = join(this.stateDir, 'logs', attemptId);
    mkdirSync(logDir, { recursive: true });
    const stdoutLog = join(logDir, 'stdout.log');
    const stderrLog = join(logDir, 'stderr.log');

    const leaseWatchdogController = new AbortController();
    let leaseExpired = false;
    let watchdogChecking = false;

    const onReqAbort = () => {
      if (!leaseExpired) {
        (this.adjudicator as AbortableAdjudicator).abortAttempt?.(attemptId, 'cancelled');
      }
    };
    if (req.signal?.aborted) {
      onReqAbort();
    } else {
      req.signal?.addEventListener('abort', onReqAbort, { once: true });
    }

    let watchdogTimer: ReturnType<typeof setInterval> | null = null;
    const stopWatchdog = (): void => {
      if (watchdogTimer !== null) {
        clearInterval(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const checkLease = () => {
      if (watchdogChecking || leaseExpired || leaseWatchdogController.signal.aborted || req.signal?.aborted) {
        return;
      }
      if (!this.controlDb.db.open) {
        stopWatchdog();
        return;
      }
      watchdogChecking = true;
      try {
        const nowMono = Math.floor(performance.now());
        const attRow = this.controlDb.db
          .prepare(`SELECT status, lease_deadline_mono_ms FROM attempts WHERE attempt_id = ?`)
          .get(attemptId) as { status: AttemptRow['status']; lease_deadline_mono_ms: number } | undefined;
        if (!attRow || (attRow.status !== 'ALLOCATED' && attRow.status !== 'STARTING' && attRow.status !== 'RUNNING')) {
          return;
        }
        // Only trigger lease_expired when the lease deadline precedes turnDeadlineMonoMs;
        // when timeout_ms <= leaseTtlMs, lease_deadline_mono_ms === turnDeadlineMonoMs and turn timeout handles deadline.
        const isTrueLeaseExpiry =
          attRow.lease_deadline_mono_ms < turnDeadlineMonoMs && nowMono >= attRow.lease_deadline_mono_ms;
        if (!isTrueLeaseExpiry) {
          return;
        }
        const expiredRes = this.controlDb.expireAttemptLease({
          attemptId,
          nowMonoMs: nowMono,
          actorPrincipal: 'broker_kernel',
        });
        if (expiredRes.expired) {
          leaseExpired = true;
          (this.adjudicator as AbortableAdjudicator).abortAttempt?.(attemptId, 'lease_expired');
          leaseWatchdogController.abort('lease_expired');
        }
      } catch (err) {
        if (!this.controlDb.db.open || (err instanceof Error && /closed database/i.test(err.message))) {
          stopWatchdog();
          return;
        }
        throw err;
      } finally {
        watchdogChecking = false;
      }
    };

    const watchdogIntervalMs = Math.max(25, Math.min(250, Math.floor(leaseTtlMs / 4)));
    watchdogTimer = setInterval(checkLease, watchdogIntervalMs);
    watchdogTimer.unref?.();

    const secrets = collectKnownSecrets(req.knownSecrets);
    const errorSecrets = ticketPlaintext.length >= 6 ? [...secrets, ticketPlaintext] : secrets;

    let spawnResult: SpawnWorkerResult = {
      rawExitCode: null,
      rawSignal: null,
      terminatedBy: 'PROCESS_ERROR',
    };
    try {
      await ipc.start();

      if (req.signal?.aborted) {
        spawnResult = { rawExitCode: null, rawSignal: null, terminatedBy: 'CANCELLED' };
      } else if (leaseWatchdogController.signal.aborted) {
        spawnResult = { rawExitCode: null, rawSignal: null, terminatedBy: 'LEASE_EXPIRED' };
      } else {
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

        if (process.platform === 'win32' && typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined') {
          spawnResult = await this.spawnWin32Worker(
            attemptId,
            envelopeBytes,
            stdoutLog,
            stderrLog,
            limits.timeout_ms,
            leaseWatchdogController.signal,
            req.signal,
            errorSecrets,
          );
        } else {
          spawnResult = await this.spawnPosixWorker(
            attemptId,
            envelopeBytes,
            stdoutLog,
            stderrLog,
            limits.timeout_ms,
            leaseWatchdogController.signal,
            req.signal,
            errorSecrets,
          );
        }
      }
    } catch (error) {
      appendRedactedErrorToStderr(stderrLog, error, errorSecrets);
      spawnResult = {
        rawExitCode: null,
        rawSignal: null,
        terminatedBy: 'PROCESS_ERROR',
      };
    } finally {
      stopWatchdog();
      req.signal?.removeEventListener('abort', onReqAbort);
      if ((req.signal?.aborted || spawnResult.terminatedBy === 'CANCELLED') && !leaseExpired) {
        (this.adjudicator as AbortableAdjudicator).abortAttempt?.(attemptId, 'cancelled');
      }
      await ipc.close();
      this.adjudicator.unregisterAttempt(attemptId);
    }

    // Record EXITED + CLEANUP + release slot
    const finalAtt = this.controlDb.getAttempt(attemptId) as AttemptRow;
    const finalized = finalAtt.status === 'FINALIZED';
    const rawExitCode = spawnResult.rawExitCode;
    const rawSignal = spawnResult.rawSignal;
    const effectiveTerminator = leaseExpired ? 'LEASE_EXPIRED' : spawnResult.terminatedBy;

    let exitReason: BrokerExitReason;
    let subReason: BrokerExitSubReason | null;
    let normalizedCode: number;

    if (effectiveTerminator === 'LEASE_EXPIRED') {
      exitReason = 'TIMEOUT';
      subReason = 'LEASE_EXPIRED';
      normalizedCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
    } else if (effectiveTerminator === 'CANCELLED') {
      exitReason = 'KILLED';
      subReason = 'CANCELLED';
      normalizedCode = V2_NORMALIZED_EXIT_CODES.CANCELLED;
    } else if (effectiveTerminator === 'TURN_TIMEOUT') {
      exitReason = 'TIMEOUT';
      subReason = 'TURN_TIMEOUT';
      normalizedCode = V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT;
    } else if (effectiveTerminator === 'PROCESS_ERROR' || (rawExitCode === null && rawSignal === null)) {
      exitReason = 'UNKNOWN';
      subReason = 'PROCESS_ERROR';
      normalizedCode = V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
    } else if (rawExitCode === null && rawSignal !== null) {
      exitReason = 'SIGNAL';
      subReason = null;
      normalizedCode = V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
    } else {
      exitReason = 'NORMAL';
      subReason = rawExitCode === 0 ? null : 'NONZERO_EXIT';
      normalizedCode =
        rawExitCode !== null && rawExitCode >= 10 && rawExitCode <= 19
          ? rawExitCode
          : finalized && rawExitCode === 0
            ? V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED
            : V2_NORMALIZED_EXIT_CODES.INTERNAL_OR_UNKNOWN;
    }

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
             VALUES(?, ?, 'EXITED', ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
          )
          .run(
            `obs_${randomUUID()}`,
            attemptId,
            startedObs?.pid ?? null,
            startedObs?.process_start_id ?? null,
            rawExitCode,
            rawSignal,
            exitReason,
            doneAt,
            JSON.stringify({
              finalized,
              normalized_code: normalizedCode,
              sub_reason: subReason,
              lease_expired: leaseExpired,
              ...(rawSignal !== null ? { raw_signal: rawSignal } : {}),
            }),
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
            raw_signal: rawSignal,
            exit_reason: exitReason,
            sub_reason: subReason,
            lease_expired: leaseExpired,
            reason:
              subReason === 'LEASE_EXPIRED'
                ? 'LEASE_EXPIRED'
                : subReason === 'CANCELLED'
                  ? 'CANCELLED'
                  : subReason === 'TURN_TIMEOUT'
                    ? 'TURN_TIMEOUT'
                    : subReason === 'PROCESS_ERROR'
                      ? 'PROCESS_ERROR'
                      : 'WORKER_EXITED_WITHOUT_FINALIZATION',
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

      this.controlDb.db
        .prepare(`UPDATE launch_tickets SET status = 'REVOKED' WHERE attempt_id = ? AND status = 'ISSUED'`)
        .run(attemptId);

      const task = this.controlDb.getTask(req.taskId) as TaskRow;
      if (task.status === 'ACTIVE') {
        const nextTaskStatus = 'READY';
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
          payload: {
            raw_exit_code: rawExitCode,
            raw_signal: rawSignal,
            normalized_code: normalizedCode,
            exit_reason: exitReason,
            sub_reason: subReason,
            lease_expired: leaseExpired,
            finalized,
          },
          createdAt: doneAt,
        });
      }
    });
    finishTx.immediate();

    rebuildProjections(this.controlDb, this.repoRoot, {
      rebuildLegacyMailboxProjections: this.#rebuildLegacyMailboxProjections,
    });

    const telemetry = parseTelemetryFromStdoutLog(
      stdoutLog,
      req,
      secrets,
      normalizedCode,
      finalized ? 'stop' : (subReason?.toLowerCase() ?? exitReason.toLowerCase()),
      finalized ? null : (subReason ?? exitReason),
    );

    const refreshedAtt = this.controlDb.getAttempt(attemptId) ?? finalAtt;

    return {
      attemptId,
      launchId,
      fence: refreshedAtt.fence,
      rawExitCode,
      rawSignal,
      normalizedCode,
      exitReason,
      subReason,
      leaseExpired,
      logicalDisposition: refreshedAtt.logical_disposition,
      finalized,
      cleanupStatus: 'COMPLETE',
      stdoutLog,
      stderrLog,
      telemetry,
    };
  }

  private async spawnWin32Worker(
    attemptId: string,
    envelopeBytes: Buffer,
    stdoutLog: string,
    stderrLog: string,
    timeoutMs: number,
    leaseSignal: AbortSignal,
    cancelSignal?: AbortSignal,
    secrets: readonly string[] = [],
  ): Promise<SpawnWorkerResult> {
    let api: Awaited<ReturnType<typeof winProcessApi>> | null = null;
    let pipe: { readHandle: bigint; writeHandle: bigint } | null = null;
    let job = 0n;
    let stdinH = 0n;
    let stdoutH = 0n;
    let stderrH = 0n;
    let childProcessHandle = 0n;
    let childThreadHandle = 0n;
    let readHandleClosed = false;
    let writeHandleClosed = false;
    let spawnError: unknown = null;

    const readExitCodeSafe = (): number | null => {
      if (!api || childProcessHandle === 0n || childProcessHandle === -1n) return null;
      try {
        return api.exitCode(childProcessHandle);
      } catch {
        return null;
      }
    };

    try {
      if (this.#quizsCommand.length === 0 || !this.#quizsCommand[0]) {
        throw new Error('Empty quizsCommand');
      }
      api = await winProcessApi();
      pipe = await createAnonymousPipe({
        inheritRead: true,
        inheritWrite: false,
        bufferSize: Math.max(65536, envelopeBytes.byteLength + 1024),
      });
      job = api.createKillOnCloseJob();
      stdinH = api.openInheritable('NUL', 'read');
      stdoutH = api.openInheritable(stdoutLog, 'truncate');
      stderrH = api.openInheritable(stderrLog, 'truncate');

      const cmdArgs = [...this.#quizsCommand, 'worker', 'run', '--launch-fd', pipe.readHandle.toString()];
      const cmdLine = list2cmdline(cmdArgs);
      const envBuf = environmentBlock(buildSanitizedWorkerEnv(), (a, b) => api!.compareIgnoreCase(a, b));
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
      try {
        await closeNativeHandle(pipe.readHandle);
      } finally {
        readHandleClosed = true;
      }
      try {
        await writePipeAndClose(pipe.writeHandle, envelopeBytes);
      } finally {
        writeHandleClosed = true;
      }

      // Poll exit asynchronously so Bun's event loop stays responsive for IPC and lease watchdog!
      const deadline = performance.now() + timeoutMs + 5000;
      while (!api.exited(childProcessHandle, 0)) {
        if (leaseSignal.aborted) {
          api.terminateJob(job);
          const exited = api.exited(childProcessHandle, 2000);
          return {
            rawExitCode: exited ? readExitCodeSafe() : null,
            rawSignal: null,
            terminatedBy: 'LEASE_EXPIRED',
          };
        }
        if (cancelSignal?.aborted) {
          (this.adjudicator as AbortableAdjudicator).abortAttempt?.(attemptId, 'cancelled');
          api.terminateJob(job);
          const exited = api.exited(childProcessHandle, 2000);
          return {
            rawExitCode: exited ? readExitCodeSafe() : null,
            rawSignal: null,
            terminatedBy: 'CANCELLED',
          };
        }
        if (performance.now() >= deadline) {
          api.terminateJob(job);
          const exited = api.exited(childProcessHandle, 2000);
          return {
            rawExitCode: exited ? readExitCodeSafe() : null,
            rawSignal: null,
            terminatedBy: 'TURN_TIMEOUT',
          };
        }
        await sleepInterruptible(25, [leaseSignal, cancelSignal]);
      }
      return {
        rawExitCode: readExitCodeSafe(),
        rawSignal: null,
        terminatedBy: 'NONE',
      };
    } catch (error) {
      spawnError = error;
      if (api && childProcessHandle !== 0n && childProcessHandle !== -1n) {
        try {
          api.terminateProcess(childProcessHandle);
        } catch {
          // ignore
        }
      }
      return {
        rawExitCode: null,
        rawSignal: null,
        terminatedBy: 'PROCESS_ERROR',
      };
    } finally {
      if (pipe && !readHandleClosed) await closeNativeHandle(pipe.readHandle).catch(() => {});
      if (pipe && !writeHandleClosed) await closeNativeHandle(pipe.writeHandle).catch(() => {});
      if (api) {
        if (stdinH !== 0n && stdinH !== -1n) api.close(stdinH);
        if (stdoutH !== 0n && stdoutH !== -1n) api.close(stdoutH);
        if (stderrH !== 0n && stderrH !== -1n) api.close(stderrH);
        if (childThreadHandle !== 0n && childThreadHandle !== -1n) api.close(childThreadHandle);
        if (childProcessHandle !== 0n && childProcessHandle !== -1n) api.close(childProcessHandle);
        if (job !== 0n && job !== -1n) {
          api.terminateJob(job);
          api.close(job);
        }
      }
      if (spawnError !== null) {
        appendRedactedErrorToStderr(stderrLog, spawnError, secrets);
      }
    }
  }

  private async spawnPosixWorker(
    attemptId: string,
    envelopeBytes: Buffer,
    stdoutLog: string,
    stderrLog: string,
    timeoutMs: number,
    leaseSignal: AbortSignal,
    cancelSignal?: AbortSignal,
    secrets: readonly string[] = [],
  ): Promise<SpawnWorkerResult> {
    const { openSync, closeSync } = await import('node:fs');
    let pipe: { readHandle: bigint; writeHandle: bigint } | null = null;
    let outFd = -1;
    let errFd = -1;
    let readFdClosed = false;
    let writeHandleClosed = false;
    let spawnError: unknown = null;

    const killProcessTree = (child: ReturnType<typeof nodeSpawn> | null, sig: NodeJS.Signals): void => {
      if (!child) return;
      if (child.pid) {
        try {
          process.kill(-child.pid, sig);
          return;
        } catch {
          // fallback to direct child signal
        }
      }
      try {
        child.kill(sig);
      } catch {
        // ignore
      }
    };

    let child: ReturnType<typeof nodeSpawn> | null = null;
    try {
      const [exe, ...baseArgs] = this.#quizsCommand;
      if (!exe) throw new Error('Empty quizsCommand');
      pipe = await createAnonymousPipe();
      outFd = openSync(stdoutLog, 'w');
      errFd = openSync(stderrLog, 'w');
      const readFd = Number(pipe.readHandle);
      const writeFd = Number(pipe.writeHandle);
      // Prevent parent write end (and original log FDs > 2) from leaking into child across exec
      await trySetCloseOnExec(writeFd);
      if (outFd > 2) await trySetCloseOnExec(outFd);
      if (errFd > 2) await trySetCloseOnExec(errFd);
      const cleanEnv = Object.fromEntries(buildSanitizedWorkerEnv());

      // stdio[3] = readFd maps the pipe read end onto child FD 3 via dup2(readFd, 3)
      child = nodeSpawn(exe, [...baseArgs, 'worker', 'run', '--launch-fd', '3'], {
        cwd: this.repoRoot,
        env: cleanEnv,
        stdio: ['ignore', outFd, errFd, readFd],
        detached: true,
      });

      return await new Promise<SpawnWorkerResult>((resolveDone) => {
        let settled = false;
        let forcedTerminator: SpawnWorkerResult['terminatedBy'] = 'NONE';
        let forceFallbackTimer: ReturnType<typeof setTimeout> | null = null;
        let escalateTimer: ReturnType<typeof setTimeout> | null = null;
        let turnTimer: ReturnType<typeof setTimeout> | null = null;

        const finish = (res: SpawnWorkerResult) => {
          if (settled) return;
          settled = true;
          if (turnTimer) clearTimeout(turnTimer);
          if (forceFallbackTimer) clearTimeout(forceFallbackTimer);
          if (escalateTimer) clearTimeout(escalateTimer);
          leaseSignal.removeEventListener('abort', onLeaseExpired);
          cancelSignal?.removeEventListener('abort', onCancel);
          resolveDone(res);
        };

        const forceKillAndAwaitClose = (terminator: 'LEASE_EXPIRED' | 'CANCELLED' | 'TURN_TIMEOUT', initialSig: NodeJS.Signals) => {
          if (settled || forcedTerminator !== 'NONE') return;
          forcedTerminator = terminator;
          if (turnTimer) clearTimeout(turnTimer);
          killProcessTree(child, initialSig);
          if (initialSig !== 'SIGKILL') {
            escalateTimer = setTimeout(() => {
              killProcessTree(child, 'SIGKILL');
            }, 400);
            escalateTimer.unref?.();
          }
          forceFallbackTimer = setTimeout(() => {
            finish({
              rawExitCode: null,
              rawSignal: initialSig,
              terminatedBy: terminator,
            });
          }, 2000);
          forceFallbackTimer.unref?.();
        };

        const onLeaseExpired = () => {
          forceKillAndAwaitClose('LEASE_EXPIRED', 'SIGKILL');
        };
        const onCancel = () => {
          (this.adjudicator as AbortableAdjudicator).abortAttempt?.(attemptId, 'cancelled');
          forceKillAndAwaitClose('CANCELLED', 'SIGTERM');
        };

        child!.on('close', (code, sig) => {
          finish({
            rawExitCode: code,
            rawSignal: sig ?? null,
            terminatedBy: forcedTerminator,
          });
        });
        child!.on('error', (err) => {
          spawnError = err;
          finish({
            rawExitCode: null,
            rawSignal: null,
            terminatedBy: forcedTerminator !== 'NONE' ? forcedTerminator : 'PROCESS_ERROR',
          });
        });

        try {
          closeSync(readFd);
        } finally {
          readFdClosed = true;
        }

        const setupAndWrite = async () => {
          try {
            await writePipeAndClose(pipe!.writeHandle, envelopeBytes);
          } finally {
            writeHandleClosed = true;
          }

          if (child!.pid) {
            const startId = await queryProcessStartId(child!.pid);
            this.controlDb.db
              .prepare(
                `INSERT INTO process_observations(observation_id, attempt_id, kind, pid, process_start_id, raw_exit_code, raw_signal, exit_reason, cleanup_status, peak_memory_bytes, observed_at, detail_json)
                 VALUES(?, ?, 'STARTED', ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
              )
              .run(`obs_${randomUUID()}`, attemptId, child!.pid, startId, utcNow(), JSON.stringify({ launch_fd: 3 }));
            this.controlDb.db
              .prepare(`UPDATE attempts SET status = 'STARTING' WHERE attempt_id = ? AND status = 'ALLOCATED'`)
              .run(attemptId);
          }

          if (settled) return;

          turnTimer = setTimeout(() => {
            forceKillAndAwaitClose('TURN_TIMEOUT', 'SIGKILL');
          }, timeoutMs + 5000);
          turnTimer.unref?.();

          if (leaseSignal.aborted) {
            onLeaseExpired();
          } else if (cancelSignal?.aborted) {
            onCancel();
          } else {
            leaseSignal.addEventListener('abort', onLeaseExpired, { once: true });
            cancelSignal?.addEventListener('abort', onCancel, { once: true });
          }
        };

        void setupAndWrite().catch((err) => {
          spawnError = err;
          finish({
            rawExitCode: null,
            rawSignal: null,
            terminatedBy: forcedTerminator !== 'NONE' ? forcedTerminator : 'PROCESS_ERROR',
          });
        });
      });
    } catch (error) {
      spawnError = error;
      return {
        rawExitCode: null,
        rawSignal: null,
        terminatedBy: 'PROCESS_ERROR',
      };
    } finally {
      if (pipe && !readFdClosed) {
        try {
          closeSync(Number(pipe.readHandle));
        } catch {
          // ignore
        }
      }
      if (pipe && !writeHandleClosed) {
        await closeNativeHandle(pipe.writeHandle).catch(() => {});
      }
      if (outFd >= 0) {
        try {
          closeSync(outFd);
        } catch {
          // ignore
        }
      }
      if (errFd >= 0) {
        try {
          closeSync(errFd);
        } catch {
          // ignore
        }
      }
      if (spawnError !== null) {
        appendRedactedErrorToStderr(stderrLog, spawnError, secrets);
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
