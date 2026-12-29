# TASK: t121-exec-report-dod-evidence-e1

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 4fbbc11a6d60d11e4110c0f0dfe5cd13d44b6c09
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
把执行端交差报告改成按合同 DoD ID 索引的 `dod_evidence_map` 证据映射表并瘦身模板；对 `draft/report.md` 末尾“JSON 本身已平衡、仅缺末尾闭合围栏”的报告做零幻觉抢救并落 `json_ok` / `fence_salvaged`；Broker 在 executor `DELIVERED` 时同回合拒收语法损坏的 `draft/executor-report.json`；Quizs 收尾把直接写入的合法对象 JSON 作为最后一个 `json` 代码块拼进 `broker_final_text`；`collect()` 基于 `meta`、`scope`、`events` 回填客观字段并做 `dod_evidence_map ↔ dod[]` 双向无损同步，同时保持旧三字段 `dod: [{id, status, note}]` 100% 历史行为。

## Non-goals
- 不改 `ts/packages/hub/**` 下任何源码或测试，不改 `scripts/hub/**`（含任何角色 Schema 与 `worker.md`）；E2 的 `dod-evidence` 穿帮核验、`6j-jev` 注入、`7-audit-post` 行号预核查不在本片。
- 不实现 E3 的协调端墓志铭蒸馏与断链重置。
- 不改 `ts/mutations/**`（不新增、删除、改写任何变异清单），不修复历史变异清单引用的不存在测试文件，不为历史基线缺口扩围。
- 不改 `desktop/**` 与前端任何测试；不修改 `tests/**` 下任何既有门禁基准；不新增或修改 `tests/test_gate_t121_*.py`；不修改任何既有测试文件。
- 不改 `ts/package.json`、`ts/bun.lock` 或任何依赖清单/锁文件；不新增依赖。
- 不读取 `checks.json` 做对账（`collect()` 运行时该目录尚不存在）；不在本片实现 `checks.json` 对账。
- 不改变 Pi 路径的 `summarizeEvents` / `reviewHints` / `jsonBlocks` 行为，不改变 `run-quizs.ts` 的 Broker 启动、求解截止与配额逻辑，不改变 `adjudicator.ts` 除 `validateTerminalDeliverables` 新增块之外的任何校验与收尾逻辑。

## Repository facts
- 入口与关键符号：
  - `ts/packages/dispatcher/src/instruction.ts`：导出 `TEMPLATE`（按 LF 拼接的执行说明模板）、`renderInstruction(...)` 与 `LONG_CHECK_NOTE` 等；报告节在 `TEMPLATE` 末尾，含 `## 最后一条消息必须是执行报告`、`只输出一份报告：`、`然后给出一个 JSON 代码块`、`` `interpretations` 列出 ``、`  "executor_status": ` 五行前缀，以及旧 JSON 示例里的 `task_id`/`plan_version`/`attempt_id`/`changed_files`/`self_checks`/`dod`；第 11 条 Rework 前缀原文为 `11. plan.md 末尾有内核追加的 Rework 一节（`。
  - `ts/packages/dispatcher/src/instruction-quizs.ts`：导出 `QUIZS_INSTRUCTION_EDITS`（10 个行首前缀键）、`QUIZS_INSTRUCTION_TEMPLATE` 与 `renderQuizsInstruction(...)`；模块导入时 `quizsInstructionTemplate()` 按 `TEMPLATE.split(LF)` 核对每个前缀键**恰好出现 1 行**，非 1 即抛 `pi 的执行说明模板变了，Quizs 版对不上这几行：…`；当前报告节对应 5 个前缀键，其中 `  "executor_status": ` 的替换值目前追加了一行 `  "summary": "中文叙述：…"`。
  - `ts/packages/dispatcher/src/events.ts`：`jsonBlocks(text)`（`R01: for (let newline = spaceEnd - 1; newline >= head; newline -= 1) {`）只认完整闭合围栏；`extractReport(finalText, runDir)` 先写 `executor-report.md`（`R02: finalText.endsWith(NL) ? finalText : finalText + NL`），无完整块返回 `{status:"no_json", path:"executor-report.md"}`，有完整块时 `loads` 最后一块、写 `executor-report.json`、再 `dictOr(data)` 统计 `contract_conflicts`/`unresolved_questions`/`interpretations`，`interpretations` 非数组时置 `interpretations_missing: true`；`reviewHints` 含 `R03: data.length >= HINT_LIMIT]`。
  - `ts/packages/dispatcher/src/run-quizs.ts`：约在 `runQuizs` 内读取 `draft/report.md` 到 `draftReportText`，末尾 `runInfo.set("broker_final_text", draftReportText)`；`loads`、`existsSync`、`readFileSync`、`pyStrip` 已导入。
  - `ts/packages/dispatcher/src/collect.ts`：`collect()` 先 `writeJson(events-summary.json)`、`writeJson(report-status.json, extractReport(finalText, runDir))`，再在 `try` 内 `recordCandidate`、`diffRaw`、`evaluateScope` 并 `writeJson(scope.json, scope, true)`；`scope.files` 每项是 `Map{path,status,scope}`；之后在另一 `try` 内先读回 `scope.json`，再调 `decideReportScreen(...)`；`decideReportScreen` 自己重新 `readJsonOr(executor-report.json, new Map())` 并构造 `executor_report` 状态字典（键：`text`、`executor_status`、`contract_conflicts`、`unresolved_questions`、`interpretations`）。现有活跃锚点：`hub-landed-ff.ts.json` 的 `if (git(["merge-base", "--is-ancestor", headBefore, headAfter], repoRoot).status !== 0) return [];` 与 `if (dirty[0] && dirty[1] && !dirty[0].has(file) && !dirty[1].has(file))`；`run-c3a.ts.json` 的 `if (newMode === "120000") {`；`secret-config-c2.ts.json` 的 `attemptProtectedPaths(repoConfig(repo), meta)`。
  - `ts/packages/broker/src/adjudicator.ts`：`validateTerminalDeliverables(ctx, attempt, args)` 内先校验 `draft/task/stop.json`，随后在 `args.disposition === 'DELIVERED' || requiresDispatcherSchema || requiresGatePreBlockedSchema` 分支里先做 `if (ctx.manifest.role === 'executor' && args.candidate_manifest_sha256 === null) return 'executor DELIVERED mail_send requires candidate_manifest_sha256';`，再做 auditor `review.json` 校验与角色 Schema 校验；`parseJson` 来自 `@themis/base/jcs`，`readDraft(rel)` 闭包按 `draftDir` 读取、缺失返回 `null`；终局 `mail_send` 在 `validateTerminalDeliverables` 返回非 null 时写入 `tool.mail_send.rejected` 事件并返回 `makeErrorEnvelope(callId, 'VALIDATION_REJECTED', true, validationErr, seq)`，不进入终结事务，attempt 保持 `RUNNING`。该文件另有 `AUDITOR_REVIEW_ARRAY_KEYS` / `ALLOWED_AUDITOR_REVIEW_KEYS`、`contract-meta.json` 白名单（含 `fanout_waivers`、`downstream_notes`）与错误归因，均被既有门禁静态断言引用。
- 调用关系与现有约定：
  - `@themis/dispatcher` 全程使用 `PyDict = Map<PyKey, PyValue>` 与 `bigint`（`pyjson.loads` 把 JSON 整数读成 `bigint`，`writeJson` 照 Python `json.dumps` 写出）；`plan_version` 必须是 `bigint`，不得写普通 JS 数字或普通 JS 对象 `{}`。
  - `ts/packages/hub/src/exec.ts` 的 `reportLeftovers` 只读旧 `dod[]` 的 `id`/`status`/`note` 与 `limitations`；`runexec.ts` 也只消费 `dod[]` 摘要；`ts/packages/hub/src/jev-two-pass.ts` 已消费 `dod_evidence_map`（按键取条目并读 `ev.files`）。因此 map 条目必须保持 `Map` 且保留额外键，derived `dod[]` 必须带 `id`/`status`/`note`。
  - `ts/packages/dispatcher/src/events-quizs.ts` 的 Quizs 事件摘要中 `shell_commands` 恒为 `[]`（文件注释说明只有 digest）；Pi 路径的 `summarizeEvents` 才有命令字符串。
  - 现有可复用测试夹具：`ts/packages/dispatcher/test/broker-summary.test.ts` 用临时 git 仓库 + worktree + `collect(...)` 真实调用（`sessions` 传 `() => null`、`summary` 传 `{ reportScreen: () => null }`）；`ts/tests/broker/adjudicator-tools.test.ts` 的 `createToolHarness` 未导出且 Windows 依赖 native 二进制，不得修改该文件；`tests/test_gate_t117_baseline.py` 有进程内 `BrokerAdjudicator + ControlDb + issueLaunchTicket + handleRpc` 的 `send` 助手（不依赖 native 管道），新测试可照此在测试文件内搭最小夹具。
