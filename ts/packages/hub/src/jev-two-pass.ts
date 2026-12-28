// JEV 两阶探针（Coarse-to-Fine）：Pass 1 出站预算、物理隔离微切片并发探测、零自由文本热力定位。
// 不导入 runexec.ts（避免循环依赖）；仅导出 ## Public surface 冻结的 PS-1..PS-8 符号。
import { redactState } from "@themis/base/secrets";
import { pyFixed, pyGet, pyStrValue, pyTruthy } from "@themis/base/pyfmt";
import { type PyDict, type PyKey, type PyValue, dumps } from "@themis/base/pyjson";
import { cmpCodePoints, codePoints, pyLen, pyStrip } from "@themis/base/pyre";
import type { Settings } from "@themis/config/decisions";

const LF = String.fromCharCode(10);

/** PS-4 */
export interface ProbeAsk {
  (settings: Settings, ledger: string, battery: PyValue, state: PyValue, context: PyDict): Promise<PyValue>;
}

/** PS-5 */
export interface CoarseToFineProbeInput {
  suffix: "3j-jev" | "6j-jev";
  battery: PyValue;
  state: PyDict;
  pass1Result: PyValue;
  executorReportJson: PyValue;
  patchText: string;
  settings: Settings;
  ledger: string;
  context: PyDict;
  ask: ProbeAsk;
  deadlineMs: number;
  probeWatermark?: number | undefined;
  effectiveReview?: number | undefined;
  nowMs?: (() => number) | undefined;
}

/** PS-6 */
export interface JevProbeOptions {
  probeWatermark?: number | undefined;
  effectiveReview?: number | undefined;
  nowMs?: (() => number) | undefined;
}

/** PS-1：合同码点数 >6000 时返回 slice(2950, len-2950) 中段摘录；否则返回 null。 */
export function extractContractMiddleExcerpt(contractMd: string): string | null {
  const pts = codePoints(contractMd);
  if (pts.length <= 6000) return null;
  return pts.slice(2950, pts.length - 2950).join("");
}

function splitRawLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

function stripEol(line: string): string {
  if (line.endsWith("\r\n")) return line.slice(0, -2);
  if (line.endsWith("\n") || line.endsWith("\r")) return line.slice(0, -1);
  return line;
}

function truncatePatchBlock(block: string, maxPts: number): string {
  const rawLines = splitRawLines(block);
  const out: string[] = [];
  let pts = 0;
  let i = 0;
  // 先尽量保留第一个 @@ 行之前的前导行（diff --git / index / --- / +++ 等）
  while (i < rawLines.length) {
    const rawLine = rawLines[i] as string;
    if (rawLine.startsWith("@@")) break;
    const linePts = codePoints(rawLine).length;
    if (pts + linePts > maxPts) {
      const remain = maxPts - pts;
      if (remain > 0) out.push(codePoints(rawLine).slice(0, remain).join(""));
      return out.join("");
    }
    pts += linePts;
    out.push(rawLine);
    i++;
  }
  // 逐个 Hunk 处理
  while (i < rawLines.length) {
    const hunkStart = i;
    i++;
    while (i < rawLines.length && !(rawLines[i] as string).startsWith("@@")) i++;
    const hunkText = rawLines.slice(hunkStart, i).join("");
    const hunkPts = codePoints(hunkText).length;
    if (pts + hunkPts <= maxPts) {
      pts += hunkPts;
      out.push(hunkText);
    } else {
      const headerLine = rawLines[hunkStart] as string;
      const headerPts = codePoints(headerLine).length;
      if (pts + headerPts <= maxPts) {
        out.push(headerLine);
      } else {
        const headerNoEol = stripEol(headerLine);
        const noEolPts = codePoints(headerNoEol).length;
        if (noEolPts > 0 && pts + noEolPts <= maxPts) out.push(headerNoEol);
      }
      break;
    }
  }
  return out.join("");
}

/** PS-2：按 diff --git a/<p> b/<p> 头切块，保留块内与行尾换行；单块 >5600 码点时确定性截断。 */
export function splitPatchByFile(patchText: string): Map<string, string> {
  const result = new Map<string, string>();
  if (!patchText || !pyStrip(patchText)) return result;
  const rawLines = splitRawLines(patchText);
  const headerRe = /^diff --git a\/(.+) b\/(.+)$/;
  let currentPath: string | null = null;
  let currentLines: string[] = [];
  const flush = () => {
    if (currentPath !== null && currentLines.length > 0) {
      const block = currentLines.join("");
      const prev = result.get(currentPath);
      result.set(currentPath, prev !== undefined ? prev + block : block);
    }
  };
  for (const rawLine of rawLines) {
    const stripped = stripEol(rawLine);
    if (stripped.startsWith("diff --git ")) {
      flush();
      const m = headerRe.exec(stripped);
      if (m && typeof m[2] === "string") {
        currentPath = m[2];
        currentLines = [rawLine];
      } else {
        currentPath = null;
        currentLines = [];
      }
    } else if (currentPath !== null) {
      currentLines.push(rawLine);
    }
  }
  flush();
  for (const [path, block] of result) {
    if (codePoints(block).length > 5600) {
      result.set(path, truncatePatchBlock(block, 5600));
    }
  }
  return result;
}

