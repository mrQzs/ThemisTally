# TASK: t089-desktop-hub-turns

<!-- 服务片合同（v9）。base_sha 只在 Identity 一节写一次，头注释里不出现第二个提交号。
     站主 20261202T013042328368Z 的决定：门禁收窄提交 bffe0ce8 已撤回（整棵树回到 48203495 的形状），
     本片走 (b)：六份旧门禁（t042、t072、t073、t076、t079、t080）由执行端在同一个 attempt 里照「兼容性」一节推一代。
     所以本片没有「执行基线必须含某个门禁提交」这条口径，也没有「收窄后应 1478 passed」这条判据：
     与 Identity.base_sha 匹配的那份基线记录上，整套门禁（t001–t087）是 1479 passed，这是正常值。
     本片保持一片：推代只改记号里的数字与末尾下标/尾串——不放宽、不删检查、不撤互钉；
     推代之外不碰任何 tests/test_gate_*.py（T089 自己的门禁由门禁端另写，执行端一个字节都不许碰）。
     本片照常改的产品侧：readroutes.ts 的三处条数注释与登记表、routes-auth / kernel-runner / argv-templates 三份包内用例、README。
     第 28 条由 T089 自己的门禁钉（tests/test_gate_t089_baseline.py，门禁端另写，执行端不许碰）。
     v6 相对 v5 的改动（其余各节沿用 v5 原文）：只改「兼容性」一节里 t076、t079、t080 三份的条目——
     每条按新基线上逐字 grep 核对过的行号与原文重写（v5 有几处行号错位：t076 的「互钉消息」真实落点是 :945
     不是 :806-809，t079 的是 :794 不是 :790-792，t079 的 RUNNER_TAIL 是 :371-372 不是 :370-371）；
     v5 那条写在 t079 一节里的「模块 docstring :19-20」（marks_new 27 系五条…）在 t079 自己的模块 docstring 里，
     t076 里没有这段文字——t076 的落点是 S10 的 :914-:921 三个元组（引用点 :924、:935），v6 已写清；
     另外修正 v5 表里三处实质错误：t080 的 MARKS_28_IN 应是 E6/E7、MARKS_27_IN 应是 O6/O7；
     t080 的 t079_old 里「三处改成 25 条」保持不动（推成「三处改成 26 条」会撞上 t079 自己 T073_DIRECT_WANT 的同一句）。
     v8 相对 v7 的改动（其余各节沿用 v7 原文），照站主 20261202T082545952946Z 的三项裁定：
     一、互斥项照实推一代：t079 的 T073_DIRECT_WANT（:353-354）里会失效的那一项「三处改成 26 条」推成「三处改成 27 条」
     （同组其余四项一字不动）；t080 的 T079_DIRECT_WANT（:166-171）同步这一项，:168-169 的注释与 :722-723 的断言消息同步一句；
     「兼容性」一节的 t079、t080 两节照此补行，并删掉「:353-:354 一个字不动」那句。
     二、t042 的 800 字窗口：接受执行端在 readroutes.ts 的 READ_ROUTE_SPECS 声明之前加的那一行注释
     「// Quizs 两条读路由的 argv 与时限见上。」，写成正式做法（位置、逐字原文、理由见 Behavior contract 与 Steps 3）；
     t042 的 800 字窗口一个字不动（改窗口就是放宽测试，按用户 12-01 的规则不做）。
     三、自检句与 D10 的口径改成「27 系七条不再作为应含记号出现」（27 系七条仍作为禁含清单的记号留着）。
     v9 相对 v8 的改动（其余各节沿用 v8 原文），照站主 20261202T095056469309Z 的裁定：
     一、「兼容性」一节的逐份逐条表改为以 attempt-002 候选相对它的基线（8be5ff34 → 4de5e28）在六份门禁上的 diff 为准，
     逐条照抄（文件、用例名、行号、原值 → 新值）：diff 里的每一处门禁改动表里都有一行，表里没有 diff 之外的行
     （唯一的例外是站主 20261202T082545952946Z 裁定的那一条）；diff 共 30 个 hunk（t076 6、t079 8、t080 16），
     表里 92 行 diff 行与之一一对应；一审点名的三处（t079 :799-800、t080 :630、t080 :650）已在表内。
     二、t042、t072、t073 三份在这个 diff 里没有改动（它们的推一代已在 attempt-001 的候选里做完，是本 attempt 基线树的一部分），
     表里逐份写明「本 attempt 不动，只核对已是新值」。
     三、:617-660 那句改成「除 :630 与 :650 两处引用要跟着改名，其余随上表自动变」。
     四、共用字面量族里删掉 v8 的【条数正则记号】与【时限数组末八位】两张族表（用到它们的行已在新值上）。
     Identity 的 plan_version 与 base_sha、Budget 行按内核《合同要求》改（Budget 计入已用的 2 次 attempt、2207 秒）。 -->

## Identity
- plan_version: 9
- repository: themis-3.0
- base_sha: f40e69f44273f190b90298aaea929ed65acd3372
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
本机服务（`ts/packages/ui`）新增第 28 条只读路由 `GET /api/v1/hub/turns?task=T[&last=N]`：内核命令写死 `config hub turns --task=<T> [--last=<N>] --json`，时限 30 秒（`DEFAULT_TIMEOUT`），要会话（不标 public）；响应先投影拦下多出来的键，再按新白名单 `HUB_TURNS_ALLOW` 逐字段校验。前端（`desktop/web`）新增 `getHubTurns(task, last?)` 与三个类型、一份浏览器夹具。

## Non-goals
- 不做界面（T090 排在本片之后）：`desktop/web/src/pages/` 下不加不改任何文件，不改任何 `*Page.tsx`、`src/components/`、`src/shell/`。
- 不改 `scripts/`（内核 `kit_hub.py`、`kit_roles.py`、`kit_config.py`、`pi_dispatch.py` 一律不碰）、`ts/packages/config`、`ts/packages/hub`、`ts/packages/kernel`、`ts/packages/base`。
- 不改既有 27 条读路由与它们的白名单（`HUB_ROLES_ALLOW`、`HUB_STATUS_ALLOW`、`HUB_LETTERS_ALLOW`、`HUB_INBOX_ALLOW`、`HUB_METRICS_ALLOW`、`QUIZS_*`、`PLUGINS_VERIFY_ALLOW` 一个字不动）。
- 不改写路由、`server.ts`、`routes.ts` 的 public 名单；不加依赖；不改 `ts/package.json`、`ts/bun.lock`、`desktop/web/package.json`、`desktop/web/package-lock.json`。
- 不改 `tests/test_gate_t089_*.py`（门禁端另写，执行端一个字节都不许碰）；`tests/` 下其余文件一个都不许碰（六份点名的旧门禁除外，见 Scope 与「兼容性」一节）。

## Repository facts
- 入口：`ts/packages/ui/src/readroutes.ts`。读路由三张表都在这里：`READ_ROUTE_ARGV`（`:97`-`:129`，argv 模板，末条 `api.hub.metrics.get` 在 `:129`）、`readRoutes()`（`:471` 起，路由表）、`READ_ROUTE_SPECS`（`:731`-`:758`，登记表，27 条，末条 `api.hub.metrics.get` 在 `:758`）。
- 条数注释三处（逐字核对过）：`:1`「// 27 条只读数据路由…」、`:470`「建 27 条读路由…」、`:726`「27 条读路由的登记表…」。登记表说明的逐句说明在 `:726`-`:729`，第 27 条那句（hub metrics）在 `:729` 末尾。
- 既有路由的写法照抄 `api.hub.metrics.get`（`:713`-`:720`）与 `api.hub.inbox.get`（`:693`-`:711`，收查询参数的那种）：`method: "GET"`、`pattern: exact("/api/v1/hub/xxx")`；不标 public；`badParam` 是既有机制（回 400、消息前缀 `ERROR: `、**不起子进程**）。`api.hub.letters.get`（`:670`-`:678`）用 `^T[0-9]{3,6}$` 与「任务号不合法」这句提示，新路由照它写。
- 六份旧门禁里的「27 系」记号在树上都还在（本回合核对的行号与原文逐条列在「兼容性」一节里；六份门禁分别是 `tests/test_gate_t042_baseline.py`、`tests/test_gate_t072_baseline.py`、`tests/test_gate_t073_baseline.py`、`tests/test_gate_t076_baseline.py`、`tests/test_gate_t079_baseline.py`、`tests/test_gate_t080_baseline.py`）。**执行树以 Identity.base_sha 为准**：若「兼容性」一节列的某条「原值」原文在执行树的对应文件里根本找不到（说明那一棵树是别的形状的门禁），执行端停下报告（Stop conditions 第二条）。
- 白名单与校验器：`ts/packages/ui/src/redaction.ts`。既有件：`allowEnum`（`ts/packages/base/src/secrets.ts:275`）、`allowNullableId`（`redaction.ts:20`）、`allowBindingName`（`redaction.ts:25`）、`allowNonNegativeInt`（`redaction.ts:109`）、`allowIsoSecondUtc`（`redaction.ts:126`，null 放行）、`allowEffortLevels`（`redaction.ts:133`，null 放行）、`allowNullablePreviewText`（`redaction.ts:245`）、`allowPreviewText`（`redaction.ts:89`）、`allowHubMetricsAgent`（`redaction.ts:480`）、`allowHubMetricsCount`（`redaction.ts:487`）、`allowHubMetricsSeconds`（`redaction.ts:495`）、`allowHubMetricsCost`（`redaction.ts:503`，接 null）、`allowHubTaskId`（`redaction.ts:220`）、`allowHubLetterTaskId`（`redaction.ts:382`）、`HUB_METRICS_ALLOW`（`redaction.ts:518` 起）、`HUB_INBOX_ALLOW`（`redaction.ts:431` 起）、`HUB_ADAPTER_ENUM`（`redaction.ts:15`，是岗位绑定名那一套、里头是 claude-code，本片不复用）。
- 白名单机制（`ts/packages/base/src/secrets.ts:214`-`:231`）：`AllowList` 的元素是 `[路径, 校验函数]`；路径走到末段时**整份值**交给校验函数，通过就原样给、**不再往下走**，不通过就换成 `<redacted>`；**没登记的键原样留着**（T080 的用例 `hub-metrics-routes.test.ts:111`-`:141` 钉着这一点）。**因此容器键 `turns` 与 `totals` 本身不能登记**（登记了就不会再往里走到叶子），叶子逐个登记。
- `allowId` 的形状是 `TASK_ID_RE`（`ts/packages/base/src/secrets.ts:47`：`^[a-z0-9][a-z0-9-]{0,63}$`），所以 `binding_profile` 的四个真实值（quizs-minimax-max、quizs-glm、quizs-minimax-high、pi-deepseek-flash）合 `allowNullableId`。
- 内核命令确实存在：`scripts/pi_dispatch.py:231` 的选项表里有 `("config", "hub", "turns"): ("repo", "task", "last", "json")`。
- 输出形状（`scripts/kit_hub.py`，逐字读过）：
  - `HUB_TURN_FIELDS`（`:9010`-`:9012`）= 每行 23 个键，次序是 `turn_id`、`session_key`、`agent`、`started_at`、`finished_at`、`seconds`、`exit_code`、`output_ok`、`timed_out`、`violations`、`deliver_refusals`、`cost_usd`、`prompt_tokens`、`cache_read_tokens`、`output_tokens`、`adapter`、`model_requested`、`models`、`binding_profile`、`effort_requested`、`effort_mapped`、`effort_effective`、`quizs_fallback`。
  - `turn_detail`（`:8825`-`:8835`）：每行**给齐**那 23 个键——`TURN_DETAIL_KEYS` 照记录原样给，**记录里没有的那一项是 None（不是缺键）**；`output_ok` 由 `output_error` 推出（记录里没有这一项时是 null）、`violations` 只给条数（没有时 null）。
  - `hub_turns`（`:9015`-`:9027`）：顶层 `schema_version`（`hub-turns.v1`）、`task`、`turns`、`totals`、`truncated`；`totals = turn_usage(mine)` 加 `exec_attempts`、`exec_seconds`；`turn_usage`（`:8978`-`:8981`）是 `turns`、`seconds`、`cost_usd`、`cost_turns` 四项，所以 **totals 恰 6 项**。
  - `truncated` = 给了 `--last` 且回合数多于 N 时为真；`totals` 永远数全部回合。
- 站主已核实的外部事实（主仓库实跑 1910 个回合、0 失败，直接写进白名单取值，**不要再请站主复核**）：
  - `turn_id` 全是 `utc_compact` + `-` + 4 位十六进制（如 `20261201T032917400634Z-8cb2`）。
  - `adapter` 只出现 claude(47)/pi(164)/quizs(570)/null(1129)；**不复用 `HUB_ADAPTER_ENUM`**（`redaction.ts:15` 是绑定名那一套，里头是 claude-code）。hub 名册里 exec-step 用 `dispatcher`、jev-judge 用 `jev`（`scripts/kit_hub.py:199`、`:217`），但执行端与 JEV 不进 hub 回合记录，多放这两个名字不会误遮合法旧值。
  - `started_at`/`finished_at` 全是秒级 Z（`YYYY-MM-DDTHH:MM:SSZ`），不认小数秒。
  - `effort_requested` 只 high/max、没有 null；`effort_mapped`、`effort_effective` 为 null/high/max；真实数据没有逗号连档，但白名单仍按源码允许多档的写法、取值限七档。
  - `exit_code` 整数 1907、null 3；`seconds` 全浮点；`output_ok`/`timed_out` 全布尔；`violations` 全整数；`deliver_refusals` 整数/null；`cost_usd` 浮点/null；`prompt_tokens`/`cache_read_tokens`/`output_tokens` 整数/null。
  - `models` 只出现长度 1 或 0 的数组，元素有「提供方/模型」与裸模型名两种 → 逐元素挂 `allowBindingName`，null 整项放行。
  - `model_requested` 全是非空文字（10 种）。
  - `binding_profile`：null 1550，文字只有 quizs-minimax-max / quizs-glm / quizs-minimax-high / pi-deepseek-flash 四种。
  - `quizs_fallback`：null 1904、文字 6 次（3 种原文，约 300 字中文，带命令行示例与「纪元秒 N」）→ 按非空文字放行，长度上限至少 1000 字。
  - 回合记录的 `agent` 只出现 5 个工人名（womovie-c8 / gate-sonnet / audit-sonnet / contract-glm / planner-opus）；名册外的工人名照 metrics 的做法放行（只遮那一个叶子，不遮整行）。
