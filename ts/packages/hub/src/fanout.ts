// T113 C2: 合同交差一阶扇出静态预检（四类规则 + 豁免协议 + AUTO-MUT 导航 + 一审警告）
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { compilePatterns, matches } from "@themis/dispatcher/patterns";
import { readBaseSnapshotText } from "./navigation.ts";
import type { Hub } from "./mailbox.ts";

const LF = "\n";
const CRLF = "\r\n";

/** PS-1: 扇出探针返回对象 */
export interface FanoutProbeResult {
  readonly blockingProblems: string[];
  readonly autoNavItems: PyDict[];
  readonly auditPreWarningsMd: string;
}

/** PS-2: 合同交差一阶扇出静态预检 */
export function runContractFanoutProbe(
  hub: Hub,
  ts: PyDict,
  derived: PyDict,
  surface: PyDict | null,
  output: PyValue,
): FanoutProbeResult {
  // 红线 3: 无 Scope 短路
  if (!(derived instanceof Map) || !(derived.get("scope") instanceof Map)) {
    return { blockingProblems: [], autoNavItems: [], auditPreWarningsMd: "" };
  }
  const scope = derived.get("scope") as Map<string, PyValue>;
  const allowedModifiedFiles = scope.get("allowed_modified_files");
  const allowedNewFiles = scope.get("allowed_new_files");
  const allowedDeletedFiles = scope.get("allowed_deleted_files");
  const modArr: PyValue[] = Array.isArray(allowedModifiedFiles) ? allowedModifiedFiles : [];
  const newArr: PyValue[] = Array.isArray(allowedNewFiles) ? allowedNewFiles : [];
  const delArr: PyValue[] = Array.isArray(allowedDeletedFiles) ? allowedDeletedFiles : [];
  // 红线 3: 空 Scope 短路
  if (modArr.length === 0 && newArr.length === 0 && delArr.length === 0 && surface === null) {
    const outputMap = output instanceof Map ? output : null;
    if (outputMap === null || !outputMap.has("fanout_waivers")) {
      return { blockingProblems: [], autoNavItems: [], auditPreWarningsMd: "" };
    }
  }
  // 解析基线目录
  const baseDir = resolveBaseDir(hub, ts);
  // 解析豁免：若豁免结构本身不合法，直接 fail-closed 返回
  const waivers = parseFanoutWaivers(output);
  if (waivers.problems.length > 0) {
    return { blockingProblems: waivers.problems, autoNavItems: [], auditPreWarningsMd: "" };
  }
  const blockingProblems: string[] = [];
  const validWaivers = waivers.valid;
  // 规则 1a
  if (surface instanceof Map) {
    const items = surface.get("items");
    if (Array.isArray(items)) {
      for (const item of items) {
        if (!(item instanceof Map)) continue;
        const kind = item.get("kind");
        if (kind !== "EXPORT_SYMBOL" && kind !== "TYPE_SHAPE") continue;
        const entryPath = item.get("entry_path");
        if (typeof entryPath !== "string") continue;
        const match = /^ts\/packages\/([^/]+)\/src\/(.+\.ts)$/.exec(entryPath);
        if (!match) continue;
        const pkg = match[1] as string;
        const rel = match[2] as string;
        const pkgJsonPath = `ts/packages/${pkg}/package.json`;
        const pkgJson = readPackageJson(baseDir, pkg, hub, ts);
        if (pkgJson === null) {
          if (!patternMatchesAny(modArr, pkgJsonPath)) {
            const surfaceId = item.get("surface_id") as string;
            blockingProblems.push(`[1a] public_surface ${surfaceId} 的入口 ${entryPath} 未映射到 ts/packages/${pkg}/package.json#exports，且 ts/packages/${pkg}/package.json 不在 allowed_modified_files（规则 1a 不可豁免）`);
          }
          continue;
        }
        const exportsObj = pkgJson.exports;
        if (!isExportMapped(exportsObj, rel)) {
          if (!patternMatchesAny(modArr, pkgJsonPath)) {
            const surfaceId = item.get("surface_id") as string;
            blockingProblems.push(`[1a] public_surface ${surfaceId} 的入口 ${entryPath} 未映射到 ts/packages/${pkg}/package.json#exports，且 ts/packages/${pkg}/package.json 不在 allowed_modified_files（规则 1a 不可豁免）`);
          }
        }
      }
    }
  }
  // 规则 1b
  for (const p of newArr) {
    if (typeof p !== "string") continue;
    if (!p.trim()) continue;
    const m = /^ts\/packages\/([^/]+)\/src\/(.+\.ts)$/.exec(p);
    if (!m) continue;
    if (p.endsWith(".test.ts") || p.endsWith(".spec.ts")) continue;
    const pkg = m[1] as string;
    const pkgJsonPath = `ts/packages/${pkg}/package.json`;
    if (patternMatchesAny(modArr, pkgJsonPath)) continue;
    if (hasWaiver(validWaivers, "INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", p) ||
        hasWaiver(validWaivers, "INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", pkgJsonPath)) {
      continue;
    }
    blockingProblems.push(`[1b] 新增包内模块 ${p} 未映射到 exports，且 ts/packages/${pkg}/package.json 不在 allowed_modified_files（可填 INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT 豁免）`);
  }
  // 规则 2（计算剩余 30 条导航容量，避免 AUTO-MUT-* 挤爆 resolveContractRepoNavigation 上限）
  const remainingAutoNavSlots = computeRemainingAutoNavSlots(ts, output);
  const rule2Result = runRule2(baseDir, modArr, delArr, validWaivers, remainingAutoNavSlots);
  blockingProblems.push(...rule2Result.problems);
  // 规则 3
  const rule3Problems = runRule3(baseDir, modArr, validWaivers);
  blockingProblems.push(...rule3Problems);
  // 规则 4
  const rule4Result = runRule4(baseDir, modArr, newArr, delArr);
  blockingProblems.push(...rule4Result.problems);
  // 组装 auditPreWarningsMd
  const warningSections: string[] = [];
  if (rule4Result.importWarningMd) warningSections.push(rule4Result.importWarningMd);
  if (rule2Result.mutationWarningMd) {
    if (warningSections.length > 0) warningSections.push("");
    warningSections.push(rule2Result.mutationWarningMd);
  }
  const auditPreWarningsMd = warningSections.join(LF);
  return {
    blockingProblems,
    autoNavItems: rule2Result.autoNavItems,
    auditPreWarningsMd,
  };
}

