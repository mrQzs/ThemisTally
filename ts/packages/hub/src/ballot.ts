// 站主闭卷选票与仓库原文自证打回（T108 P3）：结构校验、四动作交叉矩阵、选项解析、受保护路径检查、
// 原文反查、选票签发与单跳恢复共享纯函数。
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { newMsgId, utcCompact, utcNow } from "@themis/base/clock";
import { readText, writeTextAtomic } from "@themis/base/fsutil";
import { pyGet, pyIntOf, pyItem, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { type PyDict, type PyKey, type PyValue, loads } from "@themis/base/pyjson";
import { firstLinkComponent, purePathName, purePathStr } from "@themis/base/pypath";
import { codePoints, pySplitlines, pyStrip } from "@themis/base/pyre";
import { pyEq } from "@themis/base/pyvalue";
import { KERNEL_TS_PROTECTED, PROTECTED_PATTERNS, compilePatterns, matches } from "@themis/dispatcher/patterns";
import { COORDINATOR, EXIT_USAGE, FIELDS, MIN_ATTEMPTS_LEFT, OWNER } from "./constants.ts";
import { SCOPE_SECTION_RE, contractPaths } from "./contract.ts";
import { HubError } from "./errors.ts";
import { attemptsOf } from "./exec.ts";
import { letterErrors, renderLetter, stageOf } from "./letters.ts";
import type { Hub } from "./mailbox.ts";
import { assertNoCodeLeak, extractNormativeContract, locateNormalizedSubstring, readGitBlobText } from "./normative.ts";
import { budgetUsage } from "./prompt.ts";
import { guardStart, stageBusy, tierOf } from "./taskstate.ts";
import { attemptCheckSnapshot, validateTombstone } from "./tombstone.ts";

const LF = "\n";

// --- 类型定义 ---

export interface RepoBounceCitation {
  readonly source_kind: "CODEBASE" | "NORMATIVE_CONTRACT" | "PLAN_REPORT";
  readonly locator: string;
  readonly verbatim_quote: string;
}

export interface RepoBouncePayload {
  readonly schema_version: string;
  readonly task_id: string;
  readonly citations: readonly RepoBounceCitation[];
  readonly grounding_note: string;
}

export interface BallotVerifiedContext {
  readonly file_path: string;
  readonly verbatim_quote: string;
  readonly fact_note: string;
}

export interface BallotOption {
  readonly key: "A" | "B" | "C";
  readonly label: string;
  readonly impact: string;
  readonly action_kind: "CHECK_FACTS_AND_START" | "OWNER_REWORK_STAGE" | "GRANT_BUDGET_AND_EXEC" | "STOP_TASK";
  readonly target_stage: "1-plan" | "2-contract" | "3-gate-pre" | "5-exec" | "6-gate-post" | "none";
  readonly mark_facts_checked: boolean;
  readonly extra_attempts: "0" | "1" | "2";
  readonly exec_mode: "NONE" | "CARRY" | "ORACLE_RESET";
  readonly action_note: string;
}

export interface BallotPayload {
  readonly schema_version: string;
  readonly ballot_id: string;
  readonly task_id: string;
  readonly question_summary: string;
  readonly verified_context: readonly BallotVerifiedContext[];
  readonly options: readonly BallotOption[];
  readonly recommended_key: "A" | "B" | "C";
}

// --- 通用序列化与转换 ---

/** 递归将 PyValue（含 Map 与 bigint）转换为可 JSON.stringify 的纯对象。 */
export function serializePyValue(value: unknown): unknown {
  if (value instanceof Map) {
    const obj: Record<string, unknown> = {};
    for (const [k, v] of value.entries()) {
      obj[String(k)] = serializePyValue(v);
    }
    return obj;
  }
  if (Array.isArray(value)) {
    return value.map(serializePyValue);
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  return value;
}

function asPlainRecord(obj: unknown): Record<string, unknown> | null {
  const plain = serializePyValue(obj);
  if (plain === null || typeof plain !== "object" || Array.isArray(plain)) return null;
  return plain as Record<string, unknown>;
}

function checkExactKeys(obj: Record<string, unknown>, required: readonly string[], label: string): string | null {
  const allowed = new Set(required);
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) return `${label} 缺少必填字段 ${key}`;
  }
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return `${label} 含多余字段 ${key}`;
  }
  return null;
}

function foldedCodePointCount(text: string): number {
  return codePoints(text.replace(/\s+/gu, " ").trim()).length;
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === "string" && val.length > 0;
}

function gitCommitExists(repo: string, ref: string): boolean {
  if (!ref) return false;
  const done = spawnSync("git", ["cat-file", "-e", `${ref}^{commit}`], { cwd: repo, stdio: "ignore", windowsHide: true });
  return done.status === 0;
}

