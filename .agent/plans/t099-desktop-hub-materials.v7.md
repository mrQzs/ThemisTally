# TASK: t099-desktop-hub-materials

<!-- 服务与前端数据层合同（片 A）。界面的材料抽屉与页签是另一片，不在本合同里。
     v5：补上一审核退回的两处需求性旧门禁改动——t080 的末条路由名推一代、时限数组末尾窗口 8 位→9 位（连带五份门禁）。
     v6：只补一审核退回的一条阻塞项——gate_compat 对照表漏掉六处需求性的推一代（t080:112/:113/:120/:121/:173-174 与 t079:379），补进对照表与「兼容性」第 3 组的落点表；其余一律不动。
     推一代的六份旧门禁照「兼容性」一节逐条改：只推一代、不放宽、不删检查、不撤互钉。
     本片的门禁由门禁端另写（tests/test_gate_t099_*.py，执行端一个字节都不许碰）。 -->

## Identity
- plan_version: 7
- repository: themis-3.0
- base_sha: 56e9538fbb2af2c2c8c8e4a61f995f4ac8b8401d
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
本机服务（`ts/packages/ui`）新增第 29 条只读路由 `GET /api/v1/hub/reports?task=T[&stage=S]`：内核命令写死 `config hub reports --task=<T> [--stage=<S>] --json`，时限 30 秒（`DEFAULT_TIMEOUT`），要会话（不标 public）；查询参数在起子进程之前校验，内核退出 2（信箱里没有这个主任务）回 404 且正文是原样信封；响应先投影拦下多出来的键，再按新白名单 `HUB_REPORTS_ALLOW` 逐字段校验。前端（`desktop/web`）新增 `getHubReports(task, stage?)`、**八个类型**（`HubReportsText` 是可空别名，也算一个）与一份浏览器夹具（`.ts`）。

## Non-goals
- 不做界面：`desktop/web/src/pages/`、`desktop/web/src/components/`、`desktop/web/src/shell/` 下一个字都不改（材料抽屉与页签是另一片）。
- 不接 `integrate`：`PENDING_READ_COMMAND_PATHS` 里 `integrate` 留着，只把 `config hub reports` 挪走。
- 不改 `scripts/`（`kit_roles.py`、`kit_config.py`、`pi_dispatch.py` 一律不碰）、`ts/packages/config`、`ts/packages/hub`、`ts/packages/kernel`、`ts/packages/base`、`ts/packages/contracts`。
- 不改既有 28 条读路由与它们的白名单（`HUB_ROLES_ALLOW`、`HUB_STATUS_ALLOW`、`HUB_LETTERS_ALLOW`、`HUB_INBOX_ALLOW`、`HUB_METRICS_ALLOW`、`HUB_TURNS_ALLOW`、`QUIZS_*`、`PLUGINS_VERIFY_ALLOW` 一个字不动）。
- 不改写路由、`server.ts`、`routes.ts` 的 public 名单；不改 `ts/package.json`、`ts/bun.lock`、`desktop/web/package.json`、`desktop/web/package-lock.json`；不加依赖。
- 不改 `tests/test_gate_t099_*.py`；`tests/` 下除「兼容性」一节点名的六份旧门禁以外一律不碰。
- 不显示报告全文之外的东西（历史报告只给份数、证据只给清单），不做下载、不翻看历史。

## Repository facts
- 入口：`ts/packages/ui/src/readroutes.ts`。三张表都在这里：`READ_ROUTE_ARGV`（argv 模板；末条 `api.hub.turns.get.last`，`:138`）、`readRoutes()`（路由表；末项 `api.hub.turns.get`，`:793`）、`READ_ROUTE_SPECS`（登记表，28 条，末条 `api.hub.turns.get`，`:862`）。条数注释三处（逐字）：文件头 `:1`「// 28 条只读数据路由…」、`readRoutes()` 说明 `:497`「建 28 条读路由…」、登记表说明 `:828`「28 条读路由的登记表…」。登记表说明的正文在 `:831`（第 20、21…28 条的说明都在那一行），`:833` 是 `// Quizs 两条读路由的 argv 与时限见上。`（位置与逐字都不许动）。
- 待接名单：`PENDING_READ_COMMAND_PATHS = ["config hub reports", "integrate"]`（readroutes.ts 里），它上面的注释里有 `config hub reports` 那一项（接了路由要把那一项从注释里删掉，「integrate」那一项留着）。
- 内核命令确实存在：`scripts/kit_roles.py:1287` 的分派表里有 `"reports": _hub_reports`；实现 `:2278`-`:2300`；选项解析在 kit_config 的 config 子命令下（`--task`、`--stage`、`--json`）。
- 内核输出形状（`scripts/kit_roles.py:2278`-`:2470` 与 `ts/packages/contracts/schemas/hub-reports-v1.schema.json` 逐字读过）：
  - 顶层六个键：`schema_version`（恒 `"hub-reports.v1"`）、`task`（`^T[0-9]{3,6}$`）、`slug`（文字或 null）、`oracles[]`、`coordinator`（一个阶段或 null）、`stages[]`。
  - `oracles[]` 每项五键：`ref`（`^refs/themis/oracle/[^/]+/v[0-9]+$`）、`version`（≥0 的整数）、`commit`（提交号，文字）、`committed_at`（UTC 秒级 `YYYY-MM-DDTHH:MM:SSZ` 或 null）、`gate_file`（文字）。
  - 阶段（`coordinator` 与 `stages[]` 的每一项）九键：`stage`、`worker`、`exists`（布尔）、`report`（报告文本或 null）、`report_history`（整数）、`state`（断点文本或 null）、`files[]`、`evidence[]`、`mutation`（变异摘要或 null）。
  - 报告文本是 `{text, bytes, truncated}` 或 null；`truncated` 为真表示内核按自己的上限截断。
  - `files[]` 每项 `{name, bytes, modified_at}`；`evidence[]` 每项 `{path, bytes, modified_at}`（路径相对 `evidence/`，正斜杠）；都不交内容。
  - `mutation` 是 `{record, caught, missed, skipped, error, results[]}`：四个计数是整数或 null，`results[]` 每项 `{id, name, status}`（字符串或 null）；没有就是 null。
  - `--stage` 只接受九个阶段的全名（`scripts/kit_roles.py:1419`-`:1421` 的 `HUB_STAGES`）：`1-plan`、`2-contract`、`3-gate-pre`、`3j-jev`、`4-audit-pre`、`5-exec`、`6-gate-post`、`6j-jev`、`7-audit-post`。带 `--stage` 时 `coordinator` 是 null、`stages` 只有那一个。
  - `coordinator.stage` 给的是**主任务号**（形如 `T001`），不是 `Txxx-阶段`；`stages[]` 里的 `stage` 才是阶段全名。
  - 信箱里没有这个主任务的任何目录时**退出 2**，原话逐字是「信箱里没有主任务 T094 的目录（tasks/T094 与它的九个阶段都不在）」。
- 白名单与投影：`ts/packages/ui/src/redaction.ts`。既有件 `allowHubTaskId`（`:250`，`^T[0-9]{3,6}$`）、`allowHubSlug`（`:256`，null 放行）、`allowHubMetricsAgent`、`allowNonNegativeInt`、`allowIsoSecondUtc`（null 放行）、`allowPreviewText`、`allowNullablePreviewText`、`hubTurnsData`（`:747`，先投影再以 `synthetic` 交给 `completedResponse`）。hub turns 的投影写法是**模块级键表**（`:682`-`:684` 的 `HUB_TURNS_TOP_KEYS` / `HUB_TURNS_ROW_KEYS` / `HUB_TURNS_TOTALS_KEYS`，`as const` 的字符串数组）+ `projectKeys`，本片的投影照这个写法。
- 白名单机制（`ts/packages/base/src/secrets.ts:214`-`:231`）：`AllowList` 的元素是 `[路径, 校验函数]`；路径走到末段时**整份值**交给校验函数，通过就原样给、不再往下走，不通过就换成 `<redacted>`；**没登记的键原样留着**。所以容器键（`oracles`、`coordinator`、`stages`、`files`、`evidence`、`results`、`report`、`state`、`mutation`）本身**不能登记**（登记了就不会再往里走到叶子），叶子逐个登记。
- 报告正文不登记白名单：照 `HUB_LETTERS_ALLOW` 那段注释的口径，走 `redactJson` 的缺省 `redactSecrets`（只遮像凭据的片段）。登记成 `allowPreviewText` 会把整份报告遮掉。
- 信封语义（`ts/packages/ui/src/kernelenvelope.ts`）：`completedResponse` 给了 `synthetic` 就不解析 stdout，但 `redactJson(data, allow)` 仍对 synthetic 生效；`ok` = 退出码是否为 0；`exitCode` 非 0 且 stdout 不是合法 JSON 时 `data` 为 null；`envelopeStatusResponse(envelope, 404)` 可以把信封原样配 404 回。`parseJsonData` 解析不了返回 `undefined`（与 `null` 区分）。
- 前端写法（`desktop/web/src/api.ts`）：`getHubTurns` 在 `:942`-`:949`（live 分支 `client.get<HubTurnsData>('/api/v1/hub/turns', { task, last: … }, 30)`，桩分支走 `read([...], (mode) => okEnvelope(...))`）；`getHubMetrics` 在 `:933`-`:939`；类型与夹具在 `src/mock/hub-turns.ts`、`src/mock/hub-metrics.ts`；`read()` 让 `?mock=` 的 loading/error 先于情景；`LiveClient.get<T>(path, query?: Record<string, string|undefined>, timeoutSeconds?)` 见 `desktop/web/src/live/mode.ts:12`。
- 替身与真内核用例的写法照 `ts/packages/ui/test/hub-turns-routes.test.ts`（替身：喂 JSON、断言不起子进程、读信封）与 `ts/packages/ui/test/hub-turns-real.test.ts`（真内核：临时 git 仓库 + 信箱目录，直接跑 CLI 与路由的 `data` 比对）。
- 工具链：`ts/package.json` 是 bun 工作区（packageManager bun@1.4.2、`ts/bun.lock`、`vitest` 2.1.8、`typecheck` = `tsc -p tsconfig.json`）；ts 侧跑定点用例的写法是 `node node_modules/vitest/vitest.mjs run <用例路径…>`（cwd `ts`）。`desktop/web/package.json`：`test` = `vitest run`、`typecheck` = `tsc --noEmit`、vitest 2.1.8、有 `package-lock.json`。
- 基线检查：内核在执行前跑过并记录（`.agent/runs/t099-desktop-hub-materials/baseline/`；**目录名随每次重跑递增，不固定**）。**判读只认「该记录的 `checks.json` 里 base_sha 与 Identity.base_sha 相等」的那一份**；不匹配的那些是对更早的基线跑的、已过时。执行端不必在动手前重跑整套门禁，只跑 Setup 与 Validation commands 里跟自己改动相关的检查。
- 门禁钉住面（本片要改的门禁只有六份：`tests/test_gate_t042_baseline.py`、`t072`、`t073`、`t076`、`t079`、`t080`），它们钉着四组记号：
  1. 「读路由正好 28 条」与「28 条」的条数说法（含 readroutes.ts 三处条数注释、README 结构表、包内用例的 `toBe(28)` / `toHaveLength(28)`、条数正则 `r"28\s*条"`）；
  2. `kernel-runner.test.ts` 时限数组末尾的 8 值尾串 `"60, 150, 30, 30, 30, 30, 30, 30]"`；
  3. **时限数组末尾的 8 位窗口**：`values[-8]`=60 providers、`values[-7]`=150 live、`values[-6]`=30 hub status、`values[-5]`=30 hub letters、`values[-4]`=30 plugins verify、`values[-3]`=30 hub inbox、`values[-2]`=30 hub metrics、`values[-1]`=30 hub turns。它在 `t042:541-557`（窗口本体）与 `t073:636`、`t076:163-171` 与 `:900`、`t079:329`/`:334-342`/`:352`、`t080:120-132`/`:133`/`:159`/`:699` 逐字钉着；
  4. `t080:64` 的 `NEXT_ROUTE = "api.hub.turns.get"`（末条是 hub turns）。
  `tests/test_gate_t089_baseline.py` 只核下限（≥ 28）与「27 条」的旧说法不在，不跟着红，不用改。**其余门禁一个字都不碰**（若 R01 红在六份点名门禁之外的文件上，按 Stop conditions 停下报告，不要去改那份门禁）。
