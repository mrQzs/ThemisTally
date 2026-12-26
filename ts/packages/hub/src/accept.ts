// 合同与战前门禁里改状态的部分（迁移第 ⑤e2b 片）：kit_hub.py 的 sync_executor_line、revalidate_contract、accept_contract、
// bump_contract_version、set_contract_base、accept_gate_pre。改 ts、写合同与证据、记账本、提交门禁的基准测试。
// deps 只给契约用（themistally-15 定的，设计稿第 8.8 节）：契约把用例当时换掉的 run_pd、contract_requirements、budget_problems、
// revalidate_contract 照记录注入；真的 revalidate 里调的也走传进来的 deps。生产调用方不传。
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { utcCompact } from "@themis/base/clock";
import { readText, writeText } from "@themis/base/fsutil";
import { PyCrash, pyGet, pyIntOf, pyItem, pyPercentD, pyReprValue, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { PyUnicodeDecodeError, pyDecodeUtf8Replace, pyReadText } from "@themis/base/pyio";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { loads } from "@themis/base/pyjson";
import { firstLinkComponent, purePathName, purePathParent, purePathStr } from "@themis/base/pypath";
import { D, S, pyLstrip, pyRegex, pyRstrip, pySplitlines, pyStrip } from "@themis/base/pyre";
import { runSupervised } from "@themis/base/supervise";
import { deriveContractJson } from "@themis/dispatcher/contract";
import { executorLine, hubBindings } from "./bindings.ts";
import { STAGE_ORDER } from "./constants.ts";
import {
  budgetProblems, contractDigest, contractPaths, contractRequirements, decisionsSection, hollowBaselineProblems, normalizeIdentity, normalizeMarkup,
  gateCompatProblems, gateCompatSection, stripDecisions, stripGateCompat, tail,
} from "./contract.ts";
import { type LaneDeps, REAL_LANE_DEPS, baselineMismatches, checkedInLane, checksSeconds } from "./heavy.ts";
import { git, workspaceStatus } from "./kernel.ts";
import type { Hub } from "./mailbox.ts";
import {
  type GatePreFieldsValidation, POSITIVE_PATCH_FILE, type PositiveDeps, detectBaselineShortCircuits, detectBaselineUsageError,
  gateSourceBanProblems, parseCollectedNodes, patchScopeProblems, positiveRun, readBaselineGateLog, validateGatePreFields,
} from "./positive.ts";
import { REAL_GATE_POST_DEPS } from "./gatepost.ts";
import { nextContractVersion } from "./prompt.ts";
import { kernelPytest, kernelPytestEnv, runPd } from "./runpd.ts";
import {
  checkStubPatchInventedExports, gatePreSurfaceProblems, renderPublicSurfaceSection, upsertPublicSurfaceSection,
  validateContractPublicSurface,
} from "./surface.ts";
import { gateFile, relativeTo as relative } from "./taskstate.ts";
import { resolveContractRepoNavigation, renderRepoNavigationSection, upsertRepoNavigationSection } from "./navigation.ts";
import { runContractFanoutProbe } from "./fanout.ts";
import { collectBaselinePassCounts } from "./check-guards.ts";

const LF = String.fromCharCode(10);
const TAB = String.fromCharCode(9);
const LINE_START = `(?<![^${LF}])`;
const LINE_END = `(?=${LF}|$)`;
/** Python 正则的非空白类：不是空白的任何字符。 */
const NOT_SPACE = `(?:(?!${S})[^])`;

/** 用例当时换掉的几个内核函数（契约照记录注入）；缺省是真函数。重活车道的时限与判断（第 155 轮）也从这里注入。 */
export interface ContractDeps extends LaneDeps {
  readonly runPd: (hub: Hub, args: readonly string[], timeout?: number) => Promise<[number, string]>;
  readonly contractRequirements: (hub: Hub, ts: PyDict) => string[] | Promise<string[]>;
  readonly budgetProblems: (hub: Hub, ts: PyDict) => string[] | Promise<string[]>;
  readonly revalidateContract: (hub: Hub, ts: PyDict, deps: ContractDeps) => Promise<string[]>;
}

export const REAL_DEPS: ContractDeps = {
  ...REAL_LANE_DEPS,
  runPd: (hub, args, timeout) => runPd(hub, args, timeout),
  contractRequirements,
  budgetProblems,
  revalidateContract: (hub, ts, deps) => revalidateContract(hub, ts, deps),
};

const dict = (value: PyValue): PyDict => {
  if (!(value instanceof Map)) throw new PyCrash("TypeError", `'${typeof value}' object does not support item assignment`);
  return value;
};

/** re.subn 只换字面的替换串：交回（新文本，换了几处）。 */
function subn(pattern: RegExp, replacement: string, value: string): [string, number] {
  let count = 0;
  const out = value.replace(pattern, () => {
    count += 1;
    return replacement;
  });
  return [out, count];
}

/** 冒号后面整行都算：写死的三元组与第 216 轮按角色写的 role:execution 互相改写，用的都是这一个。 */
export const EXECUTOR_LINE_RE = pyRegex(`${LINE_START}-[ ${TAB}]*executor:[^${LF}]*${LINE_END}`);
/** re.M 下的“行首 - plan_version:、空白、数字、空白、行尾”：空白可以跨行（照抄，后面接空行时会吃掉一个换行）。 */
const PLAN_VERSION_RE = pyRegex(`${LINE_START}- plan_version:${S}*${D}+${S}*${LINE_END}`, true);
const BASE_SHA_RE = pyRegex(`${LINE_START}- base_sha:${S}*${NOT_SPACE}+${S}*${LINE_END}`, true);

/**
 * 名册换了执行模型：还没派遣的合同版本，执行模型一行改写成名册的；交回原来写的，没改时 null。已派遣的版本只增不改。
 * 行尾的回车算在行里（不是换行的字符都算），换掉的那一行就没有回车了，照 Python。
 */
export async function syncExecutorLine(hub: Hub, ts: PyDict): Promise<string | null> {
  if (pyTruthy(pyGet(pyItem(ts, "contract"), "dispatched"))) return null;
  const [md] = contractPaths(hub, ts);
  const text = readText(md);
  const match = EXECUTOR_LINE_RE.exec(text);
  const line = executorLine(hubBindings(hub.repo))[1]; // 第 154 轮：执行端绑了 profile 就照它写
  if (match === null || pyStrip(match[0]) === line) return null;
  writeText(md, text.slice(0, match.index) + line + text.slice(match.index + match[0].length), false);
  await hub.appendEvent("contract.executor_synced", [["task", pyItem(ts, "task")], ["key", pyItem(pyItem(ts, "contract"), "key")], ["previous", pyStrip(match[0])]]);
  return pyStrip(match[0]);
}

/** derive-json 后 validate；交回问题清单（空表示通过），并更新合同的哈希与状态。 */
export async function revalidateContract(hub: Hub, ts: PyDict, deps: ContractDeps = REAL_DEPS): Promise<string[]> {
  const key = pyItem(pyItem(ts, "contract"), "key") as string;
  await syncExecutorLine(hub, ts);
  const args = ["derive-json", key, "--force"];
  if (pyTruthy(pyGet(ts, "title"))) args.push("--title", pyItem(ts, "title") as string); // 合同标题是分支提交的主题行（第 12 轮）
  let [code, out] = await deps.runPd(hub, args);
  const problems: string[] = [];
  if (code !== 0) {
    problems.push(`derive-json 失败：${LF}${tail(out)}`);
  } else {
    [code, out] = await deps.runPd(hub, ["validate", key]);
    if (code !== 0) problems.push(`validate 失败：${LF}${tail(out)}`);
  }
  if (!problems.length) problems.push(...(await deps.contractRequirements(hub, ts)));
  const contract = dict(pyItem(ts, "contract"));
  contract.set("validated", !problems.length);
  contract.set("sha256", contractDigest(hub, ts));
  contract.set("problems", problems);
  return problems;
}

/** Path.is_file()：跟着链接走，读不到就是假。 */
function isFileAt(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** 第 241 轮（候选 #127）：kit_hub.CONTRACT_FILE_LIMIT：合同按文件交（contract_md_file）时文件的大小上限（字节）。T099 的四版合同 80–90 KB。 */
export const CONTRACT_FILE_LIMIT = 1048576;

/**
 * kit_hub.contract_file_text（第 241 轮，候选 #127）：contract_md_file 指的合同文件的全文，交回 [全文, 不收的原因]。路径规矩照 mutation_spec_file：
 * 工作目录里的相对路径（不许绝对路径、盘符、..），路径上每一级都不许是符号链接或联接，是普通文件，不超过 CONTRACT_FILE_LIMIT 字节，UTF-8（换行照 read_text 规整）。
 */
export function contractFileText(workspace: string | null, named: PyValue): [string | null, string | null] {
  if (typeof named !== "string" || !pyStrip(named)) return [null, `contract_md_file 要是工作目录里合同文件的相对路径（非空字符串），收到的是 ${pyReprValue(named)}`];
  if (workspace === null) return [null, "合同端的工作目录没有记录，读不到 contract_md_file：这一次改用 contract_md 交全文"];
  let link: string | null;
  try {
    link = firstLinkComponent(workspace, named);
  } catch {
    return [null, `contract_md_file 只能是工作目录里的相对路径（不许绝对路径、盘符或 ..），收到的是 ${pyReprValue(named)}`];
  }
  if (link !== null) return [null, `contract_md_file 的路径上 ${link} 是符号链接或联接，不收：合同文件直接写在工作目录里`];
  const path = purePathStr(workspace, named);
  let size: number;
  try {
    const info = statSync(path);
    if (!info.isFile()) throw new Error("not a file");
    size = info.size;
  } catch {
    return [null, `contract_md_file 指的 ${named} 不在工作目录里，或者不是普通文件`];
  }
  if (size > CONTRACT_FILE_LIMIT) return [null, `contract_md_file 指的 ${named} 有 ${size} 字节，超过上限 ${CONTRACT_FILE_LIMIT} 字节`];
  try {
    return [pyReadText(path), null];
  } catch (error) {
    if (!(error instanceof PyUnicodeDecodeError)) throw error;
    return [null, `contract_md_file 指的 ${named} 不是合法的 UTF-8`];
  }
}

/** kit_hub.contract_source：合同全文：内联的 contract_md，或 contract_md_file 指的文件（二选一，第 241 轮），文件在合同端的工作目录（base worktree）里。 */
export function contractSource(ts: PyDict, output: PyValue): [PyValue, string | null] {
  const named = pyGet(output, "contract_md_file");
  if (named === null) return [pyGet(output, "contract_md"), null];
  if (pyGet(output, "contract_md") !== null) return [null, "contract_md 与 contract_md_file 只给一样（合同长时只给文件）"];
  const record = pyGet(pyItem(ts, "workspaces"), "base");
  const path = pyTruthy(record) ? pyGet(record, "path") : null;
  return contractFileText(pyTruthy(path) ? pyStrValue(path) : null, named);
}

/** 合同端交的合同：首行、版本号、Identity 与粗体编号的规整、站主决定段，写成新版本（还没核验过的同号重交时旧稿进 evidence）。 */
export async function acceptContract(hub: Hub, ts: PyDict, output: PyValue, deps: ContractDeps = REAL_DEPS): Promise<string[]> {
  const [given, sourceProblem] = contractSource(ts, output);
  if (sourceProblem !== null) return [sourceProblem];
  if (typeof given !== "string" || !pyStrip(given)) return ["输出里没有 contract_md（合同 Markdown 全文）"];
  const [version, redraft] = nextContractVersion(ts);
  const header = `# TASK: ${pyStrValue(pyItem(ts, "contract_task"))}`;
  if (pyStrip(pySplitlines(pyLstrip(given))[0] as string) !== header) return [`合同第一行必须是“${header}”`];
  const compat = pyTruthy(pyGet(output, "gate_compat")) ? pyGet(output, "gate_compat") as PyValue : []; // 第 237 轮（候选 #121②）
  const compatProblems = gateCompatProblems(ts, compat);
  if (compatProblems.length) return compatProblems;
  const key = `${pyStrValue(pyItem(ts, "contract_task"))}.v${pyPercentD(version)}`;
  const path = purePathStr(hub.repo, ".agent", "plans", `${key}.md`);
  const json = purePathStr(hub.repo, ".agent", "plans", `${key}.json`);
  if (existsSync(path)) {
    if (!redraft) return [`${purePathName(path)} 已存在，合同版本只增不改`];
  }
  const [identity, changed] = normalizeIdentity(given, new Map<string, PyValue>([["plan_version", String(version)], ["base_sha", pyItem(ts, "base_head")]]));
  const [markup, bold] = normalizeMarkup(identity);
  const baseMarkup = pyRstrip(stripGateCompat(stripDecisions(markup)));
  let derived: PyDict = new Map();
  try {
    const [d] = deriveContractJson(`${baseMarkup}${LF}`);
    if (d instanceof Map) derived = d;
  } catch {
    // 留空 Map，后续 revalidate 报合同错误
  }
  const [surface, surfaceProblems] = validateContractPublicSurface(hub, ts, baseMarkup, derived, output);
  if (surfaceProblems.length) return surfaceProblems;
  // T113: 扇出预检（在导航解析之前，失败时零副作用）
  const fanout = runContractFanoutProbe(hub, ts, derived, surface, output);
  if (fanout.blockingProblems.length > 0) return fanout.blockingProblems;
  // T112: 解析导航（在 mkdirSync 之前，失败时不创建目录）
  const [navItems, navProblems] = resolveContractRepoNavigation(hub, ts, baseMarkup, output, fanout.autoNavItems);
  if (navProblems.length > 0) return navProblems;
  mkdirSync(purePathParent(path), { recursive: true });
  if (existsSync(path)) {
    const evidence = purePathStr(hub.taskDir(`${pyStrValue(pyItem(ts, "task"))}-2-contract`), "evidence"); // 没过核验的旧稿留档
    mkdirSync(evidence, { recursive: true });
    const stamp = utcCompact();
    for (const [old, suffix] of [[path, ".md"], [json, ".json"]] as const) {
      if (existsSync(old)) copyFileSync(old, purePathStr(evidence, `${key}.rejected-${stamp}${suffix}`));
    }
    await hub.appendEvent("contract.redrafted", [["task", pyItem(ts, "task")], ["key", key]]);
  }
  if (changed.size) await hub.appendEvent("contract.identity_normalized", [["task", pyItem(ts, "task")], ["key", key], ["written", changed]]);
  if (bold) await hub.appendEvent("contract.markup_normalized", [["task", pyItem(ts, "task")], ["key", key], ["lines", bold]]);
  let text = `${pyRstrip(stripGateCompat(stripDecisions(markup)))}${LF}`;
  if (surface !== null) {
    const section = renderPublicSurfaceSection(pyStrValue(pyGet(surface, "policy")), pyGet(surface, "items") as readonly PyDict[]);
    text = upsertPublicSurfaceSection(text, section);
  }
  // T112: 插入 Repo navigation 节（在 Public surface 之后，gate_compat 之前）
  if (navItems.length > 0) {
    const baseHead = pyStrValue(pyItem(ts, "base_head"));
    const navSection = renderRepoNavigationSection(baseHead, navItems);
    text = upsertRepoNavigationSection(text, navSection);
  }
  if (pyTruthy(compat)) text += LF + gateCompatSection(compat);
  if (pyTruthy(pyGet(ts, "decisions"))) text += LF + decisionsSection(pyItem(ts, "decisions"));
  writeText(path, `${pyRstrip(text)}${LF}`, false);
  // written_version：合同端写的这一版。之后热修补、重派、返工只复制升版，内容不变（carry_source 据此判断旧 attempt 的候选是不是按同一份合同做的）
  const contractEntry = new Map<string, PyValue>([
    ["version", version], ["key", key], ["md", relative(path, hub.repo)], ["json", relative(json, hub.repo)],
    ["written_version", version],
  ]);
  if (surface !== null) contractEntry.set("public_surface", surface);
  // T112: 存储导航（仅当非空时）
  if (navItems.length > 0) contractEntry.set("repo_navigation", navItems);
  // T113: 存储扇出警告（仅当非空时）
  if (fanout.auditPreWarningsMd.length > 0) contractEntry.set("fanout_audit_warnings", fanout.auditPreWarningsMd);
  ts.set("contract", contractEntry);
  await hub.appendEvent("contract.written", [["task", pyItem(ts, "task")], ["key", key]]);
  let problems = await deps.revalidateContract(hub, ts, deps);
  if (!problems.length) {
    // 只查合同端交的新版本：热修补复制出来的版本照搬旧预算，门禁端改不了它
    problems = await deps.budgetProblems(hub, ts);
    dict(pyItem(ts, "contract")).set("validated", !problems.length);
  }
  if (!problems.length) ts.delete("signature_gaps");
  return problems;
}

/** 已派遣过的合同不再改：复制成下一个版本（只改 plan_version），之后的 base_sha 改在新版本上。 */
export async function bumpContractVersion(hub: Hub, ts: PyDict): Promise<string[]> {
  const [oldMd] = contractPaths(hub, ts);
  const version = pyIntOf(pyItem(pyItem(ts, "contract"), "version")) + 1n;
  const key = `${pyStrValue(pyItem(ts, "contract_task"))}.v${version}`;
  const newMd = purePathStr(purePathParent(oldMd), `${key}.md`);
  if (existsSync(newMd)) return [`${purePathName(newMd)} 已存在，合同版本只增不改`];
  const [text, count] = subn(PLAN_VERSION_RE, `- plan_version: ${version}`, readText(oldMd));
  if (count !== 1) return ["合同 Identity 里找不到唯一的“- plan_version:”行"];
  writeText(newMd, text, false);
  const newJson = purePathStr(purePathParent(newMd), `${key}.json`);
  const prevPublicSurface = pyGet(pyItem(ts, "contract"), "public_surface");
  const bumpedContract = new Map<string, PyValue>([
    ["version", version], ["key", key], ["md", relative(newMd, hub.repo)], ["json", relative(newJson, hub.repo)], ["bumped_from", version - 1n],
    ["written_version", pyGet(pyItem(ts, "contract"), "written_version")],
  ]);
  if (prevPublicSurface instanceof Map) bumpedContract.set("public_surface", prevPublicSurface);
  // T112: 继承 repo_navigation
  const prevRepoNav = pyGet(pyItem(ts, "contract"), "repo_navigation");
  if (Array.isArray(prevRepoNav) && prevRepoNav.length > 0) bumpedContract.set("repo_navigation", prevRepoNav);
  // T113: 继承 fanout_audit_warnings
  const prevFanoutWarnings = pyGet(pyItem(ts, "contract"), "fanout_audit_warnings");
  if (typeof prevFanoutWarnings === "string" && prevFanoutWarnings.length > 0) bumpedContract.set("fanout_audit_warnings", prevFanoutWarnings);
  ts.set("contract", bumpedContract);
  await hub.appendEvent("contract.bumped", [["task", pyItem(ts, "task")], ["key", key]]);
  return [];
}

export async function setContractBase(hub: Hub, ts: PyDict, sha: string, deps: ContractDeps = REAL_DEPS): Promise<string[]> {
  const [md] = contractPaths(hub, ts);
  const [updated, count] = subn(BASE_SHA_RE, `- base_sha: ${sha}`, readText(md));
  if (count !== 1) return ["合同 Identity 里找不到唯一的“- base_sha:”行"];
  writeText(md, updated, false);
  return deps.revalidateContract(hub, ts, deps);
}

/**
 * KERNEL_PYTEST 的 --collect-only：标准输出与标准错误合进同一个文件（Python 的 stderr=STDOUT），stdin 接空设备，600 秒时限，
 * 超时照 subprocess.run 报 TimeoutExpired。交回（退出码，utf-8 加 replace 解码的输出）。
 */
async function collectOnly(workspace: string, file: string): Promise<[number, string]> {
  const cmd = [...kernelPytest(), "--collect-only", "-q", file];
  const dir = mkdtempSync(join(tmpdir(), "themis-collect-"));
  const out = join(dir, "output");
  const pytestRoot = join(dir, "pytest-root");
  mkdirSync(pytestRoot, { recursive: true });
  try {
    const result = await runSupervised(cmd, {
      cwd: workspace, env: [...kernelPytestEnv(pytestRoot, workspace)], stdout: { path: out, how: "create-new" }, stderr: "stdout", timeout: 600, grace: 0, handleSignals: false,
    });
    if (result.timed_out) throw new PyCrash("TimeoutExpired", `Command '${pyReprValue(cmd)}' timed out after 600 seconds`); // str(TimeoutExpired)
    if (result.spawn_error !== null) throw new PyCrash("OSError", result.spawn_error);
    return [result.exit_code as number, pyDecodeUtf8Replace(readFileSync(out))];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * 门禁端只能新增 tests/test_gate_<t>_baseline.py；内核提交、挂引用、改合同 base_sha、跑 baseline。
 * 第 241 轮 + T109 B7：output 给了就完成收集节点精确划分、源码禁令扫描、基线短路/用法错判定与静态+动态哨兵双验；
 * output === null（直接调用的旧用例）走原路径。
 */
export async function acceptGatePre(hub: Hub, ts: PyDict, workspace: string, deps: ContractDeps = REAL_DEPS, output: PyValue = null,
  positiveDeps: PositiveDeps = REAL_GATE_POST_DEPS): Promise<string[]> {
  const changes = workspaceStatus(workspace);
  const expected = gateFile(ts, "baseline");
  if (!changes.length) return [`门禁草稿 worktree 里没有新增文件：要新增 ${expected}`];
  // 第 241 轮：工作目录根下的正例补丁也可以新增（positive_patch_file），它不进仓库，内核核验时存档
  const bad = changes.filter(([status, path]) => status !== "??" || (path !== expected && path !== POSITIVE_PATCH_FILE)).map(([, path]) => path);
  if (bad.length) return [`只能新增 ${expected}，不能改动别的文件：${bad.slice(0, 8).join(", ")}`];
  if (!isFileAt(purePathStr(workspace, expected))) return [`门禁草稿 worktree 里没有新增文件：要新增 ${expected}`];
  if (output !== null) {
    const surfaceProblems = gatePreSurfaceProblems(hub, ts, output);
    if (surfaceProblems.length) return surfaceProblems;
  }
  // 基准测试要“收集得到、在断言上失败”：语法错误或模块级导入失败的测试在基线上也是失败，不先挡下就会被当成合格的基准锁进禁改路径
  const [collected, collectOut] = await collectOnly(workspace, expected);
  if (collected !== 0) {
    return [`${expected} 收集失败（pytest --collect-only 退出码 ${collected}：语法错误、模块级导入失败或没有用例；被测的新符号要在用例函数里再 import）：${LF}`
      + tail(collectOut, 15n)];
  }
  let gateFields: GatePreFieldsValidation | null = null;
  if (output !== null) { // 第 241 轮（候选 #126 想法②）+ T109 B7：提交前先校验字段划分、补丁格式与源码禁令
    const collectedNodes = parseCollectedNodes(collectOut, expected);
    gateFields = validateGatePreFields(hub, ts, workspace, expected, output, collectedNodes);
    if (gateFields.problems.length) return gateFields.problems;
    if (!gateFields.exempt) {
      const banProblems = gateSourceBanProblems(workspace, expected);
      if (banProblems.length) return banProblems;
    }
  }
  const baseHead = pyStrValue(pyItem(ts, "base_head"));
  const hadOracle = ts.has("oracle");
  const prevOracle = hadOracle ? ts.get("oracle") : undefined;
  const gateWsRaw = pyGet(pyItem(ts, "workspaces"), "gate");
  const gateWs = gateWsRaw instanceof Map ? gateWsRaw : null;
  const hadGateCommit = gateWs !== null && gateWs.has("commit");
  const prevGateCommit = hadGateCommit ? gateWs.get("commit") : undefined;

  const prevContract = ts.get("contract");
  let bumpedContractFiles: [string, string] | null = null;
  const hotfix = pyGet(ts, "hotfix");
  const previous = pyGet(pyTruthy(hotfix) ? hotfix : new Map(), "previous_oracle");
  if (pyTruthy(pyGet(pyItem(ts, "contract"), "dispatched"))) {
    const problems = await bumpContractVersion(hub, ts);
    if (problems.length) return problems;
    bumpedContractFiles = contractPaths(hub, ts);
  }
  const ref = `refs/themis/oracle/${pyStrValue(pyItem(ts, "contract_task"))}/v${pyPercentD(pyItem(pyItem(ts, "contract"), "version"))}`;
  const prevRefSha = pyStrip(git(["rev-parse", "--verify", "--quiet", ref], hub.repo, false));

  git(["add", "--", expected], workspace);
  const task = pyItem(ts, "task");
  git(["commit", "-q", "-m", `门禁端基准测试：${pyStrValue(task)}（gate-sonnet，hub）`], workspace);
  const sha = pyStrip(git(["rev-parse", "HEAD"], workspace));
  git(["update-ref", ref, sha], hub.repo);
  dict(pyItem(pyItem(ts, "workspaces"), "gate")).set("commit", sha);
  ts.set("oracle", new Map<string, PyValue>([["sha", sha], ["ref", ref], ["files", [expected]], ["locked", false]]));
  await hub.appendEvent("oracle.committed", [["task", task], ["sha", sha], ["ref", ref]]);
  if (pyTruthy(previous)) { // 热修补：把测试差异留给重做的一审（审核端只看这一份差异）
    const diff = git(["diff", previous as string, sha, "--", expected], hub.repo);
    const evidence = purePathStr(hub.taskDir(`${pyStrValue(task)}-3-gate-pre`), "evidence");
    mkdirSync(evidence, { recursive: true });
    const diffPath = purePathStr(evidence, `hotfix-${utcCompact()}.diff`);
    writeText(diffPath, diff, false);
    const oracle = dict(pyItem(ts, "oracle"));
    oracle.set("hotfix_diff", relative(diffPath, hub.repo));
    oracle.set("hotfix_from", previous);
  }
  let problems = await setContractBase(hub, ts, sha, deps);
  if (problems.length) return problems;
  const owner = pyGet(ts, "owner_rework");
  const rework = pyGet(pyTruthy(owner) ? owner : new Map(), "suffix");
  if (typeof rework === "string" && STAGE_ORDER.slice(0, STAGE_ORDER.indexOf("3-gate-pre")).includes(rework)) {
    // 第 164 轮（候选 #12）：站主已经要求更早的阶段返工，它重新交付时这份交付连同基准测试一起作废、门禁照新的上游重交，
    // 这一遍基线检查的结果用不上（T027、T038 都在车道里白排了一遍，协调人要等它跑完才收得到站主的信）。照收、不锁，重交时再跑
    dict(pyItem(ts, "oracle")).set("baseline_deferred", rework);
    await hub.appendEvent("oracle.baseline_deferred", [["task", task], ["suffix", rework]]);
    return [];
  }
  const [code, out] = await checkedInLane(hub, ts, "基线检查", ["baseline", pyItem(pyItem(ts, "contract"), "key") as string], checksSeconds(hub, ts, 1800),
    (text) => baselineMismatches(hub, text), deps.runPd, deps);
  dict(pyItem(ts, "oracle")).set("baseline_exit", BigInt(code));
  dict(pyItem(ts, "oracle")).set("baseline_tail", tail(out, 20n));
  if (code !== 0) return [`baseline 不符合预期（基准测试应在基线上失败，其余检查按合同）：${LF}${tail(out, 20n)}`];
  problems = hollowBaselineProblems(hub, out, expected);
  if (problems.length) return problems;

  const rollbackAfterCommit = async (): Promise<void> => {
    if (hadOracle && prevOracle !== undefined) ts.set("oracle", prevOracle);
    else ts.delete("oracle");
    if (gateWs !== null) {
      if (hadGateCommit && prevGateCommit !== undefined) gateWs.set("commit", prevGateCommit);
      else gateWs.delete("commit");
    }
    if (prevRefSha) git(["update-ref", ref, prevRefSha], hub.repo, false);
    else git(["update-ref", "-d", ref], hub.repo, false);
    if (bumpedContractFiles !== null && prevContract !== undefined) {
      for (const filePath of bumpedContractFiles) rmSync(filePath, { force: true });
      ts.set("contract", prevContract);
    } else {
      await setContractBase(hub, ts, baseHead, deps);
    }
    git(["reset", "-q", "--mixed", baseHead], workspace, false);
  };

  let positive: PyDict | null = null;
  if (gateFields !== null && !gateFields.exempt) {
    const baselineLog = readBaselineGateLog(hub, out, expected);
    const usageErr = detectBaselineUsageError(baselineLog);
    if (usageErr !== null) {
      await rollbackAfterCommit();
      return [`基准测试在基线运行中触发探针用法错误（零容忍）：${usageErr}`];
    }
    const shortCircuit = detectBaselineShortCircuits(baselineLog, gateFields.dynamicTests);
    const needPatch = gateFields.staticTests.length > 0 || shortCircuit.shortCircuited;
    if (needPatch && !gateFields.hasPatch) {
      await rollbackAfterCommit();
      return [
        `基准测试在基线上因模块/文件未建或子探针未达业务断言而短路（${shortCircuit.excerpt || "动态探针基线短路"}），`
        + "必须同时提供工作目录根下的 positive.patch（静态正例 + 动态哨兵空壳桩）证明探针自身无语法/导入错误且能到达真实业务值断言",
      ];
    }
    const record: PyDict = new Map<string, PyValue>([["tests", gateFields.staticTests]]);
    if (gateFields.dynamicTests.length) record.set("dynamic_tests", gateFields.dynamicTests);
    if (gateFields.hasPatch) {
      let scopeProblems: string[];
      let positiveProblems: string[];
      try {
        const patchPath = purePathStr(workspace, POSITIVE_PATCH_FILE);
        scopeProblems = patchScopeProblems(hub, ts, patchPath);
        if (scopeProblems.length) {
          await rollbackAfterCommit();
          return scopeProblems;
        }
        const patchText = isFileAt(patchPath) ? pyDecodeUtf8Replace(readFileSync(patchPath)) : "";
        const inventedProblems = checkStubPatchInventedExports(hub, ts, patchText);
        if (inventedProblems.length) {
          await rollbackAfterCommit();
          return inventedProblems;
        }
        positiveProblems = await positiveRun(
          hub, ts, workspace, expected, gateFields.staticTests, record, positiveDeps, gateFields.dynamicTests,
        );
      } catch (error) {
        await rollbackAfterCommit();
        throw error;
      }
      if (positiveProblems.length) {
        await rollbackAfterCommit();
        return positiveProblems;
      }
    }
    ts.set("positive_gate", true);
    positive = record;
    await hub.appendEvent("gate.positive", [
      ["task", task],
      ["tests", BigInt(gateFields.staticTests.length)],
      ["dynamic_tests", BigInt(gateFields.dynamicTests.length)],
      ["patch", record.get("patch") ?? null],
    ]);
  }
  if (positive !== null) dict(pyItem(ts, "oracle")).set("positive", positive);

  dict(pyItem(ts, "oracle")).set("locked", true);
  // C3: 基线测试计数采集（只读落盘，零子进程）
  try {
    const contractJsonPath = contractPaths(hub, ts)[1];
    if (existsSync(contractJsonPath)) {
      const contractJson = loads(readFileSync(contractJsonPath, "utf8"));
      if (contractJson instanceof Map) {
        const taskIdFromJson = contractJson.get("task_id");
        const taskId = (typeof taskIdFromJson === "string" && taskIdFromJson.length > 0)
          ? taskIdFromJson
          : pyStrValue(pyItem(ts, "contract_task"));
        const baselineRoot = purePathStr(hub.repo, ".agent", "runs", taskId, "baseline");
        if (existsSync(baselineRoot) && statSync(baselineRoot).isDirectory()) {
          const entries = readdirSync(baselineRoot);
          let bestDir: string | null = null;
          let bestVal = BigInt(-1);
          for (const entry of entries) {
            if (!/^[0-9]{2,}$/.test(entry)) continue;
            const fullPath = join(baselineRoot, entry);
            try {
              if (!statSync(fullPath).isDirectory()) continue;
            } catch {
              continue;
            }
            const val = BigInt(entry);
            if (val > bestVal) {
              bestVal = val;
              bestDir = fullPath;
            }
          }
          if (bestDir !== null) {
            const checksJsonPath = join(bestDir, "checks.json");
            if (existsSync(checksJsonPath)) {
              const counts = collectBaselinePassCounts(contractJson, checksJsonPath);
              if (counts.size > 0) {
                dict(pyItem(ts, "oracle")).set("baseline_test_counts", counts);
              }
            }
          }
        }
      }
    }
  } catch {
    // 静默跳过：合同 JSON 不可解析或路径不存在时不写 baseline_test_counts
  }
  dict(pyItem(ts, "contract")).set("sha256", contractDigest(hub, ts));
  if (pyTruthy(pyGet(ts, "hotfix"))) {
    if (!ts.has("hotfixes")) ts.set("hotfixes", []);
    const hotfixes = pyItem(ts, "hotfixes") as PyValue[];
    const record = new Map(dict(pyItem(ts, "hotfix")));
    ts.delete("hotfix");
    record.set("oracle", sha);
    record.set("contract", pyItem(pyItem(ts, "contract"), "key"));
    hotfixes.push(record);
  }
  return [];
}
