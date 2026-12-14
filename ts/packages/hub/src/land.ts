// 结项与落地（迁移第 ⑤h1 片）：kit_hub.py 的 landing_blockers、finalize、landing_records、undo_landing、landed_meanwhile、commit_records、
// on_branch、landing_chain、land_oracle、land_rework_chain、record_pass，以及结项后的收尾 remove_workspaces、retire_attempts、tidy_finished。
// 后台回归与落地预演在 sweep.ts（⑤h2）。deps 只给契约用（照 ⑤g2）：用例当时换掉的 run_pd、调度器的 _running_attempts，以及执行标记的
// pid_alive（标记记的是采样进程的 pid）照记录注入；生产调用方不传。执行标记、oracle、rework_chain、workspaces 与 meta.json 可以是任何 JSON 值：取键、迭代、格式化与报错照 Python。
import { chmodSync, lstatSync, readdirSync, rmSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { utcNow } from "@themis/base/clock";
import { readText } from "@themis/base/fsutil";
import { pyCaught } from "@themis/base/pyexc";
import { PyCrash, pyGet, pyIntOf, pyItem, pyIter, pyJoin, pyPlus, pyStrValue, pyTruthy, pyTypeName } from "@themis/base/pyfmt";
import { pyDecodeUtf8Replace } from "@themis/base/pyio";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { abspath, normcase, osPathJoin, purePathName, purePathParent, purePathStr, pyExists, pyResolve } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pySplitlines, pyStrip } from "@themis/base/pyre";
import { pidAlive } from "@themis/base/process";
import { pyEq } from "@themis/base/pyvalue";
import { globPaths } from "@themis/dispatcher/instruction";
import { runningAttempts } from "@themis/dispatcher/integrate";
import { DispatchError, Repo } from "@themis/dispatcher/repo";
import { pathArg } from "@themis/dispatcher/evidence";
import { getState } from "@themis/dispatcher/status";
import { type ContractDeps, REAL_DEPS } from "./accept.ts";
import { comparePaths, pyDictOf } from "./audit.ts";
import { contractPaths, tail } from "./contract.ts";
import { HubError } from "./errors.ts";
import { removeInputs, worktreeRoot } from "./inputs.ts";
import { ATTEMPT_IN_FLIGHT, checksPassed, emptyCommit, latestChecks, pySliceHead } from "./exec.ts";
import { attemptBase } from "./gatepost.ts";
import { checksSeconds, regressionCheckIds, regressionFloors } from "./heavy.ts";
import { git, workspaceStatus } from "./kernel.ts";
import type { Hub } from "./mailbox.ts";
import { argText, attemptContract, execMarks, runGit, runMerged, writeReview } from "./runexec.ts";
import { gateFile, tierOf } from "./taskstate.ts";

const BS = String.fromCharCode(92);
const LF = String.fromCharCode(10);
const WIN = process.platform === "win32";

/** 用例当时换掉、契约照记录注入的内层调用；缺省是真的。 */
export interface LandDeps extends ContractDeps {
  /** pd._running_attempts(pd.Repo(hub.repo))。 */
  readonly runningAttempts: (repo: Repo) => string[];
  /** pd.pid_alive：执行标记的持有进程还在不在（不知道是 None）。 */
  readonly pidAlive: (pid: number) => boolean | null;
  /** kit_hub.worktree_root：结项收尾找派遣根目录下没登记的 attempt 目录（第 239 轮）。 */
  readonly worktreeRoot: (repo: string) => string | Promise<string>;
}

export const REAL_LAND_DEPS: LandDeps = { ...REAL_DEPS, runningAttempts, pidAlive, worktreeRoot };

/** x or y。 */
const or = (value: PyValue, fallback: PyValue): PyValue => (pyTruthy(value) ? value : fallback);
/** value[:12]，再照 "%s" 格式化。 */
const short = (value: PyValue): string => pyStrValue(pySliceHead(value, 12));

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Path.stem：最后一个点之前（点在开头或末尾时整个名字）。 */
function stem(path: string): string {
  const name = purePathName(path);
  const at = name.lastIndexOf(".");
  return at > 0 && at < name.length - 1 ? name.slice(0, at) : name;
}

/** Path.suffix。 */
function suffix(path: string): string {
  const name = purePathName(path);
  const at = name.lastIndexOf(".");
  return at > 0 && at < name.length - 1 ? name.slice(at) : "";
}

/** Path / value：value 不是字符串时照 Python 报 TypeError。 */
function joinPath(base: string, value: PyValue): string {
  if (typeof value !== "string") throw new PyCrash("TypeError", `unsupported operand type(s) for /: '${WIN ? "WindowsPath" : "PosixPath"}' and '${pyTypeName(value)}'`);
  return purePathStr(base, value);
}

/** record.clear(); record.update(before)：before 是 dict(record) 拷下的。 */
function restoreRecord(record: PyValue, before: PyDict): void {
  if (record instanceof Map) {
    record.clear();
    for (const [key, item] of before) record.set(key, item);
    return;
  }
  if (!Array.isArray(record)) throw new PyCrash("AttributeError", `'${pyTypeName(record)}' object has no attribute 'clear'`);
  record.length = 0;
  throw new PyCrash("AttributeError", "'list' object has no attribute 'update'");
}

/** record.update(landed_at=…, landed_by=…)。 */
function markLanded(record: PyValue, how: string): void {
  if (!(record instanceof Map)) throw new PyCrash("AttributeError", `'${pyTypeName(record)}' object has no attribute 'update'`);
  record.set("landed_at", utcNow());
  record.set("landed_by", how);
}

/**
 * 挡着本主任务落地的：别的主任务挂着的执行标记（持有进程还在），后台在跑的门禁回归（第 62 轮；sweeps=False 时不算），以及调度器记着
 * 在跑的别的 attempt（站主手动派的也算；integrate 自己也会因为它们拒绝落地）。第 174 轮：executors 为假时执行端的标记与在跑的 attempt
 * 都不算。结项落地只让 HEAD 往前快进，调度器把运行期间随之变化的文件记进 landed_paths、不列进复审的注意事项，所以结项不再等别的执行端
 * （integrate 带 --while-running）；站主的 exclusive 照旧等（合入新一轮内核不落在一个 attempt 的中途）。
 */
