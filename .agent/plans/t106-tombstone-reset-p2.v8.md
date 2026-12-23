# TASK: t106-tombstone-reset-p2

## Identity
- plan_version: 8
- repository: ThemisTally
- base_sha: d550237ef5a0dbc160268dc70c32132f136143cf
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单片 T106 内落实 P2 的三项能力：新建 `ts/packages/hub/src/tombstone.ts`（历史 attempt 快照、归一化补丁哈希、收敛/回归/零进展分析 `analyzeExecConvergence`、`draft/tombstone.json` 原文反查与策略门槛 `validateTombstone`）；打通协调端 `draft/tombstone.json` → Broker 静态 Schema 校验（仅 11 关键字子集）→ `readDraftDeliverable` → `deliverCoordinatorLetter` 只读前置校验/取证归档/暂存 → `runExec` 的第三重派路由 `startTombstoneReset`（切断并归档污染 `rework_chain`、切回干净 `oracle.sha`（L1 无 oracle 切回 `base_head`）、还原 `written_version` 原版 `## Scope`、剥离旧 `## Rework`/`## Retry`/`## Tombstone`、注入 `## Tombstone（负空间墓志铭，内核校验注入）` 并通过 `revalidateContract` 成功后才消费 `pending_tombstone`），以及轨道 A 非执行端 `Clean Reboot` 排雷注入、协调端客观收敛摘要与 `routineMoves` 首轮明朗失败六条件直退。所有行为由直接调用真实生产模块的新测试 `ts/packages/hub/test/tombstone-reset.test.ts`（含真实 `BrokerAdjudicator.handleRpc` + `ControlDb` + `issueLaunchTicket`）与门禁测试 `tests/test_gate_t106_baseline.py` 验证。

## Non-goals
- 不拆分主任务、不缩减 P2 范围、不改变站主任务书给定的 Identity 五项、Scope、S01、G01、V01–V04 与 Budget（10 attempts / 2400s 单次 / 24000s 总预算 / tracking-only）。
- 不改桌面端与任何前端过渡用例（`desktop/**` 不在修改范围），不退役任何既有 Python 过渡断言或前端过渡用例。
- 不改 `tests/test_gate_*_baseline.py` 与 `tests/test_gate_t106_*.py`（门禁测试/基准，执行端不能碰），不改其他主任务的 `tests/test_gate_t*_baseline.py`；本次不推旧门禁一代（无 `gate_compat`）。
- 不改 `ts/packages/hub/src/schema.ts`、`ts/packages/hub/src/commands.ts`、`ts/packages/hub/src/normative.ts`、`ts/packages/hub/src/triage.ts`（默认只读；复用其中已有的 `locateNormalizedSubstring`、`assertNoCodeLeak`、`readGitBlobText`、`SCOPE_SECTION_RE`、`compilePatterns`/`matches`、`attemptsOf`/`latestChecks` 等，不重复实现、不改其签名或语义）。
- 不在 Broker（`@themis/broker`）中读 Git、读 `.agent/mailbox/ledger/state.json` 或引入 `@themis/hub` 依赖；Broker 只做静态 JSON 解析与角色 Schema 校验，Git 原文反查、干净基线 blob 读取与行号定位只在 `@themis/hub/tombstone.ts`。
- 不改 `ts/packages/cli/src/embedded-assets.ts` 与 `build-identity` 生成产物，不改 `ts/tools/**`；不创建 `src/index.ts` 桶文件；不新增依赖、不改 `dependencies`/`devDependencies`（`ts/packages/hub/package.json` 只允许在 `exports` 中新增 `./tombstone`）。
- 不在 `scripts/hub/schemas/` 下新建非角色 JSON；不使用 11 个 `SCHEMA_KEYWORDS` 之外的关键字（尤其禁 `minimum`/`maximum`/`minItems`/`maxItems`/`oneOf`/`anyOf`/`allOf`），数组条数范围只在 TS 校验函数里检查。
- 不在 `deliverCoordinatorLetter` 内直接调用 `runExec`/`startTombstoneReset`/`startRework`；投信只做只读校验、归档与暂存，断链回退与合同升版只能在下一步 `Engine.step()` 的 `runExec`（`execWindow` 内）发生。
- 不把 `land.ts`/`sweep.ts` 当成必须改动：若现有 `rework_chain` / `rework_chain_superseded` 语义已足够（断链后活动链为空、候选 base 回到 oracle），保持原样并在执行报告说明；只在测试证明账目不闭合时才做最小修改。
- 不让 `KEEP_REWORK_CHAIN` 绕过 `strictlyDecreasingFailures === true && !hasRegression` 硬门槛；不允许轨道 A 使用 `KEEP_REWORK_CHAIN`。
- 不删减、弱化或新增变异项；不修改、注释、跳过或放宽任何既有 `test_*.py` 与既有包内测试。

## Repository facts
以下均为合同端在 `base_sha` 上只读核对过的仓库事实（行号以读取时实况为准；执行时以符号与文件实况为准）：

- 工具链与锁文件：`ts/` 为 TypeScript `6.0.3` + Bun `1.4.2` 单一工作区；`ts/package.json` 的 `typecheck` 为 `tsc -p tsconfig.json`、`test` 为 `bun test --max-concurrency 4`；`ts/bun.lock` 已提交、`ts/node_modules` 不提交；严格开关含 `strict`、`verbatimModuleSyntax`、`erasableSyntaxOnly`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`moduleResolution: "NodeNext"`。
- `ts/packages/hub/package.json`：已有显式 `exports`（含 `./normative`、`./triage`、`./turn`、`./taskstate`、`./engine`、`./exec`、`./runexec`、`./prompt`、`./constants`、`./land`、`./sweep` 等）；`dependencies` 仅五个 `workspace:*`。本片只在 `exports` 新增 `"./tombstone": "./src/tombstone.ts"`。
- `ts/packages/hub/src/normative.ts`：`locateNormalizedSubstring`（81–121 行，空白折叠、按码点计最小长度、返回原始 1-based `[startLine,endLine]`）；`assertNoCodeLeak`（165–197 行，码点/非空行/围栏/diff 行）；`readGitBlobText`（202–239 行，路径安全校验后按参数数组读锁定 blob，失败返回 `null`）；`DYNAMIC_SECTION_STARTS` 已含 `Rework`、`Retry`、`Tombstone`、`Gate Compat`、`站主决定`。
- `ts/packages/hub/src/triage.ts`：旁路校验返回 `[规范化记录|null, 原因|null]` 的模式（`validateTriageVerdict`）；`isGateFileInLockedSet` 以 `ts.oracle.files` 精确值或 `gatePattern(ts)` 判门禁文件；本片可参考其结构与文案风格，但不得改其语义。
- `ts/packages/hub/src/schema.ts`：`SCHEMA_KEYWORDS` 恰为 `type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`；`additionalProperties` 只能为 `false`；`pattern` 只能 ASCII 且禁 `(?P…`；`schemaProblems` 递归检查 `properties` 与 `items`。
- `ts/packages/hub/src/taskstate.ts`：`gatePattern(ts)` 在 97 行（`tests/test_gate_<taskLower>_*.py`）；`guardRework(ts, suffix, options?)` 在 205–278 行，既有优先级依次为 L1 阶段检查、`stageBusy`、`owner_rework` 提前放行、`gate_claim` 三阶段分支、`collect_failed`、`stalled`、非执行端 `MAX_STAGE_REWORKS`、`5-exec` `attempts_left === 0n`、`status === "failed"` 直接放行、审核退回优先级、`5-exec` 失败记录检查；`guard(ts, meta, options?)` 在 288–327 行；`routineMoves(texts, ts?)` 在 369–418 行，388 行对 `suffix === "5-exec" && !check.startsWith("通过")` 一刀切唤醒协调端（原文“执行端的检查没过：原始失败还没人分诊，交协调人（错一次就是一个 attempt）”）；`engine.ts:385` 以 `routineMoves(texts, ts)` 两参调用。`attempts_left` 由 `finishExec` 落进 `ts.exec.attempts_left`（bigint）。
- `ts/packages/hub/src/engine.ts`：`deliverCoordinatorLetter(state, item, sender = COORDINATOR, triageVerdict?)` 在 432–567 行：先信形状 → triage（若 `exec.gate_claim` 为真且返工目标是 `5-exec`/`3-gate-pre`/`2-contract`）→ `guard` → `reworkCarry` → brief 校验 → 才进入副作用区（归档 triage、写 pending/stage/gate_claim/hotfix、写 brief、递增 `reworks`、标 `assigned`、投信、`saveState`）；`archiveTriageEvidence` 在 570–586 行按 `<主任务>/evidence/triage-<utcCompact>.json` 同秒 `-N` 不覆盖归档；`workerTurns` 在 1004–1048 行按 `CLEAN_REBOOT_REWORK_THRESHOLD = 2`（`constants.ts:105`）归档 `state.md` 并记 `clean_reboot` 事件、传 `cleanReboot` 给 `turnPrompt`。`route` 在 385 行循环投递内核例行 move。
- `ts/packages/hub/src/turn.ts`：`readDraftDeliverable(v2Role, draftDir, outboxBodyJson, workspaceDir)` 在 372–411 行的 `dispatcher` 分支读 `draft/coordinator-letters.json`、`draft/state.md`，并已有可选 `draft/triage-verdict.json` 读取：缺文件不挂键；空白/非法 JSON/非对象返回 `null`；合法对象挂 `triage_verdict`。
- `ts/packages/broker/src/adjudicator.ts`：dispatcher 终端 `mail_send`（`DELIVERED`/`HANDOFF`）在 4159–4194 行读 `draft/coordinator-letters.json` 并 Optional 读 `draft/triage-verdict.json`（空/非法 JSON/非对象当场返回可恢复校验错误字符串；合法挂 `payload['triage_verdict']`），再 `validateAgainstRoleSchema(schemaPath, payload)`。
- `scripts/hub/schemas/coordinator.json`：CRLF；顶层 `additionalProperties: false`，`required: ["letters","state"]`，`properties` 现有 `letters`、`state`、`triage_verdict`（7 字段封闭对象，`themis.triage.v1`）。
- `ts/packages/hub/src/runexec.ts`：`runExec` 在 146–206 行：预算检查（`attemptsLeft <= 0n`）先于 `execWindow`；`execWindow` 内顺序为 `exec_env` 短路、`carrySource`、`hotfixRecheck`、`startRework`、`startRetry`、`ensureReworkScope`、`syncExecutorLine` + `revalidateContract`、`delete owner_carry`、`saveState`、`dispatchAttempt`。`startRework` 在 331–420 行：按状态写 REVISE/verdict、`branch --rework` 或 `rebaseCandidate`、可能 `bumpContractVersion`、`dropRetrySections` 只剥 `## Retry（重派第 N 次，内核追加）`、注入 T105 裁决横幅、`setContractBase`、仅在无问题时 `ts.delete("pending_gate_adjudication")`、`rebuilt` 时把旧链 `extend` 进 `rework_chain_superseded` 再 `delete rework_chain`、追加新链并记 `exec.rework_based`。`reworkAddedFiles`（630–641 行）在链空时返回 `[]`；`ensureReworkScope`（644–671 行）只读当前链，把新增文件加入 `allowed_modified_files`（已派遣则先 `bumpContractVersion`），记 `contract.scope_widened` 并 `revalidateContract`。`startRetry`（673–710 行）同样只在 `revalidateContract` 无问题后消费 `pending_gate_adjudication`。`execWindow`（967–991 行）挂执行标记并持落地锁；`runGit`/`git` 辅助已存在。
- `ts/packages/hub/src/accept.ts`：`revalidateContract`（92–111 行）跑 `derive-json --force`、`validate` 与 `contractRequirements`，写 `validated`/`sha256`/`problems`；`acceptContract` 写 `ts.contract` 并记 `written_version`；`bumpContractVersion`（216–231 行）复制下一版并把 `written_version` 原样保留；`setContractBase`（232–237 行）改 `base_sha` 后 `revalidateContract`。`contractPaths(hub, ts)` 在 `contract.ts:326`，按 `ts.contract.key` 得 `.agent/plans/<key>.md/.json`；`SCOPE_SECTION_RE` 在 `contract.ts:107`；`contractRequirements`（`contract.ts:428`）要求 Scope 的 `forbidden_paths` 含 `gatePattern(ts)`。
- `ts/packages/hub/src/exec.ts`：`attemptsOf(runs)`（130 行，按路径排序的 `attempt-[0-9]{3}`）；`latestChecks(runDir)`（205–208 行，最近一份 `checks.json` 的 `results`，无则 `[]`）；`checkLog` 按最近 `checks.json` 的上两级目录拼 `item.log`；`checksPassed(runDir)`（277–280 行，要求 results 非空且条条 `status === "passed"`）；`ATTEMPT_CONCLUDED`、`getState`、`failedAttempt`、`reworkCommits`（同时看 `rework_chain` 与 `rework_chain_superseded`）、`carriedFrom`（同样看两链）均已存在。
- `ts/packages/hub/src/prompt.ts`：`cleanRebootSection(reworks)` 在 406–415 行（现有 5 行文案，既有测试钉住“## 干净重启（Clean Reboot，内核注入）”“请忽略先前失败尝试中的错误假设与局部修补路径”等子串）；`turnPrompt` 在 417–521 行，自动 Clean Reboot 判定在 513–519 行，末尾 `parts.push(...cleanRebootSection(...))`；`coordinatorParts` 在 564–618 行（已有 T105 `exec.gate_claim` 立案说明段）。
- `ts/packages/hub/src/constants.ts:190` 的 `OUTPUT_SPECS.coordinator` 与 `scripts/hub/coordinator.md`（139 行，CRLF）现有协调端交付与 T105 立案规则；既有 `gate-claim-triage.test.ts:1513-1517` 与 `:2673-2677` 钉住其中含 `triage-verdict.json`、`REJECT_GATE_CLAIM`、`APPROVE_GATE_HOTFIX`、`REWIND_CONTRACT` 等字样（本片只追加，不移除既有文字）。
- 既有测试面与兼容：`ts/packages/hub/test/` 现有 6 个文件（`exec-brief-forwarding.test.ts`、`gate-claim-triage.test.ts`、`hub-it06.test.ts`、`self-iterate.test.ts`、`single-model-reuse.test.ts`、`turn-policy.test.ts`）；`ts/tests/broker/` 现有 5 个文件（V04）。`hub-it06.test.ts` 钉住 Clean Reboot 既有子串与 `clean_reboot` 事件；`gate-claim-triage.test.ts` 直接以 `guard(ts, meta)` / `guard(ts, meta, {gateClaimDecision})` 调用、用真实 `BrokerAdjudicator.handleRpc` + `ControlDb` + `issueLaunchTicket` 做 dispatcher terminal `mail_send` 夹具，并钉住 `coordinator.md` 与 `OUTPUT_SPECS.coordinator` 的既有文字；`hub/test` 中没有任何用例钉住 `routineMoves` 的 5-exec 失败分支、`cleanRebootSection` 新增内容或 `tombstone` 字样。
- 旧门禁核对：全量 `tests/test_gate_*_baseline.py` 只有在 `tests/test_gate_t105_baseline.py` 命中本片关键字（`coordinator.json`、`readDraftDeliverable`、`startRework`、`pending_gate_adjudication`、`triage_verdict`、`## Tombstone`）。T105 基准只断言顶层 `required == ["letters","state"]`、顶层 `additionalProperties is False`、`triage_verdict` 子树的封闭形状与关键字子集、`package.json` 的 `./normative`/`./triage` 导出、`startRework(hub, ts, previous, "audit", deps)` 与 `readDraftDeliverable` 旧签名不变、以及 `## Tombstone` 已被规范合同提取当动态尾节。本片新增顶层可选 `tombstone`、新增 `./tombstone` 导出、保持既有导出签名不变，不推翻任何旧门禁断言，无需 `gate_compat`。
- 变异清单：`ts/mutations/hub-*.ts.json` 中大量（约 925 处）锚点引用本片会修改的 `taskstate.ts`/`engine.ts`/`exec.ts`/`runexec.ts`/`prompt.ts`/`constants.ts` 等；`ts/packages/contracts/test/mutation-specs.test.ts:114-145` 校验 `old` 原文必须出现。V03 会给出精确失配清单：只按真实新原文同步，禁止删减/弱化变异项。
- 基线检查：合同端只读核对，未运行命令/测试。内核已在基线副本上执行过 Validation commands（记录见内核基线检查记录）：G01（`tests/test_gate_t106_baseline.py`）由战前门禁端稍后写好并锁定，基线应失败；V01–V04 基线应通过。执行端不必在动手前重跑整套基线测试；发现基线、接口或必要文件与本节不符时按 Stop conditions 停下报告。规划端声明无仓库外事实；本合同的工具链与命令事实全部来自仓库内 `package.json`、来源文件与站主任务书，不依赖未核实的外部事实。