- 信封语义（`ts/packages/ui/src/kernelenvelope.ts:119`-`:147` 的 `completedResponse`）：给了 `synthetic` 就不解析 stdout，但 `redactJson(data, allow)` 仍对 synthetic 生效（白名单照走）；`ok` = 退出码是否为 0；`data` 为 null 时信封里写 `null`；`exitCode` 非 0 且 stdout 不是合法 JSON 时 data 为 null。`parseJsonData`（同文件 `:60` 附近）解析不了返回 `undefined`（与 `null` 区分）。
- 前端写法（`desktop/web/src/api.ts`）：`getHubMetrics` 在 `:822`-`:828`（live 分支 `client.get<HubMetricsData>('/api/v1/hub/metrics', undefined, 30)`，桩分支走 `read(['config','hub','metrics','--json'], (mode) => okEnvelope(...))`）；类型在 `:282`-`:325`；夹具在 `src/mock/hub-metrics.ts`（文件头照抄那个写法：标「示意数据」、说明形状与可空项、纯类型导入）；`read()` 让 `?mock=` 的 loading/error 先于情景；五态用例照 `desktop/web/tests/api-hub-metrics.test.ts`（live 分支记下路径/查询/时限 + data/empty/error/loading 四态 + 深拷贝）。`LiveClient.get<T>(path, query?: Record<string, string|undefined>, timeoutSeconds?)` 见 `desktop/web/src/live/mode.ts:12`。
- 替身与真内核用例的写法照 `ts/packages/ui/test/hub-metrics-routes.test.ts`（替身：`FAKE_KERNEL_JSON` 喂 JSON、`argvsOf(started.report)` 断言不起子进程、`envelopeOf` 读信封）与 `ts/packages/ui/test/hub-metrics-real.test.ts`（真内核：临时 git 仓库 + `.agent/mailbox/turns/<工人>/<回合>/result.json` + ledger/events.jsonl 一对 exec 事件、`cli(...)` 直接跑内核与路由的 `data` 逐字段相等）。
- 超时的测法（`ts/packages/ui/test/kernel-runner.test.ts:201`-`:208`）：起服务时覆盖时限（`startApp({ timeouts: { 路由名: 1 } })`）+ 替身内核挂住（`process.env["FAKE_KERNEL_SLEEP_MS"] = "8000"`），断言 504、信封 `ok=false`、`exit_code` 是 null、`messages` 只有一行。
- 门禁钉住面（本片要改的门禁只有这六份，其余门禁一个字都不碰）：t042、t072、t073、t076、t079、t080 里钉着「读路由正好 N 条」「某条在表末」「时限数组倒数第几个值」「最后一条是 metrics」这类记号。**本片把它们照实推一代（27 系 → 28 系）**：条数 27 改 28，倒数下标与尾串原文照新的末尾改，「hub metrics 在表末」改成「hub turns 在表末」，其余被钉的原文（README 两句「23 条」、「api.hub.roles.get 是第 20 条」、各门禁自己的白名单与路径清单）一字不动。逐份逐条的对照写在下面的「兼容性」一节，执行端照表改。
- README 里两句**必须原样保留**（仍被 t042、t072、t076、t080、t083、t086 逐字钉着）：「本片加的 23 条只读数据路由」（`:54`）与「23 条读路由、预览、14 条写路由」（`:124`）。
- 工具链：`ts/package.json` 是 bun 工作区（packageManager bun@1.4.2、`ts/bun.lock`、`vitest` 2.1.8、`typecheck` = `tsc -p tsconfig.json`）；ts 侧跑定点用例的写法是 `node node_modules/vitest/vitest.mjs run <用例路径…>`（cwd `ts`）。`desktop/web/package.json`：`test` = `vitest run`、`typecheck` = `tsc --noEmit`、`vitest` 2.1.8、有 `package-lock.json`。ts 工作区的全量 `bun run test` 在门禁机上基线就红（T080 记录：`packages/contracts/test/harness.ts:59` 的两条探针 ETIMEDOUT），**不在本片的检查里**。
- 基线检查：内核在执行前跑过并记录（`.agent/runs/t089-desktop-hub-turns/baseline/`；**目录名随每次重跑递增，不固定**）。**判读只认「该记录的 `checks.json` 里 base_sha 与 Identity.base_sha 相等」的那一份**（当前匹配到的那一份就是它）；不匹配的那些都是对更早的基线跑的、**已过时**。匹配到的那一份上：R01 **1479 passed**（这是正常值，不是停下条件）；V01/V02/V04 绿；V03 红在「目标文件不存在」；G01 红在 7 条「目标未实现」（都是 AssertionError，无收集错误、无 skip）。
  - **判据**：基线上整套门禁（t001–t087）是 **1479 passed**；候选树上照新门禁核（R01 由内核在候选树上跑）。执行端不必在动手前重跑整套门禁，只跑 Setup 与 Validation commands 里跟自己改动相关的检查。
  - 若内核刚改写了 base_sha、还没有与它匹配的那一份记录（新记录还没生成、目录名会变成下一份）：不指认任何一份旧记录，按上面的判据自行核对执行树。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - ts/packages/ui/README.md
  - desktop/web/src/api.ts
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t076_baseline.py
  - tests/test_gate_t079_baseline.py
  - tests/test_gate_t080_baseline.py
  - desktop/web/src/mock/hub-turns.ts
  - desktop/web/tests/api-hub-turns.test.ts
  - ts/packages/ui/test/hub-turns-real.test.ts
  - ts/packages/ui/test/hub-turns-routes.test.ts
- allowed_new_files:
  - ts/packages/ui/test/hub-turns-routes.test.ts
  - ts/packages/ui/test/hub-turns-real.test.ts
  - desktop/web/src/mock/hub-turns.ts
  - desktop/web/tests/api-hub-turns.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t089_*.py
  - scripts/**
  - ts/packages/config/**
  - ts/packages/hub/**
  - ts/packages/kernel/**
  - ts/packages/base/**
  - desktop/web/src/pages/**
  - desktop/web/src/components/**
  - desktop/web/src/shell/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- `tests/` 下除了上面点名的六份旧门禁以外一律禁改：允许集合是白名单，不在 `allowed_modified_files` / `allowed_new_files` 里的文件（`tests/` 下其余门禁基准、`tests/` 下其余用例与 fixtures 等）改动一律算越界；`tests/**` 这个模式不写进 forbidden_paths，是因为内核校验不允许同一路径同时出现在允许集合与 forbidden_paths，而那六份点名文件必须在允许集合里（否则执行端改它们就是越界；先例照 T080 的 v7 合同）。那六份**只**按「兼容性」一节逐条照实推一代，不放宽、不删检查、不撤互钉。`tests/test_gate_t089_*.py` 仍是一个字节都不许执行端碰。

## Behavior contract
- 正常输入：`GET /api/v1/hub/turns?task=T072`（带会话）→ 服务起一个内核子进程跑 `config hub turns --task=T072 --json`，时限 30 秒，信封照既有七字段约定（`ok`、`exit_code`、`data`、`output`、`messages`、`command`、`elapsed_ms`），`data` 是内核给的 `hub-turns.v1` JSON 经**投影**与 `HUB_TURNS_ALLOW` 逐字段校验后的结果。带 `last` 时 argv 多一个 `--last=<N>`（`config hub turns --task=T072 --last=20 --json`），内核交最后 N 个回合、`truncated` 为真、`totals` 仍数全部回合。
- 边界输入（**先校验再起子进程**；提示文字不回显请求里的任何值）：
  - 查询参数里有 `task`、`last` 以外的任何键 → 400，信封消息逐字是 `ERROR: 参数不合格（只接受 task 与 last）`。
  - `task` 缺失、出现多次、或值不匹配 `^T[0-9]{3,6}$`（含阶段子任务号 `T072-1-plan`、带空白的值）→ 400，消息逐字是 `ERROR: 任务号不合法`。
  - `last` 出现多次、值为空、不匹配 `^[1-9][0-9]{0,3}$`（0、前导 0、非整数、带小数）或大于 1000 → 400，消息逐字是 `ERROR: last 参数不合格（1 到 1000 的整数）`。
  - 裸 `?`（`/api/v1/hub/turns?`）与没有查询串同属 `task` 缺失这一支 → 400（`ERROR: 任务号不合法`），**不起子进程**。
  - 以上每一支都要**没有子进程被起**（替身用例用 `argvsOf(started.report)` 断言为空）。
  - 没有会话 → 401（读路由一律要会话，本路由不标 public）。
  - 内核退出非 0 → 照既有映射回 200、`ok=false`、`exit_code` 原样；**stdout 是合法 JSON 时 `data` 照投影与白名单处理后的结果照给**（不是原样 stdout）；stdout 不是合法 JSON 时 `data` 不给（null）。
  - 内核 stdout 不是合法 JSON：退出码 0 → 500，信封消息逐字是 `ERROR: 内核输出不是合法的 JSON`（照 `readroutes.ts:208`-`:224` 的 `secretCheckResponse`）；退出码非 0 → 照信封回（`ok=false`、`exit_code` 原样、`data` 为 null）。
  - 超时（30 秒）→ 504，信封照既有超时信封。
- 白名单 `HUB_TURNS_ALLOW`：**恰 32 条叶子路径**（顶层 3 + 每行 23 + totals 6）。容器键 `turns` 与 `totals` 本身**不登记**（登记了白名单就不再往里走到叶子）；次序列在下面，名字照写：
  1. `[["schema_version"], allowEnum("hub-turns.v1")]`
  2. `[["task"], allowHubTaskId]`
  3. `[["truncated"], allowHubTurnsBool]`
  4. `[["turns", "*", "turn_id"], allowHubTurnsId]`
  5. `[["turns", "*", "session_key"], allowHubTurnsSessionKey]`
  6. `[["turns", "*", "agent"], allowHubMetricsAgent]`
  7. `[["turns", "*", "started_at"], allowIsoSecondUtc]`
  8. `[["turns", "*", "finished_at"], allowIsoSecondUtc]`
  9. `[["turns", "*", "seconds"], allowHubMetricsSeconds]`
  10. `[["turns", "*", "exit_code"], allowHubTurnsExitCode]`
  11. `[["turns", "*", "output_ok"], allowNullableBool]`
  12. `[["turns", "*", "timed_out"], allowNullableBool]`
  13. `[["turns", "*", "violations"], allowNonNegativeInt]`
  14. `[["turns", "*", "deliver_refusals"], allowNonNegativeInt]`
  15. `[["turns", "*", "cost_usd"], allowHubMetricsCost]`
  16. `[["turns", "*", "prompt_tokens"], allowNonNegativeInt]`
  17. `[["turns", "*", "cache_read_tokens"], allowNonNegativeInt]`
  18. `[["turns", "*", "output_tokens"], allowNonNegativeInt]`
  19. `[["turns", "*", "adapter"], HUB_TURNS_ADAPTER_ENUM]`
  20. `[["turns", "*", "model_requested"], allowBindingName]`
  21. `[["turns", "*", "models", "*"], allowBindingName]`
  22. `[["turns", "*", "binding_profile"], allowNullableId]`
  23. `[["turns", "*", "effort_requested"], allowEffortLevels]`
  24. `[["turns", "*", "effort_mapped"], allowEffortLevels]`
  25. `[["turns", "*", "effort_effective"], allowEffortLevels]`
  26. `[["turns", "*", "quizs_fallback"], allowNullablePreviewText]`
  27. `[["totals", "turns"], allowHubMetricsCount]`
  28. `[["totals", "seconds"], allowHubMetricsSeconds]`
  29. `[["totals", "cost_usd"], allowHubMetricsCost]`
  30. `[["totals", "cost_turns"], allowHubMetricsCount]`
  31. `[["totals", "exec_attempts"], allowHubMetricsCount]`
  32. `[["totals", "exec_seconds"], allowHubMetricsSeconds]`
- 新写的校验器（放在 `ts/packages/ui/src/redaction.ts`，名字照下面写死；导出与否不限，语义必须是这样）：
  - `allowHubTurnsId(value)`：**只放行字符串**，且逐字匹配 `^[0-9]{8}T[0-9]{12}Z-[0-9a-f]{4}$`（站主核实 1910 个回合全是这个形状；放行 null 不放行——记录里没有 turn_id 时那一行本来就该被遮）。
  - `allowHubTurnsSessionKey(value)`：null 放行；否则是字符串，过 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` 且不像凭据（`tokenShaped` 为假）。放行主任务号本身（`T001`）与阶段写法（`T001-2-contract`、`T087-7-audit-post`）。
  - `allowHubTurnsExitCode(value)`：null 放行；bigint 与「是整数的 number」都接（pyjson 把 Python 的 int 解析成 bigint）；**不设下限**（POSIX 上可能是负数）；小数与字符串不放行。
  - `allowNullableBool(value)`：null 放行；否则 `typeof value === "boolean"`（`output_ok`、`timed_out` 在旧记录里可能缺，那时内核给 null）。
  - `allowHubTurnsBool(value)`：**只放行 `true`/`false`**，不接 null（`truncated` 在内核里恒是布尔）。
  - `HUB_TURNS_ADAPTER_ENUM = allowEnum("claude", "pi", "quizs", "dispatcher", "jev", null)`：**不复用** `HUB_ADAPTER_ENUM`（`redaction.ts:15`，那是岗位绑定名、里头是 claude-code）。
- 投影（放在 `redaction.ts`，与白名单同处；导出与否不限，名字建议 `hubTurnsData`）：解析 stdout 之后先投影，再以 `synthetic` 加 `HUB_TURNS_ALLOW` 交给 `completedResponse`（先例：`readroutes.ts:198` 的 `secretCheckData`；`synthetic` 仍会被 `redactJson` 按白名单处理）。投影口径写死：
  - 顶层只留 `schema_version`、`task`、`turns`、`totals`、`truncated` 五个键（存在才留），**多出来的键一律不出现**（内核输出里混进来的额外键被拦下）。
  - `turns` 必须是数组；每一项是对象才留（不是对象的项丢掉）；每一项只留那 23 个登记键（按内核 `HUB_TURN_FIELDS` 的次序），存在才留。
  - `totals` 必须是对象；只留 `turns`、`seconds`、`cost_usd`、`cost_turns`、`exec_attempts`、`exec_seconds` 六个键。
  - 投影之后没有的键**不补 null**：内核没给的键在 `data` 里就是没有（前端类型按可空收，见下面）。
- 错误与重试：白名单不合约的值（负数、NaN、±Infinity、带小数的整数、怪名、像凭据的串、清单外的 adapter 等）一律换成 `<redacted>`，**只遮那一个叶子**，同一行的数字照常显示（照 metrics 的既有行为）。本片没有重试语义（读路由一次一答）。
- 并发、取消与状态变化：不适用——本路由与既有读路由一样，一个请求起一个子进程，取消照既有 `input.request.signal` 传下去；本片不改子进程与取消的任何逻辑。
- 兼容性：本片**推一代旧门禁**（六份，见下面「兼容性」一节的逐份逐条对照）：只把记号里的数字与末尾下标/尾串照新的一代改掉，不放宽、不删检查、不撤互钉。公开面只增不改：新增一条只读路由与一份白名单；既有 27 条路由的路径、argv、时限与白名单一律不动；`data` 的形状是内核的 `hub-turns.v1` 原样（除白名单遮值与投影拦键）。
- 前端行为（`desktop/web`）：
  - `getHubTurns(task: string, last?: number): Promise<Envelope<HubTurnsData>>`。live 分支（`liveClient()` 非 null）打 `GET /api/v1/hub/turns`，查询带 `task`（原样）与 `last`（给了才带，字符串形式），时限 30 秒，信封原样透传、失败不回落桩。
  - 桩分支走 `read([...], (mode) => ...)`：命令数组是 `['config', 'hub', 'turns', `--task=${task}`, ...(last === undefined ? [] : [`--last=${last}`]), '--json']`；`mode === 'empty'` 给空样例；给了 `last` 给截断那一份（`truncated` 为真），没给给全量那一份（`truncated` 为假）；每次返回新深拷贝。
  - 三个类型（照 `HubMetrics*` 的写法放在 `api.ts` 里、放在 `HubMetrics*` 那批类型之后）。可空性照白名单登记的形状写：**内核每一行给齐 23 个键，缺的那几项值是 null（不是缺键）**，所以 `HubTurn` 里：
    - `turn_id`: string；`agent`: string；`seconds`: number；
    - `session_key`、`started_at`、`finished_at`、`model_requested`、`binding_profile`、`effort_requested`、`effort_mapped`、`effort_effective`、`quizs_fallback`、`adapter`: string | null；
    - `exit_code`、`violations`、`deliver_refusals`、`cost_usd`、`prompt_tokens`、`cache_read_tokens`、`output_tokens`: number | null；
    - `output_ok`、`timed_out`: boolean | null；`models`: string[] | null。
    - `HubTurnsTotals`：`turns`、`cost_turns`、`exec_attempts` 是 number；`seconds`、`exec_seconds` 是 number；`cost_usd` 是 number | null。
    - `HubTurnsData`：`schema_version`、`task` 是 string；`turns` 是 HubTurn[]；`totals` 是 HubTurnsTotals；`truncated` 是 boolean。
- 登记表说明与那一行指引注释（t042 的 800 字窗口）：`READ_ROUTE_SPECS` 的说明注释里在第 27 条（hub metrics）那句之后追加第 28 条（hub turns）那句（逐字见 Steps 3）；并在 `export const READ_ROUTE_SPECS` 声明**之前一行**（说明注释的 `*/` 之后、顶格）加一行注释，逐字是 `// Quizs 两条读路由的 argv 与时限见上。`。**为什么要有它**：第 28 条那句说明较长，会把说明注释里原来「Quizs 读路由（第 21、22 两条）」那句挤出 t042 的 800 字窗口（`tests/test_gate_t042_baseline.py:412` 要求 `text[max(0, at - 800):at]` 里含 `Quizs`）；这行只是指向上面那条说明的指引，**不改任何既有说明与断言**。**t042 的 800 字窗口一个字不动**（改窗口就是放宽测试，按用户 12-01 的规则不做）。

