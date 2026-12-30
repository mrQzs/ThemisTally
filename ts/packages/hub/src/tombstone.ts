// T106 P2：墓志铭（tombstone）——历史 attempt 快照、归一化补丁哈希、收敛/回归/零进展分析、
// draft/tombstone.json 校验（含历史失败原文反查与干净基线锚点定位）。
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pyGet, pyItem, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { type PyDict, type PyValue } from "@themis/base/pyjson";
import { purePathName, purePathParent, purePathStr } from "@themis/base/pypath";
import { globPaths } from "@themis/dispatcher/instruction";
import { getState } from "@themis/dispatcher/status";
import { locateNormalizedSubstring, assertNoCodeLeak, readGitBlobText } from "./normative.ts";
import { ATTEMPT_IN_FLIGHT, attemptsOf, latestChecks } from "./exec.ts";
import { auditDodEvidenceMap } from "./dod-evidence.ts";
import { returnStages } from "./taskstate.ts";
import type { Hub } from "./mailbox.ts";

/** attempt 最近一次 check 的快照。 */
export interface AttemptCheckSnapshot {
  readonly passedIds: Set<string>;
  readonly failedIds: Set<string>;
  readonly failedChecks: ReadonlyArray<{ id: string; argv: string[]; logPath: string; logText: string }>;
  readonly scopeViolationCount: number;
}

/** 执行端收敛分析结果。 */
export interface ExecConvergence {
  readonly failedCheckAttempts: number;
  readonly identicalToPrevious: boolean;
  readonly hasRegression: boolean;
  readonly regressedCheckIds: string[];
  readonly strictlyDecreasingFailures: boolean;
  readonly lastFailureOrigin: "check" | "audit_post" | "none";
}

/** 归一化补丁 SHA-256：剥 diff --git 与 index 头，CRLF 规整为 LF，空补丁返回 "EMPTY"。 */
export function normalizedPatchSha256(patchText: string): string {
  const normalized = patchText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n").filter((line) => {
    if (line.startsWith("diff --git ")) return false;
    if (/^index [0-9a-f]+\.\.[0-9a-f]+/i.test(line)) return false;
    return true;
  });
  // 去掉尾部空行，确保不加尾随换行
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  const content = lines.join("\n");
  if (!content.trim()) return "EMPTY";
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** 查找 attempt 最近一次 checks.json 的路径。 */
function latestChecksFileOf(runDir: string): string | null {
  const files = globPaths(purePathStr(runDir, "checks"), ["*", "checks.json"]).map((p) => purePathStr(p)).sort();
  return files.at(-1) ?? null;
}

/** 按 exec.ts 既有规则解析检查项日志路径（优先 checksRoot/logName，兼容 runDir/logName 与无 log 字段时的最新检查目录 item.log）。 */
function resolveCheckLogPath(runDir: string, latestChecksFile: string | null, logName: string): string {
  if (latestChecksFile !== null) {
    const checkDir = purePathParent(latestChecksFile);
    const checksRoot = purePathParent(checkDir);
    if (logName) {
      const fromChecksRoot = purePathStr(checksRoot, logName);
      if (existsSync(fromChecksRoot)) return fromChecksRoot;
      const fromRunDir = join(runDir, logName);
      if (existsSync(fromRunDir)) return fromRunDir;
      return fromChecksRoot;
    }
    return join(checkDir, "item.log");
  }
  return logName ? join(runDir, logName) : join(runDir, "checks", "01", "item.log");
}

/** 读取 attempt 最近一次 check 的快照。 */
export function attemptCheckSnapshot(runDir: string): AttemptCheckSnapshot {
  const results = latestChecks(runDir);
  const latestFile = latestChecksFileOf(runDir);
  const passedIds = new Set<string>();
  const failedIds = new Set<string>();
  const failedChecks: Array<{ id: string; argv: string[]; logPath: string; logText: string }> = [];

  if (Array.isArray(results)) {
    for (const item of results) {
      if (!(item instanceof Map)) continue;
      const id = String(pyGet(item, "id", ""));
      const status = pyGet(item, "status", "");
      if (status === "passed") {
        passedIds.add(id);
      } else {
        failedIds.add(id);
        const argv = pyGet(item, "argv", []);
        const argvArr = Array.isArray(argv) ? argv.map((v) => String(v)) : [];
        const logName = pyStrValue(pyGet(item, "log", ""));
        const logPath = resolveCheckLogPath(runDir, latestFile, logName);
        let logText = "";
        if (existsSync(logPath)) {
          try { logText = readFileSync(logPath, "utf8"); } catch { /* ignore */ }
        }
        failedChecks.push({ id, argv: argvArr, logPath, logText });
      }
    }
  }

  let scopeViolationCount = 0;
  const scopePath = join(runDir, "scope.json");
  if (existsSync(scopePath)) {
    try {
      const scopeData = JSON.parse(readFileSync(scopePath, "utf8")) as Record<string, unknown>;
      const violations = scopeData["violations"];
      if (Array.isArray(violations)) scopeViolationCount = violations.length;
    } catch { /* ignore */ }
  }

  return { passedIds, failedIds, failedChecks, scopeViolationCount };
}

