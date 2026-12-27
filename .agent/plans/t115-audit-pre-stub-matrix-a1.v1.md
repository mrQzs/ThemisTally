# TASK: t115-audit-pre-stub-matrix-a1

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 65d0067959f6994f8b07a05eb52a6868e69b9856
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
  - 一审与归档链：`ts/packages/hub/src/engine.ts` 的 `verifyDelivery`（`4-audit-pre` 分支位于 D06/D07/D08/D09 行附近）与 `afterDelivery`（`suffix === "4-audit-pre"` 块含 A07/A09/A10 锚点行）。`Engine.stageWorkspace` 已把一审工作树指向 `ts.oracle.sha` 的 `gate` worktree。现有归档参考 `archiveTriageEvidence`（`engine.ts` 约 902–920）的 `.agent/mailbox/tasks/<mainTask>/evidence/<prefix>-<utcCompact>.json` 同秒 `-1/-2` 去重写法。
  - 合同与规范链：`ts/packages/hub/src/contract.ts` 的 `contractPaths(hub, ts)` 与 `dodCoverageProblems`；`ts/packages/hub/src/normative.ts` 的 `extractNormativeContract`、`locateNormalizedSubstring`、`assertNoCodeLeak`、`readGitBlobText`；`ts/packages/hub/src/letters.ts` 的 `splitReturnNames`；`@themis/base/pypath` 的 `firstLinkComponent`。
  - schema 约束：`ts/packages/hub/src/schema.ts` 的 `SCHEMA_KEYWORDS` 只允许 `type`、`properties`、`required`、`additionalProperties`（必须为 `false`）、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`（仅 ASCII，禁 `(?P...)`）、`description` 等 11 关键字。
  - 提示词与常量：`ts/packages/hub/src/constants.ts` 的 `OUTPUT_SPECS.audit`（约 192 行）与 `ROLE_EXTRA_OUTPUT.audit`（约 200 行）；`ts/packages/hub/src/prompt.ts` 的 audit 草稿清单（约 526 行）与 `auditParts`（约 746 行起）；`scripts/hub/worker.md` 的 `<!-- 角色:audit -->` 块。
  - schema 现状：`scripts/hub/schemas/audit.json` 当前为 CRLF，顶层 `additionalProperties: false`、`required: ["letter","report","state"]`，顶层属性仅 `letter`、`report`、`state`、`defect_rulings`。
  - 包导出：`ts/packages/hub/package.json#exports` 当前无 `./audit-forensics`，其余导出键均在。
  - 活跃变异锚点：`ts/mutations/hub-i1.ts.json` 钉住 `engine.ts` 的 D06（`if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];`）、D07（`if (suffix === "4-audit-pre") return dodCoverageProblems(`）、D08（`if (pyEq(verdict, "通过") && pyTruthy(defects())) {`）、D09（`const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects"); // 照 Python 短路：结论不是“通过”就不读`）以及 A07–A11。
