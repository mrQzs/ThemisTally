import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import { BrokerKernel, type BrokerWorkerTelemetry } from "@themis/broker";
import type { V2Phase, V2Role, V2RunnerProfileSpec, V2ThinkingLevel, V2WriteRule } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS, type V2ToolName, type V2WorkerName } from "@themis/contracts/quizs/v2-tools";
import { utcCompact, utcNow } from "@themis/base/clock";
import { jsonlLines } from "@themis/base/jsonl";
import { PyCrash, pyGet, pyIntOf, pyItem, pyLenValue, pyRepr, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { PyJsonError, type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { firstLinkComponent, purePathName, purePathStr } from "@themis/base/pypath";
import { pyLen } from "@themis/base/pyre";
import { FLAG_IGNORECASE, compilePy } from "@themis/base/pyregex";
import { redactSecrets } from "@themis/base/secrets";
import { pyWinErrorMessage } from "@themis/base/supervise";
import { pyEq } from "@themis/base/pyvalue";
import { writeJson } from "@themis/dispatcher/evidence";
import { effectiveAllowKernelConfig } from "@themis/dispatcher/contract-plan";
import { compilePatterns, matches } from "@themis/dispatcher/patterns";
import { configWithBytes } from "@themis/dispatcher/kernel-config";
import {
  buildQuizsProviderBundle,
  buildQuizsRunnerProfiles,
  isSubscriptionRouteProvider,
  quizsNativeExecutables,
  resolveSubscriptionRouteProvider,
} from "@themis/dispatcher/quizs";
import { DispatchError, Repo } from "@themis/dispatcher/repo";
import { DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS, ProviderPermitStore } from "@themis/quizs-base/permits";
import { SUBSCRIPTION_ROUTES, type SubscriptionProviderId } from "@themis/quizs-providers/subscription-routes";
import { sessionCutShort, turnCostUsd } from "./audit.ts";
import { hubBindings } from "./bindings.ts";
import {
  EXIT_BLOCKED, INPUTS_INDEX, MAX_INLINE_PROMPT, OVERLOAD_HOLD_REASON, OVERLOAD_MAX_HOLDS, QUIZS_BEHAVIOR_ERRORS,
  QUIZS_CANCELLED, QUIZS_OUTPUT_STOP, QUIZS_OVERLOADED, QUIZS_PERMIT_HELD, QUIZS_TURN_PLAN, QUIZS_UPSTREAM,
  QUIZS_UPSTREAM_CONNECTION, ROSTER, type RosterSpec, THROTTLE_BACKOFF_MAX, THROTTLE_BACKOFF_SECONDS,
  THROTTLE_MAX_HOLDS, THROTTLE_RESET_HORIZON, THROTTLE_RESET_MARGIN, THROTTLE_RESET_OFFSET,
  TRANSIENT_HOLD_REASON, TRANSIENT_MAX_HOLDS,
} from "./constants.ts";
import { DELIVERY_SHA256, deliveredOutput, deliveryProblem, workerEnv } from "./delivery.ts";
import { HubError } from "./errors.ts";
import { HUB_SHA256, SCHEMA_DIR, hubImpl } from "./kernel.ts";
import { stageOf } from "./letters.ts";
import type { Hub } from "./mailbox.ts";
import {
  effectiveSpec, quizsBudgetStop, quizsCacheRoot, quizsGatePrepare, quizsLiveFiles, quizsLivePlan,
  resolveQuizsCommand,
} from "./quizs.ts";
import { POSITIVE_PATCH_FILE, POSITIVE_PATCH_LIMIT } from "./positive.ts";
import { schemaErrors } from "./schema.ts";

const BS = String.fromCharCode(92);
const LF = String.fromCharCode(10);
const THROTTLE = compilePy(`${BS}b429${BS}b|throttl|rate[ _-]?limit|too many requests|quota`, FLAG_IGNORECASE);
const TRANSIENT = compilePy(`timed ?out|timeout|attention required|cloudflare|${BS}b50[0234]${BS}b|econnreset|socket hang up|fetch failed`, FLAG_IGNORECASE);
const OVERLOAD = compilePy(`${BS}b529${BS}b|overloaded`, FLAG_IGNORECASE);
const THROTTLE_RESET = /([0-9]{4})-([0-9]{2})-([0-9]{2})[ T]([0-9]{2}):([0-9]{2}):([0-9]{2})/u;

export function throttleReset(error: string, now: number): number | null {
  const match = THROTTLE_RESET.exec(error);
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [number, number, number, number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  const reset = date.getTime() / 1000 - THROTTLE_RESET_OFFSET;
  return now < reset && reset <= now + THROTTLE_RESET_HORIZON ? reset + THROTTLE_RESET_MARGIN : null;
}

function holdInterfaceError(session: PyDict, audit: PyDict, key: string, hit: boolean, limit: number, reason: string, kind: string, seconds: () => number): void {
  if (!hit) {
    session.delete(key);
    return;
  }
  const count = pyIntOf(pyGet(session, key, 0n)) + 1n;
  session.set(key, count);
  if (count <= BigInt(limit)) {
    audit.set("rate_limited_until", BigInt(seconds() + Math.min(THROTTLE_BACKOFF_SECONDS * 2 ** Number(count - 1n), THROTTLE_BACKOFF_MAX)));
    audit.set("hold_reason", reason);
  } else {
    session.delete(key);
    audit.set("api_error", `${pyStrValue(pyItem(audit, "api_error"))}（${kind}，内核已经连着扣信重试过 ${limit} 次）`);
  }
}

export interface TurnSources {
  readonly compact: () => string;
  readonly random2: () => string;
  readonly uuid4: () => string;
  readonly seconds: () => number;
}

export const REAL_SOURCES: TurnSources = {
  compact: () => utcCompact(),
  random2: () => randomBytes(2).toString("hex"),
  uuid4: () => randomUUID(),
  seconds: () => Math.floor(Date.now() / 1000),
};

function mapThinkingLevel(level: string | undefined): V2ThinkingLevel {
  if (level === "xhigh" || level === "max") return "max";
  if (level === "minimal" || level === "off") return "off";
  if (level === "low" || level === "medium" || level === "high") return level;
  return "high";
}

interface ActiveContractScope {
  readonly forbiddenPaths: string[];
  readonly staticTestPaths: string[];
  readonly allowKernelSelfModify: boolean;
}

function readContractObject(filePath: string): Record<string, unknown> | null {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function findLatestTaskPlanJson(plansDir: string, mainTask: string): string | null {
  if (!existsSync(plansDir)) return null;
  const prefix = `${mainTask.toLowerCase()}-`;
  let bestPath: string | null = null;
  let bestVer = -1;
  try {
    for (const name of readdirSync(plansDir)) {
      if (!name.toLowerCase().startsWith(prefix) || !name.endsWith(".json")) continue;
      const m = /\.v([0-9]+)\.json$/iu.exec(name);
      const ver = m ? Number(m[1]) : 0;
      if (ver >= bestVer) {
        bestVer = ver;
        bestPath = join(plansDir, name);
      }
    }
  } catch {
    return null;
  }
  return bestPath;
}

function loadActiveContractScope(hub: Hub, mainTask: string | null, workspace: string, inputs: string | null): ActiveContractScope {
  const candidates: string[] = [];
  if (mainTask !== null) {
    try {
      const stateData = hub.readState();
      const tasks = pyGet(stateData, "tasks");
      const ts = tasks instanceof Map ? tasks.get(mainTask) : null;
      if (ts instanceof Map) {
        const contractKey = pyGet(pyGet(ts, "contract"), "key");
        if (typeof contractKey === "string" && contractKey.length > 0) {
          candidates.push(join(hub.repo, ".agent", "plans", `${contractKey}.json`));
          if (inputs !== null) candidates.push(join(inputs, ".agent", "plans", `${contractKey}.json`));
        }
        const runDir = pyGet(pyGet(ts, "exec"), "run_dir");
        if (typeof runDir === "string" && runDir.length > 0) {
          candidates.push(join(runDir, "contract.json"));
        }
      }
    } catch {
      // ignore missing or unreadable state.json when extracting optional contract scope
    }
    const repoPlan = findLatestTaskPlanJson(join(hub.repo, ".agent", "plans"), mainTask);
    if (repoPlan) candidates.push(repoPlan);
    if (inputs !== null) {
      const inputsPlan = findLatestTaskPlanJson(join(inputs, ".agent", "plans"), mainTask);
      if (inputsPlan) candidates.push(inputsPlan);
    }
  }
  if (inputs !== null) candidates.push(join(inputs, "contract.json"));
  candidates.push(join(workspace, "contract.json"));

  let contractObj: Record<string, unknown> | null = null;
  for (const candidate of candidates) {
    contractObj = readContractObject(candidate);
    if (contractObj !== null) break;
  }
  if (contractObj === null) return { forbiddenPaths: [], staticTestPaths: [], allowKernelSelfModify: false };
  const allowKernelSelfModify = contractObj["allow_kernel_self_modify"] === true;

  const scope =
    contractObj["scope"] && typeof contractObj["scope"] === "object" && !Array.isArray(contractObj["scope"])
      ? (contractObj["scope"] as Record<string, unknown>)
      : {};
  const forbiddenPaths = Array.isArray(scope["forbidden_paths"])
    ? scope["forbidden_paths"].filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];

  const staticTests = new Set<string>();
  const addIfTestPath = (val: unknown): void => {
    if (typeof val !== "string") return;
    const norm = val.replace(/\\/gu, "/");
    if (norm.startsWith("tests/test_") && !norm.includes("..")) staticTests.add(norm);
  };
  if (Array.isArray(scope["allowed_new_files"])) {
    for (const item of scope["allowed_new_files"]) addIfTestPath(item);
  }
  if (Array.isArray(contractObj["checks"])) {
    for (const check of contractObj["checks"]) {
      if (check && typeof check === "object" && !Array.isArray(check)) {
        const argv = (check as Record<string, unknown>)["argv"];
        if (Array.isArray(argv)) {
          for (const arg of argv) addIfTestPath(arg);
        }
      }
    }
  }
  return { forbiddenPaths, staticTestPaths: [...staticTests], allowKernelSelfModify };
}

function isOwnTaskGatePattern(rule: string, taskLower: string | null): boolean {
  if (!taskLower) return false;
  const norm = rule.replace(/\\/gu, "/").toLowerCase();
  if (norm.startsWith(`tests/test_gate_${taskLower}_`) || norm.startsWith(`src/tests/test_gate_${taskLower}_`)) {
    return true;
  }
  const stripped = norm.startsWith("src/") ? norm.slice(4) : norm;
  if (!stripped) return false;
  try {
    return matches(compilePatterns([stripped], true), `tests/test_gate_${taskLower}_baseline.py`);
  } catch {
    return false;
  }
}

function roleMapping(
  agent: string,
  spec: RosterSpec,
  sessionKey: string,
  contractScope: ActiveContractScope = { forbiddenPaths: [], staticTestPaths: [], allowKernelSelfModify: false },
): {
  workerName: V2WorkerName;
  v2Role: V2Role;
  phase: V2Phase;
  attemptPurpose: "STAGE" | "COORDINATE";
  writeRules: V2WriteRule[];
  denyRules: string[];
  writeDenyRules: string[];
} {
  const [mainTask, stageSuffix] = stageOf(sessionKey);
  const taskLower = mainTask ? mainTask.toLowerCase() : null;

  if (spec.role === "coordinator") {
    return {
      workerName: "womovie-c8",
      v2Role: "dispatcher",
      phase: "PLAN",
      attemptPurpose: "COORDINATE",
      writeRules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
      denyRules: [],
      writeDenyRules: [...new Set([...contractScope.forbiddenPaths, "tests/test_gate_*_baseline*", "tests/test_gate_*"])],
    };
  }
  if (spec.role === "planner") {
    return {
      workerName: "planner-opus",
      v2Role: "planner",
      phase: "PLAN",
      attemptPurpose: "STAGE",
      writeRules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
      denyRules: [],
      writeDenyRules: [...new Set([...contractScope.forbiddenPaths, "tests/test_gate_*_baseline*", "tests/test_gate_*"])],
    };
  }
  if (spec.role === "contract") {
    return {
      workerName: "contract-glm",
      v2Role: "contractor",
      phase: "CONTRACT",
      attemptPurpose: "STAGE",
      writeRules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
      denyRules: [],
      writeDenyRules: [...new Set(contractScope.forbiddenPaths.filter((rule) => !isOwnTaskGatePattern(rule, taskLower)))],
    };
  }
  if (spec.role === "gate") {
    const isPost = stageSuffix === "6-gate-post";
    if (isPost) {
      const whiteboxRules: V2WriteRule[] = [
        { root: "src", pattern: "tests/test_*", actions: ["create"] },
        { root: "src", pattern: "tests/**/test_*", actions: ["create"] },
        { root: "src", pattern: "mutation-spec.json", actions: ["create", "modify"] },
        { root: "draft", pattern: "**", actions: ["create", "modify", "delete"] },
        { root: "tmp", pattern: "**", actions: ["create", "modify", "delete"] },
      ];
      const writeDenySet = new Set<string>(["tests/test_gate_*_baseline*"]);
      for (const rule of contractScope.forbiddenPaths) {
        if (isOwnTaskGatePattern(rule, taskLower)) {
          writeDenySet.add(`tests/test_gate_${taskLower}_baseline*`);
        } else {
          writeDenySet.add(rule);
        }
      }
      return {
        workerName: "gate-sonnet",
        v2Role: "gate-post",
        phase: "GATE_POST",
        attemptPurpose: "STAGE",
        writeRules: whiteboxRules,
        denyRules: [],
        writeDenyRules: [...writeDenySet],
      };
    }
    const gatePreTestRules: V2WriteRule[] = [];
    if (taskLower !== null) {
      gatePreTestRules.push({ root: "src", pattern: `tests/test_gate_${taskLower}_*`, actions: ["create", "modify"] });
    } else {
      gatePreTestRules.push(
        { root: "src", pattern: "tests/test_gate_*", actions: ["create", "modify"] },
        { root: "src", pattern: "tests/**/test_gate_*", actions: ["create", "modify"] },
      );
    }
    for (const staticPath of contractScope.staticTestPaths) {
      if (!gatePreTestRules.some((r) => r.pattern === staticPath)) {
        gatePreTestRules.push({ root: "src", pattern: staticPath, actions: ["create", "modify"] });
      }
    }
    const gatePreWriteDeny = new Set<string>(["tests/test_gate_*_whitebox*"]);
    for (const rule of contractScope.forbiddenPaths) {
      if (!isOwnTaskGatePattern(rule, taskLower)) gatePreWriteDeny.add(rule);
    }
    return {
      workerName: "gate-sonnet",
      v2Role: "gate-pre",
      phase: "GATE_PRE",
      attemptPurpose: "STAGE",
      writeRules: [
        ...gatePreTestRules,
        { root: "src", pattern: "positive.patch", actions: ["create", "modify"] },
        { root: "draft", pattern: "**", actions: ["create", "modify", "delete"] },
        { root: "tmp", pattern: "**", actions: ["create", "modify", "delete"] },
      ],
      denyRules: [],
      writeDenyRules: [...gatePreWriteDeny],
    };
  }
  const isAuditPost = stageSuffix === "7-audit-post";
  return {
    workerName: (agent as V2WorkerName),
    v2Role: "auditor",
    phase: isAuditPost ? "AUDIT_POST" : "AUDIT_PRE",
    attemptPurpose: "STAGE",
    writeRules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
    denyRules: [],
    writeDenyRules: [...new Set(contractScope.forbiddenPaths.filter((rule) => !isOwnTaskGatePattern(rule, taskLower)))],
  };
}

function nonEmptyText(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function readJsonDictOrNull(filePath: string): PyDict | null {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = loads(readFileSync(filePath, "utf8"));
    return parsed instanceof Map ? parsed : null;
  } catch {
    return null;
  }
}

function readJsonArrayOrNull(filePath: string): PyValue[] | null {
  if (!existsSync(filePath)) return null;
  try {
    const parsed = loads(readFileSync(filePath, "utf8"));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

let cachedCoordinatorProps: PyDict | null | undefined;

function coordinatorSchemaProp(propName: string): PyValue | null {
  if (cachedCoordinatorProps === undefined) {
    try {
      const parsed = loads(readFileSync(join(SCHEMA_DIR, "coordinator.json"), "utf8"));
      const props = parsed instanceof Map ? parsed.get("properties") : null;
      cachedCoordinatorProps = props instanceof Map ? (props as PyDict) : null;
    } catch {
      cachedCoordinatorProps = null;
    }
  }
  return cachedCoordinatorProps !== null ? (cachedCoordinatorProps.get(propName) ?? null) : null;
}

function readOptionalValidatedDraft(readDraft: (rel: string) => string | null, fileName: string, propName: string): { present: boolean; value: PyDict | null } {
  const raw = readDraft(fileName);
  if (raw === null) return { present: false, value: null };
  if (raw.trim().length === 0) return { present: true, value: null };
  let parsed: PyValue;
  try {
    parsed = loads(raw);
  } catch {
    return { present: true, value: null };
  }
  if (!(parsed instanceof Map)) return { present: true, value: null };
  const propSchema = coordinatorSchemaProp(propName);
  if (propSchema instanceof Map && schemaErrors(propSchema, parsed, `$.${propName}`).length > 0) {
    return { present: true, value: null };
  }
  return { present: true, value: parsed };
}

export interface TmpPatchPromotionResult {
  readonly promoted: boolean;
  readonly bytes?: number;
  readonly reason?: string;
}

/**
 * Windows Low IL 沙箱下 gate-pre 的 bash_exec 只能写 tmp/，无法直写 src/positive.patch。
 * 交差后由受信任内核将本回合 tmp/positive.patch 免转录同步到工作目录根 positive.patch：
 * 严格校验证实其为 tmpDir 内普通非链接文件且未超上限，目标无符号链接，且不覆盖本回合较新的 fs_write。
 */
export function promoteGatePreTmpPatch(
  tmpDir: string,
  workspaceDir: string,
  draftDir: string,
  options?: { readonly srcPatchWrittenInTurn?: boolean },
): TmpPatchPromotionResult {
  const gatePrePath = join(draftDir, "gate-pre.json");
  if (existsSync(gatePrePath)) {
    try {
      const parsed = loads(readFileSync(gatePrePath, "utf8"));
      if (parsed instanceof Map) {
        if (parsed.get("gate_pre_status") === "BLOCKED_SIGNATURE_GAP") {
          return { promoted: false, reason: "blocked_signature_gap" };
        }
        if (parsed.has("positive_patch_file") && parsed.get("positive_patch_file") !== POSITIVE_PATCH_FILE) {
          return { promoted: false, reason: "different_patch_file" };
        }
      }
    } catch {
      // ignore; readDraftDeliverable / adjudicator handles malformed JSON
    }
  }
  const tmpPatch = join(tmpDir, POSITIVE_PATCH_FILE);
  if (!existsSync(tmpPatch)) return { promoted: false, reason: "missing" };
  try {
    if (firstLinkComponent(tmpDir, POSITIVE_PATCH_FILE) !== null) return { promoted: false, reason: "source_symlink" };
  } catch {
    return { promoted: false, reason: "source_path_invalid" };
  }
  let srcStat: ReturnType<typeof lstatSync>;
  try {
    srcStat = lstatSync(tmpPatch);
  } catch {
    return { promoted: false, reason: "source_stat_failed" };
  }
  if (srcStat.isSymbolicLink() || !srcStat.isFile()) return { promoted: false, reason: "source_not_regular" };
  if (srcStat.nlink > 1) return { promoted: false, reason: "source_hardlink" };
  if (srcStat.size === 0) return { promoted: false, reason: "empty" };
  if (srcStat.size > POSITIVE_PATCH_LIMIT) return { promoted: false, reason: "oversize" };
  try {
    const resolvedSrc = realpathSync(tmpPatch);
    const expectedSrc = join(realpathSync(tmpDir), POSITIVE_PATCH_FILE);
    const same = process.platform === "win32"
      ? resolvedSrc.toLowerCase() === expectedSrc.toLowerCase()
      : resolvedSrc === expectedSrc;
    if (!same) return { promoted: false, reason: "source_escaped_tmp" };
  } catch {
    return { promoted: false, reason: "source_realpath_failed" };
  }

  const dstPatch = join(workspaceDir, POSITIVE_PATCH_FILE);
  try {
    if (firstLinkComponent(workspaceDir, POSITIVE_PATCH_FILE) !== null) return { promoted: false, reason: "dest_symlink" };
  } catch {
    return { promoted: false, reason: "dest_path_invalid" };
  }
  if (existsSync(dstPatch)) {
    let dstStat: ReturnType<typeof lstatSync>;
    try {
      dstStat = lstatSync(dstPatch);
    } catch {
      return { promoted: false, reason: "dest_stat_failed" };
    }
    if (dstStat.isSymbolicLink() || !dstStat.isFile()) return { promoted: false, reason: "dest_not_regular" };
    if (options?.srcPatchWrittenInTurn === true && dstStat.mtimeMs >= srcStat.mtimeMs) {
      return { promoted: false, reason: "src_newer" };
    }
  }

  const raw = readFileSync(tmpPatch);
  if (raw.byteLength === 0 || raw.byteLength > POSITIVE_PATCH_LIMIT) {
    return { promoted: false, reason: "size_changed" };
  }
  const staging = join(workspaceDir, `.${POSITIVE_PATCH_FILE}.${randomUUID()}.tmp`);
  try {
    writeFileSync(staging, raw, { flag: "wx" });
    renameSync(staging, dstPatch);
  } catch {
    try {
      rmSync(staging, { force: true });
    } catch {
      // ignore cleanup failure
    }
    return { promoted: false, reason: "write_failed" };
  }
  return { promoted: true, bytes: raw.byteLength };
}

export interface GatePreTurnOutboxLike {
  readonly disposition?: string | null | undefined;
  readonly body_json?: string | null | undefined;
}

export interface GatePreTurnToolRowLike {
  readonly status: string;
  readonly tool_name: string;
  readonly result_json?: string | null | undefined;
}

/**
 * 供 TurnRunner.run() 在 gate-pre 终局交差后调用：检查终局信确为交付类（kind & disposition）
 * 并基于本回合真实 tool_calls 记录判断是否已有 fs_write/fs_patch 写过 src/positive.patch，再安全同步 tmp/positive.patch。
 */
export function maybePromoteGatePreTmpPatchForTurn(
  tmpDir: string,
  workspaceDir: string,
  draftDir: string,
  outboxRow: GatePreTurnOutboxLike | null | undefined,
  toolRows: readonly GatePreTurnToolRowLike[],
): TmpPatchPromotionResult {
  if (outboxRow?.disposition && outboxRow.disposition !== "DELIVERED") {
    return { promoted: false, reason: "non_delivery_disposition" };
  }
  let isDeliveryMail = true;
  if (outboxRow?.body_json) {
    try {
      const m = JSON.parse(outboxRow.body_json) as Record<string, unknown>;
      const disp = m["disposition"];
      if (disp !== undefined && disp !== null && String(disp) !== "DELIVERED") {
        return { promoted: false, reason: "non_delivery_disposition" };
      }
      const k = String(m["kind"] ?? "DELIVERED");
      isDeliveryMail = k === "DELIVERED" || k === "REWORK_DONE" || k === "DELIVERY";
    } catch {
      isDeliveryMail = true;
    }
  }
  if (!isDeliveryMail) return { promoted: false, reason: "non_delivery_kind" };

  const srcPatchWrittenInTurn = toolRows.some((row) => {
    if (row.status !== "SUCCEEDED" || (row.tool_name !== "fs_write" && row.tool_name !== "fs_patch") || !row.result_json) {
      return false;
    }
    try {
      const parsed = JSON.parse(row.result_json) as { data?: { path?: unknown } };
      return parsed?.data?.path === `src/${POSITIVE_PATCH_FILE}`;
    } catch {
      return false;
    }
  });
  return promoteGatePreTmpPatch(tmpDir, workspaceDir, draftDir, { srcPatchWrittenInTurn });
}

function isFilesystemRoot(targetPath: string): boolean {
  const trimmed = targetPath.trim();
  if (!trimmed) return true;
  const stripped = process.platform === "win32" && trimmed.startsWith("\\\\?\\")
    ? (trimmed.startsWith("\\\\?\\UNC\\") ? `\\\\${trimmed.slice(8)}` : trimmed.slice(4))
    : trimmed;
  if (!stripped) return true;
  const resolved = resolve(stripped);
  if (resolved === parse(resolved).root) return true;
  if (process.platform === "win32" && /^\\\\[^\\]+\\[^\\]+\\?$/u.test(resolved)) return true;
  return false;
}

function toSafeFsPath(targetPath: string): string {
  if (process.platform !== "win32") return targetPath;
  if (targetPath.startsWith("\\\\?\\")) return targetPath;
  const resolved = resolve(targetPath);
  if (resolved.startsWith("\\\\")) return `\\\\?\\UNC\\${resolved.slice(2)}`;
  return `\\\\?\\${resolved}`;
}

/**
 * 安全递归删除临时目录：遇到符号链接或 Windows 目录联接（junction）仅移除链接本身，绝不沿链接下降到目标目录；
 * 支持 Windows 长路径（\\?\）并清理只读文件与只读子目录属性。
 */
export function removeDirJunctionSafe(targetDir: string): void {
  if (!targetDir || isFilesystemRoot(targetDir)) return;
  const fsPath = toSafeFsPath(targetDir);
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(fsPath);
  } catch {
    return;
  }
  if (st.isSymbolicLink()) {
    if (process.platform === "win32") {
      try {
        rmdirSync(fsPath);
        return;
      } catch {
        // file symlink falls through to unlinkSync
      }
    }
    try {
      unlinkSync(fsPath);
    } catch {
      // best effort
    }
    return;
  }
  if (!st.isDirectory()) {
    try {
      unlinkSync(fsPath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === "EPERM" || code === "EACCES") {
        try {
          chmodSync(fsPath, 0o666);
          unlinkSync(fsPath);
        } catch {
          // best effort
        }
      }
    }
    return;
  }
  let entries: string[];
  try {
    entries = readdirSync(fsPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "EPERM" || code === "EACCES") {
      try {
        chmodSync(fsPath, 0o777);
        entries = readdirSync(fsPath);
      } catch {
        return;
      }
    } else {
      return;
    }
  }
  for (const entry of entries) {
    removeDirJunctionSafe(join(fsPath, entry));
  }
  try {
    rmdirSync(fsPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "EPERM" || code === "EACCES") {
      try {
        chmodSync(fsPath, 0o777);
        rmdirSync(fsPath);
      } catch {
        // best effort (e.g. locked file on Windows)
      }
    }
  }
}

/** 回收同一角色历史已结束回合（存在 result.json）遗留的 per-turn tmp/ 目录，避免多轮累计触发 ENOSPC。 */
export function reclaimExpiredTurnTmpDirs(agentTurnsDir: string, currentTurnId: string): number {
  let entries: string[];
  try {
    entries = readdirSync(agentTurnsDir);
  } catch {
    return 0;
  }
  let reclaimed = 0;
  for (const entry of entries) {
    if (entry === currentTurnId) continue;
    const siblingDir = join(agentTurnsDir, entry);
    const siblingTmp = join(siblingDir, "tmp");
    if (!existsSync(join(siblingDir, "result.json"))) continue;
    try {
      lstatSync(siblingTmp);
    } catch {
      continue;
    }
    removeDirJunctionSafe(siblingTmp);
    try {
      lstatSync(siblingTmp);
    } catch {
      reclaimed += 1;
    }
  }
  return reclaimed;
}

function summarizeWorkerStderr(stderrText: string): string {
  const lines = redactSecrets(stderrText)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return "";
  const explicit = lines.find((line) =>
    /^worker run (?:failed|stopped|usage snapshot failed|telemetry write failed)|^worker\.bootstrap rejected/u.test(line),
  );
  if (explicit) return explicit.slice(0, 240);
  const nonFrame = lines.find((line) => !/^at\s+/u.test(line));
  if (nonFrame) return nonFrame.slice(0, 240);
  return lines.slice(-3).join(" | ").slice(0, 240);
}

function reclaimDeadPermitsForStateDir(stateDir: string | undefined): number {
  if (!stateDir || !existsSync(join(stateDir, "provider-permits.sqlite"))) return 0;
  let store: ProviderPermitStore | null = null;
  try {
    store = new ProviderPermitStore(stateDir);
    return store.reclaimDeadUnknownRemote().length;
  } catch {
    return 0;
  } finally {
    try {
      store?.close();
    } catch {
      // ignore close error
    }
  }
}

export interface WorkerOutcomeClassification {
  readonly timedOut: boolean;
  readonly apiErr: string | null;
  readonly behaviorError: string | null;
}

/** 根据 Broker 终局退出码、遥测与日志分类失败原因：工具/推理配额耗尽归为可重试行为错而非 api_error。 */
export function classifyWorkerOutcomeFailure(
  normalizedCode: number,
  brokerTel: Pick<BrokerWorkerTelemetry, "error_class"> | null,
  stdoutText: string,
  stderrText: string,
): WorkerOutcomeClassification {
  const combinedLogs = redactSecrets(`${stderrText}${LF}${stdoutText}`);
  const matchErrorClass = (target: string): boolean => (
    brokerTel !== null
      ? brokerTel.error_class === target
      : new RegExp(`"error_class"\\s*:\\s*"${target}"|worker run (?:stopped|failed)[^\\n]*${target}`, "u").test(combinedLogs)
  );
  if (normalizedCode === 14) {
    if (THROTTLE.search(combinedLogs) !== null) {
      return { timedOut: false, apiErr: `rate limit（quizs worker run 退出码 14）：${combinedLogs.trim().slice(0, 240) || "上游限流"}`, behaviorError: null };
    }
    if (OVERLOAD.search(combinedLogs) !== null) {
      return { timedOut: false, apiErr: `${QUIZS_OVERLOADED}（quizs worker run 退出码 14）：${combinedLogs.trim().slice(0, 240) || "上游过载"}`, behaviorError: null };
    }
    return { timedOut: false, apiErr: `${QUIZS_UPSTREAM}（quizs worker run 退出码 14）：${combinedLogs.trim().slice(0, 240) || "上游请求失败"}`, behaviorError: null };
  }
  if (normalizedCode === 15) {
    if (matchErrorClass("BUDGET_EXHAUSTED")) {
      return {
        timedOut: false,
        apiErr: null,
        behaviorError: QUIZS_BEHAVIOR_ERRORS["BUDGET_EXHAUSTED"]
          ?? "这一回合用完了请求或工具调用的预算还没交差。重交时少翻目录，只读要用的文件，尽早写入 draft/ 并调用 mail_send 交差",
      };
    }
    if (matchErrorClass("CONTEXT_BUDGET_EXCEEDED")) {
      return {
        timedOut: false,
        apiErr: null,
        behaviorError: QUIZS_BEHAVIOR_ERRORS["CONTEXT_BUDGET_EXCEEDED"]
          ?? "这一回合读进对话的内容撑满了单次请求的输入上限，回合被结束。重交时用 fs_read / fs_list 只读要用的文件与段落，同一处不重复读，读够了就写 draft/ 并调用 mail_send",
      };
    }
    if (matchErrorClass("QUEUE_TIMEOUT")) {
      return {
        timedOut: false,
        apiErr: QUIZS_PERMIT_HELD,
        behaviorError: null,
      };
    }
    return {
      timedOut: true,
      apiErr: combinedLogs.includes("raw_bytes") || combinedLogs.includes(QUIZS_OUTPUT_STOP)
        ? QUIZS_OUTPUT_STOP
        : QUIZS_CANCELLED,
      behaviorError: null,
    };
  }
  const errSnippet = summarizeWorkerStderr(stderrText);
  return {
    timedOut: false,
    apiErr: errSnippet
      ? `quizs worker run 退出码 ${normalizedCode}：${errSnippet}`
      : `quizs worker run 退出码 ${normalizedCode}`,
    behaviorError: null,
  };
}

export function readDraftDeliverable(v2Role: V2Role, draftDir: string, outboxBodyJson: string | null, workspaceDir: string): PyValue {
  let mail: Record<string, unknown> = {};
  if (outboxBodyJson) {
    try {
      mail = JSON.parse(outboxBodyJson) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  const readDraft = (rel: string): string | null => {
    const p = join(draftDir, rel);
    return existsSync(p) ? readFileSync(p, "utf8") : null;
  };
  if (v2Role === "dispatcher") {
    const lettersRaw = readDraft("coordinator-letters.json");
    const stateText = readDraft("state.md") ?? nonEmptyText(mail["summary"], "");
    let letters: PyValue[] = [];
    if (lettersRaw !== null) {
      try {
        const parsed = loads(lettersRaw);
        if (Array.isArray(parsed)) letters = parsed;
      } catch {
        return null;
      }
    }
    const result = new Map<string, PyValue>([["letters", letters], ["state", stateText]]);
    // T105: 可选旁路 draft/triage-verdict.json
    const triageRaw = readDraft("triage-verdict.json");
    if (triageRaw !== null) {
      try {
        const parsed = loads(triageRaw);
        if (parsed instanceof Map) {
          result.set("triage_verdict", parsed);
        } else {
          return null; // 非法 JSON 返回 null
        }
      } catch {
        return null; // 解析失败返回 null
      }
    }
    // T106: 可选旁路 draft/tombstone.json
    const tombstoneRaw = readDraft("tombstone.json");
    if (tombstoneRaw !== null) {
      try {
        const parsed = loads(tombstoneRaw);
        if (parsed instanceof Map) {
          result.set("tombstone", parsed);
        } else {
          return null;
        }
      } catch {
        return null;
      }
    }
    // T108 P3: 可选旁路 draft/repo-bounce.json
    const repoBounceDraft = readOptionalValidatedDraft(readDraft, "repo-bounce.json", "repo_bounce");
    if (repoBounceDraft.present) {
      if (repoBounceDraft.value === null) return null;
      result.set("repo_bounce", repoBounceDraft.value);
    }
    // T108 P3: 可选旁路 draft/ballot.json
    const ballotDraft = readOptionalValidatedDraft(readDraft, "ballot.json", "ballot");
    if (ballotDraft.present) {
      if (ballotDraft.value === null) return null;
      result.set("ballot", ballotDraft.value);
    }
    return result;
  }
  const reportText = readDraft("report.md");
  if (reportText === null) return null;
  const stateText = readDraft("state.md") ?? "";
  const kind = String(mail["kind"] ?? "DELIVERED");
  const chineseType = kind === "REWORK_DONE" ? "返工完成"
    : kind === "QUESTION" ? "提问"
      : kind === "BLOCKED" ? "阻塞"
        : kind === "HANDOFF" ? "交接"
          : "交付";
  const evidenceIds = Array.isArray(mail["evidence_ids"]) ? (mail["evidence_ids"] as string[]) : [];
  const downstreamFile = readDraft("downstream-notes.txt");
  let downstreamNotes = nonEmptyText(downstreamFile, "无");
  const letter = new Map<string, PyValue>([
    ["type", chineseType],
    ["in_reply_to", nonEmptyText(mail["in_reply_to"], "none")],
    ["摘要", nonEmptyText(mail["summary"], "无")],
    ["提交", nonEmptyText(mail["commit_oid"], "无")],
    ["验证", nonEmptyText(mail["verification"], "无")],
    ["偏离", nonEmptyText(mail["deviation"], "无")],
    ["需协调人决定", nonEmptyText(mail["decision_needed"], "无")],
    ["下游须知", downstreamNotes],
    ["证据", evidenceIds.length > 0 ? evidenceIds.join(", ") : "无"],
  ]);
  const out = new Map<string, PyValue>([
    ["letter", letter],
    ["report", reportText],
    ["state", stateText],
  ]);
  if (v2Role === "planner") {
    const factsRaw = readDraft("external-facts.json");
    let facts: PyValue = [];
    if (factsRaw !== null) {
      try {
        facts = loads(factsRaw);
      } catch {
        facts = [];
      }
    }
    out.set("external_facts", facts);
    // T112: 读取 repo-navigation.json（经 loads 转为 PyDict/PyValue，空文件或坏 JSON 均 fail-closed）
    const repoNavRaw = readDraft("repo-navigation.json");
    if (repoNavRaw !== null) {
      if (repoNavRaw.trim().length === 0) return null;
      try {
        const repoNav = loads(repoNavRaw);
        out.set("repo_navigation", repoNav);
      } catch {
        return null;
      }
    }
  } else if (v2Role === "contractor") {
    const contractMd = readDraft("contract.md");
    if (contractMd !== null && contractMd.trim().length > 0) out.set("contract_md", contractMd);
    const contractMetaRaw = readDraft("contract-meta.json");
    let meta: PyDict | null = null;
    if (contractMetaRaw !== null) {
      if (contractMetaRaw.trim().length === 0) return null;
      let parsed: PyValue;
      try {
        parsed = loads(contractMetaRaw);
      } catch {
        return null;
      }
      if (!(parsed instanceof Map)) return null;
      meta = parsed;
    } else {
      meta = readJsonDictOrNull(join(draftDir, "contract.json"));
    }
    if (meta !== null) {
      if (!out.has("contract_md")) {
        const inlineMd = meta.get("contract_md");
        const fileRef = meta.get("contract_md_file");
        if (typeof inlineMd === "string" && inlineMd.trim().length > 0) out.set("contract_md", inlineMd);
        else if (typeof fileRef === "string" && fileRef.trim().length > 0) out.set("contract_md_file", fileRef.trim());
      }
      const gateCompat = meta.get("gate_compat");
      if (Array.isArray(gateCompat)) out.set("gate_compat", gateCompat);
      if (meta.has("surface_policy")) out.set("surface_policy", meta.get("surface_policy") as PyValue);
      if (meta.has("public_surface")) out.set("public_surface", meta.get("public_surface") as PyValue);
      // T112: 读取 omit_plan_nav_ids 和 extra_navigation
      if (meta.has("omit_plan_nav_ids")) out.set("omit_plan_nav_ids", meta.get("omit_plan_nav_ids") as PyValue);
      if (meta.has("extra_navigation")) out.set("extra_navigation", meta.get("extra_navigation") as PyValue);
      // T113: 读取 fanout_waivers（null/非数组 fail-closed）
      if (meta.has("fanout_waivers") && meta.get("fanout_waivers") !== undefined) {
        if (!Array.isArray(meta.get("fanout_waivers"))) return null;
        out.set("fanout_waivers", meta.get("fanout_waivers") as PyValue);
      }
      if (downstreamNotes === "无") {
        downstreamNotes = nonEmptyText(meta.get("downstream_notes"), "无");
        letter.set("下游须知", downstreamNotes);
      }
    }
  } else if (v2Role === "gate-pre") {
    const gatePreRaw = readDraft("gate-pre.json");
    let meta: PyDict | null = null;
    if (gatePreRaw !== null) {
      if (gatePreRaw.trim().length === 0) return null;
      let parsed: PyValue;
      try {
        parsed = loads(gatePreRaw);
      } catch {
        return null;
      }
      if (!(parsed instanceof Map)) return null;
      meta = parsed;
    }
    const rawStatic = meta !== null && meta.has("static_tests") ? meta.get("static_tests") : undefined;
    if (rawStatic !== undefined && rawStatic !== null) {
      out.set("static_tests", rawStatic);
    } else {
      const legacyStatic = readJsonArrayOrNull(join(draftDir, "static-tests.json"));
      if (legacyStatic !== null) out.set("static_tests", legacyStatic);
    }
    const rawDynamic = meta !== null && meta.has("dynamic_tests") ? meta.get("dynamic_tests") : undefined;
    if (rawDynamic !== undefined && rawDynamic !== null) {
      out.set("dynamic_tests", rawDynamic);
    }
    const hasPatchKey = meta !== null && meta.has("positive_patch_file");
    const patchFile = hasPatchKey ? meta!.get("positive_patch_file") : undefined;
    if (typeof patchFile === "string" && patchFile.trim().length > 0) {
      out.set("positive_patch_file", patchFile.trim());
    } else if (hasPatchKey && patchFile !== null && patchFile !== undefined) {
      out.set("positive_patch_file", patchFile);
    } else if (existsSync(join(workspaceDir, "positive.patch"))) {
      out.set("positive_patch_file", "positive.patch");
    }
    if (meta !== null) {
      for (const g2Key of ["gate_pre_status", "bound_surface_ids", "signature_gaps"] as const) {
        if (meta.has(g2Key)) out.set(g2Key, meta.get(g2Key) as PyValue);
      }
    }
    if (downstreamNotes === "无" && meta !== null) {
      downstreamNotes = nonEmptyText(meta.get("downstream_notes"), "无");
      letter.set("下游须知", downstreamNotes);
    }
  } else if (v2Role === "gate-post") {
    const gatePostRaw = readDraft("gate-post.json");
    let meta: PyDict | null = null;
    if (gatePostRaw !== null) {
      if (gatePostRaw.trim().length === 0) return null;
      let parsed: PyValue;
      try {
        parsed = loads(gatePostRaw);
      } catch {
        return null;
      }
      if (!(parsed instanceof Map)) return null;
      meta = parsed;
    }
    if (meta !== null) {
      const allowedPostKeys = new Set([
        "mutation_spec_file",
        "unmutated",
        "candidate_defects",
        "mutation_meta",
        "downstream_notes",
      ]);
      for (const key of meta.keys()) {
        if (!allowedPostKeys.has(String(key))) return null;
      }
      if (meta.has("mutation_spec_file") && typeof meta.get("mutation_spec_file") !== "string") {
        return null;
      }
      if (meta.has("downstream_notes") && typeof meta.get("downstream_notes") !== "string") {
        return null;
      }
      for (const arrayKey of ["unmutated", "candidate_defects", "mutation_meta"] as const) {
        if (meta.has(arrayKey) && !Array.isArray(meta.get(arrayKey))) {
          return null;
        }
      }
    }
    const mutSpec = meta?.get("mutation_spec_file");
    if (typeof mutSpec === "string" && mutSpec.trim().length > 0) {
      out.set("mutation_spec_file", mutSpec.trim());
    } else if (existsSync(join(workspaceDir, "mutation-spec.json"))) {
      out.set("mutation_spec_file", "mutation-spec.json");
    }
    const unmutated = meta && Array.isArray(meta.get("unmutated"))
      ? (meta.get("unmutated") as PyValue[])
      : readJsonArrayOrNull(join(draftDir, "unmutated.json"));
    if (unmutated !== null) out.set("unmutated", unmutated);
    const defects = meta && Array.isArray(meta.get("candidate_defects"))
      ? (meta.get("candidate_defects") as PyValue[])
      : readJsonArrayOrNull(join(draftDir, "candidate-defects.json"));
    if (defects !== null) out.set("candidate_defects", defects);
    const mutationMeta = meta && Array.isArray(meta.get("mutation_meta"))
      ? (meta.get("mutation_meta") as PyValue[])
      : null;
    if (mutationMeta !== null) out.set("mutation_meta", mutationMeta);
    if (downstreamNotes === "无" && meta !== null) {
      downstreamNotes = nonEmptyText(meta.get("downstream_notes"), "无");
      letter.set("下游须知", downstreamNotes);
    }
    if (chineseType === "交付" || chineseType === "返工完成") {
      out.set("gate_post_schema_v2", true);
    }
  } else if (v2Role === "auditor") {
    const AUDITOR_REVIEW_ARRAY_KEYS = ["defect_rulings", "stub_penetration_matrix", "fanout_review_checks", "structured_blockers", "equivalence_rulings", "jev_advisory_rebuttals"] as const;
    const ALLOWED_AUDITOR_REVIEW_KEYS = new Set<string>([
      "conclusion",
      "return_to",
      "blockers",
      "downstream_notes",
      ...AUDITOR_REVIEW_ARRAY_KEYS,
    ]);
    const reviewRaw = readDraft("review.json");
    const isDelivery = chineseType === "交付" || chineseType === "返工完成";
    if (reviewRaw === null) {
      if (isDelivery) return null;
      letter.set("结论", "无");
      letter.set("退回", "无");
      letter.set("阻塞项", "无");
      out.set("review_schema_v2", true);
    } else {
      if (reviewRaw.trim().length === 0) return null;
      let parsed: PyValue;
      try {
        parsed = loads(reviewRaw);
      } catch {
        return null;
      }
      if (!(parsed instanceof Map)) return null;
      const reviewObj = parsed;
      for (const key of reviewObj.keys()) {
        if (!ALLOWED_AUDITOR_REVIEW_KEYS.has(String(key))) return null;
      }
      if (reviewObj.has("downstream_notes") && typeof reviewObj.get("downstream_notes") !== "string") {
        return null;
      }
      const rawConclusion = reviewObj.get("conclusion");
      const conclusion = typeof rawConclusion === "string" ? rawConclusion.trim() : "";
      if (isDelivery) {
        if (conclusion !== "通过" && conclusion !== "返工") return null;
        letter.set("结论", conclusion);
      } else {
        if (conclusion !== "通过" && conclusion !== "返工" && conclusion !== "无") return null;
        letter.set("结论", conclusion);
      }
      letter.set("退回", nonEmptyText(reviewObj.get("return_to"), "无"));
      letter.set("阻塞项", nonEmptyText(reviewObj.get("blockers"), "无"));
      for (const arrayKey of AUDITOR_REVIEW_ARRAY_KEYS) {
        if (reviewObj.has(arrayKey)) {
          const rawArr = reviewObj.get(arrayKey);
          if (rawArr !== undefined) {
            if (!Array.isArray(rawArr)) return null;
            out.set(arrayKey, rawArr as PyValue);
          }
        }
      }
      if (downstreamNotes === "无") {
        downstreamNotes = nonEmptyText(reviewObj.get("downstream_notes"), "无");
        letter.set("下游须知", downstreamNotes);
      }
      out.set("review_schema_v2", true);
    }
  }
  return out;
}

function buildUsageFromTelemetry(brokerTel: BrokerWorkerTelemetry | null): {
  usage: PyDict | null;
  costUsd: number | null;
} {
  if (!brokerTel || brokerTel.usage.total_input === null || brokerTel.usage.total_input === undefined) {
    const costUsd =
      brokerTel?.usage.cost_microusd && /^-?[0-9]+$/u.test(brokerTel.usage.cost_microusd)
        ? Number(brokerTel.usage.cost_microusd) / 1_000_000
        : null;
    return { usage: null, costUsd };
  }
  const totalInput = BigInt(brokerTel.usage.total_input);
  const cacheReadVal = brokerTel.usage.cache_read !== null ? BigInt(brokerTel.usage.cache_read) : null;
  const cacheWriteVal = brokerTel.usage.cache_write !== null ? BigInt(brokerTel.usage.cache_write) : null;
  const outputVal = brokerTel.usage.output !== null ? BigInt(brokerTel.usage.output) : null;
  const usage = new Map<string, PyValue>([
    ["input", totalInput - (cacheReadVal ?? 0n) - (cacheWriteVal ?? 0n)],
    ["cacheRead", cacheReadVal],
    ["cacheWrite", cacheWriteVal],
    ["output", outputVal],
    ["totalTokens", outputVal !== null ? totalInput + outputVal : totalInput],
  ]);
  const costUsd =
    brokerTel.usage.cost_microusd && /^-?[0-9]+$/u.test(brokerTel.usage.cost_microusd)
      ? Number(brokerTel.usage.cost_microusd) / 1_000_000
      : null;
  return { usage, costUsd };
}

function parseBrokerTelemetry(stdoutText: string, stderrText: string): {
  usage: PyDict | null;
  costUsd: number | null;
  models: string[];
  retryAt: number | null;
} {
  let usage: PyDict | null = null;
  let costUsd: number | null = null;
  const models: string[] = [];
  let retryAt: number | null = null;
  for (const line of jsonlLines(`${stdoutText}${LF}${stderrText}`)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let obj: PyValue;
    try {
      obj = loads(trimmed);
    } catch (error) {
      if (error instanceof PyJsonError) continue;
      throw error;
    }
    if (!(obj instanceof Map)) continue;
    const actualModel = obj.get("actual_model") ?? obj.get("model");
    if (typeof actualModel === "string" && actualModel && !models.includes(actualModel)) models.push(actualModel);
    const u = obj.get("usage");
    if (u instanceof Map && pyGet(u, "total_input") !== null) {
      const totalInput = pyIntOf(pyGet(u, "total_input"));
      const optInt = (key: string): bigint | null => {
        const val = pyGet(u, key);
        return typeof val === "bigint" || typeof val === "number" ? pyIntOf(val) : null;
      };
      const cr = optInt("cache_read");
      const cw = optInt("cache_write");
      const outVal = optInt("output");
      usage = new Map<string, PyValue>([
        ["input", totalInput - (cr ?? 0n) - (cw ?? 0n)],
        ["cacheRead", cr],
        ["cacheWrite", cw],
        ["output", outVal],
        ["totalTokens", outVal !== null ? totalInput + outVal : totalInput],
      ]);
      const microUsd = pyGet(u, "cost_microusd");
      if (typeof microUsd === "bigint") costUsd = Number(microUsd) / 1_000_000;
      else if (typeof microUsd === "number") costUsd = microUsd / 1_000_000;
    }
    const rawCost = pyGet(obj, "cost_usd");
    if (typeof rawCost === "number") costUsd = rawCost;
    const rawRetry = pyGet(obj, "retry_at");
    if (typeof rawRetry === "string" && rawRetry) {
      const parsed = Date.parse(rawRetry);
      if (Number.isFinite(parsed)) retryAt = Math.floor(parsed / 1000) + THROTTLE_RESET_MARGIN;
    }
  }
  return { usage, costUsd, models, retryAt };
}

export class TurnRunner {
  readonly hub: Hub;
  readonly sources: TurnSources;
  turnLimit: number | null = null;

  constructor(hub: Hub, sources: TurnSources = REAL_SOURCES) {
    this.hub = hub;
    this.sources = sources;
  }

  async run(
    agent: string,
    sessionKey: string,
    workspace: string,
    rolePrompt: string,
    prompt: string,
    retryOf: string | null = null,
    fresh = false,
    inputs: string | null = null,
    sessionId: string | null = null,
  ): Promise<PyDict> {
    if (!Object.hasOwn(ROSTER, agent)) throw new PyCrash("KeyError", pyRepr(agent));
    const bindings = hubBindings(this.hub.repo);
    const [listed] = effectiveSpec(agent, this.sources.seconds(), this.hub.root, bindings);
    const spec = this.turnLimit === null ? listed : { ...listed, timeout: Math.min(listed.timeout ?? 1800, this.turnLimit) };
    const notes: string[] = [];
    const tools = [...(spec.tools ?? V2_TOOLS)];
    const turnId = `${this.sources.compact()}-${this.sources.random2()}`;
    const turnDir = join(this.hub.root, "turns", agent, turnId);
    if (existsSync(turnDir)) throw new PyCrash("FileExistsError", pyWinErrorMessage(183, turnDir));
    mkdirSync(turnDir, { recursive: true });
    writeFileSync(join(turnDir, "role.md"), rolePrompt);
    writeFileSync(join(turnDir, "prompt.md"), prompt);
    const where = purePathStr(workspace);
    const record = this.hub.agentRecord(agent);
    let session: PyDict | null = (pyGet(pyItem(record, "sessions"), sessionKey) as PyDict | null) ?? null;
    let generation = pyIntOf(pyGet(session ?? new Map(), "generation", 0n));
    if (sessionId !== null) {
      if (!pyEq(pyGet(session ?? new Map(), "id"), sessionId)) {
        session = new Map<string, PyValue>([["id", sessionId], ["cwd", where], ["turns", 1n], ["created_at", utcNow()], ["generation", generation]]);
      }
    } else if (pyTruthy(session) && (fresh || !pyEq(pyGet(session, "cwd"), where))) {
      [session, generation] = [null, generation + 1n];
    }
    const carried = ["throttles", "transients", "overloads"]
      .filter((key) => pyTruthy(pyGet(session ?? new Map(), key)))
      .map((key) => [key, pyGet(session as PyDict, key)] as const);
    session = null; // Quizs v2 runs a fresh session per turn
    void sessionCutShort;
    session = new Map<string, PyValue>([
      ["id", `${sessionKey}-${turnId}`],
      ["cwd", where],
      ["turns", 0n],
      ["created_at", utcNow()],
      ["generation", generation],
    ]);
    for (const [key, value] of carried) session.set(key, value as PyValue);

    const current = session;
    const id = pyStrValue(pyItem(current, "id"));
    let longPrompt = join(turnDir, "prompt.md");
    if (inputs !== null && pyLen(prompt) > MAX_INLINE_PROMPT) {
      longPrompt = purePathStr(inputs, `prompt-${turnId}.md`);
      writeFileSync(longPrompt, prompt);
    }
    if (inputs !== null && statOrNull(join(inputs, INPUTS_INDEX))?.isFile()) copyFileSync(join(inputs, INPUTS_INDEX), join(turnDir, "inputs.json"));
    void longPrompt;
    const started = utcNow();
    const env = workerEnv(this.config());
    let blocked: string | null = deliveryProblem(spec.role);

    const outPath = join(turnDir, "stream.jsonl");
    const errPath = join(turnDir, "stderr.log");
    for (const filePath of [outPath, errPath]) closeSync(openSync(filePath, "wx"));

    let result!: PyDict;
    let audit!: PyDict;
    let brokerAttemptId: string | null = null;
    let brokerDisposition: string | null = null;
    let behaviorError: string | null = null;

    const failBlocked = (reason: string): void => {
      result = new Map<string, PyValue>([["exit_code", null], ["timed_out", false], ["wall_seconds", 0]]);
      audit = new Map<string, PyValue>([
        ["violations", []], ["warnings", notes], ["tool_calls", new Map()], ["final_text", ""], ["effective_levels", []],
        ["stop_reason", null], ["usage", null], ["models", []], ["model_match", false], ["terminal", false], ["is_error", true],
        ["api_error", reason], ["delivered", null], ["thinking_chars", null], ["thinking_tokens", null],
      ]);
    };

    if (blocked !== null) {
      failBlocked(blocked);
    } else {
      const quizsCmd = resolveQuizsCommand();
      const isWin32 = process.platform === "win32";
      const native = quizsNativeExecutables(quizsCmd);
      if (isWin32 && native === null) {
        failBlocked("找不到 Quizs 原生组件（worktree-runner.exe、worktree-fs.exe）");
      } else if (isWin32 && native !== null && native.brokerPipeExe === null) {
        failBlocked("找不到 broker-pipe.exe，Broker IPC 无法启动");
      } else {
        const provider = spec.provider ?? "deepseek";
        const account = (spec as { readonly account?: string | undefined }).account ?? null;
        const isSub = isSubscriptionRouteProvider(provider, account);
        let turnPlanObj: Record<string, unknown> | null = null;
        let providerBundle: ReturnType<typeof buildQuizsProviderBundle> | null = null;

        if (isSub) {
          const subProvider: SubscriptionProviderId = resolveSubscriptionRouteProvider(provider);
          const route = SUBSCRIPTION_ROUTES[subProvider];
          const accountId = typeof account === "string" && account.trim().length > 0 ? account.trim() : `${subProvider}-default`;
          const turnPlanPath = join(turnDir, QUIZS_TURN_PLAN);
          const turnPlanMap = new Map<string, PyValue>([
            ["schema_version", "quizs.live-plan.v1"],
            ["plan_id", `sub.${subProvider}.${accountId}.${purePathName(turnDir)}`],
            ["purpose", "qualified"],
            ["endpoint", route.endpoint],
            ["model", spec.model ?? route.defaultModels[0]!],
            ["credential_ref", `quizs:account:${accountId}`],
            ["turn_timeout_ms", BigInt((spec.timeout ?? 1800) * 1000)],
            ["queue_timeout_ms", BigInt(DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS)],
          ]);
          writeJson(turnPlanPath, turnPlanMap);
          turnPlanObj = JSON.parse(readFileSync(turnPlanPath, "utf8")) as Record<string, unknown>;
          providerBundle = buildQuizsProviderBundle(this.hub.root, subProvider, null, turnPlanObj, {
            account: accountId,
            model: spec.model ?? null,
          });
        } else {
          const [live, liveErr] = quizsLiveFiles(this.hub.root, provider);
          if (live === null) {
            failBlocked(liveErr ?? `找不到 ${provider} 的 live 文件`);
          } else {
            const [plan, planErr] = quizsLivePlan(live.get("--live-plan") as string);
            if (plan === null) throw new HubError(planErr ?? "", EXIT_BLOCKED);
            const turnPlanPath = join(turnDir, QUIZS_TURN_PLAN);
            writeJson(turnPlanPath, new Map([...plan, ["plan_id", `${pyGet(plan, "plan_id") as string}.${purePathName(turnDir)}`]]));
            turnPlanObj = JSON.parse(readFileSync(turnPlanPath, "utf8")) as Record<string, unknown>;
            providerBundle = buildQuizsProviderBundle(this.hub.root, provider, live, turnPlanObj);
          }
        }

        if (providerBundle !== null) {
          const startMs = Date.now();
          const draftDir = join(turnDir, "draft");
          const inputsDir = inputs ?? join(turnDir, "empty-inputs");
          const buildDir = join(turnDir, "build");
          const tmpDir = join(turnDir, "tmp");
          mkdirSync(draftDir, { recursive: true });
          mkdirSync(inputsDir, { recursive: true });
          mkdirSync(buildDir, { recursive: true });
          mkdirSync(tmpDir, { recursive: true });

          const [mainTask, turnStageSuffix] = stageOf(sessionKey);
          const contractScope = loadActiveContractScope(this.hub, mainTask, where, inputs);
          const mapped = roleMapping(agent, spec, sessionKey, contractScope);
          const allowKernelSelfModify =
            turnStageSuffix === "5-exec"
            && contractScope.allowKernelSelfModify
            && effectiveAllowKernelConfig(new Repo(this.hub.repo));
          let runnerProfiles: Record<string, V2RunnerProfileSpec> | undefined;
          if (mapped.v2Role === "gate-pre" || mapped.v2Role === "gate-post") {
            const [gateCacheRoot, cacheErr] = await quizsCacheRoot(this.hub.root, "gate");
            if (cacheErr) notes.push(cacheErr);
            const prepWarn = await quizsGatePrepare(where);
            if (prepWarn) notes.push(prepWarn);
            runnerProfiles = await buildQuizsRunnerProfiles(where, gateCacheRoot, Object.fromEntries(env), "gate");
          }

          const registeredProfiles = runnerProfiles
            ? Object.entries(runnerProfiles)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([id, p]) => `${id}(${p.allow_script ? "argv|script" : "argv"})`)
                .join(", ")
            : "";
          const v2BashHint = runnerProfiles
            ? `[v2 bash_exec 提示] 调用 bash_exec 时 cwd 必须设为 build/ 或 tmp/（不得用 src/）；runner_profile 只能选已注册项：${registeredProfiles}；argv 形式的 profile（如 bun / pytest / git-ro / node）在 argv[0] 直接写子命令或参数（例如 bun 用 ["test", ...]，git-ro 用 ["status"]），切勿在 argv[0] 重复写可执行文件名（如 ["bun", "test"] 会被拒）。${LF}${LF}`
            : "";
          const fullPrompt = `${v2BashHint}${rolePrompt}${LF}${LF}${prompt}`;
          const kernel = await BrokerKernel.open({
            repoRoot: this.hub.repo,
            quizsCommand: quizsCmd,
            ...(isWin32 && native !== null
              ? {
                  worktreeRunnerExe: native.worktreeRunnerExe,
                  worktreeFsExe: native.worktreeFsExe,
                  ...(native.brokerPipeExe !== null ? { brokerPipeExe: native.brokerPipeExe } : {}),
                }
              : {}),
            hubSchemasDir: SCHEMA_DIR,
            importLegacy: false,
            rebuildLegacyMailboxProjections: false,
          });
          let outcome: Awaited<ReturnType<BrokerKernel["launchWorker"]>> | null = null;
          let launchErr: string | null = null;
          let deliveredPayload: PyValue = null;
          const toolCalls: PyDict = new Map();
          const violations: string[] = [];
          let stdoutText = "";
          let stderrText = "";
          const reclaimedBefore = reclaimDeadPermitsForStateDir(providerBundle.provider_state_dir);
          if (reclaimedBefore > 0) {
            notes.push(`已自动回收 ${reclaimedBefore} 条已退出进程遗留的 unknown_remote 许可`);
          }
          try {
            kernel.ensureTask({ taskId: sessionKey, phase: mapped.phase });
            kernel.reopenTaskIfWaitingOrBlocked(sessionKey, "hub-turn-runner");
            const depsDir = existsSync(join(where, "node_modules"))
              ? join(where, "node_modules")
              : existsSync(join(where, "ts", "node_modules"))
                ? join(where, "ts", "node_modules")
                : undefined;
            const readRoots = depsDir !== undefined
              ? (["src", "inputs", "deps", "build", "tmp", "draft"] as const)
              : (["src", "inputs", "build", "tmp", "draft"] as const);
            outcome = await kernel.launchWorker({
              taskId: sessionKey,
              workerName: mapped.workerName,
              role: mapped.v2Role,
              attemptPurpose: mapped.attemptPurpose,
              phase: mapped.phase,
              sessionId: id,
              promptText: fullPrompt,
              roleTools: tools as V2ToolName[],
              readRoots,
              writeRules: mapped.writeRules,
              denyRules: mapped.denyRules,
              writeDenyRules: mapped.writeDenyRules,
              backendProfile: "TOOLS_ONLY",
              providerRef: provider,
              modelId: spec.model ?? "",
              requestedThinkingLevel: mapThinkingLevel(spec.thinking),
              degradationPolicy: "reject",
              limits: { timeout_ms: (spec.timeout ?? 1800) * 1000, command_timeout_ms: 120_000, max_denials: 12 },
              ...(runnerProfiles ? { runnerProfiles } : {}),
              providerBundle,
              roots: { src: where, inputs: inputsDir, draft: draftDir, build: buildDir, tmp: tmpDir, ...(depsDir !== undefined ? { deps: depsDir } : {}) },
              protectKernelTs: !allowKernelSelfModify,
              requireRoleSchemaValidation: true,
            });
            brokerAttemptId = outcome.attemptId;
            brokerDisposition = outcome.logicalDisposition;
            const logDir = join(kernel.stateDir, "logs", outcome.attemptId);
            const brokerStderr = join(logDir, "stderr.log");
            const brokerStdout = join(logDir, "stdout.log");
            if (existsSync(brokerStderr)) {
              copyFileSync(brokerStderr, errPath);
              stderrText = readFileSync(brokerStderr, "utf8");
            }
            if (existsSync(brokerStdout)) {
              copyFileSync(brokerStdout, outPath);
              stdoutText = readFileSync(brokerStdout, "utf8");
            }
            const toolRows = kernel.controlDb.listAttemptToolCalls(outcome.attemptId);
            for (const row of toolRows) {
              const prev = (toolCalls.get(row.tool_name) as bigint | undefined) ?? 0n;
              toolCalls.set(row.tool_name, prev + 1n);
            }
            if (outcome.finalized) {
              const outboxRow = kernel.controlDb.getTerminalOutboxMessage(outcome.attemptId);
              if (mapped.v2Role === "gate-pre") {
                const promo = maybePromoteGatePreTmpPatchForTurn(tmpDir, where, draftDir, outboxRow, toolRows);
                if (promo.promoted) {
                  notes.push(`已将 tmp/${POSITIVE_PATCH_FILE}（${promo.bytes} 字节）免转录同步到工作目录根 ${POSITIVE_PATCH_FILE}`);
                }
              }
              deliveredPayload = readDraftDeliverable(mapped.v2Role, draftDir, outboxRow?.body_json ?? null, where);
              if (mapped.v2Role === "auditor" && deliveredPayload === null) {
                let isDeliveryMail = true;
                if (outboxRow?.body_json) {
                  try {
                    const m = JSON.parse(outboxRow.body_json) as Record<string, unknown>;
                    const k = String(m["kind"] ?? "DELIVERY");
                    isDeliveryMail = k === "DELIVERY" || k === "REWORK_DONE";
                  } catch {
                    isDeliveryMail = true;
                  }
                }
                if (isDeliveryMail) {
                  violations.push("审核端缺少有效的 draft/review.json 或 conclusion（必须为“通过”或“返工”）");
                }
              }
            }
          } catch (error) {
            launchErr = redactSecrets((error as Error).message);
          } finally {
            await kernel.close();
            reclaimDeadPermitsForStateDir(providerBundle.provider_state_dir);
            removeDirJunctionSafe(tmpDir);
            reclaimExpiredTurnTmpDirs(join(this.hub.root, "turns", agent), turnId);
          }
          const wall = Number(((Date.now() - startMs) / 1000).toFixed(3));
          const rawCode = outcome?.rawExitCode ?? (launchErr ? null : 1);
          const brokerTel = outcome?.telemetry ?? null;
          const failureClass = launchErr === null && outcome && !outcome.finalized
            ? classifyWorkerOutcomeFailure(outcome.normalizedCode, brokerTel, stdoutText, stderrText)
            : null;
          const timedOut = failureClass !== null ? failureClass.timedOut : false;
          const logScan = parseBrokerTelemetry(stdoutText, stderrText);
          const { usage: telUsage, costUsd: telCostUsd } = buildUsageFromTelemetry(brokerTel);
          const models = brokerTel
            ? (brokerTel.response_models.length > 0 ? brokerTel.response_models : brokerTel.actual_models.map((m) => m.model))
            : logScan.models;
          const modelMatch =
            brokerTel !== null &&
            brokerTel.model_verification_status === "verified" &&
            brokerTel.model_match === true &&
            brokerTel.actual_models.length > 0 &&
            brokerTel.actual_models.every((m) => m.provider === provider && m.model === (spec.model ?? ""));
          const effectiveLevels: string[] = brokerTel?.thinking.effective ? [brokerTel.thinking.effective] : [];
          const usage = brokerTel ? telUsage : logScan.usage;
          const costUsd = brokerTel ? (telCostUsd ?? logScan.costUsd) : logScan.costUsd;

          if (outcome?.finalized && !modelMatch) {
            if (brokerTel === null) {
              violations.push("缺少 worker 遥测（无法核验实际模型）");
            } else {
              const seen = brokerTel.actual_models.map((m) => `${m.provider}/${m.model}`).join("、") || "无";
              violations.push(
                `实际模型未通过核验（status=${brokerTel.model_verification_status}，要求=${provider}/${spec.model ?? ""}，实际=${seen}）`,
              );
            }
          }

          let apiErr: string | null = launchErr;
          if (failureClass !== null) {
            apiErr = failureClass.apiErr;
            behaviorError = failureClass.behaviorError;
          }
          const isTerminalOk = (outcome?.finalized ?? false) && violations.length === 0;
          result = new Map<string, PyValue>([
            ["exit_code", rawCode !== null ? BigInt(rawCode) : null],
            ["timed_out", timedOut],
            ["wall_seconds", wall],
          ]);
          audit = new Map<string, PyValue>([
            ["violations", violations],
            ["warnings", notes],
            ["tool_calls", toolCalls],
            ["final_text", ""],
            ["effective_levels", effectiveLevels],
            ["stop_reason", brokerTel?.stop_reason ?? (isTerminalOk ? "stop" : "error")],
            ["usage", usage],
            ["cost_usd", costUsd],
            ["models", models],
            ["model_match", modelMatch],
            ["terminal", isTerminalOk],
            ["is_error", !isTerminalOk],
            ["api_error", apiErr],
            ["delivered", violations.length === 0 ? deliveredPayload : null],
            ["thinking_chars", null],
            ["thinking_tokens", null],
            ...(logScan.retryAt !== null ? [["rate_limited_until", BigInt(logScan.retryAt)] as [string, PyValue]] : []),
          ]);
        }
      }
    }

    audit.set("effort_requested", spec.thinking ?? null);
    const levels = pyGet(audit, "effective_levels");
    audit.set("effort_effective", (Array.isArray(levels) ? levels : []).map((level) => level as string).join(",") || null);

    let output: PyValue = null;
    let outputError: string | null = null;
    const apiError = pyGet(audit, "api_error");
    const error = pyTruthy(apiError) ? pyStrValue(apiError) : "";
    const quizsOverloaded = pyGet(audit, "rate_limited_until") === null && error.includes(QUIZS_OVERLOADED);
    const quizsTransient = pyGet(audit, "rate_limited_until") === null && (
      error.includes(QUIZS_UPSTREAM_CONNECTION)
      || (error.includes(QUIZS_UPSTREAM) && !quizsOverloaded)
      || error === QUIZS_PERMIT_HELD
    );
    const throttled = error && (pyGet(audit, "rate_limited_until") !== null || THROTTLE.search(error) !== null);
    if (throttled) {
      const until = pyGet(audit, "rate_limited_until") !== null ? pyIntOf(pyItem(audit, "rate_limited_until"))
        : (throttleReset(error, this.sources.seconds()) ?? null);
      holdInterfaceError(current, audit, "throttles", true, THROTTLE_MAX_HOLDS, "模型接口限流", "限流", this.sources.seconds);
      if (until !== null && pyGet(audit, "rate_limited_until") !== null) audit.set("rate_limited_until", BigInt(until));
      current.delete("transients");
      current.delete("overloads");
    } else if (quizsTransient || (error && TRANSIENT.search(error) !== null)) {
      current.delete("throttles");
      current.delete("overloads");
      holdInterfaceError(current, audit, "transients", true, TRANSIENT_MAX_HOLDS, TRANSIENT_HOLD_REASON, "临时报错", this.sources.seconds);
    } else if (quizsOverloaded || (error && OVERLOAD.search(error) !== null)) {
      current.delete("throttles");
      current.delete("transients");
      holdInterfaceError(current, audit, "overloads", true, OVERLOAD_MAX_HOLDS, OVERLOAD_HOLD_REASON, "过载", this.sources.seconds);
    } else if (!pyTruthy(pyGet(audit, "api_error"))) {
      for (const key of ["throttles", "transients", "overloads"]) current.delete(key);
    }

    const stop = error
      ? quizsBudgetStop(turnDir, error, pyGet(result, "wall_seconds"), pyGet(audit, "usage"), pyItem(audit, "tool_calls") as PyDict, spec.timeout ?? 1800)
      : null;

    if (behaviorError !== null) {
      output = null;
      outputError = behaviorError;
    } else if (!pyTruthy(pyGet(audit, "violations")) && !pyTruthy(pyGet(audit, "api_error"))) {
      [output, outputError] = deliveredOutput(spec.role, pyGet(audit, "delivered"), spec.adapter, audit);
    }

    const [turnCost, sessionCost] = turnCostUsd(spec.adapter, current, pyGet(audit, "cost_usd"));
    if (turnCost !== null) {
      current.set("cost_usd_total", sessionCost ?? (pyIntOf(pyGet(current, "cost_usd_total", 0)) ? Number(pyGet(current, "cost_usd_total", 0)) : 0) + turnCost);
    }
    current.set("turns", pyIntOf(pyGet(current, "turns", 0n)) + 1n);
    current.set("last_turn", turnId);
    if (!pyTruthy(pyGet(audit, "api_error"))) await this.hub.saveAgentSession(agent, sessionKey, current);

    const refused = pyTruthy(pyGet(audit, "deliver_refusals")) ? (pyItem(audit, "deliver_refusals") as PyValue[]) : [];
    const summary = new Map<string, PyValue>([
      ["turn_id", turnId], ["agent", agent], ["session_key", sessionKey], ["session_id", id], ["generation", generation],
      ["retry_of", retryOf], ["workspace", where], ["started_at", started], ["ended_at", utcNow()],
      ["wall_seconds", pyGet(result, "wall_seconds")], ["exit_code", pyGet(result, "exit_code")], ["timed_out", pyTruthy(pyGet(result, "timed_out"))],
      ["adapter", spec.adapter], ["provider", spec.provider ?? null], ["model_requested", spec.model ?? null],
      ["models", pyGet(audit, "models") ?? []], ["model_match", pyGet(audit, "model_match") ?? false],
      ["binding_profile", spec.binding_profile ?? null], ["effort_requested", pyItem(audit, "effort_requested")],
      ["effort_mapped", mapThinkingLevel(spec.thinking)], ["effort_effective", pyItem(audit, "effort_effective")],
      ["tool_calls", pyItem(audit, "tool_calls")], ["violations", pyItem(audit, "violations")], ["cost_usd", turnCost],
      ["session_cost_usd", sessionCost], ["usage", pyGet(audit, "usage")], ["terminal", pyGet(audit, "terminal")], ["output_error", outputError],
      ["api_error", pyGet(audit, "api_error")], ["warnings", pyTruthy(pyGet(audit, "warnings")) ? pyItem(audit, "warnings") : []],
      ["role_prompt_sha256", createHash("sha256").update(rolePrompt, "utf8").digest("hex")], ["hub_sha256", HUB_SHA256], ["hub_impl", hubImpl()],
      ["delivery", "broker_draft"],
      ["delivery_sha256", new Map([[`${spec.role}.json`, DELIVERY_SHA256.get(`${spec.role}.json`) ?? null]])],
      ["deliver_refusals", BigInt(pyLenValue(refused))], ["deliver_refusal_chars", refused.reduce<bigint>((sum, chars) => sum + pyIntOf(chars), 0n)],
      ["thinking_chars", pyGet(audit, "thinking_chars")], ["thinking_tokens", pyGet(audit, "thinking_tokens")],
    ]);
    if (brokerAttemptId !== null) summary.set("broker_attempt_id", brokerAttemptId);
    if (brokerDisposition !== null) summary.set("logical_disposition", brokerDisposition);
    writeJson(join(turnDir, "result.json"), summary, true);
    await this.hub.appendEvent("turn.finished", [
      ["turn_id", turnId], ["agent", agent], ["session_key", sessionKey],
      ["exit_code", pyItem(summary, "exit_code")], ["timed_out", pyItem(summary, "timed_out")], ["violations", BigInt(pyLenValue(pyItem(audit, "violations")))],
      ["output_ok", output !== null], ["effort_requested", pyItem(summary, "effort_requested")], ["effort_effective", pyItem(summary, "effort_effective")],
      ["cost_usd", turnCost], ["wall_seconds", pyItem(summary, "wall_seconds")], ["hub_impl", hubImpl()],
    ]);
    summary.set("output", output);
    summary.set("turn_dir", turnDir);
    summary.set("rate_limited_until", pyGet(audit, "rate_limited_until"));
    if (pyTruthy(pyGet(audit, "hold_reason"))) summary.set("hold_reason", pyItem(audit, "hold_reason"));
    if (stop !== null) summary.set("budget_stop", stop);
    return summary;
  }

  private config(): PyDict {
    try {
      return configWithBytes(new Repo(this.hub.repo))[0];
    } catch (error) {
      if (error instanceof DispatchError) return new Map();
      throw error;
    }
  }
}

function statOrNull(path: string): ReturnType<typeof statSync> | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}
