// T112 C1: Repo navigation - 代码锚点验证、解析、渲染与 JEV 合同准备
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import type { Hub } from "./mailbox.ts";
import {
  assertNoCodeLeak,
  extractNormativeContract,
  locateUniqueNormalizedSpan,
  readGitBlobText,
} from "./normative.ts";

const LF = "\n";
const JEV_TRUNCATION_MARKER = "\n...[truncated low-priority section for JEV]...\n";
const LOW_PRIORITY_JEV_SECTIONS = new Set(["Repository facts", "Steps", "Setup"]);
const TAIL_SECTION_STARTS = ["Gate Compat", "门禁推代对照", "站主决定", "Rework", "Retry", "Tombstone"];
const VALID_NAV_KINDS = new Set([
  "CALL_CHAIN_ENTRY",
  "REUSABLE_HELPER",
  "TYPE_OR_SCHEMA_DEF",
  "PITFALL_OR_INVARIANT",
]);

interface FenceState {
  readonly markerChar: "`" | "~";
  readonly markerLen: number;
}

function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, LF).replace(/\r/g, LF);
}

function nextFenceState(line: string, current: FenceState | null): FenceState | null {
  const trimmed = line.replace(/^[ ]{0,3}/u, "");
  if (current === null) {
    const open = /^(`{3,}|~{3,})/u.exec(trimmed);
    if (!open?.[1]) return null;
    const ch = open[1][0] as "`" | "~";
    if (ch === "`" && trimmed.slice(open[1].length).includes("`")) return null;
    return { markerChar: ch, markerLen: open[1].length };
  }
  const close = current.markerChar === "`" ? /^(`{3,})[ \t]*$/u.exec(trimmed) : /^(~{3,})[ \t]*$/u.exec(trimmed);
  if (close?.[1] && close[1].length >= current.markerLen) return null;
  return current;
}

function isRepoNavigationHeading(line: string): boolean {
  if (!/^##\s+/u.test(line)) return false;
  const heading = line.replace(/^##\s+/u, "").trim();
  return heading === "Repo navigation" || /^Repo navigation[\s(（:：]/u.test(heading);
}

function isTailSectionHeading(line: string): boolean {
  if (!/^##\s+/u.test(line)) return false;
  const afterHashes = line.replace(/^##\s+/u, "");
  for (const start of TAIL_SECTION_STARTS) {
    if (afterHashes.startsWith(start)) {
      const rest = afterHashes.slice(start.length);
      if (rest.length === 0 || /^[\s(（:：]/u.test(rest)) return true;
    }
  }
  return false;
}

function formatAnchorPreview(anchor: string): string {
  const normalized = normalizeEol(anchor);
  const firstNonEmpty = normalized.split(LF).find((line) => line.trim().length > 0) ?? "";
  return [...firstNonEmpty.trim()].slice(0, 80).join("");
}

/** PS-3: 读取基线快照文本 */
export function readBaseSnapshotText(hub: Hub, ts: PyDict, relPosixPath: string): string | null {
  if (typeof relPosixPath !== "string" || relPosixPath.length === 0) return null;
  if (relPosixPath.startsWith("/") || relPosixPath.endsWith("/")) return null;
  if (/^[A-Za-z]:/u.test(relPosixPath)) return null;
  if (relPosixPath.includes("\\")) return null;
  if (/[\x00-\x1f\x7f]/u.test(relPosixPath)) return null;
  const segments = relPosixPath.split("/");
  for (const seg of segments) {
    if (seg.length === 0 || seg === "." || seg === "..") return null;
  }

  const baseHead = ts instanceof Map && typeof ts.get("base_head") === "string" ? (ts.get("base_head") as string) : "";
  if (baseHead.length === 0) return null;

  // 快路径：workspaces.base 已就绪且 commit 与 base_head 一致时直接读本地文件
  const workspaces = ts.get("workspaces");
  if (workspaces instanceof Map) {
    const base = workspaces.get("base");
    if (base instanceof Map) {
      const wsPath = base.get("path");
      const wsCommit = base.get("commit");
      if (typeof wsPath === "string" && typeof wsCommit === "string" && wsCommit === baseHead && existsSync(wsPath)) {
        const fullPath = join(wsPath, ...segments);
        try {
          if (!statSync(fullPath).isFile()) return null;
          return readFileSync(fullPath, "utf8");
        } catch {
          // 文件不存在或不可读，回退到 git blob 读取
        }
      }
    }
  }

  return readGitBlobText(hub.repo, baseHead, relPosixPath);
}

/** 校验单个导航条目的字段结构、枚举与 Unicode 码点长度 */
function validateNavItem(
  item: PyValue,
  index: number,
  prefix: string,
  idPattern: RegExp,
): { ok: true; record: PyDict } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  if (!(item instanceof Map)) {
    return { ok: false, problems: [`${prefix}[${index}] 必须是对象`] };
  }

  const navId = item.get("nav_id");
  const kind = item.get("kind");
  const file = item.get("file");
  const anchor = item.get("verbatim_anchor");
  const note = item.get("note");

  if (typeof navId !== "string") problems.push(`${prefix}[${index}].nav_id 必须是字符串`);
  if (typeof kind !== "string") problems.push(`${prefix}[${index}].kind 必须是字符串`);
  if (typeof file !== "string") problems.push(`${prefix}[${index}].file 必须是字符串`);
  if (typeof anchor !== "string") problems.push(`${prefix}[${index}].verbatim_anchor 必须是字符串`);
  if (typeof note !== "string") problems.push(`${prefix}[${index}].note 必须是字符串`);

  if (problems.length > 0) return { ok: false, problems };

  const navIdStr = navId as string;
  const kindStr = kind as string;
  const fileStr = file as string;
  const anchorStr = anchor as string;
  const noteStr = note as string;

  if (!idPattern.test(navIdStr)) {
    problems.push(`${prefix}[${index}].nav_id 格式错误（须匹配 ${idPattern.source}）`);
  }

  if (!VALID_NAV_KINDS.has(kindStr)) {
    problems.push(`${prefix}[${index}].kind 必须是 ${[...VALID_NAV_KINDS].join("/")} 之一`);
  }

  const fileCpLen = [...fileStr].length;
  if (fileCpLen < 1 || fileCpLen > 240) {
    problems.push(`${prefix}[${index}].file 长度须为 1..240 个 Unicode 码点（实际 ${fileCpLen} 个）`);
  }

  const anchorCpLen = [...anchorStr].length;
  if (anchorCpLen < 10 || anchorCpLen > 800) {
    problems.push(`${prefix}[${index}].verbatim_anchor 长度须为 10..800 个 Unicode 码点（实际 ${anchorCpLen} 个）`);
  }

  const noteCpLen = [...noteStr].length;
  if (noteCpLen < 4 || noteCpLen > 240) {
    problems.push(`${prefix}[${index}].note 长度须为 4..240 个 Unicode 码点（实际 ${noteCpLen} 个）`);
  }

  if (problems.length > 0) return { ok: false, problems };

  const record: PyDict = new Map<string, PyValue>([
    ["nav_id", navIdStr],
    ["kind", kindStr],
    ["file", fileStr],
    ["verbatim_anchor", anchorStr],
    ["note", noteStr],
  ]);

  return { ok: true, record };
}

function verifyNavAgainstBase(
  hub: Hub,
  ts: PyDict,
  record: PyDict,
  labelPrefix: string,
): { ok: true; verified: PyDict } | { ok: false; problem: string } {
  const navId = record.get("nav_id") as string;
  const kind = record.get("kind") as string;
  const file = record.get("file") as string;
  const anchor = record.get("verbatim_anchor") as string;
  const note = record.get("note") as string;

  const blobText = readBaseSnapshotText(hub, ts, file);
  if (blobText === null) {
    const baseHead = ts instanceof Map && typeof ts.get("base_head") === "string" ? (ts.get("base_head") as string) : "";
    return { ok: false, problem: `${labelPrefix}[${navId}] 的文件在基线 ${baseHead.slice(0, 12)} 中不存在或不可读：${file}` };
  }

  const match = locateUniqueNormalizedSpan(blobText, anchor, 10, 35);
  if (!match.ok) {
    return { ok: false, problem: `${labelPrefix}[${navId}] 的 verbatim_anchor 未通过唯一反查（${match.reason}）：${match.detail}` };
  }

  const leakCheck = assertNoCodeLeak(`${labelPrefix}[${navId}].note`, note, 240, 2);
  if (leakCheck !== null) {
    return { ok: false, problem: leakCheck };
  }

  const verified: PyDict = new Map<string, PyValue>([
    ["nav_id", navId],
    ["kind", kind],
    ["file", file],
    ["start_line", BigInt(match.startLine)],
    ["end_line", BigInt(match.endLine)],
    ["anchor_preview", formatAnchorPreview(anchor)],
    ["note", note],
  ]);
  return { ok: true, verified };
}

/** PS-4: 验证规划端提交的 repo_navigation */
export function validatePlanRepoNavigation(hub: Hub, ts: PyDict, output: PyValue): [PyDict[] | null, string[]] {
  const raw = output instanceof Map ? output.get("repo_navigation") : undefined;
  if (raw === undefined || raw === null) return [null, []];
  if (!Array.isArray(raw)) return [null, ["repo_navigation 必须是数组"]];
  if (raw.length === 0) return [null, []];

  const problems: string[] = [];
  if (raw.length > 20) {
    problems.push(`repo_navigation 最多 20 条（实际 ${raw.length} 条）`);
  }

  const seenIds = new Set<string>();
  const records: PyDict[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (item === undefined) continue;
    const validation = validateNavItem(item, i, "repo_navigation", /^NAV-[1-9][0-9]*$/u);
    if (!validation.ok) {
      problems.push(...validation.problems);
      continue;
    }

    const navId = validation.record.get("nav_id") as string;
    if (seenIds.has(navId)) {
      problems.push(`repo_navigation 的 nav_id 重复：${navId}`);
      continue;
    }
    seenIds.add(navId);

    const verified = verifyNavAgainstBase(hub, ts, validation.record, "repo_navigation");
    if (!verified.ok) {
      problems.push(verified.problem);
      continue;
    }
    records.push(verified.verified);
  }

  if (problems.length > 0) return [null, problems];
  return [records, []];
}

/** PS-5: 解析合同端的导航配置（拦截手写章节、剔除、校验补充并合并 C2 自动钩子） */
export function resolveContractRepoNavigation(
  hub: Hub,
  ts: PyDict,
  contractMd: string,
  output: PyValue,
  autoNavItems: readonly PyDict[] = [],
): [PyDict[], string[]] {
  const problems: string[] = [];

  // 围栏感知拦截手写 ## Repo navigation 节
  const lines = normalizeEol(contractMd).split(LF);
  let fence: FenceState | null = null;
  for (const line of lines) {
    if (fence === null && isRepoNavigationHeading(line)) {
      return [
        [],
        [
          "合同正文不要手写 ## Repo navigation 节（手数行号易失真）：请在 draft/contract-meta.json 中用 extra_navigation / omit_plan_nav_ids 提交原文锚点，由内核反查行号后自动生成",
        ],
      ];
    }
    fence = nextFenceState(line, fence);
  }

  const planRaw = ts instanceof Map ? ts.get("verified_plan_nav") : undefined;
  const planItems = Array.isArray(planRaw) ? planRaw.filter((item): item is PyDict => item instanceof Map) : [];

  const omitRaw = output instanceof Map ? output.get("omit_plan_nav_ids") : undefined;
  const omitIds = new Set<string>();
  if (omitRaw !== undefined) {
    if (!Array.isArray(omitRaw)) {
      return [[], ["omit_plan_nav_ids 必须是数组"]];
    }
    for (const id of omitRaw) {
      if (typeof id !== "string") {
        return [[], ["omit_plan_nav_ids 必须是字符串数组"]];
      }
      const exists = planItems.some((item) => item.get("nav_id") === id);
      if (!exists) {
        problems.push(`omit_plan_nav_ids 含不存在的规划导航编号：${id}`);
      } else {
        omitIds.add(id);
      }
    }
  }

  const keptPlanItems = planItems.filter((item) => !omitIds.has(item.get("nav_id") as string));

  const extraRaw = output instanceof Map ? output.get("extra_navigation") : undefined;
  const validatedExtraItems: PyDict[] = [];
  if (extraRaw !== undefined) {
    if (!Array.isArray(extraRaw)) {
      return [[], ["extra_navigation 必须是数组"]];
    }
    for (let i = 0; i < extraRaw.length; i++) {
      const item = extraRaw[i];
      if (item === undefined) continue;
      const validation = validateNavItem(item, i, "extra_navigation", /^(?:NAV|EX)-[1-9][0-9]*$/u);
      if (!validation.ok) {
        problems.push(...validation.problems);
        continue;
      }
      const verified = verifyNavAgainstBase(hub, ts, validation.record, "extra_navigation");
      if (!verified.ok) {
        problems.push(verified.problem);
        continue;
      }
      validatedExtraItems.push(verified.verified);
    }
  }

  const allItems = [
    ...keptPlanItems,
    ...validatedExtraItems,
    ...autoNavItems.filter((item): item is PyDict => item instanceof Map),
  ];

  const seenIds = new Set<string>();
  for (const item of allItems) {
    const navId = item.get("nav_id") as string;
    if (seenIds.has(navId)) {
      problems.push(`Repo navigation 的 nav_id 重复：${navId}`);
    }
    seenIds.add(navId);
  }

  if (allItems.length > 30) {
    problems.push(`Repo navigation 合并后共 ${allItems.length} 条，超过上限 30 条`);
  }

  if (problems.length > 0) return [[], problems];
  return [allItems, []];
}

/** PS-6: 渲染 Repo navigation 节 */
export function renderRepoNavigationSection(baseHead: string, items: readonly PyDict[]): string {
  if (items.length === 0) return "";

  const prefix = baseHead.slice(0, 12);
  const lines: string[] = [
    "## Repo navigation",
    "",
    `> 以下代码定位由内核在基线 \`${prefix}\` 上经原文唯一性反查自动生成，仅供 \`5-exec\` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。`,
    "",
  ];

  for (const item of items) {
    const navId = item.get("nav_id") as string;
    const kind = item.get("kind") as string;
    const file = item.get("file") as string;
    const startLine = item.get("start_line");
    const endLine = item.get("end_line");
    const note = item.get("note") as string;
    const anchorPreview = item.get("anchor_preview") as string;

    lines.push(`- ${navId} [${kind}] \`${file}\`:L${startLine}-L${endLine} — ${note}（锚点：\`${anchorPreview}\`）`);
  }

  return lines.join(LF) + LF;
}

/** PS-7: 围栏感知幂等插入/更新 ## Repo navigation 节（位于规范章节之后、动态尾节之前） */
export function upsertRepoNavigationSection(md: string, section: string): string {
  if (section.trim().length === 0) return md;

  const lines = normalizeEol(md).split(LF);
  const kept: string[] = [];
  let skipping = false;
  let fence: FenceState | null = null;

  for (const line of lines) {
    if (fence === null && /^##\s+/u.test(line)) {
      if (isRepoNavigationHeading(line)) {
        skipping = true;
        continue;
      }
      skipping = false;
    }
    fence = nextFenceState(line, fence);
    if (!skipping) {
      kept.push(line);
    }
  }

  // 在首个动态尾节（Gate Compat / 站主决定 / Rework / Retry / Tombstone）之前插入；否则追加至末尾
  let insertAt = kept.length;
  let scanFence: FenceState | null = null;
  for (let i = 0; i < kept.length; i++) {
    const line = kept[i] as string;
    if (scanFence === null && isTailSectionHeading(line)) {
      insertAt = i;
      break;
    }
    scanFence = nextFenceState(line, scanFence);
  }

  const cleanSection = normalizeEol(section).replace(/\s+$/u, "");
  const headText = kept.slice(0, insertAt).join(LF).replace(/\s+$/u, "");
  const tailText = kept.slice(insertAt).join(LF).replace(/^\n+/u, "").replace(/\s+$/u, "");

  const parts: string[] = [];
  if (headText.length > 0) parts.push(headText);
  parts.push(cleanSection);
  if (tailText.length > 0) parts.push(tailText);

  return parts.join(`${LF}${LF}`) + LF;
}

/** PS-8: 为 JEV 准备净化后的规范合同文本（剥离动态节与导航节，超长时优先压缩低优先级章节） */
export function prepareContractForJev(rawContractMd: string, maxChars: number = 8000): string {
  const limit = Math.max(0, maxChars);
  const normative = extractNormativeContract(rawContractMd);
  const normativeCp = [...normative];
  if (normativeCp.length <= limit) {
    return normative;
  }

  // 围栏感知切分章节，精确保留每节原始换行符，绝不引入多余空行
  const lines = normative.split(LF);
  interface SectionBlock {
    readonly heading: string;
    readonly title: string;
    readonly bodyLines: string[];
    readonly isLowPriority: boolean;
  }
  const sections: SectionBlock[] = [];
  let current: SectionBlock = { heading: "", title: "", bodyLines: [], isLowPriority: false };
  let fence: FenceState | null = null;

  for (const line of lines) {
    if (fence === null && /^##\s+/u.test(line)) {
      if (current.heading.length > 0 || current.bodyLines.length > 0) {
        sections.push(current);
      }
      const title = line.replace(/^##\s+/u, "").trim();
      current = {
        heading: line,
        title,
        bodyLines: [],
        isLowPriority: LOW_PRIORITY_JEV_SECTIONS.has(title),
      };
      continue;
    }
    fence = nextFenceState(line, fence);
    current.bodyLines.push(line);
  }
  if (current.heading.length > 0 || current.bodyLines.length > 0) {
    sections.push(current);
  }

  let overage = normativeCp.length - limit;
  const markerCpLen = [...JEV_TRUNCATION_MARKER].length;
  const renderedBlocks: string[] = [];

  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i]!;
    const hasNext = i + 1 < sections.length;
    const rawBody = sec.bodyLines.join(LF) + (hasNext ? LF : "");
    if (sec.heading.length === 0) {
      renderedBlocks.push(rawBody);
      continue;
    }
    if (sec.isLowPriority && overage > 0) {
      const bodyCp = [...rawBody];
      if (bodyCp.length > 300) {
        const keptBody = bodyCp.slice(0, 300).join("");
        const replacement = sec.heading + LF + keptBody + JEV_TRUNCATION_MARKER;
        const originalLen = [...(sec.heading + LF + rawBody)].length;
        const replacementLen = [...replacement].length;
        if (replacementLen < originalLen) {
          renderedBlocks.push(replacement);
          overage -= originalLen - replacementLen;
          continue;
        }
      }
    }
    renderedBlocks.push(sec.heading + (sec.bodyLines.length > 0 || hasNext ? LF + rawBody : ""));
  }

  let finalText = renderedBlocks.join("");
  const finalCp = [...finalText];
  if (finalCp.length > limit) {
    finalText = finalCp.slice(0, limit).join("");
  }
  return finalText;
}
