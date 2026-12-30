// 回合的输入（迁移第 ⑤d 片）：kit_hub.py 的 render_template、role_prompt、engineering_rules、transitional_section、external_facts_section、
// input_path、turn_prompt、letter_from_output，加上 turn_prompt 合同端那一段用到的 regression_gates、next_contract_version、budget_usage
// （⑤e 复用）。文字逐字节照 Python；parts 照 Python 收原值，最后的 join 对不是字符串的照样报 TypeError。
// 读模板目录、内核仓库的两处带一个缺省取内核目录的参数：契约两边设同一个值来比（Python 那边在探针里改模块的全局）。
import { type Stats, lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readText, sleepSync } from "@themis/base/fsutil";
import { PyCrash, pyGet, pyIntOf, pyItem, pyIter, pyJoin, pyJoinStrings, pyLenValue, pyPercentD, pyPlus, pyRepr, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { abspath, purePathName, purePathRelativePosix, purePathStr, relpath } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pySplitlines, pyStrip } from "@themis/base/pyre";
import { FLAG_MULTILINE, compilePy } from "@themis/base/pyregex";
import { pyEq } from "@themis/base/pyvalue";
import { budgetUsage as dispatcherBudgetUsage } from "@themis/dispatcher/prepare";
import { Repo } from "@themis/dispatcher/repo";
import { globPaths } from "@themis/dispatcher/instruction";
import { comparePaths, stripChars } from "./audit.ts";
import {
  BUDGET_STOP_ADVICE, CLEAN_REBOOT_REWORK_THRESHOLD, CONTRACT_EXECUTOR_LINE, COORDINATOR, DEPENDENCY_DIRS, ENGINEERING_HEADING, ENGINEERING_ROLES, EXIT_BLOCKED, FIELDS, GATE_COMPAT_NOTE, GATE_CONTRACT_CHECKS_EXTRA_OUTPUT, GATE_PITFALLS, HANDOFF_FIELD,
  INPUTS_INDEX, MIN_ATTEMPTS_LEFT, OUTPUT_SPECS, QUIZS_CONTRACT_NOTE, ROLE_EXTRA_OUTPUT, ROSTER, type RosterSpec, SNAPSHOT_MANIFEST_LIMIT, STAGE_ORDER,
  TEMPLATE_READ_TRIES, VERDICT_FIELDS, QUIZS_WORKTREE_NOTE, VITEST_WORKERS_NOTE,
} from "./constants.ts";

const READ_TOOL_NAMES: readonly string[] = ["fs_read", "fs_list", "fs_search", "read", "grep", "find", "ls"];
import { HubError } from "./errors.ts";
import { KERNEL_ROOT, TEMPLATE_DIR, git, workspaceChanges } from "./kernel.ts";
import { stageOf } from "./letters.ts";
import type { Hub } from "./mailbox.ts";
import { executorLine, hubBindings } from "./bindings.ts";
import { effectiveSpec } from "./quizs.ts";
import { allowSelfModifyOf, gateFile, gatePattern, gatePostModeOf, stageStatusTable, tierOf, upstreamNotes } from "./taskstate.ts";
import { analyzeExecConvergence, formatUnfinishedDodMapLines } from "./tombstone.ts";
import { auditDodEvidenceMap } from "./dod-evidence.ts";

const BS = String.fromCharCode(92);
const TAB = String.fromCharCode(9);
const SEP = process.platform === "win32" ? String.fromCharCode(92) : "/";
const LF = String.fromCharCode(10);
const DQ = String.fromCharCode(34);
const BT = String.fromCharCode(96);
const or = (value: PyValue | undefined, fallback: PyValue): PyValue => (pyTruthy(value) ? (value as PyValue) : fallback);

/** ROSTER[agent]：没有这个工人照 Python 报 KeyError。 */
function rosterSpec(agent: string): RosterSpec {
  if (!Object.hasOwn(ROSTER, agent)) throw new PyCrash("KeyError", pyRepr(agent));
  return ROSTER[agent] as RosterSpec;
}

// --- 模板与角色提示词 ----------------------------------------------------------------------------------------------

const ROLE_BLOCK = new RegExp(`<!-- 角色:([a-z]+) -->${LF}(.*?)<!-- /角色 -->${LF}?`, "gsu");

/** 代入占位符；给了 role 时只保留这个角色的职责段（<!-- 角色:x -->…<!-- /角色 -->）。模板读到空文件时隔 0.2 秒重读，最多 TEMPLATE_READ_TRIES 次（第 26 轮）。 */
export function renderTemplate(name: string, values: readonly (readonly [string, string])[], role: string | null = null, templateDir = TEMPLATE_DIR): string {
  const path = purePathStr(templateDir, name);
  let text = readText(path);
  for (let attempt = 0; attempt < TEMPLATE_READ_TRIES; attempt += 1) {
    if (text) break;
    sleepSync(200);
    text = readText(path);
  }
  if (!text) throw new HubError(`找不到提示词模板：${path}`);
  if (role !== null) text = text.replace(ROLE_BLOCK, (_whole, who: string, body: string) => (who === role ? body : ""));
  for (const [key, value] of values) text = text.split(`{{${key}}}`).join(value);
  return text;
}

export function rolePrompt(agent: string, templateDir = TEMPLATE_DIR, kernelRoot = KERNEL_ROOT): string {
  const spec = rosterSpec(agent);
  const values: [string, string][] = [["名字", agent], ["角色", spec.label], ["协调人", COORDINATOR], ["仓库", "ThemisTally"]];
  if (agent === COORDINATOR) return renderTemplate("coordinator.md", values, null, templateDir);
  const prompt = renderTemplate("worker.md", values, spec.role, templateDir);
  return ENGINEERING_ROLES.includes(spec.role) ? `${prompt}${LF}${engineeringRules(kernelRoot)}${LF}` : prompt;
}

/** AGENTS.md 里“通用工程要求”一节，取内核仓库已提交的版本；切不出来（标题改了名）就报错交给站主，不悄悄少一节规则。 */
export function engineeringRules(kernelRoot = KERNEL_ROOT): string {
  const text = git(["show", "HEAD:AGENTS.md"], kernelRoot, false);
  const start = text.indexOf(`${ENGINEERING_HEADING}${LF}`);
  if (start < 0) {
    throw new HubError(`已提交的 AGENTS.md 里找不到“${ENGINEERING_HEADING.slice(3)}”一节，合同端、门禁端、审核端的提示词要拼它：标题改了名就同步改`
      + " kit_hub.ENGINEERING_HEADING", EXIT_BLOCKED);
  }
  const end = text.indexOf(`${LF}## `, start + 1);
  return pyStrip(text.slice(start, end >= 0 ? end : text.length));
}

// --- 规划端看的过渡断言 ----------------------------------------------------------------------------------------------

/** 门禁测试里的过渡断言（TRANSITIONAL_RE）：pyregex 不记组，用例名与说明行从整段匹配里取（transitionalParts）。 */
const TRANSITIONAL = compilePy(
  `^[ ${BS}t]*def (test_transitional_${BS}w+)${BS}([^)]*${BS})[^:${BS}n]*:[ ${BS}t]*(?:${BS}n[ ${BS}t]*[rRuU]?(?:${DQ.repeat(3)}|''')([^${BS}n]*))?`,
  FLAG_MULTILINE,
);

/**
 * 前端测试里的过渡用例（FRONTEND_TRANSITIONAL_RE，迁移计划 E6）：原式的反向引用按三种引号展开成三支，分支里的“不是开引号的字符”
 * 写成“不是这个引号、也不是换行”（原式的点号不跨行）。前缀里没有引号，整段匹配里的第一个引号就是开引号，标题是它之后到末尾闭引号之前。
 */
const FRONTEND_TRANSITIONAL = compilePy(
  `^[ ${BS}t]*(?:describe|it|test)(?:${BS}.${BS}w+)*${BS}(${BS}s*(?:${[DQ, "'", BT].map((quote) => `${quote}[^${quote}${BS}n]*（过渡）[^${quote}${BS}n]*${quote}`).join("|")})`,
  FLAG_MULTILINE,
);

/** 一处 TRANSITIONAL 匹配的（用例名，说明行）：参数表里没有右括号，冒号在它之后的同一行；说明行可有可无。 */
function transitionalParts(whole: string): [string, string | null] {
  const name = whole.slice(whole.indexOf("def ") + 4, whole.indexOf("("));
  const close = whole.indexOf(")");
  const rest = skipBlanks(whole.slice(whole.indexOf(":", close) + 1));
  if (!rest.startsWith(LF)) return [name, null];
  const line = skipBlanks(rest.slice(1));
  const quoted = "rRuU".includes(line[0] as string) && (line[1] === DQ || line[1] === "'") ? line.slice(1) : line;
  return [name, quoted.slice(3)];
}

/** 规划端要看到仓库里现有的过渡断言（第 8 轮）与前端测试里标题带“（过渡）”的用例（第 121 轮）。 */
export function transitionalSection(workspace: string): string[] {
  const gate: string[] = [];
  for (const path of globPaths(purePathStr(workspace, "tests"), ["test_gate_*.py"]).sort(comparePaths)) {
    for (const match of TRANSITIONAL.finditer(readText(path))) {
      const [name, doc] = transitionalParts(match.group);
      const note = pyStrip(stripChars(pyStrip(doc ?? ""), `${DQ}'`)) || "（没有说明）";
      gate.push("- " + BT + `${purePathRelativePosix(path, workspace)}::${name}` + BT + `：${note}`);
    }
  }
  const frontend: string[] = [];
  const tests = purePathStr(workspace, "desktop", "web", "tests");
  for (const path of rglob(tests, "*.test.ts*")) {
    const text = readText(path);
    const points = Array.from(text);
    for (const match of FRONTEND_TRANSITIONAL.finditer(text)) {
      const line = points.slice(0, match.start).filter((char) => char === LF).length + 1;
      const title = match.group.slice(firstQuote(match.group) + 1, -1);
      frontend.push("- " + BT + `${purePathRelativePosix(path, workspace)}:${line}` + BT + `：${title}`);
    }
  }
  const lines: string[] = [];
  if (gate.length) {
    lines.push("", "## 仓库里现有的过渡断言（门禁测试里只在当时那一片成立的断言）", "", ...gate,
      "- 本任务会推翻其中哪几条，写进 report，并在信的“需协调人决定”里列出：站主在开工合同端之前退役它们。");
  }
  if (frontend.length) {
    lines.push("", "## 前端测试里的过渡用例（describe、it 的标题带“（过渡）”）", "", ...frontend,
      "- 本任务会推翻其中哪几条，写进 report：那几个测试文件要写进合同的允许修改范围，由执行端照新行为改。");
  }
  return lines;
}

/** 去掉开头的空格与制表符（TRANSITIONAL_RE 里“零个或多个空格、制表符”那一段）。 */
function skipBlanks(text: string): string {
  let index = 0;
  while (text[index] === " " || text[index] === TAB) index += 1;
  return text.slice(index);
}

function firstQuote(text: string): number {
  const found = [DQ, "'", BT].map((quote) => text.indexOf(quote)).filter((index) => index >= 0);
  return Math.min(...found);
}