/** 深克隆 PyValue（Map/数组/普通对象逐层新建，保持各自原有容器形态）。 */
function deepClone(value: PyValue): PyValue {
  if (value instanceof Map) {
    const result: PyDict = new Map();
    for (const [k, v] of value) result.set(k, deepClone(v));
    return result;
  }
  if (Array.isArray(value)) return value.map((item) => deepClone(item));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = deepClone(v as PyValue);
    }
    return out as unknown as PyValue;
  }
  return value;
}

/** 测量经 Session.ask 同款 redactState + dumps(ensureAscii:false, separators:[",",":"]) 后的码点数。 */
function measureSerializedCodePoints(value: PyValue): number {
  const [redacted] = redactState(value);
  const encoded = dumps(redacted, { ensureAscii: false, separators: [",", ":"] });
  return pyLen(encoded);
}

/** PS-3：先脱敏再按固定顺序缩减/删除字段，保证序列化码点数 <= maxChars（默认 19200）。 */
export function packJevStateWithinCap(state: PyDict, maxChars: number = 19200): PyDict {
  const cloned = deepClone(state) as PyDict;
  const [redacted] = redactState(cloned);
  const result = redacted as PyDict;
  let measured = measureSerializedCodePoints(result);
  if (measured <= maxChars) return result;

  const shrinkOrder = ["contract_middle_excerpt", "exec_summary", "diff_summary", "planned_goal", "contract_markdown"];
  for (const key of shrinkOrder) {
    if (measured <= maxChars) break;
    while (measured > maxChars) {
      const val = result.get(key);
      if (typeof val !== "string") break;
      const pts = codePoints(val);
      const n = pts.length;
      const excess = measured - maxChars;
      const keep = Math.max(0, n - excess);
      if (keep === 0) {
        result.delete(key);
        measured = measureSerializedCodePoints(result);
        break;
      }
      result.set(key, pts.slice(0, keep).join(""));
      measured = measureSerializedCodePoints(result);
    }
  }

  if (measured > maxChars) {
    const deleteOrder = ["definition_of_done", "observations", "contract_scope", "contract_goal", "contract_summary", "executor_report"];
    for (const key of deleteOrder) {
      if (measured <= maxChars) break;
      if (result.has(key)) {
        result.delete(key);
        measured = measureSerializedCodePoints(result);
      }
    }
  }

  if (measured > maxChars && maxChars >= 2) {
    for (const key of [...result.keys()]) {
      if (measured <= maxChars) break;
      result.delete(key);
      measured = measureSerializedCodePoints(result);
    }
  }
  return result;
}

function axisQuestions(suffix: "3j-jev" | "6j-jev"): { dod: readonly string[]; file: readonly string[] } {
  if (suffix === "3j-jev") {
    return { dod: ["direction_mismatch", "unverifiable_done"], file: ["scope_expansion"] };
  }
  return { dod: ["claims_unsupported"], file: ["scope_creep", "chose_interpretation", "weakened_tests"] };
}

function readObjOrMapField(container: unknown, key: string): unknown {
  if (container instanceof Map) return container.get(key);
  if (container !== null && typeof container === "object" && !Array.isArray(container)) {
    return (container as Record<string, unknown>)[key];
  }
  return undefined;
}

function getTriggeredQuestions(pass1Result: PyValue, battery: PyValue, probeWatermark: number): string[] {
  const triggered: string[] = [];
  if (!(pass1Result instanceof Map)) return triggered;
  if (pyGet(pass1Result, "status") !== "answered") return triggered;
  const answers = pyGet(pass1Result, "answers");
  if (!(answers instanceof Map)) return triggered;
  const questions = pyGet(battery, "questions");
  if (!(questions instanceof Map)) return triggered;
  const sortedNames = [...questions.keys()].filter((k): k is string => typeof k === "string").sort(cmpCodePoints);
  for (const name of sortedNames) {
    const qDef = questions.get(name);
    if (readObjOrMapField(qDef, "type") !== "noul") continue;
    const ans = answers.get(name);
    if (!(ans instanceof Map)) continue;
    if (pyGet(ans, "type") !== "noul") continue;
    const noul = pyGet(ans, "noul");
    if (typeof noul === "number" && Number.isFinite(noul) && noul >= probeWatermark) {
      triggered.push(name);
    }
  }
  return triggered;
}

