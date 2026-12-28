# TASK: t120-jev-homologous-rebuttal-lock-j3

## Identity
- plan_version: 3
- repository: ThemisTally
- base_sha: 3de83f6c3576205450d8d4eeb8de9256db4c0f22
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在现有 advisory JEV 与审核链路上落地 J3：审核回合（`4-audit-pre` / `7-audit-post`）的 `stageInputs` 只读快照对三条泄漏通道全面隐藏裸概率并输出中立靶向清单；用 `hubBindings` 真实配置识别审核岗与上游产出岗是否同源，并由单一事实源 `activeJevRebuttalIdsForAudit` 同时驱动快照展示与交差门控；仅当同源锁激活且审核拟判“通过”时，强制逐项提交可反查的 `jev_advisory_rebuttals` 原文反证，通过后由 `Engine.afterDelivery` 归档精确行号证据。

## Non-goals
- 不改 J1/J2 的题库、热力图、校准降级公式、`required_rebuttal_ids` 生产逻辑；J3 只消费 `ts.jev["3j-jev" | "6j-jev"]` 既有记录。
- 不脱敏协调人（`womovie-c8`）回合的 `inputs/` 快照，不改 `.agent/runs` 原始证据，不改协调人查看的完整 JEV 数值。
- 不新增依赖、不做 UI、不调用外部服务、不改凭据或权限配置。
- 不修改任何既有测试文件（除本任务新增的 `ts/packages/hub/test/jev-homologous-rebuttal-lock.test.ts`），不新增或修改 `tests/test_gate_t120_*.py`。
- 不改 `ts/mutations/*.ts.json` 的任何 `old` 锚点，不修改 `INPUT_PRUNED_DIRS`、`inputFiles` 的 `pruned`/`walk` 逻辑、`engine.ts` 的 D06–D09 / A07–A11 锚点、`audit.json` 顶层 `required` 与 11 关键字子集。
- 不让历史直调 `verifyDelivery` 的旧夹具因本任务新增校验而报错（见 Behavior contract 的历史直调豁免）。

## Repository facts
- 入口与关键符号：
  - `ts/packages/hub/src/inputs.ts:stageInputs(hub, ts, key, options)`：经 `inputFiles(source)` 复制文件，唯一 `copyFileSync(path, dest)` 后唯一 `chmodSync(dest, READ_ONLY)`，`files[].bytes` 目前记 `BigInt(size)`，`total` 为各文件字节和，`size > limit` 在复制前按原始大小判断并写入 `skipped`。
  - `ts/packages/hub/src/audit-forensics.ts`：已有 `stripRepoNavigationIfPresent`、`locateNormalizedSubstring`、`extractNormativeContract`、`assertNoCodeLeak`、`firstLinkComponent`、`safeRelPosixPath`、`tryReadTargetFile`（预审 gate→oracle→base、终审 post 工作树、含 `src/` 回退与链路检查）、`loadContractForA2`（合同路径检查与严格 UTF-8 + 规范合同提取）、`resolveArchiveTaskKey`、`archiveStubPenetrationEvidence`、`verifyAuditPreForensics(hub, ts, verdict, fields, output)`、`verifyAuditPostForensics(hub, ts, suffix, verdict, fields, output)`。
  - `ts/packages/hub/src/bindings.ts`：`hubBindings(repo)` 返回 `ReadonlyMap<string, PyDict>`，每个绑定已解析 `profile`/`runtime`/`adapter`/`provider`/`model`/`thinking`/`account`/`fallback`；`hubBindings` 在未配 `hub_roles` 或配置校验失败时返回空 Map；`executionRoleProfile(repo)` 返回 execution 角色 profile 字符串或 null。
  - `ts/packages/hub/src/taskstate.ts`：`jevModeOf(ts)`（off/advisory/gating，旧 `jev_enabled` 回退）、`tierOf(ts)`（缺省 L2）。
  - `ts/packages/hub/src/schema.ts` 与 `scripts/hub/schemas/audit.json`：11 关键字子集，`required` 固定 `["letter", "report", "state"]`；`ts/packages/hub/src/turn.ts` 与 `ts/packages/broker/src/adjudicator.ts` 各有一份 `AUDITOR_REVIEW_ARRAY_KEYS`。
  - `ts/packages/hub/src/engine.ts:afterDelivery` 的 `4-audit-pre` 分支已有 `stub_penetration_matrix` 归档，`7-audit-post` 分支有单行 `audit_post` 记录；`verifyDelivery` 的审核段分别进入 `verifyAuditPreForensics` / `verifyAuditPostForensics`。
  - `ts/packages/hub/src/constants.ts:OUTPUT_SPECS.audit`、`ROLE_EXTRA_OUTPUT.audit`；`ts/packages/hub/src/prompt.ts:auditParts`；`scripts/hub/worker.md` 的 `<!-- 角色:audit -->` 块。
- 调用关系与约定：
  - `audit-forensics.ts` 不导入 `inputs.ts`；`inputs.ts` 可静态导入 `audit-forensics.ts` 的公开函数，无循环依赖。
  - 审核渲染/取证均按 POSIX 相对路径工作；归档文件写在 `.agent/mailbox/tasks/<taskKey>-<auditStage>/evidence/`，文件名含 `utcCompact()`，同秒重名追加 `-1`、`-2` 递增。
  - 规范合同正文口径为 `stripRepoNavigationIfPresent(extractNormativeContract(mdText))`，行号是规范正文的 1-based 行号，不是 `.agent/plans/*.md` 物理行号。
- 工具链与锁文件：TypeScript `6.0.3` + Bun `1.4.2` 单一工作区（`ts/package.json`，`packageManager: bun@1.4.2`，锁文件 `ts/bun.lock`，`postinstall` 为 `bun tools/stamp-install.mjs`）。本仓库不使用 npm/vitest 作为本任务检查入口；检查命令为 `bun run typecheck` 与 `bun test`。
- 基线检查：本岗位无 `bash_exec`，未运行测试。合同检查在基线上的结果由内核在执行端开工前记录；执行端不必动手前再跑整套基线。已静态核对 `tests/test_gate_t110_baseline.py`、`test_gate_t111_baseline.py`、`test_gate_t112_baseline.py`、`test_gate_t115_baseline.py`、`test_gate_t116_baseline.py`、`test_gate_t117_baseline.py`、`test_gate_t118_baseline.py`、`test_gate_t119_baseline.py` 与 `ts/packages/hub/test/audit-*.test.ts` 的既有断言与锚点，详见 Behavior contract 的兼容性条目。