// ===== 辅助函数 =====

function computeRemainingAutoNavSlots(ts: PyDict, output: PyValue): number {
  const planRaw = ts instanceof Map ? ts.get("verified_plan_nav") : undefined;
  const planItems = Array.isArray(planRaw) ? planRaw.filter((item): item is PyDict => item instanceof Map) : [];
  const omitRaw = output instanceof Map ? output.get("omit_plan_nav_ids") : undefined;
  const omitSet = new Set<string>(Array.isArray(omitRaw) ? omitRaw.filter((id): id is string => typeof id === "string") : []);
  const keptPlanCount = planItems.filter((item) => !omitSet.has(String(item.get("nav_id") ?? ""))).length;
  const extraRaw = output instanceof Map ? output.get("extra_navigation") : undefined;
  const extraCount = Array.isArray(extraRaw) ? extraRaw.length : 0;
  return Math.max(0, 30 - (keptPlanCount + extraCount));
}

function resolveBaseDir(hub: Hub, ts: PyDict): string | null {
  const baseHead = ts instanceof Map && typeof ts.get("base_head") === "string" ? (ts.get("base_head") as string) : "";
  if (!baseHead) return null;
  const workspaces = ts instanceof Map ? ts.get("workspaces") : null;
  if (workspaces instanceof Map) {
    const base = workspaces.get("base");
    if (base instanceof Map) {
      const wsPath = base.get("path");
      const wsCommit = base.get("commit");
      if (typeof wsPath === "string" && typeof wsCommit === "string" && wsCommit === baseHead) {
        try {
          if (statSync(wsPath).isDirectory()) return wsPath;
        } catch { /* ignore */ }
      }
    }
  }
  // 次快路径：主仓只读目录（当 git rev-parse HEAD === base_head 时直接读盘）
  if (hub && typeof hub.repo === "string" && existsSync(hub.repo)) {
    try {
      const headRes = spawnSync("git", ["rev-parse", "HEAD"], { cwd: hub.repo, encoding: "utf8", timeout: 5000, windowsHide: true });
      if (headRes.status === 0 && headRes.stdout.trim() === baseHead) {
        return hub.repo;
      }
    } catch { /* ignore */ }
  }
  return null;
}

interface PkgJsonData {
  readonly exports: unknown;
}

