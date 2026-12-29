import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { firstLinkComponent } from "@themis/base/pypath";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { codePoints } from "@themis/base/pyre";
import { latestChecks } from "./exec.ts";
import { parseCandidatePatchForQuota } from "./mutation-quota.ts";
import { readGitBlobText } from "./normative.ts";
import type { Hub } from "./mailbox.ts";

export interface AuditedDodEntry {
  readonly dodId: string;
  readonly contractText: string;
  readonly contractEvidence: string;
  readonly isMetadataDod: boolean;
  readonly reportedStatus: string;
  readonly implLocation: string;
  readonly implFile: string | null;
  readonly implStartLine: number | null;
  readonly implEndLine: number | null;
  readonly implSymbol: string | null;
  readonly implInCandidateDiff: boolean;
  readonly testName: string;
  readonly testFile: string | null;
  readonly checkIds: string[];
  readonly passedCheckIds: string[];
  readonly failedOrMissingCheckIds: string[];
  readonly localResult: string;
  readonly warnings: string[];
}

export interface DodEvidenceAuditResult {
  readonly hasStructuredEvidence: boolean;
  readonly entries: AuditedDodEntry[];
  readonly warnings: string[];
  readonly unfinishedDodMap: PyDict;
}

type Obj = Map<unknown, unknown> | Record<string, unknown>;
interface ContractDod { id: string; text: string; evidence: string; metadata: boolean }
interface ReportEntry { id: string; value: Obj }
interface ReadFile { path: string; text: string; exists: boolean; refused: boolean }
interface TreeSource { available: boolean; workspace: string | null; sha: string | null; repo: string }

function isObject(value: unknown): value is Obj {
  return value instanceof Map || (value !== null && typeof value === "object" && !Array.isArray(value));
}

function has(obj: Obj, key: string): boolean {
  return obj instanceof Map ? obj.has(key) : Object.prototype.hasOwnProperty.call(obj, key);
}

function get(obj: Obj, key: string): unknown {
  return obj instanceof Map ? obj.get(key) : obj[key];
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function head(text: string, count: number): string {
  return codePoints(text).slice(0, count).join("");
}

function statusOf(value: unknown): string {
  const status = str(value).trim().toLowerCase();
  return status === "done" || status === "not_done" || status === "blocked" ? status : "not_done";
}

function readJson(path: string): unknown {
  try {
    const text = readFileSync(path, "utf8");
    return text ? loads(text) : null;
  } catch {
    return null;
  }
}

function readObject(path: string): Obj | null {
  const value = readJson(path);
  return isObject(value) ? value : null;
}

function safeNorm(raw: string): string | null {
  let path = raw.trim().replaceAll("\\", "/");
  while (path.startsWith("./")) path = path.slice(2);
  if (!path || path.startsWith("/") || /^[A-Za-z]:/u.test(path) || path.includes("\0") || path.split("/").includes("..")) return null;
  return path;
}

function candidates(raw: string): string[] {
  const path = safeNorm(raw);
  if (path === null) return [];
  return path.startsWith("src/") ? [path, path.slice(4)] : [path];
}

function contractDods(hub: Pick<Hub, "repo">, ts: PyDict, runDir: string): ContractDod[] {
  let raw: unknown;
  const contract = ts.get("contract");
  const key = contract instanceof Map ? contract.get("key") : null;
  if (typeof key === "string" && key.trim()) {
    const path = join(hub.repo, ".agent", "plans", `${key}.json`);
    try {
      if (statSync(path).isFile()) raw = readJson(path);
    } catch {
      raw = null;
    }
  }
  if (!isObject(raw)) raw = readObject(join(runDir, "contract.json"));
  const list = isObject(raw) ? get(raw, "definition_of_done") : null;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: ContractDod[] = [];
  for (const item of list) {
    if (!isObject(item)) continue;
    const id = str(get(item, "id")).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const evidence = get(item, "evidence");
    const tokens = typeof evidence === "string" ? [evidence.trim()].filter(Boolean)
      : Array.isArray(evidence) ? evidence.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean) : [];
    out.push({ id, text: str(get(item, "text")), evidence: tokens.join(", "),
      metadata: tokens.length > 0 && tokens.every((x) => x.toLowerCase() === "scope" || x.toLowerCase() === "review") });
  }
  return out;
}