## Scope
- allowed_modified_files:
  - ts/packages/hub/src/audit-forensics.ts
  - ts/packages/hub/src/inputs.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/broker/src/adjudicator.ts
  - scripts/hub/schemas/audit.json
  - scripts/hub/worker.md
  - ts/packages/hub/test/jev-homologous-rebuttal-lock.test.ts
- allowed_new_files:
  - ts/packages/hub/test/jev-homologous-rebuttal-lock.test.ts
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t120_*.py
- dependency_changes: forbidden（不得改动 `ts/package.json`、`ts/bun.lock` 或任何依赖清单/锁文件）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
### 1. 公开契约面（执行端必须按 `## Public surface` 的精确签名实现）
公开符号全部位于 `ts/packages/hub/src/audit-forensics.ts`，函数体为单行或正常实现均可，但去注释后的导出声明必须与 `## Public surface` 的 `exact_signature` 逐字一致。`inputs.ts`、`verifyJevAdvisoryRebuttals` 与 `archiveJevAdvisoryRebuttalsEvidence` 必须共用 `activeJevRebuttalIdsForAudit`，不得各自复制筛选公式；`isHomologousAuditBinding` 必须直接调用 `bindings.ts` 的 `hubBindings(repo)` 与 `executionRoleProfile(repo)`，不得解析配置文件或读取凭据。

### 2. 同源判定 `isHomologousAuditBinding(repo, auditStage)`
- 读取 `bindings = hubBindings(repo)`；`bindings.size === 0`（无配置/配置无效/临时单测仓）一律返回 `true`（同源保护）。
- 有效身份定义：绑定必须是 `Map`，且 `profile`、`account`、`provider`、`model` 四个字段均为 `string` 且 `trim()` 后非空；`providerModel` 为 `${provider.trim()}/${model.trim()}`。默认 `fallback` 字段不参与比较（当前配置校验已禁止 fallback）。
- 审核岗绑定取 `bindings.get("audit")`；缺失或不完整 → 返回 `true`。
- 上游必需岗：`4-audit-pre` 为 `bindings.get("contract")` 与 `bindings.get("gate")`；`7-audit-post` 为 `bindings.get("gate")` 与 `bindings.get("exec")`。任一必需岗缺失或不完整 → 返回 `true`（部分 `hub_roles`、缺 `account`/`provider`/`model` 均不能证明异构）。
- 任一比较维度相等即返回 `true`：`profile` 相等、`account` 相等、或 `providerModel` 相等（`provider+model` 必须成对比较，不得只比 `model`；字符串按 `trim()` 后精确、区分大小写）。
- 终审额外规则：`executionRoleProfile(repo)` 若为非空字符串，仅用于与审核岗 `profile` 做重叠判定，相等则返回 `true`；它不替代完整的 `exec` 绑定。缺少 `bindings.get("exec")` 时即使 `executionRoleProfile(repo)` 不同也按同源返回 `true`。
- 仅当所有必需岗与审核岗身份都完整、且全部可比较维度都不相等时，返回 `false`（显式异构独立审核）。

### 3. 待核销 ID 单一事实源 `activeJevRebuttalIdsForAudit(hub, ts, auditStage)`
- `jevModeOf(ts) === "off"` 或 `tierOf(ts) === "L1"` → 返回 `[]`。
- 取 `ts.get("jev")` 的 Map，再取阶段键：`4-audit-pre` → `"3j-jev"`，`7-audit-post` → `"6j-jev"`。记录不是 Map 或 `pyGet(rec, "status") !== "answered"` → 返回 `[]`。
- 若 `isHomologousAuditBinding(hub.repo, auditStage) === false` 且 `pyGet(rec, "calibration_downgraded") !== true`，返回 `[]`。即：同源始终锁；显式异构且未校准降级才解锁；`calibration_downgraded === true` 时即使异构仍锁。
- 若 `rec.has("required_rebuttal_ids")`：有键即按原顺序返回该数组中的字符串元素（忽略非字符串元素）；值为非数组时返回 `[]`；值为空数组时返回 `[]`；上述情况一律不回退扫描 `answers`。
- 缺 `required_rebuttal_ids` 键时才回退扫描 `rec.get("answers")`：键按 `cmpCodePoints` 升序；对每道 `answer` 为 Map 的题，`type === "noul"` 且有限数字 `noul >= 0.64`，或 `type === "score"` 且有限数字 `score >= 1.8` 且有限数字 `confidence >= 0.50` 时，按该顺序收集题名。非有限数字、缺字段、非 Map 一律跳过。

