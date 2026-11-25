// attempt 的证据文件（合同第 4 节）：从 logs show 的证据清单里挑出本片要用的几类文件，并把 JSON 里的字段宽容地取出来。
// 纯逻辑：不碰 DOM、不读文件（读文件走 tasks-data 的 readAttemptFile），也不引 api 的函数。
// 这些文件由内核调度器写入，字段可能缺、类型可能不对，所以一律按「没有」处理，不抛到页面上。

/** 证据清单的一项（AttemptData['evidence']）。 */
export interface EvidenceItem {
  path: string;
  bytes: number;
}

export type JsonObject = Record<string, unknown>;

const DASH = '—';

const CHECK_JSON_RE = /^checks\/(\d+)\/checks\.json$/;
const VERDICT_JSON_RE = /^verdicts\/(\d+)\.json$/;
const BRANCH_JSON_RE = /^branch-[^/]*\.json$/;
const INTEGRATION_JSON_RE = /^integrations\/(\d+)\/integration\.json$/;

/** 合同副本与范围记录的路径：只认清单根上的，嵌套目录里的同名文件不算。 */
export const PLAN_PATH = 'plan.md';
export const SCOPE_PATH = 'scope.json';

function numberOf(path: string, re: RegExp): number | null {
  const m = re.exec(path);
  return m == null ? null : Number(m[1]);
}

/** 清单里有没有这个路径（文件在不在由证据清单判断，不靠读失败）。 */
export function hasPath(evidence: readonly EvidenceItem[], path: string): boolean {
  return evidence.some((e) => e.path === path);
}

