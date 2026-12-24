// 站主命令（迁移第 ⑤j1 片）：kit_hub.py 的 find_repo、cmd_init、uncommitted_references、cmd_task_new、close、rebase、after、unstick、budget、
// cleanup 与 raise_budget，cmd_send、cmd_exec_recheck、cmd_take、cmd_status、turn_metrics、recorded_sum、exec_metrics、cmd_metrics，以及共用的
// pause_marker、task_quiet、supervisor_alive、lock_alive、configured_parallel（⑤j2 的 cmd_run、supervise 也用）。
// 参数是启动器交来的 pyargs（键同 argparse 的 Namespace，⑤j 设计稿第 2 节）；输出走 CommandOut（缺省 PyOut），报错照 Python 抛 HubError，
// 由入口写“ERROR: …”。deps 只给契约用：用例换掉的内层函数（run_pd、tidy_finished、pid_alive 之类）照记录注入；生产调用方不传。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { utcNow } from "@themis/base/clock";
import { UnicodeDecodeError, readText, writeTextAtomic } from "@themis/base/fsutil";
import { jsonlLines } from "@themis/base/jsonl";
import {
  PyCrash, PyOut, pyFixed, pyFloatOf, pyGet, pyIntOf, pyItem, pyIter, pyLenValue, pyPercentD, pyRepr, pyReprValue, pyRound, pyStrValue, pySum, pyTruthy, pyTypeName,
} from "@themis/base/pyfmt";
import { PyJsonError, type PyDict, type PyKey, type PyValue, dumps, encodeUtf8, loads } from "@themis/base/pyjson";
import { PyUnicodeDecodeError, pyDecodeUtf8, pyReadText } from "@themis/base/pyio";
import { purePathName, purePathRelativePosix, purePathStr } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pyLower, pyRstrip, pySplitlines, pyStrip } from "@themis/base/pyre";
import { compilePy } from "@themis/base/pyregex";
import { pyEq } from "@themis/base/pyvalue";
import { hubLetterIndex, hubNamedLetter, hubOfTask } from "@themis/config/roles-binding";
import { type HubMetricsSource, type RolesArgs, type RolesEnv, hubTaskArg, printJson } from "@themis/config/roles-commands";
import { EXIT_STALE, appendHubAudit } from "@themis/config/transaction";
import { ConfigError } from "@themis/config/validate";
import { getState } from "@themis/dispatcher/status";
import { Repo } from "@themis/dispatcher/repo";
import { bumpContractVersion } from "./accept.ts";
import { budgetQueuePath, readBudgetQueue, voidBudgetQueue } from "./budgetqueue.ts";
import {
  type BallotOption,
  buildOracleResetTombstone,
  computeBallotBudgetTarget,
  parseOwnerBallotChoice,
  prevalidateBallotOption,
  serializePyValue,
  validateBallotShape,
} from "./ballot.ts";
import {
  COORDINATOR, EXIT_BLOCKED, EXIT_FAIL, EXIT_OK, EXIT_USAGE, FIELDS, type JevMode, KERNEL, MAX_OWNER_CHARS, MIN_ATTEMPTS_LEFT, OWNER, QUIZS_STATE_DIR, ROSTER, STAGE_ORDER, STAGE_WORKER, type TaskTier,
} from "./constants.ts";
import { answersQuestion, contractPaths } from "./contract.ts";
import { Engine, type EngineDeps, REAL_ENGINE_DEPS, releaseDependents } from "./engine.ts";
import { HubError } from "./errors.ts";
import { ATTEMPT_IN_FLIGHT, CARRY_NAME_RE, attemptsLeft, carryProblem, recheckTarget } from "./exec.ts";
import { heavyHolder, laneQueue } from "./heavy.ts";
import { git } from "./kernel.ts";
import { landingBlockers } from "./land.ts";
import { letterErrors, stageOf } from "./letters.ts";
import { DirLock, Hub, type HubState, canonicalJson, dirLockAlive, ledgerEvents } from "./mailbox.ts";
import { budgetUsage } from "./prompt.ts";
import { quizsResting } from "./quizs.ts";
import { runnerLock } from "./requeue.ts";
import { setKernelPython } from "./runpd.ts";
import { checkSpendCap, describeSpendCap, turnMetrics } from "./spend.ts";
import { execMarks, jevStuck } from "./runexec.ts";
import { markOwnerSweep, readOwnerSweep } from "./sweep.ts";
import { GATE_POST_MODES, type GatePostMode, type TaskState, moveBase, newTaskState, renderRoutineBrief, stageBusy, stageStatusTable } from "./taskstate.ts";
export type { GatePostMode, TaskState };

const BS = String.fromCharCode(92);
const LF = String.fromCharCode(10);
const TICK = String.fromCharCode(96);
const NUL = String.fromCharCode(0);
const SEP = process.platform === "win32" ? BS : "/";

const MAIN_TASK_RE = compilePy(`^T${BS}d{3,6}$`);
const SLUG_RE = compilePy("^[a-z0-9][a-z0-9-]{0,40}$");
const BRIEF_PATH_RE = compilePy(`${TICK}([^${TICK}${BS}n]+)${TICK}`);
const SHA_RE = new RegExp("^[0-9a-f]{40}$");
/** 站主的命令等主任务的 runner 让出锁的上限（有 supervisor 时；没有就是 1 秒）。 */
export const OWNER_WAIT_SECONDS = 3600;

/** 命令的输出：print 照 Python 的 print（PyOut 在 Windows 上写 CRLF），契约换成截下来的那一份。 */
export interface CommandOut {
  print(text?: string): void;
  printErr(text?: string): void;
}

/** 启动器交来的参数：键同 argparse 的 Namespace，值是 pyjson 的值。 */
export type CommandArgs = Readonly<Record<string, PyValue>>;

/** cmdTaskNew 的强类型参数（供自迭代控制器等 TS 调用方使用）。 */
export interface TaskNewArgs {
  readonly repo?: string | null;
  readonly task: string;
  readonly slug: string;
  readonly title: string;
  readonly brief: string;
  readonly after?: string | null;
  readonly no_jev?: boolean;
  readonly jev?: string | null;
  readonly tier?: TaskTier | string | null;
  readonly cap_usd?: number | bigint | null;
  readonly cap_tokens?: number | bigint | null;
  readonly allow_self_modify?: boolean;
  readonly gate_post_mode?: GatePostMode | string | null;
}

const text = (args: CommandArgs, key: string): string => pyStrValue(args[key] ?? null);
const optional = (args: CommandArgs, key: string): string | null => (args[key] === null || args[key] === undefined ? null : pyStrValue(args[key] as PyValue));
const head = (value: string, size: number): string => codePoints(value).slice(0, size).join("");

/** 有一个就交回 null 的 dict.get：值不是 dict 时照 Python 抛 AttributeError。 */
function getOf(value: PyValue, key: string): PyValue {
  if (!(value instanceof Map)) throw new PyCrash("AttributeError", `'${pyTypeName(value)}' object has no attribute 'get'`);
  return pyGet(value, key);
}

export { turnMetrics }; // 挪到了 spend.ts（引擎的花费上限也要用），探针照旧从这里取

/** Python 的 except ValueError 接得住的：json.loads 的 JSONDecodeError，与 read_text 读到不是 UTF-8 的文件时的 UnicodeDecodeError。 */
const isValueError = (error: unknown): boolean => error instanceof PyJsonError || error instanceof UnicodeDecodeError;

/** subprocess.run(argv, cwd=…, stdin=…) 的退出码：stdout、stderr 照 Python 继承，不截。起不来照 Python 抛 FileNotFoundError。 */
function runCode(argv: readonly string[], cwd: string, stdin: "inherit" | "ignore"): number {
  const done = spawnSync(argv[0] as string, argv.slice(1), { cwd, stdio: [stdin, "inherit", "inherit"], windowsHide: true });
  if (done.error) throw new PyCrash("FileNotFoundError", `[WinError 2] 系统找不到指定的文件。`);
  return done.status ?? 1;
}

export function findRepo(arg: string | null): string {
  return Repo.discover(arg).root;
}

export function pauseMarker(hub: Hub, task: string): string {
  return purePathStr(hub.root, ".pause", task);
}

/** DirLock 有没有活着的持有者。 */
export function lockAlive(path: string, deps: EngineDeps = REAL_ENGINE_DEPS): boolean {
  return dirLockAlive(path, deps.pidAlive);
}

export function supervisorAlive(hub: Hub, deps: EngineDeps = REAL_ENGINE_DEPS): boolean {
  const path = runnerLock(hub, null);
  return lockAlive(path, deps) && pyStrip(readText(purePathStr(path, "mode"))) === "supervisor";
}

/** 并行的主任务数：命令行的 --parallel 优先，否则读信箱里的 runner.json，都没有就是 1。 */
export function configuredParallel(hub: Hub, args: CommandArgs): number {
  let value: PyValue = args["parallel"] ?? null;
  if (value === null) {
    try {
      value = getOf(loads(readText(purePathStr(hub.root, "runner.json")) || "{}"), "parallel");
    } catch (error) {
      if (!isValueError(error)) throw error; // runner.json 不是 UTF-8（PowerShell 5.1 缺省写 UTF-16）也当成没写
      value = null;
    }
  }
  try {
    const parsed = pyIntOf(pyTruthy(value) ? value : 1n);
    return Number(parsed > 1n ? parsed : 1n);
  } catch (error) {
    if (error instanceof PyCrash && (error.kind === "TypeError" || error.kind === "ValueError")) return 1;
    throw error;
  }
}

/**
 * 站主的命令要改某个主任务的状态：这个主任务此刻不能有 runner 在办信（kit_hub.task_quiet）。先挂暂停标记，拿它的 runner 锁；没有 supervisor
 * 时再拿总锁。命令办完撤掉标记。第 234 轮：给了 busy（config hub budget：本机服务的请求里不等 runner 让出锁）时，runner 正在办信就照 busy 报
 * BLOCKED，不挂标记、不等。
 */
export async function withTaskQuiet<T>(hub: Hub, task: string, out: CommandOut, deps: EngineDeps, body: () => Promise<T>, wait: number | null = null,
  busy: string | null = null): Promise<T> {
  if (busy !== null && lockAlive(runnerLock(hub, task), deps)) throw new HubError(busy, EXIT_BLOCKED);
  const seconds = wait ?? (supervisorAlive(hub, deps) ? OWNER_WAIT_SECONDS : 1.0);
  const marker = pauseMarker(hub, task);
  mkdirSync(dirname(marker), { recursive: true });
  writeTextAtomic(marker, `${dumps(new Map<string, PyValue>([["pid", BigInt(process.pid)], ["at", utcNow()]]))}${LF}`);
  try {
    if (lockAlive(runnerLock(hub, task), deps)) out.print(`等 ${task} 的 runner 办完手上这一步（最长 ${pyPercentD(seconds)} 秒）……`);
    const lock = new DirLock(runnerLock(hub, task), seconds).acquire();
    try {
      if (supervisorAlive(hub, deps)) return await body();
      const all = new DirLock(runnerLock(hub, null), 1.0).acquire();
      try {
        return await body();
      } finally {
        all.release();
      }
    } finally {
      lock.release();
    }
  } finally {
    try {
      unlinkSync(marker);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

/** 拿着信箱的总状态锁（hub.root/.lock）办 body。 */
async function withStateLock<T>(hub: Hub, body: () => Promise<T>): Promise<T> {
  const lock = new DirLock(purePathStr(hub.root, ".lock")).acquire();
  try {
    return await body();
  } finally {
    lock.release();
  }
}

export function cmdInit(args: CommandArgs, out: CommandOut = new PyOut()): number {
  const hub = new Hub(findRepo(optional(args, "repo")));
  hub.ensure();
  const ignored = runCode(["git", "check-ignore", "-q", [".agent", "mailbox", "x"].join(SEP)], hub.repo, "inherit") === 0;
  out.print(`信箱：${hub.root}${ignored ? "" : `${LF}WARN  .agent/mailbox/ 没有被 .gitignore 忽略`}`);
  return EXIT_OK;
}

/**
 * 任务书里用反引号写的仓库路径，工作区里有、任务基线里没有或有未提交改动的。被 Git 忽略的不算。git status 带 --no-optional-locks（第 223 轮）：
 * 站主登记的这一刻别的主任务可能正在主工作区结项，不去抢 .git/index.lock。
 */
export function uncommittedReferences(repo: string, brief: string): string[] {
  const problems: string[] = [];
  const found = [...new Set(BRIEF_PATH_RE.finditer(brief).map((match) => match.group.slice(1, -1)))].sort(cmpCodePoints);
  for (const raw of found) {
    let path = pyStrip(raw);
    while (path.endsWith("/")) path = path.slice(0, -1); // str.rstrip("/")
    if (!path.includes("/") || path.includes("://") || path.startsWith("/") || path.startsWith("-") || path.startsWith("~")) continue;
    if (path.includes(NUL) || !existsSync(purePathStr(repo, path))) continue;
    if (runCode(["git", "check-ignore", "-q", "--", path], repo, "ignore") === 0) continue;
    if (!pyStrip(git(["ls-tree", "HEAD", "--", path], repo, false))) problems.push(`${path} 没有提交`);
    else if (pyStrip(git(["--no-optional-locks", "status", "--porcelain", "--", path], repo, false))) problems.push(`${path} 有未提交的改动`);
  }
  return problems;
}

const fieldsOf = (summary: string): Map<string, PyValue> =>
  new Map<string, PyValue>([["摘要", summary], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "无"]]);
const meta = (sender: string, to: string, taskId: string, kind: string, replyTo = "none"): Map<string, string> =>
  new Map([["from", sender], ["to", to], ["task-id", taskId], ["in-reply-to", replyTo], ["type", kind]]);

export async function cmdTaskNew(givenArgs: CommandArgs | TaskNewArgs, out: CommandOut = new PyOut()): Promise<number> {
  const args = givenArgs as CommandArgs;
  const hub = new Hub(findRepo(optional(args, "repo")));
  hub.ensure();
  const capUsd = args["cap_usd"] ?? null;
  const capTokens = args["cap_tokens"] ?? null;
  checkSpendCap(capUsd, capTokens);
  const rawTier = optional(args, "tier");
  const tier = rawTier === null || pyStrip(rawTier) === "" ? "L2" : pyStrip(rawTier).toUpperCase();
  if (tier !== "L1" && tier !== "L2") throw new HubError(`--tier 只能是 L1 或 L2，收到的是 ${rawTier}`, EXIT_USAGE);
  const rawSelfModify = args["allow_self_modify"];
  if (rawSelfModify !== undefined && rawSelfModify !== null && typeof rawSelfModify !== "boolean") {
    throw new HubError("--allow-self-modify 必须是布尔值", EXIT_USAGE);
  }
  const allowSelfModify = rawSelfModify === true;
  const rawGatePostMode = optional(args, "gate_post_mode");
  const normalizedGatePostMode = rawGatePostMode === null || pyStrip(rawGatePostMode) === ""
    ? "whitebox_mutate"
    : pyLower(pyStrip(rawGatePostMode));
  if (!(GATE_POST_MODES as readonly string[]).includes(normalizedGatePostMode)) {
    throw new HubError(`--gate-post-mode 只能是 ${GATE_POST_MODES.join(" 或 ")}，收到的是 ${rawGatePostMode}`, EXIT_USAGE);
  }
  const gatePostMode = normalizedGatePostMode as GatePostMode;
  const defaultJevEnabled = !pyTruthy(args["no_jev"] ?? false);
  const rawJev = optional(args, "jev");
  let jevMode: JevMode = defaultJevEnabled ? "advisory" : "off";
  if (rawJev !== null && pyStrip(rawJev) !== "") {
    const normalized = pyLower(pyStrip(rawJev));
    if (normalized !== "off" && normalized !== "advisory" && normalized !== "gating") {
      throw new HubError(`--jev 只能是 off、advisory 或 gating，收到的是 ${rawJev}`, EXIT_USAGE);
    }
    if (!defaultJevEnabled && normalized !== "off") {
      throw new HubError(`--no-jev 与 --jev ${normalized} 冲突：两者不能同时指定`, EXIT_USAGE);
    }
    jevMode = normalized;
  }
  const task = text(args, "task");
  if (!MAIN_TASK_RE.match(task)) throw new HubError("主任务号要像 T001", EXIT_USAGE);
  if (!SLUG_RE.match(text(args, "slug"))) throw new HubError("--slug 只能是小写字母、数字与连字符", EXIT_USAGE);
  const brief = pyReadText(text(args, "brief"));
  const base = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  const unseen = uncommittedReferences(hub.repo, brief);
  if (unseen.length > 0) {
    throw new HubError(`任务书引用的路径工人看不到（工人在任务基线 ${head(base, 10)} 的 worktree 里干活）：${unseen.join("；")}。先提交再登记`, EXIT_USAGE);
  }
  const [state, msg] = await withStateLock(hub, async () => {
    const loaded = hub.loadState();
    const tasks = loaded.tasks();
    if (tasks.has(task)) throw new HubError(`主任务 ${task} 已存在`, EXIT_USAGE);
    const after = (optional(args, "after") || "").split(",").map((item) => pyStrip(item)).filter(Boolean);
    const unknown = after.filter((item) => !tasks.has(item));
    if (unknown.length > 0) throw new HubError(`--after 里的主任务没有登记过：${unknown.join("、")}`, EXIT_USAGE);
    const ts = newTaskState(task, text(args, "slug"), text(args, "title"), base, jevMode !== "off", utcNow());
    ts.set("tier", tier);
    ts.set("jev_mode", jevMode);
    ts.set("allow_self_modify", allowSelfModify);
    ts.set("gate_post_mode", gatePostMode);
    tasks.set(task, ts);
    const waiting = after.filter((item) => !pyEq(getOf(tasks.get(item) as PyValue, "status"), "done"));
    if (waiting.length > 0) ts.set("after", waiting);
    if (after.length > 0) ts.set("after_deps", [...new Set(after)]);
    if (capUsd !== null || capTokens !== null) ts.set("spend_cap", new Map<string, PyValue>([["usd", capUsd], ["tokens", capTokens]]));
    writeTextAtomic(purePathStr(hub.taskDir(task), "brief.md"), `${pyRstrip(brief)}${LF}`);
    await hub.saveState(loaded);
    await hub.appendEvent("task.created", [["task", task], ["slug", text(args, "slug")], ["base_head", base], ["after", pyGet(ts, "after")]]);
    const fields = fieldsOf(text(args, "title"));
    fields.set("证据", `.agent/mailbox/tasks/${task}/brief.md`);
    return [loaded, await hub.deliver(meta(OWNER, COORDINATOR, task, "任务"), fields)] as const;
  });
  const waiting = pyGet(state.tasks().get(task) as PyDict, "after");
  const note = pyTruthy(waiting) ? `；合同端等 ${pyIter(waiting).map(pyStrValue).join("、")} 结项` : "";
  out.print(`已登记 ${task}（基线 ${head(base, 10)}${note}），任务信 ${msg} 已投给 ${COORDINATOR}`);
  return EXIT_OK;
}

/** 站主接手结项：工作已经由站主落在当前分支上。 */
export async function cmdTaskClose(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const note = pyStrip(pyReadText(text(args, "file")));
  if (!note) throw new HubError("--file 要写明站主怎样接手、怎样验收", EXIT_USAGE);
  const ref = text(args, "ref");
  const sha = pyStrip(git(["rev-parse", "--verify", `${ref}^{commit}`], hub.repo, false));
  if (!SHA_RE.test(sha) || runCode(["git", "merge-base", "--is-ancestor", sha, "HEAD"], hub.repo, "ignore") !== 0) {
    throw new HubError(`--ref ${ref} 不是当前分支上的提交：先把接手的工作落到分支上再结项`, EXIT_USAGE);
  }
  const leftover = await withTaskQuiet(hub, task, out, deps, () => withStateLock(hub, async () => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    if (pyEq(getOf(ts, "status"), "done")) throw new HubError(`主任务 ${task} 已经结项`, EXIT_USAGE);
    const path = purePathStr(hub.taskDir(task), "closed-by-owner.md");
    writeTextAtomic(path, `${note}${LF}`);
    ts.set("status", "done");
    ts.set("closed_by_owner", new Map<string, PyValue>([["ref", sha], ["note", purePathRelativePosix(path, hub.repo) as string], ["at", utcNow()]]));
    await hub.saveState(state);
    await hub.appendEvent("task.closed_by_owner", [["task", task], ["ref", sha]]);
    const left = await deps.tidyFinished(hub, ts, `${task} 已由站主接手结项（${head(sha, 12)}）：这一轮没有复审结论`, deps);
    await releaseDependents(hub, state, task); // 站主接手结项也算结项：依赖它的主任务照样放行
    await hub.saveState(state);
    return [left, await voidBudgetQueue(hub, task, "主任务已由站主接手结项")] as const; // 第 242 轮（候选 #130）
  }));
  out.print(`${task} 已由站主接手结项（${head(sha, 12)}）`);
  for (const item of leftover[0]) out.print(`结项收尾没做完：${item}`);
  if (leftover[1] !== null) out.print(leftover[1]);
  return EXIT_OK;
}

/** 合同端开工之前把主任务的基线挪到当前末端。 */
export async function cmdTaskRebase(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const reason = pyStrip(optional(args, "reason") || "");
  if (!reason) throw new HubError("--reason 要写明为什么挪基线（协调人会把它写进合同端的 brief）", EXIT_USAGE);
  const now = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  const previous = await withTaskQuiet(hub, task, out, deps, () => withStateLock(hub, async () => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    if (!pyEq(getOf(ts, "status"), "active")) throw new HubError(`主任务 ${task} 不在进行中`, EXIT_USAGE);
    if (contractStarted(ts)) {
      throw new HubError(`${task} 的合同端已经开工：合同的 base_sha 与基准测试都钉在旧基线上，不能再挪。要换基线就让合同端出新版本`, EXIT_BLOCKED);
    }
    if (pyEq(pyItem(ts, "base_head"), now)) {
      out.print(`${task} 的基线已经是当前末端 ${head(now, 10)}`);
      return null;
    }
    const before = pyStrValue(moveBase(ts, now));
    listOf(ts, "rebases").push(new Map<string, PyValue>([["at", utcNow()], ["head", now], ["previous", before], ["reason", reason]]));
    await hub.saveState(state);
    await hub.appendEvent("task.rebased", [["task", task], ["head", now], ["previous", before]]);
    await hub.deliver(meta(KERNEL, COORDINATOR, task, "核验"), new Map<string, PyValue>([
      ["摘要", `站主把 ${task} 的基线从 ${head(before, 10)} 挪到当前末端 ${head(now, 10)}`], ["提交", now], ["验证", "站主的 task rebase"], ["偏离", reason],
      ["需协调人决定", "合同端在新基线上写合同；brief 里写明挪基线的原因，并提醒合同端在新基线上核对规划引用的路径与接口"],
      ["证据", `.agent/mailbox/tasks/${task}-1-plan/report.md`],
    ]));
    return before;
  }));
  if (previous !== null) out.print(`${task} 的基线：${head(previous, 10)} → ${head(now, 10)}`);
  return EXIT_OK;
}

