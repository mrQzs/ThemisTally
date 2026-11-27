# TASK: t084-desktop-usage-by-post-ui

<!-- 前端片合同（v3）。基线 841ef94abd（T080 结项后的末端）。服务那一半（GET /api/v1/hub/metrics 与 HUB_METRICS_ALLOW）已在基线里落地，本片只做界面那一半；本片不改服务、内核、scripts/ 与 ts/packages/。
     v3 相对 v2 的改动：①「Behavior contract / 并发、取消与状态变化」那句括号的参照从 logs-SearchPanel.tsx（有毛病的写法：只在清理时置 false）改成 PageFrame.tsx:69-74（挂载效应 setup 里先 mountedRef.current = true、清理里再置 false），并把该写法逐字钉死；②Steps 第 5 步里同一处指针一并同步改成 PageFrame.tsx:69-74；③Steps 第 12 步加一条 StrictMode 用例；④DoD 加 D12；⑤Budget 按已用 1 次 attempt、1610 秒重算。logs-SearchPanel.tsx:33-38 的同一毛病属本片范围外（该文件不在 allowed_modified_files 里），合同里记一笔建议另开一片。其余逐字内容与 v2 相同。 -->

## Identity
- plan_version: 3
- repository: themis-3.0
- base_sha: 0413785fd4f934c9d2e5905cd12c7acec9e61bdb
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
日志与用量页的「用量」页签在「按模型」之后多一节「七端各岗位」（只读）：这一节自己读一次 `GET /api/v1/hub/metrics` 的数据，给出合计行、「按岗位」表，以及默认收起、按钮写「按主任务 2 个」的「按主任务」表；读取中、出错（带 [重试]）与空态都有，这一节出错时上面的执行端卡与两张旧表照常显示。

## Non-goals
- 不改服务、内核、`scripts/`、`ts/packages/`：读路由 `api.hub.metrics.get` 与白名单 `HUB_METRICS_ALLOW` 已在基线里，本片一个字都不动。
- 不改 `logs usage` 既有部分（执行端卡、规划端卡、按 attempt 表、按模型表）的数据、DOM 与文案。
- 不做时间段筛选、图表、导出；不加依赖；不改 `desktop/web/package.json` 与 `desktop/web/package-lock.json`。
- 不在 `src/pages/` 顶层加 `*Page.tsx`（保持 10 个）、不在 `src/mock/` 加 JSON（保持 14 份）、不在 `src/pages/tasks/` 下加文件、不在 `src/pages/readonly2/` 下建子目录。
- 不碰 `tests/test_gate_t084_*.py`（本片门禁由门禁端写）。
- 不改 `desktop/web/src/pages/readonly2/logs-SearchPanel.tsx`：它 `:33-38` 的 `mountedRef` 写法有同一毛病（开发模式下检索不回结果），属本片范围外，建议另开一片修（见「兼容性」一节的备注）。
- 站主真窗口冒烟不在本片（合同外）。

## Repository facts
（全部在基线 841ef94abd 上逐条只读核对过；下面的行号是新基线的。）

- 服务读路由（已落地，本片只读它）：`ts/packages/ui/src/readroutes.ts:713-720` 是 `api.hub.metrics.get`——`method: "GET"`、`pattern: exact("/api/v1/hub/metrics")`；查询串非空（判定逐字是 `input.request.url.includes("?") || new URL(input.request.url).search !== ""`）在起子进程之前 `badParam("这条路由不收参数")`，否则 `jsonRoute(state, ["config","hub","metrics","--json"], at("api.hub.metrics.get", DEFAULT_TIMEOUT), input, HUB_METRICS_ALLOW)`；`DEFAULT_TIMEOUT = 30`（`:41`）。argv 表 `:129`，登记表 `:758`，读路由共 27 条（`:726`）。
- 白名单（已落地）：`ts/packages/ui/src/redaction.ts:494-520` 的 `HUB_METRICS_ALLOW` 恰 25 条路径（`schema_version` 1 条 + `agents.*` 9 条 + `tasks.*` 7 条 + `totals` 8 条）。四个校验器在 `:450-492`：
  - `agent`（`allowHubMetricsAgent`）：名册七个名字加 `站主` 原样通过；名册外的短名（`/^[a-z0-9-]{1,32}$/u` 且不像凭据）也原样通过（如 `helper-x`）；null 不通过。
  - `task`（复用 `allowHubLetterTaskId`）：`T` 加数字（可带阶段后缀）通过；`?` 不放行，会被换成 `<redacted>`。
  - `cost_usd`（`allowHubMetricsCost`）接 null；`seconds`/`exec_seconds`（`allowHubMetricsSeconds`）不接 null；`turns`/`cost_turns`/`exec_attempts`（`allowHubMetricsCount`）是非负整数；`deliver_refusals` 与三项 token 用 `allowNonNegativeInt`（接 null）。