- `ts/packages/ui/README.md` 里两句**必须原样保留**（仍被 t042、t072、t076、t080 逐字钉着）：「本片加的 23 条只读数据路由」与「23 条读路由、预览、14 条写路由」。
- 包内用例与 README 里「28 条」的旧说法共 14 处，本片要一并推到 29（详见 Steps 4）：`routes-auth.test.ts` 的 `:1`、`:3`、`:20`、`:84`、`:85`、`:89`、`:133`；`kernel-runner.test.ts` 的 `:1`、`:85`、`:104`；`argv-templates.test.ts` 的 `:1`、`:73`、`:169`；`README.md` 的 `:24`。
- `ts/packages/ui/test/argv-templates.test.ts:185` 的 `expect(Object.keys(READ_ROUTE_ARGV)).toHaveLength(34);` 钉的是 **34**（不是 28 系）：基线上 `READ_ROUTE_ARGV` 有 34 条模板，本片加两条（`api.hub.reports.get` 与 `api.hub.reports.get.stage`）后应为 **36**。全仓没有任何门禁钉这个 34，所以只改包内用例即可。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - ts/packages/ui/test/pending-reads.test.ts
  - ts/packages/ui/README.md
  - desktop/web/src/api.ts
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t076_baseline.py
  - tests/test_gate_t079_baseline.py
  - tests/test_gate_t080_baseline.py
  - desktop/web/src/mock/hub-reports.ts
  - desktop/web/tests/api-hub-reports.test.ts
  - ts/packages/ui/test/hub-reports-real.test.ts
  - ts/packages/ui/test/hub-reports-routes.test.ts