## 兼容性

本片把六份旧门禁里钉着「27 系」记号的断言照实推一代到「28 系」（照 T080 的先例：只把记号里的数字与末尾下标/尾串照新的一代改掉）。规矩写死如下：

- **只推一代**：从 27 系推到 28 系，不推两代，也不顺手把更早的 25 系、26 系记号一起清掉。
- **不放宽**：不把「正好 N」改成「至少 N」（t042 的四处「不应少于 23」下限照旧不动：`tests/test_gate_t042_baseline.py:367`、`:515`、`:539`、`:575`），不删任何一条检查，不把互钉（门禁之间核对对方源码原文的记号）撤掉。
- 推代只改记号里的数字与末尾下标/尾串；被钉的原文（README 里两句「23 条」、「api.hub.roles.get 是第 20 条」、各门禁自己的白名单与路径清单、以及各门禁模块 docstring 里跟判定无关的散文）一个字不动。**唯一的例外**：别的门禁会查到的 docstring 片段与消息文字必须同步改（下面逐条写明）。
- **本表的来源（v9 的口径，照站主 20261202T095056469309Z 的裁定）**：下表以 **attempt-002 的候选相对它的基线**（`8be5ff34ece0c56b40853dee6bf823020b8734b9` → `4de5e28afa4e34cedb851ea1c0116be5da03a9d7`，证据 `.agent/runs/t089-desktop-hub-turns/attempt-002/candidate.patch`）**在这六份门禁文件上的 diff** 为准，逐条照抄：文件、用例名（`test_` 函数名）、行号、原值 → 新值。**diff 里出现的每一处门禁改动，表里都有一行；表里没有 diff 之外的行**（唯一的例外是站主裁定的那一条，见下）。这份 diff 共有 30 个 hunk（t076 六个、t079 八个、t080 十六个），表里对应的 diff 行共 92 行，一一对应。
- **表里的两类行（执行端分清楚，别混）**：
  - **diff 行**（绝大多数）：这些改动在 attempt-002 的候选树里**已经改好了**。执行端接着候选树改时**不要重复改、也不要回退**：核对的是**新值在不在**（在，就写「候选树里已是新值，核对通过」）。**这些行的「原值」在执行树里找不到，是正常的**（已被 attempt-002 改掉），**不是** Stop conditions 第二条说的「原值根本找不到、停下报告」那种情形。
  - **要改的行**（只有下面标了「站主裁定（要改）」的那几条）：这几条**要按原值 → 新值改**，改的是 t079 与 t080 里互钉 t073 的那组记号；其余（diff 行）只核对。
- 下表逐条列出：文件、用例名（`test_` 函数名）、行号、原值 → 新值。**行号是仓库里这份门禁文件（基线位置）上的位置，只作定位参考；attempt-002 的候选树因为前面几处增删，同一段的行号可能整体差一两行**。执行端按「原值」逐字匹配定位（原文在文件里能找到就改；原文根本找不到、而又不是上面说的 diff 行，才按 Stop conditions 停下报告）。改完在执行报告里照**同一张表**逐条核对（见 D09、D10）。
- **表里没有的散文与注释一律不动**：每张表末尾逐份列明哪些行照旧不动。

### 共用字面量族（各文件逐字照抄）

【28 系七条】（新一代的应含记号）：
- E1 `text.count("28 条") < 3`
- E2 `t042.count("28 条") < 2`
- E3 `"toBe(28)" not in routes_auth`
- E4 `"toHaveLength(28)" not in argv`
- E5 `"60, 150, 30, 30, 30, 30, 30, 30]" not in runner`
- E6 `"toBe(27)" in routes_auth`
- E7 `"toHaveLength(27)" in argv`

【27 系七条】（上一代的记号；推代后不再作为应含记号出现，仍作为禁含清单的记号留着）：
- O1 `text.count("27 条") < 3`
- O2 `t042.count("27 条") < 2`
- O3 `"toBe(27)" not in routes_auth`
- O4 `"toHaveLength(27)" not in argv`
- O5 `"60, 150, 30, 30, 30, 30, 30]" not in runner`
- O6 `"toBe(26)" in routes_auth`
- O7 `"toHaveLength(26)" in argv`

（26 系七条 = `text.count("26 条") < 3`、`t042.count("26 条") < 2`、`"toBe(26)" not in routes_auth`、`"toHaveLength(26)" not in argv`、`"60, 150, 30, 30, 30, 30]" not in runner`、`"toBe(25)" in routes_auth`、`"toHaveLength(25)" in argv`；推代后它整体退位成 27 系七条那一位。）

（v9 删掉了 v8 里的【条数正则记号】与【时限数组末八位】两张族表：用到它们的行（t042、t072、t073 的条数正则与时限数组末八位、以及 t076/t079/t080 里照抄的那几行）在本 attempt 的基线树里**已经是新值**，attempt-002 的 diff 没动它们，所以本表里没有对应的行。）

### 逐份逐条对照表

（表按 attempt-002 的 diff 组织：**t076、t079、t080 三份有 diff 行列；t042、t072、t073 三份在这个 diff 里没有改动** —— 它们的推一代已在 attempt-001 的候选里做完，是本 attempt 基线树的一部分。）

#### tests/test_gate_t042_baseline.py

（本 attempt 的 diff 里没有 t042 的改动。**执行端一个字都不要动它**：条数注释三处（`:406`-`:408` 的注释与 `r"28\s*条"`）与时限数组末八位（`:541`-`:555`）在本 attempt 的基线树里**已经是新值**。执行端只在报告里核对它们已是新值；若在执行树里它们还是旧值，说明执行树不是 attempt-002 的候选树 → 按 Stop conditions 第二条停下报告。）

#### tests/test_gate_t072_baseline.py

（同上：本 attempt 的 diff 里没有 t072 的改动。**执行端一个字都不要动它**：`:281`-`:282`、`:638`-`:639`、`:650`、`:652`、`:654` 这些行在本 attempt 的基线树里已经是 28 系；`:641` 的「不应少于 23」与「60、150、30」照旧不动。）

#### tests/test_gate_t073_baseline.py

（同上：本 attempt 的 diff 里没有 t073 的改动。**执行端一个字都不要动它**：`:636`-`:637`、`:640`-`:641`、`:646`-`:648`、`:650`-`:652`、`:658`-`:664` 这些行在本 attempt 的基线树里已经是 28 系（其中 `:640` 的禁含清单已经是「三处改成 27 条」，这正是下面 t079 那条要改的依据）；`:643`-`:644` 的「不应少于 23」与「60、150、30」照旧不动。）

#### tests/test_gate_t076_baseline.py

| 用例名 | 行号 | 原值 → 新值 |
| --- | --- | --- |
| （模块级常量） | 158 | `README_ROW_OLD = "25 条读路由的表"` → `README_ROW_OLD = "27 条读路由的表"` |
| （模块级常量） | 159 | `README_ROW_NEW = "27 条读路由的表"` → `README_ROW_NEW = "28 条读路由的表"` |
| test_s01_service_route | 445 | `problems.append(f"readroutes.ts 的「{old}」应改成 27 条")` → 同一句里的 `27 条` 改 `28 条`（其余一字不动） |
| test_s01_service_route | 446 | `if text.count("27 条") < 3:` → `if text.count("28 条") < 3:` |
| test_s01_service_route | 447 | `problems.append("readroutes.ts 的三处条数注释应写「27 条」")` → 同一句里的 `「27 条」` 改 `「28 条」` |
| test_s10_old_assertions_rewritten | 899-900 | 对 t042 的应含清单（两行）：`"len(values) >= 7:"` → `"len(values) >= 8:"`；`"values[-7]"` → `"values[-8]"`；`"values[-6]"` → `"values[-7]"`；`"values[-5]"` → `"values[-6]"`；`"values[-4]"` → `"values[-5]"`；`"values[-3]"` → `"values[-4]"`；`"values[-2]"` → `"values[-3]"`；`"values[-1]"` **保留不动**；`"三处改成 27 条"` → `"三处改成 28 条"` |
| test_s10_old_assertions_rewritten | 903 | 对 t042 的禁含清单那一行：`"len(values) >= 6:"` → `"len(values) >= 7:"`；`"三处改成 26 条"` → `"三处改成 27 条"`（`T042_COUNT_OLD` 的内容随基线里的新值自动变） |
| test_s10_old_assertions_rewritten | 914-915 | `marks_new` 五条 → E1、E2、E3、E4、E5（`text.count("28 条") < 3`、`t042.count("28 条") < 2`、`"toBe(28)" not in routes_auth`、`"toHaveLength(28)" not in argv`、`"60, 150, 30, 30, 30, 30, 30, 30]" not in runner`） |
| test_s10_old_assertions_rewritten | 916-917（注释） | `# 第 4 条（t072）与第 5 条（t073）点名的箭头逐字相同：应含箭头右侧（27 系五条，加 26 系两条「in」），不再出现左侧的` 与 `# 26 系与 25 系七条。` → 同一句里的 `27 系五条` 改 `28 系五条`、`26 系两条` 改 `27 系两条`、`26 系与 25 系七条` 改 `27 系与 26 系七条`（只改这三个数字说法，别的一字不动） |
| test_s10_old_assertions_rewritten | 918-920 | `marks_old` 七条 → O1、O2、O3、O4、O5、O6、O7（`text.count("27 条") < 3`、`t042.count("27 条") < 2`、`"toBe(27)" not in routes_auth`、`"toHaveLength(27)" not in argv`、`"60, 150, 30, 30, 30, 30, 30]" not in runner`、`"toBe(26)" in routes_auth`、`"toHaveLength(26)" in argv`） |
| test_s10_old_assertions_rewritten | 921 | **组名 `marks_26_in` → `marks_27_in`**（改名的定义处），内容 → E6、E7（`"toBe(27)" in routes_auth`、`"toHaveLength(27)" in argv`） |
| test_s10_old_assertions_rewritten | 924 | `for piece in marks_new + marks_26_in:` → `for piece in marks_new + marks_27_in:`（改名的第一处引用） |
| test_s10_old_assertions_rewritten | 935 | `for piece in marks_new + marks_26_in:` → `for piece in marks_new + marks_27_in:`（改名的第二处引用） |
| test_s10_old_assertions_rewritten | 945（互钉消息） | `problems.append("t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\"26\\s*条\"")` → 同一句里的 `26` 改 `28`（反斜杠个数照原样，一个不动） |
| test_s10_old_assertions_rewritten | 950-952 | `"toBe(27)" not in routes_auth` → E3；`"toBe(26)" in routes_auth` → E6；消息 `routes-auth.test.ts 的示例表应加一行 api.plugins.verify，条数 26 应改 27` → 同一句里的 `条数 26 应改 27` 改 `条数 27 应改 28` |
| test_s10_old_assertions_rewritten | 953-954 | runner：`"60, 150, 30, 30, 30, 30, 30]" not in runner` → E5；`"60, 150, 30, 30, 30, 30]" in runner` → `"60, 150, 30, 30, 30, 30, 30]" in runner`；消息 `kernel-runner.test.ts 的 CASES 应加一行，时限数组末尾补 30` **一个字不动**（它没写代数） |
| test_s10_old_assertions_rewritten | 956-957 | `"toHaveLength(27)" not in argv` → E4；`"toHaveLength(26)" in argv` → E7；消息 `argv-templates.test.ts 的 toHaveLength 应改 27` → 同一句里的 `应改 27` 改 `应改 28` |

（t076 的模块 docstring（`:1`-`:26`）里**没有** 27 系记号，**一个字都不动**；`T042_TAIL`（`:163`-`:171`）、`T042_COUNT_NEW`（`:174`）、`T042_COUNT_OLD`（`:175`）、`T073_COUNT_NEW`（`:177`）、`T073_COUNT_OLD`（`:178`）在本 attempt 的基线树里**已经是新值**（时限数组末八位、条数正则 28/27 系），attempt-002 的 diff 没动它们，**执行端不要改**；`:87` 的 `OLD_COUNT_NOTES`（24 系三条）、`:160` 的 `README_KEEP`（两句 23 条）、`:872`-`:879` 的 S10 docstring 散文、`:906`-`:907` 的「不应少于 23」与「60、150、30」：**一个字不动**。）

#### tests/test_gate_t079_baseline.py