- 字段形状（由白名单路径逐条确定）：`agents[]` 九项 `agent`/`turns`/`seconds`/`cost_usd`/`cost_turns`/`deliver_refusals`/`prompt_tokens`/`cache_read_tokens`/`output_tokens`；`tasks[]` 七项 `task`/`turns`/`seconds`/`cost_usd`/`cost_turns`/`exec_attempts`/`exec_seconds`；`totals` 八项 `turns`/`seconds`/`cost_usd`/`cost_turns`/`prompt_tokens`/`output_tokens`/`exec_attempts`/`exec_seconds`（没有 `deliver_refusals`、没有 `cache_read_tokens`）。可空的只有 `cost_usd`、`deliver_refusals`、三项 token 与 `totals` 的两项 token。
- 前端数据层现状：`desktop/web/src/api.ts:764-770` 的 `getHubStatus` 是同类读函数的写法——真实模式 `client.get<HubStatusData>('/api/v1/hub/status', undefined, 30)`，夹具模式 `read(['config','hub','status','--json'], (mode) => okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_STATUS) : clone(HUB_STATUS_DATA)))`；`read()` 在 `:618-623`（loading 永不兑现、error 出错信封、其余走 `produce(mode)`）；`Envelope` 在 `:58-66`、`clone` 在 `:366`、`okEnvelope` 在 `:370`。
- 页面接线现状：`desktop/web/src/pages/LogsPage.tsx`（`load={getUsage}`、不传 `isEmpty`、从 `./readonly2/common-readers` 引 `searchLogs` 传给 `LogsView`）；`desktop/web/src/pages/readonly2/logs-LogsView.tsx`（`LogsView({ data, searchLogs })`，检索与用量两个页签）；`desktop/web/src/pages/readonly2/logs-UsagePanel.tsx`（`UsagePanel({ usage })`，最后一节是 `<section className="r2-card" aria-labelledby={modelsId}>` 加 `<h2 className="r2-usage__heading">按模型</h2>`，文件到此结束）。
- 岗位名：`desktop/web/src/pages/readonly1/hub-logic.ts:185-191` 的 `hubLetterName(who)`——`站主`/`内核` 写死、`jev-judge` 显示 `JEV`、六个工人显示岗位中文名（协调人、规划端、合同端、门禁端、审核端、执行端）、未知名字原样。该文件只 `import type` 引 `../../api`、另引 `./roles-logic` 的 `hubPostName`（`:1-4`），从 readonly2 引入它没有门禁阻碍（`tests/test_gate_t010_baseline.py` 全文没有 `readonly1` 字样）。
- 表格与按钮：`desktop/web/src/components/Table.tsx:12`（`numeric?: boolean`）、`:97`（`numeric` 列的表头加 `tt-num`）、`:104-106`（`numeric` 列的单元格加 `tt-num`；类按列位置加，与格内是数字还是文字无关）。`desktop/web/src/components/Button.tsx` 支持 `variant`/`size`，其余属性（含 `aria-expanded`）透传。
- 千分位：`desktop/web/src/pages/readonly2/common-format.ts:7-17` 的 `formatThousands` 只处理整数（`Math.floor(abs)`），所以带一位小数的分钟不能直接用它；`logs-logic.ts:34` 的 `numberText` 走它（缺失显示「未知」）。本片自己写分钟与花费的格式化。
- 挂载守卫的两种写法（新基线行号，只读核对过）：
  - `desktop/web/src/shell/PageFrame.tsx:69-74` 是 `useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, [])`——setup 里先复位 `true`、cleanup 里再置 `false`；本片照这一种。
  - `desktop/web/src/writes/useWriteFlow.ts:274-282` 是同一种写法（`:275` 复位 true、`:277` 置 false）。
  - `desktop/web/src/pages/readonly2/logs-SearchPanel.tsx:33-38` 是 `useEffect(() => () => { mountedRef.current = false; }, [])`——只在 cleanup 里置 false，从不复位；本片不照这一种（它不在允许修改集合里，见「兼容性」备注）。
