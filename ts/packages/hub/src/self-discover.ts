// 自我迭代任务自动发现与去重（只扫描 HEAD 已提交文件，严格限制在 repoRoot 内）。
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { pyGet } from "@themis/base/pyfmt";
import { loads } from "@themis/base/pyjson";
import { firstLinkComponent, isWithin, pyResolve } from "@themis/base/pypath";
import { cmpCodePoints, pyStrip } from "@themis/base/pyre";
import { extraProtectedPaths, kernelProtectedPaths, repoConfig } from "@themis/dispatcher/kernel-config";
import { PROTECTED_PATTERNS, compilePatterns, matches } from "@themis/dispatcher/patterns";
import { DispatchError, Repo, git as dispatcherGit } from "@themis/dispatcher/repo";
import { uncommittedReferences } from "./commands.ts";

export type SelfIterateCandidateCategory =
  | "test_gap"
  | "code_defect"
  | "config_drift"
  | "docs_sync"
  | "improvement";

export interface SelfIterateCandidate {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly tier: "L1" | "L2";
  readonly priority: number;
  readonly category: SelfIterateCandidateCategory;
  readonly target_files: readonly string[];
  readonly allow_kernel_self_modify: boolean;
  readonly brief: string;
  readonly source: "deterministic_scan" | "model_discovery";
  readonly rationale: string;
}

export interface SelfIterateRoundSummary {
  readonly round: number;
  readonly candidate_id: string;
  readonly title: string;
  readonly status: string;
  readonly landed_head: string | null;
}

export interface SelfIterateDiscoveryContext {
  readonly repoRoot: string;
  readonly tier: "L1" | "L2";
  readonly allowKernelModify: boolean;
  readonly limit: number;
  readonly attemptedCandidateIds: readonly string[];
  readonly activeTargetFiles: readonly string[];
  readonly priorRounds: readonly SelfIterateRoundSummary[];
  readonly baseHead: string;
}

export interface SelfIterateRepoDigest {
  readonly repoRoot: string;
  readonly baseHead: string;
  readonly recentCommits: readonly string[];
  readonly deterministicSignals: readonly SelfIterateCandidate[];
  readonly attemptedCandidateIds: readonly string[];
  readonly activeTargetFiles: readonly string[];
  readonly priorRounds: readonly SelfIterateRoundSummary[];
}

export type ModelCandidateInput = Omit<SelfIterateCandidate, "id" | "source"> & {
  readonly id?: string;
  readonly source?: "deterministic_scan" | "model_discovery";
};

export type ModelDiscoveryHook = (digest: SelfIterateRepoDigest) => Promise<readonly ModelCandidateInput[]>;

