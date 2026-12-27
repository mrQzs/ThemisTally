# TASK: t117-audit-equivalence-rulings-a3

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: f3b66378b040f90f7bb0bc22abf414f5c27159dc
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
打通 A3 等价变异审核闭环：在战后门禁声明侧把 `equivalent_kind` 扩为 7 项固定枚举、用 `gate_post_schema_v2` 双阶协议强制非自指守卫并提取 1-based 行区间卡片 `ts.gate_post.equivalent_declarations`；在终审核销侧新增 `equivalence_rulings` 的 1:1 核销、非自指守卫校验、反例推翻禁判通过与 A2 错误稳定拼接；同步 Schema、Broker/Hub 白名单、提示词与角色文档，保持 T110/T111/T112/T115/T116 既有令牌、公开入口与历史夹具兼容。

## Non-goals
- 不改前端、页面、API、Shell、桌面端或任何 `desktop/web/tests/*`。
- 不改 `ts/mutations/*.ts.json` 的任何锚点，不重写 `gatepost.ts:runMutations`、`prompt.ts`、`turn.ts`、`constants.ts` 中已被活跃变异清单锚定的既有行原文；也不改 `ts/packages/hub/src/engine.ts`、`normative.ts`、`schema.ts`、`ts/packages/hub/package.json`。
- 不改 `scripts/hub/schemas/planner.json`、`contract.json` 或 `scripts/hub/coordinator.md`；不改 `tests/test_gate_t110/t112/t113/t114/t115/t116_baseline.py`。
- 不新增 `tests/test_gate_t117_baseline.py`（由 `3-gate-pre` 产生）；不实现开放式等价证明求解器，不自动执行区分输入。
- 不修改 `afterDelivery` 的持久化行为：`equivalence_rulings` 是终审核销证据，仍随最终交付物与 `audit_history` 既有流程处理。
- 不加强或改写 `normative.ts:assertNoCodeLeak` 的既有公共语义；仅按规格调用。

## Repository facts
- 入口与调用链：
  - 声明侧草稿组装：`ts/packages/broker/src/adjudicator.ts` 的 `gate-post` 分支（`allowedPostKeys`）与 `auditor` 分支（`AUDITOR_REVIEW_ARRAY_KEYS` / `ALLOWED_AUDITOR_REVIEW_KEYS`）；`ts/packages/hub/src/turn.ts:readDraftDeliverable` 的同名分支是 Hub 第二阶。
  - 声明校验与执行：`ts/packages/hub/src/gatepost.ts:runMutations` → `mutation-quota.ts:checkWhiteboxMutationQuota` → `mutation-quota.ts:mutationQuotaProblems`；`gate.json` 校验 `mutation_meta`，`audit.json` 校验 `equivalence_rulings`。
  - 行区间与文件安全：`ts/packages/hub/src/normative.ts:locateNormalizedSubstring(haystack, needle, minNormalizedChars)` 空白折叠后返回首次命中的原始 1-based `{ matched, startLine, endLine }`（不保证唯一）；`mutation-quota.ts` 已有私有 `readWorkspaceRegularFile`（安全相对路径 + `firstLinkComponent` + 普通文件检查）；`audit-forensics.ts` 已有 `readPostWorktreePath`、`readMutationSpec`、`safeRelPosixPath`、`tryReadWorktreeDir` 与 `assertNoCodeLeak` 导入可复用。
  - 终审总入口：`ts/packages/hub/src/engine.ts:Engine.verifyDelivery` 的 `7-audit-post` 分支（`contract_checks`、有 `postDefects`、stray `defect_rulings` 与普通分支）全部调用 `audit-forensics.ts:verifyAuditPostForensics`；该入口当前只返回 `verifyStructuredBlockers`。
  - 提示词与常量：`prompt.ts:auditParts` 的 `listed("equivalent", ...)` 是旧自由文本声明；`constants.ts` 的 `OUTPUT_SPECS.audit`、`ROLE_EXTRA_OUTPUT.gate`、`ROLE_EXTRA_OUTPUT.audit` 与 `scripts/hub/worker.md` 的 `<!-- 角色:gate -->`、`<!-- 角色:audit -->` 块是角色文本来源。
- 工具链与锁文件：TypeScript 6.0.3（`ts/package.json` scripts `typecheck = tsc -p tsconfig.json`）+ Bun 1.4.2；锁文件 `ts/bun.lock`。Hub、Broker、Contracts 的测试均为 `bun:test`（不是 vitest），本任务没有 vitest 检查，因此不涉及 vitest 并发参数。
- 基线检查：合同端只读核对了 `tests/test_gate_t111_baseline.py:63` 的旧 4 枚举单行原文、T111 的旧动态夹具（`test_dynamic_equivalent_and_meta_guards` 与 `test_dynamic_audit_post_worker_job_preserves_dismissal_evidence_and_matrix`）、T110/T112/T115/T116 基线相关静态/动态令牌断言、`gate.json`/`audit.json` 的 11 关键字子集与 `required`、`schema.ts:SCHEMA_KEYWORDS`、`turn.ts`/`adjudicator.ts` 白名单、`mutation-quota.ts:mutationQuotaProblems` 现状、`audit-forensics.ts:verifyAuditPostForensics` 接线与 `ts/mutations/*.ts.json` 中命中本 Scope 文件的活跃锚点；未运行测试。合同检查在基线上的结果由内核基线检查记录在执行前给出，执行端不必在动手前另跑整套测试。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/gate.json
  - scripts/hub/schemas/audit.json
  - ts/packages/hub/src/mutation-quota.ts
  - ts/packages/hub/src/gatepost.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/hub/src/audit-forensics.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/constants.ts
  - scripts/hub/worker.md
  - tests/test_gate_t111_baseline.py
  - ts/packages/hub/test/audit-equivalence-rulings.test.ts