/** 合同端开工之前给主任务补依赖（规划之后才发现的）。 */
export async function cmdTaskAfter(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const reason = pyStrip(optional(args, "reason") || "");
  if (!reason) throw new HubError("--reason 要写明为什么要等（协调人会把它写进合同端的 brief）", EXIT_USAGE);
  const on = text(args, "on").split(",").map((item) => pyStrip(item)).filter(Boolean);
  const after = await withTaskQuiet(hub, task, out, deps, () => withStateLock(hub, async () => {
    const state = hub.loadState();
    const tasks = state.tasks();
    const ts = pyGet(tasks, task) as PyDict | null;
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    if (!pyEq(getOf(ts, "status"), "active")) throw new HubError(`主任务 ${task} 不在进行中`, EXIT_USAGE);
    const unknown = on.filter((item) => !tasks.has(item) || item === task);
    if (on.length === 0 || unknown.length > 0) throw new HubError(`--on 要写别的已登记主任务：${unknown.join("、") || "没写"}`, EXIT_USAGE);
    const cyclic = on.filter((item) => pyIter(orList(getOf(tasks.get(item) as PyValue, "after"))).some((name) => pyEq(name, task)));
    if (cyclic.length > 0) throw new HubError(`${cyclic.join("、")} 已经在等 ${task}：互相等就谁也开不了合同端`, EXIT_USAGE);
    if (contractStarted(ts)) {
      throw new HubError(`${task} 的合同端已经开工：合同钉在当前基线上。要等别的片，就让合同端出新版本，或者先停下这一片`, EXIT_BLOCKED);
    }
    const waiting = on.filter((item) => !pyEq(getOf(tasks.get(item) as PyValue, "status"), "done"));
    if (waiting.length === 0) {
      out.print(`${on.join("、")} 都已结项，不用等；要换到它们落地后的基线，用 task rebase`);
      return null;
    }
    const merged = [...new Set([...pyIter(orList(getOf(ts, "after"))).map(pyStrValue), ...waiting])].sort(cmpCodePoints);
    ts.set("after", merged);
    const mergedDeps = [...new Set([...pyIter(orList(getOf(ts, "after_deps"))).map(pyStrValue), ...merged, ...on])].sort(cmpCodePoints);
    ts.set("after_deps", mergedDeps);
    ts.delete("after_released"); // 以前的依赖放行过了：新加的这几个还没有
    listOf(ts, "after_added").push(new Map<string, PyValue>([["at", utcNow()], ["on", waiting], ["reason", reason]]));
    await hub.saveState(state);
    await hub.appendEvent("task.after_added", [["task", task], ["on", waiting], ["after", merged]]);
    await hub.deliver(meta(KERNEL, COORDINATOR, task, "核验"), new Map<string, PyValue>([
      ["摘要", `站主让 ${task} 等 ${waiting.join("、")} 结项再开工合同端`], ["提交", "无"], ["验证", "站主的 task after"], ["偏离", reason],
      ["需协调人决定", `规划照常；合同端先不开工。${waiting.join("、")} 结项后内核把基线挪到新末端、写信通知你，再开工合同端，brief 里写明为什么等`],
      ["证据", `.agent/mailbox/tasks/${task}-1-plan/report.md`],
    ]));
    return merged;
  }));
  if (after !== null) out.print(`${task} 的合同端等 ${after.join("、")} 结项`);
  return EXIT_OK;
}

/** 把卡在“已经开工”、其实没人在办的阶段标成 failed。 */
export async function cmdTaskUnstick(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const suffix = text(args, "stage");
  const reason = pyStrip(optional(args, "reason") || "");
  if (!reason) throw new HubError("--reason 要写明阶段为什么卡住（协调人会照它重新开工）", EXIT_USAGE);
  if (!STAGE_ORDER.includes(suffix)) throw new HubError(`阶段写后缀，例如 5-exec：${STAGE_ORDER.join("、")}`, EXIT_USAGE);
  await withTaskQuiet(hub, task, out, deps, () => withStateLock(hub, async () => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    const stage = pyItem(pyItem(ts, "stages"), suffix) as PyDict;
    if (!stageBusy(stage)) throw new HubError(`${task}-${suffix} 是 ${pyStrValue(pyItem(stage, "status"))}，没有卡在“已经开工”`, EXIT_USAGE);
    if (suffix === "5-exec") {
      const pid = markPid(hub, task);
      const runs = purePathStr(hub.repo, ".agent", "runs", pyStrValue(pyItem(ts, "contract_task")));
      const flying = isDirectory(runs)
        ? readdirSync(runs).filter((name) => ATTEMPT_DIR.test(name) && ATTEMPT_IN_FLIGHT.includes(getState(purePathStr(runs, name))))
        : [];
      if ((pyTruthy(pid) && deps.pidAlive(Number(pyIntOf(pid))) !== false) || flying.length > 0) {
        throw new HubError(`${task} 的执行端还在跑（${flying.join("、") || "执行标记"}）：等它跑完`, EXIT_BLOCKED);
      }
    }
    stage.set("status", "failed").set("note", `站主标成 failed：${reason}`);
    await hub.saveState(state);
    await hub.appendEvent("stage.unstuck", [["task", task], ["suffix", suffix], ["reason", reason]]);
    await hub.deliver(meta(KERNEL, COORDINATOR, task, "核验"), new Map<string, PyValue>([
      ["摘要", `站主把卡住的 ${task}-${suffix} 标成了 failed：它不在办，可以重新开工或返工`], ["提交", "无"], ["验证", "站主的 task unstick"],
      ["偏离", reason], ["需协调人决定", `照原来的安排给 ${STAGE_WORKER[suffix] as string} 重发开工（或返工），brief 照抄上一封`],
      ["证据", ".agent/mailbox/ledger/events.jsonl（stage.unstuck）"],
    ]));
  }));
  out.print(`${task}-${suffix} 已标成 failed`);
  return EXIT_OK;
}

const ATTEMPT_DIR = new RegExp("^attempt-[0-9][0-9][0-9]$");

/** 执行标记（ledger/exec-active/<task>.json）里的 pid；标记不在时 null。 */
function markPid(hub: Hub, task: string): PyValue {
  const mark = purePathStr(execMarks(hub), `${task}.json`);
  return isFile(mark) ? getOf(loads(readText(mark) || "{}"), "pid") : null;
}

/** 合同出下一版，max_attempts_total 改成 attempts；累计墙钟不够再跑 MIN_ATTEMPTS_LEFT 次时一并补足。交回（改动，问题）。 */
/** 第 157 轮：kit_hub.BUDGET_LINE：合同 Budget 的一行，只匹配到数字，行尾的说明照留。 */
const budgetLine = (key: string): ReturnType<typeof compilePy> => compilePy(`(?m)^- ${key}: *[0-9]+`);

export async function raiseBudget(hub: Hub, ts: PyDict, attempts: bigint, deps: EngineDeps = REAL_ENGINE_DEPS, minRemaining: number = MIN_ATTEMPTS_LEFT): Promise<[PyDict, string[]]> {
  const [plan, planned] = budgetPlan(hub, ts, attempts, minRemaining);
  if (planned.length > 0) return [new Map(), planned];
  if (pyTruthy(getOf(pyItem(ts, "contract"), "dispatched"))) {
    const problems = await bumpContractVersion(hub, ts);
    if (problems.length > 0) return [new Map(), problems];
  }
  const [md] = contractPaths(hub, ts);
  let contract = readText(md);
  const wall = pyItem(plan, "wall_total") as PyValue[];
  for (const [key, value] of [["max_attempts_total", attempts], ["max_wall_seconds_total", wall[1] as bigint]] as const) {
    contract = subn(budgetLine(key), `- ${key}: ${value}`, contract)[0];
  }
  writeFileSync(md, contract, "utf8");
  const change = new Map<string, PyValue>([
    ["key", pyItem(pyItem(ts, "contract"), "key")], ["attempts", pyItem(plan, "attempts")], ["wall_total", wall],
  ]);
  return [change, await deps.revalidateContract(hub, ts, deps)];
}

/**
 * kit_hub.budget_plan（第 234 轮拆出，config hub budget 的预览也用）：raiseBudget 动手之前的核对与计算，不写文件。计划的 attempts、wall_total 是合同
 * Budget 的（现在，追加之后），version 是合同版本的（现在，追加之后：派遣过的出下一版），used 是各版本已领取的 attempt 数。
 */
export function budgetPlan(hub: Hub, ts: PyDict, attempts: bigint, minRemaining: number = MIN_ATTEMPTS_LEFT): [PyDict, string[]] {
  const budget = orMap(getOf(loads(readText(contractPaths(hub, ts)[1]) || "{}"), "budget"));
  const used = budgetUsage(hub, ts);
  const effectiveMin = Math.max(1, Math.floor(minRemaining));
  const need = BigInt(used.attempts_started + effectiveMin);
  const total = pyGet(budget, "max_attempts_total");
  if (attempts < need || attempts <= pyIntOf(pyTruthy(total) ? total : 0n) || attempts > 20n) {
    return [new Map(), [`--attempts 要大于现在的 ${pyStrValue(total)}、不超过 20，而且至少 ${need}（已用掉 ${used.attempts_started} 次，返工之后还要留一次）`]];
  }
  const perAttempt = pyGet(budget, "max_wall_seconds_per_attempt");
  const wallTotal = pyGet(budget, "max_wall_seconds_total");
  const wanted = pyIntOf(used.wall_seconds_used + effectiveMin * pyFloatOf(pyTruthy(perAttempt) ? perAttempt : 0n));
  const current = pyIntOf(pyTruthy(wallTotal) ? wallTotal : 0n);
  const wall = current > wanted ? current : wanted;
  // 第 157 轮：两行都找得到才出新版本（原来先复制出新版本才发现找不到，留下一份没人认的 md 与一条 contract.bumped）
  const existing = readText(contractPaths(hub, ts)[0]);
  for (const key of ["max_attempts_total", "max_wall_seconds_total"]) {
    if (budgetLine(key).finditer(existing).length !== 1) return [new Map(), [`合同 Budget 里找不到唯一的“- ${key}:”行`]];
  }
  const version = pyIntOf(pyItem(pyItem(ts, "contract"), "version"));
  const next = pyTruthy(getOf(pyItem(ts, "contract"), "dispatched")) ? version + 1n : version;
  return [new Map<string, PyValue>([
    ["attempts", [total, attempts]], ["wall_total", [wallTotal, wall]], ["version", [version, next]], ["used", BigInt(used.attempts_started)],
  ]), []];
}

/** re.subn(pattern, 字面的替换文字, text)：只用于不会空匹配、替换文字里没有反向引用的模式。 */
function subn(pattern: ReturnType<typeof compilePy>, replacement: string, value: string): [string, number] {
  const points = codePoints(value);
  const found = pattern.finditer(value);
  let result = "";
  let at = 0;
  for (const match of found) {
    result += points.slice(at, match.start).join("") + replacement;
    at = match.end;
  }
  return [result + points.slice(at).join(""), found.length];
}

/** 站主改主任务的花费上限（第 136 轮）：被上限扣下的信改成当时到点，下一步照常放回、接着做。 */
export async function cmdTaskCap(args: CommandArgs, out: CommandOut = new PyOut()): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const reason = pyStrip(optional(args, "reason") || "");
  if (!reason) throw new HubError("--reason 要写明为什么改上限（会记进事件）", EXIT_USAGE);
  const usd = args["usd"] ?? null;
  const tokens = args["tokens"] ?? null;
  if (usd === null && tokens === null) throw new HubError("--usd 与 --tokens 至少给一个", EXIT_USAGE);
  checkSpendCap(usd, tokens);
  const [limits, released] = await withStateLock(hub, async () => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    if (!ts.has("spend_cap")) ts.set("spend_cap", new Map<string, PyValue>([["usd", null], ["tokens", null]]));
    const cap = ts.get("spend_cap") as PyDict;
    if (usd !== null) cap.set("usd", usd);
    if (tokens !== null) cap.set("tokens", tokens);
    const now = utcNow();
    let count = 0;
    const held = pyGet(ts, "held");
    for (const item of pyTruthy(held) ? pyIter(held) : []) {
      if (pyTruthy(pyGet(item, "cap"))) {
        (item as PyDict).set("until", now);
        count += 1;
      }
    }
    await hub.saveState(state);
    await hub.appendEvent("spend_cap.set", [["task", task], ["usd", pyGet(cap, "usd")], ["tokens", pyGet(cap, "tokens")], ["reason", reason],
      ["released", BigInt(count)]]);
    return [cap, count] as const;
  });
  out.print(`${task} 的花费上限改为 ${describeSpendCap(limits)}${released ? `；扣下的 ${released} 批信下一步放回，接着做` : ""}`);
  return EXIT_OK;
}

/** 合同的 attempt 预算用完了：出新版本合同追加预算。 */
export async function cmdTaskBudget(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const reason = pyStrip(optional(args, "reason") || "");
  if (!reason) throw new HubError("--reason 要写明为什么追加（会记进事件）", EXIT_USAGE);
  const attempts = pyIntOf(args["attempts"] ?? null);
  const change = await withTaskQuiet(hub, task, out, deps, () => ownerBudget(hub, task, attempts, reason, {}, deps));
  printBudgetRaised(out, task, attempts, change);
  return EXIT_OK;
}

/**
 * config hub budget 另给的几样（kit_hub.owner_budget 的 dry_run、check、after、notes）：dryRun 只核对（不拿锁、什么也不写），交回 budgetPlan 的计划；
 * check 在读出状态之后、别的核对之前（令牌）；after 在存完状态、放锁之前（审计）；notes 只随 dryRun 给（预览）：执行端正在办写进它、不拒绝。
 */
