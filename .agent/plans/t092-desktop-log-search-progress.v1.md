# TASK: t092-desktop-log-search-progress

<!-- 片 A（路线图 A6 的第一步）：日志检索的进度卡与 [取消]。片 B（跳到命中行）属 T093，不在本合同。 -->

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 4df92bbeed84b6332197b6437ec4680728747691
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
日志与用量页的检索在真实模式（装进应用、连本机服务）下有进度与取消：提交后表单与结果区之间出现进度卡（逐字「检索中…」与「已用 N 秒」，N 是客户端计时的整数秒）；服务已建出检索作业时，卡上出现 [取消] 按钮（逐字「取消」）：点它发 POST /api/v1/jobs/<id>/cancel（正文 {}、时限 30 秒），服务回 200 时作废本次请求、面板复位、结果区显示逐字「已取消」；回 409（作业已经结束）或拿不到回应时照常等检索结果，不报错、不弹错误块。

## Non-goals
- 片 B 不在本合同（站主 2026-12-02 裁定，排在 T092之后）：不动 tasks-route.ts、TextViewer.tsx、tab-Files.tsx，不让命中条目可点，不改地址参数（file/line）。
- 不改 t010 PROBE_LOGS 的「结果条目不可点（Q4）」那条断言，也不改 t010 的过渡断言 test_transitional_app_probe_states_fixture_values_and_write_entries：两条都归 T093，本合同一个字不改（见「兼容性」）。
- 不做卸载时自动取消、不做被顶替作业的自动取消、不做并行检索、不做检索历史。
- 不改检索语义（关键词、范围、上限）、不改结果分组的展示、不改内核与 scripts/、不改 ts/packages（服务端的取消路由已经够用）、不加依赖、不改 desktop/shell。
- 不改 api.ts、jobs/**、mock/**、logs-logic.ts、logs-LogsView.tsx、LogsPage.tsx、live/**（只按本合同的写法从 ../../live/mode 引 liveClient）。

## Repository facts
以下事实都在本回合的工作目录里逐条读过（行号按基线 4714b449）。

### 入口与调用关系
- `desktop/web/src/pages/readonly2/common-readers.ts`：`:121–131` 是 `export function searchLogs(q: string, task: string | null, max: number): Promise<Envelope<SearchData>>` 的真实分支（`liveClient()` 不为 null 时建 search 作业，201 之后 `pollJob`（`:92–118`）每 1000 毫秒查一次，终态交回信封）；夹具分支与其余部分一字不动。模块当前**恰好两个 export 语句**（`export { getHistoryEntry, getPlugin } from '../../api';` 与 `export function searchLogs(`）。
- `desktop/web/src/pages/readonly2/logs-SearchPanel.tsx`：`:11` 是 `export type SearchLogsReader = (q: string, task: string | null, max: number) => Promise<Envelope<SearchData>>`；`:29` 是 `export function SearchPanel({ usage, searchLogs }: ...)`；`:43–75` 是 onSubmit（reqRef 只认最后一次请求、mountedRef 管卸载）；`:78–107` 是渲染（表单 + `<SearchResults state={state} />`）。
- `desktop/web/src/pages/readonly2/logs-SearchResults.tsx`：`:7–10` 是 `SearchState`（idle / error / ok）；`:38–99` 是结果区（出错块里有一个 pre）。
- `desktop/web/src/pages/readonly2/logs-LogsView.tsx:12` 的 prop 名是 `searchLogs`；`desktop/web/src/pages/LogsPage.tsx:15` 把真实的 `searchLogs` 传给 LogsView。
- `desktop/web/src/live/mode.ts`：`:25–31` `liveClient()` —— 注入过就返回注入的，否则只有 themis-live-real 构建才非 null（vitest 与 dev server 都是 null）；`:33–35` `setLiveClientForTests(client | null | undefined)`。`LiveClient`（`:11–21`）有 `postRaw<T>(path, body, timeoutSeconds): Promise<{ status: number; body: T }>`。
- 既有取消写法：`desktop/web/src/pages/readonly2/secrets-entry.ts:116–120` —— `client.postRaw('/api/v1/jobs/' + encodeURIComponent(jobId) + '/cancel', {}, 30)`（经 liveClient 直接 postRaw，不走 api.ts；readonly2 对 api.ts 只许 import type）。
- 服务端：`ts/packages/ui/src/jobroutes.ts:293–301` 取消路由是 POST `^/api/v1/jobs/([^/]+)/cancel`，正文必须是 JSON 对象；`:96–103` cancelJob —— 不在表里 404、已终态 409（作业已经结束）、否则 abort 之后等子进程树结束，回 200 与八键作业对象。作业对象**没有进度字段**（`ts/packages/ui/src/jobs.ts:138`），所以进度卡显示「检索中…」加客户端计时的已用秒数。

### 工具链与锁文件
- 前端在 `desktop/web/`：`package.json` 的 `test` = `vitest run`（vitest 2.1.8、typescript 5.6.3、jsdom 25.0.1、@testing-library/react 16.1.0），锁文件 `desktop/web/package-lock.json`（本片一个字不改）；`npm run typecheck` = `tsc --noEmit`。
- 门禁在仓库根用 pytest 跑（`python -m pytest tests/test_gate_tNNN_baseline.py -q`）。

### 门禁钉住面（逐条搜过）
- `tests/test_gate_t059_baseline.py`：S01（`:256–264`）要求 common-readers.ts **恰好两个 export 语句**（转出 + searchLogs），且真实分支写法钉死（postRaw/getRaw、encodeURIComponent(String(、setTimeout 链、1000、四个终态与四句固定文案），**该文件里不许出现 setInterval**；S02（`:296–307`）要求夹具分支与七个 helper 逐字不动；探针里「不传第 4 个参数时 postRaw 恰好一次」（`expect(log.postRaw.length).toBe(1)`）。
- `tests/test_gate_t010_baseline.py` PROBE_LOGS：`:2011` 与 `:2017` 断言 searchLogs 的实参逐字是三个（`['logs[_ ]cat', null, 50]` / `['logs[_ ]cat', 't-two', 7]`）；`:2022` 读取中 [检索] 的行为（aria-busy、disabled、逐字「正在检索…」、tt-spin）；`:2086` 取面板里**第一个 pre** 当出错块；`:2142–2149` 是「结果条目不可点（Q4）」（a 的个数 0、[role=button]/[tabindex] 0、button 1）——属 T093；`:3216–3240` 是过渡断言 ——属 T093。
- `tests/test_gate_t078_baseline.py` S09（`:421–443`）：`logs-SearchPanel.tsx` 里 `aria-keyshortcuts=` **恰好一个**（[取消] 按钮不许再加）。
- `tests/test_gate_t084_baseline.py:845`：LogsView 的 prop 名是 `searchLogs`（不改）。
- `desktop/web/tests/readonly2-static.test.ts`：readonly2 源码不出现 role=status、scrollIntoView、matchMedia、ResizeObserver、IntersectionObserver；**内联 style 只许出现在 logs-UsagePanel.tsx**；对 api.ts 只 import type；夹具与页面结构规则照旧。
- `desktop/web/tests/readonly2-logs.test.tsx`：`:156` 那条「提交：参数是（检索词、任务或 null、数字上限）」同样逐字断言三个实参；`:238–251`「分组顺序、N 处、path:line；结果条目不可点」断言 `a, [role="button"], [tabindex]` 个数 0、`button` 个数 1（该处属片 B 的改动范围在 :238–251，片 A 不动它）。

### 规划假设的核实结论
- H1 成立：setInterval 只在 common-readers.ts 里被禁（t059 S01）；针对 logs-SearchPanel.tsx 的门禁（t010 / t078 / readonly2-static）都不禁 setInterval，也不禁 aria-current（aria-current 属片 B，本片不用）。
- H5 成立：`desktop/web/tests/logs-search-strictmode.test.tsx` 现有用例只断言 reader 调用一次与结果落到结果区；本片的计时器与句柄回调都挂在同一次提交上，StrictMode 把挂载效应跑两遍不改变行为。执行端在新测试文件里补一条 StrictMode 用例钉住。
- H2 / H3 / H4 属片 B；本片不动 tasks-route.ts、TextViewer.tsx、tab-Files.tsx，这三个文件的钉住面不受影响。

### 基线检查
合同端只读、没有 shell，没有跑 npm 与 pytest；上面的结论都是逐文件只读核对得出的。合同检查在基线上的结果由内核在执行之前跑过（基线检查记录）：本片门禁基准（门禁端稍后交付、内核做成基线提交，见 G01）在基线上应当失败（断言失败，不是收集失败），既有门禁基准照旧通过。**执行端不必在动手前再跑一遍整套测试**，直接按 Steps 实现，最后跑 Validation commands。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/readonly2/common-readers.ts
  - desktop/web/src/pages/readonly2/logs-SearchPanel.tsx
  - desktop/web/src/pages/readonly2/logs-SearchResults.tsx
  - desktop/web/src/pages/readonly2/logs-styles.css
  - desktop/web/tests/live-readers.test.ts
  - desktop/web/tests/readonly2-logs.test.tsx
- allowed_new_files:
  - desktop/web/tests/logs-search-progress.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t092_*.py
  - tests/test_gate_t010_baseline.py
  - tests/test_gate_t059_baseline.py
  - tests/test_gate_0*.py
  - ts/packages/**
  - scripts/**
  - desktop/shell/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 作业句柄怎样交给界面（写死，不许自选）
- `searchLogs` 的第 4 个参数可选：`onJob?: (job: SearchJob) => void`；`SearchJob` 的形状是 `{ cancel: () => Promise<boolean> }`。
- `SearchJob` 类型在 **`desktop/web/src/pages/readonly2/logs-SearchPanel.tsx` 里导出**（`export type SearchJob = { cancel: () => Promise<boolean> };`）；`common-readers.ts` 只用 `import type { SearchJob } from './logs-SearchPanel';` 引入（类型导入，编译后擦除，没有运行时循环）。common-readers.ts **仍恰好两个 export 语句**（转出 + searchLogs），不新增任何 export、不导出 helper。
- `SearchLogsReader`（logs-SearchPanel.tsx）同步加上可选的第 4 个参数：`(q: string, task: string | null, max: number, onJob?: (job: SearchJob) => void) => Promise<Envelope<SearchData>>`。
- 真实分支里，`searchLogs` 拿到 201 之后**恰好调一次** `onJob({ cancel })`（句柄里只有 cancel，不给裸作业号）；建作业不是 201 时不调 onJob；夹具分支永远不调 onJob。
- `cancel` 是**已绑定作业号的闭包**：`client.postRaw<unknown>('/api/v1/jobs/' + encodeURIComponent(String(id)) + '/cancel', {}, 30)` —— 路径这样拼（id走 encodeURIComponent(String(id))），正文恰好 `{}`（服务端要求 JSON 对象），时限 30 秒（照 secrets-entry.ts:116–120 的写法经 liveClient 直接 postRaw，不走 api.ts）。**200 兑现 true，其余状态码兑现 false，拿不到回应时 reject（不吞、不改写成 false）**。
- **不传第 4 个参数时全程不发取消**：读取函数不发任何 cancel 请求（t059 的探针断言 postRaw 恰好一次，照旧成立）。
-轮询不因取消而改：取消成功后，下一次查询看到 cancelled 照常收尾；面板已经按 reqRef 作废本次请求，那个迟到的结果不显示。

### 面板什么时候把第 4 个参数传出去（写死）
- 面板只在**真实模式**下传第 4 个参数，判据是 `liveClient() !== null`（与 common-readers.ts 真实分支同一个信号）：真实模式才可能建作业、才可能回调 onJob；夹具与离线模式（liveClient() 为 null）照旧**只传三个参数**。
- 这样 t010 的「参数是（检索词、任务或 null、数字上限）」（`:2011` / `:2017`）与包内 `readonly2-logs.test.tsx` 同名断言一个字不用改，本片也不需要改任何旧门禁。
- 副作用（明写出来，验收时按这个判）：夹具模式下面板永远拿不到句柄，因此**夹具模式没有 [取消] 按钮**；真实模式里 [取消] 只在服务建出作业（onJob 被调用）之后出现。

### 进度卡（写死）
- 位置：表单与结果区之间（在 `.r2-search` 里，`<form>` 之后、`<SearchResults>` 之前）。类名：卡 `r2-search__progress`，文字 `r2-search__progress-text`，秒数 `r2-search__progress-time`。
- 只在检索进行中（pending 为真）时出现；检索结束（成功、失败、取消）与组件卸载时消失。
- 文案逐字：「检索中…」与「已用 N 秒」（N 是整数，从 0 起；逐字形态是「已用 0 秒」「已用 1 秒」……，N 与秒之间有一个半角空格）。
- 计时是**客户端计时**：从提交那一刻起算，每1000 毫秒刷新一次（`setInterval` + `Date.now()`，秒数是 `Math.floor((Date.now() - t0) / 1000)`）；结束或卸载时 `clearInterval` 清掉计时器（卸载后不再写状态、也不再涨秒数）。
- 进度卡里**不许有 `pre`**（t010 :2086 取面板里第一个 pre 当出错块）、不许 `role="status"`、不许 scrollIntoView / matchMedia / ResizeObserver / IntersectionObserver、不许内联 style、不许十六进制色与颜色函数、不许网络整词。

### [取消] 按钮（写死）
- 文字逐字「取消」；`variant="secondary"`、`size="sm"`；用 components 的 Button。
- 只在**拿到作业句柄**（onJob 被调用过）且仍在检索中时出现；点击后按钮进入 loading，文字逐字「正在取消…」（aria-busy 由 Button 自己给）。
- 点击后调 `job.cancel()`：
  - **兑现 true**（服务回 200）：作废本次请求（reqRef 加一，迟到的检索结果不显示）、pending复位、[检索] 按钮恢复（不再是 loading、逐字「检索」）、清计时器、句柄清空、结果区切到「已取消」态。
  - **兑现 false**（服务回 409「作业已经结束」等非 200）：按钮退出 loading、句柄保留、**照常等检索结果**：不显示错误块、不显示「已取消」、进度卡照旧（秒数继续走）。
  - **reject**（拿不到回应）：与兑现 false 同样处理 —— 退出 loading、照常等结果，不抛错到界面、不显示错误块。
- [取消] 按钮**不许**加 `aria-keyshortcuts`（t078 S09：logs-SearchPanel.tsx 里 aria-keyshortcuts= 恰好一个，是检索框那个）。

### 结果区的「已取消」态（写死）
- `SearchState` 增加一个成员 `{ kind: 'cancelled' }`（logs-SearchResults.tsx）。
- 渲染形状与 error 态同形：结果头（逐字「结果」）下面一行逐字「已取消」。**没有 pre、没有按钮、不显示固定的说明行 NOTE、不显示命中分组**。

### 正常输入 / 边界输入 / 错误与重试
- 正常输入：检索词合法、最多条数合法 → 调读取函数 → 进度卡出现 → 结果区显示结果或错误块（既有行为照旧）。
- 边界输入：检索词为空或最多条数非法 → 不调读取函数、不出现进度卡（既有行为照旧）。
- 错误与重试：读取函数兑现 ok 为假 → 既有的错误块（命令、退出码、messages 在 pre 里）照旧；读取函数 reject → 既有行为照旧（面板清 pending、不写结果）。取消请求的 reject 不进错误块（见上）。

### 并发、取消与状态变化
- 一次提交对应一个 reqRef 计数（既有 reqRef 语义照旧）：后到的旧回应不覆盖新结果（t010 那条照旧成立）。
- 取消成功时 reqRef 加一 —— 被取消的那次请求的迟到结果（服务侧作业会到 cancelled，读取层交回固定文案的报错信封）因此被丢弃，界面只显示「已取消」，不显示「ERROR: 检索作业已取消」。
- 新提交开始时：上一次的句柄清空、秒数归零、计时器重开；**不自动取消**上一次的作业（不做被顶替的作业自动取消）。
- 卸载时：清计时器、不再写状态、不自动取消（不做卸载自动取消）；卸载后到达的回应不抛错（既有行为照旧）。
- 假计时器下不许留下悬挂计时器：卸载或检索结束后 `vi.getTimerCount()` 为 0。

### 兼容性
- **本片不推翻任何旧门禁断言，也不推旧门禁一代**：没有 gate_compat 条目。
- 照旧成立、逐条点名：t059 S01（common-readers.ts 恰好两个 export 语句）、t059 S02（夹具分支与七个 helper 逐字不动）、t059 探针（不传第 4 个参数时 postRaw 恰好一次；轮询节奏与四句固定文案照旧）、t010 PROBE_LOGS 各条（三参实参、读取中 [检索]、第一个 pre 是出错块、结果条目不可点：结果区仍无链接、无可聚焦元素，页签里仍只有 [检索] 一个按钮）、t078 S09（aria-keyshortcuts 恰好一个）、t084（LogsView 的 prop 名 searchLogs）、readonly2-static（role=status 等禁字、内联 style 只在 logs-UsagePanel.tsx、对 api.ts 只 import type）、包内 readonly2-logs.test.tsx 与 logs-search-strictmode.test.tsx 的既有断言。
- 属 T093、本合同不改（逐条标注）：① `tests/test_gate_t010_baseline.py` PROBE_LOGS 的 `it('结果条目不可点（Q4）…')`（`:2142–2149`）—— 片 A 不让命中可点，这条照旧（a 的个数仍为 0、button 仍为 1）；② `tests/test_gate_t010_baseline.py::test_transitional_app_probe_states_fixture_values_and_write_entries`（`:3216–3240`）；③ `desktop/web/tests/readonly2-logs.test.tsx:238–251`（结果条目可点那部分属片 B 的步骤 9）。
- 既有测试不许删除、跳过或弱化；本片对包内测试只做**新增**用例（不改既有断言的期望值）。

## Steps
1. 读 Repository facts 里的文件（common-readers.ts、logs-SearchPanel.tsx、logs-SearchResults.tsx、logs-LogsView.tsx、LogsPage.tsx、live/mode.ts、secrets-entry.ts、ts/packages/ui/src/jobroutes.ts、desktop/web/package.json），确认签名与本基线一致；不一致就停下并报告（不要自己改事实）。
2. **`desktop/web/src/pages/readonly2/common-readers.ts`**：加 `import type { SearchJob } from './logs-SearchPanel';`（类型导入，编译后擦除）；把 `searchLogs` 的签名改成 `(q: string, task: string | null, max: number, onJob?: (job: SearchJob) => void)`；在真实分支里，201 之后、取到 id 之后**恰好调一次** `onJob({ cancel })`，cancel 闭包按 Behavior contract 的写法（路径 encodeURIComponent(String(id))、正文 {}、时限 30；200 兑现 true、其余状态兑现 false、拿不到回应 reject）。**夹具分支、七个 helper、pollJob、四个终态与四句固定文案、轮询节奏一个字不动**；模块仍恰好两个 export 语句；文件里不许出现 setInterval、四个网络整词、FORBIDDEN_WORDS/CALLS、井号十六进制、颜色函数名加括号、BAD_ENTRY_FRAGMENTS；文件头注释与真实分支那行注释按新行为改写（不要再写「全程不取消」这种现在不成立的句子）。
3. **`desktop/web/src/pages/readonly2/logs-SearchPanel.tsx`**：导出 `export type SearchJob = { cancel: () => Promise<boolean> };`；`SearchLogsReader` 加上可选的第 4 个参数；面板加三样东西 —— 进度卡（类名与文案按 Behavior contract）、[取消] 按钮（secondary/sm、文案「取消」、loading 文案「正在取消…」）、已用秒数的客户端计时（提交起算、每秒刷新、结束与卸载清计时器）；按 Behavior contract 实现取消的三种结局（true / false / reject）与 reqRef 作废；**只有在 `liveClient() !== null` 时才把第 4 个参数传给读取函数**，否则照旧三参调用；从../../live/mode 引 liveClient（运行时引入，与 secrets-entry.ts 同一口径）；不新增 aria-keyshortcuts；不出现 role=status、scrollIntoView 等禁字、内联 style、网络整词。
4. **`desktop/web/src/pages/readonly2/logs-SearchResults.tsx`**：`SearchState` 加 `{ kind: 'cancelled' }`；渲染结果头（逐字「结果」）加一行逐字「已取消」；这一态没有 pre、没有按钮、不显示 NOTE；其余三态的渲染一个字不动。
5. **`desktop/web/src/pages/readonly2/logs-styles.css`**：加进度卡的样式（`.r2-search__progress` 与两个子元素的类），只用现有令牌（--tt-space-*、--tt-surface-*、--tt-border、--tt-radius-*、--tt-text-*、--tt-title-sm、--tt-mono-sm 等），不写十六进制色、不用颜色函数、不在 grid 里写裸的 1fr、不写内联尺寸以外的硬编码颜色；已有规则一个字不动。
6. **测试（三个文件，分工写死）**：
   - `desktop/web/tests/live-readers.test.ts`（读取层，假客户端 + 假计时器）：传 onJob 时 201 之后恰好调一次 onJob，句柄里的 cancel 发的请求逐字是 `{ path: '/api/v1/jobs/j1/cancel', body: {}, timeout: 30 }`；cancel 回 200 兑现 true；回 409 兑现 false；postRaw reject 时 cancel reject；不传 onJob 时 postRaw 恰好一次（既有断言照旧）。既有 describe 与既有断言不许改。
   - `desktop/web/tests/readonly2-logs.test.tsx`（面板交互）：用 `setLiveClientForTests` 注入一个假客户端（这样面板才传第 4 个参数），用完在自己的 afterEach 里 `setLiveClientForTests(undefined)` 复位；覆盖：起检索后进度卡出现（逐字「检索中…」「已用 0 秒」）、拿到句柄后出现 [取消]、点取消后按钮逐字「正在取消…」、cancel 兑现 true 后结果区逐字「已取消」且 [检索] 复位、cancel 兑现 false 与 reject 时照常等结果（结果到了照常显示、不显示「已取消」）。既有断言一个字不改。
   - `desktop/web/tests/logs-search-progress.test.tsx`（新增，假计时器 + StrictMode）：覆盖「已用 N 秒」逐秒递增（推进 1000 毫秒 → 逐字「已用 1 秒」）、检索结束与卸载后计时器归零（vi.getTimerCount() 为 0）、卸载后回应到达不抛错、StrictMode 下计时与句柄回调照旧。
   - 三个文件都不许 skip / only / todo。
7. 跑 Validation commands 里与改动相关的检查（顺序 V03 → V01 → V02 → G01 → R01；本 worktree 里若没有 node_modules，先跑 Setup 里的 npm ci）。R01 的墙钟可能逼近上限：可以分批跑（文件集合不许少，每批的 cwd 照旧是仓库根），但报告里要逐批列出结果并给出合并结论（全过才算 R01 过），不许漏跑任何文件、不许用 -x / --lf 代替。
8. 写执行报告；遇到合同未定义的行为，停下并报告，不要自己改合同。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。

- V01（必要）：`npm test -- tests/live-readers.test.ts tests/readonly2-logs.test.tsx tests/logs-search-progress.test.tsx --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：2400s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t092_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py -q` · cwd：仓库根 · 超时：5400s · 期望退出码：0 · 输出须匹配：`\d+ passed`

上面每条检查的「输出须匹配」为什么成立：前端那两条是 `npm test`（= `vitest run`，desktop/web 已装 vitest 2.1.8），vitest 2.x 成功时打印「Tests  N passed」；只跑指定文件的那一条另加「不得出现 No test files found」（vitest 找不到文件时会这么写，防止「0 个用例也是绿色」）。`--maxWorkers=4 --minWorkers=1` 两个一起给（vitest 2.1.8 只给 max 会 RangeError）。门禁与回归那两条用 pytest 的 `-q`，成功时最后一行是「N passed」。G01 的门禁基准文件由门禁端稍后写好、内核做成基线提交；基线上它应当失败（断言失败，不是收集失败），本片做完之后它必须通过。R01 里 t010 与 t059 会起 npm 流水线，墙钟可能逼近上限，可以分批跑但不许漏文件。

## Definition of done
- D01：读取层把已绑定作业号的取消句柄交给界面：`searchLogs(q, task, max, onJob?)` 的第 4 个参数可选，真实分支 201 之后恰好调一次 `onJob({ cancel })`；cancel 发的是 POST `/api/v1/jobs/<id>/cancel`（id 走 encodeURIComponent(String(id))）、正文恰好 `{}`、时限 30 秒；200 兑现 true、其余状态兑现 false、拿不到回应 reject；**不传第 4 个参数时全程不发取消**（postRaw 恰好一次）；模块仍恰好两个 export 语句、夹具分支与七个 helper 逐字不动；目的：取消要真的落在服务上那个作业（作业号不外泄），且不传回调的老调用方行为一字不变；证据：V01、G01、R01。
- D02：面板只在真实模式（liveClient() 不为 null）把第 4 个参数传给读取函数，夹具与离线模式照旧三参调用（t010 的三参实参断言与包内同名断言照旧成立）；目的：不推翻任何旧门禁断言，本片不需要推旧门禁一代；证据：V01、R01。
- D03：起检索后表单与结果区之间出现进度卡，逐字「检索中…」与「已用 0 秒」，客户端计时每秒刷新成「已用 N 秒」；检索结束与组件卸载时计时器清掉（卸载后不再涨秒数、不再写状态）；卡里没有 pre、没有 role=status、没有内联 style；目的：用户看得见检索在跑、跑了多久；证据：V01、G01。
- D04：拿到作业句柄且仍在检索时出现 [取消]（逐字「取消」、secondary/sm），点击后逐字「正在取消…」；兑现 true 时作废本次请求、面板复位（[检索] 恢复逐字「检索」）、结果区显示逐字「已取消」；兑现 false（409）或 reject 时照常等检索结果，不报错、不显示错误块；目的：能中止一次长时间的全量检索，且服务说「已经结束」时不假装取消成功；证据：V01、G01。
- D05：结果区新增「已取消」态（结果头 + 逐字「已取消」），没有 pre、没有按钮；命中条目仍不可点（结果区没有链接、没有可聚焦元素，页签里仍只有 [检索] 一个按钮）；目的：取消与失败、成功在界面上分得开，且不提前做片 B 的可点；证据：V01、R01。
- D06：钉住面照旧：t059 S01（common-readers.ts 恰好两个 export 语句）、t059 S02（夹具分支与七个 helper 逐字不动）、t059 探针（不传第 4 个参数时 postRaw 恰好一次、轮询节奏与四句固定文案）、t010 PROBE_LOGS 各条（三参实参、读取中 [检索]、第一个 pre 是出错块、结果条目不可点）、t078（logs-SearchPanel.tsx 里 aria-keyshortcuts 恰好一个）、t084（LogsView 的 prop 名 searchLogs）、readonly2-static（role=status 等禁字、内联 style 只在 logs-UsagePanel.tsx、对 api.ts 只 import type）；目的：这一片不许顺手改别的主任务钉住的面；证据：V01、V02、V03、R01。
- D07：所有修改都在允许集合内（可改 6 个文件、可增 1 个文件、可删 0 个），没有碰 forbidden_paths（本片门禁 tests/test_gate_t092_*.py、其余门禁基准、ts/packages/**、scripts/**、desktop/shell/**）、没有加依赖、锁文件没动；目的：这一片不许顺手改别的片的地盘；证据：scope。
- D08：没有删除、跳过或弱化既有测试；三个测试文件里新增的用例真测实现（假客户端记请求、假计时器推进），既有断言的期望值一个字没改；目的：过了检查不是目标，真正要保住的是取消这件事本身被测到；证据：review。
- D09：`npm run typecheck`、指定的三份前端测试、整套 `npm test`、本片门禁 G01 与回归 R01 全过；目的：新加的类型与状态机不许破坏别处；证据：V01、V02、V03、G01、R01。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 LiveClient 没有 postRaw、服务的取消路由换了路径或改正文要求、searchLogs 不再在 common-readers.ts、liveClient() 不再从 ../../live/mode 导出、日志页组件被改名或挪了位置），停下并报告实际形状，不要自己猜。
- 必须修改允许范围之外的文件才能继续（例如要动 api.ts、jobs/**、mock/**、logs-logic.ts、logs-LogsView.tsx、LogsPage.tsx、包内其它测试、任何门禁基准、package.json 与锁文件、ts/packages/**、scripts/**）。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如服务端取消路由回的不是 200/409，或作业对象多出进度字段而界面应当显示真实进度）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 达到单轮时限。

## Budget
- max_attempts_total: 3（按 task-id `t092-desktop-log-search-progress` 汇总，含返工版本；累计已用 0 次 → 本版留 3 次）
- max_wall_seconds_per_attempt: 14400
- max_wall_seconds_total: 43200（按 task-id 跨版本累计；累计已用 0 秒 → 剩余 43200 秒 ≥ 本版 2 × 14400 = 28800 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读源码与门禁 25 分钟；common-readers.ts 30 分钟；面板与结果区 45 分钟；样式 15 分钟；三份测试 90 分钟；必要检查（V03、V01、V02、G01、R01；R01 可分批，约 40–70 分钟）130 分钟；最终报告 15 分钟；总计约 350 分钟，单轮时限 14400 秒（240 分钟）——总量 43200 秒覆盖本版与两次返工。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D09，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261202T191346585415Z-owner-fe82f8：

> 站主：三件事的裁定。
>
> 1. **同意拆片**。T092 的合同只写片 A（规划的步骤 1–4：进度卡与 [取消]，searchLogs 可选第 4 个参数拿到已绑定作业号的 cancel()）。片 B（步骤 5–9：跳到命中行）站主另登记 T093，排在 T092 之后，任务书里会写明规划这次定下的做法（任务详情“全部文件”页签、TextViewer 加可选 targetLine、地址加 file/line）。
> 2. **t010 的过渡断言**（test_transitional_app_probe_states_fixture_values_and_write_entries，:3216–3240）：批准在 T093 的合同里处理，不在 T092。按用户 12-01 的测试规则：
>    - 优先照实改写成新的正确预期（例如可用链接或按钮的白名单加上命中的入口），保住它对“别的地方没有多出可点元素”的保护；
>    - 实在表达不了才退役，合同兼容性一节与 gate_compat 逐条列出原值 → 新值或“退役”及理由。
> 3. **PROBE_LOGS 的“结果条目不可点（Q4）”**那一条，同样归 T093 照实改；T092 片 A 不让命中可点，不动它。
