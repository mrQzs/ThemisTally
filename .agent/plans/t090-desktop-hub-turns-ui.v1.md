# TASK: t090-desktop-hub-turns-ui

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 641d90af5e22a6119cf61da2e5d5b2538c08c285
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
在 desktop/web 的七端与信箱页，主任务抽屉正文顶部加一枚 [信件]/[回合] 切换：默认 [信件]（现有信件视图一字不改），切到 [回合] 时才读一次 getHubTurns(task, 200)，把这个主任务的回合以三态（读取中 / 出错带内核报错原文与 [重试] / 空）、一行合计、truncated 提示和一张八列只读表格呈现；切回再切来不重读，换任务时复位。

## Non-goals
- 不改信件视图的内容与行为：desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx 一个字不改；不改抽屉的打开方式与既有焦点行为（关抽屉后焦点仍回到任务号按钮）。
- 不改视图的声明与页面的 children（t087 S05/S06 两条逐字断言一条都不推翻）；不引入 getTurns 之类的新参数；不改 HubStatusPage.tsx。
- 不做筛选、排序切换、导出、图表；不做轮询；不做站主真窗口冒烟（仓库外）。
- 不改服务、内核、scripts/、ts/；不加依赖；不加 *Page.tsx（仍恰好 10 个）；不加 JSON 夹具（src/mock 的 JSON 仍恰好 14 份）；不新造 mock 机制。
- 不改 desktop/web/src/api.ts、desktop/web/src/mock/**、desktop/web/src/components/**、desktop/web/src/pages/readonly1/hub-logic.ts。
- 不改既有前端用例（desktop/web/tests/page-hub-status.test.tsx 只加用例；既有用例的断言与标题一个字不改）。

## Repository facts
（基线 e172f21efd7df23174a9291e6d344a104192ceab。合同端只读核实，没有跑任何检查；基线检查由内核在执行前跑过。行号是本基线上的。）

一、T089 落地的读取层（desktop/web/src/api.ts）
- 读取函数逐字：export function getHubTurns(task: string, last?: number): Promise<Envelope<HubTurnsData>>。last 是可选参数（规划报告写的是 getHubTurns(task, last)，此处以基线为准）。
- 类型逐字：export interface HubTurn（23 个键）、export interface HubTurnsTotals（turns、seconds、cost_usd、cost_turns、exec_attempts、exec_seconds）、export interface HubTurnsData（schema_version、task、turns、totals、truncated）。
- HubTurn 的可空性：turn_id 是 string；agent 是 string（不可空）；seconds 是 number；session_key、started_at、finished_at、exit_code、output_ok、timed_out、violations、deliver_refusals、cost_usd、prompt_tokens、cache_read_tokens、output_tokens、adapter、model_requested、models、binding_profile、effort_requested、effort_mapped、effort_effective、quizs_fallback 都是可空。
- output_ok 由 output_error 推出，旧记录没有 output_error 时是 null（与规划一致）；violations 是条数、可空。

二、桩模式与夹具（desktop/web/src/api.ts、src/mock/hub-turns.ts、src/mock/scenario.ts）
- 桩模式走 read()：?mock= 的 loading/error 先于情景；empty 交 EMPTY_HUB_TURNS（turns 空、totals 全 0）；其余交夹具。
- 关键差异（与规划假设不同）：桩模式里 last 给了数就交 HUB_TURNS_TRUNCATED（truncated: true、两行：exec-step 超时那行与协调人那行；totals 仍数全部五个回合）；不给 last 才交 HUB_TURNS_DATA（五行）。本片固定读 load(task, 200)，所以页面级用例在 ?mock=data 下看到的是那份「截断」夹具：两行 + 「只显示最后 200 个回合」，而合计行仍按 totals 数五个回合。
- 夹具五行覆盖：规划（cost 0.5、有 token）、合同（cost null、token 有值、effort_effective null）、门禁（exit_code 1、output_ok false、violations 1、token 三项皆 null）、执行（timed_out true、exit_code null、adapter 与 model_requested 皆 null）、协调人（session_key 只有 T072、agent womovie-c8）。
- ?mock= 的五个取值：data（缺省）、offline、loading、error、empty。

三、前端现状
- hub-logic.ts：hubStageName(stage: string): string 与 hubLetterName(who: string | null): string 已导出；hubClock 是模块内私有函数、没有导出。新逻辑文件自己写时刻格式化，不改 hub-logic.ts。
- readonly2/logs-hub-metrics-logic.ts：minutesText(seconds: number): string、costText(cost: number | null): string、totalCostText(cost: number | null, costTurns: number, turns: number): string、countText(value: number | null): string 都在，可以直接引。
- 组件库 SegmentedControl：props 是 options、value、onChange、aria-label；渲染 role=radiogroup，段是 button role=radio + aria-checked + roving tabindex（选中段 tabIndex 0、其余 -1）。收件箱抽屉的现成写法：aria-label 逐字「收件箱范围」。
- 组件库 Table：columns 里 numeric: true 的列，表头与单元格都带 tt-num（右对齐）；aria-label 必填；rows 换新数组且焦点还在表内时，会把焦点挪到当前行。
- 组件库 Drawer：页头只有 h2.tt-drawer__title 与关闭钮；useOverlayFocus 打开时把焦点给框内第一个不是页头关闭钮的可聚焦元素，关闭时把焦点还给打开前的元素；getFocusable 只过滤元素自己带 hidden 的，包裹层带 hidden 时它里面的按钮仍算可聚焦 → 切换必须放在抽屉正文第一位才能拿到初始焦点。
- 视图 hub-StatusView.tsx：声明逐字是 export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> })；抽屉那段是 <Drawer open onClose={closeLetters} title={…}><HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} /></Drawer>；useCallback 有 6 个；只 import ./hub-styles.css；对 ../../api 只 import type；不出现 style={{、dangerouslySetInnerHTML、role="status"。
- 页面 HubStatusPage.tsx 的 children 逐字是 {(data, reload) => <HubStatusView data={data} getLetters={getHubLetters} getInbox={getHubInbox} reload={reload} />}。
- 前端用例 desktop/web/tests/page-hub-status.test.tsx：现有 28 条 it（t087 的 18 条基线标题 + T088 加的 5 条 + 页面 3 条 + 导航 1 条）；既有用例逐字比较 .tt-drawer__title 的文字并数抽屉里的 li（4 个）→ 切换不能进页头，回合表用 table/tr/td、不用 li。

四、门禁钉住面（都在本基线上核过）
- t087 S05（tests/test_gate_t087_baseline.py:784）：视图声明逐字；对 ../../api 只 import type；只 import ./hub-styles.css；不出现 style={{、dangerouslySetInnerHTML、role="status"；useCallback 不少于 5 个。
- t087 S06（:894）：页面 children 逐字。
- t087 S07（:914）：page-hub-status.test.tsx 的既有标题一条不许删或改名；用例数只加不删；四份用例都不许 skip/only/todo。
- t087 S08（:945）：desktop/web/src 下（src/live 除外）任何文件都不出现整词 fetch、XMLHttpRequest、EventSource、WebSocket；hub-logic.ts 与本片新文件按子串扫（fetch、EventSource、WebSocket、XMLHttpRequest、innerHTML、eval( 连注释里都不行）。
- t087 S09（:969）：src/mock 的 JSON 仍恰好 14 份；src/pages 顶层仍恰好 10 个 *Page.tsx；依赖仍是基线那 11 样。
- t073 S06/S07/S09：hub-LettersDrawer.tsx 的 props 逐字与四态文案；视图要含 <HubLettersDrawer key= 与 load={getLetters}；hub-styles.css 由视图引入。
- t079 S08/S09/S10：「站主收件箱」按钮紧跟未读段；hub-styles.css 只用令牌，px 要带注释。
- t072 S07/S08、t084、t085：既有片段一条不许推翻（视图与 hub-logic.ts 只加不改）。
- 样式口径（t087 的 _css_problems）：注释之外不写十六进制颜色与颜色函数；颜色属性取 --tt-* 令牌；除 0 与 1px 外的 px 字面量所在行要带 /* 出处注释 */。