export interface OwnerBudgetOptions {
  readonly dryRun?: boolean;
  readonly check?: (state: HubState, ts: PyValue) => void;
  readonly after?: (change: PyDict, problems: readonly string[]) => void;
  readonly notes?: string[];
}

/** B7：不重入状态锁的预算追加核心（ownerBudget 在锁内调用；ownerSend 单跳恢复在已持锁内直接调用）。 */
export async function applyBudgetRaise(
  hub: Hub,
  state: HubState,
  ts: PyDict | null,
  task: string,
  attempts: bigint,
  reason: string,
  options: OwnerBudgetOptions & { readonly saveState?: boolean; readonly extraAttempts?: bigint } = {},
  deps: EngineDeps = REAL_ENGINE_DEPS,
): Promise<PyDict> {
  options.check?.(state, ts);
  if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
  const status = getOf(ts, "status");
  const key = getOf(pyItem(ts, "contract"), "key");
  if (pyEq(status, "done") || pyEq(status, "stopped") || !pyTruthy(key)) {
    throw new HubError(`${task} 是 ${pyStrValue(status)}、合同 ${pyTruthy(key) ? pyStrValue(key) : "还没写"}：没有可追加预算的执行阶段`, EXIT_USAGE);
  }
  if (execRunning(hub, task, ts, deps)) {
    if (options.notes === undefined) throw new HubError(`${task} 的执行端正在办：等它交付再追加`, EXIT_BLOCKED);
    options.notes.push(budgetExecQueueNote(task)); // 第 242 轮（候选 #130）：带令牌确认的不再拒绝，排队等 runner 在下一步开始前取走
  }
  const minRemaining = options.extraAttempts !== undefined ? Math.min(MIN_ATTEMPTS_LEFT, Math.max(1, Number(options.extraAttempts))) : MIN_ATTEMPTS_LEFT;
  const [raised, problems] = options.dryRun ? budgetPlan(hub, ts, attempts, minRemaining) : await raiseBudget(hub, ts, attempts, deps, minRemaining);
  if (raised.size > 0 && options.dryRun !== true) {
    (pyItem(ts, "exec") as PyDict).set("attempts_left", attemptsLeft(hub, ts));
    if (options.saveState !== false) await hub.saveState(state); // 新版本合同已经写下：问题也要记在状态里，不然下一次升版撞上同名文件
    const extraPairs: Array<readonly [string, PyValue]> = options.extraAttempts !== undefined ? [["extra_attempts", options.extraAttempts]] : [];
    await hub.appendEvent("budget.raised", [
      ["task", task], ["reason", reason], ...extraPairs, ...[...raised].map(([name, value]) => [String(name), value] as const),
    ]);
    options.after?.(raised, problems);
  }
  if (problems.length > 0) throw new HubError(`预算没有追加成：${problems.join("；")}`, EXIT_BLOCKED);
  return raised;
}

/** kit_hub.owner_budget（第 234 轮从 cmdTaskBudget 抽出；调用方先拿 withTaskQuiet）：拿着信箱的状态锁核对主任务、追加预算（raiseBudget）、记事件。 */
export async function ownerBudget(hub: Hub, task: string, attempts: bigint, reason: string, options: OwnerBudgetOptions = {},
  deps: EngineDeps = REAL_ENGINE_DEPS): Promise<PyDict> {
  const body = async (): Promise<PyDict> => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    return applyBudgetRaise(hub, state, ts, task, attempts, reason, options, deps);
  };
  return options.dryRun ? body() : withStateLock(hub, body);
}

/** kit_hub.budget_raised：追加之后告诉站主的一行（task budget 与 config hub budget 不带 --json 时）。 */
export function printBudgetRaised(out: CommandOut, task: string, attempts: bigint, change: PyDict): void {
  out.print(`${task} 的预算追加到 ${attempts} 次（合同 ${pyStrValue(pyItem(change, "key"))}）。接着用 send 回复协调人，让它给执行端重发返工`);
}

/** kit_hub.exec_running：执行端正在办：执行阶段已经开工、还没交付，或者执行标记记的进程还在（第 242 轮从 ownerBudget 拆出，排队的预算追加也用）。 */
export function execRunning(hub: Hub, task: string, ts: PyDict, deps: EngineDeps = REAL_ENGINE_DEPS): boolean {
  const pid = markPid(hub, task);
  return stageBusy(pyItem(pyItem(ts, "stages"), "5-exec")) || (pyTruthy(pid) && deps.pidAlive(Number(pyIntOf(pid))) !== false);
}

/**
 * kit_hub.runner_busy（第 242 轮，config hub budget 据此排队）：主任务的 runner 正在办手上这一步：它的 runner 锁有人拿着（withTaskQuiet 的 busy 认的
 * 就是这个）；串行的 hub（总锁不在 supervisor 手里）办所有主任务的信，也算。
 */
export function runnerBusy(hub: Hub, task: string, deps: EngineDeps = REAL_ENGINE_DEPS): boolean {
  return lockAlive(runnerLock(hub, task), deps) || (lockAlive(runnerLock(hub, null), deps) && !supervisorAlive(hub, deps));
}

// --- 站主追加预算排队（第 242 轮，候选 #130）：kit_hub.py 的同名一节 -------------------------------------------------------------------------
// 12-04 04:47Z 起站主给 T099 追加 attempt，脚本每 15 秒试一次，一个多小时 200 多次全被拒：runner 几乎一直在办步骤，执行端在跑时也拒。现在 config hub
// budget 带令牌确认时碰上这两种情况就排队：待办记在主任务目录下（budgetqueue.ts），runner 在两步之间取走，照原规则重核、追加，结果写信告诉站主。

/** kit_hub.BUDGET_EXEC_QUEUE_NOTE：config hub budget --dry-run 的 notes：执行端正在办（确认会排队）。 */
export const budgetExecQueueNote = (task: string): string => `${task} 的执行端正在办：确认后会排队，等它交付、runner 在下一步开始前取走再追加`;

/**
 * kit_hub.task_facts：站主命令的令牌里 task 一项的取值（replyTask 取它的 sha256）：主任务的 status、九个阶段各自的 status、待用的 owner_rework 与
 * owner_carry、合同版本；没登记是 null。第 242 轮从 replyTask 拆出：排队的预算追加要在 runner 里重算、逐项比。
 */
export function taskFacts(ts: PyValue): PyDict | null {
  if (!(ts instanceof Map)) return null;
  const objectOf = (value: PyValue | undefined): PyDict => (value instanceof Map ? (value as PyDict) : new Map());
  const stages = objectOf(ts.get("stages"));
  const facts = new Map<string, PyValue>([
    ["status", ts.get("status") ?? null],
    ["stages", new Map<string, PyValue>(STAGE_ORDER.map((suffix) => [suffix, objectOf(stages.get(suffix)).get("status") ?? null]))],
    ["owner_rework", ts.get("owner_rework") ?? null], ["owner_carry", ts.get("owner_carry") ?? null],
    ["contract_version", objectOf(ts.get("contract")).get("version") ?? null],
  ]);
  // T108 P3: pending_ballot 纳入令牌
  const pendingBallot = ts.get("pending_ballot");
  if (pendingBallot instanceof Map) {
    facts.set("pending_ballot", new Map<string, PyValue>([
      ["ballot_id", pendingBallot.get("ballot_id") ?? null],
      ["question_msg_id", pendingBallot.get("question_msg_id") ?? null],
    ]));
  }
  return facts;
}

/**
 * kit_hub.budget_contract_facts：config hub budget 令牌里 contract 一项的取值（budgetContract 取它的 sha256）：现在的合同键、派遣过没有、合同 JSON 的
 * Budget 段；没登记、合同还没写是 null。第 242 轮从 budgetContract 拆出。
 */
export function budgetContractFacts(hub: Hub, ts: PyValue): PyDict | null {
  const contract = ts instanceof Map && ts.get("contract") instanceof Map ? (ts.get("contract") as PyDict) : new Map<string, PyValue>();
  const key = contract.get("key") ?? null;
  if (!pyTruthy(key)) return null;
  const budget = getOf(loads(readText(contractPaths(hub, ts as PyDict)[1]) || "{}"), "budget");
  return new Map<string, PyValue>([["key", key], ["dispatched", pyTruthy(contract.get("dispatched") ?? null)], ["budget", budget]]);
}

/**
 * kit_hub.queue_budget：把站主的预算追加记成待办（config hub budget 带令牌确认、runner 或执行端正在办时）：在信箱的状态锁里先 check（令牌），再照
 * ownerBudget 的规矩核一遍（没登记、已结项、已停止、合同还没写，与 budgetPlan 的上限规则：不合的照旧拒），写下待办，同一主任务再排就覆盖。audit（待办）
 * 记审计、交回审计编号。交回（待办, 被覆盖的那一份或 null）。
 */
export async function queueBudget(hub: Hub, task: string, attempts: bigint, reason: string, token: string,
  check: (state: HubState, ts: PyValue) => void, audit: (record: PyDict) => string): Promise<[PyDict, PyDict | null]> {
  return withStateLock(hub, async () => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    check(state, ts);
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    const status = getOf(ts, "status");
    const key = getOf(pyItem(ts, "contract"), "key");
    if (pyEq(status, "done") || pyEq(status, "stopped") || !pyTruthy(key)) {
      throw new HubError(`${task} 是 ${pyStrValue(status)}、合同 ${pyTruthy(key) ? pyStrValue(key) : "还没写"}：没有可追加预算的执行阶段`, EXIT_USAGE);
    }
    const [plan, problems] = budgetPlan(hub, ts, attempts);
    if (problems.length > 0) throw new HubError(`预算没有追加成：${problems.join("；")}`, EXIT_BLOCKED);
    const previous = readBudgetQueue(hub, task);
    const record = new Map<string, PyValue>([
      ["task", task], ["attempts", attempts], ["reason", reason], ["state", token],
      ["facts", new Map<string, PyValue>([["task", taskFacts(ts)], ["contract", budgetContractFacts(hub, ts)]])],
      ["contract", pyItem(pyItem(ts, "contract"), "key")], ["plan", plan], ["at", utcNow()],
    ]);
    record.set("audit", audit(record));
    writeTextAtomic(budgetQueuePath(hub, task), `${dumps(record, { ensureAscii: false, indent: 2, sortKeys: true })}${LF}`);
    await hub.appendEvent("budget.queued", [["task", task], ["attempts", attempts], ["contract", record.get("contract") ?? null],
      ["audit", record.get("audit") ?? null], ["replaced", pyTruthy(previous) ? pyGet(previous, "at") : null]]);
    return [record, previous] as [PyDict, PyDict | null];
  });
}

/** kit_hub.budget_queued：排上之后告诉站主的一句（config hub budget 的文字与 --json 的 notes）。 */
export function budgetQueued(task: string, record: PyDict, previous: PyDict | null): string {
  return `${task} 的预算追加（到 ${pyStrValue(pyItem(record, "attempts"))} 次）已排队，runner 在下一步开始前取走，取走之后内核写信告诉站主追加了没有${
    pyTruthy(previous) ? `；覆盖了 ${pyStrValue(pyGet(previous, "at"))} 排的那一份（到 ${pyStrValue(pyGet(previous, "attempts"))} 次）` : ""}`;
}

/**
 * kit_hub.budget_drift：排队时与现在的令牌各项比，除了执行端的进度（执行阶段的状态、合同派遣过没有）还变了哪几项，写成 task.status、task.stages.7-audit-post、
 * contract.budget 这样；待办里没记各项的当成全变了。
 */
export function budgetDrift(then: PyValue, now: PyDict): string[] {
  if (!(then instanceof Map)) return ["facts"];
  const changed: string[] = [];
  for (const part of ["task", "contract"]) {
    const old = then.get(part) ?? null;
    const fresh = now.get(part) ?? null;
    if (!(old instanceof Map && fresh instanceof Map)) {
      if (!pyEq(old, fresh)) changed.push(part);
      continue;
    }
    for (const key of [...new Set([...old.keys(), ...fresh.keys()].map(String))].sort(cmpCodePoints)) {
      if (part === "contract" && key === "dispatched") continue;
      const before = old.get(key) ?? null;
      const after = fresh.get(key) ?? null;
      if (part === "task" && key === "stages" && before instanceof Map && after instanceof Map) {
        for (const suffix of [...new Set([...before.keys(), ...after.keys()].map(String))].sort(cmpCodePoints)) {
          if (suffix !== "5-exec" && !pyEq(before.get(suffix) ?? null, after.get(suffix) ?? null)) changed.push(`task.stages.${suffix}`);
        }
      } else if (!pyEq(before, after)) {
        changed.push(`${part}.${key}`);
      }
    }
  }
  return changed;
}

/**
 * kit_hub.take_budget_queue：runner 在两步之间取走主任务的待办（第 242 轮）：执行端还在办就留着（下一步再看）；令牌各项除了执行端的进度还变了别的就不追加；
 * 不然照 ownerBudget 重核（新上限大于现在的、至少已用加 2、不超过 20）、追加（合同出新版本、记 budget.raised）。追加了没有都写信告诉站主，待办删掉（办的
 * 期间站主又排了新的一份就留着它）。交回追加了没有，没有待办或还留着是 null。
 */
export async function takeBudgetQueue(hub: Hub, task: string, deps: EngineDeps = REAL_ENGINE_DEPS): Promise<boolean | null> {
  const record = readBudgetQueue(hub, task);
  if (record === null) return null;
  const state = hub.loadState();
  const ts = pyGet(state.tasks(), task) as PyDict | null;
  if (ts !== null && !pyEq(getOf(ts, "status"), "done") && !pyEq(getOf(ts, "status"), "stopped") && execRunning(hub, task, ts, deps)) return null;
  const attempts = pyGet(record, "attempts");
  let change: PyDict | null = null;
  let why = "";
  const facts = new Map<string, PyValue>([["task", taskFacts(ts)], ["contract", budgetContractFacts(hub, ts)]]);
  const drift = budgetDrift(pyGet(record, "facts"), facts);
  try {
    if (drift.length > 0) throw new HubError(`预览之后变的不只是执行端的进度（${drift.join("、")}）：没有追加`, EXIT_BLOCKED);
    if (typeof attempts !== "bigint") throw new HubError(`待办里的上限不是整数（${pyReprValue(attempts)}）：没有追加`, EXIT_BLOCKED);
    const reason = pyGet(record, "reason");
    change = await ownerBudget(hub, task, attempts, pyTruthy(reason) ? pyStrValue(reason) : "", {}, deps);
  } catch (error) {
    if (!(error instanceof HubError)) throw error;
    why = error.message;
  }
  await withStateLock(hub, async () => {
    if (pyEq(readBudgetQueue(hub, task), record)) unlinkSync(budgetQueuePath(hub, task));
  });
  await hub.appendEvent("budget.queue_taken", [["task", task], ["attempts", attempts], ["queued_at", pyGet(record, "at")], ["audit", pyGet(record, "audit")],
    ["raised", change !== null], ["contract", change !== null ? pyItem(change, "key") : null]]);
  if (change !== null) {
    const old = pyItem(change, "attempts");
    await hub.deliver(meta(KERNEL, OWNER, task, "核验"), new Map<string, PyValue>([
      ["摘要", `排队的预算追加办了：${task} 的 attempt 预算追加到 ${pyStrValue(attempts)} 次（合同 ${pyStrValue(pyItem(change, "key"))}）`],
      ["提交", "无"],
      ["验证", `runner 在两步之间取走 ${pyStrValue(pyGet(record, "at"))} 排的待办，照原规则重核通过：新上限大于现在的 ${pyStrValue(Array.isArray(old) ? old[0] ?? null : null)}、`
        + `至少已用加 2、不超过 20${pyEq(facts, pyGet(record, "facts")) ? "" : "；预览之后变的只有执行端的进度，照新状态重核"}`],
      ["偏离", "无"], ["需协调人决定", `请站主接着用 themis hub send ${task} --type 回复 告诉协调人，让它给执行端重发返工`],
      ["证据", ".agent/mailbox/ledger/events.jsonl（budget.raised）"],
    ]));
  } else {
    await hub.deliver(meta(KERNEL, OWNER, task, "阻塞"), new Map<string, PyValue>([
      ["摘要", `排队的预算追加没办：${task} 的 attempt 预算没有追加（${pyStrValue(pyGet(record, "at"))} 排的，到 ${pyStrValue(attempts)} 次）`],
      ["提交", "无"], ["验证", head(why, 1500)], ["偏离", "无"],
      ["需协调人决定", `还要追加就重新预览、确认（config hub budget），或用 themis hub task budget ${task}`],
      ["证据", ".agent/mailbox/ledger/events.jsonl（budget.queue_taken）"],
    ]));
  }
  return change !== null;
}

/** 已结项的主任务：补做结项收尾。 */
export async function cmdTaskCleanup(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const leftover = await withTaskQuiet(hub, task, out, deps, () => withStateLock(hub, async () => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    if (!pyEq(getOf(ts, "status"), "done")) throw new HubError(`主任务 ${task} 还没结项：进行中的阶段要用这些 worktree`, EXIT_USAGE);
    const left = await deps.tidyFinished(hub, ts, `${task} 已结项：这一轮没有复审结论，由后面的 attempt 取代`, deps);
    await hub.saveState(state);
    return left;
  }));
  for (const item of leftover) out.print(`没做完：${item}`);
  out.print(`${task} 的结项收尾：${leftover.length === 0 ? "已完成" : `${leftover.length} 处没做完`}`);
  return leftover.length === 0 ? EXIT_OK : EXIT_FAIL;
}

