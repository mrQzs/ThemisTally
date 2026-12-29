import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { utcNow } from '@themis/base/clock';
import { canonicalJson, decodeUtf8, parseJson } from '@themis/base/jcs';
import { pyWhich } from '@themis/base/pyshutil';
import { createSchemaValidator } from '@themis/contracts/quizs/schema';
import type {
  V2LaunchManifest,
  V2LogicalRoot,
  V2Role,
  V2RunnerProfileSpec,
} from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_IPC_FRAME_MAX_BYTES, V2_LEASE_TTL_MS } from '@themis/contracts/quizs/v2-launch-manifest';
import {
  validateV2ToolInput,
  type BashExecArgs,
  type FsListArgs,
  type FsPatchArgs,
  type FsReadArgs,
  type FsSearchArgs,
  type FsWriteArgs,
  type MailSendArgs,
  type StateRecordArgs,
  type V2ToolCallInput,
  type V2ToolName,
  type V2ToolResultCode,
  type V2ToolResultEnvelope,
} from '@themis/contracts/quizs/v2-tools';
import { windowsCommandLine, type ResolvedCommand } from '@themis/quizs-tools/command-policy';
import type { CommandRunOptions } from '@themis/quizs-tools/worktree-tools';
import { createNativeCommandRunner, nativeWorktreeIsolation } from '@themis/quizs-tools/native-command-runner';
import type { NativeJobLimits } from '@themis/quizs-tools/native-job-limits';
import { createNativeWorktreeFs, type WorktreeFsBackend } from '@themis/quizs-tools/native-worktree-fs';
import { sha256Prefixed, type AttemptRow, type ControlDb, type TaskRow } from './control-db.ts';
import { RpcHandlerError, type PeerIdentity, type RpcResponseEnvelope } from './ipc.ts';
import { writeCheckpointStateMd } from './projections.ts';
import { consumeLaunchTicket } from './ticket.ts';

const MAX_READ_FILE_BYTES = 8 * 1024 * 1024; // 8 MiB per §10.2
const MAX_READ_SLICE_BYTES = 32 * 1024; // 32 KiB per §10.2
const MAX_SEARCH_OUTPUT_BYTES = 768 * 1024; // 768 KiB per §10.10 / IPC headroom
const MAX_SEARCH_LINE_BYTES = 2048;
const MAX_SEARCH_CONTEXT_BYTES = 1024;
const MAX_BASH_SUMMARY_BYTES = 32 * 1024; // 32 KiB per §10.7
const DEFAULT_PROTECTED_PREFIXES = [
  '.agent/control.db',
  '.agent/control.db-wal',
  '.agent/control.db-shm',
  '.agent/control.lock',
  '.agent/mailbox/quizs-state',
  '.agent/mailbox/quizs-live',
  '.git/',
  '.claude/',
  '.codex/',
  '.pi/',
];

const BUILTIN_PROTECTED_PATTERNS = [
  '.agent/**',
  '.claude/**',
  '.codex/**',
  '.pi/**',
  '.agents/**',
  '.gitmodules',
  '**/AGENTS.md',
  '**/AGENTS.override.md',
  '**/CLAUDE.md',
  '**/CLAUDE.local.md',
  'scripts/kernel-impl.json',
];

const PROTECTED_SEGMENTS = new Set(['.git', '.agent', '.claude', '.codex', '.pi', '.agents']);

const GIT_CONFIG_KEYS = new Set([
  'core.autocrlf',
  'core.eol',
  'core.safecrlf',
  'core.symlinks',
  'core.ignorecase',
  'core.precomposeunicode',
]);

const KERNEL_TS_PROTECTED_PATTERNS = [
  'ts/package.json',
  'ts/bun.lock',
  'ts/bunfig.toml',
  'ts/tsconfig.json',
  'ts/vitest.config.ts',
  'ts/tools/**',
  'ts/mutations/**',
  'ts/packages/base/**',
  'ts/packages/broker/**',
  'ts/packages/cli/**',
  'ts/packages/config/**',
  'ts/packages/contracts/**',
  'ts/packages/dispatcher/**',
  'ts/packages/hub/**',
  'ts/packages/quizs-auth/**',
  'ts/packages/quizs-base/**',
  'ts/packages/quizs-cli/**',
  'ts/packages/quizs-contracts/**',
  'ts/packages/quizs-core/**',
  'ts/packages/quizs-providers/**',
  'ts/packages/quizs-shadow/**',
  'ts/packages/quizs-tools/**',
  'native/windows/**',
];

const SECRET_ENV_NAMES = new Set([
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

const STRIPPED_CHILD_ENV_NAMES = new Set([
  ...SECRET_ENV_NAMES,
  'NODE_OPTIONS',
  'BUN_OPTIONS',
  'PYTHONHOME',
  'PYTHONPATH',
  'PYTHONSTARTUP',
  'PYTHONUSERBASE',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
]);

function isSecretEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    SECRET_ENV_NAMES.has(upper) ||
    upper.endsWith('_API_KEY') ||
    upper.endsWith('_OAUTH_TOKEN') ||
    upper.endsWith('_SETUP_TOKEN') ||
    upper.endsWith('_ACCESS_TOKEN') ||
    upper.endsWith('_REFRESH_TOKEN') ||
    upper.endsWith('_AUTH_TOKEN')
  );
}

function isForbiddenChildEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  return STRIPPED_CHILD_ENV_NAMES.has(upper) || isSecretEnvName(upper);
}

const MAIL_SEND_ALLOWED_RECIPIENTS: Readonly<Record<V2Role, readonly string[]>> = {
  dispatcher: ['planner-opus', 'contract-glm', 'gate-sonnet', 'audit-sonnet', 'exec-step', 'jev-judge'],
  planner: ['womovie-c8'],
  contractor: ['womovie-c8'],
  'gate-pre': ['womovie-c8', 'exec-step'],
  'gate-post': ['womovie-c8', 'exec-step'],
  auditor: ['womovie-c8', 'exec-step'],
  executor: ['womovie-c8', 'gate-sonnet', 'audit-sonnet'],
  jev: ['womovie-c8'],
};

const RESERVED_WINDOWS_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
  'CONIN$',
  'CONOUT$',
]);

const ROLE_TO_HUB_SCHEMA: Partial<Record<V2Role, string>> = {
  dispatcher: 'coordinator.json',
  planner: 'planner.json',
  contractor: 'contract.json',
  'gate-pre': 'gate.json',
  'gate-post': 'gate.json',
  auditor: 'audit.json',
};

const STOP_REASON_CODES = new Set([
  'BASELINE_TEST_DEFECT',
  'SCOPE_INSUFFICIENT',
  'CONTRACT_CONFLICT',
  'PLAN_DEFECT',
  'ENV_UNAVAILABLE',
  'EXTERNAL_FACT_UNVERIFIED',
  'OWNER_DECISION_REQUIRED',
  'OTHER',
]);

export interface AttemptRoots {
  readonly src: string;
  readonly inputs?: string;
  readonly deps?: string;
  readonly build: string;
  readonly tmp: string;
  readonly draft: string;
}

export interface AttemptContext {
  readonly manifest: V2LaunchManifest;
  readonly launchManifestSha256: string;
  readonly roots: AttemptRoots;
  readonly turnDeadlineMonoMs: number;
  readonly abortController?: AbortController;
  readonly protectKernelTs?: boolean;
  readonly writeDenyRules?: readonly string[];
  readonly requireRoleSchemaValidation?: boolean;
  readonly knownSecrets?: readonly string[];
  readonly providerStateDir?: string;
}

type RegisteredAttemptContext = AttemptContext & { readonly abortController: AbortController };

class WorkspaceCasConflictError extends Error {
  constructor() {
    super('Workspace generation CAS conflict');
  }
}

export interface BrokerAdjudicatorOptions {
  readonly controlDb: ControlDb;
  readonly repoRoot: string;
  readonly kernelEpoch: string;
  readonly hubSchemasDir?: string;
  readonly worktreeFsExe?: string;
  readonly worktreeRunnerExe?: string;
}

interface FsReadCursorState {
  attemptId: string;
  path: string;
  fileSha256: string;
  byteOffset: number;
  endLineLimit: number;
  currentLineNumber: number;
  inLineByteOffset: number;
}

interface FsListCursorState {
  attemptId: string;
  dir: string;
  glob: string;
  maxDepth: number;
  snapshotSha256: string;
  nextIndex: number;
}

function globSegmentMatch(text: string, pattern: string): boolean {
  let t = 0;
  let p = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) {
      p++;
      t++;
      continue;
    }
    if (p < pattern.length && pattern[p] === '*') {
      star = p++;
      mark = t;
      continue;
    }
    if (star !== -1) {
      p = star + 1;
      t = ++mark;
      continue;
    }
    return false;
  }
  while (p < pattern.length && pattern[p] === '*') p++;
  return p === pattern.length;
}

export function matchPosixGlob(pattern: string, relPath: string): boolean {
  const patSegs = pattern === '' ? [] : pattern.split('/');
  const pathSegs = relPath === '' ? [] : relPath.split('/');
  const rec = (pi: number, si: number): boolean => {
    if (pi === patSegs.length) return si === pathSegs.length;
    if (patSegs[pi] === '**') {
      for (let skip = si; skip <= pathSegs.length; skip++) {
        if (rec(pi + 1, skip)) return true;
      }
      return false;
    }
    if (si === pathSegs.length) return false;
    return globSegmentMatch(pathSegs[si]!, patSegs[pi]!) && rec(pi + 1, si + 1);
  };
  return rec(0, 0);
}

function parseLogicalPath(
  raw: string,
  allowRootOnly: boolean,
): { ok: true; root: V2LogicalRoot; relPath: string; normalized: string } | { ok: false; reason: string } {
  if (!raw || raw.includes('\0') || raw.includes('\\') || raw.startsWith('/') || raw.startsWith('~') || /^[A-Za-z]:/.test(raw)) {
    return { ok: false, reason: 'Invalid logical path form' };
  }
  const trimmed = allowRootOnly && raw.endsWith('/') ? raw.slice(0, -1) : raw;
  const segs = trimmed.split('/');
  if (segs.length === 0) return { ok: false, reason: 'Empty logical path' };
  const rootSeg = segs[0]!;
  if (!['src', 'inputs', 'deps', 'build', 'tmp', 'draft'].includes(rootSeg)) {
    return { ok: false, reason: `Path must start with an allowed logical root (src|inputs|deps|build|tmp|draft): ${raw}` };
  }
  const relSegs = segs.slice(1);
  if (!allowRootOnly && relSegs.length === 0) {
    return { ok: false, reason: 'File path must specify a relative path under the logical root' };
  }
  for (const seg of relSegs) {
    if (
      seg === '' ||
      seg === '.' ||
      seg === '..' ||
      seg.includes(':') ||
      seg.includes('*') ||
      seg.includes('?') ||
      seg.endsWith('.') ||
      seg.endsWith(' ')
    ) {
      return { ok: false, reason: `Unsafe path segment "${seg}"` };
    }
    for (let i = 0; i < seg.length; i++) {
      const code = seg.charCodeAt(i);
      if (code < 0x20 || code === 0x7f || '<>"|'.includes(seg[i]!)) {
        return { ok: false, reason: `Invalid character in path segment "${seg}"` };
      }
    }
    const dot = seg.indexOf('.');
    const stem = (dot >= 0 ? seg.slice(0, dot) : seg).toUpperCase();
    if (RESERVED_WINDOWS_NAMES.has(stem)) {
      return { ok: false, reason: `Reserved device name "${seg}"` };
    }
  }
  const relPath = relSegs.join('/');
  return {
    ok: true,
    root: rootSeg as V2LogicalRoot,
    relPath,
    normalized: relPath ? `${rootSeg}/${relPath}` : `${rootSeg}/`,
  };
}

function assertSafeLocalPath(rootDir: string, relPath: string, requireExisting: boolean): { ok: true; fullPath: string } | { ok: false; reason: string } {
  const realRoot = realpathSync(rootDir);
  const segs = relPath === '' ? [] : relPath.split('/');
  let cur = realRoot;
  for (let i = 0; i < segs.length; i++) {
    cur = join(cur, segs[i]!);
    if (existsSync(cur)) {
      const st = lstatSync(cur);
      if (st.isSymbolicLink()) {
        return { ok: false, reason: `Symlink/reparse point rejected at ${segs[i]}` };
      }
      if (i === segs.length - 1 && st.isFile() && st.nlink > 1) {
        return { ok: false, reason: `Hard link rejected at ${segs[i]}` };
      }
    } else if (requireExisting) {
      return { ok: false, reason: `Path does not exist: ${relPath}` };
    }
  }
  if (existsSync(cur)) {
    const resolved = realpathSync(cur);
    const prefix = realRoot.endsWith('\\') || realRoot.endsWith('/') ? realRoot : `${realRoot}${process.platform === 'win32' ? '\\' : '/'}`;
    const normResolved = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const normPrefix = process.platform === 'win32' ? prefix.toLowerCase() : prefix;
    const normRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot;
    if (normResolved !== normRoot && !normResolved.startsWith(normPrefix)) {
      return { ok: false, reason: 'Resolved path escapes root' };
    }
  }
  return { ok: true, fullPath: cur };
}

function detectEol(bytes: Uint8Array): 'LF' | 'CRLF' | 'MIXED' | 'NONE' {
  let lf = 0;
  let crlf = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0a) {
      if (i > 0 && bytes[i - 1] === 0x0d) crlf++;
      else lf++;
    }
  }
  if (lf === 0 && crlf === 0) return 'NONE';
  if (lf > 0 && crlf > 0) return 'MIXED';
  return crlf > 0 ? 'CRLF' : 'LF';
}

function clipUtf8Prefix(buf: Buffer, maxBytes: number): Buffer {
  if (buf.byteLength <= maxBytes) return buf;
  let cut = maxBytes;
  while (cut > 0 && (buf[cut]! & 0xc0) === 0x80) cut--;
  return buf.subarray(0, cut);
}

function clipUtf8Text(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, 'utf8');
  if (buf.byteLength <= maxBytes) return text;
  return clipUtf8Prefix(buf, maxBytes).toString('utf8');
}

export interface PosixSandboxCommandInput {
  readonly platform?: NodeJS.Platform;
  readonly executable: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly srcDir: string;
  readonly buildDir: string;
  readonly tmpDir: string;
  readonly cacheDir?: string | null;
  readonly repoRoot: string;
  readonly which?: (cmd: string) => string | null;
  readonly fileExists?: (filePath: string) => boolean;
}

export interface PosixSandboxCommandResult {
  readonly executable: string;
  readonly argv: string[];
  readonly sandboxBackend: 'seatbelt' | 'bwrap' | 'none';
  readonly sandboxed: boolean;
  readonly warning: string | null;
}

export function buildPosixSandboxCommand(input: PosixSandboxCommandInput): PosixSandboxCommandResult {
  const platform = input.platform ?? process.platform;
  const which = input.which ?? ((cmd: string) => pyWhich(cmd));
  const fileExists = input.fileExists ?? existsSync;

  const findNativeAsset = (subdir: string, filename: string): string | null => {
    const candidates = [
      join(input.repoRoot, 'native', subdir, filename),
      resolve(fileURLToPath(new URL(`../../../../native/${subdir}/${filename}`, import.meta.url))),
    ];
    return candidates.find((p) => fileExists(p)) ?? null;
  };

  if (platform === 'darwin') {
    const sandboxExec = which('sandbox-exec') ?? (fileExists('/usr/bin/sandbox-exec') ? '/usr/bin/sandbox-exec' : null);
    const profilePath = findNativeAsset('macos', 'seatbelt-worktree.sb');
    if (sandboxExec && profilePath) {
      const cacheDir = input.cacheDir || input.tmpDir;
      return {
        executable: sandboxExec,
        argv: [
          '-f',
          profilePath,
          '-D',
          `WORKTREE_SRC=${input.srcDir}`,
          '-D',
          `WRITABLE_BUILD=${input.buildDir}`,
          '-D',
          `WRITABLE_TMP=${input.tmpDir}`,
          '-D',
          `CACHE_DIR=${cacheDir}`,
          input.executable,
          ...input.argv,
        ],
        sandboxBackend: 'seatbelt',
        sandboxed: true,
        warning: null,
      };
    }
    return {
      executable: input.executable,
      argv: [...input.argv],
      sandboxBackend: 'none',
      sandboxed: false,
      warning: 'POSIX bash_exec running without OS sandbox (macOS sandbox-exec or native/macos/seatbelt-worktree.sb unavailable)',
    };
  }

  if (platform === 'linux') {
    const bwrapBin = which('bwrap');
    const wrapperPath = findNativeAsset('linux', 'bwrap-worktree.sh');
    if (bwrapBin && wrapperPath) {
      const shBin = which('sh') ?? '/bin/sh';
      return {
        executable: shBin,
        argv: [
          wrapperPath,
          '--src',
          input.srcDir,
          '--build',
          input.buildDir,
          '--tmp',
          input.tmpDir,
          '--cwd',
          input.cwd,
          ...(input.cacheDir ? ['--cache', input.cacheDir] : []),
          '--',
          input.executable,
          ...input.argv,
        ],
        sandboxBackend: 'bwrap',
        sandboxed: true,
        warning: null,
      };
    }
    return {
      executable: input.executable,
      argv: [...input.argv],
      sandboxBackend: 'none',
      sandboxed: false,
      warning: 'POSIX bash_exec running without OS sandbox (Linux bwrap or native/linux/bwrap-worktree.sh unavailable)',
    };
  }

  return {
    executable: input.executable,
    argv: [...input.argv],
    sandboxBackend: 'none',
    sandboxed: false,
    warning: `POSIX bash_exec running without OS sandbox (unsupported platform ${platform})`,
  };
}