/**
 * root.is_dir() 时的 sorted(root.rglob(pattern))（Python 3.12）：每一层目录都按 pattern 匹配名字；往下走照 Path.walk(follow_symlinks=False)，
 * 不进符号链接（联接 Python 当目录走、lstat 当链接，测试目录里不会有）。
 */
function rglob(root: string, pattern: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    found.push(...globPaths(dir, [pattern]));
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const child = join(dir, name);
      if (lstatOrNull(child)?.isDirectory()) walk(child);
    }
  };
  if (statOrNull(root)?.isDirectory()) walk(root);
  return found.sort(comparePaths);
}

function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function statOrNull(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

// --- 回合输入的各节 ----------------------------------------------------------------------------------------------

export function externalFactsSection(ts: PyDict): string[] {
  const record = pyGet(ts, "external_facts");
  if (!pyTruthy(record)) return [];
  const lines = ["", "## 规划依赖的仓库外事实（内核记录）", ""];
  for (const item of pyIter(or(pyGet(record, "items"), []))) {
    lines.push(`- ${pyStrValue(pyGet(item, "fact"))}（出处：${pyStrValue(or(pyGet(item, "source"), "未写"))}）—— ${pyStrValue(pyGet(item, "verified"))}`);
  }
  if (!pyTruthy(pyGet(record, "items"))) lines.push("- 规划端声明没有仓库外事实");
  if (pyTruthy(pyGet(record, "checked_at"))) {
    lines.push(`- 其中没核实的 ${pyLenValue(or(pyGet(record, "checked"), []))} 条，站主已在 ${pyStrValue(pyGet(record, "checked_msg"))} 的回复里核实：以那封回复为准`);
  }
  lines.push("- 合同只能把核实过的当事实写；合同依赖、却不在这张表里的仓库外事实，一审退回规划端。");
  return lines;
}

/** 主工作区里的一个路径，在输入目录里对应的那一份（第 88 轮）；没有输入目录、不在仓库里或不在同一个盘时原样。 */
export function inputPath(hub: Hub, inputs: string | null, path: PyValue): string {
  const text = pyStrValue(path);
  if (inputs === null || !text) return text;
  let rel: string;
  try {
    rel = relpath(abspath(text), abspath(hub.repo));
  } catch {
    return text;
  }
  return rel === ".." || rel.startsWith(`..${SEP}`) ? text : purePathStr(inputs, rel);
}

/** 主工作区里的一个路径在 quizs 快照里的写法（第 137 轮）：相对仓库、正斜杠；不在仓库里或不在同一个盘时原样。 */
export function snapshotPath(hub: Hub, path: PyValue): string {
  const text = pyStrValue(path);
  let rel: string;
  try {
    rel = relpath(abspath(text), abspath(hub.repo));
  } catch {
    return text;
  }
  return !text || rel === ".." || rel.startsWith(`..${SEP}`) ? text : rel.split(SEP).join("/");
}

/** 任务基线上先前各片留下的门禁基准测试（第 14 轮）。 */
const GATE_BASELINE = compilePy(`^tests/test_gate_t${BS}d+_baseline${BS}.py$`);

export function regressionGates(hub: Hub, ts: PyDict): string[] {
  const listing = git(["ls-tree", "-r", "--name-only", pyStrValue(pyItem(ts, "base_head")), "--", "tests"], hub.repo, false);
  const own = gateFile(ts, "baseline");
  return pySplitlines(listing).filter((path) => GATE_BASELINE.match(path) !== null && path !== own).sort(cmpCodePoints);
}

/** 全量回归里每份门禁基准给的时限（第 177 轮）：每份各跑一遍整套前端测试与几次探针，11-16 实测一份 35–41 秒。 */
export const REGRESSION_SECONDS_PER_GATE = 60;

/**
 * 全量回归检查的时限（第 177 轮）：每份门禁基准 60 秒，不少于 1800 秒。此前一律写 1800 秒：T045 的 45 份门禁基准在基线上跑了 1575 秒、attempt-001
 * 跑了 1707 秒，attempt-002 两次都跑到 97% 被掐断，没有一条红用例。
 */
export function regressionSeconds(gates: number): number {
  return Math.max(1800, REGRESSION_SECONDS_PER_GATE * gates);
}

/** 合同端下一份合同的版本号，以及是不是原号重写（第 17 轮）：没派遣、也没通过核验的草稿原号重写。 */
export function nextContractVersion(ts: PyDict): [bigint, boolean] {
  const current = pyItem(ts, "contract");
  if (pyTruthy(pyGet(current, "version")) && !pyTruthy(pyGet(current, "dispatched")) && !pyTruthy(pyGet(current, "validated"))) {
    return [pyIntOf(pyItem(current, "version")), true];
  }
  return [pyIntOf(pyGet(current, "version", 0n)) + 1n, false];
}

/** 调度器按 task_id 累计各合同版本已领取的 attempt 与墙钟（只看 runs/<任务号>）。 */
export function budgetUsage(hub: Hub, ts: PyDict): { attempts_started: number; wall_seconds_used: number } {
  return dispatcherBudgetUsage(new Repo(hub.repo), pyStrValue(pyItem(ts, "contract_task")));
}

// --- 本回合输入 ------------------------------------------------------------------------------------------------

/**
 * 第 229 轮：kit_hub 的 budget_stop_lines。上一回合撞上这一回合的预算（时限、命令输出）中断，阶段重做时附在输入里：停在哪里、用了多少；会改文件的
 * 岗位另附工作区里已有的改动（战后门禁不算 applyCandidate 记下的 baseline_status 里本来就有的文件），叫它接着做。
 */
function budgetStopLines(ts: PyDict, suffix: string, spec: RosterSpec, workspace: string, stop: PyValue): string[] {
  const lines = ["", "## 上一回合撞上预算中断（内核）", "",
    `- 上一回合（${pyStrValue(pyGet(stop, "turn"))}）${pyStrValue(pyGet(stop, "reason"))}，什么也没交出。`, `- 用量：${pyStrValue(pyGet(stop, "usage"))}。`];
  if ((spec.tools ?? []).every((tool) => READ_TOOL_NAMES.includes(tool))) {
    lines.push("- 这个岗位不改文件：只读要用的文件与段落，不要重读整份大文件（用 fs_list / fs_search 定位、再用 fs_read 按行区间读），读够了就写入 draft/ 并调用 mail_send 交差。");
  } else {
    let skip = new Set<string>();
    if (suffix === "6-gate-post") { // 候选补丁带来的改动在 applyCandidate 记下的 baseline_status 里（取记录的写法同 whitebox_seeded）
      const runDir = pyStrValue(or(pyGet(pyItem(ts, "exec"), "run_dir"), "."));
      const record = or(pyGet(pyItem(ts, "workspaces"), `post-${purePathName(runDir)}`), new Map());
      skip = new Set(pyIter(or(pyGet(record, "baseline_status"), [])).map((item) => pyStrValue((item as PyValue[])[1] ?? null)));
    }
    lines.push(`- 工作区里已有的改动（相对 HEAD，含没跟踪的新文件）：${workspaceChanges(workspace, skip)}。`,
      "- 先看工作区，已改好的不要重做；不要重读整份大文件（用 fs_list / fs_search 定位、再用 fs_read 按行区间读），也不要整份重写文件（用 fs_patch 只改要改的几处）。");
  }
  return [...lines, pyGet(stop, "kind") === "output" ? BUDGET_STOP_ADVICE.output : BUDGET_STOP_ADVICE.timeout];
}

const AFTER_EXCERPT_LIMIT = 1500;

function boundExcerpt(raw: string, limit = AFTER_EXCERPT_LIMIT): string {
  const trimmed = pyStrip(raw);
  if (!trimmed) return "";
  const pts = codePoints(trimmed);
  return pts.length <= limit ? trimmed : `${pts.slice(0, limit - 1).join("")}…`;
}

function loadHubTasksSafe(hub: Hub): PyDict {
  try {
    const stateData = hub.readState();
    const rawTasks = pyGet(stateData, "tasks");
    return rawTasks instanceof Map ? rawTasks : new Map();
  } catch {
    return new Map();
  }
}

/** IT-06：收集 --after 前置依赖任务的标题、状态、合同键、下游须知与最终报告有界摘要（<= 1500 字符）。 */
export function afterTaskSummaries(hub: Hub, ts: PyDict, tasks: PyDict): string[] {
  const rawDeps = pyTruthy(pyGet(ts, "after_deps")) ? pyGet(ts, "after_deps") : pyGet(ts, "after");
  if (!pyTruthy(rawDeps)) return [];
  const depIds = [...new Set(pyIter(rawDeps).map(pyStrValue).filter(Boolean))];
  if (!depIds.length) return [];
  const lines: string[] = [];
  for (const depId of depIds) {
    const depTs = tasks instanceof Map ? tasks.get(depId) : undefined;
    if (!(depTs instanceof Map)) {
      lines.push(`### ${depId}（未在主任务状态中找到记录）`);
      continue;
    }
    const title = pyStrValue(or(pyGet(depTs, "title"), "（无标题）"));
    const status = pyStrValue(or(pyGet(depTs, "status"), "unknown"));
    const contractKey = pyGet(or(pyGet(depTs, "contract"), new Map()), "key");
    const depNotes: string[] = [];
    const depStages = pyGet(depTs, "stages");
    if (depStages instanceof Map) {
      for (const s of STAGE_ORDER) {
        const rec = depStages.get(s);
        if (!(rec instanceof Map)) continue;
        const fields = pyGet(rec, "fields");
        const handoff = fields instanceof Map ? pyGet(fields, HANDOFF_FIELD) : null;
        const handoffText = pyStrip(pyTruthy(handoff) ? pyStrValue(handoff) : "");
        if (handoffText && handoffText !== "无" && handoffText !== "无。") {
          depNotes.push(`${s}：${handoffText}`);
        }
      }
    }
    const rawTaskNotes = pyGet(depTs, "notes");
    if (Array.isArray(rawTaskNotes)) {
      for (const entry of rawTaskNotes) {
        const noteText = entry instanceof Map
          ? pyStrip(pyStrValue(or(pyGet(entry, "text"), "")))
          : typeof entry === "string"
            ? pyStrip(entry)
            : "";
        if (noteText && noteText !== "无" && noteText !== "无。") depNotes.push(noteText);
      }
    }
    let excerpt = "";
    let excerptSource = "";
    const auditPostReport = readText(purePathStr(hub.taskDir(`${depId}-7-audit-post`), "report.md"));
    if (pyStrip(auditPostReport)) {
      excerpt = boundExcerpt(auditPostReport);
      excerptSource = `${depId}-7-audit-post/report.md`;
    }
    if (!excerpt) {
      const execRunDir = pyGet(or(pyGet(depTs, "exec"), new Map()), "run_dir");
      if (typeof execRunDir === "string" && execRunDir) {
        const execSummary = readText(purePathStr(execRunDir, "summary.md"));
        if (pyStrip(execSummary)) {
          excerpt = boundExcerpt(execSummary);
          excerptSource = "5-exec/summary.md";
        }
      }
    }
    if (!excerpt && depStages instanceof Map) {
      const execStage = depStages.get("5-exec");
      const execFields = execStage instanceof Map ? pyGet(execStage, "fields") : null;
      const execFieldSummary = execFields instanceof Map ? pyStrValue(or(pyGet(execFields, "摘要"), "")) : "";
      if (pyStrip(execFieldSummary) && pyStrip(execFieldSummary) !== "无") {
        excerpt = boundExcerpt(execFieldSummary);
        excerptSource = `${depId}-5-exec 摘要`;
      }
    }
    if (!excerpt) {
      const planReport = readText(purePathStr(hub.taskDir(`${depId}-1-plan`), "report.md"));
      if (pyStrip(planReport)) {
        excerpt = boundExcerpt(planReport);
        excerptSource = `${depId}-1-plan/report.md`;
      }
    }
    if (!excerpt) {
      const closedNote = readText(purePathStr(hub.taskDir(depId), "closed-by-owner.md"));
      if (pyStrip(closedNote)) {
        excerpt = boundExcerpt(closedNote);
        excerptSource = `${depId}/closed-by-owner.md`;
      }
    }
    lines.push(`### ${depId}：${title}（状态：${status}）`);
    lines.push(`- 合同：${pyTruthy(contractKey) ? pyStrValue(contractKey) : "无"}`);
    if (depNotes.length > 0) lines.push(`- 下游须知：${depNotes.join("；")}`);
    if (excerpt) lines.push(`- 最终报告摘要（${excerptSource}，≤ ${AFTER_EXCERPT_LIMIT} 字符）：`, "", excerpt);
  }
  return lines;
}

function cleanRebootSection(reworks: bigint, tombstone?: PyValue): string[] {
  const lines = [
    "",
    "## 干净重启（Clean Reboot，内核注入）",
    "",
    `- 本阶段已连续返工 ${reworks} 次，内核已将旧的 \`state.md\` 归档并为你开启全新上下文。`,
    "- 请忽略先前失败尝试中的错误假设与局部修补路径，直接以当前合同、任务书与本封返工信的要求为准，从头干净完成本阶段工作。",
    "- 交付前逐条核对返工信与合同约束，避免沿用前几轮失败的思路。",
  ];
  if (tombstone instanceof Map) {
    const falsified = pyGet(tombstone, "falsified_approaches", []);
    if (Array.isArray(falsified) && falsified.length > 0) {
      lines.push("", "### 已证伪路径（禁止重走）", "");
      for (const item of falsified) {
        if (item instanceof Map) {
          const attempt = pyStrValue(pyGet(item, "attempt", ""));
          const failedCheckId = pyStrValue(pyGet(item, "failed_check_id", ""));
          const whatWasTried = pyStrValue(pyGet(item, "what_was_tried", ""));
          lines.push(`- ${attempt}（${failedCheckId}）：${whatWasTried}`);
        }
      }
    }
    const anchors = pyGet(tombstone, "overlooked_repo_anchors", []);
    if (Array.isArray(anchors) && anchors.length > 0) {
      lines.push("", "### 落笔前必读基线锚点", "");
      for (const item of anchors) {
        if (item instanceof Map) {
          const filePath = pyStrValue(pyGet(item, "file_path", ""));
          const startLine = pyGet(item, "start_line", 0);
          const endLine = pyGet(item, "end_line", 0);
          const relevanceHint = pyStrValue(pyGet(item, "relevance_hint", ""));
          lines.push(`- ${filePath}:L${startLine}-L${endLine}：${relevanceHint}`);
        }
      }
    }
  }
  return lines;
}

export function turnPrompt(
  hub: Hub, ts: PyDict, agent: string, taskId: string, letters: readonly PyValue[], workspace: string,
  error: PyValue = null, inputs: string | null = null, resume: PyValue = null, routingNote: PyValue = null, limit: number | null = null,
  cleanReboot?: boolean,
): string {
  rosterSpec(agent);
  const [listed] = effectiveSpec(agent, Math.floor(Date.now() / 1000), hub.root, hubBindings(hub.repo));
  // 第 241 轮：limit 是这一回合比名册短的时限（秒，当场重交的回合），“本回合时限”一行照它写
  const spec = limit === null ? listed : { ...listed, timeout: Math.min(listed.timeout ?? 1800, limit) };
  // 全部岗位统一运行在 Quizs Broker v2 上，主工作区的路径统一写成相对仓库的 POSIX 路径
  const shown = (path: PyValue): string => (inputs !== null ? snapshotPath(hub, path) : inputPath(hub, inputs, path));
  const role = spec.role;
  const taskDir = hub.taskDir(taskId);
  const parts: PyValue[] = ["# 本回合输入（内核）", "",
    `- 你：${agent}（${spec.label}）`,
    `- 主任务：${pyStrValue(pyItem(ts, "task"))} ${pyStrValue(pyItem(ts, "title"))}`,
    `- 本回合的任务：${taskId}`,
    `- 工作目录：${purePathStr(workspace)}`, // 照 str(Path)：调用方传的路径没规整也一样
    inputs !== null
      ? `- 只读输入目录：内核这一回合复制的信箱、合同与执行证据，照相对仓库的原样摆放在 \`inputs/\` 下。用 \`fs_read\` / \`fs_list\` / \`fs_search\` 读或检索 \`inputs/<相对仓库路径>\`（例如 \`inputs/.agent/...\`），不能修改；工作区文件用 \`fs_read\` / \`fs_list\` / \`fs_search\` 读或检索 \`src/<相对路径>\`（依赖目录 ${DEPENDENCY_DIRS.map((dep) => purePathStr(hub.repo, dep)).join("、")} 只读），草稿产物写入 \`draft/<文件名>\``
      : `- 仓库主工作区（只读参考）：${hub.repo}（工作区文件用 \`fs_read\` / \`fs_list\` / \`fs_search\` 读或检索 \`src/<相对路径>\`，草稿产物写入 \`draft/<文件名>\`）`,
    `- 你的 state.md：${shown(purePathStr(taskDir, "state.md"))}`,
    `- 你的 report.md：${shown(purePathStr(taskDir, "report.md"))}（内核按你的输出写）`];
  if (spec.timeout) {
    // 第 53 轮：T011 的门禁端把 40 分钟都花在调查上，只改了一处就超时
    parts.push(`- 本回合时限：${Math.floor(spec.timeout / 60)} 分钟。到点整个回合作废、什么也交不出：先把能确定的做完并交付，没做完的写进交付信，不要把时间耗在调查上`);
  }
  const suffix = stageOf(taskId)[1];
  const stages = pyGet(ts, "stages", new Map());
  const hasStage = suffix !== null && stages instanceof Map && stages.has(suffix);
  const stage = (): PyValue => pyItem(pyItem(ts, "stages"), suffix as string);
  if (hasStage && pyTruthy(pyGet(stage(), "timed_out"))) {
    parts.push("", "## 上一回合超时作废", "", "- 上一回合跑满时限，什么也没交出。" + (spec.workspace === "stage"
      ? "工作目录里它留下的改动还在：先 " + BT + "git status" + BT + "、" + BT + "git diff" + BT + " 看清楚，在上面接着做，不要从头调查。"
      : "这一回合先把确定的部分交出来，不要从头调查。"));
  }
  const stop = hasStage ? pyGet(stage(), "budget_stop") : null;
  if (pyTruthy(stop)) parts.push(...budgetStopLines(ts, suffix as string, spec, workspace, stop)); // 第 229 轮：上一回合撞上这一回合的预算中断
  const owner = hasStage ? pyGet(stage(), "owner_text") : null;
  if (pyTruthy(owner)) {
    // 第 54 轮：站主指定的返工，门禁端要看到站主的原话
    parts.push("", "## 站主的原话（站主指定的返工，内核原样转交；与任务书不一致时以这里为准）", "",
      `站主来信 ${pyStrValue(pyItem(owner, "msg"))}：`, "", pyStrValue(pyItem(owner, "text")));
  }
  if (pyTruthy(error)) parts.push("", "## 上一次输出没有通过内核校验，请改正后重新交出", "", error);
  if (pyTruthy(resume) && pyTruthy(pyGet(resume, "routing")) && role === "coordinator") {
    // 第 112 轮：被收掉的是内核代办，不是你的回合
    parts.push("", "## 这一批信接着办（内核）", "",
      "- 上一次是内核在代办这批信，做到一半 hub 被收掉了：已经投出去的看下面的主任务状态表，重发的开工、返工内核不收，也不算你出错。");
  } else if (pyTruthy(resume) && pyTruthy(pyGet(resume, "session")) && role === "coordinator") {
    parts.push("", "## 这一回合接着做（内核）", "",
      `- 你上一回合（${pyStrValue(pyItem(resume, "turn"))}）的输出内核收到了，投递做到一半 hub 被系统收掉了。`,
      "- 照原样再交一次。已经投递的信看下面的主任务状态表，不要重发（重发的开工、返工内核不收，也不算你出错）。");
  } else if (pyTruthy(resume) && pyTruthy(pyGet(resume, "session"))) {
    parts.push("", "## 这一回合接着做（内核）", "",
      `- 你上一回合（${pyStrValue(pyItem(resume, "turn"))}）的交付内核收到了，核验做到一半 hub 被系统收掉了，交付没有记下来。`,
      "- 会话与工作目录里的文件都在：照原样再交一次，不用重做检查。");
  } else if (pyTruthy(resume)) {
    parts.push("", "## 这一回合接着做（内核）", "",
      "- 上一回合办到一半，hub 被系统收掉了。这是新会话：工作目录里留着上一回合的改动，先看一遍，接着做，做完再交。");
  }
  parts.push("", "## 新信", "", ...(letters.length ? letters : ["（没有新信）"]));
  if (role === "coordinator") coordinatorParts(hub, ts, letters, routingNote, parts, shown, taskDir);
  else workerParts(hub, ts, agent, taskId, workspace, parts, shown);
  if (inputs !== null) parts.push(...snapshotManifest(inputs, false, true, role));
  else parts.push(...roleToolNote(role, spec));
  const draftTools = (spec.tools ?? []).includes("fs_patch") ? "`fs_write` / `fs_patch`" : "`fs_write`";
  parts.push("", "## 交差（写入 draft 产物并调用 mail_send）", "",
    `- 这一回合做完，先把本岗位的草稿产物通过 ${draftTools} 写入 \`draft/\` 根目录：`,
    role === "coordinator"
      ? "  - `draft/coordinator-letters.json`（JSON 数组；每封信必填字符串字段：`to`、`type`（开工/返工/通过/等待/停止/汇报/提问）、`task_id`、`in_reply_to`（所回复 msg-id 或 `\"none\"`）、`摘要`、`提交`、`验证`、`偏离`、`需协调人决定`、`证据`（字符串，不是数组）；`开工`/`返工` 另必填 `brief`；禁止其他多余字段）与 `draft/state.md`（进度断点）"
      : role === "planner"
        ? "  - `draft/report.md`、`draft/state.md`、`draft/external-facts.json`（如有下游须知另写 `draft/downstream-notes.txt`）；可另写 `draft/repo-navigation.json`（JSON 数组，1..15 条，每条含 `nav_id`、`kind`、`file`、`verbatim_anchor`（目标文件内唯一命中的 1..35 行原文，严禁手数行号）、`note`），内核校验唯一命中并自动解算行号，直通合同只读的 `## Repo navigation` 节喂给 `5-exec`"
        : role === "contract"
          ? "  - `draft/report.md`、`draft/state.md`、`draft/contract.md`（若需声明 `surface_policy`、`public_surface`、`gate_compat` 或 `downstream_notes` 另写 `draft/contract-meta.json`）；不要在合同正文中手写 `## Repo navigation`，内核自动继承 `1-plan` 核实过的代码地图并生成只读节；如需剔除超范围规划锚点或补充新锚点，在 `draft/contract-meta.json` 中填写 `omit_plan_nav_ids`（如 `[\"NAV-2\"]`）与 `extra_navigation`（如 `EX-1`），同样只给 `verbatim_anchor`、严禁手数行号，由内核反查行号后合入"
          : role === "gate"
            ? gatePostModeOf(ts) === "contract_checks" && suffix === "6-gate-post"
              ? "  - `draft/report.md`、`draft/state.md`、`draft/gate-post.json`（`contract_checks` 模式无需 `tests/test_gate_<t>_whitebox.py` 或 `mutation-spec.json`）"
              : "  - `draft/report.md`、`draft/state.md`；战前另写 `draft/gate-pre.json`（`static_tests`、`dynamic_tests`、`positive_patch_file`，可选 `gate_pre_status`、`bound_surface_ids`、`signature_gaps`）与工作目录根 `src/positive.patch`（Low IL 沙箱下亦可写 `tmp/positive.patch` 由内核免转录同步）；战后另写 `draft/gate-post.json`（`mutation_spec_file`、`unmutated`、`mutation_meta`、`candidate_defects`）与工作目录根 `src/mutation-spec.json`"
            : role === "audit"
              ? "  - `draft/report.md`、`draft/state.md`、`draft/review.json`（含 `conclusion`、`return_to`、`blockers`，可选 `downstream_notes`、一审 `stub_penetration_matrix` 与 `fanout_review_checks`、终审 `defect_rulings`；`review_schema_v2` 由内核自动打标，工人禁止手写）"
              : "  - `draft/report.md`、`draft/state.md`",
    role === "coordinator"
      ? "- 然后调用 `mail_send`（`to` 填有效目标工人如 `\"exec-step\"` / `\"contract-glm\"` / `\"gate-sonnet\"` / `\"audit-sonnet\"` / `\"planner-opus\"`，禁止自发给 `\"womovie-c8\"`；`kind=\"HANDOFF\"`、`disposition=\"HANDOFF\"` 或 `\"DELIVERED\"`）交差；内核会用岗位 Schema 校验草稿产物，不合时退回并说明原因。"
      : "- 然后调用 `mail_send`（`to=\"womovie-c8\"` 等有效收信人，`kind=\"DELIVERY\"` / `disposition=\"DELIVERED\"` 等）交差；内核会用岗位 Schema 校验草稿产物，不合时退回并说明原因。",
    "- 交差以 `draft/` 产物与 `mail_send` 为准，不在正文中输出孤立 JSON 代码块。", "");
  if (role === "gate" && gatePostModeOf(ts) === "contract_checks" && suffix === "6-gate-post") {
    parts.push(GATE_CONTRACT_CHECKS_EXTRA_OUTPUT);
  } else if (Object.hasOwn(ROLE_EXTRA_OUTPUT, role)) parts.push(ROLE_EXTRA_OUTPUT[role] as string);
  if (role === "gate" && suffix === "3-gate-pre") {
    parts.push("", "## 探针库用法（scripts/hub/gate_probe.py，conftest.py 已注入 sys.path）", "",
      "- 可直接 `from gate_probe import run_capture, run_bun_probe, run_node_test_probe, make_vitest_pipeline`",
      "- Bun 探针：`run_bun_probe(source, cwd=str(TS), timeout=30)` → 返回输出字符串或抛 AssertionError/GateProbeShortCircuitError/GateProbeUsageError",
      "- Node test 探针：`run_node_test_probe(source, cwd=str(REPO_ROOT), timeout=30)` → 同上",
      "- Vitest 探针：`pipeline = make_vitest_pipeline(PROBE_SOURCE)` 然后在用例里 `pipeline.assert_case(\"用例标题子串\")`",
      "- 禁止手搓 `bun:test` 字符串替换，禁止用 `marker_present()` 一类提前跳过",
      "- `[THEMIS:PROBE_USAGE_ERROR]` 零容忍：空源码、误引 bun:test、选择器 0/多匹配",
      "- `[THEMIS:SHORT_CIRCUIT]`：缺模块、缺导出、语法错、0 子用例、超时等主体前短路",
      "- `[THEMIS:BEHAVIORAL_ASSERT_FAIL]` + `__THEMIS_PROBE_RAN__`：进入主体后的真实断言失败",
      "- 动态用例的哨兵桩只返回固定假值（如 `-999` / `\"__STUB__\"`），不抛异常、不写完整算法",
      "- 补丁路径必须都在合同 Scope 的 allowed_modified_files 或 allowed_new_files 里，不得碰 forbidden_paths 或 tests/");
  }
  if (suffix === "1-plan" || suffix === "2-contract") {
    const afterLines = afterTaskSummaries(hub, ts, loadHubTasksSafe(hub));
    if (afterLines.length > 0) parts.push("", "## 前置依赖任务摘要（--after，内核注入）", "", ...afterLines);
  }
  const reworksMap = pyGet(ts, "reworks");
  const stageReworks = suffix !== null && reworksMap instanceof Map ? pyIntOf(pyGet(reworksMap, suffix, 0n)) : 0n;
  const autoCleanReboot = role !== "coordinator"
    && suffix !== null
    && !pyTruthy(pyGet(ts, "hotfix"))
    && stageReworks >= BigInt(CLEAN_REBOOT_REWORK_THRESHOLD)
    && letters.some((letter) => pyStrValue(letter).includes(`${LF}type: 返工${LF}`));
  if (cleanReboot === true || (cleanReboot === undefined && autoCleanReboot)) {
    // T106 P2: 读取阶段墓志铭并传给 cleanRebootSection
    let stageTombstone: PyValue | null = null;
    if (suffix !== null) {
      const stagesMap = pyGet(ts, "stages");
      if (stagesMap instanceof Map) {
        const stageRecord = stagesMap.get(suffix);
        if (stageRecord !== undefined && stageRecord instanceof Map) {
          const tomb = stageRecord.get("tombstone");
          if (tomb !== undefined && tomb !== null) {
            stageTombstone = tomb as PyValue;
          }
        }
      }
    }
    if (stageTombstone !== null) {
      parts.push(...cleanRebootSection(stageReworks > 0n ? stageReworks : BigInt(CLEAN_REBOOT_REWORK_THRESHOLD), stageTombstone));
    } else {
      parts.push(...cleanRebootSection(stageReworks > 0n ? stageReworks : BigInt(CLEAN_REBOOT_REWORK_THRESHOLD)));
    }
  }
  return `${pyJoinStrings(LF, parts)}${LF}`;
}

/** 交差示例：协调人一份；审核端一份；其余岗位用 worker。 */
export function outputSpec(role: string): string {
  return OUTPUT_SPECS[role === "coordinator" ? "coordinator" : role === "audit" ? "audit" : "worker"] as string;
}

/** Quizs Broker v2 回合的只读输入清单与角色工具说明。 */
export function snapshotManifest(inputs: string, _view = false, _live = true, role = "gate"): string[] {
  const index = readText(join(inputs, INPUTS_INDEX));
  if (!index) return [];
  const listing = loads(index);
  const files = pyIter(pyItem(listing, "files"));
  return liveManifest(listing, files, role);
}

function roleToolNote(role: string, spec?: RosterSpec): string[] {
  if (role === "gate") return [...QUIZS_WORKTREE_NOTE];
  if (role === "contract") return [...QUIZS_CONTRACT_NOTE];
  const resolved = spec ?? Object.values(ROSTER).find((entry) => entry.role === role);
  const tools = (resolved?.tools ?? ["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"]).map((tool) => `\`${tool}\``).join("、");
  return [
    "",
    "## 这一回合的工具（Quizs Broker v2）",
    "",
    `- 可用工具：${tools}（无 \`fs_patch\`，无 \`bash_exec\`）。`,
    "- 看文件用 `fs_read`、`fs_list`、`fs_search`（工作区用 `src/<路径>`，只读输入用 `inputs/<路径>`，依赖目录用 `deps/<路径>`；`fs_search` 支持按正则或字面量检索文本与行号，优先用于快速定位）；写产物用 `fs_write` 写入 `draft/<文件名>`，`src/` 一律只读不改。",
    "- 可用 `state_record` 记录进度断点；交差时写入 `draft/` 产物并调用 `mail_send`。",
  ];
}

/** 工作区的只读输入目录清单（Quizs Broker v2），后接本角色的工具说明。 */
function liveManifest(listing: PyValue, files: PyValue[], role = "gate"): string[] {
  const lines = ["", "## 只读输入目录里的文件（内核）", "",
    `- 一共 ${files.length} 个文件${files.length <= SNAPSHOT_MANIFEST_LIMIT ? "，都列在下面" : `，下面列前 ${SNAPSHOT_MANIFEST_LIMIT} 个，别的用 fs_list / fs_search 看 \`inputs/\``}：`
      + "`fs_read` / `fs_search` 用 `inputs/<路径>` 读或检索；工作区自己的文件用 `src/<路径>`。",
    "- 互不依赖的读取放在同一条回复里一起发，不要一条回复只读一个文件。",
    ...files.slice(0, SNAPSHOT_MANIFEST_LIMIT).map((item) => `- inputs/${pyStrValue(pyItem(item, "path"))}（${pyPercentD(pyItem(item, "bytes"))} 字节）`)];
  const skipped = pyItem(listing, "skipped");
  if (pyTruthy(skipped)) lines.push(`- 另有 ${pyLenValue(skipped)} 个文件太大、没有复制进来，名单在 SKIPPED.md（也在只读输入目录里）。`);
  return [...lines, ...roleToolNote(role)];
}

function coordinatorParts(
  hub: Hub, ts: PyDict, letters: readonly PyValue[], routingNote: PyValue, parts: PyValue[], shown: (path: PyValue) => string, taskDir: string,
): void {
  parts.push("", "## 主任务状态（内核）", "", stageStatusTable(ts));
  if (pyTruthy(pyGet(ts, "routed"))) {
    // 第 112 轮：你上一回合之后内核代办的例行流转
    parts.push("", "## 内核代办记录（你上一回合之后）", "", ...pyIter(pyItem(ts, "routed")).map((entry) =>
      `- ${pyStrValue(pyItem(entry, "at"))}：${pyJoin("；", pyItem(entry, "moves"))}（处理了 ${pyJoin("、", pyItem(entry, "letters"))}）`));
  }
  if (pyTruthy(routingNote)) parts.push("", "## 内核没有代办这一批信", "", routingNote);
  const briefPath = purePathStr(hub.taskDir(pyStrValue(pyItem(ts, "task"))), "brief.md");
  const ownerBrief = readText(briefPath);
  if (ownerBrief && letters.some((letter) => pyStrValue(letter).includes(`${LF}type: 任务${LF}`))) {
    parts.push("", `## 站主的任务书（${shown(briefPath)}）`, "", ownerBrief);
  }
  // 第 151 轮：协调人每回合开新会话（第 147 轮），上次留下的断点由内核附上，不用它每回合先去读
  const lastState = readText(purePathStr(taskDir, "state.md"));
  if (lastState) parts.push("", "## 你上次留下的 state.md", "", lastState);

  // T105: 当 exec.gate_claim 为真时，加入 draft/triage-verdict.json 的字段说明与三选一规则
  const exec = pyGet(ts, "exec");
  if (exec instanceof Map && pyTruthy(pyGet(exec, "gate_claim"))) {
    parts.push("", "## 战前门禁异议立案裁决（内核）", "",
      "执行端声称门禁测试有错（exec.gate_claim 为真）。如果你要给 exec-step（5-exec）、gate-sonnet（3-gate-pre）或 contract-glm（2-contract）发返工，",
      "必须先用 fs_read/fs_search 核对当前合同正文与锁定基准测试源码，然后写 draft/triage-verdict.json，格式如下：",
      "",
      "```json",
      "{",
      '  "schema_version": "themis.triage.v1",',
      '  "task_id": "<主任务 ID，如 T105>",',
      '  "decision": "REJECT_GATE_CLAIM | APPROVE_GATE_HOTFIX | REWIND_CONTRACT",',
      '  "normative_contract_quote": "<合同规范正文的精确原文子串>",',
      '  "gate_test_file": "<锁定集合中的门禁测试文件路径>",',
      '  "gate_test_quote": "<锁定提交树中该测试文件的精确原文子串>",',
      '  "adjudication_note": "<裁决依据，限 240 码点、最多 3 非空行、禁代码围栏与 diff>"',
      "}",
      "```",
      "",
      "**三选一规则**：",
      "- `REJECT_GATE_CLAIM`：驳回门禁异议，返工 5-exec（执行端）",
      "- `APPROVE_GATE_HOTFIX`：批准门禁热修补，返工 3-gate-pre（门禁端）",
      "- `REWIND_CONTRACT`：退回合同，返工 2-contract（合同端）",
      "",
      "**引用要求**：",
      "- `normative_contract_quote` 必须是当前规范合同正文的精确原文子串（归一化后至少 8 字符），不得引用动态追加的 Rework/Retry/站主决定日志",
      "- `gate_test_file` 必须在当前锁定的门禁测试集合内（oracle.files 或匹配 gatePattern）",
      "- `gate_test_quote` 必须是锁定提交树中该测试文件的精确原文子串（归一化后至少 8 字符）",
      "",
      "**注意**：",
      "- 只有在 exec.gate_claim 为真且要发这三类返工之一时才必须写 draft/triage-verdict.json",
      "- 给站主发提问或汇报不需要写",
      "- 站主回复清 gate_claim 的最高优先级不变",
      "- 内核核验不通过会以核验信退回且不产生任何状态副作用");
  }

  // T106 P2: 执行端收敛分析（仅在 exec.check_ok === false 且有 run_dir 时）
  if (exec instanceof Map && !pyTruthy(pyGet(exec, "check_ok")) && pyTruthy(pyGet(exec, "run_dir"))) {
    const conv = analyzeExecConvergence(hub, ts);
    const forceTombstone = conv.lastFailureOrigin === "check" && (conv.failedCheckAttempts >= 2 || conv.hasRegression);
    parts.push("", "## 执行端收敛分析（内核）", "",
      `- failedCheckAttempts: ${conv.failedCheckAttempts}`,
      `- identicalToPrevious: ${conv.identicalToPrevious}${conv.identicalToPrevious ? " ⚠️ 死锁：不得继续普通返工，应给合同端返工或给站主提问" : ""}`,
      `- hasRegression: ${conv.hasRegression}`,
      `- regressedCheckIds: ${conv.regressedCheckIds.length > 0 ? conv.regressedCheckIds.join(", ") : "（无）"}`,
      `- strictlyDecreasingFailures: ${conv.strictlyDecreasingFailures}`,
      `- lastFailureOrigin: ${conv.lastFailureOrigin}`,
      "",
      forceTombstone
        ? `- 强制要求 draft/tombstone.json：失败来源为 check 且累计失败 ≥2 或有回归。策略可选 ORACLE_RESET_WITH_TOMBSTONE（断链重置）或 KEEP_REWORK_CHAIN（需严格单调递减且无回归）。`
        : `- 当前不强制 draft/tombstone.json。`,
      "",
      "KEEP_REWORK_CHAIN 的严格收敛门槛：strictlyDecreasingFailures === true 且 hasRegression === false。轨道 A 只许 ORACLE_RESET_WITH_TOMBSTONE。");
  }

  const auditPostRaw = pyGet(ts, "audit_post");
  const auditPostVerdict = auditPostRaw instanceof Map ? pyGet(auditPostRaw, "verdict") : null;
  const execRunDir = exec instanceof Map ? pyGet(exec, "run_dir") : null;
  if (exec instanceof Map && typeof execRunDir === "string" && execRunDir.trim() !== ""
    && (!pyTruthy(pyGet(exec, "check_ok")) || auditPostVerdict === "返工")) {
    try {
      if (statSync(execRunDir).isDirectory()) {
        const dodAudit = auditDodEvidenceMap(hub, ts, execRunDir);
        if (dodAudit.unfinishedDodMap.size > 0) {
          parts.push("",
            "## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）",
            "",
            "- 蒸馏 `draft/tombstone.json` 时，若失败源于未完成条款或报告证据失配，`falsified_approaches[].failed_check_id` 可填 `\"DOD_EVIDENCE\"` 并引用下方或 `executor-report.json` 中的原文子串：",
            ...formatUnfinishedDodMapLines(dodAudit.unfinishedDodMap));
        }
      }
    } catch { /* 保持旧行为 */ }
  }

  // T108 P3: 待处理选票状态与仓库自证/闭卷选票旁路提示
  const pendingBallot = pyGet(ts, "pending_ballot");
  if (pendingBallot instanceof Map) {
    parts.push("", "## 待站主拍板的闭卷选票（内核）", "",
      `- ballot_id: ${pyStrValue(pyGet(pendingBallot, "ballot_id", ""))}`,
      `- question_msg_id: ${pyStrValue(pyGet(pendingBallot, "question_msg_id", ""))}`,
      "- 站主可用 `--choice <key>` 或在回信首行写 `选 <key>` 单跳生效；自由文本回复将自动清票并唤醒你处理。");
  }
  parts.push("", "## 仓库自证拦截与站主闭卷选票（可选旁路，内核）", "",
    "- 工人发来 `提问`/`阻塞` 且答案已在仓库源码、规范合同或规划报告中存在时，先用 `fs_search`/`fs_read` 查实原文并写 `draft/repo-bounce.json`（`themis.repo-bounce.v1`）随开工/返工直接打回，严禁未经检索转抛站主或无原文脑补。",
    "- 确需站主拍板且可收敛为 2–3 个确定动作时，可随给站主的 `提问` 另写 `draft/ballot.json`（`themis.ballot.v1`），动作仅限 `CHECK_FACTS_AND_START`、`OWNER_REWORK_STAGE`、`GRANT_BUDGET_AND_EXEC`（`extra_attempts` 为追加次数 `\"1\"`/`\"2\"`）、`STOP_TASK`；开放式问题照旧发普通 `提问`。");
  const sigGaps = pyGet(ts, "signature_gaps");
  const sigRewinds = pyIntOf(pyGet(ts, "auto_signature_rewinds", 0n));
  const sigLines: string[] = [
    "", "## 公开契约面签名缺口（内核）", "",
    `- 同版规划下战前门禁首次上报 \`BLOCKED_SIGNATURE_GAP\` 与 \`signature_gaps\` 时，由内核自动直退 \`2-contract\`（当前 \`auto_signature_rewinds\`: ${sigRewinds}）；第 2 次上报时停止代办并唤醒你分诊：核查是合同端漏补公开签名还是门禁端过度索要内部私有细节，据此给 \`2-contract\` 或 \`3-gate-pre\` 发返工。`,
  ];
  if (Array.isArray(sigGaps) && sigGaps.length > 0) {
    sigLines.push("- 当前已核实签名缺口摘要：");
    for (const gap of sigGaps) {
      sigLines.push(`  - ${pyStrValue(pyGet(gap, "dod_id", ""))}（${pyStrValue(pyGet(gap, "missing_aspect", ""))}，${pyStrValue(pyGet(gap, "target_path_hint", ""))}）：${pyStrValue(pyGet(gap, "gap_detail", ""))}`);
    }
  }
  parts.push(...sigLines);
}