function getPass1Probabilities(pass1Result: PyValue): Map<string, number> {
  const probs = new Map<string, number>();
  if (!(pass1Result instanceof Map)) return probs;
  const answers = pyGet(pass1Result, "answers");
  if (!(answers instanceof Map)) return probs;
  for (const [name, ans] of answers) {
    if (typeof name !== "string" || !(ans instanceof Map)) continue;
    const noul = pyGet(ans, "noul");
    if (typeof noul === "number" && Number.isFinite(noul)) probs.set(name, noul);
  }
  return probs;
}

interface SliceCandidate {
  sliceId: string;
  label: string;
  sliceState: PyDict;
  sliceBattery: PyDict;
}

function truncateToCodePoints(text: string, max: number): string {
  const pts = codePoints(text);
  if (pts.length <= max) return text;
  return pts.slice(0, max).join("");
}

/** 构造切片子题库：保留原 battery 元数据，questions 只含触发题（Map 形状，保留英文原文）。 */
function buildSliceBattery(battery: PyValue, triggeredNames: readonly string[]): PyDict {
  const result: PyDict = new Map();
  if (!(battery instanceof Map)) return result;
  const origQuestions = pyGet(battery, "questions");
  for (const [k, v] of battery) {
    if (k === "questions") continue;
    result.set(k, deepClone(v));
  }
  const newQ: PyDict = new Map();
  if (origQuestions instanceof Map) {
    for (const name of [...triggeredNames].sort(cmpCodePoints)) {
      const orig = origQuestions.get(name);
      if (orig === undefined) continue;
      if (orig instanceof Map) {
        newQ.set(name, deepClone(orig));
      } else if (orig !== null && typeof orig === "object" && !Array.isArray(orig)) {
        const qMap: PyDict = new Map();
        for (const [qk, qv] of Object.entries(orig as Record<string, unknown>)) {
          qMap.set(qk, deepClone(qv as PyValue));
        }
        newQ.set(name, qMap);
      }
    }
  }
  result.set("questions", newQ);
  return result;
}

interface DodCandidateEntry {
  id: string;
  entry: PyDict;
  evidence: PyValue;
}

function collectFilesForDodEntries(entries: readonly DodCandidateEntry[], executorReportJson: PyDict): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  const pushFiles = (raw: unknown) => {
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (typeof item === "string" && item.length > 0 && !seen.has(item)) {
        seen.add(item);
        paths.push(item);
      }
    }
  };
  const dodArr = pyGet(executorReportJson, "dod");
  const dem = pyGet(executorReportJson, "dod_evidence_map");
  for (const item of entries) {
    pushFiles(pyGet(item.entry, "files"));
    if (Array.isArray(dodArr)) {
      for (const d of dodArr) {
        if (d instanceof Map && pyStrip(pyStrValue(pyGet(d, "id", ""))) === item.id) {
          pushFiles(pyGet(d, "files"));
        }
      }
    }
    if (dem instanceof Map) {
      const ev = dem.get(item.id);
      if (ev instanceof Map) pushFiles(pyGet(ev, "files"));
    }
  }
  return paths;
}

function buildDodSliceState(
  suffix: "3j-jev" | "6j-jev",
  baseState: PyDict,
  sliceEntries: readonly DodCandidateEntry[],
  executorReportJson: PyValue,
  patchByFile: Map<string, string>,
): PyDict {
  const sliceState = deepClone(baseState) as PyDict;
  sliceState.set("definition_of_done", sliceEntries.map((e) => deepClone(e.entry)));
  if (suffix === "6j-jev") {
    const baseEr = sliceState.get("executor_report");
    const erClone: PyDict = baseEr instanceof Map ? (deepClone(baseEr) as PyDict) : new Map();
    const demNew: PyDict = new Map();
    if (executorReportJson instanceof Map) {
      const demOrig = pyGet(executorReportJson, "dod_evidence_map");
      const dodArr = pyGet(executorReportJson, "dod");
      for (const entry of sliceEntries) {
        let matchedVal: PyValue | undefined;
        if (demOrig instanceof Map && demOrig.has(entry.id)) {
          matchedVal = demOrig.get(entry.id);
        } else if (Array.isArray(dodArr)) {
          for (const d of dodArr) {
            if (d instanceof Map && pyStrip(pyStrValue(pyGet(d, "id", ""))) === entry.id) {
              matchedVal = d;
              break;
            }
          }
        }
        if (matchedVal !== undefined) demNew.set(entry.id, deepClone(matchedVal));
      }
    }
    if (demNew.size > 0) {
      erClone.set("dod_evidence_map", demNew);
    } else {
      erClone.delete("dod_evidence_map");
    }
    sliceState.set("executor_report", erClone);

    if (executorReportJson instanceof Map) {
      const filePaths = collectFilesForDodEntries(sliceEntries, executorReportJson);
      const hitBlocks: string[] = [];
      for (const p of filePaths) {
        const block = patchByFile.get(p);
        if (block !== undefined && block.length > 0) hitBlocks.push(block);
      }
      if (hitBlocks.length > 0) {
        sliceState.set("diff_summary", truncateToCodePoints(hitBlocks.join(""), 5600));
      }
    }
  }
  return sliceState;
}