const INLINE_OAUTH_TOKEN_RE =
  /(?:\bBearer\s+[A-Za-z0-9._~+/=-]{12,}|\bsk-ant-(?:oat|api)[A-Za-z0-9._-]{8,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|\b(?:themis_stub_(?:atok|rtok)|oauth_tok|setup_tok)_[A-Za-z0-9._-]{8,})/i;
const INLINE_OAUTH_TOKEN_RE_G =
  /(?:\bBearer\s+[A-Za-z0-9._~+/=-]{12,}|\bsk-ant-(?:oat|api)[A-Za-z0-9._-]{8,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|\b(?:themis_stub_(?:atok|rtok)|oauth_tok|setup_tok)_[A-Za-z0-9._-]{8,})/gi;
const OAUTH_JSON_FIELD_RE_G =
  /("(?:access_token|refresh_token|setup_token|id_token)"\s*:\s*")([^"]+)(")/gi;

const SOURCE_TEST_FILE_RE =
  /^src\/(?:.*\/)?(?:tests?|__tests__)\/.*\.(?:test|spec)\.[cm]?[jt]sx?$|^src\/(?:.*\/)?tests?\/test_[^/]+\.py$/i;

function containsSecret(text: string, knownSecrets: readonly string[], logicalPath?: string): boolean {
  for (const [name, envVal] of Object.entries(process.env)) {
    if (isSecretEnvName(name) && envVal && envVal.length >= 6 && text.includes(envVal)) {
      return true;
    }
  }
  for (const sec of knownSecrets) {
    if (sec && sec.length >= 6 && text.includes(sec)) {
      return true;
    }
  }
  if (logicalPath && SOURCE_TEST_FILE_RE.test(logicalPath)) {
    return false;
  }
  return INLINE_OAUTH_TOKEN_RE.test(text);
}

function stripSecrets(text: string, knownSecrets: readonly string[]): string {
  let out = text;
  for (const [name, envVal] of Object.entries(process.env)) {
    if (isSecretEnvName(name) && envVal && envVal.length >= 6) {
      out = out.split(envVal).join('[REDACTED]');
    }
  }
  for (const sec of knownSecrets) {
    if (sec && sec.length >= 6) {
      out = out.split(sec).join('[REDACTED]');
    }
  }
  out = out.replace(OAUTH_JSON_FIELD_RE_G, '$1[REDACTED]$3');
  out = out.replace(INLINE_OAUTH_TOKEN_RE_G, '[REDACTED]');
  return out;
}

function summarizeOutput(raw: Buffer, maxBytes: number, knownSecrets: readonly string[]): { summary: string; truncated: boolean } {
  const decoded = stripSecrets(new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(raw), knownSecrets);
  const encoded = Buffer.from(decoded, 'utf8');
  const lines = decoded.split(/\r?\n/);
  if (encoded.byteLength <= maxBytes && lines.length <= 400) {
    return { summary: decoded, truncated: false };
  }
  const headBudget = Math.min(8192, Math.floor(maxBytes * 0.25));
  const tailBudget = Math.min(22528, Math.floor(maxBytes * 0.68));
  const headLines = lines.slice(0, 100).join('\n');
  const tailLines = lines.slice(Math.max(100, lines.length - 250)).join('\n');
  const headBuf = clipUtf8Prefix(Buffer.from(headLines, 'utf8'), headBudget);
  const tailRaw = Buffer.from(tailLines, 'utf8');
  let tailStart = Math.max(0, tailRaw.byteLength - tailBudget);
  while (tailStart < tailRaw.byteLength && (tailRaw[tailStart]! & 0xc0) === 0x80) tailStart++;
  const tailBuf = tailRaw.subarray(tailStart);
  const notice = `\n... [truncated ${encoded.byteLength} bytes, ${lines.length} lines] ...\n`;
  return {
    summary: `${headBuf.toString('utf8')}${notice}${tailBuf.toString('utf8')}`,
    truncated: true,
  };
}

export class BrokerAdjudicator {
  readonly #controlDb: ControlDb;
  readonly #repoRoot: string;
  readonly #kernelEpoch: string;
  readonly #hubSchemasDir: string;
  readonly #worktreeFs: WorktreeFsBackend | null;
  readonly #worktreeFsExe: string | undefined;
  readonly #worktreeRunnerExe: string | undefined;
  readonly #attempts = new Map<string, RegisteredAttemptContext>();
  readonly #abortedAttempts = new Map<string, 'lease_expired' | 'cancelled' | 'shutdown'>();
  readonly #authenticatedAttempts = new Map<string, { boundPeerId: string; peer: PeerIdentity }>();
  readonly #attemptToolLocks = new Map<string, Promise<void>>();
  readonly #readCursors = new Map<string, FsReadCursorState>();
  readonly #listCursors = new Map<string, FsListCursorState>();
  readonly #attemptReadCursors = new Map<string, Set<string>>();
  readonly #attemptListCursors = new Map<string, Set<string>>();
  readonly #schemaCache = new Map<string, ReturnType<ReturnType<typeof createSchemaValidator>['compile']>>();
  readonly #ajv = createSchemaValidator();

  constructor(options: BrokerAdjudicatorOptions) {
    this.#controlDb = options.controlDb;
    this.#repoRoot = options.repoRoot;
    this.#kernelEpoch = options.kernelEpoch;
    this.#hubSchemasDir = options.hubSchemasDir ?? join(options.repoRoot, 'scripts', 'hub', 'schemas');
    this.#worktreeFsExe = options.worktreeFsExe;
    this.#worktreeRunnerExe = options.worktreeRunnerExe;
    this.#worktreeFs = options.worktreeFsExe ? createNativeWorktreeFs(options.worktreeFsExe) : null;
  }

  registerAttempt(ctx: AttemptContext): void {
    const attemptId = ctx.manifest.attempt_id;
    this.#abortedAttempts.delete(attemptId);
    this.#attempts.set(attemptId, {
      ...ctx,
      abortController: ctx.abortController ?? new AbortController(),
    });
  }

  abortAttempt(attemptId: string, reason: 'lease_expired' | 'cancelled' | 'shutdown'): void {
    this.#abortedAttempts.set(attemptId, reason);
    const ctx = this.#attempts.get(attemptId);
    if (ctx && !ctx.abortController.signal.aborted) {
      ctx.abortController.abort(new Error(`Attempt aborted: ${reason}`));
    }
  }

  unregisterAttempt(attemptId: string): void {
    this.#attempts.delete(attemptId);
    this.#abortedAttempts.delete(attemptId);
    this.#authenticatedAttempts.delete(attemptId);
    this.#attemptToolLocks.delete(attemptId);
    const readIds = this.#attemptReadCursors.get(attemptId);
    if (readIds) {
      for (const cid of readIds) this.#readCursors.delete(cid);
      this.#attemptReadCursors.delete(attemptId);
    }
    const listIds = this.#attemptListCursors.get(attemptId);
    if (listIds) {
      for (const cid of listIds) this.#listCursors.delete(cid);
      this.#attemptListCursors.delete(attemptId);
    }
  }

  private registerReadCursor(cursorId: string, state: FsReadCursorState): void {
    this.#readCursors.set(cursorId, state);
    let set = this.#attemptReadCursors.get(state.attemptId);
    if (!set) {
      set = new Set<string>();
      this.#attemptReadCursors.set(state.attemptId, set);
    }
    set.add(cursorId);
  }

  private registerListCursor(cursorId: string, state: FsListCursorState): void {
    this.#listCursors.set(cursorId, state);
    let set = this.#attemptListCursors.get(state.attemptId);
    if (!set) {
      set = new Set<string>();
      this.#attemptListCursors.set(state.attemptId, set);
    }
    set.add(cursorId);
  }

  private async withAttemptToolLock<T>(attemptId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#attemptToolLocks.get(attemptId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolveDone) => {
      release = resolveDone;
    });
    const tail = prev.then(
      () => next,
      () => next,
    );
    this.#attemptToolLocks.set(attemptId, tail);
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      release();
      if (this.#attemptToolLocks.get(attemptId) === tail) {
        this.#attemptToolLocks.delete(attemptId);
      }
    }
  }

  async handleRpc(method: string, params: Record<string, unknown>, peer: PeerIdentity): Promise<RpcResponseEnvelope> {
    switch (method) {
      case 'worker.bootstrap':
        return this.handleBootstrap(params, peer);
      case 'worker.heartbeat':
        return this.handleHeartbeat(params, peer);
      case 'worker.tool':
        return this.handleTool(params, peer);
      case 'artifact.read':
        return this.handleArtifactRead(params, peer);
      case 'attempt.result':
        return this.handleAttemptResult(params, peer);
      default:
        throw new RpcHandlerError(-32601, `Method not found: ${method}`);
    }
  }

  private handleBootstrap(params: Record<string, unknown>, peer: PeerIdentity): RpcResponseEnvelope {
    const ticket = params['ticket'];
    const pid = params['pid'];
    const processStartId = params['process_start_id'];
    const manifestSha = params['launch_manifest_sha256'];
    if (typeof ticket !== 'string' || typeof manifestSha !== 'string') {
      throw new RpcHandlerError(-32001, 'Invalid bootstrap parameters', { code: 'AUTH_REQUIRED' }, true);
    }

    if (peer.clientPid === null || !Number.isInteger(peer.clientPid) || peer.clientPid <= 0) {
      throw new RpcHandlerError(
        -32001,
        'OS peer identity is unverified',
        { code: 'AUTH_REQUIRED', reason: 'IPC_PEER_UNVERIFIED' },
        true,
      );
    }
    if (typeof pid === 'number' && pid !== peer.clientPid) {
      throw new RpcHandlerError(-32001, 'Bootstrap PID does not match OS peer identity', { code: 'AUTH_REQUIRED' }, true);
    }
    const peerPid = peer.clientPid;
    const peerStart = peer.processStartId ?? (typeof processStartId === 'string' ? processStartId : 'unknown');
    const boundPeerId = `${peerPid}:${peerStart}`;

    const consumed = consumeLaunchTicket(this.#controlDb, {
      plaintextToken: ticket,
      kernelEpoch: this.#kernelEpoch,
      launchManifestSha256: manifestSha,
      boundPeerId,
    });
    if (!consumed.ok) {
      throw new RpcHandlerError(-32001, `Bootstrap ticket rejected: ${consumed.reason}`, { code: 'AUTH_REQUIRED', reason: consumed.reason }, true);
    }

    const attemptId = consumed.ticket.attempt_id;
    const ctx = this.#attempts.get(attemptId);
    if (!ctx) {
      throw new RpcHandlerError(-32001, 'Attempt context not registered', { code: 'AUTH_REQUIRED' }, true);
    }
    if (this.#abortedAttempts.has(attemptId) || ctx.abortController.signal.aborted) {
      throw new RpcHandlerError(-32001, 'Attempt has been aborted', { code: 'STATE_CONFLICT' }, true);
    }

    const nowMono = Math.floor(performance.now());
    const newLease = Math.floor(Math.min(nowMono + V2_LEASE_TTL_MS, ctx.turnDeadlineMonoMs));
    let eventSeq = 0;
    let stateVersion = 0;

    const tx = this.#controlDb.db.transaction(() => {
      const attempt = this.#controlDb.getAttempt(attemptId);
      if (!attempt || !['ALLOCATED', 'STARTING'].includes(attempt.status)) {
        throw new RpcHandlerError(-32001, 'Attempt cannot transition to RUNNING', { code: 'STATE_CONFLICT' }, true);
      }
      this.#controlDb.db
        .prepare(`UPDATE attempts SET status = 'RUNNING', lease_deadline_mono_ms = ? WHERE attempt_id = ?`)
        .run(newLease, attemptId);
      stateVersion = this.#controlDb.latestTaskStateVersion(attempt.task_id);
      eventSeq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId,
        kind: 'worker.bootstrapped',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: {
          bound_peer_id: boundPeerId,
          kernel_epoch: this.#kernelEpoch,
          fence: attempt.fence,
        },
      });
    });
    tx.immediate();

    this.#authenticatedAttempts.set(attemptId, {
      boundPeerId,
      peer: { clientPid: peer.clientPid, processStartId: peer.processStartId },
    });
    return {
      result: {
        accepted: true,
        attempt_id: attemptId,
        launch_manifest_sha256: ctx.launchManifestSha256,
        lease_deadline_mono_ms: newLease,
        remaining_turn_ms: Math.max(0, ctx.turnDeadlineMonoMs - nowMono),
        manifest: ctx.manifest,
      },
      state_version: stateVersion,
      event_seq: eventSeq,
    };
  }

  private assertBoundPeer(attemptId: string, peer: PeerIdentity): void {
    const bound = this.#authenticatedAttempts.get(attemptId);
    if (!bound) {
      throw new RpcHandlerError(-32001, 'Connection not bootstrapped', { code: 'AUTH_REQUIRED' }, true);
    }
    if (peer.clientPid === null || peer.clientPid !== bound.peer.clientPid || peer.processStartId !== bound.peer.processStartId) {
      throw new RpcHandlerError(-32001, 'Peer identity does not match attempt binding', { code: 'AUTH_REQUIRED' }, true);
    }
  }

  private assertActiveAttempt(params: Record<string, unknown>, peer: PeerIdentity): { ctx: RegisteredAttemptContext; attempt: AttemptRow } {
    const attemptId = params['attempt_id'];
    const epoch = params['kernel_epoch'];
    const fence = params['fence'];
    if (typeof attemptId !== 'string' || typeof epoch !== 'string' || typeof fence !== 'number') {
      throw new RpcHandlerError(-32602, 'Missing attempt_id, kernel_epoch, or fence');
    }
    this.assertBoundPeer(attemptId, peer);
    if (epoch !== this.#kernelEpoch) {
      throw new RpcHandlerError(-32002, 'Stale kernel_epoch', { code: 'STALE_FENCE' }, true);
    }
    const ctx = this.#attempts.get(attemptId);
    const attempt = this.#controlDb.getAttempt(attemptId);
    if (!ctx || !attempt) {
      throw new RpcHandlerError(-32002, 'Attempt not found', { code: 'STATE_CONFLICT' });
    }
    const abortReason = this.#abortedAttempts.get(attemptId);
    if (abortReason !== undefined || ctx.abortController.signal.aborted) {
      const code = abortReason === 'lease_expired' ? 'LEASE_EXPIRED' : 'CANCELLED';
      const rpcCode = abortReason === 'lease_expired' ? -32003 : -32002;
      throw new RpcHandlerError(rpcCode, `Attempt aborted (${abortReason ?? 'cancelled'})`, { code });
    }
    if (attempt.fence !== fence) {
      throw new RpcHandlerError(-32002, 'Stale fence', { code: 'STALE_FENCE' });
    }
    if (attempt.status !== 'RUNNING') {
      throw new RpcHandlerError(-32002, `Attempt is ${attempt.status}, not RUNNING`, { code: 'STATE_CONFLICT' });
    }
    const nowMono = Math.floor(performance.now());
    if (nowMono >= attempt.lease_deadline_mono_ms) {
      throw new RpcHandlerError(-32003, 'Worker lease expired', { code: 'LEASE_EXPIRED' });
    }
    if (nowMono >= ctx.turnDeadlineMonoMs) {
      throw new RpcHandlerError(-32004, 'Turn deadline exceeded', { code: 'BUDGET_EXCEEDED' });
    }
    return { ctx, attempt };
  }

  private handleHeartbeat(params: Record<string, unknown>, peer: PeerIdentity): RpcResponseEnvelope {
    const { ctx, attempt } = this.assertActiveAttempt(params, peer);
    const nowMono = Math.floor(performance.now());
    const nextLease = Math.floor(Math.min(nowMono + V2_LEASE_TTL_MS, ctx.turnDeadlineMonoMs));
    this.#controlDb.db
      .prepare(`UPDATE attempts SET lease_deadline_mono_ms = ? WHERE attempt_id = ?`)
      .run(nextLease, attempt.attempt_id);
    return {
      result: {
        lease_deadline_mono_ms: nextLease,
        remaining_turn_ms: Math.max(0, ctx.turnDeadlineMonoMs - nowMono),
      },
      state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
      event_seq: this.#controlDb.latestEventSeq(attempt.task_id),
    };
  }

  private handleArtifactRead(params: Record<string, unknown>, peer: PeerIdentity): RpcResponseEnvelope {
    const attemptId = params['attempt_id'];
    const artifactId = params['artifact_id'];
    const offset = typeof params['offset'] === 'number' ? params['offset'] : 0;
    const length = typeof params['length'] === 'number' ? Math.min(params['length'], 32768) : 32768;
    if (typeof attemptId !== 'string' || typeof artifactId !== 'string') {
      throw new RpcHandlerError(-32001, 'Unauthorized artifact.read', { code: 'AUTH_REQUIRED' });
    }
    this.assertBoundPeer(attemptId, peer);
    const ctx = this.#attempts.get(attemptId);
    const attempt = this.#controlDb.getAttempt(attemptId);
    if (!ctx || !attempt) {
      throw new RpcHandlerError(-32002, 'Attempt not found', { code: 'STATE_CONFLICT' });
    }
    const allowed =
      artifactId === ctx.manifest.prompt_artifact_id || ctx.manifest.context_artifact_ids.includes(artifactId);
    if (!allowed) {
      throw new RpcHandlerError(-32003, 'Artifact not authorized for this attempt', { code: 'PERMISSION_DENIED' });
    }
    const { row, text } = this.#controlDb.readArtifactText(artifactId);
    const buf = Buffer.from(text, 'utf8');
    const slice = clipUtf8Prefix(buf.subarray(offset, offset + length), length);
    return {
      result: {
        artifact_id: row.artifact_id,
        sha256: row.sha256,
        total_bytes: buf.byteLength,
        offset,
        content: slice.toString('utf8'),
        has_more: offset + slice.byteLength < buf.byteLength,
      },
      state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
      event_seq: this.#controlDb.latestEventSeq(attempt.task_id),
    };
  }

  private handleAttemptResult(params: Record<string, unknown>, peer: PeerIdentity): RpcResponseEnvelope {
    const attemptId = params['attempt_id'];
    if (typeof attemptId !== 'string') {
      throw new RpcHandlerError(-32001, 'Unauthorized attempt.result', { code: 'AUTH_REQUIRED' });
    }
    this.assertBoundPeer(attemptId, peer);
    const attempt = this.#controlDb.getAttempt(attemptId);
    if (!attempt) {
      throw new RpcHandlerError(-32002, 'Attempt not found', { code: 'STATE_CONFLICT' });
    }
    const receipt = this.#controlDb.db.prepare('SELECT * FROM receipts WHERE attempt_id = ?').get(attemptId) as
      | {
          receipt_id: string;
          receipt_kind: string;
          source: string;
          disposition: string | null;
          terminal_msg_id: string | null;
          body_json: string;
          body_sha256: string;
        }
      | undefined;
    return {
      result: {
        attempt_id: attempt.attempt_id,
        status: attempt.status,
        logical_disposition: attempt.logical_disposition,
        receipt: receipt ? { ...receipt, body: JSON.parse(receipt.body_json) as Record<string, unknown> } : null,
      },
      state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
      event_seq: this.#controlDb.latestEventSeq(attempt.task_id),
    };
  }

  private async handleTool(params: Record<string, unknown>, peer: PeerIdentity): Promise<RpcResponseEnvelope> {
    const initial = this.assertActiveAttempt(params, peer);
    return this.withAttemptToolLock(initial.attempt.attempt_id, async () => this.handleToolSerialized(params, peer));
  }

  private async handleToolSerialized(params: Record<string, unknown>, peer: PeerIdentity): Promise<RpcResponseEnvelope> {
    const { ctx, attempt } = this.assertActiveAttempt(params, peer);
    const callId = typeof params['call_id'] === 'string' ? params['call_id'] : `call_${randomUUID()}`;
    const acceptedResponseId = params['accepted_response_id'];
    const callIndex = params['call_index'];
    const operationKey = params['operation_key'];
    const tool = params['tool'];
    const rawArgs = params['arguments'];

    if (
      typeof acceptedResponseId !== 'string' ||
      typeof callIndex !== 'number' ||
      !Number.isSafeInteger(callIndex) ||
      callIndex < 0 ||
      typeof operationKey !== 'string' ||
      typeof tool !== 'string'
    ) {
      throw new RpcHandlerError(-32602, 'Invalid worker.tool envelope parameters');
    }

    const validation = validateV2ToolInput({ tool, arguments: rawArgs });
    const argsSha = sha256Prefixed(canonicalJson({ tool, arguments: rawArgs ?? null }));
    const stateVersion = this.#controlDb.latestTaskStateVersion(attempt.task_id);

    if (!validation.ok || !validation.value) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.validation_rejected',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, tool, error: validation.error },
      });
      return {
        result: this.makeErrorEnvelope(callId, 'VALIDATION_REJECTED', true, validation.error ?? 'Invalid tool arguments', seq),
        state_version: stateVersion,
        event_seq: seq,
      };
    }

    const call = validation.value;
    if (!ctx.manifest.role_tools.includes(call.tool)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.policy_denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, tool: call.tool, reason: 'Tool not in role_tools' },
      });
      return {
        result: this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Tool ${call.tool} is not permitted for role ${ctx.manifest.role}`, seq),
        state_version: stateVersion,
        event_seq: seq,
      };
    }

    // Idempotency lookup
    const existingByResp = this.#controlDb.db
      .prepare('SELECT * FROM tool_calls WHERE attempt_id = ? AND accepted_response_id = ? AND call_index = ?')
      .get(attempt.attempt_id, acceptedResponseId, callIndex) as
      | { operation_key: string; args_sha256: string; status: string; result_json: string | null }
      | undefined;
    const existingByOp = this.#controlDb.db
      .prepare('SELECT * FROM tool_calls WHERE attempt_id = ? AND operation_key = ?')
      .get(attempt.attempt_id, operationKey) as
      | { accepted_response_id: string; call_index: number; args_sha256: string; status: string; result_json: string | null }
      | undefined;

    const prior = existingByResp ?? existingByOp;
    if (prior) {
      if (prior.args_sha256 !== argsSha) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.idempotency_conflict',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, operation_key: operationKey },
        });
        return {
          result: this.makeErrorEnvelope(callId, 'IDEMPOTENCY_CONFLICT', false, 'Idempotency key reused with different arguments', seq),
          state_version: stateVersion,
          event_seq: seq,
        };
      }
      if (prior.status !== 'RUNNING' && prior.result_json !== null) {
        return {
          result: JSON.parse(prior.result_json) as V2ToolResultEnvelope,
          state_version: stateVersion,
          event_seq: this.#controlDb.latestEventSeq(attempt.task_id),
        };
      }
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.result_unknown',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, operation_key: operationKey },
      });
      return {
        result: this.makeErrorEnvelope(callId, 'RESULT_UNKNOWN', false, 'Prior tool invocation is still RUNNING/UNKNOWN', seq),
        state_version: stateVersion,
        event_seq: seq,
      };
    }

    // Check tool_calls budget
    const countRow = this.#controlDb.db
      .prepare('SELECT COUNT(*) AS cnt FROM tool_calls WHERE attempt_id = ?')
      .get(attempt.attempt_id) as { cnt: number };
    if (countRow.cnt >= ctx.manifest.limits.max_tool_calls) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.budget_exceeded',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, limit: ctx.manifest.limits.max_tool_calls },
      });
      return {
        result: this.makeErrorEnvelope(callId, 'BUDGET_EXCEEDED', false, 'max_tool_calls limit reached', seq),
        state_version: stateVersion,
        event_seq: seq,
      };
    }

    let toolKeepalive: ReturnType<typeof setInterval> | null = null;
    let keepaliveStopped = false;
    const stopToolKeepalive = (): void => {
      keepaliveStopped = true;
      if (toolKeepalive !== null) {
        clearInterval(toolKeepalive);
        toolKeepalive = null;
      }
    };
    const renewToolLease = (): void => {
      if (
        keepaliveStopped
        || ctx.abortController.signal.aborted
        || this.#abortedAttempts.has(attempt.attempt_id)
        || !this.#attempts.has(attempt.attempt_id)
        || !this.#controlDb.db.open
      ) {
        stopToolKeepalive();
        return;
      }
      const nowMono = Math.floor(performance.now());
      const nextLease = Math.floor(Math.min(nowMono + V2_LEASE_TTL_MS, ctx.turnDeadlineMonoMs));
      try {
        this.#controlDb.db
          .prepare(`UPDATE attempts SET lease_deadline_mono_ms = ? WHERE attempt_id = ? AND status = 'RUNNING'`)
          .run(nextLease, attempt.attempt_id);
      } catch (err) {
        if (!this.#controlDb.db.open || (err instanceof Error && /closed database/i.test(err.message))) {
          stopToolKeepalive();
          return;
        }
        throw err;
      }
    };
    renewToolLease();
    if (!keepaliveStopped) {
      toolKeepalive = setInterval(renewToolLease, Math.max(1000, Math.floor(V2_LEASE_TTL_MS / 3)));
      toolKeepalive.unref?.();
    }

    let envelope!: V2ToolResultEnvelope;
    try {
      // Dispatch by tool
      if (call.tool === 'mail_send') {
        return await this.executeMailSend(ctx, attempt, {
          callId,
          acceptedResponseId,
          callIndex,
          operationKey,
          argsSha,
          args: call.arguments,
        });
      }

      switch (call.tool) {
        case 'fs_read':
          envelope = await this.executeFsRead(ctx, attempt, callId, call.arguments);
          break;
        case 'fs_list':
          envelope = await this.executeFsList(ctx, attempt, callId, call.arguments);
          break;
        case 'fs_search':
          envelope = await this.executeFsSearch(ctx, attempt, callId, call.arguments);
          break;
        case 'fs_write':
          envelope = await this.executeFsWrite(ctx, attempt, callId, call.arguments);
          break;
        case 'fs_patch':
          envelope = await this.executeFsPatch(ctx, attempt, callId, call.arguments);
          break;
        case 'bash_exec':
          envelope = await this.executeBashExec(ctx, attempt, {
            callId,
            acceptedResponseId,
            callIndex,
            operationKey,
            argsSha,
            args: call.arguments,
          });
          return {
            result: envelope,
            state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
            event_seq: envelope.audit_event_seq,
          };
        case 'state_record':
          envelope = this.executeStateRecord(ctx, attempt, callId, call.arguments);
          break;
      }
    } finally {
      stopToolKeepalive();
    }

    // Persist tool_calls row for non-bash, non-mail tools
    const effectClass =
      call.tool === 'fs_read' || call.tool === 'fs_list' || call.tool === 'fs_search'
        ? 'READ_ONLY'
        : call.tool === 'fs_write' || call.tool === 'fs_patch'
          ? 'CONTENT_CAS'
          : 'TRANSACTIONAL';

    // Check serialized frame size <= 1 MiB
    const serializedLen = Buffer.byteLength(JSON.stringify(envelope), 'utf8');
    if (serializedLen > V2_IPC_FRAME_MAX_BYTES - 256) {
      envelope = this.makeErrorEnvelope(callId, 'PAYLOAD_TOO_LARGE', true, 'Tool response exceeds 1 MiB RPC frame limit', envelope.audit_event_seq);
    }

    this.#controlDb.db
      .prepare(
        `INSERT INTO tool_calls(attempt_id, accepted_response_id, call_index, operation_key, tool_name, args_sha256, effect_class, status, result_json, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        attempt.attempt_id,
        acceptedResponseId,
        callIndex,
        operationKey,
        call.tool,
        argsSha,
        effectClass,
        envelope.ok ? 'SUCCEEDED' : 'FAILED',
        JSON.stringify(envelope),
        utcNow(),
      );

    return {
      result: envelope,
      state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
      event_seq: envelope.audit_event_seq,
    };
  }

  private resolveRootDirectory(ctx: AttemptContext, root: V2LogicalRoot): string | null {
    switch (root) {
      case 'src':
        return ctx.roots.src;
      case 'inputs':
        return ctx.roots.inputs ?? null;
      case 'deps':
        return ctx.roots.deps ?? null;
      case 'build':
        return ctx.roots.build;
      case 'tmp':
        return ctx.roots.tmp;
      case 'draft':
        return ctx.roots.draft;
    }
  }

  private isDenied(
    ctx: AttemptContext,
    normalizedLogicalPath: string,
    relPath: string,
    access: 'read' | 'write' = 'read',
  ): string | null {
    const slash = normalizedLogicalPath.indexOf('/');
    const rootName = (slash >= 0 ? normalizedLogicalPath.slice(0, slash) : normalizedLogicalPath) as V2LogicalRoot;
    const lowerNorm = normalizedLogicalPath.toLowerCase();
    const lowerRel = relPath.toLowerCase();
    for (const prefix of DEFAULT_PROTECTED_PREFIXES) {
      if (lowerNorm.includes(prefix) || lowerRel === prefix || lowerRel.startsWith(prefix)) {
        return `Access to protected path "${normalizedLogicalPath}" is denied`;
      }
    }
    const allowStagedInputAgentRead = access === 'read' && rootName === 'inputs';
    const allowSrcSkillRead =
      access === 'read' &&
      rootName === 'src' &&
      (lowerRel === '.agents' || lowerRel === '.agents/skills' || lowerRel.startsWith('.agents/skills/'));
    const allowSrcPlansRead =
      access === 'read' &&
      rootName === 'src' &&
      (lowerRel === '.agent/plans' || lowerRel.startsWith('.agent/plans/'));
    const relSegs = relPath === '' ? [] : relPath.split('/');
    for (const seg of relSegs) {
      const lowerSeg = seg.toLowerCase();
      if (lowerSeg === '.agent' && (allowStagedInputAgentRead || allowSrcPlansRead)) {
        continue;
      }
      if (lowerSeg === '.agents' && allowSrcSkillRead) {
        continue;
      }
      if (PROTECTED_SEGMENTS.has(lowerSeg) || lowerSeg.startsWith('.env')) {
        return `Access to protected path "${normalizedLogicalPath}" is denied`;
      }
    }
    for (const rule of ctx.manifest.deny_rules) {
      const matched =
        matchPosixGlob(rule, normalizedLogicalPath) ||
        matchPosixGlob(rule, relPath) ||
        (process.platform === 'win32' &&
          (matchPosixGlob(rule.toLowerCase(), lowerNorm) || matchPosixGlob(rule.toLowerCase(), lowerRel)));
      if (matched) {
        return `Path "${normalizedLogicalPath}" matches deny_rule "${rule}"`;
      }
    }
    if (ctx.providerStateDir) {
      const rootDir = this.resolveRootDirectory(ctx, rootName);
      if (rootDir) {
        const realRoot = existsSync(rootDir) ? realpathSync(rootDir) : resolve(rootDir);
        const realTarget = resolve(realRoot, relPath);
        const realState = existsSync(ctx.providerStateDir) ? realpathSync(ctx.providerStateDir) : resolve(ctx.providerStateDir);
        const cmpTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
        const cmpState = process.platform === 'win32' ? realState.toLowerCase() : realState;
        if (cmpTarget === cmpState || cmpTarget.startsWith(`${cmpState}${sep}`)) {
          return `Access to protected provider_state_dir "${normalizedLogicalPath}" is denied`;
        }
      }
    }
    return null;
  }

  private isWriteProtected(ctx: AttemptContext, root: V2LogicalRoot, relPath: string): string | null {
    if (root === 'src') {
      for (const pat of BUILTIN_PROTECTED_PATTERNS) {
        if (matchPosixGlob(pat.toLowerCase(), relPath.toLowerCase())) {
          return `Write to protected path "${relPath}" is denied`;
        }
      }
      if (ctx.protectKernelTs !== false) {
        for (const pat of KERNEL_TS_PROTECTED_PATTERNS) {
          if (matchPosixGlob(pat.toLowerCase(), relPath.toLowerCase())) {
            return `Write to kernel TS protected path "${relPath}" is denied`;
          }
        }
      }
      if (ctx.writeDenyRules) {
        const logicalSrc = `src/${relPath}`;
        const lowerRel = relPath.toLowerCase();
        const lowerLogical = logicalSrc.toLowerCase();
        for (const rule of ctx.writeDenyRules) {
          const matched =
            matchPosixGlob(rule, relPath) ||
            matchPosixGlob(rule, logicalSrc) ||
            (process.platform === 'win32' &&
              (matchPosixGlob(rule.toLowerCase(), lowerRel) || matchPosixGlob(rule.toLowerCase(), lowerLogical)));
          if (matched) {
            return `Write to contract-forbidden path "${relPath}" matches deny_rule "${rule}"`;
          }
        }
      }
    }
    return null;
  }

  private async readBytesSafe(
    rootDir: string,
    relPath: string,
    useWorktreeFs: boolean,
    signal?: AbortSignal,
  ): Promise<{ bytes: Buffer; sha256: string } | { errorCode: V2ToolResultCode; message: string }> {
    if (useWorktreeFs && this.#worktreeFs) {
      try {
        const res = await this.#worktreeFs.run(
          { operation: 'read', root: rootDir, path: relPath },
          { signal: signal ?? new AbortController().signal, deadlineMonotonicMs: performance.now() + 30_000 },
        );
        const b64 = res['content_base64'];
        if (typeof b64 !== 'string') {
          return { errorCode: 'TOOL_ERROR', message: 'Invalid response from worktree-fs read' };
        }
        const bytes = Buffer.from(b64, 'base64');
        const hex = typeof res['sha256'] === 'string' ? res['sha256'] : createHash('sha256').update(bytes).digest('hex');
        return { bytes, sha256: `sha256:${hex}` };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'worktree-fs read failed';
        const details = (err as { details?: { reason?: string } })?.details;
        const reason = details?.reason ?? '';
        if (['PATH', 'REPARSE_POINT', 'HARD_LINK', 'ALIAS'].includes(reason)) {
          return { errorCode: 'POLICY_DENIED', message: `Native FS policy denial (${reason})` };
        }
        if (reason === 'SIZE') {
          return { errorCode: 'PAYLOAD_TOO_LARGE', message: 'File exceeds 8 MiB limit' };
        }
        return { errorCode: 'TOOL_ERROR', message: `${msg}${reason ? ` (${reason})` : ''}` };
      }
    }

    const safe = assertSafeLocalPath(rootDir, relPath, true);
    if (!safe.ok) {
      return {
        errorCode: safe.reason.startsWith('Path does not exist:') ? 'TOOL_ERROR' : 'POLICY_DENIED',
        message: safe.reason,
      };
    }
    const st = statSync(safe.fullPath);
    if (!st.isFile()) return { errorCode: 'TOOL_ERROR', message: 'Target is not a regular file' };
    if (st.size > MAX_READ_FILE_BYTES) return { errorCode: 'PAYLOAD_TOO_LARGE', message: 'File exceeds 8 MiB limit' };
    const bytes = readFileSync(safe.fullPath);
    if (bytes.includes(0)) return { errorCode: 'TOOL_ERROR', message: 'Binary file cannot be read as UTF-8' };
    return { bytes, sha256: sha256Prefixed(bytes) };
  }

  private async executeFsRead(
    ctx: RegisteredAttemptContext,
    attempt: AttemptRow,
    callId: string,
    args: FsReadArgs,
  ): Promise<V2ToolResultEnvelope> {
    const parsed = parseLogicalPath(args.path, false);
    if (!parsed.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, reason: parsed.reason },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, parsed.reason, seq);
    }

    if (!ctx.manifest.read_roots.includes(parsed.root)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, root: parsed.root },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Read root "${parsed.root}" is not authorized`, seq);
    }

    const denied = this.isDenied(ctx, parsed.normalized, parsed.relPath);
    if (denied !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, reason: denied },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, denied, seq);
    }

    const rootDir = this.resolveRootDirectory(ctx, parsed.root);
    if (!rootDir || !existsSync(rootDir)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.error',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, reason: 'Root missing' },
      });
      return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, `Logical root "${parsed.root}" does not exist`, seq);
    }

    const useWorktreeFs = this.#worktreeFs !== null && parsed.root !== 'draft';
    const readRes = await this.readBytesSafe(rootDir, parsed.relPath, useWorktreeFs, ctx.abortController.signal);
    if ('errorCode' in readRes) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.failed',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, code: readRes.errorCode },
      });
      return this.makeErrorEnvelope(callId, readRes.errorCode, readRes.errorCode !== 'POLICY_DENIED', readRes.message, seq);
    }

    const { bytes, sha256 } = readRes;
    try {
      decodeUtf8(bytes);
    } catch {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.failed',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, reason: 'Invalid UTF-8' },
      });
      return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, 'File contains invalid UTF-8 sequences', seq);
    }

    const eol = detectEol(bytes);
    const fullText = bytes.toString('utf8');
    if (containsSecret(fullText, ctx.knownSecrets ?? [], parsed.normalized)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, reason: 'SECRET_DETECTED' },
      });
      return this.makeErrorEnvelope(
        callId,
        'POLICY_DENIED',
        false,
        'SECRET_DETECTED: File content contains a protected secret',
        seq,
        { reason: 'SECRET_DETECTED' },
      );
    }
    // §10.2: empty file -> total_lines=0, start_line=0, end_line=0, content=""
    if (bytes.byteLength === 0) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.ok',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, sha256, bytes: 0 },
      });
      return this.makeOkEnvelope(
        callId,
        {
          path: parsed.normalized,
          content: '',
          file_sha256: sha256,
          workspace_generation: attempt.workspace_generation,
          encoding: 'utf-8',
          eol: 'NONE',
          total_lines: 0,
          start_line: 0,
          end_line: 0,
          truncated: false,
          next_offset_line: null,
          next_cursor: null,
          line_fragment: null,
        },
        seq,
      );
    }

    const rawLines = fullText.split('\n');
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
      rawLines.pop();
    }
    const totalLines = rawLines.length;
    const limitLines = args.limit_lines ?? 1000;

    let startLine = args.offset_line ?? 1;
    let endLineLimit = Math.min(totalLines, startLine + limitLines - 1);
    let inLineByteOffset = 0;

    if (args.cursor !== undefined && args.cursor !== null) {
      const state = this.#readCursors.get(args.cursor);
      if (!state || state.attemptId !== attempt.attempt_id || state.path !== parsed.normalized) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_read.stale_cursor',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized },
        });
        return this.makeErrorEnvelope(callId, 'STALE_CURSOR', true, 'Invalid or unknown fs_read cursor', seq);
      }
      if (state.fileSha256 !== sha256) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_read.stale_cursor',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized },
        });
        return this.makeErrorEnvelope(callId, 'STALE_CURSOR', true, 'File changed since cursor was issued', seq);
      }
      startLine = state.currentLineNumber;
      endLineLimit = Math.min(state.endLineLimit, startLine + limitLines - 1);
      inLineByteOffset = state.inLineByteOffset;
    }

    if (startLine > totalLines) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_read.ok',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, sha256, bytes: 0 },
      });
      return this.makeOkEnvelope(
        callId,
        {
          path: parsed.normalized,
          content: '',
          file_sha256: sha256,
          workspace_generation: attempt.workspace_generation,
          encoding: 'utf-8',
          eol,
          total_lines: totalLines,
          start_line: startLine,
          end_line: startLine - 1,
          truncated: false,
          next_offset_line: null,
          next_cursor: null,
          line_fragment: null,
        },
        seq,
      );
    }

    const outParts: string[] = [];
    let usedBytes = 0;
    let currentLine = startLine;
    let lastCompletedLine = startLine - 1;
    let truncated = false;
    let nextOffsetLine: number | null = null;
    let nextCursor: string | null = null;
    let lineFragment: { line_number: number; byte_offset_start: number; byte_offset_end: number; has_more: boolean } | null = null;

    while (currentLine <= endLineLimit) {
      const lineStr = rawLines[currentLine - 1] ?? '';
      const fullLineStr = currentLine < totalLines ? `${lineStr}\n` : lineStr;
      const lineBuf = Buffer.from(fullLineStr, 'utf8');
      const remainingInLine = lineBuf.subarray(inLineByteOffset);
      const room = MAX_READ_SLICE_BYTES - usedBytes;

      if (remainingInLine.byteLength <= room) {
        outParts.push(remainingInLine.toString('utf8'));
        usedBytes += remainingInLine.byteLength;
        if (inLineByteOffset > 0) {
          lineFragment = {
            line_number: currentLine,
            byte_offset_start: inLineByteOffset,
            byte_offset_end: lineBuf.byteLength,
            has_more: false,
          };
        }
        lastCompletedLine = currentLine;
        currentLine++;
        inLineByteOffset = 0;
      } else {
        if (usedBytes === 0) {
          // Single line exceeds 32 KiB -> split on UTF-8 codepoint boundary
          const slice = clipUtf8Prefix(remainingInLine, room);
          outParts.push(slice.toString('utf8'));
          usedBytes += slice.byteLength;
          const nextInLine = inLineByteOffset + slice.byteLength;
          lineFragment = {
            line_number: currentLine,
            byte_offset_start: inLineByteOffset,
            byte_offset_end: nextInLine,
            has_more: true,
          };
          truncated = true;
          nextOffsetLine = null;
          const cursorId = `cur_${randomUUID()}`;
          this.registerReadCursor(cursorId, {
            attemptId: attempt.attempt_id,
            path: parsed.normalized,
            fileSha256: sha256,
            byteOffset: nextInLine,
            endLineLimit,
            currentLineNumber: currentLine,
            inLineByteOffset: nextInLine,
          });
          nextCursor = cursorId;
        } else {
          truncated = true;
          nextOffsetLine = currentLine;
          const cursorId = `cur_${randomUUID()}`;
          this.registerReadCursor(cursorId, {
            attemptId: attempt.attempt_id,
            path: parsed.normalized,
            fileSha256: sha256,
            byteOffset: 0,
            endLineLimit,
            currentLineNumber: currentLine,
            inLineByteOffset: 0,
          });
          nextCursor = cursorId;
        }
        break;
      }
    }

    if (!truncated && currentLine > endLineLimit) {
      truncated = false;
      nextOffsetLine = null;
      nextCursor = null;
    }

    const content = stripSecrets(outParts.join(''), ctx.knownSecrets ?? []);
    const seq = this.#controlDb.appendEvent({
      taskId: attempt.task_id,
      attemptId: attempt.attempt_id,
      kind: 'tool.fs_read.ok',
      actorPrincipal: `worker:${attempt.worker_id}`,
      payload: { call_id: callId, path: parsed.normalized, sha256, bytes: Buffer.byteLength(content, 'utf8') },
    });

    return this.makeOkEnvelope(
      callId,
      {
        path: parsed.normalized,
        content,
        file_sha256: sha256,
        workspace_generation: attempt.workspace_generation,
        encoding: 'utf-8',
        eol,
        total_lines: totalLines,
        start_line: startLine,
        end_line: lineFragment?.has_more ? currentLine : lastCompletedLine,
        truncated,
        next_offset_line: nextOffsetLine,
        next_cursor: nextCursor,
        line_fragment: lineFragment,
      },
      seq,
    );
  }

  private async executeFsList(
    ctx: AttemptContext,
    attempt: AttemptRow,
    callId: string,
    args: FsListArgs,
  ): Promise<V2ToolResultEnvelope> {
    const parsed = parseLogicalPath(args.dir, true);
    if (!parsed.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_list.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, dir: args.dir, reason: parsed.reason },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, parsed.reason, seq);
    }

    if (!ctx.manifest.read_roots.includes(parsed.root)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_list.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, dir: args.dir, root: parsed.root },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Read root "${parsed.root}" is not authorized`, seq);
    }

    const denied = this.isDenied(ctx, parsed.normalized, parsed.relPath);
    if (denied !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_list.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, dir: args.dir, reason: denied },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, denied, seq);
    }

    const rootDir = this.resolveRootDirectory(ctx, parsed.root);
    if (!rootDir || !existsSync(rootDir)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_list.error',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, dir: args.dir },
      });
      return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, `Logical root "${parsed.root}" does not exist`, seq);
    }

    const maxDepth = args.max_depth ?? 3;
    const glob = args.glob ?? '**';
    const limit = args.limit ?? 200;

    const safeDir = assertSafeLocalPath(rootDir, parsed.relPath, true);
    if (!safeDir.ok) {
      const isMissing = safeDir.reason.startsWith('Path does not exist:');
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: isMissing ? 'tool.fs_list.failed' : 'tool.fs_list.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, dir: args.dir, reason: safeDir.reason },
      });
      return this.makeErrorEnvelope(callId, isMissing ? 'TOOL_ERROR' : 'POLICY_DENIED', false, safeDir.reason, seq);
    }

    const allEntries: Array<{ path: string; type: 'file' | 'directory'; size_bytes: number; sha256: string | null }> = [];
    const walk = (absDir: string, relPrefix: string, depth: number): void => {
      const dirents = readdirSync(absDir, { withFileTypes: true });
      for (const entry of dirents) {
        if (entry.isSymbolicLink()) continue;
        const childRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        const fullChildRel = parsed.relPath ? `${parsed.relPath}/${childRel}` : childRel;
        const normalizedFull = `${parsed.root}/${fullChildRel}`;
        if (this.isDenied(ctx, normalizedFull, fullChildRel) !== null) continue;
        const fullPath = join(absDir, entry.name);
        if (entry.isDirectory()) {
          if (matchPosixGlob(glob, childRel)) {
            allEntries.push({ path: normalizedFull, type: 'directory', size_bytes: 0, sha256: null });
          }
          if (depth < maxDepth) {
            walk(fullPath, childRel, depth + 1);
          }
        } else if (entry.isFile()) {
          const st = lstatSync(fullPath);
          if (st.nlink > 1) continue;
          if (matchPosixGlob(glob, childRel)) {
            allEntries.push({
              path: normalizedFull,
              type: 'file',
              size_bytes: st.size,
              sha256: null,
            });
          }
        }
      }
    };
    walk(safeDir.fullPath, '', 0);

    // Deterministic UTF-8 byte order
    allEntries.sort((a, b) => Buffer.compare(Buffer.from(a.path, 'utf8'), Buffer.from(b.path, 'utf8')));
    const snapshotSha = sha256Prefixed(canonicalJson(allEntries));

    let startIdx = 0;
    if (args.cursor !== undefined && args.cursor !== null) {
      const state = this.#listCursors.get(args.cursor);
      if (!state || state.attemptId !== attempt.attempt_id || state.dir !== parsed.normalized || state.glob !== glob) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_list.stale_cursor',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, dir: args.dir },
        });
        return this.makeErrorEnvelope(callId, 'STALE_CURSOR', true, 'Invalid fs_list cursor', seq);
      }
      if (state.snapshotSha256 !== snapshotSha) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_list.stale_cursor',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, dir: args.dir },
        });
        return this.makeErrorEnvelope(callId, 'STALE_CURSOR', true, 'Directory snapshot changed since cursor was issued', seq);
      }
      startIdx = state.nextIndex;
    }

    const page = allEntries.slice(startIdx, startIdx + limit);
    const nextIdx = startIdx + page.length;
    let nextCursor: string | null = null;
    if (nextIdx < allEntries.length) {
      nextCursor = `lcur_${randomUUID()}`;
      this.registerListCursor(nextCursor, {
        attemptId: attempt.attempt_id,
        dir: parsed.normalized,
        glob,
        maxDepth,
        snapshotSha256: snapshotSha,
        nextIndex: nextIdx,
      });
    }

    const seq = this.#controlDb.appendEvent({
      taskId: attempt.task_id,
      attemptId: attempt.attempt_id,
      kind: 'tool.fs_list.ok',
      actorPrincipal: `worker:${attempt.worker_id}`,
      payload: { call_id: callId, dir: parsed.normalized, count: page.length },
    });

    return this.makeOkEnvelope(
      callId,
      {
        entries: page,
        next_cursor: nextCursor,
        snapshot_sha256: snapshotSha,
      },
      seq,
    );
  }

  private async executeFsSearch(
    ctx: RegisteredAttemptContext,
    attempt: AttemptRow,
    callId: string,
    args: FsSearchArgs,
  ): Promise<V2ToolResultEnvelope> {
    const rawPath = args.path ?? 'src/';
    const parsed = parseLogicalPath(rawPath, true);
    if (!parsed.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_search.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: rawPath, reason: parsed.reason },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, parsed.reason, seq);
    }

    if (!ctx.manifest.read_roots.includes(parsed.root)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_search.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: rawPath, root: parsed.root },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Read root "${parsed.root}" is not authorized`, seq);
    }

    const denied = this.isDenied(ctx, parsed.normalized, parsed.relPath, 'read');
    if (denied !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_search.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: rawPath, reason: denied },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, denied, seq);
    }

    const glob = args.glob;
    if (glob !== undefined) {
      if (
        glob.includes('\0') ||
        glob.includes('\\') ||
        glob.startsWith('/') ||
        glob.includes(':') ||
        glob.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
      ) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_search.denied',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, glob, reason: 'Unsafe glob form' },
        });
        return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Unsafe glob form "${glob}"`, seq);
      }
    }

    const literal = args.literal ?? false;
    const ignoreCase = args.ignore_case ?? false;
    const context = args.context ?? 0;
    const limit = args.limit ?? 100;

    let regex: RegExp | null = null;
    if (!literal) {
      try {
        regex = new RegExp(args.pattern, ignoreCase ? 'iu' : 'u');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid regular expression';
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.validation_rejected',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, tool: 'fs_search', error: msg },
        });
        return this.makeErrorEnvelope(callId, 'VALIDATION_REJECTED', true, `Invalid fs_search regex: ${msg}`, seq);
      }
    }

    const rootDir = this.resolveRootDirectory(ctx, parsed.root);
    if (!rootDir || !existsSync(rootDir)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_search.error',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: rawPath, reason: 'Root missing' },
      });
      return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, `Logical root "${parsed.root}" does not exist`, seq);
    }

    const knownSecrets = ctx.knownSecrets ?? [];
    interface FsSearchMatch {
      path: string;
      line: number;
      text: string;
      before: Array<{ line: number; text: string }>;
      after: Array<{ line: number; text: string }>;
    }

    const keptMatches: FsSearchMatch[] = [];
    let outBytes = 0;
    let scanned = 0;
    let truncated = false;
    const skipped = { binary: 0, oversize: 0, link: 0, open: 0 };

    const useNativeGrep = process.platform === 'win32' && this.#worktreeFs !== null && parsed.root !== 'draft';
    if (useNativeGrep && this.#worktreeFs) {
      let grepRoot = rootDir;
      let grepPath = parsed.relPath || '.';
      let subPrefix = '';
      let isDirectFileTarget = false;

      if (parsed.relPath !== '') {
        const safeCheck = assertSafeLocalPath(rootDir, parsed.relPath, true);
        if (!safeCheck.ok) {
          const isMissing = safeCheck.reason.startsWith('Path does not exist:');
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: isMissing ? 'tool.fs_search.failed' : 'tool.fs_search.denied',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, reason: safeCheck.reason },
          });
          return this.makeErrorEnvelope(callId, isMissing ? 'TOOL_ERROR' : 'POLICY_DENIED', false, safeCheck.reason, seq);
        }
        const st = lstatSync(safeCheck.fullPath);
        if (st.isDirectory()) {
          grepRoot = safeCheck.fullPath;
          grepPath = '.';
          subPrefix = parsed.relPath;
        } else {
          isDirectFileTarget = true;
        }
      }

      try {
        const nativeLimit = Math.min(2000, Math.max(limit * 4, 200));
        const res = await this.#worktreeFs.run(
          {
            operation: 'grep',
            root: grepRoot,
            path: grepPath,
            pattern: args.pattern,
            ...(glob !== undefined ? { glob } : {}),
            literal,
            ignoreCase,
            context,
            limit: nativeLimit,
          },
          {
            signal: ctx.abortController.signal,
            deadlineMonotonicMs: Math.min(ctx.turnDeadlineMonoMs, performance.now() + 30_000),
          },
        );

        const rawMatches = Array.isArray(res['matches']) ? (res['matches'] as Array<Record<string, unknown>>) : [];
        const rawSkipped =
          res['skipped'] && typeof res['skipped'] === 'object' && !Array.isArray(res['skipped'])
            ? (res['skipped'] as Record<string, unknown>)
            : {};
        skipped.binary = typeof rawSkipped['binary'] === 'number' ? rawSkipped['binary'] : 0;
        skipped.oversize = typeof rawSkipped['oversize'] === 'number' ? rawSkipped['oversize'] : 0;
        skipped.link = typeof rawSkipped['link'] === 'number' ? rawSkipped['link'] : 0;
        skipped.open = typeof rawSkipped['open'] === 'number' ? rawSkipped['open'] : 0;
        scanned = typeof res['scanned'] === 'number' ? res['scanned'] : 0;
        if (res['truncated'] === true) truncated = true;

        const fileSecretCache = new Map<string, boolean>();
        const fileContainsSecret = (fullRel: string): boolean => {
          const cached = fileSecretCache.get(fullRel);
          if (cached !== undefined) return cached;
          let hasSec = false;
          try {
            const safeFile = assertSafeLocalPath(rootDir, fullRel, true);
            if (safeFile.ok) {
              const st = statSync(safeFile.fullPath);
              if (st.isFile() && st.size <= MAX_READ_FILE_BYTES) {
                const fileText = readFileSync(safeFile.fullPath, 'utf8');
                hasSec = containsSecret(fileText, knownSecrets, `${parsed.root}/${fullRel}`);
              }
            }
          } catch {
            hasSec = false;
          }
          fileSecretCache.set(fullRel, hasSec);
          return hasSec;
        };

        if (isDirectFileTarget && fileContainsSecret(parsed.relPath)) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_search.denied',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, reason: 'SECRET_DETECTED' },
          });
          return this.makeErrorEnvelope(
            callId,
            'POLICY_DENIED',
            false,
            'SECRET_DETECTED: File content contains a protected secret',
            seq,
            { reason: 'SECRET_DETECTED' },
          );
        }

        const deniedFilesSeen = new Set<string>();
        const secretFilesSeen = new Set<string>();
        for (const rawMatch of rawMatches) {
          const rawMatchPath = typeof rawMatch['path'] === 'string' ? rawMatch['path'].split('\\').join('/') : '';
          if (!rawMatchPath) continue;
          const fullRel = subPrefix ? `${subPrefix}/${rawMatchPath}` : rawMatchPath;
          const logicalPath = `${parsed.root}/${fullRel}`;

          if (this.isDenied(ctx, logicalPath, fullRel, 'read') !== null) {
            deniedFilesSeen.add(fullRel);
            continue;
          }

          const rawText = typeof rawMatch['text'] === 'string' ? rawMatch['text'] : '';
          const rawBefore = Array.isArray(rawMatch['before'])
            ? (rawMatch['before'] as Array<Record<string, unknown>>)
                .filter((b) => typeof b['line'] === 'number' && typeof b['text'] === 'string')
                .map((b) => ({ line: b['line'] as number, text: clipUtf8Text(b['text'] as string, MAX_SEARCH_CONTEXT_BYTES) }))
            : [];
          const rawAfter = Array.isArray(rawMatch['after'])
            ? (rawMatch['after'] as Array<Record<string, unknown>>)
                .filter((a) => typeof a['line'] === 'number' && typeof a['text'] === 'string')
                .map((a) => ({ line: a['line'] as number, text: clipUtf8Text(a['text'] as string, MAX_SEARCH_CONTEXT_BYTES) }))
            : [];

          if (
            containsSecret(rawText, knownSecrets) ||
            rawBefore.some((b) => containsSecret(b.text, knownSecrets)) ||
            rawAfter.some((a) => containsSecret(a.text, knownSecrets)) ||
            fileContainsSecret(fullRel)
          ) {
            secretFilesSeen.add(fullRel);
            continue;
          }

          const entry: FsSearchMatch = {
            path: logicalPath,
            line: typeof rawMatch['line'] === 'number' ? rawMatch['line'] : 1,
            text: clipUtf8Text(rawText, MAX_SEARCH_LINE_BYTES),
            before: rawBefore,
            after: rawAfter,
          };
          const entryBytes = Buffer.byteLength(JSON.stringify(entry), 'utf8') + 1;
          if (keptMatches.length >= limit || outBytes + entryBytes > MAX_SEARCH_OUTPUT_BYTES) {
            truncated = true;
            break;
          }
          keptMatches.push(entry);
          outBytes += entryBytes;
        }
        // Never leak denied or secret-bearing file presence via scanned counts (§10.10)
        scanned = Math.max(0, scanned - deniedFilesSeen.size - secretFilesSeen.size);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'worktree-fs grep failed';
        const details = (err as { details?: { reason?: string } })?.details;
        const reason = details?.reason ?? '';
        const code: V2ToolResultCode = ['PATH', 'REPARSE_POINT', 'HARD_LINK', 'ALIAS'].includes(reason)
          ? 'POLICY_DENIED'
          : reason === 'INVALID_REGEX'
            ? 'VALIDATION_REJECTED'
            : reason === 'SIZE'
              ? 'PAYLOAD_TOO_LARGE'
              : 'TOOL_ERROR';
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: code === 'POLICY_DENIED' ? 'tool.fs_search.denied' : 'tool.fs_search.failed',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, code, reason },
        });
        return this.makeErrorEnvelope(callId, code, code === 'VALIDATION_REJECTED', `${msg}${reason ? ` (${reason})` : ''}`, seq);
      }
    } else {
      // Pure-TS deterministic walker (POSIX / draft root / test harness without worktree-fs.exe)
      const safeTarget = assertSafeLocalPath(rootDir, parsed.relPath, true);
      if (!safeTarget.ok) {
        const isMissing = safeTarget.reason.startsWith('Path does not exist:');
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: isMissing ? 'tool.fs_search.failed' : 'tool.fs_search.denied',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, reason: safeTarget.reason },
        });
        return this.makeErrorEnvelope(callId, isMissing ? 'TOOL_ERROR' : 'POLICY_DENIED', false, safeTarget.reason, seq);
      }

      const targetStat = lstatSync(safeTarget.fullPath);
      const needleLower = ignoreCase ? args.pattern.toLowerCase() : args.pattern;
      const lineMatches = (line: string): boolean => {
        if (literal) {
          return ignoreCase ? line.toLowerCase().includes(needleLower) : line.includes(args.pattern);
        }
        return regex !== null && regex.test(line);
      };

      const scanTextIntoMatches = (logicalPath: string, fullText: string): boolean => {
        const rawLines = fullText.replace(/\r\n/g, '\n').split('\n');
        if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') {
          rawLines.pop();
        }
        for (let i = 0; i < rawLines.length; i++) {
          const lineText = rawLines[i] ?? '';
          if (!lineMatches(lineText)) continue;
          const before: Array<{ line: number; text: string }> = [];
          const beforeStart = Math.max(0, i - context);
          for (let b = beforeStart; b < i; b++) {
            before.push({ line: b + 1, text: clipUtf8Text(rawLines[b] ?? '', MAX_SEARCH_CONTEXT_BYTES) });
          }
          const after: Array<{ line: number; text: string }> = [];
          const afterEnd = Math.min(rawLines.length, i + 1 + context);
          for (let a = i + 1; a < afterEnd; a++) {
            after.push({ line: a + 1, text: clipUtf8Text(rawLines[a] ?? '', MAX_SEARCH_CONTEXT_BYTES) });
          }
          const entry: FsSearchMatch = {
            path: logicalPath,
            line: i + 1,
            text: clipUtf8Text(lineText, MAX_SEARCH_LINE_BYTES),
            before,
            after,
          };
          const entryBytes = Buffer.byteLength(JSON.stringify(entry), 'utf8') + 1;
          if (keptMatches.length >= limit || outBytes + entryBytes > MAX_SEARCH_OUTPUT_BYTES) {
            truncated = true;
            return false;
          }
          keptMatches.push(entry);
          outBytes += entryBytes;
        }
        return true;
      };

      if (targetStat.isFile()) {
        if (targetStat.nlink > 1) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_search.denied',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, reason: 'Hard link rejected' },
          });
          return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, 'Hard link rejected', seq);
        }
        if (targetStat.size > MAX_READ_FILE_BYTES) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_search.failed',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, code: 'PAYLOAD_TOO_LARGE' },
          });
          return this.makeErrorEnvelope(callId, 'PAYLOAD_TOO_LARGE', false, 'File exceeds 8 MiB limit', seq);
        }
        const bytes = readFileSync(safeTarget.fullPath);
        if (bytes.includes(0)) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_search.failed',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, reason: 'BINARY_FILE' },
          });
          return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, 'Binary file cannot be searched as UTF-8', seq);
        }
        let fullText: string;
        try {
          fullText = decodeUtf8(bytes);
        } catch {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_search.failed',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, reason: 'INVALID_UTF8' },
          });
          return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, 'File contains invalid UTF-8 sequences', seq);
        }
        if (containsSecret(fullText, knownSecrets, parsed.normalized)) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_search.denied',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, reason: 'SECRET_DETECTED' },
          });
          return this.makeErrorEnvelope(
            callId,
            'POLICY_DENIED',
            false,
            'SECRET_DETECTED: File content contains a protected secret',
            seq,
            { reason: 'SECRET_DETECTED' },
          );
        }
        scanned = 1;
        scanTextIntoMatches(parsed.normalized, fullText);
      } else if (targetStat.isDirectory()) {
        const candidates: Array<{ absPath: string; logicalPath: string }> = [];
        const walk = (absDir: string, relFromTarget: string): void => {
          let dirents;
          try {
            dirents = readdirSync(absDir, { withFileTypes: true });
          } catch {
            skipped.open++;
            return;
          }
          for (const entry of dirents) {
            if (entry.isSymbolicLink()) {
              skipped.link++;
              continue;
            }
            const childFromTarget = relFromTarget ? `${relFromTarget}/${entry.name}` : entry.name;
            const fullRel = parsed.relPath ? `${parsed.relPath}/${childFromTarget}` : childFromTarget;
            const logicalFull = `${parsed.root}/${fullRel}`;
            if (this.isDenied(ctx, logicalFull, fullRel, 'read') !== null) {
              continue;
            }
            const fullPath = join(absDir, entry.name);
            if (entry.isDirectory()) {
              walk(fullPath, childFromTarget);
            } else if (entry.isFile()) {
              if (glob !== undefined && !matchPosixGlob(glob, childFromTarget)) {
                continue;
              }
              candidates.push({ absPath: fullPath, logicalPath: logicalFull });
            }
          }
        };
        walk(safeTarget.fullPath, '');

        candidates.sort((a, b) => Buffer.compare(Buffer.from(a.logicalPath, 'utf8'), Buffer.from(b.logicalPath, 'utf8')));

        for (const candidate of candidates) {
          let st;
          try {
            st = lstatSync(candidate.absPath);
          } catch {
            skipped.open++;
            continue;
          }
          if (st.isSymbolicLink() || st.nlink > 1) {
            skipped.link++;
            continue;
          }
          if (st.size > MAX_READ_FILE_BYTES) {
            skipped.oversize++;
            continue;
          }
          let bytes: Buffer;
          try {
            bytes = readFileSync(candidate.absPath);
          } catch {
            skipped.open++;
            continue;
          }
          if (bytes.includes(0)) {
            skipped.binary++;
            continue;
          }
          let fullText: string;
          try {
            fullText = decodeUtf8(bytes);
          } catch {
            skipped.binary++;
            continue;
          }
          // Skip secret-bearing files silently without leaking counts (§10.10)
          if (containsSecret(fullText, knownSecrets, candidate.logicalPath)) {
            continue;
          }
          scanned++;
          if (!scanTextIntoMatches(candidate.logicalPath, fullText)) {
            break;
          }
        }
      } else {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_search.failed',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, reason: 'UNSUPPORTED_FILE_TYPE' },
        });
        return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, 'Target is neither a regular file nor a directory', seq);
      }
    }

    const seq = this.#controlDb.appendEvent({
      taskId: attempt.task_id,
      attemptId: attempt.attempt_id,
      kind: 'tool.fs_search.ok',
      actorPrincipal: `worker:${attempt.worker_id}`,
      payload: {
        call_id: callId,
        path: parsed.normalized,
        matches: keptMatches.length,
        scanned,
        truncated,
      },
    });

    return this.makeOkEnvelope(
      callId,
      {
        path: parsed.normalized,
        pattern: args.pattern,
        matches: keptMatches,
        total_matches: keptMatches.length,
        scanned,
        skipped,
        truncated,
      },
      seq,
    );
  }

  private runWorktreeFsExtended(args: string[], stdinText = ''): Promise<Record<string, unknown> & { ok: boolean }> {
    const exe = this.#worktreeFsExe;
    if (!exe) {
      return Promise.reject(new Error('worktreeFsExe is not configured'));
    }
    return new Promise((resolveDone, rejectDone) => {
      const child = spawn(exe, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      let stdout = '';
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill();
        } catch {
          // ignore
        }
        rejectDone(new Error('worktree-fs timeout'));
      }, 30_000);
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectDone(err);
      });
      child.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
      });
      child.on('close', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const line = stdout.split(/\r?\n/).find((l) => l.startsWith('{'));
        if (!line) {
          rejectDone(new Error('worktree-fs did not emit JSON response'));
          return;
        }
        try {
          const parsed = JSON.parse(line) as Record<string, unknown> & { ok: boolean };
          if (parsed.ok) {
            resolveDone(parsed);
            return;
          }
          const err = new Error(typeof parsed['reason'] === 'string' ? `worktree-fs rejected: ${parsed['reason']}` : 'worktree-fs rejected');
          (err as Error & { details?: Record<string, unknown> }).details = { reason: parsed['reason'] };
          rejectDone(err);
        } catch (parseErr) {
          rejectDone(parseErr);
        }
      });
      child.stdin.on('error', () => {});
      child.stdin.end(stdinText);
    });
  }

  private async executeFsWrite(
    ctx: AttemptContext,
    attempt: AttemptRow,
    callId: string,
    args: FsWriteArgs,
  ): Promise<V2ToolResultEnvelope> {
    const parsed = parseLogicalPath(args.path, false);
    if (!parsed.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_write.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, reason: parsed.reason },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, parsed.reason, seq);
    }

    const denied = this.isDenied(ctx, parsed.normalized, parsed.relPath, 'write');
    if (denied !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_write.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, reason: denied },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, denied, seq);
    }

    const writeProtected = this.isWriteProtected(ctx, parsed.root, parsed.relPath);
    if (writeProtected !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_write.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, reason: writeProtected },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, writeProtected, seq);
    }

    const action = args.mode === 'CREATE_ONLY' ? 'create' : args.mode === 'DELETE' ? 'delete' : 'modify';
    const allowedByRule = ctx.manifest.write_rules.some(
      (rule) =>
        rule.root === parsed.root &&
        rule.actions.includes(action) &&
        matchPosixGlob(rule.pattern, parsed.relPath),
    );
    if (!allowedByRule) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_write.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, action, reason: 'No matching write_rule' },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Write (${action}) to "${parsed.normalized}" is not permitted`, seq);
    }

    if (args.expected_generation !== attempt.workspace_generation) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_write.cas_conflict',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, expected: args.expected_generation, actual: attempt.workspace_generation },
      });
      return this.makeErrorEnvelope(
        callId,
        'CAS_CONFLICT',
        true,
        `workspace_generation mismatch (expected ${args.expected_generation}, actual ${attempt.workspace_generation})`,
        seq,
        { expected_generation: args.expected_generation, actual_generation: attempt.workspace_generation },
      );
    }

    const rootDir = this.resolveRootDirectory(ctx, parsed.root);
    if (!rootDir) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_write.error',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized },
      });
      return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, `Logical root "${parsed.root}" is unconfigured`, seq);
    }
    mkdirSync(rootDir, { recursive: true });

    let oldSha256: string | null = null;
    let newSha256: string | null = null;
    let bytesWritten = 0;

    const useWorktreeFs = this.#worktreeFsExe !== undefined && parsed.root !== 'draft';
    if (useWorktreeFs) {
      try {
        if (args.mode === 'DELETE') {
          const expectedHex = args.expected_sha256!.slice(7);
          const res = await this.runWorktreeFsExtended([
            '--operation',
            'delete',
            '--root',
            rootDir,
            '--path',
            parsed.relPath,
            '--expected-sha256',
            expectedHex,
          ]);
          oldSha256 = typeof res['deleted_sha256'] === 'string' ? `sha256:${res['deleted_sha256']}` : args.expected_sha256;
          newSha256 = null;
          bytesWritten = 0;
        } else {
          const contentBytes = Buffer.from(args.content ?? '', 'utf8');
          if (args.mode === 'REPLACE' && args.expected_sha256 !== null) {
            const safeBefore = await this.readBytesSafe(rootDir, parsed.relPath, true);
            if (!('errorCode' in safeBefore)) oldSha256 = safeBefore.sha256;
          }
          const writeArgs = [
            '--operation',
            'write',
            '--mode',
            args.mode === 'CREATE_ONLY' ? 'create-only' : 'replace',
            '--root',
            rootDir,
            '--path',
            parsed.relPath,
            ...(args.expected_sha256 ? ['--expected-sha256', args.expected_sha256.slice(7)] : []),
          ];
          const res = await this.runWorktreeFsExtended(writeArgs, `${contentBytes.toString('base64')}\n`);
          newSha256 = typeof res['sha256'] === 'string' ? `sha256:${res['sha256']}` : sha256Prefixed(contentBytes);
          bytesWritten = contentBytes.byteLength;
        }
      } catch (err) {
        const reason = (err as { details?: { reason?: string } })?.details?.reason ?? '';
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_write.failed',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, reason },
        });
        if (reason === 'STALE') {
          return this.makeErrorEnvelope(callId, 'STALE_CONTENT', true, 'expected_sha256 mismatch', seq);
        }
        if (reason === 'EXISTS' || reason === 'NOT_FOUND') {
          return this.makeErrorEnvelope(callId, 'CAS_CONFLICT', true, `File precondition failed: ${reason}`, seq);
        }
        if (reason === 'SIZE') {
          return this.makeErrorEnvelope(callId, 'PAYLOAD_TOO_LARGE', false, 'File exceeds 8 MiB limit', seq);
        }
        if (['PATH', 'REPARSE_POINT', 'HARD_LINK', 'ALIAS'].includes(reason)) {
          return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Native FS policy denial (${reason})`, seq);
        }
        return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, err instanceof Error ? err.message : 'fs_write failed', seq);
      }
    } else {
      // Safe local filesystem execution (POSIX / draft root / TOOLS_ONLY test)
      const safe = assertSafeLocalPath(rootDir, parsed.relPath, false);
      if (!safe.ok) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_write.denied',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, reason: safe.reason },
        });
        return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, safe.reason, seq);
      }
      const exists = existsSync(safe.fullPath);
      if (args.mode === 'CREATE_ONLY') {
        if (exists) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_write.conflict',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, reason: 'EXISTS' },
          });
          return this.makeErrorEnvelope(callId, 'CAS_CONFLICT', true, 'Target file already exists (CREATE_ONLY)', seq);
        }
      } else {
        if (!exists) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_write.not_found',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized },
          });
          return this.makeErrorEnvelope(callId, 'CAS_CONFLICT', true, 'Target file does not exist', seq);
        }
        const currentBytes = readFileSync(safe.fullPath);
        oldSha256 = sha256Prefixed(currentBytes);
        if (oldSha256 !== args.expected_sha256) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_write.stale',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized, expected: args.expected_sha256, actual: oldSha256 },
          });
          return this.makeErrorEnvelope(callId, 'STALE_CONTENT', true, 'expected_sha256 mismatch', seq);
        }
      }

      if (args.mode === 'DELETE') {
        unlinkSync(safe.fullPath);
        newSha256 = null;
        bytesWritten = 0;
      } else {
        const contentBytes = Buffer.from(args.content ?? '', 'utf8');
        mkdirSync(dirname(safe.fullPath), { recursive: true });
        const tmpFile = `${safe.fullPath}.${randomUUID()}.tmp`;
        writeFileSync(tmpFile, contentBytes);
        renameSync(tmpFile, safe.fullPath);
        newSha256 = sha256Prefixed(contentBytes);
        bytesWritten = contentBytes.byteLength;
      }
    }

    const nextGen = attempt.workspace_generation + 1;
    const nextWorkspaceSha = sha256Prefixed(`${attempt.workspace_sha256}:${parsed.normalized}:${newSha256 ?? 'DELETED'}:${nextGen}`);
    let eventSeq = 0;
    const tx = this.#controlDb.db.transaction(() => {
      const cas = this.#controlDb.db
        .prepare(`UPDATE attempts SET workspace_generation = ?, workspace_sha256 = ? WHERE attempt_id = ? AND workspace_generation = ?`)
        .run(nextGen, nextWorkspaceSha, attempt.attempt_id, attempt.workspace_generation);
      if (cas.changes !== 1) {
        throw new WorkspaceCasConflictError();
      }
      eventSeq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_write.ok',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: {
          call_id: callId,
          path: parsed.normalized,
          mode: args.mode,
          old_sha256: oldSha256,
          new_sha256: newSha256,
          old_generation: attempt.workspace_generation,
          new_generation: nextGen,
        },
      });
    });
    try {
      tx.immediate();
    } catch (err) {
      if (err instanceof WorkspaceCasConflictError) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_write.cas_conflict',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, expected_generation: attempt.workspace_generation },
        });
        return this.makeErrorEnvelope(callId, 'CAS_CONFLICT', true, 'Workspace generation changed concurrently', seq);
      }
      throw err;
    }

    return this.makeOkEnvelope(
      callId,
      {
        path: parsed.normalized,
        old_sha256: oldSha256,
        new_sha256: newSha256,
        old_generation: attempt.workspace_generation,
        new_generation: nextGen,
        bytes_written: bytesWritten,
      },
      eventSeq,
    );
  }

  private async executeFsPatch(
    ctx: AttemptContext,
    attempt: AttemptRow,
    callId: string,
    args: FsPatchArgs,
  ): Promise<V2ToolResultEnvelope> {
    const parsed = parseLogicalPath(args.path, false);
    if (!parsed.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_patch.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: args.path, reason: parsed.reason },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, parsed.reason, seq);
    }

    const denied = this.isDenied(ctx, parsed.normalized, parsed.relPath, 'write');
    if (denied !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_patch.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, reason: denied },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, denied, seq);
    }

    const writeProtected = this.isWriteProtected(ctx, parsed.root, parsed.relPath);
    if (writeProtected !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_patch.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, reason: writeProtected },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, writeProtected, seq);
    }

    const allowedByRule = ctx.manifest.write_rules.some(
      (rule) =>
        rule.root === parsed.root &&
        rule.actions.includes('modify') &&
        matchPosixGlob(rule.pattern, parsed.relPath),
    );
    if (!allowedByRule) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_patch.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized, reason: 'No matching write_rule' },
      });
      return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Patch to "${parsed.normalized}" is not permitted`, seq);
    }

    if (args.expected_generation !== attempt.workspace_generation) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_patch.cas_conflict',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, expected: args.expected_generation, actual: attempt.workspace_generation },
      });
      return this.makeErrorEnvelope(
        callId,
        'CAS_CONFLICT',
        true,
        `workspace_generation mismatch (expected ${args.expected_generation}, actual ${attempt.workspace_generation})`,
        seq,
        { expected_generation: args.expected_generation, actual_generation: attempt.workspace_generation },
      );
    }

    const rootDir = this.resolveRootDirectory(ctx, parsed.root);
    if (!rootDir || !existsSync(rootDir)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_patch.error',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, path: parsed.normalized },
      });
      return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, `Logical root "${parsed.root}" does not exist`, seq);
    }

    let newSha256: string;
    let bytesWritten = 0;
    const useWorktreeFs = this.#worktreeFsExe !== undefined && parsed.root !== 'draft';
    if (useWorktreeFs) {
      try {
        const stdinLines =
          args.patches
            .flatMap((p) => [
              Buffer.from(p.search_block, 'utf8').toString('base64'),
              Buffer.from(p.replace_block, 'utf8').toString('base64'),
            ])
            .join('\n') + '\n';
        const res = await this.runWorktreeFsExtended(
          [
            '--operation',
            'patch',
            '--root',
            rootDir,
            '--path',
            parsed.relPath,
            '--expected-sha256',
            args.expected_sha256.slice(7),
          ],
          stdinLines,
        );
        newSha256 = typeof res['sha256'] === 'string' ? `sha256:${res['sha256']}` : args.expected_sha256;
        bytesWritten = typeof res['written_bytes'] === 'number' ? res['written_bytes'] : 0;
      } catch (err) {
        const reason = (err as { details?: { reason?: string } })?.details?.reason ?? '';
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_patch.failed',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, reason },
        });
        if (reason === 'STALE') return this.makeErrorEnvelope(callId, 'STALE_CONTENT', true, 'expected_sha256 mismatch', seq);
        if (reason === 'PATCH_NO_MATCH') return this.makeErrorEnvelope(callId, 'PATCH_NO_MATCH', true, 'search_block not found', seq);
        if (reason === 'PATCH_AMBIGUOUS') return this.makeErrorEnvelope(callId, 'PATCH_AMBIGUOUS', true, 'search_block matched multiple locations', seq);
        if (reason === 'PATCH_OVERLAP') return this.makeErrorEnvelope(callId, 'PATCH_OVERLAP', true, 'patches overlap', seq);
        if (reason === 'SIZE') {
          return this.makeErrorEnvelope(callId, 'PAYLOAD_TOO_LARGE', false, 'File exceeds 8 MiB limit', seq);
        }
        if (['PATH', 'REPARSE_POINT', 'HARD_LINK', 'ALIAS'].includes(reason)) {
          return this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Native FS policy denial (${reason})`, seq);
        }
        return this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, err instanceof Error ? err.message : 'fs_patch failed', seq);
      }
    } else {
      const safe = assertSafeLocalPath(rootDir, parsed.relPath, true);
      if (!safe.ok) {
        const isMissing = safe.reason.startsWith('Path does not exist:');
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: isMissing ? 'tool.fs_patch.failed' : 'tool.fs_patch.denied',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, reason: safe.reason },
        });
        return this.makeErrorEnvelope(callId, isMissing ? 'TOOL_ERROR' : 'POLICY_DENIED', false, safe.reason, seq);
      }
      const current = readFileSync(safe.fullPath);
      const actualSha = sha256Prefixed(current);
      if (actualSha !== args.expected_sha256) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_patch.stale',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized },
        });
        return this.makeErrorEnvelope(callId, 'STALE_CONTENT', true, 'expected_sha256 mismatch', seq);
      }

      const intervals: Array<{ start: number; end: number; replace: Buffer }> = [];
      for (const patch of args.patches) {
        const needle = Buffer.from(patch.search_block, 'utf8');
        let found = -1;
        let matches = 0;
        let pos = 0;
        while (pos <= current.byteLength - needle.byteLength) {
          const idx = current.indexOf(needle, pos);
          if (idx < 0) break;
          found = idx;
          matches++;
          if (matches > 1) {
            const seq = this.#controlDb.appendEvent({
              taskId: attempt.task_id,
              attemptId: attempt.attempt_id,
              kind: 'tool.fs_patch.ambiguous',
              actorPrincipal: `worker:${attempt.worker_id}`,
              payload: { call_id: callId, path: parsed.normalized },
            });
            return this.makeErrorEnvelope(callId, 'PATCH_AMBIGUOUS', true, 'search_block matched multiple locations', seq);
          }
          pos = idx + 1;
        }
        if (matches === 0) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_patch.no_match',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized },
          });
          return this.makeErrorEnvelope(callId, 'PATCH_NO_MATCH', true, 'search_block not found', seq);
        }
        intervals.push({ start: found, end: found + needle.byteLength, replace: Buffer.from(patch.replace_block, 'utf8') });
      }
      intervals.sort((a, b) => a.start - b.start);
      for (let i = 1; i < intervals.length; i++) {
        if (intervals[i - 1]!.end > intervals[i]!.start) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.fs_patch.overlap',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, path: parsed.normalized },
          });
          return this.makeErrorEnvelope(callId, 'PATCH_OVERLAP', true, 'patches overlap', seq);
        }
      }
      const chunks: Buffer[] = [];
      let cur = 0;
      for (const iv of intervals) {
        chunks.push(current.subarray(cur, iv.start));
        chunks.push(iv.replace);
        cur = iv.end;
      }
      chunks.push(current.subarray(cur));
      const nextBuf = Buffer.concat(chunks);
      if (nextBuf.byteLength > MAX_READ_FILE_BYTES) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_patch.oversize',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized },
        });
        return this.makeErrorEnvelope(callId, 'PAYLOAD_TOO_LARGE', false, 'Patched file exceeds 8 MiB limit', seq);
      }
      const tmpFile = `${safe.fullPath}.${randomUUID()}.tmp`;
      writeFileSync(tmpFile, nextBuf);
      renameSync(tmpFile, safe.fullPath);
      newSha256 = sha256Prefixed(nextBuf);
      bytesWritten = nextBuf.byteLength;
    }

    const nextGen = attempt.workspace_generation + 1;
    const nextWorkspaceSha = sha256Prefixed(`${attempt.workspace_sha256}:${parsed.normalized}:${newSha256}:${nextGen}`);
    let eventSeq = 0;
    const tx = this.#controlDb.db.transaction(() => {
      const cas = this.#controlDb.db
        .prepare(`UPDATE attempts SET workspace_generation = ?, workspace_sha256 = ? WHERE attempt_id = ? AND workspace_generation = ?`)
        .run(nextGen, nextWorkspaceSha, attempt.attempt_id, attempt.workspace_generation);
      if (cas.changes !== 1) {
        throw new WorkspaceCasConflictError();
      }
      eventSeq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.fs_patch.ok',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: {
          call_id: callId,
          path: parsed.normalized,
          old_sha256: args.expected_sha256,
          new_sha256: newSha256,
          old_generation: attempt.workspace_generation,
          new_generation: nextGen,
          applied_patch_count: args.patches.length,
        },
      });
    });
    try {
      tx.immediate();
    } catch (err) {
      if (err instanceof WorkspaceCasConflictError) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.fs_patch.cas_conflict',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, path: parsed.normalized, expected_generation: attempt.workspace_generation },
        });
        return this.makeErrorEnvelope(callId, 'CAS_CONFLICT', true, 'Workspace generation changed concurrently', seq);
      }
      throw err;
    }

    return this.makeOkEnvelope(
      callId,
      {
        path: parsed.normalized,
        old_sha256: args.expected_sha256,
        new_sha256: newSha256,
        old_generation: attempt.workspace_generation,
        new_generation: nextGen,
        bytes_written: bytesWritten,
        applied_patch_count: args.patches.length,
      },
      eventSeq,
    );
  }

  private async executeBashExec(
    ctx: RegisteredAttemptContext,
    attempt: AttemptRow,
    meta: {
      callId: string;
      acceptedResponseId: string;
      callIndex: number;
      operationKey: string;
      argsSha: string;
      args: BashExecArgs;
    },
  ): Promise<V2ToolResultEnvelope> {
    const { callId, args } = meta;
    const profiles = ctx.manifest.runner_profiles ?? {};
    const profile: V2RunnerProfileSpec | undefined = profiles[args.runner_profile];
    if (!profile) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, runner_profile: args.runner_profile },
      });
      const available = Object.keys(ctx.manifest.runner_profiles ?? {}).sort();
      const hint = available.length > 0 ? `. Available runner_profiles: ${available.join(', ')}` : '';
      const env = this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Unknown runner_profile "${args.runner_profile}"${hint}`, seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }

    if (args.script !== undefined && !profile.allow_script) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, runner_profile: args.runner_profile, reason: 'script_forbidden' },
      });
      const env = this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `runner_profile "${args.runner_profile}" does not allow script execution`, seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }

    const cwdParsed = parseLogicalPath(args.cwd ?? 'build/', true);
    if (!cwdParsed.ok || !['build', 'tmp'].includes(cwdParsed.root)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, cwd: args.cwd, reason: cwdParsed.ok ? 'cwd root forbidden' : cwdParsed.reason },
      });
      const env = this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, 'bash_exec cwd must be within build/ or tmp/', seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }

    const cwdDenied = this.isDenied(ctx, cwdParsed.normalized, cwdParsed.relPath);
    if (cwdDenied !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, cwd: cwdParsed.normalized, reason: cwdDenied },
      });
      const env = this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, cwdDenied, seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }

    const cwdRootDir = this.resolveRootDirectory(ctx, cwdParsed.root);
    if (!cwdRootDir) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.error',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, cwd: args.cwd },
      });
      const env = this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, `Logical root "${cwdParsed.root}" is unconfigured`, seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }
    mkdirSync(cwdRootDir, { recursive: true });
    const safeCwd = assertSafeLocalPath(cwdRootDir, cwdParsed.relPath, false);
    if (!safeCwd.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, reason: safeCwd.reason },
      });
      const env = this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, safeCwd.reason, seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }
    mkdirSync(safeCwd.fullPath, { recursive: true });
    const writableRoot = realpathSync(cwdRootDir);

    const remainingMs = Math.floor(ctx.turnDeadlineMonoMs - performance.now() - 5000);
    const effectiveTimeout = Math.min(
      args.timeout_ms ?? 120_000,
      profile.max_timeout_ms,
      ctx.manifest.limits.command_timeout_ms,
      remainingMs,
    );
    if (effectiveTimeout < 1000) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.budget',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, remaining_ms: remainingMs },
      });
      const env = this.makeErrorEnvelope(callId, 'BUDGET_EXCEEDED', false, 'Insufficient remaining turn budget for bash_exec', seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }

    const parsedProfile = this.parseCommandProfile(profile);
    if (!parsedProfile.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, reason: parsedProfile.reason },
      });
      const env = this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, parsedProfile.reason, seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }

    // Resolve command + clean environment
    const resolvedCmd = this.resolveRunnerInvocation(profile, args, parsedProfile.gitConfig);
    if (!resolvedCmd.ok) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, reason: resolvedCmd.reason },
      });
      const env = this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, resolvedCmd.reason, seq);
      this.recordToolCallRow(attempt.attempt_id, meta, 'EXTERNAL', 'FAILED', env, 'bash_exec');
      return env;
    }

    if (this.#abortedAttempts.has(attempt.attempt_id) || ctx.abortController.signal.aborted) {
      const abortReason = this.#abortedAttempts.get(attempt.attempt_id);
      const code = abortReason === 'lease_expired' ? 'LEASE_EXPIRED' : 'CANCELLED';
      const rpcCode = abortReason === 'lease_expired' ? -32003 : -32002;
      throw new RpcHandlerError(rpcCode, `Attempt aborted (${abortReason ?? 'cancelled'})`, { code });
    }

    // Record RUNNING row BEFORE spawn per §9.5
    this.#controlDb.db
      .prepare(
        `INSERT INTO tool_calls(attempt_id, accepted_response_id, call_index, operation_key, tool_name, args_sha256, effect_class, status, result_json, created_at)
         VALUES(?, ?, ?, ?, 'bash_exec', ?, 'EXTERNAL', 'RUNNING', NULL, ?)`,
      )
      .run(attempt.attempt_id, meta.acceptedResponseId, meta.callIndex, meta.operationKey, meta.argsSha, utcNow());

    const profileEnv: Record<string, string> = {};
    if (parsedProfile.pathEntries.length > 0) {
      const entries =
        process.platform === 'win32'
          ? parsedProfile.pathEntries
          : [...new Set([...parsedProfile.pathEntries, '/usr/local/bin', '/usr/bin', '/bin'])];
      profileEnv['PATH'] = entries.join(delimiter);
    }
    if (parsedProfile.cacheRoot !== null) {
      profileEnv['npm_config_cache'] = join(parsedProfile.cacheRoot, 'npm');
      profileEnv['BUN_INSTALL_CACHE_DIR'] = join(parsedProfile.cacheRoot, 'bun');
      profileEnv['npm_config_update_notifier'] = 'false';
      profileEnv['npm_config_fund'] = 'false';
      profileEnv['npm_config_audit'] = 'false';
    }
    if (resolvedCmd.isGit) {
      profileEnv['GIT_CONFIG_NOSYSTEM'] = '1';
      profileEnv['GIT_CONFIG_GLOBAL'] = process.platform === 'win32' ? 'NUL' : '/dev/null';
      profileEnv['GIT_TERMINAL_PROMPT'] = '0';
      profileEnv['GIT_ATTR_NOSYSTEM'] = '1';
    }

    const cleanEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v === undefined) continue;
      if (isForbiddenChildEnvName(k)) continue;
      cleanEnv[k] = v;
    }
    for (const [pk, pv] of Object.entries(profileEnv)) {
      const upperPk = pk.toUpperCase();
      for (const existingKey of Object.keys(cleanEnv)) {
        if (existingKey.toUpperCase() === upperPk) {
          delete cleanEnv[existingKey];
        }
      }
      cleanEnv[pk] = pv;
    }
    if (profile.env_allowlist) {
      for (const [k, v] of Object.entries(profile.env_allowlist)) {
        if (!isForbiddenChildEnvName(k)) cleanEnv[k] = v;
      }
    }
    cleanEnv['PYTHONDONTWRITEBYTECODE'] = '1';

    const commandRunId = `cmd_${randomUUID()}`;
    const startMono = performance.now();
    const maxLogBytes = Math.min(ctx.manifest.limits.log_limit_bytes, 64 * 1024 * 1024);

    let rawExitCode: number | null = null;
    let signalName: string | null = null;
    let timedOut = false;
    let logComplete = true;
    let isolationUnrestored = false;
    let unknownOutcome = false;
    let sandboxBackend: 'win32-mic' | 'seatbelt' | 'bwrap' | 'none' = 'none';
    let sandboxed = false;
    let sandboxWarning: string | null = null;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let totalBytes = 0;

    const cmdAbort = new AbortController();
    const onAttemptAbort = () => {
      cmdAbort.abort(ctx.abortController.signal.reason);
    };
    if (ctx.abortController.signal.aborted) {
      cmdAbort.abort(ctx.abortController.signal.reason);
    } else {
      ctx.abortController.signal.addEventListener('abort', onAttemptAbort, { once: true });
    }

    const useNativeRunner =
      process.platform === 'win32' && this.#worktreeRunnerExe !== undefined && existsSync(this.#worktreeRunnerExe);

    try {
      if (useNativeRunner && this.#worktreeRunnerExe) {
        sandboxBackend = 'win32-mic';
        sandboxed = true;
        const absExe = this.resolveAbsoluteWindowsExe(resolvedCmd.executable);
        if (!absExe) {
          const seq = this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.bash_exec.error',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: { call_id: callId, reason: `Cannot resolve absolute executable for ${resolvedCmd.executable}` },
          });
          const env = this.makeErrorEnvelope(callId, 'TOOL_ERROR', false, `Executable "${resolvedCmd.executable}" not found`, seq);
          this.#controlDb.db
            .prepare(`UPDATE tool_calls SET status = 'FAILED', result_json = ? WHERE attempt_id = ? AND operation_key = ?`)
            .run(JSON.stringify(env), attempt.attempt_id, meta.operationKey);
          return env;
        }

        const runnerEnv: Record<string, string> = {
          ...profileEnv,
          PYTHONDONTWRITEBYTECODE: '1',
          NoDefaultCurrentDirectoryInExePath: '1',
        };
        if (profile.env_allowlist) {
          for (const [k, v] of Object.entries(profile.env_allowlist)) {
            if (!isForbiddenChildEnvName(k)) {
              runnerEnv[k] = v;
            }
          }
        }
        const rawLimits = (profile.job_limits ?? {}) as Record<string, unknown>;
        const jobLimits: NativeJobLimits = {
          activeProcessLimit:
            typeof rawLimits['activeProcessLimit'] === 'number' && rawLimits['activeProcessLimit'] > 0
              ? rawLimits['activeProcessLimit']
              : Math.max(1, ctx.manifest.limits.pids_limit),
          memoryLimitBytes:
            typeof rawLimits['memoryLimitBytes'] === 'number' && rawLimits['memoryLimitBytes'] > 0
              ? rawLimits['memoryLimitBytes']
              : Math.max(1024 * 1024, ctx.manifest.limits.memory_limit_bytes),
          basis:
            typeof rawLimits['basis'] === 'string' && /^[A-Za-z0-9._:/,=+-]{1,128}$/.test(rawLimits['basis'])
              ? rawLimits['basis']
              : 'tt-v2-broker',
          ...(typeof rawLimits['diskSoftLimitBytes'] === 'number' &&
          typeof rawLimits['diskReserveBytes'] === 'number'
            ? {
                diskSoftLimitBytes: rawLimits['diskSoftLimitBytes'],
                diskReserveBytes: rawLimits['diskReserveBytes'],
              }
            : {}),
        };

        const command: ResolvedCommand = {
          program: 'node',
          application: absExe,
          argv: [absExe, ...resolvedCmd.argv],
          commandLine: windowsCommandLine([absExe, ...resolvedCmd.argv]),
          environment: runnerEnv,
        };
        const runner = createNativeCommandRunner(this.#worktreeRunnerExe, jobLimits, 30_000);
        const runOptions: CommandRunOptions & { writableRoot?: string } = {
          cwd: safeCwd.fullPath,
          writableRoot,
          signal: cmdAbort.signal,
          deadlineMonotonicMs: performance.now() + effectiveTimeout,
          onOutput: (stream, chunk) => {
            if (totalBytes + chunk.byteLength > maxLogBytes) {
              logComplete = false;
              const room = Math.max(0, maxLogBytes - totalBytes);
              if (room > 0) {
                (stream === 'stdout' ? stdoutChunks : stderrChunks).push(Buffer.from(chunk.subarray(0, room)));
              }
              totalBytes = maxLogBytes;
              return 'stop';
            }
            totalBytes += chunk.byteLength;
            (stream === 'stdout' ? stdoutChunks : stderrChunks).push(Buffer.from(chunk));
            return 'continue';
          },
        };
        let outcome = await runner.run(command, runOptions);
        if (outcome.isolation_state === 'isolation_unrestored' && !outcome.started && !cmdAbort.signal.aborted) {
          const repaired = await nativeWorktreeIsolation(this.#worktreeRunnerExe, writableRoot, true, 60_000).catch(
            () => ({ state: 'isolation_unrestored' as const, snapshot_path: null }),
          );
          this.#controlDb.appendEvent({
            taskId: attempt.task_id,
            attemptId: attempt.attempt_id,
            kind: 'tool.bash_exec.isolation_repaired',
            actorPrincipal: `worker:${attempt.worker_id}`,
            payload: {
              call_id: callId,
              command_run_id: commandRunId,
              writable_root: cwdParsed.root,
              phase: 'pre_start',
              ok: repaired.state === 'restored',
            },
          });
          if (repaired.state === 'restored') {
            stdoutChunks.length = 0;
            stderrChunks.length = 0;
            totalBytes = 0;
            logComplete = true;
            outcome = await runner.run(command, {
              ...runOptions,
              deadlineMonotonicMs: performance.now() + effectiveTimeout,
            });
          }
        }
        rawExitCode = outcome.exit_code;
        timedOut = outcome.ended === 'deadline';
        if (outcome.ended === 'cancelled' && signalName === null) signalName = 'SIGKILL';
        if (outcome.ended === 'output_limit') logComplete = false;
        if (outcome.isolation_state === 'isolation_unrestored') {
          isolationUnrestored = true;
          if (outcome.started) unknownOutcome = true;
          if (!cmdAbort.signal.aborted) {
            const repaired = await nativeWorktreeIsolation(this.#worktreeRunnerExe, writableRoot, true, 60_000).catch(
              () => ({ state: 'isolation_unrestored' as const, snapshot_path: null }),
            );
            this.#controlDb.appendEvent({
              taskId: attempt.task_id,
              attemptId: attempt.attempt_id,
              kind: 'tool.bash_exec.isolation_repaired',
              actorPrincipal: `worker:${attempt.worker_id}`,
              payload: {
                call_id: callId,
                command_run_id: commandRunId,
                writable_root: cwdParsed.root,
                phase: 'post_run',
                ok: repaired.state === 'restored',
              },
            });
          }
        }
      } else {
        let spawnExe = resolvedCmd.executable;
        let spawnArgv = resolvedCmd.argv;
        const isPosix = process.platform !== 'win32';

        if (isPosix) {
          const sandboxRes = buildPosixSandboxCommand({
            executable: resolvedCmd.executable,
            argv: resolvedCmd.argv,
            cwd: safeCwd.fullPath,
            srcDir: existsSync(ctx.roots.src) ? realpathSync(ctx.roots.src) : resolve(ctx.roots.src),
            buildDir: existsSync(ctx.roots.build) ? realpathSync(ctx.roots.build) : resolve(ctx.roots.build),
            tmpDir: existsSync(ctx.roots.tmp) ? realpathSync(ctx.roots.tmp) : resolve(ctx.roots.tmp),
            cacheDir: parsedProfile.cacheRoot,
            repoRoot: this.#repoRoot,
          });
          spawnExe = sandboxRes.executable;
          spawnArgv = sandboxRes.argv;
          sandboxBackend = sandboxRes.sandboxBackend;
          sandboxed = sandboxRes.sandboxed;
          sandboxWarning = sandboxRes.warning;
          if (!sandboxRes.sandboxed && sandboxRes.warning) {
            this.#controlDb.appendEvent({
              taskId: attempt.task_id,
              attemptId: attempt.attempt_id,
              kind: 'tool.bash_exec.unsandboxed',
              actorPrincipal: `worker:${attempt.worker_id}`,
              payload: {
                call_id: callId,
                command_run_id: commandRunId,
                sandbox_backend: sandboxRes.sandboxBackend,
                warning: sandboxRes.warning,
              },
            });
          }
        }

        await new Promise<void>((resolveDone) => {
          const child = spawn(spawnExe, spawnArgv, {
            cwd: safeCwd.fullPath,
            env: cleanEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            ...(isPosix ? { detached: true } : {}),
          });
          const killTree = (sig: NodeJS.Signals) => {
            if (isPosix && child.pid) {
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
          let settled = false;
          const timer = setTimeout(() => {
            timedOut = true;
            killTree('SIGKILL');
          }, effectiveTimeout);

          const onCmdAbort = () => {
            if (settled) return;
            signalName = 'SIGKILL';
            killTree('SIGKILL');
          };
          if (cmdAbort.signal.aborted) {
            onCmdAbort();
          } else {
            cmdAbort.signal.addEventListener('abort', onCmdAbort, { once: true });
          }

          const onChunk = (target: Buffer[], chunk: Buffer) => {
            if (totalBytes + chunk.byteLength > maxLogBytes) {
              logComplete = false;
              const room = Math.max(0, maxLogBytes - totalBytes);
              if (room > 0) target.push(Buffer.from(chunk.subarray(0, room)));
              totalBytes = maxLogBytes;
              killTree('SIGKILL');
              return;
            }
            totalBytes += chunk.byteLength;
            target.push(Buffer.from(chunk));
          };

          child.stdout.on('data', (c: Buffer) => onChunk(stdoutChunks, c));
          child.stderr.on('data', (c: Buffer) => onChunk(stderrChunks, c));
          child.on('error', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cmdAbort.signal.removeEventListener('abort', onCmdAbort);
            rawExitCode = null;
            resolveDone();
          });
          child.on('close', (code, sig) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cmdAbort.signal.removeEventListener('abort', onCmdAbort);
            rawExitCode = code;
            signalName = sig ?? signalName;
            resolveDone();
          });
        });
      }
    } finally {
      ctx.abortController.signal.removeEventListener('abort', onAttemptAbort);
    }

    if (isolationUnrestored) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.bash_exec.isolation_unrestored',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, command_run_id: commandRunId, unknown_outcome: unknownOutcome },
      });
      const env = this.makeErrorEnvelope(
        callId,
        unknownOutcome ? 'RESULT_UNKNOWN' : 'SANDBOX_UNAVAILABLE',
        false,
        'Execution domain isolation could not be restored after bash_exec',
        seq,
      );
      this.#controlDb.db
        .prepare(`UPDATE tool_calls SET status = ?, result_json = ? WHERE attempt_id = ? AND operation_key = ?`)
        .run(unknownOutcome ? 'UNKNOWN' : 'FAILED', JSON.stringify(env), attempt.attempt_id, meta.operationKey);
      return env;
    }

    const durationMs = Math.max(0, Math.floor(performance.now() - startMono));
    const stdoutBuf = Buffer.concat(stdoutChunks);
    const stderrBuf = Buffer.concat(stderrChunks);
    const halfMax = Math.floor(MAX_BASH_SUMMARY_BYTES / 2);
    const outSummary = summarizeOutput(stdoutBuf, halfMax, ctx.knownSecrets ?? []);
    const errSummary = summarizeOutput(stderrBuf, MAX_BASH_SUMMARY_BYTES - Buffer.byteLength(outSummary.summary, 'utf8'), ctx.knownSecrets ?? []);

    const fullLog = stripSecrets(
      JSON.stringify({
        command_run_id: commandRunId,
        runner_profile: profile.id,
        raw_exit_code: rawExitCode,
        signal: signalName,
        timed_out: timedOut,
        stdout: stdoutBuf.toString('utf8'),
        stderr: stderrBuf.toString('utf8'),
      }),
      ctx.knownSecrets ?? [],
    );
    const logArt = this.#controlDb.storeArtifact('command_log', fullLog);

    const normalizedStatus = timedOut
      ? 'TIMEOUT'
      : !logComplete
        ? 'OUTPUT_LIMIT'
        : rawExitCode === 0
          ? 'OK'
          : rawExitCode === null
            ? 'UNKNOWN'
            : 'FAILED';

    const seq = this.#controlDb.appendEvent({
      taskId: attempt.task_id,
      attemptId: attempt.attempt_id,
      kind: 'tool.bash_exec.done',
      actorPrincipal: `worker:${attempt.worker_id}`,
      payload: {
        call_id: callId,
        command_run_id: commandRunId,
        runner_profile: profile.id,
        raw_exit_code: rawExitCode,
        normalized_status: normalizedStatus,
        duration_ms: durationMs,
        sandbox_backend: sandboxBackend,
        sandboxed,
      },
    });

    const data = {
      command_run_id: commandRunId,
      source_snapshot_sha256: ctx.manifest.source_manifest_sha256,
      runner_profile_sha256: sha256Prefixed(canonicalJson(profile)),
      raw_exit_code: rawExitCode,
      signal: signalName,
      normalized_status: normalizedStatus,
      duration_ms: durationMs,
      stdout_summary: outSummary.summary,
      stderr_summary: errSummary.summary,
      output_truncated: outSummary.truncated || errSummary.truncated || !logComplete,
      log_artifact_ids: [logArt.artifact_id],
      log_complete: logComplete,
      exported_artifacts: [] as string[],
      sandbox_backend: sandboxBackend,
      sandboxed,
      ...(sandboxWarning !== null ? { sandbox_warning: sandboxWarning } : {}),
    };

    const envelope = this.makeOkEnvelope(callId, data, seq, [logArt.artifact_id]);
    const finalStatus = normalizedStatus === 'UNKNOWN' ? 'UNKNOWN' : 'SUCCEEDED';
    this.#controlDb.db
      .prepare(`UPDATE tool_calls SET status = ?, result_json = ? WHERE attempt_id = ? AND operation_key = ?`)
      .run(finalStatus, JSON.stringify(envelope), attempt.attempt_id, meta.operationKey);

    return envelope;
  }

  private resolveAbsoluteWindowsExe(executable: string): string | null {
    if (isAbsolute(executable)) {
      return existsSync(executable) ? executable : null;
    }
    const found = pyWhich(executable);
    if (found && existsSync(found)) return found;
    if (executable.toLowerCase() === 'powershell.exe' || executable.toLowerCase() === 'powershell') {
      const ps = join(process.env['SystemRoot'] || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      if (existsSync(ps)) return ps;
    }
    return null;
  }

  private parseCommandProfile(
    profile: V2RunnerProfileSpec,
  ): { ok: true; pathEntries: string[]; cacheRoot: string | null; gitConfig: Array<[string, string]> } | { ok: false; reason: string } {
    const cp = profile.command_profile;
    if (!cp) {
      return { ok: true, pathEntries: [], cacheRoot: null, gitConfig: [] };
    }
    const pathEntries: string[] = [];
    if (cp['pathEntries'] !== undefined) {
      if (!Array.isArray(cp['pathEntries'])) {
        return { ok: false, reason: 'command_profile.pathEntries must be an array' };
      }
      for (const entry of cp['pathEntries']) {
        if (typeof entry !== 'string') {
          return { ok: false, reason: 'command_profile.pathEntries must contain only strings' };
        }
        if (entry.trim().length > 0) {
          pathEntries.push(entry);
        }
      }
    }
    let cacheRoot: string | null = null;
    if (cp['cacheRoot'] !== undefined && cp['cacheRoot'] !== null) {
      if (typeof cp['cacheRoot'] !== 'string') {
        return { ok: false, reason: 'command_profile.cacheRoot must be a string' };
      }
      if (cp['cacheRoot'].trim().length > 0) {
        cacheRoot = cp['cacheRoot'];
      }
    }
    const gitConfig: Array<[string, string]> = [];
    if (cp['gitConfig'] !== undefined && cp['gitConfig'] !== null) {
      if (typeof cp['gitConfig'] !== 'object' || Array.isArray(cp['gitConfig'])) {
        return { ok: false, reason: 'command_profile.gitConfig must be an object' };
      }
      for (const [key, value] of Object.entries(cp['gitConfig'] as Record<string, unknown>)) {
        if (!GIT_CONFIG_KEYS.has(key)) {
          return { ok: false, reason: `Disallowed command_profile.gitConfig key "${key}"` };
        }
        if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,32}$/u.test(value)) {
          return { ok: false, reason: `Invalid command_profile.gitConfig value for "${key}"` };
        }
        gitConfig.push([key, value]);
      }
    }
    return { ok: true, pathEntries, cacheRoot, gitConfig };
  }

  private resolveRunnerInvocation(
    profile: V2RunnerProfileSpec,
    args: BashExecArgs,
    gitConfig: ReadonlyArray<readonly [string, string]>,
  ): { ok: true; executable: string; argv: string[]; isGit: boolean } | { ok: false; reason: string } {
    let exe = profile.executable ?? (
      profile.kind === 'bun'
        ? process.execPath
        : profile.kind === 'node'
          ? 'node'
          : profile.kind === 'python' || profile.kind === 'pytest'
            ? (pyWhich('python') ?? pyWhich('python3') ?? (process.platform === 'win32' ? 'python' : 'python3'))
            : profile.kind === 'git-ro'
              ? 'git'
              : profile.kind === 'powershell-clean'
                ? 'powershell.exe'
                : 'sh'
    );
    if (process.platform !== 'win32' && exe === 'python' && !pyWhich('python')) {
      exe = pyWhich('python3') ?? 'python3';
    }
    const exeBase = basename(exe).toLowerCase();
    const isGit = profile.kind === 'git-ro' || exeBase === 'git' || exeBase === 'git.exe';
    const gitConfigArgv = isGit ? gitConfig.flatMap(([k, v]) => ['-c', `${k}=${v}`]) : [];

    if (args.script !== undefined) {
      if (profile.kind === 'powershell-clean') {
        return { ok: true, executable: exe, argv: ['-NoProfile', '-NonInteractive', '-Command', args.script], isGit };
      }
      if (profile.kind === 'posix-sh') {
        return { ok: true, executable: exe, argv: ['-c', args.script], isGit };
      }
      if (profile.kind === 'python') {
        return { ok: true, executable: exe, argv: ['-I', '-B', '-X', 'utf8', '-c', args.script], isGit };
      }
      return { ok: false, reason: `runner_profile kind "${profile.kind}" does not support script` };
    }

    const argv = args.argv ?? [];
    if (argv.length === 0) return { ok: false, reason: 'Empty argv' };

    if (profile.allowed_subcommands && profile.allowed_subcommands.length > 0) {
      if (!profile.allowed_subcommands.includes(argv[0]!)) {
        return { ok: false, reason: `Subcommand "${argv[0]}" not allowed for runner_profile "${profile.id}"` };
      }
    }

    if (profile.kind === 'git-ro') {
      const sub = argv[0]!;
      if (!['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files'].includes(sub)) {
        return { ok: false, reason: `git-ro forbids subcommand "${sub}"` };
      }
      return {
        ok: true,
        executable: exe,
        argv: ['--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...gitConfigArgv, ...argv],
        isGit: true,
      };
    }

    if (profile.kind === 'pytest') {
      return {
        ok: true,
        executable: exe,
        argv: ['-I', '-B', '-X', 'utf8', '-m', 'pytest', '-p', 'no:cacheprovider', ...argv],
        isGit: false,
      };
    }

    if (profile.kind === 'python') {
      return {
        ok: true,
        executable: exe,
        argv: ['-I', '-B', '-X', 'utf8', ...argv],
        isGit: false,
      };
    }

    return { ok: true, executable: exe, argv: [...gitConfigArgv, ...argv], isGit };
  }

  private executeStateRecord(
    ctx: AttemptContext,
    attempt: AttemptRow,
    callId: string,
    args: StateRecordArgs,
  ): V2ToolResultEnvelope {
    const now = utcNow();
    const recordObj = {
      schema_version: '2.0',
      task_id: attempt.task_id,
      attempt_id: attempt.attempt_id,
      worker_name: ctx.manifest.worker_name,
      did: args.did,
      result: args.result,
      next: args.next,
      uncertainties: args.uncertainties,
      recorded_at: now,
    };
    const art = this.#controlDb.storeArtifact('state_record', canonicalJson(recordObj));
    const mdPath = writeCheckpointStateMd(join(this.#repoRoot, '.agent', 'mailbox'), ctx.manifest.worker_name, attempt.attempt_id, {
      did: args.did,
      result: args.result,
      next: args.next,
      uncertainties: args.uncertainties,
      at: now,
    });
    // Also mirror state.md into attempt draft/ directory for terminal deliverable checking
    mkdirSync(ctx.roots.draft, { recursive: true });
    writeFileSync(join(ctx.roots.draft, 'state.md'), readFileSync(mdPath, 'utf8'), 'utf8');

    const seq = this.#controlDb.appendEvent({
      taskId: attempt.task_id,
      attemptId: attempt.attempt_id,
      kind: 'tool.state_record',
      actorPrincipal: `worker:${attempt.worker_id}`,
      payload: { call_id: callId, artifact_id: art.artifact_id, checkpoint: recordObj },
    });

    return this.makeOkEnvelope(
      callId,
      { recorded: true, artifact_id: art.artifact_id, state_md_path: mdPath },
      seq,
      [art.artifact_id],
    );
  }

  private executeMailSend(
    ctx: AttemptContext,
    attempt: AttemptRow,
    meta: {
      callId: string;
      acceptedResponseId: string;
      callIndex: number;
      operationKey: string;
      argsSha: string;
      args: MailSendArgs;
    },
  ): RpcResponseEnvelope {
    const { callId, args } = meta;
    const now = utcNow();

    if (args.to === attempt.worker_id || args.to === ctx.manifest.worker_name) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.mail_send.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, to: args.to, reason: 'self_send_forbidden' },
      });
      return {
        result: this.makeErrorEnvelope(callId, 'POLICY_DENIED', false, `Self-send to "${args.to}" is not permitted`, seq),
        state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
        event_seq: seq,
      };
    }

    const allowedRecipients = MAIL_SEND_ALLOWED_RECIPIENTS[ctx.manifest.role] ?? [];
    if (!allowedRecipients.includes(args.to)) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.mail_send.denied',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, role: ctx.manifest.role, to: args.to, reason: 'recipient_route_forbidden' },
      });
      return {
        result: this.makeErrorEnvelope(
          callId,
          'POLICY_DENIED',
          false,
          `Role "${ctx.manifest.role}" is not permitted to send mail to "${args.to}"`,
          seq,
        ),
        state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
        event_seq: seq,
      };
    }

    // Verify evidence_ids exist and belong to task/attempt
    for (const evId of args.evidence_ids) {
      const ev = this.#controlDb.db
        .prepare('SELECT 1 FROM evidence WHERE evidence_id = ? AND task_id = ?')
        .get(evId, attempt.task_id);
      const art = this.#controlDb.db
        .prepare('SELECT 1 FROM artifacts WHERE artifact_id = ?')
        .get(evId);
      if (!ev && !art) {
        const seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'tool.mail_send.rejected',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { call_id: callId, reason: `Unknown evidence_id: ${evId}` },
        });
        return {
          result: this.makeErrorEnvelope(callId, 'VALIDATION_REJECTED', true, `Unknown evidence_id: ${evId}`, seq),
          state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
          event_seq: seq,
        };
      }
    }

    // Non-terminal mail_send (disposition === null)
    if (args.disposition === null) {
      const msgId = `msg_${randomUUID()}`;
      const bodyJson = canonicalJson({
        ...args,
        from: ctx.manifest.worker_name,
        task_id: attempt.task_id,
        attempt_id: attempt.attempt_id,
      });
      let seq = 0;
      const tx = this.#controlDb.db.transaction(() => {
        this.#controlDb.db
          .prepare(
            `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
             VALUES(?, ?, ?, ?, ?, 'worker', ?, 0, NULL, ?, ?, 'PENDING', ?)`,
          )
          .run(msgId, attempt.task_id, attempt.attempt_id, ctx.manifest.worker_name, args.to, args.kind, bodyJson, sha256Prefixed(bodyJson), now);
        this.#controlDb.db
          .prepare(
            `INSERT INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at)
             VALUES(?, ?, ?, 'READY', NULL, NULL, NULL)`,
          )
          .run(args.to, msgId, attempt.task_id);
        seq = this.#controlDb.appendEvent({
          taskId: attempt.task_id,
          attemptId: attempt.attempt_id,
          kind: 'mail.non_terminal',
          actorPrincipal: `worker:${attempt.worker_id}`,
          payload: { msg_id: msgId, to: args.to, kind: args.kind },
        });
        const env = this.makeOkEnvelope(
          callId,
          { accepted: true, terminal: false, msg_id: msgId, receipt_id: null, event_seq: seq },
          seq,
        );
        this.recordToolCallRow(attempt.attempt_id, meta, 'TRANSACTIONAL', 'SUCCEEDED', env, 'mail_send');
      });
      tx.immediate();
      return {
        result: this.makeOkEnvelope(
          callId,
          { accepted: true, terminal: false, msg_id: msgId, receipt_id: null, event_seq: seq },
          seq,
        ),
        state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
        event_seq: seq,
      };
    }

    // Terminal mail_send (disposition !== null) -> Validate draft deliverables & role schema
    const validationErr = this.validateTerminalDeliverables(ctx, attempt, args);
    if (validationErr !== null) {
      const seq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'tool.mail_send.rejected',
        actorPrincipal: `worker:${attempt.worker_id}`,
        payload: { call_id: callId, reason: validationErr },
      });
      return {
        result: this.makeErrorEnvelope(callId, 'VALIDATION_REJECTED', true, validationErr, seq),
        state_version: this.#controlDb.latestTaskStateVersion(attempt.task_id),
        event_seq: seq,
      };
    }

    // Atomic BEGIN IMMEDIATE finalization per §7.3
    const msgId = `msg_${randomUUID()}`;
    const receiptId = `rcpt_${randomUUID()}`;
    const disposition = args.disposition;
    const bodyObj = {
      ...args,
      from: ctx.manifest.worker_name,
      task_id: attempt.task_id,
      attempt_id: attempt.attempt_id,
      msg_id: msgId,
      finalized_at: now,
    };
    const bodyJson = canonicalJson(bodyObj);
    const bodySha = sha256Prefixed(bodyJson);

    const receiptObj = {
      schema_version: '2.0',
      receipt_id: receiptId,
      attempt_id: attempt.attempt_id,
      task_id: attempt.task_id,
      worker_name: ctx.manifest.worker_name,
      role: ctx.manifest.role,
      phase: ctx.manifest.phase,
      disposition,
      terminal_msg_id: msgId,
      backend_profile: ctx.manifest.backend_profile,
      evidence_ids: args.evidence_ids,
      candidate_manifest_sha256: args.candidate_manifest_sha256,
      commit_oid: args.commit_oid,
      finalized_at: now,
    };
    const receiptJson = canonicalJson(receiptObj);
    const receiptSha = sha256Prefixed(receiptJson);

    let eventSeq = 0;
    let nextStateVersion = 0;
    let resultEnvelope: V2ToolResultEnvelope | undefined;

    const tx = this.#controlDb.db.transaction(() => {
      const freshAttempt = this.#controlDb.getAttempt(attempt.attempt_id);
      if (!freshAttempt || freshAttempt.status !== 'RUNNING' || freshAttempt.fence !== ctx.manifest.fence) {
        throw new RpcHandlerError(-32002, 'Attempt is no longer RUNNING or fence changed', { code: 'STATE_CONFLICT' });
      }
      const task = this.#controlDb.getTask(attempt.task_id) as TaskRow;
      if (!task) {
        throw new RpcHandlerError(-32002, 'Task not found', { code: 'STATE_CONFLICT' });
      }

      // Check all prior tool calls are terminal (none UNKNOWN or RUNNING)
      const nonTerminal = this.#controlDb.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM tool_calls
           WHERE attempt_id = ? AND status IN ('RUNNING', 'UNKNOWN')`,
        )
        .get(attempt.attempt_id) as { cnt: number };
      if (nonTerminal.cnt > 0 && disposition === 'DELIVERED') {
        throw new RpcHandlerError(-32002, 'Cannot finalize DELIVERED while prior tool calls are RUNNING/UNKNOWN', {
          code: 'STATE_CONFLICT',
        });
      }

      // 1. Insert unique terminal outbox message
      this.#controlDb.db
        .prepare(
          `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
           VALUES(?, ?, ?, ?, ?, 'worker', ?, 1, ?, ?, ?, 'DELIVERED', ?)`,
        )
        .run(
          msgId,
          attempt.task_id,
          attempt.attempt_id,
          ctx.manifest.worker_name,
          args.to,
          args.kind,
          disposition,
          bodyJson,
          bodySha,
          now,
        );

      // 2. Insert logical receipt
      this.#controlDb.db
        .prepare(
          `INSERT INTO receipts(receipt_id, attempt_id, receipt_kind, source, disposition, terminal_msg_id, body_json, body_sha256, created_at)
           VALUES(?, ?, 'LOGICAL', 'kernel_finalize', ?, ?, ?, ?, ?)`,
        )
        .run(receiptId, attempt.attempt_id, disposition, msgId, receiptJson, receiptSha, now);

      // 3. ACK claimed inbox messages
      for (const inMsgId of ctx.manifest.inbox_msg_ids) {
        this.#controlDb.db
          .prepare(
            `UPDATE inbox
             SET status = 'ACKED', acked_at = ?
             WHERE msg_id = ? AND task_id = ? AND claim_attempt_id = ? AND status = 'LEASED'`,
          )
          .run(now, inMsgId, attempt.task_id, attempt.attempt_id);
      }

      // 4. Transition attempt -> FINALIZED
      this.#controlDb.db
        .prepare(
          `UPDATE attempts
           SET status = 'FINALIZED', logical_disposition = ?
           WHERE attempt_id = ? AND status = 'RUNNING'`,
        )
        .run(disposition, attempt.attempt_id);

      // 5. Update task state_version (+ status for QUESTION/BLOCKED)
      nextStateVersion = task.state_version + 1;
      const nextTaskStatus =
        disposition === 'QUESTION'
          ? 'WAITING_INPUT'
          : disposition === 'BLOCKED'
            ? 'BLOCKED'
            : task.status;
      const updTask = this.#controlDb.db
        .prepare(
          `UPDATE tasks
           SET status = ?, state_version = ?, updated_at = ?
           WHERE task_id = ? AND state_version = ?`,
        )
        .run(nextTaskStatus, nextStateVersion, now, task.task_id, task.state_version);
      if (updTask.changes !== 1) {
        throw new RpcHandlerError(-32002, 'Task CAS update failed during finalization', { code: 'STATE_CONFLICT' });
      }

      // 6. Append event
      eventSeq = this.#controlDb.appendEvent({
        taskId: attempt.task_id,
        attemptId: attempt.attempt_id,
        kind: 'attempt.finalized',
        actorPrincipal: `worker:${attempt.worker_id}`,
        stateVersionBefore: task.state_version,
        stateVersionAfter: nextStateVersion,
        payload: {
          msg_id: msgId,
          receipt_id: receiptId,
          disposition,
          kind: args.kind,
          to: args.to,
        },
        createdAt: now,
      });

      resultEnvelope = this.makeOkEnvelope(
        callId,
        {
          accepted: true,
          terminal: true,
          msg_id: msgId,
          receipt_id: receiptId,
          event_seq: eventSeq,
        },
        eventSeq,
      );

      // 7. Record mail_send itself SUCCEEDED in tool_calls and requests
      this.recordToolCallRow(attempt.attempt_id, meta, 'TRANSACTIONAL', 'SUCCEEDED', resultEnvelope);
      const retainUntil = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
      this.#controlDb.db
        .prepare(
          `INSERT OR REPLACE INTO requests(principal_scope, idempotency_key, method, attempt_id, request_sha256, state, result_json, created_at, retain_until)
           VALUES(?, ?, 'worker.tool:mail_send', ?, ?, 'COMMITTED', ?, ?, ?)`,
        )
        .run(
          `attempt:${attempt.attempt_id}`,
          meta.operationKey,
          attempt.attempt_id,
          meta.argsSha,
          JSON.stringify(resultEnvelope),
          now,
          retainUntil,
        );
    });

    tx.immediate();

    return {
      result: resultEnvelope!,
      state_version: nextStateVersion,
      event_seq: eventSeq,
    };
  }

  private validateTerminalDeliverables(ctx: AttemptContext, attempt: AttemptRow, args: MailSendArgs): string | null {
    const draftDir = ctx.roots.draft;
    const readDraft = (rel: string): string | null => {
      const p = join(draftDir, rel);
      return existsSync(p) ? readFileSync(p, 'utf8') : null;
    };

    // Validate structured stop report if present (or required for BLOCKED/QUESTION/HANDOFF)
    const stopRaw = readDraft(join('task', 'stop.json'));
    if (stopRaw !== null) {
      let parsedStop: Record<string, unknown>;
      try {
        parsedStop = parseJson(stopRaw) as Record<string, unknown>;
      } catch {
        return 'draft task/stop.json is not valid JSON';
      }
      if (parsedStop['schema_version'] !== '2.1' || parsedStop['disposition'] !== args.disposition) {
        return 'task/stop.json schema_version/disposition mismatch';
      }
      if (typeof parsedStop['reason_code'] !== 'string' || !STOP_REASON_CODES.has(parsedStop['reason_code'])) {
        return 'task/stop.json contains invalid reason_code';
      }
    }

    const requiresDispatcherSchema =
      ctx.manifest.role === 'dispatcher' && (args.disposition === 'DELIVERED' || args.disposition === 'HANDOFF');
    const requiresGatePreBlockedSchema =
      ctx.manifest.role === 'gate-pre' && args.disposition === 'BLOCKED' && readDraft('gate-pre.json') !== null;
    if (args.disposition === 'DELIVERED' || requiresDispatcherSchema || requiresGatePreBlockedSchema) {
      if (ctx.manifest.role === 'executor' && args.candidate_manifest_sha256 === null) {
        return 'executor DELIVERED mail_send requires candidate_manifest_sha256';
      }
      if (ctx.manifest.role === 'executor' && args.disposition === 'DELIVERED') {
        const executorReportRaw = readDraft('executor-report.json');
        if (executorReportRaw !== null) {
          let validReport = executorReportRaw.trim().length > 0;
          if (validReport) {
            try {
              const parsedReport: unknown = parseJson(executorReportRaw);
              validReport = parsedReport !== null && typeof parsedReport === 'object' && !Array.isArray(parsedReport);
              if (validReport && Object.prototype.hasOwnProperty.call(parsedReport, 'dod_evidence_map')) {
                const evidenceMap = (parsedReport as Record<string, unknown>)['dod_evidence_map'];
                validReport = evidenceMap !== null && typeof evidenceMap === 'object' && !Array.isArray(evidenceMap);
              }
            } catch {
              validReport = false;
            }
          }
          if (!validReport) return 'draft/executor-report.json must be a valid JSON object';
        }
      }
      const AUDITOR_REVIEW_ARRAY_KEYS = ['defect_rulings', 'stub_penetration_matrix', 'fanout_review_checks', 'structured_blockers', 'equivalence_rulings', 'jev_advisory_rebuttals'] as const;
      const ALLOWED_AUDITOR_REVIEW_KEYS = new Set<string>([
        'conclusion',
        'return_to',
        'blockers',
        'downstream_notes',
        ...AUDITOR_REVIEW_ARRAY_KEYS,
      ]);
      let auditorReviewObj: Record<string, unknown> | null = null;
      if (ctx.manifest.role === 'auditor' && ctx.requireRoleSchemaValidation !== false) {
        const reviewRaw = readDraft('review.json');
        if (reviewRaw === null) {
          return 'Missing required draft/review.json for auditor terminal mail_send';
        }
        let parsedReview: unknown;
        try {
          parsedReview = parseJson(reviewRaw);
        } catch {
          return 'review.json is invalid JSON';
        }
        if (parsedReview === null || typeof parsedReview !== 'object' || Array.isArray(parsedReview)) {
          return 'review.json must be a JSON object';
        }
        const reviewRec = parsedReview as Record<string, unknown>;
        for (const key of Object.keys(reviewRec)) {
          if (!ALLOWED_AUDITOR_REVIEW_KEYS.has(key)) {
            return `draft/review.json: unexpected property "${key}"`;
          }
        }
        if ('downstream_notes' in reviewRec && typeof reviewRec['downstream_notes'] !== 'string') {
          return 'draft/review.json: /downstream_notes must be string';
        }
        const conclusion = reviewRec['conclusion'];
        if (conclusion !== '通过' && conclusion !== '返工') {
          return 'review.json must contain an explicit conclusion ("通过" or "返工")';
        }
        auditorReviewObj = reviewRec;
      }
      const schemaFile = ROLE_TO_HUB_SCHEMA[ctx.manifest.role];
      if (schemaFile && ctx.requireRoleSchemaValidation !== false) {
        const schemaPath = join(this.#hubSchemasDir, schemaFile);
        if (existsSync(schemaPath)) {
          const reportText = readDraft('report.md');
          const stateText = readDraft('state.md');
          if (ctx.manifest.role === 'dispatcher') {
            const lettersRaw = readDraft('coordinator-letters.json');
            if (lettersRaw === null || lettersRaw.trim().length === 0) {
              return 'Missing required draft deliverable coordinator-letters.json for dispatcher role: write draft/coordinator-letters.json via fs_write before terminal mail_send';
            }
            let letters: unknown[] = [];
            try {
              const parsed = parseJson(lettersRaw);
              if (!Array.isArray(parsed)) return 'coordinator-letters.json must be a JSON array';
              letters = parsed;
            } catch {
              return 'coordinator-letters.json is invalid JSON';
            }
            const payload: Record<string, unknown> = {
              letters,
              state: stateText ?? args.summary,
            };
            // T105: 可选旁路 draft/triage-verdict.json
            const triageRaw = readDraft('triage-verdict.json');
            if (triageRaw !== null) {
              if (triageRaw.trim().length === 0) return 'draft/triage-verdict.json is empty';
              let parsedTriage: unknown;
              try {
                parsedTriage = parseJson(triageRaw);
              } catch {
                return 'draft/triage-verdict.json is not valid JSON';
              }
              if (parsedTriage === null || typeof parsedTriage !== 'object' || Array.isArray(parsedTriage)) {
                return 'draft/triage-verdict.json must be a JSON object';
              }
              payload['triage_verdict'] = parsedTriage;
            }
            // T106: 可选旁路 draft/tombstone.json
            const tombstoneRaw = readDraft('tombstone.json');
            if (tombstoneRaw !== null) {
              if (tombstoneRaw.trim().length === 0) return 'draft/tombstone.json is empty';
              let parsedTombstone: unknown;
              try {
                parsedTombstone = parseJson(tombstoneRaw);
              } catch {
                return 'draft/tombstone.json is not valid JSON';
              }
              if (parsedTombstone === null || typeof parsedTombstone !== 'object' || Array.isArray(parsedTombstone)) {
                return 'draft/tombstone.json must be a JSON object';
              }
              payload['tombstone'] = parsedTombstone;
            }
            // T108 P3: 可选旁路 draft/repo-bounce.json
            const repoBounceRaw = readDraft('repo-bounce.json');
            if (repoBounceRaw !== null) {
              if (repoBounceRaw.trim().length === 0) return 'draft/repo-bounce.json is empty';
              let parsedRepoBounce: unknown;
              try {
                parsedRepoBounce = parseJson(repoBounceRaw);
              } catch {
                return 'draft/repo-bounce.json is not valid JSON';
              }
              if (parsedRepoBounce === null || typeof parsedRepoBounce !== 'object' || Array.isArray(parsedRepoBounce)) {
                return 'draft/repo-bounce.json must be a JSON object';
              }
              payload['repo_bounce'] = parsedRepoBounce;
            }
            // T108 P3: 可选旁路 draft/ballot.json
            const ballotRaw = readDraft('ballot.json');
            if (ballotRaw !== null) {
              if (ballotRaw.trim().length === 0) return 'draft/ballot.json is empty';
              let parsedBallot: unknown;
              try {
                parsedBallot = parseJson(ballotRaw);
              } catch {
                return 'draft/ballot.json is not valid JSON';
              }
              if (parsedBallot === null || typeof parsedBallot !== 'object' || Array.isArray(parsedBallot)) {
                return 'draft/ballot.json must be a JSON object';
              }
              payload['ballot'] = parsedBallot;
            }
            const err = this.validateAgainstRoleSchema(schemaPath, payload);
            if (err !== null) {
              if (tombstoneRaw !== null && err.includes('/tombstone')) {
                return `draft/tombstone.json: ${err}`;
              }
              if (repoBounceRaw !== null && err.includes('/repo_bounce')) {
                return `draft/repo-bounce.json: ${err}`;
              }
              if (ballotRaw !== null && err.includes('/ballot')) {
                return `draft/ballot.json: ${err}`;
              }
              return err;
            }
          } else {
            if (reportText === null || reportText.trim().length === 0) {
              return `Missing required draft deliverable report.md for role ${ctx.manifest.role}`;
            }
            const chineseType =
              args.kind === 'REWORK_DONE'
                ? '返工完成'
                : args.kind === 'QUESTION'
                  ? '提问'
                  : args.kind === 'BLOCKED'
                    ? '阻塞'
                    : args.kind === 'HANDOFF'
                      ? '交接'
                      : '交付';
            const letter: Record<string, unknown> = {
              type: chineseType,
              in_reply_to: args.in_reply_to ?? 'none',
              摘要: args.summary,
              提交: args.commit_oid ?? '无',
              验证: args.verification || '无',
              偏离: args.deviation || '无',
              需协调人决定: args.decision_needed || '无',
              下游须知: '无',
              证据: args.evidence_ids.length > 0 ? args.evidence_ids.join(', ') : '无',
            };
            const extra: Record<string, unknown> = {};
            if (ctx.manifest.role === 'planner') {
              const factsRaw = readDraft('external-facts.json');
              if (factsRaw !== null) {
                try {
                  extra['external_facts'] = parseJson(factsRaw);
                } catch {
                  return 'external-facts.json is invalid JSON';
                }
              } else {
                extra['external_facts'] = [];
              }
              // T112: 读取 repo-navigation.json
              const repoNavRaw = readDraft('repo-navigation.json');
              if (repoNavRaw !== null) {
                if (repoNavRaw.trim().length === 0) return 'draft/repo-navigation.json is empty';
                try {
                  const parsed = parseJson(repoNavRaw);
                  extra['repo_navigation'] = parsed;
                } catch {
                  return 'draft/repo-navigation.json is not valid JSON';
                }
              }
            } else if (ctx.manifest.role === 'contractor') {
              const contractMd = readDraft('contract.md');
              if (contractMd !== null) extra['contract_md'] = contractMd;
              const contractMetaRaw = readDraft('contract-meta.json');
              if (contractMetaRaw !== null) {
                if (contractMetaRaw.trim().length === 0) return 'draft/contract-meta.json is empty';
                let parsedContractMeta: unknown;
                try {
                  parsedContractMeta = parseJson(contractMetaRaw);
                } catch {
                  return 'draft/contract-meta.json is not valid JSON';
                }
                if (parsedContractMeta === null || typeof parsedContractMeta !== 'object' || Array.isArray(parsedContractMeta)) {
                  return 'draft/contract-meta.json must be a JSON object';
                }
                const metaObj = parsedContractMeta as Record<string, unknown>;
                const allowedContractMetaKeys = new Set([
                  'contract_md',
                  'contract_md_file',
                  'gate_compat',
                  'downstream_notes',
                  'surface_policy',
                  'public_surface',
                  'omit_plan_nav_ids',
                  'extra_navigation',
                  'fanout_waivers',
                ]);
                for (const key of Object.keys(metaObj)) {
                  if (!allowedContractMetaKeys.has(key)) {
                    return `draft/contract-meta.json: unexpected property "${key}"`;
                  }
                }
                if ('downstream_notes' in metaObj && typeof metaObj['downstream_notes'] !== 'string') {
                  return 'draft/contract-meta.json: /downstream_notes must be string';
                }
                for (const key of ['contract_md', 'contract_md_file', 'gate_compat', 'surface_policy', 'public_surface', 'omit_plan_nav_ids', 'extra_navigation', 'fanout_waivers'] as const) {
                  if (key in metaObj) {
                    extra[key] = metaObj[key];
                  }
                }
              }
            } else if (ctx.manifest.role === 'auditor') {
              const reviewObj = auditorReviewObj!;
              letter['结论'] = reviewObj['conclusion'];
              letter['退回'] = typeof reviewObj['return_to'] === 'string' && reviewObj['return_to'].trim().length > 0 ? reviewObj['return_to'].trim() : '无';
              letter['阻塞项'] = typeof reviewObj['blockers'] === 'string' && reviewObj['blockers'].trim().length > 0 ? reviewObj['blockers'].trim() : '无';
              if (typeof reviewObj['downstream_notes'] === 'string') {
                const trimmedNotes = reviewObj['downstream_notes'].trim();
                letter['下游须知'] = trimmedNotes.length > 0 ? trimmedNotes : '无';
              }
              for (const key of AUDITOR_REVIEW_ARRAY_KEYS) {
                if (key in reviewObj && reviewObj[key] !== undefined) {
                  extra[key] = reviewObj[key];
                }
              }
            } else if (ctx.manifest.role === 'gate-pre') {
              // T109 B5 + T110 G2: gate-pre 角色从 draft/gate-pre.json 提取字段并当场过角色 schema
              const gatePreRaw = readDraft('gate-pre.json');
              if (gatePreRaw !== null) {
                if (gatePreRaw.trim().length === 0) return 'draft/gate-pre.json is empty';
                let parsedGatePre: unknown;
                try {
                  parsedGatePre = parseJson(gatePreRaw);
                } catch {
                  return 'draft/gate-pre.json is not valid JSON';
                }
                if (parsedGatePre === null || typeof parsedGatePre !== 'object' || Array.isArray(parsedGatePre)) {
                  return 'draft/gate-pre.json must be a JSON object';
                }
                const gatePreObj = parsedGatePre as Record<string, unknown>;
                const allowedMetaKeys = new Set([
                  'static_tests',
                  'dynamic_tests',
                  'positive_patch_file',
                  'downstream_notes',
                  'gate_pre_status',
                  'bound_surface_ids',
                  'signature_gaps',
                ]);
                for (const key of Object.keys(gatePreObj)) {
                  if (!allowedMetaKeys.has(key)) {
                    return `draft/gate-pre.json: unexpected property "${key}"`;
                  }
                }
                if ('downstream_notes' in gatePreObj && typeof gatePreObj['downstream_notes'] !== 'string') {
                  return 'draft/gate-pre.json: /downstream_notes must be string';
                }
                for (const key of [
                  'static_tests',
                  'dynamic_tests',
                  'positive_patch_file',
                  'gate_pre_status',
                  'bound_surface_ids',
                  'signature_gaps',
                ] as const) {
                  if (key in gatePreObj) {
                    extra[key] = gatePreObj[key];
                  }
                }
              }
            } else if (ctx.manifest.role === 'gate-post') {
              // T111 G3: gate-post 角色从 draft/gate-post.json 提取字段并当场过角色 schema
              const gatePostRaw = readDraft('gate-post.json');
              if (gatePostRaw !== null) {
                if (gatePostRaw.trim().length === 0) return 'draft/gate-post.json is empty';
                let parsedGatePost: unknown;
                try {
                  parsedGatePost = parseJson(gatePostRaw);
                } catch {
                  return 'draft/gate-post.json is not valid JSON';
                }
                if (parsedGatePost === null || typeof parsedGatePost !== 'object' || Array.isArray(parsedGatePost)) {
                  return 'draft/gate-post.json must be a JSON object';
                }
                const gatePostObj = parsedGatePost as Record<string, unknown>;
                const allowedPostKeys = new Set([
                  'mutation_spec_file',
                  'unmutated',
                  'candidate_defects',
                  'mutation_meta',
                  'downstream_notes',
                ]);
                for (const key of Object.keys(gatePostObj)) {
                  if (!allowedPostKeys.has(key)) {
                    return `draft/gate-post.json: unexpected property "${key}"`;
                  }
                }
                if ('downstream_notes' in gatePostObj) {
                  if (typeof gatePostObj['downstream_notes'] !== 'string') {
                    return 'draft/gate-post.json: /downstream_notes must be string';
                  }
                  if (gatePostObj['downstream_notes'].trim().length > 0) {
                    letter['下游须知'] = gatePostObj['downstream_notes'].trim();
                  }
                }
                for (const key of [
                  'mutation_spec_file',
                  'unmutated',
                  'candidate_defects',
                  'mutation_meta',
                ] as const) {
                  if (key in gatePostObj) {
                    extra[key] = gatePostObj[key];
                  }
                }
              }
            }
            const payload = {
              letter,
              report: reportText,
              state: stateText ?? '',
              ...extra,
            };
            const err = this.validateAgainstRoleSchema(schemaPath, payload);
            if (err !== null) {
              // T112: planner 的 repo_navigation 错误归因
              if (
                ctx.manifest.role === 'planner'
                && readDraft('repo-navigation.json') !== null
                && err.includes('/repo_navigation')
              ) {
                return `draft/repo-navigation.json: ${err}`;
              }
              // T112: contractor 的 omit_plan_nav_ids 和 extra_navigation 错误归因
              if (
                ctx.manifest.role === 'contractor'
                && readDraft('contract-meta.json') !== null
                && (
                  err.includes('/contract_md')
                  || err.includes('/contract_md_file')
                  || err.includes('/gate_compat')
                  || err.includes('/surface_policy')
                  || err.includes('/public_surface')
                  || err.includes('/omit_plan_nav_ids')
                  || err.includes('/extra_navigation')
                  || err.includes('/fanout_waivers')
                )
              ) {
                return `draft/contract-meta.json: ${err}`;
              }
              if (
                ctx.manifest.role === 'gate-pre'
                && readDraft('gate-pre.json') !== null
                && (
                  err.includes('/static_tests')
                  || err.includes('/dynamic_tests')
                  || err.includes('/positive_patch_file')
                  || err.includes('/gate_pre_status')
                  || err.includes('/bound_surface_ids')
                  || err.includes('/signature_gaps')
                )
              ) {
                return `draft/gate-pre.json: ${err}`;
              }
              if (
                ctx.manifest.role === 'gate-post'
                && readDraft('gate-post.json') !== null
                && (
                  err.includes('/mutation_spec_file')
                  || err.includes('/unmutated')
                  || err.includes('/candidate_defects')
                  || err.includes('/mutation_meta')
                  || err.includes('/downstream_notes')
                )
              ) {
                return `draft/gate-post.json: ${err}`;
              }
              if (
                ctx.manifest.role === 'auditor'
                && readDraft('review.json') !== null
                && AUDITOR_REVIEW_ARRAY_KEYS.some((k) => err.includes('/' + k))
              ) {
                return `draft/review.json: ${err}`;
              }
              return err;
            }
          }
        }
      }
    }

    // Also verify attempt wasn't already finalized
    if (attempt.status !== 'RUNNING') {
      return `Attempt status is ${attempt.status}, expected RUNNING`;
    }
    return null;
  }

  private validateAgainstRoleSchema(schemaPath: string, payload: unknown): string | null {
    let validator = this.#schemaCache.get(schemaPath);
    if (!validator) {
      const schemaRaw = parseJson(readFileSync(schemaPath, 'utf8')) as Record<string, unknown>;
      validator = this.#ajv.compile(schemaRaw);
      this.#schemaCache.set(schemaPath, validator);
    }
    if (!validator(payload)) {
      const details = (validator.errors ?? []).slice(0, 6).map((err) => {
        const path = err.instancePath || '/';
        const params = err.params && typeof err.params === 'object' ? JSON.stringify(err.params) : '';
        return `${path} ${err.message ?? ''}${params ? ` (${params})` : ''}`.trim();
      });
      return `Role deliverable schema validation failed: ${details.length > 0 ? details.join('; ') : 'invalid deliverable'}`;
    }
    return null;
  }

  private recordToolCallRow(
    attemptId: string,
    meta: { acceptedResponseId: string; callIndex: number; operationKey: string; argsSha: string },
    effectClass: 'READ_ONLY' | 'CONTENT_CAS' | 'TRANSACTIONAL' | 'EXTERNAL',
    status: 'SUCCEEDED' | 'FAILED' | 'UNKNOWN',
    envelope: V2ToolResultEnvelope,
    toolName: V2ToolName = 'mail_send',
  ): void {
    this.#controlDb.db
      .prepare(
        `INSERT INTO tool_calls(attempt_id, accepted_response_id, call_index, operation_key, tool_name, args_sha256, effect_class, status, result_json, created_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        attemptId,
        meta.acceptedResponseId,
        meta.callIndex,
        meta.operationKey,
        toolName,
        meta.argsSha,
        effectClass,
        status,
        JSON.stringify(envelope),
        utcNow(),
      );
  }

  private makeOkEnvelope(
    callId: string,
    data: Record<string, unknown>,
    auditEventSeq: number,
    artifactIds: string[] = [],
  ): V2ToolResultEnvelope {
    return {
      schema_version: '2.0',
      call_id: callId,
      ok: true,
      code: 'OK',
      retryable: false,
      data,
      error: null,
      artifact_ids: artifactIds,
      audit_event_seq: auditEventSeq,
    };
  }

  private makeErrorEnvelope(
    callId: string,
    code: V2ToolResultCode,
    retryable: boolean,
    message: string,
    auditEventSeq: number,
    details?: Record<string, unknown>,
  ): V2ToolResultEnvelope {
    return {
      schema_version: '2.0',
      call_id: callId,
      ok: false,
      code,
      retryable,
      data: null,
      error: {
        message,
        ...(details !== undefined ? { details } : {}),
      },
      artifact_ids: [],
      audit_event_seq: auditEventSeq,
    };
  }
}
