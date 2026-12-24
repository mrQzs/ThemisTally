// 后台回归与落地预演（迁移第 ⑤h2 片）：kit_hub.py 的 LAND_WAIT_SECONDS、sweep_window、SWEEP_SECONDS、SWEEP_WAIT_SECONDS、SWEEP_GATES_COVERED、
// sweep_extra_seconds、gate_baselines、sweep_gates、keep_sweep_output、regression_sweep、rehearse_landing、rehearsal_letter、owner_sweep_path、
// read_owner_sweep、mark_owner_moved、owner_sweep、TS_INSTALL_TIMEOUT、ts_install_if_stale、owner_sweep_run。结项与落地在 land.ts（⑤h1）。
// deps 只给契约用：用例当时换掉的 sweep_gates、rehearse_landing、调度器的 find_bun 与 read_kernel_impl、ts_install_if_stale 的 runner，以及
// 几个时限照记录注入；生产调用方不传。门禁基准在临时 worktree 里真跑：Python 是 subprocess.run 加 timeout（超时只杀 pytest 本身），这里照
// accept.ts 的先例经 runSupervised，超时整棵树一起结束（计划第 10 节）。
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { utcNow } from "@themis/base/clock";
import { readText, removeTempDir, writeTextAtomic } from "@themis/base/fsutil";
import { findBunOnPath, withFileLock } from "@themis/base/native";
import { pyCaught } from "@themis/base/pyexc";
import { PyCrash, pyGet, pyItem, pyIter, pyPercentD, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyDecodeUtf8Replace } from "@themis/base/pyio";
import { type PyDict, type PyValue, dumps, loads } from "@themis/base/pyjson";
import { pathMkdir } from "@themis/base/pyos";
import { purePathName, purePathParent, purePathStr } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pySplitlines, pyStrip } from "@themis/base/pyre";
import { pyEq } from "@themis/base/pyvalue";
import { type SuperviseOptions, type SuperviseResult, runSupervised } from "@themis/base/supervise";
import { pathArg } from "@themis/dispatcher/evidence";
import { globPaths } from "@themis/dispatcher/instruction";
import { TS_STAMP } from "@themis/dispatcher/kernel-impl";
import { depsDigest } from "../../../tools/stamp-install.mjs";
import { COORDINATOR, KERNEL, OWNER } from "./constants.ts";
import { tail } from "./contract.ts";
import { RETRY_MAX_CHECKS, emptyCommit, pySliceHead } from "./exec.ts";
import { HubError } from "./errors.ts";
import { attemptBase } from "./gatepost.ts";
import { regressionCheckIds, withHeavyLane } from "./heavy.ts";
import { git, hubImpl } from "./kernel.ts";
import { NET_MERGE_NOTE, OWN_GATES_NOTE, coveredChecks, landedMeanwhile, landingBaseProblem, landingCandidate, landingChain, netMergeTree, onBranch, ownGatesOnly } from "./land.ts";
import { DirLock, type Hub, type HubState } from "./mailbox.ts";
import { REGRESSION_SECONDS_PER_GATE } from "./prompt.ts";
import { kernelEnv, kernelPytest, kernelPytestEnv } from "./runpd.ts";
import { type ExecDeps, REAL_EXEC_DEPS, attemptContract, checkLabel, checksLog, execMarks, runGit, runMerged, scratchWorktree } from "./runexec.ts";
import { gateFile, gatePostModeOf } from "./taskstate.ts";

const LF = String.fromCharCode(10);
const NUL = String.fromCharCode(0);

/** 落地等别的主任务执行端跑完的上限；后台回归挂标记、ts/ 重装也过这把锁。 */
export const LAND_WAIT_SECONDS = 3600.0;
/** 合入后门禁回归的时限：每份门禁各跑一遍 npm ci、build 与探针。 */
export const SWEEP_SECONDS = 2400;
/** 后台回归排队等前一份跑完的上限（第 68 轮）：一份最长 SWEEP_SECONDS，再留出它附带的落地预演。 */
export const SWEEP_WAIT_SECONDS = 2 * SWEEP_SECONDS;
/**
 * 第 179 轮：SWEEP_SECONDS 按每份门禁基准 REGRESSION_SECONDS_PER_GATE 秒算够跑的份数；再多的每份加这么多秒，排队的上限加两倍。
 */
export const SWEEP_GATES_COVERED = 40;
/** 主工作区 ts/ 重装依赖的时限（第 64 轮）。 */
export const TS_INSTALL_TIMEOUT = 900;

/** 跑全部门禁基准的结果：（退出码, 输出, 跑了哪几份）。 */
export type SweepResult = [number, string, string[]];

/** 用例当时换掉、契约照记录注入的内层调用与时限；缺省是真的。 */
export interface SweepDeps extends ExecDeps {
  readonly sweepGates: (path: string, seconds: number) => SweepResult | Promise<SweepResult>;
  /** 第 208 轮：kit_hub.rerun_failed_gates，预演红了单跑红的那几条（交回退出码与输出）。 */
  readonly rerunGates: (path: string, ids: readonly string[], seconds: number) => [number, string] | Promise<[number, string]>;
  readonly rehearseLanding: (hub: Hub, ts: PyDict) => [boolean, string] | null | Promise<[boolean, string] | null>;
  /** pd.find_bun(kernel_env())。 */
  readonly findBun: (env: Map<string, string>) => string | null;
  /** pd.read_kernel_impl()（内核目录下的选择文件）。 */
  readonly readKernelImpl: () => PyDict;
  /** ts_install_if_stale 的 runner：签名同 pd.run_supervised。 */
  readonly runSupervised: (cmd: readonly string[], options: SuperviseOptions) => Promise<SuperviseResult>;
  /** owner_sweep_run 先调的 ts_install_if_stale。 */
  readonly tsInstallIfStale: (hub: Hub) => Promise<[boolean, string] | null>;
  /** LAND_WAIT_SECONDS：后台回归挂标记、ts/ 重装过落地锁等多久（与执行端的 landWaitSeconds 不是一回事）。 */
  readonly landLockWaitSeconds: number;
  readonly sweepSeconds: number;
  readonly sweepWaitSeconds: number;
}

export const REAL_SWEEP_DEPS: SweepDeps = {
  ...REAL_EXEC_DEPS,
  sweepGates: (path, seconds) => sweepGates(path, seconds),
  rerunGates: (path, ids, seconds) => rerunFailedGates(path, ids, seconds),
  rehearseLanding: (hub, ts) => rehearseLanding(hub, ts),
  findBun: (env) => findBunOnPath(Object.fromEntries(env)),
  readKernelImpl: () => new Map([["readonly", "ts"], ["config", "ts"], ["dispatcher", "ts"], ["hub", "ts"]]),
  runSupervised,
  tsInstallIfStale: (hub) => tsInstallIfStale(hub),
  landLockWaitSeconds: LAND_WAIT_SECONDS,
  sweepSeconds: SWEEP_SECONDS,
  sweepWaitSeconds: SWEEP_WAIT_SECONDS,
};

/**
 * 门禁基准超过 SWEEP_GATES_COVERED 份时，跑全部门禁基准要在 SWEEP_SECONDS 之外多给的秒数（第 179 轮）：门禁基准逐片加一份、每份跑整套前端测试，11-16
 * 站主回归 45 份 1913 秒（机器空闲），照旧写死 2400 秒约到 55 份就会掐断落地预演、挡住结项。多给的只看份数，不跟着 SWEEP_SECONDS 走：契约场景把时限
 * 设短时照旧按设的掐断。
 */
