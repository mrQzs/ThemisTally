// T110 G2：合同公开契约面（public_surface）签名冻结校验、Markdown 章节渲染/幂等注入、
// 哨兵补丁防脑补公开导出扫描、签名缺口（BLOCKED_SIGNATURE_GAP）原文反查与战前门禁契约面校验。
import { existsSync } from "node:fs";
import { readText } from "@themis/base/fsutil";
import { pyGet, pyStrValue } from "@themis/base/pyfmt";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { pyRstrip, pyStrip } from "@themis/base/pyre";
import { compilePatterns, matches, reEscape } from "@themis/dispatcher/patterns";
import { contractPaths } from "./contract.ts";
import type { Hub } from "./mailbox.ts";
import { assertNoCodeLeak, extractNormativeContract, locateNormalizedSubstring, readGitBlobText } from "./normative.ts";

const LF = String.fromCharCode(10);
const BT = String.fromCharCode(96);
const BS = String.fromCharCode(92);

const SURFACE_POLICIES = new Set([
  "FROZEN_PUBLIC_SURFACE",
  "EXISTING_ENTRYPOINTS_ONLY",
  "CLI_OR_HTTP_SURFACE",
]);

const SURFACE_KINDS = new Set([
  "EXPORT_SYMBOL",
  "TYPE_SHAPE",
  "CLI_COMMAND",
  "CONFIG_KEY",
  "HTTP_OR_IPC",
  "DOM_SELECTOR",
]);

const SURFACE_ITEM_KEYS = ["surface_id", "kind", "entry_path", "exact_signature"] as const;
const SURFACE_ITEM_KEY_SET = new Set<string>(SURFACE_ITEM_KEYS);

const MISSING_ASPECTS = new Set([
  "EXPORT_NAME",
  "PARAM_OR_OPTION_SHAPE",
  "RETURN_PAYLOAD_SHAPE",
  "ERROR_CLASS_OR_CODE",
  "ENTRY_MODULE_PATH",
]);

const GAP_ITEM_KEYS = ["dod_id", "normative_quote", "missing_aspect", "target_path_hint", "gap_detail"] as const;
const GAP_ITEM_KEY_SET = new Set<string>(GAP_ITEM_KEYS);

const SURFACE_ID_RE = /^PS-[1-9][0-9]*$/u;
const ENTRY_PATH_RE = /^[A-Za-z0-9_./-]+$/u;
const IMPL_KEYWORD_RE = /\b(?:return|throw|if|for|while|switch|try|catch)\b/u;
const IMPL_BLOCK_SEMI_RE = /\{[^{}]*;[^{}]*\}/u;
const IMPL_ASSIGN_RE = /(?:^|[^=!<>])=(?![=>])/u;