function readPackageJson(baseDir: string | null, pkg: string, hub: Hub, ts: PyDict): PkgJsonData | null {
  let text: string | null = null;
  if (baseDir !== null) {
    const fullPath = join(baseDir, "ts", "packages", pkg, "package.json");
    try {
      text = readFileSync(fullPath, "utf8");
    } catch { /* not found */ }
  } else {
    text = readBaseSnapshotText(hub, ts, `ts/packages/${pkg}/package.json`);
  }
  if (text === null) return null;
  try {
    const obj = JSON.parse(text) as { exports?: unknown };
    return { exports: obj.exports };
  } catch {
    return null;
  }
}

function isExportMapped(exportsObj: unknown, rel: string): boolean {
  if (exportsObj === null || exportsObj === undefined) return false;
  const target = `./src/${rel}`;
  return checkExportValue(exportsObj, target);
}

function checkExportValue(val: unknown, target: string): boolean {
  if (typeof val === "string") {
    if (val === target) return true;
    if (val.startsWith("./src/") && val.includes("*")) {
      return matchGlobExport(val, target);
    }
    return false;
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      if (checkExportValue(item, target)) return true;
    }
    return false;
  }
  if (typeof val === "object" && val !== null) {
    for (const v of Object.values(val as Record<string, unknown>)) {
      if (checkExportValue(v, target)) return true;
    }
    return false;
  }
  return false;
}

function matchGlobExport(pattern: string, target: string): boolean {
  const starIdx = pattern.indexOf("*");
  if (starIdx === -1) return pattern === target;
  const prefix = pattern.slice(0, starIdx);
  const suffix = pattern.slice(starIdx + 1);
  if (!target.startsWith(prefix)) return false;
  if (suffix.length === 0) return true;
  if (!target.endsWith(suffix)) return false;
  const middle = target.slice(prefix.length, target.length - suffix.length);
  return middle.length > 0;
}

function patternMatchesAny(patterns: PyValue[], path: string): boolean {
  const strPatterns: string[] = [];
  for (const p of patterns) {
    if (typeof p === "string") strPatterns.push(p);
  }
  if (strPatterns.length === 0) return false;
  const compiled = compilePatterns(strPatterns);
  return matches(compiled, path);
}

interface WaiverParseResult {
  readonly problems: string[];
  readonly valid: ValidWaiver[];
}

interface ValidWaiver {
  readonly rule_id: string;
  readonly target_path: string;
  readonly reason: string;
}

function parseFanoutWaivers(output: PyValue): WaiverParseResult {
  const problems: string[] = [];
  const valid: ValidWaiver[] = [];
  if (!(output instanceof Map)) return { problems, valid };
  if (!output.has("fanout_waivers")) return { problems, valid };
  const raw = output.get("fanout_waivers");
  if (raw === undefined) return { problems, valid };
  if (!Array.isArray(raw)) {
    problems.push("fanout_waivers 必须是数组");
    return { problems, valid };
  }
  const validRuleIds = new Set(["INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", "PRESERVE_MUTATION_SPEC_ANCHORS", "SCHEMA_META_ONLY_NO_CONSUMER_CHANGE"]);
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!(item instanceof Map)) {
      problems.push(`fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）`);
      continue;
    }
    const keys = [...item.keys()];
    if (keys.length !== 3 || !item.has("rule_id") || !item.has("target_path") || !item.has("reason")) {
      problems.push(`fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）`);
      continue;
    }
    const ruleId = item.get("rule_id");
    const targetPath = item.get("target_path");
    const reason = item.get("reason");
    if (typeof ruleId !== "string" || !validRuleIds.has(ruleId)) {
      problems.push(`fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）`);
      continue;
    }
    if (typeof targetPath !== "string" || targetPath.length === 0 || [...targetPath].length > 260) {
      problems.push(`fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）`);
      continue;
    }
    if (typeof reason !== "string") {
      problems.push(`fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）`);
      continue;
    }
    const reasonCodePoints = [...reason].length;
    if (reasonCodePoints < 8 || reasonCodePoints > 240) {
      problems.push(`fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）`);
      continue;
    }
    valid.push({ rule_id: ruleId, target_path: targetPath, reason });
  }
  return { problems, valid };
}

function hasWaiver(waivers: ValidWaiver[], ruleId: string, targetPath: string): boolean {
  return waivers.some((w) => w.rule_id === ruleId && w.target_path === targetPath);
}

// ===== 规则 2: 活跃变异锚点 =====

interface Rule2Result {
  readonly problems: string[];
  readonly autoNavItems: PyDict[];
  readonly mutationWarningMd: string;
}

