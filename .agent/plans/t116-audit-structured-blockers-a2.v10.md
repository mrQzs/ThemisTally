# TASK: t116-audit-structured-blockers-a2

## Identity
- plan_version: 10
- repository: ThemisTally
- base_sha: df6aa9b6ad4996fea02612194732ee6ed3ae56d2
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
为审核端（一审 `4-audit-pre` 与终审 `7-audit-post`）建立 A2 退单反证锁：在 `scripts/hub/schemas/audit.json` 新增可选 `structured_blockers` 三要素 Schema 并完成 Broker/Hub 双端草稿白名单闭环；在 `ts/packages/hub/src/audit-forensics.ts` 按冻结公开签名实现 `verifyStructuredBlockers`、`verifyAuditPostForensics` 与 `formatVerifiedStructuredBlockers`，强制每条返工阻塞项绑定规范合同原文、真实目标行号与具体反例/异常状态推演，硬拦截纯命名/函数拆分/风格/类型已非空时的防御性判空等品味挑刺，并完成 A1 空心门禁行的双向对账；在 `engine.ts` 把 A2 核验接入一审与终审（`contract_checks` 与 `whitebox_mutate` 两条路径）并在 `afterDelivery` 把带精确 `file:L<start>-L<end>` 与反例输入的结构化阻塞项合并进 `ts.audit_history`；同步 `constants.ts`、`prompt.ts`、`scripts/hub/worker.md` 的审核端提示面并保持 T111/T112/T113/T115 既有断言与静态令牌零回归；同时按 PS-12..PS-33 保持 Broker/Hub 测试入口的构造、RPC 参数、错误码与归因前缀稳定不变。

## Non-goals
- 不实现 A3 的 `equivalence_rulings`、`gate_post_schema_v2`、`equivalent_declarations`；本片只允许终审指出现存 `equivalent` 变异声明的逻辑漏洞（`EQUIVALENT_MUTANT_FALLACY`）。
- 不修改 `scripts/hub/schemas/gate.json`、`scripts/hub/schemas/planner.json`、`scripts/hub/schemas/contract.json`、`ts/packages/hub/package.json`、`ts/packages/hub/src/normative.ts`、`ts/packages/hub/src/gatepost.ts`、`ts/packages/hub/src/mutation-quota.ts`、`ts/packages/hub/src/index.ts` 或任何 `ts/mutations/*.ts.json`。
- 不改任何既有 `tests/test_gate_t*_baseline.py`，不改 `desktop/web/tests/page-app.test.tsx` 与 `desktop/web/tests/readonly2-app.test.tsx` 的前端过渡用例，不修改既有 A1 测试 `ts/packages/hub/test/audit-pre-stub-matrix.test.ts` 与 `ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts`。
- 不改变 T115/A1 的通过后归档行为、矩阵八键外包装、返工归档豁免、`review_schema_v2` 由内核自动打标的协议（工人手写 `review_schema_v2` 仍被双端拒收），不把 `review_schema_v2` 加进任何草稿白名单。
- 不改变 PS-12..PS-33 冻结的 Broker/Hub 测试入口签名、`VALIDATION_REJECTED` 错误码与 `draft/review.json:` 归因前缀，不改 `ts/packages/broker/src/ticket.ts`、`ts/packages/broker/src/control-db.ts`、`ts/packages/broker/src/ipc.ts`、`ts/packages/hub/src/delivery.ts`、`ts/packages/contracts/src/quizs/v2-tools.ts`、`ts/packages/base/src/jcs.ts`。
- 不改变非审核角色（planner/contractor/gate）的提示词与常量值，不改动不相关行为，不新增依赖或升级依赖。

## Repository facts
- 入口与调用链：
  - `scripts/hub/schemas/audit.json`：顶层 `additionalProperties: false`、`required: ["letter","report","state"]`，现有可选属性 `defect_rulings`、`stub_penetration_matrix`、`fanout_review_checks`、`review_schema_v2`；11 关键字子集约束在 `ts/packages/hub/src/schema.ts` 的 `SCHEMA_KEYWORDS`（`type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`），`additionalProperties` 只能是 `false`，`pattern` 只能是 ASCII 且不得含 `(?P...)`。
  - `ts/packages/broker/src/adjudicator.ts`：auditor 终审交付校验在 `validateTerminalDeliverables`（约 4163–4183 行定义 `AUDITOR_REVIEW_ARRAY_KEYS` 与 `ALLOWED_AUDITOR_REVIEW_KEYS` 并读 `draft/review.json` 校验未知键；约 4394–4398 行把数组键拷进 `extra`；约 4552–4558 行把 schema 错误按 `AUDITOR_REVIEW_ARRAY_KEYS.some((k) => err.includes('/' + k))` 归因为 `draft/review.json: ${err}`）；`validateTerminalDeliverables` 返回错误串后在 `executeMailSend`（约 3930–3942 行）包成 `V2ToolResultEnvelope { ok: false, code: "VALIDATION_REJECTED", retryable: true, error: { message: 该错误串 } }` 且不迁移 attempt 状态；合法 terminal `mail_send` 在约 4045–4100 行把 `attempts.status` 置为 `"FINALIZED"` 并写 `outbox`（`is_terminal = 1`）。`BrokerAdjudicator` 公开入口：`constructor(options: BrokerAdjudicatorOptions)`（约 652 行）、`registerAttempt(ctx: AttemptContext): void`（约 664 行）、`async handleRpc(method: string, params: Record<string, unknown>, peer: PeerIdentity): Promise<RpcResponseEnvelope>`（约 738 行，switch `worker.bootstrap` → `handleBootstrap`、`worker.tool` → `handleTool`）；`worker.bootstrap` 参数为 `{ ticket, pid, process_start_id, launch_manifest_sha256 }`（约 755–760 行），成功返回 `{ result: { accepted: true, attempt_id, launch_manifest_sha256, lease_deadline_mono_ms, remaining_turn_ms, manifest } }`（约 830–838 行）；`worker.tool` 参数含 `attempt_id / kernel_epoch / fence / call_id / accepted_response_id / call_index / operation_key / tool / arguments`（约 983–1000 行）。
  - `ts/packages/broker/src/ticket.ts`：`export function issueLaunchTicket(controlDb, params: { attemptId, kernelEpoch, grantManifestSha256, ttlMs? }): IssuedTicket`（返回含 `plaintextToken`）；`ts/packages/broker/src/control-db.ts`：`ControlDb.open(dbPath, options?)`、`getTerminalOutboxMessage(attemptId): OutboxMessageRow | undefined`（行含 `body_json: string`）、`sha256Prefixed(data: string | Uint8Array): string`；`ts/packages/broker/src/ipc.ts`：`PeerIdentity { clientPid, processStartId }`、`RpcResponseEnvelope { result, state_version, event_seq }`；`ts/packages/contracts/src/quizs/v2-tools.ts`：`V2ToolResultEnvelope { schema_version, call_id, ok, code, retryable, data, error: { message, details? } | null, artifact_ids, audit_event_seq }`，`V2ToolResultCode` 含 `"OK"` 与 `"VALIDATION_REJECTED"`；`ts/packages/base/src/jcs.ts`：`canonicalJson(value: unknown): string`。既有 Broker 测试夹具模式见 `ts/tests/broker/gate-post-schema.test.ts`（`ControlDb.open(join(dir, ".agent", "control.db"))`、插入 `tasks/sessions/attempts/outbox/inbox` 行、`new BrokerAdjudicator({ controlDb, repoRoot, kernelEpoch, hubSchemasDir })`、`registerAttempt({ manifest, launchManifestSha256, roots: { src, build, tmp, draft }, turnDeadlineMonoMs, requireRoleSchemaValidation: true })`、`issueLaunchTicket` + `worker.bootstrap` + `worker.tool mail_send`）。
  - `ts/packages/hub/src/turn.ts`：`export function readDraftDeliverable(v2Role: V2Role, draftDir: string, outboxBodyJson: string | null, workspaceDir: string): PyValue`（约 792 行）；`v2Role === "auditor"` 分支（约 1054–1113 行）定义同构的 `AUDITOR_REVIEW_ARRAY_KEYS` 与 `ALLOWED_AUDITOR_REVIEW_KEYS`，逐键拒收未知键，对数组键做 `Array.isArray` 校验后 `out.set(...)`，最后 `out.set("review_schema_v2", true)`；`ts/packages/hub/src/delivery.ts` 的 `export function deliveredOutput(role: string, delivered: PyValue, adapter = "quizs", audit: PyValue = null): [PyValue, string | null]`（约 92 行）用 `roleSchema("audit")` 与 `schemaErrors` 复核同一份 `audit.json`。
  - `ts/packages/hub/src/audit-forensics.ts`（A1 已落地）：现导出恰 8 个函数（PS-1..PS-8，见 `## Public surface`）；`loadContractDodSpecs` 读 `contractPaths(hub, ts)` 的 md/json，返回 `{ normativeBody, dodSection, dodList, error }`（`normativeBody = stripRepoNavigationIfPresent(extractNormativeContract(mdText))`）；`verifyAuditPreForensics` 现顺序为「热修补 `ts.oracle.hotfix_diff` 无条件返回 `[]` → `report` 键且无 `review_schema_v2`、无矩阵/扇出键的历史直调豁免返回 `[]` → 矩阵 → 扇出」；`verifyStubPenetrationMatrix` 用 `blockerMentionsDodId` 在 `阻塞项` 与 `output.structured_blockers` 的嵌套字符串里按边界正则扫描 `dod_id`；`resolveStubPenetrationRows` 与 `archiveStubPenetrationEvidence(hub, ts, fields, output)` 已冻结（PS-7/PS-8）。
  - `ts/packages/hub/src/engine.ts`：`verifyDelivery` 的 `4-audit-pre` 行为 `dodCoverageProblems(...).concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output))`；`7-audit-post` 先拦非空 `stub_penetration_matrix`，再按 `gatePostModeOf(ts)` 分 `contract_checks`（末尾 `return [];`）与 `whitebox_mutate`（有 `postDefects` 时 `return this.verifyAuditPostDefectRulings(...)`；否则检查 `strayRulings` 后落到函数末尾 `return []`）两条路径。`afterDelivery` 已经 `let filteredPostBlockers: string | null = null;` 合并 CONFIRMED/DISMISSED，再在 `if (suffix === "4-audit-pre" || suffix === "7-audit-post")` 块里构造 `histEntry` 并在 `if (filteredPostBlockers !== null) histEntry.set("blockers", filteredPostBlockers);` 后 `appendTo(ts.get("audit_history") as PyValue, histEntry);`；`4-audit-pre` 的 `auditPre` 更新在历史记录块之后。
  - 活跃变异锚点：`ts/mutations/hub-i1.ts.json` 钉住 `engine.ts` 的 D06（`if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];`）、D07（`if (suffix === "4-audit-pre") return dodCoverageProblems(`）、D08（`if (pyEq(verdict, "通过") && pyTruthy(defects())) {`）、D09（`const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects"); // 照 Python 短路：结论不是“通过”就不读`）与 A07–A11（`appendTo(ts.get("audit_history") as PyValue,`、`["blockers", pyGet(fields, "阻塞项", "")]`、`.set("contract_sha256", pyGet(pyItem(ts, "contract"), "sha256")).set("oracle_sha", pyGet(pyItem(ts, "oracle"), "sha"));`、`if (pyEq(pyGet(fields, "结论"), "返工")) auditPre.set("fails", pyIntOf(pyGet(auditPre, "fails", 0n)) + 1n);`、`if (suffix === "7-audit-post") dict(pyItem(ts, "audit_post"), "update")`）；`ts/mutations/*.ts.json` 另有大量锚点分别落在 `turn.ts`（`hub-budget-stop.ts.json` 等）、`constants.ts`（`exec-quizs-f1.ts.json`、`hub-audit-example.ts.json`）、`prompt.ts`（`hub-d1.ts.json`、`hub-audit-example.ts.json`、`hub-budget-stop.ts.json` 等），本片已声明 `PRESERVE_MUTATION_SPEC_ANCHORS` 豁免并逐字保留这些锚点行。
  - 提示面：`ts/packages/hub/src/constants.ts` 的 `OUTPUT_SPECS.audit`（单行 `  audit: "..."`，约 192 行）与 `ROLE_EXTRA_OUTPUT.audit`（多行字符串拼接，约 200 行）；`ts/packages/hub/src/prompt.ts` 的 `turnPrompt` 内 audit 草稿清单（约 526 行）与 `auditParts`（约 746 行起，一审分支以 `if (stage === "4-audit-pre")` 开始，一审节点切片截止于 `  const listed =`，终审分支含 `## 门禁端举证的候选缺陷（逐条按 defect_rulings 裁定）` 段）；`scripts/hub/worker.md` 的 `<!-- 角色:audit -->` 块。
  - 既有测试与兼容锚点：`tests/test_gate_t115_baseline.py` 去注释后断言 `audit-forensics.ts` 导出声明 `len >= 8` 且 PS-1..PS-8 逐字等于冻结签名、`adjudicator.ts`/`turn.ts` 的 `ALLOWED_AUDITOR_REVIEW_KEYS` 定义不含 `review_schema_v2`、`engine.ts` 保留 `.concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output))` 与 D06/D08/D09/`auditPre.set("verdict", ...)` 锚点、`constants.ts` 的 `^  audit:` 单行与 `worker.md` audit 块旧令牌、`auditParts` 一审节点旧令牌；`tests/test_gate_t111_baseline.py` 断言 `ROLE_EXTRA_OUTPUT.audit` 含 `defect_rulings`/`CONFIRMED_CONTRACT_BUG`/`deselected_mutations_ok`、`OUTPUT_SPECS.audit` 含 `defect_rulings`、运行时 `turnPrompt` 一/终审旧令牌齐全且不含“有缺陷时不能判通过”；`tests/test_gate_t112_baseline.py` 用正则 `\bplanner:\s*("...")\s*,\s*\n\s*contract:` 与 `\bcontract:\s*("...")\s*,\s*\n\s*gate:` 提取 `constants.ts` 并断言 `package["exports"]` 的 `./navigation` 与 `./audit-forensics`；`tests/test_gate_t113_baseline.py` 断言修改 `audit.json` 时 `adjudicator.ts` 与 `turn.ts` 至少其一在 `allowed_modified_files`（本片两者都在）、`adjudicator.ts` 保留 `fanout_waivers` 与错误归因、`engine.ts` 含 `fanout_audit_warnings` 与 `4-audit-pre`；`ts/packages/hub/test/audit-pre-stub-matrix.test.ts` 直调 `verifyStubPenetrationMatrix`（含嵌套对象 `structured_blockers` 夹具）与 `verifyAuditPreForensics`（无 `review_schema_v2`、无 `stub_penetration_matrix` 键的 `返工` 旧夹具）必须继续通过；`ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts` 约 521 行的 `reworkEngine.workerJob` 夹具返回不带 `review_schema_v2`、不含 `structured_blockers` 键的 output Map，必须继续通过并在 `afterDelivery` 写出原样合并的 `audit_history`。
