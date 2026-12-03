# TASK: t093-desktop-log-search-jump

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: c9639448c530797644630606456e2d60a6e47fd9
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
日志与用量 → 检索的每条命中（path:line）可以点：点开后进入该 attempt 的任务详情「全部文件」页签，打开该文件；目标行还没读到就自动续读后续页；读到后给那一行加高亮类名与 aria-current=true 并滚进视野。地址用 ?tab=files&file=<相对路径>&line=<行号> 描述这个视图。

## Non-goals
- 不改内核、scripts/、ts/、desktop/shell/；不加依赖；不改检索语义（kit_logs 与服务的检索、读取路由不动）。
- 不新造查看器：继续用 TextViewer 与 useFilePages。
- 不把当前打开的文件写进地址；用户在文件表里点别的文件时地址不变。
- 别的页签（事件、执行报告等）不做跳行；不加任何新文案；越界、读不到都照现有行为。
- 不改 SearchState 的形状（exit_code 仍是 number | null）；不改 logs-SearchPanel.tsx。
- 不对滚动距离做自动化断言（jsdom 不做布局）；滚动由站主真窗口冒烟核。

## Repository facts
- 入口：desktop/web/src/pages/readonly2/logs-SearchResults.tsx（结果条目渲染）；desktop/web/src/pages/tasks/tasks-route.ts（地址读写）；desktop/web/src/pages/tasks/tab-Files.tsx（全部文件页签）；desktop/web/src/components/TextViewer.tsx（文本查看器）。
- 调用关系与现有约定：
  - 检索命中的形状见 desktop/web/src/mock/readonly2-search.ts 的 SearchMatch（task、attempt、path、line、text）；夹具 5 条（logs-cat/attempt-002 三条、ui-readonly-api/attempt-001 两条）。
  - 分组与摘录走 logs-logic.ts 的 groupMatches / excerptSegments（不改）。
  - 地址：shell/router.ts 的 parseHash（路径段与查询串）、buildHash（用 URLSearchParams 合并并重编码：空格变 +、斜杠变 %2F）、useAppNavigate（委托当前路由的 navigate）。
  - 任务页：pages/TasksPage.tsx 挂载时 tasksViewFromHash(window.location.hash) 得到视图；页内变化走 tasks-route 的 replaceInPage（只改受管参数），跨视图走 crossViewPath。
  - 详情页：tasks/AttemptDetailView.tsx 按 tab 条件渲染 TabFiles（tab=files 时挂载）。
  - 读取：tasks/common-FileReader.tsx 的 useFilePages（pages、hasMore、loadingMore、loadMore；loadMore 失败时 hasMore 与游标都不变）；tasks-data.ts 的 readAttemptFile(task, attempt, path, cursor)。
  - 行号与显示：components/evidence/viewerLines.ts 的 pagesToLines（text 模式先拼页再按换行切行、从 1 数；jsonl 模式用服务给的 n）。