function normalizeRelPosix(pathText: string): string {
  return pathText.replace(/\\/gu, "/").replace(/^\.\//u, "");
}

// --- 主任务号提取 ---

export function mainTaskOf(taskId: string): string {
  const idx = taskId.indexOf("-");
  return idx >= 0 ? taskId.slice(0, idx) : taskId;
}

// --- 结构校验 ---

const REPO_BOUNCE_KEYS = ["schema_version", "task_id", "citations", "grounding_note"] as const;
const REPO_BOUNCE_CITATION_KEYS = ["source_kind", "locator", "verbatim_quote"] as const;
const BALLOT_KEYS = ["schema_version", "ballot_id", "task_id", "question_summary", "verified_context", "options", "recommended_key"] as const;
const BALLOT_CONTEXT_KEYS = ["file_path", "verbatim_quote", "fact_note"] as const;
const BALLOT_OPTION_KEYS = [
  "key", "label", "impact", "action_kind", "target_stage", "mark_facts_checked", "extra_attempts", "exec_mode", "action_note",
] as const;

export function validateRepoBounceShape(obj: unknown): string | null {
  const o = asPlainRecord(obj);
  if (o === null) return "repo_bounce 不是对象";
  const keyErr = checkExactKeys(o, REPO_BOUNCE_KEYS, "repo_bounce");
  if (keyErr !== null) return keyErr;
  if (o["schema_version"] !== "themis.repo-bounce.v1") return "repo_bounce.schema_version 必须是 themis.repo-bounce.v1";
  if (!isNonEmptyString(o["task_id"])) return "repo_bounce.task_id 必须是非空字符串";
  if (!Array.isArray(o["citations"])) return "repo_bounce.citations 必须是数组";
  if (!isNonEmptyString(o["grounding_note"])) return "repo_bounce.grounding_note 必须是非空字符串";
  const citations = o["citations"] as unknown[];
  if (citations.length < 1 || citations.length > 4) return "repo_bounce.citations 数量必须 1..4";
  for (let i = 0; i < citations.length; i++) {
    const c = asPlainRecord(citations[i]);
    if (c === null) return `repo_bounce.citations[${i}] 不是对象`;
    const cKeyErr = checkExactKeys(c, REPO_BOUNCE_CITATION_KEYS, `repo_bounce.citations[${i}]`);
    if (cKeyErr !== null) return cKeyErr;
    const sk = c["source_kind"];
    if (sk !== "CODEBASE" && sk !== "NORMATIVE_CONTRACT" && sk !== "PLAN_REPORT") {
      return `repo_bounce.citations[${i}].source_kind 必须是 CODEBASE/NORMATIVE_CONTRACT/PLAN_REPORT`;
    }
    if (!isNonEmptyString(c["locator"])) return `repo_bounce.citations[${i}].locator 必须是非空字符串`;
    if (!isNonEmptyString(c["verbatim_quote"])) return `repo_bounce.citations[${i}].verbatim_quote 必须是非空字符串`;
    if (foldedCodePointCount(c["verbatim_quote"]) < 8) return `repo_bounce.citations[${i}].verbatim_quote 至少 8 个归一化码点`;
  }
  const leak = assertNoCodeLeak("repo_bounce.grounding_note", o["grounding_note"], 160, 2);
  if (leak !== null) return leak;
  return null;
}

export function validateBallotShape(obj: unknown, options: { readonly allowResolvedLines?: boolean } = {}): string | null {
  const o = asPlainRecord(obj);
  if (o === null) return "ballot 不是对象";
  const keyErr = checkExactKeys(o, BALLOT_KEYS, "ballot");
  if (keyErr !== null) return keyErr;
  if (o["schema_version"] !== "themis.ballot.v1") return "ballot.schema_version 必须是 themis.ballot.v1";
  if (!isNonEmptyString(o["ballot_id"])) return "ballot.ballot_id 必须是非空字符串";
  if (!isNonEmptyString(o["task_id"])) return "ballot.task_id 必须是非空字符串";
  if (!isNonEmptyString(o["question_summary"])) return "ballot.question_summary 必须是非空字符串";
  const qsLeak = assertNoCodeLeak("ballot.question_summary", o["question_summary"], 120, 2);
  if (qsLeak !== null) return qsLeak;
  if (!Array.isArray(o["verified_context"])) return "ballot.verified_context 必须是数组";
  const vc = o["verified_context"] as unknown[];
  if (vc.length > 4) return "ballot.verified_context 数量必须 0..4";
  for (let i = 0; i < vc.length; i++) {
    const c = asPlainRecord(vc[i]);
    if (c === null) return `ballot.verified_context[${i}] 不是对象`;
    const allowedContextKeys = options.allowResolvedLines === true
      ? [...BALLOT_CONTEXT_KEYS, "start_line", "end_line"]
      : [...BALLOT_CONTEXT_KEYS];
    for (const reqKey of BALLOT_CONTEXT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(c, reqKey)) return `ballot.verified_context[${i}] 缺少必填字段 ${reqKey}`;
    }
    const allowedSet = new Set(allowedContextKeys);
    for (const key of Object.keys(c)) {
      if (!allowedSet.has(key)) return `ballot.verified_context[${i}] 含多余字段 ${key}`;
    }
    if (options.allowResolvedLines === true) {
      for (const lnKey of ["start_line", "end_line"] as const) {
        if (Object.prototype.hasOwnProperty.call(c, lnKey)) {
          const val = c[lnKey];
          if (typeof val !== "number" || !Number.isInteger(val) || val < 1) {
            return `ballot.verified_context[${i}].${lnKey} 必须是正整数`;
          }
        }
      }
    }
    if (!isNonEmptyString(c["file_path"])) return `ballot.verified_context[${i}].file_path 必须是非空字符串`;
    if (!isNonEmptyString(c["verbatim_quote"])) return `ballot.verified_context[${i}].verbatim_quote 必须是非空字符串`;
    if (foldedCodePointCount(c["verbatim_quote"]) < 8) return `ballot.verified_context[${i}].verbatim_quote 至少 8 个归一化码点`;
    if (!isNonEmptyString(c["fact_note"])) return `ballot.verified_context[${i}].fact_note 必须是非空字符串`;
    const leakFn = assertNoCodeLeak(`ballot.verified_context[${i}].fact_note`, c["fact_note"], 100, 1);
    if (leakFn !== null) return leakFn;
  }
  if (!Array.isArray(o["options"])) return "ballot.options 必须是数组";
  const opts = o["options"] as unknown[];
  if (opts.length !== 2 && opts.length !== 3) return "ballot.options 数量必须恰为 2 或 3";
  const validKeys = opts.length === 2 ? ["A", "B"] : ["A", "B", "C"];
  for (let i = 0; i < opts.length; i++) {
    const opt = asPlainRecord(opts[i]);
    if (opt === null) return `ballot.options[${i}] 不是对象`;
    const optKeyErr = checkExactKeys(opt, BALLOT_OPTION_KEYS, `ballot.options[${i}]`);
    if (optKeyErr !== null) return optKeyErr;
    if (opt["key"] !== validKeys[i]) return `ballot.options[${i}].key 必须是 ${validKeys[i]}`;
    if (!isNonEmptyString(opt["label"])) return `ballot.options[${i}].label 必须是非空字符串`;
    const labelLeak = assertNoCodeLeak(`ballot.options[${i}].label`, opt["label"], 80, 1);
    if (labelLeak !== null) return labelLeak;
    if (!isNonEmptyString(opt["impact"])) return `ballot.options[${i}].impact 必须是非空字符串`;
    const impactLeak = assertNoCodeLeak(`ballot.options[${i}].impact`, opt["impact"], 120, 2);
    if (impactLeak !== null) return impactLeak;
    const ak = opt["action_kind"];
    if (ak !== "CHECK_FACTS_AND_START" && ak !== "OWNER_REWORK_STAGE" && ak !== "GRANT_BUDGET_AND_EXEC" && ak !== "STOP_TASK") {
      return `ballot.options[${i}].action_kind 非法`;
    }
    const tgt = opt["target_stage"];
    if (tgt !== "1-plan" && tgt !== "2-contract" && tgt !== "3-gate-pre" && tgt !== "5-exec" && tgt !== "6-gate-post" && tgt !== "none") {
      return `ballot.options[${i}].target_stage 非法`;
    }
    if (typeof opt["mark_facts_checked"] !== "boolean") return `ballot.options[${i}].mark_facts_checked 必须是 boolean`;
    const ea = opt["extra_attempts"];
    if (ea !== "0" && ea !== "1" && ea !== "2") return `ballot.options[${i}].extra_attempts 必须是 "0"/"1"/"2"`;
    const em = opt["exec_mode"];
    if (em !== "NONE" && em !== "CARRY" && em !== "ORACLE_RESET") return `ballot.options[${i}].exec_mode 非法`;
    if (!isNonEmptyString(opt["action_note"])) return `ballot.options[${i}].action_note 必须是非空字符串`;
    const anLeak = assertNoCodeLeak(`ballot.options[${i}].action_note`, opt["action_note"], 300, 4);
    if (anLeak !== null) return anLeak;
  }
  const rk = o["recommended_key"];
  if (rk !== "A" && rk !== "B" && rk !== "C") return "ballot.recommended_key 必须是 A/B/C";
  if (!validKeys.includes(rk)) return "ballot.recommended_key 不在 options 的 key 中";
  return null;
}

// --- 四动作交叉矩阵 ---

export interface BallotMatrixContext {
  readonly tier: "L1" | "L2";
  readonly hasExternalFactsPending: boolean;
  readonly taskStatus?: string;
}

export function checkBallotActionMatrix(options: readonly BallotOption[], ctx: BallotMatrixContext): string | null {
  for (let i = 0; i < options.length; i++) {
    const opt = options[i]!;
    const err = checkSingleOptionMatrix(opt, ctx);
    if (err !== null) return `ballot.options[${i}] (${opt.key}): ${err}`;
  }
  return null;
}