| 用例名 | 行号 | 原值 → 新值 |
| --- | --- | --- |
| （模块 docstring） | 19-20 | `marks_new 27 系五条、marks_26_in 26 系两条、marks_old 26 系七条` → `marks_new 28 系五条、marks_27_in 27 系两条、marks_old 27 系七条`。**这段在 t079 自己的模块 docstring（`:19`-`:20`）里，不在 t076 里**；t076 的对应落点是 S10 的 `:914`-`:921` 三个元组（见上面 t076 那张表） |
| （模块级常量） | 68（注释） | `# readroutes.ts 里写「26 条」的三处（文件头、readRoutes() 说明、登记表说明）改掉之后不该再有；「27 条」的三个说法应在` → 同一句里的 `「26 条」` 改 `「27 条」`、`「27 条」` 改 `「28 条」` |
| （模块级常量） | 69 | `OLD_COUNT_NOTES = ("// 26 条只读数据路由", "建 26 条读路由", "26 条读路由的登记表")` → `OLD_COUNT_NOTES = ("// 27 条只读数据路由", "建 27 条读路由", "27 条读路由的登记表")`（形状不变：第一条带 `// `） |
| （模块级常量） | 70 | `NEW_COUNT_NOTES = ("27 条只读数据路由", "建 27 条读路由", "27 条读路由的登记表")` → `NEW_COUNT_NOTES = ("28 条只读数据路由", "建 28 条读路由", "28 条读路由的登记表")`（形状不变：第一条**不带** `// `） |
| （模块级常量） | 329-330 | `T042_WANT`：`"len(values) >= 7:"` → `"len(values) >= 8:"`；`"values[-7]"` → `"values[-8]"`；`"values[-6]"` → `"values[-7]"`；`"values[-5]"` → `"values[-6]"`；`"values[-4]"` → `"values[-5]"`；`"values[-3]"` → `"values[-4]"`；`"values[-2]"` → `"values[-3]"`；`"values[-1]"` 保留；`"三处改成 27 条"` → `"三处改成 28 条"` |
| （模块级常量） | 331 | `T042_OLD`：`"len(values) >= 6:"` → `"len(values) >= 7:"`；`"三处改成 26 条"` → `"三处改成 27 条"` |
| （模块级常量） | 343-345 | `T072_WANT`（27 系七条）→ E1…E7（逐条） |
| （模块级常量） | 346-348 | `T072_OLD`（26 系七条）→ O1…O7（逐条） |
| （模块级常量） | 351 | `T073_T042_WANT`：`"len(values) >= 7:"` → `"len(values) >= 8:"`；`"values[-7]"` → `"values[-8]"`；`"values[-6]"` → `"values[-7]"`；`"values[-5]"` → `"values[-6]"`；`"values[-4]"` → `"values[-5]"`；`"values[-3]"` → `"values[-4]"`；`"values[-2]"` → `"values[-3]"`；`"values[-1]"` 保留 |
| （模块级常量）**（站主裁定，要改）** | 353-354 | `T073_DIRECT_WANT` 的第五项 `"三处改成 26 条"` → `"三处改成 27 条"`（**只这一项**；同组其余四项——三条 25 系直查（`"toBe(25)" in routes_auth`、`"60, 150, 30, 30, 30]" in runner`、`"toHaveLength(25)" in argv`）与 `"条数 25 应改 26"`——**一字不动**）。使用点：`test_s11_old_assertions_rewritten`（`:795` 的 `for piece in T073_DIRECT_WANT:`）。**理由**（站主 20261202T082545952946Z 裁定）：t073 的禁含清单（`:640`）在本片推一代后已是「三处改成 27 条」，这一项照实推一代（**不放宽、不删检查、不撤互钉**）。**这一行是本 attempt 唯一要改的门禁行之一** |
| （模块级常量） | 359-360 | `T076_WANT`：`"三处改成 27 条"` → `"三处改成 28 条"`；`"marks_26_in"` → **`"marks_27_in"`**（组名改名的落点之一）；`"应改成 27 条"` → `"应改成 28 条"`；`"应写「27 条」"` → `"应写「28 条」"`；末尾的 `+ T072_WANT` 随上表自动变 |
| （模块级常量） | 361-362（注释） | `#: t076 S10 的 marks_old 换成 26 系七条（照 T073→T076 的先例：上一代的 marks_new 五条与 marks_<旧>_in 两条搬进 marks_old）。` → 同一句里的 `26 系七条` 改 `27 系七条`；`#: 这七条基线的 t076 里就有（在 marks_new 与 marks_25_in 里），不能整份文件禁，只核对它们落在了 marks_old 里。` → 同一句里的 `marks_25_in` 改 `marks_26_in` |
| （模块级常量） | 363-365 | `T076_MARKS_OLD`（26 系七条）→ O1…O7（逐条） |
| （模块级常量） | 366（注释） | `#: t076 里整份文件禁的只有这几条（S01 的两条消息、T042_COUNT_NEW 与改名了的 marks_25_in），合同都改成 27 系或新名` → 同一句里的 `marks_25_in` 改 `marks_26_in`、`27 系` 改 `28 系` |
| （模块级常量） | 367 | `T076_OLD`：`"应改成 26 条"` → `"应改成 27 条"`；`"应写「26 条」"` → `"应写「27 条」"`；`"marks_25_in"` → `"marks_26_in"`；末项由 `T042_COUNT_OLD` 拼出，随 `:328` 自动变 |
| （模块级常量） | 371-372 | `RUNNER_TAIL_NEW = '"60, 150, 30, 30, 30, 30, 30]"'` → `RUNNER_TAIL_NEW = '"60, 150, 30, 30, 30, 30, 30, 30]"'`；`RUNNER_TAIL_OLD = '"60, 150, 30, 30, 30, 30]"'` → `RUNNER_TAIL_OLD = '"60, 150, 30, 30, 30, 30, 30]"'` |
| test_s01_service_route | 434 | `problems.append(f"readroutes.ts 的「{old}」应改成 27 条")` → 同一句里的 `27 条` 改 `28 条` |
| test_s01_service_route | 437 | `problems.append(f"readroutes.ts 应写「{new}」（条数 26 改 27）")` → 同一句里的 `（条数 26 改 27）` 改 `（条数 27 改 28）` |
| （test_s01_service_route 的 docstring） | 378 | `三处「26 条」的旧说法不在了，` → `三处「27 条」的旧说法不在了，`（t080 的 S04 逐字查这一句，必须同步） |
| test_s11_old_assertions_rewritten | 794（互钉消息） | `problems.append("t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\"26\\s*条\"")` → 同一句里的 `26` 改 `28`（反斜杠个数照原样，一个不动） |
| test_s11_old_assertions_rewritten | 799-800 | `for piece in T076_WANT + ("len(values) >= 6:", "values[-6]", …):` → 同一行里的 `"len(values) >= 6:"` 改 `"len(values) >= 7:"`（t076 的禁含清单那一行（`:903`）推一代后 t076 里不再有 6 系那条，这一处要跟着推，否则 t079 的 S11 判「t076 应含「len(values) >= 6:」」） |
| test_s11_old_assertions_rewritten | 811 | `groups = {name: set(_literal_tuple(t076, name)) for name in ("marks_new", "marks_26_in", "marks_old")}` → 同一句里的 `"marks_26_in"` 改 `"marks_27_in"`（组名改名的落点） |
| test_s11_old_assertions_rewritten | 813 | `set(T072_WANT) - new_marks - groups["marks_26_in"]` → 同一句里的 `groups["marks_26_in"]` 改 `groups["marks_27_in"]`（组名改名的落点） |
| test_s11_old_assertions_rewritten | 814（消息） | `problems.append("t076 S10 的 marks_new 应换成 27 系五条，marks_25_in 应改名 marks_26_in 并换成 26 系两条")` → `problems.append("t076 S10 的 marks_new 应换成 28 系五条，marks_26_in 应改名 marks_27_in 并换成 27 系两条")` |
| test_s11_old_assertions_rewritten | 816（消息） | `problems.append("t076 S10 的 marks_old 应换成 26 系七条，缺：")` → 同一句里的 `26 系七条` 改 `27 系七条` |
| test_s11_old_assertions_rewritten | 822（消息） | `f"t076 的 {name} 应换成 {'27' if wanted else '26'} 系，与 t073 S11 对 t042 的条数记号（应含清单）"` → 同一句里的 `{'27' if wanted else '26'}` 改 `{'28' if wanted else '27'}` |
| test_s11_old_assertions_rewritten | 825-826 | `"toBe(27)" not in routes_auth` → E3；`"toBe(26)" in routes_auth` → E6；消息 `routes-auth.test.ts 的示例表应加一行 api.hub.inbox.get，条数 26 应改 27` → 同一句里的 `条数 26 应改 27` 改 `条数 27 应改 28` |
| test_s11_old_assertions_rewritten | 831-832 | `"toHaveLength(27)" not in argv` → E4；`"toHaveLength(26)" in argv` → E7；消息 `argv-templates.test.ts 的 toHaveLength 应改 27` → 同一句里的 `应改 27` 改 `应改 28` |

（`T042_COUNT_NEW`（`:327`）、`T042_COUNT_OLD`（`:328`）、`T042_TAIL`（`:333`-`:341`）、`T073_COUNT_NEW`（`:350`）、`T076_T042_COUNT_NEW` / `T076_T042_COUNT_OLD`（`:357`-`:358`）在本 attempt 的基线树里**已经是新值**（条数正则 28/27 系、时限数组末八位），attempt-002 的 diff 没动它们，**执行端不要改**；`:369`-`:370` 的 `ROUTES_AUTH_ROW_WANT` / `RUNNER_ROW_WANT` 不动；`:755`-`:760` 的 S11 docstring 散文、`:756`-`:757` 与 `:769`-`:770` 的「不应少于 23」与「60、150、30」照旧不动。）

#### tests/test_gate_t080_baseline.py

