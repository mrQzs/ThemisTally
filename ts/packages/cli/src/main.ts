// ThemisTally 3.0 Native CLI Router (Step ⑥: pure Bun/TS, zero Python, zero --pyargs-b64).
import "@themis/base/parent-env";
import "@themis/base/harden";
import { statSync } from "node:fs";
import os from "node:os";
import { resolve } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import { PyCrash, PyOut } from "@themis/base/pyfmt";
import { PyJsonError, type PyValue } from "@themis/base/pyjson";
import { redactTokens } from "@themis/base/secrets";
import { CONFIG_COMMANDS, runConfig } from "@themis/config/cli";
import { reportScreenBattery } from "@themis/config/decisions";
import { decisionsSession } from "@themis/config/decisions-client";
import { doctorDecisions } from "@themis/config/doctor-decisions";
import { type MergeGlobalMode, resolveGlobalConfigHome } from "@themis/config/global-store";
import { bindingTuple, resolveRoleExecutor } from "@themis/config/roles-binding";
import { configErrors } from "@themis/config/roles-check";
import { localCommand } from "@themis/config/roles-local";
import { commitTrailers, validTrailer } from "@themis/config/validate";
import type { AccountSummary } from "@themis/quizs-auth/accounts";
import { type SyncAdaptersArgs, cmdSyncAdapters } from "@themis/dispatcher/adapters";
import { type CleanupArgs, type MarkArgs, type WaitArgs, cmdCleanup, cmdMark, cmdWait } from "@themis/dispatcher/attempt-commands";
import { type BranchArgs, cmdBranch } from "@themis/dispatcher/branch";
import { type BaselineArgs, type CheckArgs, type VerdictArgs, cmdBaseline, cmdCheck, cmdVerdict } from "@themis/dispatcher/check-commands";
import { type CollectArgs, cmdCollect } from "@themis/dispatcher/collect";
import { type DeriveJsonArgs, type PlanContext, type ValidateArgs, cmdDeriveJson, cmdValidate } from "@themis/dispatcher/contract-plan";
import { type DecisionsArgs, cmdDecisions } from "@themis/dispatcher/decisions-replay";
import { type DoctorArgs, type DoctorContext, cmdDoctor } from "@themis/dispatcher/doctor";
import { type IntegrateArgs, cmdIntegrate } from "@themis/dispatcher/integrate";
import { LogsError, type ListArgs, type ShowArgs, cmdList, cmdShow } from "@themis/dispatcher/logs";
import { type CatArgs, cmdCat } from "@themis/dispatcher/logs-cat";
import { type SearchArgs, cmdSearch } from "@themis/dispatcher/logs-search";
import { type UsageArgs, cmdUsage } from "@themis/dispatcher/logs-usage";
import { type MetricsArgs, cmdMetrics } from "@themis/dispatcher/metrics";
import { type MutateArgs, cmdMutate } from "@themis/dispatcher/mutate";
import { type PrepareArgs, type PrepareContext, TOOL_VERSION, cmdPrepare } from "@themis/dispatcher/prepare";
import { type ReleaseCheckArgs, cmdReleaseCheck } from "@themis/dispatcher/release-check";
import { DispatchError, Repo } from "@themis/dispatcher/repo";
import { type ReviewDraftArgs, cmdReviewDraft } from "@themis/dispatcher/review-draft";
import { type RunArgs, type RunContext, cmdRun } from "@themis/dispatcher/run";
import type { SessionFactory } from "@themis/dispatcher/run-health";
import { type SmokeArgs, cmdSmoke } from "@themis/dispatcher/smoke";
import { type StatusArgs, cmdStatus } from "@themis/dispatcher/status";
import type { CommandArgs } from "@themis/hub/commands";
import type { UiArgs } from "@themis/ui/main";
import { resolveKitRoot, resolveLocalKitRoot } from "./assets.ts";
import { runInstallCommand } from "./install.ts";

const EXIT_CRASH = 1;
const EXIT_USAGE = 2;
const LOCK_WAIT_SECONDS = 30;
const ALL_TS_IMPL: Readonly<Record<string, string>> = {
  readonly: "ts",
  config: "ts",
  dispatcher: "ts",
  hub: "ts",
};

class CliUsageError extends Error {
  override readonly name = "CliUsageError";
}

function runtimeString(): string {
  const bunVer = (globalThis as { Bun?: { version?: string } }).Bun?.version ?? process.versions["bun"] ?? "1.4.2";
  return `bun@${bunVer}`;
}

function platformString(): string {
  const family = process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "Darwin" : "Linux";
  return `${family}-${os.release()}-${os.arch()}`;
}

function crash(out: PyOut, error: unknown): number {
  const kind = error instanceof PyCrash || error instanceof PyJsonError ? error.kind : "Error";
  out.printErr(`崩溃：${kind}: ${(error as Error).message}`);
  return EXIT_CRASH;
}

function dispatchFailure(out: PyOut, error: unknown): number {
  if (error instanceof CliUsageError) {
    out.printErr(`ERROR: ${error.message}`);
    return EXIT_USAGE;
  }
  if (error instanceof DispatchError) {
    out.printErr(`ERROR: ${redactTokens(error.message)}`);
    return error.code;
  }
  return crash(out, error);
}

function runDispatcher(out: PyOut, body: () => number): number {
  try {
    return body();
  } catch (error) {
    return dispatchFailure(out, error);
  }
}

async function runDispatcherAsync(out: PyOut, body: () => Promise<number>): Promise<number> {
  try {
    return await body();
  } catch (error) {
    return dispatchFailure(out, error);
  }
}

async function runBuffered(body: (out: PyOut) => Promise<number> | number): Promise<number> {
  const out = new PyOut({ bufferStdout: true });
  try {
    return await body(out);
  } catch (error) {
    return dispatchFailure(out, error);
  } finally {
    out.flush();
  }
}

function runLogs(out: PyOut, body: () => number): number {
  try {
    return body();
  } catch (error) {
    if (error instanceof CliUsageError) {
      out.printErr(`ERROR: ${error.message}`);
      return EXIT_USAGE;
    }
    if (error instanceof LogsError) {
      out.printErr(`ERROR: ${error.message}`);
      return error.code;
    }
    if (error instanceof PyJsonError && error.kind === "RecursionError") {
      out.printErr(`ERROR: RecursionError: ${error.message}`);
      return 1;
    }
    return crash(out, error);
  }
}

function tryRepoRoot(repoArg: string | null): string | null {
  try {
    return Repo.discover(repoArg).root;
  } catch {
    return repoArg ? resolve(repoArg) : null;
  }
}

function nativePlanContext(repoArg: string | null): PlanContext {
  const repoRoot = tryRepoRoot(repoArg);
  const kitRoot = resolveKitRoot(repoRoot);
  return { kitRoot, kernelImpl: ALL_TS_IMPL, roles: { resolveRoleExecutor } };
}

function nativePrepareContext(repoArg: string | null): PrepareContext {
  return {
    ...nativePlanContext(repoArg),
    roles: { resolveRoleExecutor, configErrors, bindingTuple },
    platform: platformString(),
    python: runtimeString(),
  };
}

function sessionsFor(repoArg: string | null, out: PyOut): SessionFactory {
  const kitRoot = nativePlanContext(repoArg).kitRoot;
  return (config, agentDir, recordPath, point) => decisionsSession(config, agentDir, recordPath, point, { kitRoot, out });
}

function helpText(): string {
  return [
    `themis ${TOOL_VERSION} (${runtimeString()}) — ThemisTally 3.0 CLI`,
    "",
    "用法: themis [--repo <DIR>] <command> [options]",
    "",
    "全局选项:",
    "  --repo <DIR>       目标 Git 仓库路径（默认从当前目录向上查找）",
    "  --version          显示版本号并退出",
    "  -h, --help         显示帮助信息",
    "",
    "核心调度器命令:",
    "  status [TASK] [--assess] [--json]",
    "  validate <PLAN_KEY>",
    "  derive-json <PLAN_KEY> [--title T] [--force] [--print-only]",
    "  baseline <PLAN_KEY> [--only ID] [--keep-workspace]",
    "  prepare <PLAN_KEY>",
    "  run <RUN_DIR> [--timeout SEC]",
    "  collect <RUN_DIR> [--recover]",
    "  check <RUN_DIR> [--only ID] [--fresh] [--keep-workspace] [--timeout-at-least ID=SEC]",
    "  mutate [RUN_DIR] --spec FILE [--keep-workspace] [--tree DIR] [--out FILE] [--check-anchors]",
    "  wait <RUN_DIR> [--timeout SEC] [--interval SEC] [--assess] [--assess-interval SEC]",
    "  verdict <RUN_DIR> --verdict V --review FILE [--failure-class C] [--waive ID...] [--decided-by W] [--human-minutes M] [--note N]",
    "  branch <RUN_DIR> [--name B] [--rework] [--trailer K=V...] [--no-config-trailers]",
    "  review-draft <RUN_DIR> [--out FILE] [--force]",
    "  integrate <RUN_DIR> [--name B] [--dry-run] [--skip ID] [--reason R] [--recheck] [--while-running] [--json] [--merge-base SHA]",
    "  mark <RUN_DIR> <INTEGRATED|ABANDONED|SUPERSEDED> [--ref R] [--reason R] [--force]",
    "  cleanup <RUN_DIR> [--force]",
    "  decisions [replay] [TASK] [--json] [--out FILE]",
    "  metrics [--out FILE]",
    "  release-check [--allow RULE...] [--denylist FILE]",
    "  sync-adapters [--check]",
    "  doctor [--provider P] [--model M] [--thinking T] [--out FILE] [--probe-decisions]",
    "  smoke --provider P --model M [--thinking T] [--timeout SEC] [--out FILE] [--keep] [--json] [--dry-run]",
    "",
    "日志 / 配置 / 认证 / 插件 / Hub / 安装 / 管理台:",
    "  logs list|show|cat|search|usage ...",
    "  auth providers [--json]  (15 提供方：含 8 订阅 OAuth + 6 官方 API + custom-api 自定义中转)",
    "  auth login --provider <ID> [--account ID] [--mode pkce|device_code|token|api_key] [--token TOKEN | --api-key KEY] [--base-url URL] [--api-format FMT] [--model MODEL] [--label LABEL] [--notes NOTE] [--no-browser] [--code CODE] [--json]",
    "  auth update --account ID [--label L] [--base-url URL] [--api-format FMT] [--model M] [--notes N] [--api-key KEY] [--json]",
    "  auth test [--account ID] [--provider P --base-url URL --api-key KEY] [--json]",
    "  auth list|usage|refresh|logout ...",
    "  config [--global] show|validate|set|unset|history|rollback|init|decisions|secret|runtime|models|profile|role|preset|doctor|quizs|hub ...",
    "  config role match [--answers JSON|PATH] [--scope all|hub|dispatcher] [--include-all-dispatcher] [--apply] [--global] [--json]",
    "  config role apply-all --profile ID [--include-all-dispatcher] [--global] [--json]",
    "  plugins list|show|verify|enable|disable ...",
    "  hub init|task|send|exec-recheck|take|metrics|status|run|exclusive|owner-sweep ...",
    "  self-iterate readiness|discover|start|status|stop ...",
    "  install <TARGET> [--force] [--merge-global auto|prefer-global|prefer-repo] [--sync-global] | update <TARGET> [--force] [--merge-global ...] | check <TARGET>",
    "  ui (--repo DIR | --global) --desktop --assets <DIR> [--transcript DIR...] [--idle-timeout SEC]",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Generic Flag / Positional Parser
// ---------------------------------------------------------------------------

interface OptionSpec {
  readonly type: "string" | "boolean";
  readonly multiple?: boolean;
  readonly short?: string;
}

interface ParsedCli {
  readonly values: Record<string, string | boolean | string[] | undefined>;
  readonly positionals: string[];
  readonly restAfterDoubleDash: string[];
}

function parseFlags(argv: readonly string[], specs: Record<string, OptionSpec>, stopAtDoubleDash = false): ParsedCli {
  const values: Record<string, string | boolean | string[] | undefined> = {};
  const positionals: string[] = [];
  let restAfterDoubleDash: string[] = [];

  const shortMap = new Map<string, string>();
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.short) shortMap.set(spec.short, name);
  }

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] as string;
    if (token === "--") {
      const rest = argv.slice(i + 1);
      if (stopAtDoubleDash) {
        restAfterDoubleDash = rest;
      } else {
        positionals.push(...rest);
      }
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const rawName = eq >= 0 ? token.slice(2, eq) : token.slice(2);
      const spec = specs[rawName];
      if (!spec) throw new CliUsageError(`未知选项：--${rawName}`);
      if (spec.type === "boolean") {
        if (eq >= 0) throw new CliUsageError(`选项 --${rawName} 不接受取值`);
        values[rawName] = true;
      } else {
        let val: string;
        if (eq >= 0) {
          val = token.slice(eq + 1);
        } else {
          i += 1;
          if (i >= argv.length) throw new CliUsageError(`选项 --${rawName} 缺少参数值`);
          val = argv[i] as string;
        }
        if (spec.multiple) {
          const prev = (values[rawName] as string[] | undefined) ?? [];
          prev.push(val);
          values[rawName] = prev;
        } else {
          values[rawName] = val;
        }
      }
      continue;
    }
    if (token.startsWith("-") && token.length > 1) {
      const shortName = token.slice(1);
      const mapped = shortMap.get(shortName);
      if (!mapped) throw new CliUsageError(`未知选项：-${shortName}`);
      const spec = specs[mapped] as OptionSpec;
      if (spec.type === "boolean") {
        values[mapped] = true;
      } else {
        i += 1;
        if (i >= argv.length) throw new CliUsageError(`选项 -${shortName} 缺少参数值`);
        const val = argv[i] as string;
        if (spec.multiple) {
          const prev = (values[mapped] as string[] | undefined) ?? [];
          prev.push(val);
          values[mapped] = prev;
        } else {
          values[mapped] = val;
        }
      }
      continue;
    }
    positionals.push(token);
  }
  return { values, positionals, restAfterDoubleDash };
}