function runRule2(
  baseDir: string | null,
  modArr: PyValue[],
  delArr: PyValue[],
  waivers: ValidWaiver[],
  maxAutoNavItems: number,
): Rule2Result {
  const problems: string[] = [];
  const autoNavItems: PyDict[] = [];
  let mutationWarningMd = "";
  const allPatterns: string[] = [];
  for (const p of modArr) if (typeof p === "string") allPatterns.push(p);
  for (const p of delArr) if (typeof p === "string") allPatterns.push(p);
  if (allPatterns.length === 0) return { problems, autoNavItems, mutationWarningMd };
  if (baseDir === null) return { problems, autoNavItems, mutationWarningMd };
  const baselineFiles = collectBaselineTsFiles(baseDir, "ts/packages");
  if (baselineFiles.length === 0) return { problems, autoNavItems, mutationWarningMd };
  const targetSet2 = new Set<string>();
  const compiled = compilePatterns(allPatterns);
  for (const f of baselineFiles) {
    if (matches(compiled, f)) targetSet2.add(f);
  }
  if (targetSet2.size === 0) return { problems, autoNavItems, mutationWarningMd };
  const retiredSet = readRetiredSet(baseDir);
  const mutationsDir = join(baseDir, "ts", "mutations");
  let specNames: string[] = [];
  try {
    specNames = readdirSync(mutationsDir).filter((n) => n.endsWith(".ts.json")).sort();
  } catch { return { problems, autoNavItems, mutationWarningMd }; }
  interface AnchorInfo {
    readonly specName: string;
    readonly specPath: string;
    readonly startLine: number;
    readonly endLine: number;
    readonly oldText: string;
    readonly specInScope: boolean;
  }
  const fileAnchors = new Map<string, AnchorInfo[]>();
  const specInScope = new Set<string>();
  const compiledMod = compilePatterns(modArr.filter((p): p is string => typeof p === "string"));
  for (const name of specNames) {
    if (retiredSet.has(name)) continue;
    const specRelPath = `ts/mutations/${name}`;
    if (matches(compiledMod, specRelPath)) {
      specInScope.add(name);
    }
  }
  const fileTextCache = new Map<string, string | null>();
  for (const name of specNames) {
    if (retiredSet.has(name)) continue;
    const specPath = join(mutationsDir, name);
    let specText: string;
    try {
      specText = readFileSync(specPath, "utf8");
    } catch { continue; }
    let spec: { mutations: Array<{ name: string; file: string; old: string; count?: number }> };
    try {
      spec = JSON.parse(specText);
    } catch { continue; }
    if (!spec || !Array.isArray(spec.mutations)) continue;
    for (const mut of spec.mutations) {
      if (typeof mut.old !== "string" || mut.old.length === 0) continue;
      if (typeof mut.file !== "string") continue;
      if (!targetSet2.has(mut.file)) continue;
      let baseText: string | null;
      if (fileTextCache.has(mut.file)) {
        baseText = fileTextCache.get(mut.file) ?? null;
      } else {
        baseText = readBaselineFile(baseDir, mut.file);
        fileTextCache.set(mut.file, baseText);
      }
      if (baseText === null) continue;
      const normalizedOld = mut.old.split(CRLF).join(LF);
      const normalizedBase = baseText.split(CRLF).join(LF);
      const idx = normalizedBase.indexOf(normalizedOld);
      if (idx === -1) continue;
      const before = normalizedBase.slice(0, idx);
      const startLine = 1 + (before.match(/\n/g) || []).length;
      const endLine = startLine + (normalizedOld.match(/\n/g) || []).length;
      const specRelPath = `ts/mutations/${name}`;
      const isInScope = specInScope.has(name);
      if (!fileAnchors.has(mut.file)) fileAnchors.set(mut.file, []);
      fileAnchors.get(mut.file)!.push({
        specName: name,
        specPath: specRelPath,
        startLine,
        endLine,
        oldText: normalizedOld,
        specInScope: isInScope,
      });
    }
  }
  const waivedFiles = new Map<string, AnchorInfo[]>();
  const fileBlocking = new Map<string, { specs: string[]; count: number }>();
  for (const [file, anchors] of fileAnchors) {
    const unwaivedSpecs = new Set<string>();
    const unwaivedCount: Record<string, number> = {};
    const waivedAnchors: AnchorInfo[] = [];
    for (const a of anchors) {
      if (a.specInScope) continue;
      if (hasWaiver(waivers, "PRESERVE_MUTATION_SPEC_ANCHORS", file) ||
          hasWaiver(waivers, "PRESERVE_MUTATION_SPEC_ANCHORS", a.specPath)) {
        waivedAnchors.push(a);
      } else {
        unwaivedSpecs.add(a.specName);
        unwaivedCount[a.specName] = (unwaivedCount[a.specName] || 0) + 1;
      }
    }
    if (unwaivedSpecs.size > 0) {
      const specPaths = [...unwaivedSpecs].map((n) => `ts/mutations/${n}`).sort();
      let total = 0;
      for (const n of unwaivedSpecs) total += unwaivedCount[n]!;
      fileBlocking.set(file, { specs: specPaths, count: total });
    }
    if (waivedAnchors.length > 0 && unwaivedSpecs.size === 0) {
      waivedFiles.set(file, waivedAnchors);
    }
  }
  const blockedFiles = [...fileBlocking.keys()].sort();
  for (const file of blockedFiles) {
    const info = fileBlocking.get(file)!;
    problems.push(`[2] ${file} 命中活跃变异清单 ${info.specs.join("、")}（共 ${info.count} 条活跃锚点），但对应 ts/mutations/<spec>.ts.json 不在 allowed_modified_files（可填 PRESERVE_MUTATION_SPEC_ANCHORS 豁免）`);
  }
  const waivedFileList = [...waivedFiles.keys()].sort();
  for (let i = 0; i < waivedFileList.length && autoNavItems.length < maxAutoNavItems; i++) {
    const file = waivedFileList[i] as string;
    const anchors = waivedFiles.get(file)!;
    const sortedAnchors = [...anchors].sort((a, b) => {
      if (a.specName !== b.specName) return a.specName < b.specName ? -1 : 1;
      return 0;
    });
    const minStart = Math.min(...anchors.map((a) => a.startLine));
    const maxEnd = Math.max(...anchors.map((a) => a.endLine));
    const firstAnchor = sortedAnchors[0]!;
    const firstNonEmptyLine = firstAnchor.oldText.split(LF).find((l) => l.trim().length > 0) ?? "";
    const anchorPreview = [...firstNonEmptyLine.trim()].slice(0, 80).join("");
    const specNamesForNote = [...new Set(anchors.map((a) => a.specName))].sort();
    const specsStr = specNamesForNote.map((n) => `ts/mutations/${n}`).join("、");
    let note = `禁扰内核自测变异锚点（来自 ${specsStr}）：保持 L${minStart}-L${maxEnd} 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红`;
    const noteCodePoints = [...note].length;
    if (noteCodePoints > 240) {
      note = [...note].slice(0, 240).join("");
    }
    const navItem = new Map<string, PyValue>([
      ["nav_id", `AUTO-MUT-${i + 1}`],
      ["kind", "PITFALL_OR_INVARIANT"],
      ["file", file],
      ["start_line", BigInt(minStart)],
      ["end_line", BigInt(maxEnd)],
      ["anchor_preview", anchorPreview],
      ["note", note],
    ]);
    autoNavItems.push(navItem);
  }
  const inScopeSpecs = [...specInScope].sort();
  if (inScopeSpecs.length > 0) {
    const lines = ["## 变异清单修改提醒（内核静态扫描，供一审复核）", ""];
    const listed = inScopeSpecs.slice(0, 15);
    for (const name of listed) {
      lines.push(`- 修改了 ts/mutations/${name}：请一审重点核查候选没有借机删除、放宽或弱化变异断言与条目`);
    }
    if (inScopeSpecs.length > 15) {
      lines.push(`- （其余 ${inScopeSpecs.length - 15} 份活跃清单同样在 Scope 内）`);
    }
    mutationWarningMd = lines.join(LF);
  }
  return { problems, autoNavItems, mutationWarningMd };
}