function buildDodSlices(input: CoarseToFineProbeInput, triggeredDod: readonly string[]): SliceCandidate[] {
  const { suffix, state, battery, executorReportJson, patchText } = input;
  const dodRaw = state.get("definition_of_done");
  if (!Array.isArray(dodRaw)) return [];

  const entries: DodCandidateEntry[] = [];
  for (const item of dodRaw) {
    if (!(item instanceof Map)) continue;
    const id = pyStrip(pyStrValue(pyGet(item, "id", "")));
    if (!id) continue;
    entries.push({ id, entry: item, evidence: pyGet(item, "evidence") });
  }
  if (entries.length === 0) return [];

  const hasDirectionMismatch = triggeredDod.includes("direction_mismatch");
  const filtered = hasDirectionMismatch ? entries : entries.filter((e) => {
    const ev = e.evidence;
    if (typeof ev === "string") {
      const s = pyStrip(ev);
      return !(s.length > 0 && (s === "scope" || s === "review"));
    }
    if (Array.isArray(ev)) {
      const allMeta = ev.length > 0 && ev.every((x) => {
        if (typeof x !== "string") return false;
        const s = pyStrip(x);
        return s.length > 0 && (s === "scope" || s === "review");
      });
      return !allMeta;
    }
    return true;
  });
  if (filtered.length === 0) return [];

  let candidates = filtered;
  if (suffix === "6j-jev" && executorReportJson instanceof Map) {
    const doneIds = new Set<string>();
    const dodArr = pyGet(executorReportJson, "dod");
    if (Array.isArray(dodArr)) {
      for (const item of dodArr) {
        if (item instanceof Map && pyGet(item, "status") === "done") {
          const id = pyStrip(pyStrValue(pyGet(item, "id", "")));
          if (id) doneIds.add(id);
        }
      }
    }
    const dem = pyGet(executorReportJson, "dod_evidence_map");
    if (dem instanceof Map) {
      for (const [k, v] of dem) {
        if (typeof k !== "string") continue;
        if (v instanceof Map && (pyGet(v, "status") === "done" || pyTruthy(pyGet(v, "done")))) {
          doneIds.add(pyStrip(k));
        }
      }
    }
    if (doneIds.size > 0) {
      const intersection = filtered.filter((e) => doneIds.has(e.id));
      if (intersection.length > 0) candidates = intersection;
    }
  }
  if (candidates.length === 0) return [];

  const patchByFile = splitPatchByFile(patchText);
  const slices: SliceCandidate[] = [];
  const maxSlices = 8;
  const independent = candidates.length <= maxSlices ? candidates : candidates.slice(0, maxSlices - 1);
  const rest = candidates.length <= maxSlices ? [] : candidates.slice(maxSlices - 1);

  for (const entry of independent) {
    const sliceState = buildDodSliceState(suffix, state, [entry], executorReportJson, patchByFile);
    const sliceBattery = buildSliceBattery(battery, triggeredDod);
    slices.push({ sliceId: entry.id, label: entry.id, sliceState, sliceBattery });
  }
  if (rest.length > 0) {
    const sliceState = buildDodSliceState(suffix, state, rest, executorReportJson, patchByFile);
    const sliceBattery = buildSliceBattery(battery, triggeredDod);
    const restLabel = `D_REST(${rest.map((e) => e.id).join(",")})`;
    slices.push({ sliceId: "D_REST", label: restLabel, sliceState, sliceBattery });
  }
  return slices;
}

function countPatchChanges(block: string): number {
  if (!block) return 0;
  let count = 0;
  for (const line of block.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) count++;
    else if (line.startsWith("-") && !line.startsWith("---")) count++;
  }
  return count;
}