function strOpt(parsed: ParsedCli, name: string, fallback: string | null = null): string | null {
  const v = parsed.values[name];
  return typeof v === "string" ? v : fallback;
}

function boolOpt(parsed: ParsedCli, name: string): boolean {
  return parsed.values[name] === true;
}

function listOpt(parsed: ParsedCli, name: string): string[] {
  const v = parsed.values[name];
  return Array.isArray(v) ? v : [];
}

function intOpt(parsed: ParsedCli, name: string, fallback: bigint): bigint;
function intOpt(parsed: ParsedCli, name: string, fallback: null): bigint | null;
function intOpt(parsed: ParsedCli, name: string, fallback: bigint | null): bigint | null {
  const raw = strOpt(parsed, name, null);
  if (raw === null) return fallback;
  if (!/^-?\d+$/.test(raw)) throw new CliUsageError(`选项 --${name} 需要整数：${raw}`);
  return BigInt(raw);
}

function numOpt(parsed: ParsedCli, name: string, fallback: number): number;
function numOpt(parsed: ParsedCli, name: string, fallback: null): number | null;
function numOpt(parsed: ParsedCli, name: string, fallback: number | null): number | null {
  const raw = strOpt(parsed, name, null);
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new CliUsageError(`选项 --${name} 需要数字：${raw}`);
  return n;
}

function reqPos(positionals: readonly string[], index: number, label: string): string {
  const val = positionals[index];
  if (val === undefined || val === "") throw new CliUsageError(`缺少必需参数：<${label}>`);
  return val;
}

function reqOpt(parsed: ParsedCli, name: string): string {
  const val = strOpt(parsed, name, null);
  if (val === null || val === "") throw new CliUsageError(`缺少必需选项：--${name}`);
  return val;
}

function noExtraPos(positionals: readonly string[], expectedMax: number): void {
  if (positionals.length > expectedMax) {
    throw new CliUsageError(`多余的位置参数：${positionals.slice(expectedMax).join(" ")}`);
  }
}

function isDirOnDisk(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Global pre-scan for --repo / --version / --help
// ---------------------------------------------------------------------------

interface PreScan {
  readonly globalRepo: string | null;
  readonly repoExplicit: boolean;
  readonly rest: string[];
  readonly versionFlag: boolean;
  readonly helpFlag: boolean;
}

function preScanGlobal(argv: readonly string[]): PreScan {
  let globalRepo: string | null = null;
  let repoExplicit = false;
  let versionFlag = false;
  let helpFlag = false;
  const rest: string[] = [];
  let afterCommand = false;

  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i] as string;
    if (tok === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    if (!afterCommand) {
      if (tok === "--version") {
        versionFlag = true;
        continue;
      }
      if (tok === "-h" || tok === "--help") {
        helpFlag = true;
        continue;
      }
      if (tok === "--repo") {
        i += 1;
        if (i >= argv.length) throw new CliUsageError("选项 --repo 缺少参数值");
        globalRepo = argv[i] as string;
        repoExplicit = true;
        continue;
      }
      if (tok.startsWith("--repo=")) {
        globalRepo = tok.slice("--repo=".length);
        repoExplicit = true;
        continue;
      }
      if (!tok.startsWith("-")) {
        afterCommand = true;
      }
    }
    rest.push(tok);
  }
  return { globalRepo, repoExplicit, rest, versionFlag, helpFlag };
}

// ---------------------------------------------------------------------------
// Subcommand Routers
// ---------------------------------------------------------------------------

async function routeSelfIterate(rest: readonly string[], globalRepo: string | null, out: PyOut): Promise<number> {
  const kitRoot = resolveKitRoot(tryRepoRoot(globalRepo));
  if (!resolveLocalKitRoot(tryRepoRoot(globalRepo))) {
    process.env["THEMIS_KIT_ROOT"] = kitRoot;
  }
  const sub = rest[0];
  if (!sub || sub === "-h" || sub === "--help") {
    out.print(helpText());
    return 0;
  }
  const subArgv = rest.slice(1);
  const { checkSelfIterateReadiness } = await import("@themis/hub/self-readiness");
  const { scanSelfIterateCandidates } = await import("@themis/hub/self-discover");
  const {
    formatReadinessSummary,
    getSelfIterateStatus,
    requestSelfIterateStop,
    runSelfIterate,
  } = await import("@themis/hub/self-iterate");
  const { EXIT_BLOCKED } = await import("@themis/hub/constants");

  switch (sub) {
    case "readiness": {
      const p = parseFlags(subArgv, { repo: { type: "string" }, json: { type: "boolean" } });
      noExtraPos(p.positionals, 0);
      const repoArg = strOpt(p, "repo", globalRepo) ?? process.cwd();
      const readiness = await checkSelfIterateReadiness(repoArg);
      if (boolOpt(p, "json")) {
        out.print(JSON.stringify(readiness, null, 2));
      } else {
        out.print(formatReadinessSummary(readiness));
      }
      return readiness.ready ? 0 : EXIT_BLOCKED;
    }
    case "discover": {
      const p = parseFlags(subArgv, {
        repo: { type: "string" },
        limit: { type: "string" },
        tier: { type: "string" },
        json: { type: "boolean" },
      });
      noExtraPos(p.positionals, 0);
      const limitRaw = intOpt(p, "limit", 20n);
      if (limitRaw < 1n || limitRaw > 100n) {
        throw new CliUsageError(`--limit 必须是 1 到 100 之间的整数：${limitRaw}`);
      }
      const tierRaw = strOpt(p, "tier", "L1")!.trim().toUpperCase();
      if (tierRaw !== "L1" && tierRaw !== "L2") {
        throw new CliUsageError(`--tier 只能是 L1 或 L2：${tierRaw}`);
      }
      const repoRoot = Repo.discover(strOpt(p, "repo", globalRepo)).root;
      const candidates = scanSelfIterateCandidates(repoRoot, {
        limit: Number(limitRaw),
        tier: tierRaw,
        includeKernelTargets: true,
      });
      if (boolOpt(p, "json")) {
        out.print(JSON.stringify({ ok: true, repo_root: repoRoot, candidates, count: candidates.length }, null, 2));
      } else {
        out.print(`discover (${repoRoot}): 共 ${candidates.length} 条候选`);
        for (const c of candidates) {
          out.print(`  [${c.id}] (${c.category}, priority=${c.priority}, kernel=${c.allow_kernel_self_modify}) ${c.title}`);
        }
      }
      return 0;
    }
    case "start": {
      const p = parseFlags(subArgv, {
        repo: { type: "string" },
        "max-rounds": { type: "string" },
        tier: { type: "string" },
        "max-failures": { type: "string" },
        "cap-usd": { type: "string" },
        "cap-tokens": { type: "string" },
        "max-wall-seconds": { type: "string" },
        "allow-kernel-modify": { type: "boolean" },
        "allow-dirty-repo": { type: "boolean" },
        "allow-dirty-kernel": { type: "boolean" },
        resume: { type: "boolean" },
        "dry-run": { type: "boolean" },
        json: { type: "boolean" },
      });
      noExtraPos(p.positionals, 0);
      const maxRoundsBig = intOpt(p, "max-rounds", null);
      if (maxRoundsBig !== null && (maxRoundsBig < 1n || maxRoundsBig > 50n)) {
        throw new CliUsageError(`--max-rounds 必须是 1 到 50 之间的整数：${maxRoundsBig}`);
      }
      const tierOptRaw = strOpt(p, "tier", null);
      let tier: "L1" | "L2" | null = null;
      if (tierOptRaw !== null) {
        const upper = tierOptRaw.trim().toUpperCase();
        if (upper !== "L1" && upper !== "L2") throw new CliUsageError(`--tier 只能是 L1 或 L2：${tierOptRaw}`);
        tier = upper;
      }
      const maxFailuresBig = intOpt(p, "max-failures", null);
      if (maxFailuresBig !== null && (maxFailuresBig < 1n || maxFailuresBig > 10n)) {
        throw new CliUsageError(`--max-failures 必须是 1 到 10 之间的整数：${maxFailuresBig}`);
      }
      const capUsd = numOpt(p, "cap-usd", null);
      if (capUsd !== null && capUsd <= 0) {
        throw new CliUsageError(`--cap-usd 必须大于 0：${capUsd}`);
      }
      const capTokensBig = intOpt(p, "cap-tokens", null);
      if (capTokensBig !== null && capTokensBig <= 0n) {
        throw new CliUsageError(`--cap-tokens 必须是正整数：${capTokensBig}`);
      }
      const maxWallBig = intOpt(p, "max-wall-seconds", null);
      if (maxWallBig !== null && (maxWallBig < 60n || maxWallBig > 86400n)) {
        throw new CliUsageError(`--max-wall-seconds 必须是 60 到 86400 之间的整数：${maxWallBig}`);
      }
      const jsonMode = boolOpt(p, "json");
      const result = await runSelfIterate(
        {
          repo: strOpt(p, "repo", globalRepo),
          maxRounds: maxRoundsBig !== null ? Number(maxRoundsBig) : null,
          tier,
          maxFailures: maxFailuresBig !== null ? Number(maxFailuresBig) : null,
          capUsd,
          capTokens: capTokensBig !== null ? Number(capTokensBig) : null,
          maxWallSeconds: maxWallBig !== null ? Number(maxWallBig) : null,
          allowKernelModify: boolOpt(p, "allow-kernel-modify"),
          allowDirtyRepo: boolOpt(p, "allow-dirty-repo"),
          allowDirtyKernel: boolOpt(p, "allow-dirty-kernel"),
          resume: boolOpt(p, "resume"),
          dryRun: boolOpt(p, "dry-run"),
          json: jsonMode,
        },
        undefined,
        out,
      );
      if (jsonMode) {
        out.print(JSON.stringify(result.state, null, 2));
      } else {
        out.print(
          `self-iterate ${result.state.status} (reason=${result.state.stop_reason ?? "none"}, completed_rounds=${result.state.completed_rounds})`,
        );
      }
      return result.exitCode;
    }
    case "status": {
      const p = parseFlags(subArgv, { repo: { type: "string" }, json: { type: "boolean" } });
      noExtraPos(p.positionals, 0);
      const repoArg = strOpt(p, "repo", globalRepo) ?? process.cwd();
      const snapshot = await getSelfIterateStatus(repoArg);
      if (boolOpt(p, "json")) {
        out.print(JSON.stringify(snapshot, null, 2));
      } else {
        out.print(
          `self-iterate status: ${snapshot.state?.status ?? "idle"} (stop_requested=${snapshot.stop_requested}, ready=${snapshot.readiness.ready})`,
        );
      }
      return 0;
    }
    case "stop": {
      const p = parseFlags(subArgv, { repo: { type: "string" }, json: { type: "boolean" } });
      noExtraPos(p.positionals, 0);
      const repoRoot = Repo.discover(strOpt(p, "repo", globalRepo)).root;
      const stopped = requestSelfIterateStop(repoRoot);
      if (boolOpt(p, "json")) {
        out.print(JSON.stringify(stopped, null, 2));
      } else {
        out.print(`已写入停止标记：${stopped.stop_file}`);
      }
      return 0;
    }
    default:
      throw new CliUsageError(`未知 self-iterate 子命令：${sub}`);
  }
}