export function checkSingleOptionMatrix(opt: BallotOption, ctx: BallotMatrixContext): string | null {
  const ak = opt.action_kind;
  const ts = opt.target_stage;
  const mfc = opt.mark_facts_checked;
  const ea = opt.extra_attempts;
  const em = opt.exec_mode;
  const l2Stages = ["1-plan", "2-contract", "3-gate-pre", "5-exec", "6-gate-post"];
  const l1Stages = ["2-contract", "5-exec", "6-gate-post"];
  const allowed = ctx.tier === "L1" ? l1Stages : l2Stages;

  if (ak === "CHECK_FACTS_AND_START") {
    if (!allowed.includes(ts)) return `CHECK_FACTS_AND_START 的 target_stage 在 ${ctx.tier} 下不合法（${ts}）`;
    if (mfc === true && !ctx.hasExternalFactsPending) return "CHECK_FACTS_AND_START mark_facts_checked=true 但无 pending 事实";
    if (ea !== "0") return "CHECK_FACTS_AND_START 的 extra_attempts 必须是 \"0\"";
    if (em !== "NONE") return "CHECK_FACTS_AND_START 的 exec_mode 必须是 \"NONE\"";
    return null;
  }

  if (ak === "OWNER_REWORK_STAGE") {
    if (!allowed.includes(ts)) return `OWNER_REWORK_STAGE 的 target_stage 在 ${ctx.tier} 下不合法（${ts}）`;
    if (mfc === true) return "OWNER_REWORK_STAGE 的 mark_facts_checked 必须是 false";
    if (ea !== "0") return "OWNER_REWORK_STAGE 的 extra_attempts 必须是 \"0\"";
    if (em !== "NONE") return "OWNER_REWORK_STAGE 的 exec_mode 必须是 \"NONE\"";
    if (ctx.taskStatus === "done" || ctx.taskStatus === "stopped") return `主任务已${ctx.taskStatus === "done" ? "结项" : "停止"}，不能返工`;
    const protErr = checkProtectedPaths(opt.action_note);
    if (protErr !== null) return protErr;
    return null;
  }

  if (ak === "GRANT_BUDGET_AND_EXEC") {
    if (ts !== "5-exec") return "GRANT_BUDGET_AND_EXEC 的 target_stage 必须是 \"5-exec\"";
    if (mfc === true) return "GRANT_BUDGET_AND_EXEC 的 mark_facts_checked 必须是 false";
    if (ea !== "1" && ea !== "2") return "GRANT_BUDGET_AND_EXEC 的 extra_attempts 必须是 \"1\" 或 \"2\"";
    if (em !== "CARRY" && em !== "ORACLE_RESET") return "GRANT_BUDGET_AND_EXEC 的 exec_mode 必须是 \"CARRY\" 或 \"ORACLE_RESET\"";
    if (ctx.taskStatus === "done" || ctx.taskStatus === "stopped") return `主任务已${ctx.taskStatus === "done" ? "结项" : "停止"}，不能追加预算`;
    return null;
  }

  if (ak === "STOP_TASK") {
    if (ts !== "none") return "STOP_TASK 的 target_stage 必须是 \"none\"";
    if (mfc === true) return "STOP_TASK 的 mark_facts_checked 必须是 false";
    if (ea !== "0") return "STOP_TASK 的 extra_attempts 必须是 \"0\"";
    if (em !== "NONE") return "STOP_TASK 的 exec_mode 必须是 \"NONE\"";
    if (ctx.taskStatus === "done" || ctx.taskStatus === "stopped") return `主任务已${ctx.taskStatus === "done" ? "结项" : "停止"}，不能停止`;
    return null;
  }

  return `未知 action_kind: ${String(ak)}`;
}

// --- 受保护路径检查 ---

const COMPILED_PROTECTED = compilePatterns([...PROTECTED_PATTERNS, ...KERNEL_TS_PROTECTED], true);

export function checkProtectedPaths(actionNote: string): string | null {
  const tokens = actionNote.split(/[\s,;:!?，；：！？、。""''（）()【】\[\]{}<>]+/u).filter((t) => t.length > 0);
  for (const rawToken of tokens) {
    let token = rawToken.replace(/^["'`]+/u, "").replace(/["'`]+$/u, "");
    token = token.replace(/\\/gu, "/");
    const looksLikePath = token.includes("/") || token.startsWith(".") || /\.(ts|tsx|py|md|json|sh|yml|yaml)$/iu.test(token);
    if (!looksLikePath) continue;
    if (matches(COMPILED_PROTECTED, token)) {
      return `action_note 包含受保护路径 token: ${token}`;
    }
  }
  return null;
}

// --- 选项解析 ---

const BALLOT_CHOICE_RE = /^(?:选择|选项|choice|选|-?\s*\[x\])\s*[:：]?\s*([A-C])(?:$|[\s。，.；;！!])/iu;
const BALLOT_SINGLE_LETTER_RE = /^([A-C])$/iu;

export function parseOwnerBallotChoice(
  explicitChoice: string | null,
  replyText: string,
  validKeys: readonly string[],
  ballotId?: string,
): string | null {
  const prefix = ballotId ? `选票 ${ballotId} ` : "选票";
  if (explicitChoice !== null) {
    const normalized = explicitChoice.trim().toUpperCase();
    if (!normalized || !validKeys.includes(normalized)) {
      throw new HubError(`${prefix}只有 ${validKeys.join("/")}，没有 ${normalized || "空选项"}`, EXIT_USAGE);
    }
    return normalized;
  }

  const lines = replyText.split(/\r?\n/u);
  let firstNonEmpty: string | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      firstNonEmpty = trimmed;
      break;
    }
  }

  if (firstNonEmpty === null) return null;

  const match = BALLOT_CHOICE_RE.exec(firstNonEmpty);
  if (match !== null && match[1] !== undefined) {
    const letter = match[1].toUpperCase();
    if (!validKeys.includes(letter)) {
      throw new HubError(`${prefix}只有 ${validKeys.join("/")}，没有 ${letter}`, EXIT_USAGE);
    }
    return letter;
  }

  const stripped = replyText.replace(/\s+/gu, "");
  const singleMatch = BALLOT_SINGLE_LETTER_RE.exec(stripped);
  if (singleMatch !== null && singleMatch[1] !== undefined) {
    const letter = singleMatch[1].toUpperCase();
    if (!validKeys.includes(letter)) {
      throw new HubError(`${prefix}只有 ${validKeys.join("/")}，没有 ${letter}`, EXIT_USAGE);
    }
    return letter;
  }

  return null;
}

// --- 预算换算与 ORACLE_RESET 共享纯函数 ---

export interface BallotBudgetCalculation {
  readonly currentAttempts: bigint;
  readonly extraAttempts: bigint;
  readonly targetAttempts: bigint;
  readonly wallTotal: bigint;
  readonly error: string | null;
}

const BUDGET_LINE_NUM_RE = (key: string): RegExp => new RegExp(`^- ${key}: *([0-9]+)`, "gmu");