function workerParts(hub: Hub, ts: PyDict, agent: string, taskId: string, workspace: string, parts: PyValue[], shown: (path: PyValue) => string): void {
  const role = rosterSpec(agent).role;
  const taskDir = hub.taskDir(taskId);
  const brief = readText(purePathStr(taskDir, "brief.md"));
  parts.push("", `## 任务书（${shown(purePathStr(taskDir, "brief.md"))}）`, "", brief || "（没有任务书）");
  const notes = upstreamNotes(ts, stageOf(taskId)[1]);
  if (notes.length) parts.push("", "## 上游各阶段的下游须知（内核原样附上）", "", ...notes); // 第 111 轮：由内核附上，不靠协调人转抄
  const state = readText(purePathStr(taskDir, "state.md"));
  if (state) parts.push("", "## 你上次留下的 state.md", "", state);
  if (role === "audit") auditParts(hub, ts, taskId, parts, shown);
  if (role === "contract" || taskId.endsWith("-4-audit-pre")) parts.push(...externalFactsSection(ts));
  if (role === "contract" && pyTruthy(pyGet(ts, "decisions"))) {
    parts.push("", "## 站主的决定（规划阶段对提问的答复原文）", "",
      "- 执行端只看合同、看不到这些信：合同正文要把决定写成具体做法（图标名、令牌、文案这类细节照原文写进 Steps 与 DoD），不要只写“按 Q1”。"
        + "内核会另把原文附在合同末尾，附录不用你抄。");
    for (const item of pyIter(pyItem(ts, "decisions"))) parts.push("", `站主来信 ${pyStrValue(pyItem(item, "msg"))}：`, "", pyStrValue(pyItem(item, "text")));
  }
  if (role === "contract") contractParts(hub, ts, parts);
  if (role === "planner") parts.push(...transitionalSection(workspace));
  if (role === "gate") gateParts(ts, taskId, parts, shown);
}

