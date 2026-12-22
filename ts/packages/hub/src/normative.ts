// 规范合同提取/哈希、空白归一化原文反查、防代码泄漏检查、锁定提交树安全读取（T105 P1a）。
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const LF = "\n";

/** \r\n 与单独 \r 规整为 \n。 */
function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/** 动态尾节的起始关键字（## 之后）。 */
const DYNAMIC_SECTION_STARTS = ["Rework", "Retry", "Tombstone", "Gate Compat", "站主决定"];

/** 判断 ## 标题是否是动态尾节。 */
function isDynamicSectionHeading(heading: string): boolean {
  const afterHashes = heading.replace(/^##\s+/, "");
  for (const start of DYNAMIC_SECTION_STARTS) {
    if (afterHashes.startsWith(start)) {
      const rest = afterHashes.slice(start.length);
      if (rest.length === 0 || /^[\s(（:：]/.test(rest)) return true;
    }
  }
  return false;
}

/** Identity 节内要剔除的动态元数据行（plan_version, base_sha, executor）。 */
const IDENTITY_DYNAMIC_KEYS = ["plan_version", "base_sha", "executor"];

/** 判断 Identity 节内一行是否是动态元数据行。 */
function isIdentityDynamicLine(line: string): boolean {
  const stripped = line.replace(/^[\s\-*]+/, "");
  for (const key of IDENTITY_DYNAMIC_KEYS) {
    if (stripped.startsWith(key)) {
      const rest = stripped.slice(key.length);
      if (/^\s*[:：]/.test(rest)) return true;
    }
  }
  return false;
}

/**
 * 提取规范合同正文：剔除动态尾节与 Identity 中三行动态元数据，保留其余。
 * 不变式：无论合同历经 bumpContractVersion、setContractBase、追加 Rework/Retry 等，
 * 只要规范条款未改，提取结果逐字节相同。
 */
export function extractNormativeContract(contractMd: string): string {
  const normalized = normalizeLineEndings(contractMd);
  const lines = normalized.split("\n");
  const result: string[] = [];
  let inIdentitySection = false;
  let skipSection = false;

  for (const line of lines) {
    if (/^## /.test(line)) {
      const heading = line;
      if (isDynamicSectionHeading(heading)) {
        skipSection = true;
        continue;
      }
      skipSection = false;
      inIdentitySection = /^## Identity\b/.test(heading);
      result.push(line);
      continue;
    }
    if (skipSection) continue;
    if (inIdentitySection && isIdentityDynamicLine(line)) continue;
    result.push(line);
  }

  return result.join("\n").trim();
}

/** 返回 extractNormativeContract 结果的 SHA-256 小写 64 位十六进制摘要。 */
export function normativeContractSha256(contractMd: string): string {
  const body = extractNormativeContract(contractMd);
  return createHash("sha256").update(body, "utf8").digest("hex");
}

/**
 * 空白折叠后在 haystack 中查找 needle 的首次出现，返回原始 1-based [startLine, endLine]。
 * 少于 minNormalizedChars 归一化码点时返回 matched:false。
 */
export function locateNormalizedSubstring(
  haystack: string,
  needle: string,
  minNormalizedChars: number = 8,
): { matched: boolean; startLine: number | null; endLine: number | null } {
  const fail = { matched: false as const, startLine: null, endLine: null };

  // 空白折叠 needle（按 Unicode 码点）
  const foldedNeedle = foldWhitespace(needle);
  const needleCodePoints = [...foldedNeedle];
  if (needleCodePoints.length < minNormalizedChars) return fail;

  // 构建 haystack 的归一化映射
  const { folded, offsetMap, lineNumbers } = buildNormalizedMapping(haystack);
  const foldedHaystack = folded;

  const idx = foldedHaystack.indexOf(foldedNeedle);
  if (idx < 0) return fail;

  // 找到匹配后，用折叠位置索引直接查行号（lineNumbers 按折叠位置建索引）
  const startLine = lineNumbers[idx] ?? 1;
  const endLine = lineNumbers[idx + foldedNeedle.length - 1] ?? 1;

  return { matched: true, startLine, endLine };
}

/** 根据原始偏移计算 1-based 行号（已废弃，保留兼容）。 */
function _lineAtOffset(lineNumbers: number[], offset: number): number {
  return lineNumbers[offset] ?? 1;
}

/** 空白折叠：连续空白折叠为单个半角空格，去首尾空白。 */
function foldWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** 构建归一化字符到原始偏移的映射。 */
function buildNormalizedMapping(haystack: string): {
  folded: string;
  offsetMap: number[];
  lineNumbers: number[];
} {
  const folded: string[] = [];
  const offsetMap: number[] = [];
  const lineNumbers: number[] = [];
  let currentLine = 1;
  let inWhitespace = false;
  let lastWasSpace = false;

  for (let i = 0; i < haystack.length; i++) {
    const ch: string = haystack.charAt(i);
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && i + 1 < haystack.length && haystack.charAt(i + 1) === "\n") {
        i++; // skip \n in \r\n
      }
      currentLine++;
      if (!lastWasSpace) {
        folded.push(" ");
        offsetMap.push(i);
        lineNumbers.push(currentLine - 1);
        lastWasSpace = true;
      }
      inWhitespace = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (!lastWasSpace) {
        folded.push(" ");
        offsetMap.push(i);
        lineNumbers.push(currentLine);
        lastWasSpace = true;
      }
      inWhitespace = true;
      continue;
    }
    lastWasSpace = false;
    inWhitespace = false;
    folded.push(ch);
    offsetMap.push(i);
    lineNumbers.push(currentLine);
  }

  return { folded: folded.join(""), offsetMap, lineNumbers };
}