- 工具链与锁文件：TypeScript 6.0.3 + Bun 1.4.2 单一工作区；依赖安装 cwd 为 `ts`，锁文件为 `ts/bun.lock`，合同 `dependency_changes: forbidden`（修改 `ts/packages/hub/package.json` 仅限 `exports` 键，不增删依赖）。
- 兼容性锚点：`ts/tests/broker/adjudicator-tools.test.ts:895` 用 `{conclusion:'通过',return_to:'无',blockers:'无'}` 直调 Broker 静态校验必须继续通过；T111 的终审 `workerJob` 用例构造无 `review_schema_v2` 的 output 直调 `Engine.verifyDelivery`，必须继续兼容；`tests/test_gate_t111_baseline.py` 要求 audit 运行时提示含 `defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`DISMISSED_UNDEFINED_BOUNDARY`、`DISMISSED_GATE_TEST_DEFECT`、`ABSENT_IN_NORMATIVE_CONTRACT`、`deselected_mutations_ok`、`mutate_exec_spec`、`dismissed_whitebox_tests`、`advisory_boundary_notes`、`equivalent`、`expect_missed`、`unmutated`、`public_surface`、`bound_surface_ids`、`内部实现细节`、`公开契约面`，且 audit 运行时提示不得含“有缺陷时不能判通过”，`ROLE_EXTRA_OUTPUT.audit` 含 `defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`deselected_mutations_ok`，`OUTPUT_SPECS.audit` 含 `defect_rulings`；`tests/test_gate_t112_baseline.py` 用正则 `\bplanner:\s*("...")\s*,\s*\n\s*contract:` 与 `\bcontract:\s*("...")\s*,\s*\n\s*gate:` 提取 `constants.ts`，并断言 `package["exports"].get("./navigation") == "./src/navigation.ts"`。
- 基线检查：合同端本回合无 `bash_exec`，未运行测试或外部命令。合同检查在基线上的结果由内核在执行前记录：`G01` 依赖门禁端随后新增的 `tests/test_gate_t115_baseline.py`，为“基线应失败”；`V01`–`V05` 为基线应通过的回归检查（执行端改动后按 Validation commands 复跑，不必在动手前先跑整套测试）。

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
- 模块只公开 Public surface 列出的 8 个导出函数，精确签名按 `## Public surface` 节逐字实现；其余辅助函数一律模块内私有（不 `export`）。`ts/packages/hub/package.json#exports` 仅追加 `"./audit-forensics": "./src/audit-forensics.ts"`，保留全部既有导出键。
- `stripRepoNavigationIfPresent(normativeText)`：围栏感知（```` ``` ```` / `~~~` 按开闭配对）扫描行首 `^## Repo navigation(?:\s|$|[（(:：])`，命中则跳过整节直到下一个围栏外 `^## ` 标题或文末；无该节时原样返回（幂等），保留其余文本与换行。不得修改 `normative.ts`，在 `audit-forensics.ts` 内基于 `extractNormativeContract` 的结果调用。
- `blankCommentsPreservingLines(fullText)`：必须先在整份全文逐字符扫描，再按行号切片；严禁先切 `[startLine, endLine]` 再空白化。将注释与非可执行字面量字符替换为半角空格 `' '`，100% 保留所有 `\n`（CRLF 的 `\r` 原样保留），使总行数与每行起止位置不变：
  - 代码态遇到 `/* ... */`：块内所有非换行字符空白化（含跨行定界符，起点在切片前、终点在切片后也能正确配对）；遇到 `//` 或 `#`：该处至行尾换行前的所有字符空白化（行内字符串中的 `#` 不触发，因为字符串内部已被空白化）。
  - 单行 `'...'`、`"..."` 与 JS 模板字符串 `` `...` ``：保留两侧定界引号字符，将引号内所有非换行字符空白化为空格；处理 `\` 转义；单行引号遇未转义换行自动复位。由此 `console.log("expect(x).toBe(1)")`、`msg = "assert x == 1"` 与 URL 字符串 `"http://127.0.0.1/#hash"` 内的文字都不会被当成代码或注释定界符。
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
  - `normative_dod_quote`：在 `normativeBody` 的 `## Definition of done` 节（该标题起至下一个同级 `^## ` 标题或文末）内用 `locateNormalizedSubstring(..., 6)` 反查命中；节外命中或节缺失按未命中拒收并说明节边界。
  - `minimal_stub_hypothesis`：必须通过 `assertNoCodeLeak(..., 240, 3)`（禁 `+ `、`- `、`@@ ` 与代码围栏）。
  - 元数据 DoD：`evidence` 解析后 `evidenceTokens.length > 0` 且每项都是 `"scope"` 或 `"review"` 时，才允许三元组哨兵 `killing_test_file === "KERNEL_SCOPE_OR_REVIEW"`、`killing_test_line_or_case === "KERNEL_MECHANICAL_GATE"`、`killing_assertion_quote === "KERNEL_MECHANICAL_GATE"`；混合业务检查项（如 `["scope","V01"]` 或 `["G01"]`）不得豁免，业务 DoD 误填 `KERNEL_SCOPE_OR_REVIEW` 时报错并指明其 `evidence` 含业务检查项；元数据哨兵三元组不完整（缺一或混填）拒收。
  - 空心哨兵 `HOLLOW_OR_MISSING_ASSERTION`：该短路必须在测试路径正则、符号链接检查与读盘之前执行。
    - `verdict === "通过"` 时任一字段出现 `HOLLOW_OR_MISSING_ASSERTION` 立即拒收。
    - `verdict === "返工"` 且退回目标含 `"门禁端"` 时，允许业务 DoD 填 `killing_test_line_or_case === "HOLLOW_OR_MISSING_ASSERTION"` 且 `killing_assertion_quote === "HOLLOW_OR_MISSING_ASSERTION"`（`killing_test_file` 可为 `"HOLLOW_OR_MISSING_ASSERTION"` 或实际测试路径），并直接跳过后续读盘与断言核验；同时必须由 `fields` 的 `阻塞项` 或 `output.structured_blockers`（按条目遍历其文本值）按边界正则点名该行 `dod_id`（如 `\bD02\b`），未点名则拒收（防止把正常 DoD 懒填为空心哨兵）。
    - `killing_test_line_or_case` 与 `killing_assertion_quote` 必须成对同为 `HOLLOW_OR_MISSING_ASSERTION`（`killing_test_file` 可填哨兵值或实际门禁测试路径），仅其一为哨兵时判哨兵不成对拒收。
  - 业务 DoD 实证核验：
    - `killing_test_file`：先剥除前导 `./`，优先按原相对路径在 `gate` worktree（`gate` 路径取 `pyItem(pyItem(pyItem(ts, "workspaces"), "gate"), "path")`，不存在时回退 `readGitBlobText(hub.repo, oracleSha, relFile)`）判定；原路径不存在且以 `src/` 开头时剥除一层 `src/` 前缀重试（兼容 Broker VFS `src/` 逻辑根，如 `src/tests/test_gate_t113_baseline.py` → `tests/test_gate_t113_baseline.py`）。路径必须为安全相对 POSIX 路径：拒收绝对路径、`..`、反斜杠、控制字符；命中测试文件形态 `/(?:^|\/)tests?\/|(?:^|\/)test_[^/]+\.py$|\.(?:test|spec)\.[cm]?[jt]sx?$/u` 或属于 `ts.oracle.files`，指向 `src/packages/.../src/*.ts` 业务实现源码一律拒收。从磁盘读前必须调用 `firstLinkComponent` 拦截符号链接/重解析点越界；读取失败或非文件报显式错误。
    - `killing_test_line_or_case`：由冻结正则 `/\bL?([1-9]\d*)(?:\s*[-–]\s*L?([1-9]\d*))?/iu` 提取正整数 1-based 行号（`L42`、`L42-L45`、`test_rejects_stub:L119` 均可，case 名只是修饰）；提取不到行号或起止倒置（start > end）拒收，只写函数名拒收。
    - 命中定位：调用 `locateAllNormalizedOccurrences(testText, killing_assertion_quote, 6)`；0 处命中拒收；从全部命中中选取满足 `occ.startLine - 5 <= givenEnd && occ.endLine + 5 >= givenStart` 的就近命中（多处满足时取行区间距离最小者，距离相同取靠前者）；全部超出 ±5 行时拒收并在错误中列出真实出现行号 `L<start>-L<end>`。
    - 断言判定：`containsExecutableAssertion(testText, matchedOcc.startLine, matchedOcc.endLine)` 为 `false` 时拒收，并提示该命中不含真实可执行断言（必须打回门禁端）；`true` 时该行通过。