- 工具链与锁文件：desktop/web（npm；vitest 2.1.8；jsdom 25.0.1；typescript 5.6.3）。scripts：build = tsc --noEmit && vite build；test = vitest run；check:contract = node scripts/token-contract.mjs。
- 行号口径（已核对）：scripts/kit_logs.py:822-846 的 safe_lines（text 按 redacted_text 切行从 1 数并去尾回车；jsonl 每条记录占一个行号，隐藏行也占号）与 scripts/kit_logs.py:774-803 的 _jsonl_page 的 n 同口径；ts/packages/dispatcher/src/logs-search.ts:29-46 同口径 → 检索行号与 cat 的行号一致。边界：text 模式文件末尾的空行检索侧会编号、viewer 侧丢弃 → 该情形按越界处理（不高亮）。
- 命中的 attempt 与 path 口径（已核对）：scripts/kit_logs.py:968-981 的命中 path 是 _evidence 给的 attempt 下 POSIX 相对路径；cmd_cat（scripts/kit_logs.py:848-856）用同一 rel；attempt 是 _attempt_entries 的目录名（如 attempt-002），路由侧 tasks-model.ts:41-45 的 attemptSeg 取最后一段 → 同写法。
- 基线检查：本合同只做只读核对，未运行命令；基线上的既有门禁由内核在执行前跑（基线检查记录），执行端不必再跑整套。本片新增的 tests/test_gate_t093_baseline.py 在基线上应失败（功能未实现）。
- 新基线（已含 T092）上核对过的钉住面：
  - tests/test_gate_t010_baseline.py:2142-2149 的 PROBE_LOGS 仍是「结果条目不可点（Q4）」：a=0、[role="button"]/[tabindex]=0、button=1；T092 的进度卡与 [取消] 只在检索进行中渲染，检索完成后消失 → 结果态 button 仍是 1。
  - tests/test_gate_t010_baseline.py:2961-2968 的 whitelistProblems 与 :3216-3240 的过渡用例：链接只认 [去设置]。
  - 禁用接口：tests/test_gate_t010_baseline.py:109、tests/test_gate_t011_baseline.py:115、tests/test_gate_t075_baseline.py:1115 的 FORBIDDEN_CALLS 覆盖 TextViewer.tsx 与 tab-Files.tsx → 禁 scrollIntoView（也禁 matchMedia、ResizeObserver、IntersectionObserver）。
  - aria-current：tests/ 下只有 t005:2074、t006:866、t008:1542、t011:1631（面包屑 nav 内）、t012:1814（主导航内）断言；任务详情页与只读页没有整页 aria-current 计数。
  - t078：logs-SearchPanel.tsx 只能有一个 aria-keyshortcuts（本片不改该文件）。
  - t022：logs-SearchResults.tsx 的 exit_code 必须仍是 number | null。
  - t075：tasks/ 下文件数 >= 23；TASK_TABS 九个且次序不变。
  - t077：tab-Files.tsx 的两个「在资源管理器中显示」aria-label、tasks-tab__file-row、tasks-tab__note、没能在资源管理器中显示 等记号须保留。
  - t084：t010 的 ALLOWED_BUTTONS 名单与白名单核对一句、过渡用例不退役不改名 → t010 只按 gate_compat 改三行。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/tasks/tasks-route.ts
  - desktop/web/src/pages/tasks/tab-Files.tsx
  - desktop/web/src/components/TextViewer.tsx
  - desktop/web/src/components/TextViewer.css
  - desktop/web/src/pages/readonly2/logs-SearchResults.tsx
  - desktop/web/src/pages/readonly2/logs-styles.css
  - desktop/web/tests/readonly2-logs.test.tsx
  - tests/test_gate_t010_baseline.py
  - desktop/web/tests/logs-search-jump.test.tsx