export function computeBallotBudgetTarget(
  ctx: { repo: string },
  ts: PyDict,
  extraAttemptsStr: "1" | "2",
): BallotBudgetCalculation {
  const fail = (error: string): BallotBudgetCalculation => ({
    currentAttempts: 0n,
    extraAttempts: BigInt(extraAttemptsStr),
    targetAttempts: 0n,
    wallTotal: 0n,
    error,
  });
  const contract = pyGet(ts, "contract");
  const key = contract instanceof Map ? pyGet(contract, "key") : null;
  if (!pyTruthy(key)) return fail("合同还没写，无法追加预算");
  const [mdPath, jsonPath] = contractPaths(ctx as Hub, ts);
  if (!existsSync(mdPath)) return fail(`找不到当前合同文件：${mdPath}`);
  const mdText = readText(mdPath);

  const maxMatches = [...mdText.matchAll(BUDGET_LINE_NUM_RE("max_attempts_total"))];
  const wallMatches = [...mdText.matchAll(BUDGET_LINE_NUM_RE("max_wall_seconds_total"))];
  if (maxMatches.length !== 1) return fail("合同 Budget 里找不到唯一的“- max_attempts_total:”行");
  if (wallMatches.length !== 1) return fail("合同 Budget 里找不到唯一的“- max_wall_seconds_total:”行");

  let currentAttempts = BigInt(maxMatches[0]![1]!);
  let wallTotal = BigInt(wallMatches[0]![1]!);
  let perAttempt = 0;

  if (existsSync(jsonPath)) {
    try {
      const parsed = loads(readText(jsonPath) || "{}");
      const budget = parsed instanceof Map ? parsed.get("budget") : null;
      if (budget instanceof Map) {
        const jsonMax = budget.get("max_attempts_total");
        if (typeof jsonMax === "bigint" || typeof jsonMax === "number") currentAttempts = BigInt(jsonMax);
        const jsonWall = budget.get("max_wall_seconds_total");
        if (typeof jsonWall === "bigint" || typeof jsonWall === "number") wallTotal = BigInt(jsonWall);
        const jsonPer = budget.get("max_wall_seconds_per_attempt");
        if (typeof jsonPer === "bigint" || typeof jsonPer === "number") perAttempt = Number(jsonPer);
      }
    } catch {
      return fail("合同 JSON 读不出来");
    }
  }

  const extraAttempts = BigInt(extraAttemptsStr);
  const rawTarget = currentAttempts + extraAttempts;
  const targetAttempts = rawTarget > 20n ? 20n : rawTarget;

  let attemptsStarted = 0;
  let wallSecondsUsed = 0;
  const contractTask = pyStrValue(pyGet(ts, "contract_task", ""));
  if (contractTask) {
    try {
      const used = budgetUsage(ctx as Hub, ts);
      attemptsStarted = used.attempts_started;
      wallSecondsUsed = used.wall_seconds_used;
    } catch {
      attemptsStarted = 0;
      wallSecondsUsed = 0;
    }
  }

  const need = BigInt(attemptsStarted) + extraAttempts;
  if (targetAttempts <= currentAttempts || targetAttempts < need || targetAttempts > 20n) {
    return fail(`追加 ${extraAttemptsStr} 次后上限 ${targetAttempts} 不合规（当前 ${currentAttempts}，已用 ${attemptsStarted}，须 > 当前、>= ${need} 且 <= 20）`);
  }

  const wantedWall = BigInt(Math.trunc(wallSecondsUsed + Number(extraAttempts) * perAttempt));
  const nextWall = wallTotal > wantedWall ? wallTotal : wantedWall;
  return { currentAttempts, extraAttempts, targetAttempts, wallTotal: nextWall, error: null };
}

function firstUsableLogLine(logText: string): string | null {
  for (const rawLine of logText.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.includes("```") || trimmed.includes("~~~")) continue;
    const clipped = codePoints(trimmed).slice(0, 200).join("").trim();
    if (foldedCodePointCount(clipped) >= 8) return clipped;
  }
  const folded = logText.replace(/\s+/gu, " ").trim();
  const clipped = codePoints(folded).slice(0, 200).join("").trim();
  return foldedCodePointCount(clipped) >= 8 ? clipped : null;
}

/**
 * 预演并构造 ORACLE_RESET 墓志铭（纯只读函数，B3 发信前预演与 B6 执行共用）：
 * 1) 若已有合法 pending_tombstone 且过未改动的 validateTombstone，直接复用；
 * 2) 否则核对干净基线、原版 Scope、rework_chain，并从真实 attempt 日志/scope 构造合法墓志铭。
 */
export function buildOracleResetTombstone(
  ctx: { repo: string },
  ts: PyDict,
  ballotId: string,
): [PyDict | null, string | null] {
  const existing = pyGet(ts, "pending_tombstone");
  if (existing instanceof Map) {
    const [, existingErr] = validateTombstone(ctx, ts, "5-exec", existing);
    if (existingErr === null) return [existing, null];
  }

  // (a) 干净基线提交必须可解析
  const oracle = pyGet(ts, "oracle");
  const cleanBaseSha = oracle instanceof Map && pyTruthy(pyGet(oracle, "sha"))
    ? pyStrValue(pyGet(oracle, "sha"))
    : pyStrValue(pyGet(ts, "base_head", ""));
  if (!gitCommitExists(ctx.repo, cleanBaseSha)) {
    return [null, `ORACLE_RESET 干净基线提交不可解析（${cleanBaseSha || "空"}）`];
  }

  // (b) 原版合同及 ## Scope 必须可读（沿用 runexec.ts written_version 规则）
  const contractTask = pyStrValue(pyGet(ts, "contract_task", ""));
  const contract = pyGet(ts, "contract");
  const writtenVerRaw = contract instanceof Map ? (pyGet(contract, "written_version") ?? pyGet(contract, "version") ?? 1n) : 1n;
  const originalVersion = typeof writtenVerRaw === "bigint" ? writtenVerRaw : BigInt(String(writtenVerRaw));
  const plansDir = purePathStr(ctx.repo, ".agent", "plans");
  const versionedOriginal = purePathStr(plansDir, `${contractTask}.v${originalVersion}.md`);
  const unversionedOriginal = purePathStr(plansDir, `${contractTask}.md`);
  const originalMdPath = existsSync(versionedOriginal)
    ? versionedOriginal
    : (originalVersion === 1n && existsSync(unversionedOriginal) ? unversionedOriginal : null);
  if (originalMdPath === null) {
    return [null, `ORACLE_RESET 找不到原版合同文件（${contractTask}.v${originalVersion}.md）`];
  }
  const originalText = readText(originalMdPath);
  if (SCOPE_SECTION_RE.exec(originalText) === null) {
    return [null, "ORACLE_RESET 无法从原版合同提取 ## Scope 节"];
  }

  // (c) 校验 rework_chain 末尾提交与收集候选 attempt-NNN 目录（1..4 个）
  const runsDir = purePathStr(ctx.repo, ".agent", "runs", contractTask);
  const candidateDirs: string[] = [];
  const seenNames = new Set<string>();
  const addAttemptDir = (dirPath: string): void => {
    const name = purePathName(dirPath);
    if (!/^attempt-[0-9]{3}$/u.test(name) || seenNames.has(name)) return;
    if (!existsSync(dirPath)) return;
    try {
      if (!statSync(dirPath).isDirectory()) return;
    } catch {
      return;
    }
    seenNames.add(name);
    candidateDirs.push(dirPath);
  };

  const oldChain = pyGet(ts, "rework_chain");
  if (Array.isArray(oldChain) && oldChain.length > 0) {
    const lastLink = oldChain[oldChain.length - 1];
    const tip = lastLink instanceof Map ? pyStrValue(pyGet(lastLink, "commit", "")) : "";
    if (!gitCommitExists(ctx.repo, tip)) {
      return [null, `ORACLE_RESET rework_chain 末尾提交不可解析（${tip || "空"}）`];
    }
    for (let i = oldChain.length - 1; i >= 0; i--) {
      const link = oldChain[i];
      if (link instanceof Map) {
        const fromName = pyStrValue(pyGet(link, "from", ""));
        if (fromName) addAttemptDir(join(runsDir, fromName));
      }
    }
  }

  const execRec = pyGet(ts, "exec");
  const runDir = execRec instanceof Map ? pyGet(execRec, "run_dir") : null;
  if (typeof runDir === "string" && runDir) {
    addAttemptDir(runDir);
  }
  if (existsSync(runsDir)) {
    const allAttempts = attemptsOf(runsDir);
    for (let i = allAttempts.length - 1; i >= 0; i--) {
      addAttemptDir(allAttempts[i]!);
    }
  }

  if (candidateDirs.length === 0) {
    return [null, "ORACLE_RESET 找不到任何可取证的历史 attempt-NNN 目录"];
  }

  // (d) 提取 1..4 条真实失败证据
  const falsified: PyDict[] = [];
  for (const dirPath of candidateDirs) {
    if (falsified.length >= 4) break;
    const attemptName = purePathName(dirPath);
    const snap = attemptCheckSnapshot(dirPath);
    let added = false;
    for (const check of snap.failedChecks) {
      if (!check.logText.trim()) continue;
      const quote = firstUsableLogLine(check.logText);
      if (quote === null) continue;
      const whatWasTried = `按选票 ${ballotId} 在 ${attemptName} 尝试的实现未通过 ${check.id}`;
      falsified.push(new Map<string, PyValue>([
        ["attempt", attemptName],
        ["what_was_tried", whatWasTried],
        ["failed_check_id", check.id],
        ["evidence_quote", quote],
      ]));
      added = true;
      break;
    }
    if (!added && snap.scopeViolationCount > 0) {
      const scopePath = join(dirPath, "scope.json");
      try {
        const parsed = JSON.parse(readFileSync(scopePath, "utf8")) as Record<string, unknown>;
        const violations = parsed["violations"];
        if (Array.isArray(violations) && violations.length > 0) {
          const scopeJson = JSON.stringify(violations);
          const quote = codePoints(scopeJson).slice(0, 200).join("");
          if (foldedCodePointCount(quote) >= 8) {
            falsified.push(new Map<string, PyValue>([
              ["attempt", attemptName],
              ["what_was_tried", `按选票 ${ballotId} 在 ${attemptName} 尝试的实现触发 SCOPE 范围违规`],
              ["failed_check_id", "SCOPE"],
              ["evidence_quote", quote],
            ]));
          }
        }
      } catch {
        // ignore unreadable scope.json
      }
    }
  }

  if (falsified.length === 0) {
    return [null, "ORACLE_RESET 历史 attempt 中没有可供墓志铭取证的非空失败检查日志或范围违规"];
  }

  const mainTask = pyStrValue(pyItem(ts, "task"));
  const candidate = new Map<string, PyValue>([
    ["schema_version", "themis.tombstone.v1"],
    ["task_id", mainTask],
    ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
    ["falsified_approaches", falsified],
    ["overlooked_repo_anchors", []],
  ]);

  const [, reason] = validateTombstone(ctx, ts, "5-exec", candidate);
  if (reason !== null) return [null, `ORACLE_RESET 自动构造的墓志铭未通过校验：${reason}`];
  return [candidate, null];
}

