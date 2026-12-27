# TASK: t115-audit-pre-stub-matrix-a1

## Identity
- plan_version: 7
- repository: ThemisTally
- base_sha: f2addf661788b41b9ce8ae941ee089e83a6ce7ab
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
为一审（`4-audit-pre`）建立受规范合同原文与战前门禁测试原文双重反查约束的《最小作弊穿透表（`stub_penetration_matrix`）》取证底座：扩展 `scripts/hub/schemas/audit.json` 并在 Broker/Hub 草稿协议上闭环 `review_schema_v2` 双阶白名单，新建 `ts/packages/hub/src/audit-forensics.ts` 实现整文件保持行号去注释、多命中就近行号与可执行断言判定及 1:1 DoD 矩阵核验，把核验接入 `Engine.verifyDelivery`，在一审通过后归档反算行号的证据，并同步审核端提示词与交差规范。本任务是审核端协议改造，不是桌面 UI、真实外壳或本机服务改造。

## Non-goals
- 不实现 A2 的 `structured_blockers` 三要素退单反例锁，不实现 A3 的 `6-gate-post` 等价声明扩展、`gate_post_schema_v2`、`equivalent_declarations`、`equivalence_rulings`。
- 不修改 `normative.ts`、`gatepost.ts`、`mutation-quota.ts`、`scripts/hub/schemas/gate.json`、`scripts/hub/schemas/planner.json`、`scripts/hub/schemas/contract.json`、`ts/mutations/*.ts.json` 或任何既有 `tests/test_gate_t*_baseline.py`。
- 不退役任何旧过渡断言；不修改 `desktop/web/tests/page-app.test.tsx` 与 `desktop/web/tests/readonly2-app.test.tsx` 的两条“（过渡）”用例，两个前端文件不进入允许修改范围。
- 不新增独立 schema 文件，不引入通用 TypeScript/Python 全语法解析器、模糊测试执行或跨仓依赖升级，不改动其他角色提示词块与不相关行为。
- 不修改 `ts/packages/hub/src/index.ts` 桶文件（仓库规范禁止桶文件）；新模块只通过 `ts/packages/hub/package.json#exports` 暴露。

## Repository facts
- 入口与调用链：
  - 草稿与交付链：`ts/packages/broker/src/adjudicator.ts` 的 auditor 分支（约 4163–4183 读 `draft/review.json`、约 4370–4377 组装 letter 与 `defect_rulings`、约 4530–4536 把 schema 错误归因到 `draft/review.json`）；`ts/packages/hub/src/turn.ts` 的 `readDraftDeliverable` auditor 分支（约 1054–1082，当前用 `readJsonDictOrNull` 读 `draft/review.json` 并只提取 `defect_rulings`）；`ts/packages/hub/src/delivery.ts` 的 `deliveredOutput` 调 `schemaErrors(roleSchema(role), delivered)` 对照同一份 `scripts/hub/schemas/audit.json`。
  - 一审与归档链：`ts/packages/hub/src/engine.ts` 的 `verifyDelivery`（`4-audit-pre` 分支位于 D06/D07/D08/D09 行附近）与 `afterDelivery`（`suffix === "4-audit-pre"` 块含 A07/A09/A10 锚点行；现有 `audit_pre` 更新在 `const auditPre = dict(pyItem(ts, "audit_pre"), "update");` 之后写入 `verdict/target/contract_sha256/oracle_sha`，归档与计数须接在这一更新之后）。`Engine.stageWorkspace` 已把一审工作树指向 `ts.oracle.sha` 的 `gate` worktree。现有归档参考 `archiveTriageEvidence`（`engine.ts` 约 902–920）的 `.agent/mailbox/tasks/<mainTask>/evidence/<prefix>-<utcCompact>.json` 同秒 `-1/-2` 去重写法。
  - 合同与规范链：`ts/packages/hub/src/contract.ts` 的 `contractPaths(hub, ts)` 与 `dodCoverageProblems`；`ts/packages/hub/src/normative.ts` 的 `extractNormativeContract`、`locateNormalizedSubstring`、`assertNoCodeLeak`、`readGitBlobText`；`ts/packages/hub/src/letters.ts` 的 `splitReturnNames`；`@themis/base/pypath` 的 `firstLinkComponent`。
  - schema 约束：`ts/packages/hub/src/schema.ts` 的 `SCHEMA_KEYWORDS` 只允许 `type`、`properties`、`required`、`additionalProperties`（必须为 `false`）、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`（仅 ASCII，禁 `(?P...)`）、`description` 等 11 关键字。
  - 提示词与常量：`ts/packages/hub/src/constants.ts` 的 `OUTPUT_SPECS.audit`（约 192 行）与 `ROLE_EXTRA_OUTPUT.audit`（约 200 行）；`ts/packages/hub/src/prompt.ts` 的 audit 草稿清单（约 526 行，`turnPrompt` 内按角色拼装）、`auditParts`（约 746 行起，一审分支以 `if (stage === "4-audit-pre")` 起 `## 公开契约面复核（一审必查）` 段）、导出函数 `turnPrompt(agent, taskId, ...)`（约 446 行，T111 门禁用 `turnPrompt(hub, ts, "audit-sonnet", "<task>-7-audit-post", [], root)` 取真实运行时提示）；`scripts/hub/worker.md` 的 `<!-- 角色:audit -->` 块。
  - schema 现状：`scripts/hub/schemas/audit.json` 当前为 CRLF，顶层 `additionalProperties: false`、`required: ["letter","report","state"]`，顶层属性仅 `letter`、`report`、`state`、`defect_rulings`。
  - 包导出：`ts/packages/hub/package.json#exports` 当前无 `./audit-forensics`，其余导出键均在。
  - 活跃变异锚点：`ts/mutations/hub-i1.ts.json` 钉住 `engine.ts` 的 D06（`if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];`）、D07（`if (suffix === "4-audit-pre") return dodCoverageProblems(`）、D08（`if (pyEq(verdict, "通过") && pyTruthy(defects())) {`）、D09（`const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects"); // 照 Python 短路：结论不是“通过”就不读`）以及 A07–A11；另 `ts/mutations/hub-r241.ts.json` 等钉住 `turn.ts` 等的既有行。
- 工具链与锁文件：TypeScript 6.0.3 + Bun 1.4.2 单一工作区；依赖安装 cwd 为 `ts`，锁文件为 `ts/bun.lock`，合同 `dependency_changes: forbidden`（修改 `ts/packages/hub/package.json` 仅限 `exports` 键，不增删依赖）。
- 兼容性锚点：`ts/tests/broker/adjudicator-tools.test.ts:895` 用 `{conclusion:'通过',return_to:'无',blockers:'无'}` 直调 Broker 静态校验必须继续通过；T111 的终审 `workerJob` 用例构造无 `review_schema_v2` 的 output 直调 `Engine.verifyDelivery`，必须继续兼容；`tests/test_gate_t111_baseline.py` 要求 audit 运行时提示含 `defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`DISMISSED_UNDEFINED_BOUNDARY`、`DISMISSED_GATE_TEST_DEFECT`、`ABSENT_IN_NORMATIVE_CONTRACT`、`deselected_mutations_ok`、`mutate_exec_spec`、`dismissed_whitebox_tests`、`advisory_boundary_notes`、`equivalent`、`expect_missed`、`unmutated`、`public_surface`、`bound_surface_ids`、`内部实现细节`、`公开契约面`，且 audit 运行时提示不得含“有缺陷时不能判通过”，`ROLE_EXTRA_OUTPUT.audit` 含 `defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`deselected_mutations_ok`，`OUTPUT_SPECS.audit` 含 `defect_rulings`；`tests/test_gate_t112_baseline.py` 用正则 `\bplanner:\s*("...")\s*,\s*\n\s*contract:` 与 `\bcontract:\s*("...")\s*,\s*\n\s*gate:` 提取 `constants.ts`，并断言 `package["exports"].get("./navigation") == "./src/navigation.ts"`。
- 基线检查：内核已在基线记录 `.agent/runs/t115-audit-pre-stub-matrix-a1/baseline/03/checks.json`：`G01` 退出码 1、`9 failed`（基线应失败：4 条静态红在业务断言、5 条动态因目标模块缺失短路）；`V00`、`V01` 退出码 0；`V02` 实得 `264 pass`；`V03` 实得 `12 pass`；`V04` 实得 `63 pass`；`V05` 实得 `52 passed`。执行端不必在动手前先重跑整套基线，改动完成后按 Validation commands 复跑即可。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/audit.json
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/package.json
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/prompt.ts
  - scripts/hub/worker.md
  - ts/packages/hub/src/audit-forensics.ts
  - ts/packages/hub/test/audit-pre-stub-matrix.test.ts