| 用例名 | 行号 | 原值 → 新值 |
| --- | --- | --- |
| （模块级常量） | 63 之后新增一行 | 在 `PREV_ROUTE = "api.hub.inbox.get"` 之后加一行 `NEXT_ROUTE = "api.hub.turns.get"`（本片第 28 条路由名；下面「末条」判定改用它） |
| （模块级常量） | 71（注释） | `#: readroutes.ts 里写「26 条」的三处（文件头、readRoutes() 说明、登记表说明）改掉之后不该再有；「27 条」的三个说法应在` → 同一句里的 `「26 条」` 改 `「27 条」`、`「27 条」` 改 `「28 条」` |
| （模块级常量） | 72 | `OLD_COUNT_NOTES = ("// 26 条只读数据路由", "建 26 条读路由", "26 条读路由的登记表")` → `OLD_COUNT_NOTES = ("// 27 条只读数据路由", "建 27 条读路由", "27 条读路由的登记表")` |
| （模块级常量） | 73 | `NEW_COUNT_NOTES = ("// 27 条只读数据路由", "建 27 条读路由", "27 条读路由的登记表")` → `NEW_COUNT_NOTES = ("// 28 条只读数据路由", "建 28 条读路由", "28 条读路由的登记表")` |
| （模块级常量） | 111-112 | `RUNNER_TAIL_NEW = '"60, 150, 30, 30, 30, 30, 30]"'` → `RUNNER_TAIL_NEW = '"60, 150, 30, 30, 30, 30, 30, 30]"'`；`RUNNER_TAIL_OLD = '"60, 150, 30, 30, 30, 30]"'` → `RUNNER_TAIL_OLD = '"60, 150, 30, 30, 30, 30, 30]"'` |
| （模块级常量） | 131-132 | `T042_WANT`（两行）：`"len(values) >= 7:"` → `"len(values) >= 8:"`；`"values[-7]"` → `"values[-8]"`；`"values[-6]"` → `"values[-7]"`；`"values[-5]"` → `"values[-6]"`；`"values[-4]"` → `"values[-5]"`；`"values[-3]"` → `"values[-4]"`；`"values[-2]"` → `"values[-3]"`；`"values[-1]"` 保留；`"三处改成 27 条"` → `"三处改成 28 条"` |
| （模块级常量） | 133 | `T042_OLD = ("len(values) >= 6:", "三处改成 26 条", "最后一个值应是 30（hub inbox）")` → `T042_OLD = ("len(values) >= 7:", "三处改成 27 条", "最后一个值应是 30（hub metrics）")`（推一代后 t042 的最后一条消息是 hub turns，旧的「最后一个值应是 30（hub metrics）」这句已经不在了，禁含清单就禁它） |
| （模块级常量） | 135-137（注释） | `#: 27 系七条（本片的当前代）与 26 系七条（上一代；t072 里留着「上一代在」的那几条）。` → `#: 28 系七条（本片的当前代）与 27 系七条（上一代；t072 里留着「上一代在」的那几条）。`；`#: MARKS_N_IN 是 N 系七条里配的那两条「in」，数字比 N 小一（27 系配 toBe(26) in）；合同单独说的「marks_26_in 换成 26 系两条」` → 同一句里的 `（27 系配 toBe(26) in）` 改 `（28 系配 toBe(27) in）`、`「marks_26_in 换成 26 系两条」` 改 `「marks_27_in 换成 27 系两条」`；`#: 就是 MARKS_27_IN 这一组，不是 MARKS_26_IN。` → `#: 就是 MARKS_28_IN 这一组，不是 MARKS_27_IN。` |
| （模块级常量） | 138 之后新增两行 | 新增 `MARKS_28 = ('text.count("28 条") < 3', 't042.count("28 条") < 2', '"toBe(28)" not in routes_auth', '"toHaveLength(28)" not in argv', '"60, 150, 30, 30, 30, 30, 30, 30]" not in runner')` 与 `MARKS_28_IN = ('"toBe(27)" in routes_auth', '"toHaveLength(27)" in argv')`（28 系那组的 in 两条，数字比 N 小一）；**`:138`-`:140` 的 `MARKS_27` / `MARKS_27_IN` 原样保留**（推代后它们是上一代 27 系那组） |
| （模块级常量） | 141-143（删掉） | 删掉 `MARKS_26 = (...)`（两行）与 `MARKS_26_IN = (...)` 一行（26 系那组在本片推代后不再被引用；照 T080 先例保留历史常量 `MARKS_25` / `MARKS_25_IN`，但26 系这一组照 diff 删掉——它是本片推掉的那一代） |
| （模块级常量） | 150-151 | `T072_WANT = MARKS_27 + MARKS_27_IN + ("条数注释 26 应改 27", "「27 条」应出现至少三处")` → `T072_WANT = MARKS_28 + MARKS_28_IN + ("条数注释 27 应改 28", "「28 条」应出现至少三处")`；`T072_OLD = MARKS_26 + ("条数注释 25 应改 26", "「26 条」应出现至少三处")` → `T072_OLD = MARKS_27 + MARKS_27_IN + ("条数注释 26 应改 27", "「27 条」应出现至少三处")` |
| （模块级常量） | 157-158 | `T073_WANT = ("len(values) >= 7:", "values[-7]", …, "values[-1]")` → `T073_WANT = ("len(values) >= 8:", "values[-8]", "values[-7]", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]", "values[-1]")`（-7→-8、-6→-7、-5→-6、-4→-5、-3→-4、-2→-3，-1 保留）；`T073_OLD = ("len(values) >= 6:",)` → `T073_OLD = ("len(values) >= 7:",)` |
| （模块级常量） | 163-164 | `T076_WANT = ("应改成 27 条", "应写「27 条」")` → `T076_WANT = ("应改成 28 条", "应写「28 条」")`；`T076_OLD = ("应改成 26 条", "应写「26 条」", "marks_25_in", "23 条读路由的表")` → `T076_OLD = ("应改成 27 条", "应写「27 条」", "marks_26_in", "23 条读路由的表")`（末项照旧不动：它在两代里都不在 t076 里） |
| （模块级常量） | 165 | `T079_OLD_NOTES = ("// 26 条只读数据路由", "建 26 条读路由", "26 条读路由的登记表")` → `T079_OLD_NOTES = ("// 27 条只读数据路由", "建 27 条读路由", "27 条读路由的登记表")` |
| （模块级常量） | 167 | `T079_NEW_NOTES = ("27 条只读数据路由", "建 27 条读路由", "27 条读路由的登记表")` → `T079_NEW_NOTES = ("28 条只读数据路由", "建 28 条读路由", "28 条读路由的登记表")`（形状不变：第一条不带 `// `） |
| （模块级常量）**（站主裁定，要改）** | 168-169（注释） | `#: 那一项「三处改成 25 条」推成「三处改成 26 条」（t073 :640 的禁含清单推了一代），其余四项照 t073 的实际内容不动。` → 同一句里的 `「三处改成 25 条」推成「三处改成 26 条」` 改 `「三处改成 26 条」推成「三处改成 27 条」`（注释里其余字一字不动） |
| （模块级常量）**（站主裁定，要改）** | 170-171 | `T079_DIRECT_WANT` 的第五项 `"三处改成 26 条"` → `"三处改成 27 条"`（**只这一项**；同组其余四项——三条 25 系直查（`"toBe(25)" in routes_auth`、`"60, 150, 30, 30, 30]" in runner`、`"toHaveLength(25)" in argv`）与 `"条数 25 应改 26"`——**一字不动**；`:172` 的 `T073_DIRECT_KEEP = T079_DIRECT_WANT[:4]` 也不动）。**理由**（站主 20261202T082545952946Z 裁定）：t080 的 `:720`-`:723` 用这个常量逐字钉住 t079 的 `T073_DIRECT_WANT`，t079 那一侧推一代，这一边照实同步（**不放宽、不删检查**） |
| （模块级常量） | 174-175 | `T073_FORBID_COUNT_NEW = (r'r"26\\s*条"', r'r"26\s*条"')` → 27 系两种写法；`T073_FORBID_COUNT_OLD = (r'r"25\\s*条"', r'r"25\s*条"')` → 26 系两种写法 |
| （模块级常量） | 176-177 | `T073_T042_FORBID_WANT = ("len(values) >= 6:", "三处 26 条", "三处改成 26 条")` → `("len(values) >= 7:", "三处 27 条", "三处改成 27 条")`；`T073_T042_FORBID_OLD = ("len(values) >= 5:", "三处 25 条", "三处改成 25 条")` → `("len(values) >= 6:", "三处 26 条", "三处改成 26 条")` |
| （模块级常量） | 185-186 | `T079_GROUPS_NEW = '("marks_new", "marks_26_in", "marks_old")'` → `T079_GROUPS_NEW = '("marks_new", "marks_27_in", "marks_old")'`；`T079_GROUPS_OLD = '("marks_new", "marks_25_in", "marks_old")'` → `T079_GROUPS_OLD = '("marks_new", "marks_26_in", "marks_old")'` |
| （模块 docstring） | 403-404 | `三处「26 条」的旧说法不在了、「27 条」的三个说法应在` → `三处「27 条」的旧说法不在了、「28 条」的三个说法应在` |
| test_s01_service_route | 437-439 | 「hub metrics 在表末」：`or names[-1] != ROUTE):` → `or names[-1] != NEXT_ROUTE or names.index(NEXT_ROUTE) <= names.index(ROUTE)):`；消息 `readRoutes() 里 {ROUTE} 应只有一条并追加在表末（{PREV_ROUTE} 之后）` → `readRoutes() 里 {ROUTE} 应只有一条并排在 {PREV_ROUTE} 之后，末条应是 {NEXT_ROUTE}` |
| test_s01_service_route | 450 | `problems.append(f"readroutes.ts 的「{old}」应改成 27 条")` → 同一句里的 `27 条` 改 `28 条` |
| test_s01_service_route | 453 | `problems.append(f"readroutes.ts 应写「{new}」（条数 26 改 27）")` → 同一句里的 `（条数 26 改 27）` 改 `（条数 27 改 28）` |
| test_s03_package_tests_and_readme | 542-543 | `"toBe(27)" not in routes_auth` → E3；`"toBe(26)" in routes_auth` → E6；消息 `routes-auth.test.ts 的条数 26 应改 27` → `routes-auth.test.ts 的条数 27 应改 28` |
| test_s03_package_tests_and_readme | 544-546 | `for old in ("26 条读路由", "25 条读路由"):` → `for old in ("27 条读路由", "26 条读路由"):`；消息 `routes-auth.test.ts 的「{old}」应改成「27 条读路由」` → 同一句里的 `「27 条读路由」` 改 `「28 条读路由」` |
| test_s03_package_tests_and_readme | 547-548 | `if "27 条读路由" not in routes_auth:` → `if "28 条读路由" not in routes_auth:`；消息 `routes-auth.test.ts 应写「27 条读路由」` → `routes-auth.test.ts 应写「28 条读路由」` |
| test_s03_package_tests_and_readme | 554-555 | `if "26 条" in runner or "27 条" not in runner:` → `if "27 条" in runner or "28 条" not in runner:`；消息 `kernel-runner.test.ts 说「26 条」的三处应改成「27 条」` → `kernel-runner.test.ts 说「27 条」的三处应改成「28 条」` |
| test_s03_package_tests_and_readme | 557-560 | `"toHaveLength(27)" not in argv` → E4；`"toHaveLength(26)" in argv` → E7；消息 `argv-templates.test.ts 的 toHaveLength 应改 27` → `argv-templates.test.ts 的 toHaveLength 应改 28`；`if "26 条" in argv or "27 条" not in argv:` → `if "27 条" in argv or "28 条" not in argv:`；消息 `argv-templates.test.ts 说「26 条」的三处应改成「27 条」` → `argv-templates.test.ts 说「27 条」的三处应改成「28 条」` |
| test_s03_package_tests_and_readme | 569-570 | `if "27 条读路由的表" not in readroutes_row or "25 条读路由的表" in readroutes_row:` → `if "28 条读路由的表" not in readroutes_row or "27 条读路由的表" in readroutes_row:`；消息 `README 结构表 src/readroutes.ts 那一行的「25 条读路由的表」应改成「27 条读路由的表」` → 同一句里的 `「25 条读路由的表」` 改 `「27 条读路由的表」`、`「27 条读路由的表」` 改 `「28 条读路由的表」` |
| test_s04_old_gates_pushed | 622（互钉消息） | `problems.append("t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\"27\\s*条\"")` → 同一句里的 `27` 改 `28`（反斜杠个数照原样，一个不动）：它描述的是 t073 应含清单里本片的新记号（28 系） |
| test_s04_old_gates_pushed | 630 | `for piece in MARKS_27 + MARKS_27_IN:` → `for piece in MARKS_28 + MARKS_28_IN:`（这两处引用的是被改名的常量，源码文字不会自动变、含义会漂；不改则 t080 的 S04 判 t073 的应含清单缺七条） |
| test_s04_old_gates_pushed | 641（互钉消息） | `problems.append("t073 的 S11 对 t042 的禁含清单里应有条数记号 r\"26\\s*条\"（非原始或原始写法；25 系推成 26 系）")` → 同一句里的 `26` 改 `27`、`（非原始或原始写法；25 系推成 26 系）` 改 `（非原始或原始写法；26 系推成 27 系）`（反斜杠个数照原样，一个不动） |
| test_s04_old_gates_pushed | 650 | `for piece in MARKS_26 + MARKS_26_IN:` → `for piece in MARKS_27 + MARKS_27_IN:`（`MARKS_26` / `MARKS_26_IN` 这一组在推完之后不存在了；不改这一行 t080 模块 `NameError`、pytest 收集错） |
| test_s04_old_gates_pushed | 661 | `for piece in ("25 条读路由的表", "27 条读路由的表", "marks_26_in") + T076_WANT:` → `for piece in ("27 条读路由的表", "28 条读路由的表", "marks_27_in") + T076_WANT:` |
| test_s04_old_gates_pushed | 679 | `groups = {name: set(_literal_tuple(t076, name)) for name in ("marks_new", "marks_26_in", "marks_old")}` → 同一句里的 `"marks_26_in"` 改 `"marks_27_in"`（组名改名的落点） |
| test_s04_old_gates_pushed | 680-681 | `if not set(MARKS_27) <= groups["marks_new"]:` → `if not set(MARKS_28) <= groups["marks_new"]:`；消息 `t076 S10 的 marks_new 应换成 27 系五条，缺：` → 同一句里的 `27 系五条` 改 `28 系五条` |
| test_s04_old_gates_pushed | 682（注释） | `# 改名后的 marks_26_in 装的是「in」两条 toBe(26) / toHaveLength(26)（合同第 9 条），与 27 系七条里那两条是同一组（MARKS_27_IN）` → 同一句里的 `marks_26_in` 改 `marks_27_in`、`toBe(26) / toHaveLength(26)` 改 `toBe(27) / toHaveLength(27)`、`27 系七条` 改 `28 系七条`、`MARKS_27_IN` 改 `MARKS_28_IN` |
| test_s04_old_gates_pushed | 683-684 | `if not set(MARKS_27_IN) <= groups["marks_26_in"]:` → `if not set(MARKS_28_IN) <= groups["marks_27_in"]:`；消息 `t076 S10 的 marks_25_in 应改名 marks_26_in 并换成「in」两条（toBe(26) in routes_auth、toHaveLength(26) in argv）` → `t076 S10 的 marks_26_in 应改名 marks_27_in 并换成「in」两条（toBe(27) in routes_auth、toHaveLength(27) in argv）` |
| test_s04_old_gates_pushed | 685-686 | `if not set(MARKS_26 + MARKS_26_IN) <= groups["marks_old"]:` → `if not set(MARKS_27 + MARKS_27_IN) <= groups["marks_old"]:`；消息 `t076 S10 的 marks_old 应换成 26 系七条，缺：` → 同一句里的 `26 系七条` 改 `27 系七条` |
| test_s04_old_gates_pushed | 691（消息） | `f"t076 的 {name} 应换成 {'27' if wanted else '26'} 系，与 t073 S11 对 t042 的条数记号对得上"` → 同一句里的 `{'27' if wanted else '26'}` 改 `{'28' if wanted else '27'}` |
| test_s04_old_gates_pushed | 694（消息） | `problems.append("t079 的 OLD_COUNT_NOTES 应换成 26 系三条、NEW_COUNT_NOTES 应换成 27 系三条")` → 同一句里的 `26 系三条` 改 `27 系三条`、`27 系三条` 改 `28 系三条` |
| test_s04_old_gates_pushed | 695（注释） | `# 只核对落点：marks_25_in 在 t079 的模块 docstring 与 :814 的提示语里还提到，不能整份文件禁` → 同一句里的 `marks_25_in` 改 `marks_26_in` |
| test_s04_old_gates_pushed | 696-697 | `t079_want = (T079_GROUPS_NEW, 'groups["marks_26_in"]', "三处「26 条」的旧说法不在了",` → `t079_want = (T079_GROUPS_NEW, 'groups["marks_27_in"]', "三处「27 条」的旧说法不在了",`；`"len(values) >= 7:", "三处改成 27 条", "应改成 27 条", "应写「27 条」"` → `"len(values) >= 8:", "三处改成 28 条", "应改成 28 条", "应写「28 条」"` |
| test_s04_old_gates_pushed | 698 | `t079_want += MARKS_27 + MARKS_27_IN + T073_COUNT_NEW + T079_S01_WANT + T079_S01_KEEP` → `t079_want += MARKS_28 + MARKS_28_IN + T073_COUNT_NEW + T079_S01_WANT + T079_S01_KEEP` |
| test_s04_old_gates_pushed | 707-708 | `t079_old = (T079_GROUPS_OLD, 'groups["marks_25_in"]', "三处「25 条」的旧说法不在了", "最后一个值应是 30（hub inbox）", "len(values) >= 5:", "三处改成 25 条", "应改成 25 条", "应写「25 条」")` → `t079_old = (T079_GROUPS_OLD, 'groups["marks_26_in"]', "三处「26 条」的旧说法不在了", "最后一个值应是 30（hub metrics）", "len(values) >= 6:", "三处改成 25 条", "应改成 26 条", "应写「26 条」")`。**注意**：这一项里的 `"三处改成 25 条"` **照旧不动**（照旧不动时 t079 里本来就没有「三处改成 25 条」，判定照样成立） |
| test_s04_old_gates_pushed**（站主裁定，要改）** | 720-723（断言消息） | 断言消息 `t079 的 T073_DIRECT_WANT 只应把「三处改成 25 条」推成「三处改成 26 条」，其余四项照 t073 的实际内容不动` → 同句里的 `「三处改成 25 条」推成「三处改成 26 条」` 改 `「三处改成 26 条」推成「三处改成 27 条」`（其余一字不动）；`:720`-`:721` 的 `direct = _literal_tuple(t079, "T073_DIRECT_WANT")` 与 `set(direct) != set(T079_DIRECT_WANT)` 判定**一个字不动**（判定口径不变，只是常量与消息同步） |
| test_s04_old_gates_pushed | 725-726 | `if '"marks_26_in"' not in t076_want or '"marks_25_in"' in t076_want:` → `if '"marks_27_in"' not in t076_want or '"marks_26_in"' in t076_want:`；消息 `t079 的 T076_WANT 里的 marks_25_in 应改名 marks_26_in` → 同一句里的 `marks_25_in` 改 `marks_26_in`、`marks_26_in` 改 `marks_27_in` |
| test_s04_old_gates_pushed（清单整体） | 617-660 | 对 t042 / t072 / t073 / t076 的应含与禁含清单：**走模块级常量，随上表自动变，不要另改这些清单本身**；**除 `:630` 与 `:650` 两处引用要跟着改名（按上表改成新常量名），其余随上表自动变**（只有 `:622` 与 `:641` 那两条消息按上表改） |

（t080 的 `METRICS_NOTE_WANT`（第 27 条那句）与 `T079_S01_GONE` / `T079_S01_WANT` / `T079_S01_KEEP` 照旧不动；`T042_COUNT_NEW` / `T042_COUNT_OLD`（`:119`-`:120`）、`T042_TAIL`（`:122`-`:130`）、`T073_COUNT_NEW` / `T073_COUNT_OLD`（`:154`-`:155`）、`MARKS_27` / `MARKS_27_IN`（`:138`-`:140`，推代后它们是上一代 27 系那组）、`MARKS_25` / `MARKS_25_IN`（`:144`-`:146`）在本 attempt 的基线树里**已经是新值**或照旧保留，attempt-002 的 diff 没动它们，**执行端不要改**；`T042_KEEP`（「不应少于 23」与「60、150、30」）与同款下限照旧不动；`:530`-`:534` 与 `:581`-`:585` 的两段 docstring 散文照旧不动；`:22`-`:23` 的模块 docstring 里 v2 裁定的散文照旧不动；`:880` 附近的 README 结构表那行照旧只查 hub metrics 那一行。）

