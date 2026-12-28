# TASK: t118-jev-two-pass-probing-j1

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: bc62715c83e614b60def624503fefdb01c46dabf
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在 `@themis/hub` 新增物理隔离的 DoD/File 两轴粗细两级微切片探针模块 `ts/packages/hub/src/jev-two-pass.ts`，接入 `runJev` 的 Pass 1 出站预算（6000/5600/19200 码点边界、先脱敏再序列化测量）与零自由文本热力定位；同时打通 `3j-jev`/`6j-jev` gating 拦截后的 `2-contract`/`5-exec` 返工（`guardRework` 放行、`carrySource` 以 `jev_gating` 接手已过检查的候选、`startRework` 强制升版并把锁定英文判据、题号、概率串与热力写入动态 `## Rework` 节），保持 T112 精确调用、advisory 文案、IT-06D 调用次数与全部活跃变异锚点不变。

## Non-goals
- 不实现 J2 的公平配额 Diff 打包器 `buildBalancedDiffExcerpt`、`SMALL/MEDIUM/LARGE` 动态阈值与大任务降假阳性；本片只保留 `probeWatermark`/`effectiveReview` 参数入口。
- 不实现 J3 的审核端快照脱敏、同源绑定或 `jev_advisory_rebuttals`。
- 不改 `ts/packages/config`（含 `decisions.ts` 的 `POINTS` 白名单、`decisions-client.ts`、`Settings` 默认值）；不改 `ts/packages/broker`、`scripts/hub/schemas/**`、`scripts/hub/worker.md`、`scripts/hub/coordinator.md`、`ts/packages/hub/src/prompt.ts`、`ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/navigation.ts`。
- 不改 `plugins/decisions/**`、`scripts/hub/questions/**` 等锁定题库文件；不改 `ts/mutations/*.ts.json`；不改任何既有 `tests/test_gate_*_baseline.py` 或既有 `ts/packages/hub/test/*.test.ts`。
- 不改 JEV 的 action 阈值判定、`gated_blocked` 语义与 `guardStart` 现有拦截行为；不把 JEV 参考升级成门禁；不改 `DYNAMIC_SECTION_RE`。
- 不为 6j 的 `executor-report.json` 生产端新增写入字段；只对执行端已写出的可选结构做 Fail-Open 消费。
- 不改前端、桌面端、Schema、Broker、提示词或依赖版本。