/** 站主给协调人发信（回复、停止）。stdin 是 --file - 时读的文字（缺省读本进程的标准输入）。 */
export async function cmdSend(args: CommandArgs, out: CommandOut = new PyOut(), stdin: () => string = readStdin): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const choice = optional(args, "choice");
  const fileArg = optional(args, "file");
  const kind = text(args, "type");
  const task = text(args, "task");

  // B5: 未给 --choice 时 --file 仍必填；给了 --choice 且未给 --file 时由 pending_ballot 自动生成正文
  let body: string;
  if (choice !== null && fileArg === null) {
    if (kind !== "回复") throw new HubError("--choice 只能随“回复”发", EXIT_USAGE);
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    if (ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    const pending = ts.get("pending_ballot");
    if (!(pending instanceof Map)) throw new HubError(`主任务 ${task} 没有待处理的选票`, EXIT_USAGE);
    const ballotId = pyStrValue(pending.get("ballot_id") ?? "");
    const ballot = pending.get("ballot") as PyDict;
    const options = (ballot.get("options") ?? []) as Array<PyDict>;
    const validKeys = options.map((o) => pyStrValue(o.get("key") ?? ""));
    const normalizedChoice = parseOwnerBallotChoice(choice, "", validKeys, ballotId);
    const option = options.find((o) => pyStrValue(o.get("key") ?? "") === normalizedChoice);
    if (!option || normalizedChoice === null) throw new HubError(`选票 ${ballotId} 没有选项 ${choice}`, EXIT_USAGE);
    body = `选 ${normalizedChoice}（${ballotId}：${pyStrValue(option.get("label") ?? "")}）`;
  } else if (choice === null && fileArg === null) {
    throw new HubError("必须提供 --file（或对存在待处理选票的回复提供 --choice）", EXIT_USAGE);
  } else {
    body = fileArg !== "-" ? pyReadText(fileArg as string) : stdin();
  }

  const owner = ownerLetter(args, body, choice);
  const voided: string[] = [];
  const sent = await ownerSend(hub, owner, { check: (_state, ts) => refuseStop(owner, ts), voided });
  printOwnerSent(out, sent.msg, sent.decision, sent.carry, sent.deferred, sent.ballot);
  for (const line of voided) out.print(line); // 第 242 轮（候选 #130）
  return EXIT_OK;
}

/**
 * kit_hub.refuse_stop（第 238 轮，候选 #116）：send --type 停止 只发给进行中（active、blocked）的主任务，没登记的、已结项的、已停止的拒收，说法与
 * 退出码同 config hub stop（stopTarget，它在自己的 check 里报）。在信箱的状态锁里、落信之前核对：已结项的不再被改成 stopped。
 */
function refuseStop(owner: OwnerLetter, ts: PyValue): void {
  if (owner.kind !== "停止") return;
  if (!(ts instanceof Map)) throw new HubError(`没有登记主任务 ${owner.task}`, EXIT_USAGE);
  const status = ts.get("status") ?? null;
  if (pyEq(status, "done") || pyEq(status, "stopped")) throw new HubError(`主任务 ${owner.task} 已${pyEq(status, "done") ? "结项" : "停止"}`, EXIT_USAGE);
}

/** 站主的一封信：命令行的取值与校验过的信头、正文栏目（ownerLetter 交出，ownerSend 落信）。 */
export interface OwnerLetter {
  readonly task: string;
  readonly kind: string;
  readonly replyTo: string | null;
  readonly rework: string | null;
  readonly carry: string | null;
  readonly factsChecked: boolean;
  readonly decision: boolean;
  readonly noDecision: boolean;
  readonly choice: string | null;
  readonly meta: Map<string, string>;
  readonly fields: Map<string, PyValue>;
}

/**
 * kit_hub.owner_letter（第 231 轮从 cmdSend 抽出，config hub reply 也用）：站主的信落信之前、不看状态的那几条校验（字数、--rework、--carry、
 * --facts-checked、--decision 的规矩与 letterErrors）。args 的键同 send 的 Namespace（config hub reply 照它搭一份）。
 */
export function ownerLetter(args: CommandArgs, body: string, choice?: string | null): OwnerLetter {
  const task = text(args, "task");
  const kind = text(args, "type");
  const rework = optional(args, "rework");
  const factsChecked = pyTruthy(args["facts_checked"] ?? false);
  const summary = pyStrip(body);
  if (codePoints(summary).length > MAX_OWNER_CHARS) {
    throw new HubError(`信有 ${codePoints(summary).length} 字，超过 ${MAX_OWNER_CHARS} 字：压缩一下，或把细节写进仓库里的文件、在信里给路径`, EXIT_USAGE);
  }
  const fields = new Map<string, PyValue>(FIELDS.map((key) => [key, "无"]));
  fields.set("摘要", summary || "无");
  const replyTo = optional(args, "reply_to");
  const letter = meta(OWNER, COORDINATOR, task, kind, replyTo || "none");
  if (rework) {
    if (kind !== "回复" || !STAGE_ORDER.includes(rework) || rework === "3j-jev" || rework === "6j-jev") {
      throw new HubError("--rework 只能随“回复”发，写阶段后缀（例如 2-contract；JEV 不用返工）", EXIT_USAGE);
    }
    fields.set("需协调人决定", `站主要求 ${task}-${rework} 返工：给它发“返工”，brief 写清站主要改的地方`);
  }
  const carry = optional(args, "carry");
  if (carry !== null && (rework !== "2-contract" || !CARRY_NAME_RE.test(carry))) {
    throw new HubError("--carry 只能随 --rework 2-contract 发，写 attempt 的目录名（例如 attempt-001）", EXIT_USAGE);
  }
  if (factsChecked) {
    if (kind !== "回复") throw new HubError("--facts-checked 只能随“回复”发", EXIT_USAGE);
    fields.set("需协调人决定", "站主已核实规划依赖的仓库外事实（结果见摘要）：开工合同端时把核实结果写进 brief");
  }
  const decision = pyTruthy(args["decision"] ?? false);
  const noDecision = pyTruthy(args["no_decision"] ?? false);
  if ((decision || noDecision) && kind !== "回复") throw new HubError("--decision、--no-decision 只能随“回复”发", EXIT_USAGE);
  const explicitChoice = choice !== undefined ? choice : optional(args, "choice");
  if (explicitChoice !== null) {
    if (kind !== "回复") throw new HubError("--choice 只能随“回复”发", EXIT_USAGE);
    if (rework !== null || carry !== null || factsChecked) {
      throw new HubError("--choice 不能与 --rework、--carry、--facts-checked 同时使用", EXIT_USAGE);
    }
  }
  const errors = letterErrors(letter, fields, pySplitlines(fields.get("摘要") as string).length + 5);
  if (errors.length > 0) throw new HubError(errors.join("；"), EXIT_USAGE);
  return { task, kind, replyTo, rework, carry, factsChecked, decision, noDecision, choice: explicitChoice, meta: letter, fields };
}

/** ownerSend 交回的：落下的 msg-id（预览或单跳恢复时 null）、记没记为站主决定、指名的 attempt 与它只差 Scope 的越界。 */
export interface OwnerSent {
  readonly msg: string | null;
  readonly decision: boolean;
  readonly carry: string | null;
  readonly deferred: string[];
  readonly ballot?: {
    readonly ballot_id: string;
    readonly choice: string;
    readonly action_kind: string;
    readonly delivered_msg?: string | null;
  } | null;
}

/**
 * config hub reply 另给的三样（kit_hub.owner_send 的 dry_run、check、after）：dryRun 是预览（不拿锁，核对完就交回、msg 是 null，什么也不写）；
 * check 在读出状态之后、别的核对之前（令牌与被回的信）；after 在存完状态、放锁之前（审计）。
 */
export interface OwnerSendOptions {
  readonly dryRun?: boolean;
  readonly check?: (state: HubState, ts: PyValue) => void;
  readonly after?: (msg: string, decision: boolean) => void;
  /** 第 242 轮（候选 #130）：停止信落下时站主排队的预算追加作废，说的那一句加进来（给了的话）。 */
  readonly voided?: string[];
  readonly deps?: EngineDeps;
}

function toPlainBallotOption(opt: PyDict): BallotOption {
  return {
    key: pyStrValue(opt.get("key") ?? "") as BallotOption["key"],
    label: pyStrValue(opt.get("label") ?? ""),
    impact: pyStrValue(opt.get("impact") ?? ""),
    action_kind: pyStrValue(opt.get("action_kind") ?? "") as BallotOption["action_kind"],
    target_stage: pyStrValue(opt.get("target_stage") ?? "") as BallotOption["target_stage"],
    mark_facts_checked: opt.get("mark_facts_checked") === true,
    extra_attempts: pyStrValue(opt.get("extra_attempts") ?? "0") as BallotOption["extra_attempts"],
    exec_mode: pyStrValue(opt.get("exec_mode") ?? "NONE") as BallotOption["exec_mode"],
    action_note: pyStrValue(opt.get("action_note") ?? ""),
  };
}

function rollbackCreatedFiles(files: readonly string[]): void {
  for (const file of files) {
    try {
      if (existsSync(file)) unlinkSync(file);
    } catch {
      // ignore rollback error
    }
  }
}

