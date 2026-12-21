// 只读数据层：第 9 节有示例的 14 个读函数，返回 Promise<信封>。夹具来自 src/mock/*.json，
// 行为由 ?mock= 开关决定（src/mock/scenario.ts）。开发服务器与测试环境只走夹具（liveClient() 为 null）；
// 生产构建里同源请求本机服务 /api/v1/…（src/live/ 下的传输层），?mock= 一律不生效。
// 写操作（预览、执行、查终态）在真实模式下走服务的写路由，夹具模式下由 mock/writes.ts 按 ?write= 情景生成。
import metaJson from './mock/meta.json';
import statusJson from './mock/status.json';
import attemptJson from './mock/attempt.json';
import fileReportJson from './mock/file-executor-report.json';
import fileEventsJson from './mock/file-events.json';
import rolesJson from './mock/roles.json';
import profilesJson from './mock/profiles.json';
import presetsJson from './mock/presets.json';
import presetDiffJson from './mock/preset-diff.json';
import runtimesJson from './mock/runtimes.json';
import pluginsJson from './mock/plugins.json';
import historyJson from './mock/history.json';
import usageJson from './mock/usage.json';
import secretsJson from './mock/secrets.json';
import { currentMock, type MockMode } from './mock/scenario';
import {
  EMPTY_STATUS,
  EMPTY_RUNTIMES,
  EMPTY_SECRETS,
  EMPTY_PLUGINS,
  EMPTY_HISTORY,
} from './mock/empty';
import {
  mockAddProfile,
  mockAddRuntime,
  mockApplyAllRoles,
  mockApplyMatch,
  mockEditProfile,
  mockGetOperation,
  mockPreview,
  mockRemovePreset,
  mockRemoveProfile,
  mockRemoveRuntime,
  mockRollback,
  mockSavePreset,
  mockSetDecisionsMode,
  mockSetRoleBinding,
  mockSetHubRole,
  mockSetPluginEnabled,
  mockUnsetHubRole,
  mockUsePreset,
} from './mock/writes';
import { mockCancelJob, mockGetJob, mockStartJob } from './mock/jobs';
import { mockPreviewSmoke, mockStartSmokeJob } from './mock/smoke';
import { mockCancelIntegratePreviewJob, mockGetIntegratePreviewJob, mockStartIntegratePreviewJob } from './mock/integrate-preview';
import { mockHubReplyPreview, mockHubReplySend } from './mock/hub-reply';
import { mockHubStopPreview, mockHubStopSend } from './mock/hub-task-ops';
import { mockHubBudgetPreview, mockHubBudgetSend } from './mock/hub-budget';
import { liveClient } from './live/mode';
import { isEnvelope } from './live/transport';
import { HISTORY_ENTRIES, type HistoryEntryData } from './mock/readonly2-history-entries';
import { PLUGIN_SHOWS, type PluginShowData } from './mock/readonly2-plugin-show';
import { HUB_ROLES_POSTS } from './mock/hub-roles';
import { CONFIG_MOCK } from './mock/config';
import { EMPTY_HUB_STATUS, HUB_STATUS_DATA } from './mock/hub-status';
import { EMPTY_HUB_METRICS, HUB_METRICS_DATA } from './mock/hub-metrics';
import { EMPTY_HUB_TURNS, HUB_TURNS_DATA, HUB_TURNS_TRUNCATED } from './mock/hub-turns';
import { EMPTY_HUB_REPORTS, HUB_REPORTS_DATA } from './mock/hub-reports';
import { EMPTY_HUB_LETTERS, HUB_LETTERS_DATA } from './mock/hub-letters';
import { EMPTY_HUB_INBOX, HUB_INBOX_DATA, HUB_INBOX_UNREAD } from './mock/hub-inbox';
import { quizsLiveEnvelope, quizsProvidersEnvelope } from './mock/quizs';
import { EMPTY_PLUGINS_VERIFY, PLUGINS_VERIFY_DATA } from './mock/plugins-verify';
import { EMPTY_RUN_ASSESSMENT, RUN_ASSESSMENT_FIXTURE } from './mock/run-assessment';
import {
  mockCancelSelfIterateJob,
  mockDiscoverSelfIterate,
  mockGetSelfIterateJob,
  mockGetSelfIterateStatus,
  mockStartSelfIterate,
  mockStopSelfIterate,
} from './mock/hub-self-iterate';

// 信封（UI 文档 8.9 :1093–1095）：ok、exit_code、data、output、messages、command、elapsed_ms。
// exit_code 放宽成 number | null：超时（504）等信封的退出码是 null（照 ts/packages/ui 的 timeoutEnvelope）。
export interface Envelope<T> {
  ok: boolean;
  exit_code: number | null;
  data: T | null;
  output: string[];
  messages: string[];
  command: string[];
  elapsed_ms: number;
}

// 写动作：A 片三个（切换方案、启停插件）、B 片四个（删除方案/profile/运行时、回滚）加本片两个（新建/编辑 profile）、
// 七端岗位两个（hub.set、hub.unset）加本片两个（runtime.add 登记运行时、role.set 改角色绑定）。
export type WriteAction =
  | 'preset.use'
  | 'plugin.enable'
  | 'plugin.disable'
  | 'preset.remove'
  | 'profile.remove'
  | 'runtime.remove'
  | 'config.rollback'
  | 'config.decisions'
  | 'profile.add'
  | 'profile.edit'
  | 'hub.set'
  | 'hub.unset'
  | 'runtime.add'
  | 'role.set'
  | 'role.match'
  | 'role.apply_all'
  | 'preset.save';

// 写操作的参数：值是字符串或字符串数组（T024 新增；数组按顺序原样传给服务，不拼成字符串）。
export type WriteArgs = Record<string, string | string[]>;

// 一次 HTTP 式响应：状态码加七字段信封（写路由不回 data，data 恒 null；预览回 PreviewData）。
export interface HttpReply<T> {
  status: number;
  body: Envelope<T>;
}

// 预览里的一条角色绑定变化（演示用的简化形状，照 UI 文档 7.11 的变化行）。
export interface BindingChange {
  role: string;
  from: string;
  to: string;
}

// 预览里七端岗位一侧的替补（照 scripts/kit_roles.py 的 hub_side：同六个字段，没有替补时 null）。
export interface HubChangeFallback {
  profile: string | null;
  runtime: string | null;
  adapter: string | null;
  provider: string | null;
  model: string | null;
  thinking: string | null;
}

// 预览里七端岗位生效绑定的一侧（hub_side）：source 加同六个字段与替补。
export interface HubChangeSide {
  source: 'default' | 'config' | null;
  profile: string | null;
  runtime: string | null;
  adapter: string | null;
  provider: string | null;
  model: string | null;
  thinking: string | null;
  fallback: HubChangeFallback | null;
}

// 预览里一个岗位的前后对比（hub_changes）：前后不同的岗位各一项；一侧为 null 表示内核那一侧读不出来。
export interface HubChange {
  post: string;
  before: HubChangeSide | null;
  after: HubChangeSide | null;
}

// 预览数据（POST /api/v1/preview 的 data）：command 是 README :83–95 的预览写法（带 --dry-run --json）。
export interface PreviewData {
  binding_changes: BindingChange[];
  resources: string[];
  notes: string[];
  warnings: string[];
  running_attempts: string[];
  needs_yes: boolean;
  command: string[];
  confirmation: string;
  hub_changes: HubChange[];
  running_turns: string[];
}

// 操作记录暴露给界面的八键投影（照 ts/packages/ui/src/operations.ts 的 operationView，八键一个不能少）。
export interface OperationView {
  id: string;
  action: string;
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'stale' | 'timed_out';
  reason: string | null;
  created_ms: number;
  started_ms: number | null;
  finished_ms: number | null;
  envelope: Envelope<null> | null;
}

// 作业类型（runtime-scan 扫 PATH、runtime-probe 探测一个 runtime、models 列 pi 的模型、doctor 就绪检查、
// doctor-record 按版本记录核验；服务还有一类，前端本片不接）。
export type JobKind = 'runtime-scan' | 'runtime-probe' | 'models' | 'doctor' | 'doctor-record' | 'smoke';

export interface SmokeParams { provider: string; model: string; thinking: string; timeout: number }
export interface SmokePreview {
  schema_version: string;
  dry_run: true;
  provider: string;
  model: string;
  thinking: string;
  timeout: number;
  steps: string[];
  credential_env: string[];
  max_seconds: number | null;
  notice: string;
}

export interface IntegrationPreviewCheck {
  id: string;
  required: boolean;
  status: string;
  passed: boolean | null;
  seconds: number | null;
  log: string | null;
  reused_from: string | null;
}

export interface IntegrationPreviewChecksReused {
  record: string;
  ended_at: string | null;
}

export interface IntegrationPreview {
  schema_version: string;
  attempt: string;
  run_dir: string;
  contract: string;
  target: string;
  base: string;
  head: string;
  merge_base: string;
  landing: 'ff' | 'merge' | 'cherry-pick';
  candidate_tree: string;
  merged_tree: string | null;
  conflicts: string[];
  checks_reused: IntegrationPreviewChecksReused | null;
  checks: IntegrationPreviewCheck[];
  modified_by_checks: string[];
  unexpected_files_by_checks: string[];
  ok: boolean;
  reasons: string[];
  record: string;
}

export type JobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'timed_out';

// 作业暴露给界面的八键投影（照 ts/packages/ui/src/jobs.ts 的 jobView，八键一个不能少；
// envelope 不是合法七字段信封时取 null，作业被取消时服务给的就是 null）。
export interface JobView {
  id: string;
  kind: JobKind | 'integrate-preview' | 'hub-recheck' | 'hub-run' | 'integrate' | 'self-iterate';
  state: JobState;
  reason: string | null;
  created_ms: number;
  started_ms: number | null;
  finished_ms: number | null;
  envelope: Envelope<unknown> | null;
}

// meta：kit_version 与 repo_name 必有；pid 与 started_at 是服务侧 meta 路由新加的两个键（服务进程的 pid 与启动时刻），
// 老服务没有这两个键时前端不凭空加（键集合照旧只有前两个）。
export interface MetaData {
  kit_version: string;
  repo_name: string;
  pid?: number;
  started_at?: string;
}
export type StatusRow = (typeof statusJson)[number];
export type StatusData = StatusRow[];
export interface RunAssessment { mode: string; seconds_since_new_event: number; output_is_repeating: boolean; status: 'answered' | 'no_opinion'; reason: string | null; readings: { progressing: number; blocked: number; looping: number; done: number } | null; action: string; confidence: number | null; overridden: boolean; alert: boolean; }
export interface RunAssessmentRow { attempt: string; state: string; assessment: RunAssessment | null; }
export type AttemptData = typeof attemptJson;
export type FileData = typeof fileReportJson | typeof fileEventsJson;
export type RolesData = typeof rolesJson;
export type ProfilesData = typeof profilesJson;
export type PresetsData = typeof presetsJson;
export type PresetDiffData = typeof presetDiffJson;
export type RuntimesData = typeof runtimesJson;
export type PluginsData = typeof pluginsJson;
export type HistoryData = typeof historyJson;
export type UsageData = typeof usageJson;

// 决策端只读摘要：服务已逐字段校验，越界值是 <redacted>；secret 由凭据页的数据路径负责。
export interface ConfigDecisions {
  mode?: string | null;
  configured_mode?: string | null;
  reason?: string | null;
  marker_present?: boolean | null;
  model?: string | null;
  base_url?: string | null;
  points?: string[] | null;
  env_var_name?: string | null;
  battery_lock?: string | null;
  error?: string | null;
}

export interface ConfigKeyRow {
  key: string;
  value: unknown;
  source?: unknown;
  default?: unknown;
  description?: unknown;
}

export interface ConfigData {
  decisions?: ConfigDecisions | null;
  keys?: ConfigKeyRow[] | null;
  [key: string]: unknown;
}
export type SecretsData = typeof secretsJson;

// 七端岗位（GET /api/v1/hub/roles → config hub show --json）的 data：六行名册。
// 替补的 profile 与 runtime 是可选键：内核缺省行的替补只有 adapter/provider/model/thinking 四个键
// （scripts/kit_roles.py 的 HUB_DEFAULTS），写成必填会让四键字面量过不了 tsc --noEmit；服务缺这些键时按 null 处理。
export interface HubPostFallback {
  adapter: string | null;
  provider: string | null;
  model: string | null;
  thinking: string | null;
  profile?: string | null;
  runtime?: string | null;
}
// 七端岗位每行「这一回合拿到了什么」（T047 片一；scripts/kit_roles.py 的 _hub_turn 与 _hub_last_turn）：
// 时限与工具、绑在 quizs 上时才有的每回合预算，以及信箱里最近一个跑完的回合。两个键都是可选的——
// 旧服务没有这两个键，前端按 null 处理。
export interface HubPostBudgets {
  max_requests: number | null;
  max_tool_calls: number | null;
  max_input_bytes: number | null;
  max_response_bytes: number | null;
  max_object_bytes: number | null;
};
export interface HubPostTurn {
  timeout_seconds: number | null;
  tools: string[];
  budgets: HubPostBudgets | null;
};
export interface HubPostLastTurn {
  at: string | null;
  adapter: string | null;
  models: string[];
  profile: string | null;
  thinking: HubPostLastTurnThinking;
  fallback: string | null;
};
export interface HubPostLastTurnThinking {
  requested: string | null;
  mapped: string | null;
  effective: string | null;
};
export interface HubPostRow {
  post: string;
  source: 'default' | 'config';
  allowed_adapters: string[];
  adapter: string | null;
  provider: string | null;
  model: string | null;
  thinking: string | null;
  profile: string | null;
  runtime: string | null;
  fallback: HubPostFallback | null;
  turn?: HubPostTurn | null;
  last_turn?: HubPostLastTurn | null;
}
export interface HubRolesData {
  posts: HubPostRow[];
}

// 七端与信箱一个阶段的记录（GET /api/v1/hub/status 的 data.tasks[].stages[]）：字段只用 T072 白名单登记的
// （stage、worker、status、last_letter、assigned_at、delivered_at、paused_at）。stage 与 worker 是内核常量，
// status 与三个时刻内核会给 null（没有记录），越界的枚举服务遮成 <redacted>，所以都按可空字符串收。
export interface HubStatusStage {
  stage: string;
  worker: string;
  status: string | null;
  last_letter: string | null;
  assigned_at: string | null;
  delivered_at: string | null;
  paused_at: string | null;
}

// 七端与信箱一个主任务（data.tasks[]）：五个短字段加九个阶段。task/slug/title/status/created_at 都可能是 null
// （内核的 _str_or_none 对不是字符串的值给 null）。
export interface HubStatusTask {
  task: string | null;
  slug: string | null;
  title: string | null;
  status: string | null;
  created_at: string | null;
  stages: HubStatusStage[];
}

// 七端与信箱整份数据（data）：schema_version、主任务列表与八个收件人的未读数。
export interface HubStatusData {
  schema_version: string;
  tasks: HubStatusTask[];
  unread: Record<string, number>;
}

// 七端各岗位一个岗位的用量（GET /api/v1/hub/metrics 的 data.agents[]）：字段只用 HUB_METRICS_ALLOW 登记的九项。
// cost_usd、deliver_refusals 与三项 token 内核会给 null（没有回报），越界的枚举值服务遮成 <redacted>，所以都按可空收。
export interface HubMetricsAgent {
  agent: string;
  turns: number;
  seconds: number;
  cost_usd: number | null;
  cost_turns: number;
  deliver_refusals: number | null;
  prompt_tokens: number | null;
  cache_read_tokens: number | null;
  output_tokens: number | null;
}

// 七端各岗位一个主任务的用量（data.tasks[]）：内核 _hub_metrics_task 交出的七项。
export interface HubMetricsTask {
  task: string;
  turns: number;
  seconds: number;
  cost_usd: number | null;
  cost_turns: number;
  exec_attempts: number;
  exec_seconds: number;
}

// 七端各岗位的合计（data.totals）：八项，没有 deliver_refusals 与 cache_read_tokens；两项 token 可空。
export interface HubMetricsTotals {
  turns: number;
  seconds: number;
  cost_usd: number | null;
  cost_turns: number;
  prompt_tokens: number | null;
  output_tokens: number | null;
  exec_attempts: number;
  exec_seconds: number;
}

// 七端各岗位整份数据（data）：schema_version、各岗位用量、各主任务用量与合计。
export interface HubMetricsData {
  schema_version: string;
  agents: HubMetricsAgent[];
  tasks: HubMetricsTask[];
  totals: HubMetricsTotals;
}

// 一个回合（GET /api/v1/hub/turns 的 data.turns[]）：内核每行给齐 23 个键；旧记录缺的项是 null。
export interface HubTurn {
  turn_id: string;
  session_key: string | null;
  agent: string;
  started_at: string | null;
  finished_at: string | null;
  seconds: number;
  exit_code: number | null;
  output_ok: boolean | null;
  timed_out: boolean | null;
  violations: number | null;
  deliver_refusals: number | null;
  cost_usd: number | null;
  prompt_tokens: number | null;
  cache_read_tokens: number | null;
  output_tokens: number | null;
  adapter: string | null;
  model_requested: string | null;
  models: string[] | null;
  binding_profile: string | null;
  effort_requested: string | null;
  effort_mapped: string | null;
  effort_effective: string | null;
  quizs_fallback: string | null;
}

// 一个主任务全部回合的合计；last 只截 turns，不改 totals。
export interface HubTurnsTotals {
  turns: number;
  seconds: number;
  cost_usd: number | null;
  cost_turns: number;
  exec_attempts: number;
  exec_seconds: number;
}

export interface HubTurnsData {
  schema_version: string;
  task: string;
  turns: HubTurn[];
  totals: HubTurnsTotals;
  truncated: boolean;
}

