# TASK: t089-desktop-hub-turns

<!-- 服务片合同（v4）。base_sha 只在 Identity 一节写一次，头注释里不出现第二个提交号；
     执行基线由内核指定，必须含站主的门禁收窄提交（收窄提交的提交号见 Stop conditions 第一条）；收窄后的形状按文件内容核对（见 Stop conditions 第一条），不靠猜 sha。
     本片保持一片：不推任何门禁的一代、没有「兼容性」一节、不碰任何 tests/test_gate_*.py；本片照常改的只有产品测试与注释
     （readroutes.ts 的三处条数注释、routes-auth / kernel-runner / argv-templates 三份包内用例、README）。
     第 28 条由 T089 自己的门禁钉（tests/test_gate_t089_baseline.py，门禁端另写，执行端不许碰）。
     v4 相对 v3 的改动（只改基线记录指针与基线判据；Scope、DoD、Steps、白名单、预算、Stop conditions 第一条均未动）：
     四处基线记录指针（头注释、Repository facts 的基线检查一节、Validation commands 的注释、Report back 末条）改成
     「与 Identity.base_sha 匹配的那一份」，不再写死目录号，也不再写第二个提交号；
     Repository facts 的基线检查一节加上可核判据：收窄后的执行基线上整套门禁（t001–t087）应是 1478 passed，
     若匹配到的那份上 R01 仍是 1479，说明那棵树还没含站主的收窄提交，执行端按 Stop conditions 第一条逐份核对六份旧门禁的 27 系记号（按文件内容核对，不看条数）。 -->

## Identity
- plan_version: 4
- repository: themis-3.0
- base_sha: 95281289a8a4996a398c930df218abd6180012b1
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
- 不碰任何 `tests/test_gate_*.py`（含 T089 自己的门禁）。