async function routeHub(rest: readonly string[], globalRepo: string | null, out: PyOut): Promise<number> {
  const kitRoot = resolveKitRoot(tryRepoRoot(globalRepo));
  if (!resolveLocalKitRoot(tryRepoRoot(globalRepo))) {
    process.env["THEMIS_KIT_ROOT"] = kitRoot;
  }
  const { runHub } = await import("@themis/hub/cli");

  const sub = rest[0];
  if (!sub || sub === "-h" || sub === "--help") {
    out.print(helpText());
    return 0;
  }
  const subArgv = rest.slice(1);
  const hubCtx = { executable: process.execPath, kit_hub: "" };

  if (sub === "task") {
    const action = subArgv[0];
    const actionArgv = subArgv.slice(1);
    const baseOpts: Record<string, OptionSpec> = { repo: { type: "string" } };
    if (action === "new") {
      const p = parseFlags(actionArgv, {
        ...baseOpts,
        slug: { type: "string" },
        title: { type: "string" },
        brief: { type: "string" },
        after: { type: "string" },
        tier: { type: "string" },
        jev: { type: "string" },
        "no-jev": { type: "boolean" },
        "cap-usd": { type: "string" },
        "cap-tokens": { type: "string" },
        "allow-self-modify": { type: "boolean" },
        "gate-post-mode": { type: "string" },
      });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      const ns: CommandArgs = {
        repo: strOpt(p, "repo", globalRepo),
        task,
        slug: reqOpt(p, "slug"),
        title: reqOpt(p, "title"),
        brief: reqOpt(p, "brief"),
        after: strOpt(p, "after"),
        tier: strOpt(p, "tier"),
        jev: strOpt(p, "jev"),
        no_jev: boolOpt(p, "no-jev"),
        cap_usd: numOpt(p, "cap-usd", null),
        cap_tokens: intOpt(p, "cap-tokens", null),
        allow_self_modify: boolOpt(p, "allow-self-modify"),
        gate_post_mode: strOpt(p, "gate-post-mode"),
      };
      return await runHub(["task", "new"], ns, hubCtx, out);
    }
    if (action === "close") {
      const p = parseFlags(actionArgv, { ...baseOpts, file: { type: "string" }, ref: { type: "string" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["task", "close"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        file: reqOpt(p, "file"),
        ref: reqOpt(p, "ref"),
      }, hubCtx, out);
    }
    if (action === "rebase") {
      const p = parseFlags(actionArgv, { ...baseOpts, reason: { type: "string" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["task", "rebase"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        reason: strOpt(p, "reason"),
      }, hubCtx, out);
    }
    if (action === "after") {
      const p = parseFlags(actionArgv, { ...baseOpts, on: { type: "string" }, reason: { type: "string" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["task", "after"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        on: reqOpt(p, "on"),
        reason: strOpt(p, "reason"),
      }, hubCtx, out);
    }
    if (action === "unstick") {
      const p = parseFlags(actionArgv, { ...baseOpts, stage: { type: "string" }, reason: { type: "string" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["task", "unstick"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        stage: reqOpt(p, "stage"),
        reason: strOpt(p, "reason"),
      }, hubCtx, out);
    }
    if (action === "budget") {
      const p = parseFlags(actionArgv, { ...baseOpts, attempts: { type: "string" }, reason: { type: "string" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["task", "budget"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        attempts: intOpt(p, "attempts", 1n),
        reason: strOpt(p, "reason"),
      }, hubCtx, out);
    }
    if (action === "cap") {
      const p = parseFlags(actionArgv, { ...baseOpts, usd: { type: "string" }, tokens: { type: "string" }, reason: { type: "string" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["task", "cap"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        usd: numOpt(p, "usd", null),
        tokens: intOpt(p, "tokens", null),
        reason: strOpt(p, "reason"),
      }, hubCtx, out);
    }
    if (action === "cleanup") {
      const p = parseFlags(actionArgv, { ...baseOpts, force: { type: "boolean" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["task", "cleanup"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        force: boolOpt(p, "force"),
      }, hubCtx, out);
    }
    throw new CliUsageError(`未知 hub task 子命令：${String(action ?? "")}`);
  }

  const baseOpts: Record<string, OptionSpec> = { repo: { type: "string" } };
  switch (sub) {
    case "init": {
      const p = parseFlags(subArgv, { ...baseOpts, parallel: { type: "string" } });
      noExtraPos(p.positionals, 0);
      return await runHub(["init"], {
        repo: strOpt(p, "repo", globalRepo),
        parallel: intOpt(p, "parallel", null),
      }, hubCtx, out);
    }
    case "send": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        task: { type: "string" },
        type: { type: "string" },
        file: { type: "string" },
        choice: { type: "string" },
        "reply-to": { type: "string" },
        rework: { type: "string" },
        carry: { type: "string" },
        "facts-checked": { type: "boolean" },
        decision: { type: "boolean" },
        "no-decision": { type: "boolean" },
      });
      noExtraPos(p.positionals, 0);
      const choice = strOpt(p, "choice");
      const file = choice !== null ? strOpt(p, "file") : reqOpt(p, "file");
      return await runHub(["send"], {
        repo: strOpt(p, "repo", globalRepo),
        task: reqOpt(p, "task"),
        type: reqOpt(p, "type"),
        file,
        choice,
        reply_to: strOpt(p, "reply-to"),
        rework: strOpt(p, "rework"),
        carry: strOpt(p, "carry"),
        facts_checked: boolOpt(p, "facts-checked"),
        decision: boolOpt(p, "decision"),
        no_decision: boolOpt(p, "no-decision"),
      }, hubCtx, out);
    }
    case "exec-recheck": {
      const p = parseFlags(subArgv, { ...baseOpts, attempt: { type: "string" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["exec-recheck"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        attempt: strOpt(p, "attempt"),
      }, hubCtx, out);
    }
    case "take": {
      const p = parseFlags(subArgv, { ...baseOpts, peek: { type: "boolean" } });
      const task = reqPos(p.positionals, 0, "task");
      noExtraPos(p.positionals, 1);
      return await runHub(["take"], {
        repo: strOpt(p, "repo", globalRepo),
        task,
        peek: boolOpt(p, "peek"),
      }, hubCtx, out);
    }
    case "metrics":
    case "status": {
      const p = parseFlags(subArgv, { ...baseOpts, json: { type: "boolean" } });
      noExtraPos(p.positionals, 0);
      return await runHub([sub], {
        repo: strOpt(p, "repo", globalRepo),
        json: boolOpt(p, "json"),
      }, hubCtx, out);
    }
    case "run": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        task: { type: "string" },
        parallel: { type: "string" },
        "max-steps": { type: "string" },
        "idle-exit": { type: "string" },
        poll: { type: "string" },
        settle: { type: "string" },
        "no-restart": { type: "boolean" },
        "allow-dirty-kernel": { type: "boolean" },
      });
      noExtraPos(p.positionals, 0);
      return await runHub(["run"], {
        repo: strOpt(p, "repo", globalRepo),
        task: strOpt(p, "task"),
        parallel: intOpt(p, "parallel", null),
        max_steps: intOpt(p, "max-steps", 200n),
        idle_exit: numOpt(p, "idle-exit", 600),
        poll: numOpt(p, "poll", 2.0),
        settle: numOpt(p, "settle", 30.0),
        no_restart: boolOpt(p, "no-restart"),
        allow_dirty_kernel: boolOpt(p, "allow-dirty-kernel"),
      }, hubCtx, out);
    }
    case "exclusive": {
      const p = parseFlags(subArgv, { ...baseOpts, wait: { type: "string" } }, true);
      const command = p.restAfterDoubleDash.length > 0 ? p.restAfterDoubleDash : p.positionals;
      return await runHub(["exclusive"], {
        repo: strOpt(p, "repo", globalRepo),
        wait: numOpt(p, "wait", 3600),
        command,
      }, hubCtx, out);
    }
    case "owner-sweep": {
      const p = parseFlags(subArgv, baseOpts);
      noExtraPos(p.positionals, 0);
      return await runHub(["owner-sweep"], {
        repo: strOpt(p, "repo", globalRepo),
      }, hubCtx, out);
    }
    default:
      throw new CliUsageError(`未知 hub 子命令：${sub}`);
  }
}

async function routeConfigOrPlugins(cmd: "config" | "plugins", rest: readonly string[], globalRepo: string | null, out: PyOut): Promise<number> {
  const sub = rest[0];
  if (!sub || sub === "-h" || sub === "--help") {
    out.print(helpText());
    return 0;
  }

  let commandPath: string[];
  let subArgv: string[];
  if (cmd === "plugins") {
    commandPath = ["plugins", sub];
    subArgv = rest.slice(1);
  } else if (["runtime", "profile", "role", "preset", "hub", "quizs"].includes(sub)) {
    const action = rest[1];
    if (!action) throw new CliUsageError(`config ${sub} 缺少子命令`);
    commandPath = ["config", sub, action];
    subArgv = rest.slice(2);
  } else {
    commandPath = ["config", sub];
    subArgv = rest.slice(1);
  }

  const joined = commandPath.join(" ");
  if (!CONFIG_COMMANDS.includes(joined)) {
    throw new CliUsageError(`未知命令：${joined}`);
  }

  const baseOpts: Record<string, OptionSpec> = {
    repo: { type: "string" },
    global: { type: "boolean" },
    json: { type: "boolean" },
    yes: { type: "boolean" },
    force: { type: "boolean" },
    "dry-run": { type: "boolean" },
    "expect-state": { type: "string" },
  };

  let extra: Record<string, unknown> = {};
  switch (joined) {
    case "config show":
    case "config validate":
    case "config init":
    case "config role show":
    case "config runtime list":
    case "config preset list":
    case "config hub show":
    case "config hub status":
    case "config hub metrics":
    case "config quizs providers":
    case "config quizs live":
    case "plugins list": {
      const p = parseFlags(subArgv, baseOpts);
      noExtraPos(p.positionals, 0);
      extra = { ...p.values };
      break;
    }
    case "config hub sweep": {
      const p = parseFlags(subArgv, baseOpts);
      noExtraPos(p.positionals, 0);
      extra = { ...p.values, expect_state: strOpt(p, "expect-state"), dry_run: boolOpt(p, "dry-run") };
      break;
    }
    case "config history": {
      const p = parseFlags(subArgv, baseOpts);
      let rawNum: string | undefined;
      if (p.positionals[0] === "show") {
        rawNum = reqPos(p.positionals, 1, "number");
        noExtraPos(p.positionals, 2);
      } else {
        noExtraPos(p.positionals, 1);
        rawNum = p.positionals[0];
      }
      let numberVal: bigint | null = null;
      if (rawNum !== undefined) {
        if (!/^\d+$/.test(rawNum)) throw new CliUsageError(`history 编号必须是整数：${rawNum}`);
        numberVal = BigInt(rawNum);
      }
      extra = { ...p.values, number: numberVal };
      break;
    }
    case "config rollback": {
      const p = parseFlags(subArgv, baseOpts);
      const rawNum = reqPos(p.positionals, 0, "number");
      noExtraPos(p.positionals, 1);
      if (!/^\d+$/.test(rawNum)) throw new CliUsageError(`rollback 编号必须是整数：${rawNum}`);
      extra = { ...p.values, number: BigInt(rawNum), dry_run: boolOpt(p, "dry-run"), expect_state: strOpt(p, "expect-state") };
      break;
    }
    case "config set": {
      const p = parseFlags(subArgv, baseOpts);
      const key = reqPos(p.positionals, 0, "key");
      const value = reqPos(p.positionals, 1, "value");
      noExtraPos(p.positionals, 2);
      extra = { ...p.values, key, value };
      break;
    }
    case "config unset": {
      const p = parseFlags(subArgv, baseOpts);
      const key = reqPos(p.positionals, 0, "key");
      noExtraPos(p.positionals, 1);
      extra = { ...p.values, key };
      break;
    }
    case "config decisions": {
      const p = parseFlags(subArgv, baseOpts);
      const what = reqPos(p.positionals, 0, "off|shadow|on|marker");
      if (what === "marker") {
        const state = reqPos(p.positionals, 1, "on|off");
        noExtraPos(p.positionals, 2);
        if (state !== "on" && state !== "off") {
          throw new CliUsageError(`decisions marker 状态必须是 on 或 off：${state}`);
        }
        extra = { ...p.values, what, state };
      } else {
        if (what !== "off" && what !== "shadow" && what !== "on") {
          throw new CliUsageError(`decisions 参数必须是 off、shadow、on 或 marker：${what}`);
        }
        noExtraPos(p.positionals, 1);
        extra = { ...p.values, what, state: null, dry_run: boolOpt(p, "dry-run"), expect_state: strOpt(p, "expect-state") };
      }
      break;
    }
    case "config secret": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        tty: { type: "boolean" },
        "no-browser": { type: "boolean" },
        timeout: { type: "string" },
        verify: { type: "boolean" },
      });
      const action = reqPos(p.positionals, 0, "set|check|remove");
      if (!["set", "check", "remove"].includes(action)) throw new CliUsageError(`secret 操作必须是 set、check 或 remove：${action}`);
      const name = reqPos(p.positionals, 1, "name");
      noExtraPos(p.positionals, 2);
      extra = {
        ...p.values,
        action,
        name,
        tty: boolOpt(p, "tty"),
        no_browser: boolOpt(p, "no-browser"),
        timeout: intOpt(p, "timeout", null),
        verify: boolOpt(p, "verify"),
      };
      break;
    }
    case "config runtime scan": {
      const p = parseFlags(subArgv, { ...baseOpts, add: { type: "boolean" } });
      noExtraPos(p.positionals, 0);
      extra = { ...p.values, add: boolOpt(p, "add") };
      break;
    }
    case "config runtime add": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        adapter: { type: "string" },
        command: { type: "string" },
        force: { type: "boolean" },
      });
      const runtimeId = reqPos(p.positionals, 0, "runtime_id");
      noExtraPos(p.positionals, 1);
      extra = {
        ...p.values,
        runtime_id: runtimeId,
        adapter: reqOpt(p, "adapter"),
        command_option: strOpt(p, "command"),
        force: boolOpt(p, "force"),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config runtime remove": {
      const p = parseFlags(subArgv, baseOpts);
      const runtimeId = reqPos(p.positionals, 0, "runtime_id");
      noExtraPos(p.positionals, 1);
      extra = {
        ...p.values,
        runtime_id: runtimeId,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config runtime probe": {
      const p = parseFlags(subArgv, baseOpts);
      const runtimeId = reqPos(p.positionals, 0, "runtime_id");
      noExtraPos(p.positionals, 1);
      extra = { ...p.values, runtime_id: runtimeId };
      break;
    }
    case "config models": {
      const p = parseFlags(subArgv, baseOpts);
      const runtime = reqPos(p.positionals, 0, "runtime");
      noExtraPos(p.positionals, 1);
      extra = { ...p.values, runtime };
      break;
    }
    case "config profile show": {
      const p = parseFlags(subArgv, baseOpts);
      noExtraPos(p.positionals, 1);
      extra = { ...p.values, profile_id: p.positionals[0] ?? null };
      break;
    }
    case "config profile add": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        runtime: { type: "string" },
        model: { type: "string" },
        thinking: { type: "string" },
        account: { type: "string" },
        "credential-env": { type: "string", multiple: true },
      });
      const profileId = reqPos(p.positionals, 0, "profile_id");
      noExtraPos(p.positionals, 1);
      const creds = listOpt(p, "credential-env");
      extra = {
        ...p.values,
        profile_id: profileId,
        runtime: reqOpt(p, "runtime"),
        model: reqOpt(p, "model"),
        thinking: strOpt(p, "thinking"),
        account: strOpt(p, "account"),
        credential_env: creds.length > 0 ? creds : null,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config profile edit": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        runtime: { type: "string" },
        model: { type: "string" },
        thinking: { type: "string" },
        account: { type: "string" },
        "credential-env": { type: "string", multiple: true },
      });
      const profileId = reqPos(p.positionals, 0, "profile_id");
      noExtraPos(p.positionals, 1);
      const hasCreds = p.values["credential-env"] !== undefined;
      extra = {
        ...p.values,
        profile_id: profileId,
        runtime: strOpt(p, "runtime"),
        model: strOpt(p, "model"),
        thinking: strOpt(p, "thinking"),
        account: strOpt(p, "account"),
        credential_env: hasCreds ? listOpt(p, "credential-env") : null,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config profile remove": {
      const p = parseFlags(subArgv, baseOpts);
      const profileId = reqPos(p.positionals, 0, "profile_id");
      noExtraPos(p.positionals, 1);
      extra = {
        ...p.values,
        profile_id: profileId,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config role set": {
      const p = parseFlags(subArgv, { ...baseOpts, host: { type: "string" }, "cadence-seconds": { type: "string" } });
      const role = reqPos(p.positionals, 0, "role");
      const target = reqPos(p.positionals, 1, "target");
      noExtraPos(p.positionals, 2);
      extra = {
        ...p.values,
        role,
        target,
        host: strOpt(p, "host"),
        cadence_seconds: intOpt(p, "cadence-seconds", null),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config role match": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        answers: { type: "string" },
        scope: { type: "string" },
        "include-all-dispatcher": { type: "boolean" },
        apply: { type: "boolean" },
      });
      noExtraPos(p.positionals, 0);
      const dryRun = boolOpt(p, "dry-run");
      const expectState = strOpt(p, "expect-state");
      extra = {
        ...p.values,
        answers: strOpt(p, "answers"),
        scope: strOpt(p, "scope"),
        include_all_dispatcher: boolOpt(p, "include-all-dispatcher"),
        apply: boolOpt(p, "apply"),
        ...(dryRun || expectState !== null ? { dry_run: dryRun, expect_state: expectState } : {}),
      };
      break;
    }
    case "config role apply-all": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        profile: { type: "string" },
        "include-all-dispatcher": { type: "boolean" },
      });
      const profile = strOpt(p, "profile") ?? p.positionals[0] ?? null;
      if (profile === null || profile === "") throw new CliUsageError("缺少必需选项：--profile");
      noExtraPos(p.positionals, strOpt(p, "profile") ? 0 : 1);
      const dryRun = boolOpt(p, "dry-run");
      const expectState = strOpt(p, "expect-state");
      extra = {
        ...p.values,
        profile,
        include_all_dispatcher: boolOpt(p, "include-all-dispatcher"),
        ...(dryRun || expectState !== null ? { dry_run: dryRun, expect_state: expectState } : {}),
      };
      break;
    }
    case "config preset show": {
      const p = parseFlags(subArgv, baseOpts);
      const name = reqPos(p.positionals, 0, "name");
      noExtraPos(p.positionals, 1);
      extra = { ...p.values, name };
      break;
    }
    case "config preset use":
    case "config preset remove": {
      const p = parseFlags(subArgv, baseOpts);
      const name = reqPos(p.positionals, 0, "name");
      noExtraPos(p.positionals, 1);
      extra = {
        ...p.values,
        name,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config preset save": {
      const p = parseFlags(subArgv, { ...baseOpts, description: { type: "string" }, roles: { type: "string" } });
      const name = reqPos(p.positionals, 0, "name");
      noExtraPos(p.positionals, 1);
      extra = {
        ...p.values,
        name,
        description: strOpt(p, "description"),
        roles: strOpt(p, "roles"),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config preset diff": {
      const p = parseFlags(subArgv, baseOpts);
      const a = reqPos(p.positionals, 0, "a");
      const b = reqPos(p.positionals, 1, "b");
      noExtraPos(p.positionals, 2);
      extra = { ...p.values, a, b };
      break;
    }
    case "config doctor": {
      const p = parseFlags(subArgv, { ...baseOpts, record: { type: "string" } });
      noExtraPos(p.positionals, 0);
      extra = { ...p.values, record: strOpt(p, "record") };
      break;
    }
    case "config hub letters": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, to: { type: "string" }, unread: { type: "boolean" }, last: { type: "string" } });
      noExtraPos(p.positionals, 0);
      extra = { ...p.values, task: strOpt(p, "task"), to: strOpt(p, "to"), unread: boolOpt(p, "unread"), last: strOpt(p, "last") };
      break;
    }
    case "config hub turns": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, last: { type: "string" } });
      const task = strOpt(p, "task") ?? p.positionals[0] ?? "";
      noExtraPos(p.positionals, strOpt(p, "task") ? 0 : 1);
      extra = { ...p.values, task, last: strOpt(p, "last") };
      break;
    }
    case "config hub reports": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, stage: { type: "string" } });
      const task = strOpt(p, "task") ?? p.positionals[0] ?? "";
      noExtraPos(p.positionals, strOpt(p, "task") ? 0 : 1);
      extra = { ...p.values, task, stage: strOpt(p, "stage") };
      break;
    }
    case "config hub reply": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        task: { type: "string" },
        "reply-to": { type: "string" },
        "body-b64": { type: "string" },
        decision: { type: "boolean" },
        "no-decision": { type: "boolean" },
        rework: { type: "string" },
        carry: { type: "string" },
        "facts-checked": { type: "boolean" },
      });
      noExtraPos(p.positionals, 0);
      extra = {
        ...p.values,
        task: reqOpt(p, "task"),
        reply_to: reqOpt(p, "reply-to"),
        body_b64: reqOpt(p, "body-b64"),
        decision: boolOpt(p, "decision"),
        no_decision: boolOpt(p, "no-decision"),
        rework: strOpt(p, "rework"),
        carry: strOpt(p, "carry"),
        facts_checked: boolOpt(p, "facts-checked"),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config hub stop": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, "body-b64": { type: "string" } });
      noExtraPos(p.positionals, 0);
      extra = {
        ...p.values,
        task: reqOpt(p, "task"),
        body_b64: reqOpt(p, "body-b64"),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config hub budget": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, attempts: { type: "string" }, "reason-b64": { type: "string" } });
      noExtraPos(p.positionals, 0);
      extra = {
        ...p.values,
        task: reqOpt(p, "task"),
        attempts: intOpt(p, "attempts", 1n),
        reason_b64: reqOpt(p, "reason-b64"),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config hub recheck": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, attempt: { type: "string" } });
      noExtraPos(p.positionals, 0);
      extra = {
        ...p.values,
        task: reqOpt(p, "task"),
        attempt: strOpt(p, "attempt"),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config hub set": {
      const p = parseFlags(subArgv, { ...baseOpts, fallback: { type: "string" }, thinking: { type: "string" } });
      const post = reqPos(p.positionals, 0, "post");
      const profile = reqPos(p.positionals, 1, "profile");
      noExtraPos(p.positionals, 2);
      extra = {
        ...p.values,
        post,
        profile,
        fallback: strOpt(p, "fallback"),
        thinking: strOpt(p, "thinking"),
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "config hub unset": {
      const p = parseFlags(subArgv, baseOpts);
      const post = reqPos(p.positionals, 0, "post");
      noExtraPos(p.positionals, 1);
      extra = {
        ...p.values,
        post,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "plugins show": {
      const p = parseFlags(subArgv, baseOpts);
      const pluginId = reqPos(p.positionals, 0, "plugin_id");
      noExtraPos(p.positionals, 1);
      extra = { ...p.values, plugin_id: pluginId };
      break;
    }
    case "plugins disable": {
      const p = parseFlags(subArgv, baseOpts);
      const pluginId = reqPos(p.positionals, 0, "plugin_id");
      noExtraPos(p.positionals, 1);
      extra = {
        ...p.values,
        plugin_id: pluginId,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    case "plugins verify": {
      const p = parseFlags(subArgv, baseOpts);
      noExtraPos(p.positionals, 1);
      extra = { ...p.values, plugin_id: p.positionals[0] ?? null };
      break;
    }
    case "plugins enable": {
      const p = parseFlags(subArgv, { ...baseOpts, "allow-permission": { type: "string", multiple: true } });
      const pluginId = reqPos(p.positionals, 0, "plugin_id");
      noExtraPos(p.positionals, 1);
      const perms = listOpt(p, "allow-permission");
      extra = {
        ...p.values,
        plugin_id: pluginId,
        allow_permission: perms.length > 0 ? perms : null,
        dry_run: boolOpt(p, "dry-run"),
        expect_state: strOpt(p, "expect-state"),
      };
      break;
    }
    default:
      throw new CliUsageError(`未实现的配置命令：${joined}`);
  }

  const repoVal = typeof extra["repo"] === "string" ? (extra["repo"] as string) : globalRepo;
  const globalMode = extra["global"] === true;
  if (globalMode && repoVal !== null) {
    throw new CliUsageError("--global 与 --repo 不能同时使用");
  }
  const kitRoot = resolveKitRoot(globalMode ? null : tryRepoRoot(repoVal));
  if (globalMode || !resolveLocalKitRoot(tryRepoRoot(repoVal))) {
    process.env["THEMIS_KIT_ROOT"] = kitRoot;
  }

  const needHub = joined.startsWith("config hub ");
  const turns = joined === "config hub turns";
  const hubMod = needHub ? await import("@themis/hub/commands") : null;
  const hubMetrics = turns || joined === "config hub metrics" ? hubMod?.HUB_METRICS_SOURCE ?? null : null;
  const hubReply = joined === "config hub reply" ? hubMod?.hubReply ?? null : null;
  const hubStop = joined === "config hub stop" ? hubMod?.hubStop ?? null : null;
  const hubBudget = joined === "config hub budget" ? hubMod?.hubBudget ?? null : null;
  const hubRecheck = joined === "config hub recheck" ? hubMod?.hubRecheck ?? null : null;
  const hubSweep = joined === "config hub sweep" ? hubMod?.hubSweep ?? null : null;

  const configArgs = {
    ...extra,
    command: commandPath,
    repo: repoVal,
    context: { kit_root: kitRoot, lock_wait_seconds: LOCK_WAIT_SECONDS, executable: process.execPath },
  } as unknown as Parameters<typeof runConfig>[0];

  return await runConfig(configArgs, out, hubMetrics, hubReply, hubStop, hubBudget, hubRecheck, hubSweep);
}

function routeLogs(rest: readonly string[], globalRepo: string | null, out: PyOut): number {
  const sub = rest[0];
  if (!sub || sub === "-h" || sub === "--help") {
    out.print(helpText());
    return 0;
  }
  const subArgv = rest.slice(1);
  const baseOpts: Record<string, OptionSpec> = { repo: { type: "string" }, json: { type: "boolean" } };
  switch (sub) {
    case "list": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, state: { type: "string" } });
      noExtraPos(p.positionals, 0);
      const args: ListArgs = {
        repo: strOpt(p, "repo", globalRepo),
        task: strOpt(p, "task"),
        state: strOpt(p, "state"),
        json: boolOpt(p, "json"),
      };
      return runLogs(out, () => cmdList(args, out));
    }
    case "show": {
      const p = parseFlags(subArgv, baseOpts);
      const target = reqPos(p.positionals, 0, "target");
      noExtraPos(p.positionals, 1);
      const args: ShowArgs = {
        repo: strOpt(p, "repo", globalRepo),
        target,
        json: boolOpt(p, "json"),
      };
      return runLogs(out, () => cmdShow(args, out));
    }
    case "cat": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        cursor: { type: "string" },
        limit: { type: "string" },
        "complete-lines": { type: "boolean" },
      });
      const target = reqPos(p.positionals, 0, "target");
      const filePath = reqPos(p.positionals, 1, "path");
      noExtraPos(p.positionals, 2);
      const args: CatArgs = {
        repo: strOpt(p, "repo", globalRepo),
        target,
        path: filePath,
        cursor: strOpt(p, "cursor"),
        limit: intOpt(p, "limit", 262144n),
        complete_lines: boolOpt(p, "complete-lines"),
        json: boolOpt(p, "json"),
      };
      return runLogs(out, () => cmdCat(args, out));
    }
    case "search": {
      const p = parseFlags(subArgv, { ...baseOpts, task: { type: "string" }, max: { type: "string" } });
      const pattern = reqPos(p.positionals, 0, "pattern");
      noExtraPos(p.positionals, 1);
      const args: SearchArgs = {
        repo: strOpt(p, "repo", globalRepo),
        pattern,
        task: strOpt(p, "task"),
        max: intOpt(p, "max", 200n),
        json: boolOpt(p, "json"),
      };
      return runLogs(out, () => cmdSearch(args, out));
    }
    case "usage": {
      const p = parseFlags(subArgv, {
        ...baseOpts,
        task: { type: "string" },
        transcript: { type: "string", multiple: true },
        since: { type: "string" },
        until: { type: "string" },
      });
      noExtraPos(p.positionals, 0);
      const transcripts = listOpt(p, "transcript");
      const args: UsageArgs = {
        repo: strOpt(p, "repo", globalRepo),
        task: strOpt(p, "task"),
        transcript: transcripts.length > 0 ? transcripts : null,
        since: strOpt(p, "since"),
        until: strOpt(p, "until"),
        json: boolOpt(p, "json"),
      };
      return runLogs(out, () => cmdUsage(args, out));
    }
    default:
      throw new CliUsageError(`未知 logs 子命令：${sub}`);
  }
}

function parseMergeGlobalFlag(raw: string | null): MergeGlobalMode | undefined {
  if (raw === null) return undefined;
  if (raw === "auto" || raw === "prefer-global" || raw === "prefer-repo") return raw;
  throw new CliUsageError(`--merge-global 必须是 auto、prefer-global 或 prefer-repo：${raw}`);
}

async function routeAuth(rest: readonly string[], out: PyOut): Promise<number> {
  const sub = rest[0];
  if (!sub || sub === "-h" || sub === "--help") {
    out.print(helpText());
    return 0;
  }
  const [
    { isApiWireFormat, listAccountProviders, listProviderPresets, resolveAccountProvider },
    { AccountStore, normalizeAccountModels },
    { readHiddenSecret },
    { fetchAccountUsage, loginAccount, logoutAccount, refreshAccount, updateAccount },
    { SecretGuard },
    { QuizsError },
    { probeProviderEndpoint },
  ] = await Promise.all([
    import("@themis/quizs-auth/account-registry"),
    import("@themis/quizs-auth/accounts"),
    import("@themis/quizs-auth/input"),
    import("@themis/quizs-auth/oauth"),
    import("@themis/quizs-auth/secrets"),
    import("@themis/quizs-contracts"),
    import("@themis/quizs-providers/subscription-routes"),
  ]);
  const subArgv = rest.slice(1);
  const secrets = new SecretGuard();
  try {
    switch (sub) {
      case "providers": {
        const p = parseFlags(subArgv, { json: { type: "boolean" } });
        noExtraPos(p.positionals, 0);
        const providers = listAccountProviders();
        const presets = listProviderPresets();
        const configHome = resolveGlobalConfigHome();
        if (boolOpt(p, "json")) {
          out.print(JSON.stringify({ ok: true, config_home: configHome, providers, presets }, null, 2));
        } else {
          for (const item of providers) {
            const statusLabel = item.tier1Implemented ? "已接入" : "未接入";
            const modesLabel = item.authModes.join("/");
            out.print(`${item.id.padEnd(20)} ${item.category.padEnd(13)} ${statusLabel.padEnd(6)} ${modesLabel.padEnd(32)} ${item.displayName}`);
          }
        }
        return 0;
      }
      case "login": {
        const p = parseFlags(subArgv, {
          provider: { type: "string" },
          account: { type: "string" },
          mode: { type: "string" },
          token: { type: "string" },
          "api-key": { type: "string" },
          label: { type: "string" },
          "base-url": { type: "string" },
          "api-format": { type: "string" },
          model: { type: "string" },
          models: { type: "string" },
          notes: { type: "string" },
          "website-url": { type: "string" },
          code: { type: "string" },
          "no-browser": { type: "boolean" },
          json: { type: "boolean" },
        });
        noExtraPos(p.positionals, 0);
        const provider = reqOpt(p, "provider");
        const descriptor = resolveAccountProvider(provider);
        const accountId = strOpt(p, "account") ?? `${descriptor?.id ?? provider}-default`;
        const explicitToken = strOpt(p, "token");
        const explicitApiKey = strOpt(p, "api-key");
        const explicitMode = strOpt(p, "mode");
        const rawMode =
          explicitMode ??
          (descriptor?.category === "api_key"
            ? "api_key"
            : explicitApiKey !== null
              ? "api_key"
              : explicitToken !== null
                ? "token"
                : descriptor?.authModes[0] === "device_code"
                  ? "device_code"
                  : "pkce");
        if (rawMode !== "pkce" && rawMode !== "device_code" && rawMode !== "token" && rawMode !== "api_key") {
          throw new CliUsageError(`--mode 必须是 pkce、device_code、token 或 api_key：${rawMode}`);
        }
        let tokenValue: string | undefined;
        let apiKeyValue: string | undefined;
        if (rawMode === "api_key") {
          const given = explicitApiKey ?? explicitToken;
          apiKeyValue = given !== null && given.length > 0 ? given : await readHiddenSecret();
          secrets.register(apiKeyValue);
        } else if (rawMode === "token") {
          tokenValue = explicitToken !== null && explicitToken.length > 0 ? explicitToken : await readHiddenSecret();
          secrets.register(tokenValue);
        }
        const noBrowser = boolOpt(p, "no-browser");
        const codeValue = strOpt(p, "code") ?? undefined;
        if (rawMode === "pkce" && noBrowser && !codeValue) {
          throw new CliUsageError("使用 --no-browser 时需要提供 --code <authorization-code>");
        }
        const label = strOpt(p, "label") ?? undefined;
        const baseUrl = strOpt(p, "base-url") ?? undefined;
        const rawApiFormat = strOpt(p, "api-format") ?? undefined;
        if (rawApiFormat !== undefined && !isApiWireFormat(rawApiFormat)) {
          throw new CliUsageError(`--api-format 无效：${rawApiFormat}`);
        }
        const defaultModel = strOpt(p, "model") ?? undefined;
        const rawModelsOpt = strOpt(p, "models");
        const modelsList =
          rawModelsOpt !== null && rawModelsOpt.trim().length > 0
            ? normalizeAccountModels(rawModelsOpt.split(/[\n,，;；]+/))
            : undefined;
        const notes = strOpt(p, "notes") ?? undefined;
        const websiteUrl = strOpt(p, "website-url") ?? undefined;
        const asJson = boolOpt(p, "json");
        const account = await loginAccount({
          provider,
          accountId,
          mode: rawMode,
          ...(tokenValue !== undefined ? { token: tokenValue } : {}),
          ...(apiKeyValue !== undefined ? { apiKey: apiKeyValue } : {}),
          ...(codeValue !== undefined ? { code: codeValue } : {}),
          ...(label !== undefined ? { label } : {}),
          ...(baseUrl !== undefined ? { baseUrl } : {}),
          ...(rawApiFormat !== undefined ? { apiFormat: rawApiFormat } : {}),
          ...(defaultModel !== undefined ? { defaultModel } : {}),
          ...(modelsList !== undefined && modelsList.length > 0 ? { models: modelsList } : {}),
          ...(notes !== undefined ? { notes } : {}),
          ...(websiteUrl !== undefined ? { websiteUrl } : {}),
          noBrowser,
          guard: secrets,
          onAuthorizeUrl: (url) => {
            if (!asJson) out.printErr(`请在浏览器打开授权链接：${url}`);
          },
          onDeviceCode: (info) => {
            if (!asJson) {
              out.printErr(`请在浏览器打开设备授权页面：${info.verification_uri}`);
              if (info.verification_uri_complete) {
                out.printErr(`快捷授权链接：${info.verification_uri_complete}`);
              }
              out.printErr(`并输入设备验证码：${info.user_code}`);
            }
          },
          onRiskWarning: (w) => {
            if (!asJson) out.printErr(`WARN: ${w}`);
          },
        });
        if (asJson) {
          out.print(JSON.stringify({ ok: true, account }, null, 2));
        } else {
          const acctKind = account.auth_mode === "api_key" ? "API 账号" : "订阅账号";
          out.print(`已登录${acctKind} ${account.account_id}（${account.provider}，模式 ${account.auth_mode}，状态 ${account.status}）`);
        }
        return 0;
      }
      case "update":
      case "edit": {
        const p = parseFlags(subArgv, {
          account: { type: "string" },
          label: { type: "string" },
          "base-url": { type: "string" },
          "api-format": { type: "string" },
          model: { type: "string" },
          models: { type: "string" },
          notes: { type: "string" },
          "website-url": { type: "string" },
          "api-key": { type: "string" },
          token: { type: "string" },
          json: { type: "boolean" },
        });
        noExtraPos(p.positionals, 0);
        const accountId = reqOpt(p, "account");
        const rawApiFormat = strOpt(p, "api-format");
        if (rawApiFormat !== null && rawApiFormat !== "" && !isApiWireFormat(rawApiFormat)) {
          throw new CliUsageError(`--api-format 无效：${rawApiFormat}`);
        }
        const rawUpdateModels = strOpt(p, "models");
        const updateModels =
          rawUpdateModels === null
            ? undefined
            : rawUpdateModels.trim() === ""
              ? null
              : normalizeAccountModels(rawUpdateModels.split(/[\n,，;；]+/));
        const explicitApiKey = strOpt(p, "api-key") ?? undefined;
        const explicitToken = strOpt(p, "token") ?? undefined;
        if (explicitApiKey) secrets.register(explicitApiKey);
        if (explicitToken) secrets.register(explicitToken);
        const account = await updateAccount({
          accountId,
          ...(strOpt(p, "label") !== null ? { label: strOpt(p, "label")! } : {}),
          ...(strOpt(p, "base-url") !== null ? { baseUrl: strOpt(p, "base-url")! } : {}),
          ...(rawApiFormat !== null ? { apiFormat: rawApiFormat === "" ? null : rawApiFormat } : {}),
          ...(strOpt(p, "model") !== null ? { defaultModel: strOpt(p, "model")! } : {}),
          ...(updateModels !== undefined ? { models: updateModels } : {}),
          ...(strOpt(p, "notes") !== null ? { notes: strOpt(p, "notes")! } : {}),
          ...(strOpt(p, "website-url") !== null ? { websiteUrl: strOpt(p, "website-url")! } : {}),
          ...(explicitApiKey !== undefined ? { apiKey: explicitApiKey } : {}),
          ...(explicitToken !== undefined ? { token: explicitToken } : {}),
          guard: secrets,
        });
        if (boolOpt(p, "json")) {
          out.print(JSON.stringify({ ok: true, account }, null, 2));
        } else {
          out.print(`已更新账号 ${account.account_id}（${account.provider}，状态 ${account.status}）`);
        }
        return 0;
      }
      case "test": {
        const p = parseFlags(subArgv, {
          account: { type: "string" },
          provider: { type: "string" },
          "base-url": { type: "string" },
          "api-format": { type: "string" },
          "api-key": { type: "string" },
          token: { type: "string" },
          model: { type: "string" },
          json: { type: "boolean" },
        });
        noExtraPos(p.positionals, 0);
        const rawApiFormat = strOpt(p, "api-format");
        if (rawApiFormat !== null && !isApiWireFormat(rawApiFormat)) {
          throw new CliUsageError(`--api-format 无效：${rawApiFormat}`);
        }
        const result = await probeProviderEndpoint({
          ...(strOpt(p, "account") ? { accountId: strOpt(p, "account")! } : {}),
          ...(strOpt(p, "provider") ? { provider: strOpt(p, "provider")! } : {}),
          ...(strOpt(p, "base-url") ? { baseUrl: strOpt(p, "base-url")! } : {}),
          ...(rawApiFormat ? { apiFormat: rawApiFormat } : {}),
          ...(strOpt(p, "api-key") ? { apiKey: strOpt(p, "api-key")! } : {}),
          ...(strOpt(p, "token") ? { token: strOpt(p, "token")! } : {}),
          ...(strOpt(p, "model") ? { model: strOpt(p, "model")! } : {}),
          guard: secrets,
        });
        if (boolOpt(p, "json")) {
          out.print(JSON.stringify({ ok: true, ...result }, null, 2));
        } else {
          const status = result.reachable ? `可达 (${result.latency_ms}ms, HTTP ${result.http_status ?? "?"})` : `不可达 (${result.error ?? "未知错误"})`;
          out.print(`${result.endpoint}  ${status}${result.models.length > 0 ? `  models=${result.models.length}` : ""}`);
        }
        return result.reachable && result.auth_ok !== false ? 0 : 1;
      }
      case "list": {
        const p = parseFlags(subArgv, { json: { type: "boolean" } });
        noExtraPos(p.positionals, 0);
        const store = new AccountStore();
        const accounts = await store.list();
        if (boolOpt(p, "json")) {
          out.print(JSON.stringify({ ok: true, config_home: store.configHome, accounts }, null, 2));
        } else {
          if (accounts.length === 0) out.print("还没有已登录的账号：themis auth login --provider claude-sub");
          for (const acct of accounts) {
            out.print(`${acct.account_id.padEnd(20)} ${acct.provider.padEnd(18)} ${acct.auth_mode.padEnd(12)} ${acct.status}${acct.expires_at ? `  expires=${acct.expires_at}` : ""}`);
          }
        }
        return 0;
      }
      case "usage": {
        const p = parseFlags(subArgv, { account: { type: "string" }, json: { type: "boolean" } });
        noExtraPos(p.positionals, 0);
        const accountOpt = strOpt(p, "account");
        const asJson = boolOpt(p, "json");
        if (accountOpt) {
          const account = await fetchAccountUsage({ accountId: accountOpt, guard: secrets });
          if (asJson) {
            out.print(JSON.stringify({ ok: true, account }, null, 2));
          } else {
            const u = account.last_usage;
            out.print(`${account.account_id}（${account.provider}）：状态 ${u?.status ?? "unknown"}  5h剩余 ${u?.window_5h_remaining_pct ?? "?"}%  7d剩余 ${u?.window_7d_remaining_pct ?? "?"}%`);
          }
          return 0;
        }
        const store = new AccountStore();
        const existing = await store.list();
        const accounts: AccountSummary[] = [];
        for (const entry of existing) {
          accounts.push(await fetchAccountUsage({ accountId: entry.account_id, store, guard: secrets }));
        }
        if (asJson) {
          out.print(JSON.stringify({ ok: true, accounts }, null, 2));
        } else {
          if (accounts.length === 0) out.print("还没有已登录的订阅账号");
          for (const acct of accounts) {
            const u = acct.last_usage;
            out.print(`${acct.account_id}（${acct.provider}）：状态 ${u?.status ?? "unknown"}  5h剩余 ${u?.window_5h_remaining_pct ?? "?"}%  7d剩余 ${u?.window_7d_remaining_pct ?? "?"}%`);
          }
        }
        return 0;
      }
      case "refresh": {
        const p = parseFlags(subArgv, { account: { type: "string" }, json: { type: "boolean" } });
        noExtraPos(p.positionals, 0);
        const account = await refreshAccount({ accountId: reqOpt(p, "account"), guard: secrets });
        if (boolOpt(p, "json")) {
          out.print(JSON.stringify({ ok: true, account }, null, 2));
        } else {
          out.print(`已刷新订阅账号 ${account.account_id}（状态 ${account.status}）`);
        }
        return 0;
      }
      case "logout": {
        const p = parseFlags(subArgv, { account: { type: "string" }, json: { type: "boolean" } });
        noExtraPos(p.positionals, 0);
        const result = await logoutAccount({ accountId: reqOpt(p, "account") });
        if (boolOpt(p, "json")) {
          out.print(JSON.stringify({ ok: true, ...result }, null, 2));
        } else {
          out.print(`已注销订阅账号 ${result.account_id}`);
        }
        return 0;
      }
      default:
        throw new CliUsageError(`未知 auth 子命令：${sub}`);
    }
  } catch (error) {
    if (error instanceof QuizsError) {
      const redacted = redactTokens(error.message);
      out.printErr(`ERROR: ${redacted}`);
      return error.exitCode;
    }
    throw error;
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  const out = new PyOut();
  let scanned: PreScan;
  try {
    scanned = preScanGlobal(argv);
  } catch (error) {
    return dispatchFailure(out, error);
  }

  if (scanned.versionFlag && scanned.rest.length === 0) {
    out.print(`themis ${TOOL_VERSION}`);
    return 0;
  }
  if (scanned.rest.length === 0 || (scanned.helpFlag && scanned.rest.length === 0)) {
    out.print(helpText());
    return 0;
  }

  await initFileAttributes();
  const [cmd, ...rest] = scanned.rest;
  if (!cmd) {
    out.print(helpText());
    return 0;
  }
  if (scanned.helpFlag || rest.includes("-h") || rest.includes("--help")) {
    out.print(helpText());
    return 0;
  }

  try {
    if (cmd === "auth") {
      return await routeAuth(rest, out);
    }

    if (cmd === "install") {
      if (rest[0] === "check") {
        const p = parseFlags(rest.slice(1), {});
        const target = reqPos(p.positionals, 0, "target");
        noExtraPos(p.positionals, 1);
        return runInstallCommand("check", target, false, out);
      }
      const p = parseFlags(rest, {
        force: { type: "boolean" },
        repo: { type: "string" },
        "merge-global": { type: "string" },
        "sync-global": { type: "boolean" },
      });
      const target = p.positionals[0] ?? strOpt(p, "repo", scanned.globalRepo);
      if (!target) throw new CliUsageError("缺少必需参数：<target>");
      noExtraPos(p.positionals, 1);
      const mergeGlobal = parseMergeGlobalFlag(strOpt(p, "merge-global"));
      const syncGlobal = boolOpt(p, "sync-global");
      return runInstallCommand("install", target, boolOpt(p, "force"), out, {
        ...(mergeGlobal !== undefined ? { mergeGlobal } : {}),
        ...(syncGlobal ? { syncGlobal } : {}),
      });
    }
    if (cmd === "update") {
      const p = parseFlags(rest, {
        force: { type: "boolean" },
        repo: { type: "string" },
        "merge-global": { type: "string" },
        "sync-global": { type: "boolean" },
      });
      const target = p.positionals[0] ?? strOpt(p, "repo", scanned.globalRepo);
      if (!target) throw new CliUsageError("缺少必需参数：<target>");
      noExtraPos(p.positionals, 1);
      const mergeGlobal = parseMergeGlobalFlag(strOpt(p, "merge-global"));
      const syncGlobal = boolOpt(p, "sync-global");
      return runInstallCommand("update", target, boolOpt(p, "force"), out, {
        ...(mergeGlobal !== undefined ? { mergeGlobal } : {}),
        ...(syncGlobal ? { syncGlobal } : {}),
      });
    }

    if (cmd === "hub") {
      try {
        return await routeHub(rest, scanned.globalRepo, out);
      } catch (error) {
        return dispatchFailure(out, error);
      }
    }

    if (cmd === "self-iterate") {
      try {
        return await routeSelfIterate(rest, scanned.globalRepo, out);
      } catch (error) {
        return dispatchFailure(out, error);
      }
    }

    if (cmd === "config" || cmd === "plugins") {
      try {
        return await routeConfigOrPlugins(cmd, rest, scanned.globalRepo, out);
      } catch (error) {
        return dispatchFailure(out, error);
      }
    }

    if (cmd === "logs") {
      return runLogs(out, () => routeLogs(rest, scanned.globalRepo, out));
    }

    if (cmd === "ui") {
      const p = parseFlags(rest, {
        repo: { type: "string" },
        global: { type: "boolean" },
        port: { type: "string" },
        desktop: { type: "boolean" },
        assets: { type: "string" },
        transcript: { type: "string", multiple: true },
        "idle-timeout": { type: "string" },
      });
      noExtraPos(p.positionals, 0);
      const isGlobal = boolOpt(p, "global");
      const repoArg = strOpt(p, "repo", scanned.globalRepo);
      if (isGlobal && repoArg !== null) {
        throw new CliUsageError("--global 与 --repo 不能同时使用");
      }
      const portArg = strOpt(p, "port");
      const discovered = isGlobal ? null : Repo.discover(repoArg).root;
      const uiArgs = {
        command: ["ui"],
        repo: discovered,
        ...(isGlobal ? { global: true, configHome: resolveGlobalConfigHome() } : {}),
        ...(portArg !== null ? { port: portArg } : {}),
        desktop: boolOpt(p, "desktop"),
        assets: strOpt(p, "assets"),
        transcript: listOpt(p, "transcript"),
        idle_timeout: intOpt(p, "idle-timeout", null),
      } as unknown as UiArgs;
      const { runUi } = await import("@themis/ui/main");
      return await runUi(uiArgs);
    }

    switch (cmd) {
      case "status": {
        const p = parseFlags(rest, { repo: { type: "string" }, json: { type: "boolean" }, assess: { type: "boolean" } });
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const args: StatusArgs = {
          repo: repoArg,
          task_id: p.positionals[0] ?? null,
          json: boolOpt(p, "json"),
          assess: boolOpt(p, "assess"),
        };
        return await runDispatcherAsync(out, () => cmdStatus(args, out, sessionsFor(repoArg, out)));
      }
      case "validate": {
        const p = parseFlags(rest, { repo: { type: "string" } });
        const planKey = reqPos(p.positionals, 0, "plan_key");
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const args: ValidateArgs = { repo: repoArg, plan_key: planKey };
        return runDispatcher(out, () => cmdValidate(args, out, nativePlanContext(repoArg)));
      }
      case "derive-json": {
        const p = parseFlags(rest, { repo: { type: "string" }, title: { type: "string" }, force: { type: "boolean" }, "print-only": { type: "boolean" } });
        const planKey = reqPos(p.positionals, 0, "plan_key");
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const args: DeriveJsonArgs = {
          repo: repoArg,
          plan_key: planKey,
          title: strOpt(p, "title"),
          force: boolOpt(p, "force"),
          print_only: boolOpt(p, "print-only"),
        };
        return runDispatcher(out, () => cmdDeriveJson(args, out, nativePlanContext(repoArg)));
      }
      case "mark": {
        const p = parseFlags(rest, { repo: { type: "string" }, ref: { type: "string" }, reason: { type: "string" }, force: { type: "boolean" } });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        const state = reqPos(p.positionals, 1, "state");
        noExtraPos(p.positionals, 2);
        if (!["INTEGRATED", "ABANDONED", "SUPERSEDED"].includes(state)) {
          throw new CliUsageError(`mark 状态必须是 INTEGRATED、ABANDONED 或 SUPERSEDED：${state}`);
        }
        const args: MarkArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          run_dir: runDir,
          state: state as MarkArgs["state"],
          ref: strOpt(p, "ref"),
          reason: strOpt(p, "reason"),
          force: boolOpt(p, "force"),
        };
        return runDispatcher(out, () => cmdMark(args, out));
      }
      case "cleanup": {
        const p = parseFlags(rest, { repo: { type: "string" }, force: { type: "boolean" } });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const args: CleanupArgs = { repo: strOpt(p, "repo", scanned.globalRepo), run_dir: runDir, force: boolOpt(p, "force") };
        return runDispatcher(out, () => cmdCleanup(args, out));
      }
      case "wait": {
        const p = parseFlags(rest, {
          repo: { type: "string" },
          timeout: { type: "string" },
          interval: { type: "string" },
          assess: { type: "boolean" },
          "assess-interval": { type: "string" },
        });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const args: WaitArgs = {
          repo: repoArg,
          run_dir: runDir,
          timeout: intOpt(p, "timeout", 300n),
          interval: numOpt(p, "interval", 5),
          assess: boolOpt(p, "assess"),
          assess_interval: numOpt(p, "assess-interval", 60),
        };
        return await runDispatcherAsync(out, () => cmdWait(args, out, sessionsFor(repoArg, out)));
      }
      case "decisions": {
        const hasReplay = rest[0] === "replay";
        const subRest = hasReplay ? rest.slice(1) : rest;
        const p = parseFlags(subRest, { repo: { type: "string" }, json: { type: "boolean" }, out: { type: "string" } });
        noExtraPos(p.positionals, 1);
        const args: DecisionsArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          decisions_cmd: hasReplay ? "replay" : null,
          task_id: p.positionals[0] ?? null,
          json: boolOpt(p, "json"),
          out: strOpt(p, "out"),
        };
        return runDispatcher(out, () => cmdDecisions(args, out));
      }
      case "check": {
        // Disambiguate `themis check <target_repo>` (kit_install check) vs `themis check <run_dir>` (dispatcher check)
        const hasDispatcherFlag = rest.some((t) =>
          ["--only", "--fresh", "--keep-workspace", "--timeout-at-least", "--repo"].some((f) => t === f || t.startsWith(`${f}=`)),
        );
        if (!scanned.repoExplicit && !hasDispatcherFlag && rest.length === 1 && !rest[0]!.startsWith("-") && isDirOnDisk(rest[0]!)) {
          return runInstallCommand("check", rest[0]!, false, out);
        }
        const p = parseFlags(rest, {
          repo: { type: "string" },
          only: { type: "string" },
          fresh: { type: "boolean" },
          "keep-workspace": { type: "boolean" },
          "timeout-at-least": { type: "string", multiple: true },
        });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const timeoutAtLeast = listOpt(p, "timeout-at-least");
        const args: CheckArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          run_dir: runDir,
          only: strOpt(p, "only"),
          fresh: boolOpt(p, "fresh"),
          keep_workspace: boolOpt(p, "keep-workspace"),
          timeout_at_least: timeoutAtLeast.length > 0 ? timeoutAtLeast : null,
        };
        return await runBuffered((buffered) => cmdCheck(args, buffered, platformString()));
      }
      case "baseline": {
        const p = parseFlags(rest, { repo: { type: "string" }, only: { type: "string" }, "keep-workspace": { type: "boolean" } });
        const planKey = reqPos(p.positionals, 0, "plan_key");
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const args: BaselineArgs = {
          repo: repoArg,
          plan_key: planKey,
          only: strOpt(p, "only"),
          keep_workspace: boolOpt(p, "keep-workspace"),
        };
        return await runBuffered((buffered) => cmdBaseline(args, buffered, nativePlanContext(repoArg)));
      }
      case "mutate": {
        const p = parseFlags(rest, {
          repo: { type: "string" },
          spec: { type: "string" },
          "keep-workspace": { type: "boolean" },
          tree: { type: "string" },
          out: { type: "string" },
          "check-anchors": { type: "boolean" },
        });
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const args: MutateArgs = {
          repo: repoArg,
          run_dir: p.positionals[0] ?? null,
          spec: reqOpt(p, "spec"),
          keep_workspace: boolOpt(p, "keep-workspace"),
          tree: strOpt(p, "tree"),
          out: strOpt(p, "out"),
          check_anchors: boolOpt(p, "check-anchors"),
        };
        return await runBuffered((buffered) => cmdMutate(args, buffered, sessionsFor(repoArg, buffered)));
      }
      case "prepare": {
        const p = parseFlags(rest, { repo: { type: "string" } });
        const planKey = reqPos(p.positionals, 0, "plan_key");
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const args: PrepareArgs = { repo: repoArg, plan_key: planKey };
        return await runBuffered((buffered) => {
          const ctx = nativePrepareContext(repoArg);
          const strict = (config: PyValue, agentDir: string): void =>
            void decisionsSession(config, agentDir, null, null, { kitRoot: ctx.kitRoot, out: buffered }, true);
          return cmdPrepare(args, buffered, ctx, strict);
        });
      }
      case "collect": {
        const p = parseFlags(rest, { repo: { type: "string" }, recover: { type: "boolean" } });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const kitRoot = nativePlanContext(repoArg).kitRoot;
        const args: CollectArgs = { repo: repoArg, run_dir: runDir, recover: boolOpt(p, "recover") };
        return await runBuffered((buffered) =>
          cmdCollect(args, buffered, sessionsFor(repoArg, buffered), { reportScreen: () => reportScreenBattery(kitRoot) }),
        );
      }
      case "run": {
        const p = parseFlags(rest, { repo: { type: "string" }, timeout: { type: "string" } });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const kitRoot = nativePlanContext(repoArg).kitRoot;
        const args: RunArgs = { repo: repoArg, run_dir: runDir, timeout: numOpt(p, "timeout", null) };
        return await runBuffered((buffered) => {
          const context: RunContext = {
            localCommand: (repo, config, runtime) => {
              const local = localCommand({ root: repo.root, agentDir: repo.agentDir }, config, runtime as string);
              for (const line of local.lines) buffered.printErr(line);
              return local.command;
            },
          };
          return cmdRun(args, buffered, context, sessionsFor(repoArg, buffered), { reportScreen: () => reportScreenBattery(kitRoot) });
        });
      }
      case "doctor": {
        const p = parseFlags(rest, {
          repo: { type: "string" },
          provider: { type: "string" },
          model: { type: "string" },
          thinking: { type: "string" },
          out: { type: "string" },
          "probe-decisions": { type: "boolean" },
        });
        noExtraPos(p.positionals, 0);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const kitRoot = nativePlanContext(repoArg).kitRoot;
        const args: DoctorArgs = {
          repo: repoArg,
          provider: strOpt(p, "provider"),
          model: strOpt(p, "model"),
          thinking: strOpt(p, "thinking"),
          out: strOpt(p, "out"),
          probe_decisions: boolOpt(p, "probe-decisions"),
        };
        return await runBuffered((buffered) => {
          const decisions: DoctorContext["decisions"] = (facts, problems, notes) =>
            doctorDecisions(kitRoot, args.repo, args.probe_decisions, facts, problems, notes);
          return cmdDoctor(args, buffered, {
            kitRoot,
            platform: platformString(),
            machine: os.arch(),
            python: runtimeString(),
            decisions,
          });
        });
      }
      case "smoke": {
        const p = parseFlags(rest, {
          repo: { type: "string" },
          provider: { type: "string" },
          model: { type: "string" },
          thinking: { type: "string" },
          timeout: { type: "string" },
          out: { type: "string" },
          keep: { type: "boolean" },
          json: { type: "boolean" },
          "dry-run": { type: "boolean" },
        });
        noExtraPos(p.positionals, 0);
        const args: SmokeArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          provider: reqOpt(p, "provider"),
          model: reqOpt(p, "model"),
          thinking: strOpt(p, "thinking") ?? "high",
          timeout: intOpt(p, "timeout", 120n),
          out: strOpt(p, "out"),
          keep: boolOpt(p, "keep"),
          json: boolOpt(p, "json"),
          dry_run: boolOpt(p, "dry-run"),
        };
        return await runBuffered((buffered) => cmdSmoke(args, buffered));
      }
      case "branch": {
        const p = parseFlags(rest, {
          repo: { type: "string" },
          name: { type: "string" },
          rework: { type: "boolean" },
          trailer: { type: "string", multiple: true },
          "no-config-trailers": { type: "boolean" },
        });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const args: BranchArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          run_dir: runDir,
          name: strOpt(p, "name"),
          rework: boolOpt(p, "rework"),
          trailer: listOpt(p, "trailer"),
          no_config_trailers: boolOpt(p, "no-config-trailers"),
        };
        return await runBuffered(async (buffered) => cmdBranch(args, buffered, { commitTrailers, validTrailer }));
      }
      case "integrate": {
        const p = parseFlags(rest, {
          repo: { type: "string" },
          name: { type: "string" },
          trailer: { type: "string", multiple: true },
          "no-config-trailers": { type: "boolean" },
          "dry-run": { type: "boolean" },
          skip: { type: "string" },
          reason: { type: "string" },
          "skip-if-tree": { type: "string" },
          recheck: { type: "boolean" },
          "keep-worktree": { type: "boolean" },
          "keep-workspace": { type: "boolean" },
          "while-running": { type: "boolean" },
          "timeout-at-least": { type: "string", multiple: true },
          json: { type: "boolean" },
          "merge-base": { type: "string" },
        });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const timeoutAtLeast = listOpt(p, "timeout-at-least");
        const args: IntegrateArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          run_dir: runDir,
          name: strOpt(p, "name"),
          trailer: listOpt(p, "trailer"),
          no_config_trailers: boolOpt(p, "no-config-trailers"),
          dry_run: boolOpt(p, "dry-run"),
          skip: strOpt(p, "skip"),
          reason: strOpt(p, "reason"),
          skip_if_tree: strOpt(p, "skip-if-tree"),
          recheck: boolOpt(p, "recheck"),
          keep_worktree: boolOpt(p, "keep-worktree"),
          keep_workspace: boolOpt(p, "keep-workspace"),
          while_running: boolOpt(p, "while-running"),
          timeout_at_least: timeoutAtLeast.length > 0 ? timeoutAtLeast : null,
          json: boolOpt(p, "json"),
          merge_base: strOpt(p, "merge-base"),
        };
        return await runBuffered((buffered) => cmdIntegrate(args, buffered, { commitTrailers, validTrailer }));
      }
      case "review-draft": {
        const p = parseFlags(rest, { repo: { type: "string" }, out: { type: "string" }, force: { type: "boolean" } });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const args: ReviewDraftArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          run_dir: runDir,
          out: strOpt(p, "out"),
          force: boolOpt(p, "force"),
        };
        return await runBuffered(async (buffered) => cmdReviewDraft(args, buffered, platformString()));
      }
      case "verdict": {
        const p = parseFlags(rest, {
          repo: { type: "string" },
          verdict: { type: "string" },
          review: { type: "string" },
          "failure-class": { type: "string" },
          class: { type: "string" },
          waive: { type: "string", multiple: true },
          "decided-by": { type: "string" },
          "human-minutes": { type: "string" },
          note: { type: "string" },
        });
        const runDir = reqPos(p.positionals, 0, "run_dir");
        noExtraPos(p.positionals, 1);
        const waive = listOpt(p, "waive");
        const args: VerdictArgs = {
          repo: strOpt(p, "repo", scanned.globalRepo),
          run_dir: runDir,
          verdict: reqOpt(p, "verdict"),
          review: reqOpt(p, "review"),
          failure_class: strOpt(p, "failure-class") ?? strOpt(p, "class"),
          waive: waive.length > 0 ? waive : null,
          decided_by: strOpt(p, "decided-by"),
          human_minutes: numOpt(p, "human-minutes", null),
          note: strOpt(p, "note"),
        };
        return await runBuffered((buffered) => cmdVerdict(args, buffered, platformString()));
      }
      case "metrics": {
        const p = parseFlags(rest, { repo: { type: "string" }, out: { type: "string" } });
        noExtraPos(p.positionals, 0);
        const args: MetricsArgs = { repo: strOpt(p, "repo", scanned.globalRepo), out: strOpt(p, "out") };
        return runDispatcher(out, () => cmdMetrics(args, out));
      }
      case "release-check": {
        const p = parseFlags(rest, { repo: { type: "string" }, allow: { type: "string", multiple: true }, denylist: { type: "string" } });
        noExtraPos(p.positionals, 0);
        const repoArg = strOpt(p, "repo", scanned.globalRepo);
        const allow = listOpt(p, "allow");
        const args: ReleaseCheckArgs = {
          repo: repoArg,
          allow: allow.length > 0 ? allow : null,
          denylist: strOpt(p, "denylist"),
        };
        return runDispatcher(out, () => cmdReleaseCheck(args, out, nativePlanContext(repoArg).kitRoot));
      }
      case "sync-adapters": {
        const p = parseFlags(rest, { repo: { type: "string" }, check: { type: "boolean" } });
        noExtraPos(p.positionals, 0);
        const args: SyncAdaptersArgs = { repo: strOpt(p, "repo", scanned.globalRepo), check: boolOpt(p, "check") };
        return runDispatcher(out, () => cmdSyncAdapters(args, out));
      }
      default:
        throw new CliUsageError(`未知命令：${cmd}`);
    }
  } catch (error) {
    return dispatchFailure(out, error);
  }
}

process.exitCode = await main(process.argv.slice(2));
