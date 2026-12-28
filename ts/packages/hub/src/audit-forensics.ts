// 一审（4-audit-pre）反同源盲区取证防线（T115 / A1）：
// 整文件保持行号去注释、全命中空白归一化定位、可执行断言判定、1:1 DoD 最小作弊穿透表核验与通过后取证归档。
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { utcCompact, utcNow } from "@themis/base/clock";
import { readText, writeTextAtomic } from "@themis/base/fsutil";
import { pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { firstLinkComponent, purePathName, purePathStr } from "@themis/base/pypath";
import { cmpCodePoints, pyStrip } from "@themis/base/pyre";
import { pyEq } from "@themis/base/pyvalue";
import { pathArg } from "@themis/dispatcher/evidence";
import { executionRoleProfile, hubBindings } from "./bindings.ts";
import { contractPaths } from "./contract.ts";
import { splitReturnNames } from "./letters.ts";
import type { Hub } from "./mailbox.ts";
import { gatePostModeOf, jevModeOf, tierOf } from "./taskstate.ts";
import {
  assertNoCodeLeak,
  extractNormativeContract,
  locateNormalizedSubstring,
  locateUniqueNormalizedSpan,
  readGitBlobText,
} from "./normative.ts";

const LF = "\n";
const META_FILE_SENTINEL = "KERNEL_SCOPE_OR_REVIEW";
const META_ASSERT_SENTINEL = "KERNEL_MECHANICAL_GATE";
const HOLLOW_SENTINEL = "HOLLOW_OR_MISSING_ASSERTION";
const TEST_FILE_PATTERN = /(?:^|\/)tests?\/|(?:^|\/)test_[^/]+\.py$|\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const BUSINESS_SRC_PATTERN = /(?:^|\/)packages\/[^/]+\/src\//u;

interface DodSpec {
  readonly id: string;
  readonly evidenceTokens: readonly string[];
  readonly isPureMetadata: boolean;
}

/** PS-1：围栏感知剥离规范正文里可能残留的 ## Repo navigation 节（幂等）。 */
export function stripRepoNavigationIfPresent(normativeText: string): string {
  if (!normativeText) return normativeText;
  const chunks = normativeText.match(/[^\n]*\n|[^\n]+/gu);
  if (!chunks) return normativeText;
  const kept: string[] = [];
  let inFence: { char: string; len: number } | null = null;
  let skipping = false;
  for (const rawLine of chunks) {
    const content = rawLine.replace(/\r?\n$/u, "");
    if (inFence === null) {
      const fenceMatch = /^\s*(`{3,}|~{3,})(.*)$/u.exec(content);
      if (fenceMatch) {
        const marker = fenceMatch[1]!;
        const rest = fenceMatch[2] ?? "";
        if (!(marker.startsWith("`") && rest.includes("`"))) {
          inFence = { char: marker[0]!, len: marker.length };
          if (!skipping) kept.push(rawLine);
          continue;
        }
      }
      if (/^## Repo navigation(?:\s|$|[（(:：])/u.test(content)) {
        skipping = true;
        continue;
      }
      if (skipping && /^## /u.test(content)) {
        skipping = false;
      }
      if (!skipping) kept.push(rawLine);
    } else {
      const closeRe = new RegExp(`^\\s*${inFence.char}{${inFence.len},}\\s*$`, "u");
      if (closeRe.test(content)) {
        inFence = null;
      }
      if (!skipping) kept.push(rawLine);
    }
  }
  return kept.join("");
}

/** PS-2：整文件逐字符去注释与字符串内容空白化，100% 保留每行长度、\r 与 \n 位置。 */
export function blankCommentsPreservingLines(fullText: string): string {
  const n = fullText.length;
  const out: string[] = new Array<string>(n);
  for (let k = 0; k < n; k++) out[k] = fullText[k]!;

  const blankAt = (idx: number): void => {
    const ch = fullText[idx]!;
    if (ch !== "\n" && ch !== "\r") out[idx] = " ";
  };

  let i = 0;
  let lineStart = 0;
  let embeddedTriple: "'''" | '"""' | null = null;

  while (i < n) {
    if (embeddedTriple !== null && fullText.startsWith(embeddedTriple, i)) {
      i += 3;
      embeddedTriple = null;
      continue;
    }

    const ch = fullText[i]!;
    const next = i + 1 < n ? fullText[i + 1]! : "";

    if (ch === "/" && next === "*") {
      blankAt(i);
      blankAt(i + 1);
      i += 2;
      while (i < n) {
        if (fullText[i] === "*" && i + 1 < n && fullText[i + 1] === "/") {
          blankAt(i);
          blankAt(i + 1);
          i += 2;
          break;
        }
        if (fullText[i] === "\n") {
          lineStart = i + 1;
          i++;
        } else {
          blankAt(i);
          i++;
        }
      }
      continue;
    }

    if ((ch === "/" && next === "/") || ch === "#") {
      while (i < n && fullText[i] !== "\n") {
        blankAt(i);
        i++;
      }
      continue;
    }

    if (embeddedTriple === null && (fullText.startsWith('"""', i) || fullText.startsWith("'''", i))) {
      const q3: "'''" | '"""' = fullText.startsWith('"""', i) ? '"""' : "'''";
      const beforeOnLine = fullText.slice(lineStart, i).trim();
      if (/^[rRuUbBfF]{0,2}$/u.test(beforeOnLine)) {
        for (let p = lineStart; p < i; p++) blankAt(p);
        blankAt(i);
        blankAt(i + 1);
        blankAt(i + 2);
        i += 3;
        while (i < n) {
          if (fullText[i] === "\\") {
            blankAt(i);
            i++;
            if (i < n) {
              if (fullText[i] === "\n") lineStart = i + 1;
              else blankAt(i);
              i++;
            }
            continue;
          }
          if (fullText.startsWith(q3, i)) {
            blankAt(i);
            blankAt(i + 1);
            blankAt(i + 2);
            i += 3;
            break;
          }
          if (fullText[i] === "\n") {
            lineStart = i + 1;
            i++;
          } else {
            blankAt(i);
            i++;
          }
        }
        continue;
      }
      embeddedTriple = q3;
      i += 3;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      i++;
      while (i < n) {
        const c = fullText[i]!;
        if (c === "\\") {
          blankAt(i);
          i++;
          if (i < n) {
            if (fullText[i] === "\n") lineStart = i + 1;
            else blankAt(i);
            i++;
          }
          continue;
        }
        if (c === quote) {
          i++;
          break;
        }
        if (c === "\n") {
          lineStart = i + 1;
          i++;
          if (quote !== "`") break;
          continue;
        }
        blankAt(i);
        i++;
      }
      continue;
    }

    if (ch === "\n") {
      lineStart = i + 1;
    }
    i++;
  }

  return out.join("");
}

/** PS-3：空白折叠后在全文枚举全部命中位置并映射回 1-based [startLine, endLine]。 */
export function locateAllNormalizedOccurrences(haystack: string, needle: string, minNormalizedChars?: number): Array<{ startLine: number, endLine: number }> {
  const minChars = minNormalizedChars ?? 6;
  const foldedNeedle = needle.trim().replace(/\s+/gu, " ");
  if (foldedNeedle.length === 0 || [...foldedNeedle].length < minChars) return [];

  const foldedChars: string[] = [];
  const foldedLines: number[] = [];
  let line = 1;
  let pendingSpace = false;

  for (let i = 0; i < haystack.length; i++) {
    const ch = haystack[i]!;
    const thisLine = line;
    if (ch === "\n") line++;
    if (/\s/u.test(ch)) {
      if (foldedChars.length > 0) pendingSpace = true;
    } else {
      if (pendingSpace) {
        foldedChars.push(" ");
        foldedLines.push(thisLine);
        pendingSpace = false;
      }
      foldedChars.push(ch);
      foldedLines.push(thisLine);
    }
  }

  const foldedHay = foldedChars.join("");
  if (foldedHay.length < foldedNeedle.length) return [];

  const results: Array<{ startLine: number, endLine: number }> = [];
  let fromIndex = 0;
  while (fromIndex <= foldedHay.length - foldedNeedle.length) {
    const idx = foldedHay.indexOf(foldedNeedle, fromIndex);
    if (idx === -1) break;
    const startLine = foldedLines[idx]!;
    const endLine = foldedLines[idx + foldedNeedle.length - 1]!;
    results.push({ startLine, endLine });
    fromIndex = idx + 1;
  }
  return results;
}