/** kit_hub.owner_send（第 231 轮从 cmdSend 抽出）：拿着信箱的状态锁核对主任务、落信、改状态。 */
export async function ownerSend(hub: Hub, owner: OwnerLetter, options: OwnerSendOptions = {}): Promise<OwnerSent> {
  const { task, kind, replyTo, rework, carry, factsChecked, noDecision, meta: letter, fields } = owner;
  const ownerChoice = owner.choice;
  const deps = options.deps ?? REAL_ENGINE_DEPS;
  let decision = owner.decision;
  let deferred: string[] = [];
  let ballotResult: OwnerSent["ballot"] = null;
  const body = async (): Promise<string | null> => {
    const state = hub.loadState();
    const ts = pyGet(state.tasks(), task) as PyDict | null;
    options.check?.(state, ts);
    if (decision && ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    // 第 50 轮：合同写出来之前，站主对“提问”的答复就是规划的决定，默认记下、附进之后的合同
    decision = decision || (!noDecision && ts !== null && kind === "回复" && !rework
      && !pyTruthy(getOf(orMap(getOf(ts, "contract")), "version")) && answersQuestion(hub, replyTo));
    if (rework && ts === null) throw new HubError(`没有登记主任务 ${task}`, EXIT_USAGE);
    // 第 230 轮（候选 #108）：合同还没重写，只差 Scope 的越界先不算（carryProblem，第 235 轮起与协调人给合同端的返工共用）
    const problem = carry !== null ? carryProblem(hub, ts as PyDict, carry) : null;
    if (problem !== null) throw new HubError(problem, EXIT_USAGE);
    if (carry !== null) { // carryable 放过的越界只剩只差 Scope 的那一种
      const scope = purePathStr(hub.repo, ".agent", "runs", pyStrValue(pyItem(ts as PyDict, "contract_task")), carry, "scope.json");
      const violations = getOf(loads(readText(scope) || "{}"), "violations");
      deferred = pyIter(pyTruthy(violations) ? violations : []).map((item) => pyStrValue(pyItem(item, "path")));
    }
    if (factsChecked && !pyTruthy(getOf(orMap(getOf(ts ?? new Map(), "external_facts")), "pending"))) {
      const early = ts !== null && !pyEq(pyItem(pyItem(pyItem(ts, "stages"), "1-plan"), "status"), "delivered");
      throw new HubError(`${task} 没有待核实的仓库外事实${early
        ? "：规划端还没交付，事实在交付时才登记。这次先不带 --facts-checked 回复（核实结果写进正文），交付后内核会再来信" : ""}`, EXIT_USAGE);
    }
    if (ownerChoice !== null && (ts === null || !ts.has("pending_ballot"))) {
      throw new HubError(`主任务 ${task} 没有待处理的选票`, EXIT_USAGE);
    }

    // T108 P3: 选票消费三层优先级
    let pendingSupersededEvent: { event: string; ballotId: string } | null = null;
    if (ts !== null && ts.has("pending_ballot")) {
      const pendingBallot = ts.get("pending_ballot") as PyDict;
      const ballotId = pyStrValue(pendingBallot.get("ballot_id") ?? "");
      const questionMsgId = pyStrValue(pendingBallot.get("question_msg_id") ?? "");
      const ballotData = pendingBallot.get("ballot") as PyDict;
      const ballotOptions = (ballotData instanceof Map && Array.isArray(ballotData.get("options"))
        ? ballotData.get("options")
        : []) as Array<PyDict>;
      const validKeys = ballotOptions.map((o) => pyStrValue(o.get("key") ?? ""));

      // 优先级 1: 手工指令（--rework / 停止）优先清票
      if (rework || kind === "停止") {
        pendingSupersededEvent = { event: "ballot.superseded_by_manual", ballotId };
      } else if (kind === "回复") {
        const replyText = pyStrValue(fields.get("摘要") ?? "");
        const replyToMatches = !replyTo || replyTo === questionMsgId || replyTo === "none";
        if (replyToMatches) {
          // 优先级 2: 解析选项（非法选项抛 HubError(EXIT_USAGE)，保票零写入）
          const parsedChoice = parseOwnerBallotChoice(ownerChoice, replyText, validKeys, ballotId);
          if (parsedChoice !== null) {
            const optionMap = ballotOptions.find((o) => pyStrValue(o.get("key") ?? "") === parsedChoice);
            if (!optionMap) throw new HubError(`选票 ${ballotId} 只有 ${validKeys.join("/")}，没有 ${parsedChoice}`, EXIT_USAGE);

            // B6 只读复核：校验选票形状与选中动作在当前活状态下的合法性
            const shapeErr = validateBallotShape(ballotData, { allowResolvedLines: true });
            if (shapeErr !== null) throw new HubError(`选票 ${ballotId} 结构失效：${shapeErr}`, EXIT_BLOCKED);
            const opt = toPlainBallotOption(optionMap);
            const preErr = prevalidateBallotOption({ repo: hub.repo }, ts, opt, ballotId);
            if (preErr !== null) throw new HubError(`选票 ${ballotId} 选项 ${parsedChoice} 当前无法执行：${preErr}`, EXIT_BLOCKED);

            const actionKind = opt.action_kind;
            const targetStage = opt.target_stage;

            let budgetCalc: ReturnType<typeof computeBallotBudgetTarget> | null = null;
            let resetTombstone: PyDict | null = null;
            if (actionKind === "GRANT_BUDGET_AND_EXEC") {
              if (execRunning(hub, task, ts, deps)) {
                throw new HubError(`${task} 的执行端正在办：等它交付再通过选票追加预算`, EXIT_BLOCKED);
              }
              budgetCalc = computeBallotBudgetTarget({ repo: hub.repo }, ts, opt.extra_attempts as "1" | "2");
              if (budgetCalc.error !== null) throw new HubError(`选票 ${ballotId} 预算校验失败：${budgetCalc.error}`, EXIT_BLOCKED);
              if (opt.exec_mode === "ORACLE_RESET") {
                const [tomb, tombErr] = buildOracleResetTombstone({ repo: hub.repo }, ts, ballotId);
                if (tombErr !== null || tomb === null) {
                  throw new HubError(`选票 ${ballotId} ORACLE_RESET 构造墓志铭失败：${tombErr ?? "未知错误"}`, EXIT_BLOCKED);
                }
                resetTombstone = tomb;
              }
            }

            ballotResult = { ballot_id: ballotId, choice: parsedChoice, action_kind: actionKind, delivered_msg: null };

            // B6 dryRun：完成全部只读复核后立即返回，零写入、零事件、不改 pending_ballot
            if (options.dryRun) return null;

            // --- 副作用区（原子顺序：内存准备 → 预算/文件/信件 → saveState 最后；失败回滚新建文件） ---
            const resolutionId = `ballot-${ballotId}-${parsedChoice}`;
            const archiveRel = `.agent/mailbox/tasks/${task}/evidence/ballot-${ballotId}-resolved.json`;
            const archivePath = purePathStr(hub.repo, archiveRel);
            const createdFiles: string[] = [];
            const engine = new Engine(hub, null, null, deps);
            const noteText = replyText && replyText !== "无" ? `${opt.action_note}${LF}${replyText}` : opt.action_note;
            const decisionText = `站主选票 ${ballotId} 选 ${parsedChoice}：${noteText}`;
            const briefPrefix = `> 站主闭卷选票 ${ballotId} 选 ${parsedChoice}（${opt.label}，${actionKind}）：${opt.action_note}`
              + (replyText && replyText !== "无" ? `${LF}> 站主补充：${replyText.replaceAll(LF, " ")}` : "");

            // 先在预算型动作执行锁内不重入预算追加（若升版/校验失败，在清票与发信前中止）
            if (actionKind === "GRANT_BUDGET_AND_EXEC" && budgetCalc !== null) {
              await applyBudgetRaise(
                hub,
                state,
                ts,
                task,
                budgetCalc.targetAttempts,
                `站主选票 ${ballotId} 选 ${parsedChoice}（追加 ${opt.extra_attempts} 次）`,
                { saveState: false, extraAttempts: budgetCalc.extraAttempts },
                deps,
              );
            }

            const prevStatus = ts.get("status");
            const prevRejections = ts.get("coordinator_rejections");
            const execMap = ts.get("exec");
            const prevGateClaim = execMap instanceof Map ? execMap.get("gate_claim") : undefined;

            try {
              // 准备公共状态变更（仅内存）
              ts.delete("pending_ballot");
              if (pyEq(getOf(ts, "status"), "blocked")) {
                ts.set("status", "active").set("coordinator_rejections", 0n);
              }
              if (execMap instanceof Map && pyTruthy(pyGet(execMap, "gate_claim"))) {
                execMap.set("gate_claim", false);
              }

              let deliveredWorkerMsg: string | null = null;
              let recordedDecision = false;

              if (actionKind === "STOP_TASK") {
                ts.set("status", "stopped");
                const dropped = await voidBudgetQueue(hub, task, "站主选票裁决停止");
                if (dropped !== null && options.voided !== undefined) options.voided.push(dropped);
              } else {
                const worker = STAGE_WORKER[targetStage] as string;
                const stageTaskId = `${task}-${targetStage}`;
                const letterType = actionKind === "CHECK_FACTS_AND_START" ? "开工" : "返工";

                if (actionKind === "CHECK_FACTS_AND_START") {
                  if (opt.mark_facts_checked) {
                    const record = pyItem(ts, "external_facts") as PyDict;
                    const pending = popItem(record, "pending");
                    record.set("checked", pending);
                    record.set("pending", []);
                    record.set("checked_at", utcNow());
                    record.set("checked_msg", resolutionId);
                    await hub.appendEvent("external_facts.checked", [
                      ["task", task], ["count", BigInt(lenOf(pyItem(record, "checked")))], ["msg", resolutionId],
                    ]);
                  } else {
                    listOf(ts, "decisions").push(new Map<string, PyValue>([["msg", resolutionId], ["text", decisionText], ["at", utcNow()]]));
                    await hub.appendEvent("owner.decision_recorded", [["task", task], ["msg", resolutionId]]);
                    recordedDecision = true;
                    decision = true;
                  }
                } else if (actionKind === "OWNER_REWORK_STAGE" || actionKind === "GRANT_BUDGET_AND_EXEC") {
                  ts.set("owner_rework", new Map<string, PyValue>([
                    ["suffix", targetStage], ["msg", resolutionId], ["requested_at", utcNow()], ["text", decisionText],
                  ]));
                  await hub.appendEvent("owner_rework.requested", [["task", task], ["suffix", targetStage], ["msg", resolutionId]]);
                }

                // 构造与例行流转同形的任务书与信件，走 Engine 共享两段（不得复制弱化版 guard）
                const briefTs: PyDict = ts.has("jev") ? ts : new Map<PyKey, PyValue>([...ts, ["jev", new Map<PyKey, PyValue>()]]);
                const syntheticMove = new Map<string, PyValue>([
                  ["suffix", targetStage],
                  ["type", letterType],
                  ["from_task", task],
                  ["reply_to", questionMsgId || "none"],
                  ["fields", new Map<string, PyValue>([["阻塞项", decisionText]])],
                ]);
                const routineBrief = renderRoutineBrief(hub.repo, briefTs, syntheticMove);
                const workerItem = new Map<string, PyValue>([
                  ["to", worker],
                  ["type", letterType],
                  ["task_id", stageTaskId],
                  ["in_reply_to", questionMsgId || "none"],
                  ["摘要", `站主选票 ${ballotId} 选 ${parsedChoice}（${actionKind}）：${opt.label}`],
                  ["提交", "无"],
                  ["验证", `内核按站主闭卷选票 ${ballotId} 单跳恢复`],
                  ["偏离", "无"],
                  ["需协调人决定", "无"],
                  ["证据", archiveRel],
                  ["brief", routineBrief],
                ]);
                if (resetTombstone !== null) {
                  workerItem.set("tombstone", resetTombstone);
                }

                const validated = engine.validateCoordinatorLetter(state, workerItem, KERNEL);
                if (!validated.ok) {
                  throw new HubError(`选票 ${ballotId} 单跳投递被状态机拒绝：${validated.reason}`, EXIT_BLOCKED);
                }

                // 先落盘归档，再投递目标信件，最后 saveState
                mkdirSync(dirname(archivePath), { recursive: true });
                const archiveObj = {
                  schema_version: "themis.ballot-resolution.v1",
                  ballot_id: ballotId,
                  task_id: task,
                  question_msg_id: questionMsgId,
                  choice: parsedChoice,
                  action_kind: actionKind,
                  target_stage: targetStage,
                  reply_text: replyText,
                  option: serializePyValue(optionMap),
                  resolved_at: utcNow(),
                };
                writeTextAtomic(archivePath, `${JSON.stringify(archiveObj, null, 2)}${LF}`);
                createdFiles.push(archivePath);

                deliveredWorkerMsg = await engine.applyValidatedCoordinatorLetter(state, validated.plan, {
                  saveState: false,
                  briefPrefix,
                  preserveCleanTombstone: resetTombstone !== null,
                  tombstoneEvidencePath: archiveRel,
                  createdFiles,
                });
              }

              if (actionKind === "STOP_TASK") {
                mkdirSync(dirname(archivePath), { recursive: true });
                const archiveObj = {
                  schema_version: "themis.ballot-resolution.v1",
                  ballot_id: ballotId,
                  task_id: task,
                  question_msg_id: questionMsgId,
                  choice: parsedChoice,
                  action_kind: actionKind,
                  target_stage: targetStage,
                  reply_text: replyText,
                  option: serializePyValue(optionMap),
                  resolved_at: utcNow(),
                };
                writeTextAtomic(archivePath, `${JSON.stringify(archiveObj, null, 2)}${LF}`);
                createdFiles.push(archivePath);
              }

              ballotResult = {
                ballot_id: ballotId,
                choice: parsedChoice,
                action_kind: actionKind,
                delivered_msg: deliveredWorkerMsg,
              };

              await hub.appendEvent("ballot.resolved", [
                ["task", task],
                ["ballot_id", ballotId],
                ["choice", parsedChoice],
                ["action_kind", actionKind],
                ["target_stage", targetStage],
                ["delivered_msg", deliveredWorkerMsg],
                ["reply_chars", BigInt(codePoints(replyText).length)],
                ["reply_sha256", sha256Hex(encodeUtf8(replyText))],
                ["evidence_path", archiveRel],
              ]);

              await hub.saveState(state);
              options.after?.(deliveredWorkerMsg ?? resolutionId, recordedDecision || decision);
              return null; // 单跳不向 womovie-c8 产生未读信
            } catch (error) {
              rollbackCreatedFiles(createdFiles);
              ts.set("pending_ballot", pendingBallot);
              if (prevStatus !== undefined) ts.set("status", prevStatus);
              if (prevRejections !== undefined) ts.set("coordinator_rejections", prevRejections);
              if (execMap instanceof Map && prevGateClaim !== undefined) execMap.set("gate_claim", prevGateClaim);
              throw error;
            }
          }
          // 优先级 3: replyTo 匹配但自由文本未命中选项 → 清票并回退普通回复交协调人
          pendingSupersededEvent = { event: "ballot.superseded_by_free_reply", ballotId };
        }
        // replyTo 明确指向其他信 → 保留 pending_ballot，走普通回复交协调人
      }
    }

    if (options.dryRun) return null;
    if (pendingSupersededEvent !== null && ts !== null) {
      ts.delete("pending_ballot");
      await hub.appendEvent(pendingSupersededEvent.event, [["task", task], ["ballot_id", pendingSupersededEvent.ballotId]]);
    }
    const delivered = await hub.deliver(letter, fields);
    if (ts !== null && kind === "停止") {
      ts.set("status", "stopped");
      const dropped = await voidBudgetQueue(hub, task, "主任务已停止"); // 第 242 轮（候选 #130）
      if (dropped !== null && options.voided !== undefined) options.voided.push(dropped);
    } else if (ts !== null && pyEq(getOf(ts, "status"), "blocked")) ts.set("status", "active").set("coordinator_rejections", 0n);
    if (rework) {
      (ts as PyDict).set("owner_rework", new Map<string, string>([
        ["suffix", rework], ["msg", delivered], ["requested_at", utcNow()], ["text", fields.get("摘要") as string],
      ]));
      await hub.appendEvent("owner_rework.requested", [["task", task], ["suffix", rework], ["msg", delivered]]);
    }
    if (carry !== null) {
      // 第 190 轮（候选 #62）：合同重写之后接着这个 attempt 的候选改，下一次派遣时用掉（carryBack）
      (ts as PyDict).set("owner_carry", new Map<string, string>([["attempt", carry], ["msg", delivered], ["at", utcNow()]]));
      await hub.appendEvent("owner_carry.requested", [["task", task], ["attempt", carry], ["msg", delivered]]);
    }
    if (factsChecked) {
      const record = pyItem(ts as PyDict, "external_facts") as PyDict;
      const pending = popItem(record, "pending");
      record.set("checked", pending).set("pending", []).set("checked_at", utcNow()).set("checked_msg", delivered);
      await hub.appendEvent("external_facts.checked", [["task", task], ["count", BigInt(lenOf(pyItem(record, "checked")))], ["msg", delivered]]);
    }
    if (decision) {
      listOf(ts as PyDict, "decisions").push(new Map<string, string>([["msg", delivered], ["text", fields.get("摘要") as string], ["at", utcNow()]]));
      await hub.appendEvent("owner.decision_recorded", [["task", task], ["msg", delivered]]);
    }
    if (ts !== null && kind === "回复" && pyTruthy(getOf(orMap(getOf(ts, "exec")), "gate_claim"))) {
      (pyItem(ts, "exec") as PyDict).set("gate_claim", false); // 站主看过了：热修补还是返工执行端，按站主的答复办
      await hub.appendEvent("exec.gate_claim_answered", [["task", task], ["msg", delivered]]);
    }
    await hub.saveState(state);
    options.after?.(delivered, decision);
    return delivered;
  };
  const msg = await (options.dryRun ? body() : withStateLock(hub, body));
  return { msg, decision, carry, deferred, ballot: ballotResult };
}

/** kit_hub.owner_sent：落信之后告诉站主的几行（cmdSend 与 config hub reply 不带 --json 时）。 */
export function printOwnerSent(out: CommandOut, msg: string | null, decision: boolean, carry: string | null, deferred: readonly string[], ballot?: OwnerSent["ballot"]): void {
  if (ballot) {
    const suffix = ballot.action_kind === "STOP_TASK" ? "已停止" : (ballot.delivered_msg ?? "已完成");
    out.print(`选票 ${ballot.ballot_id} 选 ${ballot.choice}（${ballot.action_kind}：${suffix}）`);
  } else if (msg !== null) {
    out.print(`已投递 ${msg}`);
  }
  if (decision) out.print("已记为站主决定：之后合同端交的合同末尾会附上这封信的原文（不想附就带 --no-decision）");
  if (carry !== null) out.print(`合同重写之后，执行端接着 ${carry} 的候选改（下一次派遣时用掉）`);
  if (deferred.length > 0) {
    out.print(carryNote(carry, deferred));
  }
}

/** kit_hub.carry_note：指名的 attempt 里只差 Scope 的越界（第 230 轮）派遣时照重写之后的那一版重算；config hub reply 的预览与 --json 放进 notes。 */
export function carryNote(carry: string | null, deferred: readonly string[]): string {
  return `${carry} 有 ${deferred.length} 条越界不在原合同的 Scope 里（${deferred.join("、")}）：派遣时照重写之后的那一版重算，新版本的 allowed_new_files 或 `
    + "allowed_modified_files 都盖住了才接得上，不然执行端照旧从基准测试重来";
}

// --- config hub reply（站主回一封站主收件箱里的信，r3 第 231 轮）：kit_roles.cmd_hub_reply 的 TS 一份 ----------------------------------

/** kit_roles.HUB_REPLY_ACTION、HUB_REPLY_STATE_RE（令牌：被回的信、站主回它的信、主任务的状态，各是 sha256 或 absent）、HUB_REPLY_FACTS。 */
const HUB_REPLY_ACTION = "hub.reply";
const HUB_REPLY_STATE_RE = /^v1;letter=(?:[0-9a-f]{64}|absent);replies=(?:[0-9a-f]{64}|absent);task=(?:[0-9a-f]{64}|absent)$/u;
/** 令牌的各项在过期提示里怎么说（次序同令牌）：hub reply、stop、budget 各一张。 */
type StaleFacts = readonly (readonly [string, (msg: string, task: string) => string])[];
const HUB_REPLY_FACTS: StaleFacts = [
  ["letter", (msg) => `被回的信 ${msg}`], ["replies", (msg) => `站主对 ${msg} 的回信`], ["task", (_msg, task) => `主任务 ${task} 的状态`],
];

const sha256Hex = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

/**
 * kit_roles.cmd_hub_reply（r3 第 231 轮，界面“回信”的内核一半）：校验与落信是 ownerLetter、ownerSend（send 用的同一份），这里多的是正文从
 * --body-b64 解码、被回的信要在站主收件箱里且属于 --task、预览与令牌、落信之后的审计。启动器只在这条命令上把它交给 runConfig。
 */
export async function hubReply(env: RolesEnv): Promise<number> {
  const { args, out } = env;
  replyMode(args);
  const task = hubTaskArg(String(args.task));
  const body = replyText(String(args.body_b64));
  const replyTo = String(args.reply_to);
  const request: CommandArgs = {
    task, type: "回复", reply_to: replyTo, rework: args.rework ?? null, carry: args.carry ?? null, facts_checked: args.facts_checked === true,
    decision: args.decision === true, no_decision: args.no_decision === true,
  };
  const seen: { state?: string; audit?: string } = {};
  let owner: OwnerLetter;
  let sent: OwnerSent;
  try {
    owner = ownerLetter(request, body);
    const ctx = env.open();
    const hub = new Hub(ctx.repo.root);
    const check = (_state: HubState, ts: PyValue): void => {
      const found = hubNamedLetter(hubLetterIndex(ctx.repo.agentDir, OWNER), `${replyTo}.md`);
      const token = replyState(hub, ctx.repo.agentDir, ts, found, replyTo);
      seen.state = token;
      replyStale(token, args.expect_state ?? null, task, replyTo);
      replyTarget(found, replyTo, task);
    };
    const after = (msg: string, decision: boolean): void => {
      const summary = owner.fields.get("摘要") as string;
      seen.audit = appendHubAudit(ctx, HUB_REPLY_ACTION, [
        ["task", task], ["in_reply_to", replyTo], ["decision", decision], ["delivered", msg], ["expect_state", args.expect_state ?? null],
        ["flags", new Map<string, PyValue>([["decision", request["decision"] as boolean], ["no_decision", request["no_decision"] as boolean],
          ["rework", request["rework"] as PyValue], ["carry", request["carry"] as PyValue], ["facts_checked", request["facts_checked"] as boolean]])],
        ["chars", BigInt(codePoints(summary).length)], ["sha256", sha256Hex(encodeUtf8(summary))],
      ]);
    };
    sent = await ownerSend(hub, owner, { dryRun: args.dry_run === true, check, after });
  } catch (error) {
    if (error instanceof HubError) throw new ConfigError(error.message, error.code);
    throw error;
  }
  const notes = sent.deferred.length > 0 ? [carryNote(sent.carry, sent.deferred)] : [];
  if (args.dry_run === true) {
    printJson(out, new Map<string, PyValue>([
      ["dry_run", true], ["action", HUB_REPLY_ACTION], ["preview", replyPreview(owner, sent.decision)], ["needs_yes", false], ["notes", notes], ["state", seen.state ?? null],
    ]));
  } else if (args.json === true) {
    const outObj = new Map<string, PyValue>([["delivered", sent.msg], ["decision", sent.decision], ["audit", seen.audit ?? null], ["notes", notes]]);
    if (sent.ballot) {
      outObj.set("ballot", new Map<string, PyValue>([
        ["ballot_id", sent.ballot.ballot_id],
        ["choice", sent.ballot.choice],
        ["action_kind", sent.ballot.action_kind],
      ]));
    }
    printJson(out, outObj);
  } else {
    printOwnerSent(out, sent.msg, sent.decision, sent.carry, sent.deferred, sent.ballot);
  }
  return EXIT_OK;
}

/** kit_roles._hub_reply_mode：预览与令牌的组合（同 runInWriteMode 的两条），令牌要是预览给的形状（hub reply、stop、budget 各有各的 stateRe）。 */
function replyMode(args: RolesArgs, stateRe: RegExp = HUB_REPLY_STATE_RE): void {
  if (args.dry_run === true && args.expect_state != null) throw new ConfigError("--dry-run 与 --expect-state 不能一起用", EXIT_USAGE);
  if (args.dry_run === true && args.json !== true) throw new ConfigError("--dry-run 只输出 JSON：加 --json", EXIT_USAGE);
  if (args.expect_state != null && !stateRe.test(args.expect_state)) {
    throw new ConfigError("--expect-state 的令牌格式不对：只接受预览（--dry-run --json）给的 state", EXIT_USAGE);
  }
}

/**
 * kit_roles._hub_reply_text：--body-b64 的正文（hub budget 的 --reason-b64 同样解）。严格的标准 base64（解出来再编码要逐字还原；Buffer 的解码宽松，
 * 靠这一步挡）、strict UTF-8（开头的 BOM 照 Python 留着）、去掉首尾空白不空；换行照 cmd_send 读文件的通用换行。超过 2000 字由 ownerLetter 报。
 */
function replyText(value: string, option = "--body-b64", label = "正文"): string {
  const data = Buffer.from(value, "base64");
  if (data.toString("base64") !== value) throw new ConfigError(`${option} 不是标准的 base64（字母表 A–Z、a–z、0–9、+、/，末尾用 = 补齐到 4 的倍数）`, EXIT_USAGE);
  let text: string;
  try {
    text = pyDecodeUtf8(data);
  } catch (error) {
    if (error instanceof PyUnicodeDecodeError) throw new ConfigError(`${option} 解出来不是 UTF-8`, EXIT_USAGE);
    throw error;
  }
  const CR = String.fromCharCode(13);
  text = text.split(CR + LF).join(LF).split(CR).join(LF);
  if (!pyStrip(text)) throw new ConfigError(`${label}是空的：${option} 解出来去掉首尾空白之后一个字也没有`, EXIT_USAGE);
  return text;
}

/** kit_roles._hub_reply_state：被回的信的字节、站主回它的信、主任务的状态，各取 sha256（没有的写 absent）。 */
function replyState(hub: Hub, agentDir: string, ts: PyValue, found: [string, PyDict] | null, msgId: string): string {
  const letter = found !== null ? sha256Hex(readFileSync(found[0])) : "absent";
  const replies = replyLetters(hub, agentDir, msgId);
  const sent = replies.length > 0 ? sha256Hex(encodeUtf8(replies.join(LF))) : "absent";
  return `v1;letter=${letter};replies=${sent};task=${replyTask(ts)}`;
}

/** kit_roles._hub_replies：账本里站主发出的信（letter.delivered 的 sender 是站主），在收信人的 new/ 或 cur/ 里、头部 in-reply-to 是 msgId 的那些的 msg-id。 */
function replyLetters(hub: Hub, agentDir: string, msgId: string): string[] {
  const indexes = new Map<string, Map<string, [string, boolean]>>();
  const found: string[] = [];
  for (const event of ledgerEvents(hub)) {
    if (!(event instanceof Map) || !pyEq(event.get("event") ?? null, "letter.delivered") || !pyEq(event.get("sender") ?? null, OWNER)) continue;
    const to = pyStrValue(event.get("to") ?? null);
    if (!indexes.has(to)) indexes.set(to, hubLetterIndex(agentDir, to));
    const sent = hubNamedLetter(indexes.get(to) as Map<string, [string, boolean]>, `${pyStrValue(event.get("msg_id") ?? null)}.md`);
    if (sent !== null && sent[1].get("in_reply_to") === msgId) found.push(sent[1].get("msg_id") as string);
  }
  return found;
}

/** kit_roles._hub_reply_task：主任务的 status、九个阶段各自的 status、待用的 owner_rework 与 owner_carry、合同版本照 canonicalJson 取 sha256；没登记的 absent。 */
function replyTask(ts: PyValue): string {
  const facts = taskFacts(ts); // 第 242 轮拆出：排队的预算追加在 runner 里重算
  return facts === null ? "absent" : sha256Hex(encodeUtf8(canonicalJson(facts)));
}

/** kit_roles._hub_reply_stale：带了 --expect-state 又对不上就退出 4，写明令牌里哪几项变了，次序同令牌（facts：hub reply、stop、budget 各一张）。 */
function replyStale(token: string, expected: string | null, task: string, msgId: string, facts: StaleFacts = HUB_REPLY_FACTS): void {
  if (expected === null || token === expected) return;
  const parts = (value: string): Map<string, string> => new Map(value.split(";").slice(1).map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)]));
  const mine = parts(token);
  const theirs = parts(expected);
  const changed = facts.filter(([name]) => mine.get(name) !== theirs.get(name)).map(([, label]) => label(msgId, task));
  throw new ConfigError(`${changed.join("、")} 在预览之后变了：什么也没写，重新预览`, EXIT_STALE);
}