export function landingBlockers(hub: Hub, ts: PyDict, sweeps: PyValue = true, executors: PyValue = true, deps: LandDeps = REAL_LAND_DEPS): PyValue[] {
  const found: PyValue[] = [];
  const marks = execMarks(hub);
  for (const path of isDir(marks) ? globPaths(marks, ["*.json"]).map((item) => purePathStr(item)).sort(comparePaths) : []) {
    let mark: PyValue;
    try {
      mark = loads(readText(path) || "{}");
    } catch (error) {
      if (!pyCaught(error, ["ValueError"])) throw error;
      mark = new Map();
    }
    const task = pyGet(mark, "task");
    const sweep = pyTruthy(pyGet(mark, "sweep"));
    if (pyEq(task, pyItem(ts, "task")) || (sweep && !pyTruthy(sweeps)) || (!sweep && !pyTruthy(executors))) continue;
    // 进程已经不在：标记作废。不知道（None）照样算挡着
    if (pyTruthy(pyGet(mark, "pid")) && deps.pidAlive(Number(pyIntOf(pyItem(mark, "pid")))) === false) continue;
    found.push(or(pyGet(mark, "label"), `${pyStrValue(or(pyGet(mark, "task"), stem(path)))} 的执行端`));
  }
  if (!pyTruthy(executors)) return found;
  let running: string[];
  try {
    running = deps.runningAttempts(new Repo(hub.repo));
  } catch (error) {
    if (!(error instanceof DispatchError) && !pyCaught(error, ["OSError"])) throw error;
    running = [];
  }
  const own = pyPlus(pyItem(ts, "contract_task"), "/") as string;
  found.push(...running.filter((item) => !item.replaceAll(BS, "/").startsWith(own)).map((item) => `attempt ${item}`));
  return found;
}

/**
 * 结项：把终审报告写成复审记录，verdict PASS，再 integrate（本地分支，ff-only，不推送）。可以重试：attempt 已经是 PASS 就不再记一次结论。
 * 第 233 轮（候选 #114）：拼树之前先核对候选的基线（同落地预演的 landingBaseProblem）：对不上什么都不落地、不记结论，问题交给站主。
 */
export async function finalize(hub: Hub, ts: PyDict, deps: LandDeps = REAL_LAND_DEPS): Promise<[boolean, string]> {
  const runDir = pathArg(pyItem(pyItem(ts, "exec"), "run_dir"));
  const mismatch = landingBaseProblem(hub, ts, runDir);
  if (mismatch !== null) return [false, mismatch];
  if (getState(runDir) !== "PASS") {
    const problem = await recordPass(hub, ts, runDir, deps);
    if (problem) return [false, problem];
  }
  const headBefore = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  const recordsBefore = landingRecords(ts).map((record) => pyDictOf(record).toDict());
  let problem = (await landOracle(hub, ts)) || (await landReworkChain(hub, ts));
  const net = netLandingArgs(ts); // 第 240 轮（候选 #123）：返工链按净改动落地，integrate 末尾加上这几个参数
  const pd: Pick<LandDeps, "runPd"> = net.length ? { runPd: (h, args, seconds) => deps.runPd(h, [...args, ...net], seconds) } : deps;
  let out = "";
  if (!problem) {
    const [code, text] = await pd.runPd(hub, ["integrate", runDir, "--while-running", ...rehearsedWaiver(hub, ts), ...regressionFloors(hub, ts)], checksSeconds(hub, ts, 3600));
    out = text;
    ts.set("integrated", new Map<string, PyValue>([["exit", BigInt(code)], ["tail", tail(out, 15n)], ["at", utcNow()]]));
    if (code !== 0) problem = `integrate 没有落地（退出码 ${code}）：${LF}${tail(out, 15n)}${landedMeanwhile(hub, ts, headBefore)}`;
  }
  if (problem) return [false, problem + (await undoLanding(hub, ts, headBefore, recordsBefore))];
  let detail = tail(out, 6n);
  const landedTree = pyStrip(git(["rev-parse", "HEAD^{tree}"], hub.repo));
  const [sha, recordProblem] = await commitRecords(hub, ts);
  detail += LF + (recordProblem || (sha ? `合同与复审记录已提交 ${short(sha)}` : "合同与复审记录没有新改动"));
  if (!pyEq(headBefore, pyItem(ts, "base_head"))) {
    // 任务期间分支前进了（并行的主任务先落地了）：integrate 只跑了本合同的检查，别的主任务的门禁没跑。
    // 回归在放开落地锁之后跑（Engine.after_land），不挡别的主任务开始执行
    const rehearsal = or(pyGet(ts, "rehearsal"), new Map());
    if (pyTruthy(pyGet(rehearsal, "ok")) && pyEq(pyGet(rehearsal, "tree"), landedTree)) {
      // 第 171 轮：落地预演已在这棵树上跑过全部门禁基准。之后的记录提交只动 .agent/ 下的合同与复审记录
      ts.set("regression", new Map<string, PyValue>([
        ["skipped", true], ["head_before", headBefore], ["tree", landedTree], ["rehearsed_at", pyGet(rehearsal, "at")],
      ]));
      await hub.appendEvent("regression.skipped", [["task", pyItem(ts, "task")], ["head_before", headBefore], ["tree", landedTree]]);
      detail += `${LF}任务期间分支前进了（${short(pyItem(ts, "base_head"))} → ${short(headBefore)}）：落地预演已在落地的这棵树上跑过全部门禁基准，不再跑合入后回归`;
    } else {
      ts.set("regression", new Map<string, PyValue>([["pending", true], ["head_before", headBefore]]));
      detail += `${LF}任务期间分支前进了（${short(pyItem(ts, "base_head"))} → ${short(headBefore)}）：放开落地锁之后在新末端上跑全部门禁回归`;
    }
  }
  return [true, detail];
}

/**
 * 第 172 轮：落地预演过了，就把它已在那棵树上跑过的全量回归豁免给 integrate，由调度器核对合并后的树就是那棵（--skip-if-tree，
 * 不是就照常全跑）。T042 的落地检查 24 分钟，其中 R01 22 分钟，跑的正是预演跑过的那些门禁基准。只认逐字是
 * “python -m pytest <预演跑过的门禁基准> -q”、在仓库根跑的回归检查。第 232 轮（候选 #109）：预演在同一棵树上接着跑过、都过了的合同检查
 * （rehearsal 的 checks）一并豁免，合同里没有的编号不交。
 */
