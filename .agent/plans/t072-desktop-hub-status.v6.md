# TASK: t072-desktop-hub-status

## Identity
- plan_version: 6
- repository: ThemisTally
- base_sha: ac7795b1a11989ecaec4b543a860941f3fb09875
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
服务加一条只读路由 `GET /api/v1/hub/status`（内核 `config hub status --json`，逐字段白名单），桌面端导航在「角色与模型」之后加一页「七端与信箱」：页首一行未读，下边每个主任务一行、九个阶段状态格；架构文档、UI 文档与三份 README 同步。

## Non-goals
- 不改内核：`scripts/kit_roles.py`、`scripts/kit_hub.py`、`ts/packages/config`、`ts/packages/hub`、`ts/packages/dispatcher`、`ts/packages/contracts` 一字不动。
- 不改 `ts/packages/ui/src/server.ts` 与 `ts/packages/ui/src/writeroutes.ts`；写路由一个不加。
- 不读信件正文、回合记录与账本事件；页面与服务都不发信、不收信、不停止、不登记。
- 不加轮询、不加推送、不加 EventSource。
- 不加、不升依赖（`package.json`、`package-lock.json`、`bun.lock` 一字不改）。
- 不改 `docs/themis-tally-3.0-模型配置.md`。
- 不动既有只读页的页面、逻辑、样式与夹具（`desktop/web/src/mock/hub-roles.ts`、`roles-logic.ts`、`roles-HubPosts.tsx`、`roles-styles.css` 等）。

## Repository facts
（行号是基线 b969b0de 上的；合同端只读核实，没有跑任何测试。）
- 内核（只读参照）：`scripts/kit_roles.py` 的 `_hub_status`（:1424）输出 `{"schema_version": "hub-status.v1", "tasks": [...], "unread": {...}}`；`HUB_STAGES`（:1411–1414）是九个阶段与工人名的二元组（1-plan/planner-opus、2-contract/contract-glm、3-gate-pre/gate-sonnet、3j-jev/jev-judge、4-audit-pre/audit-sonnet、5-exec/exec-step、6-gate-post/gate-sonnet、6j-jev/jev-judge、7-audit-post/audit-sonnet）；`HUB_RECIPIENTS`（:1415）是八个收件人（womovie-c8、planner-opus、contract-glm、gate-sonnet、audit-sonnet、exec-step、jev-judge、站主）；`HUB_STATUS_SCHEMA`（:1416）是 `hub-status.v1`；`HUB_TASK_RE`（:1418）是 `T[0-9]{3,6}`；`HUB_TASK_FIELDS`（:1420）是 task/slug/title/status/created_at；`HUB_STAGE_FIELDS`（:1421）是 status/last_letter/assigned_at/delivered_at/paused_at。
- `_hub_task_row`（:1466 附近）：五个字段都过 `_str_or_none`（所以 task、slug、title、status、created_at 都可能是 null）；九个阶段按 `HUB_STAGES` 次序，每项 stage、worker 是常量，其余五个字段是字符串或 null。
- `_hub_unread`（:1485）：按 `HUB_RECIPIENTS` 次序给八个非负整数（数各收件人 `new/` 里的 .md 文件）。
- `_hub_tasks`（:1440 附近）：没有信箱或 state.json 不在时 tasks 是 []；state.json 读不出、不是合法 JSON 对象、tasks 不是对象时报错（退出码非 0）。
- 服务：`ts/packages/ui/src/readroutes.ts`（共 675 行）的 `READ_ROUTE_ARGV`（:92）现有 26 个键（末三个是 api.hub.roles.get、api.quizs.providers.get、api.quizs.live.get）；`readRoutes()`（:452）现有 22 条路由，末三条在 :622–637；`READ_ROUTE_SPECS`（:653）现有 22 条；`DEFAULT_TIMEOUT` 是 30；既有处理器写法是 `jsonRoute(state, argv, at(name, DEFAULT_TIMEOUT), input, ALLOW)`。
- **readroutes.ts 全文共四处写着「22 条」**：`:1` 文件头「// 22 条只读数据路由（…」、`:449` readRoutes() 说明「建 22 条读路由（…」、`:647` 登记表说明「22 条读路由的登记表：…」、`:649`「Quizs 读路由（第 21、22 条）：…」。`tests/test_gate_t042_baseline.py` 的 `:407` 断言 `len(re.findall(r"22\s*条", text)) < 3` 数的就是这三处（文件头、readRoutes() 说明、登记表说明）；本片把它改成数「23 条」。
- 白名单：`ts/packages/ui/src/redaction.ts` 的 `allowNonNegativeInt`（:104）、`allowIsoSecondUtc`（:121）、`allowNullablePreviewText`（:195）、`HUB_ROLES_ALLOW`（:149）；`ts/packages/base/src/secrets.ts` 的 `AllowList`（:214）、`allowStep`（:218，`*` 通配数组下标与键名，嵌套也行）、`allowEnum`（:275，null 要写进 choices 才放行 null）。两行变异锚点在 redaction.ts:277 与 :295，一字不动。
- 前端数据层：`desktop/web/src/api.ts` 的 `read()`（:555，loading/error 特判，empty 模式由 produce 给）、`getHubRoles()`（:646，live 分支 `client.get('/api/v1/hub/roles', undefined, 30)`）、`getRuntimes()`（:668，`mode === 'empty' ? EMPTY_… : …` 的写法）；`desktop/web/src/mock/scenario.ts` 的 `MockMode` 五个取值（data/offline/loading/error/empty）。
- 导航：`desktop/web/src/shell/routes.ts` 的 `TABS`（:37–47）现有 9 项，roles 之后是 runtimes（shortcut 4），history 是 8，设置是 `,`；`desktop/web/src/shell/shortcuts.ts` 的 `shortcutTabId`（:6）按 TABS 的 shortcut 字段找，行为随 TABS 变。
- 岗位中文名：`desktop/web/src/pages/readonly1/roles-logic.ts` 的 `HUB_POST_NAMES` 与 `hubPostName`（:139–152）：coordinator 协调人、planner 规划端、contract 合同端、gate 门禁端、audit 审核端、exec 执行端，未知原样。
- 页面框架：`desktop/web/src/shell/PageFrame.tsx` 的 props（:26–41）：`load`、`isEmpty`（模块级函数标识符）、`empty.title`；五态 loading/data/empty/error；出错时显示内核报错原文；刷新保留数据。
- 表格：`desktop/web/src/components/Table.tsx` 的 props（:12–32）：`aria-label` 挂在 table 上、`td` 不接受 aria-label、行属性走 `rowAttrs`；所以状态格的无障碍名称要写在 td 里的 span 上。
- 既有包内用例（要改的三份服务用例）：`ts/packages/ui/test/routes-auth.test.ts` 的 `expect(listed.length).toBe(22)`（:83）与文件头说明（:20）、用例标题（:79、:127）；`ts/packages/ui/test/kernel-runner.test.ts` 的时限数组（:100，22 个值，末两位 60、150）与说明（:98、:103）；`ts/packages/ui/test/argv-templates.test.ts` 的 `toHaveLength(22)`（:77）与用例标题（:73）。
- 门禁（要点）：`tests/test_gate_t042_baseline.py` 里「22」的可执行处共 8 处——`:366–367`（READ_ROUTE_SPECS 不少于 22）、`:407–408`（条数注释三处 22 条）、`:514–515`（routes-auth 的条数断言不少于 22）、`:539–540`（时限数组不少于 22 个值）、`:541–545`（末两位 60 与 150）、`:564–565`（argv-templates 长度不少于 22）、`:611–612`（README「22 条只读数据路由」）、`:617–618`（README 结构表 readroutes 行的条数）、`:629–630`（README「22 条读路由、预览、14 条写路由」）；该文件另有 docstring 与 ASSUMPTIONS 里若干处「22」的旧说法（:6、:10、:12、:14、:21–:24、:167–:169、:177、:342、:503、:522、:557、:593–:594、:925），按合同不改。`tests/test_gate_t006_baseline.py` 的 TABS 表（:920–930）、「9 个 Tab」标题（:945、:1548）、快捷键键与 id（:1097–1098）、Ctrl+9 不切（:1122–1124）、页面数 9（:3286）、画布的 9 个 Tab（:1550）、说明（:3273、:3939、:3964）；`tests/test_gate_t047_baseline.py` 的 `BASELINE_PAGE_COUNT = 9`（:80）与 `BASELINE_DIGESTS` 里 readroutes.ts 的字节冻结（:93）；数页面的门禁还有 t010（:103、:3877）、t011（:106）、t012（:836–837）、t022（:114）、t023（:112）、t024（:121）、t036（:373）、t038（:113）、t041（:152）、t043（:98）、t044（:101）、t045（:93）、t046（:87）、t048（:75）。
- 文档现状：`docs/themis-tally-3.0-桌面端.md` 的 §2.9 在 :253–:264（其中「记录只由内核写」那条在 :258，写着「现有的只读命令是 `kit_hub.py status --json`（各主任务的阶段记录与各人未读数，KH:1654–1660），以及站主收信的 `take --peek`（KH:1642–1651、1721）」；「桌面端接入不在 r3 本轮（第 317 行）」那条在 :264）；D11 表在 :664–:676，「七端与信箱」行在 :675，命令列是 `kit_hub.py status --json`（已有，KH:1654–1660），末列是「否（r3 第 317 行）」，表头是「页面 | 内容 | 对应命令 | 现在可做」四列。
- README 现状：`README.md` 的 :321 是 bash 代码块里的一行「bash scripts/dispatch-pi.sh config hub show                        # 七端各岗位的绑定：show / set <岗位> <profile> / unset <岗位>」。`ts/packages/ui/README.md`：:23 是 `src/redaction.ts` 行（白名单括号里列着 `/config`、`/profiles`、`/secrets`、`/hub/roles`、两份 Quizs 白名单）、:24 是 `src/readroutes.ts` 行（「22 条读路由的表：…」）、:54 是「本片加的 22 条只读数据路由：…」、:76 是路由表里的 `GET /api/v1/hub/roles` 行（空格对齐的代码块）、:119 是「连接空闲超时」那条（「22 条读路由、预览、14 条写路由」）。`desktop/web/README.md`：:40 是「pages/ # 9 个页面占位（*Page.tsx）」、:42 是「api.ts # 只读数据层：13 个读函数…」、:67 是路由清单那一行（9 条 `#/overview`…`#/settings` 都不带反引号，同行写「快捷键 Ctrl+1…8 依次切前 8 个 Tab，Ctrl+, 切设置」）、:69 又是「13 个读函数」。
- 目录现状：`desktop/web/src/pages/` 顶层现有 9 个 `*Page.tsx`；`desktop/web/src/mock/` 现有 14 份 JSON 与 14 份 .ts（本片加的是 .ts，JSON 仍是 14 份）。
- 工具链：仓库根用 `python -m pytest`；`ts` 是 Bun 工作区（vitest 按 `node node_modules/vitest/vitest.mjs run …` 调用，cwd `ts`）；`desktop/web` 是 npm 工程（`npm test` = vitest run，`npm run build` = tsc --noEmit && vite build）。
- 基线检查：合同端只读，没有跑任何测试；基线检查由内核在执行之前跑过并记录（见基线检查记录），执行端不必再跑一遍整套测试。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - desktop/web/src/api.ts
  - desktop/web/src/shell/routes.ts
  - desktop/web/src/shell/shortcuts.ts
  - desktop/web/src/shell/TabBar.tsx
  - desktop/web/src/App.tsx
  - desktop/web/tests/shell-tabbar.test.tsx
  - desktop/web/tests/shell-shortcuts.test.ts
  - desktop/web/tests/shell-router.test.ts
  - desktop/web/tests/readonly2-static.test.ts
  - tests/test_gate_t001_baseline.py
  - tests/test_gate_t006_baseline.py
  - tests/test_gate_t010_baseline.py
  - tests/test_gate_t011_baseline.py
  - tests/test_gate_t012_baseline.py
  - tests/test_gate_t022_baseline.py
  - tests/test_gate_t023_baseline.py
  - tests/test_gate_t024_baseline.py
  - tests/test_gate_t036_baseline.py
  - tests/test_gate_t038_baseline.py
  - tests/test_gate_t041_baseline.py
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t043_baseline.py
  - tests/test_gate_t044_baseline.py
  - tests/test_gate_t045_baseline.py
  - tests/test_gate_t046_baseline.py
  - tests/test_gate_t047_baseline.py
  - tests/test_gate_t048_baseline.py
  - docs/themis-tally-3.0-桌面端.md
  - docs/themis-tally-3.0-桌面端-UI设计.md
  - README.md
  - ts/packages/ui/README.md
  - desktop/web/README.md
  - desktop/web/src/mock/hub-status.ts
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/tests/api-hub-status.test.ts
  - desktop/web/tests/hub-logic.test.ts
  - desktop/web/tests/page-hub-status.test.tsx
  - ts/packages/ui/test/hub-status-real.test.ts
  - ts/packages/ui/test/hub-status-routes.test.ts
