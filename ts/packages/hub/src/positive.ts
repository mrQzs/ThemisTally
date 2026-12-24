// 第 241 轮（候选 #126 想法②）+ T109 G1（B7 双验闭环）：战前门禁交的正例与动态哨兵桩验证。
// 在一次性基线副本上挂载工作区感知 node_modules（@themis/* 重绑到临时副本自身）、打上 positive.patch、放进门禁文件：
// - static_tests 必须 100% 全绿、无超时、无 skip/xfail/xpass；
// - dynamic_tests 必须 0 error、0 skip/xfail/xpass、0 短路/用法错误、至少 1 条失败且全部死于真实业务 AssertionError（全绿即拒收）。
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { utcCompact } from "@themis/base/clock";
import { readText } from "@themis/base/fsutil";
import { pyGet, pyItem, pyIter, pyPercentD, pyReprValue, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { pyDecodeUtf8Replace } from "@themis/base/pyio";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { purePathName, purePathParent, purePathStr } from "@themis/base/pypath";
import { cmpCodePoints, codePoints, pyRegex, pySplitlines, pyStrip } from "@themis/base/pyre";
import { compilePatterns, matches } from "@themis/dispatcher/patterns";
import { BASELINE_RECORD_RE, PYTEST_REPORT_RE, PYTEST_SUMMARY_RE, contractPaths, pytestOutcomes, tail } from "./contract.ts";
import { type GatePostDeps, REAL_GATE_POST_DEPS, SOFT_OUTCOMES, addWorktree } from "./gatepost.ts";
import { git } from "./kernel.ts";
import type { Hub } from "./mailbox.ts";
import { mountReadonlyNodeModules } from "./positive-mounts.ts";
import { kernelPytest, kernelPytestEnv } from "./runpd.ts";
import { checkStubPatchInventedExports } from "./surface.ts";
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
export const POSITIVE_DYNAMIC_ALL_PASSED = "打上 positive.patch 哨兵桩后 dynamic_tests 竟然全部通过（0 条失败）：哨兵桩只许写返回哨兵假值的最小空壳（不要在 positive.patch 里代写完整业务实现），且动态测试必须对真实业务返回值/状态做有效断言而非只测 typeof === 'function'";

const POSITIVE_ADDRESS_RE = /0x[0-9A-Fa-f]{6,}/gu;
const SUMMARY_INFO_RE = pyRegex("^=+ short test summary info =+$");
const MARKER_PRESENT_RE = /\bmarker_present\b/u;
const USAGE_ERROR_TAG = "[THEMIS:PROBE_" + "USAGE_ERROR]";
const SHORT_CIRCUIT_TAG = "[THEMIS:SHORT_CIRCUIT]";
const BEHAVIORAL_FAIL_TAG = "[THEMIS:BEHAVIORAL_ASSERT_FAIL]";
const PROBE_RAN_TAG = "__THEMIS_PROBE_RAN__";
const NON_ASSERT_EXC_NAMES = [
  "ModuleNotFoundError",
  "ImportError",
  "AttributeError",
  "FileNotFoundError",
  "NameError",
  "SyntaxError",
  "TypeError",
  "JSONDecodeError",
] as const;
const ASSERTION_EXC_PREFIX_RE = /^(?:[\w.]+\.)?AssertionError(?:\b|:|$)/u;
const USAGE_EXC_PREFIX_RE = /^(?:[\w.]+\.)?GateProbeUsageError(?:\b|:|$)/u;
const SHORT_CIRCUIT_EXC_PREFIX_RE = /^(?:[\w.]+\.)?GateProbeShortCircuitError(?:\b|:|$)/u;
const NON_ASSERT_EXC_PREFIX_RE = new RegExp(`^(?:[\\w.]+\\.)?(?:${NON_ASSERT_EXC_NAMES.join("|")})(?:\\b|:|$)`, "u");
const FILE_EXISTENCE_ASSERT_RE = /(?:不存在|is_file\s*\(\s*\)|exists\s*\(\s*\)|_path_(?:exists|isfile|isdir)\b|os\.path\.(?:exists|isfile|isdir)\s*\(|\.(?:exists|is_file|isfile|is_dir|isdir)\s*\(|not found)/iu;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;
const SYMLINK_MODE_RE = /^(?:(?:new file mode|new mode|old mode|deleted file mode)\s+(?:120000|160000)\b|index\s+[0-9a-fA-F]+\.\.[0-9a-fA-F]+\s+(?:120000|160000)\b)/u;
const BINARY_PATCH_DATA_RE = /^(?:(?:literal|delta)\s+\d+|[A-Za-z][0-9A-Za-z!#$%&()*+\-;<=>?@^_`{|}~]*)$/u;

function hasBehavioralEnvelope(text: string): boolean {
  return text.includes(BEHAVIORAL_FAIL_TAG) || text.includes(PROBE_RAN_TAG);
}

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

/** 校验 positive_patch_file 路径、文件形态与体积上限。 */
export function positivePatchFileProblem(workspace: string, named: PyValue): string | null {
  if (named !== POSITIVE_PATCH_FILE) return `positive_patch_file 只能是工作目录根下的 ${POSITIVE_PATCH_FILE}，收到的是 ${pyReprValue(named)}`;
  const path = purePathStr(workspace, POSITIVE_PATCH_FILE);
  if (isSymlink(path) || !isFile(path)) return `positive_patch_file 指的 ${POSITIVE_PATCH_FILE} 不在工作目录根下，或者不是普通文件`;
  const size = statSync(path).size;
  if (size > POSITIVE_PATCH_LIMIT) return `${POSITIVE_PATCH_FILE} 有 ${size} 字节，超过上限 ${POSITIVE_PATCH_LIMIT} 字节：正例只实现合同写死的片段`;
  return null;
}

/** kit_hub.positive_fields_problem：static_tests、positive_patch_file 两个字段本身对不对。 */
export function positiveFieldsProblem(workspace: string, expected: string, nodes: PyValue, named: PyValue): string | null {
  if (!Array.isArray(nodes) || !nodes.every((node) => typeof node === "string" && pyStrip(node) !== "")) {
    return `static_tests 要是静态断言用例的 pytest 节点名列表（字符串；没有静态断言写 []），收到的是 ${pyReprValue(nodes)}`;
  }
  const stray = (nodes as string[]).filter((node) => !node.startsWith(`${expected}::`));
  if (stray.length) return `static_tests 只能列 ${expected} 里的用例（节点名以“${expected}::”开头）：${stray.slice(0, 8).join("、")}`;
  if (!nodes.length) {
    return named === null ? null : positivePatchFileProblem(workspace, named);
  }
  if (named === null) return `static_tests 列了 ${nodes.length} 个用例，还要交正例：输出里另加 "positive_patch_file": "${POSITIVE_PATCH_FILE}"`;
  return positivePatchFileProblem(workspace, named);
}

/** 从 pytest --collect-only -q 输出提取以 `${expected}::` 开头的全部完整参数化 nodeid。 */
export function parseCollectedNodes(collectOut: string, expected: string): string[] {
  const prefix = `${expected}::`;
  const nodes: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of pySplitlines(collectOut)) {
    const line = pyStrip(rawLine);
    if (!line.startsWith(prefix)) continue;
    if (!seen.has(line)) {
      seen.add(line);
      nodes.push(line);
    }
  }
  return nodes;
}

export interface GatePreFieldsValidation {
  readonly problems: string[];
  readonly exempt: boolean;
  readonly staticTests: string[];
  readonly dynamicTests: string[];
  readonly explicitDynamic: boolean;
  readonly hasPatch: boolean;
}

function expandDeclaredNodes(
  declared: readonly string[],
  collectedNodes: readonly string[],
  collectedSet: ReadonlySet<string>,
): { readonly expanded: Set<string>; readonly unknown: string[] } {
  const expanded = new Set<string>();
  const unknown: string[] = [];
  for (const entry of declared) {
    if (collectedSet.has(entry)) {
      expanded.add(entry);
      continue;
    }
    const prefix = `${entry}[`;
    const matched = collectedNodes.filter((node) => node.startsWith(prefix));
    if (matched.length > 0) {
      for (const node of matched) expanded.add(node);
    } else {
      unknown.push(entry);
    }
  }
  return { expanded, unknown };
}

/** 校验战前门禁的 static_tests、dynamic_tests、positive_patch_file 以及与 --collect-only 节点的互斥精确覆盖。 */
export function validateGatePreFields(
  hub: Hub,
  ts: PyDict,
  workspace: string,
  expected: string,
  output: PyValue,
  collectedNodes: readonly string[] | null,
): GatePreFieldsValidation {
  const nodes = pyGet(output, "static_tests");
  const dynRaw = pyGet(output, "dynamic_tests");
  const named = pyGet(output, "positive_patch_file");
  if (nodes === null && dynRaw === null && named === null) {
    if (positiveExempt(hub, ts)) {
      return { problems: [], exempt: true, staticTests: [], dynamicTests: [], explicitDynamic: false, hasPatch: false };
    }
    return {
      problems: [POSITIVE_MISSING.replace("%s", () => expected)],
      exempt: false,
      staticTests: [],
      dynamicTests: [],
      explicitDynamic: false,
      hasPatch: false,
    };
  }
  const staticProblem = positiveFieldsProblem(workspace, expected, nodes, named);
  if (staticProblem !== null) {
    return { problems: [staticProblem], exempt: false, staticTests: [], dynamicTests: [], explicitDynamic: false, hasPatch: false };
  }
  const staticTests = [...(nodes as string[])];
  const staticSet = new Set(staticTests);
  const hasPatch = named === POSITIVE_PATCH_FILE;

  let dynamicTests: string[] = [];
  const explicitDynamic = dynRaw !== null;
  if (explicitDynamic) {
    if (!Array.isArray(dynRaw) || !dynRaw.every((node) => typeof node === "string" && pyStrip(node) !== "")) {
      return {
        problems: [`dynamic_tests 要是动态探针用例的 pytest 节点名列表（字符串数组），收到的是 ${pyReprValue(dynRaw)}`],
        exempt: false,
        staticTests,
        dynamicTests: [],
        explicitDynamic: true,
        hasPatch,
      };
    }
    const strayDyn = (dynRaw as string[]).filter((node) => !node.startsWith(`${expected}::`));
    if (strayDyn.length) {
      return {
        problems: [`dynamic_tests 只能列 ${expected} 里的用例（节点名以“${expected}::”开头）：${strayDyn.slice(0, 8).join("、")}`],
        exempt: false,
        staticTests,
        dynamicTests: [],
        explicitDynamic: true,
        hasPatch,
      };
    }
    dynamicTests = [...(dynRaw as string[])];
    const directOverlap = dynamicTests.filter((node) => staticSet.has(node)).sort(cmpCodePoints);
    if (directOverlap.length) {
      return {
        problems: [`static_tests 与 dynamic_tests 必须互斥，存在重叠用例：${directOverlap.slice(0, 8).join("、")}`],
        exempt: false,
        staticTests,
        dynamicTests,
        explicitDynamic: true,
        hasPatch,
      };
    }
    if (collectedNodes !== null) {
      const collectedSet = new Set(collectedNodes);
      const staticExp = expandDeclaredNodes(staticTests, collectedNodes, collectedSet);
      const dynamicExp = expandDeclaredNodes(dynamicTests, collectedNodes, collectedSet);
      const expandedOverlap = [...dynamicExp.expanded].filter((node) => staticExp.expanded.has(node)).sort(cmpCodePoints);
      if (expandedOverlap.length) {
        return {
          problems: [`static_tests 与 dynamic_tests 必须互斥，存在重叠用例：${expandedOverlap.slice(0, 8).join("、")}`],
          exempt: false,
          staticTests,
          dynamicTests,
          explicitDynamic: true,
          hasPatch,
        };
      }
      const unionSet = new Set([...staticExp.expanded, ...dynamicExp.expanded]);
      const missing = collectedNodes.filter((node) => !unionSet.has(node)).sort(cmpCodePoints);
      const extra = [...new Set([...staticExp.unknown, ...dynamicExp.unknown])].sort(cmpCodePoints);
      if (missing.length || extra.length) {
        const parts: string[] = [];
        if (missing.length) parts.push(`漏列 ${missing.length} 条：${missing.slice(0, 8).join("、")}`);
        if (extra.length) parts.push(`多列不存在用例 ${extra.length} 条：${extra.slice(0, 8).join("、")}`);
        return {
          problems: [`static_tests 与 dynamic_tests 并集必须精确覆盖 --collect-only 收集到的全部完整节点（含参数化 nodeid）：${parts.join("；")}`],
          exempt: false,
          staticTests,
          dynamicTests,
          explicitDynamic: true,
          hasPatch,
        };
      }
    }
  } else if (collectedNodes !== null) {
    // 旧测试夹具仅传 static_tests 时向后兼容：未列进 static_tests 的收集用例视为隐式动态用例
    const collectedSet = new Set(collectedNodes);
    const staticExp = expandDeclaredNodes(staticTests, collectedNodes, collectedSet);
    dynamicTests = collectedNodes.filter((node) => !staticExp.expanded.has(node));
  }

  return { problems: [], exempt: false, staticTests, dynamicTests, explicitDynamic, hasPatch };
}

/** 非豁免新门禁源码禁令快速扫描：禁止手写 marker_present 跳过或硬编码探针用法错误标签。 */
export function gateSourceBanProblems(workspace: string, expected: string): string[] {
  const path = purePathStr(workspace, expected);
  if (!isFile(path)) return [];
  const source = pyDecodeUtf8Replace(readFileSync(path));
  const problems: string[] = [];
  if (MARKER_PRESENT_RE.test(source)) {
    problems.push(`${expected} 禁止手写 marker_present 跳过逻辑：请改用 scripts/hub/gate_probe.py（run_bun_probe / run_node_test_probe / make_vitest_pipeline）并通过 positive.patch 哨兵桩证明探针到达真实业务断言`);
  }
  if (source.includes(USAGE_ERROR_TAG)) {
    problems.push(`${expected} 禁止硬编码 ${USAGE_ERROR_TAG} 字面量：如需检查用法错误标签请导入 gate_probe.TAG_USAGE_ERROR`);
  }
  return problems;
}

/** 从 baseline 检查输出定位 checks.json 并读取门禁检查项的 pytest 日志全文。 */
export function readBaselineGateLog(hub: Hub, baselineOut: string, expected: string): string {
  const match = BASELINE_RECORD_RE.exec(baselineOut);
  const recordPath = match ? purePathStr(hub.repo, match[1] as string) : null;
  if (recordPath === null || !isFile(recordPath)) return "";
  const results = pyGet(loads(readText(recordPath) || "{}"), "results");
  if (!Array.isArray(results)) return "";
  const logs: string[] = [];
  for (const item of results) {
    const argv = pyIter(pyGet(item, "argv") ?? []).map(pyStrValue).join(" ");
    if (!argv.includes(expected)) continue;
    const logRel = pyStrValue(pyGet(item, "log") ?? "");
    if (!logRel) continue;
    const logPath = purePathStr(purePathParent(purePathParent(recordPath)), logRel);
    if (isFile(logPath)) logs.push(pyDecodeUtf8Replace(readFileSync(logPath)));
  }
  return logs.join(LF);
}

/** 扫描日志中的探针用法错误标记（零容忍；避免误伤断言源码包含 GateProbeUsageError 字样的普通 AssertionError）。 */
export function detectBaselineUsageError(logText: string): string | null {
  if (!pyStrip(logText)) return null;
  for (const entry of parseSummaryReports(logText)) {
    if (USAGE_EXC_PREFIX_RE.test(entry.rest)) {
      return codePoints(pyStrip(entry.raw)).slice(0, POSITIVE_LINE_CHARS).join("");
    }
    if (!ASSERTION_EXC_PREFIX_RE.test(entry.rest) && entry.rest.includes(USAGE_ERROR_TAG)) {
      return codePoints(pyStrip(entry.raw)).slice(0, POSITIVE_LINE_CHARS).join("");
    }
  }
  let inAssertionBlock = false;
  for (const rawLine of pySplitlines(logText)) {
    const trimmed = pyStrip(rawLine);
    if (/^_+\s+(.+?)\s+_+$/u.test(trimmed) || SUMMARY_INFO_RE.test(rawLine) || PYTEST_SUMMARY_RE.test(rawLine)) {
      inAssertionBlock = false;
      continue;
    }
    if (trimmed.startsWith("E ") || trimmed.startsWith("E\t")) {
      const body = pyStrip(trimmed.slice(1));
      if (inAssertionBlock) continue;
      if (ASSERTION_EXC_PREFIX_RE.test(body)) {
        inAssertionBlock = true;
        continue;
      }
      if (USAGE_EXC_PREFIX_RE.test(body) || body.includes(USAGE_ERROR_TAG)) {
        return codePoints(trimmed).slice(0, POSITIVE_LINE_CHARS).join("");
      }
      continue;
    }
    const report = PYTEST_REPORT_RE.exec(trimmed);
    if (report) {
      const status = report[1] as string;
      const node = report[2] as string;
      const restRaw = codePoints(trimmed).slice(codePoints(status).length + 1 + codePoints(node).length).join("");
      const rest = restRaw.startsWith(" - ") ? restRaw.slice(3) : pyStrip(restRaw);
      if (USAGE_EXC_PREFIX_RE.test(rest) || (!ASSERTION_EXC_PREFIX_RE.test(rest) && rest.includes(USAGE_ERROR_TAG))) {
        return codePoints(trimmed).slice(0, POSITIVE_LINE_CHARS).join("");
      }
    }
  }
  return null;
}

interface SummaryReportEntry {
  readonly status: string;
  readonly node: string;
  readonly rest: string;
  readonly raw: string;
}

function parseSummaryReports(text: string): SummaryReportEntry[] {
  const entries: SummaryReportEntry[] = [];
  let inSummary = false;
  for (const line of pySplitlines(text)) {
    if (SUMMARY_INFO_RE.test(line)) {
      inSummary = true;
    } else if (inSummary && PYTEST_SUMMARY_RE.test(line)) {
      break;
    } else if (inSummary) {
      const report = PYTEST_REPORT_RE.exec(line);
      if (report) {
        const status = report[1] as string;
        const node = report[2] as string;
        const rest = codePoints(line).slice(codePoints(status).length + 1 + codePoints(node).length).join("");
        entries.push({ status, node, rest: rest.startsWith(" - ") ? rest.slice(3) : pyStrip(rest), raw: line });
      }
    }
  }
  return entries;
}

function nodeMatchesDynamic(node: string, dynamicTests: readonly string[]): boolean {
  if (!dynamicTests.length) return false;
  const nodeShort = node.includes("::") ? node.slice(node.indexOf("::") + 2) : node;
  for (const target of dynamicTests) {
    if (node === target || node.startsWith(`${target}[`)) return true;
    const targetShort = target.includes("::") ? target.slice(target.indexOf("::") + 2) : target;
    if (nodeShort === targetShort || nodeShort.startsWith(`${targetShort}[`)) return true;
  }
  return false;
}

function headingMatchesDynamic(headingName: string, dynamicTests: readonly string[]): boolean {
  if (!dynamicTests.length) return false;
  for (const target of dynamicTests) {
    const targetShort = target.includes("::") ? target.slice(target.indexOf("::") + 2) : target;
    const targetDot = targetShort.split("::").join(".");
    if (
      headingName === targetShort
      || headingName === targetDot
      || headingName.startsWith(`${targetShort}[`)
      || headingName.startsWith(`${targetDot}[`)
    ) {
      return true;
    }
  }
  return false;
}

function scanFailureBlocksForShortCircuit(
  logText: string,
  filterDynamic: readonly string[] | null,
): { readonly shortCircuited: boolean; readonly excerpt: string; readonly sawHeading: boolean } {
  let currentName: string | null = null;
  let sawHeading = false;
  let sawAssertionError = false;
  let sawBehavioral = false;
  let fileExistLine: string | null = null;

  const flushSection = (): { readonly shortCircuited: boolean; readonly excerpt: string } | null => {
    if (currentName !== null && sawAssertionError && !sawBehavioral && fileExistLine !== null) {
      return {
        shortCircuited: true,
        excerpt: `${currentName}: ${codePoints(fileExistLine).slice(0, POSITIVE_LINE_CHARS).join("")}`,
      };
    }
    return null;
  };

  for (const rawLine of pySplitlines(logText)) {
    const trimmed = pyStrip(rawLine);
    const heading = /^_+\s+(.+?)\s+_+$/u.exec(trimmed);
    if (heading) {
      const hit = flushSection();
      if (hit !== null) return { ...hit, sawHeading };
      sawHeading = true;
      const name = pyStrip(heading[1] as string);
      currentName = filterDynamic === null || headingMatchesDynamic(name, filterDynamic) ? name : null;
      sawAssertionError = false;
      sawBehavioral = false;
      fileExistLine = null;
      continue;
    }
    if (SUMMARY_INFO_RE.test(rawLine) || PYTEST_SUMMARY_RE.test(rawLine)) {
      const hit = flushSection();
      if (hit !== null) return { ...hit, sawHeading };
      currentName = null;
      sawAssertionError = false;
      sawBehavioral = false;
      fileExistLine = null;
      continue;
    }
    if (currentName === null) continue;
    if (trimmed.startsWith("> ")) {
      if (fileExistLine === null && FILE_EXISTENCE_ASSERT_RE.test(trimmed)) {
        fileExistLine = trimmed;
      }
      continue;
    }
    if (!trimmed.startsWith("E ") && !trimmed.startsWith("E\t")) continue;
    const body = pyStrip(trimmed.slice(1));
    if (!sawAssertionError) {
      if (SHORT_CIRCUIT_EXC_PREFIX_RE.test(body) || NON_ASSERT_EXC_PREFIX_RE.test(body)) {
        return { shortCircuited: true, excerpt: `${currentName}: ${codePoints(trimmed).slice(0, POSITIVE_LINE_CHARS).join("")}`, sawHeading };
      }
      if (!ASSERTION_EXC_PREFIX_RE.test(body) && body.includes(SHORT_CIRCUIT_TAG)) {
        return { shortCircuited: true, excerpt: `${currentName}: ${codePoints(trimmed).slice(0, POSITIVE_LINE_CHARS).join("")}`, sawHeading };
      }
    }
    if (ASSERTION_EXC_PREFIX_RE.test(body)) {
      sawAssertionError = true;
    }
    if (hasBehavioralEnvelope(body)) {
      sawBehavioral = true;
    }
    if (fileExistLine === null && FILE_EXISTENCE_ASSERT_RE.test(body)) {
      fileExistLine = trimmed;
    }
  }
  const lastHit = flushSection();
  if (lastHit !== null) return { ...lastHit, sawHeading };
  return { shortCircuited: false, excerpt: "", sawHeading };
}

/** 识别基线裸跑中动态用例是否发生模块缺失/探针早夭/文件存在性前置断言短路。 */
export function detectBaselineShortCircuits(
  logText: string,
  dynamicTests: readonly string[],
): { readonly shortCircuited: boolean; readonly excerpt: string } {
  if (!dynamicTests.length || !pyStrip(logText)) return { shortCircuited: false, excerpt: "" };
  const summaryEntries = parseSummaryReports(logText);
  for (const entry of summaryEntries) {
    if (!nodeMatchesDynamic(entry.node, dynamicTests)) continue;
    if (SHORT_CIRCUIT_EXC_PREFIX_RE.test(entry.rest) || NON_ASSERT_EXC_PREFIX_RE.test(entry.rest)) {
      return { shortCircuited: true, excerpt: codePoints(pyStrip(entry.raw)).slice(0, POSITIVE_LINE_CHARS).join("") };
    }
    if (!ASSERTION_EXC_PREFIX_RE.test(entry.rest) && entry.rest.includes(SHORT_CIRCUIT_TAG)) {
      return { shortCircuited: true, excerpt: codePoints(pyStrip(entry.raw)).slice(0, POSITIVE_LINE_CHARS).join("") };
    }
    if (ASSERTION_EXC_PREFIX_RE.test(entry.rest) && !hasBehavioralEnvelope(entry.rest) && FILE_EXISTENCE_ASSERT_RE.test(entry.rest)) {
      return { shortCircuited: true, excerpt: codePoints(pyStrip(entry.raw)).slice(0, POSITIVE_LINE_CHARS).join("") };
    }
  }
  const blockResult = scanFailureBlocksForShortCircuit(logText, dynamicTests);
  if (blockResult.shortCircuited) {
    return { shortCircuited: true, excerpt: blockResult.excerpt };
  }
  if (summaryEntries.length === 0 && !blockResult.sawHeading) {
    for (const rawLine of pySplitlines(logText)) {
      const trimmed = pyStrip(rawLine);
      if (SHORT_CIRCUIT_EXC_PREFIX_RE.test(trimmed) || (!ASSERTION_EXC_PREFIX_RE.test(trimmed) && trimmed.includes(SHORT_CIRCUIT_TAG))) {
        return { shortCircuited: true, excerpt: codePoints(trimmed).slice(0, POSITIVE_LINE_CHARS).join("") };
      }
    }
  }
  return { shortCircuited: false, excerpt: "" };
}

function unquoteDiffPath(raw: string): string {
  const trimmed = pyStrip(raw);
  if (!(trimmed.startsWith("\"") && trimmed.endsWith("\"") && trimmed.length >= 2)) {
    return trimmed;
  }
  const inner = trimmed.slice(1, -1);
  const bytes: number[] = [];
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i] as string;
    if (ch !== BS || i + 1 >= inner.length) {
      for (const b of Buffer.from(ch, "utf8")) bytes.push(b);
      continue;
    }
    const nxt = inner[i + 1] as string;
    if (nxt >= "0" && nxt <= "7" && i + 3 < inner.length && /^[0-7]{3}$/u.test(inner.slice(i + 1, i + 4))) {
      bytes.push(Number.parseInt(inner.slice(i + 1, i + 4), 8));
      i += 3;
      continue;
    }
    i += 1;
    const mapped = nxt === "t" ? "\t" : nxt === "n" ? "\n" : nxt === "r" ? "\r" : nxt;
    for (const b of Buffer.from(mapped, "utf8")) bytes.push(b);
  }
  return Buffer.from(bytes).toString("utf8");
}

function normalizeDiffPath(raw: string, requireABPrefix: boolean): string | null {
  let cleaned = pyStrip(raw);
  const tabIdx = cleaned.indexOf("\t");
  if (tabIdx >= 0) cleaned = cleaned.slice(0, tabIdx);
  cleaned = unquoteDiffPath(cleaned);
  if (requireABPrefix) {
    if (cleaned === "/dev/null") return null;
    if (!(cleaned.startsWith("a/") || cleaned.startsWith("b/"))) return "";
    cleaned = cleaned.slice(2);
  }
  cleaned = pyStrip(cleaned);
  if (!cleaned) return "";
  if (cleaned.includes(BS) || cleaned.startsWith("/") || /^[A-Za-z]:/u.test(cleaned)) return "";
  const parts = cleaned.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return "";
  return cleaned;
}

function parseDiffGitHeader(rawLine: string): [string, string] | null {
  const m = /^diff --git ("(?:\\.|[^"\\])+"|\S+) ("(?:\\.|[^"\\])+"|\S+)$/u.exec(rawLine);
  if (m) return [m[1] as string, m[2] as string];
  const rest = rawLine.slice("diff --git ".length);
  if (!rest.startsWith("a/")) return null;
  const splits: [string, string][] = [];
  let searchFrom = 2;
  while (true) {
    const idx = rest.indexOf(" b/", searchFrom);
    if (idx < 0) break;
    const left = rest.slice(0, idx);
    const right = rest.slice(idx + 1);
    if (left.slice(2) === right.slice(2)) return [left, right];
    splits.push([left, right]);
    searchFrom = idx + 3;
  }
  return splits.length === 1 ? (splits[0] as [string, string]) : null;
}

/** 解析 git unified diff 中全部新增/修改/删除的目标仓库相对 POSIX 路径（按 hunk 行计数跳过正文，防止正文中 `--- ` / `+++ ` 被误判为文件头）。 */
export function parsePatchPaths(patchText: string): { readonly paths: string[]; readonly error: string | null } {
  const paths = new Set<string>();
  let sawHeader = false;
  let oldRem = 0;
  let newRem = 0;
  let inBinaryPatch = false;
  for (const rawLine of pySplitlines(patchText)) {
    if (inBinaryPatch) {
      if (rawLine === "" || BINARY_PATCH_DATA_RE.test(rawLine)) continue;
      inBinaryPatch = false;
    }
    if (oldRem > 0 || newRem > 0) {
      if (rawLine === "" || rawLine.startsWith(" ")) {
        oldRem = Math.max(0, oldRem - 1);
        newRem = Math.max(0, newRem - 1);
        continue;
      }
      if (rawLine.startsWith("-")) {
        oldRem = Math.max(0, oldRem - 1);
        continue;
      }
      if (rawLine.startsWith("+")) {
        newRem = Math.max(0, newRem - 1);
        continue;
      }
      if (rawLine.startsWith(BS)) {
        continue;
      }
      oldRem = 0;
      newRem = 0;
    }
    if (rawLine === "GIT binary patch") {
      inBinaryPatch = true;
      continue;
    }
    const hunk = HUNK_HEADER_RE.exec(rawLine);
    if (hunk) {
      oldRem = hunk[2] !== undefined ? Number(hunk[2]) : 1;
      newRem = hunk[4] !== undefined ? Number(hunk[4]) : 1;
      continue;
    }
    if (SYMLINK_MODE_RE.test(rawLine)) {
      return { paths: [], error: `positive.patch 禁止创建或修改符号链接（mode 120000）：${rawLine.slice(0, 120)}` };
    }
    if (rawLine.startsWith("diff --git ")) {
      sawHeader = true;
      const sides = parseDiffGitHeader(rawLine);
      if (!sides) return { paths: [], error: `positive.patch 含无法解析的 diff 头：${rawLine.slice(0, 120)}` };
      for (const side of sides) {
        const norm = normalizeDiffPath(side, true);
        if (norm === "") return { paths: [], error: `positive.patch 含非法路径（须带 a/ 或 b/ 前缀，禁止绝对路径、盘符、.. 或反斜杠）：${side}` };
        if (norm !== null) paths.add(norm);
      }
    } else if (rawLine.startsWith("--- ") || rawLine.startsWith("+++ ")) {
      sawHeader = true;
      const side = rawLine.slice(4);
      const norm = normalizeDiffPath(side, true);
      if (norm === "") return { paths: [], error: `positive.patch 含非法路径头（须带 a/ 或 b/ 前缀）：${rawLine.slice(0, 120)}` };
      if (norm !== null) paths.add(norm);
    } else if (
      rawLine.startsWith("rename from ")
      || rawLine.startsWith("rename to ")
      || rawLine.startsWith("copy from ")
      || rawLine.startsWith("copy to ")
    ) {
      sawHeader = true;
      const side = rawLine.startsWith("rename from ")
        ? rawLine.slice(12)
        : rawLine.startsWith("rename to ") || rawLine.startsWith("copy from ")
          ? rawLine.slice(10)
          : rawLine.slice(8);
      const norm = normalizeDiffPath(side, false);
      if (norm === "") return { paths: [], error: `positive.patch 含非法重命名/复制路径：${rawLine.slice(0, 120)}` };
      if (norm !== null) paths.add(norm);
    }
  }
  if (!sawHeader || paths.size === 0) {
    return { paths: [], error: "positive.patch 没有任何可解析的 git diff 文件路径头" };
  }
  return { paths: [...paths].sort(cmpCodePoints), error: null };
}

/** 补丁范围预探路：核对 positive.patch 修改/新增的每条路径都在当前合同 Scope 允许范围内且不碰 forbidden_paths、node_modules 或 tests/。 */
export function patchScopeProblems(hub: Hub, ts: PyDict, patchPath: string): string[] {
  if (!isFile(patchPath)) return [`找不到补丁文件：${POSITIVE_PATCH_FILE}`];
  const parsed = parsePatchPaths(pyDecodeUtf8Replace(readFileSync(patchPath)));
  if (parsed.error !== null) return [parsed.error];
  const hardViolations: string[] = [];
  for (const rel of parsed.paths) {
    const lower = rel.toLowerCase();
    const segments = lower.split("/");
    if (lower === "tests" || lower.startsWith("tests/")) {
      hardViolations.push(`${rel}（命中 tests/ 禁区）`);
      continue;
    }
    if (segments.includes("node_modules")) {
      hardViolations.push(`${rel}（命中 node_modules 禁区）`);
      continue;
    }
    if (segments.includes(".git")) {
      hardViolations.push(`${rel}（命中 .git 禁区）`);
    }
  }
  const [, jsonPath] = contractPaths(hub, ts);
  if (!isFile(jsonPath)) {
    return hardViolations.length
      ? [`positive.patch 触碰了禁止修改的路径：${hardViolations.join("、")}`]
      : [];
  }
  const contractJson = loads(readText(jsonPath) || "{}");
  const scope = pyGet(contractJson, "scope");
  if (!(scope instanceof Map)) {
    return hardViolations.length
      ? [`positive.patch 触碰了禁止修改的路径：${hardViolations.join("、")}`]
      : [];
  }
  const allowedMod = pyIter(pyGet(scope, "allowed_modified_files") ?? []).map(pyStrValue);
  const allowedNew = pyIter(pyGet(scope, "allowed_new_files") ?? []).map(pyStrValue);
  const forbidden = pyIter(pyGet(scope, "forbidden_paths") ?? []).map(pyStrValue);
  const allowedUnion = [...allowedMod, ...allowedNew];
  const allowedCompiled = compilePatterns(allowedUnion, true);
  const forbiddenCompiled = compilePatterns(forbidden, true);
  const violations: string[] = [...hardViolations];
  const hardSet = new Set(hardViolations.map((msg) => msg.slice(0, msg.indexOf("（"))));
  for (const rel of parsed.paths) {
    if (hardSet.has(rel)) continue;
    if (forbiddenCompiled.length > 0 && matches(forbiddenCompiled, rel)) {
      violations.push(`${rel}（命中合同 forbidden_paths）`);
      continue;
    }
    if (allowedCompiled.length === 0 || !matches(allowedCompiled, rel)) {
      violations.push(`${rel}（不在合同 allowed_modified_files ∪ allowed_new_files 中）`);
    }
  }
  if (violations.length) {
    return [
      `positive.patch 触碰了当前合同 Scope 之外或禁止修改的路径：${violations.join("、")}。`
      + `合同允许范围：${allowedUnion.slice(0, 12).join("、") || "（空）"}。`
      + "要么哨兵桩改错了文件，要么合同 Scope 漏了必改文件（请发阻塞/提问请上游修正合同）",
    ];
  }
  return [];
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
 * kit_hub.positive_check：战前门禁交的正例（兼容直接调用旧入口）。
 * 交回 [退回的话, 记进 ts["oracle"]["positive"] 的记录]；旧任务的热修补两样都没交时交回 [[], null]。
 */
export async function positiveCheck(hub: Hub, ts: PyDict, workspace: string, output: PyValue,
  deps: PositiveDeps = REAL_GATE_POST_DEPS): Promise<[string[], PyDict | null]> {
  const expected = gateFile(ts, "baseline");
  const nodes = pyGet(output, "static_tests");
  const dynRaw = pyGet(output, "dynamic_tests");
  const named = pyGet(output, "positive_patch_file");
  if (nodes === null && dynRaw === null && named === null) return positiveExempt(hub, ts) ? [[], null] : [[POSITIVE_MISSING.replace("%s", () => expected)], null];
  const problem = positiveFieldsProblem(workspace, expected, nodes, named);
  if (problem !== null) return [[problem], null];
  const tests = [...(nodes as string[])];
  const dynamicTests: string[] = [];
  if (dynRaw !== null) {
    if (!Array.isArray(dynRaw) || !dynRaw.every((node) => typeof node === "string" && pyStrip(node) !== "")) {
      return [[`dynamic_tests 要是动态探针用例的 pytest 节点名列表（字符串数组），收到的是 ${pyReprValue(dynRaw)}`], null];
    }
    const strayDyn = (dynRaw as string[]).filter((node) => !node.startsWith(`${expected}::`));
    if (strayDyn.length) return [[`dynamic_tests 只能列 ${expected} 里的用例（节点名以“${expected}::”开头）：${strayDyn.slice(0, 8).join("、")}`], null];
    const staticSet = new Set(tests);
    const overlap = (dynRaw as string[]).filter((node) => staticSet.has(node));
    if (overlap.length) return [[`static_tests 与 dynamic_tests 必须互斥，存在重叠用例：${overlap.slice(0, 8).join("、")}`], null];
    dynamicTests.push(...(dynRaw as string[]));
  }
  const record: PyDict = new Map<string, PyValue>([["tests", tests]]);
  if (dynamicTests.length) record.set("dynamic_tests", dynamicTests);
  const hasPatch = named === POSITIVE_PATCH_FILE;
  if (tests.length || hasPatch) {
    const patchPath = purePathStr(workspace, POSITIVE_PATCH_FILE);
    const scopeErrs = patchScopeProblems(hub, ts, patchPath);
    if (scopeErrs.length) return [scopeErrs, null];
    const patchText = isFile(patchPath) ? pyDecodeUtf8Replace(readFileSync(patchPath)) : "";
    const inventedErrs = checkStubPatchInventedExports(hub, ts, patchText);
    if (inventedErrs.length) return [inventedErrs, null];
    const problems = await positiveRun(hub, ts, workspace, expected, tests, record, deps, dynamicTests);
    if (problems.length) return [problems, null];
  }
  ts.set("positive_gate", true);
  await hub.appendEvent("gate.positive", [["task", pyItem(ts, "task")], ["tests", BigInt(tests.length)], ["patch", record.get("patch") ?? null]]);
  return [[], record];
}

/** kit_hub.scratch_worktree 的这一处用法（accept.ts 引不了 runexec.ts）：基线上的临时 worktree，先执行准备动作再挂载依赖，finally 零穿透摘除后再删 worktree。 */
async function withScratch<T>(
  hub: Hub,
  commit: string,
  deps: PositiveDeps,
  prepare: (path: string) => T | null,
  fn: (path: string) => Promise<T>,
): Promise<T> {
  const prefix = `${codePoints(purePathName(hub.repo)).slice(0, 16).join("")}-hub-positive-`;
  const path = purePathStr(await deps.mkdtemp(prefix, purePathStr(await deps.worktreeRoot(hub.repo))));
  rmdirSync(path);
  await addWorktree(hub, path, commit);
  let detachFailed = false;
  try {
    const early = prepare(path);
    if (early !== null) return early;
    let mounts: ReturnType<typeof mountReadonlyNodeModules>;
    try {
      mounts = mountReadonlyNodeModules(hub.repo, path);
    } catch (error) {
      if (error instanceof Error && (error as Error & { mountRollbackIncomplete?: boolean }).mountRollbackIncomplete) {
        detachFailed = true;
      }
      throw error;
    }
    try {
      return await fn(path);
    } finally {
      try {
        mounts.detachAll();
      } catch (error) {
        detachFailed = true;
        throw error;
      }
    }
  } finally {
    if (!detachFailed) {
      spawnSync("git", ["worktree", "remove", "--force", path], { cwd: hub.repo, stdio: "ignore", windowsHide: true });
    }
  }
}

/** 校验动态用例在哨兵桩副本上的 pytest 结果：0 error、0 skip/xfail/xpass、0 短路/用法错、至少 1 条失败且全部是真实业务 AssertionError。 */
export function dynamicPositiveProblems(
  result: { readonly exit_code: number | null; readonly timed_out: boolean },
  logPath: string,
  scratch: string,
): string[] {
  const text = isFile(logPath) ? pyDecodeUtf8Replace(readFileSync(logPath)) : "";
  if (result.timed_out) {
    return [`正例上的 dynamic_tests ${POSITIVE_TIMEOUT} 秒没跑完：${LF}${positiveScrub(tail(text, 15n), scratch)}`];
  }
  const usageErr = detectBaselineUsageError(text);
  if (usageErr !== null) {
    return [`打上 positive.patch 哨兵桩后 dynamic_tests 出现探针用法错误（零容忍）：${usageErr}`];
  }
  const summaryEntries = parseSummaryReports(text);
  for (const entry of summaryEntries) {
    if (
      SHORT_CIRCUIT_EXC_PREFIX_RE.test(entry.rest)
      || (!ASSERTION_EXC_PREFIX_RE.test(entry.rest) && entry.rest.includes(SHORT_CIRCUIT_TAG))
    ) {
      return [`打上 positive.patch 哨兵桩后 dynamic_tests 依然发生探针短路：${LF}${positiveScrub(entry.raw, scratch)}`];
    }
    if (NON_ASSERT_EXC_PREFIX_RE.test(entry.rest)) {
      return [`打上 positive.patch 哨兵桩后 dynamic_tests 依然崩溃在非业务断言异常：${LF}${positiveScrub(entry.raw, scratch)}`];
    }
  }
  const blockShort = scanFailureBlocksForShortCircuit(text, null);
  if (blockShort.shortCircuited) {
    return [`打上 positive.patch 哨兵桩后 dynamic_tests 依然发生探针短路：${LF}${positiveScrub(blockShort.excerpt, scratch)}`];
  }
  if (result.exit_code === 0) {
    return [POSITIVE_DYNAMIC_ALL_PASSED];
  }
  const [counts] = pytestOutcomes(logPath);
  const soft = SOFT_OUTCOMES.filter((name) => pyTruthy(counts.get(name) ?? null)).map((name) => `${pyPercentD(counts.get(name))} 个 ${name}`);
  if (pyTruthy(counts.get("errors") ?? null)) {
    const failures = positiveFailures(text, scratch);
    return [`打上 positive.patch 哨兵桩后 dynamic_tests 有 ${pyPercentD(counts.get("errors") as PyValue)} 个 error（setup/夹具失败）：${LF}${failures.length ? failures.join(LF) : positiveScrub(tail(text, 15n), scratch)}`];
  }
  if (soft.length) {
    return [`打上 positive.patch 哨兵桩后 dynamic_tests 有 ${soft.join("、")}：dynamic_tests 不许 skip、xfail 或 xpass`];
  }
  if (result.exit_code !== 1 || !pyTruthy(counts.get("failed") ?? null)) {
    return [`打上 positive.patch 哨兵桩后 dynamic_tests 退出码为 ${result.exit_code === null ? "None" : String(result.exit_code)}（期望 1 且至少 1 条业务断言失败）：${LF}${positiveScrub(tail(text, 15n), scratch)}`];
  }
  if (summaryEntries.length === 0) {
    return [`打上 positive.patch 哨兵桩后 dynamic_tests 未产出可解析的 FAILED 摘要行：${LF}${positiveScrub(tail(text, 15n), scratch)}`];
  }
  for (const entry of summaryEntries) {
    if (entry.status !== "FAILED") {
      return [`打上 positive.patch 哨兵桩后 dynamic_tests 存在非 FAILED 条目：${positiveScrub(entry.raw, scratch)}`];
    }
    if (!ASSERTION_EXC_PREFIX_RE.test(entry.rest)) {
      return [`打上 positive.patch 哨兵桩后 dynamic_tests 失败不是真实业务 AssertionError：${positiveScrub(entry.raw, scratch)}`];
    }
    if (!hasBehavioralEnvelope(entry.rest) && FILE_EXISTENCE_ASSERT_RE.test(entry.rest)) {
      return [`打上 positive.patch 哨兵桩后 dynamic_tests 仍在文件存在性前置断言处短路，未到达真实业务值断言：${LF}${positiveScrub(entry.raw, scratch)}`];
    }
  }
  return [];
}

/** kit_hub.positive_run：正例在副本上跑（静态全绿 + 动态哨兵必达真实业务 AssertionError 且必败）。补丁与日志存进 3-gate-pre 的 evidence。 */
export async function positiveRun(hub: Hub, ts: PyDict, workspace: string, expected: string, nodes: readonly string[], record: PyDict,
  deps: PositiveDeps, dynamicNodes: readonly string[] = []): Promise<string[]> {
  const evidence = purePathStr(hub.taskDir(`${pyStrValue(pyItem(ts, "task"))}-3-gate-pre`), "evidence");
  mkdirSync(evidence, { recursive: true });
  const stamp = utcCompact();
  const patch = purePathStr(evidence, `positive-${stamp}.patch`);
  const logPath = purePathStr(evidence, `positive-${stamp}.log`);
  const dynamicLogPath = purePathStr(evidence, `positive-dynamic-${stamp}.log`);
  copyFileSync(purePathStr(workspace, POSITIVE_PATCH_FILE), patch);
  record.set("patch", relative(patch, hub.repo));
  if (nodes.length) record.set("log", relative(logPath, hub.repo));
  if (dynamicNodes.length) {
    record.set("dynamic_tests", [...dynamicNodes]);
    record.set("dynamic_log", relative(dynamicLogPath, hub.repo));
  }
  return withScratch(
    hub,
    pyStrValue(pyItem(ts, "base_head")),
    deps,
    (scratch) => {
      // 先在未挂载 node_modules 联接前打补丁，既杜绝 git apply 经联接写入主仓，又让补丁新增的 @themis/* 包能被随后挂载
      const applied = spawnSync("git", ["apply", "--whitespace=nowarn", patch], { cwd: scratch, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      if (applied.status !== 0) {
        const out = pyDecodeUtf8Replace(Buffer.concat([applied.stdout, applied.stderr]));
        return [`正例补丁打不上基线（git apply 退出码 ${applied.status ?? -1}）：${LF}${positiveScrub(tail(out, 10n), scratch)}`];
      }
      const target = purePathStr(scratch, expected);
      mkdirSync(purePathParent(target), { recursive: true });
      copyFileSync(purePathStr(workspace, expected), target);
      return null;
    },
    async (scratch) => {
      if (nodes.length) {
        const pytestRoot = mkdtempSync(join(tmpdir(), "themis-positive-pytest-"));
        let result;
        try {
          result = await deps.runSupervised([...kernelPytest(), ...nodes, "-rfE", "-vv", "--tb=no"], {
            // 同一秒里又核验一次时照新的写（补丁也是照新的复制）
            cwd: scratch, env: [...kernelPytestEnv(pytestRoot, scratch)], stdout: { path: logPath, how: "truncate" }, stderr: "stdout", timeout: POSITIVE_TIMEOUT, grace: 15,
            handleSignals: true,
          });
        } finally {
          rmSync(pytestRoot, { recursive: true, force: true });
        }
        const text = pyDecodeUtf8Replace(readFileSync(logPath));
        const [counts] = pytestOutcomes(logPath);
        const soft = SOFT_OUTCOMES.filter((name) => pyTruthy(counts.get(name) ?? null)).map((name) => `${pyPercentD(counts.get(name))} 个 ${name}`);
        if (!(result.exit_code === 0 && !result.timed_out && !soft.length)) {
          if (result.timed_out) {
            return [`正例上的静态用例 ${POSITIVE_TIMEOUT} 秒没跑完（静态断言几秒就该跑完，要等的行为放进探针用例、不列进 static_tests）：${LF}${positiveScrub(tail(text, 15n), scratch)}`];
          }
          if (result.exit_code === 0) return [`正例上的静态用例有 ${soft.join("、")}：static_tests 列的用例都要真的跑过，不许 skip、xfail`];
          const failures = positiveFailures(text, scratch);
          return ["正例补丁打在基线上之后，static_tests 里这些用例没过（pytest 退出码 "
            + `${result.exit_code === null ? "None" : String(result.exit_code)}）：断言多半钉了被改文件里同类条目没有的写法，`
            + `照既有写法改断言；正例自己漏了合同写死的片段的，补正例。${LF}${failures.length ? failures.join(LF) : positiveScrub(tail(text, 15n), scratch)}`];
        }
      }

      if (dynamicNodes.length) {
        const pytestRoot2 = mkdtempSync(join(tmpdir(), "themis-positive-dyn-pytest-"));
        let dynResult;
        try {
          dynResult = await deps.runSupervised([...kernelPytest(), ...dynamicNodes, "-rfE", "-vv", "--tb=short"], {
            cwd: scratch, env: [...kernelPytestEnv(pytestRoot2, scratch)], stdout: { path: dynamicLogPath, how: "truncate" }, stderr: "stdout", timeout: POSITIVE_TIMEOUT, grace: 15,
            handleSignals: true,
          });
        } finally {
          rmSync(pytestRoot2, { recursive: true, force: true });
        }
        const dynProblems = dynamicPositiveProblems(dynResult, dynamicLogPath, scratch);
        if (dynProblems.length) return dynProblems;
      }

      return [];
    },
  );
}
