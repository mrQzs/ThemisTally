# TASK: t085-desktop-hub-reply-ui

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 6de2ee02b2494f6991ce94de74fa29c80cddf62a
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
在 desktop/web 的站主收件箱抽屉里，给类型是「提问」或「阻塞」的信加一枚 [回信…] 按钮；点开是对话框（写正文、显示 N/2000 计数、三档决定、要某阶段返工的下拉），先 [预览] 拿到内核预览与确认号，再 [确认回信] 带确认号提交；成功关框、抽屉重读并在顶部显示「已回信（信件 X，审计 Y）」；409 且 exit_code 为 4 时提示重新预览并保留已填内容，其余失败照内核原文显示，连接中断显示「结果未知，请重读收件箱核对」。

## Non-goals
- 不改服务、内核、scripts/、ts/；不加依赖（desktop/web 的 package.json 与锁文件冻结）。
- 不加 *Page.tsx（仍恰好 10 个），不在 desktop/web/src/pages/tasks/ 下加文件。
- 不做「停止」信、--carry、--facts-checked 的界面；不批量回信；不回别人的信；不撤回已发的信。
- 不把 hub.reply 加进 api.ts 的 WriteAction 联合类型，不走既有的 preview()/mappedPreview（它只认字符串参数，且会把 preview 子对象映射丢）。
- 不轮询操作表（连接中断只提示去重读收件箱）。
- 不做站主真窗口冒烟（仓库外，克隆里做；任务书已写）。
- src/mock 的 JSON 仍恰好 14 份；既有夹具 hub-inbox.ts、hub-roles.ts、quizs.ts 一个字不改。

## Repository facts
（行号是基线 9b05c07d1611b5a55c2f34e966e2d14a0d3cad0f 上读出来的；合同端只读核实，没有跑任何检查。基线上的检查结果由内核在执行前跑过。）