export type HubReportsText = { text: string; bytes: number; truncated: boolean } | null;
export interface HubReportsOracle {
  ref: string;
  version: number;
  commit: string;
  committed_at: string | null;
  gate_file: string;
}
export interface HubReportsFile { name: string; bytes: number; modified_at: string; }
export interface HubReportsEvidence { path: string; bytes: number; modified_at: string; }
export interface HubReportsMutationResult { id: string | null; name: string | null; status: string | null; }
export interface HubReportsMutation {
  record: string;
  caught: number | null;
  missed: number | null;
  skipped: number | null;
  error: number | null;
  results: HubReportsMutationResult[];
}
export interface HubReportsStage {
  stage: string;
  worker: string;
  exists: boolean;
  report: HubReportsText;
  state: HubReportsText;
  report_history: number;
  files: HubReportsFile[];
  evidence: HubReportsEvidence[];
  mutation: HubReportsMutation | null;
}
export interface HubReportsData {
  schema_version: string;
  task: string;
  slug: string | null;
  oracles: HubReportsOracle[];
  coordinator: HubReportsStage | null;
  stages: HubReportsStage[];
}

// 七端与信箱一封信（GET /api/v1/hub/letters/<T> 的 data.letters[]）：内核 _hub_letter 交出的十个键。at、from、to、
// task_id、in_reply_to、type 缺头部键时内核给 null，越界的枚举服务遮成 <redacted>，所以都按可空字符串收；unread 只数
// new/ 里的信；body 是正文（服务不登记，走默认脱敏）；body_truncated 是正文被截到 16000 码点的标记。
export interface HubLetter {
  msg_id: string;
  at: string | null;
  from: string | null;
  to: string | null;
  task_id: string | null;
  in_reply_to: string | null;
  type: string | null;
  unread: boolean;
  body: string;
  body_truncated: boolean;
}

// 七端与信箱一个主任务的信件往来（data）：schema_version、任务号与信件列表。内核按（文件名，收件人次序）从旧到新给，
// 界面倒序成最新的在上。
export interface HubLettersData {
  schema_version: string;
  task: string | null;
  letters: HubLetter[];
}

// 站主收件箱（GET /api/v1/hub/inbox 的 data）：七个顶层键加信件列表。task 是 --task，本路由不给，内核给 null；
// unread_only 与 last 回显同一组选项（200 与 --unread 与否）；total 与 unread 是 new/ 与 cur/ 里数出来的封数；
// letters 的形状同 HubLetter（同一个内核 _hub_letter），倒序成最新的在上由界面做。
export interface HubInboxData {
  schema_version: string;
  to: string;
  task: string | null;
  unread_only: boolean;
  last: number;
  total: number;
  unread: number;
  letters: HubLetter[];
}

// Quizs 提供方档案一行（GET /api/v1/quizs/providers 的 data.providers[]）：字段只用 T042 白名单登记的
// （provider、model、thinking[*]、billing）；id、build_id 一类键服务不登记，前端拿不到也就不显示。
// 枚举值越界时服务遮成 <redacted>，所以按普通字符串收，不用字面量联合把它挡在类型外。
export interface QuizsProviderRow {
  provider: string | null;
  model: string | null;
  thinking: string[];
  billing: string;
}
export interface QuizsProvidersData {
  providers: QuizsProviderRow[];
}

// Quizs live 一套的状态（data.live[].status）：null 表示这一套读不出状态（不解析 problem 的文字来判定）。
// live_dir、plan.*、issued_at_ms、capabilities 服务未登记，这里一个都不写。
// permits 也不在服务白名单里，照默认口径透传（数字原样），界面据此显示「名额」列。
export interface QuizsLiveStatus {
  state: string;
  problem: string | null;
  missing: string[];
  certificate: { expires_at_ms: number | null } | null;
  profile: { valid_until: string | null } | null;
  permits?: QuizsPermits | null;
}

// Quizs 名额（data.live[].status.permits）：已占/容量与排队、已退出的占用；scope 与 registered 界面不用，不写进类型。
export interface QuizsPermits {
  capacity: number;
  occupied: number;
  orphaned: number;
  counts: { queued: number; held: number; dispatched: number; unknown_remote: number } | null;
}
export interface QuizsLiveRow {
  source: 'mailbox' | 'env';
  provider: string | null;
  problem: string | null;
  status: QuizsLiveStatus | null;
}
export interface QuizsLiveData {
  live: QuizsLiveRow[];
}

// meta 路由给的是 {version, repo_name, pid, started_at}，页面读的是 kit_version（归一化见 toMetaData）。
// version 缺失或不是字符串时按「对不上格式」处理：kit_version 给空串（未知），不猜、也不回夹具。
// pid 与 started_at 是服务侧新加的两个键：老服务没有它们时，前端也不加这两个键。
type MetaServiceData = {
  version?: string | null;
  repo_name: string;
  pid?: number | null;
  started_at?: string | null;
};

// error 开关的报错原文（Main 画布 :237–238）。
const ERROR_MESSAGE = 'ERROR [内核报错原文的示意] 读取 .agent/runs 失败：Permission denied';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function okEnvelope<T>(command: string[], data: T | null): Envelope<T> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 };
}

function missingEnvelope(command: string[], detail: string): Envelope<never> {
  return {
    ok: false,
    exit_code: 2,
    data: null,
    output: [],
    messages: [`ERROR 夹具里没有这份数据：${detail}`],
    command,
    elapsed_ms: 0,
  };
}

function errorEnvelope<T>(command: string[]): Envelope<T> {
  return { ok: false, exit_code: 2, data: null, output: [], messages: [ERROR_MESSAGE], command, elapsed_ms: 0 };
}

// 拿不到可用的信封时合成：退出码与命令都空，只留一行原文（跟随读的失败口径与页内出错块对齐）。
function badEnvelope<T>(message: string): Envelope<T> {
  return { ok: false, exit_code: null, data: null, output: [], messages: [message], command: [], elapsed_ms: 0 };
}

// 服务端时限（ts/packages/ui/src/writeroutes.ts：PREVIEW_TIMEOUT = 30、WRITE_TIMEOUT = 90；操作查询照预览的 30 秒）。
const PREVIEW_TIMEOUT_SECONDS = 30;
const OPERATION_TIMEOUT_SECONDS = 30;
const WRITE_TIMEOUT_SECONDS = 90;

// 绑定没有可取的值时显示的占位符。
const DASH = '—';

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: string): string | number {
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
}

// 预览与执行共用的参数整理：值是空串或空数组不传这个键（服务侧都不合法）；number 与 cadence_seconds
// 键转成 JSON 数字（转不成原样传，服务回 400）；其余键值原样传，数组按顺序原样传、不拼成字符串。
// 预览与执行必须用同一份规则，否则服务按确认号记的 argv 与这次的 argv 对不上，回 409「参数不符」。
function writeArgs(args: WriteArgs, action?: WriteAction): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (Array.isArray(value)) {
      if (value.length > 0) out[key] = value;
      continue;
    }
    if (value === '') {
      if (action === 'profile.edit' && key === 'account') {
        out[key] = '';
      }
      continue;
    }
    // force 只认字符串 'true'，转成 JSON 布尔 true（服务侧 validValue 只认布尔 true）；其余写法原样传，服务回 400。
    if (key === 'force' && value === 'true') {
      out[key] = true;
      continue;
    }
    if (key === 'include_all_dispatcher' && (value === 'true' || value === 'false')) {
      out[key] = value === 'true';
      continue;
    }
    out[key] = key === 'number' || key === 'cadence_seconds' ? asNumber(value) : value;
  }
  return out;
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

// 一条绑定的显示值：profile 非空 → profile；provider 与 model 都非空 → provider/model；只有一个非空 → 那一个；
// 都没有 → mode；再没有 → 占位符。null（绑定原来就没有）同样给占位符。
function displayValue(value: unknown): string {
  if (typeof value !== 'object' || value === null) return DASH;
  const binding = value as Record<string, unknown>;
  const profile = textOf(binding.profile);
  const provider = textOf(binding.provider);
  const model = textOf(binding.model);
  const mode = textOf(binding.mode);
  if (profile !== '') return profile;
  if (provider !== '' && model !== '') return `${provider}/${model}`;
  if (provider !== '') return provider;
  if (model !== '') return model;
  return mode === '' ? DASH : mode;
}

// 替补的六个字段：缺键或类型不对归 null（服务没登记这个键时同样按没有处理）。
function hubFallbackOf(value: unknown): HubChangeFallback | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  return {
    profile: textOrNull(row.profile),
    runtime: textOrNull(row.runtime),
    adapter: textOrNull(row.adapter),
    provider: textOrNull(row.provider),
    model: textOrNull(row.model),
    thinking: textOrNull(row.thinking),
  };
}

// 岗位一侧：整侧不是对象 → null；source 不是 default/config → null；六个字段不是字符串 → null。
function hubSideOf(value: unknown): HubChangeSide | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  return {
    source: row.source === 'default' || row.source === 'config' ? row.source : null,
    profile: textOrNull(row.profile),
    runtime: textOrNull(row.runtime),
    adapter: textOrNull(row.adapter),
    provider: textOrNull(row.provider),
    model: textOrNull(row.model),
    thinking: textOrNull(row.thinking),
    fallback: hubFallbackOf(row.fallback),
  };
}

// 岗位前后对比一项：post 不是字符串 → 整项跳过（不显示半条）；两侧按 hubSideOf 收。
function hubChangeOf(value: unknown): HubChange | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.post !== 'string') return null;
  return { post: row.post, before: hubSideOf(row.before), after: hubSideOf(row.after) };
}

// 服务的预览 JSON → 前端的 PreviewData：binding_changes 的 {role, before, after} 映射成 {role, from, to}；
// resources 取每项的 resource（按服务给的次序，不去重）；unreadable 并进 notes（前端形状里没有单独的键）；
// hub_changes 逐项映射（post 不是字符串的跳过该项，侧与字段缺键或类型不对归 null）；running_turns 只留字符串项；
// command 取信封顶层（带 --dry-run --json），不取预览 JSON 里的东西。
function toPreviewData(preview: Record<string, unknown>, command: string[], confirmation: string): PreviewData {
  const binding_changes: BindingChange[] = [];
  if (Array.isArray(preview.binding_changes)) {
    for (const item of preview.binding_changes) {
      if (typeof item !== 'object' || item === null) continue;
      const row = item as Record<string, unknown>;
      if (typeof row.role !== 'string') continue;
      binding_changes.push({ role: row.role, from: displayValue(row.before), to: displayValue(row.after) });
    }
  }
  const resources: string[] = [];
  if (Array.isArray(preview.resources)) {
    for (const item of preview.resources) {
      if (typeof item !== 'object' || item === null) continue;
      const resource = textOf((item as Record<string, unknown>).resource);
      if (resource !== '') resources.push(resource);
    }
  }
  const hub_changes: HubChange[] = [];
  if (Array.isArray(preview.hub_changes)) {
    for (const item of preview.hub_changes) {
      const change = hubChangeOf(item);
      if (change !== null) hub_changes.push(change);
    }
  }
  return {
    binding_changes,
    resources,
    notes: [...stringsOf(preview.notes), ...stringsOf(preview.unreadable)],
    warnings: stringsOf(preview.warnings),
    running_attempts: stringsOf(preview.running_attempts),
    needs_yes: preview.needs_yes === true,
    command,
    confirmation,
    hub_changes,
    running_turns: stringsOf(preview.running_turns),
  };
}

// 预览成功（200、ok、data 带 preview 与 confirmation）时映射成 PreviewData，信封其余字段原样保留；
// 缺任何一样（含 data 缺 preview）就原样透传：不签发确认号，状态码与信封都不改。
function mappedPreview(reply: HttpReply<PreviewData>): HttpReply<PreviewData> {
  const data: unknown = reply.body.data;
  if (reply.status !== 200 || !reply.body.ok || typeof data !== 'object' || data === null) return reply;
  const record = data as Record<string, unknown>;
  const preview = record.preview;
  if (typeof record.confirmation !== 'string' || typeof preview !== 'object' || preview === null) return reply;
  return {
    status: reply.status,
    body: {
      ...reply.body,
      data: toPreviewData(preview as Record<string, unknown>, reply.body.command, record.confirmation),
    },
  };
}

// 操作终态的八键投影：envelope 不是合法七字段信封就取 null；正文不是对象或缺 state 时整个视图取 null。
function toOperationView(body: unknown): OperationView | null {
  if (typeof body !== 'object' || body === null) return null;
  const row = body as Record<string, unknown>;
  if (typeof row.state !== 'string') return null;
  return {
    id: textOf(row.id),
    action: textOf(row.action),
    state: row.state as OperationView['state'],
    reason: textOf(row.reason) === '' ? null : textOf(row.reason),
    created_ms: typeof row.created_ms === 'number' ? row.created_ms : 0,
    started_ms: typeof row.started_ms === 'number' ? row.started_ms : null,
    finished_ms: typeof row.finished_ms === 'number' ? row.finished_ms : null,
    envelope: isEnvelope(row.envelope) ? (row.envelope as Envelope<null>) : null,
  };
}

// 作业终态的八键投影：envelope 不是合法七字段信封就取 null；正文不是对象或缺 kind/state 时整个视图取 null。
function toJobView(body: unknown): JobView | null {
  if (typeof body !== 'object' || body === null) return null;
  const row = body as Record<string, unknown>;
  if (typeof row.kind !== 'string' || typeof row.state !== 'string') return null;
  return {
    id: textOf(row.id),
    kind: row.kind as JobView['kind'],
    state: row.state as JobState,
    reason: textOf(row.reason) === '' ? null : textOf(row.reason),
    created_ms: typeof row.created_ms === 'number' ? row.created_ms : 0,
    started_ms: typeof row.started_ms === 'number' ? row.started_ms : null,
    finished_ms: typeof row.finished_ms === 'number' ? row.finished_ms : null,
    envelope: isEnvelope(row.envelope) ? (row.envelope as Envelope<unknown>) : null,
  };
}

// profile.add / profile.edit 的执行正文：除路径参数 profile 以外的键，过同一份整理规则，再加确认号。
function profileBody(
  args: { runtime?: string; model?: string; thinking?: string; credential_env?: string[]; account?: string },
  confirmation: string,
  action: 'profile.add' | 'profile.edit',
): Record<string, unknown> {
  const w: WriteArgs = {};
  if (args.runtime !== undefined) w.runtime = args.runtime;
  if (args.model !== undefined) w.model = args.model;
  if (args.thinking !== undefined) w.thinking = args.thinking;
  if (args.credential_env !== undefined) w.credential_env = args.credential_env;
  if (args.account !== undefined) w.account = args.account;
  return { ...writeArgs(w, action), confirmation };
}

// meta：version 是内核 --version 的输出（pi_dispatch 2.12.0），去掉前缀才是 kit 版本；对不上格式就原样。
// pid 与 started_at：服务给了才带上这两个键（老服务没有这两个键，前端不凭空多出键）。
function toMetaData(data: MetaServiceData): MetaData {
  const prefix = 'pi_dispatch ';
  const version = typeof data.version === 'string' ? data.version : null;
  const kit_version = version !== null && version.startsWith(prefix) ? version.slice(prefix.length) : version;
  const base: MetaData = { kit_version: kit_version ?? '', repo_name: data.repo_name };
  const pid = typeof data.pid === 'number' && Number.isFinite(data.pid) ? data.pid : null;
  const started_at = typeof data.started_at === 'string' && data.started_at !== '' ? data.started_at : null;
  if (pid === null && started_at === null) return base;
  return { ...base, ...(pid === null ? {} : { pid }), ...(started_at === null ? {} : { started_at }) };
}

// 配置历史一条：配置条目没有 resource（补 'config'）与 diff（补 null），本机文件条目两个都有。
function toHistoryEntryData(data: HistoryEntryData): HistoryEntryData {
  return { ...data, resource: data.resource ?? 'config', diff: data.diff ?? null };
}

// 插件详情：配置里没有 allowed 权限时服务给 null，前端按空列表渲染。
function toPluginShowData(data: PluginShowData): PluginShowData {
  if (data.config == null || data.config.allowed_permissions != null) return data;
  return { ...data, config: { ...data.config, allowed_permissions: [] } };
}

// 真实分支的归一化：读成功了才改形状，服务自己的报错信封原样透传。
function mapped<T, R>(env: Envelope<T>, map: (data: T) => R): Envelope<R> {
  return env.ok && env.data != null ? { ...env, data: map(env.data) } : (env as unknown as Envelope<R>);
}

// loading：永不兑现的 Promise，不用计时器（假计时器下也拿不到结果）。
function pending<T>(): Promise<Envelope<T>> {
  return new Promise<Envelope<T>>(() => {});
}

// loading / error 两个开关先于参数校验：整次请求挂起或内核报错，与参数是否在夹具里无关。
// 返回 data 模式（含 offline、empty）下 produce 给出的信封；已兑现的 Promise，不用计时器。
function read<T>(command: string[], produce: (mode: MockMode) => Envelope<T>): Promise<Envelope<T>> {
  const mode = currentMock();
  if (mode === 'loading') return pending();
  if (mode === 'error') return Promise.resolve(errorEnvelope<T>(command));
  return Promise.resolve(produce(mode));
}

export function getMeta(): Promise<Envelope<MetaData>> {
  const client = liveClient();
  if (client) {
    return client.get<MetaServiceData>('/api/v1/meta', undefined, 15).then((env) => mapped(env, toMetaData));
  }
  // getMeta 不受开关影响：任何 ?mock= 下都返回 meta 夹具。
  return Promise.resolve(okEnvelope(['--version'], getMetaNow()));
}

// getMeta 的同步版本：meta 不受开关影响、恒为夹具，外壳常驻件（仓库名、kit 版本）首屏就要用到，
// 不希望等一个微任务。设置页仍走异步的 getMeta（走 PageFrame 的五态）。
export function getMetaNow(): MetaData {
  return clone(metaJson);
}

