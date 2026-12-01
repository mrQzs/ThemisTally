# TASK: t087-desktop-hub-stop-budget-ui

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 2a37af97bbeea7d0cbfc9027d88b09185b85e94a
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
在 desktop/web 的七端与信箱页，没结项的主任务表里，status 是 active 或 blocked、任务号合 ^T[0-9]{3,6}$ 的行，在「任务」格的任务号按钮后面加一枚 [停止…] 按钮；点开是对话框（写正文、显示 N/2000 计数、先 [预览] 拿到内核预览与确认号、再 [确认停止] 带确认号提交）；成功关框、页面重读并在页首显示「已停止 T（信件 X，审计 Y）」；409 且 exit_code 4 时提示重新预览并保留已填内容，退出 3（正在办）照内核原文并加一句「稍后再试」，其余失败照原文，连接中断显示「结果未知，请重读七端与信箱核对」。

## Non-goals
- 「追加预算」的一切归 T088：不加 [追加预算…] 按钮、不加 HubBudgetDialog、不加 budget 的 api、夹具、纯函数与用例；本片行内只有一枚 [停止…]。
- 不改服务、内核、scripts/、ts/；不加依赖；不加 *Page.tsx（仍恰好 10 个）；不在 desktop/web/src/pages/tasks/ 下加文件。
- 不改 mock/writes.ts、mock/hub-reply.ts、既有夹具与既有前端用例（page-hub-status.test.tsx 只加用例；既有 render 调用只补 reload 替身，见第 9 条）。
- 不把 hub.stop 加进 WriteAction，不走 preview()/mappedPreview()。
- 不轮询操作表；不做站主真窗口冒烟（仓库外，克隆里做）。
- src/mock 的 JSON 仍恰好 14 份；desktop/web/tests/live-api.test.ts 一个字不改。

## Repository facts
（行号是基线 8c760c4574c148fc75a1158fd743c3c3144121d7 上读出来的；这与本版 Identity.base_sha 同源。合同端只读核实，没有跑任何检查。基线上的检查结果由内核在执行前跑过。）

一、服务侧（T086 已落地，本片只读）
- hub.stop 的参数登记：required 是 task 与 text，optional 没有（ts/packages/ui/src/writeroutes.ts:107）；hub.budget 是 task、attempts、reason（:108）。预览的 action 名是 hub.stop。
- 预览路由 POST /api/v1/preview：顶层只许 action 与 args，多一个键回 400「参数含有未知键」（writeroutes.ts:452-455 一带）。内核预览 JSON 是 {dry_run: true, action: hub.stop, preview: {from, to, task_id, type, chars, sha256_12}, needs_yes: false, notes: [], state: v1;task=…}（scripts/kit_roles.py:1943-1944）；服务去掉顶层 state、脱敏之后包成 data = {preview: 内核那一层, confirmation}（writeroutes.ts:476-481 一带）→ 六项内容在 data.preview.preview 里（两层），确认号在 data.confirmation。
- 内核那一层预览对象的键序是 from, to, task_id, type, chars, sha256_12（scripts/kit_roles.py:1960-1965 的 _hub_stop_preview）→ 前端接口的字段顺序照这个键序写；门禁若做整串逐字比对，期望串必须是这一串（from; to; task_id; type; chars; sha256_12），不能用把 type 排在 task_id 前面的另一种写法。
- 确认路由 POST /api/v1/hub/tasks/<task>/stop（writeroutes.ts:714-717，pattern 是 ^/api/v1/hub/tasks/([^/]+)/stop$）；路径参数 task 压进正文（mergeArgs，:432-443 一带），正文里的键是 text（服务自己转成 --body-b64，:395-402），另有 confirmation 键。
- 执行时服务端另加 --json（writeroutes.ts:596），内核交 {delivered: 落下的信编号, audit: 审计号, notes: []}（kit_roles.py:1945-1947），与回信同形 → 前端复用 parseHubReplyReceipt。
- 状态码（runWrite，writeroutes.ts:534-556）：退出 0 → 200；退出 4 → 409 且 exit_code 是 4（:541-543）；退出 3 且 action 是 hub.stop 或 hub.budget → 409 且 exit_code 是 3（:544-547）；其它非零（退出 2 等）→ 200、ok 为假、exit_code 原样（:548-550）；确认号无效、过期或用过 → 409、exit_code 是 null、原文「ERROR: 确认号无效、已过期或已用过：请重新预览」（:79、:586）；参数与确认号不配 → 409、exit_code 是 null、原文「ERROR: 确认号与这次请求的参数不符：请重新预览」（:80、:588）。
- 内核原文：没登记 → 「没有登记主任务 T」（退出 2）；已结项 → 「主任务 T 已结项」；已停止 → 「主任务 T 已停止」（kit_roles.py:1952-1957，退出 2）；预览之后状态变了 → 「主任务 T 的状态在预览之后变了：什么也没写，重新预览」（kit_roles.py:1862-1870，退出 4）。
- 「正在办」那两句原文都在 hub.budget 那一支：「T 的执行端正在办：等它交付再追加」（scripts/kit_hub.py:8241）与「T 的 runner 正在办手上这一步（不等它让出锁）：稍后再试」（scripts/kit_roles.py:1905）。hub.stop 的内核那一半（kit_roles.py 的 _hub_stop）没有忙检查，只做 owner_letter、owner_send 与 _hub_stop_target；服务仍把 hub.stop 的退出 3 转 409（writeroutes.ts:544-547）。所以界面按 messages 原文判「正在办」，不靠退出码的含义。
- 脱敏白名单（ts/packages/ui/src/redaction.ts:308-364）：preview.from 只放行「站主」、preview.to 只放行「womovie-c8」、preview.type 放行「回复」与「停止」（T086 加的取值）、preview.task_id 合 ^T[0-9]{3,6}(-阶段)?$、preview.sha256_12 是 12 位小写十六进制；preview.chars 没登记（整数原样）→ 一次正常停止的这六项都不会被遮成 <redacted>。
- 成功信封的 output 是内核 --json 的 stdout 非空行（indent=2 的多行 JSON），逐行过 redactSecrets（长十六进制要 40 位以上；审计号 aud- 加 32 位十六进制共 36 字 → 原样）。
- 时限：PREVIEW_TIMEOUT = 30、WRITE_TIMEOUT = 90（writeroutes.ts:40-42）；前端 api.ts 里同名常量 PREVIEW_TIMEOUT_SECONDS = 30、WRITE_TIMEOUT_SECONDS = 90（api.ts:443-445）。
- 正文上限 2000 码点是 owner_letter 那一份（scripts/kit_roles.py:1788-1791 一带，与 kit_hub.py 的 REPLY_MAX_CHARS 同源），停止信与回信同一份校验；另有正文最多 35 行的限制，前端不拦，由内核在预览时报错、原文照显示。