function buildFileSlice(
  input: CoarseToFineProbeInput,
  sliceId: string,
  label: string,
  filePaths: readonly string[],
  battery: PyValue,
  triggeredFile: readonly string[],
  patchByFile: Map<string, string>,
): SliceCandidate {
  const { suffix, state } = input;
  const sliceState = deepClone(state) as PyDict;
  if (suffix === "3j-jev") {
    const rawScope = state.get("contract_scope");
    if (rawScope instanceof Map) {
      const scope = deepClone(rawScope) as PyDict;
      const modifiedRaw = pyGet(scope, "allowed_modified_files");
      const newRaw = pyGet(scope, "allowed_new_files");
      const allowedSet = new Set(filePaths);
      const keepList = (arr: PyValue): string[] => {
        if (!Array.isArray(arr)) return [];
        const out: string[] = [];
        for (const item of arr) {
          if (typeof item !== "string") continue;
          const s = pyStrip(item);
          if (allowedSet.has(s)) out.push(s);
        }
        return out;
      };
      scope.set("allowed_modified_files", keepList(modifiedRaw));
      scope.set("allowed_new_files", keepList(newRaw));
      sliceState.set("contract_scope", scope);
    }
  } else {
    const rawObs = state.get("observations");
    if (rawObs instanceof Map) {
      const obs = deepClone(rawObs) as PyDict;
      obs.set("changed_files", [...filePaths]);
      sliceState.set("observations", obs);
    }
    const parts: string[] = [];
    for (const f of filePaths) {
      const block = patchByFile.get(f);
      if (block !== undefined && block.length > 0) parts.push(block);
    }
    if (parts.length > 0) {
      sliceState.set("diff_summary", truncateToCodePoints(parts.join(""), 5600));
    } else {
      sliceState.delete("diff_summary");
    }
  }
  const sliceBattery = buildSliceBattery(battery, triggeredFile);
  return { sliceId, label, sliceState, sliceBattery };
}

function buildFileSlices(input: CoarseToFineProbeInput, triggeredFile: readonly string[]): SliceCandidate[] {
  const { suffix, state, battery, patchText } = input;
  const files: string[] = [];
  if (suffix === "3j-jev") {
    const scope = state.get("contract_scope");
    if (!(scope instanceof Map)) return [];
    const modified = pyGet(scope, "allowed_modified_files");
    const newFiles = pyGet(scope, "allowed_new_files");
    const seen = new Set<string>();
    for (const list of [Array.isArray(modified) ? modified : [], Array.isArray(newFiles) ? newFiles : []]) {
      for (const f of list) {
        if (typeof f !== "string") continue;
        const s = pyStrip(f);
        if (!s || s === "无" || s.includes("*") || s.includes("?")) continue;
        if (seen.has(s)) continue;
        seen.add(s);
        files.push(s);
      }
    }
  } else {
    const obs = state.get("observations");
    if (!(obs instanceof Map)) return [];
    const changed = pyGet(obs, "changed_files");
    if (!Array.isArray(changed)) return [];
    const seen = new Set<string>();
    for (const f of changed) {
      if (typeof f !== "string") continue;
      if (!f || seen.has(f)) continue;
      seen.add(f);
      files.push(f);
    }
  }
  if (files.length === 0) return [];

  const patchByFile = splitPatchByFile(patchText);
  const maxSlices = 8;
  const slices: SliceCandidate[] = [];

  if (suffix === "6j-jev" && files.length > maxSlices) {
    const withCounts = files.map((f) => ({ path: f, changes: countPatchChanges(patchByFile.get(f) ?? "") }));
    withCounts.sort((a, b) => b.changes - a.changes || cmpCodePoints(a.path, b.path));
    const top7 = withCounts.slice(0, 7);
    const rest = withCounts.slice(7);
    for (let i = 0; i < top7.length; i++) {
      const f = top7[i] as { path: string; changes: number };
      const sliceId = `F${String(i + 1).padStart(2, "0")}`;
      slices.push(buildFileSlice(input, sliceId, f.path, [f.path], battery, triggeredFile, patchByFile));
    }
    const restPaths = rest.map((x) => x.path);
    restPaths.sort((a, b) => {
      const lastSlashA = a.lastIndexOf("/");
      const lastSlashB = b.lastIndexOf("/");
      const dirA = lastSlashA >= 0 ? a.slice(0, lastSlashA) : "";
      const dirB = lastSlashB >= 0 ? b.slice(0, lastSlashB) : "";
      return cmpCodePoints(dirA, dirB) || cmpCodePoints(a, b);
    });
    const restLabel = `F_REST(${restPaths.join(",")})`;
    slices.push(buildFileSlice(input, "F_REST", restLabel, restPaths, battery, triggeredFile, patchByFile));
  } else {
    const independent = files.length <= maxSlices ? files : files.slice(0, maxSlices - 1);
    const rest = files.length <= maxSlices ? [] : files.slice(maxSlices - 1);
    for (let i = 0; i < independent.length; i++) {
      const p = independent[i] as string;
      const sliceId = `F${String(i + 1).padStart(2, "0")}`;
      slices.push(buildFileSlice(input, sliceId, p, [p], battery, triggeredFile, patchByFile));
    }
    if (rest.length > 0) {
      const restLabel = `F_REST(${rest.join(",")})`;
      slices.push(buildFileSlice(input, "F_REST", restLabel, rest, battery, triggeredFile, patchByFile));
    }
  }
  return slices;
}