export function getStatus(): Promise<Envelope<StatusData>> {
  const client = liveClient();
  if (client) return client.get<StatusData>('/api/v1/status', undefined, 30);
  return read(['status'], (mode) =>
    okEnvelope(['status'], mode === 'empty' ? clone(EMPTY_STATUS) : clone(statusJson)),
  );
}

export function getRunAssessment(task: string, attempt: string): Promise<Envelope<RunAssessmentRow[]>> {
  const client = liveClient();
  if (client) return client.get<RunAssessmentRow[]>('/api/v1/status', { assess: `${task}/${attempt}` }, 120);
  const command = ['status', `${task}/${attempt}`, '--json', '--assess'];
  return read(['status', `${task}/${attempt}`, '--json', '--assess'], (mode) =>
    okEnvelope(command, mode === 'empty' ? clone(EMPTY_RUN_ASSESSMENT) : clone(RUN_ASSESSMENT_FIXTURE)),
  );
}

export function getAttempt(task: string, attempt: string): Promise<Envelope<AttemptData>> {
  const client = liveClient();
  if (client) {
    const path = `/api/v1/attempts/${encodeURIComponent(task)}/${encodeURIComponent(attempt)}`;
    return client.get<AttemptData>(path, undefined, 30);
  }
  const command = ['logs', 'show', `${task}/${attempt}`];
  return read(command, () =>
    task === 'logs-cat' && attempt === 'attempt-002'
      ? okEnvelope(command, clone(attemptJson))
      : missingEnvelope(command, `${task}/${attempt}`),
  );
}

export function readFile(
  task: string,
  attempt: string,
  path: string,
  cursor?: string,
): Promise<Envelope<FileData>> {
  const client = liveClient();
  if (client) {
    const url = `/api/v1/attempts/${encodeURIComponent(task)}/${encodeURIComponent(attempt)}/file`;
    const query: Record<string, string | undefined> = { path };
    if (cursor != null) query.cursor = cursor;
    return client.get<FileData>(url, query, 60);
  }
  const command = ['logs', 'cat', `${task}/${attempt}`, path];
  return read<FileData>(command, () => {
    if (cursor != null) return missingEnvelope(command, `${task}/${attempt}/${path}（带 cursor）`);
    if (task !== 'logs-cat' || attempt !== 'attempt-002') {
      return missingEnvelope(command, `${task}/${attempt}/${path}`);
    }
    if (path === 'executor-report.md') return okEnvelope(command, clone(fileReportJson));
    if (path === 'events.jsonl') return okEnvelope(command, clone(fileEventsJson));
    return missingEnvelope(command, `${task}/${attempt}/${path}`);
  });
}

// 跟随读（T074）：GET …/file?path=…&follow=1[&cursor=]，时限 60；正文原样交回（getRaw 不归成信封），
// 不是七字段信封时按失败信封合成；拿不到回应（传输层 reject）也按失败处理，不 reject 到界面。
export function followFile(
  task: string,
  attempt: string,
  path: string,
  cursor?: string,
  follow: boolean = true
): Promise<HttpReply<FileData>> {
  const client = liveClient();
  if (client) {
    const query: Record<string, string | undefined> = { path };
    if (cursor != null) query.cursor = cursor;
    if (follow) query.follow = '1';
    return client
      .getRaw<FileData>(`/api/v1/attempts/${encodeURIComponent(task)}/${encodeURIComponent(attempt)}/file`, query, 60)
      .then(
        (reply) => ({
          status: reply.status,
          body: isEnvelope(reply.body)
            ? (reply.body as unknown as Envelope<FileData>)
            : badEnvelope<FileData>('ERROR: 服务的响应不是跟随页（不是七字段信封）'),
        }),
        () => ({ status: 0, body: badEnvelope<FileData>('ERROR: 没有收到服务的回应') }),
      );
  }
  // 夹具模式不支持跟随读：回 400 与缺数据信封（真实路径不会走到这里）。
  return Promise.resolve({ status: 400, body: badEnvelope<FileData>('ERROR: 夹具模式不支持跟随读') });
}

export function getRoles(): Promise<Envelope<RolesData>> {
  const client = liveClient();
  if (client) return client.get<RolesData>('/api/v1/roles', undefined, 30);
  return read(['config', 'role', 'show'], () => okEnvelope(['config', 'role', 'show'], clone(rolesJson)));
}

const mockProfileBindings = new Map<string, string | null>();
let mockAddedProfiles: Array<ProfilesData['profiles'][number] & { account?: string }> = [];

export function resetMockProfileBindingsForTests(): void {
  mockProfileBindings.clear();
  mockAddedProfiles = [];
}

export function getProfiles(): Promise<Envelope<ProfilesData>> {
  const client = liveClient();
  if (client) return client.get<ProfilesData>('/api/v1/profiles', undefined, 30);
  return read(['config', 'profile', 'show'], () => {
    const base = clone(profilesJson) as { profiles: Array<ProfilesData['profiles'][number] & { account?: string }> };
    const merged = [...base.profiles, ...clone(mockAddedProfiles)].map((prof) => {
      if (!mockProfileBindings.has(prof.id)) return prof;
      const bound = mockProfileBindings.get(prof.id) ?? null;
      const next = { ...prof };
      if (bound) {
        next.account = bound;
      } else {
        delete next.account;
      }
      return next;
    });
    return okEnvelope(['config', 'profile', 'show'], { profiles: merged } as ProfilesData);
  });
}

export function getPresets(): Promise<Envelope<PresetsData>> {
  const client = liveClient();
  if (client) return client.get<PresetsData>('/api/v1/presets', undefined, 30);
  return read(['config', 'preset', 'list'], () =>
    okEnvelope(['config', 'preset', 'list'], clone(presetsJson)),
  );
}

export function getConfig(): Promise<Envelope<ConfigData>> {
  const client = liveClient();
  if (client) return client.get<ConfigData>('/api/v1/config', undefined, 30);
  return read(['config', 'show', '--json'], (mode) =>
    okEnvelope(['config', 'show', '--json'], mode === 'empty' ? { decisions: null, keys: [] } : clone(CONFIG_MOCK)),
  );
}

export function getHubRoles(): Promise<Envelope<HubRolesData>> {
  const client = liveClient();
  if (client) return client.get<HubRolesData>('/api/v1/hub/roles', undefined, 30);
  return read(['config', 'hub', 'show', '--json'], () =>
    okEnvelope(['config', 'hub', 'show', '--json'], clone(HUB_ROLES_POSTS)),
  );
}

// 七端与信箱：真实模式 GET /api/v1/hub/status（30 秒），服务的信封原样透传、失败不回落桩；桩模式走 read()
// （?mock= 的 loading/error 先于情景），empty 时给空样例（一个主任务都没有、未读全 0）。
export function getHubStatus(): Promise<Envelope<HubStatusData>> {
  const client = liveClient();
  if (client) return client.get<HubStatusData>('/api/v1/hub/status', undefined, 30);
  return read(['config', 'hub', 'status', '--json'], (mode) =>
    okEnvelope(['config', 'hub', 'status', '--json'], mode === 'empty' ? clone(EMPTY_HUB_STATUS) : clone(HUB_STATUS_DATA)),
  );
}

// 七端各岗位用量：真实模式 GET /api/v1/hub/metrics（30 秒，不收参数），服务的信封原样透传、失败不回落桩；
// 桩模式走 read()（?mock= 的 loading/error 先于情景），empty 时给空样例（一个工人都没有、合计回合为 0）。
export function getHubMetrics(): Promise<Envelope<HubMetricsData>> {
  const client = liveClient();
  if (client) return client.get<HubMetricsData>('/api/v1/hub/metrics', undefined, 30);
  return read(['config', 'hub', 'metrics', '--json'], (mode) =>
    okEnvelope(['config', 'hub', 'metrics', '--json'], mode === 'empty' ? clone(EMPTY_HUB_METRICS) : clone(HUB_METRICS_DATA)),
  );
}

// 一个主任务的回合：真实模式 GET /api/v1/hub/turns（30 秒），last 只截行、totals 仍数全部；信封原样透传。
export function getHubTurns(task: string, last?: number): Promise<Envelope<HubTurnsData>> {
  const client = liveClient();
  if (client) return client.get<HubTurnsData>('/api/v1/hub/turns', { task, last: last === undefined ? undefined : String(last) }, 30);
  const command = ['config', 'hub', 'turns', `--task=${task}`, ...(last === undefined ? [] : [`--last=${last}`]), '--json'];
  return read(command, (mode) =>
    okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_TURNS) : clone(last === undefined ? HUB_TURNS_DATA : HUB_TURNS_TRUNCATED)),
  );
}

// 一个主任务的材料：真实模式 GET /api/v1/hub/reports（30 秒），信封原样透传、失败不回落桩。
export function getHubReports(task: string, stage?: string): Promise<Envelope<HubReportsData>> {
  const client = liveClient();
  if (client) return client.get<HubReportsData>('/api/v1/hub/reports', { task, stage }, 30);
  const command = ['config', 'hub', 'reports', `--task=${task}`, ...(stage === undefined ? [] : [`--stage=${stage}`]), '--json'];
  return read(command, (mode) =>
    okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_REPORTS) : clone(HUB_REPORTS_DATA)),
  );
}

// 一个主任务的信件往来：真实模式 GET /api/v1/hub/letters/<任务号>（30 秒），服务的信封原样透传、失败不回落桩；
// 桩模式走 read()（?mock= 的 loading/error 先于情景），empty 时给空样例（这个主任务还没有信）。
export function getHubLetters(task: string): Promise<Envelope<HubLettersData>> {
  const client = liveClient();
  if (client) return client.get<HubLettersData>(`/api/v1/hub/letters/${encodeURIComponent(task)}`, undefined, 30);
  return read(['config', 'hub', 'letters', `--task=${task}`, '--json'], (mode) =>
    okEnvelope(['config', 'hub', 'letters', `--task=${task}`, '--json'], mode === 'empty' ? clone(EMPTY_HUB_LETTERS) : clone(HUB_LETTERS_DATA)),
  );
}

// 站主收件箱：真实模式 GET /api/v1/hub/inbox（30 秒），未读那次带查询参数 unread=1；服务的信封原样透传、失败不回落桩；
// 桩模式走 read()（?mock= 的 loading/error 先于情景），empty 时给空样例，未读那次给未读那一份（unread_only 为真）。
export function getHubInbox(unreadOnly: boolean): Promise<Envelope<HubInboxData>> {
  const client = liveClient();
  if (client) return client.get<HubInboxData>('/api/v1/hub/inbox', unreadOnly ? { unread: '1' } : undefined, 30);
  const command = ['config', 'hub', 'letters', '--to=站主', '--last=200', ...(unreadOnly ? ['--unread'] : []), '--json'];
  return read(command, (mode) =>
    okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_INBOX) : clone(unreadOnly ? HUB_INBOX_UNREAD : HUB_INBOX_DATA)),
  );
}

export function diffPresets(a: string, b: string): Promise<Envelope<PresetDiffData>> {
  const client = liveClient();
  if (client) {
    const path = `/api/v1/presets/${encodeURIComponent(a)}/diff/${encodeURIComponent(b)}`;
    return client.get<PresetDiffData>(path, undefined, 30);
  }
  const command = ['config', 'preset', 'diff', a, b];
  return read(command, () =>
    a === 'default' && b === 'economy'
      ? okEnvelope(command, clone(presetDiffJson))
      : missingEnvelope(command, `${a} → ${b}`),
  );
}

export function getRuntimes(): Promise<Envelope<RuntimesData>> {
  const client = liveClient();
  if (client) return client.get<RuntimesData>('/api/v1/runtimes', undefined, 30);
  return read(['config', 'runtime', 'list'], (mode) =>
    okEnvelope(['config', 'runtime', 'list'], mode === 'empty' ? clone(EMPTY_RUNTIMES) : clone(runtimesJson)),
  );
}

// Quizs 两个读函数：真实模式分别 GET /api/v1/quizs/providers（60 秒）与 /api/v1/quizs/live（150 秒），
// 服务的信封原样透传、失败不回落桩；桩模式走 read()（?mock= 的 loading/error 先于情景），情景由 mock/quizs.ts
// 按 ?quizs= 给出（broken 时 providers 是 ok:false、退出码 1 的错误信封）。
export function getQuizsProviders(): Promise<Envelope<QuizsProvidersData>> {
  const client = liveClient();
  if (client) return client.get<QuizsProvidersData>('/api/v1/quizs/providers', undefined, 60);
  return read(['config', 'quizs', 'providers', '--json'], () => quizsProvidersEnvelope());
}

export function getQuizsLive(): Promise<Envelope<QuizsLiveData>> {
  const client = liveClient();
  if (client) return client.get<QuizsLiveData>('/api/v1/quizs/live', undefined, 150);
  return read(['config', 'quizs', 'live', '--json'], () => quizsLiveEnvelope());
}

export function getPlugins(): Promise<Envelope<PluginsData>> {
  const client = liveClient();
  if (client) return client.get<PluginsData>('/api/v1/plugins', undefined, 30);
  return read(['plugins', 'list'], (mode) =>
    okEnvelope(['plugins', 'list'], mode === 'empty' ? clone(EMPTY_PLUGINS) : clone(pluginsJson)),
  );
}

export function getHistory(): Promise<Envelope<HistoryData>> {
  const client = liveClient();
  if (client) return client.get<HistoryData>('/api/v1/config/history', undefined, 30);
  return read(['config', 'history'], (mode) =>
    okEnvelope(['config', 'history'], mode === 'empty' ? clone(EMPTY_HISTORY) : clone(historyJson)),
  );
}

export function getUsage(): Promise<Envelope<UsageData>> {
  const client = liveClient();
  if (client) return client.get<UsageData>('/api/v1/usage', undefined, 120);
  return read(['logs', 'usage'], () => okEnvelope(['logs', 'usage'], clone(usageJson)));
}

export function listSecrets(): Promise<Envelope<SecretsData>> {
  const client = liveClient();
  if (client) return client.get<SecretsData>('/api/v1/secrets', undefined, 120);
  return read(['config', 'show'], (mode) =>
    okEnvelope(['config', 'show'], mode === 'empty' ? clone(EMPTY_SECRETS) : clone(secretsJson)),
  );
}

// 只读数据页二的两个读函数（原在 pages/readonly2/common-readers.ts，页面仍从那里引入）：
// 真实分支读服务并归一化形状，夹具分支逐字保留原来的 command、报缺原文与深拷贝。
export function getHistoryEntry(n: number): Promise<Envelope<HistoryEntryData>> {
  const client = liveClient();
  if (client) {
    return client.get<HistoryEntryData>(`/api/v1/config/history/${n}`, undefined, 30).then((env) =>
      mapped(env, toHistoryEntryData),
    );
  }
  const command = ['config', 'history', 'show', String(n)];
  return read(command, () =>
    Object.prototype.hasOwnProperty.call(HISTORY_ENTRIES, n)
      ? okEnvelope(command, clone(HISTORY_ENTRIES[n]))
      : missingEnvelope(command, String(n)),
  );
}

export function getPlugin(id: string): Promise<Envelope<PluginShowData>> {
  const client = liveClient();
  if (client) {
    return client.get<PluginShowData>(`/api/v1/plugins/${encodeURIComponent(id)}`, undefined, 30).then((env) =>
      mapped(env, toPluginShowData),
    );
  }
  const command = ['plugins', 'show', id];
  return read(command, () =>
    Object.prototype.hasOwnProperty.call(PLUGIN_SHOWS, id)
      ? okEnvelope(command, clone(PLUGIN_SHOWS[id]))
      : missingEnvelope(command, id),
  );
}

// 写函数：预览、查操作，加 A 片四个、B 片四个、七端岗位两个与本片三个（登记运行时、改角色绑定）。演示数据由 mock/writes.ts 按 ?write= 情景生成，不联网。
// preview 的参数放宽成 WriteArgs：旧调用点传 Record<string,string> 仍然合法，行为不变。
// 真实模式（liveClient() 非 null）下走服务的写路由：预览 POST /api/v1/preview、执行各走自己的写路由
// （服务端时限 90 秒）、断线时查 GET /api/v1/operations/<确认号>；拿不到回应时 reject（同桩的 drop-*）。
export function preview(action: WriteAction, args: WriteArgs): Promise<HttpReply<PreviewData>> {
  const client = liveClient();
  if (client) {
    return client
      .post<PreviewData>('/api/v1/preview', { action, args: writeArgs(args, action) }, PREVIEW_TIMEOUT_SECONDS)
      .then(mappedPreview);
  }
  return mockPreview(action, args);
}

export function getOperation(id: string): Promise<HttpReply<OperationView>> {
  const client = liveClient();
  if (client) {
    return client
      .getRaw<unknown>(`/api/v1/operations/${encodeURIComponent(id)}`, undefined, OPERATION_TIMEOUT_SECONDS)
      .then((reply) =>
        reply.status === 200
          ? { status: 200, body: okEnvelope<OperationView>([], toOperationView(reply.body)) }
          : { status: reply.status, body: reply.body as Envelope<OperationView> },
      );
  }
  return mockGetOperation(id);
}