export interface ScanSelfIterateOptions {
  readonly limit?: number;
  readonly tier?: "L1" | "L2";
  readonly attemptedIds?: ReadonlySet<string> | readonly string[];
  readonly activeTargetFiles?: ReadonlySet<string> | readonly string[];
  readonly includeKernelTargets?: boolean;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const BACKTICK_PATH_RE = /`([^`\n]+)`/g;
const TODO_RE = /\b(?:TODO|FIXME)\s*[:：]\s*(.+)/;
const MD_LINK_RE = /\[[^\]]+\]\(([^)#\s]+)(?:#[^)]*)?\)/g;

export function candidateIdFor(
  category: SelfIterateCandidateCategory,
  targetFiles: readonly string[],
  slug: string,
): string {
  const canonical = `${category}\0${[...targetFiles].sort(cmpCodePoints).join("\0")}\0${slug}`;
  return `cand-${createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 12)}`;
}

export function sanitizeSlug(raw: string): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  const clipped = normalized.slice(0, 41).replace(/-+$/g, "");
  return SLUG_RE.test(clipped) ? clipped : "self-iterate-task";
}

function normalizeRelPosix(rel: string): string | null {
  const trimmed = rel.trim();
  if (!trimmed || trimmed.includes("\\") || trimmed.includes("\0")) return null;
  if (trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed) || trimmed.startsWith("~")) return null;
  const parts = trimmed.split("/").filter((part) => part !== ".");
  if (parts.length === 0 || parts.some((part) => part === "" || part === "..")) return null;
  return parts.join("/");
}

/** 校验相对路径严格落在 repoRoot 之内且不经过符号链接/联接。 */
export function resolveRepoSafePath(repoRoot: string, relPath: string): string | null {
  const rel = normalizeRelPosix(relPath);
  if (rel === null) return null;
  const rootResolved = pyResolve(repoRoot);
  try {
    if (firstLinkComponent(rootResolved, rel) !== null) return null;
  } catch {
    return null;
  }
  const abs = path.resolve(rootResolved, rel);
  if (!isWithin(abs, rootResolved)) return null;
  const resolvedAbs = pyResolve(abs);
  if (!isWithin(resolvedAbs, rootResolved)) return null;
  return rel;
}

function listDirtyFiles(repoRoot: string): Set<string> {
  const proc = dispatcherGit(["--no-optional-locks", "status", "--porcelain", "-z"], repoRoot);
  const dirty = new Set<string>();
  if (proc.status !== 0) return dirty;
  const items = proc.stdout.toString("utf8").split("\0");
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i] ?? "";
    if (item.length <= 3) continue;
    const xy = item.slice(0, 2);
    const filePath = item.slice(3).replace(/\\/g, "/");
    dirty.add(filePath);
    if ((xy[0] === "R" || xy[0] === "C") && i + 1 < items.length) {
      i += 1;
      const oldPath = (items[i] ?? "").replace(/\\/g, "/");
      if (oldPath) dirty.add(oldPath);
    }
  }
  return dirty;
}

function isPathDirty(relPath: string, dirtySet: ReadonlySet<string>): boolean {
  if (dirtySet.has(relPath)) return true;
  for (const d of dirtySet) {
    const normalizedDir = d.endsWith("/") ? d : `${d}/`;
    if (d.startsWith(`${relPath}/`) || relPath.startsWith(normalizedDir)) return true;
  }
  return false;
}

function briefReferencesCleanCommitted(
  brief: string,
  committed: readonly string[],
  committedSet: ReadonlySet<string>,
  dirtySet: ReadonlySet<string>,
  repoRoot: string,
): boolean {
  for (const match of brief.matchAll(BACKTICK_PATH_RE)) {
    let p = (match[1] ?? "").trim();
    while (p.endsWith("/")) p = p.slice(0, -1);
    if (!p || p.includes("://") || p.startsWith("/") || p.startsWith("-") || p.startsWith("~") || p.includes("\0")) continue;
    const looksLikeFile = p.includes("/") || p.includes(".") || dirtySet.has(p) || committedSet.has(p);
    if (!looksLikeFile) continue;
    if (!existsSync(path.join(repoRoot, p))) continue;
    const inHead = committedSet.has(p) || committed.some((f) => f.startsWith(`${p}/`));
    if (!inHead) return false;
    if (isPathDirty(p, dirtySet)) return false;
  }
  return true;
}

function parseLsTreeFiles(stdout: Buffer): { readonly files: string[]; readonly blocked: Set<string> } {
  const files: string[] = [];
  const blocked = new Set<string>();
  for (const entry of stdout.toString("utf8").split("\0")) {
    if (!entry) continue;
    const tabIdx = entry.indexOf("\t");
    if (tabIdx <= 0) continue;
    const header = entry.slice(0, tabIdx);
    const mode = header.split(" ")[0] ?? "";
    const filePath = entry.slice(tabIdx + 1).replace(/\\/g, "/");
    if (mode === "120000" || mode === "160000") {
      blocked.add(filePath);
      continue;
    }
    if (mode === "100644" || mode === "100755") {
      files.push(filePath);
    }
  }
  return { files, blocked };
}

function listCommittedFiles(repoRoot: string): string[] {
  const proc = dispatcherGit(["ls-tree", "-r", "-z", "HEAD"], repoRoot);
  if (proc.status !== 0) return [];
  return parseLsTreeFiles(proc.stdout).files;
}

function hasCommittedSymlinkOrGitlink(repoRoot: string, relPaths: readonly string[]): boolean {
  if (relPaths.length === 0) return false;
  const proc = dispatcherGit(["ls-tree", "-r", "-z", "HEAD", "--", ...relPaths], repoRoot);
  if (proc.status !== 0) return false;
  const { blocked } = parseLsTreeFiles(proc.stdout);
  return relPaths.some((p) => blocked.has(p));
}

function readCommittedFileSafe(repoRoot: string, relPath: string): string | null {
  const safeRel = resolveRepoSafePath(repoRoot, relPath);
  if (safeRel === null) return null;
  const abs = path.join(repoRoot, safeRel);
  try {
    const lst = lstatSync(abs);
    if (lst.isSymbolicLink() || !lst.isFile()) return null;
    if (lst.size > 512 * 1024) return null;
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

/** 只读读取当前活跃 Hub 主任务涉及的目标路径，避免重复碰撞。 */
export function collectActiveHubTargetFiles(repoRoot: string): Set<string> {
  const targets = new Set<string>();
  const stateFile = path.join(repoRoot, ".agent", "mailbox", "ledger", "state.json");
  if (!existsSync(stateFile)) return targets;
  try {
    if (lstatSync(stateFile).isSymbolicLink()) return targets;
    const data = loads(readFileSync(stateFile, "utf8"));
    if (!(data instanceof Map)) return targets;
    const tasks = pyGet(data, "tasks");
    if (!(tasks instanceof Map)) return targets;
    for (const [taskId, ts] of tasks) {
      if (!(ts instanceof Map)) continue;
      const status = pyGet(ts, "status");
      if (status !== "active" && status !== "blocked") continue;
      const briefPath = path.join(repoRoot, ".agent", "mailbox", "tasks", String(taskId), "brief.md");
      if (!existsSync(briefPath) || lstatSync(briefPath).isSymbolicLink()) continue;
      const briefText = readFileSync(briefPath, "utf8");
      for (const match of briefText.matchAll(BACKTICK_PATH_RE)) {
        const candidateRel = normalizeRelPosix(match[1] ?? "");
        if (candidateRel !== null) targets.add(candidateRel);
      }
    }
  } catch {
    return targets;
  }
  return targets;
}

function loadProtectionMatchers(repoRoot: string): {
  readonly alwaysProtected: ReturnType<typeof compilePatterns>;
  readonly kernelProtected: ReturnType<typeof compilePatterns>;
} {
  let extra: string[] = [];
  try {
    extra = extraProtectedPaths(repoConfig(new Repo(repoRoot)));
  } catch {
    extra = [];
  }
  const alwaysProtected = compilePatterns([...PROTECTED_PATTERNS, ...extra], true);
  const kernelPatterns = kernelProtectedPaths(repoRoot);
  const kernelProtected = compilePatterns(kernelPatterns, true);
  return { alwaysProtected, kernelProtected };
}

function toSet(input?: ReadonlySet<string> | readonly string[]): Set<string> {
  if (!input) return new Set();
  return input instanceof Set ? new Set(input) : new Set(input);
}

function isCandidateAllowed(
  repoRoot: string,
  targetFiles: readonly string[],
  committedSet: ReadonlySet<string>,
  matchers: ReturnType<typeof loadProtectionMatchers>,
): { ok: boolean; normalizedTargets: string[]; requiresKernelModify: boolean } {
  if (targetFiles.length === 0) return { ok: false, normalizedTargets: [], requiresKernelModify: false };
  const normalizedTargets: string[] = [];
  let requiresKernelModify = false;
  for (const raw of targetFiles) {
    const safe = resolveRepoSafePath(repoRoot, raw);
    if (safe === null) return { ok: false, normalizedTargets: [], requiresKernelModify: false };
    if (!committedSet.has(safe)) return { ok: false, normalizedTargets: [], requiresKernelModify: false };
    if (matches(matchers.alwaysProtected, safe)) return { ok: false, normalizedTargets: [], requiresKernelModify: false };
    if (matches(matchers.kernelProtected, safe)) requiresKernelModify = true;
    normalizedTargets.push(safe);
  }
  return { ok: true, normalizedTargets, requiresKernelModify };
}

/**
 * 确定性仓库扫描器：仅检查已提交到 HEAD 的文件，生成去重且可直接用于 cmdTaskNew 的改进候选。
 */
export function scanSelfIterateCandidates(
  repoRoot: string,
  options: ScanSelfIterateOptions = {},
): SelfIterateCandidate[] {
  let resolvedRoot = repoRoot;
  try {
    resolvedRoot = Repo.discover(repoRoot).root;
  } catch (error) {
    if (error instanceof DispatchError) return [];
    throw error;
  }

  const limit = Math.max(1, Math.min(100, options.limit ?? 20));
  const tier = options.tier ?? "L1";
  const includeKernelTargets = options.includeKernelTargets !== false;
  const attempted = toSet(options.attemptedIds);
  const activeTargets = collectActiveHubTargetFiles(resolvedRoot);
  for (const t of toSet(options.activeTargetFiles)) activeTargets.add(t);

  const committed = listCommittedFiles(resolvedRoot).sort(cmpCodePoints);
  if (committed.length === 0) return [];
  const committedSet = new Set(committed);
  const dirtySet = listDirtyFiles(resolvedRoot);
  const matchers = loadProtectionMatchers(resolvedRoot);
  const rawCandidates: SelfIterateCandidate[] = [];

  const pushCandidate = (
    category: SelfIterateCandidateCategory,
    slugRaw: string,
    titleRaw: string,
    priority: number,
    targetFiles: readonly string[],
    brief: string,
    rationale: string,
  ): void => {
    const check = isCandidateAllowed(resolvedRoot, targetFiles, committedSet, matchers);
    if (!check.ok) return;
    if (!includeKernelTargets && check.requiresKernelModify) return;
    if (check.normalizedTargets.some((f) => activeTargets.has(f) || isPathDirty(f, dirtySet))) return;
    const slug = sanitizeSlug(slugRaw);
    const id = candidateIdFor(category, check.normalizedTargets, slug);
    if (attempted.has(id)) return;
    if (!briefReferencesCleanCommitted(brief, committed, committedSet, dirtySet, resolvedRoot)) return;
    const title = titleRaw.replace(/[\r\n]+/g, " ").trim().slice(0, 120);
    if (!title) return;
    rawCandidates.push({
      id,
      slug,
      title,
      tier,
      priority,
      category,
      target_files: check.normalizedTargets,
      allow_kernel_self_modify: check.requiresKernelModify,
      brief,
      source: "deterministic_scan",
      rationale,
    });
  };

  // 1. 扫描 TODO/FIXME 标记（仅限源码文件）
  for (const rel of committed) {
    if (!/\.(?:ts|tsx|js|mjs|cjs)$/.test(rel)) continue;
    if (rel.includes("/node_modules/") || rel.includes("/dist/") || rel.startsWith(".agent/")) continue;
    if (matches(matchers.alwaysProtected, rel)) continue;
    const text = readCommittedFileSafe(resolvedRoot, rel);
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = TODO_RE.exec(lines[i] ?? "");
      if (!m) continue;
      const note = (m[1] ?? "").trim().slice(0, 80);
      const baseName = path.posix.basename(rel, path.posix.extname(rel));
      const slug = `fix-${baseName}-todo-${i + 1}`;
      const title = `处理 ${rel} 第 ${i + 1} 行的待办项`;
      const brief = [
        `# 处理 \`${rel}\` 第 ${i + 1} 行待办项`,
        "",
        `- 目标文件：\`${rel}\``,
        `- 扫描命中：第 ${i + 1} 行 \`${note || "TODO/FIXME"}\``,
        "- 要求：消除该待办或修复对应实现，并补充或运行相关单元测试保证行为可验证。",
      ].join("\n");
      pushCandidate("code_defect", slug, title, 85, [rel], brief, `${rel}:${i + 1} 存在 TODO/FIXME 标记`);
      break; // 每个文件只取第一条，避免噪声过大
    }
  }

  // 2. 扫描 ts/packages/<pkg>/package.json exports 漂移
  for (const rel of committed) {
    const pkgMatch = /^ts\/packages\/([^/]+)\/package\.json$/.exec(rel);
    if (!pkgMatch) continue;
    const pkgName = pkgMatch[1] as string;
    const pkgDir = `ts/packages/${pkgName}`;
    const rawPkg = readCommittedFileSafe(resolvedRoot, rel);
    if (rawPkg === null) continue;
    try {
      const pkg = JSON.parse(rawPkg) as { exports?: Record<string, unknown> };
      const exportsObj = pkg.exports;
      if (exportsObj && typeof exportsObj === "object") {
        for (const [expKey, expVal] of Object.entries(exportsObj)) {
          if (typeof expVal !== "string") continue;
          const targetRel = normalizeRelPosix(path.posix.normalize(`${pkgDir}/${expVal}`));
          if (!targetRel) continue;
          let existsInHead: boolean;
          if (targetRel.includes("*")) {
            const escaped = targetRel.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
            const re = new RegExp(`^${escaped}$`);
            existsInHead = committed.some((f) => re.test(f));
          } else {
            existsInHead = committedSet.has(targetRel);
          }
          if (!existsInHead) {
            const slug = `fix-${pkgName}-export-drift`;
            const title = `修复 ${pkgName} package.json exports 缺失目标 ${expVal}`;
            const brief = [
              `# 修复 \`${rel}\` 导出路径漂移`,
              "",
              `- 目标文件：\`${rel}\``,
              `- 导出键 \`${expKey}\` 指向的 \`${targetRel}\` 不在已提交文件列表中。`,
              "- 要求：补齐目标导出文件或清理失效导出声明，确保工作区 typecheck 与测试通过。",
            ].join("\n");
            pushCandidate("config_drift", slug, title, 95, [rel], brief, `${rel} 的 exports[${expKey}] 指向不存在的文件`);
            break;
          }
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }

  // 3. 扫描 ts/packages/<pkg>/src/*.ts（以及通用 src/*.ts）缺少对应测试覆盖
  const pkgSrcFiles = new Map<string, string[]>();
  const pkgTestContents = new Map<string, string>();
  for (const rel of committed) {
    const srcM = /^ts\/packages\/([^/]+)\/src\/(.+\.ts)$/.exec(rel);
    if (srcM) {
      const pkg = srcM[1] as string;
      const list = pkgSrcFiles.get(pkg) ?? [];
      list.push(rel);
      pkgSrcFiles.set(pkg, list);
      continue;
    }
    const testM = /^ts\/packages\/([^/]+)\/test\/.+\.test\.ts$/.exec(rel);
    if (testM) {
      const pkg = testM[1] as string;
      const content = readCommittedFileSafe(resolvedRoot, rel);
      if (content !== null) {
        pkgTestContents.set(pkg, `${pkgTestContents.get(pkg) ?? ""}\n${rel}\n${content}`);
      }
    }
  }
  for (const [pkg, srcList] of [...pkgSrcFiles.entries()].sort(([a], [b]) => cmpCodePoints(a, b))) {
    const testCorpus = pkgTestContents.get(pkg) ?? "";
    for (const srcRel of srcList) {
      const stem = path.posix.basename(srcRel, ".ts");
      if (stem === "index" || stem === "types") continue;
      const hasCoverage =
        committedSet.has(`ts/packages/${pkg}/test/${stem}.test.ts`)
        || testCorpus.includes(`/${stem}.ts`)
        || testCorpus.includes(`/${stem}"`)
        || testCorpus.includes(`/${stem}'`)
        || testCorpus.includes(`${pkg}/${stem}`);
      if (!hasCoverage) {
        const slug = `add-test-${pkg}-${stem}`;
        const title = `为 ${pkg}/${stem}.ts 补充单元测试覆盖`;
        const brief = [
          `# 为 \`${srcRel}\` 补充单元测试`,
          "",
          `- 源文件：\`${srcRel}\``,
          `- 现状：\`ts/packages/${pkg}\` 的已提交测试中未发现对 \`${stem}\` 的直接测试引用。`,
          `- 要求：在不破坏既有接口的前提下，为 \`${srcRel}\` 补充覆盖关键分支与边界条件的单元测试，并保证测试与类型检查通过。`,
        ].join("\n");
        pushCandidate("test_gap", slug, title, 70, [srcRel], brief, `${srcRel} 缺少对应的测试覆盖`);
      }
    }
  }

  // 通用 src/*.ts 扫描（支持简化型 TS 仓库与独立包）
  const genericSrc = committed.filter((rel) => /^src\/[^/]+\.ts$/.test(rel));
  const genericTests = committed.filter((rel) => /^test\/.*\.test\.ts$/.test(rel));
  const genericTestBody = genericTests.map((rel) => `${rel}\n${readCommittedFileSafe(resolvedRoot, rel) ?? ""}`).join("\n");
  for (const srcRel of genericSrc) {
    const stem = path.posix.basename(srcRel, ".ts");
    const hasCoverage =
      committedSet.has(`test/${stem}.test.ts`)
      || genericTestBody.includes(`/${stem}.ts`)
      || genericTestBody.includes(`/${stem}"`)
      || genericTestBody.includes(`/${stem}'`)
      || genericTestBody.includes(stem);
    if (!hasCoverage) {
      const slug = `add-test-${stem}`;
      const title = `为 ${srcRel} 补充单元测试`;
      const brief = [
        `# 为 \`${srcRel}\` 补充单元测试`,
        "",
        `- 源文件：\`${srcRel}\``,
        "- 要求：新增对应测试文件验证核心行为与边界情况，并确保仓库测试通过。",
      ].join("\n");
      pushCandidate("test_gap", slug, title, 75, [srcRel], brief, `${srcRel} 缺少对应的单元测试`);
    }
  }

  // 4. 扫描 docs/*.md 与 README.md 的失效相对链接
  for (const rel of committed) {
    if (!(rel === "README.md" || /^docs\/.*\.md$/.test(rel))) continue;
    const text = readCommittedFileSafe(resolvedRoot, rel);
    if (text === null) continue;
    const dir = path.posix.dirname(rel);
    for (const m of text.matchAll(MD_LINK_RE)) {
      const href = (m[1] ?? "").trim();
      if (!href || href.includes("://") || href.startsWith("#") || href.startsWith("mailto:")) continue;
      const joined = dir === "." ? href : `${dir}/${href}`;
      const resolved = normalizeRelPosix(path.posix.normalize(joined));
      if (resolved && !committedSet.has(resolved) && !committed.some((f) => f.startsWith(`${resolved}/`))) {
        const slug = `sync-docs-${path.posix.basename(rel, ".md")}`;
        const title = `修复文档 ${rel} 中的失效相对引用`;
        const brief = [
          `# 修复 \`${rel}\` 文档引用漂移`,
          "",
          `- 目标文档：\`${rel}\``,
          `- 问题：相对链接 \`${href}\` 指向的路径不在仓库当前提交中。`,
          "- 要求：更新或修正该文档引用路径，使其与当前仓库结构一致。",
        ].join("\n");
        pushCandidate("docs_sync", slug, title, 60, [rel], brief, `${rel} 存在失效链接 ${href}`);
        break;
      }
    }
  }

  // 按 priority 降序、id 升序确定性排序，并对重叠目标文件去重（保留最高优先级）
  rawCandidates.sort((a, b) => (b.priority - a.priority) || cmpCodePoints(a.id, b.id));
  const selected: SelfIterateCandidate[] = [];
  const seenIds = new Set<string>();
  const seenTargets = new Set<string>();
  for (const cand of rawCandidates) {
    if (seenIds.has(cand.id)) continue;
    if (cand.target_files.some((f) => seenTargets.has(f))) continue;
    seenIds.add(cand.id);
    for (const f of cand.target_files) seenTargets.add(f);
    selected.push(cand);
    if (selected.length >= limit) break;
  }
  return selected;
}

/**
 * 校验并标准化外部/模型提出的候选任务，拒绝越界路径、受保护路径、未提交引用或重复目标。
 */
export function validateModelCandidate(
  repoRoot: string,
  input: ModelCandidateInput,
  committedSet: ReadonlySet<string>,
  matchers: ReturnType<typeof loadProtectionMatchers>,
  attemptedIds: ReadonlySet<string>,
  activeTargets: ReadonlySet<string>,
  allowKernelModify: boolean,
  dirtySetArg?: ReadonlySet<string>,
): SelfIterateCandidate | null {
  if (!input || typeof input !== "object") return null;
  const slug = sanitizeSlug(String(input.slug ?? ""));
  const title = String(input.title ?? "").replace(/[\r\n]+/g, " ").trim();
  if (!title || title.length > 120) return null;
  const brief = String(input.brief ?? "").trim();
  if (!brief) return null;
  const tier = input.tier === "L2" ? "L2" : "L1";
  const validCategories: readonly SelfIterateCandidateCategory[] = [
    "test_gap",
    "code_defect",
    "config_drift",
    "docs_sync",
    "improvement",
  ];
  const category = validCategories.includes(input.category) ? input.category : "improvement";
  const targets = Array.isArray(input.target_files) ? input.target_files.map(String) : [];
  const check = isCandidateAllowed(repoRoot, targets, committedSet, matchers);
  if (!check.ok) return null;
  if (hasCommittedSymlinkOrGitlink(repoRoot, check.normalizedTargets)) return null;
  if (check.requiresKernelModify && !allowKernelModify) return null;
  const dirtySet = dirtySetArg ?? listDirtyFiles(repoRoot);
  if (check.normalizedTargets.some((f) => activeTargets.has(f) || isPathDirty(f, dirtySet))) return null;
  if (!briefReferencesCleanCommitted(brief, [...committedSet], committedSet, dirtySet, repoRoot)) return null;
  if (uncommittedReferences(repoRoot, brief).length > 0) return null;
  const id = candidateIdFor(category, check.normalizedTargets, slug);
  if (attemptedIds.has(id)) return null;
  if (typeof input.id === "string" && attemptedIds.has(input.id)) return null;
  return {
    id,
    slug,
    title,
    tier,
    priority: typeof input.priority === "number" && Number.isFinite(input.priority) ? input.priority : 90,
    category,
    target_files: check.normalizedTargets,
    allow_kernel_self_modify: check.requiresKernelModify,
    brief,
    source: input.source === "deterministic_scan" ? "deterministic_scan" : "model_discovery",
    rationale: String(input.rationale ?? "").trim() || "model discovery",
  };
}

function readRecentCommits(repoRoot: string, limit = 10): string[] {
  const proc = dispatcherGit(["log", "-n", String(limit), "--oneline"], repoRoot);
  if (proc.status !== 0) return [];
  return proc.stdout
    .toString("utf8")
    .split(/\r?\n/)
    .map((l) => pyStrip(l))
    .filter(Boolean);
}

/**
 * 发现本轮自我迭代候选任务：结合确定性扫描器与可选模型发现钩子，统一校验与去重。
 */
export async function discoverSelfIterateCandidates(
  ctx: SelfIterateDiscoveryContext,
  modelHook?: ModelDiscoveryHook,
): Promise<SelfIterateCandidate[]> {
  let resolvedRoot = ctx.repoRoot;
  try {
    resolvedRoot = Repo.discover(ctx.repoRoot).root;
  } catch {
    return [];
  }

  const attempted = toSet(ctx.attemptedCandidateIds);
  const activeTargets = collectActiveHubTargetFiles(resolvedRoot);
  for (const t of ctx.activeTargetFiles) activeTargets.add(t);

  const deterministic = scanSelfIterateCandidates(resolvedRoot, {
    limit: ctx.limit,
    tier: ctx.tier,
    attemptedIds: attempted,
    activeTargetFiles: activeTargets,
    includeKernelTargets: ctx.allowKernelModify,
  });

  if (!modelHook) return deterministic;

  const digest: SelfIterateRepoDigest = {
    repoRoot: resolvedRoot,
    baseHead: ctx.baseHead,
    recentCommits: readRecentCommits(resolvedRoot, 10),
    deterministicSignals: deterministic,
    attemptedCandidateIds: [...attempted],
    activeTargetFiles: [...activeTargets],
    priorRounds: ctx.priorRounds,
  };

  let modelRaw: readonly ModelCandidateInput[] = [];
  try {
    modelRaw = await modelHook(digest);
  } catch {
    return deterministic;
  }

  const committed = listCommittedFiles(resolvedRoot);
  const committedSet = new Set(committed);
  const dirtySet = listDirtyFiles(resolvedRoot);
  const matchers = loadProtectionMatchers(resolvedRoot);

  const validatedModel: SelfIterateCandidate[] = [];
  for (const item of modelRaw) {
    const valid = validateModelCandidate(
      resolvedRoot,
      item,
      committedSet,
      matchers,
      attempted,
      activeTargets,
      ctx.allowKernelModify,
      dirtySet,
    );
    if (valid !== null) validatedModel.push(valid);
  }

  const merged = [...validatedModel, ...deterministic];
  merged.sort((a, b) => (b.priority - a.priority) || cmpCodePoints(a.id, b.id));
  const out: SelfIterateCandidate[] = [];
  const seenIds = new Set<string>();
  const seenTargets = new Set<string>();
  for (const cand of merged) {
    if (seenIds.has(cand.id)) continue;
    if (cand.target_files.some((f) => seenTargets.has(f))) continue;
    seenIds.add(cand.id);
    for (const f of cand.target_files) seenTargets.add(f);
    out.push(cand);
    if (out.length >= ctx.limit) break;
  }
  return out;
}
