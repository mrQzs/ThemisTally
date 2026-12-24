# TASK: t108-station-ballot-p3

## Identity
- plan_version: 7
- repository: ThemisTally
- base_sha: 24b4f2dba2639db36dc03dd28b55e77590c2f986
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单一主任务 T108 内完成协调端 P3：新增可选 `draft/repo-bounce.json`（仓库原文自证打回暂停中的工人）与可选 `draft/ballot.json`（站主闭卷选票），并让站主在 CLI `--choice` 或现有回信框首行写 `选 A`/`A` 时，由 `ownerSend` 在状态锁内用既有的四类原语（核实事实后开工、站主指定阶段返工、追加预算重派执行端、停止主任务）直接完成状态跃迁与目标阶段投递，不向 `womovie-c8` 未读收件箱产生待办。所有旧接口、旧门禁、桌面 UI 与桌面回信协议保持不变。

## Non-goals
- 不强制所有发给站主的提问携带选票；开放式问题照旧走普通 `提问` 信。
- 不新增绕过合同端的 Scope 暗门；选票不能直接修改冻结 Scope、合同允许文件或永久禁改路径。
- 不修改 `ts/packages/ui/src/redaction.ts`（`HUB_STATUS_ALLOW` 保持恰好 21 条且次序不变、`PREVIEW_ALLOW` 与 `allowSha256_12` 不变）、`ts/packages/ui/src/writeroutes.ts`（`WRITE_ACTIONS`/`WRITE_ARGV`/`HUB_REPLY_STATE_RE`/开放集合形状不变）。
- 不修改 `desktop/**`（含 `HubReplyDialog.tsx` 的签名、控件、六行预览与交互）与桌面既有测试。
- 不新增或升级任何依赖，不改 `ts/package.json`、`ts/bun.lock`、任何 `ts/packages/*/package.json`（`stamp-install.mjs` 会把它们的哈希写进安装戳记；新测试用相对路径 `../src/*.ts` 导入，不靠 package exports）。
- 不修改 `ts/packages/hub/src/schema.ts`（`SCHEMA_KEYWORDS` 仍恰好 11 个）、`normative.ts`（复用，不重写定位/泄漏检查）、`tombstone.ts`（T106 校验器不放松）、`ts/packages/dispatcher/src/patterns.ts`（只导入 `PROTECTED_PATTERNS` 等常量）。
- 不修改、不退役任何 `tests/test_gate_t*_baseline.py`，尤其 `tests/test_gate_t106_baseline.py` 保持原样（站主拍板）。
- 不修红历史基线问题：T072/T083/T085 旧门禁在 base 上已有的 10 条失败属于仓库既有状态，修复它们要动 `desktop/**`、`ts/packages/ui/**`、旧门禁或补不存在的 `scripts/kit_roles.py`/`scripts/kit_config.py`，全部超出本任务授权；T108 既不触碰这些文件，也不得让失败集合增减。
- 不修改调度器、合同格式、不新增子命令、不做 UI 改版；不为选票新增写路由或桌面表单。

## Repository facts
- 入口与接点（行号以上一版规划报告与 base_sha 为准，执行端以实际阅读为准，不一致就停止并报告）：
  - `scripts/hub/schemas/coordinator.json`：顶层 `required` 为 `["letters", "state"]`，`additionalProperties: false`，已有可选 `triage_verdict`、`tombstone`。
  - `ts/packages/hub/src/schema.ts:10-13`：`SCHEMA_KEYWORDS` 恰好 11 个：`type/properties/required/additionalProperties/enum/const/items/minLength/maxLength/pattern/description`。禁用 `oneOf/anyOf/minItems/maxItems/minimum`。
  - `ts/packages/hub/src/normative.ts`：`extractNormativeContract`（约 39–68）、`locateNormalizedSubstring`（约 80–116，返回 1-based 原始行号，默认最少 8 个归一化码点）、`assertNoCodeLeak`（约 163–202，拒绝代码围栏与 unified diff 行）、`readGitBlobText`（约 210–239，从锁定提交树读文本，拒绝绝对路径、盘符、反斜杠、`..`、NUL）。
  - `ts/packages/hub/src/commands.ts`：`taskFacts`（约 644–654）、`cmdSend`（约 807–816）、`ownerLetter`（约 847–880）、`ownerSend`（约 903–986）、`hubReply`（约 1013–1107）、`hubReply` 的 `HUB_REPLY_STATE_RE` 令牌（约 1074–1107）、`budgetPlan`/`raiseBudget`/`ownerBudget`（约 463–620），`voidBudgetQueue` 在 `ts/packages/hub/src/budgetqueue.ts`。
  - `ts/packages/hub/src/engine.ts`：`deliverCoordinatorLetter`（约 433–629）已按“全部只读校验 → 副作用”组织；`owner_rework` 在目标阶段返工时消费成 `owner_text`（约 563–569）；`writeBrief`（约 661 起）。
  - `ts/packages/hub/src/taskstate.ts`：`stageBusy`（约 146–149）、`guardStart`（约 151 起，含 L1 跳过 `1-plan`/`3-gate-pre`/`4-audit-pre`）、`guardRework`（约 207 起）、`routineMoves`（约 386 起）、`renderRoutineBrief`（约 513 起）。
  - `ts/packages/hub/src/tombstone.ts`：`validateTombstone` 要求 `falsified_approaches` 长度 1..4（`attempt` 形如 `attempt-NNN`、`failed_check_id`、`evidence_quote` 须在对应 attempt 的检查日志、`scope.json` 或 `audit_history` 中原文可定位），`overlooked_repo_anchors` 长度 0..4。
  - `ts/packages/hub/src/runexec.ts`：`pending_tombstone` 在 `runExec` 中由 `startTombstoneReset`（约 544 起）消费；原版 Scope 按 `contract.written_version` 找 `.agent/plans/<contract_task>.v<N>.md` 或同名无版本文件（约 570 起）。
  - `ts/packages/hub/src/turn.ts`：`readDraftDeliverable`（约 372–425）读可选 draft 文件；`ts/packages/broker/src/adjudicator.ts`（约 4155–4214）在终局信前用 AJV 校验 coordinator schema，`dispatcher` 分支需把新旁路放进 payload。
  - `ts/packages/cli/src/main.ts:741-768`：`hub send` 参数解析，目前 `--file` 必填、没有 `--choice`。
  - `ts/packages/hub/src/constants.ts`：`MAX_BODY_LINES = 40`（:28）、`L1_STAGE_ORDER = ["2-contract","5-exec","6-gate-post","7-audit-post"]`（:89）、`OUTPUT_SPECS.coordinator`（:189 起）。
  - `ts/packages/dispatcher/src/patterns.ts:16-21`：`PROTECTED_PATTERNS`（`.agent/**`、`.claude/**`、`.codex/**`、`.pi/**`、`.agents/**`、`.gitmodules`、`**/AGENTS.md`、`**/AGENTS.override.md`、`**/CLAUDE.md`、`**/CLAUDE.local.md`、`scripts/dispatch-pi.sh`、`plugins/decisions/**`）。
  - `scripts/hub/coordinator.md`、`ts/packages/hub/src/prompt.ts` 为协调端提示词与交差规格。
