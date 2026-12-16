// 多轮自动闭环自我迭代控制器：状态持久化、锁/停止标记、清净检查、守卫与重起续接。
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { utcCompact, utcNow } from "@themis/base/clock";
import { writeTextAtomic } from "@themis/base/fsutil";
import { findBunOnPath, initFileAttributes } from "@themis/base/native";
import { PyOut, pyFloatOf, pyGet, pyStrValue } from "@themis/base/pyfmt";
import { pyStrip } from "@themis/base/pyre";
import { effectiveAllowKernelConfig } from "@themis/dispatcher/contract-plan";
import { repoConfig, sameDir } from "@themis/dispatcher/kernel-config";
import { DispatchError, Repo, git as dispatcherGit } from "@themis/dispatcher/repo";
import { type CommandOut, cmdTaskNew } from "./commands.ts";
import { EXIT_BLOCKED, EXIT_FAIL, EXIT_OK } from "./constants.ts";
import { Engine, type EngineDeps, type EngineRunner, REAL_ENGINE_DEPS, land } from "./engine.ts";
import { parseLetter } from "./letters.ts";
import { DirLock, Hub, letterMain } from "./mailbox.ts";
import { EXIT_RESTART, codeFingerprint } from "./runner.ts";
import { themisCommand } from "./runpd.ts";
import { turnMetrics } from "./spend.ts";
import type { GatePostMode } from "./taskstate.ts";
import {
  type ModelDiscoveryHook,
  type SelfIterateCandidate,
  type SelfIterateDiscoveryContext,
  type SelfIterateRoundSummary,
  collectActiveHubTargetFiles,
  discoverSelfIterateCandidates,
} from "./self-discover.ts";
import {
  type CheckSelfIterateReadinessOptions,
  type SelfIterateReadiness,
  checkSelfIterateReadiness,
} from "./self-readiness.ts";

export const SELF_ITERATE_SCHEMA_VERSION = "themis.self-iterate.v1";
export const SELF_ITERATE_DIR = ".agent/self-iterate";
export const MAX_RESTARTS_PER_ROUND = 10;

export type SelfIterateStatus = "idle" | "running" | "completed" | "stopped" | "failed" | "blocked";

export type SelfIterateStopReason =
  | "max_rounds_reached"
  | "converged_no_candidates"
  | "stop_requested"
  | "max_consecutive_failures"
  | "budget_usd_exceeded"
  | "budget_tokens_exceeded"
  | "wall_clock_exceeded"
  | "post_verify_failed"
  | "readiness_blocked"
  | "dirty_repo_blocked"
  | "lock_blocked"
  | "missing_kernel_key2"
  | "resume_state_invalid"
  | "dry_run_completed";

export interface SelfIterateConfigSummary {
  readonly tier: "L1" | "L2";
  readonly max_rounds: number;
  readonly max_consecutive_failures: number;
  readonly total_cap_usd: number | null;
  readonly total_cap_tokens: number | null;
  readonly max_wall_seconds: number;
  readonly allow_kernel_modify: boolean;
  readonly allow_dirty_repo: boolean;
  readonly allow_dirty_kernel: boolean;
  readonly dry_run: boolean;
}

export interface SelfIterateTotals {
  readonly tasks_created: number;
  readonly tasks_done: number;
  readonly tasks_failed_or_blocked: number;
  readonly cost_usd: number;
  readonly tokens: number;
}

export interface SelfIterateRoundRecord {
  readonly round: number;
  readonly task_id: string | null;
  readonly candidate_id: string;
  readonly slug: string;
  readonly title: string;
  readonly tier: "L1" | "L2";
  readonly base_head: string;
  readonly landed_head: string | null;
  readonly status: "done" | "failed" | "blocked" | "stopped" | "dry_run";
  readonly post_verify_ok: boolean | null;
  readonly post_verify_summary: string | null;
  readonly cost_usd: number;
  readonly tokens: number;
  readonly started_at: string;
  readonly ended_at: string;
  readonly error: string | null;
}

export interface SelfIterateState {
  readonly schema_version: typeof SELF_ITERATE_SCHEMA_VERSION;
  readonly session_id: string;
  readonly repo_root: string;
  readonly status: SelfIterateStatus;
  readonly stop_reason: string | null;
  readonly started_at: string;
  readonly updated_at: string;
  readonly ended_at: string | null;
  readonly config: SelfIterateConfigSummary;
  readonly current_round: number;
  readonly completed_rounds: number;
  readonly consecutive_failures: number;
  readonly totals: SelfIterateTotals;
  readonly attempted_candidate_ids: readonly string[];
  readonly rounds: readonly SelfIterateRoundRecord[];
}

export interface RoundExecutionContext {
  readonly repoRoot: string;
  readonly hub: Hub;
  readonly round: number;
  readonly taskId: string;
  readonly candidate: SelfIterateCandidate;
  readonly tier: "L1" | "L2";
  readonly baseHead: string;
  readonly allowDirtyKernel: boolean;
  readonly allowSelfModify: boolean;
  readonly gatePostMode: GatePostMode;
  readonly signal?: AbortSignal | undefined;
}

export interface RoundExecutionOutcome {
  readonly taskStatus: "done" | "blocked" | "failed" | "stopped";
  readonly landedHead: string | null;
  readonly costUsd: number;
  readonly tokens: number;
  readonly error: string | null;
  readonly restarts?: number;
}

export interface PostRoundVerifyContext {
  readonly repoRoot: string;
  readonly round: number;
  readonly taskId: string;
  readonly candidate: SelfIterateCandidate;
  readonly baseHead: string;
  readonly landedHead: string | null;
}

export interface PostRoundVerifyOutcome {
  readonly ok: boolean;
  readonly summary: string;
}

export interface SelfIterateDriver {
  readonly isTestDriver?: boolean;
  checkReadiness(repoRoot: string): Promise<SelfIterateReadiness>;
  discover(ctx: SelfIterateDiscoveryContext): Promise<readonly SelfIterateCandidate[]>;
  executeRound(ctx: RoundExecutionContext): Promise<RoundExecutionOutcome>;
  verifyPostRound(ctx: PostRoundVerifyContext): Promise<PostRoundVerifyOutcome>;
}