// 作业接口（本片三个）：创建作业、查作业终态、取消作业。作业对象不是信封（八键），
// 不能归成信封：创建与取消走 postRaw（正文原样交回），查询走 getRaw。桩分支转 src/mock/jobs.ts。
// 时限 15/15/30 秒是客户端等回应的时限（服务端内核命令时限另见 JOB_TIMEOUTS，取消要等服务端等子进程树结束故宽些）。
// startJob 的第二个参数是这一类作业的对象：探测、列模型是 runtime id，按版本记录核验（doctor-record）是 <task>.vN。
export function startJob(kind: JobKind, runtime?: string): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    // 服务要扁平正文、键恰好（多一个键回 400）：扫描与不带值的 doctor 只有 kind，探测与列模型带 runtime id，
    // 按版本记录核验带的那个值在服务那边叫 record（缺了它或不合 PLAN_KEY_RE 回 400）。
    const body = kind === 'doctor-record' && runtime != null && runtime !== ''
      ? { kind, record: runtime }
      : kind === 'runtime-scan' || runtime == null || runtime === '' ? { kind } : { kind, runtime };
    return client
      .postRaw<unknown>('/api/v1/jobs', body, 15)
      .then((reply) =>
        reply.status === 201
          ? { status: 201, body: okEnvelope<JobView>([], toJobView(reply.body)) }
          : { status: reply.status, body: reply.body as Envelope<JobView> },
      );
  }
  return mockStartJob(kind, runtime);
}

export function getJob(id: string): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client
      .getRaw<unknown>(`/api/v1/jobs/${encodeURIComponent(id)}`, undefined, 15)
      .then((reply) =>
        reply.status === 200
          ? { status: 200, body: okEnvelope<JobView>([], toJobView(reply.body)) }
          : { status: reply.status, body: reply.body as Envelope<JobView> },
      );
  }
  if (id.startsWith('mock-integrate-')) return mockGetIntegratePreviewJob(id);
  if (id.startsWith('mock-self-iterate-')) return Promise.resolve(mockGetSelfIterateJob(id));
  if (id.startsWith('mock-hub-run-') || id.startsWith('mock-formal-integrate-')) return mockGetWorkbenchJob(id);
  return mockGetJob(id);
}

export function cancelJob(id: string): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client
      .postRaw<unknown>(`/api/v1/jobs/${encodeURIComponent(id)}/cancel`, {}, 30)
      .then((reply) =>
        reply.status === 200
          ? { status: 200, body: okEnvelope<JobView>([], toJobView(reply.body)) }
          : { status: reply.status, body: reply.body as Envelope<JobView> },
      );
  }
  if (id.startsWith('mock-integrate-')) return mockCancelIntegratePreviewJob(id);
  if (id.startsWith('mock-self-iterate-')) return Promise.resolve(mockCancelSelfIterateJob(id));
  if (id.startsWith('mock-hub-run-') || id.startsWith('mock-formal-integrate-')) return mockCancelWorkbenchJob(id);
  return mockCancelJob(id);
}

export function previewSmoke(params: SmokeParams): Promise<HttpReply<SmokePreview>> {
  const client = liveClient();
  if (client) return client.post<SmokePreview>('/api/v1/smoke/preview', { provider: params.provider, model: params.model, thinking: params.thinking, timeout: params.timeout }, 30);
  return mockPreviewSmoke(params);
}

export function startSmokeJob(params: SmokeParams): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client.postRaw<unknown>('/api/v1/smoke/jobs', { provider: params.provider, model: params.model, thinking: params.thinking, timeout: params.timeout }, 15)
      .then((reply) => reply.status === 201
        ? { status: 201, body: okEnvelope<JobView>([], toJobView(reply.body)) }
        : { status: reply.status, body: reply.body as Envelope<JobView> });
  }
  return mockStartSmokeJob(params);
}

export function startIntegratePreviewJob(task: string, attempt: string): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client.postRaw<unknown>(`/api/v1/attempts/${encodeURIComponent(task)}/${encodeURIComponent(attempt)}/integrate-preview`, {}, 15)
      .then((reply) => reply.status === 201
        ? { status: 201, body: okEnvelope<JobView>([], toJobView(reply.body)) }
        : { status: reply.status, body: reply.body as Envelope<JobView> });
  }
  return mockStartIntegratePreviewJob(task, attempt);
}