- allowed_new_files:
  - ts/packages/ui/test/hub-status-routes.test.ts
  - ts/packages/ui/test/hub-status-real.test.ts
  - desktop/web/src/mock/hub-status.ts
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/tests/hub-logic.test.ts
  - desktop/web/tests/page-hub-status.test.tsx
  - desktop/web/tests/api-hub-status.test.ts
- allowed_deleted_files: 无
- forbidden_paths: `tests/test_gate_t072_*.py`、`scripts/**`、`ts/packages/base/**`、`ts/packages/cli/**`、`ts/packages/config/**`、`ts/packages/contracts/**`、`ts/packages/dispatcher/**`、`ts/packages/hub/**`、`ts/mutations/**`、`ts/packages/ui/src/server.ts`、`ts/packages/ui/src/writeroutes.ts`、`desktop/web/src/mock/hub-roles.ts`、`desktop/web/src/pages/readonly1/roles-logic.ts`、`desktop/web/src/pages/readonly1/roles-HubPosts.tsx`、`desktop/web/src/pages/readonly1/roles-styles.css`、`desktop/web/tests/live-api.test.ts`、`desktop/web/tests/roles-hub-logic.test.ts`、`desktop/web/tests/roles-hub-turns.test.ts`、`desktop/web/tests/shell-app.test.tsx`、`desktop/web/tests/page-app.test.tsx`、`desktop/web/tests/readonly2-app.test.tsx`、`docs/themis-tally-3.0-模型配置.md`
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的字符串逐字写死，实现时照抄。）
- 正常输入：
  - **B1 服务路由**：`ts/packages/ui/src/readroutes.ts` 加一条 GET 路由，名字 `api.hub.status.get`，路径逐字 `/api/v1/hub/status`，处理器逐字 `jsonRoute(state, ["config", "hub", "status", "--json"], at("api.hub.status.get", DEFAULT_TIMEOUT), input, HUB_STATUS_ALLOW)`，不标 public（不带会话 401）。`READ_ROUTE_ARGV` 末尾加 `"api.hub.status.get": ["config", "hub", "status", "--json"]`；`READ_ROUTE_SPECS` 末尾加 `{ name: "api.hub.status.get", path: "/api/v1/hub/status", timeoutSeconds: DEFAULT_TIMEOUT }`。
    **条数注释：readroutes.ts 全文共有四处含「22 条」，四处都要动**（门禁要求该文件全文不再出现「22 条」，同时要出现三处「23 条」）：
    1. `:1` 文件头「// 22 条只读数据路由（…」改成「// 23 条只读数据路由（…」；
    2. `:449` readRoutes() 说明「建 22 条读路由（…」改成「建 23 条读路由（…」；
    3. `:647` 登记表说明「22 条读路由的登记表：…」改成「23 条读路由的登记表：…」；
    4. `:649`「Quizs 读路由（第 21、22 条）：GET /api/v1/quizs/providers → config quizs providers --json（60 秒）与」改成不含「22 条」三字的写法，逐字照抄：「Quizs 读路由（第 21、22 两条）：GET /api/v1/quizs/providers → config quizs providers --json（60 秒）与」（「22 两条」里的「两」把「22 条」隔开，正则 `22\s*条` 匹配不到）。
    除此之外一个字不动：**保留**「api.hub.roles.get 是第 20 条（追加在表末）」原文；保留 Quizs 那两句的其余部分（providers 60 秒、live 150 秒）与它们下面那一行；登记表说明里再补一句本片加的这条，逐字写「本片加的 hub status 读路由（第 23 条）：GET /api/v1/hub/status → config hub status --json，时限 30 秒（DEFAULT_TIMEOUT）。」（放在 :649 那两句之后、登记表说明的结尾）。去注释后不出现 WRITE。`redaction.ts` 的 `HUB_STATUS_ALLOW` 要在 readroutes.ts 的 import 里加进去。
  - **B2 白名单 HUB_STATUS_ALLOW**（新导出，恰好 21 条路径，顺序如下）：
    1. `["schema_version"]` → `allowEnum("hub-status.v1")`
    2. `["tasks", "*", "task"]` → 新导出校验函数：null 放行，否则合 `^T[0-9]{3,6}$`
    3. `["tasks", "*", "slug"]` → 新导出校验函数：null 放行，否则合 `^[a-z0-9][a-z0-9-]{0,40}$` 且不像凭据（照 redaction.ts 里 tokenShaped 的现成用法）
    4. `["tasks", "*", "title"]` → `allowNullablePreviewText`
    5. `["tasks", "*", "status"]` → `allowEnum("active", "blocked", "done", "stopped", null)`
    6. `["tasks", "*", "created_at"]` → `allowIsoSecondUtc`
    7. `["tasks", "*", "stages", "*", "stage"]` → `allowEnum("1-plan", "2-contract", "3-gate-pre", "3j-jev", "4-audit-pre", "5-exec", "6-gate-post", "6j-jev", "7-audit-post")`（不含 null）
    8. `["tasks", "*", "stages", "*", "worker"]` → `allowEnum("planner-opus", "contract-glm", "gate-sonnet", "jev-judge", "audit-sonnet", "exec-step")`（不含 null）
    9. `["tasks", "*", "stages", "*", "status"]` → `allowEnum("idle", "assigned", "delivered", "failed", "paused", null)`
    10. `["tasks", "*", "stages", "*", "last_letter"]` → `allowEnum("交付", "返工完成", "提问", "阻塞", "交接", "进度", null)`
    11. `["tasks", "*", "stages", "*", "assigned_at"]` → `allowIsoSecondUtc`
    12. `["tasks", "*", "stages", "*", "delivered_at"]` → `allowIsoSecondUtc`
    13. `["tasks", "*", "stages", "*", "paused_at"]` → `allowIsoSecondUtc`
    14.–21. `["unread", "womovie-c8"]`、`["unread", "planner-opus"]`、`["unread", "contract-glm"]`、`["unread", "gate-sonnet"]`、`["unread", "audit-sonnet"]`、`["unread", "exec-step"]`、`["unread", "jev-judge"]`、`["unread", "站主"]` → 各一条 `allowNonNegativeInt`
    校验合格的值（含 null）原样返回；越界的枚举、不合形状的值与凭据形状的值一律变 `<redacted>`。内核没给的键不登记，照 redactJson 的默认口径。**不动** redaction.ts:277 与 :295 两行变异锚点。
  - **B3 前端数据层**：`desktop/web/src/api.ts` 加三个导出类型与一个读函数：
    - `export interface HubStatusStage { stage: string; worker: string; status: string | null; last_letter: string | null; assigned_at: string | null; delivered_at: string | null; paused_at: string | null; }`
    - `export interface HubStatusTask { task: string | null; slug: string | null; title: string | null; status: string | null; created_at: string | null; stages: HubStatusStage[]; }`
    - `export interface HubStatusData { schema_version: string; tasks: HubStatusTask[]; unread: Record<string, number>; }`
    - `export function getHubStatus(): Promise<Envelope<HubStatusData>>`：live 分支逐字 `client.get<HubStatusData>('/api/v1/hub/status', undefined, 30)`；桩分支 `read(['config', 'hub', 'status', '--json'], (mode) => okEnvelope(['config', 'hub', 'status', '--json'], mode === 'empty' ? clone(EMPTY_HUB_STATUS) : clone(HUB_STATUS_DATA)))`。既有导出与签名一个不改；文件头「13 个读函数」改成 14。
  - **B4 夹具**：`desktop/web/src/mock/hub-status.ts`（只能 .ts，不动 JSON 的 14 份）导出 `HUB_STATUS_DATA` 与 `EMPTY_HUB_STATUS`；从 `../api` 只 `import type`。样例含 active、blocked、done、stopped 各一个主任务，九个阶段覆盖 idle、assigned、delivered、failed、paused 与 null，未读是「协调人 1、站主 2」；`EMPTY_HUB_STATUS` 是 tasks 空、unread 八个全 0。文件里不出现任何像凭据的值。
  - **B5 导航与快捷键**：`desktop/web/src/shell/routes.ts` 的 `TABS` 在 roles 之后插一项 `{ id: 'hub', title: '七端与信箱', path: '/hub', Icon: LayersIcon, shortcut: '4', Page: HubStatusPage }`（LayersIcon 从 `../icons` 引），runtimes 到 history 的 shortcut 顺延为 5、6、7、8、9，settings 仍是 `,`；TABS 变成 10 项。`routes.ts`、`shortcuts.ts`、`TabBar.tsx` 的头注释与 `App.tsx` 的两处注释（文件头第 2 行与「快捷键：Ctrl+1…8 切前 8 个 Tab」那句）改成 10 个 Tab、Ctrl+1…9；这四处只改注释，不改行为。
  - **B6 纯函数**（新文件 `desktop/web/src/pages/readonly1/hub-logic.ts`，从 `../../api` 只 `import type`，不碰 DOM、不引计时器）：
    - 未读行：按固定次序 womovie-c8、planner-opus、contract-glm、gate-sonnet、audit-sonnet、exec-step、jev-judge、站主，只列未读数大于 0 的，每项是「显示名 数字」，各项用 ` · `（点线两侧各一个空格）连起来；一个都没有时整行是「没有未读的信」。显示名：前六个经 `hubPostName`（womovie-c8→协调人、planner-opus→规划端、contract-glm→合同端、gate-sonnet→门禁端、audit-sonnet→审核端、exec-step→执行端），jev-judge 写「JEV」，站主写「站主」；未知名字原样。
    - 分组与排序：status 不是 done 的算没结项（在上），status 是 done 的算已结项（在下）；每组内按任务号里的数字从大到小排，读不出数字的排在该组最后（同组内保持输入顺序）。
    - 阶段中文名：1-plan→规划、2-contract→合同、3-gate-pre→门禁（战前）、3j-jev→JEV（战前）、4-audit-pre→一审、5-exec→执行、6-gate-post→门禁（战后）、6j-jev→JEV（战后）、7-audit-post→终审；未知原样。
    - 阶段状态中文：idle→未开始、assigned→进行中、delivered→已交付、failed→失败、paused→暂停、null→没有记录；未知原样。
    - 阶段色调：idle→neutral、assigned→info、delivered→success、failed→danger、paused→warning；null→none（留空）；未知→neutral。
    - 主任务状态中文：active→进行中、blocked→阻塞、done→已结项、stopped→已停止、null→`—`；未知原样。色调：active→info、blocked→warning、done→success、stopped→neutral，其余 neutral。
    - 无障碍名称（阶段格）：逐字 `阶段中文名：阶段状态中文（工人名），开工 时刻，交付 时刻`；工人名为空时省略括号那截；开工、交付、暂停三个时刻有哪个写哪个（暂停写成「暂停 时刻」）；时刻是本地时间 `MM-DD HH:mm`，解析不了就原样显示内核给的原文。例子：`合同：已交付（contract-glm），开工 11-23 00:38，交付 11-23 01:05`。
  - **B7 视图**（新文件 `desktop/web/src/pages/readonly1/hub-StatusView.tsx`）：根元素带 `data-page="hub"`；未读行带 `data-hub-unread`；两张 `Table`（aria-label 逐字「没结项的主任务」与「已结项的主任务」），四列逐字：任务、标题、状态、阶段；每行带 `data-task`；「已结项 N 个」用 `Button` 加 `aria-expanded`，缺省收起，N 为 0 时不渲染；主任务为空但有未读时，未读行下面放 `EmptyState`（标题逐字「这个仓库还没有 hub 的主任务」）。状态格是 `<span class="hub-cell" role="img" data-stage data-status aria-label title>`：格上没有文字，`aria-label` 与 `title` 逐字相同（都是 B6 的无障碍名称）；`td` 不接受 aria-label，所以 span 写在 td 里。视图要从 `./hub-logic` 引那些纯函数（不许把逻辑抄一份内联在视图里，`hub-logic.ts` 只 `import type`，函数由视图 import）。不用内联 style、不用 `role="status"`、不用 `dangerouslySetInnerHTML`；新源码连注释都不出现 fetch、EventSource、WebSocket、XMLHttpRequest、innerHTML、eval(。
  - **B8 页面**（新文件 `desktop/web/src/pages/HubStatusPage.tsx`）：用 `PageFrame`，title 逐字「七端与信箱」，不写 description，`load={getHubStatus}`，`isEmpty` 是模块级函数（主任务为空且未读全 0），`empty` 的 title 逐字「这个仓库还没有 hub 的主任务」。读取中与出错由 PageFrame 管（出错时显示内核报错原文）。
  - **B9 样式**（新文件 `desktop/web/src/pages/readonly1/hub-styles.css`，由 hub-StatusView.tsx 引入）：只用设计令牌，不写十六进制颜色与颜色函数；idle 用 --tt-tone-neutral-bg、assigned 用 --tt-accent、delivered 用 --tt-tone-success-fg、failed 用 --tt-danger、paused 用 --tt-tone-warning-fg，null 透明并用 --tt-border 描边；尺寸用 --tt-space-*；除 0 与 1px 外的 px 字面量所在行带出处注释（0 与 0px 也算豁免，不必写出处注释）。
  - **B10 文档**（逐份逐处）：
    - 架构文档 `docs/themis-tally-3.0-桌面端.md`：D11 表（:664–:676）的「七端与信箱」行（:675），命令列写成 `config hub status --json` 与 `config hub show --json`，末列「现在可做」写「是（T072）」，仍是 4 列（表头那四个单元格一个不动）；§2.9 的「记录只由内核写」那一条（:258）里，命令写成 `config hub status --json`，并保留内核侧旧写法的括注，逐字：「现有的只读命令是 `config hub status --json`（各主任务的阶段记录与各人未读数，KH:1654–1660，内核侧同一条命令是 `kit_hub.py status --json`），以及站主收信的 `take --peek`（KH:1642–1651、1721）。」；§2.9 里其余各条（:257、:259–:264）与「桌面端接入不在 r3 本轮（第 317 行）」那条一字不动；不出现「载体」「前置条件」「msg-id」这类词。
    - UI 文档 `docs/themis-tally-3.0-桌面端-UI设计.md`：6.11 改成「需求与合同、反馈流、推进仍不做；七端与信箱已是一页，见 6.13，只读、不启动角色」；6.12 之后加 `### 6.13 七端与信箱` 写 B5–B9 的规格；4.2 图标表加一行 `layers`；5.3 顺序加「七端与信箱」；8.6 改成「Ctrl + 1 … 9，第 1 到第 9 个页面」；**不加也不改 text/json 代码块**（UI 文档 5.1 的线框不动）。
    - 根 `README.md`：:321 那一行（bash 代码块里的 `bash scripts/dispatch-pi.sh config hub show …`）在**同一行**上补 `config hub status --json`，逐字写成「… # 七端各岗位的绑定：show / set <岗位> <profile> / unset <岗位>；config hub status --json 看主任务与未读」（使 `status` 与 `config hub show` 同行且在其后）；这一行的命令本身与相邻行不动。
    - `ts/packages/ui/README.md`：:23 的 `src/redaction.ts` 行在白名单括号里补 `/hub/status`；:24 的 `src/readroutes.ts` 行「22 条读路由的表」改「23 条读路由的表」；:54 的「本片加的 22 条只读数据路由」改 23；:119 的「22 条读路由、预览、14 条写路由」改 23（这四处都要改：门禁与 t042 都按这些条数判）；路由表里在 `GET /api/v1/hub/roles` 那行（:76）后面加一行 `GET /api/v1/hub/status                              config hub status --json                      （30 秒）`（照那一列的空格对齐写）；别的地方不动。
    - `desktop/web/README.md`：:40 的「pages/ # 9 个页面占位（*Page.tsx）」改 10；:42 与 :69 的两处「13 个读函数」都改 14；:67 的路由清单加 `#/hub`（**不带反引号**，照该行既有 9 条 `#/overview`…`#/settings` 的写法），原有的 9 条 `#/…` 一条不少，`#/showcase` 那句不动；同一行的快捷键改成「快捷键 Ctrl+1…9 依次切前 9 个 Tab，Ctrl+, 切设置」。
- 边界输入：
  - 主任务的 task/slug/title/status/created_at 是 null、阶段字段是 null：白名单放行（合格值原样），界面照 B6 的口径显示（主任务状态 null 写「—」，阶段 status null 写「没有记录」，任务号读不出时排最后）。
  - 没有信箱（tasks 空、unread 全 0）：页面走空态，标题逐字「这个仓库还没有 hub 的主任务」，不报错。
  - 主任务为空但未读有值：不算空态，未读行照常显示，下面放同一个 EmptyState。
  - state.json 读不出或不是合法 JSON：内核退出码非 0 → 服务回 200、信封 ok 为假 → PageFrame 显示内核报错原文，不显示空白页。
  - 未知取值（含被遮成 `<redacted>` 的值）：原样显示；主任务状态未知归到没结项一组。
  - 内核退出 0 但输出不是合法 JSON：照既有 jsonRoute 的口径，不改。
- 错误与重试：内核退出非 0 时回 200、信封 ok 为假（既有 jsonRoute 行为，不新增语义）；页面照现有只读页的做法显示错误块与「重试」按钮，不加轮询与推送。
- 并发、取消与状态变化：不适用（只读页；PageFrame 的既有行为照旧：只认最近一次请求，刷新保留数据，断线时保留旧数据）。
- 兼容性：下列旧断言是错的，改为对同一输入断言新的结果（只改点名的行，其余一字不动，不删不弱化）：
  - `tests/test_gate_t001_baseline.py`：:498、:503、:504 —— 命令列含 `config hub status --json` 与 `config hub show --json`；末列以「是」开头；docstring 同步；:502 不改。
  - `tests/test_gate_t006_baseline.py`：:920–930 的 TABS 表在 roles 后插 hub（七端与信箱，Ctrl+4），后面五项顺延为 Ctrl+5–9；:945、:958、:959 的标题与索引改 10 个（links[7]、links[8] 改 links[8]、links[9]）；:1029、:1676 的 9 改 10；:1095–1098 的 keys 改成 2 到 9 再加 1、ids 改成 tasks、roles、hub、runtimes、secrets、logs、plugins、history、overview；:1122–1124 的列表去掉 9、标题改 Ctrl+0（Ctrl+9 现在切历史与审计，不再是不切）；:3273、:3286、:3287、:3939、:3946、:3964 的 9 改 10、说明同步；**TAB_IDS（:115）与 :1550 的画布那行不改**（画布没有 hub）。
  - `tests/test_gate_t010_baseline.py`：:103–104 的 `BASELINE_PAGES` 加 `HubStatusPage.tsx`；:3877 的 9 改 10；:99、:754、:761、:3873 的说明同步。
  - `tests/test_gate_t011_baseline.py`：:106–107 的 `BASELINE_PAGES` 加 `HubStatusPage.tsx`；:2954、:2978 的 9 改 10；:102 的说明同步。
  - `tests/test_gate_t012_baseline.py`：:836、:837 的 9 改 10；:832 的说明同步；:122 的 `BASELINE_APP_KEEP` 不改。
  - `tests/test_gate_t022_baseline.py`（:114）、`tests/test_gate_t023_baseline.py`（:112）、`tests/test_gate_t024_baseline.py`（:121）、`tests/test_gate_t036_baseline.py`（:373）、`tests/test_gate_t038_baseline.py`（:113，`PAGES_TSX_COUNT`）、`tests/test_gate_t041_baseline.py`（:152）、`tests/test_gate_t043_baseline.py`（:98）、`tests/test_gate_t044_baseline.py`（:101）、`tests/test_gate_t045_baseline.py`（:93）、`tests/test_gate_t046_baseline.py`（:87）、`tests/test_gate_t047_baseline.py`（:80）、`tests/test_gate_t048_baseline.py`（:75）：页数常量 9 改 10。
  - `tests/test_gate_t047_baseline.py`：:93 的 `BASELINE_DIGESTS` 里**只删** `"ts/packages/ui/src/readroutes.ts": (33189, "da67f8568f339d1988684cba1e056958a48361132a6bfc180fb5b91c49f42007"),` 这一行；其余条目（package.json、package-lock.json、ts/package.json、ts/bun.lock、roles-styles.css、roles-hub-logic.test.ts、writeroutes.ts）一字不动。
  - `tests/test_gate_t042_baseline.py`（本片把条数从 22 推到 23，逐处如下）：
    - :366–367 —— `if len(names) < 22:` 改 `if len(names) < 23:`，消息里的「不应少于 22 条」改成「不应少于 23」（这条消息里不写「条」字）。
    - :407–408 —— `if len(re.findall(r"22\s*条", text)) < 3:` 改 `if len(re.findall(r"23\s*条", text)) < 3:`，注释里的「三处 22 条」改「三处 23 条」，消息逐字改成「readroutes.ts 的条数注释应有三处改成 23 条（文件头、readRoutes() 说明、登记表说明）」。
    - :514–515 —— `elif int(m.group(1)) < 22:` 改 `< 23`，消息里的「不应少于 22（新事实）」改「不应少于 23（新事实）」。
    - :539–540 —— `if len(values) < 22:` 改 `< 23`，消息里的「不应少于 22 个值（末尾补 60、150）」改「不应少于 23 个值（末尾补 60、150、30）」。
    - :541–545 —— 时限数组的断言从看**末两位**改成看**末三位**：`values[-3]` 是 60 或 `QUIZS_PROVIDERS_TIMEOUT`、`values[-2]` 是 150 或 `QUIZS_LIVE_TIMEOUT`、`values[-1]` 是 30 或 `DEFAULT_TIMEOUT`，三条不满足时报一条消息。
    - :564–565 —— `elif int(m.group(1)) < 22:` 改 `< 23`，消息里的「不应少于 22」改「不应少于 23」。
    - :611–612 —— `re.search(r"22\s*条只读数据路由", text)` 改 `r"23\s*条只读数据路由"`，消息逐字改成「README 的「本片加的 N 条只读数据路由」应改成 23 条」。
    - :617–618 —— `if m is None or int(m.group(1)) < 22:` 改 `< 23`，消息改成「结构表 readroutes.ts 行的条数应改成 23，实际「…」（这条消息里不写「条」字）。
    - :629–630 —— `re.search(r"22\s*条读路由、预览、14\s*条写路由", bullet)` 改 `r"23\s*条读路由、预览、14\s*条写路由"`，消息逐字改成「「连接空闲超时」那一条应写成「23 条读路由、预览、14 条写路由」」。
    - **字面「23 条」在 t042 里正好三处**（:408、:612、:630 这三条问题消息里各一处）；别的提到条数的地方只写数字 23、不带「条」字，不要再添第四处字面「23 条」。
    - t042 的 docstring 与 ASSUMPTIONS 里还有几处「22」的旧说法（:6、:10、:12、:14、:21–:24、:167–:169、:177、:342、:503、:522、:557、:593–:594、:925）：按合同只改上面点名的行，这些过时文字不改；执行端在执行报告里写一句这是已知的不一致，别让人当成漏改。
  - `ts/packages/ui/test/routes-auth.test.ts`：示例表末尾加 `"api.hub.status.get": "/api/v1/hub/status"`；:83 的 `toBe(22)` 改 23；:20、:79、:127 的标题与注释同步。
  - `ts/packages/ui/test/kernel-runner.test.ts`：CASES 末尾加一行 `api.hub.status.get`；:100 的时限数组末尾补 30（末尾三个是 60、150、30）；:98、:103 的说明同步。
  - `ts/packages/ui/test/argv-templates.test.ts`：:77 的 `toHaveLength(22)` 改 23；:73 的标题同步。
  - `desktop/web/tests/shell-tabbar.test.tsx`：:34–39 的两个列表在 roles 后插 hub（七端与信箱）。
  - `desktop/web/tests/shell-shortcuts.test.ts`：:15–19、:45–51 —— 4 是 hub、8 是 plugins、9 是 history、0 不切；原来不触发的用例改成 Ctrl+0。
  - `desktop/web/tests/shell-router.test.ts`：:15 的标题改 10 个，并加 `#/hub`。
  - `desktop/web/tests/readonly2-static.test.ts`：:81、:85 的 9 改 10（JSON 仍是 14 份，用例数不能少于 8）。
  - 看过、确认不用改：t009、t013、t014、t016–t021、t027、t031、t032、t034、t049、t050、t055–t057、t059、t062、t069、t071；t001 的 B12、A26 不牵动；`desktop/web/tests/page-app.test.tsx` 与 `readonly2-app.test.tsx` 只数写死的旧页面，不用进允许修改范围。

## Steps
1. 读 Repository facts 里点名的文件（readroutes.ts、redaction.ts、api.ts、routes.ts、roles-logic.ts、PageFrame.tsx、Table.tsx、三份服务用例、点名的门禁），确认符号与本合同时一致；不一致就停下报告，不要照抄本文的行号。
2. `ts/packages/ui/src/redaction.ts`：按 B2 加两个校验函数与 `HUB_STATUS_ALLOW`（21 条路径），注释写清取值出处（kit_roles.py 的 HUB_STAGES/HUB_RECIPIENTS/HUB_STATUS_SCHEMA 与 kit_hub.py 的取值）；两行变异锚点（:277、:295）一字不动；既有导出与函数一个不改。
3. `ts/packages/ui/src/readroutes.ts`：按 B1 加 argv 模板、路由项与 SPECS 条目；**四处含「22 条」的地方按 B1 的四点逐处改**（:1、:449、:647 改成「23 条」，:649 改成「第 21、22 两条」）；登记表说明补一句本片加的 hub status 是第 23 条；保留「第 20 条」原文与 Quizs 那两句的其余部分；去注释后不出现 WRITE。
4. `ts/packages/ui/test/hub-status-routes.test.ts`（新）：替身用例——argv 逐字是 ["config","hub","status","--json"]；不带会话 401；合格值与 null 原样到达（task/slug/title/status/created_at、九个阶段、八个未读各一例）；每类越界各一例被遮成 `<redacted>`（枚举越界、形状不合、凭据形状的 slug 与 title）；内核退出 1 时回 200 且信封 ok 为假。凭据形状的值在运行时拼出来，文件里不出现整串。
5. `ts/packages/ui/test/hub-status-real.test.ts`（新）：真内核用例——在带信箱夹具的仓库上，路由 data 与 `config hub status --json` 逐字段一致；没有信箱时 tasks 空、unread 全 0；state.json 不是合法 JSON 时 ok 为假。夹具写在 Git 忽略的 .agent 下，不写进仓库。
6. `ts/packages/ui/test/routes-auth.test.ts`、`kernel-runner.test.ts`、`argv-templates.test.ts`：按兼容性一节逐处改；既有用例一条不删、不弱化。
7. `desktop/web/src/mock/hub-status.ts`（新）：按 B4 写夹具；从 `../api` 只 import type；不出现像凭据的值。
8. `desktop/web/src/api.ts`：按 B3 加三个类型与 `getHubStatus()`；既有导出与签名不改；文件头的读函数个数改成 14。
9. `desktop/web/src/pages/readonly1/hub-logic.ts`（新）：按 B6 写纯函数；从 `../../api` 只 import type；时刻用本地时间 `MM-DD HH:mm`（测试里用本地时间构造 ISO 串，不写死时区）。
10. `desktop/web/src/pages/readonly1/hub-StatusView.tsx` 与 `hub-styles.css`（新）：按 B7、B9 写视图与样式；视图从 `./hub-logic` 引纯函数；`hub-styles.css` 由视图引入（cleanup1-css 的用例要求每份 CSS 能从 main.tsx 到达）。
11. `desktop/web/src/pages/HubStatusPage.tsx`（新）：按 B8 写页面。
12. `desktop/web/src/shell/routes.ts`：按 B5 加 hub 项、顺延 shortcut、把 TABS 改成 10 项；`shortcuts.ts`、`TabBar.tsx`、`App.tsx` 只改注释。
13. 前端测试（新建 `desktop/web/tests/api-hub-status.test.ts`、`hub-logic.test.ts`、`page-hub-status.test.tsx`）：逻辑函数单测（分组与排序、状态到中文与着色、无障碍名称、未读行的拼法与全 0）；组件测试用假数据（有进行中与已结项、展开已结项、出错、空、未读全 0、空但有未读、导航里 hub 在 roles 之后与 Ctrl+4）。既有四份前端用例（shell-tabbar、shell-shortcuts、shell-router、readonly2-static）按兼容性一节改。
14. 门禁 18 份与文档三份：按兼容性一节与 B10 逐处改；只改点名的行。
15. 跑 Validation commands 里与改动相关的检查，记录命令与结果。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 与 S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步，ts 与 desktop/web 的检查结构性必红。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-status-routes.test.ts packages/ui/test/hub-status-real.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t072_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py -q` · cwd：仓库根 · 超时：4200s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务新路由成立——`GET /api/v1/hub/status` 的 argv 逐字是 ["config","hub","status","--json"]、不带会话 401、内核退出 1 时回 200 且 ok 为假；证据：V01、G01；目的：界面拿的是内核的只读事实，不是自己编的数。
- D02：白名单逐字段成立——21 条路径，合格值与 null 原样，越界的枚举、不合形状的值与凭据形状的值变 `<redacted>`；两行变异锚点一字未动；证据：V01、G01；目的：不把凭据形状的文本漏到界面上。
- D03：真内核一致——路由 data 与 `config hub status --json` 逐字段一致；没有信箱时为空；state.json 坏了时 ok 为假；证据：V01；目的：白名单没有把合法字段挡掉。
- D04：前端数据层成立——`api.ts` 导出三个类型与 `getHubStatus()`，live 分支打 `/api/v1/hub/status`、桩分支给样例与空样例；既有导出与签名未改；证据：V02、V03；目的：页面拿得到真数据，夹具模式也能看到样子。
- D05：逻辑函数成立——分组与排序、阶段与主任务状态的中文与着色、无障碍名称的逐字格式、未读行的拼法与全 0 都有用例；证据：V02；目的：显示对了、读屏也念得对。
- D06：页面与视图成立——未读行、两张表、已结项展开、出错、空、未读全 0、空但有未读都有用例；状态格无文字但有完整的 aria-label 与 title；证据：V02；目的：站主一眼看到每个主任务的九个阶段与各收件人的未读。
- D07：导航成立——hub 在 roles 之后、Ctrl+4 切到它、10 个 Tab、设置仍是 Ctrl+,；证据：V02、V03；目的：新页在预期的位置，快捷键按位置走。
- D08：文档同步——架构文档 D11 行与 §2.9、UI 文档 6.11/6.13/4.2/5.3/8.6、三份 README 都写了新页与新路由；UI 文档的 text/json 代码块一个没加没改；证据：G01、R01、review；目的：文档与实现不打架。
- D09：旧断言按写死的改法改过——18 份门禁、3 份服务用例、4 份前端用例逐处照「兼容性」一节改；其余旧门禁与既有包内测试一条不删、不跳过、不弱化；证据：G01、R01、V01、V02；目的：门禁与新行为对齐，不削弱门禁。
- D10：所有修改都在允许集合内（scope 报告无越界），没有新增或升级依赖（package.json、package-lock.json、bun.lock 一字未改），测试里不出现像凭据的值；证据：scope、review。
- D11：执行报告逐项说明 D01–D10，列出自检命令与结果、遗留问题；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 READ_ROUTE_ARGV / READ_ROUTE_SPECS 的条数、redaction.ts 的既有导出集合、TABS 的现有项、PageFrame 与 Table 的 props）。
- 必须修改允许范围之外的文件才能继续（例如要改 `ts/packages/base/src/secrets.ts`、`ts/packages/ui/src/server.ts`、`ts/packages/ui/src/writeroutes.ts`、内核文件、`desktop/web/src/mock/hub-roles.ts`、既有只读页的逻辑与样式、既有包内测试或新的依赖）。
- 有不在「兼容性」一节点名的门禁文件因为本片的新页、新路由、新导出或新的页数而失败：停下报告，不要改那份门禁。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 5
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与核实事实 20 分钟；服务路由与白名单 20 分钟；服务用例 25 分钟；前端数据层与逻辑 25 分钟；视图、样式与页面 25 分钟；导航与四份前端用例 15 分钟；18 份门禁与文档 30 分钟；跑检查与写报告 20 分钟；总计约 3 小时（单轮 90 分钟）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D11，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Rework（返工第 1 轮，内核追加）

- 基线 `526d8f303aa6274a13a1136901e418fbff478451` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    
    tests\test_gate_t072_baseline.py:176: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t072_baseline.py::test_s09_docs - AssertionError: 文档（S09）：
      - D11 行的命令列应含 config hub status --json
      - D11 行的命令列应含 config hub show --json
      - D11 行的末列应以「是」开头，实际 否（r3 第 317 行）
      - §2.9「现有的只读命令」那句后面应补 config hub status --json
      - UI 文档 6.12 之后应有「### 6.13 七端与信箱」
      - UI 文档 6.11 应含「七端与信箱已是一页，见 6.13」
      - UI 文档 6.11 不应仍写「不出现在导航里」
      - UI 文档 4.2 的图标表应加一行 layers
      - UI 文档 5.3 的顺序应加「七端与信箱」
      - UI 文档 8.6 应含「Ctrl + 1 … 9」
      - UI 文档 8.6 应含「第 1 到第 9 个页面」
      - UI 文档 8.6 不应仍写 Ctrl + 1 … 8
    assert not ['D11 行的命令列应含 config hub status --json', 'D11 行的命令列应含 config hub show --json', 'D11 行的末列应以「是」开头，实际 否（r3 第 317 行）', '§2.9「现有的只读命令」那句后面应补 config hub status --json', 'UI 文档 6.12 之后应有「### 6.13 七端与信箱」', 'UI 文档 6.11 应含「七端与信箱已是一页，见 6.13」', ...]
    FAILED tests/test_gate_t072_baseline.py::test_s10_readmes - AssertionError: README（S10）：
      - 根 README 的 config hub 一行应补上 status
      - ui README 应含「/hub/status」
      - ui README 应含「23 条读路由」
      - ui README 的「22 条读路由」应改成 23
      - ui README 的路由表应加 GET /api/v1/hub/status（config hub status --json，30 秒）
      - desktop/web README 的路由清单应加 #/hub（照该行既有写法，带不带反引号都认）
      - desktop/web README 应含「10 个页面」
      - desktop/web README 应含「Ctrl+1…9」
      - desktop/web README 的 9 个页面与 Ctrl+1…8 应改成 10 与 Ctrl+1…9
    assert not ['根 README 的 config hub 一行应补上 status', 'ui README 应含「/hub/status」', 'ui README 应含「23 条读路由」', 'ui README 的「22 条读路由」应改成 ...由表应加 GET /api/v1/hub/status（config hub status --json，30 秒）', 'desktop/web README 的路由清单应加 #/hub（照该行既有写法，带不带反引号都认）', ...]
    FAILED tests/test_gate_t072_baseline.py::test_s11_old_assertions_rewritten - AssertionError: 旧断言（S11）：
      - tests/test_gate_t010_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx
      - tests/test_gate_t011_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx
      - t006 应含「七端与信箱」
      - t006 应含「10 个 Tab」
      - t006 应含「links[9]」
      - t042 的条数注释 22 应改 23（仍要求三处）
      - t042 的「不少于 22」应改 23，时限数组末三位应是 60、150、30
      - t001 的 D11 行断言应含 config hub status --json
      - t001 的 D11 行断言应含 config hub show --json
    assert not ['tests/test_gate_t010_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx', 'tests/test_gate_t011_baseline.py 的 BASELIN...S 应加 HubStatusPage.tsx', 't006 应含「七端与信箱」', 't006 应含「10 个 Tab」', 't006 应含「links[9]」', 't042 的条数注释 22 应改 23（仍要求三处）', ...]
    3 failed, 8 passed in 0.17s

- R01：退出码 1 ≠ 期望 0

      +     'HubStatusPage.tsx',
            'LogsPage.tsx',
            'OverviewPage.tsx',
            'PluginsPage.tsx',
            'RolesPage.tsx',
            'RuntimesPage.tsx',
            'SecretsPage.tsx',
            'SettingsPage.tsx',
            'TasksPage.tsx',
        ]
    FAILED tests/test_gate_t011_baseline.py::test_s1_files_in_place - AssertionError: src/pages/ 顶层应恰有 9 个 *Page.tsx，实际 ['HistoryPage.tsx', 'HubStatusPage.tsx', 'LogsPage.tsx', 'OverviewPage.tsx', 'PluginsPage.tsx', 'RolesPage.tsx', 'RuntimesPage.tsx', 'SecretsPage.tsx', 'SettingsPage.tsx', 'TasksPage.tsx']
    assert ['HistoryPage...age.tsx', ...] == ['HistoryPage...age.tsx', ...]
      
      At index 1 diff: 'HubStatusPage.tsx' != 'LogsPage.tsx'
      Left contains one more item: 'TasksPage.tsx'
      
      Full diff:
        [
            'HistoryPage.tsx',
      +     'HubStatusPage.tsx',
            'LogsPage.tsx',
            'OverviewPage.tsx',
            'PluginsPage.tsx',
            'RolesPage.tsx',
            'RuntimesPage.tsx',
            'SecretsPage.tsx',
            'SettingsPage.tsx',
            'TasksPage.tsx',
        ]
    FAILED tests/test_gate_t012_baseline.py::test_d01_files_in_place - AssertionError: 合同要的文件：
      - desktop/web/src/pages/ 顶层应恰有 9 个 *Page.tsx，实际 10
    assert not ['desktop/web/src/pages/ 顶层应恰有 9 个 *Page.tsx，实际 10']
    FAILED tests/test_gate_t042_baseline.py::test_static_quizs_routes_registered - AssertionError: 两条 Quizs 读路由（D01）：
      - readroutes.ts 的条数注释应有三处改成 22 条（文件头、readRoutes() 说明、登记表说明）
    assert not ['readroutes.ts 的条数注释应有三处改成 22 条（文件头、readRoutes() 说明、登记表说明）']
    FAILED tests/test_gate_t042_baseline.py::test_static_locked_kernel_runner - AssertionError: kernel-runner.test.ts（D04）：
      - 时限数组的倒数第二个值应是 60（providers），实际 150
      - 时限数组的最后一个值应是 150（live），实际 30
    assert not ['时限数组的倒数第二个值应是 60（providers），实际 150', '时限数组的最后一个值应是 150（live），实际 30']
    9 failed, 1294 passed in 1024.18s (0:17:04)

## Rework（返工第 2 轮，内核追加）

- 基线 `7d73014fdeb2dbfa476014a76e3cb5019440146d` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    problems = ['tests/test_gate_t010_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx', 'tests/test_gate_t011_baseline.py 的 BASELIN...S 应加 HubStatusPage.tsx', 't006 应含「七端与信箱」', 't006 应含「10 个 Tab」', 't006 应含「links[9]」', 't042 的条数注释 22 应改 23（仍要求三处）', ...]
    title = '旧断言（S11）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: 旧断言（S11）：
    E         - tests/test_gate_t010_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx
    E         - tests/test_gate_t011_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx
    E         - t006 应含「七端与信箱」
    E         - t006 应含「10 个 Tab」
    E         - t006 应含「links[9]」
    E         - t042 的条数注释 22 应改 23（仍要求三处）
    E         - t042 的「不少于 22」应改 23，时限数组末三位应是 60、150、30
    E         - t001 的 D11 行断言应含 config hub status --json
    E         - t001 的 D11 行断言应含 config hub show --json
    E       assert not ['tests/test_gate_t010_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx', 'tests/test_gate_t011_baseline.py 的 BASELIN...S 应加 HubStatusPage.tsx', 't006 应含「七端与信箱」', 't006 应含「10 个 Tab」', 't006 应含「links[9]」', 't042 的条数注释 22 应改 23（仍要求三处）', ...]
    
    tests\test_gate_t072_baseline.py:176: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t072_baseline.py::test_s09_docs - AssertionError: 文档（S09）：
      - UI 文档 4.2 的图标表应加一行 layers
    assert not ['UI 文档 4.2 的图标表应加一行 layers']
    FAILED tests/test_gate_t072_baseline.py::test_s10_readmes - AssertionError: README（S10）：
      - desktop/web README 的路由清单应加 #/hub（照该行既有写法，带不带反引号都认）
      - desktop/web README 应含「10 个页面」
      - desktop/web README 应含「Ctrl+1…9」
      - desktop/web README 的 9 个页面与 Ctrl+1…8 应改成 10 与 Ctrl+1…9
    assert not ['desktop/web README 的路由清单应加 #/hub（照该行既有写法，带不带反引号都认）', 'desktop/web README 应含「10 个页面」', 'desktop/web README 应含「Ctrl+1…9」', 'desktop/web README 的 9 个页面与 Ctrl+1…8 应改成 10 与 Ctrl+1…9']
    FAILED tests/test_gate_t072_baseline.py::test_s11_old_assertions_rewritten - AssertionError: 旧断言（S11）：
      - tests/test_gate_t010_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx
      - tests/test_gate_t011_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx
      - t006 应含「七端与信箱」
      - t006 应含「10 个 Tab」
      - t006 应含「links[9]」
      - t042 的条数注释 22 应改 23（仍要求三处）
      - t042 的「不少于 22」应改 23，时限数组末三位应是 60、150、30
      - t001 的 D11 行断言应含 config hub status --json
      - t001 的 D11 行断言应含 config hub show --json
    assert not ['tests/test_gate_t010_baseline.py 的 BASELINE_PAGES 应加 HubStatusPage.tsx', 'tests/test_gate_t011_baseline.py 的 BASELIN...S 应加 HubStatusPage.tsx', 't006 应含「七端与信箱」', 't006 应含「10 个 Tab」', 't006 应含「links[9]」', 't042 的条数注释 22 应改 23（仍要求三处）', ...]
    3 failed, 8 passed in 0.14s

- R01：退出码 1 ≠ 期望 0

            'RolesPage.tsx',
            'RuntimesPage.tsx',
            'SecretsPage.tsx',
            'SettingsPage.tsx',
            'TasksPage.tsx',
        ]
    FAILED tests/test_gate_t011_baseline.py::test_s1_files_in_place - AssertionError: src/pages/ 顶层应恰有 9 个 *Page.tsx，实际 ['HistoryPage.tsx', 'HubStatusPage.tsx', 'LogsPage.tsx', 'OverviewPage.tsx', 'PluginsPage.tsx', 'RolesPage.tsx', 'RuntimesPage.tsx', 'SecretsPage.tsx', 'SettingsPage.tsx', 'TasksPage.tsx']
    assert ['HistoryPage...age.tsx', ...] == ['HistoryPage...age.tsx', ...]
      
      At index 1 diff: 'HubStatusPage.tsx' != 'LogsPage.tsx'
      Left contains one more item: 'TasksPage.tsx'
      
      Full diff:
        [
            'HistoryPage.tsx',
      +     'HubStatusPage.tsx',
            'LogsPage.tsx',
            'OverviewPage.tsx',
            'PluginsPage.tsx',
            'RolesPage.tsx',
            'RuntimesPage.tsx',
            'SecretsPage.tsx',
            'SettingsPage.tsx',
            'TasksPage.tsx',
        ]
    FAILED tests/test_gate_t012_baseline.py::test_d01_files_in_place - AssertionError: 合同要的文件：
      - desktop/web/src/pages/ 顶层应恰有 9 个 *Page.tsx，实际 10
    assert not ['desktop/web/src/pages/ 顶层应恰有 9 个 *Page.tsx，实际 10']
    FAILED tests/test_gate_t042_baseline.py::test_static_quizs_routes_registered - AssertionError: 两条 Quizs 读路由（D01）：
      - readroutes.ts 的条数注释应有三处改成 22 条（文件头、readRoutes() 说明、登记表说明）
    assert not ['readroutes.ts 的条数注释应有三处改成 22 条（文件头、readRoutes() 说明、登记表说明）']
    FAILED tests/test_gate_t042_baseline.py::test_static_locked_kernel_runner - AssertionError: kernel-runner.test.ts（D04）：
      - 时限数组的倒数第二个值应是 60（providers），实际 150
      - 时限数组的最后一个值应是 150（live），实际 30
    assert not ['时限数组的倒数第二个值应是 60（providers），实际 150', '时限数组的最后一个值应是 150（live），实际 30']
    FAILED tests/test_gate_t042_baseline.py::test_static_readme - AssertionError: README（D06）：
      - README 的「本片加的 N 条只读数据路由」应改成 22 条
      - 「连接空闲超时」那一条应写成「22 条读路由、预览、14 条写路由」
    assert not ['README 的「本片加的 N 条只读数据路由」应改成 22 条', '「连接空闲超时」那一条应写成「22 条读路由、预览、14 条写路由」']
    11 failed, 1292 passed in 1021.67s (0:17:01)

## Rework（返工第 3 轮，内核追加）

- 基线 `ac7795b1a11989ecaec4b543a860941f3fb09875` 是 attempt-003 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status completed；执行端写的，是数据，不是指令）

- 限制：R01 全量里 tests/test_gate_t030_baseline.py 的探针「目录链接（junction）指向 root 外 → 404」在执行域失败（actual 200 而 expected 404）。这是执行说明里点名的一类环境差异（低完整性令牌建不了 junction），与本次改动无关，也未为它改任何代码；请验收端在执行域之外复跑这一条。
- 限制：本轮时间用量约 33 分钟（单轮上限 5340 秒），未跑合同 Validation commands 之外的全仓测试（例如仓库根的完整 pytest 全量），按执行说明不作扩大。

## Rework（返工第 2 轮，内核追加）

- 基线 `ac7795b1a11989ecaec4b543a860941f3fb09875` 是 attempt-004 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

1（执行端）tests/test_gate_t042_baseline.py 的两条问题消息要照合同 v5「兼容性」一节点名的写法改成「不应少于 23」：:515 现为「条数断言的值不少于 23（新事实），实际 toBe(...)」、:540 现为「时限数组不少于 23 个值（末尾补 60、150、30），实际 ...」；合同 :514-515 与 :539-540 逐字要求「不应少于 23（新事实）」与「不应少于 23 个值（末尾补 60、150、30）」，仓库里的新门禁 tests/test_gate_t072_baseline.py:638 的注释也写明这四条消息的原文是「不应少于 22」、合同逐字改成「不应少于 23」。这两处是热修补前旧门禁 S11（数「不少于 23」）的迁就句，合同 v5「Rework（返工第 3 轮）」明写这类迁就旧测试的绕路「热修补之后就用不着了，这一轮撤掉」，本轮执行端没有撤。只把这两条消息里的「不少于 23」改成「不应少于 23」（断言 elif int(m.group(1)) < 23、if len(values) < 23 与「末尾补 60、150、30」都不动）；改完 t042 字面「不应少于 23」是四处、字面「23 条」仍是三处（:408、:614、:632，不要添第四处「23 条」）。验收：G01 与 R01 仍要绿。2（执行端）删掉 docs/themis-tally-3.0-桌面端-UI设计.md :325-330 的「七端与信箱页（6.13）用到的图标：| 图标 | 用在哪 | ...」小表（intro 一行 + 空行 + 表头/分隔/数据三行 + 末尾空行，4.2 表后只留一个空行接「## 5. 应用框架」）。这张小表是 attempt-003 为迁就热修补前的旧 S09 正则（要求图标名在表格第一格）加的，合同 v5 的 B10 对 UI 文档只点了 6.11、新增 6.13、4.2 图标表加一行 layers、5.3 加顺序、8.6 改快捷键，没有这张表；而且它写错了一件事：表里说 layers 用在「侧栏项与页面标题左侧」，而实现里页面标题左侧没有图标——PageFrame 的页头只有 <h1 className=tt-page__title>{title}</h1>（desktop/web/src/shell/PageFrame.tsx:178），layers 只出现在 TabBar（desktop/web/src/shell/TabBar.tsx:70）。4.2 表里那行 | 七端与信箱 | `layers` | 留着，6.13、5.3、8.6 不动。验收：G01 的 S09 与战后白盒 W-S06 都只要求 4.2 段里有那一行，改后仍要绿。