/** kit_roles._hub_reply_target：--reply-to 要是站主收件箱里的一封、它的 task-id 等于 --task 或以它加 - 开头。 */
function replyTarget(found: [string, PyDict] | null, msgId: string, task: string): void {
  if (found === null) throw new ConfigError(`--reply-to ${msgId} 不是站主收件箱（inbox/站主 的 new/ 或 cur/）里的信`, EXIT_USAGE);
  const taskId = found[1].get("task_id");
  if (typeof taskId !== "string") throw new ConfigError(`--reply-to ${msgId} 不是 ${task} 的信：它的头部没有 task-id`, EXIT_USAGE);
  if (!hubOfTask(taskId, task)) throw new ConfigError(`--reply-to ${msgId} 不是 ${task} 的信：它的 task-id 是 ${taskId}`, EXIT_USAGE);
}

/** kit_roles._hub_reply_preview：将要落的信头、生效的决定、几个标志，正文只给字数与 sha256 的前 12 位。 */
function replyPreview(owner: OwnerLetter, decision: boolean): PyDict {
  const summary = owner.fields.get("摘要") as string;
  return new Map<string, PyValue>([
    ["from", owner.meta.get("from") ?? null], ["to", owner.meta.get("to") ?? null], ["task_id", owner.meta.get("task-id") ?? null],
    ["in_reply_to", owner.meta.get("in-reply-to") ?? null], ["type", owner.meta.get("type") ?? null], ["decision", decision], ["rework", owner.rework],
    ["carry", owner.carry], ["facts_checked", owner.factsChecked], ["chars", BigInt(codePoints(summary).length)], ["sha256_12", sha256Hex(encodeUtf8(summary)).slice(0, 12)],
  ]);
}

// --- config hub stop、config hub budget（站主停止主任务、追加 attempt 预算，r3 第 234 轮）：kit_roles.cmd_hub_stop、cmd_hub_budget 的 TS 一份 -------------------

/**
 * kit_roles 的 HUB_STOP_*、HUB_BUDGET_*、HUB_RUNNER_BUSY：hub stop 的令牌只有主任务的状态一项（同 hub reply 的 task 项），hub budget 的另有合同与它的
 * Budget（budgetContract）；hub budget 不等 runner 让出锁。
 */
const HUB_STOP_ACTION = "hub.stop";
const HUB_STOP_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent)$/u;
const HUB_STOP_FACTS: StaleFacts = [["task", (_msg, task) => `主任务 ${task} 的状态`]];
const HUB_BUDGET_ACTION = "hub.budget";
const HUB_BUDGET_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)$/u;
const HUB_BUDGET_FACTS: StaleFacts = [["task", (_msg, task) => `主任务 ${task} 的状态`], ["contract", (_msg, task) => `主任务 ${task} 的合同与预算`]];
const hubRunnerBusy = (task: string): string => `${task} 的 runner 正在办手上这一步（不等它让出锁）：稍后再试`;

/**
 * kit_roles.cmd_hub_stop（r3 第 234 轮，界面“停止主任务”的内核一半）：校验与落信是 ownerLetter、ownerSend（send --type 停止 用的同一份），这里多的是
 * 正文从 --body-b64 解码、没登记与已结项、已停止的拒收、预览与令牌、落信之后的审计。启动器只在这条命令上把它交给 runConfig。
 */
export async function hubStop(env: RolesEnv): Promise<number> {
  const { args, out } = env;
  replyMode(args, HUB_STOP_STATE_RE);
  const task = hubTaskArg(String(args.task));
  const body = replyText(String(args.body_b64));
  const request: CommandArgs = {
    task, type: "停止", reply_to: null, rework: null, carry: null, facts_checked: false, decision: false, no_decision: false,
  };
  const seen: { state?: string; audit?: string } = {};
  const voided: string[] = [];
  let owner: OwnerLetter;
  let stopped: OwnerSent;
  try {
    owner = ownerLetter(request, body);
    const ctx = env.open();
    const hub = new Hub(ctx.repo.root);
    const check = (_state: HubState, ts: PyValue): void => {
      const token = `v1;task=${replyTask(ts)}`;
      seen.state = token;
      replyStale(token, args.expect_state ?? null, task, "", HUB_STOP_FACTS);
      stopTarget(ts, task);
    };
    const after = (msg: string): void => {
      const summary = owner.fields.get("摘要") as string;
      const digest = sha256Hex(encodeUtf8(summary));
      seen.audit = appendHubAudit(ctx, HUB_STOP_ACTION, [
        ["task", task], ["delivered", msg], ["expect_state", args.expect_state ?? null], ["chars", BigInt(codePoints(summary).length)], ["sha256", digest],
      ]);
    };
    stopped = await ownerSend(hub, owner, { dryRun: args.dry_run === true, check, after, voided });
  } catch (error) {
    if (error instanceof HubError) throw new ConfigError(error.message, error.code);
    throw error;
  }
  if (args.dry_run === true) {
    printJson(out, new Map<string, PyValue>([
      ["dry_run", true], ["action", HUB_STOP_ACTION], ["preview", stopPreview(owner)], ["needs_yes", false], ["notes", []], ["state", seen.state ?? null],
    ]));
  } else if (args.json === true) {
    printJson(out, new Map<string, PyValue>([["delivered", stopped.msg], ["audit", seen.audit ?? null], ["notes", voided]]));
  } else {
    printOwnerSent(out, stopped.msg as string, false, null, []);
    for (const line of voided) out.print(line); // 第 242 轮（候选 #130）：站主排队的预算追加作废
  }
  return EXIT_OK;
}

/** kit_roles._hub_stop_target：停止信只发给进行中（active 或 blocked）的主任务：没登记的、已结项的、已停止的拒收。 */
function stopTarget(ts: PyValue, task: string): void {
  if (!(ts instanceof Map)) throw new ConfigError(`没有登记主任务 ${task}`, EXIT_USAGE);
  const status = ts.get("status") ?? null;
  if (pyEq(status, "done") || pyEq(status, "stopped")) throw new ConfigError(`主任务 ${task} 已${pyEq(status, "done") ? "结项" : "停止"}`, EXIT_USAGE);
}

/** kit_roles._hub_stop_preview：将要落的信头（发信人、收信人、主任务、类型），正文只给字数与 sha256 的前 12 位。 */
function stopPreview(owner: OwnerLetter): PyDict {
  const summary = owner.fields.get("摘要") as string;
  const digest = sha256Hex(encodeUtf8(summary));
  return new Map<string, PyValue>([
    ["from", owner.meta.get("from") ?? null], ["to", owner.meta.get("to") ?? null], ["task_id", owner.meta.get("task-id") ?? null],
    ["type", owner.meta.get("type") ?? null], ["chars", BigInt(codePoints(summary).length)], ["sha256_12", digest.slice(0, 12)],
  ]);
}

/**
 * kit_roles.cmd_hub_budget（r3 第 234 轮，界面“追加 attempt 预算”的内核一半）：做的事同 task budget（同一份 ownerBudget、raiseBudget）。理由从
 * --reason-b64 解码；预览交计划与令牌，执行端正在办写进 notes；确认时先不拿锁核一遍（令牌过期退出 4，执行端还在办照 task budget 拒绝），runner
 * 正在办手上这一步也不等、拒绝；拿到它的锁之后照 task budget 在信箱的状态锁里重新核对、追加，记审计。启动器只在这条命令上把它交给 runConfig。
 */
export async function hubBudget(env: RolesEnv): Promise<number> {
  const { args, out } = env;
  replyMode(args, HUB_BUDGET_STATE_RE);
  const task = hubTaskArg(String(args.task));
  const reason = pyStrip(replyText(String(args.reason_b64), "--reason-b64", "理由"));
  const attempts = pyIntOf((args.attempts ?? null) as PyValue);
  // 追加时 raiseBudget 要跑调度器（runPd）：照 hub 的入口用启动器给的 Python（pi_dispatch.TS_CONFIG_PYTHON）；没给就由 runPd 照旧报“没有设定”
  if (typeof args.context?.executable === "string") setKernelPython(args.context.executable);
  const seen: { state?: string; audit?: string } = {};
  const notes: string[] = [];
  let plan: PyDict;
  let queued: [PyDict, PyDict | null] | null = null;
  try {
    const ctx = env.open();
    const hub = new Hub(ctx.repo.root);
    const check = (_state: HubState, ts: PyValue): void => {
      const token = `v1;task=${replyTask(ts)};contract=${budgetContract(hub, ts)}`;
      seen.state = token;
      replyStale(token, args.expect_state ?? null, task, "", HUB_BUDGET_FACTS);
    };
    const after = (change: PyDict, problems: readonly string[]): void => {
      seen.audit = appendHubAudit(ctx, HUB_BUDGET_ACTION, [
        ["task", task], ["expect_state", args.expect_state ?? null], ["contract", pyItem(change, "key")], ["attempts", pyItem(change, "attempts")],
        ["wall_total", pyItem(change, "wall_total")], ["validated", problems.length === 0], ["chars", BigInt(codePoints(reason).length)],
        ["sha256", sha256Hex(encodeUtf8(reason))],
      ]);
    };
    const queuedAudit = (record: PyDict): string => appendHubAudit(ctx, HUB_BUDGET_ACTION, [
      // 第 242 轮：排上队时记的审计，同追加时的 hub.budget，多 queued 一项；validated 是 null（取走时 runner 才照原规则重核）
      ["task", task], ["expect_state", args.expect_state ?? null], ["contract", pyItem(record, "contract")], ["attempts", pyItem(pyItem(record, "plan"), "attempts")],
      ["wall_total", pyItem(pyItem(record, "plan"), "wall_total")], ["validated", null], ["queued", true], ["chars", BigInt(codePoints(reason).length)],
      ["sha256", sha256Hex(encodeUtf8(reason))],
    ]);
    // 第 242 轮（候选 #130）：带令牌确认时执行端正在办（execNotes 收到 ownerBudget 的那条 notes）、或 runner 正在办手上这一步，就排队
    const execNotes: string[] = [];
    const token = args.expect_state !== null && args.expect_state !== undefined;
    plan = await ownerBudget(hub, task, attempts, reason, args.dry_run === true ? { dryRun: true, check, notes } : token ? { dryRun: true, check, notes: execNotes } : { dryRun: true, check });
    if (args.dry_run !== true && token && (execNotes.length > 0 || runnerBusy(hub, task))) {
      queued = await queueBudget(hub, task, attempts, reason, args.expect_state as string, check, queuedAudit);
    } else if (args.dry_run !== true) {
      plan = await withTaskQuiet(hub, task, out, REAL_ENGINE_DEPS, () => ownerBudget(hub, task, attempts, reason, { check, after }), 1.0, hubRunnerBusy(task));
    }
  } catch (error) {
    if (error instanceof HubError) throw new ConfigError(error.message, error.code);
    throw error;
  }
  if (args.dry_run === true) {
    printJson(out, new Map<string, PyValue>([
      ["dry_run", true], ["action", HUB_BUDGET_ACTION], ["preview", budgetPreview(task, plan, reason)], ["needs_yes", false], ["notes", notes], ["state", seen.state ?? null],
    ]));
  } else if (queued !== null) {
    const said = budgetQueued(task, queued[0], queued[1]);
    if (args.json === true) {
      printJson(out, new Map<string, PyValue>([["queued", true], ["contract", pyItem(queued[0], "contract")], ["attempts", attempts], ["audit", pyItem(queued[0], "audit")],
        ["replaced", queued[1] !== null && pyTruthy(queued[1]) ? pyGet(queued[1], "at") : null], ["notes", [said]]]));
    } else {
      out.print(said);
    }
  } else if (args.json === true) {
    printJson(out, new Map<string, PyValue>([["contract", pyItem(plan, "key")], ["attempts", attempts], ["audit", seen.audit ?? null], ["notes", []]]));
  } else {
    printBudgetRaised(out, task, attempts, plan);
  }
  return EXIT_OK;
}

/** kit_roles._hub_budget_contract：现在的合同键、派遣过没有、合同 JSON 的 Budget 段（raiseBudget 读的那一份），照 canonicalJson 取 sha256；没登记、合同还没写的 absent。 */
function budgetContract(hub: Hub, ts: PyValue): string {
  const facts = budgetContractFacts(hub, ts); // 第 242 轮拆出
  return facts === null ? "absent" : sha256Hex(encodeUtf8(canonicalJson(facts)));
}

/** kit_roles._hub_budget_preview：主任务、合同版本（现在，追加之后）、各版本已领取的 attempt、两项上限（现在，追加之后），理由只给字数与 sha256 的前 12 位。 */
function budgetPreview(task: string, plan: PyDict, reason: string): PyDict {
  const digest = sha256Hex(encodeUtf8(reason));
  return new Map<string, PyValue>([
    ["task_id", task], ["version", pyItem(plan, "version")], ["attempts_used", pyItem(plan, "used")], ["max_attempts_total", pyItem(plan, "attempts")],
    ["max_wall_seconds_total", pyItem(plan, "wall_total")], ["chars", BigInt(codePoints(reason).length)], ["sha256_12", digest.slice(0, 12)],
  ]);
}

// --- config hub recheck、config hub sweep（站主解卡：重新核验 attempt、手动触发站主回归，r3 第 239 轮）：kit_roles.cmd_hub_recheck、cmd_hub_sweep 的 TS 一份 ----

/**
 * kit_roles 的 HUB_RECHECK_*、HUB_SWEEP_*：hub recheck 的令牌另有要重新核验的 attempt（recheckAttempt），hub sweep 的只有一项（末端、站主回归的标记、在跑的回归）。
 */
const HUB_RECHECK_ACTION = "hub.recheck";
const HUB_RECHECK_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent);attempt=(?:[0-9a-f]{64}|absent)$/u;
const HUB_RECHECK_FACTS: StaleFacts = [["task", (_msg, task) => `主任务 ${task} 的状态`], ["attempt", (_msg, task) => `主任务 ${task} 要重新核验的 attempt`]];
const HUB_ATTEMPT_RE = /^attempt-[0-9]{3}$/u;
const hubExecBusy = (task: string): string => `${task} 的执行端正在办：等它交付再重新核验`;
const HUB_SWEEP_ACTION = "hub.sweep";
const HUB_SWEEP_STATE_RE = /^v1;sweep=[0-9a-f]{64}$/u;
const HUB_SWEEP_FACTS: StaleFacts = [["sweep", () => "站主回归的标记、末端或在跑的回归"]];

/**
 * kit_roles.cmd_hub_recheck（r3 第 239 轮，界面“解卡”的内核一半）：做的事同 exec-recheck（同一份 recheckTarget 与 Engine.recheckExec）。--attempt 写明要核验
 * 哪一个；预览交要核验的 attempt 与令牌，执行端正在办写进 notes；确认时先不拿锁核一遍（令牌过期退出 4，执行端正在办退出 3），runner 正在办手上这一步也不等；
 * 拿到它的锁之后在 recheckExec 里重新核对、重新核验，交差信落下之后记审计。启动器只在这条命令上把它交给 runConfig。
 */
export async function hubRecheck(env: RolesEnv): Promise<number> {
  const { args, out } = env;
  replyMode(args, HUB_RECHECK_STATE_RE);
  const task = hubTaskArg(String(args.task));
  const attempt = args.attempt ?? null;
  if (attempt !== null && !HUB_ATTEMPT_RE.test(attempt)) throw new ConfigError(`--attempt 要写 attempt 的目录名（例如 attempt-003）：${attempt}`, EXIT_USAGE);
  // 核验时 finishExec 要跑调度器的 check --fresh（runPd）：照 hub 的入口用启动器给的 Python（pi_dispatch.TS_CONFIG_PYTHON）
  const executable = args.context?.executable;
  if (typeof executable === "string") setKernelPython(executable);
  const seen: { state?: string; audit?: string; ts?: PyDict; target?: [PyValue, PyValue, boolean] } = {};
  const notes: string[] = [];
  let result: PyValue = null;
  let hub: Hub;
  try {
    const ctx = env.open();
    hub = new Hub(ctx.repo.root);
    const check = (_state: HubState, ts: PyDict | null): void => {
      const [target, refused] = recheckTargetOf(hub, ts, task);
      const token = `v1;task=${replyTask(ts)};attempt=${recheckAttempt(ts, target)}`;
      seen.state = token;
      replyStale(token, args.expect_state ?? null, task, "", HUB_RECHECK_FACTS);
      if (execBusy(hub, task)) {
        if (args.dry_run !== true) throw new HubError(hubExecBusy(task), EXIT_BLOCKED);
        notes.push(`${hubExecBusy(task)}（这时确认会被拒绝，稍后再试）`);
      }
      if (refused !== null) throw refused;
      const name = purePathName(pyStrValue((target as [PyValue, PyValue, boolean])[0]));
      if (attempt !== null && name !== attempt) throw new HubError(`${task} 要重新核验的是 ${name}，不是 --attempt 给的 ${attempt}`, EXIT_USAGE);
      seen.ts = ts as PyDict;
      seen.target = target as [PyValue, PyValue, boolean];
    };
    const after = (exec: PyValue): void => {
      const target = seen.target as [PyValue, PyValue, boolean];
      const lock = new DirLock(purePathStr(hub.root, ".lock")).acquire();
      try {
        seen.audit = appendHubAudit(ctx, HUB_RECHECK_ACTION, [
          ["task", task], ["attempt", purePathName(pyStrValue(target[0]))], ["interrupted", target[2]], ["expect_state", args.expect_state ?? null],
          ["check_ok", pyItem(exec, "check_ok")], ["check_exit", pyGet(exec, "check_exit")], ["status", pyGet(exec, "status")],
          ["scope_violations", pyGet(exec, "scope_violations")],
        ]);
      } finally {
        lock.release();
      }
    };
    const state = hub.loadState();
    check(state, pyGet(state.tasks(), task) as PyDict | null);
    if (args.dry_run !== true) {
      result = await withTaskQuiet(hub, task, out, REAL_ENGINE_DEPS, () => new Engine(hub, null, null, REAL_ENGINE_DEPS).recheckExec(task, { check, after }), 1.0,
        hubRunnerBusy(task));
    }
  } catch (error) {
    if (error instanceof HubError) throw new ConfigError(error.message, error.code);
    throw error;
  }
  const target = seen.target as [PyValue, PyValue, boolean];
  if (args.dry_run === true) {
    printJson(out, new Map<string, PyValue>([
      ["dry_run", true], ["action", HUB_RECHECK_ACTION], ["preview", recheckPreview(hub, seen.ts as PyDict, task, target)], ["needs_yes", false], ["notes", notes],
      ["state", seen.state ?? null],
    ]));
    return EXIT_OK;
  }
  if (args.json !== true) return printExecRechecked(out, task, result);
  printJson(out, new Map<string, PyValue>([
    ["task_id", task], ["attempt", purePathName(pyStrValue(target[0]))], ["check_ok", pyItem(result, "check_ok")], ["status", pyGet(result, "status")],
    ["check_exit", pyGet(result, "check_exit")], ["scope_violations", pyGet(result, "scope_violations")], ["audit", seen.audit ?? null], ["notes", []],
  ]));
  return pyTruthy(pyItem(result, "check_ok")) ? EXIT_OK : EXIT_FAIL;
}