export function usePreset(name: string, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/presets/${encodeURIComponent(name)}/use`,
      { confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockUsePreset(name, confirmation);
}

export function setPluginEnabled(id: string, enabled: boolean, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    const path = enabled
      ? `/api/v1/plugins/${encodeURIComponent(id)}/enable`
      : `/api/v1/plugins/${encodeURIComponent(id)}/disable`;
    return client.post<null>(path, { confirmation }, WRITE_TIMEOUT_SECONDS);
  }
  return mockSetPluginEnabled(id, enabled, confirmation);
}

// B 片四个写函数：删除方案/profile/运行时与回滚；确认号与参数核对在 mock 侧（第二节）。
export function removePreset(name: string, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/presets/${encodeURIComponent(name)}/remove`,
      { confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockRemovePreset(name, confirmation);
}

export function removeProfile(profile: string, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/profiles/${encodeURIComponent(profile)}/remove`,
      { confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockRemoveProfile(profile, confirmation);
}

export function removeRuntime(runtime: string, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/runtimes/${encodeURIComponent(runtime)}/remove`,
      { confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockRemoveRuntime(runtime, confirmation);
}

// config.rollback 的编号走路径段（十进制写法），正文只有确认号；服务从路径取这个 JSON 数字。
export function rollback(number: number, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/config/rollback/${encodeURIComponent(String(number))}`,
      { confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockRollback(number, confirmation);
}

// 本片两个写函数：新建与编辑 profile。参数键名与服务侧 WRITE_ACTIONS 一一对应（profile/runtime/model/thinking/credential_env）；
// profile 是路径参数，不重复传进正文；credential_env 为空数组时不传这个键（服务侧空数组不合法）；
// 数组按顺序原样传给服务，不拼成字符串。确认号与参数核对在 mock 侧。
export function addProfile(
  args: {
    profile: string;
    runtime: string;
    model: string;
    thinking?: string;
    credential_env?: string[];
    account?: string;
  },
  confirmation: string
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/profiles/${encodeURIComponent(args.profile)}/add`,
      profileBody(args, confirmation, 'profile.add'),
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockAddProfile(args, confirmation).then((reply) => {
    if (reply.status === 200 && reply.body.ok) {
      const slash = args.model.indexOf('/');
      const provider = slash >= 0 ? args.model.slice(0, slash) : 'custom-api';
      const model = slash >= 0 ? args.model.slice(slash + 1) : args.model;
      const boundAccount = args.account && args.account.trim() !== '' ? args.account.trim() : undefined;
      const added: ProfilesData['profiles'][number] & { account?: string } = {
        id: args.profile,
        runtime: args.runtime,
        adapter: args.runtime,
        provider,
        model,
        options: { thinking: args.thinking ?? 'high' },
        credential_env: args.credential_env ?? [],
        ...(boundAccount ? { account: boundAccount } : {}),
      };
      mockAddedProfiles = [...mockAddedProfiles.filter((p) => p.id !== args.profile), added];
      if (args.account !== undefined) {
        mockProfileBindings.set(args.profile, boundAccount ?? null);
      }
    }
    return reply;
  });
}

export function editProfile(
  args: {
    profile: string;
    runtime?: string;
    model?: string;
    thinking?: string;
    credential_env?: string[];
    account?: string;
  },
  confirmation: string
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/profiles/${encodeURIComponent(args.profile)}/edit`,
      profileBody(args, confirmation, 'profile.edit'),
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockEditProfile(args, confirmation).then((reply) => {
    if (reply.status === 200 && reply.body.ok && args.account !== undefined) {
      const nextAccount = args.account.trim() !== '' ? args.account.trim() : null;
      mockProfileBindings.set(args.profile, nextAccount);
    }
    return reply;
  });
}

export function setDecisionsMode(mode: 'off' | 'shadow' | 'on', confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>('/api/v1/config/decisions', { mode, confirmation }, WRITE_TIMEOUT_SECONDS);
  }
  return mockSetDecisionsMode(mode, confirmation);
}

// 七端岗位两个写函数：hub.set 的正文带 profile 与可选的 fallback（post 是路径参数，不重复传）；
// hub.unset 只有确认号。确认号与参数核对在 mock 侧。
export function setHubRole(
  args: { post: string; profile: string; fallback?: string },
  confirmation: string
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    const w: WriteArgs = { profile: args.profile };
    if (args.fallback !== undefined) w.fallback = args.fallback;
    return client.post<null>(
      `/api/v1/hub/roles/${encodeURIComponent(args.post)}`,
      { ...writeArgs(w), confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockSetHubRole(args, confirmation);
}

export function unsetHubRole(post: string, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      `/api/v1/hub/roles/${encodeURIComponent(post)}/unset`,
      { confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockUnsetHubRole(post, confirmation);
}

// 角色绑定写函数（本片一个）：role 是路径参数，不重复传进正文；target 之外只带给了才有的 host 与
// cadence_seconds（内核整条替换绑定，这两个键不传就丢）。确认号与参数核对在 mock 侧。
export function setRoleBinding(
  args: { role: string; target: string; host?: string; cadence_seconds?: string },
  confirmation: string
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    const w: WriteArgs = { target: args.target };
    if (args.host !== undefined) w.host = args.host;
    if (args.cadence_seconds !== undefined) w.cadence_seconds = args.cadence_seconds;
    return client.post<null>(
      `/api/v1/roles/${encodeURIComponent(args.role)}`,
      { ...writeArgs(w), confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockSetRoleBinding(args, confirmation);
}

// 本片一个写函数：登记运行时。runtime 是路径参数，不重复传进正文；command 为空数组时不传这个键
// （服务侧空数组不合法，等于「命令留空不传」）；界面不传 force——同一个 id 已登记为别的适配器时由内核拒绝。
// 确认号与参数核对在 mock 侧。
export function addRuntime(
  args: { runtime: string; adapter: string; command?: string[] },
  confirmation: string
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    const w: WriteArgs = { adapter: args.adapter };
    if (args.command !== undefined) w.command = args.command;
    return client.post<null>(
      `/api/v1/runtimes/${encodeURIComponent(args.runtime)}/add`,
      { ...writeArgs(w), confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockAddRuntime(args, confirmation);
}

// 本片一个写函数：把当前角色绑定存成方案。name 是路径参数，不重复传进正文（服务会把路径参数压正文）；
// roles 一律显式带（全选也带），description 非空才带，force 只在「重名且勾了覆盖」时才带（值 'true'，writeArgs 转成 JSON 布尔 true）。
// 预览与执行共用 writeArgs 这一份规则（否则服务按确认号记的 argv 与这次的 argv 对不上，回 409）。确认号与参数核对在 mock 侧。
export function savePreset(
  args: { name: string; roles: string[]; description?: string; force?: string },
  confirmation: string
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    const w: WriteArgs = { roles: args.roles };
    if (args.description !== undefined) w.description = args.description;
    if (args.force !== undefined) w.force = args.force;
    return client.post<null>(
      `/api/v1/presets/${encodeURIComponent(args.name)}/save`,
      { ...writeArgs(w), confirmation },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockSavePreset(args, confirmation);
}

// 插件核对（T076）：plugins verify --json 的一行（id、锁、资源、问题）与整份结果。
export interface PluginsVerifyRow {
  id: string;
  lock: string;
  resource: string | null;
  problems: string[];
}

export interface PluginsVerifyData {
  ok: boolean;
  plugins_root_link: boolean;
  plugins: PluginsVerifyRow[];
  not_installed: string[];
  problems: string[];
}

// 插件核对：不带 id 核全部，带 id 只核那一项（查询参数 id，transport 跳过 undefined 的键）。
export function verifyPlugins(id?: string): Promise<Envelope<PluginsVerifyData>> {
  const client = liveClient();
  if (client) {
    return client.get<PluginsVerifyData>('/api/v1/plugins-verify', id === undefined ? undefined : { id }, 30);
  }
  const command = id === undefined ? ['plugins', 'verify', '--json'] : ['plugins', 'verify', id, '--json'];
  // 桩按 id 过滤：id 在表里只给那一行，不在表里给报缺信封（照 getPlugin 的写法）；?mock=empty 给空样例。
  return read(command, (mode) => {
    const data = mode === 'empty' ? EMPTY_PLUGINS_VERIFY : PLUGINS_VERIFY_DATA;
    if (id === undefined) return okEnvelope(command, clone(data));
    const row = data.plugins.find((item) => item.id === id);
    if (row === undefined) return missingEnvelope(command, id);
    return okEnvelope(command, { ...clone(data), plugins: [clone(row)] });
  });
}

// ---- 站主回信（本片两个函数，不进 WriteAction 联合）------------------------------------------------------------------------
// 回信不是配置写动作，PreviewData 的形状也对不上（内核的 hub.reply 预览交出的是一封回信的六项内容），所以另起两个函数：
// 预览 POST /api/v1/preview（顶层只许 action 与 args，多一个键服务回 400），确认 POST /api/v1/hub/inbox/<信件编号>/reply
// （信件编号是路径参数，服务会压进正文，所以正文里不再带 reply_to）。时限照服务的 PREVIEW_TIMEOUT = 30 与 WRITE_TIMEOUT = 90。

// 回信的入参：task 是主任务号（内核 --task 只认主任务号，带阶段后缀的由界面取开头那一截），reply_to 是被回的信件编号。
export interface HubReplyArgs {
  task: string;
  reply_to: string;
  text: string;
  decision?: boolean;
  rework?: string;
}

// 预览里那一封回信的六项内容（内核 hub.reply 的 preview 对象，服务剥掉 state 与 confirmation 后透传）。
export interface HubReplyPreview {
  from: string;
  to: string;
  type: string;
  task_id: string;
  in_reply_to: string;
  decision: boolean;
  rework: string | null;
  carry: string | null;
  facts_checked: boolean;
  chars: number;
  sha256_12: string;
}

// 预览信封的 data：内核那一层在 data.preview 里，六项内容在 data.preview.preview 里（两层），确认号在 data.confirmation。
export interface HubReplyPreviewData {
  preview: HubReplyPreview;
  confirmation: string;
}

// 回信结果（内核 --json 的 stdout）：送达号与审计号；解析不出时两项都是 null（界面走退回文案）。
export interface HubReplyReceipt {
  delivered: string | null;
  audit: string | null;
}

// 预览的正文：五个键，decision 与 rework 只在有值时出现（服务侧是可选键，不给就不传）。
function previewArgs(args: HubReplyArgs): Record<string, unknown> {
  const out: Record<string, unknown> = { task: args.task, reply_to: args.reply_to, text: args.text };
  if (args.decision !== undefined) out.decision = args.decision;
  if (args.rework !== undefined) out.rework = args.rework;
  return out;
}

export function previewHubReply(args: HubReplyArgs): Promise<HttpReply<HubReplyPreviewData>> {
  const client = liveClient();
  if (client) {
    return client
      .post<unknown>('/api/v1/preview', { action: 'hub.reply', args: previewArgs(args) }, PREVIEW_TIMEOUT_SECONDS)
      .then((reply) => {
        const row = reply.body.data as { preview?: { preview?: HubReplyPreview }; confirmation?: string } | null;
        const nested = row === null || row.preview === undefined ? null : row.preview.preview;
        const inner = nested === undefined ? null : nested;
        const confirmationText = row === null ? null : row.confirmation;
        if (reply.status !== 200 || !reply.body.ok || inner === null || typeof confirmationText !== 'string') {
          return { status: reply.status, body: { ...reply.body, data: null } };
        }
        return {
          status: reply.status,
          body: { ...reply.body, data: { preview: inner, confirmation: confirmationText } },
        };
      });
  }
  return mockHubReplyPreview(args);
}

export function sendHubReply(args: HubReplyArgs, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      '/api/v1/hub/inbox/' + encodeURIComponent(args.reply_to) + '/reply',
      {
        task: args.task,
        text: args.text,
        ...(args.decision !== undefined ? { decision: args.decision } : {}),
        ...(args.rework !== undefined ? { rework: args.rework } : {}),
        confirmation
      },
      WRITE_TIMEOUT_SECONDS
    );
  }
  return mockHubReplySend(args, confirmation);
}

// 回信结果：output 是内核 --json 的 stdout 非空行（indent=2 的多行 JSON），拼起来 JSON.parse 取 delivered 与 audit；
// 解析不出或字段不是字符串时两项都给 null（notes 不取）。
export function parseHubReplyReceipt(output: readonly string[]): HubReplyReceipt {
  let row: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(output.join('\n'));
    if (typeof parsed === 'object' && parsed !== null) row = parsed as Record<string, unknown>;
  } catch {
    row = null;
  }
  return {
    delivered: typeof row?.delivered === 'string' ? row.delivered : null,
    audit: typeof row?.audit === 'string' ? row.audit : null,
  };
}

// ---- 停止主任务（本片两个函数，不进 WriteAction 联合）------------------------------------------------------------------------
// 预览与回信一样打 /api/v1/preview，确认打 /api/v1/hub/tasks/<任务号>/stop；服务剥掉预览顶层的 state 后，
// 六项内容在 data.preview.preview 里，确认号在 data.confirmation。回执形状与回信相同，仍用 parseHubReplyReceipt。
export interface HubStopArgs {
  task: string;
  text: string;
}

export interface HubStopPreview {
  from: string;
  to: string;
  task_id: string;
  type: string;
  chars: number;
  sha256_12: string;
}

export interface HubStopPreviewData {
  preview: HubStopPreview;
  confirmation: string;
}

export function previewHubStop(args: HubStopArgs): Promise<HttpReply<HubStopPreviewData>> {
  const client = liveClient();
  if (client) {
    return client
      .post<unknown>('/api/v1/preview', { action: 'hub.stop', args: { task: args.task, text: args.text } }, PREVIEW_TIMEOUT_SECONDS)
      .then((reply) => {
        const row = reply.body.data as { preview?: { preview?: HubStopPreview }; confirmation?: string } | null;
        const nested = row === null || row.preview === undefined ? null : row.preview.preview;
        const inner = nested === undefined ? null : nested;
        const confirmationText = row === null ? null : row.confirmation;
        if (reply.status !== 200 || !reply.body.ok || inner === null || typeof confirmationText !== 'string') {
          return { status: reply.status, body: { ...reply.body, data: null } };
        }
        return {
          status: reply.status,
          body: { ...reply.body, data: { preview: inner, confirmation: confirmationText } },
        };
      });
  }
  return mockHubStopPreview(args);
}

export function sendHubStop(args: HubStopArgs, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      '/api/v1/hub/tasks/' + encodeURIComponent(args.task) + '/stop',
      { task: args.task, text: args.text, confirmation },
      WRITE_TIMEOUT_SECONDS
    );
  }
  return mockHubStopSend(args, confirmation);
}

// ---- 追加主任务预算（本片三个函数，不进 WriteAction 联合）----------------------------------------------------------------
// 预览与停止一样打 /api/v1/preview，确认打 /api/v1/hub/tasks/<任务号>/budget；服务把内核那一层放在
// data.preview.preview，notes 在 data.preview.notes，确认号在 data.confirmation。回执仍由内核 --json 的多行 stdout 拼出来。
export interface HubBudgetArgs {
  task: string;
  attempts: number;
  reason: string;
}

export interface HubBudgetPreview {
  task_id: string;
  version: [number, number];
  attempts_used: number;
  max_attempts_total: [number | null, number];
  max_wall_seconds_total: [number | null, number];
  chars: number;
  sha256_12: string;
}

export interface HubBudgetPreviewData {
  preview: HubBudgetPreview;
  notes: string[];
  confirmation: string;
}

export interface HubBudgetReceipt {
  contract: string | null;
  attempts: number | null;
  audit: string | null;
  queued: boolean;
  notes: string[];
}

function isHubBudgetPreview(value: unknown): value is HubBudgetPreview {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  const pair = (item: unknown, firstNullable: boolean): boolean => {
    if (!Array.isArray(item) || item.length !== 2) return false;
    const first = item[0];
    return (typeof first === 'number' || (firstNullable && first === null)) && typeof item[1] === 'number';
  };
  return typeof row.task_id === 'string'
    && pair(row.version, false)
    && typeof row.attempts_used === 'number'
    && pair(row.max_attempts_total, true)
    && pair(row.max_wall_seconds_total, true)
    && typeof row.chars === 'number'
    && typeof row.sha256_12 === 'string';
}

export function previewHubBudget(args: HubBudgetArgs): Promise<HttpReply<HubBudgetPreviewData>> {
  const client = liveClient();
  if (client) {
    return client
      .post<unknown>('/api/v1/preview', { action: 'hub.budget', args: { task: args.task, attempts: args.attempts, reason: args.reason } }, PREVIEW_TIMEOUT_SECONDS)
      .then((reply) => {
        const row = reply.body.data as { preview?: { preview?: unknown; notes?: unknown }; confirmation?: unknown } | null;
        const inner = row?.preview?.preview;
        const notes = row?.preview?.notes;
        const confirmationText = row?.confirmation;
        if (reply.status !== 200 || !reply.body.ok || !isHubBudgetPreview(inner) || typeof confirmationText !== 'string') {
          return { status: reply.status, body: { ...reply.body, data: null } };
        }
        return {
          status: reply.status,
          body: {
            ...reply.body,
            data: {
              preview: inner,
              notes: Array.isArray(notes) ? notes as string[] : [],
              confirmation: confirmationText,
            },
          },
        };
      });
  }
  return mockHubBudgetPreview(args);
}

export function sendHubBudget(args: HubBudgetArgs, confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      '/api/v1/hub/tasks/' + encodeURIComponent(args.task) + '/budget',
      { task: args.task, attempts: args.attempts, reason: args.reason, confirmation },
      WRITE_TIMEOUT_SECONDS
    );
  }
  return mockHubBudgetSend(args, confirmation);
}

export function parseHubBudgetReceipt(output: readonly string[]): HubBudgetReceipt {
  let row: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(output.join('\n'));
    if (typeof parsed === 'object' && parsed !== null) row = parsed as Record<string, unknown>;
  } catch {
    row = null;
  }
  return {
    contract: typeof row?.contract === 'string' ? row.contract : null,
    attempts: typeof row?.attempts === 'number' && Number.isInteger(row.attempts) ? row.attempts : null,
    audit: typeof row?.audit === 'string' ? row.audit : null,
    queued: row?.queued === true,
    notes: Array.isArray(row?.notes) ? row.notes.filter((note): note is string => typeof note === 'string') : [],
  };
}

export interface HubRecheckPreview {
  task_id: string;
  attempt: string;
  stage: string | null;
  interrupted: boolean | null;
  attempt_state: string | null;
  run_exit: number | null;
  last_check: { check_ok: boolean | null; check_exit: number | null; status: string | null; scope_violations: number | null } | null;
  heavy_lane: boolean | null;
  lane_holder: string | null;
}

export interface HubRecheckPreviewData {
  preview: HubRecheckPreview;
  notes: string[];
  confirmation: string;
}

export interface HubRecheckResult {
  task_id: string | null;
  attempt: string | null;
  check_ok: boolean | null;
  status: string | null;
  check_exit: number | null;
  scope_violations: number | null;
  audit: string | null;
  notes: string[];
}

function recheckRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function recheckText(value: unknown): string | null {
  return typeof value === 'string' && value !== '<redacted>' ? value : null;
}

function recheckBool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function recheckNumber(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

function recheckPreview(value: unknown): HubRecheckPreview | null {
  const row = recheckRecord(value);
  if (row === null || typeof row.task_id !== 'string' || typeof row.attempt !== 'string') return null;
  const last = recheckRecord(row.last_check);
  return {
    task_id: row.task_id,
    attempt: row.attempt,
    stage: recheckText(row.stage),
    interrupted: recheckBool(row.interrupted),
    attempt_state: recheckText(row.attempt_state),
    run_exit: recheckNumber(row.run_exit),
    last_check: last === null ? null : {
      check_ok: recheckBool(last.check_ok),
      check_exit: recheckNumber(last.check_exit),
      status: recheckText(last.status),
      scope_violations: recheckNumber(last.scope_violations),
    },
    heavy_lane: recheckBool(row.heavy_lane),
    lane_holder: recheckText(row.lane_holder),
  };
}

export function previewHubRecheck(task: string): Promise<HttpReply<HubRecheckPreviewData>> {
  const client = liveClient();
  if (client) {
    return client.post<unknown>('/api/v1/preview', { action: 'hub.recheck', args: { task } }, PREVIEW_TIMEOUT_SECONDS)
      .then((reply) => {
        const row = recheckRecord(reply.body.data);
        const preview = recheckPreview(recheckRecord(row?.preview)?.preview);
        const notes = recheckRecord(row?.preview)?.notes;
        const confirmation = row?.confirmation;
        if (reply.status !== 200 || !reply.body.ok || preview === null || typeof confirmation !== 'string') {
          return { status: reply.status, body: { ...reply.body, data: null } };
        }
        return { status: reply.status, body: { ...reply.body, data: {
          preview,
          notes: Array.isArray(notes) ? notes.filter((note): note is string => typeof note === 'string') : [],
          confirmation,
        } } };
      });
  }
  return mockPreviewHubRecheck(task);
}

export function startHubRecheckJob(task: string, confirmation: string): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client.postRaw<unknown>('/api/v1/hub/tasks/' + encodeURIComponent(task) + '/recheck', { confirmation }, 15)
      .then((reply) => reply.status === 201
        ? { status: 201, body: okEnvelope<JobView>([], toJobView(reply.body)) }
        : { status: reply.status, body: reply.body as Envelope<JobView> });
  }
  return mockStartHubRecheckJob(task, confirmation);
}

export function getHubRecheckJob(id: string): Promise<HttpReply<JobView>> {
  if (liveClient()) return getJob(id);
  return mockGetHubRecheckJob(id);
}

export function cancelHubRecheckJob(id: string): Promise<HttpReply<JobView>> {
  if (liveClient()) return cancelJob(id);
  return mockCancelHubRecheckJob(id);
}

export function parseHubRecheckResult(data: unknown): HubRecheckResult | null {
  const row = recheckRecord(data);
  if (row === null) return null;
  const text = (value: unknown): string | null => typeof value === 'string' && value !== '<redacted>' ? value : null;
  return {
    task_id: text(row['task_id']),
    attempt: text(row['attempt']),
    check_ok: recheckBool(row['check_ok']),
    status: text(row['status']),
    check_exit: typeof row['check_exit'] === 'number' && Number.isInteger(row['check_exit']) ? row['check_exit'] : null,
    scope_violations: typeof row['scope_violations'] === 'number' && Number.isInteger(row['scope_violations']) ? row['scope_violations'] : null,
    audit: text(row['audit']),
    notes: Array.isArray(row['notes']) ? row['notes'].filter((note): note is string => typeof note === 'string') : [],
  };
}

import { mockPreviewHubRecheck, mockStartHubRecheckJob, mockGetHubRecheckJob, mockCancelHubRecheckJob } from './mock/hub-recheck';

export interface HubSweepLast {
  head: string | null;
  at: string | null;
  exit: number | null;
  passed: boolean | null;
  flaky: string[];
  gates: number | null;
}

export interface HubSweepPreview {
  head: string | null;
  last: HubSweepLast | null;
  running: boolean;
  pending: boolean;
}

export interface HubSweepPreviewData {
  preview: HubSweepPreview;
  notes: string[];
  confirmation: string;
}

export interface HubSweepReceipt {
  pending: string | null;
  since: string | null;
  audit: string | null;
}

function hubSweepNullableText(value: unknown): string | null | undefined {
  if (value === null || value === '<redacted>') return null;
  return typeof value === 'string' ? value : undefined;
}

function hubSweepNullableNumber(value: unknown): number | null | undefined {
  if (value === null || value === '<redacted>') return null;
  return typeof value === 'number' ? value : undefined;
}

function hubSweepNullableBool(value: unknown): boolean | null | undefined {
  if (value === null || value === '<redacted>') return null;
  return typeof value === 'boolean' ? value : undefined;
}

function hubSweepPreview(value: unknown): HubSweepPreview | null {
  const row = recheckRecord(value);
  if (row === null || typeof row.running !== 'boolean' || typeof row.pending !== 'boolean') return null;
  const head = hubSweepNullableText(row.head);
  if (head === undefined) return null;
  if (row.last === null) return { head, last: null, running: row.running, pending: row.pending };
  const last = recheckRecord(row.last);
  if (last === null) return null;
  const lastHead = hubSweepNullableText(last.head);
  const at = hubSweepNullableText(last.at);
  const exit = hubSweepNullableNumber(last.exit);
  const passed = hubSweepNullableBool(last.passed);
  const gates = hubSweepNullableNumber(last.gates);
  if (lastHead === undefined || at === undefined || exit === undefined || passed === undefined || gates === undefined) return null;
  return {
    head,
    last: {
      head: lastHead,
      at,
      exit,
      passed,
      flaky: Array.isArray(last.flaky) ? last.flaky.filter((item): item is string => typeof item === 'string') : [],
      gates,
    },
    running: row.running,
    pending: row.pending,
  };
}

export function previewHubSweep(): Promise<HttpReply<HubSweepPreviewData>> {
  const client = liveClient();
  if (client) {
    return client.post<unknown>('/api/v1/preview', { action: 'hub.sweep', args: {} }, PREVIEW_TIMEOUT_SECONDS)
      .then((reply) => {
        const row = recheckRecord(reply.body.data);
        const inner = recheckRecord(row?.preview);
        const preview = hubSweepPreview(inner?.preview);
        const notes = inner?.notes;
        const confirmation = row?.confirmation;
        if (reply.status !== 200 || !reply.body.ok || preview === null || typeof confirmation !== 'string') {
          return { status: reply.status, body: { ...reply.body, data: null } };
        }
        return { status: reply.status, body: { ...reply.body, data: {
          preview,
          notes: Array.isArray(notes) ? notes.filter((note): note is string => typeof note === 'string') : [],
          confirmation,
        } } };
      });
  }
  return mockPreviewHubSweep();
}

export function sendHubSweep(confirmation: string): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) return client.post<null>('/api/v1/hub/sweep', { confirmation }, WRITE_TIMEOUT_SECONDS);
  return mockSendHubSweep(confirmation);
}

export function parseHubSweepReceipt(output: readonly string[]): HubSweepReceipt {
  let row: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(output.join('\n'));
    if (typeof parsed === 'object' && parsed !== null) row = parsed as Record<string, unknown>;
  } catch {
    row = null;
  }
  return {
    pending: typeof row?.pending === 'string' ? row.pending : null,
    since: typeof row?.since === 'string' ? row.since : null,
    audit: typeof row?.audit === 'string' ? row.audit : null,
  };
}

import { mockPreviewHubSweep, mockSendHubSweep } from './mock/hub-sweep';

// ── M3: 全局模式上下文、订阅账号管理、角色模型智能匹配 ─────────────────────────

export interface AppContextData {
  mode: 'global' | 'repo';
  repo_root: string | null;
  config_home: string;
  bound: boolean;
  global_has_customizations: boolean;
}

export const SUBSCRIPTION_OAUTH_RISK_WARNING =
  '使用订阅账号 OAuth 授权调用第三方客户端可能受服务商条款或风控策略限制；请仅授权本人账号，并注意配额与风控提示。';

export type ApiWireFormat =
  | 'openai.chat.v1'
  | 'anthropic.messages.v1'
  | 'codex.responses.v1'
  | 'gemini.codeassist.v1';

export type ProviderPresetGroup =
  | 'official_api'
  | 'cn_coding_plan'
  | 'subscription_oauth'
  | 'custom_relay';

export interface AccountProviderDescriptor {
  id: string;
  displayName: string;
  category: 'subscription' | 'api_key' | 'local';
  authModes: ('oauth_pkce' | 'setup_token' | 'device_code' | 'api_key' | 'local')[];
  defaultModels: string[];
  supportsUsage: boolean;
  tier1Implemented: boolean;
  envVar?: string;
  riskTier?: string | null;
  oauthRiskWarning?: string | null;
  defaultBaseUrl?: string | null;
  defaultApiFormat?: ApiWireFormat | null;
  websiteUrl?: string | null;
  apiKeyUrl?: string | null;
  presetGroup?: ProviderPresetGroup | null;
}

export interface ProviderPreset {
  id: string;
  provider: string;
  name: string;
  group: ProviderPresetGroup;
  authMode: 'oauth_pkce' | 'setup_token' | 'device_code' | 'api_key';
  baseUrl: string;
  apiFormat: ApiWireFormat;
  defaultModel: string;
  models: string[];
  websiteUrl?: string | null;
  apiKeyUrl?: string | null;
  description: string;
}

export interface AccountTestResult {
  reachable: boolean;
  auth_ok: boolean | null;
  http_status: number | null;
  latency_ms: number;
  endpoint: string;
  models_endpoint: string | null;
  models: string[];
  error: string | null;
  note: string | null;
  checked_at: string;
}

export type PkceSessionState = 'pending' | 'completed' | 'failed' | 'cancelled' | 'expired';

export interface PkceLoginStartData {
  session_id: string;
  authorize_url: string;
  redirect_uri: string;
  provider: string;
  account_id: string;
  state: PkceSessionState;
  flow?: 'pkce' | 'device_code';
  user_code?: string | null;
  verification_uri?: string | null;
  verification_uri_complete?: string | null;
  interval?: number | null;
  expires_in?: number | null;
}

export interface PkceLoginStatusData {
  session_id: string;
  state: PkceSessionState;
  authorize_url: string;
  account?: AccountSummary | null;
  error?: string | null;
  flow?: 'pkce' | 'device_code';
  user_code?: string | null;
  verification_uri?: string | null;
  verification_uri_complete?: string | null;
  interval?: number | null;
  expires_in?: number | null;
}

export interface HubTaskCreateArgs {
  task: string;
  slug: string;
  title: string;
  brief: string;
  tier?: 'L1' | 'L2';
  after?: string[];
  jev?: 'off' | 'advisory' | 'gating';
  no_jev?: boolean;
  cap_usd?: number;
  cap_tokens?: number;
}

export interface HubTaskCreateData {
  task: string;
  output: string[];
}

export interface AccountProvidersData {
  providers: AccountProviderDescriptor[];
  presets?: ProviderPreset[];
  stub_enabled: boolean;
}

export interface AccountUsageSnapshot {
  checked_at: string;
  status: 'ok' | 'rate_limited' | 'expired' | 'unsupported' | 'stub' | 'error';
  plan_tier?: string;
  window_5h_remaining_pct?: number;
  window_7d_remaining_pct?: number;
  reset_at?: string;
  note?: string;
}

export interface AccountSummary {
  account_id: string;
  provider: string;
  auth_mode: 'oauth_pkce' | 'device_code' | 'setup_token' | 'api_key' | 'local';
  status: 'active' | 'expiring' | 'expired' | 'missing_secret' | 'unknown';
  label?: string | null;
  email?: string | null;
  plan_tier?: string | null;
  base_url?: string | null;
  api_format?: ApiWireFormat | null;
  default_model?: string | null;
  models?: string[] | null;
  notes?: string | null;
  website_url?: string | null;
  has_secret: boolean;
  has_refresh_token: boolean;
  expires_at?: string | null;
  created_at?: string;
  updated_at?: string;
  last_usage?: AccountUsageSnapshot | null;
}

export interface AccountsListData {
  config_home?: string;
  accounts: AccountSummary[];
}

export interface MatchQuestionOption {
  value: string;
  label: string;
}

export interface MatchQuestion {
  id: string;
  code: string;
  title: string;
  options: MatchQuestionOption[];
}

export interface MatchQuestionnaireData {
  questions: MatchQuestion[];
  defaults: Record<string, string>;
  dimensions: readonly string[];
}

export interface MatchCandidateScore {
  profileId: string;
  provider: string | null;
  model: string | null;
  account: string | null;
  pool: string;
  score: number;
  matchedPattern: string | null;
}

export interface MatchRecommendationRow {
  target: string;
  recommendedProfile: string | null;
  recommendedThinking: string;
  preserved: boolean;
  preservedReason?: string;
  primaryDimension: string;
  candidates: MatchCandidateScore[];
  currentBinding: { profile?: string | null; mode?: string | null } | null;
}

export interface MatchRecommendResult {
  ok?: boolean;
  applied?: boolean;
  changed?: boolean;
  scope: string;
  includeAllDispatcher?: boolean;
  execAnchorProfile?: string | null;
  recommendations: MatchRecommendationRow[];
  changes?: { target: string; before: unknown; after: unknown }[];
}

const MOCK_PROVIDERS: AccountProviderDescriptor[] = [
  {
    id: 'claude-sub',
    displayName: 'Claude Subscription (Pro / Max)',
    category: 'subscription',
    authModes: ['oauth_pkce', 'setup_token'],
    defaultModels: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'],
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultApiFormat: 'anthropic.messages.v1',
    websiteUrl: 'https://claude.ai',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'codex-sub',
    displayName: 'Codex / ChatGPT Subscription (Plus / Pro)',
    category: 'subscription',
    authModes: ['oauth_pkce', 'setup_token'],
    defaultModels: ['gpt-5.3-codex', 'gpt-5-codex', 'gpt-5', 'o3'],
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://chatgpt.com/backend-api/codex',
    defaultApiFormat: 'codex.responses.v1',
    websiteUrl: 'https://chatgpt.com',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'gemini-oauth',
    displayName: 'Gemini Code Assist / Google OAuth',
    category: 'subscription',
    authModes: ['oauth_pkce', 'device_code', 'setup_token'],
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://cloudcode-pa.googleapis.com',
    defaultApiFormat: 'gemini.codeassist.v1',
    websiteUrl: 'https://codeassist.google',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'copilot-oauth',
    displayName: 'GitHub Copilot Subscription',
    category: 'subscription',
    authModes: ['device_code', 'oauth_pkce', 'setup_token'],
    defaultModels: ['gpt-4o', 'claude-sonnet-4', 'gpt-5'],
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://api.githubcopilot.com',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://github.com/features/copilot',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'openai-api',
    displayName: 'OpenAI Platform API Key',
    category: 'api_key',
    authModes: ['api_key'],
    defaultModels: ['gpt-5', 'o3', 'gpt-4o', 'gpt-4.1'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.openai.com',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    presetGroup: 'official_api',
  },
  {
    id: 'anthropic-api',
    displayName: 'Anthropic Console API Key',
    category: 'api_key',
    authModes: ['api_key'],
    defaultModels: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultApiFormat: 'anthropic.messages.v1',
    websiteUrl: 'https://console.anthropic.com',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
    presetGroup: 'official_api',
  },
  {
    id: 'deepseek-api',
    displayName: 'DeepSeek API Key',
    category: 'api_key',
    authModes: ['api_key'],
    defaultModels: ['deepseek-flash', 'deepseek-reasoner', 'deepseek-chat'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://api.deepseek.com',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.deepseek.com',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    presetGroup: 'official_api',
  },
  {
    id: 'stepfun-api',
    displayName: 'StepFun Step Plan API Key',
    category: 'api_key',
    authModes: ['api_key'],
    defaultModels: ['step-5'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://api.stepfun.com/step_plan/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.stepfun.com',
    apiKeyUrl: 'https://platform.stepfun.com/interface-key',
    presetGroup: 'cn_coding_plan',
  },
  {
    id: 'minimax-api',
    displayName: 'MiniMax M-Plan API Key',
    category: 'api_key',
    authModes: ['api_key'],
    defaultModels: ['MiniMax-M3.1-Flash'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://api.minimax.cn/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.minimaxi.com',
    apiKeyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    presetGroup: 'cn_coding_plan',
  },
  {
    id: 'glm-api',
    displayName: 'Zhipu GLM Coding Plan API Key',
    category: 'api_key',
    authModes: ['api_key'],
    defaultModels: ['glm-5.4', 'glm-4.7'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    presetGroup: 'cn_coding_plan',
  },
  {
    id: 'qwen-oauth',
    displayName: 'Qwen Code OAuth',
    category: 'subscription',
    authModes: ['oauth_pkce', 'device_code', 'setup_token'],
    defaultModels: ['qwen3-coder-plus', 'qwen3-max'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://portal.qwen.ai/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://chat.qwen.ai',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'cursor-sub',
    displayName: 'Cursor Subscription',
    category: 'subscription',
    authModes: ['oauth_pkce', 'setup_token'],
    defaultModels: ['claude-sonnet-4', 'gpt-5'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://api2.cursor.sh/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://cursor.com',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'windsurf-sub',
    displayName: 'Windsurf Subscription',
    category: 'subscription',
    authModes: ['oauth_pkce', 'setup_token'],
    defaultModels: ['claude-sonnet-4', 'gpt-5'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://server.codeium.com/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://windsurf.com',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'antigravity-oauth',
    displayName: 'Antigravity OAuth',
    category: 'subscription',
    authModes: ['oauth_pkce', 'setup_token'],
    defaultModels: ['gemini-2.5-pro'],
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
    defaultBaseUrl: 'https://daily-cloudcode-pa.sandbox.googleapis.com',
    defaultApiFormat: 'gemini.codeassist.v1',
    websiteUrl: 'https://antigravity.google',
    presetGroup: 'subscription_oauth',
  },
  {
    id: 'custom-api',
    displayName: 'Custom Relay / Compatible API',
    category: 'api_key',
    authModes: ['api_key'],
    defaultModels: ['gpt-5', 'claude-sonnet-4-20250514', 'deepseek-chat'],
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: '',
    defaultApiFormat: 'openai.chat.v1',
    presetGroup: 'custom_relay',
  },
];

const MOCK_PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'custom-openai',
    provider: 'custom-api',
    name: '自定义 OpenAI 兼容',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: '',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'gpt-5',
    models: ['gpt-5', 'gpt-4o', 'deepseek-chat'],
    description: '任意 OpenAI Chat Completions 兼容中转站 / NewAPI / OneAPI / 网关',
  },
  {
    id: 'custom-anthropic',
    provider: 'custom-api',
    name: '自定义 Anthropic 兼容',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: '',
    apiFormat: 'anthropic.messages.v1',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'],
    description: '任意 Anthropic Messages 协议兼容代理 / 中转站',
  },
  {
    id: 'openrouter',
    provider: 'custom-api',
    name: 'OpenRouter',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-5', 'deepseek/deepseek-r1', 'google/gemini-2.5-pro'],
    websiteUrl: 'https://openrouter.ai',
    apiKeyUrl: 'https://openrouter.ai/keys',
    description: '聚合多家主流大模型的统一 OpenAI 兼容网关',
  },
  {
    id: 'siliconflow',
    provider: 'custom-api',
    name: '硅基流动 SiliconFlow',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-Coder-480B-A35B-Instruct'],
    websiteUrl: 'https://siliconflow.cn',
    apiKeyUrl: 'https://cloud.siliconflow.cn/account/ak',
    description: '国内高速 DeepSeek / Qwen 托管推理平台',
  },
  {
    id: 'ollama-local',
    provider: 'custom-api',
    name: '本地 Ollama / vLLM',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen2.5-coder:32b',
    models: ['qwen2.5-coder:32b', 'deepseek-r1:32b', 'llama3.3:70b'],
    websiteUrl: 'https://ollama.com',
    description: '连接本机回环 Ollama / LM Studio / vLLM 兼容服务（Key 可填 ollama）',
  },
  {
    id: 'openai-api',
    provider: 'openai-api',
    name: 'OpenAI 官方',
    group: 'official_api',
    authMode: 'api_key',
    baseUrl: 'https://api.openai.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'gpt-5',
    models: ['gpt-5', 'o3', 'gpt-4o', 'gpt-4.1'],
    websiteUrl: 'https://platform.openai.com',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    description: 'OpenAI Platform 官方 API Key 通道',
  },
  {
    id: 'anthropic-api',
    provider: 'anthropic-api',
    name: 'Anthropic 官方',
    group: 'official_api',
    authMode: 'api_key',
    baseUrl: 'https://api.anthropic.com',
    apiFormat: 'anthropic.messages.v1',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'],
    websiteUrl: 'https://console.anthropic.com',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
    description: 'Anthropic Console 官方 Messages API',
  },
  {
    id: 'deepseek-api',
    provider: 'deepseek-api',
    name: 'DeepSeek 官方',
    group: 'official_api',
    authMode: 'api_key',
    baseUrl: 'https://api.deepseek.com',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'deepseek-flash',
    models: ['deepseek-flash', 'deepseek-reasoner', 'deepseek-chat'],
    websiteUrl: 'https://platform.deepseek.com',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    description: 'DeepSeek 官方开放平台 API',
  },
  {
    id: 'stepfun-api',
    provider: 'stepfun-api',
    name: '阶跃星辰 Step Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.stepfun.com/step_plan/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'step-5',
    models: ['step-5'],
    websiteUrl: 'https://platform.stepfun.com',
    apiKeyUrl: 'https://platform.stepfun.com/interface-key',
    description: 'StepFun Step Plan 编码套餐 API',
  },
  {
    id: 'minimax-api',
    provider: 'minimax-api',
    name: 'MiniMax M-Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.minimax.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'MiniMax-M3.1-Flash',
    models: ['MiniMax-M3.1-Flash'],
    websiteUrl: 'https://platform.minimaxi.com',
    apiKeyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    description: 'MiniMax 开放平台 M-Plan API',
  },
  {
    id: 'glm-api',
    provider: 'glm-api',
    name: '智谱 GLM Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'glm-5.4',
    models: ['glm-5.4', 'glm-4.7'],
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    description: '智谱 BigModel Coding Plan 编码专属端点',
  },
  {
    id: 'zhipu-open',
    provider: 'custom-api',
    name: '智谱开放平台 GLM',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'glm-4.7',
    models: ['glm-4.7', 'glm-4-plus', 'glm-4.5-air', 'glm-z1-air'],
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    description: '智谱 AI 开放平台通用对话与推理 API（GLM 系列）',
  },
  {
    id: 'aliyun-bailian',
    provider: 'custom-api',
    name: '通义千问 / 阿里云百炼 DashScope (Qwen)',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen3-coder-plus',
    models: ['qwen3-coder-plus', 'qwen3-max', 'qwen-plus', 'qwen-max', 'qwq-plus', 'deepseek-r1'],
    websiteUrl: 'https://bailian.console.aliyun.com',
    apiKeyUrl: 'https://bailian.console.aliyun.com',
    description: '阿里云百炼通义千问 Qwen OpenAI 兼容模式端点',
  },
  {
    id: 'aliyun-bailian-coding',
    provider: 'custom-api',
    name: '通义千问 / 阿里云百炼 Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://coding.dashscope.aliyuncs.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen3-coder-plus',
    models: ['qwen3-coder-plus', 'qwen3-max', 'qwq-plus'],
    websiteUrl: 'https://bailian.console.aliyun.com',
    apiKeyUrl: 'https://bailian.console.aliyun.com',
    description: '阿里云百炼 Coding Plan 编码专属端点（通义千问 Qwen）',
  },
  {
    id: 'volcengine-ark',
    provider: 'custom-api',
    name: '豆包 · 火山方舟 Ark',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'doubao-seed-1-6',
    models: ['doubao-seed-1-6', 'doubao-seed-1-6-thinking', 'doubao-1-5-pro-32k', 'deepseek-v3-250324'],
    websiteUrl: 'https://console.volcengine.com/ark',
    apiKeyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    description: '字节跳动豆包大模型 / 火山方舟 Ark 推理接入点',
  },
  {
    id: 'volcengine-ark-coding',
    provider: 'custom-api',
    name: '豆包 · 火山方舟 Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'doubao-seed-1-6',
    models: ['doubao-seed-1-6', 'doubao-seed-1-6-thinking', 'deepseek-v3-250324'],
    websiteUrl: 'https://console.volcengine.com/ark',
    apiKeyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    description: '字节跳动火山方舟 Coding Plan 编码专属端点（豆包 / DeepSeek）',
  },
  {
    id: 'moonshot-kimi',
    provider: 'custom-api',
    name: 'Moonshot Kimi',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'kimi-k2.5',
    models: ['kimi-k2.5', 'kimi-k2-0905-preview', 'kimi-k2-thinking', 'moonshot-v1-128k'],
    websiteUrl: 'https://platform.moonshot.cn',
    apiKeyUrl: 'https://platform.moonshot.cn/console/api-keys',
    description: '月之暗面 Kimi 开放平台 API',
  },
  {
    id: 'moonshot-kimi-coding',
    provider: 'custom-api',
    name: 'Kimi Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.kimi.com/coding/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'kimi-k2.5',
    models: ['kimi-k2.5', 'kimi-k2-0905-preview', 'kimi-k2-thinking'],
    websiteUrl: 'https://www.kimi.com',
    apiKeyUrl: 'https://platform.moonshot.cn/console/api-keys',
    description: '月之暗面 Kimi Coding Plan 编码专属端点',
  },
  {
    id: 'tencent-hunyuan',
    provider: 'custom-api',
    name: '腾讯混元 Tencent Hunyuan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'hunyuan-turbos-latest',
    models: ['hunyuan-turbos-latest', 'hunyuan-t1-latest', 'hunyuan-code', 'hunyuan-large'],
    websiteUrl: 'https://cloud.tencent.com/product/hunyuan',
    apiKeyUrl: 'https://console.cloud.tencent.com/hunyuan/api-key',
    description: '腾讯云混元大模型 OpenAI 兼容 API',
  },
  {
    id: 'iflytek-spark',
    provider: 'custom-api',
    name: '讯飞星火 iFlytek Spark',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://spark-api-open.xf-yun.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: '4.0Ultra',
    models: ['4.0Ultra', 'generalv3.5', 'pro-128k'],
    websiteUrl: 'https://xinghuo.xfyun.cn',
    apiKeyUrl: 'https://console.xfyun.cn/services/bm35',
    description: '科大讯飞星火大模型开放平台 OpenAI 兼容 API',
  },
  {
    id: 'baidu-qianfan',
    provider: 'custom-api',
    name: '百度千帆 · 文心一言 Baidu Qianfan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'ernie-4.5-turbo-128k',
    models: ['ernie-4.5-turbo-128k', 'ernie-x1-turbo-32k', 'deepseek-v3'],
    websiteUrl: 'https://cloud.baidu.com/product/wenxinworkshop',
    apiKeyUrl: 'https://console.bce.baidu.com/iam',
    description: '百度智能云千帆大模型平台 V2 API（文心一言 ERNIE / DeepSeek）',
  },
  {
    id: 'baichuan',
    provider: 'custom-api',
    name: '百川智能 Baichuan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.baichuan-ai.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'Baichuan4-Turbo',
    models: ['Baichuan4-Turbo', 'Baichuan4-Air', 'Baichuan4'],
    websiteUrl: 'https://platform.baichuan-ai.com',
    apiKeyUrl: 'https://platform.baichuan-ai.com/console/apikey',
    description: '百川智能开放平台 OpenAI 兼容 API',
  },
  {
    id: 'lingyi-yi',
    provider: 'custom-api',
    name: '零一万物 01.AI / Yi',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.lingyiwanwu.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'yi-lightning',
    models: ['yi-lightning', 'yi-large', 'yi-large-turbo'],
    websiteUrl: 'https://platform.lingyiwanwu.com',
    apiKeyUrl: 'https://platform.lingyiwanwu.com/apikeys',
    description: '零一万物 Yi 系列大模型开放平台 API',
  },
  {
    id: 'modelscope',
    provider: 'custom-api',
    name: '魔搭社区 ModelScope',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'Qwen/Qwen3-Coder-480B-A35B-Instruct',
    models: ['Qwen/Qwen3-Coder-480B-A35B-Instruct', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-235B-A22B'],
    websiteUrl: 'https://modelscope.cn',
    apiKeyUrl: 'https://modelscope.cn/my/myaccesstoken',
    description: '魔搭社区 ModelScope 推理与开源模型 API 网关',
  },
  {
    id: 'claude-sub',
    provider: 'claude-sub',
    name: 'Claude Pro / Max 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://api.anthropic.com',
    apiFormat: 'anthropic.messages.v1',
    defaultModel: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'],
    websiteUrl: 'https://claude.ai',
    description: 'Claude 订阅账号（PKCE 浏览器登录或 Setup Token）',
  },
  {
    id: 'codex-sub',
    provider: 'codex-sub',
    name: 'Codex / ChatGPT 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://chatgpt.com/backend-api/codex',
    apiFormat: 'codex.responses.v1',
    defaultModel: 'gpt-5.3-codex',
    models: ['gpt-5.3-codex', 'gpt-5-codex', 'gpt-5', 'o3'],
    websiteUrl: 'https://chatgpt.com',
    description: 'ChatGPT Plus / Pro Codex 订阅账号',
  },
  {
    id: 'gemini-oauth',
    provider: 'gemini-oauth',
    name: 'Gemini Code Assist',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://cloudcode-pa.googleapis.com',
    apiFormat: 'gemini.codeassist.v1',
    defaultModel: 'gemini-2.5-pro',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    websiteUrl: 'https://codeassist.google',
    description: 'Google OAuth / Device Code 订阅接入',
  },
  {
    id: 'copilot-oauth',
    provider: 'copilot-oauth',
    name: 'GitHub Copilot 订阅',
    group: 'subscription_oauth',
    authMode: 'device_code',
    baseUrl: 'https://api.githubcopilot.com',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'gpt-4o',
    models: ['gpt-4o', 'claude-sonnet-4', 'gpt-5'],
    websiteUrl: 'https://github.com/features/copilot',
    description: 'GitHub 设备码登录 Copilot 订阅',
  },
  {
    id: 'qwen-oauth',
    provider: 'qwen-oauth',
    name: 'Qwen Code OAuth',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://portal.qwen.ai/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen3-coder-plus',
    models: ['qwen3-coder-plus', 'qwen3-max'],
    websiteUrl: 'https://chat.qwen.ai',
    description: '通义千问 Qwen Code 浏览器或设备码授权',
  },
  {
    id: 'cursor-sub',
    provider: 'cursor-sub',
    name: 'Cursor 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://api2.cursor.sh/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'claude-sonnet-4',
    models: ['claude-sonnet-4', 'gpt-5'],
    websiteUrl: 'https://cursor.com',
    description: 'Cursor 订阅账号登录',
  },
  {
    id: 'windsurf-sub',
    provider: 'windsurf-sub',
    name: 'Windsurf 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://server.codeium.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'claude-sonnet-4',
    models: ['claude-sonnet-4', 'gpt-5'],
    websiteUrl: 'https://windsurf.com',
    description: 'Windsurf / Codeium 订阅账号登录',
  },
  {
    id: 'antigravity-oauth',
    provider: 'antigravity-oauth',
    name: 'Antigravity OAuth',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://daily-cloudcode-pa.sandbox.googleapis.com',
    apiFormat: 'gemini.codeassist.v1',
    defaultModel: 'gemini-2.5-pro',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'claude-sonnet-4'],
    websiteUrl: 'https://antigravity.google',
    description: 'Antigravity OAuth 订阅接入',
  },
];

let mockAccountsStore: AccountSummary[] = [
  {
    account_id: 'claude-default',
    provider: 'claude-sub',
    auth_mode: 'oauth_pkce',
    status: 'active',
    label: '主力订阅账号',
    plan_tier: 'max',
    has_secret: true,
    has_refresh_token: true,
    expires_at: '2026-12-31T23:59:59Z',
    last_usage: {
      checked_at: '2026-12-14T08:00:00Z',
      status: 'ok',
      plan_tier: 'max',
      window_5h_remaining_pct: 86,
      window_7d_remaining_pct: 74,
    },
  },
];

const MOCK_QUESTIONS: MatchQuestion[] = [
  {
    id: 'project_focus',
    code: 'Q1',
    title: '当前任务与项目重心',
    options: [
      { value: 'greenfield_arch', label: '新架构/多模块拆解（偏重规划与协调）' },
      { value: 'feature_delivery', label: '功能交付（偏重代码实现）' },
      { value: 'bugfix_maintenance', label: '缺陷修复与维护（代码+门禁验证）' },
      { value: 'security_compliance', label: '安全与合规（高合同严谨度与审计）' },
    ],
  },
  {
    id: 'codebase_scale',
    code: 'Q2',
    title: '代码库规模',
    options: [
      { value: 'small', label: '小型仓库（重速度与经济性）' },
      { value: 'medium', label: '中型仓库（均衡）' },
      { value: 'large_monorepo', label: '大型 Monorepo（重上下文深度）' },
    ],
  },
  {
    id: 'verification_strictness',
    code: 'Q3',
    title: '合同与验收严格度',
    options: [
      { value: 'fast_iteration', label: '快速迭代（重门禁与审计响应速度）' },
      { value: 'balanced', label: '均衡验证' },
      { value: 'strict_contract_audit', label: '严格合同与审计（提升严谨度与思考深度）' },
    ],
  },
  {
    id: 'quota_sensitivity',
    code: 'Q4',
    title: '配额与成本敏感度',
    options: [
      { value: 'quality_first', label: '质量优先（规划/合同/审计不惜配额）' },
      { value: 'balanced', label: '均衡配额' },
      { value: 'quota_saver', label: '节省配额（高频端降思考、提速省流）' },
    ],
  },
  {
    id: 'execution_autonomy',
    code: 'Q5',
    title: '执行自治度',
    options: [
      { value: 'guided_small_steps', label: '小步引导（强化门禁检查）' },
      { value: 'autonomous_multi_file', label: '多文件自治执行（强化执行与上下文）' },
    ],
  },
  {
    id: 'latency_tolerance',
    code: 'Q6',
    title: '响应时延容忍度',
    options: [
      { value: 'low_latency', label: '低延迟优先（协调/门禁/调度加速）' },
      { value: 'standard', label: '标准延迟' },
      { value: 'deep_review_ok', label: '允许深度慢审（审计/合同加严）' },
    ],
  },
  {
    id: 'reuse_preference',
    code: 'Q7',
    title: '多角色模型复用偏好',
    options: [
      { value: 'allow_single_model', label: '允许单模型复用（同分或相近优先复用执行主力）' },
      { value: 'prefer_specialized_when_available', label: '有专用模型时优先专才分工' },
    ],
  },
  {
    id: 'pool_filter',
    code: 'Q8',
    title: '凭据池偏好',
    options: [
      { value: 'all_configured', label: '全部已配置 Profile' },
      { value: 'subscription_only', label: '优先订阅账号（Claude / Codex 等）' },
      { value: 'api_only', label: '优先 API Key 路由' },
    ],
  },
];

const MOCK_DEFAULTS: Record<string, string> = {
  project_focus: 'feature_delivery',
  codebase_scale: 'medium',
  verification_strictness: 'balanced',
  quota_sensitivity: 'balanced',
  execution_autonomy: 'autonomous_multi_file',
  latency_tolerance: 'standard',
  reuse_preference: 'allow_single_model',
  pool_filter: 'all_configured',
};

function isGlobalMockUrl(): boolean {
  if (typeof window === 'undefined') return false;
  return /[?&]global=1\b/.test(window.location.hash) || /[?&]global=1\b/.test(window.location.search);
}

export function getAppContext(): Promise<Envelope<AppContextData>> {
  const client = liveClient();
  if (client) return client.get<AppContextData>('/api/v1/context', undefined, 15);
  const globalMode = isGlobalMockUrl();
  return Promise.resolve(
    okEnvelope(['context'], {
      mode: globalMode ? 'global' : 'repo',
      repo_root: globalMode ? null : '/mock/repo',
      config_home: '/mock/.themistally',
      bound: !globalMode,
      global_has_customizations: globalMode,
    }),
  );
}

export function listAccountProviders(): Promise<Envelope<AccountProvidersData>> {
  const client = liveClient();
  if (client) return client.get<AccountProvidersData>('/api/v1/accounts/providers', undefined, 15);
  return Promise.resolve(
    okEnvelope(['auth', 'providers', '--json'], {
      providers: clone(MOCK_PROVIDERS),
      presets: clone(MOCK_PROVIDER_PRESETS),
      stub_enabled: true,
    }),
  );
}

export function listAccounts(): Promise<Envelope<AccountsListData>> {
  const client = liveClient();
  if (client) return client.get<AccountsListData>('/api/v1/accounts', undefined, 15);
  return Promise.resolve(
    okEnvelope(['auth', 'list', '--json'], {
      config_home: '/mock/.themistally',
      accounts: clone(mockAccountsStore),
    }),
  );
}

export function loginAccount(args: {
  provider: string;
  account_id: string;
  mode?: 'pkce' | 'device_code' | 'token' | 'api_key';
  token?: string;
  api_key?: string;
  label?: string;
  base_url?: string;
  api_format?: ApiWireFormat;
  default_model?: string;
  models?: string[];
  notes?: string;
  website_url?: string;
  no_browser?: boolean;
}): Promise<HttpReply<{ account: AccountSummary }>> {
  const client = liveClient();
  if (client) {
    return client.post<{ account: AccountSummary }>('/api/v1/accounts/login', args, 60);
  }
  const now = new Date().toISOString();
  const authMode: AccountSummary['auth_mode'] =
    args.mode === 'api_key'
      ? 'api_key'
      : args.mode === 'token'
        ? 'setup_token'
        : args.mode === 'device_code'
          ? 'device_code'
          : 'oauth_pkce';
  const isApiKey = authMode === 'api_key';
  const next: AccountSummary = {
    account_id: args.account_id,
    provider: args.provider,
    auth_mode: authMode,
    status: 'active',
    label: args.label ?? null,
    plan_tier: isApiKey ? null : 'pro',
    base_url: args.base_url ?? null,
    api_format: args.api_format ?? null,
    default_model: args.default_model ?? null,
    models: Array.isArray(args.models) && args.models.length > 0 ? [...args.models] : null,
    notes: args.notes ?? null,
    website_url: args.website_url ?? null,
    has_secret: true,
    has_refresh_token: authMode === 'oauth_pkce' || authMode === 'device_code',
    expires_at: isApiKey ? null : '2026-12-31T23:59:59Z',
    created_at: now,
    updated_at: now,
  };
  mockAccountsStore = [...mockAccountsStore.filter((a) => a.account_id !== args.account_id), next];
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'login'], { account: clone(next) }),
  });
}

export function updateAccount(args: {
  account_id: string;
  label?: string | null;
  base_url?: string | null;
  api_format?: ApiWireFormat | null;
  default_model?: string | null;
  models?: string[] | null;
  notes?: string | null;
  website_url?: string | null;
  api_key?: string;
  token?: string;
}): Promise<HttpReply<{ account: AccountSummary }>> {
  const client = liveClient();
  if (client) {
    return client.post<{ account: AccountSummary }>('/api/v1/accounts/update', args, 30);
  }
  const found = mockAccountsStore.find((a) => a.account_id === args.account_id);
  if (!found) {
    return Promise.resolve({
      status: 200,
      body: {
        ok: false,
        exit_code: 2,
        data: null,
        output: [`Account "${args.account_id}" not found`],
        messages: [`Account "${args.account_id}" not found`],
        command: ['auth', 'update'],
        elapsed_ms: 1,
      },
    });
  }
  const updated: AccountSummary = {
    ...found,
    ...(args.label !== undefined ? { label: args.label || null } : {}),
    ...(args.base_url !== undefined ? { base_url: args.base_url || null } : {}),
    ...(args.api_format !== undefined ? { api_format: args.api_format || null } : {}),
    ...(args.default_model !== undefined ? { default_model: args.default_model || null } : {}),
    ...(args.models !== undefined
      ? { models: Array.isArray(args.models) && args.models.length > 0 ? [...args.models] : null }
      : {}),
    ...(args.notes !== undefined ? { notes: args.notes || null } : {}),
    ...(args.website_url !== undefined ? { website_url: args.website_url || null } : {}),
    updated_at: new Date().toISOString(),
  };
  mockAccountsStore = mockAccountsStore.map((a) => (a.account_id === args.account_id ? updated : a));
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'update'], { account: clone(updated) }),
  });
}

export function testAccountConnection(args: {
  account_id?: string;
  provider?: string;
  base_url?: string;
  api_format?: ApiWireFormat;
  api_key?: string;
  token?: string;
  model?: string;
  fetch_models?: boolean;
}): Promise<HttpReply<AccountTestResult>> {
  const client = liveClient();
  if (client) {
    return client.post<AccountTestResult>('/api/v1/accounts/test', args, 30);
  }
  const acct = args.account_id ? mockAccountsStore.find((a) => a.account_id === args.account_id) : undefined;
  const provId = args.provider ?? acct?.provider ?? 'openai-api';
  const desc = MOCK_PROVIDERS.find((p) => p.id === provId);
  const baseUrl = args.base_url || acct?.base_url || desc?.defaultBaseUrl || 'https://api.openai.com/v1';
  const models = desc?.defaultModels ?? ['gpt-5', 'claude-sonnet-4-20250514'];
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'test'], {
      reachable: true,
      auth_ok: true,
      http_status: 200,
      latency_ms: 42,
      endpoint: baseUrl,
      models_endpoint: `${baseUrl.replace(/\/+$/, '')}/models`,
      models: [...models],
      error: null,
      note: `连接正常，已获取 ${models.length} 个可用模型`,
      checked_at: new Date().toISOString(),
    }),
  });
}

export function refreshAccount(accountId: string): Promise<HttpReply<{ account: AccountSummary }>> {
  const client = liveClient();
  if (client) {
    return client.post<{ account: AccountSummary }>('/api/v1/accounts/refresh', { account_id: accountId }, 30);
  }
  const found = mockAccountsStore.find((a) => a.account_id === accountId);
  if (!found) {
    return Promise.resolve({
      status: 200,
      body: { ok: false, exit_code: 2, data: null, output: [`Account "${accountId}" not found`], messages: [`Account "${accountId}" not found`], command: ['auth', 'refresh'], elapsed_ms: 1 },
    });
  }
  const updated: AccountSummary = { ...found, status: 'active', updated_at: new Date().toISOString() };
  mockAccountsStore = mockAccountsStore.map((a) => (a.account_id === accountId ? updated : a));
  return Promise.resolve({ status: 200, body: okEnvelope(['auth', 'refresh'], { account: clone(updated) }) });
}

export function refreshAccountUsage(accountId: string): Promise<HttpReply<{ account: AccountSummary }>> {
  const client = liveClient();
  if (client) {
    return client.post<{ account: AccountSummary }>('/api/v1/accounts/usage', { account_id: accountId }, 30);
  }
  const found = mockAccountsStore.find((a) => a.account_id === accountId);
  if (!found) {
    return Promise.resolve({
      status: 200,
      body: { ok: false, exit_code: 2, data: null, output: [`Account "${accountId}" not found`], messages: [`Account "${accountId}" not found`], command: ['auth', 'usage'], elapsed_ms: 1 },
    });
  }
  const updated: AccountSummary = {
    ...found,
    last_usage: {
      checked_at: new Date().toISOString(),
      status: 'ok',
      plan_tier: found.plan_tier ?? 'pro',
      window_5h_remaining_pct: 91,
      window_7d_remaining_pct: 80,
    },
  };
  mockAccountsStore = mockAccountsStore.map((a) => (a.account_id === accountId ? updated : a));
  return Promise.resolve({ status: 200, body: okEnvelope(['auth', 'usage'], { account: clone(updated) }) });
}

export function logoutAccount(
  accountId: string,
): Promise<HttpReply<{ account_id: string; removed_record: boolean; removed_secret: boolean }>> {
  const client = liveClient();
  if (client) {
    return client.post('/api/v1/accounts/logout', { account_id: accountId }, 15);
  }
  const existed = mockAccountsStore.some((a) => a.account_id === accountId);
  mockAccountsStore = mockAccountsStore.filter((a) => a.account_id !== accountId);
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'logout'], { account_id: accountId, removed_record: existed, removed_secret: existed }),
  });
}

interface MockPkceSession {
  session_id: string;
  provider: string;
  account_id: string;
  label?: string;
  models?: string[];
  flow: 'pkce' | 'device_code';
  authorize_url: string;
  redirect_uri: string;
  user_code: string | null;
  verification_uri: string | null;
  verification_uri_complete: string | null;
  interval: number | null;
  expires_in: number | null;
  state: PkceSessionState;
  account: AccountSummary | null;
  error: string | null;
}

let mockPkceSeq = 0;
const mockPkceSessions = new Map<string, MockPkceSession>();

export function startPkceLogin(args: {
  provider: string;
  account_id: string;
  mode?: 'pkce' | 'device_code';
  label?: string;
  base_url?: string;
  api_format?: ApiWireFormat;
  default_model?: string;
  models?: string[];
  notes?: string;
  website_url?: string;
  no_browser?: boolean;
}): Promise<HttpReply<PkceLoginStartData>> {
  const client = liveClient();
  if (client) {
    return client.post<PkceLoginStartData>('/api/v1/accounts/login/start', args, 30);
  }
  mockPkceSeq += 1;
  const isDeviceCode = args.mode === 'device_code';
  const session_id = `${isDeviceCode ? 'devc' : 'pkce'}${mockPkceSeq}${'a'.repeat(40)}`.slice(0, 43);
  const user_code = isDeviceCode ? 'MOCK-4821' : null;
  const verification_uri = isDeviceCode
    ? `https://oauth.example.test/device?provider=${encodeURIComponent(args.provider)}`
    : null;
  const verification_uri_complete = isDeviceCode
    ? `${verification_uri}&user_code=${encodeURIComponent(user_code!)}`
    : null;
  const authorize_url = isDeviceCode
    ? verification_uri_complete!
    : `https://oauth.example.test/authorize?provider=${encodeURIComponent(args.provider)}&state=${session_id}`;
  const redirect_uri = isDeviceCode ? '' : 'http://127.0.0.1:54545/callback';
  const interval = isDeviceCode ? 5 : null;
  const expires_in = isDeviceCode ? 900 : null;
  const flow: 'pkce' | 'device_code' = isDeviceCode ? 'device_code' : 'pkce';
  const session: MockPkceSession = {
    session_id,
    provider: args.provider,
    account_id: args.account_id,
    label: args.label,
    models: args.models,
    flow,
    authorize_url,
    redirect_uri,
    user_code,
    verification_uri,
    verification_uri_complete,
    interval,
    expires_in,
    state: 'pending',
    account: null,
    error: null,
  };
  mockPkceSessions.set(session_id, session);
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'login', 'start'], {
      session_id,
      authorize_url,
      redirect_uri,
      provider: args.provider,
      account_id: args.account_id,
      state: 'pending',
      flow,
      user_code,
      verification_uri,
      verification_uri_complete,
      interval,
      expires_in,
    }),
  });
}