- allowed_new_files:
  - desktop/web/tests/logs-search-jump.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t093_*.py
  - scripts/**
  - ts/**
  - desktop/shell/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
- 正常输入：
  1. 地址 /tasks/<task>/<attempt>?tab=files&file=<相对路径>&line=<正整数>：打开全部文件页签并打开该文件；读到目标行时高亮（类名 tt-viewer__row--target、aria-current=true）并滚进视野。
  2. 检索结果里的一条命中：path:line 是链接（a 元素，class=r2-item__loc），可见文字恰为 path:line，不带 tabindex、不带 role=button；href 为「#」加 fileLinePath(task, attempt, path, line) 的产出，当前地址带 mock 时再接 &mock=<mock>。
  3. 点击命中（无修饰键的左键）：先 preventDefault，再 navigate 到 fileLinePath 产出的路径；router 合并当前查询串时保留 mock。
- 边界输入：
  - file 缺省或为空 → 不打开文件、不高亮；地址只带 line 时忽略 line。
  - line 缺省、不是十进制正整数、或为 0 → 不高亮（file 仍打开）。
  - line 越界（读完仍无该行）→ 不高亮、不加新文案。
  - file 或 task/attempt 名含空格、加号、斜杠、中文 → 写入地址用 encodeURIComponent，读取一律用 decodeSafe（decodeURIComponent 之前先把 + 换成空格）；往返后逐字相同。
  - 修饰键点击（Ctrl/Cmd/Shift/Alt）或非左键 → 不拦，走浏览器默认行为（href 生效）。
  - 用户在文件表里点别的文件 → 不高亮（只有当前打开的文件等于地址里的 file 时才传 targetLine）；点回地址里那个文件 → 再次高亮。
  - 页内切页签 → replaceInPage 保留 file 与 line；切回全部文件页签时按地址重新打开并高亮。
- 错误与重试：
  - 文件读不到 → 照现有 FileReadNote（不新增文案）。
  - 目标行不在第一页且 hasMore 为真 → 自动调一次 loadMore；读到目标行、读完、或这次续读没有多出页（读失败或没有新页）就停，不再自动续读（防止对服务无限重试）。
  - text 模式的目标行跨页 → viewer 先拼页再切行，行号仍按整份文件从 1 数。
- 并发、取消与状态变化：不适用（只读页面，无写操作、无取消）；useFilePages 的 aliveRef 与 loadingMore 语义照旧。
- 兼容性：
  - listPath、detailPath、crossViewPath 在当前地址没有 file/line 参数时产出一字不变；TASK_TABS 九个与次序不变；tasks/ 下不新增文件（t075 计数不变）。
  - TextViewer 不传 targetLine 时 DOM 一字不变（不加类名、不加 aria-current）。
  - SearchState 的 exit_code 仍是 number | null（t022）；logs-SearchPanel.tsx 不改（t078 的 aria-keyshortcuts 计数不变）。
  - 检索语义、结果条目的分组与摘录高亮、可见文字（path:line）都不变；不加依赖；不改内核与 scripts。
  - 门禁 tests/test_gate_t010_baseline.py 只改三处，逐字见 gate_compat：
    1) PROBE_LOGS 的 it 标题改为「结果条目可点：每条命中的 path:line 是一个链接，没有可聚焦元素，页签里只有 [检索] 一个按钮」；同一条用例里 a 的个数由 0 改为 4（该探针的 RESULT 夹具是 4 条命中），[role="button"]/[tabindex] 仍 0、button 仍 1。
    2) test_d02_d03_probe_logs 的文档串里「条目不可点」改为「条目可点」。
    3) 过渡用例 test_transitional_app_probe_states_fixture_values_and_write_entries 的链接白名单：whitelistProblems 里除 [去设置] 外，放行位于 .r2-item 内、href 以 #/tasks/ 开头、可见文字形如 path:line 的命中链接；其余链接仍只认 [去设置]；按钮白名单与 ALLOWED_BUTTONS 一字不动（t084 S07 仍成立）。
  - desktop/web/tests/readonly2-logs.test.tsx 里既有用例「分组顺序、N 处、path:line；结果条目不可点」改为「……；结果条目可点」；断言由 a 与 [role="button"]/[tabindex] 合计 0 改为 a=4、[role="button"]/[tabindex]=0；button=1 的断言保留。

## Steps
1. 读 Repository facts 里点名的文件，确认签名与基线一致；不一致就停止并报告。
2. desktop/web/src/pages/tasks/tasks-route.ts：加 fileLineOfQuery(query)（file 非空才认；line 只认十进制正整数，其余当没有）与 fileLinePath(task, attempt, file, line)（产出 /tasks/<enc task>/<enc attempt>?tab=files&file=<enc file>&line=<n>）；crossViewPath 只在当前地址确有 file/line 参数时追加 file=&line= 清掉它们；不带新参数时 listPath/detailPath/crossViewPath 一字不变；解析一律 decodeSafe。
3. desktop/web/src/components/TextViewer.tsx 与 TextViewer.css：加可选 targetLine?: number；n 等于 targetLine 的那一行加类名 tt-viewer__row--target 与 aria-current=true；不传时 DOM 一字不变；目标行第一次出现时按 Behavior contract 的滚动做法滚一次（禁用 scrollIntoView）；CSS 只在文件末尾追加一条使用令牌 --tt-surface-selected 的高亮规则。
4. desktop/web/src/pages/tasks/tab-Files.tsx：挂载时从地址读 file/line（parseHash 取查询串 + fileLineOfQuery）；open 初值=file；只有 open 等于地址里的 file 时才把 line 作为 targetLine 传给 TextViewer；目标行未读到且 hasMore 为真时自动续读一页，读到目标行、读完、或这次续读没有多出页就停；不带 file/line 时行为与现状一字不变。
5. desktop/web/src/pages/readonly2/logs-SearchResults.tsx（必要时 desktop/web/src/pages/readonly2/logs-styles.css）：每条命中的 path:line 变成链接（可见文字恰为 path:line，无 tabindex、无 role=button）；href 带 mock；不按修饰键的左键先 preventDefault 再 navigate；链接样式只用现有令牌，不加新文案、不改布局。
6. 新增 desktop/web/tests/logs-search-jump.test.tsx：tasks-route 的 file/line 编解码往返（空格、加号、斜杠、中文）与既有路径函数一字不变；TextViewer 的 targetLine（不传时无高亮、传了且行在时恰好一行有类名与 aria-current、行不在或被 filter 滤掉时没有）；tab-Files（从地址打开并高亮、要翻页、越界、读失败、续读失败即停、不带参数不变）；SearchResults（命中是链接、文本恰为 path:line、href 形状、无修饰键左键被 preventDefault）；App 级（检索一次并点一条命中后地址变到 /tasks/<task>/<attempt>?tab=files&file=..&line=.. 且保留 mock，视图是任务详情的全部文件页签；文件级内容由组件级用例覆盖）。
7. 改 desktop/web/tests/readonly2-logs.test.tsx 的既有用例（见兼容性一节），并按 gate_compat 逐字改 tests/test_gate_t010_baseline.py 的三处；别处一字不动。
8. 运行 Validation commands 中与改动相关的检查，记录命令与结果。
9. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t093_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py -q` · cwd：仓库根 · 超时：5460s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- V02（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：2400s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run check:contract` · cwd：desktop/web · 超时：300s · 期望退出码：0 · 输出须匹配：`契约检查：通过`

## Definition of done
- D01：检索命中的 path:line 是链接，点击后地址变到 /tasks/<task>/<attempt>?tab=files&file=..&line=..（保留 mock），视图是任务详情的全部文件页签并打开该文件；证据：V02；目的：跳得过去、找得到文件。
- D02：打开文件后，目标行恰好一行带 tt-viewer__row--target 与 aria-current=true；不传 targetLine 时这些都不出现；行不在或被 filter 滤掉时不高亮；证据：V02；目的：高亮的是那一行，不多不少。
- D03：目标行不在第一页时自动续读到目标行；越界不高亮；读失败照 FileReadNote；续读没有多出页就停；证据：V02；目的：不把用户卡在无限重试里。
- D04：file/line 的编解码往返（空格、加号、斜杠、中文）逐字相同；不带新参数时 listPath/detailPath/crossViewPath 产出一字不变；证据：V02；目的：不破坏既有地址规则。
- D05：tests/test_gate_t010_baseline.py 只按 gate_compat 改三处；本片门禁与 t001–t092 回归门禁全绿；证据：G01、R01；目的：需求性变化照实记，不放宽旧保护。
- D06：改动只在允许集合内；没有删除、跳过或弱化既有测试；证据：scope、review；目的：不越权、不偷改断言。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 tasks-route.ts 的现有函数签名、TextViewer 的现有 props、useFilePages 的 loadMore 语义对不上）。
- 必须修改允许范围之外的文件才能继续（例如需要动内核、scripts/、ts/、desktop/shell/、logs-SearchPanel.tsx）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- tests/test_gate_t093_baseline.py 尚不存在（G01 会报文件不存在）：不要自己写门禁测试（forbidden_paths）；按合同继续其余检查并在执行报告里写明。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（按 task-id 汇总，包括返工版本）
- max_wall_seconds_per_attempt: 1200
- max_wall_seconds_total: 4484
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）。
- 时间分配：调查与核对 10 分钟、实现与补测 45 分钟、必要检查 25 分钟、最终报告 5 分钟；总计 85 分钟，不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；tests/test_gate_t010_baseline.py 只按 gate_compat 的三处改写。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t010_baseline.py", "test": "test_d02_d03_probe_logs", "old": "it('结果条目不可点（Q4）：结果区没有链接、没有可聚焦元素，页签里只有 [检索] 一个按钮', async () => {", "new": "it('结果条目可点：每条命中的 path:line 是一个链接，没有可聚焦元素，页签里只有 [检索] 一个按钮', async () => {"}
{"file": "tests/test_gate_t010_baseline.py", "test": "test_d02_d03_probe_logs", "old": "expect(panel.querySelectorAll('a').length).toBe(0);", "new": "expect(panel.querySelectorAll('a').length).toBe(4);"}
{"file": "tests/test_gate_t010_baseline.py", "test": "test_d02_d03_probe_logs", "old": "读取中转圈、只认最后一次请求、出错块（命令、退出码、messages 纯文本）、结果头与说明行顺序、空结果、分组与 N 处、path:line、条目不可点、高亮（mark、", "new": "读取中转圈、只认最后一次请求、出错块（命令、退出码、messages 纯文本）、结果头与说明行顺序、空结果、分组与 N 处、path:line、条目可点、高亮（mark、"}
{"file": "tests/test_gate_t010_baseline.py", "test": "test_transitional_app_probe_states_fixture_values_and_write_entries", "old": "if (textOf(a) !== '去设置') out.push(label + '：可用链接「' + textOf(a) + '」不在白名单里');", "new": "if (textOf(a) !== '去设置' && !(a.closest('.r2-item') != null && /.+:\\d+$/.test(textOf(a)) && (a.getAttribute('href') ?? '').startsWith('#/tasks/'))) out.push(label + '：可用链接「' + textOf(a) + '」不在白名单里');"}
```

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261202T192300396851Z-owner-826310：

> 站主：外部事实已核实，成立。
>
> 站主 12-02 用真的 Electron 探针实测（C:/Code/Quizs/.quizs/tt-replay/work/eprobe/app18，Electron 44.9.0、Chrome 152.0.7977.167，和桌面外壳同一套 Electron）：
> - **布局**：flex 纵列，80px 的头加一个 `flex:1; min-height:0; overflow-y:auto` 的滚动体，1000 行、每行 20px，仿照查看器。
> - **做法**：`box.scrollTop = box.scrollTop + (row.getBoundingClientRect().top - box.getBoundingClientRect().top)`。
> - **结果**：
>   - 第 600 行（中间）：scrollTop 0 → 11980，行顶 80 正好等于容器顶 80，行完全在容器的可视范围 80–564 里；
>   - 第 998 行（接近末尾）：scrollTop 被夹在 19516（= scrollHeight 20000 − clientHeight 484），行落在 504–524，仍在可视范围里。
> - **结论**：对 overflow-y: auto 的祖先按差值设 scrollTop，能把目标行滚进视野；接近末尾时被夹住，目标行仍可见。合同照规划的默认做法写即可。
>
> 提醒：用例在 jsdom 里不做布局，只断言高亮与行号参数（规划已写明）；真正的滚动由站主的真窗口冒烟核。

## Rework（返工第 1 轮，内核追加）

- 基线 `c9639448c530797644630606456e2d60a6e47fd9` 是 attempt-002 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

两条，都归执行端：
1)（D03，门禁端举证的 A）自动续读只做一次：候选每次打开最多续读一页（tab-Files.tsx:77-83 的 autoRead.current.attempted 守卫），目标行在第三页时只读到第二页就停，既不继续读也不高亮（白盒实得读取序列 [b.md,null]、[b.md,c1]，无第三次、0 个高亮）。合同 Goal「目标行还没读到就自动续读后续页」、DoD D03「目标行不在第一页时自动续读到目标行」、Step 4「目标行未读到且 hasMore 为真时自动续读一页，读到目标行、读完、或这次续读没有多出页就停」，以及战前门禁 tests/test_gate_t093_baseline.py 自己的说明（「目标行没读到且 hasMore 时自动续读，读到、读完或这次续读没有多出页就停」）都要求续读是循环。要求：改成循环续读——目标行没读到且 hasMore 为真就再读一页，直到读到目标行、读完、或这次续读没有多出页（页数没长、读失败）才停；读到目标行即停，即使 hasMore 仍为真；不得对服务无限重试。
2)（合同边界输入「点回地址里那个文件 → 再次高亮」，门禁端举证的 B）点回后既不续读也不高亮：open 变化的那一轮渲染里 useFilePages 的状态还是上一个文件的（status/pages/hasMore），tab-Files.tsx:77-83 先把续读标记重置、条件全成立后把 attempted 烧掉并调 loadMore，而此时 common-FileReader.tsx:65、85-87 刚把游标重置成空、loadMore 直接返回，于是连该续的那一次也没有，点回后只有第一页、没有高亮。触发路径常见：打开一个多页文件 → 点另一个也是多页的文件 → 点回原文件。要求：不要让旧文件的状态触发续读，也不要在新文件自己的第一页到达之前烧掉续读标记；点回后要再次续读并再次高亮。
两条都要在 desktop/web/tests/logs-search-jump.test.tsx 补用例（目标行在第三页 → 续读到它并高亮；点别的多页文件再点回 → 再次续读并高亮），修完重跑 V02 与 G01/R01。