function auditParts(hub: Hub, ts: PyDict, taskId: string, parts: PyValue[], shown: (path: PyValue) => string): void {
  const stage = stageOf(taskId)[1];
  const history = pyIter(or(pyGet(ts, "audit_history"), [])).filter((item) => pyEq(pyGet(item, "stage"), stage));
  const last = history.at(-1);
  if (last !== undefined && pyEq(pyGet(last, "verdict"), "返工")) {
    parts.push("", "## 上一轮你列的阻塞项（复审封板）", "", or(pyGet(last, "blockers"), "（空）"), "",
      "- 先逐条复核这些阻塞项是否已经解决，在报告里逐条写结论。",
      "- 新的打回理由只能来自本轮新改动的内容，或者会导致错误结果的严重问题；上一轮没提的建议类意见不能在这一轮升级成阻塞项。");
  }
  const post = stage === "7-audit-post";
  const gatePost = (): PyValue => pyItem(ts, "gate_post");
  const inRepo = (value: PyValue): string => shown(purePathStr(hub.repo, pyStrValue(value)));
  const archive: string[] = []; // 第 113 轮：单起一节，不然这几行落在前一节（下游须知）底下，像是上游写的
  if (post && pyTruthy(pyGet(gatePost(), "whitebox_file"))) archive.push(`- 白盒测试文件（就是跑出下面结果的那一份）：${inRepo(pyItem(gatePost(), "whitebox_file"))}`);
  if (post && pyTruthy(pyGet(gatePost(), "mutate_record"))) {
    archive.push(`- 内核的变异记录（逐条结果）：${inRepo(pyItem(gatePost(), "mutate_record"))}`,
      `- 白盒测试的输出：${inRepo(or(pyGet(gatePost(), "whitebox_log"), ""))}`);
  }
  if (archive.length) parts.push("", "## 战后门禁的存档（内核）", "", ...archive);
  const positive = stage === "4-audit-pre" ? pyGet(pyItem(ts, "oracle"), "positive") : null;
  if (positive instanceof Map) { // 第 241 轮（候选 #126）+ T109 B8：一审照正例读静态断言与动态哨兵桩
    const hasStatic = pyTruthy(pyGet(positive, "tests"));
    const hasDynamic = pyTruthy(pyGet(positive, "dynamic_tests"));
    const lines: string[] = [];
    if (pyTruthy(pyGet(positive, "patch"))) lines.push(`- 正例/哨兵补丁：${inRepo(pyItem(positive, "patch"))}`);
    if (hasStatic) {
      lines.push("- 静态用例（全绿通过）：", ...pyIter(pyItem(positive, "tests")).map((node) => "  - " + BT + pyStrValue(node) + BT));
    }
    if (hasDynamic) {
      if (pyTruthy(pyGet(positive, "dynamic_log"))) lines.push(`- 动态哨兵核验日志：${inRepo(pyItem(positive, "dynamic_log"))}`);
      lines.push("- 动态用例（哨兵桩下必达真实业务 AssertionError 且必败）：", ...pyIter(pyItem(positive, "dynamic_tests")).map((node) => "  - " + BT + pyStrValue(node) + BT));
    }
    if (!hasStatic && !hasDynamic) {
      lines.push("- 门禁端说这份基准测试里没有静态断言（static_tests 是空的）。");
    }
    parts.push("", "## 门禁端交的正例（内核在基线上打过补丁：静态用例全绿、动态哨兵必达真实业务断言）", "", ...lines);
  }
  if (post && pyTruthy(pyGet(gatePost(), "defects"))) {
    const deselectedOk = pyGet(gatePost(), "deselected_mutations_ok") === true;
    const execSpec = pyGet(gatePost(), "mutate_exec_spec");
    parts.push("", "## 门禁端举证的候选缺陷（逐条按 defect_rulings 裁定）", "",
      `- 白盒测试的输出：${inRepo(or(pyGet(gatePost(), "whitebox_log"), ""))}`,
      `- 内核 --deselect 变异杀死矩阵核验（\`deselected_mutations_ok\`）：${deselectedOk ? "true（剩余全绿测试集已杀死全部非等价变异）" : "false（未完成）"}${pyTruthy(execSpec) ? `，派生清单 \`mutate_exec_spec\`：${inRepo(execSpec)}` : ""}`,
      "- 必须在 `draft/review.json` 填写与下面条目按 `test` 精确 1:1 对应的 `defect_rulings` 数组（四字段：`test`、`ruling`、`normative_evidence_quote`、`note`）：",
      "  - `CONFIRMED_CONTRACT_BUG`：确属违反规范合同的真实缺陷，`normative_evidence_quote` 必须给规范合同正文精确原文子串，结论必须判 `返工` 退回执行端；若确认 `CONFIRMED_CONTRACT_BUG` 并判 `返工` 退回执行端，须同步填写 `structured_blockers`。",
      "  - `DISMISSED_UNDEFINED_BOUNDARY` / `DISMISSED_GATE_TEST_DEFECT`：属于合同未定义边界或门禁测试写错的越界苛求；合同确实未定义该边界时 `normative_evidence_quote` 固定写 `ABSENT_IN_NORMATIVE_CONTRACT`；若全部候选缺陷均被驳回、`deselected_mutations_ok` 为真且无其他阻塞项，可直接判 `结论: \"通过\"` 零返工结项。",
      ...pyIter(pyItem(gatePost(), "defects")).map((item) =>
        "- " + BT + pyStrValue(pyItem(item, "test")) + BT + `：${pyStrValue(pyItem(item, "where"))} —— 合同：${pyStrValue(pyItem(item, "contract"))}`));
  }
  if (post) {
    const dismissedHistory = pyIter(or(pyGet(ts, "dismissed_whitebox_tests"), [])).map(pyStrValue).filter(Boolean);
    const advisoryNotes = pyIter(or(pyGet(ts, "advisory_boundary_notes"), [])).map(pyStrValue).filter(Boolean);
    if (dismissedHistory.length > 0 || advisoryNotes.length > 0) {
      parts.push("", "## 历史终审已驳回越界白盒记录（内核）", "");
      if (dismissedHistory.length > 0) {
        parts.push(`- \`dismissed_whitebox_tests\`：${dismissedHistory.join("、")}`);
      }
      if (advisoryNotes.length > 0) {
        parts.push("- `advisory_boundary_notes`：", ...advisoryNotes.map((note) => `  - ${note}`));
      }
    }
  }
  if (stage === "4-audit-pre") {
    parts.push("", "## 公开契约面复核（一审必查）", "",
      "- 核对门禁测试是否只依赖基线既有公开入口或合同 `## Public surface` 冻结的 `public_surface` 签名，是否越界依赖了未列入 `public_surface` 的私有内部实现细节。",
      "- 核对 `bound_surface_ids` 是否与合同公开契约面条目精确对应。",
      "", "## 最小作弊穿透表与一阶扇出取证核验（一审必交，内核硬反查）", "",
      "- 非热修补增量一审时，必须在 `draft/review.json` 填写与合同 `definition_of_done` 精确 1:1 覆盖的 `stub_penetration_matrix`（`ts.oracle.hotfix_diff` 热修补增量一审或仅退回规划端/合同端时可省略；`review_schema_v2` 由内核自动打标，严禁在 `draft/review.json` 手写）：",
      "  - `normative_dod_quote` 必须逐字取自规范合同 `## Definition of done` 节内；`minimal_stub_hypothesis` 用单段文字描述最小作弊实现，严禁以 `- ` / `+ ` 开头或夹带代码围栏。",
      "  - `killing_test_line_or_case` 必须带显式 1-based 行号（如 `L42`、`L42-L45` 或 `test_case:L119`），且 `killing_assertion_quote` 必须指向 ±5 行内含 `assert` / `expect` / `assert_case` 的具体可执行断言行（内嵌探针须指向三引号内部的真实断言行，不得只指外层 `run_bun_probe` 启动行、导入行或注释字符串）。",
      "  - 纯 `scope` / `review` 元数据 DoD 固定填三元组哨兵 `killing_test_file: \"KERNEL_SCOPE_OR_REVIEW\"`、`killing_test_line_or_case: \"KERNEL_MECHANICAL_GATE\"`、`killing_assertion_quote: \"KERNEL_MECHANICAL_GATE\"`（含业务检查项的 DoD 严禁冒用）。",
      "  - 门禁确属空心/漏测且结论判 `返工` 退回 `门禁端` 时，对该业务 DoD 的 `killing_test_line_or_case` 与 `killing_assertion_quote` 成对填 `\"HOLLOW_OR_MISSING_ASSERTION\"`，并必须在 `阻塞项` 中明确点名该 `dod_id`（判 `通过` 时零容忍空心哨兵）。",
      "- 当生效合同存在 `fanout_audit_warnings` 一阶扇出预警时，必须在 `draft/review.json` 填写非空 `fanout_review_checks` 逐项核销（若任一条为 `REQUIRES_CONTRACT_REWIND`，禁止判通过，须判返工退回合同端扩围或补豁免）。",
      "", "## 结构化退单三要素核验（一审返工必交，内核硬反查）", "",
      "- 判 `返工` 时必须在 `draft/review.json` 填写 1..20 条唯一 `blocker_id` 的 `structured_blockers`（九字段：`blocker_id`、`return_target`、`blocker_kind`（`UNMET_CONTRACT_CLAUSE`/`COUNTEREXAMPLE_TRACE`/`EQUIVALENT_MUTANT_FALLACY`）、`clause_or_mutant_id`、`normative_quote`、`target_file`、`target_quote`、`counterexample_input`、`corrupted_state`；`return_target` 去重集合须与 `退回` 栏一致，一审只能退规划端/合同端/门禁端；`MISSING_FILE` 配 `MISSING_TARGET`，空心门禁退回门禁端成对填 `HOLLOW_OR_MISSING_ASSERTION` 并与矩阵空心 `dod_id` 一一对应；`counterexample_input`/`corrupted_state` 禁空泛套话、禁以 - 或 + 开头、禁代码围栏；退回执行端禁止纯命名/函数拆分/风格/类型已非空的防御性判空阻塞项，终审伪等价变异可填 `MUTATION_EQUIVALENCE_CHALLENGE`）。");
  }
  if (stage === "7-audit-post") {
    const execObj = ts instanceof Map ? ts.get("exec") : undefined;
    const runDirRaw = execObj instanceof Map ? execObj.get("run_dir") : undefined;
    if (typeof runDirRaw === "string" && runDirRaw.trim() !== "") {
      try {
        const dirName = purePathName(runDirRaw);
        const workspaces = ts.get("workspaces");
        const workspace = workspaces instanceof Map ? (workspaces.get(`post-${dirName}`) ?? workspaces.get(dirName)) : null;
        const rawWorkspace = workspace instanceof Map ? workspace.get("path") : null;
        const postWorkspacePath = typeof rawWorkspace === "string" && rawWorkspace.trim() !== "" ? rawWorkspace : null;
        const dodAudit = auditDodEvidenceMap(hub, ts, runDirRaw, postWorkspacePath);
        if (dodAudit.entries.length > 0 && (dodAudit.hasStructuredEvidence || dodAudit.unfinishedDodMap.size > 0)) {
          const displayPath = (path: string): string => path.startsWith("src/") ? path : `src/${path}`;
          const oneLine = (text: string): string => text.replace(/[\r\n]+/gu, " ");
          const lines = dodAudit.entries.map((entry) => {
            let impl = oneLine(entry.implLocation) || "（未填）";
            if (entry.implFile !== null && entry.implStartLine !== null) {
              const span = entry.implEndLine === null ? `L${entry.implStartLine}` : `L${entry.implStartLine}-L${entry.implEndLine}`;
              const notes: string[] = [];
              if (entry.implSymbol !== null) notes.push(`#${oneLine(entry.implSymbol)}`);
              if (entry.implInCandidateDiff) notes.push("命中候选 diff");
              impl = `${BT}${displayPath(entry.implFile)}${BT}:${span}${notes.length > 0 ? `（${notes.join("，")}）` : ""}`;
            }
            let test = oneLine(entry.testName) || "（未填）";
            if (entry.testName && entry.testFile !== null) {
              const split = entry.testName.indexOf("::");
              if (split >= 0) test = `${BT}${displayPath(entry.testFile)}${BT}::${oneLine(entry.testName.slice(split + 2))}`;
            }
            const checks = entry.checkIds.length === 0 ? "（无）" : entry.checkIds
              .map((id) => `${id}(${entry.passedCheckIds.includes(id) ? "passed" : "failed_or_missing"})`).join("、");
            const warning = entry.warnings.length > 0 ? ` [告警] 内核穿帮提示：${entry.warnings.join("；")}` : "";
            const local = entry.localResult ? codePoints(oneLine(entry.localResult)).slice(0, 180).join("") : "（空）";
            return `- ${entry.dodId} [${entry.reportedStatus}]${warning} | 实现位置：${impl} | 覆盖测试：${test} | 检查：${checks} | 自述：${local}`;
          });
          parts.push("", "## 执行端 DoD 证据映射预核查表（dod_evidence_map，内核已校对行号与检查结果）", "", ...lines);
        }
      } catch {
        // 审计不可用时保持原终审提示词。
      }
    }
    parts.push("", "## 结构化退单三要素与反品味挑刺核验（终审返工必交，内核硬反查）", "",
      "- 判 `返工` 时必须在 `draft/review.json` 填写 1..20 条唯一 `blocker_id` 的 `structured_blockers`（九字段：`blocker_id`、`return_target`、`blocker_kind`（`UNMET_CONTRACT_CLAUSE`/`COUNTEREXAMPLE_TRACE`/`EQUIVALENT_MUTANT_FALLACY`）、`clause_or_mutant_id`、`normative_quote`、`target_file`（漏建文件填 `MISSING_FILE` 并配 `target_quote: \"MISSING_TARGET\"`，一审空心专用 `HOLLOW_OR_MISSING_ASSERTION`）、`target_quote`、`counterexample_input`、`corrupted_state`）；若确认 `CONFIRMED_CONTRACT_BUG` 并判 `返工` 退回执行端，须同步填写 `structured_blockers`。",
      "- `return_target` 去重集合须与信件 `退回` 栏完全一致；`normative_quote` 必须取自规范合同正文（禁引用 `## Repo navigation`/`## Rework`/`## Retry`/`## Tombstone`），仅 `EQUIVALENT_MUTANT_FALLACY` 退 `战后门禁` 时可填 `MUTATION_EQUIVALENCE_CHALLENGE`（退 `执行端` 仍必须命中规范合同正文）。",
      "- `counterexample_input` 与 `corrupted_state` 禁填无/略/代码审查等套话、禁以 - 或 + 开头、禁代码围栏与 diff 行；退回执行端必须给出具体错误返回、异常或状态损坏推演，禁止纯命名/函数拆分/风格/类型已非空的防御性判空阻塞项。",
      "", "## 存活等价变异 1:1 核销（equivalence_rulings，A3 内核硬反查）", "",
      "- 当战后门禁（`gate_post_schema_v2`）存在 `equivalent` 存活变异声明时，终审无需从零开放式证明：判 `通过` 时必须在 `draft/review.json` 按 `mutation_name` 精确 1:1 填写 `equivalence_rulings`（五字段：`mutation_name`、`ruling`（`UPHOLD_EQUIVALENT`/`OVERTURN_NOT_EQUIVALENT`）、`proof_file`、`non_self_proof_quote`、`counterexample_or_guard_note`）：",
      "  - `UPHOLD_EQUIVALENT`：核实并提交变异点 `old` 之外的非自指源码守卫引用（`NON_CONTRACTUAL_LOG_OR_METRIC` 豁免同文件自指锁，但引文仍须真实命中 `proof_file`）；仅原样复读变异自身 `old` 原文将被内核当场拒收。",
      "  - `OVERTURN_NOT_EQUIVALENT`：给出区分原实现与变异体的具体输入反例推翻该分类；存在任一条 `OVERTURN_NOT_EQUIVALENT` 时内核严禁判 `通过`，必须改判 `返工` 退回 `战后门禁` 或 `执行端`（判 `返工` 未显式提交 `equivalence_rulings` 时直接由 A2 `structured_blockers` 的 `EQUIVALENT_MUTANT_FALLACY` 把关）。");
  }
  parts.push("", "## JEV 延迟核对靶向清单与原文反证（J3）", "",
    "- 审核快照中的 JEV 裸概率数值已隐藏防锚定；请先独立依据规范合同与工作树源码取证。",
    `- 若快照存在《延迟核对靶向清单》（inputs/.agent/mailbox/tasks/${pyStrValue(pyGet(ts, "task", "")).trim() || pyStrValue(pyGet(ts, "contract_task", "")).trim().split("-")[0] || "<T>"}-${stage === "4-audit-pre" ? "3j-jev" : "6j-jev"}/report.md），仅结论 \`通过\` 时必须在 \`draft/review.json\` 填写 \`jev_advisory_rebuttals\`，逐项覆盖每个 \`question_id\`；判 \`返工\` 不需要填写。显式异构独立审核且未校准降级时无清单。`,
    "- 每项四字段：`question_id` 对应清单编号；`evidence_source` 用 `NORMATIVE_CONTRACT` 或工作树相对 POSIX 路径；`evidence_quote` 为精确连续原文子串（至少 8 字符）；`rebuttal_note` 为 10..240 码点的反证说明，禁以 `-` 或 `+` 开头与代码围栏。",
    "- `review_schema_v2` 由内核自动打标，禁止手写。");
  const listed = (key: string, heading: string): void => {
    if (post && pyTruthy(pyGet(gatePost(), key))) parts.push("", heading, "", ...pyIter(pyItem(gatePost(), key)).map((item) => pyPlus("- ", item)));
  };
  listed("equivalent", "## 门禁端声明的等价变异（逐条复核：改了真的测不出来吗）");
  if (post) {
    const rawEqDecls = pyGet(gatePost(), "equivalent_declarations");
    if (Array.isArray(rawEqDecls) && rawEqDecls.length > 0) {
      const displayCardPath = (p: string): string => (!p ? "(未填)" : p.startsWith("src/") ? p : `src/${p}`);
      const formatCardSpan = (s: PyValue, e: PyValue): string =>
        typeof s === "bigint" && typeof e === "bigint" && s > 0n && e > 0n ? `L${s.toString()}-L${e.toString()}` : "L?-L?";
      const cardLines = rawEqDecls
        .filter((item): item is PyDict => item instanceof Map)
        .map((item) => {
          const name = pyStrValue(pyGet(item, "name", ""));
          const kind = pyStrValue(pyGet(item, "equivalent_kind", "UNCLASSIFIED"));
          const mFile = displayCardPath(pyStrValue(pyGet(item, "file", "")));
          const mSpan = formatCardSpan(pyGet(item, "mutant_start_line", null), pyGet(item, "mutant_end_line", null));
          const gFile = displayCardPath(pyStrValue(pyGet(item, "guard_file", "")));
          const gSpan = formatCardSpan(pyGet(item, "guard_start_line", null), pyGet(item, "guard_end_line", null));
          const gQuote = pyStrValue(pyGet(item, "guard_quote", ""));
          const reason = pyStrValue(pyGet(item, "declared_reason", ""));
          return `- ${name} [${kind}] 变异位置: ${mFile}:${mSpan} | 声明守卫: ${gFile}:${gSpan}（「${gQuote}」）| 声明理由: ${reason}`;
        });
      if (cardLines.length > 0) {
        parts.push("", "## 等价变异固定分类与非自指守卫行区间卡片（equivalence_rulings 1:1 核销，内核）", "", ...cardLines);
      }
    }
  }
  listed("expect_missed", "## 门禁端标了“这条命令预期抓不住”的变异（逐条复核：那条命令真的测不到吗）");
  listed("unmutated", "## 门禁端说没法变异的改动文件（逐条复核：这些改动真的不用测吗）");
}

