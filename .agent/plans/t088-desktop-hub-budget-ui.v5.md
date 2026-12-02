# TASK: t088-desktop-hub-budget-ui

## Identity
- plan_version: 5
- repository: ThemisTally
- base_sha: 3589ea42f4d070f10a9e842127f1d5e9f35b25f4
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
在 desktop/web 的七端与信箱页，没结项的主任务表里，status 是 active 或 blocked、任务号合 ^T[0-9]{3,6}$ 的行，在 T087 留下的 `<span className="hub-task-ops">` 里、[停止…] 之后加一枚 [追加预算…] 按钮；点开是对话框（填新的 attempt 上限与理由 → [预览] 拿到内核预览、notes 与确认号 → [确认追加] 带确认号提交）；成功关框、页面重读并在页首显示「已追加 T 的预算（合同 K，上限 N 次，审计 Y）」；409 且 exit_code 4 时提示重新预览并保留已填的两栏，退出 3（正在办）照内核原文并加一句「稍后再试」，其余失败照内核原文，连接中断显示「结果未知，请重读七端与信箱核对」。

## Non-goals
- 不改服务、内核、scripts/、ts/；不加依赖；不加 *Page.tsx（仍恰好 10 个）；不在 desktop/web/src/pages/tasks/ 下加文件。
- 不改 T087 的停止路径：hubTaskActionsAllowed、停止对话框的既有文案与分支、[停止…] 按钮与 T087 的成功那一行都照旧；本片只在停止对话框里补站主裁定的那一格（messages 为空时的固定文案，见第 5、8 条）。
- 不改 mock/writes.ts、mock/hub-task-ops.ts、既有夹具与既有前端用例（page-hub-status.test.tsx 只加用例，既有断言与标题一个字不改；hub-stop-dialog.test.tsx 只加用例）。
- 不把 hub.budget 加进 api.ts 的 WriteAction，不走 preview()/mappedPreview()。
- 不轮询操作表；不做站主真窗口冒烟（仓库外，克隆里做：追加会真的出新版本合同）。
- src/mock 的 JSON 仍恰好 14 份；desktop/web/tests/live-api.test.ts 一个字不改。
- 不做批量追加；不做「合同还没写就不给按钮」（状态数据里没有合同字段，内核以退出 2 拒，界面照原文显示）。

## Repository facts
（下面每一行都读自提交 123adcf16e3a02661e9745f146d091e0a589e5f9，与本版 Identity.base_sha 同源；合同端只读核实，没有跑任何检查。基线上的检查结果由内核在执行前跑过，执行端不必在动手前再跑一遍整套测试。）

### 一、服务侧（T086 已落地，本片只读）
- 写动作登记：`hub.budget` 的必填键是 task、attempts、reason，没有可选键（ts/packages/ui/src/writeroutes.ts:108）。
- 参数校验（writeroutes.ts:283-295 的 validValue）：`attempts` 必须是 JSON 整数且 1 ≤ attempts ≤ 20（:286）；`reason` 走 validReplyText（:287）：必须是字符串，去掉首尾空白后 1–2000 个码点，且码点里不许有除 \t、\n、\r 以外的 C0 控制字符、DEL 与孤立代理项（:210-220）。不合格回 400「attempts 不合法」/「reason 不合法」。
- 内核 argv（writeroutes.ts:403-411）：`config hub budget --task=<task> --attempts=<attempts> --reason-b64=<base64(reason)>`；理由的 base64 由服务自己转，前端只交原文。
- 预览路由 POST /api/v1/preview（writeroutes.ts:476-497）：顶层只许 action 与 args 两个键（多一个键回 400「参数含有未知键」）；内核退出非 0 时回 200、ok 为假、data 为 null、messages 是内核原文（:485-492）；成功时 data 是 {preview: 脱敏后的内核那一层, confirmation}（两层：内核那一层在 data.preview.preview，notes 在 data.preview.notes，确认号在 data.confirmation）。
- 确认路由 POST /api/v1/hub/tasks/<task>/budget（writeroutes.ts:720-723，pattern 是 ^/api/v1/hub/tasks/([^/]+)/budget$）；路径参数 task 压进正文（mergeArgs，:432-443），正文键是 task、attempts、reason 加上 confirmation。
- 执行时服务端另加 --json（writeroutes.ts:596）；状态码（runWrite，:541-550）：退出 0 → 200；退出 4 → 409 且 exit_code 是 4；退出 3 且 action 是 hub.stop 或 hub.budget → 409 且 exit_code 是 3；其它非零（退出 2 等）→ 200、ok 为假、exit_code 原样；确认号无效、过期或用过 → 409、exit_code 是 null、原文「ERROR: 确认号无效、已过期或已用过：请重新预览」（:79、:586）；参数与确认号不配 → 409、exit_code 是 null、原文「ERROR: 确认号与这次请求的参数不符：请重新预览」（:80、:588）。
- 时限：服务 PREVIEW_TIMEOUT = 30、WRITE_TIMEOUT = 90（writeroutes.ts:40-42）；前端 api.ts 里同名常量 PREVIEW_TIMEOUT_SECONDS = 30（api.ts:444）、WRITE_TIMEOUT_SECONDS = 90（api.ts:446）。
- 脱敏白名单（ts/packages/ui/src/redaction.ts:360-364）：preview.version.*、preview.attempts_used、preview.max_attempts_total.*、preview.max_wall_seconds_total.*走 allowNonNegativeInt（非负整数，null 也放行）；preview.sha256_12 走12 位小写十六进制（:360）。notes 没登记，但默认脱敏对普通字符串原样保留（ts/packages/base/src/secrets.ts:245-255：字符串走 redactSecrets，凭据形状才被遮），所以 notes 照原文给到界面。
- 内核那一层的预览对象（scripts/kit_roles.py:2024-2029 的 _hub_budget_preview）：{task_id, version, attempts_used, max_attempts_total, max_wall_seconds_total, chars, sha256_12}；预览信封是 {dry_run: true, action: "hub.budget", preview: 那一层, needs_yes: false, notes: [...], state: v1;task=…;contract=…}（kit_roles.py:2004-2005）。
- 内核那一层的成功输出（kit_roles.py:2007）：{contract: 新合同键, attempts: 次数, audit: 审计号, notes: []}，_print_json 是 indent=2 的多行 JSON（kit_roles.py:747）。
- 内核计划（scripts/kit_hub.py:8447-8466 的 budget_plan）：attempts 必须大于现在的 max_attempts_total、至少「已用 + MIN_ATTEMPTS_LEFT」、且不超过 20；version 是 [现在, 之后]（派遣过的合同出下一版，版本 +1）；max_attempts_total 是 [现在, 之后]；max_wall_seconds_total 是 [现在, 之后]。
- 内核原文与退出码：没有登记主任务 → 「没有登记主任务 T」（退出 2，kit_hub.py:8531）；已结项/已停止/合同还没写 → 「T 是 <状态>、合同 <键或还没写>：没有可追加预算的执行阶段」（退出 2，:8532-8534）；执行端正在办 → 「T 的执行端正在办：等它交付再追加」（退出 3，:8539）；预览时同一情形不拒绝，写进 notes「T 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）」（:8540）；runner 正在办 → 「T 的 runner 正在办手上这一步（不等它让出锁）：稍后再试」（退出 3，kit_roles.py:1905 与 kit_hub.py:8549 一带的 task_quiet）；上限不对或合同重新校验没过 → 「预算没有追加成：…」（退出 3，:8548-8549）。
- 两种 state 令牌由服务另核、不交给前端：hub.budget 是 v1;task=<64 位十六进制|absent>;contract=<64 位十六进制|absent>（writeroutes.ts:55、kit_roles.py:1902）。确认号仍是 43 位 base64url。

### 二、前端现状（desktop/web）
- api.ts：1272 行起是站主回信段（HubReplyArgs、HubReplyPreview、HubReplyPreviewData、HubReplyReceipt、previewHubReply、sendHubReply、parseHubReplyReceipt），紧跟着是停止主任务段（HubStopArgs、HubStopPreview、HubStopPreviewData、previewHubStop、sendHubStop）。既有14 个读函数、文件头「14 个读函数」、既有导出全是 `export function 名字(` 的写法；既有导出与 WriteAction 一个不改。
- 组件库：Dialog 的 props 是 {open, onClose, title, children, footer, dismissible}；dismissible 为假时 Esc 不关、页头关闭钮禁用；打开时焦点进框内第一个不是页头关闭钮的可聚焦元素，关闭后焦点还给打开前的元素。TextField 的 props 含 label（可见标签，用 htmlFor 关联控件）与 inputMode（desktop/web/src/components/TextField.tsx:6-17）；组件库没有多行文本框组件 → 正文用原生 textarea。Button 的 props 含 variant、size、disabled、aria-label、onKeyDown。
- 纯函数 hub-logic.ts：既有 hubReplyChars（去首尾空白后的码点数）、t085 的六个回信函数与两个常量；t087 那一段有 HUB_STOP_MAX_CHARS = 2000、hubTaskActionsAllowed(task)、hubStopDoneLine(task, delivered, audit)、hubTaskBusy(messages)（原文含「执行端正在办」或「runner 正在办」时末尾补「稍后再试」）。既有导出一个不少，只加不改；对../../api 只 import type。
- 视图 hub-StatusView.tsx：任务格 taskCell 里先渲染任务号按钮（class 名 hub-task-button，aria-label「查看 <任务号> 的信件」，Enter 停止冒泡），紧接着是 `<span className="hub-task-ops">`，槽里目前只有一枚 ghost、sm 的 [停止…]（aria-label「停止 <任务号>」），整个槽由 hubTaskActionsAllowed(task) 守着；toRows 与 HubTaskTable 的 useMemo 依赖 tasks、onOpen、onStop；视图声明是 `export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> })`；成功那一行是 `<p className="hub-task-done">`，放在页首「站主收件箱」按钮之后；焦点机制是 focusTask + sentDataRef 两个 ref/state 与一个依赖 data 的 useEffect（重读换新 data 之后按 `tbody tr[data-task="<任务号>"] button.hub-task-button` 找那一行的任务号按钮并聚焦）。
- 页面 HubStatusPage.tsx 已经把 reload 传给视图，本片不用改。
- 夹具：desktop/web/src/mock/hub-status.ts 里 T072 是 active、T071 是 blocked、T068 是 stopped、T069 是 done（stopped 的行也在没结项那张表里）；desktop/web/src/mock/writes.ts 的 writeScenario() 有 stale 与 exit3 两个情景，exit3 在 hub 页没有被别的用途占用。
- 样式：hub-styles.css 里 `.hub-task-ops` 是 inline-flex（按钮之间不留多余间隔）、`.hub-task-done` 是页首那一行；对话框自己的样式表由对话框文件自己 import（照 hub-stop-dialog.css 的写法）。
- 表格的 roving tabindex（desktop/web/src/components/Table.tsx:54-64）与行的 keydown（:84-86，Enter 被 preventDefault）：新按钮要像既有按钮那样对 Enter 停止冒泡。

