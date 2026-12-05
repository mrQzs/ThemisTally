# TASK: t103-desktop-hub-sweep-ui

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 6f213eeae0b6e3caa6b8291086d9613290b9c661
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
在 desktop/web 的七端与信箱页页头放一枚全局按钮「跑站主回归…」（loading、data、empty、error 四态都看得到）。点开是一个对话框：打开即预览（当前末端、上次回归的时刻与结论、上次末端、门禁份数、在跑或待跑），预览成功、且内核说既没有在跑也没有待跑时才可确认；确认请求走 POST /api/v1/hub/sweep、正文只有 {confirmation}；成功后显示「已标好站主回归（末端 …）：supervisor 下一轮起回归，审计 aud-…」。预览说正在跑或待跑时 [确认标记] 禁用（以预览为准）。

## Non-goals
- 不改服务、内核、scripts/、ts/ 任何文件；不加依赖；不改 desktop/web/package.json 与 desktop/web/package-lock.json。
- 不改 T101 的 [重新核验…]：api.ts 与 hub-logic.ts 里 T101 那一节、src/jobs/hubRecheckStore.ts、src/mock/hub-recheck.ts、src/writes/HubRecheckDialog.tsx、src/writes/hub-recheck-dialog.css、src/pages/readonly1/hub-StatusView.tsx 与它的五份用例，一个字都不动。
- 不改 T102 的三个文件（desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx、desktop/web/tests/hub-turns-panel.test.tsx、tests/test_gate_t090_baseline.py），也不改 hub-LettersDrawer.tsx、hub-InboxDrawer.tsx、hub-styles.css、desktop/web/tests/page-hub-status.test.tsx。
- 不改 desktop/web/src/shell/PageFrame.tsx（t032 的过渡断言冻结了它；页头 actions 属性够用）；不改 src/jobs/**、src/components/**、src/live/**。
- 不扩 WriteAction（hub.sweep 不进联合）；不改 api.ts 文件头的「14 个读函数」；不改 export type JobKind、JobView.kind 与 toJobView 的 cast。
- 不扩 src/mock/writes.ts 的 WriteScenario（仍恰 27 个）；不新增 JSON 夹具（src/mock 的 JSON 仍恰 14 份）；不新增 *Page.tsx（src/pages 顶层仍恰 10 个）。
- 不改任何 tests/test_gate_*_baseline.py（本片不推旧门禁一代，没有 gate_compat）。
- 不做站主真窗口冒烟（仓库外）。

## Repository facts
（合同端在基线 4067f0e45f 上只读核实；行号是该基线上的。基线检查由内核在执行之前跑过，执行端不必重跑整套门禁，只跑本片的 V01–V04。）

一、内核（只读，不改）
- scripts/kit_roles.py:2163-2205 的 _hub_sweep（config hub sweep）：--dry-run --json 交 {"dry_run":true,"action":"hub.sweep","preview":{head,last,running,pending},"needs_yes":false,"notes":[…],"state":"v1;sweep=<64hex>"}（:2199-2200）；--json 执行交 {"pending":<40 位末端>,"since":…,"audit":"aud-<32hex>","notes":[]}（:2202）；不是 --json 时打一行「站主回归标成待跑了（末端 …）：supervisor 下一轮起回归，跑完记进 .agent/mailbox/ledger/owner-sweep.json，红了写信」（:2204）。_print_json 用 indent=2（:748），所以执行回执是多行 JSON。
- 预览的四项（:2223-2230 的 _hub_sweep_preview）：head 是当前末端；last 是上一次站主回归（head、at、exit、passed、flaky、gates；没跑过时是 null；passed = exit==0 或 flaky 非空；gates 是门禁份数）；running 是在跑；pending 是待跑。last 里的字段由 .get() 取出，可能为 null。
- 忙的说法（:2214-2220 的 _hub_sweep_busy）：在跑时「站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起」；待跑时「已有一份站主回归待跑（末端 <12 位>）：supervisor 会起它，不用再标」。预览时这句后面接「（这时确认会被拒绝）」（:2181）；真确认时它以退出 3 拒收（:2179-2180）。没有 supervisor 时预览的 notes 另加一条「现在没有在跑的 supervisor：标记会留到下一次 kit_hub.py run 才起回归」（:2187-2188）。
- 退出 4 的原文（:1872 的 _hub_reply_stale，HUB_SWEEP_FACTS = (("sweep", "站主回归的标记、末端或在跑的回归"),)）：「站主回归的标记、末端或在跑的回归 在预览之后变了：什么也没写，重新预览」。

二、服务（只读，不改）
- 预览 POST /api/v1/preview：正文顶层只许 action 与 args（ts/packages/ui/src/writeroutes.ts:507-511）；hub.sweep 在 WRITE_ACTIONS 里 required []、optional []（:116）；基础 argv 是 ["config","hub","sweep"]（:433、:146）。内核预览 JSON 拿掉顶层 state 后整份放进 data.preview，确认号在 data.confirmation（:534-540）。所以客户端读 data.preview.preview（内核那层的 preview）、data.preview.notes、data.confirmation —— 与 hub.budget、hub.recheck 同一形状（desktop/web/src/api.ts:1697-1760）。
- 确认 POST /api/v1/hub/sweep（:752-755）：正文逐字只有 {confirmation}（多余的键会被当成 args 里的未知键 → 400）。执行这一支额外带 --json，放在 --expect-state 之前（:621-622）。
- 状态码：成功 200、ok 真、data 为 null、output 是内核 stdout 的非空行；退出 4 → 409、exit_code 4（:566-569）；退出 3 → 409、exit_code 3、messages 是内核原文（:570-573）；确认号缺失、过期、用第二次、参数不符 → 409 且 exit_code 不是数字，messages 是「ERROR: 确认号无效、已过期或已用过：请重新预览」与「ERROR: 确认号与这次请求的参数不符：请重新预览」（ts/packages/ui/test/hub-sweep-routes.test.ts:130-141）。
- 脱敏（ts/packages/ui/src/redaction.ts:616-624）：preview.head 与 preview.last.head 是 40 位 sha1、preview.last.at 是秒级 ISO UTC、preview.last.exit 与 preview.last.gates 是非负整数、preview.last.passed 是布尔、preview.last.flaky.* 与 notes.* 走 allowPreviewText、preview.running 与 preview.pending 是布尔。字段被遮成 <redacted> 时按未知处理（照 T101 的口径）。
- 服务侧用例 ts/packages/ui/test/hub-sweep-routes.test.ts:64-84 已核过这个形状（data.preview.preview 的 head/last.head/running/pending 原样透出；成功时 data 为 null、output 是 ["已写入 execution = manual"]——那是服务替身内核的输出，真实内核的输出是上面那段多行 JSON）。

三、前端基线
- desktop/web/src/api.ts：文件头第 1 行写「14 个读函数」（不许改）；既有导出与 14 个读函数一字不动；写侧函数一律 export function（不许 export async function）；时限常量 PREVIEW_TIMEOUT_SECONDS = 30、WRITE_TIMEOUT_SECONDS = 90（:616、:618）。文件末尾（第 1903 行）是 T101 的 `import { mockPreviewHubRecheck, mockStartHubRecheckJob, mockGetHubRecheckJob, mockCancelHubRecheckJob } from './mock/hub-recheck';`，T101 的类型与五个函数在它上面（:1744-1902）。本片在文件末尾追加 sweep 段（在这行 import 之后），不改 T101 那一节一个字。T101 没有抽出可复用的预览信封映射或回执解析工具；它留在模块里的私有小工具 recheckRecord / recheckText / recheckBool / recheckNumber（:1770-1786）口径是「取得到就用、取不到当 null、字符串 '<redacted>' 当未知」，本片复用 recheckRecord 与 recheckText（同一模块，直接调用），布尔与数字字段自己用 typeof 判，不另抄一份。
- desktop/web/src/pages/readonly1/hub-logic.ts：文件末尾（第 432 行）是 `import type { HubRecheckPreview, HubRecheckResult } from '../../api';`（T101 加的），本片把这一行改成 `import type { HubRecheckPreview, HubRecheckResult, HubSweepPreview, HubSweepReceipt } from '../../api';`，并在文件末尾追加 sweep 一节；既有导出一字不改。模块内已有私有函数 hubClock（:153-159，写本地时间 MM-DD HH:mm，解析不了原样显示），本片显示「上次回归」的时刻直接用它，不另写格式化函数、不另导出。
- desktop/web/src/pages/HubStatusPage.tsx（22 行）：现在没有传 actions。children 逐字是 `{(data, reload) => <HubStatusView data={data} getLetters={getHubLetters} getInbox={getHubInbox} reload={reload} />}`（t087:147-150 钉住）；title="七端与信箱"、load={getHubStatus}、isEmpty 是模块级标识符、空态 title 逐字（t072 S08 / t073 / t079 / t085 钉住）；去掉注释后不许出现 description（t072 S08）。
- desktop/web/src/shell/PageFrame.tsx:32 与 :225-231：actions 可以是 ReactNode，也可以是 (reload) => ReactNode；页头 .tt-page__actions 在 loading、data、empty、error 四态下都渲染（在 renderBody 之前）。
- desktop/web/src/components/Dialog.tsx：props 是 open、onClose、title、children、footer、dismissible（缺省 true；false 时 Esc 不关、头部关闭钮禁用）；关闭或卸载时焦点还给打开它的元素（useOverlayFocus）。
- desktop/web/src/writes/HubBudgetDialog.tsx：现成的三步写法（本片照它抄）：busy 三态 'none' | 'preview' | 'send'、dismissible={busy === 'none'}、409 且 exit_code 4 → 显示 STALE_MESSAGE 并清掉预览、409 且 exit_code 3 → 显示 messages 原文（hubBudgetBusy 为真时补「稍后再试」）、其余非 200 或 ok 假 → 显示 messages 原文（空则 NO_REASON_MESSAGE）、Promise 被拒 → UNKNOWN_MESSAGE、footer 是 [预览] 与 [确认追加]。
- desktop/web/src/mock/hub-budget.ts 与 src/mock/hub-recheck.ts：夹具的现成写法 —— 从 `import { writeScenario } from './writes';` 读 ?write= 情景；对 ../api 只 import type；不用计时器；不引 JSON；成功回执用 JSON.stringify(…, null, 2).split('\n') 造多行 output。
- desktop/web/src/mock/writes.ts：WriteScenario 恰 27 个（'ok'、'warn'、'exit1'、'exit2'、'exit3'、'stale'、'expired'、'busy'、'closing'、'spawn'、'toolarge'、'timeout'、'drop-done'、'drop-lost'、'drop-hang'、'preview-fail'、'preview-busy'、'reread-fail'、'reread-fail-exit1'、'in-use'、'preview-warn'、'preview-invalid'、'preview-registered'、'hub-ok'、'hub-warn'、'hub-running'、'hub-unset'）；本片复用其中几个，不加新的。
- desktop/web/src/writes/hub-budget-dialog.css：样式表的现成写法 —— 只用 --tt-* 令牌、不写十六进制与颜色函数、不出现 transparent / none / inherit / currentcolor、除 0 与 1px 外的 px 字面量所在行带出处注释。既有前缀：hb-（bind 与 budget）、hr-（recheck 与 reply）、hs-（stop）、pf-、pmf-、rd-；本片用 hsp- 前缀。
- desktop/web/package.json：scripts 是 test = vitest run、typecheck = tsc --noEmit、build = tsc --noEmit && vite build、check:contract = node scripts/token-contract.mjs；依赖 11 样 devDependencies 加 react/react-dom。

四、A1–A8 的核对结果（规划报告第 4 节，在本基线上逐条核完，都是确定事实）
- A1（成立）：api.ts 末尾就是 T101 那一节（见上）；本片追加在它之后。T101 没有抽出共用的预览信封映射或回执解析工具可复用（见上）；hub-logic.ts 同样追加在 T101 那一节之后。
- A2（成立，抄法照定）：T101 的 [重新核验…] 对话框是打开即预览（useEffect 依赖 task，槽里没有作业就自动预览一次），没有单独的 [预览] 钮；busy 是一个布尔；footer 预览成功给 primary [确认重新核验]、出错给 secondary [重新预览]。本片照这个写法：打开即预览、busy 用 'none' | 'preview' | 'send' 三态（照 HubBudgetDialog）、footer 是 [确认标记] 与 [重新预览]（已标好之后是 [关闭]）。夹具情景名复用 mock/writes.ts 的既有取值，不改 SCENARIOS。
- A3（成立，t101 不推翻本片）：tests/test_gate_t101_baseline.py 没有钉住 HubStatusPage.tsx 的内容、没有钉 PageFrame 的 actions、没有钉 api.ts 与 hub-logic.ts 的末尾位置、没有钉 src/writes 与 src/mock 的文件清单；它钉的是 api.ts 的既有部分（文件头「14 个读函数」、JobKind 六项、既有导出、T101 那五个函数的签名与正文）、hub-logic.ts 的四个 recheck 纯函数、JobCard 与 mock/jobs.ts、四个新文件、hub-StatusView.tsx 的接线、T101 的五份用例。本片一条也不推翻：不动 JobView.kind 与 toJobView 的 cast、不动 JobCard 的两张表、不动 mock/jobs.ts、不动 hub-StatusView.tsx、不动 T101 的五份用例；api.ts 与 hub-logic.ts 都是只加不改（hub-logic.ts 只多改末尾那一行 import type）。
- A4（成立）：Dialog 关闭或卸载时把焦点还给打开它的元素（Dialog.tsx 的 useOverlayFocus）。页头按钮点开后焦点进框、关框后焦点回到那枚页头按钮，不用另写找回焦点的代码。
- A5（成立，够用）：现有情景里语义不冲突的取值够用 —— 'preview-busy' 表达「预览显示待跑」、'hub-running' 表达「预览显示正在跑」、'exit3' 表达「确认时撞上 409 退出 3」、'stale' 表达「409 退出 4」、'expired' 表达「409 确认号失效」、缺省表达成功；只在 src/mock/hub-sweep.ts 里派生，不改 SCENARIOS。
- A6（成立）：上次回归的时刻用 hub-logic.ts 里既有的私有 hubClock（本地时间 MM-DD HH:mm），同一文件内直接用。
- A7（成立）：整个 src 的禁用扫描（网络词 fetch / XMLHttpRequest / EventSource / WebSocket、注入词 dangerouslySetInnerHTML / innerHTML / outerHTML / insertAdjacentHTML / eval( / new Function、井号接十六进制、颜色函数、role="status"、内联 style={{）对新文件同样适用，连注释里也不许出现；新 CSS 照 hub-budget-dialog.css：只用 --tt-* 令牌、不写十六进制与颜色函数、不出现 transparent / none / inherit / currentcolor、除 0 与 1px 外的 px 字面量所在行带出处注释（本片可以完全不用 px 字面量）。
- A8（成立）：第 3 节列的记号在本基线上仍成立 —— t072 S08（HubStatusPage 去注释后不含 description）、t072/t073/t079/t085 的页面记号与 children 逐字、t087/t088 的 WriteAction 与文件头「14 个读函数」、t087 S09 的 src/mock 恰 14 份 JSON 与 src/pages 顶层恰 10 个 *Page.tsx。本片新增的是 src/mock/hub-sweep.ts（.ts，不是 JSON）、src/writes/ 下的两个文件与四份测试文件，不改那两个计数，也不新增 src/pages 顶层的页面文件。

五、基线检查
G01（python -m pytest tests/test_gate_t103_baseline.py -q）在基线树上应当失败（门禁文件由门禁端写、内核做成基准提交）；R01（t001–t102 全部基线门禁）在基线树上应当通过。基线检查记录由内核在执行之前跑过；执行端不必在动手前再跑整套门禁，只跑本片的 V01–V04。

## Scope
- allowed_modified_files:
  - desktop/web/src/api.ts
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/HubStatusPage.tsx
- allowed_new_files:
  - desktop/web/src/mock/hub-sweep.ts
  - desktop/web/src/writes/HubSweepDialog.tsx
  - desktop/web/src/writes/hub-sweep-dialog.css
  - desktop/web/tests/hub-sweep-api.test.ts
  - desktop/web/tests/hub-sweep-logic.test.ts
  - desktop/web/tests/hub-sweep-dialog.test.tsx
  - desktop/web/tests/page-hub-sweep.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t103_*.py
  - tests/test_gate_t101_baseline.py
  - tests/test_gate_t090_baseline.py
  - scripts/**
  - ts/**
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - desktop/web/src/shell/**
  - desktop/web/src/components/**
  - desktop/web/src/live/**
  - desktop/web/src/jobs/**
  - desktop/web/src/mock/writes.ts
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx
  - desktop/web/tests/page-hub-status.test.tsx
  - desktop/web/tests/hub-turns-panel.test.tsx
  - desktop/web/tests/hub-recheck-api.test.ts
  - desktop/web/tests/hub-recheck-logic.test.ts
  - desktop/web/tests/hub-recheck-store.test.ts
  - desktop/web/tests/hub-recheck-dialog.test.tsx
  - desktop/web/tests/hub-recheck-view.test.tsx
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- desktop/web/src/api.ts 允许改动的既有内容只有一处：文件末尾那一行 `import { mockPreviewHubRecheck, mockStartHubRecheckJob, mockGetHubRecheckJob, mockCancelHubRecheckJob } from './mock/hub-recheck';` 之后追加本片的新段落（追加是新增，不算改既有内容）。文件头「14 个读函数」、14 个读函数、既有类型与导出、export type WriteAction、export type JobKind、JobView.kind 与 toJobView 的 cast 一字不改。
- desktop/web/src/pages/readonly1/hub-logic.ts 允许改动的既有内容只有一处：末尾那一行 `import type { HubRecheckPreview, HubRecheckResult } from '../../api';` 改成 `import type { HubRecheckPreview, HubRecheckResult, HubSweepPreview, HubSweepReceipt } from '../../api';`；其余既有导出、既有文案、既有常量一字不改；本片的新段落在这一行之后。
- desktop/web/src/pages/HubStatusPage.tsx 允许改动的既有内容只有两处：加一行 `import { HubSweepAction } from '../writes/HubSweepDialog';`，以及给 PageFrame 加一个 `actions={<HubSweepAction />}` 属性。children 逐字、title、load、isEmpty、空态 title 一字不改，去掉注释后不许出现 description。

## Behavior contract

### 1. 文件与导出
- api.ts 末尾追加（全部 export function，不许写 export async function）：
  - `export interface HubSweepLast { head: string | null; at: string | null; exit: number | null; passed: boolean | null; flaky: string[]; gates: number | null }`
  - `export interface HubSweepPreview { head: string | null; last: HubSweepLast | null; running: boolean; pending: boolean }`
  - `export interface HubSweepPreviewData { preview: HubSweepPreview; notes: string[]; confirmation: string }`
  - `export interface HubSweepReceipt { pending: string | null; since: string | null; audit: string | null }`
  - `export function previewHubSweep(): Promise<HttpReply<HubSweepPreviewData>>`
  - `export function sendHubSweep(confirmation: string): Promise<HttpReply<null>>`
  - `export function parseHubSweepReceipt(output: readonly string[]): HubSweepReceipt`
  - 末尾再加一行 `import { mockPreviewHubSweep, mockSendHubSweep } from './mock/hub-sweep';`（照 T101 把 mock 的 import 放在文件末尾的写法）。
- hub-logic.ts 追加（纯函数；对 ../../api 只 import type；不碰 DOM、不引计时器；连注释里都不许出现「重新读取」与联网词）：
  - `export function hubSweepHead12(head: string | null): string`（40 位末端取前 12 位；null 写「—」）
  - `export function hubSweepPreviewRows(preview: HubSweepPreview): { label: string; value: string }[]`（第 4 节的六行，逐字）
  - `export function hubSweepDisabled(preview: HubSweepPreview): boolean`（running 或 pending 为真时为真）
  - `export function hubSweepDoneLine(receipt: HubSweepReceipt): string`（第 4 节的已标好行，逐字）
- 新文件 desktop/web/src/mock/hub-sweep.ts 导出两个东西：`mockPreviewHubSweep(): Promise<HttpReply<HubSweepPreviewData>>` 与 `mockSendHubSweep(confirmation: string): Promise<HttpReply<null>>`。对 ../api 只 import type；不用计时器；不引 JSON；情景从 `import { writeScenario } from './writes';` 读。
- 新文件 desktop/web/src/writes/HubSweepDialog.tsx 导出两个东西：
  - `export function HubSweepDialog({ onClose }: { onClose: () => void })`
  - `export function HubSweepAction()` —— 页头入口：一枚按钮加打开状态；对话框关掉后按钮回到未打开态。
  它自己 import './hub-sweep-dialog.css'；运行时从 '../api' 引 previewHubSweep、sendHubSweep、parseHubSweepReceipt，从 '../pages/readonly1/hub-logic' 引第 1 节的四个纯函数，从 '../components' 引 Button 与 Dialog；类型用 type 引入。
- 新文件 desktop/web/src/writes/hub-sweep-dialog.css：类名统一 hsp- 前缀（hsp-dialog、hsp-rows、hsp-row、hsp-label、hsp-value、hsp-notes、hsp-error、hsp-done）；只用 --tt-* 令牌；不写十六进制颜色与颜色函数；不出现 transparent / none / inherit / currentcolor；除 0 与 1px 外的 px 字面量所在行带 /* 出处注释 */。
- HubStatusPage.tsx 从 '../writes/HubSweepDialog' 运行时引 HubSweepAction（见 Scope）。