### 推代后的自检（执行端改完自己先核一遍）

- 六份门禁里 27 系七条（O1…O7）不再作为应含记号出现（它们仍作为禁含清单的记号留着）；
- 六份门禁里出现 28 系七条（E1…E7）的那些位置，与产品侧的新事实一致：`routes-auth.test.ts` 有 `toBe(28)` 没有 `toBe(27)`；`argv-templates.test.ts` 有 `toHaveLength(28)` 没有 `toHaveLength(27)`；`kernel-runner.test.ts` 的时限数组尾串是 `"60, 150, 30, 30, 30, 30, 30, 30]"`（八个值）；`readroutes.ts` 的三处条数注释是「28 条」；
- 组名一致：t076 的 `marks_27_in`、t079 的 `groups["marks_27_in"]`、t080 的 `T079_GROUPS_NEW` 三处说的是同一个新组名；
- t080 的「末条」判定改成了 hub turns（`NEXT_ROUTE`），且没有把互钉（t076 查 t079、t079 查 t076、t073 查 t042/t072、t080 查六份）撤掉。

（v9 相对 v8 只改了本「兼容性」一节：表按 attempt-002 的 diff 重排、共用字面量族删掉两张不再用得着的族表；其余各节逐字沿用 v8。执行端在报告里按本表逐条核对：diff 行写「候选树里已是新值，核对通过」，站主裁定那几条写「已按原值 → 新值改完」。）

## Steps
1. 读 `Repository facts` 里点名的文件（`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/redaction.ts`、`ts/packages/base/src/secrets.ts`、`ts/packages/ui/src/kernelenvelope.ts`、`ts/packages/ui/test/{routes-auth,kernel-runner,argv-templates}.test.ts`、`ts/packages/ui/README.md`、`scripts/kit_hub.py:8978`-`:9027`、`scripts/pi_dispatch.py:231`、`desktop/web/src/api.ts`、`desktop/web/src/mock/hub-metrics.ts`、`desktop/web/tests/api-hub-metrics.test.ts`），确认签名与基线一致；不一致就停止并报告。
2. `ts/packages/ui/src/redaction.ts`：
   - 新写六个校验器/常量：`allowHubTurnsId`、`allowHubTurnsSessionKey`、`allowHubTurnsExitCode`、`allowNullableBool`、`allowHubTurnsBool`、`HUB_TURNS_ADAPTER_ENUM`（口径逐字照「Behavior contract」的白名单一节；理由写进代码注释：turn_id 的形状与站主核实、adapter 是载体名不是绑定名、exit_code 在 POSIX 上可能是负数、output_ok/timed_out 在旧记录里可能缺）。
   - 新写 `HUB_TURNS_ALLOW`（32 条叶子路径，次序照「Behavior contract」的清单逐条写）。既有白名单与既有校验函数一个字不动。
   - 新写投影函数（口径照「Behavior contract」的投影一段；名字建议 `hubTurnsData`）。
   - 那 5/23/6 个键**可以写成模块级常量表**（例如 `HUB_TURNS_TOP_KEYS`、`HUB_TURNS_ROW_KEYS`、`HUB_TURNS_TOTALS_KEYS` 三张表），投影函数引用这些表；但**投影本身必须是一个函数声明或箭头函数**（不能只是一张键表），两种写法都合规。
3. `ts/packages/ui/src/readroutes.ts`：
   - 从 `"./redaction.ts"` 的 import 里加上 `HUB_TURNS_ALLOW`（既有 import 块是花括号多行，照它的写法加一行）；投影函数若要 import 也照同一块加。
   - `READ_ROUTE_ARGV` 里加两条（逐字）：`"api.hub.turns.get": ["config", "hub", "turns", "--task=T072", "--json"],` 与 `"api.hub.turns.get.last": ["config", "hub", "turns", "--task=T072", "--last=20", "--json"],`（后一条不并进 `READ_ROUTE_SPECS`）。
   - `readRoutes()` 的路由项表**在 `api.hub.metrics.get` 之后**加一项：`name: "api.hub.turns.get"`、`method: "GET"`、`pattern: exact("/api/v1/hub/turns")`；**不标 public**。`handle` 里按「Behavior contract」的顺序校验（多余的键 → `task` → `last`），不合格一律 `return badParam(...)`，**不起子进程**；合格时在**这个路由项里直接**写子进程调用与响应拼装（不挪进独立助手函数——门禁按路由项字面核）：
     - 用 `state.runner.run(argv, at("api.hub.turns.get", DEFAULT_TIMEOUT), input.request.signal)` 起子进程，`argv` 是 `["config", "hub", "turns", `--task=${task}`, ...(last 给了 ? [`--last=${last}`] : []), "--json"]`；
     - 结果不是 `completed` 的（超时、关闭中、起不了子进程等）照既有映射回（504 / 503 / 500，见 `kernelenvelope.ts` 的 `runResponse`）；
     - 是 `completed` 的：`parseJsonData(outcome.stdout)`——解析不出来（`undefined`）且退出码 0 → `errorResponse(500, "内核输出不是合法的 JSON")`；解析不出来且退出码非 0 → `completedResponse` 给 `data` 为 null 的信封；解析得出来 → 先投影（`hubTurnsData`）再 `completedResponse({ ..., json: false, synthetic: 投影结果, allow: HUB_TURNS_ALLOW })`。
   - `READ_ROUTE_SPECS` 表**在 `api.hub.metrics.get` 之后**加一行：`{ name: "api.hub.turns.get", path: "/api/v1/hub/turns?task=T072", timeoutSeconds: DEFAULT_TIMEOUT },`。
   - 三处条数注释 `27` → `28`：`:1`「// 28 条只读数据路由…」、`:470`「建 28 条读路由…」、`:726`「28 条读路由的登记表…」。
   - 登记表说明（`:726`-`:729`）里已有的逐句说明（含「第 20 条」「（第 24 条）」「（第 25 条）」「（第 26 条）」「（第 27 条）」那几句）**一字不动**；在最后一句（hub metrics 那句）之后追加一句：`本片加的 hub turns 读路由（第 28 条）：GET /api/v1/hub/turns?task=<T>[&last=<N>] → config hub turns --task=<T> [--last=<N>] --json，时限 30 秒（DEFAULT_TIMEOUT）。`
   - 在 `export const READ_ROUTE_SPECS` 声明**之前一行**（即登记表说明的 `*/` 之后、顶格，与文件里其它顶层注释一样）加一行注释，逐字是 `// Quizs 两条读路由的 argv 与时限见上。`：**理由**是登记表说明里第 28 条（hub turns）那句较长，会把说明里原来「Quizs 读路由（第 21、22 两条）」那句挤出 t042 的 800 字窗口（`tests/test_gate_t042_baseline.py:412` 要求 `text[max(0, at - 800):at]` 里含 `Quizs`）；这行只是指向上面那条说明的指引，**不改任何既有说明与断言**；**t042 的窗口一个字不动**（改窗口就是放宽测试，按用户 12-01 的规则不做）。
4. `ts/packages/ui/test/routes-auth.test.ts`：`READ_ROUTE_EXAMPLES` 加一行 `"api.hub.turns.get": "/api/v1/hub/turns?task=T072",`；`expect(listed.length).toBe(27)` 改成 `toBe(28)`；本文件里说「27 条读路由」的**七处**（`:1`、`:3`、`:20`、`:83`、`:84` 的 it 标题、`:88` 的行内注释、`:132`）全部改成「28 条读路由」（`:88` 的 `toBe(27)` 改 `toBe(28)`；改完本文件里不应再有「27 条」的说法）。
5. `ts/packages/ui/test/kernel-runner.test.ts`：`CASES` 表末加一行 `{ name: "api.hub.turns.get", path: "/api/v1/hub/turns?task=T072", argv: READ_ROUTE_ARGV["api.hub.turns.get"] ?? [] },`；时限数组（`:105`）**按 READ_ROUTE_SPECS 的登记次序在末尾追加一个值** `, 30`（共 28 项；不要用倒数下标定位，不改别的写法）；`:103` 的注释改成「表里正好覆盖 28 条读路由；时限数组末尾是 "60, 150, 30, 30, 30, 30, 30, 30]"（providers、live、hub status、hub letters、plugins verify、hub inbox、hub metrics、hub turns）」；说「27 条」的三处（`:1`、`:84`、`:103`）改成「28 条」。
6. `ts/packages/ui/test/argv-templates.test.ts`：`expect(READ_ROUTE_SPECS).toHaveLength(27)` 改成 `toHaveLength(28)`；`:73` 的 it 标题「27 条读路由一条不少…」改成「28 条…」；`:1` 的文件头注释与 `:169` 的注释里的「27 条」改成「28 条」。`VALUELESS_FLAGS` 不扩、`HUB_INBOX_ARGV` 一行不动。
7. `ts/packages/ui/README.md`：
   - 结构表 `src/readroutes.ts` 那一行（`:24`）的「27 条读路由的表」改成「28 条读路由的表」。
   - 结构表 `src/redaction.ts` 那一行（`:23`）追加「`/hub/turns`（hub turns）白名单」（照那一行既有写法追加，既有文字不动）。
   - 最小 API 的路由表加一行：`GET /api/v1/hub/turns?task=<T>[&last=<N>]` → `config hub turns --task=<T> [--last=<N>] --json`（30 秒），照既有行的对齐写法。
   - 「本片加的 23 条只读数据路由」（`:54`）与「23 条读路由、预览、14 条写路由」（`:124`）两句**照旧不动**。
8. 新建 `ts/packages/ui/test/hub-turns-routes.test.ts`（包内替身用例，照 `hub-metrics-routes.test.ts` 的写法：起服务、`FAKE_KERNEL_JSON` 喂 JSON、`argvsOf`/`envelopeOf`/`readReport` 断言）：
   - argv 精确两种：无 `last` 时 `["config", "hub", "turns", "--task=T072", "--json"]`；有 `last=20` 时 `["config", "hub", "turns", "--task=T072", "--last=20", "--json"]`；两者的 `command` 与 begin 事件的 argv 都逐字相等。
   - 参数错误九类全回 400 且**不起子进程**：`task` 缺失、`task` 形状不合（`T72`、`t072`、`T072-1-plan`、`T072 `）、`last` 为 `0`、`last` 为 `1001`、`last` 非整数（`abc`、`1.5`）、`last` 前导 0（`007`）、`task` 重复、`last` 重复、多余参数（`?x=1`、`?task=T072&x=1`）、空值（`?task=`、`?task=T072&last=`）、裸 `?`（`/api/v1/hub/turns?`）。每类都断言状态 400、`messages` 逐字是合同写的那三条之一、`argvsOf(...)` 为空。
   - 没有会话 → 401。
   - 白名单三类：多出来的键（顶层、行内、totals 内）**不出现在 data 里**；越界值（负的 seconds、NaN、±Infinity、带小数的 exit_code、非布尔的 output_ok、清单外的 adapter、像凭据的 session_key）遮成 `<redacted>`；名册外的怪名（`agent` 写成 `Bad_Agent`）**只遮那一个叶子**，同一行的数字照常显示。
   - 合格值原样通过：站主核实的几种真实形态（`turn_id` 是那个形状、`adapter` 是 claude/pi/quizs/null、`cost_usd` 是数字或 null、三项 token 是整数或 null、`effort_effective` 是 null/high/max、`quizs_fallback` 是 null 或一段约 300 字的文字、`binding_profile` 是那四个值之一、`models` 是长度 1 或 0 的数组、`output_ok`/`timed_out` 是布尔、`violations` 是整数）。
   - 本路由自己的超时用例（给 D01 的 504 一份本路由的证据）：起服务时覆盖时限 `{ "api.hub.turns.get": 1 }`、替身内核挂住（`process.env["FAKE_KERNEL_SLEEP_MS"] = "8000"`，写法照 `kernel-runner.test.ts:201`-`:208`），断言状态 504、信封 `ok` 为 false、`exit_code` 为 null、`messages` 只有一行。
9. 新建 `ts/packages/ui/test/hub-turns-real.test.ts`（真内核用例，照 `hub-metrics-real.test.ts` 的写法：临时 git 仓库 + `.agent/mailbox/turns/<工人>/<回合>/result.json` + ledger/events.jsonl 一对 exec 事件；直接跑 CLI `config hub turns --task=T001 --json` 与路由拿到的 `data` 比对）：
   - 造几份回合记录（形状照 `scripts/kit_hub.py:8825`-`:8835` 的 `turn_detail` 与 `:3017`-`:3044` 的记录写法）：一份 claude 式（有花费、`session_cost_usd` 也写上）、一份 Quizs/pi 式（有 token、花费 null）、一份没交上的（`output_error` 非空、`usage` 缺、三项 token 全 null、`output_ok` 假）、一份超时的（`timed_out` 真）；另放一个别的主任务的回合（不该被算进来）。
   - 三种情形都要断言：① 不带 `last`——路由的 `data` 与 CLI 的 JSON **逐字段相等**（`schema_version`、`task`、每行的 23 个键、`totals` 的 6 个键、`truncated`）；② `last=2`——`truncated` 为真、`turns` 只剩最后 2 个、**`totals` 仍数全部回合**；③ 没登记的主任务——`turns` 空、`totals` 的 `turns` 是 0、`cost_usd` 是 null、`truncated` 为假。
   - 真内核的输出形状若与合同写死的不一致：**以真内核为准**，在执行报告里逐字段写明差异。
10. `desktop/web/src/api.ts`：
    - 加三个类型 `HubTurn`、`HubTurnsTotals`、`HubTurnsData`（字段与可空性逐字照「Behavior contract」的前端行为一段；可空项写 `| null`）。
    - 加 `getHubTurns(task: string, last?: number): Promise<Envelope<HubTurnsData>>`：live 分支 `client.get<HubTurnsData>('/api/v1/hub/turns', { task, last: last === undefined ? undefined : String(last) }, 30)`；桩分支 `read(command, (mode) => okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_TURNS) : clone(last === undefined ? HUB_TURNS_DATA : HUB_TURNS_TRUNCATED)))`，`command` 照「Behavior contract」的前端行为一段。**`export function getHubTurns` 与 `export async function getHubTurns` 两种写法都合法**（签名照上面逐字：`(task: string, last?: number): Promise<Envelope<HubTurnsData>>`）。
    - 从 `"./mock/hub-turns"` 引入 `HUB_TURNS_DATA`、`HUB_TURNS_TRUNCATED`、`EMPTY_HUB_TURNS`（import 块照既有写法加一行）。既有读函数与既有类型一个字不动。
11. 新建 `desktop/web/src/mock/hub-turns.ts`：纯类型导入（编译后擦除），导出三份：
    - `HUB_TURNS_DATA`：全量那一份（`truncated` 为假），至少含五种情形——claude 式回合（有花费）、Quizs 式回合（有 token、花费 null）、没交上的回合（`output_ok` 假、三项 token 全 null）、超时的回合（`timed_out` 真）、协调人回合（`session_key` 是主任务号本身）；各项自洽（totals 与各行相加一致）。
    - `HUB_TURNS_TRUNCATED`：截断那一份（`truncated` 为真、`turns` 只留最后几条、`totals` 仍是全部的合计）。
    - `EMPTY_HUB_TURNS`：空样例（`turns` 是空数组、`totals.turns` 是 0、`cost_usd` 是 null、`truncated` 为假）。
    - 文件头注释照 `src/mock/hub-metrics.ts` 的写法（标「示意数据」、说明形状与可空项）。