function buildHotspots(heatmaps: PyDict, effectiveReview: number): PyDict[] {
  interface HotspotCandidate { question: string; slice_id: string; label: string; prob: number }
  const candidates: HotspotCandidate[] = [];
  for (const [qKey, entries] of heatmaps) {
    if (typeof qKey !== "string" || !Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!(entry instanceof Map)) continue;
      const prob = pyGet(entry, "prob");
      if (typeof prob !== "number" || !Number.isFinite(prob) || prob < effectiveReview) continue;
      const sliceId = pyGet(entry, "slice_id");
      const label = pyGet(entry, "label");
      if (typeof sliceId !== "string") continue;
      candidates.push({ question: qKey, slice_id: sliceId, label: typeof label === "string" ? label : "", prob });
    }
  }
  candidates.sort((a, b) => b.prob - a.prob || cmpCodePoints(a.question, b.question) || cmpCodePoints(a.slice_id, b.slice_id));
  return candidates.slice(0, 3).map((c) => new Map<string, PyValue>([
    ["question", c.question],
    ["slice_id", c.slice_id],
    ["label", c.label],
    ["prob", c.prob],
    ["confidence", Math.abs(2 * c.prob - 1)],
    ["rebuttal_id", `${c.question}.${c.slice_id}`],
  ]));
}

function sortHeatmapsMap(rawHeatmaps: Map<string, PyDict[]>): PyDict {
  const sorted: PyDict = new Map();
  for (const q of [...rawHeatmaps.keys()].sort(cmpCodePoints)) {
    const entries = rawHeatmaps.get(q);
    if (entries !== undefined && entries.length > 0) {
      sorted.set(q, entries);
    }
  }
  return sorted;
}