export function sweepExtraSeconds(gates: number): number {
  return REGRESSION_SECONDS_PER_GATE * Math.max(0, gates - SWEEP_GATES_COVERED);
}

/** x or y。 */
const or = (value: PyValue, fallback: PyValue): PyValue => (pyTruthy(value) ? value : fallback);
/** value[:12]。 */
const short = (value: PyValue): string => pyStrValue(pySliceHead(value, 12));
/** text[:limit]（按码点）。 */
const head = (text: string, limit: number): string => codePoints(text).slice(0, limit).join("");

function isKind(path: string, kind: "file" | "dir"): boolean {
  try {
    const info = statSync(path);
    return kind === "file" ? info.isFile() : info.isDirectory();
  } catch {
    return false;
  }
}

/**
 * 跑全部门禁基准的后台活（站主提交之后的回归、合入后回归，连同它们附带的落地预演）也挂一份标记（第 62 轮）：落地等它跑完，它也先过
 * 落地锁、等正在落地的落完再开始。站主的 exclusive 不等这类标记（landing_blockers 的 sweeps=False）。第 68 轮：后台回归之间也排队，整段
 * 持有 .sweep 锁（持有者进程不在了就接管），再照旧短暂过落地锁挂标记。等锁超时的 HubError 原样往外抛（不像 exec_window 换成 LandBusy）。
 */
export async function withSweepWindow<T>(hub: Hub, name: string, label: string, fn: () => Promise<T>, deps: SweepDeps = REAL_SWEEP_DEPS): Promise<T> {
  const marks = execMarks(hub);
  pathMkdir(marks, true, true);
  const path = purePathStr(marks, `${name}.json`);
  // 第 232 轮：排队的上限另加 rehearsalSeconds（前一份附带的落地预演在门禁基准之后还要跑合同的其余检查）；下一行照旧（几份变异清单锚在它上面）
  deps = { ...deps, sweepWaitSeconds: deps.sweepWaitSeconds + rehearsalSeconds(hub) };
  const sweep = new DirLock(purePathStr(hub.root, ".sweep"), deps.sweepWaitSeconds + 2 * sweepExtraSeconds(gateBaselines(hub.repo).length)).acquire();
  try {
    const land = new DirLock(purePathStr(hub.root, ".land"), deps.landLockWaitSeconds).acquire();
    try {
      const mark = new Map<string, PyValue>([["pid", BigInt(process.pid)], ["task", name], ["label", label], ["sweep", true], ["at", utcNow()]]);
      writeTextAtomic(path, `${dumps(mark)}${LF}`);
    } finally {
      land.release();
    }
    try {
      return await fn();
    } finally {
      try {
        unlinkSync(path);
      } catch (error) {
        if (!pyCaught(error, ["OSError"])) throw error;
      }
    }
  } finally {
    sweep.release();
  }
}

/** 仓库里的门禁基准测试（tests/test_gate_*_baseline.py），相对路径用正斜杠、按码点排序。 */
export function gateBaselines(root: string): string[] {
  return globPaths(purePathStr(root, "tests"), ["test_gate_*_baseline.py"]).map((path) => `tests/${purePathName(path)}`).sort(cmpCodePoints);
}

/** 在 path 里跑全部门禁基准（白盒不算）；返回（退出码, 输出, 跑了哪几份）。时限照份数放宽（第 179 轮）。 */
export async function sweepGates(path: string, seconds = SWEEP_SECONDS): Promise<SweepResult> {
  const tests = gateBaselines(path);
  if (!tests.length) return [0, "没有门禁基准可跑", tests];
  const limit = seconds + sweepExtraSeconds(tests.length);
  const dir = mkdtempSync(join(tmpdir(), "themis-sweep-"));
  try {
    const out = join(dir, "output");
    const pytestRoot = join(dir, "pytest-root");
    mkdirSync(pytestRoot, { recursive: true });
    const result = await runSupervised([...kernelPytest(), "-q", "-rfE", ...tests], {
      cwd: path, env: [...kernelPytestEnv(pytestRoot, path)], stdout: { path: out, how: "create-new" }, stderr: "stdout", timeout: limit, grace: 0, handleSignals: false,
    });
    if (result.timed_out) return [-1, `超过 ${pyPercentD(limit)} 秒没有跑完`, tests];
    if (result.spawn_error !== null) throw new PyCrash("OSError", result.spawn_error);
    return [result.exit_code as number, pyDecodeUtf8Replace(readFileSync(out)), tests];
  } finally {
    await removeTempDir(dir);
  }
}

/** 第 208 轮（候选 #87②）：落地预演红了，红的用例不超过这么多条就在同一棵树上单跑一遍。 */
export const REHEARSAL_RERUN_LIMIT = 40;