export interface SelfIterateStartOptions {
  readonly repo?: string | null;
  readonly maxRounds?: number | null;
  readonly tier?: "L1" | "L2" | null;
  readonly maxFailures?: number | null;
  readonly capUsd?: number | null;
  readonly capTokens?: number | null;
  readonly maxWallSeconds?: number | null;
  readonly allowKernelModify?: boolean;
  readonly allowDirtyRepo?: boolean;
  readonly allowDirtyKernel?: boolean;
  readonly gatePostMode?: GatePostMode;
  readonly resume?: boolean;
  readonly dryRun?: boolean;
  readonly json?: boolean;
  readonly lockWaitSeconds?: number;
  readonly signal?: AbortSignal;
  readonly codeFingerprint?: () => string;
  readonly respawnOnKernelChange?: (argv: readonly string[], cwd: string) => number;
}

export interface SelfIterateResult {
  readonly exitCode: number;
  readonly state: SelfIterateState;
  readonly readiness: SelfIterateReadiness;
  readonly respawned?: boolean;
}

export interface SelfIterateStatusSnapshot {
  readonly state: SelfIterateState | null;
  readonly readiness: SelfIterateReadiness;
  readonly stop_requested: boolean;
}

export interface SelfIterateStopResult {
  readonly ok: true;
  readonly stop_requested: true;
  readonly stop_file: string;
}

export function selfIterateDir(repoRoot: string): string {
  return join(repoRoot, ".agent", "self-iterate");
}

export function selfIterateStatePath(repoRoot: string): string {
  return join(selfIterateDir(repoRoot), "state.json");
}

export function selfIterateEventsPath(repoRoot: string): string {
  return join(selfIterateDir(repoRoot), "events.jsonl");
}

export function selfIterateLockPath(repoRoot: string): string {
  return join(selfIterateDir(repoRoot), ".lock");
}

export function selfIterateStopPath(repoRoot: string): string {
  return join(selfIterateDir(repoRoot), ".stop");
}

export function isStopRequested(repoRoot: string): boolean {
  return existsSync(selfIterateStopPath(repoRoot));
}