function collectBaselineTsFiles(baseDir: string, relDir: string): string[] {
  const fullDir = join(baseDir, relDir);
  const results: string[] = [];
  try {
    walkDir(fullDir, relDir, results);
  } catch { /* ignore */ }
  return results;
}

function walkDir(fullDir: string, relDir: string, results: string[]): void {
  const entries = readdirSync(fullDir, { withFileTypes: true });
  for (const entry of entries) {
    const childFull = join(fullDir, entry.name);
    const childRel = `${relDir}/${entry.name}`;
    if (entry.isDirectory()) {
      walkDir(childFull, childRel, results);
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(childRel);
    }
  }
}

function readRetiredSet(baseDir: string): Set<string> {
  const filePath = join(baseDir, "ts", "packages", "contracts", "test", "mutation-specs.test.ts");
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch { return new Set(); }
  const startMarker = "const RETIRED_PRE_CUTOVER_SPECS = new Set([";
  const startIdx = text.indexOf(startMarker);
  if (startIdx === -1) return new Set();
  const endIdx = text.indexOf("]);", startIdx);
  if (endIdx === -1) return new Set();
  const block = text.slice(startIdx + startMarker.length, endIdx);
  const results = new Set<string>();
  const re = /["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    results.add(m[1] as string);
  }
  return results;
}

