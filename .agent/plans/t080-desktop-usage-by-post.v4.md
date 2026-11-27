# TASK: t080-desktop-usage-by-post

<!-- 服务片合同（v4）。v4 相对 v3 只改四处（站主 20261127T063938959773Z-owner-49f23a 裁定），其余逐字照 v3：
     ① Scope：相对 attempt-003 的候选（候选树 23e13cc11878b32b06bd106e6091166d7e65d1e4）只许再改
        ts/packages/ui/test/hub-metrics-real.test.ts 一个文件；其余文件与 attempt-003 的候选逐字相同
        （tests/test_gate_t076_baseline.py 与 tests/test_gate_t079_baseline.py 这两份已在候选里改好，
        本版一个字都不许再动）。
     ② hub-metrics-real.test.ts 里四处改写（文件头第 3 行、第一个 it 的标题、planner 那一行注释、
        planner 的三条 toBe(0) 换成一个 typeof 循环）——逐字旧文与新文见 Steps 第 13 条。
     ③ Budget：max_attempts_total 5、max_wall_seconds_total 8760（内核的累计墙钟校验要求这一版至少留
        2 次 attempt 与 2 倍单次时限：本任务已用 3 次、3760 秒，4 次 / 8406 秒过不了那一，见 Budget 一节）。
     ④ Validation commands 与 Definition of done 照 v3 原样（V01、V02、G01、R01 与 D01…D09 一字不动）。

     服务片合同（v2）。基线 51722cde7865046ce8d426e147b608be8f554761（T079 结项后的末端）。
     v2 相对 v1 只改两处（站主 20261127T014007728123Z-owner-e5d2e7 裁定），其余逐字照 v1：
     ① 兼容性第 8 条不动；第 10 条里 T073_DIRECT_WANT 不再整体按 a–i 推一代，只把会失效的那一项
 「三处改成 25 条」推成「三处改成 26 条」，其余四项照 t073 源码的实际内容不动。
     ② t079 的 S01 三处「hub inbox 是末条」按站主给的位置与原文改写：readRoutes() 那条删掉
        `or names[-1] != ROUTE`、提示语改成「应只有一条并排在 {PREV_ROUTE} 之后」；READ_ROUTE_ARGV 那条只去掉
        提示语里的「（追加在表末）」；S01 的 docstring 去掉「（路由表里是末条）」。
     ③ 按内核的预算校验（累计墙钟至少要留 2 次单次时限），Budget 一节的 max_wall_seconds_total 从
        5406 提到 6006（=606 已用 + 2 × 2400 + 600 余量），其余内容一字不动。
     前端片（api.ts、夹具、新组件、t010 那一行）另出合同版本，不在本版里。 -->

## Identity
- plan_version: 4
- repository: themis-3.0
- base_sha: ad38f274b9d6dc37c80e45e5d3cc6a5293ff504e
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
本机服务（`ts/packages/ui`）新增一条只读路由 `GET /api/v1/hub/metrics`：内核命令写死 `config hub metrics --json`（不收任何参数），时限 30 秒（`DEFAULT_TIMEOUT`），要会话（不标 public）；响应按新白名单 `HUB_METRICS_ALLOW` 逐字段校验（`schema_version` + `agents` 九项 + `tasks` 七项 + `totals` 八项 = 25 条路径）。读路由总数由 26 条变成 27 条，与之相连的条数记号（旧门禁与三份包内用例）同步改过。

## Non-goals
- 不改 `desktop/web` 下任何文件（api.ts、夹具、新组件、t010 的 `ALLOWED_BUTTONS` 那一行）：前端片另出合同。
- 不改 `scripts/`（内核 `kit_hub.py`、`kit_config.py`、`kit_roles.py` 一律不碰）、`ts/packages/config`、`ts/packages/hub`、`ts/packages/kernel`。
- 不改 `api.hub.status.get`、`api.hub.letters.get`、`api.hub.inbox.get` 三条既有路由与它们的白名单（`HUB_STATUS_ALLOW`、`HUB_LETTERS_ALLOW`、`HUB_INBOX_ALLOW`）。
- 不改写路由、`server.ts`、`routes.ts` 的 public 名单；不加依赖；不做界面（界面规则两条、时间筛选、图表、导出都不在本片）。

## Repository facts
- 入口：`ts/packages/ui/src/readroutes.ts`。读路由三张表都在这里：`READ_ROUTE_ARGV`（argv 模板）、`readRoutes()`（路由项）、`READ_ROUTE_SPECS`（登记表，`:720-745` 共 26 条，末条 `api.hub.inbox.get`）。
- 条数注释三处（新基线逐字核对过）：`:1`「// 26 条只读数据路由…」、`:468`「建 26 条读路由…」、`:714`「26 条读路由的登记表…」。登记表说明的逐句说明在 `:714`-`:718`，第 26 条那句（hub inbox）在 `:717`。
- 既有路由的写法照抄 `api.hub.status.get`（`:660` 附近）与 `api.hub.inbox.get`（`:700` 附近）：`method: "GET"`、`pattern: exact("/api/v1/hub/xxx")`、`handle` 里先校验参数再 `jsonRoute(state, argv, at("api.hub.xxx.get", DEFAULT_TIMEOUT), input, XXX_ALLOW)`；不标 public。
- 白名单：`ts/packages/ui/src/redaction.ts`。既有件：`allowEnum`（`:10` 起）、`allowNonNegativeInt`（`:104`，接 null、bigint 与整数 number）、`allowHubTaskId`（`:215`，null 或 `^T[0-9]{3,6}$`）、`allowHubLetterTaskId`（`:358`，null 或 `^T[0-9]{3,6}$` 加可选的阶段后缀，**不放行「?」**）、`tokenShaped`（从 `@themis/base/secrets` 引入，`:5`）。`AllowList` 的元素形如 `[["schema_version"], allowEnum("hub-status.v1")]`、`[["tasks", "*", "task"], allowHubTaskId]`。
- 内核命令确实存在：`scripts/kit_config.py:1687` 在 `config hub` 的子命令里注册了 `metrics`（`--json` 交 `hub-metrics.v1` 的 JSON）；实现在 `scripts/kit_roles.py:1685 _hub_metrics`，数据口径在 `scripts/kit_hub.py:8037 hub_metrics`（`:8061 turn_usage`、`:8066 reported_total`、`:8032 HUB_METRICS_AGENT_SUMS`）。`argv-templates.test.ts` 拿内核真正的解析器逐条过 `READ_ROUTE_ARGV`，所以 argv 必须逐字是这四条。
- 口径与形状（`scripts/kit_hub.py:8037`-`:8057`，新基线逐字读过；站主 2026-11-26T12:31Z 在主仓库 a95e6189 实跑 `config hub metrics --json` 核实过形态）：
  - `schema_version` = `"hub-metrics.v1"`（字符串）。
  - `agents` 每项九项：`agent`（字符串）、`turns`（整数）、`seconds`（浮点）、`cost_usd`（浮点或 null）、`cost_turns`（整数）、`deliver_refusals`（整数或 null）、`prompt_tokens`（整数或 null）、`cache_read_tokens`（整数或 null）、`output_tokens`（整数或 null）。
  - `tasks` 每项七项：`task`（字符串）、`turns`、`seconds`、`cost_usd`、`cost_turns`、`exec_attempts`（整数）、`exec_seconds`（浮点）。
  - `totals` 八项：`turns`、`seconds`、`cost_usd`、`cost_turns`、`prompt_tokens`、`output_tokens`、`exec_attempts`、`exec_seconds`（**没有** `deliver_refusals`，**没有** `cache_read_tokens`）。
  - 可空的只有：`cost_usd`、`deliver_refusals`、三项 token、`totals` 的两项 token；其余一律不是 null（没有执行端记录的主任务，`exec_attempts` 与 `exec_seconds` 都是 0）。
  - 两种真实形态（前端片夹具的前提，本片要照顾到）：① claude 式回合 `usage` 是 dict 但没有 pi 风格的键 → 三项 token 合计为 **0**（不是 null）；② pi 式回合不回报花费 → `cost_usd` 是 **null**、`cost_turns` 是 **0**。
  - 数值类型：`ts/packages/base` 的 pyjson 把 Python 的 int 解析成 bigint、float 解析成 number（可能是 NaN 与 ±Infinity），所以白名单的数值校验必须 bigint 与 number 都接，并拒掉 NaN 与 ±Infinity。
