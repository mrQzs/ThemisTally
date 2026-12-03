# TASK: t097-desktop-hub-unstick

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 5db24b799ca55b1f47709db6df3d1142f3f1e3b5
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
本机服务（ts/packages/ui）接进内核第 239 轮已有的两条命令：`config hub sweep` 照既有写路由做（预览 → 43 位确认号 → 带 `--json` 与 `--expect-state=` 执行 → 退出 4 与退出 3 转 409 → 结果落进操作表）；`config hub recheck` 的预览也走既有预览路由，确认后起一个 kind 为 `hub-recheck` 的作业（跑 `config hub recheck --task=… [--attempt=…] --json --expect-state=…`），作业终态带内核的 JSON（核验结论、没过的检查）与内核原文。两条命令从 `PENDING_WRITE_COMMAND_PATHS` 挪进 `OPEN_WRITE_COMMAND_PATHS`（17 → 19 条）。

## Non-goals
- 不做界面（desktop/** 一个字不动；界面那一片是 T097 的片 B）。
- 不改内核与 scripts/**；不改 kit_hub.py 的 exec-recheck；不加依赖。
- 不改 `NOT_OPEN_WRITE_COMMANDS`、`PREVIEW_ALLOW` 的既有行、base 的 redactJson / allowEnum / TASK_ID_RE。
- 不合并 server.ts 的 extraRoutes 与 kernelAnsweredRoutes（t021 的过渡断言照旧成立）。
- 不改 jobroutes.ts 的四张 `JOB_*` 表（仍各六项）、不改 `export type JobKind` 的六项、不改作业状态机与 jobView 的八键。
- 不做批量操作，没有「始终允许」；不写真窗口冒烟记录（站主另做）。
- 不碰 tests/test_gate_t097_*.py（门禁基线文件由门禁端写，在本片范围外）。

## Repository facts
（以下每条都在基线上只读核对过；行号是那一份基线的，核对时以符号为准。）

- 内核（Python 是本机服务真正起的那一份）：
  - 解析器 scripts/kit_config.py:1801-1820：`config hub recheck` 有 `--task`（必填）、`--attempt`（可选，metavar attempt-NNN）、`--dry-run`、`--expect-state`、`--json`；`config hub sweep` 有 `--dry-run`、`--expect-state`、`--json`，没有必填项。两条都没有 `--yes`。
  - 令牌 scripts/kit_roles.py:2038 `HUB_RECHECK_STATE_RE = v1;task=(?:[0-9a-f]{64}|absent);attempt=(?:[0-9a-f]{64}|absent)`、:2044 `HUB_SWEEP_STATE_RE = v1;sweep=[0-9a-f]{64}`（内核那两份没有锚点；服务侧本片写带锚点的版本，见第三节）；:2040 的 `HUB_ATTEMPT_RE` 是 `^attempt-[0-9]{3}$`。
  - recheck 的预览（scripts/kit_roles.py:2143-2151 的 `_hub_recheck_preview`）：preview 的键是 task_id、attempt、stage、interrupted、attempt_state、run_exit、last_check{check_ok,check_exit,status,scope_violations}|null、heavy_lane（恒为真）、lane_holder（字符串或 null）；外层还有 dry_run、action（逐字 hub.recheck）、needs_yes（假）、notes、state。
  - recheck 的确认（scripts/kit_roles.py:2100-2105）：带 `--json` 交 task_id、attempt、check_ok、status、check_exit、scope_violations、audit、notes；过了退出 0，没过退出 1；令牌过期退出 4；执行端或 runner 在办退出 3（预览时写进 notes，形状是「<主任务> 的执行端正在办：等它交付再重新核验（这时确认会被拒绝，稍后再试）」）；拒收退出 2。
  - sweep 的预览（scripts/kit_roles.py:2221-2228 的 `_hub_sweep_preview`）：preview 的键是 head、last{head,at,exit,passed,flaky[],gates}|null、running、pending；notes 可能有两类（在跑或待跑的拒收原文；「现在没有在跑的 supervisor：标记会留到下一次 kit_hub.py run 才起回归」）。确认带 `--json` 交 pending、since、audit、notes；已有一份在跑或待跑退出 3。
  - `scope_violations` 是整数（scripts/kit_hub.py:5292-5293 的 `len(violations)`；recheck_exec 返回 `ts["exec"]`，见 :8419-8421），不是列表。
  - `recheck_target`（scripts/kit_hub.py:4259-4274）：执行阶段判为 failed 且 attempt 目录还在，或停在 assigned 且能找出已跑完没结论的 attempt，才能核验；否则退出 2。
- 服务侧（ts/packages/ui/src/）：
  - writeroutes.ts：STATE_RE、HUB_REPLY_STATE_RE、HUB_STOP_STATE_RE、HUB_BUDGET_STATE_RE、HUB_TASK_RE 五条形状正则**都是模块级常量**（:49-59），validValue 里 task 那一支的形状是 `if (key === "task") return typeof value === "string" && HUB_TASK_RE.test(value);`（:286）——本片新加的正则与新加的支一律照这个写法（t083:256 明写「本文件既有的形状正则都是模块级常量……新正则照那个写法」）。WRITE_ACTIONS（17 个 action）、WRITE_ARGV（18 行示例）、OPEN_WRITE_COMMAND_PATHS（17 条）、PENDING_WRITE_COMMAND_PATHS（现值是 config hub recheck 与 config hub sweep 两条）、NOT_OPEN_WRITE_COMMANDS（7 条）、validValue、validateWriteArgs、buildWriteArgv、checkPreview、previewRoute、runWrite、executeWrite、writeRoutes（18 条路由，含 api.preview 与 api.operations.get）。
  - executeWrite 补 `--json` 的那一句现值是 `action === "hub.reply" || action === "hub.stop" || action === "hub.budget"`（t086 的 JSON_ACTIONS_WANT 逐字钉着这条子串）；runWrite 里退出 3 转 409 的条件现值是 `op.action === "hub.stop" || op.action === "hub.budget"`。
  - jobs.ts：`export type JobKind` 六项；`JobRecord.kind` 与 `JobTable.create` 的 kind 参数已是 `JobKind | "secret-entry" | "smoke"`（t021 钉 `JobKind | "secret-entry"` 两处、t094 钉 `JobKind | "secret-entry" | "smoke"` 两处）；有 findActive(kind)；容量 100；jobView 八键。
  - smokeroutes.ts 是「另建一批路由 + 自带 kind + 自己落终态 + 自己投影」的先例（preview / jobs 两条路由、409、两个 503、时限覆盖键 `job.smoke`、回 201 与八键作业对象）。
  - server.ts：extraRoutes 与 kernelAnsweredRoutes 两批都并进 `...secretEntryRoutes(runner, jobs, timeouts)` 与 `...smokeRoutes(runner, jobs, timeouts)`。
  - confirmations.ts：确认号 43 位 base64url、有效期 60 秒（CONFIRMATION_TTL_MS）、记录绑 {action, argv, state, needsYes, issued_ms}；issue / get / consume / argvMatches。
  - kernel.ts：run(argv, timeoutSeconds, signal, hooks) 把 timeoutSeconds 原样交给 runSupervised，没有上限截断。
  - redaction.ts：PREVIEW_ALLOW 的 preview.* 现有 12 条（from、to、type、task_id、in_reply_to、rework、carry、sha256_12、version、attempts_used、max_attempts_total、max_wall_seconds_total），都在 `running_turns.*` 那条之后；`preview.task_id` 只有一条（:435，用 allowHubLetterTaskId）；allowNonNegativeInt、allowPreviewText、allowNullablePreviewText、allowIsoSecondUtc、allowEnum、allowHubTaskId（:250-253，`^T[0-9]{3,6}$`）都已导出。
- ts/packages/base/src/secrets.ts：LONG_HEX_RE_G（:392）只在 decisionsRedact（:419）里用，redactJson / redactJsonAllowing 不走它——40 位十六进制不会被遮。本片仍逐条登记 preview.head 一类的叶子。
- README.md（ts/packages/ui/README.md）：:113 写着「命令退出非 0 一律回 200（信封 `ok` 为 false、`exit_code` 原样）」，:192 写着 hub.stop / hub.budget 的退出 3 才转 409、其余 action 的退出 3 照旧回 200 且 `ok` 为假——本片的退出码口径照这两句落。
- 工具链与锁文件：ts/ 是 Bun 工作区；vitest 与 typescript 装在 ts/node_modules（版本与安装方式以 ts/package.json 与 ts/bun.lock 为准，本片不改它们）。整套 vitest 的跑法与并发参数照内核任务书写明：`--maxWorkers=4 --minWorkers=1` 两个一起给。依赖用 `bun install --frozen-lockfile` 装；ts/bun.lock 与 ts/packages/ui/package.json 不许改。
- 基线检查（内核在执行之前跑过并记录，执行端不必重跑）：R01（tests/test_gate_t001 到 t096）在基线上是绿的；write-argv.test.ts 的 W2 现在是绿的（开放 17 条 + PENDING 2 条 = 内核 19 条带 --dry-run 的命令，逐条相等、互不相交）；本片把两条命令挪进开放集合（开放 19 条、PENDING 变空数组），W2 的比对写法不变，仍然相等。G01（tests/test_gate_t097_baseline.py）由门禁端写好并做成基线提交，在基线上应当失败。
- 门禁的钉住面（改到的每个文件都用文件名在 tests/test_gate_*_baseline.py 里搜过）：
  - tests/test_gate_t083_baseline.py：S02（OPEN 含 config hub reply、旧 14 条都在、PENDING 导出保留、WRITE_ARGV 旧行的键都在、文件里不许再出现 14 时代的四种条数说法、文件头前 10 行要有 hub reply）、S03（STATE_RE 与 HUB_REPLY_STATE_RE 一字不改、checkPreview 引到它、executeWrite 里有字面量 hub.reply 且 --json 排在 --expect-state= 之前）、S04（PREVIEW_ALLOW 里既有 preview.* 逐条）、S05（README 被钉住的句子与全文至少一处「14 条写路由」）、S06（write-argv.test.ts 的 W2 断言 `expect(open).toHaveLength(17)`）。这个文件里含 17 的行只有两行（:583、:584），都在 gate_compat 里。
  - tests/test_gate_t086_baseline.py：S02（NEW_COUNT_NOTES = 17 条写路由 / 17 个写 action / 18 条示例 / 恰好 17 条；OLD_COUNT_NOTES 是 15 与 14 时代的说法；文件头要有 hub reply / hub stop / hub budget）、S03（JSON_ACTIONS_WANT 逐字；executeWrite 的 --json 排在 --expect-state= 之前；runWrite 里退出 3 转 409 只认 hub.stop 与 hub.budget；旧路由名都在）、S04（PREVIEW_ALLOW 的 preview.type 放行 回复/停止 与末尾 4 条 budget 叶子；仍无 state / unreadable）、S05（README 的写路由表多两行；「写操作」一节另起两条；「写操作」一节里有「17条写路由」；「已知限制」里有「写路由覆盖17条」；全文至少一处「14 条写路由」）、S06（write-argv.test.ts 的 W2 标题「= 17 条」、断言 toHaveLength(17)、W2 那个 it 的标题「恰好 17 条」、W3 的两条示例、W4 的 action 名单含 hub.budget/hub.reply/hub.set/hub.stop 且按字典序；替身只加四处、SUBACTIONS 的对象字面量一字不动）、S07（WRITE_ARGV 的示例行过内核真正的解析器，两条解析器都没有 --yes）。**这个文件里含 17 的行一共 24 行**（:10、:135、:139、:140、:335、:404、:407、:546、:562、:563、:569、:570、:724、:725、:738、:739、:740、:742、:743、:744、:752、:753、:754、:797），全部逐字列进 gate_compat；其中 :797 是这个门禁自己钉着 t083 旧断言的那一行（`for piece in (..., "expect(open).toHaveLength(17)")`），t083 改成 19 之后它必须一起改，否则 R01 里的 t086 与新门禁 S08 的全文子串查同时红。
  - tests/test_gate_t021_baseline.py：jobs.ts 的 `JobKind | "secret-entry"` 至少两处、JobKind 六项一个不动、四张表仍六项、server.ts 的 kernelAnsweredRoutes 里有 secretEntryRoutes(。
  - tests/test_gate_t094_baseline.py：jobs.ts 的 `JobKind | "secret-entry" | "smoke"` 至少两处、findActive 存在。
  - tests/test_gate_t019_baseline.py、t020、t031、t041：writeroutes.ts 的五个 400 提示原文、--dry-run/--json/--expect-state=/--yes/redactJson/PREVIEW_ALLOW 等记号、旧 action 名、旧命令路径、旧 OPEN 的条目、PENDING 的导出、NOT_OPEN 七条。
  - tests/test_gate_t016_baseline.py：redaction.ts 的既有校验器与枚举取值。
  - README：tests/test_gate_t042_baseline.py、t076、t080、t083、t086、t089 逐字钉着「23 条读路由、预览、14 条写路由」「本片加的 23 条只读数据路由」，并要求全文至少保留一处「14 条写路由」。
- 门禁端这一轮的两条已知缺陷（在 tests/test_gate_t097_baseline.py 里，执行端不许碰，门禁端在改）：S01 的 attempt 支断言要求正则字面量出现在 validValue 的那一条语句里；S03 的 checkPreview 断言把整条常量声明当正则字面量传给了 `_uses_regex`（同名 helper 在 t086:264，const 绑定分支要求「const 名字 = <该正则>」）。合同把实现形式钉成仓库既有的写法（模块级常量 + 该支引用常量）；门禁文件若最终仍是旧断言，执行端把那一处写进执行报告的 contract_conflicts，不改门禁文件、不加第二份正则。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/writeroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/src/jobs.ts
  - ts/packages/ui/src/server.ts
  - ts/packages/ui/test/write-argv.test.ts
  - ts/packages/ui/test/redaction.test.ts
  - ts/packages/ui/test/fixtures/fake-write-kernel.mjs
  - ts/packages/ui/README.md
  - tests/test_gate_t083_baseline.py
  - tests/test_gate_t086_baseline.py
- allowed_new_files:
  - ts/packages/ui/src/hubrecheckroutes.ts
  - ts/packages/ui/test/hub-sweep-routes.test.ts
  - ts/packages/ui/test/hub-recheck-routes.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t097_*.py
  - tests/test_gate_t001_baseline.py
  - tests/test_gate_t002_baseline.py
  - tests/test_gate_t003_baseline.py
  - tests/test_gate_t004_baseline.py
  - tests/test_gate_t005_baseline.py
  - tests/test_gate_t006_baseline.py
  - tests/test_gate_t007_baseline.py
  - tests/test_gate_t008_baseline.py
  - tests/test_gate_t009_baseline.py
  - tests/test_gate_t010_baseline.py
  - tests/test_gate_t011_baseline.py
  - tests/test_gate_t012_baseline.py
  - tests/test_gate_t013_baseline.py
  - tests/test_gate_t014_baseline.py
  - tests/test_gate_t015_baseline.py
  - tests/test_gate_t016_baseline.py
  - tests/test_gate_t017_baseline.py
  - tests/test_gate_t018_baseline.py
  - tests/test_gate_t019_baseline.py
  - tests/test_gate_t020_baseline.py
  - tests/test_gate_t022_baseline.py
  - tests/test_gate_t023_baseline.py
  - tests/test_gate_t024_baseline.py
  - tests/test_gate_t025_baseline.py
  - tests/test_gate_t026_baseline.py
  - tests/test_gate_t027_baseline.py
  - tests/test_gate_t028_baseline.py
  - tests/test_gate_t030_baseline.py
  - tests/test_gate_t031_baseline.py
  - tests/test_gate_t032_baseline.py
  - tests/test_gate_t033_baseline.py
  - tests/test_gate_t034_baseline.py
  - tests/test_gate_t035_baseline.py
  - tests/test_gate_t036_baseline.py
  - tests/test_gate_t037_baseline.py
  - tests/test_gate_t038_baseline.py
  - tests/test_gate_t039_baseline.py
  - tests/test_gate_t040_baseline.py
  - tests/test_gate_t041_baseline.py
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t043_baseline.py
  - tests/test_gate_t044_baseline.py
  - tests/test_gate_t045_baseline.py
  - tests/test_gate_t046_baseline.py
  - tests/test_gate_t047_baseline.py
  - tests/test_gate_t048_baseline.py
  - tests/test_gate_t049_baseline.py
  - tests/test_gate_t050_baseline.py
  - tests/test_gate_t051_baseline.py
  - tests/test_gate_t052_baseline.py
  - tests/test_gate_t053_baseline.py
  - tests/test_gate_t054_baseline.py
  - tests/test_gate_t055_baseline.py
  - tests/test_gate_t056_baseline.py
  - tests/test_gate_t057_baseline.py
  - tests/test_gate_t058_baseline.py
  - tests/test_gate_t059_baseline.py
  - tests/test_gate_t060_baseline.py
  - tests/test_gate_t061_baseline.py
  - tests/test_gate_t062_baseline.py
  - tests/test_gate_t063_baseline.py
  - tests/test_gate_t064_baseline.py
  - tests/test_gate_t065_baseline.py
  - tests/test_gate_t066_baseline.py
  - tests/test_gate_t067_baseline.py
  - tests/test_gate_t068_baseline.py
  - tests/test_gate_t069_baseline.py
  - tests/test_gate_t070_baseline.py
  - tests/test_gate_t071_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t074_baseline.py
  - tests/test_gate_t075_baseline.py
  - tests/test_gate_t077_baseline.py
  - tests/test_gate_t078_baseline.py
  - tests/test_gate_t079_baseline.py
  - tests/test_gate_t080_baseline.py
  - tests/test_gate_t081_baseline.py
  - tests/test_gate_t082_baseline.py
  - tests/test_gate_t084_baseline.py
  - tests/test_gate_t085_baseline.py
  - tests/test_gate_t087_baseline.py
  - tests/test_gate_t088_baseline.py
  - tests/test_gate_t089_baseline.py
  - tests/test_gate_t090_baseline.py
  - tests/test_gate_t091_baseline.py
  - tests/test_gate_t092_baseline.py
  - tests/test_gate_t093_baseline.py
  - tests/test_gate_t094_baseline.py
  - tests/test_gate_t095_baseline.py
  - tests/test_gate_t096_baseline.py
  - scripts/**
  - desktop/**
  - docs/**
  - ts/packages/base/**
  - ts/packages/config/**
  - ts/packages/contracts/**
  - ts/packages/hub/**
  - ts/packages/ui/src/jobroutes.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/routes.ts
  - ts/packages/ui/src/app.ts
  - ts/packages/ui/src/kernel.ts
  - ts/packages/ui/src/kernelenvelope.ts
  - ts/packages/ui/src/envelope.ts
  - ts/packages/ui/src/operations.ts
  - ts/packages/ui/src/confirmations.ts
  - ts/packages/ui/src/kernelenv.ts
  - ts/packages/ui/src/smokeroutes.ts
  - ts/packages/ui/src/secretentry.ts
  - ts/packages/ui/src/localhttp/**
  - ts/packages/ui/test/harness.ts
  - ts/packages/ui/test/support.ts
  - ts/packages/ui/test/write-routes.test.ts
  - ts/packages/ui/test/hub-stop-budget-routes.test.ts
  - ts/packages/ui/test/hub-stop-budget-real.test.ts
  - ts/packages/ui/test/write-config.test.ts
  - ts/packages/ui/test/write-real.test.ts
  - ts/packages/ui/test/write-real-config.test.ts
  - ts/packages/ui/test/jobs.test.ts
  - ts/packages/ui/test/jobs-service.test.ts
  - ts/packages/ui/test/smoke-routes.test.ts
  - ts/packages/ui/test/smoke-real.test.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/package.json
  - ts/vitest.config.ts
  - ts/vitest.global-setup.mjs
  - ts/bun.lock
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

tests/test_gate_t083_baseline.py 与 tests/test_gate_t086_baseline.py **只许改「门禁推代对照」里点名的那些行**（t083 两行、t086 二十四行；一条一行逐字照抄），其余一字不动。这两个文件里不再有「可以顺手改」的余地：凡写着 17 时代条数的行都在那二十四行里。多改一行都算越界。

## Behavior contract

### 一、登记与校验（writeroutes.ts）
- WRITE_ACTIONS 加两条（既有 17 个 action 一条不改、不改名、不删，合计 19 个）：
  - `hub.recheck` 这一项：required 是 task 一项，optional 是 attempt 一项；
  - `hub.sweep` 这一项：required 是空数组，optional 是空数组。
- attempt 的形状正则照仓库既有写法放在**模块级**（紧跟在 HUB_TASK_RE 那一行之后，注释注明出处 scripts/kit_roles.py:2040 的 HUB_ATTEMPT_RE）：
  - `const HUB_ATTEMPT_RE = /^attempt-[0-9]{3}$/u;`
- validValue 里加一支（提示固定、不回显请求里的值），形状与既有 task 支（writeroutes.ts:286）一模一样：
  - `if (key === "attempt") return typeof value === "string" && HUB_ATTEMPT_RE.test(value);`
  - 不合格 → 400「attempt 不合法」。正则不另写第二份，也不把字面量内联进这一支（模块级常量是本文件的既有写法，t083:256 认可）。
  - task 那一支既有（`^T[0-9]{3,6}$`，400「task 不合法」）照用。
- 其余四类 400 的提示照旧：正文不是对象 →「请求体必须是 JSON 对象」；action 不在登记表里 →「action 不合法」；未知键 →「参数含有未知键」；缺必填键 →「参数缺少必填键」。不合格时不起子进程。

### 二、argv 与开放集合
- OPEN_WRITE_COMMAND_PATHS 加两条（既有 17 条不改、不删，合计 19 条）：`config hub recheck`、`config hub sweep`。
- PENDING_WRITE_COMMAND_PATHS 的导出保留，值变成空数组；那段注释改写成「config hub recheck、config hub sweep 已挪进开放集合（r3 第 239 轮，D2c）。recheck 的确认走作业、sweep 走写路由，两条命令的令牌分别是 v1;task=…;attempt=… 与 v1;sweep=…（scripts/kit_roles.py 的 HUB_RECHECK_STATE_RE、HUB_SWEEP_STATE_RE）」。
- NOT_OPEN_WRITE_COMMANDS 一条不动。
- WRITE_ARGV 加两行示例（既有 18 行不动，合计 20 行）：
  - hub.recheck 这一行：config、hub、recheck、--task=T097、--attempt=attempt-001；
  - hub.sweep 这一行：config、hub、sweep。
- buildWriteArgv 加两支，次序写死：
  - hub.recheck：config、hub、recheck、--task=<task>；给了 attempt 再追加 --attempt=<attempt>（没有 attempt 时不追加这一项）。
  - hub.sweep：config、hub、sweep。
  - 基础 argv 里不含 --dry-run、--json、--expect-state、--yes（W3 钉着）；这两条命令内核也没有 --yes。
- writeroutes.ts 文件头与各处注释里写死的条数改成：**18 条写路由、19 个写 action、20 条示例、恰好 19 条**；文件头前 10 行的命令名单里补上 hub recheck 与 hub sweep（hub reply、hub stop、hub budget 那一项留着，t083 与 t086 钉着）。
- 文件里现存的 17 时代说法——17 条写路由、17 个写 action、17 条写命令、18 条示例、恰好 17 条——一处都不许再出现。

### 三、令牌、预览与 sweep 的执行
- 服务另写两条带锚点的令牌正则，**写在模块级**（照 HUB_REPLY_STATE_RE 等四条的写法，注释注明出处 scripts/kit_roles.py:2038 与 :2044；不写在函数体内部，也不另写第二份）：
  - `const HUB_RECHECK_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent);attempt=(?:[0-9a-f]{64}|absent)$/u;`
  - `const HUB_SWEEP_STATE_RE = /^v1;sweep=[0-9a-f]{64}$/u;`
- checkPreview 的分支从三元改成五选一（既有四条一个不改）：hub.reply → HUB_REPLY_STATE_RE；hub.stop → HUB_STOP_STATE_RE；hub.budget → HUB_BUDGET_STATE_RE；hub.recheck → HUB_RECHECK_STATE_RE；hub.sweep → HUB_SWEEP_STATE_RE；其余 action → 既有的 STATE_RE。形状不对 → 500「内核的预览不合格」、不发确认号。令牌只认本 action 自己的形状。
- executeWrite 补 `--json` 的那一句改成 `action === "hub.reply" || action === "hub.stop" || action === "hub.budget" || action === "hub.sweep"`——**写法必须是这一句**：前三个比较逐字不变、后面接 `|| action === "hub.sweep"`（t086 的 JSON_ACTIONS_WANT 钉的是那段子串，去空白后仍是子串）。--json 不进基础 argv；--json 要排在 --expect-state= 之前；这两条命令的预览 needs_yes 恒为假，所以执行 argv 里没有 --yes。
- hub.sweep 走既有的 executeWrite（runWrite 的退出 3 转 409 的条件改成 `op.action === "hub.stop" || op.action === "hub.budget" || op.action === "hub.sweep"`，写法同上：前两段逐字不变、后面接第三段）：
  - 退出 0 → 200；data 恒为 null，output 是内核 stdout 的非空行逐行过 redactSecrets（服务不解析它）；
  - 退出 4（内核报「在预览之后变了」）→ 409 的七字段信封（exit_code 是 4）、操作记 stale（既有行为，不动）；
  - 退出 3（已有一份站主回归在跑或待跑）→ 409 的七字段信封，exit_code 是 3，messages 是内核原文（stderr 那一行），操作记 failed、reason 是 exit（不加新的操作状态，operations.ts 一行不改）；
  - 退出 2（用法错）→ 200、ok 为假、messages 是内核原文。**口径说明**：这一条按本服务写路由链的现行口径落（README.md:113「命令退出非 0 一律回 200（信封 ok 为 false、exit_code 原样）」、:192 只有 hub.stop 与 hub.budget 的退出 3 才转 409）；站主任务书那句「退出 2 照原文回 4xx」按这条既有口径理解，界面靠 messages里的内核原文与 ok 为假来显示，不新增状态码口径；
  - 超时 → 504；其余照旧。
- 新写路由一条：路由名 `api.hub.sweep`，method POST，pattern `/^\/api\/v1\/hub\/sweep$/u`，路径参数键 task（没有路径参数，正文去掉 confirmation 之后是空对象）。正文：confirmation 一项（args 为空）。不标 public，要会话与 CSRF。
- 预览走既有的 `POST /api/v1/preview`：sweep 的 action 取 hub.sweep、args 取空对象；recheck 的 action 取 hub.recheck、args 取 task 与（可选的）attempt。

### 四、hub.recheck 的作业（新文件 ts/packages/ui/src/hubrecheckroutes.ts）
- 导出 `hubRecheckRoutes(state: { runner, confirmations, jobs }, timeouts: Readonly<Record<string, number>> = {}): readonly Route[]`；server.ts 把它**同时**并进 extraRoutes 与 kernelAnsweredRoutes（各一批，位置在 `...smokeRoutes(runner, jobs, timeouts)` 之后）。这两条路由不并进 readRoutes()，四张 JOB_* 表一个字不动。
- 一条路由：路由名 `api.hub.tasks.recheck`，method POST，pattern `/^\/api\/v1\/hub\/tasks\/([^/]+)\/recheck$/u`，路径参数键 task（路径参数压正文）。正文：attempt 与 confirmation 两项（attempt 可省）。不标 public，要会话与 CSRF。
- 处理链（次序固定；任一关不过都**不起子进程、不建作业**）：
  1. 正文不是 JSON 对象 → 400「请求体必须是 JSON 对象」。
  2. 正文里有 attempt 与 confirmation 以外的键 → 400「请求体含有未知键」。
  3. 路径参数 task 不过 `^T[0-9]{3,6}$` → 400「task 不合法」。
  4. attempt 给了但不过 `^attempt-[0-9]{3}$` → 400「attempt 不合法」。
  5. confirmation 不是字符串、不是 43 位 base64url、或不在表里、或已过期 → 409「确认号无效、已过期或已用过：请重新预览」（沿用 writeroutes.ts 的 CONFIRM_409_MESSAGE 原文）。
  6. 确认号记录的 action 不是 hub.recheck，或绑定的 argv 与本次拼出的基础 argv 不逐项相同 → 409「确认号与这次请求的参数不符：请重新预览」（沿用 ARGV_409_MESSAGE 原文）。
  7. 同一个主任务已有未终态的 hub-recheck 作业 → 409「这个主任务已经有一个重新核验在跑」。
  8. runner.canAccept() 为假 → 503「服务繁忙，请稍后重试」+ `Retry-After: 2`。
  9. jobs.create 返回 null → 503「作业表已满，请稍后重试」+ `Retry-After: 2`。
  10. 消费确认号（consume），起作业：kind 是 `hub-recheck`；argv 逐项是 config、hub、recheck、--task=<task>（给了 attempt 再加 --attempt=<attempt>）、--json、--expect-state=<确认号记录里的 state>；回 **201**，正文是 jobView 的八键对象（不套信封、不套 data）。
- 作业时限：缺省 **10800 秒**（常量 `HUB_RECHECK_JOB_SECONDS = 10800`；测试入口可用 `timeouts["job.hub-recheck"]` 覆盖，CLI 与环境变量碰不到）。理由：内核在重活车道里跑 check --fresh，要排队、可能跑几十分钟。
- 作业终态（照 smokeroutes.ts 的写法）：
  - 退出 0 → succeeded，reason 是 null，信封是七字段信封，data 是内核 JSON（过白名单与投影，见第五节）；
  - 退出 1（核验没过）→ failed、reason 是 exit，**data 照样给**（check_ok 为假）；
  - 退出 2、3、4（拒收、执行端在办、令牌过期）→ failed、reason 是 exit，信封的 exit_code 是内核的退出码，messages 是内核 stderr 里以 ERROR/WARN 开头的行（逐行过 redactSecrets），data 尽量给内核 JSON（解析不出来是 null）；
  - 超时 → timed_out；被取消（interrupted）→ cancelled；起不了子进程 → failed/spawn-error；输出超限 → failed/output-too-large；服务关停 → failed/closing。
- 作业的 kind 与查法（jobs.ts）：
  - `JobRecord.kind` 与 `JobTable.create` 的 kind 参数都放宽成 `JobKind | "secret-entry" | "smoke" | "hub-recheck"`（**新 kind 接在 "smoke" 之后**：T021 钉的 `JobKind | "secret-entry"` 与 T094 钉的 `JobKind | "secret-entry" | "smoke"` 两处正则仍命中两处）；
  - `export type JobKind` 仍是六项，一个字不动；jobroutes.ts 的四张 JOB_* 表仍是六项，一个字不动；
  - 新增 `JobTable.findActiveTask(kind: JobKind | "secret-entry" | "smoke" | "hub-recheck", task: string): JobRecord | null`：返回表里第一个 kind 相同、未终态、且 argv 里含有 `--task=<task>` 这一项的作业；没有就 null；
  - findActive、作业状态机、容量 100、淘汰规则、jobView 的八键：一个字不动。
- 风险（写进执行报告，不改时限）：作业被取消或服务关停时，内核会死在 check --fresh 中途，主任务的执行阶段可能停在 assigned（内核既有语义，本片不修）；作业时限 10800 秒到了会落 timed_out。

### 五、白名单与投影（redaction.ts）
- PREVIEW_ALLOW 末尾追加（都在既有那 12 条 preview.* 之后，仍排在 running_turns.* 那条之后；binding_changes 那 12 行与其余既有行一字不动；白名单里仍然没有 state 与 unreadable）：
  - recheck 的预览：`["preview","attempt"]` → allowAttemptName（新导出：字符串且整串过 `^attempt-[0-9]{3}$`）；`["preview","stage"]` → allowPreviewText；`["preview","interrupted"]` → allowEnum(true, false)；`["preview","attempt_state"]` → allowPreviewText；`["preview","run_exit"]` → allowNonNegativeInt（null 放行）；`["preview","last_check","check_ok"]` → allowEnum(true, false)；`["preview","last_check","check_exit"]` → allowNonNegativeInt；`["preview","last_check","status"]` → allowPreviewText；`["preview","last_check","scope_violations"]` → allowNonNegativeInt；`["preview","heavy_lane"]` → allowEnum(true)；`["preview","lane_holder"]` → allowNullablePreviewText；
  - sweep 的预览：`["preview","head"]` → allowSha1_40（新导出：字符串且整串过 `^[0-9a-f]{40}$`）；`["preview","last","head"]` → allowSha1_40；`["preview","last","at"]` → allowIsoSecondUtc（既有导出）；`["preview","last","exit"]` → allowNonNegativeInt；`["preview","last","passed"]` → allowEnum(true, false)；`["preview","last","flaky","*"]` → allowPreviewText（末段是 * 时逐元素校验，坏的是那一个元素）；`["preview","last","gates"]` → allowNonNegativeInt；`["preview","running"]` → allowEnum(true, false)；`["preview","pending"]` → allowEnum(true, false)；
  - `["preview","task_id"]` 复用既有的那一条，**不许加第二条**（同一路径命中的规则要全部通过）。
- 新的结果白名单 `HUB_RECHECK_RESULT_ALLOW` 与投影函数 `hubRecheckResultData(parsed)`：
  - 顶层八个路径：task_id → allowHubTaskId；attempt → allowAttemptName；check_ok → allowEnum(true, false)；status → allowPreviewText；check_exit → allowNonNegativeInt；scope_violations → allowNonNegativeInt；audit → allowAuditId（新导出：字符串要过 allowPreviewText 的口径、整数要非负）；notes 的每个元素 → allowPreviewText；
  - 投影函数先按这八个键投影（照 hubTurnsData / smokeResultData 的写法，多出的键先被投影拦下），再交给白名单；输入是内核 stdout 经 @themis/base/pyjson 的 loads 解析出来的结果（对象是 Map、整数是 bigint）；数值不要求归一成 number。
- 既有白名单与既有投影函数一个不动。
- 说明（已核实）：base 的 redactJson 不遮 40 位十六进制（LONG_HEX_RE 只在 decisionsRedact 里用），所以 preview.head 本来就原样；本片仍逐条登记，免得以后 base 改了口径就悄悄遮掉末端。

### 六、替身（ts/packages/ui/test/fixtures/fake-write-kernel.mjs）的改动
只许加下面几处；**SUBACTIONS 的对象字面量一字不动**（t031 与 t086 用正则逐字钉着 hub 那一组 set 与 unset）：
1. 字面量之后另起两行：`SUBACTIONS.hub.recheck = "hub.recheck"` 与 `SUBACTIONS.hub.sweep = "hub.sweep"`（作用与往字面量里加键相同：deriveAction 照样把 `config hub recheck` / `config hub sweep` 推成 hub.recheck / hub.sweep）。
2. stateFor(action, items) 加两支：action 是 hub.recheck 时给 `v1;task=<64hex>;attempt=<64hex>`（种子 task:hub.recheck 与 attempt:hub.recheck）；action 是 hub.sweep 时给 `v1;sweep=<64hex>`（种子 sweep:hub.sweep）；其余 action 照旧。
3. 预览一支：hub.recheck 与 hub.sweep 的预览 JSON 要带上本片白名单的叶子，否则白名单的放行用例没有可断言的字段；既有的默认预览（role.set 那份）与其余 action 的预览一个字不动。
   - hub.recheck 的预览叶子：task_id（主任务号，形状 `^T[0-9]{3,6}$`）、attempt、stage、interrupted、attempt_state、run_exit、last_check{check_ok,check_exit,status,scope_violations}、heavy_lane、lane_holder；
   - hub.sweep 的预览叶子：head、last{head,at,exit,passed,flaky,gates}、running、pending。
4. 执行一支：FAKE_WRITE_PLAN 加两档——`check-fail`（退出 1，stdout 一行内核 recheck 结果形状的 JSON：task_id、attempt、check_ok 为假、status、check_exit、scope_violations、audit、notes；stderr 空）与 `recheck-busy`（退出 3，stdout 空，stderr 一行 `ERROR: T097 的执行端正在办：等它交付再重新核验（这时确认会被拒绝，稍后再试）`）；既有的 ok / stale / audit-fail / busy / pause 五档一个字不动。
5. 「读一支」的判据（argv 里含 --json 且没有以 --expect-state= 开头的项）不改：recheck 与 sweep 的执行 argv 都带 --expect-state=，落到执行一支。

### 七、README（ts/packages/ui/README.md）
- 写路由表加一行（照既有行的写法与列宽）：`POST /api/v1/hub/sweep    config hub sweep（90 秒）`。
- 「写操作」一节另起两条：
  - hub.sweep：action 逐字 hub.sweep；没有必填键；执行这一支带 --json（内核交 pending/since/audit/notes，服务不解析它、data 恒为 null）；令牌是 v1;sweep=…（服务按 action 另核）；执行时内核退出 3（已有一份站主回归在跑或待跑）→ 409、exit_code 是 3，退出 4 → 409（与退出 3 分开，界面据此提示「要重新预览」），预览退出 2 照旧回 200、ok 为假、messages 是内核原文。
  - hub.recheck：action 逐字 hub.recheck；必填 task、可选 attempt（attempt- 三位数字）；预览走同一个预览路由、确认后起作业（作业 kind 是 hub-recheck、时限 10800 秒、内核在重活车道里跑 check --fresh）；令牌是 v1;task=…;attempt=…；退出 1 是核验没过（作业 failed、data 里 check_ok 为假），退出 2、3、4 落在作业终态里（信封带内核原文与 exit_code）。
- 条数：「写操作」一节与「已知限制」里那两处条数改成 **18 条写路由**（「已知限制」里那处的写法照今天的形状改成「写路由覆盖 18 条」，名单补上 hub reply、hub stop、hub budget、hub sweep）。
- 被逐字钉住的句子一个字不动：「23 条读路由、预览、14 条写路由」「本片加的 23 条只读数据路由」，以及全文里那处「14 条写路由」（t042、t076、t080、t083、t086、t089 钉着；t083 与 t086 还要求全文至少保留一处「14 条写路由」）。
- 其余既有段落（「## 日志跟随」「状态码：201 作业创建成功」「**作业表只在内存里**」「第 2 片加 20 条只读数据路由」等）一字不动。

### 八、并发、取消与状态变化
- 同一个主任务同时只许有一个 hub-recheck 作业（服务端 409 + findActiveTask）；别的主任务互不影响。
- 作业比创建它的 POST 请求活得久：请求断开不取消作业（作业用 record.controller.signal，不用 request.signal）。
- 取消走既有 `POST /api/v1/jobs/<id>/cancel`（不按 kind 过滤）；取消后终态是 cancelled。
- hub.sweep 是同步写路由：请求断开不取消执行（runWrite 用自己的 AbortController，永不 abort）。
- 界面不自动重试：预览失败照原文显示，确认失败照原文显示。

### 九、兼容性（被钉住的面，逐条点名）
1. ts/packages/ui/test/write-argv.test.ts（本片只许改下面点名的几处，其余一字不动、不许 skip/only/todo）：
   - W1 的 --yes 用例：内核的 config hub recheck 与 config hub sweep 都没有 --yes，把 hub.recheck 与 hub.sweep 归到「不该接受 --yes」那一支；
   - W2 的 describe 标题里的「= 17 条」改成「= 19 条」；`expect(open).toHaveLength(17)` 改成 `toHaveLength(19)`；W2 里那行注释保留「config hub reply 已挪进开放集合」「config hub stop、config hub budget 已挪进开放集合」这两句，另加一句含「config hub recheck、config hub sweep 已挪进开放集合」；「两张表合起来与内核集合相等、互不相交」的写法不动；
   - W2 那个 it 的标题「OPEN_WRITE_COMMAND_PATHS 恰好 17 条」改成「恰好 19 条」（标题与断言不许打架）；
   - W3 的 examples 表加两条：hub.recheck 对应 task T097 与 attempt attempt-001；hub.sweep 无参数；四个禁用开关那部分不动；
   - W4 的 action 名单那个 Object.keys(WRITE_ACTIONS).sort() 的期望数组加 hub.recheck 与 hub.sweep（字典序：hub.budget < hub.recheck < hub.reply < hub.set < hub.stop < hub.sweep）；另起 hub.recheck 与 hub.sweep 的取值用例与 buildWriteArgv 的逐项断言（新增，不许改写既有用例）。
2. ts/packages/ui/src/redaction.ts 的 PREVIEW_ALLOW：t016、t019、t031、t083、t086 钉着既有那些行——本片只改 preview.type 那一行的取值（仍放行 回复 与 停止）并在末尾追加第五节那些条目，那些行一字不动。
3. ts/packages/ui/src/writeroutes.ts：t019、t020、t031、t041、t083、t086 钉着旧 action 名、旧命令路径、五个 400 提示原文、那四个开关的记号、旧路由名、旧 OPEN 的 17 条、PENDING 的导出、NOT_OPEN 七条——本片只加不改（OPEN 加两条、PENDING 变空数组、登记表加两条、示例表加两行、路由表加一条、令牌正则加两条、validValue 加一支、buildWriteArgv 加两支、checkPreview 加两支、--json 与退出 3 的名单各加一条）；既有 15 个写 action、既有 18 行示例、既有 17 条 OPEN 一个都不许删改。
4. ts/packages/ui/src/jobs.ts：t017、t021、t094 钉着 kind 与四张表——本片只把 kind 联合末尾加上 "hub-recheck" 并新增 findActiveTask；JobKind 六项、四张 JOB_* 表、状态机、jobView 一个字不动。
5. ts/packages/ui/src/server.ts：只在两批路由里各加一行 hubRecheckRoutes(...)，其余一字不动（t021 钉着 kernelAnsweredRoutes 里有 secretEntryRoutes(）。
6. ts/packages/ui/README.md：见第七节。
7. tests/test_gate_t083_baseline.py：**只许改「门禁推代对照」点名的两行**（test_s06_locked_tests_rewritten 里那条 W2 断言与其提示语，17 → 19）；其余断言一字不动。
8. tests/test_gate_t086_baseline.py：**只许改「门禁推代对照」点名的二十四行**（模块级 docstring 与注释两行、test_s02 的 NEW_COUNT_NOTES 两行与 docstring、提示语两行、test_s05 的 docstring 与四处、test_s06 的 docstring 两行与提示语十行、test_s06 末尾那行钉着 t083 旧断言的 `for piece in (...)`）；其余断言一字不动。
9. 替身 ts/packages/ui/test/fixtures/fake-write-kernel.mjs：只许改第六节点名的五处；SUBACTIONS 的对象字面量一字不动；既有的五档计划一字不动。
10. 前端（desktop/web/**）：本片一个字都不动（界面那一片是 T097 的片 B）。
11. 本片不做真内核用例（真跑 config hub recheck / config hub sweep 要进重活车道、跑几十分钟，不适合做包内检查）：只做替身用例；站主真窗口冒烟由站主另做，不在本片执行端职责内。

### 十、测试（本片新增两个文件）
- ts/packages/ui/test/hub-sweep-routes.test.ts（新文件，照 ts/packages/ui/test/write-config.test.ts 的写法：进程内 createApp + writeRoutes({runner, confirmations, operations})，内核子进程走 test/fixtures/fake-write-kernel.mjs；报告用 support.ts 的 readReport/argvsOf；等子进程起来照 kernel-runner.test.ts 的 waitForBegin 写法，不许固定睡几百毫秒）：
  1. 合法基线：预览 POST /api/v1/preview（action 取 hub.sweep、args 取空对象）→ 200；data.confirmation 是 43 位；令牌原文不出现在响应正文里；data.preview 里 head、last.head、running、pending 原样放行；
  2. 执行：预览拿号后执行 POST /api/v1/hub/sweep，替身报告里的 argv 逐项是 config、hub、sweep、--json、--expect-state=<令牌>（--json 在 --expect-state= 之前；没有 --yes）；成功时 200、ok 为真、data 为 null、output 有内核 --json 的行；操作表里这条的 action 是 hub.sweep、state 是 succeeded；
  3. 退出 4 → 409、exit_code 是 4、操作记 stale；退出 3 → 409、exit_code 是 3、messages 是内核那一行原文、操作记 failed 与 reason exit；
  4. 坏令牌 → 500「内核的预览不合格」、不发确认号（把 FAKE_WRITE_PREVIEW 覆盖成 action 是 hub.sweep 但 state 是别的形状）；
  5. 确认号缺失 / 过期 / 用第二次 / 换了参数 → 409，两种提示原文照旧；
  6. 白名单：合法的 head 与 last.head 原样放行，越界的值（不是 40 位十六进制）遮成 <redacted>。
- ts/packages/ui/test/hub-recheck-routes.test.ts（新文件，同上写法；作业路由要自建 app，把 hubRecheckRoutes 接进去）：
  1. 合法基线：预览 POST /api/v1/preview（action 取 hub.recheck、args 取 task 与 attempt）→ 200；令牌是 v1;task=…;attempt=…；data.preview 里 task_id、attempt、stage、interrupted、attempt_state、run_exit、last_check 的四个叶子、heavy_lane、lane_holder 原样放行；
  2. 确认后起作业：POST /api/v1/hub/tasks/T097/recheck（正文 {attempt, confirmation}）→ 201、正文是 jobView 的八键对象、kind 是 hub-recheck；替身报告里的 argv 逐项是 config、hub、recheck、--task=T097、--attempt=attempt-001、--json、--expect-state=<令牌>；
  3. 作业终态：退出 0 → succeeded、data 是内核 JSON 的八个键（check_ok 为真）；退出 1 → failed、reason 是 exit、data 里 check_ok 为假；退出 3 → failed、reason 是 exit、exit_code 是 3、messages 是内核那一行原文；超时 → timed_out；取消 → cancelled；
  4. 同一个主任务已有在跑的作业 → 409「这个主任务已经有一个重新核验在跑」；别的主任务不受影响；
  5. 确认号缺失 / 过期 / 换了参数（路径里的 task 与预览时不同、或正文多给了 attempt）→ 409，两种提示原文照旧；
  6. canAccept 假 → 503「服务繁忙，请稍后重试」；作业表满 → 503「作业表已满，请稍后重试」。
- ts/packages/ui/test/redaction.test.ts（既有文件）：只**追加一个 describe**（既有 describe 与用例一字不动，不许 skip/only/todo），点名两个例子：
  1. 「preview.head 不是 40 位十六进制被遮成 <redacted>」（同一个 describe 里再断一次 40 位十六进制的 head 原样放行）；
  2. 「last.flaky 逐元素两例」：一个元素不合格被遮成 <redacted>、另一个合格元素原样留着。
- 三个文件都不用 skip / only / todo；测试测真实实现，不把业务逻辑抄一份进测试。

## Steps
1. 读 Repository facts 里的文件，确认签名与基线一致；不一致就停止并报告。
2. writeroutes.ts 的登记与校验（第一节）：WRITE_ACTIONS 加两条；模块级加 HUB_ATTEMPT_RE；validValue 加 attempt 一支（引用那个常量）。
   - 验收：替身用例与 W4 的 400 都绿；风险：把 base 的 TASK_ID_RE（小写 slug）当主任务号；把正则写成第二份或内联进那一支。
3. writeroutes.ts 的 argv 与开放集合（第二节）：buildWriteArgv 加两支、WRITE_ARGV 加两行、OPEN 加两条、PENDING 变空数组、文件头与各处注释里的条数改成 18 / 19 / 20 / 恰好 19。
   - 验收：W1（--yes 豁免）、W2（19 条且与内核集合相等）、W3（基础 argv 干净）全绿；风险：--json 混进基础 argv（W3 会红）。
4. writeroutes.ts 的令牌、预览与 sweep 的执行（第三节）：模块级加两条带锚点的正则、checkPreview 五选一、executeWrite 的 --json 名单加 hub.sweep、runWrite 的退出 3 名单加 hub.sweep、新写路由 api.hub.sweep。
   - 验收：替身用例的 argv 逐项断言、坏令牌 500、退出 4 与退出 3 两条 409 全绿；风险：改写那两句被门禁逐字钉着的比较（必须保持成子串）；把两条正则写进函数体或写成第二份。
5. jobs.ts 的 kind 与查法（第四节）：kind 联合末尾加 "hub-recheck"；新增 findActiveTask；其余一个字不动。
   - 验收：t021 与 t094 的门禁仍绿（R01）；风险：把新 kind 加在 "smoke" 之前（两条正则会失配）。
6. 新文件 ts/packages/ui/src/hubrecheckroutes.ts（第四节）：一条路由、处理链十步、作业时限 10800 秒与覆盖键 job.hub-recheck、七种终态。
   - 验收：hub-recheck-routes.test.ts 绿；风险：把作业 argv 的 --json 与 --expect-state= 次序写反。
7. server.ts：两批路由里各加一行 hubRecheckRoutes(...)。
   - 验收：t021 的门禁仍绿（R01）。
8. redaction.ts 的白名单与投影（第五节）：末尾追加那些叶子、新建 HUB_RECHECK_RESULT_ALLOW 与 hubRecheckResultData、三个新校验器。
   - 验收：redaction.test.ts 的新 describe 绿（合格值原样、越界的遮成 <redacted>）；风险：动了 binding_changes 那 12 行（t031/t019 会红）；给 preview.task_id 加了第二条规则（同一路径要全部通过，会把预览打没）。
9. 替身与既有用例（第六节、第十节、兼容性第 1、9 条）：改 fake-write-kernel.mjs 的五处（预览那支的 recheck 叶子含 task_id）、改 write-argv.test.ts 的五处、改 redaction.test.ts（追加一个 describe，两个点名例子）、新建 hub-sweep-routes.test.ts 与 hub-recheck-routes.test.ts。
   - 验收：四份文件全绿；hub-stop-budget-routes.test.ts 与 write-config.test.ts 一个字都没改、既有用例仍绿；风险：改写既有断言（不许）；替身改到第六处（不许）。
10. README（第七节）：路由表加一行、「写操作」另起两条、条数改成 18、被钉住的句子一字不动。
   - 验收：t042、t076、t080、t083、t086、t089 的 README 断言仍绿（R01）。
11. 门禁那两代（Scope 末尾与门禁推代对照）：照 gate_compat 逐字改 tests/test_gate_t083_baseline.py 的两行与 tests/test_gate_t086_baseline.py 的二十四行，一个字都不多改。
   - 验收：R01 里 t083 与 t086 绿；风险：改了别的行；漏了 t086:797（那一行钉着 t083 的旧断言，漏了 R01 与 G01 同时红）。
12. 跑检查并写报告：跑 Setup 与 Validation commands 里与改动相关的检查，把命令与结果写进执行报告；遇到合同未定义的行为就停下报告。
    - 两条硬规矩：① 遇到合同与既有测试或门禁冲突时不要越界改范围外的文件——写进执行报告的 contract_conflicts，继续做范围内能做的部分；② 临时文件不许写到固定路径，照 AGENTS.md 用 mktemp 建临时目录，用完在同一条命令里删掉。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这一步 V01–V03 结构性必红（基线上也红，还会被当成「基线上该红」放过去）。装依赖之后不要改 ts/package.json、ts/bun.lock（dependency_changes: forbidden）。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。需要截短输出时照执行说明「机器合同摘要」里每条检查的「自检照抄」写法（bash 以 `set -o pipefail;` 开头）。不要把输出写到固定路径；不要自己做变异检查（故意改坏实现）：验收端会在固定候选上做。

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-sweep-routes.test.ts packages/ui/test/hub-recheck-routes.test.ts packages/ui/test/write-argv.test.ts packages/ui/test/redaction.test.ts packages/ui/test/write-routes.test.ts packages/ui/test/hub-stop-budget-routes.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`node node_modules/typescript/bin/tsc -p tsconfig.json` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^$`
- V03（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：3600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t097_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py -q` · cwd：仓库根 · 超时：5700s · 期望退出码：0 · 输出须匹配：`\d+ passed`

（V01 与 V03 的 `--maxWorkers=4 --minWorkers=1` 必须一起给：内核任务书写明 vitest 2.1.8 只给 max 会 RangeError；默认按核数开 worker，每个再起 Python/Node/Bun 子进程，本机 16 核、提交上限 20 GB 跑不下。限并发只走在命令行上，不改 ts/vitest.config.ts。）

## Definition of done
- D01：WRITE_ACTIONS 登记 hub.recheck（必填 task、可选 attempt）与 hub.sweep（无必填键），两个 action 的每一类 400（未知键、缺键、task 不合法、attempt 不是 attempt-NNN）都回固定提示且不起子进程；证据：V01（替身用例的 400 各例、W4 新用例）；目的：形状不对的请求在起子进程之前就被挡住。
- D02：buildWriteArgv 两条分支的 argv 逐项与次序照第二节（config hub recheck --task= [--attempt=]、config hub sweep），基础 argv 不含那四个开关；证据：V01（W1/W3、替身用例的 argv 逐项断言）；目的：argv 拼错内核会拒收。
- D03：OPEN_WRITE_COMMAND_PATHS 19 条且与内核的 --dry-run 集合逐条相等、PENDING_WRITE_COMMAND_PATHS 导出保留且是空数组、NOT_OPEN_WRITE_COMMANDS 不动、文件里的条数写成 18 / 19 / 20 / 恰好 19（17 时代那五种说法一处都不许留）；证据：V01（W2）、G01；目的：开放的写命令必须真的能预览与比对令牌。
- D04：令牌按 action 五选一（hub.recheck 认 v1;task=…;attempt=…、hub.sweep 认 v1;sweep=…、其余三条与 config/local 形状照旧），形状不对回 500「内核的预览不合格」、不发号；三条新正则（含 attempt 那条）都是模块级常量、由使用它的那一支引用；证据：V01（两个替身用例的坏令牌各一例）、G01；目的：令牌比对是防「预览到执行之间被人改了」的唯一闸门。
- D05：hub.sweep 的执行 argv 带 --json 且 --json 在 --expect-state= 之前、基础 argv 里没有 --json、没有 --yes；退出 4 → 409（exit_code 4、操作记 stale）、退出 3 → 409（exit_code 3、messages 是内核那一行原文、操作记 failed 与 reason exit）、退出 2 → 200 且 ok 为假、messages 是内核原文；新写路由 api.hub.sweep 在位（POST、路径正则逐字、不标 public）；证据：V01（hub-sweep-routes.test.ts 的 argv 与两种 409）、G01；目的：界面要靠 exit_code 区分「状态变了」与「已有一份回归在跑或待跑」。
- D06：hub.recheck 的预览走既有的预览路由、令牌形状照内核；确认后起一个 kind 为 hub-recheck 的作业（时限 10800 秒、覆盖键 job.hub-recheck），argv 逐项是 config、hub、recheck、--task=、--attempt=、--json、--expect-state=；回 201 与 jobView 八键；证据：V01（hub-recheck-routes.test.ts 的预览与起作业两例）、G01；目的：核验要在重活车道里跑几十分钟，不能挂在一次同步请求上。
- D07：作业终态七种各有各的样子——退出 0 → succeeded 且 data 是内核 JSON 的八个键；退出 1 → failed、reason 是 exit、data 里 check_ok 为假；退出 2/3/4 → failed、reason 是 exit、exit_code 是内核的退出码、messages 是内核原文；超时 → timed_out；取消 → cancelled；起不了子进程/输出超限/关停 → failed 与既有的三个 reason；证据：V01（hub-recheck-routes.test.ts 的终态各例）、G01；目的：界面要能从作业上看出这次核验过没过、为什么。
- D08：同一个主任务已有未终态的 hub-recheck 作业时回 409；别的主任务不受影响；确认号缺失/过期/用第二次/换了参数都回 409（两种提示原文照旧）；canAccept 不过与作业表满各回 503 带 Retry-After；证据：V01（hub-recheck-routes.test.ts 的 409 与两个 503 各例）、G01；目的：一次只许一个核验，确认号不许被复用。
- D09：白名单逐条登记 recheck 与 sweep 的预览叶子与 recheck 结果的八个键，合格值原样放行、越界的值遮成 <redacted>（带 * 的路径逐元素：坏的是那一个元素，好的那一个原样留着）；preview.task_id 复用既有那一条、不加第二条；binding_changes 那 12 行与其余既有行一字不动、白名单里仍无 state；证据：V01（redaction.test.ts 的新 describe 的两个点名例子、两个替身用例的白名单断言）、V02、G01；目的：二道脱敏既不遮掉合法预览，也不放过越界值。
- D10：既有断言一条不推翻——write-argv.test.ts 只改兼容性第 1 条点名的五处，redaction.test.ts 只追加一个 describe，替身只改第六节点名的五处（字面量之后新加的两行 + stateFor 两支 + 预览一支的叶子 + 两档新计划），tests/test_gate_t083_baseline.py 只改门禁推代对照点名的两行、tests/test_gate_t086_baseline.py 只改门禁推代对照点名的二十四行，其余既有测试文件一个字都没动（不许 skip/only/todo）；ts/packages/ui/test/hub-stop-budget-routes.test.ts 与 write-config.test.ts 一个字都没改且既有用例仍绿；证据：V01、V03、R01、G01、review；目的：既有测试是别的片的契约。
- D11：README 与行为同步——写路由表多一行、「写操作」另起两条讲 hub.sweep 与 hub.recheck 的键、--json、两种令牌、退出码与作业时限、条数改成 18，被逐字钉住的句子一字不动、全文仍有「14 条写路由」、既有段落一字不动；证据：V01、R01、G01；目的：README 是这一片对外的说明，不许与实现对不上。
- D12：所有修改都在允许集合内（改 10 个文件、新增 3 个文件，没有删文件；tests/test_gate_t097_*.py 与别的 tests/test_gate_*、scripts/**、desktop/**、ts/packages/{base,config,contracts,hub}/**、ts/packages/ui/src/{jobroutes,readroutes,routes,app,kernel,kernelenvelope,envelope,operations,confirmations,kernelenv,smokeroutes,secretentry}.ts、ts/packages/ui/test/{harness,support,write-routes,write-config,hub-stop-budget-routes,jobs,jobs-service,smoke-routes,routes-auth}.test.ts、ts/vitest.config.ts、ts/packages/ui/package.json、ts/bun.lock 一个都没动，依赖没变）；证据：scope；目的：越界改文件会让范围检查直接判负。
- D13：没有删除、跳过或弱化既有测试；新增的两个测试文件都有实打实的用例、不用 skip/only/todo；证据：review、V01、V03；目的：既有测试是别的片的契约，不能借机削弱。
- D14：合同正文与实现逐条对得上（不留悬着未定的地方）：action 名逐字 hub.recheck / hub.sweep、路由名 api.hub.sweep 与 api.hub.tasks.recheck、argv 次序、令牌五选一、白名单那些叶子与逐元素语义、替身那五处、门禁那两代（t083 两行、t086 二十四行）；证据：review、V01、V02、G01；目的：下游不用再猜。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 WRITE_ACTIONS 不是 17 个 action、OPEN 不是 17 条、PENDING 不是那两条、内核的 config hub recheck / config hub sweep 解析器变了、两条令牌正则的形状变了、jobs.ts 的 kind 写法变了、smokeroutes.ts 不再是「另建一批路由」的先例）。
- 必须修改允许范围之外的文件才能继续（尤其是要动 scripts/**、desktop/**、ts/packages/{base,config,contracts,hub}/**、别的 tests/test_gate_*、ts/packages/ui/src 的其它源文件、ts/vitest.config.ts、package.json、ts/bun.lock）。遇到这种冲突：不要越界改，写进执行报告的 contract_conflicts，继续做范围内能做的部分。
- 门禁端交付的本片门禁文件（tests/test_gate_t097_baseline.py）与本合同的「写法钉死」（两个 action 名、两条路由名与路径、两种令牌形状、作业 kind hub-recheck、时限 10800 秒与覆盖键 job.hub-recheck、409 与 503 的提示原文、白名单那些叶子）出现实质冲突：停下并报告，不要私自换一种写法绕过。若冲突只出在门禁对「正则写在模块级还是写在 validValue那一支里」这一种形式的要求上（门禁端已知在改的两条断言），按第一节与第三节的写法实现，把那一处写进执行报告的 contract_conflicts，不改门禁文件、不加第二份正则。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如要在本片做界面、要真跑一次核验、要改内核的 recheck 语义）。
- 达到单轮时限（本版单次 3600 秒）。

## Budget
- max_attempts_total: 4（按 task-id `t097-desktop-hub-unstick` 汇总，包括返工版本与片 B；累计已用 0 次）
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 14400（累计已用 0 秒；14400 ≥ 2 倍单次时限，给这一版至少留 2 次 attempt）
- cost_budget: tracking-only（只统计）
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读基线与核对门禁钉住面 15 分钟；writeroutes 的登记、argv、令牌与 sweep 路由 35 分钟；jobs.ts 的 kind 与查法 10 分钟；hubrecheckroutes.ts 的作业路由 35 分钟；redaction 的白名单与投影 20 分钟；替身与既有用例的改动 25 分钟；两个新用例文件 35 分钟；README 10 分钟；门禁那两代 15 分钟（t086 二十四行要逐字照抄）；必要检查（V01–V03、R01、G01）30 分钟；最终报告 10 分钟；总计约 240 分钟，不超过单轮时限（3600 秒）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D14，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里要写清：hub.sweep 与 hub.recheck 的完整 argv（预览与执行各一条，逐项）；令牌五选一的实现位置（三个新正则都是模块级常量）；作业 argv 与七种终态；白名单那些叶子的实际放行/遮蔽结果（举 preview.head 不是 40 位十六进制被遮、last.flaky 逐元素两例）；替身改的五处各是什么；门禁那两代各改了哪几行（t083 两行、t086 二十四行，逐条列出）；git diff --stat 里没有任何 tests/test_gate_*（除 tests/test_gate_t083_baseline.py 与 tests/test_gate_t086_baseline.py 那两代）、scripts/**、desktop/**、ts/packages/{base,config,contracts,hub}/**、ts/vitest.config.ts、ts/bun.lock。
- 遇到合同与既有测试或门禁的冲突：一律写进执行报告的 contract_conflicts（哪一处、合同要求什么、实际是什么），不要越界改文件。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过（改断言的那几处是照新事实改数字与名单，不是删断言）。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不改 tests/test_gate_t083_baseline.py 与 tests/test_gate_t086_baseline.py 里「门禁推代对照」点名的那些行以外的任何一行（这两个文件共二十六行：t083 两行、t086 二十四行）；不改别的 tests/test_gate_*.py（含 tests/test_gate_t097_*.py）；不改 scripts/**、desktop/**、docs/**、ts/packages/{base,config,contracts,hub}/**、ts/packages/ui/src/{jobroutes,readroutes,routes,app,kernel,kernelenvelope,envelope,operations,confirmations,kernelenv,smokeroutes,secretentry}.ts、ts/packages/ui/src/localhttp/**、ts/packages/ui/package.json、ts/vitest.config.ts、ts/vitest.global-setup.mjs、ts/bun.lock。
- 不改 ts/packages/ui/test/ 里除 write-argv.test.ts、redaction.test.ts、fixtures/fake-write-kernel.mjs 之外的任何既有文件（hub-stop-budget-routes.test.ts、write-config.test.ts、write-routes.test.ts 一个字都不许动）；不改 NOT_OPEN_WRITE_COMMANDS；不删 PENDING_WRITE_COMMAND_PATHS 这个导出；不改 PREVIEW_ALLOW 里 binding_changes 那 12 行与其余既有行；不给新写路由加 public 标记；不抽掉 STATE_RE、HUB_REPLY_STATE_RE、HUB_STOP_STATE_RE 与 HUB_BUDGET_STATE_RE；不改 base 的 allowEnum/redactJson/TASK_ID_RE/redactJsonAllowing。
- 不在桌面应用里做界面（desktop/** 一个字都不动）。

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t083_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "    if \"expect(open).toHaveLength(17)\" not in argv_flat:", "new": "    if \"expect(open).toHaveLength(19)\" not in argv_flat:"}
{"file": "tests/test_gate_t083_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "        problems.append(\"W2 应是 expect(open).toHaveLength(17)\")", "new": "        problems.append(\"W2 应是 expect(open).toHaveLength(19)\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "（模块级）", "old": "  条数写成 17 条写路由 / 17 个写 action / 18 条示例 / 恰好 17 条。", "new": "  条数写成 18 条写路由 / 19 个写 action / 20 条示例 / 恰好 19 条。"}
{"file": "tests/test_gate_t086_baseline.py", "test": "（模块级）", "old": "# 旧的条数说法（合同第二节：15 时代的五种一处都不许再出现，改成 17 / 17 / 18；14 时代的四种本来就不在，也不许再出现）", "new": "# 旧的条数说法（合同第二节：15 时代的五种一处都不许再出现，改成 18 / 19 / 20；14 时代的四种本来就不在，也不许再出现）"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s02_argv_and_open_sets", "old": "NEW_COUNT_NOTES = ((\"17 条写路由\", r\"17\\s*条写路由\"), (\"17 个写 action\", r\"17\\s*个写\\s*action\"), (\"18 条示例\", r\"18\\s*条示例\"),", "new": "NEW_COUNT_NOTES = ((\"18 条写路由\", r\"18\\s*条写路由\"), (\"19 个写 action\", r\"19\\s*个写\\s*action\"), (\"20 条示例\", r\"20\\s*条示例\"),"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s02_argv_and_open_sets", "old": "                   (\"恰好 17 条\", r\"恰好\\s*17\\s*条\"))", "new": "                   (\"恰好 19 条\", r\"恰好\\s*19\\s*条\"))"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s02_argv_and_open_sets", "old": "    条数写成 17 条写路由 / 17 个写 action / 18 条示例 / 恰好 17 条；文件头补上两条命令。", "new": "    条数写成 18 条写路由 / 19 个写 action / 20 条示例 / 恰好 19 条；文件头补上两条命令。"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s02_argv_and_open_sets", "old": "            problems.append(f\"writeroutes.ts 里写死的条数「{note}」应按合同第二节改成 17 / 17 / 18\")", "new": "            problems.append(f\"writeroutes.ts 里写死的条数「{note}」应按合同第二节改成 18 / 19 / 20\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s02_argv_and_open_sets", "old": "            problems.append(f\"writeroutes.ts 里写死的条数应有「{note}」（合同第二节：17 条写路由、17 个写 action、18 条示例、恰好 17 条）\")", "new": "            problems.append(f\"writeroutes.ts 里写死的条数应有「{note}」（合同第二节：18 条写路由、19 个写 action、20 条示例、恰好 19 条）\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s05_readme", "old": "    --reason-b64、执行这一支带 --json、两种令牌、退出 3 转 409 与 exit_code，条数改成 17；「已知限制」里的条数改成 17、名单补上 hub reply /", "new": "    --reason-b64、执行这一支带 --json、两种令牌、退出 3 转 409 与 exit_code，条数改成 18；「已知限制」里的条数改成 18、名单补上 hub reply /"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s05_readme", "old": "        if re.search(r\"17条写路由\", body) is None:", "new": "        if re.search(r\"18条写路由\", body) is None:"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s05_readme", "old": "            problems.append(\"README「写操作」一节里没被钉住的条数应改成「17 条写路由」\")", "new": "            problems.append(\"README「写操作」一节里没被钉住的条数应改成「18 条写路由」\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s05_readme", "old": "        if re.search(r\"写路由覆盖17条\", limits_flat) is None:", "new": "        if re.search(r\"写路由覆盖18条\", limits_flat) is None:"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s05_readme", "old": "            problems.append(\"README「已知限制」里的「写路由覆盖 N 条」应改成 17\")", "new": "            problems.append(\"README「已知限制」里的「写路由覆盖 N 条」应改成 18\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "    标题改成「= 17 条」、expect(open).toHaveLength(17)、「两张表合起来比内核集合、互不相交」的写法保留、注释补「config hub stop、config hub budget 已挪进开放集合」；", "new": "    标题改成「= 19 条」、expect(open).toHaveLength(19)、「两张表合起来比内核集合、互不相交」的写法保留、注释补「config hub stop、config hub budget 已挪进开放集合」；"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "    W2 那个 it 的标题改成「恰好 17 条」；W3 的示例加两条且四个禁用开关不变；W4 的 action 名单加两条（字典序 hub.budget < hub.reply < hub.set < hub.stop）；", "new": "    W2 那个 it 的标题改成「恰好 19 条」；W3 的示例加两条且四个禁用开关不变；W4 的 action 名单加两条（字典序 hub.budget < hub.reply < hub.set < hub.stop）；"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "        problems.append(\"W2 的 expect(open).toHaveLength(15) 应改成 17\")", "new": "        problems.append(\"W2 的 expect(open).toHaveLength(15) 应改成 19\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "    if \"expect(open).toHaveLength(17)\" not in argv_flat:", "new": "    if \"expect(open).toHaveLength(19)\" not in argv_flat:"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "        problems.append(\"W2 应是 expect(open).toHaveLength(17)\")", "new": "        problems.append(\"W2 应是 expect(open).toHaveLength(19)\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "        problems.append(\"W2 的 describe 标题里的「= 15 条」应改成 17\")", "new": "        problems.append(\"W2 的 describe 标题里的「= 15 条」应改成 19\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "    if \"=17条\" not in argv_flat:", "new": "    if \"=19条\" not in argv_flat:"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "        problems.append(\"W2 的 describe 标题应是「= 17 条」\")", "new": "        problems.append(\"W2 的 describe 标题应是「= 19 条」\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "        problems.append(\"W2 那个 it 的标题「OPEN_WRITE_COMMAND_PATHS 恰好 15 条」应改成「恰好 17 条」（标题与断言不许打架）\")", "new": "        problems.append(\"W2 那个 it 的标题「OPEN_WRITE_COMMAND_PATHS 恰好 15 条」应改成「恰好 19 条」（标题与断言不许打架）\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "    if \"恰好17条\" not in w2_flat:", "new": "    if \"恰好19条\" not in w2_flat:"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "        problems.append(\"W2 那个 it 的标题应是「OPEN_WRITE_COMMAND_PATHS 恰好 17 条」\")", "new": "        problems.append(\"W2 那个 it 的标题应是「OPEN_WRITE_COMMAND_PATHS 恰好 19 条」\")"}
{"file": "tests/test_gate_t086_baseline.py", "test": "test_s06_locked_tests_rewritten", "old": "    for piece in ('((\"preview\", \"type\"), (\"enum\", (\"回复\", \"停止\")))', \"expect(open).toHaveLength(17)\"):", "new": "    for piece in ('((\"preview\", \"type\"), (\"enum\", (\"回复\", \"停止\")))', \"expect(open).toHaveLength(19)\"):"}
```