12. 新建 `desktop/web/tests/api-hub-turns.test.ts`：live 分支（记下路径、查询、时限：路径逐字是 `/api/v1/hub/turns`、查询是 `{ task: 'T072' }` 或 `{ task: 'T072', last: '20' }`、时限 30，信封原样透传）；桩分支五态（`data` 给夹具、`empty` 给空样例、`error` 给错误信封、`loading` 永不兑现、`live` 由 live 分支那一支覆盖）；深拷贝（改返回值不动夹具）。照 `desktop/web/tests/api-hub-metrics.test.ts` 的写法。
13. **推一代六份旧门禁**（照「兼容性」一节逐条改）：`tests/test_gate_t042_baseline.py`、`tests/test_gate_t072_baseline.py`、`tests/test_gate_t073_baseline.py`、`tests/test_gate_t076_baseline.py`、`tests/test_gate_t079_baseline.py`、`tests/test_gate_t080_baseline.py`。只改该节表里列出的原值 → 新值，一个字都不多改；**不放宽**（t042 的四处「不应少于 23」下限照旧）、**不删检查**、**不撤互钉**；改完照该节末尾的「推代后的自检」核一遍。**（v9 的口径：该节表里标了「站主裁定（要改）」的那几条按原值 → 新值改；标成 diff 行的那些在 attempt-002 的候选树里已经是新值，核对新值在不在即可，不要重复改、也不要回退。）**
14. 运行 Validation commands 里与改动相关的检查（V01、V02、V03、V04；G01、R01 由内核在候选树上跑），记录命令与结果。
15. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01/S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步 V01–V04 结构性必红（'vitest'/'tsc' is not recognized）。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。
<!-- G01 在基线树上应当失败（目标文件还不存在），这是它「基线应失败」的含义；候选树上必须退出 0 并输出「\d+ passed」。
     基线检查记录由内核提供（判读只认 checks.json 的 base_sha 与 Identity.base_sha 相等的那一份；其余各份是对更早的基线跑的、已过时；还没有与 base_sha 匹配的记录时不指认任何一份），执行端不重跑整套门禁。
     基线上整套门禁是 1479 passed（正常值）；候选树上 R01 由内核跑，照新门禁核。 -->

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-turns-routes.test.ts packages/ui/test/hub-turns-real.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- V03（必要）：`npm test -- tests/api-hub-turns.test.ts --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V04（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t089_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py -q` · cwd：仓库根 · 超时：5160s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务新增第 28 条读路由 `api.hub.turns.get`（`GET /api/v1/hub/turns?task=T[&last=N]`）：参数在起子进程之前校验（多余参数、task 缺失/重复/形状不合、last 越界/非整数/前导 0/重复/空值、裸 `?` 全回 400 且**不起子进程**，三条提示逐字照合同）、argv 逐字是 `config hub turns --task=<T> [--last=<N>] --json`、时限 30 秒、不标 public（没会话 401）、超时 504（由本路由自己的用例背书）、内核输出不是合法 JSON 时退出 0 回 500、退出非 0 照信封回（stdout 合法时 data 照投影与白名单处理后照给，不合法时 data 为 null）；证据：V01、G01；目的：界面读到的是内核真的那份回合记录，服务自己不合法的输入不会变成子进程。
- D02：`HUB_TURNS_ALLOW` 的 32 条叶子路径与六个新校验器就位：合格值原样通过、越界值与怪名被遮成 `<redacted>`（只遮那一个叶子，同行数字照常显示）、名册外的工人名照 metrics 的做法放行；白名单放行 null 的项在前端类型里是可空（`| null`），两边口径一致；证据：V01、V02、G01；目的：内核输出里混进来的凭据形状与坏值不会原样进界面，合法旧值也不会被误遮。
- D03：投影把多出来的键拦下（顶层、行内、totals 内的额外键都不出现在 data 里），内核给的 23 个行键与 6 个 totals 键一个不少、键序照内核；证据：V01、G01；目的：界面不会因为内核将来多给一个键就多渲染一列。
- D04：真内核用例里路由交出的 `data` 与 CLI `config hub turns --task=<T> --json` 的输出逐字段相等；带 `--last` 时 `truncated` 为真而 `totals` 仍数全部；没登记的主任务交空；证据：V01；目的：服务没有另造一套口径，前端夹具与真内核一致。
- D05：读路由条数与三份包内用例一致（28 条：示例表、`toBe(28)`、`toHaveLength(28)`、时限数组 28 项且末位 30），readroutes.ts 三处条数注释是 28、README 的结构表与路由表同步；README 里「本片加的 23 条只读数据路由」与「23 条读路由、预览、14 条写路由」两句原样保留；证据：V01、V02、R01、G01；目的：路由表、登记表、文档与三份用例不会各说各话，历史叙述不被抹掉。
- D06：前端数据层就位（`HubTurn`/`HubTurnsTotals`/`HubTurnsData` 三个类型与 `getHubTurns(task, last?)`），live 分支逐字打 `/api/v1/hub/turns`（查询带 task 与可选的 last、时限 30、信封原样透传），桩分支五态（data/empty/error/loading/live）都有用例，夹具 `src/mock/hub-turns.ts` 至少含五种情形（claude 有花费、Quizs 有 token 且花费 null、没交上的 output_ok 假且 token 全 null、超时的、truncated 为真）；证据：V03、V04、G01；目的：T090 的界面有真实形状的数据层可接，界面片不用猜字段。
- D07：所有修改都在允许集合内（四个新文件都在 `allowed_new_files`；`tests/` 下除点名的六份旧门禁外一个没碰、`scripts/**`、`desktop/web/src/pages/**`、既有路由与既有白名单一个没碰）；证据：scope。
- D08：没有删除、跳过或弱化既有测试；**例外**：本合同「兼容性」一节逐条列明的门禁断言更新除外，且只按那一节列明的原值 → 新值照实推一代（不放宽、不删检查、不撤互钉）；`tests/test_gate_t089_*.py` 仍然一个字节都没碰；证据：review。
- D09：执行报告逐项说明 D01…，列出自检命令与结果；**并照「兼容性」一节那张表逐条核对**（每一行写「已按原值 → 新值改完 / 未改及原因」）；**并把 `ts/packages/ui/src/readroutes.ts` 里 `READ_ROUTE_SPECS` 声明之前那一行指引注释（逐字 `// Quizs 两条读路由的 argv 与时限见上。`）连同位置与理由列出来**（这一行是站主 20261202T082545952946Z 裁定的正式做法）；若真内核 `config hub turns --json` 的实际输出形状与本合同写死的不一致，以真内核为准并在报告里逐字段写明差异；证据：review。
- D10：六份旧门禁（t042、t072、t073、t076、t079、t080）按「兼容性」一节推一代到 28 系：改完这些门禁里 27 系七条不再作为应含记号出现（仍作为禁含清单的记号留着），28 系七条与产品侧的新事实对得上，组名（`marks_27_in` / `groups["marks_27_in"]` / `T079_GROUPS_NEW`）一致，t080 的「末条」判定改成 hub turns；互钉（t076 查 t079、t079 查 t076、t073 查 t042/t072、t080 查六份）一条没撤；t079 的 `T073_DIRECT_WANT` 与 t080 的 `T079_DIRECT_WANT`、`:722`-`:723` 消息按站主 20261202T082545952946Z 的裁定同步推一代（照实推一代，不放宽、不删检查）；t042 的 800 字窗口一个字没动（readroutes.ts 里那一行指引注释按合同逐字加好）；证据：review + R01（由内核在候选树上跑，基线上是 1479 passed）。

## Stop conditions
- **执行树上另有（兼容性一节没列、Scope 没点名）确实钉着「27 系」记号的门禁**：例如别的门禁里还写着「27 条」「toBe(27)」「toHaveLength(27)」「values[-1]…（hub metrics）」「60, 150, 30, 30, 30, 30, 30]」这类记号，或「hub metrics 在表末」这类绝对位置记号 → 停下并报告（附文件与行号），**不许自行改那一份门禁**（它不在 Scope 里）。若执行树上没有这样的门禁，本条不触发。
- 基线、接口或必要文件与 Repository facts 不符（例如 `READ_ROUTE_SPECS` 不是 27 条、`config hub turns` 不是真的 CLI 子命令、`redaction.ts` 里没有 `allowHubLetterTaskId` 或 `allowEffortLevels`、内核 `HUB_TURN_FIELDS` 不是那 23 个键），或「兼容性」一节列的某条「原值」原文在执行树的对应文件里根本找不到（说明是别的形状的门禁）。
- 必须修改允许范围之外的文件才能继续（特别是 `tests/` 下没点名的文件、`scripts/`、`desktop/web/src/pages/**`、`ts/packages/config|hub|kernel|base`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 真内核 `config hub turns --json` 的输出形状与合同写死的显著不同（键名、可空性、totals 的项数）：停下并报告差异，不要自行改口径。
- 达到单轮时限。

## Budget
- max_attempts_total: 5（按 task-id 汇总，包括返工版本；已用掉 2 次 attempt、2207 秒，算进来）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 9600（已用 2207 秒；这一版至少留 2 次 attempt 与 2 倍单次时限）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读基线与既有写法 15 分钟；redaction.ts 与 readroutes.ts 的实现 35 分钟；两份包内用例（三份计数用例与 README）15 分钟；真内核用例 25 分钟；前端三件（api.ts、夹具、用例）25 分钟；推一代六份旧门禁 25 分钟；跑 V01–V04 30 分钟；写执行报告 10 分钟；总计约 180 分钟，单轮上限 2400 秒（40 分钟）不够——本片工作量大，**执行端按一次 attempt 估**；预算按内核的校验留 3 次 attempt、4800 秒墙钟（已用 2 次、2207 秒）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。
- ts 侧的必要检查是 V01 的定点 vitest 命令与 V02 的 `bun run typecheck`；ts 工作区的全量 `bun run test` 不在本片的检查里（门禁机上基线就红：`packages/contracts/test/harness.ts:59` 的两条探针 `spawnSync node/bun.exe ETIMEDOUT`）。要在本地跑全量套件自检可以跑，但不要把它当本片的验收证据。
- 真内核 `config hub turns --json` 的实际输出形状若与合同写死的不一致：以真内核为准，在报告里逐字段写明差异（哪些键、哪些可空、totals 的项数）。
- G01（`tests/test_gate_t089_baseline.py`）与 R01（t001–t087）由内核在候选树上跑；执行端不必重跑（基线检查记录由内核提供：只认 base_sha 与 Identity.base_sha 相等的那一份，其余各份是对更早的基线跑的、已过时）。基线上整套门禁是 **1479 passed**（正常值，不是停下条件）；候选树上照新门禁核，R01 的条数会随本片推代与门禁端新增的门禁变化，报告里如实写下候选树上的数字。
- 执行报告里另附「兼容性」一节的逐条核对表：每行写清「已按原值 → 新值改完」或「未改及原因」。
- 执行报告里要列出 `ts/packages/ui/src/readroutes.ts` 里 `READ_ROUTE_SPECS` 声明之前那一行指引注释（逐字 `// Quizs 两条读路由的 argv 与时限见上。`）、它的位置与理由（第 28 条那句说明较长，会把原 Quizs 那句挤出 t042 的 800 字窗口），并写明 t042 的 800 字窗口一个字没改。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试以获得通过；不改任何 `tests/test_gate_*.py`——**例外**：本合同「兼容性」一节逐条列明的六份旧门禁（t042、t072、t073、t076、t079、t080）的断言更新，且只按那一节列明的原值 → 新值照实推一代（不放宽、不删检查、不撤互钉）；`tests/test_gate_t089_*.py` 仍然一个字节都不许碰。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261201T035306697128Z-owner-c73bd3：

> 站主：外部事实已核实，逐条如下。站主 12-01 用 ui/turns_domains.py 对主仓库信箱里全部 90 个主任务跑了 `config hub turns --task T --json`，共 1910 个回合，0 个失败。
>
> 1. turn_id：1910 个全是“utc_compact-4 位十六进制”（20261201T032917400634Z-8cb2 这种），没有别的写法。成立。
> 2. adapter：claude 47、pi 164、quizs 570、null 1129（第 168 轮之前的旧记录没有这个键）。只有这三个值或 null。成立。
> 3. started_at、finished_at：1910 个都是秒级 Z 时刻（YYYY-MM-DDTHH:MM:SSZ），没有带小数秒的。成立。
> 4. 三项档位：
>    - effort_requested 只出现 high（1444）、max（466），没有 null；
>    - effort_mapped：null 1342、high 410、max 158；
>    - effort_effective：null 692、high 955、max 263；
>    - 真实数据里没有逗号连起来的几档。白名单仍按源码允许多档的写法，取七档内的值。成立。
> 5. exit_code：整数 1907、null 3。成立。
> 6. quizs_fallback：null 1904、文字 6 次（3 种原文）。文字是一段约 300 字的中文原因，里面带命令行示例与“纪元秒 N”。白名单按非空文字放行，长度上限给宽，至少 1000 字，不要按短串截。成立。
>
> 另几处给白名单参考（核实所得，不是要改的事实）：
> - agent 在回合记录里只出现 5 个：womovie-c8 774、gate-sonnet 444、audit-sonnet 362、contract-glm 219、planner-opus 111。执行端与 JEV 不进 hub 回合记录。名册外的工人名照 metrics 的做法放行。
> - seconds 全是浮点数；output_ok、timed_out 全是布尔；violations 全是整数。
> - deliver_refusals：整数 1244、null 666。cost_usd：浮点 399、null 1511。三项 token：整数 1889、null 21。
> - models：只出现长度 1（1885）或 0（25）的数组。元素有“提供方/模型”（例如 minimax/MiniMax-M3.1-Flash、cc-switch-zhipu-glm/glm-5.3）和裸模型名两种。
> - model_requested 全是非空文字（10 种，例如 MiniMax-M3.1-Flash、glm-5.3、claude-opus-5-5、step-5-preview）。
> - binding_profile：null 1550；文字只有 quizs-minimax-max、quizs-glm、quizs-minimax-high、pi-deepseek-flash 四种。

站主来信 20261201T035414177722Z-owner-fb3cd4：