export function rehearsedWaiver(hub: Hub, ts: PyDict): string[] {
  const seen = or(pyGet(ts, "rehearsal"), new Map());
  const ran = new Set(pyIter(or(pyGet(seen, "tests"), [])));
  if (!(pyTruthy(pyGet(seen, "ok")) && pyTruthy(pyGet(seen, "tree")) && ran.size)) return [];
  let data: PyValue;
  try {
    data = loads(readText(contractPaths(hub, ts)[1]) || "{}");
  } catch (error) {
    if (!pyCaught(error, ["ValueError"])) throw error;
    return [];
  }
  const checks = pyIter(or(pyGet(data, "checks"), []));
  const covered = coveredChecks(checks, regressionCheckIds(hub, ts), ran);
  const known = new Set(checks.map((check) => pyStrValue(pyGet(check, "id"))));
  const rest = pyIter(or(pyGet(seen, "checks"), [])).filter((id): id is string => typeof id === "string" && known.has(id) && !covered.includes(id));
  if (!covered.length && !rest.length) return [];
  return ["--skip", [...covered, ...rest].join(","), "--reason", `落地预演（${pyStrValue(pyGet(seen, "at"))}）已在这棵树上跑过全部门禁基准${rest.length ? `与合同的检查 ${rest.join("、")}` : ""}`,
    "--skip-if-tree", pyStrValue(pyItem(seen, "tree"))];
}

/**
 * kit_hub.covered_checks：第 172 轮的豁免认哪几条，逐字是“python -m pytest <预演跑过的门禁基准> -q”、在仓库根跑的回归检查（第 232 轮从
 * rehearsedWaiver 抽出来，落地预演跑完门禁基准之后，合同的 required 检查减去这几条接着跑）。
 */
export function coveredChecks(checks: readonly PyValue[], regression: Set<string>, ran: Set<PyValue>): string[] {
  const covered: string[] = [];
  for (const check of checks) {
    const id = pyStrValue(pyGet(check, "id"));
    const argv = pyIter(or(pyGet(check, "argv"), []));
    const pytest = argv.length >= 3 && argv[0] === "python" && argv[1] === "-m" && argv[2] === "pytest";
    if (regression.has(id) && pyEq(pyGet(check, "cwd"), ".") && pytest && argv.at(-1) === "-q" && argv.slice(3, -1).every((item) => ran.has(item))) {
      covered.push(id);
    }
  }
  return covered;
}

/** 结项前要带上分支的提交的记录：门禁的基准测试，以及返工链上的每一轮。 */
export function landingRecords(ts: PyDict): PyValue[] {
  return [pyItem(ts, "oracle"), ...pyIter(or(pyGet(ts, "rework_chain"), []))];
}

/**
 * 结项没落地：撤回这次带上分支的基准测试与返工提交，记录也恢复原样（第 29 轮）。T006 的 integrate 没过，挑上去的两个提交却留在了
 * 分支上：分支上是终审打回过的 attempt-001 的代码，后落地的 T008 又压在上面，合入后的门禁回归也跟着红。返回追加到问题后面的说明。
 */
export async function undoLanding(hub: Hub, ts: PyDict, headBefore: string, recordsBefore: readonly PyDict[]): Promise<string> {
  const head = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  if (head === headBefore) return "";
  if (runGit(["merge-base", "--is-ancestor", headBefore, "HEAD"], hub.repo, "inherit").status !== 0) {
    return `${LF}分支已经不在结项开始时的末端 ${short(headBefore)} 之上，这次带上分支的提交没有撤回（站主处理）`;
  }
  try {
    git(["reset", "-q", "--keep", headBefore], hub.repo);
  } catch (error) {
    if (!(error instanceof HubError)) throw error;
    return `${LF}这次带上分支的提交没能撤回（站主处理）：${error.message}`;
  }
  const records = landingRecords(ts);
  for (let index = 0; index < Math.min(records.length, recordsBefore.length); index += 1) {
    restoreRecord(records[index] as PyValue, recordsBefore[index] as PyDict);
  }
  await hub.appendEvent("landing.undone", [["task", pyItem(ts, "task")], ["head", head], ["back_to", headBefore]]);
  return `${LF}已把这次带上分支的基准测试与返工提交撤回（${short(head)} → ${short(headBefore)}）：分支上不留半截的结项`;
}

/**
 * integrate 的检查在候选上过了、在末端上没过：多半是任务期间先落地的提交与本候选合不到一起（第 29 轮，T007 的 TextViewer 带
 * aria-pressed，T006 门禁查陈列页上任何 aria-pressed）。列出这些提交，站主好找。第 233 轮（候选 #114）：落地预演只红本片自己的门禁时（ownOnly），
 * 开头换成 OWN_MEANWHILE_LEAD，照样列出这些提交。
 */
export function landedMeanwhile(hub: Hub, ts: PyDict, headBefore: string, ownOnly = false): string {
  if (!pyTruthy(pyGet(pyItem(ts, "exec"), "check_ok"))) return "";
  const range = `${pyStrValue(pyItem(ts, "base_head"))}..${headBefore}`;
  const log = pySplitlines(pyStrip(git(["log", "--no-merges", "--format=%h %s", "-n", "11", range], hub.repo, false)));
  if (!log.length) return "";
  const more = log.length > 10 ? `${LF}  …` : "";
  const lead = ownOnly ? OWN_MEANWHILE_LEAD : "本候选在 attempt 的基线上 check 通过过；任务期间分支上先落地了这些提交，没过的检查多半是它们与本候选合不到一起"
    + "（门禁断言写得太宽，或两边真的冲突）：";
  return `${LF}${lead}${LF}${log.slice(0, 10).map((line) => `  ${line}`).join(LF)}${more}`;
}

/**
 * 结项时把本主任务的合同（各版本）与复审记录提交到当前分支（第 20 轮）：并行时站主手动提交会撞上别的主任务正在跑的执行端（调度器把
 * 主工作区 HEAD 的变化列进复审的注意事项），放在持落地锁的结项里做。只提交这两处路径（git commit --only），站主暂存区里别的东西
 * 不会被带上。返回（提交, 问题）。
 */