/** 获取 written_version。 */
function writtenVersionOf(ts: PyDict): bigint {
  const contract = pyGet(ts, "contract");
  if (contract instanceof Map) {
    const wv = pyGet(contract, "written_version");
    if (typeof wv === "bigint") return wv;
    const v = pyGet(contract, "version");
    if (typeof v === "bigint") return v;
  }
  return 1n;
}

/** 解析 attempt-NNN 的序号，用于比较断链重置前后。 */
function attemptOrdinal(name: string): number | null {
  const m = /^attempt-([0-9]+)$/u.exec(name);
  return m?.[1] ? Number(m[1]) : null;
}

function asVersionBigInt(v: PyValue): bigint | null {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  return null;
}

/** 读取最近一次 ORACLE_RESET_WITH_TOMBSTONE 记录的收敛窗口边界。 */
function tombstoneResetBoundary(ts: PyDict): { readonly minVersion: bigint; readonly afterAttempt: string | null } {
  let minVersion = writtenVersionOf(ts);
  let afterAttempt: string | null = null;
  const reset = pyGet(ts, "tombstone_reset");
  if (reset instanceof Map) {
    const v = asVersionBigInt(pyGet(reset, "version"));
    if (v !== null && v > minVersion) minVersion = v;
    const after = pyGet(reset, "after_attempt");
    if (typeof after === "string" && after.length > 0) afterAttempt = after;
  }
  const topVer = asVersionBigInt(pyGet(ts, "tombstone_reset_version"));
  if (topVer !== null && topVer > minVersion) minVersion = topVer;
  const contract = pyGet(ts, "contract");
  if (contract instanceof Map) {
    const contractVer = asVersionBigInt(pyGet(contract, "tombstone_reset_version"));
    if (contractVer !== null && contractVer > minVersion) minVersion = contractVer;
  }
  return { minVersion, afterAttempt };
}

function isBeforeOrAtResetAttempt(attemptName: string, afterAttempt: string | null): boolean {
  if (afterAttempt === null) return false;
  const curOrd = attemptOrdinal(attemptName);
  const afterOrd = attemptOrdinal(afterAttempt);
  if (curOrd !== null && afterOrd !== null) return curOrd <= afterOrd;
  return attemptName <= afterAttempt;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
}