- 工具链与锁文件：TypeScript `6.0.3` + Bun `1.4.2` 单一工作区（`ts/package.json`，`packageManager: bun@1.4.2`，锁文件 `ts/bun.lock`）；`typecheck` 脚本为 `tsc -p tsconfig.json`；`ts/tsconfig.json` 的 `include` 含 `packages/*/test/**/*.ts`；`ts/bunfig.toml` 故意留空；`ts/package.json` 的 `test` 与 `test:packages` 带 `--max-concurrency 4`。PS-1..PS-3 三个新导出必须按本合同的精确签名实现。
- 基线检查（只读静态核对，本岗位无 `bash_exec`、未运行测试；合同检查在基线树上的结果由内核在执行端开工前记录，执行端不必动手前再跑整套基线）：
  - `tests/test_gate_t112_baseline.py` **在最终基线上存在**（8 个用例：`test_dynamic_prepare_contract_for_jev`、`test_dynamic_read_draft_deliverable_navigation`、`test_dynamic_accept_contract_and_dual_view_preservation`、`test_dynamic_resolve_render_and_upsert_navigation`、`test_dynamic_read_base_and_validate_plan_navigation`、`test_dynamic_unique_normalized_span`、`test_static_role_schemas_extend_navigation_protocol`、`test_static_dual_views_and_role_protocol`）；其静态断言只涉及合同/规划/门禁角色 Schema、`turn.ts`、`worker.md` 与提示词，不引用本片六个源码文件；本片不改它、不补任何前置文件。
  - `tests/test_gate_t121_baseline.py` 在合同基线上尚不存在，由战前门禁端在本合同之后创建并锁定为基准提交；因此 G01 在基线上必红。
  - 全量检索 `tests/test_gate_*_baseline.py`：没有任何既有门禁钉住 `instruction.ts`、`instruction-quizs.ts`、`events.ts`、`run-quizs.ts`、`collect.ts` 的内部行为；对 `adjudicator.ts` 的既有静态断言有 `test_gate_t113_baseline.py`（存在 `"fanout_waivers"` 与 `err.includes('/fanout_waivers')`）、`test_gate_t115_baseline.py`（`AUDITOR_REVIEW_ARRAY_KEYS`、`ALLOWED_AUDITOR_REVIEW_KEYS` 且定义中不含 `review_schema_v2`）、`test_gate_t117_baseline.py`（`'equivalence_rulings'` 至少 1 次）、`test_gate_t120_baseline.py`（`AUDITOR_REVIEW_ARRAY_KEYS` 含 `"jev_advisory_rebuttals"`）。
  - 过渡断言与前端用例：`tests/test_gate_t012_baseline.py` 存在 `test_transitional_*`；`desktop/web/tests/page-app.test.tsx:91` 的 `describe('写入口个数（过渡）'`（角色页 6 / 运行时页 0 / 总览 0）与 `desktop/web/tests/readonly2-app.test.tsx:106` 的 `describe('夹具下的写入口（过渡）'`（凭据 2 / 日志 0 / 插件 0 / 历史 0）在最终基线均存在；两处均不在 Scope 内，本片不修改、不推翻、无需退役。
  - `ts/packages/contracts/test/` 只有 `fixtures/trace-fs.mjs`、`mutation-specs.test.ts`、`schemas.test.ts`、`schemas.ts`、`source-hygiene.test.ts`、`status-inputs.test.ts`、`workspace.test.ts`；不存在 `events.contract.test.ts`、`instruction-quizs.contract.test.ts`、`run-quizs.contract.test.ts`、`collect.contract.test.ts`、`readonly.contract.test.ts`、`secret-config.contract.test.ts`、`run.contract.test.ts` 等历史文件。涉及本片源码的活跃变异清单 `events-b6-report.ts.json`、`events-b6-summarize.ts.json`、`status-effort.ts.json`、`hub-landed-ff.ts.json`、`run-c3a.ts.json`、`secret-config-c2.ts.json`、`hub-r235-instr.ts.json` 的 `command` 仍指向这些不存在的测试文件；`mutation-specs.test.ts` 只核对 `mutations[].old` 原文在目标文件中的出现次数，不核 `command` 的测试文件是否存在。本片不修改清单、不运行这些历史变异命令，执行报告如实记录该事实。
  - 既有可执行基线事实：`ts/packages/dispatcher/test/` 现有 4 份测试、`ts/packages/hub/test/` 现有 20 个文件、`ts/packages/contracts/test/` 3 份点名测试、`ts/tests/broker/` 现有 8 个文件；`ts/tests/broker` 与 `ts/packages/hub/test` 中没有任何用例写出 `draft/executor-report.json` 后以 executor `DELIVERED` 交差，本片新增的 Broker 校验收不到它们影响。