### 2. api.ts 的数据层（逐条）
- previewHubSweep() 真实分支：`client.post<unknown>('/api/v1/preview', { action: 'hub.sweep', args: {} }, PREVIEW_TIMEOUT_SECONDS)`。正文顶层只有 action 与 args，args 是空对象。映射：取 body.data.preview.preview、body.data.preview.notes、body.data.confirmation；状态码不是 200、ok 为假、data 为 null、preview 形状不合、confirmation 不是字符串时，data 置 null（照 previewHubBudget 的写法）。notes 不是数组时给空数组，数组里非字符串的丢掉。夹具分支：mockPreviewHubSweep()。
- 预览守卫（宽容，不因一个字段被遮就判整份不合格）：head 是字符串或 null（字符串 '<redacted>' 按未知处理，当 null）；running 与 pending 必须是布尔（不是布尔即整份不合格，data 为 null）；last 是 null 或对象；对象里 head 与 at 是字符串或 null（'<redacted>' 当 null），exit 是数字或 null（'<redacted>' 当 null），passed 是布尔或 null（'<redacted>' 当 null），flaky 必须是数组（逐条取字符串，不是字符串的丢掉；不是数组时给空数组），gates 是数字或 null（'<redacted>' 当 null）。
- sendHubSweep(confirmation) 真实分支：`client.post<null>('/api/v1/hub/sweep', { confirmation }, WRITE_TIMEOUT_SECONDS)`。正文逐字只有 { confirmation }（多一个键会被服务当成 args 里的未知键 → 400）。夹具分支：mockSendHubSweep(confirmation)。
- parseHubSweepReceipt(output)：把 output 各行用换行拼起来再 JSON.parse；取 pending（字符串或 null）、since（字符串或 null）、audit（字符串或 null）；解析不出、不是对象或字段类型不对时，对应项为 null（三项都可能是 null）。