export function getPkceLoginStatus(sessionId: string): Promise<HttpReply<PkceLoginStatusData>> {
  const client = liveClient();
  if (client) {
    return client
      .getRaw<unknown>(`/api/v1/accounts/login/${encodeURIComponent(sessionId)}`, undefined, 15)
      .then((reply) => ({
        status: reply.status,
        body: isEnvelope(reply.body)
          ? (reply.body as Envelope<PkceLoginStatusData>)
          : badEnvelope<PkceLoginStatusData>(`ERROR: 服务返回 HTTP ${reply.status}`),
      }));
  }
  const session = mockPkceSessions.get(sessionId);
  if (!session) {
    return Promise.resolve({
      status: 404,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR: 授权会话不存在或已过期'],
        command: ['auth', 'login', 'status'],
        elapsed_ms: 0,
      },
    });
  }
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'login', 'status'], {
      session_id: session.session_id,
      state: session.state,
      authorize_url: session.authorize_url,
      account: session.account ? clone(session.account) : null,
      error: session.error,
      flow: session.flow,
      user_code: session.user_code,
      verification_uri: session.verification_uri,
      verification_uri_complete: session.verification_uri_complete,
      interval: session.interval,
      expires_in: session.expires_in,
    }),
  });
}

export function completePkceLogin(sessionId: string, code: string): Promise<HttpReply<PkceLoginStatusData>> {
  const client = liveClient();
  if (client) {
    return client.post<PkceLoginStatusData>(
      `/api/v1/accounts/login/${encodeURIComponent(sessionId)}/complete`,
      { code },
      60,
    );
  }
  const session = mockPkceSessions.get(sessionId);
  if (!session) {
    return Promise.resolve({
      status: 404,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR: 授权会话不存在或已过期'],
        command: ['auth', 'login', 'complete'],
        elapsed_ms: 0,
      },
    });
  }
  if (!code.trim()) {
    return Promise.resolve({
      status: 400,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR: code 不能为空'],
        command: ['auth', 'login', 'complete'],
        elapsed_ms: 0,
      },
    });
  }
  const now = new Date().toISOString();
  const next: AccountSummary = {
    account_id: session.account_id,
    provider: session.provider,
    auth_mode: session.flow === 'device_code' ? 'device_code' : 'oauth_pkce',
    status: 'active',
    label: session.label ?? null,
    models: session.models && session.models.length > 0 ? [...session.models] : null,
    plan_tier: 'pro',
    has_secret: true,
    has_refresh_token: true,
    expires_at: '2026-12-31T23:59:59Z',
    created_at: now,
    updated_at: now,
  };
  mockAccountsStore = [...mockAccountsStore.filter((a) => a.account_id !== session.account_id), next];
  session.state = 'completed';
  session.account = next;
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'login', 'complete'], {
      session_id: session.session_id,
      state: 'completed',
      authorize_url: session.authorize_url,
      account: clone(next),
      error: null,
      flow: session.flow,
      user_code: session.user_code,
      verification_uri: session.verification_uri,
      verification_uri_complete: session.verification_uri_complete,
      interval: session.interval,
      expires_in: session.expires_in,
    }),
  });
}