## Repository facts
- 入口：`ts/packages/ui/src/readroutes.ts`。读路由三张表都在这里：`READ_ROUTE_ARGV`（`:97`-`:129`，argv 模板，末条 `api.hub.metrics.get` 在 `:129`）、`readRoutes()`（`:471` 起，路由表）、`READ_ROUTE_SPECS`（`:731`-`:758`，登记表，27 条，末条 `api.hub.metrics.get` 在 `:758`）。
- 条数注释三处（逐字核对过）：`:1`「// 27 条只读数据路由…」、`:470`「建 27 条读路由…」、`:726`「27 条读路由的登记表…」。登记表说明的逐句说明在 `:726`-`:729`，第 27 条那句（hub metrics）在 `:729` 末尾。
- 既有路由的写法照抄 `api.hub.metrics.get`（`:713`-`:720`）与 `api.hub.inbox.get`（`:693`-`:711`，收查询参数的那种）：`method: "GET"`、`pattern: exact("/api/v1/hub/xxx")`；不标 public；`badParam` 是既有机制（回 400、消息前缀 `ERROR: `、**不起子进程**）。`api.hub.letters.get`（`:670`-`:678`）用 `^T[0-9]{3,6}$` 与「任务号不合法」这句提示，新路由照它写。
- 合同端写这份合同时的快照（worktree T089-hub-t089-base）仍是收窄之前的树：六份旧门禁里 27 系记号都还在（`tests/test_gate_t042_baseline.py:406`-`:408`、`tests/test_gate_t072_baseline.py:281`、`tests/test_gate_t073_baseline.py:646`、`tests/test_gate_t076_baseline.py:159` 与 `:446`、`tests/test_gate_t079_baseline.py:70`、`tests/test_gate_t080_baseline.py:73`）。**执行树不是这份快照**：执行基线是 Identity.base_sha 指向的提交，必须含站主的门禁收窄提交 bffe0ce8（themis-3.0），见 Stop conditions 第一条。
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
- 替身与真内核用例的写法照 `ts/packages/ui/test/hub-metrics-routes.test.ts`（替身：`FAKE_KERNEL_JSON` 喂 JSON、`argvsOf(started.report)` 断言不起子进程、`envelopeOf` 读信封）与 `ts/packages/ui/test/hub-metrics-real.test.ts`（真内核：临时 git 仓库 + `.agent/mailbox/turns/<工人>/<回合>/result.json` + `ledger/events.jsonl` 一对 exec 事件、`cli(...)` 直接跑内核与路由的 `data` 逐字段相等）。
- 超时的测法（`ts/packages/ui/test/kernel-runner.test.ts:201`-`:208`）：起服务时覆盖时限（`startApp({ timeouts: { 路由名: 1 } })`）+ 替身内核挂住（`process.env["FAKE_KERNEL_SLEEP_MS"] = "8000"`），断言 504、信封 `ok=false`、`exit_code` 是 null、`messages` 只有一行。
- 门禁钉住面（**站主已在 themis-3.0 落地门禁收窄提交 bffe0ce8**）：t042、t072、t073、t076、t079、t080 六份门禁的「读路由正好 N 条」「某条在表末」「时限数组倒数第几个值」「最后一条是 metrics」这类记号都已改成追加新路由后照样成立的写法（条数改下限、位置改成「在某条之后」、时限按 READ_ROUTE_SPECS 的登记次序配路由名），门禁之间互钉对方源码原文的检查也撤掉了（t080 的 S04 整条删除）。**本片不改任何门禁文件**；本片照常改的「27 → 28」只有产品测试与注释：readroutes.ts 的三处条数注释、routes-auth 的 `toBe(27)`、argv-templates 的 `toHaveLength(27)`、kernel-runner 的时限数组（按登记次序在末尾追加一个值）、三份包内用例标题里的「27 条」、README 的读路由表。
- README 里两句**必须原样保留**（仍被 t042、t072、t076、t080、t083、t086 逐字钉着）：「本片加的 23 条只读数据路由」（`:54`）与「23 条读路由、预览、14 条写路由」（`:124`）。
- 工具链：`ts/package.json` 是 bun 工作区（packageManager bun@1.4.2、`ts/bun.lock`、`vitest` 2.1.8、`typecheck` = `tsc -p tsconfig.json`）；ts 侧跑定点用例的写法是 `node node_modules/vitest/vitest.mjs run <用例路径…>`（cwd `ts`）。`desktop/web/package.json`：`test` = `vitest run`、`typecheck` = `tsc --noEmit`、`vitest` 2.1.8、有 `package-lock.json`。ts 工作区的全量 `bun run test` 在门禁机上基线就红（T080 记录：`packages/contracts/test/harness.ts:59` 的两条探针 ETIMEDOUT），**不在本片的检查里**。
- 基线检查：内核在执行前跑过并记录（`.agent/runs/t089-desktop-hub-turns/baseline/`；**目录名随每次重跑递增，不固定**）。**判读只认「该记录的 `checks.json` 里 base_sha 与 Identity.base_sha 相等」的那一份**（当前匹配到的那一份就是它）；不匹配的那些都是对更早的基线跑的、**已过时**（其中一份还是门禁热修补之前那一版门禁跑的）。匹配到的那一份上：R01 1479 passed；V01/V02/V04 绿；V03 红在「目标文件不存在」；G01 红在 7 条「目标未实现」（都是 AssertionError，无收集错误、无 skip）。
  - **判据（收窄后）**：收窄提交落地后的执行基线上，整套门禁（t001–t087）应当是 **1478 passed**（站主原话：「整套门禁 1478 条全过」；收窄把 t080 的 `test_s04_old_gates_pushed` 整条删掉，所以收窄后比收窄前少一条）。**若匹配到的执行基线上 R01 仍是 1479 passed，说明那棵树还没含站主的收窄提交**：执行端按 Stop conditions 第一条逐份核对六份旧门禁的 27 系记号（**按文件内容核对，不看条数**），命中就停下并报告（附行号），**不许自行改门禁**（门禁在 forbidden_paths 里）。
  - 若内核刚改写了 base_sha、还没有与它匹配的那份记录（新记录还没生成、目录名会变成下一份）：按上面这条判据自行核对执行树，**不指认任何一份旧记录**。
  - 执行端不必在动手前重跑整套门禁，只跑 Setup 与 Validation commands 里跟自己改动相关的检查。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - ts/packages/ui/README.md
  - desktop/web/src/api.ts