### 3. 夹具（src/mock/hub-sweep.ts，按 ?write= 情景分档）
- 预览（成功档）：preview = { head: '1111111111111111111111111111111111111111', last: { head: '2222222222222222222222222222222222222222', at: '2026-12-05T02:00:00Z', exit: 0, passed: true, flaky: [], gates: 102 }, running: false, pending: false }，notes 是空数组，confirmation 是固定串 'cf-hub-sweep-0123456789abcdefghijklmnopqrst'（43 位）。
- 预览（'preview-busy' 档 = 待跑）：pending 为 true，其余与成功档相同，notes 是一行「已有一份站主回归待跑（末端 111111111111）：supervisor 会起它，不用再标（这时确认会被拒绝）」。
- 预览（'hub-running' 档 = 正在跑）：running 为 true，其余与成功档相同，notes 是一行「站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起（这时确认会被拒绝）」。
- 确认（成功档）：200、ok 真、data 为 null、output 是内核真实 JSON 的多行：JSON.stringify({ pending: '1111111111111111111111111111111111111111', since: '2026-12-05T02:00:00Z', audit: 'aud-0123456789abcdef0123456789abcdef', notes: [] }, null, 2).split('\n')。
- 确认（'exit3' 档）：409、exit_code 3、messages 一行「ERROR: 站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起」。
- 确认（'stale' 档）：409、exit_code 4、messages 一行「ERROR: 站主回归的标记、末端或在跑的回归 在预览之后变了：什么也没写，重新预览」。
- 确认（'expired' 档）：409、exit_code 为 null、messages 一行「ERROR: 确认号无效、已过期或已用过：请重新预览」。
- 预览失败档：'preview-fail' 档给 200、ok 假、data 为 null、messages 一行「ERROR: 预览不合格」；'busy' 档给 503、messages 一行「ERROR: 服务繁忙，请稍后重试」。
- 「没跑过」（last 为 null）这一档不在夹具里另设情景名（不改 SCENARIOS），由真实模式替身与纯函数用例覆盖。