## Scope
- allowed_modified_files:
  - ts/packages/dispatcher/src/instruction.ts
  - ts/packages/dispatcher/src/instruction-quizs.ts
  - ts/packages/dispatcher/src/events.ts
  - ts/packages/dispatcher/src/run-quizs.ts
  - ts/packages/dispatcher/src/collect.ts
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/dispatcher/test/dod-evidence-report-salvage.test.ts
- allowed_new_files:
  - ts/packages/dispatcher/test/dod-evidence-report-salvage.test.ts
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t121_*.py, ts/packages/hub/**, scripts/hub/**, ts/mutations/**, desktop/**, ts/packages/contracts/**
- dependency_changes: forbidden（不得改动 `ts/package.json`、`ts/bun.lock` 或任何依赖清单/锁文件）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 1. 执行说明模板瘦身（`instruction.ts` 与 `instruction-quizs.ts`）

- `instruction.ts` 的 `TEMPLATE` 必须保持以下 5 个报告行首前缀各**恰好出现 1 行**（按 `TEMPLATE.split(LF)` 后整行 `startsWith` 判断，与 `quizsInstructionTemplate()` 的判定一致）：
  1. `## 最后一条消息必须是执行报告`
  2. `只输出一份报告：`
  3. `然后给出一个 JSON 代码块`
  4. `` `interpretations` 列出 ``
  5. `  "executor_status": `
- 第 11 条前缀 `11. plan.md 末尾有内核追加的 Rework 一节（` 必须逐字保留且恰好 1 行（活跃锚点 `hub-r235-instr.ts.json` I01）。
- `QUIZS_INSTRUCTION_EDITS` 的其余 5 个键（`你是本任务的 Pi 执行器。`、`- 单轮时限：`、`4. {commit_rule}`、`5. `、`8. `）及 `## 最后一条消息必须是执行报告` 键的替换文案保持原样；` `interpretations` 列出 ` 键的替换文案也保持原样。
- `只输出一份报告：` 这一行改为逐字：
  `只输出一份报告：先用不超过 5 行中文要点简述关键取舍、阻塞原因或遗留问题（无需重抄改动文件清单与大段命令输出，调度器会自动从客观证据回填 task_id、plan_version、attempt_id、changed_files、self_checks）；`
- `然后给出一个 JSON 代码块` 这一行改为逐字：
  `然后给出一个 JSON 代码块，按合同每条 DoD（{dod_ids}）填写 dod_evidence_map 证据映射表（最终验收由验收端独立完成）。`
- `` `interpretations` 列出 `` 这一行逐字保持现有文本不变。
- `TEMPLATE` 的 JSON 示例改为下列逐字内容（`  "executor_status": ` 前缀行保留；不再出现 `"task_id":`、`"plan_version":`、`"attempt_id":`、`"changed_files":`、`"self_checks":`、`"dod":` 这些旧示例行）：

  ```json
  {
    "executor_status": "completed | blocked | partial",
    "dod_evidence_map": {
      "D01": {
        "status": "done | not_done | blocked",
        "impl_location": "相对路径:起始行-结束行#符号名（纯删文件填 deleted:相对路径，二进制填 binary:相对路径，元数据类填 SCOPE_OR_REVIEW）",
        "test_name": "测试文件相对路径::覆盖该项的测试名称（元数据类填 SCOPE_OR_REVIEW）",
        "check_ids": ["V01"],
        "local_result": "本地运行结果摘要（如 exit=0, 6 passed；未完成写具体原因）"
      }
    },
    "contract_conflicts": [],
    "interpretations": []
  }
  ```
- JSON 示例块之后追加一行：`` `task_id`、`plan_version`、`attempt_id`、`changed_files`、`self_checks` 由调度器自动回填，可省略；`unresolved_questions`、`limitations`、`gate_disputes` 为空时也可省略。``
- 新增/改写的任何模板行不得以 `QUIZS_INSTRUCTION_EDITS` 的任意前缀开头（避免前缀命中次数变成 0 或 ≥2）。
- `instruction-quizs.ts`：
  - `'  "executor_status": '` 的替换数组从 `[null, '  "summary": "中文叙述：…",']` 改为 `[null]`，彻底移除 JSON 示例中的 `"summary"` 字段行。
  - `只输出一份报告：` 的替换文案改为：指示执行端用 `fs_write` 把结构化报告直接写入 `draft/executor-report.json`（按 `dod_evidence_map` 结构），`draft/report.md` 写不超过 5 行中文要点或在末尾附 JSON 代码块，写 `draft/state.md` 后调用 `mail_send` 交差。替换后的整行必须包含 `draft/executor-report.json`、`dod_evidence_map`、`draft/report.md`、`draft/state.md`、`mail_send`。
  - `然后给出一个 JSON 代码块` 的替换文案改为：按合同 DoD（`{dod_ids}`）填写 `dod_evidence_map`，优先直接写 `draft/executor-report.json`（直接文件是最后一个 JSON 块、优先于 `draft/report.md` 内旧块）。替换后的整行必须包含 `dod_evidence_map`、`draft/executor-report.json`、`draft/report.md`。
  - 其余 `QUIZS_INSTRUCTION_EDITS` 条目与 `QUIZS_EXEC_COMMAND_DENIALS`、`QUIZS_EXEC_RAW_OUTPUT_BYTES`、`QUIZS_EXEC_FORMAT_RECOVERIES`、`QUIZS_SYSTEM_PREAMBLE`、`renderQuizsInstruction`、`quizsSelfCheckLine`、`quizsInstallCheck`、`quizsSelfCheck`、`quizsSystemMd` 的行为和文本一字不改；模块导入期 `quizsInstructionTemplate()` 必须零异常通过。
- 渲染结果：`renderInstruction(...)` 输出包含 `dod_evidence_map` 与自动回填说明；`renderQuizsInstruction(...)` 输出包含 `dod_evidence_map` 与 `draft/executor-report.json`，且不包含 `  "summary": ` 或 `"summary": "中文叙述` 行。

### 2. 缺闭合围栏零幻觉抢救纯函数（PS-1，`events.ts`）

新增导出函数，签名必须与 PS-1 逐字一致：`export function salvageUnclosedJsonFenceBlock(text: string): string | null`。行为：

- 取 `text` 中**最后一个** `"```json"`（`lastIndexOf`）；之后到第一个 `\n` 之间只允许空格（0x20）与制表符（0x09）；无 `\n` 或出现其他字符（含 `\r`）返回 `null`。
- `tail = text.slice(nlIndex + 1)`；跳过 `tail` 开头的空白字符（空格、`\t`、`\r`、`\n`）后，首个非空白字符必须是 `{`，否则返回 `null`。
- 从该 `{` 起做严格字符串/转义感知的花括号扫描：维护 `depth`、`inString`、`escaped`；字符串内遇到 `\` 时下一个字符被转义（`\"`、`\\` 等不结束字符串、不计花括号）；字符串外的 `{` 使 `depth += 1`、`}` 使 `depth -= 1`；字符串内的花括号不计深度。
- 扫描到 `depth === 0` 时记录 `endIdx` 并停止；到文本末尾 `depth` 从未归零（或仍停留在字符串内）立即返回 `null`——**绝不补 `}` 或任何字符**。
- 对象闭合后取 `suffix = tail.slice(endIdx + 1)`：从 `suffix` 中去掉所有空白字符（空格、`\t`、`\r`、`\n`）后，剩余字符串必须是 `""`、`` "`" `` 或 `` "``" ``（即只允许空白与末尾被截断的 1~2 个反引号）；含其他任何字符、或反引号达到 3 个及以上，返回 `null`。
- 成功时返回 `tail.slice(startBraceIdx, endIdx + 1)`：它必须是原文从首个 `{` 到匹配 `}` 的连续子串，不增删任何字符、不做转义或解析改写。

### 3. `extractReport` 接入与 `interpretations` 补缺（`events.ts`）

- 保持 `writeText(path.join(runDir, "executor-report.md"), finalText.endsWith(NL) ? finalText : finalText + NL, false)` 与 `jsonBlocks` 的 R01 行逐字不变；`reviewHints` 的 R03 行逐字不变。
- `const blocks = jsonBlocks(finalText);`
  - 当 `blocks.length > 0`：照旧取最后一块、`loads`、处理 `PyJsonError`（`RecursionError` 抛出，其余返回 `json_invalid`），**不调用** `salvageUnclosedJsonFenceBlock`。
  - 当 `blocks.length === 0`：仅在此分支尝试 `salvageUnclosedJsonFenceBlock(finalText)`：
    - 返回 `null` → 照旧返回 `{status: "no_json", path: "executor-report.md"}`，不写 `executor-report.json`。
    - 非 `null` → 用 `loads(salvaged)` 解析；`PyJsonError`（`kind !== "RecursionError"`）视为抢救失败、不写盘、返回 `{status: "no_json", path: "executor-report.md"}`；`RecursionError` 照旧抛出。解析成功时仅当值满足以下全部条件才算抢救成功：`instanceof Map`；`typeof fields.get("executor_status") === "string"`；且 `fields.get("dod_evidence_map") instanceof Map` 或 `Array.isArray(fields.get("dod_evidence_map"))` 或 `Array.isArray(fields.get("dod"))`。不满足任一条件同样按 `no_json` 返回、不写盘。
- 写盘与 `interpretations` 补缺（正常块路径与抢救成功路径共用同一逻辑）：
  - **先** `const fields = dictOr(data);` 再写盘。
  - 若 (`fields.get("dod_evidence_map") instanceof Map || Array.isArray(fields.get("dod_evidence_map"))`) 且 `!fields.has("interpretations")`：在 `writeJson(path.join(runDir, "executor-report.json"), data)` **之前**，当 `data instanceof Map` 时 `data.set("interpretations", [])`，并 `fields.set("interpretations", [])`。若 `interpretations` 键已存在（哪怕值不是数组）则不补、不改写，`interpretations_missing` 照旧按值是否为数组判定。
  - 不含 `dod_evidence_map` 的旧报告（例如旧 `dod` 报告）行为一字不变：不插入 `interpretations`，缺失或非数组时 `interpretations_missing: true`。
- 返回字典：正常块路径与现状一致（`status: "json_ok"`、`executor_status`、`path: "executor-report.json"`、`contract_conflicts`/`unresolved_questions`/`interpretations` 的 `bigint` 计数、以及按条件出现的 `interpretations_missing`）；**正常闭合块路径不得出现 `fence_salvaged` 键**。抢救成功路径在上述键之外追加 `["fence_salvaged", true]`（键顺序追加在末尾），`status` 为 `"json_ok"`，从而 hub 的 `cutOff(runDir)`（只看 `final_stop_reason === "length"` 且 report-status 非 `json_ok`）自动为 `false`。

### 4. Quizs 尾块兜底（PS-3，`run-quizs.ts`）

- 新增导出函数，签名与 PS-3 逐字一致：`export function appendDirectExecutorReportBlock(reportText: string, rawJson: string | null): string`。
  - `rawJson === null` 或 `rawJson.trim() === ""` → 原样返回 `reportText`。
  - 用 `loads(rawJson)` 解析；任何解析异常（含 `PyJsonError` 与 `RecursionError`）或解析结果不是 `Map`（数组、`null`、标量）→ 原样返回 `reportText`，**绝不抛出**。
  - 解析为 `Map` 时构造 `block = "```json\n" + rawJson.trim() + "\n```\n"`；若 `reportText.trim() === ""` 返回 `block`，否则返回 `reportText + "\n\n" + block`。这使直接文件内容成为文本中最后一个完整 `json` 代码块。
- `runQuizs` 调用点：读取 `draftReportText` 之后，从 `path.join(launchPrep.draftDir, "executor-report.json")` 读取直接报告原文（文件不存在或读取失败用 `null`，不得让读取异常变成 `spawn_error`），把 `runInfo.set("broker_final_text", draftReportText)` 改为 `runInfo.set("broker_final_text", appendDirectExecutorReportBlock(draftReportText, directRaw))`。若 `draft/report.md` 为空但直接文件合法，`broker_final_text` 为该 JSON 代码块，`extractReport` 100% 命中；若 `report.md` 里有旧 JSON 块，直接文件追加在最后，`extractReport` 取最后一块，直接文件优先于 `report.md` 旧块；坏 JSON、空文件或非对象直接文件不拼入、不改动 `draftReportText`。

### 5. Broker 同回合语法早拦（`adjudicator.ts`）

- 仅在 `validateTerminalDeliverables` 中新增一个校验块，位置在既有 `if (ctx.manifest.role === 'executor' && args.candidate_manifest_sha256 === null) return …;` 之后、auditor `review.json` 校验与角色 Schema 校验之前；不改动其它校验、错误文本、事件名、终结事务与返回结构。
- 触发条件严格为 `ctx.manifest.role === 'executor' && args.disposition === 'DELIVERED'`。
- 用现有 `readDraft('executor-report.json')` 读取：`null`（文件不存在）直接放行，100% 兼容旧路径。
- 读到内容时，以下任一情形返回可恢复错误，错误消息逐字为 `draft/executor-report.json must be a valid JSON object`：
  - `raw.trim().length === 0`；
  - `parseJson(raw)` 抛出异常；
  - 解析结果为 `null`、数组或非对象（`typeof parsed !== 'object' || Array.isArray(parsed)`）；
  - 解析结果为对象且含自有属性 `dod_evidence_map`，但该值 `null`、数组或非对象（`typeof map !== 'object' || map === null || Array.isArray(map)`）。注意：Broker 侧数组 `dod_evidence_map` 也拒收；`dod_evidence_map` 键缺失不报错。
- 不要求 `dod_evidence_map` 必须存在，不校验 DoD 内部结构，不读 `draft/report.md`，不校验旧 `dod` 字段。
- 失败走既有 `VALIDATION_REJECTED` 路径：`retryable: true`、追加 `tool.mail_send.rejected` 事件、不写 terminal outbox、不出 receipt、attempt 保持 `RUNNING`；执行端可在同一回合修好 `draft/executor-report.json` 后再次 `mail_send` 成功终结。其他角色或其他 disposition（例如 executor `QUESTION`/`BLOCKED`/`HANDOFF`）即使 `draft/executor-report.json` 损坏也不被这个校验拦截。

### 6. `collect` 客观字段回填（PS-2，`collect.ts`）

- 新增导出函数，签名与 PS-2 逐字一致：`export function hydrateExecutorReportWithScope(runDir: string, meta: PyValue, scope: PyValue, events: PyDict): void`。
- 读取：用 `readJsonOr(path.join(runDir, "executor-report.json"), null)`；结果不是 `Map`（文件缺失、坏 JSON、非 UTF-8、数组、标量、`null`）直接返回，不创建、不覆盖、不删除原文件。
- 全部字典必须用 `new Map<string, PyValue>(...)` 构造；数组用 `PyValue[]`；字段值原样搬运（`plan_version` 保持 `meta` 里的 `bigint`，绝不写 JS `number` 或普通对象 `{}`）。
- 客观字段回填（仅回填，显式合法值不覆盖，错误类型不静默替换）：
  - 空值判定：`task_id`、`plan_version`、`attempt_id` 在缺键、值为 `null`、或值为空/纯空白字符串时算空；`changed_files`、`self_checks` 在缺键、值为 `null`、或值为空数组 `[]` 时算空；值存在但类型错误（例如字符串字段是数字/对象、数组字段是字符串/对象/数字）时保持原值不动、不回填、不抛错。
  - `task_id`：空时取 `pyGet(meta, "task_id")`，非 `null` 才写入。
  - `plan_version`：空时取 `pyGet(meta, "plan_version")`，非 `null` 才写入并保持其 `bigint` 类型。
  - `attempt_id`：空时取 `pyGet(meta, "attempt_id")`；为 `null` 时用 `path.basename(runDir)` 字符串回填。
  - `changed_files`：空时从 `scope` 取 `pyGet(scope, "files", [])`；`files` 不是数组时写 `[]`；是数组时按顺序取每项为 `Map` 且 `path` 为字符串的值组成字符串数组（跳过非 Map 与非字符串 `path`），写回（即使结果为空数组也写 `[]`）。
  - `self_checks`：空时从 `events.get("shell_commands")` 取末尾最多 10 条：`shell_commands` 为数组时 `slice(-10)` 后只保留字符串元素（顺序不变），否则写 `[]`。缺省回填形状是**字符串数组**；不从 Quizs digest 伪造退出码或对象，不新增 `{id, command, reported_exit_code, summary}` 结构。
  - `contract_conflicts`、`interpretations`、`unresolved_questions`、`limitations`：缺键或值为 `null` 时写 `[]`；已是数组（含空数组与非空数组）或非数组错误类型时保持不动。
- 只写 `executor-report.json`；不修改 `report-status.json`、`executor-report.md`、`scope.json`、`events-summary.json`，不读 `checks.json`。
- 在 `collect()` 中的调用点：在 `try` 块内 `writeJson(path.join(runDir, "scope.json"), scope, true);` 的**下一行**调用 `hydrateExecutorReportWithScope(runDir, meta, scope, events);`（在 `decideReportScreen` 之前）；不改动原有候选、diff、范围判定、异常捕获与状态判定逻辑，不改动 `collect.ts` 的四条活跃锚点行（见第 9 节）。

### 7. `dod_evidence_map ↔ dod[]` 双向归一化（PS-2，`collect.ts`）

以下逻辑在 `hydrateExecutorReportWithScope` 内、客观字段回填之后执行；所有写入 report 的条目、列表项都必须是 `Map` / `PyValue[]`，已有键的顺序保持不变，新键按固定顺序追加。**map 为权威证据源**：

- **map 形态识别与数组折算**：
  - `rawMap = report.get("dod_evidence_map")`。
  - `rawMap instanceof Map` → 作为 `map`。
  - `Array.isArray(rawMap)` → 按数组顺序折算：仅接受元素为 `Map`、其 `dod_id` 为字符串且 `trim()` 后非空；键用 `trim()` 后的字符串；同一 `dod_id` 重复时只保留**首次出现**，后续重复元素丢弃且不覆盖已有条目；缺 `dod_id`、`dod_id` 非字符串、`dod_id` 空白串的元素丢弃，不伪造键。折算后的条目是原元素浅拷贝/原 `Map` 本身（保留全部原有键，含 `dod_id` 与额外键如 `files`）。若折算后合法条目数 > 0，则 `report.set("dod_evidence_map", converted)` 并把 `map = converted`；若合法条目为 0（整份数组无法折算），**保留原数组不改**（`map = null`），不派生 `dod[]`。
  - 其它形态（缺键、`null`、标量、对象以外的值）：`map = null`，原值保持不动。
- **map 条目规范化**（`map !== null` 时对每个 `[dodId, entry]` 按 Map 迭代顺序处理；`entry` 不是 `Map` 时保留原值、不派生 `dod[]` 条目）：
  - `status`：缺键、`null`、非字符串、或 `trim()` 后为空 → 写 `"not_done"`；合法字符串保留原样。
  - `impl_location`、`test_name`、`local_result`：缺键或 `null` → 写 `""`；字符串（含空串）原样保留；非字符串且非 `null` 的错误类型原样保留、不替换、不抛错。
  - `check_ids`：缺键或 `null` → 写 `[]`；数组 → 过滤掉非字符串元素后按原顺序写回（全为字符串时等价原值）；非数组且非 `null` 的错误类型原样保留、不替换。
  - 保留条目上的所有额外键（尤其 `files`）；不删除任何已有键。
- **正向派生 `dod[]`**（仅当 `dod` 缺键、值为 `null`、或值为空数组 `[]` 时触发；`dod` 为非空数组或非数组错误类型时保持原值不动）：
  - 按 `map` 键顺序、仅对 `entry instanceof Map` 的条目派生一项 `new Map`，键顺序固定为：`id`（map 键字符串）、`status`、`impl_location`、`test_name`、`check_ids`、`local_result`、`note`。其中有效值按：`status` 取规范化后的 status 字符串；`impl_location`/`test_name`/`local_result` 非字符串时按 `""`；`check_ids` 非数组或含非字符串时按过滤后的字符串数组。
  - `note` 为单行摘要，逐字格式：`[checks:<check_ids 用英文逗号连接的字符串，空时写 - >] impl=<impl_location，空时写 - > | test=<test_name，空时写 - > | <local_result，空时写 - >`。即：`check_ids = []` 时开头是 `[checks:-]`，非空时如 `[checks:V01,V02]`；整条示例：`[checks:V01] impl=ts/foo.ts:12-20#fn | test=ts/foo.test.ts::case | exit=0, 4 passed`。生成 `note` 时把各分量中的 `\r` 与 `\n` 各替换为一个空格（只影响 `note`，不改 map 字段）。
  - 把派生列表写回 `report.set("dod", derivedDodList)`（即使 `map` 没有合法 Map 条目也写 `[]`）。
- **冲突规则（map 与非空旧 `dod` 同时存在）**：`map` 为权威证据源并保留；**不静默覆盖、不改写非空 `dod` 数组**；两者都原样留在报告里（`dod` 不参与派生、不追加条目、不删除条目，也不因与 map 不一致而伪造冲突字段或抛错）。map 条目仍按上述规则规范化。
- **旧结构化 `dod` 反向汇总**（仅当 `map === null` 且 `dod_evidence_map` 键缺失或值为 `null` 且 `dod` 是数组时尝试）：
  - 只对同时满足以下条件的 `dod` 元素折算：元素是 `Map`；`id` 是字符串且 `trim()` 后非空；至少携带 `impl_location`、`test_name`、`check_ids`、`local_result` 四个键之一且该键值不为 `null`。任何元素都不满足 → **不创建 `dod_evidence_map` 键**（传统三字段 `{id, status, note}` 报告完全不生成 map）。
  - 有合格元素时：按 `dod` 顺序以 `trim()` 后的 `id` 为键构建 `PyDict`；同一 `id` 重复时首次出现保留、后续重复不覆盖已有证据；非字符串/空白 `id` 与不合格元素跳过、不伪造条目。条目值为原 `dod` 元素 `Map` 的浅拷贝（保留 `id`、`note`、`status`、`files` 等全部原有键），再按本节“map 条目规范化”补缺省；最后 `report.set("dod_evidence_map", derivedMap)`。`dod` 数组本身保持原样不动。
- 归一化完成后，对读到的 report 一律 `writeJson(path.join(runDir, "executor-report.json"), report)` 写回（幂等；重复调用不改变结果）。

### 8. 决策筛查透传（`collect.ts:decideReportScreen`）

- 保持既有 `executor_report` 字典五个键（`text`、`executor_status`、`contract_conflicts`、`unresolved_questions`、`interpretations`）及其顺序与取值不变。
- 当 `report.get("dod_evidence_map") instanceof Map` 时，在该字典末尾追加 `["dod_evidence_map", report.get("dod_evidence_map")]`；否则不添加该键（旧报告不多出虚假字段）。传入 `session.ask` 的 `state` 必须是上述 `PyDict` 结构，`dod_evidence_map` 必须是 `Map`。

### 9. 兼容性与不变式

- 不得新增 PS-1、PS-2、PS-3 之外的任何导出符号（`export`）；三个新导出签名必须与 PS-1..PS-3 逐字一致。不得删除或改名任何既有导出。
- `ts/mutations` 活跃锚点逐字保留：`events-b6-report.ts.json` 的 `for (let newline = spaceEnd - 1; newline >= head; newline -= 1) {`、`finalText.endsWith(NL) ? finalText : finalText + NL`、`data.length >= HINT_LIMIT]`；`events-b6-summarize.ts.json` U01–U18 的 `old` 原文与 `status-effort.ts.json` T04–T06 的 `thinkingLevels` 行；`hub-r235-instr.ts.json` 的 `11. plan.md 末尾有内核追加的 Rework 一节（`；`hub-landed-ff.ts.json` T01–T03 三行；`run-c3a.ts.json` 的 `if (newMode === "120000") {`；`secret-config-c2.ts.json` 的 `attemptProtectedPaths(repoConfig(repo), meta)`。改完后 `bun test packages/contracts/test/mutation-specs.test.ts`（V04）必须绿。
- `adjudicator.ts` 既有门禁锚点保留：`AUDITOR_REVIEW_ARRAY_KEYS` 与 `ALLOWED_AUDITOR_REVIEW_KEYS` 定义（后者定义中不得出现 `review_schema_v2`，前者保留 `"jev_advisory_rebuttals"` 与 `'equivalence_rulings'` 等全部既有键）；`contract-meta.json` 白名单含 `'fanout_waivers'`、`'downstream_notes'` 与 `err.includes('/fanout_waivers')` 等既有错误归因文本；`stop.json`、`review.json`、`gate-pre.json`、`gate-post.json` 校验与错误消息一字不改。
- `instruction.ts` 与 `instruction-quizs.ts` 的既有导出、常量与模板第 1–11 条规则除本片指定的报告节改动外一字不改；`TEMPLATE` 中五个报告前缀各恰好 1 行、第 11 条前缀恰好 1 行。
- `events.ts`：除新增 PS-1、修改 `extractReport` 外，`summarizeEvents`、`reviewHints`、`jsonBlocks`、`parseLine` 等既有函数与常量一字不改；R02 行只保持原样。
- `run-quizs.ts`：除新增 PS-3 与读取 `draft/executor-report.json` 并在 `broker_final_text` 处调用外，其余运行逻辑、`quizsReadiness`、`quizsTimeLimit`、`quizsDeadlineSeconds` 等既有导出与行为不变。
- `collect.ts`：除新增 PS-2、在 `scope.json` 写盘后调用一次、以及在 `decideReportScreen` 的 `executor_report` 字典追加可选 `dod_evidence_map` 外，其余逻辑与四条活跃锚点原文不变。
- 既有测试不推翻：`ts/packages/dispatcher/test/broker-summary.test.ts` 等 4 份既有测试不改且保持通过；`ts/packages/hub/test/` 不改；`ts/packages/contracts/test/` 点名三份不改；`ts/tests/broker/` 不改；`tests/test_gate_t112_baseline.py` 与本片六个文件无断言交集，保持原样通过。
- 前端两处（过渡）用例与 `tests/test_gate_t012_baseline.py` 的过渡断言不在 Scope，一条不推翻、不改名、不退役。
- 历史变异清单引用缺失测试文件属既有基线事实：本片不改 `ts/mutations/**`、不补建缺失测试文件、不改 `ts/packages/contracts/test/**`；执行报告中如实记录（例如写进 `limitations` 或 `verification`），不得用改清单或改测试掩盖。

### 10. 新增测试文件要求（`ts/packages/dispatcher/test/dod-evidence-report-salvage.test.ts`）

测试测真实实现，不复制业务逻辑，不 mock 掉被测算子（`salvageUnclosedJsonFenceBlock`、`extractReport`、`appendDirectExecutorReportBlock`、`hydrateExecutorReportWithScope`、`BrokerAdjudicator`、`collect`）；仅允许在临时目录/临时 git 仓库与决策会话 `sessions` 边界使用替身。必须覆盖以下全部组：

1. **模板导入与渲染**：导入 `instruction.ts` 与 `instruction-quizs.ts` 不抛错；`TEMPLATE` 的 5 个报告前缀各恰好 1 行、第 11 条 Rework 前缀 1 行；用真实夹具调用 `renderInstruction(...)` 与 `renderQuizsInstruction(...)`（形状参考 `broker-summary.test.ts` 的 meta/contract/executor）零异常；Pi 输出含 `dod_evidence_map`；Quizs 输出含 `dod_evidence_map` 与 `draft/executor-report.json`；Quizs 输出不含 `"summary":` 行；`QUIZS_INSTRUCTION_EDITS.get('  "executor_status": ')` 为 `[null]`。
2. **PS-1 纯函数正反例**：完整对象仅缺闭合围栏（允许 0/1/2 个反引号与空白）返回对象原文；嵌套对象、字符串内的 `{`/`}`、`\"`、`\\` 转义不误判深度；缺 `}`、闭合后跟正文杂字、闭合后 3 个反引号、围栏头后含非空白字符、tail 不以 `{` 开头、无换行均返回 `null`。
3. **`extractReport` 抢救与兼容**：仅缺闭合围栏的 slim `dod_evidence_map` 报告 → `status: "json_ok"`、`fence_salvaged: true`、`executor-report.json` 写入且 `interpretations: []` 已补、返回字典无 `interpretations_missing`；对象本身缺 `}`、闭合后杂文、花括号平衡但 JSON 语法坏、缺 `executor_status` 或缺 map/dod 的抢救对象 → `status: "no_json"` 且不写 `executor-report.json`；正文已有更早完整 JSON 块 + 末尾残缺围栏 → 取更早完整块，不进入抢救、无 `fence_salvaged`；正常闭合围栏的 slim 报告 → `json_ok`、无 `fence_salvaged`、`interpretations: []` 已补；无 map 的旧 `{executor_status, dod}` 报告 → 保持 `interpretations_missing: true` 且不插入 `interpretations`。
4. **PS-3 直接文件尾块**：空/空白 `reportText` + 合法对象 JSON → 返回最后一个 `json` 块且能直接被 `extractReport` 解析为 `json_ok`；非空 `reportText`（含已有旧 JSON 块）→ 直接文件块在最后，`extractReport` 取到的是直接文件内容而非旧块（直接文件优先）；直接文件为坏 JSON、`""`、`[]`、`null`、标量、`null` 入参 → 原样返回 `reportText` 且不抛出。
5. **Broker 早拦（真实 `ControlDb + BrokerAdjudicator + handleRpc` 最小夹具，参考 EX-4，不依赖 native 二进制）**：executor `DELIVERED` 未写 `draft/executor-report.json`（且 `candidate_manifest_sha256` 非空）→ 放行并终结；合法对象（含带合法 map 的对象）→ 放行；坏语法、空/空白、数组、`null`、数字、`dod_evidence_map` 为数组/`null`/字符串 → `ok === false`、`code === "VALIDATION_REJECTED"`、`retryable === true`、`error.message === "draft/executor-report.json must be a valid JSON object"`、attempt 状态仍为 `RUNNING`、无 terminal outbox 行；同一 attempt 把文件改合法后再次 `mail_send` 成功终结；executor 非 `DELIVERED`（如 `QUESTION`）写出损坏文件不被该检查拒绝。
6. **PS-2 客观字段回填**：瘦身报告（仅 `executor_status` + `dod_evidence_map`）在临时 `runDir` 经 `hydrateExecutorReportWithScope` 后：`task_id` 来自 meta、`plan_version` 写回后为 `bigint`（`readJsonOr` 读回 `typeof === "bigint"`）、`attempt_id` 缺失时回退 `path.basename(runDir)`、`changed_files` 来自 `scope.files[].path` 顺序列表、`self_checks` 为 `shell_commands` 末尾最多 10 条字符串（12 条输入取后 10 条，非字符串被过滤）、四个缺省数组字段补 `[]`、map 条目补缺省并派生 `dod[]`（顺序与 7 键）；显式合法值（`task_id`、`plan_version` 整数、`attempt_id`、非空 `changed_files`、旧对象形状 `self_checks`、非空 `interpretations`、非空 `dod`）不被覆盖；错误类型（字符串字段是数字、数组字段是字符串/对象）保持原值不被替换且不抛错；缺失/坏 JSON/数组/`null` 报告文件不被创建或改写。
7. **map ↔ dod 同步**：数组 map 折算（合法项折算为键序 Map、重复 `dod_id` 首次保留、缺/非字符串/空白 `dod_id` 丢弃且不伪造、非合法项不改写原数组、`check_ids` 混合数组过滤非字符串、额外键 `files` 保留）；`dod` 缺键/`null`/`[]` 时由 map 派生 7 键条目与逐字 `note` 格式（空分量写 `-`、多行字符替换为空格）；`dod` 非空（含与 map 冲突的旧证据）时 `dod` 原样不动、map 仍保留（冲突规则）；旧结构化 `dod` 反向生成 map（仅合格元素、重复 `id` 首次保留、非法 `id` 跳过、`dod` 不动）；仅三字段 `{id, status, note}` 的旧报告不生成 `dod_evidence_map` 键且 `dod` 原样保留。
8. **真实 `collect()` 集成**：照 EX-2 在临时 git 仓库 + worktree 上调用真实 `collect(...)`，决策会话 `sessions` 传最小真实回传替身以捕获 `session.ask` 收到的 `state`（至少含 `batteries: new Map([["report-screen", …]])` 与 `ask` 返回 `new Map()`；其他字段按 `DecisionSession` 接口补全），`summary` 传 `{ reportScreen: () => null }`：a) `broker_final_text` 为末尾缺闭合围栏的 slim `dod_evidence_map` 报告、`broker_summary.shell_commands` 给 12 条字符串、worktree 有真实改动 → 返回 `NEEDS_REVIEW`，`report-status.json` 为 `status: "json_ok"`、`fence_salvaged: true`、无 `interpretations_missing`，`executor-report.json` 的 `plan_version` 读回为 `bigint`、`changed_files` 与 `scope.json` 的 `files[].path` 一致、`self_checks` 为末 10 条、派生 `dod[]` 存在，且捕获的 `state.executor_report.dod_evidence_map` 是 `Map` 且含 `D01`（证明 hydrate 在 `decideReportScreen` 之前完成）；b) 直接写三字段旧 `dod` 报告且 `broker_final_text` 为空 → `collect` 仍返回 `NEEDS_REVIEW`，报告被回填客观字段但 `dod_evidence_map` 键不存在、`dod` 元素保持 `{id, status, note}` 原样，`report-status.json` 保持 `missing`。

## Steps
1. 读取 Repository facts 中列出的六个源码文件、既有测试夹具与相关门禁文件，确认签名与锚点原文与上述一致；不一致就停止并报告。
2. 改 `instruction.ts`（报告节与 JSON 示例、`TEMPLATE` 五个前缀与第 11 条前缀计数）与 `instruction-quizs.ts`（移除 `"summary"`、更新两处替换文案、保持导入期自检），立即用最小脚本或临时测试验证导入与两套渲染。
3. 在 `events.ts` 实现 PS-1，并接入 `extractReport`（仅 `!blocks.length` 分支、抢救成功校验、`interpretations` 补缺、`fence_salvaged`），保持 R01/R02/R03 原文。
4. 在 `run-quizs.ts` 实现 PS-3 并在 `runQuizs` 读取 `draft/executor-report.json`、组装 `broker_final_text`。
5. 在 `adjudicator.ts` 的 `validateTerminalDeliverables` 中按第 5 节位置与消息加入 executor `DELIVERED` 校验块。
6. 在 `collect.ts` 实现 PS-2、在 `scope.json` 写盘后一行调用、在 `decideReportScreen` 追加 `dod_evidence_map` 透传；逐条核对四条活跃锚点与既有行为。
7. 新建 `ts/packages/dispatcher/test/dod-evidence-report-salvage.test.ts`，按第 10 节 8 组覆盖，先单跑该文件（V06）再跑全量。
8. 运行 Validation commands 的 V01–V06 并记录命令、退出码与输出摘要（G01 由验收端在固定候选上运行；若环境可见该门禁文件也可自检，但不得修改它）。
9. 写执行报告：把结构化报告写到 `draft/executor-report.json`（`executor_status` + 按 `D01..D10` 索引的 `dod_evidence_map`，不手抄客观字段；`interpretations` 可给空数组），`draft/report.md` 写不超过 5 行要点（或附同一 JSON 块），`draft/state.md` 写断点；在报告里如实记录历史变异清单缺失测试文件与 T112 存在等基线事实。
10. 调用 `mail_send`（`disposition="DELIVERED"`，既有 executor 要求 `candidate_manifest_sha256` 非空照常填写），交差后结束回合。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t121_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：300s · 期望退出码：0
- V02（必要）：`bun test packages/dispatcher/test` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V03（必要）：`bun test packages/hub/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V04（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：300s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V05（必要）：`bun test --max-concurrency 4 tests/broker` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V06（必要）：`bun test packages/dispatcher/test/dod-evidence-report-salvage.test.ts` · cwd：ts · 超时：300s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`

说明：G01 指向的 `tests/test_gate_t121_baseline.py` 由战前门禁端在本合同之后创建并锁定为基准提交，合同基线上尚不存在（因此 G01 在基线必红）；本任务为 L2 + `contract_checks` 战后校验模式，不包含旧 Python 门禁回归检查 R01；V01–V06 覆盖任务书五条回归命令与新测试单跑。S01 为 `check --fresh` 干净副本准备 TS 依赖；不得改 `ts/package.json` 或 `ts/bun.lock`。

## Definition of done
- D01：`instruction.ts` 的 `TEMPLATE` 五个报告行首前缀各恰好 1 行、第 11 条 Rework 前缀 1 行；报告指引压缩为不超过 5 行中文要点并改为按 DoD 填 `dod_evidence_map`（含 `status`/`impl_location`/`test_name`/`check_ids`/`local_result` 与 `deleted:`/`binary:`/`SCOPE_OR_REVIEW`），旧 JSON 示例六行已移除并说明客观字段自动回填；`instruction-quizs.ts` 导入期自检零异常、`executor_status` 替换值改为 `[null]`（无 `"summary"` 行）、两处替换文案包含 `draft/executor-report.json` 与 `dod_evidence_map` 直接写文件指引；两套渲染输出符合第 1 节；证据：V01、V02、V06、G01；目的：消除执行端在回合末尾手写长叙述与重复字段诱发 `stopReason=length` 截断的根因，并让报告结构以合同 DoD 为索引。
- D02：PS-1 `salvageUnclosedJsonFenceBlock` 严格字符串/转义感知、只在顶层对象已平衡且尾部仅空白/1~2 反引号时返回原文子串，缺 `}` 或杂文返回 `null` 且不补任何字符；`extractReport` 仅在 `!blocks.length` 时尝试抢救，成功时验证对象含字符串 `executor_status` 与 map/dod 并写 `json_ok` + `fence_salvaged: true`，失败照旧 `no_json` 且不写盘；正常闭合块路径不出现 `fence_salvaged`；有 map 且缺 `interpretations` 时在写盘前补 `[]`，旧无 map 报告保持 `interpretations_missing` 原行为；R01/R02/R03 原文不变；证据：V02、V06、G01；目的：只救“真截断的围栏”而不幻觉补全残缺 JSON，并让抢救成功自动满足 hub `cutOff(runDir) === false`。
- D03：PS-3 `appendDirectExecutorReportBlock` 对合法对象直接报告（空 `reportText` 与非空 `reportText`）追加为最后一个 `json` 块，对空值/坏 JSON/非对象原样返回且不抛错；`runQuizs` 读取 `draft/executor-report.json` 并在 `broker_final_text` 使用它，直接文件优先于 `draft/report.md` 旧块、坏文件不触发 `spawn_error`；证据：V02、V06、G01；目的：只写结构化直接文件的 Quizs 执行端不再丢报告。
- D04：`adjudicator.ts` 仅在 executor `DELIVERED` 时校验可选的 `draft/executor-report.json` 为非空合法 JSON 对象且（若含）`dod_evidence_map` 为非 `null` 非数组对象；非法返回逐字 `draft/executor-report.json must be a valid JSON object` 的 `VALIDATION_REJECTED`（`retryable: true`）、attempt 保持 `RUNNING`、无 terminal outbox；未写文件、合法对象、非 `DELIVERED` 与其它角色不被拦截；既有门禁锚点与校验顺序不变；证据：V02、V05、V06、G01；目的：把语法错误挡在同一回合内当场修复，绝不白烧 attempt。
- D05：PS-2 `hydrateExecutorReportWithScope` 只回填省略或为空的客观字段（`task_id`、`plan_version` 保持 `bigint`、`attempt_id` 缺失回退 `basename(runDir)`、`changed_files` 取 `scope.files[].path`、`self_checks` 取 `shell_commands` 末 10 条字符串或 `[]`、四个缺省数组字段补 `[]`），显式合法值不覆盖、错误类型不静默替换、非对象报告不被创建或改写，全部 PyDict/bigint 纪律成立；`collect()` 在 `scope.json` 写盘后、`decideReportScreen` 前调用一次；证据：V02、V06、G01；目的：减负执行端手抄客观证据，且不损坏显式数据与旧报告。
- D06：`dod_evidence_map ↔ dod[]` 归一化按第 7 节全部规则实现：数组 map 仅接受唯一非空字符串 `dod_id`（首次保留、非法丢弃、全非法保留原数组）；map 条目规范化与额外键保留；`dod` 仅缺键/`null`/空数组时按 map 键序派生 7 键条目与逐字单行 `note`；map 与非空旧 `dod` 冲突时保留 map 且不改写 `dod`；旧结构化 `dod` 仅合格元素反向生成 map（重复 `id` 首次保留），旧三字段 `dod` 不生成 `dod_evidence_map`；`decideReportScreen` 仅在 map 为 `Map` 时透传 `dod_evidence_map`；证据：V02、V06、G01；目的：既让 hub 的 `reportLeftovers`/`runexec` 旧 `dod[]` 消费端零改动工作，也让 E2 的 `jev-two-pass` 读到不丢键的 map。
- D07：真实 `collect()` 集成覆盖：缺闭合围栏 slim 报告经 `broker_final_text` 触发抢救落 `json_ok`/`fence_salvaged` 并在决策筛查前完成 hydrate（捕获的 `state.executor_report.dod_evidence_map` 为含 `D01` 的 `Map`，`changed_files` 与 `scope.json` 一致，`plan_version` 读回为 `bigint`）；旧三字段 `dod` 报告经真实 `collect()` 保持 `dod` 原样、不生成 map、客观字段仍被回填；测试不 mock 被测实现；证据：V02、V06、G01；目的：证明三段链路（抢救 → 回填/同步 → 决策筛查）在真实时序中协同成立。
- D08：兼容性与边界保持：`tests/test_gate_t112_baseline.py` 存在且不改；`tests/test_gate_t113/115/117/120_baseline.py` 对 `adjudicator.ts` 的静态断言保持；前端两处（过渡）用例、`test_gate_t012_baseline.py` 过渡断言与桌面端零改动；`ts/packages/hub/**`、`scripts/hub/**`、`ts/mutations/**` 零改动，活跃变异锚点逐字保留；未新增 PS-1..PS-3 之外导出；既有测试文件未改、未删、未跳过、未弱化；证据：V03、V04、V05、G01、scope；目的：本片只加 E1 能力，不破坏既有门禁、变异基准与下游包。
- D09：类型检查与五条回归命令及新测试单跑全部退出 0 且通过计数匹配：V01 typecheck、V02 dispatcher 全量（含新测试文件）、V03 hub 全量、V04 contracts 三份（含 mutation-specs）、V05 broker 全量、V06 新测试单跑；G01 门禁基准在实现后通过；证据：V01、V02、V03、V04、V05、V06、G01；目的：验证闭环与回归保护成立。
- D10：所有修改与新增严格落在 Scope 允许集合内，无未跟踪临时文件或不可见字符残留；执行报告按 D01–D10 给出真实实现位置与测试映射，如实记录历史变异清单引用的不存在的测试文件（不修改清单或测试掩盖），没有内容的字段写空数组或“无”；证据：scope、review；目的：候选可安全集成且验收可追溯。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（含锚点原文与预期不一致）。
- 必须修改允许范围之外的文件才能继续（尤其 `ts/packages/hub/**`、`scripts/hub/**`、`ts/mutations/**`、`desktop/**`、`tests/**`、既有测试、`ts/package.json`、`ts/bun.lock`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（不得自行选择一种解释当作完成；按 `contract_conflicts` 记录并报告）。
- 达到单轮时限。

## Budget
- max_attempts_total: 2（按 task-id 汇总，包括返工版本）
- max_wall_seconds_per_attempt: 1800
- max_wall_seconds_total: 3600
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读码与锚点核对 300s；模板与 Quizs 替换 240s；抢救纯函数与 `extractReport` 240s；尾块与 Broker 早拦 180s；collect 回填与双向同步 300s；新测试（含真实 collect 夹具）420s；V01–V06 回归与修整 60s；报告与收尾 60s；合计 1800s。

## Report back
- 最后一条消息必须是执行报告：把结构化报告写入 `draft/executor-report.json`（`executor_status` + 按 DoD ID 索引的 `dod_evidence_map`，每个 DoD 给 `status`、`impl_location`、`test_name`、`check_ids`、`local_result`；`task_id`/`plan_version`/`attempt_id`/`changed_files`/`self_checks` 可由调度器回填，`interpretations` 可给空数组），`draft/report.md` 写不超过 5 行中文要点（或附同一 JSON 块），`draft/state.md` 写进度断点，然后调用 `mail_send`（`disposition="DELIVERED"`；既有 `candidate_manifest_sha256` 非空要求照常满足）。
- 逐项说明 D01–D10，列出自检命令与结果、遗留问题与阻塞原因；历史变异清单引用不存在的测试文件与 T112 存在的基线事实如实写进报告（如 `limitations` 或 `verification`）；没有内容的字段写空数组或“无”。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/dispatcher/src/events.ts`：`export function salvageUnclosedJsonFenceBlock(text: string): string | null`
- PS-2 [EXPORT_SYMBOL] `ts/packages/dispatcher/src/collect.ts`：`export function hydrateExecutorReportWithScope(runDir: string, meta: PyValue, scope: PyValue, events: PyDict): void`
- PS-3 [EXPORT_SYMBOL] `ts/packages/dispatcher/src/run-quizs.ts`：`export function appendDirectExecutorReportBlock(reportText: string, rawJson: string | null): string`

## Repo navigation

> 以下代码定位由内核在基线 `0ef1cefee8ce` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/instruction.ts`:L59-L61 — 报告模板开头三个唯一前缀；将说明改为 5 行要点并引导 dod_evidence_map。（锚点：`"## 最后一条消息必须是执行报告",`）
- NAV-2 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/instruction.ts`:L70-L73 — JSON 示例的 executor_status 唯一前缀与旧字段；在这里换成 dod_evidence_map。（锚点：`'  "executor_status": "completed | blocked | partial",',`）
- NAV-3 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/instruction-quizs.ts`:L58-L61 — Quizs 报告替换文案入口；改为直接写 draft/executor-report.json 与 5 行 Markdown 摘要。（锚点：`["只输出一份报告：", ["本回合完成时：1) 使用 `fs_write` 将执行报告写入 `draft/report.md`，进度断点写入 `draft/s`）
- NAV-4 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/instruction-quizs.ts`:L67-L67 — 长 summary 的插入位置；替换数组瘦身为仅 null。（锚点：`['  "executor_status": ', [null, '  "summary": "中文叙述：DoD 的完成情况、自检与结果、矛盾的处理、遗留问题"`）
- NAV-5 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/instruction-quizs.ts`:L83-L88 — 导入期精确一次前缀自检；模板改动后必须保持通过。（锚点：`const stale = [...used].filter(([, count]) => count !== 1).map(([key]) => key);`）
- NAV-6 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/events.ts`:L555-L562 — R01 活跃锚点，逐字保留；新增抢救不得重写此扫描。（锚点：`for (let newline = spaceEnd - 1; newline >= head; newline -= 1) {`）
- NAV-7 [CALL_CHAIN_ENTRY] `ts/packages/dispatcher/src/events.ts`:L568-L572 — 抢救接入点；R02 补尾换行原文不得改，无完整块时才尝试 salvage。（锚点：`export function extractReport(finalText: string, runDir: string): PyDict {`）
- NAV-8 [CALL_CHAIN_ENTRY] `ts/packages/dispatcher/src/events.ts`:L582-L587 — interpretations 补缺必须移到首次 writeJson 之前，保证文件与 report-status 一致。（锚点：`writeJson(path.join(runDir, "executor-report.json"), data);`）
- NAV-9 [CALL_CHAIN_ENTRY] `ts/packages/dispatcher/src/run-quizs.ts`:L364-L365 — 读取 report.md 的位置；在此附近读取并校验直接写入的 executor-report.json。（锚点：`const draftReportPath = path.join(launchPrep.draftDir, "report.md");`）
- NAV-10 [CALL_CHAIN_ENTRY] `ts/packages/dispatcher/src/run-quizs.ts`:L558-L559 — 合法直接 JSON 必须作为最后一个完整 json 代码块追加到 broker_final_text。（锚点：`runInfo.set("broker_summary", brokerSummary);`）
- NAV-11 [CALL_CHAIN_ENTRY] `ts/packages/dispatcher/src/collect.ts`:L287-L290 — 决策筛查 executor_report 状态；hydrate 后在这里透传 dod_evidence_map。（锚点：`["executor_status", report.get("executor_status") ?? null],`）
- NAV-12 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/collect.ts`:L335-L337 — scope 落盘之后、decideReportScreen 之前调用 hydrate；这行活跃锚点不得改。（锚点：`const scope = evaluateScope(changes, contract, headAfter, base as string, attemp`）
- NAV-13 [CALL_CHAIN_ENTRY] `ts/packages/broker/src/adjudicator.ts`:L4160-L4163 — executor DELIVERED 入口；可选直接报告的对象形状校验接在候选哈希检查之后。（锚点：`if (ctx.manifest.role === 'executor' && args.candidate_manifest_sha256 === null)`）
- NAV-14 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/exec.ts`:L211-L215 — 只读兼容依据：抢救成功必须落 json_ok 才能免除 cutOff，hub 不改。（锚点：`export function cutOff(runDir: string): boolean {`）
- NAV-15 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/exec.ts`:L761-L762 — reportLeftovers 只读 dod 的 id/status/note；collect 必须派生兼容列表。（锚点：`const items = pyIter(or(pyGet(report, "dod"), [])).filter((item) => item instanc`）
- EX-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/jev-two-pass.ts`:L664-L664 — hub 已有 dod_evidence_map 消费端：条目保持按键索引的 Map 并保留 files 等额外键，不能改成普通对象或丢键（锚点：`const ev = dem.get(item.id);`）
- EX-2 [CALL_CHAIN_ENTRY] `ts/packages/dispatcher/test/broker-summary.test.ts`:L197-L197 — 真实 collect() 集成测试夹具先例：临时 git 仓库、worktree、meta/contract/executor/runInfo 与 SessionFactory 边界（锚点：`const finalState = await collect(`）
- EX-3 [REUSABLE_HELPER] `ts/tests/broker/adjudicator-tools.test.ts`:L38-L38 — 真实 Broker IPC 夹具形状参考；createToolHarness 未导出且该文件不得改，新测试不依赖 native 二进制（锚点：`async function createToolHarness(opts: {`）
- EX-4 [CALL_CHAIN_ENTRY] `tests/test_gate_t117_baseline.py`:L210-L210 — 进程内 BrokerAdjudicator + ControlDb + handleRpc 最小终局校验夹具先例，不需要 broker-pipe.exe（锚点：`const send = async (role, phase, taskId, workerName, file, payload) => {`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/collect.ts`:L160-L335 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-landed-ff.ts.json、ts/mutations/run-c3a.ts.json、ts/mutations/secret-config-c2.ts.json）：保持 L160-L335 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`if (git(["merge-base", "--is-ancestor", headBefore, headAfter], repoRoot).status`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/events.ts`:L55-L631 — 禁扰内核自测变异锚点（来自 ts/mutations/events-b6-report.ts.json、ts/mutations/events-b6-summarize.ts.json、ts/mutations/status-effort.ts.json）：保持 L55-L631 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`for (let newline = spaceEnd - 1; newline >= head; newline -= 1) {`）
- AUTO-MUT-3 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/instruction.ts`:L52-L52 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-r235-instr.ts.json）：保持 L52-L52 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`11. plan.md 末尾有内核追加的 Rework 一节（`）

## Rework（返工第 1 轮，内核追加）

- 基线 `4fbbc11a6d60d11e4110c0f0dfe5cd13d44b6c09` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            kind = str(envelope.get("kind", ""))
            err_name = str(envelope.get("errName", ""))
            err_code = str(envelope.get("errCode", ""))
        
            if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
                return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"
        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
                raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
        
    >       raise GateProbeShortCircuitError(
                f"{TAG_SHORT_CIRCUIT} run_bun_probe 短路（entered={entered}, kind={kind}, err={err_name}/{err_code}, rc={rc}）: {tail}"
            )
    E       gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=Error/, rc=1）: 
    E       __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"Error","errCode":"","msg":"win32FileOp 只在 Bun、Windows 下且 initFileAttributes() 之后可用"}
    
    scripts\hub\gate_probe.py:632: GateProbeShortCircuitError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_collect_integrates_salvage_hydrate_before_decision - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n'number' !== 'bigint'\n"}
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_collect_keeps_legacy_three_field_dod_and_hydrates - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n'number' !== 'bigint'\n"}
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_run_quizs_reads_direct_report_into_final_text - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"直接文件须成为最后完整块"}
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_hydrate_scope_and_bidirectional_dod_sync - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=Error/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"Error","errCode":"","msg":"win32FileOp 只在 Bun、Windows 下且 initFileAttributes() 之后可用"}
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_instruction_templates_render_slim_report_contract - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"`interpretations` 列出 \n\n0 !== 1\n"}
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_salvage_and_extract_report_are_strict_and_lossless - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=Error/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"Error","errCode":"","msg":"win32FileOp 只在 Bun、Windows 下且 initFileAttributes() 之后可用"}
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_broker_rejects_bad_direct_report_in_same_attempt - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"syntax 无终局 outbox\n+ actual - expected\n\n+ undefined\n- null\n"}
    FAILED tests/test_gate_t121_baseline.py::test_dynamic_direct_report_block_priority_and_invalid_passthrough - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=Error/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"Error","errCode":"","msg":"win32FileOp 只在 Bun、Windows 下且 initFileAttributes() 之后可用"}
    8 failed in 10.54s

- V01：退出码 2 ≠ 期望 0

          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, { id: string; status: string; note: string; }[]], undefined>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, { id: string; status: string; note: string; }[]]>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, { id: string; status: string; note: string; }[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, PyValue]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, { id: string; status: string; note: string; }[]]' is not assignable to type 'readonly [string, PyValue]'.
                    Type '[string, { id: string; status: string; note: string; }[]]' is not assignable to type 'readonly [string, PyValue]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type '{ id: string; status: string; note: string; }[]' is not assignable to type 'PyValue'.
                          Type '{ id: string; status: string; note: string; }[]' is not assignable to type 'PyValue[]'.
                            Type '{ id: string; status: string; note: string; }' is not assignable to type 'PyValue'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, PyValue])[] | null | undefined): Map<string, PyValue>', gave the following error.
        Type '{ id: string; status: string; note: string; }[]' is not assignable to type 'PyValue'.
          Type '{ id: string; status: string; note: string; }[]' is not assignable to type 'PyValue[]'.
            Type '{ id: string; status: string; note: string; }' is not assignable to type 'PyValue'.
    packages/dispatcher/test/dod-evidence-report-salvage.test.ts(563,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, string[]])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, string[]], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, string[]]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, string[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, string[]]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, string[]]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'string[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[string, string, string, string]' is not assignable to type 'string'.
    packages/dispatcher/test/dod-evidence-report-salvage.test.ts(656,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, string[]])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, string[]], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, string[]]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, string[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, string[]]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, string[]]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'string[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[string, string, string, string]' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0; 输出命中禁止模式 [1-9]\d* fail

    bun test v1.4.2 (744846f84)
    
    packages\dispatcher\test\account-providers.test.ts:
    (pass) Dispatcher 14-provider account routing & legacy live backward compatibility > legacy API providers without account keep mode='live' static quizs-live/ path [8.92ms]
    (pass) Dispatcher 14-provider account routing & legacy live backward compatibility > legacy API providers WITH bound account route through account vault with resolved *-api provider [10.29ms]
    (pass) Dispatcher 14-provider account routing & legacy live backward compatibility > all 15 AccountProviderIds route through account bundle even without explicit account [16.51ms]
    (pass) Dispatcher 14-provider account routing & legacy live backward compatibility > custom-api account base_url, api_format, and default_model flow into buildQuizsProviderBundle [13.20ms]
    (pass) Dispatcher 14-provider account routing & legacy live backward compatibility > openai and anthropic short aliases route through openai-api and anthropic-api account bundles [1.63ms]
    
    packages\dispatcher\test\broker-summary.test.ts:
    (pass) run-quizs brokerSummary -> collect / writeSummary / status regression > renders summary.md and status --json cleanly with Map actual_models, totalTokens, requested_model, complete, and compactions [1459.76ms]
    (pass) run-quizs brokerSummary -> collect / writeSummary / status regression > rejects pre-fix tuple actual_models in writeSummary [461.17ms]
    (pass) run-quizs brokerSummary -> collect / writeSummary / status regression > P2-13: quizsReadiness rejects QUIZS_FENCED_POLICY (fenced_json) and only accepts broker_v2 / v2_mail_send [633.36ms]
    
    packages\dispatcher\test\dod-evidence-report-salvage.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    SyntaxError: Export named 'renderQuizsInstruction' not found in module 'C:\Code\.tt-worktrees\ThemisTally-t121-exec-report-dod-evi-a001-verify-3vlbdvck\ts\packages\dispatcher\src\instruction.ts'.
    -------------------------------
    
    
    packages\dispatcher\test\patterns.test.ts:
    (pass) globRegex 的编译缓存 > 先区分大小写、再不区分：不沿用前一份 [1.46ms]
    (pass) globRegex 的编译缓存 > 先不区分、再区分：同样不沿用 [0.20ms]
    
    packages\dispatcher\test\publish-binding.test.ts:
    (pass) publishBindingRecord：发布前一刻被别人抢先 > 没人抢：发布自己的 [9.09ms]
    (pass) publishBindingRecord：发布前一刻被别人抢先 > 被抢先：沿用别人的记录，字节不动，不留临时文件 [13.17ms]
    (pass) publishBindingRecord：发布前一刻被别人抢先 > 采用的记录与 PI_EXEC_MODEL 冲突：退出 2 [4.08ms]
    (pass) publishBindingRecord：发布前一刻被别人抢先 > 采用的记录不在 allowed_executors 里：退出 3 [3.90ms]
    (pass) publishBindingRecord：发布前一刻被别人抢先 > 采用的记录是另一份合同的：退出 4 [5.89ms]
    
     15 pass
     1 fail
     1 error
     199 expect() calls
    Ran 16 tests across 5 files. [3.08s]

- 另有 1 条检查没过，日志从略。
