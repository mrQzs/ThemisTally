// 执行端在 Quizs 上的一次运行（第 212 轮，执行端迁 Quizs 阶段 D4；Python 那一份在 pi_dispatch.py 的“Quizs 执行端的运行”一节）：按角色
// 写的合同、版本记录的 adapter 是 quizs 时，run.ts 拿到执行模型之后转到 runQuizs：领取之前的预检（阶段 D 设计第 6 节），领取之后写进
// <run>/quizs/ 的文件与 quizs worker turn 的参数（第 2 节），起进程；collect 照常收，事件流换 summarizeQuizsEvents。pi 的路一字不动。
// live 文件、名额库（quizs-state）与缓存根都在 hub 的信箱里，与 hub 共用。写出的证据与 Python 逐字节相同：整数是 bigint，整除照 Python
// 向下取整。领取与异常类名用 run.ts 自己的写法（经 QuizsRun 交进来，这里不 import run.ts）。
import { createHash } from "node:crypto";
import { closeSync, openSync, statSync, writeSync } from "node:fs";
import path from "node:path";
import { utcNow } from "@themis/base/clock";
import { type PyOut, pyFloatOf, pyGet, pyItem, pyJoinStrings, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { parseIsoUtc } from "@themis/base/pydatetime";
import { pyOSErrorOf, pyReadBytes } from "@themis/base/pyio";
import { PyJsonError, type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { pathMkdir } from "@themis/base/pyos";
import { purePathParent, purePathStr } from "@themis/base/pypath";
import { codePoints, pyStrip } from "@themis/base/pyre";
import { redactObj, redactSecrets } from "@themis/base/secrets";
import { runSupervised } from "@themis/base/supervise";
import { ensureArgvSafe } from "./argv.ts";
import { copyfile } from "./check-commands.ts";
import { attemptProtectedPaths, collect } from "./collect.ts";
import { QUIZS_IN_FLIGHT_NOTE, QUIZS_RELEASE_HINT, quizsInFlight } from "./events-quizs.ts";
import { supervisedRecord } from "./command-runner.ts";
import { logEvent, setState, sha256File, writeJson, writeText } from "./evidence.ts";
import { ignoredInventory, mainRepoFingerprint } from "./gitops.ts";
import { measuredCheckSeconds, previousAttemptText } from "./instruction.ts";
import { quizsSystemMd, renderQuizsInstruction } from "./instruction-quizs.ts";
import { runCapture } from "./pi-cli.ts";
import { contextFileIn } from "./preflight.ts";
import { budgetUsage } from "./prepare.ts";
import {
  QUIZS_CERT_MARGIN, QUIZS_FENCED_POLICY, QUIZS_FINAL_SCHEMA, QUIZS_PROFILE_IDS, QUIZS_STATE_DIR, QUIZS_STATUS_TIMEOUT, QUIZS_TOOL_PREVIEW,
  QUIZS_TURN_PLAN, quizsLiveFiles, quizsLivePlan, quizsWorktreeArgs, quizsWorktreeUnready, resolveQuizsCommand,
} from "./quizs.ts";
import { DispatchError, EXIT_FAIL, EXIT_OK, type Repo, readJsonOr } from "./repo.ts";
import type { RunContext } from "./run.ts";
import type { SessionFactory } from "./run-health.ts";
import type { SummaryContext } from "./summary.ts";

const LF = String.fromCharCode(10);

/** Quizs 工作区模式的七个工具（worktree-tools.ts）：执行器的 tools 只能从这里挑（pi 的 powershell 没有对应）。 */
export const QUIZS_WORKTREE_TOOLS: readonly string[] = ["bash", "read", "grep", "find", "ls", "edit", "write"];
/** Quizs 认的思考档位（worker turn 的 --thinking）；还要在提供方档案的 thinking 里，不认的 Quizs 当场拒绝（不给 --on-unsupported）。 */
export const QUIZS_THINKING_LEVELS: readonly string[] = ["off", "low", "medium", "high", "xhigh", "max"];
/** 执行端每回合的预算（设计第 2 节）：pi 上 142 次执行工具调用中位 74、p90 139、最多 214，单次请求的输入最大约 53 万 token。
 *  实际上限取它与 live plan 的较小者。 */
export const QUIZS_EXEC_BUDGETS: readonly (readonly [string, string])[] = [
  ["--max-requests", "600"], ["--max-tool-calls", "512"], ["--max-input-bytes", "4194304"], ["--max-response-bytes", "8388608"], ["--max-object-bytes", "8388608"],
];
/** 心跳间隔：status 与 run-health 按上次工具调用之后的心跳数算空闲（第 D5 轮），40 个是 10 分钟。 */
export const QUIZS_EXEC_HEARTBEAT: readonly [string, string] = ["--heartbeat-ms", "15000"];
/** Quizs 的 plan_id 至多这么多个字符（live-plan.ts 的 pattern）：基础 id 接上 attempt_id 超过时，基础 id 换成它的摘要。 */
export const QUIZS_PLAN_ID_MAX = 128;
/** 时间够不够（设计第 6 节第 6 条）：交给 Quizs 的截止扣掉 live plan 收回工具的预留，至少还要这么多秒与时限的四分之一里小的那个。 */
export const QUIZS_EXEC_MIN_WORK_SECONDS = 300n;
/** quizs live status 带 --provider-state-dir 时会开名额库（库不在就建）：信箱里已经有这个库才带。 */
export const QUIZS_PERMIT_DB = "provider-permits.sqlite";
/** 执行报告的键（执行说明 JSON 模板的那几个，Quizs 版多一个 summary）：交给 Quizs 的 --final-schema 要求都在。 */
export const QUIZS_REPORT_FIELDS: readonly string[] = [
  "task_id", "plan_version", "attempt_id", "executor_status", "summary", "changed_files", "self_checks", "dod", "contract_conflicts",
  "interpretations", "unresolved_questions", "limitations",
];
/** 纪元时刻在 parseIsoUtc 的刻度上（0001-01-01 起的微秒数）。 */
const EPOCH_MICROS = parseIsoUtc("1970-01-01T00:00:00Z") as bigint;

/** run.ts 交给 runQuizs 的这一次运行：已经核对过的 attempt、解析好的执行模型与环境，加上 run.ts 自己的领取与异常类名。 */
export interface QuizsRun {
  readonly repo: Repo;
  readonly runDir: string;
  readonly meta: PyValue;
  readonly contract: PyDict;
  readonly executor: PyDict;
  readonly binding: PyDict;
  readonly config: PyDict;
  readonly env: Map<string, string>;
  readonly removed: string[];
  /** run 的 --timeout。 */
  readonly requested: number | null;
  /** 任务锁里重新核算预算、预留本轮时限、建 claim/，交回本轮时限（秒）。 */
  readonly claim: () => bigint;
  /** type(exc).__name__ 的对应。 */
  readonly exceptionName: (error: unknown) => string;
}

/** a // b（向下取整）。 */
const floorDiv = (a: bigint, b: bigint): bigint => (a % b !== 0n && (a < 0n) !== (b < 0n) ? a / b - 1n : a / b);
const minOf = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const firstChars = (text: string, count: number): string => codePoints(text).slice(0, count).join("");
const dictOf = (value: PyValue | undefined): PyDict | null => (value instanceof Map ? value : null);

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** run_quizs：cmd_run 的 Quizs 分支：预检、领取、写文件、起 quizs worker turn、collect。状态、输出与退出码同 pi 的 run。 */
export async function runQuizs(run: QuizsRun, out: PyOut, context: RunContext, sessions: SessionFactory, summary: SummaryContext): Promise<number> {
  const { repo, runDir, meta, contract, executor, config, env } = run;
  const workDir = purePathStr(pyItem(meta, "worktree") as string);
  const mailbox = purePathStr(repo.root, ".agent", "mailbox"); // hub 的信箱（kit_hub.MAILBOX）
  const quizsCmd = quizsExecCommand(repo, config, pyGet(run.binding, "runtime"), context);
  ensureArgvSafe(quizsCmd);
  const budget = pyItem(contract, "budget");
  const estimate = quizsTimeLimit(budget, budgetUsage(repo, pyItem(meta, "task_id") as string, runDir).wall_seconds_used, run.requested);
  const [preflight, live, plan, evidence] = await quizsPreflight(quizsCmd, workDir, executor, mailbox, path.join(runDir, "preflight"), estimate, env);
  writeJson(path.join(runDir, "preflight", "context-files.json"), evidence);
  if (!pyTruthy(pyItem(preflight, "ok"))) {
    logEvent(runDir, "preflight_failed", [["problems", pyItem(preflight, "problems")]]);
    for (const problem of pyItem(preflight, "problems") as string[]) out.print(`PREFLIGHT ${problem}`);
    throw new DispatchError("预检失败：attempt 保持 PREPARED，未计入尝试次数。修正环境后可再次 run。");
  }
  for (const note of pyItem(preflight, "notes") as string[]) out.print(`NOTE  ${note}`);
  const ignoredBefore = ignoredInventory(workDir);
  const mainBefore = mainRepoFingerprint(repo.root, runDir);
  const timeout = run.claim();
  const turn = plan as PyDict;
  const deadline = quizsDeadlineSeconds(timeout, pyItem(turn, "turn_timeout_ms") as bigint);
  const runInfo: PyDict = new Map<string, PyValue>([
    ["command", null], ["cwd", workDir], ["timeout_seconds", timeout], ["carrier", "quizs"], ["deadline_seconds", deadline],
    ["deadline_ms", BigInt(Date.now()) + deadline * 1000n], ["env_removed", run.removed], ["started_at", utcNow()], ["main_repo_before", mainBefore],
  ]);
  try {
    const late = quizsTimeProblem(timeout, deadline, pyItem(turn, "final_response_reserve_ms") as bigint);
    if (late !== null) throw new DispatchError(late); // 领取时剩下的墙钟预算比预检时少了（别的 attempt 刚记了用时）
    writeJson(path.join(runDir, "executor.json"), executor, true);
    runInfo.set("command", await quizsTurnFiles(run, quizsCmd, mailbox, live as Map<string, string>, turn, deadline, runInfo.get("deadline_ms") as bigint, out));
    writeJson(path.join(runDir, "ignored-before.json"), ignoredBefore, true);
    writeJson(path.join(runDir, "run-started.json"), runInfo, true);
    setState(runDir, "RUNNING");
  } catch (error) {
    const spawnError = `领取后、启动前失败：${run.exceptionName(error)}: ${(error as Error).message}`;
    runInfo.set("spawn_error", spawnError).set("exit_code", null).set("wall_seconds", 0).set("ended_at", utcNow());
    writeJson(path.join(runDir, "run.json"), runInfo);
    setState(runDir, "INFRA_FAILURE", [["reason", spawnError]]);
    throw error;
  }
  const attemptId = pyItem(meta, "attempt_id") as string;
  out.print(`RUNNING ${attemptId}（时限 ${timeout}s）`, { flush: true });
  const grace = pyFloatOf(pyGet(config, "kill_grace_seconds", 15n));
  // 照 Python 的 open(…, "xb")：先依次独占建出两份输出，已存在就报 FileExistsError（状态停在 RUNNING，没有 run.json）
  for (const name of ["events.jsonl", "stderr.log"]) writeText(path.join(runDir, name), "");
  const result = await runSupervised(runInfo.get("command") as string[], {
    cwd: workDir,
    env: [...env],
    stdout: { path: path.join(runDir, "events.jsonl"), how: "truncate" },
    stderr: { path: path.join(runDir, "stderr.log"), how: "truncate" },
    timeout: Number(timeout),
    grace,
    onSpawn: (pid) => writeText(path.join(runDir, "pid.txt"), `${pid}${LF}`),
  });
  for (const [key, value] of supervisedRecord(result)) runInfo.set(key, value);
  runInfo.set("ended_at", utcNow());
  writeJson(path.join(runDir, "run.json"), runInfo, true);
  setState(runDir, "COLLECTING");
  const finalState = await collect(repo, runDir, meta, contract, executor, runInfo, sessions, summary);
  out.print(`${finalState} ${attemptId}`);
  out.print(`Summary: ${path.join(runDir, "summary.md")}`);
  const events = readJsonOr(path.join(runDir, "events-summary.json"), new Map());
  if (quizsInFlight(events)) out.print(`NOTE  ${QUIZS_IN_FLIGHT_NOTE}`);
  return finalState === "NEEDS_REVIEW" && pyTruthy(pyGet(events, "ok")) ? EXIT_OK : EXIT_FAIL;
}

/** _quizs_exec_command：起 quizs 的命令（设计第 2 节，照 run.ts 的 piCommand）：QUIZS_CMD；按角色写的合同再看本机文件里 runtime 的命令；
 *  最后 PATH 上的 quizs。 */
function quizsExecCommand(repo: Repo, config: PyDict, runtime: PyValue, context: RunContext): string[] {
  if (!process.env["QUIZS_CMD"] && runtime !== null) {
    const local = context.localCommand(repo, config, runtime);
    if (local !== null) return local;
  }
  return resolveQuizsCommand();
}

/** quizs_time_limit：领取之前估这一轮的时限，算法同 run.ts 的 claim（每轮上限与剩余墙钟预算取小、截掉小数，再照 --timeout 收紧），不建 claim/。 */
export function quizsTimeLimit(budget: PyValue, used: number, requested: number | null): bigint {
  const remaining = pyFloatOf(pyItem(budget, "max_wall_seconds_total")) - used;
  const perAttempt = pyItem(budget, "max_wall_seconds_per_attempt") as bigint;
  let timeout = remaining < Number(perAttempt) ? BigInt(Math.trunc(remaining)) : perAttempt;
  if (requested) {
    timeout = minOf(timeout, BigInt(requested));
    if (timeout < 1n) timeout = 1n;
  }
  return timeout;
}

/** quizs_deadline_seconds：交给 Quizs 的截止 E（秒，设计第 2 节）：E = min(T − m, ⌊turn_timeout_ms/1000⌋)，余量 m = min(60, max(5, ⌊T/10⌋))。
 *  Quizs 到截止时自己收尾、写 result；调度器的时限 T（先 CTRL_BREAK、再杀）留在后面兜底。 */
export function quizsDeadlineSeconds(timeout: bigint, turnTimeoutMs: bigint): bigint {
  const tenth = floorDiv(timeout, 10n);
  const margin = minOf(60n, tenth > 5n ? tenth : 5n);
  return minOf(timeout - margin, floorDiv(turnTimeoutMs, 1000n));
}

/** quizs_time_problem：时间够不够（设计第 6 节第 6 条）：截止 E 扣掉 live plan 收回工具的预留之后，至少还要 min(QUIZS_EXEC_MIN_WORK_SECONDS, ⌊T/4⌋) 秒。 */
export function quizsTimeProblem(timeout: bigint, deadline: bigint, reserveMs: bigint): string | null {
  const need = minOf(QUIZS_EXEC_MIN_WORK_SECONDS, floorDiv(timeout, 4n));
  const left = deadline * 1000n - reserveMs;
  if (left >= need * 1000n) return null;
  return `时间不够：这一轮的时限 ${timeout} 秒，交给 Quizs 的截止 ${deadline} 秒，扣掉 live plan 收回工具的预留 ${reserveMs} 毫秒只剩 ${left} 毫秒，至少要 ${need} 秒`
    + `（${QUIZS_EXEC_MIN_WORK_SECONDS} 秒与时限的四分之一取小）`;
}

/** quizs_plan_id：这一轮自己的 plan_id（Quizs 只认没用过的 plan，见 QUIZS_TURN_PLAN）：基础 id 接上 attempt_id；超过 QUIZS_PLAN_ID_MAX 个字符时
 *  基础 id 换成它的 sha256 前 16 位，attempt_id 照旧接在后面。 */
export function quizsPlanId(base: string, attemptId: string): string {
  const name = `${base}.${attemptId}`;
  if (codePoints(name).length <= QUIZS_PLAN_ID_MAX) return name;
  return `${createHash("sha256").update(base, "utf8").digest("hex").slice(0, 16)}.${attemptId}`;
}

/** quizs_report_schema：交给 Quizs 的 --final-schema（设计第 4 节）：执行报告的键都要在，状态是枚举，task_id、plan_version、attempt_id 钉成
 *  这个 attempt 的值，不关 additionalProperties。不合时 Quizs 在回合里退回修一次，修过仍不合就原样交回，验收照旧读 extractReport 的结果。 */
export function quizsReportSchema(meta: PyValue): PyDict {
  const text: PyDict = new Map([["type", "string"]]);
  const objects: PyDict = new Map<string, PyValue>([["type", "array"], ["items", new Map([["type", "object"]])]]);
  const dod: PyDict = new Map<string, PyValue>([["type", "object"], ["required", ["id", "status"]],
    ["properties", new Map<string, PyValue>([["id", text], ["status", new Map([["enum", ["done", "not_done", "blocked"]]])]])]]);
  const properties: PyDict = new Map<string, PyValue>([
    ["task_id", new Map([["const", pyItem(meta, "task_id")]])], ["plan_version", new Map([["const", pyItem(meta, "plan_version")]])],
    ["attempt_id", new Map([["const", pyItem(meta, "attempt_id")]])], ["executor_status", new Map([["enum", ["completed", "blocked", "partial"]]])],
    ["summary", text], ["changed_files", new Map<string, PyValue>([["type", "array"], ["items", text]])], ["self_checks", objects],
    ["dod", new Map<string, PyValue>([["type", "array"], ["items", dod]])], ["contract_conflicts", objects], ["interpretations", objects],
    ["unresolved_questions", new Map([["type", "array"]])], ["limitations", new Map([["type", "array"]])],
  ]);
  return new Map<string, PyValue>([["type", "object"], ["required", [...QUIZS_REPORT_FIELDS]], ["properties", properties]]);
}

/**
 * quizs_preflight：领取之前的预检（设计第 6 节）；timeout 是领取之前估的时限。交回 [preflight.json 的内容, live 文件, live plan,
 * context-files.json 的内容]，预检不过时 live 文件与 plan 可能是 null。quizs live status 的回答另写 quizs-live-status.json。
 */
async function quizsPreflight(quizsCmd: readonly string[], workDir: string, executor: PyDict, mailbox: string, outDir: string, timeout: bigint,
  env: Map<string, string>): Promise<[PyDict, Map<string, string> | null, PyDict | null, PyDict]> {
  pathMkdir(outDir, true, true);
  const problems = carrierProblems(executor);
  const notes: string[] = [];
  const [live, liveProblem] = quizsLiveFiles(mailbox, pyItem(executor, "provider") as string);
  let plan: PyDict | null = null;
  let problem = liveProblem;
  if (live !== null) {
    const [read, readProblem] = quizsLivePlan(live.get("--live-plan") as string);
    plan = read;
    problem = read === null ? readProblem : planProblem(read);
  }
  if (problem) problems.push(problem);
  if (live !== null) {
    const [code, status, error] = await quizsLiveStatus(quizsCmd, live, purePathStr(mailbox, QUIZS_STATE_DIR), workDir, env);
    writeJson(path.join(outDir, "quizs-live-status.json"), redactObj(new Map<string, PyValue>([["exit_code", code], ["status", status], ["error", error]])));
    problems.push(...statusProblems(status, code, error, executor, timeout, notes));
  }
  if (plan !== null && problem === null) {
    const turnMs = plan.get("turn_timeout_ms") as bigint;
    const late = quizsTimeProblem(timeout, quizsDeadlineSeconds(timeout, turnMs), plan.get("final_response_reserve_ms") as bigint);
    if (late !== null) problems.push(late);
  }
  const unready = quizsWorktreeUnready("exec", quizsCmd);
  if (unready !== null) problems.push(unready);
  const contextMode = pyItem(executor, "context_files") as string;
  const evidence = quizsContextEvidence(workDir, contextMode);
  try {
    quizsSystemMd(workDir, contextMode);
  } catch (error) {
    if (!(error instanceof DispatchError)) throw error;
    problems.push(error.message);
  }
  const result = redactObj(new Map<string, PyValue>([
    ["checked_at", utcNow()], ["carrier", "quizs"], ["quizs_command", [...quizsCmd]], ["live_files", live === null ? null : new Map<string, PyValue>(live)],
    ["time_limit_seconds", timeout], ["problems", problems], ["notes", notes], ["ok", problems.length === 0],
  ])) as PyDict;
  writeJson(path.join(outDir, "preflight.json"), result);
  return [result, live, plan, evidence];
}

/**
 * quizs_readiness（第 214 轮，执行端迁 Quizs 阶段 D6）：config doctor 的 quizs 就绪，即 quizsPreflight 里与 attempt 无关的那几条，用同样的 helper：
 * 路由与档位（工具看合同，这里不查）、live 文件与 plan、live status（ready、模型、档位、交差策略、名额）、到期（没有这一轮，见 expiryProblems）、
 * 工作区模式。时间够不够要这一轮的时限，system.md 与上下文文件要工作树，都不查。executor 只要 provider、model、thinking。交回 [问题, 说明, live status 的回答]。
 */
export async function quizsReadiness(quizsCmd: readonly string[], executor: PyDict, mailbox: string, cwd: string,
  env: ReadonlyMap<string, string>): Promise<[string[], string[], PyDict | null]> {
  const problems = carrierProblems(new Map([...executor, ["tools", []]]));
  const notes: string[] = [];
  const [live, liveProblem] = quizsLiveFiles(mailbox, pyItem(executor, "provider") as string);
  let problem = liveProblem;
  if (live !== null) {
    const [plan, readProblem] = quizsLivePlan(live.get("--live-plan") as string);
    problem = plan === null ? readProblem : planProblem(plan);
  }
  if (problem) problems.push(problem);
  let status: PyDict | null = null;
  if (live !== null) {
    const [code, answer, error] = await quizsLiveStatus(quizsCmd, live, purePathStr(mailbox, QUIZS_STATE_DIR), cwd, env);
    status = answer;
    problems.push(...statusProblems(answer, code, error, executor, 0n, notes, false));
  }
  const unready = quizsWorktreeUnready("exec", quizsCmd);
  if (unready !== null) problems.push(unready);
  return [problems, notes, status];
}

/** _quizs_carrier_problems：预检第 1 条：provider 是 Quizs 的路由，工具都在工作区模式的七个里，档位 Quizs 认。 */
function carrierProblems(executor: PyDict): string[] {
  const problems: string[] = [];
  const provider = pyItem(executor, "provider") as string;
  if (!Object.hasOwn(QUIZS_PROFILE_IDS, provider)) problems.push(`Quizs 没有 ${provider} 这条路由（认的是 ${Object.keys(QUIZS_PROFILE_IDS).join("、")}）`);
  const extra = (pyItem(executor, "tools") as string[]).filter((tool) => !QUIZS_WORKTREE_TOOLS.includes(tool));
  if (extra.length) problems.push(`Quizs 的工作区模式没有这些工具：${extra.join("、")}（只有 ${QUIZS_WORKTREE_TOOLS.join("、")}）`);
  const thinking = pyItem(executor, "thinking") as string;
  if (!QUIZS_THINKING_LEVELS.includes(thinking)) problems.push(`思考级别 ${thinking} 不在 Quizs 认的范围里（${QUIZS_THINKING_LEVELS.join("、")}）`);
  return problems;
}

/** _quizs_plan_problem：live plan 里执行端要用的两个时长：turn_timeout_ms 定截止 E，final_response_reserve_ms 写进执行说明；都要是正整数毫秒。 */
function planProblem(plan: PyDict): string | null {
  for (const key of ["turn_timeout_ms", "final_response_reserve_ms"]) {
    const value = plan.get(key) ?? null;
    if (!(typeof value === "bigint" && value > 0n)) return `live plan 里没有 ${key}（正整数毫秒）：执行端定截止、写执行说明都要它，续证时补上`;
  }
  return null;
}

/** quizs_live_status：问 Quizs 这套 live 文件现在能不能用（quizs live status，不用凭据、不发请求），交回 [退出码, 回答, 读不出时的原因]。 */
async function quizsLiveStatus(quizsCmd: readonly string[], live: Map<string, string>, stateDir: string, cwd: string,
  env: ReadonlyMap<string, string>): Promise<[bigint, PyDict | null, string | null]> {
  const cmd = [...quizsCmd, "live", "status", "--live-dir", purePathParent(live.get("--qualification") as string)];
  if (isFile(purePathStr(stateDir, QUIZS_PERMIT_DB))) cmd.push("--provider-state-dir", stateDir);
  const [code, out, err] = await runCapture(cmd, { cwd, env, timeout: QUIZS_STATUS_TIMEOUT });
  const lines = out.split(LF).filter((line) => pyStrip(line) !== "");
  let status: PyValue = null;
  try {
    status = code === 0 && lines.length > 0 ? loads(lines[lines.length - 1] as string) : null;
  } catch (error) {
    if (!(error instanceof PyJsonError)) throw error;
  }
  if (status instanceof Map) return [BigInt(code), status, null];
  return [BigInt(code), null, firstChars(redactSecrets(pyStrip(err || out)), 300) || null];
}

/** _quizs_status_problems：预检第 4、5、8 条：live status 报 ready，档案的模型与档位对得上，plan 用代码块交差，证书、plan 与档案撑得过这一轮；
 *  名额被已退出进程的请求堵住是问题，被活着的回合占满只记一条 NOTE。attempt 见 expiryProblems（第 214 轮）。 */
function statusProblems(status: PyDict | null, code: bigint, error: string | null, executor: PyDict, timeout: bigint, notes: string[], attempt = true): string[] {
  if (status === null) return [`quizs live status 没有能读的回答（退出码 ${code}）：${error ?? "没有输出"}`];
  const problems: string[] = [];
  if (status.get("state") !== "ready") {
    problems.push(`Quizs 的 live 文件现在不能用（live status 报 ${pyStrValue(status.get("state") ?? null)}，${pyStrValue(status.get("problem") ?? null)}）：续证或重新认证之后再 run`);
  }
  const [profile, plan, certificate] = ["profile", "plan", "certificate"].map((key) => dictOf(status.get(key))) as [PyDict | null, PyDict | null, PyDict | null];
  const model = pyItem(executor, "model") as string;
  const thinking = pyItem(executor, "thinking") as string;
  if (profile !== null) {
    if (profile.get("model") !== model) problems.push(`Quizs 的提供方档案是 ${pyStrValue(profile.get("model") ?? null)} 的，执行模型是 ${model}`);
    const listed = profile.get("thinking");
    const levels = Array.isArray(listed) ? listed : [];
    if (!levels.includes(thinking)) problems.push(`思考级别 ${thinking} 不在提供方档案认的 ${levels.map((level) => pyStrValue(level)).join("、") || "（空）"} 里`);
  }
  if (plan !== null && plan.get("final_response_policy") !== QUIZS_FENCED_POLICY) {
    problems.push(`live plan 的交差策略是 ${pyStrValue(plan.get("final_response_policy") ?? null)}，执行端要 ${QUIZS_FENCED_POLICY}（执行报告是最后回答里的一个 json 代码块）`);
  }
  problems.push(...expiryProblems(profile, plan, certificate, timeout, attempt));
  const permits = status.get("permits");
  const counts = permits instanceof Map ? ["capacity", "occupied", "orphaned"].map((key) => permits.get(key) ?? null) : [];
  if (counts.length > 0 && counts.every((value) => typeof value === "bigint")) {
    const [capacity, occupied, orphaned] = counts as [bigint, bigint, bigint];
    if (occupied >= capacity && orphaned > 0n && occupied - orphaned < capacity) {
      problems.push(`这一档的并发名额被已退出进程留下的结果不明请求堵住了（容量 ${capacity}、占用 ${occupied}、其中已退出 ${orphaned}），这一轮排不上。${QUIZS_RELEASE_HINT}`);
    } else if (occupied >= capacity) {
      notes.push(`这一档的并发名额现在都被活着的 quizs 回合占着（容量 ${capacity}、占用 ${occupied}）：这一轮要排队，排不上会以 QUEUE_TIMEOUT 结束`);
    }
  }
  return problems;
}

/** _quizs_expiry_problems：预检第 5 条（同 hub 的 quizsUnready）：资格证书、live plan 的到期时刻与提供方档案的 valid_until 都至少在
 *  现在 + 时限 + QUIZS_CERT_MARGIN 秒之后。live status 没报出来的项不查（state 不是 ready 已经算了问题）。第 214 轮：attempt 为假时没有这一轮
 *  （config doctor，timeout 给 0）：只要撑过 现在 + QUIZS_CERT_MARGIN 秒，说法里不提这一轮。 */
function expiryProblems(profile: PyDict | null, plan: PyDict | null, certificate: PyDict | null, timeout: bigint, attempt = true): string[] {
  const need = (BigInt(Math.floor(Date.now() / 1000)) + timeout + BigInt(QUIZS_CERT_MARGIN)) * 1000n;
  const problems: string[] = [];
  const span = attempt ? "撑不完这一轮" : `已经到期或不到 ${QUIZS_CERT_MARGIN} 秒就到期`;
  const suffix = attempt ? `：这一轮的时限 ${timeout} 秒再加 ${QUIZS_CERT_MARGIN} 秒` : "";
  const parts: [string, PyDict | null][] = [[`资格证书${span}（%d 毫秒时到期）`, certificate], [`live plan ${span}（%d 毫秒时到期）`, plan]];
  for (const [message, part] of parts) {
    const expires = part !== null ? (part.get("expires_at_ms") ?? null) : null;
    if (typeof expires === "bigint" && expires < need) problems.push(message.replace("%d", String(expires)) + suffix);
  }
  if (profile !== null) {
    const text = profile.get("valid_until") ?? null;
    const valid = parseIsoUtc(text);
    if (valid === null) problems.push(`提供方档案的 valid_until 读不出：${pyStrValue(text)}`);
    else if (valid < EPOCH_MICROS + need * 1000n) problems.push(`提供方档案${span}（valid_until ${pyStrValue(text)}）${suffix}`);
  }
  return problems;
}

/** quizs_context_evidence：context-files.json 的 Quizs 版：Quizs 自己不读上下文文件，执行器看得到的规则只有 system.md 里附上的工作区规则文件
 *  （quizsSystemMd），记下它的路径与哈希。 */
function quizsContextEvidence(workDir: string, contextMode: string): PyDict {
  const rules = contextMode !== "project" ? null : contextFileIn(workDir);
  const files: PyDict[] = rules === null ? [] : [new Map<string, PyValue>([["scope", "worktree"], ["path", rules], ["sha256", sha256File(rules)],
    ["bytes", BigInt(statSync(rules).size)]])];
  return new Map<string, PyValue>([["context_mode", contextMode], ["carrier", "quizs"], ["context_files", files]]);
}

/** with open(file, "xb") 再 write(produce())：文件已存在就失败；先建出文件再求内容。 */
function writeNewBytes(file: string, produce: () => Buffer): void {
  let fd: number;
  try {
    fd = openSync(file, "wx");
  } catch (error) {
    throw pyOSErrorOf(error, file) ?? error;
  }
  try {
    const data = produce();
    let offset = 0;
    while (offset < data.length) offset += writeSync(fd, data, offset);
  } finally {
    closeSync(fd);
  }
}

/**
 * _quizs_turn_files：领取之后写这一轮的文件（设计第 2 节），交回 quizs worker turn 的参数：Quizs 版 instruction.md（时限写截止 E），<run>/quizs/
 * 下的 inputs/（plan.md 与 instruction.md 的副本，模型用 root "inputs" 重读）、prompt.md（plan.md 的字节、一个换行、instruction.md 的字节，
 * 次序同 pi 的两个附件）、system.md、plan_id 接上 attempt_id 的 live plan、执行报告的 schema、工作区模式的三份文件与 session/。
 */
async function quizsTurnFiles(run: QuizsRun, quizsCmd: readonly string[], mailbox: string, live: Map<string, string>, plan: PyDict,
  deadline: bigint, deadlineMs: bigint, out: PyOut): Promise<string[]> {
  const { runDir, meta, contract, executor, config } = run;
  const workDir = purePathStr(pyItem(meta, "worktree") as string);
  const folder = purePathStr(runDir, "quizs");
  const previous = previousAttemptText(runDir);
  const checks = measuredCheckSeconds(purePathParent(runDir), pyItem(contract, "checks"));
  const instruction = renderQuizsInstruction(meta, contract, executor, deadline, pyItem(plan, "final_response_reserve_ms") as bigint,
    attemptProtectedPaths(config, meta), readJsonOr(path.join(runDir, "setup.json"), []), checks, previous);
  writeText(path.join(runDir, "instruction.md"), instruction);
  const inputs = purePathStr(folder, "inputs");
  pathMkdir(inputs, true, false);
  for (const name of ["plan.md", "instruction.md"]) copyfile(path.join(runDir, name), purePathStr(inputs, name));
  writeNewBytes(purePathStr(folder, "prompt.md"), () =>
    Buffer.concat([pyReadBytes(path.join(runDir, "plan.md")), Buffer.from(LF), pyReadBytes(path.join(runDir, "instruction.md"))]));
  writeText(purePathStr(folder, "system.md"), quizsSystemMd(workDir, pyItem(executor, "context_files") as string));
  const planId = quizsPlanId(pyItem(plan, "plan_id") as string, pyItem(meta, "attempt_id") as string);
  writeJson(purePathStr(folder, QUIZS_TURN_PLAN), new Map([...plan, ["plan_id", planId]]), true);
  writeJson(purePathStr(folder, QUIZS_FINAL_SCHEMA), quizsReportSchema(meta), true);
  const [worktree, unready, problem] = await quizsWorktreeArgs(mailbox, workDir, folder, Object.fromEntries(run.env), "exec", quizsCmd);
  if (unready !== null) throw new DispatchError(unready);
  if (problem !== null) out.print(`NOTE  ${problem}`);
  pathMkdir(purePathStr(folder, "session"), false, false);
  const stateDir = purePathStr(mailbox, QUIZS_STATE_DIR);
  pathMkdir(stateDir, true, true);
  const cmd = [...quizsCmd,
    "worker", "turn", "--provider", pyItem(executor, "provider") as string, "--model", pyItem(executor, "model") as string,
    "--thinking", pyItem(executor, "thinking") as string, "--tools", pyJoinStrings(",", pyItem(executor, "tools") as PyValue[]),
    "--cwd", workDir, "--readonly-root", inputs, "--system-append", purePathStr(folder, "system.md"), "--prompt", `@${purePathStr(folder, "prompt.md")}`,
    "--session-dir", purePathStr(folder, "session"), "--session-id", `exec-${pyItem(meta, "attempt_id") as string}`,
    "--deadline", String(deadlineMs), "--provider-state-dir", stateDir,
    ...QUIZS_EXEC_BUDGETS.flat(), ...QUIZS_TOOL_PREVIEW, ...QUIZS_EXEC_HEARTBEAT, ...worktree];
  for (const [flag, file] of live) cmd.push(flag, flag === "--live-plan" ? purePathStr(folder, QUIZS_TURN_PLAN) : file);
  cmd.push("--final-schema", purePathStr(folder, QUIZS_FINAL_SCHEMA));
  ensureArgvSafe(cmd);
  return cmd;
}
