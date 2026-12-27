// 一审（4-audit-pre）反同源盲区取证防线（T115 / A1）：
// 整文件保持行号去注释、全命中空白归一化定位、可执行断言判定、1:1 DoD 最小作弊穿透表核验与通过后取证归档。
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { utcCompact, utcNow } from "@themis/base/clock";
import { readText, writeTextAtomic } from "@themis/base/fsutil";
import { pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { firstLinkComponent, purePathStr } from "@themis/base/pypath";
import { pyStrip } from "@themis/base/pyre";
import { pyEq } from "@themis/base/pyvalue";
import { contractPaths } from "./contract.ts";
import { splitReturnNames } from "./letters.ts";
import type { Hub } from "./mailbox.ts";
import { assertNoCodeLeak, extractNormativeContract, locateNormalizedSubstring, readGitBlobText } from "./normative.ts";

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
  // 1. 热修补增量一审豁免
  const oracleObj = pyGet(ts, "oracle");
  if (oracleObj instanceof Map && pyTruthy(pyGet(oracleObj, "hotfix_diff"))) {
    return [];
  }

  // 2. 历史 Engine.verifyDelivery 直调兼容：携带 report 但无 review_schema_v2 且未显式携带矩阵/扇出键
  const isMap = output instanceof Map;
  const isV2 = isMap && pyTruthy(pyGet(output, "review_schema_v2"));
  const hasMatrixKey = isMap && output.has("stub_penetration_matrix");
  const hasFanoutKey = isMap && output.has("fanout_review_checks");
  if (isMap && output.has("report") && !isV2 && !hasMatrixKey && !hasFanoutKey) {
    return [];
  }

  const rawMatrix = isMap ? output.get("stub_penetration_matrix") : undefined;
  if (rawMatrix === null || (rawMatrix !== undefined && !Array.isArray(rawMatrix))) {
    return ["stub_penetration_matrix 必须是数组"];
  }
  const matrix = Array.isArray(rawMatrix) ? rawMatrix : [];

  // 3. 退规划端/合同端（不含门禁端）且矩阵缺省或为空时豁免矩阵
  const isRework = pyEq(verdict, "返工");
  const returnNames = splitReturnNames(pyStrValue(pyGet(fields, "退回", "")));
  const exemptMatrixOnRework = isRework && !returnNames.includes("门禁端") && matrix.length === 0;

  const problems: string[] = [];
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