- 扇出核销（动态兼容 C2）：取 `ts.contract.fanout_audit_warnings`（字符串，用 `pyStrip` 判空）；非空时要求 `output.fanout_review_checks` 为非空数组，任一项 `disposition === "REQUIRES_CONTRACT_REWIND"` 时禁止判 `"通过"`（错误指明退合同端扩围）；空数组/缺省/非数组按错误拒收。`fanout_review_checks` 为空或缺失而 `fanout_audit_warnings` 为空时放行。

### 5. Engine 接线、归档与反算行号
- `ts/packages/hub/src/engine.ts` 的 `verifyDelivery`：
  - D06、D08、D09、A07–A11 原文行逐字保留，一字不改。
  - D07 行保持前缀 `      if (suffix === "4-audit-pre") return dodCoverageProblems(` 逐字不变，只在返回值末尾链式拼接 `.concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output))`，不得改成块语句。
  - 在 D07 行之后、D09 行之前插入 `7-audit-post` 误带矩阵拦截：当 `suffix === "7-audit-post"` 且 `output` 携带非空 `stub_penetration_matrix`（数组且长度 > 0）时返回 `["stub_penetration_matrix 仅用于一审（4-audit-pre），终审请勿填写"]`。
- `resolveStubPenetrationRows(hub, ts, output)`：对 `output.stub_penetration_matrix` 的每个业务行重新执行与第 4 节相同的安全读盘与命中定位，返回附加 `resolved_start_line`（整数）与 `resolved_end_line`（整数）的行 `Map` 列表；元数据哨兵行与 `HOLLOW_OR_MISSING_ASSERTION` 短路行写入 `resolved_start_line: 0`、`resolved_end_line: 0`；非数组/空数组返回 `[]`。
- `archiveStubPenetrationEvidence(hub, ts, output)`：仅当 `output` 携带非空 `stub_penetration_matrix` 时归档；返回 `hub.repo` 相对 POSIX 路径，否则返回 `null`。
  - 归档目录：`hub.taskDir(`${taskKey}-4-audit-pre`)` 下的 `evidence/`，其中 `taskKey` 取 `ts.contract_task` 字符串（为空时取 `ts.task` 字符串按 `-` 切分的第一段）。
  - 文件名：`stub-penetration-<utcCompact>.json`（UTC 紧凑时间戳，如 `20261226T195000Z`）；同秒已存在时依次改名为 `stub-penetration-<utcCompact>-1.json`、`-2.json`，不覆盖已有文件。
  - 归档 JSON 外包装冻结为 7 键：`{"schema_version": "themis.audit_pre_stub_matrix.v1", "task_id": "<taskKey>-4-audit-pre", "verdict": "<fields.结论>", "contract_sha256": "<ts.contract.sha256>", "oracle_sha": "<ts.oracle.sha>", "created_at": "<utcNow() ISO 字符串>", "rows": [...]}`。
  - `rows` 每行冻结为 8 键：`dod_id`、`normative_dod_quote`、`minimal_stub_hypothesis`、`killing_test_file`、`killing_test_line_or_case`、`killing_assertion_quote`、`resolved_start_line`、`resolved_end_line`（由 `resolveStubPenetrationRows` 产出）。