// --- repo-bounce 原文反查 ---

export interface VerifiedCitation {
  readonly source_kind: "CODEBASE" | "NORMATIVE_CONTRACT" | "PLAN_REPORT";
  readonly locator: string;
  readonly verbatim_quote: string;
  readonly startLine: number;
  readonly endLine: number;
}

export function verifyRepoBounceCitations(
  repo: string,
  baseHead: string | null,
  oracleSha: string | null,
  citations: readonly RepoBounceCitation[],
  contractMd: string | null,
  expectedContractRel: string | null,
  mainTask: string,
): { verified: VerifiedCitation[] | null; reason: string | null } {
  const commitSha = baseHead ?? oracleSha;

  const verified: VerifiedCitation[] = [];
  for (let i = 0; i < citations.length; i++) {
    const c = citations[i]!;
    if (c.source_kind === "CODEBASE") {
      if (commitSha === null || !commitSha) return { verified: null, reason: "缺少 base_head 与 oracle.sha，无法反查 CODEBASE" };
      const text = readGitBlobText(repo, commitSha, c.locator);
      if (text === null) return { verified: null, reason: `citations[${i}].locator 在提交树中找不到: ${c.locator}` };
      const loc = locateNormalizedSubstring(text, c.verbatim_quote, 8);
      if (!loc.matched || loc.startLine === null || loc.endLine === null) {
        return { verified: null, reason: `citations[${i}].verbatim_quote 在 ${c.locator} 中定位不到` };
      }
      verified.push({ source_kind: c.source_kind, locator: c.locator, verbatim_quote: c.verbatim_quote, startLine: loc.startLine, endLine: loc.endLine });
    } else if (c.source_kind === "NORMATIVE_CONTRACT") {
      if (contractMd === null) return { verified: null, reason: "无法读取当前合同 Markdown" };
      if (expectedContractRel !== null && normalizeRelPosix(c.locator) !== normalizeRelPosix(expectedContractRel)) {
        return { verified: null, reason: `citations[${i}].locator 必须是当前合同路径 ${expectedContractRel}，实际是 ${c.locator}` };
      }
      const normative = extractNormativeContract(contractMd);
      const loc = locateNormalizedSubstring(normative, c.verbatim_quote, 8);
      if (!loc.matched || loc.startLine === null || loc.endLine === null) {
        return { verified: null, reason: `citations[${i}].verbatim_quote 在合同中定位不到` };
      }
      verified.push({ source_kind: c.source_kind, locator: c.locator, verbatim_quote: c.verbatim_quote, startLine: loc.startLine, endLine: loc.endLine });
    } else if (c.source_kind === "PLAN_REPORT") {
      const expectedPath = `.agent/mailbox/tasks/${mainTask}-1-plan/report.md`;
      if (normalizeRelPosix(c.locator) !== expectedPath) {
        return { verified: null, reason: `citations[${i}].locator 必须是 ${expectedPath}，实际是 ${c.locator}` };
      }
      const fullPath = join(repo, expectedPath);
      if (!existsSync(fullPath)) return { verified: null, reason: `计划报告不存在: ${expectedPath}` };
      const text = readFileSync(fullPath, "utf8");
      const loc = locateNormalizedSubstring(text, c.verbatim_quote, 8);
      if (!loc.matched || loc.startLine === null || loc.endLine === null) {
        return { verified: null, reason: `citations[${i}].verbatim_quote 在计划报告中定位不到` };
      }
      verified.push({ source_kind: c.source_kind, locator: c.locator, verbatim_quote: c.verbatim_quote, startLine: loc.startLine, endLine: loc.endLine });
    }
  }
  return { verified, reason: null };
}

/** 格式化 repo_bounce 的 brief 顶部注入小节（B2）。 */
export function formatRepoBounceBriefHeader(record: PyDict): string {
  const citations = pyGet(record, "citations");
  const note = pyStrValue(pyGet(record, "grounding_note", ""));
  const lines: string[] = ["## 内核已核实的仓库事实引用"];
  if (Array.isArray(citations)) {
    for (const item of citations) {
      if (!(item instanceof Map)) continue;
      const locator = pyStrValue(item.get("locator") ?? "");
      const startLine = item.get("start_line") ?? item.get("startLine") ?? 1;
      const endLine = item.get("end_line") ?? item.get("endLine") ?? startLine;
      const quote = pyStrValue(item.get("verbatim_quote") ?? "");
      lines.push(`- ${locator}:L${startLine}-L${endLine}：${quote}`);
    }
  }
  lines.push("", note);
  return lines.join(LF);
}

// --- ballot verified_context 原文反查 ---

export interface VerifiedContext {
  readonly file_path: string;
  readonly verbatim_quote: string;
  readonly fact_note: string;
  readonly startLine: number;
  readonly endLine: number;
}

const BALLOT_RUNTIME_CONTEXT_PREFIXES = [
  ".agent/runs/",
  ".agent/plans/",
  ".agent/mailbox/tasks/",
  ".agent/reviews/",
] as const;
const BALLOT_RUNTIME_CONTEXT_MAX_BYTES = 4 * 1024 * 1024;

function isAllowedRuntimeContextPath(rel: string): boolean {
  if (!rel || rel.startsWith("/") || /^[a-zA-Z]:/u.test(rel) || rel.includes("\\") || rel.includes("\0")) return false;
  if (rel.split("/").includes("..")) return false;
  return BALLOT_RUNTIME_CONTEXT_PREFIXES.some((prefix) => rel.startsWith(prefix) && rel.length > prefix.length);
}