五、基线检查
内核在基线上跑过门禁与前端全量。本片新增的门禁 tests/test_gate_t090_baseline.py 由门禁端写，在基线上应当失败（它断言的是本片新增的行为）。执行端不必在动手前再跑一遍整套测试。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/tests/page-hub-status.test.tsx
- allowed_new_files:
  - desktop/web/src/pages/readonly1/hub-turns-logic.ts
  - desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx
  - desktop/web/tests/hub-turns-logic.test.ts
  - desktop/web/tests/hub-turns-panel.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t090_*.py
  - scripts/**
  - ts/**
  - desktop/web/src/live/**
  - desktop/web/src/api.ts
  - desktop/web/src/components/**
  - desktop/web/src/mock/**
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/tests/live-api.test.ts
  - desktop/web/tests/hub-letters-drawer.test.tsx
  - desktop/web/tests/hub-inbox-drawer.test.tsx
  - desktop/web/tests/api-hub-turns.test.ts
  - desktop/web/package.json
  - desktop/web/package-lock.json
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的文案逐字写死，实现时照抄。方括号 [信件]、[回合]、[重试] 只是标记，按钮文字不带方括号。）

### 1. 文件与导出
- 新文件 desktop/web/src/pages/readonly1/hub-turns-logic.ts：只放纯函数；对 ../../api 只 import type；不碰 DOM、不引计时器；不引样式表；连注释都不出现禁用词（fetch、EventSource、WebSocket、XMLHttpRequest、innerHTML、eval( 这些子串）。
- 新文件 desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx：导出三样——export type HubTurnsReader、export function HubTurnsPanel(…)、export function HubTurnsSwitch(…)。
- 接线按站主拍板的 Z 方案：hub-TurnsPanel.tsx 是**唯一**在运行时从 ../../api 引 getHubTurns 的文件（import { getHubTurns } from '../../api';，其余类型用 type 引入）；其余新文件与视图、页面仍然对 ../../api 只 import type。这条例外只对 hub-TurnsPanel.tsx 生效，不许扩大成普遍写法（先例是 tasks/tab-Events.tsx 引 followFile）。
- 视图的声明与页面的 children 一个字不改（t087 S05/S06）。

### 2. 纯函数（desktop/web/src/pages/readonly1/hub-turns-logic.ts，签名逐字）
- export const HUB_TURNS_LAST = 200;
- export function hubTurnStage(sessionKey: string | null): string
- export function hubTurnTime(startedAt: string | null): string
- export function hubTurnOutcome(turn: HubTurn): string
- export function hubTurnCost(costUsd: number | null): string
- export function hubTurnTokens(turn: HubTurn): { label: string; value: string }[] | null
- export function hubTurnCarrier(turn: HubTurn): string
- export function hubTurnsSummary(totals: HubTurnsTotals): { turns: string; minutes: string; cost: string; attempts: string }
- export function hubTurnsTruncatedNote(truncated: boolean): string
- 复用：阶段名用 ./hub-logic 的 hubStageName，岗位名用 ./hub-logic 的 hubLetterName；分钟、花费、合计花费、计数用 ../readonly2/logs-hub-metrics-logic 的 minutesText、costText、totalCostText、countText（不要把它们的算法抄一份）。
- 时刻格式自己写：MM-DD HH:mm 的本地时刻（两位补零），解析不了或为 null 时按第 3 条给的值。

### 3. 八列的逐列写法（表头逐字、顺序照此：阶段、岗位、开始、用时（分钟）、结局、花费、token、载体）
- 阶段（按 session_key 判，不按 agent 判）：session_key 是 null 写「—」；合 ^(T[0-9]{3,6})(?:-(.+))?$ 的，没有阶段后缀写「协调」，有后缀写 hubStageName(后缀)（未知后缀原样）；不匹配的写 session_key 原文。
- 岗位：hubLetterName(turn.agent)；名册外的工人名原样（agent 类型是 string，不会是 null）。
- 开始：hubTurnTime(turn.started_at)；null 写「—」；解析不了写内核原文。
- 用时（分钟）：minutesText(turn.seconds)（秒换分钟、一位小数、整数部分千分位，例如 12.3）。
- 结局（按先后判断，只命中一条）：
  1. timed_out 是 true 写「超时」；
  2. output_ok 是 true 写「交上」；
  3. output_ok 是 false 写「没交上（退出 N）」（exit_code 是 null 时只写「没交上」）；
  4. output_ok 是 null（旧记录没有 output_error）写「未记」。
  之后：violations 是 number 且大于 0 时，在后面接「 · 越权 N」（N 用 countText）；超时与越权同时出现时照接（超时后面接越权）。
- 花费：costText(turn.cost_usd)（例如 $0.42；null 写「未回报」）。
- token：prompt_tokens、cache_read_tokens、output_tokens 三项都是 null 时写「未回报」；否则三项都给，标签逐字「读」「缓存」「出」，值用 countText（null 的那项 countText 自己写「未回报」），整格渲染成「读 X · 缓存 Y · 出 Z」，三个数字各包一层 tt-num。
- 载体：adapter 与 model_requested 去掉 null 后用「 · 」连；effort_effective 不是 null 时在后面接「 · 档位 {effort_effective}」；三项都是 null 时写「—」。models 数组不显示。
- 行序：按内核给的顺序显示（旧到新，最新的在最下面），不另排序。

### 4. 合计行、truncated 提示与表格
- 合计行逐字：{回合数} 个回合 · {分钟} 分钟 · {花费} · 执行端 {attempt 数} 个 attempt。其中回合数 = countText(totals.turns)、分钟 = minutesText(totals.seconds)、花费 = totalCostText(totals.cost_usd, totals.cost_turns, totals.turns)、attempt 数 = countText(totals.exec_attempts)；四个数各包一层 tt-num（花费那一项整段包住，照 desktop/web/src/pages/readonly2/logs-HubMetrics.tsx:148-151 的写法）。
- totalCostText 的三种情形：全部回报只写 $X.XX；部分回报紧接「（N 个回合回报了花费）」（中间不加空格）；全部未回报写「花费未回报」。
- 合计行用 totals（不是显示出来的行数）；有回合时才显示合计行。
- truncated 为真时，合计行下面一行逐字「只显示最后 200 个回合」（类名 .hub-turns__note）。这个 200 就是本片请求的上限（常量 HUB_TURNS_LAST），文案里直接写 200，不做插值，便于逐字核对。
- 表格用组件库的 Table；aria-label 逐字「{任务号} 的回合」（例如「T072 的回合」）；表头是组件库自带的 th scope=col；用时（分钟）与花费两列是 numeric 列（表头与单元格自动带 tt-num）。

### 5. 回合面板（HubTurnsPanel）
- 签名：export function HubTurnsPanel({ task, load = getHubTurns }: { task: string; load?: HubTurnsReader })。load 是组件自己的注入点：不给就用缺省的 getHubTurns（运行时从 ../../api 引）；组件用例注入自己的读取函数。
- 读取：挂载时读一次 load(task, HUB_TURNS_LAST)，即 load(task, 200)；只认最后一次请求；卸载后不写状态（照 hub-LettersDrawer.tsx:71-88 的 alive 写法）。
- 三态：
  - 读取中：一行逐字「正在读取…」（类名 .hub-turns__hint）；
  - 出错：标题逐字「没能读到回合」，下面一个 pre 放内核报错原文（env.messages 逐行、用换行连；连接中断时为空），再一枚组件库 Button（variant secondary、size sm）文案逐字「重试」；
  - 空（读到了但 turns 是空数组）：一行逐字「这个主任务还没有回合」（类名 .hub-turns__hint）。
- 读到回合后：先合计行（有 truncated 再加那一行提示），然后是八列表格。
- 不写 role="status"、不用 dangerouslySetInnerHTML、不用内联 style。

### 6. 切换（HubTurnsSwitch）
- 签名：export function HubTurnsSwitch({ task, load, children }: { task: string; load?: HubTurnsReader; children: ReactNode })；load 透传给回合面板（不传就用缺省）。
- 切换用组件库的 SegmentedControl（照收件箱抽屉的写法）：options 是 [{value: 'letters', label: '信件'}, {value: 'turns', label: '回合'}]，受控（value + onChange），aria-label 逐字「信件与回合」。选中语义由组件库给（role=radiogroup，段是 button role=radio 加 aria-checked），不自己写 aria-pressed。
- 默认是 [信件]；[信件] 那一段是 children（也就是视图里那个 <HubLettersDrawer key={openTask} … load={getLetters} />），一个字不改。
- 两个区各用一个不带 class 的 <div hidden={…}> 包住：信件区 hidden={view !== 'letters'}，回合区 hidden={view !== 'turns'}。CSS 不给这两个包裹层写 display（写了 hidden 就失效；src 里没有全局 [hidden] 规则，靠浏览器默认样式生效）。
- 回合面板第一次选中 [回合] 才挂载（挂载后一直留着，只切 hidden）→ 切回 [信件] 再切来不重读；[重试] 才重读。
- 切换容器由视图给 key={openTask}：换主任务时整个容器重挂，视图复位到 [信件]。
- 切换放在抽屉正文最上面 → 打开抽屉时 Drawer 的初始焦点落在 [信件] 段上（框内第一个不是页头关闭钮的可聚焦元素）；关抽屉后焦点照旧回到任务号按钮（视图的 closeLetters 不动）。

### 7. 接线（hub-StatusView.tsx）
- 声明逐字不改；页面 children 逐字不改；对 ../../api 仍然只 import type；仍然只 import ./hub-styles.css；useCallback 的个数不减（现有 6 个，不少于 5）。
- 从 ./hub-TurnsPanel 引 HubTurnsSwitch。抽屉那段改成：
  <Drawer open onClose={closeLetters} title={openTitle === null ? openTask : `${openTask} ${openTitle}`}>
    <HubTurnsSwitch key={openTask} task={openTask}>
      <HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} />
    </HubTurnsSwitch>
  </Drawer>
  （<HubLettersDrawer key=… load={getLetters} /> 这一行逐字保留在视图源码里，t073 S07 要看它。）
- 不改任务号按钮、不改 .hub-task-ops、不改成功那一行、不改任何既有文案。

### 8. 样式（hub-styles.css）
- 加八个类：.hub-turns-switch（切换容器，纵向排列）、.hub-turns（回合面板根）、.hub-turns__hint（读取中与空态那一行）、.hub-turns__error、.hub-turns__error-title、.hub-turns__error-msg（出错三件，照 .hub-letters__error 那一组的写法）、.hub-turns__summary（合计行）、.hub-turns__note（truncated 提示）。
- 颜色一律取 --tt-* 令牌，尺寸取 --tt-space-*；不写十六进制颜色与颜色函数；除 0 与 1px 外的 px 字面量所在行带 /* 出处注释 */。
- 不给 hidden 包裹层写 display 规则；不改 .tt-drawer__head 等组件库的样式。