- 条数连锁（判定方法与规划报告 4.3 一致，已在新基线上重数）：`READ_ROUTE_SPECS` 的 `{ name: "` 行数 = 26；routes-auth 的 `toBe(26)`、`argv-templates` 的 `toHaveLength(26)`、kernel-runner 的时限数组长度（26）三者一致。**N0 = 26，N1 = 27。**
- 时限数组尾串：新基线末六项是 `60, 150, 30, 30, 30, 30]`（providers、live、hub status、hub letters、plugins verify、hub inbox），末位是 30；本片加的 hub metrics 时限也是 30，所以本片之后尾串是 `60, 150, 30, 30, 30, 30, 30]`。
- 旧门禁的钉法是「代数」不是「钉恰好 N」：`tests/test_gate_t042_baseline.py`、`t072`、`t073`、`t076` 与 **`t079`** 五份互相钉住两代字面量（「26 系」五条 + 「25 系」旧字面量），所以每加一条路由，五份都要往前推一代（见「兼容性」一节）。
- 工具链：`ts/package.json` 的 `typecheck` 是 `tsc -p tsconfig.json`（bun 工作区）；ts 侧跑定点用例的命令写法是 `node node_modules/vitest/vitest.mjs run <用例路径…>`（cwd `ts`）。ts 工作区的全量 `bun run test` 在门禁机上基线就红（`packages/contracts/test/harness.ts:59` 的两条探针 `spawnSync node/bun.exe ETIMEDOUT`），**不在本片的检查里**。
- 基线检查：内核在执行前跑过并记录（`.agent/runs/t080-desktop-usage-by-post/baseline/`）；执行端不必在动手前重跑整套门禁。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - ts/packages/ui/README.md
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t076_baseline.py
  - tests/test_gate_t079_baseline.py
  - ts/packages/ui/test/hub-metrics-real.test.ts
  - ts/packages/ui/test/hub-metrics-routes.test.ts