export async function commitRecords(hub: Hub, ts: PyDict): Promise<[string | null, string | null]> {
  const plans = purePathStr(hub.repo, ".agent", "plans");
  // 合同族名照 SLUG_RE 只有小写字母、数字与连字符，模式里唯一的通配符是 .v* 的 *：globPaths 只认 *，对这个范围与 pathlib 的 glob 一样
  const paths = globPaths(plans, [`${pyStrValue(pyItem(ts, "contract_task"))}.v*`]).map((path) => purePathStr(path))
    .filter((path) => suffix(path) === ".md" || suffix(path) === ".json")
    .map((path) => `.agent/plans/${purePathName(path)}`)
    .sort(cmpCodePoints);
  const reviews = joinPath(purePathStr(hub.repo, ".agent", "reviews"), pyItem(ts, "contract_task"));
  if (isDir(reviews)) paths.push(relativePosix(reviews, hub.repo));
  if (!paths.length) return [null, null];
  if (!pyStrip(git(["status", "--porcelain", "--", ...paths], hub.repo))) return [null, null];
  try {
    git(["add", "--", ...paths], hub.repo);
    const message = `agent: ${pyStrValue(pyItem(ts, "task"))}（${pyStrValue(pyItem(ts, "title"))}）的合同与 hub 的复审记录`;
    git(["commit", "-q", "--only", "-m", message, "--", ...paths], hub.repo);
  } catch (error) {
    if (!(error instanceof HubError)) throw error;
    return [null, `合同与复审记录没有提交成（站主手动提交）：${error.message}`];
  }
  const sha = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  await hub.appendEvent("records.committed", [["task", pyItem(ts, "task")], ["sha", sha], ["paths", [...paths]]]);
  return [sha, null];
}

/** path.relative_to(root).as_posix()：path 是在 root 上拼出来的。 */
function relativePosix(path: string, root: string): string {
  return codePoints(path).slice(codePoints(purePathStr(root)).length + 1).join("").replaceAll(BS, "/");
}

/**
 * 提交已经在当前分支（或 where 这个 worktree 的 HEAD）上：是祖先（ff 过），或者分支上有它挑过来的提交（cherry-pick -x 的标记）。
 * 第 29 轮：以前基准测试按文件内容判断“挑过了”，站主之后在分支上退役或收窄了其中的断言，重试结项时内容对不上，就会再挑一次而冲突；
 * 返工链只看 landed_at，分支被撤回之后记录就不准了。
 */
export function onBranch(hub: Hub, sha: PyValue, where: string | null = null): boolean {
  const cwd = where || hub.repo;
  if (runGit(["merge-base", "--is-ancestor", argText(sha), "HEAD"], cwd, "inherit").status === 0) return true;
  const grep = `--grep=(cherry picked from commit ${pyStrValue(sha)})`;
  return Boolean(pyStrip(git(["log", "--format=%H", "-n", "1", "--fixed-strings", grep, "HEAD"], cwd, false)));
}

/**
 * 返工链上要先带上分支的那几轮：attempt 的基线里有的（基线就是它，或是它的后代）。第 60 轮补：门禁热修补之后执行端从新的基准测试
 * 从头开工，返工链还记着热修补之前的两轮；照旧挑上去，候选补丁新增的文件就撞上链上的同名文件。判断不了（提交不存在等）的照旧算进去，
 * 由挑的那一步报错。
 */
export function landingChain(hub: Hub, ts: PyDict, runDir: string | null): PyValue[] {
  const chain = or(pyGet(ts, "rework_chain"), []);
  if (runDir === null) return [...pyIter(chain)];
  const oracleSha = pyGet(pyItem(ts, "oracle"), "sha");
  const base = tierOf(ts) === "L1" && !pyTruthy(oracleSha)
    ? (pyGet(loads(readText(purePathStr(runDir, "meta.json")) || "{}"), "base_sha") || pyItem(ts, "base_head"))
    : attemptBase(ts, runDir);
  return pyIter(chain).filter((link) => runGit(["merge-base", "--is-ancestor", argText(pyItem(link, "commit")), argText(base)], hub.repo, "ignore").status !== 1);
}

/**
 * kit_hub.landing_base_problem（第 233 轮，候选 #114）：落地（预演与结项）要拼的“基准测试 + 返工链 + 候选”对不对得上候选自己的基线：candidate.json 的 base
 * 要么是基准测试，要么是返工链上要带上的最后一个提交（landingChain）。对不上多半是返工链缺了一环（11-27 T083）。门禁热修补之后复检过、没重派的候选
 * （ts.exec 的 recheck，第 232 轮）复检记的基准测试就是现在这一个时照常拼。candidate.json 读不出、没有 base 时不核对。交回写给站主的问题，对得上是 null。
 */
export function landingBaseProblem(hub: Hub, ts: PyDict, runDir: string): string | null {
  let candidate: PyValue;
  try {
    candidate = loads(readText(purePathStr(runDir, "candidate.json")) || "{}");
  } catch (error) {
    if (!pyCaught(error, ["ValueError"])) throw error;
    return null;
  }
  const base = candidate instanceof Map ? pyGet(candidate, "base") : null;
  const oracle = pyGet(pyItem(ts, "oracle"), "sha");
  if (!(typeof base === "string" && base && pyTruthy(oracle)) || pyEq(pyGet(or(pyGet(pyItem(ts, "exec"), "recheck"), new Map()), "oracle"), oracle)) return null;
  const chain = landingChain(hub, ts, runDir);
  const tip = chain.length ? pyItem(chain[chain.length - 1] as PyValue, "commit") : null;
  if (pyEq(base, oracle) || pyEq(base, tip)) return null;
  const chained = pyTruthy(tip) ? `返工链上要带上的最后一个提交是 ${short(tip)}` : "返工链上没有要带上的提交";
  return `${purePathName(runDir)} 的候选基线 ${short(base)} 对不上要拼的树：基准测试是 ${short(oracle)}，${chained}。多半是返工链缺了一环（派遣时建的返工提交没记进状态，`
    + "例如 runner 在执行端跑的时候崩溃）：照现在的链拼，落地会漏掉那一环的改动，所以没有拼树、没有跑门禁。"
    + `请站主照账本里 ${pyStrValue(pyItem(ts, "task"))} 的 exec.rework_based 核对 rework_chain，补齐之后再预演、结项`;
}