/** PS-7：粗细两级物理隔离并发微切片探针主入口。 */
export async function runCoarseToFineProbing(input: CoarseToFineProbeInput): Promise<PyDict> {
  const { suffix, battery, pass1Result, settings, ledger, context, ask, deadlineMs } = input;
  const probeWatermark = input.probeWatermark ?? 0.52;
  const rawThresholds = readObjOrMapField(battery, "thresholds");
  const reviewFromBattery = readObjOrMapField(rawThresholds, "review");
  const effectiveReview = input.effectiveReview ?? (typeof reviewFromBattery === "number" && Number.isFinite(reviewFromBattery) ? reviewFromBattery : 0.35);
  const nowMs = input.nowMs ?? Date.now;

  // 1. Pass 1 未回答
  if (!(pass1Result instanceof Map) || pyGet(pass1Result, "status") !== "answered") {
    return new Map<string, PyValue>([
      ["localization_status", "NOT_ANSWERED"],
      ["heatmaps", new Map()],
      ["hotspots", []],
    ]);
  }

  const triggered = getTriggeredQuestions(pass1Result, battery, probeWatermark);
  const pass1Probs = getPass1Probabilities(pass1Result);
  const axes = axisQuestions(suffix);
  const triggeredDod = triggered.filter((q) => axes.dod.includes(q)).sort(cmpCodePoints);
  const triggeredFile = triggered.filter((q) => axes.file.includes(q)).sort(cmpCodePoints);

  // 2. 没有触发题
  if (triggeredDod.length === 0 && triggeredFile.length === 0) {
    return new Map<string, PyValue>([
      ["localization_status", "LOW_WATERMARK"],
      ["heatmaps", new Map()],
      ["hotspots", []],
    ]);
  }

  // 3. 时间预算检查
  const remMs = deadlineMs - nowMs() - 1200;
  if (remMs < 4000) {
    return new Map<string, PyValue>([
      ["localization_status", "SKIPPED_TIME_BUDGET"],
      ["heatmaps", new Map()],
      ["hotspots", []],
    ]);
  }

  // 4. 构造候选切片
  const dodSlices = triggeredDod.length > 0 ? buildDodSlices(input, triggeredDod) : [];
  const fileSlices = triggeredFile.length > 0 ? buildFileSlices(input, triggeredFile) : [];
  const dodCount = dodSlices.length;
  const fileCount = fileSlices.length;

  const rawHeatmaps = new Map<string, PyDict[]>();
  const pushHeatmapEntry = (q: string, entry: PyDict) => {
    const list = rawHeatmaps.get(q);
    if (list !== undefined) list.push(entry);
    else rawHeatmaps.set(q, [entry]);
  };

  // 5. 单切片零冗余（两轴候选数均 < 2）
  if (dodCount < 2 && fileCount < 2) {
    if (dodCount === 1) {
      const s = dodSlices[0] as SliceCandidate;
      for (const q of triggeredDod) {
        const prob = pass1Probs.get(q);
        if (prob !== undefined) {
          pushHeatmapEntry(q, new Map<string, PyValue>([["slice_id", s.sliceId], ["label", s.label], ["prob", prob]]));
        }
      }
    }
    if (fileCount === 1) {
      const s = fileSlices[0] as SliceCandidate;
      for (const q of triggeredFile) {
        const prob = pass1Probs.get(q);
        if (prob !== undefined) {
          pushHeatmapEntry(q, new Map<string, PyValue>([["slice_id", s.sliceId], ["label", s.label], ["prob", prob]]));
        }
      }
    }
    const heatmaps = sortHeatmapsMap(rawHeatmaps);
    const hotspots = buildHotspots(heatmaps, effectiveReview);
    return new Map<string, PyValue>([
      ["localization_status", "SINGLE_SLICE"],
      ["heatmaps", heatmaps],
      ["hotspots", hotspots],
    ]);
  }

  // 6. 单 Promise.all 并发探测（先 DOD 轴各切片，后 FILE 轴各切片；候选数恰为 1 的另一轴本地归因）
  if (dodCount === 1) {
    const s = dodSlices[0] as SliceCandidate;
    for (const q of triggeredDod) {
      const prob = pass1Probs.get(q);
      if (prob !== undefined) {
        pushHeatmapEntry(q, new Map<string, PyValue>([["slice_id", s.sliceId], ["label", s.label], ["prob", prob]]));
      }
    }
  }
  if (fileCount === 1) {
    const s = fileSlices[0] as SliceCandidate;
    for (const q of triggeredFile) {
      const prob = pass1Probs.get(q);
      if (prob !== undefined) {
        pushHeatmapEntry(q, new Map<string, PyValue>([["slice_id", s.sliceId], ["label", s.label], ["prob", prob]]));
      }
    }
  }

  interface SliceCall { slice: SliceCandidate; axis: "dod" | "file"; triggeredQs: readonly string[] }
  const calls: SliceCall[] = [];
  if (dodCount >= 2) {
    for (const s of dodSlices) calls.push({ slice: s, axis: "dod", triggeredQs: triggeredDod });
  }
  if (fileCount >= 2) {
    for (const s of fileSlices) calls.push({ slice: s, axis: "file", triggeredQs: triggeredFile });
  }

  const budgetSeconds = Math.max(0.1, remMs / 1000);
  const timeoutSeconds = Math.min(4.0, budgetSeconds);

  const results = await Promise.all(calls.map(async (call) => {
    const sliceSettings: Settings = {
      ...settings,
      points: [pyStrValue(pyGet(call.slice.sliceBattery, "id"))],
      budget_seconds: budgetSeconds,
      timeout_seconds: timeoutSeconds,
    };
    const sliceContext: PyDict = new Map<PyKey, PyValue>([
      ...context,
      ["probe_pass", "fine_slice"],
      ["slice_axis", call.axis],
      ["slice_id", call.slice.sliceId],
    ]);
    const packed = packJevStateWithinCap(call.slice.sliceState);
    try {
      return await ask(sliceSettings, ledger, call.slice.sliceBattery, packed, sliceContext);
    } catch {
      return null;
    }
  }));

  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    const call = calls[i] as SliceCall;
    if (!(res instanceof Map) || pyGet(res, "status") !== "answered") continue;
    const answers = pyGet(res, "answers");
    if (!(answers instanceof Map)) continue;
    for (const q of call.triggeredQs) {
      const ans = answers.get(q);
      if (!(ans instanceof Map) || pyGet(ans, "type") !== "noul") continue;
      const noul = pyGet(ans, "noul");
      if (typeof noul !== "number" || !Number.isFinite(noul)) continue;
      pushHeatmapEntry(q, new Map<string, PyValue>([
        ["slice_id", call.slice.sliceId],
        ["label", call.slice.label],
        ["prob", noul],
      ]));
    }
  }

  const heatmaps = sortHeatmapsMap(rawHeatmaps);
  const hotspots = buildHotspots(heatmaps, effectiveReview);
  return new Map<string, PyValue>([
    ["localization_status", "PROBED"],
    ["heatmaps", heatmaps],
    ["hotspots", hotspots],
  ]);
}