- 工具链与锁文件：TypeScript 6.0.3 + Bun 1.4.2 单一工作区；依赖安装 cwd 为 `ts`（`bun install --frozen-lockfile`），锁文件 `ts/bun.lock` 提交、`ts/node_modules` 不提交；`bun run typecheck` 为 `tsc -p tsconfig.json`；hub 测试是 `bun:test` 风格，位于 `ts/packages/hub/test/`。合同 `dependency_changes: forbidden`。
- 基线检查（合同端已核对，执行端不必动手前重跑整套测试，基线检查记录由内核在执行前生成）：上述静态锚点行已在当前源码逐条核实存在；本片不推翻任何既有 `tests/test_gate_t*_baseline.py` 断言与两个前端测试的“（过渡）”用例，也不改任何既有测试文件；新门禁测试 `tests/test_gate_t116_baseline.py` 由门禁端稍后编写、内核做成基线提交，基线上应失败（G01）。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/audit.json
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/audit-forensics.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/constants.ts
  - scripts/hub/worker.md
  - ts/packages/hub/test/audit-structured-blockers.test.ts
- allowed_new_files:
  - ts/packages/hub/test/audit-structured-blockers.test.ts
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t116_*.py, tests/test_gate_t*_baseline.py, ts/mutations/*.ts.json, scripts/hub/schemas/gate.json, scripts/hub/schemas/planner.json, scripts/hub/schemas/contract.json, ts/packages/hub/package.json, ts/packages/hub/src/normative.ts, ts/packages/hub/src/gatepost.ts, ts/packages/hub/src/mutation-quota.ts, ts/packages/hub/src/index.ts, desktop/web/tests/page-app.test.tsx, desktop/web/tests/readonly2-app.test.tsx, ts/packages/hub/test/audit-pre-stub-matrix.test.ts, ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 1. `scripts/hub/schemas/audit.json`（11 关键字子集）
- 保持现有 CRLF 行尾风格、顶层 `required` 仍恰为 `["letter","report","state"]`、顶层与各 items 的 `additionalProperties: false`；既有 `letter`、`report`、`state`、`defect_rulings`、`stub_penetration_matrix`、`fanout_review_checks`、`review_schema_v2` 的字段、枚举、长度与描述不变。
- 顶层 `properties` 仅追加一个可选属性 `structured_blockers`：`type: "array"`，带 `description`；`items` 为 `type: "object"`、`additionalProperties: false`、`required` 恰为九字段 `["blocker_id","return_target","blocker_kind","clause_or_mutant_id","normative_quote","target_file","target_quote","counterexample_input","corrupted_state"]`，`properties` 恰含：
  - `blocker_id`：`type: "string"`、`pattern: "^B[1-9][0-9]*$"`、带 `description`（不设 `maxLength`）。
  - `return_target`：`type: "string"`、`enum: ["规划端","合同端","门禁端","战后门禁","执行端"]`、带 `description`（说明去重集合须与信件 `退回` 栏完全一致）。
  - `blocker_kind`：`type: "string"`、`enum: ["UNMET_CONTRACT_CLAUSE","COUNTEREXAMPLE_TRACE","EQUIVALENT_MUTANT_FALLACY"]`、带 `description`（说明三要素分类）。
  - `clause_or_mutant_id`：`type: "string"`、`minLength: 1`、`maxLength: 200`、带 `description`（前两类填合同条款编号或六个固定节令牌，第三类填 mutation-spec 里 `equivalent` 变异 `name`）。
  - `normative_quote`：`type: "string"`、`minLength: 8`、`maxLength: 300`、带 `description`（说明规范合同精确原文子串；退战后门禁推翻伪等价可填 `MUTATION_EQUIVALENCE_CHALLENGE`）。
  - `target_file`：`type: "string"`、`minLength: 1`、`maxLength: 260`、带 `description`（说明 `MISSING_FILE`/`HOLLOW_OR_MISSING_ASSERTION`/`NORMATIVE_CONTRACT`/`PLAN_REPORT` 等哨兵与相对路径）。
  - `target_quote`：`type: "string"`、`minLength: 6`、`maxLength: 300`、带 `description`（说明 `MISSING_FILE` 时固定 `MISSING_TARGET`，空心哨兵成对填 `HOLLOW_OR_MISSING_ASSERTION`）。
  - `counterexample_input`：`type: "string"`、`minLength: 6`、`maxLength: 240`、带 `description`（说明具体反例输入/调用参数/区分变异体的输入，禁空泛套话、禁以 `-` 或 `+` 开头、禁代码围栏与 diff 行）。
  - `corrupted_state`：`type: "string"`、`minLength: 8`、`maxLength: 260`、带 `description`（说明由反例输入导致的错误返回/异常/状态损坏/空心测试假绿推演，禁以 `-` 或 `+` 开头）。
- 整个 schema 不得出现 `oneOf`、`anyOf`、`allOf`、`minItems`、`maxItems`、`minimum`、`maximum`、`default`、`patternProperties` 等子集外关键字；`pattern` 只能 ASCII 且不含 `(?P...)`；非空/1..20/唯一 ID/集合对账等数组级约束全部由运行时核验器负责（不得用 `minItems`/`maxItems`）。
- `review_schema_v2` 保持原样（`type: "boolean"`、`const: true`），仍不得进入 Broker/Hub 草稿白名单。

### 2. Broker 与 Hub 双端草稿协议
- `ts/packages/broker/src/adjudicator.ts`：只把 `AUDITOR_REVIEW_ARRAY_KEYS` 扩为 `['defect_rulings', 'stub_penetration_matrix', 'fanout_review_checks', 'structured_blockers'] as const`；`ALLOWED_AUDITOR_REVIEW_KEYS` 仍由 `['conclusion','return_to','blockers','downstream_notes', ...AUDITOR_REVIEW_ARRAY_KEYS]` 组成且不得出现 `'review_schema_v2'`。`draft/review.json` 顶层未知键仍按原样拒收并归因 `draft/review.json: unexpected property "…"`；`structured_blockers` 值原样进入 `extra`（不在 Broker 侧吞掉 `null`/非数组/非法子字段），由 `audit.json` 的 Ajv 校验拒收，错误信息按既有 `AUDITOR_REVIEW_ARRAY_KEYS.some((k) => err.includes('/' + k))` 归因为 `draft/review.json: ${err}`（因此 `blocker_kind` 非法枚举、缺必填九字段、子对象额外键、`null` 数组、长度越界都必须带 `draft/review.json:` 前缀）。
- `ts/packages/hub/src/turn.ts`（`readDraftDeliverable` 的 `v2Role === "auditor"` 分支）：只把 `AUDITOR_REVIEW_ARRAY_KEYS` 同样追加 `"structured_blockers"`；白名单不得含 `"review_schema_v2"`；`structured_blockers` 出现在 `review.json` 时若为 `undefined` 跳过、否则必须 `Array.isArray` 为真（`null`、字符串、对象一律 `return null`），通过后 `out.set("structured_blockers", rawArr)`；其余校验与 `out.set("review_schema_v2", true)` 不变。
- 双阶闭环：合法 `structured_blockers` 经 `readDraftDeliverable("auditor", draft, mail, root)` 组装出的 output（含 `review_schema_v2: true` 与逐行 Map 化数组）必须零报错通过 `deliveredOutput("audit", out)`；空数组/缺省同样通过。历史三字段 `{conclusion, return_to, blockers}` 仍按原行为通过 Broker 与 Hub。

### 2.1 Broker/Hub 测试入口冻结契约（PS-12..PS-33，门禁正例探针与执行端共同只读）
- `ts/packages/broker/src/adjudicator.ts` 的 `BrokerAdjudicator` 类、构造函数、`registerAttempt`、`handleRpc` 以及 `BrokerAdjudicatorOptions`、`AttemptContext`、`AttemptRoots` 的形状冻结为 PS-12..PS-18：构造用 `new BrokerAdjudicator({ controlDb, repoRoot, kernelEpoch, hubSchemasDir })`；注册用 `registerAttempt({ manifest, launchManifestSha256, roots: { src, build, tmp, draft }, turnDeadlineMonoMs, requireRoleSchemaValidation: true })`。本片只允许改该文件 `AUDITOR_REVIEW_ARRAY_KEYS` 一行，上述构造、注册与 RPC 分发行为不得改动。
- 门禁正例探针可以照 `ts/tests/broker/gate-post-schema.test.ts` 的既有夹具模式（`ControlDb.open(join(dir, ".agent", "control.db"))`、建目录与 `draft/report.md`/`draft/state.md`/`draft/review.json`、插入 `tasks/sessions/attempts/outbox/inbox` 行、`canonicalJson` + `sha256Prefixed` 计算 `launchManifestSha256`）构造合法 `V2LaunchManifest`：
  1. `const ticket = issueLaunchTicket(controlDb, { attemptId, kernelEpoch, grantManifestSha256: manifestSha })`（PS-23/PS-24）；
  2. `await adjudicator.handleRpc("worker.bootstrap", { ticket: ticket.plaintextToken, pid: process.pid, process_start_id, launch_manifest_sha256: manifestSha }, peer)`，其中 `peer: PeerIdentity = { clientPid: process.pid, processStartId: process_start_id }`（PS-19、PS-28）；响应 `RpcResponseEnvelope.result` 为 `{ accepted: true, attempt_id, launch_manifest_sha256, lease_deadline_mono_ms, remaining_turn_ms, manifest }`；
  3. `await adjudicator.handleRpc("worker.tool", { attempt_id, kernel_epoch: kernelEpoch, fence: 1, call_id, accepted_response_id: "resp_1", call_index: 0, operation_key, tool: "mail_send", arguments: { to: "womovie-c8", kind: "DELIVERY", disposition: "DELIVERED", summary, verification, deviation: "无", decision_needed: "无", evidence_ids: [], in_reply_to: null, candidate_manifest_sha256: null, commit_oid: null } }, peer)`（PS-20）；响应 `result` 为 `V2ToolResultEnvelope`（PS-30）。
- 第一阶拒收错误形状（PS-21，执行端不得改错误码与归因前缀）：`result.ok === false`、`result.code === "VALIDATION_REJECTED"`、`result.retryable === true`、`result.error.message` 以 `draft/review.json: ` 开头——`structured_blockers` 缺失必填九字段之一、`blocker_kind`/`return_target` 非法枚举、`blocker_id` 不合 `^B[1-9][0-9]*$`、`structured_blockers` 为 `null`、子对象额外键、长度越界均走 Ajv 错误串 `/structured_blockers...` 归因；顶层未知键（含工人手写 `review_schema_v2`）为 `draft/review.json: unexpected property "<key>"`；`await controlDb.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId)` 的 `status` 保持 `"RUNNING"`。
- 第一阶接收形状（PS-22）：`result.ok === true`、`result.code === "OK"`、`result.retryable === false`、`result.data` 含 `{ accepted: true, terminal: true, msg_id, receipt_id, event_seq }`，attempt `status` 变为 `"FINALIZED"`；`controlDb.getTerminalOutboxMessage(attemptId)`（PS-25/PS-26）返回的 `body_json` 传给 `readDraftDeliverable("auditor", draftDir, outboxBodyJson, srcDir)`（PS-31，`srcDir` 为工作区根）得到 output：保留 `structured_blockers` 原数组（每元素为 `Map`）并自动带 `review_schema_v2: true`，`deliveredOutput("audit", out)`（PS-32）返回 `[out, null]`；`structured_blockers` 为 `null`/字符串/对象时 `readDraftDeliverable` 返回 `null`。
- 表结构（`tasks`、`sessions`、`attempts`、`outbox`、`inbox`、`launch_tickets`）及 `ControlDb.open`、`issueLaunchTicket`、`PeerIdentity`、`RpcResponseEnvelope`、`V2ToolResultEnvelope`、`canonicalJson`、`sha256Prefixed` 属基线既有公开行为（PS-23..PS-30、PS-33），本片不得改动。

### 3. 公开模块 `ts/packages/hub/src/audit-forensics.ts`（Public surface 冻结 PS-1..PS-11）
- 导出的顶层函数恰为 `## Public surface` 列出的 11 个（PS-1..PS-8 保持现有精确签名与现有行为一字不改；PS-9、PS-10、PS-11 为新增），每个 `export function …` 声明必须单行书写，逐字等于对应 `exact_signature`；文件内不得出现第 12 个 `export`（含 `export type/interface/const/class/default`、`export { … }`、`export *`），其余辅助函数/接口一律模块内私有（不加 `export`）。
- `verifyStructuredBlockers(hub, ts, suffix, verdict, fields, output)`：A2 总核验器，规则见第 4–11 节，返回错误字符串数组，全部通过返回 `[]`。
- `verifyAuditPostForensics(hub, ts, suffix, verdict, fields, output)`：终审总取证入口，行为等价于以同一组参数调用 `verifyStructuredBlockers`（终审调用时 `suffix` 为 `"7-audit-post"`），不额外增减规则。
- `formatVerifiedStructuredBlockers(hub, ts, suffix, output)`：见第 12(d) 节；不读 `fields`、不判定结论，`suffix` 不改变输出文本。
- 实现必须复用既有私有逻辑（`loadContractDodSpecs` 扩展结果、`readGitBlobText`、`firstLinkComponent`、`stripRepoNavigationIfPresent`、`extractNormativeContract`、`locateNormalizedSubstring`、`assertNoCodeLeak`、`splitReturnNames`），不得在别处复制一份规范合同解析或改动 `normative.ts`。

### 4. `verifyStructuredBlockers` 触发、互斥与旧夹具豁免（精确判定顺序）
1. 取 `raw = output instanceof Map ? output.get("structured_blockers") : undefined`。若 `raw !== undefined && !Array.isArray(raw)`（包含显式 `null`）→ 返回单条错误，消息含 `structured_blockers 必须是数组`。
2. 若 `verdict` 等于 `"通过"`：`Array.isArray(raw) && raw.length > 0` → 返回单条错误，消息含 `结论为通过时 structured_blockers 必须省略或为空数组`；否则（缺省、`undefined` 或空数组）返回 `[]`。
3. 若 `verdict` 不等于 `"返工"`（也不是 `"通过"`）→ 返回 `[]`。
4. `verdict` 等于 `"返工"` 时先判定旧夹具豁免：`!pyTruthy(pyGet(output, "review_schema_v2")) && !(output instanceof Map && output.has("structured_blockers"))` 为真 → 立即返回 `[]`（兼容 T111/A1 的历史 Engine 直调夹具；只有既无 `review_schema_v2` 又无 `structured_blockers` 键时才豁免，显式传键但未打 v2 的 output 不豁免）。注意 `output` 非 Map（如 `null`/`{}` 普通对象）也落入本豁免。
5. 否则要求 `structured_blockers` 为数组且长度 1..20：缺键/`undefined`/空数组 → 返回单条错误，消息含 `判定返工时必须填写非空的 structured_blockers 数组`；`raw.length > 20` → 返回单条错误，消息含 `structured_blockers 至多 20 条`。
6. 之后对每条逐行核验（第 5–11 节）；错误逐条累积返回，不得遇到第一条就吞掉其余检查。

### 5. 行级字段校验
- 每个元素必须是 `Map`，否则报错含 `structured_blockers[i] 必须是对象`。
- 九个字段必须存在且为字符串（缺失或非字符串报错含 `structured_blockers[i] 缺少字符串字段 <key>`）；去空白后不得为空。长度按 Unicode 码点核验：`blocker_id` 匹配 `/^B[1-9][0-9]*$/`；`clause_or_mutant_id` 1..200；`normative_quote` 8..300；`target_file` 1..260；`target_quote` 6..300；`counterexample_input` 6..240；`corrupted_state` 8..260；越界或 `blocker_id` 不合格式报错并点名字段。
- `blocker_id` 全数组唯一，重复报错含 `structured_blockers 中存在重复的 blocker_id`。
- `blocker_kind` 必须是 `UNMET_CONTRACT_CLAUSE`、`COUNTEREXAMPLE_TRACE`、`EQUIVALENT_MUTANT_FALLACY` 之一，否则报错含 `blocker_kind 取值非法`。
- `return_target` 必须是 `规划端`、`合同端`、`门禁端`、`战后门禁`、`执行端` 之一；当 `suffix === "4-audit-pre"` 时只允许 `规划端`、`合同端`、`门禁端`，出现 `战后门禁` 或 `执行端` 报错含 `一审（4-audit-pre）的 structured_blockers.return_target 只能退回 规划端/合同端/门禁端`。

### 6. 退回目标集合精确对账
- `headerTargets` = `splitReturnNames(pyStrValue(pyGet(fields, "退回", "")))` 的每项 `trim()` 后去掉空串与 `"无"` 组成的 Set；`blockerTargets` = 各行 `return_target.trim()` 组成的 Set。
- 两个 Set 必须完全相等（成员与数量都一致，分隔符 `、`/`，`/`,`/`/`/空白混合均可由 `splitReturnNames` 归一）；不等时返回错误，消息含 `structured_blockers 的 return_target 集合与信件 退回 栏不一致` 并列出两边集合内容。

### 7. A1 空心门禁行双向对账（4-audit-pre）
- 在 `suffix === "4-audit-pre"` 且本次未走第 4 节旧夹具豁免时：读取 `output.stub_penetration_matrix`（若为数组），对每个 Map 行，若 `killing_test_file`、`killing_test_line_or_case`、`killing_assertion_quote` 任一项 `trim()` 等于 `HOLLOW_OR_MISSING_ASSERTION`，取其 `dod_id.trim()`（非空），要求存在至少一条结构化阻塞项满足 `return_target === "门禁端"` 且 `clause_or_mutant_id.trim() === dod_id`；否则返回错误，消息含 `stub_penetration_matrix 中 ${dodId} 标记了 HOLLOW_OR_MISSING_ASSERTION` 与 `structured_blockers 必须有一条 return_target="门禁端" 且 clause_or_mutant_id="${dodId}" 的阻塞项`。
- 本闭环不替代 A1 既有 `blockerMentionsDodId` 自由文本扫描（两条都保留）：只在 `阻塞项` 里文字点名 `dod_id` 或只写了别的 `clause_or_mutant_id` / 别的 `return_target` 都不能通过本闭环。

### 8. 生效合同加载、合法条款 ID 集合与 `normative_quote` 反查
- 合同读取：与 A1 一致，用 `contractPaths(hub, ts)` 取 `[mdPath, jsonPath]`；`ts.contract` 缺有效 `key`、md/json 缺失或 JSON 非法 → 返回显式错误（消息含 `读不到生效合同`），不得当作空合同放行。读取合同 md/json、规划报告、`mutation-spec.json`（回退路径）与目标文件前，先对从 `hub.repo` 到目标文件的每个路径组件用 `firstLinkComponent` 做链接检查，命中符号链接/重解析点时报错含 `符号链接或重解析点`（且不得读取目标内容）。
- `normativeBody = stripRepoNavigationIfPresent(extractNormativeContract(mdText))`（自动剥离 `## Repo navigation`、`## Rework`、`## Retry`、`## Tombstone`、`## Gate Compat`、`## 站主决定`；`stripRepoNavigationIfPresent` 作幂等防线）。
- 合法条款 ID 集合 = 派生合同 JSON 的 `definition_of_done[].id` ∪ `public_surface` 的 `surface_id`（兼容数组形态 `public_surface[].surface_id` 与对象形态 `public_surface.items[].surface_id`，并并入 `ts.contract.public_surface.items[].surface_id` 中出现的字符串）∪ `checks[].id` ∪ 六个固定节令牌 `BEHAVIOR_CONTRACT`、`FORBIDDEN`、`SCOPE`、`STOP_CONDITIONS`、`VALIDATION_COMMANDS`、`PLAN_GOAL`。
- 无结构旧夹具放宽：仅当上述三处（DoD、public_surface、checks）一个 ID 都取不到时，分支 ①/② 允许 `clause_or_mutant_id` 匹配 `/^D\d+$/` 或 `/^V\d+$/`；分支 ③ 永不放宽。
- 分支 ①（`UNMET_CONTRACT_CLAUSE`）与分支 ②（`COUNTEREXAMPLE_TRACE`）：
  - `clause_or_mutant_id.trim()` 必须属于合法条款 ID 集合（或上述旧夹具放宽形态），否则报错含 `clause_or_mutant_id` 与 `不在生效合同的合法条款 ID 集合中`。
  - `normative_quote` 反查用 `locateNormalizedSubstring(haystack, normative_quote, 8).matched`（首次命中即可，不要求唯一）。可用来源：`normativeBody`；站主决定原文（`decisionsText` = 遍历 `ts.decisions` 的 `[msg, text, at]` 对象取其 `text` 字符串以换行拼接；非 Map 项跳过）；额外允许「规划报告」的仅限以下两种情形——`return_target === "规划端"`，或 `suffix === "4-audit-pre"` 且 `return_target === "合同端"` 且 `clause_or_mutant_id.trim() === "PLAN_GOAL"`。规划报告路径为 `hub.taskDir(`${taskKey}-1-plan`)/report.md`，其中 `taskKey` 取 `pyStrip(pyStrValue(pyGet(ts, "task", "")))` 按 `-` 切分的第一段（为空告退）。除此之外（尤其终审退 `"执行端"`、一审退 `"门禁端"`）必须命中 `normativeBody` 或 `decisionsText`；拿非规范节（`## Repo navigation` / `## Rework` / `## Retry` / `## Tombstone` / `## Gate Compat` / `## 站主决定`）文字或自编规范充当引文一律拒收，错误消息含 `normative_quote`、`未在规范合同正文` 与 `禁止引用 ## Repo navigation / ## Rework / ## Retry / ## Tombstone`。
- 分支 ③（`EQUIVALENT_MUTANT_FALLACY`）：仅允许 `suffix === "7-audit-post"` 且 `return_target` 为 `战后门禁` 或 `执行端`；其他阶段或目标报错含 `EQUIVALENT_MUTANT_FALLACY 仅允许终审（7-audit-post）退回 战后门禁 或 执行端`。`normative_quote`：`return_target === "执行端"` 时必须在 `normativeBody` 中命中（`MUTATION_EQUIVALENCE_CHALLENGE` 不算命中）；`return_target === "战后门禁"` 时允许 `normative_quote.trim() === "MUTATION_EQUIVALENCE_CHALLENGE"` 或命中 `normativeBody`；不满足时报错含 `normative_quote` 与 `未在规范合同正文`。

### 9. 分支 ③ 的 `mutation-spec.json` 与 `equivalent` 变异反查
- 读取顺序：先取 post 工作树键 `post-${purePathName(pathArg(pyItem(pyItem(ts, "exec"), "run_dir")))}`，从 `ts.workspaces` 取该键的 `path`；按第 8 节链接检查后读取 `join(postPath, "mutation-spec.json")`。若该文件不存在，回退 `ts.gate_post.mutate_spec`：必须是字符串，以 `hub.repo` 为基准解析相对路径（已是绝对路径则直接用），同样先做链接检查再读取。两处都缺/读取失败 → 报错含 `读不到 mutation-spec.json`；JSON 非法、非对象或 `mutations` 非数组 → 报错含 `mutation-spec.json 格式非法`。
- 校验：把 `clause_or_mutant_id.trim()` 与 `mutations[]` 每项的 `name`（字符串 `trim()` 后）做精确相等匹配，且该匹配项必须有 `typeof equivalent === "string" && equivalent.trim().length > 0`；找不到匹配项或匹配项 `equivalent` 为空 → 报错含 `未在 mutation-spec.json 中匹配到含非空 equivalent 的变异 name`。同一 `equivalent` 变异允许被多条 blocker 引用，但每条 blocker 独立核验自身 `return_target` 与 `normative_quote`。

### 10. 目标缺陷定位（`target_file` + `target_quote`，行号由内核反算）
- 哨兵先判（不读盘）：
  - `target_file.trim() === "MISSING_FILE"`：要求 `target_quote.trim() === "MISSING_TARGET"`，否则报错含 `MISSING_FILE 时 target_quote 必须为 MISSING_TARGET`；通过则定位记为哨兵 `MISSING_FILE`（无行号）。
  - `target_file.trim() === "HOLLOW_OR_MISSING_ASSERTION"`：要求 `target_quote.trim() === "HOLLOW_OR_MISSING_ASSERTION"`，否则报错含 `HOLLOW_OR_MISSING_ASSERTION 哨兵必须成对填写`；通过则定位记为哨兵 `HOLLOW_OR_MISSING_ASSERTION`（无行号）。
- 未入库合同与规划报告直通（主仓 hub 路径，先做链接检查）：
  - `target_file` 为 `NORMATIVE_CONTRACT`、`CONTRACT_MD` 或匹配 `/^\.agent\/plans\/[^/]+\.md$/`：对生效合同 `normativeBody` 用 `locateUniqueNormalizedSpan(normativeBody, target_quote, 6, 35)` 反查；合同缺失报错含 `读不到规范合同`。
  - `target_file` 为 `PLAN_REPORT` 或匹配 `/^\.agent\/mailbox\/tasks\/[^/]+-1-plan\/report\.md$/`：对主仓 `hub.taskDir(`${taskKey}-1-plan`)/report.md` 原文（`taskKey` 规则同第 8 节）用 `locateUniqueNormalizedSpan(..., 6, 35)` 反查；缺失报错含 `读不到规划报告`。
- 工作树源码/测试/变异清单文件：
  - 归一化：反复剥除前导 `./`；若以 `inputs/` 开头剥除一层 `inputs/`；再反复剥除前导 `./`。随后做安全校验：非空、不以 `/` 开头、无盘符前缀 `^[A-Za-z]:`、不含反斜杠 `\`、不含 `[\x00-\x1f]` 控制字符、按 `/` 切分后无空段、`.` 段或 `..` 段；不合法报错含 `必须是仓库内相对 POSIX 路径`。
  - 候选相对路径 = `[rel]`，若 `rel.startsWith("src/") && rel.length > 4` 再追加 `[rel.slice(4)]`（Broker VFS `src/` 前缀回退）。
  - `suffix === "4-audit-pre"` 的读取来源按顺序：① `ts.workspaces.gate.path`（若为存在的目录）；② `ts.oracle.sha` 提交树（`readGitBlobText(hub.repo, sha, 候选路径)`）；③ `ts.workspaces.base.path`（若为存在的目录）。`suffix === "7-audit-post"` 只读 post 工作树（键同第 9 节；缺失或非目录报错含 `终审找不到候选工作树`）。
  - 目录内读取：先 `firstLinkComponent(dir, 候选路径)`，非 null 报错含 `符号链接或重解析点`；`lstat` 存在但非普通文件报错含 `不是普通文件`；不存在则尝试下一个候选/来源；UTF-8 读取失败报错不得静默回退。
  - 行号解算：对命中文本调 `locateUniqueNormalizedSpan(text, target_quote, 6, 35)`；`ok: true` 得 1-based 闭区间 `[startLine, endLine]`；`TOO_SHORT` 报错含 `target_quote 过短`；`NOT_FOUND` 报错含 `找不到 target_quote`；`AMBIGUOUS` 报错含 `target_quote 命中多处` 与 `请补充上下文使其唯一`；`SPAN_TOO_LONG` 报错含 `超过 35 行`。全部来源都找不到文件时报错含 `找不到目标文件`。
- 分支 ①②③ 的每一条结构化阻塞项都必须完成本节定位核验（`MISSING_FILE`/`HOLLOW_OR_MISSING_ASSERTION` 哨兵除外）；审核员自报行号一律不采信，也不得放进 schema 字段。

### 11. 反品味挑刺与反例文本硬校验（每条阻塞项都执行）
- 空泛套话：对 `counterexample_input` 与 `corrupted_state` 各自做 `norm = s.trim().replace(/\s+/gu, " ")`，命中 `/^(?:无|略|none|n\/a|null|tbd|待定|见报告|代码审查|静态审查|代码风格|可读性|任意输入|正常输入)$/iu` → 报错含字段名与 `不得填无、略、代码审查、代码风格、可读性等空泛套话`。
- diff 前缀：对 `counterexample_input` 与 `corrupted_state` 的 `trim()` 结果做首字符检查，为 `-` 或 `+` → 报错含字段名与 `严禁以 - 或 + 开头`（`+added`、`-removed` 无空格同样拒收；`assertNoCodeLeak` 只认 `+ ` / `- ` / `@@ ` 不够）。
- 代码泄漏：`assertNoCodeLeak("structured_blockers[i].counterexample_input", counterexample_input, 240, 3)` 与 `assertNoCodeLeak("structured_blockers[i].corrupted_state", corrupted_state, 260, 3)` 返回非 null 时按 `structured_blockers[i].<field> 违反禁代码泄漏约束：<原因>` 报错（覆盖代码围栏、unified diff 补丁行、码点上限、非空行上限）。
- 退执行端的品味挑刺拦截：当 `return_target === "执行端"` 且（`counterexample_input` 或 `corrupted_state`）命中主观偏好正则 `/(?:建议|推荐|最好|宜|可以考虑)(?:增加|改为|拆分|重命名|优化)|(?:命名|拆分|行数|风格|可读性|优雅|整洁)(?:不够|欠佳|偏长|过长|较差)|类型(?:系统|签名)?已(?:保证|约束)非空/u`，且 `corrupted_state` 未命中具体错误产出正则 `/(?:返回|抛出|异常|崩溃|损坏|丢失|越界|死锁|泄漏|失败|错误|error|exception|throw|undefined|nan|null|exit|status)/iu` → 返回原文错误：`退回执行端的 Blocker 必须给出 counterexample_input 触发的具体错误状态或违约结果，纯重构/命名/函数拆分/类型已非空的防御性建议请写入 report.md，不得作为返工阻塞项`。
- 合法反例（命中具体错误返回/抛出/异常/状态损坏/合同检查失败等具体词）不得被本节误伤。

### 12. Engine 接线、`afterDelivery` 行号化注入与格式化函数
(a) `verifyAuditPreForensics`（PS-6 签名不变）判定顺序改为：
1. 先算 `const a2Problems = verifyStructuredBlockers(hub, ts, "4-audit-pre", verdict, fields, output);`。
2. 热修补：`ts.oracle.hotfix_diff` 为真时返回 `a2Problems`（不再无条件返回 `[]`；热修补 + 通过时 `a2Problems` 为空数组，保持原行为；线上 TurnRunner 自动打 v2，热修补返工同样受 A2 约束）。
3. 历史直调旧夹具：`output instanceof Map && output.has("report") && !pyTruthy(pyGet(output, "review_schema_v2")) && !output.has("stub_penetration_matrix") && !output.has("fanout_review_checks") && !output.has("structured_blockers")` 为真时返回 `a2Problems`。
4. 其余按 A1 原顺序核验矩阵与扇出；返回值顺序为 `a2Problems` 在前，矩阵与扇出错误在后（拼接后返回）。
(b) `D06`/`D07`/`D08`/`D09` 与既有 `4-audit-pre` 接线：保留 `if (suffix === "4-audit-pre") return dodCoverageProblems(this.hub, ts, pyStrValue(or(pyGet(output, "report"), ""))).concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output));` 整行逐字不动；保留 D06（`if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];`）、D08（`if (pyEq(verdict, "通过") && pyTruthy(defects())) {`）、D09（`const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects"); // 照 Python 短路：结论不是“通过”就不读`）与终审非空矩阵拦截逐字不动。
(c) 终审 `7-audit-post` 双路径（D08/D09 行不动）：
- `contract_checks` 分支：把该分支末尾的 `return [];` 替换为 `return verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output);`。
- `whitebox_mutate` 分支：当 `postDefects` 为非空数组时改为 `return this.verifyAuditPostDefectRulings(ts, verdict, fields, output, postDefects).concat(verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output));`（两组错误都保留，顺序为先 defect ruling 错误后 A2 错误，不得提前 return 吞掉 A2）；当 `postDefects` 为空时保留既有 `strayRulings` 检查（非空且非空数组时仍 `return defectRulingProblems("", [], strayRulings);`），其后再 `return verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output);`。
- 文件头从 `./audit-forensics.ts` 的 import 追加 `formatVerifiedStructuredBlockers` 与 `verifyAuditPostForensics`（保持 `from "./audit-forensics.ts"` 与 `verifyAuditPreForensics`、`archiveStubPenetrationEvidence` 导入不丢）。
(d) `formatVerifiedStructuredBlockers(hub, ts, suffix, output)`：若 `output` 不是 Map、或无 `structured_blockers` 键、或值不是非空数组 → 返回 `null`；否则按数组顺序为每行生成一行文本并以 LF（`\n`）连接返回。单行格式逐字为：`- [<blocker_id>][<blocker_kind>][<clause_or_mutant_id> -> <return_target>] target=<targetText> | 反例输入: <counterexample_input> -> 异常状态: <corrupted_state>`。其中 `<targetText>`：`target_file.trim()` 为 `MISSING_FILE` 或 `HOLLOW_OR_MISSING_ASSERTION` 时直接写该哨兵（不追加行号）；否则用第 10 节解析器解析该行目标位置，成功解出唯一区间时写 `<target_file.trim()>:L<startLine>-L<endLine>`，解析失败时只写 `<target_file.trim()>`。字段缺失按空串处理（该函数不抛异常）。
(e) `afterDelivery`（保持 A07/A08 锚点行逐字不动）：
- 保留既有 `postRulingItems` 与 `filteredPostBlockers` 的 CONFIRMED_CONTRACT_BUG / DISMISSED 合并逻辑不变。
- 在构造 `histEntry` 之前（或历史记录块内、`histEntry` 之前）追加：当 `suffix === "4-audit-pre" || suffix === "7-audit-post"` 且 `pyEq(pyGet(fields, "结论"), "返工")` 时，调用 `const structuredLines = formatVerifiedStructuredBlockers(this.hub, ts, suffix, output);`，若结果非 null 且非空串：`filteredPostBlockers = filteredPostBlockers === null ? structuredLines : `${filteredPostBlockers}${LF}${structuredLines}`;`。
- `histEntry` 构造与 `appendTo(ts.get("audit_history") as PyValue, histEntry);`、`if (filteredPostBlockers !== null) histEntry.set("blockers", filteredPostBlockers);` 的既有写法保持；结构化行因此与既有 `阻塞项` 原文、`[CONFIRMED_CONTRACT_BUG] …` 与「终审已驳回、免改…」合并进同一 `blockers` 字段。结论为 `通过`、无结构化阻塞项、或旧夹具（无 v2 无键）时 `filteredPostBlockers` 行为与现状完全一致。
- `4-audit-pre` 的 `auditPre` 更新块（A09/A10 锚点行）与 `7-audit-post` 的 `audit_post` 更新行（A11）逐字不动。

### 13. 提示面同步（`constants.ts`、`prompt.ts`、`worker.md`）
- `ts/packages/hub/src/constants.ts`：只改 `OUTPUT_SPECS.audit` 的值与 `ROLE_EXTRA_OUTPUT.audit` 的值，`planner`/`contract`/`gate` 键及其间换行/逗号不得改动；`OUTPUT_SPECS.audit` 仍必须是以 `  audit: "` 开头的单行，所有既有令牌（`stub_penetration_matrix`、`fanout_review_checks`、`review_schema_v2`、`defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`deselected_mutations_ok`、`1-based`、`KERNEL_SCOPE_OR_REVIEW`、`KERNEL_MECHANICAL_GATE`、`HOLLOW_OR_MISSING_ASSERTION`、`minimal_stub_hypothesis`、`- `、`+ `、`阻塞项`、`fanout_audit_warnings`、`REQUIRES_CONTRACT_REWIND`）一个不少。
- `OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit` 都新增 A2 协议说明并包含令牌：`structured_blockers`、`blocker_id`、`return_target`、`blocker_kind`、`UNMET_CONTRACT_CLAUSE`、`COUNTEREXAMPLE_TRACE`、`EQUIVALENT_MUTANT_FALLACY`、`clause_or_mutant_id`、`normative_quote`、`target_file`、`target_quote`、`counterexample_input`、`corrupted_state`、`MISSING_FILE`、`MISSING_TARGET`、`HOLLOW_OR_MISSING_ASSERTION`、`MUTATION_EQUIVALENCE_CHALLENGE`、`NORMATIVE_CONTRACT`、`PLAN_REPORT`，并写明：判 `返工` 必须填 1..20 条唯一 `blocker_id` 的三要素 `structured_blockers`、`return_target` 去重集合须与 `return_to` 完全一致、一审只能退规划端/合同端/门禁端、`normative_quote` 必须取自规范合同正文（禁 `## Repo navigation`/`## Rework`/`## Retry`/`## Tombstone`）、`counterexample_input`/`corrupted_state` 禁空泛套话/禁以 `-` 或 `+` 开头/禁代码围栏与 diff 行、退回执行端必须给出具体错误返回或异常或状态损坏推演且禁止纯命名/函数拆分/风格/类型已非空的防御性判空阻塞项。
- `ts/packages/hub/src/prompt.ts`：只在 `auditParts` 内追加说明，不改 `auditParts` 以外的函数；4-audit-pre 段的新增说明放在 `if (stage === "4-audit-pre")` 之后、`  const listed =` 之前；7-audit-post 段在 `## 门禁端举证的候选缺陷（逐条按 defect_rulings 裁定）` 的 `CONFIRMED_CONTRACT_BUG` 那条后补一句「若确认 `CONFIRMED_CONTRACT_BUG` 并判 `返工` 退回执行端，须同步填写 `structured_blockers`」，并补终审 A2 说明（三要素、规范引文来源、执行端严格反品味、等价变异挑战仅退战后门禁/执行端）。
- 运行时 `turnPrompt(hub, ts, "audit-sonnet", "<task>-4-audit-pre", [], root)` 与 `turnPrompt(hub, ts, "audit-sonnet", "<task>-7-audit-post", [], root)` 都必须包含令牌：`structured_blockers`、`blocker_id`、`return_target`、`blocker_kind`、`UNMET_CONTRACT_CLAUSE`、`COUNTEREXAMPLE_TRACE`、`EQUIVALENT_MUTANT_FALLACY`、`clause_or_mutant_id`、`normative_quote`、`target_file`、`target_quote`、`counterexample_input`、`corrupted_state`、`MISSING_FILE`、`MISSING_TARGET`、`HOLLOW_OR_MISSING_ASSERTION`；终审运行时还必须包含 `MUTATION_EQUIVALENCE_CHALLENGE`；两段运行时提示都不得出现“有缺陷时不能判通过”，并保留 T111/T115 已断言的全部旧令牌。
- `scripts/hub/worker.md`：只改 `<!-- 角色:audit -->` 到 `<!-- /角色 -->` 之间的块，保留既有令牌（`stub_penetration_matrix`、`fanout_review_checks`、`review_schema_v2`、`1-based`、`KERNEL_SCOPE_OR_REVIEW`、`KERNEL_MECHANICAL_GATE`、`HOLLOW_OR_MISSING_ASSERTION`、`fanout_audit_warnings`、`一阶反向引用扇出核查清单`、`变异清单修改提醒`、`4-audit-pre`），并追加 A2 协议段，包含令牌：`structured_blockers`、`blocker_id`、`return_target`、`blocker_kind`、`UNMET_CONTRACT_CLAUSE`、`COUNTEREXAMPLE_TRACE`、`EQUIVALENT_MUTANT_FALLACY`、`clause_or_mutant_id`、`normative_quote`、`target_file`、`target_quote`、`counterexample_input`、`corrupted_state`、`MISSING_FILE`、`MISSING_TARGET`、`MUTATION_EQUIVALENCE_CHALLENGE`；其他角色块一字不动。

### 14. 新增测试 `ts/packages/hub/test/audit-structured-blockers.test.ts`（bun:test，禁 skip/only/todo）
必须用真实实现（`roleSchema`/`schemaProblems`、`BrokerAdjudicator`、`readDraftDeliverable`、`deliveredOutput`、`verifyStructuredBlockers`、`verifyAuditPostForensics`、`formatVerifiedStructuredBlockers`、`Engine.verifyDelivery`、`Engine.afterDelivery`、`turnPrompt`、`OUTPUT_SPECS`、`ROLE_EXTRA_OUTPUT`）覆盖下列场景，不得只测私有函数或复制业务逻辑：
1. `schemaProblems(roleSchema("audit")) === []`；`structured_blockers.items` 九字段 required/properties、`blocker_kind`/`return_target` 枚举、长度与 `pattern` 与第 1 节一致；schema 中无 `minItems`/`maxItems`/`oneOf`/`anyOf`；顶层 `required` 仍 `["letter","report","state"]`。
2. Broker 第一阶：照第 2.1 节 PS-12..PS-33 的入口用真实 `ControlDb` + `BrokerAdjudicator` + `issueLaunchTicket` 构造合法 manifest 并调 `worker.bootstrap`/`worker.tool mail_send`；合法 `structured_blockers` 通过；缺九字段之一、`blocker_kind` 非法枚举、`return_target` 非法枚举、`structured_blockers: null`、子对象额外键、`blocker_id` 不合 `^B[1-9][0-9]*$` 均被拒收（`result.ok === false`、`result.code === "VALIDATION_REJECTED"`、`result.retryable === true`、attempt 仍 `RUNNING`）且错误归因 `draft/review.json:`；工人手写 `review_schema_v2` 仍被拒收（`draft/review.json: unexpected property`）。
3. Hub 第二阶：`readDraftDeliverable("auditor", draft, mail, root)` 保留 `structured_blockers` 并自动打 `review_schema_v2: true`，`deliveredOutput("audit", out)` 返回 `[out, null]`；`structured_blockers: null`/字符串/对象时 `readDraftDeliverable` 返回 `null`。
4. 触发与互斥：通过 + 非空 `structured_blockers` 拒收；通过 + 缺省/空数组通过；返工 + `review_schema_v2: true` 且缺键/空数组/21 条/重复 `blocker_id` 拒收；返工 + 无 v2 且无 `structured_blockers` 键的旧夹具返回 `[]`（T111/A1 回归，不得写成“v2 且返工无 `structured_blockers` 仍放行”）。
5. 退回目标对账：`退回` 栏用混合分隔符（如 `"执行端, 战后门禁"` 或 `"门禁端、合同端"`）与 blockers 的 `return_target` 集合一致时通过；少一个/多一个均拒收；一审 `return_target` 为 `执行端` 或 `战后门禁` 拒收；一审退 `门禁端` 但矩阵含 `HOLLOW_OR_MISSING_ASSERTION` 行时，缺少 `return_target: "门禁端"` 且 `clause_or_mutant_id` 精确等于该 `dod_id` 的阻塞项拒收（只在 `阻塞项` 文本点名、只写别的 ID 或别的目标都拒收），补上后通过。
6. 三要素正例：① `UNMET_CONTRACT_CLAUSE`（合法 DoD/PS/checks ID 或六个固定节令牌 + 命中规范合同正文的 `normative_quote` + `MISSING_FILE`/`MISSING_TARGET` 或真实代码行）；② `COUNTEREXAMPLE_TRACE`（具体异常输入→状态损坏推演 + 候选工作树真实文件唯一 `target_quote`）；③ `EQUIVALENT_MUTANT_FALLACY`（终审 post 工作树 `mutation-spec.json` 中带非空 `equivalent` 的变异 `name`；`return_target: "执行端"` 必须命中 `normativeBody`；`return_target: "战后门禁"` 可用 `MUTATION_EQUIVALENCE_CHALLENGE` 或命中正文；支持 `"执行端, 战后门禁"` 同时退回），均经 `verifyStructuredBlockers`/`verifyAuditPostForensics` 返回 `[]` 并能在 `afterDelivery` 写出精确行号。
7. 反例：`normative_quote` 取自 `## Repo navigation` 或 `## Rework` 节、自编规范、或终审退回执行端只填 `MUTATION_EQUIVALENCE_CHALLENGE` 均拒收；`clause_or_mutant_id` 不在合法 ID 集合拒收（旧无结构夹具仅 ①② 放宽 `D\d+`/`V\d+`，③ 不放宽）；`EQUIVALENT_MUTANT_FALLACY` 在一审或退 `门禁端` 拒收；`mutation-spec.json` 里 `name` 无 `equivalent` 或不存在拒收；`mutation-spec.json` 缺失/坏 JSON 报显式错误。
8. 反品味与反例文本：终审退回执行端写“建议增加防御性判空（尽管类型签名已保证非空）”或“函数行数偏长建议拆分、变量命名不够优雅”且 `corrupted_state` 无具体错误产出时，返回第 11 节固定原文错误；带真实返回错误/抛出异常/状态损坏的反例通过；`counterexample_input` 填 `"无"` 或 `"代码审查"` 拒收；夹带代码围栏或 `+ added`/`@@ -1 +1 @@` diff 行拒收；`+added`/`-removed` 无空格首字符拒收；`corrupted_state` 命中空泛套话拒收。
9. 目标定位：`MISSING_FILE`+`MISSING_TARGET` 通过，`MISSING_FILE`+其他 `target_quote` 拒收；`HOLLOW_OR_MISSING_ASSERTION` 成对通过、单边或错配拒收；`NORMATIVE_CONTRACT`/`.agent/plans/<key>.md` 与 `PLAN_REPORT`/`.agent/mailbox/tasks/<task>-1-plan/report.md` 在 `4-audit-pre` 解算行号；`PLAN_GOAL` 退合同端可命中规划报告、退执行端不能命中规划报告；`target_quote` 在目标文件命中两处时拒收并提示补上下文、唯一命中时返回精确 `L<start>-L<end>`（含跨行片段与 35 行上限）；`src/` 前缀回退；`../`、绝对路径、盘符、反斜杠路径拒收；符号链接/重解析点目标拒收；`4-audit-pre` 的 gate 工作树缺失时回退 `ts.oracle.sha` blob；`7-audit-post` 从 post 工作树解析，缺工作树报显式错误。
10. Engine 与 `afterDelivery`：`4-audit-pre` 的 A2 在热修补与旧夹具豁免之前生效（热修补 + v2 + 返工缺 `structured_blockers` 被拒收；热修补 + 通过仍通过；无 v2/无键的旧 `report` 直调仍通过）；`7-audit-post` 的 `contract_checks` 与 `whitebox_mutate` 两条路径都调用 `verifyAuditPostForensics`；有 `postDefects` 时一次返回同时含 `defect_rulings` 错误与 A2 错误（验证错误拼接而不是提前 return）；`afterDelivery("7-audit-post")` 返工时 `audit_history[].blockers` 同时含原阻塞项、`[CONFIRMED_CONTRACT_BUG] …` / 驳回免改行与 `- [B1][…][… -> 执行端] target=<file>:L<start>-L<end> | 反例输入: … -> 异常状态: …` 行；`afterDelivery("4-audit-pre")` 返工同样写入结构化行；`formatVerifiedStructuredBlockers` 对非 Map/缺键/空数组返回 `null`，对 `MISSING_FILE`/哨兵只写哨兵不追加行号。
11. 旧协议零回归：`audit-forensics.ts` 去注释后 PS-1..PS-8 声明逐字等于 T115 冻结签名、共恰 11 个 `export function` 且新签名等于 PS-9/PS-10/PS-11；`OUTPUT_SPECS.audit`、`ROLE_EXTRA_OUTPUT.audit`、`turnPrompt` 一/终审与 `worker.md` audit 块保留 T111/T115 全部旧令牌；`adjudicator.ts`/`turn.ts` 的 `ALLOWED_AUDITOR_REVIEW_KEYS` 定义不含 `review_schema_v2`；T111 返工夹具（`defect_rulings`、无 v2、无 `structured_blockers`）经 `verifyDelivery` 通过且 `afterDelivery` 产出的 `blockers` 与原行为一致；`adjudicator.ts` 的 `BrokerAdjudicator` 构造/注册/RPC 入口与 `turn.ts` 的 `readDraftDeliverable`、`delivery.ts` 的 `deliveredOutput` 仍符合 PS-12..PS-33。

### 15. 兼容性（必须继续成立的既有断言，不修改任何既有测试）
- 不推翻任何既有 `tests/test_gate_t*_baseline.py` 断言；`tests/test_gate_t115_baseline.py` 的 PS-1..PS-8 签名、8+ 导出、白名单与自动打标、engine 锚点与提示令牌全部继续成立；`tests/test_gate_t111_baseline.py` 的 audit 运行时旧令牌与“不含 `有缺陷时不能判通过`”、`ROLE_EXTRA_OUTPUT.audit`/`OUTPUT_SPECS.audit` 旧令牌继续成立；`tests/test_gate_t112_baseline.py` 的 `constants.ts` 正则与 `worker.md` planner/contract 块继续成立；`tests/test_gate_t113_baseline.py` 的 fanout 断言继续成立。
- `ts/packages/hub/test/audit-pre-stub-matrix.test.ts` 全绿：其中直调 `verifyStubPenetrationMatrix` 的嵌套对象 `structured_blockers` 夹具（不要求九字段）按旧行为通过；无 `review_schema_v2`、无 `stub_penetration_matrix` 键的 `verifyAuditPreForensics` 返工夹具（退规划端/合同端/门禁端）继续返回 `[]`。
- `ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts` 全绿：无 `review_schema_v2`、无 `structured_blockers` 键的 `reworkEngine.workerJob` 夹具继续通过 `verifyDelivery`，`afterDelivery` 合并出的 `blockers` 与原行为一致（不得凭空多出结构化行，也不得丢掉 `[CONFIRMED_CONTRACT_BUG]`/驳回免改行）。
- PS-12..PS-33 冻结的 Broker/Hub 测试入口签名、错误码与归因前缀全部保持：`adjudicator.ts` 只改 `AUDITOR_REVIEW_ARRAY_KEYS` 一行，`turn.ts` 只改其 `AUDITOR_REVIEW_ARRAY_KEYS` 一行；`ticket.ts`、`control-db.ts`、`ipc.ts`、`delivery.ts`、`contracts/src/quizs/v2-tools.ts`、`base/src/jcs.ts` 不在 Scope 内、不得修改；`BrokerAdjudicator` 构造/`registerAttempt`/`handleRpc` 与 `worker.bootstrap`/`worker.tool` 参数及 `VALIDATION_REJECTED`、`draft/review.json: `、`FINALIZED` 行为不得改动。
- `ts/packages/hub/test/public-surface-gate.test.ts`、`ts/tests/broker/*`、`ts/packages/contracts/test/*` 全绿；`ts/packages/hub/package.json` 不改（`./audit-forensics` 导出已存在）。

## Steps
1. 读取 Repository facts 列出的文件，确认签名、锚点行与基线一致；不一致就停止并报告。不要先重跑整套测试（基线检查记录由内核在执行前生成）。
2. 改 `scripts/hub/schemas/audit.json`：按 Behavior contract 第 1 节追加 `structured_blockers`（保持 11 关键字子集、既有字段与 CRLF 风格）。
3. 改 `ts/packages/broker/src/adjudicator.ts` 与 `ts/packages/hub/src/turn.ts`：按第 2 节只把 `structured_blockers` 加进两处 `AUDITOR_REVIEW_ARRAY_KEYS`（不动 `ALLOWED_AUDITOR_REVIEW_KEYS` 的 `review_schema_v2` 禁令，不动 PS-12..PS-33 的任何构造/注册/RPC/导出签名与错误码）。
4. 改 `ts/packages/hub/src/audit-forensics.ts`：按第 3–11 节实现 `verifyStructuredBlockers`、`verifyAuditPostForensics`、`formatVerifiedStructuredBlockers`（单行声明、精确签名、私有辅助），按第 12(a) 节调整 `verifyAuditPreForensics` 顺序并保留 A1 全部既有行为；不删除、不改 PS-1..PS-8 行为与签名。校验与分支判断放进小函数，主函数只走正常流程。
5. 改 `ts/packages/hub/src/engine.ts`：按第 12(c) 节接终审两条路径、按第 12(e) 节在 `afterDelivery` 合并格式化行；逐字保留 D06–D09、A07–A11 与既有锚点行。
6. 改 `ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/prompt.ts`、`scripts/hub/worker.md`：按第 13 节同步审核端提示面，保留全部旧令牌与旧句。
7. 新建 `ts/packages/hub/test/audit-structured-blockers.test.ts`：按第 14 节覆盖全部场景；测试测真实实现、少用 mock，临时目录用 `mkdtempSync` 并在 `finally` 清理；Broker/Hub 往返照第 2.1 节 PS-12..PS-33 的入口构造。
8. 在 `ts` 下跑 `bun install --frozen-lockfile` 后，依次运行 Validation commands 的全部检查；确认 `git status` 只有 Scope 内的改动与新增文件，不产生未忽略的新文件。
9. 写执行报告：逐项说明 D01–D07，列出自检命令与结果、遗留问题与阻塞原因；执行报告 JSON 的 `contract_conflicts`、`interpretations` 等字段没有内容就写空数组/空值。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：300s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这一步，ts 下的 typecheck 与 bun test 结构性必红。装依赖之后不要改 ts/package.json、ts/bun.lock（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。本任务采用 L2 + `contract_checks` 战后校验模式：除战前门禁检查 G01 外，其余为 TS/Bun 原生必要检查，不另设旧 Python 门禁回归检查。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t116_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V00（必要）：`bun install --frozen-lockfile` · cwd：ts · 超时：300s · 期望退出码：0
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V03（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V04（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`

## Definition of done
- D01：`audit.json` 只用 11 关键字子集、顶层 `required` 保持 `["letter","report","state"]` 且只新增可选 `structured_blockers` 九字段 schema（枚举/长度/`^B[1-9][0-9]*$` 与第 1 节一致）；Broker 第一阶对缺字段/非法枚举/`null` 数组/子对象额外键精准拒收且错误归因 `draft/review.json:`，错误码 `VALIDATION_REJECTED`、`retryable: true`、attempt 仍 `RUNNING`，工人手写 `review_schema_v2` 仍被双端拒收；Hub `readDraftDeliverable("auditor")` 保留 `structured_blockers` 并自动打 `review_schema_v2: true` 后 `deliveredOutput("audit", out)` 零报错；BrokerAdjudicator 的构造/`registerAttempt`/`handleRpc` 与 `worker.bootstrap`/`worker.tool` 测试入口按 PS-12..PS-33 保持不变（含 PS-21/PS-22 的拒绝与接收形状）；证据：G01、V01、V02、V03、V04；目的：把三要素草稿与交付两阶字段集合闭环钉死，同时不误伤历史三字段与 A1 夹具。
- D02：`audit-forensics.ts` 恰公开 PS-1..PS-11 冻结签名（PS-1..PS-8 逐字与行为不变，新增 PS-9/PS-10/PS-11 单行精确声明）；`verifyStructuredBlockers` 按第 4–11 节实现通过禁传非空、返工 v2 必填 1..20 且 `blocker_id` 唯一、旧夹具仅在无 v2 且无 `structured_blockers` 键时豁免、`return_target` 集合与信件 `退回` 栏完全一致、一审禁退执行端/战后门禁、A1 空心 `dod_id` 精确闭环、三要素分类与规范原文反查（禁非规范节与自编规范）、唯一目标定位行号与哨兵、等价变异仅终审退战后门禁/执行端、套话/`-`/`+` 首字符/代码泄漏/退执行端品味挑刺拦截；证据：G01、V01、V02；目的：让每条返工阻塞项都能被机械反查到规范原文、具体反例与真实代码行，挡住品味挑刺与自编条款。
- D03：Engine 接线与历史注入正确：`verifyAuditPreForensics` 在热修补与旧 report 夹具豁免之前执行 A2（热修补命中返回 A2 结果而非无条件 `[]`）且保留原禁查/豁免；`7-audit-post` 的 `contract_checks` 与 `whitebox_mutate` 两条路径都调用 `verifyAuditPostForensics`，有 `postDefects` 时与 `verifyAuditPostDefectRulings` 错误 concat（不提前 return 吞掉 A2）；`afterDelivery` 在一/终审返工且结构化阻塞项存在时把 `formatVerifiedStructuredBlockers` 行与既有 `filteredPostBlockers`/CONFIRMED/DISMISSED 合并写入 `ts.audit_history[].blockers` 且含精确 `file:L<start>-L<end>`；D06–D09 与 A07–A11 锚点行逐字保留；证据：G01、V01、V02、V03；目的：把 A2 判定落到现役交付链与下游返工输入上，同时保活跃变异锚点与历史夹具零回归。
- D04：提示面同步且旧令牌零回归：`OUTPUT_SPECS.audit`、`ROLE_EXTRA_OUTPUT.audit`、`turnPrompt` 的 4-audit-pre 与 7-audit-post 运行时提示、`worker.md` audit 块都含第 13 节要求的 A2 令牌与禁止项（含“若确认 CONFIRMED_CONTRACT_BUG 并判返工退回执行端须同步填写 structured_blockers”的双令牌语义），一/终审提示都不含“有缺陷时不能判通过”，且 T111/T112/T115 旧令牌与 planner/contract/gate 键结构一个不少；证据：G01、V02、V04；目的：让审核端在写草稿前就知道 A2 协议与禁止项，不破坏永久门禁。
- D05：`ts/packages/hub/test/audit-structured-blockers.test.ts` 覆盖第 14 节全部 11 组场景（Schema、Broker/Hub 双阶、触发互斥、目标对账、A1 空心闭环、三要素正例、反例拦截、反品味挑刺、目标定位与链接/越界、Engine 双路径与 `audit_history`、旧协议零回归），不构造“v2 且返工无 structured_blockers 仍放行”的永久断言，不含 skip/only/todo，且被 required 检查 V02 覆盖；证据：G01、V02；目的：用真实接线与反例证明不是“只加一个 schema 字段”。
- D06：所有修改与新增都在 Scope 允许集合内，未触碰任何 `forbidden_paths`、`ts/mutations/*.ts.json`、`scripts/hub/schemas/gate.json` 或既有 `tests/test_gate_t*_baseline.py`；证据：scope；目的：守住单片范围与旧门禁稳定。
- D07：没有删除、跳过或弱化既有测试或断言预期值；依赖按锁文件装好用 `bun run typecheck`、hub/broker/contracts 测试全绿，战前门禁基准测试在候选上全过；证据：G01、V00、V01、V02、V03、V04、review；目的：测试是规格，不为了通过去改它，且证明对现役内核零回归。

## Stop conditions
- 基线、接口、锚点行或必要文件与 Repository facts 不符（含活跃变异锚点行已被改动、A1 行为与第 15 节兼容性描述不一致）。
- 必须修改允许范围之外的文件（含既有测试、`package.json`、`ts/mutations/*.ts.json`、任何 `tests/test_gate_t*_baseline.py`）才能继续。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（如三要素某分支的规范来源、哨兵语义在合同里找不到规定）。
- 达到单轮时限。

## Budget
- max_attempts_total: 9（按 task-id 汇总，包括返工版本；已用 0 次，总数已含本版与后续版本）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 14670（已用 0 秒，总计已含本版与后续版本）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：调查与核对约 5 分钟，实现（schema/双端白名单/核验器/Engine/提示面）约 15 分钟，新增测试与本地自检约 15 分钟，跑全部检查与写报告约 5 分钟；总计不超过单轮 40 分钟。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D07，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块（`contract_conflicts`、`interpretations` 等字段没有内容就写空数组/空值）。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function stripRepoNavigationIfPresent(normativeText: string): string`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function blankCommentsPreservingLines(fullText: string): string`
- PS-3 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function locateAllNormalizedOccurrences(haystack: string, needle: string, minNormalizedChars?: number): Array<{ startLine: number, endLine: number }>`
- PS-4 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function containsExecutableAssertion(fullTestText: string, startLine: number, endLine: number): boolean`
- PS-5 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function verifyStubPenetrationMatrix(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[]`
- PS-6 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function verifyAuditPreForensics(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[]`
- PS-7 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function resolveStubPenetrationRows(hub: Hub, ts: PyDict, output: PyValue): PyDict[]`
- PS-8 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function archiveStubPenetrationEvidence(hub: Hub, ts: PyDict, fields: PyDict, output: PyValue): Promise<string | null>`
- PS-9 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function verifyStructuredBlockers(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[]`
- PS-10 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function verifyAuditPostForensics(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[]`
- PS-11 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function formatVerifiedStructuredBlockers(hub: Hub, ts: PyDict, suffix: string, output: PyValue): string | null`
- PS-12 [EXPORT_SYMBOL] `ts/packages/broker/src/adjudicator.ts`：`export class BrokerAdjudicator`
- PS-13 [TYPE_SHAPE] `ts/packages/broker/src/adjudicator.ts`：`constructor(options: BrokerAdjudicatorOptions)`
- PS-14 [TYPE_SHAPE] `ts/packages/broker/src/adjudicator.ts`：`registerAttempt(ctx: AttemptContext): void`
- PS-15 [TYPE_SHAPE] `ts/packages/broker/src/adjudicator.ts`：`async handleRpc(method: string, params: Record<string, unknown>, peer: PeerIdentity): Promise<RpcResponseEnvelope>`
- PS-16 [TYPE_SHAPE] `ts/packages/broker/src/adjudicator.ts`：`export interface BrokerAdjudicatorOptions { readonly controlDb: ControlDb, readonly repoRoot: string, readonly kernelEpoch: string, readonly hubSchemasDir?: string, readonly worktreeFsExe?: string, readonly worktreeRunnerExe?: string }`
- PS-17 [TYPE_SHAPE] `ts/packages/broker/src/adjudicator.ts`：`export interface AttemptContext { manifest: V2LaunchManifest, launchManifestSha256: string, roots: AttemptRoots, turnDeadlineMonoMs: number, abortController?: AbortController, protectKernelTs?: boolean, writeDenyRules?: readonly string[], requireRoleSchemaValidation?: boolean, knownSecrets?: readonly string[], providerStateDir?: string }`
- PS-18 [TYPE_SHAPE] `ts/packages/broker/src/adjudicator.ts`：`export interface AttemptRoots { src: string, inputs?: string, deps?: string, build: string, tmp: string, draft: string }`
- PS-19 [HTTP_OR_IPC] `ts/packages/broker/src/adjudicator.ts`：`worker.bootstrap params { ticket: string, pid: number, process_start_id: string, launch_manifest_sha256: string } -> result { accepted: true, attempt_id: string, launch_manifest_sha256: string, lease_deadline_mono_ms: number, remaining_turn_ms: number, manifest: V2LaunchManifest }`
- PS-20 [HTTP_OR_IPC] `ts/packages/broker/src/adjudicator.ts`：`worker.tool mail_send params { attempt_id: string, kernel_epoch: string, fence: number, call_id: string, accepted_response_id: string, call_index: number, operation_key: string, tool: "mail_send", arguments: MailSendArgs } -> result V2ToolResultEnvelope`
- PS-21 [HTTP_OR_IPC] `ts/packages/broker/src/adjudicator.ts`：`terminal mail_send reject result { ok: false, code: "VALIDATION_REJECTED", retryable: true, error: { message: "draft/review.json: <ajv instancePath and reason>" } } with attempt.status staying "RUNNING"`
- PS-22 [HTTP_OR_IPC] `ts/packages/broker/src/adjudicator.ts`：`terminal mail_send accept result { ok: true, code: "OK", retryable: false, data: { accepted: true, terminal: true, msg_id: string, receipt_id: string, event_seq: number } } with attempt.status becoming "FINALIZED"`
- PS-23 [EXPORT_SYMBOL] `ts/packages/broker/src/ticket.ts`：`export function issueLaunchTicket(controlDb: ControlDb, params: { attemptId: string, kernelEpoch: string, grantManifestSha256: string, ttlMs?: number }): IssuedTicket`
- PS-24 [TYPE_SHAPE] `ts/packages/broker/src/ticket.ts`：`export interface IssuedTicket { ticketId: string, plaintextToken: string, tokenHash: string, expiresAt: string, expiresMonoMs: number }`
- PS-25 [EXPORT_SYMBOL] `ts/packages/broker/src/control-db.ts`：`export class ControlDb { static open(dbPath: string, options?: ControlDbOptions): ControlDb getTerminalOutboxMessage(attemptId: string): OutboxMessageRow | undefined }`
- PS-26 [TYPE_SHAPE] `ts/packages/broker/src/control-db.ts`：`export interface OutboxMessageRow { msg_id: string, task_id: string, attempt_id: string | null, sender_id: string, consumer_id: string, source_kind: string, message_type: string, is_terminal: number, disposition: string | null, body_json: string, body_sha256: string, delivery_status: string, created_at: string }`
- PS-27 [EXPORT_SYMBOL] `ts/packages/broker/src/control-db.ts`：`export function sha256Prefixed(data: string | Uint8Array): string`
- PS-28 [TYPE_SHAPE] `ts/packages/broker/src/ipc.ts`：`export interface PeerIdentity { readonly clientPid: number | null, readonly processStartId: string | null }`
- PS-29 [TYPE_SHAPE] `ts/packages/broker/src/ipc.ts`：`export interface RpcResponseEnvelope { readonly result: unknown, readonly state_version: number, readonly event_seq: number }`
- PS-30 [TYPE_SHAPE] `ts/packages/contracts/src/quizs/v2-tools.ts`：`export interface V2ToolResultEnvelope { schema_version: "2.0", call_id: string, ok: boolean, code: V2ToolResultCode, retryable: boolean, data: Record<string, unknown> | null, error: { message: string, details?: Record<string, unknown> } | null, artifact_ids: string[], audit_event_seq: number }`
- PS-31 [EXPORT_SYMBOL] `ts/packages/hub/src/turn.ts`：`export function readDraftDeliverable(v2Role: V2Role, draftDir: string, outboxBodyJson: string | null, workspaceDir: string): PyValue`
- PS-32 [EXPORT_SYMBOL] `ts/packages/hub/src/delivery.ts`：`export function deliveredOutput(role: string, delivered: PyValue, adapter?: string, audit?: PyValue): [PyValue, string | null]`
- PS-33 [EXPORT_SYMBOL] `ts/packages/base/src/jcs.ts`：`export function canonicalJson(value: unknown): string`

## Repo navigation

> 以下代码定位由内核在基线 `816fb8e2c8cd` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/audit-forensics.ts`:L871-L871 — A1 一审总入口；A2 强制检查必须先于热修补与历史夹具豁免。（锚点：`export function verifyAuditPreForensics(hub: Hub, ts: PyDict, verdict: PyValue, `）
- NAV-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/audit-forensics.ts`:L883-L885 — 历史 Engine 直调兼容分支；若在此之后才查 structured_blockers，线上 v2 返工会漏检。（锚点：`if (isMap && output.has("report") && !isV2 && !hasMatrixKey && !hasFanoutKey) {`）
- NAV-3 [TYPE_OR_SCHEMA_DEF] `scripts/hub/schemas/audit.json`:L133-L137 — A2 新数组应加在同层 properties；v2 标识继续保持内核专用。（锚点：`"review_schema_v2": {`）
- NAV-4 [PITFALL_OR_INVARIANT] `ts/packages/broker/src/adjudicator.ts`:L4163-L4163 — Broker 第一阶数组白名单；追加 structured_blockers 后既有的 review.json 错误归因自动复用。（锚点：`const AUDITOR_REVIEW_ARRAY_KEYS = ['defect_rulings', 'stub_penetration_matrix', `）
- NAV-5 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/turn.ts`:L1055-L1055 — Hub 组装 output 的白名单；与 Broker 必须同步。（锚点：`const AUDITOR_REVIEW_ARRAY_KEYS = ["defect_rulings", "stub_penetration_matrix", `）
- NAV-6 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/engine.ts`:L1384-L1389 — contract_checks 终审分支；D08/D09 原文须保留，只在末尾 return 接 A2 核验。（锚点：`if (gatePostModeOf(ts) === "contract_checks") {`）
- NAV-7 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/engine.ts`:L1392-L1400 — whitebox_mutate 有候选缺陷、无候选缺陷但有 stray rulings、完全干净三个出口都要接 A2。（锚点：`if (Array.isArray(postDefects) && postDefects.length > 0) {`）
- NAV-8 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L1527-L1530 — A07/A08 活跃锚点；把格式化 structured blockers 合并进 filteredPostBlockers，不能改这两行。（锚点：`const histEntry = new Map<string, PyValue>([["stage", suffix], ["verdict", pyGet`）
- NAV-9 [REUSABLE_HELPER] `ts/packages/hub/src/normative.ts`:L178-L183 — 建议目标缺陷用 6/35 做唯一反查，避免重复断言取错第一处。（锚点：`export function locateUniqueNormalizedSpan(`）
- NAV-10 [REUSABLE_HELPER] `ts/packages/hub/src/letters.ts`:L100-L100 — 退回栏分隔解析唯一入口，支持顿号、全角逗号、逗号、斜杠与连续空白。（锚点：`export function splitReturnNames(value: string): string[] {`）
- NAV-11 [PITFALL_OR_INVARIANT] `ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts`:L497-L498 — T111 历史返工夹具不含 v2 与 structured_blockers；A2 必须保持其零回归。（锚点：`const reworkOutput = new Map<string, PyValue>([`）
- NAV-12 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/prompt.ts`:L790-L790 — 在此句后补 structured_blockers 同步填写要求，保留原 token。（锚点：`"  - `CONFIRMED_CONTRACT_BUG`：确属违反规范合同的真实缺陷，`normative_evidence_quote` 必须给规范合同正文`）
- EX-1 [CALL_CHAIN_ENTRY] `ts/packages/broker/src/adjudicator.ts`:L738-L738 — Broker 第一阶 RPC 入口：worker.bootstrap/worker.tool 参数与 VALIDATION_REJECTED 归因冻结为 PS-12..PS-22，执行端只改数组白名单一行（锚点：`async handleRpc(method: string, params: Record<string, unknown>, peer: PeerIdent`）
- EX-2 [PITFALL_OR_INVARIANT] `ts/packages/broker/src/adjudicator.ts`:L4555-L4555 — Broker 第一阶 review.json 错误归因分支：structured_blockers 子路径错误命中后统一加 draft/review.json: 前缀（锚点：`&& AUDITOR_REVIEW_ARRAY_KEYS.some((k) => err.includes('/' + k))`）
- EX-3 [PITFALL_OR_INVARIANT] `ts/packages/broker/src/adjudicator.ts`:L4164-L4164 — Broker 草稿 review.json 顶层键白名单：不得加入 review_schema_v2，执行端只扩 AUDITOR_REVIEW_ARRAY_KEYS 那一行（锚点：`const ALLOWED_AUDITOR_REVIEW_KEYS = new Set<string>([`）
- EX-4 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/turn.ts`:L792-L792 — Hub 第二阶审核草稿组装入口（PS-31）：v2 分支自动打 review_schema_v2 并原样保留结构化数组（锚点：`export function readDraftDeliverable(v2Role: V2Role, draftDir: string, outboxBod`）
- EX-5 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/delivery.ts`:L92-L92 — 交付物按同一 audit.json schema 复核入口（PS-32），合法结构化行应返回 [out, null]（锚点：`export function deliveredOutput(role: string, delivered: PyValue, adapter = "qui`）
- EX-6 [REUSABLE_HELPER] `ts/tests/broker/gate-post-schema.test.ts`:L60-L60 — 门禁正例探针可照此既有 Broker 测试夹具构造 ControlDb/attempt/manifest/bootstrap，再用 PS-12..PS-33 调用真实 RPC（锚点：`const controlDb = ControlDb.open(join(dir, ".agent", "control.db"));`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/constants.ts`:L185-L246 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-pitfall-fileurl.ts.json、ts/mutations/hub-gate-pitfall-negative.ts.json、ts/mutations/hub-gate-pitfall-remount.ts.json、ts/mutations/hub-gate-pitfall-shapes.ts.json、ts/mutations/hub-gate-pitfall-tokens.ts.js（锚点：`探针读仓库里的文件时按 process.cwd() 拼路径`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L127-L2004 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-dirty-landing.ts.json、ts/mutations/hub-i1.ts.json、ts/mutations/hub-k1.ts.json、ts/mutations/hub-k4e.ts.json、ts/mutations/hub-k7.ts.json、ts/mutations/hub-landed-ff.ts.json、ts/mutations/hub-r233.ts.json、ts/mutati（锚点：`if (pyTruthy(pyGet(pyItem(ts, "exec"), "check_ok"))) await warnDirtyLanding(this`）
- AUTO-MUT-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/prompt.ts`:L251-L853 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-quizs-prompt.ts.json、ts/mutations/hub-r241-prompt.ts.json、ts/mutations/hub-regression-limit.ts.json）：保持 L251-L853 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`"## 只读输入目录里的文件（内核）"`）
- AUTO-MUT-4 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/turn.ts`:L401-L401 — 禁扰内核自测变异锚点（来自 ts/mutations/station-ballot.ts.json）：保持 L401-L401 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`if (propSchema instanceof Map && schemaErrors(propSchema, parsed, `$.${propName}`）

## Tombstone（负空间墓志铭，内核校验注入）

- 已切回干净基线：`3a8d96727f0908c34273cd53529d004ed3b17f03`（旧 `## Rework`/`## Retry`/旧 `## Tombstone` 已剥离，工作区从干净基线重新开始）
- 旧 `rework_chain` 已迁入 `rework_chain_superseded`；取证引用：`refs/themis/abandoned/t116-audit-structured-blockers-a2/attempt-004`
- 墓志铭取证路径：`.agent/mailbox/tasks/T116/evidence/tombstone-20261227T104831032249Z.json`

### 已证伪路径（禁止重走）

- attempt-001（G01）：直接手改 audit.json 描述字符串，未先保证 JSON 可解析，也未补提示面和真实业务测试。；证据原文：「json.decoder.JSONDecodeError: Expecting ',' delimiter: line 15 column 71 (char 762)」
- attempt-003（V01）：用 Unicode 转义修 Schema，但新增测试照猜模块路径与导出，且只写六个基本用例，未跑验证便交付。；证据原文：「packages/hub/test/audit-structured-blockers.test.ts(5,38): error TS2307: Cannot find module '@themis/base' or its corresponding type declarations.」
- attempt-004（V01）：续接候选补了大量测试，但仍用对象而非字符串构造 Hub，并沿用错误 EngineRunner/Promise 夹具，未实际跑通检查。；证据原文：「packages/hub/test/audit-structured-blockers.test.ts(723,27): error TS2345: Argument of type '{ repo: string; taskDir: (id: string) => string; }' is not assignable to parameter of type 'string'.」

### 落笔前必读基线代码锚点

- ts/packages/hub/src/mailbox.ts:L60-L63：Hub 只接受字符串 repo；taskDir 是 Hub 方法，不是构造参数。（锚点原文：「constructor(repo: string) {
    this.repo = purePathStr(repo);
    this.root = join(this.repo, ".agent", "mailbox");
  }」）
- ts/packages/hub/test/audit-pre-stub-matrix.test.ts:L27-L29：照真实测试入口导入，并以 REAL_ENGINE_DEPS 等现有夹具构造 EngineRunner。（锚点原文：「import { deliveredOutput, roleSchema } from "../src/delivery.ts";
import { Engine, REAL_ENGINE_DEPS } from "../src/engine.ts";
import { Hub } from "../src/mailbox.ts";」）
- ts/packages/base/src/pyjson.ts:L14-L16：PyDict/PyValue 从 @themis/base/pyjson 导入，不能从包根导入。（锚点原文：「export type PyKey = string | bigint | number | boolean | null;
export type PyValue = null | boolean | bigint | number | string | PyValue[] | PyDict;
export type PyDict = Map<PyKey, PyValue>;」）

## Rework（返工第 1 轮，内核追加）

- 基线 `11df84ab2c9e3f4d38da077ede31e7515c9f2470` 是 attempt-005 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    E       assert (1 == 0)
    
    tests\test_gate_t116_baseline.py:552: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t116_baseline.py::test_static_schema_nine_fields_and_frozen_exports - AssertionError: ['export function stripRepoNavigationIfPresent(normativeText: string): string', 'export function blankCommentsPreservi...ction verifyAuditPreForensics(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[]', ...]
    assert 8 == 11
     +  where 8 = len(['export function stripRepoNavigationIfPresent(normativeText: string): string', 'export function blankCommentsPreservi...ction verifyAuditPreForensics(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[]', ...])
    FAILED tests/test_gate_t116_baseline.py::test_static_engine_and_prompt_a2_wiring - AssertionError: assert 'return verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output);' in '// 调度循环的 Engine（迁移第 ⑤i 片）：kit_hub.py 的 Engine 全部方法，模块函数 resumed_session、release_dependents、land，常数 REDELIVER_TEXT。\n/...(path: string): boolean {\n  try {\n    return statSync(path).isDirectory();\n  } catch {\n    return false;\n  }\n}\n'
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_trigger_boundaries_and_return_target_reconciliation - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"","msg":"f.verifyStructuredBlockers is not a function. (In 'f.verifyStructuredBlockers(hub, ts, suffix, flds.get(\"\\u7ED3\\u8BBA\"), flds, out(rows, extra))', 'f.verifyStructuredBlockers' is undefined)"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_field_codepoints_ids_and_text_rules - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"","msg":"f.verifyStructuredBlockers is not a function. (In 'f.verifyStructuredBlockers(hub, ts, \"4-audit-pre\", \"\\u8FD4\\u5DE5\", fields(), out([\"not a map\"]))', 'f.verifyStructuredBlockers' is undefined)"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_normative_sources_taste_fence_and_text_rejections - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"","msg":"f.verifyStructuredBlockers is not a function. (In 'f.verifyStructuredBlockers(hub, ts, suffix, flds.get(\"\\u7ED3\\u8BBA\"), flds, out(rows, extra))', 'f.verifyStructuredBlockers' is undefined)"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_mutation_spec_fallback_bad_inputs_and_repeated_references - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"","msg":"f.verifyStructuredBlockers is not a function. (In 'f.verifyStructuredBlockers(hub, ts, suffix, flds.get(\"\\u7ED3\\u8BBA\"), flds, out(rows, extra))', 'f.verifyStructuredBlockers' is undefined)"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_target_resolution_sources_boundaries_and_format_failures - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"","msg":"f.verifyStructuredBlockers is not a function. (In 'f.verifyStructuredBlockers(hub, ts, suffix, \"\\u8FD4\\u5DE5\", flds, out([r]))', 'f.verifyStructuredBlockers' is undefined)"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_equivalence_branch_and_formatting_sentinels - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"","msg":"f.verifyStructuredBlockers is not a function. (In 'f.verifyStructuredBlockers(hub, ts, suffix, flds.get(\"\\u7ED3\\u8BBA\"), flds, out(rows, extra))', 'f.verifyStructuredBlockers' is undefined)"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_engine_post_history_confirmed_dismissed_and_stray_rulings - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_engine_hotfix_dual_paths_and_history_injection - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"verifyStructuredBlockers is not defined"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_runtime_prompt_and_worker_audit_block - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"4-audit-pre 运行时缺 structured_blockers"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_required_business_test_suite_executes_real_scenarios - AssertionError: bun test v1.4.2 (744846f84)
      The following filters did not match any test files:
       packages/hub/test/audit-structured-blockers.test.ts
      1013 files were searched [29.00ms]
      
      note: Tests need ".test", "_test_", ".spec" or "_spec_" in the filename (ex: "MyApp.test.ts")
      note: To treat the "packages/hub/test/audit-structured-blockers.test.ts" filter as a path, run "bun test ./packages/hub/test/audit-structured-blockers.test.ts"
      
      Learn more about bun test: https://bun.com/docs/cli/test
      
    assert (1 == 0)
    12 failed, 1 passed in 8.62s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/audit-forensics.ts(873,22): error TS2304: Cannot find name 'verifyStructuredBlockers'.

- V02：退出码 1 ≠ 期望 0

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 注入写失败时回滚已建文件、保留 pending_ballot 与状态不变 [1755.57ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [2175.80ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [6551.08ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [24.66ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.29ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.91ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [13.53ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [110.80ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [14.04ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [688.44ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [728.80ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [737.41ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [610.61ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [41.45ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [742.54ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [447.31ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [959.36ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [1593.27ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [1223.32ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [177.20ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [29.76ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [14.23ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [25.27ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [32.26ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [3.87ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [175.70ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [813.97ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [497.53ms]
    
    1 tests failed:
    (fail) T115 A1 audit-pre stub penetration matrix & review_schema_v2 > matrix verification, proximity ±5, symlink fence, oracle fallback, sentinels, and Engine archiving [397.42ms]
    
     266 pass
     1 fail
     2468 expect() calls
    Ran 267 tests across 15 files. [267.27s]


### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）

- 合同正文引用：第 224-224 行
  「`audit-forensics.ts` 恰公开 PS-1..PS-11 冻结签名（PS-1..PS-8 逐字与行为不变，新增 PS-9/PS-10/PS-11 单行精确声明）」
- 门禁测试文件：tests/test_gate_t116_baseline.py:L149-L149
  「assert len(declarations) == 11, declarations」
- 裁决依据：合同明确要求实现 PS-9/PS-10/PS-11 并在 Engine 双路径接线。候选只有八个导出，G01 的 11 导出断言与引擎接线断言正落在缺口上；TypeScript 未定义符号也证明是实现未完成，不是测试错误。应驳回门禁异议并返工执行端。
- 取证路径：.agent/mailbox/tasks/T116/evidence/triage-20261227T110504725788Z.json

## Rework（返工第 2 轮，内核追加）

- 基线 `4974cfea167ffab7a9c28d232d4af27d7314c89c` 是 attempt-006 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_normative_sources_taste_fence_and_text_rejections - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"{\"target_file\":\"HOLLOW_OR_MISSING_ASSERTION\",\"target_quote\":\"HOLLOW_OR_MISSING_ASSERTION\"}"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_mutation_spec_fallback_bad_inputs_and_repeated_references - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_target_resolution_sources_boundaries_and_format_failures - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"35 行闭区间放行\n+ actual - expected\n\n+ [\n+   'structured_blockers[0].target_quote 长度越界（6..300）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_equivalence_branch_and_formatting_sentinels - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   'structured_blockers[0]: 读不到 mutation-spec.json'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_engine_post_history_confirmed_dismissed_and_stray_rulings - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_engine_hotfix_dual_paths_and_history_injection - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"一审报告的“DoD → 测试 → 断言”映射表漏了 D02（每条 DoD 都要写由哪条测试的哪个断言证明，或者写明“只能人工审阅”）"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_runtime_prompt_and_worker_audit_block - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_required_business_test_suite_executes_real_scenarios - AssertionError: bun test v1.4.2 (744846f84)
      
      packages\hub\test\audit-structured-blockers.test.ts:
      
      # Unhandled error between tests
      -------------------------------
      SyntaxError: Export named 'schemaProblems' not found in module 'C:\Code\.tt-worktrees\ThemisTally-t116-audit-structured-bl-a006-verify-y2zprabi\ts\packages\hub\src\delivery.ts'.
      -------------------------------
      
      
       0 pass
       1 fail
       1 error
      Ran 1 test across 1 file. [151.00ms]
      
    assert (1 == 0)
    10 failed, 3 passed in 8.34s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/test/audit-structured-blockers.test.ts(5,22): error TS2459: Module '"../src/delivery.ts"' declares 'schemaProblems' locally, but it is not exported.
    packages/hub/test/audit-structured-blockers.test.ts(90,19): error TS2339: Property 'properties' does not exist on type 'PyDict'.
    packages/hub/test/audit-structured-blockers.test.ts(91,23): error TS2339: Property 'properties' does not exist on type 'PyDict'.

- V02：退出码 1 ≠ 期望 0

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 注入写失败时回滚已建文件、保留 pending_ballot 与状态不变 [1274.01ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [1233.11ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [3923.44ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [11.12ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.25ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.24ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [8.22ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [48.70ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [7.41ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [504.80ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [495.44ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [514.03ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [394.10ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [18.63ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [755.04ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [423.17ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [1067.28ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [1672.76ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [864.83ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [78.83ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [9.39ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [8.43ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [6.64ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [6.28ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.74ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [85.80ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [407.35ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [336.94ms]
    
    1 tests failed:
    
     267 pass
     1 fail
     1 error
     2486 expect() calls
    Ran 268 tests across 16 files. [197.35s]

## Rework（返工第 3 轮，内核追加）

- 基线 `86885b9cded9aa3a81c1fde5e6db2caafc090a1b` 是 attempt-007 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    FAILED tests/test_gate_t116_baseline.py::test_dynamic_engine_hotfix_dual_paths_and_history_injection - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"一审报告的“DoD → 测试 → 断言”映射表漏了 D02（每条 DoD 都要写由哪条测试的哪个断言证明，或者写明“只能人工审阅”）"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_runtime_prompt_and_worker_audit_block - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_required_business_test_suite_executes_real_scenarios - AssertionError: ) A2 Structured Blockers - verifyStructuredBlockers > allows empty structured_blockers when verdict is 通过 [0.09ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when verdict is 返工 but structured_blockers is missing [0.10ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when verdict is 返工 but structured_blockers is empty [0.04ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when structured_blockers has more than 20 items [0.17ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when blocker_id format is invalid [108.18ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when blocker_kind is invalid [97.29ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when return_target is invalid [93.81ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when return_target set does not match 退回 field [0.92ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when 4-audit-pre has return_target 战后门禁 or 执行端 [92.25ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects duplicate blocker_id [193.15ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when counterexample_input or corrupted_state contains vague phrases [92.72ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects when counterexample_input or corrupted_state starts with - or + [92.07ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects EQUIVALENT_MUTANT_FALLACY in 4-audit-pre [92.55ms]
      (pass) A2 Structured Blockers - verifyStructuredBlockers > rejects EQUIVALENT_MUTANT_FALLACY with return_target 门禁端 in 7-audit-post [0.71ms]
      (pass) A2 Structured Blockers - verifyAuditPostForensics > verifyAuditPostForensics delegates to verifyStructuredBlockers [0.17ms]
      (pass) A2 Structured Blockers - formatVerifiedStructuredBlockers > returns null when output is not a Map [0.26ms]
      (pass) A2 Structured Blockers - formatVerifiedStructuredBlockers > returns null when structured_blockers is missing [0.06ms]
      (pass) A2 Structured Blockers - formatVerifiedStructuredBlockers > returns null when structured_blockers is empty [0.10ms]
      (pass) A2 Structured Blockers - formatVerifiedStructuredBlockers > formats structured_blockers correctly [87.16ms]
      (pass) A2 Structured Blockers - formatVerifiedStructuredBlockers > formats MISSING_FILE sentinel without line number [0.29ms]
      (pass) A2 Structured Blockers - formatVerifiedStructuredBlockers > formats HOLLOW_OR_MISSING_ASSERTION sentinel without line number [0.12ms]
      (pass) A2 Structured Blockers - Integration > valid blocker passes validation [88.53ms]
      (pass) A2 Structured Blockers - Integration > multiple blockers with different return_targets [0.70ms]
      
      1 tests failed:
      (fail) A2 Structured Blockers - Schema Validation > audit.json schema includes structured_blockers with correct structure [6.75ms]
      
       25 pass
       1 fail
       64 expect() calls
      Ran 26 tests across 1 file. [1.54s]
      
    assert (1 == 0)
    10 failed, 3 passed in 10.24s

- V02：退出码 1 ≠ 期望 0

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 注入写失败时回滚已建文件、保留 pending_ballot 与状态不变 [1277.16ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [1325.33ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [4017.01ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [13.27ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.30ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.25ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [8.28ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [44.15ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [7.55ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [487.86ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [484.39ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [491.18ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [403.29ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [15.42ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [465.10ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [444.12ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [1129.21ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [1624.31ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [917.89ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [97.46ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [6.91ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [9.68ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [6.66ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [6.93ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [2.03ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [87.84ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [354.03ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [323.91ms]
    
    1 tests failed:
    (fail) A2 Structured Blockers - Schema Validation > audit.json schema includes structured_blockers with correct structure [3.18ms]
    
     292 pass
     1 fail
     2550 expect() calls
    Ran 293 tests across 16 files. [188.52s]

## Rework（返工第 4 轮，内核追加）

- 基线 `df6aa9b6ad4996fea02612194732ee6ed3ae56d2` 是 attempt-009 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

                ["bun", "test", "--max-concurrency", "4", "--timeout", "30000",
                 "packages/hub/test/audit-structured-blockers.test.ts"],
                cwd=str(TS), timeout=180,
            )
            assert not timed_out, output[-2000:]
            assert rc == 0 and re.search(r"[1-9]\d* pass", output), output[-3000:]
            passed = re.findall(r"^(\d+) pass$", output, flags=re.M)
    >       assert passed and int(passed[-1]) >= 11, "合同第 14 节 11 组场景必须真实执行"
    E       AssertionError: 合同第 14 节 11 组场景必须真实执行
    E       assert ([])
    
    tests\test_gate_t116_baseline.py:554: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_field_codepoints_ids_and_text_rules - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_normative_sources_taste_fence_and_text_rejections - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"{\"target_file\":\"HOLLOW_OR_MISSING_ASSERTION\",\"target_quote\":\"HOLLOW_OR_MISSING_ASSERTION\"}"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_mutation_spec_fallback_bad_inputs_and_repeated_references - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_target_resolution_sources_boundaries_and_format_failures - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"35 行闭区间放行\n+ actual - expected\n\n+ [\n+   'structured_blockers[0].target_quote 长度越界（6..300）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_equivalence_branch_and_formatting_sentinels - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   'structured_blockers[0]: 读不到 mutation-spec.json'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_engine_post_history_confirmed_dismissed_and_stray_rulings - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_engine_hotfix_dual_paths_and_history_injection - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"一审报告的“DoD → 测试 → 断言”映射表漏了 D02（每条 DoD 都要写由哪条测试的哪个断言证明，或者写明“只能人工审阅”）"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_runtime_prompt_and_worker_audit_block - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t116_baseline.py::test_dynamic_required_business_test_suite_executes_real_scenarios - AssertionError: 合同第 14 节 11 组场景必须真实执行
    assert ([])
    9 failed, 4 passed in 6.17s