- allowed_new_files:
  - ts/packages/hub/src/audit-forensics.ts
  - ts/packages/hub/test/audit-pre-stub-matrix.test.ts
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t115_*.py, tests/test_gate_t*_baseline.py, ts/mutations/*.ts.json, scripts/hub/schemas/gate.json, scripts/hub/schemas/planner.json, scripts/hub/schemas/contract.json, ts/packages/hub/src/normative.ts, ts/packages/hub/src/gatepost.ts, ts/packages/hub/src/mutation-quota.ts, ts/packages/hub/src/index.ts, desktop/web/tests/page-app.test.tsx, desktop/web/tests/readonly2-app.test.tsx
- dependency_changes: forbidden（`ts/packages/hub/package.json` 仅允许追加 `"exports"` 的 `"./audit-forensics": "./src/audit-forensics.ts"`，不得增删依赖或改动其他字段）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
### 1. `scripts/hub/schemas/audit.json`（11 关键字子集）
- 保留现有 `letter`、`report`、`state`、`defect_rulings` 语义与 JSON 结构不变（含 CRLF 换行风格、`additionalProperties: false`、顶层 `required` 仍为 `["letter","report","state"]`）。
- 顶层 `properties` 仅追加三个可选属性：
  - `stub_penetration_matrix`：`type: "array"`；`items` 为 `type: "object"`、`additionalProperties: false`、`required` 恰为 `["dod_id","normative_dod_quote","minimal_stub_hypothesis","killing_test_file","killing_test_line_or_case","killing_assertion_quote"]`；各属性为 `dod_id`（string，`minLength: 1`，`maxLength: 64`）、`normative_dod_quote`（string，6..300）、`minimal_stub_hypothesis`（string，8..240）、`killing_test_file`（string，3..260）、`killing_test_line_or_case`（string，2..160）、`killing_assertion_quote`（string，6..360），均带 `description` 说明取值与哨兵约定。
  - `fanout_review_checks`：`type: "array"`；`items` 为 `type: "object"`、`additionalProperties: false`、`required` 恰为 `["warning_target","disposition","evidence_note"]`；`warning_target`（string，3..240）、`disposition`（string，`enum: ["COMPATIBLE_AS_IS","REQUIRES_CONTRACT_REWIND"]`）、`evidence_note`（string，8..240）。
  - `review_schema_v2`：`type: "boolean"`、`const: true`，`description` 说明由内核从 `draft/review.json` 组装交付物时自动打标、工人禁止手写。
- 整个 schema 只能使用 11 关键字子集，不得出现 `oneOf`、`anyOf`、`allOf`、`minItems`、`maxItems`、`minimum`、`maximum`、`default`、`patternProperties` 等；`pattern` 若使用只能是 ASCII 且不含 `(?P...)`。
- 矩阵行 schema 只含 6 个字段（内核反算的 `resolved_start_line`/`resolved_end_line` 仅写入归档 JSON，不进入交付物）。

### 2. Broker 与 Hub 双阶草稿协议
- `ts/packages/broker/src/adjudicator.ts`：
  - 定义可扩展常量 `AUDITOR_REVIEW_ARRAY_KEYS = ['defect_rulings', 'stub_penetration_matrix', 'fanout_review_checks'] as const` 与 `ALLOWED_AUDITOR_REVIEW_KEYS = new Set<string>(['conclusion', 'return_to', 'blockers', 'downstream_notes', ...AUDITOR_REVIEW_ARRAY_KEYS])`；白名单严禁包含 `'review_schema_v2'`。
  - 对 `auditorReviewObj` 的键逐一遍历：不在白名单中的键返回 `'draft/review.json: unexpected property "' + key + '"'`（工人手写 `review_schema_v2` 因此被拒）。
  - `downstream_notes`：存在时必须是 string，否则返回 `'draft/review.json: /downstream_notes must be string'`；非空字符串 `trim()` 后写入 `letter['下游须知']`（空串或全空白写 `'无'`）。
  - `AUDITOR_REVIEW_ARRAY_KEYS` 循环：当 `key in reviewObj && reviewObj[key] !== undefined` 时写入 `extra[key]`，不在 Broker 侧吞掉 `null`/非数组，交由 `audit.json` 的 Ajv 校验精准拒收。
  - schema 报错归因：auditor 的 `readDraft('review.json') !== null` 且 `AUDITOR_REVIEW_ARRAY_KEYS.some((k) => err.includes('/' + k))` 时返回 `` `draft/review.json: ${err}` ``。
  - 只写 `{conclusion, return_to, blockers}` 的历史三字段 review 仍按原行为通过静态校验并组装 letter。
- `ts/packages/hub/src/turn.ts`（`readDraftDeliverable` 的 `v2Role === "auditor"` 分支）：
  - 定义同构的 `AUDITOR_REVIEW_ARRAY_KEYS` 与 `ALLOWED_AUDITOR_REVIEW_KEYS`（同样不含 `"review_schema_v2"`）。
  - 改用显式 `readDraft("review.json")` 解析（空白、坏 JSON、非对象、数组、`null` 一律返回 `null`，不静默吞错）；`reviewRaw === null` 时沿用现有分支：`isDelivery` 返回 `null`，非交付信件保留 `结论/退回/阻塞项` 写 `"无"` 的分支。
  - `reviewObj !== null` 时：所有键必须属于白名单，否则 `return null`；`downstream_notes` 存在且非 string 时 `return null`；`AUDITOR_REVIEW_ARRAY_KEYS` 中存在的键若值为 `undefined` 跳过，否则必须 `Array.isArray(...)` 为真，`null` 或非数组一律 `return null`；通过后逐个 `out.set(key, value)`。
  - 上述校验全部通过后执行 `out.set("review_schema_v2", true)`，再返回 `out` 供 `deliveredOutput(spec.role, delivered)` 复核。
- 双阶闭环：`readDraftDeliverable("auditor", ...)` 组装的 output 必须零报错通过真实 `deliveredOutput("audit", out)`；交付物或草稿中的 v2 字段集合与 `additionalProperties: false` 闭环一致。

### 3. 公开模块 `ts/packages/hub/src/audit-forensics.ts`（Public surface 冻结 PS-1..PS-8）
- 模块只公开 Public surface 列出的 8 个导出函数，精确签名按 `## Public surface` 节逐字实现；文件内不得出现其他任何 `export`（含 `export const/let/class/type/interface/default`、`export { ... }`、`export *`），其余辅助函数一律模块内私有（不 `export`）。`ts/packages/hub/package.json#exports` 仅追加 `"./audit-forensics": "./src/audit-forensics.ts"`，保留全部既有导出键。
- `stripRepoNavigationIfPresent(normativeText)`：围栏感知（```` ``` ```` / `~~~` 按开闭配对）扫描行首 `^## Repo navigation(?:\s|$|[（(:：])`，命中则跳过整节直到下一个围栏外 `^## ` 标题或文末；无该节时原样返回（幂等），保留其余文本与换行。不得修改 `normative.ts`，在 `audit-forensics.ts` 内基于 `extractNormativeContract` 的结果调用。
- `blankCommentsPreservingLines(fullText)`：必须先在整份全文逐字符扫描，再按行号切片；严禁先切 `[startLine, endLine]` 再空白化。将注释与非可执行字面量字符替换为半角空格 `' '`，100% 保留所有 `\n`（CRLF 的 `\r` 原样保留且占位不变），使总行数、每行字符数与每行起止位置不变：
  - 代码态遇到 `/* ... */`：块内所有非换行字符空白化（含跨行定界符，起点在切片前、终点在切片后也能正确配对）；遇到 `//` 或 `#`：该处至行尾换行前的所有字符空白化（行内字符串中的 `#` 不触发，因为字符串内部已被空白化；字符串里的 `http://` 不触发 `//` 注释）。
  - 单行 `'...'`、`"..."` 与 JS 模板字符串 `` `...` ``：保留两侧定界引号字符，将引号内所有非换行字符空白化为空格；处理 `\` 转义（`\"`、`\'`、`\\` 不得提前结束字符串）；单行引号遇未转义换行自动复位。
  - 连续三个引号 `'''` / `"""`（可选前缀 `[rRuUbBfF]{1,2}`）：
    - 内嵌探针/表达式字符串（同一逻辑行三引号前缀之前存在非空白表达式字符，如 `run_bun_probe(r''' ... ''')`、`PROBE = r''' ... '''`、`bun_probe(FIXTURE + r''' ... ''')`）：一次性消费 3 个引号字符（`i += 3`）并保持代码态 `inQuote = null`，探针内部继续按代码态扫描：其内 `/* ... */`、`//` 注释与字符串照常处理，真实 `assert.equal(...)` 等断言保留，闭合三引号同样按 3 个字符消费。
    - 独立语句级 Python docstring（行首至 `[rRuUbBfF]{0,2}(?:'''|""")` 之间仅有缩进空白，如 `def test_x():\n    """TODO: assert x == 1"""\n    pass`）：将整段 docstring 直至配对闭合三引号之间的所有非换行字符空白化为空格。
- `locateAllNormalizedOccurrences(haystack, needle, minNormalizedChars = 6)`：采用与 `normative.ts:locateNormalizedSubstring` 一致的空白折叠与 1-based 字符到行号映射；折叠后的 needle 长度小于 `minNormalizedChars` 时返回 `[]`；枚举 `foldedNeedle` 在 `foldedHaystack` 中的全部出现位置（每次从上一命中起点 +1 继续搜索，不因第一处命中而停），返回全部 `{ startLine, endLine }`（1-based，闭区间）。
- `containsExecutableAssertion(fullTestText, startLine, endLine)`：先对整份 `fullTestText` 调 `blankCommentsPreservingLines`，再取 1-based 闭区间 `[startLine, endLine]`（越界或倒置返回 `false`）；剔除导入行（`^\s*import\b`、`^\s*from\b.*\bimport\b`、`^\s*const\b.*=\s*require\(`、`^\s*require\(`）与恒真式（裸 `assert True`、`assert 1`、`assert(true)` 等）；剩余代码匹配任一真实断言才算 `true`：
  - Python/Pytest/`gate_probe`：`/\b(?:assert|pytest\.raises|pytest\.fail)\b/u`、`/\b(?:self\.)?assert[A-Z]\w*\s*\(/u`、`/\bassert_[a-z0-9_]+\s*\(/u`、`/\.\s*assert_case\s*\(/u`；
  - JS/TS/Bun/Vitest/Node `assert`：`/\bexpect\s*\(/u`、`/\bassert\s*(?:\(|\.\w+\s*\()/u`、`/\bshould\.\w+/u`。
  - 外层 `run_bun_probe(` / `run_node_test_probe(` 启动器调用本身不算断言；`import assert from "node:assert/strict"` 不算断言；指向探针内部真实断言行时，内嵌三引号探针里的 `assert.equal(...)` 处于代码态，必须判 `true`。

### 4. `verifyStubPenetrationMatrix` 与 `verifyAuditPreForensics`
- 触发与豁免顺序（`verifyAuditPreForensics` 按此顺序判定）：
  1. 热修补豁免：`pyTruthy(pyGet(or(pyGet(ts, "oracle"), new Map()), "hotfix_diff"))` 为真时直接返回 `[]`。
  2. 历史直调兼容：`!pyTruthy(pyGet(output, "review_schema_v2"))` 且 `output` 不是携带 `stub_penetration_matrix` 键的 `Map` 时直接返回 `[]`。
  3. 退规划端/合同端豁免：`verdict` 等于 `"返工"` 且 `splitReturnNames(pyStrValue(pyGet(fields, "退回", "")))` 不包含 `"门禁端"` 时，若 `stub_penetration_matrix` 缺省或为空数组则放行（提供非空数组时仍照常核验）。
  4. 其余情形（判 `"通过"` 或退回目标包含 `"门禁端"`）`stub_penetration_matrix` 必填，缺省或空数组拒收。
- 合同与 DoD 来源：
  - 由 `contractPaths(hub, ts)` 取 `[mdPath, jsonPath]`；`ts.contract` 无 `key`、md/json 文件缺失或 JSON 非法时返回显式错误（不得伪装成空合同）。
  - `normativeBody = stripRepoNavigationIfPresent(extractNormativeContract(readText(mdPath)))`。
  - 解析 `contractJson.definition_of_done`，兼容 `evidence` 的 `string[] | string` 双态（字符串按逗号/顿号/空白切分）；提取所有带非空字符串 `id` 的对象构成 `dodList`。
  - `dodList.length === 0` 时豁免 1:1 长度校验，但 `stub_penetration_matrix` 必须缺省或为空数组（非空拒收）；`dodList` 非空时矩阵 `dod_id` 必须与 `dodList` 的 `id` 集合精确 1:1 覆盖（不漏、不重、无未知 ID）。
