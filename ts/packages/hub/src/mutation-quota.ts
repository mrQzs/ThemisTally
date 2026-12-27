// G3 战后变异动态配额、candidate.patch Hunk 作用域、必测接线、equivalent 硬双锁、
// candidate_defects 双原文反查、--deselect 派生执行清单与 7-audit-post 逐条裁决校验。
import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readText } from "@themis/base/fsutil";
import { pyGet, pyIter, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import type { PyDict, PyKey, PyValue } from "@themis/base/pyjson";
import { firstLinkComponent } from "@themis/base/pypath";
import { codePoints, pyStrip } from "@themis/base/pyre";
import { contractPaths } from "./contract.ts";
import type { Hub } from "./mailbox.ts";
import { extractNormativeContract, locateNormalizedSubstring } from "./normative.ts";

export interface MutationQuota {
  minTotal: number;
  maxTotal: number;
}

export interface CandidatePatchStats {
  executableLines: number;
  executableLinesByFile: Map<string, number>;
  hasNewFileOrCrossFileWiring: boolean;
  modifiedRanges: Map<string, Array<[number, number]>>;
}

export interface MutationQuotaInput {
  spec: PyValue;
  output: PyValue;
  workspace: string;
  changedNonTestFiles: readonly string[];
  patchText: string;
  unmutatedCount: number;
}

const MIN_TOTAL_BASE = 4;
const QUOTA_CAP = 24;
const LINES_PER_QUOTA = 25;
const HUNK_CONTEXT = 3;
const PER_FILE_MIN = 5;
const PER_FILE_MAX = 12;
const PER_FILE_LINES = 20;
const LITERAL_RATIO = 0.25;
const LITERAL_FLOOR = 2;
const EQUIVALENT_HARD_CAP = 2;
const EQUIVALENT_RATIO = 0.15;
const NOISE_OLD_RE = /^(?:console|logger|log)\.(?:debug|info|warn|trace)\s*\(/u;
const WIRING_TOKEN_RE = /\b(?:import|export|require)\b/u;

const META_REQUIRED_KEYS = [
  "name",
  "category",
  "equivalent_kind",
  "equivalent_guard_file",
  "equivalent_guard_quote",
] as const;
const META_CATEGORIES = new Set([
  "WIRING_OR_REGISTRATION",
  "BRANCH_OR_BOUNDARY",
  "STATE_OR_DATAFLOW",
  "LITERAL_OR_CONST",
]);
const META_EQUIVALENT_KINDS = new Set([
  "NONE",
  "DEAD_DEFENSIVE_BRANCH",
  "OBSERVATIONALLY_IDENTICAL_MATH",
  "NON_CONTRACTUAL_LOG_OR_METRIC",
  "EXHAUSTIVE_NEVER_BRANCH",
  "IDEMPOTENT_FAST_PATH",
  "DEFENSIVE_UPSTREAM_GUARD",
]);
const RULING_KEYS = ["test", "ruling", "normative_evidence_quote", "note"] as const;
const RULING_VALUES = new Set([
  "CONFIRMED_CONTRACT_BUG",
  "DISMISSED_UNDEFINED_BOUNDARY",
  "DISMISSED_GATE_TEST_DEFECT",
]);
const ABSENT_SENTINEL = "ABSENT_IN_NORMATIVE_CONTRACT";
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;
const DOD_ITEM_RE = /^\s*-\s*(D\d+)[：:]/u;
const WHERE_LINE_RE = /^(.+?):L?\d+(?:(?::\d+)?(?:[-–]L?\d+(?::\d+)?)?)?$/u;

const isDict = (value: PyValue | undefined): value is PyDict => value instanceof Map;

function normalizePosix(pathText: string): string {
  return pathText.replace(/\\/gu, "/").replace(/^\.\//u, "");
}

function normalizeLf(text: string): string {
  return text.replace(/\r\n/gu, "\n").replace(/\r/gu, "\n");
}

function isSafeRelPosixPath(rel: string): boolean {
  if (!rel) return false;
  if (rel.includes("\\") || rel.startsWith("/") || /^[a-zA-Z]:/u.test(rel) || rel.includes("\0")) return false;
  return !rel.split("/").includes("..");
}

function readWorkspaceRegularFile(workspace: string, rel: string): string | null {
  if (!isSafeRelPosixPath(rel)) return null;
  try {
    if (firstLinkComponent(workspace, rel) !== null) return null;
  } catch {
    return null;
  }
  const full = join(workspace, rel);
  try {
    if (!statSync(full).isFile()) return null;
    return readFileSync(full, "utf8");
  } catch {
    return null;
  }
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

function foldWs(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function isSelfReferentialQuote(foldedQuote: string, foldedOld: string): boolean {
  if (!foldedOld) return false;
  if (foldedQuote === foldedOld) return true;
  if (foldedOld.includes(foldedQuote)) return true;
  if (foldedQuote.includes(foldedOld) && codePoints(foldedQuote).length < codePoints(foldedOld).length + 12) {
    return true;
  }
  return false;
}

function tryReadSingleRegularUtf8(workspace: string, cand: string): { text: string | null; blocked: boolean } {
  if (!isSafeRelPosixPath(cand)) return { text: null, blocked: true };
  try {
    if (firstLinkComponent(workspace, cand) !== null) return { text: null, blocked: true };
  } catch {
    return { text: null, blocked: true };
  }
  const full = join(workspace, cand);
  let lst: ReturnType<typeof lstatSync>;
  try {
    lst = lstatSync(full);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return { text: null, blocked: false };
    return { text: null, blocked: true };
  }
  if (lst.isSymbolicLink() || !lst.isFile()) {
    return { text: null, blocked: true };
  }
  try {
    const bytes = readFileSync(full);
    return { text: STRICT_UTF8.decode(bytes), blocked: false };
  } catch {
    return { text: null, blocked: true };
  }
}

function resolveWorkspaceRegularFileWithSrcFallback(
  workspace: string,
  rawPath: string,
): { text: string | null; resolvedPath: string; blocked: boolean } {
  const norm = normalizePosix(rawPath.trim());
  if (!norm || !isSafeRelPosixPath(norm)) {
    return { text: null, resolvedPath: norm, blocked: true };
  }
  const primary = tryReadSingleRegularUtf8(workspace, norm);
  if (primary.text !== null) {
    return { text: primary.text, resolvedPath: norm, blocked: false };
  }
  if (primary.blocked) {
    return { text: null, resolvedPath: norm, blocked: true };
  }
  if (norm.startsWith("src/") && norm.length > 4) {
    const stripped = norm.slice(4);
    if (isSafeRelPosixPath(stripped)) {
      const fallback = tryReadSingleRegularUtf8(workspace, stripped);
      if (fallback.text !== null) {
        return { text: fallback.text, resolvedPath: stripped, blocked: false };
      }
      if (fallback.blocked) {
        return { text: null, resolvedPath: norm, blocked: true };
      }
    }
  }
  return { text: null, resolvedPath: norm, blocked: false };
}

function matchesDefectName(declared: string, nodeid: string): boolean {
  return declared === nodeid
    || nodeid.endsWith(`::${declared}`)
    || (nodeid.split("::").at(-1) as string).split("[")[0] === declared;
}

function stripDiffPrefix(rawPath: string, prefix: string): string {
  let clean = rawPath.trim();
  const tabIdx = clean.indexOf("\t");
  if (tabIdx >= 0) clean = clean.slice(0, tabIdx).trim();
  if (clean.startsWith('"') && clean.endsWith('"') && clean.length >= 2) {
    clean = clean.slice(1, -1);
  }
  if (clean.startsWith(prefix)) clean = clean.slice(prefix.length);
  return normalizePosix(clean);
}

function mergeRanges(raw: readonly [number, number][]): Array<[number, number]> {
  if (raw.length === 0) return [];
  const sorted = [...raw].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [[sorted[0]![0], sorted[0]![1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [start, end] = sorted[i]!;
    const prev = merged[merged.length - 1]!;
    if (prev[1] + 1 >= start) {
      if (end > prev[1]) prev[1] = end;
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function isExecutableAddedContent(content: string): boolean {
  const trimmed = content.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) return false;
  return true;
}

function lineNumberAtOffset(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

function findAllOccurrencesLineRanges(fileNorm: string, oldNorm: string): Array<[number, number]> {
  if (!oldNorm) return [];
  const lineStarts: number[] = [0];
  for (let i = 0; i < fileNorm.length; i += 1) {
    if (fileNorm.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  const ranges: Array<[number, number]> = [];
  let pos = 0;
  while (pos <= fileNorm.length - oldNorm.length) {
    const idx = fileNorm.indexOf(oldNorm, pos);
    if (idx < 0) break;
    const endIdx = oldNorm.endsWith("\n") && oldNorm.length > 1 ? idx + oldNorm.length - 2 : idx + oldNorm.length - 1;
    ranges.push([lineNumberAtOffset(lineStarts, idx), lineNumberAtOffset(lineStarts, endIdx)]);
    pos = idx + 1;
  }
  return ranges;
}

function extractDodIds(contractMd: string): Set<string> {
  const ids = new Set<string>();
  const lines = normalizeLf(contractMd).split("\n");
  let inDod = false;
  for (const line of lines) {
    if (/^##\s+/u.test(line)) {
      inDod = /^##\s+Definition of done\b/iu.test(line);
      continue;
    }
    if (!inDod) continue;
    const match = DOD_ITEM_RE.exec(line);
    if (match && match[1]) ids.add(match[1]);
  }
  return ids;
}

/** PS-1：按可变异文件数 M 与净改动可执行行数 L 计算战后变异动态配额 [minTotal, maxTotal]。 */
export function computeMutationQuota(mutatableFileCount: number, executableLines: number): MutationQuota {
  const m = Number.isFinite(mutatableFileCount) ? Math.max(0, Math.floor(mutatableFileCount)) : 0;
  const l = Number.isFinite(executableLines) ? Math.max(0, Math.floor(executableLines)) : 0;
  if (m === 0) return { minTotal: 0, maxTotal: MIN_TOTAL_BASE };
  const scaled = Math.min(QUOTA_CAP, m + MIN_TOTAL_BASE + Math.ceil(l / LINES_PER_QUOTA));
  const maxTotal = Math.max(m + MIN_TOTAL_BASE, scaled);
  return { minTotal: m, maxTotal };
}

/** PS-2：解析 candidate.patch 统计被跟踪非测试文件的候选侧修改区间、净改动行数与接线变更。 */
export function parseCandidatePatchForQuota(
  patchText: string,
  changedNonTestFiles: readonly string[],
): CandidatePatchStats {
  const empty = (): CandidatePatchStats => ({
    executableLines: 0,
    executableLinesByFile: new Map(),
    hasNewFileOrCrossFileWiring: false,
    modifiedRanges: new Map(),
  });
  if (!patchText) return empty();

  const tracked = new Set(changedNonTestFiles.map(normalizePosix));
  const rawRanges = new Map<string, Array<[number, number]>>();
  const executableLinesByFile = new Map<string, number>();
  let executableLines = 0;
  let hasNewFileOrCrossFileWiring = false;

  const lines = normalizeLf(patchText).split("\n");
  let currentFile: string | null = null;
  let currentIsNewFile = false;
  let inHunk = false;
  let hunkOldRem = 0;
  let hunkNewRem = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]!;
    if (line.startsWith("diff --git ")) {
      inHunk = false;
      hunkOldRem = 0;
      hunkNewRem = 0;
      currentIsNewFile = false;
      currentFile = null;
      const bIdx = line.indexOf(" b/");
      if (bIdx >= 0) {
        currentFile = stripDiffPrefix(line.slice(bIdx + 1), "b/");
      }
      continue;
    }
    if (line.startsWith("@@ ")) {
      const m = HUNK_HEADER_RE.exec(line);
      if (m && m[3] !== undefined) {
        inHunk = true;
        hunkOldRem = m[2] !== undefined ? Number.parseInt(m[2], 10) : 1;
        hunkNewRem = m[4] !== undefined ? Number.parseInt(m[4], 10) : 1;
        if (currentFile !== null && tracked.has(currentFile)) {
          const c = Number.parseInt(m[3], 10);
          const d = hunkNewRem;
          const start = c;
          const end = c + Math.max(d, 1) - 1;
          let list = rawRanges.get(currentFile);
          if (!list) {
            list = [];
            rawRanges.set(currentFile, list);
          }
          list.push([start, end]);
        }
      } else {
        inHunk = false;
        hunkOldRem = 0;
        hunkNewRem = 0;
      }
      continue;
    }
    const looksLikeFileHeaderTriple = line.startsWith("--- ")
      && idx + 2 < lines.length
      && lines[idx + 1]!.startsWith("+++ ")
      && HUNK_HEADER_RE.test(lines[idx + 2]!);
    const activeHunk = inHunk && (hunkOldRem > 0 || hunkNewRem > 0) && !looksLikeFileHeaderTriple;
    if (!activeHunk) {
      if (line.startsWith("new file mode ")) {
        currentIsNewFile = true;
        if (currentFile !== null && tracked.has(currentFile)) {
          hasNewFileOrCrossFileWiring = true;
        }
        continue;
      }
      if (line === "--- /dev/null" || line.startsWith("--- /dev/null\t")) {
        inHunk = false;
        hunkOldRem = 0;
        hunkNewRem = 0;
        currentIsNewFile = true;
        continue;
      }
      if (line.startsWith("--- ")) {
        inHunk = false;
        hunkOldRem = 0;
        hunkNewRem = 0;
        currentIsNewFile = false;
        continue;
      }
      if (line.startsWith("+++ ")) {
        inHunk = false;
        hunkOldRem = 0;
        hunkNewRem = 0;
        const target = line.slice(4).trim();
        if (target === "/dev/null" || target.startsWith("/dev/null\t")) {
          currentFile = null;
        } else {
          currentFile = stripDiffPrefix(target, "b/");
          if (currentIsNewFile && tracked.has(currentFile)) {
            hasNewFileOrCrossFileWiring = true;
          }
        }
        currentIsNewFile = false;
        continue;
      }
    }
    if (!inHunk) continue;
    if (line.startsWith("+")) {
      if (hunkNewRem > 0) hunkNewRem -= 1;
      if (currentFile !== null && tracked.has(currentFile)) {
        const content = line.slice(1);
        if (isExecutableAddedContent(content)) {
          executableLines += 1;
          executableLinesByFile.set(currentFile, (executableLinesByFile.get(currentFile) ?? 0) + 1);
          if (WIRING_TOKEN_RE.test(content)) {
            hasNewFileOrCrossFileWiring = true;
          }
        }
      }
    } else if (line.startsWith("-")) {
      if (hunkOldRem > 0) hunkOldRem -= 1;
    } else if (line.startsWith(" ") || (line === "" && (hunkOldRem > 0 || hunkNewRem > 0))) {
      if (hunkOldRem > 0) hunkOldRem -= 1;
      if (hunkNewRem > 0) hunkNewRem -= 1;
    }
  }

  const modifiedRanges = new Map<string, Array<[number, number]>>();
  for (const [file, list] of rawRanges) {
    modifiedRanges.set(file, mergeRanges(list));
  }
  return { executableLines, executableLinesByFile, hasNewFileOrCrossFileWiring, modifiedRanges };
}

/** PS-3：校验战后变异配额、单文件上限、噪音、接线、Hunk 作用域与 equivalent 双锁。 */
export function mutationQuotaProblems(input: MutationQuotaInput): string[] {
  const problems: string[] = [];
  const rawMutations = isDict(input.spec) ? pyGet(input.spec, "mutations") : null;
  const mutations = Array.isArray(rawMutations) ? rawMutations.filter(isDict) : [];
  const n = mutations.length;
  const unmutatedCount = Number.isFinite(input.unmutatedCount) ? Math.max(0, Math.floor(input.unmutatedCount)) : 0;
  const m = Math.max(0, input.changedNonTestFiles.length - unmutatedCount);
  const patchStats = parseCandidatePatchForQuota(input.patchText, input.changedNonTestFiles);
  const l = patchStats.executableLines;
  const quota = computeMutationQuota(m, l);

  // 1. mutation_meta 校验与 name 集合 1:1 对账
  const rawMeta = isDict(input.output) ? pyGet(input.output, "mutation_meta") : null;
  if (rawMeta !== null && rawMeta !== undefined && !Array.isArray(rawMeta)) {
    problems.push("mutation_meta 必须是数组");
  }
  const hasMeta = Array.isArray(rawMeta) && rawMeta.length > 0;
  const metaByName = new Map<string, {
    category: string;
    equivalentKind: string;
    guardFile: string;
    guardQuote: string;
  }>();
  const metaNames: string[] = [];
  if (hasMeta) {
    for (let index = 0; index < rawMeta.length; index += 1) {
      const i = index + 1;
      const item = rawMeta[index];
      if (!isDict(item)) {
        problems.push(`mutation_meta 第 ${i} 条不是对象`);
        continue;
      }
      const missing = META_REQUIRED_KEYS.filter((k) => !item.has(k));
      if (missing.length > 0) {
        problems.push(`mutation_meta 第 ${i} 条缺 ${missing.join("、")}`);
      }
      const allowed = new Set<string>(META_REQUIRED_KEYS);
      const extra = [...item.keys()].map(String).filter((k) => !allowed.has(k));
      if (extra.length > 0) {
        problems.push(`mutation_meta 第 ${i} 条含多余字段 ${extra.join("、")}`);
      }
      const nameVal = item.get("name");
      const categoryVal = item.get("category");
      const eqKindVal = item.get("equivalent_kind");
      const guardFileVal = item.get("equivalent_guard_file");
      const guardQuoteVal = item.get("equivalent_guard_quote");

      const name = typeof nameVal === "string" ? nameVal.trim() : "";
      if (!name) problems.push(`mutation_meta 第 ${i} 条的 name 必须是非空字符串`);
      const category = typeof categoryVal === "string" ? categoryVal : "";
      if (!META_CATEGORIES.has(category)) {
        problems.push(`mutation_meta 第 ${i} 条的 category 非法：${pyStrValue(categoryVal ?? null)}`);
      }
      const eqKind = typeof eqKindVal === "string" ? eqKindVal : "";
      if (!META_EQUIVALENT_KINDS.has(eqKind)) {
        problems.push(`mutation_meta 第 ${i} 条的 equivalent_kind 非法：${pyStrValue(eqKindVal ?? null)}`);
      }
      if (item.has("equivalent_guard_file") && typeof guardFileVal !== "string") {
        problems.push(`mutation_meta 第 ${i} 条的 equivalent_guard_file 必须是字符串`);
      }
      if (item.has("equivalent_guard_quote") && typeof guardQuoteVal !== "string") {
        problems.push(`mutation_meta 第 ${i} 条的 equivalent_guard_quote 必须是字符串`);
      }
      if (name) {
        metaNames.push(name);
        if (!metaByName.has(name)) {
          metaByName.set(name, {
            category,
            equivalentKind: eqKind,
            guardFile: typeof guardFileVal === "string" ? guardFileVal.trim() : "",
            guardQuote: typeof guardQuoteVal === "string" ? guardQuoteVal.trim() : "",
          });
        }
      }
    }

    const specNames = mutations.map((mut) => pyStrip(pyStrValue(pyGet(mut, "name") ?? "")));
    const metaCounts = new Map<string, number>();
    for (const nm of metaNames) metaCounts.set(nm, (metaCounts.get(nm) ?? 0) + 1);
    const specCounts = new Map<string, number>();
    for (const nm of specNames) specCounts.set(nm, (specCounts.get(nm) ?? 0) + 1);

    const dupMeta = [...metaCounts].filter(([, c]) => c > 1).map(([nm]) => nm);
    const dupSpec = [...specCounts].filter(([, c]) => c > 1).map(([nm]) => nm);
    const missingInMeta = [...specCounts.keys()].filter((nm) => !metaCounts.has(nm));
    const extraInMeta = [...metaCounts.keys()].filter((nm) => !specCounts.has(nm));
    if (dupMeta.length > 0 || dupSpec.length > 0 || missingInMeta.length > 0 || extraInMeta.length > 0) {
      const parts: string[] = [];
      if (missingInMeta.length > 0) parts.push(`缺少 ${missingInMeta.join("、")}`);
      if (extraInMeta.length > 0) parts.push(`多出 ${extraInMeta.join("、")}`);
      if (dupMeta.length > 0) parts.push(`meta 重复 ${dupMeta.join("、")}`);
      if (dupSpec.length > 0) parts.push(`spec 重复 ${dupSpec.join("、")}`);
      problems.push(`mutation_meta 与 mutation_spec 的 name 集合不一致：${parts.join("；")}`);
    }
  }

  // 2. 动态总配额
  if (n > quota.maxTotal) {
    problems.push(
      `变异条数 ${n} 超过本次动态配额上限 ${quota.maxTotal}（M=${m} 个可变异文件、L=${l} 行净改动）；`
      + "战后变异只打本次新增/修改的逻辑与接线，精挑分支边界与跨模块接线",
    );
  }
  if (n < quota.minTotal) {
    problems.push(
      `变异条数 ${n} 少于可变异文件数 M=${m}：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）`,
    );
  }

  // 3. 单文件上限
  const byFile = new Map<string, { displayFile: string; count: number; nonEquiv: number; equiv: number }>();
  const mutationByName = new Map<string, PyDict>();
  for (const mut of mutations) {
    const rawFile = pyStrValue(pyGet(mut, "file") ?? "");
    const normFile = normalizePosix(rawFile);
    const name = pyStrip(pyStrValue(pyGet(mut, "name") ?? ""));
    if (name && !mutationByName.has(name)) mutationByName.set(name, mut);
    const hasEquiv = pyStrip(pyStrValue(pyGet(mut, "equivalent") ?? "")).length > 0;
    let rec = byFile.get(normFile);
    if (!rec) {
      rec = { displayFile: rawFile, count: 0, nonEquiv: 0, equiv: 0 };
      byFile.set(normFile, rec);
    }
    rec.count += 1;
    if (hasEquiv) rec.equiv += 1;
    else rec.nonEquiv += 1;
  }
  for (const [normFile, rec] of byFile) {
    const fileLines = patchStats.executableLinesByFile.get(normFile) ?? 0;
    const cap = Math.max(PER_FILE_MIN, Math.min(PER_FILE_MAX, 3 + Math.ceil(fileLines / PER_FILE_LINES)));
    if (rec.count > cap) {
      problems.push(`文件 ${rec.displayFile} 上有 ${rec.count} 条变异，超过单文件上限 ${cap}`);
    }
  }

  // 4. 纯日志噪音
  for (const mut of mutations) {
    const name = pyStrValue(pyGet(mut, "name") ?? "");
    const oldTrimmed = pyStrValue(pyGet(mut, "old") ?? "").trim();
    if (NOISE_OLD_RE.test(oldTrimmed)) {
      problems.push(
        `变异 ${name} 的 old 是纯日志输出（console/logger/log 的 debug/info/warn/trace）：换成业务分支、返回值或边界条件上的变异`,
      );
    }
  }

  // 5. 必测接线
  if (patchStats.hasNewFileOrCrossFileWiring && n > 0) {
    const hasWiring = hasMeta
      ? [...metaByName.values()].some((entry) => entry.category === "WIRING_OR_REGISTRATION")
      : mutations.some((mut) => WIRING_TOKEN_RE.test(pyStrValue(pyGet(mut, "old") ?? "")));
    if (!hasWiring) {
      problems.push(
        "本次候选有新建源码文件或跨模块 import/export/require 接线变更，变异清单里至少要有 1 条 WIRING_OR_REGISTRATION 变异（或在 old 里触及 import/export/require 行）",
      );
    }
  }

  // 6. category 虚标
  if (hasMeta) {
    for (const [name, entry] of metaByName) {
      if (entry.category !== "WIRING_OR_REGISTRATION") continue;
      const mut = mutationByName.get(name);
      if (!mut) continue;
      const oldText = pyStrValue(pyGet(mut, "old") ?? "");
      if (!WIRING_TOKEN_RE.test(oldText)) {
        problems.push(
          `mutation_meta 把 ${name} 标成 WIRING_OR_REGISTRATION，但这条变异的 old 里没有 import/export/require 接线锚点（category 虚标）`,
        );
      }
    }
  }

  // 7. candidate.patch 修改 Hunk 作用域
  if (patchStats.modifiedRanges.size > 0) {
    const fileCache = new Map<string, string | null>();
    for (const mut of mutations) {
      const name = pyStrip(pyStrValue(pyGet(mut, "name") ?? ""));
      const rawFile = pyStrValue(pyGet(mut, "file") ?? "");
      const normFile = normalizePosix(rawFile);
      const oldText = pyStrValue(pyGet(mut, "old") ?? "");
      const isWiring = hasMeta
        ? metaByName.get(name)?.category === "WIRING_OR_REGISTRATION"
        : WIRING_TOKEN_RE.test(oldText);
      if (isWiring) continue;

      let fileText = fileCache.get(normFile);
      if (fileText === undefined) {
        fileText = readWorkspaceRegularFile(input.workspace, normFile);
        fileCache.set(normFile, fileText);
      }
      if (fileText === null) continue;

      const occurrences = findAllOccurrencesLineRanges(normalizeLf(fileText), normalizeLf(oldText));
      if (occurrences.length === 0) continue;

      const ranges = patchStats.modifiedRanges.get(normFile) ?? [];
      const hitsAnyHunk = occurrences.some(([startLine, endLine]) =>
        ranges.some(([rStart, rEnd]) => startLine - HUNK_CONTEXT <= rEnd && endLine + HUNK_CONTEXT >= rStart),
      );
      if (!hitsAnyHunk) {
        const [firstStart, firstEnd] = occurrences[0]!;
        problems.push(
          `变异 ${name}（${rawFile}:L${firstStart}-L${firstEnd}）未落在本次 candidate.patch 修改区间内（也不是跨模块接线变异）：`
          + "战后变异只打本次新增/修改的逻辑与接线，不要变异未改动的老代码",
        );
      }
    }
  }

  // 8. LITERAL_OR_CONST 占比
  if (hasMeta) {
    let literalCount = 0;
    for (const item of rawMeta) {
      if (isDict(item) && item.get("category") === "LITERAL_OR_CONST") literalCount += 1;
    }
    const literalCap = Math.max(LITERAL_FLOOR, Math.floor(n * LITERAL_RATIO));
    if (literalCount > literalCap) {
      problems.push(`LITERAL_OR_CONST 类别 ${literalCount} 条，超过上限 ${literalCap}（max(2, floor(N*0.25))）`);
    }
  }

  // 9. equivalent 硬双锁 + 上游守卫反查 + meta 一致性
  let totalEquiv = 0;
  for (const [, rec] of byFile) {
    totalEquiv += rec.equiv;
    if (rec.nonEquiv > 0 && rec.equiv > 0) {
      problems.push(
        `文件 ${rec.displayFile} 已有非等价变异满足覆盖要求，严禁在同一文件额外塞入 equivalent 等价变异增加终审负担；`
        + "请直接删掉该存活变异或改为能被测试杀死的逻辑变异",
      );
    }
    if (rec.equiv >= 2) {
      problems.push(`文件 ${rec.displayFile} 有 ${rec.equiv} 条 equivalent 变异：同一文件最多 1 条`);
    }
  }
  const equivCap = Math.min(EQUIVALENT_HARD_CAP, Math.max(1, Math.floor(n * EQUIVALENT_RATIO)));
  if (totalEquiv > equivCap) {
    problems.push(`全清单 equivalent 变异 ${totalEquiv} 条，超过上限 ${equivCap}（硬上限 2 条）`);
  }

  const isV2GatePost = isDict(input.output) && pyTruthy(pyGet(input.output, "gate_post_schema_v2"));
  if (isV2GatePost && totalEquiv > 0 && !hasMeta) {
    problems.push(
      "v2 战后门禁（gate_post_schema_v2）存在 equivalent 存活变异时，必须在 draft/gate-post.json 的 mutation_meta 中按固定枚举分类并提交非自指守卫引用",
    );
  }

  if (hasMeta) {
    for (const [name, entry] of metaByName) {
      const mut = mutationByName.get(name);
      if (!mut) continue;
      const hasEquiv = pyStrip(pyStrValue(pyGet(mut, "equivalent") ?? "")).length > 0;
      if (hasEquiv && entry.equivalentKind === "NONE") {
        problems.push(`mutation_spec 的 ${name} 写了 equivalent，但 mutation_meta 标的是 equivalent_kind=NONE`);
      } else if (!hasEquiv && entry.equivalentKind !== "NONE" && META_EQUIVALENT_KINDS.has(entry.equivalentKind)) {
        problems.push(`mutation_meta 的 ${name} 写了 equivalent_kind=${entry.equivalentKind}，但 mutation_spec 里这条变异没有 equivalent 字段`);
      }
      if (isV2GatePost) {
        if (hasEquiv && META_EQUIVALENT_KINDS.has(entry.equivalentKind) && entry.equivalentKind !== "NONE") {
          const guardFileTrim = entry.guardFile.trim();
          const guardQuoteTrim = entry.guardQuote.trim();
          if (!guardFileTrim) {
            problems.push(`mutation_meta 的 ${name} 标为 ${entry.equivalentKind}，equivalent_guard_file 不能为空`);
          }
          if (!guardQuoteTrim) {
            problems.push(`mutation_meta 的 ${name} 标为 ${entry.equivalentKind}，equivalent_guard_quote 不能为空`);
          }
          if (guardFileTrim) {
            const guardRes = resolveWorkspaceRegularFileWithSrcFallback(input.workspace, guardFileTrim);
            if (guardRes.text === null) {
              problems.push(
                `mutation_meta 的 ${name} 中 equivalent_guard_file 指向的文件不存在或不是普通文件：${entry.guardFile}`,
              );
            } else if (guardQuoteTrim) {
              if (!locateNormalizedSubstring(guardRes.text, entry.guardQuote, 6).matched) {
                problems.push(
                  `mutation_meta 把 ${name} 标成 ${entry.equivalentKind}，但 equivalent_guard_quote 在 ${entry.guardFile || "(未填)"} 里找不到（归一化后至少 6 个非空白字符）`,
                );
              }
              if (entry.equivalentKind !== "NON_CONTRACTUAL_LOG_OR_METRIC") {
                const rawMutFile = pyStrValue(pyGet(mut, "file") ?? "");
                const mutRes = resolveWorkspaceRegularFileWithSrcFallback(input.workspace, rawMutFile);
                if (guardRes.resolvedPath === mutRes.resolvedPath) {
                  const foldedGuard = foldWs(entry.guardQuote);
                  const foldedOld = foldWs(pyStrValue(pyGet(mut, "old") ?? ""));
                  if (isSelfReferentialQuote(foldedGuard, foldedOld)) {
                    problems.push(
                      `mutation_meta[${name}] 的 equivalent_guard_quote 不能仅复读该变异自身的 old 锚点，必须引用变异点之外的上游守卫或平行兜底代码`,
                    );
                  }
                }
              }
            }
          }
        }
      } else if (entry.equivalentKind === "DEFENSIVE_UPSTREAM_GUARD") {
        const guardRel = normalizePosix(entry.guardFile);
        const guardText = guardRel ? readWorkspaceRegularFile(input.workspace, guardRel) : null;
        const matched = guardText !== null && locateNormalizedSubstring(guardText, entry.guardQuote, 6).matched;
        if (!matched) {
          problems.push(
            `mutation_meta 把 ${name} 标成 DEFENSIVE_UPSTREAM_GUARD，但 equivalent_guard_quote 在 ${entry.guardFile || "(未填)"} 里找不到（归一化后至少 6 个非空白字符）`,
          );
        }
      }
    }
  }

  return problems;
}

/** PS-4：candidate_defects 规范合同 + 候选源码双原文反查与历史驳回免疫。 */
export function validateCandidateDefectsGrounding(
  hub: Hub,
  ts: PyDict,
  workspace: string,
  defects: readonly PyDict[],
): string[] {
  if (defects.length === 0) return [];
  const problems: string[] = [];

  const dismissed = new Set(
    pyIter(pyGet(ts, "dismissed_whitebox_tests") ?? [])
      .map(pyStrValue)
      .filter((s) => s.trim().length > 0),
  );
  for (const defect of defects) {
    const testName = pyStrValue(pyGet(defect, "test") ?? "");
    const hit = [...dismissed].some((d) => matchesDefectName(d, testName) || matchesDefectName(testName, d));
    if (hit) {
      problems.push(`白盒用例 ${testName} 此前已被终审裁定为超出合同未定义边界的越界苛求，请从白盒测试或缺陷举证中移除`);
    }
  }

  const contractObj = pyGet(ts, "contract");
  const contractKey = isDict(contractObj) ? pyGet(contractObj, "key") : null;
  if (typeof contractKey !== "string" || !contractKey.trim()) {
    problems.push("读不到生效合同（无键）：candidate_defects 必须反查规范合同原文，先在合同里写明依据");
    return problems;
  }
  const [mdPath] = contractPaths(hub, ts);
  if (!existsSync(mdPath)) {
    problems.push(`读不到生效合同（${mdPath}）：candidate_defects 必须反查规范合同原文，先在合同里写明依据`);
    return problems;
  }
  let mdText: string;
  try {
    mdText = readText(mdPath);
  } catch {
    problems.push(`读不到生效合同（${mdPath}）：candidate_defects 必须反查规范合同原文，先在合同里写明依据`);
    return problems;
  }
  if (!mdText.trim()) {
    problems.push(`读不到生效合同（${mdPath}）：candidate_defects 必须反查规范合同原文，先在合同里写明依据`);
    return problems;
  }

  const normativeBody = extractNormativeContract(mdText);
  const dodIds = extractDodIds(normativeBody);

  for (let index = 0; index < defects.length; index += 1) {
    const i = index + 1;
    const defect = defects[index]!;
    const testName = pyStrValue(pyGet(defect, "test") ?? "");

    // 1. 规范依据
    const rawNorm = pyStrip(pyStrValue(pyGet(defect, "normative_quote") ?? ""));
    const quote = rawNorm.length > 0 ? rawNorm : pyStrip(pyStrValue(pyGet(defect, "contract") ?? ""));
    if (codePoints(quote).length < 8) {
      problems.push(`candidate_defects 第 ${i} 条缺 normative_quote（或 contract 不足 8 个字符）：每条缺陷必须给出规范合同正文里的精确原文子串`);
    } else if (!locateNormalizedSubstring(normativeBody, quote, 8).matched) {
      const clipped = codePoints(quote).slice(0, 60).join("");
      problems.push(`candidate_defects 第 ${i} 条（${testName}）的规范依据不是规范合同正文的原文子串：${clipped}`);
    }

    // 2. dod_id
    const dodId = pyStrip(pyStrValue(pyGet(defect, "dod_id") ?? ""));
    if (dodId.length > 0 && !dodIds.has(dodId)) {
      problems.push(`candidate_defects 第 ${i} 条（${testName}）的 dod_id=${dodId} 不在合同 definition_of_done 里`);
    }

    // 3. 候选文件路径与可读性
    const where = pyStrip(pyStrValue(pyGet(defect, "where") ?? ""));
    if (/^[a-zA-Z]:/u.test(where) || where.includes("\\")) {
      problems.push(`candidate_defects 第 ${i} 条的 where=${where} 不是候选工作区里的相对路径`);
      continue;
    }
    const whereMatch = WHERE_LINE_RE.exec(where);
    const relFile = (whereMatch && whereMatch[1] ? whereMatch[1] : where).trim();
    if (!isSafeRelPosixPath(relFile)) {
      problems.push(`candidate_defects 第 ${i} 条的 where=${where} 不是候选工作区里的相对路径`);
      continue;
    }
    const candidateText = readWorkspaceRegularFile(workspace, relFile);
    if (candidateText === null) {
      problems.push(`candidate_defects 第 ${i} 条（${testName}）的 where 指向的候选文件读不到：${relFile}`);
      continue;
    }

    // 4. 候选代码反查（保留历史三字段夹具兼容；出现 candidate_quote 字段时严格校验）
    if (defect.has("candidate_quote")) {
      const quote2 = pyStrip(pyStrValue(pyGet(defect, "candidate_quote") ?? ""));
      if (codePoints(quote2).length < 6) {
        problems.push(`candidate_defects 第 ${i} 条缺 candidate_quote：必须给出候选代码里的精确原文子串（至少 6 个非空白字符）`);
      } else if (!locateNormalizedSubstring(candidateText, quote2, 6).matched) {
        const clipped2 = codePoints(quote2).slice(0, 60).join("");
        problems.push(`candidate_defects 第 ${i} 条（${testName}）的 candidate_quote 在 ${relFile} 里找不到：${clipped2}`);
      }
    }
  }

  return problems;
}

/** PS-5：校验 7-audit-post 的 defect_rulings 与 candidate_defects 按 test 精确 1:1 及合同原文依据。 */
export function defectRulingProblems(
  normativeBody: string,
  defects: readonly PyDict[],
  rulings: PyValue,
): string[] {
  if (defects.length === 0) {
    if (rulings === null || rulings === undefined) return [];
    if (Array.isArray(rulings) && rulings.length === 0) return [];
    return ["没有候选缺陷时 defect_rulings 必须省略或写 []"];
  }
  if (!Array.isArray(rulings)) {
    return ['defect_rulings 必须是数组：[{"test", "ruling", "normative_evidence_quote", "note"}]'];
  }
  if (rulings.length !== defects.length) {
    return [`战后门禁举证了 ${defects.length} 处候选缺陷，defect_rulings 必须逐条裁定：要求 ${defects.length} 条，实际 ${rulings.length} 条`];
  }

  const problems: string[] = [];
  const allowedKeys = new Set<string>(RULING_KEYS);
  const rulingTests: string[] = [];

  for (let index = 0; index < rulings.length; index += 1) {
    const i = index + 1;
    const item = rulings[index];
    if (!isDict(item)) {
      problems.push(`defect_rulings 第 ${i} 条不是对象`);
      continue;
    }
    const missing = RULING_KEYS.filter((k) => !item.has(k));
    if (missing.length > 0) {
      problems.push(`defect_rulings 第 ${i} 条缺 ${missing.join("、")}`);
    }
    const extra = [...item.keys()].map(String).filter((k) => !allowedKeys.has(k));
    if (extra.length > 0) {
      problems.push(`defect_rulings 第 ${i} 条含多余字段 ${extra.join("、")}`);
    }

    const testVal = item.get("test");
    const testName = typeof testVal === "string" ? testVal.trim() : "";
    if (!testName) {
      if (!missing.includes("test")) problems.push(`defect_rulings 第 ${i} 条的 test 必须是非空字符串`);
    } else {
      rulingTests.push(testName);
    }

    const rulingVal = item.get("ruling");
    const rulingStr = typeof rulingVal === "string" ? rulingVal : "";
    if (!missing.includes("ruling") && !RULING_VALUES.has(rulingStr)) {
      problems.push(
        `defect_rulings 第 ${i} 条（${testName}）的 ruling 只能是 CONFIRMED_CONTRACT_BUG、DISMISSED_UNDEFINED_BOUNDARY、DISMISSED_GATE_TEST_DEFECT`,
      );
    }

    const noteVal = item.get("note");
    const noteStr = typeof noteVal === "string" ? noteVal.trim() : "";
    if (!missing.includes("note") && codePoints(noteStr).length < 6) {
      problems.push(`defect_rulings 第 ${i} 条的 note 少于 6 个字符`);
    }

    const quoteVal = item.get("normative_evidence_quote");
    const quoteStr = typeof quoteVal === "string" ? quoteVal.trim() : "";
    if (!missing.includes("normative_evidence_quote")) {
      if (quoteStr === ABSENT_SENTINEL) {
        if (rulingStr === "CONFIRMED_CONTRACT_BUG") {
          problems.push(
            `defect_rulings 第 ${i} 条（${testName}）裁了 CONFIRMED_CONTRACT_BUG，却把 normative_evidence_quote 填成 ABSENT_IN_NORMATIVE_CONTRACT：确认缺陷必须拿出合同原文依据`,
          );
        }
      } else if (!locateNormalizedSubstring(normativeBody, quoteStr, 8).matched) {
        const clipped = codePoints(quoteStr).slice(0, 60).join("");
        problems.push(
          `defect_rulings 第 ${i} 条（${testName}）的 normative_evidence_quote 不是规范合同正文的原文子串：${clipped}`,
        );
      }
    }
  }

  // 多重集合 1:1 对账（顺序无关）
  const defectCounts = new Map<string, number>();
  for (const defect of defects) {
    const t = pyStrip(pyStrValue(pyGet(defect, "test") ?? ""));
    defectCounts.set(t, (defectCounts.get(t) ?? 0) + 1);
  }
  const rulingCounts = new Map<string, number>();
  for (const t of rulingTests) {
    rulingCounts.set(t, (rulingCounts.get(t) ?? 0) + 1);
  }
  const missingTests: string[] = [];
  const extraTests: string[] = [];
  const dupTests: string[] = [];
  for (const [t, dc] of defectCounts) {
    const rc = rulingCounts.get(t) ?? 0;
    if (rc < dc) missingTests.push(t);
    else if (rc > dc) dupTests.push(t);
  }
  for (const [t, rc] of rulingCounts) {
    if (!defectCounts.has(t)) {
      extraTests.push(t);
      if (rc > 1) dupTests.push(t);
    }
  }
  if (missingTests.length > 0 || extraTests.length > 0 || dupTests.length > 0) {
    const segs: string[] = [];
    if (missingTests.length > 0) segs.push(`缺少 ${missingTests.join("、")}`);
    if (extraTests.length > 0) segs.push(`多出 ${extraTests.join("、")}`);
    if (dupTests.length > 0) segs.push(`重复 ${dupTests.join("、")}`);
    problems.push(`defect_rulings 的 test 与 candidate_defects 不一一对应：${segs.join("、")}`);
  }

  return problems;
}

/** PS-6：纯函数派生带 --deselect 的执行用变异清单，绝不修改入参；白盒 0 绿灯时补入 baselinePath 防 pytest 退出码 5。 */
export function deriveDeselectedSpec(
  spec: PyDict,
  whiteboxPath: string,
  deselectNodeIds: readonly string[],
  whiteboxPassedCount: number,
  baselinePath: string,
): PyDict {
  const uniqueNodes: string[] = [];
  const seen = new Set<string>();
  for (const node of deselectNodeIds) {
    if (node && !seen.has(node)) {
      seen.add(node);
      uniqueNodes.push(node);
    }
  }
  const needBaseline = !(Number.isFinite(whiteboxPassedCount) && whiteboxPassedCount > 0);

  const rewriteArgv = (argv: readonly PyValue[]): PyValue[] => {
    const copy = [...argv];
    if (!copy.some((el) => el === whiteboxPath)) return copy;
    for (const node of uniqueNodes) {
      copy.push("--deselect", node);
    }
    if (needBaseline && baselinePath && !copy.includes(baselinePath)) {
      copy.push(baselinePath);
    }
    return copy;
  };

  const derived: PyDict = new Map<PyKey, PyValue>();
  const hasCommands = spec.has("commands") && Array.isArray(spec.get("commands"));
  for (const [key, value] of spec) {
    if (key === "commands" && Array.isArray(value)) {
      const clonedCommands = value.map((entry) => {
        if (!isDict(entry)) return entry;
        const cmdClone: PyDict = new Map<PyKey, PyValue>(entry);
        const argv = cmdClone.get("argv");
        if (Array.isArray(argv)) {
          cmdClone.set("argv", rewriteArgv(argv));
        }
        return cmdClone;
      });
      derived.set(key, clonedCommands);
    } else if (key === "command" && !hasCommands && Array.isArray(value)) {
      derived.set(key, rewriteArgv(value));
    } else if (Array.isArray(value)) {
      derived.set(key, [...value]);
    } else {
      derived.set(key, value);
    }
  }
  return derived;
}

/** PS-1（A3）：从变异清单与输出提取存活等价变异固定分类与 1-based 行区间声明卡片（纯函数）。 */
export function extractEquivalentDeclarations(spec: PyValue, output: PyValue, workspace: string): PyDict[] {
  const rawMutations = isDict(spec) ? pyGet(spec, "mutations") : null;
  if (!Array.isArray(rawMutations) || rawMutations.length === 0) return [];

  const metaByName = new Map<string, PyDict>();
  const rawMeta = isDict(output) ? pyGet(output, "mutation_meta") : null;
  if (Array.isArray(rawMeta)) {
    for (const item of rawMeta) {
      if (!isDict(item)) continue;
      const rawName = item.get("name");
      const name = typeof rawName === "string" ? pyStrip(rawName) : "";
      if (name && !metaByName.has(name)) {
        metaByName.set(name, item);
      }
    }
  }

  const declarations: PyDict[] = [];
  for (const mut of rawMutations) {
    if (!isDict(mut)) continue;
    const rawEquiv = mut.get("equivalent");
    const declaredReason = typeof rawEquiv === "string" ? pyStrip(rawEquiv) : pyStrip(pyStrValue(rawEquiv ?? ""));
    if (!declaredReason) continue;

    const rawName = mut.get("name");
    const name = typeof rawName === "string" ? pyStrip(rawName) : pyStrip(pyStrValue(rawName ?? ""));
    const rawFile = typeof mut.get("file") === "string" ? (mut.get("file") as string) : pyStrValue(pyGet(mut, "file") ?? "");
    const rawFileTrim = pyStrip(rawFile);
    const oldSnippet = typeof mut.get("old") === "string" ? (mut.get("old") as string) : pyStrValue(pyGet(mut, "old") ?? "");

    let resolvedMutFile = normalizePosix(rawFileTrim);
    let mutantStartLine = 0n;
    let mutantEndLine = 0n;
    if (rawFileTrim) {
      const mutFileRes = resolveWorkspaceRegularFileWithSrcFallback(workspace, rawFileTrim);
      resolvedMutFile = mutFileRes.resolvedPath;
      if (mutFileRes.text !== null && foldWs(oldSnippet).length > 0) {
        const loc = locateNormalizedSubstring(mutFileRes.text, oldSnippet, 1);
        if (loc.matched && loc.startLine !== null && loc.endLine !== null) {
          mutantStartLine = BigInt(loc.startLine);
          mutantEndLine = BigInt(loc.endLine);
        }
      }
    }

    const metaItem = name ? metaByName.get(name) : undefined;
    const rawEqKind = metaItem && typeof metaItem.get("equivalent_kind") === "string"
      ? pyStrip(metaItem.get("equivalent_kind") as string)
      : "";
    const equivalentKind = rawEqKind || "UNCLASSIFIED";

    const rawGuardFile = metaItem && typeof metaItem.get("equivalent_guard_file") === "string"
      ? pyStrip(metaItem.get("equivalent_guard_file") as string)
      : "";
    const guardQuote = metaItem && typeof metaItem.get("equivalent_guard_quote") === "string"
      ? pyStrip(metaItem.get("equivalent_guard_quote") as string)
      : "";

    let resolvedGuardFile = "";
    let guardStartLine: bigint | null = null;
    let guardEndLine: bigint | null = null;
    if (rawGuardFile) {
      const guardRes = resolveWorkspaceRegularFileWithSrcFallback(workspace, rawGuardFile);
      resolvedGuardFile = guardRes.resolvedPath;
      if (guardRes.text !== null && guardQuote.length > 0) {
        const gLoc = locateNormalizedSubstring(guardRes.text, guardQuote, 6);
        if (gLoc.matched && gLoc.startLine !== null && gLoc.endLine !== null) {
          guardStartLine = BigInt(gLoc.startLine);
          guardEndLine = BigInt(gLoc.endLine);
        }
      }
    }

    const decl: PyDict = new Map<PyKey, PyValue>([
      ["name", name],
      ["file", resolvedMutFile],
      ["mutant_start_line", mutantStartLine],
      ["mutant_end_line", mutantEndLine],
      ["declared_reason", declaredReason],
      ["equivalent_kind", equivalentKind],
      ["guard_file", resolvedGuardFile],
      ["guard_start_line", guardStartLine],
      ["guard_end_line", guardEndLine],
      ["guard_quote", guardQuote],
      ["old_snippet", oldSnippet],
    ]);
    declarations.push(decl);
  }

  return declarations;
}