- 严格模式与 React 版本：`desktop/web/src/main.tsx:13-16` 是 `createRoot(container).render(<StrictMode><App /></StrictMode>)`；`desktop/web/package.json` 里 `react` 与 `react-dom` 是 18.3.1。React 18 开发版在挂载时把效应跑两遍（setup → cleanup → setup），生产构建不做这一点。
- 门禁面（`tests/test_gate_t010_baseline.py`，新基线行号）：
  - `:2949-2950` 的 `ALLOWED_BUTTONS`（第二行结尾是 `'核对全部', '重新核对'];`）；按钮可访问名取 `aria-label || textOf(b)`（`:2957-2959`），`textOf` 把连续空白合成一个空格。
  - `:471-476` 的 `r2_code_files()` / `r2_css_files()`：readonly2 下**所有** `.ts/.tsx` 与 `.css` 都被扫。
  - `:534-550` 的 `readonly2_rule_problems`：readonly2 的源码不写 `data-page-state`、不渲染 `<h1>`、不用 `Intl.`/`toLocaleString`、对 `../../api` 只许 `import type`。
  - `:496-531` 的 `source_guard_problems`（扫 `r2_code_files()` + `mock_new_files()` + 四个页面文件）：不出现 `dangerouslySetInnerHTML` 等禁用词、整词 `fetch`/`XMLHttpRequest`/`EventSource`/`WebSocket`、`role="status"`、`matchMedia` 等调用、`ServerIcon`、字体扩展名、井号加十六进制、颜色函数、不拼接 `--tt-` 令牌名。
  - `:796-819` 的 S6/S7：readonly2 的 CSS 令牌与 px 字面量（除 0 与 1px 外同一行带出处注释）。
  - `:822-835` 的 S8：内联 `style=` 只许出现在 `logs-UsagePanel.tsx`。
  - `:1809-1815` 的 D03 探针：`planner` 非 null 时用量页签里 `.tt-empty` 必须为 null。
  - `:1888-1900` 的 D03 探针：整页内联 style 只出现在按模型表里。
  - `:2949-2968` 与 `:3216-3240` 的 app 探针：各页可用按钮只能在 `ALLOWED_BUTTONS` 里；日志页在 data 与 offline 两种夹具下打开「用量」页签后也要核白名单。
  - `:3288-3330` 的 nonet 探针：四页逐个开关值渲染，浏览器网络接口调用次数为 0。
  - `:740-752` 的 S3：`src/mock/` 恰 14 份 JSON、`src/pages/` 顶层恰 10 个 `*Page.tsx`；`.ts` 夹具是子集检查（多一份 `.ts` 不红）。
- `api.ts` 的既有导出只做「还在不在」的子集检查：`tests/test_gate_t022_baseline.py:117-118` 与 `:499-500`、`t023:114-115`、`:219-220`、`:533-534`、`t027:125-126`、`:399-405`、`:938-941`、`t044:362-364`。没有任何一份门禁要求新读函数出现在这些表里，也没有一份禁止它出现（后加的 `getHubStatus`/`getHubLetters`/`getHubInbox` 就是先例）。
- `desktop/web/tests/readonly2-static.test.ts` 的 `R2_FILES`（`:14-22`）是「这些文件必须在」的白名单（22 份），新增 readonly2 文件不必登记；同一文件 `:37-38` 要求 readonly2 下没有子目录、没有 `*Page.tsx` 文件名。
- `desktop/web/tests/readonly2-logs.test.tsx:62-63` 直接渲染 `<LogsView data={usage} searchLogs={reader as never} />`（新 prop 必填后要补）；同文件 `:327` 断言 planner 非 null 时 `.tt-empty` 为 null，`:400-401` 断言整页内联 style 只在按模型表里。
- 过渡用例：`desktop/web/tests/page-app.test.tsx:91`（只管 readonly1 各页）、`desktop/web/tests/readonly2-app.test.tsx:106`（日志页禁用的写入口 0 个；新按钮是可用按钮，不算禁用写入口）——本片一条都不推翻。
- 工具链：`desktop/web/package.json`——`npm test` = `vitest run`（vitest 2.1.8）、`npm run typecheck` = `tsc --noEmit`（TypeScript 5.6.3）、`npm run build` = `tsc --noEmit && vite build`；`desktop/web/package-lock.json` 在（`tests/test_gate_t044_baseline.py:106` 钉着它的摘要，不得改动）。
- 基线检查：内核在执行前跑过并记录（基线检查记录）；执行端不必在动手前重跑整套门禁。

## Scope
- allowed_modified_files:
  - desktop/web/src/api.ts
  - desktop/web/src/pages/LogsPage.tsx
  - desktop/web/src/pages/readonly2/logs-LogsView.tsx
  - desktop/web/src/pages/readonly2/logs-UsagePanel.tsx
  - desktop/web/src/pages/readonly2/logs-styles.css
  - desktop/web/tests/readonly2-logs.test.tsx
  - tests/test_gate_t010_baseline.py