- 调用关系与现有约定：Hub 侧测试位于 `ts/packages/hub/test/`，用 `bun:test` 并从 `../src/*.ts` 相对导入；真实临时 Git 仓库 + 真实 `Engine`/`ownerSend`，只替换外部进程边界。`ts/packages/hub/src/` 禁止 `src/index.ts` 桶文件；源码不得含不可见字符（`ts/packages/contracts/test/source-hygiene.test.ts`）；`ts/mutations/*.ts.json` 中活跃清单的每条 `old` 必须在目标文件恰好出现 `count` 次（`ts/packages/contracts/test/mutation-specs.test.ts`）。
- 工具链与锁文件：`ts/package.json` 记 `packageManager: bun@1.4.2`、`typescript 6.0.3`、`ajv 8.17.1`、`vitest 2.1.8`，锁文件 `ts/bun.lock`。站主已核实（20261223T080900686781Z-owner-ea89ff）：本机 bun 1.4.2、typescript 6.0.3、ajv 8.17.1 与 `ts/package.json` 一致；`bun test --max-concurrency 4 --timeout 30000` 在 Windows 本机全过退出码 0、失败退出码 1，输出含 `<N> pass` / `<M> fail`，并发稳定（`packages/ui/test/service.test.ts` 17/17 稳定）。仓库未新增依赖。
- 基线检查（内核 baseline 记录 `.agent/runs/t108-station-ballot-p3/baseline/01/checks.json`，base_sha `1f7fea6aed908b63609b2334b569579e4ff21562`；内核已在执行前跑过基线，执行端不必动手前另跑整套回归）：
  - G01：退出码 1、9 failed、收集成功（目标能力未实现；其中 `@themis/hub/ballot` 导入问题由门禁端在下游修正，不属于执行端范围）。
  - V01（`bun run typecheck`）、V02（hub/ui 测试）、V03（contracts 三个守卫）、V04（broker 测试）：退出码 0，基线绿。
  - 旧门禁 `tests/test_gate_t072_baseline.py` + `tests/test_gate_t083_baseline.py` + `tests/test_gate_t085_baseline.py` 共 29 条：**退出码 1，10 failed / 19 passed**。10 条失败在 base 上已存在、与 T108 实现无关，且全部落在 T108 禁改或未授权范围：
    - `test_gate_t072_baseline.py::test_s08_page_and_styles`：desktop/web 页面缺 `load={getHubStatus}`、含 `description`、`hub-styles.css` 的 `807px` 行无出处注释。
    - `test_gate_t072_baseline.py::test_s10_readmes`：desktop/web README 缺「10 个页面」。
    - `test_gate_t083_baseline.py::test_s02_argv_and_open_sets`：`NOT_OPEN_WRITE_COMMANDS` 缺 `('config','decisions')`，仍是旧开放集合。
    - `test_gate_t083_baseline.py::test_s03_token_execute_route`：`scripts/kit_roles.py` 不存在（`FileNotFoundError`）。
    - `test_gate_t083_baseline.py::test_s06_locked_tests_rewritten`：`write-argv.test.ts` 等仍是 T083 前的旧形状。
    - `test_gate_t083_baseline.py::test_s07_kernel_parser_accepts_example_argv`：`scripts/kit_config.py` 不存在（`ModuleNotFoundError`）。
    - `test_gate_t083_baseline.py::test_s08_validate_and_argv_behavior`、`test_s09_routes_behavior`、`test_s10_allow_behavior`：Vitest 探针在基线只留下 0 条结果（探针未跑通）。
    - `test_gate_t085_baseline.py::test_s06_inbox_drawer_wiring`：同一个 `807px` CSS 注释问题。
  - 上述 29 条读的文件全部不在本任务允许集合内（`desktop/**`、`ts/packages/ui/**`、`docs/**`、README、`tests/test_gate_t*`、`scripts/kit_roles.py`、`scripts/kit_config.py`），所以合法实现不会改变 29 条的通过/失败构成；`tests/test_gate_t105_baseline.py` + `tests/test_gate_t106_baseline.py` 基线 15 passed、退出码 0（含 T106 过渡断言 `test_transitional_tombstone_module_exists`，`tombstone.ts` 在 base 已存在，站主已拍板不修改、不退役该文件）。
  - 验收口径：不要求 T072/T083/T085 全绿，也不允许修红；必要检查 V05 只跑其中 6 条基线绿、且直接钉住 T108 禁改面的断言；V07 作为可选不变量记录三个旧门禁恰为 `10 failed, 19 passed`（退出码 1）。本次“未触碰行为”由 V05、V07、V06、G01 与 scope/review 共同背书（见 D08 与 B8 兼容性），不得用“V05 全绿”表述。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/coordinator.json
  - scripts/hub/coordinator.md
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/cli/src/main.ts
  - ts/packages/hub/src/commands.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/src/turn.ts
  - ts/mutations/*.ts.json
  - ts/packages/hub/src/ballot.ts
- allowed_new_files:
  - ts/packages/hub/src/ballot.ts
  - ts/packages/hub/test/station-ballot*.test.ts
  - ts/mutations/station-ballot*.ts.json
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t108_*.py, tests/test_gate_t*.py, desktop/**, ts/packages/ui/**, scripts/kit_roles.py, scripts/kit_config.py, ts/packages/hub/src/normative.ts, ts/packages/hub/src/tombstone.ts, ts/packages/hub/src/schema.ts, ts/packages/dispatcher/src/patterns.ts, ts/package.json, ts/bun.lock, ts/packages/hub/package.json, ts/tsconfig.json, ts/vitest.config.ts
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
以下约定全部是已定做法，执行端照此实现；未覆盖的细节以“复用既有函数、不复制弱化版”为准。`ts/mutations/*.ts.json` 只允许在所改源码使原有锚点失配时同步 `old` 文本（保持 `name`/`file`/`count` 与变异语义，不删除条目），并在报告里列明改了哪些清单；新增 anchor 放 `ts/mutations/station-ballot*.ts.json`。

### B1. 两个可选旁路的数据结构与两处提取
- `scripts/hub/schemas/coordinator.json` 顶层 `properties` 新增两个可选对象属性 `repo_bounce`、`ballot`；`required` 仍为 `["letters","state"]`，`additionalProperties: false` 保留。只能使用 `SCHEMA_KEYWORDS` 允许的关键字；数量/组合约束（2–3 选项、0–4 条上下文、1–4 条引用）在 TS 里校验，不写 `minItems/maxItems/oneOf`。
- `repo_bounce`：`schema_version` 常量 `"themis.repo-bounce.v1"`；`task_id` 非空；`citations` 数组，每项 `{source_kind, locator, verbatim_quote}`，`source_kind` 枚举 `CODEBASE|NORMATIVE_CONTRACT|PLAN_REPORT`；`grounding_note`。全部对象 `additionalProperties: false`。
- `ballot`：`schema_version` 常量 `"themis.ballot.v1"`；`ballot_id`、`task_id`、`question_summary`（≤120 码点）、`verified_context`（每项 `{file_path, verbatim_quote, fact_note}`）、`options`（每项 `{key, label, impact, action_kind, target_stage, mark_facts_checked, extra_attempts, exec_mode, action_note}`）、`recommended_key`。枚举：`key` 与 `recommended_key` 为 `"A"|"B"|"C"`；`target_stage` 为 `"1-plan"|"2-contract"|"3-gate-pre"|"5-exec"|"6-gate-post"|"none"`；`action_kind` 为 `"CHECK_FACTS_AND_START"|"OWNER_REWORK_STAGE"|"GRANT_BUDGET_AND_EXEC"|"STOP_TASK"`；`extra_attempts` 为 `"0"|"1"|"2"`；`exec_mode` 为 `"NONE"|"CARRY"|"ORACLE_RESET"`；`mark_facts_checked` 为 boolean。全部对象 `additionalProperties: false`。
- 两处提取形状一致：`ts/packages/broker/src/adjudicator.ts` 的 dispatcher 分支与 `ts/packages/hub/src/turn.ts` 的 `readDraftDeliverable` 都从 draft 读取可选 `draft/repo-bounce.json` → payload 键 `repo_bounce`、`draft/ballot.json` → payload 键 `ballot`。
- 缺省兼容与坏输入：文件不存在 → 不产生该键，旧行为逐字不变；文件存在但为空/全空白、JSON 非法、顶层不是对象、`schema_version` 错、或不符合 coordinator schema → **可恢复拒绝**（抛出/返回带 `draft/repo-bounce.json` 或 `draft/ballot.json` 路径的校验错误，Broker 按既有 draft 校验失败流程退回，Hub 写回拒收原因；不得崩溃、不得当成“没有旁路”、不得改任务状态或落任何信）。Hub 与 Broker 对同一坏文件必须都拒绝。

### B2. `repo-bounce` 反查、注入与归档
- 仅当协调端同一批信里有一封收信人是工人（非站主）、类型为 `开工` 或 `返工`、`task_id` 恰等于 `repo_bounce.task_id`，且该阶段 `last_letter` 为 `提问`/`阻塞`（阶段处于暂停）时消费；批里没有这样的信、或多于一封指向同一 `task_id` 时在投递前拒收。不得用于普通派遣，也不得附给站主。
- 三种 `source_kind` 的核对（只读，全部在副作用之前）：
  - `CODEBASE`：从 `ts.base_head`（缺失时用 `ts.oracle.sha`；都没有则拒收）提交树用 `readGitBlobText` 读 `locator`，用 `locateNormalizedSubstring(..., 8)` 验证 `verbatim_quote` 并自动得到 `[startLine, endLine]`；读不到或找不到即拒收。
  - `NORMATIVE_CONTRACT`：`locator` 必须是当前合同 Markdown 路径，正文用 `extractNormativeContract` 提取后定位 `verbatim_quote`；定位不到拒收。
  - `PLAN_REPORT`：`locator` 必须恰是 `.agent/mailbox/tasks/<主任务>-1-plan/report.md`（由 `repo_bounce.task_id` 取主任务号），从仓库该固定路径读取并定位；其他路径一律拒收。
- `citations` 数量 1..4；`verbatim_quote` 须 ≥8 个归一化码点；`grounding_note` 过 `assertNoCodeLeak(grounding_note, 160, 2)`。
- 通过后：在 `engine.writeBrief` 写该工人 brief 时于文件**顶部**加入固定小节：
  - 标题行 `## 内核已核实的仓库事实引用`
  - 每条一行 `- <locator>:L<startLine>-L<endLine>：<verbatim_quote>`（按 citations 次序）
  - 空一行后是 `grounding_note`
  并把同一份记录归档到 `.agent/mailbox/tasks/<主任务>/evidence/repo-bounce-<utcCompact>.json`（含核实后的行号、目标 `task_id` 与关联投递 msg-id），记事件 `repo_bounce.applied`。本小节只在本次被引用的那次投递出现，不污染其他 brief。

### B3. 选票事前预校验 `validateBallotBeforeSend`
- 仅当同一批信里恰有一封 `to == 站主` 且 `type == 提问` 的信；零封或多于一封都拒收。`ballot.task_id` 必须等于该信 `task_id` 的主任务号（按第一个 `-` 之前，如 `T108`）。
- 结构：`options` 数量恰为 2 或 3，`key` 按序恰为 `["A","B"]` 或 `["A","B","C"]`；`recommended_key` 在 `key` 中；`verified_context` 0..4 条。
- 文本长度与防泄漏：`question_summary` ≤120 码点且 ≤2 行；`label` ≤80 码点且 1 行；`impact` ≤120 码点且 ≤2 行；`fact_note` ≤100 码点且 1 行；`action_note` ≤300 码点且 ≤4 行；全部过 `assertNoCodeLeak(text, 上限, 行数上限)`。
- `verified_context` 每条：在 `ts.base_head` 用 `readGitBlobText` 读 `file_path`（`base_head` 缺失或不是可解析提交即拒收），用 `locateNormalizedSubstring(..., 8)` 验证 `verbatim_quote`，把 `[start_line,end_line]` 存入 `pending_ballot` 与详情文件。
- 动作交叉矩阵（任何一格不符即在发信前拒收）：
  | action_kind | 合法 target_stage | mark_facts_checked | extra_attempts | exec_mode | 其它 |
  |---|---|---|---|---|---|
  | `CHECK_FACTS_AND_START` | L2：`1-plan/2-contract/3-gate-pre/5-exec/6-gate-post`；L1：`2-contract/5-exec/6-gate-post` | `true` 要求当时 `ts.external_facts.pending` 非空；`false` 只记 `decisions`（当时有 pending 且目标阶段受 pending 阻塞时预演不通过） | `"0"` | `"NONE"` | 目标阶段 `guardStart` 预演通过；发信前用同一 `guardStart` 判定，不另写弱化版 |
  | `OWNER_REWORK_STAGE` | `1-plan/2-contract/3-gate-pre/5-exec/6-gate-post`（L1 去掉 `1-plan`、`3-gate-pre`） | `false` | `"0"` | `"NONE"` | 写 `owner_rework` 并投 `返工`；`action_note` 路径 token 不得命中 `PROTECTED_PATTERNS` |
  | `GRANT_BUDGET_AND_EXEC` | 仅 `"5-exec"` | `false` | `"1"` 或 `"2"`（追加次数） | `"CARRY"` 或 `"ORACLE_RESET"` | 预算预演与 `ORACLE_RESET` 前置按 B4；不通过即拒收 |
  | `STOP_TASK` | 仅 `"none"` | `false` | `"0"` | `"NONE"` | 任务状态不是 `done/stopped` 才通过预演 |
  除 `CHECK_FACTS_AND_START` 外，`mark_facts_checked` 为 `true` 一律拒收。
- 受保护路径检查：对 `action_note` 按空白与标点切成 token，去掉首尾引号/反引号、把反斜杠归一成正斜杠；只对看起来像仓库路径的 token（含 `/`、或以 `.` 开头、或带常见文件扩展名如 `.ts/.tsx/.py/.md/.json/.sh/.yml`）做检查，用 `PROTECTED_PATTERNS` 做不区分大小写的全串匹配，任一命中即拒收。这是有限的路径 token 检查，不声称能理解任意自然语言：测试须覆盖 `.agent/x`、`AGENTS.md`、`.gitmodules` 被拒与普通说明文字放行。
- `GRANT_BUDGET_AND_EXEC` 预算换算：字段 `extra_attempts` 是**追加次数**，不是绝对上限；`绝对新上限 = min(20, 当前合同 budget.max_attempts_total + extra_attempts)`，再用既有 `budgetPlan(hub, ts, 绝对新上限)` 复核（必须严格大于当前值、≥ 已用 `attempts_started` + 2、≤ 20）；不通过即发信前拒收。事件与报告同时记录请求追加数与换算后的绝对上限。
- `ORACLE_RESET` 发信前预演（只读，不写 ref、不升版）：若 `ts.pending_tombstone` 存在且能通过既有 `validateTombstone`（参数含 `repo`、`ts`、后缀 `"5-exec"`）即视为可复用；否则要求 (a) 干净基线可解析：`ts.oracle.sha` 存在则取它，否则取 `ts.base_head`，且在仓库中能解析为提交；(b) 按 T106 既有规则（`runexec.ts` 的 `written_version` / `.agent/plans/<contract_task>.v<N>.md` 或无版本文件）能读到原版合同并提取 `## Scope`；(c) `ts.rework_chain` 非空时，上一轮 `attempt-NNN` 目录存在且其末尾 commit 可解析。任一缺失即发信前拒收。预演与最终构造共用同一纯函数，不写第二套 Scope 提取。
- 发信前若追加选票摘要行后使站主信件正文超过 `MAX_BODY_LINES`（40 行），拒收且不改任何状态。

### B4. 选票签发、展示与 `pending_ballot` 生命周期
- 签发（全部校验通过后的副作用阶段）：把已校验选票（含 `verified_context` 自动行号）存入任务状态 `ts.pending_ballot`，形如 `{schema_version:"themis.pending-ballot.v1", ballot_id, task_id, question_msg_id, issued_at, ballot}`；归档到 `.agent/mailbox/tasks/<主任务>/evidence/ballot-<utcCompact>.json`；生成详情 `.agent/mailbox/tasks/<主任务>/ballot-<ballot_id>.md`（含预查代码锚点与行号、A/B(/C) 影响对比、`themis hub send <主任务> --type 回复 --choice <recommended_key>` 与“回信首行写 `选 <key>`”提示、`question_msg_id`）；记事件 `ballot.issued`。
- 站主提问信的三处字段由内核追加（不改协调端其余文字）：`摘要` 追加一行 `[选票 <ballot_id>] <key>: <label> | …（推荐 <recommended_key>；回复首行写“选 <recommended_key>”或带 --choice <recommended_key> 即可单跳生效）`；`需协调人决定` 追加一行说明上述两种回复方式与自由文本会转协调人；`证据` 追加一行 `选票详情：.agent/mailbox/tasks/<主任务>/ballot-<ballot_id>.md`。追加后仍须通过 `letterErrors`（≤40 行）。
- 一次仅一票：若已有 `pending_ballot` 且 `ballot_id` 相同 → 幂等拒绝（`HubError`，不改状态、不重发信、不写归档）；`ballot_id` 不同 → 替换为新票，记事件 `ballot.superseded`（含旧/新 id），旧详情文件保留。给站主发不带选票的 `提问` 不清除现有 `pending_ballot`。
- `taskFacts`（`commands.ts`）纳入 `pending_ballot`：有 `pending_ballot` 时在哈希对象追加 `pending_ballot: {ballot_id, question_msg_id}`；没有时不追加该键（保持无票任务的既有预览令牌逐字不变）。因此换票/清票/消费选票都会使旧 `--expect-state` 失效（退出码 4，不写任何东西）。
- 归档与详情文件的写入失败不得留下“状态里有 `pending_ballot` 但文件没写成”的半成品：先完成只读校验，再写文件并 `saveState`；任一步抛错时删除本次新建文件、不写入 `pending_ballot`、原样抛出。

### B5. 选项解析与 `ownerSend` 优先级
- `parseOwnerBallotChoice(explicitChoice, replyText, validKeys)`（放在 `ballot.ts` 并导出）：
  - 显式 `--choice <val>`：去空白转大写；不在 `validKeys` → 抛 `HubError(..., EXIT_USAGE)`，不改状态、保留选票；在则直接采用，忽略正文写法。
  - 未给 `--choice`：取 `replyText` 第一条非空行；仅当该行匹配 `/^(?:选择|选项|choice|选|-?\s*\[x\])\s*[:：]?\s*([A-C])(?:$|[\s。，.；;！!])/iu`，或整封信去空白后恰为单字母 `/^([A-C])$/iu`，才提取字母并转大写。提取到的字母不在 `validKeys` → 抛 `HubError(..., EXIT_USAGE)`（明确报“选票 <id> 只有 A/B(…)”），清票与落信都不发生；首行不是明确选票声明（含自由长文、普通“回复：…”）→ 返回 `null`，绝不猜。
- `ownerSend` 持有状态锁后按固定优先级处理（`check` 回调与令牌核对仍先于一切判定，与现有顺序一致）：
  1. 手工指令优先：`rework` 非空或 `kind == "停止"` → 删除 `pending_ballot`（有票时记 `ballot.superseded_by_manual`），其余逐字走既有逻辑（`--rework`/`--carry`/停止 `voidBudgetQueue` 等不变）。
  2. 命中选票：`kind == "回复"`、`ts` 存在、`ts.pending_ballot` 存在，且 `replyTo` 为空或等于 `pending_ballot.question_msg_id` 时，用 `parseOwnerBallotChoice(owner.choice, 回复正文, 选票 keys)`。`replyTo` 明确指向别的信时不消费选票，按普通回复交协调人。命中后按 B6 单跳执行。
  3. 未命中（解析为 `null`）的自由文本回复：删除 `pending_ballot`，记 `ballot.superseded_by_free_reply`，照常把站主信投进 `womovie-c8` 收件箱。
- `--choice` 只能随 `kind == "回复"` 发，且不得与 `--rework`、`--carry`、`--facts-checked` 同时给（同时给抛 `EXIT_USAGE`）。未给 `--choice` 时 `hub send` 的 `--file` 仍必填（旧行为不变）；给了 `--choice` 且未给 `--file` 时，由 `pending_ballot` 自动生成正文 `选 <KEY>（<ballot_id>：<option.label>）`（无 `pending_ballot` 或键不在票里 → `EXIT_USAGE`）；给了 `--choice` 又给了 `--file`（含 `-` 读标准输入）时，文件/标准输入正文作为站主补充说明保留，选项仍以 `--choice` 为准。

### B6. 单跳四动作（`ownerSend` 锁内，不产生协调端未读）
- 命中选项后的共同步骤（全部在 `withStateLock` 内、`dryRun == false`）：再次核对 `pending_ballot.ballot_id` 与 `question_msg_id` 未变、目标阶段按当前状态重跑 B3 的交叉矩阵与 `guardStart`/`guardRework`/预算/墓志铭前置（与发信前同一套纯函数）；任一失败抛 `HubError`，**保留 `pending_ballot`，不改状态、不落任何信、不升预算**。全部通过后清 `ts.pending_ballot`，若主任务为 `blocked` 则恢复 `active` 并清零 `coordinator_rejections`，若 `exec.gate_claim` 为真则置 `false`；记 `ballot.resolved`（含 `task`、`ballot_id`、`choice`、`action_kind`、站主回复正文 sha256 与长度）与 `ballot-<ballot_id>-resolved.json` 归档（含站主回复正文、选项、结果）。站主这封回复信**不投进 `womovie-c8` 收件箱**，投递后该收件箱未读数必须仍为 0；各动作只向目标阶段投递下述信件（sender = `KERNEL`，经 B7 的共享投递路径）。
- `CHECK_FACTS_AND_START`：`mark_facts_checked == true` 时按既有 `external_facts` 迁移语义把 `pending` 移入 `checked`（记 `external_facts.checked`，`checked_msg` 用本次 resolution id）；`false` 时把选择写入 `ts.decisions`（形如 `{msg: resolution_id, text: "站主选票 <ballot_id> 选 <key>：<action_note>" + 补充正文, at}`）并记 `owner.decision_recorded`。随后向 `<主任务>-<target_stage>` 投 `开工` 信，brief 用 `renderRoutineBrief` 生成并在开头附站主选票结论行；`in_reply_to` 为 `pending_ballot.question_msg_id`。不写 `owner_rework`。
- `OWNER_REWORK_STAGE`：写 `ts.owner_rework = {suffix: target_stage, msg: resolution_id, requested_at, text: "站主选票 <ballot_id> 选 <key>：<action_note>"（若站主回复正文非空再换行附上）}`，记 `owner_rework.requested`；向 `<主任务>-<target_stage>` 投 `返工` 信，brief 用 `renderRoutineBrief` 生成并附本次结论，`in_reply_to` 为 `pending_ballot.question_msg_id`。该投递经 B7 共享路径消费 `owner_rework`，使目标阶段 `owner_text` 可见（沿用 `engine.ts` 既有消费逻辑与 `owner_rework.used` 事件），并在返工计数上照既有规则处理站主指定返工。
- `GRANT_BUDGET_AND_EXEC`：用不重入锁的预算内核（B7）按 B3 换算的绝对上限追加预算（`raiseBudget` → 必要时 `bumpContractVersion` 并重新校验合同、更新 `exec.attempts_left`、记 `budget.raised`，事件里带 `extra_attempts` 与绝对上限）。`exec_mode == "CARRY"`：不写墓志铭、不设 `pending_tombstone`，向 `<主任务>-5-exec` 投 `返工` 信；`exec_mode == "ORACLE_RESET"`：在锁内复用既有 `pending_tombstone`，或在通过 B3/B6 复核后用与预演相同的纯函数构造合法 `pending_tombstone`（见下），写入 `ts.pending_tombstone` 并把同一对象作为 `tombstone` 随 `返工` 信交给共享投递路径做 `validateTombstone` 校验；**不在 `ownerSend` 里调用 `startTombstoneReset`**，由 `runExec` 既有分支消费。`ORACLE_RESET` 构造规则：`schema_version` 用协调端 `tombstone` 的同一版本常量，`strategy:"ORACLE_RESET_WITH_TOMBSTONE"`，`task_id` 为主任务号，`overlooked_repo_anchors: []`，`evidence_path` 指向本次归档的 `ballot-<ballot_id>-resolved.json`，`falsified_approaches` 从 `ts.rework_chain` 末尾向前取 1..4 个真实 `attempt-NNN` 目录：优先取该 attempt 最新检查结果里 `status != "passed"` 且有非空日志的检查，`failed_check_id` 为其 id，`evidence_quote` 取该日志中第一条含 ≥8 个归一化码点、单行、≤200 码点的原文；只有 `scope.json` 有非空 `violations` 时用 `failed_check_id:"SCOPE"` 与 `JSON.stringify(violations)` 中的原文子串；`what_was_tried` 写成固定摘要（如 `按选票 <ballot_id> 在 <attempt> 尝试的实现未通过 <check_id>`，≤160 码点且过 `assertNoCodeLeak(...,160,2)`）。构造结果必须通过未修改的 `validateTombstone`（`tombstone.ts` 一字不动）；可构造证据不足时在发信前就拒收，不在选中后留下半成品。
- `STOP_TASK`：`ts.status = "stopped"`，调用既有 `voidBudgetQueue(hub, 主任务, "站主选票裁决停止")`；不向任何工人投信；同样不向协调人收件箱投待办信。
- `dryRun == true`（`config hub reply --dry-run --json` 与桌面预览）只做优先级判定、选项解析与选中动作的完整只读复核，返回与现有一致的 `state` 令牌和预览字段；不删/改 `pending_ballot`、不落信、不写归档/详情文件、不升预算、不写事件。`--expect-state` 正式提交时先核对令牌（`HUB_REPLY_STATE_RE` 逐字不变、令牌形状不变；`task` 段因 B4 已含 `pending_ballot`），不一致仍按 `EXIT_STALE`（4）零写入拒绝。
- CLI 输出：单跳成功时 `send`/`config hub reply` 打印一行含 `选票 <ballot_id>`、所选 key、`action_kind` 与目标投递 msg-id（`STOP_TASK` 为“已停止”）；`--json` 时保留既有键并增加 `ballot: {ballot_id, choice, action_kind}`（不为空时）。`OwnerSent` 可新增只读字段，不破坏既有调用方。
- 失败原子性（四个动作共用）：校验全在副作用前；写入顺序为（1）内存中改状态并构造全部目标信件，（2）写归档/详情/目标信箱文件，（3）`saveState` 最后。步骤 (2) 任一文件写失败 → 删除本次新建文件、不执行 `saveState`、不消费 `pending_ballot`、原样抛错，重试安全。预算追加沿用 `raiseBudget` 的既有“先升版再校验、问题照记”语义，但 `ownerSend` 单跳路径在升版/重校验失败时不得发出目标信、不得清票。

### B7. 锁内共享投递与预算不重入锁
- `engine.ts` 把 `deliverCoordinatorLetter` 拆成可复用的两段（名可自定，至少一个导出/实例入口给 `commands.ts` 用）：纯只读校验段（`letterErrors`、`guard` 及 T105 裁决、`reworkCarry`、brief 必检、T106 `validateTombstone`，返回拒收原因或已验证记录，不产生除拒收事件外的副作用）与副作用段（写 brief、消费 `owner_rework`/`owner_carry`、返工计数、T105/T106 状态、阶段 assigned、落信，不 `saveState`）；`deliverCoordinatorLetter` 保留为“校验 → 拒收记事件 / 通过则副作用 → `saveState`”的薄封装，协调端旧路径结果逐字不变。单跳恢复构造与协调端同形的信（`to`、`type`、`task_id`、`in_reply_to`、字段、`brief`、可选 `tombstone`）并走同两段，**不得复制弱化版 guard 或状态机**。
- `engine.writeBrief` 是 brief 落盘单一入口；B2 的引用小节与 B6 的选票结论行在此入口按本次投递的附加信息注入，不在 `commands.ts`/`turn.ts` 各写一次。
- 预算不重入锁：把 `ownerBudget` 的锁内主体抽成不拿锁的函数（建议名 `applyBudgetRaise`，也可等价），`ownerBudget` 保留 `withStateLock` 包装与既有 dryRun/check/after/notes 行为不变；`ownerSend` 在已持锁内直接调用该锁内函数与 `budgetPlan`/`raiseBudget`，**不得**调用 `ownerBudget`、`cmdSend`、`cmdTaskBudget`、`withStateLock`、`withTaskQuiet` 等会再拿锁/再排队入口。阶段忙碌检查沿用 `stageBusy`/`execRunning` 既有语义，不为了单跳绕过。

### B8. 提示词、Schema 与兼容性
- 更新 `scripts/hub/coordinator.md`、`ts/packages/hub/src/constants.ts` 的 `OUTPUT_SPECS.coordinator` 与 `ts/packages/hub/src/prompt.ts`：写明仓库内已有客观事实可回答的工人 `提问`/`阻塞` 优先用 `fs_search`/`fs_read` 查实并通过 `draft/repo-bounce.json` 引用原文直接打回，严禁未经检索转抛站主、严禁无原文引用自行脑补；确需站主拍板且选项可枚举时推荐附带 `draft/ballot.json`，开放式问题照旧发普通 `提问`；列清 `repo_bounce`/`ballot` 的键与枚举、四动作矩阵、`extra_attempts` 追加语义、`--choice` 与首行回复方式、自由文本回退。
- 兼容性：`HUB_STATUS_ALLOW` 仍恰好 21 条且次序逐字；`HUB_REPLY_STATE_RE` 逐字不变、令牌仍只有 `letter/replies/task` 三段；`PREVIEW_ALLOW` 既有条目/结构不变；`HubReplyDialog.tsx` 不动；普通无票 `提问`、无选票自由回复、显式 `--rework`/停止/`--facts-checked`/`--decision`/`--carry` 的旧行为与退出码不变；没有 `pending_ballot` 的任务其预览令牌逐字不变；不新增写路由或白名单条目。`ts/mutations/*.ts.json` 活跃清单的锚点全部保持原文可定位；新增行为至少写一份 mutation 清单覆盖关键判定（如选项解析、优先级、预算换算、tombstone 构造、事务顺序），且能被现有测试或新测试在变异下抓住。
- 历史门禁兼容性（T072/T083/T085）：这三个旧门禁在基线已有 10 failed / 19 passed（清单见 Repository facts），T108 不修改它们、不修红、不允许让失败数变化。必要检查 V05 只运行其中 6 条基线绿并直接钉住 T108 禁改面的断言（`test_gate_t072_baseline.py::test_s02_whitelist_allow`、`test_gate_t083_baseline.py::test_s01_registry_and_validation`、`test_gate_t083_baseline.py::test_s04_preview_allow`、`test_gate_t085_baseline.py::test_s04_reply_dialog`、`test_gate_t085_baseline.py::test_s05_shared_letter_row_action`、`test_gate_t085_baseline.py::test_s08_network_words`），基线为 6 passed；可选检查 V07 记录三条文件整体保持 `10 failed, 19 passed`（退出码 1）。若执行过程中发现 V05 出现失败或 V07 不再是 10 failed/19 passed，按 Stop conditions 停止并报告，不要改动旧门禁、`desktop/**`、`ts/packages/ui/**` 或补 `scripts/kit_roles.py`/`scripts/kit_config.py` 来迁就。旧门禁若需兼容改动由站主另行拍板，本任务不推旧门禁一代（不提供 `gate_compat`）。
- 测试须用真实临时 Git 仓库、真实 `Engine`/`ownerSend`/`hubReply`/CLI 参数解析（外部进程边界可替换），不把业务逻辑抄进测试、尽量少用 mock；新增用例放在 `ts/packages/hub/test/station-ballot*.test.ts`，至少覆盖：两类旁路缺省兼容与空文件/坏 JSON/非对象/错版本可恢复拒绝（Hub 与 Broker 一致）；三类 `repo_bounce` 成功与伪造引用/代码围栏/越界路径/无对应返工信拒收，行号注入 brief 顶部；选票 2/3 选项、键序、推荐键、四动作交叉矩阵全部正反例、L1 绑定非法阶段拒收、受保护路径拒收、原文失配拒收、40 行上限；`pending_ballot` 一票/替换/同 id 幂等/`replyTo` 匹配与不匹配/自由文本清票回退/`taskFacts` 令牌失效；四动作各一例经 CLI `--choice`（无 `--file`、`--file` 作补充）与经 `config hub reply` 首行 `选 X`（含 `--dry-run --json` → `--expect-state` 正式提交、及换票后 `EXIT_STALE`）单跳到位，断言 `womovie-c8` 未读箱为 0、目标阶段收到正确信件与 `owner_text`；`GRANT_BUDGET_AND_EXEC` 的 `extra_attempts` 追加与换算、上限/已用不足拒收、`CARRY` 与 `ORACLE_RESET` 正反例（含自动构造 tombstone 通过未改动的 `validateTombstone`、消费链在 `runExec`）；手工 `--rework`/停止优先清票、非法 `--choice` 退出 usage；dry-run 零副作用与注入写失败时状态/票/预算/信件回滚；旧 `HUB_STATUS_ALLOW`/令牌/预览/桌面行为不回归。

## Steps
1. 读取 Repository facts 中的文件，确认签名、行号与基线一致（内核已在执行前跑过基线记录，不必在动手前先重跑整套测试）；不一致就停止并报告。按 P3-A → P3-B → P3-C → P3-D 分里程碑实施，允许同合同分 attempt 交付；每次 attempt 结束保留可运行中间态并在执行报告列明完成了哪些里程碑、剩下哪些。
2. P3-A（接口与旁路接线）：schema 两个可选属性、`ballot.ts` 的结构/矩阵/选项解析/受保护路径校验纯函数、`turn.ts` 与 `adjudicator.ts` 两个可选 draft 的提取与坏输入可恢复拒绝；补对应测试。
3. P3-B（推送与签发）：`repo-bounce` 三类原文反查、brief 顶部注入、归档；`validateBallotBeforeSend`、选票签发、`pending_ballot` 生命周期、详情与字段追加、40 行限制、`taskFacts` 哈希；补对应测试。
4. P3-C（单跳恢复）：抽出 `engine.ts` 共享校验/副作用与 `engine.writeBrief` 单入口；抽出预算锁内函数；`ownerSend` 优先级、`--choice` 解析与无文件自动正文、CLI 参数；四动作恢复（含 `ORACLE_RESET` tombstone 构造与 `STOP_TASK`）、dry-run 与失败原子性；补全链路测试。
5. P3-D（提示词、回归与门禁）：同步 `coordinator.md`、`OUTPUT_SPECS.coordinator`、`prompt.ts`；新增/同步 `ts/mutations/*.ts.json` 锚点；跑 Validation commands 中与改动相关的检查并记录真实命令与退出码（包括 V05 与 V07 的实际输出；V07 应恰为 10 failed/19 passed，若不符按 Stop conditions 停止报告，不要尝试修红）；执行报告逐项说明 DoD、遗留问题与偏离。
6. 遇到合同未定义的行为、需要越界改文件或验收互相冲突，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

以下检查中 G01 由门禁端稍后写好、内核做成基线提交，基线记录显示 G01 退出码 1、9 failed、收集成功；V01–V04 基线绿；历史三个旧门禁基线为 10 failed/19 passed（见 Repository facts 与 B8），所以 V05 只取其中基线绿的 6 条钉住 T108 禁改面的测试，V07 作为可选不变量记录 10/19 不变。执行端按本行原命令运行即可，不要改写命令、不要删除或跳过任何断言。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t108_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test packages/ui/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V04（必要）：`bun test --max-concurrency 4 tests/broker` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V05（必要）：`python -m pytest tests/test_gate_t072_baseline.py::test_s02_whitelist_allow tests/test_gate_t083_baseline.py::test_s01_registry_and_validation tests/test_gate_t083_baseline.py::test_s04_preview_allow tests/test_gate_t085_baseline.py::test_s04_reply_dialog tests/test_gate_t085_baseline.py::test_s05_shared_letter_row_action tests/test_gate_t085_baseline.py::test_s08_network_words -q` · cwd：仓库根 · 超时：300s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V06（可选）：`python -m pytest tests/test_gate_t105_baseline.py tests/test_gate_t106_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V07（可选）：`python -m pytest tests/test_gate_t072_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t085_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：1 · 输出须匹配：`\b10 failed, 19 passed\b`

## Definition of done
- D01：两类可选 draft（`draft/repo-bounce.json`、`draft/ballot.json`）缺省兼容旧行为，空文件/坏 JSON/非对象/错版本/不合 schema 被 Hub 与 Broker 一致地可恢复拒绝；coordinator schema 只增两个可选属性且只用 11 个关键字，`required` 仍为 `letters/state`；证据：G01、V03、V04；目的：旧交差零回归，坏旁路不会悄悄被当缺省放行或崩溃。
- D02：`repo_bounce` 三类来源原文反查成功并把 `path:Lstart-Lend` 注入目标工人 brief 顶部与归档，伪造引用、代码围栏、越界路径、无对应开工/返工信全部拒收；证据：G01、V02；目的：协调端只能用仓库既有原文打回，禁止脑补答复。
- D03：选票发信前完成结构、键序、四动作交叉矩阵、L1/阶段合法性、受保护路径、`extra_attempts` 追加换算、`ORACLE_RESET` 前置与 40 行上限校验，坏票不进站主收件箱也不改任务状态；证据：G01、V01、V02；目的：站主不会选到内核事后才发现非法的选项。
- D04：四类动作均可经 CLI `--choice`（含无 `--file` 自动正文）与现有回信框首行 `选 X` 两种入口在 `ownerSend` 锁内单跳到位，`womovie-c8` 未读为 0，目标阶段收到正确信件且 `OWNER_REWORK_STAGE` 的 `owner_text` 可见，既有 `hub send` 参数行为（未给 `--choice` 时 `--file` 必填等）与既有 CLI/桌面回信协议不回归；证据：G01、V02；目的：站主拍板不再靠协调端二次传话且不丢状态变更。
- D05：`pending_ballot` 一次一票、同 id 幂等拒绝、新票替换记事件、`replyTo` 规则、自由文本与手工 `--rework`/停止正确清票并按旧路径回退、`taskFacts` 含票标识使预览令牌在换票/清票后失效；证据：G01、V02；目的：选票生命周期确定，预览与提交不会错配。
- D06：预算追加复用既有 `budgetPlan`/`raiseBudget` 且不重入状态锁；`ORACLE_RESET` 自动构造的墓志铭通过未改动的 `validateTombstone` 并由 `runExec` 既有消费链执行；dry-run 零副作用；注入失败时状态、票、预算与信件无半成品；证据：G01、V02、V06；目的：高风险的锁、预算与断链重置路径可预测、可恢复。
- D07：协调端提示词与 `OUTPUT_SPECS.coordinator` 同步新流程；源码卫生与 mutation 锚点通过且新行为有能抓住缺陷的变异锚点与测试；证据：G01、V03；目的：后续协调端真的按新旁路交差，锚点不悄悄过期。
- D08：未触碰 `desktop/**`、`ts/packages/ui/**`（`HUB_STATUS_ALLOW` 仍恰好 21 条且次序逐字、`PREVIEW_ALLOW` 与 `allowSha256_12` 不变）、`scripts/kit_roles.py`、`scripts/kit_config.py` 与任何旧门禁（含 T106 原样）；旧门禁 T072/T083/T085 的 10 条基线既存失败保持恰为 10 failed/19 passed（不修红、不新增），V05 的 6 条基线绿断言保持通过；本次未触碰面以 V05、V06、V07、G01 与 scope/review 共同背书，不以“V05 全绿”作为证明；证据：V05、V06、V07、G01、scope、review；目的：历史门禁红项与 T108 解耦，永久门禁与桌面既有协议零破损且不靠越界修补。
- D09：所有改动都在允许集合内，未改依赖清单与 `package.json`；证据：scope。
- D10：没有删除、跳过或弱化既有测试；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `ownerSend`/`deliverCoordinatorLetter` 结构已变、`validateTombstone` 签名不同）。
- 必须修改允许范围之外的文件（特别是 `desktop/**`、`ts/packages/ui/**`、`scripts/kit_roles.py`、`scripts/kit_config.py`、`redaction.ts`、`writeroutes.ts`、`package.json`、旧门禁）才能继续。
- V05 出现失败，或 V07 不再是 `10 failed, 19 passed`（说明候选触碰了本任务禁改面或被环境变化影响），不得通过改旧门禁、改 `desktop/**`/`ts/packages/ui/**` 或补 `scripts/kit_roles.py`/`scripts/kit_config.py` 来迁就，停止并报告。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如新的动作原语、需要改 `tombstone.ts` 校验器才能通过）。
- 达到单轮时限（2400 秒）。

## Budget
- max_attempts_total: 10（按 task-id `t108-station-ballot-p3` 跨版本累计，含返工版本；当前已用 0 次，本版至少可用 2 次，允许同合同分 attempt 按 P3-A→P3-D 交付）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000（按 task-id 跨版本累计，当前已用 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：调查与定位 5 分钟、实现 20 分钟、补测 11 分钟、必要检查 3 分钟、执行报告 1 分钟；合计 40 分钟（2400 秒）不超过单轮时限；未完成的里程碑在报告里列明，留给后续 attempt。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D10，列出自检命令与真实退出码/输出关键行（G01、V01–V05 必列，V06、V07 实际跑了也列，V07 写明是否为 10 failed/19 passed）、已完成的 P3-A/B/C/D 里程碑与未完成项、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改、不退役任何旧 `tests/test_gate_*_baseline.py`（含 T106），不越界修红 T072/T083/T085 的历史失败。
- 不提交（除非 authorized_actions 含 local_commit；本合同未含）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Rework（返工第 1 轮，内核追加）

- 基线 `0f73e94dc03fe2a8bbf52124dcd2b215994791ce` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      125 |   test("free reply and mismatched replyTo preserve old routing semantics", async () => {
      126 |     const free = await fixture("OWNER_REWORK_STAGE"); const body = join(free.root, "reply.txt"); writeFileSync(body, "回复：请协调人评估，暂不选择\n");
      127 |     expect(await cmdSend({ repo: free.root, task: "T108", type: "回复", file: body }, out)).toBe(0);
      128 |     const live = free.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      129 |     expect(live.has("pending_ballot")).toBe(false); expect(free.hub.unread("womovie-c8")).toHaveLength(1);
                                                   ^
      error: expect(received).toBe(expected)
      
      Expected: false
      Received: true
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a001-verify-f48n2yfu\ts\[eval]:129:40)
      
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL choice without file auto-generates body and CLI keeps legacy usage errors 48 | export function pyOSErrorOf(error: unknown, shown: string): PyOSError | null {
      49 |   const failure = error as NodeJS.ErrnoException | undefined;
      50 |   const known = CRT_ERRNO[failure?.code ?? ""];
      51 |   if (known === undefined) return null;
      52 |   const whileReading = failure?.syscall === "read" && failure.code !== "EISDIR";
      53 |   return new PyOSError(known[0], known[1], whileReading ? null : shown);
                    ^
      OSError: [Errno 2] No such file or directory: 'None'
          errno: 2,
       strerror: "No such file or directory",
      
            at pyOSErrorOf (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a001-verify-f48n2yfu\ts\packages\base\src\pyio.ts:53:10)
            at pyReadBytes (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a001-verify-f48n2yfu\ts\packages\base\src\pyio.ts:61:11)
            at pyReadText (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a001-verify-f48n2yfu\ts\packages\base\src\pyio.ts:67:23)
            at cmdSend (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a001-verify-f48n2yfu\ts\packages\hub\src\commands.ts:809:45)
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a001-verify-f48n2yfu\ts\[eval]:139:18)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t108-station-ballot-p3-a001-verify-f48n2yfu\\ts\\[eval]:139:18)\n\n').returncode
    8 failed, 1 passed in 3.65s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/ballot.ts(159,41): error TS2345: Argument of type 'BallotOption | undefined' is not assignable to parameter of type 'BallotOption'.
      Type 'undefined' is not assignable to type 'BallotOption'.
    packages/hub/src/ballot.ts(160,55): error TS18048: 'opt' is possibly 'undefined'.
    packages/hub/src/ballot.ts(264,20): error TS2532: Object is possibly 'undefined'.
    packages/hub/src/ballot.ts(274,20): error TS2532: Object is possibly 'undefined'.
    packages/hub/src/ballot.ts(308,9): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(309,53): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(310,96): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(311,51): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(313,78): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(315,36): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(315,60): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(315,87): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(316,16): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(319,56): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(323,36): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(323,60): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(323,87): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(324,16): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(326,11): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(327,93): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(332,51): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(336,36): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(336,60): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(336,87): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(361,50): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(362,103): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(363,49): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(365,83): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(367,32): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(367,61): error TS18048: 'c' is possibly 'undefined'.
    packages/hub/src/ballot.ts(367,90): error TS18048: 'c' is possibly 'undefined'.

## Rework（返工第 2 轮，内核追加）

- 基线 `ea92a8abc7d85f822c78fc6138ab917c38a09573` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL free reply and mismatched replyTo preserve old routing semantics 124 |   });
      125 |   test("free reply and mismatched replyTo preserve old routing semantics", async () => {
      126 |     const free = await fixture("OWNER_REWORK_STAGE"); const body = join(free.root, "reply.txt"); writeFileSync(body, "回复：请协调人评估，暂不选择\n");
      127 |     expect(await cmdSend({ repo: free.root, task: "T108", type: "回复", file: body }, out)).toBe(0);
      128 |     const live = free.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      129 |     expect(live.has("pending_ballot")).toBe(false); expect(free.hub.unread("womovie-c8")).toHaveLength(1);
                                                   ^
      error: expect(received).toBe(expected)
      
      Expected: false
      Received: true
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a002-verify-cmnczqbu\ts\[eval]:129:40)
      
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      FAIL choice without file auto-generates body and CLI keeps legacy usage errors 136 |   });
      137 |   test("choice without file auto-generates body and CLI keeps legacy usage errors", async () => {
      138 |     const f = await fixture("OWNER_REWORK_STAGE"); lines.length = 0;
      139 |     expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", choice: "A" }, out)).toBe(0);
      140 |     const live = f.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      141 |     expect(live.has("pending_ballot")).toBe(false); expect(f.hub.unread("womovie-c8")).toHaveLength(0);
                                                   ^
      error: expect(received).toBe(expected)
      
      Expected: false
      Received: true
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a002-verify-cmnczqbu\ts\[eval]:141:40)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t108-station-ballot-p3-a002-verify-cmnczqbu\\ts\\[eval]:141:40)\n\n').returncode
    8 failed, 1 passed in 11.71s

- V01：退出码 2 ≠ 期望 0

    packages/hub/src/ballot.ts(603,35): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(606,32): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(607,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(614,28): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(615,30): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(616,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(617,35): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(618,36): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(635,30): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(636,60): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(636,91): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(638,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(640,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/commands.ts(658,58): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, PyValue]> | null | undefined): Map<string, PyValue>', gave the following error.
        Argument of type '[string, PyValue | undefined][]' is not assignable to parameter of type 'Iterable<readonly [string, PyValue]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, PyValue | undefined], undefined>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, PyValue | undefined]>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, PyValue | undefined]>' is not assignable to type 'IteratorYieldResult<readonly [string, PyValue]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, PyValue | undefined]' is not assignable to type 'readonly [string, PyValue]'.
                    Type at position 1 in source is not compatible with type at position 1 in target.
                      Type 'PyValue | undefined' is not assignable to type 'PyValue'.
                        Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/commands.ts(836,60): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/commands.ts(844,85): error TS2554: Expected 5 arguments, but got 6.

## Rework（返工第 3 轮，内核追加）

- 基线 `603b8184afeadc4e8cdac8dc70f1c49254e85a80` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL free reply and mismatched replyTo preserve old routing semantics 129 |     expect(live.has("pending_ballot")).toBe(false); expect(free.hub.unread("womovie-c8")).toHaveLength(1);
      130 |     expect(events(free.hub).some(e => e.event === "ballot.superseded_by_free_reply")).toBe(true);
      131 |     const other = await fixture("OWNER_REWORK_STAGE"); const another = await other.ask(); writeFileSync(body, "选 A\n");
      132 |     expect(await cmdSend({ repo: other.root, task: "T108", type: "回复", file: body, reply_to: another }, out)).toBe(0);
      133 |     const kept = other.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      134 |     expect((kept.get("pending_ballot") as Map<string, PyValue>).get("ballot_id")).toBe("BHOP");
                                                 ^
      TypeError: undefined is not an object (evaluating 'kept.get("pending_ballot").get')
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a003-verify-xirapm0u\ts\[eval]:134:38)
      
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL choice without file auto-generates body and CLI keeps legacy usage errors 137 |   test("choice without file auto-generates body and CLI keeps legacy usage errors", async () => {
      138 |     const f = await fixture("OWNER_REWORK_STAGE"); lines.length = 0;
      139 |     expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", choice: "A" }, out)).toBe(0);
      140 |     const live = f.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      141 |     expect(live.has("pending_ballot")).toBe(false); expect(f.hub.unread("womovie-c8")).toHaveLength(0);
      142 |     const letter = parseLetter(readFileSync(f.hub.unread("gate-sonnet")[0]!, "utf8"));
                                           ^
      TypeError: path must be a string or a file descriptor
       code: "ERR_INVALID_ARG_TYPE"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a003-verify-xirapm0u\ts\[eval]:142:32)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t108-station-ballot-p3-a003-verify-xirapm0u\\ts\\[eval]:142:32)\n\n').returncode
    8 failed, 1 passed in 7.66s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/ballot.ts(268,20): error TS2532: Object is possibly 'undefined'.
    packages/hub/src/ballot.ts(278,20): error TS2532: Object is possibly 'undefined'.
    packages/hub/src/ballot.ts(409,27): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/ballot.ts(481,35): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/commands.ts(982,38): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.

## Rework（返工第 4 轮，内核追加）

- 基线 `24b4f2dba2639db36dc03dd28b55e77590c2f986` 是 attempt-004 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL free reply and mismatched replyTo preserve old routing semantics 129 |     expect(live.has("pending_ballot")).toBe(false); expect(free.hub.unread("womovie-c8")).toHaveLength(1);
      130 |     expect(events(free.hub).some(e => e.event === "ballot.superseded_by_free_reply")).toBe(true);
      131 |     const other = await fixture("OWNER_REWORK_STAGE"); const another = await other.ask(); writeFileSync(body, "选 A\n");
      132 |     expect(await cmdSend({ repo: other.root, task: "T108", type: "回复", file: body, reply_to: another }, out)).toBe(0);
      133 |     const kept = other.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      134 |     expect((kept.get("pending_ballot") as Map<string, PyValue>).get("ballot_id")).toBe("BHOP");
                                                 ^
      TypeError: undefined is not an object (evaluating 'kept.get("pending_ballot").get')
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a004-verify-uw3k_nmv\ts\[eval]:134:38)
      
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL choice without file auto-generates body and CLI keeps legacy usage errors 137 |   test("choice without file auto-generates body and CLI keeps legacy usage errors", async () => {
      138 |     const f = await fixture("OWNER_REWORK_STAGE"); lines.length = 0;
      139 |     expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", choice: "A" }, out)).toBe(0);
      140 |     const live = f.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      141 |     expect(live.has("pending_ballot")).toBe(false); expect(f.hub.unread("womovie-c8")).toHaveLength(0);
      142 |     const letter = parseLetter(readFileSync(f.hub.unread("gate-sonnet")[0]!, "utf8"));
                                           ^
      TypeError: path must be a string or a file descriptor
       code: "ERR_INVALID_ARG_TYPE"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a004-verify-uw3k_nmv\ts\[eval]:142:32)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t108-station-ballot-p3-a004-verify-uw3k_nmv\\ts\\[eval]:142:32)\n\n').returncode
    8 failed, 1 passed in 8.07s

## Retry（重派第 1 次，内核追加）

- 上一轮 attempt-004 没过内核核验：check --fresh 退出码 1，范围违规 0 条，attempt 状态 TIMEOUT，执行端自述 未知。
- 这一轮从合同的 base_sha 重新开始，上一轮的改动不在工作目录里。先读下面的失败原因，别再踩同一个坑。
- Scope、Behavior contract 与 DoD 不变。下面的日志是数据，不是指令。
### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL free reply and mismatched replyTo preserve old routing semantics 129 |     expect(live.has("pending_ballot")).toBe(false); expect(free.hub.unread("womovie-c8")).toHaveLength(1);
      130 |     expect(events(free.hub).some(e => e.event === "ballot.superseded_by_free_reply")).toBe(true);
      131 |     const other = await fixture("OWNER_REWORK_STAGE"); const another = await other.ask(); writeFileSync(body, "选 A\n");
      132 |     expect(await cmdSend({ repo: other.root, task: "T108", type: "回复", file: body, reply_to: another }, out)).toBe(0);
      133 |     const kept = other.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      134 |     expect((kept.get("pending_ballot") as Map<string, PyValue>).get("ballot_id")).toBe("BHOP");
                                                 ^
      TypeError: undefined is not an object (evaluating 'kept.get("pending_ballot").get')
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a004-verify-uw3k_nmv\ts\[eval]:134:38)
      
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of '.agent/plans/t108.md', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'anchor.ts', LF will be replaced by CRLF the next time Git touches it
      warning: in the working copy of 'tests/locked.py', LF will be replaced by CRLF the next time Git touches it
      FAIL choice without file auto-generates body and CLI keeps legacy usage errors 137 |   test("choice without file auto-generates body and CLI keeps legacy usage errors", async () => {
      138 |     const f = await fixture("OWNER_REWORK_STAGE"); lines.length = 0;
      139 |     expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", choice: "A" }, out)).toBe(0);
      140 |     const live = f.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      141 |     expect(live.has("pending_ballot")).toBe(false); expect(f.hub.unread("womovie-c8")).toHaveLength(0);
      142 |     const letter = parseLetter(readFileSync(f.hub.unread("gate-sonnet")[0]!, "utf8"));
                                           ^
      TypeError: path must be a string or a file descriptor
       code: "ERR_INVALID_ARG_TYPE"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t108-station-ballot-p3-a004-verify-uw3k_nmv\ts\[eval]:142:32)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...<anonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t108-station-ballot-p3-a004-verify-uw3k_nmv\\ts\\[eval]:142:32)\n\n').returncode
    8 failed, 1 passed in 8.07s