二、前端现状
- api.ts 的 hub.reply 一段在 :1271-1370：类型 HubReplyArgs、HubReplyPreview、HubReplyPreviewData、HubReplyReceipt，函数 previewHubReply、sendHubReply、parseHubReplyReceipt（:1362 起，把 output 用换行拼起来 JSON.parse，取 delivered 与 audit，解析不出给 null）。既有 14 个读函数、文件头「14 个读函数」（api.ts:1）、既有导出全是 export function 名字( 的写法。
- 组件库：Dialog 的 props 是 {open, onClose, title, children, footer, dismissible}（desktop/web/src/components/Dialog.tsx:18-25）；dismissible 为假时 Esc 不关、头部关闭钮禁用；打开时焦点进框内第一个不是页头关闭钮的可聚焦元素，关闭后焦点还给打开前的元素。组件库没有多行文本框组件 → 正文用原生 textarea。Button 的 props 含 variant、size、disabled、aria-label、onKeyDown（desktop/web/src/components/Button.tsx:8-34）。
- 浮层焦点归还（desktop/web/src/components/overlay/useOverlayFocus.ts:9-30）：打开时用 document.activeElement 记下 opener 并同步聚焦到框内第一个不是页头关闭钮的可聚焦元素；关闭或卸载时的 cleanup 里，若 opener 还在文档里就 opener.focus()。→ 打开对话框的那枚按钮会在对话框卸载时把焦点抢回去；真实模式重读后那枚按钮消失，焦点就落到 body。
- 表格的 roving tabindex（desktop/web/src/components/Table.tsx:54-64）：rows 换新数组、且当前焦点还在表里时，它把焦点挪到当前行上；焦点不在表里时不抢。→ 想让焦点停在某一行的按钮上，焦点动作要放在新 rows/data 到位之后。
- PageFrame 的 reload（desktop/web/src/shell/PageFrame.tsx 的 reload 一段）：调 request(true) 之后立刻兑现一个 Promise，不等新数据到；重读是否落地只能靠 data 换新对象来观察，不能靠 await reload()。
- 视图 hub-StatusView.tsx：taskCell 只按任务号形状（合 ^T[0-9]{3,6}$）渲染任务号按钮，不看 status（:61-79）；toRows（:81-97）与 HubTaskTable 的 useMemo（:99-122）；HubStatusView 的声明是 export function HubStatusView({ data, getLetters, getInbox }: { data: HubStatusData; getLetters: HubLettersReader; getInbox: HubInboxReader })（:121）；closeLetters 的焦点找回写法（:138-148，找法是 rootRef.current?.querySelector<HTMLButtonElement>('tbody tr[data-task="<任务号>"] button')?.focus()）；页首未读段与「站主收件箱」按钮（:171-180，两者相邻）。
- 页面 HubStatusPage.tsx：children 写的是 (data) => <HubStatusView … />（:19）；PageFrame 的 children 签名是 (data: T, reload: () => Promise<void>) => ReactNode（desktop/web/src/shell/PageFrame.tsx:31）。
- 夹具样例 desktop/web/src/mock/hub-status.ts：T072 是 active、T071 是 blocked、T068 是 stopped、T069 是 done（stopped 的行也在没结项那张表里；taskCell 不看 status，所以那一行的任务号按钮一直在）。情景 writeScenario() 有 stale 与 exit3（desktop/web/src/mock/writes.ts:39-45）。
- 纯函数 hub-logic.ts：既有 hubReplyChars（去首尾空白后的码点数）与 t085 的六个回信函数、两个常量（:263-326）；既有 hubTaskStatusText 认 active、blocked、done、stopped；hubOpenTasks 只把 status==='done' 的分到已结项那张表（stopped 仍在没结项那张表）。

三、门禁钉住面（逐条在本基线上核过；行号是本基线的）
- t072 S07（tests/test_gate_t072_baseline.py:461-489）：表头前四个依次是 任务、标题、状态、阶段；不许 style={{、role=status、dangerouslySetInnerHTML；视图要从 ./hub-logic 引纯函数；NEW_SOURCES 按子串扫禁用词（BANNED_WORDS，含 refetch 那一类）。
- t072 S08（:492-529）：页面只查子串；hub-styles.css 只用令牌，除 0 与 1px 外的 px 所在行带出处注释。
- t073 S07（tests/test_gate_t073_baseline.py:491-524）：视图对 ../../api 只能 import type；要含 getLetters:HubLettersReader、<Drawer、<HubLettersDrawer key=、variant=ghost、size=sm、onKeyDown、stopPropagation、Enter、「查看 … 的信件」、useMemo 包住 rows、data-task。
- t073 S08（:527-543）：页面只查子串。
- t079 S08（tests/test_gate_t079_baseline.py:670-700）：视图要含 getInbox:HubInboxReader；「站主收件箱」按钮必须紧跟在 <p data-hub-unread> 之后（两者之间不许夹别的元素）→ 成功那一行只能放在按钮之后。
- t079 S09（:703-720）与 t085 S06（tests/test_gate_t085_baseline.py:699-702）：页面只查子串；视图仍要引 ./hub-InboxDrawer。
- t079 S10（:723-752）：hub-styles.css 只用令牌与 px 注释。
- t085 S01（:362-408）：hub-logic 只加不改；t085 的六个回信函数与两个常量逐字；对 ../../api 只 import type；不碰 document.、window.、setTimeout、setInterval；按子串扫禁用词。
- t085 S02（:411-483）：api.ts 的类型与函数声明逐字、不写 async、WriteAction 不加 hub.reply、文件头「14 个读函数」、既有导出仍是 export function 名字( 的写法。
- t085 S08（:730-751）：desktop/web/src 下（src/live 除外）不许出现整词 fetch、XMLHttpRequest、EventSource、WebSocket；hub-logic、两个抽屉、T085 那三份新文件按子串扫（连 refetch、fetchX、innerHTML、eval( 都不行）。
- t022 S02/S04、t006 D08/D14、t010/t011 的份数与禁用词、t041、t047/t048/t071/t043 的冻结名单：本片要新增的文件都不在冻结名单里；live-api.test.ts 一个字不改。
- 前端用例 desktop/web/tests/page-hub-status.test.tsx:66 表头恰好四列；:143 取行内第一枚 button 当任务号按钮；:167 数 aria-label 以「查看 」开头的按钮个数；:150-158 rows 换新数组不抢焦点。既有 18 条用例的标题一个字不许改。
- Table 的行 keydown 把 Enter preventDefault 掉（desktop/web/src/components/Table.tsx:84-86），所以新按钮要像任务号按钮那样对 Enter 停止冒泡。

四、基线检查
内核在基线上跑过门禁与前端全量；本片新增的门禁 tests/test_gate_t087_baseline.py 由门禁端写、在基线上应当失败（它断言的是本片新增的行为）。执行端不必在动手前再跑一遍整套测试。

## Scope
- allowed_modified_files:
  - desktop/web/src/api.ts
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/tests/page-hub-status.test.tsx
- allowed_new_files:
  - desktop/web/src/writes/HubStopDialog.tsx
  - desktop/web/src/writes/hub-stop-dialog.css
  - desktop/web/src/mock/hub-task-ops.ts
  - desktop/web/tests/hub-stop-dialog.test.tsx
  - desktop/web/tests/hub-task-ops-api.test.ts
  - desktop/web/tests/hub-task-ops-logic.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t087_*.py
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
  - desktop/web/src/mock/writes.ts
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx
  - desktop/web/src/pages/readonly1/roles-logic.ts
  - desktop/web/src/pages/readonly1/roles-styles.css
  - desktop/web/src/writes/HubReplyDialog.tsx
  - desktop/web/src/writes/hub-reply-dialog.css
  - desktop/web/package.json
  - desktop/web/package-lock.json
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的字符串逐字写死，实现时照抄。方括号 [预览]、[确认停止] 只是标记，按钮文案不带方括号。）

### 1. 能不能停
- hubTaskActionsAllowed(task: HubStatusTask): boolean：status 是 active 或 blocked，并且 task.task 合 ^T[0-9]{3,6}$；done、stopped、null 与未知取值都不行。
- 界面：hubTaskActionsAllowed 为真的行才有 [停止…] 按钮；已停止的行（stopped 也在没结项那张表里）与已结项折叠里的行都没有。

### 2. 字数
- HUB_STOP_MAX_CHARS = 2000。
- 计数复用 hubReplyChars（去首尾空白后的码点数，代理对算一个）。
- 界面计数逐字 N/2000（N 是 hubReplyChars(text)）。正文为空（N 是 0）或超过 2000 时 [预览] 禁用。

### 3. 数据层（api.ts 另起一段注释块，文件头与既有读函数一个不改）
- 新增类型（名字与字段逐字；字段顺序照内核 _hub_stop_preview 的键序 from, to, task_id, type, chars, sha256_12）：
  - export interface HubStopArgs { task: string; text: string }
  - export interface HubStopPreview { from: string; to: string; task_id: string; type: string; chars: number; sha256_12: string }
  - export interface HubStopPreviewData { preview: HubStopPreview; confirmation: string }
- 新增函数（都写成 export function 名字( 的写法，不写 async）：
  - export function previewHubStop(args: HubStopArgs): Promise<HttpReply<HubStopPreviewData>>
    - live 分支：client.post<unknown>('/api/v1/preview', { action: 'hub.stop', args: { task: args.task, text: args.text } }, PREVIEW_TIMEOUT_SECONDS)；正文逐字是 {action: 'hub.stop', args: {task, text}}（args 里只有这两个键；顶层只有 action 与 args 两个键；时限 30 秒）。
    - 映射：status 是 200 且 body.ok 且 body.data 能映射时，data 给 {preview: body.data.preview.preview, confirmation: body.data.confirmation}；映射不出（data 缺 preview 或 confirmation）时 data 给 null，界面按失败处理并显示 body.messages 原文。
    - 夹具分支（liveClient() 为 null）走 mock/hub-task-ops.ts 的 mockHubStopPreview。
  - export function sendHubStop(args: HubStopArgs, confirmation: string): Promise<HttpReply<null>>
    - live 分支：client.post<null>('/api/v1/hub/tasks/' + encodeURIComponent(args.task) + '/stop', { task: args.task, text: args.text, confirmation }, WRITE_TIMEOUT_SECONDS)；路径里的任务号经过 encodeURIComponent；正文逐字是 {task, text, confirmation}（服务以路径参数里的 task 为准）；时限 90 秒。
    - 夹具分支走 mockHubStopSend(args, confirmation)。
- 回执解析复用既有的 parseHubReplyReceipt(output)（形状与回信同形，不另抄一份）：拿到 {delivered, audit}，解析不出时两项都是 null。
- 不改 WriteAction、preview()、mappedPreview()；既有导出与既有读函数一个不改；文件里不出现 export async function。

### 4. 夹具（desktop/web/src/mock/hub-task-ops.ts，新文件；只放停止这一份）
- 导出 export function mockHubStopPreview(args: HubStopArgs): Promise<HttpReply<HubStopPreviewData>> 与 export function mockHubStopSend(args: HubStopArgs, confirmation: string): Promise<HttpReply<null>>。
- 预览给一份固定的数据：from 是「站主」、to 是「womovie-c8」、type 是「停止」、task_id 取 args.task、chars 用去首尾空白后的码点数、sha256_12 给 12 位小写十六进制的固定串、确认号给一个 43 位 base64url 的固定串（照 desktop/web/src/mock/hub-reply.ts 里那个确认号的形状与长度照抄）。
- 确认时（情景取 writeScenario()，从 ./writes 引）：
  - stale → status 409，body 是 {ok: false, exit_code: 4, data: null, output: [], messages: ['ERROR: 主任务 ' + args.task + ' 的状态在预览之后变了：什么也没写，重新预览'], command: [], elapsed_ms: 12}。
  - exit3 → status 409，body 是 {ok: false, exit_code: 3, data: null, output: [], messages: ['ERROR: ' + args.task + ' 的执行端正在办：等它交付再追加'], command: [], elapsed_ms: 12}（这句是内核 hub.budget 那一支的原文，hub.stop 的内核没有忙检查；用它演示界面「正在办 + 稍后再试」那一支）。
  - 其余 → status 200，body 是 {ok: true, exit_code: 0, data: null, output: JSON.stringify({delivered: '20261128T120000000000Z-owner-a1b2c3', audit: 'aud-0123456789abcdef0123456789abcdef', notes: []}, null, 2).split('\n'), messages: [], command: [], elapsed_ms: 20}。
- 不用计时器；对 ../api 只 import type；文件里不写 JSON 字面量（output 用 JSON.stringify 生成）。

### 5. 对话框（desktop/web/src/writes/HubStopDialog.tsx 与 hub-stop-dialog.css）
- 导出 export function HubStopDialog({ task, onClose, onSent }: { task: string; onClose: () => void; onSent: (receipt: HubReplyReceipt) => void })。
- 用组件库的 Dialog：open 恒为 true（父组件控制挂载）、title 逐字「停止：<task>」、dismissible 见「发送中」。
- 正文：原生 textarea，aria-label 逐字「停止信正文」，是正文区里第一个可聚焦元素（Dialog 打开时焦点落在它上面）。
- 计数：textarea 下面一行逐字 N/2000。
- 按钮（放在 Dialog 的 footer 里，都用组件库的 Button）：[预览] 文案逐字「预览」；[确认停止] 文案逐字「确认停止」，只在预览成功之后出现。[预览] 在 N 是 0 或超过 2000、或正在预览与发送时 disabled；[确认停止] 在没有预览或正在发送时 disabled。
- 预览区（只在预览成功后出现）：四行，标签逐字「收信人」「任务」「类型」「字数」，值分别是：
  - 收信人：hubLetterName(preview.to)，即「协调人」；
  - 任务：preview.task_id；
  - 类型：preview.type，内核给「停止」；
  - 字数：preview.chars 加上「 字」。
- 预览之后改正文 → 预览清空（[确认停止] 消失，要重新点 [预览]）。
- 发送中：Dialog 的 dismissible 为假，两枚按钮 disabled，焦点与内容不动。
- 不写 role=status，不用 matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver；文件里不出现整词 fetch、XMLHttpRequest、EventSource、WebSocket（注释与字符串也算），也不出现 style={{、dangerouslySetInnerHTML。
- 样式：desktop/web/src/writes/hub-stop-dialog.css，类名前缀用 hs-（与 hr-dialog 区分开），颜色一律取 --tt-* 令牌、尺寸取 --tt-space-*，不写十六进制颜色与颜色函数；除 0 与 1px 外的 px 字面量所在行要带 /* 出处注释 */。这份 css 由 HubStopDialog.tsx 自己 import。

### 6. 纯函数（desktop/web/src/pages/readonly1/hub-logic.ts，只加不改）
- export const HUB_STOP_MAX_CHARS = 2000;
- export function hubTaskActionsAllowed(task: HubStatusTask): boolean（见第 1 条）
- export function hubStopDoneLine(task: string, delivered: string | null, audit: string | null): string：两项都有时写「已停止 <task>（信件 <X>，审计 <Y>）」；只有送达号时写「已停止 <task>（信件 <X>）」；只有审计号时写「已停止 <task>（审计 <Y>）」；都没有时写「已停止 <task>」。
- export function hubTaskBusy(messages: readonly string[]): string[]：原文里有「执行端正在办」或「runner 正在办」时，在末尾加一条逐字「稍后再试」；否则原样返回那几条。
- t085 的六个回信函数与两个常量逐字不动；既有导出一个不少；对 ../../api 仍然只 import type。

### 7. 接线（hub-StatusView.tsx、HubStatusPage.tsx、hub-styles.css）
- 视图声明改成逐字：export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> })
- 任务格（taskCell）：任务号按钮之后紧跟一个 <span className="hub-task-ops">，两者写在同一个 taskCell 里、任务号按钮在前、span 在后（源码先后与渲染先后一致）。span 里一枚 Button：variant 是 ghost、size 是 sm、可见文字逐字「停止…」、aria-label 逐字「停止 <任务号>」（例如「停止 T072」）、onKeyDown 对 Enter 停止冒泡（照任务号按钮的写法）。这个 span 只在 hubTaskActionsAllowed(task) 为真时渲染（taskCell 要拿到整个 task 与一个打开对话框的回调）。
- 行内第一枚 button 仍然是任务号按钮（它在 span 之前）；这枚按钮的 aria-label 不以「查看 」开头。
- 视图状态：stopTask 用 useState<string | null>（打开对话框的主任务号）；成功那一行用 useState<string | null>（存 hubStopDoneLine 的结果或 null）；待聚焦的任务号用 useState<string | null>。
- 打开与关掉对话框的回调用 useCallback 稳住（toRows 的 useMemo 依赖里要加上它们，否则 rows 每次渲染换新数组、Table 会把表内焦点挪到行）。
- 对话框挂在视图里：stopTask 不为 null 时渲染 <HubStopDialog task={stopTask} onClose={…} onSent={…} />（从 ../../writes/HubStopDialog 引入；视图对 ../../api 仍然只 import type，运行时引 api 的是对话框文件）。
- 成功之后（onSent 收到回执）按这个顺序做：关掉对话框（setStopTask(null)）→ 记住成功那一行 → 记下待聚焦的任务号 → 调 reload()。
  - reload() 只是触发重读：PageFrame 的 reload 立刻兑现一个 Promise、不等新数据到，所以「重读落地」只能靠 data 换新对象来观察，不能写成「await reload() 之后焦点就稳了」。
- 焦点（顺序固定，三条都要做到）：
  1. 不能在 onSent 的回调体里直接 focus()：Dialog 卸载时 useOverlayFocus 会把焦点还给打开前的那枚 [停止…] 按钮（真实模式重读后那枚按钮消失，焦点就落到 body），同步 focus 会被抢回去。
  2. 焦点放在对话框卸载之后：用一个 useEffect 做，依赖是 [data, 待聚焦的任务号]；effect 里在 rootRef.current 里找那一行的任务号按钮并聚焦：rootRef.current?.querySelector<HTMLButtonElement>('tbody tr[data-task="<任务号>"] button.hub-task-button')?.focus()（hub-task-button 是任务号按钮既有的 class 名，不许改；用这个 class 而不是「行内第一枚 button」是为了不误取到 span 里那枚 [停止…] 按钮）。
  3. 焦点放在重读落地之后：重读会让 data 换新对象、rows 换新数组，Table 的 roving tabindex 会在焦点还在表里时把焦点挪到行上，所以 effect 必须依赖 data、在新 data 到位后再把焦点给任务号按钮；待聚焦的任务号在重读落地（data 与停止那一刻的 data 不是同一个对象）之后才清掉。用例断言的是最终状态：成功后 document.activeElement 是那一行的任务号按钮。
  - 找不到那一行的任务号按钮（那一行已经不在没结项那张表里、或已经收起）就不移动焦点、不报错，并在执行报告里写一句。
- 成功那一行：<p className="hub-task-done">{…}</p>，放在页首「站主收件箱」按钮之后（t079 要求那枚按钮紧跟在未读段之后，所以成功那一行只能放它后面）。
- 页面：children 改成逐字 {(data, reload) => <HubStatusView data={data} getLetters={getHubLetters} getInbox={getHubInbox} reload={reload} />}；既有写法（PageFrame、title 逐字、load={getHubStatus}、isEmpty 是模块级标识符、empty 的 title 逐字）一个不改。
- hub-styles.css 加 .hub-task-ops 与 .hub-task-done 的规则（只用 --tt-* 令牌；除 0 与 1px 外的 px 所在行带出处注释）。

### 8. 错误与重试（对话框里的分支）
- 预览失败（status 不是 200、或 ok 为假、或 data 映射不出）：显示 reply.body.messages 的原文（逐行照原样，不加前缀）；预览区不出现；正文保留；可以再点 [预览]。
- 确认失败：
  - status 409 且 body.exit_code 是 4 → 显示逐字「预览之后这封信或任务的状态变了，请重新预览」；正文保留；预览清空（[确认停止] 消失）。
  - status 409 且 body.exit_code 是 3 → 显示 reply.body.messages 的原文，若原文里有「执行端正在办」或「runner 正在办」就另加一句逐字「稍后再试」（用 hubTaskBusy 判）；正文保留；预览清空。
  - 其它失败（status 409 且 exit_code 是 null 的确认号过期、已用过、参数不符；status 200 但 ok 为假（退出 2：没登记、已结项、已停止）；其它状态码）→ 显示 reply.body.messages 的原文；正文保留；预览清空。
  - 连接中断（请求的 Promise reject）→ 显示逐字「结果未知，请重读七端与信箱核对」；正文保留；预览清空；不轮询操作表。
- 发送中不显示任何一条错误。

### 9. 用例
- desktop/web/tests/hub-task-ops-logic.test.ts（新）：第 6 条的纯函数逐值钉住（active、blocked、done、stopped、null 与未知 status；任务号 null 与不合形状；HUB_STOP_MAX_CHARS 是 2000；hubStopDoneLine 的四种组合；hubTaskBusy 的三种输入）。
- desktop/web/tests/hub-task-ops-api.test.ts（新）：照 desktop/web/tests/hub-reply-api.test.ts 的写法，用 setLiveClientForTests（从 ../src/live/mode 引入）注入假客户端、用完传 undefined 复原；断言预览请求的路径逐字是 /api/v1/preview、正文逐字是 {action: 'hub.stop', args: {task, text}}、时限 30 秒；断言确认请求的路径逐字是 /api/v1/hub/tasks/T072/stop（任务号经 encodeURIComponent）、正文逐字是 {task, text, confirmation}、时限 90 秒。
- desktop/web/tests/hub-stop-dialog.test.tsx（新）：①打开后标题逐字「停止：T072」、焦点在 textarea、计数 0/2000、[预览] 禁用；②写一个字后计数 1/2000、[预览] 可用；③写 2001 个字后 [预览] 禁用、计数 2001/2000；④预览成功后四行逐字出现（收信人 协调人、任务 T072、类型 停止、字数 N 字）且 [确认停止] 出现；⑤改正文后 [确认停止] 消失；⑥确认成功回调 onSent 带 delivered 与 audit、对话框关闭；⑦409 且 exit_code 是 4 时显示逐字「预览之后这封信或任务的状态变了，请重新预览」、正文保留、[确认停止] 消失；⑧409 且 exit_code 是 3 且原文含「执行端正在办」时显示原文加逐字「稍后再试」；⑨其它失败显示内核 messages 原文；⑩连接中断显示逐字「结果未知，请重读七端与信箱核对」。
- desktop/web/tests/page-hub-status.test.tsx（改，只加「停止」用例）：
  ①T072（active）与 T071（blocked）的行有 [停止…]（可见文字逐字「停止…」、aria-label 逐字「停止 T072」），T068（stopped）没有，展开已结项后的 T069 也没有；
  ②点 [停止…] 打开对话框，标题逐字「停止：T072」；
  ③走完整链路（点 [停止…] → 写正文 → [预览] → [确认停止]）确认成功后：reload 被调用一次、页首出现逐字「已停止 T072（信件 …，审计 …）」、并且 document.activeElement 是那一行的任务号按钮（tbody tr[data-task="T072"] button.hub-task-button）；
  ④行内第一枚 button 仍是任务号按钮，aria-label 以「查看 」开头的按钮个数不变；
  ⑤新按钮的 Enter 不被行吃掉。
  既有用例一条不删、不弱化：视图的 props 多了 reload，既有那些 render(<HubStatusView …>) 调用要补一个 reload 替身（例如 async () => {} 或 vi.fn()），断言与标题一个字不改——这是类型适配，不是弱化。
- 新用例不用 skip、only、todo。

### 10. 兼容性
- 门禁里列出的逐字片段一条都不推翻：t072 S07/S08、t073 S07/S08、t076、t079 S08/S09/S10、t084、t085 S01/S02/S06/S08、t022 S02/S04、t006 D08/D14、t010/t011、t041、t047/t048/t071/t043。
- 本片新增的文件都不在按字节冻结的名单里（desktop/web/tests/live-api.test.ts、roles-hub-logic.test.ts、roles-hub-turns.test.ts、src/mock 的 quizs 与 hub-roles 两份桩、roles-styles.css、desktop/web 的 package.json 与锁文件）；live-api.test.ts 一个字不改。
- api.ts：文件头「14 个读函数」与既有读函数、既有导出、WriteAction 一个不改；既有导出仍是 export function 名字( 的写法；新加的两个函数也不写 async。
- src/mock 的 JSON 仍恰好 14 份；*Page.tsx 仍恰好 10 个；本片不加页面文件、不加 JSON 夹具、不加依赖。
- 联网词：desktop/web/src 下（src/live 除外）任何文件都不许出现整词 fetch、XMLHttpRequest、EventSource、WebSocket，注释与字符串也算；hub-logic.ts 与本片三份新文件连子串（refetch、fetchX、innerHTML、eval( 那一类）都不行。「重新读取」一律写「重读」。
- 视图与页面的既有逐字片段（t073、t079、t085 列的那些）与四列表头全部保留；本片只加，不移除、不改写。

### 11. 待站主裁定
无。本片没有两条要求互相排斥的地方；B1–B14 在新基线 8c760c4574 上逐条核实过（见 Repository facts）：路由与入参键以 T086 落地的代码为准，预览与成功的形状已核，四类失败的状态码与原文已核，钉住面与冻结名单已核。「正在办」那两句原文只属 hub.budget 那一支（事实第一条最后一段），本片按任务书用那一支的原文在夹具里演示界面那一支，不另造说法。

## Steps
1. 读 Repository facts 里点名的文件（desktop/web/src/api.ts、pages/readonly1/hub-logic.ts、hub-StatusView.tsx、hub-styles.css、pages/HubStatusPage.tsx、components/Dialog.tsx、components/Button.tsx、components/Table.tsx、components/overlay/useOverlayFocus.ts、mock/hub-reply.ts、mock/writes.ts、mock/hub-status.ts、shell/PageFrame.tsx、ts/packages/ui/src/writeroutes.ts 与 redaction.ts、scripts/kit_roles.py 的 hub stop 几段、tests/test_gate_t072_baseline.py、test_gate_t073_baseline.py、test_gate_t076_baseline.py、test_gate_t079_baseline.py、test_gate_t084_baseline.py、test_gate_t085_baseline.py 的相关小节），确认符号与本合同时一致；不一致就停下并报告，不要照抄本文的行号。
2. api.ts：按第 3 条加类型、previewHubStop、sendHubStop（文件头与既有读函数一个不改）。
3. desktop/web/src/mock/hub-task-ops.ts：按第 4 条写夹具。
4. desktop/web/src/pages/readonly1/hub-logic.ts：按第 6 条加纯函数（只加不改）。
5. desktop/web/src/writes/HubStopDialog.tsx 与 hub-stop-dialog.css：按第 5、8 条写对话框。
6. desktop/web/src/pages/readonly1/hub-StatusView.tsx、desktop/web/src/pages/HubStatusPage.tsx、desktop/web/src/pages/readonly1/hub-styles.css：按第 7 条接线（焦点那三条顺序一起做到）。
7. 按第 9 条写四份用例（新的三份 + page-hub-status.test.tsx 加用例；既有 render 调用补 reload 替身）。
8. 运行 Validation commands 中与改动相关的检查，记录命令与结果。
9. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t087_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py -q` · cwd：仓库根 · 超时：5100s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`tsc --noEmit`
- V03（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/hub-stop-dialog.test.tsx tests/hub-task-ops-api.test.ts tests/hub-task-ops-logic.test.ts` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`

## Definition of done
- D01：active 与 blocked 的行有且只有一枚 [停止…]（可见文字逐字「停止…」、aria-label 逐字「停止 <任务号>」），stopped、done 与不合形状的任务号没有；行内第一枚 button 仍是任务号按钮；证据：V03、V01；目的：不给不能停的任务开入口，也不挤掉既有的任务号按钮。
- D02：对话框能写正文、显示 N/2000 计数，空正文与超限时 [预览] 禁用；证据：V03；目的：不让超长的停止信进内核。
- D03：先 [预览] 拿到内核预览与确认号，预览列出四行（收信人、任务、类型、字数），之后才出现 [确认停止]；预览之后改正文就清掉预览；证据：V03；目的：确认之前看得到将要发生什么。
- D04：409 且 exit_code 是 4 时提示逐字「预览之后这封信或任务的状态变了，请重新预览」并保留已填内容；证据：V03；目的：并发变化时不丢站主写的内容。
- D05：409 且 exit_code 是 3 且原文含「执行端正在办」或「runner 正在办」时显示原文并加逐字「稍后再试」；其它失败照内核原文；连接中断显示逐字「结果未知，请重读七端与信箱核对」且不轮询；证据：V03；目的：忙的时候说得清为什么没成，也不把结果说成确定。
- D06：确认成功后关框、页面重读（reload 被调用）、页首显示逐字「已停止 <任务号>（信件 X，审计 Y）」、焦点最终落在那一行的任务号按钮上（顺序：对话框卸载之后、重读落地之后；V01 的 page 用例③断言 document.activeElement 是那一行的任务号按钮）；证据：V03、V01；目的：站主知道停止已经生效，键盘也还停在那条主任务上。
- D07：请求逐字正确——预览 POST /api/v1/preview、正文 {action: 'hub.stop', args: {task, text}}、时限 30 秒；确认 POST /api/v1/hub/tasks/<任务号>/stop、正文 {task, text, confirmation}、时限 90 秒；live-api.test.ts 一个字没改；证据：V03、scope；目的：路由与入参名错了，服务会 400。
- D08：夹具三种情景（stale 回 409 与 exit_code 4、exit3 回 409 与 exit_code 3、其余成功）与成功 output 可解析出 delivered 与 audit；证据：V03；目的：界面那几条分支在夹具模式下也能演示。
- D09：纯函数逐值正确（hubTaskActionsAllowed、HUB_STOP_MAX_CHARS、hubStopDoneLine、hubTaskBusy）；证据：V03；目的：能不能停与成功文案不靠界面里现写的判断。
- D10：t072、t073、t076、t079、t080、t084、t085、t022、t006、t010、t011、t047、t048、t071、t043 的门禁与 t087 的新门禁照过；api.ts 的既有读函数、文件头与既有导出一个没改；src/mock 的 JSON 仍恰好 14 份；*Page.tsx 仍恰好 10 个；没有新依赖；证据：R01、G01；目的：不推翻旧门禁钉住的东西。
- D11：desktop/web/src 下（src/live 除外）没有整词 fetch、XMLHttpRequest、EventSource、WebSocket，本片三份新文件连子串都没有；新样式只用设计令牌、除 0 与 1px 外的 px 所在行带出处注释；视图仍只 import ./hub-styles.css，对话框只 import 自己那份 css；证据：R01；目的：界面上不出现网络接口名，样式与既有页面同一套。
- D12：前端全量用例与 tsc 过；新用例没有 skip/only/todo；既有用例一条不删不弱化；证据：V01、V02；目的：这一片自己站得住。
- D13：所有修改都在允许集合内；证据：scope。
- D14：没有删除、跳过或弱化既有测试；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 T086 的路由路径、入参键、预览形状或状态码与本文不一致）。
- 必须修改允许范围之外的文件才能继续（例如要改 desktop/web/tests/live-api.test.ts、src/mock 的既有夹具、package.json 或锁文件、tests/test_gate_t087_*.py）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（5400 秒）：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与事实核对 8 分钟；数据层与夹具 15 分钟；纯函数 8 分钟；对话框 22 分钟；视图与页面接线 15 分钟；用例 22 分钟；跑检查 12 分钟；最终报告 5 分钟；合计约 107 分钟（单次 attempt 上限 5400 秒；超出的部分留给返工 attempt）
- 说明：这两个上限是 t087-desktop-hub-stop-budget-ui 各版本的累计上限（调度器跨版本累计）；本任务已用掉 0 次 attempt、0 秒；R01 那条回归门禁检查自身的超时上限是 5100 秒，不是 attempt 时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D14，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261128T131353875250Z-owner-5444f3：

> 站主：选 A，拆两片。
>
> 1. T087 就是 87a，只做“停止”：数据层与夹具、纯函数、[停止…] 对话框、主任务行上的 [停止…]、页面传 reload、成功那一行。任务书里“追加预算”的部分都不做，合同照这一半写，题目里的「[追加预算…]」当作 T088 的事。
> 2. “追加预算”那一半由站主另登记为 T088（--after T087），任务书引用你们这份规划报告的 87b 一节。T087 结项后照常收尾，不用另关。
> 3. 合同端照旧等 T086 结项、内核挪完基线再开工。B1–B14 照你们说的，在新基线上核对，真冲突写“待站主裁定”。