/** kit_hub.own_gates_only（第 233 轮，候选 #114）：落地预演红的是不是只有本片自己的门禁（tests/test_gate_<本片>_baseline.py）。 */
export function ownGatesOnly(ts: PyDict, red: readonly string[]): boolean {
  const own = gateFile(ts, "baseline");
  return red.length > 0 && red.every((item) => item === own || item.startsWith(`${own}::`));
}

/** 第 233 轮（候选 #114）：预演只红本片自己的门禁时，摘要后面接的一句（%s 是本片门禁的文件），与信末列期间先落地的提交那一段的开头。 */
export const OWN_GATES_NOTE = "；红的只有本片自己的门禁（%s）：多半是拼树或候选的问题（返工链缺了一环、候选没收全），不是与新落地的提交冲突";
export const OWN_MEANWHILE_LEAD = "任务期间分支上先落地了这些提交（只有本片门禁的断言写得太宽、撞上了它们，才是它们的事；T006 那次就是）：";

/** kit_hub.NET_MERGE_NOTE（第 240 轮，候选 #123）：返工链逐个挑不上、改按净改动拼了树时，预演摘要接的一句。 */
export const NET_MERGE_NOTE = "；返工提交 %s 逐个挑不到末端上，改按净改动拼的树（基准测试到候选树的三方合并是干净的）";

/** 过了检查的候选：（attempt 目录, candidate.json 的 base, tree）；没有、读不出或缺 base、tree 时为 null（第 221 轮）。 */
export function landingCandidate(ts: PyDict): [string, string, string] | null {
  const given = pyGet(pyItem(ts, "exec"), "run_dir");
  if (!pyTruthy(given) || !pyTruthy(pyGet(pyItem(ts, "exec"), "check_ok"))) return null;
  const runDir = pathArg(given);
  let candidate: PyValue;
  try {
    candidate = loads(readText(purePathStr(runDir, "candidate.json")) || "{}");
  } catch (error) {
    if (!pyCaught(error, ["ValueError"])) throw error;
    return null;
  }
  const [base, tree] = candidate instanceof Map ? [pyGet(candidate, "base"), pyGet(candidate, "tree")] : [null, null];
  if (!(typeof base === "string" && base && typeof tree === "string" && tree)) return null;
  return [runDir, base, tree];
}

/**
 * kit_hub.net_merge_tree（第 240 轮，候选 #123）：返工链逐个挑不上时按净改动拼：在 ours（末端加上基准测试与已挑上的几轮）上，对基准测试与候选树（candidate.json 的
 * tree）做三方合并（git merge-tree --write-tree --merge-base=<基准测试>）。干净就交回合并出的树；不干净、没有基准测试或候选树、基准测试不在候选的
 * 基线里（门禁热修补之后复检的候选，按它的净改动拼会把热修补改回去），都交回 null。
 */
export function netMergeTree(ts: PyDict, ours: string, where: string): string | null {
  const oracle = pyGet(pyItem(ts, "oracle"), "sha");
  const found = landingCandidate(ts);
  if (!pyTruthy(oracle) || found === null) return null;
  const [, base, tree] = found;
  if (runGit(["merge-base", "--is-ancestor", argText(oracle), base], where, "ignore").status !== 0) return null;
  const proc = runGit(["merge-tree", "--write-tree", `--merge-base=${pyStrValue(oracle)}`, ours, tree], where, "pipe");
  if (proc.status !== 0) return null;
  return pyStrip(pyDecodeUtf8Replace(proc.stdout).split(LF)[0] as string);
}

/** 能 ff 就 ff，不能就挑到末端（cherry-pick -x）；挑不上先 --abort，交回 git 的输出（合在一起解码）。 */
function bringOnto(hub: Hub, sha: string): ["ff" | "cherry-pick", null] | [null, string] {
  try {
    git(["merge", "--ff-only", sha], hub.repo);
    return ["ff", null];
  } catch (error) {
    if (!(error instanceof HubError)) throw error;
  }
  const [code, out] = runMerged(["git", "cherry-pick", "-x", sha], hub.repo);
  if (code === 0) return ["cherry-pick", null];
  runGit(["cherry-pick", "--abort"], hub.repo, "ignore");
  return [null, pyDecodeUtf8Replace(out)];
}

/**
 * 把门禁的基准测试带上当前分支；返回问题（成功或不需要时为 None）。候选以基准测试提交为基线：它不在当前分支上时，integrate 只挑
 * “基线→候选”的改动，当前末端上没有基准测试，合同检查跑不通（T001 第一次结项就卡在这里）。它是一审审过、锁定的验收测试，先带上：
 * 能 ff 就 ff；任务进行期间分支前进了，就把它挑到末端（它只新增门禁测试文件），这样任务期间也能往分支上提交。
 */
export async function landOracle(hub: Hub, ts: PyDict): Promise<string | null> {
  if (tierOf(ts) === "L1") return null;
  const oracle = pyGet(pyItem(ts, "oracle"), "sha");
  if (!pyTruthy(oracle) || onBranch(hub, oracle)) return null;
  const files = or(pyGet(pyItem(ts, "oracle"), "files"), []);
  const same = (file: PyValue): boolean => pyStrip(git(["rev-parse", `HEAD:${pyStrValue(file)}`], hub.repo, false))
    === pyStrip(git(["rev-parse", `${pyStrValue(oracle)}:${pyStrValue(file)}`], hub.repo, false));
  if (pyTruthy(files) && pyIter(files).every(same)) return null; // 末端上已经有同样内容的基准测试（重试时挑入过了）
  const [how, out] = bringOnto(hub, oracle as string);
  if (how === null) return `基准测试提交 ${short(oracle)} 既不能 ff，也不能干净地挑到当前分支：${tail(out, 8n)}`;
  markLanded(pyItem(ts, "oracle"), how);
  await hub.appendEvent("oracle.landed", [["task", pyItem(ts, "task")], ["sha", oracle], ["how", how]]);
  return null;
}