### 4. 界面文案（逐字，实现时照抄）
- 页头按钮：可见文字「跑站主回归…」；variant secondary、size sm；不设 aria-label（可访问名就是可见文字），也不以「查看 」开头。
- 对话框标题：「跑站主回归」。
- 预览中：一行「预览中…」。
- 预览六行（dl，顺序与文字逐字）：
  1. 标签「当前末端」，值是 hubSweepHead12(preview.head)（12 位；null 写「—」），值用等宽字体类 tt-num。
  2. 标签「上次回归」，值：last 为 null 写「还没跑过」；否则 last.at 是字符串时写 hubClock(last.at)（本地时间 MM-DD HH:mm），last.at 为 null 时写「—」。
  3. 标签「结论」，值：last 为 null 写「—」；否则 passed 为 true 且 flaky 非空写「通过（一过性 N 条）」（N 是 flaky 的条数），passed 为 true 且 flaky 为空写「通过」，passed 为 false 写「没过（退出 N）」（N 是 last.exit，为 null 时写「—」），passed 为 null 写「—」。
  4. 标签「上次末端」，值：last 为 null 写「—」；否则 hubSweepHead12(last.head)。
  5. 标签「门禁份数」，值：last 为 null 写「—」；否则 last.gates 为 null 写「—」，否则写「N 份」。
  6. 标签「在跑或待跑」，值：running 为真写「正在跑」；否则 pending 为真写「待跑」；否则写「没有」。