- 逐行核验（`verifyStubPenetrationMatrix` 行级错误合并进 `verifyAuditPreForensics` 返回值）：
  - `normative_dod_quote`：在 `normativeBody` 的 `## Definition of done` 节（该标题起至下一个同级 `^## ` 标题或文末）内用 `locateNormalizedSubstring(..., 6)` 反查命中；节外命中或该节缺失一律按未命中拒收，并在错误中说明 `## Definition of done` 节边界（不得退化为在整个规范正文内命中即放行）。
  - `minimal_stub_hypothesis`：必须通过 `assertNoCodeLeak(..., 240, 3)`（禁 `+ `、`- `、`@@ ` 与代码围栏）。
  - 元数据 DoD：`evidence` 解析后 `evidenceTokens.length > 0` 且每项都是 `"scope"` 或 `"review"` 时，才允许三元组哨兵 `killing_test_file === "KERNEL_SCOPE_OR_REVIEW"`、`killing_test_line_or_case === "KERNEL_MECHANICAL_GATE"`、`killing_assertion_quote === "KERNEL_MECHANICAL_GATE"`；混合业务检查项（如 `["scope","V01"]` 或 `["G01"]`）不得豁免，业务 DoD 误填 `KERNEL_SCOPE_OR_REVIEW` 时报错并指明其 `evidence` 含业务检查项；元数据哨兵三元组不完整（缺一或混填普通业务值）一律拒收。
  - 空心哨兵 `HOLLOW_OR_MISSING_ASSERTION`：该短路必须在测试路径正则、符号链接检查与读盘之前执行。
    - `verdict === "通过"` 时任一字段出现 `HOLLOW_OR_MISSING_ASSERTION` 立即拒收。
    - `verdict === "返工"` 且退回目标含 `"门禁端"` 时，允许业务 DoD 填 `killing_test_line_or_case === "HOLLOW_OR_MISSING_ASSERTION"` 且 `killing_assertion_quote === "HOLLOW_OR_MISSING_ASSERTION"`（`killing_test_file` 可为 `"HOLLOW_OR_MISSING_ASSERTION"` 或实际测试路径），并直接跳过后续读盘与断言核验；同时必须由 `fields` 的 `阻塞项` 或 `output.structured_blockers` 点名该行 `dod_id`（按边界正则 `\b<dod_id>\b`，如 `\bD02\b`，大小写敏感），未点名则拒收（防止把正常 DoD 懒填为空心哨兵）。`output.structured_blockers` 的文本遍历规则：若为数组则逐元素取文本——元素是字符串取该字符串，元素是 `Map`/对象则递归收集其全部字符串值（含嵌套数组/对象中的字符串）；与 `阻塞项` 文本合并后按上述边界正则匹配；非数组/空数组视为无语义。
    - `killing_test_line_or_case` 与 `killing_assertion_quote` 必须成对同为 `HOLLOW_OR_MISSING_ASSERTION`（`killing_test_file` 可填哨兵值或实际门禁测试路径），仅其一为哨兵时判哨兵不成对拒收。
  - 业务 DoD 实证核验：
    - `killing_test_file`：先剥除前导 `./`；相对路径必须在安全范围内：拒绝绝对路径（含盘符）、`..` 路径段、反斜杠 `\`、控制字符/空字节；命中测试文件形态 `/(?:^|\/)tests?\/|(?:^|\/)test_[^/]+\.py$|\.(?:test|spec)\.[cm]?[jt]sx?$/u` 或属于 `ts.oracle.files`；指向 `src/packages/.../src/*.ts`（以及 `ts/packages/.../src/*.ts`）业务实现源码一律拒收。读取顺序：
      1. 取 `gatePath = pyItem(pyItem(pyItem(ts, "workspaces"), "gate"), "path")`；若 `gatePath` 是存在的目录且 `join(gatePath, relFile)` 路径在 gate 工作区内存在（含符号链接本身），先调用 `firstLinkComponent(gatePath, relFile)` 拦截符号链接/重解析点越界（非 null 即拒收，且不得读取目标内容），再 `statSync` 必须是普通文件（目录/特殊文件拒收），读 UTF-8；读失败报显式错误，不得静默回退。
      2. 若 `gatePath` 缺失/非目录，或该相对路径在 gate 工作区下不存在（ENOENT），回退 `readGitBlobText(hub.repo, oracleSha, relFile)`（`oracleSha = pyItem(pyItem(ts, "oracle"), "sha")`）；回退读取必须经真实该函数并返回文本。
      3. 原路径在 gate 与 oracle 都取不到且 `relFile` 以 `src/` 开头时，剥除一层 `src/` 前缀得到新 `relFile` 后，从第 1 步重试一次（兼容 Broker VFS `src/` 逻辑根，如 `src/tests/test_gate_t113_baseline.py` → `tests/test_gate_t113_baseline.py`）。
      4. 仍取不到时报显式错误（区分路径被拒、符号链接被拒、文件不存在）。
    - `killing_test_line_or_case`：由冻结正则 `/\bL?([1-9]\d*)(?:\s*[-–]\s*L?([1-9]\d*))?/iu` 提取正整数 1-based 行号（`L42`、`L42-L45`、`test_rejects_stub:L119` 均可，case 名只是修饰）；提取不到行号或起止倒置（start > end）拒收，只写函数名拒收。
    - 命中定位：调用 `locateAllNormalizedOccurrences(testText, killing_assertion_quote, 6)`；0 处命中拒收；从全部命中中筛选满足 `occ.startLine - 5 <= givenEnd && occ.endLine + 5 >= givenStart` 的候选（行距恰好 5 放行，行距 6 拒收）；多处满足时取与给定区间的最小行距 `d = occ.startLine > givenEnd ? occ.startLine - givenEnd : (givenStart > occ.endLine ? givenStart - occ.endLine : 0)` 最小者，距离相同取 `startLine` 较小者（靠前者）；全部超出 ±5 行时拒收并在错误中列出真实出现行号 `L<start>-L<end>`。
    - 断言判定：`containsExecutableAssertion(testText, matchedOcc.startLine, matchedOcc.endLine)` 为 `false` 时拒收，并提示该命中不含真实可执行断言（必须打回门禁端）；`true` 时该行通过。
- 扇出核销（动态兼容 C2）：取 `ts.contract.fanout_audit_warnings`（字符串，用 `pyStrip` 判空）；非空时要求 `output.fanout_review_checks` 为非空数组，任一项 `disposition === "REQUIRES_CONTRACT_REWIND"` 时禁止判 `"通过"`（错误指明退合同端扩围）；空数组/缺省/非数组按错误拒收。`fanout_review_checks` 为空或缺失而 `fanout_audit_warnings` 为空时放行。

### 5. Engine 接线、归档与反算行号
- `ts/packages/hub/src/engine.ts` 的 `verifyDelivery`：
  - D06、D08、D09、A07–A11 原文行逐字保留，一字不改。
  - D07 行保持前缀 `      if (suffix === "4-audit-pre") return dodCoverageProblems(` 逐字不变，只在返回值末尾链式拼接 `.concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output))`，不得改成块语句。
  - 在 D07 行之后、D09 行之前插入 `7-audit-post` 误带矩阵拦截：当 `suffix === "7-audit-post"` 且 `output` 携带非空 `stub_penetration_matrix`（数组且长度 > 0）时返回 `["stub_penetration_matrix 仅用于一审（4-audit-pre），终审请勿填写"]`。
- `resolveStubPenetrationRows(hub, ts, output)`：对 `output.stub_penetration_matrix` 的每个业务行重新执行与第 4 节相同的安全读盘与命中定位，返回附加 `resolved_start_line`（整数）与 `resolved_end_line`（整数）的行 `Map` 列表；元数据哨兵行与 `HOLLOW_OR_MISSING_ASSERTION` 短路行写入 `resolved_start_line: 0`、`resolved_end_line: 0`；非数组/空数组返回 `[]`。每行输出恰为 8 键：原 6 字段 + `resolved_start_line` + `resolved_end_line`。
- `archiveStubPenetrationEvidence(hub, ts, fields, output)`（PS-8，四参数）：
  - 仅当 `output` 是 `Map` 且 `output.stub_penetration_matrix` 是非空数组时归档；否则返回 `null`，不写盘；不抛异常、不写 `ts`/`audit_pre`。
  - `verdict` 的**唯一权威来源**是调用方传入的同一份 `fields`：`verdict = pyStrValue(pyGet(fields, "结论", ""))`（`fields` 无 `结论` 或值非字符串时写空串 `""`）。函数不得从 `output` 反查 `letter.结论`、不得读取 `ts.audit_history`/`ts.audit_pre` 推断当前结论、不得写死常量。
  - 归档目录：`hub.taskDir(`${taskKey}-4-audit-pre`)` 下的 `evidence/`，其中 `taskKey` 取 `ts.contract_task` 字符串经 `pyStrip` 后非空时用该值，否则取 `ts.task` 字符串按 `-` 切分的第一段；两者皆空时无法确定任务键，直接返回 `null` 且不写盘。
  - 文件名：`stub-penetration-<utcCompact>.json`（UTC 紧凑时间戳，如 `20261226T195000Z`）；同秒已存在时依次改名为 `stub-penetration-<utcCompact>-1.json`、`-2.json`，不覆盖已有文件。
  - 归档 JSON 外包装冻结为 7 键（键集合精确）：`{"schema_version": "themis.audit_pre_stub_matrix.v1", "task_id": "<taskKey>-4-audit-pre", "verdict": "<fields.结论>", "contract_sha256": "<ts.contract.sha256>", "oracle_sha": "<ts.oracle.sha>", "created_at": "<utcNow() ISO 字符串>", "rows": [...]}`。
  - `rows` 取自 `resolveStubPenetrationRows(hub, ts, output)`，每行冻结为 8 键（键集合精确）：`dod_id`、`normative_dod_quote`、`minimal_stub_hypothesis`、`killing_test_file`、`killing_test_line_or_case`、`killing_assertion_quote`、`resolved_start_line`、`resolved_end_line`。
  - 返回值：成功写入时返回 `hub.repo` 相对 POSIX 路径（如 `.agent/mailbox/tasks/<taskKey>-4-audit-pre/evidence/stub-penetration-<utcCompact>.json`）；未归档时返回 `null`。
- `afterDelivery("4-audit-pre")`：保留现有 A07、A09、A10 行原文不动；在现有 `audit_pre` 的 `verdict/target/contract_sha256/oracle_sha` 更新之后：
  - 仅当 `fields.结论 === "通过"` 且 `output` 携带非空数组 `stub_penetration_matrix` 时调用 `await archiveStubPenetrationEvidence(this.hub, ts, fields, output)`；若返回值非 `null`，把本次核验行数（定义为矩阵行数，即归档 `rows` 数组长度 = 非空 `stub_penetration_matrix.length`，≥1）以 `BigInt(...)` 写入 `ts.audit_pre.stub_matrix_verified_count`（通过 `dict(pyItem(ts, "audit_pre"), "update")` 或等价写入，值为 `bigint`）。
  - 返工（`结论` 非 `"通过"`）、矩阵为空数组或未携带矩阵时：不归档、不写 `stub_matrix_verified_count`、不把已有计数归零或重置（通过后再返工时保持原 `BigInt` 值）。
  - `verifyDelivery`/`verifyAuditPreForensics`/`verifyStubPenetrationMatrix` 本身不得写盘或改动 `ts.audit_pre`。

### 6. 提示词、常量与交差规范
- `ts/packages/hub/src/constants.ts`：只改 `OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit` 两个字符串值；完整保留既有令牌（`defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`DISMISSED_UNDEFINED_BOUNDARY`、`DISMISSED_GATE_TEST_DEFECT`、`ABSENT_IN_NORMATIVE_CONTRACT`、`deselected_mutations_ok` 等）与全部键顺序；严禁在 `planner:`、`contract:`、`gate:` 键之间插入注释或新键（保护 T112 正则）。
  - `OUTPUT_SPECS.audit` 字符串值必须包含令牌：`stub_penetration_matrix`、`fanout_review_checks`、`review_schema_v2`、`KERNEL_SCOPE_OR_REVIEW`、`KERNEL_MECHANICAL_GATE`、`HOLLOW_OR_MISSING_ASSERTION`。
  - `ROLE_EXTRA_OUTPUT.audit` 字符串值必须包含令牌：`stub_penetration_matrix`、`fanout_review_checks`、`review_schema_v2`、`1-based`、`KERNEL_SCOPE_OR_REVIEW`、`KERNEL_MECHANICAL_GATE`、`HOLLOW_OR_MISSING_ASSERTION`、`minimal_stub_hypothesis`、`- `、`+ `（写明假说不得以 diff 的 `- ` / `+ ` 开头）、`阻塞项`、`fanout_audit_warnings`、`REQUIRES_CONTRACT_REWIND`。
- `ts/packages/hub/src/prompt.ts`：只改 audit 草稿清单（约 526 行）与 `auditParts` 的一审提示段（`stage === "4-audit-pre"` 段落）；保留 T111 既有令牌与终审策略原句，确保 audit 运行时提示（4-audit-pre 与 7-audit-post）不含“有缺陷时不能判通过”。一审运行时提示（`turnPrompt(hub, ts, "audit-sonnet", "<task>-4-audit-pre", [], root)` 生成的真实字符串）必须包含：`stub_penetration_matrix`、`fanout_review_checks`、`KERNEL_SCOPE_OR_REVIEW`、`KERNEL_MECHANICAL_GATE`、`HOLLOW_OR_MISSING_ASSERTION`、`review_schema_v2`、`1-based`、`minimal_stub_hypothesis`、`阻塞项`、`fanout_audit_warnings`、`REQUIRES_CONTRACT_REWIND`、`run_bun_probe`，并说明：1:1 覆盖合同 DoD、`killing_test_line_or_case` 必须带显式 1-based 行号并指向含 `assert`/`expect`/`assert_case` 的具体断言行（不能只指外层 `run_bun_probe` 启动行）、元数据哨兵只用于纯 scope/review 元数据 DoD、门禁空心退回门禁端时填 `HOLLOW_OR_MISSING_ASSERTION` 且需在 `阻塞项` 点名 DoD、`fanout_review_checks` 核销规则、热修补豁免说明、`review_schema_v2` 由内核自动打标工人禁止手写。
- `scripts/hub/worker.md`：只改 `<!-- 角色:audit -->` 块（保持 `<!-- /角色 -->` 结束标记与其他角色块逐字不变），保留 T111/T113 旧令牌（`fanout_audit_warnings`、`一阶反向引用扇出核查清单`、`变异清单修改提醒`、`4-audit-pre` 等）并在 audit 块补写上述一审矩阵、行号、断言原文、三类哨兵、扇出核销与“v2 由内核打标、工人不得手写”的说明（含 `stub_penetration_matrix`、`fanout_review_checks`、`review_schema_v2`、`KERNEL_SCOPE_OR_REVIEW`、`KERNEL_MECHANICAL_GATE`、`HOLLOW_OR_MISSING_ASSERTION`、`1-based`）。
- 提示词、常量、schema 与核验器的字段名、哨兵名、行为必须一致，不得承诺核验器未实现的行为。

### 7. 兼容性与旧门禁稳定条款
- 本任务不推任何旧门禁：不提供 `gate_compat`，不修改 `tests/test_gate_t110..t114_baseline.py` 或任何既有 `tests/test_gate_t*_baseline.py`。
- `audit.json` 的 `letter`、`report`、`state`、`defect_rulings` 属性及 `defect_rulings` 三枚举、四字段、`required` 与长度限制逐字保留。
- `ts/packages/hub/package.json` 既有导出键全部保留，`./navigation` 仍为 `"./src/navigation.ts"`。
- `scripts/hub/worker.md` 其余角色块与 `constants.ts` 其余键不动；`prompt.ts` 其余角色提示与 `auditParts` 终审分支不动。
- T111 的 `workerJob` 终审用例与 `adjudicator-tools.test.ts:895` 历史三字段用例必须保持通过；无 `review_schema_v2` 且无矩阵的直调 `verifyDelivery` 返回 `[]`。
- A2 前向兼容纪律：新增测试与后续门禁不得构造“带 `review_schema_v2: true` 且 `conclusion: "返工"` 但没有 `structured_blockers` 仍放行”的永久放行断言；返工放行分支（`HOLLOW_OR_MISSING_ASSERTION` 退门禁端、`REQUIRES_CONTRACT_REWIND` 退合同端等）一律直接调用 `verifyAuditPreForensics` 或 `Engine.verifyDelivery`，传入不含 `review_schema_v2` 键、显式携带矩阵/扇出数组的 output `Map`。

### 8. 战前门禁测试（`tests/test_gate_t115_baseline.py`）必须证明的最小断言集
以下条目供门禁端编写/返工基准测试（执行端不得修改 `tests/test_gate_t115_*.py`）；每条都必须能在合法实现上通过、在对应缺陷实现上失败，不得用整文件子串或注释代替语义断言。
- **8.1 提示面绑定与运行时可达（不再整文件扫）**：
  - 从 `constants.ts` 导入真实 `OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit` 值，分别断言第 6 节列出的令牌出现在对应字符串值中；不得只对 `constants.ts` 全文做子串或正则匹配（尾注释含令牌不算通过）。
  - 对 `prompt.ts`，静态断言只允许检查 `auditParts` 函数体（从 `function auditParts(` 到下一个顶层 `function ` 之间）或对应字符串字面量，不得扫整个 `prompt.ts`；并必须动态调用真实 `turnPrompt(hub, ts, "audit-sonnet", "<task>-4-audit-pre", [], root)`（夹具参考 T111 的 `test_dynamic_runtime_protocol_tokens_reach_role_documents` 构造 `ts` 与 `hub`），断言第 6 节列出的新增令牌出现在生成的 audit 运行时提示里，同时保留 T111 旧令牌断言，并断言 `7-audit-post` 与 `4-audit-pre` 运行时提示均不含“有缺陷时不能判通过”。
  - `scripts/hub/worker.md` 只切 `<!-- 角色:audit -->` 到 `<!-- /角色 -->` 的 audit 块检查新增令牌与旧令牌（不得整文件扫）。
- **8.2 公开导出精确签名与恰 8 导出**：
  - 去注释后从 `ts/packages/hub/src/audit-forensics.ts` 提取全部顶层 `export` 声明：导出名集合必须精确等于 PS-1..PS-8 的 8 个函数名，不得有第 9 个 `export`（含 `export const/class/type/interface/default`、`export { ... }`、`export *`）；每个导出的头部（函数声明到函数体 `{` 之前，允许跨行，空白折叠为单空格）必须与 `## Public surface` 的 `exact_signature` 逐字一致（PS-8 为四参数 `(hub, ts, fields, output)`）；辅助函数必须无 `export`。
  - `ts/packages/hub/package.json#exports["./audit-forensics"] === "./src/audit-forensics.ts"`，既有导出键（含 `./navigation`）保持原值。
- **8.3 Broker 第一阶与 Hub 第二阶攻击断言**：
  - Broker auditor 静态校验（按仓库既有 `ts/tests/broker/adjudicator-tools.test.ts` 的调用方式）：未知键（如 `"bogus_key": true`）拒收且错误含 `draft/review.json` 与 `bogus_key`；手写 `"review_schema_v2": true` 拒收且错误含 `draft/review.json`；`stub_penetration_matrix: null`、`stub_penetration_matrix: "x"`（非数组）、`fanout_review_checks: null`（非数组）均拒收且错误归因到 `draft/review.json` 并含对应键名；`downstream_notes` 非字符串拒收；历史三字段 `{conclusion:"通过", return_to:"无", blockers:"无"}` 通过。
  - Hub `readDraftDeliverable("auditor")`：合法 review（含三数组键、`downstream_notes`）自动打 `review_schema_v2: true` 且 `deliveredOutput("audit", out)` 零报错；未知键、手写 `review_schema_v2`、任一数组键为 `null` 或非数组、空白/坏 JSON/数组型/非对象 review 均返回 `null`。
- **8.4 归档 taskKey 双分支**：
  - `ts.contract_task = "t115-fixture"` 且 `ts.task = "T115"` → `afterDelivery("4-audit-pre", {结论:"通过"}, output带非空矩阵)` 归档到 `hub.taskDir("t115-fixture-4-audit-pre")/evidence/`，外包装 `task_id === "t115-fixture-4-audit-pre"`。
  - 去掉 `contract_task` 或置空字符串、`ts.task = "T115"` → 归档到 `hub.taskDir("T115-4-audit-pre")/evidence/`，`task_id === "T115-4-audit-pre"`。两条分支分别独立断言，不得混用夹具。
- **8.5 afterDelivery 归档增量、verdict 与计数**：
  - 记录调用前 evidence 下 `stub-penetration-*.json` 文件数 `before`；通过 + 非空矩阵（1 行或 N 行）调用 `afterDelivery` 后文件数必须为 `before + 1`，新文件外包装恰 7 键且 `verdict === "通过"`、`rows` 每行恰 8 键且 `resolved_start_line/resolved_end_line` 为整数，`ts.audit_pre.stub_matrix_verified_count` 为 `bigint` 且严格等于 `BigInt(矩阵行数)`（如 1 行时 `1n`）。
  - 再以 `结论:"返工"` + 同一非空矩阵调用 `afterDelivery`：文件数保持 `before + 1`（不新归档），`stub_matrix_verified_count` 保持之前的 BigInt 值（不被删除、改写或重置）。
  - 再以 `结论:"通过"` + 空矩阵 `[]`（或缺失矩阵）调用 `afterDelivery`：文件数不变、不写 `stub_matrix_verified_count`（若此前无该键则仍不存在；若已有则保持原值）。
  - 直接调用 `archiveStubPenetrationEvidence(hub, ts, fields, output)`：用 `fields` 含 `结论:"通过"` 对非空矩阵连续调用两次，产生两个文件（同秒去重 `-1`），外包装 `verdict` 取 `fields.结论`；随后经 Engine `afterDelivery` 通过再归档一次，目录总文件数应为 3；空数组/非数组/非 Map 的 output 返回 `null` 且不新增文件。
  - 元数据哨兵行与 `HOLLOW_OR_MISSING_ASSERTION` 短路行在归档 `rows` 中的 `resolved_start_line/resolved_end_line` 均为 `0`。
- **8.6 取证器边界与受保护分支**：
  - `L3/L119` 同文：同一 `killing_assertion_quote` 在测试文件 L3 与 L119 各出现一次，`killing_test_line_or_case` 给 `L119`（或 `119`）时选中 L119 命中并放行；行距恰好 5 行（如给定 L10、命中 L5 或给定 L5、命中 L10）放行；行距 6 行（如给定 L10、命中 L4，或给定 L4、命中 L10）拒收且错误列出真实行号 `L3`/`L119`。
  - 跨切片块注释：`containsExecutableAssertion` 的文本中 `/*` 起点在 `startLine` 之前、`*/` 终点在 `endLine` 之后（或块注释完全覆盖切片）必须判 `false`；块注释在切片中闭合且其后仍有真实 `assert`/`expect` 行时判 `true`；独立 Python docstring 内伪断言判 `false`；`run_bun_probe(r'''...''')` 内嵌 TS 探针中的 `assert.equal(...)` 判 `true`、探针内 `console.log("expect(x).toBe(1)")` 与 `"http://127.0.0.1/#hash"` 不误判。
  - 转义引号：`const s = "a\"b"; assert.equal(x, 1);` 判 `true`；`const s = "a\" assert(x) \"";` 判 `false`（引号内转义不得提前结束字符串导致伪断言暴露或真实断言被吞）。
  - CRLF：输入含 `\r\n` 时 `blankCommentsPreservingLines` 输出长度与输入逐字符相等、总行数与每个 `\n` 位置不变、所有 `\r` 保留；`locateAllNormalizedOccurrences` 在 CRLF 文本上返回的 1-based 行号正确。
  - 符号链接/重解析点：在临时 gate 工作区用目录联接（Windows `fs.symlinkSync(target, link, "junction")`，非 Windows 用 `"dir"`）把 `tests` 指向工作区外目录所放的测试文件，核验必须拒收且错误说明符号链接/重解析点，不得读取外部内容；`..`、绝对路径、反斜杠、控制字符、指向业务 `src/*.ts` 的路径均拒收。
  - gate 不存在时 oracle blob 回退：`ts.workspaces.gate.path` 缺失/不存在，而仓库 git 对象在 `ts.oracle.sha` 下存在 `tests/test_gate_t113_baseline.py` 等测试文件 → 核验经 `readGitBlobText` 成功反查并放行（正例）；oracle 对象里也不存在该文件 → 返回显式错误。
  - 元数据哨兵边界：`evidence` 为 `["scope"]`、`["review"]`、字符串 `"scope,review"` 时三元组哨兵放行；三元组缺一（如只填 `killing_test_file: "KERNEL_SCOPE_OR_REVIEW"`，其余为普通业务值）或混填业务值均拒收；业务 DoD（`["G01"]`、`["scope","V01"]`）填三元组拒收且错误指明其 `evidence` 含业务检查项。
  - 规范 DoD 节边界：`normative_dod_quote` 只在 `## Definition of done` 节之外（如 Goal/Behavior contract 段）出现 → 拒收且错误说明未在 `## Definition of done` 节命中/节边界；同一引文在该节内出现 → 放行；规范正文缺失 `## Definition of done` 节 → 拒收。
  - `structured_blockers` 文本遍历：退门禁端 + 成对空心哨兵、`阻塞项` 未点名 `dod_id`，但 `output.structured_blockers` 某条目文本值（如 `"D02 的断言只指到启动行"`）点名 `D02` → 放行；两处均未点名 → 拒收；`killing_test_line_or_case` 与 `killing_assertion_quote` 仅其一为 `HOLLOW_OR_MISSING_ASSERTION` → 拒收。

## Steps
1. 先读 `AGENTS.md` 与 Repository facts 列出的全部文件，逐字记录 `ts/mutations/hub-i1.ts.json` 中 D06–D09/A07–A11 的 `old` 原文、T111/T112 旧令牌与 `audit.json` 当前结构；与 Repository facts 不符即停止并报告。
2. 修改 `scripts/hub/schemas/audit.json`：按 Behavior contract 第 1 节新增 3 个可选顶层属性，保持 11 关键字子集、顶层 `required` 与既有属性不变。
3. 修改 `ts/packages/broker/src/adjudicator.ts` 与 `ts/packages/hub/src/turn.ts` 实现 Behavior contract 第 2 节的严格白名单、双端数组提取、`null`/非数组 Fail-Closed、错误归因与 Hub 自动打标；先做一次最小正例 `readDraftDeliverable("auditor") → deliveredOutput("audit")` 验证字段集合与 `additionalProperties: false` 闭环。
4. 在 `ts/packages/hub/package.json` 的 `exports` 追加 `"./audit-forensics": "./src/audit-forensics.ts"`，不改依赖与其他导出。
5. 新建 `ts/packages/hub/src/audit-forensics.ts`：按 PS-1..PS-4 实现围栏感知导航剥离、整文件逐字符注释/字符串空白化（含三引号内嵌探针与独立 docstring 区分、转义引号、CRLF 保持）、全命中归一化定位与可执行断言判定。
6. 在同一模块内按 PS-5..PS-8 实现 `verifyAuditPreForensics`、`verifyStubPenetrationMatrix`、`resolveStubPenetrationRows`、`archiveStubPenetrationEvidence`（四参数，`verdict` 只取传入 `fields.结论`）及私有辅助（合同 DoD 解析、`## Definition of done` 节边界、安全门禁读盘含 gate 优先与 oracle blob 回退、`src/` 前缀回退、行号提取、±5 就近命中、元数据/空心哨兵与 `structured_blockers` 文本遍历、扇出核销、归档序列化）。
7. 修改 `ts/packages/hub/src/engine.ts`：D07 行尾链式 `.concat(verifyAuditPreForensics(...))`，在 D07 行后与 D09 行前插入终审误带矩阵拦截，在 `afterDelivery("4-audit-pre")` 的 `audit_pre` 更新之后追加“通过且矩阵非空”条件归档与 `stub_matrix_verified_count`（按归档行数写 BigInt，返工/空矩阵不写不重置）；逐字核对 D06–D09/A07–A11 未改。
8. 修改 `ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/prompt.ts`、`scripts/hub/worker.md`，按 Behavior contract 第 6 节同步提示词与交差说明并保留全部旧令牌与键结构；用真实 `turnPrompt(..., "<task>-4-audit-pre", ...)` 核对新增令牌确实进入运行时提示。
9. 新建 `ts/packages/hub/test/audit-pre-stub-matrix.test.ts`：覆盖 schema 与 11 关键字、Broker 与 `readDraftDeliverable` 白名单（未知键/手写 v2/`null`/非数组/空白/坏 JSON/数组型 review）、`deliveredOutput("audit", out)` 零报错、历史三字段兼容、全文件空白化与断言反查正反例（跨行 `/* */` 与跨切片、`# assert`、`//`、字符串 `console.log("expect(x).toBe(1)")`、转义引号、URL 字符串、CRLF 行号、独立 docstring、`import assert`、`assert True` 恒真式、外层 `run_bun_probe` 启动行、`run_bun_probe(r'''...''')` 内嵌 TS 探针含 `assert.equal`、`src/` VFS 前缀、L3/L119 同文就近命中 L119、行距恰好 5 放行与 6 拒收）、1:1 DoD 矩阵与规范 `## Definition of done` 节边界（节外引用拒收）、空 DoD 分支、缺失合同/坏 JSON 显式错误、`killing_test_line_or_case` 缺行号拒绝、业务源码冒充测试与符号链接/越界路径拒绝、gate 缺失时 oracle blob 回退正例、元数据 `evidence` 双态与三元组不完整/业务误填拒绝、`HOLLOW_OR_MISSING_ASSERTION` 判通过拒收与退门禁端点名放行（`阻塞项` 与 `output.structured_blockers` 两种点名，显式携带矩阵、不带 `review_schema_v2`）、成对哨兵校验、`ts.oracle.hotfix_diff` 豁免、`fanout_audit_warnings` 与 `fanout_review_checks` 联动、Engine `verifyDelivery` 与 `7-audit-post` 误带矩阵拒绝、`afterDelivery` 归档外包装/8 键行/反算行号/同秒去重/`contract_task` 优先与 `task` 回退两分支/返工不归档且计数不变/空矩阵不归档不写计数/`stub_matrix_verified_count` 精确 BigInt；返工放行断言遵守 A2 前向兼容纪律。
10. 改动完成后按 Validation commands 依次运行检查（先 V00 刷新依赖戳记，再跑 V01–V05，最后跑 G01 确认门禁测试转绿），记录命令、退出码与输出关键行；按 Report back 写执行报告，列出 D01–D10 逐项证据、偏离与冲突（若无冲突写“无”，无内容字段写空数组）。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：300s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t115_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V00（必要）：`bun install --frozen-lockfile` · cwd：ts · 超时：300s · 期望退出码：0
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V04（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V05（必要）：`python -m pytest tests/test_gate_t110_baseline.py tests/test_gate_t111_baseline.py tests/test_gate_t112_baseline.py tests/test_gate_t113_baseline.py tests/test_gate_t114_baseline.py -q` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`

## Definition of done
- D01：`audit.json` 只用 11 关键字子集、顶层 `required` 保持 `["letter","report","state"]` 且只新增 `stub_penetration_matrix`/`fanout_review_checks`/`review_schema_v2` 三个可选属性；Broker 与 Hub 草稿白名单拒收未知键与工人手写 `review_schema_v2`（错误归因 `draft/review.json` 与键名）、对 `null`/非数组 Fail-Closed；Hub `readDraftDeliverable` 自动打 `review_schema_v2: true` 后 `deliveredOutput("audit", out)` 零报错，历史三字段 review 继续通过 Broker；证据：G01、V01、V02、V03、V04；目的：把 v2 草稿与交付两阶字段集合闭环钉死，同时不误伤历史单测。
- D02：`audit-forensics.ts` 实现并仅公开冻结的 PS-1..PS-8 精确签名（恰 8 个 `export`，PS-8 为 `(hub, ts, fields, output)`）；`verifyAuditPreForensics` 在规范合同 `## Definition of done` 节内精确反查 `normative_dod_quote`（节外命中或节缺失拒收）、校验 `minimal_stub_hypothesis` 无代码泄漏、DoD 矩阵 1:1 覆盖（漏项/重复/未知 ID 拒收）、空 DoD 明确分支、缺失合同或坏 JSON 返回显式错误；证据：G01、V02；目的：让每条 DoD 的取证都能被机械反查而不是文字附和。
- D03：整文件保持行号空白化与断言硬反查正确：跨行/跨切片块注释、行注释、字符串字面量、转义引号、独立 Python docstring 内的伪断言一律拒收；`run_bun_probe(r'''...''')` 内嵌 TS 探针按代码态识别通过；CRLF 行号与输出长度保持；L3/L119 同文按 L119 就近命中；行距 >5 行拒收、恰好 5 行放行；缺正整数行号、指向业务源码或越界/符号链接/重解析点路径均拒收；`import`/`require`/恒真式与探针启动行不算断言；`src/` VFS 前缀可回退、gate 缺失时 oracle blob 回退可用；证据：G01、V02；目的：确保 killing 证据绑定到真实可执行断言行而非注释或字符串。
- D04：豁免与哨兵按序生效：`KERNEL_SCOPE_OR_REVIEW`+`KERNEL_MECHANICAL_GATE` 仅纯 `scope`/`review` 元数据 DoD（`string[] | string` 双态）放行、三元组不完整/混填或业务 DoD 误填拒收；`HOLLOW_OR_MISSING_ASSERTION` 在读盘前短路且必须成对、判通过一律拒收、退门禁端需 `阻塞项` 或 `output.structured_blockers`（遍历条目文本值）点名 `dod_id`；退规划端/合同端免填；`ts.oracle.hotfix_diff` 真值整体豁免；`fanout_audit_warnings` 非空时要求非空 `fanout_review_checks` 且 `REQUIRES_CONTRACT_REWIND` 禁判通过；历史直调返回 `[]`；证据：G01、V02；目的：让豁免精准而不成为偷懒通道。
- D05：Engine 接线与归档正确：D06–D09/A07–A11 锚点原文逐字保留，D07 行仅链式 `.concat(verifyAuditPreForensics(...))`；`7-audit-post` 误带非空矩阵在 D07 与 D09 之间被拦截；`archiveStubPenetrationEvidence(hub, ts, fields, output)` 的 `verdict` 只取传入 `fields.结论`，归档至 `.agent/mailbox/tasks/<taskKey>-4-audit-pre/evidence/stub-penetration-<utcCompact>.json`（`taskKey` 优先 `contract_task`、空则回退 `task` 第一段），外包装 7 键、行 8 键含反算 `resolved_start_line`/`resolved_end_line`，同秒去重；`afterDelivery("4-audit-pre")` 通过且矩阵非空时再归档并写 `ts.audit_pre.stub_matrix_verified_count = BigInt(核验行数)`，返工或空矩阵不归档、不写且不重置既有计数；证据：G01、V01、V02、V04；目的：把核验结果落到现役判定与可复核证据上，同时保持活跃变异锚点有效。
- D06：审核端提示词、常量与交差规范同步：`OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit` 字符串值、`worker.md` audit 块、`prompt.ts` audit 清单与 `auditParts` 一审段写明 1:1 矩阵、显式 1-based 行号、精确断言原文、三类哨兵、假说禁 diff 行与“v2 由内核打标工人不得手写”，且新增令牌确实进入真实 `turnPrompt(..., "<task>-4-audit-pre", ...)` 运行时提示（不是整文件注释命中）；保留 T111/T112/T113 旧令牌与 `planner/contract/gate` 键结构，audit 运行时提示不含“有缺陷时不能判通过”；证据：G01、V02、V05；目的：让审核端知道怎样填写才能通过机械反查且不破坏永久门禁。
- D07：新增 `ts/packages/hub/test/audit-pre-stub-matrix.test.ts` 覆盖协议静态断言、真实双阶/Engine 接线与攻击语料矩阵（含第 8.6 节点名的边界正反例），并遵守 A2 前向兼容纪律（返工放行用例不带 `review_schema_v2: true`）；该测试被 required 检查 V02 覆盖；证据：G01、V02；目的：用真实接线与反例证明不是“只加一个 schema 字段”。
- D08：全量回归零失败：依赖刷新、typecheck、hub 全测、contracts 三测、broker 全测与 T110–T114 门禁 pytest 全部退出码 0 且输出含非空通过计数；证据：V00、V01、V02、V03、V04、V05；目的：证明 A1 对现役内核与永久门禁零回归。
- D09：所有修改与新增都在 Scope 允许集合内，未触碰任何 forbidden_paths 与既有 `tests/test_gate_t*_baseline.py`；证据：scope；目的：守住单片范围与旧门禁稳定。
- D10：没有删除、跳过或弱化既有测试或断言预期值；证据：review；目的：测试是规格，不为了通过去改它。