function reportEntries(report: Obj): { structured: boolean; entries: ReportEntry[] } {
  const dem = get(report, "dod_evidence_map");
  let values: unknown[] | null = null;
  let structured = false;
  if (dem instanceof Map) {
    structured = true;
    values = [...dem.entries()];
  } else if (Array.isArray(dem)) {
    structured = dem.every(isObject);
    values = dem;
  } else if (isObject(dem)) {
    structured = true;
    values = Object.entries(dem);
  }
  const dod = get(report, "dod");
  if (values === null && Array.isArray(dod) && dod.some((item) => isObject(item) && ["impl_location", "test_name", "check_ids"].some((key) => has(item, key)))) {
    structured = true;
    values = dod;
  }
  const out: ReportEntry[] = [];
  const seen = new Set<string>();
  for (const item of values ?? []) {
    let id: string;
    let value: Obj;
    if (Array.isArray(item) && item.length === 2 && typeof item[0] === "string") {
      value = isObject(item[1]) ? item[1] as Obj : new Map();
      const explicitId = str(get(value, "dod_id")).trim() || str(get(value, "id")).trim();
      id = explicitId || item[0].trim();
    } else if (isObject(item)) {
      value = item;
      id = str(get(value, "dod_id")).trim() || str(get(value, "id")).trim();
    } else {
      continue;
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, value });
  }
  return { structured, entries: out };
}