/**
 * 返工链上的提交按顺序带上当前分支（第 10 轮）：每一轮的返工提交以上一轮的基线为父提交，integrate 只挑最后一轮“基线→候选”的改动，
 * 前几轮的改动要先在末端上。能 ff 就 ff，不能就挑到末端；重试时跳过已落地的。只带 attempt 的基线里有的那几轮（landing_chain，第 60 轮补）。
 */
export async function landReworkChain(hub: Hub, ts: PyDict): Promise<string | null> {
  const runDir = pyGet(pyItem(ts, "exec"), "run_dir");
  const chain = landingChain(hub, ts, pyTruthy(runDir) ? pathArg(runDir) : null);
  for (const [index, link] of chain.entries()) {
    const sha = pyItem(link, "commit");
    let how: string;
    if (onBranch(hub, sha)) {
      if (pyTruthy(pyGet(link, "landed_at"))) continue;
      how = "already";
    } else if (emptyCommit(hub, sha as string)) {
      if (pyTruthy(pyGet(link, "landed_at"))) continue;
      how = "empty"; // 什么也没改，没东西可挑（第 60 轮）
    } else {
      const [made, out] = bringOnto(hub, sha as string);
      if (made === null) {
        if (await landNetChange(hub, ts, chain.slice(index))) return null; // 第 240 轮（候选 #123）
        return `返工提交 ${short(sha)}（${pyStrValue(pyGet(link, "from"))} 的候选）既不能 ff，也不能干净地挑到当前分支：${tail(out, 8n)}`;
      }
      how = made;
    }
    markLanded(link, how);
    await hub.appendEvent("rework.landed", [["task", pyItem(ts, "task")], ["sha", sha], ["how", how]]);
  }
  return null;
}

/**
 * kit_hub.land_net_change（第 240 轮，候选 #123）：返工链的 rest[0] 既不能 ff、也挑不上时按净改动落地：在当前末端（基准测试与已挑上的几轮都在上面）上
 * 对基准测试与候选树做三方合并（netMergeTree）。干净就把 rest 里的几轮记成 net-merge、交回 true：结项的 integrate 末尾加上 --merge-base <基准测试>
 * 与列出这几轮的尾注（netLandingArgs），一个提交落下它们与候选。不干净交回 false，照旧报挑不上。
 */
async function landNetChange(hub: Hub, ts: PyDict, rest: PyValue[]): Promise<boolean> {
  const tree = netMergeTree(ts, pyStrip(git(["rev-parse", "HEAD"], hub.repo)), hub.repo);
  if (tree === null) return false;
  for (const link of rest) {
    markLanded(link, "net-merge");
    await hub.appendEvent("rework.landed", [["task", pyItem(ts, "task")], ["sha", pyItem(link, "commit")], ["how", "net-merge"]]);
  }
  await hub.appendEvent("landing.net_merged", [["task", pyItem(ts, "task")], ["where", "landing"], ["link", pyItem(rest[0] as PyValue, "commit")], ["tree", tree]]);
  return true;
}

/**
 * kit_hub.net_landing_args（第 240 轮，候选 #123）：返工链里有按净改动落地的几轮（landNetChange 记的 net-merge）时，结项的 integrate 末尾加的参数：
 * 按基准测试到候选的净改动合（--merge-base），提交说明里逐轮列出（Rework-Chain 尾注）。没有就是空的。
 */
export function netLandingArgs(ts: PyDict): string[] {
  const carried = pyIter(or(pyGet(ts, "rework_chain"), [])).filter((link) => link instanceof Map && pyEq(link.get("landed_by") ?? null, "net-merge"));
  if (!carried.length) return [];
  const trailers = carried.flatMap((link) => ["--trailer", `Rework-Chain: ${pyStrValue(pyItem(link, "commit"))} (${pyStrValue(pyGet(link, "from"))})`]);
  return ["--merge-base", pyStrValue(pyItem(pyItem(ts, "oracle"), "sha")), ...trailers];
}

/**
 * 把终审报告写成复审记录，记 verdict PASS；返回问题（成功时为 None）。第 232 轮（候选 #107）：门禁热修补之后复检过、没重派的候选，attempt 自己
 * 最近一次检查若是热修补之前在旧基准测试上跑的、没过，PASS 过不了 G4（与引用这些检查的 DoD 的 G3）：改记 ACCEPTED_WITH_EXCEPTION（recordRechecked）。
 */
export async function recordPass(hub: Hub, ts: PyDict, runDir: string, deps: LandDeps = REAL_LAND_DEPS): Promise<string | null> {
  const recheck = pyGet(pyItem(ts, "exec"), "recheck");
  const waived = pyTruthy(recheck) ? recheckWaivers(runDir) : [];
  if (waived.length) return recordRechecked(hub, ts, runDir, recheck, waived, deps);
  const reviewPath = writeReview(hub, ts, runDir, "PASS");
  const [code, out] = await deps.runPd(hub, ["verdict", runDir, "--verdict", "PASS", "--review", reviewPath]);
  if (code !== 0) return `verdict PASS 被门禁拒绝：${LF}${tail(out, 20n)}`;
  return null;
}

/** 第 232 轮（候选 #107）：复检过的候选记 ACCEPTED_WITH_EXCEPTION 时，verdict 的 --decided-by。 */
export const RECHECK_DECIDER = "hub 内核（第 232 轮：门禁热修补之后在新的基准测试上复检全过）";

/**
 * kit_hub.recheck_waivers：复检过的候选结项时要豁免哪几道门禁（第 232 轮，候选 #107）。attempt 最近一次检查没全过是 G4；DoD 引用的检查里有没过的
 * （或没跑的）再加 G3。都过了交回空，照常记 PASS。
 */
export function recheckWaivers(runDir: string): string[] {
  if (checksPassed(runDir)) return [];
  const results = new Map<string, PyValue>();
  for (const item of pyIter(latestChecks(runDir))) if (item instanceof Map) results.set(pyStrValue(pyGet(item, "id")), item);
  const contract = attemptContract(runDir);
  const dod = pyIter(or(contract === null ? null : pyGet(contract, "definition_of_done"), []));
  const refs = dod.filter((item) => item instanceof Map).flatMap((item) => pyIter(or(pyGet(item, "evidence"), []))).filter((ref) => ref !== "scope" && ref !== "review");
  return refs.some((ref) => !pyTruthy(pyGet(results.get(pyStrValue(ref)) ?? new Map(), "passed"))) ? ["G3", "G4"] : ["G4"];
}