export function cancelPkceLogin(sessionId: string): Promise<HttpReply<PkceLoginStatusData>> {
  const client = liveClient();
  if (client) {
    return client.post<PkceLoginStatusData>(
      `/api/v1/accounts/login/${encodeURIComponent(sessionId)}/cancel`,
      {},
      15,
    );
  }
  const session = mockPkceSessions.get(sessionId);
  if (!session) {
    return Promise.resolve({
      status: 404,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR: 授权会话不存在或已过期'],
        command: ['auth', 'login', 'cancel'],
        elapsed_ms: 0,
      },
    });
  }
  session.state = 'cancelled';
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['auth', 'login', 'cancel'], {
      session_id: session.session_id,
      state: 'cancelled',
      authorize_url: session.authorize_url,
      account: null,
      error: null,
      flow: session.flow,
      user_code: session.user_code,
      verification_uri: session.verification_uri,
      verification_uri_complete: session.verification_uri_complete,
      interval: session.interval,
      expires_in: session.expires_in,
    }),
  });
}

export function bindProfileAccount(
  profile: string,
  account: string | null,
  confirmation?: string,
): Promise<HttpReply<{ profile: string; account: string | null }>> {
  const client = liveClient();
  if (client) {
    return client.post(
      '/api/v1/accounts/bind-profile',
      { profile, account, ...(confirmation !== undefined ? { confirmation } : {}) },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  const nextAccount = account && account.trim() !== '' ? account.trim() : null;
  mockProfileBindings.set(profile, nextAccount);
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['config', 'profile', 'edit', profile], { profile, account: nextAccount }),
  });
}