/** kit_hub.failed_gate_ids：门禁输出（-rfE 的简报）里 FAILED、ERROR 那几行的用例编号，按出现次序去重；只认像编号的（带 :: 或以 .py 结尾）。 */
export function failedGateIds(out: string): string[] {
  const ids: string[] = [];
  for (const line of pySplitlines(out)) {
    const words = pyStrip(line).split(" ");
    const id = words[1];
    if (id !== undefined && (words[0] === "FAILED" || words[0] === "ERROR") && (id.includes("::") || id.endsWith(".py")) && !ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids;
}

/** kit_hub.rerun_failed_gates：在 path 里只跑这几条门禁用例；交回（退出码, 输出）。超时同 sweepGates，整棵树一起结束。 */
export async function rerunFailedGates(path: string, ids: readonly string[], seconds = SWEEP_SECONDS): Promise<[number, string]> {
  const dir = mkdtempSync(join(tmpdir(), "themis-rerun-"));
  try {
    const out = join(dir, "output");
    const pytestRoot = join(dir, "pytest-root");
    mkdirSync(pytestRoot, { recursive: true });
    const result = await runSupervised([...kernelPytest(), "-q", "-rfE", ...ids], {
      cwd: path, env: [...kernelPytestEnv(pytestRoot, path)], stdout: { path: out, how: "create-new" }, stderr: "stdout", timeout: seconds, grace: 0, handleSignals: false,
    });
    if (result.timed_out) return [-1, `超过 ${pyPercentD(seconds)} 秒没有跑完`];
    if (result.spawn_error !== null) throw new PyCrash("OSError", result.spawn_error);
    return [result.exit_code as number, pyDecodeUtf8Replace(readFileSync(out))];
  } finally {
    await removeTempDir(dir);
  }
}

/**
 * 门禁基准的全文每次覆盖写一份（第 133 轮）。记录与信只留最后 15 行：站主扫描在临时 worktree 里红过两次，git 自己的报错都在被截掉的
 * 那段里。上级目录由 writeTextAtomic 建。
 */
export function keepSweepOutput(path: string, out: string): void {
  writeTextAtomic(path, out);
}

/** 第 235 轮（候选 #117①）：站主回归、合入后回归红的用例（pytest 节点）不超过这么多条，就在同一棵树上逐条单跑一遍（照第 208 轮的预演）。 */
export const SWEEP_RERUN_LIMIT = 3;
/** 第 235 轮（候选 #117②）：快速失败（STATUS_STACK_BUFFER_OVERRUN）的退出码在 pytest 输出里的写法：首次的输出里看得到就在账本里单独标出。 */
export const FAST_FAIL_MARKS: readonly string[] = ["3221226505", "0xC0000409", "0xc0000409"];

/** kit_hub.rerun_nodes：全部门禁基准红了（pytest 自己的退出码大于 0）、红的节点不超过 SWEEP_RERUN_LIMIT 条时交回这几条，否则空。 */
export function rerunNodes(code: number, out: string): string[] {
  const ids = code > 0 ? failedGateIds(out) : [];
  return ids.length <= SWEEP_RERUN_LIMIT ? ids : [];
}

/** sweepRerun 的结果：单跑的节点、逐条的退出码、全过没有、附在全文后面的单跑输出。 */
export interface SweepRerun {
  readonly ids: string[];
  readonly exits: number[];
  readonly ok: boolean;
  readonly log: string;
}

/**
 * kit_hub.sweep_rerun（第 235 轮，候选 #117①）：站主回归、合入后回归红的不多时，在同一棵树上、同一个车道时段里逐条单跑一遍（一次一条）；
 * 账本记 sweep.rerun（节点名、首次的退出码、首次的输出里有没有快速失败的退出码、逐条的退出码）。没单跑是 null。
 */
export async function sweepRerun(hub: Hub, path: string, label: string, task: PyValue, tip: string, code: number, out: string,
  deps: SweepDeps): Promise<SweepRerun | null> {
  const ids = rerunNodes(code, out);
  if (!ids.length) return null;
  const runs: [number, string][] = [];
  for (const node of ids) runs.push(await deps.rerunGates(path, [node], deps.sweepSeconds));
  const exits = runs.map(([exit]) => exit);
  const ok = exits.every((exit) => exit === 0);
  await hub.appendEvent("sweep.rerun", [["label", label], ["task", task], ["head", tip], ["failed", ids], ["first_exit", BigInt(code)],
    ["fast_fail", FAST_FAIL_MARKS.some((mark) => out.includes(mark))], ["exits", exits.map((exit) => BigInt(exit))], ["ok", ok]]);
  const log = runs.map(([exit, text], at) => `${LF}=== 单跑 ${ids[at] as string}（退出码 ${pyPercentD(exit)}）===${LF}${text}`).join("");
  return { ids, exits, ok, log };
}

/** kit_hub.rerun_note：单跑过的，摘要后面接的一句。 */
export function rerunNote(rerun: SweepRerun): string {
  if (rerun.ok) return `；红的 ${rerun.ids.length} 条（${rerun.ids.join("、")}）在同一棵树上逐条单跑全部通过：一过性的，多半是环境问题，没写阻塞信`;
  const still = rerun.ids.filter((_, at) => rerun.exits[at] !== 0);
  return `；红的 ${rerun.ids.length} 条逐条单跑，还红 ${still.length} 条：${still.join("、")}`;
}

/**
 * 在合入后的末端上跑全部门禁基准（第 20 轮）。并行的两个主任务各自只验过自己合同的检查，合在一起可能互相打破。在临时 worktree 里跑，
 * 不碰主工作区。第 235 轮（候选 #117①）：红的不多就在同一棵树上逐条单跑（sweepRerun），全过算一过性的，交回通过。
 */
export async function regressionSweep(hub: Hub, ts: PyDict, deps: SweepDeps = REAL_SWEEP_DEPS): Promise<[boolean, string]> {
  if (gatePostModeOf(ts) === "contract_checks") return [true, "contract_checks 模式：跳过旧 Python 门禁回归"];
  if (!gateBaselines(hub.repo).length) return [true, "合入后没有门禁基准可跑"];
  const tip = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  const [code, out, tests, rerun] = await scratchWorktree(hub, "sweep", tip,
    (path) => withHeavyLane(hub, "合入后回归", pyItem(ts, "task"), async () => {
      const [gateCode, gateOut, gateTests] = await deps.sweepGates(path, deps.sweepSeconds);
      return [gateCode, gateOut, gateTests, await sweepRerun(hub, path, "合入后回归", pyItem(ts, "task"), tip, gateCode, gateOut, deps)] as const;
    }, deps), deps);
  keepSweepOutput(purePathStr(hub.taskDir(pyStrValue(pyItem(ts, "task"))), "regression-sweep.log"), `${out}${rerun !== null ? rerun.log : ""}`);
  ts.set("regression", new Map<string, PyValue>([["head", tip], ["exit", BigInt(code)], ["tests", [...tests]], ["tail", tail(out, 15n)], ["at", utcNow()]]));
  await hub.appendEvent("regression.swept", [["task", pyItem(ts, "task")], ["head", tip], ["exit", BigInt(code)]]);
  if (rerun !== null && rerun.ok) (ts.get("regression") as PyDict).set("flaky", [...rerun.ids]);
  const ok = code === 0 || (rerun !== null && rerun.ok);
  const summary = `合入后的门禁回归（${tests.length} 份，末端 ${short(tip)}）：${pyStrip(tail(out, 1n)) || "没有输出"}${rerun !== null ? rerunNote(rerun) : ""}`;
  return [ok, ok ? summary : `${summary}${LF}${tail(out, 15n)}`];
}

/** 第 232 轮（候选 #109）：落地预演的合同检查没过时，信里每条附日志的最后几行（同预演门禁红了的 tail(out, 15)），最多附 RETRY_MAX_CHECKS 条。 */
export const REHEARSAL_LOG_LINES = 15;
/** 内核的目录（kit_hub 的 KERNEL_LOG_PATHS：scripts/ 加 TS_KERNEL_PACKAGES 五个包）：信里列本任务基线之后末端上动过这些目录的提交。 */
export const KERNEL_LOG_PATHS = ["scripts/", "ts/packages/base/", "ts/packages/config/", "ts/packages/dispatcher/", "ts/packages/hub/", "ts/packages/cli/"];

/**
 * kit_hub.rehearsal_checks（第 232 轮，候选 #109）：integrate 在落地预演那棵树上还会跑的 required 检查，即 attempt 合同的 required 检查减去第 172 轮
 * 算出的已覆盖检查（coveredChecks，按预演跑过的门禁基准 ran）。合同读不出来是空的。
 */
export function rehearsalChecks(hub: Hub, ts: PyDict, contract: PyDict | null, ran: readonly string[]): PyDict[] {
  if (contract === null) return [];
  const checks = (contract.get("checks") as PyValue[]).filter((item): item is PyDict => item instanceof Map);
  const covered = coveredChecks(checks, regressionCheckIds(hub, ts), new Set(ran));
  return checks.filter((item) => pyTruthy(pyGet(item, "required", true)) && !covered.includes(pyStrValue(pyGet(item, "id"))));
}

/** kit_hub.kernel_commits（第 232 轮）：base 之后、tip 上动过内核（KERNEL_LOG_PATHS）的提交，新的在前，最多 11 行；git 失败交回空。 */
export function kernelCommits(hub: Hub, base: string, tip: string): string[] {
  return pySplitlines(pyStrip(git(["log", "--no-merges", "--format=%h %s", "-n", "11", `${base}..${tip}`, "--", ...KERNEL_LOG_PATHS], hub.repo, false)));
}

/**
 * kit_hub.rehearsal_check_problem（第 232 轮，候选 #109）：落地预演的合同检查没过时写给站主的正文：没过的几条与原因，本任务基线之后末端上动过
 * 内核的提交，再是没过的那几条日志的最后几行。
 */
export function rehearsalCheckProblem(hub: Hub, ts: PyDict, tip: string, summary: string, results: readonly PyDict[]): string {
  const failed = results.filter((item) => !pyTruthy(pyItem(item, "passed")));
  const base = pyItem(ts, "base_head");
  const commits = kernelCommits(hub, pyStrValue(base), tip);
  const where = `本任务基线 ${short(base)} 之后，末端上动过内核（${KERNEL_LOG_PATHS.join(" ")}）的提交`;
  const lines = [summary, `没过的：${failed.map((item) => `${checkLabel(item)}（${pyStrValue(or(pyItem(item, "reason"), pyItem(item, "status")))}）`).join("、")}`,
    commits.length ? `${where}：${LF}${commits.slice(0, 10).map((line) => `  ${line}`).join(LF)}${commits.length > 10 ? `${LF}  …` : ""}` : `${where}：没有`,
    `全文在 .agent/mailbox/tasks/${pyStrValue(pyItem(ts, "task"))}/rehearsal.log`];
  for (const item of failed.slice(0, RETRY_MAX_CHECKS)) {
    lines.push(`--- ${checkLabel(item)} 的日志（最后 ${REHEARSAL_LOG_LINES} 行）---`, tail(pyStrValue(pyItem(item, "log")), BigInt(REHEARSAL_LOG_LINES)));
  }
  if (failed.length > RETRY_MAX_CHECKS) lines.push(`另有 ${failed.length - RETRY_MAX_CHECKS} 条没过，日志从略`);
  return lines.join(LF);
}

/**
 * kit_hub.rehearsal_seconds（第 232 轮，候选 #109）：后台回归附带的落地预演，门禁基准之后还要跑合同的其余 required 检查（连同 setup），各按自己的
 * timeout_seconds。进行中、手上有过了检查的候选的主任务都可能被预演一次，交回它们这几条时限的和（已覆盖的检查照当前仓库里的门禁基准算）。
 * withSweepWindow 排队等 .sweep 的上限加上它。
 */
export function rehearsalSeconds(hub: Hub): number {
  let total = 0n;
  const ran = gateBaselines(hub.repo);
  for (const ts of hub.loadState().tasks().values()) {
    const exec = or(pyGet(ts, "exec"), new Map());
    const runDir = pyGet(exec, "run_dir");
    if (pyGet(ts, "status") !== "active" || !pyTruthy(pyGet(exec, "check_ok")) || !pyTruthy(runDir)) continue;
    const contract = attemptContract(pathArg(runDir));
    const checks = rehearsalChecks(hub, ts as PyDict, contract, ran);
    const items = [...(checks.length ? (contract?.get("setup") as PyValue[]) : []), ...checks].filter((item) => item instanceof Map);
    for (const item of items) {
      const seconds = pyGet(item, "timeout_seconds");
      if (typeof seconds === "bigint") total += seconds;
    }
  }
  return Number(total);
}

const ATTEMPT_NAME_RE = /^attempt-([0-9]+)$/;

function attemptNameNumber(name: string): bigint | null {
  const match = ATTEMPT_NAME_RE.exec(name);
  return match ? BigInt(match[1] as string) : null;
}

const execStageStatus = (ts: PyDict): PyValue => pyGet(or(pyGet(or(pyGet(ts, "stages"), new Map()), "5-exec"), new Map()), "status");

/**
 * kit_hub.attempt_superseded（第 240 轮，候选 #125）：这个 attempt 已被取代就交回原因：执行端已经派出去在跑新的 attempt（5-exec 是 assigned，exec_running）、
 * 同一合同族下有号更大的 attempt 目录（newer_attempt），或返工链里已有从它返工的一环（reworked）。12-03 T094 合入后给 T093 补排的落地预演，预演的是
 * attempt-002，那时 attempt-003 已经在跑执行检查，白占车道 22 分钟。
 */
export function attemptSuperseded(hub: Hub, ts: PyDict, runDir: string): string | null {
  if (execStageStatus(ts) === "assigned") return "exec_running";
  const mine = attemptNameNumber(purePathName(runDir));
  const runs = purePathStr(hub.repo, ".agent", "runs", pyStrValue(pyItem(ts, "contract_task")));
  if (mine !== null && isKind(runs, "dir") && readdirSync(runs).some((name) => (attemptNameNumber(name) ?? 0n) > mine && isKind(purePathStr(runs, name), "dir"))) {
    return "newer_attempt";
  }
  if (pyIter(or(pyGet(ts, "rework_chain"), [])).some((link) => link instanceof Map && pyEq(link.get("from") ?? null, purePathName(runDir)))) return "reworked";
  return null;
}

/**
 * kit_hub.rehearsal_superseded（第 240 轮，候选 #125）：后台的落地预演只给最新、过了检查的 attempt 排车道（见 attemptSuperseded）。交回原因，不用排就是 null。
 */
export function rehearsalSuperseded(hub: Hub, ts: PyDict): string | null {
  const exec = pyItem(ts, "exec");
  const runDir = pyGet(exec, "run_dir");
  if (!pyTruthy(runDir) || !pyTruthy(pyGet(exec, "check_ok"))) return null; // rehearseLanding 自己就不预演
  return attemptSuperseded(hub, ts, pathArg(runDir));
}

/**
 * kit_hub.rehearsal_dropped（第 240 轮，候选 #125）：落地预演排到车道时再读一遍盘上的状态。排队期间同一任务的另一份预演已经在这个末端上预演过这个候选
 * （covered），这一份就不跑：车道里同任务、同标签的重复项合成一份。给已交付的候选排的（后台的预演，5-exec 是 delivered）另按盘上的状态再看一遍它有没有
 * 在排队期间被取代；执行端交付时那一份（5-exec 还是 assigned）预演的就是刚跑完的 attempt。
 */
export function rehearsalDropped(hub: Hub, ts: PyDict, tip: string, runDir: string): string | null {
  const disk = or(pyGet(hub.loadState().tasks(), pyItem(ts, "task") as string), new Map()) as PyDict;
  const seen = or(pyGet(disk, "rehearsal"), new Map());
  if (pyEq(pyGet(seen, "head"), tip) && pyEq(pyGet(seen, "run_dir"), runDir)) return "covered";
  if (execStageStatus(ts) !== "delivered" || !pyTruthy(disk)) return null;
  return attemptSuperseded(hub, disk, runDir);
}

/**
 * 落地预演（第 30 轮）：在临时 worktree 里照结项的做法拼出“当前末端 + 基准测试 + 返工链 + 候选”，跑全部门禁基准。分支在任务期间没动、
 * 或者这个候选在这个末端上预演过，就不预演（交回 None）；否则交回（通过与否, 摘要），结果记在 ts["rehearsal"]。
 * 第 171 轮：门禁过了就连同跑的这棵树（tree）一起记下：结项落地的树与它相同，就不再跑合入后回归。
 * 第 232 轮（候选 #109）：门禁基准过了（红的单跑也都过了），同一个车道时段里接着在这棵树上跑 integrate 在这里还会跑的合同检查（rehearsalChecks，
 * 先跑合同的 setup，各条照自己的时限）。没过照“落地预演没过”写信给站主；全过记下跑了哪几条，结项时一并豁免给 integrate（rehearsedWaiver）。
 */
export async function rehearseLanding(hub: Hub, ts: PyDict, deps: SweepDeps = REAL_SWEEP_DEPS): Promise<[boolean, string] | null> {
  const given = pyGet(pyItem(ts, "exec"), "run_dir");
  if (!pyTruthy(given) || !pyTruthy(pyGet(pyItem(ts, "exec"), "check_ok")) || !isKind(pathArg(given), "dir")) return null;
  const runDir = pathArg(given);
  const tip = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  // 末端就是候选 check --fresh 时的那个：没有新东西要合。照 Python 的元组先把两项都算出来（attempt_base 总会被调到）
  const [baseHead, attempted] = [pyItem(ts, "base_head"), attemptBase(ts, runDir)];
  if (pyEq(tip, baseHead) || pyEq(tip, attempted)) return null;
  const seen = or(pyGet(ts, "rehearsal"), new Map());
  if (pyEq(pyGet(seen, "head"), tip) && pyEq(pyGet(seen, "run_dir"), runDir)) return null;
  // 第 233 轮（候选 #114）：拼树之前先核对候选的基线对不对得上要拼的链，对不上不拼树、不跑门禁，记没过
  const mismatch = landingBaseProblem(hub, ts, runDir);
  if (mismatch !== null) {
    ts.set("rehearsal", new Map<string, PyValue>([["head", tip], ["run_dir", runDir], ["ok", false], ["at", utcNow()]]));
    await hub.appendEvent("landing.rehearsed", [["task", pyItem(ts, "task")], ["head", tip], ["run_dir", runDir], ["ok", false]]);
    return [false, mismatch];
  }
  const commits = [pyGet(pyItem(ts, "oracle"), "sha"), ...landingChain(hub, ts, runDir).map((link) => pyItem(link, "commit"))].filter(pyTruthy);
  let own = false; // 第 233 轮（候选 #114）：红的只有本片自己的门禁
  let problem: string | null = null;
  let summary = "";
  let tree = "";
  let ranTests: string[] = [];
  let flaky = false;
  let rerunCount = 0;
  let ranChecks: string[] = []; // 第 232 轮：门禁基准之后接着跑过的合同检查
  let dropped: string | null = null;
  // 第 240 轮（候选 #123）：逐个挑不上的返工提交、是否按净改动拼了树
  const oracle = pyGet(pyItem(ts, "oracle"), "sha");
  let failed: PyValue = null;
  let netted = false;
  await scratchWorktree(hub, "rehearse", tip, async (path) => {
    for (const sha of commits) {
      if (onBranch(hub, sha, path) || emptyCommit(hub, sha as string)) continue;
      const [code, out] = runMerged(["git", "cherry-pick", "-x", sha as string], path);
      if (code !== 0) {
        problem = `提交 ${short(sha)} 挑不到末端 ${short(tip)} 上：${LF}${tail(pyDecodeUtf8Replace(out), 8n)}`;
        failed = pyEq(sha, oracle) ? null : sha;
        break;
      }
    }
    // 第 44 轮：接着返工提交改、一行没动的 attempt，补丁是空的；git apply 空补丁报“No valid patches in input”。活都在返工链里，上面已经挑过了
    const patch = purePathStr(runDir, "candidate.patch");
    if (problem === null && pyStrip(readText(patch))) {
      const [code, out] = runMerged(["git", "apply", "--3way", "--whitespace=nowarn", patch], path);
      if (code !== 0) problem = `候选补丁（${purePathName(runDir)}）打不到末端 ${short(tip)} 上：${LF}${tail(pyDecodeUtf8Replace(out), 8n)}`;
    }
    // 第 240 轮（候选 #123）：返工链挑不上、在挑到一半的末端上（同结项的 landNetChange）净改动合得上：用合并出的树，候选补丁已在其中
    const net = failed !== null ? netMergeTree(ts, pyStrip(git(["rev-parse", "HEAD"], path)), path) : null;
    if (net !== null) {
      runGit(["cherry-pick", "--abort"], path, "ignore");
      git(["read-tree", "--reset", "-u", net], path);
      [problem, netted] = [null, true];
      await hub.appendEvent("landing.net_merged", [["task", pyItem(ts, "task")], ["where", "rehearsal"], ["link", failed], ["tree", net]]);
    }
    if (problem === null) {
      // 拼好就取（git apply --3way 把候选也写进了索引）：门禁在这个 worktree 里跑，跑完的索引不一定还是这棵树
      tree = pyStrip(git(["write-tree"], path));
      const contract = attemptContract(runDir);
      const swept = await withHeavyLane(hub, "落地预演", pyItem(ts, "task"), async () => {
        dropped = rehearsalDropped(hub, ts, tip, runDir); // 第 240 轮（候选 #125）
        if (dropped !== null) {
          await hub.appendEvent("landing.rehearsal_skipped", [["task", pyItem(ts, "task")], ["run_dir", runDir], ["why", dropped]]);
          return null;
        }
        const skipLegacyGates = gatePostModeOf(ts) === "contract_checks";
        const [gateCode, gateOut, gateTests] = skipLegacyGates
          ? ([0, "contract_checks 模式：跳过旧 Python 门禁回归", []] as SweepResult)
          : await deps.sweepGates(path, deps.sweepSeconds);
        // 第 208 轮（候选 #87②）：T068 与 T071 的预演都红在环境上（T071 那次 13 条都是 esbuild 读 %TEMP% 撞上占用），红的不多就当场单跑
        const failed = gateCode > 0 ? failedGateIds(gateOut) : [];
        const again = failed.length > 0 && failed.length <= REHEARSAL_RERUN_LIMIT ? await deps.rerunGates(path, failed, deps.sweepSeconds) : null;
        // 第 232 轮（候选 #109）：门禁红了照旧写信，不再跑合同检查；各条照自己的时限跑，不受 sweepSeconds 管
        const picked = gateCode === 0 || (again !== null && again[0] === 0) ? rehearsalChecks(hub, ts, contract, gateTests) : [];
        const checked = picked.length ? await deps.runContractChecks(hub, path, (contract as PyDict).get("setup") as PyValue[], picked) : [];
        return [gateCode, gateOut, gateTests, failed, again, picked, checked] as const;
      }, deps);
      if (swept === null) return;
      const [code, out, tests, ids, rerun, checks, results] = swept;
      ranTests = tests;
      // 第 205 轮（候选 #87）：全文每次覆盖写一份。T068 在 11-22 18:39Z 的预演红了 17 条，信里只有最后 15 行、临时 worktree 跑完就删
      const task = pyStrValue(pyItem(ts, "task"));
      const log = rerun === null ? out : `${out}${LF}=== 红的 ${ids.length} 条单跑 ===${LF}${rerun[1]}`;
      keepSweepOutput(purePathStr(hub.taskDir(task), "rehearsal.log"),
        results.length ? `${log}${LF}=== 合同的检查（integrate 在这棵树上还要跑的）===${LF}${checksLog(results)}` : log);
      summary =`末端 ${short(tip)} 加上 ${purePathName(runDir)} 的候选，全部门禁基准（${tests.length} 份）：${pyStrip(tail(out, 1n)) || "没有输出"}`;
      if (netted) summary += NET_MERGE_NOTE.replace("%s", short(failed));
      flaky = rerun !== null && rerun[0] === 0;
      rerunCount = ids.length;
      if (flaky) {
        summary += `；红的 ${ids.length} 条在同一棵树上单跑全部通过：一过性的，多半是环境问题（合入之后照跑回归）`;
      } else if (code !== 0) {
        own = ownGatesOnly(ts, rerun !== null ? failedGateIds(rerun[1]) : ids);
        if (own) summary += OWN_GATES_NOTE.replace("%s", gateFile(ts, "baseline")); // 摘要是信里“验证”一栏的头一行：这一句要排在日志前面
        const again = rerun === null ? "" : `红的 ${ids.length} 条单跑：${pyStrip(tail(rerun[1], 1n)) || "没有输出"}${LF}`;
        problem = `${summary}${LF}全文在 .agent/mailbox/tasks/${task}/rehearsal.log${LF}${again}${tail(out, 15n)}`;
      }
      if (checks.length) {
        const red = results.filter((item) => !pyTruthy(pyItem(item, "passed")));
        summary += `；integrate 在这棵树上还要跑的合同检查（${checks.map((item) => pyStrValue(pyItem(item, "id"))).join("、")}）：`
          + (red.length ? `没过 ${red.map(checkLabel).join("、")}` : "通过");
        if (red.length) problem = rehearsalCheckProblem(hub, ts, tip, summary, results);
        ranChecks = checks.map((item) => pyStrValue(pyItem(item, "id")));
      }
    }
  }, deps);
  if (dropped !== null) return null;
  const ok = problem === null;
  const record = new Map<string, PyValue>([["head", tip], ["run_dir", runDir], ["ok", ok], ["at", utcNow()]]);
  if (ok && flaky) {
    record.set("rerun", BigInt(rerunCount)); // 不记树：一过性的红不算这棵树过了，结项之后照跑合入后回归（第 171 轮那一步）
  } else if (ok) {
    record.set("tree", tree);
    record.set("tests", [...ranTests]); // 第 172 轮：结项时只豁免跑的正是这些文件的回归检查
  }
  if (ok && ranChecks.length) record.set("checks", [...ranChecks]); // 第 232 轮：结项时这几条也一并豁免（rehearsedWaiver）
  ts.set("rehearsal", record);
  await hub.appendEvent("landing.rehearsed", [["task", pyItem(ts, "task")], ["head", tip], ["run_dir", runDir], ["ok", ok]]);
  if (own) return [false, `${problem as string | null}${landedMeanwhile(hub, ts, tip, true)}`]; // 第 233 轮（候选 #114）：开头不说“多半是它们合不到一起”
  return ok ? [true, summary] : [false, `${problem as string | null}${landedMeanwhile(hub, ts, tip)}`];
}

/** 落地预演没过：写信给站主。不是执行端的错（候选在自己的基线上过了），要站主协调：收窄写得太宽的门禁断言，或者让后落地的一片返工。 */
export async function rehearsalLetter(hub: Hub, ts: PyDict, summary: string, why: string): Promise<void> {
  const task = pyStrValue(pyItem(ts, "task"));
  await hub.deliver(new Map([["from", KERNEL], ["to", OWNER], ["task-id", task], ["in-reply-to", "none"], ["type", "阻塞"]]), new Map<string, PyValue>([
    ["摘要", `${task} 的候选落地预演没过（${why}）：现在结项，integrate 会在末端上红`], ["提交", "无"], ["验证", head(summary, 1500)], ["偏离", "无"],
    ["需协调人决定", "请站主处理：收窄写得太宽的门禁断言，或者协调哪一片返工；处理完之前别结项"], ["证据", `.agent/mailbox/ledger/state.json（${task} 的 rehearsal）`],
  ]));
}

/**
 * 同一个候选上一次的落地预演没过、这次在新末端上过了：写信告诉协调人（第 205 轮，候选 #88）。结项一直被那次预演挡着（allowed_moves 不给
 * “通过”），挡的东西没了要有人说一声。
 */
export async function rehearsalClearedLetter(hub: Hub, ts: PyDict, summary: string, before: string): Promise<void> {
  const task = pyStrValue(pyItem(ts, "task"));
  await hub.deliver(new Map([["from", KERNEL], ["to", COORDINATOR], ["task-id", task], ["in-reply-to", "none"], ["type", "核验"]]), new Map<string, PyValue>([
    ["摘要", `${task} 的候选在新末端上落地预演通过（上一次在末端 ${short(before)} 上没过）：结项不再被预演挡着`], ["提交", "无"], ["验证", head(summary, 1500)],
    ["偏离", "无"], ["需协调人决定", "站主为上一次的预演另有安排（返工、改门禁）的照站主的；没有的，其余各关都过了就照内核提示给执行端发“通过”结项"],
    ["证据", `.agent/mailbox/ledger/state.json（${task} 的 rehearsal）`],
  ]));
}

/**
 * 这次结项会写进主工作区、而主工作区里正有本地改动的路径，按码点排好序（第 221 轮）。落地要写的：门禁的基准测试与返工链上还不在分支上的
 * 提交，加上候选（candidate.json 的 base 到 tree）。结项把它们挑进主工作区，git 拒绝覆盖本地改动；落地预演在临时 worktree 里拼树，看不到
 * 这些（T072 的返工提交改了 README.md 一行，站主在主工作区改写 README.md 没提交，三次预演都过了，结项的 cherry-pick 才被拒）。本地改动取
 * 主工作区的 git status：已跟踪而有改动的、未跟踪的都算，被忽略的不算（git 覆盖它们不报错）；路径逐字相同才算。候选还没有、candidate.json
 * 读不出或缺 base、tree，或者 git 命令失败（HubError），都交回空列表：提醒不挡正常流程。
 */
export function dirtyLandingPaths(hub: Hub, ts: PyDict): string[] {
  const found = landingCandidate(ts);
  if (found === null) return [];
  const [runDir, base, tree] = found;
  const unlanded = [pyGet(pyItem(ts, "oracle"), "sha"), ...landingChain(hub, ts, runDir).map((link) => pyItem(link, "commit"))]
    .filter((sha) => pyTruthy(sha) && !(onBranch(hub, sha) || emptyCommit(hub, sha as string)));
  let landing: Set<string>;
  let status: string;
  try {
    landing = new Set(gitNames(hub, ["diff", "--name-only", "--no-renames", "-z", base, tree]));
    for (const sha of unlanded) {
      for (const name of gitNames(hub, ["diff-tree", "--no-commit-id", "--name-only", "--no-renames", "-r", "-z", sha as string])) landing.add(name);
    }
    // 不带路径参数：Windows 的命令行有长度上限。--no-optional-locks：status 缺省会拿 .git/index.lock 刷新索引，这一刻别的主任务正在主工作区
    // 结项（cherry-pick、reset --keep、commit）就拿不到锁、结项失败。-z 时路径原样、不加引号，第四个码点起就是路径
    status = git(["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], hub.repo);
  } catch (error) {
    if (!(error instanceof HubError)) throw error;
    return [];
  }
  const dirty = new Set(status.split(NUL).map((item) => codePoints(item)).filter((points) => points.length > 3).map((points) => points.slice(3).join("")));
  return [...landing].filter((name) => dirty.has(name)).sort(cmpCodePoints);
}

/** 在主工作区跑一条带 -z、列文件名的 git 命令，交回按 NUL 切开的名字（不受 core.quotepath 影响）；失败抛 HubError（第 221 轮）。 */
function gitNames(hub: Hub, args: readonly string[]): string[] {
  return git(args, hub.repo).split(NUL).filter((name) => name !== "");
}

/**
 * 结项要改的文件在主工作区有本地改动：现在就写信告诉站主（第 221 轮），不等结项的 cherry-pick 被拒（T072 晚了 3.5 小时才知道）。同一个
 * 候选、同一组路径只写一次；改动清掉了就去掉记录，站主处理之后又弄脏了会再提醒。交回 ts 有没有变化（调用方据此存 state）。
 */
export async function warnDirtyLanding(hub: Hub, ts: PyDict, why: string): Promise<boolean> {
  const paths = dirtyLandingPaths(hub, ts);
  if (!paths.length) return ts.delete("dirty_warned");
  const runDir = pathArg(pyItem(pyItem(ts, "exec"), "run_dir"));
  const seen = or(pyGet(ts, "dirty_warned"), new Map());
  if (pyEq(pyGet(seen, "run_dir"), runDir) && pyEq(pyGet(seen, "paths"), paths)) return false;
  const task = pyStrValue(pyItem(ts, "task"));
  const shown = paths.length > 20 ? [...paths.slice(0, 20), `…另 ${paths.length - 20} 个`] : paths;
  await hub.deliver(new Map([["from", KERNEL], ["to", OWNER], ["task-id", task], ["in-reply-to", "none"], ["type", "阻塞"]]), new Map<string, PyValue>([
    ["摘要", `${task} 结项要改的文件在主工作区有本地改动（${why}）：现在结项，cherry-pick 会拒绝覆盖`], ["提交", "无"], ["验证", head(shown.join(LF), 1500)],
    ["偏离", "无"], ["需协调人决定", "请站主在结项之前处理：提交这些改动，或者先挪开、结项之后放回（内核不碰主工作区的本地改动）"],
    ["证据", `git status（主工作区）与 ${purePathName(runDir)} 的 candidate.json`],
  ]));
  ts.set("dirty_warned", new Map<string, PyValue>([["run_dir", runDir], ["paths", [...paths]], ["at", utcNow()]]));
  await hub.appendEvent("landing.dirty", [["task", pyItem(ts, "task")], ["paths", [...paths]]]);
  return true;
}

/**
 * 后台的落地预演（站主提交之后、别的主任务落地之后）：预演了就存 state，没过写信给站主；同一个候选上一次没过、这次过了，写信告诉协调人
 * （第 205 轮，候选 #88）。T068 在 11-22 18:39Z 的预演红在环境上，站主让协调人等新末端上的预演，20:16Z 过了却谁也没叫，supervisor 空转到
 * 21:38Z 空闲退出。第 221 轮：预演没预演都查一遍结项要改的文件在主工作区有没有本地改动（warnDirtyLanding），ts 变了就存 state。
 */
export async function rehearseAndTell(hub: Hub, state: HubState, ts: PyDict, why: string,
  deps: Pick<SweepDeps, "rehearseLanding"> = REAL_SWEEP_DEPS): Promise<void> {
  const seen = new Map(or(pyGet(ts, "rehearsal"), new Map()) as PyDict);
  const superseded = rehearsalSuperseded(hub, ts); // 第 240 轮（候选 #125）
  if (superseded !== null) {
    await hub.appendEvent("landing.rehearsal_skipped", [["task", pyItem(ts, "task")], ["run_dir", pyItem(pyItem(ts, "exec"), "run_dir")], ["why", superseded]]);
  }
  const rehearsed = superseded === null ? await deps.rehearseLanding(hub, ts) : null;
  const warned = await warnDirtyLanding(hub, ts, why);
  if (rehearsed === null) {
    if (warned) await hub.saveState(state);
    return;
  }
  await hub.saveState(state);
  if (!rehearsed[0]) await rehearsalLetter(hub, ts, rehearsed[1], why);
  else if (pyGet(seen, "ok") === false && pyEq(pyGet(seen, "run_dir"), pyGet(pyItem(ts, "rehearsal"), "run_dir"))) {
    await rehearsalClearedLetter(hub, ts, rehearsed[1], pyStrValue(pyItem(seen, "head")));
  }
}

export const ownerSweepPath = (hub: Hub): string => purePathStr(hub.root, "ledger", "owner-sweep.json");

/** owner-sweep.json：读不出、不是合法 JSON 或不是对象时都是 {}。 */
export function readOwnerSweep(hub: Hub): PyDict {
  let data: PyValue;
  try {
    data = loads(readText(ownerSweepPath(hub)) || "{}");
  } catch (error) {
    if (!pyCaught(error, ["ValueError"])) throw error;
    return new Map();
  }
  return data instanceof Map ? data : new Map();
}

const writeOwnerSweep = (hub: Hub, data: PyDict): void =>
  writeTextAtomic(ownerSweepPath(hub), `${dumps(data, { ensureAscii: false, indent: 2, sortKeys: true })}${LF}`);
const ownerSweepLock = (hub: Hub): string => purePathStr(purePathParent(ownerSweepPath(hub)), ".owner-sweep.lock");

/**
 * 站主经 exclusive 动了 HEAD（第 61 轮）：记下要在新末端上跑的门禁回归与落地预演，由 supervisor 起子进程在后台跑（owner_sweep）。连着
 * 动了几次只跑最新的末端，since 留着第一次之前的末端，信里列出这期间的提交。
 */
export async function markOwnerMoved(hub: Hub, before: string, after: string, command: readonly string[]): Promise<void> {
  await markOwnerSweep(hub, before, after, command);
  await hub.appendEvent("owner.moved", [["before", before], ["after", after]]);
}

/**
 * kit_hub.mark_owner_sweep（markOwnerMoved 的本体，第 239 轮拆出，config hub sweep 也用）：把站主回归标成待跑、指向末端 after；已经待跑的 since
 * 留着第一次之前的末端，不然是 before。check（标记）在标记的文件锁里、改之前（config hub sweep 的令牌与拒收）；交回写下的标记。
 */
export async function markOwnerSweep(hub: Hub, before: string, after: string, command: readonly string[],
  check: ((marker: PyDict) => void) | null = null): Promise<PyDict> {
  pathMkdir(purePathParent(ownerSweepPath(hub)), true, true);
  return withFileLock(ownerSweepLock(hub), () => {
    const data = readOwnerSweep(hub);
    check?.(data);
    const since = pyTruthy(pyGet(data, "pending")) ? pyGet(data, "since") : before;
    const updates: [string, PyValue][] = [["pending", true], ["head", after], ["since", since], ["command", command.slice(0, 6)], ["at", utcNow()]];
    for (const [key, value] of updates) data.set(key, value);
    writeOwnerSweep(hub, data);
    return data;
  });
}

/**
 * 站主的提交之后的门禁回归与落地预演（第 61 轮）：在临时 worktree 里跑全部门禁基准，再给手上有过了检查的候选的主任务各做一次落地预演；
 * 红了写信给站主。没有待跑的交回 None，否则交回（门禁回归通过与否, 摘要）。
 */
export async function ownerSweep(hub: Hub, deps: SweepDeps = REAL_SWEEP_DEPS): Promise<[boolean, string] | null> {
  const marker = readOwnerSweep(hub);
  if (!pyTruthy(pyGet(marker, "pending"))) return null;
  return withSweepWindow(hub, "owner-sweep", "站主提交之后的门禁回归", () => ownerSweepRun(hub, marker, deps), deps); // 第 62 轮：与结项互斥
}

/**
 * 主工作区 ts/ 的依赖跟上末端（第 64 轮）：选择文件至少有一项是 ts，而依赖清单的合并哈希与装好戳记对不上，就在落地锁里跑一次
 * bun install --frozen-lockfile，postinstall 写新的戳记；失败写阻塞信。不需要装时交回 None，否则交回（装好与否, 摘要）。
 */
export async function tsInstallIfStale(hub: Hub, deps: SweepDeps = REAL_SWEEP_DEPS): Promise<[boolean, string] | null> {
  const root = purePathStr(hub.repo, "ts");
  if (!isKind(purePathStr(root, "package.json"), "file") || ![...deps.readKernelImpl().values()].includes("ts")) return null;
  const stampPath = purePathStr(root, TS_STAMP);
  const stamped = (): boolean => {
    let stamp: PyValue;
    try {
      stamp = loads(readText(stampPath) || "{}");
    } catch (error) {
      if (!pyCaught(error, ["ValueError"])) throw error;
      return false;
    }
    return stamp instanceof Map && pyGet(stamp, "deps_sha256") === depsDigest(root);
  };
  if (stamped()) return null;
  const bun = deps.findBun(kernelEnv());
  let ok: boolean;
  let summary: string;
  if (bun === null) {
    [ok, summary] = [false, "找不到 Bun：PATH 上既没有 bun.exe，也没有 npm 的 bun.cmd 垫片"];
  } else {
    const land = new DirLock(purePathStr(hub.root, ".land"), deps.landLockWaitSeconds).acquire();
    let result: SuperviseResult;
    let text: string;
    try {
      const dir = mkdtempSync(join(tmpdir(), "themis-ts-install-"));
      try {
        const out = join(dir, "output");
        result = await deps.runSupervised([bun, "install", "--frozen-lockfile"], {
          cwd: root, env: [...kernelEnv()], stdout: { path: out, how: "create-new" }, stderr: "stdout", timeout: TS_INSTALL_TIMEOUT,
        });
        text = isKind(out, "file") ? pyDecodeUtf8Replace(readFileSync(out)) : "";
      } finally {
        await removeTempDir(dir);
      }
    } finally {
      land.release();
    }
    ok = result.exit_code === 0 && !result.timed_out && stamped();
    const how = ok ? "装好了" : `没装好（退出码 ${result.exit_code === null ? "None" : result.exit_code}${result.timed_out ? "，超时" : ""}）`;
    summary = `主工作区 ts/ 重装依赖（bun install --frozen-lockfile）：${how}${LF}${tail(text, 10n)}`;
  }
  await hub.appendEvent("ts.installed", [["ok", ok]]);
  if (!ok) {
    await hub.deliver(new Map([["from", KERNEL], ["to", OWNER], ["task-id", "none"], ["in-reply-to", "none"], ["type", "阻塞"]]), new Map<string, PyValue>([
      ["摘要", "主工作区 ts/ 的依赖跟不上末端：转交给 TS 的命令（status、logs）会报依赖不一致"], ["提交", "无"], ["验证", head(summary, 1500)], ["偏离", "无"],
      ["需协调人决定", "请站主在 ts/ 下运行 bun install --frozen-lockfile，看报错处理"], ["证据", stampPath],
    ]));
  }
  return [ok, summary];
}

/**
 * owner_sweep 的本体：先让主工作区 ts/ 的依赖跟上末端（第 64 轮），再在当前末端上跑全部门禁基准，再给过了检查的候选各做一次落地预演。
 * 第 235 轮（候选 #117①）：红的不多就在同一棵树上逐条单跑（sweepRerun），全过算一过性的，不写阻塞信。
 */
export async function ownerSweepRun(hub: Hub, marker: PyDict, deps: SweepDeps = REAL_SWEEP_DEPS): Promise<[boolean, string]> {
  await deps.tsInstallIfStale(hub);
  const tip = pyStrip(git(["rev-parse", "HEAD"], hub.repo));
  const [code, out, tests, rerun] = await scratchWorktree(hub, "owner-sweep", tip,
    (path) => withHeavyLane(hub, "站主提交之后的回归", null, async () => {
      const [gateCode, gateOut, gateTests] = await deps.sweepGates(path, deps.sweepSeconds);
      return [gateCode, gateOut, gateTests, await sweepRerun(hub, path, "站主提交之后的回归", null, tip, gateCode, gateOut, deps)] as const;
    }, deps), deps);
  // 不叫 owner-sweep.log：runners/ 下有同名的、子进程自己的输出，看的人容易拿错
  keepSweepOutput(purePathStr(purePathParent(ownerSweepPath(hub)), "owner-sweep-pytest.log"), `${out}${rerun !== null ? rerun.log : ""}`);
  await withFileLock(ownerSweepLock(hub), () => {
    const data = readOwnerSweep(hub);
    data.set("last", new Map<string, PyValue>([["head", tip], ["exit", BigInt(code)], ["tests", [...tests]], ["tail", tail(out, 15n)], ["at", utcNow()]]));
    if (rerun !== null && rerun.ok) (data.get("last") as PyDict).set("flaky", [...rerun.ids]);
    if (pyEq(pyGet(data, "head"), tip)) data.set("pending", false); // 跑的期间站主又动了 HEAD：留着待跑，下一轮跑新的末端
    writeOwnerSweep(hub, data);
  });
  await hub.appendEvent("owner.swept", [["head", tip], ["exit", BigInt(code)], ["hub_impl", hubImpl()]]);
  const summary = `站主的提交之后，末端 ${short(tip)} 上的全部门禁基准（${tests.length} 份）：${pyStrip(tail(out, 1n)) || "没有输出"}${rerun !== null ? rerunNote(rerun) : ""}`;
  const passed = code === 0 || (rerun !== null && rerun.ok); // 一过性的照通过办，owner-sweep.json 的 last 照记首次的退出码
  if (!passed) {
    const since = pyGet(marker, "since");
    const commits = pyTruthy(since) ? pyStrip(git(["log", "--oneline", "-n", "10", `${pyStrValue(since)}..${tip}`], hub.repo, false)) : "";
    await hub.deliver(new Map([["from", KERNEL], ["to", OWNER], ["task-id", "none"], ["in-reply-to", "none"], ["type", "阻塞"]]), new Map<string, PyValue>([
      ["摘要", `站主的提交之后，门禁回归在末端 ${short(tip)} 上没过：主任务落地之前就会在这里红`], ["提交", "无"], ["验证", head(`${summary}${LF}${tail(out, 15n)}`, 1500)],
      ["偏离", commits ? head(`这期间站主合入的提交：${LF}${commits}`, 600) : "无"], ["需协调人决定", "请站主处理：收窄写得太宽的门禁断言，或者改回刚才的提交"],
      ["证据", ".agent/mailbox/ledger/owner-sweep.json；全文在 .agent/mailbox/ledger/owner-sweep-pytest.log"],
    ]));
  }
  for (const task of [...hub.loadState().tasks().keys()].map(String).sort(cmpCodePoints)) {
    const state = hub.loadState(); // 每次现读：预演一次要几分钟，runner 这期间照常写
    const ts = pyItem(state.tasks(), task) as PyDict;
    if (pyGet(ts, "status") !== "active") continue;
    await rehearseAndTell(hub, state, ts, "站主的提交之后", deps);
  }
  return [passed, summary];
}