function readRuntimeContextText(repo: string, rel: string): string | null {
  if (!isAllowedRuntimeContextPath(rel)) return null;
  try {
    if (firstLinkComponent(repo, rel) !== null) return null;
  } catch {
    return null;
  }
  const fullPath = join(repo, rel);
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(fullPath);
  } catch {
    return null;
  }
  if (st.isSymbolicLink() || !st.isFile() || st.size > BALLOT_RUNTIME_CONTEXT_MAX_BYTES) return null;
  try {
    const repoReal = realpathSync(repo);
    const fileReal = realpathSync(fullPath);
    const repoNorm = process.platform === "win32" ? repoReal.toLowerCase() : repoReal;
    const fileNorm = process.platform === "win32" ? fileReal.toLowerCase() : fileReal;
    const sep = process.platform === "win32" ? "\\" : "/";
    if (!fileNorm.startsWith(repoNorm.endsWith(sep) ? repoNorm : `${repoNorm}${sep}`)) return null;
    return readFileSync(fullPath, "utf8");
  } catch {
    return null;
  }
}

export function verifyBallotContext(
  repo: string,
  baseHead: string | null,
  context: readonly BallotVerifiedContext[],
): { verified: VerifiedContext[] | null; reason: string | null } {
  const needsGit = context.length === 0 || context.some((c) => !isAllowedRuntimeContextPath(normalizeRelPosix(c.file_path)));
  if (needsGit && (baseHead === null || !gitCommitExists(repo, baseHead))) {
    return { verified: null, reason: "缺少可解析的 base_head，无法反查 verified_context" };
  }
  const verified: VerifiedContext[] = [];
  for (let i = 0; i < context.length; i++) {
    const c = context[i]!;
    const rel = normalizeRelPosix(c.file_path);
    const isRuntime = isAllowedRuntimeContextPath(rel);
    const text = isRuntime
      ? (readRuntimeContextText(repo, rel) ?? (baseHead !== null && gitCommitExists(repo, baseHead) ? readGitBlobText(repo, baseHead, c.file_path) : null))
      : (baseHead !== null ? readGitBlobText(repo, baseHead, c.file_path) : null);
    if (text === null) {
      return {
        verified: null,
        reason: isRuntime
          ? `verified_context[${i}].file_path 运行态报告读不到: ${c.file_path}`
          : `verified_context[${i}].file_path 在提交树中找不到: ${c.file_path}`,
      };
    }
    const loc = locateNormalizedSubstring(text, c.verbatim_quote, 8);
    if (!loc.matched || loc.startLine === null || loc.endLine === null) {
      return { verified: null, reason: `verified_context[${i}].verbatim_quote 在 ${c.file_path} 中定位不到` };
    }
    verified.push({ file_path: c.file_path, verbatim_quote: c.verbatim_quote, fact_note: c.fact_note, startLine: loc.startLine, endLine: loc.endLine });
  }
  return { verified, reason: null };
}

// --- 站主提问信增强（B4） ---

export function augmentOwnerBallotQuestion(question: PyDict, ballot: BallotPayload, mainTask: string): PyDict {
  const augmented = new Map(question);
  const summary = pyStrValue(augmented.get("摘要") ?? "无");
  const optionSummary = ballot.options.map((opt) => `${opt.key}: ${opt.label}`).join(" | ");
  const summaryLine = `[选票 ${ballot.ballot_id}] ${optionSummary}（推荐 ${ballot.recommended_key}；回复首行写“选 ${ballot.recommended_key}”或带 --choice ${ballot.recommended_key} 即可单跳生效）`;
  augmented.set("摘要", summary && summary !== "无" ? `${summary}\n${summaryLine}` : summaryLine);

  const decision = pyStrValue(augmented.get("需协调人决定") ?? "无");
  const decisionLine = `回复方式：1) \`themis hub send ${mainTask} --type 回复 --choice ${ballot.recommended_key}\` 2) 回信首行写 \`选 ${ballot.recommended_key}\`（自由文本回复将清票并转协调人处理）`;
  augmented.set("需协调人决定", decision && decision !== "无" ? `${decision}\n${decisionLine}` : decisionLine);

  const evidence = pyStrValue(augmented.get("证据") ?? "无");
  const evidenceLine = `选票详情：.agent/mailbox/tasks/${mainTask}/ballot-${ballot.ballot_id}.md`;
  augmented.set("证据", evidence && evidence !== "无" ? `${evidence}\n${evidenceLine}` : evidenceLine);

  return augmented;
}

function checkAugmentedOwnerLetterLength(augmented: PyDict, sender: string = COORDINATOR): string | null {
  const meta = new Map<string, string>([
    ["from", sender],
    ["to", OWNER],
    ["task-id", pyStrValue(augmented.get("task_id") ?? "")],
    ["in-reply-to", pyStrValue(augmented.get("in_reply_to") ?? "none")],
    ["type", pyStrValue(augmented.get("type") ?? "提问")],
  ]);
  const fields = new Map<string, PyValue>(FIELDS.map((k) => [k, pyStrip(pyStrValue(augmented.get(k) ?? "")) || "无"]));
  const bodyLines = pySplitlines(renderLetter(new Map([...meta, ["msg-id", "x"]]), fields)).length - 8;
  const errs = letterErrors(meta, fields, bodyLines);
  return errs.length > 0 ? errs.join("；") : null;
}

/** 构造用于 guardStart 预演的浅克隆 ts（支持模拟 mark_facts_checked=true 清除 pending）。 */
function simulatedTsForStartCheck(ts: PyDict, targetStage: string, markFactsChecked: boolean): PyDict {
  const clone: PyDict = new Map<PyKey, PyValue>(ts);
  const stages = ts.get("stages");
  const stagesClone: PyDict = new Map<PyKey, PyValue>(stages instanceof Map ? stages : []);
  if (!stagesClone.has(targetStage)) {
    stagesClone.set(targetStage, new Map<PyKey, PyValue>([["status", "idle"]]));
  }
  clone.set("stages", stagesClone);
  if (markFactsChecked) {
    const ext = ts.get("external_facts");
    const extClone: PyDict = new Map<PyKey, PyValue>(ext instanceof Map ? ext : []);
    extClone.set("checked", extClone.get("pending") ?? []);
    extClone.set("pending", []);
    clone.set("external_facts", extClone);
  }
  if (!clone.has("contract")) clone.set("contract", new Map<PyKey, PyValue>());
  if (!clone.has("oracle")) clone.set("oracle", new Map<PyKey, PyValue>());
  if (!clone.has("audit_pre")) clone.set("audit_pre", new Map<PyKey, PyValue>());
  if (!clone.has("audit_post")) clone.set("audit_post", new Map<PyKey, PyValue>());
  if (!clone.has("exec")) clone.set("exec", new Map<PyKey, PyValue>());
  if (!clone.has("gate_post")) clone.set("gate_post", new Map<PyKey, PyValue>());
  if (!clone.has("jev")) clone.set("jev", new Map<PyKey, PyValue>());
  return clone;
}