export function getMatchQuestionnaire(): Promise<Envelope<MatchQuestionnaireData>> {
  const client = liveClient();
  if (client) return client.get<MatchQuestionnaireData>('/api/v1/match/questionnaire', undefined, 15);
  return Promise.resolve(
    okEnvelope(['config', 'role', 'match', '--questionnaire'], {
      questions: clone(MOCK_QUESTIONS),
      defaults: clone(MOCK_DEFAULTS),
      dimensions: ['architecture_planning', 'contract_rigor', 'code_execution', 'latency_economy', 'context_depth'],
    }),
  );
}

function buildMockRecommendations(scope: string): MatchRecommendResult {
  const profileId = profilesJson.profiles[0]?.id ?? 'default';
  const provider = profilesJson.profiles[0]?.provider ?? 'anthropic';
  const model = profilesJson.profiles[0]?.model ?? 'claude-sonnet-4-20250514';
  const targets = [
    { target: 'hub.coordinator', thinking: 'medium', dim: 'architecture_planning' },
    { target: 'hub.planner', thinking: 'high', dim: 'architecture_planning' },
    { target: 'hub.contract', thinking: 'high', dim: 'contract_rigor' },
    { target: 'hub.gate', thinking: 'medium', dim: 'contract_rigor' },
    { target: 'hub.audit', thinking: 'high', dim: 'contract_rigor' },
    { target: 'hub.exec', thinking: 'high', dim: 'code_execution' },
    { target: 'roles.execution', thinking: 'medium', dim: 'code_execution' },
  ].filter((t) => scope === 'all' || (scope === 'hub' && t.target.startsWith('hub.')) || (scope === 'dispatcher' && t.target.startsWith('roles.')));
  return {
    ok: true,
    applied: false,
    scope,
    execAnchorProfile: profileId,
    recommendations: targets.map((t) => ({
      target: t.target,
      recommendedProfile: profileId,
      recommendedThinking: t.thinking,
      preserved: false,
      primaryDimension: t.dim,
      candidates: [
        {
          profileId,
          provider,
          model,
          account: 'claude-default',
          pool: 'subscription',
          score: 9.1,
          matchedPattern: model,
        },
      ],
      currentBinding: null,
    })),
  };
}

export function recommendMatch(args: {
  answers: Record<string, string>;
  scope?: 'all' | 'hub' | 'dispatcher';
  include_all_dispatcher?: boolean;
}): Promise<HttpReply<MatchRecommendResult>> {
  const client = liveClient();
  if (client) {
    return client.post<MatchRecommendResult>('/api/v1/match/recommend', args, WRITE_TIMEOUT_SECONDS);
  }
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['config', 'role', 'match', '--json'], buildMockRecommendations(args.scope ?? 'all')),
  });
}

export function applyMatch(
  args: {
    answers: Record<string, string> | string;
    scope?: 'all' | 'hub' | 'dispatcher';
    include_all_dispatcher?: boolean;
  },
  confirmation?: string,
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      '/api/v1/match/apply',
      { ...args, ...(confirmation !== undefined ? { confirmation } : {}) },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockApplyMatch(args, confirmation ?? '');
}

export function applyAllRoles(
  args: {
    profile: string;
    include_all_dispatcher?: boolean;
  },
  confirmation?: string,
): Promise<HttpReply<null>> {
  const client = liveClient();
  if (client) {
    return client.post<null>(
      '/api/v1/roles/apply-all',
      { ...args, ...(confirmation !== undefined ? { confirmation } : {}) },
      WRITE_TIMEOUT_SECONDS,
    );
  }
  return mockApplyAllRoles(args, confirmation ?? '');
}

// ── IT-08: 工作台 Hub 新建主任务 / 启动调度 / 正式集成落地 ─────────────────────────

interface MockWorkbenchJob {
  job: JobView;
  polls: number;
  command: string[];
  output: string[];
}

let mockWorkbenchSeq = 0;
const mockWorkbenchJobs = new Map<string, MockWorkbenchJob>();

function mockGetWorkbenchJob(id: string): Promise<HttpReply<JobView>> {
  const entry = mockWorkbenchJobs.get(id);
  if (!entry) {
    return Promise.resolve({
      status: 404,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR 没有这个作业'],
        command: ['jobs', id],
        elapsed_ms: 0,
      },
    });
  }
  if (entry.job.state === 'running') {
    entry.polls += 1;
    if (entry.polls >= 1) {
      entry.job = {
        ...entry.job,
        state: 'succeeded',
        finished_ms: Date.now(),
        envelope: {
          ok: true,
          exit_code: 0,
          data: null,
          output: entry.output,
          messages: [],
          command: entry.command,
          elapsed_ms: 100,
        },
      };
    }
  }
  return Promise.resolve({ status: 200, body: okEnvelope([], clone(entry.job)) });
}

function mockCancelWorkbenchJob(id: string): Promise<HttpReply<JobView>> {
  const entry = mockWorkbenchJobs.get(id);
  if (!entry) {
    return Promise.resolve({
      status: 404,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR 没有这个作业'],
        command: ['jobs', id, 'cancel'],
        elapsed_ms: 0,
      },
    });
  }
  if (entry.job.state === 'queued' || entry.job.state === 'running') {
    entry.job = { ...entry.job, state: 'cancelled', reason: 'cancelled', finished_ms: Date.now(), envelope: null };
  }
  return Promise.resolve({ status: 200, body: okEnvelope([], clone(entry.job)) });
}

export function createHubTask(args: HubTaskCreateArgs): Promise<HttpReply<HubTaskCreateData>> {
  const client = liveClient();
  if (client) {
    return client.post<HubTaskCreateData>('/api/v1/hub/tasks', args, WRITE_TIMEOUT_SECONDS);
  }
  if (isGlobalMockUrl()) {
    return Promise.resolve({
      status: 409,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR: 全局配置模式下无法创建仓库主任务，请先绑定目标仓库'],
        command: ['hub', 'task', 'new'],
        elapsed_ms: 0,
      },
    });
  }
  const output = [`已创建主任务 ${args.task}（${args.slug}）：${args.title}`];
  return Promise.resolve({
    status: 200,
    body: okEnvelope(['hub', 'task', 'new', args.task, args.slug], { task: args.task, output }),
  });
}

export function startHubRun(args?: {
  task?: string;
  parallel?: number;
  max_steps?: number;
  idle_exit?: number;
  no_restart?: boolean;
}): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client
      .postRaw<unknown>('/api/v1/hub/run', args ?? {}, 15)
      .then((reply) =>
        reply.status === 201
          ? { status: 201, body: okEnvelope<JobView>([], toJobView(reply.body)) }
          : { status: reply.status, body: reply.body as Envelope<JobView> },
      );
  }
  if (isGlobalMockUrl()) {
    return Promise.resolve({
      status: 409,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: ['ERROR: 全局配置模式下无法启动 Hub 调度，请先绑定目标仓库'],
        command: ['hub', 'run'],
        elapsed_ms: 0,
      },
    });
  }
  mockWorkbenchSeq += 1;
  const id = `mock-hub-run-${mockWorkbenchSeq}`;
  const now = Date.now();
  const job: JobView = {
    id,
    kind: 'hub-run',
    state: 'running',
    reason: null,
    created_ms: now,
    started_ms: now,
    finished_ms: null,
    envelope: null,
  };
  mockWorkbenchJobs.set(id, {
    job,
    polls: 0,
    command: ['hub', 'run'],
    output: ['Hub 调度回合已完成'],
  });
  return Promise.resolve({ status: 201, body: okEnvelope([], clone(job)) });
}

export function startIntegrate(
  task: string,
  attempt: string,
  args: { confirm_target: string; name?: string; recheck?: boolean },
): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client
      .postRaw<unknown>(
        `/api/v1/attempts/${encodeURIComponent(task)}/${encodeURIComponent(attempt)}/integrate`,
        args,
        15,
      )
      .then((reply) =>
        reply.status === 201
          ? { status: 201, body: okEnvelope<JobView>([], toJobView(reply.body)) }
          : { status: reply.status, body: reply.body as Envelope<JobView> },
      );
  }
  const expected = `${task}/${attempt}`;
  if (args.confirm_target !== expected) {
    return Promise.resolve({
      status: 409,
      body: {
        ok: false,
        exit_code: null,
        data: null,
        output: [],
        messages: [`ERROR: 需要显式确认目标 ${expected} 才能执行集成`],
        command: ['integrate', expected],
        elapsed_ms: 0,
      },
    });
  }
  mockWorkbenchSeq += 1;
  const id = `mock-formal-integrate-${mockWorkbenchSeq}`;
  const now = Date.now();
  const job: JobView = {
    id,
    kind: 'integrate',
    state: 'running',
    reason: null,
    created_ms: now,
    started_ms: now,
    finished_ms: null,
    envelope: null,
  };
  mockWorkbenchJobs.set(id, {
    job,
    polls: 0,
    command: ['integrate', expected, '--json'],
    output: [`已将 ${expected} 集成落地`],
  });
  return Promise.resolve({ status: 201, body: okEnvelope([], clone(job)) });
}

// ── M3: 多轮自动闭环自我迭代 ─────────────────────────────────────────────────

export interface SelfIterateRoleReadiness {
  post: string;
  profile: string | null;
  provider: string;
  model: string;
  thinking: string;
  auth_mode: 'api' | 'subscription' | 'test_driver';
  ready: boolean;
  problems: string[];
}

export interface SelfIterateReadiness {
  ready: boolean;
  mode: 'live' | 'offline_stub' | 'unconfigured';
  repo_root: string;
  roles: SelfIterateRoleReadiness[];
  blockers: string[];
  warnings: string[];
  next_steps: string[];
}

export interface SelfIterateRoundRecord {
  round: number;
  task_id: string | null;
  candidate_id: string;
  slug?: string;
  title: string;
  tier: 'L1' | 'L2';
  base_head: string | null;
  landed_head: string | null;
  status: string;
  post_verify_ok: boolean | null;
  post_verify_summary: string | null;
  cost_usd?: number;
  tokens?: number;
  started_at: string;
  ended_at: string | null;
  error: string | null;
}

export interface SelfIterateConfigSummary {
  max_rounds: number;
  tier: 'L1' | 'L2';
  max_consecutive_failures: number;
  total_cap_usd: number | null;
  total_cap_tokens: number | null;
  max_wall_seconds: number;
  allow_kernel_modify: boolean;
  allow_dirty_repo: boolean;
  allow_dirty_kernel?: boolean;
  dry_run: boolean;
}

export interface SelfIterateTotals {
  tasks_created: number;
  tasks_done: number;
  tasks_failed_or_blocked: number;
  cost_usd: number;
  tokens: number;
}

export interface SelfIterateState {
  schema_version: string;
  session_id: string | null;
  repo_root: string;
  status: 'idle' | 'running' | 'completed' | 'stopped' | 'failed' | 'blocked';
  stop_reason: string | null;
  started_at: string | null;
  updated_at: string | null;
  ended_at: string | null;
  config: SelfIterateConfigSummary;
  current_round: number;
  completed_rounds: number;
  consecutive_failures: number;
  totals: SelfIterateTotals;
  attempted_candidate_ids: string[];
  rounds: SelfIterateRoundRecord[];
}

export interface SelfIterateStatusData {
  state: SelfIterateState | null;
  readiness: SelfIterateReadiness;
  stop_requested: boolean;
}

export interface SelfIterateCandidate {
  id: string;
  slug: string;
  title: string;
  tier: 'L1' | 'L2';
  priority: number;
  category: 'test_gap' | 'code_defect' | 'config_drift' | 'docs_sync' | 'improvement';
  target_files: string[];
  allow_kernel_self_modify: boolean;
  brief: string;
  source: 'deterministic_scan' | 'model_discovery';
  rationale: string;
}

export interface SelfIterateDiscoverData {
  ok: boolean;
  repo_root: string;
  candidates: SelfIterateCandidate[];
  count: number;
}

export interface SelfIterateStartArgs {
  max_rounds?: number;
  tier?: 'L1' | 'L2';
  max_failures?: number;
  cap_usd?: number;
  cap_tokens?: number;
  max_wall_seconds?: number;
  allow_kernel_modify?: boolean;
  allow_dirty_repo?: boolean;
  allow_dirty_kernel?: boolean;
  resume?: boolean;
  dry_run?: boolean;
}

export interface SelfIterateStopData {
  ok: boolean;
  stop_requested: boolean;
  stop_file: string;
}

export function getSelfIterateStatus(): Promise<Envelope<SelfIterateStatusData>> {
  const client = liveClient();
  if (client) return client.get<SelfIterateStatusData>('/api/v1/self-iterate/status', undefined, 30);
  return read(['self-iterate', 'status', '--json'], (mode) => mockGetSelfIterateStatus(mode, isGlobalMockUrl()));
}

export function discoverSelfIterate(limit?: number): Promise<HttpReply<SelfIterateDiscoverData>> {
  const client = liveClient();
  if (client) {
    const body = limit !== undefined ? { limit } : {};
    return client.post<SelfIterateDiscoverData>('/api/v1/self-iterate/discover', body, 120);
  }
  return Promise.resolve(mockDiscoverSelfIterate(limit, isGlobalMockUrl()));
}

export function startSelfIterate(args?: SelfIterateStartArgs): Promise<HttpReply<JobView>> {
  const client = liveClient();
  if (client) {
    return client
      .postRaw<unknown>('/api/v1/self-iterate/start', args ?? {}, 15)
      .then((reply) =>
        reply.status === 201
          ? { status: 201, body: okEnvelope<JobView>([], toJobView(reply.body)) }
          : { status: reply.status, body: reply.body as Envelope<JobView> },
      );
  }
  return Promise.resolve(mockStartSelfIterate(args, isGlobalMockUrl()));
}

export function stopSelfIterate(): Promise<HttpReply<SelfIterateStopData>> {
  const client = liveClient();
  if (client) {
    return client.post<SelfIterateStopData>('/api/v1/self-iterate/stop', {}, 30);
  }
  return Promise.resolve(mockStopSelfIterate(isGlobalMockUrl()));
}