/** 执行端收敛分析。 */
export function analyzeExecConvergence(hub: Pick<Hub, "repo">, ts: PyDict): ExecConvergence {
  const zero: ExecConvergence = {
    failedCheckAttempts: 0,
    identicalToPrevious: false,
    hasRegression: false,
    regressedCheckIds: [],
    strictlyDecreasingFailures: false,
    lastFailureOrigin: "none",
  };

  const contractTask = pyStrValue(pyGet(ts, "contract_task", ""));
  if (!contractTask) return zero;

  const runsDir = join(hub.repo, ".agent", "runs", contractTask);
  if (!existsSync(runsDir)) return zero;

  const attempts = attemptsOf(runsDir);
  if (!attempts.length) return zero;

  const { minVersion, afterAttempt } = tombstoneResetBoundary(ts);

  interface Snapshot {
    readonly passedIds: Set<string>;
    readonly failedIds: Set<string>;
    readonly scopeViolationCount: number;
    readonly patchSha: string;
  }

  const snapshots: Snapshot[] = [];
  for (const attemptDir of attempts) {
    if (isBeforeOrAtResetAttempt(purePathName(attemptDir), afterAttempt)) continue;
    if (existsSync(join(attemptDir, "state.json"))) {
      try {
        const st = getState(attemptDir);
        if (ATTEMPT_IN_FLIGHT.includes(st) || st === "ABANDONED") continue;
      } catch { /* ignore */ }
    }
    const metaPath = join(attemptDir, "meta.json");
    let planVersion = 0n;
    if (existsSync(metaPath)) {
      try {
        const meta = JSON.parse(readFileSync(metaPath, "utf8")) as Record<string, unknown>;
        const pv = meta["plan_version"];
        if (typeof pv === "number") planVersion = BigInt(pv);
      } catch { /* ignore */ }
    }
    if (planVersion < minVersion) continue;

    const checks = latestChecks(attemptDir);
    if (!Array.isArray(checks)) continue;

    const snap = attemptCheckSnapshot(attemptDir);
    // 跳过空检查且无范围违规的 attempt（in-flight 或未运行检查）
    if (checks.length === 0 && snap.scopeViolationCount === 0) continue;
    const patchPath = join(attemptDir, "candidate.patch");
    let patchText = "";
    if (existsSync(patchPath)) {
      try { patchText = readFileSync(patchPath, "utf8"); } catch { /* ignore */ }
    }
    snapshots.push({
      passedIds: snap.passedIds,
      failedIds: snap.failedIds,
      scopeViolationCount: snap.scopeViolationCount,
      patchSha: normalizedPatchSha256(patchText),
    });
  }

  if (!snapshots.length) return zero;

  const failedSnapshots = snapshots.filter(
    (s) => s.failedIds.size > 0 || s.scopeViolationCount > 0,
  );
  const failedCheckAttempts = failedSnapshots.length;

  let identicalToPrevious = false;
  if (failedSnapshots.length >= 2) {
    const last = failedSnapshots[failedSnapshots.length - 1]!;
    const prev = failedSnapshots[failedSnapshots.length - 2]!;
    identicalToPrevious = last.patchSha === prev.patchSha
      && setsEqual(last.failedIds, prev.failedIds)
      && (last.scopeViolationCount > 0) === (prev.scopeViolationCount > 0);
  }

  let hasRegression = false;
  let regressedCheckIds: string[] = [];
  if (snapshots.length >= 2) {
    const cur = snapshots[snapshots.length - 1]!;
    const prev = snapshots[snapshots.length - 2]!;
    regressedCheckIds = [...cur.failedIds].filter((id) => prev.passedIds.has(id)).sort();
    hasRegression = regressedCheckIds.length > 0;
  }

  let strictlyDecreasingFailures = false;
  if (snapshots.length >= 2 && !hasRegression) {
    const cur = snapshots[snapshots.length - 1]!;
    const prev = snapshots[snapshots.length - 2]!;
    const curWeight = cur.failedIds.size + (cur.scopeViolationCount > 0 ? 1 : 0);
    const prevWeight = prev.failedIds.size + (prev.scopeViolationCount > 0 ? 1 : 0);
    strictlyDecreasingFailures = curWeight < prevWeight;
  }

  let lastFailureOrigin: "check" | "audit_post" | "none" = "none";
  const lastSnap = snapshots[snapshots.length - 1]!;
  if (lastSnap.failedIds.size > 0 || lastSnap.scopeViolationCount > 0) {
    lastFailureOrigin = "check";
  } else {
    const auditPost = pyGet(ts, "audit_post");
    if (auditPost instanceof Map && pyGet(auditPost, "verdict") === "返工") {
      const rawTarget = pyGet(auditPost, "target");
      const targets = returnStages(rawTarget);
      const directTargets = Array.isArray(rawTarget) ? rawTarget.map(pyStrValue) : [];
      if (targets.includes("5-exec") || directTargets.includes("5-exec") || rawTarget === "5-exec") {
        lastFailureOrigin = "audit_post";
      }
    }
  }

  return { failedCheckAttempts, identicalToPrevious, hasRegression, regressedCheckIds, strictlyDecreasingFailures, lastFailureOrigin };
}