## Repository facts
- 入口与调用链：
  - `ts/packages/hub/src/runexec.ts`：`runJev`（约第 1406–1494 行）构造 3j/6j 状态并调用一次 `deps.ask`，写入 `ts.jev[suffix]` 与 `.agent/mailbox/tasks/<T>-<suffix>/report.md`；`JEV_CONTEXT_CHARS = 8000`；第 1418 行精确语句 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 与 `state` 中的 `[\"contract_markdown\", contractMd]` 由 T112 静态钉住；第 504 行 `DYNAMIC_SECTION_RE` 只匹配 `Rework|Retry|Tombstone`；`startRework`（约第 346–470 行）的 `blockers` 分支只认 `audit`/`upstream`/其他，升版条件为 `dispatched || why === \"audit\"`；`askSession` 调 `pyItem(battery, \"id\"|\"version\"|\"sha256\"|\"questions\"|\"thresholds\")`；`JEV_STUCK`/`reportJevStuck` 在文件末尾。
  - `ts/packages/hub/src/taskstate.ts`：`jevGatingBlock(ts, \"3j-jev\"|\"6j-jev\")` 为文件内私有函数，只在 `jevModeOf(ts) === \"gating\"` 且对应 `ts.jev[stage].gated_blocked` 真值时返回拦截文案；`guardRework` 的 `2-contract`/`3-gate-pre` 分支与 `5-exec` 分支当前都没有 gating 放行；`MAX_STAGE_REWORKS`、`attempts_left`、`gate_claim`、墓志铭与零进展检查都在阶段分支之前。
  - `ts/packages/hub/src/exec.ts`：`carrySource`（约第 322–339 行）在 `pyTruthy(runDir)` 块内先判 `getState(path) === \"ABANDONED\"`（第 333 行，变异锚点 E21），再算 `unfinishedWhy(path)`（第 334 行）并返回 `why !== null && carryable(path, reworkCommits(ts)) ? [path, why] : null`（第 335 行，变异锚点 E22）；`carryable` 要求状态是 `TIMEOUT`/`NEEDS_REVIEW`、`candidate.patch` 非空且有 `scope.json`、`violations` 为空、并有 `latestChecks`；`reworkSection`（约第 768–829 行）的说明行有 `failed`/`cutoff`/`crashed`/`upstream`/`rewrite` 分支，标题链以 `if (why === \"timeout\" || why === \"cutoff\" || why === \"failed\" || why === \"crashed\")` 开头、`else if (why === \"rewrite\")`（锚点 T05）、`else if (why === \"upstream\")`、`else` 结尾；`if (why === \"rewrite\") {`（锚点 T04）与 `if (why === \"crashed\") {`（锚点 T19）原文行必须保留。
  - `ts/packages/hub/src/navigation.ts`：`prepareContractForJev(rawContractMd, maxChars = 8000)` 先剥动态节再压缩低优先级章节，输出 ≤ maxChars 码点；T112 门禁已存在。
  - `ts/packages/hub/package.json`：`exports` 现有 `./navigation`、`./runexec`、`./taskstate`、`./exec` 等全部入口，尚无 `./jev-two-pass`。
  - 锁定题库：`scripts/hub/questions/contract-screen.json`（`id=contract-screen`、`version=1.0.0`、`thresholds={review:0.35, action:0.70, severity_action:2.0}`；`noul` 题为 `direction_mismatch`、`scope_expansion`、`unverifiable_done`，另有 `score` 题 `risk`）；`plugins/decisions/questions/report-screen.json`（`id=report-screen`、`version=1.0.0`、同阈值；`noul` 题为 `claims_unsupported`、`chose_interpretation`、`scope_creep`、`weakened_tests`，另有 `score` 题 `severity`）。`loadBatteries`/`batteryDict` 产出的 `PyDict` 含 `id`、`version`、`description`、`state_fields`、`questions`、`labels`、`thresholds`、`sha256`、`path`。
  - 脱敏与出站：`ts/packages/base/src/secrets.ts:421-467` 的 `decisionsRedact(text, limit = 4000)` 与 `redactState(value, limit = 6000)` 递归克隆 Map/数组并对单串按码点取头尾（超 6000 时变成 `头3000 + \"\\n[...]\\n\" + 尾3000`，共 6007 码点）；`ts/packages/config/src/decisions-client.ts:385-475` 的 `Session.ask` 再调用一次 `redactState(state)`，用 `dumps(redacted, { ensureAscii: false, separators: [\",\", \":\"] })` 序列化，`state_chars > settings.max_state_chars`（默认 `20000n`）返回 `no_opinion(state_too_large)`，`settings.points` 只含传入 `battery.id` 时本地白名单通过；请求体只含 `state`、`model` 与 `questions` 的 `type`/`instructions`/`criteria`，不发送 `battery.id/version/sha256`，返回校验只遍历传入的 `battery.questions` 子集。
  - 测试：`ts/packages/hub/test/hub-it06.test.ts:478-642` 的 IT-06D 让 `tAdv`/`tGate` 共用 `calls` 数组，候选夹具是 `definition_of_done: [\"done\"]`（字符串）与 `scope: { allowed_modified_files: [\"README.md\"] }`（1 个文件），硬断言 `calls[0].settings.mode === \"shadow\"`、`calls[1].settings.mode === \"on\"`、advisory 的 `需协调人决定` 逐字为 `无（JEV 只是参考，门禁不读）`、`calls[0].state` 的 `contract_goal`/`planned_goal`/`contract_markdown` 仍含 `GOAL_END`/`_END`；`tests/test_gate_t112_baseline.py:382-410` 静态断言 `DYNAMIC_SECTION_RE` 仍匹配 `Rework|Retry|Tombstone`、`runexec.ts` 含精确串 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`、`ts/packages/hub/package.json` 的 `exports[\"./navigation\"] === \"./src/navigation.ts\"`。
  - 活跃变异锚点（必须保持原文出现次数不变）：`ts/mutations/hub-a.ts.json` 的 A13–A28（`taskstate.ts`）；`hub-g1.ts.json` 的 E01–E55 中命中 `exec.ts` 的条目（含 E21、E22）；`hub-carry-rewrite.ts.json` 的 T01–T05（`exec.ts`）；`hub-carry-rewrite-cmd.ts.json` 的 T08；`hub-carry-rewrite-run.ts.json` 的 T10、T11（`runexec.ts`）；`hub-r233.ts.json` 的 T17、T18、T19；`hub-r232.ts.json` 的 T13；`hub-check-limits.ts.json` 的 C06；`hub-jev-stuck*.ts.json` 与 `hub-jev-detail*.ts.json` 对 `runexec.ts` 末尾 `JEV_STUCK`/`reportJevStuck` 的锚点。`ts/packages/contracts/test/mutation-specs.test.ts` 会按文件统计每条 `old` 出现次数，`source-hygiene.test.ts` 会扫描 `ts/packages` 与 `ts/mutations` 的不可见字符。
- 工具链与锁文件：TypeScript 6.0.3（`ts/package.json` 的 `typecheck = tsc -p tsconfig.json`）+ Bun 1.4.2；锁文件 `ts/bun.lock`；`ts/packages/hub/test`、`ts/packages/config/test`、`ts/packages/contracts/test` 均用 `bun:test`（不是 vitest），本任务没有 vitest 检查。
- 基线检查：合同端只读核对了上述源码、题库、T112 静态/动态门禁、IT-06D 夹具与 `ts/mutations` 命中本 Scope 文件的锚点；未运行任何测试命令。合同检查在基线上的结果由内核基线检查记录给出，执行端不必在动手前另跑整套测试。

## Scope
- allowed_modified_files:
  - ts/packages/hub/package.json
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/src/exec.ts
  - ts/packages/hub/src/jev-two-pass.ts
  - ts/packages/hub/test/jev-two-pass-probing.test.ts
- allowed_new_files:
  - ts/packages/hub/src/jev-two-pass.ts
  - ts/packages/hub/test/jev-two-pass-probing.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t118_*.py
  - tests/test_gate_t*_baseline.py
  - ts/mutations/*.ts.json
  - ts/packages/config/**
  - ts/packages/broker/**
  - scripts/hub/schemas/**
  - scripts/hub/questions/**
  - scripts/hub/worker.md
  - scripts/hub/coordinator.md
  - plugins/decisions/**
  - ts/packages/hub/src/navigation.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/test/hub-it06.test.ts
  - ts/packages/hub/test/audit-equivalence-rulings.test.ts
  - ts/packages/hub/test/audit-pre-stub-matrix.test.ts
  - ts/packages/hub/test/audit-structured-blockers.test.ts
  - ts/packages/hub/test/check-guards-monotonicity.test.ts
  - ts/packages/hub/test/contract-fanout-probe.test.ts
  - ts/packages/hub/test/exec-brief-forwarding.test.ts
  - ts/packages/hub/test/gate-claim-triage.test.ts
  - ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts
  - ts/packages/hub/test/gate-pre-sentinel.test.ts
  - ts/packages/hub/test/public-surface-gate.test.ts
  - ts/packages/hub/test/repo-navigation.test.ts
  - ts/packages/hub/test/self-iterate.test.ts
  - ts/packages/hub/test/single-model-reuse.test.ts
  - ts/packages/hub/test/station-ballot.test.ts
  - ts/packages/hub/test/tombstone-reset.test.ts
  - ts/packages/hub/test/turn-policy.test.ts
  - desktop/**
- dependency_changes: forbidden（只向 `ts/packages/hub/package.json` 的 `exports` 追加 `./jev-two-pass`，不增删依赖、脚本或锁文件）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 1. 已核实的外部协议与出站不变量
- 已核实：TypeSafe `/v1/systemone` 的 `Session.ask` 请求体只含 `state`、`model` 与传入 `questions` 的 `type`/`instructions`/`criteria`，不发送 `battery.id`/`version`/`sha256`；`battery` 的 `id`/`version`/`sha256`/`thresholds` 只在本地用于 `settings.points` 白名单校验与账本记录，返回校验只遍历传入的 `battery.questions` 子集。因此 `sliceBattery` 用 `PyDict`（`new Map<string, PyValue>()`），保留原锁定题库的 `id`/`version`/`sha256`/`thresholds` 且 `questions` 只含触发子集，在本地与服务端均合法兼容。
- 出站边界：`contract_markdown` 取 `prepareContractForJev(mdText, 8000)` 的返回原值不变；当 `codePoints(contractMd).length > 6000` 时对 3j/6j 都附 `contract_middle_excerpt = contractMd 码点.slice(2950, 总码点数 - 2950).join(\"\")`；`exec_summary` 与 `diff_summary` 单串各自截到 ≤ 5600 码点；整个出站 `state` 经 `packJevStateWithinCap(state, 19200)` 后，按 `Session.ask` 同款 `redactState` + `dumps(..., { ensureAscii: false, separators: [\",\", \":\"] })` 测得的码点数 ≤ 19200（小于 `max_state_chars = 20000n`）。`planned_goal`、`contract_goal` 仍各自 ≤ 8000 码点，不新增截断。

### 2. 新模块 `ts/packages/hub/src/jev-two-pass.ts`（公开入口见合同 `## Public surface`）
文件由 `ts/packages/hub/package.json` 的 `exports` 只追加 `\"./jev-two-pass\": \"./src/jev-two-pass.ts\"` 登记；模块可导入 `@themis/base/*`、`@themis/config/decisions` 的 `type Settings`、`@themis/dispatcher/*` 等既有包；不导入 `runexec.ts`（避免循环依赖），只用 `## Public surface` 列出的导出签名；内部辅助函数不导出。

#### 2.1 `extractContractMiddleExcerpt(contractMd: string): string | null`
- 按 Unicode 码点计长（非 BMP 算 1 个）；`<= 6000` 返回 `null`；`> 6000` 返回 `codePoints(contractMd).slice(2950, len - 2950).join(\"\")`（8000 码点输入时恰 2100 码点；6001 码点输入时 101 码点）。纯函数，不改入参。

#### 2.2 `splitPatchByFile(patchText: string): Map<string, string>`
- 按 `diff --git a/<p> b/<p>` 头切块：每块从匹配 `^diff --git a/(.+) b/(.+)$` 的行开始，到下一个 `diff --git ` 行之前或文本末尾；`Map` 键为第二个捕获组（目标侧路径），值是该块原文（保留块内换行与行尾换行）；头行不匹配该正则的块忽略；同一路径多块时按出现顺序拼接为一块值。
- 单块码点数 ≤ 5600 时原样返回；超过 5600 时按确定性规则截断且结果码点数严格 ≤ 5600、不得复制或虚构业务行：先把第一个以 `@@` 开头的行之前的前导行（`diff --git`/`index`/`---`/`+++` 等）尽量保留（前导行本身超 5600 时只取前导行前 5600 码点并结束）；随后按顺序逐个 Hunk（每个从一行 `@@` 起，到下一个 `@@` 行之前或块尾）：整块 Hunk 能放进剩余预算就整块保留；放不下时只保留该 Hunk 的 `@@` 头行（若能放进预算），然后停止，丢弃该 Hunk 正文与之后全部 Hunk（含其 `@@` 头）。
- 输入为空、空白或不含任何 `diff --git` 块时返回空 `Map`；纯函数，不改入参。

#### 2.3 `packJevStateWithinCap(state: PyDict, maxChars?: number): PyDict`
- `maxChars` 缺省 19200；先深克隆 `state`（Map/数组逐层新建，原 `state` 不被原地修改），再调用 `@themis/base/secrets` 的 `redactState(cloned)` 取 `[redacted]`；用 `pyLen(dumps(redacted, { ensureAscii: false, separators: [\",\", \":\"] }))`（码点数）测量，测量口径与 `Session.ask` 的 `state_chars` 逐字节同源。
- 若测量值 ≤ `maxChars`，原样返回 `redacted`（常规合同不被触碰；对同一输入二次调用结果相同）。
- 若超限，按固定顺序逐个缩减字段：`contract_middle_excerpt`、`exec_summary`、`diff_summary`、`planned_goal`、`contract_markdown`。对当前字段（值为字符串且存在时）：计算 `excess = 测量值 - maxChars` 与当前码点数 `n`，保留 `keep = max(0, n - excess)` 个头部码点；`keep === 0` 时从 Map 删除该键；每次缩减后重新测量，直到 ≤ `maxChars` 再处理下一个字段。删除一个字符串字段必使序列化码点数至少减少 `excess`（每个码点在 JSON 中至少占 1 个字符），因此该循环必然终止且不会留下超长串。
- 若五个字段都处理完仍超限（极端输入），按固定顺序整体删除顶层键直到 ≤ `maxChars`：`definition_of_done`、`observations`、`contract_scope`、`contract_goal`、`contract_summary`、`executor_report`；任何情况下不得抛错，`maxChars >= 2` 时最终结果必满足序列化码点数 ≤ `maxChars`。
- 返回的是已脱敏、已压到上限的 `PyDict`；调用方把它交给 `deps.ask` 时，`Session.ask` 的二次 `redactState` 对长度 ≤ 6007 的字符串是幂等的（6007 码点串再截仍为同串），所以 `state_chars` 等于上述测量值且 ≤ 19200。

#### 2.4 轴与切片（`runCoarseToFineProbing`）
- 输入 `CoarseToFineProbeInput` 见 `## Public surface`；`suffix` 只取 `\"3j-jev\"` 或 `\"6j-jev\"`；`state` 是 `runJev` 构造的基础状态（未脱敏、未打包）；`pass1Result` 是 Pass 1 的 `deps.ask` 返回；`executorReportJson` 是 `executor-report.json` 解析值（3j 传空 `Map`）；`patchText` 是 `candidate.patch` 原文（3j 传 `\"\"`）；`settings` 是 Pass 1 已配置的 `Settings`（只作模板，不得改动原对象）；`ledger`/`context` 是 Pass 1 的账本路径与上下文 `Map`（含 `task`、`stage`）；`deadlineMs` 是墙钟截止（`runJev` 传 `startedMs + 20000`）；`nowMs` 缺省 `Date.now`；`probeWatermark` 缺省 `0.52`；`effectiveReview` 缺省取 `battery.thresholds.review`（锁定题库为 `0.35`）。
- 轴映射（只认 `type === \"noul\"` 的题；`score` 题不参与）：
  - `3j-jev`：DOD 轴 = `direction_mismatch`、`unverifiable_done`；FILE 轴 = `scope_expansion`。
  - `6j-jev`：DOD 轴 = `claims_unsupported`；FILE 轴 = `scope_creep`、`chose_interpretation`、`weakened_tests`。
- 触发题：按 `battery.questions` 键的码点升序遍历题名，答案取 `pass1Result.answers[name]`；当答案为 `Map` 且 `type === \"noul\"` 且 `noul` 是有限 `number` 且 `>= probeWatermark` 时记为该题已触发并记住概率（Pass 1 概率）。表外题名忽略。
- 状态判定顺序（`localization_status` 写入返回 Map 与 `ts.jev[suffix]`）：
  1. `pass1Result` 非 `Map` 或 `status !== \"answered\"` → `\"NOT_ANSWERED\"`，不发起任何切片调用，`heatmaps` 空 `Map`，`hotspots` 空数组；
  2. 没有触发题 → `\"LOW_WATERMARK\"`；
  3. 计算 `remMs = deadlineMs - nowMs() - 1200`；`remMs < 4000` → `\"SKIPPED_TIME_BUDGET\"`（不发起切片调用）；
  4. 否则按轴构造候选切片（2.5）：若所有触发题所属轴的候选切片数都 `< 2` → `\"SINGLE_SLICE\"`（不发起任何 `deps.ask`；候选数恰为 1 的轴做 2.7 的本地归因）；
  5. 否则对候选数 ≥ 2 的所有轴的所有切片，在一个 `Promise.all` 里并发调用 `deps.ask`，状态记 `\"PROBED\"`；候选数恰为 1 的另一轴仍只做本地归因、不发调用。
- 返回 `PyDict`，只含三个键：`localization_status`（string）、`heatmaps`（`PyDict`：题名 → 数组）、`hotspots`（数组）。

#### 2.5 候选切片构造（物理隔离）
每个切片状态都是 `state` 的深克隆（Map/数组逐层新建，基础 `state`、`battery`、`pass1Result`、`settings` 均不得被修改），且各切片状态互不共享可变对象。
- DOD 轴候选：
  - 从 `state.get(\"definition_of_done\")` 提取：只认 `instanceof Map` 且 `id` 为非空字符串（`pyStrip` 后非空）的条目，按数组原顺序；字符串条目或非 Map 条目直接跳过（历史字符串 DoD 夹具不得抛错，且候选数按 0 计）。
  - 元数据 DoD 过滤：令 `triggeredDodQs` 为该轴已触发题名集合；当 `direction_mismatch` 不在其中（即 `triggeredDodQs` 是 `{unverifiable_done, claims_unsupported}` 的非空子集）时，跳过 `evidence` 为元数据的条目：`evidence` 是字符串或字符串数组，去空白后非空且每个元素都属于 `{\"scope\", \"review\"}`。
  - 6j 聚焦：从 `executorReportJson` 收集标 `done` 的 id（`dod` 数组里 `status === \"done\"` 的 Map 项的 `id`；`dod_evidence_map` Map 里值为 Map 且 `status === \"done\"` 或 `done` 真值时的键）；若 `done` id 集合与候选 id 有交集，则只保留交集里的候选，否则（没有报告、无 `dod`/`dod_evidence_map`、或交集为空）保留全部候选（Fail-Open）。
  - 切片数与命名：`<= 8` 条时每条独立切片，`slice_id` 与 `label` 都等于条目的 `id`（`pyStrip` 后原样）；`> 8` 条时前 7 条按原顺序独立成片（`slice_id`/`label` 仍为条目 `id`），其余合并为第 8 片：`slice_id = \"D_REST\"`，`label = \"D_REST(\" + 其余条目 id 按原顺序用 \",\" 连接 + \")\"`。
  - 切片状态：`definition_of_done` 只含本切片条目（`D_REST` 含其余全部条目），每个条目是原条目的深克隆；6j 另外：把 `executor_report` 克隆为 Map，并把 `dod_evidence_map` 键设为只含本切片候选 id 的新 Map（值取 `executorReportJson.dod_evidence_map[id]`，没有则取 `dod` 数组里同 id 的 Map 项；找不到任何一项时删除该键）；若从 `executorReportJson` 的 `dod[].files` 或 `dod_evidence_map[id].files` 拿到字符串路径数组，且其中有路径命中 `splitPatchByFile(patchText)` 的键，则把切片状态的 `diff_summary` 设为这些命中文件块按文件列出顺序拼接后截到 ≤ 5600 码点的字符串（`D_REST` 按成员候选顺序汇总去重）；否则保留克隆自基础状态的 `diff_summary` 原值。3j 不改 `executor_report`/`diff_summary`。
- FILE 轴候选：
  - `3j-jev`：取 `state.get(\"contract_scope\")`（Map）的 `allowed_modified_files` 与 `allowed_new_files`（数组）里的字符串，先去空白，跳过空串、`\"无\"` 与含 `*` 或 `?` 的模式，按“先 allowed_modified_files、后 allowed_new_files”的列表顺序去重（保留首次出现）。`<= 8` 个时每个文件独立成片，按顺序编号 `F01`、`F02`…（两位零填充、1 起），`slice_id` 为编号、`label` 为文件路径；`> 8` 个时前 7 个独立成片（`F01`..`F07`），其余合并为 `slice_id = \"F_REST\"`、`label = \"F_REST(\" + 其余路径按原顺序用 \",\" 连接 + \")\"`。切片状态的 `contract_scope` 是该切片的克隆：`allowed_modified_files`/`allowed_new_files` 只保留属于本切片的成员（各自维持原列表归属与顺序），另一列表为空数组。
  - `6j-jev`：取 `state.get(\"observations\")`（Map）的 `changed_files`（字符串数组），按原顺序去重且跳过空串。`<= 8` 个时按顺序独立成片 `F01`..`Fnn`（`label` 为路径）；`> 8` 个时按“变更行数降序、同数按路径码点升序”排序取前 7 个独立成片 `F01`..`F07`（`label` 为路径），其余合并为第 8 片 `slice_id = \"F_REST\"`，`label = \"F_REST(\" + 其余路径按父目录码点升序、同目录按路径码点升序用 \",\" 连接 + \")\"`。变更行数 = 该文件在 `splitPatchByFile(patchText)` 块中，以 `+` 开头（排除 `+++`）的行数加上以 `-` 开头（排除 `---`）的行数；没有块按 0 计。切片状态的 `observations` 克隆后把 `changed_files` 只替换为本切片文件列表（`F_REST` 用上述分组顺序的其余路径）；`diff_summary` 替换为本切片文件的块拼接（单文件取其块；`F_REST` 按分组顺序拼接）后截到 ≤ 5600 码点；没有对应块时删除切片状态的 `diff_summary` 键。
- 切片子题库（每个轴各构造一个）：新建 `Map<string, PyValue>()`，先深克隆原 `battery` 除 `questions` 外的全部顶层键（保留 `id`、`version`、`sha256`、`thresholds`、`labels`、`description`、`state_fields`、`path` 原值）；`questions` 设为新 `Map`，只放入该轴已触发题名（码点升序）及其原题对象深克隆；题对象的 `type`、`instructions`、`criteria`（含 `true`/`false` 原文）、`label` 逐字不变，不得改写或生成英文。
- 切片调用参数：`sliceSettings` 是 Pass 1 `settings` 的浅拷贝新对象（`mode`/`configured_mode`/`reason`/`model` 等全部字段照抄，不改原 `settings` 对象），只改 `points = [sliceBattery.id]`、`budget_seconds = Math.max(0.1, remMs / 1000)`、`timeout_seconds = Math.min(4.0, budget_seconds)`；`sliceContext = new Map([...input.context, [\"probe_pass\", \"fine_slice\"], [\"slice_axis\", \"dod\"|\"file\"], [\"slice_id\", sliceId]])`；`sliceStateForCall = packJevStateWithinCap(sliceState)`。调用顺序与 `Promise.all` 数组顺序：先 DOD 轴各切片（按切片顺序），后 FILE 轴各切片（按切片顺序）。

#### 2.6 切片结果、热力与热点（零自由文本）
- 每个切片 `deps.ask` 的结果（或抛错）在各自 `Promise.all` 分支里吸收：结果非 `Map`、`status !== \"answered\"`、`answers` 非 `Map`、或抛错时，该切片不产出任何概率条目（Fail-Open，不得丢 Pass 1 结果、不得向外抛错）。
- 对成功切片的每个已触发题 `q`：取 `answers.get(q)`；仅当它是 `Map`、`type === \"noul\"` 且 `noul` 为有限 `number` 时，记一条概率；否则跳过。
- 热力条目是 `Map`，键顺序恰为 `slice_id`（string）、`label`（string）、`prob`（number）；数组按切片顺序排列。`heatmaps` 是 `Map<string, PyValue>`，只收有 ≥1 条概率的题名，键按码点升序；值为条目数组。
- 单切片本地归因：某轴候选切片数恰为 1 且该轴有已触发题时，不调用 `deps.ask`，对该轴每个已触发题写入一条条目，`prob` 取 Pass 1 该题概率。
- 概率串：某题的格式化热力串 = 条目按切片顺序映射 `` `${slice_id}: ${pyFixed(prob, 2)}` `` 后用 `\", \"` 连接（例如 `D01: 0.09, D02: 0.12, D03: 0.88, D04: 0.11`）。
- `hotspots`：汇总 `heatmaps` 中 `prob >= effectiveReview` 的 `(question, entry)`；按 `prob` 降序、并列时 `question` 码点升序、再并列时 `slice_id` 码点升序排序，取前 3 条；每条是 `Map`，键顺序恰为 `question`（string）、`slice_id`（string）、`label`（string）、`prob`（number）、`confidence`（number = `Math.abs(2 * prob - 1)`）、`rebuttal_id`（string = `` `${question}.${slice_id}` ``）。不足 3 条按实际；没有则空数组。不发明“凑热度”的概率。

#### 2.7 `formatJevGatingReworkBlockers(record: PyValue, battery: PyValue): string`
- 纯函数；`record` 为 `ts.jev[\"6j-jev\"]`（可为任意 `PyValue`），`battery` 为锁定 `report-screen` 题库 `PyDict` 或 `null`。全程零自由生成文本：只输出固定中文模板、题号、锁定题库英文 `criteria.true`、格式化概率与标签。
- `record` 不是 `Map` 时直接返回固定单行 `- 6j-jev 未记录具体拦截项（无 action_criteria 与热力数据）`。
- `record` 是 `Map` 时返回按 LF 连接的行（无末尾换行），行顺序与格式固定：
  1. 首行固定：`- 6j-jev（gating 模式）触发 action 阈值，以下为内核结构化探针结果（零自由文本）：`
  2. `- 拦截条目：` 后接 `record.action_flags`（字符串数组）以 `\"、\"` 连接；缺省/空/非数组写 `（未记录）`；
  3. 题号与英文判据：取 `record.action_criteria`（Map）的键按码点升序；每个题名一行 ``- 题号 <q>：英文判据 criteria.true = <criteria>``，其中 `<criteria>` 优先取 `record.action_criteria.get(q)` 的非空字符串，否则从 `battery.questions[q].criteria.true` 取非空字符串，仍没有写 `（未找到锁定判据）`；`record.action_criteria` 不是 Map 或无键时写单行 `- 题号：（无 action_criteria 记录）`；
  4. 热力：若 `record.heatmaps` 是 Map 且有键，按题名码点升序每个一行 ``- 热力 <q>：<slice_id>: <prob2>, ...``（同 2.6 的格式化串，只收条目为 Map 且 `slice_id` 为字符串、`prob` 为有限 number 的项）；否则写单行 `- 热力：（无微切片热力记录）`；
  5. 热点：若 `record.hotspots` 是数组，按数组顺序每个 Map 项一行 ``- 热点 <question> → <slice_id>（<label>）= <prob2>（confidence <conf2>；rebuttal_id <rebuttal_id>）``（`<prob2>`/`<conf2>` 用 `pyFixed(值, 2)`，`confidence` 缺省时按 `Math.abs(2*prob-1)` 算），字段缺失/类型不符的项跳过；没有热点项时不输出热点行。

### 3. `runJev` 接线（`ts/packages/hub/src/runexec.ts`）
- `JEV_CONTEXT_CHARS = 8000`、`DYNAMIC_SECTION_RE`（只匹配 `Rework|Retry|Tombstone`）、`JEV_STUCK`、`reportJevStuck` 以及被 T112/变异清单锚定的既有行原文一律不动；第 1418 行精确语句 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 与 `state` 中 `[\"contract_markdown\", contractMd]` 原样保留。
- 6j 分支：`execSummaryMd` 与 `diffExcerpt` 的码点上限从 `JEV_CONTEXT_CHARS` 改为 5600（`pyStrip(readText(...))` 后按码点取前 5600）；保留 `readText(candidate.patch)` 读出的原始补丁串（去空白前或后均可，供 `splitPatchByFile` 使用，必须在截断前保留全文）。3j 分支原有状态字段不变。
- 3j/6j 构造完 `state` 后：当 `extractContractMiddleExcerpt(contractMd)` 返回非 `null` 时，`state.set(\"contract_middle_excerpt\", excerpt)`；不得改动 `state` 里的 `contract_markdown` 原值。
- `settings` 配置：保留既有 `mode`/`configured_mode`/`reason`/`points` 赋值原文（`settings.points = [pyItem(battery, \"id\") as string]`），随后加 `settings.timeout_seconds = 10.0;` 与 `settings.budget_seconds = 10.5;`（3j/6j 都生效）。
- `runJev` 签名追加可选第 5 参数 `probeOptions?: JevProbeOptions`（见 `## Public surface`），旧 4 参调用方行为不变。在 Pass 1 `deps.ask` 调用之前取 `nowMs = probeOptions?.nowMs ?? Date.now` 与 `startedMs = nowMs()`；Pass 1 调用改为 `await deps.ask(settings, ledger, battery, packJevStateWithinCap(state), context)`（`context` 仍为 `task`/`stage` 两项）。
- Pass 1 返回后调用 `runCoarseToFineProbing({...})`：传入 `suffix`（`\"3j-jev\"` 或 `\"6j-jev\"`）、`battery`、`state`（未打包的基础状态）、`pass1Result: result`、`executorReportJson`（6j 为解析后的 `executor-report.json`，3j 空 `Map`）、`patchText`（6j 为 `candidate.patch` 原文，3j 为 `\"\"`）、`settings`、`ledger`、`context`、`ask: deps.ask`、`deadlineMs: startedMs + 20000`，以及 `probeOptions` 的 `nowMs`/`probeWatermark`/`effectiveReview`。探测本身不得抛错中断 `runJev`（`runCoarseToFineProbing` 内部已按此设计；调用处也不额外捕获改变语义）。
- `record`（存入 `ts.jev[suffix]`）保留既有全部键与顺序 `status`、`reason`、`answers`、`battery`、`battery_version`、`at`、`mode`、`action_flags`、`gated_blocked`，并在其后追加：`localization_status`（string）、`heatmaps`（`PyDict`）、`hotspots`（数组）、`action_criteria`（`Map<string,string>`）。`action_criteria` 的键为触发 `isJevActionFlag` 的题名（按既有答案遍历顺序），值为 `battery.questions[name].criteria.true` 的原文；取不到字符串时省略该键；没有触发题时为空 `Map`。
- `flaggedAction` 每条：若 `hotspots` 中存在 `question` 等于该题名的首条，则写 `label（<name> → 定位病灶: <slice_id>=<pyFixed(prob,2)>）`；否则保持既有 `label（<name>）` 原样。`action_flags` 即该数组。
- `report.md`：保留既有头部与逐题 `- label：text（置信 xx）flag` 行；在文末追加空行后的节，逐行精确为：
  - 标题行 `## 二阶分片热力清单（Coarse-to-Fine Heatmap）`
  - 空行
  - `- localization_status: <status>`
  - 若 `heatmaps` 非空：按题名码点升序，每题一行 ``- <question>: <slice_id>: <prob2>, ...``（2.6 的格式化串）
  - 若 `heatmaps` 为空：一行 `- （无微切片热力）`
  - 若 `hotspots` 非空：按数组顺序，每条一行 ``- hotspot: <question> → <slice_id>=<prob2>（label: <label>；confidence: <conf2>；rebuttal_id: <rebuttal_id>）``
- `需协调人决定` 文案：非 `gatedBlocked` 时逐字保持 `无（JEV 只是参考，门禁不读）`；`gatedBlocked` 时保持既有句式 `JEV（gating 模式）拦下：以下条目触发 action 阈值（<flaggedAction 用 、 连接>），请协调人安排返工或由站主决定`。返回信件的 `摘要`/`提交`/`验证`/`偏离`/`证据` 规则不变。
- IT-06D 不变量：候选夹具 `definition_of_done: [\"done\"]`（字符串）与单个 `README.md` 文件时，即使 Pass 1 `noul = 0.99 >= probeWatermark`，两轴候选数都 `< 2`，`deps.ask` 只发 Pass 1 那 1 次调用（不出现任何 Pass 2 调用），`calls[0]` 仍为 shadow、`calls[1]` 仍为 on。

### 4. `startRework` 接线（`ts/packages/hub/src/runexec.ts`）
- `blockers` 赋值链在 `} else if (why === \"upstream\") { ... }` 之后、末尾 `} else { blockers = failureLines(previous); }` 之前新增 `} else if (why === \"jev_gating\") { ... }`：先取 `jev6 = pyGet(or(pyGet(ts, \"jev\"), new Map()), \"6j-jev\")`；再在 `try/catch` 中调用 `deps.loadLockedBatteries(purePathStr(hub.repo, \"plugins\", \"decisions\"))` 并取 `pyItem(..., \"report-screen\")` 作为 `battery`，任何错误（含临时仓库无 `plugins/decisions`、`lock.json` 缺失、`DecisionError`）一律吞掉并令 `battery = null`，不得抛错；`blockers = formatJevGatingReworkBlockers(jev6, battery)`。必须在任何会清除 `ts.jev[\"6j-jev\"]` 的动作之前读取（`startRework` 自身不调用 `invalidateAfter`，此处只需保证在 `bumpContractVersion` 与写合同之前取值）。
- 升版条件行改为：`let problems = pyTruthy(pyGet(pyItem(ts, \"contract\"), \"dispatched\")) || why === \"audit\" || why === \"jev_gating\" ? await bumpContractVersion(hub, ts) : [];`（`why === \"jev_gating\"` 时无论 `dispatched` 真假都强制升版）。
- `const leftovers = why === \"failed\" || why === \"upstream\" || why === \"rewrite\" ? reportLeftovers(previous) : \"\";`（锚点 T10）与 `why === \"crashed\" && state !== \"TIMEOUT\" ? \"INFRA_FAILURE\" :`（锚点 T18）原样不动；`why === \"jev_gating\"` 不取 `leftovers`。
- 写入新版合同 md 的动态 `## Rework` 节必须包含 `formatJevGatingReworkBlockers` 的全文（含题号、锁定英文 `criteria.true`、概率串如 `D01: 0.09, D03: 0.88` 与热点行）；动态节不改变规范哈希：升版前后对 md 调用 `normativeContractSha256`（`@themis/hub/normative`）必须相等。

### 5. `guardRework`（`ts/packages/hub/src/taskstate.ts`）
- 只在两个阶段分支件内部各加一行 gating 放行，位置在该分支既有检查之后、最终拒收 return 之前：
  - `if (suffix === \"2-contract\" || suffix === \"3-gate-pre\") { ... }` 分支内，在 `if (suffix === \"2-contract\" && pyTruthy(pyGet(execution, \"conflicts\"))) return null;` 之后、最终 return 之前加：`if (suffix === \"2-contract\" && jevGatingBlock(ts, \"3j-jev\") !== null) return null;`；
  - `if (suffix === \"5-exec\") { ... }` 分支内，在 `if (returnedBy(auditPost)) return null;` 之后、最终 return 之前加：`if (jevGatingBlock(ts, \"6j-jev\") !== null) return null;`。
- 行为：`jevModeOf(ts) === \"gating\"` 且对应 `ts.jev[\"3j-jev\"|\"6j-jev\"].gated_blocked` 真值时，`guard(ts, { type: \"返工\", to: \"contract-glm\"/\"exec-step\", task-id: \"<T>-2-contract\"/\"<T>-5-exec\" })` 返回 `null`（放行）；`advisory`/`off` 或 `gated_blocked` 假值时，既有拒收原因逐字不变（2-contract 为 `没有一审或终审退回 2-contract 的记录，也没有内核核验失败，站主也没有指定返工`，5-exec 为 `没有执行之后的失败记录，也没有终审退回执行端`）。
- 安全守卫不得被绕过：`stageBusy`、L1 跳过、`MAX_STAGE_REWORKS`（2-contract）、`attempts_left === 0n`、`gate_claim` 立案、`collect_failed`、`stalled`、`options.repo` 的收敛/墓志铭/零进展检查、上游退回优先检查都保持原位置与原顺序，gating 放行只在它们全部通过后生效。实现不得改动 `A13`–`A28` 锚点行原文。

### 6. `carrySource` 与 `reworkSection`（`ts/packages/hub/src/exec.ts`）
- `carrySource`：在 `if (pyTruthy(runDir)) { ... }` 块内、`if (getState(path) === \"ABANDONED\") return carryBack(hub, ts, null);`（锚点 E21）之后与 `const why = unfinishedWhy(path);` 之前插入：
  - 取 `const jev6 = pyGet(or(pyGet(ts, \"jev\"), new Map()), \"6j-jev\");`
  - 条件：`jevModeOf(ts) === \"gating\"`（等价于 `pyGet(ts, \"jev_mode\") === \"gating\"`；可在 `exec.ts` 顶部新增 `import { jevModeOf } from \"./taskstate.ts\";`，不得改 `taskstate.ts`→`exec.ts` 既有导入）且 `pyTruthy(pyGet(or(jev6, new Map()), \"gated_blocked\"))` 且 `carryable(path, reworkCommits(ts))`；满足时 `return [path, \"jev_gating\"];`。
  - 不满足时继续走既有 `const why = unfinishedWhy(path);` 与 `return why !== null && carryable(path, reworkCommits(ts)) ? [path, why] : null;`（锚点 E22 原文不动）。`ABANDONED`、越界/空候选/不可接手（`carryable` 假）、`advisory`/`off` 时绝不返回 `jev_gating`；`why === \"rewrite\"` 等既有分支与 E21/E22/E01–E55 锚点行原样保留。
- `reworkSection`：
  - 在 `if (why === \"crashed\") { ... }` 块（锚点 T19 `if (why === \"crashed\") {` 原文不动）之后、`if (why === \"upstream\") {` 之前新增独立 `if (why === \"jev_gating\") { lines.push(\"...\"); }`，说明行逐字为：`- 上一轮已通过自动检查与战后门禁，但在 6j-jev（gating 档位）触发结构化风险拦截：直接针对下方二阶分片探针定位的高风险 DoD 条款或改动文件块补齐真实实现、测试或证据缺口，严禁仅靠改写报告措辞刷低分类器概率。`
  - 保持既有 `if (why === \"rewrite\") { ... } else { ... }` 结构与 T04 锚点行 `  if (why === \"rewrite\") {`、T05 锚点行 `  } else if (why === \"rewrite\") {` 原文不变（不把 T04 行改成 `else if`）。
  - 标题分支链：在 `} else if (why === \"upstream\") { ... }` 之后、末尾 `} else { [title, empty] = [\"### 终审列的阻塞项（原文）\", \"（终审没有写阻塞项）\"]; }` 之前新增 `} else if (why === \"jev_gating\") { [title, empty] = [\"### 6j-jev 门禁拦截与二阶分片定位热点（内核结构化探针，非自由文本）\", \"（6j-jev 未记录具体拦截项）\"]; }`。`jev_gating` 的 `blockers` 文本（来自 `startRework`）作为 `given` 输出在标题之后；`why` 为其他既有值时输出与既有实现逐字一致。

### 7. 兼容性与旧断言处置
- 本任务不推旧门禁：不修改任何既有 `tests/test_gate_*_baseline.py`（`gate_compat` 不适用），不修改任何既有 `ts/packages/hub/test/*.test.ts`、`ts/packages/config/test/**`、`ts/packages/contracts/test/**`。
- T112 门禁必须零改动通过：`runexec.ts` 保留 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 精确串与 `DYNAMIC_SECTION_RE` 的 `Rework|Retry|Tombstone`；`ts/packages/hub/package.json` 保留 `./navigation` 等全部既有导出（只追加 `./jev-two-pass`）。
- IT-06D 必须零改动通过：见第 3 节不变量；`hub-it06.test.ts` 的 `需协调人决定` advisory 文案、`calls[0]`/`calls[1]` 断言与 `stageStatusTable` 断言不变。
- 旧夹具兼容：`ts.jev[suffix]` 旧记录可能缺 `localization_status`/`heatmaps`/`hotspots`/`action_criteria`；读取这些键一律用 `pyGet(..., 默认)` 语义（`formatJevGatingReworkBlockers` 对缺失字段按其固定缺省行输出），不得因缺键抛错；`startRework` 在 `loadLockedBatteries` 抛错时仍能只用记录里的 `action_criteria`/`heatmaps` 生成阻塞项；`definition_of_done` 为字符串数组、`executor-report.json` 无 `dod`/`dod_evidence_map` 时切片器与探测都不抛错。
- 活跃变异锚点：修改的三个源文件（`runexec.ts`、`taskstate.ts`、`exec.ts`）里，任何既有 `ts/mutations/*.ts.json` 的 `old` 字符串出现次数必须保持不变（新增代码不得额外构成任何一条 `old` 的整串重复）；`ts/mutations/*.ts.json` 本身禁改。`source-hygiene.test.ts` 要求 `ts/packages` 下无不可见字符（用转义或普通中文/符号书写）。
- 执行报告字段（`contract_conflicts`、`interpretations` 等）没有内容写空数组 `[]`。

### 8. 新测试文件要求（`ts/packages/hub/test/jev-two-pass-probing.test.ts`）
- 用 `import { describe, expect, test } from \"bun:test\";`；只通过基线既有公开入口与合同 `## Public surface` 导入；文件内不得出现 `.skip(`、`.only(`、`.todo(`；至少包含一条正向哨兵断言（例如真实跑通探测后断言拿到预期热力串与热点）与至少一条真实 `guard → carrySource → startRework` 集成路径（用临时 git 仓库 + 真实 `Hub`/`guard`/`carrySource`/`startRework`，只允许在 `ExecDeps` 边界注入 `runPd`/`revalidateContract`/`loadLockedBatteries`/`ask`，不得用影子实现替代业务函数）。6j 题面断言必须从仓库真实 `plugins/decisions/questions/report-screen.json`（经 `loadBatteries`/`batteryDict` 或 `REAL_EXEC_DEPS.loadLockedBatteries`）取原英文，不得手写英文题面。
- 至少覆盖以下场景（可用多个 `test`/`describe`）：
  1. `extractContractMiddleExcerpt`：6000 返回 `null`、6001 返回 101 码点中段、8000 返回 2100 码点中段、非 BMP 按码点计；输入不变。
  2. `splitPatchByFile`：两文件键值逐字；单文件 >5600 输出 ≤5600 且保留前导行与能容纳的 `@@` 头、无虚构行；无 diff 头返回空 Map。
  3. `packJevStateWithinCap`：脱敏在前（长串/凭据样式被 `redactState` 处理后再量）、含 `exec_summary`/`diff_summary`/`planned_goal`/`contract_markdown`/`contract_middle_excerpt` 的超限状态压缩后经 `redactState`+`dumps(ensureAscii:false,separators:[\",\",\":\"])` 测得码点数 ≤19200、常规小状态原样（与 `redactState(state)` 深等）、输入不被原地修改、幂等。
  4. 3j/6j Pass 1 低水位（所有 `noul < 0.52`）：`deps.ask` 恰 1 次，`localization_status === \"LOW_WATERMARK\"`，`heatmaps` 空、`hotspots` 空。
  5. 单切片零冗余：单 DoD（含字符串 DoD 兼容）或单文件且 Pass 1 `noul >= 0.52` 时 `deps.ask` 仍恰 1 次，`localization_status === \"SINGLE_SLICE\"`（单候选轴按本地归因记录该题概率，不发明热力）。
  6. 4 条业务 DoD + 3 个改动文件（6j-jev）：Pass 1 `claims_unsupported = 0.58`、`scope_creep = 0.61` 时触发 7 个微切片并发调用（用屏障证明并发：全部切片进入 `ask` 后才放行，超时即失败），每个 `sliceBattery` 是 `Map` 且 `id/version/sha256/thresholds` 与原锁定 `report-screen` 逐项相等、`questions` 只含对应轴触发题且 `instructions`/`criteria` 与原题库逐字相等；切片状态物理隔离（`definition_of_done` 只含单条/单文件、各切片对象互不等同、基础 `state` 与 `battery` 未被修改），每个切片状态经 `packJevStateWithinCap` 后码点数 ≤19200；各切片 `context` 含 `probe_pass: \"fine_slice\"`、`slice_axis: \"dod\"|\"file\"`、`slice_id`（`D01`..、`F01`..）；`settings.mode` 与 Pass 1 相同且 `points === [\"report-screen\"]`；热力按给定概率得到 `D01: 0.09, D02: 0.12, D03: 0.88, D04: 0.11`（或对应切片序）与前三热点排序、`confidence`、`rebuttal_id` 精确；`report.md` 追加节标题与热力串存在。
  7. 3j 长合同 >6000 码点：Pass 1 状态含 `contract_middle_excerpt`（等于 `extractContractMiddleExcerpt` 结果且含中段哨兵），切片状态里的 `contract_markdown` 仍是 `prepareContractForJev` 的原值（完整保留中段哨兵）；`exec_summary`/`diff_summary` 在 6j 状态里各自 ≤5600 码点。
  8. 时间预算与 Fail-Open：用 `probeOptions.nowMs` 注入假时钟让 Pass 1 后剩余 `< 4000ms` → `localization_status === \"SKIPPED_TIME_BUDGET\"` 且无切片调用、Pass 1 记录仍写入；单切片抛错 / 返回 `no_opinion` / 缺答案时其余切片照常出热力、不抛错、Pass 1 `status/answers/gated_blocked` 不变。
  9. `formatJevGatingReworkBlockers`：真实锁定 `report-screen` 题库 + 含 `action_criteria`/`action_flags`/`heatmaps`/`hotspots` 的记录 → 输出含锁定英文 `criteria.true` 原文、题号、`D01: 0.09, D03: 0.88` 与热点行；`record = null` 或非 Map → 固定兜底单行；`battery = null` 时用记录内 `action_criteria` 仍输出英文判据。
  10. `guard`：真实 `newTaskState` 或等价的 `PyDict` 状态上，`jev_mode: \"gating\"` + `3j-jev.gated_blocked: true` 时 `type: \"返工\"` 到 `2-contract` 放行；`6j-jev.gated_blocked: true` 时到 `5-exec` 放行；`advisory`/`off`/`gated_blocked: false` 仍被既有文案拒绝；`2-contract` 返工次数达 `MAX_STAGE_REWORKS` 时仍被拒（不绕过安全守卫）。
  11. `carrySource` / `reworkSection`：真实临时 attempt 夹具（`NEEDS_REVIEW`、非空 `candidate.patch`、`scope.json` 无 violations、`latestChecks` 全部 passed）上 gating + `6j-jev.gated_blocked` 返回 `[path, \"jev_gating\"]`；`advisory`/`gated_blocked: false`/不可接手时不返回 `jev_gating`；`reworkSection(..., \"jev_gating\", ...)` 输出含第 6 节逐字引导语与标题 `### 6j-jev 门禁拦截与二阶分片定位热点（内核结构化探针，非自由文本）`，既有 `timeout`/`rewrite`/`audit` 输出不变。
  12. 真实集成 `guard → carrySource → startRework`：临时 git 仓库 + 真实 `startRework`（`deps.runPd` 对 `branch --rework` 返回 `commit=<sha>`、`revalidateContract` 返回 `[]`）在 `why = \"jev_gating\"` 下强制升版（新 `.agent/plans/<key>.v<N+1>.md`）、动态 `## Rework` 节含热力串与英文 `criteria.true`、`rework_chain` 末条 `why === \"jev_gating\"`、升版前后 `normativeContractSha256` 相等；另跑一次 `loadLockedBatteries` 抛错（临时仓库无锁定题库）仍成功且不崩。

## Steps
1. 只读核对 `Repository facts` 列出的文件、行原文、题库与变异锚点；发现与合同不符（如锚点行、T112 精确语句、IT-06D 夹具形态变化）立即停止并在报告说明。
2. 新建 `ts/packages/hub/src/jev-two-pass.ts`，按第 2 节实现 `extractContractMiddleExcerpt`、`splitPatchByFile`、`packJevStateWithinCap`、`runCoarseToFineProbing`、`formatJevGatingReworkBlockers` 与 `ProbeAsk`/`CoarseToFineProbeInput`/`JevProbeOptions` 类型；在 `ts/packages/hub/package.json` 的 `exports` 只追加 `\"./jev-two-pass\": \"./src/jev-two-pass.ts\"`。
3. 按第 3、4 节接线 `runexec.ts`（`runJev` 出站预算/中段摘录/双层探针/记录与 report 追加节/`flaggedAction` 定位；`startRework` 的 `jev_gating` 分支与强制升版）；不改动任何变异锚点行与 T112 精确语句。
4. 按第 5 节接线 `taskstate.ts`（`guardRework` 两处放行）。
5. 按第 6 节接线 `exec.ts`（`carrySource` 的 `jev_gating` 分支、`reworkSection` 的说明行与标题分支）。
6. 按第 8 节新增 `ts/packages/hub/test/jev-two-pass-probing.test.ts`，逐条实现场景并自检无 `.skip`/`.only`/`.todo`。
7. 运行与改动相关的检查并记录命令、退出码与关键用例名：V00（若改了 `package.json` 必须重跑 `bun install --frozen-lockfile`）、V01、V02、V03、V04，以及 V05 门禁检查 `python -m pytest tests/test_gate_t112_baseline.py -q`（命中本 Scope 的旧门禁可加跑 `tests/test_gate_t105_baseline.py`、`tests/test_gate_t106_baseline.py`、`tests/test_gate_t114_baseline.py`、`tests/test_gate_t117_baseline.py`）。旧门禁全量 pytest 不在本合同 Validation commands 中，执行端不必从头跑完全部旧门禁。
8. 写执行报告；若必须改 Scope 外文件、或与活跃变异锚点/T112/IT-06D 冲突，立即停止并报告，不得自行扩围。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：300s
- S02：`bun tools/build-executables.mjs --skip-prep` · cwd：ts · 超时：300s · 期望退出码：0

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t118_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V00（必要）：`bun install --frozen-lockfile` · cwd：ts · 超时：300s · 期望退出码：0
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V03（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/config/test` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V04（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V05（必要，基线应通过）：`python -m pytest tests/test_gate_t112_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：新建 `ts/packages/hub/src/jev-two-pass.ts` 按 `## Public surface` 精确导出；`extractContractMiddleExcerpt` 只在 >6000 码点返回 `slice(2950, len-2950)`；`splitPatchByFile` 可按文件切分且在超 5600 码点时确定性截断不超限；`packJevStateWithinCap` 先 `redactState` 再按 `Session.ask` 同款序列化测量并压到 ≤19200、不修改输入；`sliceBattery` 为 `PyDict` 保留原 `id/version/sha256/thresholds` 且 `questions` 仅触发子集并逐字保留英文 `instructions`/`criteria`；证据：G01、V01、V02；目的：出站状态绝不被 `redactState` 挖空或被 `state_too_large` 拒收，子题库在本地与服务端协议下均合法且零校准漂移。
- D02：`runCoarseToFineProbing` 按第 2 节实现 DOD/File 两轴、8 片封顶与 `D_REST`/`F_REST` 聚合标签、单切片零冗余调用、单 `Promise.all` 并发（含 `probe_pass: \"fine_slice\"`/`slice_axis`/`slice_id` 上下文）、20 秒墙钟与 `<4000ms` 跳过、逐切片 Fail-Open、确定性 `heatmaps` 与前三 `hotspots`（`confidence`/`rebuttal_id`）且不发明概率、不修改入参；证据：G01、V01、V02；目的：把全局概率变成可定位的零自由文本病灶坐标且不破坏 Pass 1 结果。
- D03：`runJev` 保留 T112 精确语句、`DYNAMIC_SECTION_RE` 与 `JEV_STUCK`/`reportJevStuck` 原文；3j/6j 均在 >6000 码点时附 `contract_middle_excerpt` 且不改 `contract_markdown` 原值，6j 的 `exec_summary`/`diff_summary` 各自 ≤5600，Pass 1 设置 `timeout_seconds: 10.0`/`budget_seconds: 10.5` 并以 `packJevStateWithinCap(state)` 出站；`ts.jev[suffix]` 追加 `localization_status`/`heatmaps`/`hotspots`/`action_criteria`，`flaggedAction` 附 `→ 定位病灶: <slice_id>=<prob2>`，`report.md` 追加 `## 二阶分片热力清单（Coarse-to-Fine Heatmap）` 节（含 `- localization_status:` 与热力/热点行）；advisory 文案逐字 `无（JEV 只是参考，门禁不读）`，IT-06D 的 `calls[0]`/`calls[1]` 与单切片零冗余不变；证据：G01、V01、V02、V05；目的：让定位结果进入现役 JEV 链路而不触碰 T112/IT-06D 的既有硬断言。
- D04：`taskstate.ts` 的 `guardRework` 只在 `2-contract`/`3-gate-pre` 分支与 `5-exec` 分支各加一处 gating 放行：`3j-jev` gating 放行 `2-contract` 返工、`6j-jev` gating 放行 `5-exec` 返工；`advisory`/`off`/未拦截与既有拒收文案不变；`stageBusy`、L1、`MAX_STAGE_REWORKS`、`attempts_left`、`gate_claim`、`collect_failed`、`stalled`、收敛/墓志铭/零进展与上游退回优先检查均未被绕过；`A13`–`A28` 锚点原文不变；证据：G01、V01、V02；目的：解除 gating 拦截后的返工死锁且不放宽任何安全守卫。
- D05：`exec.ts` 的 `carrySource` 在 E21 与 E22 之间新增分支：`jevModeOf(ts) === \"gating\"` 且 `ts.jev[\"6j-jev\"].gated_blocked` 真值且 `carryable(path, reworkCommits(ts))` 时返回 `[path, \"jev_gating\"]`，其余情况（ABANDONED、advisory/off、不可接手）保持既有行为；`reworkSection` 对 `why === \"jev_gating\"` 输出逐字引导语与标题 `### 6j-jev 门禁拦截与二阶分片定位热点（内核结构化探针，非自由文本）`（空占位 `（6j-jev 未记录具体拦截项）`），既有 `timeout`/`rewrite`/`upstream`/`audit` 输出与 E21/E22/T04/T05/T17/E01–E55 锚点原文不变；证据：G01、V01、V02；目的：保留已过 `check --fresh` 的候选并给执行端结构化返工指令，不丢候选也不误带不可接手候选。
- D06：`startRework` 在 `blockers` 链新增 `jev_gating` 分支：在清除 `6j-jev` 记录前读取 `ts.jev[\"6j-jev\"]`，`loadLockedBatteries` 全部错误 `try/catch` 吞掉并回退 `battery = null`，经 `formatJevGatingReworkBlockers(record, battery)` 输出题号、锁定英文 `criteria.true` 原文、概率串（如 `D01: 0.09, D03: 0.88`）与热点；`dispatched || why === \"audit\" || why === \"jev_gating\"` 时强制升版；新版 `## Rework` 含阻塞项且升版前后 `normativeContractSha256` 相等；T10/T18 锚点原文不变；证据：G01、V01、V02；目的：gating 返工必须升版并把零自由文本的热力定位写进下一轮合同，同时动态节不污染规范哈希。
- D07：`ts/packages/hub/test/jev-two-pass-probing.test.ts` 真实可执行、无 `.skip`/`.only`/`.todo`、含正向哨兵与真实 `guard → carrySource → startRework` 集成路径（临时 git 仓库、只注入 `ExecDeps` 边界），覆盖第 8 节 12 组场景并通过 V02；6j 断言使用仓库真实锁定 `report-screen` 英文题面；证据：G01、V01、V02；目的：闭环由真实调用与并发屏障证明，不由纯函数或影子实现冒充。
- D08：范围与卫生：只修改 `ts/packages/hub/package.json`（仅追加 `./jev-two-pass` 导出，无依赖/脚本/锁文件变化、V00 通过）、`ts/packages/hub/src/runexec.ts`、`ts/packages/hub/src/taskstate.ts`、`ts/packages/hub/src/exec.ts`，只新增 `ts/packages/hub/src/jev-two-pass.ts` 与 `ts/packages/hub/test/jev-two-pass-probing.test.ts`；未触碰任何 `forbidden_paths`、`ts/mutations/*.ts.json`、既有门禁/测试、`plugins/decisions/**`、`scripts/hub/questions/**`、`desktop/**`；活跃变异锚点出现次数不变且 `source-hygiene`/`mutation-specs` 全绿；证据：G01、V00、V04、V05、scope；目的：守住最小闭环 Scope 与既有变异追踪。
- D09：全量回归命令全部退出码 0 并在报告中记录退出码与关键用例名：`bun install --frozen-lockfile`、`bun run typecheck`、`bun test --max-concurrency 4 --timeout 30000 packages/hub/test`、`bun test --max-concurrency 4 --timeout 30000 packages/config/test`、`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts`、`python -m pytest tests/test_gate_t112_baseline.py -q`；V00、V01、V02、V03、V04、V05 全部通过；证据：V00、V01、V02、V03、V04、V05、review；目的：证明改动在真实基线与现役测试树上可集成。
- D10：零自由文本与确定性：热力/热点/`action_criteria`/`formatJevGatingReworkBlockers` 输出只由锁定题库英文原文、内核结构化结果与固定中文模板组成，不调用模型生成解释、不编造概率；同输入重复运行（固定时钟与答案）得到逐字段相同的结果；证据：G01、V01、V02；目的：保证定位可机械复现且不受提示词注入或自由文本影响。

## Stop conditions
- 基线、接口或必要文件与 `Repository facts` 不符（例如 T112 精确语句、`DYNAMIC_SECTION_RE`、IT-06D 夹具、锁定题库题名/阈值、活跃变异锚点原文发生变化）。
- 必须修改 Scope 允许范围之外的文件（尤其是 `ts/mutations/*.ts.json`、`tests/test_gate_*_baseline.py`、`ts/packages/config/**`、`plugins/decisions/**`）才能继续。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突（例如 T112/IT-06D 硬断言与某条行为无法同时满足），或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 6（按 task-id `t118-jev-two-pass-probing-j1` 汇总，包括返工版本；当前已用 0 次）
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 21600（跨版本累计；当前已用 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配（单次 attempt 3600s）：读码、锚点与范围核对 500s；实现 `jev-two-pass.ts` 与四处接线 1500s；新增测试与修订 900s；必要检查与回归 500s；报告与交差 200s；合计 3600s。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D10，列出自检命令与结果（含退出码与关键用例名）、`ts/mutations` 锚点与 `forbidden_paths` 核对结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化既有测试来获得通过；不改写任何既有 `tests/test_gate_*_baseline.py`、既有 `ts/packages/hub/test/*.test.ts` 或 `ts/mutations/*.ts.json`；不放宽 IT-06D、T112 与既有 DoD 断言。
- 不改 `ts/packages/config`、`plugins/decisions/**`、`scripts/hub/questions/**`、Schema、Broker、提示词或前端文件。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function extractContractMiddleExcerpt(contractMd: string): string | null`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function splitPatchByFile(patchText: string): Map<string, string>`
- PS-3 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function packJevStateWithinCap(state: PyDict, maxChars?: number): PyDict`
- PS-4 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface ProbeAsk { (settings: Settings, ledger: string, battery: PyValue, state: PyValue, context: PyDict): Promise<PyValue> }`
- PS-5 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface CoarseToFineProbeInput { suffix: "3j-jev" | "6j-jev", battery: PyValue, state: PyDict, pass1Result: PyValue, executorReportJson: PyValue, patchText: string, settings: Settings, ledger: string, context: PyDict, ask: ProbeAsk, deadlineMs: number, probeWatermark?: number, effectiveReview?: number, nowMs?: () => number }`
- PS-6 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface JevProbeOptions { probeWatermark?: number, effectiveReview?: number, nowMs?: () => number }`
- PS-7 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function runCoarseToFineProbing(input: CoarseToFineProbeInput): Promise<PyDict>`
- PS-8 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function formatJevGatingReworkBlockers(record: PyValue, battery: PyValue): string`
- PS-9 [EXPORT_SYMBOL] `ts/packages/hub/src/runexec.ts`：`export async function runJev(hub: Hub, ts: PyDict, suffix: string, deps?: ExecDeps, probeOptions?: JevProbeOptions): Promise<PyDict>`

## Repo navigation

> 以下代码定位由内核在基线 `c7a48ef282d2` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [PITFALL_OR_INVARIANT] `ts/packages/base/src/secrets.ts`:L442-L442 — JEV 出站打包必须先脱敏再按序列化码点测量；默认单串上限六千。（锚点：`export function redactState(value: PyValue, limit = 6000): [PyValue, number] {`）
- NAV-2 [PITFALL_OR_INVARIANT] `ts/packages/config/src/decisions-client.ts`:L411-L411 — Session 在脱敏与序列化之后检查状态上限，打包器须留出转义与二次脱敏余量。（锚点：`if (BigInt(pyLen(encoded)) > settings.max_state_chars) {`）
- NAV-3 [REUSABLE_HELPER] `ts/packages/hub/src/navigation.ts`:L429-L429 — T112 已合入的规范合同准备入口；runJev 必须继续原样调用，不再实现兜底副本。（锚点：`export function prepareContractForJev(rawContractMd: string, maxChars: number = `）
- NAV-4 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L1406-L1406 — JEV 主调用链入口；新两层探针、状态预算与结构化结果都在这里接入。（锚点：`export async function runJev(hub: Hub, ts: PyDict, suffix: string, deps: ExecDep`）
- NAV-5 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L1418-L1418 — T112 静态门禁逐字钉住的调用，禁止改写或改从其他模块取值。（锚点：`contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS);`）
- NAV-6 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/runexec.ts`:L70-L70 — ExecDeps 的可注入 JEV 调用签名；微切片测试通过它观察物理隔离与调用次数。（锚点：`readonly ask: (settings: Settings, ledger: string, battery: PyValue, state: PyVa`）
- NAV-7 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/taskstate.ts`:L217-L217 — 返工投递守卫入口；gating 放行只能加在阶段分支，不能绕过预算与收敛检查。（锚点：`function guardRework(ts: PyDict, suffix: string, options?: { gateClaimDecision?:`）
- NAV-8 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/taskstate.ts`:L289-L290 — 2-contract 与 3-gate-pre 的返工分支；3j gating 放行加在这里且只认 2-contract。（锚点：`if (suffix === "2-contract" || suffix === "3-gate-pre") {`）
- NAV-9 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/exec.ts`:L322-L322 — 候选接手入口；6j gating 需在检查全过导致 unfinishedWhy 为空之前保留候选。（锚点：`export function carrySource(hub: Hub, ts: PyDict): [string, PyValue] | null {`）
- NAV-10 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/exec.ts`:L333-L334 — 活跃变异 E21/E22 附近；jev_gating 分支插在这两行之间，不能改动原文。（锚点：`if (getState(path) === "ABANDONED") return carryBack(hub, ts, null);`）
- NAV-11 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/exec.ts`:L768-L768 — 动态 Rework 文本生成入口；新 why 要有独立说明和标题，旧分支行为保持不变。（锚点：`export function reworkSection(previous: string, sha: PyValue, blockers: PyValue,`）
- NAV-12 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L346-L346 — 返工版本与 Rework 注入入口；jev_gating 的 blockers、升版和锁题库容错都在这里完成。（锚点：`export async function startRework(hub: Hub, ts: PyDict, previous: string, why: P`）
- NAV-13 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L395-L395 — 活跃变异 T13 的原文整行；新增 jev_gating 时不得改参数顺序或调用形式。（锚点：`let reworkText = reworkSection(previous, sha, blockers, number, why, rebuilt, st`）
- NAV-14 [PITFALL_OR_INVARIANT] `ts/packages/hub/test/hub-it06.test.ts`:L585-L586 — IT-06D 共享调用数组硬守卫；单 DoD 与单文件任务不得发起额外切片请求。（锚点：`expect(calls[0]!.settings.mode).toBe("shadow");`）
- NAV-15 [REUSABLE_HELPER] `ts/packages/config/src/decisions.ts`:L167-L167 — 锁定题库转 PyDict 的现成入口；子题库应保持 Map 形状与原题目元数据。（锚点：`export function batteryDict(battery: Battery): PyDict {`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/exec.ts`:L45-L997 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-carry-rewrite-cmd.ts.json、ts/mutations/hub-carry-rewrite.ts.json、ts/mutations/hub-g1.ts.json、ts/mutations/hub-gate-claims.ts.json、ts/mutations/hub-i1.ts.json、ts/mutations/hub-k5.ts.json、ts/mutations/hub-r230.t（锚点：`export const CARRY_NAME_RE = /^attempt-[0-9]{3}$/u;`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L179-L1545 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-carry-rewrite-run.ts.json、ts/mutations/hub-check-limits.ts.json、ts/mutations/hub-jev-detail-cmd.ts.json、ts/mutations/hub-jev-detail.ts.json、ts/mutations/hub-jev-stuck-cmd.ts.json、ts/mutations/hub-jev-stuck.ts.（锚点：`const leftovers = why === "failed" || why === "upstream" || why === "rewrite" ? `）
- AUTO-MUT-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/taskstate.ts`:L126-L736 — 禁扰内核自测变异锚点（来自 ts/mutations/base-f.ts.json、ts/mutations/hub-a.ts.json、ts/mutations/hub-hotfix-brief.ts.json）：保持 L126-L736 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：``${pyRepr(purePathStr(value))} is not in the subpath of ${pyRepr(purePathStr(rep`）

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261227T215023509394Z-owner-17939b：

> 1. 外部事实已核实（TypeSafe /v1/systemone 协议）：经核对 ts/packages/config/src/decisions-client.ts 第 426–430 行与第 459 行，Session.ask 发往 /v1/systemone 的 HTTP JSON 请求体仅包含 {"state": redacted, "model": settings.model, "questions": wire}（每个题目只发 type、instructions、criteria），根本不会把 battery.id、battery.version 或 battery.sha256 发到服务端；battery 的 id/version/sha256/thresholds 仅在本地用于 settings.points.includes(battery.id) 白名单校验与本地账本记录，且返回校验仅遍历传入的 battery.questions 子集。因此 sliceBattery（PyDict Map）保留原锁定题库 id/version/sha256/thresholds 且 questions 仅含触发子集在本地与服务端均 100% 合法兼容。
> 2. 排期决定（单合同一次交付，不拆 4 个子合同）：J1 本身已从 J1/J2/J3 三批中预先切分为最小闭环（仅新增 ts/packages/hub/src/jev-two-pass.ts 与 ts/packages/hub/test/jev-two-pass-probing.test.ts，修改 package.json、runexec.ts、taskstate.ts、exec.ts 四处轻量接线）。请直接按单合同 t118-jev-two-pass-probing-j1 开工 2-contract，合同预算设为 max_attempts_total >= 4、单次执行充裕超时即可；切勿改动 ts/packages/config（保留既有 POINTS 白名单不动）及任何既有门禁测试文件。

站主来信 20261227T224311264883Z-owner-4b3d59：

> 请 2-contract 在 v1 基础上原样保留 Goal、Scope、Public surface、Behavior contract、Definition of done 与 Repo navigation，仅做两处基线环境对齐升级出 v2：
> 1. 主任务已切换为与 T115–T117 一致的 gate_post_mode=contract_checks：从 Validation commands 中删除包含 T001..T103 旧前端过渡门禁的 R01，改为精确添加 J1 任务书要求的 V05（必要，基线应通过）：`python -m pytest tests/test_gate_t112_baseline.py -q`（cwd 仓库根 `.`，超时 600s，期望退出码 0，输出须匹配 `\d+ passed`）。
> 2. 因 V03（`bun test --max-concurrency 4 --timeout 30000 packages/config/test`）中的 matcher-and-global.test.ts 会调用 `themis install` 检查 `/dist/themis.exe`（该产物在 .gitignore 中，新建 git worktree 缺省不存在），请在 Setup 中紧跟 S01（`bun install --frozen-lockfile`）之后增加 S02：`bun tools/build-executables.mjs`（cwd `ts`，超时 300s，期望退出码 0），确保基线与 fresh 检查工作树均具备 `/dist/themis.exe`。

站主来信 20261228T005932708402Z-owner-869f7d：

> 批准协调人方案：请 2-contract 在 v2 基础上原样保留全部规范章节、Scope、Public surface、Definition of done 与 Repo navigation，仅将 Setup 中的 S02 改为 `bun tools/build-executables.mjs --skip-prep`（cwd `ts`，超时 300s，期望退出码 0），跳过会改写 Scope 外 `embedded-assets.ts` / `build-identity.ts` 的预处理步骤、只构建 gitignore 下的 `/dist/` 二进制产物以消除 fresh 验收树漂移。同时已指定 `--carry attempt-001` 继承上一轮候选改动，请协调人在后续派发 `5-exec` 时提醒执行端在 `attempt-001` 基础上补齐 `flaggedAction` 病灶定位后缀以及 `jev-two-pass-probing.test.ts` 的场景 6–8、10–12 并跑通自检。

## Rework（返工第 1 轮，内核追加）

- 基线 `bc62715c83e614b60def624503fefdb01c46dabf` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            envelope = _extract_json_after(output, _ENVELOPE_PREFIX)
            if envelope is None:
                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 未产出执行信封，退出码 {rc}: {tail}")
        
            entered = bool(envelope.get("entered", False))
            kind = str(envelope.get("kind", ""))
            err_name = str(envelope.get("errName", ""))
            err_code = str(envelope.get("errCode", ""))
        
            if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
                return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"
        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
    >           raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
    E           AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    E           warning: in the working copy of 'README.md', LF will be replaced by CRLF the next time Git touches it
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n+ actual - expected\n\n+ 'c78fe27102a31b3044d90267704db3ead3e1f4327fd8ac5e2e3e37d7c7c5fa97'\n- 'd38783d314c950cb20c3a7d4733dd32ef8de09bf2389f0017ee15dc91a352410'\n"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t118_baseline.py::test_static_runexec_two_pass_wiring_and_report_contract - assert 'state.set("contract_middle_excerpt", excerpt)' in '// 执行端的代办里改状态的部分（迁移第 ⑤g2 片）：kit_hub.py 的 run_exec、dispatch_attempt、start_rework、rebase_candidate、scratch_worktree、\n/..._ENV)}。JEV 只是参考，门禁不读，主任务照常推进；同一串只投这一封，有意见之后再坏会再投`],\n    ["证据", ".agent/mailbox/ledger/decisions.jsonl"],\n  ]));\n}\n'
    FAILED tests/test_gate_t118_baseline.py::test_static_gating_rework_chain_wiring - AssertionError: Hub
    assert None
     +  where None = <function search at 0x00000000013AFBA0>('\\bHub\\b', '// T118 JEV 两阶探针测试\nimport { describe, expect, test } from "bun:test";\nimport {\n  extractContractMiddleExcerpt,\n  ...模式）触发 action 阈值");\n    expect(result).toContain("flag1、flag2");\n    expect(result).toContain("题号 q1");\n  });\n});\n')
     +    where <function search at 0x00000000013AFBA0> = re.search
    FAILED tests/test_gate_t118_baseline.py::test_dynamic_two_axis_concurrent_heatmaps_and_isolation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n0 !== 7\n"}
    FAILED tests/test_gate_t118_baseline.py::test_dynamic_watermark_time_budget_and_single_slice_invariants - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n+ actual - expected\n\n+ 'LOW_WATERMARK'\n- 'SINGLE_SLICE'\n"}
    FAILED tests/test_gate_t118_baseline.py::test_dynamic_guard_modes_and_rework_safety_limits - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"The input did not match the regular expression /L1 \\u8F7B\\u91CF\\u6A21\\u5F0F/. Input:\n\n'null'\n"}
    FAILED tests/test_gate_t118_baseline.py::test_dynamic_carry_guard_start_rework_real_chain - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'README.md', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n+ actual - expected\n\n+ 'c78fe27102a31b3044d90267704db3ead3e1f4327fd8ac5e2e3e37d7c7c5fa97'\n- 'd38783d314c950cb20c3a7d4733dd32ef8de09bf2389f0017ee15dc91a352410'\n"}
    6 failed, 3 passed in 2.69s

- V01：退出码 2 ≠ 期望 0

                    Type '[string, Map<string, number>]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'Map<string, number>' is not assignable to type 'string'.
    packages/hub/test/jev-two-pass-probing.test.ts(136,37): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, Map<string, Map<string, string>>])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, Map<string, Map<string, string>>], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, Map<string, Map<string, string>>]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, Map<string, Map<string, string>>]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, Map<string, Map<string, string>>]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, Map<string, Map<string, string>>]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'Map<string, Map<string, string>>' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type 'Map<string, Map<string, string>>' is not assignable to type 'string'.
    packages/hub/test/jev-two-pass-probing.test.ts(139,36): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, number])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, number], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, number]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, number]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, number]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, number]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'number' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type 'number' is not assignable to type 'string'.
    packages/hub/test/jev-two-pass-probing.test.ts(166,36): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, Map<any, any>]> | null | undefined): Map<string, Map<any, any>>', gave the following error.
        Argument of type '([string, string[]] | [string, Map<any, any>])[]' is not assignable to parameter of type 'Iterable<readonly [string, Map<any, any>]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string[]] | [string, Map<any, any>], undefined>' is not assignable to type 'IteratorResult<readonly [string, Map<any, any>], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string[]] | [string, Map<any, any>]>' is not assignable to type 'IteratorResult<readonly [string, Map<any, any>], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string[]] | [string, Map<any, any>]>' is not assignable to type 'IteratorYieldResult<readonly [string, Map<any, any>]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string[]] | [string, Map<any, any>]' is not assignable to type 'readonly [string, Map<any, any>]'.
                    Type '[string, string[]]' is not assignable to type 'readonly [string, Map<any, any>]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'string[]' is missing the following properties from type 'Map<any, any>': clear, delete, get, has, and 3 more.