function parseImpl(location: string): { path: string; start: number | null; end: number | null; symbol: string | null } {
  let rest = location.trim();
  let symbol: string | null = null;
  const hash = rest.indexOf("#");
  if (hash >= 0) {
    symbol = rest.slice(hash + 1).trim() || null;
    rest = rest.slice(0, hash);
  }
  const match = /^(.*):([Ll]?-?\d+)(?:-([Ll]?-?\d+))?$/u.exec(rest);
  if (!match) return { path: rest, start: null, end: null, symbol };
  const number = (value: string): number | null => {
    const n = Number.parseInt(value.replace(/^[Ll]/u, ""), 10);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  const start = number(match[2] ?? "");
  const end = match[3] === undefined ? null : number(match[3]);
  if (start === null || (match[3] !== undefined && end === null)) {
    return { path: match[1] ?? "", start: null, end: null, symbol };
  }
  return { path: match[1] ?? "", start, end, symbol };
}

function checkIdsOf(value: unknown): string[] {
  const values = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of values) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function totalLines(text: string): number {
  if (text === "") return 0;
  const lines = text.split(/\r?\n/u);
  if (lines.at(-1) === "") lines.pop();
  return lines.length;
}

function treeSource(hub: Pick<Hub, "repo">, ts: PyDict, runDir: string, postWorkspacePath?: string | null): TreeSource {
  if (typeof postWorkspacePath === "string" && postWorkspacePath.trim()) return { available: true, workspace: postWorkspacePath, sha: null, repo: hub.repo };
  const candidate = readObject(join(runDir, "candidate.json"));
  const tree = candidate === null ? null : str(get(candidate, "tree")).trim();
  const sha = tree || (typeof ts.get("base_head") === "string" ? str(ts.get("base_head")).trim() : "");
  return { available: Boolean(sha), workspace: null, sha: sha || null, repo: hub.repo };
}

function readCandidate(tree: TreeSource, paths: readonly string[]): ReadFile {
  const path = paths.at(-1) ?? "";
  if (paths.length === 0) return { path, text: "", exists: false, refused: true };
  for (const candidate of paths) {
    if (tree.workspace !== null) {
      try {
        if (firstLinkComponent(tree.workspace, candidate) !== null) return { path, text: "", exists: false, refused: true };
        if (!statSync(join(tree.workspace, candidate)).isFile()) continue;
        return { path: candidate, text: readFileSync(join(tree.workspace, candidate), "utf8"), exists: true, refused: false };
      } catch {
        try {
          if (firstLinkComponent(tree.workspace, candidate) !== null) return { path, text: "", exists: false, refused: true };
        } catch {
          return { path, text: "", exists: false, refused: true };
        }
      }
    } else if (tree.sha !== null) {
      const text = readGitBlobText(tree.repo, tree.sha, candidate);
      if (text !== null) return { path: candidate, text, exists: true, refused: false };
    }
  }
  return { path, text: "", exists: false, refused: false };
}

function unfinishedEntry(dod: ContractDod | undefined, status: string, impl: string, test: string, failed: string[], local: string, warnings: string[]): PyDict {
  return new Map<string, PyValue>([
    ["status", status], ["contract_text", head(dod?.text ?? "", 160)], ["impl_location", impl], ["test_name", test],
    ["failed_checks", failed], ["local_result", head(local, 180)], ["warnings", warnings],
  ]);
}

export function auditDodEvidenceMap(
  hub: Pick<Hub, "repo">,
  ts: PyDict,
  runDir: string,
  postWorkspacePath?: string | null,
): DodEvidenceAuditResult {
  const report = readObject(join(runDir, "executor-report.json")) ?? new Map();
  const dods = contractDods(hub, ts, runDir);
  const reportIndex = reportEntries(report);
  const unfinishedDodMap: PyDict = new Map();
  if (!reportIndex.structured) {
    const byId = new Map(dods.map((d) => [d.id, d]));
    const oldDod = get(report, "dod");
    if (Array.isArray(oldDod)) {
      for (const item of oldDod) {
        if (!isObject(item)) continue;
        const id = str(get(item, "id")).trim();
        const status = statusOf(get(item, "status"));
        if (id && status !== "done") unfinishedDodMap.set(id, unfinishedEntry(byId.get(id), status,
          str(get(item, "impl_location")), str(get(item, "test_name")), [], str(get(item, "local_result")), []));
      }
    }
    return { hasStructuredEvidence: false, entries: [], warnings: [], unfinishedDodMap };
  }

  const scope = readObject(join(runDir, "scope.json"));
  const scopeFiles = scope === null ? null : get(scope, "files");
  const deletedPaths = new Set<string>();
  if (Array.isArray(scopeFiles)) {
    for (const file of scopeFiles) {
      if (!isObject(file) || get(file, "status") !== "D") continue;
      for (const path of candidates(str(get(file, "path")))) deletedPaths.add(path);
    }
  }
  let patch = "";
  try { patch = readFileSync(join(runDir, "candidate.patch"), "utf8"); } catch { /* no patch */ }
  const allPaths = [...patch.matchAll(/^diff --git a\/(.*?) b\/(.*)$/gmu)]
    .flatMap((m) => [m[1] ?? "", m[2] ?? ""])
    .map((p) => p.trim().replace(/^"|"$/gu, ""))
    .filter((p) => safeNorm(p) !== null);
  const ranges = parseCandidatePatchForQuota(patch, allPaths).modifiedRanges;
  const rangesForPath = (...rawPaths: Array<string | null>): Array<[number, number]> => {
    for (const raw of rawPaths) {
      if (!raw) continue;
      const norm = safeNorm(raw) ?? raw;
      const hit = ranges.get(norm) ?? ranges.get(norm.replace(/^src\//u, "")) ?? ranges.get(`src/${norm}`);
      if (hit !== undefined && hit.length > 0) return hit;
    }
    return [];
  };
  let checksRaw: PyValue = [];
  try { checksRaw = latestChecks(runDir); } catch { /* unavailable */ }
  const checkMap = new Map<string, boolean>();
  if (Array.isArray(checksRaw)) {
    for (const item of checksRaw) {
      if (!isObject(item)) continue;
      const id = str(get(item, "id")).trim();
      if (id) checkMap.set(id, get(item, "passed") === true || get(item, "status") === "passed");
    }
  }
  const tree = treeSource(hub, ts, runDir, postWorkspacePath);
  const reportById = new Map(reportIndex.entries.map((e) => [e.id, e]));
  const byContract = new Map(dods.map((d) => [d.id, d]));
  const entries: AuditedDodEntry[] = [];
  const seen = new Set<string>();
  const pairs: Array<[ContractDod | undefined, ReportEntry | undefined]> = [
    ...dods.map((d): [ContractDod, ReportEntry | undefined] => [d, reportById.get(d.id)]),
    ...reportIndex.entries.filter((e) => !byContract.has(e.id)).map((e): [undefined, ReportEntry] => [undefined, e]),
  ];
  for (const [dod, reported] of pairs) {
    const dodId = dod?.id ?? reported!.id;
    if (seen.has(dodId)) continue;
    seen.add(dodId);
    const value = reported?.value ?? new Map();
    const warnings: string[] = [];
    const reportedStatus = reported === undefined ? "omitted" : statusOf(get(value, "status"));
    if (reported === undefined) warnings.push(`[OMITTED_CONTRACT_DOD:${dodId}] 合同 DoD 未在 dod_evidence_map 中交代`);
    const implLocation = str(get(value, "impl_location")).trim();
    const testName = str(get(value, "test_name")).trim();
    const localResult = str(get(value, "local_result"));
    const checkIds = checkIdsOf(get(value, "check_ids"));
    const passedCheckIds = checkIds.filter((id) => checkMap.get(id) === true);
    const failedOrMissingCheckIds = checkIds.filter((id) => checkMap.get(id) !== true);
    let implFile: string | null = null;
    let implStartLine: number | null = null;
    let implEndLine: number | null = null;
    let implSymbol: string | null = null;
    let implInCandidateDiff = false;
    let testFile: string | null = null;
    const fileWarnings: string[] = [];
    let parsedPath = "";
    const isMetadata = dod?.metadata ?? false;
    const deletedPrefix = implLocation.startsWith("deleted:");
    const binaryPrefix = implLocation.startsWith("binary:");
    if (implLocation && implLocation !== "SCOPE_OR_REVIEW") {
      const parsed = parseImpl(deletedPrefix || binaryPrefix ? implLocation.slice(implLocation.indexOf(":") + 1) : implLocation);
      parsedPath = parsed.path;
      implStartLine = parsed.start;
      implEndLine = parsed.end;
      implSymbol = parsed.symbol;
      const paths = candidates(parsedPath);
      implFile = paths.length > 0 ? paths.at(-1)! : null;
      if (tree.available && paths.length > 0) {
        const file = readCandidate(tree, paths);
        implFile = file.refused || file.exists ? file.path : paths.at(-1) ?? file.path;
        if (reportedStatus === "done" && !isMetadata) {
          const removed = deletedPaths.has(implFile) || paths.some((p) => deletedPaths.has(p));
          const deletedExempt = removed || (deletedPrefix && !file.exists);
          if (!file.refused && !deletedExempt) {
            if (binaryPrefix || file.text.includes("\0")) {
              if (!file.exists) fileWarnings.push(`[NONEXISTENT_IMPL_FILE:${dodId}] impl_location 指向不存在的文件 ${implFile}`);
            } else if (!file.exists) {
              fileWarnings.push(`[NONEXISTENT_IMPL_FILE:${dodId}] impl_location 指向不存在的文件 ${implFile}`);
            } else {
              if (implStartLine === null) fileWarnings.push(`[MISSING_IMPL_LINE:${dodId}] impl_location（${implLocation}）缺少具体行号 file:line`);
              else {
                const lines = totalLines(file.text);
                if (implStartLine < 1 || implStartLine > lines || (implEndLine !== null && (implEndLine < implStartLine || implEndLine > lines)))
                  fileWarnings.push(`[IMPL_LINE_OUT_OF_RANGE:${dodId}] impl_location 行号超出 ${implFile} 实际总行数 ${lines}`);
                const end = implEndLine ?? implStartLine;
                const matchingRanges = rangesForPath(implFile, parsedPath);
                implInCandidateDiff = matchingRanges.some(([a, b]) => a <= end + 3 && b >= implStartLine! - 3);
              }
            }
          }
        }
      }
    }
    if (reportedStatus === "done" && !isMetadata) {
      if (checkIds.length === 0) warnings.push(`[EVIDENCE_GAP:${dodId}] 报 done 但未绑定任何验收检查 ID`);
      if (checkMap.size > 0) for (const cid of checkIds) {
        if (!checkMap.has(cid)) warnings.push(`[PHANTOM_CHECK:${dodId}] 引用了未运行或不存在的检查 ${cid}`);
      }
      for (const cid of checkIds) if (checkMap.has(cid) && checkMap.get(cid) !== true)
        warnings.push(`[FAILED_CHECK_CITED:${dodId}] 引用的检查 ${cid} 在内核 check --fresh 中实际未通过`);
      if (!implLocation || implLocation === "SCOPE_OR_REVIEW") warnings.push(`[MISSING_IMPL_LOCATION:${dodId}] 业务 DoD 报 done 但未填实现位置 file:line`);
      else warnings.push(...fileWarnings);
      if (!testName || testName === "SCOPE_OR_REVIEW") warnings.push(`[MISSING_TEST_NAME:${dodId}] 业务 DoD 报 done 但未绑定覆盖测试 test_name`);
      if (testName && testName !== "SCOPE_OR_REVIEW" && testName.includes("::")) {
        const paths = candidates(testName.slice(0, testName.indexOf("::")).trim());
        testFile = paths.at(-1) ?? null;
        if (tree.available && paths.length > 0) {
          const file = readCandidate(tree, paths);
          testFile = file.refused || file.exists ? file.path : paths.at(-1) ?? file.path;
          let found = file.exists;
          if (!found && !file.refused) {
            const oracle = ts.get("oracle");
            const sha = oracle instanceof Map ? str(oracle.get("sha")).trim() : "";
            if (sha) found = paths.some((p) => readGitBlobText(hub.repo, sha, p) !== null);
          }
          if (!found && !file.refused) warnings.push(`[NONEXISTENT_TEST_FILE:${dodId}] test_name 指向不存在的测试文件 ${testFile}`);
        }
      }
    } else if (testName && testName !== "SCOPE_OR_REVIEW" && testName.includes("::")) {
      const testPaths = candidates(testName.slice(0, testName.indexOf("::")).trim());
      testFile = testPaths.at(-1) ?? null;
      if (tree.available && testPaths.length > 0) {
        const file = readCandidate(tree, testPaths);
        testFile = file.refused || file.exists ? file.path : testPaths.at(-1) ?? file.path;
      }
    }
    entries.push({ dodId, contractText: dod?.text ?? "", contractEvidence: dod?.evidence ?? "", isMetadataDod: isMetadata,
      reportedStatus, implLocation, implFile, implStartLine, implEndLine, implSymbol, implInCandidateDiff,
      testName, testFile, checkIds, passedCheckIds, failedOrMissingCheckIds, localResult, warnings });
    if (reportedStatus !== "done" || warnings.length > 0) unfinishedDodMap.set(dodId,
      unfinishedEntry(dod, reportedStatus, implLocation, testName, failedOrMissingCheckIds, localResult, warnings));
  }
  return { hasStructuredEvidence: true, entries, warnings: entries.flatMap((e) => e.warnings), unfinishedDodMap };
}