/**
 * kit_hub.record_rechecked（第 232 轮，候选 #107）：复检过、没重派的候选结项记 ACCEPTED_WITH_EXCEPTION，只豁免 waived 这几道，理由写复检的记录；重试结项
 * 时已经记过就不再记。落地的内容照样验过：integrate 在末端上跑合同的检查（或由落地预演在同一棵树上跑过、豁免给它）。交回问题（成功时为 None）。
 */
async function recordRechecked(hub: Hub, ts: PyDict, runDir: string, recheck: PyValue, waived: readonly string[], deps: LandDeps): Promise<string | null> {
  if (getState(runDir) === "ACCEPTED_WITH_EXCEPTION") return null;
  const reason = `门禁热修补之后，内核在新的基准测试 ${codePoints(pyStrValue(pyGet(recheck, "oracle"))).slice(0, 12).join("")} 上复检了这个候选：`
    + `合同的 required 检查（${pyJoin("、", or(pyGet(recheck, "checks"), []))}）全部通过，全文在 ${pyStrValue(pyGet(recheck, "log"))}；`
    + "这个 attempt 自己最近一次检查是热修补之前在旧基准测试上跑的";
  const reviewPath = writeReview(hub, ts, runDir, "ACCEPTED_WITH_EXCEPTION");
  const args = ["verdict", runDir, "--verdict", "ACCEPTED_WITH_EXCEPTION", "--review", reviewPath];
  for (const gate of waived) args.push("--waive", `${gate}=${reason}`);
  const [code, said] = await deps.runPd(hub, [...args, "--decided-by", RECHECK_DECIDER]);
  if (code !== 0) return `verdict ACCEPTED_WITH_EXCEPTION 被门禁拒绝：${LF}${tail(said, 20n)}`;
  return null;
}

/** 结项后清掉主任务的阶段 worktree（第 12 轮：T001–T003 结项后留下 10 个）。证据此前已经存进信箱；删不掉的如实返回，不影响结项。 */
export async function removeWorkspaces(hub: Hub, ts: PyDict): Promise<string[]> {
  const problems: string[] = [];
  const workspaces = pyItem(ts, "workspaces");
  const known = registeredWorktrees(hub);
  if (!(workspaces instanceof Map)) throw new PyCrash("AttributeError", `'${pyTypeName(workspaces)}' object has no attribute 'items'`);
  for (const [kind, record] of [...workspaces].sort(([a], [b]) => cmpCodePoints(a as string, b as string))) {
    const path = pyGet(record, "path");
    if (!pyTruthy(path) || pyTruthy(pyGet(record, "removed_at"))) continue;
    if (pyExists(pathArg(path))) {
      const done = runGit(["worktree", "remove", "--force", path as string], hub.repo, "pipe");
      if (done.status !== 0) {
        const error = codePoints(pyStrip(pyDecodeUtf8Replace(done.stderr))).slice(0, 200).join("");
        if (!(known.has(pathKey(path as string)) && leftoverRemoved(hub, purePathStr(path as string)))) {
          problems.push(`${path as string}：${error}`);
          continue;
        }
        await hub.appendEvent("workspace.leftover_removed", [["task", pyItem(ts, "task")], ["kind", kind], ["path", path], ["error", error]]);
      }
    }
    (record as PyDict).set("removed_at", utcNow()); // record.get 已经过了：是 dict
    await hub.appendEvent("workspace.removed", [["task", pyItem(ts, "task")], ["kind", kind], ["path", path]]);
  }
  return problems;
}

/** git 登记着的 worktree，路径照 pathKey 写；读不出时是空的。 */
export function registeredWorktrees(hub: Hub): Set<string> {
  const done = runGit(["worktree", "list", "--porcelain"], hub.repo, "pipe");
  const lines = pySplitlines(pyDecodeUtf8Replace(done.stdout));
  return new Set(lines.filter((line) => line.startsWith("worktree ")).map((line) => pathKey(line.slice("worktree ".length))));
}

/** 比较路径用的写法：解析成真实路径（8.3 短名换成长名：git 登记的是长名），Windows 上不分大小写、分隔符统一（同 kit_hub.py 的 path_key）。 */
export function pathKey(path: string): string {
  return normcase(pyResolve(path));
}

/**
 * git worktree remove --force 删到一半放弃时的收尾（第 170 轮，候选 #34）：git 先删工作区，删不干净也照样去掉登记，目录里剩下它删不掉的
 * （Git Bash 里 `2>nul` 建出来的 nul 这类保留设备名）。只在调用之前登记着、调用之后已经不在登记里时，按长路径把剩下的整棵删掉（只读的先改回
 * 可写）；删干净了是 true。从没登记过的目录不动。Bun 列目录时看不到 nul，判据不靠列目录。
 */
export function leftoverRemoved(hub: Hub, path: string): boolean {
  if (registeredWorktrees(hub).has(pathKey(path))) return false;
  try {
    removeInputs(longPath(path));
  } catch {
    return false;
  }
  return !pyExists(path);
}

/** Windows 的长路径写法（前缀加绝对路径），只对上一级取绝对路径（同 kit_hub.py 的 long_path）；别的平台上原样。 */
export function longPath(path: string): string {
  if (process.platform !== "win32") return path;
  return `${BS}${BS}?${BS}${osPathJoin(abspath(purePathParent(path)), purePathName(path))}`;
}

/**
 * 结项后收尾同一合同族的 attempt（第 12 轮）：没有结论的记成 ABANDONED，再用 cleanup 删掉 worktree。hub 换下一个 attempt 时（内核检查
 * 没过、上游返工出了新版本合同），上一个停在 NEEDS_REVIEW，worktree 一直留着（T001、T002 的 attempt-001）。cleanup 发现会丢内容就拒绝，原样报告。
 */