export function clearStopMarker(repoRoot: string): void {
  const stopFile = selfIterateStopPath(repoRoot);
  try {
    unlinkSync(stopFile);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function requestSelfIterateStop(repoRoot: string): SelfIterateStopResult {
  let resolvedRoot = repoRoot;
  try {
    resolvedRoot = Repo.discover(repoRoot).root;
  } catch {
    resolvedRoot = repoRoot;
  }
  const dir = selfIterateDir(resolvedRoot);
  mkdirSync(dir, { recursive: true });
  const stopFile = selfIterateStopPath(resolvedRoot);
  writeTextAtomic(
    stopFile,
    `${JSON.stringify({ pid: process.pid, requested_at: utcNow() }, null, 2)}\n`,
  );
  appendSelfIterateEvent(resolvedRoot, "session.stop_requested", { pid: process.pid });
  return { ok: true, stop_requested: true, stop_file: stopFile };
}

export function readSelfIterateState(repoRoot: string): SelfIterateState | null {
  let resolvedRoot = repoRoot;
  try {
    resolvedRoot = Repo.discover(repoRoot).root;
  } catch {
    resolvedRoot = repoRoot;
  }
  const file = selfIterateStatePath(resolvedRoot);
  if (!existsSync(file)) return null;
  try {
    if (lstatSync(file).isSymbolicLink()) return null;
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<SelfIterateState>;
    if (!raw || typeof raw !== "object" || raw.schema_version !== SELF_ITERATE_SCHEMA_VERSION) return null;
    return raw as SelfIterateState;
  } catch {
    return null;
  }
}

function writeSelfIterateState(repoRoot: string, state: SelfIterateState): void {
  const dir = selfIterateDir(repoRoot);
  mkdirSync(dir, { recursive: true });
  writeTextAtomic(selfIterateStatePath(repoRoot), `${JSON.stringify(state, null, 2)}\n`);
}

function appendSelfIterateEvent(repoRoot: string, event: string, data: Record<string, unknown> = {}): void {
  try {
    const dir = selfIterateDir(repoRoot);
    mkdirSync(dir, { recursive: true });
    const entry = {
      at: utcNow(),
      event,
      ...data,
    };
    appendFileSync(selfIterateEventsPath(repoRoot), `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // 审计事件写入失败不覆盖主状态错误
  }
}

export async function getSelfIterateStatus(
  repoRoot: string,
  readinessOptions?: CheckSelfIterateReadinessOptions,
): Promise<SelfIterateStatusSnapshot> {
  const readiness = await checkSelfIterateReadiness(repoRoot, readinessOptions);
  const resolvedRoot = readiness.repo_root;
  return {
    state: readSelfIterateState(resolvedRoot),
    readiness,
    stop_requested: isStopRequested(resolvedRoot),
  };
}

function gitPorcelain(repoRoot: string): string {
  const proc = dispatcherGit(["status", "--porcelain"], repoRoot);
  if (proc.status !== 0) return "__git_status_failed__";
  return pyStrip(proc.stdout.toString("utf8"));
}

function gitHead(repoRoot: string): string {
  const proc = dispatcherGit(["rev-parse", "HEAD"], repoRoot);
  return proc.status === 0 ? pyStrip(proc.stdout.toString("utf8")) : "";
}

interface ConfigSelfIterateDefaults {
  readonly defaultTier: "L1" | "L2";
  readonly maxRounds: number;
  readonly maxConsecutiveFailures: number;
  readonly totalCapUsd: number | null;
  readonly totalCapTokens: number | null;
  readonly maxWallSeconds: number;
  readonly postRoundChecks: readonly string[];
}

function readConfigDefaults(repoRoot: string): ConfigSelfIterateDefaults {
  const defaults: ConfigSelfIterateDefaults = {
    defaultTier: "L1",
    maxRounds: 3,
    maxConsecutiveFailures: 2,
    totalCapUsd: null,
    totalCapTokens: null,
    maxWallSeconds: 7200,
    postRoundChecks: [],
  };
  try {
    const cfg = repoConfig(new Repo(repoRoot));
    const sec = cfg.get("self_iterate");
    if (!(sec instanceof Map)) return defaults;
    const tierVal = sec.get("default_tier");
    const defaultTier: "L1" | "L2" = tierVal === "L2" ? "L2" : "L1";
    const roundsVal = sec.get("max_rounds");
    const maxRounds = typeof roundsVal === "bigint" && roundsVal >= 1n ? Number(roundsVal) : defaults.maxRounds;
    const failVal = sec.get("max_consecutive_failures");
    const maxConsecutiveFailures = typeof failVal === "bigint" && failVal >= 1n ? Number(failVal) : defaults.maxConsecutiveFailures;
    const capUsdVal = sec.get("total_cap_usd");
    const totalCapUsd =
      typeof capUsdVal === "number" || typeof capUsdVal === "bigint" ? pyFloatOf(capUsdVal) : defaults.totalCapUsd;
    const capTokensVal = sec.get("total_cap_tokens");
    const totalCapTokens = typeof capTokensVal === "bigint" && capTokensVal > 0n ? Number(capTokensVal) : defaults.totalCapTokens;
    const wallVal = sec.get("max_wall_seconds");
    const maxWallSeconds = typeof wallVal === "bigint" && wallVal >= 60n ? Number(wallVal) : defaults.maxWallSeconds;
    const checksVal = sec.get("post_round_checks");
    const postRoundChecks = Array.isArray(checksVal)
      ? checksVal.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
      : [];
    return {
      defaultTier,
      maxRounds,
      maxConsecutiveFailures,
      totalCapUsd,
      totalCapTokens,
      maxWallSeconds,
      postRoundChecks,
    };
  } catch {
    return defaults;
  }
}

export function nextMonotonicTaskId(hub: Hub): string {
  const state = hub.loadState();
  let maxNum = 0;
  for (const key of state.tasks().keys()) {
    const m = /^T(\d{3,6})$/.exec(String(key));
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `T${String(maxNum + 1).padStart(3, "0")}`;
}

export function sumTaskSpend(hub: Hub, taskId: string): { readonly costUsd: number; readonly tokens: number } {
  let costUsd = 0;
  let tokens = 0;
  for (const row of turnMetrics(hub)) {
    if (pyStrValue(pyGet(row, "task")) !== taskId) continue;
    const c = pyGet(row, "cost_usd");
    if (typeof c === "number" || typeof c === "bigint") costUsd += pyFloatOf(c);
    const p = pyGet(row, "prompt_tokens");
    const o = pyGet(row, "output_tokens");
    if (typeof p === "bigint") tokens += Number(p);
    if (typeof o === "bigint") tokens += Number(o);
  }
  return { costUsd, tokens };
}

function readTaskTerminalStatus(hub: Hub, taskId: string): "active" | "done" | "blocked" | "failed" | "stopped" {
  const ts = hub.loadState().tasks().get(taskId);
  if (!(ts instanceof Map)) return "failed";
  const st = pyStrValue(pyGet(ts, "status"));
  if (st === "done" || st === "blocked" || st === "failed" || st === "stopped" || st === "active") return st;
  return "failed";
}

function runCommandShellOrArgv(cmdLine: string, cwd: string): { readonly ok: boolean; readonly output: string } {
  const tokens = cmdLine.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { ok: true, output: "" };
  const res = spawnSync(tokens[0] as string, tokens.slice(1), {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    timeout: 600_000,
  });
  const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim();
  return { ok: res.status === 0, output: combined.slice(-1000) };
}

async function runLiveHubTaskChild(
  repoRoot: string,
  taskId: string,
  allowDirtyKernel: boolean,
  signal?: AbortSignal,
): Promise<number> {
  const cmd = themisCommand(repoRoot, [
    "hub",
    "run",
    "--task",
    taskId,
    "--idle-exit",
    "10",
    "--poll",
    "0.5",
    ...(allowDirtyKernel ? ["--allow-dirty-kernel"] : []),
  ]);
  return await new Promise<number>((resolveExit) => {
    const child = spawn(cmd[0] as string, cmd.slice(1), {
      cwd: repoRoot,
      stdio: "ignore",
      windowsHide: true,
    });
    const onAbort = (): void => {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
    };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    child.on("error", () => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolveExit(1);
    });
    child.on("close", (code) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolveExit(code ?? 1);
    });
  });
}

/** 生产默认闭环驱动：调用真实 readiness / discover / `themis hub run --task` 子进程与 post-round 校验。 */
export function createLiveSelfIterateDriver(options?: {
  readonly modelDiscover?: ModelDiscoveryHook;
  readonly readinessOptions?: CheckSelfIterateReadinessOptions;
}): SelfIterateDriver {
  return {
    isTestDriver: false,
    checkReadiness: (repoRoot) => checkSelfIterateReadiness(repoRoot, options?.readinessOptions),
    discover: (ctx) => discoverSelfIterateCandidates(ctx, options?.modelDiscover),
    async executeRound(ctx): Promise<RoundExecutionOutcome> {
      let restarts = 0;
      let lastError: string | null = null;
      for (;;) {
        if (ctx.signal?.aborted || isStopRequested(ctx.repoRoot)) {
          return {
            taskStatus: "stopped",
            landedHead: null,
            ...sumTaskSpend(ctx.hub, ctx.taskId),
            error: "收到停止请求",
            restarts,
          };
        }
        const exitCode = await runLiveHubTaskChild(ctx.repoRoot, ctx.taskId, ctx.allowDirtyKernel, ctx.signal);
        const taskStatus = readTaskTerminalStatus(ctx.hub, ctx.taskId);
        if (exitCode === EXIT_RESTART && taskStatus === "active") {
          restarts += 1;
          if (restarts > MAX_RESTARTS_PER_ROUND) {
            lastError = `${ctx.taskId} 在单轮内触发 EXIT_RESTART=${EXIT_RESTART} 超过上限（${MAX_RESTARTS_PER_ROUND} 次）`;
            break;
          }
          continue;
        }
        if (taskStatus === "done") {
          return {
            taskStatus: "done",
            landedHead: gitHead(ctx.repoRoot) || null,
            ...sumTaskSpend(ctx.hub, ctx.taskId),
            error: null,
            restarts,
          };
        }
        if (taskStatus === "blocked" || taskStatus === "failed" || taskStatus === "stopped") {
          return {
            taskStatus,
            landedHead: null,
            ...sumTaskSpend(ctx.hub, ctx.taskId),
            error: `${ctx.taskId} 以状态 ${taskStatus} 结束（hub run exit=${exitCode}）`,
            restarts,
          };
        }
        lastError = `${ctx.taskId} 仍处于 active 状态但 hub run 已退出（exit=${exitCode}）`;
        break;
      }
      return {
        taskStatus: "failed",
        landedHead: null,
        ...sumTaskSpend(ctx.hub, ctx.taskId),
        error: lastError,
        restarts,
      };
    },
    async verifyPostRound(ctx): Promise<PostRoundVerifyOutcome> {
      const dirty = gitPorcelain(ctx.repoRoot);
      if (dirty !== "") {
        return { ok: false, summary: `落地后工作区仍有未提交改动：${dirty.slice(0, 200)}` };
      }
      const cfgDefaults = readConfigDefaults(ctx.repoRoot);
      for (const cmd of cfgDefaults.postRoundChecks) {
        const res = runCommandShellOrArgv(cmd, ctx.repoRoot);
        if (!res.ok) {
          return { ok: false, summary: `post_round_checks 失败（${cmd}）：${res.output}` };
        }
      }
      const tsDir = join(ctx.repoRoot, "ts");
      if (cfgDefaults.postRoundChecks.length === 0 && existsSync(join(tsDir, "tsconfig.json"))) {
        const bunBin = findBunOnPath(process.env as Record<string, string>) ?? process.execPath;
        const res = spawnSync(bunBin, ["run", "typecheck"], {
          cwd: tsDir,
          encoding: "utf8",
          windowsHide: true,
          timeout: 300_000,
        });
        if (res.status !== 0) {
          const tailOut = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim().slice(-600);
          return { ok: false, summary: `bun run typecheck 失败：${tailOut}` };
        }
      }
      return { ok: true, summary: `HEAD=${(ctx.landedHead ?? "").slice(0, 12)} 校验通过` };
    },
  };
}

export interface EngineSelfIterateDriverOptions {
  readonly runner: EngineRunner;
  readonly engineDeps?: EngineDeps;
  readonly discover?: ModelDiscoveryHook;
  readonly verifyPostRound?: (ctx: PostRoundVerifyContext) => Promise<PostRoundVerifyOutcome>;
  readonly maxStepsPerRound?: number;
}

/**
 * 注入真实 EngineRunner 的离线闭环驱动：走完整 Hub + Engine + acceptContract + acceptGatePost + finalize + git HEAD 前进。
 */
export function createEngineSelfIterateDriver(options: EngineSelfIterateDriverOptions): SelfIterateDriver {
  const deps = options.engineDeps ?? REAL_ENGINE_DEPS;
  const maxSteps = options.maxStepsPerRound ?? 200;
  return {
    isTestDriver: true,
    checkReadiness: (repoRoot) => checkSelfIterateReadiness(repoRoot, { testDriver: true }),
    discover: (ctx) => discoverSelfIterateCandidates(ctx, options.discover),
    async executeRound(ctx): Promise<RoundExecutionOutcome> {
      const engine = new Engine(ctx.hub, options.runner, ctx.taskId, deps);
      let steps = 0;
      while (steps < maxSteps) {
        if (ctx.signal?.aborted || isStopRequested(ctx.repoRoot)) {
          return {
            taskStatus: "stopped",
            landedHead: null,
            ...sumTaskSpend(ctx.hub, ctx.taskId),
            error: "收到停止请求",
          };
        }
        const passes = ctx.hub.unread("exec-step").filter((p) => {
          if (letterMain(p) !== ctx.taskId) return false;
          const [meta] = parseLetter(readFileSync(p, "utf8"));
          return meta.get("type") === "通过";
        });
        if (passes.length > 0) {
          const passPath = passes[0] as string;
          const [meta] = parseLetter(readFileSync(passPath, "utf8"));
          const blockers = await land(ctx.hub, engine, passPath, meta, deps);
          if (blockers.length > 0) {
            return {
              taskStatus: "blocked",
              landedHead: null,
              ...sumTaskSpend(ctx.hub, ctx.taskId),
              error: `结项受阻：${blockers.map(pyStrValue).join("、")}`,
            };
          }
          steps += 1;
          const afterLandStatus = readTaskTerminalStatus(ctx.hub, ctx.taskId);
          if (afterLandStatus !== "active") {
            return {
              taskStatus: afterLandStatus,
              landedHead: afterLandStatus === "done" ? gitHead(ctx.repoRoot) || null : null,
              ...sumTaskSpend(ctx.hub, ctx.taskId),
              error: afterLandStatus === "done" ? null : `${ctx.taskId} 状态变为 ${afterLandStatus}`,
            };
          }
          continue;
        }
        const progressed = await engine.step();
        steps += 1;
        const status = readTaskTerminalStatus(ctx.hub, ctx.taskId);
        if (status !== "active") {
          return {
            taskStatus: status,
            landedHead: status === "done" ? gitHead(ctx.repoRoot) || null : null,
            ...sumTaskSpend(ctx.hub, ctx.taskId),
            error: status === "done" ? null : `${ctx.taskId} 以状态 ${status} 结束`,
          };
        }
        if (!progressed) {
          return {
            taskStatus: "failed",
            landedHead: null,
            ...sumTaskSpend(ctx.hub, ctx.taskId),
            error: `${ctx.taskId} 无可推进信件且仍停留在 active`,
          };
        }
      }
      return {
        taskStatus: "failed",
        landedHead: null,
        ...sumTaskSpend(ctx.hub, ctx.taskId),
        error: `${ctx.taskId} 超过单轮最大步数（${maxSteps}）`,
      };
    },
    async verifyPostRound(ctx): Promise<PostRoundVerifyOutcome> {
      if (options.verifyPostRound) return options.verifyPostRound(ctx);
      const dirty = gitPorcelain(ctx.repoRoot);
      if (dirty !== "") {
        return { ok: false, summary: `落地后工作区存在未提交改动：${dirty.slice(0, 200)}` };
      }
      return { ok: true, summary: `HEAD=${(ctx.landedHead ?? "").slice(0, 12)} 洁净落地验证通过` };
    },
  };
}

function buildResumeRespawnArgs(repoRoot: string, cfg: ConfigSelfIterateDefaults, opts: SelfIterateStartOptions, state: SelfIterateState): string[] {
  const args = [
    "self-iterate",
    "start",
    "--resume",
    "--repo",
    repoRoot,
    "--max-rounds",
    String(state.config.max_rounds),
    "--tier",
    state.config.tier,
    "--max-failures",
    String(state.config.max_consecutive_failures),
    "--max-wall-seconds",
    String(state.config.max_wall_seconds),
  ];
  if (state.config.total_cap_usd !== null) args.push("--cap-usd", String(state.config.total_cap_usd));
  if (state.config.total_cap_tokens !== null) args.push("--cap-tokens", String(state.config.total_cap_tokens));
  if (state.config.allow_kernel_modify) args.push("--allow-kernel-modify");
  if (state.config.allow_dirty_repo) args.push("--allow-dirty-repo");
  if (state.config.allow_dirty_kernel) args.push("--allow-dirty-kernel");
  if (opts.json) args.push("--json");
  void cfg;
  return args;
}

function makeQuietTaskOut(out: CommandOut, jsonMode: boolean): CommandOut {
  if (!jsonMode) return out;
  return {
    print: (text = "") => {
      if (text) out.printErr(text);
    },
    printErr: (text = "") => {
      if (text) out.printErr(text);
    },
  };
}

function makeBlockedState(
  repoRoot: string,
  config: SelfIterateConfigSummary,
  stopReason: SelfIterateStopReason,
): SelfIterateState {
  const now = utcNow();
  return {
    schema_version: SELF_ITERATE_SCHEMA_VERSION,
    session_id: `si-${utcCompact()}-${randomBytes(3).toString("hex")}`,
    repo_root: repoRoot,
    status: "blocked",
    stop_reason: stopReason,
    started_at: now,
    updated_at: now,
    ended_at: now,
    config,
    current_round: 0,
    completed_rounds: 0,
    consecutive_failures: 0,
    totals: {
      tasks_created: 0,
      tasks_done: 0,
      tasks_failed_or_blocked: 0,
      cost_usd: 0,
      tokens: 0,
    },
    attempted_candidate_ids: [],
    rounds: [],
  };
}

/**
 * 运行多轮闭环自我迭代主控制器。
 */
export async function runSelfIterate(
  options: SelfIterateStartOptions = {},
  driver?: SelfIterateDriver,
  out: CommandOut = new PyOut(),
): Promise<SelfIterateResult> {
  await initFileAttributes();
  const activeDriver = driver ?? createLiveSelfIterateDriver();

  let repoRoot: string;
  try {
    repoRoot = Repo.discover(options.repo ?? null).root;
  } catch (error) {
    const fallbackRoot = options.repo ?? process.cwd();
    const readiness = await activeDriver.checkReadiness(fallbackRoot);
    const config: SelfIterateConfigSummary = {
      tier: options.tier ?? "L1",
      max_rounds: options.maxRounds ?? 3,
      max_consecutive_failures: options.maxFailures ?? 2,
      total_cap_usd: options.capUsd ?? null,
      total_cap_tokens: options.capTokens ?? null,
      max_wall_seconds: options.maxWallSeconds ?? 7200,
      allow_kernel_modify: Boolean(options.allowKernelModify),
      allow_dirty_repo: Boolean(options.allowDirtyRepo),
      allow_dirty_kernel: Boolean(options.allowDirtyKernel),
      dry_run: Boolean(options.dryRun),
    };
    const blocked = makeBlockedState(fallbackRoot, config, "readiness_blocked");
    if (!options.json) out.printErr(`ERROR: ${(error as Error).message}`);
    return { exitCode: EXIT_BLOCKED, state: blocked, readiness };
  }

  const cfgDefaults = readConfigDefaults(repoRoot);
  const tier: "L1" | "L2" = options.tier ?? cfgDefaults.defaultTier;
  const maxRounds = options.maxRounds ?? cfgDefaults.maxRounds;
  const maxConsecutiveFailures = options.maxFailures ?? cfgDefaults.maxConsecutiveFailures;
  const totalCapUsd = options.capUsd !== undefined ? options.capUsd : cfgDefaults.totalCapUsd;
  const totalCapTokens = options.capTokens !== undefined ? options.capTokens : cfgDefaults.totalCapTokens;
  const maxWallSeconds = options.maxWallSeconds ?? cfgDefaults.maxWallSeconds;
  const allowKernelModify = Boolean(options.allowKernelModify);
  const allowDirtyRepo = Boolean(options.allowDirtyRepo);
  const allowDirtyKernel = Boolean(options.allowDirtyKernel);
  const dryRun = Boolean(options.dryRun);
  const configSummary: SelfIterateConfigSummary = {
    tier,
    max_rounds: maxRounds,
    max_consecutive_failures: maxConsecutiveFailures,
    total_cap_usd: totalCapUsd,
    total_cap_tokens: totalCapTokens,
    max_wall_seconds: maxWallSeconds,
    allow_kernel_modify: allowKernelModify,
    allow_dirty_repo: allowDirtyRepo,
    allow_dirty_kernel: allowDirtyKernel,
    dry_run: dryRun,
  };

  // 1. 拿取控制循环并发锁
  let lock: DirLock;
  try {
    lock = new DirLock(selfIterateLockPath(repoRoot), options.lockWaitSeconds ?? 1).acquire();
  } catch {
    const readiness = await activeDriver.checkReadiness(repoRoot);
    const blocked = makeBlockedState(repoRoot, configSummary, "lock_blocked");
    if (!options.json) out.printErr("ERROR: 已有另一轮 self-iterate 控制器正在运行");
    return { exitCode: EXIT_BLOCKED, state: blocked, readiness };
  }

  let lockReleased = false;
  const releaseLock = (): void => {
    if (!lockReleased) {
      lockReleased = true;
      lock.release();
    }
  };

  let state: SelfIterateState;
  let readiness: SelfIterateReadiness;
  let needRespawn = false;
  const fpFn = options.codeFingerprint ?? (() => codeFingerprint(null));

  try {
    // 2. Clean-repo 守卫（不带 --ignored）
    const dirtyBefore = gitPorcelain(repoRoot);
    if (dirtyBefore !== "" && !allowDirtyRepo) {
      readiness = await activeDriver.checkReadiness(repoRoot);
      state = makeBlockedState(repoRoot, configSummary, "dirty_repo_blocked");
      writeSelfIterateState(repoRoot, state);
      appendSelfIterateEvent(repoRoot, "session.blocked", { reason: "dirty_repo_blocked" });
      if (!options.json) out.printErr("ERROR: 仓库存在未提交改动，拒绝启动自我迭代（或显式传入 --allow-dirty-repo）");
      return { exitCode: EXIT_BLOCKED, state, readiness };
    }

    // 3. Key 2 校验：--allow-kernel-modify 必须同时在仓库生效配置中启用 allow_kernel_modification
    if (allowKernelModify && !effectiveAllowKernelConfig(new Repo(repoRoot))) {
      readiness = await activeDriver.checkReadiness(repoRoot);
      state = makeBlockedState(repoRoot, configSummary, "missing_kernel_key2");
      writeSelfIterateState(repoRoot, state);
      appendSelfIterateEvent(repoRoot, "session.blocked", { reason: "missing_kernel_key2" });
      if (!options.json) {
        out.printErr("ERROR: 已传入 --allow-kernel-modify，但仓库生效配置缺少 self_iterate.allow_kernel_modification: true（Key 2）");
      }
      return { exitCode: EXIT_BLOCKED, state, readiness };
    }

    // 4. 模型与运行环境就绪守卫
    readiness = await activeDriver.checkReadiness(repoRoot);
    if (!readiness.ready) {
      state = makeBlockedState(repoRoot, configSummary, "readiness_blocked");
      writeSelfIterateState(repoRoot, state);
      appendSelfIterateEvent(repoRoot, "session.blocked", {
        reason: "readiness_blocked",
        blockers: readiness.blockers,
      });
      if (!options.json) {
        out.printErr(`ERROR: 自我迭代就绪检查未通过（${readiness.blockers[0] ?? "未配置模型"}）`);
      }
      return { exitCode: EXIT_BLOCKED, state, readiness };
    }

    // 5. 初始化或恢复 state.json
    const hub = new Hub(repoRoot);
    if (!dryRun) hub.ensure();
    clearStopMarker(repoRoot);

    let startRound = 1;
    let attemptedIds: string[] = [];
    let rounds: SelfIterateRoundRecord[] = [];
    let completedRounds = 0;
    let consecutiveFailures = 0;
    let tasksCreated = 0;
    let tasksDone = 0;
    let tasksFailedOrBlocked = 0;
    let totalCostUsd = 0;
    let totalTokens = 0;
    let sessionId = `si-${utcCompact()}-${randomBytes(3).toString("hex")}`;
    let startedAt = utcNow();

    if (options.resume) {
      const prev = readSelfIterateState(repoRoot);
      if (prev === null || !sameDir(prev.repo_root, repoRoot)) {
        state = makeBlockedState(repoRoot, configSummary, "resume_state_invalid");
        if (!options.json) out.printErr("ERROR: --resume 找不到有效的 .agent/self-iterate/state.json 或 repo_root 不匹配");
        return { exitCode: EXIT_BLOCKED, state, readiness };
      }
      sessionId = prev.session_id;
      startedAt = prev.started_at;
      completedRounds = prev.completed_rounds;
      consecutiveFailures = prev.consecutive_failures;
      tasksCreated = prev.totals.tasks_created;
      tasksDone = prev.totals.tasks_done;
      tasksFailedOrBlocked = prev.totals.tasks_failed_or_blocked;
      totalCostUsd = prev.totals.cost_usd;
      totalTokens = prev.totals.tokens;
      attemptedIds = [...prev.attempted_candidate_ids];
      rounds = [...prev.rounds];
      startRound = completedRounds + 1;
    }

    const wallStartMs = Date.now();
    const snapshot = (
      status: SelfIterateStatus,
      stopReason: string | null,
      currentRound: number,
      endedAt: string | null,
    ): SelfIterateState => ({
      schema_version: SELF_ITERATE_SCHEMA_VERSION,
      session_id: sessionId,
      repo_root: repoRoot,
      status,
      stop_reason: stopReason,
      started_at: startedAt,
      updated_at: utcNow(),
      ended_at: endedAt,
      config: configSummary,
      current_round: currentRound,
      completed_rounds: completedRounds,
      consecutive_failures: consecutiveFailures,
      totals: {
        tasks_created: tasksCreated,
        tasks_done: tasksDone,
        tasks_failed_or_blocked: tasksFailedOrBlocked,
        cost_usd: Number(totalCostUsd.toFixed(6)),
        tokens: totalTokens,
      },
      attempted_candidate_ids: [...attemptedIds],
      rounds: [...rounds],
    });

    state = snapshot("running", null, startRound, null);
    if (!dryRun) {
      writeSelfIterateState(repoRoot, state);
      appendSelfIterateEvent(repoRoot, options.resume ? "session.resumed" : "session.started", {
        session_id: sessionId,
        start_round: startRound,
        max_rounds: maxRounds,
        tier,
      });
    }

    let exitCode = EXIT_OK;
    const taskOut = makeQuietTaskOut(out, Boolean(options.json));
    const gatePostMode: GatePostMode = options.gatePostMode ?? (tier === "L1" ? "contract_checks" : "whitebox_mutate");

    for (let round = startRound; round <= maxRounds; round += 1) {
      if (isStopRequested(repoRoot) || options.signal?.aborted) {
        state = snapshot("stopped", "stop_requested", round, utcNow());
        if (!dryRun) {
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.stopped", { reason: "stop_requested", round });
        }
        exitCode = EXIT_OK;
        break;
      }

      if (consecutiveFailures >= maxConsecutiveFailures) {
        state = snapshot("failed", "max_consecutive_failures", round, utcNow());
        if (!dryRun) {
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.failed", { reason: "max_consecutive_failures", round });
        }
        exitCode = EXIT_FAIL;
        break;
      }

      const wallElapsedSec = (Date.now() - wallStartMs) / 1000;
      if (wallElapsedSec >= maxWallSeconds) {
        state = snapshot("stopped", "wall_clock_exceeded", round, utcNow());
        if (!dryRun) {
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.stopped", { reason: "wall_clock_exceeded", round });
        }
        exitCode = EXIT_OK;
        break;
      }

      if (totalCapUsd !== null && totalCostUsd >= totalCapUsd) {
        state = snapshot("stopped", "budget_usd_exceeded", round, utcNow());
        if (!dryRun) {
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.stopped", { reason: "budget_usd_exceeded", round });
        }
        exitCode = EXIT_OK;
        break;
      }

      if (totalCapTokens !== null && totalTokens >= totalCapTokens) {
        state = snapshot("stopped", "budget_tokens_exceeded", round, utcNow());
        if (!dryRun) {
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.stopped", { reason: "budget_tokens_exceeded", round });
        }
        exitCode = EXIT_OK;
        break;
      }

      if (!allowDirtyRepo && gitPorcelain(repoRoot) !== "") {
        state = snapshot("blocked", "dirty_repo_blocked", round, utcNow());
        if (!dryRun) {
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.blocked", { reason: "dirty_repo_blocked", round });
        }
        exitCode = EXIT_BLOCKED;
        break;
      }

      state = snapshot("running", null, round, null);
      if (!dryRun) {
        writeSelfIterateState(repoRoot, state);
        appendSelfIterateEvent(repoRoot, "round.started", { round });
      }

      const baseHead = gitHead(repoRoot);
      const priorRounds: SelfIterateRoundSummary[] = rounds.map((r) => ({
        round: r.round,
        candidate_id: r.candidate_id,
        title: r.title,
        status: r.status,
        landed_head: r.landed_head,
      }));
      const discoveryCtx: SelfIterateDiscoveryContext = {
        repoRoot,
        tier,
        allowKernelModify,
        limit: 20,
        attemptedCandidateIds: [...attemptedIds],
        activeTargetFiles: [...collectActiveHubTargetFiles(repoRoot)],
        priorRounds,
        baseHead,
      };
      const discovered = await activeDriver.discover(discoveryCtx);
      const eligible = discovered.filter(
        (cand) => !attemptedIds.includes(cand.id) && (allowKernelModify || !cand.allow_kernel_self_modify),
      );
      if (eligible.length === 0) {
        state = snapshot("completed", dryRun ? "dry_run_completed" : "converged_no_candidates", round, utcNow());
        if (!dryRun) {
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.completed", { reason: "converged_no_candidates", round });
        }
        exitCode = EXIT_OK;
        break;
      }

      const candidate = eligible[0] as SelfIterateCandidate;
      const roundStartedAt = utcNow();
      if (!dryRun) {
        appendSelfIterateEvent(repoRoot, "round.discovered", {
          round,
          candidate_id: candidate.id,
          slug: candidate.slug,
          category: candidate.category,
        });
      }

      if (dryRun) {
        attemptedIds.push(candidate.id);
        rounds.push({
          round,
          task_id: null,
          candidate_id: candidate.id,
          slug: candidate.slug,
          title: candidate.title,
          tier,
          base_head: baseHead,
          landed_head: null,
          status: "dry_run",
          post_verify_ok: null,
          post_verify_summary: "dry-run preview only",
          cost_usd: 0,
          tokens: 0,
          started_at: roundStartedAt,
          ended_at: utcNow(),
          error: null,
        });
        completedRounds += 1;
        continue;
      }

      // 执行前先持久化 attempted_candidate_ids 保证幂等
      attemptedIds.push(candidate.id);
      const taskId = nextMonotonicTaskId(hub);
      const preFp = fpFn();
      const allowSelfModify = allowKernelModify && candidate.allow_kernel_self_modify;
      state = snapshot("running", null, round, null);
      writeSelfIterateState(repoRoot, state);

      const briefTempDir = mkdtempSync(join(tmpdir(), "themis-self-iterate-brief-"));
      try {
        try {
          chmodSync(briefTempDir, 0o700);
        } catch {
          // Best-effort on Windows
        }
        const briefPath = join(briefTempDir, "brief.md");
        writeFileSync(briefPath, candidate.brief, { encoding: "utf8", mode: 0o600 });
        await cmdTaskNew(
          {
            repo: repoRoot,
            task: taskId,
            slug: candidate.slug,
            title: candidate.title,
            brief: briefPath,
            tier,
            allow_self_modify: allowSelfModify,
            gate_post_mode: gatePostMode,
          },
          taskOut,
        );
      } finally {
        rmSync(briefTempDir, { recursive: true, force: true });
      }
      tasksCreated += 1;
      appendSelfIterateEvent(repoRoot, "round.task_created", {
        round,
        task_id: taskId,
        candidate_id: candidate.id,
        allow_self_modify: allowSelfModify,
        gate_post_mode: gatePostMode,
      });

      const execOutcome = await activeDriver.executeRound({
        repoRoot,
        hub,
        round,
        taskId,
        candidate,
        tier,
        baseHead,
        allowDirtyKernel,
        allowSelfModify,
        gatePostMode,
        signal: options.signal,
      });
      totalCostUsd += execOutcome.costUsd;
      totalTokens += execOutcome.tokens;
      appendSelfIterateEvent(repoRoot, "round.executed", {
        round,
        task_id: taskId,
        task_status: execOutcome.taskStatus,
        landed_head: execOutcome.landedHead,
        cost_usd: execOutcome.costUsd,
        tokens: execOutcome.tokens,
      });

      if (execOutcome.taskStatus === "done") {
        const landedHead = execOutcome.landedHead ?? gitHead(repoRoot);
        const verify = await activeDriver.verifyPostRound({
          repoRoot,
          round,
          taskId,
          candidate,
          baseHead,
          landedHead,
        });
        appendSelfIterateEvent(repoRoot, "round.verified", {
          round,
          task_id: taskId,
          ok: verify.ok,
          summary: verify.summary,
        });

        if (!verify.ok) {
          consecutiveFailures += 1;
          tasksFailedOrBlocked += 1;
          rounds.push({
            round,
            task_id: taskId,
            candidate_id: candidate.id,
            slug: candidate.slug,
            title: candidate.title,
            tier,
            base_head: baseHead,
            landed_head: landedHead,
            status: "failed",
            post_verify_ok: false,
            post_verify_summary: verify.summary,
            cost_usd: execOutcome.costUsd,
            tokens: execOutcome.tokens,
            started_at: roundStartedAt,
            ended_at: utcNow(),
            error: verify.summary,
          });
          state = snapshot("failed", "post_verify_failed", round, utcNow());
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "round.failed", {
            round,
            task_id: taskId,
            reason: "post_verify_failed",
            summary: verify.summary,
          });
          exitCode = EXIT_FAIL;
          break;
        }

        consecutiveFailures = 0;
        completedRounds += 1;
        tasksDone += 1;
        rounds.push({
          round,
          task_id: taskId,
          candidate_id: candidate.id,
          slug: candidate.slug,
          title: candidate.title,
          tier,
          base_head: baseHead,
          landed_head: landedHead,
          status: "done",
          post_verify_ok: true,
          post_verify_summary: verify.summary,
          cost_usd: execOutcome.costUsd,
          tokens: execOutcome.tokens,
          started_at: roundStartedAt,
          ended_at: utcNow(),
          error: null,
        });
        state = snapshot("running", null, round, null);
        writeSelfIterateState(repoRoot, state);
        appendSelfIterateEvent(repoRoot, "round.completed", {
          round,
          task_id: taskId,
          landed_head: landedHead,
        });

        // 若已落地轮次改动了内核代码，且还有后续轮次，先落盘、放锁再以 --resume 重起新进程加载新代码
        if (round < maxRounds && (!activeDriver.isTestDriver || options.respawnOnKernelChange !== undefined)) {
          const postFp = fpFn();
          if (postFp !== preFp) {
            needRespawn = true;
            state = snapshot("running", "restarted_for_kernel_reload", round, null);
            writeSelfIterateState(repoRoot, state);
            appendSelfIterateEvent(repoRoot, "session.kernel_reload_respawn", {
              round,
              pre_fp: preFp.slice(0, 12),
              post_fp: postFp.slice(0, 12),
            });
            break;
          }
        }
      } else {
        consecutiveFailures += 1;
        tasksFailedOrBlocked += 1;
        rounds.push({
          round,
          task_id: taskId,
          candidate_id: candidate.id,
          slug: candidate.slug,
          title: candidate.title,
          tier,
          base_head: baseHead,
          landed_head: null,
          status: execOutcome.taskStatus,
          post_verify_ok: null,
          post_verify_summary: null,
          cost_usd: execOutcome.costUsd,
          tokens: execOutcome.tokens,
          started_at: roundStartedAt,
          ended_at: utcNow(),
          error: execOutcome.error,
        });
        appendSelfIterateEvent(repoRoot, "round.failed", {
          round,
          task_id: taskId,
          status: execOutcome.taskStatus,
          error: execOutcome.error,
        });

        if (execOutcome.taskStatus === "stopped" && (isStopRequested(repoRoot) || options.signal?.aborted)) {
          state = snapshot("stopped", "stop_requested", round, utcNow());
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.stopped", { reason: "stop_requested", round });
          exitCode = EXIT_OK;
          break;
        }
        if (consecutiveFailures >= maxConsecutiveFailures) {
          state = snapshot("failed", "max_consecutive_failures", round, utcNow());
          writeSelfIterateState(repoRoot, state);
          appendSelfIterateEvent(repoRoot, "session.failed", { reason: "max_consecutive_failures", round });
          exitCode = EXIT_FAIL;
          break;
        }
        state = snapshot("running", null, round, null);
        writeSelfIterateState(repoRoot, state);
      }
    }

    if (needRespawn) {
      const respawnArgs = buildResumeRespawnArgs(repoRoot, cfgDefaults, options, state);
      releaseLock();
      if (options.respawnOnKernelChange) {
        const childCode = options.respawnOnKernelChange(respawnArgs, repoRoot);
        const latest = readSelfIterateState(repoRoot) ?? state;
        return { exitCode: childCode, state: latest, readiness, respawned: true };
      }
      const cmd = themisCommand(repoRoot, respawnArgs);
      const child = spawnSync(cmd[0] as string, cmd.slice(1), {
        cwd: repoRoot,
        stdio: ["ignore", options.json ? "pipe" : "inherit", "inherit"],
        encoding: "utf8",
        windowsHide: true,
      });
      const childCode = child.status ?? EXIT_FAIL;
      const latest = readSelfIterateState(repoRoot) ?? state;
      return { exitCode: childCode, state: latest, readiness, respawned: true };
    }

    if (state.status === "running") {
      const stopReason: SelfIterateStopReason = dryRun ? "dry_run_completed" : "max_rounds_reached";
      state = snapshot("completed", stopReason, maxRounds, utcNow());
      if (!dryRun) {
        writeSelfIterateState(repoRoot, state);
        appendSelfIterateEvent(repoRoot, "session.completed", { reason: stopReason, completed_rounds: completedRounds });
      }
      exitCode = EXIT_OK;
    }

    return { exitCode, state, readiness };
  } finally {
    releaseLock();
  }
}

export function formatReadinessSummary(readiness: SelfIterateReadiness): string {
  const lines = [
    `self-iterate readiness: ${readiness.ready ? "READY" : "NOT READY"} (mode=${readiness.mode}, repo=${readiness.repo_root})`,
  ];
  for (const role of readiness.roles) {
    lines.push(
      `  - ${role.post}: ${role.ready ? "ok" : "blocked"} (${role.provider}/${role.model}, auth=${role.auth_mode}, profile=${role.profile ?? "default"})`,
    );
    for (const p of role.problems) lines.push(`      * ${p}`);
  }
  if (readiness.warnings.length > 0) {
    lines.push("警告:");
    for (const w of readiness.warnings) lines.push(`  ! ${w}`);
  }
  if (readiness.blockers.length > 0) {
    lines.push("阻塞项:");
    for (const b of readiness.blockers) lines.push(`  x ${b}`);
  }
  if (readiness.next_steps.length > 0) {
    lines.push("下一步:");
    for (const s of readiness.next_steps) lines.push(`  > ${s}`);
  }
  return lines.join("\n");
}