- notes：预览的 notes 逐条列在列表里，原样显示。
- 已标好（hubSweepDoneLine）：pending 与 audit 都有时写「已标好站主回归（末端 <pending 的前 12 位>）：supervisor 下一轮起回归，审计 <audit>」；只有 pending 时写「已标好站主回归（末端 <12 位>）：supervisor 下一轮起回归」；只有 audit 时写「已标好站主回归：supervisor 下一轮起回归，审计 <audit>」；都没有时写「已标好站主回归：supervisor 下一轮起回归」。
- 退出 4：显示「预览之后站主回归的标记或末端变了，请重新预览」（照 T087/T088 的 stale 写法），并清掉预览。
- 退出 3：逐字显示内核 messages 原文，不追加任何后缀（内核原文自带下一步；hubBudgetBusy 的触发词是「正在办」，站主回归的两句原文不含它，所以实际不会补「稍后再试」）。
- 确认号失效（409 且 exit_code 不是数字）：逐字显示内核 messages 原文，并清掉预览。
- 其余非 200 或 ok 为假：逐字显示内核 messages 原文；messages 为空时写「预览没有成功，内核没有给出原因，请重新预览」。
- Promise 被拒：写「结果未知，请重新预览核对」。
- 对话框按钮（footer）：预览成功且还没标好时给一枚 primary「确认标记」与一枚 secondary「重新预览」；预览失败（预览为空）时只给一枚 secondary「重新预览」；已标好时只给一枚 secondary「关闭」。
- 不加次级说明标签：预览只有那六行、notes 与错误块三样；已标好只有那一行。

