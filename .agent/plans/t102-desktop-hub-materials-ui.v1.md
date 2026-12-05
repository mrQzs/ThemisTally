# TASK: t102-desktop-hub-materials-ui

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 603293d75084c897352b6ff3a7ad7003ef20a66d
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
主任务抽屉的正文顶部由 T090 的两段切换（「信件 | 回合」）扩成六段切换——**信件、回合、基准测试、门禁、审核、其余**排在同一行；四个材料段能按需读出这个主任务的材料（各版基准测试、战前与战后的门禁报告与变异表、一审与终审报告、规划/合同/执行/两次 JEV/协调人的报告），默认仍选中「信件」，只看信件不发材料请求。

## Non-goals
- 不改 `desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx`（一个字都不改）、`hub-StatusView.tsx`、`hub-logic.ts`、`api.ts`、`hub-styles.css`、服务、内核、`scripts/`；不加依赖。
- 不改 `desktop/web/src/components/**`（含 `SegmentedControl.css`）、不改任务页的 attempt 详情。
- 不翻看历史报告、不显示 state、不显示证据文件内容（只列名字与大小）、不做下载、不渲染 Markdown、不加第二层页签。
- 不新增写入口（按钮、对话框、下载），不改信箱抽屉与收件箱抽屉。
- 不在本片推 `tests/test_gate_t102_*.py`（门禁端的事）。

## Repository facts
- 入口：`desktop/web/src/pages/readonly1/hub-StatusView.tsx` 的抽屉正文第一项是 `<HubTurnsSwitch key={openTask} task={openTask}>`，children 是 `<HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} />`；切换与回合面板在 `desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx`（`HubTurnsPanel`、`HubTurnsSwitch`，后者签名逐字是 `export function HubTurnsSwitch({ task, load, children }: { task: string; load?: HubTurnsReader; children: ReactNode })`）。
- 数据层：`desktop/web/src/api.ts` 的 `getHubReports(task: string, stage?: string)`：真实模式 `GET /api/v1/hub/reports`，查询 `{task, stage}`，时限 30 秒；桩模式走 `read()`（`?mock=` 的 loading/error/empty）。八个类型：`HubReportsText`、`HubReportsOracle`、`HubReportsFile`、`HubReportsEvidence`、`HubReportsMutationResult`、`HubReportsMutation`、`HubReportsStage`、`HubReportsData`。夹具在 `desktop/web/src/mock/hub-reports.ts`（`HUB_REPORTS_DATA`、`EMPTY_HUB_REPORTS`、`HUB_REPORTS_STAGE`）。
- 组件库：`SegmentedControl`（`role=radiogroup`，段是 `button role=radio` 加 `aria-checked`，roving tabindex，受控 `value`+`onChange`，必填 `aria-label`）、`Table`（`aria-label`、`columns`、`rows`、`rowKey`）、`Button`（`variant`/`size`）、`EmptyState`（`title`/`description`/`action`）、`Tag`、`TextViewer`（带行号与分页，不适合本片）、`SafeMarkdown`（要接 onOpenLink，本片不用）。
- 纯函数复用：`./hub-logic` 的 `hubStageName`（九个阶段中文名：规划、合同、门禁（战前）、JEV（战前）、一审、执行、门禁（战后）、JEV（战后）、终审）与 `hubLetterName`（womovie-c8→协调人、planner-opus→规划端、contract-glm→合同端、gate-sonnet→门禁端、audit-sonnet→审核端、exec-step→执行端、jev-judge→JEV、站主）；`../readonly2/logs-hub-metrics-logic` 的 `countText` 不需要（本片自己写计数）。阶段中文名与工人名一律从 `./hub-logic` 引，不抄一份。
- 内核语义（`scripts/kit_roles.py:2263-2470`）：九个阶段的键是 `<任务号>-<后缀>`（后缀见上），协调人那一项的 `stage` 是任务号本身、`worker` 是 `womovie-c8`；`report.bytes` 是**原文件字节数**，`truncated` 为真时正文被截到 `HUB_REPORT_LIMIT = 200 * 1024 = 204800` 字节（截点最多回退 3 字节）；`report_history` 是阶段目录里 `report.<N>.md` 的份数；`files`/`evidence` 只交名字（`name`/`path`）、字节数与修改时刻；`mutation` 是 `record`、`caught`/`missed`/`skipped`/`error`（可空）与 `results[]`（`id`/`name`/`status` 可空）。oracle 的 `ref` 形状是 `refs/themis/oracle/<合同族>/v<N>`（合同族 = 「任务号小写-slug」），`gate_file` 恒为 `tests/test_gate_<任务号小写>_baseline.py`，`committed_at` 是 UTC 的 `YYYY-MM-DDTHH:MM:SSZ` 或 null。
- 变异状态集合（`scripts/pi_dispatch.py`）：`caught`、`missed`、`skipped`、`error` 四个，别的一律原样显示。
- 工具链与锁文件：`desktop/web` 是 npm 工程——`npm test` = `vitest run`（vitest 2.1.8）、`npm run typecheck` = `tsc --noEmit`（TypeScript 5.6.3）、`npm run build` = `tsc --noEmit && vite build`、`npm run check:contract` = `node scripts/token-contract.mjs`；仓库根的门禁用 `python -m pytest`。`desktop/web/tsconfig.json` 的 include 只有 `["src","vite.config.ts"]`，`tests/` 不过 tsc 但被 vitest 读到。
- 基线检查（合同端已核对，均为只读核对，基线检查本身由内核在执行前跑过并记录）：
  - `hub-TurnsPanel.tsx` 现状是六段之前的形态：一个 SegmentedControl（options 两段「信件」「回合」、aria-label 逐字「信件与回合」）、两个不带 class 的 `<div hidden={view !== 'letters'}>` 与 `<div hidden={view !== 'turns'}`、`useState('letters')` 默认、回合面板第一次选中才挂载（`opened` 标记）。
  - `desktop/web/tests/hub-turns-panel.test.tsx:87-88` 与 `desktop/web/tests/page-hub-status.test.tsx:208` 三处钉着旧 aria-label/radio 个数（见「兼容性」）。
  - `tests/test_gate_t090_baseline.py` 的 `test_s02_turns_panel_and_switch` 钉着：`SWITCH_LABEL_RE` 逐字「信件与回合」；`HIDDEN_RE` 只认 letters/turns；期望的 hidden 种类表是 `["letters", "turns"]`；带 `hidden={` 的标签必须正好 2 个且都是不带 class 的 `<div>`；`header:` 字面量只允许出现在回合表那八个列上；从 `../../api` 的运行时引入只许 `getHubTurns`；`HubTurnsPanel` 与 `HubTurnsSwitch` 两个声明逐字。
  - 宽度（`Drawer.css`、`SegmentedControl.css`、`styles/tokens.css`）：抽屉 `width: 520px; max-width: 60%`，正文左右内边距 20px（100% 时可用 480px）；`.tt-seg` 是 `inline-flex`、无换行，段高 28px、字号 13px、每段左右内边距 12px → 六段约 332px（100% 放得下；200% 缩放下抽屉受 60% 上限约束时可能放不下）。