function contractParts(hub: Hub, ts: PyDict, parts: PyValue[]): void {
  const used = budgetUsage(hub, ts);
  const code = (text: string): string => BT + text + BT;
  const task = pyStrValue(pyItem(ts, "contract_task"));
  const contractChecksMode = gatePostModeOf(ts) === "contract_checks";
  parts.push("", "## 合同要求（内核会逐项核对）", "",
    "- 第一行：" + code(`# TASK: ${task}`) + `；Identity 的 plan_version 写 ${nextContractVersion(ts)[0]}、base_sha 写 ${pyStrValue(pyItem(ts, "base_head"))}。`
      + "这两项由内核决定，写错了内核会改正；门禁提交后内核再把 base_sha 改成基准测试的提交。版本号与当前 HEAD 不用你操心，validate 的“base_sha 不是当前 HEAD”只是提示。",
    "- executor 行照抄：" + code(executorLine(hubBindings(hub.repo))[1]) + "；integration_actions 写 " + code("local_branch, merge") + "。",
    ...(allowSelfModifyOf(ts) ? ["- Identity 必须包含 " + code("- allow_kernel_self_modify: true") + "（本任务已授权在受控范围内修改内核 TS 文件）。"] : []),
    "- Scope 的 forbidden_paths 包含 " + code(gatePattern(ts)) + "（门禁测试，执行端不能碰）。");
  if (contractChecksMode && tierOf(ts) === "L1") {
    parts.push("- 本任务采用 L1 + `contract_checks` 校验模式：Validation commands 编写 TS/Bun 原生必要检查（如 "
      + code("- V01（必要）：`bun test ...` · cwd：ts · 超时：600s · 期望退出码：0")
      + " 或 `bun run typecheck`），无需 `python -m pytest tests/test_gate_<t>_baseline.py`。");
  } else {
    parts.push("- Validation commands 要有一条门禁检查，照这个格式写（ID 可以换，但要是一个大写字母加两位数字，调度器只认这种编号）："
      + code("- G01（必要，基线应失败）：" + code(`python -m pytest ${gateFile(ts, "baseline")} -q`) + " · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：" + code(`${BS}d+ passed`))
      + "。门禁测试由门禁端稍后写好、内核做成基线提交，你只写这一行。");
    if (contractChecksMode) {
      parts.push("- 本任务采用 L2 + `contract_checks` 战后校验模式：除上述战前门禁检查 G01 外，Validation commands 编写 TS/Bun 原生必要检查（如 `bun run typecheck`、`bun test ...`），无需添加旧 Python 门禁回归检查 R01。");
    } else {
      const regression = regressionGates(hub, ts);
      if (regression.length) {
        parts.push("- 先前各片的门禁基准测试是回归测试，Validation commands 要有一条回归检查，照这个格式写："
          + code("- R01（必要，基线应通过）：" + code(`python -m pytest ${regression.join(" ")} -q`) + ` · cwd：仓库根 · 超时：${regressionSeconds(regression.length)}s · 期望退出码：0 · 输出须匹配：` + code(`${BS}d+ passed`))
          + "。");
      }
    }
  }
  parts.push(`- Validation commands：${VITEST_WORKERS_NOTE}。`); // 第 233 轮（候选 #112①）
  parts.push("- Budget 的 max_attempts_total 与 max_wall_seconds_total 是 " + code(task) + " 各版本的累计上限（调度器跨版本累计）："
    + `已用掉 ${pyPercentD(used.attempts_started)} 次、${pyPercentD(used.wall_seconds_used)} 秒。总数要把它们算进去，给这一版至少留 ${MIN_ATTEMPTS_LEFT} 次 attempt 与 ${MIN_ATTEMPTS_LEFT} 倍单次时限。`,
  "- 格式照 .agents/skills/plan-task/contract-template.md 与 contract-guide.md（在工作目录里，先读）。");
  parts.push(GATE_COMPAT_NOTE); // 第 237 轮（候选 #121②）
  if (tierOf(ts) === "L1") {
    parts.push("- 本任务为 L1 轻量模式（2-contract → 5-exec → 6-gate-post → 7-audit-post）：跳过规划、战前门禁、一审与 JEV，合同通过后直接进入执行端并由战后门禁与终审把关。");
  }
  parts.push("- **公开契约面冻结（`draft/contract-meta.json`）**：凡涉及新增/变更公开入口的任务，必须在 `draft/contract-meta.json` 同时填写 `surface_policy`（`FROZEN_PUBLIC_SURFACE` / `EXISTING_ENTRYPOINTS_ONLY` / `CLI_OR_HTTP_SURFACE`）与 `public_surface`（每项含 `surface_id` 如 `PS-1`、`kind`、`entry_path`、`exact_signature`）；内核会把规范章节 `## Public surface` 写进合同正文，供执行端与门禁端共同只读，未列入的内部私有辅助函数留给执行端自由设计。");
  const currentPs = pyGet(pyGet(ts, "contract"), "public_surface");
  if (currentPs instanceof Map) {
    const psPolicy = pyStrValue(pyGet(currentPs, "policy", ""));
    const psItems = pyGet(currentPs, "items");
    const summaryLines = ["", "## 当前合同已记录的公开契约面摘要（内核）", "", `- surface_policy: ${psPolicy}`];
    if (Array.isArray(psItems)) {
      for (const item of psItems) {
        summaryLines.push(`- ${pyStrValue(pyGet(item, "surface_id", ""))} [${pyStrValue(pyGet(item, "kind", ""))}] ${BT}${pyStrValue(pyGet(item, "entry_path", ""))}${BT}：${BT}${pyStrValue(pyGet(item, "exact_signature", ""))}${BT}`);
      }
    }
    parts.push(...summaryLines);
  }
}