### 5. 对话框流程（HubSweepDialog）
- 打开时自动预览一次（照 T101 的写法：对话框没有要填的东西，不需要单独的 [预览] 钮）；预览请求在跑时显示「预览中…」。
- 预览成功：显示第 4 节的六行与 notes，footer 出现「确认标记」。
- [确认标记] 的禁用条件（以预览为准）：preview.running 或 preview.pending 为真时禁用；busy 不为 none 时禁用。禁用理由由内核的 notes 说明，界面不自己判断。
- 点 [确认标记]：发一次 POST /api/v1/hub/sweep，正文只有 { confirmation }；请求在跑时按钮禁用、对话框不可关。
- 确认成功（200 且 ok 真）：用 parseHubSweepReceipt(reply.body.output) 解析回执，显示第 4 节的已标好行，footer 变成 [关闭]；不重读页面（HubStatusData 里没有站主回归的信息），也不清掉别的状态。
- 确认失败：409 且 exit_code 4 → 显示 stale 那句并清掉预览；409 且 exit_code 3 → 显示内核原文并清掉预览；409 且 exit_code 不是数字 → 显示内核原文并清掉预览；其余非 200 或 ok 假 → 显示内核原文（空则「预览没有成功…」）并清掉预览；Promise 被拒 → 显示「结果未知，请重新预览核对」并清掉预览。五种都清掉预览（预览已作废，footer 只剩 [重新预览]）。
- [重新预览]：清掉错误与已标好的状态，重新发一次预览（拿到新的确认号）。
- 关框：onClose()；关框后焦点回到页头那枚按钮（Dialog 的 useOverlayFocus 负责，不用另写）。

### 6. 页头接线（HubStatusPage.tsx）
- 加一个 import 与一个 `actions={<HubSweepAction />}` 属性；children、title、load、isEmpty、空态 title 一字不动；去掉注释后不出现 description。
- 页头按钮在 loading、data、empty、error 四态下都看得见（PageFrame 的页头在四态下都渲染）；按钮本身任何时候都可点（四态都可点，禁用的落点是对话框里的 [确认标记]）。

### 7. 界面规则（AGENTS.md「涉及 UI」两条）
- 不加不必要的次级标签与说明：预览只有六行 dl、notes 与错误块；已标好只有一行。
- 保留代码层的无障碍名称：页头按钮的可访问名是可见文字「跑站主回归…」；对话框由 Dialog 组件负责 role=dialog 与 aria-modal。

### 8. 并发、取消与状态变化
- 不适用（没有作业、没有轮询、没有计时器）：本片只有一次预览与一次确认两个请求。
- busy 为 'none' | 'preview' | 'send' 三态；busy 不为 none 时对话框 dismissible={false}、按钮禁用，不发第二个请求（同一个对话框不重复发预览或确认）。
- 标好之后不重读页面；关框不触发任何请求。