### 4. 审核快照三路脱敏（`inputs.ts:stageInputs`）
- 仅当回合键 `key` 匹配 `/(?:^|-)(4-audit-pre|7-audit-post)(?:-|$)/u` 时启用脱敏；匹配到 `auditStage` 后令 `expectedJevStage = auditStage === "4-audit-pre" ? "3j-jev" : "6j-jev"`。协调人回合及其他键必须保持与基线逐字节相同的 `copyFileSync` 行为，原样保留完整概率数值。
- 单文件落盘：先按原始 `statSync(path).size > limit` 判定 `skipped`（记录原始大小）；未超限时，`rel = purePathRelativePosix(path, hub.repo)`，若命中下列任一路径则生成 `redactedText`（非 null）并 `writeFileSync(dest, redactedText, "utf8")`，`writtenBytes = Buffer.byteLength(redactedText, "utf8")`；未命中时照旧 `copyFileSync(path, dest)`，`writtenBytes = size`。所有文件（含脱敏文件）都收敛到同一行既有 `chmodSync(dest, READ_ONLY)`；清单 `files[].bytes` 记 `BigInt(writtenBytes)`，`total` 为 `writtenBytes` 之和；`skipped` 语义不变。脱敏分支绝不能回落到把原始 JEV 文件复制进快照。
- 通道 A：JEV 报告及历史备份，`rel` 匹配 `/(?:^|\/)tasks\/[^/]+-(3j-jev|6j-jev)\/(report[^/]*\.md)$/u`，捕获 `jevStage` 与文件名。
  - 文件名不是 `report.md`，或 `jevStage !== expectedJevStage`：整文件写为不含任何概率小数、也不含任何 `question_id`/题名（如 `scope_expansion`、`claims_unsupported.D03`）的历史占位：
    ```
    # JEV 历史筛查归档（<jevStage> · 裸概率已隐藏防锚定）

    - 状态：非本审核阶段待核销报告，具体概率数值已对审核端隐藏。
    ```
  - 文件名是 `report.md` 且 `jevStage === expectedJevStage`：调用内部辅助生成当前阶段占位，`requiredIds` 直接取自 `activeJevRebuttalIdsForAudit(hub, ts, auditStage)`：
    - `requiredIds.length === 0`：
      ```
      # JEV 辅助筛查（<jevStage> · 概率数值已隐藏防锚定）

      - 状态：已完成筛查，无高置信覆写锁项（具体概率数值已对审核端隐藏，请完全依据规范合同与工作区源码独立取证裁决）。
      ```
    - `requiredIds.length > 0`：输出中立《延迟核对靶向清单》，不含任何 `0.xx` 概率小数，按 `activeJevRebuttalIdsForAudit` 返回顺序逐项列出（不额外排序、不去重），每项焦点取 `question_id` 最后一个 `.` 之后的部分（无 `.` 则取整串）：
      ```
      # JEV 辅助筛查（<jevStage> · 延迟核对靶向清单，裸概率已脱敏防锚定）

      - 状态：概率数值已隐藏；请先独立依据规范合同与工作区源码取证，并对下列靶向项逐项提交可核销的原文反证，无具体反例输入的退单会被内核拦截。
      - 靶向核对项：
      - `<question_id>`（靶向焦点：核对 <focus> 是否有真实实现与通过测试证据支撑）
      ```
  - 脱敏生成遇到异常数据（如 `ts.jev` 缺失/形态异常）时必须安全回退为当前阶段的通用占位文本（无概率、无 `question_id`），绝不复制原文件。
- 通道 B：调度器决策账本，`rel` 匹配 `/(?:^|\/)runs\/[^/]+\/attempt-[^/]+\/decisions\.jsonl$/u`：整文件写为单行
  `{"status":"redacted_for_audit","note":"numeric JEV probabilities hidden during audit turn to prevent anchoring"}` 加 `\n`。
- 通道 C：`summary.md` 与 `review-brief.md`，`rel` 匹配 `/(?:^|\/)runs\/[^/]+\/attempt-[^/]+\/(?:summary|review-brief)\.md$/u`：
  - 读取原文；将其中的 `## 决策` 章节（从 `## 决策` 标题行之后到下一个 `^## ` 标题行之前或文件末尾）的正文整体替换为一行：
    `（JEV 裸概率数值已对审核端隐藏防锚定，靶向核对项见 inputs/.agent/mailbox/tasks/<T>-<expectedJevStage>/report.md）`
    其中 `<T>` 取 `ts.task` 的非空字符串；为空则取 `contract_task` 按 `-` 切分的第一段；仍为空则写字面 `<T>`。没有 `## 决策` 标题时不做插入。
  - 整行剔除所有含 `report-screen/` 的行（同时覆盖 `report-screen/<name> p=0.xx`、`p=1.00` 与 `summary.ts` 的 `report-screen/severity ...` 提示行），其余正文保持不变；写回 UTF-8。读取或解码失败时写为不含概率与 `question_id` 的通用脱敏占位（`# 审核快照已脱敏` 与一行“JEV 裸概率数值已对审核端隐藏防锚定”）。

### 5. `verifyJevAdvisoryRebuttals` 动态交差核验
- 历史直调豁免：若 `!pyTruthy(pyGet(output, "review_schema_v2"))` 且 `!(output instanceof Map && output.has("jev_advisory_rebuttals"))`，直接返回 `[]`。
- 计算 `requiredIds = activeJevRebuttalIdsForAudit(hub, ts, auditStage)`。取 `raw = output instanceof Map ? output.get("jev_advisory_rebuttals") : undefined`。
- 仅当 `pyEq(verdict, "通过")` 且 `requiredIds.length > 0` 时强制覆盖：`jev_advisory_rebuttals` 中每个 `question_id` 必须覆盖全部 `requiredIds`；缺失时问题消息必须逐字列出全部缺失 `question_id`（按 `requiredIds` 顺序，如 `通过必须逐项提交 jev_advisory_rebuttals 覆盖全部待核销 question_id，缺少：claims_unsupported.D03`）。判 `返工` 时不要求填写，缺失不报错。
- 显式提交（`raw` 为非 null/undefined 的数组）时，无论 verdict 与 `requiredIds` 是否为空，都逐项核验：`raw` 非数组 → 报 `jev_advisory_rebuttals 必须是数组`；数组元素非 Map → 报错；同数组内 `question_id` 重复 → 报 `jev_advisory_rebuttals 含重复 question_id：<id>`；额外 `question_id`（不在 `requiredIds` 内）允许存在但仍必须通过下列全部字段与真实性核验。
- 每条字段约束：`question_id` 字符串去空白后按码点长度 2..120 且匹配 `^[A-Za-z0-9_.-]+$`；`evidence_source` 字符串码点长度 1..260；`evidence_quote` 字符串码点长度 8..300；`rebuttal_note` 字符串码点长度 10..240，`trim()` 后不得以 `-` 或 `+` 开头，且 `assertNoCodeLeak("rebuttal_note", note, 240, 3)` 必须返回 null。字段缺失、类型不符或超限均逐项报错。
- 引文定位：
  - 先对 `evidence_source` 走既有 `safeRelPosixPath` 等价归一（去前导 `./`、去可选 `inputs/`、再走严格 POSIX 相对路径校验；拒绝空串、控制字符、反斜杠、绝对路径、盘符、`.`/`..`/空路径段）。归一后为 `NORMATIVE_CONTRACT`、`CONTRACT_MD` 或匹配 `/^\.agent\/plans\/[^/]+\.md$/u` 的，按规范合同处理：复用 `loadContractForA2(hub, ts)` 的 `normativeBody`（提取并剥离 `## Repo navigation` 后的规范正文），调 `locateNormalizedSubstring(normativeBody, evidence_quote, 8)`；未命中报错，命中以返回的 1-based `startLine`/`endLine` 为解算行号，归档 `line_basis` 写 `NORMATIVE_CONTRACT`、`resolved_file` 写 `NORMATIVE_CONTRACT`。历史归档别名 `CONTRACT_MD` 与 `.agent/plans/<key>.md` 按同一口径处理。
  - 其余按工作树源码/测试处理：复用 `safeRelPosixPath` 与 `tryReadTargetFile(hub, ts, auditStage, rel)`（`4-audit-pre` 按 gate→oracle→base，`7-audit-post` 按 post 工作树；含 `src/` 前缀回退、`firstLinkComponent` 链路检查、严格 UTF-8 与普通文件校验），再调 `locateNormalizedSubstring(fileText, evidence_quote, 8)`；未命中或读取失败报错并说明原因。命中时归档 `line_basis` 写 `WORKTREE_FILE`，`resolved_file` 写实际命中的相对 POSIX 路径（原路径优先；原路径不存在且以 `src/` 开头时写剥除 `src/` 后的路径）。