function gateParts(ts: PyDict, taskId: string, parts: PyValue[], shown: (path: PyValue) => string): void {
  const stage = stageOf(taskId)[1];
  if (stage === "6-gate-post" && gatePostModeOf(ts) === "contract_checks") {
    parts.push("", "## 门禁要求（contract_checks 模式，内核会核对）", "",
      "- 本任务采用 `contract_checks` 战后校验模式：保持候选工作区只读，不要新增 `tests/test_gate_*_whitebox.py`。",
      "- 使用只读工具与 `bash_exec` 在候选工作区复核合同 `Validation commands` 中的必要检查（如 `bun test` / `bun run typecheck`），并将核验结果写入 `draft/report.md`、`draft/state.md` 与 `draft/gate-post.json`。",
      "- 如发现候选未满足合同要求，在 `draft/gate-post.json` 的 `candidate_defects` 中逐条列出 `{\"test\", \"contract\", \"where\"}`；全部通过则写 `{}` 或 `{\"candidate_defects\": []}`。");
    return;
  }
  const pre = stage === "3-gate-pre";
  const target = gateFile(ts, pre ? "baseline" : "whitebox");
  parts.push("", "## 门禁要求（内核会核对）", "",
    "- 只新增 " + BT + target + BT + " 这一个文件，不改动任何已有文件；在工作目录里写。",
    "- 用 " + BT + `python -m pytest ${target} -q` + BT + " 自己跑一遍：" + (pre ? "战前的基准测试应当在当前基线上失败（目标功能还没实现）"
      : "战后的白盒测试在候选上应当全部通过；候选不满足合同写明的行为时让它红着，红的用例逐条写进 candidate_defects。不许用 xfail、skip 标掉") + "。");
  parts.push("", "## 门禁测试撞过的坑（T010–T012 实测，任何实现都过不了的写法；交付前逐条自查）", "", ...GATE_PITFALLS.map((item) => `- ${item}`));
  const claims = pre ? pyGet(or(pyGet(ts, "hotfix"), new Map()), "claims") : null;
  if (pyTruthy(claims)) {
    const runDir = shown(or(pyGet(pyItem(ts, "hotfix"), "run_dir"), ""));
    parts.push("", "## 热修补：执行端说门禁测试有错（原话，内核转交）", "",
      "- 逐条核实：说对了的改测试（断言的意图不变），说错了的不改，并在交付信里逐条写结论与依据（合同出处、库的版本与源码位置、候选里的代码）。",
      `- 候选与检查日志（只读）：${runDir}/candidate.patch、${runDir}/checks/、${runDir}/executor-report.md`, "", ...pyIter(claims).map((claim) => pyPlus("- ", claim)));
  }
  if (stage === "6-gate-post" && pyTruthy(pyGet(pyItem(ts, "gate_post"), "mutate_spec"))) {
    parts.push(`- 你上一次交的变异清单，内核存了档（可读）：${shown(pyItem(pyItem(ts, "gate_post"), "mutate_spec"))}。返工时在它上面改，不必整份重写。`);
  }
  const seeded = stage === "6-gate-post"
    ? pyGet(or(pyGet(pyItem(ts, "workspaces"), `post-${purePathName(pyStrValue(or(pyGet(pyItem(ts, "exec"), "run_dir"), ".")))}`), new Map()), "whitebox_seeded")
    : null;
  if (pyTruthy(seeded)) {
    parts.push(`- 这是新的 attempt：内核已把上一轮的白盒测试（${pyStrValue(seeded)}）放进工作目录的 ` + BT + target + BT + "。在它上面改，对照这一轮的候选核对每条断言，不必整份重写。");
  }
  if (stage === "6-gate-post") {
    parts.push("", "## 战后变异动态配额与 --deselect 协议（G3，内核会核对）", "",
      "- 动态总配额：`[M, max(M+4, min(24, M+4+ceil(L/25)))]`（`M` 为可变异改动非测试文件数，`L` 为 `candidate.patch` 净改动可执行行数）；单文件上限 `max(5, min(12, 3+ceil(fileChangedLines/20)))`。",
      "- `draft/gate-post.json` 可选填写 `mutation_meta`（与 `mutation-spec.json` 的 `mutations[].name` 精确 1:1，含 `name`、`category`：`WIRING_OR_REGISTRATION`/`BRANCH_OR_BOUNDARY`/`STATE_OR_DATAFLOW`/`LITERAL_OR_CONST`、`equivalent_kind`：`NONE`/`DEAD_DEFENSIVE_BRANCH`/`OBSERVATIONALLY_IDENTICAL_MATH`/`NON_CONTRACTUAL_LOG_OR_METRIC`/`EXHAUSTIVE_NEVER_BRANCH`/`IDEMPOTENT_FAST_PATH`/`DEFENSIVE_UPSTREAM_GUARD`、`equivalent_guard_file`、`equivalent_guard_quote`；`gate_post_schema_v2` 由内核自动打标，工人严禁手写；v2 回合凡含 `equivalent` 存活变异必须填非 `NONE` 的 `equivalent_kind` 并给出非自指守卫文件与引文，供终审按 `equivalence_rulings` 1:1 核销 `UPHOLD_EQUIVALENT`/`OVERTURN_NOT_EQUIVALENT`）。",
      "- 非接线变异必须落在 `candidate.patch` 修改 Hunk（上下 3 行）内，严禁纯 `console`/`logger`/`log` 噪音变异，新建源码文件或跨模块 `import`/`export`/`require` 接线变更必含至少 1 条 `WIRING_OR_REGISTRATION`；已有非等价变异的文件严禁再塞 `equivalent`，全清单 `equivalent` 硬上限 2 条。",
      "- `candidate_defects` 每条除 `test`/`contract`/`where` 外应填写 `dod_id`、`normative_quote`（规范合同精确子串）与 `candidate_quote`（候选源码精确子串）；即使存在红灯缺陷用例，白盒文件也必须保留至少 1 条覆盖正常契约路径的正向绿灯用例，供内核派生 `--deselect` 清单跑完真实变异杀死矩阵。");
  }
  if (pre) {
    parts.push("", "## 公开契约面与签名缺口协议（G2，内核会核对）", "",
      "- 只允许测基线已有公开入口与合同 `## Public surface`（`public_surface`）冻结的签名；`positive.patch` 严禁新增合同未冻结的公开导出符号（否则内核拒收并点名该符号与文件）。",
      "- `draft/gate-pre.json` 可填 `gate_pre_status`（正常写 `READY`；合同漏定可测公开签名时写 `BLOCKED_SIGNATURE_GAP`）、`bound_surface_ids`（`PS-N` 数组）与 `signature_gaps`（1..6 条，每条含 `dod_id`、`normative_quote`、`missing_aspect`：`EXPORT_NAME`/`PARAM_OR_OPTION_SHAPE`/`RETURN_PAYLOAD_SHAPE`/`ERROR_CLASS_OR_CODE`/`ENTRY_MODULE_PATH`、`target_path_hint`、`gap_detail`）。",
      "- 严禁自己猜函数名或参数顺序；缺签名必须提交 `BLOCKED_SIGNATURE_GAP` 退回合同端，`READY` 状态下 `signature_gaps` 必须为空。");
  }
}

/** 工人交上来的输出折成写给协调人的信：（信头，字段）。 */
export function letterFromOutput(agent: string, taskId: string, data: PyValue): [Map<string, string>, Map<string, string>] {
  const letter = pyGet(data, "letter");
  const raw: PyValue = letter instanceof Map ? letter : new Map();
  const meta = new Map([["from", agent], ["to", COORDINATOR], ["task-id", taskId],
    ["in-reply-to", pyStrValue(or(pyGet(raw, "in_reply_to"), "none"))], ["type", pyStrValue(or(pyGet(raw, "type"), ""))]]);
  const fields = new Map<string, string>(FIELDS.map((key) => [key, pyStrip(pyStrValue(pyGet(raw, key, "")))]));
  for (const key of [...VERDICT_FIELDS, HANDOFF_FIELD]) if (pyTruthy(pyGet(raw, key))) fields.set(key, pyStrip(pyStrValue(pyItem(raw, key))));
  return [meta, fields];
}