- allowed_new_files:
  - ts/packages/hub/test/audit-equivalence-rulings.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t117_*.py
  - tests/test_gate_t110_baseline.py
  - tests/test_gate_t112_baseline.py
  - tests/test_gate_t113_baseline.py
  - tests/test_gate_t114_baseline.py
  - tests/test_gate_t115_baseline.py
  - tests/test_gate_t116_baseline.py
  - tests/test_gate_t0*_baseline.py
  - ts/mutations/*.ts.json
  - scripts/hub/schemas/planner.json
  - scripts/hub/schemas/contract.json
  - scripts/hub/coordinator.md
  - ts/packages/hub/package.json
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts
  - ts/packages/hub/test/audit-pre-stub-matrix.test.ts
  - ts/packages/hub/test/audit-structured-blockers.test.ts
  - ts/packages/hub/test/public-surface-gate.test.ts
  - ts/packages/hub/test/turn-policy.test.ts
  - ts/packages/hub/test/check-guards-monotonicity.test.ts
  - desktop/web/tests/page-app.test.tsx
  - desktop/web/tests/readonly2-app.test.tsx
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 1. Schema 与双阶协议
- `scripts/hub/schemas/gate.json`：
  - 只改 `properties.mutation_meta.items.properties.equivalent_kind.enum` 为 7 项且顺序精确为 `["NONE", "DEAD_DEFENSIVE_BRANCH", "OBSERVATIONALLY_IDENTICAL_MATH", "NON_CONTRACTUAL_LOG_OR_METRIC", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD"]`，并更新其 `description` 说明非 `NONE` 等价变异须提交非自指守卫引用；
  - 在顶层 `properties` 新增可选 `gate_post_schema_v2: {"type":"boolean","const":true,"description":"..."}`；
  - 顶层 `required` 保持 `["letter","report","state"]`、`additionalProperties` 保持 `false`，全文件只用 `SCHEMA_KEYWORDS` 的 11 个关键字。
- `scripts/hub/schemas/audit.json`：
  - 顶层 `properties` 新增可选 `equivalence_rulings`：`type:"array"`，`items` 为对象且 `additionalProperties:false`，`required` 精确为 `["mutation_name","ruling","proof_file","non_self_proof_quote","counterexample_or_guard_note"]`；字段约束：`mutation_name` 字符串 1..200；`ruling` 枚举 `["UPHOLD_EQUIVALENT","OVERTURN_NOT_EQUIVALENT"]`；`proof_file` 字符串 1..260；`non_self_proof_quote` 字符串 6..300；`counterexample_or_guard_note` 字符串 10..260；每项带说明性 `description`；
  - 顶层 `required` 保持 `["letter","report","state"]`、`additionalProperties` 保持 `false`，只用 11 关键字子集。
- `ts/packages/broker/src/adjudicator.ts`：
  - `AUDITOR_REVIEW_ARRAY_KEYS` 追加 `'equivalence_rulings'`（保持既有四项与顺序，新项放末尾），使 Broker 接收并透传该数组，且其 Schema 报错继续经既有 `AUDITOR_REVIEW_ARRAY_KEYS.some((k) => err.includes('/' + k))` 归因为 `draft/review.json: <ajv detail>`；
  - `gate-post` 的 `allowedPostKeys` 保持不含 `'gate_post_schema_v2'`（工人手写时返回 `draft/gate-post.json: unexpected property "gate_post_schema_v2"`），其余 gate-post 逻辑不变。
- `ts/packages/hub/src/turn.ts`：
  - `readDraftDeliverable` 的 `v2Role === "gate-post"` 分支：`allowedPostKeys` 保持不含 `"gate_post_schema_v2"`（手写时返回 `null`）；在分支末尾，对 `chineseType === "交付" || chineseType === "返工完成"` **无条件** `out.set("gate_post_schema_v2", true)`，无论工人是否创建 `draft/gate-post.json`、也无论 `meta` 是否为 `null`；非交付/非返工完成类型不得打标；
  - `v2Role === "auditor"` 分支：`AUDITOR_REVIEW_ARRAY_KEYS` 追加 `"equivalence_rulings"`（其余数组键与顺序不变）；`ALLOWED_AUDITOR_REVIEW_KEYS` 自动包含它；`review.json` 中该键存在且不是数组时返回 `null`，是数组时原样写入 `out`；`review_schema_v2` 的既有自动打标逻辑不变。
- 双阶结果：内核自动打标后的 gate/audit 输出必须通过真实 `deliveredOutput("gate", out)` / `deliveredOutput("audit", out)` 零报错；任何工人手写 `gate_post_schema_v2` 的 `draft/gate-post.json` 必须被 Broker 与 Hub 双端拒收。

### 2. 声明侧配额校验（`mutation-quota.ts:mutationQuotaProblems`）
- `META_EQUIVALENT_KINDS` 扩为 7 项（集合成员精确同上，顺序按上列顺序维护）。
- **历史兼容边界（必须按此实现）**：新增强制守卫与非自指锁只在 `isDict(input.output) && pyTruthy(pyGet(input.output, "gate_post_schema_v2"))` 为真时启用；没有 v2 标记的旧直传 `Map` 夹具（包括 `tests/test_gate_t111_baseline.py::test_dynamic_equivalent_and_meta_guards` 中 `EXHAUSTIVE_NEVER_BRANCH` 空守卫、`DEFENSIVE_UPSTREAM_GUARD` 合法守卫与伪造守卫场景）必须保持基线行为：仅 `DEFENSIVE_UPSTREAM_GUARD` 做旧的守卫反查，其余既有错误与通过结果一字不变。
- v2 标记为真时：
  - 若 `totalEquiv > 0` 且未提交非空 `mutation_meta`，追加问题，信息须包含 `gate_post_schema_v2`、`mutation_meta`、`equivalent`，说明必须在 `draft/gate-post.json` 的 `mutation_meta` 中按固定枚举分类并提交守卫引用；
  - 对每条含非空 `equivalent` 的变异（按 `name` 匹配 `metaByName`；缺名仍由既有 name 集合对账报错）：
    - `equivalent_kind` 必须合法且非 `NONE`（非法值沿用 `equivalent_kind 非法`，`NONE` 沿用既有 `写了 equivalent，但 mutation_meta 标的是 equivalent_kind=NONE`）；
    - `equivalent_guard_file`、`equivalent_guard_quote` 去空白后不得为空，分别报错并须包含 `equivalent_guard_file 不能为空` / `equivalent_guard_quote 不能为空`；
    - 守卫文件按“原路径优先，原路径不存在且以 `src/` 开头时回退剥除 `src/`”解析（用安全相对 POSIX 路径与 `firstLinkComponent`/普通文件检查；原路径存在为符号链接、非普通文件或越界时不得回退，直接拒绝）；读不到时报错并包含 `equivalent_guard_file 指向的文件不存在或不是普通文件` 与原始文件名；
    - 在解析出的守卫文件文本上用 `locateNormalizedSubstring(guardText, guardQuote, 6).matched === true` 校验引文；失败沿用既有句式 `equivalent_guard_quote 在 <guardFile> 里找不到（归一化后至少 6 个非空白字符）`（`<guardFile>` 用 worker 声明的非空路径，空则 `(未填)`）；
    - **声明侧非自指锁**：对 `equivalent_kind !== "NON_CONTRACTUAL_LOG_OR_METRIC"` 且最终实际读取的守卫相对路径归一化后等于该变异实际文件归一化路径时，折叠空白（连续空白折为一个半角空格并去首尾）得 `foldedGuard` 与 `foldedOld`；若 `foldedGuard === foldedOld`、或 `foldedOld.includes(foldedGuard)`、或（`foldedGuard.includes(foldedOld)` 且 `codePoints(foldedGuard).length < codePoints(foldedOld).length + 12`），报错信息必须包含 `equivalent_guard_quote 不能仅复读该变异自身的 old`；
    - `NON_CONTRACTUAL_LOG_OR_METRIC` 豁免上述非自指锁，但仍必须满足非空守卫文件/引文与原文反查。

### 3. `extractEquivalentDeclarations` 精确签名与返回
- 公开导出（PS-1）：`ts/packages/hub/src/mutation-quota.ts` 中
  `export function extractEquivalentDeclarations(spec: PyValue, output: PyValue, workspace: string): PyDict[]`
- 纯函数：不修改 `spec`、`output` 或 `workspace`；按 `spec.mutations` 顺序返回新 `PyDict[]`。
- 仅收集 `spec.mutations` 中 `equivalent` 去空白后非空的项；没有则返回 `[]`。
- `mutation_meta` 从 `output` 读取（数组中的 Map 项按去空白 `name` 建索引，重名取首条，取不到该 name 的 meta 视为无 meta）。
- 每条声明是一个 `Map`，键按下列顺序与类型写入（恰好 11 个键）：
  1. `name`: 去空白后的 string；
  2. `file`: string，变异文件的相对 POSIX 路径；文件按“原路径优先，原路径不存在且以 `src/` 开头时回退剥除 `src/`”解析，读成功时写实际命中路径的归一化结果，读失败时写声明路径的归一化结果；
  3. `mutant_start_line`: bigint（1-based；文件读不到或 `mut.old` 未命中时为 `0n`，不得伪造正行号）；
  4. `mutant_end_line`: bigint（同上）；
  5. `declared_reason`: 去空白后的 `mut.equivalent` string；
  6. `equivalent_kind`: 有 meta 且其 `equivalent_kind` 去空白后非空时写该值，否则写 `"UNCLASSIFIED"`；
  7. `guard_file`: string，守卫文件按同一 `src/` 回退规则解析，读成功写实际命中路径归一化结果，否则写声明路径归一化结果（空则 `""`）；
  8. `guard_start_line`: `bigint | null`；
  9. `guard_end_line`: `bigint | null`；
  10. `guard_quote`: 去空白后的 meta `equivalent_guard_quote` string（无则 `""`）；
  11. `old_snippet`: `mut.old` 原始字符串（不做去空白/改写）。
- 行号解算：变异区间用 `locateNormalizedSubstring(fileText, old, 1)`（要求空白折叠后至少 1 个码点命中），守卫区间用 `locateNormalizedSubstring(guardText, guardQuote, 6)`；命中时写原始 1-based 行号的 bigint；守卫文件读不到、引文为空或未命中时 `guard_start_line`/`guard_end_line` 均为 `null`。`locateNormalizedSubstring` 是首次命中，重复文本返回首次出现的行区间，不得宣称唯一性。

### 4. `runMutations` 状态接入（`gatepost.ts`）
- 保留 `runMutations` 既有签名、返回值、`--check-anchors` 调用链、`--deselect` 派生与全部活跃变异锚点原文行；只在既有锚点行之外追加代码与状态写入。
- 取得 `gate_post` 后、任何可能提前返回的校验之前，清除陈旧 `equivalent_declarations`（与既有 `deselected_mutations_ok`/`mutate_exec_spec`/`deselect_nodes` 清理同处），保证早期失败（缺清单、配额失败、锚点失败等）不残留上一版卡片。
- 在 `--check-anchors` 返回 0 之后，调用 `extractEquivalentDeclarations(spec, output, workspace)`：结果非空则 `gatePost.set("equivalent_declarations", eqDecls)`，为空则 `gatePost.delete("equivalent_declarations")`。锚点校验失败时不得写入卡片。

### 5. 终审卡片与提示面（`prompt.ts`、`constants.ts`、`worker.md`）
- `prompt.ts:auditParts`：保持既有 `listed("equivalent", "## 门禁端声明的等价变异（逐条复核：改了真的测不出来吗）")` 调用与 `const listed =` 结构原样不动；紧随其后（`post` 为真且 `gatePost().equivalent_declarations` 为真值数组时）追加标题精确为 `## 等价变异固定分类与非自指守卫行区间卡片（equivalence_rulings 1:1 核销，内核）` 的节，逐条输出：
  `- <name> [<equivalent_kind>] 变异位置: <display(file)>:L<mStart>-L<mEnd> | 声明守卫: <display(guard_file)>:L<gStart>-L<gEnd>（「<guard_quote>」）| 声明理由: <declared_reason>`
  其中 `display(p)`：`p` 以 `src/` 开头则原样，否则加 `src/` 前缀，空串显示 `(未填)`；`Lx-Ly` 仅在两行号均为正整数 bigint 时输出（bigint 转十进制，不带 `n`），否则输出 `L?-L?`；无声明数组或为空时不出现空节。
- `prompt.ts` 的 `7-audit-post` 提示追加 `equivalence_rulings` 核销规则说明（可放在旧 equivalent 列表/卡片之后），必须包含令牌：`equivalence_rulings`、`UPHOLD_EQUIVALENT`、`OVERTURN_NOT_EQUIVALENT`、`mutation_name`、`proof_file`、`non_self_proof_quote`、`counterexample_or_guard_note`、`NON_CONTRACTUAL_LOG_OR_METRIC`，并说明 1:1、非自指守卫、OVERTURN 禁判通过、返工未显式提交 rulings 时由 A2 结构化退单把关；不得出现旧禁句 `有缺陷时不能判通过`。
- `prompt.ts` 的 `6-gate-post` 提示在保留既有全部令牌（`mutation_meta`、`WIRING_OR_REGISTRATION`、`LITERAL_OR_CONST`、`--deselect`、`candidate_quote`、`normative_quote`、`equivalent`、`dod_id`、`max(M+4`、`ceil(L/25` 等）前提下，追加 7 枚举值、`equivalent_guard_file`/`equivalent_guard_quote` 非自指要求以及 `gate_post_schema_v2` 由内核自动打标、工人禁止手写。
- `constants.ts`：只改 `OUTPUT_SPECS.audit`、`ROLE_EXTRA_OUTPUT.gate`、`ROLE_EXTRA_OUTPUT.audit` 三个字符串字面量，保留既有全部文本与键布局（尤其 `planner:`/`contract:` 独立键与 `contract:`→`gate:` 的既有换行格式）；`OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit` 保持单行字符串字面量并在原行内追加新令牌（7-audit-post 终审须含 `equivalence_rulings`、`UPHOLD_EQUIVALENT`、`OVERTURN_NOT_EQUIVALENT`、`mutation_name`、`proof_file`、`non_self_proof_quote`、`counterexample_or_guard_note`、`NON_CONTRACTUAL_LOG_OR_METRIC`、`1:1`、禁 `通过` 语义）；`ROLE_EXTRA_OUTPUT.gate` 追加 7 枚举与 v2/守卫要求；不得向 `planner`/`contract`/`gate` 键混入 `structured_blockers`。
- `scripts/hub/worker.md`：只改 `<!-- 角色:gate -->` 与 `<!-- 角色:audit -->` 两个块，在既有行之外追加上述 7 枚举 / 非自指守卫 / `gate_post_schema_v2` 禁手写 / `equivalence_rulings` 1:1 / UPHOLD 非自指 / OVERTURN 禁通过 / `NON_CONTRACTUAL_LOG_OR_METRIC` 豁免说明；不得删除既有令牌或添加旧禁句。

### 6. `verifyEquivalenceRulings` 精确签名与核销语义
- 公开导出（PS-2）：`ts/packages/hub/src/audit-forensics.ts` 中
  `export function verifyEquivalenceRulings(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[]`
  （`fields` 参数保留以与其他取证函数同形，不改变判定结论。）
- 判定顺序与门控（`suffix !== "7-audit-post"` 直接返回 `[]`；以下 `output` 非 Map 时按无键处理）：
  1. **历史兼容门控**：若 `!pyTruthy(pyGet(output, "review_schema_v2"))` 且 `!pyTruthy(pyGet(ts, "gate_post"))` 不成立（精确为：`!(pyGet(ts, "gate_post") instanceof Map && (pyGet(ts, "gate_post") as PyDict).has("equivalent_declarations"))`）且 `!(output instanceof Map && output.has("equivalence_rulings"))`，三者同时成立时直接返回 `[]`（保护 T111 workerJob 旧夹具）；
  2. `output.equivalence_rulings` 存在但既不是数组也不是 `undefined`/`null` 时返回 `["equivalence_rulings 必须是数组"]`；
  3. **返工无显式 rulings 豁免**：`pyEq(verdict, "返工")` 且没有非空 `equivalence_rulings` 数组时直接返回 `[]`（区分输入反例与目标定位继续由 A2 的 `structured_blockers`/`EQUIVALENT_MUTANT_FALLACY` 把关，并保护 T116 旧返工夹具）；
  4. **`contract_checks` 模式**：`gatePostModeOf(ts) === "contract_checks"` 时，若显式提交了非空 `equivalence_rulings` 返回包含 `equivalence_rulings 必须省略或写 []` 的错误，否则返回 `[]`；
  5. **等价声明来源**：优先取 `ts.gate_post.equivalent_declarations` 中的有效 Map 项（`name` 非空）；缺该键/非数组时回退 `readMutationSpec(hub, ts)`（先 `post-<attempt>/mutation-spec.json`，再 `ts.gate_post.mutate_spec`，沿用既有符号链接检查），筛选 `equivalent` 去空白后非空的变异；读不到 `mutation-spec.json` 或没有等价变异时按 `eqMutants = []` 处理（不新增“读不到清单”错误，保护既有夹具）；
  6. `eqMutants.length === 0` 时：显式非空 `equivalence_rulings` 返回包含 `当前没有待核销的 equivalent 存活变异声明` 与 `equivalence_rulings 必须省略或写 []` 的错误，否则返回 `[]`；
  7. 其余情况（`通过`，或 `返工` 但显式提交了非空 `equivalence_rulings`）：必须按 `mutation_name` 与 `eqMutants` 精确 1:1 覆盖（不漏、不重、不多）。缺项报错须含 `equivalence_rulings 缺少 mutation_name=<name>` 与 `精确 1:1`；重复须含 `重复的 mutation_name=<name>`；多出须含 `多出未声明的 mutation_name=<name>`；`mutation_name` 空/非字符串须含 `mutation_name` 与 `1:1`；`通过` 时缺省或空数组须含 `结论为通过时`、`equivalence_rulings`、`mutation_name` 与 `精确 1:1`。
- 逐条 rulings 校验（错误前缀统一为 `equivalence_rulings[${mutation_name}]`；`mutation_name` 为空时用 `equivalence_rulings[${i}]`，`i` 从 1 起；各项检查相互独立累加，不因前项失败跳过其余可判定项）：
  - 非 Map 项报错含 `equivalence_rulings[${i}]` 与 `必须是对象`；
  - `ruling` 必须为 `UPHOLD_EQUIVALENT` 或 `OVERTURN_NOT_EQUIVALENT`，否则报错含 `ruling 非法`；
  - `proof_file` 必须非空字符串；在 `post-<attempt>` 工作树按“原路径优先，原路径不存在且以 `src/` 开头时回退剥除 `src/`”安全读取（复用 `safeRelPosixPath`/`firstLinkComponent`/普通文件/严格 UTF-8 检查；原路径存在为符号链接或非普通文件时不得回退），读不到或路径非法时报错含 `proof_file` 与 `读不到`/对应链接错误；`post` 工作树不存在时报错含 `终审找不到候选工作树`；读取失败后继续处理下一条 ruling；
  - `non_self_proof_quote` 必须为非空字符串，且在 `proof_file` 文本上 `locateNormalizedSubstring(proofText, quote, 6).matched === true`，否则报错含 `non_self_proof_quote 未在 <proof_file> 命中（归一化后至少 6 个非空白字符）`；
  - `counterexample_or_guard_note` 必须为字符串且码点数 10..260，并调用 `assertNoCodeLeak("equivalence_rulings[${name}].counterexample_or_guard_note", note, 260, 3)`；过短/过长分别报错含 `counterexample_or_guard_note` 与 `10`/`260`，泄漏报错含 `counterexample_or_guard_note 违反禁代码泄漏约束：` 后接原泄漏原因；
  - **UPHOLD 非自指锁**：`ruling === "UPHOLD_EQUIVALENT"` 且该等价变异 `equivalent_kind !== "NON_CONTRACTUAL_LOG_OR_METRIC"` 时，若 `proof_file` 实际解析路径归一化后等于该变异实际文件路径归一化（两边都按原路径优先/必要时 `src/` 回退后的实际命中路径比较），且 `foldedOld` 非空并满足 `foldedProof === foldedOld`、`foldedOld.includes(foldedProof)`、或（`foldedProof.includes(foldedOld)` 且 `codePoints(foldedProof).length < codePoints(foldedOld).length + 12`），报错原文精确为：
    `equivalence_rulings[${mutation_name}] 选择 UPHOLD_EQUIVALENT 时，non_self_proof_quote 不能仅复读该变异自身的 old 原文，必须引用变异点之外使其等价分类成立的上游守卫、类型定义或平行兜底代码`
    （`old` 取声明 `old_snippet`，回退来源取 `mut.old`；折叠空白规则同第 2 节）；
  - **OVERTURN 禁判通过硬锁**：任一条 `ruling === "OVERTURN_NOT_EQUIVALENT"` 且 `pyEq(verdict, "通过")` 时报错含 `OVERTURN_NOT_EQUIVALENT`、`禁止判`、`通过`、`返工`、`战后门禁`、`执行端`。
- `verifyAuditPostForensics` 保持既有签名（PS-10 不变），实现改为 `return [...verifyStructuredBlockers(hub, ts, suffix, verdict, fields, output), ...verifyEquivalenceRulings(hub, ts, suffix, verdict, fields, output)];`：A2 错误在前、等价核销错误在后，二者必须稳定同时出现，不得提前 return 吞掉任一方。

### 7. 兼容性与旧断言处置
- `tests/test_gate_t111_baseline.py`：**只改第 63 行**，保持单行 1:1 替换（8 空格缩进、单物理行、保留原文件换行风格），旧值→新值严格按 `gate_compat`：把 `"NONE", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD",` 替换为 `"NONE", "DEAD_DEFENSIVE_BRANCH", "OBSERVATIONALLY_IDENTICAL_MATH", "NON_CONTRACTUAL_LOG_OR_METRIC", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD",`。该文件不列入 forbidden_paths；除第 63 行外不得改任何行。
- T111 旧直传夹具（无 `gate_post_schema_v2`）保持原结果；T111 workerJob 旧输出无 `review_schema_v2`、无 `equivalent_declarations`、无 `equivalence_rulings` 必须直接放行；T116 `EQUIVALENT_MUTANT_FALLACY` 返工夹具无 rulings 必须直接放行且 A2 错误链与 `audit_history` 行为不变。
- `tests/test_gate_t112_baseline.py` 必须零改动通过；`tests/test_gate_t110/t115/t116_baseline.py` 不得修改；前端两个过渡用例文件不得修改、不得推翻。
- 凡本 Scope 文件命中 `ts/mutations/*.ts.json` 的既有锚点行（含 `gatepost.ts`、`prompt.ts`、`turn.ts`、`constants.ts`），一律保留原文不动，只做不触碰锚点的追加；`scripts/hub/worker.md` 只在本任务指定角色块内追加。
- 执行报告字段（`contract_conflicts`、`interpretations` 等）没有内容写空数组 `[]`。

### 8. 新测试文件要求（`ts/packages/hub/test/audit-equivalence-rulings.test.ts`）
- 由 A 片创建文件骨架（`import { describe, expect, test } from "bun:test"`，按需导入 Hub/Broker/Engine 既有测试入口与 PS-1/PS-2）；B、C 片只追加各自 `describe` 块，不得重写或弱化前片用例；不得出现 `test.skip`/`only`/`todo`。
- 必须覆盖（真实调用公开入口，不只测私有辅助）：
  1. `gate.json`/`audit.json` 满足 `schemaProblems(...) === []`、11 关键字、`required` 保留、7 枚举顺序、`gate_post_schema_v2` 与 `equivalence_rulings` 字段/枚举/长度；Broker 与 Hub 拒收手写 `gate_post_schema_v2`（Broker 错误码 `VALIDATION_REJECTED`、归因 `draft/gate-post.json`、attempt 仍 RUNNING；Hub 返回 `null`），交付/返工完成（含无 `draft/gate-post.json` 场景）自动打标并通过 `deliveredOutput("gate", out)`，非交付类型不打标；Broker 接收合法 `equivalence_rulings`、非法者归因 `draft/review.json:`，Hub `readDraftDeliverable("auditor")` 保留并自动打 `review_schema_v2` 后通过 `deliveredOutput("audit", out)`；
  2. 声明侧 v2：漏 `mutation_meta`、`NONE`、空守卫、伪造引文、同文件原样复读 old 被 `mutationQuotaProblems` 精准拒收；`DEAD_DEFENSIVE_BRANCH`/`OBSERVATIONALLY_IDENTICAL_MATH`/`NON_CONTRACTUAL_LOG_OR_METRIC` 合法非自指守卫通过；`src/` 前缀回退命中与不无条件剥离、符号链接拒绝；`NON_CONTRACTUAL_LOG_OR_METRIC` 自指豁免仍要求引文命中；无 v2 标记的旧 T111 行为回归；
  3. `extractEquivalentDeclarations`：空返回 `[]`、恰好 11 键及顺序、`UNCLASSIFIED` 回退、1-based bigint 变异/守卫行号（含多行区间）、守卫缺失 null、变异缺失 `0n`、不修改输入、重复文本取首次命中、`src/` 回退实际路径；
  4. `runMutations`：成功写入 `ts.gate_post.equivalent_declarations` 且行号精确、非等价/空声明删除旧键、早期失败与锚点失败清理陈旧键；`turnPrompt` 终审渲染卡片标题与精确行号（无 `n` 后缀）、无声明不渲染空节、旧等价列表仍在；gate/audit 提示、`constants.ts` 与 `worker.md` 新令牌齐全且 T111/T115/T116 旧令牌零回归；
  5. 核销侧：历史三条件豁免；无等价声明/`contract_checks` 下非空 rulings 拒收、空省略放行；返工无 rulings 放行、返工带显式 rulings 走完整校验；`通过` 必填与 1:1 漏/重/多精确拒收；proof `src/` 回退、符号链接/越界/读不到拒绝、引文未命中拒绝、note 码点与 `assertNoCodeLeak` 拒绝；UPHOLD 同文件复读/子串/不足 12 字符拒绝、真实外部守卫通过、`NON_CONTRACTUAL_LOG_OR_METRIC` 豁免通过；OVERTURN+通过拒绝、OVERTURN+返工（配 `EQUIVALENT_MUTANT_FALLACY` structured_blockers）通过；错误归因前缀 `equivalence_rulings[<name>]`；
  6. Engine 与拼接：`Engine.verifyDelivery` 在 `7-audit-post` 的 `whitebox_mutate` 与 `contract_checks` 路径都触发新核销；`verifyAuditPostForensics` 同时返回 A2 与等价核销错误（构造返工：A2 错误 + 缺 ruling 或自指错误同时存在）；T111/T116 旧夹具回归。

## Steps
1. **A 片（协议与提示）**：实现第 1、5、7 节中的 `gate.json`、`audit.json`、`adjudicator.ts`、`turn.ts`、`prompt.ts`、`constants.ts`、`worker.md` 改动，并同步完成 `tests/test_gate_t111_baseline.py` 第 63 行单行替换（必须与 `gate.json` 7 枚举同片，否则 A 片跑 V05 必红）；创建 `ts/packages/hub/test/audit-equivalence-rulings.test.ts` 骨架并写第 8 节第 1 组用例。运行 V00/V01/V02/V03/V04/V05/V06/V07 中与本片相关项（至少 V01、V02、V03、V04、V05、V06）。
2. **B 片（声明与行区间）**：仅在 A 片完成后实施 `mutation-quota.ts` 与 `gatepost.ts` 的第 2–4 节改动；向共享新测试文件追加第 8 节第 2–4 组 `describe`（不重写 A 片用例，不得改 A 片源码文件）。运行 V01/V02/V05/V06/V07。
3. **C 片（终审核销）**：仅在 A/B 片完成后实施 `audit-forensics.ts` 的第 6 节改动；向共享新测试文件追加第 8 节第 5–6 组 `describe`；若时间不足可再拆 C1（实现 `audit-forensics.ts`）与 C2（只追加测试），但不得改写前片测试。运行全部 Validation commands（含 V01–V07 与 G01 相关回归），汇总退出码、关键用例名、`gateCompatReport` 的 `unlisted_total`/`unchanged_total` 均为 0、变更文件范围核对，写入执行报告。
4. 任何一步发现必须修改 Scope 外文件、或与 `ts/mutations/*.ts.json` 活跃锚点行冲突，立即停止并在报告中说明，不得自行扩大范围或改写锚点。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：300s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t117_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V00（必要）：`bun install --frozen-lockfile` · cwd：ts · 超时：300s · 期望退出码：0
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V03（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V04（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V05（必要）：`python -m pytest tests/test_gate_t110_baseline.py tests/test_gate_t111_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V06（必要）：`python -m pytest tests/test_gate_t112_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V07（必要）：`python -m pytest tests/test_gate_t115_baseline.py tests/test_gate_t116_baseline.py -q` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`

## Definition of done
- D01：`gate.json`/`audit.json` 仅用 11 关键字子集且保留 `required`；7 枚举顺序精确、`gate_post_schema_v2: const true` 与 `equivalence_rulings` 五字段/枚举/长度正确；Broker 与 Hub 双端拒收手写 `gate_post_schema_v2`（Broker `draft/gate-post.json` 归因、`VALIDATION_REJECTED`、attempt RUNNING），Hub 对交付/返工完成无条件自动打标（含无 `draft/gate-post.json`）并通过 `deliveredOutput("gate", out)`，非交付不打标；`equivalence_rulings` 在 Broker/Hub 数组白名单、非法者归因 `draft/review.json:`、合法者通过 `deliveredOutput("audit", out)`；证据：G01、V01、V02、V03、V04；目的：把双阶 Schema 与两端白名单闭环钉死，同时不误伤旧协议与工人手写伪造面。
- D02：v2 标记下 `mutationQuotaProblems` 对等价变异强制非 `NONE` 固定枚举、非空守卫文件/引文、`src/` 回退读取与原文反查，并执行声明侧非自指锁（`NON_CONTRACTUAL_LOG_OR_METRIC` 仅豁免自指锁）；漏 meta/NONE/空守卫/伪造引文/同文件复读 old 全部精准拒收，三类新枚举合法非自指守卫通过；无 v2 标记的旧 T111 直传夹具与旧 DEFENSIVE 守卫行为零回归；证据：G01、V01、V02、V05；目的：让门禁端只能提交可被反查的非自指守卫分类，又不破坏历史夹具。
- D03：`extractEquivalentDeclarations` 按 PS-1 精确签名导出，为纯函数，按 spec 顺序返回恰好 11 键的 `PyDict[]`；变异与守卫行区间为原始 1-based bigint（守卫缺失为 null，变异缺失为 `0n`），`equivalent_kind` 无 meta 回退 `UNCLASSIFIED`，`src/` 回退记录实际命中路径，重复文本取首次命中；证据：G01、V01、V02；目的：让终审卡片数据可机械核销且不伪造行号或唯一性。
- D04：`runMutations` 在取得 `gate_post` 后即清理陈旧 `equivalent_declarations`，在 `--check-anchors` 成功后写入/删除新声明；成功/空声明/早期失败/锚点失败四类状态正确，全部活跃变异锚点原文行保持不变；`turnPrompt` 终审紧随旧 equivalent 列表渲染精确标题与 `src/<file>:Lx-Ly` 卡片（bigint 不带 `n`、无声明不渲染空节），gate/audit 提示、`constants.ts` 三个指定键与 `worker.md` 两个角色块新令牌齐全且 T111/T112/T115/T116 旧令牌与单行格式零回归；证据：G01、V01、V02、V04、V05、V06、V07；目的：让声明数据真实进入终审输入且不触碰变异的门禁锚点。
- D05：`verifyEquivalenceRulings` 按 PS-2 导出；历史三条件豁免、`contract_checks`、无等价声明、返工无 rulings 豁免、`通过` 必填与 1:1 漏/重/多、proof 安全读取与 `src/` 回退、引文命中、note 码点与禁泄漏、UPHOLD 非自指锁（含 `NON_CONTRACTUAL_LOG_OR_METRIC` 豁免）、OVERTURN 禁判通过均按第 6 节精确归因；`verifyAuditPostForensics` 返回 A2 与等价核销错误的稳定拼接，不提前 return 吞掉任一方；证据：G01、V01、V02、V05、V07；目的：把终审从开放式证明变成可机械核销的反例/守卫闭环，封死同源复读与反例误放行。
- D06：`Engine.verifyDelivery` 在 `7-audit-post` 的 `whitebox_mutate` 与 `contract_checks` 两条路径都触发新核销（不改 `engine.ts`）；新测试文件覆盖第 8 节全部 6 组场景，无 `skip`/`only`/`todo`，被 V02 真实执行并含关键业务用例；T116 A2 错误并存与 T111 旧夹具零回归；证据：G01、V01、V02、V03、V04、V07；目的：证明新规则接在现役总入口上，不是孤立的私有函数。
- D07：`tests/test_gate_t111_baseline.py` 仅第 63 行按 `gate_compat` 单行 1:1 替换，`gateCompatReport` 的 `unlisted_total === 0n` 且 `unchanged_total === 0n`；T110/T111/T112/T115/T116 基线零越权改动全绿；任务书全部 pytest、typecheck、Hub、contracts、broker 命令均退出 0 并在报告记录退出码与关键用例名；证据：G01、V00、V01、V02、V03、V04、V05、V06、V07、scope、review；目的：证明旧门禁兼容承诺被机械对账且全量回归真实执行。
- D08：所有修改与新增都在 Scope 允许集合内，未触碰任何 `forbidden_paths`、`ts/mutations/*.ts.json`、前端文件或既有其他基线；活跃变异锚点行原文保留；证据：scope、review、V02；目的：守住三片并集范围与既有变异锚点稳定。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如目标签名/锚点行/T111 第 63 行原文变化）。
- 必须修改 Scope 允许范围之外的文件才能继续，或必须改写 `ts/mutations/*.ts.json` 锚点行。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 9
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 21600
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配（单片 attempt 2400s）：读码与范围核对 500s；实现或追加测试 900s；补写/修订测试 500s；必要检查与回归 350s；报告与交差 150s；合计不超过 2400s。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D08，列出自检命令与结果、`gateCompatReport` 的 `unlisted_total`/`unchanged_total`、变更文件范围核对、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不改写 T111 第 63 行以外的基线、不改写前端过渡用例。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/mutation-quota.ts`：`export function extractEquivalentDeclarations(spec: PyValue, output: PyValue, workspace: string): PyDict[]`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function verifyEquivalenceRulings(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[]`

## Repo navigation

> 以下代码定位由内核在基线 `4454632bf9a7` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/mutation-quota.ts`:L62-L67 — 等价分类固定枚举的现有定义，T117 在此扩展为七项并保持顺序一致。（锚点：`const META_EQUIVALENT_KINDS = new Set([`）
- NAV-2 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/mutation-quota.ts`:L344-L344 — 战后声明配额与等价守卫校验总入口，新 v2 强制规则接入此函数。（锚点：`export function mutationQuotaProblems(input: MutationQuotaInput): string[] {`）
- NAV-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/mutation-quota.ts`:L595-L598 — 现有守卫反查只覆盖旧分类，扩展时须保留旧直调夹具兼容并避免路径前缀绕过。（锚点：`if (entry.equivalentKind === "DEFENSIVE_UPSTREAM_GUARD") {`）
- NAV-4 [REUSABLE_HELPER] `ts/packages/hub/src/normative.ts`:L84-L88 — 空白折叠匹配并返回原始一基行号的现成辅助函数，供声明和核销复用。（锚点：`export function locateNormalizedSubstring(`）
- NAV-5 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/gatepost.ts`:L464-L465 — 战后变异执行入口，新声明卡片在锚点核验后写入且不得改动活跃锚点原文。（锚点：`export async function runMutations(hub: Hub, ts: PyDict, workspace: string, stag`）
- NAV-6 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/gatepost.ts`:L501-L503 — 锚点核验成功边界，声明提取应放在此后并另行清理陈旧卡片键。（锚点：`let [code, out] = await deps.runPd(hub, ["mutate", "--tree", purePathStr(workspa`）
- NAV-7 [REUSABLE_HELPER] `ts/packages/hub/src/audit-forensics.ts`:L1329-L1329 — 已有安全变异清单读取与回退入口，终审回退提取等价变异时复用。（锚点：`function readMutationSpec(hub: Hub, ts: PyDict): { mutations: Array<Record<strin`）
- NAV-8 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/audit-forensics.ts`:L1895-L1897 — 终审取证总入口，新核销规则须与 A2 结构化阻塞项检查结果拼接。（锚点：`export function verifyAuditPostForensics(hub: Hub, ts: PyDict, suffix: string, v`）
- NAV-9 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L1393-L1393 — 既有缺陷裁决与终审取证并发错误拼接点，保护 T116 错误并存行为。（锚点：`return this.verifyAuditPostDefectRulings(ts, verdict, fields, output, postDefect`）
- NAV-10 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/prompt.ts`:L831-L831 — 旧等价声明提示词锚点，新行区间卡片紧随其后追加而不是替换此句。（锚点：`listed("equivalent", "## 门禁端声明的等价变异（逐条复核：改了真的测不出来吗）");`）
- NAV-11 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/turn.ts`:L1010-L1016 — 战后草稿键白名单，内部 v2 标记必须继续排除在工人可写键之外。（锚点：`const allowedPostKeys = new Set([`）
- NAV-12 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/turn.ts`:L1065-L1070 — 审核端双阶自动打标的现有范式，战后门禁标记应保持同样的交付语义。（锚点：`if (reviewRaw === null) {`）
- NAV-13 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/turn.ts`:L1055-L1055 — Hub 审核数组键集合，新增 equivalence_rulings 必须与 Broker 对称扩展。（锚点：`const AUDITOR_REVIEW_ARRAY_KEYS = ["defect_rulings", "stub_penetration_matrix", `）
- NAV-14 [TYPE_OR_SCHEMA_DEF] `ts/packages/broker/src/adjudicator.ts`:L4163-L4163 — Broker 审核数组键集合，新增字段须保持错误归因到 draft/review.json。（锚点：`const AUDITOR_REVIEW_ARRAY_KEYS = ['defect_rulings', 'stub_penetration_matrix', `）
- NAV-15 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/schema.ts`:L13-L15 — 内核只认十一关键字子集，两个 Schema 扩展不得引入条件或组合关键字。（锚点：`export const SCHEMA_KEYWORDS: ReadonlySet<string> = new Set([`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/constants.ts`:L185-L246 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-pitfall-fileurl.ts.json、ts/mutations/hub-gate-pitfall-negative.ts.json、ts/mutations/hub-gate-pitfall-remount.ts.json、ts/mutations/hub-gate-pitfall-shapes.ts.json、ts/mutations/hub-gate-pitfall-tokens.ts.js（锚点：`探针读仓库里的文件时按 process.cwd() 拼路径`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/gatepost.ts`:L112-L730 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-f.ts.json、ts/mutations/hub-r232.ts.json、ts/mutations/hub-r240.ts.json）：保持 L112-L730 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`return pyTruthy(base) ? base : pyItem(pyItem(ts, "oracle"), "sha");`）
- AUTO-MUT-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/prompt.ts`:L251-L861 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-quizs-prompt.ts.json、ts/mutations/hub-r241-prompt.ts.json、ts/mutations/hub-regression-limit.ts.json）：保持 L251-L861 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`"## 只读输入目录里的文件（内核）"`）
- AUTO-MUT-4 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/turn.ts`:L401-L401 — 禁扰内核自测变异锚点（来自 ts/mutations/station-ballot.ts.json）：保持 L401-L401 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`if (propSchema instanceof Map && schemaErrors(propSchema, parsed, `$.${propName}`）

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t111_baseline.py", "test": "test_static_gate_and_audit_schemas_extend_without_changing_required", "old": "\"NONE\", \"EXHAUSTIVE_NEVER_BRANCH\", \"IDEMPOTENT_FAST_PATH\", \"DEFENSIVE_UPSTREAM_GUARD\",", "new": "\"NONE\", \"DEAD_DEFENSIVE_BRANCH\", \"OBSERVATIONALLY_IDENTICAL_MATH\", \"NON_CONTRACTUAL_LOG_OR_METRIC\", \"EXHAUSTIVE_NEVER_BRANCH\", \"IDEMPOTENT_FAST_PATH\", \"DEFENSIVE_UPSTREAM_GUARD\","}
```

## Tombstone（负空间墓志铭，内核校验注入）

- 已切回干净基线：`c310e8fb65cbcd37580f2e98647ed2a5a3cbd1ea`（旧 `## Rework`/`## Retry`/旧 `## Tombstone` 已剥离，工作区从干净基线重新开始）
- 旧 `rework_chain` 已迁入 `rework_chain_superseded`；取证引用：`refs/themis/abandoned/t117-audit-equivalence-rulings-a3/attempt-002`
- 墓志铭取证路径：`.agent/mailbox/tasks/T117/evidence/tombstone-20261227T201234739881Z.json`

### 已证伪路径（禁止重走）

- attempt-002（G01）：仅扩展 7 项等价枚举，D01-D08 仍未实现，G01 连续两轮 8 failed。；证据原文：「8 failed, 3 passed in 8.04s」

### 落笔前必读基线代码锚点

（无）

## Rework（返工第 1 轮，内核追加）

- 基线 `f3b66378b040f90f7bb0bc22abf414f5c27159dc` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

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
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"终审找不到候选工作树: 当前没有待核销的 equivalent 存活变异声明 | equivalence_rulings 必须省略或写 []"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t117_baseline.py::test_dynamic_hub_double_stage_protocol_and_prompt_rendering - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t117_baseline.py::test_dynamic_broker_double_stage_rejection_and_attribution - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Broker 数组透传\n+ actual - expected\n\n+ undefined\n- [\n-   {\n-     counterexample_or_guard_note: 'A reachable input changes observable behavior.',\n-     mutation_name: 'equiv',\n-     non_self_proof_quote: 'alreadyValidated(input)',\n-     proof_file: 'pkg/guard.ts',\n-     ruling: 'OVERTURN_NOT_EQUIVALENT'\n-   }\n- ]\n"}
    FAILED tests/test_gate_t117_baseline.py::test_dynamic_declarations_have_exact_order_types_and_line_ranges - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n4n !== 5n\n"}
    FAILED tests/test_gate_t117_baseline.py::test_dynamic_run_mutations_four_states - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'pkg/a.ts', LF will be replaced by CRLF the next time Git touches it
    warning: in the working copy of 'pkg/guard.ts', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   'mutation_meta 的 equiv 写了 equivalent_kind=EXHAUSTIVE_NEVER_BRANCH，但 mutation_spec 里这条变异没有 equivalent 字段'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t117_baseline.py::test_dynamic_engine_and_contract_suite_execution_wiring - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"contract_checks 省略 rulings 必须按合同第 6 节第 4 步放行\n+ actual - expected\n\n+ [\n+   'equivalence_rulings 缺少 mutation_name=equiv，必须精确 1:1',\n+   '结论为通过时 equivalence_rulings 必须提供 mutation_name，精确 1:1'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t117_baseline.py::test_dynamic_rulings_cover_one_to_one_and_return_verdict_lock - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"contract_checks 省略 rulings 放行\n+ actual - expected\n\n+ [\n+   'equivalence_rulings 缺少 mutation_name=equiv，必须精确 1:1',\n+   '结论为通过时 equivalence_rulings 必须提供 mutation_name，精确 1:1'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t117_baseline.py::test_dynamic_ruling_proof_safety_non_self_guard_and_a2_concat - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"终审找不到候选工作树: 当前没有待核销的 equivalent 存活变异声明 | equivalence_rulings 必须省略或写 []"}
    7 failed, 4 passed in 41.37s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/audit-forensics.ts(1947,24): error TS2345: Argument of type 'Map<string, unknown>' is not assignable to parameter of type 'PyDict'.
      Type 'unknown' is not assignable to type 'PyValue'.
    packages/hub/src/mutation-quota.ts(739,30): error TS2345: Argument of type 'number | null' is not assignable to parameter of type 'string | number | bigint | boolean'.
      Type 'null' is not assignable to type 'string | number | bigint | boolean'.
    packages/hub/src/mutation-quota.ts(740,28): error TS2345: Argument of type 'number | null' is not assignable to parameter of type 'string | number | bigint | boolean'.
      Type 'null' is not assignable to type 'string | number | bigint | boolean'.
    packages/hub/src/mutation-quota.ts(753,29): error TS2345: Argument of type 'number | null' is not assignable to parameter of type 'string | number | bigint | boolean'.
      Type 'null' is not assignable to type 'string | number | bigint | boolean'.
    packages/hub/src/mutation-quota.ts(754,27): error TS2345: Argument of type 'number | null' is not assignable to parameter of type 'string | number | bigint | boolean'.
      Type 'null' is not assignable to type 'string | number | bigint | boolean'.

- V02：退出码 1 ≠ 期望 0

    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [8.31ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [8.15ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [5.98ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [6.89ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.40ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [63.95ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [350.28ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [268.40ms]
    
    23 tests failed:
    (fail) D01: Schema and Protocol Validation > gate.json and audit.json satisfy schema constraints [2.36ms]
    (fail) D01: Schema and Protocol Validation > Hub auto-stamps gate_post_schema_v2 for delivery/rework [2.71ms]
    (fail) D01: Schema and Protocol Validation > Hub rejects hand-written gate_post_schema_v2 [0.91ms]
    (fail) D01: Schema and Protocol Validation > Hub preserves equivalence_rulings in auditor role [0.95ms]
    (fail) D02: Declaration-side v2 Quota > v2 rejects missing mutation_meta [0.70ms]
    (fail) D02: Declaration-side v2 Quota > v2 rejects NONE equivalent_kind [0.88ms]
    (fail) D02: Declaration-side v2 Quota > v2 rejects self-referential guard [0.63ms]
    (fail) D02: Declaration-side v2 Quota > v2 accepts valid non-self-referential guard [0.48ms]
    (fail) D02: Declaration-side v2 Quota > NON_CONTRACTUAL_LOG_OR_METRIC exempts self-reference lock [0.59ms]
    (fail) D03: extractEquivalentDeclarations > returns empty array when no equivalent mutations [0.54ms]
    (fail) D03: extractEquivalentDeclarations > extracts declarations with correct 11 keys [0.89ms]
    (fail) D03: extractEquivalentDeclarations > UNCLASSIFIED fallback when no meta [0.68ms]
    (fail) D04: runMutations State Integration > writes equivalent_declarations after anchor check [1.27ms]
    (fail) D04: runMutations State Integration > deletes equivalent_declarations when empty [0.68ms]
    (fail) D05: verifyEquivalenceRulings > returns empty for non-7-audit-post suffix [0.21ms]
    (fail) D05: verifyEquivalenceRulings > historical compatibility gate [0.19ms]
    (fail) D05: verifyEquivalenceRulings > rejects non-array equivalence_rulings [0.15ms]
    (fail) D05: verifyEquivalenceRulings > rework without rulings is exempt [0.11ms]
    (fail) D05: verifyEquivalenceRulings > requires 1:1 coverage for pass verdict [0.11ms]
    (fail) D05: verifyEquivalenceRulings > rejects OVERTURN with pass verdict [0.64ms]
    (fail) D05: verifyEquivalenceRulings > UPHOLD non-self-reference lock [0.60ms]
    (fail) D05: verifyEquivalenceRulings > accepts valid UPHOLD with external proof [0.69ms]
    (fail) D06: Engine and Concatenation > verifyAuditPostForensics concatenates A2 and equivalence errors [0.71ms]
    
     278 pass
     23 fail
     2618 expect() calls
    Ran 301 tests across 17 files. [161.66s]