function readBaselineFile(baseDir: string, relPath: string): string | null {
  const fullPath = join(baseDir, relPath);
  try {
    return readFileSync(fullPath, "utf8");
  } catch { return null; }
}

// ===== 规则 3: Schema 消费端 =====

function runRule3(baseDir: string | null, modArr: PyValue[], waivers: ValidWaiver[]): string[] {
  const problems: string[] = [];
  const modPatterns = modArr.filter((p): p is string => typeof p === "string");
  if (modPatterns.length === 0) return problems;
  const compiled = compilePatterns(modPatterns);
  const schemaPaths: string[] = [];
  if (baseDir !== null) {
    const schemaDir = join(baseDir, "scripts", "hub", "schemas");
    try {
      const files = readdirSync(schemaDir).filter((f) => f.endsWith(".json"));
      for (const f of files) {
        const rel = `scripts/hub/schemas/${f}`;
        if (matches(compiled, rel)) schemaPaths.push(rel);
      }
    } catch { /* ignore */ }
  } else {
    for (const p of modPatterns) {
      if (/^scripts\/hub\/schemas\/[^/]+\.json$/.test(p)) schemaPaths.push(p);
    }
  }
  schemaPaths.sort();
  const adjudicatorInScope = matches(compiled, "ts/packages/broker/src/adjudicator.ts");
  const turnInScope = matches(compiled, "ts/packages/hub/src/turn.ts");
  for (const schemaPath of schemaPaths) {
    if (adjudicatorInScope || turnInScope) continue;
    if (hasWaiver(waivers, "SCHEMA_META_ONLY_NO_CONSUMER_CHANGE", schemaPath)) continue;
    problems.push(`[3] 修改 ${schemaPath} 但 ts/packages/broker/src/adjudicator.ts 与 ts/packages/hub/src/turn.ts 均不在 allowed_modified_files（可填 SCHEMA_META_ONLY_NO_CONSUMER_CHANGE 豁免）`);
  }
  return problems;
}

// ===== 规则 4: 静态反向 import 扫描 =====

interface Rule4Result {
  readonly problems: string[];
  readonly importWarningMd: string;
}