### 9. 兼容性（本片不许破的钉住面，逐条）
1. t072 S08：HubStatusPage.tsx 去掉注释后不出现 description；页面仍含 PageFrame、title="七端与信箱"、load={getHubStatus}、空态 title 与 hub-StatusView。
2. t072/t073/t079/t085/t087 S06：HubStatusPage 的 children 逐字不动；isEmpty 仍是模块级标识符；页面仍从 './readonly1/hub-StatusView' 引入视图。
3. t087 S02/S09、t088：api.ts 文件头「14 个读函数」不动；既有导出一个不少、既有签名不改；不许 export async function；export type WriteAction 不加 hub.sweep；src/mock 的 JSON 仍恰 14 份（本片新夹具是 .ts）；src/pages 顶层仍恰 10 个 *Page.tsx（本片不加页面文件）；desktop/web/package.json 的依赖与锁文件一个字节没动；mock/writes.ts 的 WriteScenario 仍恰 27 个。
4. t101：本片不推翻 T101 的任何断言 —— 不动 api.ts 的文件头与既有导出、不动 export type JobKind 六项、不动 JobView.kind 与 toJobView 的 cast、不动 JobCard 的两张标签表、不动 src/mock/jobs.ts、不动 hub-StatusView.tsx、不动 T101 的五份用例与四个新文件；api.ts 与 hub-logic.ts 都只在 T101 那一节之后追加。
5. t010/t011/t072/t073/t079/t085/t087/t088/t090/t101 对整个 src 的禁用扫描：网络词（fetch / XMLHttpRequest / EventSource / WebSocket）、注入词、井号接十六进制、颜色函数、role="status"、内联 style，对本片新文件同样适用，连注释里也不许出现。
6. t032：PageFrame.tsx 与 App 等文件不许改（本片只用它现有的 actions 属性）。
7. t090/t101/t102：hub-TurnsPanel.tsx、hub-turns-panel.test.tsx、tests/test_gate_t090_baseline.py、hub-LettersDrawer.tsx、hub-InboxDrawer.tsx、hub-styles.css、page-hub-status.test.tsx 一个字不改。
8. 前端过渡用例 desktop/web/tests/page-app.test.tsx:91 与 readonly2-app.test.tsx:106 不推翻，也不进允许修改范围（它们数的是别处的写入口）。
9. 本片不推旧门禁一代：没有 gate_compat，执行端不改任何 tests/test_gate_*_baseline.py。