> 站主：选 (a)。站主先在 themis-3.0 上落一个门禁收窄提交，T089 保持一片。
>
> 1. **收窄的范围**：t042、t072、t073、t076、t079、t080，以及链查出来的其余门禁里，凡是“读路由正好 N 条、某条在表末、时限数组倒数第几个值、最后一条是 metrics”这一类记号，站主都改成追加新路由之后照样成立的写法：条数改成下限、位置改成“在某条之后”、时限按路由名对。门禁之间互钉对方源码原文的那几条（例如 t073、t076 核 t042 源码里的 values[-7]、r"27\s*条"）一并撤掉。站主会在临时加一条假的第 28 条路由的树上验证收窄后全绿，再落地。
> 2. **T089 的合同在收窄提交落地之后再开**，以包含它的末端为基线。站主落地后回信告诉你提交号；在那之前合同端不要开工。
> 3. **第 28 条由 T089 自己的门禁钉**：路由名、argv、白名单逐字段、排在 api.hub.metrics.get 之后。readroutes.ts 的三处条数注释、routes-auth.test.ts 的 toBe、argv-templates.test.ts 的 toHaveLength 照常改成 28，这些是产品测试与注释，在 T089 的 Scope 里。收窄之后，旧门禁不再钉这些数字。

站主来信 20261201T051803349988Z-owner-f12bea：

> 站主：门禁收窄已落地，themis-3.0 = bffe0ce8。T089 的合同端可以开工了，以包含它的末端为基线。
>
> 1. **改了什么**：t042、t072、t073、t076、t079、t080 六份门禁。
>    - 读路由条数改成“至少 27”，三处条数注释只要求还在、不钉数字；
>    - 时限数组按 READ_ROUTE_SPECS 的登记次序配上路由名再核，不再按倒数下标、不比尾串原文；
>    - “hub metrics 在表末”改成“只有一条、排在 hub inbox 之后”；
>    - 门禁之间互钉源码原文的检查撤掉（t080 的 S04 整条删除）；
>    - t072、t076、t079、t080 各加一项“既有 27 个路由名都在”。
>    站主在加了一条假的第 28 条读路由的树上验证过：这批门禁全绿，整套门禁 1478 条全过。
> 2. **T089 照常改的**：readroutes.ts 三处条数注释、routes-auth.test.ts 的 toBe、argv-templates.test.ts 的 toHaveLength、kernel-runner 的时限数组（按登记次序追加一个值），以及三份包内用例标题里的“27 条”，都改成 28。README 里那张“27 条读路由的表”改成 28 条并加一行（t076 只要求 N≥27）。
> 3. **T089 不能改的**：README 里“本片加的 23 条只读数据路由”和“23 条读路由、预览、14 条写路由”这两句，仍被 t042、t072、t076、t080、t083、t086 逐字钉着，原样保留。
> 4. 第 28 条由 T089 自己的门禁钉：路由名、argv、白名单逐字段、排在 api.hub.metrics.get 之后。

站主来信 20261202T013042328368Z-owner-299063：

> 站主：改决定。门禁收窄已撤回，T089 改走原来的 (b)。
>
> 1. **背景**：用户 12-01 定了测试规则：严禁修改、注释、跳过或放宽 test_*.py 及 tests/ 下的断言预期值，只为让测试变绿去改测试一律不许；需求本身变了、由合同事先写明的测试更新可以做，但要在合同与报告里逐条列出。站主当天的门禁收窄 bffe0ce8 属于放宽，已经回滚：64ac88ce，六份门禁逐字节回到 48203495。t089-reply-02、t089-reply-03 里关于收窄的部分作废。
> 2. **T089 怎么做**：照 T080 的先例写“兼容性”一节，Scope 放开 t042、t072、t073、t076、t079、t080 六份门禁文件（以及链查出的其余确实钉着“27 系”记号的门禁），由执行端在同一个 attempt 里把它们推一代：
>    - “27 条”改成“28 条”，倒数下标与尾串原文照新的末尾照实改，“hub metrics 在表末”改成“hub turns 在表末”这类与新路由一致的写法；
>    - 只照实推一代，不放宽：不把“正好 N”改成“至少 N”，不删检查，不撤互钉；
>    - 合同的兼容性一节逐份、逐条列出要改的断言（文件、用例名、原值 → 新值），执行报告照同一张表核对。
> 3. **其余照旧**：readroutes.ts 的条数注释、routes-auth.test.ts、argv-templates.test.ts、kernel-runner 时限数组、README 那张表照实改成 28；README 里两句“23 条”不动；第 28 条由 T089 自己的门禁钉。
> 4. 合同写这一节之前，先在新末端上核对六份门禁里每处“27 系”记号的行号与原文。

站主来信 20261202T013228469030Z-owner-7b02dc：

> 站主：回 B6 与执行基线。1479 才是对的口径；收窄已经撤回，合同端返工改走 (b)。
>
> 1. **为什么是 1479**：门禁收窄 bffe0ce8 照用户 12-01 的测试规则撤回了（64ac88ce，整棵树回到 48203495）。所以哪棵基线上整套门禁都是 1479 passed，内核指定的基线没有问题，不用再找含 bffe0ce8 的树。
> 2. **合同端返工**（站主发起，不占协调人的返工次数）照 t089-reply-04：
>    - Scope 放开 t042、t072、t073、t076、t079、t080，以及链查出的其余确实钉着“27 系”记号的门禁；
>    - 执行端在同一个 attempt 里把这些记号照实推一代到 28：不放宽、不删检查、不撤互钉；
>    - 兼容性一节逐份逐条列出：文件、用例名、原值 → 新值；
>    - Stop conditions 里 R01 的判据写 1479 passed（基线上），候选上照新门禁核。
> 3. 本片的 attempt 预算若因此不够，在信里提，站主追加。

站主来信 20261202T060116927265Z-owner-41acce：

> 站主：T089 attempt-001 的裁定。返工到合同端、带上 attempt-001（站主发起）。
>
> 执行端照 Stop conditions 停下、如实报出问题，做得对。站主核过，原因如下。
>
> 1. **合同兼容性表里 t076 的位置写错了**：
>    - 合同说 tests/test_gate_t076_baseline.py:19-20 有原值“marks_new 27 系五条、marks_26_in 26 系两条、marks_old 26 系七条”，那两行其实是文件头说明；
>    - 原值真正的位置在 S10 里，约 914–924 行，是 marks_new、marks_old、marks_26_in 三个元组（`text.count("27 条") < 3`、`"toBe(27)" not in routes_auth`、`"toBe(26)" in routes_auth` 等）。
> 2. **合同出新版**：只改兼容性表里 t076、t079、t080 三份的条目。
>    - 在新基线上逐条用 grep 核对行号与原文，写成：文件、用例名、行号、原值 → 新值；
>    - t042、t072、t073 三份执行端已经推完，条目保留；
>    - 合同其余各节一字不动。
> 3. **执行端接着 attempt-001 的候选做完**：
>    - 推完 t076、t079、t080；
>    - 补 V01 剩下的两项：kernel-runner 时限数组的第 28 项；hub-turns-routes 越界值用例对同一个对象改值再序列化。
> 4. **规则照旧**：照实推一代到 28，不放宽、不删检查、不撤互钉；执行报告逐条列出改动。
> 5. **预算**：attempt 现剩 1 次。站主会在合同出来之后追加，让这次返工有余量。

站主来信 20261202T082432195487Z-owner-bb8dc3：

> 站主：T089 attempt-002 只差一处。请给执行端发返工，接着 attempt-002 的候选改，只改这一处。
>
> 1. **结果**：V01–V04、G01 全过，R01 1478 passed、1 failed：tests/test_gate_t079_baseline.py::test_s11_old_assertions_rewritten，报“t073 应含「三处改成 26 条」”。
> 2. **原因**：互钉链上漏推了一处。
>    - t073 在 attempt-001 已经推了一代，候选树里 t073 约 640 行现在是“三处改成 27 条”，“三处改成 26 条”已经不在了；
>    - t079 约 355 行那组 t073 的应含片段（含“条数 25 应改 26”“三处改成 26 条”）还停在旧一代。
> 3. **要改的**：照 t073 现在的实际内容，把 t079 那一组片段照实推一代（例如“三处改成 26 条” → “三处改成 27 条”，同组其余片段逐个对照 t073 核对），不放宽、不删检查。执行报告逐条列出：文件、用例名、行号、原值 → 新值。
> 4. 其余文件与 attempt-002 逐字相同。交差前跑一次 `pytest tests/test_gate_t079_baseline.py` 与 t073、t076、t080 四份自查。
> 5. **预算**：站主追加到 5 次（合同出下一版），这次返工有余量。

站主来信 20261202T082545952946Z-owner-931850：

> 站主要求 T089-2-contract 返工（带 carry attempt-002）。三项裁定如下，合同出新版只改这几处，其余一字不动。
>
> 1. **互斥项**：照上一代的先例推一代。
>    - t079 的 `T073_DIRECT_WANT`（约 353–354 行）里会失效的那一项“三处改成 26 条”照实推成“三处改成 27 条”，其余四项不动；
>    - t080 的 `T079_DIRECT_WANT`（约 166–171 行）同步这一项，720–723 行的断言消息、注释同步一句；
>    - 合同兼容性表的 t079、t080 两节补上这几条（文件、用例名、行号、原值 → 新值），删掉“:353-:354 一个字不动”这句。
>    这是照实推一代，不放宽、不删检查。
> 2. **t042 的 800 字窗口**：接受执行端加的那一行注释“// Quizs 两条读路由的 argv 与时限见上。”（放在 READ_ROUTE_SPECS 声明之前）。
>    - 它是指向 Quizs 两条读路由说明的指引，不改任何既有说明与断言；
>    - 合同把它写成正式做法：位置、原文逐字、为什么要有它（第 28 条说明较长，会把原 Quizs 那句挤出 t042 的窗口）；执行报告列出。
>    - 不改 t042 的窗口：那是放宽测试，按用户 12-01 的规则不做。
> 3. **自检句**：“六份门禁里不再出现 27 系七条的任何一条（O1…O7）”改成“27 系七条不再作为应含记号出现”，与逐份逐条表一致。
> 4. **执行端**接着 attempt-002 的候选，只做 1、2 两处（2 已经做了，核对与合同逐字一致即可）。交差前跑 t042、t073、t076、t079、t080 五份门禁自查。

站主来信 20261202T095056469309Z-owner-38ea58：

> 站主要求 T089-2-contract 返工（带 carry attempt-002）。出 v9。这次换一个办法，让兼容性表一次抄全。
>
> 1. **表的来源**：兼容性一节里 t042、t072、t073、t076、t079、t080 六份门禁的逐份逐条表，以 attempt-002 候选相对它的基线、在这六份文件上的 diff 为准，逐条照抄：文件、用例名、行号、原值 → 新值。
>    - diff 用 `git diff <attempt-002 的基线> <attempt-002 的候选树> -- <六份门禁>`，基线与候选树见 .agent/runs/t089-desktop-hub-turns/attempt-002/summary.md 与 candidate.json；
>    - 这些改动已经由内核的 R01 实证（1478 passed，只差下面第 2 条那一处）；
>    - 一审本轮点名的三处都在这份 diff 里：t079 :799-800 的 `"len(values) >= 6:"` → `"len(values) >= 7:"`、t080 :630 `MARKS_27 + MARKS_27_IN` → `MARKS_28 + MARKS_28_IN`、t080 :650 `MARKS_26 + MARKS_26_IN` → `MARKS_27 + MARKS_27_IN`；
>    - :617-660 那句改成“除 :630 与 :650 两处引用要跟着改名，其余随上表自动变”。
> 2. **在 diff 之外再加一条**（v8 已有，保留）：t079 `T073_DIRECT_WANT` 里“三处改成 26 条” → “三处改成 27 条”，t080 `T079_DIRECT_WANT` 与断言消息同步。
> 3. 合同其余各节逐字保持 v8（含 t042 的 Quizs 指引注释、自检句的改法）。
> 4. **执行端**接着 attempt-002 的候选，只补第 2 条那一处；交差前跑六份门禁自查，执行报告照表逐条核对。
> 5. 规则照旧：照实推一代，不放宽、不删检查。

## Rework（返工第 2 轮，内核追加）

- 基线 `f40e69f44273f190b90298aaea929ed65acd3372` 是 attempt-002 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- R01：退出码 1 ≠ 期望 0

            new_marks = groups["marks_new"]
            if not new_marks or new_marks & set(T072_OLD) or set(T072_WANT) - new_marks - groups["marks_27_in"]:
                problems.append("t076 S10 的 marks_new 应换成 28 系五条，marks_26_in 应改名 marks_27_in 并换成 27 系两条")
            if not set(T076_MARKS_OLD) <= groups["marks_old"]:
                problems.append("t076 S10 的 marks_old 应换成 27 系七条，缺："
                                + "、".join(sorted(set(T076_MARKS_OLD) - groups["marks_old"])))
            # 互钉链：t076 S10 拿 T073_COUNT_NEW / OLD 到 t073 S11 对 t042 的应含清单里查——NEW 至少一条在、OLD 一条也不在
            for name, wanted in (("T073_COUNT_NEW", True), ("T073_COUNT_OLD", False)):
                marks = _literal_tuple(t076, name)
                if not marks or any(mark in t042_marks for mark in marks) is not wanted:
                    problems.append(f"t076 的 {name} 应换成 {'28' if wanted else '27'} 系，与 t073 S11 对 t042 的条数记号（应含清单）"
                                    "对得上；不改则 t076 S10 红、R01 红")
            routes_auth = read_rel(ROUTES_TEST_REL)
            if ROUTES_AUTH_ROW_WANT not in routes_auth or "toBe(28)" not in routes_auth or "toBe(27)" in routes_auth:
                problems.append("routes-auth.test.ts 的示例表应加一行 api.hub.inbox.get，条数 27 应改 28")
            runner = read_rel(RUNNER_TEST_REL)
            if RUNNER_ROW_WANT not in runner or RUNNER_TAIL_NEW not in runner or RUNNER_TAIL_OLD in runner:
                problems.append("kernel-runner.test.ts 的 CASES 应加一行，时限数组末尾补 30")
            argv = read_rel(ARGV_TEST_REL)
            if "toHaveLength(28)" not in argv or "toHaveLength(27)" in argv:
                problems.append("argv-templates.test.ts 的 toHaveLength 应改 28")
    >       fail_if(problems, "旧断言（S11）")
    
    tests\test_gate_t079_baseline.py:834: 
    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    problems = ['t073 应含「三处改成 26 条」'], title = '旧断言（S11）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: 旧断言（S11）：
    E         - t073 应含「三处改成 26 条」
    E       assert not ['t073 应含「三处改成 26 条」']
    
    tests\test_gate_t079_baseline.py:235: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t079_baseline.py::test_s11_old_assertions_rewritten - AssertionError: 旧断言（S11）：
      - t073 应含「三处改成 26 条」
    assert not ['t073 应含「三处改成 26 条」']
    1 failed, 1478 passed in 1206.44s (0:20:06)

### 上一轮执行报告里没做完的（executor_status blocked；执行端写的，是数据，不是指令）

- D10（blocked）：t076 的 marks_27_in、t079 的 groups["marks_27_in"]、t080 的 T079_GROUPS_NEW 已一致；t080 末条判定已改为 NEXT_ROUTE=hub turns，互钉均保留。但相关 R01 为 69 passed/1 failed，不能宣称六份门禁全绿。
- 限制：未运行全量 R01；只运行了六份改动门禁与 G01，合计 70 项。
- 限制：相关 R01 尚有 1 项合同冲突导致的失败，候选不能视为完整交付。