function runRule4(
  baseDir: string | null,
  modArr: PyValue[],
  newArr: PyValue[],
  delArr: PyValue[],
): Rule4Result {
  const problems: string[] = [];
  let importWarningMd = "";
  if (baseDir === null) return { problems, importWarningMd };
  const modPatterns = modArr.filter((p): p is string => typeof p === "string");
  const newPatterns = newArr.filter((p): p is string => typeof p === "string");
  const delPatterns = delArr.filter((p): p is string => typeof p === "string");
  const allPatterns = [...modPatterns, ...newPatterns, ...delPatterns];
  if (allPatterns.length === 0) return { problems, importWarningMd };
  const compiledAll = compilePatterns(allPatterns);
  const compiledMod = compilePatterns(modPatterns);
  const compiledDel = compilePatterns(delPatterns);
  const allSrcFiles: string[] = [];
  const pkgsDir = join(baseDir, "ts", "packages");
  try {
    const pkgs = readdirSync(pkgsDir, { withFileTypes: true });
    for (const pkg of pkgs) {
      if (!pkg.isDirectory()) continue;
      const srcDir = join(pkgsDir, pkg.name, "src");
      try {
        walkSrcDir(srcDir, `ts/packages/${pkg.name}/src`, allSrcFiles);
      } catch { /* ignore */ }
    }
  } catch { return { problems, importWarningMd }; }
  const modTargets = new Set<string>();
  const delTargets = new Set<string>();
  for (const f of allSrcFiles) {
    if (f.endsWith(".test.ts") || f.endsWith(".spec.ts")) continue;
    const isDel = matches(compiledDel, f);
    const isMod = matches(compiledMod, f);
    if (isDel) {
      delTargets.add(f);
    } else if (isMod) {
      modTargets.add(f);
    }
  }
  if (modTargets.size === 0 && delTargets.size === 0) return { problems, importWarningMd };
  interface ImportRef {
    readonly caller: string;
    readonly line: number;
    readonly symbols: string;
    readonly target: string;
  }
  const allRefs: ImportRef[] = [];
  const fileTextCache = new Map<string, string | null>();
  for (const srcFile of allSrcFiles) {
    if (srcFile.endsWith(".test.ts") || srcFile.endsWith(".spec.ts")) continue;
    let text: string | null;
    if (fileTextCache.has(srcFile)) {
      text = fileTextCache.get(srcFile) ?? null;
    } else {
      text = readBaselineFile(baseDir, srcFile);
      fileTextCache.set(srcFile, text);
    }
    if (text === null) continue;
    const refs = extractStaticImports(text, srcFile, baseDir);
    allRefs.push(...refs);
  }
  const isExternal = (caller: string, target: string): boolean => {
    if (caller === target) return false;
    if (matches(compiledAll, caller)) return false;
    return true;
  };
  const delTargetList = [...delTargets].sort();
  for (const target of delTargetList) {
    const externalRefs = allRefs
      .filter((r) => r.target === target && isExternal(r.caller, target))
      .sort((a, b) => a.caller < b.caller ? -1 : a.caller > b.caller ? 1 : a.line - b.line);
    if (externalRefs.length === 0) continue;
    const entries = externalRefs.slice(0, 15).map((r) => `${r.caller}:L${r.line} → ${r.symbols}`);
    const more = externalRefs.length > 15 ? `（其余 ${externalRefs.length - 15} 处省略）` : "";
    problems.push(`[4] 删除 ${target} 但范围外静态调用方仍导入它：${entries.join("、")}${more}`);
  }
  const modWarningEntries: string[] = [];
  const modTargetList = [...modTargets].sort();
  for (const target of modTargetList) {
    const externalRefs = allRefs
      .filter((r) => r.target === target && isExternal(r.caller, target))
      .sort((a, b) => a.caller < b.caller ? -1 : a.caller > b.caller ? 1 : a.line - b.line);
    for (const r of externalRefs) {
      modWarningEntries.push(`- \`${r.caller}\`:L${r.line} → ${r.symbols}`);
    }
  }
  if (modWarningEntries.length > 0) {
    const lines = ["## 一阶反向引用扇出核查清单（内核静态扫描，供一审复核兼容性）", ""];
    const listed = modWarningEntries.slice(0, 15);
    lines.push(...listed);
    if (modWarningEntries.length > 15) {
      lines.push(`- （其余 ${modWarningEntries.length - 15} 处省略）`);
    }
    importWarningMd = lines.join(LF);
  }
  return { problems, importWarningMd };
}

function walkSrcDir(dir: string, relPrefix: string, results: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const childFull = join(dir, entry.name);
    const childRel = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      walkSrcDir(childFull, childRel, results);
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(childRel);
    }
  }
}

function extractStaticImports(text: string, callerFile: string, baseDir: string): Array<{ caller: string; line: number; symbols: string; target: string }> {
  const results: Array<{ caller: string; line: number; symbols: string; target: string }> = [];
  const stripped = stripComments(text);
  const normalized = stripped.split(CRLF).join(LF);
  const importRe = /(?:^|[;\n])[ \t]*((?:import|export)\b[^"';]*?\bfrom\s+["']([^"']+)["']|import\s+["']([^"']+)["'])/gm;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(normalized)) !== null) {
    const stmt = m[1] ?? "";
    const spec = m[2] ?? m[3];
    if (!spec) continue;
    const stmtOffset = m.index + m[0].indexOf(stmt);
    const before = normalized.slice(0, stmtOffset);
    const line = 1 + (before.match(/\n/g) || []).length;
    const symbols = extractSymbols(stmt, spec);
    const target = resolveImportSpec(spec, callerFile, baseDir);
    if (target === null) continue;
    results.push({ caller: callerFile, line, symbols, target });
  }
  return results;
}

function stripComments(text: string): string {
  let result = "";
  let i = 0;
  const len = text.length;
  while (i < len) {
    const ch = text[i] as string;
    const next = i + 1 < len ? text[i + 1] as string : "";
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      result += ch;
      i++;
      while (i < len) {
        const c = text[i] as string;
        result += c;
        if (c === "\\" && i + 1 < len) {
          i++;
          result += text[i] as string;
        } else if (c === quote) {
          break;
        }
        i++;
      }
      i++;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < len && text[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len) {
        if (text[i] === "*" && i + 1 < len && text[i + 1] === "/") {
          i += 2;
          break;
        }
        if (text[i] === "\n") result += "\n";
        else result += " ";
        i++;
      }
      continue;
    }
    result += ch;
    i++;
  }
  return result;
}