export async function retireAttempts(hub: Hub, ts: PyDict, reason: string, deps: LandDeps = REAL_LAND_DEPS): Promise<string[]> {
  const problems: string[] = [];
  const runs = joinPath(purePathStr(hub.repo, ".agent", "runs"), pyItem(ts, "contract_task"));
  for (const runDir of isDir(runs) ? globPaths(runs, ["attempt-*"]).map((item) => purePathStr(item)).sort(comparePaths) : []) {
    const name = purePathName(runDir);
    const state = getState(runDir);
    // 第 47 轮：T012 的 attempt-001 预检失败、从没开跑（没有 run-started.json），一直停在 PREPARED；主任务结项之后它不会再跑，照没有结论的收尾
    const neverRan = state === "PREPARED" && !pyExists(purePathStr(runDir, "run-started.json"));
    if (ATTEMPT_IN_FLIGHT.includes(state) && !neverRan) {
      problems.push(`${name} 还处在 ${state}，没有动`);
      continue;
    }
    if (state === "NEEDS_REVIEW" || neverRan) {
      const [code, out] = await deps.runPd(hub, ["mark", runDir, "ABANDONED", "--reason", reason]);
      if (code !== 0) {
        problems.push(`${name} 没能记成 ABANDONED：${tail(out, 3n)}`);
        continue;
      }
    }
    problems.push(...(await removeOrphanDirs(hub, ts, runDir, deps))); // 第 239 轮（候选 #122②）：登记早没了、只剩目录的，cleanup 会拒删
    const worktree = pyGet(loads(readText(purePathStr(runDir, "meta.json")) || "{}"), "worktree");
    if (pyTruthy(worktree) && pyExists(pathArg(worktree))) {
      // 没开跑的没有候选记录，cleanup 怕丢改动拒绝；worktree 里确实没有改动才强制删
      const clean = neverRan && !workspaceStatus(purePathStr(worktree as string)).length;
      const [code, out] = await deps.runPd(hub, ["cleanup", runDir, ...(clean ? ["--force"] : [])]);
      if (code !== 0) problems.push(`${name} 的 worktree 没删掉：${tail(out, 3n)}`);
    }
  }
  return problems;
}

/**
 * kit_hub.orphan_attempt_dirs（第 239 轮，候选 #122②）：派遣根目录下属于这个 attempt、git 却没登记的目录。调度器给 attempt 建的目录都以“仓库名前 16 个字符-
 * 合同 task_id 前 24 个字符-a 加三位 attempt 号-”开头，task_id 与 attempt 号取这个 attempt 的 meta.json：名字对得上记录的才算。meta 读不出这两项、
 * 派遣根目录读不出（配置坏了）时一个也不算。
 */
export async function orphanAttemptDirs(hub: Hub, runDir: string, deps: LandDeps = REAL_LAND_DEPS): Promise<string[]> {
  const meta = loads(readText(purePathStr(runDir, "meta.json")) || "{}");
  const taskId = pyGet(meta, "task_id");
  const number = pyGet(meta, "attempt_no");
  if (typeof taskId !== "string" || typeof number !== "bigint") return [];
  let root: string;
  try {
    root = purePathStr(await deps.worktreeRoot(hub.repo));
  } catch (error) {
    if (error instanceof DispatchError) return [];
    throw error;
  }
  if (!isDir(root)) return [];
  const prefix =`${codePoints(purePathName(hub.repo)).slice(0, 16).join("")}-${codePoints(taskId).slice(0, 24).join("")}-a${String(number).padStart(3, "0")}-`;
  const registered = registeredWorktrees(hub);
  return readdirSync(root).filter((name) => name.startsWith(prefix)).map((name) => purePathStr(root, name)).sort(comparePaths)
    .filter((path) => !registered.has(pathKey(path)));
}

/**
 * kit_hub.remove_orphan_dirs（第 239 轮，候选 #122②）：删掉 orphanAttemptDirs 找到的目录，不跟联接（removeTreeUnlinked），删了记 attempt.orphan_removed；
 * 删不干净的如实交回（task cleanup 报“没做完”）。
 */
async function removeOrphanDirs(hub: Hub, ts: PyDict, runDir: string, deps: LandDeps): Promise<string[]> {
  const problems: string[] = [];
  for (const path of await orphanAttemptDirs(hub, runDir, deps)) {
    try {
      removeTreeUnlinked(path);
    } catch (error) {
      if (typeof (error as NodeJS.ErrnoException | null)?.code !== "string") throw error; // Python 的 except OSError
      problems.push(`${purePathName(runDir)} 的目录 ${path} 没登记、没删干净`);
      continue;
    }
    await hub.appendEvent("attempt.orphan_removed", [["task", pyItem(ts, "task")], ["attempt", purePathName(runDir)], ["path", path]]);
  }
  return problems;
}

/**
 * kit_hub.remove_tree_unlinked（第 239 轮，候选 #122②）：删一整棵目录，不跟链接。Node 与 Bun 的 lstat 把目录联接也当符号链接，unlinkSync 删它本身、
 * 不进去（12-03 在两边量过）；只读的文件先改回可写；按长路径删（nul 这类保留设备名也删得掉）。
 */
export function removeTreeUnlinked(path: string): void {
  removeUnlinked(longPath(path));
}

function removeUnlinked(path: string): void {
  const info = lstatSync(path);
  if (info.isSymbolicLink()) {
    unlinkSync(path);
    return;
  }
  if (!info.isDirectory()) {
    chmodSync(path, 0o666);
    unlinkSync(path);
    return;
  }
  for (const name of readdirSync(path)) removeUnlinked(join(path, name));
  try {
    rmdirSync(path);
  } catch (error) {
    // Bun 列目录时看不到 nul 这类保留设备名（leftoverRemoved 的注释）：链接都已删掉，剩下的只会是这类文件，连目录一起删
    if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error;
    rmSync(path, { recursive: true, force: true });
  }
}

/** 主任务结项之后的收尾：阶段 worktree 与 attempt 的 worktree，没有结论的 attempt 记成 ABANDONED。 */
export async function tidyFinished(hub: Hub, ts: PyDict, reason: string, deps: LandDeps = REAL_LAND_DEPS): Promise<string[]> {
  return [...(await removeWorkspaces(hub, ts)), ...(await retireAttempts(hub, ts, reason, deps))];
}