- allowed_new_files:
  - ts/packages/ui/test/hub-reports-routes.test.ts
  - ts/packages/ui/test/hub-reports-real.test.ts
  - desktop/web/src/mock/hub-reports.ts
  - desktop/web/tests/api-hub-reports.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t099_*.py
  - scripts/**
  - ts/packages/config/**
  - ts/packages/hub/**
  - ts/packages/kernel/**
  - ts/packages/base/**
  - ts/packages/contracts/**
  - desktop/web/src/pages/**
  - desktop/web/src/components/**
  - desktop/web/src/shell/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- `tests/` 下除了上面点名的六份旧门禁以外一律禁改：允许集合是白名单，不在 `allowed_modified_files` / `allowed_new_files` 里的文件改动一律算越界。那六份**只**按「兼容性」一节逐条照实推一代，不放宽、不删检查、不撤互钉。

## Behavior contract
- 正常输入：`GET /api/v1/hub/reports?task=T094`（带会话）→ 服务起一个内核子进程跑 `config hub reports --task=T094 --json`，时限 30 秒，信封照既有七字段约定（`ok`、`exit_code`、`data`、`output`、`messages`、`command`、`elapsed_ms`），`data` 是内核给的 `hub-reports.v1` JSON 经**投影**与 `HUB_REPORTS_ALLOW` 逐字段校验后的结果。带 `stage` 时 argv 多一个 `--stage=<S>`（`config hub reports --task=T094 --stage=T094-6-gate-post --json`，`--stage` 在 `--json` 之前），内核交 `coordinator` 为 null、`stages` 只有那一个阶段。
- 边界输入（**先校验再起子进程**；提示文字不回显请求里的任何值）：
  - 查询参数里有 `task`、`stage` 以外的任何键 → 400，信封消息逐字是 `ERROR: 参数不合格（只接受 task 与 stage）`。
  - `task` 缺失、出现多次、或值不匹配 `^T[0-9]{3,6}$`（含阶段子任务号 `T094-6-gate-post`、带空白的值）→ 400，消息逐字是 `ERROR: 任务号不合法`。
  - `stage` 出现多次、或值不是 `<task>-<九个阶段之一>` 的全名（九个后缀是 `1-plan`、`2-contract`、`3-gate-pre`、`3j-jev`、`4-audit-pre`、`5-exec`、`6-gate-post`、`6j-jev`、`7-audit-post`；前缀必须与 `task` 相同）→ 400，消息逐字是 `ERROR: 阶段不合法`。
  - 裸 `?`（`/api/v1/hub/reports?`）与没有查询串同属 `task` 缺失这一支 → 400（`ERROR: 任务号不合法`），**不起子进程**。
  - 以上每一支都要**没有子进程被起**（替身用例用 `argvsOf(started.report)` 断言为空）。
  - 没有会话 → 401（读路由一律要会话，本路由不标 public）。
  - 内核退出 2 → 回 **404**，正文是信封原样（`ok` 为假、`exit_code` 是 2、`messages` 是内核原话，例如「信箱里没有主任务 T094 的目录（tasks/T094 与它的九个阶段都不在）」），用 `envelopeStatusResponse(…, 404)`。
  - 内核退出 0 → 回 200；stdout 不是合法 JSON → 500，信封消息逐字是 `ERROR: 内核输出不是合法的 JSON`。
  - 内核其它非 0 退出 → 照既有映射回 200、信封 `ok=false`、`exit_code` 原样；stdout 是合法 JSON 时 `data` 照投影与白名单处理后的结果照给，不是原样 stdout；stdout 不是合法 JSON 时 `data` 为 null。
  - 超时（30 秒）→ 504，信封照既有超时信封。
- 白名单 `HUB_REPORTS_ALLOW`：**恰 52 条叶子路径**（顶层 3 + oracles 5 + coordinator 22 + stages 22）。容器键 `oracles`、`coordinator`、`stages`、`files`、`evidence`、`results`、`report`、`state`、`mutation` 本身**不登记**。次序列在下面，名字照写死；第 9 条 `coordinator.stage` 是**主任务号**、走 `allowHubTaskId`（既有校验器 `^T[0-9]{3,6}$`），`stages[]` 的 `stage` 仍是阶段全名、走 `allowHubStageName`：
  1. `[["schema_version"], allowEnum("hub-reports.v1")]`
  2. `[["task"], allowHubTaskId]`
  3. `[["slug"], allowHubSlug]`
  4. `[["oracles", "*", "ref"], allowHubOracleRef]`
  5. `[["oracles", "*", "version"], allowNonNegativeInt]`
  6. `[["oracles", "*", "commit"], allowHubCommit]`
  7. `[["oracles", "*", "committed_at"], allowIsoSecondUtc]`
  8. `[["oracles", "*", "gate_file"], allowHubRepoPath]`
  9. `[["coordinator", "stage"], allowHubTaskId]`
  10. `[["coordinator", "worker"], allowHubMetricsAgent]`
  11. `[["coordinator", "exists"], allowHubReportsBool]`
  12. `[["coordinator", "report", "bytes"], allowNonNegativeInt]`
  13. `[["coordinator", "report", "truncated"], allowHubReportsBool]`
  14. `[["coordinator", "report_history"], allowNonNegativeInt]`
  15. `[["coordinator", "state", "bytes"], allowNonNegativeInt]`
  16. `[["coordinator", "state", "truncated"], allowHubReportsBool]`
  17. `[["coordinator", "files", "*", "name"], allowHubFileName]`
  18. `[["coordinator", "files", "*", "bytes"], allowNonNegativeInt]`
  19. `[["coordinator", "files", "*", "modified_at"], allowIsoSecondUtc]`
  20. `[["coordinator", "evidence", "*", "path"], allowHubEvidencePath]`
  21. `[["coordinator", "evidence", "*", "bytes"], allowNonNegativeInt]`
  22. `[["coordinator", "evidence", "*", "modified_at"], allowIsoSecondUtc]`
  23. `[["coordinator", "mutation", "record"], allowHubMutationRecord]`
  24. `[["coordinator", "mutation", "caught"], allowNullableCount]`
  25. `[["coordinator", "mutation", "missed"], allowNullableCount]`
  26. `[["coordinator", "mutation", "skipped"], allowNullableCount]`
  27. `[["coordinator", "mutation", "error"], allowNullableCount]`
  28. `[["coordinator", "mutation", "results", "*", "id"], allowNullableLabel]`
  29. `[["coordinator", "mutation", "results", "*", "name"], allowNullableLabel]`
  30. `[["coordinator", "mutation", "results", "*", "status"], allowNullableLabel]`
  31. `[["stages", "*", "stage"], allowHubStageName]`
  32. `[["stages", "*", "worker"], allowHubMetricsAgent]`
  33. `[["stages", "*", "exists"], allowHubReportsBool]`
  34. `[["stages", "*", "report", "bytes"], allowNonNegativeInt]`
  35. `[["stages", "*", "report", "truncated"], allowHubReportsBool]`
  36. `[["stages", "*", "report_history"], allowNonNegativeInt]`
  37. `[["stages", "*", "state", "bytes"], allowNonNegativeInt]`
  38. `[["stages", "*", "state", "truncated"], allowHubReportsBool]`
  39. `[["stages", "*", "files", "*", "name"], allowHubFileName]`
  40. `[["stages", "*", "files", "*", "bytes"], allowNonNegativeInt]`
  41. `[["stages", "*", "files", "*", "modified_at"], allowIsoSecondUtc]`
  42. `[["stages", "*", "evidence", "*", "path"], allowHubEvidencePath]`
  43. `[["stages", "*", "evidence", "*", "bytes"], allowNonNegativeInt]`
  44. `[["stages", "*", "evidence", "*", "modified_at"], allowIsoSecondUtc]`
  45. `[["stages", "*", "mutation", "record"], allowHubMutationRecord]`
  46. `[["stages", "*", "mutation", "caught"], allowNullableCount]`
  47. `[["stages", "*", "mutation", "missed"], allowNullableCount]`
  48. `[["stages", "*", "mutation", "skipped"], allowNullableCount]`
  49. `[["stages", "*", "mutation", "error"], allowNullableCount]`
  50. `[["stages", "*", "mutation", "results", "*", "id"], allowNullableLabel]`
  51. `[["stages", "*", "mutation", "results", "*", "name"], allowNullableLabel]`
  52. `[["stages", "*", "mutation", "results", "*", "status"], allowNullableLabel]`
- 新写的校验器（放在 `ts/packages/ui/src/redaction.ts`，名字照下面写死；导出与否不限，语义必须是这样）：
  - `allowHubOracleRef(value)`：**只放行字符串**，逐字匹配 `^refs/themis/oracle/[^/]+/v[0-9]+$`。
  - `allowHubCommit(value)`：**只放行字符串**，逐字匹配 `^[0-9a-f]{40}$` 或 `^[0-9a-f]{64}$`（小写十六进制；内核给的是 git 的 objectname）。
  - `allowHubRepoPath(value)`：只放行字符串；不以 `/` 开头、不含 `..` 段、不含控制字符与反斜杠、长度 1 到 1024。
  - `allowHubStageName(value)`：只放行字符串，逐字匹配 `^T[0-9]{3,6}-(1-plan|2-contract|3-gate-pre|3j-jev|4-audit-pre|5-exec|6-gate-post|6j-jev|7-audit-post)$`。
  - `allowHubReportsBool(value)`：**只放行 `true`/`false`**，不接 null。
  - `allowNullableCount(value)`：null 放行；否则是整数（bigint 与「是整数的 number」都接，pyjson 把 Python 的 int 解析成 bigint）；小数与字符串不放行。
  - `allowNullableLabel(value)`：null 放行；否则是字符串（不空、至多 512 字符）。
  - `allowHubFileName(value)`：只放行字符串；不含 `/`、不含控制字符、不以 `.` 开头（不是 `..`）、长度 1 到 255。
  - `allowHubEvidencePath(value)`：只放行字符串；正斜杠分隔的相对路径；不含 `..` 段、不含控制字符、长度 1 到 1024。
  - `allowHubMutationRecord(value)`：只放行字符串；相对阶段目录的路径（`evidence/<目录>/mutations.json` 形状），正斜杠分隔、不含 `..` 段、不含控制字符、长度 1 到 1024。
- 投影（放在 `redaction.ts`，与白名单同处；名字建议 `hubReportsData`，与 `hubTurnsData` 同形）：解析 stdout 之后先投影，再以 `synthetic` 加 `HUB_REPORTS_ALLOW` 交给 `completedResponse`（先例：`readroutes.ts` 的 `secretCheckData`）。**写法钉死**：键写成**模块级常量表**（`as const` 的字符串数组，照 `redaction.ts:682`-`:684` 的 `HUB_TURNS_TOP_KEYS` / `HUB_TURNS_ROW_KEYS` / `HUB_TURNS_TOTALS_KEYS` 的写法），键是带引号的字符串字面量；**不要用解构式**（`const { schema_version, task } = raw` 这种写法门禁按名字核不到）。投影口径写死：
  - 顶层只留 `schema_version`、`task`、`slug`、`oracles`、`coordinator`、`stages` 六个键（存在才留），**多出来的键一律不出现**。
  - `oracles` 必须是数组；每一项是对象才留；每一项只留 `ref`、`version`、`commit`、`committed_at`、`gate_file` 五个键。
  - `coordinator` 是对象才留；只留九个键（`stage`、`worker`、`exists`、`report`、`report_history`、`state`、`files`、`evidence`、`mutation`）。
  - `stages` 必须是数组；每一项是对象才留；同样只留那九个键。
  - `report` / `state` 是对象才留，只留 `text`、`bytes`、`truncated` 三个键；`files[]` 每项只留 `name`、`bytes`、`modified_at`；`evidence[]` 每项只留 `path`、`bytes`、`modified_at`；`mutation` 只留 `record`、四个计数与 `results`，`results[]` 每项只留 `id`、`name`、`status`。
  - 投影之后没有的键**不补 null**（内核没给的键在 `data` 里就是没有）。
- 错误与重试：白名单不合约的值一律换成 `<redacted>`，**只遮那一个叶子**（照 metrics 的既有行为）。本片没有重试语义（读路由一次一答）。
- 并发、取消与状态变化：不适用——本路由与既有读路由一样，一个请求起一个子进程，取消照既有 `input.request.signal` 传下去；本片不改子进程与取消的任何逻辑。
- 兼容性：本片**推一代旧门禁**（六份，见下面「兼容性」一节）：只把记号里的代数与末尾下标/尾串照新的一代改掉，不放宽、不删检查、不撤互钉。公开面只增不改：新增一条只读路由与一份白名单；既有 28 条路由的路径、argv、时限与白名单一律不动；`data` 的形状是内核的 `hub-reports.v1` 原样（除白名单遮值与投影拦键）。
- 前端行为（`desktop/web`）：
  - `getHubReports(task: string, stage?: string): Promise<Envelope<HubReportsData>>`。live 分支（`liveClient()` 非 null）打 `GET /api/v1/hub/reports`，查询带 `task`（原样）与 `stage`（给了才带，字符串形式），时限 30 秒，信封原样透传、失败不回落桩。
  - 桩分支走 `read([...], (mode) => …)`：命令数组是 `['config', 'hub', 'reports', `--task=${task}`, ...(stage === undefined ? [] : [`--stage=${stage}`]), '--json']`；`mode === 'empty'` 给空样例；否则给全量那一份；每次返回新深拷贝。
  - 类型（照 `HubTurns*` 的写法放在 `api.ts` 里、放在 `HubTurns*` 那批类型之后），**共八个类型**（`HubReportsText` 是可空别名，也算一个；名字与顺序照下面逐个列的八个），可空性照白名单登记的形状写：
    - `HubReportsText`：`{ text: string; bytes: number; truncated: boolean } | null`。
    - `HubReportsOracle`：`ref`、`commit`、`gate_file` 是 string；`version` 是 number；`committed_at` 是 string | null。
    - `HubReportsFile`：`name` 是 string；`bytes` 是 number；`modified_at` 是 string。
    - `HubReportsEvidence`：`path` 是 string；`bytes` 是 number；`modified_at` 是 string。
    - `HubReportsMutationResult`：`id`、`name`、`status` 是 string | null。
    - `HubReportsMutation`：`record` 是 string；`caught`、`missed`、`skipped`、`error` 是 number | null；`results` 是 HubReportsMutationResult[]。
    - `HubReportsStage`：`stage`、`worker` 是 string；`exists` 是 boolean；`report`、`state` 是 HubReportsText；`report_history` 是 number；`files` 是 HubReportsFile[]；`evidence` 是 HubReportsEvidence[]；`mutation` 是 HubReportsMutation | null。
    - `HubReportsData`：`schema_version`、`task` 是 string；`slug` 是 string | null；`oracles` 是 HubReportsOracle[]；`coordinator` 是 HubReportsStage | null；`stages` 是 HubReportsStage[]。

## 兼容性

本片把六份旧门禁里钉着「28 系」记号的断言照实推一代到「29 系」，并把**时限数组末尾的 8 位窗口照 T089 v9 的先例推一代到 9 位**、把 **t080 的末条路由名推一代到 `api.hub.reports.get`**。规矩写死如下：

- **只推一代**：条数说法 28→29、时限尾串 8 值→9 值、时限窗口 8 位→9 位；不推两代，也不顺手把更早的 26 系、27 系记号一起清掉（那些是「上一代」记号，本片要跟着退位成新的一代，见下面的逐字映射）。
- **不放宽**：不把「正好 N」改成「至少 N」（t042 的四处「不应少于 23」下限照旧不动），不删任何一条检查，不把互钉（门禁之间核对对方源码原文的记号）撤掉，不删任何一行。
- **必需项只有四组**，其余一律不改：
  1. **条数记号**：`"28 条"`→`"29 条"`、`"27 条"`→`"28 条"`；条数正则 `r"28\s*条"`→`r"29\s*条"`、`r"27\s*条"`→`r"28\s*条"`（原始与非原始两种写法都推，反斜杠个数照原样）；`toBe(28)`→`toBe(29)`、`toBe(27)`→`toBe(28)`；`toHaveLength(28)`→`toHaveLength(29)`、`toHaveLength(27)`→`toHaveLength(28)`；README 结构表 `"28 条读路由的表"`→`"29 条读路由的表"`、`"27 条读路由的表"`→`"28 条读路由的表"`；以及这些记号所在的消息句（「应改成 28 条」→「应改成 29 条」等）逐字照同一映射替换。
  2. **时限尾串**：kernel-runner 的 `"60, 150, 30, 30, 30, 30, 30, 30]"`→`"60, 150, 30, 30, 30, 30, 30, 30, 30]"`（旧的一律 `"60, 150, 30, 30, 30, 30, 30]"`→新的 8 值形态）。
  3. **时限数组窗口 8 位→9 位**：`len(values) >= 8:`→`len(values) >= 9:`；八位下标整体下移一位（`values[-8]`→`values[-9]` … `values[-2]`→`values[-3]`，`values[-1]` 变成 hub turns 的那一位）；消息里的序数逐字推（「倒数第八个值」→「倒数第九个值」、…、新的末位是「最后一个值应是 30（hub reports）」）。落点：`t042:541-557` 的窗口本体（末尾追加两条新行）、`t073:636` 与 `:640`、`t076:163-171`（T042_TAIL 末尾追加一条）与 `:900`/`:901`/`:904`、`t079:329`/`:330`/`:331`/`:334-341`/`:352`/`:800`、`t080:124-131`/`:133`/`:134`/`:135`/`:159`/`:160`/`:178`/`:179`/`:699`/`:710`。另：第 1 组与第 2 组的记号在 t080/t079 里的六处互钉落点同样照实推一代（`t080:112`/`:113` 是第 2 组的时限尾串、`t080:120`/`:121` 是第 1 组的条数正则、`t080:173-174` 与 `t079:379` 是第 1 组的消息句），这六处一并列入本组落点表：`t080:112`/`:113`/`:120`/`:121`/`:173-174` 与 `t079:379`。
  4. **t080 的末条路由名**：`tests/test_gate_t080_baseline.py:64` 的 `NEXT_ROUTE = "api.hub.turns.get"`→`NEXT_ROUTE = "api.hub.reports.get"`（新路由登记在 hub turns 之后，hub turns 不再是末条；T089 当年正是这样把「末条」判定推了一代）。这一行之外的判定与提示语一个字不动。
- **窗口推一代后的新事实**（写给执行端核对）：`kernel-runner.test.ts` 的时限数组变成 29 项，末尾九位依次是 providers(60)、live(150)、hub status、hub letters、plugins verify、hub inbox、hub metrics、hub turns、hub reports；所以新窗口里 `values[-9]` 是 60（providers）、`values[-8]` 是 150（live）、`values[-7]`…`values[-1]` 都是 30（依次 hub status、hub letters、plugins verify、hub inbox、hub metrics、hub turns、hub reports）。
- **逐条改动照合同末尾（内核附）的 gate_compat 对照改**（一处改动一条，含文件、用例名、旧值、新值）；本节与那张对照不一致时以对照为准。
- **逐份逐条**：
  - 六份门禁的**每一处**要改的旧值与新值，照合同末尾（内核附）的 **gate_compat 对照**逐条改：一处改动一条，`old` 照基线上的文件逐字抄，`new` 是改成的这一行；新增一行 `old` 写空串（本版共 4 条新增行：t042 窗口末两条、t076/t079/t080 的 T042_TAIL 末一条），插在对应旧末条之后紧接着。
  - 改完在执行报告里逐份列明改动的行，并说明与 gate_compat 对照有无出入（多的、少的都要写出来）。
  - **若某条「原值」在执行树里根本找不到**（说明那一棵树是别的形状的门禁），按 Stop conditions 第三条停下报告，不要自行发挥。

## Steps
1. 读 Repository facts 里的文件，确认签名与基线一致；不一致就停止并报告。
2. `ts/packages/ui/src/readroutes.ts`：
   - `READ_ROUTE_ARGV` 末尾加两条（排在 `api.hub.turns.get.last` 之后）：`"api.hub.reports.get"` = `["config", "hub", "reports", "--task=T072", "--json"]`、`"api.hub.reports.get.stage"` = `["config", "hub", "reports", "--task=T072", "--stage=T072-6-gate-post", "--json"]`（示例值与 pending-reads 的示例一致；`--stage` 在 `--json` 之前）。
   - `readRoutes()` 追加第 29 条路由项（排在 `api.hub.turns.get` 之后，即成为末项）：`name: "api.hub.reports.get"`、`method: "GET"`、`pattern: exact("/api/v1/hub/reports")`、不标 public；处理器先校验查询参数（多余的键 → `参数不合格（只接受 task 与 stage）`；task → `任务号不合法`；stage → `阶段不合法`），再起子进程跑 `["config", "hub", "reports", `--task=${task}`, ...(stage ? [`--stage=${stage}`] : []), "--json"]`，时限 `at("api.hub.reports.get", DEFAULT_TIMEOUT)`；退出 2 → `envelopeStatusResponse(…, 404)`；退出 0 且 stdout 不是合法 JSON → `errorResponse(500, "内核输出不是合法的 JSON")`；其余照 `api.hub.turns.get` 的写法，以 `synthetic` 加 `HUB_REPORTS_ALLOW` 交给 `completedResponse`。
   - `PENDING_READ_COMMAND_PATHS` 改成 `["integrate"]`；它上面那段注释里 `config hub reports` 那一项删掉，「integrate」那一项留着。
   - 三处条数注释从 28 改 29（`:1`、`:497`、`:828`）；`READ_ROUTE_SPECS` 追加第 29 条 `{ name: "api.hub.reports.get", path: "/api/v1/hub/reports?task=T072", timeoutSeconds: DEFAULT_TIMEOUT }`（排在 hub turns 之后，即成为末条）；**登记表说明（第 28 条那句所在的 `:831` 那行）末尾接上第 29 条那句，逐字是**：`本片加的 hub reports 读路由（第 29 条）：GET /api/v1/hub/reports?task=<T>[&stage=<S>] → config hub reports --task=<T> [--stage=<S>] --json，时限 30 秒（DEFAULT_TIMEOUT）。`
   - `// Quizs 两条读路由的 argv 与时限见上。` 这一行**位置与逐字都不动**（t042 的 800 字窗口与 t089 的门禁钉着它）。
3. `ts/packages/ui/src/redaction.ts`：按 Behavior contract 写死 `HUB_REPORTS_ALLOW`（52 条叶子路径，第 9 条是 `[["coordinator", "stage"], allowHubTaskId]`）与那十个新校验器，再写投影 `hubReportsData`（键写成模块级常量表、键是带引号的字符串字面量，照 `HUB_TURNS_TOP_KEYS` 的写法）。既有白名单与函数一个字不动。
4. 包内用例与 README：
   - 新建 `ts/packages/ui/test/hub-reports-routes.test.ts`（替身内核，照 `hub-turns-routes.test.ts`）：覆盖三类 400 与原文、两条 argv 逐字、退出 2 回 404 且 messages 是内核原文、投影丢掉多出来的键、报告正文走 redactSecrets、退出 0 但 stdout 坏 JSON 回 500。
   - 新建 `ts/packages/ui/test/hub-reports-real.test.ts`（真内核，照 `hub-turns-real.test.ts`）：临时 git 仓库 + 信箱阶段目录（`tasks/T001/` 与 `tasks/T001-6-gate-post/`）+ `refs/themis/oracle/…` 引用；断言路由的 `data` 与 CLI 的 JSON 逐字段相等（`coordinator.stage` 是主任务号 `T001`，路由 `data` 里不能是 `<redacted>`）；带 `--stage` 时 `coordinator` 是 null、`stages` 只有那一个；不存在的主任务回 404。
   - `routes-auth.test.ts`：示例表加一行 `"api.hub.reports.get": "/api/v1/hub/reports?task=T072"`（排在 `api.hub.turns.get` 之后）；`expect(listed.length).toBe(28);` 改 29；文件里说「28 条」的**七处**（`:1`、`:3`、`:20`、`:84`、`:85`、`:89`、`:133`）全部改成 29，`28 条` 的旧说法不得留在这个文件里。
   - `kernel-runner.test.ts`：`CASES` 加一行 `api.hub.reports.get`（排在 `api.hub.turns.get` 之后）；时限数组末尾补 30（29 项，末位是 hub reports，注释里的尾串照「兼容性」一节改成 `"60, 150, 30, 30, 30, 30, 30, 30, 30]"`）；注释续写「、hub reports」；文件里说「28 条」的**三处**（`:1`、`:85`、`:104`）全部改成 29。
   - `argv-templates.test.ts`：`expect(READ_ROUTE_SPECS).toHaveLength(28);` 改 29；`expect(Object.keys(READ_ROUTE_ARGV)).toHaveLength(34);` 改 **36**（本片加两条 argv 模板）；文件里说「28 条」的**三处**（`:1`、`:73`、`:169`）全部改成 29。
   - `pending-reads.test.ts`：`EXAMPLES` 删掉 `config hub reports` 那一项（需求性改动：它已经接了路由），`integrate` 那一项留着。
   - `ts/packages/ui/README.md`：结构表 `src/readroutes.ts` 那一行的「28 条读路由的表」改成「29 条读路由的表」；结构表 `src/redaction.ts` 那一行在 `/hub/turns`（hub turns）白名单之后补上「、`/hub/reports`（hub reports）白名单」（既有文字不动）；路由表在 hub turns 那一行之后加一行 `GET /api/v1/hub/reports?task=<T>[&stage=<S>]    config hub reports --task=<T> [--stage=<S>] --json （30 秒）`；两句「23 条」原样保留。
5. **推一代六份旧门禁**：只照「兼容性」一节的四组必需项与合同末尾（内核附）的 gate_compat 对照逐份逐条改；只推一代、不放宽、不删检查、不撤互钉、不删行；`tests/test_gate_t099_*.py` 一个字节都不碰。
6. `desktop/web/src/api.ts`：加**八个类型**（`HubReportsText`、`HubReportsOracle`、`HubReportsFile`、`HubReportsEvidence`、`HubReportsMutationResult`、`HubReportsMutation`、`HubReportsStage`、`HubReportsData`；`HubReportsText` 是可空别名，也算一个）与 `getHubReports(task, stage?)`（live 分支 `client.get<HubReportsData>('/api/v1/hub/reports', { task, stage }, 30)`；桩分支 `read(command, (mode) => okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_REPORTS) : clone(HUB_REPORTS_DATA)))`）；从 `"./mock/hub-reports"` 引三份夹具。既有读函数与既有类型一个字不动。
7. 新建 `desktop/web/src/mock/hub-reports.ts`（**`.ts`，不是 JSON**；`src/mock` 下恰好 14 份 JSON，别加 JSON）：导出 `HUB_REPORTS_DATA`（全量：3 版基准测试、战后门禁有变异记录、战前报告有历史份数、一份 truncated 为真的报告、一个 exists 为假的阶段）、`EMPTY_HUB_REPORTS`（没有基准测试、九个阶段 exists 都是假、mutation 是 null）、以及 stage 样例（`HUB_REPORTS_STAGE`）。文件头注释照 `src/mock/hub-metrics.ts` 的写法（标「示意数据」、说明形状与可空项、纯类型导入）。
8. 新建 `desktop/web/tests/api-hub-reports.test.ts`：live 分支（记下路径 `/api/v1/hub/reports`、查询 `{ task: 'T072' }` / `{ task: 'T072', stage: 'T072-6-gate-post' }`、时限 30、信封原样透传）+ 桩分支五态（data / empty / error / loading / live）+ 深拷贝。
9. 运行 Validation commands 里与改动相关的检查（V01–V04；G01、R01 由内核在候选树上跑），记录命令与结果。
10. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01/S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步 V01–V04 结构性必红。装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。
<!-- G01 在基线树上应当失败（目标还不存在），这是它「基线应失败」的含义；候选树上必须退出 0 并输出「\d+ passed」。基线检查记录由内核提供，执行端不重跑整套门禁。 -->

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-reports-routes.test.ts packages/ui/test/hub-reports-real.test.ts packages/ui/test/pending-reads.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- V03（必要）：`npm test -- tests/api-hub-reports.test.ts --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V04（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t099_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py tests/test_gate_t097_baseline.py -q` · cwd：仓库根 · 超时：5760s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：第 29 条只读路由的行为成立：argv 逐字是 `config hub reports --task=<T> [--stage=<S>] --json`，三类 400 在起子进程之前就回、退出 2 回 404 带内核原话、退出 0 走投影与白名单、坏 JSON 回 500；证据：V01、G01；目的：材料页签要拿到主任务的基准测试与各阶段报告，这条路由拿不到就什么都没有。
- D02：`HUB_REPORTS_ALLOW` 恰 52 条叶子路径、投影只留 `hub-reports.v1` 的键（键表写法，键是带引号的字符串字面量）、报告正文走 redactSecrets 而不被整段遮掉；其中 `coordinator.stage` 是主任务号、走 `allowHubTaskId`（既有校验器），`stages[]` 的 `stage` 仍走 `allowHubStageName`；证据：V01、G01；目的：材料页签只显示材料本身，多出来的键与像凭据的片段不能带进界面。
- D03：前端 `getHubReports` 与**八个类型**、`.ts` 夹具具备五态、live 分支的路径/查询/时限正确；证据：V03、V04；目的：界面那一片直接用这一层的类型与读函数，不必自己拼信封。
- D04：`PENDING_READ_COMMAND_PATHS` 只挪走 `config hub reports`，`integrate` 留着；证据：V01；目的：待接名单是内核与服务是否接上的账，接了要挪走。
- D05：六份旧门禁照实推一代（条数记号 28→29、时限尾串 8 值→9 值、**时限窗口 8 位→9 位**、**t080 的 `NEXT_ROUTE` 推到 `api.hub.reports.get`**），只推必需项、不放宽、不删检查、不撤互钉，R01 绿；证据：R01 与合同末尾的 gate_compat 对照；目的：旧门禁继续钉住同一件事，不被悄悄放宽。
- D06：所有修改都在允许集合内；证据：scope（调度器生成的范围报告）。
- D07：没有删除、跳过或弱化既有测试；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符。
- 必须修改允许范围之外的文件才能继续（包括 R01 红在六份点名门禁之外的门禁文件上——停下报告，不去改那份门禁）。
- 「兼容性」一节（或 gate_compat 对照）列的某条「原值」在执行树里根本找不到（说明执行树不是本基线的形状）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（本 task-id 累计上限：已用掉 2 次；本版至少留 2 次 attempt）
- max_wall_seconds_per_attempt: 1800
- max_wall_seconds_total: 5400（本 task-id 累计上限：已用掉 1087 秒；≥2 倍单次时限）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：读文件与核对基线 300 秒、实现（服务 + 白名单 + 投影 + 包内用例）900 秒、推一代六份门禁 500 秒、前端数据层与夹具 300 秒、必要检查 600 秒、最终报告 200 秒；总计约 2800 秒，不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；改旧门禁只按「兼容性」一节逐字推一代。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t042_baseline.py", "test": "test_s01_service_route", "old": "# 条数注释：三处 28 条；「api.hub.roles.get 是第 20 条」原文保留；登记表说明里补 Quizs 一句", "new": "# 条数注释：三处 29 条；「api.hub.roles.get 是第 20 条」原文保留；登记表说明里补 Quizs 一句"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_s01_service_route", "old": "    if len(re.findall(r\"28\\s*条\", text)) < 3:", "new": "    if len(re.findall(r\"29\\s*条\", text)) < 3:"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_s01_service_route", "old": "        problems.append(\"readroutes.ts 的条数注释应有三处改成 28 条（文件头、readRoutes() 说明、登记表说明）\")", "new": "        problems.append(\"readroutes.ts 的条数注释应有三处改成 29 条（文件头、readRoutes() 说明、登记表说明）\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "        if len(values) >= 8:", "new": "        if len(values) >= 9:"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-8] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):", "new": "            if values[-9] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的倒数第八个值应是 60（providers），实际 {values[-8]}\")", "new": "                problems.append(f\"时限数组的倒数第九个值应是 60（providers），实际 {values[-9]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-7] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):", "new": "            if values[-8] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的倒数第七个值应是 150（live），实际 {values[-7]}\")", "new": "                problems.append(f\"时限数组的倒数第八个值应是 150（live），实际 {values[-8]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):", "new": "            if values[-7] not in (\"30\", \"DEFAULT_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的倒数第六个值应是 30（hub status），实际 {values[-6]}\")", "new": "                problems.append(f\"时限数组的倒数第七个值应是 30（hub status），实际 {values[-7]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):", "new": "            if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的倒数第五个值应是 30（hub letters），实际 {values[-5]}\")", "new": "                problems.append(f\"时限数组的倒数第六个值应是 30（hub letters），实际 {values[-6]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):", "new": "            if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的倒数第四个值应是 30（plugins verify），实际 {values[-4]}\")", "new": "                problems.append(f\"时限数组的倒数第五个值应是 30（plugins verify），实际 {values[-5]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):", "new": "            if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的倒数第三个值应是 30（hub inbox），实际 {values[-3]}\")", "new": "                problems.append(f\"时限数组的倒数第四个值应是 30（hub inbox），实际 {values[-4]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):", "new": "            if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的倒数第二个值应是 30（hub metrics），实际 {values[-2]}\")", "new": "                problems.append(f\"时限数组的倒数第三个值应是 30（hub metrics），实际 {values[-3]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "            if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):", "new": "            if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "                problems.append(f\"时限数组的最后一个值应是 30（hub turns），实际 {values[-1]}\")", "new": "                problems.append(f\"时限数组的倒数第二个值应是 30（hub turns），实际 {values[-2]}\")"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "", "new": "            if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):"}
{"file": "tests/test_gate_t042_baseline.py", "test": "test_static_locked_kernel_runner", "old": "", "new": "                problems.append(f\"时限数组的最后一个值应是 30（hub reports），实际 {values[-1]}\")"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s01_service_route", "old": "    if text.count(\"28 条\") < 3:", "new": "    if text.count(\"29 条\") < 3:"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s01_service_route", "old": "        problems.append(f\"「28 条」应出现至少三处（文件头、readRoutes() 说明、登记表说明），实际 {text.count('28 条')}\")", "new": "        problems.append(f\"「29 条」应出现至少三处（文件头、readRoutes() 说明、登记表说明），实际 {text.count('29 条')}\")"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    if t042.count(\"28 条\") < 2:", "new": "    if t042.count(\"29 条\") < 2:"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "        problems.append(\"t042 的条数注释 27 应改 28（仍要求三处）\")", "new": "        problems.append(\"t042 的条数注释 28 应改 29（仍要求三处）\")"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    if '\"api.hub.status.get\": \"/api/v1/hub/status\"' not in routes_auth or \"toBe(28)\" not in routes_auth or \"toBe(27)\" in routes_auth:", "new": "    if '\"api.hub.status.get\": \"/api/v1/hub/status\"' not in routes_auth or \"toBe(29)\" not in routes_auth or \"toBe(28)\" in routes_auth:"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    if \"api.hub.status.get\" not in runner or \"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner:", "new": "    if \"api.hub.status.get\" not in runner or \"60, 150, 30, 30, 30, 30, 30, 30, 30]\" not in runner:"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    if \"toHaveLength(28)\" not in argv or \"toHaveLength(27)\" in argv:", "new": "    if \"toHaveLength(29)\" not in argv or \"toHaveLength(28)\" in argv:"}
{"file": "tests/test_gate_t072_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "        problems.append(\"argv-templates.test.ts 的 toHaveLength 应改 27\")", "new": "        problems.append(\"argv-templates.test.ts 的 toHaveLength 应改 28\")"}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    for piece in ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',", "new": "    for piece in ('text.count(\"29 条\") < 3', 't042.count(\"29 条\") < 2', '\"toBe(29)\" not in routes_auth',"}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "                  '\"toBe(27)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(28)\" not in argv',", "new": "                  '\"toBe(28)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(29)\" not in argv',"}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "                  '\"toHaveLength(27)\" in argv'):", "new": "                  '\"toHaveLength(28)\" in argv'):"}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    for old in ('text.count(\"27 条\") < 3', 't042.count(\"27 条\") < 2', '\"toBe(27)\" not in routes_auth',", "new": "    for old in ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',"}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "                '\"toBe(26)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(27)\" not in argv',", "new": "                '\"toBe(27)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(28)\" not in argv',"}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "                '\"toHaveLength(26)\" in argv'):", "new": "                '\"toHaveLength(27)\" in argv'):"}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    for piece in ('r\"28\\\\s*条\"', \"len(values) >= 8:\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\",", "new": "    for piece in ('r\"29\\\\s*条\"', \"len(values) >= 9:\", \"values[-9]\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\","}
{"file": "tests/test_gate_t073_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    for old in ('r\"27\\\\s*条\"', \"len(values) >= 7:\", \"三处 27 条\", \"三处改成 27 条\"):", "new": "    for old in ('r\"28\\\\s*条\"', \"len(values) >= 8:\", \"三处 28 条\", \"三处改成 28 条\"):"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "README_ROW_OLD = \"27 条读路由的表\"", "new": "README_ROW_OLD = \"28 条读路由的表\""}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "README_ROW_NEW = \"28 条读路由的表\"", "new": "README_ROW_NEW = \"29 条读路由的表\""}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "T042_COUNT_NEW = r'r\"28\\s*条\"'", "new": "T042_COUNT_NEW = r'r\"29\\s*条\"'"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "T042_COUNT_OLD = r'r\"27\\s*条\"'", "new": "T042_COUNT_OLD = r'r\"28\\s*条\"'"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "T073_COUNT_NEW = (r'r\"28\\\\s*条\"', r'r\"28\\s*条\"')", "new": "T073_COUNT_NEW = (r'r\"29\\\\s*条\"', r'r\"29\\s*条\"')"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "T073_COUNT_OLD = (r'r\"27\\\\s*条\"', r'r\"27\\s*条\"')", "new": "T073_COUNT_OLD = (r'r\"28\\\\s*条\"', r'r\"28\\s*条\"')"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-8] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):', \"倒数第八个值应是 60（providers），实际 {values[-8]}\"),", "new": "    ('if values[-9] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):', \"倒数第九个值应是 60（providers），实际 {values[-9]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-7] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):', \"倒数第七个值应是 150（live），实际 {values[-7]}\"),", "new": "    ('if values[-8] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):', \"倒数第八个值应是 150（live），实际 {values[-8]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第六个值应是 30（hub status），实际 {values[-6]}\"),", "new": "    ('if values[-7] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第七个值应是 30（hub status），实际 {values[-7]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第五个值应是 30（hub letters），实际 {values[-5]}\"),", "new": "    ('if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第六个值应是 30（hub letters），实际 {values[-6]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第四个值应是 30（plugins verify），实际 {values[-4]}\"),", "new": "    ('if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第五个值应是 30（plugins verify），实际 {values[-5]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第三个值应是 30（hub inbox），实际 {values[-3]}\"),", "new": "    ('if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第四个值应是 30（hub inbox），实际 {values[-4]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第二个值应是 30（hub metrics），实际 {values[-2]}\"),", "new": "    ('if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第三个值应是 30（hub metrics），实际 {values[-3]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "    ('if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"最后一个值应是 30（hub turns），实际 {values[-1]}\"),", "new": "    ('if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第二个值应是 30（hub turns），实际 {values[-2]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "（模块级）", "old": "", "new": "    ('if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"最后一个值应是 30（hub reports），实际 {values[-1]}\"),"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s01_service_route", "old": "    if text.count(\"28 条\") < 3:", "new": "    if text.count(\"29 条\") < 3:"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s01_service_route", "old": "        problems.append(\"readroutes.ts 的三处条数注释应写「28 条」\")", "new": "        problems.append(\"readroutes.ts 的三处条数注释应写「29 条」\")"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "    marks_new = ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',", "new": "    marks_new = ('text.count(\"29 条\") < 3', 't042.count(\"29 条\") < 2', '\"toBe(29)\" not in routes_auth',"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "                 '\"toHaveLength(28)\" not in argv', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner')", "new": "                 '\"toHaveLength(29)\" not in argv', '\"60, 150, 30, 30, 30, 30, 30, 30, 30]\" not in runner')"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "    marks_old = ('text.count(\"27 条\") < 3', 't042.count(\"27 条\") < 2', '\"toBe(27)\" not in routes_auth',", "new": "    marks_old = ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "                 '\"toHaveLength(27)\" not in argv', '\"toHaveLength(26)\" in argv')", "new": "                 '\"toHaveLength(28)\" not in argv', '\"toHaveLength(27)\" in argv')"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "    marks_27_in = ('\"toBe(27)\" in routes_auth', '\"toHaveLength(27)\" in argv')", "new": "    marks_28_in = ('\"toBe(28)\" in routes_auth', '\"toHaveLength(28)\" in argv')"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "    for piece in marks_new + marks_27_in:", "new": "    for piece in marks_new + marks_28_in:"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "        problems.append(\"t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\\\"28\\\\\\s*条\\\"\")", "new": "        problems.append(\"t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\\\"29\\\\\\s*条\\\"\")"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "            or \"toBe(27)\" in routes_auth):", "new": "            or \"toBe(28)\" in routes_auth):"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "    if \"toHaveLength(28)\" not in argv or \"toHaveLength(27)\" in argv:", "new": "    if \"toHaveLength(29)\" not in argv or \"toHaveLength(28)\" in argv:"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "    for piece in (T042_COUNT_NEW, \"len(values) >= 8:\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\",", "new": "    for piece in (T042_COUNT_NEW, \"len(values) >= 9:\", \"values[-9]\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\","}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "                  \"values[-1]\", \"三处改成 28 条\"):", "new": "                  \"values[-1]\", \"三处改成 29 条\"):"}
{"file": "tests/test_gate_t076_baseline.py", "test": "test_s10_old_assertions_rewritten", "old": "    for old in (T042_COUNT_OLD, \"len(values) >= 7:\", \"三处改成 27 条\"):", "new": "    for old in (T042_COUNT_OLD, \"len(values) >= 8:\", \"三处改成 28 条\"):"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "OLD_COUNT_NOTES = (\"// 27 条只读数据路由\", \"建 27 条读路由\", \"27 条读路由的登记表\")", "new": "OLD_COUNT_NOTES = (\"// 28 条只读数据路由\", \"建 28 条读路由\", \"28 条读路由的登记表\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "NEW_COUNT_NOTES = (\"28 条只读数据路由\", \"建 28 条读路由\", \"28 条读路由的登记表\")", "new": "NEW_COUNT_NOTES = (\"29 条只读数据路由\", \"建 29 条读路由\", \"29 条读路由的登记表\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T042_COUNT_NEW = r'r\"28\\s*条\"'", "new": "T042_COUNT_NEW = r'r\"29\\s*条\"'"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T042_COUNT_OLD = r'r\"27\\s*条\"'", "new": "T042_COUNT_OLD = r'r\"28\\s*条\"'"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T042_OLD = (T042_COUNT_OLD, \"len(values) >= 7:\", \"三处改成 27 条\")", "new": "T042_OLD = (T042_COUNT_OLD, \"len(values) >= 8:\", \"三处改成 28 条\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T042_WANT = (T042_COUNT_NEW, \"len(values) >= 8:\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\",", "new": "T042_WANT = (T042_COUNT_NEW, \"len(values) >= 9:\", \"values[-9]\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\","}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "             \"values[-1]\", \"三处改成 28 条\")", "new": "             \"values[-1]\", \"三处改成 29 条\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-8] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):', \"倒数第八个值应是 60（providers），实际 {values[-8]}\"),", "new": "    ('if values[-9] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):', \"倒数第九个值应是 60（providers），实际 {values[-9]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-7] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):', \"倒数第七个值应是 150（live），实际 {values[-7]}\"),", "new": "    ('if values[-8] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):', \"倒数第八个值应是 150（live），实际 {values[-8]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第六个值应是 30（hub status），实际 {values[-6]}\"),", "new": "    ('if values[-7] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第七个值应是 30（hub status），实际 {values[-7]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第五个值应是 30（hub letters），实际 {values[-5]}\"),", "new": "    ('if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第六个值应是 30（hub letters），实际 {values[-6]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第四个值应是 30（plugins verify），实际 {values[-4]}\"),", "new": "    ('if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第五个值应是 30（plugins verify），实际 {values[-5]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第三个值应是 30（hub inbox），实际 {values[-3]}\"),", "new": "    ('if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第四个值应是 30（hub inbox），实际 {values[-4]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第二个值应是 30（hub metrics），实际 {values[-2]}\"),", "new": "    ('if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第三个值应是 30（hub metrics），实际 {values[-3]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "    ('if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"最后一个值应是 30（hub turns），实际 {values[-1]}\"),", "new": "    ('if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第二个值应是 30（hub turns），实际 {values[-2]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "", "new": "    ('if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"最后一个值应是 30（hub reports），实际 {values[-1]}\"),"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T073_COUNT_NEW = (r'r\"28\\\\s*条\"', r'r\"28\\s*条\"')", "new": "T073_COUNT_NEW = (r'r\"29\\\\s*条\"', r'r\"29\\s*条\"')"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T073_COUNT_OLD = (r'r\"27\\\\s*条\"', r'r\"27\\s*条\"')", "new": "T073_COUNT_OLD = (r'r\"28\\\\s*条\"', r'r\"28\\s*条\"')"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T073_T042_WANT = (\"len(values) >= 8:\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\", \"values[-1]\")", "new": "T073_T042_WANT = (\"len(values) >= 9:\", \"values[-9]\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\", \"values[-1]\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T072_WANT = ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',", "new": "T072_WANT = ('text.count(\"29 条\") < 3', 't042.count(\"29 条\") < 2', '\"toBe(29)\" not in routes_auth',"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "             '\"toBe(27)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(28)\" not in argv',", "new": "             '\"toBe(28)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(29)\" not in argv',"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T072_OLD = ('text.count(\"27 条\") < 3', 't042.count(\"27 条\") < 2', '\"toBe(27)\" not in routes_auth',", "new": "T072_OLD = ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "            '\"toBe(26)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(27)\" not in argv',", "new": "            '\"toBe(27)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(28)\" not in argv',"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "                    \"条数 25 应改 26\", \"三处改成 27 条\")", "new": "                    \"条数 25 应改 26\", \"三处改成 28 条\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T076_WANT = (T076_T042_COUNT_NEW, T076_T042_COUNT_OLD, \"三处改成 28 条\",", "new": "T076_WANT = (T076_T042_COUNT_NEW, T076_T042_COUNT_OLD, \"三处改成 29 条\","}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "             \"marks_27_in\", \"应改成 28 条\", \"应写「28 条」\") + T072_WANT", "new": "             \"marks_28_in\", \"应改成 29 条\", \"应写「29 条」\") + T072_WANT"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T076_MARKS_OLD = ('text.count(\"27 条\") < 3', 't042.count(\"27 条\") < 2', '\"toBe(27)\" not in routes_auth',", "new": "T076_MARKS_OLD = ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "                  '\"toBe(26)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(27)\" not in argv',", "new": "                  '\"toBe(27)\" in routes_auth', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner', '\"toHaveLength(28)\" not in argv',"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "T076_OLD = (\"应改成 27 条\", \"应写「27 条」\", \"marks_26_in\", \"23 条读路由的表\")", "new": "T076_OLD = (\"应改成 28 条\", \"应写「28 条」\", \"marks_27_in\", \"23 条读路由的表\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "RUNNER_TAIL_NEW = '\"60, 150, 30, 30, 30, 30, 30, 30]\"'", "new": "RUNNER_TAIL_NEW = '\"60, 150, 30, 30, 30, 30, 30, 30, 30]\"'"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "RUNNER_TAIL_OLD = '\"60, 150, 30, 30, 30, 30, 30]\"'", "new": "RUNNER_TAIL_OLD = '\"60, 150, 30, 30, 30, 30, 30, 30]\"'"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s01_service_route", "old": "            problems.append(f\"readroutes.ts 的「{old}」应改成 28 条\")", "new": "            problems.append(f\"readroutes.ts 的「{old}」应改成 29 条\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s01_service_route", "old": "            problems.append(f\"readroutes.ts 应写「{new}」（条数 27 改 28）\")", "new": "            problems.append(f\"readroutes.ts 应写「{new}」（条数 28 改 29）\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "            problems.append(\"t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\\\"28\\\\\\\\s*条\\\"\")", "new": "            problems.append(\"t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\\\"29\\\\\\\\s*条\\\"\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    groups = {name: set(_literal_tuple(t076, name)) for name in (\"marks_new\", \"marks_27_in\", \"marks_old\")}", "new": "    groups = {name: set(_literal_tuple(t076, name)) for name in (\"marks_new\", \"marks_28_in\", \"marks_old\")}"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "        problems.append(\"t076 S10 的 marks_new 应换成 28 系五条，marks_26_in 应改名 marks_27_in 并换成 27 系两条\")", "new": "        problems.append(\"t076 S10 的 marks_new 应换成 29 系五条，marks_27_in 应改名 marks_28_in 并换成 28 系两条\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "        problems.append(\"t076 S10 的 marks_old 应换成 27 系七条，缺：\")", "new": "        problems.append(\"t076 S10 的 marks_old 应换成 28 系七条，缺：\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "            problems.append(f\"t076 的 {name} 应换成 {'28' if wanted else '27'} 系，与 t073 S11 对 t042 的条数记号（应含清单）\")", "new": "            problems.append(f\"t076 的 {name} 应换成 {'29' if wanted else '28'} 系，与 t073 S11 对 t042 的条数记号（应含清单）\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    if ROUTES_AUTH_ROW_WANT not in routes_auth or \"toBe(28)\" not in routes_auth or \"toBe(27)\" in routes_auth:", "new": "    if ROUTES_AUTH_ROW_WANT not in routes_auth or \"toBe(29)\" not in routes_auth or \"toBe(28)\" in routes_auth:"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "        problems.append(\"routes-auth.test.ts 的示例表应加一行 api.hub.inbox.get，条数 27 应改 28\")", "new": "        problems.append(\"routes-auth.test.ts 的示例表应加一行 api.hub.inbox.get，条数 28 应改 29\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    if \"toHaveLength(28)\" not in argv or \"toHaveLength(27)\" in argv:", "new": "    if \"toHaveLength(29)\" not in argv or \"toHaveLength(28)\" in argv:"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "        problems.append(\"argv-templates.test.ts 的 toHaveLength 应改 28\")", "new": "        problems.append(\"argv-templates.test.ts 的 toHaveLength 应改 29\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "test_s11_old_assertions_rewritten", "old": "    for piece in T076_WANT + (\"len(values) >= 7:\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\",", "new": "    for piece in T076_WANT + (\"len(values) >= 8:\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\","}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "NEXT_ROUTE = \"api.hub.turns.get\"", "new": "NEXT_ROUTE = \"api.hub.reports.get\""}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-8] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):', \"倒数第八个值应是 60（providers），实际 {values[-8]}\"),", "new": "    ('if values[-9] not in (\"60\", \"QUIZS_PROVIDERS_TIMEOUT\"):', \"倒数第九个值应是 60（providers），实际 {values[-9]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-7] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):', \"倒数第七个值应是 150（live），实际 {values[-7]}\"),", "new": "    ('if values[-8] not in (\"150\", \"QUIZS_LIVE_TIMEOUT\"):', \"倒数第八个值应是 150（live），实际 {values[-8]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第六个值应是 30（hub status），实际 {values[-6]}\"),", "new": "    ('if values[-7] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第七个值应是 30（hub status），实际 {values[-7]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第五个值应是 30（hub letters），实际 {values[-5]}\"),", "new": "    ('if values[-6] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第六个值应是 30（hub letters），实际 {values[-6]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第四个值应是 30（plugins verify），实际 {values[-4]}\"),", "new": "    ('if values[-5] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第五个值应是 30（plugins verify），实际 {values[-5]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第三个值应是 30（hub inbox），实际 {values[-3]}\"),", "new": "    ('if values[-4] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第四个值应是 30（hub inbox），实际 {values[-4]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第二个值应是 30（hub metrics），实际 {values[-2]}\"),", "new": "    ('if values[-3] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第三个值应是 30（hub metrics），实际 {values[-3]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "    ('if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"最后一个值应是 30（hub turns），实际 {values[-1]}\"),", "new": "    ('if values[-2] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"倒数第二个值应是 30（hub turns），实际 {values[-2]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "", "new": "    ('if values[-1] not in (\"30\", \"DEFAULT_TIMEOUT\"):', \"最后一个值应是 30（hub reports），实际 {values[-1]}\"),"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T042_WANT = (\"len(values) >= 8:\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\",", "new": "T042_WANT = (\"len(values) >= 9:\", \"values[-9]\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\","}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "             \"values[-1]\", \"三处改成 28 条\")", "new": "             \"values[-1]\", \"三处改成 29 条\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T042_OLD = (\"len(values) >= 7:\", \"三处改成 27 条\", \"最后一个值应是 30（hub metrics）\")", "new": "T042_OLD = (\"len(values) >= 8:\", \"三处改成 28 条\", \"最后一个值应是 30（hub turns）\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "MARKS_28 = ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',", "new": "MARKS_29 = ('text.count(\"29 条\") < 3', 't042.count(\"29 条\") < 2', '\"toBe(29)\" not in routes_auth',"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "            '\"toHaveLength(28)\" not in argv', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner')", "new": "            '\"toHaveLength(29)\" not in argv', '\"60, 150, 30, 30, 30, 30, 30, 30, 30]\" not in runner')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "MARKS_28_IN = ('\"toBe(27)\" in routes_auth', '\"toHaveLength(27)\" in argv')", "new": "MARKS_29_IN = ('\"toBe(28)\" in routes_auth', '\"toHaveLength(28)\" in argv')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "MARKS_27 = ('text.count(\"27 条\") < 3', 't042.count(\"27 条\") < 2', '\"toBe(27)\" not in routes_auth',", "new": "MARKS_28 = ('text.count(\"28 条\") < 3', 't042.count(\"28 条\") < 2', '\"toBe(28)\" not in routes_auth',"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "            '\"toHaveLength(27)\" not in argv', '\"60, 150, 30, 30, 30, 30, 30]\" not in runner')", "new": "            '\"toHaveLength(28)\" not in argv', '\"60, 150, 30, 30, 30, 30, 30, 30]\" not in runner')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "MARKS_27_IN = ('\"toBe(26)\" in routes_auth', '\"toHaveLength(26)\" in argv')", "new": "MARKS_28_IN = ('\"toBe(27)\" in routes_auth', '\"toHaveLength(27)\" in argv')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T072_WANT = MARKS_28 + MARKS_28_IN + (\"条数注释 27 应改 28\", \"「28 条」应出现至少三处\")", "new": "T072_WANT = MARKS_29 + MARKS_29_IN + (\"条数注释 28 应改 29\", \"「29 条」应出现至少三处\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T072_OLD = MARKS_27 + MARKS_27_IN + (\"条数注释 26 应改 27\", \"「27 条」应出现至少三处\")", "new": "T072_OLD = MARKS_28 + MARKS_28_IN + (\"条数注释 27 应改 28\", \"「28 条」应出现至少三处\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_COUNT_NEW = (r'r\"28\\\\s*条\"', r'r\"28\\s*条\"')", "new": "T073_COUNT_NEW = (r'r\"29\\\\s*条\"', r'r\"29\\s*条\"')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_COUNT_OLD = (r'r\"27\\\\s*条\"', r'r\"27\\s*条\"')", "new": "T073_COUNT_OLD = (r'r\"28\\\\s*条\"', r'r\"28\\s*条\"')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_WANT = (\"len(values) >= 8:\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\", \"values[-1]\")", "new": "T073_WANT = (\"len(values) >= 9:\", \"values[-9]\", \"values[-8]\", \"values[-7]\", \"values[-6]\", \"values[-5]\", \"values[-4]\", \"values[-3]\", \"values[-2]\", \"values[-1]\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_OLD = (\"len(values) >= 7:\",)", "new": "T073_OLD = (\"len(values) >= 8:\",)"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T076_WANT = (\"应改成 28 条\", \"应写「28 条」\")", "new": "T076_WANT = (\"应改成 29 条\", \"应写「29 条」\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T076_OLD = (\"应改成 27 条\", \"应写「27 条」\", \"marks_26_in\", \"23 条读路由的表\")", "new": "T076_OLD = (\"应改成 28 条\", \"应写「28 条」\", \"marks_27_in\", \"23 条读路由的表\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T079_OLD_NOTES = (\"// 27 条只读数据路由\", \"建 27 条读路由\", \"27 条读路由的登记表\")", "new": "T079_OLD_NOTES = (\"// 28 条只读数据路由\", \"建 28 条读路由\", \"28 条读路由的登记表\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T079_NEW_NOTES = (\"28 条只读数据路由\", \"建 28 条读路由\", \"28 条读路由的登记表\")", "new": "T079_NEW_NOTES = (\"29 条只读数据路由\", \"建 29 条读路由\", \"29 条读路由的登记表\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "                    \"条数 25 应改 26\", \"三处改成 27 条\")", "new": "                    \"条数 25 应改 26\", \"三处改成 28 条\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_FORBID_COUNT_NEW = (r'r\"27\\\\s*条\"', r'r\"27\\s*条\"')", "new": "T073_FORBID_COUNT_NEW = (r'r\"28\\\\s*条\"', r'r\"28\\s*条\"')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_FORBID_COUNT_OLD = (r'r\"26\\\\s*条\"', r'r\"26\\s*条\"')", "new": "T073_FORBID_COUNT_OLD = (r'r\"27\\\\s*条\"', r'r\"27\\s*条\"')"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_T042_FORBID_WANT = (\"len(values) >= 7:\", \"三处 27 条\", \"三处改成 27 条\")", "new": "T073_T042_FORBID_WANT = (\"len(values) >= 8:\", \"三处 28 条\", \"三处改成 28 条\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T073_T042_FORBID_OLD = (\"len(values) >= 6:\", \"三处 26 条\", \"三处改成 26 条\")", "new": "T073_T042_FORBID_OLD = (\"len(values) >= 7:\", \"三处 27 条\", \"三处改成 27 条\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T079_GROUPS_NEW = '(\"marks_new\", \"marks_27_in\", \"marks_old\")'", "new": "T079_GROUPS_NEW = '(\"marks_new\", \"marks_28_in\", \"marks_old\")'"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T079_GROUPS_OLD = '(\"marks_new\", \"marks_26_in\", \"marks_old\")'", "new": "T079_GROUPS_OLD = '(\"marks_new\", \"marks_27_in\", \"marks_old\")'"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s01_service_route", "old": "    旧说法不在了、「28 条」的三个说法应在；第 20、24、25、26 条的说明原文保留，hub inbox 那句之后补上第 27 条那句（逐字）。", "new": "    旧说法不在了、「29 条」的三个说法应在；第 20、24、25、26 条的说明原文保留，hub inbox 那句之后补上第 27 条那句（逐字）。"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s01_service_route", "old": "            problems.append(f\"readroutes.ts 的「{old}」应改成 28 条\")", "new": "            problems.append(f\"readroutes.ts 的「{old}」应改成 29 条\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s01_service_route", "old": "            problems.append(f\"readroutes.ts 应写「{new}」（条数 27 改 28）\")", "new": "            problems.append(f\"readroutes.ts 应写「{new}」（条数 28 改 29）\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "    if \"toBe(28)\" not in routes_auth or \"toBe(27)\" in routes_auth:", "new": "    if \"toBe(29)\" not in routes_auth or \"toBe(28)\" in routes_auth:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "            problems.append(f\"routes-auth.test.ts 的「{old}」应改成「28 条读路由」\")", "new": "            problems.append(f\"routes-auth.test.ts 的「{old}」应改成「29 条读路由」\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "    if \"28 条读路由\" not in routes_auth:", "new": "    if \"29 条读路由\" not in routes_auth:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "        problems.append(\"routes-auth.test.ts 应写「28 条读路由」\")", "new": "        problems.append(\"routes-auth.test.ts 应写「29 条读路由」\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "    if \"27 条\" in runner or \"28 条\" not in runner:", "new": "    if \"28 条\" in runner or \"29 条\" not in runner:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "        problems.append(\"kernel-runner.test.ts 说「27 条」的三处应改成「28 条」\")", "new": "        problems.append(\"kernel-runner.test.ts 说「28 条」的三处应改成「29 条」\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "    if \"toHaveLength(28)\" not in argv or \"toHaveLength(27)\" in argv:", "new": "    if \"toHaveLength(29)\" not in argv or \"toHaveLength(28)\" in argv:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "    if \"27 条\" in argv or \"28 条\" not in argv:", "new": "    if \"28 条\" in argv or \"29 条\" not in argv:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "        problems.append(\"argv-templates.test.ts 说「27 条」的三处应改成「28 条」\")", "new": "        problems.append(\"argv-templates.test.ts 说「28 条」的三处应改成「29 条」\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "    if \"28 条读路由的表\" not in readroutes_row or \"27 条读路由的表\" in readroutes_row:", "new": "    if \"29 条读路由的表\" not in readroutes_row or \"28 条读路由的表\" in readroutes_row:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s03_package_tests_and_readme", "old": "        problems.append(\"README 结构表 src/readroutes.ts 那一行的「27 条读路由的表」应改成「28 条读路由的表」\")", "new": "        problems.append(\"README 结构表 src/readroutes.ts 那一行的「28 条读路由的表」应改成「29 条读路由的表」\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    for piece in (\"27 条读路由的表\", \"28 条读路由的表\", \"marks_27_in\") + T076_WANT:", "new": "    for piece in (\"28 条读路由的表\", \"29 条读路由的表\", \"marks_28_in\") + T076_WANT:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "        for piece in MARKS_28 + MARKS_28_IN:", "new": "        for piece in MARKS_29 + MARKS_29_IN:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    for piece in MARKS_27 + MARKS_27_IN:", "new": "    for piece in MARKS_28 + MARKS_28_IN:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    groups = {name: set(_literal_tuple(t076, name)) for name in (\"marks_new\", \"marks_27_in\", \"marks_old\")}", "new": "    groups = {name: set(_literal_tuple(t076, name)) for name in (\"marks_new\", \"marks_28_in\", \"marks_old\")}"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    if not set(MARKS_28) <= groups[\"marks_new\"]:", "new": "    if not set(MARKS_29) <= groups[\"marks_new\"]:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "        problems.append(\"t076 S10 的 marks_new 应换成 28 系五条，缺：\" + \"、\".join(sorted(set(MARKS_28) - groups[\"marks_new\"])))", "new": "        problems.append(\"t076 S10 的 marks_new 应换成 29 系五条，缺：\" + \"、\".join(sorted(set(MARKS_29) - groups[\"marks_new\"])))"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    if not set(MARKS_28_IN) <= groups[\"marks_27_in\"]:", "new": "    if not set(MARKS_29_IN) <= groups[\"marks_28_in\"]:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "        problems.append(\"t076 S10 的 marks_26_in 应改名 marks_27_in 并换成「in」两条（toBe(27) in routes_auth、toHaveLength(27) in argv）\")", "new": "        problems.append(\"t076 S10 的 marks_27_in 应改名 marks_28_in 并换成「in」两条（toBe(28) in routes_auth、toHaveLength(28) in argv）\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    if not set(MARKS_27 + MARKS_27_IN) <= groups[\"marks_old\"]:", "new": "    if not set(MARKS_28 + MARKS_28_IN) <= groups[\"marks_old\"]:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "        problems.append(\"t076 S10 的 marks_old 应换成 27 系七条，缺：\" + \"、\".join(sorted(set(MARKS_27 + MARKS_27_IN) - groups[\"marks_old\"])))", "new": "        problems.append(\"t076 S10 的 marks_old 应换成 28 系七条，缺：\" + \"、\".join(sorted(set(MARKS_28 + MARKS_28_IN) - groups[\"marks_old\"])))"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    t079_want = (T079_GROUPS_NEW, 'groups[\"marks_27_in\"]', \"三处「27 条」的旧说法不在了\",", "new": "    t079_want = (T079_GROUPS_NEW, 'groups[\"marks_28_in\"]', \"三处「28 条」的旧说法不在了\","}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "                 \"len(values) >= 8:\", \"三处改成 28 条\", \"应改成 28 条\", \"应写「28 条」\", RUNNER_TAIL_NEW, RUNNER_TAIL_OLD)", "new": "                 \"len(values) >= 9:\", \"三处改成 29 条\", \"应改成 29 条\", \"应写「29 条」\", RUNNER_TAIL_NEW, RUNNER_TAIL_OLD)"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    t079_want += MARKS_28 + MARKS_28_IN + T073_COUNT_NEW + T079_S01_WANT + T079_S01_KEEP", "new": "    t079_want += MARKS_29 + MARKS_29_IN + T073_COUNT_NEW + T079_S01_WANT + T079_S01_KEEP"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "                \"最后一个值应是 30（hub metrics）\", \"len(values) >= 6:\", \"三处改成 25 条\", \"应改成 26 条\", \"应写「26 条」\")", "new": "                \"最后一个值应是 30（hub turns）\", \"len(values) >= 7:\", \"三处改成 25 条\", \"应改成 26 条\", \"应写「26 条」\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "    if '\"marks_27_in\"' not in t076_want or '\"marks_26_in\"' in t076_want:", "new": "    if '\"marks_28_in\"' not in t076_want or '\"marks_27_in\"' in t076_want:"}
{"file": "tests/test_gate_t080_baseline.py", "test": "test_s04_old_gates_pushed", "old": "        problems.append(\"t079 的 T076_WANT 里的 marks_26_in 应改名 marks_27_in\")", "new": "        problems.append(\"t079 的 T076_WANT 里的 marks_27_in 应改名 marks_28_in\")"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "RUNNER_TAIL_NEW = '\"60, 150, 30, 30, 30, 30, 30, 30]\"'", "new": "RUNNER_TAIL_NEW = '\"60, 150, 30, 30, 30, 30, 30, 30, 30]\"'"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "RUNNER_TAIL_OLD = '\"60, 150, 30, 30, 30, 30, 30]\"'", "new": "RUNNER_TAIL_OLD = '\"60, 150, 30, 30, 30, 30, 30, 30]\"'"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T042_COUNT_NEW = r'r\"28\\s*条\"'", "new": "T042_COUNT_NEW = r'r\"29\\s*条\"'"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "T042_COUNT_OLD = r'r\"27\\s*条\"'", "new": "T042_COUNT_OLD = r'r\"28\\s*条\"'"}
{"file": "tests/test_gate_t080_baseline.py", "test": "（模块级）", "old": "\"条数 25 应改 26\", \"三处改成 27 条\")", "new": "\"条数 25 应改 26\", \"三处改成 28 条\")"}
{"file": "tests/test_gate_t079_baseline.py", "test": "（模块级）", "old": "（badParam）在路由项的 handle 里（文本次序不钉）；--unread 不并进 READ_ROUTE_ARGV；import 里带 HUB_INBOX_ALLOW；三处「27 条」的旧说法不在了，", "new": "（badParam）在路由项的 handle 里（文本次序不钉）；--unread 不并进 READ_ROUTE_ARGV；import 里带 HUB_INBOX_ALLOW；三处「28 条」的旧说法不在了，"}
```

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261204T045011236853Z-owner-98d7e5：

> 摘要: 站主决定：四条照下面办，先改合同并做门禁热修补，再跑执行端；attempt 上限站主已追加到 4（补回断网白占的 a001），上游改完后还剩 2 次。
>
> 1）coordinator.stage 这一叶改成 `allowHubTaskId`。协调人目录是 `.agent/mailbox/tasks/<T>/`，第 240 轮内核给的 stage 就是主任务号。stages[*].stage 照旧用 allowHubStageName。D01 的“与 config hub reports --json 逐字段相等”不改。合同端返工出 v4，carry attempt-002。
>
> 2）确认 S02 是门禁转写错。站主核过 oracle v2 第 114–115 行：`for _container in ("coordinator", "stages")` 给两者拼的都是 `[_container] + tail`，stages 是数组，应为 `["stages", "*"] + tail`。门禁热修补（-3-gate-pre 返工）只改两处：
>    - stages 的 22 条补上 `"*"`；
>    - coordinator.stage 的校验器跟着 1）改成 allowHubTaskId。
>    52 条的总数与其余期望不动。执行端不删 `"*"`。
>
> 3）同意顺序：合同 v4 → 门禁热修补 → 一审 → 执行端（接着 a002 的候选做）。
>
> 4）旧门禁不能超出合同改。按用户 12-01 的测试规则：
>    - 合同端在 v4 的兼容性一节与 gate_compat 里，逐条列出本片真正必需的旧门禁改动（文件、用例、原文 → 新文，只照实改）。以 a002 的 69 段为底，只留需求性的。
>    - 其余一律在下一次 attempt 里撤回，包括 t042 时限数组窗口那段。不放宽窗口、正则、上限、条数，不删检查。
>    - 新代码被旧门禁的锚窗口钉住时（例如 t019 的 PREVIEW_ALLOW 窗口多出 `state`），优先把新表挪出那个窗口，不改旧门禁。
>    - 一审与终审照这份清单核对。

## Rework（返工第 1 轮，内核追加）

- 基线 `56e9538fbb2af2c2c8c8e4a61f995f4ac8b8401d` 是 attempt-002 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V01：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    [2m      },[22m
    [2m    ],[22m
    [2m    "task": "T001",[22m
    [2m  }[22m
    
    [36m [2m❯[22m packages/ui/test/hub-reports-real.test.ts:[2m73:34[22m[39m
        [90m 71| [39m      [35mconst[39m shown [33m=[39m [35mawait[39m [34mresponse[39m([32m"T001"[39m[33m,[39m stage)[33m;[39m
        [90m 72| [39m      [34mexpect[39m(shown[33m.[39mstatus)[33m.[39m[34mtoBe[39m([34m200[39m)[33m;[39m
        [90m 73| [39m      [34mexpect[39m(shown[33m.[39mbody[[32m"data"[39m])[33m.[39m[34mtoEqual[39m([33mJSON[39m[33m.[39m[34mparse[39m(direct[33m.[39mstdout))[33m;[39m
        [90m   | [39m                                 [31m^[39m
        [90m 74| [39m      [35mif[39m (stage [33m!==[39m undefined) {
        [90m 75| [39m        [35mconst[39m data [33m=[39m shown[33m.[39mbody[[32m"data"[39m] [35mas[39m [33mRecord[39m[33m<[39mstring[33m,[39m unknown[33m>[39m[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m packages/ui/test/hub-reports-routes.test.ts[2m > [22mGET /api/v1/hub/reports 替身用例[2m > [22m退出 2 回 404 且保留内核消息；坏 JSON 零退出回 500
    [31m[1mAssertionError[22m: expected [ Array(1) ] to deeply equal [ Array(1) ][39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [2m  Array [[22m
    [32m-   "信箱里没有主任务 T094 的目录（tasks/T094 与它的九个阶段都不在）",[39m
    [31m+   "ERROR: 信箱里没有主任务 T094 的目录（tasks/T094 与它的九个阶段都不在）",[39m
    [2m  ][22m
    
    [36m [2m❯[22m packages/ui/test/hub-reports-routes.test.ts:[2m115:30[22m[39m
        [90m113| [39m    [34mexpect[39m(body[[32m"ok"[39m])[33m.[39m[34mtoBe[39m([35mfalse[39m)[33m;[39m
        [90m114| [39m    [34mexpect[39m(body[[32m"exit_code"[39m])[33m.[39m[34mtoBe[39m([34m2[39m)[33m;[39m
        [90m115| [39m    [34mexpect[39m(body[[32m"messages"[39m])[33m.[39m[34mtoEqual[39m([message])[33m;[39m
        [90m   | [39m                             [31m^[39m
        [90m116| [39m    process[33m.[39menv[[32m"FAKE_KERNEL_EXIT"[39m] [33m=[39m [32m"0"[39m[33m;[39m
        [90m117| [39m    process[33m.[39menv[[32m"FAKE_KERNEL_JSON"[39m] [33m=[39m [32m"not-json"[39m[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m4 passed[39m[22m[90m (6)[39m
    [2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m48 passed[39m[22m[90m (50)[39m
    [2m   Start at [22m 20:26:34
    [2m   Duration [22m 15.27s[2m (transform 537ms, setup 18ms, collect 1.34s, tests 29.32s, environment 1ms, prepare 402ms)[22m

- G01：退出码 1 ≠ 期望 0

            ),
            (
                [
                    'stages',
      +             '*',
                    'mutation',
                    'results',
                    '*',
                    'id',
                ],
                'allowNullableLabel',
            ),
            (
                [
                    'stages',
      +             '*',
                    'mutation',
                    'results',
                    '*',
                    'name',
                ],
                'allowNullableLabel',
            ),
            (
                [
                    'stages',
      +             '*',
                    'mutation',
                    'results',
                    '*',
                    'status',
                ],
                'allowNullableLabel',
            ),
        ]
    FAILED tests/test_gate_t099_baseline.py::test_s07_frontend_fixture_and_tests - AssertionError: 前端夹具与用例（S07）：
      - HUB_REPORTS_DATA 应含「truncated:true」（合同 Steps 7 点名的情形之一）
      - EMPTY_HUB_REPORTS 九个阶段都在（exists 都是假），缺阶段：['1-plan', '2-contract', '3-gate-pre', '3j-jev', '4-audit-pre', '5-exec', '6-gate-post', '6j-jev', '7-audit-post']
    assert not ['HUB_REPORTS_DATA 应含「truncated:true」（合同 Steps 7 点名的情形之一）', "EMPTY_HUB_REPORTS 九个阶段都在（exists 都是假），缺阶段：['1-plan', '2-contract', '3-gate-pre', '3j-jev', '4-audit-pre', '5-exec', '6-gate-post', '6j-jev', '7-audit-post']"]
    2 failed, 6 passed in 0.24s

- R01：退出码 1 ≠ 期望 0

      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-8] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):，消息「倒数第八个值应是 60（providers），实际 {values[-8]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-7] not in ("150", "QUIZS_LIVE_TIMEOUT"):，消息「倒数第七个值应是 150（live），实际 {values[-7]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-6] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第六个值应是 30（hub status），实际 {values[-6]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-5] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第五个值应是 30（hub letters），实际 {values[-5]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-4] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第四个值应是 30（plugins verify），实际 {values[-4]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-3] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第三个值应是 30（hub inbox），实际 {values[-3]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-2] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第二个值应是 30（hub metrics），实际 {values[-2]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-1] not in ("30", "DEFAULT_TIMEOUT"):，消息「最后一个值应是 30（hub turns），实际 {values[-1]}」
      - routes-auth.test.ts 的示例表应加一行 api.hub.inbox.get，条数 27 应改 28
      - argv-templates.test.ts 的 toHaveLength 应改 28
    assert not ['t042 应含「len(values) >= 8:」', 't042 应含「三处改成 28 条」', 't042 的时限数组应按合同钉死的替换块改：if values[-8] not in ("60", "QUIZS_PROVIDE...42 的时限数组应按合同钉死的替换块改：if values[-5] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第五个值应是 30（hub letters），实际 {values[-5]}」', ...]
    FAILED tests/test_gate_t080_baseline.py::test_s04_old_gates_pushed - AssertionError: 旧断言（S04）：
      - t042 应含「r"28\s*条"」
      - t042 应含「len(values) >= 8:」
      - t042 应含「三处改成 28 条」
      - t042 的时限数组应有条件「if values[-8] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):」
      - t042 的时限数组应有条件「if values[-7] not in ("150", "QUIZS_LIVE_TIMEOUT"):」
      - t042 的「if values[-6] not in ("30", "DEFAULT_TIMEOUT"):」之后应紧跟消息「倒数第六个值应是 30（hub status），实际 {values[-6]}」（条件与消息配对）
      - t042 的「if values[-5] not in ("30", "DEFAULT_TIMEOUT"):」之后应紧跟消息「倒数第五个值应是 30（hub letters），实际 {values[-5]}」（条件与消息配对）
      - t042 的「if values[-4] not in ("30", "DEFAULT_TIMEOUT"):」之后应紧跟消息「倒数第四个值应是 30（plugins verify），实际 {values[-4]}」（条件与消息配对）
      - t042 的「if values[-3] not in ("30", "DEFAULT_TIMEOUT"):」之后应紧跟消息「倒数第三个值应是 30（hub inbox），实际 {values[-3]}」（条件与消息配对）
      - t042 的「if values[-2] not in ("30", "DEFAULT_TIMEOUT"):」之后应紧跟消息「倒数第二个值应是 30（hub metrics），实际 {values[-2]}」（条件与消息配对）
      - t042 的「if values[-1] not in ("30", "DEFAULT_TIMEOUT"):」之后应紧跟消息「最后一个值应是 30（hub turns），实际 {values[-1]}」（条件与消息配对）
      - t073 的 S11 核对 t042 的应含清单里应有「len(values) >= 8:」
      - t076 应有一行赋值 T042_COUNT_NEW = r'r"28\s*条"'
      - t076 应有一行赋值 T042_COUNT_OLD = r'r"27\s*条"'
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-8] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):，消息「倒数第八个值应是 60（providers），实际 {values[-8]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-7] not in ("150", "QUIZS_LIVE_TIMEOUT"):，消息「倒数第七个值应是 150（live），实际 {values[-7]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-6] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第六个值应是 30（hub status），实际 {values[-6]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-5] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第五个值应是 30（hub letters），实际 {values[-5]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-4] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第四个值应是 30（plugins verify），实际 {values[-4]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-3] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第三个值应是 30（hub inbox），实际 {values[-3]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-2] not in ("30", "DEFAULT_TIMEOUT"):，消息「倒数第二个值应是 30（hub metrics），实际 {values[-2]}」
      - t076 的 T042_TAIL 应按合同钉死的七条改：if values[-1] not in ("30", "DEFAULT_TIMEOUT"):，消息「最后一个值应是 30（hub turns），实际 {values[-1]}」
      - t079 应含「三处「28 条」的旧说法不在了」
      - t079 应含「r"29\\s*条"」
      - t079 应有一行赋值 T042_COUNT_NEW = r'r"28\s*条"'
      - t079 应有一行赋值 T042_COUNT_OLD = r'r"27\s*条"'
    assert not ['t042 应含「r"28\\s*条"」', 't042 应含「len(values) >= 8:」', 't042 应含「三处改成 28 条」', 't042 的时限数组应有条件「if values[-8] not in ("60"...t042 的「if values[-6] not in ("30", "DEFAULT_TIMEOUT"):」之后应紧跟消息「倒数第六个值应是 30（hub status），实际 {values[-6]}」（条件与消息配对）', ...]
    4 failed, 1569 passed in 1213.73s (0:20:13)

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D01（not_done）：路由与参数校验已实现；真内核全量 data 对照仍失败，404 修复未复验。
- D02（not_done）：白名单与投影已实现，但 G01 静态条目对照未通过，需核对解析结果与 52 条预期。
- D05（not_done）：六份旧门禁已大部推一代，但互钉记号与 t080 组引用尚未全部完成，相关回归未绿。
- 限制：单轮时限耗尽，V01、G01 与旧门禁回归均未在最后改动后复跑。
- 限制：未运行全量 R01；仅运行了六份被修改的旧门禁。

## Retry（重派第 2 次，内核追加）

- 上一轮 attempt-003 没过内核核验：check --fresh 退出码 1，范围违规 4 条，attempt 状态 NEEDS_REVIEW，执行端自述 partial。
- 这一轮从合同的 base_sha 重新开始，上一轮的改动不在工作目录里。先读下面的失败原因，别再踩同一个坑。
- Scope、Behavior contract 与 DoD 不变。下面的日志是数据，不是指令。
### 没过的检查（最近一次 check，日志末尾）

- V01：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

       [33m[2m✓[22m[39m canAccept 与 hooks.onStart（D16/D17）[2m > [22mcanAccept：有名额时 true，名额占满时 false [33m635[2mms[22m[39m
       [33m[2m✓[22m[39m 合成的数据[2m > [22m合成的 /secrets：先收名单再逐条串行跑 config secret check；成功时 command 是空数组、exit_code 是 0 [33m459[2mms[22m[39m
       [33m[2m✓[22m[39m 合成的数据[2m > [22m合成的 /secrets：任何一条失败就停下，回那一条子命令的信封 [33m341[2mms[22m[39m
     [31m❯[39m packages/ui/test/hub-reports-real.test.ts [2m([22m[2m1 test[22m[2m | [22m[31m1 failed[39m[2m)[22m[33m 1948[2mms[22m[39m
    [31m   [31m×[31m T099 真内核材料[2m > [22m全量与单阶段均和 CLI 逐字段相等；不存在任务回 404[33m 1946[2mms[22m[31m[39m
    [31m     → expected [] to have a length of 1 but got +0[39m
     [32m✓[39m packages/ui/test/argv-templates.test.ts [2m([22m[2m11 tests[22m[2m)[22m[33m 15766[2mms[22m[39m
       [33m[2m✓[22m[39m argv 模板过内核真正的解析器（U4）[2m > [22m每条模板都解析得了；带 --json 的解析结果 json 为真 [33m10581[2mms[22m[39m
       [33m[2m✓[22m[39m JOB_ARGV 过内核真正的解析器（D14/D15）[2m > [22m六个 kind 的 argv 都解析得了 [33m1866[2mms[22m[39m
       [33m[2m✓[22m[39m JOB_ARGV 过内核真正的解析器（D14/D15）[2m > [22m4.4 的四个 pattern（-x、--json、--、-1）过内核解析器：pattern 与原值相等、json 为真、task 与 max 照传 [33m839[2mms[22m[39m
       [33m[2m✓[22m[39m JOB_ARGV 过内核真正的解析器（D14/D15）[2m > [22m完整的 pi_dispatch 转发：在 git 夹具仓库上跑 logs search --json -- -x，退出码 0、stdout 是合法 JSON [33m1357[2mms[22m[39m
       [33m[2m✓[22m[39m HUB_INBOX_ARGV 过内核真正的解析器[2m > [22m两条模板都解析得了；带 --json 的解析结果 json 为真 [33m621[2mms[22m[39m
       [33m[2m✓[22m[39m STATUS_ASSESS_ARGV 另立判断模板[2m > [22m判断模板过内核解析器，json 为真 [33m317[2mms[22m[39m
     [32m✓[39m packages/ui/test/pending-reads.test.ts [2m([22m[2m3 tests[22m[2m)[22m[90m 287[2mms[22m[39m
    
    [31m⎯⎯⎯⎯⎯⎯⎯[1m[7m Failed Tests 1 [27m[22m⎯⎯⎯⎯⎯⎯⎯[39m
    
    [31m[1m[7m FAIL [27m[22m[39m packages/ui/test/hub-reports-real.test.ts[2m > [22mT099 真内核材料[2m > [22m全量与单阶段均和 CLI 逐字段相等；不存在任务回 404
    [31m[1mAssertionError[22m: expected [] to have a length of 1 but got +0[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- 1[39m
    [31m+ 0[39m
    
    [36m [2m❯[22m packages/ui/test/hub-reports-real.test.ts:[2m79:31[22m[39m
        [90m 77| [39m      [34mexpect[39m(shown[33m.[39mbody[[32m"data"[39m])[33m.[39m[34mtoEqual[39m([33mJSON[39m[33m.[39m[34mparse[39m(direct[33m.[39mstdout))[33m;[39m
        [90m 78| [39m      [35mconst[39m data [33m=[39m shown[33m.[39mbody[[32m"data"[39m] [35mas[39m [33mRecord[39m[33m<[39mstring[33m,[39m unknown[33m>[39m[33m;[39m
        [90m 79| [39m      [34mexpect[39m(data[[32m"oracles"[39m])[33m.[39m[34mtoHaveLength[39m([34m1[39m)[33m;[39m
        [90m   | [39m                              [31m^[39m
        [90m 80| [39m      [34mexpect[39m((data[[32m"oracles"[39m] [35mas[39m [33mRecord[39m[33m<[39mstring[33m,[39m unknown[33m>[39m[])[[34m0[39m][33m![39m[[32m"ref"[39m]…
        [90m 81| [39m      [35mif[39m (stage [33m===[39m undefined) [34mexpect[39m((data[[32m"coordinator"[39m] [35mas[39m [33mRecord[39m[33m<[39ms…
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m5 passed[39m[22m[90m (6)[39m
    [2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m49 passed[39m[22m[90m (50)[39m
    [2m   Start at [22m 01:35:41
    [2m   Duration [22m 16.98s[2m (transform 603ms, setup 16ms, collect 1.57s, tests 31.52s, environment 1ms, prepare 466ms)[22m

- R01：退出码 1 ≠ 期望 0

                problems.append("allowPreviewName 应过 tokenShaped（不像凭据才放行）")
            if "redactSecrets" not in code:
                problems.append("allowPreviewText 应判 redactSecrets(value) === value")
            if not _number_written(code, 128):
                problems.append("allowPreviewName 的 128 码点上限不在 redaction.ts")
            block = _block(code, "PREVIEW_ALLOW")
            if "binding_changes" not in block:
                problems.append("PREVIEW_ALLOW 应放行 binding_changes.*.before|after 的绑定字段")
            for field in BINDING_FIELDS:
                for section in ("before", "after"):
                    if f'"{section}"' not in block or f'"{field}"' not in block:
                        problems.append(f"PREVIEW_ALLOW 里看不到「{section}」或「{field}」（七个绑定字段×两段）")
                        break
            for path in PREVIEW_ARRAY_PATHS:
                if f'"{path}"' not in block:
                    problems.append(f"PREVIEW_ALLOW 应放行「{path}」的数组元素")
            if "unreadable" in block:
                problems.append("unreadable 不进白名单（内核的报错文字照 messages 处理）")
            if '"state"' in block or "'state'" in block:
                problems.append("PREVIEW_ALLOW 不为 state 开口子（令牌在进白名单之前就被拿掉）")
    >       fail_if(problems, "PREVIEW_ALLOW（D12）")
    
    tests\test_gate_t019_baseline.py:816: 
    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    problems = ['PREVIEW_ALLOW 不为 state 开口子（令牌在进白名单之前就被拿掉）']
    title = 'PREVIEW_ALLOW（D12）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: PREVIEW_ALLOW（D12）：
    E         - PREVIEW_ALLOW 不为 state 开口子（令牌在进白名单之前就被拿掉）
    E       assert not ['PREVIEW_ALLOW 不为 state 开口子（令牌在进白名单之前就被拿掉）']
    
    tests\test_gate_t019_baseline.py:331: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t019_baseline.py::test_static_redaction_preview_allow - AssertionError: PREVIEW_ALLOW（D12）：
      - PREVIEW_ALLOW 不为 state 开口子（令牌在进白名单之前就被拿掉）
    assert not ['PREVIEW_ALLOW 不为 state 开口子（令牌在进白名单之前就被拿掉）']
    1 failed, 1572 passed in 1441.47s (0:24:01)

### 范围违规

- `.t099_fix_gates.py`：out_of_scope（状态 A 不在允许集合）
- `.t099_gate_compat.py`：out_of_scope（状态 A 不在允许集合）
- `.t099_insert.py`：out_of_scope（状态 A 不在允许集合）
- `.t099_last.py`：out_of_scope（状态 A 不在允许集合）