### 三、门禁钉住面（逐条在本基线上核过）
- tests/test_gate_t087_baseline.py：S04 段逐字钉住停止对话框的签名、标题「停止：」、三段错误文案（预览之后这封信或任务的状态变了，请重新预览 / 结果未知，请重读七端与信箱核对）、previewHubStop( / sendHubStop( / parseHubReplyReceipt( / hubTaskBusy(reply.body.messages) / reply.body.messages 等片段与「停用词」清单（style={{、dangerouslySetInnerHTML、role="status"、matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver、重新读取、getOperation(）；S05 段逐字钉住视图的新签名、任务号按钮之后的 `<span className="hub-task-ops">`、槽里的 variant="ghost"、size="sm"、停止…、onKeyDown、aria-label「停止 <任务号>」、槽里不许出现「查看 」、任务号按钮的 class 名 hub-task-button 不许改、`.hub-task-ops` 与 `.hub-task-done` 在 hub-styles.css 里有规则、视图只 import ./hub-styles.css。两枚按钮在槽里时 S04 与 S05 都仍成立。
- tests/test_gate_t087_baseline.py:984-993 的过渡断言 `test_transitional_row_has_only_the_stop_button`（docstring 985-986 写明「T088 会在 .hub-task-ops 里加第二枚 [追加预算…] 并推翻本条：T088 开工的合同落地之前退役本用例」；代码断言槽里恰一枚 `<Button`、视图里没有「追加预算」）在本片必红 → 按站主裁定退役这一条（写法见第 10 条）。
- desktop/web/tests/page-hub-status.test.tsx：既有 18 条用例的标题一个字不许改；:143 取行内第一枚 button 当任务号按钮；:167 数 aria-label 以「查看 」开头的按钮个数（3）；:150-158 rows 换新数组不抢焦点；T087 加的「七端与信箱的停止入口」一段按 aria-label 查按钮（`button[aria-label="停止 T072"]`）、不数按钮槽里的按钮个数 → 本片加第二枚按钮不与既有断言冲突。
- 其余钉住面与 T087 合同第 3 节相同且逐条复核过：t072 S07/S08、t073 S07/S08、t076、t079 S08/S09/S10、t080、t084、t085 S01/S02/S06/S08、t022 S02/S04、t006 D08/D14、t010/t011、t041、t047/t048/t071/t043 的冻结名单、src/mock 的 JSON 恰 14 份、src/pages 顶层恰 10 个 *Page.tsx、t006 D14 的禁令、css 的令牌与 px 规矩。本片要改的每个文件都按文件名在 tests/test_gate_*_baseline.py 里搜过、链查到底（含 T086、T087 各自的门禁）。

### 四、基线检查
内核在基线 123adcf16e 上跑过门禁与前端全量；本片新增的门禁 tests/test_gate_t088_baseline.py 由门禁端写、在基线上应当失败（它断言的是本片新增的行为）。执行端不必在动手前再跑一遍整套测试。

## Scope
- allowed_modified_files:
  - desktop/web/src/api.ts
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/writes/HubStopDialog.tsx
  - desktop/web/tests/hub-stop-dialog.test.tsx
  - desktop/web/tests/page-hub-status.test.tsx
  - tests/test_gate_t087_baseline.py
  - desktop/web/src/mock/hub-budget.ts
  - desktop/web/src/writes/HubBudgetDialog.tsx
  - desktop/web/src/writes/hub-budget-dialog.css
- allowed_new_files:
  - desktop/web/src/mock/hub-budget.ts
  - desktop/web/src/writes/HubBudgetDialog.tsx
  - desktop/web/src/writes/hub-budget-dialog.css
  - desktop/web/tests/hub-budget-api.test.ts
  - desktop/web/tests/hub-budget-logic.test.ts
  - desktop/web/tests/hub-budget-dialog.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t088_*.py
  - scripts/**
  - ts/**
  - desktop/web/src/live/**
  - desktop/web/tests/live-api.test.ts
  - desktop/web/tests/roles-hub-logic.test.ts
  - desktop/web/tests/roles-hub-turns.test.ts
  - desktop/web/src/mock/quizs.ts
  - desktop/web/src/mock/hub-roles.ts
  - desktop/web/src/mock/hub-inbox.ts
  - desktop/web/src/mock/hub-letters.ts
  - desktop/web/src/mock/hub-status.ts
  - desktop/web/src/mock/hub-reply.ts
  - desktop/web/src/mock/hub-task-ops.ts
  - desktop/web/src/mock/writes.ts
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx
  - desktop/web/src/pages/readonly1/roles-logic.ts
  - desktop/web/src/pages/readonly1/roles-styles.css
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/src/writes/HubReplyDialog.tsx
  - desktop/web/src/writes/hub-reply-dialog.css
  - desktop/web/package.json
  - desktop/web/package-lock.json
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- 候选里不出现未跟踪的临时文件（例如战后门禁留下的 tests/test_gate_t087_whitebox.py）：执行端不要在仓库里新建这类文件；临时草稿放工作目录的 .agent/runs/_scratch/ 下并删掉。

## Behavior contract
（下面的字符串逐字写死，实现时照抄。方括号 [预览]、[确认追加] 只是标记，按钮文案不带方括号。）

### 1. 能不能追加
- 照用 T087 落地的行判定，不新写：hubTaskActionsAllowed(task: HubStatusTask): boolean（status 是 active 或 blocked，且 task.task 合 ^T[0-9]{3,6}$；done、stopped、null 与未知取值都不行）。
- 界面：hubTaskActionsAllowed 为真的行才有 [追加预算…] 按钮；已停止的行（stopped 也在没结项那张表里）与已结项折叠里的行都没有。合同还没写的主任务也有这枚按钮（状态数据里没有合同字段），预览时内核以退出 2 拒，界面照内核原文显示。

### 2. 数据层（api.ts 另起一段注释块，文件头与既有读函数一个不改；写法照 T087 落的 previewHubStop/sendHubStop，不写 async）
- 新增类型（名字与字段逐字；字段顺序照内核 _hub_budget_preview 的键序 task_id, version, attempts_used, max_attempts_total, max_wall_seconds_total, chars, sha256_12）：
  - export interface HubBudgetArgs { task: string; attempts: number; reason: string }
  - export interface HubBudgetPreview { task_id: string; version: [number, number]; attempts_used: number; max_attempts_total: [number | null, number]; max_wall_seconds_total: [number | null, number]; chars: number; sha256_12: string }
  - export interface HubBudgetPreviewData { preview: HubBudgetPreview; notes: string[]; confirmation: string }
  - export interface HubBudgetReceipt { contract: string | null; attempts: number | null; audit: string | null }
- 新增函数（都写成 `export function 名字(` 的写法，不写 async）：
  - export function previewHubBudget(args: HubBudgetArgs): Promise<HttpReply<HubBudgetPreviewData>>
    - live 分支：client.post<unknown>('/api/v1/preview', { action: 'hub.budget', args: { task: args.task, attempts: args.attempts, reason: args.reason } }, PREVIEW_TIMEOUT_SECONDS)；正文逐字是 {action: 'hub.budget', args: {task, attempts, reason}}（顶层只有 action 与 args 两个键，args 里只有这三个键）；时限 30 秒。
    - 映射：body.data.preview.preview 那一层映射成 HubBudgetPreview（task_id 是字符串；version 是两个数字的数组；attempts_used 是数字；max_attempts_total 与 max_wall_seconds_total 都是两个元素的数组、第一项可以是 null；chars 是数字；sha256_12 是字符串）；notes 取 body.data.preview.notes，缺了或不是数组就给 []；确认号取 body.data.confirmation。映射不出（缺 preview 层、确认号不是字符串，或 preview 的字段形状不对）时 data 给 null，界面按失败处理并显示 body.messages 原文。
    - 夹具分支（liveClient() 为 null）走 mock/hub-budget.ts 的 mockHubBudgetPreview(args)。
  - export function sendHubBudget(args: HubBudgetArgs, confirmation: string): Promise<HttpReply<null>>
    - live 分支：client.post<null>('/api/v1/hub/tasks/' + encodeURIComponent(args.task) + '/budget', { task: args.task, attempts: args.attempts, reason: args.reason, confirmation }, WRITE_TIMEOUT_SECONDS)；路径里的任务号经过 encodeURIComponent；正文逐字是 {task, attempts, reason, confirmation}；时限 90 秒。
    - 夹具分支走 mockHubBudgetSend(args, confirmation)。
  - export function parseHubBudgetReceipt(output: readonly string[]): HubBudgetReceipt：把 output 用换行拼起来 JSON.parse，取 contract（字符串，否则 null）、attempts（整数，否则 null）、audit（字符串，否则 null）；解析不出时三项都是 null。
- 不改 WriteAction、preview()、mappedPreview()；既有导出、既有读函数与文件头「14 个读函数」一个不改；文件里不出现 `export async function`。

### 3. 夹具（desktop/web/src/mock/hub-budget.ts，新文件）
- 导出 export function mockHubBudgetPreview(args: HubBudgetArgs): Promise<HttpReply<HubBudgetPreviewData>> 与 export function mockHubBudgetSend(args: HubBudgetArgs, confirmation: string): Promise<HttpReply<null>>；对 ../api 只 import type；从 ./writes 引 writeScenario；不用计时器；文件里不写 JSON 字面量（output 用 JSON.stringify 生成）。
- 预览给一份固定的数据：task_id 取 args.task；version 给 [3, 4]；attempts_used 给 3；max_attempts_total 给 [5, args.attempts]；max_wall_seconds_total 给 [21600, 32400]；chars 取去首尾空白后的码点数（[...args.reason.trim()].length）；sha256_12 给固定的 12 位小写十六进制串 '0a1b2c3d4e5f'；确认号给一个43 位 base64url 的固定串 'cf-hub-budget-0123456789abcdefghijklmnopqrst'（照 mock/hub-task-ops.ts 里那个确认号的长度与形状）。
- notes：writeScenario() 是 'exit3' 时给 ['<任务号> 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）']，其余给 []。
- 确认时（情景取 writeScenario()）：
  - 'stale' → status 409，body 是 {ok: false, exit_code: 4, data: null, output: [], messages: ['ERROR: 主任务 ' + args.task + ' 的状态在预览之后变了：什么也没写，重新预览'], command: [], elapsed_ms: 12}。
  - 'exit3' → status 409，body 是 {ok: false, exit_code: 3, data: null, output: [], messages: ['ERROR: ' + args.task + ' 的执行端正在办：等它交付再追加'], command: [], elapsed_ms: 12}。
  - 其余 → status 200，body 是 {ok: true, exit_code: 0, data: null, output: JSON.stringify({contract: '20261201T120000000000Z-owner-a1b2c3', attempts: args.attempts, audit: 'aud-0123456789abcdef0123456789abcdef', notes: []}, null, 2).split('\n'), messages: [], command: [], elapsed_ms: 20}。

### 4. 纯函数（desktop/web/src/pages/readonly1/hub-logic.ts，只加不改）
- export const HUB_BUDGET_MAX_ATTEMPTS = 20；
- export const HUB_BUDGET_MAX_CHARS = 2000；
- export function hubBudgetAttempts(raw: string): number | null：只认不带符号、空格、小数点与指数的十进制整数串（/^[0-9]+$/u）；取值在 1 到 HUB_BUDGET_MAX_ATTEMPTS（1–20）之间就给那个整数，其余给 null。逐值钉住：'' → null、'0' → null、'1' → 1、'20' → 20、'21' → null、'2.5' → null、'+3' → null、' 3' → null、'3 ' → null、'1e1' → null、'03' → 3、'999999999999' → null。
- export function hubBudgetPair(pair: [number | null, number]): string：写成「<现在> → <之后>」，中间是「 → 」（U+2192，前后各一个半角空格）；现在是 null 时写「—」（U+2014）。例：hubBudgetPair([5, 8]) 是 '5 → 8'，hubBudgetPair([null, 8]) 是 '— → 8'。
- export function hubWallText(seconds: number | null): string：写成「<H> 小时 <M> 分」，H 与 M 都向下取整（H 是整小时，M 是剩下的整分钟）；null 写「—」。逐值钉住：0 → '0 小时 0 分'、59 → '0 小时 0 分'、60 → '1 小时 0 分'、3600 → '1 小时 0 分'、21600 → '6 小时 0 分'、14828 → '4 小时 7 分'、null → '—'。
- export function hubBudgetBusy(messages: readonly string[]): boolean：有一行含「正在办」且那一行不含「稍后再试」才是真（内核 runner 在办那一句原文自带「稍后再试」，不重复补）。'T072 的执行端正在办：等它交付再追加' → true；'T072 的 runner 正在办手上这一步（不等它让出锁）：稍后再试' → false；'预算没有追加成：--attempts 要大于现在的 5' → false；[] → false。
- export function hubBudgetDoneLine(task: string, receipt: HubBudgetReceipt): string：contract、attempts、audit 三项都有时写「已追加 <task> 的预算（合同 <contract>，上限 <attempts> 次，审计 <audit>）」；缺任何一项时写「已追加 <task> 的预算」。
- 理由计数复用 hubReplyChars（去首尾空白后的码点数，代理对算一个），不另写一份。
- t085 的六个回信函数与两个常量、t087 的 HUB_STOP_MAX_CHARS 与三个函数逐字不动；既有导出一个不少；对 ../../api 仍然只 import type；不碰 document.、window.、setTimeout、setInterval。

### 5. 对话框（desktop/web/src/writes/HubBudgetDialog.tsx 与 desktop/web/src/writes/hub-budget-dialog.css）
- 导出 export function HubBudgetDialog({ task, onClose, onDone }: { task: string; onClose: () => void; onDone: (receipt: HubBudgetReceipt) => void })。
- 用组件库的 Dialog：open 恒为 true（父组件控制挂载）、title 逐字「追加预算：<task>」、dismissible 在请求在途时为 false（别的时刻为 true）。
- 数字框：用组件库的 TextField，label 逐字「新的 attempt 上限」，inputMode 逐字 "numeric"，不设 type="number"（原样字符串交给 hubBudgetAttempts，jsdom 下行为也确定）；它是对话框里第一个可聚焦元素（Dialog 打开时焦点落在它的 input 上）。
- 理由：原生 textarea，aria-label 逐字「追加理由」，下面一行计数逐字 N/2000（N 是 hubReplyChars(reason)）。
- 按钮（放在 Dialog 的 footer 里，都用组件库的 Button）：[预览] 文案逐字「预览」；[确认追加] 文案逐字「确认追加」，只在预览成功之后出现。[预览] 在 hubBudgetAttempts(数字框的值) 是 null、理由字数是 0 或超过 2000、或请求在途时 disabled；[确认追加] 在没有预览或请求在途时 disabled。
- 预览区（只在预览成功后出现）：用 dl，五行，标签逐字「合同版本」「已用 attempt」「attempt 上限」「累计墙钟」「理由字数」，值分别是：
  - 合同版本：hubBudgetPair(preview.version)；
  - 已用 attempt：preview.attempts_used 加上「 次」；
  - attempt 上限：hubBudgetPair(preview.max_attempts_total)；
  - 累计墙钟：hubWallText(preview.max_wall_seconds_total[0]) + ' → ' + hubWallText(preview.max_wall_seconds_total[1])；
  - 理由字数：preview.chars 加上「 字」。
- notes：预览区的下面把 notes 逐条照原文列出（每条一行，不加前缀、不改写）。
- 预览之后改了数字框或理由的任何一栏 → 预览清空（[确认追加] 消失，要重新点 [预览]）。
- 发送中：Dialog 的 dismissible 为假，两枚按钮 disabled，焦点与内容不动。
- 报错用 `<pre>` 显示纯文本（多行用换行连起来）；不用 role=status、matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver；文件里不出现整词 fetch、XMLHttpRequest、EventSource、WebSocket（注释与字符串也算），也不出现 style={{、dangerouslySetInnerHTML、getOperation(、「重新读取」（一律写「重读」）、refetch、fetchX、innerHTML、eval(。
- 样式：desktop/web/src/writes/hub-budget-dialog.css，类名前缀用 hb-（与 hr-dialog、hs- 区分开），颜色一律取 --tt-* 令牌、尺寸取 --tt-space-*，不写十六进制颜色与颜色函数；除 0 与 1px 外的 px 字面量所在行要带 /* 出处注释 */。这份 css 由 HubBudgetDialog.tsx 自己 import，视图只引 ./hub-styles.css。

### 6. 接线（desktop/web/src/pages/readonly1/hub-StatusView.tsx；页面 HubStatusPage.tsx 不用改）
- 任务格：在 T087 的 `<span className="hub-task-ops">` 里、[停止…] 按钮之后加第二枚 Button（源码先后与渲染先后一致）：variant 是 ghost、size 是 sm、可见文字逐字「追加预算…」、aria-label 逐字「给 <任务号> 追加预算」（例如「给 T072 追加预算」，不以「查看 」开头）、onKeyDown 对 Enter 停止冒泡（照既有按钮的写法）。整个槽仍由 hubTaskActionsAllowed(task) 守着；行内第一枚 button 仍是任务号按钮（它在槽之前）。
- 视图状态：budgetTask 用 useState<string | null>（打开对话框的主任务号）；budgetDone 用 useState<string | null>（存 hubBudgetDoneLine 的结果或 null）。停止那套状态（stopTask、stopDone）与本片的状态各自独立，两套成功那一行各自渲染。
- 打开与关掉追加预算对话框的回调用 useCallback 稳住（toRows 与 HubTaskTable 的 useMemo 依赖里要加上它们，否则 rows 每次渲染换新数组、Table 会把表内焦点挪到行）。
- 对话框挂在视图里：budgetTask 不为 null 时渲染 <HubBudgetDialog task={budgetTask} onClose={…} onDone={…} />（从 ../../writes/HubBudgetDialog 引入；视图对 ../../api 仍然只 import type，运行时引 api 的是对话框文件）。
- 成功之后（onDone 收到回执）按这个顺序做：关掉对话框（setBudgetTask(null)）→ 记住成功那一行（setBudgetDone(hubBudgetDoneLine(taskNo, receipt))）→ 记下待聚焦的任务号 → 调 reload()。reload() 只是触发重读：PageFrame 的 reload 立刻兑现一个 Promise、不等新数据到，所以「重读落地」只能靠 data 换新对象来观察。
- 焦点：沿用 T087 已经落地的那套机制（focusTask 状态、sentDataRef 与依赖 data 的 useEffect），焦点放在对话框卸载之后、重读落地之后：在 rootRef.current 里按 `tbody tr[data-task="<任务号>"] button.hub-task-button` 找那一行的任务号按钮并 focus()。不在 onDone 的回调体里直接 focus()（Dialog 卸载时浮层会把焦点抢回去）。找不到那一行的任务号按钮就不移动焦点、不报错，并在执行报告里写一句。
- 成功那一行：`<p className="hub-task-done">{budgetDone}</p>`，放在页首「站主收件箱」按钮之后（t079 要求那枚按钮紧跟在未读段之后，所以成功那一行只能放它后面）。停止那套成功那一行照旧。

### 7. 错误与重试（追加预算对话框里的分支）
- 预览失败（status 不是 200、或 ok 为假、或 data 映射不出）：显示 reply.body.messages 的原文（逐行照原样，不加前缀）；messages 为空时显示逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」；预览区不出现；数字框与理由保留；可以再点 [预览]。
- 确认失败：
  - status 409 且 body.exit_code 是 4 → 显示逐字「预览之后主任务或合同变了，请重新预览」；数字框与理由保留；预览清空（[确认追加] 消失）。
  - status 409 且 body.exit_code 是 3 → 显示 reply.body.messages 的原文；hubBudgetBusy(reply.body.messages) 为真时末尾另加一句逐字「稍后再试」；数字框与理由保留；预览清空。
  - 其它失败（status 409 且 exit_code 是 null 的确认号过期、已用过、参数不符；status 200 但 ok 为假（退出 2：没登记、已结项、合同还没写）；其它状态码）→ 显示 reply.body.messages 的原文；messages 为空时显示逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」；数字框与理由保留；预览清空。
  - 连接中断（请求的 Promise reject）→ 显示逐字「结果未知，请重读七端与信箱核对」；数字框与理由保留；预览清空；不轮询操作表。
- 请求在途时不显示任何一条错误。

### 8. 站主裁定：停止对话框的同一格（desktop/web/src/writes/HubStopDialog.tsx 与 desktop/web/tests/hub-stop-dialog.test.tsx）
- 停止对话框的预览分支：预览映射不出、而内核回的 messages 又为空时，原来什么提示都不显示；现在显示逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」，与追加预算对话框同一句。
- 停止对话框的其它分支照旧：409 且 exit_code 4 显示逐字「预览之后这封信或任务的状态变了，请重新预览」；409 且 exit_code 3 显示原文并按 hubTaskBusy 加「稍后再试」；其它失败显示原文；连接中断显示逐字「结果未知，请重读七端与信箱核对」。
- 实现上只改「messages 为空」这一格：把 messages 为空时的错误集合换成上面那一句；既有文案、既有分支、既有签名都不改。
- desktop/web/tests/hub-stop-dialog.test.tsx 加一条用例：预览失败且 body.messages 为空时，界面显示逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」；既有用例一条不删、不弱化。

### 9. 用例
- desktop/web/tests/hub-budget-logic.test.ts（新）：第 4 条的纯函数逐值钉住——hubBudgetAttempts 的 ''、'0'、'1'、'20'、'21'、'2.5'、'+3'、' 3'、'3 '、'1e1'、'03'、'999999999999'；HUB_BUDGET_MAX_ATTEMPTS 是 20、HUB_BUDGET_MAX_CHARS 是 2000；hubBudgetPair 的 [5, 8] 与 [null, 8]；hubWallText 的 0、59、60、3600、21600、14828、null；hubBudgetBusy 的两句「正在办」原文与一句不相干的原文与空数组；hubBudgetDoneLine 的三项齐全与缺项两种。
- desktop/web/tests/hub-budget-api.test.ts（新）：照 desktop/web/tests/hub-task-ops-api.test.ts 的写法，用 setLiveClientForTests（从 ../src/live/mode 引入）注入假客户端、用完传 undefined 复原；断言预览请求的路径逐字是 /api/v1/preview、正文逐字是 {action: 'hub.budget', args: {task, attempts, reason}}、时限 30 秒；断言确认请求的路径逐字是 /api/v1/hub/tasks/T072/budget（任务号经 encodeURIComponent）、正文逐字是 {task, attempts, reason, confirmation}、时限 90 秒；断言预览映射（data.preview.preview 与 data.preview.notes 与 data.confirmation）与映射不出时 data 为 null；断言 parseHubBudgetReceipt 的正常、解析不出、字段类型不对三种。
- desktop/web/tests/hub-budget-dialog.test.tsx（新）：①打开后标题逐字「追加预算：T072」、焦点在数字框的 input、计数 0/2000、[预览] 禁用；②填一个合法上限与理由后 [预览] 可用；③上限填 '21'、'0'、'2.5'、'' 时 [预览] 禁用；④理由写 2001 个字时 [预览] 禁用、计数 2001/2000；⑤预览成功后五行逐字出现（合同版本 3 → 4、已用 attempt 3 次、attempt 上限 5 → 8、累计墙钟 6 小时 0 分 → 9 小时 0 分、理由字数 N 字）、notes 照原文列出、[确认追加] 出现；⑥改任一栏后 [确认追加] 消失；⑦确认成功回调 onDone 收到 contract、attempts、audit，对话框关闭；⑧409 且 exit_code 是 4 时显示逐字「预览之后主任务或合同变了，请重新预览」、两栏保留、[确认追加] 消失；⑨409 且 exit_code 是 3 且原文含「执行端正在办」时显示原文加逐字「稍后再试」；⑩其它失败显示内核 messages 原文，messages 为空时显示逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」；⑪连接中断显示逐字「结果未知，请重读七端与信箱核对」。
- desktop/web/tests/page-hub-status.test.tsx（改，只加「追加预算」用例）：
  ①T072（active）与 T071（blocked）的行有 [追加预算…]（可见文字逐字「追加预算…」、aria-label 逐字「给 T072 追加预算」），T068（stopped）没有，展开已结项后的 T069 也没有；
  ②点 [追加预算…] 打开对话框，标题逐字「追加预算：T072」，焦点在数字框；
  ③走完整链路（点 [追加预算…] → 填上限与理由 → [预览] → [确认追加]）确认成功后：reload 被调用一次、页首出现逐字「已追加 T072 的预算（合同 …，上限 8 次，审计 …）」、并且 document.activeElement 是那一行的任务号按钮（tbody tr[data-task="T072"] button.hub-task-button）；
  ④行内第一枚 button 仍是任务号按钮，aria-label 以「查看 」开头的按钮个数仍是 3（新增的按钮不以「查看 」开头）；
  ⑤新按钮的 Enter 不被行吃掉。
  既有用例一条不删、不弱化：断言与标题一个字不改，只加用例。
- desktop/web/tests/hub-stop-dialog.test.tsx（改，只加第 8 条那一条用例）。
- 新用例不用 skip、only、todo；live-api.test.ts 一行不改。

### 9.1 本片新门禁要断言的内容（tests/test_gate_t088_baseline.py；写给门禁端，执行端按 Scope 不得碰这个文件）
- 联网词与样式两条：一条查 desktop/web/src 下（src/live 除外）任何 .ts/.tsx/.css/.json 都不出现整词 fetch、XMLHttpRequest、EventSource、WebSocket，本片三份新源码文件（desktop/web/src/mock/hub-budget.ts、desktop/web/src/writes/HubBudgetDialog.tsx、desktop/web/src/writes/hub-budget-dialog.css）连子串（refetch、fetchX、innerHTML、eval( 那一类）也不许有；一条查 desktop/web/src/writes/hub-budget-dialog.css 只用设计令牌（没有十六进制颜色与颜色函数），除 0 与 1px 外的 px 字面量所在行带出处注释。
- 逐字记号：previewHubBudget( / sendHubBudget( / parseHubBudgetReceipt( / HubBudgetArgs / HubBudgetPreview / HubBudgetPreviewData / HubBudgetReceipt / hubBudgetAttempts( / hubBudgetPair( / hubWallText( / hubBudgetBusy( / hubBudgetDoneLine( / HUB_BUDGET_MAX_ATTEMPTS = 20 / HUB_BUDGET_MAX_CHARS = 2000；对话框标题「追加预算：」、数字框 label「新的 attempt 上限」、理由 aria-label「追加理由」、按钮「预览」「确认追加」、预览五行标签「合同版本」「已用 attempt」「attempt 上限」「累计墙钟」「理由字数」、行内按钮可见文字「追加预算…」与 aria-label「给 <任务号> 追加预算」、成功那一行「已追加 <任务号> 的预算」。
- 本片的固定文案：「预览没有成功，内核没有给出原因，请重读七端与信箱核对」（两个对话框同一句）与「预览之后主任务或合同变了，请重新预览」；既有 T087 停止对话框的「预览之后这封信或任务的状态变了，请重新预览」照旧。
- 这份门禁在基线上应当失败（断言的是本片新增的行为）；DoD 的 D12 由这里的联网词与样式两条断言、加上 R01 里既有门禁的联网词断言共同证明。

### 10. 兼容性
- 门禁里列出的逐字片段一条都不推翻：t072 S07/S08、t073 S07/S08、t076、t079 S08/S09/S10、t080、t084、t085 S01/S02/S06/S08、t022 S02/S04、t006 D08/D14、t010/t011、t041、t047/t048/t071/t043 的冻结名单。T087 门禁的 S01–S09 各段在两枚按钮下仍成立（槽里仍含 ghost/sm/停止…/onKeyDown 与 aria-label「停止 <任务号>」，成功那一行仍放在「站主收件箱」按钮之后）。
- 唯一被推翻的是 T087 门禁里那一条过渡断言，按站主裁定退役，写法写死如下：
  - 删除 tests/test_gate_t087_baseline.py 里的 `def test_transitional_row_has_only_the_stop_button():` 整个函数（本基线上是 984–993 行：docstring 985-986、need_file(DIALOG_REL) 987、text = read_rel(VIEW_REL) 988、code = strip_ts_comments(text) 989、span = _tag_block(...) 990、assert span 991、assert span.count("<Button") == 1 992、assert "追加预算" not in text 993）；
  - 把该文件模块说明里的那一行「- transitional：本片行内只有一枚 [停止…]（T088 加 [追加预算…] 之前成立）。」（第 25 行）改成一句注明：这条过渡断言（test_transitional_row_has_only_the_stop_button）已由 T088 的合同退役，原因是 T088 在 .hub-task-ops 里加了第二枚 [追加预算…]；
  - 该文件的其余断言、helper、常量与 docstring 一条不动；退役之后 R01 仍应通过（少一条断言，不是弱化其余断言）。
  - 依据：仓库以前退役过渡断言的先例是删掉用例并在文件头写明（例如 tests/test_gate_t003_baseline.py 的「过渡断言（test_transitional_ 开头）」一段、tests/test_gate_t006_baseline.py 的文件头说明）；不改成「断言两枚按钮都在」，因为那样 t087 的门禁在 T088 落地之前就不成立，R01（基线应通过）会红。
- api.ts：文件头「14 个读函数」与既有读函数、既有导出、WriteAction 一个不改；既有导出仍是 `export function 名字(` 的写法；新加的三个函数也不写 async。
- src/mock 的 JSON 仍恰好 14 份；*Page.tsx 仍恰好 10 个；本片不加页面文件、不加 JSON 夹具、不加依赖；desktop/web/package.json 与锁文件一个不改。
- 联网词：desktop/web/src 下（src/live 除外）任何文件都不许出现整词 fetch、XMLHttpRequest、EventSource、WebSocket，注释与字符串也算；hub-logic.ts 与本片三份新源码文件连子串（refetch、fetchX、innerHTML、eval( 那一类）都不行。「重新读取」一律写「重读」。
- 视图与页面的既有逐字片段（t073、t079、t085 列的那些）与四列表头全部保留；本片只加，不移除、不改写。

### 11. 待站主裁定
无。B1–B16 在新基线 123adcf16e 上逐条核实过（见 Repository facts）：路由与入参键、预览与成功的形状、状态码与内核原文、脱敏白名单、钉住面与冻结名单、mock/writes.ts 的 exit3 占用都已定死。站主裁定 2.1 要求的固定文案由合同端定为「预览没有成功，内核没有给出原因，请重读七端与信箱核对」，两个对话框同一句，写在第 5、7、8 条里。

## Steps
1. 读 Repository facts 里点名的文件（desktop/web/src/api.ts、pages/readonly1/hub-logic.ts、hub-StatusView.tsx、components/Dialog.tsx、components/TextField.tsx、components/Button.tsx、components/Table.tsx、components/overlay/useOverlayFocus.ts、writes/HubStopDialog.tsx、mock/hub-task-ops.ts、mock/writes.ts、mock/hub-status.ts、shell/PageFrame.tsx、ts/packages/ui/src/writeroutes.ts 与 redaction.ts、ts/packages/base/src/secrets.ts、scripts/kit_roles.py 与 scripts/kit_hub.py 的 hub budget 几段、tests/test_gate_t072_baseline.py、test_gate_t073_baseline.py、test_gate_t076_baseline.py、test_gate_t079_baseline.py、test_gate_t084_baseline.py、test_gate_t085_baseline.py、tests/test_gate_t087_baseline.py 的相关小节），确认符号与本合同时一致；不一致就停下并报告，不要照抄本文的行号。
2. desktop/web/src/api.ts：按第 2 条加四个类型与三个函数（文件头与既有读函数一个不改）。
3. desktop/web/src/mock/hub-budget.ts：按第 3 条写夹具。
4. desktop/web/src/pages/readonly1/hub-logic.ts：按第 4 条加纯函数（只加不改）。
5. desktop/web/src/writes/HubBudgetDialog.tsx 与 hub-budget-dialog.css：按第 5、7 条写对话框。
6. desktop/web/src/pages/readonly1/hub-StatusView.tsx：按第 6 条接线（焦点那三条顺序一起做到）。
7. desktop/web/src/writes/HubStopDialog.tsx 与 desktop/web/tests/hub-stop-dialog.test.tsx：按第 8 条补那一格与那一条用例。
8. tests/test_gate_t087_baseline.py：按第 10 条退役那一条过渡断言（只删那一个函数与改文件头那一行）。
9. 按第 9 条写四份用例（三份新用例 + page-hub-status.test.tsx 加用例 + hub-stop-dialog.test.tsx 加一条用例）。
10. 运行 Validation commands 中与改动相关的检查，记录命令与结果。
11. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t088_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py -q` · cwd：仓库根 · 超时：5160s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`tsc --noEmit`
- V03（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/hub-budget-dialog.test.tsx tests/hub-budget-api.test.ts tests/hub-budget-logic.test.ts` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V04（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/hub-stop-dialog.test.tsx` · cwd：desktop/web · 超时：600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`

## Definition of done
- D01：active 与 blocked 的行在 T087 的 .hub-task-ops 槽里有第二枚 [追加预算…]（可见文字逐字「追加预算…」、aria-label 逐字「给 <任务号> 追加预算」、在 [停止…] 之后），stopped、done 与不合形状的任务号没有；行内第一枚 button 仍是任务号按钮；证据：V01（desktop/web/tests/page-hub-status.test.tsx 里新增的「追加预算」接线用例①④）；目的：不给不能追加的任务开入口，也不挤掉既有的任务号按钮与 [停止…]。
- D02：新上限与理由的输入校验逐值正确（hubBudgetAttempts 只认 1–20 的十进制整数串；理由按去首尾空白后的 1–2000 码点；不合法时 [预览] 禁用）；证据：V03（desktop/web/tests/hub-budget-logic.test.ts 与 desktop/web/tests/hub-budget-dialog.test.tsx 的 ②③④）；目的：不合法的上限与超长的理由进不了内核。
- D03：先 [预览] 拿到内核预览、notes 与确认号，预览列出五行（合同版本、已用 attempt、attempt 上限、累计墙钟、理由字数）并照原文列出 notes，之后才出现 [确认追加]；预览之后改任一栏就清掉预览；证据：V03（desktop/web/tests/hub-budget-dialog.test.tsx 的 ⑤⑥）；目的：确认之前看得到将要发生什么。
- D04：409 且 exit_code 是 4 时提示逐字「预览之后主任务或合同变了，请重新预览」并保留已填的两栏；证据：V03（desktop/web/tests/hub-budget-dialog.test.tsx 的 ⑧）；目的：并发变化时不丢站主填的上限与理由。
- D05：409 且 exit_code 是 3 且原文含「正在办」时显示原文并加逐字「稍后再试」；其它失败照内核原文；连接中断显示逐字「结果未知，请重读七端与信箱核对」且不轮询；证据：V03（desktop/web/tests/hub-budget-dialog.test.tsx 的 ⑨⑩⑪）；目的：忙的时候说得清为什么没成，也不把结果说成确定。
- D06：预览映射不出（或确认失败）且内核回的 messages 为空时，两个对话框都显示逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」；证据：V03（desktop/web/tests/hub-budget-dialog.test.tsx 的 ⑩）、V04（desktop/web/tests/hub-stop-dialog.test.tsx 新增的那一条用例）；目的：出了错一定有话说，不让界面一片空白。
- D07：确认成功后关框、页面重读（reload 被调用一次）、页首显示逐字「已追加 <任务号> 的预算（合同 K，上限 N 次，审计 Y）」（回执缺项时退回逐字「已追加 <任务号> 的预算」）、焦点最终落在那一行的任务号按钮上；证据：V03（desktop/web/tests/hub-budget-dialog.test.tsx 的 ⑦）、V01（desktop/web/tests/page-hub-status.test.tsx 新增用例③）；目的：站主知道预算已经追加了，键盘也还停在那条主任务上。
- D08：请求逐字正确——预览 POST /api/v1/preview、正文 {action: 'hub.budget', args: {task, attempts, reason}}、时限 30 秒；确认 POST /api/v1/hub/tasks/<任务号>/budget、正文 {task, attempts, reason, confirmation}、时限 90 秒；回执解析取 contract、attempts、audit；live-api.test.ts 一个字没改；证据：V03（desktop/web/tests/hub-budget-api.test.ts）、scope；目的：路由与入参名错了，服务会 400。
- D09：夹具三种情景（stale 回 409 与 exit_code 4、exit3 回 409 与 exit_code 3、其余成功）与成功 output 可解析出 contract、attempts、audit；证据：V03（desktop/web/tests/hub-budget-dialog.test.tsx 的 ⑧⑨⑦经夹具分支）；目的：界面那几条分支在夹具模式下也能演示。
- D10：纯函数逐值正确（hubBudgetAttempts、hubBudgetPair、hubWallText、hubBudgetBusy、hubBudgetDoneLine、HUB_BUDGET_MAX_ATTEMPTS、HUB_BUDGET_MAX_CHARS）；证据：V03（desktop/web/tests/hub-budget-logic.test.ts）；目的：能不能追加与成功文案不靠界面里现写的判断。
- D11：既有门禁一条不推翻——R01 里 t001–t087 的门禁全过；唯一被退役的是站主授权的那一条过渡断言（tests/test_gate_t087_baseline.py 的 test_transitional_row_has_only_the_stop_button，984–993 行），退役后该文件其余断言一条不动；api.ts 的既有读函数、文件头与既有导出一个没改；src/mock 的 JSON 仍恰好 14 份；*Page.tsx 仍恰好 10 个；没有新依赖；证据：R01、G01；目的：不推翻旧门禁钉住的东西。
- D12：desktop/web/src 下（src/live 除外）没有整词 fetch、XMLHttpRequest、EventSource、WebSocket，本片三份新源码文件连子串也没有；新样式只用设计令牌、除 0 与 1px 外的 px 所在行带出处注释；视图仍只 import ./hub-styles.css，对话框只 import 自己那份 css；证据：G01（本片新门禁里查新源码文件与新样式表那两条断言，见第 9.1 条）、R01（既有门禁 t022 与 t085 里查 desktop/web/src 整词联网词那两条断言）；目的：界面上不出现网络接口名，样式与既有页面同一套。
- D13：前端全量用例与 tsc 过；新用例没有 skip/only/todo；既有用例一条不删不弱化（只加用例）；证据：V01、V02；目的：这一片自己站得住。
- D14：所有修改都在允许集合内；证据：scope。
- D15：没有删除、跳过或弱化既有测试（唯一删除的是站主授权退役的那一条过渡断言，退役范围与理由写在本合同第 10 条）；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 T086 的预算路由路径、入参键、预览形状、状态码映射或内核原文与本文不一致）。
- 必须修改允许范围之外的文件才能继续（例如要改 desktop/web/tests/live-api.test.ts、src/mock 的既有夹具、desktop/web/package.json 或锁文件、tests/test_gate_t088_*.py，或要改 T087 门禁里那一条过渡断言之外的任何断言）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（5400 秒）：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 7
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与事实核对 8 分钟；数据层12 分钟；夹具 6 分钟；纯函数 8 分钟；对话框 22 分钟；接线 12 分钟；停止对话框那一格与门禁退役 8 分钟；用例 25 分钟；跑检查 12 分钟；最终报告 5 分钟；合计约 118 分钟（单次 attempt 上限 5400 秒；超出的部分留给返工 attempt）
- 说明：这两个上限是 t088-desktop-hub-budget-ui 各版本的累计上限（调度器跨版本累计）；本任务已用掉 0 次 attempt、0 秒；R01 那条回归门禁检查自身的超时上限是 5160 秒，不是 attempt 时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D15，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过（唯一例外是合同第 10 条写死的、站主授权退役的那一条过渡断言）。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261129T021803365464Z-owner-4440fa：

> 站主（转 T087 门禁端的提醒，给 T088 合同端）：T087 的门禁文件 tests/test_gate_t087_baseline.py 里有一条过渡断言 test_transitional_row_has_only_the_stop_button（约 984 行，含「视图里没有『追加预算』」）。本片在行上加第二枚按钮 [追加预算…] 时它必红。
>
> - 合同 Scope 放开 tests/test_gate_t087_baseline.py，只按名字退役这一条，T087 门禁的其余断言一条不动。
> - 退役的写法照仓库里以前退役过渡断言的先例：删掉或改成断言两枚按钮都在，由合同端定，写进兼容性一节。
> - T087 落地后，本片基线里才有这份文件。合同端在新基线上核对行号与原文。

站主来信 20261201T033924116926Z-owner-54264d：

> 站主（给 T088 合同端，T087 已于 12-01 03:38Z 落地 1755fa29）：转 T087 战后审核的一条非阻塞意见，本片顺手做掉。
>
> 1. T087 的停止对话框：预览映射不出、而内核回的 messages 又为空时，对话框什么提示都不显示（T087 合同没写这一格）。
>    - 本片的追加预算对话框照同一套分支写，这一格要显示一句固定的话，例如「预览没有成功，内核没有给出原因，请重读七端与信箱核对」。
>    - 文字由合同端定，逐字写进合同。
>    - 停止对话框的同一格一并补上，两个对话框用同一句。改停止对话框要在 Scope 里放开 desktop/web/src/writes/HubStopDialog.tsx 与它的用例。
> 2. 同一份审核另提了三点，写合同时照办：
>    - Repository facts 写行号时，写明读自哪个提交，并和 Identity.base_sha 一致；
>    - DoD 的“证据”写到真正证明它的那条检查（例如联网词与样式由 G01 的哪几条证明），不要笼统写 R01；
>    - 战后门禁留在工作目录里的未跟踪文件（例如 tests/test_gate_t087_whitebox.py）不进候选。
> 3. t088-reply-01 那条照旧：放开 tests/test_gate_t087_baseline.py，只按名字退役 test_transitional_row_has_only_the_stop_button。T087 已落地，合同端在新基线上核对它的行号与原文。

## Rework（返工第 1 轮，内核追加）

- 基线 `92df0083db5a28e7e1af20200475b5e840091df0` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            if T087_RETIRED_TEST not in doc or "T088" not in doc or "退役" not in doc:
                problems.append(f"{GATE_T087_REL} 的文件头应注明：{T087_RETIRED_TEST} 已由 T088 的合同退役（写出用例名与理由）")
            for name in T087_GATE_KEEP:
                if ("def " + name + "(") not in source:
                    problems.append(f"{GATE_T087_REL} 的其余断言 {name} 一条不动（不该被删或改名）")
    >       fail_if(problems, "T087 过渡断言的退役（S09）")
    
    tests\test_gate_t088_baseline.py:1237: 
    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    problems = ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    title = 'T087 过渡断言的退役（S09）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: T087 过渡断言的退役（S09）：
    E         - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    E       assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    
    tests\test_gate_t088_baseline.py:326: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t088_baseline.py::test_s01_logic_pure_functions - AssertionError: 纯函数（S01）：
      - hubBudgetDoneLine 的回执类型 HubBudgetReceipt 应从 ../../api 以 import type 引入
    assert not ['hubBudgetDoneLine 的回执类型 HubBudgetReceipt 应从 ../../api 以 import type 引入']
    FAILED tests/test_gate_t088_baseline.py::test_s03_mock_fixture - AssertionError: 夹具（S03）：
      - 夹具的 notes 应看 writeScenario() 是不是 'exit3'
      - 夹具在 exit3 时应给「执行端正在办…稍后再试）」那条 note，其余给 []
    assert not ["夹具的 notes 应看 writeScenario() 是不是 'exit3'", '夹具在 exit3 时应给「执行端正在办…稍后再试）」那条 note，其余给 []']
    FAILED tests/test_gate_t088_baseline.py::test_s06_stop_dialog_same_cell - AssertionError: 停止对话框的同一格（S06）：
      - desktop/web/tests/hub-stop-dialog.test.tsx 应加「messages 为空」那一条用例（基线 11 条，只加不删）
      - desktop/web/tests/hub-stop-dialog.test.tsx 应含逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」
    assert not ['desktop/web/tests/hub-stop-dialog.test.tsx 应加「messages 为空」那一条用例（基线 11 条，只加不删）', 'desktop/web/tests/hub-stop-dialog.test.tsx 应含逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」']
    FAILED tests/test_gate_t088_baseline.py::test_s07_test_files - AssertionError: desktop/web/tests/hub-budget-api.test.ts 不存在（基线上还没有，T088 的新文件）
    assert False
     +  where False = is_file()
     +    where is_file = WindowsPath('C:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a001-verify-29l2_lry/desktop/web/tests/hub-budget-api.test.ts').is_file
    FAILED tests/test_gate_t088_baseline.py::test_s09_compatibility_and_t087_retirement - AssertionError: T087 过渡断言的退役（S09）：
      - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    5 failed, 4 passed in 0.39s

- R01：退出码 1 ≠ 期望 0

    ........................................................................ [ 29%]
    ........................................................................ [ 34%]
    ........................................................................ [ 38%]
    ........................................................................ [ 43%]
    ........................................................................ [ 48%]
    ........................................................................ [ 53%]
    ........................................................................ [ 58%]
    ........................................................................ [ 63%]
    ........................................................................ [ 68%]
    ........................................................................ [ 73%]
    ........................................................................ [ 77%]
    ........................................................................ [ 82%]
    ........................................................................ [ 87%]
    ........................................................................ [ 92%]
    ........................................................................ [ 97%]
    ......................................F                                  [100%]
    ================================== FAILURES ===================================
    _______________ test_transitional_row_has_only_the_stop_button ________________
    
        def test_transitional_row_has_only_the_stop_button():
            """T088（追加预算）会在 .hub-task-ops 里加第二枚 [追加预算…] 并推翻本条：T088 开工的合同落地之前退役本用例。
            本片（87a）只做「停止」：行内只有一枚 [停止…]——span.hub-task-ops 里恰一枚 Button，视图里没有「追加预算」。"""
            need_file(DIALOG_REL)
            text = read_rel(VIEW_REL)
            code = strip_ts_comments(text)
            span = _tag_block(code, OPS_SPAN_WANT, "</span>")
            assert span, '任务格应有 <span className="hub-task-ops">'
    >       assert span.count("<Button") == 1, "本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）"
    E       AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    E       assert 2 == 1
    E        +  where 2 = <built-in method count of str object at 0x0000000005CBEBA0>('<Button')
    E        +    where <built-in method count of str object at 0x0000000005CBEBA0> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    
    tests\test_gate_t087_baseline.py:992: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t087_baseline.py::test_transitional_row_has_only_the_stop_button - AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    assert 2 == 1
     +  where 2 = <built-in method count of str object at 0x0000000005CBEBA0>('<Button')
     +    where <built-in method count of str object at 0x0000000005CBEBA0> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    1 failed, 1478 passed in 1189.06s (0:19:49)

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    > themistally-desktop-web@0.0.0 test
    > vitest run --maxWorkers=4 --minWorkers=1 tests/hub-budget-dialog.test.tsx tests/hub-budget-api.test.ts tests/hub-budget-logic.test.ts
    
    
    [1m[7m[36m RUN [39m[27m[22m [36mv2.1.8 [39m[90mC:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a001-verify-29l2_lry/desktop/web[39m
    
    [2mfilter:  [22m[33mtests/hub-budget-dialog.test.tsx[2m, [22mtests/hub-budget-api.test.ts[2m, [22mtests/hub-budget-logic.test.ts[39m
    [2minclude: [22m[33msrc/**/*.test.{ts,tsx}[2m, [22mtests/**/*.test.{ts,tsx}[2m, [22mgate-probe/**/*.test.{ts,tsx}[39m
    [2mexclude:  [22m[33m**/node_modules/**[2m, [22m**/dist/**[2m, [22m**/cypress/**[2m, [22m**/.{idea,git,cache,output,temp}/**[2m, [22m**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*[39m
    [31m
    No test files found, exiting with code 1[39m

## Rework（返工第 2 轮，内核追加）

- 基线 `5691353e94fcc7c65cff3ab955916726a3aa82f0` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            source = read_rel(GATE_T087_REL)
            problems = []
            if ("def " + T087_RETIRED_TEST + "(") in source:
                problems.append(f"{GATE_T087_REL} 的过渡断言 {T087_RETIRED_TEST} 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）")
            if T087_OLD_HEADER_LINE in source:
                problems.append(f"{GATE_T087_REL} 文件头那一行「{T087_OLD_HEADER_LINE}」应换成注明这条过渡断言已由 T088 的合同退役")
            doc = ast.get_docstring(ast.parse(source)) or ""
            if T087_RETIRED_TEST not in doc or "T088" not in doc or "退役" not in doc:
                problems.append(f"{GATE_T087_REL} 的文件头应注明：{T087_RETIRED_TEST} 已由 T088 的合同退役（写出用例名与理由）")
            for name in T087_GATE_KEEP:
                if ("def " + name + "(") not in source:
                    problems.append(f"{GATE_T087_REL} 的其余断言 {name} 一条不动（不该被删或改名）")
    >       fail_if(problems, "T087 过渡断言的退役（S09）")
    
    tests\test_gate_t088_baseline.py:1237: 
    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    problems = ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    title = 'T087 过渡断言的退役（S09）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: T087 过渡断言的退役（S09）：
    E         - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    E       assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    
    tests\test_gate_t088_baseline.py:326: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t088_baseline.py::test_s03_mock_fixture - AssertionError: 夹具（S03）：
      - 夹具的 notes 应看 writeScenario() 是不是 'exit3'
      - 夹具在 exit3 时应给「执行端正在办…稍后再试）」那条 note，其余给 []
    assert not ["夹具的 notes 应看 writeScenario() 是不是 'exit3'", '夹具在 exit3 时应给「执行端正在办…稍后再试）」那条 note，其余给 []']
    FAILED tests/test_gate_t088_baseline.py::test_s07_test_files - AssertionError: desktop/web/tests/hub-budget-api.test.ts 不存在（基线上还没有，T088 的新文件）
    assert False
     +  where False = is_file()
     +    where is_file = WindowsPath('C:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a002-verify-f55iaecz/desktop/web/tests/hub-budget-api.test.ts').is_file
    FAILED tests/test_gate_t088_baseline.py::test_s09_compatibility_and_t087_retirement - AssertionError: T087 过渡断言的退役（S09）：
      - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    3 failed, 6 passed in 0.39s

- R01：退出码 1 ≠ 期望 0

    ........................................................................ [ 29%]
    ........................................................................ [ 34%]
    ........................................................................ [ 38%]
    ........................................................................ [ 43%]
    ........................................................................ [ 48%]
    ........................................................................ [ 53%]
    ........................................................................ [ 58%]
    ........................................................................ [ 63%]
    ........................................................................ [ 68%]
    ........................................................................ [ 73%]
    ........................................................................ [ 77%]
    ........................................................................ [ 82%]
    ........................................................................ [ 87%]
    ........................................................................ [ 92%]
    ........................................................................ [ 97%]
    ......................................F                                  [100%]
    ================================== FAILURES ===================================
    _______________ test_transitional_row_has_only_the_stop_button ________________
    
        def test_transitional_row_has_only_the_stop_button():
            """T088（追加预算）会在 .hub-task-ops 里加第二枚 [追加预算…] 并推翻本条：T088 开工的合同落地之前退役本用例。
            本片（87a）只做「停止」：行内只有一枚 [停止…]——span.hub-task-ops 里恰一枚 Button，视图里没有「追加预算」。"""
            need_file(DIALOG_REL)
            text = read_rel(VIEW_REL)
            code = strip_ts_comments(text)
            span = _tag_block(code, OPS_SPAN_WANT, "</span>")
            assert span, '任务格应有 <span className="hub-task-ops">'
    >       assert span.count("<Button") == 1, "本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）"
    E       AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    E       assert 2 == 1
    E        +  where 2 = <built-in method count of str object at 0x00000000056E4170>('<Button')
    E        +    where <built-in method count of str object at 0x00000000056E4170> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    
    tests\test_gate_t087_baseline.py:992: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t087_baseline.py::test_transitional_row_has_only_the_stop_button - AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    assert 2 == 1
     +  where 2 = <built-in method count of str object at 0x00000000056E4170>('<Button')
     +    where <built-in method count of str object at 0x00000000056E4170> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    1 failed, 1478 passed in 1194.57s (0:19:54)

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    > themistally-desktop-web@0.0.0 test
    > vitest run --maxWorkers=4 --minWorkers=1 tests/hub-budget-dialog.test.tsx tests/hub-budget-api.test.ts tests/hub-budget-logic.test.ts
    
    
    [1m[7m[36m RUN [39m[27m[22m [36mv2.1.8 [39m[90mC:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a002-verify-f55iaecz/desktop/web[39m
    
    [2mfilter:  [22m[33mtests/hub-budget-dialog.test.tsx[2m, [22mtests/hub-budget-api.test.ts[2m, [22mtests/hub-budget-logic.test.ts[39m
    [2minclude: [22m[33msrc/**/*.test.{ts,tsx}[2m, [22mtests/**/*.test.{ts,tsx}[2m, [22mgate-probe/**/*.test.{ts,tsx}[39m
    [2mexclude:  [22m[33m**/node_modules/**[2m, [22m**/dist/**[2m, [22m**/cypress/**[2m, [22m**/.{idea,git,cache,output,temp}/**[2m, [22m**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*[39m
    [31m
    No test files found, exiting with code 1[39m

## Rework（返工第 3 轮，内核追加）

- 基线 `5babf36bd5ca3ce284cbc76b4f9738113fc6cf96` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            assert not missing, f"desktop/web/package.json 的既有依赖不该被删：{missing}"
            source = read_rel(GATE_T087_REL)
            problems = []
            if ("def " + T087_RETIRED_TEST + "(") in source:
                problems.append(f"{GATE_T087_REL} 的过渡断言 {T087_RETIRED_TEST} 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）")
            if T087_OLD_HEADER_LINE in source:
                problems.append(f"{GATE_T087_REL} 文件头那一行「{T087_OLD_HEADER_LINE}」应换成注明这条过渡断言已由 T088 的合同退役")
            doc = ast.get_docstring(ast.parse(source)) or ""
            if T087_RETIRED_TEST not in doc or "T088" not in doc or "退役" not in doc:
                problems.append(f"{GATE_T087_REL} 的文件头应注明：{T087_RETIRED_TEST} 已由 T088 的合同退役（写出用例名与理由）")
            for name in T087_GATE_KEEP:
                if ("def " + name + "(") not in source:
                    problems.append(f"{GATE_T087_REL} 的其余断言 {name} 一条不动（不该被删或改名）")
    >       fail_if(problems, "T087 过渡断言的退役（S09）")
    
    tests\test_gate_t088_baseline.py:1237: 
    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    problems = ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    title = 'T087 过渡断言的退役（S09）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: T087 过渡断言的退役（S09）：
    E         - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    E       assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    
    tests\test_gate_t088_baseline.py:326: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t088_baseline.py::test_s03_mock_fixture - AssertionError: 夹具（S03）：
      - 夹具的 notes 应看 writeScenario() 是不是 'exit3'
    assert not ["夹具的 notes 应看 writeScenario() 是不是 'exit3'"]
    FAILED tests/test_gate_t088_baseline.py::test_s07_test_files - AssertionError: desktop/web/tests/hub-budget-api.test.ts 不存在（基线上还没有，T088 的新文件）
    assert False
     +  where False = is_file()
     +    where is_file = WindowsPath('C:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a003-verify-6rkyxas4/desktop/web/tests/hub-budget-api.test.ts').is_file
    FAILED tests/test_gate_t088_baseline.py::test_s09_compatibility_and_t087_retirement - AssertionError: T087 过渡断言的退役（S09）：
      - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    3 failed, 6 passed in 0.38s

- R01：退出码 1 ≠ 期望 0

    ........................................................................ [ 29%]
    ........................................................................ [ 34%]
    ........................................................................ [ 38%]
    ........................................................................ [ 43%]
    ........................................................................ [ 48%]
    ........................................................................ [ 53%]
    ........................................................................ [ 58%]
    ........................................................................ [ 63%]
    ........................................................................ [ 68%]
    ........................................................................ [ 73%]
    ........................................................................ [ 77%]
    ........................................................................ [ 82%]
    ........................................................................ [ 87%]
    ........................................................................ [ 92%]
    ........................................................................ [ 97%]
    ......................................F                                  [100%]
    ================================== FAILURES ===================================
    _______________ test_transitional_row_has_only_the_stop_button ________________
    
        def test_transitional_row_has_only_the_stop_button():
            """T088（追加预算）会在 .hub-task-ops 里加第二枚 [追加预算…] 并推翻本条：T088 开工的合同落地之前退役本用例。
            本片（87a）只做「停止」：行内只有一枚 [停止…]——span.hub-task-ops 里恰一枚 Button，视图里没有「追加预算」。"""
            need_file(DIALOG_REL)
            text = read_rel(VIEW_REL)
            code = strip_ts_comments(text)
            span = _tag_block(code, OPS_SPAN_WANT, "</span>")
            assert span, '任务格应有 <span className="hub-task-ops">'
    >       assert span.count("<Button") == 1, "本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）"
    E       AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    E       assert 2 == 1
    E        +  where 2 = <built-in method count of str object at 0x000000000542D530>('<Button')
    E        +    where <built-in method count of str object at 0x000000000542D530> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    
    tests\test_gate_t087_baseline.py:992: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t087_baseline.py::test_transitional_row_has_only_the_stop_button - AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    assert 2 == 1
     +  where 2 = <built-in method count of str object at 0x000000000542D530>('<Button')
     +    where <built-in method count of str object at 0x000000000542D530> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    1 failed, 1478 passed in 1200.68s (0:20:00)

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    > themistally-desktop-web@0.0.0 test
    > vitest run --maxWorkers=4 --minWorkers=1 tests/hub-budget-dialog.test.tsx tests/hub-budget-api.test.ts tests/hub-budget-logic.test.ts
    
    
    [1m[7m[36m RUN [39m[27m[22m [36mv2.1.8 [39m[90mC:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a003-verify-6rkyxas4/desktop/web[39m
    
    [2mfilter:  [22m[33mtests/hub-budget-dialog.test.tsx[2m, [22mtests/hub-budget-api.test.ts[2m, [22mtests/hub-budget-logic.test.ts[39m
    [2minclude: [22m[33msrc/**/*.test.{ts,tsx}[2m, [22mtests/**/*.test.{ts,tsx}[2m, [22mgate-probe/**/*.test.{ts,tsx}[39m
    [2mexclude:  [22m[33m**/node_modules/**[2m, [22m**/dist/**[2m, [22m**/cypress/**[2m, [22m**/.{idea,git,cache,output,temp}/**[2m, [22m**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*[39m
    [31m
    No test files found, exiting with code 1[39m

## Rework（返工第 4 轮，内核追加）

- 基线 `3589ea42f4d070f10a9e842127f1d5e9f35b25f4` 是 attempt-004 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            assert not missing, f"desktop/web/package.json 的既有依赖不该被删：{missing}"
            source = read_rel(GATE_T087_REL)
            problems = []
            if ("def " + T087_RETIRED_TEST + "(") in source:
                problems.append(f"{GATE_T087_REL} 的过渡断言 {T087_RETIRED_TEST} 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）")
            if T087_OLD_HEADER_LINE in source:
                problems.append(f"{GATE_T087_REL} 文件头那一行「{T087_OLD_HEADER_LINE}」应换成注明这条过渡断言已由 T088 的合同退役")
            doc = ast.get_docstring(ast.parse(source)) or ""
            if T087_RETIRED_TEST not in doc or "T088" not in doc or "退役" not in doc:
                problems.append(f"{GATE_T087_REL} 的文件头应注明：{T087_RETIRED_TEST} 已由 T088 的合同退役（写出用例名与理由）")
            for name in T087_GATE_KEEP:
                if ("def " + name + "(") not in source:
                    problems.append(f"{GATE_T087_REL} 的其余断言 {name} 一条不动（不该被删或改名）")
    >       fail_if(problems, "T087 过渡断言的退役（S09）")
    
    tests\test_gate_t088_baseline.py:1237: 
    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    problems = ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    title = 'T087 过渡断言的退役（S09）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: T087 过渡断言的退役（S09）：
    E         - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    E       assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    
    tests\test_gate_t088_baseline.py:326: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t088_baseline.py::test_s03_mock_fixture - AssertionError: 夹具（S03）：
      - 夹具的 notes 应看 writeScenario() 是不是 'exit3'
    assert not ["夹具的 notes 应看 writeScenario() 是不是 'exit3'"]
    FAILED tests/test_gate_t088_baseline.py::test_s07_test_files - AssertionError: desktop/web/tests/hub-budget-api.test.ts 不存在（基线上还没有，T088 的新文件）
    assert False
     +  where False = is_file()
     +    where is_file = WindowsPath('C:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a004-verify-3_4twpbv/desktop/web/tests/hub-budget-api.test.ts').is_file
    FAILED tests/test_gate_t088_baseline.py::test_s09_compatibility_and_t087_retirement - AssertionError: T087 过渡断言的退役（S09）：
      - tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）
    assert not ['tests/test_gate_t087_baseline.py 的过渡断言 test_transitional_row_has_only_the_stop_button 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）']
    3 failed, 6 passed in 0.39s

- R01：退出码 1 ≠ 期望 0

    ........................................................................ [ 29%]
    ........................................................................ [ 34%]
    ........................................................................ [ 38%]
    ........................................................................ [ 43%]
    ........................................................................ [ 48%]
    ........................................................................ [ 53%]
    ........................................................................ [ 58%]
    ........................................................................ [ 63%]
    ........................................................................ [ 68%]
    ........................................................................ [ 73%]
    ........................................................................ [ 77%]
    ........................................................................ [ 82%]
    ........................................................................ [ 87%]
    ........................................................................ [ 92%]
    ........................................................................ [ 97%]
    ......................................F                                  [100%]
    ================================== FAILURES ===================================
    _______________ test_transitional_row_has_only_the_stop_button ________________
    
        def test_transitional_row_has_only_the_stop_button():
            """T088（追加预算）会在 .hub-task-ops 里加第二枚 [追加预算…] 并推翻本条：T088 开工的合同落地之前退役本用例。
            本片（87a）只做「停止」：行内只有一枚 [停止…]——span.hub-task-ops 里恰一枚 Button，视图里没有「追加预算」。"""
            need_file(DIALOG_REL)
            text = read_rel(VIEW_REL)
            code = strip_ts_comments(text)
            span = _tag_block(code, OPS_SPAN_WANT, "</span>")
            assert span, '任务格应有 <span className="hub-task-ops">'
    >       assert span.count("<Button") == 1, "本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）"
    E       AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    E       assert 2 == 1
    E        +  where 2 = <built-in method count of str object at 0x0000000005896670>('<Button')
    E        +    where <built-in method count of str object at 0x0000000005896670> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    
    tests\test_gate_t087_baseline.py:992: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t087_baseline.py::test_transitional_row_has_only_the_stop_button - AssertionError: 本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）
    assert 2 == 1
     +  where 2 = <built-in method count of str object at 0x0000000005896670>('<Button')
     +    where <built-in method count of str object at 0x0000000005896670> = '<span className="hub-task-ops">\n          <Button\n            variant="ghost"\n            size="sm"\n            a... \'Enter\') e.stopPropagation();\n            }}\n          >\n            追加预算…\n          </Button>\n        </span>'.count
    1 failed, 1478 passed in 1181.77s (0:19:41)

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    > themistally-desktop-web@0.0.0 test
    > vitest run --maxWorkers=4 --minWorkers=1 tests/hub-budget-dialog.test.tsx tests/hub-budget-api.test.ts tests/hub-budget-logic.test.ts
    
    
    [1m[7m[36m RUN [39m[27m[22m [36mv2.1.8 [39m[90mC:/Code/.tt-worktrees/ThemisTally-t088-desktop-hub-budget--a004-verify-3_4twpbv/desktop/web[39m
    
    [2mfilter:  [22m[33mtests/hub-budget-dialog.test.tsx[2m, [22mtests/hub-budget-api.test.ts[2m, [22mtests/hub-budget-logic.test.ts[39m
    [2minclude: [22m[33msrc/**/*.test.{ts,tsx}[2m, [22mtests/**/*.test.{ts,tsx}[2m, [22mgate-probe/**/*.test.{ts,tsx}[39m
    [2mexclude:  [22m[33m**/node_modules/**[2m, [22m**/dist/**[2m, [22m**/cypress/**[2m, [22m**/.{idea,git,cache,output,temp}/**[2m, [22m**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*[39m
    [31m
    No test files found, exiting with code 1[39m