/** 各次检查的 checks.json，按编号数值升序（99 < 100）。 */
export function checkRunPaths(evidence: readonly EvidenceItem[]): string[] {
  const found: { path: string; n: number }[] = [];
  for (const e of evidence) {
    const n = numberOf(e.path, CHECK_JSON_RE);
    if (n != null && Number.isInteger(n)) found.push({ path: e.path, n });
  }
  return found
    .sort((a, b) => a.n - b.n || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((x) => x.path);
}

/** checks/<NN>/checks.json 里的 NN：检查次数分段控件的选项文字。 */
export function checkRunNumberOf(path: string): string {
  const m = CHECK_JSON_RE.exec(path);
  return m == null ? path : m[1];
}

/** 最新结论：编号最大的 verdicts/<NN>.json，外加同名 .md 在不在清单里。 */
export function latestVerdictPaths(evidence: readonly EvidenceItem[]): { json: string; md: string | null } | null {
  let json: string | null = null;
  let n = -1;
  for (const e of evidence) {
    const at = numberOf(e.path, VERDICT_JSON_RE);
    if (at != null && at > n) {
      n = at;
      json = e.path;
    }
  }
  if (json == null) return null;
  const md = `${json.slice(0, json.length - '.json'.length)}.md`;
  return { json, md: hasPath(evidence, md) ? md : null };
}

/** 根目录的 branch-*.json（branch-message.txt 不是 JSON，不算）。 */
export function branchPaths(evidence: readonly EvidenceItem[]): string[] {
  return evidence.map((e) => e.path).filter((p) => BRANCH_JSON_RE.test(p)).sort();
}

/** 落地记录：编号最大的 integrations/<NN>/integration.json。 */
export function integrationPath(evidence: readonly EvidenceItem[]): string | null {
  let best: string | null = null;
  let n = -1;
  for (const e of evidence) {
    const at = numberOf(e.path, INTEGRATION_JSON_RE);
    if (at != null && at > n) {
      n = at;
      best = e.path;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// JSON 的宽容读取
// ---------------------------------------------------------------------------

/** 宽容解析：顶层不是对象时当没有。 */
export function parseJsonObject(text: string): JsonObject | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as JsonObject;
}

/** 该是字符串的才是字符串；否则（含缺失）当这个字段没有。 */
export function strOf(obj: JsonObject, key: string): string | null {
  const value = obj[key];
  return typeof value === 'string' ? value : null;
}

export function boolOf(obj: JsonObject, key: string): boolean | null {
  const value = obj[key];
  return typeof value === 'boolean' ? value : null;
}

export function numOf(obj: JsonObject, key: string): number | null {
  const value = obj[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 该是数组的字段缺失或不是数组时当空数组。 */
export function arrOf(obj: JsonObject, key: string): unknown[] {
  const value = obj[key];
  return Array.isArray(value) ? value : [];
}

/** 数组里不是对象的项跳过。 */
function objItems(list: readonly unknown[]): JsonObject[] {
  return list.filter((x): x is JsonObject => x != null && typeof x === 'object' && !Array.isArray(x));
}

function stringsOf(list: readonly unknown[]): string[] {
  return list.filter((x): x is string => typeof x === 'string' && x !== '');
}

function objOf(value: unknown): JsonObject {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};
}

function textOrDash(value: string | null): string {
  return value == null || value === '' ? DASH : value;
}

function exitText(value: number | null): string {
  return value == null ? DASH : String(value);
}

function wallText(value: number | null): string {
  return value == null ? DASH : `${value.toFixed(1)} 秒`;
}

// ---------------------------------------------------------------------------
// 逐条检查
// ---------------------------------------------------------------------------

export type CheckResultKind = 'passed' | 'failed' | 'timed_out' | 'interrupted' | 'not_started' | 'unknown';

export const CHECK_RESULT_LABELS: Record<CheckResultKind, string> = {
  passed: '通过',
  failed: '失败',
  timed_out: '超时',
  interrupted: '被打断',
  not_started: '没起来',
  unknown: '未知',
};

/** 分类的判定次序固定：spawn_error → 超时 → 被打断 → blocked → passed → 其余。 */
export function classifyCheckResult(item: JsonObject): CheckResultKind {
  const spawn = strOf(item, 'spawn_error');
  if (spawn != null && spawn !== '') return 'not_started';
  if (boolOf(item, 'timed_out') === true) return 'timed_out';
  if (boolOf(item, 'interrupted') === true) return 'interrupted';
  if (strOf(item, 'status') === 'blocked') return 'not_started';
  if (boolOf(item, 'passed') === true) return 'passed';
  if (boolOf(item, 'passed') === false) return 'failed';
  return 'unknown';
}

export interface CheckRow {
  id: string;
  required: boolean;
  kind: CheckResultKind;
  exitCode: string;
  expected: string;
  wall: string;
  reason: string;
}

export function checkRowsOf(run: JsonObject): CheckRow[] {
  return objItems(arrOf(run, 'results')).map((item) => ({
    id: textOrDash(strOf(item, 'id')),
    required: boolOf(item, 'required') === true,
    kind: classifyCheckResult(item),
    exitCode: exitText(numOf(item, 'exit_code')),
    expected: exitText(numOf(item, 'expected_exit_code')),
    wall: wallText(numOf(item, 'wall_seconds')),
    reason: textOrDash(strOf(item, 'reason')),
  }));
}

export type CheckConclusion = 'all' | 'ran' | 'failed' | 'unknown';

export const CHECK_CONCLUSION_LABELS: Record<CheckConclusion, string> = {
  all: '必要检查全过',
  ran: '跑到的必要检查全过，还有没跑的',
  failed: '有没过的必要检查',
  unknown: '必要检查的结论未知',
};

export function checkConclusionOf(run: JsonObject): CheckConclusion {
  const passed = boolOf(run, 'all_required_passed');
  const anyFailed = checkRowsOf(run).some((r) => r.kind === 'failed');
  if (anyFailed || passed === false) return 'failed';
  if (passed !== true) return 'unknown';
  return boolOf(run, 'covers_all_required') === true ? 'all' : 'ran';
}

export interface CheckRun {
  mode: string;
  conclusion: CheckConclusion;
  /** 中止码：中止形状时非空。 */
  aborted: string | null;
  error: string | null;
  modified: boolean;
  unexpected: string[];
  rows: CheckRow[];
}

/** 中止形状：有 aborted、没有 results。 */
export function isAbortedRun(run: JsonObject): boolean {
  return strOf(run, 'aborted') != null && !Array.isArray(run.results);
}

export function checkRunOf(run: JsonObject): CheckRun {
  return {
    mode: textOrDash(strOf(run, 'mode')),
    conclusion: checkConclusionOf(run),
    aborted: strOf(run, 'aborted'),
    error: strOf(run, 'error'),
    modified: boolOf(run, 'modified_by_checks') === true,
    unexpected: stringsOf(arrOf(run, 'unexpected_files_by_checks')),
    rows: checkRowsOf(run),
  };
}

// ---------------------------------------------------------------------------
// 范围
// ---------------------------------------------------------------------------

export const SCOPE_STATUS_LABELS: Record<string, string> = {
  A: '新增',
  M: '修改',
  D: '删除',
  T: '类型变更',
};

export const SCOPE_SCOPE_LABELS: Record<string, string> = {
  in_scope: '在范围内',
  violation: '越界',
};

export interface ScopeFile {
  path: string;
  status: string;
  scope: string;
}

export interface ScopeNote {
  path: string;
  kind: string;
  detail: string;
}

export interface ScopeData {
  files: ScopeFile[];
  violations: ScopeNote[];
  warnings: ScopeNote[];
}

export function scopeOf(root: JsonObject): ScopeData {
  return {
    files: objItems(arrOf(root, 'files')).map((item) => ({
      path: textOrDash(strOf(item, 'path')),
      status: textOrDash(strOf(item, 'status')),
      scope: textOrDash(strOf(item, 'scope')),
    })),
    violations: notesOf(arrOf(root, 'violations')),
    warnings: notesOf(arrOf(root, 'warnings')),
  };
}

function notesOf(list: readonly unknown[]): ScopeNote[] {
  return objItems(list).map((item) => ({
    path: textOrDash(strOf(item, 'path')),
    kind: textOrDash(strOf(item, 'kind')),
    detail: textOrDash(strOf(item, 'detail')),
  }));
}

// ---------------------------------------------------------------------------
// 结论
// ---------------------------------------------------------------------------

export const VERDICT_GATES = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6'] as const;

export interface VerdictGate {
  name: string;
  /** null 表示这一项判不出来。 */
  passed: boolean | null;
  problems: string[];
  notes: string[];
  /** 门禁级豁免的原因；没有豁免时是 null。 */
  waiver: string | null;
}

export interface VerdictData {
  verdict: string;
  failureClass: string;
  decidedBy: string;
  recordedAt: string;
  note: string | null;
  gates: VerdictGate[];
}

export function verdictOf(root: JsonObject): VerdictData {
  const gates = objOf(root.gates);
  const waivers = objOf(root.waivers);
  return {
    verdict: textOrDash(strOf(root, 'verdict')),
    failureClass: textOrDash(strOf(root, 'failure_class')),
    decidedBy: textOrDash(strOf(root, 'decided_by')),
    recordedAt: strOf(root, 'recorded_at') ?? '',
    note: strOf(root, 'note'),
    gates: VERDICT_GATES.map((name) => {
      const gate = objOf(gates[name]);
      return {
        name,
        passed: boolOf(gate, 'passed'),
        problems: stringsOf(arrOf(gate, 'problems')),
        notes: stringsOf(arrOf(gate, 'notes')),
        waiver: strOf(waivers, name),
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// 页头的提交与落地
// ---------------------------------------------------------------------------

export interface BranchRecord {
  path: string;
  branch: string;
  commit: string | null;
  createdAt: string | null;
}

export function branchRecordOf(path: string, root: JsonObject): BranchRecord {
  return {
    path,
    branch: textOrDash(strOf(root, 'branch')),
    commit: strOf(root, 'commit'),
    createdAt: strOf(root, 'created_at'),
  };
}

/** 多份 branch-*.json 里取 created_at 最大的那份；相同或都缺时取路径字典序最大的。 */
export function latestBranchIndex(paths: readonly string[], times: readonly (string | null)[]): number {
  let best = -1;
  for (let i = 0; i < paths.length; i += 1) {
    if (best < 0) {
      best = i;
      continue;
    }
    const a = times[best] ?? '';
    const b = times[i] ?? '';
    if (b > a || (b === a && paths[i] > paths[best])) best = i;
  }
  return best;
}

export interface IntegrationRecord {
  target: string | null;
  landed: boolean;
  commit: string | null;
}

export function integrationRecordOf(root: JsonObject): IntegrationRecord {
  return {
    target: strOf(root, 'target') ?? strOf(root, 'branch'),
    landed: boolOf(root, 'landed') === true,
    commit: strOf(root, 'commit'),
  };
}

const REFS_HEADS = 'refs/heads/';

/** 去掉 refs/heads/ 前缀。 */
export function shortBranch(name: string): string {
  return name.startsWith(REFS_HEADS) ? name.slice(REFS_HEADS.length) : name;
}

/** 提交号前 8 位。 */
export function shortCommit(commit: string): string {
  return commit.slice(0, 8);
}
