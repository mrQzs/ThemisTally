// 第 241 轮（候选 #126 想法②）：战前门禁交的正例。kit_hub.py 的 POSITIVE_* 常量、positive_exempt、positive_fields_problem、positive_scrub、
// positive_failures、positive_check、positive_run：在一次性的副本上把正例补丁打到基线、放进门禁文件，只跑 static_tests 列的用例，要全过才收。
// 不进重活车道：只跑几个静态用例，与 collect-only 同一量级（几秒，POSITIVE_TIMEOUT 封顶）；排车道要等别的主任务的基线检查，当场重交就没有意义了。
import { spawnSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { utcCompact } from "@themis/base/clock";
import { pyGet, pyItem, pyPercentD, pyReprValue, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyDecodeUtf8Replace } from "@themis/base/pyio";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { purePathName, purePathParent, purePathStr } from "@themis/base/pypath";
import { codePoints, pyRegex, pySplitlines, pyStrip } from "@themis/base/pyre";
import { PYTEST_REPORT_RE, PYTEST_SUMMARY_RE, pytestOutcomes, tail } from "./contract.ts";
import { type GatePostDeps, REAL_GATE_POST_DEPS, SOFT_OUTCOMES, addWorktree } from "./gatepost.ts";
import { git } from "./kernel.ts";
import type { Hub } from "./mailbox.ts";
import { kernelPytest, kernelPytestEnv } from "./runpd.ts";
import { gateFile, relativeTo as relative } from "./taskstate.ts";

const LF = String.fromCharCode(10);
const BS = String.fromCharCode(92);

export const POSITIVE_PATCH_FILE = "positive.patch";
export const POSITIVE_PATCH_LIMIT = 1048576;
export const POSITIVE_TIMEOUT = 300;
export const POSITIVE_SHOWN = 20;
export const POSITIVE_MESSAGE_LINES = 3;
export const POSITIVE_LINE_CHARS = 200;
/** kit_hub.POSITIVE_MISSING：两样都没交、又不是旧任务的热修补（positiveExempt）时退回的话。 */
export const POSITIVE_MISSING = "输出里没有 static_tests 与 positive_patch_file：战前门禁要交正例（第 241 轮）。static_tests 列 %s 里静态断言用例的 pytest 节点名，"
  + "positive_patch_file 写 \"positive.patch\"（工作目录根下的补丁：基线上只实现合同写死的片段，让这些静态用例都过）；"
  + "没有静态断言就写 \"static_tests\": []。上一回合的文件都在工作目录里，只补交缺的，不要重跑";
export const POSITIVE_SCRATCH_SHOWN = "<副本>";
const POSITIVE_ADDRESS_RE = /0x[0-9A-Fa-f]{6,}/gu;
const SUMMARY_INFO_RE = pyRegex("^=+ short test summary info =+$");

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Path.is_symlink()：Windows 上 lstat 把联接也当链接，联接指向目录，is_file 本来就是假，结果相同。 */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * kit_hub.positive_exempt：旧任务的热修补可以不交正例。“旧”：这份合同在本轮落地之前就挂过门禁引用（refs/themis/oracle/<合同任务>/ 下有引用），
 * 而且这个主任务还没交过核验过的正例（ts 里没有 positive_gate）。
 */
export function positiveExempt(hub: Hub, ts: PyDict): boolean {
  if (pyTruthy(pyGet(ts, "positive_gate"))) return false;
  return pyStrip(git(["for-each-ref", "--count=1", "--format=%(refname)", `refs/themis/oracle/${pyStrValue(pyItem(ts, "contract_task"))}/`], hub.repo)) !== "";
}

/** kit_hub.positive_fields_problem：static_tests、positive_patch_file 两个字段本身对不对。 */
export function positiveFieldsProblem(workspace: string, expected: string, nodes: PyValue, named: PyValue): string | null {
  if (!Array.isArray(nodes) || !nodes.every((node) => typeof node === "string" && pyStrip(node) !== "")) {
    return `static_tests 要是静态断言用例的 pytest 节点名列表（字符串；没有静态断言写 []），收到的是 ${pyReprValue(nodes)}`;
  }
  const stray = (nodes as string[]).filter((node) => !node.startsWith(`${expected}::`));
  if (stray.length) return `static_tests 只能列 ${expected} 里的用例（节点名以“${expected}::”开头）：${stray.slice(0, 8).join("、")}`;
  if (!nodes.length) return null;
  if (named === null) return `static_tests 列了 ${nodes.length} 个用例，还要交正例：输出里另加 "positive_patch_file": "${POSITIVE_PATCH_FILE}"`;
  if (named !== POSITIVE_PATCH_FILE) return `positive_patch_file 只能是工作目录根下的 ${POSITIVE_PATCH_FILE}，收到的是 ${pyReprValue(named)}`;
  const path = purePathStr(workspace, POSITIVE_PATCH_FILE);
  if (isSymlink(path) || !isFile(path)) return `positive_patch_file 指的 ${POSITIVE_PATCH_FILE} 不在工作目录根下，或者不是普通文件`;
  const size = statSync(path).size;
  if (size > POSITIVE_PATCH_LIMIT) return `${POSITIVE_PATCH_FILE} 有 ${size} 字节，超过上限 ${POSITIVE_PATCH_LIMIT} 字节：正例只实现合同写死的片段`;
  return null;
}

/** kit_hub.positive_scrub：pytest、git 输出里副本的路径（两种斜杠）换成 <副本>，内存地址换成 0x…。 */
export function positiveScrub(text: string, scratch: string): string {
  let out = text;
  for (const form of [scratch, scratch.split(BS).join("/")]) out = out.split(form).join(POSITIVE_SCRATCH_SHOWN);
  return out.replace(POSITIVE_ADDRESS_RE, "0x…");
}

/** kit_hub.positive_failures：正例上没过的静态用例，照 short test summary info 每个 FAILED、ERROR 一条，下面缩进列断言信息的前几行。 */
export function positiveFailures(text: string, scratch: string): string[] {
  const entries: [string, string[]][] = [];
  let inSummary = false;
  for (const line of pySplitlines(positiveScrub(text, scratch))) {
    if (SUMMARY_INFO_RE.test(line)) {
      inSummary = true;
    } else if (inSummary && PYTEST_SUMMARY_RE.test(line)) {
      break;
    } else if (inSummary) {
      const report = PYTEST_REPORT_RE.exec(line);
      if (report) {
        const node = report[2] as string;
        const rest = codePoints(line).slice(codePoints(report[1] as string).length + 1 + codePoints(node).length).join("");
        entries.push([node, rest.startsWith(" - ") ? [rest.slice(3)] : []]);
      } else if (entries.length) {
        (entries.at(-1) as [string, string[]])[1].push(line);
      }
    }
  }
  const shown: string[] = [];
  for (const [node, message] of entries.slice(0, POSITIVE_SHOWN)) {
    shown.push(`  - ${node}`);
    shown.push(...message.filter((line) => pyStrip(line) !== "").map((line) => `    ${codePoints(pyStrip(line)).slice(0, POSITIVE_LINE_CHARS).join("")}`)
      .slice(0, POSITIVE_MESSAGE_LINES));
  }
  if (entries.length > POSITIVE_SHOWN) shown.push(`  - 另有 ${entries.length - POSITIVE_SHOWN} 个没过的用例没列出来，全文在核验日志里`);
  return shown;
}

/** 正例在副本上跑要的几样（契约照记录注入：临时目录与那一次 pytest，同 accept_gate_post）；缺省是真函数。 */
export type PositiveDeps = Pick<GatePostDeps, "worktreeRoot" | "runSupervised" | "mkdtemp">;

/**
 * kit_hub.positive_check：战前门禁交的正例。交回 [退回的话, 记进 ts["oracle"]["positive"] 的记录]；旧任务的热修补两样都没交时交回 [[], null]。
 */
export async function positiveCheck(hub: Hub, ts: PyDict, workspace: string, output: PyValue,
  deps: PositiveDeps = REAL_GATE_POST_DEPS): Promise<[string[], PyDict | null]> {
  const expected = gateFile(ts, "baseline");
  const nodes = pyGet(output, "static_tests");
  const named = pyGet(output, "positive_patch_file");
  if (nodes === null && named === null) return positiveExempt(hub, ts) ? [[], null] : [[POSITIVE_MISSING.replace("%s", () => expected)], null];
  const problem = positiveFieldsProblem(workspace, expected, nodes, named);
  if (problem !== null) return [[problem], null];
  const tests = [...(nodes as string[])];
  const record: PyDict = new Map<string, PyValue>([["tests", tests]]);
  if (tests.length) {
    const problems = await positiveRun(hub, ts, workspace, expected, tests, record, deps);
    if (problems.length) return [problems, null];
  }
  ts.set("positive_gate", true);
  await hub.appendEvent("gate.positive", [["task", pyItem(ts, "task")], ["tests", BigInt(tests.length)], ["patch", record.get("patch") ?? null]]);
  return [[], record];
}

/** kit_hub.scratch_worktree 的这一处用法（accept.ts 引不了 runexec.ts）：基线上的临时 worktree，用完就收掉。 */
async function withScratch<T>(hub: Hub, commit: string, deps: PositiveDeps, fn: (path: string) => Promise<T>): Promise<T> {
  const prefix = `${codePoints(purePathName(hub.repo)).slice(0, 16).join("")}-hub-positive-`;
  const path = purePathStr(await deps.mkdtemp(prefix, purePathStr(await deps.worktreeRoot(hub.repo))));
  rmdirSync(path);
  await addWorktree(hub, path, commit);
  try {
    return await fn(path);
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", path], { cwd: hub.repo, stdio: "ignore", windowsHide: true });
  }
}

/** kit_hub.positive_run：正例在副本上跑。补丁与日志存进 3-gate-pre 的 evidence（一审照它读）。 */
async function positiveRun(hub: Hub, ts: PyDict, workspace: string, expected: string, nodes: readonly string[], record: PyDict,
  deps: PositiveDeps): Promise<string[]> {
  const evidence = purePathStr(hub.taskDir(`${pyStrValue(pyItem(ts, "task"))}-3-gate-pre`), "evidence");
  mkdirSync(evidence, { recursive: true });
  const stamp = utcCompact();
  const patch = purePathStr(evidence, `positive-${stamp}.patch`);
  const logPath = purePathStr(evidence, `positive-${stamp}.log`);
  copyFileSync(purePathStr(workspace, POSITIVE_PATCH_FILE), patch);
  record.set("patch", relative(patch, hub.repo));
  record.set("log", relative(logPath, hub.repo));
  return withScratch(hub, pyStrValue(pyItem(ts, "base_head")), deps, async (scratch) => {
    const applied = spawnSync("git", ["apply", "--whitespace=nowarn", patch], { cwd: scratch, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    if (applied.status !== 0) {
      const out = pyDecodeUtf8Replace(Buffer.concat([applied.stdout, applied.stderr]));
      return [`正例补丁打不上基线（git apply 退出码 ${applied.status ?? -1}）：${LF}${positiveScrub(tail(out, 10n), scratch)}`];
    }
    const target = purePathStr(scratch, expected);
    mkdirSync(purePathParent(target), { recursive: true });
    copyFileSync(purePathStr(workspace, expected), target);
    const pytestRoot = mkdtempSync(join(tmpdir(), "themis-positive-pytest-"));
    let result;
    try {
      result = await deps.runSupervised([...kernelPytest(), ...nodes, "-rfE", "-vv", "--tb=no"], {
        // 同一秒里又核验一次时照新的写（补丁也是照新的复制）
        cwd: scratch, env: [...kernelPytestEnv(pytestRoot)], stdout: { path: logPath, how: "truncate" }, stderr: "stdout", timeout: POSITIVE_TIMEOUT, grace: 15,
        handleSignals: true,
      });
    } finally {
      rmSync(pytestRoot, { recursive: true, force: true });
    }
    const text = pyDecodeUtf8Replace(readFileSync(logPath));
    const [counts] = pytestOutcomes(logPath);
    const soft = SOFT_OUTCOMES.filter((name) => pyTruthy(counts.get(name) ?? null)).map((name) => `${pyPercentD(counts.get(name))} 个 ${name}`);
    if (result.exit_code === 0 && !result.timed_out && !soft.length) return [];
    if (result.timed_out) {
      return [`正例上的静态用例 ${POSITIVE_TIMEOUT} 秒没跑完（静态断言几秒就该跑完，要等的行为放进探针用例、不列进 static_tests）：${LF}${positiveScrub(tail(text, 15n), scratch)}`];
    }
    if (result.exit_code === 0) return [`正例上的静态用例有 ${soft.join("、")}：static_tests 列的用例都要真的跑过，不许 skip、xfail`];
    const failures = positiveFailures(text, scratch);
    return ["正例补丁打在基线上之后，static_tests 里这些用例没过（pytest 退出码 "
      + `${result.exit_code === null ? "None" : String(result.exit_code)}）：断言多半钉了被改文件里同类条目没有的写法，`
      + `照既有写法改断言；正例自己漏了合同写死的片段的，补正例。${LF}${failures.length ? failures.join(LF) : positiveScrub(tail(text, 15n), scratch)}`];
  });
}