- 服务（只读，本片不改）：写路由 POST `/api/v1/hub/inbox/<msg_id>/reply`（ts/packages/ui/src/writeroutes.ts:672-676，pattern `^/api/v1/hub/inbox/([^/]+)/reply$`），路径参数是 reply_to、经 mergeArgs 压过正文（:432-443）；预览 POST `/api/v1/preview` 的顶层只许 action 与 args，多一个键回 400「参数含有未知键」（:452-455）。
- hub.reply 的登记与校验（ts/packages/ui/src/writeroutes.ts:101、:268-276）：required 是 task、reply_to、text，optional 是 decision、rework；task 合 ^T[0-9]{3,6}$；reply_to 合信件编号形状；decision 只认布尔（:274）；rework 只认七个阶段之一（:275）；text 另有 validReplyText（:273）。
- 预览信封的 data 是 {preview: 内核 JSON 去掉 state, confirmation}（ts/packages/ui/src/writeroutes.ts:476-481）；内核 JSON 的形状是 {dry_run: true, action: "hub.reply", needs_yes: false, notes: [], preview: {from, to, task_id, in_reply_to, type, decision, rework, carry, facts_checked, chars, sha256_12}}（scripts/kit_roles.py:1768-1770 与 :1880-1885）→ 六项预览内容在 `data.preview.preview.*`，确认号在 `data.confirmation`（两层）。
- PREVIEW_ALLOW 登记了 preview.from/to/type/task_id/in_reply_to/rework/carry/sha256_12（ts/packages/ui/src/redaction.ts:348-355）：from 只放行「站主」、to 只放行「womovie-c8」、type 只放行「回复」、rework 放行 null 与七个阶段、carry 放行 null、sha256_12 是 12 位小写十六进制 → 一次正常回信的这些值都不会被遮成 <redacted>；decision/facts_checked/chars 没登记，布尔与整数原样。
- 成功信封的 data 恒为 null；body.output 是内核 --json 的 stdout 非空行（scripts/kit_roles.py:1771-1772 的 _print_json，indent=2 多行），逐行过 redactSecrets（ts/packages/base/src/secrets.ts:416-422）：长十六进制要 40 位以上、高熵串要 40 位以上（:392-393），而审计号 aud- 加 32 位十六进制共 36 字、信件编号约 35 字 → 两者原样，前端能解析出 delivered 与 audit；解析不出时走退回文案。
- 两种 409：内核退出 4（--expect-state 对不上）时服务回 409、信封 exit_code 是 4、messages 是内核那行 ERROR（scripts/kit_roles.py:1862-1866，形如「ERROR: 被回的信 <msg> 在预览之后变了：什么也没写，重新预览」；ts/packages/ui/src/writeroutes.ts:510-513）；确认号无效/过期/用过或与参数不符时回 409、exit_code 是 null、messages 原文是「ERROR: 确认号无效、已过期或已用过：请重新预览」与「ERROR: 确认号与这次请求的参数不符：请重新预览」（ts/packages/ui/src/writeroutes.ts:74-75、:549-553）。前端靠 exit_code === 4 区分。
- 正文限制（scripts/kit_hub.py:8063-8072）：去首尾空白后 ≤2000 码点、原文也 ≤2000 码点；正文最多 35 行。前端只算字数与禁用，行数与别的校验由内核在预览时报错，原文照显示。
- 回信不把原信从 new/ 移到 cur/（只有收信 take 才移；scripts/kit_roles.py:1617-1630），回信落在协调人 womovie-c8 那里（scripts/kit_hub.py:8073 的 meta.to = COORDINATOR）→ 站主收件箱重读后内容不变，收件箱的信也没有「已回」字段（十个键）→ 「已回」只能由抽屉顶部那一行与本次会话里记住的已回集合体现。
- 前端数据层：api.ts 的信封是 {ok, exit_code, data, output, messages, command, elapsed_ms}（desktop/web/src/api.ts:59-67）；写路由的 post 回 {status, body}、状态码原样、断线时 reject（desktop/web/src/live/mode.ts:11-19、desktop/web/src/live/transport.ts:189-203）；既有 13 个读函数是 `export function 名字(`（不写 async），文件头「14 个读函数」与 getHubStatus/getHubLetters/getHubInbox 及其类型被门禁钉住；writeArgs 只认字符串与字符串数组（api.ts:87-88），preview() 的 mappedPreview 会把 preview 子对象映射丢 → 本片另起两个函数。
- 组件库：Dialog 的 props 是 {open, onClose, title, children, footer, dismissible}（desktop/web/src/components/Dialog.tsx:18-23），dismissible=false 时 Esc 不关、关闭钮禁用；打开时焦点进框内第一个不是页头关闭钮的可聚焦元素（Dialog.tsx:2-3 的注释与 useOverlayFocus）→ 正文区第一个可聚焦元素放 textarea 即为初始焦点；关闭后焦点还给打开前的元素。SegmentedControl 的 props 是 {options, value, onChange, 'aria-label'}（components/SegmentedControl.tsx:12-17）；Select 是原生 select，props 含 label、options（{value,label}）、value、onChange（components/Select.tsx:6-21）；组件库没有多行文本框组件 → 正文用原生 textarea。
- 纯函数：hub-logic.ts 已有 hubLetterName（womovie-c8 → 协调人）、hubStageName（九个阶段的中文名）、hubInboxTaskLabel（T085-5-exec → T085）、hubLetterBodyParts、hubLetterStage。既有导出一个不改，只加不改。
- 信件行与抽屉：HubLetterRow 现在是 `export function HubLetterRow({ letter, expanded, onToggle, taskLabel }: { letter: HubLetter; expanded: boolean; onToggle: () => void; taskLabel?: string | null })`（desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx:37）；HubInboxDrawer 的声明是 `export function HubInboxDrawer({ load }: { load: HubInboxReader })`（hub-InboxDrawer.tsx:30），门禁逐字钉着，不许加参数。
- 门禁（tests/test_gate_t079_baseline.py）：ROW_DECL_WANT 在 :136（新基线上仍是旧签名）；S06 :600-637 要求那一行是 hub-LettersDrawer.tsx 声明的子串、收件箱抽屉仍引 HubLetterRow、仍传 taskLabel={hubInboxTaskLabel(letter.task_id)}、两份文件都不许 style={{、dangerouslySetInnerHTML、role="status"；S07 :640-667 要求抽屉对 ../../api 只 import type、逐字片段与文案照旧、按子串扫禁用词；S10 :723-752 要求抽屉只用 ./hub-styles.css、样式表里没有十六进制与颜色函数、除 0 与 1px 外的 px 所在行带出处注释、抽屉用到的 hub- 类名在样式表里有规则。t080 S04 :580-760 读 t079 但不读 ROW_DECL_WANT → 只改这一个常量，t080 照过。
- 冻结名单（按字节，t048 :130-139，t071 S06 :309 要求这 8 条留在 t048 里；t047 :90-97）：desktop/web/tests/live-api.test.ts、desktop/web/tests/roles-hub-logic.test.ts、desktop/web/tests/roles-hub-turns.test.ts、desktop/web/src/mock/quizs.ts、desktop/web/src/mock/hub-roles.ts、desktop/web/src/pages/readonly1/roles-styles.css、desktop/web/package.json、desktop/web/package-lock.json。本片要改要新增的文件一个都不在里面，也没有必须改的（t048 的注释说 api.ts 被冻结，字典里没有这一条，以字典为准：api.ts 不冻结）。
- 前端用例的既有写法：desktop/web/tests/api-hub-inbox.test.ts 用 setLiveClientForTests（从 ../src/live/mode 引入）注入假客户端、用完传 undefined 复原；desktop/web 的 package.json 的 test 脚本是 `vitest run`、typecheck 脚本是 `tsc --noEmit`（vitest 的成功输出里有「Tests  N passed」，npm run 会打印脚本行「> tsc --noEmit」）。

## Scope
- allowed_modified_files:
  - desktop/web/src/api.ts
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/tests/hub-inbox-drawer.test.tsx
  - tests/test_gate_t079_baseline.py
- allowed_new_files:
  - desktop/web/src/writes/HubReplyDialog.tsx
  - desktop/web/src/writes/hub-reply-dialog.css
  - desktop/web/src/mock/hub-reply.ts
  - desktop/web/tests/hub-reply-dialog.test.tsx
  - desktop/web/tests/hub-reply-api.test.ts
  - desktop/web/tests/hub-reply-logic.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t085_*.py
  - scripts/**
  - ts/**
  - desktop/web/src/live/**
  - desktop/web/tests/live-api.test.ts
  - desktop/web/tests/roles-hub-logic.test.ts
  - desktop/web/tests/roles-hub-turns.test.ts
  - desktop/web/src/mock/quizs.ts
  - desktop/web/src/mock/hub-roles.ts
  - desktop/web/src/mock/hub-inbox.ts
  - desktop/web/src/pages/readonly1/roles-styles.css
  - desktop/web/src/pages/readonly1/roles-logic.ts
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/package.json
  - desktop/web/package-lock.json
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

（下面的字符串逐字写死，实现时照抄。方括号 [预览]、[确认回信] 只是标记，按钮文案不带方括号。）

### 1. 能不能回
- `hubReplyTaskId(taskId: string | null): string | null`：从事由里取主任务号（合 ^T[0-9]{3,6}$ 的那截；取不出给 null）。既有纯函数 hubInboxTaskLabel 给的是显示用的「—」，本函数给的是可提交的号。
- `hubReplyAllowed(letter: HubLetter): boolean`：letter.type 是「提问」或「阻塞」，且 hubReplyTaskId(letter.task_id) 不是 null。其余类型（交付、返工完成、交接、进度、开工、返工、通过、等待、停止、汇报、任务、回复、核验、null）都不能回，界面上没有 [回信…] 按钮。
- 提交的任务号用 hubReplyTaskId 的结果（不是 letter.task_id 全文）：内核要求 --task 是主任务号，带阶段后缀的（task-id 是 T085-5-exec）取 T085。

### 2. 字数
- `hubReplyChars(text: string): number`：`[...text.trim()].length`（去首尾空白后的码点数；代理对算一个）。
- `HUB_REPLY_MAX_CHARS = 2000`。
- 界面计数逐字 `N/2000`（N 是 hubReplyChars(text)）。空正文（hubReplyChars 为 0）或超过 2000 时 [预览] 禁用。

### 3. 决定的三档
- `hubReplyDecisionText(decision: boolean | undefined): string`：undefined → 「照内核默认」；true → 「记为决定」；false → 「不记」。
- SegmentedControl 的 aria-label 逐字「要不要记为站主的决定」，三档：value `default` 标签「照内核默认」、value `yes` 标签「记为决定」、value `no` 标签「不记」。
- 入参映射：default → 请求里**不传** decision 键；yes → decision: true；no → decision: false。

### 4. 返工阶段
- `HUB_REPLY_REWORK_STAGES` 恰好七项，value 是阶段后缀、label 取 hubStageName：`1-plan` 规划、`2-contract` 合同、`3-gate-pre` 门禁（战前）、`4-audit-pre` 一审、`5-exec` 执行、`6-gate-post` 门禁（战后）、`7-audit-post` 终审。没有 3j-jev、6j-jev。
- Select 的 label 逐字「要某阶段返工」，第一项 value `''` 标签「不要」（缺省）。
- 入参映射：选「不要」→ 请求里**不传** rework 键；选某一阶段 → rework: 该阶段后缀。

### 5. 数据层（api.ts，另起一段注释块；文件头与既有读函数一个不改）
- 新增类型（名字逐字）：
  - `export interface HubReplyArgs { task: string; reply_to: string; text: string; decision?: boolean; rework?: string }`
  - `export interface HubReplyPreview { from: string; to: string; type: string; task_id: string; in_reply_to: string; decision: boolean; rework: string | null; carry: string | null; facts_checked: boolean; chars: number; sha256_12: string }`
  - `export interface HubReplyPreviewData { preview: HubReplyPreview; confirmation: string }`
  - `export interface HubReplyReceipt { delivered: string | null; audit: string | null }`
- 新增函数（都写成 `export function`（不写 async），与既有读函数同一写法）：
  - `export function previewHubReply(args: HubReplyArgs): Promise<HttpReply<HubReplyPreviewData>>`
    - live 分支：`client.post<unknown>('/api/v1/preview', { action: 'hub.reply', args: previewArgs(args) }, 30)`；正文逐字是 `{action: 'hub.reply', args: {task, reply_to, text, [decision], [rework]}}`（args 里只有这五个键，decision 与 rework 只在有值时出现；顶层只有 action 与 args 两个键；时限 30 秒）。
    - 映射：status 200 且 body.ok 且 body.data 能映射时，data 给 {preview: body.data.preview.preview, confirmation: body.data.confirmation}；映射不出（data 缺 preview 或 confirmation）时 data 给 null，界面按失败处理并显示 body.messages 原文。
    - 夹具分支（liveClient() 为 null）走 mock/hub-reply.ts 的 mockHubReplyPreview。
  - `export function sendHubReply(args: HubReplyArgs, confirmation: string): Promise<HttpReply<null>>`
    - live 分支：`client.post<null>('/api/v1/hub/inbox/' + encodeURIComponent(args.reply_to) + '/reply', { task: args.task, text: args.text, [decision], [rework], confirmation }, 90)`；正文里**没有** reply_to（路径参数带），decision 与 rework 只在有值时出现；时限 90 秒。
    - 夹具分支走 mockHubReplySend(args, confirmation)。
  - 结果解析（纯函数，要可单测）：`parseHubReplyReceipt(output: readonly string[]): HubReplyReceipt` —— 把 output 用 `'\n'` 拼起来 JSON.parse，取 delivered（字符串）与 audit（字符串）；解析失败或字段不对时给 {delivered: null, audit: null}；notes 不取。
- 不改 WriteAction、WriteArgs、preview()、mappedPreview()；既有导出与既有读函数一个不改。

### 6. 夹具（desktop/web/src/mock/hub-reply.ts，新文件，不改既有夹具）
- 导出 `export function mockHubReplyPreview(args: HubReplyArgs): Promise<HttpReply<HubReplyPreviewData>>` 与 `export function mockHubReplySend(args: HubReplyArgs, confirmation: string): Promise<HttpReply<null>>`。
- 预览给一份固定的数据：from「站主」、to「womovie-c8」、type「回复」、task_id 取 args.task、in_reply_to 取 args.reply_to、decision 取 args.decision（没给就 true）、rework 取 args.rework（没给就 null）、carry null、facts_checked false、chars 用 `[...args.text.trim()].length`、sha256_12 给 12 位小写十六进制的固定串；确认号给一个符合服务确认号形状的固定串（照 desktop/web/src/mock/writes.ts 里成功情景那个确认号的形状与长度照抄）。
- 确认时：writeScenario() 是 'stale'（从 ./writes 引，mock/writes.ts:45-58）就回 {status: 409, body: {ok: false, exit_code: 4, data: null, output: [], messages: ['ERROR: 被回的信 ' + args.reply_to + ' 在预览之后变了：什么也没写，重新预览'], command: [], elapsed_ms: 12}}；否则回 {status: 200, body: {ok: true, exit_code: 0, data: null, output: JSON.stringify({delivered: '20261127T120000000000Z-owner-a1b2c3', decision: true, audit: 'aud-0123456789abcdef0123456789abcdef', notes: []}, null, 2).split('\n'), messages: [], command: [], elapsed_ms: 20}}。
- 不用计时器；对 ../api 只 import type；文件里不写 JSON 字面量（output 用 JSON.stringify 生成）。

### 7. 对话框（desktop/web/src/writes/HubReplyDialog.tsx 与 hub-reply-dialog.css）
- 导出 `export function HubReplyDialog({ letter, task, onClose, onSent }: { letter: HubLetter; task: string; onClose: () => void; onSent: (receipt: HubReplyReceipt) => void })`。
- 用组件库的 Dialog：open 恒为 true（由父组件控制挂载）、title 逐字「回信：<task>」、dismissible 见「发送中」。
- 顶部一行原信：纯文本逐字「原信：<信的第一行>」（第一行取 hubLetterBodyParts(letter.body).first；正文为空写「（无正文）」），不解析链接、不用 dangerouslySetInnerHTML。
- 正文：原生 textarea，aria-label 逐字「回信正文」，在正文区里是第一个可聚焦元素（Dialog 打开时焦点落在它上面）。
- 计数：textarea 下面一行逐字 `N/2000`。
- 三档决定与返工下拉：照第 3、4 条；决定用 SegmentedControl，返工用 Select。
- 预览区（只在预览成功后出现）：六行，标签逐字「收信人」「任务」「回的是哪封」「生效的决定」「返工阶段」「字数」，值分别是：
  - 收信人：hubLetterName(preview.to) → 「协调人」；
  - 任务：preview.task_id；
  - 回的是哪封：preview.in_reply_to；
  - 生效的决定：hubReplyDecisionText(preview.decision)；
  - 返工阶段：preview.rework 为 null 写「不要」，否则 hubStageName(preview.rework)；
  - 字数：preview.chars 加上「 字」。
- 按钮：正文区下面一枚 [预览]（文案逐字「预览」）与一枚 [确认回信]（文案逐字「确认回信」，只在预览成功之后出现），都用组件库的 Button。[预览] 在 hubReplyChars(text) 为 0 或超过 2000、或正在预览/发送时 disabled；[确认回信] 在没有预览或正在发送时 disabled。
- 预览之后改了正文、决定或返工任一栏 → 预览清空（[确认回信] 消失，要重新点 [预览]）。
- 发送中：Dialog 的 dismissible={false}，两枚按钮 disabled，焦点与内容不变。
- 首个可聚焦元素是 textarea：不要在它前面放别的可聚焦元素。
- 不写 role="status"，不用 matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver；文件里不出现整词 fetch、XMLHttpRequest、EventSource、WebSocket（注释与字符串也算），也不出现 style={{、dangerouslySetInnerHTML。
- 样式：desktop/web/src/writes/hub-reply-dialog.css，颜色一律取 --tt-* 令牌、尺寸取 --tt-space-*，不写十六进制颜色与颜色函数；除 0 与 1px 外的 px 字面量所在行要带 /* 出处注释 */。这个 css 由 HubReplyDialog.tsx 自己 import。

### 8. 信件行（hub-LettersDrawer.tsx）
- 新签名逐字（这是门禁 ROW_DECL_WANT 要改成的原文）：
  `export function HubLetterRow({ letter, expanded, onToggle, taskLabel, action }: { letter: HubLetter; expanded: boolean; onToggle: () => void; taskLabel?: string | null; action?: ReactNode })`
- react 的引入改成一行：`import { useEffect, useState, type ReactNode } from 'react';`
- action 渲染在 `<li>` 的最后一个子节点；不传 action 时 DOM 逐字不变（信件抽屉既有用例照过）。HubLetterRow 之外的东西一个不改。

### 9. 抽屉接线（hub-InboxDrawer.tsx，声明不动）
- `export function HubInboxDrawer({ load }: { load: HubInboxReader })` 逐字不变。
- 抽屉多两个状态：
  - `replied: ReadonlySet<string>`（本次会话里已经回过的信的信件编号）；
  - `sent: { delivered: string | null; audit: string | null } | null`（最近一次回信的结果）。
- 能回的信（hubReplyAllowed(letter) 为真）且还没回过时，action 传一枚 Button：文案逐字「回信…」，aria-label 逐字「回信给 <发信人显示名>（<主任务号>）」，例如「回信给 规划端（T085）」。
- 已经回过的信（replied 里有它的 msg_id）：action 传 `<span className="hub-letter__replied">已回信</span>`。
- 不能回的信：action 不传（undefined）。
- 点 [回信…] → 抽屉记住「正在回哪封」（state 里存 letter 与 task），并渲染 HubReplyDialog（从 ../../writes/HubReplyDialog 引入；抽屉对 ../../api 仍然只 import type）。
- 对话框的 onSent(receipt) → 把该信的 msg_id 加进 replied、把 receipt 存进 sent、关掉对话框、setRound(+1) 重读收件箱。
- 顶部那一行：sent 不为 null 时在列表上面渲染 `<p className="hub-inbox__sent">{hubReplySentLine(sent.delivered, sent.audit)}</p>`；逐字「已回信（信件 X，审计 Y）」——delivered 与 audit 都有时是这一句；只有 delivered 时是「已回信（信件 X）」；两者都没有时是「已回信」。
- 抽屉重读后那一行仍在（sent 不随重读清空）。
- 新的 hub- 类名（.hub-inbox__sent、.hub-letter__replied 等）在 hub-styles.css 里加规则；抽屉只 import './hub-styles.css'；不用 role="status"；文件里不出现禁用词（fetch、EventSource、WebSocket、XMLHttpRequest、innerHTML、eval(，连注释也算）。
- 关掉对话框后焦点回到那枚 [回信…]（组件库的 Dialog 会把焦点还给打开前的元素）。

### 10. 纯函数（hub-logic.ts，只加不改）
新增导出（名字逐字）：
- `export const HUB_REPLY_MAX_CHARS = 2000;`
- `export const HUB_REPLY_REWORK_STAGES: readonly { value: string; label: string }[]`（七项，label 取 hubStageName）
- `export function hubReplyTaskId(taskId: string | null): string | null`
- `export function hubReplyAllowed(letter: HubLetter): boolean`
- `export function hubReplyChars(text: string): number`
- `export function hubReplyDecisionText(decision: boolean | undefined): string`
- `export function hubReplyReworkText(rework: string | undefined): string`（undefined → 「不要」；否则 hubStageName）
- `export function hubReplySentLine(delivered: string | null, audit: string | null): string`
既有导出一个不改；文件里不出现整词 fetch、XMLHttpRequest、EventSource、WebSocket（注释也算；t072 S07 按子串扫禁用词）；对 ../../api 只 import type。

### 11. 错误与重试（对话框里的分支）
- 预览失败（status 不是 200、或 ok 为假、或 data 映射不出）：显示 reply.body.messages 的原文（逐行照原样，不加前缀）；预览区不出现；正文保留；可以再点 [预览]。
- 确认失败：
  - status 409 且 body.exit_code === 4 → 显示逐字「预览之后这封信或任务的状态变了，请重新预览」；正文、决定、返工三栏都保留；预览清空（[确认回信] 消失）。
  - 其它失败（status 409 且 exit_code 是 null 的确认号过期/用过/参数不符、status 200 但 ok 为假且退出码非 0、其它状态码）→ 显示 reply.body.messages 的原文（逐行照原样）；正文保留；预览清空（确认号已经不能用了）。
  - 连接中断（请求的 Promise reject）→ 显示逐字「结果未知，请重读收件箱核对」；正文保留；预览清空；**不轮询操作表**。
- 发送中不显示任何一条错误。

### 12. 用例
- desktop/web/tests/hub-reply-api.test.ts（新）：照 desktop/web/tests/api-hub-inbox.test.ts 的写法，用 setLiveClientForTests（从 ../src/live/mode 引入）注入假客户端、用完传 undefined 复原；断言预览请求的路径是 /api/v1/preview、正文逐字是 {action: 'hub.reply', args: {...}}（含 decision/rework 的两种形态）、时限 30 秒；断言确认请求的路径是 /api/v1/hub/inbox/<msg>/reply（msg 逐字、经过 encodeURIComponent）、正文逐字是 {task, text, confirmation}（以及带 decision/rework 的形态）、时限 90 秒。
- desktop/web/tests/hub-reply-logic.test.ts（新）：第 10 条的纯函数逐值钉住（能不能回的三类信、七个阶段与中文名、字数 0/1/2000/2001 与代理对、决定的三个取值、那一行的三种组合）。
- desktop/web/tests/hub-reply-dialog.test.tsx（新，约 10 例）：①打开后标题逐字「回信：T085」、焦点在 textarea、计数 0/2000、[预览] 禁用；②写一个字后计数 1/2000、[预览] 可用；③写 2001 个字后 [预览] 禁用、计数 2001/2000；④三档决定的入参映射（不选时 args 里没有 decision 键、选 yes 是 true、选 no 是 false）；⑤返工下拉的入参映射（缺省没有 rework 键、选「执行」是 5-exec）；⑥预览成功后六行逐字出现（收信人 协调人、任务、回的是哪封、生效的决定、返工阶段、字数）且 [确认回信] 出现；⑦改任一栏后 [确认回信] 消失；⑧确认成功后回调 onSent 带 delivered 与 audit、对话框关闭；⑨409 且 exit_code 4 时显示逐字「预览之后这封信或任务的状态变了，请重新预览」、正文保留、[确认回信] 消失；⑩其它失败显示内核 messages 原文；⑪连接中断显示逐字「结果未知，请重读收件箱核对」。
- desktop/web/tests/hub-inbox-drawer.test.tsx（改）：只有提问与阻塞的信有 [回信…]（按钮名与 aria-label 逐字）、其余信没有；回信成功后抽屉重读（读取函数被调用第二次）且顶部出现「已回信（信件 X，审计 Y）」；回过的那一行显示「已回信」。既有用例一条不删、不弱化。
- 新用例不用 skip、only、todo。

### 13. 兼容性
- t079 的 ROW_DECL_WANT 改成这一行原文（只改这一个常量；S06 其余断言、S07、S10 一条都不动）：
  `ROW_DECL_WANT = "export function HubLetterRow({ letter, expanded, onToggle, taskLabel, action }: { letter: HubLetter; expanded: boolean; onToggle: () => void; taskLabel?: string | null; action?: ReactNode })"`
- api.ts：文件头「14 个读函数」与 getHubStatus/getHubLetters/getHubInbox 及其类型一字不动；既有 13 个读函数的 `export function 名字(` 不改成 async；既有导出与 WriteAction 一个不改（不加 hub.reply）；文件里不出现网络接口名（t037 :310）。
- src/mock 的 JSON 仍恰好 14 份；*Page.tsx 仍恰好 10 个；本片不加页面文件、不加 JSON 夹具。
- 冻结名单里的文件一个都不改（见 Scope 的 forbidden_paths）。
- 联网词：desktop/web/src 下（src/live 除外）任何文件都不许出现整词 fetch、XMLHttpRequest、EventSource、WebSocket，注释与字符串也算；hub-InboxDrawer.tsx、hub-LettersDrawer.tsx、hub-logic.ts 三份另有按子串的扫描，连 refetch、fetchX、innerHTML、eval( 都不行。「重新读取」一律写「重读」。

### 14. 待站主裁定
本片没有需要站主拍板的分歧：规划报告的 B1–B13 在新基线 9b05c07d16 上逐条核实过，与 T083 落地的代码一致；整片一次派是协调人已定的，站主冒烟在克隆里做、不写成检查。若执行端在时限内做不完，按 Stop conditions 停下报告，不自行拆片、不改需求。

## Steps
1. 读 Repository facts 里点名的文件（desktop/web/src/api.ts、desktop/web/src/pages/readonly1/hub-logic.ts、hub-InboxDrawer.tsx、hub-LettersDrawer.tsx、hub-styles.css、desktop/web/src/components/Dialog.tsx、SegmentedControl.tsx、Select.tsx、desktop/web/src/mock/writes.ts、desktop/web/src/live/mode.ts、ts/packages/ui/src/writeroutes.ts、redaction.ts、scripts/kit_roles.py 的 hub reply 几段、tests/test_gate_t079_baseline.py 的 S06/S07/S10），确认符号与本合同时一致；不一致就停下并报告，不要照抄本文的行号。
2. api.ts：按第 5 条加类型、previewHubReply、sendHubReply 与结果解析（文件头与既有读函数一个不改）。
3. desktop/web/src/mock/hub-reply.ts：按第 6 条写夹具。
4. desktop/web/src/pages/readonly1/hub-logic.ts：按第 10 条加纯函数（只加不改）。
5. desktop/web/src/writes/HubReplyDialog.tsx 与 hub-reply-dialog.css：按第 7、11 条写对话框。
6. desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx：按第 8 条改 HubLetterRow 的签名（逐字）。
7. desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx 与 hub-styles.css：按第 9 条接线（抽屉的声明不动；新的 hub- 类名加规则）。
8. tests/test_gate_t079_baseline.py：按第 13 条改 ROW_DECL_WANT 这一个常量。
9. 按第 12 条写四份用例（新的三份 + 改 hub-inbox-drawer.test.tsx）。
10. 运行 Validation commands 中与改动相关的检查，记录命令与结果。
11. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t085_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py -q` · cwd：仓库根 · 超时：4980s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`tsc --noEmit`
- V03（必要）：`npm test -- tests/hub-reply-dialog.test.tsx tests/hub-reply-api.test.ts tests/hub-reply-logic.test.ts` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`

## Definition of done
- D01：站主收件箱里只有「提问」与「阻塞」的信有 [回信…] 按钮，按钮文案逐字「回信…」、无障碍名称逐字「回信给 <发信人>（<主任务号>）」；证据：V03、V01；目的：不给不该回的信开入口。
- D02：对话框能写正文、显示 N/2000 计数、三档决定与七个返工阶段的入参映射逐字正确（不传 / true / false；不传 / 七个之一）；证据：V03；目的：回信带什么由站主说了算，不靠默认值猜。
- D03：先 [预览] 拿到内核预览与确认号，预览列出六项（收信人、任务、回的是哪封、生效的决定、返工阶段、字数），之后才出现 [确认回信]；预览之后改任一栏就清掉预览；证据：V03；目的：确认之前看得到将要发生什么。
- D04：确认成功关框、抽屉重读、顶部显示「已回信（信件 X，审计 Y）」，回过的那一行显示「已回信」；证据：V03；目的：站主知道这封信已经回了。
- D05：409 且 exit_code 4 时提示逐字「预览之后这封信或任务的状态变了，请重新预览」并保留已填内容；其它失败照内核原文显示；连接中断显示逐字「结果未知，请重读收件箱核对」且不轮询；证据：V03；目的：并发变化时不丢站主写的内容，也不把结果说成确定。
- D06：请求逐字正确——预览 POST /api/v1/preview、正文 {action: 'hub.reply', args: {...}}、时限 30 秒；确认 POST /api/v1/hub/inbox/<msg>/reply、正文 {task, text, [decision], [rework], confirmation}、时限 90 秒；live-api.test.ts 一个字没改；证据：V03、scope；目的：路由与入参名错了，服务会 400。
- D07：api.ts 的既有读函数、文件头与既有导出一个没改，既有读函数没有改成 async；src/mock 的 JSON 仍恰好 14 份；*Page.tsx 仍恰好 10 个；没有新依赖；证据：R01、scope；目的：不推翻旧门禁钉住的东西。
- D08：ROW_DECL_WANT 改成新签名原文且只改这一个常量，t079、t080、t073、t072、t022、t006、t010、t047、t048 门禁照过；证据：R01、G01；目的：共用信件行这条老断言要跟着新签名走。
- D09：desktop/web/src 下（src/live 除外）没有整词 fetch、XMLHttpRequest、EventSource、WebSocket，三份既有文件连子串都没有；新样式只用设计令牌、除 0 与 1px 外的 px 所在行带出处注释；抽屉只 import ./hub-styles.css；证据：R01；目的：界面上不出现网络接口名，样式与既有页面同一套。
- D10：前端全量用例与 tsc 过；新用例没有 skip/only/todo；既有用例一条不删不弱化；证据：V01、V02；目的：这一片自己站得住。
- D11：所有修改都在允许集合内；证据：scope。
- D12：没有删除、跳过或弱化既有测试；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 T083 的路由路径、入参名、确认号形状与本文不一致）。
- 必须修改允许范围之外的文件才能继续（例如要改 desktop/web/tests/live-api.test.ts、src/mock 的 JSON、package.json 或锁文件、tests/test_gate_t085_*.py）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（5400 秒）：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与事实核对 8 分钟；数据层与纯函数 15 分钟；对话框 22 分钟；抽屉与样式 10 分钟；用例 18 分钟；跑检查 12 分钟；最终报告 5 分钟；合计约 90 分钟（单次 attempt 上限 5400 秒；超出的部分留给返工 attempt）
- 说明：T079 v4 合同 JSON 里最大的 timeout_seconds 4560 是那条回归门禁检查自身的超时上限，不是 attempt 时限；attempt 时限是 budget.max_wall_seconds_per_attempt = 5400 秒。本任务已用掉 0 次 attempt、0 秒。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D12，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261127T153107468264Z-owner-9b48f1：

> 站主补充，给规划端与合同端量钉住面时用：站主在 841ef94a 上量过本片要碰的文件，下面几条旧门禁容易踩。
>
> 1. **t048 的字节冻结**：tests/test_gate_t048_baseline.py 的 BASELINE_DIGESTS 按字节冻结了下面这些文件。
>    - 冻结名单：desktop/web/tests/live-api.test.ts，以及 roles-hub-logic.test.ts、roles-hub-turns.test.ts、src/mock 的 quizs 与 hub-roles 两份桩、roles-styles.css、desktop/web 的 package.json 与锁文件。
>    - 对本片的要求：步骤 8“注入假的 live client，核对请求路径与正文逐字”的用例写进新文件（例如 desktop/web/tests/hub-reply-api.test.ts），不要往 live-api.test.ts 里加。
> 2. **t022 S04 的联网词**：desktop/web/src 下任何文字都不许出现整词 fetch、XMLHttpRequest、EventSource、WebSocket，注释与字符串也算，src/live/ 除外。
> 3. **t022 S02 的导出检查**：只查既有导出还在（按包含）；WriteAction 那条只查 'preset.use'、'plugin.enable'、'plugin.disable' 三个成员在不在。
>    - 本片在 api.ts 加两个写函数、给 WriteAction 加成员，都不撞它。
>    - 既有读函数的写法 `export function 名字(` 不要改成 async：S02 按这个字面查。
> 4. **t079 S06 与读抽屉、读行组件的门禁**：ROW_DECL_WANT 照任务书里站主的决定改。hub-InboxDrawer.tsx、HubLetterRow 还被 t073、t079 读，量钉住面时把这两份门禁里读它们的用例都列出来，链查到底（AGENT_LEARNINGS R07 第 5 条）。
> 5. **src/mock 新夹具**：t010 S3 对 src/mock 的 .ts 按包含查，可以加；JSON 仍恰 14 份（t006、t010、t047），夹具只写 .ts。