## Stop conditions
- 基线、接口、文件内容或行号锚点与 Repository facts 不符，或 `ts/mutations/hub-i1.ts.json` 的 D06–D09/A07–A11 锚点与描述不符。
- 必须修改允许范围之外的文件才能继续，或需要修改 `normative.ts`、`gatepost.ts`、`mutation-quota.ts`、`gate.json`、planner/contract schema、`ts/mutations/*.ts.json` 或任何既有 `tests/test_gate_t*_baseline.py`。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突、出现合同未定义的业务行为，或既有测试断言与本合同要求直接冲突（保持既有测试不改，先报告冲突文件、行号与差值）。
- 达到单轮时限。

## Budget
- max_attempts_total: 10（按 task-id 汇总，包括所有返工版本；已用 0 次，总数已为后续版本预留）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000（已用 0 秒，总计已含本版与后续版本）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：基线核对与红线清单约 5 分钟；schema/双阶/新模块/Engine/提示词实现约 15 分钟；攻击矩阵与双阶测试约 12 分钟；必要检查与回归约 6 分钟；最终报告约 2 分钟；合计约 40 分钟（不超过单次 2400s）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D10，列出实际运行的每条检查命令、cwd、退出码与非空通过计数，列出所有改动文件与新增文件、遗留问题与阻塞原因；说明是否发现合同与既有测试的冲突；按规则附执行说明规定的 JSON 代码块，其中 `contract_conflicts`、`interpretations` 等无内容时写空数组。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有 `tests/test_gate_t*_baseline.py` 或前端过渡测试文件。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不在 `contract.md` 实现范围外新增导出符号或独立 schema 文件；不修改 `ts/mutations/*.ts.json` 来回避锚点保护。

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