- allowed_new_files:
  - ts/packages/ui/test/hub-turns-routes.test.ts
  - ts/packages/ui/test/hub-turns-real.test.ts
  - desktop/web/src/mock/hub-turns.ts
  - desktop/web/tests/api-hub-turns.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t089_*.py
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t076_baseline.py
  - tests/test_gate_t079_baseline.py
  - tests/test_gate_t080_baseline.py
  - tests/**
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
- `tests/**` 整个禁改：站主已在 themis-3.0 落地门禁收窄提交 bffe0ce8，本片不推任何门禁的一代，也不新增门禁文件（T089 自己的门禁由门禁端另写）。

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
- 兼容性：本片**没有兼容性一节**（站主已落地门禁收窄提交 bffe0ce8，六份旧门禁由站主改好，本片不推一代、不碰门禁文件）。公开面只增不改：新增一条只读路由与一份白名单；既有 27 条路由的路径、argv、时限与白名单一律不动；`data` 的形状是内核的 `hub-turns.v1` 原样（除白名单遮值与投影拦键）。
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
   - 本路由自己的超时用例（给 D01 的 504 一份本路由的证据）：起服务时覆盖时限 `{ "api.hub.turns.get": 1 }`、替身内核挂住（`process.env["FAKE_KERNEL_SLEEP_MS"] = "8000"`，写法照 `kernel-runner.test.ts:201`-`:208`），断言状态 504、信封 `ok` 为 false、`exit_code` 是 null、`messages` 只有一行。
9. 新建 `ts/packages/ui/test/hub-turns-real.test.ts`（真内核用例，照 `hub-metrics-real.test.ts` 的写法：临时 git 仓库 + `.agent/mailbox/turns/<工人>/<回合>/result.json` + `ledger/events.jsonl` 一对 exec 事件；直接跑 CLI `config hub turns --task=T001 --json` 与路由拿到的 `data` 比对）：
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
13. 运行 Validation commands 里与改动相关的检查（V01、V02、V03、V04；G01、R01 由内核在候选树上跑），记录命令与结果。
14. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01/S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步 V01–V04 结构性必红（'vitest'/'tsc' is not recognized）。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。
<!-- G01 在基线树上应当失败（目标文件还不存在），这是它「基线应失败」的含义；候选树上必须退出 0 并输出「\d+ passed」。
     基线检查记录由内核提供（判读只认 checks.json 的 base_sha 与 Identity.base_sha 相等的那一份；其余各份是对更早的基线跑的、已过时；还没有与 base_sha 匹配的记录时不指认任何一份，按 Repository facts 的判据自行核对），执行端不重跑整套门禁。 -->

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-turns-routes.test.ts packages/ui/test/hub-turns-real.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- V03（必要）：`npm test -- tests/api-hub-turns.test.ts --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V04（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t089_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py -q` · cwd：仓库根 · 超时：5160s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务新增第 28 条读路由 `api.hub.turns.get`（`GET /api/v1/hub/turns?task=T[&last=N]`）：参数在起子进程之前校验（多余参数、task 缺失/重复/形状不合、last 越界/非整数/前导 0/重复/空值、裸 `?` 全回 400 且**不起子进程**，三条提示逐字照合同）、argv 逐字是 `config hub turns --task=<T> [--last=<N>] --json`、时限 30 秒、不标 public（没会话 401）、超时 504（由本路由自己的用例背书）、内核输出不是合法 JSON 时退出 0 回 500、退出非 0 照信封回（stdout 合法时 data 照投影与白名单处理后照给，不合法时 data 为 null）；证据：V01、G01；目的：界面读到的是内核真的那份回合记录，服务自己不合法的输入不会变成子进程。
- D02：`HUB_TURNS_ALLOW` 的 32 条叶子路径与六个新校验器就位：合格值原样通过、越界值与怪名被遮成 `<redacted>`（只遮那一个叶子，同行数字照常显示）、名册外的工人名照 metrics 的做法放行；白名单放行 null 的项在前端类型里是可空（`| null`），两边口径一致；证据：V01、G01；目的：内核输出里混进来的凭据形状与坏值不会原样进界面，合法旧值也不会被误遮。
- D03：投影把多出来的键拦下（顶层、行内、totals 内的额外键都不出现在 data 里），内核给的 23 个行键与 6 个 totals 键一个不少、键序照内核；证据：V01、G01；目的：界面不会因为内核将来多给一个键就多渲染一列。
- D04：真内核用例里路由交出的 `data` 与 CLI `config hub turns --task=<T> --json` 的输出逐字段相等；带 `--last` 时 `truncated` 为真而 `totals` 仍数全部；没登记的主任务交空；证据：V01；目的：服务没有另造一套口径，前端夹具与真内核一致。
- D05：读路由条数与三份包内用例一致（28 条：示例表、`toBe(28)`、`toHaveLength(28)`、时限数组 28 项且末位 30），readroutes.ts 三处条数注释是 28、README 的结构表与路由表同步；README 里「本片加的 23 条只读数据路由」与「23 条读路由、预览、14 条写路由」两句原样保留；证据：V01、R01、G01；目的：路由表、登记表、文档与三份用例不会各说各话，历史叙述不被抹掉。
- D06：前端数据层就位（`HubTurn`/`HubTurnsTotals`/`HubTurnsData` 三个类型与 `getHubTurns(task, last?)`），live 分支逐字打 `/api/v1/hub/turns`（查询带 task 与可选的 last、时限 30、信封原样透传），桩分支五态（data/empty/error/loading/live）都有用例，夹具 `src/mock/hub-turns.ts` 至少含五种情形（claude 有花费、Quizs 有 token 且花费 null、没交上的 output_ok 假且 token 全 null、超时的、truncated 为真）；证据：V03、V04、G01；目的：T090 的界面有真实形状的数据层可接，界面片不用猜字段。
- D07：所有修改都在允许集合内（四个新文件都在 `allowed_new_files`；`tests/**`、`scripts/**`、`desktop/web/src/pages/**`、既有路由与既有白名单一个没碰）；证据：scope。
- D08：没有删除、跳过或弱化既有测试；证据：review。
- D09：执行报告逐项说明 D01…，列出自检命令与结果；若真内核 `config hub turns --json` 的实际输出形状与本合同写死的不一致，以真内核为准并在报告里逐字段写明差异；证据：review。

## Stop conditions
- **执行树里六份旧门禁仍有 27 系钉死记号**（说明执行基线不含站主的门禁收窄提交 bffe0ce8）：例如 `tests/test_gate_t042_baseline.py` 里仍要求 readroutes.ts 的三处条数注释写成「27 条」、`tests/test_gate_t072_baseline.py` 里仍数「27 条」出现至少三次、`tests/test_gate_t073_baseline.py`、`tests/test_gate_t076_baseline.py`、`tests/test_gate_t079_baseline.py` 里仍互钉对方源码里的「27 条」原文、`tests/test_gate_t076_baseline.py` 里 README 那一行仍要求「27 条读路由的表」、`tests/test_gate_t080_baseline.py` 里仍有 `test_s04_old_gates_pushed` → 停下并报告（附这几处的行号），**不许自行改门禁**（门禁在 forbidden_paths 里）。若基线已含收窄（这些记号已不在），本条不触发，继续做。
- 基线、接口或必要文件与 Repository facts 不符（例如 `READ_ROUTE_SPECS` 不是 27 条、`config hub turns` 不是真的 CLI 子命令、`redaction.ts` 里没有 `allowHubLetterTaskId` 或 `allowEffortLevels`、内核 `HUB_TURN_FIELDS` 不是那 23 个键）。
- 必须修改允许范围之外的文件才能继续（特别是 `tests/**`、`scripts/`、`desktop/web/src/pages/**`、`ts/packages/config|hub|kernel|base`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 真内核 `config hub turns --json` 的输出形状与合同写死的显著不同（键名、可空性、totals 的项数）：停下并报告差异，不要自行改口径。
- 达到单轮时限。

## Budget
- max_attempts_total: 2（按 task-id 汇总，包括返工版本）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 4800
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读基线与既有写法 15 分钟；redaction.ts 与 readroutes.ts 的实现 35 分钟；两份包内用例（三份计数用例与 README）15 分钟；真内核用例 25 分钟；前端三件（api.ts、夹具、用例）25 分钟；跑 V01–V04 30 分钟；写执行报告 10 分钟；总计约 155 分钟，单轮上限 2400 秒（40 分钟）不够——本片工作量大，**执行端按一次 attempt 估**；预算按内核的校验留 2 次 attempt、2 倍单次时限（4800 秒墙钟），已用 0 次、0 秒。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。
- ts 侧的必要检查是 V01 的定点 vitest 命令与 V02 的 `bun run typecheck`；ts 工作区的全量 `bun run test` 不在本片的检查里（门禁机上基线就红：`packages/contracts/test/harness.ts:59` 的两条探针 `spawnSync node/bun.exe ETIMEDOUT`）。要在本地跑全量套件自检可以跑，但不要把它当本片的验收证据。
- 真内核 `config hub turns --json` 的实际输出形状若与合同写死的不一致：以真内核为准，在报告里逐字段写明差异（哪些键、哪些可空、totals 的项数）。
- G01（`tests/test_gate_t089_baseline.py`）与 R01（t001–t087）由内核在候选树上跑；执行端不必重跑（基线检查记录由内核提供：只认 base_sha 与 Identity.base_sha 相等的那一份，其余各份是对更早基线跑的、已过时）。收窄后的执行基线上 R01 应当是 **1478 passed**（站主原话「整套门禁 1478 条全过」）；若匹配到的那份上仍是 1479，按 Stop conditions 第一条逐份核对六份旧门禁的 27 系记号（按文件内容核对，不看条数），命中就停下报告。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不改任何 `tests/test_gate_*.py`（含 T089 自己的门禁）。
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