/** kit_roles._hub_recheck_target：recheckTarget 的结果与它报的错（二者有一）：令牌要先算完、过期先报，再照 exec-recheck 报为什么不能核验。 */
function recheckTargetOf(hub: Hub, ts: PyDict | null, task: string): [[PyValue, PyValue, boolean] | null, HubError | null] {
  try {
    return [recheckTarget(hub, ts, task), null];
  } catch (error) {
    if (error instanceof HubError) return [null, error];
    throw error;
  }
}

/**
 * kit_roles._hub_recheck_attempt：要核验的 attempt 目录（recheckTarget 交回的原样）、调度器记的状态、执行端的退出码、是不是接着被打断的那一次、checks/ 下已有的
 * 检查轮次、ts.exec，照 canonicalJson 取 sha256；没有可核验的 absent。
 */
function recheckAttempt(ts: PyDict | null, target: [PyValue, PyValue, boolean] | null): string {
  if (target === null) return "absent";
  const [runDir, runExit, interrupted] = target;
  const checks = purePathStr(pyStrValue(runDir), "checks");
  const names = isDirectory(checks) ? readdirSync(checks).sort(cmpCodePoints) : [];
  const facts = new Map<string, PyValue>([
    ["run_dir", runDir], ["state", getState(pyStrValue(runDir))], ["run_exit", runExit], ["interrupted", interrupted], ["checks", names],
    ["exec", pyItem(ts, "exec")],
  ]);
  return sha256Hex(encodeUtf8(canonicalJson(facts)));
}

/** kit_roles._hub_exec_busy：执行标记还在、持有它的进程活着或问不出死活（同 ownerBudget）。阶段停在 assigned 不算：接着核验被打断的那一次就是这样。 */
function execBusy(hub: Hub, task: string): boolean {
  const pid = markPid(hub, task);
  return pyTruthy(pid) && REAL_ENGINE_DEPS.pidAlive(Number(pyIntOf(pid))) !== false;
}

/** kit_roles._hub_recheck_preview：要核验的 attempt 与它的状态、内核上次核验它的结论（ts.exec 记的是它时）、要进重活车道与车道里现在是谁。 */
function recheckPreview(hub: Hub, ts: PyDict, task: string, target: [PyValue, PyValue, boolean]): PyDict {
  const [runDir, runExit, interrupted] = target;
  const exec = pyItem(ts, "exec");
  const last = pyEq(pyGet(exec, "run_dir"), runDir)
    ? new Map<string, PyValue>(["check_ok", "check_exit", "status", "scope_violations"].map((key) => [key, pyGet(exec, key)]))
    : null;
  return new Map<string, PyValue>([
    ["task_id", task], ["attempt", purePathName(pyStrValue(runDir))], ["stage", pyItem(pyItem(pyItem(ts, "stages"), "5-exec"), "status")], ["interrupted", interrupted],
    ["attempt_state", getState(pyStrValue(runDir))], ["run_exit", runExit], ["last_check", last], ["heavy_lane", true], ["lane_holder", heavyHolder(hub)],
  ]);
}

/**
 * kit_roles.cmd_hub_sweep（r3 第 239 轮，界面“解卡”的内核一半）：站主手动触发一次站主回归。owner-sweep.json 的标记设成待跑、指向当前末端（markOwnerSweep，
 * 站主经 exclusive 动了 HEAD 时用的同一份），supervisor 下一轮照常起回归。已有一份在跑或待跑的拒绝（退出 3）；预览交令牌；--expect-state 在标记的文件锁里
 * 重算令牌；标好之后记审计。启动器只在这条命令上把它交给 runConfig。
 */
export async function hubSweep(env: RolesEnv): Promise<number> {
  const { args, out } = env;
  replyMode(args, HUB_SWEEP_STATE_RE);
  const seen: { state?: string; audit?: string; marker?: PyDict; running?: boolean } = {};
  const notes: string[] = [];
  let head: string;
  let since: PyValue = null;
  try {
    const ctx = env.open();
    const hub = new Hub(ctx.repo.root);
    head = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
    const check = (marker: PyDict): void => {
      const running = lockAlive(purePathStr(hub.root, ".owner-sweep"));
      const token = `v1;sweep=${sweepFacts(head, marker, running)}`;
      seen.state = token;
      replyStale(token, args.expect_state ?? null, "", "", HUB_SWEEP_FACTS);
      const busy = sweepBusy(marker, running);
      if (busy !== null) {
        if (args.dry_run !== true) throw new HubError(busy, EXIT_BLOCKED);
        notes.push(`${busy}（这时确认会被拒绝）`);
      }
      seen.marker = marker;
      seen.running = running;
    };
    const marker = readOwnerSweep(hub);
    check(marker); // 确认时也先不拿锁核一遍：过期、拒收的什么也不碰（标记的锁文件也不建）
    if (args.dry_run === true) {
      if (!supervisorAlive(hub)) notes.push("现在没有在跑的 supervisor：标记会留到下一次 themis hub run 才起回归");
    } else {
      const last = pyGet(marker, "last");
      const before = last instanceof Map ? pyGet(last, "head") : null;
      const data = await markOwnerSweep(hub, pyTruthy(before) ? pyStrValue(before) : head, head, ["config", "hub", "sweep"], check);
      since = pyItem(data, "since");
      await hub.appendEvent("owner.sweep_requested", [["head", head], ["since", since]]);
      const lock = new DirLock(purePathStr(hub.root, ".lock")).acquire();
      try {
        seen.audit = appendHubAudit(ctx, HUB_SWEEP_ACTION, [["head", head], ["since", since], ["expect_state", args.expect_state ?? null]]);
      } finally {
        lock.release();
      }
    }
  } catch (error) {
    if (error instanceof HubError) throw new ConfigError(error.message, error.code);
    throw error;
  }
  if (args.dry_run === true) {
    printJson(out, new Map<string, PyValue>([
      ["dry_run", true], ["action", HUB_SWEEP_ACTION], ["preview", sweepPreview(head, seen.marker as PyDict, seen.running === true)], ["needs_yes", false],
      ["notes", notes], ["state", seen.state ?? null],
    ]));
  } else if (args.json === true) {
    printJson(out, new Map<string, PyValue>([["pending", head], ["since", since], ["audit", seen.audit ?? null], ["notes", []]]));
  } else {
    out.print(`站主回归标成待跑了（末端 ${head.slice(0, 12)}）：supervisor 下一轮起回归，跑完记进 .agent/mailbox/ledger/owner-sweep.json，红了写信`);
  }
  return EXIT_OK;
}

/** kit_roles._hub_sweep_facts：末端、owner-sweep.json 的整份标记、有没有正在跑的站主回归，照 canonicalJson 取 sha256。 */
function sweepFacts(head: string, marker: PyDict, running: boolean): string {
  return sha256Hex(encodeUtf8(canonicalJson(new Map<string, PyValue>([["head", head], ["marker", marker], ["running", running]]))));
}

/** kit_roles._hub_sweep_busy：已有一份站主回归在跑或待跑时拒绝的说法；都没有是 null。 */
function sweepBusy(marker: PyDict, running: boolean): string | null {
  if (running) return "站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起";
  const head = pyGet(marker, "head");
  if (pyTruthy(pyGet(marker, "pending"))) return `已有一份站主回归待跑（末端 ${codePoints(pyTruthy(head) ? pyStrValue(head) : "").slice(0, 12).join("")}）：supervisor 会起它，不用再标`;
  return null;
}

/** kit_roles._hub_sweep_preview：当前末端；上一次站主回归（末端、时刻、退出码、算不算过、一过性的几条、跑了几份门禁，没跑过是 null）；有没有在跑、待跑的。 */
function sweepPreview(head: string, marker: PyDict, running: boolean): PyDict {
  const last = pyGet(marker, "last");
  const orEmpty = (value: PyValue): PyValue => (pyTruthy(value) ? value : []);
  const shown = last instanceof Map ? new Map<string, PyValue>([
    ["head", pyGet(last, "head")], ["at", pyGet(last, "at")], ["exit", pyGet(last, "exit")],
    ["passed", pyEq(pyGet(last, "exit"), 0n) || pyTruthy(pyGet(last, "flaky"))], ["flaky", [...pyIter(orEmpty(pyGet(last, "flaky")))]],
    ["gates", BigInt(pyLenValue(orEmpty(pyGet(last, "tests"))))],
  ]) : null;
  return new Map<string, PyValue>([["head", head], ["last", shown], ["running", running], ["pending", pyTruthy(pyGet(marker, "pending"))]]);
}

/** 对最近一次 attempt 重新核验（不重跑执行端）。 */
export async function cmdExecRecheck(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const task = text(args, "task");
  const result = await withTaskQuiet(hub, task, out, deps, () => new Engine(hub, null, null, deps).recheckExec(task));
  return printExecRechecked(out, task, result);
}

/** kit_hub.exec_rechecked：重新核验之后告诉站主的一行（exec-recheck 与 config hub recheck 不带 --json 时，第 239 轮抽出），交回退出码：过了 0，没过 1。 */
export function printExecRechecked(out: CommandOut, task: string, result: PyValue): number {
  const ok = pyTruthy(pyItem(result, "check_ok"));
  out.print(`${task} 执行阶段重新核验：${ok ? "通过" : "未通过"}（attempt 状态 ${pyStrValue(pyGet(result, "status"))}，check --fresh 退出码 `
    + `${pyStrValue(pyGet(result, "check_exit"))}，范围违规 ${pyStrValue(pyGet(result, "scope_violations"))}）`);
  return ok ? EXIT_OK : EXIT_FAIL;
}

/** 站主收信：逐封打印，不是 --peek 就挪进 cur。 */
export async function cmdTake(args: CommandArgs, out: CommandOut = new PyOut()): Promise<number> {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const letters = hub.unread(OWNER);
  for (const path of letters) {
    out.print(readText(path));
    if (!pyTruthy(args["peek"] ?? false)) await hub.take(path);
  }
  if (letters.length === 0) out.print("（站主没有未读信）");
  return EXIT_OK;
}

/** 主任务与信箱概况。 */
export function cmdStatus(args: CommandArgs, out: CommandOut = new PyOut(), deps: EngineDeps = REAL_ENGINE_DEPS): number {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const state = hub.loadState();
  const unread = new Map<string, PyValue>([...Object.keys(ROSTER), OWNER].map((agent) => [agent, BigInt(hub.unread(agent).length)]));
  if (pyTruthy(args["json"] ?? false)) {
    out.print(dumps(new Map<string, PyValue>([["tasks", state.tasks()], ["unread", unread]]), { ensureAscii: false, indent: 2 }));
    return EXIT_OK;
  }
  for (const ts of state.tasks().values()) {
    out.print(`## ${pyStrValue(pyItem(ts, "task"))} ${pyStrValue(pyItem(ts, "title"))}（${pyStrValue(pyItem(ts, "status"))}）`);
    out.print(stageStatusTable(ts as PyDict));
    out.print();
  }
  const shown = [...unread].filter(([, count]) => count !== 0n).map(([agent, count]) => `${agent} ${count}`);
  out.print(`未读：${shown.join("、") || "无"}`);
  out.print(`运行中的 hub：${runningHub(purePathStr(hub.root, ".runner"), deps)}`);
  const runnersDir = purePathStr(hub.root, ".runners");
  const runners = isDirectory(runnersDir)
    ? readdirSync(runnersDir).filter((name) => lockAlive(purePathStr(runnersDir, name), deps)).sort(cmpCodePoints)
    : [];
  const executing = landingBlockers(hub, new Map<string, PyValue>([["task", null], ["contract_task", NUL]]), true, true, deps).map(pyStrValue);
  out.print(`并行：最多 ${configuredParallel(hub, { parallel: null })} 个主任务；在跑的主任务 runner：${runners.join("、") || "无"}；`
    + `在跑的执行端：${executing.join("、") || "无"}`);
  const queue = laneQueue(hub, deps);
  out.print(`重活车道：${heavyHolder(hub, deps) || "空"}${queue.length ? `；排队 ${queue.length} 份：${queue.join("、")}` : ""}`);
  const resting = quizsResting(purePathStr(hub.root, QUIZS_STATE_DIR), Math.floor(Date.now() / 1000));
  if (resting.length > 0) out.print(`Quizs 改用替补：${resting.join("；")}`); // 第 204 轮
  const stuck = jevStuck(hub);
  if (stuck !== null) { // 第 191 轮
    const detail = stuck.get("detail") as string;
    out.print(`JEV：自 ${pyStrValue(stuck.get("since") as PyValue)} 起连续 ${stuck.get("count") as bigint} 次无意见（${stuck.get("reason") as string}），`
      + `最近一次 ${pyStrValue(stuck.get("last") as PyValue)}${detail ? `，对方回复：${detail}` : ""}`);
  }
  return EXIT_OK;
}

/** status 的“运行中的 hub”：锁目录里的 owner.json 原样打出。持有者已经不在（supervisor 被硬收掉、Bun 收到 CTRL_BREAK
 *  不走 finally，锁目录都会留下）时写“无”，带上记着的 pid 与起的时刻（第 166 轮）。 */
function runningHub(runner: string, deps: EngineDeps): string {
  if (!isDirectory(runner)) return "无";
  const text = pyStrip(readText(purePathStr(runner, "owner.json")));
  if (lockAlive(runner, deps)) return text;
  const owner = loads(text);
  const at = pyGet(owner, "at");
  return `无（上一个 pid ${pyStrValue(pyItem(owner, "pid"))} 已经不在，${pyTruthy(at) ? pyStrValue(at) : "?"} 起的）`;
}

export function recordedSum(rows: readonly PyDict[], key: string): string {
  const values = rows.filter((row) => pyGet(row, key) !== null).map((row) => pyItem(row, key));
  return values.length > 0 ? pyStrValue(pySum(values)) : "未记";
}

/** token 用量的加总，以万为单位；记录里都没有时写“未记”。 */
export function tokenSum(rows: readonly PyDict[], key: string): string {
  const values = rows.filter((row) => pyGet(row, key) !== null).map((row) => pyItem(row, key));
  return values.length > 0 ? `${pyFixed(pyFloatOf(pySum(values)) / 10000, 1)} 万` : "未记";
}

/** 执行端每个主任务的 attempt 数与墙钟，读账本里的 exec.started / exec.finished。 */
export function execMetrics(hub: Hub): PyDict {
  const started = new Map<PyKey, [PyValue, PyValue]>();
  const totals: PyDict = new Map();
  const ledger = hub.ledger();
  for (const line of existsSync(ledger) ? jsonlLines(readText(ledger)) : []) {
    let event: PyValue;
    try {
      event = loads(line);
    } catch (error) {
      if (error instanceof PyJsonError) continue;
      throw error;
    }
    const kind = getOf(event, "event");
    if (pyEq(kind, "exec.started")) {
      const runDir = hashable(getOf(event, "run_dir"));
      const key = [...started.keys()].find((item) => pyEq(item, runDir));
      started.set(key === undefined ? runDir : key, [getOf(event, "task"), getOf(event, "at")]);
      continue;
    }
    if (!pyEq(kind, "exec.finished")) continue;
    const runDir = hashable(getOf(event, "run_dir"));
    const key = [...started.keys()].find((item) => pyEq(item, runDir));
    if (key !== undefined) {
      const [task, at] = started.get(key) as [PyValue, PyValue];
      started.delete(key);
      const seconds = (secondsOf(pyItem(event, "at")) - secondsOf(at));
      const name = hashable(task);
      const found = [...totals.keys()].find((item) => pyEq(item, name));
      if (found === undefined) totals.set(name, new Map<string, PyValue>([["attempts", 0n], ["seconds", 0.0]]));
      const entry = totals.get(found === undefined ? name : found) as PyDict;
      entry.set("attempts", (entry.get("attempts") as bigint) + 1n);
      entry.set("seconds", (entry.get("seconds") as number) + seconds);
    }
  }
  return totals;
}

/** 当字典键用的值：列表、字典照 Python 抛 TypeError（unhashable）。 */
function hashable(value: PyValue): PyKey {
  if (Array.isArray(value) || value instanceof Map) throw new PyCrash("TypeError", `unhashable type: '${pyTypeName(value)}'`);
  return value;
}

/** datetime.strptime(at[:19], "%Y-%m-%dT%H:%M:%S") 的秒数（照 UTC 算；只拿来相减）。 */
function secondsOf(at: PyValue): number {
  if (typeof at !== "string") throw new PyCrash("TypeError", `'${pyTypeName(at)}' object is not subscriptable`);
  const value = head(at, 19);
  const ms = strptimeSeconds(value);
  if (ms === null) throw new PyCrash("ValueError", `time data ${pyRepr(value)} does not match format '%Y-%m-%dT%H:%M:%S'`);
  return ms;
}