function extractSymbols(stmt: string, spec: string): string {
  if (/^\s*import\s+["']/.test(stmt)) return spec;
  const symbols: string[] = [];
  const braceMatch = /\{([^}]+)\}/.exec(stmt);
  if (braceMatch) {
    const inner = braceMatch[1] as string;
    const parts = inner.split(",").map((s) => s.trim()).filter(Boolean);
    for (const rawPart of parts) {
      const part = rawPart.replace(/^type\s+/u, "");
      const asMatch = /^([A-Za-z_$][A-Za-z0-9_$]*)\s+as\s+/.exec(part);
      if (asMatch) {
        symbols.push(asMatch[1] as string);
      } else {
        const name = /^([A-Za-z_$][A-Za-z0-9_$]*)/.exec(part);
        if (name) symbols.push(name[1] as string);
      }
    }
  }
  if (/\*\s+as\s+/.test(stmt) || /\bexport\s+\*\s+from\b/.test(stmt)) {
    symbols.push("*");
  }
  const importDefaultRe = /\bimport\s+(?:type\s+)?([A-Za-z_$][A-Za-z0-9_$]*)\s*(?:,|\{|\*|\bfrom\b)/.exec(stmt);
  if (importDefaultRe) {
    const name = importDefaultRe[1] as string;
    if (name !== "type" && name !== "from") {
      symbols.unshift("default");
    }
  }
  if (symbols.length === 0) return spec;
  return [...new Set(symbols)].join(", ");
}

function resolveImportSpec(spec: string, callerFile: string, baseDir: string): string | null {
  if (spec.startsWith("node:")) return null;
  if (!spec.startsWith("./") && !spec.startsWith("../") && !spec.startsWith("@themis/")) return null;
  if (spec.startsWith("./") || spec.startsWith("../")) {
    const callerDir = callerFile.replace(/\/[^/]+$/, "");
    const parts = `${callerDir}/${spec}`.split("/");
    const resolved: string[] = [];
    for (const p of parts) {
      if (p === "." || p === "") continue;
      if (p === "..") { resolved.pop(); continue; }
      resolved.push(p);
    }
    let result = resolved.join("/");
    if (result.endsWith(".js") || result.endsWith(".mjs")) {
      const tsCandidate = result.replace(/\.(?:m?js)$/u, ".ts");
      if (existsSync(join(baseDir, ...tsCandidate.split("/")))) result = tsCandidate;
    } else if (!result.endsWith(".ts") && !result.endsWith(".tsx")) {
      result += ".ts";
    }
    if (!result.startsWith("ts/packages/")) return null;
    return result;
  }
  const themisMatch = /^@themis\/([^/]+)\/(.+)$/.exec(spec);
  if (!themisMatch) return null;
  const pkg = themisMatch[1] as string;
  const subpath = themisMatch[2] as string;
  const pkgJsonPath = join(baseDir, "ts", "packages", pkg, "package.json");
  let pkgText: string;
  try {
    pkgText = readFileSync(pkgJsonPath, "utf8");
  } catch { return null; }
  let pkgJson: { exports?: Record<string, unknown> };
  try {
    pkgJson = JSON.parse(pkgText);
  } catch { return null; }
  if (!pkgJson.exports) return null;
  const key = `./${subpath}`;
  const resolved = resolveExportsKey(pkgJson.exports, key);
  if (resolved === null) return null;
  const rel = resolved.replace(/^\.\//, "");
  return `ts/packages/${pkg}/${rel}`;
}

function resolveExportsKey(exports: Record<string, unknown>, key: string): string | null {
  if (key in exports) {
    const val = exports[key];
    return extractStringValue(val);
  }
  for (const [k, v] of Object.entries(exports)) {
    if (k.includes("*")) {
      const starIdx = k.indexOf("*");
      const prefix = k.slice(0, starIdx);
      const suffix = k.slice(starIdx + 1);
      if (key.startsWith(prefix) && key.endsWith(suffix)) {
        const middle = key.slice(prefix.length, key.length - suffix.length);
        const strVal = extractStringValue(v);
        if (strVal !== null && strVal.includes("*")) {
          return strVal.replace("*", middle);
        }
        return strVal;
      }
    }
  }
  return null;
}

function extractStringValue(val: unknown): string | null {
  if (typeof val === "string") return val;
  if (Array.isArray(val)) {
    for (const item of val) {
      const r = extractStringValue(item);
      if (r !== null) return r;
    }
    return null;
  }
  if (typeof val === "object" && val !== null) {
    for (const v of Object.values(val as Record<string, unknown>)) {
      const r = extractStringValue(v);
      if (r !== null) return r;
    }
    return null;
  }
  return null;
}