- `afterDelivery("4-audit-pre")`：保留现有 A07、A09、A10 行原文不动；在 `audit_pre` 更新之后，仅当 `fields.结论` 为 `"通过"` 且 `output` 携带非空 `stub_penetration_matrix` 时调用 `archiveStubPenetrationEvidence`，并把 `stub_matrix_verified_count` 以 `BigInt(rows.length)` 写入 `ts.audit_pre`（通过 `dict(pyItem(ts, "audit_pre"), "update")` 或等价写入）；返工、空矩阵或未携带矩阵时不归档、不写该计数。`verifyDelivery`/`verifyAuditPreForensics` 本身不得写盘。

### 6. 提示词、常量与交差规范
- `ts/packages/hub/src/constants.ts`：只改 `OUTPUT_SPECS.audit` 与 `ROLE_EXTRA_OUTPUT.audit` 两个字符串值；完整保留既有令牌（`defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`DISMISSED_UNDEFINED_BOUNDARY`、`DISMISSED_GATE_TEST_DEFECT`、`ABSENT_IN_NORMATIVE_CONTRACT`、`deselected_mutations_ok` 等）与全部键顺序；严禁在 `planner:`、`contract:`、`gate:` 键之间插入注释或新键（保护 T112 正则）。`OUTPUT_SPECS.audit` 追写一审 `stub_penetration_matrix` 与 `fanout_review_checks` 字段与三类哨兵；`ROLE_EXTRA_OUTPUT.audit` 追写 1:1 DoD 取证、显式 1-based 行号、精确断言原文、`minimal_stub_hypothesis` 禁以 `- ` / `+ ` 开头、`review_schema_v2` 由内核自动打标工人禁止手写。
- `ts/packages/hub/src/prompt.ts`：只改 audit 草稿清单（约 526 行）与 `auditParts` 的一审提示段；保留 T111 既有令牌与终审策略原句，确保 audit 运行时提示不含“有缺陷时不能判通过”；一审提示明确 `stub_penetration_matrix` 1:1 覆盖合同 DoD、`killing_test_line_or_case` 必须带显式 1-based 行号并指向含 `assert`/`expect`/`assert_case` 的具体断言行（不能只指外层 `run_bun_probe` 启动行）、元数据哨兵 `KERNEL_SCOPE_OR_REVIEW` + `KERNEL_MECHANICAL_GATE`、门禁空心退回门禁端时填 `HOLLOW_OR_MISSING_ASSERTION` 且需在 `阻塞项` 点名 DoD、`fanout_review_checks` 核销规则、热修补豁免说明。
- `scripts/hub/worker.md`：只改 `<!-- 角色:audit -->` 块（保持 `<!-- /角色 -->` 结束标记与其他角色块逐字不变），保留 T111/T113 旧令牌并在 audit 块补写上述一审矩阵、行号、断言原文、哨兵、扇出核销与“v2 由内核打标、工人不得手写”的说明。
- 提示词、常量、schema 与核验器的字段名、哨兵名、行为必须一致，不得承诺核验器未实现的行为。

### 7. 兼容性与旧门禁稳定条款
- 本任务不推任何旧门禁：不提供 `gate_compat`，不修改 `tests/test_gate_t110..t114_baseline.py` 或任何既有 `tests/test_gate_t*_baseline.py`。
- `audit.json` 的 `letter`、`report`、`state`、`defect_rulings` 属性及 `defect_rulings` 三枚举、四字段、`required` 与长度限制逐字保留。
- `ts/packages/hub/package.json` 既有导出键全部保留，`./navigation` 仍为 `"./src/navigation.ts"`。
- `scripts/hub/worker.md` 其余角色块与 `constants.ts` 其余键不动；`prompt.ts` 其余角色提示与 `auditParts` 终审分支不动。
- T111 的 `workerJob` 终审用例与 `adjudicator-tools.test.ts:895` 历史三字段用例必须保持通过；无 `review_schema_v2` 且无矩阵的直调 `verifyDelivery` 返回 `[]`。
- A2 前向兼容纪律：新增测试与后续门禁不得构造“带 `review_schema_v2: true` 且 `conclusion: "返工"` 但没有 `structured_blockers` 仍放行”的永久放行断言；返工放行分支（`HOLLOW_OR_MISSING_ASSERTION` 退门禁端、`REQUIRES_CONTRACT_REWIND` 退合同端等）一律直接调用 `verifyAuditPreForensics` 或 `Engine.verifyDelivery`，传入不含 `review_schema_v2` 键、显式携带矩阵/扇出数组的 output `Map`。

## Steps
1. 先读 `AGENTS.md` 与 Repository facts 列出的全部文件，逐字记录 `ts/mutations/hub-i1.ts.json` 中 D06–D09/A07–A11 的 `old` 原文、T111/T112 旧令牌与 `audit.json` 当前结构；与 Repository facts 不符即停止并报告。
2. 修改 `scripts/hub/schemas/audit.json`：按 Behavior contract 第 1 节新增 3 个可选顶层属性，保持 11 关键字子集、顶层 `required` 与既有属性不变。
3. 修改 `ts/packages/broker/src/adjudicator.ts` 与 `ts/packages/hub/src/turn.ts` 实现 Behavior contract 第 2 节的严格白名单、双端数组提取、`null`/非数组 Fail-Closed、错误归因与 Hub 自动打标；先做一次最小正例 `readDraftDeliverable("auditor") → deliveredOutput("audit")` 验证字段集合与 `additionalProperties: false` 闭环。
4. 在 `ts/packages/hub/package.json` 的 `exports` 追加 `"./audit-forensics": "./src/audit-forensics.ts"`，不改依赖与其他导出。
5. 新建 `ts/packages/hub/src/audit-forensics.ts`：按 PS-1..PS-4 实现围栏感知导航剥离、整文件逐字符注释/字符串空白化（含三引号内嵌探针与独立 docstring 区分）、全命中归一化定位与可执行断言判定。
6. 在同一模块内按 PS-5..PS-8 实现 `verifyAuditPreForensics`、`verifyStubPenetrationMatrix`、`resolveStubPenetrationRows`、`archiveStubPenetrationEvidence` 及私有辅助（合同 DoD 解析、安全门禁读盘、行号提取、就近命中、哨兵与元数据豁免、扇出核销、归档序列化）。
7. 修改 `ts/packages/hub/src/engine.ts`：D07 行尾链式 `.concat(verifyAuditPreForensics(...))`，在 D07 行后与 D09 行前插入终审误带矩阵拦截，在 `afterDelivery("4-audit-pre")` 追加通过归档与 `stub_matrix_verified_count`；逐字核对 D06–D09/A07–A11 未改。
8. 修改 `ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/prompt.ts`、`scripts/hub/worker.md`，按 Behavior contract 第 6 节同步提示词与交差说明并保留全部旧令牌与键结构。
9. 新建 `ts/packages/hub/test/audit-pre-stub-matrix.test.ts`：覆盖 schema 与 11 关键字、Broker 与 `readDraftDeliverable` 白名单（未知键/手写 v2/`null`/非数组/空白/坏 JSON/数组型 review）、`deliveredOutput("audit", out)` 零报错、历史三字段兼容、全文件空白化与断言反查正反例（跨行 `/* */`、`# assert`、`//`、字符串 `console.log("expect(x).toBe(1)")`、独立 docstring、`import assert`、`assert True` 恒真式、外层 `run_bun_probe` 启动行、`run_bun_probe(r'''...''')` 内嵌 TS 探针含 `"http://127.0.0.1/#hash"` 与 `assert.equal`、`src/` VFS 前缀、L3/L119 同文就近命中 L119、偏差 >5 行拒绝）、1:1 DoD 矩阵与规范 `## Definition of done` 节边界、空 DoD 分支、缺失合同/坏 JSON 显式错误、`killing_test_line_or_case` 缺行号拒绝、业务源码冒充测试与符号链接/越界路径拒绝、元数据 `evidence` 双态与业务误填拒绝、`HOLLOW_OR_MISSING_ASSERTION` 判通过拒收与退门禁端点名放行（显式携带矩阵、不带 `review_schema_v2`）、`ts.oracle.hotfix_diff` 豁免、`fanout_audit_warnings` 与 `fanout_review_checks` 联动、Engine `verifyDelivery` 与 `7-audit-post` 误带矩阵拒绝、`afterDelivery` 归档外包装/8 键行/反算行号/同秒去重/返工不归档与 `stub_matrix_verified_count`；返工放行断言遵守 A2 前向兼容纪律。
10. 改动完成后按 Validation commands 依次运行检查（先 V00 刷新依赖戳记，再跑 V01–V05，最后跑 G01 确认门禁测试转绿），记录命令、退出码与输出关键行；按 Report back 写执行报告，列出 D01–D10 逐项证据、偏离与冲突（若无冲突写"无"）。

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
- D01：`audit.json` 只用 11 关键字子集、顶层 `required` 保持 `["letter","report","state"]` 且只新增 `stub_penetration_matrix`/`fanout_review_checks`/`review_schema_v2` 三个可选属性；Broker 与 Hub 草稿白名单拒收未知键与工人手写 `review_schema_v2`、对 `null`/非数组 Fail-Closed；Hub `readDraftDeliverable` 自动打 `review_schema_v2: true` 后 `deliveredOutput("audit", out)` 零报错，历史三字段 review 继续通过 Broker；证据：G01、V01、V02、V03、V04；目的：把 v2 草稿与交付两阶字段集合闭环钉死，同时不误伤历史单测。
- D02：`audit-forensics.ts` 实现并仅公开冻结的 PS-1..PS-8 签名；`verifyAuditPreForensics` 在规范合同 `## Definition of done` 节内精确反查 `normative_dod_quote`、校验 `minimal_stub_hypothesis` 无代码泄漏、DoD 矩阵 1:1 覆盖（漏项/重复/未知 ID 拒收）、空 DoD 明确分支、缺失合同或坏 JSON 返回显式错误；证据：G01、V02；目的：让每条 DoD 的取证都能被机械反查而不是文字附和。
- D03：整文件保持行号空白化与断言硬反查正确：跨行块注释、行注释、字符串字面量与独立 Python docstring 内的伪断言一律拒收；`run_bun_probe(r'''...''')` 内嵌 TS 探针按代码态识别通过；L3/L119 同文按 L119 就近命中；行号偏差 >5 行、缺正整数行号、指向业务源码或越界/符号链接路径均拒收；`import`/`require`/恒真式与探针启动行不算断言；`src/` VFS 前缀可回退；证据：G01、V02；目的：确保 killing 证据绑定到真实可执行断言行而非注释或字符串。
- D04：豁免与哨兵按序生效：`KERNEL_SCOPE_OR_REVIEW`+`KERNEL_MECHANICAL_GATE` 仅纯 `scope`/`review` 元数据 DoD（`string[] | string` 双态）放行、业务 DoD 误填拒收；`HOLLOW_OR_MISSING_ASSERTION` 在读盘前短路、判通过一律拒收、退门禁端需 `阻塞项` 或 `output.structured_blockers` 点名 `dod_id`；退规划端/合同端免填；`ts.oracle.hotfix_diff` 真值整体豁免；`fanout_audit_warnings` 非空时要求非空 `fanout_review_checks` 且 `REQUIRES_CONTRACT_REWIND` 禁判通过；历史直调返回 `[]`；证据：G01、V02；目的：让豁免精准而不成为偷懒通道。
- D05：Engine 接线与归档正确：D06–D09/A07–A11 锚点原文逐字保留，D07 行仅链式 `.concat(verifyAuditPreForensics(...))`；`7-audit-post` 误带非空矩阵在 D07 与 D09 之间被拦截；`afterDelivery("4-audit-pre")` 仅在一审通过且矩阵非空时归档至 `.agent/mailbox/tasks/<T>-4-audit-pre/evidence/stub-penetration-<utcCompact>.json`，外包装 7 键、行 8 键含反算 `resolved_start_line`/`resolved_end_line`，同秒去重，返工或空矩阵不归档；`ts.audit_pre.stub_matrix_verified_count` 为 `BigInt`；证据：G01、V01、V02、V04；目的：把核验结果落到现役判定与可复核证据上，同时保持活跃变异锚点有效。
- D06：审核端提示词、常量与交差规范同步：`OUTPUT_SPECS.audit`、`ROLE_EXTRA_OUTPUT.audit`、`worker.md` audit 块与 `prompt.ts` audit 清单/一审提示写明 1:1 矩阵、显式 1-based 行号、精确断言原文、三类哨兵、假说禁 diff 行与“v2 由内核打标工人不得手写”；保留 T111/T112/T113 旧令牌与 `planner/contract/gate` 键结构，audit 运行时提示不含“有缺陷时不能判通过”；证据：G01、V02、V05；目的：让审核端知道怎样填写才能通过机械反查且不破坏永久门禁。
- D07：新增 `ts/packages/hub/test/audit-pre-stub-matrix.test.ts` 覆盖协议静态断言、真实双阶/Engine 接线与攻击语料矩阵，并遵守 A2 前向兼容纪律（返工放行用例不带 `review_schema_v2: true`）；该测试被 required 检查 V02 覆盖；证据：G01、V02；目的：用真实接线与反例证明不是“只加一个 schema 字段”。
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
- PS-8 [EXPORT_SYMBOL] `ts/packages/hub/src/audit-forensics.ts`：`export function archiveStubPenetrationEvidence(hub: Hub, ts: PyDict, output: PyValue): Promise<string | null>`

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