const ISO_SECONDS = new RegExp("^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})$");

/** 内核写的 at 都是 utc_now 的“YYYY-MM-DDTHH:MM:SS”加 Z：只认两位的月日时分秒（别的写法照 Python 报 ValueError，不细分报错文字）。 */
function strptimeSeconds(value: string): number | null {
  const match = ISO_SECONDS.exec(value);
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [number, number, number, number, number, number];
  if (year < 1 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 61) return null;
  const date = new Date(Date.UTC(2000, 0, 1));
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCMonth() !== month - 1 || day < 1) return null;
  if (second > 59) return null;
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime() / 1000;
}

/** 各主任务、各端的回合数、用时与花费。 */
export function cmdMetrics(args: CommandArgs, out: CommandOut = new PyOut()): number {
  const hub = new Hub(findRepo(optional(args, "repo")));
  const rows = turnMetrics(hub);
  const executions = execMetrics(hub);
  if (pyTruthy(args["json"] ?? false)) {
    out.print(dumps(new Map<string, PyValue>([["turns", rows], ["exec", executions]]), { ensureAscii: false, indent: 2 }));
    return EXIT_OK;
  }
  printMetrics(rows, executions, out);
  return EXIT_OK;
}

/** print_metrics：metrics 的文字表，每个主任务一张（工人按名字排，有执行端记录的再加一行），最后一行是工人回合的合计；config hub metrics 不带 --json 时打的也是这一份（r3 第 228 轮）。 */
export function printMetrics(rows: readonly PyDict[], executions: PyDict, out: CommandOut): void {
  const tasks = sortedValues([...rows.map((row) => pyItem(row, "task")), ...executions.keys()]);
  for (const task of tasks) {
    out.print(`## ${pyStrValue(task)}`);
    out.print("| 工人 | 回合 | 分钟 | 美元 | 交差退回 | 思考字数 | 思考 token | 读上下文 token | 其中缓存读 | 输出 token |");
    out.print("|---|---|---|---|---|---|---|---|---|---|");
    const theirs = rows.filter((row) => pyEq(pyItem(row, "task"), task));
    for (const agent of sortedValues(theirs.map((row) => pyItem(row, "agent")))) {
      const mine = theirs.filter((row) => pyEq(pyItem(row, "agent"), agent));
      const costs = mine.map((row) => pyItem(row, "cost_usd")).filter((cost) => cost !== null);
      const minutes = pyFloatOf(pySum(mine.map((row) => pyItem(row, "seconds")))) / 60;
      out.print(`| ${pyStrValue(agent)} | ${mine.length} | ${pyFixed(minutes, 1)} | ${costs.length > 0 ? pyFixed(pySum(costs), 2) : "未回报"} | `
        + `${recordedSum(mine, "deliver_refusals")} | ${recordedSum(mine, "thinking_chars")} | ${recordedSum(mine, "thinking_tokens")} | `
        + `${tokenSum(mine, "prompt_tokens")} | ${tokenSum(mine, "cache_read_tokens")} | ${tokenSum(mine, "output_tokens")} |`);
    }
    const found = [...executions.keys()].find((item) => pyEq(item, task));
    if (found !== undefined) {
      const entry = executions.get(found) as PyDict;
      out.print(`| 执行端（调度器 run） | ${pyPercentD(pyItem(entry, "attempts"))} 个 attempt | ${pyFixed(pyFloatOf(pyItem(entry, "seconds")) / 60, 1)} | 见 pi_dispatch metrics |`);
    }
    out.print();
  }
  const known = rows.map((row) => pyItem(row, "cost_usd")).filter((cost) => cost !== null);
  const minutes = pyFloatOf(pySum(rows.map((row) => pyItem(row, "seconds")))) / 60;
  out.print(`工人回合合计：${rows.length} 个，${pyFixed(minutes, 1)} 分钟，${pyFixed(pySum(known), 2)} 美元（回报了花费的部分），`
    + `token：读上下文 ${tokenSum(rows, "prompt_tokens")}、输出 ${tokenSum(rows, "output_tokens")}（回报了用量的部分）`);
}

/** config hub metrics --json 的输出（r3 第 228 轮，界面的“用量按工人”）：按工人、按主任务与全部的汇总，不交逐回合的行。 */
export const HUB_METRICS_SCHEMA = "hub-metrics.v1";
/** 各工人那一行在花费之后加的几项：照文字表的 recordedSum、tokenSum 加总，没回报的回合不计入。 */
const HUB_METRICS_AGENT_SUMS = ["deliver_refusals", "prompt_tokens", "cache_read_tokens", "output_tokens"];
/** 按任务号排的主任务（同 config hub status 挑主任务的键：T 加 3 到 6 位 ASCII 数字，整串匹配）。 */
const HUB_METRICS_TASK_RE = /^T[0-9]{3,6}$/u;

/**
 * hub_metrics（r3 第 228 轮）：turnMetrics 的回合与 execMetrics 的 attempt 按工人、按主任务与全部加总，口径同 printMetrics 的表。工人照名册的
 * 次序（ROSTER 再加站主），名册外的按名字排在后面；主任务按任务号排（不是 T 加数字的排在最后）；没有执行端记录的主任务两项都是 0。
 */
export function hubMetrics(rows: readonly PyDict[], executions: PyDict): PyDict {
  const order: PyValue[] = [...Object.keys(ROSTER), OWNER];
  const rank = (name: PyValue): number => {
    const at = order.findIndex((item) => pyEq(item, name));
    return at < 0 ? order.length : at;
  };
  const agents = firstSeen(rows.map((row) => pyItem(row, "agent"))).sort((a, b) => rank(a) - rank(b) || cmpCodePoints(pyStrValue(a), pyStrValue(b)));
  const tasks = firstSeen([...rows.map((row) => pyItem(row, "task")), ...executions.keys()]).sort(compareMetricsTasks);
  const agentRows = agents.map((agent) => {
    const mine = rows.filter((row) => pyEq(pyItem(row, "agent"), agent));
    return new Map<string, PyValue>([["agent", agent], ...turnUsage(mine), ...HUB_METRICS_AGENT_SUMS.map((key): [string, PyValue] => [key, reportedTotal(mine, key)])]);
  });
  const taskRows = tasks.map((task) => {
    const found = [...executions.keys()].find((item) => pyEq(item, task));
    const entry = found === undefined ? null : (executions.get(found) as PyDict);
    return new Map<string, PyValue>([
      ["task", task], ...turnUsage(rows.filter((row) => pyEq(pyItem(row, "task"), task))),
      ["exec_attempts", entry === null ? 0n : pyItem(entry, "attempts")], ["exec_seconds", entry === null ? 0.0 : pyItem(entry, "seconds")],
    ]);
  });
  const entries = [...executions.values()] as PyDict[];
  const totals = new Map<string, PyValue>([
    ...turnUsage(rows), ["prompt_tokens", reportedTotal(rows, "prompt_tokens")], ["output_tokens", reportedTotal(rows, "output_tokens")],
    ["exec_attempts", pySum(entries.map((entry) => pyItem(entry, "attempts")))], ["exec_seconds", pySum(entries.map((entry) => pyItem(entry, "seconds")), 0.0)],
  ]);
  return new Map<string, PyValue>([["schema_version", HUB_METRICS_SCHEMA], ["agents", agentRows], ["tasks", taskRows], ["totals", totals]]);
}

/** turn_usage：一组回合的回合数、用时（turnMetrics 的原值依次相加，浮点）、回报了的花费之和（都没回报时 null）与回报了花费的回合数。 */
function turnUsage(rows: readonly PyDict[]): [string, PyValue][] {
  return [
    ["turns", BigInt(rows.length)], ["seconds", pySum(rows.map((row) => pyItem(row, "seconds")), 0.0)],
    ["cost_usd", reportedTotal(rows, "cost_usd")], ["cost_turns", BigInt(rows.filter((row) => pyItem(row, "cost_usd") !== null).length)],
  ];
}

/** reported_total：回报了这一项的回合之和，没回报（null）的回合不计入、回报 0 的照算；一个都没回报时 null。同 recordedSum、tokenSum 的口径，只是交原值。 */
function reportedTotal(rows: readonly PyDict[], key: string): bigint | number | null {
  const reported = rows.filter((row) => pyGet(row, key) !== null).map((row) => pyItem(row, key));
  return reported.length > 0 ? pySum(reported) : null;
}

/** first_seen：去掉重复的值、保留第一次出现的次序（相等照 Python 的 ==）。 */
function firstSeen(values: readonly PyValue[]): PyValue[] {
  const found: PyValue[] = [];
  for (const value of values) if (!found.some((item) => pyEq(item, value))) found.push(value);
  return found;
}

/** metrics_task_key：T 后面的数，一样大时按名字（T0999 在 T999 前）；turnMetrics 记成 ? 的与别的写法排在最后、按名字。 */
function metricsTaskKey(task: PyValue): [number, number, string] {
  return typeof task === "string" && HUB_METRICS_TASK_RE.test(task) ? [0, Number(task.slice(1)), task] : [1, 0, pyStrValue(task)];
}

function compareMetricsTasks(a: PyValue, b: PyValue): number {
  const [groupA, numberA, nameA] = metricsTaskKey(a);
  const [groupB, numberB, nameB] = metricsTaskKey(b);
  return groupA - groupB || numberA - numberB || cmpCodePoints(nameA, nameB);
}

/** config hub turns --json 的输出（r3 第 236 轮，界面按主任务看各岗位的每一回合）。 */
export const HUB_TURNS_SCHEMA = "hub-turns.v1";
/** kit_hub.HUB_TURN_FIELDS：turns 每行的键，回合与结局、用量（turnMetrics 那一层的值，与 metrics 同一份）、载体（turnDetail 照记录原样的几项）。 */
const HUB_TURN_FIELDS = ["turn_id", "session_key", "agent", "started_at", "finished_at", "seconds", "exit_code", "output_ok", "timed_out",
  "violations", "deliver_refusals", "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "adapter",
  "model_requested", "models", "binding_profile", "effort_requested", "effort_mapped", "effort_effective", "quizs_fallback"];

/**
 * kit_hub.hub_turns（r3 第 236 轮）：turnMetrics(hub, true) 里属于 task 的回合。task 是主任务号时连同它九个阶段的（同 hubMetrics 按主任务分组），是阶段的
 * 子任务号时只要 session_key 就是它的；次序照 turnMetrics。last 给了只交最后 last 个，truncated 说截没截。totals 数全部匹配的回合，口径同 hubMetrics 的
 * tasks 一行；执行端的 attempt 记在主任务上，算进主任务与它的 5-exec，别的阶段是 0 与 0.0。
 */
export function hubTurns(rows: readonly PyDict[], executions: PyDict, task: string, last: bigint | null): PyDict {
  const [main, stage] = stageOf(task);
  const mine = rows.filter((row) => (stage === null ? pyEq(pyItem(row, "task"), main) : pyEq(pyItem(row, "session_key"), task)));
  const key = stage === null || stage === "5-exec" ? [...executions.keys()].find((item) => pyEq(item, main)) : undefined;
  const found = key === undefined ? null : (executions.get(key) as PyDict);
  const totals = new Map<string, PyValue>([
    ...turnUsage(mine), ["exec_attempts", found === null ? 0n : pyItem(found, "attempts")], ["exec_seconds", found === null ? 0.0 : pyItem(found, "seconds")],
  ]);
  const shown = last === null ? mine : mine.slice(-Number(last));
  return new Map<string, PyValue>([
    ["schema_version", HUB_TURNS_SCHEMA], ["task", task], ["turns", shown.map((row) => new Map(HUB_TURN_FIELDS.map((field): [string, PyValue] => [field, pyItem(row, field)])))],
    ["totals", totals], ["truncated", last !== null && mine.length > Number(last)],
  ]);
}

/** kit_hub.print_turns（r3 第 236 轮）：有回合时一张表，每回合一行（分钟、美元与 token 各栏的写法同 printMetrics 的表），最后一行是 totals。 */
export function printTurns(payload: PyDict, out: CommandOut): void {
  const shown = (value: PyValue): string => (value === null ? "-" : pyStrValue(value));
  const yes = (value: PyValue): string => (value === true ? "是" : value === false ? "否" : "-");
  const turns = pyItem(payload, "turns") as PyDict[];
  if (turns.length > 0) {
    out.print(`## ${pyStrValue(pyItem(payload, "task"))}`);
    out.print("| 回合 | 阶段 | 工人 | 开始 | 分钟 | 退出码 | 交出 | 超时 | 越权 | 交差退回 | 美元 | 读上下文 token | 其中缓存读 | 输出 token |");
    out.print("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const turn of turns) {
      const cost = pyItem(turn, "cost_usd");
      out.print(`| ${shown(pyItem(turn, "turn_id"))} | ${shown(pyItem(turn, "session_key"))} | ${shown(pyItem(turn, "agent"))} | ${shown(pyItem(turn, "started_at"))} | `
        + `${pyFixed(pyFloatOf(pyItem(turn, "seconds")) / 60, 1)} | ${shown(pyItem(turn, "exit_code"))} | ${yes(pyItem(turn, "output_ok"))} | `
        + `${yes(pyItem(turn, "timed_out"))} | ${shown(pyItem(turn, "violations"))} | ${recordedSum([turn], "deliver_refusals")} | `
        + `${cost === null ? "未回报" : pyFixed(pyFloatOf(cost), 2)} | ${tokenSum([turn], "prompt_tokens")} | ${tokenSum([turn], "cache_read_tokens")} | `
        + `${tokenSum([turn], "output_tokens")} |`);
    }
    out.print();
  }
  const totals = pyItem(payload, "totals") as PyDict;
  const usd = pyItem(totals, "cost_usd");
  const cost = usd === null ? "花费未回报" : `${pyFixed(pyFloatOf(usd), 2)} 美元（回报了花费的 ${pyPercentD(pyItem(totals, "cost_turns"))} 个回合）`;
  const note = pyItem(payload, "truncated") === true ? `（表里只列了最后 ${turns.length} 个回合）` : "";
  out.print(`${pyStrValue(pyItem(payload, "task"))} 合计：${pyPercentD(pyItem(totals, "turns"))} 个回合，${pyFixed(pyFloatOf(pyItem(totals, "seconds")) / 60, 1)} 分钟，`
    + `${cost}；执行端 ${pyPercentD(pyItem(totals, "exec_attempts"))} 个 attempt，${pyFixed(pyFloatOf(pyItem(totals, "exec_seconds")) / 60, 1)} 分钟${note}`);
}

/** config hub metrics（r3 第 228 轮）与 config hub turns（第 236 轮）用的几样：hub 包依赖 config，config 引不到这里，由启动器（@themis/cli）交过去。 */
export const HUB_METRICS_SOURCE: HubMetricsSource = {
  summary: (repoRoot) => {
    const hub = new Hub(repoRoot);
    return hubMetrics(turnMetrics(hub), execMetrics(hub));
  },
  table: (repoRoot, out) => {
    const hub = new Hub(repoRoot);
    printMetrics(turnMetrics(hub), execMetrics(hub), out);
  },
  turns: (repoRoot, task, last) => {
    const hub = new Hub(repoRoot);
    return hubTurns(turnMetrics(hub, true), execMetrics(hub), task, last);
  },
  printTurns,
};

/**
 * sorted(set(values))：去重后照 Python 的 < 排；None 与文字混在一起时照 Python 抛 TypeError。全是同一种非文字的值时不排（Python 会照数值排）：
 * 只有手改过的台账、exec.started 写了整数主任务号才碰得到（themistally-04 复核时指出，接受）。
 */
function sortedValues(values: readonly PyValue[]): PyValue[] {
  const unique: PyValue[] = [];
  for (const value of values) if (!unique.some((item) => pyEq(item, value))) unique.push(value);
  if (unique.some((item) => typeof item !== "string") && unique.length > 1) {
    const kinds = [...new Set(unique.map(pyTypeName))];
    if (kinds.length > 1) throw new PyCrash("TypeError", `'<' not supported between instances of '${kinds[1]}' and '${kinds[0]}'`);
  }
  return unique.sort((a, b) => (typeof a === "string" && typeof b === "string" ? cmpCodePoints(a, b) : 0));
}

/** 合同端开工了没有：ts["contract"] 有内容，或 2-contract 不是 idle。 */
function contractStarted(ts: PyDict): boolean {
  return pyTruthy(pyItem(ts, "contract")) || !pyEq(pyItem(pyItem(pyItem(ts, "stages"), "2-contract"), "status"), "idle");
}

/** ts.setdefault(key, [])：交回那个列表。 */
function listOf(ts: PyDict, key: string): PyValue[] {
  if (!ts.has(key)) ts.set(key, []);
  const value = ts.get(key);
  if (!Array.isArray(value)) throw new PyCrash("AttributeError", `'${pyTypeName(value as PyValue)}' object has no attribute 'append'`);
  return value;
}

const orList = (value: PyValue): PyValue => (pyTruthy(value) ? value : []);
const orMap = (value: PyValue): PyValue => (pyTruthy(value) ? value : new Map());

function popItem(map: PyDict, key: string): PyValue {
  if (!map.has(key)) throw new PyCrash("KeyError", pyRepr(key));
  const value = map.get(key) as PyValue;
  map.delete(key);
  return value;
}

function lenOf(value: PyValue): number {
  if (typeof value === "string") return codePoints(value).length;
  if (Array.isArray(value)) return value.length;
  if (value instanceof Map) return value.size;
  throw new PyCrash("TypeError", `object of type '${pyTypeName(value)}' has no len()`);
}

/**
 * sys.stdin.read()：main 已把标准输入重设成 UTF-8（errors="replace"），通用换行。经启动器、管道送字节的情形由 hub-handoff 契约的命令表
 * 场景核（3883，⑤j3）；j1 的契约换成采样时读到的文字。
 */
function readStdin(): string {
  const CR = String.fromCharCode(13);
  // ignoreBOM：Python 的 utf-8（不是 utf-8-sig）留下开头的 U+FEFF，strip() 也不去它；TextDecoder 缺省会吃掉（Node、Bun 实测）
  const decoded = new TextDecoder("utf-8", { ignoreBOM: true }).decode(readFileSync(0));
  return decoded.split(CR + LF).join(LF).split(CR).join(LF);
}


function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