- 接入总入口：`verifyAuditPreForensics` 的全部返回路径（含热修补、历史直调兼容、非法矩阵早退）都必须合并 `verifyJevAdvisoryRebuttals(hub, ts, "4-audit-pre", verdict, output)` 的结果；`verifyAuditPostForensics` 的所有返回路径合并 `verifyJevAdvisoryRebuttals(hub, ts, "7-audit-post", verdict, output)` 的结果。既有 A2/A3 错误文本与顺序保持不变，J3 问题追加在其后。

### 6. `archiveJevAdvisoryRebuttalsEvidence` 通过后归档
- 仅在 `pyEq(verdict, "通过")`、`output` 为 Map 且 `jev_advisory_rebuttals` 为**非空数组**时归档；其余（返工、缺键、空数组、非数组）返回 `null` 且不写盘。
- 归档前按第 5 节全部字段与真实性规则重新核验（含 `requiredIds` 非空时的覆盖检查）；任一问题即返回 `null`，不写半成品文件。`review_schema_v2` 不要求（便于直接单测）。
- 归档路径：`taskKey = resolveArchiveTaskKey(ts)`；为空返回 `null`。目录 `hub.taskDir("<taskKey>-<auditStage>")/evidence`，文件名 `jev-rebuttals-<utcCompact()>.json`，若已存在则依次尝试 `jev-rebuttals-<utcCompact()>-1.json`、`-2.json`…；用 `writeTextAtomic` 写入，返回相对 `hub.repo` 的 POSIX 路径。
- 归档 JSON 字段：`schema_version: "themis.jev_advisory_rebuttals.v1"`、`task_id: "<taskKey>-<auditStage>"`、`stage: auditStage`、`verdict: "通过"`、`contract_sha256`（`ts.contract.sha256`，缺失写 `""`）、`oracle_sha`（`ts.oracle.sha`，缺失写 `""`）、`jev_stage`（`3j-jev` 或 `6j-jev`）、`homologous`（布尔，来自 `isHomologousAuditBinding(hub.repo, auditStage)`）、`calibration_downgraded`（布尔，来自记录该字段是否为 `true`）、`required_rebuttal_ids`（来自 `activeJevRebuttalIdsForAudit`）、`created_at: utcNow()`、`rebuttals`（数组，顺序与提交一致）。`rebuttals[]` 每项含 `question_id`、`evidence_source`（原始提交串）、`evidence_quote`、`rebuttal_note`、`resolved_file`、`resolved_start_line`（number）、`resolved_end_line`（number）、`line_basis`（`NORMATIVE_CONTRACT` | `WORKTREE_FILE`）。
- `engine.ts:afterDelivery`：在既有 `4-audit-pre` 审核分支（矩阵归档之后）与 `7-audit-post` 审核分支（`audit_post` 更新之后）各追加：当 `结论 === "通过"` 且 `output` 为 Map 且 `jev_advisory_rebuttals` 为非空数组时，`await archiveJevAdvisoryRebuttalsEvidence(this.hub, ts, "<auditStage>", pyGet(fields, "结论"), output)`。归档返回 null 时不得抛出异常打断已通过的交付，也不得写任何半成品文件。不得改写任何既有变异锚点行。