- allowed_new_files:
  - ts/packages/ui/test/hub-metrics-routes.test.ts
  - ts/packages/ui/test/hub-metrics-real.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t080_*.py
  - desktop/web/**
  - scripts/**
  - ts/packages/config/**
  - ts/packages/hub/**
  - ts/packages/kernel/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- 本版相对 attempt-003 的候选（候选树 `23e13cc11878b32b06bd106e6091166d7e65d1e4`）：只许再改 `ts/packages/ui/test/hub-metrics-real.test.ts` 这一个文件；其余文件必须与 attempt-003 的候选逐字相同——`tests/test_gate_t076_baseline.py` 与 `tests/test_gate_t079_baseline.py` 这两份已在候选里改好，本版一个字都不许再动；`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/redaction.ts`、三份包内用例、`ts/packages/ui/README.md`、`ts/packages/ui/test/hub-metrics-routes.test.ts` 与 `hub-metrics-real.test.ts` 的其余部分也都照候选原样保留。

## Behavior contract
- 正常输入：`GET /api/v1/hub/metrics`（无查询串），带会话 → 服务起一个内核子进程跑 `config hub metrics --json`，时限 30 秒，信封照既有约定（`ok`、`exit_code`、`data`、`output`、`messages`、`command`、`elapsed_ms` 七字段），`data` 是内核给的 `hub-metrics.v1` JSON 经 `HUB_METRICS_ALLOW` 逐字段校验后的结果。
- 边界输入：
  - 查询串非空（任何参数，含 `?`）→ 400，信封消息为 `ERROR: 这条路由不收参数`，**不起子进程**（既有 `badParam` 机制）。
  - 没有会话 → 401（读路由一律要会话，本路由不标 public）。
  - 内核退出非 0 → 照既有映射回 200、`ok=false`、`exit_code` 原样；stdout 是合法 JSON 时 `data` 照给（照 `api.hub.status.get` 的既有行为）。
  - 超时（30 秒）→ 504，信封照既有超时信封。
- 白名单（`HUB_METRICS_ALLOW`，恰 25 条路径，次序如下）：
  1. `[["schema_version"], allowEnum("hub-metrics.v1")]`
  2. `[["agents", "*", "agent"], allowHubMetricsAgent]`
  3. `[["agents", "*", "turns"], allowHubMetricsCount]`
  4. `[["agents", "*", "seconds"], allowHubMetricsSeconds]`
  5. `[["agents", "*", "cost_usd"], allowHubMetricsCost]`
  6. `[["agents", "*", "cost_turns"], allowHubMetricsCount]`
  7. `[["agents", "*", "deliver_refusals"], allowNonNegativeInt]`
  8. `[["agents", "*", "prompt_tokens"], allowNonNegativeInt]`
  9. `[["agents", "*", "cache_read_tokens"], allowNonNegativeInt]`
  10. `[["agents", "*", "output_tokens"], allowNonNegativeInt]`
  11. `[["tasks", "*", "task"], allowHubLetterTaskId]`
  12. `[["tasks", "*", "turns"], allowHubMetricsCount]`
  13. `[["tasks", "*", "seconds"], allowHubMetricsSeconds]`
  14. `[["tasks", "*", "cost_usd"], allowHubMetricsCost]`
  15. `[["tasks", "*", "cost_turns"], allowHubMetricsCount]`
  16. `[["tasks", "*", "exec_attempts"], allowHubMetricsCount]`
  17. `[["tasks", "*", "exec_seconds"], allowHubMetricsSeconds]`
  18. `[["totals", "turns"], allowHubMetricsCount]`
  19. `[["totals", "seconds"], allowHubMetricsSeconds]`
  20. `[["totals", "cost_usd"], allowHubMetricsCost]`
  21. `[["totals", "cost_turns"], allowHubMetricsCount]`
  22. `[["totals", "prompt_tokens"], allowNonNegativeInt]`
  23. `[["totals", "output_tokens"], allowNonNegativeInt]`
  24. `[["totals", "exec_attempts"], allowHubMetricsCount]`
  25. `[["totals", "exec_seconds"], allowHubMetricsSeconds]`
 四个新校验器（在 `redaction.ts` 里新写，名字照下面写死，导出与否不限，但语义必须是这样）：
  - `allowHubMetricsAgent(value)`：**只放行字符串**。放行集合 = 七端名册七个名字 `womovie-c8`、`planner-opus`、`contract-glm`、`gate-sonnet`、`audit-sonnet`、`exec-step`、`jev-judge` 加 `站主`；名册外放行 `/^[a-z0-9-]{1,32}$/u` 且 `!tokenShaped(value)` 的短名；**不放行 null**（实跑没有 null 工人），不放行含大写、下划线、点、空格的形状，不放行像凭据的名字。
  - `allowHubMetricsCount(value)`：非负整数，**不接 null**；接 bigint 与「是整数的 number」，负数与带小数的 number 不放行。（`turns`、`cost_turns`、`exec_attempts`）
  - `allowHubMetricsSeconds(value)`：非负有限数，**不接 null**；接 bigint 与 number；拒 NaN、拒 ±Infinity、拒负数。（`seconds`、`exec_seconds`）
  - `allowHubMetricsCost(value)`：非负有限数，**接 null**；其余照 `allowHubMetricsSeconds`。（`cost_usd`）
  - 理由（写进代码注释）：`cost_usd` 与三项 token、`deliver_refusals` 在内核里是 `reported_total`（没人回报时是 None），所以接 null；`turns`/`cost_turns`/`exec_attempts` 内核一定是整数，`seconds`/`exec_seconds` 内核一定是数，所以不接 null。task 复用 `allowHubLetterTaskId`：它放行 null 与带阶段后缀的写法，**不放行「?」**——「?」只在 session_key 不合 `^(T\d{3,6})-阶段$` 时出现（坏记录或旧记录），出现时白名单把那个叶子换成 `<redacted>`，那一行的数字照常显示。
- 错误与重试：白名单不合约的值（负数、NaN、±Infinity、字符串、怪名、null agent、task「?」、多出来的键）一律换成 `<redacted>`；未登记的键不丢（照既有 `redactJson` 口径）。本片没有重试语义（读路由一次一答）。
- 并发、取消与状态变化：不适用——本路由与既有读路由一样，一个请求起一个子进程，取消照既有 `input.request.signal` 传下去；本片不改子进程与取消的任何逻辑。
- 兼容性：
  - 公开 API：新增一条路由，不动既有 26 条路由的路径、argv、时限与白名单。
  - 读路由条数：26 → 27。三份包内用例、README 与五份旧门禁的条数记号同步改（逐处见下）。
  - 门禁钉住面的旧断言：只按下面写死的改法改写（同一输入、新的结果），**不删整条测试、不弱化断言、不改成「不钉恰好」**。

## Steps
1. 读 `Repository facts` 里点名的文件（`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/redaction.ts`、`ts/packages/ui/test/{routes-auth,kernel-runner,argv-templates}.test.ts`、`ts/packages/ui/README.md`、`scripts/kit_hub.py:8029`-`:8070`、`scripts/kit_config.py:1680`-`:1692`、`tests/test_gate_t042_baseline.py`、`t072`、`t073`、`t076`、`t079`），确认签名与基线一致；不一致就停止并报告。
2. `ts/packages/ui/src/redaction.ts`：按「Behavior contract」的白名单一节新增 `HUB_METRICS_ALLOW`（25 条路径，次序照写）与四个校验器（`allowHubMetricsAgent`、`allowHubMetricsCount`、`allowHubMetricsSeconds`、`allowHubMetricsCost`）。既有白名单与既有校验函数一个字不动。
3. `ts/packages/ui/src/readroutes.ts`：
   - 从 `"./redaction.ts"` 的 import 里加上 `HUB_METRICS_ALLOW`（既有 import 块是花括号多行，照它的写法加一行）。
   - `READ_ROUTE_ARGV` 表末加一行：`"api.hub.metrics.get": ["config", "hub", "metrics", "--json"],`（逐字这四条）。
   - `readRoutes()` 的路由项表末加一项：`name: "api.hub.metrics.get"`、`method: "GET"`、`pattern: exact("/api/v1/hub/metrics")`、`handle` 里先 `new URL(input.request.url).search` 非空就 `return badParam("这条路由不收参数")`（在起子进程之前），否则 `return jsonRoute(state, ["config", "hub", "metrics", "--json"], at("api.hub.metrics.get", DEFAULT_TIMEOUT), input, HUB_METRICS_ALLOW)`；**不标 public**。
   - `READ_ROUTE_SPECS` 表末加一行：`{ name: "api.hub.metrics.get", path: "/api/v1/hub/metrics", timeoutSeconds: DEFAULT_TIMEOUT },`。
   - 三处条数注释 `26` → `27`：`:1`「// 27 条只读数据路由…」、`:468`「建 27 条读路由…」、`:714`「27 条读路由的登记表…」。
   - 登记表说明（`:714`-`:718`）里已有的逐句说明（含「第 20 条」「（第 24 条）」「（第 25 条）」「（第 26 条）」那几句）**一字不动**；在最后一句（hub inbox 那句）之后追加一句：
     `本片加的 hub metrics 读路由（第 27 条）：GET /api/v1/hub/metrics → config hub metrics --json，时限 30 秒（DEFAULT_TIMEOUT）。`
4. `ts/packages/ui/test/routes-auth.test.ts`：`READ_ROUTE_EXAMPLES` 表末加一行 `"api.hub.metrics.get": "/api/v1/hub/metrics",`；`expect(listed.length).toBe(26)` 改成 `toBe(27)`；本文件里说「26 条读路由」的五处（`:1`、`:3`、`:20`、`:82`、`:131`）改成「27 条」；`:83` 那条 it 标题里的旧数「25 条读路由」一并改成「27 条读路由」（它是上一代遗留的错字，本片顺手改正；没有门禁钉它）。
5. `ts/packages/ui/test/kernel-runner.test.ts`：`CASES` 表末加一行 `{ name: "api.hub.metrics.get", path: "/api/v1/hub/metrics", argv: READ_ROUTE_ARGV["api.hub.metrics.get"] ?? [] },`；时限数组（`:104`）末尾追加 `, 30`（共 27 项）；`:102` 的注释改成「表里正好覆盖 27 条读路由；时限数组末尾是 "60, 150, 30, 30, 30, 30, 30]"（providers、live、hub status、hub letters、plugins verify、hub inbox、hub metrics）」；说「26 条」的三处（`:1`、`:83`、`:102`）改成「27 条」。
6. `ts/packages/ui/test/argv-templates.test.ts`：`expect(READ_ROUTE_SPECS).toHaveLength(26)` 改成 `toHaveLength(27)`；`:73` 的 it 标题「26 条读路由一条不少…」改成「27 条…」；`:1` 的文件头注释与 `:169` 的注释里的「26 条」改成「27 条」。`VALUELESS_FLAGS` 不扩、`HUB_INBOX_ARGV` 一行不动。
7. 新建 `ts/packages/ui/test/hub-metrics-routes.test.ts`（包内替身用例，照既有包内用例的写法）：
   - argv 精确：请求这条路由时交出去的 argv 逐字是 `["config", "hub", "metrics", "--json"]`。
   - 带查询参数（`?x=1`、`?unread=1` 等）→ 400、信封消息是 `ERROR: 这条路由不收参数`，且**没有起子进程**（报告里没有 begin 事件）。
   - 没有会话 → 401。
   - 白名单：合格值原样通过；越界值（负数、NaN、字符串、`Infinity`）与怪名（`null` 的 agent、像凭据的 agent、task 的「?」）变成 `<redacted>`；多出来的键按既有口径不丢。
   - 两种真实形态：claude 式（usage 是 dict 但没有 pi 键 → token 为 0）照实通过；pi 式（`cost_usd` 为 null、`cost_turns` 为 0）照实通过。
8. 新建 `ts/packages/ui/test/hub-metrics-real.test.ts`（真内核用例，照 `ts/packages/ui/test/hub-letters-real.test.ts` 的写法）：临时仓库里造 `.agent/mailbox/turns/<工人>/<回合>/result.json`（带 `turn_id`、`agent`、`session_key`（如 `T001-1-plan`）、`wall_seconds`、`cost_usd` 与 `session_cost_usd`、`usage`、`deliver_refusals`），再写 `ledger/events.jsonl` 放一对 `exec.started` / `exec.finished`；直接跑 CLI `config hub metrics --json` 的结果与经路由拿到的 `data` 一致；两种真实形态都要覆盖（claude 式 token 为 0、pi 式 `cost_usd` 为 null 且 `cost_turns` 为 0）。
9. `ts/packages/ui/README.md`：
   - 结构表 `src/readroutes.ts` 那一行（`:24`）的「25 条读路由的表」改成「27 条读路由的表」。
   - 结构表 `src/redaction.ts` 那一行（`:23`）补上 hub metrics 白名单（照那一行的写法追加「`/hub/metrics`（hub metrics）白名单」；既有文字不动，只追加）。
   - 路由表加一行：`GET /api/v1/hub/metrics` → `config hub metrics --json`（30 秒），照既有路由表行的对齐写法。
   - 「本片加的 23 条只读数据路由」（`:54`）与「23 条读路由、预览、14 条写路由」（`:120`）两句**照旧不动**（t042、t072 逐字钉着）。
10. 兼容性：按下面「兼容性」一节逐处改那五份旧门禁与三份包内用例（包内用例的改法已在第 4–6 步写死）。改法只改记号与断言，**不删整条测试、不弱化断言**。
11. 运行 Validation commands 里与改动相关的检查（V01、V02、G01、R01），记录命令与结果。
12. 写执行报告；遇到合同未定义的行为，停止并报告。
13. 本版（v4）相对 attempt-003 的候选只改一处：`ts/packages/ui/test/hub-metrics-real.test.ts`。站在 attempt-003 的候选上改，除下面这四处以外，文件里其余内容与其他所有文件都一个字都不许动（第 7、8、9、10 步的活在前一轮已经做完并进了候选）：
    - 背景（只作说明，不许据此扩范围）：本片基线 `0614084c` 在内核第 230 轮（`b8be7c9a`）之前；第 230 轮起内核的 `pi_usage` 把只有 claude 键名的旧回合（`usage` 只有 `input_tokens`、`output_tokens` 一类）照 `claude_usage` 换算，不再合计为 0。所以 claude 式回合的三项 token 在基线上是 0，在末端上不是 0（站主在末端 `6719fb5b` 上量到 planner 的是 4242、0、99）。基线不能再挪，断言要两边都成立：只断言「是数字」，具体值交给「整份 data 与内核逐字段相等」那一条背书。
    - 改 1（文件头第 3 行）：把 `claude 式回合 usage 是 dict 但没有 pi 风格的键 → 三项 token 合计为 0（不是 null）` 换成 `claude 式回合（第 229 轮之前的记录，usage 只有 input_tokens 一类的 claude 键）→ 三项 token 是数字、不是 null（第 230 轮之前的内核合计为 0，第 230 轮起照 claude_usage 换算，具体值以内核为准）`；同一行其余文字（`；pi 式回合不回报`）不动。
    - 改 2（第一个 `it` 的标题）：`两种真实形态：整份 data 与内核一致（claude 式 token 为 0、pi 式 cost_usd 为 null 且 cost_turns 为 0）` 换成 `两种真实形态：整份 data 与内核一致（claude 式 token 是数字、pi 式 cost_usd 为 null 且 cost_turns 为 0）`。
    - 改 3（planner 那一行注释）：`// claude 式（planner-opus）：回报花费、三项 token 为 0（不是 null）` 换成 `// claude 式（planner-opus）：回报花费、三项 token 是数字（不是 null）。本片基线在第 230 轮之前、末端在它之后，两边都要过，所以只断言类型，具体值由上面整份 data 与内核逐字段相等背书`。
    - 改 4（planner 的三条 token 断言）：把下面三行
      `expect(planner["prompt_tokens"]).toBe(0);`
      `expect(planner["cache_read_tokens"]).toBe(0);`
      `expect(planner["output_tokens"]).toBe(0);`
      换成
      `for (const key of ["prompt_tokens", "cache_read_tokens", "output_tokens"] as const) {`
      `  expect(typeof planner[key], key).toBe("number");`
      `}`
      （键名作断言消息；planner 的 `cost_usd`、`cost_turns` 两条与 contract-glm 的各条一条都不动；文件里其余内容一个字都不许改。）
    - 改完跑 V01 与 V02，把命令与结果写进执行报告。G01、R01 本版不必重跑：这两项在 attempt-003 的候选上已经过了，本版没有动那两份门禁（内核仍会自己跑）。
    - D03 里「三项 token 为 0」说的是基线（第 230 轮之前）的形态；本版只断言它是数字，具体值由整份 data 与内核逐字段相等那条断言背书，D03 其余文字照旧。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这一步，V01/V02 结构性必红。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-metrics-routes.test.ts packages/ui/test/hub-metrics-real.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t080_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t081_baseline.py -q` · cwd：仓库根 · 超时：4740s · 期望退出码：0 · 输出须匹配：`\d+ passed`

<!-- 兼容性（逐处：哪份文件、哪一处、改成什么）

代数规则（下称「推一代」）：旧门禁互相钉住两代字面量——「26 系」（当前代）与「25 系」（上一代）。本片加一条路由，所以在这五份文件里：**每个 26 系字面量改成 27 系，每个 25 系字面量改成 26 系**；另外把「末六位」那块改成「末七位」（见第 6 条）。逐族对照表（左边是现在文件里的字面量，右边是改完之后）：

  a) t042 的条数正则记号：r"26\s*条" → r"27\s*条"；r"25\s*条" → r"26\s*条"（t042 源码里是原始字符串，文件文本里一个反斜杠；t073 里同一个记号写成非原始 'r"26\\s*条"' 或原始 r'r"26\s*条"'，两种都认，两种都要改）。
  b) 条数消息：「三处改成 26 条」→ 「三处改成 27 条」；「三处 26 条」→ 「三处 27 条」；「三处改成 25 条」→ 「三处改成 26 条」；「三处 25 条」→ 「三处 26 条」。
  c) t072 的条数计数：'text.count("26 条") < 3' → 'text.count("27 条") < 3'；'t042.count("26 条") < 2' → 't042.count("27 条") < 2'；'text.count("25 条") < 3' → 'text.count("26 条") < 3'；'t042.count("25 条") < 2' → 't042.count("26 条") < 2'。
  d) routes-auth 的条数：'"toBe(26)" not in routes_auth' → '"toBe(27)" not in routes_auth'；'"toBe(25)" in routes_auth' → '"toBe(26)" in routes_auth'；'"toBe(25)" not in routes_auth' → '"toBe(26)" not in routes_auth'；'"toBe(24)" in routes_auth' → '"toBe(25)" in routes_auth'。
  e) argv-templates 的长度：'"toHaveLength(26)" not in argv' → '"toHaveLength(27)" not in argv'；'"toHaveLength(25)" in argv' → '"toHaveLength(26)" in argv'；'"toHaveLength(25)" not in argv' → '"toHaveLength(26)" not in argv'；'"toHaveLength(24)" in argv' → '"toHaveLength(25)" in argv'。
  f) kernel-runner 的时限尾串：'"60, 150, 30, 30, 30, 30]" not in runner' → '"60, 150, 30, 30, 30, 30, 30]" not in runner'；'"60, 150, 30, 30, 30]" not in runner' → '"60, 150, 30, 30, 30, 30]" not in runner'；'"60, 150, 30, 30, 30]" in runner' → '"60, 150, 30, 30, 30, 30]" in runner'。
  g) 时限数组的末位块（见第 6 条）："len(values) >= 6:" → "len(values) >= 7:"；"len(values) >= 5:" → "len(values) >= 6:"；末六块 → 末七块。
  h) 提示原文：「条数 25 应改 26」→ 「条数 26 应改 27」；「应改成 25 条」→ 「应改成 26 条」；「应写「25 条」」→ 「应写「26 条」」；「应改成 26 条」→ 「应改成 27 条」；「应写「26 条」」→ 「应写「27 条」」。
  i) t076 的 marks 家族：marks_new（26 系五条）→ 27 系五条；marks_25_in（'"toBe(25)" in routes_auth', '"toHaveLength(25)" in argv'）→ 26 系两条并改名 marks_26_in；marks_old（25 系七条）→ 26 系七条。
  j) t079 的家族：OLD_COUNT_NOTES（"// 25 条只读数据路由"、"建 25 条读路由"、"25 条读路由的登记表"）→ 26 系三条；NEW_COUNT_NOTES（"26 条只读数据路由"、"建 26 条读路由"、"26 条读路由的登记表"）→ 27 系三条；T042_COUNT_NEW/OLD、T042_WANT/OLD、T073_COUNT_NEW/OLD、T073_T042_WANT、T072_WANT/OLD、T076_T042_COUNT_NEW/OLD、T076_WANT、T076_MARKS_OLD、T076_OLD 按 a–i 推一代；marks_25_in（t079 里的那一份）改名 marks_26_in、内容换成 26 系两条。**T073_DIRECT_WANT 不在这批里**：它描述的是 t073 源码里那三条直查，而 t073 的直查照第 8 条不改，所以它只改一项——「三处改成 25 条」→「三处改成 26 条」，其余四项照 t073 的实际内容不动（见第 10 条）。

1. `ts/packages/ui/src/readroutes.ts`：`:1`、`:468`、`:714` 三处「26 条」→「27 条」；`:717` 之后按第 3 步追加第 27 条那句；路由表与登记表按第 3 步各加一行。
2. `ts/packages/ui/test/routes-auth.test.ts`：见第 4 步（示例表加一行、toBe 改 27、五处注释改 27、`:83` 的 it 标题旧数改 27）。
3. `ts/packages/ui/test/kernel-runner.test.ts`：见第 5 步（CASES 加一行、时限数组末尾加 `, 30`、`:102` 的尾串注释改成 "60, 150, 30, 30, 30, 30, 30]"、三处「26 条」改 27）。
4. `ts/packages/ui/test/argv-templates.test.ts`：见第 6 步（toHaveLength 改 27、三处「26 条」改 27）。
5. `ts/packages/ui/README.md`：见第 9 步（结构表 readroutes.ts 行「25 条读路由的表」→「27 条读路由的表」；redaction.ts 行补 hub metrics 白名单；路由表加一行；两句历史叙述照旧）。**t076 的 README_ROW_OLD/README_ROW_NEW 随之改**：README_ROW_OLD 从 "23 条读路由的表" 改成 "25 条读路由的表"，README_ROW_NEW 从 "25 条读路由的表" 改成 "27 条读路由的表"；README_KEEP 两条不动。
6. `tests/test_gate_t042_baseline.py`（test_static_quizs_routes_registered 与 test_static_locked_kernel_runner）：
   - `:406`-`:408`：正则 r"26\s*条" → r"27\s*条"；消息「三处改成 26 条」→「三处改成 27 条」（`:406` 的注释「三处 26 条」→「三处 27 条」）。
   - `:366`、`:514`、`:539` 的下限（「不应少于 23」「不应少于 23 个值」）**不动**；`:540` 的消息「末尾补 60、150、30」**不动**。
   - `:541` 的 `if len(values) >= 6:` → `if len(values) >= 7:`。
   - 末位块整体左移一位并加一条，改成下面这七块（条件与消息逐字照抄，空白不敏感）：
     `if values[-7] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):` → 消息「倒数第七个值应是 60（providers）」
     `if values[-6] not in ("150", "QUIZS_LIVE_TIMEOUT"):` → 消息「倒数第六个值应是 150（live）」
     `if values[-5] not in ("30", "DEFAULT_TIMEOUT"):` → 消息「倒数第五个值应是 30（hub status）」
     `if values[-4] not in ("30", "DEFAULT_TIMEOUT"):` → 消息「倒数第四个值应是 30（hub letters）」
     `if values[-3] not in ("30", "DEFAULT_TIMEOUT"):` → 消息「倒数第三个值应是 30（plugins verify）」
     `if values[-2] not in ("30", "DEFAULT_TIMEOUT"):` → 消息「倒数第二个值应是 30（hub inbox）」
     `if values[-1] not in ("30", "DEFAULT_TIMEOUT"):` → 消息「最后一个值应是 30（hub metrics）」
7. `tests/test_gate_t072_baseline.py`：
   - test_s01_service_route `:281`-`:282`：`text.count("26 条") < 3` → `text.count("27 条") < 3`；消息「「26 条」应出现至少三处…」→「「27 条」应出现至少三处…」。`:283`-`:284` 的「22 条」一条不动。
   - test_s11_old_assertions_rewritten `:636`-`:637`：`t042.count("26 条") < 2` → `t042.count("27 条") < 2`；消息「t042 的条数注释 25 应改 26」→「t042 的条数注释 26 应改 27」。
   - `:648`：`"toBe(26)" not in routes_auth` → `"toBe(27)" not in routes_auth`；`"toBe(25)" in routes_auth` → `"toBe(26)" in routes_auth`。
   - `:650`：`"60, 150, 30, 30, 30, 30]" not in runner` → `"60, 150, 30, 30, 30, 30, 30]" not in runner`。
   - `:652`：`"toHaveLength(26)" not in argv` → `"toHaveLength(27)" not in argv`；`"toHaveLength(25)" in argv` → `"toHaveLength(26)" in argv`。
   - `:639`-`:640` 的「不应少于 23」与「60、150、30」一条不动。
8. `tests/test_gate_t073_baseline.py`（test_s11_old_assertions_rewritten）：
   - `:636`-`:637` 的应含清单：'r"26\\s*条"' → 'r"27\\s*条"'（两种写法都认，两种都要改）、"len(values) >= 6:" → "len(values) >= 7:"、"values[-6]" → "values[-7]"、"values[-5]" → "values[-6]"、"values[-4]" → "values[-5]"、"values[-3]" → "values[-4]"、"values[-2]" → "values[-3]"、"values[-1]" 不变。
   - `:640` 的被禁清单：'r"25\\s*条"' → 'r"26\\s*条"'、"len(values) >= 5:" → "len(values) >= 6:"、"三处 25 条" → "三处 26 条"、"三处改成 25 条" → "三处改成 26 条"。
   - `:646`-`:650` 里对 t072 的应含清单：按 c/d/e/f 四族推一代（'text.count("27 条") < 3'、't042.count("27 条") < 2'、'"toBe(27)" not in routes_auth'、'"toBe(26)" in routes_auth'、'"60, 150, 30, 30, 30, 30, 30]" not in runner'、'"toHaveLength(27)" not in argv'、'"toHaveLength(26)" in argv'）。
   - `:651`-`:655` 里对 t072 的被禁清单：按 c/d/e/f 四族把 25 系改成 26 系。
   - `:659`-`:664` 三条直查（routes-auth 的示例表与 toBe、runner 的 CASES 与尾串、argv 的 toHaveLength）与 `:643` 的「不应少于 23」「60、150、30」**不用改**：改完之后它们仍然成立。
9. `tests/test_gate_t076_baseline.py`：
   - `:158`-`:160`：README_ROW_OLD = "25 条读路由的表"、README_ROW_NEW = "27 条读路由的表"；README_KEEP 两条不动。
   - `:163`-`:170` 的 T042_TAIL：整块换成上面第 6 条的七块（条件与消息逐字照抄）。
   - `:173`-`:177`：T042_COUNT_NEW = r'r"27\s*条"'、T042_COUNT_OLD = r'r"26\s*条"'；T073_COUNT_NEW = (r'r"27\\s*条"', r'r"27\s*条"')、T073_COUNT_OLD = (r'r"26\\s*条"', r'r"26\s*条"')。
   - `:442`-`:446`（test_s01_service_route）：「应改成 26 条」→「应改成 27 条」；`text.count("26 条") < 3` → `text.count("27 条") < 3`；消息「readroutes.ts 的三处条数注释应写「26 条」」→「…应写「27 条」」。
   - `:898`-`:899`（test_s10 的 t042 应含清单）：T042_COUNT_NEW（自动变 27）、「len(values) >= 6:」→「len(values) >= 7:」、「values[-6]」→「values[-7]」、「values[-5]」→「values[-6]」、「values[-4]」→「values[-5]」、「values[-3]」→「values[-4]」、「values[-2]」→「values[-3]」、「values[-1]」不变、「三处改成 26 条」→「三处改成 27 条」。
   - `:902` 的被禁清单：T042_COUNT_OLD（自动变 26）、「len(values) >= 5:」→「len(values) >= 6:」、「三处改成 25 条」→「三处改成 26 条」。
   - `:913`-`:920`：marks_new 换成 27 系五条（'text.count("27 条") < 3'、't042.count("27 条") < 2'、'"toBe(27)" not in routes_auth'、'"toHaveLength(27)" not in argv'、'"60, 150, 30, 30, 30, 30, 30]" not in runner'）；marks_25_in 改名 marks_26_in、内容换成 26 系两条（'"toBe(26)" in routes_auth'、'"toHaveLength(26)" in argv'）；marks_old 换成 26 系七条（按 c/d/e/f 把 25 系换成 26 系）。`:923` 处的 `marks_new + marks_25_in` 改成 `marks_new + marks_26_in`。
   - `:949`-`:956` 三条直查（routes-auth 的示例表与 toBe(26)、runner 的 CASES 与尾串、argv 的 toHaveLength(26)）按 d/f/e 三族推一代：'"toBe(26)" not in routes_auth' → '"toBe(27)" not in routes_auth'、'"toBe(25)" in routes_auth' → '"toBe(26)" in routes_auth'、'"60, 150, 30, 30, 30, 30]" not in runner' → '"60, 150, 30, 30, 30, 30, 30]" not in runner'、'"60, 150, 30, 30, 30]" in runner' → '"60, 150, 30, 30, 30, 30]" in runner'、'"toHaveLength(26)" not in argv' → '"toHaveLength(27)" not in argv'、'"toHaveLength(25)" in argv' → '"toHaveLength(26)" in argv'。
10. `tests/test_gate_t079_baseline.py`（T079 的门禁也钉了这条链，不改它 R01 必红）：
   - `:69`-`:70`：OLD_COUNT_NOTES 三条改成 26 系（「// 26 条只读数据路由」、「建 26 条读路由」、「26 条读路由的登记表」）；NEW_COUNT_NOTES 三条改成 27 系（「26 条只读数据路由」→「「27 条只读数据路由」」，「建 26 条读路由」→「建 27 条读路由」，「26 条读路由的登记表」→「27 条读路由的登记表」）。
   - `:327`-`:331`、`:342`-`:347`、`:349`-`:357`、`:358`-`:359`、`:362`-`:364`、`:366`：按 a–i 推一代（T042_COUNT_NEW/OLD、T042_WANT/OLD、T072_WANT/OLD、T073_COUNT_NEW/OLD、T073_T042_WANT、T076_T042_COUNT_NEW/OLD、T076_WANT、T076_MARKS_OLD、T076_OLD；marks_25_in 改名 marks_26_in、内容换成 26 系两条）。**T073_DIRECT_WANT（`:352`-`:353`）不在这一批里**：它只改一项——「三处改成 25 条」改成「三处改成 26 条」；其余四项（toBe(25) in routes_auth、60, 150, 30, 30, 30] in runner、toHaveLength(25) in argv、条数 25 应改 26）照 t073 的实际内容一个字不动（t073 的 `:659`-`:664` 那三条直查整块照第 8 条不改，含它们的三条提示原文；所以这四项在 t079 里也照旧，不要按 h 族推）。
   - 同一代数规则在这份文件其余直查处也成立，逐字照下面改（这是上面 a–i 与全局规则的展开，判定与 v1 相同，只是把落点写出来）：`:370`-`:371` 的 `RUNNER_TAIL_NEW` 与 `RUNNER_TAIL_OLD` 各自推一代（前者改成带七个值的尾串、后者改成带六个值的尾串）；`:811` 的 `("marks_new", "marks_25_in", "marks_old")` → `("marks_new", "marks_26_in", "marks_old")`；`:813` 的 `groups["marks_25_in"]` → `groups["marks_26_in"]`；`:814`、`:816`-`:817`、`:818`-`:824` 里提示语的「26 系」改成「27 系」、「25 系」改成「26 系」；`:825` 的 `"toBe(26)" not in routes_auth` → `"toBe(27)" not in routes_auth`、`:825` 的 `"toBe(25)" in routes_auth` → `"toBe(26)" in routes_auth`；`:826` 的提示语「条数 25 应改 26」→「条数 26 应改 27」；`:831` 的 `"toHaveLength(26)" not in argv` → `"toHaveLength(27)" not in argv`、`:831` 的 `"toHaveLength(25)" in argv` → `"toHaveLength(26)" in argv`；`:832` 的提示语「toHaveLength 应改 26」→「toHaveLength 应改 27」。
   - `:374`-`:379` 那条 S01 的说明文字里「三处「25 条」的旧说法不在了」按 b 族改成「三处「26 条」的旧说法不在了」；同一段 docstring 的 `:376` 里「四处都排在 api.plugins.verify 之后（路由表里是末条）」里的「（路由表里是末条）」整段删掉，改成「四处都排在 api.plugins.verify 之后」（本片在 inbox 之后追加了 hub metrics，hub inbox 不再是路由表里的末条）。
   - t079 的 S01 里「hub inbox 是末条」的三处按下面逐字改（站主 20261127T014007728123Z-owner-e5d2e7 裁定）：
     ① `readRoutes()` 那条（`:413`-`:415`）：判定里删掉 `or names[-1] != ROUTE` 一段，判定只剩「names.count(ROUTE) != 1」「PREV_ROUTE in names」「names.index(ROUTE) 在 names.index(PREV_ROUTE) 之后」；提示语 `readRoutes() 里 {ROUTE} 应只有一条并追加在表末（{PREV_ROUTE} 之后）` 改成 `readRoutes() 里 {ROUTE} 应只有一条并排在 {PREV_ROUTE} 之后`。
     ② `READ_ROUTE_ARGV` 那条（`:417`-`:418`）：判定（`_flat(ARGV_WANT) not in _flat(argv_block) or not _after(argv_block, ROUTE, PREV_ROUTE)`）不动，只把提示语 `READ_ROUTE_ARGV 里应有无参模板并排在 {PREV_ROUTE} 之后（追加在表末）` 里的「（追加在表末）」去掉。
     ③ S01 的 docstring（`:376`）：见上面那条，「（路由表里是末条）」删掉。
     改完这三处，t079 的 S01 不再要求 hub inbox 是路由表里的末条；本片加的 `/api/v1/hub/metrics` 排在路由表末、紧接 `api.hub.inbox.get` 之后，由本片门禁 `tests/test_gate_t080_baseline.py` 钉住，不在 t079 门禁里放宽。
11. 前端片的前置（本版**只登记、不改**）：`tests/test_gate_t010_baseline.py` 的 `test_transitional_app_probe_states_fixture_values_and_write_entries` 仍要活着；等前端片落地时，只在第 2947 行 `'重新核对'` 之后、`]` 之前追加 `, '按主任务 2 个'`（不加注释，其余字符一字不动），白名单其余各项与那条断言的其余部分不动。本片**不许**碰这个文件。
12. 不做清单（照站主任务书「不做」一节）：不做时间筛选、图表、导出；不改 `logs usage` 那部分（执行端卡、规划端卡、两张表）的 DOM 与文案；界面规则两条（表格不加多余的可见小标题、用 aria-label 给无障碍名称）属前端片。
 -->

## Definition of done
- D01：服务新增第 27 条读路由 `api.hub.metrics.get`（`GET /api/v1/hub/metrics`）：不收任何参数（带查询串回 400 且不起子进程）、argv 逐字是 `config hub metrics --json`、时限 30 秒、不标 public（没会话 401）；证据：V01、V02、G01；目的：界面读到的是内核真的那份用量汇总，不是服务自己算的。
- D02：`HUB_METRICS_ALLOW` 恰 25 条路径与四个校验器就位：合格值原样通过、越界值（负数、NaN、±Infinity、字符串）与怪名（null 的 agent、像凭据的 agent、task 的「?」）被遮成 `<redacted>`；证据：V01、G01；目的：内核输出里混进来的凭据形状与坏值不会原样进界面。
- D03：两种真实形态照实通过——claude 式（usage 是 dict 但没有 pi 键 → 三项 token 为 0）与 pi 式（`cost_usd` 为 null、`cost_turns` 为 0）；真内核用例里直接跑 CLI 的结果与经路由的 `data` 一致；证据：V01；目的：前端片拿到的夹具与真内核一致，0 与 null 不被当成同一种东西。
- D04：读路由条数与三份包内用例一致（27 条：示例表、toBe(27)、toHaveLength(27)、时限数组 27 项且末位 30）；证据：V01、G01；目的：路由表、登记表与三份用例不会各说各话。
- D05：README 同步（结构表 `src/readroutes.ts` 行写「27 条读路由的表」、`src/redaction.ts` 行补上 hub metrics 白名单、路由表加一行 `GET /api/v1/hub/metrics` → `config hub metrics --json`（30 秒）），「本片加的 23 条只读数据路由」与「23 条读路由、预览、14 条写路由」两句照旧；证据：G01、R01；目的：文档与行为一致，历史叙述不被抹掉。
- D06：「兼容性」一节点名的旧断言逐处按写死的改法改过（同一输入、新的结果），五份旧门禁（t042、t072、t073、t076、t079）全部改到 27 系；没有整条删测试、没有弱化断言、没有改成「不钉恰好」；证据：G01、R01、review；目的：门禁继续钉住本片要保的行为，而不是被删成绿的。
- D07：所有修改都在允许集合内（两个新文件都在 `allowed_new_files`，`tests/test_gate_t080_*.py` 没碰，desktop/web 没碰）；证据：scope。
- D08：没有删除、跳过或弱化既有测试（除了「兼容性」一节逐条写死的改写）；证据：review。
- D09：执行报告逐项说明 D01…，列出自检命令与结果；若真内核 `config hub metrics --json` 的实际输出形状与本合同写死的不一致，以真内核为准并在报告里逐字段写明差异；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `READ_ROUTE_SPECS` 不是 26 条、`config hub metrics` 不是真的 CLI 子命令、`redaction.ts` 里没有 `allowHubLetterTaskId`）。
- 必须修改允许范围之外的文件才能继续（特别是 `desktop/web`、`scripts/`、`tests/test_gate_t080_*.py`）。
- 五份旧门禁里出现本合同的代数表没有覆盖的记号，且按「推一代」规则改它会弱化断言：停下并报告，不许自行删断言。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 5（按 task-id 汇总，包括返工版本）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 8760
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读这一版四处改写的落点 5 分钟；改这四处 15 分钟；跑 V01 与 V02 25 分钟；写执行报告 10 分钟；总计约 55 分钟，单轮上限 2400 秒（40 分钟）不够——**注意**：本任务（`t080-desktop-usage-by-post`）到这一版为止已用掉 3 次 attempt、3760 秒（a001 606 秒、a002 1848 秒、a003 1306 秒）；内核的预算校验（`scripts/kit_hub.py` 的 `budget_problems`，`MIN_ATTEMPTS_LEFT = 2`）要求这一版至少留 2 次 attempt 与 2 倍单次时限，所以本版累计上限取 5 次 attempt、8760 秒（= 3760 + 2 × 2400 + 200 余量），这一版还能用 2 次 attempt、5000 秒（≥ 2 × 2400）。站主来信给的是 4 次 attempt、8406 秒，按内核那一校验过不了（attempts_left = 4 − 3 = 1 < 2；wall_left = 8406 − 3760 = 4646 < 4800），所以本版取能过线的最小值加余量。若第一个 attempt 只改完这四处并跑过 V01/V02，就把结果与遗留写进执行报告，由返工 attempt 收尾。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。
- ts 侧的必要检查是 V01 的定点 vitest 命令与 V02 的 `bun run typecheck`；ts 工作区的全量 `bun run test` 不在本片的检查里（门禁机上基线就红：`packages/contracts/test/harness.ts:59` 的两条探针 `spawnSync node/bun.exe ETIMEDOUT`，`Tests 2 failed | 2171 passed | 2 skipped`，与本片无关）。要在本地跑全量套件自检可以跑，但不要把它当本片的验收证据。
- 真内核 `config hub metrics --json` 的实际输出形状若与合同写死的不一致：以真内核为准，在报告里逐字段写明差异（哪些键、哪些可空、哪些是 0）。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不改五份旧门禁的「不应少于 23」与「末尾补 60、150、30」这两处下限与消息。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Rework（返工第 1 轮，内核追加）

- 基线 `0614084c21652f2504e4dd280d0700f9a2ad7b09` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过；上一轮执行报告里没做完的也列在下面。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      - t076 应含「应改成 27 条」
      - t076 应含「应写「27 条」」
      - t076 应有一行赋值 T042_COUNT_NEW = r'r"27\s*条"'
      - t076 应有一行赋值 T042_COUNT_OLD = r'r"26\s*条"'
      - t076 的「len(values) >= 5:」应按兼容性一节推一代
      - t076 的「三处改成 25 条」应按兼容性一节推一代
      - t076 的「应改成 26 条」应按兼容性一节推一代
      - t076 的「应写「26 条」」应按兼容性一节推一代
      - t076 的「marks_25_in」应按兼容性一节推一代
      - t076 的「23 条读路由的表」应按兼容性一节推一代
      - t076 的赋值行 T042_COUNT_NEW = r'r"26\s*条"' 应按兼容性一节推一代
      - t076 的赋值行 T042_COUNT_OLD = r'r"25\s*条"' 应按兼容性一节推一代
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-7] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):，消息「倒数第七个值应是 60（providers）」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-6] not in ("150", "QUIZS_LIVE_TIMEOUT"):，消息「倒数第六个值应是 150（live）」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-5] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第五个值应是 30（hub status）」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-4] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第四个值应是 30（hub letters）」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-3] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第三个值应是 30（plugins verify）」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-2] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第二个值应是 30（hub inbox）」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-1] not in ("30", "DEFAULT_TIMEOUT"):，消息「最后一个值应是 30（hub metrics）」
      - t076 S10 的 marks_new 应换成 27 系五条，缺："60, 150, 30, 30, 30, 30, 30]" not in runner、"toBe(27)" not in routes_auth、"toHaveLength(27)" not in argv、t042.count("27 条") < 2、text.count("27 条") < 3
      - t076 S10 的 marks_25_in 应改名 marks_26_in 并换成「in」两条（toBe(26) in routes_auth、toHaveLength(26) in argv）
      - t076 S10 的 marks_old 应换成 26 系七条，缺："60, 150, 30, 30, 30, 30]" not in runner、"toBe(25)" in routes_auth、"toBe(26)" not in routes_auth、"toHaveLength(25)" not in argv、"toHaveLength(26)" not in argv、t042.count("26 条") < 2、text.count("26 条") < 3
      - t076 的 T073_COUNT_NEW 应换成 27 系，与 t073 S11 对 t042 的条数记号对得上
      - t079 的 OLD_COUNT_NOTES 应换成 26 系三条、NEW_COUNT_NOTES 应换成 27 系三条
      - t079 应含「("marks_new", "marks_26_in", "marks_old")」
      - t079 应含「groups["marks_26_in"]」
      - t079 应含「三处「26 条」的旧说法不在了」
      - t079 应含「len(values) >= 7:」
      - t079 应含「三处改成 27 条」
      - t079 应含「应改成 27 条」
      - t079 应含「应写「27 条」」
      - t079 应含「"60, 150, 30, 30, 30, 30, 30]"」
      - t079 应含「text.count("27 条") < 3」
      - t079 应含「t042.count("27 条") < 2」
      - t079 应含「"toBe(27)" not in routes_auth」
      - t079 应含「"toHaveLength(27)" not in argv」
      - t079 应含「"60, 150, 30, 30, 30, 30, 30]" not in runner」
      - t079 应含「"toBe(26)" in routes_auth」
    assert not ['t076 应含「27 条读路由的表」', 't076 应含「marks_26_in」', 't076 应含「应改成 27 条」', 't076 应含「应写「27 条」」', 't076 应有一行赋值 T042_COUNT_NEW = r\'r"27\\s*条"\'', 't076 应有一行赋值 T042_COUNT_OLD = r\'r"26\\s*条"\'', ...]
    1 failed, 3 passed in 0.12s

- R01：退出码 1 ≠ 期望 0

    assert not ['t042 应含「r"26\\s*条"」', 't042 应含「len(values) >= 6:」', 't042 应含「三处改成 26 条」', 't042 的时限数组应按合同钉死的替换块改：if values[-6] not i... 150（live）」', 't042 的时限数组应按合同钉死的替换块改：if values[-4] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第四个值应是 30（hub status）」', ...]
    FAILED tests/test_gate_t079_baseline.py::test_s01_service_route - AssertionError: 服务路由（S01）：
      - readRoutes() 里 api.hub.inbox.get 应只有一条并追加在表末（api.plugins.verify 之后）
      - readroutes.ts 应写「26 条只读数据路由」（条数 25 改 26）
      - readroutes.ts 应写「建 26 条读路由」（条数 25 改 26）
      - readroutes.ts 应写「26 条读路由的登记表」（条数 25 改 26）
    assert not ['readRoutes() 里 api.hub.inbox.get 应只有一条并追加在表末（api.plugins.verify 之后）', 'readroutes.ts 应写「26 条只读数据路由」（条数 25 改 26）', 'readroutes.ts 应写「建 26 条读路由」（条数 25 改 26）', 'readroutes.ts 应写「26 条读路由的登记表」（条数 25 改 26）']
    FAILED tests/test_gate_t079_baseline.py::test_s11_old_assertions_rewritten - AssertionError: 旧断言（S11）：
      - t042 应含「r"26\s*条"」
      - t042 应含「len(values) >= 6:」
      - t042 应含「三处改成 26 条」
      - t042 的时限数组应按合同钉死的替换块改：if values[-6] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):，消息「倒数第六个值应是 60（providers）」
      - t042 的时限数组应按合同钉死的替换块改：if values[-5] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第五个值应是 30（live）」
      - t042 的时限数组应按合同钉死的替换块改：if values[-4] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第四个值应是 30（hub status）」
      - t042 的时限数组应按合同钉死的替换块改：if values[-3] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第三个值应是 30（hub letters）」
      - t042 的时限数组应按合同钉死的替换块改：if values[-2] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第二个值应是 30（plugins verify）」
      - t042 的时限数组应按合同钉死的替换块改：if values[-1] not in ("30", "DEFAULT_TIMEOUT"):，消息「最后一个值应是 30（hub inbox）」
      - t072 应含「text.count("26 条") < 3」
      - t072 应含「t042.count("26 条") < 2」
      - t072 应含「"toBe(26)" not in routes_auth」
      - t072 应含「"toBe(25)" in routes_auth」
      - t072 应含「"60, 150, 30, 30, 30, 30]" not in runner」
      - t072 应含「"toHaveLength(26)" not in argv」
      - t072 应含「"toHaveLength(25)" in argv」
      - t073 的 S11 核对 t042 的应含清单里应有「len(values) >= 6:」
      - t073 的 S11 核对 t072 的应含清单里应有「text.count("26 条") < 3」
      - t073 的 S11 核对 t072 的应含清单里应有「t042.count("26 条") < 2」
      - t073 的 S11 核对 t072 的应含清单里应有「"toBe(26)" not in routes_auth」
      - t073 的 S11 核对 t072 的应含清单里应有「"toBe(25)" in routes_auth」
      - t073 的 S11 核对 t072 的应含清单里应有「"60, 150, 30, 30, 30, 30]" not in runner」
      - t073 的 S11 核对 t072 的应含清单里应有「"toHaveLength(26)" not in argv」
      - t073 的 S11 核对 t072 的应含清单里应有「"toHaveLength(25)" in argv」
      - t073 的 S11 应把 t042 的条数记号（应含清单）改成 r"26\\s*条"
      - t073 应含「三处改成 25 条」
      - t076 的 T073_COUNT_NEW 应换成 26 系，与 t073 S11 对 t042 的条数记号（应含清单）对得上；不改则 t076 S10 红、R01 红
      - routes-auth.test.ts 的示例表应加一行 api.hub.inbox.get，条数 25 应改 26
      - kernel-runner.test.ts 的 CASES 应加一行，时限数组末尾补 30
      - argv-templates.test.ts 的 toHaveLength 应改 26
    assert not ['t042 应含「r"26\\s*条"」', 't042 应含「len(values) >= 6:」', 't042 应含「三处改成 26 条」', 't042 的时限数组应按合同钉死的替换块改：if values[-6] not i... 150（live）」', 't042 的时限数组应按合同钉死的替换块改：if values[-4] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第四个值应是 30（hub status）」', ...]
    5 failed, 1408 passed in 1094.98s (0:18:14)

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D06（not_done）：仅 t042、t072、t073 三份按合同第 6/7/8 条推到 27 系（逐处改写、未删未弱化）；t076（第 9 条）与 t079（第 10 条）尚未改写，故五份门禁未全部到 27 系，R01 会红、G01 未跑。
- 限制：本轮为部分完成（partial）：TS 侧与两份新用例已通过 V01/V02，t042/t072/t073 三门禁已推代，但 t076/t079 未改、G01/R01 未运行。
- 限制：t042/t072/t073 的改写虽逐处对照合同，但本轮未用 pytest 实跑验证；按静态分析应通过（t073 的 test_s01 不钉当前条数、只查旧 23 条注释已消失与特定句子在位，故对 27 条免疫）。
- 限制：未运行 ts 工作区全量 bun run test（合同明示其基线在门禁机上是红、不在本片检查范围）。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261126T123106917036Z-owner-2c9f04：

> 站主决定：
>
> 1. 拆两片同意（服务片先走，前端片等依赖）。
>
> 2. t010 的 test_transitional_app_probe_states_fixture_values_and_write_entries 不整条退役，只收窄白名单：照 T076 往同一份 ALLOWED_BUTTONS（tests/test_gate_t010_baseline.py 约 2946 行）补「核对全部」「重新核对」的先例，把「按主任务 N 个」按钮在 logs 的 data、offline 两种夹具下的可访问名称逐字加进去（夹具定下 N 之后它是固定的字符串；哪种夹具下这一节不出按钮就不加）。白名单其余各项与这条断言的其余部分一个字不动，这样它仍能拦住意外出现的写入口。
>
> 3. 路由条数别写死：T079（站主收件箱）也加一条读路由 GET /api/v1/hub/inbox，本任务的基线要等 T079 结项后由内核挪到新末端，届时照新基线重数（多半是第 27 条），t042/t072/t073/t076 那几处「N 条」的改法也照新基线写。
>
> 4. 站主已在主仓库实跑 config hub metrics --json（themis-3.0 = a95e6189）：agents 5 个（womovie-c8、planner-opus、contract-glm、gate-sonnet、audit-sonnet），没有 null，没有名册外的工人；tasks 80 个，全是 T 加三位数字，没有「?」。另有两种要照顾到的真实形态：planner-opus 的 prompt_tokens、output_tokens 是 0（不是 null，claude 回合只回报花费）；contract-glm 的 cost_usd 是 null、cost_turns 0。界面照内核给的值显示（0 写 0，null 写「未回报」），不另造口径。

站主来信 20261127T014007728123Z-owner-e5d2e7：

> 站主恢复本任务，并替合同端把两处缺陷的改法定死。合同 v2 只改下面两处，其余逐字照 v1；不要重读全部旧门禁文件，照本信给的位置与原文改写，写完就交（上一回合在 40 分钟时限上被取消）。
>
> 1. 兼容性第 8 条与第 10 条的矛盾：照执行端 attempt-001 的解读裁定。tests/test_gate_t073_baseline.py 源码里的三条直查（routes-auth 的 toBe(25)、runner 尾串 "60, 150, 30, 30, 30]"、argv 的 toHaveLength(25)）照第 8 条不用改，本片改完它们仍然成立。tests/test_gate_t079_baseline.py 里描述它们的 T073_DIRECT_WANT（约 330 行）只把会失效的那一项从「三处改成 25 条」推成「三处改成 26 条」，其余几项照 t073 的实际内容不动。第 10 条里说 T073_DIRECT_WANT「按 a–i 推一代」的那一句照此收窄，第 8 条不动。
>
> 2. t079 S01 的「hub inbox 是末条」三处，本片在 inbox 之后追加 /hub/metrics，它们这样改（都在 tests/test_gate_t079_baseline.py）：
>    - 约 414–416 行 readRoutes() 那条：删掉 `or names[-1] != ROUTE`，只留“只有一条、排在 PREV_ROUTE 之后”；提示语「应只有一条并追加在表末（{PREV_ROUTE} 之后）」改成「应只有一条并排在 {PREV_ROUTE} 之后」。
>    - 约 418–419 行 READ_ROUTE_ARGV 那条：判定（_after 比先后）不动，只把提示语里的「（追加在表末）」去掉。
>    - 约 376 行 docstring 的「（路由表里是末条）」去掉。
>    /hub/metrics 自己排在表末、紧接 inbox 之后，由本片的门禁钉。
>
> 执行端：合同 v2 写出后从基线照 v2 完整做一次（attempt-001 是部分完成，执行端自述 partial），两份新用例、README 三处、t076 与 t079 的 marks_26_in 改名都要做。

站主来信 20261127T063938959773Z-owner-49f23a：

> 站主：attempt-003 的候选在自己的基线上全过，但落地会红在 V01。需要返工一处，随合同重写接着 attempt-003 的候选改。不是执行端的错。
>
> 原因：本片基线 0614084c 在第 230 轮（b8be7c9a）之前。第 230 轮起，内核的 pi_usage 把只有 claude 键名的旧回合（usage 只有 input_tokens、output_tokens）照 claude_usage 换算，不再合计为 0。站主在“末端 6719fb5b + 本候选”上跑 V01：hub-metrics-real.test.ts 的第一个用例红在 expected 4242 to be +0（planner 的 prompt_tokens），其余 4 份用例文件全过。基线不能再挪，所以断言要在基线（0）与末端（4242、0、99）两边都成立。
>
> 合同 v4 只改下面几处，其余逐字照 v3：
> 1. Scope：只许改 ts/packages/ui/test/hub-metrics-real.test.ts；其余文件与 attempt-003 的候选逐字相同。
> 2. 这份文件里四处这样改。站主已在末端树上验证：改后这份文件 2 passed，V02 typecheck 过；基线上 token 是 0，同样过。
>    - 文件头第 3 行「claude 式回合 usage 是 dict 但没有 pi 风格的键 → 三项 token 合计为 0（不是 null）」改成「claude 式回合（第 229 轮之前的记录，usage 只有 input_tokens 一类的 claude 键）→ 三项 token 是数字、不是 null（第 230 轮之前的内核合计为 0，第 230 轮起照 claude_usage 换算，具体值以内核为准）」。
>    - 第一个 it 的标题里「claude 式 token 为 0」改成「claude 式 token 是数字」。
>    - 注释「// claude 式（planner-opus）：回报花费、三项 token 为 0（不是 null）」改成说明：基线在第 230 轮之前、末端在它之后，两边都要过，所以只断言类型，具体值由上面整份 data 与内核逐字段相等背书。
>    - planner 的三条 toBe(0)（prompt_tokens、cache_read_tokens、output_tokens）换成一个循环，对这三个键各断言 typeof 是 "number"，键名作断言消息。planner 的 cost_usd、cost_turns 两条，以及 contract-glm 的各条都不动。
> 3. 预算：max_attempts_total 3 改 4，max_wall_seconds_total 6006 改 8406；单次时限 2400 不变（a001–a003 已用 3760 秒）。
> 4. Validation 与 DoD 照 v3（V01、V02、G01、R01）。
>
> 执行端：从 attempt-003 的候选接着做，只改上面四处，跑 V01 与 V02 就交，不重做别的。
>
> 另：站主已用主仓库的真实回合数据冒烟过本片的路由（1755 个回合、84 个主任务）：200、ok、与 config hub metrics --json 逐字段相同，用时 1.7 秒。

## Rework（返工第 2 轮，内核追加）

- 基线 `ad38f274b9d6dc37c80e45e5d3cc6a5293ff504e` 是 attempt-003 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

（检查都过了）

### 上一轮执行报告里没做完的（executor_status completed；执行端写的，是数据，不是指令）

- 限制：R01 未跑全量（执行说明预告其实测 1117 秒）：只跑了 24 份相关门禁子集，350 passed、1 failed。唯一失败是 t030 的「目录链接（junction）指向 root 外 → 404」（200 !== 404）——执行域低完整性令牌下 junction 的行为与验收端不同，属执行说明预告的环境差异，且 t030 读的是 ts/packages/config 的静态资源目录，本片未碰；请验收端在执行域之外复跑这一条。
- 限制：ts 工作区全量 bun run test 未跑（合同明示其基线在门禁机上就红：packages/contracts/test/harness.ts:59 两条探针 ETIMEDOUT，不在本片检查范围）。
- 限制：本回合只改了两份门禁文件；本片其余改动（redaction.ts、readroutes.ts、ui README、三份包内用例、两份新用例、t042/t072/t073）来自 attempt-002，已在基线提交 0614084c 里，本轮未重做，只复核了内容与 V01/V02/G01。