- allowed_new_files:
  - desktop/web/src/mock/hub-metrics.ts
  - desktop/web/src/pages/readonly2/logs-HubMetrics.tsx
  - desktop/web/src/pages/readonly2/logs-hub-metrics-logic.ts
  - desktop/web/tests/api-hub-metrics.test.ts
  - desktop/web/tests/readonly2-hub-metrics.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t084_*.py
  - ts/packages/**
  - scripts/**
  - desktop/shell/**
  - desktop/web/package.json
  - desktop/web/package-lock.json
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- `tests/test_gate_t010_baseline.py` 只许改 `ALLOWED_BUTTONS` 那一行（第 2950 行末尾追加 `, '按主任务 2 个'`），白名单其余各项与那条断言的其余部分一个字不动；这条测试不退役、不改写。
- `desktop/web/src/pages/readonly2/logs-SearchPanel.tsx` 不在允许修改集合内，本片一个字不改。

## Behavior contract
- 正常输入：
  - 读取函数 `getHubMetrics(): Promise<Envelope<HubMetricsData>>`：真实模式 `client.get<HubMetricsData>('/api/v1/hub/metrics', undefined, 30)`；夹具模式 `read(['config','hub','metrics','--json'], (mode) => okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_METRICS) : clone(HUB_METRICS_DATA)))`（每次返回新深拷贝；命令数组逐字是 `config hub metrics --json`）。
  - 类型（`api.ts` 新增四个 `export interface`）：`HubMetricsAgent`（九项）、`HubMetricsTask`（七项）、`HubMetricsTotals`（八项）、`HubMetricsData`（`schema_version: string`、`agents: HubMetricsAgent[]`、`tasks: HubMetricsTask[]`、`totals: HubMetricsTotals`）；可空的字段写 `number | null`。
  - 空样例 `EMPTY_HUB_METRICS`：`agents` 与 `tasks` 是空数组；`totals` 是 `turns: 0`、`seconds: 0`、`cost_usd: null`、`cost_turns: 0`、`prompt_tokens: null`、`output_tokens: null`、`exec_attempts: 0`、`exec_seconds: 0`。
  - 夹具 `HUB_METRICS_DATA`（逐字照抄；各项自洽：回合 18+3+4+2+1=28、秒 1263.4+4120.7+2210.2+980.0+45.5=8619.8、花费 0.84+9.37+0.02=10.23、回报回合 6+3+0+0+1=10、读上下文 1820000+0+2450000+12000=4282000、输出 41200+0+63100+800=105100）：
    - agents：
      - `womovie-c8`：18 回合、1263.4 秒、`cost_usd` 0.84、`cost_turns` 6、`deliver_refusals` 0、`prompt_tokens` 1820000、`cache_read_tokens` 1510000、`output_tokens` 41200；
      - `planner-opus`：3 回合、4120.7 秒、`cost_usd` 9.37、`cost_turns` 3、`deliver_refusals` 1、三项 token 都是 0；
      - `contract-glm`：4 回合、2210.2 秒、`cost_usd` null、`cost_turns` 0、`deliver_refusals` 2、`prompt_tokens` 2450000、`cache_read_tokens` 1980000、`output_tokens` 63100；
      - `gate-sonnet`：2 回合、980.0 秒、`cost_usd` null、`cost_turns` 0、`deliver_refusals` null、三项 token 都是 null；
      - `helper-x`（名册外）：1 回合、45.5 秒、`cost_usd` 0.02、`cost_turns` 1、`deliver_refusals` 0、`prompt_tokens` 12000、`cache_read_tokens` 0、`output_tokens` 800。
    - tasks：
      - `T079`：20 回合、6400.1 秒、`cost_usd` 8.10、`cost_turns` 7、`exec_attempts` 2、`exec_seconds` 3121.0；
      - `T080`：8 回合、2219.7 秒、`cost_usd` 2.13、`cost_turns` 3、`exec_attempts` 0、`exec_seconds` 0。
    - totals：28 回合、8619.8 秒、`cost_usd` 10.23、`cost_turns` 10、`prompt_tokens` 4282000、`output_tokens` 105100、`exec_attempts` 2、`exec_seconds` 3121.0。
- 边界输入：
  - 空态判定：`totals.turns === 0` 或 `agents` 为空 → 这一节写「这个仓库还没有七端的回合」（`p.r2-dim`），不渲染 `.tt-empty`（不用 `EmptyState`）；空态下**不渲染**「按岗位」表、**不渲染**「按主任务 N 个」按钮（空态没有主任务，不出现「按主任务 0 个」）、不渲染「按主任务」表。
  - 读取中：写「正在读取…」（`p.r2-dim`），不渲染 `.tt-empty`。
  - `deliver_refusals`、三项 token 为 null → 写「未回报」；为 0 → 写 0；`cost_usd` 为 null → 合计行写「花费未回报」、表格格写「未回报」。
  - 名册外的 agent 名（夹具里的 `helper-x`）原样显示；`站主` 显示「站主」；`jev-judge` 显示「JEV」；六个工人显示岗位中文名。
  - 主任务号原样显示（服务把 `?` 换成 `<redacted>` 时就显示 `<redacted>`）。
  - 分钟过千时带千分位（本片决定）：`6,000.0` 分钟。
- 错误与重试：
  - 信封 `ok` 为假 → 出错块：文字逐字「没能读到七端各岗位：命令（config hub metrics --json）返回退出码 {exit_code}。」，一个 `pre` 里放 `messages` 原文（多条用换行连），外加一个文字为「重试」的按钮；读取函数本身 reject 时按退出码 2、`messages` 空数组处理。
  - 不渲染 `.tt-empty`；出错不影响上面的执行端卡与两张旧表。
  - 「重试」按钮再读一次（只认最后一次请求）。
- 并发、取消与状态变化：这一节挂载时读一次；「重试」是新的一次请求，只认最后一次；组件卸载后不写状态；不轮询、不自动重试。
  - 卸载守卫的写法逐字钉死（照 `desktop/web/src/shell/PageFrame.tsx:69-74`）：挂载效应是 `useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, [])`——setup 里先把 `mountedRef.current` 复位成 `true`，cleanup 里再置成 `false`。「卸载后不写状态」由 cleanup 里那一句保证。
  - 为什么这么钉（不是可选风格）：`desktop/web/src/main.tsx:13-16` 套着 `<StrictMode>`，React 18 开发版在挂载时把效应跑两遍（setup → cleanup → setup）。只在 cleanup 里置 false 的写法（`useEffect(() => () => { mountedRef.current = false; }, [])`）过了第一遍 cleanup 就再也复位不回来，挂载那次读的回包会被 `if (!mountedRef.current) return` 丢掉，于是开发模式（`npm run dev`）下这一节永远停在「正在读取…」，合计行与两张表都不出现。setup 里复位 `true` 是「卸载后不写状态」这条在开发模式里也成立的前提。
- 兼容性：
  - `api.ts` 的既有导出与既有类型一个不改（只新增四个接口与一个函数）。
  - `LogsView` 新增一个必填 prop `getHubMetrics`；`UsagePanel` 新增一个必填 prop `getHubMetrics`；`LogsPage` 传 `getHubMetrics={getHubMetrics}`（值从 `../api` 引）。
  - `logs-UsagePanel.tsx` 的既有 DOM 一字不动，只在「按模型」那一节之后追加新的一节。
  - 新一节的结构：`<section className="r2-card" aria-labelledby={id}>` 加 `<h2 id={id} className="r2-usage__heading">七端各岗位</h2>`（`id` 用 `useId()`，照同一文件里另两节的写法）；一个内联 style 都不许有。
  - `desktop/web/tests/readonly2-logs.test.tsx` 只在渲染 `LogsView` 处补 `getHubMetrics` 这一个 prop，既有断言一条不动。
  - `tests/test_gate_t010_baseline.py` 只在 `ALLOWED_BUTTONS` 第二行末尾追加 `, '按主任务 2 个'`（逐字）。
  - 过渡断言一条都不推翻：t010 的 `test_transitional_app_probe_states_fixture_values_and_write_entries`、`page-app.test.tsx:91`、`readonly2-app.test.tsx:106`。
  - 本片范围外备注（只记，本片不改）：`desktop/web/src/pages/readonly2/logs-SearchPanel.tsx:33-38` 的 `mountedRef` 是上面说的同一毛病（只在 cleanup 里置 false，开发模式下检索也不回结果）。该文件不在 `allowed_modified_files` 里，本片一个字不改、不顺手动它；建议另开一片修它与同类写法。

## 界面约定（逐字钉死）
- 合计行（逐字）：`{turns} 个回合 · {分钟} 分钟 · {花费} · 执行端 {exec_attempts} 个 attempt`
  - 合计行**独占一个元素**（自己的一行/一个段落），不与别的文字放进同一个元素；该元素的整段文字逐字等于上面这行。
  - `{turns}`、`{exec_attempts}`：整数、千分位（`28`、`2`）。
  - `{分钟}`：秒除以 60，四舍五入到一位小数，整数部分千分位（`8619.8` 秒 → `143.7`；`360000` 秒 → `6,000.0`）。
  - `{花费}` 三种情形：`totals.cost_usd === null` → `花费未回报`（不接尾巴）；`cost_usd` 非 null 且 `cost_turns < turns` → `$X.XX` 紧接 `（{cost_turns} 个回合回报了花费）`（中间不加空格）；`cost_usd` 非 null 且 `cost_turns >= turns` → 只写 `$X.XX`。
  - `$X.XX`：两位小数、整数部分千分位（`0.84` → `$0.84`；`10.23` → `$10.23`）。
  - 合计行的数字包在 `<span className="tt-num">` 里。
- 「按岗位」表：8 列，表头逐字 `岗位`、`回合`、`分钟`、`花费`、`读上下文 token`、`其中缓存读`、`输出 token`、`交差退回`。
  - **数字列逐字点名**：用 `numeric: true` 的列恰是这 8 列里的 7 列——`回合`、`分钟`、`花费`、`读上下文 token`、`其中缓存读`、`输出 token`、`交差退回`；首列 `岗位` 不是数字列（不设 `numeric`）。
  - **花费列也是数字列**：`cost_usd` 为 null 时该格写「未回报」，但该列仍设 `numeric: true`，该格的 `td` 仍带 `tt-num`（`Table` 按列位置加类，与格内文字无关）。所以除首列外，7 列的每一格都带 `tt-num`。
  - 岗位 = `hubLetterName(agent)`；回合 = 整数千分位；分钟 = 一位小数（整数部分千分位）；花费 = `$X.XX`，`cost_usd` 为 null 时写 `未回报`；三项 token 与交差退回 = 整数千分位，null 写 `未回报`，0 写 `0`。
- 「按主任务」：
  - 按钮：`<Button variant="secondary" size="sm" aria-expanded={open}>`，可见文字逐字 `按主任务 {N} 个`（N = `tasks.length`，夹具里是 2）；不带 `aria-label`；展开与收起只改 `aria-expanded`，文字不变；默认收起。
  - 展开后出 6 列表，表头逐字 `主任务`、`回合`、`分钟`、`花费`、`执行端 attempt`、`执行端分钟`；主任务号原样；回合整数千分位；分钟一位小数；花费 `$X.XX` 或 `未回报`；执行端 attempt 整数千分位；执行端分钟 = `exec_seconds / 60` 一位小数。
  - **数字列逐字点名**：用 `numeric: true` 的列恰是这 6 列里的 5 列——`回合`、`分钟`、`花费`、`执行端 attempt`、`执行端分钟`；首列 `主任务` 不是数字列（不设 `numeric`）。
  - **花费列也是数字列**：`cost_usd` 为 null 时该格写「未回报」，但该列仍设 `numeric: true`，该格的 `td` 仍带 `tt-num`。所以除首列外，5 列的每一格都带 `tt-num`。
- 千分位手写：整数千分位照 `common-format.ts` 的 `formatThousands` 写法（逗号分组）；带一位小数的数把整数部分分组、小数部分固定一位。不用 `Intl`、不用 `toLocaleString`。
- 纯格式函数放新文件 `desktop/web/src/pages/readonly2/logs-hub-metrics-logic.ts`，导出名逐字：`minutesText(seconds: number): string`、`costText(cost: number | null): string`、`totalCostText(cost: number | null, costTurns: number, turns: number): string`、`countText(value: number | null): string`。

## Steps
1. 读 Repository facts 里点名的文件（`ts/packages/ui/src/readroutes.ts:713-720`、`ts/packages/ui/src/redaction.ts:450-520`、`desktop/web/src/api.ts:56-70`、`:364-372`、`:618-623`、`:764-770`、`desktop/web/src/pages/LogsPage.tsx`、`desktop/web/src/pages/readonly2/logs-LogsView.tsx`、`desktop/web/src/pages/readonly2/logs-UsagePanel.tsx`、`desktop/web/src/pages/readonly1/hub-logic.ts:185-191`、`desktop/web/src/components/Table.tsx`、`desktop/web/src/components/Button.tsx`、`desktop/web/src/pages/readonly2/common-format.ts`、`desktop/web/src/pages/readonly2/logs-styles.css`、`desktop/web/src/shell/PageFrame.tsx:69-74`、`desktop/web/src/main.tsx:13-16`、`tests/test_gate_t010_baseline.py:2949-2950`），确认签名与基线一致；不一致就停止并报告。
2. `desktop/web/src/api.ts`：新增四个接口 `HubMetricsAgent`、`HubMetricsTask`、`HubMetricsTotals`、`HubMetricsData`（写在既有 hub 类型附近，`HubStatusData` 之后），并新增 `export function getHubMetrics(): Promise<Envelope<HubMetricsData>>`（写在 `getHubStatus` 之后），写法照「界面约定」与 Repository facts 里 `getHubStatus` 的样子；既有导出与既有类型一个字不改。
3. 新建 `desktop/web/src/mock/hub-metrics.ts`（写成 `.ts`，不加 JSON；文件头注释写明是示意数据）：导出 `HUB_METRICS_DATA` 与 `EMPTY_HUB_METRICS`，内容逐字照「界面约定」的夹具与空样例；各项自洽（回合、秒、花费、回报回合、token 的和与 totals 一致）。
4. 新建 `desktop/web/src/pages/readonly2/logs-hub-metrics-logic.ts`：四个纯函数（名字与签名照「界面约定」）；不引 api.ts 的值，不放岗位名。
5. 新建 `desktop/web/src/pages/readonly2/logs-HubMetrics.tsx`：
   - 导出 `export type HubMetricsReader = () => Promise<Envelope<HubMetricsData>>` 与 `export function HubMetricsSection({ reader }: { reader: HubMetricsReader })`；
   - 自己 `useState` + `useEffect` 读一次：`mountedRef` 的写法逐字照 Behavior contract 那一条（setup 里先 `mountedRef.current = true`、cleanup 里再置 `false`，照 `desktop/web/src/shell/PageFrame.tsx:69-74`），并按「只认最后一次」的写法（请求序号递增，旧回包丢掉）；
   - 四种状态：读取中、出错、空、数据（文字与结构照「界面约定」与 Behavior contract）；
   - 从 `../readonly1/hub-logic` 引 `hubLetterName`（纯函数，跨目录引入仓库里没有门禁阻碍）；
   - 对 `../../api` 只 `import type`；不写内联 style；不渲染 `<h1>`；不用 `Intl`/`toLocaleString`；不用 `EmptyState`。
6. 改 `desktop/web/src/pages/readonly2/logs-UsagePanel.tsx`：`UsagePanel` 增加必填 prop `getHubMetrics`（类型 `HubMetricsReader`），在「按模型」那一节之后渲染 `<HubMetricsSection reader={getHubMetrics} />`；既有 DOM 一字不动。
7. 改 `desktop/web/src/pages/readonly2/logs-LogsView.tsx`：`LogsView` 增加必填 prop `getHubMetrics`，传给 `UsagePanel`。
8. 改 `desktop/web/src/pages/LogsPage.tsx`：从 `../api` 引 `getHubMetrics`，传给 `LogsView`。
9. 改 `desktop/web/tests/readonly2-logs.test.tsx`：渲染 `LogsView` 处补 `getHubMetrics`（给一个返回 ok 信封的读取函数，例如 `vi.fn(() => Promise.resolve(ok(HUB_METRICS_DATA)))`）；既有断言一条不动。
10. 改 `tests/test_gate_t010_baseline.py`：只在第 2950 行 `'重新核对'` 之后、`]` 之前追加 `, '按主任务 2 个'`（不加注释），改后该行逐字是 `  '启用…', '停用…', '回滚到这一条之后', '取消', '核对全部', '重新核对', '按主任务 2 个'];`；白名单其余各项与那条断言的其余部分一个字不动。
11. 新建 `desktop/web/tests/api-hub-metrics.test.ts`：live 分支逐字打 `/api/v1/hub/metrics`（不带查询、30 秒）、信封原样透传；桩分支 data 与 offline 给夹具、empty 给空样例、error 是 ok 假加原文、loading 永不兑现；每次返回新深拷贝。
12. 新建 `desktop/web/tests/readonly2-hub-metrics.test.tsx`：合计行三种花费情形；两张表的列与格式（null、0、一位小数、两位小数、千分位）；两张表除首列外每一列的每一格都带 `tt-num`（含花费格写「未回报」时）；名册外的 `helper-x` 原样显示；「按主任务」默认收起、按钮写「按主任务 2 个」、展开出表（收起时表不在文档里）；读取中、出错与 [重试]、空态（空态不渲染表与按钮）；这一节出错时上面的执行端卡与两张旧表照常显示；另加一条：用 `<StrictMode>` 包住这一节渲染，断言读回后合计行在文档里（开发模式效应双跑时回包不被丢）；读取函数被调用的次数不钉死；不用 skip/only/todo。
13. 样式：默认不改 `desktop/web/src/pages/readonly2/logs-styles.css`（新的一节只用既有的 `r2-card`、`r2-usage__heading`、`r2-dim` 等类）。确需加样式时，只在该文件末尾追加新规则、只用 `--tt-*` 令牌、px 字面量同一行带出处注释、不改既有规则。
14. 运行 Validation commands 里与改动相关的检查（V01、V02、V03），把命令与结果写进执行报告；G01 与 R01 由内核在候选树上跑，本片不必重跑（本片没有动那两份门禁文件）。
15. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这一步，V01/V02/V03 与 t010 门禁的流水线结构性必红。
     装依赖之后不要改 desktop/web/package.json 与 desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。

- V01（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：1200s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t084_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py -q` · cwd：仓库根 · 超时：4860s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：数据层就位：`api.ts` 新增四个类型与 `getHubMetrics()`，真实模式逐字 GET `/api/v1/hub/metrics`（30 秒、无查询），桩模式按 `?mock=` 给夹具与空样例、每次新深拷贝；证据：V01、V02；目的：界面读到的是服务那份 hub metrics，不是前端自己算的。
- D02：「七端各岗位」一节出现在「按模型」之后，结构是 `section.r2-card` + `h2.r2-usage__heading`「七端各岗位」，既有 DOM 一字未动；证据：V01、G01；目的：新内容只加不改，旧的两张卡与两张表不受影响。
- D03：合计行三种花费情形逐字对（全回报 `$X.XX`、部分回报 `$X.XX（N 个回合回报了花费）`、未回报「花费未回报」），分钟一位小数且过千带千分位，合计行独占一个元素；证据：V01；目的：null 与 0 不被当成同一种东西，读者一眼看得出哪些数字没回报。
- D04：「按岗位」表 8 列与列值格式对（null 写「未回报」、0 写 0、千分位、两位小数花费、名册外的工人原样显示），且除首列「岗位」外的 7 列（回合、分钟、花费、读上下文 token、其中缓存读、输出 token、交差退回）都用 `numeric: true`、每一格带 `tt-num`（花费格写「未回报」时同样带）；证据：V01、G01；目的：七端各自的用量一眼可比。
- D05：「按主任务」默认收起、按钮逐字「按主任务 2 个」、展开后出 6 列表，展开收起只改 `aria-expanded`，且除首列「主任务」外的 5 列（回合、分钟、花费、执行端 attempt、执行端分钟）都用 `numeric: true`、每一格带 `tt-num`；证据：V01、G01、R01；目的：主任务粒度的表默认不占版面，需要时能展开。
- D06：读取中、出错（命令、退出码、原文与 [重试]）与空态「这个仓库还没有七端的回合」都有，且这三态都不渲染 `.tt-empty`；空态不渲染两张表与「按主任务 N 个」按钮；这一节出错时上面的执行端卡与两张旧表照常显示；证据：V01、R01；目的：新一节坏掉不牵连旧内容，也不触发 t010 的 `.tt-empty` 断言。
- D07：`tests/test_gate_t010_baseline.py` 的 `ALLOWED_BUTTONS` 只加了一个名字 `按主任务 2 个`（逐字），那条过渡断言没有退役、没有弱化，其余名字一字不动；证据：R01、review；目的：白名单继续拦得住意外出现的写入口。
- D08：新组件与新逻辑文件满足 t010 的 readonly2 规则（不写 `data-page-state`、不渲染 `<h1>`、不用 `Intl`/`toLocaleString`、对 `api.ts` 只 `import type`、没有内联 style、源码守卫的禁用词一个不出现）；证据：R01、G01；目的：新代码不破坏只读页面二的既有约束。
- D09：所有修改都在允许集合内（五个新文件都在 `allowed_new_files`，`tests/test_gate_t084_*.py`、`ts/packages/`、`scripts/` 没碰，依赖清单与锁文件没改）；证据：scope。
- D10：没有删除、跳过或弱化既有测试（`readonly2-logs.test.tsx` 只补一个 prop、t010 只加一个名字）；证据：review。
- D11：执行报告逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因；证据：review。
- D12：挂载守卫的写法是 setup 里先 `mountedRef.current = true`、cleanup 里再置 `false`（`desktop/web/src/shell/PageFrame.tsx:69-74` 那种），不是只在 cleanup 里置 false；新用例里有一条用 `<StrictMode>` 包住这一节渲染并断言读回后合计行在文档里；证据：V01、review；目的：开发模式（`npm run dev`，StrictMode 双跑效应）下这一节能读出数据、不停在「正在读取…」，生产构建与真窗口也不受影响。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `readroutes.ts` 里没有 `api.hub.metrics.get`、`redaction.ts` 的白名单不是 25 条、t010 的 `ALLOWED_BUTTONS` 第二行不是照抄的那一行）。
- 必须修改允许范围之外的文件才能继续（特别是 `ts/packages/`、`scripts/`、`tests/test_gate_t084_*.py`、`desktop/web/package*.json`、`desktop/web/src/pages/readonly2/logs-SearchPanel.tsx`）。
- 服务回的字段形状与合同写死的类型对不上（例如某一项不是可空、或多出没登记的键）：停止并报告，逐字段写明差异，不要自造口径。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（按 task-id 汇总，包括返工版本；本任务到这一版为止已用掉 1 次 attempt、1610 秒墙钟）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 7000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读基线与写实现 25 分钟；补前端用例 20 分钟；跑 V01/V02/V03 20 分钟；写执行报告 10 分钟；总计约 75 分钟，单轮上限 2400 秒（40 分钟）不够——内核的预算校验要求累计上限至少留 2 次 attempt 与 2 倍单次时限，所以累计上限取 4 次 attempt、7000 秒（1 已用 + 2 × 2400 = 6410 ≤ 7000，余量 590 秒），这一版还能用 3 次 attempt、5390 秒（≥ 2 × 2400）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。
- 本版按 v3 的 `mountedRef` 写法（PageFrame.tsx:69-74 那种）实现；v2 那句括号的参照已被本版更正，实现端照本版做即可，不必把它写成对合同的偏离，在报告里记一句「挂载守卫照 v3 写的」就行。
- 站主真窗口的冒烟不在本片，报告里不要把它写成已做。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261127T064211952928Z-owner-b9e1c6：

> 站主：选 (a)，依赖照旧。
>
> 1. 任务书背景第 1 段的「本片基线里已有」写得不准，是站主的错：指的是 T080 结项、内核把本片基线挪到新末端之后。登记时的基线 6719fb5b 里确实还没有路由与 HUB_METRICS_ALLOW。合同端等内核挪完基线、写信通知之后再开工，在新基线的 readroutes.ts、redaction.ts 上核对路径、时限与白名单放行的叶子。任务书「不做」里的“不改服务与 ts/packages/”不变，不走 (c)。
> 2. T080 的规划报告已复制进本任务的信箱目录：.agent/mailbox/tasks/T084/T080-plan-report.md（与 T080-1-plan/report.md 逐字相同）。之后本任务各回合的只读输入里都有它。前端片看 §4.1（t010 的白名单收窄，不退役）、§4.2（readonly2-logs.test.tsx 补读取函数）、§4.4（照旧要过的钉住面）、§5 第 7–12 步、§5「两片的修改范围」的前端片，以及 §6 里前端的待核实假设。服务片那部分以 T080 落地后的代码为准。规划端本片的报告与 T080 报告的前端设计说法不同时，合同端按 T080 报告与站主在 T080 上的决定写，有冲突就写进合同的“待站主裁定”，不要自选。
> 3. 进度：T080 的 attempt-003 在自己的基线上全过，但真内核用例写死“claude 式 token 为 0”，第 230 轮之后的末端算出真实值，落地会红。06:39Z 站主已随合同重写返工一处（只改那份用例的四处），所以 T080 结项还要大约一到一个半小时，本片的合同端要等到那之后。