- 过渡断言：`desktop/web/tests/page-app.test.tsx` 与 `desktop/web/tests/readonly2-app.test.tsx` 的两条数的是**写入口**（角色页 6、运行时页 0、总览 0；凭据 2、日志 0、插件 0、历史 0），本片没有写入口，抽屉缺省不打开、材料区缺省不挂载，两条照旧通过；`tests/test_gate_t009_baseline.py` 的「视图不调 api」只查它自己的 `NEW_SOURCE_FILES` 清单，但它的整 src 禁用词扫描扫到新文件，所以新文件连注释都不许出现联网与注入类词；`tests/test_gate_t013_baseline.py` D09 要求 readonly1 下的每份 CSS 都能从 `src/main.tsx` 顺 import 到达；`tests/test_gate_t023_baseline.py` S11 扫整个 `pages/readonly1` 的禁字（写入类文案），本片文案不踩。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx
  - desktop/web/tests/hub-turns-panel.test.tsx
  - desktop/web/tests/page-hub-status.test.tsx
  - tests/test_gate_t090_baseline.py
- allowed_new_files:
  - desktop/web/src/pages/readonly1/hub-reports-logic.ts
  - desktop/web/src/pages/readonly1/hub-ReportsPanel.tsx
  - desktop/web/src/pages/readonly1/hub-reports.css
  - desktop/web/tests/hub-reports-logic.test.ts
  - desktop/web/tests/hub-reports-panel.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t102_*.py
  - desktop/web/src/components/**
  - desktop/web/src/api.ts
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-styles.css
  - scripts/**
  - ts/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 页签与切换（六段同行，站主拍板 B）
- 切换仍用组件库的 `SegmentedControl`，六个 options 逐字有序：`{ value: 'letters', label: '信件' }`、`{ value: 'turns', label: '回合' }`、`{ value: 'oracles', label: '基准测试' }`、`{ value: 'gates', label: '门禁' }`、`{ value: 'audits', label: '审核' }`、`{ value: 'rest', label: '其余' }`。
- 切换的 `aria-label` 逐字 **「信件、回合与材料」**（读屏用的名字不许省）。默认选中「信件」。
- 状态两个：`view` 取值 `'letters' | 'turns' | 'materials'`，初值逐字 `'letters'`；`section` 取值 `'oracles' | 'gates' | 'audits' | 'rest'`，初值 `'oracles'`。控件的 `value`：`view === 'materials'` 时给 `section`，否则给 `view`。选「信件」「回合」时 `view` 跟着变；选四个材料段时 `view` 变成 `'materials'`、`section` 变成选中的那一段。
- 三个内容区各由一个**不带 class** 的 `<div hidden={…}>` 包住，逐字：`hidden={view !== 'letters'}`、`hidden={view !== 'turns'}`、`hidden={view !== 'materials'}`（三个用同一个 `view` 变量）。CSS 不给这三个包裹层写 display（写了 hidden 就失效），也不写 `[hidden]` 选择器。
- 回合面板与材料面板各有一个「第一次选中才挂载」的标记，互不触发：选中「回合」才挂载回合面板，选中任一材料段才挂载材料面板；挂载后一直留着，切换只改 hidden 与材料面板的 `section`，**不重读**。
- `HubTurnsPanel` 与 `HubTurnsSwitch` 两个声明逐字不变；`HubTurnsSwitch` 的 props 仍是 `{ task, load, children }`（`load` 透传给回合面板）；从 `../../api` 的运行时引入仍只有 `getHubTurns`。材料面板的读取函数由新文件自己运行时引 `getHubReports` 当缺省。

### 宽度规则（结论落成做法）
- 100% 缩放下六段一行放得下（约 332px ≤ 正文可用 480px），不改段名。
- 200% 缩放下抽屉受 `max-width: 60%` 限制时可能放不下：**允许这一行换行**——在新 CSS 文件里写 `.hub-turns-switch .tt-seg { flex-wrap: wrap; }`（只写这一条；不改 `desktop/web/src/components/SegmentedControl.css`）。不缩短段名、不加第二层页签。
- 站主真窗口冒烟：100% 与 200% 缩放下抽屉内与整页都不出横向滚动条（见 DoD 的 D07）。

### 材料面板（`HubReportsPanel`，新文件 `hub-ReportsPanel.tsx`）
- 签名：`export function HubReportsPanel({ task, section, load = getHubReports }: { task: string; section: HubReportsSection; load?: HubReportsReader })`；`HubReportsReader = (task: string) => Promise<Envelope<HubReportsData>>`。
- 挂载时读一次 `load(task)`（**不带 stage**，四个材料段共用这一份数据）；只认最后一次请求；卸载后不写状态（照 `HubTurnsPanel` 的 alive 写法）。`[重试]` 才重读。
- 三态：读取中逐字「正在读取…」；出错逐字「没能读到材料」+ 内核报错原文（`env.messages` 用换行连，放进 `<pre>`）+ 一枚组件库 `Button`（`variant="secondary"`、`size="sm"`、文案逐字「重试」）；连接中断（promise reject）时错误正文为空，仍有标题与 [重试]。
- 四个材料段的内容（`section` 决定显示哪一部分，数据来自同一份读取结果）：
  - `'oracles'` **基准测试**：一张表，四列逐字有序「版本」「提交」「时刻」「门禁文件」；表的 `aria-label` 逐字「{任务号} 的基准测试」。oracles 为空数组时显示空态逐字「这个主任务还没有基准测试」。
  - `'gates'` **门禁**：两个阶段块，依次是「门禁（战前）」（后缀 `3-gate-pre`）与「门禁（战后）」（后缀 `6-gate-post`）。战后那一块多一张变异表。
  - `'audits'` **审核**：两个阶段块，依次是「一审」（`4-audit-pre`）与「终审」（`7-audit-post`）。
  - `'rest'` **其余**：六个阶段块，依次是「规划」（`1-plan`）、「合同」（`2-contract`）、「执行」（`5-exec`）、「JEV（战前）」（`3j-jev`）、「JEV（战后）」（`6j-jev`），以及协调人那一块（`data.coordinator`，标题逐字「协调」，工人是协调人）。
- 阶段块（`HubReportsStage`）的画法（四个材料段共用同一个块组件）：
  - 标题行逐字形如「{阶段中文名} · {工人中文名}」：阶段中文名走 `./hub-logic` 的 `hubStageName`（协调人那块写死「协调」），工人中文名走 `hubLetterName`；例如「门禁（战后） · 门禁端」。
  - `exists` 为假时只给一行空态，逐字「这个阶段没有材料」。
  - `exists` 为真但 `report` 为 null 时，报告区给一行，逐字「这个阶段没有报告」。
  - 报告正文按**纯文本**显示：`<pre className="hub-reports__report">{report.text}</pre>`，不解析 Markdown、不解析 HTML（报告里的 `<b>` 之类字样按文字出现，不生成元素）、不用 `dangerouslySetInnerHTML`、不用内联 `style={{`。
  - `report.truncated` 为真时，报告下面一行逐字「报告过长，原文 {report.bytes} 字节，只显示了前 204800 字节」（`bytes` 是原文件字节数，204800 是内核上限 `HUB_REPORT_LIMIT`）。
  - `report_history` 大于 0 时给一行逐字「历史报告 {report_history} 份」；为 0 时不显示这行。历史不翻看。
  - 文件与证据：只列名字与大小，不显示内容。`files` 非空时给一组，小标题逐字「文件」，每项逐字「{name}（{bytes} 字节）」；`evidence` 非空时给一组，小标题逐字「证据」，每项逐字「{path}（{bytes} 字节）」；两组为空就不给这一组。
  - `state` 字段**不显示**（不画断点、不显示 state.json 内容）。
- 变异表（只在「门禁（战后）」这一块）：
  - 表的 `aria-label` 逐字「{任务号} 的变异记录」，三列逐字有序「编号」「名字」「结果」；`id`/`name`/`status` 为 null 时该格写「—」。
  - 表上一行计数逐字「抓住 {v} · 漏掉 {v} · 跳过 {v} · 出错 {v}」；四个值来自 `mutation.caught/missed/skipped/error`，null 一律写「—」。
  - 结果列的中文对照逐字：`caught`→「抓住」、`missed`→「漏掉」、`skipped`→「跳过」、`error`→「出错」；这四个之外的值原样显示。
  - `mutation` 为 null 或 `mutation.results` 为空数组时，显示空态逐字「没有变异记录」（不显示计数行与表）。
- 纯函数文件 `hub-reports-logic.ts`（新文件，不碰 DOM、不引计时器；对 `../../api` 只 `import type`）：至少导出 `HUB_REPORTS_LIMIT = 204800`、`hubReportsSectionTitle(section)`、`hubReportsStageSuffixes(section)`、`hubReportsOracleLabel(ref, version)`、`hubReportsShortCommit(commit)`、`hubReportsMoment(committedAt)`、`hubReportsCount(value)`、`hubReportsMutationStatus(status)`、`hubReportsTruncatedNote(bytes)`、`hubReportsHistoryNote(count)`、`hubReportsCoordinatorTitle(stage)`；行为逐条钉死：
  - `hubReportsOracleLabel`：`refs/themis/oracle/<族>/v<N>` 形状给出「<族> v<N>」，形状不合时原样返回 ref。
  - `hubReportsShortCommit`：取前 8 个字符；短于 8 个时原样。
  - `hubReportsMoment`：null 给「—」，其余原样（UTC 的 `YYYY-MM-DDTHH:MM:SSZ`）。
  - `hubReportsCount`：null 给「—」，其余是十进制字符串。
  - `hubReportsMutationStatus`：上表四个中文，其余原样，null 给「—」。
  - `hubReportsTruncatedNote(bytes)`：「报告过长，原文 {bytes} 字节，只显示了前 204800 字节」。
  - `hubReportsHistoryNote(count)`：「历史报告 {count} 份」。
  - `hubReportsCoordinatorTitle(stage)`：任务号形状（`^T[0-9]{3,6}$`）给「协调」，其余原样。

### 正常输入
- 真实模式（`setLiveClientForTests` 接一个记录请求的 client）：第一次切到材料段发一次请求，逐字是 `['/api/v1/hub/reports', { task: 'T094', stage: undefined }, 30]`（路径、查询、30 秒时限都由 `getHubReports` 决定）。返回的数据照实画：一份带战后门禁变异记录的数据（T094 那样）里，变异表的编号/名字/结果与四个计数照数据出现。
- 桩模式：注入 `load` 时用 `src/mock/hub-reports.ts` 的 `HUB_REPORTS_DATA` 与 `EMPTY_HUB_REPORTS`；`?mock=error/empty/loading` 的桩分支照 `desktop/web/tests/api-hub-reports.test.ts` 的写法（`location.hash = '#/overview?mock=…'`）。

### 边界输入
- `oracles` 为空数组 → 空态「这个主任务还没有基准测试」，不画表。
- 某个阶段 `exists` 为假 → 空态「这个阶段没有材料」，不报错、不画报告区。
- `report` 为 null（阶段在但没有 report.md）→「这个阶段没有报告」。
- `mutation` 为 null、`results` 为空数组、`id`/`name`/`status` 为 null、四个计数为 null → 分别按上文逐字写「—」与「没有变异记录」。
- `report.truncated` 为真、`report_history` 为 2 → 截断行与历史行逐字如上。
- 报告正文里有 Markdown 或 HTML 字样 → 按纯文本显示，DOM 里不出现由它生成的元素。
- `committed_at` 为 null、`commit` 短于 8 位、`ref` 形状不合 → 按上文逐字处理。
- 材料段之间来回切 → 不重读；切回「信件」再切到材料段 → 不重读；换任务（抽屉 key 变）→ 复位到「信件」，不自动读。

### 错误与重试
- `env.ok` 为假或 `env.data` 为 null → 出错态：标题「没能读到材料」、`<pre>` 里是 `env.messages.join('\n')` 的原文、一枚「重试」。
- 读取函数 reject → 出错态，`<pre>` 为空，仍有标题与 [重试]。
- `[重试]` 递增一个 round 计数，重新读一次（不换任务、不换 stage）。
- 慢的旧响应不能盖掉新结果：只认最后一次请求。
- 卸载后晚到的响应不写状态。

### 并发、取消与状态变化
- 不适用额外并发控制：同一时刻最多一个材料读取在飞；四个材料段共享同一份数据，不各自发请求。
- 换任务 = 视图里 `key={openTask}` 变 → 整棵子树重挂 → 状态复位到「信件」，旧请求的响应不写状态（alive 守卫）。

### 兼容性（照实改的旧断言，逐条）
- `desktop/web/tests/hub-turns-panel.test.tsx`（用例「组件库语义：radiogroup 与 radio 的 aria-checked 逐字 true/false」）：
  - `expect(group.getAttribute('aria-label')).toBe('信件与回合');` → `expect(group.getAttribute('aria-label')).toBe('信件、回合与材料');`
  - `expect(group.querySelectorAll('[role="radio"]')).toHaveLength(2);` → `expect(group.querySelectorAll('[role="radio"]')).toHaveLength(6);`
  - 其余一个字不动；个数仍钉死「正好 6」，不改成「至少」；不删检查。
- `desktop/web/tests/page-hub-status.test.tsx`（用例「任务号抽屉切到回合：截断表格、合计与焦点归还」；站主 12-05 的信只点了上面两处，这一处是合同端核实时发现的第三处，按同一条「需求变了照实改」的规则处理，报请站主确认）：
  - `expect(group.getAttribute('aria-label')).toBe('信件与回合');` → `expect(group.getAttribute('aria-label')).toBe('信件、回合与材料');`
  - 其余一个字不动。
- `tests/test_gate_t090_baseline.py` 的 `test_s02_turns_panel_and_switch`（四处代码行，逐字见 gate_compat）：
  - `SWITCH_LABEL_RE` 的字面量「信件与回合」→「信件、回合与材料」；
  - `HIDDEN_RE` 的取值集合加上 `materials`；
  - 期望的 hidden 种类表 `["letters", "turns"]` → `["letters", "materials", "turns"]`；
  - 带 `hidden={` 的标签个数 2 → 3。
  - 该文件的 docstring 与两句报错文案**一字不动**（站主限定了改动范围；文档与代码的口径不一致是已知项，在执行报告里说明）。
- 不推翻的既有断言（必须照旧通过）：
  - `hub-turns-panel.test.tsx` 其余用例（默认不读、切回合读一次且参数是 `(T072, 200)`、切回切来不重读、换 key 复位、回合面板四态、只认最后一次请求、卸载后不写状态、合计行与八列表头）；`HubTurnsPanel`/`HubTurnsSwitch` 两个声明逐字不变。
  - `page-hub-status.test.tsx` 其余用例（尤其「li 个数正好 4」与初始焦点落在「信件」段）。
  - `hub-letters-drawer.test.tsx`（13 条）一个字不动。
  - `desktop/web/tests/page-app.test.tsx` 与 `readonly2-app.test.tsx` 的写入口计数两条。
  - `tests/test_gate_t073_baseline.py`、`t079`、`t085`、`t099`（照旧通过；命令见 Validation commands 的 R01）。
- 其他必须守住的既有约束（写在 DoD 里，改代码时不得违反）：
  - `hub-TurnsPanel.tsx` 里**不许出现任何 `header:` 字面量**（t090 S02 的表头逐字集合是回合表那八个；材料表的列定义只能放在新面板文件里）。
  - `hub-TurnsPanel.tsx` 从 `../../api` 的运行时引入只许 `getHubTurns`；`getHubReports` 由 `hub-ReportsPanel.tsx` 自己运行时引。
  - 三个 hidden 包裹层不带 class；不带 `className`/`class`。
  - 视图、页面与 `hub-logic.ts` 仍不在运行时引 `getHubTurns`；视图仍只 import `./hub-styles.css`。
  - 新文件（连注释）不许出现 fetch、EventSource、WebSocket、XMLHttpRequest、dangerouslySetInnerHTML、innerHTML、outerHTML、insertAdjacentHTML、eval(、new Function、document.write、srcDoc、createContextualFragment、DOMParser；不许内联 `style={{`、不许 `role="status"`。
  - 新 CSS 只用 `--tt-*` 令牌（没有十六进制颜色、没有颜色函数）；除 0 与 1px 外的 px 字面量所在行带出处注释；没有 `[hidden]` 选择器；选择器不落 div。

## Steps
1. 先读 `desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx`、`hub-logic.ts`（`hubStageName`、`hubLetterName`）、`desktop/web/src/api.ts` 的材料类型与 `getHubReports`、`desktop/web/src/mock/hub-reports.ts`、`desktop/web/src/components/SegmentedControl.tsx` 与 `Table.tsx`；确认签名与「Repository facts」一致，不一致就停下并报告。
2. 新建 `desktop/web/src/pages/readonly1/hub-reports-logic.ts`：按 Behavior contract 写纯函数（`HUB_REPORTS_LIMIT` 与那十个函数），阶段中文名与工人名从 `./hub-logic` 引；不碰 DOM、不引计时器；对 `../../api` 只 `import type`。
3. 新建 `desktop/web/src/pages/readonly1/hub-ReportsPanel.tsx`：按 Behavior contract 写材料面板（三态、[重试]、四个 section 的内容、阶段块、变异表、纯文本 `<pre>`、截断行、历史行、文件与证据清单）；从 `../../api` 运行时引 `getHubReports` 当缺省读取函数；引 `./hub-reports.css`。
4. 新建 `desktop/web/src/pages/readonly1/hub-reports.css`：只用 `--tt-*` 令牌；类名 `.hub-reports`、`.hub-reports__hint`、`.hub-reports__error`、`.hub-reports__error-title`、`.hub-reports__error-msg`、`.hub-reports__section`、`.hub-reports__stage`、`.hub-reports__stage-title`、`.hub-reports__report`（等宽、`white-space: pre-wrap`、自动折行、限高滚动）、`.hub-reports__note`、`.hub-reports__files`、`.hub-reports__mutations`；再加换行规则 `.hub-turns-switch .tt-seg { flex-wrap: wrap; }`；没有 `[hidden]` 选择器、选择器不落 div。
5. 改 `desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx`：按 Behavior contract 把切换扩成六段（options、aria-label、两个状态、三个 hidden 包裹层、材料区第一次选中才挂载）；两个声明逐字不变；材料面板的列定义不许出现在这个文件里；`HubTurnsSwitch` 仍渲染 `<HubTurnsPanel task={task} load={load} />` 那一行，材料面板渲染成 `<HubReportsPanel task={task} section={section} />`（不传 load，用缺省）。
6. 照实改三处旧断言（只改上面列出的行）：`desktop/web/tests/hub-turns-panel.test.tsx` 两行、`desktop/web/tests/page-hub-status.test.tsx` 一行、`tests/test_gate_t090_baseline.py` 四行（docstring 不动）。
7. 新建 `desktop/web/tests/hub-reports-logic.test.ts`：逐值用例（阶段名、oracle 标签、短提交、时刻、计数、状态中文、截断与历史文案），不用 skip/only/todo。
8. 新建 `desktop/web/tests/hub-reports-panel.test.tsx`：
  - 夹具模式（注入 load，用 `HUB_REPORTS_DATA` / `EMPTY_HUB_REPORTS`）：四段的内容、空态、截断行、历史行、文件与证据、变异表三列与四个计数（null 写「—」）、状态中文对照、报告按纯文本显示。
  - 桩分支：经 `?mock=error/empty/loading`（照 `api-hub-reports.test.ts` 的写法）画出三态与空态。
  - 真实模式：`setLiveClientForTests` 接一个记录请求的 client，返回一份 T094 那样带战后变异记录的数据；断言请求逐字是 `['/api/v1/hub/reports', { task: 'T094', stage: undefined }, 30]`，并断言变异表照数据画出来。
  - 抽屉层面（同一文件）：用 `vi.mock('../src/api', …)` 把 `getHubReports` 换成计数用的 `vi.fn`（其余导出照旧），渲染 `HubTurnsSwitch`——默认选中「信件」且 `getHubReports` 没被调用；第一次切到「基准测试」调一次（参数逐字 `['T072']`）；切到「门禁」「审核」「其余」不再调；切回「信件」再切回材料段不再调；换 key（换任务）后复位到「信件」且不自动读。
  - 不用 skip/only/todo。
9. 跑 Validation commands 里与改动相关的检查（顺序 V01 → V02 → V03 → G01 → R01；R01 墙钟长，可以分批跑，文件集合不许少，不许用 `-x`/`--lf` 代替，报告里逐批列出结果并给合并结论）。
10. 写执行报告；遇到合同未定义的行为（例如服务回的字段形状与合同写的类型对不上），停下并报告，不要自己改合同。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这一步，desktop/web 的检查（V01/V02/V03）结构性必红。
     装依赖之后不要改 desktop/web/package.json 与 desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。需要截短输出时，照抄执行说明“机器合同摘要”里每条检查的“自检照抄”写法（bash 的写法以 `set -o pipefail;` 开头）。不要把输出写到固定路径。不要自己做变异检查。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t102_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py tests/test_gate_t097_baseline.py tests/test_gate_t098_baseline.py tests/test_gate_t099_baseline.py tests/test_gate_t100_baseline.py -q` · cwd：仓库根 · 超时：5940s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`

说明：G01 的 `tests/test_gate_t102_baseline.py` 由门禁端稍后写好、内核做成基线提交，基线上不存在（基线应失败）。R01 是 T001–T100 的既有门禁回归，点名运行以让前端流水线不被 conftest 跳过（t090 按 gate_compat 改后仍应通过）。V01 是 desktop/web 的整套 vitest（两个 worker 参数一起给：vitest 2.1.8 只给 max 会 RangeError；默认按核数开 worker，每个再起子进程，本机 16 核跑不下）。V02 是 tsc --noEmit，V03 是 tsc + vite build。

## Definition of done
- D01：抽屉正文顶部是六段切换，逐字「信件、回合、基准测试、门禁、审核、其余」，同一行；默认选中「信件」；切换的 aria-label 逐字「信件、回合与材料」；选中语义仍是组件库的 radiogroup + radio + aria-checked；证据：V01 中 hub-turns-panel 与 hub-reports-panel 的用例、G01；目的：读屏也知道这一行是六段里选一段，不是六个并列入口。
- D02：默认不发材料请求；第一次切到任一材料段只读一次（请求逐字 `/api/v1/hub/reports`、`{task, stage: undefined}`、30 秒）；四个材料段之间切换不重读；切回信件再切来不重读；换任务复位到「信件」且不自动读；证据：V01 中 hub-reports-panel 的抽屉层面用例；目的：不白读一次，也不让用户以为看到的是最新材料。
- D03：四个材料段的内容逐字——基准测试（版本/提交/时刻/门禁文件四列）、门禁（战前与战后两段，后带变异表）、审核（一审与终审两段）、其余（规划、合同、执行、JEV 战前、JEV 战后、协调）；阶段块标题逐字形如「门禁（战后） · 门禁端」；空态逐字「这个主任务还没有基准测试」「这个阶段没有材料」「这个阶段没有报告」「没有变异记录」；证据：V01 中 hub-reports-panel 的用例；目的：读得懂这个主任务走到哪一步了。
- D04：报告按纯文本显示（不渲染 Markdown、不生成元素）；截断行逐字「报告过长，原文 {bytes} 字节，只显示了前 204800 字节」；历史行逐字「历史报告 {N} 份」；不显示 state；文件与证据只列名字与大小；证据：V01 中 hub-reports-panel 的用例；目的：不可信内容不被当代码执行，过长的报告与旧报告说清楚是截过的、有几份。
- D05：变异表三列逐字「编号、名字、结果」，计数行逐字「抓住 · 漏掉 · 跳过 · 出错」（null 写「—」），状态中文抓住/漏掉/跳过/出错、集合外原样；真实模式用一份带战后变异记录的数据（T094 那样）断言请求与表格；证据：V01 中 hub-reports-panel 的用例；目的：门禁到底抓住了什么，看得见也说得准。
- D06：既有断言与门禁照旧通过——hub-turns-panel 与 page-hub-status 的其余用例、hub-letters-drawer 的 13 条、page-app 与 readonly2-app 的写入口计数、t073/t079/t085/t099，以及按 gate_compat 改过四行代码的 t090；证据：V01、R01；目的：需求变了只改被需求推翻的那几处断言，其余一条不删不放宽。
- D07：材料段这一行放得下——100% 与 200% 缩放下抽屉内与整页都不出横向滚动条（必要时这一行换行，不缩短段名、不加第二层页签）；界面照 AGENTS.md「涉及 UI」两条（不加多余的说明标签，精简可见标签时保留无障碍名称）；证据：review（站主真窗口冒烟）、G01；目的：六段一行不是纸面上的设计。
- D08：所有修改都在允许集合内（新增只限五个新文件、修改只限四个允许文件），没有删除、跳过或弱化既有测试，没有加依赖；证据：scope、review。
- D09：类型检查与构建通过（`tsc --noEmit`、`vite build`）；新 CSS 只用设计令牌、能从 `src/main.tsx` 顺 import 到达；证据：V02、V03。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `getHubReports` 的签名、`HubReportsData` 的字段、`hubStageName` 的九个阶段名与本文不一致）。
- 必须修改允许范围之外的文件才能继续（尤其是 `hub-LettersDrawer.tsx`、`hub-StatusView.tsx`、`api.ts`、`hub-logic.ts`、`hub-styles.css`、`components/**`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如服务回的报告字段形状与合同写的类型对不上）。
- 达到单轮时限。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 7200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计。
- 时间分配：读代码与确认形状 20 分钟；实现（纯函数、面板、CSS、挂载点）60 分钟；补测与照实改旧断言 45 分钟；必要检查（V01–V03 与 G01）30 分钟；R01 由验收端跑，执行端可只跑前几份并说明；最终报告 15 分钟；合计约 170 分钟，单轮上限 2400 秒内够用。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D09，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。
- 交付信里要写清：改了哪三处旧断言（文件、用例、原值 → 新值）、门禁文件只改了哪四行代码、docstring 未动这一点、R01 分批的结果与合并结论。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不改断言的个数口径（正好 6、正好 3 不许变成「至少」）。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t090_baseline.py", "test": "test_s02_turns_panel_and_switch", "old": "SWITCH_LABEL_RE = re.compile(r\"aria-label=[\\\"']信件与回合[\\\"']\")", "new": "SWITCH_LABEL_RE = re.compile(r\"aria-label=[\\\"']信件、回合与材料[\\\"']\")"}
{"file": "tests/test_gate_t090_baseline.py", "test": "test_s02_turns_panel_and_switch", "old": "HIDDEN_RE = re.compile(r\"hidden=\\{(\\w+)\\s*!==\\s*['\\\"](letters|turns)['\\\"]\\}\")", "new": "HIDDEN_RE = re.compile(r\"hidden=\\{(\\w+)\\s*!==\\s*['\\\"](letters|turns|materials)['\\\"]\\}\")"}
{"file": "tests/test_gate_t090_baseline.py", "test": "test_s02_turns_panel_and_switch", "old": "if sorted(kind for _, kind in hidden) != [\"letters\", \"turns\"] or len({name for name, _ in hidden}) != 1:", "new": "if sorted(kind for _, kind in hidden) != [\"letters\", \"materials\", \"turns\"] or len({name for name, _ in hidden}) != 1:"}
{"file": "tests/test_gate_t090_baseline.py", "test": "test_s02_turns_panel_and_switch", "old": "if len(wrappers) != 2 or any(not tag.startswith(\"<div\") or \"className=\" in tag or \"class=\" in tag for tag in wrappers):", "new": "if len(wrappers) != 3 or any(not tag.startswith(\"<div\") or \"className=\" in tag or \"class=\" in tag for tag in wrappers):"}
```

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261205T103732272773Z-owner-93183a：

> 站主决定：选 B。页签和 T090 的「信件 | 回合」排在同一行，HubLettersDrawer.tsx 不改。
>
> 1. 范围：可以改 hub-TurnsPanel.tsx。它不在 T101 的范围里，两片不定先后，照旧并行。
>
> 2. T090 的旧断言：属于需求变了，按用户 12-01 的测试规则照实改。只改规划报告第 6 节点名的这几处：
>    - desktop/web/tests/hub-turns-panel.test.tsx：radio 个数 2 → 6；aria-label 换成新名；
>    - tests/test_gate_t090_baseline.py S02：hidden 包裹层个数 2 → 3；SWITCH_LABEL_RE 换成新名。
>    要求：
>    - 合同的兼容性一节与 gate_compat 逐条写清文件、用例、原文 → 新文；
>    - 个数仍钉死正好 6、正好 3，不改成“至少”；标签仍逐字匹配；不删检查；
>    - 合同端核实时再碰到别的旧断言，写进合同报给我，不自行加改。
>
> 3. 新的 aria-label：要能说清这六段是什么，由合同写死一个，建议「信件、回合与材料」。读屏用的名字不能省（AGENTS.md「涉及 UI」第二条）。
>
> 4. 宽度：六段一行要放得下。
>    - 冒烟时看抽屉在 100% 与 200% 缩放下都不出整页横向滚动（T078 的规矩）。
>    - 放不下就由合同定换行或缩短段名，不另加第二层页签。
>
> 5. 其余设计照规划端的默认：
>    - 首次选中才挂载；
>    - 报告按纯文本显示；
>    - 第五页签叫「其余」；
>    - 样式写进新 CSS 文件。
>    H1–H7 交合同端核实。
