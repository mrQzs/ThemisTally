# TASK: t101-desktop-hub-unstick-ui

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: faba8ed2245546e939ac297acd85667d6634e89f
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
在 desktop/web 的七端与信箱页，主任务行的 `.hub-task-ops` 槽里加第三枚按钮「重新核验…」（aria-label「重新核验 <任务号>」）。点开后是一个对话框：自动走内核预览（要核验哪个 attempt、执行阶段状态、上次核验结论、重活车道、notes），预览成功才可确认；确认后建一个 kind 为 `hub-recheck` 的作业，作业按任务号分槽存储，对话框关掉以后作业照跑，重开接着显示进度；作业到终态后对话框给出结论（核验通过 / 核验没过 / 执行端正在办稍后再试 / 预览之后变了请重新预览），关框时重读一次七端状态并把焦点还给那一行的任务号按钮。

## Non-goals
- 不做 B2「跑站主回归…」（站主 2026-12-05 10:38Z 拍板拆片：B2 另登记 T103，本片不预留任何口子，也不写「后续追加」）。
- 不改服务、内核、scripts/、ts/ 任何文件；不改 desktop/web/package.json 与 desktop/web/package-lock.json；不加依赖。
- 不碰 T102 的三个文件：desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx、desktop/web/tests/hub-turns-panel.test.tsx、tests/test_gate_t090_baseline.py。
- 不碰 desktop/web/src/pages/readonly1/hub-styles.css（对话框样式放 writes/ 下自己的 css）；不改 HubStatusPage.tsx、hub-LettersDrawer.tsx、hub-InboxDrawer.tsx、desktop/web/tests/page-hub-status.test.tsx、desktop/web/src/mock/writes.ts、desktop/web/src/jobs/jobStore.ts、desktop/web/src/jobs/integrateStore.ts、desktop/web/src/components/**、desktop/web/src/live/**。
- 不改 `export type JobKind` 六项（一个字都不动）；不扩 `WriteAction`；不扩 mock/writes.ts 的 `WriteScenario`（仍恰 27 个）；不新增 JSON 夹具（src/mock 的 JSON 仍恰 14 份）；不新增 `*Page.tsx`（src/pages 顶层仍恰 10 个）。
- 不做站主真窗口冒烟（仓库外）。
- 不实现任何“界面自己判断能不能核验”的逻辑：能不能核、核哪一个 attempt 一律以内核预览为准。

## Repository facts
（合同端只读核实，行号是本基线 6c6ac88 的；基线检查由内核在执行前跑过，执行端不必重跑整套。）

一、服务（只读，不改）
- 预览走 `POST /api/v1/preview`：正文顶层只许 `action` 与 `args`（ts/packages/ui/src/writeroutes.ts:507-511）；`hub.recheck` 在 WRITE_ACTIONS 里是 required `task`、optional `attempt`（writeroutes.ts:115）；基础 argv 是 `config hub recheck --task=<task>`（writeroutes.ts:427-431）。内核预览 JSON 是 `{dry_run, action, preview{9 键}, needs_yes, notes, state}`（scripts/kit_roles.py:2145-2153），服务拿掉 `state` 后放进 `data.preview`，确认号在 `data.confirmation`（writeroutes.ts:534-540）。所以客户端读 `data.preview.preview`（9 键）、`data.preview.notes`、`data.confirmation` —— 与 hub.budget 的现成写法同一形状（desktop/web/src/api.ts:1720-1747）。
- 9 个预览键：task_id、attempt、stage、interrupted、attempt_state、run_exit、last_check{check_ok, check_exit, status, scope_violations}、heavy_lane、lane_holder（scripts/kit_roles.py:2145-2153）。这些路径都在 PREVIEW_ALLOW 里登记（ts/packages/ui/src/redaction.ts:548-626）。
- 脱敏口径：`last_check.status`、`last_check.check_ok` 与结果的 `status` 在 null 时会变成字符串 `<redacted>`；数字字段（run_exit、check_exit、scope_violations）null 保持 null（redaction.ts 的 allowNonNegativeInt 放行 null，allowEnum/allowPreviewText 不放行 null；ts/packages/base/src/secrets.ts:218-256）。结果白名单只有 8 个键（redaction.ts:628-637）。
- 确认走 `POST /api/v1/hub/tasks/<task>/recheck`：正文只许 `attempt` 与 `confirmation` 两个键（ts/packages/ui/src/hubrecheckroutes.ts:79），task 必须在路径里。正文多一个键回 400「请求体含有未知键」。argv 用 `config hub recheck --task=<task>`（带了 attempt 才加 `--attempt=`），与预览签发的 argv 不符回 409「确认号与这次请求的参数不符：请重新预览」（hubrecheckroutes.ts:88-89）。故预览只带 task 时，确认正文逐字只放 `{confirmation}`。
- 建作业那一步的三个 409（hubrecheckroutes.ts:84-90）：「确认号无效、已过期或已用过：请重新预览」、「确认号与这次请求的参数不符：请重新预览」、「这个主任务已经有一个重新核验在跑」。它们是 errorResponse 造的信封，**exit_code 是 null**（ts/packages/ui/src/envelope.ts:27-52），所以界面按 messages 原文分档，不按 exit_code 分。
- 建作业另有两类 503（带 retry-after 2）：「服务繁忙，请稍后重试」、「作业表已满，请稍后重试」（hubrecheckroutes.ts:46-49、91-95）。
- 作业：kind 是 `hub-recheck`，时限 10800 秒（hubrecheckroutes.ts:10、92-94），201 回作业对象。终态七种（hubrecheckroutes.ts:47-66）：退出 0 → succeeded；退出非 0 → failed、reason `exit`、envelope.exit_code 原样；另有 timed_out、cancelled、spawn-error、output-too-large、closing。ts/packages/ui/README.md:203 明写：退出 1 是核验没过，退出 2、3、4 落在作业终态里（信封带内核 messages 原文与 exit_code）。
- 同一主任务同时只许一个未终态的重新核验作业；取消走既有 `POST /api/v1/jobs/<id>/cancel`（hubrecheckroutes.ts:90、README:203）。
- 服务侧错误信封固定七字段、messages 只有一行 `ERROR: …`（ts/packages/ui/src/envelope.ts:27-52）；界面显示服务原文时照原样（含服务自带的 ERROR: 前缀），不改写。

二、前端基线
- desktop/web/src/api.ts：文件头写「14 个读函数」（第 1 行）；`export type JobKind = 'runtime-scan' | 'runtime-probe' | 'models' | 'doctor' | 'doctor-record' | 'smoke';`（第 169 行）；`JobView.kind: JobKind | 'integrate-preview';`（第 228 行）；`toJobView` 的 kind 是 `row.kind as JobKind | 'integrate-preview'`（第 799 行）；`getJob`（第 1210 行）、`cancelJob`（第 1225 行）、`startIntegratePreviewJob`（第 1257 行）是作业函数的现成写法；`previewHubBudget`/`sendHubBudget`/`parseHubBudgetReceipt`（第 1720 行起）是 hub 写流程的现成写法；时限常量是 PREVIEW_TIMEOUT_SECONDS 与 WRITE_TIMEOUT_SECONDS（第 615-618 行）。api.ts 里既有的写侧函数一律 `export function`（不是 `export async function`）。
- desktop/web/src/jobs/JobCard.tsx：三张按 kind 查的表——JOB_TIMEOUT_SECONDS（第 12 行）、JOB_FAILED_TITLES（第 13-21 行）、JOB_PROGRESS_LABELS（第 22-31 行）；props 是 `job: JobView | null`、`kind?: JobKind | 'integrate-preview'`、`timeoutSeconds?: number`、`suppressFailure?: boolean`（第 37-46 行）；失败块显示标题 + 内核报错原文，进度条 aria-label 取自标签表。
- desktop/web/src/jobs/integrateStore.ts：按槽分（`slots` 是按 run 键的 Map，`runtime(run)` 惰性建槽）、每秒 setTimeout 链轮询、最后一个订阅者卸载即停、`resetIntegrateStoreForTests` 清全部槽（只作测试复位口）；desktop/web/src/jobs/jobStore.ts 是 `kind: JobKind` 那套（不动）。
- desktop/web/src/mock/integrate-preview.ts：桩作业从 queued 到 running 再到终态（按查询次数推进，不用计时器）；desktop/web/src/mock/jobs.ts:171 是 `kindFailedEnvelope(kind: JobKind | 'integrate-preview', runtime: string | null)`，第 282 行用 `job.view.kind` 调它。
- desktop/web/src/mock/hub-budget.ts:3 是 `import { writeScenario } from './writes';`（从 ?write= 读情景）；desktop/web/src/mock/writes.ts 的 WriteScenario 恰 27 个。
- desktop/web/src/pages/readonly1/hub-StatusView.tsx：声明逐字是 `export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> })`；任务号单元格里任务号变量名是 `taskNo`（第 68 行）；`.hub-task-ops` 槽在任务号按钮之后、由 `hubTaskActionsAllowed(task)` 守着，槽里现在是 [停止…] 与 [追加预算…] 两枚 ghost/sm 按钮（各有 onKeyDown 停冒泡）；视图有 10 个 useCallback；焦点机制是一个依赖 data 的 useEffect，按 `tbody tr[data-task="<任务号>"] button.hub-task-button` 找按钮；两行 `<p className="hub-task-done">` 在收件箱按钮之后；视图对 ../../api 只 import type、只 import ./hub-styles.css。
- desktop/web/src/pages/readonly1/hub-logic.ts：既有纯函数与常量（HUB_STOP_MAX_CHARS、HUB_BUDGET_MAX_ATTEMPTS、HUB_BUDGET_MAX_CHARS、hubTaskActionsAllowed、hubBudgetDoneLine 等，第 278-390 行）；既有导出只加不改。
- desktop/web/src/writes/HubBudgetDialog.tsx：既有文案常量 STALE_MESSAGE、NO_REASON_MESSAGE（写「重读」，不写「重新读取」）、UNKNOWN_MESSAGE 与 exit 4 / exit 3 的分支写法（第 16-22、78-95 行）。
- desktop/web/package.json：devDependencies 11 样、脚本 `test` = vitest run、`typecheck` = tsc --noEmit、`build` = tsc --noEmit && vite build。

三、门禁钉住面（本片逐条核过，见「兼容性」）
- t087 S05/S07/S08/S09、t088 S01–S09、t090 S03–S06：视图声明逐字、只 import type ../../api、只 import ./hub-styles.css、`.hub-task-ops` 槽内不嵌套 span、不出现「查看 」、[停止…] 在 [追加预算…] 之前、useCallback 不少于基线、reload() 的回调体里不直接 focus()、焦点 useEffect 依赖 data、api.ts 文件头「14 个读函数」与既有导出一字不动、WriteAction 不扩、api.ts 不许 export async function、hub-logic.ts 只加不改、desktop/web/src 下不出现联网词、src/mock 的 JSON 仍 14 份、src/pages 顶层 *Page.tsx 仍 10 个、依赖不动。
- t094 S04：`export type JobKind` 仍以 'doctor-record' | 'smoke' 结尾；JobCard 的 smoke 两项在位；时限表不加 smoke。
- t100 S04：`export type JobKind` 六项一字不动、不许加 'integrate-preview'；api.ts 的 `JobView.kind` 仍要匹配 `kind: JobKind | 'integrate-preview'`（**前缀匹配**，放宽后仍成立）；JobCard 的 `kind?: JobKind | 'integrate-preview'`（**前缀匹配**，放宽后仍成立）与两张标签表里 integrate-preview 两项在位；时限表不加 integrate-preview；以及 desktop/web/src/mock/jobs.ts 的 kindFailedEnvelope 参数类型按字面钉住（第 588-589 行）——这一条是本片唯一必须照实改的旧断言（原因见「兼容性」第 1 条）。
- t054/t055/t056/t057：mock/jobs.ts 的三个导出、扫描/探测/列模型/doctor/doctor-record 各支的字面片段、不许 WriteScenario、不许引 JSON；JobCard 的 props 记号与样式表接线（只引 './job-card.css'）。加一项标签不改这些。
- t051/t053：mock/writes.ts 的 WriteScenario 恰 27 个，一个都不许加。
- t072/t073/t079/t085：HubStatusPage 的 token 与 children 逐字不动、hub-styles.css 只由视图引入、hub-logic.ts 既有导出不许改名或删除。

四、基线检查
G01（`python -m pytest tests/test_gate_t101_baseline.py -q`）在基线树上应当失败（门禁文件由门禁端写、内核做成基准提交）；R01（t001–t100 全部基线门禁）在基线树上应当通过。基线检查记录由内核在执行之前跑过，执行端不必在动手前再跑整套门禁；执行端只跑本片的 V01–V04。

## Scope
- allowed_modified_files:
  - desktop/web/src/api.ts
  - desktop/web/src/jobs/JobCard.tsx
  - desktop/web/src/mock/jobs.ts
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - tests/test_gate_t100_baseline.py
  - desktop/web/src/jobs/hubRecheckStore.ts
  - desktop/web/src/mock/hub-recheck.ts
  - desktop/web/src/writes/HubRecheckDialog.tsx
  - desktop/web/src/writes/hub-recheck-dialog.css
  - desktop/web/tests/hub-recheck-api.test.ts
  - desktop/web/tests/hub-recheck-dialog.test.tsx
  - desktop/web/tests/hub-recheck-logic.test.ts
  - desktop/web/tests/hub-recheck-store.test.ts
  - desktop/web/tests/hub-recheck-view.test.tsx
- allowed_new_files:
  - desktop/web/src/mock/hub-recheck.ts
  - desktop/web/src/jobs/hubRecheckStore.ts
  - desktop/web/src/writes/HubRecheckDialog.tsx
  - desktop/web/src/writes/hub-recheck-dialog.css
  - desktop/web/tests/hub-recheck-api.test.ts
  - desktop/web/tests/hub-recheck-logic.test.ts
  - desktop/web/tests/hub-recheck-store.test.ts
  - desktop/web/tests/hub-recheck-dialog.test.tsx
  - desktop/web/tests/hub-recheck-view.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t101_*.py
  - tests/test_gate_t090_baseline.py
  - scripts/**
  - ts/**
  - desktop/web/src/live/**
  - desktop/web/src/components/**
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx
  - desktop/web/src/mock/writes.ts
  - desktop/web/src/jobs/jobStore.ts
  - desktop/web/src/jobs/integrateStore.ts
  - desktop/web/tests/page-hub-status.test.tsx
  - desktop/web/tests/hub-turns-panel.test.tsx
  - desktop/web/package.json
  - desktop/web/package-lock.json
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- `desktop/web/src/api.ts` 允许改动的既有内容只有两处：`JobView.kind` 那一行（放宽成 `JobKind | 'integrate-preview' | 'hub-recheck'`）与 `toJobView` 里 kind 的 cast 那一行（同一个放宽）；其余既有内容一字不改（文件头「14 个读函数」、14 个读函数、`export type JobKind` 六项、`WriteAction`、既有导出与签名逐字不动）。末尾追加新段落是新内容，不算改既有内容。
- `desktop/web/src/jobs/JobCard.tsx` 允许改动的既有内容只有三处：JOB_FAILED_TITLES 加 `'hub-recheck': '重新核验失败'`、JOB_PROGRESS_LABELS 加 `'hub-recheck': '重新核验进行中'`、props 里 `kind?: JobKind | 'integrate-preview' | 'hub-recheck'` 那一行；JOB_TIMEOUT_SECONDS 不加 hub-recheck（时限由 timeoutSeconds 给）；其余一字不改（含只 import './job-card.css'）。
- `desktop/web/src/mock/jobs.ts` 只许改一行：`kindFailedEnvelope` 的参数类型从 `JobKind | 'integrate-preview` 放宽成 `JobKind | 'integrate-preview' | 'hub-recheck'`（JobView.kind 放宽后这一行过不了 tsc；这是 t100 留下的同一类问题）。该文件其余部分（注释、行尾、其余桩逻辑）一字不动。
- `tests/test_gate_t100_baseline.py` 只许改两行（第 588行的正则与第 589 行的提示句），逐字见「兼容性」第 1 条与文末 gate_compat；该文件其余部分（docstring、注释、其它用例）一字不动，行尾保持 LF，不要整文件重写。
- `desktop/web/src/pages/readonly1/hub-StatusView.tsx` 与 `hub-logic.ts` 只加不改：既有导出、既有文案、既有声明逐字不动。

## Behavior contract

### 1. 文件与导出
- api.ts 末尾追加（全部是 `export function`，不许写 `export async function`；对 ../../live 的调用只用既有的 client.postRaw / client.getRaw）：
  - `export interface HubRecheckPreview`：task_id: string；attempt: string；stage: string | null；interrupted: boolean | null；attempt_state: string | null；run_exit: number | null；last_check: { check_ok: boolean | null; check_exit: number | null; status: string | null; scope_violations: number | null } | null；heavy_lane: boolean | null；lane_holder: string | null。
  - `export interface HubRecheckPreviewData`：preview: HubRecheckPreview；notes: string[]；confirmation: string。
  - `export interface HubRecheckResult`：task_id: string | null；attempt: string | null；check_ok: boolean | null；status: string | null；check_exit: number | null；scope_violations: number | null；audit: string | null；notes: string[]。
  - `export function previewHubRecheck(task: string): Promise<HttpReply<HubRecheckPreviewData>>`
  - `export function startHubRecheckJob(task: string, confirmation: string): Promise<HttpReply<JobView>>`
  - `export function getHubRecheckJob(id: string): Promise<HttpReply<JobView>>`
  - `export function cancelHubRecheckJob(id: string): Promise<HttpReply<JobView>>`
  - `export function parseHubRecheckResult(data: unknown): HubRecheckResult | null`
- hub-logic.ts 追加（纯函数；对 ../../api 只 import type；不碰 DOM、不引计时器；连注释都不出现「重新读取」与联网词）：
  - `export const HUB_RECHECK_TIMEOUT_SECONDS = 10800;`
  - `export function hubRecheckPreviewRows(preview: HubRecheckPreview): { label: string; value: string }[]`（第 3节的七行，逐字）
  - `export function hubRecheckConclusionRows(result: HubRecheckResult): { label: string; value: string }[]`（第 4 节的四行，逐字）
  - `export function hubRecheckVerdictText(result: HubRecheckResult | null): string`（「核验通过」/「核验没过」/「—」）
  - `export function hubRecheckExitHint(exitCode: number | null): string | null`（3 → 「稍后再试」；4 → 「预览之后 attempt 或主任务变了，请重新预览」；别的 → null）
- 新文件 desktop/web/src/jobs/hubRecheckStore.ts 导出四个东西：
  - `export function startRecheckJob(task: string, confirmation: string, request?: () => Promise<HttpReply<JobView>>): Promise<JobView | null>`
  - `export function useRecheckJob(task: string): { job: JobView | null; elapsedSeconds: number; createError: Envelope<unknown> | null; creating: boolean; cancel: () => void }`
  - `export function clearRecheckJob(task: string): void` —— 只清**该任务号这一个槽**：该槽里的 job（连同它的计时起点 t0）、该槽的 createError、该槽的轮询计时器；别的任务号的槽与它们的作业、计时器一律不动；不发任何请求（不取消任何作业、不查任何作业）。清完之后该任务号回到「没有作业、没有 createError」的初始态（像从没建过这个槽一样），后续 useRecheckJob(task) 返回 { job: null, elapsedSeconds: 0, createError: null, creating: false }。
  - `export function resetRecheckStoreForTests(): void` —— 清**所有**槽与计时器，只供用例复位用；对话框的实现不许用它来代替 clearRecheckJob（那会把别的任务号正在跑的作业一起抹掉）。
  - 槽按**任务号**分；轮询每秒一次（setTimeout 链，不用 setInterval）；最后一个订阅者卸载即停轮询，但槽里的作业保留，重开接着显示；查询404 落 failed；建作业失败落 createError；inflight 去重（同一任务同时只起一个作业）。store 在运行时从 '../api' 引 `startHubRecheckJob`、`getHubRecheckJob`、`cancelHubRecheckJob`（类型用 type引入），照 integrateStore.ts 与 jobStore.ts 的写法。
- 新文件 desktop/web/src/mock/hub-recheck.ts 导出四个东西：`mockPreviewHubRecheck(task: string)`、`mockStartHubRecheckJob(task: string, confirmation: string)`、`mockGetHubRecheckJob(id: string)`、`mockCancelHubRecheckJob(id: string)`。对 '../api' 只 import type；不用计时器；作业按查询次数从 queued 到 running 再到终态（照 mock/integrate-preview.ts）；不引 JSON。情景从 `import { writeScenario } from './writes';` 读（照 desktop/web/src/mock/hub-budget.ts:3 的写法），不扩 WriteScenario。
- 新文件 desktop/web/src/writes/HubRecheckDialog.tsx 导出 `export function HubRecheckDialog({ task, onClose }: { task: string; onClose: (finished: boolean) => void })`；它自己 import './hub-recheck-dialog.css'（组件带自己的样式表，照 HubBudgetDialog.tsx 的写法）。对话框在运行时从 '../api' 引要用的函数、从 '../jobs/JobCard' 引 JobCard、从 '../jobs/hubRecheckStore' 引 store 的函数（含 clearRecheckJob）、从 '../pages/readonly1/hub-logic' 引第 2节的纯函数；类型用 type 引入。
- 新文件 desktop/web/src/writes/hub-recheck-dialog.css：类名统一 `hr-` 前缀；只用 --tt-* 令牌；不写十六进制颜色与颜色函数；除 0 与 1px 外的 px 字面量所在行带 `/* 出处注释 */`；不出现 transparent / none / inherit / currentcolor 一类关键字。
- hub-StatusView.tsx 从 '../../writes/HubRecheckDialog' 运行时引 `HubRecheckDialog`；对 ../../api 仍然只 import type；仍然只 import ./hub-styles.css；声明逐字不动。

### 2. api.ts 的数据层（逐条）
- `previewHubRecheck(task)` 真实分支：`client.post<unknown>('/api/v1/preview', { action: 'hub.recheck', args: { task } }, PREVIEW_TIMEOUT_SECONDS)`。正文顶层只有 action 与 args，args 只有 task（不带 attempt）。映射：取 `body.data.preview.preview`（9 键）、`body.data.preview.notes`、`body.data.confirmation`；状态码不是 200、ok 为假、data 为 null、confirmation 不是字符串、9 键不齐或 task_id/attempt 不是字符串时，data 置 null（照 previewHubBudget 的写法）。notes 不是数组时给空数组。
- 宽容解析（9 键）：只 task_id 与 attempt 必须是字符串才算合格；其余字段按“取得到就用、取不到就 null”处理：布尔字段（interrupted、heavy_lane、last_check.check_ok）只有真布尔值才算布尔，字符串 `<redacted>` 或别的类型一律当未知（null）；文本字段（stage、attempt_state、last_check.status、lane_holder）不是字符串就 null，字符串 `<redacted>` 也当未知（null）；数字字段（run_exit、last_check.check_exit、last_check.scope_violations）不是数字就 null，字符串 `<redacted>` 也当未知（null）；last_check 本身不是对象就 null。**不因为一个字段是 `<redacted>` 就判整份预览不合格**。
- 夹具分支：`mockPreviewHubRecheck(task)`。
- `startHubRecheckJob(task, confirmation)` 真实分支：`client.postRaw<unknown>('/api/v1/hub/tasks/' + encodeURIComponent(task) + '/recheck', { confirmation }, 15)`。正文**逐字只有** `{ confirmation }`：不带 task、不带 attempt（带了 attempt 会与预览 argv 不符回 409）。201 才算建成，经 toJobView 映射成 JobView；其它状态码原样交回（状态码与信封都不改）。夹具分支：`mockStartHubRecheckJob(task, confirmation)`。
- `getHubRecheckJob(id)` 真实分支转给既有的 `getJob(id)`（GET /api/v1/jobs/<id>，时限 15）；夹具分支转 `mockGetHubRecheckJob(id)`。`cancelHubRecheckJob(id)` 真实分支转给既有的 `cancelJob(id)`（POST /api/v1/jobs/<id>/cancel，正文 {}，时限 30）；夹具分支转 `mockCancelHubRecheckJob(id)`。
- `parseHubRecheckResult(data)`：data 不是对象就 null；八个键逐个取：task_id/attempt/audit 是字符串就用、不是就 null（字符串 `<redacted>` 也当未知）；status 是字符串就用、不是就 null（`<redacted>` 当未知）；check_ok 只认真布尔、别的（含 `<redacted>`）当 null；check_exit/scope_violations 只认整数、别的（含 `<redacted>`）当 null；notes 是数组就逐条取字符串、不是字符串的丢掉、不是数组就空数组。

### 3. 夹具（mock/hub-recheck.ts，逐档）
- 预览按任务号给两档（界面不看阶段自己判断）：任务号 `T071` 给可核的一份 —— preview = { task_id: 'T071', attempt: 'attempt-002', stage: '5-exec', interrupted: false, attempt_state: 'failed', run_exit: 1, last_check: { check_ok: false, check_exit: 1, status: 'failed', scope_violations: 0 }, heavy_lane: true, lane_holder: null }，notes 为空数组，confirmation 是固定串 `cf-hub-recheck-0123456789abcdefghijklmnopqrs`（43 位 base64url 形状，照 mock/hub-budget.ts 的做法）；任务号 `T072` 给内核拒绝的一档 —— 状态 200、ok 假、data 为 null、messages 为一行 `ERROR: 只有执行阶段判为失败、attempt 目录还在时，或者执行被打断、停在 assigned 时，才能重新核验`；其它任务号按 T071 那档处理。
- 建作业按 `?write=` 情景给四档（复用 mock/writes.ts 的既有取值，本片不加新取值）：`expired` → 409、messages 一行 `ERROR: 确认号无效、已过期或已用过：请重新预览`；`stale` → 409、messages 一行 `ERROR: 确认号与这次请求的参数不符：请重新预览`；`hub-running` → 409、messages 一行 `ERROR: 这个主任务已经有一个重新核验在跑`；`busy` → 503、messages 一行 `ERROR: 服务繁忙，请稍后重试`；其余 → 201，回一个 queued 的作业（id 形如 `mock-hub-recheck-1`）。
- 作业终态按 `?write=` 情景给档（第一次查询 running、第二次终态，照 mock/integrate-preview.ts 的节奏）：默认 → succeeded，envelope.data 是八键结果 { task_id: 'T071', attempt: 'attempt-002', check_ok: true, status: 'passed', check_exit: 0, scope_violations: 0, audit: 'aud-hub-recheck-0123456789abcdef0123456789abcdef', notes: [] }；`exit1` → failed、reason 'exit'、exit_code 1、data 同上但 check_ok 为 false、check_exit 1、status 'failed'、scope_violations 2；`exit3` → failed、reason 'exit'、exit_code 3、data 为 null、messages 一行 `ERROR: T071 的执行端正在办：等它交付再重新核验（这时确认会被拒绝，稍后再试）`；`exit2` → failed、reason 'exit'、exit_code 2、data 为 null、messages 一行 `ERROR: 这个主任务现在不能重新核验`；`timeout` → timed_out；取消 → cancelled。
- 查询不存在的作业号回 404、messages 一行 `ERROR: 没有这个作业`；取消一个已结束的作业回 409、messages 一行 `ERROR: 作业已经结束`（照 mock/jobs.ts 的形状）。

### 4. 界面文案（逐字，实现时照抄）
- 行内按钮：可见文字「重新核验…」；aria-label「重新核验 <任务号>」（例如「重新核验 T071」），实现逐字写 `aria-label={\`重新核验 ${taskNo}\`}`（沿用任务号单元格里既有的 `taskNo` 变量，照既有两枚按钮的写法）；variant ghost、size sm；onKeyDown 遇到 Enter 停止冒泡（照既有两枚按钮的写法）；放在 [追加预算…] 之后，同在 `.hub-task-ops` 槽里（因此与 [停止…]、[追加预算…] 一样只出现在 active 与 blocked 的行，槽仍由 hubTaskActionsAllowed(task) 守着）。aria-label 不以「查看 」开头。
- 对话框标题：「重新核验：<任务号>」（例如「重新核验：T071」）。
- 预览中：一行「预览中…」。
- 预览七行（dl，顺序与文字逐字）：
  1. 标签「要核验的 attempt」，值是 preview.attempt。
  2. 标签「执行阶段」，值是 preview.stage，null 写「—」。
  3. 标签「attempt 状态」，值是 preview.attempt_state，null 写「—」。
  4. 标签「执行端退出码」，值是 preview.run_exit，null 写「—」。
  5. 标签「接着被打断的那一次」，值：interrupted 为 true 写「是」、false 写「否」、未知写「—」。
  6. 标签「上次核验」：last_check 为 null 写「没核验过」；否则写「<结论> · 退出码 <N> · 范围违规 <N>」，其中结论是 check_ok 为 true 写「通过」、false 写「没过」、未知写「—」，check_exit 与 scope_violations 为 null 时各自的 N 写「—」。
  7. 标签「车道」：heavy_lane 为 null 写「—」；为 false 写「不进重活车道」；为 true 且 lane_holder 为 null 写「要进重活车道」；为 true 且 lane_holder 非 null 写「要进重活车道（现在由 <holder> 占着）」。
- notes：预览的 notes 逐条列在列表里，原样显示。
- 结论块四行（dl，顺序与文字逐字）：「核验退出码」（值 check_exit，null 写「—」）、「范围违规」（值 scope_violations，null 写「—」）、「审计编号」（值 audit，null 写「—」）、「状态」（值 status，null 写「—」）；结果里的 notes 非空时逐条列出。
- 结论行：作业 succeeded 写「核验通过」；作业 failed 且 exit_code 为 1 写「核验没过」。
- 作业卡：标题「重新核验 <任务号>/<attempt>」（例如「重新核验 T071/attempt-002」）；kind 传 `hub-recheck`；timeoutSeconds 传 10800；进度条 aria-label「重新核验进行中」；失败标题「重新核验失败」（两张标签表新增项）；取消「取消」、已取消「已取消」、超时「超时（超过 10800 秒），已停止」（JobCard 既有文字）。
- 退出 3 的终态：显示内核原文（envelope 的 messages 逐行，原样），下面加一行「稍后再试」。
- 退出 4 的终态：显示一行「预览之后 attempt 或主任务变了，请重新预览」，并给一枚「重新预览」按钮。
- 错误句（照既有写法，不写「重新读取」，一律写「重读」）：预览被拒或建作业失败而服务没有给 messages 时写「预览没有成功，内核没有给出原因，请重读七端与信箱核对」；建作业失败或请求断开（Promise reject）时写「结果未知，请重读七端与信箱核对」。服务给了 messages 就照原文逐行显示（含服务自带的 ERROR: 前缀），不改写、不合并。
- 对话框按钮（footer）：预览成功时只有一枚 primary「确认重新核验」；预览被拒或建作业失败时给一枚 secondary「重新预览」，并且不渲染「确认重新核验」（预览已作废）；作业到终态后给一枚 secondary「再核验一次」。
- [再核验一次] 与 [重新预览] 的作用（逐字写死）：两枚按钮的动作完全一样，都是「先调 store 的 `clearRecheckJob(task)` 清掉该任务号这一个槽（该槽里的作业、该槽的 createError、该槽的计时器），再自动重新预览一次（随后可以再次确认重新核验）」。清槽只作用于该任务号：别的任务号（例如另一个对话框正在跑的任务）正在跑的作业与它的进度不受任何影响。不许用 `resetRecheckStoreForTests()` 实现这两枚按钮。

### 5. 对话框流程（HubRecheckDialog）
- 打开时：先看该任务号的 store 槽 —— 槽里有作业（未终态或终态）就显示它（进度或结论），不自动预览；槽里没有作业就自动预览一次（对话框没有要填的东西，不需要 [预览] 按钮）。
- 预览成功：显示第 4 节的七行与 notes，footer 出现「确认重新核验」。点它调 `startRecheckJob(task, confirmation)`（store 的默认请求就是 api 的 startHubRecheckJob(task, confirmation)）；建作业成功后显示作业卡（进度）。
- 预览被拒（200 但 ok 假）：显示服务 messages 原文（空则用那句「预览没有成功…」），footer 只给「重新预览」，不渲染「确认重新核验」。
- 建作业失败（任何非 201，含 409/503/400）：显示服务 messages 原文（空则用「结果未知…」），footer 只给「重新预览」。三个 409 的原文逐字是「ERROR: 确认号无效、已过期或已用过：请重新预览」「ERROR: 确认号与这次请求的参数不符：请重新预览」「ERROR: 这个主任务已经有一个重新核验在跑」。
- [重新预览] 与 [再核验一次] 的动作：调 `clearRecheckJob(task)`（只清该任务号这一个槽：作业、createError、计时器；别的任务号的槽不动）→ 自动重新预览一次 → 显示第 4 节的七行与 notes，footer 出现「确认重新核验」。这两枚按钮都不直接调 resetRecheckStoreForTests。
- 作业进行中：显示作业卡（进度条 + 已用秒数 + [取消]）。作业由 store 按任务号分槽，关掉对话框不取消作业（[取消] 按钮才取消），重开接着显示进度。
- 作业终态：succeeded → 结论块（结论行「核验通过」+ 第 4 节四行 + notes）；failed 且 exit_code 1 → 结论块（结论行「核验没过」+ 同四行）；failed 且 exit_code 3 → 内核原文 + 「稍后再试」；failed 且 exit_code 4 → 「预览之后 attempt 或主任务变了，请重新预览」+ [重新预览]；其它终态（exit 2、spawn-error、output-too-large、closing、timed_out、cancelled）交给 JobCard 自己的出错块 / 已取消 / 超时文字。终态由本对话框自己呈现时给 JobCard 传 suppressFailure（这样不出现笼统的「重新核验失败」）。
- 关框：`onClose(finished)`，finished 为真表示该任务槽里的作业已到终态。视图据此决定要不要重读（见第 6 节）。对话框在作业还在跑时关掉也照常关（作业照跑）。

### 6. 视图接线（hub-StatusView.tsx）
- 声明逐字不动；对 ../../api 仍只 import type；仍只 import ./hub-styles.css；既有文案与既有按钮不动。
- 新增状态：`const [recheckTask, setRecheckTask] = useState<string | null>(null);`。
- 新增三个 useCallback（打开、关闭、终态）：打开置 recheckTask；关闭置回 null，并在该任务的作业已终态时按既有机制记待聚焦的任务号再调 reload()（先关框、再记焦点、再 reload()，**不在回调体里直接 focus()**）；焦点仍由既有那个依赖 data 的 useEffect 按 `tbody tr[data-task="<任务号>"] button.hub-task-button` 落位。作业还在跑时关框只关框，不 reload（状态还没变）。
- 对话框挂在视图里：`{recheckTask !== null && <HubRecheckDialog task={recheckTask} onClose={closeRecheck} />}`。
- 按钮：`onClick` 打开对话框；onKeyDown 遇 Enter 停止冒泡。按钮在 `.hub-task-ops` 槽里、[追加预算…] 之后；aria-label 逐字 `重新核验 ${taskNo}`（taskNo 是任务号单元格里既有的变量名）。
- 本片**不新增** `<p className="hub-task-done">` 那一行（结论在对话框里），既有两行位置不动（仍在收件箱按钮之后）。
- useCallback 总数只会增加（基线 10 个），不许减少。

### 7. 作业存储（hubRecheckStore.ts）
- 槽的键是任务号（一个主任务一条），不同主任务互不影响。
- 轮询每秒一次（setTimeout 链）；最后一个订阅者卸载就停轮询；重开对话框时若槽里有未终态作业，接着轮询并显示进度。
- 建作业走 store 的 startRecheckJob：inflight 去重（同一任务已有未终态作业时直接返回那个作业，不再建新的）；建作业失败落 createError（信封原文）。
- 取消走 api 的 cancelHubRecheckJob；查询 404 落 failed；终态后不再轮询。
- `clearRecheckJob(task: string): void` 只清该任务号这一个槽：槽里的 job（连同 t0）、该槽的 createError、该槽的轮询计时器；别的任务号的槽与作业一律不动；不发任何请求。清完后该任务号回到初始态。这是 [再核验一次] 与 [重新预览] 唯一允许用的清槽入口。
- `resetRecheckStoreForTests()` 清空所有槽与计时器（供用例复位）；对话框与页面代码不许调用它。

### 8. 兼容性与边界
- 界面对“能不能核、核哪一个 attempt”不做任何判断：一切以预览为准；不解析 notes 文本去提前禁用确认。
- 执行端正在办时预览照常成功；确认后作业以 exit 3 结束；界面在终态给「稍后再试」，不提前拦。
- 令牌过期（exit 4）在作业终态给「预览之后 attempt 或主任务变了，请重新预览」。
- 字段值是 `<redacted>` 时一律按未知处理（布尔、文本、数字字段一样），显示成「—」，不因此判整份预览或结果不合格。
- 结论只显示第 4 节列的那几样（结论行、退出码、范围违规、审计编号、状态、notes）；不加别的次级标签，也不把 job.kind 之类的内部字段显示出来。
- 本片所有文案逐字来自第 4 节；不要另加说明文字。

### 9. 兼容性（本片不许破的钉住面，逐条）
1. **唯一必须改的旧断言**：tests/test_gate_t100_baseline.py 的第 588-589 行按字面钉住 desktop/web/src/mock/jobs.ts 的 kindFailedEnvelope 参数类型必须是 `JobKind | 'integrate-preview',`。站主定的设计把 api.ts 的 `JobView.kind` 放宽成 `JobKind | 'integrate-preview' | 'hub-recheck'`，这会让 mock/jobs.ts:282 的调用过不了 tsc（与 T100 返工日志里的同一类错误），所以那一行的参数类型必须放宽成 `JobKind | 'integrate-preview' | 'hub-recheck'`；据此 t100 的那条断言按 12-01 规则**照实改、不放宽**：正则从“必须恰好是 `JobKind | 'integrate-preview'`”改成“必须含 `'integrate-preview'`，可以再含 `'hub-recheck'`”，提示句同步改成写出新的联合。逐字见文末 gate_compat。除这两行外 t100 的文件一字不动，行尾保持 LF。执行端照 gate_compat 逐字改这两行即可，不改写法（门禁端那一侧的期望串转义由门禁端自己改，见门禁推代对照一节）。
2. t087 S05/S06/S07/S08/S09、t088 S01–S09、t090 S03–S06：视图声明逐字不动；页面的 children 逐字不动（HubStatusPage.tsx 本片一个字没改）；视图对 ../../api 只 import type、只 import ./hub-styles.css；不出现 style={{、dangerouslySetInnerHTML、role="status"、fetch / XMLHttpRequest / EventSource / WebSocket（连注释里也不许）；「重新读取」一律写「重读」。
3. `.hub-task-ops` 槽：仍由 hubTaskActionsAllowed(task) 守着、跟在任务号按钮之后；槽内不嵌套 `<span>`；不出现「查看 」；[停止…] 仍在 [追加预算…] 之前，本片的新按钮在 [追加预算…] 之后；页级既有用例里 `button[aria-label^="查看 "]` 的计数仍是 3（新按钮的 aria-label 是「重新核验 <任务号>」，不以「查看 」开头）。
4. useCallback 个数不少于基线（t090 记的是 10 个，t088 记的是 8 个，t087 记的是 5 个）；焦点走依赖 data 的 useEffect（按 button.hub-task-button 找那一行的任务号按钮）；调 reload() 的回调体里不直接 focus()。
5. HubStatusPage.tsx 的 token（PageFrame、title="七端与信箱"、load={getHubStatus}、getLetters、getInbox、空态标题、hub-StatusView）逐字不动；页面里不出现 `description`；不在运行时引 getHubTurns。
6. api.ts：文件头「14 个读函数」不动；既有导出一个不少、既有签名不改；不许 export async function；`WriteAction` 不加成员（hub.recheck 不进联合）；`export type JobKind` 六项一字不动、仍以 'doctor-record' | 'smoke' 结尾；JobView.kind 仍要匹配 `kind: JobKind | 'integrate-preview'`（放宽后前缀匹配仍成立）。
7. JobCard.tsx：两张标签表里既有的 runtime-scan / runtime-probe / models / doctor / doctor-record / smoke / integrate-preview 七项一字不动，只加 'hub-recheck' 一项；`kind?: JobKind | 'integrate-preview'` 放宽后前缀匹配仍成立；JOB_TIMEOUT_SECONDS 不加 hub-recheck（时限走 timeoutSeconds）；样式表仍只引 './job-card.css'。
8. mock/jobs.ts：除第 1 条那一行外一字不改（三个导出、扫描/探测/列模型/doctor/doctor-record 各支的字面片段、不许 WriteScenario、不许引 JSON）。
9. mock/writes.ts 的 WriteScenario 仍恰 27 个（不许加）；src/mock 的 JSON 仍恰 14 份（新夹具是 .ts）；src/pages 顶层仍恰 10 个 *Page.tsx（不加页面文件）；desktop/web/package.json 的依赖仍含基线那 11 样，一个都不许删（依赖清单与锁文件一个字不许动）。
10. 本片不推翻任何过渡断言：t009 的 shell-app、t010 的 shell-app 探针、page-app.test.tsx:91 与 readonly2-app.test.tsx:106、t032 的 UNTOUCHED_REL、t097 的 test_transitional_pending_is_empty、t014/t015/t021。
11. 本片不碰 t090门禁文件、hub-TurnsPanel.tsx、hub-turns-panel.test.tsx（T102 的三个文件），也不碰 hub-styles.css 与 page-hub-status.test.tsx。
12. gate_compat 只有第 1 条那两行，逐字见文末；执行端改完旧门禁后，交付信里逐条报告实际改了哪几行（只报告，不挡交付）。本版新增的 store 第四个导出 `clearRecheckJob` 使门禁 S04 的「store 三导出」断言要由门禁端改成四导出（含 clearRecheckJob）；这是门禁端的一处改动，执行端不改门禁文件。

### 10. 并发、取消与状态变化
- 同一主任务同时只许一个未终态的重新核验作业（服务也这么判，回 409「这个主任务已经有一个重新核验在跑」）；不同主任务互不影响。
- 作业状态机是既有六态：queued → running → succeeded / failed / cancelled / timed_out。取消走 `POST /api/v1/jobs/<id>/cancel`（api.ts 的 cancelHubRecheckJob）。
- 界面轮询每秒一次、组件卸载即停；作业在服务端照跑，关框不取消，重开接着显示进度。
- 作业在跑时对话框可关；关框后 store 保留该任务的作业与进度，重开接着显示。
- [再核验一次] / [重新预览] 只清该任务号这一个槽（clearRecheckJob(task)）：别的任务号正在跑的作业、它的进度与它的计时器都不受影响；服务端已存在的作业也不受影响（清槽只是本地不再追踪它，不发取消请求）。

## Steps
1. 读本合同 Repository facts 里点名的文件（desktop/web/src/api.ts、src/jobs/JobCard.tsx、src/jobs/integrateStore.ts、src/jobs/jobStore.ts、src/mock/jobs.ts、src/mock/integrate-preview.ts、src/mock/writes.ts、src/mock/hub-budget.ts、src/pages/readonly1/hub-StatusView.tsx、src/pages/readonly1/hub-logic.ts、src/pages/HubStatusPage.tsx、src/writes/HubBudgetDialog.tsx、src/writes/IntegratePreviewAction.tsx、src/components/Dialog.tsx、desktop/web/package.json、desktop/web/tests/page-hub-status.test.tsx、tests/test_gate_t088_baseline.py、tests/test_gate_t090_baseline.py、tests/test_gate_t100_baseline.py、ts/packages/ui/src/hubrecheckroutes.ts、ts/packages/ui/src/writeroutes.ts、ts/packages/ui/src/redaction.ts、ts/packages/ui/README.md），确认签名与形状与本合同时一致；不一致就停下并报告，不要照抄本文的行号。
2. desktop/web/src/api.ts：末尾追加第 1、2 节的类型与五个函数（全部 `export function`），并把 `JobView.kind` 与 `toJobView` 的 kind cast 两行放宽成 `JobKind | 'integrate-preview' | 'hub-recheck'`；其余既有内容一字不改。
3. desktop/web/src/mock/jobs.ts：只改第 171 行那一处参数类型（放宽成 `JobKind | 'integrate-preview' | 'hub-recheck'`），其余一字不改。
4. desktop/web/src/pages/readonly1/hub-logic.ts：追加第 1 节那一个常量与四个纯函数（第 2、4 节的逐字文案），既有导出一字不改。
5. 新建 desktop/web/src/mock/hub-recheck.ts（第 1、3 节：四个导出、按任务号的预览两档、按 ?write= 的建作业四档与终态各档、不用计时器、只 import type、用 `import { writeScenario } from './writes';` 读情景）。
6. 新建 desktop/web/src/jobs/hubRecheckStore.ts（第 1、7 节：按任务号分槽、每秒轮询、卸载即停、重开接着显示、inflight 去重、resetRecheckStoreForTests、以及 `clearRecheckJob(task: string): void` —— 只清该任务号这一个槽的 job/createError/计时器，别的任务号不动、不发请求）。
7. 新建 desktop/web/src/writes/HubRecheckDialog.tsx 与 desktop/web/src/writes/hub-recheck-dialog.css（第 4、5 节：自动预览、七行预览、确认、作业进度与四类终态、409 三档、取消、重开接着显示、[再核验一次]/[重新预览] 都先 clearRecheckJob(task) 再重新自动预览、逐字文案；css 只用令牌）。
8. desktop/web/src/jobs/JobCard.tsx：两张标签表各加 'hub-recheck' 一项，并把 `kind?:`那一行放宽成 `JobKind | 'integrate-preview' | 'hub-recheck'`；其余一字不改。
9. desktop/web/src/pages/readonly1/hub-StatusView.tsx：按第 6 节加第三枚按钮（aria-label 逐字 `重新核验 ${taskNo}`）、recheckTask 状态、三个 useCallback、对话框接线；声明与既有内容一字不改。
10. 新建五份用例：desktop/web/tests/hub-recheck-api.test.ts（真实模式注入假 live client，覆盖预览 URL 与正文、确认 URL 与正文只有 confirmation、201、400、三个 409 的原文、503、断线、各档终态与 `<redacted>` 的宽容解析；夹具模式覆盖 mock 的两档预览）、hub-recheck-logic.test.ts（第 2、4 节纯函数逐值）、hub-recheck-store.test.ts（按任务号分槽、轮询到终态即停、取消、建作业失败、重开接着显示、reset、clearRecheckJob 只清该任务号且别的任务号不受影响）、hub-recheck-dialog.test.tsx（自动预览、被拒、确认、进度、succeeded/exit 1/exit 3/exit 4 四种终态、三个 409、取消、重开接着显示、[再核验一次]/[重新预览] 清槽后重新预览）、hub-recheck-view.test.tsx（页级：第三枚按钮只出现在 active 与 blocked 的行、可见文字与 aria-label 逐字、Enter 不被行吃掉、关框后 reload 一次、焦点落在任务号按钮）。每份不少于 3 条；没有 skip / only / todo。desktop/web/tests/page-hub-status.test.tsx 一个字不改。
11. 按「兼容性」第 1 条改 tests/test_gate_t100_baseline.py 那两行（逐字照 gate_compat；只改那两行，行尾保持 LF，不要整文件重写，不改写法）。
12. 运行 Validation commands 中与改动相关的检查（V01–V04），记录命令与结果；写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S02 是必需的：内核的 fresh 检查树里没有 node_modules，desktop/web 的 npm test / typecheck / build 缺了它结构性必红。装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。S01 是为了 R01 里会跑 ts 侧探针的门禁（t097 等）也有依赖可用。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。G01 在基线树上应当失败（门禁文件由门禁端写好、内核做成基准提交），这是它「基线应失败」的含义；候选树上必须退出 0 并输出「\d+ passed」。基线检查记录由内核提供，执行端不重跑整套门禁。

- V01（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`tsc --noEmit`
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0
- V04（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/hub-recheck-api.test.ts tests/hub-recheck-logic.test.ts tests/hub-recheck-store.test.ts tests/hub-recheck-dialog.test.tsx tests/hub-recheck-view.test.tsx` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t101_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py tests/test_gate_t097_baseline.py tests/test_gate_t098_baseline.py tests/test_gate_t099_baseline.py tests/test_gate_t100_baseline.py -q` · cwd：仓库根 · 超时：5940s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：七端页主任务行有第三枚按钮「重新核验…」（aria-label 逐字 `重新核验 ${taskNo}`），只在 active 与 blocked 的行出现，且在 [追加预算…] 之后；Enter 不被行吃掉；证据：V04、G01；目的：入口在既有动作槽里，语义不靠猜。
- D02：点开自动预览（预览里没有要填的东西），预览逐字显示七行（attempt、执行阶段、attempt 状态、执行端退出码、接着被打断的那一次、上次核验、车道）与 notes；预览被拒时显示内核原文且不给「确认重新核验」；证据：V04、G01；目的：能不能核由内核说，界面不自己判。
- D03：确认请求逐字是 POST /api/v1/hub/tasks/<task>/recheck、正文只有 {confirmation}（不带 task、不带 attempt）；预览请求逐字是 POST /api/v1/preview、正文只有 action 与 args、args 只有 task；时限照合同；证据：V04；目的：带上多余键会 400、带 attempt 会 409。
- D04：作业按任务号分槽、kind 是 hub-recheck、时限 10800 秒；关掉对话框后作业照跑，重开接着显示进度；取消走既有取消路由；[再核验一次]/[重新预览] 只清该任务号这一个槽（store 的 clearRecheckJob），别的任务号正在跑的作业与进度不受影响；证据：V04；目的：关框不打断站主要等的活，重新预览也不误伤别的任务。
- D05：四种终态各有说法：succeeded「核验通过」、failed 且 exit 1「核验没过」（都带退出码、范围违规、审计编号、状态与 notes）、failed 且 exit 3 是内核原文加「稍后再试」、failed 且 exit 4 是「预览之后 attempt 或主任务变了，请重新预览」并给 [重新预览]；证据：V04、G01；目的：退出1 是结论不是故障，退出 3/4 是两种不同的下一步。
- D06：建作业的三个 409 各按服务 messages 原文显示（确认号无效/已过期/已用过；确认号与参数不符；已有一个重新核验在跑），并给 [重新预览]；503/400/断线也有说法（服务原文、结果未知、请重读七端与信箱核对）；证据：V04；目的：409 的三档要说清，不靠 exit_code 猜。
- D07：`<redacted>` 按未知处理（布尔、文本、数字字段一样），显示成「—」，不因此判整份预览或结果不合格；证据：V04；目的：脱敏不是数据坏了。
- D08：api.ts 新增五个函数与三个类型，全部 `export function`；`JobView.kind` 与 JobCard 的 `kind?:` 放宽成含 'hub-recheck'；`export type JobKind` 六项一字不动、WriteAction 不扩、文件头「14 个读函数」与既有导出不动；证据：V02、R01、G01；目的：不推翻既有常设断言。
- D09：JobCard 两张标签表各加 'hub-recheck' 一项（「重新核验失败」「重新核验进行中」），时限表不加；既有七项一字不动；证据：V01、V04、R01；目的：作业卡认得这一类作业。
- D10：mock/jobs.ts 只改那一行参数类型；t100 的两行断言照实改（只放宽到可含 'hub-recheck'，不放宽语义），其余一字不动、行尾保持 LF；证据：R01、G01、review；目的：类型改得对，旧门禁跟得上事实。
- D11：视图声明逐字、HubStatusPage 的 children 逐字；视图对 ../../api 只 import type、只 import ./hub-styles.css；槽内不嵌套 span、不出现「查看 」；useCallback 不减；焦点走依赖 data 的 useEffect；page-hub-status.test.tsx 一个字没改；证据：R01、G01、scope；目的：既有用例与 T102 的并行改动都不被撞。
- D12：新夹具只用 .ts、src/mock 的 JSON 仍 14 份、src/pages 顶层 *Page.tsx 仍 10 个、WriteScenario 仍 27 个、依赖与锁文件一个字节没动；证据：R01、scope；目的：不扩散约定。
- D13：desktop/web 全量用例、typecheck、build 通过；五份新用例各不少于 3 条、没有 skip/only/todo；证据：V01、V02、V03、V04；目的：这一片自己站得住。
- D14：所有修改都在允许集合内（mock/jobs.ts 只改那一行，t100 只改那两行，其余新文件按 allowed_new_files）；证据：scope。
- D15：没有删除、跳过或弱化既有测试；兼容性第 1 条的两处改动逐字照 gate_compat；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 hubrecheckroutes 的三档 409 原文、hubrecheckroutes 的正文键白名单、api.ts 的既有导出、hub-StatusView 的声明与槽的现状与本合同时不一致）。
- 必须修改允许范围之外的文件才能继续（例如要改 hub-styles.css、HubStatusPage.tsx、page-hub-status.test.tsx、hub-TurnsPanel.tsx、hub-turns-panel.test.tsx、tests/test_gate_t090_baseline.py、mock/writes.ts、jobStore.ts、desktop/web/package.json）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（3600 秒）：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 4
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 14400
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：读代码与事实核对 20 分钟；api.ts 与 mock/jobs.ts 20 分钟；hub-logic.ts 与 mock/hub-recheck.ts 25 分钟；store 20 分钟；对话框与 css 35 分钟；JobCard 与视图接线 20 分钟；五份用例 45 分钟；跑检查 25 分钟；最终报告 10 分钟；合计约 200 分钟（单次 attempt 上限 3600 秒）
- 说明：这三个上限是 `t101-desktop-hub-unstick-ui` 各版本的累计上限（调度器跨版本累计）；本版（合同 v2）之前已用掉 0 次 attempt、0 秒；本版至少留 2 次 attempt 与 2 倍以上单次时限；R01 那条回归门禁检查自身的超时上限是 5940 秒，不是 attempt 时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D15，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置；不碰 tests/test_gate_t101_*.py。
- 不删除、跳过或弱化测试来获得通过；兼容性第 1 条的两处改动逐字照 gate_compat，其余既有测试一律不动。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t100_baseline.py", "test": "test_s04_frontend_data_layer_store_and_card", "old": "if re.search(r\"kindFailedEnvelope\\s*\\(\\s*kind\\s*:\\s*JobKind\\s*\\|\\s*['\\\"]integrate-preview['\\\"]\\s*,\", strip_ts_comments(read_rel(MOCK_JOBS_REL))) is None:", "new": "if re.search(r\"kindFailedEnvelope\\s*\\(\\s*kind\\s*:\\s*JobKind\\s*\\|\\s*['\\\"]integrate-preview['\\\"](\\s*\\|\\s*['\\\"]hub-recheck['\\\"])?\\s*,\", strip_ts_comments(read_rel(MOCK_JOBS_REL))) is None:"}
{"file": "tests/test_gate_t100_baseline.py", "test": "test_s04_frontend_data_layer_store_and_card", "old": "problems.append(\"desktop/web/src/mock/jobs.ts 的 kindFailedEnvelope 参数类型应放宽成 JobKind | 'integrate-preview'（合同只许改这一行）\")", "new": "problems.append(\"desktop/web/src/mock/jobs.ts 的 kindFailedEnvelope 参数类型应放宽成 JobKind | 'integrate-preview' | 'hub-recheck'（合同只许改这一行）\")"}
```

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261205T103854868851Z-owner-da6f5c：

> 站主决定：选方案一，拆片。
>
> 1. T101 只做 B1 [重新核验…]：规划报告第 4 节步骤 1–9，包括行内按钮、对话框、作业进度与结论。B2 那几步不进本片合同。
>
> 2. B2 [跑站主回归…] 已登记为 T103（10:38Z，--after T101）：
>    - 合同端等 T101 结项、基线挪到新末端再开工；
>    - T103 的任务书引了本片规划报告第 2、3、5 节作起点。
>    本片合同的范围里不用给 B2 留口子。
>
> 3. 与 T102 的边界照规划报告第 11 节：
>    - 不碰 hub-styles.css；
>    - page-hub-status.test.tsx 只在末尾追加，或者另开新文件。
>    另告知：T102 站主已选 B，它会改 hub-TurnsPanel.tsx、hub-turns-panel.test.tsx 与 t090 门禁，本片也不碰这三个。
>
> 4. 其余照规划端的默认：
>    - 作业存储按任务号分槽，对话框关掉以后作业照跑；
>    - 执行端在办时，在终态那里给出“稍后再试”，不靠解析 notes 提前禁用；
>    - 字段值是 `"<redacted>"` 时照下游须知第 3 条宽容处理。
>    第 6 节的假设交合同端核实。

## Rework（返工第 1 轮，内核追加）

- 基线 `faba8ed2245546e939ac297acd85667d6634e89f` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

两条，都归执行端：①desktop/web/src/jobs/hubRecheckStore.ts 的 clearRecheckJob 用 slots.delete(task) 删掉运行时，丢掉该槽的订阅者计数——订阅者只在 useRecheckJob 的 effect（依赖 task）里加一次，删槽后下一次 runtime(task) 新建的运行时订阅者为 0，schedule 因订阅者不大于 0 直接返回。于是 [再核验一次]/[重新预览] 之后再次确认建的作业在对话框开着时永远不轮询、到不了终态、看不到结论与「再核验一次」，只有关框重开才恢复；违反合同 §4/§5（「随后可以再次确认重新核验」）、§5（作业进行中显示进度、终态给结论）与 §7（每秒轮询、重开接着轮询）。改法：就地复位该任务号的槽（job/t0/createError/creating 回到初始态、清该槽计时器、通知订阅者），不要删运行时；并补一条用例覆盖「再核验一次 → 再确认 → 轮询到终态」。②desktop/web/src/writes/HubRecheckDialog.tsx 在 exit 4 终态同时渲染两枚「重新预览」（footer 的 done 且非 exit4 时写再核验一次、否则写重新预览，与正文 exit4 块里那枚重新预览按钮），合同 §4 写的是「并给一枚「重新预览」按钮」；只留一枚即可（footer 那枚在 exit 4 时已经写「重新预览」，删正文那一枚改动最小），执行端自己的用例要跟着从 getAllByRole 取第 0 个改成 getByRole。