## Repo navigation

> 以下代码定位由内核在基线 `e9138a539bbb` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [TYPE_OR_SCHEMA_DEF] `scripts/hub/schemas/audit.json`:L4-L6 — 审核交付 schema 顶层；新增字段必须保持 required 与严格额外键约束。（锚点：`"additionalProperties": false,`）
- NAV-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/schema.ts`:L13-L15 — 内核 schema 只接受这 11 个关键字，禁止 oneOf、minItems、default 等。（锚点：`export const SCHEMA_KEYWORDS: ReadonlySet<string> = new Set([`）
- NAV-3 [REUSABLE_HELPER] `ts/packages/hub/src/normative.ts`:L84-L88 — 现有空白折叠与首命中行号反查；新模块的全命中枚举需保持同样语义。（锚点：`export function locateNormalizedSubstring(`）
- NAV-4 [REUSABLE_HELPER] `ts/packages/hub/src/normative.ts`:L247-L247 — gate worktree 不存在时按 oracle 提交安全读取测试文本。（锚点：`export function readGitBlobText(repoRoot: string, commitSha: string, relPosixPat`）
- NAV-5 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/contract.ts`:L480-L480 — 现役一审只检查 report 出现 DoD 编号，是本次增强而非替换的入口。（锚点：`export function dodCoverageProblems(hub: Hub, ts: PyDict, report: PyValue): stri`）
- NAV-6 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L1373-L1373 — D07 活跃变异锚点；只可在返回值末尾链式 concat，不得改成块语句。（锚点：`if (suffix === "4-audit-pre") return dodCoverageProblems(this.hub, ts, pyStrValu`）
- NAV-7 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/engine.ts`:L1523-L1526 — 一审归档与计数的接入点；A09/A10 原文行不得改写。（锚点：`if (suffix === "4-audit-pre") {`）
- NAV-8 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/turn.ts`:L1054-L1056 — Hub 草稿审核分支；改为显式解析、白名单校验并自动打 v2 标记的位置。（锚点：`} else if (v2Role === "auditor") {`）
- NAV-9 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/delivery.ts`:L92-L95 — Hub 第二阶 schema 复核；验证自动打标后的 output 能被 audit schema 接受。（锚点：`export function deliveredOutput(role: string, delivered: PyValue, adapter = "qui`）
- NAV-10 [CALL_CHAIN_ENTRY] `ts/packages/broker/src/adjudicator.ts`:L4370-L4374 — Broker 第一阶组装 review 字段；需新增白名单与三个数组键提取，但不加 v2 标记。（锚点：`} else if (ctx.manifest.role === 'auditor') {`）
- NAV-11 [REUSABLE_HELPER] `ts/packages/hub/src/mutation-quota.ts`:L95-L105 — 安全读取 gate 测试文件的现役范式；只借鉴，不得修改 mutation-quota.ts。（锚点：`function readWorkspaceRegularFile(workspace: string, rel: string): string | null`）
- NAV-12 [PITFALL_OR_INVARIANT] `ts/mutations/hub-i1.ts.json`:L447-L449 — 活跃变异只钉 D07 行前缀；执行端不得修改该清单或锚点原文。（锚点：`"name": "D07 一审不查 DoD 对照",`）
- NAV-13 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/constants.ts`:L189-L189 — 只更新 audit 交差格式；T112 依赖相邻 planner/contract/gate 键的正则结构。（锚点：`export const OUTPUT_SPECS: Readonly<Record<string, string>> = {`）
- NAV-14 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/prompt.ts`:L746-L746 — 一审与终审动态提示分流入口；新矩阵说明只应进入一审相关段落。（锚点：`function auditParts(hub: Hub, ts: PyDict, taskId: string, parts: PyValue[], show`）
- NAV-15 [PITFALL_OR_INVARIANT] `scripts/hub/worker.md`:L84-L86 — 只修改 audit 角色块，保留其他角色块和既有审核规则。（锚点：`<!-- 角色:audit -->`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/constants.ts`:L185-L246 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-pitfall-fileurl.ts.json、ts/mutations/hub-gate-pitfall-negative.ts.json、ts/mutations/hub-gate-pitfall-remount.ts.json、ts/mutations/hub-gate-pitfall-shapes.ts.json、ts/mutations/hub-gate-pitfall-tokens.ts.js（锚点：`探针读仓库里的文件时按 process.cwd() 拼路径`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L126-L1988 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-dirty-landing.ts.json、ts/mutations/hub-i1.ts.json、ts/mutations/hub-k1.ts.json、ts/mutations/hub-k4e.ts.json、ts/mutations/hub-k7.ts.json、ts/mutations/hub-landed-ff.ts.json、ts/mutations/hub-r233.ts.json、ts/mutati（锚点：`if (pyTruthy(pyGet(pyItem(ts, "exec"), "check_ok"))) await warnDirtyLanding(this`）
- AUTO-MUT-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/prompt.ts`:L251-L846 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-quizs-prompt.ts.json、ts/mutations/hub-r241-prompt.ts.json、ts/mutations/hub-regression-limit.ts.json）：保持 L251-L846 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`"## 只读输入目录里的文件（内核）"`）
- AUTO-MUT-4 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/turn.ts`:L401-L401 — 禁扰内核自测变异锚点（来自 ts/mutations/station-ballot.ts.json）：保持 L401-L401 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`if (propSchema instanceof Map && schemaErrors(propSchema, parsed, `$.${propName}`）

## Tombstone（负空间墓志铭，内核校验注入）

- 已切回干净基线：`6c0c08f3fe779643a34e292831cc36a27ee30f2f`（旧 `## Rework`/`## Retry`/旧 `## Tombstone` 已剥离，工作区从干净基线重新开始）
- 旧 `rework_chain` 已迁入 `rework_chain_superseded`；取证引用：`refs/themis/abandoned/t115-audit-pre-stub-matrix-a1/attempt-002`
- 墓志铭取证路径：`.agent/mailbox/tasks/T115/evidence/tombstone-20261226T221351448372Z.json`

### 已证伪路径（禁止重走）

- attempt-001（G01）：首轮候选直接重写审计 schema、公开面与提示，未先保证 JSON/TS 语法和既有变异锚点。；证据原文：「FAILED tests/test_gate_t115_baseline.py::test_static_audit_schema_v2_fields_and_keyword_subset - json.decoder.JSONDecodeError: Expecting ',' delimiter: line 15 column 71 (char 762)」
- attempt-002（V03）：在首轮候选上大改 constants 时删去活跃 T01 原文，并引入 JSON 片段造成 TS 构建短路。；证据原文：「(fail) 变异清单 > 所有 *.ts.json 结构完整，且活跃清单的每条变异原文在目标文件里恰好出现 count 次（缺省 1） [197.61ms]」

### 落笔前必读基线代码锚点

- ts/packages/hub/src/constants.ts:L234-L234：T01 活跃变异逐字锚定此原文；重写 constants 时必须保留。（锚点原文：「静态记号检查（源码里有没有某段写法）的正则或子串，交付前拿合同“写法钉死”的那一行原样试一遍，要匹配得上：原始字符串里点号前只写一个反斜杠（写两个匹配的是字面反斜杠加任意字符），记号也别多带合同写法里没有的括号（T053 的 S01、T048 的 S05：执行端照合同写对了照样红，热修补之后再派一轮）。」）

## Rework（返工第 1 轮，内核追加）

- 基线 `cdb3d9081bfb7d2915659089863ee75a293b3467` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      Extra items in the right set:
      'archiveStubPenetrationEvidence'
      
      Full diff:
        {
      -     'archiveStubPenetrationEvidence',
            'blankCommentsPreservingLines',
            'containsExecutableAssertion',
      +     'export async function archiveStubPenetrationEvidence( hub: Hub, ts: '
      +     'PyDict, fields: PyDict, output: PyValue, ): Promise<string | null>',
            'locateAllNormalizedOccurrences',
            'resolveStubPenetrationRows',
            'stripRepoNavigationIfPresent',
            'verifyAuditPreForensics',
            'verifyStubPenetrationMatrix',
        }
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_blanking_cross_slice_escapes_and_crlf_boundaries - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\nfalse !== true\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_matrix_verification_coverage_sentinels_and_fanout - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_proximity_symlink_fence_and_oracle_blob_fallback - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'tests/test_oracle.py', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"gate 缺失时须从 oracle blob 读取并支持 src/ 前缀回退\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_broker_first_stage_rejects_unknown_v2_and_non_arrays - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"JSON Parse error: Unrecognized token '\\'"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_hub_review_v2_allowlist_and_schema_round_trip - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=JSONDecodeError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"JSONDecodeError","errCode":"","msg":"Expecting property name enclosed in double quotes: line 1 column 2 (char 1)"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_runtime_audit_guidance_reaches_real_turn_prompts - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"ROLE_EXTRA_OUTPUT.audit 缺 review_schema_v2"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_engine_rejects_post_matrix_and_archives_only_pass - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_normalized_all_occurrences_and_executable_assertion_filter - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"assert(true)\n\ntrue !== false\n"}
    10 failed, 2 passed in 6.55s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/audit-forensics.ts(25,21): error TS18048: 'line' is possibly 'undefined'.
    packages/hub/src/audit-forensics.ts(32,21): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(36,21): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(42,19): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(46,51): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(51,36): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(56,19): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(278,26): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(299,3): error TS2322: Type '{ startLine: number; endLine: number; } | undefined' is not assignable to type '{ startLine: number; endLine: number; } | null'.
      Type 'undefined' is not assignable to type '{ startLine: number; endLine: number; } | null'.
    packages/hub/src/turn.ts(1086,46): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/test/audit-pre-stub-matrix.test.ts(41,20): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, never[]])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, never[]], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, never[]]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, never[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, never[]]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, never[]]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'never[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[]' is not assignable to type 'string'.
    packages/hub/test/audit-pre-stub-matrix.test.ts(135,14): error TS2532: Object is possibly 'undefined'.
    packages/hub/test/audit-pre-stub-matrix.test.ts(136,14): error TS2532: Object is possibly 'undefined'.
    packages/hub/test/audit-pre-stub-matrix.test.ts(295,14): error TS2532: Object is possibly 'undefined'.
    packages/hub/test/audit-pre-stub-matrix.test.ts(296,14): error TS2532: Object is possibly 'undefined'.

- V02：退出码 1 ≠ 期望 0

    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [5.72ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [10.16ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [82.01ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [344.47ms]
    323 |   }
    324 | }
    325 | 
    326 | /** units 是出错位置的 UTF-16 下标。 */
    327 | function decodeError(text: string, message: string, units: number): PyJsonDecodeError {
    328 |   return new PyJsonDecodeError(message, text, units);
                   ^
    JSONDecodeError: Expecting property name enclosed in double quotes: line 1 column 2 (char 1)
       kind: "JSONDecodeError",
        msg: "Expecting property name enclosed in double quotes",
        pos: 1,
     lineno: 1,
      colno: 2,
    
          at decodeError (C:\Code\.tt-worktrees\ThemisTally-t115-audit-pre-stub-matr-a003-verify-dysx55b8\ts\packages\base\src\pyjson.ts:328:10)
          at scanObject (C:\Code\.tt-worktrees\ThemisTally-t115-audit-pre-stub-matr-a003-verify-dysx55b8\ts\packages\base\src\pyjson.ts:467:39)
          at loadsWith (C:\Code\.tt-worktrees\ThemisTally-t115-audit-pre-stub-matr-a003-verify-dysx55b8\ts\packages\base\src\pyjson.ts:498:24)
          at deliveryProblem (C:\Code\.tt-worktrees\ThemisTally-t115-audit-pre-stub-matr-a003-verify-dysx55b8\ts\packages\hub\src\delivery.ts:111:35)
          at run (C:\Code\.tt-worktrees\ThemisTally-t115-audit-pre-stub-matr-a003-verify-dysx55b8\ts\packages\hub\src\turn.ts:1276:34)
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t115-audit-pre-stub-matr-a003-verify-dysx55b8\ts\packages\hub\test\turn-policy.test.ts:367:36)
    (fail) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [305.98ms]
    
    6 tests failed:
    (fail) audit-forensics > blankCommentsPreservingLines > 保留字符串内容 [3.34ms]
    (fail) audit-forensics > locateAllNormalizedOccurrences > 空白折叠后匹配 [7.78ms]
    (fail) audit-forensics > archiveStubPenetrationEvidence > 同秒去重 [4.52ms]
    (fail) D06/D07/D08: 7-audit-post 逐条裁决、真实 workerJob 零返工直通、返工过滤与 contract_checks 豁免 > D09: gate.json 与 audit.json 严格遵守 11 关键字子集且保留原 required [1.65ms]
    (fail) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [511.87ms]
    (fail) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [305.98ms]
    
     292 pass
     6 fail
     2219 expect() calls
    Ran 298 tests across 15 files. [171.88s]

- 另有 2 条检查没过，日志从略。

## Rework（返工第 2 轮，内核追加）

- 基线 `9bbfd9f876e2d1aa74ed3620ff363ff23a408926` 是 attempt-004 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            err_name = str(envelope.get("errName", ""))
            err_code = str(envelope.get("errCode", ""))
        
            if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
                return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"
        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
    >           raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
    E           AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t115_baseline.py::test_static_public_exports_and_double_stage_draft_allowlists - AssertionError: assert 'export funct...tLine: number' == 'export funct...ne: number }>'
      
      Skipping 37 identical leading characters in diff, use -v to show
      - currences(haystack: string, needle: string, minNormalizedChars?: number): Array<{ startLine: number, endLine: number }>
      + currences(
      +   haystack: string,
      +   needle: string,
      +   minNormalizedChars: number = 6,
      + ): Array<{ startLine: number
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_blanking_cross_slice_escapes_and_crlf_boundaries - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\nfalse !== true\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_matrix_verification_coverage_sentinels_and_fanout - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_proximity_symlink_fence_and_oracle_blob_fallback - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'tests/test_oracle.py', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"gate 缺失时须从 oracle blob 读取并支持 src/ 前缀回退\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_hub_review_v2_allowlist_and_schema_round_trip - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n-   Map(7) {\n-     'defect_rulings' => [],\n-     'fanout_review_checks' => [\n-       {\n-         disposition: 'COMPATIBLE_AS_IS',\n-         evidence_note: 'checked evidence',\n-         warning_target: 'C2'\n-       }\n-     ],\n-     'letter' => Map(12) {\n-       'in_reply_to' => 'none',\n-       'type' => '交付',\n-       '下游须知' => '下游说明',\n-       '偏离' => '无',\n-       '提交' => '无',\n-       '摘要' => 'audit',\n-       '结论' => '通过',\n-       '证据' => '无',\n-       '退回' => '无',\n-       '阻塞项' => '无',\n-       '需协调人决定' => '无',\n-       '验证' => '无'\n-     },\n-     'report' => 'report',\n-     'review_schema_v2' => true,\n-     'state' => 'state',\n-     'stub_penetration_matrix' => [\n-       {\n-         dod_id: 'D01',\n-         killing_assertion_quote: 'assert x == 1',\n-         killing_test_file: 'tests/test_x.py',\n-         killing_test_line_or_case: 'L2',\n-         minimal_stub_hypothesis: 'stub returns sentinel',\n-         normative_dod_quote: 'assert real behavior'\n-       }\n-     ]\n-   },\n    null,\n+   '交付内容内核复核不过：$.stub_penetration_matrix[0] 应当是 object；$.fanout_review_checks[0] 应当是 object'\n  ]\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_engine_rejects_post_matrix_and_archives_only_pass - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    6 failed, 6 passed in 16.99s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/audit-forensics.ts(25,21): error TS18048: 'line' is possibly 'undefined'.
    packages/hub/src/audit-forensics.ts(32,21): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(36,21): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(42,19): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(46,51): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(51,36): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(56,19): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(358,26): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/audit-forensics.ts(379,3): error TS2322: Type '{ startLine: number; endLine: number; } | undefined' is not assignable to type '{ startLine: number; endLine: number; } | null'.
      Type 'undefined' is not assignable to type '{ startLine: number; endLine: number; } | null'.
    packages/hub/test/audit-pre-stub-matrix.test.ts(41,20): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, PyValue[]])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, PyValue[]], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, PyValue[]]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, PyValue[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, PyValue[]]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, PyValue[]]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'PyValue[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type 'PyValue[]' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [1154.14ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [4071.53ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [13.25ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.33ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.27ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [9.11ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [63.82ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [14.84ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [474.34ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [501.66ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [450.89ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [342.15ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [26.72ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [578.93ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [388.95ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [971.13ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [1474.14ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [829.26ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [96.17ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [10.29ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [8.77ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [9.76ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [8.85ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.71ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [108.77ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [457.99ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [374.91ms]
    
    2 tests failed:
    (fail) audit-forensics > locateAllNormalizedOccurrences > 空白折叠后匹配 [6.70ms]
    (fail) audit-forensics > archiveStubPenetrationEvidence > 同秒去重 [6.63ms]
    
     296 pass
     2 fail
     2414 expect() calls
    Ran 298 tests across 15 files. [215.75s]

- 另有 1 条检查没过，日志从略。


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：内核确认 strictlyDecreasingFailures=true、hasRegression=false；沿用 attempt-004 候选可保留已修复的 schema、接线与大部分定位逻辑，仅需收敛剩余检查。
- 已证伪路径（禁止重走）：
  - attempt-001（G01）：首轮直接重写 schema 与公开面，未先保证 JSON/TS 语法和既有变异锚点。（证据：FAILED tests/test_gate_t115_baseline.py::test_static_audit_schema_v2_fields_and_keyword_subset - json.decoder.JSONDecodeError: Expecting ',' delimiter: line 15 column 71 (char 762)）
  - attempt-002（V03）：重写 constants 时删去活跃变异原文，并引入非法 JSON 片段导致构建短路。（证据：(fail) 变异清单 > 所有 *.ts.json 结构完整，且活跃清单的每条变异原文在目标文件里恰好出现 count 次（缺省 1） [197.61ms]）
- 落笔前必读基线锚点：
  - ts/packages/hub/src/constants.ts:L234-L234：constants.ts 的 T01 活跃变异原文必须保留，不能重写时删除。

## Rework（返工第 3 轮，内核追加）

- 基线 `f2addf661788b41b9ce8ae941ee089e83a6ce7ab` 是 attempt-005 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            err_name = str(envelope.get("errName", ""))
            err_code = str(envelope.get("errCode", ""))
        
            if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
                return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"
        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
    >           raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
    E           AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t115_baseline.py::test_static_public_exports_and_double_stage_draft_allowlists - AssertionError: assert 'export funct...tLine: number' == 'export funct...ne: number }>'
      
      Skipping 37 identical leading characters in diff, use -v to show
      - currences(haystack: string, needle: string, minNormalizedChars?: number): Array<{ startLine: number, endLine: number }>
      + currences(
      +   haystack: string,
      +   needle: string,
      +   minNormalizedChars?: number,
      + ): Array<{ startLine: number
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_blanking_cross_slice_escapes_and_crlf_boundaries - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\nfalse !== true\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_matrix_verification_coverage_sentinels_and_fanout - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_proximity_symlink_fence_and_oracle_blob_fallback - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'tests/test_oracle.py', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"gate 缺失时须从 oracle blob 读取并支持 src/ 前缀回退\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_hub_review_v2_allowlist_and_schema_round_trip - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n-   Map(7) {\n-     'defect_rulings' => [],\n-     'fanout_review_checks' => [\n-       {\n-         disposition: 'COMPATIBLE_AS_IS',\n-         evidence_note: 'checked evidence',\n-         warning_target: 'C2'\n-       }\n-     ],\n-     'letter' => Map(12) {\n-       'in_reply_to' => 'none',\n-       'type' => '交付',\n-       '下游须知' => '下游说明',\n-       '偏离' => '无',\n-       '提交' => '无',\n-       '摘要' => 'audit',\n-       '结论' => '通过',\n-       '证据' => '无',\n-       '退回' => '无',\n-       '阻塞项' => '无',\n-       '需协调人决定' => '无',\n-       '验证' => '无'\n-     },\n-     'report' => 'report',\n-     'review_schema_v2' => true,\n-     'state' => 'state',\n-     'stub_penetration_matrix' => [\n-       {\n-         dod_id: 'D01',\n-         killing_assertion_quote: 'assert x == 1',\n-         killing_test_file: 'tests/test_x.py',\n-         killing_test_line_or_case: 'L2',\n-         minimal_stub_hypothesis: 'stub returns sentinel',\n-         normative_dod_quote: 'assert real behavior'\n-       }\n-     ]\n-   },\n    null,\n+   '交付内容内核复核不过：$.stub_penetration_matrix[0] 应当是 object；$.fanout_review_checks[0] 应当是 object'\n  ]\n"}
    FAILED tests/test_gate_t115_baseline.py::test_dynamic_engine_rejects_post_matrix_and_archives_only_pass - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '合同无 DoD 时 stub_penetration_matrix 必须为空'\n+ ]\n- []\n"}
    6 failed, 6 passed in 6.27s

- V02：退出码 1 ≠ 期望 0

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [1163.41ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [3869.04ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [12.80ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.24ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.28ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [7.66ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [47.09ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [8.19ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [468.13ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [452.68ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [461.20ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [375.67ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [22.94ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [767.95ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [392.24ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [965.06ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [1445.88ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [797.73ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [72.32ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [8.94ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [7.60ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [8.30ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [6.88ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.76ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [88.09ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [370.33ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [347.52ms]
    
    2 tests failed:
    (fail) audit-forensics > verifyAuditPreForensics > 判通过时矩阵必填 [0.86ms]
    (fail) audit-forensics > verifyAuditPreForensics > 退门禁端时矩阵必填 [0.63ms]
    
     296 pass
     2 fail
     2414 expect() calls
    Ran 298 tests across 15 files. [165.80s]

- V04：退出码 1 ≠ 期望 0

    (pass) Live BrokerKernel + quizs worker run E2E for Fix #3 (BUDGET_EXHAUSTED & stderr) and Fix #4 (concurrent dead permits) > real quizs worker run failure writes error summary to stderr.log and classifyWorkerOutcomeFailure surfaces real error (not stack frames) [2106.59ms]
    (pass) Live BrokerKernel + quizs worker run E2E for Fix #3 (BUDGET_EXHAUSTED & stderr) and Fix #4 (concurrent dead permits) > concurrent reclaimDeadUnknownRemote across two stores reclaims dead permits exactly once without SQLITE_BUSY [1153.21ms]
    
    tests\broker\gate-pre-schema.test.ts:
    (pass) BrokerAdjudicator gate-pre draft/gate-pre.json schema validation > accepts valid static_tests, dynamic_tests, and positive_patch_file [92.42ms]
    (pass) BrokerAdjudicator gate-pre draft/gate-pre.json schema validation > rejects malformed JSON, empty file, non-object, wrong field types, invalid positive_patch_file, reserved keys, and unknown keys recoverably [622.71ms]
    (pass) BrokerAdjudicator gate-pre draft/gate-pre.json schema validation > remains backward compatible when draft/gate-pre.json is absent [91.06ms]
    (pass) BrokerAdjudicator gate-pre draft/gate-pre.json schema validation > does not attribute unrelated letter schema failures to draft/gate-pre.json when gate-pre.json is valid [60.15ms]
    
    tests\broker\ipc-ticket.test.ts:
    (pass) Broker IPC framing, Named Pipe peer auth, launch tickets, and --launch-fd inheritance > 4B-BE framing decodes split chunks and rejects zero-length or > 1 MiB frames [0.44ms]
    (pass) Broker IPC framing, Named Pipe peer auth, launch tickets, and --launch-fd inheritance > Named Pipe server authenticates peer, validates JSON-RPC methods, and rejects > 1 MiB frames without crashing [120.89ms]
    (pass) Broker IPC framing, Named Pipe peer auth, launch tickets, and --launch-fd inheritance > one-time launch ticket succeeds once and rejects replay, wrong epoch, wrong manifest, and expiry with -32001 [121.80ms]
    (pass) Broker IPC framing, Named Pipe peer auth, launch tickets, and --launch-fd inheritance > worker run enforces --launch-fd handle inheritance and rejects missing/extra flags or broken fd [4992.08ms]
    (pass) Broker IPC framing, Named Pipe peer auth, launch tickets, and --launch-fd inheritance > worker.heartbeat bypasses IPC queue while a long-running worker.tool is in flight [36.33ms]
    
    tests\broker\launcher-watchdog.test.ts:
    (pass) BrokerKernel active lease watchdog (P1-10) & exit classification (P2-12) > P1-10: expireAttemptLease bumps attempts.fence + tasks.fence, releases LEASED inbox rows, revokes launch_tickets, and appends attempt.lease_expired [54.28ms]
    (pass) BrokerKernel active lease watchdog (P1-10) & exit classification (P2-12) > P1-10: abortAttempt immediately aborts registered attempt and rejects subsequent tool dispatch [42.30ms]
    (pass) BrokerKernel active lease watchdog (P1-10) & exit classification (P2-12) > P1-10: active lease watchdog fires on unrenewed lease, fences task/attempt, releases inbox, terminates worker early, and records LEASE_EXPIRED [802.23ms]
    (pass) BrokerKernel active lease watchdog (P1-10) & exit classification (P2-12) > P2-12: launcher preserves rawExitCode, rawSignal, exitReason, and subReason across non-zero exit, cancel, and spawn error [1497.41ms]
    (pass) BrokerKernel active lease watchdog (P1-10) & exit classification (P2-12) > P2-12 REGRESSION (Challenger Shard 2): missing executable resolves cleanly as UNKNOWN/PROCESS_ERROR, revokes ticket, releases slot, and allows subsequent valid launchWorker on same taskId [2744.93ms]
    
    tests\broker\worker-run-e2e.test.ts:
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > executes fs_write -> fs_read -> state_record -> terminal mail_send via --launch-fd and exits 0 [2328.41ms]
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > INV-09 complete-response barrier blocks tool dispatch when SSE stream ends incomplete [2155.48ms]
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > 2-retry Exit Trap recovers when terminal mail_send arrives on retry 2 (exit 0) [2181.26ms]
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > 2-retry Exit Trap exhaustion exits with normalized code 12 (EXIT_TRAP_EXHAUSTED) [2259.63ms]
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > P1-7: loopback-SSE E2E verifies 7-tool adjudication, TQ-11 model_match, TQ-10 thinking 3-tuple (null when unreported), and INV-07 UsageLedger [2592.99ms]
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > P1-7: loopback-SSE E2E records non-null thinking.effective ONLY when upstream reports matching thinking [2199.23ms]
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > P1-7: TQ-11 MODEL_MISMATCH and MODEL_UNVERIFIED fail closed with classified normalized exit code (not 0 or 19) [4427.85ms]
    (pass) BrokerKernel + quizs worker run end-to-end acceptance > P1-7 / P0-1: bash_exec({ cwd: "src/" }) in worker run fails with POLICY_DENIED and leaves src/ untouched [2225.26ms]
    
    1 tests failed:
    (fail) BrokerAdjudicator gate-post draft/gate-post.json & auditor defect_rulings schema validation > auditor forwards valid defect_rulings and rejects invalid defect_rulings attributed to draft/review.json [95.68ms]
    
     62 pass
     1 fail
     318 expect() calls
    Ran 63 tests across 8 files. [48.45s]


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：内核确认 strictlyDecreasingFailures=true、hasRegression=false；attempt-005 已清空 V01 并保持 V00/V03/V05 通过，候选补丁往返校验有效，应在现有候选上收敛剩余断言。
- 已证伪路径（禁止重走）：
  - attempt-004（G01）：公开函数签名采用多行且带默认值参数，未满足冻结单行精确签名。（证据：FAILED tests/test_gate_t115_baseline.py::test_static_public_exports_and_double_stage_draft_allowlists - AssertionError: assert 'export funct...tLine: number' == 'export funct...ne: number }>'）
  - attempt-005（G01）：把矩阵必填检查移到合同读取之后，导致缺合同时优先返回读合同错误；空 DoD 与行对象边界仍未闭合。（证据：6 failed, 6 passed in 6.27s）
  - attempt-005（V02）：改签名与矩阵分支后未实际跑完 V02/V04，遗留矩阵必填和 defect_rulings 行类型失败。（证据：2 tests failed:）
  - attempt-005（V04）：二审草稿输出边界未同时满足历史 Map 消费与 schema object 校验，且运行超时未留下执行报告。（证据：TypeError: rulings[0].get is not a function. (In 'rulings[0].get("ruling")', 'rulings[0].get' is undefined)）
- 落笔前必读基线锚点：
  - ts/packages/hub/src/constants.ts:L234-L234：保留 T01 活跃变异原文与静态记号锚点，不做无关重写。