## Steps
1. 读本合同 Repository facts 点名的文件（desktop/web/src/api.ts、src/pages/readonly1/hub-logic.ts、src/pages/HubStatusPage.tsx、src/shell/PageFrame.tsx、src/components/Dialog.tsx、src/components/Button.tsx、src/writes/HubBudgetDialog.tsx、src/writes/HubRecheckDialog.tsx、src/writes/hub-budget-dialog.css、src/mock/hub-budget.ts、src/mock/hub-recheck.ts、src/mock/writes.ts、desktop/web/package.json），确认签名与形状与本合同时一致；不一致就停下并报告，不要照抄本文的行号。
2. desktop/web/src/api.ts：按第 1、2 节在文件末尾追加 sweep 段（三个接口 + 三个函数 + 一行 mock 的 import），复用模块里既有的 recheckRecord 与 recheckText；既有内容一字不改。
3. desktop/web/src/pages/readonly1/hub-logic.ts：把末尾那一行 import type 加上 HubSweepPreview 与 HubSweepReceipt，再在末尾追加第 1 节的四个纯函数（第 4 节的逐字文案）；既有导出一字不改。
4. 新建 desktop/web/src/mock/hub-sweep.ts（第 1、3 节：两个导出、按 ?write= 的五档预览与四档确认、不用计时器、只 import type、不引 JSON）。
5. 新建 desktop/web/src/writes/HubSweepDialog.tsx 与 desktop/web/src/writes/hub-sweep-dialog.css（第 4、5、7 节：打开即预览、六行、notes、[确认标记] 按预览禁用、已标好、409 的四档、被拒、footer 三态、页头入口组件；css 只用令牌、hsp- 前缀）。
6. desktop/web/src/pages/HubStatusPage.tsx：加 import 与 `actions={<HubSweepAction />}` 两处，其余一字不改。
7. 新建四份用例：desktop/web/tests/hub-sweep-api.test.ts（真实模式注入假 live client：预览 URL 与正文、正文只有 {confirmation}、时限 30 与 90、映射、守卫的反例、409 与 200 ok 假的透传、回执解析；夹具模式：五档预览与四档确认）、hub-sweep-logic.test.ts（第 1、4 节的纯函数逐值，含 last 为 null、flaky 非空、passed 为 null 的分支）、hub-sweep-dialog.test.tsx（夹具模式三步走通、待跑与正在跑时 [确认标记] 禁用、notes 原文；真实模式：成功、409 退出 3、409 退出 4、409 确认号失效、200 ok 假、Promise 被拒）、page-hub-sweep.test.tsx（页级：四态的 .tt-page__actions 里都有这枚按钮、从页头走通预览与确认与已标好、关框后焦点回到按钮）。每份不少于 3 条 it(；不用 skip / only / todo。
8. 运行 Validation commands 中与改动相关的检查（V01–V04），记录命令与结果；写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S02 是必需的：内核的 fresh 检查树里没有 node_modules，desktop/web 的 npm test / typecheck / build 缺了它结构性必红。装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。S01 是为了 R01 里会跑 ts 侧探针的门禁（t097 等）也有依赖可用。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。G01 在基线树上应当失败（门禁文件由门禁端写好、内核做成基准提交），这是它「基线应失败」的含义；候选树上必须退出 0 并输出「\d+ passed」。基线检查记录由内核提供，执行端不重跑整套门禁。

- V01（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0
- V04（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/hub-sweep-api.test.ts tests/hub-sweep-logic.test.ts tests/hub-sweep-dialog.test.tsx tests/page-hub-sweep.test.tsx` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t103_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py tests/test_gate_t097_baseline.py tests/test_gate_t098_baseline.py tests/test_gate_t099_baseline.py tests/test_gate_t100_baseline.py tests/test_gate_t101_baseline.py tests/test_gate_t102_baseline.py -q` · cwd：仓库根 · 超时：6060s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：七端与信箱页页头有一枚「跑站主回归…」按钮，loading、data、empty、error 四态的 .tt-page__actions 里都看得见；证据：V04、G01；目的：入口在页头，不依赖任务行。
- D02：点开自动预览，预览逐字显示六行（当前末端、上次回归、结论、上次末端、门禁份数、在跑或待跑）与 notes；证据：V04、G01；目的：能不能标由内核说，界面不自己判。
- D03：预览请求逐字是 POST /api/v1/preview、正文只有 action 与 args、args 是空对象、时限 30 秒；确认请求逐字是 POST /api/v1/hub/sweep、正文只有 {confirmation}、时限 90 秒；证据：V04；目的：多一个键就 400。
- D04：预览说正在跑或待跑时 [确认标记] 禁用，页头按钮本身不按预览禁用（四态都可点）；证据：V04；目的：禁用的落点由站主的原话与实现成本定：每次载入页面都起一次 dry-run 会白发确认号。
- D05：确认成功后显示「已标好站主回归（末端 …）：supervisor 下一轮起回归，审计 aud-…」，回执解析不出时降级到「supervisor 下一轮起回归」为止；不重读页面；证据：V04；目的：HubStatusData 里没有站主回归的信息，重读也看不到。
- D06：409 的四档各有说法：退出 4 是「预览之后站主回归的标记或末端变了，请重新预览」、退出 3 是内核原文、确认号失效是内核原文、200 但 ok 假是内核原文；Promise 被拒是「结果未知，请重新预览核对」；五种都清掉预览；证据：V04；目的：409 的几档下一步不同，不能靠猜。
- D07：夹具模式与真实模式都有用例（真实模式含 409 退出 3、409 退出 4、409 确认号失效与 Promise 被拒）；四份新用例各不少于 3 条、不用 skip / only / todo；证据：V01、V04；目的：两条路都站得住。
- D08：api.ts 新增三个接口与三个函数，全部 export function；文件头「14 个读函数」、既有导出、WriteAction、JobKind 一字不动；hub-logic.ts 新增四个纯函数、既有导出一字不改；证据：V02、R01、G01；目的：不推翻既有常设断言。
- D09：HubStatusPage 只多一个 import 与一个 actions 属性；children、title、load、isEmpty、空态 title 一字不动；去掉注释后不出现 description；证据：R01、G01、scope；目的：t072/t073/t079/t085/t087 的页面记号照旧成立。
- D10：新夹具只用 .ts、src/mock 的 JSON 仍 14 份、src/pages 顶层 *Page.tsx 仍 10 个、WriteScenario 仍 27 个、依赖与锁文件一个字节没动；证据：R01、scope；目的：不扩散约定。
- D11：新 CSS 只用设计令牌、hsp- 前缀、无十六进制与颜色函数；证据：G01、R01、review；目的：样式不合规会被门禁打回。
- D12：desktop/web 全量用例、typecheck、build 通过；证据：V01、V02、V03；目的：这一片自己站得住。
- D13：所有修改都在允许集合内；证据：scope。
- D14：没有删除、跳过或弱化既有测试；没有改任何 tests/test_gate_*_baseline.py；证据：review、scope。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 api.ts 末尾不是 T101 那一节、hub-logic.ts 末尾不是那行 import type、HubStatusPage 的 children 与本合同时不一致、内核的预览四项与回执三项与本合同时不一致）。
- 必须修改允许范围之外的文件才能继续（例如要改 PageFrame.tsx、hub-StatusView.tsx、mock/writes.ts、jobs/**、components/**、hub-styles.css、page-hub-status.test.tsx、desktop/web/package.json、任何 tests/test_gate_*_baseline.py）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（3600 秒）：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 4
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 14400
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：读代码与事实核对 20 分钟；api.ts 与 hub-logic.ts 25 分钟；夹具 20 分钟；对话框与 css 40 分钟；页头接线 10 分钟；四份用例 55 分钟；跑检查 25 分钟；最终报告 10 分钟；合计约 205 分钟（单次 attempt 上限 3600 秒）
- 说明：这三个上限是 t103-desktop-hub-sweep-ui 各版本的累计上限（调度器跨版本累计）；本版之前已用掉 0 次 attempt、0 秒；本版至少留 2 次 attempt 与 2 倍以上单次时限；R01 那条回归门禁检查自身的超时上限是 6060 秒，不是 attempt 时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D14，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置；不碰 tests/test_gate_t103_*.py，也不碰任何别的 tests/test_gate_*_baseline.py。
- 不删除、跳过或弱化测试来获得通过；既有测试一律不动。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