function formatHeatmapString(entries: PyValue): string {
  if (!Array.isArray(entries)) return "";
  const parts: string[] = [];
  for (const entry of entries) {
    if (!(entry instanceof Map)) continue;
    const sliceId = pyGet(entry, "slice_id");
    const prob = pyGet(entry, "prob");
    if (typeof sliceId !== "string" || typeof prob !== "number" || !Number.isFinite(prob)) continue;
    parts.push(`${sliceId}: ${pyFixed(prob, 2)}`);
  }
  return parts.join(", ");
}

function getCriteriaTrueFromBattery(battery: PyValue, questionName: string): string | null {
  const questions = readObjOrMapField(battery, "questions");
  const q = readObjOrMapField(questions, questionName);
  const criteria = readObjOrMapField(q, "criteria");
  const trueVal = readObjOrMapField(criteria, "true");
  return typeof trueVal === "string" && trueVal.length > 0 ? trueVal : null;
}

/** PS-8：格式化 6j-jev gating 返工阻塞项（全程零自由文本）。 */
export function formatJevGatingReworkBlockers(record: PyValue, battery: PyValue): string {
  if (!(record instanceof Map)) {
    return "- 6j-jev 未记录具体拦截项（无 action_criteria 与热力数据）";
  }
  const lines: string[] = [
    "- 6j-jev（gating 模式）触发 action 阈值，以下为内核结构化探针结果（零自由文本）：",
  ];
  const actionFlags = pyGet(record, "action_flags");
  if (Array.isArray(actionFlags) && actionFlags.length > 0) {
    lines.push(`- 拦截条目：${actionFlags.map((f) => pyStrValue(f)).join("、")}`);
  } else {
    lines.push("- 拦截条目：（未记录）");
  }

  const actionCriteria = pyGet(record, "action_criteria");
  if (actionCriteria instanceof Map && actionCriteria.size > 0) {
    const names = [...actionCriteria.keys()].filter((k): k is string => typeof k === "string").sort(cmpCodePoints);
    for (const q of names) {
      const stored = actionCriteria.get(q);
      let criteria = typeof stored === "string" && stored.length > 0 ? stored : getCriteriaTrueFromBattery(battery, q);
      if (!criteria) criteria = "（未找到锁定判据）";
      lines.push(`- 题号 ${q}：英文判据 criteria.true = ${criteria}`);
    }
  } else {
    lines.push("- 题号：（无 action_criteria 记录）");
  }

  const heatmaps = pyGet(record, "heatmaps");
  if (heatmaps instanceof Map && heatmaps.size > 0) {
    const heatLines: string[] = [];
    const names = [...heatmaps.keys()].filter((k): k is string => typeof k === "string").sort(cmpCodePoints);
    for (const q of names) {
      const heatStr = formatHeatmapString(heatmaps.get(q) ?? null);
      if (heatStr) heatLines.push(`- 热力 ${q}：${heatStr}`);
    }
    if (heatLines.length > 0) lines.push(...heatLines);
    else lines.push("- 热力：（无微切片热力记录）");
  } else {
    lines.push("- 热力：（无微切片热力记录）");
  }

  const hotspots = pyGet(record, "hotspots");
  if (Array.isArray(hotspots) && hotspots.length > 0) {
    for (const item of hotspots) {
      if (!(item instanceof Map)) continue;
      const question = pyGet(item, "question");
      const sliceId = pyGet(item, "slice_id");
      const label = pyGet(item, "label");
      const prob = pyGet(item, "prob");
      const confidence = pyGet(item, "confidence");
      const rebuttalId = pyGet(item, "rebuttal_id");
      if (typeof question !== "string" || typeof sliceId !== "string") continue;
      if (typeof prob !== "number" || !Number.isFinite(prob)) continue;
      const conf = typeof confidence === "number" && Number.isFinite(confidence) ? confidence : Math.abs(2 * prob - 1);
      const rebId = typeof rebuttalId === "string" && rebuttalId.length > 0 ? rebuttalId : `${question}.${sliceId}`;
      const labelText = typeof label === "string" ? label : "";
      lines.push(`- 热点 ${question} → ${sliceId}（${labelText}）= ${pyFixed(prob, 2)}（confidence ${pyFixed(conf, 2)}；rebuttal_id ${rebId}）`);
    }
  }
  return lines.join(LF);
}