### 7. Schema、协议与提示
- `scripts/hub/schemas/audit.json`：仅在顶层 `properties` 追加可选属性 `jev_advisory_rebuttals`，结构必须与 `## Public surface` PS-5 一致；字段描述沿用任务书语义；顶层 `required`、`additionalProperties`、11 关键字子集与既有属性一字不改（新属性内只用 `type`/`description`/`items`/`additionalProperties`/`required`/`properties`/`minLength`/`maxLength`/`pattern`）。
- `ts/packages/hub/src/turn.ts` 与 `ts/packages/broker/src/adjudicator.ts`：在各自 `AUDITOR_REVIEW_ARRAY_KEYS` 末尾追加 `"jev_advisory_rebuttals"`（adjudicator 照该文件既有单引号风格）；`ALLOWED_AUDITOR_REVIEW_KEYS` 继续通过展开 `AUDITOR_REVIEW_ARRAY_KEYS` 纳入，不得把 `review_schema_v2` 写进白名单；`turn.ts` 对 `review_schema_v2` 的自动打标不变。
- `constants.ts`：只改 `OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit`，追加说明：审核快照已隐藏裸概率；仅结论 `通过` 且存在靶向清单时必填 `jev_advisory_rebuttals`，逐项覆盖清单 `question_id`；每项四字段（`question_id`、`evidence_source`、`evidence_quote`、`rebuttal_note`）；`evidence_source` 用 `NORMATIVE_CONTRACT` 或工作树相对 POSIX 路径；`evidence_quote` 为精确连续原文子串（≥8 字符）；`rebuttal_note` 10..240 码点、禁以 `-`/`+` 开头与代码围栏；判 `返工` 不需要填写；`review_schema_v2` 由内核自动打标、禁止手写。保留所有既有令牌（含 `defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`DISMISSED_GATE_TEST_DEFECT`、`ABSENT_IN_NORMATIVE_CONTRACT`、`deselected_mutations_ok`、`mutate_exec_spec`、`dismissed_whitebox_tests`、`advisory_boundary_notes`、`equivalent`、`expect_missed`、`unmutated`、`public_surface`、`bound_surface_ids`、`内部实现细节`、`公开契约面`），planner/contract/gate 键与相邻换行一字不改。
- `prompt.ts:auditParts`：在既有 `4-audit-pre` 与 `7-audit-post` 段之后、函数返回前追加 J3 说明段（不得改动既有段内文本与令牌、不得暴露裸概率或内部函数名）：说明快照中的 JEV 概率数值已隐藏；先独立依据规范合同与工作区源码取证；若快照存在《延迟核对靶向清单》，判 `通过` 时必须在 `draft/review.json` 填写 `jev_advisory_rebuttals` 逐项覆盖每个 `question_id`，判 `返工` 不需填写；四字段与引文、路径、`rebuttal_note` 规则同上；`review_schema_v2` 禁止手写；显式异构独立审核且未校准降级时无清单。提示中的靶向清单路径按当前审核阶段生成（一审 `3j-jev`、终审 `6j-jev`），不得固定写 `6j-jev`。
- `scripts/hub/worker.md`：只改 `<!-- 角色:audit -->` 块，在该块末尾追加与上条一致的 J3 规则说明，保留块内全部既有令牌与文字。

### 8. 兼容性与不变式
- `ts/packages/hub/src/inputs.ts`：`inputFiles` 中的 `pruned`/`walk` 两处锚点逐字保留（`if (!isLinkOrJunction(join(folder, name)) && !pruned(name)) walk(` 与 `parent === purePathName(folder) && dir === name`）；不满足锚点的改写会破坏 `ts/mutations/hub-inputs-prune.ts.json` T01–T04。
- `ts/packages/hub/src/constants.ts`：`INPUT_PRUNED_DIRS = [["quizs", "session"]]`（T05/T06）逐字不改。
- `ts/packages/hub/src/engine.ts`：保留 T115 断言文本与 `hub-i1` 锚点：`from "./audit-forensics.ts"`、`.concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output))`、`archiveStubPenetrationEvidence(this.hub, ts, fields, output)` 正则、`stub_matrix_verified_count`、`if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];`、`if (suffix === "4-audit-pre") return dodCoverageProblems(`、`if (pyEq(verdict, "通过") && pyTruthy(defects())) {`、`const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects");`、`appendTo(ts.get("audit_history") as PyValue,`、`["blockers", pyGet(fields, "阻塞项", "")]`、`.set("contract_sha256", pyGet(pyItem(ts, "contract"), "sha256")).set("oracle_sha", pyGet(pyItem(ts, "oracle"), "sha"));`、`if (pyEq(pyGet(fields, "结论"), "返工")) auditPre.set("fails", pyIntOf(pyGet(auditPre, "fails", 0n)) + 1n);`、`if (suffix === "7-audit-post") dict(pyItem(ts, "audit_post"), "update")`；D06–D09 / A07–A11 锚点行不得改写，只加导入与归档调用。
- `audit-forensics.ts`：既有 8 个导出函数的去注释声明文本必须逐字不变（T115/T116 断言 `len(declarations) >= 8/11` 与既有签名精确匹配），新导出只能以新增 `export function` 行共存，不得改变旧函数签名；`AUDITOR_REVIEW_ARRAY_KEYS`/`ALLOWED_AUDITOR_REVIEW_KEYS` 定义不得出现 `review_schema_v2` 字样。
- `tests/test_gate_t111_baseline.py`：`audit.json` 的 `required`/`additionalProperties`/`defect_rulings` 结构、`OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit` 运行时旧令牌、audit 提示旧令牌全部保留。
- `tests/test_gate_t112_baseline.py`：planner/contract/gate 键及其间换行不动，`worker.md` 只改 audit 块。
- `tests/test_gate_t115_baseline.py`：audit-forensics 既有 8 个导出签名逐字匹配；engine 锚点见上；auditParts 一审段（`if (stage === "4-audit-pre")` 至 `const listed =` 之间）既有令牌全部保留；`worker.md` audit 块既有令牌全部保留。
- `tests/test_gate_t116_baseline.py` / `test_gate_t117_baseline.py`：schema 关键字白名单不超过 11 个关键字；`verifyStructuredBlockers`/`verifyAuditPreForensics`/`verifyAuditPostForensics`/`verifyEquivalenceRulings` 既有断言与错误文本保留；无 `jev` 的旧夹具因历史直调豁免不受影响。
- `tests/test_gate_t118_baseline.py` / `test_gate_t119_baseline.py`：经静态检索未引用本次改动文件，保持零改动通过。
- `ts/packages/hub/test/audit-*.test.ts`：既有断言为包含/子集或 11 关键字校验，新增可选属性、追加导出与追加提示文本不得推翻既有断言；不得修改这些既有测试文件。

### 9. 并发、取消与状态变化
- 不适用：本任务不引入并发任务、取消令牌或跨进程锁；`stageInputs` 仍按单次调用同步落盘，归档文件名同秒冲突用既有 `-1`/`-2` 后缀规避覆盖。

### 10. 错误与重试
- 审核端交差被 `verifyDelivery` 拒收时由调度器按既有会话重交（redeliver）流程处理，J3 只提供带 `question_id` 的明确问题文本；不新增自动重试或隐藏重试。
- 脱敏或归档内部遇到损坏输入时 fail closed：快照绝不复制原始 JEV 文件；归档不写部分结果，分别返回安全占位 / `null`。

## Steps
1. 读取 Repository facts 中的入口、锚点文件与既有测试，确认签名与基线一致；不一致就停止并报告。
2. 在 `audit-forensics.ts` 实现 PS-1、PS-2、PS-3、PS-4，并接入 `verifyAuditPreForensics` / `verifyAuditPostForensics` 全部返回路径；复现有严格路径、规范合同提取与引文定位辅助。
3. 在 `inputs.ts` 增加审核回合脱敏分支与内部辅助，保持 `inputFiles` 锚点与旧路径不变，落实 `writtenBytes` 清单语义。
4. 更新 `scripts/hub/schemas/audit.json`、`turn.ts`、`adjudicator.ts`、`constants.ts`、`prompt.ts`、`scripts/hub/worker.md` 与 `engine.ts:afterDelivery` 归档调用；逐处核对兼容性锚点。
5. 新增 `ts/packages/hub/test/jev-homologous-rebuttal-lock.test.ts`，用真实临时目录、真实 `hubBindings` 配置解析、真实 `stageInputs`、真实 `verifyDelivery`/`afterDelivery` 覆盖：三路脱敏与协调人原档保留、`INPUTS.json` UTF-8 字节数、pre 3j/post 6j 阶段切换、同源矩阵（缺省/同 profile/同 account/同 provider+model/部分配置/exec role profile/显式异构/校准降级/off/L1）、`required_rebuttal_ids` 有键与缺键回退、通过/返工动态门控、伪造/缺失/重复/路径越界/链接/缺文件引文拒收、源码与 `NORMATIVE_CONTRACT` 解算行号与归档（含同秒不覆盖、返工与空反证不归档）。
6. 运行 Validation commands 中与改动相关的检查并记录命令与结果；不得修改或弱化既有测试与变异锚点；遇到合同未定义的行为停止并报告。
7. 写执行报告；逐项说明 DoD 与证据。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t120_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：300s · 期望退出码：0
- V02（必要）：`bun test packages/hub/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V04（必要）：`bun test --max-concurrency 4 tests/broker` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`

## Definition of done
- D01：`stageInputs` 在审核回合把 JEV 报告及备份、`decisions.jsonl`、`summary.md` / `review-brief.md` 三路裸概率隐藏，当前阶段报告按同源锁输出中立靶向清单且不泄漏数字，协调人回合原档逐字节保留，`INPUTS.json` 记录脱敏后实际 UTF-8 字节数与总数，`skipped` 语义不变；证据：V02、G01；目的：审核端不再被裸概率锚定，且看不到与门控不一致的清单。
- D02：`isHomologousAuditBinding` 缺省严格保护，仅完整显式无重叠绑定证明异构，终审同时消费 `exec` 绑定与 `executionRoleProfile`；`activeJevRebuttalIdsForAudit` 为单一事实源，`inputs.ts` / 校验 / 归档共用，off/L1/异构未降级返回空，`required_rebuttal_ids` 有键不回退、缺键按阈值回退；证据：V01、V02、G01；目的：避免部分配置误判异构导致静默解锁，展示与门控零漂移。
- D03：`verifyJevAdvisoryRebuttals` 仅在拟判 `通过` 且待核销列表非空时强制逐项覆盖并点名缺失 `question_id`，`返工` 零额外负担；伪造、缺失、重复、非法路径/链接/缺文件引文被拒收；源码/测试与规范合同原文可解算精确起止行，`afterDelivery` 在通过后归档至 `evidence/jev-rebuttals-*.json` 且同秒不覆盖，返工/空反证不归档；证据：V02、V01、G01；目的：同源放行必须有可核验的仓库原文反证且留痕可复核。
- D04：`audit.json` 仅追加可选 `jev_advisory_rebuttals` 并保持 11 关键字子集与原 `required`；`turn.ts` 与 `adjudicator.ts` 的 `AUDITOR_REVIEW_ARRAY_KEYS` 同步追加且不把 `review_schema_v2` 写入白名单；`constants.ts` 两处 audit 说明、`auditParts` 与 `worker.md` audit 块写清四字段、引文/路径规则、返工不填与禁止手写 v2 标记，且提示不暴露原始概率；证据：V03、V02、G01；目的：审核端协议与提示同步，旧令牌与协议校验不回归。
- D05：所有既有门禁与包内测试不被推翻、不被修改，`ts/mutations` 活跃锚点（T01–T06 与 D06–D09/A07–A11 等）逐字保留，`AUDITOR_REVIEW_ARRAY_KEYS`/`ALLOWED_AUDITOR_REVIEW_KEYS` 与既有 `audit-forensics.ts` 8 导出签名保持兼容；证据：V03、V02、G01；目的：J3 只新增能力，不破坏既有防线与变异基准。
- D06：TypeScript 类型检查通过；证据：V01；目的：新增导出、跨文件调用与协议字段类型一致。
- D07：Broker 全量测试通过；证据：V04；目的：`audit.json` 与 `AUDITOR_REVIEW_ARRAY_KEYS` 协议消费端联动无回归。
- D08：所有修改都在允许集合内，未删除、跳过或弱化既有测试；证据：scope、review；目的：范围与测试纪律可审计。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符。
- 必须修改允许范围之外的文件（尤其 `tests/test_gate_t120_*.py`、既有测试、`ts/mutations`、`scripts/hub/schemas/audit.json` 顶层 `required`）才能继续。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 3（按 task-id 汇总，包括返工版本；本版之前已用 0 次）
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 10800（本版之前已用 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：调查与读码 300s，实现与补测 2100s，必要检查（typecheck / hub / contracts / broker）900s，最终报告 200s，余量 100s；总计不超过 3600s。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D08，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有测试与门禁基准。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function isHomologousAuditBinding(repo: string, auditStage: "4-audit-pre" | "7-audit-post"): boolean`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function activeJevRebuttalIdsForAudit(hub: Pick<Hub, "repo">, ts: PyDict, auditStage: "4-audit-pre" | "7-audit-post"): string[]`
- PS-3 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function verifyJevAdvisoryRebuttals(hub: Hub, ts: PyDict, auditStage: "4-audit-pre" | "7-audit-post", verdict: PyValue, output: PyValue): string[]`
- PS-4 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function archiveJevAdvisoryRebuttalsEvidence(hub: Hub, ts: PyDict, auditStage: "4-audit-pre" | "7-audit-post", verdict: PyValue, output: PyValue): Promise<string | null>`
- PS-5 [TYPE_SHAPE] `scripts/hub/schemas/audit.json`：`audit.json properties.jev_advisory_rebuttals: Array<{ question_id: string[2..120, pattern ^[A-Za-z0-9_.-]+$], evidence_source: string[1..260], evidence_quote: string[8..300], rebuttal_note: string[10..240] }> (additionalProperties false, required [question_id, evidence_source, evidence_quote, rebuttal_note])`

## Repo navigation

> 以下代码定位由内核在基线 `6cbc5ca588f4` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/inputs.ts`:L67-L68 — T01 至 T04 活跃变异保护的单文件遍历与目录裁剪锚点，脱敏实现不得改动这两行。（锚点：`const pruned = (name: string): boolean => INPUT_PRUNED_DIRS.some(([parent, dir])`）
- NAV-2 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/inputs.ts`:L96-L100 — 审核快照落盘、只读设置与字节清单的唯一汇合点，新增脱敏分支须保持同一只读出口。（锚点：`const dest = join(target, ...rel.split("/"));`）
- NAV-3 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/bindings.ts`:L11-L12 — 同源识别应消费已解析的岗位绑定映射，空映射是明确规定的严格同源回退。（锚点：`/** {岗位: kit_roles.hub_binding 的结果}，没配的岗位不在里面。 */`）
- NAV-4 [REUSABLE_HELPER] `ts/packages/hub/src/bindings.ts`:L40-L49 — 终审 execution 角色 profile 的现有读取入口，只返回 profile，不直接提供模型与账号字段。（锚点：`export function executionRoleProfile(repo: string): PyValue {`）
- NAV-5 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/runexec.ts`:L1585-L1588 — J2 已把校准状态与待核销编号写入任务状态，J3 应只消费这些字段而不重算校准。（锚点：`["calibration_downgraded", decision.calibrationDowngraded],`）
- NAV-6 [REUSABLE_HELPER] `ts/packages/hub/src/taskstate.ts`:L77-L82 — 动态锁开关必须复用模式读取函数，保留旧 jev_enabled 配置的回退语义。（锚点：`/** IT-06：读取 JEV 运行模式（off | advisory | gating；未显式配置时按 jev_enabled 回退）。 */`）
- NAV-7 [REUSABLE_HELPER] `ts/packages/hub/src/normative.ts`:L80-L88 — 反证引文现有定位器，首次命中的返回语义应与规范合同和源码核验口径一致。（锚点：`/**`）
- NAV-8 [REUSABLE_HELPER] `ts/packages/hub/src/audit-forensics.ts`:L1949-L1964 — 终审反证读取可复用的严格相对路径、链接防护与 Broker VFS src 前缀回退入口。（锚点：`function resolvePostFileWithSrcFallback(`）
- NAV-9 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/audit-forensics.ts`:L879-L882 — 一审取证总入口，J3 校验接入时须注意后续热修补与历史夹具早退分支。（锚点：`/** PS-6：一审（4-audit-pre）总取证入口（按冻结豁免顺序核验矩阵与扇出核销）。 */`）
- NAV-10 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/audit-forensics.ts`:L2217-L2223 — 终审所有正常核验路径的汇合点，新增反证锁不得破坏既有 A2 与 A3 返回顺序。（锚点：`/** PS-10：终审（7-audit-post）总取证入口。 */`）
- NAV-11 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/engine.ts`:L1525-L1531 — afterDelivery 内双审核阶段共用分支，反证归档应只处理通过且已核验非空记录。（锚点：`if (suffix === "4-audit-pre" || suffix === "7-audit-post") {`）
- NAV-12 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/turn.ts`:L1058-L1058 — Hub 组装审核交付物的数组字段白名单，必须与 Broker 同步加入反证字段。（锚点：`const AUDITOR_REVIEW_ARRAY_KEYS = ["defect_rulings", "stub_penetration_matrix", `）
- NAV-13 [TYPE_OR_SCHEMA_DEF] `ts/packages/broker/src/adjudicator.ts`:L4163-L4163 — Broker 侧审核数组字段白名单，只加字段不得绕过 review_schema_v2 自动打标约束。（锚点：`const AUDITOR_REVIEW_ARRAY_KEYS = ['defect_rulings', 'stub_penetration_matrix', `）
- NAV-14 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/summary.ts`:L180-L182 — 决策摘要两条泄漏格式，第二条没有 p 前缀，审核快照必须整行剔除 report-screen 提示。（锚点：`attention.push(`决策模型提示（report-screen/${s(name)} p=${pyFixed(pyFloatOf(pyItem(ans`）
- NAV-15 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/schema.ts`:L13-L15 — audit.json 新属性只能使用这十一关键字，不得加入条件必填或组合 schema 关键字。（锚点：`export const SCHEMA_KEYWORDS: ReadonlySet<string> = new Set([`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/constants.ts`:L185-L246 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-pitfall-fileurl.ts.json、ts/mutations/hub-gate-pitfall-negative.ts.json、ts/mutations/hub-gate-pitfall-remount.ts.json、ts/mutations/hub-gate-pitfall-shapes.ts.json、ts/mutations/hub-gate-pitfall-tokens.ts.js（锚点：`探针读仓库里的文件时按 process.cwd() 拼路径`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L127-L2011 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-dirty-landing.ts.json、ts/mutations/hub-i1.ts.json、ts/mutations/hub-k1.ts.json、ts/mutations/hub-k4e.ts.json、ts/mutations/hub-k7.ts.json、ts/mutations/hub-landed-ff.ts.json、ts/mutations/hub-r233.ts.json、ts/mutati（锚点：`if (pyTruthy(pyGet(pyItem(ts, "exec"), "check_ok"))) await warnDirtyLanding(this`）
- AUTO-MUT-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/inputs.ts`:L67-L68 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-inputs-prune.ts.json）：保持 L67-L68 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`if (!isLinkOrJunction(join(folder, name)) && !pruned(name)) walk(`）
- AUTO-MUT-4 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/prompt.ts`:L251-L889 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-quizs-prompt.ts.json、ts/mutations/hub-r241-prompt.ts.json、ts/mutations/hub-regression-limit.ts.json）：保持 L251-L889 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`"## 只读输入目录里的文件（内核）"`）
- AUTO-MUT-5 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/turn.ts`:L401-L401 — 禁扰内核自测变异锚点（来自 ts/mutations/station-ballot.ts.json）：保持 L401-L401 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`if (propSchema instanceof Map && schemaErrors(propSchema, parsed, `$.${propName}`）

## Rework（返工第 1 轮，内核追加）

- 基线 `c0dae5ad8b80b0d68f4ea3d57138b9d8bcd79b57` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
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
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"real worker template must contain audit role block"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t120_baseline.py::test_static_frozen_surface_schema_and_real_wiring - AssertionError: archiveJevAdvisoryRebuttalsEvidence
    assert None
     +  where None = <function search at 0x000000000145FBA0>('export\\s+function\\s+archiveJevAdvisoryRebuttalsEvidence\\s*\\(', '// 一审（4-audit-pre）反同源盲区取证防线（T115 / A1）：\n// 整文件保持行号去注释、全命中空白归一化定位、可执行断言判定、1:1 DoD 最小作弊穿透表核验与通过后取证归档。\nimport { spawnS... 反例输入: ${counterInput} -> 异常状态: ${corruptedSt}`,\n    );\n  }\n  return lines.length > 0 ? lines.join(LF) : null;\n}\n')
     +    where <function search at 0x000000000145FBA0> = re.search
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_homologous_identity_matrix_and_strict_defaults - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"account comparison is case-sensitive\n\ntrue !== false\n"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_active_ids_mode_threshold_order_and_downgrade_lock - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ []\n- [\n-   'claims_unsupported.D03',\n-   'scope_creep.D01'\n- ]\n"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_stage_inputs_three_redaction_channels_bytes_and_coordinator_passthrough - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_verify_rebuttals_coverage_duplicates_fields_and_archive_lines - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n0 !== 1\n"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_audit_prompt_documents_cover_j3_rules_and_stage_paths - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"real worker template must contain audit role block"}
    6 failed, 1 passed in 6.60s

- V01：退出码 2 ≠ 期望 0

                        Type 'Map<string, Map<string, string>>' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type 'Map<string, Map<string, string>>' is not assignable to type 'string'.
    packages/hub/test/jev-homologous-rebuttal-lock.test.ts(126,39): error TS2769: No overload matches this call.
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
        Type '[string, string]' is not assignable to type 'string'.
    packages/hub/test/jev-homologous-rebuttal-lock.test.ts(147,24): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, Map<string, string>] | [string, Map<string, Map<string, string>>])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, Map<string, string>] | [string, Map<string, Map<string, string>>], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, Map<string, string>] | [string, Map<string, Map<string, string>>]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, Map<string, string>] | [string, Map<string, Map<string, string>>]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, Map<string, string>] | [string, Map<string, Map<string, string>>]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, Map<string, string>]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'Map<string, string>' is not assignable to type 'string'.
    packages/hub/test/jev-homologous-rebuttal-lock.test.ts(154,39): error TS2769: No overload matches this call.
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
        Type '[string]' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0; 输出命中禁止模式 [1-9]\d* fail

    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [71.14ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [9.23ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [481.50ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [506.49ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [460.16ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [377.57ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [20.41ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [948.76ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [367.25ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [973.93ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [1456.53ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [807.73ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [76.82ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [7.44ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [8.05ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [6.94ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [6.09ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.55ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [90.10ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [423.84ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [350.07ms]
    
    5 tests failed:
    (fail) B7 acceptGatePre sentinel double-verification and rollback > rejects hollow dynamic test that passes under sentinel stub and rejects dynamic probe still short-circuiting [5013.02ms]
      ^ this test timed out after 5000ms.
    (fail) B7 acceptGatePre sentinel double-verification and rollback > accepts valid static+dynamic sentinel patch, locks oracle with ONLY baseline test file, and preserves legacy compatibility [5023.97ms]
      ^ this test timed out after 5000ms.
    (fail) J3 Homologous Rebuttal Lock > verifyJevAdvisoryRebuttals - missing required IDs [5.68ms]
    (fail) B8.1 & B8.2: 合同 public_surface 校验、Markdown 同步与真实 derive-json/validate > acceptContract 写入 ## Public surface（排在动态尾节前），经真实 derive-json/validate 通过，且正确处理 signature_gaps [5044.19ms]
      ^ this test timed out after 5000ms.
    (fail) B8.3 & B8.4: positiveCheck 防脑补、acceptGatePre 拒收与完整回滚 > acceptGatePre 拒收私造导出并走 rollbackAfterCommit 完整回滚，干净补丁则通过 [5018.34ms]
      ^ this test timed out after 5000ms.
    
     306 pass
     5 fail
     2 errors
     3378 expect() calls
    Ran 311 tests across 20 files. [245.45s]

## Rework（返工第 2 轮，内核追加）

- 基线 `3de83f6c3576205450d8d4eeb8de9256db4c0f22` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            tail = _tail(output, 12)
            if timed_out:
                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 超时（{timeout}s）: {tail}")
        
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
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"OUTPUT_SPECS.audit: missing rule draft/review.json"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_homologous_identity_matrix_and_strict_defaults - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"account comparison is case-sensitive\n\ntrue !== false\n"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_active_ids_mode_threshold_order_and_downgrade_lock - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ []\n- [\n-   'claims_unsupported.D03',\n-   'scope_creep.D01'\n- ]\n"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_stage_inputs_three_redaction_channels_bytes_and_coordinator_passthrough - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_verify_rebuttals_coverage_duplicates_fields_and_archive_lines - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n0 !== 1\n"}
    FAILED tests/test_gate_t120_baseline.py::test_dynamic_audit_prompt_documents_cover_j3_rules_and_stage_paths - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"OUTPUT_SPECS.audit: missing rule draft/review.json"}
    5 failed, 2 passed in 2.96s

- V01：退出码 2 ≠ 期望 0

        Type '[string, string]' is not assignable to type 'string'.
    packages/hub/test/jev-homologous-rebuttal-lock.test.ts(103,39): error TS2769: No overload matches this call.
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
        Type '[string]' is not assignable to type 'string'.
    packages/hub/test/jev-homologous-rebuttal-lock.test.ts(127,39): error TS2769: No overload matches this call.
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
        Type '[string, string]' is not assignable to type 'string'.
    packages/hub/test/jev-homologous-rebuttal-lock.test.ts(155,39): error TS2769: No overload matches this call.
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
        Type '[string]' is not assignable to type 'string'.


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：attempt-001 到 attempt-002 的失败检查数由 3 个降为 2 个，strictlyDecreasingFailures=true 且 hasRegression=false。上一轮已修正公开同步签名、路径与归档接线等问题，候选主体可继续增量修复，无需断链重置。
- 已证伪路径（禁止重走）：
  - attempt-001（G01）：首轮实现公开签名、同源锁、三路脱敏、反证归档及审核提示接线，但真实 worker 模板与提示入口未同时满足。（证据：real worker template must contain audit role block）
  - attempt-002（G01）：沿用首轮候选修正公开签名、模板角色块、归档位置和部分脱敏逻辑；同源大小写、active IDs、三路脱敏、真实归档及 OUTPUT_SPECS 规则仍有失败。（证据：OUTPUT_SPECS.audit: missing rule draft/review.json）