/**
 * 防代码泄漏检查：合法返回 null，违规返回中文错误原因。
 * 按 Unicode 码点计数、非空行数、代码围栏、unified diff 行检查。
 */
export function assertNoCodeLeak(
  fieldLabel: string,
  text: string,
  maxCodePoints: number = 240,
  maxLines: number = 3,
): string | null {
  const codePoints = [...text];
  if (codePoints.length > maxCodePoints) {
    return `${fieldLabel} 超过 ${maxCodePoints} 码点（实际 ${codePoints.length}）`;
  }

  const nonEmptyLines = text.split("\n").filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length > maxLines) {
    return `${fieldLabel} 超过 ${maxLines} 个非空行（实际 ${nonEmptyLines.length}）`;
  }

  // 代码围栏检查
  if (text.includes("```") || text.includes("~~~")) {
    return `${fieldLabel} 含有代码围栏（三个反引号或三个波浪号）`;
  }

  // unified diff 补丁行检查
  const lines = text.split("\n");
  for (const line of lines) {
    if (/^\+\s/.test(line) || /^-\s/.test(line) || /^@@\s/.test(line)) {
      return `${fieldLabel} 含有 unified diff 补丁行（行首 + / - / @@）`;
    }
  }

  return null;
}

/**
 * 从锁定提交树安全读取文本文件。路径安全校验后通过参数数组调用 git。
 * 失败返回 null。
 */
export function readGitBlobText(repoRoot: string, commitSha: string, relPosixPath: string): string | null {
  // 路径安全校验
  if (!relPosixPath) return null;
  if (relPosixPath.startsWith("/")) return null;
  if (/^[a-zA-Z]:/.test(relPosixPath)) return null;
  if (relPosixPath.includes("\\")) return null;
  if (relPosixPath.includes("..")) return null;
  if (relPosixPath.includes("\0")) return null;

  try {
    // 存在校验
    const checkResult = spawnSync("git", ["cat-file", "-e", `${commitSha}:${relPosixPath}`], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 10000,
    });
    if (checkResult.status !== 0) return null;

    // 读取内容
    const showResult = spawnSync("git", ["show", `${commitSha}:${relPosixPath}`], {
      cwd: repoRoot,
      encoding: "buffer",
      timeout: 10000,
      maxBuffer: 10 * 1024 * 1024,
    });
    if (showResult.status !== 0) return null;
    return showResult.stdout.toString("utf8");
  } catch {
    return null;
  }
}