### 9. 用例
- 新建 desktop/web/tests/hub-turns-logic.test.ts：第 2、3、4 条的纯函数逐值钉住——阶段（null、无后缀写「协调」、有后缀写阶段中文名、未知后缀原样、不匹配的原文）、岗位（岗位中文名、名册外原样）、开始（null 写「—」、解析不了写原文、正常值形如 12-01 01:00）、用时、结局四种（交上 / 没交上（退出 3）/ 没交上（exit_code 为 null）/ 未记 / 超时 / 超时带越权）、花费（$0.42 与「未回报」）、token（三项皆 null 写「未回报」、有值的逐项千分位）、载体（adapter · model_requested、档位后缀、三项皆 null 写「—」）、合计行三种花费情形、truncated 提示。
- 新建 desktop/web/tests/hub-turns-panel.test.tsx（组件自己的注入点，不新造 mock 机制）：
  ①默认 [信件] 不发读取请求；切到 [回合] 读一次且参数是 (task, 200)；切回 [信件] 再切 [回合] 仍然只读一次；
  ②换任务（容器 key 变）复位到 [信件]，且不自动读；
  ③三态：读取中逐字「正在读取…」；出错逐字「没能读到回合」+ 内核报错原文 + [重试]，点 [重试] 再读一次；空逐字「这个主任务还没有回合」；
  ④读取只认最后一次、卸载后不写状态（挂载后立刻卸载，不报错、不写状态）；
  ⑤合计行逐字、truncated 时逐字「只显示最后 200 个回合」；
  ⑥八列表头逐字与逐列取值（null、没交上、超时、越权、协调人回合写「协调」、名册外工人原样）、表格 aria-label 逐字「T072 的回合」、数字在 tt-num 里；
  ⑦切换用组件库语义：role=radiogroup、段是 role=radio 且 aria-checked 逐字 true/false。
  注入的 load 必须是稳定引用（模块级常量或 useMemo 出来的），否则面板的 useEffect 依赖会变、变成反复重读。