## Scope
- allowed_modified_files:
  - ts/packages/hub/package.json
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/exec.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/land.ts
  - ts/packages/hub/src/sweep.ts
  - ts/packages/broker/src/adjudicator.ts
  - scripts/hub/coordinator.md
  - scripts/hub/schemas/coordinator.json
  - ts/mutations/hub-*.ts.json
  - ts/packages/hub/src/tombstone.ts
  - ts/packages/hub/test/tombstone-reset.test.ts
- allowed_new_files:
  - ts/packages/hub/src/tombstone.ts
  - ts/packages/hub/test/tombstone-reset.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t106_*.py
  - tests/test_gate_*_baseline.py
  - tests/**
  - desktop/**
  - docs/**
  - ts/tools/**
  - ts/packages/cli/src/embedded-assets.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/commands.ts
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/triage.ts
  - ts/packages/hub/src/index.ts
  - ts/packages/hub/test/exec-brief-forwarding.test.ts
  - ts/packages/hub/test/gate-claim-triage.test.ts
  - ts/packages/hub/test/hub-it06.test.ts
  - ts/packages/hub/test/self-iterate.test.ts
  - ts/packages/hub/test/single-model-reuse.test.ts
  - ts/packages/hub/test/turn-policy.test.ts
  - ts/tests/**
  - ts/packages/contracts/**
  - ts/packages/base/**
  - ts/packages/config/**
  - ts/packages/dispatcher/**
  - ts/packages/ui/**
  - ts/package.json
  - ts/bun.lock
  - scripts/dispatch-pi.sh
  - scripts/hub/worker.md
  - scripts/hub/questions/**
  - scripts/hub/schemas/audit.json
  - scripts/hub/schemas/contract.json
  - scripts/hub/schemas/gate.json
  - scripts/hub/schemas/planner.json
- dependency_changes: forbidden（`ts/packages/hub/package.json` 只允许在 `exports` 中新增 `"./tombstone": "./src/tombstone.ts"`，`dependencies`/`devDependencies`/其他字段一字不动；不改 `ts/package.json` 与 `ts/bun.lock`）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

修改边界补充：
- `ts/packages/hub/package.json` 只许新增 `./tombstone` 一个 exports 键，既有键与顺序不动。
- `scripts/hub/schemas/coordinator.json` 保持 CRLF，只许在顶层 `properties` 新增可选 `tombstone`；顶层 `required` 与既有 `letters`/`state`/`triage_verdict` 定义一字不动；只能使用 11 个 `SCHEMA_KEYWORDS`（`description` 也只用这 11 个）。
- `ts/mutations/hub-*.ts.json` 只许在既有代码被合法改写导致锚点原文失配时同步为真实新原文；严禁删减、弱化、新增或重排变异项，严禁改非 `hub-*.ts.json` 的变异文件。
- `ts/packages/hub/src/exec.ts` 允许新增/导出纯只读辅助（如最近一次 check 的日志路径解析），不改既有导出签名与语义。
- `land.ts`/`sweep.ts` 默认保持原样；确需最小修改时必须给出断链后账目闭合的测试用例，并在执行报告说明改动理由。

## Behavior contract

### 一、固定实施顺序（避免先通读全部历史与 925 处锚点）
1. 只读确认 Repository facts 中的关键符号与基线一致（用搜索定位，不通读全仓、不通读全部变异清单）。
2. 新建 `ts/packages/hub/src/tombstone.ts`：`normalizedPatchSha256`、`attemptCheckSnapshot`、`analyzeExecConvergence`、`validateTombstone`。
3. 协议/静态层：`ts/packages/hub/package.json`（`./tombstone`）→ `scripts/hub/schemas/coordinator.json`（可选 `tombstone`）→ `adjudicator.ts` → `turn.ts`。
4. 守卫/投信：`taskstate.ts`（`guard`/`guardRework` 零进展熔断与强制墓志铭）→ `engine.ts`（`deliverCoordinatorLetter` tombstone 校验、归档、pending/stage、账本、零副作用拒收）。
5. 断链与 KEEP：`runexec.ts`（`runExec` 分支、`startTombstoneReset`、动态尾节清理、Scope 还原、Tombstone 渲染、成功才消费 pending；`startRework` 的 KEEP 摘要与成功才消费）+ 必要的 `exec.ts` 只读辅助。
6. 提示/文档/首轮直退：`prompt.ts` → `constants.ts` → `scripts/hub/coordinator.md` → `taskstate.ts` 的 `routineMoves` 六条件。
7. 新建 `ts/packages/hub/test/tombstone-reset.test.ts`，覆盖本文件第四、五节全部验收矩阵（含真实 Broker RPC）。
8. 运行 V01–V04；按 V03 的精确失配只同步 `ts/mutations/hub-*.ts.json` 真实新原文；核对 `land.ts`/`sweep.ts` 是否需要改（不需要就原样）。
9. 写执行报告（逐条 D01–D09、命令与结果、遗留问题、末尾执行说明规定的 JSON 代码块）。

### 二、`tombstone.ts`：证据模型、收敛分析与墓志铭校验
新建 `ts/packages/hub/src/tombstone.ts`，导出下列符号（均须通过严格 TS 编译、无不可见字符、不引入循环依赖；`analyzeExecConvergence` 与 `validateTombstone` 的 hub 形参只读取 `hub.repo`，类型用 `Pick<Hub, "repo">`，真实 `Hub` 与 `{ repo }` 夹具都能传）：

1. `normalizedPatchSha256(patchText: string): string`
   - 先把 `\r\n` 与单独 `\r` 规整为 `\n`；按行切分并丢弃 `diff --git ` 开头的行与 `index <hex>..<hex>` 开头的行（只剥这两类临时索引/路径头）；其余行按原顺序以 `\n` 连接，不加尾随换行，UTF-8 计算 SHA-256 小写 64 位 hex。
   - 去掉上述头之后若不含任何非空白内容（空补丁、仅空白、只有头行），固定返回 `"EMPTY"`。
   - 同一变更有不同临时 index 哈希或 CRLF/LF 差异时哈希相同；hunk 内容不同则哈希不同。
2. `attemptCheckSnapshot(runDir: string): AttemptCheckSnapshot`
   - 读取 `latestChecks(runDir)`（无 checks 记录时 results 视为空）；`status === "passed"` 计入 `passedIds`，其余（含缺 status）计入 `failedIds`；`failedChecks` 对每个失败项记录 `{ id, argv, logPath, logText }`：`id` 取 `item.id` 字符串；`argv` 取 `item.argv`（非数组记 `[]`）；`logPath` 按 `exec.ts` 既有规则（最近一份 `checks.json` 的上两级目录 + `item.log`）解析；`logText` 在日志文件存在时读全文，否则空串。
   - 从 `runDir/scope.json` 读 `violations` 数组长度作为 `scopeViolationCount`（缺失或读不出记 0）。
   - 返回普通 TS 对象：`{ passedIds: Set<string>; failedIds: Set<string>; failedChecks: Array<{ id: string; argv: string[]; logPath: string; logText: string }>; scopeViolationCount: number }`。
3. `analyzeExecConvergence(hub: Pick<Hub, "repo">, ts: PyDict): ExecConvergence`
   - 返回普通 TS 对象 `{ failedCheckAttempts: number; identicalToPrevious: boolean; hasRegression: boolean; regressedCheckIds: string[]; strictlyDecreasingFailures: boolean; lastFailureOrigin: "check" | "audit_post" | "none" }`。
   - 版本口径：`written_version = ts.contract.written_version`（缺失时回退 `ts.contract.version`，再缺按 `1n`）；只纳入 `meta.plan_version >= written_version` 的 attempt（同版本族；升版复制不改 written_version）。runs 目录为 `<hub.repo>/.agent/runs/<contract_task>`，attempt 列表用 `attemptsOf` 排序。
   - “已核验 attempt”口径：仅纳入 `latestChecks(runDir)` 为非空数组的 attempt；in-flight、ABANDONED、缺 checks、空 results 一律忽略，不因目录存在就计数。
   - `failedCheckAttempts` = 已核验 attempt 中 `failedIds.size > 0 || scopeViolationCount > 0` 的次数（“check --fresh 未通过”含纯范围越界）。
   - `identicalToPrevious`：最近两次失败 attempt（按 attempt 顺序取最后两个“已核验且失败”的快照）的 `normalizedPatchSha256(candidate.patch)` 相同（缺补丁文件按空串 → `"EMPTY"`，`EMPTY === EMPTY` 同样算相同）、`failedIds` 集合完全相等、且 `scopeViolationCount > 0` 真假一致时为 `true`；不足两次失败时为 `false`。
   - `hasRegression` / `regressedCheckIds`：在“已核验 attempt”序列中取最后两个快照 prev、cur；`regressedCheckIds = sorted(prev.passedIds ∩ cur.failedIds)`（按码点排序）；非空即 `hasRegression = true`；不足两个快照时为 `false` / `[]`。
   - `strictlyDecreasingFailures`：不足两个快照为 `false`；否则 `!hasRegression` 且 `cur.failedIds.size + (cur.scopeViolationCount > 0 ? 1 : 0) < prev.failedIds.size + (prev.scopeViolationCount > 0 ? 1 : 0)`。
   - `lastFailureOrigin`：最后一份已核验快照失败（`failedIds.size > 0 || scopeViolationCount > 0`）→ `"check"`；否则若 `ts.audit_post.verdict === "返工"` 且 `returnStages(ts.audit_post.target)` 含 `"5-exec"` → `"audit_post"`（终审退回不强制墓志铭）；其余（含无快照）→ `"none"`。
   - 无法定位 runs 目录（无 `hub.repo` 且无可用假设路径）时保守返回全零对象（0、false、false、[]、false、`"none"`）。
4. `validateTombstone(hub: Pick<Hub, "repo">, ts: PyDict, suffix: string, raw: PyValue): [PyDict | null, string | null]`
   - 参考 `triage.ts` 的 `[规范化记录|null, 原因|null]` 形式；任何失败必须给中文原因，绝不抛异常。输入 `raw` 不是 `Map`、缺字段、多余字段、类型不对一律拒收。
   - **结构校验**：`schema_version` 必须为 `"themis.tombstone.v1"`；`task_id` 为非空字符串且 ≤128 码点，必须等于主任务号 `pyStrValue(ts.task)`（带阶段后缀或其他任务号拒收）；`strategy` 只能是 `"ORACLE_RESET_WITH_TOMBSTONE"` 或 `"KEEP_REWORK_CHAIN"`；`keep_chain_reason` 若出现须为非空字符串 ≤400 码点，且当 `strategy === "KEEP_REWORK_CHAIN"` 时必须存在（`ORACLE_RESET_WITH_TOMBSTONE` 时可不给）。
   - **条数校验**（在 TS 侧，Schema 不表达）：`falsified_approaches` 为数组且长度 `1..4`；`overlooked_repo_anchors` 为数组且长度 `0..4`。
   - **条目结构**：`falsified_approaches` 每项为严格对象，只含且必含 `attempt`、`what_was_tried`、`failed_check_id`、`evidence_quote`（均非空字符串）；`overlooked_repo_anchors` 每项为严格对象，只含且必含 `file_path`、`anchor_quote`、`relevance_hint`（均非空字符串）。（输入草稿里出现多余字段或 `start_line`/`end_line` 一律拒收；行号只由内核归一化后填写。）
   - **禁伪代码**：对每条 `what_was_tried` 调 `assertNoCodeLeak(\`falsified_approaches[${i}].what_was_tried\`, value, 160, 2)`；每条 `relevance_hint` 调 `assertNoCodeLeak(\`overlooked_repo_anchors[${i}].relevance_hint\`, value, 100, 2)`；返回非 null 即以该原因拒收。
   - **历史失败证据原文反查**：`suffix === "5-exec"` 时：`attempt` 必须匹配 `^attempt-[0-9]{3}$` 且 `<hub.repo>/.agent/runs/<contract_task>/<attempt>` 真实存在；若 `failed_check_id === "SCOPE"`：读该 attempt 的 `scope.json` 的 `violations` 数组，序列化成可读文本（`JSON.stringify` 或 `dumps` 均可，只要包含 violation 字段原文）要求非空并 `locateNormalizedSubstring(text, evidence_quote, 8)` 命中；若 `failed_check_id === "AUDIT"`：把 `ts.audit_history` 中 `blockers` 文本合并为语料并要求非空且命中；否则在该 attempt 的 `latestChecks` 中找 `id === failed_check_id` 且 `status !== "passed"` 的项（找不到、或该项是 passed 则拒收，原因含 `failed_check_id`），读取其日志文件全文（文件不存在/为空则拒收，不得拿 status/reason 顶替原文），`locateNormalizedSubstring(logText, evidence_quote, 8)` 未命中即拒收（原因含 `evidence_quote`）。
   - **轨道 A（`suffix !== "5-exec"`）证据语料**：只读三类来源，合并为语料集合逐一反查 `locateNormalizedSubstring(text, evidence_quote, 8)`：(1) `.agent/mailbox/tasks/<主任务>-<suffix>/` 下 `report*.md`（`report.md`、`report.1.md`… 按文件名排序）；(2) `ts.stages.<suffix>.problems` 列表各元素以 `\n` 连接；(3) `ts.audit_history` 各项 `blockers` 以 `\n` 连接。语料为空或未命中即拒收（原因含 `evidence_quote`）；不得把执行端 attempt 日志当作轨道 A 语料。轨道 A 不对 `attempt`/`failed_check_id` 做目录存在性校验（仅作非空元数据）。
   - **干净基线锚点原文反查与行号**：`cleanBaseSha = pyTruthy(ts.oracle.sha) ? ts.oracle.sha : ts.base_head`；对每条 anchor 调 `readGitBlobText(hub.repo, cleanBaseSha, file_path)`，返回 `null` 即拒收（原因含 `file_path`）；再 `locateNormalizedSubstring(fileText, anchor_quote, 6)`，未命中拒收（原因含 `anchor_quote`）；命中后写入 1-based `start_line`、`end_line`（普通 number）。
   - **策略硬门槛**：`suffix === "5-exec"` 且 `strategy === "KEEP_REWORK_CHAIN"` 时调用 `analyzeExecConvergence(hub, ts)`；若 `hasRegression === true` 或 `strictlyDecreasingFailures !== true`，拒收且原因**逐字包含**“失败检查未严格单调递减或出现了回归震荡，禁止继续沿用污染的 rework_chain，请改用 ORACLE_RESET_WITH_TOMBSTONE 断链重置，或给站主发提问止损”。`suffix !== "5-exec"` 时只允许 `"ORACLE_RESET_WITH_TOMBSTONE"`，出现 `"KEEP_REWORK_CHAIN"` 拒收（原因含 `KEEP_REWORK_CHAIN` 与 `ORACLE_RESET_WITH_TOMBSTONE`）。
   - **返回的规范化记录**（PyDict/Map，用于归档、`pending_tombstone`、`stage.tombstone`）：保留 `schema_version`、`task_id`、`strategy`、`keep_chain_reason`（输入有才保留）、`falsified_approaches`（原字段）、`overlooked_repo_anchors`（每条追加已定位的 `start_line`、`end_line`）。

### 三、静态协议层（Schema / Broker / `readDraftDeliverable`）
1. `scripts/hub/schemas/coordinator.json`：顶层 `properties` 新增可选 `tombstone`（`type: "object"`、`additionalProperties: false`、`required: ["schema_version","task_id","strategy","falsified_approaches","overlooked_repo_anchors"]`）：
   - `schema_version`: `{"type":"string","const":"themis.tombstone.v1"}`；
   - `task_id`: `{"type":"string","minLength":1,"maxLength":128}`；
   - `strategy`: `{"type":"string","enum":["ORACLE_RESET_WITH_TOMBSTONE","KEEP_REWORK_CHAIN"]}`；
   - `keep_chain_reason`: `{"type":"string","minLength":1,"maxLength":400}`（可选属性，不放进 `required`）；
   - `falsified_approaches`: `{"type":"array","items":{"type":"object","additionalProperties":false,"required":["attempt","what_was_tried","failed_check_id","evidence_quote"],"properties":{...}}}`，四个字符串字段均 `minLength:1`，`maxLength` 依次 `64`、`160`、`64`、`2000`；
   - `overlooked_repo_anchors`: `{"type":"array","items":{"type":"object","additionalProperties":false,"required":["file_path","anchor_quote","relevance_hint"],"properties":{...}}}`，三个字符串字段均 `minLength:1`，`maxLength` 依次 `260`、`2000`、`100`；
   - 不使用任何 11 关键字之外的写法，不写 `minItems`/`maxItems`（条数由 `validateTombstone` 检查）；不写非 ASCII `pattern`，不写 `(?P…`。
2. `ts/packages/hub/package.json`：`exports` 新增 `"./tombstone": "./src/tombstone.ts"`，其余不动。
3. `ts/packages/broker/src/adjudicator.ts`：dispatcher 终端 `mail_send` 分支在读取 `coordinator-letters.json`（与既有可选 `triage-verdict.json`）之后、`validateAgainstRoleSchema(schemaPath, payload)` 之前，并列读取可选 `draft/tombstone.json`：
   - 文件不存在：不挂键，旧行为不变；
   - 文件存在但 `trim()` 为空：返回可恢复校验错误字符串（包含 `draft/tombstone.json`）；
   - 非法 JSON：返回可恢复校验错误字符串（包含 `draft/tombstone.json`）；
   - 合法 JSON 但不是对象（数组、标量、`null`）：返回可恢复校验错误字符串（包含 `draft/tombstone.json`）；
   - 合法对象：`payload['tombstone'] = parsed`，随后交给既有角色 Schema 校验（多余字段、错版本、错枚举、超长、条数等由 Schema + TS 分别拦）。Broker 不读 Git、不读状态、不引 Hub 依赖。
4. `ts/packages/hub/src/turn.ts`：`readDraftDeliverable` 的 `dispatcher` 分支并列读取可选 `draft/tombstone.json`，语义与既有 `triage-verdict.json` 完全一致：缺文件不挂 `tombstone` 键；文件存在但空白/非法 JSON/非对象（含数组）返回 `null`；合法对象挂 `tombstone` 键。既有 `triage_verdict` 读取与返回键保持不变。

### 四、投信前置校验、零进展熔断与强制墓志铭（`taskstate.ts` / `engine.ts`）
1. **公共选项**：`guard(ts, meta, options?)` 的 `options` 向后兼容地扩展为 `{ gateClaimDecision?: string; tombstone?: PyValue; repo?: string }`；旧的两参/三参调用（含 `gate-claim-triage.test.ts`、`allowedMoves(ts)`）必须继续可用。
   - 收敛分析所需 repo 的解析顺序：`options.repo`（非空字符串）→ 由 `ts.exec.run_dir` 上溯 4 级目录（`<repo>/.agent/runs/<contract_task>/attempt-NNN` → `<repo>`）→ 解析不到时按“无历史 attempt”处理（全零收敛，不触发新门槛）。
2. **`guardRework` 新门槛位置与优先级**：保持既有顺序（L1、`stageBusy`、`owner_rework` 提前放行、`gate_claim` 三阶段分支、`collect_failed`、`stalled`、非执行端 `MAX_STAGE_REWORKS`、`5-exec` `attempts_left === 0n`）；在其后、既有 `if (status === "failed") return null` 之前插入仅在 `suffix === "5-exec"` 生效的两项：
   - **零进展硬熔断**：`analyzeExecConvergence` 的 `identicalToPrevious === true` 时拒绝，原因**逐字包含**“最近两轮 attempt 产出了完全相同的补丁且失败检查毫无变化，模型已陷入确定性死锁：请给 contract-glm 返工细化步骤，或给站主发提问”。该熔断与是否附墓志铭无关；`owner_rework` 站主指定返工仍按既有提前放行优先。
   - **强制墓志铭门槛**：当 `lastFailureOrigin === "check"` 且（`failedCheckAttempts >= 2` 或 `hasRegression === true`）时，返工 `5-exec` 必须附 `options.tombstone`（非 `undefined`/`null`）；缺失则拒绝，原因**逐字包含** `draft/tombstone.json` 并提示两种合法策略（`ORACLE_RESET_WITH_TOMBSTONE` 或满足严格收敛门槛的 `KEEP_REWORK_CHAIN`）。`lastFailureOrigin === "audit_post"`、首次失败且无回归、或历史为空时不强制。
3. **`deliverCoordinatorLetter` 校验顺序与零副作用**：
   - 保持既有“先全部只读校验、后副作用”的边界：信形状 → triage（如需要）→ `guard`（新选项传 `repo: this.hub.repo` 与 `tombstone: item.get("tombstone") ?? undefined`）→ `reworkCarry` → brief 校验 → **墓志铭反查校验** → 才做任何副作用。
   - `tombstone` 只在“本封信是 `返工` 且收信人是工人且阶段后缀非空”时生效：此时若 `item` 带 `tombstone` 键（非 `undefined`/`null`），调 `validateTombstone(this.hub, ts, suffix, raw)`；失败时记一条 `letter.rejected` 账本事件并返回包含“墓志铭核验失败”与具体原因（含触发字段名）的拒收原因。若 `tombstone` 出现在给站主/其他类型的信里则忽略（不校验、不归档、不写状态）。
   - **零副作用定义**：任何拒收（缺 tombstone / tombstone 校验失败 / 零进展熔断 / 既有 guard/triage 拒收）时，除允许写一条 `letter.rejected` 账本事件外，不得写证据文件、不得改 `ts` 任何键（含 `pending_tombstone`、`stages[*].tombstone`、`reworks`、`exec.gate_claim`、`status`）、不得投递信件、不得 `saveState`。拒收测试需对比调用前后的 state 快照、evidence 目录有无与阶段记录。
   - **副作用区（全部前置校验通过后）**：若本次通过校验的返工信带有 `tombstone` 且已得规范化记录 `record`：
     - 归档到 `.agent/mailbox/tasks/<主任务>/evidence/tombstone-<utcCompact>.json`（主任务取 `ts.task.split("-")[0] || ts.task`，同秒重名依次加 `-1`、`-2` 不覆盖）；归档内容为规范化记录的 JSON（含嵌套对象与 `start_line`/`end_line`），并在记录上写 `evidence_path` 为仓库相对 POSIX 路径（`.agent/mailbox/tasks/<主任务>/evidence/<文件名>`）。
     - 目标 `suffix === "5-exec"`：`ts.set("pending_tombstone", record)`；记 `exec.tombstone_scheduled` 账本事件（含 `task`、`target`、`strategy`、`evidence_path`）。
     - 目标为轨道 A 非执行端阶段：`ts.stages[suffix].set("tombstone", record)`；记同名的 `exec.tombstone_scheduled` 账本事件（含 `task`、`target`、`strategy`、`evidence_path`）。
     - 随后照既有顺序完成其余副作用（写 brief、清 `owner_rework`、递增 `reworks`、阶段 `assigned`、投信、`saveState`）。
   - 既有 triage、`reworkCarry`、`owner_rework`、`hotfix` 逻辑与顺序不得破坏；`T105` 的 `gate_claim` 立案链路行为不变。

### 五、`runExec` 断链分支 `startTombstoneReset` 与 KEEP 消费（`runexec.ts` / `exec.ts`）
1. **分支位置**：`runExec` 的预算检查与 `execWindow` 保持不动；在 `execWindow` 内、`exec_env` 短路之后、`const carry = carrySource(...)` 之前检查 `ts.pending_tombstone`：
   - `strategy === "ORACLE_RESET_WITH_TOMBSTONE"` → 调 `startTombstoneReset(hub, ts, deps)`：
     - 成功（返回 `null`）：跳过 `carrySource`/`hotfixRecheck`/`startRework`/`startRetry`（以及会错用旧候选的分支），随后仍走既有尾部 `ensureReworkScope`（链已清空时自然返回 `[]`）、`syncExecutorLine` + 必要时 `revalidateContract`、`saveState`、`dispatchAttempt`；不得绕过预算、`execWindow` 与执行模型同步。
     - 失败（返回原因）：与既有 `startRework` 失败一致，`stop(problem)` 并返回 `notStarted("断链重置没有建成，执行端没有开始", problem, ...)`；`pending_tombstone` 保留，不新派 attempt。
   - `strategy === "KEEP_REWORK_CHAIN"` → 不拦截，照旧走 `carry`/`recheck`/`startRework`/`startRetry`；由 `startRework` 在成功后消费（见第 4 条）。
   - 其他/非 Map 的 `pending_tombstone` 值：不处理（交由既有流程；如为脏数据不崩）。
2. **`startTombstoneReset(hub: Hub, ts: PyDict, deps: ExecDeps = REAL_EXEC_DEPS): Promise<string | null>`**（从 `@themis/hub/runexec` 导出；成功 `null`，失败中文原因；失败时 `pending_tombstone` 保留、`rework_chain` 不迁出、不消费 pending）：
   - **前置只读校验（先于任何写盘）**：
     1. `previous` 解析：`ts.exec.run_dir` 为非空字符串且目录存在时取它，否则取 runs 目录最后一个 `attemptsOf`；`rework_chain` 非空而找不到 `previous` 时失败。
     2. 原版合同读取：`originalVersion = ts.contract.written_version`（缺失回退 `ts.contract.version`，再缺按 `1n`）；先读 `.agent/plans/<contract_task>.v<originalVersion>.md`，不存在且 `originalVersion === 1n` 时兼容读 `.agent/plans/<contract_task>.md`；读不到、或 `SCOPE_SECTION_RE` 定位不到 `## Scope` 一节时**拒绝重置**（返回原因，保留 `pending_tombstone`，不静默沿用被污染的 Scope）。
     3. 从原版合同提取原始 `## Scope` 整节正文（标题行 + 正文，保持原文）。
     4. `cleanBaseSha = pyTruthy(ts.oracle.sha) ? ts.oracle.sha : ts.base_head`（L1 无 oracle 自然回退 `base_head`）。
   - **归档取证 ref**：若 `ts.rework_chain` 非空，取最后一项的 `commit` 作为 `tip`，`latestAttemptName = purePathName(previous)`，执行 `git(["update-ref", "refs/themis/abandoned/${contract_task}/${latestAttemptName}", tip], hub.repo)`；失败则返回原因（此时尚未写合同/改状态）。
   - **REVISE 记录**：若 `previous` 非空且其状态不是 `REVISE`，参照 `startRework` 先 `writeReview(hub, ts, previous, "REVISE")`，再 `deps.runPd(hub, ["verdict", previous, "--verdict", "REVISE", "--class", failureClass, "--review", review])`（`failureClass`：`getState(previous) === "TIMEOUT"` → `"TIMEOUT"`，否则 `"EXECUTION_ERROR"`）；`verdict` 退出码非 0 则返回原因（保留 pending、不改合同）。
   - **升版**：若 `ts.contract.dispatched === true`，调 `bumpContractVersion(hub, ts)`；失败（如目标版本已存在）返回原因（保留 pending）。
   - **清理与还原（写新版合同 md）**：
     - 动态尾节清理：新增 `dropDynamicExecSections(text)`（保留 `dropRetrySections` 原行为给既有调用方），剥掉所有顶层 `## Rework`（含 `## Rework（…）`）、`## Retry`（含 `## Retry（重派第 N 次，内核追加）`）、`## Tombstone`（含旧 `## Tombstone（…）`）章节，直到下一个顶层 `## ` 或文末；不得误删 `###` 小节与其他规范章节，不得删 `## Gate Compat` / `## 站主决定`。结果中不得残留“不要从头重写”“上一轮的改动已经在工作目录里”等旧返工指令。
     - Scope 还原：用第 2 步原版 `## Scope` 整节（标题行与正文）替换当前合同中 `SCOPE_SECTION_RE` 命中的整节；随后检查 `ts.oracle.files` 每个文件是否被还原后 `forbidden_paths` 的某一项字面或 glob（`compilePatterns`/`matches` 语义）覆盖，未被覆盖的文件路径以缩进列表项追加进该节 `forbidden_paths` 列表；`oracle.files` 不删除。
     - 追加新节：`## Tombstone（负空间墓志铭，内核校验注入）`（标题逐字），正文至少含：
       - 干净基线重置声明：已切回干净基线 `<cleanBaseSha>`（L1 档位即 `base_head`）；旧 `## Rework`/`## Retry`/旧 `## Tombstone` 已剥离；`rework_chain` 已迁入 `rework_chain_superseded`；遗留提交取证引用 `refs/themis/abandoned/<contract_task>/<latestAttemptName>`（链为空时说明无旧链）。
       - “已证伪路径（禁止重走）”列表：逐条按规范化记录输出 `attempt`、`failed_check_id`、`what_was_tried` 与 `evidence_quote`（原文摘录）。
       - “落笔前必读基线代码锚点”列表：逐条输出 `path:L<start_line>-L<end_line>`、`relevance_hint` 与 `anchor_quote`；锚点为空时写“（无）”。
       - 若 `ts.pending_gate_adjudication` 非空，在 `## Tombstone` 节末尾按 `startRework` 相同字段与标题追加 `### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）` 小节（含合同/门禁引用与行号、`adjudication_note`、取证路径）。
   - **写盘与重新校验**：写入新版合同 md 后调 `setContractBase(hub, ts, cleanBaseSha, deps)`（内部跑 `revalidateContract`）；返回 problems 非空则返回 `断链重置合同没有通过校验：<problems joined>`，**保留 `pending_tombstone`（及 `pending_gate_adjudication`）**，不迁链、不消费 pending。
   - **仅在校验成功后**：
     - 若 `ts.rework_chain` 非空：把全部条目 `extend` 进 `ts.rework_chain_superseded`，再 `ts.delete("rework_chain")`（与 `startRework` 的 `rebuilt` 分支账目一致，保证 `land.ts`/`sweep.ts` 与 `reworkCommits`/`carriedFrom` 闭合）。
     - 消费 `ts.delete("pending_tombstone")`；若存在 `pending_gate_adjudication` 一并 `ts.delete("pending_gate_adjudication")`。
     - 记 `exec.tombstone_reset` 账本事件（含 `task`、`strategy: "ORACLE_RESET_WITH_TOMBSTONE"`、`base` = `cleanBaseSha`、`abandoned_ref`（有链时）、`evidence_path`（来自 pending 记录若有）、`superseded` 数量）。
     - 返回 `null`。
   - **规范指纹不变式**：断链成功后的新合同，其规范合同哈希（`normativeContractSha256`）必须等于 `written_version` 原版合同（升版/切换基线/剥离动态尾节/写入 Tombstone 都不改规范指纹——前提是原版 Scope 被逐字还原）。执行报告与测试应核对这一点。
3. **`runExec` 中 `startTombstoneReset` 的返回处理**：与 `startRework` 失败一致使用 `stop(problem)` 与 `notStarted(...)`（不新派 attempt、不消费 pending）；成功后才走 `dispatchAttempt`。
4. **`KEEP_REWORK_CHAIN` 的消费时机（`startRework` 增强）**：
   - `startRework` 只识别并消费 `strategy === "KEEP_REWORK_CHAIN"` 的 `pending_tombstone`；`ORACLE_RESET_WITH_TOMBSTONE` 不由 `startRework` 消费。
   - 在写新版合同 md 时（拼接 `reworkSection` 与既有 T105 裁决横幅之后），把墓志铭的排雷要点简要附在 `## Rework` 节末尾（例如 `### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）`：已证伪做法逐条一行 + 基线锚点 `path:Lstart-Lend`）；不删改 `reworkSection` 既有内容与横幅。
   - 仅当合同写盘且 `setContractBase`（`revalidateContract`）无问题时，才 `ts.delete("pending_tombstone")`；失败时返回既有“返工合同没有建成：…”并**保留** `pending_tombstone`。既有 `pending_gate_adjudication` 的消费时机（成功才删）保持不变。
5. **`land.ts` / `sweep.ts` 核对**：`landingChain` 现只读 `ts.rework_chain`，断链后为空、候选 base 回到 oracle/base_head，应能正常对账；`sweep` 的旧 attempt 归类现有逻辑应能覆盖。若测试证明必须补最小逻辑（如断链后旧 attempt 归类），才在允许文件内修改并补用例；否则保持原样并在报告说明未改原因。

### 六、轨道 A Clean Reboot 排雷注入与协调端收敛摘要（`prompt.ts`）
1. **`cleanRebootSection(reworks: bigint, tombstone?: PyValue)`**：保留现有 5 行文案逐字不变（既有测试钉住）；仅当传入的 `tombstone` 是合法 Map/规范化记录时，在其后追加：
   - “已证伪路径（禁止重走）”小节：逐条输出 `attempt`、`failed_check_id`、`what_was_tried` 与 `evidence_quote`；
   - “落笔前必读基线代码锚点”小节：逐条输出 `file_path:L<start_line>-L<end_line>` 与 `relevance_hint`（锚点为空时不追加或写“（无）”）。
   无 tombstone 时输出与现状逐字相同。
2. **`turnPrompt`**：读取 `ts.stages.<suffix>.tombstone`（仅当 `suffix` 非空且该阶段记录有 tombstone）；在 Clean Reboot 分支（`cleanReboot === true` 或自动判定命中）把该 tombstone 传给 `cleanRebootSection`。注入只发生在 Clean Reboot 回合，不影响普通开工/返工与非 Clean Reboot 回合；`hotfix` 期间照旧不触发 Clean Reboot。
3. **`coordinatorParts`**：当 `ts.exec` 存在、`exec.run_dir` 非空且 `exec.check_ok === false`（执行端检查没过、协调人被唤醒）时，追加客观摘要小节（例如 `## 执行端收敛分析（内核）`），内容来自 `analyzeExecConvergence(hub, ts)`：
   - 本合同写定版本下 `check --fresh` 未通过次数 `failedCheckAttempts`；
   - 零进展死锁 `identicalToPrevious`（为真时给醒目警告并提示不得继续普通返工，应给合同端返工或给站主提问）；
   - 回归 `hasRegression` 与 `regressedCheckIds`（非空列出）；
   - 严格单调递减 `strictlyDecreasingFailures`；
   - 失败来源 `lastFailureOrigin`（`check` / `audit_post` / `none`）；
   - 是否强制要求 `draft/tombstone.json`（判定与 `guardRework` 同一口径：`lastFailureOrigin === "check" && (failedCheckAttempts >= 2 || hasRegression)`），并说明 `KEEP_REWORK_CHAIN` 的严格收敛门槛与轨道 A 只许 `ORACLE_RESET_WITH_TOMBSTONE`。
   条件不满足时不得多输出该节（不影响既有协调端输入）。
4. **`constants.ts` 的 `OUTPUT_SPECS.coordinator` 与 `scripts/hub/coordinator.md`**：在保留既有 `triage-verdict.json` 文字的前提下追加 `draft/tombstone.json` 说明：触发条件（`5-exec` 检查来源累计失败 ≥2 或发生回归；轨道 A 连续返工 ≥2 且可选附带）、两种策略语义、JSON 字段与条数（1..4 / 0..4）、`what_was_tried` ≤160 码点/≤2 非空行、`relevance_hint` ≤100 码点/≤2 非空行、禁代码围栏与 unified diff 行、证据必须来自真实失败日志/轨道 A 报告与 `problems`/`audit_history`、锚点必须来自干净基线提交树并自动定位行号、畸形或伪造会被拒收且零副作用。不得删除既有规则。

### 七、`routineMoves` 首轮明朗失败六条件直退（`taskstate.ts`）
保持 `routineMoves(texts: readonly string[], ts?: PyDict): [PyDict[], string | null]` 签名与两参调用兼容。对 `suffix === "5-exec" && !check.startsWith("通过")` 不再一刀切唤醒，改为仅当 **6 个条件同时满足**才生成 `move("返工", "5-exec")`（由内核例行代办，不唤醒协调端）；任一不满足（含无法判定）一律照旧返回 `[[], "执行端的检查没过：原始失败还没人分诊，交协调人（错一次就是一个 attempt）"]`：
1. `ts !== undefined` 且可定位 runs（`ts.exec.run_dir` 非空且可上溯 4 级到 repo）；`analyzeExecConvergence` 的 `failedCheckAttempts === 1`（当前 written_version 合同族下恰好第一次 `check` 失败，本次尝试已计入）；且 `ts.exec.attempts_left` 为真值且 `pyIntOf(ts.exec.attempts_left) >= 1n`（非末次预算；缺失/非数值按不满足）。
2. `ts.exec.gate_claim` 不为真、`ts.exec.stalled` 不为真、`ts.exec.collect_failed` 不为真、`pyIntOf(pyGet(ts.exec, "conflicts", 0n)) === 0n`；`ts.exec` 不是 Map 时按不满足。
3. 执行端交付信 `需协调人决定` 为 `"无"` 或 `"无。"`（既有检查已保证，仍作为条件），且 `ts.exec.status` 不等于 `"TIMEOUT"`。
4. 失败性质明朗且不涉及战前门禁测试争议：`pyIntOf(pyGet(ts.exec, "scope_violations", 0n)) > 0n`，**或** 满足以下全部：`latestChecks(runDir)` 非空，且其中所有 `status !== "passed"` 的检查项都有数组 `argv`，且 `argv` 的每个字符串（把 `\` 规整为 `/`）既不精确等于 `ts.oracle.files` 中任一项，也不匹配 `gatePattern(ts)`（`compilePatterns`/`matches` 语义）；`latestChecks` 为空且 `scope_violations === 0` 时保守唤醒。
5. 第 3 条的 `需协调人决定` 判定沿用 `routineMoves` 既有前置分支（非“无”/“无。”在到达此分支前已唤醒）。
6. 任一条件因异常/缺字段无法判定时按不满足处理（保守唤醒），不得因老任务缺新字段而崩。

首次失败直退成功后，后续 `runExec` 走的仍是既有 `startRetry`/`startRework` 路径（不自动触发断链，不自动消费 tombstone）。

### 八、兼容性
- 既有导出签名与语义保持不变：`finishExec`、`startRework(hub, ts, previous, why, deps, recheck)`、`startRetry`、`runExec`、`ensureReworkScope`、`reworkAddedFiles`、`dropRetrySections`、`routineMoves(texts, ts?)`、`guard(ts, meta, options?)`、`allowedMoves`、`readDraftDeliverable`、`turnPrompt`（新增可选尾部参数）、`cleanRebootSection`（内部，新增可选第二参）；新增导出：`tombstone.ts` 的 `normalizedPatchSha256`、`attemptCheckSnapshot`、`analyzeExecConvergence`、`validateTombstone`（以及类型 `AttemptCheckSnapshot`、`ExecConvergence`，若导出不得造成编译问题），`runexec.ts` 的 `startTombstoneReset`。
- 旧 `state.json` 缺 `pending_tombstone`、`rework_chain_superseded`、`stages[*].tombstone`、`exec.status` 等新键时全部安全回退不崩。
- 无 `draft/tombstone.json` 的普通协调回合（含给站主提问/汇报、开工、无 5-exec 返工）与既有 T105 `draft/triage-verdict.json` 流程完全不受影响；`triage-verdict.json` 与 `tombstone.json` 同时出现时两者都要通过各自校验，任一不合法整封拒收。
- `scripts/hub/schemas/coordinator.json` 顶层 `required` 仍为 `["letters","state"]`，`triage_verdict` 与 `letters`/`state` 定义不变；T105 门禁基准与 `gate-claim-triage.test.ts` 的既有断言全部继续成立。
- 一回合有多封 `返工` 信时，同一份顶层 `tombstone` 按每封信的目标阶段各自校验与归档；给非返工信或给站主的信不消费、不校验该旁路；`task_id` 必须匹配主任务号。
- 不修改既有测试文件；新增测试不得 skip/only/todo，不得复制业务逻辑；`tombstone-reset.test.ts` 必须真实导入生产模块与真实 `BrokerAdjudicator`/`ControlDb`/`issueLaunchTicket` 夹具（参考 `gate-claim-triage.test.ts` 的 `worker.bootstrap` + `worker.tool` mail_send 两段式，覆盖缺文件、合法、空白、非法 JSON、非对象、多余字段、非法枚举）。

## Steps
1. 读取 Repository facts 列出的关键文件与符号，确认签名、行号与路径与基线一致；不一致就停止并报告，不猜。
2. 按第二节新建 `ts/packages/hub/src/tombstone.ts`（先纯函数与反查，保持无上层状态机副作用），并登记 `ts/packages/hub/package.json` 的 `./tombstone` 导出。
3. 按第三节修改 `scripts/hub/schemas/coordinator.json`、`ts/packages/broker/src/adjudicator.ts`、`ts/packages/hub/src/turn.ts`。
4. 按第四节修改 `ts/packages/hub/src/taskstate.ts`（`guard`/`guardRework` 新门槛）与 `ts/packages/hub/src/engine.ts`（`deliverCoordinatorLetter` tombstone 校验、归档、临时状态、账本、零副作用拒收）。
5. 按第五节修改 `ts/packages/hub/src/runexec.ts`（`runExec` 断链分支、`startTombstoneReset`、动态尾节清理、Scope 还原、Tombstone 渲染、pending 消费；`startRework` 的 KEEP 摘要与消费）与 `ts/packages/hub/src/exec.ts`（仅在需要时加只读辅助）。
6. 按第六节修改 `ts/packages/hub/src/prompt.ts`、`ts/packages/hub/src/constants.ts`、`scripts/hub/coordinator.md`；按第七节修改 `ts/packages/hub/src/taskstate.ts` 的 `routineMoves`。
7. 核对 `ts/packages/hub/src/land.ts`、`ts/packages/hub/src/sweep.ts`：现有账目语义够用则不改；确需改动才做最小修改并补用例。
8. 按第八节与 `Definition of done` 新建 `ts/packages/hub/test/tombstone-reset.test.ts`，直接调用真实生产模块与真实 Broker RPC 夹具，覆盖四组验收矩阵（收敛/回归/死锁/audit_post、反幻觉与自动行号、真实 RPC 畸形矩阵、断链闭环与零副作用、Clean Reboot 注入、routineMoves 六条件全矩阵与老状态兼容）。
9. 运行 V01–V04（按需用 `set -o pipefail` 方式查看输出，不把管道退出码当通过依据）；V03 报锚点失配时只按真实新原文同步 `ts/mutations/hub-*.ts.json`，不删不弱化；确认所有改动落在 Scope 允许集合内。
10. 写执行报告：逐条说明 D01–D09、自检命令与结果、遗留问题与阻塞原因、末尾附执行说明规定的 JSON 代码块；注明未改 `land.ts`/`sweep.ts` 的理由（若未改）。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：300s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t106_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要，基线应通过）：`bun run typecheck` · cwd：ts · 超时：300s · 期望退出码：0
- V02（必要，基线应通过）：`bun test packages/hub/test` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V03（必要，基线应通过）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V04（必要，基线应通过）：`bun test --max-concurrency 4 tests/broker` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`

## Definition of done
- D01：`tombstone.ts` 的 `normalizedPatchSha256`、`attemptCheckSnapshot`、`analyzeExecConvergence` 按第二节口径工作：空/空白补丁为 `EMPTY`，CRLF 与临时 index 头不影响哈希；同补丁同失败集触发 `identicalToPrevious`，V01 过 V02 红 → V01 红 V02 过识别 `hasRegression` 与 `regressedCheckIds`，无回归且失败权重严格下降才 `strictlyDecreasingFailures === true`，`lastFailureOrigin` 区分 `check`/`audit_post`/`none`，版本与已核验 attempt 口径排除旧版本、in-flight、ABANDONED、空 checks；证据：V02、G01；目的：收敛/回归/死锁判定必须基于真实历史检查，不能靠猜或目录存在。
- D02：`validateTombstone` 完整执行条数与结构校验、`assertNoCodeLeak` 限长与禁伪代码、`5-exec` 历史 attempt 失败日志/SCOPE/AUDIT 原文反查、轨道 A 报告/`problems`/`audit_history` 语料反查、干净基线 `readGitBlobText` + 锚点原文反查并自动填入真实 1-based `start_line`/`end_line`，`KEEP_REWORK_CHAIN` 硬门槛与轨道 A 只许 `ORACLE_RESET_WITH_TOMBSTONE` 生效，伪造日志/文件/符号/超条数/代码围栏/diff 行全部拒收并给出可定位原因；证据：V02、G01；目的：墓志铭必须是有原文证据的约束，不能让协调端或模型幻想。
- D03：`coordinator.json` 新增可选 `tombstone` 仍只用 11 个关键字、顶层 `required` 仍为 `["letters","state"]`、各层 `additionalProperties:false`、`schema_version`/`strategy` 的 `const`/`enum` 正确；`schemaProblems` 空；Broker 与 `readDraftDeliverable` 对 `draft/tombstone.json` 做到缺文件兼容、合法挂键、空白/非法 JSON/非对象可恢复拒收，并覆盖真实 `BrokerAdjudicator.handleRpc('worker.bootstrap' / 'worker.tool' mail_send)` + `ControlDb` + `issueLaunchTicket` 两段式（缺文件、合法、空白、非法 JSON、非对象、多余字段、非法枚举）；证据：V02、V04、G01；目的：畸形旁路必须挡在静态入口，普通回合零负担。
- D04：`guard`/`guardRework` 向后兼容地执行零进展硬熔断（`identicalToPrevious` 时拒收且文案逐字含死锁提示）与强制墓志铭门槛（`lastFailureOrigin === "check"` 且累计失败 ≥2 或回归时缺 `draft/tombstone.json` 拒收）；`deliverCoordinatorLetter` 在任何副作用前完成 tombstone 反查校验，合法记录归档到 `evidence/tombstone-<utcCompact>.json`（同秒 `-N` 不覆盖）、按 `5-exec` 写 `pending_tombstone` / 轨道 A 写 `stages[suffix].tombstone` 并记 `exec.tombstone_scheduled`；任何拒收零业务副作用（无证据文件、state/stage/reworks/门禁状态不变、不投信），只允许 `letter.rejected` 账本事件；既有 T105 立案链路与 `owner_rework` 优先级不变；证据：V02、G01；目的：投信与执行分离、拒收原子化，非法墓志铭不污染状态。
- D05：`startTombstoneReset` 完整闭环：历史链 tip 写 `refs/themis/abandoned/<contract_task>/<latestAttemptName>`；旧链迁入 `rework_chain_superseded` 并删除 `rework_chain`；`base_sha` 切回 `oracle.sha`（L1 无 oracle 切回 `base_head`）；从 `written_version` 原版合同还原干净 `## Scope`（原版缺失/无 Scope 时拒绝并保留 `pending_tombstone`）且 `oracle.files` 仍在 `forbidden_paths`；剥净旧 `## Rework`/`## Retry`/旧 `## Tombstone`（新合同不含“不要从头重写”）；写入 `## Tombstone（负空间墓志铭，内核校验注入）`（含干净基线声明、已证伪路径、`path:Lstart-Lend` 锚点；有 `pending_gate_adjudication` 时一并附裁决横幅）并通过 `revalidateContract`，且断链后规范合同哈希等于原版；仅成功后消费 `pending_tombstone`（及随附 `pending_gate_adjudication`）、记 `exec.tombstone_reset` 并进入 `dispatchAttempt`（仍经 `execWindow`/预算/执行模型同步）；校验失败时保留 `pending_tombstone`、不迁链、不派新 attempt；证据：V02、G01；目的：真正切断污染返工链并回到干净基线，且任何失败都可安全重试。
- D06：`KEEP_REWORK_CHAIN` 只在 `strictlyDecreasingFailures && !hasRegression` 通过校验后生效；`startRework` 把墓志铭摘要附在 `## Rework` 末尾并在 `setContractBase` 成功后才消费 `pending_tombstone`，失败保留；轨道 A 连续返工 ≥2 且阶段有已校验 `tombstone` 时 `cleanRebootSection`/`turnPrompt` 注入已证伪做法与真实行号锚点，无 tombstone 时 Clean Reboot 文案与现状逐字相同；`coordinatorParts` 在 `5-exec` 检查失败唤醒协调端时展示收敛摘要与是否强制 `draft/tombstone.json`；`constants.ts` 与 `scripts/hub/coordinator.md` 追加同一协议说明且保留既有文字；证据：V02、G01；目的：轨道 A 重启不失忆，协调端基于客观数据决策。
- D07：`routineMoves` 保持两参兼容，按第七节 6 个条件实现首轮明朗失败直退 `5-exec`：首轮纯范围越界或红的全部检查均不涉及战前门禁（`oracle.files`/`gatePattern`）时由内核例行返工不唤醒；红在门禁基准测试、`TIMEOUT`、第 2 次及以上失败、`gate_claim`/`stalled`/`collect_failed`/`conflicts`/末次预算、空检查记录、无法解析 repo 或老状态缺字段时一律准确唤醒协调端；证据：V02、G01；目的：只自动化低风险第一次失败，绝不自动化门禁争议或末次预算。
- D08：新建 `ts/packages/hub/test/tombstone-reset.test.ts` 存在，直接调用真实生产模块与真实 RPC 夹具，覆盖任务书四组验收矩阵（收敛/回归/死锁/audit_post；反幻觉与自动行号；真实 Broker RPC 畸形矩阵；`startTombstoneReset` 全闭环与零副作用拒收、revalidate 失败保留 pending；轨道 A Clean Reboot 注入与 `routineMoves` 六条件全矩阵及老状态兼容），无 skip/only/todo、不复制业务逻辑；既有 Hub/Broker/contracts 测试一字未改且全绿；证据：V02、V03、V04、G01；目的：新能力用真实实现证明，不靠放宽或空断言。
- D09：所有改动严格落在 Scope 允许集合内（新增仅 `tombstone.ts` 与 `tombstone-reset.test.ts`；修改仅允许清单文件；`package.json` 只加 `./tombstone` exports；`ts/mutations/hub-*.ts.json` 只同步真实新原文，未删减/弱化/新增变异项）；无依赖变化、无桌面端改动、无生成资产手改、无越界文件；V01–V04 全部退出 0 且输出匹配、G01 由红转绿；`land.ts`/`sweep.ts` 未改时报告已说明依据；证据：V01、V02、V03、V04、G01、scope、review；目的：不越界、不破坏他人契约与既有回归能力。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `contractPaths`、`SCOPE_SECTION_RE`、`latestChecks`、`readDraftDeliverable`、`BrokerAdjudicator` 入口行为与文中不一致）。
- 必须修改允许范围之外的文件（含 `tests/test_gate_*_baseline.py`、`tests/test_gate_t106_*.py`、`normative.ts`、`schema.ts`、`commands.ts`、既有测试、`desktop/**`）才能继续。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如同一场景多种口径无法按本文件裁决）。
- 达到单轮时限。
- 注意：不要为“验证基线”而在动手前重跑整套基线测试（内核已记录基线检查）；按需运行与改动相关的检查即可。

## Budget
- max_attempts_total: 10（按 task-id `t106-tombstone-reset-p2` 跨版本累计；此前已用 0 次，本版至少保留 2 次 attempt）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000（按 task-id `t106-tombstone-reset-p2` 跨版本累计；此前已用 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：调查与定点读码 ≤ 8 分钟；实现（tombstone.ts、协议、守卫、断链、提示、直退）≤ 18 分钟；新建 `tombstone-reset.test.ts`（含真实 Broker RPC）≤ 10 分钟；验证与变异锚点同步 ≤ 4 分钟；总计 ≤ 40 分钟（2400s）

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D09，列出自检命令与结果、遗留问题与阻塞原因，说明 `land.ts`/`sweep.ts` 是否需要改动及理由，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不改任何既有测试文件、旧门禁基准或变异项。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不在 `draft/report.md` 里写孤立 JSON 代码块之外的非约定产物；不把 `desktop/**`、`tests/test_gate_*` 纳入改动。

## Rework（返工第 1 轮，内核追加）

- 基线 `f6dc28cd9e7bba6c71dbeb44307f08244423a28e` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过；上一轮执行报告里没做完的也列在下面。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ... the working copy of \'tests/test_gate_t106_baseline.py\', LF will be replaced by CRLF the next time Git touches it\n').returncode
    FAILED tests/test_gate_t106_baseline.py::test_clean_reboot_and_coordinator_analysis_prompts - AssertionError: FAIL clean reboot keeps old lines and adds record facts; normal turn does not 34 |   test("clean reboot keeps old lines and adds record facts; normal turn does not", () => {
      35 |     const f = fixture(); (f.ts.get("stages") as Map<string, PyValue>).get("2-contract")!.set("tombstone", tombstone());
      36 |     const clean = turnPrompt(f.hub, f.ts, "contract-glm", "T106-2-contract", [reworkLetter], f.root, null, null, null, null, null, true);
      37 |     expect(clean).toContain("## 干净重启（Clean Reboot，内核注入）");
      38 |     expect(clean).toContain("请忽略先前失败尝试中的错误假设与局部修补路径");
      39 |     expect(clean).toContain("假设无需恢复原版范围"); expect(clean).toContain("anchor.ts:L9-L10"); expect(clean).toContain("恢复前读基线锚点");
                             ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "假设无需恢复原版范围"
      Received: "# 本回合输入（内核）\n\n- 你：contract-glm（合同端）\n- 主任务：T106 prompt\n- 本回合的任务：T106-2-contract\n- 工作目录：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-6lkzDQ\n- 仓库主工作区（只读参考）：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-6lkzDQ（工作区文件用 `fs_read` / `fs_list` / `fs_search` 读或检索 `src/<相对路径>`，草稿产物写入 `draft/<文件名>`）\n- 你的 state.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-6lkzDQ\\.agent\\mailbox\\tasks\\T106-2-contract\\state.md\n- 你的 report.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-6lkzDQ\\.agent\\mailbox\\tasks\\T106-2-contract\\report.md（内核按你的输出写）\n- 本回合时限：40 分钟。到点整个回合作废、什么也交不出：先把能确定的做完并交付，没做完的写进交付信，不要把时间耗在调查上\n\n## 新信\n\n---\nmsg-id: m1\nfrom: womovie-c8\nto: contract-glm\ntask-id: T106-2-contract\nin-reply-to: \ntype: 返工\n---\n摘要: 返工\n\n\n## 任务书（C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-6lkzDQ\\.agent\\mailbox\\tasks\\T106-2-contract\\brief.md）\n\n（没有任务书）\n\n## 合同要求（内核会逐项核对）\n\n- 第一行：`# TASK: t106`；Identity 的 plan_version 写 1、base_sha 写 0000000000000000000000000000000000000000。这两项由内核决定，写错了内核会改正；门禁提交后内核再把 base_sha 改成基准测试的提交。版本号与当前 HEAD 不用你操心，validate 的“base_sha 不是当前 HEAD”只是提示。\n- executor 行照抄：`- executor: role:execution`；integration_actions 写 `local_branch, merge`。\n- Scope 的 forbidden_paths 包含 `tests/test_gate_t106_*.py`（门禁测试，执行端不能碰）。\n- Validation commands 要有一条门禁检查，照这个格式写（ID 可以换，但要是一个大写字母加两位数字，调度器只认这种编号）：`- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t106_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\\d+ passed``。门禁测试由门禁端稍后写好、内核做成基线提交，你只写这一行。\n- Validation commands：ts 包里跑整套 vitest 的检查，一律带 `--maxWorkers=4 --minWorkers=1`（两个一起给：vitest 2.1.8 只给 max 会 RangeError；默认按核数开 worker，每个再起 Python/Node/Bun 子进程，本机 16 核、提交上限 20 GB 跑不下）。\n- Budget 的 max_attempts_total 与 max_wall_seconds_total 是 `t106` 各版本的累计上限（调度器跨版本累计）：已用掉 0 次、0 秒。总数要把它们算进去，给这一版至少留 2 次 attempt 与 2 倍单次时限。\n- 格式照 .agents/skills/plan-task/contract-template.md 与 contract-guide.md（在工作目录里，先读）。\n- 推旧门禁一代（改别的主任务的 tests/test_gate_*_baseline.py）时，交差输出里另给 gate_compat，一处改动一条：file 写门禁文件，test 写用例名或函数名（模块级的写“（模块级）”），old 照基线上的文件逐字抄这一行（去掉行首缩进），new 写改成的这一行；新增一行 old 写空串，删掉一行 new 写空串，跨几行的改动拆成每行一条。内核把它附在合同末尾，执行端交差后拿候选在旧门禁上的改动与它逐条对账，多的、少的写进交付信（只报告）。不推旧门禁就不给。\n\n## 这一回合的工具（Quizs Broker v2）\n\n- 可用工具：`fs_read`、`fs_list`、`fs_search`、`fs_write`、`fs_patch`、`state_record`、`mail_send`（没有 `bash_exec`）。\n- 看文件用 `fs_read`、`fs_list`、`fs_search`（工作区用 `src/<路径>`，只读输入用 `inputs/<路径>`；`fs_search` 支持按正则或字面量检索文本与行号）；`fs_write`、`fs_patch` 只用来写 `draft/` 产物（`draft/report.md`、`draft/state.md`、`draft/contract.md`、可选 `draft/contract-meta.json`），`src/` 一律不写。\n- 合同长时可用 `fs_write` 先写 `draft/contract.md` 第一段，再用 `fs_patch` 分段追加，最后调用 `mail_send` 交差。\n\n## 交差（写入 draft 产物并调用 mail_send）\n\n- 这一回合做完，先把本岗位的草稿产物通过 `fs_write` / `fs_patch` 写入 `draft/` 根目录：\n  - `draft/report.md`、`draft/state.md`、`draft/contract.md`（若需声明 `gate_compat` 或 `downstream_notes` 另写 `draft/contract-meta.json`）\n- 然后调用 `mail_send`（`to=\"womovie-c8\"` 等有效收信人，`kind=\"DELIVERY\"` / `disposition=\"DELIVERED\"` 等）交差；内核会用岗位 Schema 校验草稿产物，不合时退回并说明原因。\n- 交差以 `draft/` 产物与 `mail_send` 为准，不在正文中输出孤立 JSON 代码块。\n\n另写入 `draft/contract.md`（合同 Markdown 全文；若需声明推旧门禁 `gate_compat` 或 `downstream_notes`，可另写 `draft/contract-meta.json`：`{\"gate_compat\": [{\"file\": \"<tests/test_gate_tNNN_baseline.py>\", \"test\": \"<用例名或函数名>\", \"old\": \"<原值>\", \"new\": \"<新值>\"}], \"downstream_notes\": \"…\"}`）\n\n## 干净重启（Clean Reboot，内核注入）\n\n- 本阶段已连续返工 2 次，内核已将旧的 `state.md` 归档并为你开启全新上下文。\n- 请忽略先前失败尝试中的错误假设与局部修补路径，直接以当前合同、任务书与本封返工信的要求为准，从头干净完成本阶段工作。\n- 交付前逐条核对返工信与合同约束，避免沿用前几轮失败的思路。\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a001-verify-b5dpfa1j\ts\[eval]:39:19)
            at C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a001-verify-b5dpfa1j\ts\[eval]:56:15
      
      FAIL coordinator summary appears only for check_ok false with run_dir 40 |     const normal = turnPrompt(f.hub, f.ts, "contract-glm", "T106-2-contract", [reworkLetter], f.root, null, null, null, null, null, false);
      41 |     expect(normal).not.toContain("假设无需恢复原版范围");
      42 |   });
      43 |   test("coordinator summary appears only for check_ok false with run_dir", () => {
      44 |     const f = fixture(); const prompt = turnPrompt(f.hub, f.ts, "womovie-c8", "T106", [], f.root);
      45 |     expect(prompt).toContain("执行端收敛分析");
                              ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "执行端收敛分析"
      Received: "# 本回合输入（内核）\n\n- 你：womovie-c8（调度代理端（协调人））\n- 主任务：T106 prompt\n- 本回合的任务：T106\n- 工作目录：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-ft1aOh\n- 仓库主工作区（只读参考）：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-ft1aOh（工作区文件用 `fs_read` / `fs_list` / `fs_search` 读或检索 `src/<相对路径>`，草稿产物写入 `draft/<文件名>`）\n- 你的 state.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-ft1aOh\\.agent\\mailbox\\tasks\\T106\\state.md\n- 你的 report.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-lgs0FS\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-ft1aOh\\.agent\\mailbox\\tasks\\T106\\report.md（内核按你的输出写）\n- 本回合时限：10 分钟。到点整个回合作废、什么也交不出：先把能确定的做完并交付，没做完的写进交付信，不要把时间耗在调查上\n\n## 新信\n\n（没有新信）\n\n## 主任务状态（内核）\n\n| 阶段 | 工人 | 状态 | 备注 |\n|---|---|---|---|\n| T106-1-plan | planner-opus | delivered |  |\n| T106-2-contract | contract-glm | failed |  |\n| T106-3-gate-pre | gate-sonnet | delivered |  |\n| T106-3j-jev | jev-judge | delivered |  |\n| T106-4-audit-pre | audit-sonnet | delivered |  |\n| T106-5-exec | exec-step | delivered |  |\n| T106-6-gate-post | gate-sonnet | delivered |  |\n| T106-6j-jev | jev-judge | delivered |  |\n| T106-7-audit-post | audit-sonnet | delivered |  |\n\n- 合同：无（validate 未通过/未写）\n- 基准测试：未锁定\n- 一审：无；终审：无\n- 执行：check 未通过\n- 战后门禁：未开始\n- JEV：未启用\n- 返工次数：2-contract 2 次（执行端以外每个阶段最多 3 次）\n\n**内核此刻允许的下一步**（只是提示，投递时照样逐封校验）：\n- （没有：等待工人或站主）\n\n## 这一回合的工具（Quizs Broker v2）\n\n- 可用工具：`fs_read`、`fs_list`、`fs_search`、`fs_write`、`state_record`、`mail_send`（无 `fs_patch`，无 `bash_exec`）。\n- 看文件用 `fs_read`、`fs_list`、`fs_search`（工作区用 `src/<路径>`，只读输入用 `inputs/<路径>`，依赖目录用 `deps/<路径>`；`fs_search` 支持按正则或字面量检索文本与行号，优先用于快速定位）；写产物用 `fs_write` 写入 `draft/<文件名>`，`src/` 一律只读不改。\n- 可用 `state_record` 记录进度断点；交差时写入 `draft/` 产物并调用 `mail_send`。\n\n## 交差（写入 draft 产物并调用 mail_send）\n\n- 这一回合做完，先把本岗位的草稿产物通过 `fs_write` 写入 `draft/` 根目录：\n  - `draft/coordinator-letters.json`（JSON 数组；每封信必填字符串字段：`to`、`type`（开工/返工/通过/等待/停止/汇报/提问）、`task_id`、`in_reply_to`（所回复 msg-id 或 `\"none\"`）、`摘要`、`提交`、`验证`、`偏离`、`需协调人决定`、`证据`（字符串，不是数组）；`开工`/`返工` 另必填 `brief`；禁止其他多余字段）与 `draft/state.md`（进度断点）\n- 然后调用 `mail_send`（`to` 填有效目标工人如 `\"exec-step\"` / `\"contract-glm\"` / `\"gate-sonnet\"` / `\"audit-sonnet\"` / `\"planner-opus\"`，禁止自发给 `\"womovie-c8\"`；`kind=\"HANDOFF\"`、`disposition=\"HANDOFF\"` 或 `\"DELIVERED\"`）交差；内核会用岗位 Schema 校验草稿产物，不合时退回并说明原因。\n- 交差以 `draft/` 产物与 `mail_send` 为准，不在正文中输出孤立 JSON 代码块。\n\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a001-verify-b5dpfa1j\ts\[eval]:45:20)
            at C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a001-verify-b5dpfa1j\ts\[eval]:56:15
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...20)\n      at C:\\Code\\.tt-worktrees\\ThemisTally-t106-tombstone-reset-p2-a001-verify-b5dpfa1j\\ts\\[eval]:56:15\n\n').returncode
    11 failed, 1 passed in 5.76s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/tombstone.ts(269,34): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/tombstone.ts(289,32): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D01（partial）：tombstone.ts 核心函数已实现，未运行测试
- D02（partial）：validateTombstone 已实现，未运行测试
- D03（not_done）：coordinator.json 与 Broker/turn 层未改
- D04（not_done）：taskstate.ts/engine.ts 未改
- D05（not_done）：runexec.ts 未改
- D06（not_done）：prompt.ts/constants.ts/coordinator.md 未改
- D07（not_done）：routineMoves 六条件未实现
- D08（not_done）：测试文件未创建
- 另有 4 项从略，见上一轮的执行报告。

## Rework（返工第 2 轮，内核追加）

- 基线 `6cf6ddf47b0a7a31023e56c7c04528e20cea3dd8` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ... the working copy of \'tests/test_gate_t106_baseline.py\', LF will be replaced by CRLF the next time Git touches it\n').returncode
    FAILED tests/test_gate_t106_baseline.py::test_clean_reboot_and_coordinator_analysis_prompts - AssertionError: FAIL clean reboot keeps old lines and adds record facts; normal turn does not 34 |   test("clean reboot keeps old lines and adds record facts; normal turn does not", () => {
      35 |     const f = fixture(); (f.ts.get("stages") as Map<string, PyValue>).get("2-contract")!.set("tombstone", tombstone());
      36 |     const clean = turnPrompt(f.hub, f.ts, "contract-glm", "T106-2-contract", [reworkLetter], f.root, null, null, null, null, null, true);
      37 |     expect(clean).toContain("## 干净重启（Clean Reboot，内核注入）");
      38 |     expect(clean).toContain("请忽略先前失败尝试中的错误假设与局部修补路径");
      39 |     expect(clean).toContain("假设无需恢复原版范围"); expect(clean).toContain("anchor.ts:L9-L10"); expect(clean).toContain("恢复前读基线锚点");
                             ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "假设无需恢复原版范围"
      Received: "# 本回合输入（内核）\n\n- 你：contract-glm（合同端）\n- 主任务：T106 prompt\n- 本回合的任务：T106-2-contract\n- 工作目录：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-8OJ7GS\n- 仓库主工作区（只读参考）：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-8OJ7GS（工作区文件用 `fs_read` / `fs_list` / `fs_search` 读或检索 `src/<相对路径>`，草稿产物写入 `draft/<文件名>`）\n- 你的 state.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-8OJ7GS\\.agent\\mailbox\\tasks\\T106-2-contract\\state.md\n- 你的 report.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-8OJ7GS\\.agent\\mailbox\\tasks\\T106-2-contract\\report.md（内核按你的输出写）\n- 本回合时限：40 分钟。到点整个回合作废、什么也交不出：先把能确定的做完并交付，没做完的写进交付信，不要把时间耗在调查上\n\n## 新信\n\n---\nmsg-id: m1\nfrom: womovie-c8\nto: contract-glm\ntask-id: T106-2-contract\nin-reply-to: \ntype: 返工\n---\n摘要: 返工\n\n\n## 任务书（C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-8OJ7GS\\.agent\\mailbox\\tasks\\T106-2-contract\\brief.md）\n\n（没有任务书）\n\n## 合同要求（内核会逐项核对）\n\n- 第一行：`# TASK: t106`；Identity 的 plan_version 写 1、base_sha 写 0000000000000000000000000000000000000000。这两项由内核决定，写错了内核会改正；门禁提交后内核再把 base_sha 改成基准测试的提交。版本号与当前 HEAD 不用你操心，validate 的“base_sha 不是当前 HEAD”只是提示。\n- executor 行照抄：`- executor: role:execution`；integration_actions 写 `local_branch, merge`。\n- Scope 的 forbidden_paths 包含 `tests/test_gate_t106_*.py`（门禁测试，执行端不能碰）。\n- Validation commands 要有一条门禁检查，照这个格式写（ID 可以换，但要是一个大写字母加两位数字，调度器只认这种编号）：`- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t106_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\\d+ passed``。门禁测试由门禁端稍后写好、内核做成基线提交，你只写这一行。\n- Validation commands：ts 包里跑整套 vitest 的检查，一律带 `--maxWorkers=4 --minWorkers=1`（两个一起给：vitest 2.1.8 只给 max 会 RangeError；默认按核数开 worker，每个再起 Python/Node/Bun 子进程，本机 16 核、提交上限 20 GB 跑不下）。\n- Budget 的 max_attempts_total 与 max_wall_seconds_total 是 `t106` 各版本的累计上限（调度器跨版本累计）：已用掉 0 次、0 秒。总数要把它们算进去，给这一版至少留 2 次 attempt 与 2 倍单次时限。\n- 格式照 .agents/skills/plan-task/contract-template.md 与 contract-guide.md（在工作目录里，先读）。\n- 推旧门禁一代（改别的主任务的 tests/test_gate_*_baseline.py）时，交差输出里另给 gate_compat，一处改动一条：file 写门禁文件，test 写用例名或函数名（模块级的写“（模块级）”），old 照基线上的文件逐字抄这一行（去掉行首缩进），new 写改成的这一行；新增一行 old 写空串，删掉一行 new 写空串，跨几行的改动拆成每行一条。内核把它附在合同末尾，执行端交差后拿候选在旧门禁上的改动与它逐条对账，多的、少的写进交付信（只报告）。不推旧门禁就不给。\n\n## 这一回合的工具（Quizs Broker v2）\n\n- 可用工具：`fs_read`、`fs_list`、`fs_search`、`fs_write`、`fs_patch`、`state_record`、`mail_send`（没有 `bash_exec`）。\n- 看文件用 `fs_read`、`fs_list`、`fs_search`（工作区用 `src/<路径>`，只读输入用 `inputs/<路径>`；`fs_search` 支持按正则或字面量检索文本与行号）；`fs_write`、`fs_patch` 只用来写 `draft/` 产物（`draft/report.md`、`draft/state.md`、`draft/contract.md`、可选 `draft/contract-meta.json`），`src/` 一律不写。\n- 合同长时可用 `fs_write` 先写 `draft/contract.md` 第一段，再用 `fs_patch` 分段追加，最后调用 `mail_send` 交差。\n\n## 交差（写入 draft 产物并调用 mail_send）\n\n- 这一回合做完，先把本岗位的草稿产物通过 `fs_write` / `fs_patch` 写入 `draft/` 根目录：\n  - `draft/report.md`、`draft/state.md`、`draft/contract.md`（若需声明 `gate_compat` 或 `downstream_notes` 另写 `draft/contract-meta.json`）\n- 然后调用 `mail_send`（`to=\"womovie-c8\"` 等有效收信人，`kind=\"DELIVERY\"` / `disposition=\"DELIVERED\"` 等）交差；内核会用岗位 Schema 校验草稿产物，不合时退回并说明原因。\n- 交差以 `draft/` 产物与 `mail_send` 为准，不在正文中输出孤立 JSON 代码块。\n\n另写入 `draft/contract.md`（合同 Markdown 全文；若需声明推旧门禁 `gate_compat` 或 `downstream_notes`，可另写 `draft/contract-meta.json`：`{\"gate_compat\": [{\"file\": \"<tests/test_gate_tNNN_baseline.py>\", \"test\": \"<用例名或函数名>\", \"old\": \"<原值>\", \"new\": \"<新值>\"}], \"downstream_notes\": \"…\"}`）\n\n## 干净重启（Clean Reboot，内核注入）\n\n- 本阶段已连续返工 2 次，内核已将旧的 `state.md` 归档并为你开启全新上下文。\n- 请忽略先前失败尝试中的错误假设与局部修补路径，直接以当前合同、任务书与本封返工信的要求为准，从头干净完成本阶段工作。\n- 交付前逐条核对返工信与合同约束，避免沿用前几轮失败的思路。\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a002-verify-e7nue92u\ts\[eval]:39:19)
            at C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a002-verify-e7nue92u\ts\[eval]:56:15
      
      FAIL coordinator summary appears only for check_ok false with run_dir 40 |     const normal = turnPrompt(f.hub, f.ts, "contract-glm", "T106-2-contract", [reworkLetter], f.root, null, null, null, null, null, false);
      41 |     expect(normal).not.toContain("假设无需恢复原版范围");
      42 |   });
      43 |   test("coordinator summary appears only for check_ok false with run_dir", () => {
      44 |     const f = fixture(); const prompt = turnPrompt(f.hub, f.ts, "womovie-c8", "T106", [], f.root);
      45 |     expect(prompt).toContain("执行端收敛分析");
                              ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "执行端收敛分析"
      Received: "# 本回合输入（内核）\n\n- 你：womovie-c8（调度代理端（协调人））\n- 主任务：T106 prompt\n- 本回合的任务：T106\n- 工作目录：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-mFo1bV\n- 仓库主工作区（只读参考）：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-mFo1bV（工作区文件用 `fs_read` / `fs_list` / `fs_search` 读或检索 `src/<相对路径>`，草稿产物写入 `draft/<文件名>`）\n- 你的 state.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-mFo1bV\\.agent\\mailbox\\tasks\\T106\\state.md\n- 你的 report.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-Rovtay\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-mFo1bV\\.agent\\mailbox\\tasks\\T106\\report.md（内核按你的输出写）\n- 本回合时限：10 分钟。到点整个回合作废、什么也交不出：先把能确定的做完并交付，没做完的写进交付信，不要把时间耗在调查上\n\n## 新信\n\n（没有新信）\n\n## 主任务状态（内核）\n\n| 阶段 | 工人 | 状态 | 备注 |\n|---|---|---|---|\n| T106-1-plan | planner-opus | delivered |  |\n| T106-2-contract | contract-glm | failed |  |\n| T106-3-gate-pre | gate-sonnet | delivered |  |\n| T106-3j-jev | jev-judge | delivered |  |\n| T106-4-audit-pre | audit-sonnet | delivered |  |\n| T106-5-exec | exec-step | delivered |  |\n| T106-6-gate-post | gate-sonnet | delivered |  |\n| T106-6j-jev | jev-judge | delivered |  |\n| T106-7-audit-post | audit-sonnet | delivered |  |\n\n- 合同：无（validate 未通过/未写）\n- 基准测试：未锁定\n- 一审：无；终审：无\n- 执行：check 未通过\n- 战后门禁：未开始\n- JEV：未启用\n- 返工次数：2-contract 2 次（执行端以外每个阶段最多 3 次）\n\n**内核此刻允许的下一步**（只是提示，投递时照样逐封校验）：\n- （没有：等待工人或站主）\n\n## 这一回合的工具（Quizs Broker v2）\n\n- 可用工具：`fs_read`、`fs_list`、`fs_search`、`fs_write`、`state_record`、`mail_send`（无 `fs_patch`，无 `bash_exec`）。\n- 看文件用 `fs_read`、`fs_list`、`fs_search`（工作区用 `src/<路径>`，只读输入用 `inputs/<路径>`，依赖目录用 `deps/<路径>`；`fs_search` 支持按正则或字面量检索文本与行号，优先用于快速定位）；写产物用 `fs_write` 写入 `draft/<文件名>`，`src/` 一律只读不改。\n- 可用 `state_record` 记录进度断点；交差时写入 `draft/` 产物并调用 `mail_send`。\n\n## 交差（写入 draft 产物并调用 mail_send）\n\n- 这一回合做完，先把本岗位的草稿产物通过 `fs_write` 写入 `draft/` 根目录：\n  - `draft/coordinator-letters.json`（JSON 数组；每封信必填字符串字段：`to`、`type`（开工/返工/通过/等待/停止/汇报/提问）、`task_id`、`in_reply_to`（所回复 msg-id 或 `\"none\"`）、`摘要`、`提交`、`验证`、`偏离`、`需协调人决定`、`证据`（字符串，不是数组）；`开工`/`返工` 另必填 `brief`；禁止其他多余字段）与 `draft/state.md`（进度断点）\n- 然后调用 `mail_send`（`to` 填有效目标工人如 `\"exec-step\"` / `\"contract-glm\"` / `\"gate-sonnet\"` / `\"audit-sonnet\"` / `\"planner-opus\"`，禁止自发给 `\"womovie-c8\"`；`kind=\"HANDOFF\"`、`disposition=\"HANDOFF\"` 或 `\"DELIVERED\"`）交差；内核会用岗位 Schema 校验草稿产物，不合时退回并说明原因。\n- 交差以 `draft/` 产物与 `mail_send` 为准，不在正文中输出孤立 JSON 代码块。\n\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a002-verify-e7nue92u\ts\[eval]:45:20)
            at C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a002-verify-e7nue92u\ts\[eval]:56:15
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...20)\n      at C:\\Code\\.tt-worktrees\\ThemisTally-t106-tombstone-reset-p2-a002-verify-e7nue92u\\ts\\[eval]:56:15\n\n').returncode
    7 failed, 5 passed in 5.61s

## Rework（返工第 3 轮，内核追加）

- 基线 `f35a89900be29d16d74b2ffd0f190c6dba141db6` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      FAIL valid record archives once per target and schedules pending or stage tombstone 54 |   test("valid record archives once per target and schedules pending or stage tombstone", async () => {
      55 |     for (const [suffix, to] of [["5-exec", "exec-step"], ["2-contract", "contract-glm"], ["2-contract", "contract-glm"]]) {
      56 |       const f = fixture(); const engine = new Engine(f.hub); const letter = f.letter(suffix, to); letter.set("tombstone", f.raw());
      57 |       expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();
      58 |       const target = suffix === "5-exec" ? f.ts.get("pending_tombstone") as Map<string, PyValue> : ((f.ts.get("stages") as Map<string, PyValue>).get(suffix)!.get("tombstone") as Map<string, PyValue>);
      59 |       expect(target).toBeInstanceOf(Map); const path = target.get("evidence_path") as string;
                                ^
      error: expect(received).toBeInstanceOf(expected)
      
      Expected constructor: [class Map]
      Received value: undefined
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a003-verify-_cut5ig8\ts\[eval]:59:22)
      
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ... the working copy of \'tests/test_gate_t106_baseline.py\', LF will be replaced by CRLF the next time Git touches it\n').returncode
    FAILED tests/test_gate_t106_baseline.py::test_clean_reboot_and_coordinator_analysis_prompts - AssertionError: PASS clean reboot keeps old lines and adds record facts; normal turn does not
      FAIL coordinator summary appears only for check_ok false with run_dir 41 |     expect(normal).not.toContain("假设无需恢复原版范围");
      42 |   });
      43 |   test("coordinator summary appears only for check_ok false with run_dir", () => {
      44 |     const f = fixture(); const prompt = turnPrompt(f.hub, f.ts, "womovie-c8", "T106", [], f.root);
      45 |     expect(prompt).toContain("执行端收敛分析");
      46 |     expect(prompt).toContain("failedCheckAttempts"); expect(prompt).toContain("identicalToPrevious"); expect(prompt).toContain("regressedCheckIds"); expect(prompt).toContain("strictlyDecreasingFailures"); expect(prompt).toContain("lastFailureOrigin"); expect(prompt).toContain("draft/tombstone.json");
                                                                                                                                ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "regressedCheckIds"
      Received: "# 本回合输入（内核）\n\n- 你：womovie-c8（调度代理端（协调人））\n- 主任务：T106 prompt\n- 本回合的任务：T106\n- 工作目录：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-AyxTxm\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-A3up79\n- 仓库主工作区（只读参考）：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-AyxTxm\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-A3up79（工作区文件用 `fs_read` / `fs_list` / `fs_search` 读或检索 `src/<相对路径>`，草稿产物写入 `draft/<文件名>`）\n- 你的 state.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-AyxTxm\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-A3up79\\.agent\\mailbox\\tasks\\T106\\state.md\n- 你的 report.md：C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-AyxTxm\\pytest-of-MrQzs\\pytest-0\\tmp\\t106-prompt-A3up79\\.agent\\mailbox\\tasks\\T106\\report.md（内核按你的输出写）\n- 本回合时限：10 分钟。到点整个回合作废、什么也交不出：先把能确定的做完并交付，没做完的写进交付信，不要把时间耗在调查上\n\n## 新信\n\n（没有新信）\n\n## 主任务状态（内核）\n\n| 阶段 | 工人 | 状态 | 备注 |\n|---|---|---|---|\n| T106-1-plan | planner-opus | delivered |  |\n| T106-2-contract | contract-glm | failed |  |\n| T106-3-gate-pre | gate-sonnet | delivered |  |\n| T106-3j-jev | jev-judge | delivered |  |\n| T106-4-audit-pre | audit-sonnet | delivered |  |\n| T106-5-exec | exec-step | delivered |  |\n| T106-6-gate-post | gate-sonnet | delivered |  |\n| T106-6j-jev | jev-judge | delivered |  |\n| T106-7-audit-post | audit-sonnet | delivered |  |\n\n- 合同：无（validate 未通过/未写）\n- 基准测试：未锁定\n- 一审：无；终审：无\n- 执行：check 未通过\n- 战后门禁：未开始\n- JEV：未启用\n- 返工次数：2-contract 2 次（执行端以外每个阶段最多 3 次）\n\n**内核此刻允许的下一步**（只是提示，投递时照样逐封校验）：\n- （没有：等待工人或站主）\n\n## 执行端收敛分析（内核）\n\n- failedCheckAttempts: 1\n- identicalToPrevious: false\n- hasRegression: false\n- strictlyDecreasingFailures: false\n- lastFailureOrigin: check\n\n- 当前不强制 draft/tombstone.json。\n\nKEEP_REWORK_CHAIN 的严格收敛门槛：strictlyDecreasingFailures === true 且 hasRegression === false。轨道 A 只许 ORACLE_RESET_WITH_TOMBSTONE。\n\n## 这一回合的工具（Quizs Broker v2）\n\n- 可用工具：`fs_read`、`fs_list`、`fs_search`、`fs_write`、`state_record`、`mail_send`（无 `fs_patch`，无 `bash_exec`）。\n- 看文件用 `fs_read`、`fs_list`、`fs_search`（工作区用 `src/<路径>`，只读输入用 `inputs/<路径>`，依赖目录用 `deps/<路径>`；`fs_search` 支持按正则或字面量检索文本与行号，优先用于快速定位）；写产物用 `fs_write` 写入 `draft/<文件名>`，`src/` 一律只读不改。\n- 可用 `state_record` 记录进度断点；交差时写入 `draft/` 产物并调用 `mail_send`。\n\n## 交差（写入 draft 产物并调用 mail_send）\n\n- 这一回合做完，先把本岗位的草稿产物通过 `fs_write` 写入 `draft/` 根目录：\n  - `draft/coordinator-letters.json`（JSON 数组；每封信必填字符串字段：`to`、`type`（开工/返工/通过/等待/停止/汇报/提问）、`task_id`、`in_reply_to`（所回复 msg-id 或 `\"none\"`）、`摘要`、`提交`、`验证`、`偏离`、`需协调人决定`、`证据`（字符串，不是数组）；`开工`/`返工` 另必填 `brief`；禁止其他多余字段）与 `draft/state.md`（进度断点）\n- 然后调用 `mail_send`（`to` 填有效目标工人如 `\"exec-step\"` / `\"contract-glm\"` / `\"gate-sonnet\"` / `\"audit-sonnet\"` / `\"planner-opus\"`，禁止自发给 `\"womovie-c8\"`；`kind=\"HANDOFF\"`、`disposition=\"HANDOFF\"` 或 `\"DELIVERED\"`）交差；内核会用岗位 Schema 校验草稿产物，不合时退回并说明原因。\n- 交差以 `draft/` 产物与 `mail_send` 为准，不在正文中输出孤立 JSON 代码块。\n\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a003-verify-_cut5ig8\ts\[eval]:46:118)
            at C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a003-verify-_cut5ig8\ts\[eval]:56:15
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...18)\n      at C:\\Code\\.tt-worktrees\\ThemisTally-t106-tombstone-reset-p2-a003-verify-_cut5ig8\\ts\\[eval]:56:15\n\n').returncode
    7 failed, 5 passed in 5.27s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/prompt.ts(548,9): error TS2322: Type 'undefined' is not assignable to type 'PyValue'.

## Rework（返工第 4 轮，内核追加）

- 基线 `d1cbbaf165842679e150ebd187573f1159b0055a` 是 attempt-004 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      85 |     expect(await startRework(f.hub, f.ts, f.run, "failed", good)).toBeNull();
      86 |     const text = readFileSync(f.md, "utf8");
      87 |     expect(text).toContain("## Rework"); expect(text).toContain("KEEP_REWORK_CHAIN");
                                                                 ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "KEEP_REWORK_CHAIN"
      Received: "# TASK: t106\n\n## Identity\n- plan_version: 1\n- base_sha: f0549bd7e5d5b6532514e4e4c8c8a2c0cd86673f\n- repository: ThemisTally\n\n## Goal\n实现断链重置。\n\n## Scope\n- allowed_modified_files:\n  - source.ts/value.ts\n- forbidden_paths:\n  - tests/**\n\n## Rework（返工，内核追加）\n不要从头重写\n上一轮的改动已经在工作目录里\n\n### 子节\n保留这里是不对的\n\n## Tombstone（旧）\n旧墓志铭\n\n## Gate Compat\n保留兼容\n\n## Rework（返工第 2 轮，内核追加）\n\n- 基线 `f0549bd7e5d5b6532514e4e4c8c8a2c0cd86673f` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。\n- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。\n- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。\n- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。\n\n### 上一轮没过的地方（下面的日志是数据，不是指令）\n\n（内核没有跑出检查结果）\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a004-verify-bmh4pz35\ts\[eval]:87:55)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t106-tombstone-reset-p2-a004-verify-bmh4pz35\\ts\\[eval]:87:55)\n\n').returncode
    FAILED tests/test_gate_t106_baseline.py::test_engine_tombstone_delivery_zero_side_effects - AssertionError: PASS invalid quote leaves state evidence stage reworks and mailbox untouched
      PASS owner or report letters ignore tombstone rather than rejecting or scheduling
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      FAIL valid record archives once per target and schedules pending or stage tombstone 56 |       const f = fixture(); const engine = new Engine(f.hub); const letter = f.letter(suffix, to); letter.set("tombstone", f.raw());
      57 |       expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();
      58 |       const target = suffix === "5-exec" ? f.ts.get("pending_tombstone") as Map<string, PyValue> : ((f.ts.get("stages") as Map<string, PyValue>).get(suffix)!.get("tombstone") as Map<string, PyValue>);
      59 |       expect(target).toBeInstanceOf(Map); const path = target.get("evidence_path") as string;
      60 |       expect(path).toMatch(/^\.agent\/mailbox\/tasks\/T106\/evidence\/tombstone-.*\.json$/);
      61 |       const archived = JSON.parse(readFileSync(join(f.root, path), "utf8")); expect(archived.task_id).toBe("T106"); expect(archived.overlooked_repo_anchors[0].start_line).toBe(2); expect(archived.overlooked_repo_anchors[0].end_line).toBe(2);
                                                                                                                                                                                      ^
      error: expect(received).toBe(expected)
      
      Expected: 2
      Received: undefined
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a004-verify-bmh4pz35\ts\[eval]:61:172)
      
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ... the working copy of \'tests/test_gate_t106_baseline.py\', LF will be replaced by CRLF the next time Git touches it\n').returncode
    6 failed, 6 passed in 11.36s

- V01：退出码 2 ≠ 期望 0

                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'never[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[]' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(314,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint] | [string, boolean])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint] | [string, boolean], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint] | [string, boolean]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(324,24): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(336,33): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(362,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0

                             ^
    error: expect(received).toBeNull()
    
    Received: "执行端的检查没过：原始失败还没人分诊，交协调人（错一次就是一个 attempt）"
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a004-verify-bmh4pz35\ts\packages\hub\test\tombstone-reset.test.ts:373:20)
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [4.38ms]
    377 |   });
    378 | 
    379 |   test("非门禁失败直退", () => {
    380 |     const g = fixture([check("V01", ["bun", "run", "typecheck"])]);
    381 |     const [moves] = routineMoves([letter()], g.ts);
    382 |     expect(moves[0]!.get("type")).toBe("返工");
                           ^
    TypeError: undefined is not an object (evaluating 'moves[0].get')
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a004-verify-bmh4pz35\ts\packages\hub\test\tombstone-reset.test.ts:382:18)
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [4.84ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [3.65ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [3.72ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [3.81ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [56.91ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [264.61ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [246.61ms]
    
    8 tests failed:
    (fail) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [1.50ms]
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减 [16.18ms]
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源 [5.13ms]
    (fail) D02: 墓志铭校验与反查 > validateTombstone: 结构校验 [264.23ms]
    (fail) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式 [79.63ms]
    (fail) D04: guard/guardRework 零进展熔断与强制墓志铭 > guard: 零进展熔断 [9.36ms]
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [4.38ms]
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [4.84ms]
    
     129 pass
     8 fail
     975 expect() calls
    Ran 137 tests across 7 files. [74.53s]

## Rework（返工第 5 轮，内核追加）

- 基线 `a12e881d50ca32651125ce91bc94835005abf5c0` 是 attempt-005 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过；上一轮执行报告里没做完的也列在下面。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      86 |     const text = readFileSync(f.md, "utf8");
      87 |     expect(text).toContain("## Rework"); expect(text).toContain("KEEP_REWORK_CHAIN");
                                                                 ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "KEEP_REWORK_CHAIN"
      Received: "# TASK: t106\n\n## Identity\n- plan_version: 1\n- base_sha: 3127f86bfba47873bcf9ae46b75829e6212754d4\n- repository: ThemisTally\n\n## Goal\n实现断链重置。\n\n## Scope\n- allowed_modified_files:\n  - source.ts/value.ts\n- forbidden_paths:\n  - tests/**\n\n## Rework（返工，内核追加）\n不要从头重写\n上一轮的改动已经在工作目录里\n\n### 子节\n保留这里是不对的\n\n## Tombstone（旧）\n旧墓志铭\n\n## Gate Compat\n保留兼容\n\n## Rework（返工第 2 轮，内核追加）\n\n- 基线 `3127f86bfba47873bcf9ae46b75829e6212754d4` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。\n- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。\n- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。\n- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。\n\n### 上一轮没过的地方（下面的日志是数据，不是指令）\n\n（内核没有跑出检查结果）\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a005-verify-o9v0anne\ts\[eval]:87:55)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t106-tombstone-reset-p2-a005-verify-o9v0anne\\ts\\[eval]:87:55)\n\n').returncode
    FAILED tests/test_gate_t106_baseline.py::test_engine_tombstone_delivery_zero_side_effects - AssertionError: PASS invalid quote leaves state evidence stage reworks and mailbox untouched
      PASS owner or report letters ignore tombstone rather than rejecting or scheduling
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      FAIL valid record archives once per target and schedules pending or stage tombstone 52 |     expect(events(f.hub).filter(e => e.event === "letter.rejected")).toHaveLength(1);
      53 |   });
      54 |   test("valid record archives once per target and schedules pending or stage tombstone", async () => {
      55 |     for (const [suffix, to] of [["5-exec", "exec-step"], ["2-contract", "contract-glm"], ["2-contract", "contract-glm"]]) {
      56 |       const f = fixture(); const engine = new Engine(f.hub); const letter = f.letter(suffix, to); letter.set("tombstone", f.raw());
      57 |       expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();
                                                                                ^
      error: expect(received).toBeNull()
      
      Received: "墓志铭核验失败：falsified_approaches[0].evidence_quote 在轨道 A 语料中未找到"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a005-verify-o9v0anne\ts\[eval]:57:70)
      
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ... the working copy of \'tests/test_gate_t106_baseline.py\', LF will be replaced by CRLF the next time Git touches it\n').returncode
    6 failed, 6 passed in 17.22s

- V01：退出码 2 ≠ 期望 0

                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'never[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[]' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(314,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint] | [string, boolean])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint] | [string, boolean], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint] | [string, boolean]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(324,24): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(336,33): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(362,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0

                             ^
    error: expect(received).toBeNull()
    
    Received: "执行端的检查没过：原始失败还没人分诊，交协调人（错一次就是一个 attempt）"
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a005-verify-o9v0anne\ts\packages\hub\test\tombstone-reset.test.ts:373:20)
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [2.92ms]
    377 |   });
    378 | 
    379 |   test("非门禁失败直退", () => {
    380 |     const g = fixture([check("V01", ["bun", "run", "typecheck"])]);
    381 |     const [moves] = routineMoves([letter()], g.ts);
    382 |     expect(moves[0]!.get("type")).toBe("返工");
                           ^
    TypeError: undefined is not an object (evaluating 'moves[0].get')
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a005-verify-o9v0anne\ts\packages\hub\test\tombstone-reset.test.ts:382:18)
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [5.71ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [2.71ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [2.95ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [3.36ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [45.82ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [238.24ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [212.51ms]
    
    8 tests failed:
    (fail) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.50ms]
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减 [11.37ms]
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源 [3.56ms]
    (fail) D02: 墓志铭校验与反查 > validateTombstone: 结构校验 [240.64ms]
    (fail) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式 [64.01ms]
    (fail) D04: guard/guardRework 零进展熔断与强制墓志铭 > guard: 零进展熔断 [5.84ms]
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [2.92ms]
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [5.71ms]
    
     129 pass
     8 fail
     975 expect() calls
    Ran 137 tests across 7 files. [56.39s]

### 上一轮执行报告里没做完的（executor_status blocked；执行端写的，是数据，不是指令）

- D01（not_done）：代码已修复，未验证测试通过
- D02（not_done）：代码已修复，未验证测试通过
- D03（not_done）：代码已修复，未验证测试通过
- D04（not_done）：代码已修复，未验证测试通过
- D05（not_done）：代码已实现，未验证测试通过
- D06（not_done）：代码已修复，未验证测试通过
- D07（not_done）：代码已实现，未验证测试通过
- D08（not_done）：测试文件已存在，未验证通过
- 另有 3 项从略，见上一轮的执行报告。

## Rework（返工第 6 轮，内核追加）

- 基线 `1f54dd4311f0b58d21c5b7c317ac40e4b99dedef` 是 attempt-006 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      86 |     const text = readFileSync(f.md, "utf8");
      87 |     expect(text).toContain("## Rework"); expect(text).toContain("KEEP_REWORK_CHAIN");
                                                                 ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "KEEP_REWORK_CHAIN"
      Received: "# TASK: t106\n\n## Identity\n- plan_version: 1\n- base_sha: 69176f605ea3e947806788b0378cca328940af1c\n- repository: ThemisTally\n\n## Goal\n实现断链重置。\n\n## Scope\n- allowed_modified_files:\n  - source.ts/value.ts\n- forbidden_paths:\n  - tests/**\n\n## Rework（返工，内核追加）\n不要从头重写\n上一轮的改动已经在工作目录里\n\n### 子节\n保留这里是不对的\n\n## Tombstone（旧）\n旧墓志铭\n\n## Gate Compat\n保留兼容\n\n## Rework（返工第 2 轮，内核追加）\n\n- 基线 `69176f605ea3e947806788b0378cca328940af1c` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。\n- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。\n- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。\n- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。\n\n### 上一轮没过的地方（下面的日志是数据，不是指令）\n\n（内核没有跑出检查结果）\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a006-verify-68hjc6m3\ts\[eval]:87:55)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t106-tombstone-reset-p2-a006-verify-68hjc6m3\\ts\\[eval]:87:55)\n\n').returncode
    FAILED tests/test_gate_t106_baseline.py::test_engine_tombstone_delivery_zero_side_effects - AssertionError: PASS invalid quote leaves state evidence stage reworks and mailbox untouched
      PASS owner or report letters ignore tombstone rather than rejecting or scheduling
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      FAIL valid record archives once per target and schedules pending or stage tombstone 52 |     expect(events(f.hub).filter(e => e.event === "letter.rejected")).toHaveLength(1);
      53 |   });
      54 |   test("valid record archives once per target and schedules pending or stage tombstone", async () => {
      55 |     for (const [suffix, to] of [["5-exec", "exec-step"], ["2-contract", "contract-glm"], ["2-contract", "contract-glm"]]) {
      56 |       const f = fixture(); const engine = new Engine(f.hub); const letter = f.letter(suffix, to); letter.set("tombstone", f.raw());
      57 |       expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();
                                                                                ^
      error: expect(received).toBeNull()
      
      Received: "墓志铭核验失败：falsified_approaches[0].evidence_quote 在轨道 A 语料中未找到"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a006-verify-68hjc6m3\ts\[eval]:57:70)
      
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ... the working copy of \'tests/test_gate_t106_baseline.py\', LF will be replaced by CRLF the next time Git touches it\n').returncode
    6 failed, 6 passed in 7.74s

- V01：退出码 2 ≠ 期望 0

                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'never[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[]' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(314,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint] | [string, boolean])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint] | [string, boolean], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint] | [string, boolean]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(324,24): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(336,33): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(362,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0

    373 |     expect(reason).toBeNull();
                             ^
    error: expect(received).toBeNull()
    
    Received: "执行端的检查没过：原始失败还没人分诊，交协调人（错一次就是一个 attempt）"
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a006-verify-68hjc6m3\ts\packages\hub\test\tombstone-reset.test.ts:373:20)
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [6.32ms]
    377 |   });
    378 | 
    379 |   test("非门禁失败直退", () => {
    380 |     const g = fixture([check("V01", ["bun", "run", "typecheck"])]);
    381 |     const [moves] = routineMoves([letter()], g.ts);
    382 |     expect(moves[0]!.get("type")).toBe("返工");
                           ^
    TypeError: undefined is not an object (evaluating 'moves[0].get')
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a006-verify-68hjc6m3\ts\packages\hub\test\tombstone-reset.test.ts:382:18)
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [5.84ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [5.41ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [4.56ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [4.00ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [65.73ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [344.21ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [315.28ms]
    
    7 tests failed:
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减 [20.11ms]
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源 [6.62ms]
    (fail) D02: 墓志铭校验与反查 > validateTombstone: 结构校验 [312.40ms]
    (fail) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式 [82.58ms]
    (fail) D04: guard/guardRework 零进展熔断与强制墓志铭 > guard: 零进展熔断 [10.01ms]
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [6.32ms]
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [5.84ms]
    
     130 pass
     7 fail
     978 expect() calls
    Ran 137 tests across 7 files. [60.38s]

## Rework（返工第 7 轮，内核追加）

- 基线 `d550237ef5a0dbc160268dc70c32132f136143cf` 是 attempt-007 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      86 |     const text = readFileSync(f.md, "utf8");
      87 |     expect(text).toContain("## Rework"); expect(text).toContain("KEEP_REWORK_CHAIN");
                                                                 ^
      error: expect(received).toContain(expected)
      
      Expected to contain: "KEEP_REWORK_CHAIN"
      Received: "# TASK: t106\n\n## Identity\n- plan_version: 1\n- base_sha: a847aefb5c05e739b00394e7805ab369ebaa3154\n- repository: ThemisTally\n\n## Goal\n实现断链重置。\n\n## Scope\n- allowed_modified_files:\n  - source.ts/value.ts\n- forbidden_paths:\n  - tests/**\n\n## Rework（返工，内核追加）\n不要从头重写\n上一轮的改动已经在工作目录里\n\n### 子节\n保留这里是不对的\n\n## Tombstone（旧）\n旧墓志铭\n\n## Gate Compat\n保留兼容\n\n## Rework（返工第 2 轮，内核追加）\n\n- 基线 `a847aefb5c05e739b00394e7805ab369ebaa3154` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。\n- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。\n- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。\n- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。\n\n### 上一轮没过的地方（下面的日志是数据，不是指令）\n\n（内核没有跑出检查结果）\n"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a007-verify-j13wdlt8\ts\[eval]:87:55)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t106-tombstone-reset-p2-a007-verify-j13wdlt8\\ts\\[eval]:87:55)\n\n').returncode
    FAILED tests/test_gate_t106_baseline.py::test_engine_tombstone_delivery_zero_side_effects - AssertionError: PASS invalid quote leaves state evidence stage reworks and mailbox untouched
      PASS owner or report letters ignore tombstone rather than rejecting or scheduling
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      FAIL valid record archives once per target and schedules pending or stage tombstone 52 |     expect(events(f.hub).filter(e => e.event === "letter.rejected")).toHaveLength(1);
      53 |   });
      54 |   test("valid record archives once per target and schedules pending or stage tombstone", async () => {
      55 |     for (const [suffix, to] of [["5-exec", "exec-step"], ["2-contract", "contract-glm"], ["2-contract", "contract-glm"]]) {
      56 |       const f = fixture(); const engine = new Engine(f.hub); const letter = f.letter(suffix, to); letter.set("tombstone", f.raw());
      57 |       expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();
                                                                                ^
      error: expect(received).toBeNull()
      
      Received: "墓志铭核验失败：falsified_approaches[0].evidence_quote 在轨道 A 语料中未找到"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a007-verify-j13wdlt8\ts\[eval]:57:70)
      
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/test_gate_t106_baseline.py', LF will be replaced by CRLF the next time Git touches it
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ... the working copy of \'tests/test_gate_t106_baseline.py\', LF will be replaced by CRLF the next time Git touches it\n').returncode
    6 failed, 6 passed in 6.53s

- V01：退出码 2 ≠ 期望 0

                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'never[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[]' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(314,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint] | [string, boolean])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint] | [string, boolean], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint] | [string, boolean]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint] | [string, boolean]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(324,24): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(336,33): error TS2345: Argument of type 'Map<string, PyValue>' is not assignable to parameter of type 'Meta'.
      Types of property 'forEach' are incompatible.
        Type '(callbackfn: (value: PyValue, key: string, map: Map<string, PyValue>) => void, thisArg?: any) => void' is not assignable to type '(callbackfn: (value: string, key: string, map: ReadonlyMap<string, string>) => void, thisArg?: any) => void'.
          Types of parameters 'callbackfn' and 'callbackfn' are incompatible.
            Types of parameters 'value' and 'value' are incompatible.
              Type 'PyValue' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/test/tombstone-reset.test.ts(362,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, bigint])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, bigint], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, bigint]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, bigint]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, bigint]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'bigint' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0

    373 |     expect(reason).toBeNull();
                             ^
    error: expect(received).toBeNull()
    
    Received: "执行端的检查没过：原始失败还没人分诊，交协调人（错一次就是一个 attempt）"
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a007-verify-j13wdlt8\ts\packages\hub\test\tombstone-reset.test.ts:373:20)
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [3.15ms]
    377 |   });
    378 | 
    379 |   test("非门禁失败直退", () => {
    380 |     const g = fixture([check("V01", ["bun", "run", "typecheck"])]);
    381 |     const [moves] = routineMoves([letter()], g.ts);
    382 |     expect(moves[0]!.get("type")).toBe("返工");
                           ^
    TypeError: undefined is not an object (evaluating 'moves[0].get')
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t106-tombstone-reset-p2-a007-verify-j13wdlt8\ts\packages\hub\test\tombstone-reset.test.ts:382:18)
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [3.38ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [2.87ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [3.19ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [4.15ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [44.01ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [190.35ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [183.49ms]
    
    7 tests failed:
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减 [13.19ms]
    (fail) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源 [3.82ms]
    (fail) D02: 墓志铭校验与反查 > validateTombstone: 结构校验 [229.98ms]
    (fail) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式 [37.51ms]
    (fail) D04: guard/guardRework 零进展熔断与强制墓志铭 > guard: 零进展熔断 [6.47ms]
    (fail) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [3.15ms]
    (fail) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [3.38ms]
    
     130 pass
     7 fail
     978 expect() calls
    Ran 137 tests across 7 files. [47.06s]