/** 未完成 DoD 审计映射的单行安全摘要（无换行、无控制字符、无代码块围栏泄漏）。 */
export function formatUnfinishedDodMapLines(unfinishedDodMap: PyDict): string[] {
  if (!(unfinishedDodMap instanceof Map) || unfinishedDodMap.size === 0) return [];
  const fold = (value: unknown): string => typeof value === "string"
    ? value.replace(/\r\n/gu, " ").replace(/[\x00-\x1f\x7f\x85\u2028\u2029]/gu, " ").replace(/`{3,}/gu, "''").replace(/ {2,}/gu, " ").trim()
    : "";
  const strings = (value: PyValue | undefined): string[] => Array.isArray(value)
    ? value.map(fold).filter((item) => item.length > 0)
    : [];
  const lines: string[] = [];
  for (const [rawId, rawInfo] of unfinishedDodMap) {
    const dodId = fold(String(rawId)) || "UNKNOWN";
    const info = rawInfo instanceof Map ? rawInfo : null;
    const status = (info === null ? "" : fold(pyGet(info, "status"))) || "not_done";
    const impl = (info === null ? "" : fold(pyGet(info, "impl_location"))) || "未填";
    const test = (info === null ? "" : fold(pyGet(info, "test_name"))) || "未填";
    const failed = strings(info === null ? undefined : pyGet(info, "failed_checks")).join(", ") || "无";
    const detailParts: string[] = [];
    const local = info === null ? "" : fold(pyGet(info, "local_result"));
    if (local) detailParts.push(local);
    const warnings = strings(info === null ? undefined : pyGet(info, "warnings"));
    if (warnings.length > 0) detailParts.push(`告警：${warnings.join("；")}`);
    const detail = detailParts.join("；") || "无";
    lines.push(`- ${dodId} [${status}] impl=${impl} | test=${test} | 失败/缺失检查=${failed} | 详情=${detail}`);
  }
  return lines;
}

/** 校验 draft/tombstone.json：[规范化记录|null, 原因|null]。 */
export function validateTombstone(
  hub: Pick<Hub, "repo">,
  ts: PyDict,
  suffix: string,
  raw: PyValue,
): [PyDict | null, string | null] {
  if (!(raw instanceof Map)) return [null, "tombstone 不是对象"];

  const topAllowed = new Set([
    "schema_version",
    "task_id",
    "strategy",
    "keep_chain_reason",
    "falsified_approaches",
    "overlooked_repo_anchors",
  ]);
  for (const k of raw.keys()) {
    if (typeof k !== "string" || !topAllowed.has(k)) {
      return [null, `tombstone 含多余字段 ${String(k)}`];
    }
  }

  const schemaVersion = raw.get("schema_version");
  if (schemaVersion !== "themis.tombstone.v1") return [null, `schema_version 必须是 themis.tombstone.v1（实际 ${String(schemaVersion)}）`];

  const taskId = raw.get("task_id");
  if (typeof taskId !== "string" || taskId.length === 0 || [...taskId].length > 128) {
    return [null, "task_id 必须是非空字符串且 ≤128 码点"];
  }
  const expectedTask = pyStrValue(pyItem(ts, "task"));
  if (taskId !== expectedTask) {
    return [null, `task_id 必须等于主任务号 ${expectedTask}（实际 ${taskId}）`];
  }

  const strategy = raw.get("strategy");
  if (strategy !== "ORACLE_RESET_WITH_TOMBSTONE" && strategy !== "KEEP_REWORK_CHAIN") {
    return [null, `strategy 必须是 ORACLE_RESET_WITH_TOMBSTONE 或 KEEP_REWORK_CHAIN（实际 ${String(strategy)}）`];
  }

  const keepChainReason = raw.get("keep_chain_reason");
  if (keepChainReason !== undefined && keepChainReason !== null) {
    if (typeof keepChainReason !== "string" || keepChainReason.length === 0 || [...keepChainReason].length > 400) {
      return [null, "keep_chain_reason 必须是非空字符串且 ≤400 码点"];
    }
  }
  if (strategy === "KEEP_REWORK_CHAIN" && (keepChainReason === undefined || keepChainReason === null)) {
    return [null, "KEEP_REWORK_CHAIN 策略必须提供 keep_chain_reason"];
  }

  const falsified = raw.get("falsified_approaches");
  if (!Array.isArray(falsified) || falsified.length < 1 || falsified.length > 4) {
    return [null, `falsified_approaches 必须是长度 1..4 的数组（实际 ${Array.isArray(falsified) ? falsified.length : typeof falsified}）`];
  }

  const anchors = raw.get("overlooked_repo_anchors");
  if (!Array.isArray(anchors) || anchors.length > 4) {
    return [null, `overlooked_repo_anchors 必须是长度 0..4 的数组（实际 ${Array.isArray(anchors) ? anchors.length : typeof anchors}）`];
  }

  const falsifiedRequired = new Set(["attempt", "what_was_tried", "failed_check_id", "evidence_quote"]);
  for (let i = 0; i < falsified.length; i++) {
    const item = falsified[i];
    if (!(item instanceof Map)) return [null, `falsified_approaches[${i}] 不是对象`];
    const keys = new Set<string>();
    for (const k of item.keys()) { if (typeof k === "string") keys.add(k); }
    for (const req of falsifiedRequired) {
      if (!keys.has(req)) return [null, `falsified_approaches[${i}] 缺少字段 ${req}`];
    }
    for (const key of keys) {
      if (!falsifiedRequired.has(key)) return [null, `falsified_approaches[${i}] 含多余字段 ${key}`];
    }
    for (const field of falsifiedRequired) {
      const val = item.get(field);
      if (typeof val !== "string" || val.length === 0) return [null, `falsified_approaches[${i}].${field} 必须是非空字符串`];
    }
    const whatWasTried = item.get("what_was_tried") as string;
    const leakCheck = assertNoCodeLeak(`falsified_approaches[${i}].what_was_tried`, whatWasTried, 160, 2);
    if (leakCheck) return [null, leakCheck];
  }

  const anchorsRequired = new Set(["file_path", "anchor_quote", "relevance_hint"]);
  for (let i = 0; i < anchors.length; i++) {
    const item = anchors[i];
    if (!(item instanceof Map)) return [null, `overlooked_repo_anchors[${i}] 不是对象`];
    const keys = new Set<string>();
    for (const k of item.keys()) { if (typeof k === "string") keys.add(k); }
    for (const req of anchorsRequired) {
      if (!keys.has(req)) return [null, `overlooked_repo_anchors[${i}] 缺少字段 ${req}`];
    }
    for (const key of keys) {
      if (!anchorsRequired.has(key)) return [null, `overlooked_repo_anchors[${i}] 含多余字段 ${key}`];
    }
    for (const field of anchorsRequired) {
      const val = item.get(field);
      if (typeof val !== "string" || val.length === 0) return [null, `overlooked_repo_anchors[${i}].${field} 必须是非空字符串`];
    }
    const hint = item.get("relevance_hint") as string;
    const leakCheck = assertNoCodeLeak(`overlooked_repo_anchors[${i}].relevance_hint`, hint, 100, 2);
    if (leakCheck) return [null, leakCheck];
  }

  // 策略硬门槛
  if (suffix === "5-exec" && strategy === "KEEP_REWORK_CHAIN") {
    const convergence = analyzeExecConvergence(hub, ts);
    if (convergence.hasRegression || !convergence.strictlyDecreasingFailures) {
      return [null, "失败检查未严格单调递减或出现了回归震荡，禁止继续沿用污染的 rework_chain，请改用 ORACLE_RESET_WITH_TOMBSTONE 断链重置，或给站主发提问止损"];
    }
  }
  if (suffix !== "5-exec" && strategy === "KEEP_REWORK_CHAIN") {
    return [null, `轨道 A（${suffix}）只允许 ORACLE_RESET_WITH_TOMBSTONE，不允许 KEEP_REWORK_CHAIN`];
  }

  // 历史失败证据原文反查
  if (suffix === "5-exec") {
    const contractTask = pyStrValue(pyGet(ts, "contract_task", ""));
    const runsDir = join(hub.repo, ".agent", "runs", contractTask);

    for (let i = 0; i < falsified.length; i++) {
      const item = falsified[i] as PyDict;
      const attempt = item.get("attempt") as string;
      const failedCheckId = item.get("failed_check_id") as string;
      const evidenceQuote = item.get("evidence_quote") as string;

      if (!/^attempt-[0-9]{3}$/.test(attempt)) {
        return [null, `falsified_approaches[${i}].attempt 格式错误（${attempt}）`];
      }
      const attemptDir = join(runsDir, attempt);
      if (!existsSync(attemptDir)) {
        return [null, `falsified_approaches[${i}].attempt 目录不存在（${attempt}）`];
      }

      if (failedCheckId === "SCOPE") {
        const scopePath = join(attemptDir, "scope.json");
        if (!existsSync(scopePath)) return [null, `falsified_approaches[${i}] SCOPE 但无 scope.json`];
        let scopeText = "";
        try {
          const parsedScope = JSON.parse(readFileSync(scopePath, "utf8")) as Record<string, unknown>;
          const violations = parsedScope["violations"];
          if (!Array.isArray(violations) || violations.length === 0) {
            return [null, `falsified_approaches[${i}] SCOPE 语料为空`];
          }
          scopeText = JSON.stringify(violations);
        } catch { return [null, `falsified_approaches[${i}] 读 scope.json 失败`]; }
        const loc = locateNormalizedSubstring(scopeText, evidenceQuote, 8);
        if (!loc.matched) return [null, `falsified_approaches[${i}].evidence_quote 在 SCOPE 语料中未找到`];
      } else if (failedCheckId === "AUDIT") {
        const auditHistory = pyGet(ts, "audit_history", []);
        let corpus = "";
        if (Array.isArray(auditHistory)) {
          for (const entry of auditHistory) {
            if (entry instanceof Map) {
              const blockers = pyGet(entry, "blockers", "");
              corpus += String(blockers) + "\n";
            }
          }
        }
        if (!corpus.trim()) return [null, `falsified_approaches[${i}] AUDIT 语料为空`];
        const loc = locateNormalizedSubstring(corpus, evidenceQuote, 8);
        if (!loc.matched) return [null, `falsified_approaches[${i}].evidence_quote 在 AUDIT 语料中未找到`];
      } else if (failedCheckId === "DOD_EVIDENCE") {
        const summaryLines = formatUnfinishedDodMapLines(auditDodEvidenceMap(hub, ts, attemptDir).unfinishedDodMap).join("\n");
        let rawRepText = "";
        try { rawRepText = readFileSync(join(attemptDir, "executor-report.json"), "utf8"); } catch { /* 缺报告按空串 */ }
        const corpus = `${rawRepText}\n${summaryLines}`.trim();
        if (!corpus) return [null, `falsified_approaches[${i}] DOD_EVIDENCE 语料为空`];
        const loc = locateNormalizedSubstring(corpus, evidenceQuote, 6);
        if (!loc.matched) return [null, `falsified_approaches[${i}].evidence_quote 在 DOD_EVIDENCE 语料中未找到`];
      } else {
        const checks = latestChecks(attemptDir);
        const latestFile = latestChecksFileOf(attemptDir);
        let found = false;
        if (Array.isArray(checks)) {
          for (const check of checks) {
            if (!(check instanceof Map)) continue;
            const id = String(pyGet(check, "id", ""));
            const status = pyGet(check, "status", "");
            if (id === failedCheckId && status !== "passed") {
              found = true;
              const logName = pyStrValue(pyGet(check, "log", ""));
              const logPath = resolveCheckLogPath(attemptDir, latestFile, logName);
              if (!existsSync(logPath)) return [null, `falsified_approaches[${i}] 日志文件不存在`];
              let logText = "";
              try { logText = readFileSync(logPath, "utf8"); } catch { return [null, `falsified_approaches[${i}] 读日志失败`]; }
              if (!logText.trim()) return [null, `falsified_approaches[${i}] 日志文件为空`];
              const loc = locateNormalizedSubstring(logText, evidenceQuote, 8);
              if (!loc.matched) return [null, `falsified_approaches[${i}].evidence_quote 在日志中未找到`];
              break;
            }
          }
        }
        if (!found) return [null, `falsified_approaches[${i}].failed_check_id（${failedCheckId}）在 attempt 的检查中未找到失败项`];
      }
    }
  } else {
    // 轨道 A 证据语料
    const mainTask = pyStrValue(pyGet(ts, "task", "")).split("-")[0] || pyStrValue(pyGet(ts, "task", ""));
    const corpusParts: string[] = [];

    const taskMailDir = join(hub.repo, ".agent", "mailbox", "tasks", `${mainTask}-${suffix}`);
    if (existsSync(taskMailDir)) {
      try {
        const files = readdirSync(taskMailDir).filter((f) => /^report.*\.md$/i.test(f)).sort();
        for (const f of files) {
          try { corpusParts.push(readFileSync(join(taskMailDir, f), "utf8")); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    }

    const stages = pyGet(ts, "stages");
    if (stages instanceof Map) {
      const stage = stages.get(suffix);
      if (stage instanceof Map) {
        const problems = pyGet(stage, "problems", []);
        if (Array.isArray(problems)) {
          corpusParts.push(problems.map((p) => String(p)).join("\n"));
        }
      }
    }

    const auditHistory = pyGet(ts, "audit_history", []);
    if (Array.isArray(auditHistory)) {
      for (const entry of auditHistory) {
        if (entry instanceof Map) {
          const blockers = pyGet(entry, "blockers", "");
          corpusParts.push(String(blockers));
        }
      }
    }

    const corpus = corpusParts.join("\n");

    for (let i = 0; i < falsified.length; i++) {
      const item = falsified[i] as PyDict;
      const evidenceQuote = item.get("evidence_quote") as string;
      if (corpus.trim()) {
        const loc = locateNormalizedSubstring(corpus, evidenceQuote, 8);
        if (!loc.matched) return [null, `falsified_approaches[${i}].evidence_quote 在轨道 A 语料中未找到`];
      } else {
        return [null, `falsified_approaches[${i}] 轨道 A 语料为空`];
      }
    }
  }

  // 干净基线锚点原文反查与行号
  const oracle = pyGet(ts, "oracle");
  const cleanBaseSha = (oracle instanceof Map && pyTruthy(pyGet(oracle, "sha")))
    ? pyStrValue(pyGet(oracle, "sha"))
    : pyStrValue(pyGet(ts, "base_head", ""));

  const normalizedAnchors: PyDict[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const item = anchors[i] as PyDict;
    const filePath = item.get("file_path") as string;
    const anchorQuote = item.get("anchor_quote") as string;
    const relevanceHint = item.get("relevance_hint") as string;

    const fileText = readGitBlobText(hub.repo, cleanBaseSha, filePath);
    if (fileText === null) return [null, `overlooked_repo_anchors[${i}].file_path 在干净基线中找不到（${filePath}）`];

    const loc = locateNormalizedSubstring(fileText, anchorQuote, 6);
    if (!loc.matched) return [null, `overlooked_repo_anchors[${i}].anchor_quote 在基线文件中未找到`];

    const normalized = new Map<string, PyValue>([
      ["file_path", filePath],
      ["anchor_quote", anchorQuote],
      ["relevance_hint", relevanceHint],
      ["start_line", loc.startLine as PyValue],
      ["end_line", loc.endLine as PyValue],
    ]);
    normalizedAnchors.push(normalized);
  }

  const record = new Map<string, PyValue>([
    ["schema_version", "themis.tombstone.v1"],
    ["task_id", taskId],
    ["strategy", strategy],
  ]);
  if (keepChainReason !== undefined && keepChainReason !== null) {
    record.set("keep_chain_reason", keepChainReason);
  }
  record.set("falsified_approaches", falsified);
  record.set("overlooked_repo_anchors", normalizedAnchors);

  if (suffix === "5-exec") {
    try {
      let latestAttemptDir: string | null = null;
      const exec = pyGet(ts, "exec");
      const runDir = exec instanceof Map ? pyGet(exec, "run_dir") : null;
      if (typeof runDir === "string" && runDir.trim().length > 0 && existsSync(runDir) && statSync(runDir).isDirectory()
        && !["ABANDONED", "PREPARE_FAILED", "PREPARING"].includes(getState(runDir))) {
        latestAttemptDir = runDir;
      } else {
        const contractTask = pyStrValue(pyGet(ts, "contract_task", "")).trim();
        if (contractTask.length > 0 && !/[\\/]|^\.\.?$/u.test(contractTask)) {
          const runsDir = join(hub.repo, ".agent", "runs", contractTask);
          if (existsSync(runsDir) && statSync(runsDir).isDirectory()) {
            const attempts = attemptsOf(runsDir);
            latestAttemptDir = [...attempts].reverse().find((dir) => !["ABANDONED", "PREPARE_FAILED", "PREPARING"].includes(getState(dir)))
              ?? attempts.at(-1)
              ?? null;
          }
        }
        if (latestAttemptDir === null && typeof runDir === "string" && runDir.trim().length > 0 && existsSync(runDir) && statSync(runDir).isDirectory()) {
          latestAttemptDir = runDir;
        }
      }
      if (latestAttemptDir !== null) {
        const latestDodAudit = auditDodEvidenceMap(hub, ts, latestAttemptDir);
        if (latestDodAudit.unfinishedDodMap.size > 0) record.set("unfinished_dod_map", latestDodAudit.unfinishedDodMap);
      }
    } catch {
      /* 文件系统异常时保持不挂键降级，不抛异常 */
    }
  }

  return [record, null];
}