- 改 desktop/web/tests/page-hub-status.test.tsx（只加不删）：既有用例一条不删、不改名、不弱化（现有 28 条）；至少加一条页面级用例：点任务号打开抽屉 → 切到 [回合] → 看到表（aria-label 逐字「T072 的回合」）、看到合计行与「只显示最后 200 个回合」（页面级走 ?mock= 夹具：桩模式给的是截断那份，两行；合计行按 totals 数五个回合）→ 关抽屉后焦点回到任务号按钮。
- 新用例不用 skip、only、todo；不新增 mock 机制，不改 T089 的夹具。

### 10. 兼容性（本片不许破的钉住面）
- t087 S05、S06、S07、S08、S09；t073 S06/S07/S09；t079 S08/S09/S10；t072 S07/S08；t084、t085 的既有片段：一条都不推翻。
- 视图声明逐字、页面 children 逐字；视图对 ../../api 只 import type、只 import ./hub-styles.css；不出现 style={{、dangerouslySetInnerHTML、role="status"；useCallback 不少于 5 个。
- hub-LettersDrawer.tsx 一个字不改：props 逐字 { task, title, load }，四态文案（正在读取…、没能读到信件、这个主任务还没有信、重试）照旧。
- desktop/web/src 下（src/live 除外）不出现整词 fetch、XMLHttpRequest、EventSource、WebSocket；本片两份新文件连子串都不出现（fetch、EventSource、WebSocket、XMLHttpRequest、innerHTML、eval(），注释里也不行。
- src/mock 的 JSON 仍恰好 14 份；src/pages 顶层仍恰好 10 个 *Page.tsx；不新增依赖。
- page-hub-status.test.tsx 既有 28 条标题都在；既有 render(<HubStatusView …>) 调用不用改（本片不改视图的 props）。
- 组件库 Drawer 与 .tt-drawer__head 样式不改。

### 11. 待站主裁定
无。接线方式（Z）、用例测法、规格细节都已在上面写死，没有悬空假设。

## Steps
1. 读 Repository facts 里点名的文件（desktop/web/src/api.ts、src/mock/hub-turns.ts、src/mock/scenario.ts、src/pages/readonly1/hub-logic.ts、src/pages/readonly2/logs-hub-metrics-logic.ts、src/components/SegmentedControl.tsx、src/components/Table.tsx、src/components/Drawer.tsx、src/components/overlay/useOverlayFocus.ts、src/components/overlay/focusable.ts、src/pages/readonly1/hub-StatusView.tsx、src/pages/readonly1/hub-styles.css、src/pages/readonly1/hub-InboxDrawer.tsx、desktop/web/tests/page-hub-status.test.tsx、tests/test_gate_t087_baseline.py、tests/test_gate_t073_baseline.py），确认符号与本合同时一致；不一致就停下并报告，不要照抄本文的行号。
2. 按第 2 条写 desktop/web/src/pages/readonly1/hub-turns-logic.ts（纯函数，只 import type）。
3. 按第 3、4、5、6 条写 desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx（HubTurnsReader、HubTurnsPanel、HubTurnsSwitch；唯一在运行时引../../api 的新文件）。
4. 按第 7 条改 desktop/web/src/pages/readonly1/hub-StatusView.tsx（只加切换容器，信件那一行逐字保留）。
5. 按第 8 条在 desktop/web/src/pages/readonly1/hub-styles.css 加八个类的规则（只用设计令牌）。
6. 按第 9 条写两份新用例，并给 desktop/web/tests/page-hub-status.test.tsx 加页面级用例（只加不删）。
7. 运行 Validation commands 中与改动相关的检查，记录命令与结果。
8. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t090_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py -q` · cwd：仓库根 · 超时：5280s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`tsc --noEmit`
- V03（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/hub-turns-logic.test.ts tests/hub-turns-panel.test.tsx tests/page-hub-status.test.tsx` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`

## Definition of done
- D01：抽屉正文顶部有 [信件]/[回合] 两段切换，默认 [信件]，选中语义来自组件库的 SegmentedControl（role=radiogroup + 段 role=radio + aria-checked）；切换的 aria-label 逐字「信件与回合」；证据：V03、V01；目的：读屏也知道这两个段是二选一。
- D02：默认不发回合读取请求；切到 [回合] 读一次且参数是 (task, 200)；切回再切来不重读；[重试] 才重读；换任务时复位到 [信件]；证据：V03；目的：不白读一次，也不让用户以为已经是最新的。
- D03：三态齐全：读取中逐字「正在读取…」；出错逐字「没能读到回合」+ 内核报错原文 + 一枚 [重试]；空逐字「这个主任务还没有回合」；证据：V03；目的：读不到与没有是两回事，说得清是哪一种。
- D04：读取只认最后一次请求，卸载后不写状态；证据：V03；目的：慢响应不会盖掉新数据，也不会在关抽屉后写坏状态。
- D05：八列表头与取值逐字（阶段、岗位、开始、用时（分钟）、结局、花费、token、载体），含 null、没交上、超时、越权、协调人回合（按 session_key 判，写「协调」）、名册外工人（岗位原样）；表格 aria-label 逐字「{任务号} 的回合」，表头是 th scope=col；证据：V03；目的：每一列都能对上内核那一行的字段。
- D06：合计行逐字「{回合数} 个回合 · {分钟} 分钟 · {花费} · 执行端 {attempt 数} 个 attempt」，三种花费情形（全回报 / 部分回报带「（N 个回合回报了花费）」/ 「花费未回报」）都对；数字一律包 tt-num；证据：V03；目的：合计与 config hub turns 的数一致。
- D07：truncated 为真时合计行下面逐字「只显示最后 200 个回合」；证据：V03；目的：知道看到的是最后一段而不是全部。
- D08：视图声明与页面 children 一个字未改；视图对 ../../api 仍然只 import type、只 import ./hub-styles.css；只有 hub-TurnsPanel.tsx 在运行时引 ../../api 的 getHubTurns；证据：R01、G01、review；目的：不推翻 t087 的两条常设断言，也不把运行时引 api 变成普遍写法。
- D09：hub-LettersDrawer.tsx 一个字没改；信箱的 [全部/未读] 切换、抽屉页头与既有焦点行为照旧（打开抽屉初始焦点落在 [信件] 段，关抽屉后焦点回到任务号按钮）；证据：V03、V01；目的：既有抽屉行为不因本片变样。
- D10：新样式只用 --tt-* 令牌，注释之外不写十六进制颜色与颜色函数，除 0 与 1px 外的 px 所在行带 /* 出处注释 */；hidden 包裹层没有 display 规则；证据：R01、G01；目的：与既有页面同一套样式，hidden 仍然生效。
- D11：desktop/web/src 下（src/live 除外）没有整词 fetch、XMLHttpRequest、EventSource、WebSocket，本片两份新文件连子串都没有；证据：R01；目的：界面上不出现网络接口名。
- D12：src/mock 的 JSON 仍恰好 14 份；src/pages 顶层仍恰好 10 个 *Page.tsx；没有新依赖；api.ts、hub-logic.ts、components/ 一个字没改；证据：R01、scope；目的：不推翻既有门禁钉住的东西。
- D13：前端全量用例与 tsc 过；新用例没有 skip/only/todo；page-hub-status.test.tsx 既有 28 条一条不删不改名；证据：V01、V02、V03、review；目的：这一片自己站得住，也不弱化既有测试。
- D14：所有修改都在允许集合内；证据：scope。
- D15：没有删除、跳过或弱化既有测试；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 api.ts 的 getHubTurns 签名或 HubTurn 的字段与本文不一致、桩模式给的夹具不是本文写的那份）。
- 必须修改允许范围之外的文件才能继续（例如要改 api.ts、src/mock/**、components/**、hub-LettersDrawer.tsx、hub-logic.ts、HubStatusPage.tsx、既有前端用例的断言，或 tests/test_gate_t090_*.py）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（3600 秒）：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 10800
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与事实核对 10 分钟；纯函数 15 分钟；面板与切换 25 分钟；视图与样式 10 分钟；用例 25 分钟；跑检查 15 分钟；最终报告 5 分钟；合计约 105 分钟（单次 attempt 上限 3600 秒）
- 说明：这两个上限是 t090-desktop-hub-turns-ui 各版本的累计上限（调度器跨版本累计）；本任务已用掉 0 次 attempt、0 秒；R01 那条回归门禁检查自身的超时上限是 5280 秒，不是 attempt 时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D15，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261201T035411120905Z-owner-cad8be：

> 站主：选 Z。门禁一条不动，新的回合面板在运行时从 ../../api 引 getHubTurns。
>
> 理由：
> - 这和 T087 的停止对话框是同一个做法：视图对 ../../api 只引类型，真正发请求的是独立的组件文件；
> - W 要改写 T087 刚落地的两条常设断言，换来的只是接线方式统一，不值；
> - 回合面板的用例照 T087 对话框用例的测法，走浏览器夹具模式或组件自己的注入点，合同端照基线里的实际写法定，不另造一套 mock。
>
> 其余照规划。合同端照旧等 T089 结项、内核把基线挪到新末端再开工。