function isImportOrRequireStatement(stmt: string): boolean {
  return (
    /^\s*import\b/u.test(stmt)
    || /^\s*from\b.*\bimport\b/u.test(stmt)
    || /^\s*(?:const|let|var)\b.*=\s*require\s*\(/u.test(stmt)
    || /^\s*require\s*\(/u.test(stmt)
  );
}

function isTautologyStatement(stmt: string): boolean {
  return (
    /^\s*assert\s+(?:True|true|1)\s*(?:,\s*.*)?$/u.test(stmt)
    || /^\s*assert\s*\(\s*(?:True|true|1)\s*(?:,\s*.*)?\)\s*$/u.test(stmt)
  );
}

function statementHasExecutableAssertion(stmt: string): boolean {
  if (!stmt.trim()) return false;
  if (isImportOrRequireStatement(stmt)) return false;
  if (isTautologyStatement(stmt)) return false;
  return (
    /(?:^|[;:])\s*assert\s+(?!=)\S/u.test(stmt)
    || /\b(?:pytest\.raises|pytest\.fail|pytest\.warns)\b/u.test(stmt)
    || /\b(?:self\.)?assert[A-Z]\w*\s*\(/u.test(stmt)
    || /\bassert_[a-z0-9_]+\s*\(/u.test(stmt)
    || /\.\s*assert_case\s*\(/u.test(stmt)
    || /\bexpect\s*\(/u.test(stmt)
    || /\bassert\s*(?:\(|\.\w+\s*\()/u.test(stmt)
    || /\bshould\.\w+/u.test(stmt)
  );
}

/** PS-4：先整文件去注释与字符串字面量，再判定 1-based [startLine, endLine] 切片是否含真实可执行断言。 */
export function containsExecutableAssertion(fullTestText: string, startLine: number, endLine: number): boolean {
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || startLine < 1 || endLine < startLine) {
    return false;
  }
  const blanked = blankCommentsPreservingLines(fullTestText);
  const lines = blanked.split("\n");
  if (endLine > lines.length) return false;

  for (let idx = startLine - 1; idx < endLine; idx++) {
    const rawLine = (lines[idx] ?? "").replace(/\r$/u, "");
    if (!rawLine.trim()) continue;
    if (isImportOrRequireStatement(rawLine)) continue;
    const segments = rawLine.split(";");
    for (const seg of segments) {
      if (statementHasExecutableAssertion(seg)) return true;
    }
  }
  return false;
}

function extractDodSection(normativeBody: string): string | null {
  const chunks = normativeBody.match(/[^\n]*\n|[^\n]+/gu);
  if (!chunks) return null;
  const collected: string[] = [];
  let inFence: { char: string; len: number } | null = null;
  let inDod = false;
  for (const rawLine of chunks) {
    const content = rawLine.replace(/\r?\n$/u, "");
    if (inFence === null) {
      const fenceMatch = /^\s*(`{3,}|~{3,})(.*)$/u.exec(content);
      if (fenceMatch) {
        const marker = fenceMatch[1]!;
        const rest = fenceMatch[2] ?? "";
        if (!(marker.startsWith("`") && rest.includes("`"))) {
          inFence = { char: marker[0]!, len: marker.length };
          if (inDod) collected.push(rawLine);
          continue;
        }
      }
      if (!inDod && /^## Definition of done(?:\s|$|[（(:：])/iu.test(content)) {
        inDod = true;
        collected.push(rawLine);
        continue;
      }
      if (inDod && /^## /u.test(content)) {
        break;
      }
      if (inDod) collected.push(rawLine);
    } else {
      const closeRe = new RegExp(`^\\s*${inFence.char}{${inFence.len},}\\s*$`, "u");
      if (closeRe.test(content)) inFence = null;
      if (inDod) collected.push(rawLine);
    }
  }
  return inDod ? collected.join("") : null;
}

function parseEvidenceTokens(rawEvidence: unknown): string[] {
  if (Array.isArray(rawEvidence)) {
    return rawEvidence
      .filter((x): x is string => typeof x === "string")
      .flatMap((x) => x.split(/[,，、\s]+/u))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof rawEvidence === "string") {
    return rawEvidence
      .split(/[,，、\s]+/u)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function loadContractDodSpecs(
  hub: Hub,
  ts: PyDict,
): { normativeBody: string; dodSection: string | null; dodList: DodSpec[]; error: string | null } {
  const contractObj = pyGet(ts, "contract");
  const contractKey = contractObj instanceof Map ? pyGet(contractObj, "key") : null;
  if (typeof contractKey !== "string" || !contractKey.trim()) {
    return { normativeBody: "", dodSection: null, dodList: [], error: "读不到生效合同（ts.contract 缺少有效 key）" };
  }
  let mdPath: string;
  let jsonPath: string;
  try {
    [mdPath, jsonPath] = contractPaths(hub, ts);
  } catch (err) {
    return {
      normativeBody: "",
      dodSection: null,
      dodList: [],
      error: `解析生效合同路径失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!existsSync(mdPath)) {
    return { normativeBody: "", dodSection: null, dodList: [], error: `读不到生效合同 Markdown（${mdPath}）` };
  }
  if (!existsSync(jsonPath)) {
    return { normativeBody: "", dodSection: null, dodList: [], error: `读不到生效合同派生 JSON（${jsonPath}）` };
  }
  let mdText: string;
  let rawJsonText: string;
  try {
    mdText = readText(mdPath);
    rawJsonText = readText(jsonPath);
  } catch (err) {
    return {
      normativeBody: "",
      dodSection: null,
      dodList: [],
      error: `读取生效合同文件失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJsonText);
  } catch {
    return { normativeBody: "", dodSection: null, dodList: [], error: `生效合同派生 JSON 格式非法（${jsonPath}）` };
  }
  if (parsedJson === null || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    return { normativeBody: "", dodSection: null, dodList: [], error: `生效合同派生 JSON 不是对象（${jsonPath}）` };
  }
  const rawDods = (parsedJson as Record<string, unknown>)["definition_of_done"];
  if (rawDods !== undefined && !Array.isArray(rawDods)) {
    return { normativeBody: "", dodSection: null, dodList: [], error: "生效合同 definition_of_done 字段不是数组" };
  }
  const dodList: DodSpec[] = [];
  for (const entry of Array.isArray(rawDods) ? rawDods : []) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const id = typeof rec["id"] === "string" ? rec["id"].trim() : "";
    if (!id) continue;
    const evidenceTokens = parseEvidenceTokens(rec["evidence"]);
    const isPureMetadata =
      evidenceTokens.length > 0 && evidenceTokens.every((tok) => tok === "scope" || tok === "review");
    dodList.push({ id, evidenceTokens, isPureMetadata });
  }
  const normativeBody = stripRepoNavigationIfPresent(extractNormativeContract(mdText));
  const dodSection = extractDodSection(normativeBody);
  return { normativeBody, dodSection, dodList, error: null };
}

function parseLineSpan(raw: string): { start: number; end: number } | { error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { error: "killing_test_line_or_case 不能为空" };
  const explicitMatch = /(?:^|[^A-Za-z0-9_])L([1-9]\d*)(?:\s*[-–]\s*L?([1-9]\d*))?(?=$|[^0-9])/iu.exec(trimmed);
  const fallbackMatch = explicitMatch ?? /(?:^|[^A-Za-z0-9_])([1-9]\d*)(?:\s*[-–]\s*L?([1-9]\d*))?(?=$|[^0-9])/iu.exec(trimmed);
  if (!fallbackMatch) {
    return { error: `killing_test_line_or_case（"${trimmed}"）必须包含显式正整数 1-based 行号（如 L42、L42-L45 或 test_case:L119）` };
  }
  const start = Number.parseInt(fallbackMatch[1]!, 10);
  const end = fallbackMatch[2] !== undefined ? Number.parseInt(fallbackMatch[2], 10) : start;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start) {
    return { error: `killing_test_line_or_case（"${trimmed}"）行号区间非法或起止倒置` };
  }
  return { start, end };
}

function oracleFileSet(ts: PyDict): Set<string> {
  const oracleObj = pyGet(ts, "oracle");
  const rawFiles = oracleObj instanceof Map ? pyGet(oracleObj, "files") : null;
  const set = new Set<string>();
  if (Array.isArray(rawFiles)) {
    for (const item of rawFiles) {
      if (typeof item === "string" && item.trim()) set.add(item.trim().replace(/^\.\//u, ""));
    }
  }
  return set;
}

function validateSafeTestPath(rawPath: string, knownOracleFiles: Set<string>): { rel: string } | { error: string } {
  if (/[\x00-\x1f]/u.test(rawPath)) {
    return { error: "killing_test_file 含非法控制字符或空字节" };
  }
  if (rawPath.includes("\\")) {
    return { error: `killing_test_file（"${rawPath}"）不得包含反斜杠，请使用 POSIX 相对路径` };
  }
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.startsWith("/") || /^[A-Za-z]:/u.test(trimmed)) {
    return { error: `killing_test_file（"${rawPath}"）必须是仓库内相对路径，拒绝绝对路径或盘符路径` };
  }
  const rel = trimmed.replace(/^(?:\.\/)+/u, "");
  const segments = rel.split("/");
  if (!rel || segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return { error: `killing_test_file（"${rawPath}"）含非法路径段（.. 或空段），拒绝越界访问` };
  }
  const strippedSrc = rel.startsWith("src/") ? rel.slice(4) : rel;
  if (BUSINESS_SRC_PATTERN.test(rel) || BUSINESS_SRC_PATTERN.test(strippedSrc)) {
    return { error: `killing_test_file（"${rawPath}"）指向业务实现源码而非测试文件` };
  }
  const isKnownOracle = knownOracleFiles.has(rel) || knownOracleFiles.has(strippedSrc);
  const matchesTest = TEST_FILE_PATTERN.test(rel) || TEST_FILE_PATTERN.test(strippedSrc);
  if (!isKnownOracle && !matchesTest) {
    return { error: `killing_test_file（"${rawPath}"）不是门禁或测试文件（禁止拿非测试源码冒充测试）` };
  }
  return { rel };
}

function tryReadFromGateOrOracle(
  hub: Hub,
  gatePath: string | null,
  oracleSha: string | null,
  candidateRel: string,
): { text: string | null; fatalError: string | null } {
  if (gatePath !== null) {
    const linkComp = firstLinkComponent(gatePath, candidateRel);
    if (linkComp !== null) {
      return {
        text: null,
        fatalError: `killing_test_file（"${candidateRel}"）路径组件 "${linkComp}" 是符号链接或重解析点（symlink/reparse），拒绝越界读取`,
      };
    }
    const candidateFull = join(gatePath, candidateRel);
    let lst: ReturnType<typeof lstatSync> | null = null;
    try {
      lst = lstatSync(candidateFull);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        return {
          text: null,
          fatalError: `读取门禁工作区测试文件 "${candidateRel}" 失败：${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    if (lst !== null) {
      if (lst.isSymbolicLink()) {
        return {
          text: null,
          fatalError: `killing_test_file（"${candidateRel}"）是符号链接或重解析点（symlink/reparse），拒绝越界读取`,
        };
      }
      let st: ReturnType<typeof statSync>;
      try {
        st = statSync(candidateFull);
      } catch (err) {
        return {
          text: null,
          fatalError: `读取门禁工作区测试文件 "${candidateRel}" 状态失败：${err instanceof Error ? err.message : String(err)}`,
        };
      }
      if (!st.isFile()) {
        return { text: null, fatalError: `killing_test_file（"${candidateRel}"）不是普通文件` };
      }
      try {
        return { text: readFileSync(candidateFull, "utf8"), fatalError: null };
      } catch (err) {
        return {
          text: null,
          fatalError: `读取门禁工作区测试文件 "${candidateRel}" 失败：${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  }

  if (oracleSha && hub.repo) {
    const blobText = readGitBlobText(hub.repo, oracleSha, candidateRel);
    if (blobText !== null) {
      return { text: blobText, fatalError: null };
    }
  }

  return { text: null, fatalError: null };
}

function readVerifiedTestFile(hub: Hub, ts: PyDict, rawPath: string): { text: string | null; error: string | null } {
  const safe = validateSafeTestPath(rawPath, oracleFileSet(ts));
  if ("error" in safe) return { text: null, error: safe.error };

  let gatePath: string | null = null;
  const wsObj = pyGet(ts, "workspaces");
  const gateObj = wsObj instanceof Map ? pyGet(wsObj, "gate") : null;
  const rawGatePath = gateObj instanceof Map ? pyGet(gateObj, "path") : null;
  if (typeof rawGatePath === "string" && rawGatePath.trim()) {
    try {
      const st = statSync(rawGatePath);
      if (st.isDirectory()) gatePath = rawGatePath;
    } catch {
      gatePath = null;
    }
  }

  const oracleObj = pyGet(ts, "oracle");
  const rawOracleSha = oracleObj instanceof Map ? pyGet(oracleObj, "sha") : null;
  const oracleSha = typeof rawOracleSha === "string" && rawOracleSha.trim() ? rawOracleSha.trim() : null;

  const firstAttempt = tryReadFromGateOrOracle(hub, gatePath, oracleSha, safe.rel);
  if (firstAttempt.fatalError !== null) return { text: null, error: firstAttempt.fatalError };
  if (firstAttempt.text !== null) return { text: firstAttempt.text, error: null };

  if (safe.rel.startsWith("src/") && safe.rel.length > 4) {
    const stripped = safe.rel.slice(4);
    const secondAttempt = tryReadFromGateOrOracle(hub, gatePath, oracleSha, stripped);
    if (secondAttempt.fatalError !== null) return { text: null, error: secondAttempt.fatalError };
    if (secondAttempt.text !== null) return { text: secondAttempt.text, error: null };
  }

  return { text: null, error: `在门禁工作区与 oracle 提交中均找不到测试文件 "${safe.rel}"` };
}

function selectClosestOccurrence(
  occurrences: ReadonlyArray<{ startLine: number, endLine: number }>,
  givenStart: number,
  givenEnd: number,
): { startLine: number, endLine: number } | null {
  let best: { startLine: number, endLine: number } | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const occ of occurrences) {
    if (occ.startLine - 5 <= givenEnd && occ.endLine + 5 >= givenStart) {
      const dist = occ.startLine > givenEnd ? occ.startLine - givenEnd : givenStart > occ.endLine ? givenStart - occ.endLine : 0;
      if (dist < bestDist || (dist === bestDist && best !== null && occ.startLine < best.startLine)) {
        best = occ;
        bestDist = dist;
      }
    }
  }
  return best;
}

function collectNestedStrings(val: unknown, bucket: string[]): void {
  if (typeof val === "string") {
    bucket.push(val);
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) collectNestedStrings(item, bucket);
    return;
  }
  if (val instanceof Map) {
    for (const v of val.values()) collectNestedStrings(v, bucket);
    return;
  }
  if (val !== null && typeof val === "object") {
    for (const v of Object.values(val as Record<string, unknown>)) collectNestedStrings(v, bucket);
  }
}

function blockerMentionsDodId(fields: PyDict, output: PyValue, dodId: string): boolean {
  const texts: string[] = [];
  const rawBlockers = pyGet(fields, "阻塞项");
  if (typeof rawBlockers === "string" && rawBlockers.trim()) {
    texts.push(rawBlockers);
  }
  const structured = output instanceof Map ? output.get("structured_blockers") : null;
  if (Array.isArray(structured) && structured.length > 0) {
    collectNestedStrings(structured, texts);
  }
  const escaped = dodId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const boundaryRe = new RegExp(`\\b${escaped}\\b`, "u");
  return texts.some((txt) => boundaryRe.test(txt));
}

function rowStringField(row: PyDict, key: string): string {
  const val = row.get(key);
  return typeof val === "string" ? val : "";
}

/** PS-5：逐行核验一审《最小作弊穿透表（stub_penetration_matrix）》。 */
export function verifyStubPenetrationMatrix(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[] {
  const rawMatrix = output instanceof Map ? output.get("stub_penetration_matrix") : undefined;
  if (rawMatrix === null || (rawMatrix !== undefined && !Array.isArray(rawMatrix))) {
    return ["stub_penetration_matrix 必须是数组"];
  }
  const matrix = Array.isArray(rawMatrix) ? rawMatrix : [];

  const loaded = loadContractDodSpecs(hub, ts);
  if (loaded.error !== null) return [loaded.error];
  const { dodSection, dodList } = loaded;

  if (dodList.length === 0) {
    if (matrix.length > 0) {
      return ["生效合同 definition_of_done 为空，stub_penetration_matrix 必须为空数组或缺省"];
    }
    return [];
  }

  const isPass = pyEq(verdict, "通过");
  const isRework = pyEq(verdict, "返工");
  const returnNames = splitReturnNames(pyStrValue(pyGet(fields, "退回", "")));
  const returnsToGatePre = isRework && returnNames.includes("门禁端");

  if (matrix.length === 0) {
    return ["一审必须提供非空的 stub_penetration_matrix 以核验合同 DoD 作弊穿透覆盖"];
  }

  const dodById = new Map<string, DodSpec>(dodList.map((d) => [d.id, d]));
  const problems: string[] = [];
  const seenIds = new Set<string>();

  for (let idx = 0; idx < matrix.length; idx++) {
    const rawRow = matrix[idx];
    if (!(rawRow instanceof Map)) {
      problems.push(`stub_penetration_matrix[${idx}] 必须是对象`);
      continue;
    }
    const dodId = rowStringField(rawRow, "dod_id").trim();
    const dodQuote = rowStringField(rawRow, "normative_dod_quote");
    const stubHyp = rowStringField(rawRow, "minimal_stub_hypothesis");
    const testFile = rowStringField(rawRow, "killing_test_file").trim();
    const lineOrCase = rowStringField(rawRow, "killing_test_line_or_case").trim();
    const assertQuote = rowStringField(rawRow, "killing_assertion_quote");

    if (!dodId) {
      problems.push(`stub_penetration_matrix[${idx}] 缺少有效的 dod_id`);
      continue;
    }
    if (seenIds.has(dodId)) {
      problems.push(`stub_penetration_matrix 中存在重复的 dod_id "${dodId}"`);
      continue;
    }
    seenIds.add(dodId);

    const spec = dodById.get(dodId);
    if (!spec) {
      problems.push(`stub_penetration_matrix 中的 dod_id "${dodId}" 不在生效合同 definition_of_done 中`);
      continue;
    }

    if (dodSection === null) {
      problems.push(`规范合同缺少 "## Definition of done" 章节，无法核验 ${dodId} 的 normative_dod_quote`);
    } else if (!locateNormalizedSubstring(dodSection, dodQuote, 6).matched) {
      problems.push(
        `stub_penetration_matrix[${dodId}] 的 normative_dod_quote 未在规范合同 "## Definition of done" 章节内命中（禁止引用 Definition of done 节边界之外的段落）`,
      );
    }

    const leakErr = assertNoCodeLeak("minimal_stub_hypothesis", stubHyp, 240, 3);
    if (leakErr !== null) {
      problems.push(`stub_penetration_matrix[${dodId}] 的 minimal_stub_hypothesis 违反禁代码泄漏约束：${leakErr}`);
    }

    const hasAnyHollow =
      testFile === HOLLOW_SENTINEL || lineOrCase === HOLLOW_SENTINEL || assertQuote.trim() === HOLLOW_SENTINEL;
    if (hasAnyHollow) {
      if (isPass) {
        problems.push(`stub_penetration_matrix[${dodId}] 结论为"通过"时严禁使用 ${HOLLOW_SENTINEL}`);
        continue;
      }
      if (!returnsToGatePre) {
        problems.push(`stub_penetration_matrix[${dodId}] 仅在判"返工"且退回包含"门禁端"时才允许填写 ${HOLLOW_SENTINEL}`);
        continue;
      }
      if (lineOrCase !== HOLLOW_SENTINEL || assertQuote.trim() !== HOLLOW_SENTINEL) {
        problems.push(
          `stub_penetration_matrix[${dodId}] 空心哨兵必须成对填写：killing_test_line_or_case 与 killing_assertion_quote 必须同时为 ${HOLLOW_SENTINEL}`,
        );
        continue;
      }
      if (!blockerMentionsDodId(fields, output, dodId)) {
        problems.push(
          `stub_penetration_matrix[${dodId}] 标记了 ${HOLLOW_SENTINEL}，但未在"阻塞项"或 structured_blockers 中明确点名 ${dodId}`,
        );
      }
      continue;
    }

    const hasAnyMeta =
      testFile === META_FILE_SENTINEL
      || lineOrCase === META_ASSERT_SENTINEL
      || assertQuote.trim() === META_ASSERT_SENTINEL;
    if (hasAnyMeta) {
      const fullMetaTriplet =
        testFile === META_FILE_SENTINEL
        && lineOrCase === META_ASSERT_SENTINEL
        && assertQuote.trim() === META_ASSERT_SENTINEL;
      if (!fullMetaTriplet) {
        problems.push(
          `stub_penetration_matrix[${dodId}] 元数据哨兵三元组不完整：必须同时填写 killing_test_file="${META_FILE_SENTINEL}" 与 killing_test_line_or_case/killing_assertion_quote="${META_ASSERT_SENTINEL}"`,
        );
        continue;
      }
      if (!spec.isPureMetadata) {
        problems.push(
          `stub_penetration_matrix[${dodId}] 属于业务 DoD（evidence 含业务检查项 [${spec.evidenceTokens.join(", ")}]），禁止使用 ${META_FILE_SENTINEL} 元数据豁免哨兵`,
        );
      }
      continue;
    }

    const span = parseLineSpan(lineOrCase);
    if ("error" in span) {
      problems.push(`stub_penetration_matrix[${dodId}] ${span.error}`);
      continue;
    }

    const fileRes = readVerifiedTestFile(hub, ts, testFile);
    if (fileRes.error !== null || fileRes.text === null) {
      problems.push(`stub_penetration_matrix[${dodId}] ${fileRes.error ?? "读取测试文件失败"}`);
      continue;
    }

    const occurrences = locateAllNormalizedOccurrences(fileRes.text, assertQuote, 6);
    if (occurrences.length === 0) {
      problems.push(
        `stub_penetration_matrix[${dodId}] 在测试文件 "${testFile}" 中找不到 killing_assertion_quote 原文子串`,
      );
      continue;
    }

    const matched = selectClosestOccurrence(occurrences, span.start, span.end);
    if (matched === null) {
      const actualLocs = occurrences
        .slice(0, 8)
        .map((o) => (o.startLine === o.endLine ? `L${o.startLine}` : `L${o.startLine}-L${o.endLine}`))
        .join(", ");
      problems.push(
        `stub_penetration_matrix[${dodId}] 所填行号 ${lineOrCase} 与 killing_assertion_quote 在 "${testFile}" 中的真实出现位置（${actualLocs}）偏差超过 ±5 行`,
      );
      continue;
    }

    if (!containsExecutableAssertion(fileRes.text, matched.startLine, matched.endLine)) {
      problems.push(
        `stub_penetration_matrix[${dodId}] 在 "${testFile}" L${matched.startLine}-L${matched.endLine} 命中的代码不含真实可执行断言语句（可能只是注释、字符串、导入或探针启动行），请重新定位或打回门禁端`,
      );
    }
  }

  if (isPass) {
    const missingIds = dodList.map((d) => d.id).filter((id) => !seenIds.has(id));
    if (missingIds.length > 0) {
      problems.push(`stub_penetration_matrix 漏填了合同 DoD：${missingIds.join(", ")}`);
    }
  }

  return problems;
}

function verifyFanoutReviewChecks(ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[] {
  const contractObj = pyGet(ts, "contract");
  const rawWarnings = contractObj instanceof Map ? pyGet(contractObj, "fanout_audit_warnings") : null;
  const warningsText = typeof rawWarnings === "string" ? pyStrip(rawWarnings) : "";
  const rawChecks = output instanceof Map ? output.get("fanout_review_checks") : undefined;

  if (rawChecks === null || (rawChecks !== undefined && !Array.isArray(rawChecks))) {
    return ["fanout_review_checks 必须是数组"];
  }
  const checks = Array.isArray(rawChecks) ? rawChecks : [];

  if (!warningsText) {
    return [];
  }

  const isRework = pyEq(verdict, "返工");
  const returnNames = splitReturnNames(pyStrValue(pyGet(fields, "退回", "")));
  if (isRework && (returnNames.includes("规划端") || returnNames.includes("合同端")) && checks.length === 0) {
    return [];
  }

  if (checks.length === 0) {
    return ["生效合同存在一阶扇出预警（fanout_audit_warnings），一审必须填写非空的 fanout_review_checks 逐项核销"];
  }

  const problems: string[] = [];
  let hasRewindRequired = false;
  for (let idx = 0; idx < checks.length; idx++) {
    const item = checks[idx];
    if (!(item instanceof Map)) {
      problems.push(`fanout_review_checks[${idx}] 必须是对象`);
      continue;
    }
    const target = rowStringField(item, "warning_target").trim();
    const disposition = rowStringField(item, "disposition").trim();
    const note = rowStringField(item, "evidence_note");
    if (target.length < 3) {
      problems.push(`fanout_review_checks[${idx}].warning_target 长度不足`);
    }
    if (disposition !== "COMPATIBLE_AS_IS" && disposition !== "REQUIRES_CONTRACT_REWIND") {
      problems.push(`fanout_review_checks[${idx}].disposition 取值非法（"${disposition}"）`);
    }
    if (disposition === "REQUIRES_CONTRACT_REWIND") {
      hasRewindRequired = true;
    }
    const noteLeak = assertNoCodeLeak("evidence_note", note, 240, 3);
    if (!note.trim() || noteLeak !== null) {
      problems.push(`fanout_review_checks[${idx}].evidence_note 无效：${noteLeak ?? "不能为空"}`);
    }
  }

  if (hasRewindRequired && pyEq(verdict, "通过")) {
    problems.push("fanout_review_checks 中含 REQUIRES_CONTRACT_REWIND 条目，一审禁止判通过，必须判返工并退回合同端扩围或补豁免");
  }
  return problems;
}

/** PS-6：一审（4-audit-pre）总取证入口（按冻结豁免顺序核验矩阵与扇出核销）。 */
export function verifyAuditPreForensics(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[] {
  // 0. A2 结构化阻塞项核验先于热修补与旧夹具豁免执行
  const a2Problems = verifyStructuredBlockers(hub, ts, "4-audit-pre", verdict, fields, output);

  // 1. 热修补增量一审豁免矩阵与扇出，但返回 A2 核验结果
  const oracleObj = pyGet(ts, "oracle");
  if (oracleObj instanceof Map && pyTruthy(pyGet(oracleObj, "hotfix_diff"))) {
    return [...a2Problems, ...verifyJevAdvisoryRebuttals(hub, ts, "4-audit-pre", verdict, output)];
  }

  // 2. 历史 Engine.verifyDelivery 直调兼容：携带 report 但无 review_schema_v2 且未显式携带矩阵/扇出/结构化阻塞项键
  const isMap = output instanceof Map;
  const isV2 = isMap && pyTruthy(pyGet(output, "review_schema_v2"));
  const hasMatrixKey = isMap && output.has("stub_penetration_matrix");
  const hasFanoutKey = isMap && output.has("fanout_review_checks");
  const hasStructuredKey = isMap && output.has("structured_blockers");
  if (isMap && output.has("report") && !isV2 && !hasMatrixKey && !hasFanoutKey && !hasStructuredKey) {
    return [...a2Problems, ...verifyJevAdvisoryRebuttals(hub, ts, "4-audit-pre", verdict, output)];
  }

  const rawMatrix = isMap ? output.get("stub_penetration_matrix") : undefined;
  if (rawMatrix === null || (rawMatrix !== undefined && !Array.isArray(rawMatrix))) {
    return [...a2Problems, "stub_penetration_matrix 必须是数组", ...verifyJevAdvisoryRebuttals(hub, ts, "4-audit-pre", verdict, output)];
  }
  const matrix = Array.isArray(rawMatrix) ? rawMatrix : [];

  // 3. 退规划端/合同端（不含门禁端）且矩阵缺省或为空时豁免矩阵
  const isRework = pyEq(verdict, "返工");
  const returnNames = splitReturnNames(pyStrValue(pyGet(fields, "退回", "")));
  const exemptMatrixOnRework = isRework && !returnNames.includes("门禁端") && matrix.length === 0;

  const problems: string[] = [...a2Problems];
  if (!exemptMatrixOnRework) {
    const loaded = loadContractDodSpecs(hub, ts);
    if (loaded.error !== null) {
      if (matrix.length === 0) {
        problems.push("一审必须提供非空的 stub_penetration_matrix", loaded.error);
      } else {
        problems.push(loaded.error);
      }
    } else if (loaded.dodList.length === 0) {
      if (matrix.length > 0) {
        problems.push("生效合同 definition_of_done 为空，stub_penetration_matrix 必须为空数组或缺省");
      }
    } else {
      problems.push(...verifyStubPenetrationMatrix(hub, ts, verdict, fields, output));
    }
  }

  problems.push(...verifyFanoutReviewChecks(ts, verdict, fields, output));
  problems.push(...verifyJevAdvisoryRebuttals(hub, ts, "4-audit-pre", verdict, output));
  return problems;
}

/** PS-7：对矩阵逐行反算真实命中起止行号（哨兵行写 0/0），返回恰 8 键的行 Map 列表。 */
export function resolveStubPenetrationRows(hub: Hub, ts: PyDict, output: PyValue): PyDict[] {
  if (!(output instanceof Map)) return [];
  const rawMatrix = output.get("stub_penetration_matrix");
  if (!Array.isArray(rawMatrix) || rawMatrix.length === 0) return [];

  const rows: PyDict[] = [];
  for (const rawRow of rawMatrix) {
    if (!(rawRow instanceof Map)) continue;
    const dodId = rowStringField(rawRow, "dod_id");
    const dodQuote = rowStringField(rawRow, "normative_dod_quote");
    const stubHyp = rowStringField(rawRow, "minimal_stub_hypothesis");
    const testFile = rowStringField(rawRow, "killing_test_file");
    const lineOrCase = rowStringField(rawRow, "killing_test_line_or_case");
    const assertQuote = rowStringField(rawRow, "killing_assertion_quote");

    let resolvedStart = 0;
    let resolvedEnd = 0;

    const isSentinel =
      testFile.trim() === META_FILE_SENTINEL
      || lineOrCase.trim() === META_ASSERT_SENTINEL
      || assertQuote.trim() === META_ASSERT_SENTINEL
      || testFile.trim() === HOLLOW_SENTINEL
      || lineOrCase.trim() === HOLLOW_SENTINEL
      || assertQuote.trim() === HOLLOW_SENTINEL;

    if (!isSentinel) {
      const span = parseLineSpan(lineOrCase);
      const fileRes = !("error" in span) ? readVerifiedTestFile(hub, ts, testFile) : { text: null, error: "span" };
      if (!("error" in span) && fileRes.text !== null) {
        const occurrences = locateAllNormalizedOccurrences(fileRes.text, assertQuote, 6);
        const matched = selectClosestOccurrence(occurrences, span.start, span.end);
        if (matched !== null) {
          resolvedStart = matched.startLine;
          resolvedEnd = matched.endLine;
        }
      }
    }

    rows.push(
      new Map<string, PyValue>([
        ["dod_id", dodId],
        ["normative_dod_quote", dodQuote],
        ["minimal_stub_hypothesis", stubHyp],
        ["killing_test_file", testFile],
        ["killing_test_line_or_case", lineOrCase],
        ["killing_assertion_quote", assertQuote],
        ["resolved_start_line", resolvedStart],
        ["resolved_end_line", resolvedEnd],
      ]),
    );
  }
  return rows;
}

function resolveArchiveTaskKey(ts: PyDict): string | null {
  const rawContractTask = pyGet(ts, "contract_task");
  if (typeof rawContractTask === "string") {
    const stripped = pyStrip(rawContractTask);
    if (stripped) return stripped;
  }
  const rawTask = pyGet(ts, "task");
  if (typeof rawTask === "string") {
    const firstSeg = pyStrip(rawTask).split("-")[0]?.trim() ?? "";
    if (firstSeg) return firstSeg;
  }
  return null;
}

/** PS-8：归档一审最小作弊穿透表取证记录，返回相对 hub.repo 的 POSIX 路径。 */
export function archiveStubPenetrationEvidence(hub: Hub, ts: PyDict, fields: PyDict, output: PyValue): Promise<string | null> {
  return Promise.resolve(archiveStubPenetrationEvidenceSync(hub, ts, fields, output));
}

function archiveStubPenetrationEvidenceSync(
  hub: Hub,
  ts: PyDict,
  fields: PyDict,
  output: PyValue,
): string | null {
  if (!(output instanceof Map)) return null;
  const rawMatrix = output.get("stub_penetration_matrix");
  if (!Array.isArray(rawMatrix) || rawMatrix.length === 0) return null;

  const taskKey = resolveArchiveTaskKey(ts);
  if (!taskKey) return null;

  const rawVerdict = fields instanceof Map ? fields.get("结论") : undefined;
  const verdict = typeof rawVerdict === "string" ? rawVerdict : "";

  const contractObj = pyGet(ts, "contract");
  const rawContractSha = contractObj instanceof Map ? pyGet(contractObj, "sha256") : null;
  const contractSha = typeof rawContractSha === "string" ? rawContractSha : "";

  const oracleObj = pyGet(ts, "oracle");
  const rawOracleSha = oracleObj instanceof Map ? pyGet(oracleObj, "sha") : null;
  const oracleSha = typeof rawOracleSha === "string" ? rawOracleSha : "";

  const rows = resolveStubPenetrationRows(hub, ts, output).map((r) => ({
    dod_id: rowStringField(r, "dod_id"),
    normative_dod_quote: rowStringField(r, "normative_dod_quote"),
    minimal_stub_hypothesis: rowStringField(r, "minimal_stub_hypothesis"),
    killing_test_file: rowStringField(r, "killing_test_file"),
    killing_test_line_or_case: rowStringField(r, "killing_test_line_or_case"),
    killing_assertion_quote: rowStringField(r, "killing_assertion_quote"),
    resolved_start_line: Number(r.get("resolved_start_line") ?? 0),
    resolved_end_line: Number(r.get("resolved_end_line") ?? 0),
  }));

  const stageTaskId = `${taskKey}-4-audit-pre`;
  const evidenceDir = purePathStr(hub.taskDir(stageTaskId), "evidence");
  mkdirSync(evidenceDir, { recursive: true });

  const stamp = utcCompact();
  let fileName = `stub-penetration-${stamp}.json`;
  let suffixIdx = 1;
  while (existsSync(purePathStr(evidenceDir, fileName))) {
    fileName = `stub-penetration-${stamp}-${suffixIdx}.json`;
    suffixIdx += 1;
  }

  const doc = {
    schema_version: "themis.audit_pre_stub_matrix.v1",
    task_id: stageTaskId,
    verdict,
    contract_sha256: contractSha,
    oracle_sha: oracleSha,
    created_at: utcNow(),
    rows,
  };

  const fullFilePath = purePathStr(evidenceDir, fileName);
  writeTextAtomic(fullFilePath, `${JSON.stringify(doc, null, 2)}${LF}`);
  return relative(hub.repo, fullFilePath).replace(/\\/gu, "/");
}

// ─────────────────────────────────────────────────────────────────────────────
// A2 结构化阻塞项（PS-9 / PS-10 / PS-11）
// ─────────────────────────────────────────────────────────────────────────────

const BLOCKER_KINDS = new Set(["UNMET_CONTRACT_CLAUSE", "COUNTEREXAMPLE_TRACE", "EQUIVALENT_MUTANT_FALLACY"]);
const RETURN_TARGETS = new Set(["规划端", "合同端", "门禁端", "战后门禁", "执行端"]);
const PRE_AUDIT_TARGETS = new Set(["规划端", "合同端", "门禁端"]);
const FIXED_SECTION_TOKENS = new Set([
  "BEHAVIOR_CONTRACT",
  "FORBIDDEN",
  "SCOPE",
  "STOP_CONDITIONS",
  "VALIDATION_COMMANDS",
  "PLAN_GOAL",
]);
const BLOCKER_ID_RE = /^B[1-9][0-9]*$/u;
const VAGUE_RE = /^(?:无|略|none|n\/a|null|tbd|待定|见报告|代码审查|静态审查|代码风格|可读性|任意输入|正常输入)$/iu;
const TASTE_RE =
  /(?:建议|推荐|最好|宜|可以考虑)(?:增加|改为|拆分|重命名|优化)|(?:命名|拆分|行数|风格|可读性|优雅|整洁)(?:不够|欠佳|偏长|过长|较差)|类型(?:系统|签名)?已(?:保证|约束)非空/u;
const CONCRETE_ERROR_RE =
  /(?:返回|抛出|异常|崩溃|损坏|丢失|越界|死锁|泄漏|失败|错误|error|exception|throw|undefined|nan|null|exit|status)/iu;
const REQUIRED_BLOCKER_FIELDS = [
  "blocker_id",
  "return_target",
  "blocker_kind",
  "clause_or_mutant_id",
  "normative_quote",
  "target_file",
  "target_quote",
  "counterexample_input",
  "corrupted_state",
] as const;
const STRICT_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

function codePointLen(s: string): number {
  return [...s].length;
}

function decodeStrictUtf8File(filePath: string): { text: string | null; error: string | null } {
  let rawBytes: Buffer;
  try {
    rawBytes = readFileSync(filePath);
  } catch (err) {
    return { text: null, error: `读取文件失败：${err instanceof Error ? err.message : String(err)}` };
  }
  try {
    return { text: STRICT_UTF8_DECODER.decode(rawBytes), error: null };
  } catch {
    return { text: null, error: "目标文件不是合法 UTF-8 文本" };
  }
}

function checkRepoRelativeSymlink(repoRoot: string, fullTargetPath: string): string | null {
  if (repoRoot) {
    const rel = relative(repoRoot, fullTargetPath).replace(/\\/gu, "/");
    if (rel && !rel.startsWith("..") && !rel.startsWith("/") && !/^[A-Za-z]:/u.test(rel)) {
      if (firstLinkComponent(repoRoot, rel) !== null) {
        return "路径含符号链接或重解析点（symlink/reparse），拒绝越界读取";
      }
    }
  }
  try {
    if (lstatSync(fullTargetPath).isSymbolicLink()) {
      return "路径是符号链接或重解析点（symlink/reparse），拒绝越界读取";
    }
  } catch {
    // ENOENT handled by caller
  }
  return null;
}

function decisionsTextFromTs(ts: PyDict): string {
  const raw = pyGet(ts, "decisions");
  if (!Array.isArray(raw)) return "";
  const parts: string[] = [];
  for (const item of raw) {
    if (item instanceof Map) {
      const t = item.get("text");
      if (typeof t === "string" && t.trim()) parts.push(t);
    }
  }
  return parts.join("\n");
}

function resolveMainTaskPrefix(ts: PyDict): string {
  const rawTask = pyStrip(pyStrValue(pyGet(ts, "task", "")));
  return rawTask.split("-")[0]?.trim() ?? "";
}

function readPlanReportSafe(hub: Hub, ts: PyDict): { text: string | null; error: string | null } {
  const taskKey = resolveMainTaskPrefix(ts);
  if (!taskKey) return { text: null, error: "读不到规划报告（缺少有效主任务号）" };
  const reportPath = purePathStr(hub.taskDir(`${taskKey}-1-plan`), "report.md");
  const linkErr = checkRepoRelativeSymlink(hub.repo, reportPath);
  if (linkErr !== null) return { text: null, error: linkErr };
  if (!existsSync(reportPath)) return { text: null, error: "读不到规划报告" };
  return decodeStrictUtf8File(reportPath);
}

function loadContractForA2(
  hub: Hub,
  ts: PyDict,
): {
  normativeBody: string;
  legalIds: Set<string>;
  hasNonFixedIds: boolean;
  error: string | null;
} {
  const contractObj = pyGet(ts, "contract");
  const contractKey = contractObj instanceof Map ? pyGet(contractObj, "key") : null;
  if (typeof contractKey !== "string" || !contractKey.trim()) {
    return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: "读不到生效合同（ts.contract 缺少有效 key）" };
  }
  let mdPath: string;
  let jsonPath: string;
  try {
    [mdPath, jsonPath] = contractPaths(hub, ts);
  } catch {
    return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: "读不到生效合同（路径解析失败）" };
  }
  const mdLink = checkRepoRelativeSymlink(hub.repo, mdPath);
  if (mdLink !== null) return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: mdLink };
  const jsLink = checkRepoRelativeSymlink(hub.repo, jsonPath);
  if (jsLink !== null) return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: jsLink };

  if (!existsSync(mdPath) || !existsSync(jsonPath)) {
    return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: "读不到生效合同（合同文件缺失）" };
  }
  const mdRes = decodeStrictUtf8File(mdPath);
  const jsRes = decodeStrictUtf8File(jsonPath);
  if (mdRes.error !== null || mdRes.text === null || jsRes.error !== null || jsRes.text === null) {
    return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: "读不到生效合同（读取失败）" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsRes.text);
  } catch {
    return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: "读不到生效合同（派生 JSON 非法）" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { normativeBody: "", legalIds: new Set(), hasNonFixedIds: false, error: "读不到生效合同（派生 JSON 非对象）" };
  }
  const parsedRec = parsed as Record<string, unknown>;
  const ids = collectLegalIds(parsedRec, ts);
  let hasNonFixed = false;
  for (const id of ids) {
    if (!FIXED_SECTION_TOKENS.has(id)) {
      hasNonFixed = true;
      break;
    }
  }
  const normativeBody = stripRepoNavigationIfPresent(extractNormativeContract(mdRes.text));
  return { normativeBody, legalIds: ids, hasNonFixedIds: hasNonFixed, error: null };
}

function collectLegalIds(parsed: Record<string, unknown>, ts: PyDict): Set<string> {
  const ids = new Set<string>();
  const dodArr = parsed["definition_of_done"];
  if (Array.isArray(dodArr)) {
    for (const e of dodArr) {
      if (e && typeof e === "object" && !Array.isArray(e)) {
        const id = (e as Record<string, unknown>)["id"];
        if (typeof id === "string" && id.trim()) ids.add(id.trim());
      }
    }
  }
  const psRaw = parsed["public_surface"];
  if (Array.isArray(psRaw)) {
    for (const e of psRaw) {
      if (e && typeof e === "object" && !Array.isArray(e)) {
        const sid = (e as Record<string, unknown>)["surface_id"];
        if (typeof sid === "string" && sid.trim()) ids.add(sid.trim());
      }
    }
  } else if (psRaw && typeof psRaw === "object" && !Array.isArray(psRaw)) {
    const items = (psRaw as Record<string, unknown>)["items"];
    if (Array.isArray(items)) {
      for (const e of items) {
        if (e && typeof e === "object" && !Array.isArray(e)) {
          const sid = (e as Record<string, unknown>)["surface_id"];
          if (typeof sid === "string" && sid.trim()) ids.add(sid.trim());
        }
      }
    }
  }
  const tsContract = pyGet(ts, "contract");
  if (tsContract instanceof Map) {
    const tsPs = tsContract.get("public_surface");
    if (Array.isArray(tsPs)) {
      for (const e of tsPs) {
        if (e instanceof Map) {
          const sid = e.get("surface_id");
          if (typeof sid === "string" && sid.trim()) ids.add(sid.trim());
        }
      }
    } else if (tsPs instanceof Map) {
      const tsItems = tsPs.get("items");
      if (Array.isArray(tsItems)) {
        for (const e of tsItems) {
          if (e instanceof Map) {
            const sid = e.get("surface_id");
            if (typeof sid === "string" && sid.trim()) ids.add(sid.trim());
          }
        }
      }
    }
  }
  const checks = parsed["checks"];
  if (Array.isArray(checks)) {
    for (const e of checks) {
      if (e && typeof e === "object" && !Array.isArray(e)) {
        const cid = (e as Record<string, unknown>)["id"];
        if (typeof cid === "string" && cid.trim()) ids.add(cid.trim());
      }
    }
  }
  for (const tok of FIXED_SECTION_TOKENS) ids.add(tok);
  return ids;
}

function readPostWorktreePath(ts: PyDict): string | null {
  const execObj = pyGet(ts, "exec");
  if (!(execObj instanceof Map)) return null;
  const runDir = pyGet(execObj, "run_dir");
  if (typeof runDir !== "string" || !runDir.trim()) return null;
  const dirName = purePathName(pathArg(runDir));
  const wsObj = pyGet(ts, "workspaces");
  if (!(wsObj instanceof Map)) return null;
  const wsEntry = wsObj.get(`post-${dirName}`) ?? wsObj.get(dirName);
  if (!(wsEntry instanceof Map)) return null;
  const wsPath = wsEntry.get("path");
  if (typeof wsPath !== "string" || !wsPath.trim()) return null;
  return wsPath;
}

function parseMutationSpecFile(filePath: string): { mutations: Array<Record<string, unknown>> | null; error: string | null } {
  const decoded = decodeStrictUtf8File(filePath);
  if (decoded.error !== null || decoded.text === null) {
    return { mutations: null, error: "读不到 mutation-spec.json" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded.text);
  } catch {
    return { mutations: null, error: "mutation-spec.json 格式非法" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { mutations: null, error: "mutation-spec.json 格式非法" };
  }
  const muts = (parsed as Record<string, unknown>)["mutations"];
  if (!Array.isArray(muts)) {
    return { mutations: null, error: "mutation-spec.json 格式非法" };
  }
  const result: Array<Record<string, unknown>> = [];
  for (const m of muts) {
    if (m && typeof m === "object" && !Array.isArray(m)) result.push(m as Record<string, unknown>);
  }
  return { mutations: result, error: null };
}

function readMutationSpec(hub: Hub, ts: PyDict): { mutations: Array<Record<string, unknown>> | null; error: string | null } {
  const postPath = readPostWorktreePath(ts);
  if (postPath) {
    const linkComp = firstLinkComponent(postPath, "mutation-spec.json");
    if (linkComp !== null) return { mutations: null, error: "mutation-spec.json 路径含符号链接或重解析点" };
    const specPath = join(postPath, "mutation-spec.json");
    if (existsSync(specPath)) {
      return parseMutationSpecFile(specPath);
    }
  }
  const gpObj = pyGet(ts, "gate_post");
  if (gpObj instanceof Map) {
    const mutateSpec = gpObj.get("mutate_spec");
    if (typeof mutateSpec === "string" && mutateSpec.trim()) {
      const resolved = mutateSpec.startsWith("/") || /^[A-Za-z]:/u.test(mutateSpec) ? mutateSpec : join(hub.repo, mutateSpec);
      const linkErr = checkRepoRelativeSymlink(hub.repo, resolved);
      if (linkErr !== null) return { mutations: null, error: linkErr };
      if (existsSync(resolved)) {
        return parseMutationSpecFile(resolved);
      }
    }
  }
  return { mutations: null, error: "读不到 mutation-spec.json" };
}

function safeRelPosixPath(raw: string): { rel: string } | { error: string } {
  if (/[\x00-\x1f]/u.test(raw) || raw.includes("\\")) {
    return { error: "target_file 必须是仓库内相对 POSIX 路径" };
  }
  let s = raw.trim();
  while (s.startsWith("./")) s = s.slice(2);
  if (s.startsWith("inputs/")) s = s.slice("inputs/".length);
  while (s.startsWith("./")) s = s.slice(2);
  if (!s || s.startsWith("/") || /^[A-Za-z]:/u.test(s)) {
    return { error: "target_file 必须是仓库内相对 POSIX 路径" };
  }
  const segs = s.split("/");
  if (segs.some((seg) => !seg || seg === "." || seg === "..")) {
    return { error: "target_file 必须是仓库内相对 POSIX 路径" };
  }
  return { rel: s };
}

function tryReadWorktreeDir(dirPath: string, candidates: readonly string[]): { text: string | null; resolvedPath: string | null; fatalError: string | null } {
  for (const cand of candidates) {
    const linkComp = firstLinkComponent(dirPath, cand);
    if (linkComp !== null) {
      return { text: null, resolvedPath: cand, fatalError: `target_file 路径组件 "${linkComp}" 是符号链接或重解析点` };
    }
    const full = join(dirPath, cand);
    let lst: ReturnType<typeof lstatSync> | null = null;
    try {
      lst = lstatSync(full);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT" || code === "ENOTDIR") continue;
      return { text: null, resolvedPath: cand, fatalError: `读取目标文件失败：${err instanceof Error ? err.message : String(err)}` };
    }
    if (lst.isSymbolicLink()) {
      return { text: null, resolvedPath: cand, fatalError: "target_file 是符号链接或重解析点" };
    }
    if (!lst.isFile()) {
      return { text: null, resolvedPath: cand, fatalError: `target_file（"${cand}"）不是普通文件` };
    }
    const decoded = decodeStrictUtf8File(full);
    if (decoded.error !== null) return { text: null, resolvedPath: cand, fatalError: decoded.error };
    return { text: decoded.text, resolvedPath: cand, fatalError: null };
  }
  return { text: null, resolvedPath: null, fatalError: null };
}

function tryReadOracleBlobStrict(
  repoRoot: string,
  oracleSha: string,
  candidates: readonly string[],
): { text: string | null; resolvedPath: string | null; fatalError: string | null } {
  for (const cand of candidates) {
    const blobText = readGitBlobText(repoRoot, oracleSha, cand);
    if (blobText === null) continue;
    if (blobText.includes("\uFFFD")) {
      const rawShow = spawnSync("git", ["show", `${oracleSha}:${cand}`], {
        cwd: repoRoot,
        encoding: "buffer",
        timeout: 10000,
        maxBuffer: 10 * 1024 * 1024,
      });
      if (rawShow.status === 0 && rawShow.stdout) {
        try {
          return { text: STRICT_UTF8_DECODER.decode(rawShow.stdout), resolvedPath: cand, fatalError: null };
        } catch {
          return { text: null, resolvedPath: cand, fatalError: "oracle 提交中的目标文件不是合法 UTF-8 文本" };
        }
      }
    }
    return { text: blobText, resolvedPath: cand, fatalError: null };
  }
  return { text: null, resolvedPath: null, fatalError: null };
}

function isExistingDir(p: unknown): p is string {
  if (typeof p !== "string" || !p.trim()) return false;
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function tryReadTargetFile(
  hub: Hub,
  ts: PyDict,
  mode: "4-audit-pre" | "7-audit-post" | "format-any",
  relPath: string,
): { text: string | null; resolvedPath: string; error: string | null } {
  const safe = safeRelPosixPath(relPath);
  if ("error" in safe) return { text: null, resolvedPath: "", error: safe.error };
  const candidates = [safe.rel];
  if (safe.rel.startsWith("src/") && safe.rel.length > 4) candidates.push(safe.rel.slice(4));

  const wsObj = pyGet(ts, "workspaces");
  const gateObj = wsObj instanceof Map ? wsObj.get("gate") : null;
  const rawGatePath = gateObj instanceof Map ? gateObj.get("path") : null;
  const gatePath = isExistingDir(rawGatePath) ? rawGatePath : null;

  const baseObj = wsObj instanceof Map ? wsObj.get("base") : null;
  const rawBasePath = baseObj instanceof Map ? baseObj.get("path") : null;
  const basePath = isExistingDir(rawBasePath) ? rawBasePath : null;

  const oracleObj = pyGet(ts, "oracle");
  const rawOracleSha = oracleObj instanceof Map ? oracleObj.get("sha") : null;
  const oracleSha = typeof rawOracleSha === "string" && rawOracleSha.trim() ? rawOracleSha.trim() : null;

  const rawPostPath = readPostWorktreePath(ts);
  const postPath = isExistingDir(rawPostPath) ? rawPostPath : null;

  if (mode === "7-audit-post") {
    if (postPath === null) return { text: null, resolvedPath: safe.rel, error: "终审找不到候选工作树" };
    const fromPost = tryReadWorktreeDir(postPath, candidates);
    if (fromPost.fatalError !== null) return { text: null, resolvedPath: fromPost.resolvedPath ?? safe.rel, error: fromPost.fatalError };
    if (fromPost.text !== null) return { text: fromPost.text, resolvedPath: fromPost.resolvedPath ?? safe.rel, error: null };
  } else if (mode === "format-any" && postPath !== null) {
    const fromPost = tryReadWorktreeDir(postPath, candidates);
    if (fromPost.fatalError !== null) return { text: null, resolvedPath: fromPost.resolvedPath ?? safe.rel, error: fromPost.fatalError };
    if (fromPost.text !== null) return { text: fromPost.text, resolvedPath: fromPost.resolvedPath ?? safe.rel, error: null };
  }

  // ① gate → ② oracle → ③ base
  if (gatePath !== null) {
    const fromGate = tryReadWorktreeDir(gatePath, candidates);
    if (fromGate.fatalError !== null) return { text: null, resolvedPath: fromGate.resolvedPath ?? safe.rel, error: fromGate.fatalError };
    if (fromGate.text !== null) return { text: fromGate.text, resolvedPath: fromGate.resolvedPath ?? safe.rel, error: null };
  }
  if (oracleSha !== null && hub.repo) {
    const fromOracle = tryReadOracleBlobStrict(hub.repo, oracleSha, candidates);
    if (fromOracle.fatalError !== null) return { text: null, resolvedPath: fromOracle.resolvedPath ?? safe.rel, error: fromOracle.fatalError };
    if (fromOracle.text !== null) return { text: fromOracle.text, resolvedPath: fromOracle.resolvedPath ?? safe.rel, error: null };
  }
  if (basePath !== null) {
    const fromBase = tryReadWorktreeDir(basePath, candidates);
    if (fromBase.fatalError !== null) return { text: null, resolvedPath: fromBase.resolvedPath ?? safe.rel, error: fromBase.fatalError };
    if (fromBase.text !== null) return { text: fromBase.text, resolvedPath: fromBase.resolvedPath ?? safe.rel, error: null };
  }

  return { text: null, resolvedPath: safe.rel, error: `找不到目标文件 "${safe.rel}"` };
}

function formatSpanError(field: string, span: { ok: false; reason: string; detail: string }): string {
  if (span.reason === "TOO_SHORT") return `${field} 过短`;
  if (span.reason === "NOT_FOUND") return `找不到 ${field}`;
  if (span.reason === "AMBIGUOUS") return `${field} 命中多处，请补充上下文使其唯一`;
  if (span.reason === "SPAN_TOO_LONG") return `${field} 超过 35 行`;
  return `${field} 定位失败：${span.detail}`;
}

function resolveTargetSpan(
  hub: Hub,
  ts: PyDict,
  mode: "4-audit-pre" | "7-audit-post" | "format-any",
  returnTarget: string,
  clauseId: string,
  targetFile: string,
  targetQuote: string,
  normativeBodyFallback?: string,
): { startLine: number; endLine: number; sentinel: boolean; error: string | null } {
  const tf = targetFile.trim();
  const tq = targetQuote.trim();

  if (tf === "MISSING_FILE") {
    if (tq !== "MISSING_TARGET") {
      return { startLine: 0, endLine: 0, sentinel: false, error: "MISSING_FILE 时 target_quote 必须为 MISSING_TARGET" };
    }
    return { startLine: 0, endLine: 0, sentinel: true, error: null };
  }

  if (tf === HOLLOW_SENTINEL || tq === HOLLOW_SENTINEL) {
    if (tf !== HOLLOW_SENTINEL || tq !== HOLLOW_SENTINEL) {
      return { startLine: 0, endLine: 0, sentinel: false, error: "HOLLOW_OR_MISSING_ASSERTION 哨兵必须成对填写" };
    }
    if (mode !== "format-any" && (mode !== "4-audit-pre" || returnTarget !== "门禁端")) {
      return {
        startLine: 0,
        endLine: 0,
        sentinel: false,
        error: "HOLLOW_OR_MISSING_ASSERTION 目标哨兵仅允许一审（4-audit-pre）退回门禁端时使用",
      };
    }
    return { startLine: 0, endLine: 0, sentinel: true, error: null };
  }

  if (tf === "NORMATIVE_CONTRACT" || tf === "CONTRACT_MD" || /^\.agent\/plans\/[^/]+\.md$/u.test(tf)) {
    let body = normativeBodyFallback ?? "";
    if (!body) {
      const loaded = loadContractForA2(hub, ts);
      if (loaded.error !== null) return { startLine: 0, endLine: 0, sentinel: false, error: "读不到规范合同" };
      body = loaded.normativeBody;
    }
    const span = locateUniqueNormalizedSpan(body, targetQuote, 6, 35);
    if (!span.ok) return { startLine: 0, endLine: 0, sentinel: false, error: formatSpanError("target_quote", span) };
    return { startLine: span.startLine, endLine: span.endLine, sentinel: false, error: null };
  }

  if (tf === "PLAN_REPORT" || /^\.agent\/mailbox\/tasks\/[^/]+-1-plan\/report\.md$/u.test(tf)) {
    if (mode !== "format-any") {
      const canUsePlanReport =
        returnTarget === "规划端" || (mode === "4-audit-pre" && returnTarget === "合同端" && clauseId === "PLAN_GOAL");
      if (!canUsePlanReport) {
        return {
          startLine: 0,
          endLine: 0,
          sentinel: false,
          error: "PLAN_REPORT 仅允许退回规划端或一审 PLAN_GOAL 退回合同端时定位（其余情况未在规范合同正文，禁止引用规划报告代替规范合同）",
        };
      }
    }
    const planRes = readPlanReportSafe(hub, ts);
    if (planRes.error !== null || planRes.text === null) {
      return { startLine: 0, endLine: 0, sentinel: false, error: planRes.error ?? "读不到规划报告" };
    }
    const span = locateUniqueNormalizedSpan(planRes.text, targetQuote, 6, 35);
    if (!span.ok) return { startLine: 0, endLine: 0, sentinel: false, error: formatSpanError("target_quote", span) };
    return { startLine: span.startLine, endLine: span.endLine, sentinel: false, error: null };
  }

  const fileRes = tryReadTargetFile(hub, ts, mode, targetFile);
  if (fileRes.error !== null || fileRes.text === null) {
    return { startLine: 0, endLine: 0, sentinel: false, error: fileRes.error ?? "找不到目标文件" };
  }
  const span = locateUniqueNormalizedSpan(fileRes.text, targetQuote, 6, 35);
  if (!span.ok) return { startLine: 0, endLine: 0, sentinel: false, error: formatSpanError("target_quote", span) };
  return { startLine: span.startLine, endLine: span.endLine, sentinel: false, error: null };
}

function checkCounterexampleOrStateText(fieldName: "counterexample_input" | "corrupted_state", value: string, idx: number): string[] {
  const errs: string[] = [];
  const trimmed = value.trim();
  const norm = trimmed.replace(/\s+/gu, " ");
  if (VAGUE_RE.test(norm)) {
    errs.push(`structured_blockers[${idx}].${fieldName} 不得填无、略、代码审查、代码风格、可读性等空泛套话`);
  }
  if (trimmed.startsWith("-") || trimmed.startsWith("+")) {
    errs.push(`structured_blockers[${idx}].${fieldName} 严禁以 - 或 + 开头`);
  }
  const maxCp = fieldName === "corrupted_state" ? 260 : 240;
  const leakErr = assertNoCodeLeak(`structured_blockers[${idx}].${fieldName}`, value, maxCp, 3);
  if (leakErr !== null) {
    errs.push(`structured_blockers[${idx}].${fieldName} 违反禁代码泄漏约束：${leakErr}`);
  }
  return errs;
}

function checkTasteFence(returnTarget: string, counterexample: string, corrupted: string): string | null {
  if (returnTarget !== "执行端") return null;
  const hitsTaste = TASTE_RE.test(counterexample) || TASTE_RE.test(corrupted);
  const hitsConcrete = CONCRETE_ERROR_RE.test(corrupted);
  if (hitsTaste && !hitsConcrete) {
    return "退回执行端的 Blocker 必须给出 counterexample_input 触发的具体错误状态或违约结果，纯重构/命名/函数拆分/类型已非空的防御性建议请写入 report.md，不得作为返工阻塞项";
  }
  return null;
}

function verifyNormativeQuoteForA2(
  hub: Hub,
  ts: PyDict,
  suffix: string,
  kind: string,
  returnTarget: string,
  clauseId: string,
  normativeQuote: string,
  normativeBody: string,
  decisionsText: string,
  idx: number,
): string | null {
  const prefix = `structured_blockers[${idx}]`;
  if (kind === "EQUIVALENT_MUTANT_FALLACY") {
    if (suffix !== "7-audit-post" || (returnTarget !== "战后门禁" && returnTarget !== "执行端")) {
      return `${prefix}.blocker_kind: EQUIVALENT_MUTANT_FALLACY 仅允许终审（7-audit-post）退回 战后门禁 或 执行端`;
    }
    if (returnTarget === "执行端") {
      if (normativeQuote.trim() === "MUTATION_EQUIVALENCE_CHALLENGE") {
        return `${prefix}.normative_quote 未在规范合同正文命中（退回执行端时禁止填 MUTATION_EQUIVALENCE_CHALLENGE，禁止引用 ## Repo navigation / ## Rework / ## Retry / ## Tombstone）`;
      }
      if (!locateNormalizedSubstring(normativeBody, normativeQuote, 8).matched) {
        return `${prefix}.normative_quote 未在规范合同正文命中（禁止引用 ## Repo navigation / ## Rework / ## Retry / ## Tombstone）`;
      }
      return null;
    }
    if (normativeQuote.trim() === "MUTATION_EQUIVALENCE_CHALLENGE") return null;
    if (!locateNormalizedSubstring(normativeBody, normativeQuote, 8).matched) {
      return `${prefix}.normative_quote 未在规范合同正文命中（禁止引用 ## Repo navigation / ## Rework / ## Retry / ## Tombstone）`;
    }
    return null;
  }

  const canUsePlanReport =
    returnTarget === "规划端" || (suffix === "4-audit-pre" && returnTarget === "合同端" && clauseId === "PLAN_GOAL");
  const sources: string[] = [normativeBody];
  if (decisionsText) sources.push(decisionsText);
  if (canUsePlanReport) {
    const planRes = readPlanReportSafe(hub, ts);
    if (planRes.text !== null) sources.push(planRes.text);
  }
  for (const src of sources) {
    if (locateNormalizedSubstring(src, normativeQuote, 8).matched) return null;
  }
  return `${prefix}.normative_quote 未在规范合同正文命中（禁止引用 ## Repo navigation / ## Rework / ## Retry / ## Tombstone）`;
}

function verifyMutationSpecMatch(hub: Hub, ts: PyDict, rawClauseId: string, idx: number): string | null {
  const prefix = `structured_blockers[${idx}]`;
  const spec = readMutationSpec(hub, ts);
  if (spec.error !== null) return `${prefix}: ${spec.error}`;
  if (spec.mutations === null) return `${prefix}: 读不到 mutation-spec.json`;
  for (const m of spec.mutations) {
    const name = typeof m["name"] === "string" ? (m["name"] as string) : "";
    if (name === rawClauseId) {
      const equiv = m["equivalent"];
      if (typeof equiv === "string" && equiv.trim().length > 0) return null;
      return `${prefix}: 未在 mutation-spec.json 中匹配到含非空 equivalent 的变异 name`;
    }
  }
  return `${prefix}: 未在 mutation-spec.json 中匹配到含非空 equivalent 的变异 name`;
}

/** PS-9：A2 结构化阻塞项总核验器。 */
export function verifyStructuredBlockers(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[] {
  const isMap = output instanceof Map;
  const raw = isMap ? output.get("structured_blockers") : undefined;

  if (raw !== undefined && !Array.isArray(raw)) {
    return ["structured_blockers 必须是数组"];
  }

  if (pyEq(verdict, "通过")) {
    if (Array.isArray(raw) && raw.length > 0) {
      return ["结论为通过时 structured_blockers 必须省略或为空数组"];
    }
    return [];
  }

  if (!pyEq(verdict, "返工")) return [];

  const isV2 = isMap && pyTruthy(pyGet(output, "review_schema_v2"));
  const hasStructuredKey = isMap && output.has("structured_blockers");
  if (!isV2 && !hasStructuredKey) return [];

  if (!Array.isArray(raw) || raw.length === 0) {
    return ["判定返工时必须填写非空的 structured_blockers 数组"];
  }
  if (raw.length > 20) {
    return ["structured_blockers 至多 20 条"];
  }

  const problems: string[] = [];
  const contractInfo = loadContractForA2(hub, ts);
  if (contractInfo.error !== null) {
    problems.push(contractInfo.error);
  }
  const decisionsText = decisionsTextFromTs(ts);
  const seenIds = new Set<string>();
  const blockerTargets = new Set<string>();
  const mode: "4-audit-pre" | "7-audit-post" = suffix === "7-audit-post" ? "7-audit-post" : "4-audit-pre";

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const prefix = `structured_blockers[${i}]`;
    if (!(item instanceof Map)) {
      problems.push(`${prefix} 必须是对象`);
      continue;
    }

    const fieldVals = new Map<string, string>();
    let missingAny = false;
    for (const key of REQUIRED_BLOCKER_FIELDS) {
      const val = item.get(key);
      if (typeof val !== "string") {
        problems.push(`${prefix} 缺少字符串字段 ${key}`);
        missingAny = true;
      } else {
        fieldVals.set(key, val);
        if (!val.trim()) {
          problems.push(
            key === "target_file"
              ? `${prefix}.target_file 不能为空白字符串（target_file 必须是仓库内相对 POSIX 路径）`
              : `${prefix}.${key} 不能为空白字符串`,
          );
          missingAny = true;
        }
      }
    }
    if (missingAny) continue;

    const rawBlockerId = fieldVals.get("blocker_id")!;
    const rawReturnTarget = fieldVals.get("return_target")!;
    const rawBlockerKind = fieldVals.get("blocker_kind")!;
    const rawClauseId = fieldVals.get("clause_or_mutant_id")!;
    const rawNormQuote = fieldVals.get("normative_quote")!;
    const rawTargetFile = fieldVals.get("target_file")!;
    const rawTargetQuote = fieldVals.get("target_quote")!;
    const rawCounterInput = fieldVals.get("counterexample_input")!;
    const rawCorruptedSt = fieldVals.get("corrupted_state")!;

    if (!BLOCKER_ID_RE.test(rawBlockerId)) {
      problems.push(`${prefix}.blocker_id 必须符合 ^B[1-9][0-9]*$（当前 "${rawBlockerId}"）`);
    }
    if (seenIds.has(rawBlockerId)) {
      problems.push(`structured_blockers 中存在重复的 blocker_id: ${rawBlockerId}`);
    }
    seenIds.add(rawBlockerId);

    if (codePointLen(rawClauseId) < 1 || codePointLen(rawClauseId) > 200) {
      problems.push(`${prefix}.clause_or_mutant_id 码点长度必须在 1..200 范围内`);
    }
    if (codePointLen(rawNormQuote) < 8 || codePointLen(rawNormQuote) > 300) {
      problems.push(`${prefix}.normative_quote 码点长度必须在 8..300 范围内`);
    }
    if (codePointLen(rawTargetFile) < 1 || codePointLen(rawTargetFile) > 260) {
      problems.push(`${prefix}.target_file 码点长度必须在 1..260 范围内`);
    }
    if (codePointLen(rawTargetQuote) < 6 || codePointLen(rawTargetQuote) > 300) {
      problems.push(`${prefix}.target_quote 码点长度必须在 6..300 范围内`);
    }
    if (codePointLen(rawCounterInput) < 6 || codePointLen(rawCounterInput) > 240) {
      problems.push(`${prefix}.counterexample_input 码点长度必须在 6..240 范围内`);
    }
    if (codePointLen(rawCorruptedSt) < 8 || codePointLen(rawCorruptedSt) > 260) {
      problems.push(`${prefix}.corrupted_state 码点长度必须在 8..260 范围内`);
    }

    const returnTarget = rawReturnTarget.trim();
    const blockerKind = rawBlockerKind.trim();
    const clauseId = rawClauseId.trim();

    if (!BLOCKER_KINDS.has(blockerKind)) {
      problems.push(`${prefix}.blocker_kind 取值非法（"${rawBlockerKind}"）`);
    }
    if (!RETURN_TARGETS.has(returnTarget) || rawReturnTarget !== returnTarget) {
      problems.push(`${prefix}.return_target 取值非法（"${rawReturnTarget}"）`);
    } else if (suffix === "4-audit-pre" && !PRE_AUDIT_TARGETS.has(returnTarget)) {
      problems.push("一审（4-audit-pre）的 structured_blockers.return_target 只能退回 规划端/合同端/门禁端");
    }
    blockerTargets.add(returnTarget);

    if (contractInfo.error === null) {
      if (blockerKind === "UNMET_CONTRACT_CLAUSE" || blockerKind === "COUNTEREXAMPLE_TRACE") {
        const relaxedOk = !contractInfo.hasNonFixedIds && (/^D\d+$/u.test(clauseId) || /^V\d+$/u.test(clauseId));
        if (!contractInfo.legalIds.has(clauseId) && !relaxedOk) {
          problems.push(`${prefix}.clause_or_mutant_id（"${clauseId}"）不在生效合同的合法条款 ID 集合中`);
        }
        const quoteErr = verifyNormativeQuoteForA2(
          hub,
          ts,
          suffix,
          blockerKind,
          returnTarget,
          clauseId,
          rawNormQuote,
          contractInfo.normativeBody,
          decisionsText,
          i,
        );
        if (quoteErr !== null) problems.push(quoteErr);
      } else if (blockerKind === "EQUIVALENT_MUTANT_FALLACY") {
        const quoteErr = verifyNormativeQuoteForA2(
          hub,
          ts,
          suffix,
          blockerKind,
          returnTarget,
          clauseId,
          rawNormQuote,
          contractInfo.normativeBody,
          decisionsText,
          i,
        );
        if (quoteErr !== null) problems.push(quoteErr);
        if (suffix === "7-audit-post" && (returnTarget === "战后门禁" || returnTarget === "执行端")) {
          const mutErr = verifyMutationSpecMatch(hub, ts, rawClauseId, i);
          if (mutErr !== null) problems.push(mutErr);
        }
      }
    } else if (blockerKind === "EQUIVALENT_MUTANT_FALLACY") {
      if (suffix !== "7-audit-post" || (returnTarget !== "战后门禁" && returnTarget !== "执行端")) {
        problems.push(`${prefix}.blocker_kind: EQUIVALENT_MUTANT_FALLACY 仅允许终审（7-audit-post）退回 战后门禁 或 执行端`);
      } else {
        if (returnTarget === "执行端" && rawNormQuote.trim() === "MUTATION_EQUIVALENCE_CHALLENGE") {
          problems.push(
            `${prefix}.normative_quote 未在规范合同正文命中（EQUIVALENT_MUTANT_FALLACY 退回执行端时禁止填 MUTATION_EQUIVALENCE_CHALLENGE，禁止引用 ## Repo navigation / ## Rework / ## Retry / ## Tombstone）`,
          );
        }
        const mutErr = verifyMutationSpecMatch(hub, ts, rawClauseId, i);
        if (mutErr !== null) problems.push(mutErr);
      }
    }

    const spanRes = resolveTargetSpan(
      hub,
      ts,
      mode,
      returnTarget,
      clauseId,
      rawTargetFile,
      rawTargetQuote,
      contractInfo.normativeBody || undefined,
    );
    if (spanRes.error !== null) {
      problems.push(`${prefix}: ${spanRes.error}`);
    }

    problems.push(...checkCounterexampleOrStateText("counterexample_input", rawCounterInput, i));
    problems.push(...checkCounterexampleOrStateText("corrupted_state", rawCorruptedSt, i));
    const tasteErr = checkTasteFence(returnTarget, rawCounterInput, rawCorruptedSt);
    if (tasteErr !== null) problems.push(tasteErr);
  }

  const headerTargets = new Set<string>();
  for (const name of splitReturnNames(pyStrValue(pyGet(fields, "退回", "")))) {
    const trimmed = name.trim();
    if (trimmed && trimmed !== "无") headerTargets.add(trimmed);
  }
  const headerArr = [...headerTargets].sort();
  const blockerArr = [...blockerTargets].sort();
  if (headerArr.length !== blockerArr.length || headerArr.some((v, idx) => v !== blockerArr[idx])) {
    problems.push(
      `structured_blockers 的 return_target 集合与信件 退回 栏不一致：退回={${headerArr.join(",")}} vs blockers={${blockerArr.join(",")}}`,
    );
  }

  if (suffix === "4-audit-pre") {
    const rawMatrix = isMap ? output.get("stub_penetration_matrix") : undefined;
    if (Array.isArray(rawMatrix)) {
      for (const mRow of rawMatrix) {
        if (!(mRow instanceof Map)) continue;
        const kf = rowStringField(mRow, "killing_test_file").trim();
        const kl = rowStringField(mRow, "killing_test_line_or_case").trim();
        const ka = rowStringField(mRow, "killing_assertion_quote").trim();
        if (kf === HOLLOW_SENTINEL || kl === HOLLOW_SENTINEL || ka === HOLLOW_SENTINEL) {
          const dodId = rowStringField(mRow, "dod_id").trim();
          if (!dodId) continue;
          const hasMatch = raw.some((item) => {
            if (!(item instanceof Map)) return false;
            const rt = rowStringField(item, "return_target").trim();
            const cid = rowStringField(item, "clause_or_mutant_id").trim();
            return rt === "门禁端" && cid === dodId;
          });
          if (!hasMatch) {
            problems.push(
              `stub_penetration_matrix 中 ${dodId} 标记了 HOLLOW_OR_MISSING_ASSERTION，structured_blockers 必须有一条 return_target="门禁端" 且 clause_or_mutant_id="${dodId}" 的阻塞项`,
            );
          }
        }
      }
    }
  }

  return problems;
}

function foldWsA3(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function isSelfReferentialProofA3(foldedProof: string, foldedOld: string): boolean {
  if (!foldedOld) return false;
  if (foldedProof === foldedOld) return true;
  if (foldedOld.includes(foldedProof)) return true;
  if (foldedProof.includes(foldedOld) && codePointLen(foldedProof) < codePointLen(foldedOld) + 12) {
    return true;
  }
  return false;
}

function tryReadSinglePostFileStrict(
  postDir: string,
  cand: string,
): { text: string | null; fatalError: string | null } {
  const linkComp = firstLinkComponent(postDir, cand);
  if (linkComp !== null) {
    return { text: null, fatalError: `路径组件 "${linkComp}" 是符号链接或重解析点` };
  }
  const full = join(postDir, cand);
  let lst: ReturnType<typeof lstatSync>;
  try {
    lst = lstatSync(full);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return { text: null, fatalError: null };
    return { text: null, fatalError: err instanceof Error ? err.message : String(err) };
  }
  if (lst.isSymbolicLink()) {
    return { text: null, fatalError: "文件是符号链接或重解析点" };
  }
  if (!lst.isFile()) {
    return { text: null, fatalError: `"${cand}" 不是普通文件` };
  }
  const decoded = decodeStrictUtf8File(full);
  if (decoded.error !== null) return { text: null, fatalError: decoded.error };
  return { text: decoded.text, fatalError: null };
}

function resolvePostFileWithSrcFallback(
  postDir: string,
  rawPath: string,
): { text: string | null; resolvedPath: string; error: string | null } {
  const safe = safeRelPosixPath(rawPath);
  if ("error" in safe) {
    return { text: null, resolvedPath: "", error: safe.error };
  }
  const primary = tryReadSinglePostFileStrict(postDir, safe.rel);
  if (primary.fatalError !== null) {
    return { text: null, resolvedPath: safe.rel, error: primary.fatalError };
  }
  if (primary.text !== null) {
    return { text: primary.text, resolvedPath: safe.rel, error: null };
  }
  if (safe.rel.startsWith("src/") && safe.rel.length > 4) {
    const stripped = safe.rel.slice(4);
    const safeStripped = safeRelPosixPath(stripped);
    if (!("error" in safeStripped)) {
      const fb = tryReadSinglePostFileStrict(postDir, safeStripped.rel);
      if (fb.fatalError !== null) {
        return { text: null, resolvedPath: safeStripped.rel, error: fb.fatalError };
      }
      if (fb.text !== null) {
        return { text: fb.text, resolvedPath: safeStripped.rel, error: null };
      }
    }
  }
  return { text: null, resolvedPath: safe.rel, error: `找不到文件 "${safe.rel}"` };
}

interface EquivalentTargetSpec {
  readonly name: string;
  readonly file: string;
  readonly equivalentKind: string;
  readonly oldSnippet: string;
}

/** PS-2（A3）：终审（7-audit-post）存活等价变异 1:1 核销器。 */
export function verifyEquivalenceRulings(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[] {
  void fields;
  if (suffix !== "7-audit-post") return [];

  const isMap = output instanceof Map;
  const gpObj = pyGet(ts, "gate_post");
  const gpHasEqDecls = gpObj instanceof Map && gpObj.has("equivalent_declarations");
  const isV2 = isMap && pyTruthy(pyGet(output, "review_schema_v2"));
  const hasRulingsKey = isMap && output.has("equivalence_rulings");

  // 1. 历史兼容门控
  if (!isV2 && !gpHasEqDecls && !hasRulingsKey) {
    if (output !== null && output !== undefined && !isMap) {
      return ["equivalence_rulings 必须是数组"];
    }
    return [];
  }

  if (!isMap) {
    if (output !== null && output !== undefined) {
      return ["equivalence_rulings 必须是数组"];
    }
  }

  const rawRulings = isMap ? output.get("equivalence_rulings") : undefined;
  if (rawRulings !== undefined && rawRulings !== null && !Array.isArray(rawRulings)) {
    return ["equivalence_rulings 必须是数组"];
  }
  const rulingsArr = Array.isArray(rawRulings) ? rawRulings : [];
  const hasNonEmptyRulings = rulingsArr.length > 0;

  // 3. 返工无显式非空 rulings 豁免
  if (pyEq(verdict, "返工") && !hasNonEmptyRulings) {
    return [];
  }

  // 4. contract_checks 模式
  if (gatePostModeOf(ts) === "contract_checks") {
    if (hasNonEmptyRulings) {
      return ["contract_checks 战后模式下无需核销变异等价性，equivalence_rulings 必须省略或写 []"];
    }
    return [];
  }

  // 5. 提取待核销等价变异声明列表
  const rawPostPath = readPostWorktreePath(ts);
  const validPostDir = isExistingDir(rawPostPath) ? rawPostPath : null;
  const eqMutants: EquivalentTargetSpec[] = [];

  if (gpHasEqDecls) {
    const rawDecls = (gpObj as PyDict).get("equivalent_declarations");
    if (Array.isArray(rawDecls)) {
      for (const d of rawDecls) {
        if (!(d instanceof Map)) continue;
        const name = rowStringField(d, "name").trim();
        if (!name) continue;
        eqMutants.push({
          name,
          file: rowStringField(d, "file").trim(),
          equivalentKind: rowStringField(d, "equivalent_kind").trim() || "UNCLASSIFIED",
          oldSnippet: rowStringField(d, "old_snippet"),
        });
      }
    }
  } else {
    const specRes = readMutationSpec(hub, ts);
    if (specRes.mutations === null) {
      if (hasNonEmptyRulings && validPostDir === null) {
        return ["终审找不到候选工作树（无法读取候选源码与 mutation-spec.json 核销 equivalence_rulings）"];
      }
    } else {
      for (const m of specRes.mutations) {
        const rawEquiv = typeof m["equivalent"] === "string" ? (m["equivalent"] as string).trim() : "";
        const rawName = typeof m["name"] === "string" ? (m["name"] as string).trim() : "";
        if (!rawEquiv || !rawName) continue;
        eqMutants.push({
          name: rawName,
          file: typeof m["file"] === "string" ? (m["file"] as string).trim() : "",
          equivalentKind: "UNCLASSIFIED",
          oldSnippet: typeof m["old"] === "string" ? (m["old"] as string) : "",
        });
      }
    }
  }

  // 6. 无待核销等价变异
  if (eqMutants.length === 0) {
    if (hasNonEmptyRulings) {
      return ["当前没有待核销的 equivalent 存活变异声明，equivalence_rulings 必须省略或写 []"];
    }
    return [];
  }

  // 7. 精确 1:1 核销与逐条校验
  const problems: string[] = [];
  if (!hasNonEmptyRulings) {
    problems.push("结论为通过时必须提交 equivalence_rulings 按 mutation_name 精确 1:1 核销全部存活等价变异");
    for (const eq of eqMutants) {
      problems.push(`equivalence_rulings 缺少 mutation_name=${eq.name}（必须按 mutation_name 精确 1:1 覆盖）`);
    }
    return problems;
  }

  const eqByName = new Map<string, EquivalentTargetSpec>();
  for (const eq of eqMutants) {
    if (!eqByName.has(eq.name)) eqByName.set(eq.name, eq);
  }
  const seenNames = new Set<string>();
  let hasOverturn = false;

  for (let idx = 0; idx < rulingsArr.length; idx++) {
    const i = idx + 1;
    const item = rulingsArr[idx];
    if (!(item instanceof Map)) {
      problems.push(`equivalence_rulings[${i}] 必须是对象`);
      continue;
    }

    const rawName = item.get("mutation_name");
    const mutName = typeof rawName === "string" ? rawName.trim() : "";
    const prefix = mutName ? `equivalence_rulings[${mutName}]` : `equivalence_rulings[${i}]`;

    if (!mutName) {
      problems.push(`${prefix}: mutation_name 必须是非空字符串且按 1:1 对应`);
    } else {
      if (seenNames.has(mutName)) {
        problems.push(`${prefix}: 存在重复的 mutation_name=${mutName}（必须精确 1:1 覆盖）`);
      }
      seenNames.add(mutName);
      if (!eqByName.has(mutName)) {
        problems.push(`${prefix}: 多出未声明的 mutation_name=${mutName}（必须精确 1:1 覆盖）`);
      }
    }

    const rawRuling = item.get("ruling");
    const rulingStr = typeof rawRuling === "string" ? rawRuling.trim() : "";
    if (rulingStr !== "UPHOLD_EQUIVALENT" && rulingStr !== "OVERTURN_NOT_EQUIVALENT") {
      problems.push(`${prefix}: ruling 非法（必须为 UPHOLD_EQUIVALENT 或 OVERTURN_NOT_EQUIVALENT）`);
    }
    if (rulingStr === "OVERTURN_NOT_EQUIVALENT") {
      hasOverturn = true;
    }

    const rawNote = item.get("counterexample_or_guard_note");
    if (typeof rawNote !== "string") {
      problems.push(`${prefix}: counterexample_or_guard_note 必须是 10..260 码点的字符串`);
    } else {
      const noteCp = codePointLen(rawNote);
      if (noteCp < 10) {
        problems.push(`${prefix}: counterexample_or_guard_note 码点长度不足（至少 10 码点）`);
      }
      if (noteCp > 260) {
        problems.push(`${prefix}: counterexample_or_guard_note 码点长度超限（至多 260 码点）`);
      }
      const leakErr = assertNoCodeLeak(`${prefix}.counterexample_or_guard_note`, rawNote, 260, 3);
      if (leakErr !== null) {
        problems.push(`${prefix}: counterexample_or_guard_note 违反禁代码泄漏约束：${leakErr}`);
      }
    }

    const rawProofFile = item.get("proof_file");
    const rawProofQuote = item.get("non_self_proof_quote");
    const proofFileStr = typeof rawProofFile === "string" ? rawProofFile.trim() : "";
    const hasQuoteStr = typeof rawProofQuote === "string" && rawProofQuote.trim().length > 0;
    const proofQuoteStr = typeof rawProofQuote === "string" ? rawProofQuote : "";
    if (!hasQuoteStr) {
      problems.push(`${prefix}: non_self_proof_quote 不能为空`);
    }

    let resolvedProofPath = "";
    if (!proofFileStr) {
      problems.push(`${prefix}: proof_file 不能为空（读不到目标文件）`);
    } else if (validPostDir === null) {
      problems.push(`${prefix}: 终审找不到候选工作树（无法读取 proof_file "${proofFileStr}"）`);
    } else {
      const proofRes = resolvePostFileWithSrcFallback(validPostDir, proofFileStr);
      resolvedProofPath = proofRes.resolvedPath;
      if (proofRes.error !== null || proofRes.text === null) {
        problems.push(`${prefix}: proof_file 读不到（${proofRes.error ?? proofFileStr}）`);
      } else if (hasQuoteStr) {
        if (!locateNormalizedSubstring(proofRes.text, proofQuoteStr, 6).matched) {
          problems.push(
            `${prefix}: non_self_proof_quote 未在 ${proofFileStr} 命中（归一化后至少 6 个非空白字符）`,
          );
        }
      }
    }

    const eqSpec = mutName ? eqByName.get(mutName) : undefined;
    if (
      rulingStr === "UPHOLD_EQUIVALENT"
      && eqSpec !== undefined
      && eqSpec.equivalentKind !== "NON_CONTRACTUAL_LOG_OR_METRIC"
      && hasQuoteStr
    ) {
      let resolvedMutPath = "";
      if (validPostDir !== null && eqSpec.file) {
        resolvedMutPath = resolvePostFileWithSrcFallback(validPostDir, eqSpec.file).resolvedPath;
      } else if (eqSpec.file) {
        const s = safeRelPosixPath(eqSpec.file);
        resolvedMutPath = "error" in s ? eqSpec.file : s.rel;
      }
      if (resolvedProofPath && resolvedProofPath === resolvedMutPath) {
        const foldedProof = foldWsA3(proofQuoteStr);
        const foldedOld = foldWsA3(eqSpec.oldSnippet);
        if (isSelfReferentialProofA3(foldedProof, foldedOld)) {
          problems.push(
            `equivalence_rulings[${mutName}] 选择 UPHOLD_EQUIVALENT 时，non_self_proof_quote 不能仅复读该变异自身的 old 原文，必须引用变异点之外使其等价分类成立的上游守卫、类型定义或平行兜底代码`,
          );
        }
      }
    }
  }

  for (const eq of eqMutants) {
    if (!seenNames.has(eq.name)) {
      problems.push(`equivalence_rulings 缺少 mutation_name=${eq.name}（必须按 mutation_name 精确 1:1 覆盖）`);
    }
  }

  if (hasOverturn && pyEq(verdict, "通过")) {
    problems.push(
      "equivalence_rulings 含 OVERTURN_NOT_EQUIVALENT 推翻等价声明时禁止判 通过，必须改判 返工 并退回 战后门禁 或 执行端",
    );
  }

  return problems;
}

/** PS-10：终审（7-audit-post）总取证入口。 */
export function verifyAuditPostForensics(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[] {
  return [
    ...verifyStructuredBlockers(hub, ts, suffix, verdict, fields, output),
    ...verifyEquivalenceRulings(hub, ts, suffix, verdict, fields, output),
    ...verifyJevAdvisoryRebuttals(hub, ts, "7-audit-post", verdict, output),
  ];
}

type AuditStage = "4-audit-pre" | "7-audit-post";
type JevStage = "3j-jev" | "6j-jev";

interface JevIdentity {
  readonly profile: string;
  readonly account: string;
  readonly providerModel: string;
}

function jevIdentity(binding: PyValue | undefined): JevIdentity | null {
  if (!(binding instanceof Map)) return null;
  const raw = ["profile", "account", "provider", "model"].map((key) => pyGet(binding, key));
  if (raw.some((value) => typeof value !== "string" || value.trim() === "")) return null;
  const fields = raw as string[];
  return { profile: fields[0]!.trim(), account: fields[1]!.trim(), providerModel: `${fields[2]!.trim()}/${fields[3]!.trim()}` };
}

/** J3：只有完整且各身份维度均不重叠的岗位绑定才能证明异构独立审核。 */
export function isHomologousAuditBinding(repo: string, auditStage: "4-audit-pre" | "7-audit-post"): boolean {
  const bindings = hubBindings(repo);
  if (!(bindings instanceof Map) || bindings.size === 0) return true;
  try {
    return homologousFromBindings(repo, auditStage, bindings);
  } catch {
    // 无法取得完整已解析身份时按同源保护，不因配置读取异常静默解锁。
    return true;
  }
}

function homologousFromBindings(repo: string, auditStage: AuditStage, bindings: ReadonlyMap<string, PyDict>): boolean {
  const audit = jevIdentity(bindings.get("audit"));
  if (audit === null) return true;
  const upstreamPosts = auditStage === "4-audit-pre" ? ["contract", "gate"] : ["gate", "exec"];
  const upstream = upstreamPosts.map((post) => jevIdentity(bindings.get(post)));
  if (upstream.some((identity) => identity === null)) return true;
  if (auditStage === "7-audit-post") {
    const roleProfile = executionRoleProfile(repo);
    if (typeof roleProfile === "string" && roleProfile.trim() !== "" && roleProfile.trim() === audit.profile) return true;
  }
  const overlaps = (other: JevIdentity): boolean => audit.profile === other.profile || audit.account === other.account || audit.providerModel === other.providerModel;
  if (upstream.some((identity) => overlaps(identity!))) return true;
  return false;
}

function jevStageOf(auditStage: AuditStage): JevStage {
  return auditStage === "4-audit-pre" ? "3j-jev" : "6j-jev";
}

function jevRecordForAudit(ts: PyDict, auditStage: AuditStage): PyDict | null {
  const jev = ts.get("jev");
  if (!(jev instanceof Map)) return null;
  const rec = jev.get(jevStageOf(auditStage));
  return rec instanceof Map ? rec : null;
}

/** J3：快照清单、动态交差与证据归档共用的唯一待核销编号来源。 */
export function activeJevRebuttalIdsForAudit(hub: Pick<Hub, "repo">, ts: PyDict, auditStage: "4-audit-pre" | "7-audit-post"): string[] {
  if (jevModeOf(ts) === "off" || tierOf(ts) === "L1") return [];
  const rec = jevRecordForAudit(ts, auditStage);
  if (rec === null || pyGet(rec, "status") !== "answered") return [];
  if (!isHomologousAuditBinding(hub.repo, auditStage) && pyGet(rec, "calibration_downgraded") !== true) return [];
  if (rec.has("required_rebuttal_ids")) {
    const raw = rec.get("required_rebuttal_ids");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  }
  const answers = rec.get("answers");
  if (!(answers instanceof Map)) return [];
  const ids: string[] = [];
  for (const id of [...answers.keys()].filter((key): key is string => typeof key === "string").sort(cmpCodePoints)) {
    const answer = answers.get(id);
    if (!(answer instanceof Map)) continue;
    const noul = pyGet(answer, "noul");
    const score = pyGet(answer, "score");
    const confidence = pyGet(answer, "confidence");
    if (pyGet(answer, "type") === "noul" && typeof noul === "number" && Number.isFinite(noul) && noul >= 0.64) ids.push(id);
    else if (pyGet(answer, "type") === "score" && typeof score === "number" && Number.isFinite(score) && score >= 1.8
      && typeof confidence === "number" && Number.isFinite(confidence) && confidence >= 0.50) ids.push(id);
  }
  return ids;
}

interface JevRebuttalResolution {
  readonly problems: string[];
  readonly resolved: Map<string, Record<string, PyValue>>;
}

const JEV_REBUTTAL_FIELDS = ["question_id", "evidence_source", "evidence_quote", "rebuttal_note"] as const;

function resolveJevEvidence(hub: Hub, ts: PyDict, auditStage: AuditStage, source: string, quote: string): {
  text: string | null; error: string | null; resolvedFile: string; lineBasis: "NORMATIVE_CONTRACT" | "WORKTREE_FILE";
} {
  void quote;
  const safe = safeRelPosixPath(source);
  if ("error" in safe) return { text: null, error: safe.error, resolvedFile: "", lineBasis: "WORKTREE_FILE" };
  if (safe.rel === "NORMATIVE_CONTRACT" || safe.rel === "CONTRACT_MD" || /^(?:src\/)?\.agent\/plans\/[^/]+\.md$/u.test(safe.rel)) {
    const loaded = loadContractForA2(hub, ts);
    if (loaded.error !== null) return { text: null, error: loaded.error, resolvedFile: "NORMATIVE_CONTRACT", lineBasis: "NORMATIVE_CONTRACT" };
    return { text: loaded.normativeBody, error: null, resolvedFile: "NORMATIVE_CONTRACT", lineBasis: "NORMATIVE_CONTRACT" };
  }
  const read = tryReadTargetFile(hub, ts, auditStage, safe.rel);
  return { text: read.text, error: read.error, resolvedFile: read.resolvedPath, lineBasis: "WORKTREE_FILE" };
}

function verifyJevRebuttals(hub: Hub, ts: PyDict, auditStage: AuditStage, verdict: PyValue, output: PyValue, legacyExempt: boolean): JevRebuttalResolution {
  const requiredIds = activeJevRebuttalIdsForAudit(hub, ts, auditStage);
  const resolved = new Map<string, Record<string, PyValue>>();
  if (legacyExempt) return { problems: [], resolved };
  const raw = output instanceof Map ? output.get("jev_advisory_rebuttals") : undefined;
  const rows = Array.isArray(raw) ? raw : [];
  const problems: string[] = [];
  const seen = new Set<string>();
  if (pyEq(verdict, "通过") && requiredIds.length > 0) {
    const missing = requiredIds.filter((id) => !seenIdInRows(raw, id));
    if (missing.length > 0) problems.push(`通过必须逐项提交 jev_advisory_rebuttals 覆盖全部待核销 question_id，缺少：${missing.join("、")}`);
  }
  if (raw !== null && raw !== undefined && !Array.isArray(raw)) problems.push("jev_advisory_rebuttals 必须是数组");
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const prefix = `jev_advisory_rebuttals[${index + 1}]`;
    if (!(row instanceof Map)) {
      problems.push(`${prefix} 必须是对象`);
      continue;
    }
    for (const key of JEV_REBUTTAL_FIELDS) {
      if (typeof row.get(key) !== "string") problems.push(`${prefix}.${key} 必须是字符串`);
    }
    if ([...row.keys()].some((key) => !JEV_REBUTTAL_FIELDS.includes(key as typeof JEV_REBUTTAL_FIELDS[number]))) {
      problems.push(`${prefix} 含未允许字段`);
    }
    const idRaw = row.get("question_id");
    const id = typeof idRaw === "string" ? idRaw.trim() : "";
    const idLen = codePointLen(id);
    if (typeof idRaw !== "string" || idLen < 2 || idLen > 120 || !/^[A-Za-z0-9_.-]+$/u.test(id)) problems.push(`${prefix}.question_id 必须是 2..120 码点且仅含字母数字下划线点连字符`);
    if (id) {
      if (seen.has(id)) problems.push(`jev_advisory_rebuttals 含重复 question_id：${id}`);
      seen.add(id);
    }
    const source = row.get("evidence_source");
    const sourceText = typeof source === "string" ? source : "";
    const quote = row.get("evidence_quote");
    const quoteText = typeof quote === "string" ? quote : "";
    const note = row.get("rebuttal_note");
    const noteText = typeof note === "string" ? note : "";
    if (typeof source !== "string" || codePointLen(sourceText) < 1 || codePointLen(sourceText) > 260) problems.push(`${prefix}.evidence_source 必须是 1..260 码点的字符串`);
    if (typeof quote !== "string" || codePointLen(quoteText) < 8 || codePointLen(quoteText) > 300) problems.push(`${prefix}.evidence_quote 必须是 8..300 码点的字符串`);
    if (typeof note !== "string" || codePointLen(noteText) < 10 || codePointLen(noteText) > 240) problems.push(`${prefix}.rebuttal_note 必须是 10..240 码点的字符串`);
    if (typeof note === "string" && /^[-+]/u.test(noteText.trim())) problems.push(`${prefix}.rebuttal_note 不得以 - 或 + 开头`);
    if (typeof note === "string") {
      const leak = assertNoCodeLeak(`${prefix}.rebuttal_note`, noteText, 240, 3);
      if (leak !== null) problems.push(`${prefix}.rebuttal_note 违反禁代码泄漏约束：${leak}`);
    }
    if (typeof source === "string" && typeof quote === "string" && codePointLen(quoteText) >= 8 && codePointLen(quoteText) <= 300) {
      const evidence = resolveJevEvidence(hub, ts, auditStage, sourceText, quoteText);
      if (evidence.error !== null || evidence.text === null) problems.push(`${prefix}.evidence_source 读不到（${evidence.error ?? sourceText}）`);
      else {
        const span = locateNormalizedSubstring(evidence.text, quoteText, 8);
        if (!span.matched) problems.push(`${prefix}.evidence_quote 未在 ${sourceText} 的${evidence.lineBasis === "NORMATIVE_CONTRACT" ? "规范合同正文" : "工作树文件"}命中（归一化后至少 8 个非空白字符）`);
        else resolved.set(String(index), {
          question_id: id, evidence_source: sourceText, evidence_quote: quoteText, rebuttal_note: noteText,
          resolved_file: evidence.resolvedFile, resolved_start_line: span.startLine, resolved_end_line: span.endLine, line_basis: evidence.lineBasis,
        });
      }
    }
  }
  return { problems, resolved };
}

function seenIdInRows(raw: PyValue | undefined, id: string): boolean {
  return Array.isArray(raw) && raw.some((row) => {
    if (!(row instanceof Map)) return false;
    const value = row.get("question_id");
    return typeof value === "string" && value.trim() === id;
  });
}

/** J3：拟判通过时强制逐项反证，显式提交的反证始终核验字段与仓库原文。 */
export function verifyJevAdvisoryRebuttals(hub: Hub, ts: PyDict, auditStage: "4-audit-pre" | "7-audit-post", verdict: PyValue, output: PyValue): string[] {
  const legacy = !pyTruthy(pyGet(output, "review_schema_v2")) && !(output instanceof Map && output.has("jev_advisory_rebuttals"));
  return verifyJevRebuttals(hub, ts, auditStage, verdict, output, legacy).problems;
}

/** J3：通过后归档可反查的原文反证；任何损坏输入都不写半成品。 */
export function archiveJevAdvisoryRebuttalsEvidence(hub: Hub, ts: PyDict, auditStage: "4-audit-pre" | "7-audit-post", verdict: PyValue, output: PyValue): Promise<string | null> {
  return Promise.resolve(archiveJevRebuttalsEvidenceSync(hub, ts, auditStage, verdict, output));
}

function archiveJevRebuttalsEvidenceSync(hub: Hub, ts: PyDict, auditStage: AuditStage, verdict: PyValue, output: PyValue): string | null {
  if (!pyEq(verdict, "通过") || !(output instanceof Map)) return null;
  const raw = output.get("jev_advisory_rebuttals");
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const checked = verifyJevRebuttals(hub, ts, auditStage, verdict, output, false);
  if (checked.problems.length > 0) return null;
  const taskKey = resolveArchiveTaskKey(ts);
  if (taskKey === null) return null;
  const stageTaskId = `${taskKey}-${auditStage}`;
  const evidenceDir = purePathStr(hub.taskDir(stageTaskId), "evidence");
  const stamp = utcCompact();
  let fileName = `jev-rebuttals-${stamp}.json`;
  let suffix = 1;
  while (existsSync(purePathStr(evidenceDir, fileName))) {
    fileName = `jev-rebuttals-${stamp}-${suffix}.json`;
    suffix += 1;
  }
  const contract = pyGet(ts, "contract");
  const oracle = pyGet(ts, "oracle");
  const rec = jevRecordForAudit(ts, auditStage);
  const contractSha = contract instanceof Map ? pyGet(contract, "sha256") : null;
  const oracleSha = oracle instanceof Map ? pyGet(oracle, "sha") : null;
  const doc = {
    schema_version: "themis.jev_advisory_rebuttals.v1", task_id: stageTaskId, stage: auditStage, verdict: "通过",
    contract_sha256: typeof contractSha === "string" ? contractSha : "", oracle_sha: typeof oracleSha === "string" ? oracleSha : "",
    jev_stage: jevStageOf(auditStage), homologous: isHomologousAuditBinding(hub.repo, auditStage),
    calibration_downgraded: pyGet(rec, "calibration_downgraded") === true,
    required_rebuttal_ids: activeJevRebuttalIdsForAudit(hub, ts, auditStage), created_at: utcNow(),
    rebuttals: raw.map((_, index) => checked.resolved.get(String(index))),
  };
  try {
    mkdirSync(evidenceDir, { recursive: true });
    const full = purePathStr(evidenceDir, fileName);
    writeTextAtomic(full, `${JSON.stringify(doc, null, 2)}${LF}`);
    return relative(hub.repo, full).replace(/\\/gu, "/");
  } catch {
    return null;
  }
}

/** PS-11：按数组顺序格式化结构化阻塞项（含精确解算行号），suffix 不改变输出文本。 */
export function formatVerifiedStructuredBlockers(hub: Hub, ts: PyDict, suffix: string, output: PyValue): string | null {
  void suffix;
  if (!(output instanceof Map)) return null;
  const raw = output.get("structured_blockers");
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const lines: string[] = [];
  for (const item of raw) {
    if (!(item instanceof Map)) continue;
    const blockerId = rowStringField(item, "blocker_id");
    const blockerKind = rowStringField(item, "blocker_kind");
    const clauseId = rowStringField(item, "clause_or_mutant_id");
    const returnTarget = rowStringField(item, "return_target");
    const targetFile = rowStringField(item, "target_file");
    const targetQuote = rowStringField(item, "target_quote");
    const counterInput = rowStringField(item, "counterexample_input");
    const corruptedSt = rowStringField(item, "corrupted_state");

    const tf = targetFile.trim();
    let targetText = tf;
    if (tf !== "MISSING_FILE" && tf !== HOLLOW_SENTINEL && tf.length > 0) {
      const span = resolveTargetSpan(hub, ts, "format-any", returnTarget.trim(), clauseId.trim(), targetFile, targetQuote);
      if (span.error === null && !span.sentinel && span.startLine > 0) {
        targetText = `${tf}:L${span.startLine}-L${span.endLine}`;
      }
    }

    lines.push(
      `- [${blockerId}][${blockerKind}][${clauseId} -> ${returnTarget}] target=${targetText} | 反例输入: ${counterInput} -> 异常状态: ${corruptedSt}`,
    );
  }
  return lines.length > 0 ? lines.join(LF) : null;
}