const TS_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts)$/iu;
const PY_EXT_RE = /\.py$/iu;
const TEST_FILE_RE = /\.(?:test|spec)\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|py)$/iu;
const TS_EXPORT_DECL_RE = /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:const\s+enum|function\s*\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/u;
const TS_EXPORT_NS_RE = /^\s*export\s+(?:type\s+)?\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/u;
const TS_EXPORT_LIST_START_RE = /^\s*export(?:\s+type)?\s*\{(.*)$/u;
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/u;
const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;
const PY_TOP_DECL_RE = /^(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)/u;
const HUNK_HEADER_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;
const DRIVE_PREFIX_RE = /^[A-Za-z]:/u;
const DOD_ITEM_RE = /^\s*[-*]\s+([A-Za-z][A-Za-z0-9_-]*)\s*[:：]/u;
const PUBLIC_SURFACE_ITEM_RE = /^- (PS-[1-9][0-9]*) \[/u;

function codePointLen(text: string): number {
  return [...text].length;
}

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function normalizeEol(text: string): string {
  return text.replace(/\r\n/gu, LF).replace(/\r/gu, LF);
}

function isSafeRepoRelativePosixPath(value: string): boolean {
  if (!value || pyStrip(value) !== value || value.startsWith("/") || value.endsWith("/") || DRIVE_PREFIX_RE.test(value)) {
    return false;
  }
  if (value.includes(BS) || hasControlChars(value)) return false;
  const segments = value.split("/");
  if (segments.includes("..") || segments.some((seg) => seg.length === 0)) return false;
  return true;
}

interface MarkdownFenceState {
  readonly char: string;
  readonly len: number;
}

function nextMarkdownFenceState(line: string, current: MarkdownFenceState | null): MarkdownFenceState | null {
  if (current === null) {
    const open = FENCE_OPEN_RE.exec(line);
    if (!open?.[1]) return null;
    const marker = open[1];
    const info = open[2] ?? "";
    if (marker[0] === BT && info.includes(BT)) return null;
    return { char: marker[0]!, len: marker.length };
  }
  const closeMatch = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/u.exec(line);
  if (closeMatch?.[1] && closeMatch[1][0] === current.char && closeMatch[1].length >= current.len) {
    return null;
  }
  return current;
}

function isTestPath(posixPath: string): boolean {
  const segments = posixPath.split("/");
  if (segments.some((seg) => seg === "tests" || seg === "test" || seg === "__tests__")) return true;
  return TEST_FILE_RE.test(posixPath);
}

function unquoteGitPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (typeof parsed === "string") return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function normalizePatchPath(raw: string): string | null {
  let path = unquoteGitPath(raw).split(BS).join("/");
  if (path === "/dev/null" || path.length === 0) return null;
  if (path.startsWith("b/") || path.startsWith("a/")) path = path.slice(2);
  while (path.startsWith("./")) path = path.slice(2);
  return path.length > 0 ? path : null;
}

function parseDiffGitNewPath(line: string): string | null {
  const rest = line.slice("diff --git ".length).trim();
  if (!rest) return null;
  if (rest.startsWith('"')) {
    const match = /^"((?:[^"\\]|\\.)*)"\s+"((?:[^"\\]|\\.)*)"$/u.exec(rest);
    if (match?.[2]) return normalizePatchPath(`"${match[2]}"`);
  }
  const idx = rest.lastIndexOf(" b/");
  if (idx >= 0) return normalizePatchPath(rest.slice(idx + 1));
  const parts = rest.split(/\s+/u);
  return parts.length >= 2 ? normalizePatchPath(parts[parts.length - 1] ?? "") : null;
}

interface PatchHunkLine {
  readonly added: boolean;
  readonly code: string;
}

function parsePatchHunksByFile(patchText: string): Map<string, PatchHunkLine[][]> {
  const result = new Map<string, PatchHunkLine[][]>();
  const lines = normalizeEol(patchText).split(LF);
  let currentFile: string | null = null;
  let skipFile = false;
  let inHunk = false;
  let oldRemaining = 0;
  let newRemaining = 0;
  let currentHunk: PatchHunkLine[] | null = null;

  const startHunk = (): PatchHunkLine[] | null => {
    if (currentFile === null || skipFile) {
      return null;
    }
    let hunks = result.get(currentFile);
    if (!hunks) {
      hunks = [];
      result.set(currentFile, hunks);
    }
    const nextHunk: PatchHunkLine[] = [];
    hunks.push(nextHunk);
    return nextHunk;
  };

  for (const line of lines) {
    if (inHunk && (oldRemaining > 0 || newRemaining > 0)) {
      if (line.startsWith(BS)) {
        continue;
      }
      if (line.startsWith("+") && !line.startsWith("+++ ")) {
        newRemaining = Math.max(0, newRemaining - 1);
        if (currentHunk !== null) {
          currentHunk.push({ added: true, code: line.slice(1) });
        }
        if (oldRemaining === 0 && newRemaining === 0) {
          inHunk = false;
          currentHunk = null;
        }
        continue;
      }
      if (line.startsWith("-") && !line.startsWith("--- ")) {
        oldRemaining = Math.max(0, oldRemaining - 1);
        if (oldRemaining === 0 && newRemaining === 0) {
          inHunk = false;
          currentHunk = null;
        }
        continue;
      }
      if (line.startsWith(" ") || line === "") {
        oldRemaining = Math.max(0, oldRemaining - 1);
        newRemaining = Math.max(0, newRemaining - 1);
        if (currentHunk !== null) {
          currentHunk.push({ added: false, code: line.startsWith(" ") ? line.slice(1) : "" });
        }
        if (oldRemaining === 0 && newRemaining === 0) {
          inHunk = false;
          currentHunk = null;
        }
        continue;
      }
      inHunk = false;
      currentHunk = null;
    }

    if (line.startsWith("diff --git ")) {
      inHunk = false;
      currentHunk = null;
      oldRemaining = 0;
      newRemaining = 0;
      skipFile = false;
      currentFile = parseDiffGitNewPath(line);
      continue;
    }
    if (line.startsWith("+++ ")) {
      inHunk = false;
      currentHunk = null;
      const rawTarget = line.slice(4).split(String.fromCharCode(9))[0] ?? "";
      const parsed = normalizePatchPath(rawTarget);
      if (parsed === null) {
        skipFile = true;
        currentFile = null;
      } else {
        skipFile = false;
        currentFile = parsed;
      }
      continue;
    }
    const hunk = HUNK_HEADER_RE.exec(line);
    if (hunk) {
      oldRemaining = hunk[2] === undefined ? 1 : Number(hunk[2]);
      newRemaining = hunk[4] === undefined ? 1 : Number(hunk[4]);
      inHunk = oldRemaining > 0 || newRemaining > 0;
      currentHunk = inHunk ? startHunk() : null;
    }
  }

  return result;
}

function stripInlineJsComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//gu, " ").replace(/\/\/.*$/u, "");
}

function parseExportListSpecifiers(specText: string): string[] {
  const out: string[] = [];
  const cleaned = stripInlineJsComments(specText);
  for (const rawPart of cleaned.split(",")) {
    let part = rawPart.trim();
    if (!part || part.startsWith("*")) continue;
    if (part.startsWith("type ")) part = part.slice(5).trim();
    const asParts = part.split(/\s+as\s+/u);
    const publicName = (asParts[asParts.length - 1] ?? "").trim();
    if (publicName && !publicName.startsWith("*") && IDENT_RE.test(publicName)) {
      out.push(publicName);
    }
  }
  return out;
}

function extractTsExportsFromHunk(lines: readonly PatchHunkLine[]): string[] {
  const out: string[] = [];
  let inExportList = false;

  for (const entry of lines) {
    const code = entry.code;
    if (inExportList) {
      const closeIdx = code.indexOf("}");
      const chunk = closeIdx >= 0 ? code.slice(0, closeIdx) : code;
      if (entry.added) {
        out.push(...parseExportListSpecifiers(chunk));
      }
      if (closeIdx >= 0) inExportList = false;
      continue;
    }

    const listStart = TS_EXPORT_LIST_START_RE.exec(code);
    if (listStart) {
      const afterBrace = listStart[1] ?? "";
      const closeIdx = afterBrace.indexOf("}");
      const chunk = closeIdx >= 0 ? afterBrace.slice(0, closeIdx) : afterBrace;
      if (entry.added) {
        out.push(...parseExportListSpecifiers(chunk));
      }
      if (closeIdx < 0) inExportList = true;
      continue;
    }

    if (!entry.added) continue;

    const decl = TS_EXPORT_DECL_RE.exec(code);
    if (decl?.[1]) {
      out.push(decl[1]);
      continue;
    }
    const ns = TS_EXPORT_NS_RE.exec(code);
    if (ns?.[1]) {
      out.push(ns[1]);
    }
  }

  return out;
}

function extractPyExportNamesFromCodeLine(codeLine: string): string[] {
  const match = PY_TOP_DECL_RE.exec(codeLine);
  if (!match?.[1]) return [];
  const name = match[1];
  return name.startsWith("_") ? [] : [name];
}

function extractBaselineExports(content: string, isTs: boolean): Set<string> {
  const names = new Set<string>();
  const lines = normalizeEol(content).split(LF);
  if (isTs) {
    const hunkLines: PatchHunkLine[] = lines.map((code) => ({ added: true, code }));
    for (const sym of extractTsExportsFromHunk(hunkLines)) names.add(sym);
  } else {
    for (const line of lines) {
      for (const sym of extractPyExportNamesFromCodeLine(line)) names.add(sym);
    }
  }
  return names;
}

function containsWholeWord(haystack: string, symbolName: string): boolean {
  if (!haystack || !symbolName) return false;
  const re = new RegExp(`(?<![A-Za-z0-9_$])${reEscape(symbolName)}(?![A-Za-z0-9_$])`, "u");
  return re.test(haystack);
}

function extractMarkdownSections(mdText: string, headings: readonly string[]): string {
  const headingSet = new Set(headings);
  const lines = normalizeEol(mdText).split(LF);
  const collected: string[] = [];
  let capturing = false;
  let fence: MarkdownFenceState | null = null;
  for (const line of lines) {
    if (fence === null && (line.startsWith("## ") || line.startsWith(`##${String.fromCharCode(9)}`))) {
      const normalizedHeading = line.replace(/[ \t]+$/u, "");
      capturing = headingSet.has(normalizedHeading);
      continue;
    }
    fence = nextMarkdownFenceState(line, fence);
    if (capturing) collected.push(line);
  }
  return collected.join(LF);
}

function hasAnyMarkdownSection(mdText: string, headings: readonly string[]): boolean {
  const headingSet = new Set(headings);
  const lines = normalizeEol(mdText).split(LF);
  let fence: MarkdownFenceState | null = null;
  for (const line of lines) {
    if (fence === null && (line.startsWith("## ") || line.startsWith(`##${String.fromCharCode(9)}`))) {
      const normalizedHeading = line.replace(/[ \t]+$/u, "");
      if (headingSet.has(normalizedHeading)) return true;
    }
    fence = nextMarkdownFenceState(line, fence);
  }
  return false;
}

function readContractMdSafe(hub: Hub, ts: PyDict): string {
  try {
    const [mdPath] = contractPaths(hub, ts);
    if (!existsSync(mdPath)) return "";
    return readText(mdPath);
  } catch {
    return "";
  }
}

function extractScopeAllowedPatterns(contractJson: PyDict): string[] {
  if (!(contractJson instanceof Map)) return [];
  const scope = contractJson.get("scope");
  if (!(scope instanceof Map)) return [];
  const patterns: string[] = [];
  for (const field of ["allowed_modified_files", "allowed_new_files"] as const) {
    const raw = scope.get(field);
    if (!Array.isArray(raw)) continue;
    for (const entry of raw) {
      if (typeof entry === "string" && entry.trim().length > 0) patterns.push(entry.trim());
    }
  }
  return patterns;
}

function parseDodIdsFromMarkdown(contractMd: string): Set<string> {
  const normative = extractNormativeContract(contractMd);
  const section = extractMarkdownSections(normative, ["## Definition of done"]);
  const ids = new Set<string>();
  for (const line of section.split(LF)) {
    const m = DOD_ITEM_RE.exec(line);
    if (m?.[1]) ids.add(m[1]);
  }
  return ids;
}

/** PS-1: 校验合同端提交的 surface_policy 与 public_surface 声明。 */
export function validateContractPublicSurface(
  hub: Hub,
  ts: PyDict,
  _contractMd: string,
  contractJson: PyDict,
  output: PyValue,
): [PyDict | null, string[]] {
  const hasPolicy = output instanceof Map && output.has("surface_policy");
  const hasSurface = output instanceof Map && output.has("public_surface");
  if (!hasPolicy && !hasSurface) return [null, []];
  if (hasPolicy !== hasSurface) {
    return [null, ["surface_policy 与 public_surface 必须同时提供（只给其中一个按不完整声明拒收）"]];
  }

  const problems: string[] = [];
  const rawPolicy = (output as PyDict).get("surface_policy");
  const rawSurface = (output as PyDict).get("public_surface");

  const validPolicy = typeof rawPolicy === "string" && SURFACE_POLICIES.has(rawPolicy);
  if (!validPolicy) {
    problems.push("surface_policy 只能是 FROZEN_PUBLIC_SURFACE、EXISTING_ENTRYPOINTS_ONLY、CLI_OR_HTTP_SURFACE 之一");
  }
  if (!Array.isArray(rawSurface)) {
    problems.push("public_surface 必须是数组");
    return [null, problems];
  }
  if (rawPolicy === "FROZEN_PUBLIC_SURFACE" && rawSurface.length === 0) {
    problems.push("surface_policy 为 FROZEN_PUBLIC_SURFACE 时 public_surface 至少要有 1 条");
  }

  const baseHeadRaw = ts instanceof Map ? pyGet(ts, "base_head") : null;
  const baseHead = typeof baseHeadRaw === "string" ? baseHeadRaw : "";
  const scopePatterns = extractScopeAllowedPatterns(contractJson);
  const compiledScope = scopePatterns.length > 0 ? compilePatterns(scopePatterns) : null;

  const seenIds = new Set<string>();
  const normalizedItems: PyDict[] = [];

  for (let i = 0; i < rawSurface.length; i += 1) {
    const rawItem = rawSurface[i];
    if (!(rawItem instanceof Map)) {
      problems.push(`public_surface[${i}] 必须是对象`);
      continue;
    }

    const keys = new Set<string>([...rawItem.keys()].map(String));
    for (const req of SURFACE_ITEM_KEYS) {
      if (!keys.has(req)) problems.push(`public_surface[${i}] 缺少字段 ${req}`);
    }
    for (const key of keys) {
      if (!SURFACE_ITEM_KEY_SET.has(key)) problems.push(`public_surface[${i}] 含多余字段 ${key}`);
    }

    const values: Record<(typeof SURFACE_ITEM_KEYS)[number], string> = {
      surface_id: "",
      kind: "",
      entry_path: "",
      exact_signature: "",
    };

    for (const field of SURFACE_ITEM_KEYS) {
      if (!rawItem.has(field)) continue;
      const val = rawItem.get(field);
      if (typeof val !== "string") {
        problems.push(`public_surface[${i}].${field} 必须是字符串`);
        continue;
      }
      if (pyStrip(val) !== val) {
        problems.push(`public_surface[${i}].${field} 不许有首尾空白`);
      }
      values[field] = val;

      if (field === "surface_id") {
        if (!SURFACE_ID_RE.test(val)) {
          problems.push(`public_surface[${i}].surface_id 必须匹配 ^PS-[1-9][0-9]*$：${val}`);
        } else if (seenIds.has(val)) {
          problems.push(`public_surface 的 surface_id 重复：${val}`);
        } else {
          seenIds.add(val);
        }
      } else if (field === "kind") {
        if (!SURFACE_KINDS.has(val)) {
          problems.push(`public_surface[${i}].kind 不合法：${val}`);
        }
      } else if (field === "entry_path") {
        const len = codePointLen(val);
        const pathSyntaxOk = len >= 1 && len <= 240 && ENTRY_PATH_RE.test(val) && isSafeRepoRelativePosixPath(val);
        if (!pathSyntaxOk) {
          problems.push(`public_surface[${i}].entry_path 必须是合法仓库相对 POSIX 路径（1..240）：${val}`);
        } else {
          const inBase = baseHead.length > 0 && readGitBlobText(hub.repo, baseHead, val) !== null;
          const inScope = compiledScope !== null && matches(compiledScope, val);
          if (!inBase && !inScope) {
            problems.push(
              `public_surface[${i}] 的 entry_path 必须存在于基线提交 ${baseHead} 或匹配合同 Scope（allowed_new_files ∪ allowed_modified_files）：${val}`,
            );
          }
        }
      } else if (field === "exact_signature") {
        const len = codePointLen(val);
        if (len < 3 || len > 400) {
          problems.push(`public_surface[${i}].exact_signature 长度必须在 3..400 码点之间（实际 ${len}）`);
        }
        const leakErr = assertNoCodeLeak(`public_surface[${i}].exact_signature`, val, 400, 3);
        if (leakErr !== null) {
          problems.push(leakErr);
        }
        if (IMPL_KEYWORD_RE.test(val) || IMPL_BLOCK_SEMI_RE.test(val) || IMPL_ASSIGN_RE.test(val)) {
          problems.push(`public_surface[${i}].exact_signature 不得含实现代码（语句分号、赋值或 return 等）`);
        }
      }
    }

    normalizedItems.push(new Map<string, PyValue>([
      ["surface_id", values.surface_id],
      ["kind", values.kind],
      ["entry_path", values.entry_path],
      ["exact_signature", values.exact_signature],
    ]));
  }

  if (problems.length > 0) return [null, problems];
  const normalized: PyDict = new Map<string, PyValue>([
    ["policy", rawPolicy as string],
    ["items", normalizedItems],
  ]);
  return [normalized, []];
}

/** PS-2: 将 surface_policy 与 public_surface 渲染为规范 ## Public surface Markdown 节。 */
export function renderPublicSurfaceSection(policy: string, items: readonly PyDict[]): string {
  const lines = ["## Public surface", "", `- surface_policy: ${policy}`];
  for (const item of items) {
    const surfaceId = pyStrValue(pyGet(item, "surface_id", ""));
    const kind = pyStrValue(pyGet(item, "kind", ""));
    const entryPath = pyStrValue(pyGet(item, "entry_path", ""));
    const exactSig = pyStrValue(pyGet(item, "exact_signature", ""));
    lines.push(`- ${surfaceId} [${kind}] ${BT}${entryPath}${BT}：${BT}${exactSig}${BT}`);
  }
  return `${lines.join(LF)}${LF}`;
}

/** PS-3: 幂等移除旧 ## Public surface 节并在正文末尾追加规范节（忽略围栏代码块内的示例标题）。 */
export function upsertPublicSurfaceSection(md: string, section: string): string {
  const lines = normalizeEol(md).split(LF);
  const kept: string[] = [];
  let skipping = false;
  let fence: MarkdownFenceState | null = null;
  for (const line of lines) {
    if (fence === null && (line.startsWith("## ") || line.startsWith(`##${String.fromCharCode(9)}`))) {
      const trimmedHeading = line.replace(/[ \t]+$/u, "");
      if (trimmedHeading === "## Public surface") {
        skipping = true;
        continue;
      }
      skipping = false;
    }
    fence = nextMarkdownFenceState(line, fence);
    if (!skipping) kept.push(line);
  }
  const body = pyRstrip(kept.join(LF));
  const cleanSection = pyRstrip(normalizeEol(section));
  if (!body) return `${cleanSection}${LF}`;
  return `${body}${LF}${LF}${cleanSection}${LF}`;
}

/** PS-4: 扫描 positive.patch 非测试文件新增行中未在基线或合同冻结的公开导出符号。 */
export function checkStubPatchInventedExports(hub: Hub, ts: PyDict, patchText: string): string[] {
  const contract = ts instanceof Map ? ts.get("contract") : null;
  const publicSurface = contract instanceof Map ? contract.get("public_surface") : null;
  if (!(publicSurface instanceof Map)) return [];
  const policy = publicSurface.get("policy");
  if (policy !== "FROZEN_PUBLIC_SURFACE" && policy !== "EXISTING_ENTRYPOINTS_ONLY") return [];

  const itemsRaw = publicSurface.get("items");
  const surfaceItems: PyDict[] = Array.isArray(itemsRaw)
    ? itemsRaw.filter((item): item is PyDict => item instanceof Map)
    : [];

  const baseHeadRaw = ts instanceof Map ? pyGet(ts, "base_head") : null;
  const baseHead = typeof baseHeadRaw === "string" ? baseHeadRaw : "";

  const contractMd = readContractMdSafe(hub, ts);
  let contractAllowedBody = "";
  if (contractMd) {
    const hasPrimary = hasAnyMarkdownSection(contractMd, ["## Behavior contract", "## Public surface"]);
    contractAllowedBody = hasPrimary
      ? extractMarkdownSections(contractMd, ["## Behavior contract", "## Public surface"])
      : extractMarkdownSections(contractMd, ["## Definition of done"]);
  }

  const baselineCache = new Map<string, Set<string>>();
  const getBaselineExports = (filePath: string, isTs: boolean): Set<string> => {
    const cached = baselineCache.get(filePath);
    if (cached !== undefined) return cached;
    const text = baseHead ? readGitBlobText(hub.repo, baseHead, filePath) : null;
    const exportsSet = text !== null ? extractBaselineExports(text, isTs) : new Set<string>();
    baselineCache.set(filePath, exportsSet);
    return exportsSet;
  };

  const hunksByFile = parsePatchHunksByFile(patchText);
  const seenPairs = new Set<string>();
  const violations: string[] = [];

  for (const [filePath, hunks] of hunksByFile) {
    if (isTestPath(filePath)) continue;
    const isTs = TS_EXT_RE.test(filePath);
    const isPy = !isTs && PY_EXT_RE.test(filePath);
    if (!isTs && !isPy) continue;

    for (const hunk of hunks) {
      const symbols: string[] = isTs
        ? extractTsExportsFromHunk(hunk)
        : hunk.flatMap((entry) => (entry.added ? extractPyExportNamesFromCodeLine(entry.code) : []));
      for (const symbolName of symbols) {
        const pairKey = `${filePath}${String.fromCharCode(0)}${symbolName}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);

        if (getBaselineExports(filePath, isTs).has(symbolName)) continue;
        const inPublicSurface = surfaceItems.some((item) => {
          const entryPath = pyGet(item, "entry_path");
          const exactSig = pyGet(item, "exact_signature");
          return typeof entryPath === "string" && entryPath === filePath
            && typeof exactSig === "string" && containsWholeWord(exactSig, symbolName);
        });
        if (inPublicSurface) continue;
        if (contractAllowedBody && containsWholeWord(contractAllowedBody, symbolName)) continue;

        violations.push(
          `positive.patch 在 ${filePath} 中新增了合同未冻结的公开导出符号 ${symbolName}：门禁端不得自行发明 API 命名并锁入禁改测试；若合同漏定了可测入口签名，请在 draft/gate-pre.json 中提交 gate_pre_status: "BLOCKED_SIGNATURE_GAP" 退回合同端补齐`,
        );
      }
    }
  }

  return violations;
}

/** PS-5: 校验 BLOCKED_SIGNATURE_GAP 的 signature_gaps（DoD、规范原文反查、防代码泄漏与路径形态）。 */
export function validateSignatureGaps(hub: Hub, ts: PyDict, output: PyValue): [PyDict[] | null, string[]] {
  if (!(output instanceof Map) || pyGet(output, "gate_pre_status") !== "BLOCKED_SIGNATURE_GAP") {
    return [null, []];
  }

  const problems: string[] = [];
  const rawGaps = output.get("signature_gaps");
  if (!Array.isArray(rawGaps) || rawGaps.length < 1 || rawGaps.length > 6) {
    return [null, ["signature_gaps 必须是 1..6 条的数组"]];
  }

  let mdPath = "";
  let jsonPath = "";
  try {
    [mdPath, jsonPath] = contractPaths(hub, ts);
  } catch {
    return [null, ["signature_gaps 校验失败：找不到当前合同 .md"]];
  }

  let contractMd = "";
  let contractMdLoaded = false;
  if (!existsSync(mdPath)) {
    problems.push("signature_gaps 校验失败：找不到当前合同 .md");
  } else {
    try {
      contractMd = readText(mdPath);
      contractMdLoaded = true;
    } catch {
      problems.push("signature_gaps 校验失败：找不到当前合同 .md");
    }
  }

  const dodIds = new Set<string>();
  let dodLoaded = false;
  if (existsSync(jsonPath)) {
    try {
      const parsed = loads(readText(jsonPath));
      if (!(parsed instanceof Map)) {
        problems.push("signature_gaps 校验失败：找不到当前合同 .json 或无法解析");
      } else {
        dodLoaded = true;
        const dodList = parsed.get("definition_of_done");
        if (Array.isArray(dodList)) {
          for (const entry of dodList) {
            if (entry instanceof Map) {
              const id = entry.get("id");
              if (typeof id === "string" && id.length > 0) dodIds.add(id);
            }
          }
        }
      }
    } catch {
      problems.push("signature_gaps 校验失败：找不到当前合同 .json 或无法解析");
    }
  } else if (contractMd) {
    const derivedIds = parseDodIdsFromMarkdown(contractMd);
    if (derivedIds.size > 0) {
      dodLoaded = true;
      for (const id of derivedIds) dodIds.add(id);
    } else {
      problems.push("signature_gaps 校验失败：找不到当前合同 .json 或无法解析");
    }
  } else {
    problems.push("signature_gaps 校验失败：找不到当前合同 .json 或无法解析");
  }

  const normativeBody = contractMd ? extractNormativeContract(contractMd) : "";
  const normalizedGaps: PyDict[] = [];

  for (let i = 0; i < rawGaps.length; i += 1) {
    const rawItem = rawGaps[i];
    if (!(rawItem instanceof Map)) {
      problems.push(`signature_gaps[${i}] 必须是对象`);
      continue;
    }

    const keys = new Set<string>([...rawItem.keys()].map(String));
    for (const req of GAP_ITEM_KEYS) {
      if (!keys.has(req)) problems.push(`signature_gaps[${i}] 缺少字段 ${req}`);
    }
    for (const key of keys) {
      if (!GAP_ITEM_KEY_SET.has(key)) problems.push(`signature_gaps[${i}] 含多余字段 ${key}`);
    }

    const values: Record<(typeof GAP_ITEM_KEYS)[number], string> = {
      dod_id: "",
      normative_quote: "",
      missing_aspect: "",
      target_path_hint: "",
      gap_detail: "",
    };

    for (const field of GAP_ITEM_KEYS) {
      if (!rawItem.has(field)) continue;
      const val = rawItem.get(field);
      if (typeof val !== "string") {
        problems.push(`signature_gaps[${i}].${field} 必须是字符串`);
        continue;
      }
      values[field] = val;
      const len = codePointLen(val);

      if (field === "dod_id") {
        if (len < 1 || len > 64) {
          problems.push(`signature_gaps[${i}].dod_id 长度必须在 1..64 码点之间`);
        } else if (dodLoaded && !dodIds.has(val)) {
          problems.push(`signature_gaps[${i}].dod_id 不在合同 definition_of_done 里：${val}`);
        }
      } else if (field === "normative_quote") {
        if (len < 8 || len > 300) {
          problems.push(`signature_gaps[${i}].normative_quote 长度必须在 8..300 码点之间`);
        }
        const leakErr = assertNoCodeLeak(`signature_gaps[${i}].normative_quote`, val, 300, 3);
        if (leakErr !== null) problems.push(leakErr);
        if (contractMdLoaded) {
          const loc = locateNormalizedSubstring(normativeBody, val, 8);
          if (!loc.matched) {
            problems.push(`signature_gaps[${i}].normative_quote 不是规范合同正文的原文子串`);
          }
        }
      } else if (field === "missing_aspect") {
        if (!MISSING_ASPECTS.has(val)) {
          problems.push(`signature_gaps[${i}].missing_aspect 不合法：${val}`);
        }
      } else if (field === "target_path_hint") {
        if (len < 1 || len > 240 || !isSafeRepoRelativePosixPath(val)) {
          problems.push(`signature_gaps[${i}].target_path_hint 必须是仓库相对 POSIX 路径`);
        }
      } else if (field === "gap_detail") {
        if (len < 10 || len > 240) {
          problems.push(`signature_gaps[${i}].gap_detail 长度必须在 10..240 码点之间`);
        }
        const leakErr = assertNoCodeLeak(`signature_gaps[${i}].gap_detail`, val, 240, 2);
        if (leakErr !== null) problems.push(leakErr);
      }
    }

    normalizedGaps.push(new Map<string, PyValue>([
      ["dod_id", values.dod_id],
      ["normative_quote", values.normative_quote],
      ["missing_aspect", values.missing_aspect],
      ["target_path_hint", values.target_path_hint],
      ["gap_detail", values.gap_detail],
    ]));
  }

  if (problems.length > 0) return [null, problems];
  return [normalizedGaps, []];
}

/** PS-6: 校验 acceptGatePre 前置的 gate_pre_status、bound_surface_ids 与 signature_gaps 约束。 */
export function gatePreSurfaceProblems(hub: Hub, ts: PyDict, output: PyValue): string[] {
  if (!(output instanceof Map)) return [];
  const hasStatus = output.has("gate_pre_status");
  const hasBound = output.has("bound_surface_ids");
  const hasGaps = output.has("signature_gaps");
  if (!hasStatus && !hasBound && !hasGaps) return [];

  const problems: string[] = [];
  let effectiveStatus: string = "READY";
  if (hasStatus) {
    const rawStatus = output.get("gate_pre_status");
    if (rawStatus !== "READY" && rawStatus !== "BLOCKED_SIGNATURE_GAP") {
      problems.push("gate_pre_status 只能是 READY 或 BLOCKED_SIGNATURE_GAP");
      effectiveStatus = "";
    } else {
      effectiveStatus = rawStatus;
    }
  }

  if (effectiveStatus === "BLOCKED_SIGNATURE_GAP") {
    problems.push("gate_pre_status=BLOCKED_SIGNATURE_GAP 只能走 workerJob 阻塞分支，不能调用 acceptGatePre");
  } else if (effectiveStatus === "READY" && hasGaps) {
    const rawGaps = output.get("signature_gaps");
    if (!Array.isArray(rawGaps)) {
      problems.push("READY 状态下 signature_gaps 必须是空数组");
    } else if (rawGaps.length > 0) {
      problems.push("READY 状态下 signature_gaps 必须为空");
    }
  }

  if (hasBound) {
    const rawBound = output.get("bound_surface_ids");
    if (!Array.isArray(rawBound) || !rawBound.every((id) => typeof id === "string" && SURFACE_ID_RE.test(id))) {
      problems.push("bound_surface_ids 必须是 PS-编号数组（^PS-[1-9][0-9]*$）");
    } else if (rawBound.length > 0) {
      const knownIds = new Set<string>();
      const contract = ts instanceof Map ? ts.get("contract") : null;
      const ps = contract instanceof Map ? contract.get("public_surface") : null;
      const psItems = ps instanceof Map ? ps.get("items") : null;
      if (Array.isArray(psItems)) {
        for (const entry of psItems) {
          if (entry instanceof Map) {
            const id = entry.get("surface_id");
            if (typeof id === "string" && SURFACE_ID_RE.test(id)) knownIds.add(id);
          }
        }
      }
      const md = readContractMdSafe(hub, ts);
      if (md) {
        const section = extractMarkdownSections(md, ["## Public surface"]);
        for (const line of section.split(LF)) {
          const match = PUBLIC_SURFACE_ITEM_RE.exec(line);
          if (match?.[1]) knownIds.add(match[1]);
        }
      }
      for (const id of rawBound as string[]) {
        if (!knownIds.has(id)) {
          problems.push(`bound_surface_ids 引用了合同 Public surface 里不存在的编号：${id}`);
        }
      }
    }
  }

  return problems;
}