/** 对单个选票选项按当前任务状态做只读预演校验（B3 发信前与 B6 执行前共用）。 */
export function prevalidateBallotOption(
  ctx: { repo: string },
  ts: PyDict,
  opt: BallotOption,
  ballotId: string,
): string | null {
  const tier = tierOf(ts);
  const externalFacts = ts.get("external_facts");
  const hasExternalFactsPending = externalFacts instanceof Map
    && Array.isArray(externalFacts.get("pending"))
    && (externalFacts.get("pending") as unknown[]).length > 0;
  const taskStatus = pyStrValue(ts.get("status") ?? "active");

  const matrixErr = checkSingleOptionMatrix(opt, { tier, hasExternalFactsPending, taskStatus });
  if (matrixErr !== null) return matrixErr;

  if (opt.action_kind === "CHECK_FACTS_AND_START") {
    const sim = simulatedTsForStartCheck(ts, opt.target_stage, opt.mark_facts_checked);
    const guardErr = guardStart(sim, opt.target_stage);
    if (guardErr !== null) return `选项 ${opt.key} (${opt.action_kind} → ${opt.target_stage}) 未通过 guardStart 预演：${guardErr}`;
  } else if (opt.action_kind === "OWNER_REWORK_STAGE") {
    const stages = ts.get("stages");
    const st = stages instanceof Map ? stages.get(opt.target_stage) : null;
    if (st instanceof Map && stageBusy(st)) {
      return `选项 ${opt.key} (${opt.action_kind} → ${opt.target_stage}) 目标阶段正在进行，不能返工`;
    }
  } else if (opt.action_kind === "GRANT_BUDGET_AND_EXEC") {
    const budgetCalc = computeBallotBudgetTarget(ctx, ts, opt.extra_attempts as "1" | "2");
    if (budgetCalc.error !== null) return `选项 ${opt.key} 预算预演未通过：${budgetCalc.error}`;
    if (opt.exec_mode === "ORACLE_RESET") {
      const [, resetErr] = buildOracleResetTombstone(ctx, ts, ballotId);
      if (resetErr !== null) return `选项 ${opt.key} ORACLE_RESET 预演未通过：${resetErr}`;
    }
  }
  return null;
}

// --- 签发前校验 ---

export function validateBallotBeforeSend(
  ctx: { repo: string },
  ts: PyValue,
  letters: PyValue[],
  ballotRaw: unknown,
): [PyDict | null, string | null] {
  const shapeErr = validateBallotShape(ballotRaw);
  if (shapeErr !== null) return [null, shapeErr];
  const ballot = asPlainRecord(ballotRaw) as unknown as BallotPayload;

  const ownerQuestions = letters.filter((l) => {
    if (!(l instanceof Map)) return false;
    return pyStrValue(pyItem(l, "to")) === OWNER && pyStrValue(pyItem(l, "type")) === "提问";
  });
  if (ownerQuestions.length !== 1) return [null, "必须恰有一封给站主的提问"];
  const question = ownerQuestions[0] as PyDict;
  const questionTaskId = pyStrValue(pyItem(question, "task_id"));
  const questionMainTask = mainTaskOf(questionTaskId);
  if (ballot.task_id !== questionMainTask) return [null, `ballot.task_id 必须是 ${questionMainTask}`];

  if (!(ts instanceof Map)) return [null, "任务状态不存在"];

  // 逐选项跑交叉矩阵 + 真实 guardStart/预算/ORACLE_RESET 预演
  for (let i = 0; i < ballot.options.length; i++) {
    const opt = ballot.options[i]!;
    const optErr = prevalidateBallotOption(ctx, ts, opt, ballot.ballot_id);
    if (optErr !== null) return [null, `ballot.options[${i}] (${opt.key}): ${optErr}`];
  }

  // 原文反查
  const baseHead = ts.get("base_head");
  const baseHeadStr = typeof baseHead === "string" ? baseHead : null;
  const contextResult = verifyBallotContext(ctx.repo, baseHeadStr, ballot.verified_context);
  if (contextResult.verified === null) return [null, contextResult.reason];

  // 追加选票行后的 40 行上限与信件形状校验
  const augmented = augmentOwnerBallotQuestion(question, ballot, questionMainTask);
  const lenErr = checkAugmentedOwnerLetterLength(augmented);
  if (lenErr !== null) return [null, `追加选票摘要后站主提问信不合规：${lenErr}`];

  const record = new Map<string, PyValue>([
    ["schema_version", ballot.schema_version],
    ["ballot_id", ballot.ballot_id],
    ["task_id", ballot.task_id],
    ["question_summary", ballot.question_summary],
    ["verified_context", contextResult.verified.map((vc) => new Map<string, PyValue>([
      ["file_path", vc.file_path],
      ["verbatim_quote", vc.verbatim_quote],
      ["fact_note", vc.fact_note],
      ["start_line", vc.startLine],
      ["end_line", vc.endLine],
    ]))],
    ["options", ballot.options.map((opt) => new Map<string, PyValue>([
      ["key", opt.key],
      ["label", opt.label],
      ["impact", opt.impact],
      ["action_kind", opt.action_kind],
      ["target_stage", opt.target_stage],
      ["mark_facts_checked", opt.mark_facts_checked],
      ["extra_attempts", opt.extra_attempts],
      ["exec_mode", opt.exec_mode],
      ["action_note", opt.action_note],
    ]))],
    ["recommended_key", ballot.recommended_key],
  ]);
  return [record, null];
}

export function validateRepoBounceBeforeSend(
  ctx: { repo: string },
  ts: PyValue,
  letters: PyValue[],
  repoBounceRaw: unknown,
): [PyDict | null, string | null] {
  const shapeErr = validateRepoBounceShape(repoBounceRaw);
  if (shapeErr !== null) return [null, shapeErr];
  const repoBounce = asPlainRecord(repoBounceRaw) as unknown as RepoBouncePayload;

  const workerLetters = letters.filter((l) => {
    if (!(l instanceof Map)) return false;
    const to = pyStrValue(pyItem(l, "to"));
    const type = pyStrValue(pyItem(l, "type"));
    const taskId = pyStrValue(pyItem(l, "task_id"));
    return to !== OWNER && (type === "开工" || type === "返工") && taskId === repoBounce.task_id;
  });
  if (workerLetters.length !== 1) return [null, "必须恰有一封给工人的开工或返工，且 task_id 与 repo_bounce.task_id 匹配"];

  if (!(ts instanceof Map)) return [null, "任务状态不存在"];

  // 校验目标阶段处于暂停且上次信件为 提问/阻塞（B2：不得用于普通派遣）
  const [, suffix] = stageOf(repoBounce.task_id);
  if (suffix === null) return [null, `repo_bounce.task_id 不是合法的阶段任务号：${repoBounce.task_id}`];
  const stages = ts.get("stages");
  const stage = stages instanceof Map ? stages.get(suffix) : null;
  if (!(stage instanceof Map)) return [null, `找不到阶段 ${suffix} 的状态，不能使用 repo_bounce`];
  const stageStatus = pyStrValue(stage.get("status") ?? "");
  const lastLetter = pyStrValue(stage.get("last_letter") ?? "");
  if (stageStatus !== "paused" || (lastLetter !== "提问" && lastLetter !== "阻塞")) {
    return [null, `repo_bounce 仅适用于因提问/阻塞暂停的阶段（当前 ${suffix} 状态为 ${stageStatus || "未知"}、last_letter=${lastLetter || "无"}），不得用于普通派遣`];
  }

  const baseHead = ts.get("base_head");
  const baseHeadStr = typeof baseHead === "string" && baseHead.length > 0 ? baseHead : null;
  const oracle = ts.get("oracle");
  const oracleSha = oracle instanceof Map && typeof oracle.get("sha") === "string" && (oracle.get("sha") as string).length > 0
    ? (oracle.get("sha") as string)
    : null;

  // 读取当前合同 Markdown 及相对路径
  const contractObj = ts.get("contract");
  const contractKey = contractObj instanceof Map && typeof contractObj.get("key") === "string" && (contractObj.get("key") as string).length > 0
    ? (contractObj.get("key") as string)
    : pyStrValue(ts.get("contract_task") ?? "");
  const expectedContractRel = contractKey ? `.agent/plans/${contractKey}.md` : null;
  const contractPath = expectedContractRel ? join(ctx.repo, expectedContractRel) : null;
  let contractMd: string | null = null;
  if (contractPath !== null && existsSync(contractPath)) {
    try { contractMd = readFileSync(contractPath, "utf8"); } catch { /* ignore */ }
  }

  const mainTask = mainTaskOf(repoBounce.task_id);
  const citationResult = verifyRepoBounceCitations(
    ctx.repo,
    baseHeadStr,
    oracleSha,
    repoBounce.citations,
    contractMd,
    expectedContractRel,
    mainTask,
  );
  if (citationResult.verified === null) return [null, citationResult.reason];

  const record = new Map<string, PyValue>([
    ["schema_version", repoBounce.schema_version],
    ["task_id", repoBounce.task_id],
    ["citations", citationResult.verified.map((vc) => new Map<string, PyValue>([
      ["source_kind", vc.source_kind],
      ["locator", vc.locator],
      ["verbatim_quote", vc.verbatim_quote],
      ["start_line", vc.startLine],
      ["end_line", vc.endLine],
    ]))],
    ["grounding_note", repoBounce.grounding_note],
  ]);
  return [record, null];
}

// --- 选票签发与归档（B4） ---

function cleanupFiles(files: readonly string[]): void {
  for (const file of files) {
    try {
      if (existsSync(file)) unlinkSync(file);
    } catch {
      // ignore cleanup error
    }
  }
}

export function renderBallotDetailMd(
  mainTask: string,
  ballotId: string,
  record: PyDict,
  questionMsgId: string,
): string {
  const questionSummary = pyStrValue(record.get("question_summary") ?? "");
  const recommendedKey = pyStrValue(record.get("recommended_key") ?? "A");
  const verifiedContext = (record.get("verified_context") ?? []) as Array<Map<string, PyValue>>;
  const options = (record.get("options") ?? []) as Array<Map<string, PyValue>>;

  const lines: string[] = [
    `# 选票 ${ballotId}`,
    "",
    `**问题**：${questionSummary}`,
    "",
  ];
  if (verifiedContext.length > 0) {
    lines.push("## 核实事实", "");
    for (const vc of verifiedContext) {
      const filePath = pyStrValue(vc.get("file_path") ?? "");
      const startLine = vc.get("start_line") ?? 1;
      const endLine = vc.get("end_line") ?? startLine;
      const quote = pyStrValue(vc.get("verbatim_quote") ?? "");
      const note = pyStrValue(vc.get("fact_note") ?? "");
      lines.push(`- ${filePath}:L${startLine}-L${endLine}：${quote}`, `  ${note}`);
    }
    lines.push("");
  }
  lines.push("## 选项", "");
  for (const opt of options) {
    const key = pyStrValue(opt.get("key") ?? "");
    const label = pyStrValue(opt.get("label") ?? "");
    const impact = pyStrValue(opt.get("impact") ?? "");
    const actionKind = pyStrValue(opt.get("action_kind") ?? "");
    const targetStage = pyStrValue(opt.get("target_stage") ?? "");
    const actionNote = pyStrValue(opt.get("action_note") ?? "");
    lines.push(`**${key}**：${label}`, `- 影响：${impact}`, `- 动作：${actionKind} → ${targetStage}`, `- 说明：${actionNote}`, "");
  }
  lines.push(
    "## 回复方式",
    "",
    `1. 命令行：\`themis hub send ${mainTask} --type 回复 --choice ${recommendedKey}\``,
    `2. 回信首行：\`选 ${recommendedKey}\`（或单字母 \`${recommendedKey}\`）`,
    "3. 自由文本回复将清票并转协调人处理",
    "",
    `推荐选项：**${recommendedKey}**`,
    "",
    `question_msg_id: ${questionMsgId}`,
    "",
  );
  return lines.join(LF);
}

export async function issueBallotForSend(
  hub: Hub,
  state: PyValue,
  letters: PyValue[],
  ballotRaw: unknown,
  options: { questionMsgId?: string; createdFiles?: string[] } = {},
): Promise<[PyDict | null, string | null]> {
  const ownerQuestions = letters.filter((l) => {
    if (!(l instanceof Map)) return false;
    return pyStrValue(pyItem(l, "to")) === OWNER && pyStrValue(pyItem(l, "type")) === "提问";
  });
  if (ballotRaw === null || ballotRaw === undefined) {
    if (ownerQuestions.length !== 1) return [null, "必须恰有一封给站主的提问"];
    return [ownerQuestions[0] as PyDict, null];
  }

  if (ownerQuestions.length !== 1) return [null, "必须恰有一封给站主的提问"];
  const question = ownerQuestions[0] as PyDict;
  const mainTask = mainTaskOf(pyStrValue(pyItem(question, "task_id")));

  if (!(state instanceof Map)) return [null, "状态不存在"];
  const tasks = state.get("tasks");
  if (!(tasks instanceof Map)) return [null, "任务列表不存在"];
  const targetTask = tasks.get(mainTask);
  if (!(targetTask instanceof Map)) return [null, `主任务 ${mainTask} 不存在`];

  const [record, reason] = validateBallotBeforeSend({ repo: hub.repo }, targetTask, letters, ballotRaw);
  if (reason !== null || record === null) return [null, reason];

  const ballot = asPlainRecord(ballotRaw) as unknown as BallotPayload;
  const ballotId = ballot.ballot_id;

  // 同 id 幂等拒绝，不同 id 替换并记 superseded
  const existingPending = targetTask.get("pending_ballot");
  let supersededId: string | null = null;
  if (existingPending instanceof Map) {
    const existingId = pyStrValue(existingPending.get("ballot_id") ?? "");
    if (existingId === ballotId) return [null, `选票 ${ballotId} 已存在（幂等拒绝）`];
    if (existingId) supersededId = existingId;
  }

  const questionMsgId = options.questionMsgId ?? newMsgId(COORDINATOR);
  const pendingBallot = new Map<string, PyValue>([
    ["schema_version", "themis.pending-ballot.v1"],
    ["ballot_id", ballotId],
    ["task_id", ballot.task_id],
    ["question_msg_id", questionMsgId],
    ["issued_at", utcNow()],
    ["ballot", record],
  ]);

  const evidenceDir = join(hub.taskDir(mainTask), "evidence");
  const stamp = utcCompact();
  let archiveName = `ballot-${stamp}.json`;
  let suffixNum = 0;
  while (existsSync(join(evidenceDir, archiveName))) {
    suffixNum += 1;
    archiveName = `ballot-${stamp}-${suffixNum}.json`;
  }
  const archivePath = join(evidenceDir, archiveName);
  const detailPath = join(hub.taskDir(mainTask), `ballot-${ballotId}.md`);
  const detailExisted = existsSync(detailPath);
  const localCreated: string[] = [];

  try {
    mkdirSync(evidenceDir, { recursive: true });
    writeTextAtomic(archivePath, `${JSON.stringify(serializePyValue(record), null, 2)}${LF}`);
    localCreated.push(archivePath);
    options.createdFiles?.push(archivePath);

    writeTextAtomic(detailPath, renderBallotDetailMd(mainTask, ballotId, record, questionMsgId));
    if (!detailExisted) {
      localCreated.push(detailPath);
      options.createdFiles?.push(detailPath);
    }
  } catch (error) {
    cleanupFiles(localCreated);
    throw error;
  }

  targetTask.set("pending_ballot", pendingBallot);

  if (supersededId !== null) {
    await hub.appendEvent("ballot.superseded", [
      ["task", mainTask],
      ["old_ballot_id", supersededId],
      ["new_ballot_id", ballotId],
    ]);
  }
  await hub.appendEvent("ballot.issued", [
    ["task", mainTask],
    ["ballot_id", ballotId],
    ["question_msg_id", questionMsgId],
    ["evidence_path", `.agent/mailbox/tasks/${mainTask}/evidence/${archiveName}`],
  ]);

  const augmented = augmentOwnerBallotQuestion(question, ballot, mainTask);
  return [augmented, null];
}
