# TASK: t112-repo-navigation-jev-c1

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: a7dc0c660b5c521b690a043ff380c2bea499959c
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单一主任务 T112 内交付 C1 批次四项能力：规划端用 `draft/repo-navigation.json` 提交结构化代码锚点，Broker 只做静态 JSON 解析与 Schema 校验，`@themis/hub` 在锁定 `base_head` 上唯一反查并自动解算 1-based 行号；合同端用 `draft/contract-meta.json` 的 `omit_plan_nav_ids` / `extra_navigation` 无损增删，`acceptContract` 在写盘前完成解析并生成只读章节 `## Repo navigation`，升版/返工/重派/墓志铭重置时保留该节；`## Repo navigation` 只加入 `normative.ts` 的 `DYNAMIC_SECTION_STARTS`（不进入规范正文、规范哈希与规范原文反查），而 `runexec.ts` 的 `DYNAMIC_SECTION_RE` 保持只剥 `Rework | Retry | Tombstone`；`runJev` 经新的 `prepareContractForJev` 先剥离动态节与代码地图，再按优先级压缩低约束叙述节并完整保护高权威章节，总码点不超过 8000。旧合同、旧门禁、既有测试与无关桌面端行为保持不变。

## Non-goals
- 不实现 C2 的禁扰变异锚点自动追加；`resolveContractRepoNavigation` 只预留 `autoNavItems` 合并参数，C1 的 `acceptContract` 传空数组。
- 不改前端、页面、外壳、`desktop/web/tests/*`、`desktop/**`；不改任何写入口或过渡用例；不退役其他任务的过渡断言。
- 不修改任何既有 `tests/test_gate_t*_baseline.py`、`tests/conftest.py`、`scripts/hub/gate_probe.py`；不修改既有 `ts/packages/hub/test` 与 `ts/tests/broker` 用例断言（只允许新增测试文件）。
- 不手改自动生成文件 `ts/packages/cli/src/embedded-assets.ts`、`ts/packages/quizs-base/src/build-identity.ts`，不重编 `dist/themis.exe`，不改 `dist/**`。
- 不新增、升级或删除依赖；不改 `ts/package.json`、`ts/bun.lock`；`ts/packages/hub/package.json` 只允许新增一条 `exports` 映射 `"./navigation": "./src/navigation.ts"`。
- 不修改 `ts/packages/hub/src/schema.ts` 的 `SCHEMA_KEYWORDS`（11 关键字子集），不新增独立 Schema 文件。
- 不修改 `ts/packages/hub/src/contract.ts`、`ts/packages/hub/src/surface.ts`、`ts/packages/hub/src/tombstone.ts`、`ts/packages/hub/src/gatepost.ts`、`ts/packages/dispatcher/src/contract.ts`、`scripts/hub/coordinator.md`。
- 不把 `## Repo navigation` 升级为规范约束：JEV、审核与规范引用均不得拿它判违约；不把导航内容写进 `.agent/plans/<key>.v<N>.json` 派生机合同。
- 不让 Broker（`@themis/broker`）读取 Hub state、启动 Git 或做任何原文反查/行号解算；这些只在 `@themis/hub`。
- 不新增仓库外事实；本任务纯仓内 TypeScript/Bun/Python 改动，规划端 `external_facts` 为 `[]`。

## Repository facts
- 入口与现有符号（合同端以工作区只读核实，行号为当前工作区定位，不构成跨版本不变量；结构与语义为既定事实）：
  - `ts/packages/hub/src/normative.ts`（共 239 行）：第 13 行 `const DYNAMIC_SECTION_STARTS = ["Rework", "Retry", "Tombstone", "Gate Compat", "站主决定"];`（五项逐字保留，只许在末尾追加 `"Repo navigation"`）；`isDynamicSectionHeading`（第 16 行）按 `startsWith` 加“后缀为空或紧跟空白/括号/冒号”判定；`extractNormativeContract`（第 47 行）遇动态 `##` 跳至下一个 `##`，并剔除 Identity 三行动态元数据；`normativeContractSha256`（第 75 行）；`locateNormalizedSubstring`（第 84 行）是空白折叠后的首次命中，返回 1-based `[startLine,endLine]`，`minNormalizedChars` 默认 8；`foldWhitespace`（第 116 行）连续空白折叠为单空格并去首尾空白；`buildNormalizedMapping`（第 121 行）同时维护折叠文本、原始偏移与 1-based 行号，`\r\n` 记为一次换行，换行折叠出的空格记在前一行；`assertNoCodeLeak(fieldLabel, text, maxCodePoints=240, maxLines=3)`（第 173 行）按 Unicode 码点计长、非空行数、代码围栏（```/~~~）与 unified diff 行（行首 `+ `/`- `/`@@ `）检查；`readGitBlobText(repoRoot, commitSha, relPosixPath)`（第 209 行）参数数组调用 Git，先 `cat-file -e` 再 `show`，失败返回 null，路径校验拒绝空串、`/` 开头、盘符、反斜杠、任意位置含 `..` 与 NUL。
  - `ts/packages/hub/src/schema.ts`：`SCHEMA_KEYWORDS` 恰为 11 个（`type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`）；`schemaProblems` 要求 `additionalProperties` 只能写 `false`、`pattern` 只能 ASCII 且不得含 `(?P`。
  - `scripts/hub/schemas/planner.json`：顶层 `type: "object"`、`additionalProperties: false`、`required: ["letter","report","state","external_facts"]`；现有 `letter`/`report`/`state`/`external_facts`（顶层数组）；尚无 `repo_navigation`。
  - `scripts/hub/schemas/contract.json`：顶层 `additionalProperties: false`、`required: ["letter","report","state"]`；现有 `contract_md`、`contract_md_file`、`gate_compat`、`surface_policy`、`public_surface`；尚无 `omit_plan_nav_ids`、`extra_navigation`。
  - `ts/packages/broker/src/adjudicator.ts`：worker 终局分支（约第 4290–4520 行）`planner` 读 `external-facts.json`（解析失败返回 `'external-facts.json is invalid JSON'`，缺失回落 `[]`）；`contractor` 读 `draft/contract.md` 与 `draft/contract-meta.json`，`allowedContractMetaKeys` 当前六键（`contract_md`、`contract_md_file`、`gate_compat`、`downstream_notes`、`surface_policy`、`public_surface`），未知键返回 `draft/contract-meta.json: unexpected property "<key>"`，空/坏/非对象分别返回 `draft/contract-meta.json is empty` / `is not valid JSON` / `must be a JSON object`；`validateAgainstRoleSchema(schemaPath, payload)` 返回非 null 时，contractor 的 schema 错误按路径前缀（`/contract_md`、`/contract_md_file`、`/gate_compat`、`/surface_policy`、`/public_surface`）前缀归因为 `draft/contract-meta.json: <err>`。
  - `ts/packages/hub/src/turn.ts` 的 `readDraftDeliverable`（约第 792–947 行）：`planner` 分支读 `external-facts.json`（解析失败静默回落 `[]`）；`contractor` 分支读 `contract-meta.json`（空/坏/非对象返回 `null`，不回退旧 `contract.json`；不存在时才读 `contract.json`），并把 `gate_compat`/`surface_policy`/`public_surface`/`downstream_notes` 拷入输出。
  - `ts/packages/hub/src/accept.ts`：`acceptContract`（第 176 行）现次序为：`contractSource` → 合同首行校验 → `gateCompatProblems` → 计算版本与路径并做已存在检查 → `normalizeIdentity` / `normalizeMarkup` → `baseMarkup = rstrip(stripGateCompat(stripDecisions(markup)))` → `deriveContractJson(baseMarkup)`（异常时留空 Map）→ `validateContractPublicSurface(hub, ts, baseMarkup, derived, output)` → `mkdirSync(parent)` 与旧稿归档 → 写盘（`baseMarkup` 后按顺序追加 `## Public surface`（若有）、`gateCompatSection`（若有）、`decisionsSection`（若有））→ `ts.set("contract", ...)` → `revalidateContract` → 仅新版本跑 `budgetProblems`。`bumpContractVersion`（第 243 行）只复制 Markdown 并替换 `- plan_version:`，随后照 `prevPublicSurface` 的方式继承 `public_surface`。
  - `ts/packages/hub/src/engine.ts`：`verifyDelivery(ts, agent, suffix, output, fields)`（第 1336 行）`suffix === "1-plan"` 只检查 report 非空与 `externalFactProblems(output)`；`afterDelivery(ts, suffix, fields, output)`（第 1417 行）`1-plan` 分支写 `external_facts` 并在有未核实项时给站主发信；`workerJob` 在第 1184–1185 行先 `invalidateAfter(ts, suffix)` 再 `await this.afterDelivery(ts, suffix, fields, output)`；`invalidateAfter(ts, "1-plan")` 清空 `signature_gaps` 与 `auto_signature_rewinds`，不清新键 `verified_plan_nav`。
  - `ts/packages/hub/src/runexec.ts`：`DYNAMIC_SECTION_RE`（第 494 行）只匹配 `Rework|Retry|Tombstone`，`dropDynamicExecSections` 只剥这三类；`startRework`（第 344 行）经 `bumpContractVersion` 或就地改 Markdown 后追加 Rework/Retry 节并调 `setContractBase`；`startRetry`（第 1010 行）经 `bumpContractVersion` 后在末尾追加 Retry 节；`startTombstoneReset`（第 544 行）经 `bumpContractVersion` 后只 `dropDynamicExecSections`、还原 Scope 并追加 Tombstone 节；`JEV_CONTEXT_CHARS = 8000`（第 1348 行）；`runJev`（第 1351 行）的 `contractMd` 现为 `codePoints(pyStrip(mdText)).slice(0, JEV_CONTEXT_CHARS).join("")`，`goal` 单独由 `mdSection(mdText, "Goal")` 取，`3j-jev` 与 `6j-jev` 共用 `contractMd`。
  - `ts/packages/hub/src/surface.ts`：`upsertPublicSurfaceSection` 是围栏感知（```/~~~）幂等替换并追加到正文末尾；其私有辅助 `MarkdownFenceState`/`nextMarkdownFenceState`/`isSafeRepoRelativePosixPath` 未导出，`navigation.ts` 可自行实现等价内部辅助，不得改 `surface.ts`。
  - `ts/packages/hub/src/constants.ts`：`ROLE_EXTRA_OUTPUT`（约第 195 行）有 `planner`/`contract`/`gate`/`audit` 四个键，逐字进提示词；`OUTPUT_SPECS` 等其它键不动。
  - `ts/packages/hub/src/prompt.ts`：`turnPrompt` 的“交差”清单按角色列出草稿文件（约第 518 行 planner 行、第 520 行 contract 行）；角色角色块由 `scripts/hub/worker.md` 渲染，`ROLE_EXTRA_OUTPUT` 在第 534 行追加。
  - `scripts/hub/worker.md`：`<!-- 角色:planner -->` 与 `<!-- 角色:contract -->` 两个角色块与交差清单；现有 T110 令牌（`surface_policy`、`public_surface`、`exact_signature`、`## Public surface`、`gate_pre_status`、`BLOCKED_SIGNATURE_GAP`、`bound_surface_ids`、`signature_gaps`、`dod_id`、`normative_quote`、`missing_aspect`）必须保留；`ROLE_EXTRA_OUTPUT` 的 planner/contract 现有文本与 T110 断言必须保留。
  - `ts/packages/hub/test/hub-it06.test.ts`（约第 542–590 行）：JEV 夹具合同为短合同 `# Contract\n\n## Goal\nGOAL_START_${"G".repeat(3200)}_GOAL_END\n`，断言 `contract_markdown` 与 `contract_goal` 含 `GOAL_END`；提取/规整后仍须满足。
  - `ts/packages/hub/test/gate-claim-triage.test.ts`、`tombstone-reset.test.ts`、`public-surface-gate.test.ts`：分别覆盖 `bumpContractVersion`/`startRework`/`startRetry`/`startTombstoneReset`、`acceptContract` 的 `## Public surface` 顺序与继承、规范哈希在追加 `## Rework` 后不变；均不使用 `repo_navigation`/`omit_plan_nav_ids`/`extra_navigation`，必须零回归。
  - 旧门禁基准：`tests/test_gate_t105_baseline.py` 断言 `extractNormativeContract` 精确输出、首次定位、防泄漏与 Git blob 安全（`DYNAMIC_SECTION_STARTS` 追加不改变其夹具输出）；`t106`/`t108` 断言 `readDraftDeliverable` 的 dispatcher 分支与墓碑/投票；`t109` 读 `positive.ts` + `accept.ts` 的令牌集合与探针协议；`t110` 断言 `contract.json`/`gate.json` 的 `required`、11 关键字、`surface_policy`/`public_surface` 形状、`worker.md` 与 `constants.ts` 令牌、`acceptContract` 真实 `derive-json`/`validate` 与 `turnPrompt` 四角色令牌；`t111` 断言 gate/audit schema、worker/constants 令牌与 `contractPaths` 读取。T112 不修改任何 `tests/**`。
  - `ts/packages/contracts/test/mutation-specs.test.ts` 只核对活跃 `ts/mutations/*.ts.json`（忽略 `*.py.json`）每条 `old` 在目标文件恰好出现 `count` 次（缺省 1）；`source-hygiene.test.ts` 禁止 `ts/packages`、`ts/mutations` 内不可见字符（BOM、NBSP、控制字符、U+2028/2029、U+FFFD 等，TAB 与行尾 CR 除外）；`schemas.test.ts` 必须全绿。
- 工具链与外部事实：规划端未声明任何仓库外事实（`external_facts: []`）；本合同不依赖未核实的第三方包事实。验证命令沿用已验收合同 `t110-public-surface-gate-g2` / `t111-gate-post-quota-dismissal-g3` 在同一仓库、同一 Bun/TypeScript 基线上的调用与输出匹配：`bun run typecheck`（cwd `ts`）、`bun test --max-concurrency 4 --timeout 30000 packages/hub/test`、`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts`、`bun test --max-concurrency 4 --timeout 30000 tests/broker`，输出匹配沿用 `(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`。合同端本回合无 `bash_exec`，未实跑；执行端必须真实运行并记录退出码与输出摘要。
- 基线检查：合同端未运行任何测试；合同检查在基线上的结果由内核在执行之前跑过（基线检查记录），执行端不必动手前再跑一遍整套测试。`G01` 在基线上应失败（`tests/test_gate_t112_baseline.py` 由门禁端稍后新增，基线还没有该文件）；`V01`–`V04` 在基线上应通过（现有仓库基线，Setup `S01` 先按 `ts/bun.lock` 链接依赖）。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/planner.json
  - scripts/hub/schemas/contract.json
  - scripts/hub/worker.md
  - ts/packages/hub/package.json
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/accept.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/broker/src/adjudicator.ts
  - ts/mutations/*.ts.json
  - ts/packages/hub/src/navigation.ts
  - ts/packages/hub/test/repo-navigation.test.ts
- allowed_new_files:
  - ts/packages/hub/src/navigation.ts
  - ts/packages/hub/test/repo-navigation.test.ts
  - ts/tests/broker/repo-navigation.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t112_*.py
  - tests/test_gate_t*.py
  - tests/conftest.py
  - scripts/hub/gate_probe.py
  - scripts/hub/coordinator.md
  - ts/package.json
  - ts/bun.lock
  - ts/packages/cli/src/embedded-assets.ts
  - ts/packages/quizs-base/src/build-identity.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/contract.ts
  - ts/packages/hub/src/surface.ts
  - ts/packages/hub/src/tombstone.ts
  - ts/packages/hub/src/gatepost.ts
  - ts/packages/dispatcher/src/contract.ts
  - desktop/**
  - dist/**
- dependency_changes: forbidden（`ts/packages/hub/package.json` 在 allowed_modified_files 中，只允许新增 `"./navigation": "./src/navigation.ts"` 一条导出映射，不得改 dependencies/devDependencies 或其它字段；`ts/package.json` 与 `ts/bun.lock` 不改）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
以下都是已定做法。未列入公开契约面（内核写入的 `## Public surface` 节，`surface_policy = FROZEN_PUBLIC_SURFACE`，共 PS-1..PS-8）的内部辅助函数、常量名与文件内部分层由执行端自由设计；已列入的导出名、参数顺序、返回形状、错误消息关键子串与渲染格式必须逐字一致。`PyDict` 在运行时是 `Map<string, PyValue>`，`PyValue` 是 `Map`/数组/字符串/布尔/`number`/`bigint`/`null` 的联合；列表是 JS `Array`。

### B0 红线与总则（逐条验收）
- **红线 1（Schema 11 关键字子集）**：只修改现有 `scripts/hub/schemas/planner.json` 与 `scripts/hub/schemas/contract.json`，不新增 Schema 文件。两份文件只使用 `SCHEMA_KEYWORDS` 的 11 个关键字；绝不使用 `oneOf`、`anyOf`、`minItems`、`maxItems`、`minimum`、`maximum`、`uniqueItems`；新增顶层字段一律可选（不加入顶层 `required`），`additionalProperties: false` 不变；`pattern` 只写 ASCII 且不含 `(?P`。
- **红线 2（包职责边界）**：`@themis/broker`（`adjudicator.ts`）只做 `draft/repo-navigation.json` 与 `draft/contract-meta.json` 的纯静态 JSON 解析、键名白名单与 Ajv 角色 Schema 校验，不得读 `state.json`、不得 `git`、不得读合同正文做原文反查或行号解算；原文唯一性、行号、`base_head` 文件读取与代码泄漏检查只在 `@themis/hub`（`navigation.ts`）。
- **红线 3（5-exec 可见性）**：代码地图不能只存在状态里。`acceptContract` 必须把只读章节 `## Repo navigation` 写进 `.agent/plans/<key>.v<N>.md` 正文，排在 `## Forbidden` 与可选 `## Public surface` 之后、`## Gate Compat` 与 `## 站主决定` 之前；`5-exec` 只读该 Markdown 即可看到自动解算的精确行号。
- **红线 4（双视图）**：`"Repo navigation"` 只能在 `normative.ts` 的 `DYNAMIC_SECTION_STARTS` 末尾追加（前五项逐字保留）；`runexec.ts` 的 `DYNAMIC_SECTION_RE` 保持只匹配 `Rework|Retry|Tombstone`，绝不追加 `Repo navigation`。结果：导航增删改不影响 `extractNormativeContract` / `normativeContractSha256`，导航文字不能作为 `normative_quote` 反查命中，而 `bumpContractVersion` / `startRework` / `startRetry` / `startTombstoneReset` 生成的下一版 Markdown 仍完整保留 `## Repo navigation`。
- **红线 5（derive-json 与 validate）**：注入 `## Repo navigation` 后的合同必须原样通过真实 `derive-json` 与 `validate`；`.agent/plans/<key>.v<N>.json` 不要求新增 `repo_navigation` 字段（`deriveContractJson` 不解析该节）。
- **红线 6（源码卫生与变异锚点同步）**：`navigation.ts` 在 `ts/packages/hub/package.json` 登记 `"./navigation": "./src/navigation.ts"`；不建 `src/index.ts` 桶文件；`ts/packages` 与 `ts/mutations` 不出现不可见字符；改动既有源码若让活跃 `ts/mutations/*.ts.json` 的 `old` 失配，按真实新原文同步 `old`，保留 `name`/`file`/变异语义（若原文出现次数变化按真实次数同步 `count`），不删减、不弱化、不新增条目，`mutation-specs.test.ts` 必须全绿。
- **历史兼容**：没有导航的旧合同（`ts` 无 `verified_plan_nav`、输出无 `omit_plan_nav_ids`/`extra_navigation`、`autoNavItems` 为空）完全走旧路径：不读基线文件、不生成 `## Repo navigation`、不在 `ts.contract` 新增 `repo_navigation` 键、不改写既有章节顺序；没有 `draft/repo-navigation.json` 的规划交差完全走旧路径；旧 `contract-meta.json` 不含两个新键时行为不变。

### B1 角色 Schema 扩展（只用 11 关键字）
- `scripts/hub/schemas/planner.json` 的 `properties` 新增可选属性 `repo_navigation`（结构逐键一致，`description` 按任务书文案）：
  - `{"type":"array","description":"…","items":{"type":"object","additionalProperties":false,"required":["nav_id","kind","file","verbatim_anchor","note"],"properties":{"nav_id":{"type":"string","pattern":"^NAV-[1-9][0-9]*$","description":"…"},"kind":{"type":"string","enum":["CALL_CHAIN_ENTRY","REUSABLE_HELPER","TYPE_OR_SCHEMA_DEF","PITFALL_OR_INVARIANT"],"description":"…"},"file":{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_./-]+$","description":"…"},"verbatim_anchor":{"type":"string","minLength":10,"maxLength":800,"description":"…"},"note":{"type":"string","minLength":4,"maxLength":240,"description":"…"}}}}`。
  - 顶层 `required` 保持 `["letter","report","state","external_facts"]` 不变；`external_facts` 仍是顶层 JSON 数组，与 `draft/repo-navigation.json`（同样是顶层 JSON 数组）互不干扰。
- `scripts/hub/schemas/contract.json` 的 `properties` 新增两项可选属性（结构逐键一致）：
  - `omit_plan_nav_ids`：`{"type":"array","description":"…","items":{"type":"string","pattern":"^NAV-[1-9][0-9]*$"}}`。
  - `extra_navigation`：`{"type":"array","description":"…","items":{"type":"object","additionalProperties":false,"required":["nav_id","kind","file","verbatim_anchor","note"],"properties":{"nav_id":{"type":"string","pattern":"^(?:NAV|EX)-[1-9][0-9]*$","description":"…"},"kind":{"type":"string","enum":["CALL_CHAIN_ENTRY","REUSABLE_HELPER","TYPE_OR_SCHEMA_DEF","PITFALL_OR_INVARIANT"],"description":"…"},"file":{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_./-]+$","description":"…"},"verbatim_anchor":{"type":"string","minLength":10,"maxLength":800,"description":"…"},"note":{"type":"string","minLength":4,"maxLength":240,"description":"…"}}}}`。
  - 顶层 `required` 保持 `["letter","report","state"]` 不变；现有 `surface_policy`/`public_surface`/`gate_compat`/`contract_md`/`contract_md_file` 的键名、`enum`、`const`、`required` 与 `pattern` 逐字不变。
- 两份 schema 的顶层 `description` 可补一句新协议说明；不得改任何既有字段。

### B2 草稿提取：Broker 与 Hub 双路径一致、畸形 fail-closed
- **Broker planner 分支（`adjudicator.ts`）**：在现有 `external-facts.json` 处理之后追加：
  - `const navRaw = readDraft('repo-navigation.json');` 当 `navRaw !== null`：若 `navRaw.trim().length === 0` 或 `parseJson(navRaw)` 抛错（非法 JSON），返回可恢复错误 `draft/repo-navigation.json is invalid JSON`；否则 `extra['repo_navigation'] = parsed`。`navRaw === null` 时不设该键（旧行为）。
  - 归因：当角色为 `planner` 且 `readDraft('repo-navigation.json') !== null`，`validateAgainstRoleSchema(schemaPath, payload)` 返回的错误含 `/repo_navigation` 时，返回 `draft/repo-navigation.json: ${err}`。
  - 合法 JSON 但非数组、条目非对象、缺字段、额外字段、错类型（如 `nav_id` 不匹配 `^NAV-[1-9][0-9]*$`）或 `file`/`verbatim_anchor`/`note` 超出 B1 的 `minLength`/`maxLength` 范围，一律由 planner 角色 Schema 当场拒收（可恢复错误，attempt 保持 RUNNING），不得静默丢弃或回落空数组。
- **Broker contractor 分支（`adjudicator.ts`）**：
  - `allowedContractMetaKeys` 增加 `'omit_plan_nav_ids'`、`'extra_navigation'`（共八键：`contract_md`、`contract_md_file`、`gate_compat`、`downstream_notes`、`surface_policy`、`public_surface`、`omit_plan_nav_ids`、`extra_navigation`）；未知键一律 `draft/contract-meta.json: unexpected property "<key>"`。
  - 复制循环把 `omit_plan_nav_ids` 与 `extra_navigation` 原样拷进 `extra`（存在即拷，含显式 `null` 或错类型，交给 `validateAgainstRoleSchema(contract.json)` 拒收）。
  - schema 错误归因条件增加 `err.includes('/omit_plan_nav_ids')` 与 `err.includes('/extra_navigation')`，命中任一即返回 `draft/contract-meta.json: ${err}`。
  - 既有空文件/坏 JSON/非对象/`downstream_notes` 非字符串及六键行为不变。
- **Hub `turn.ts` planner 分支**：生成 `out` 并写入 `external_facts` 后，检查 `readDraft("repo-navigation.json")`：
  - 文件不存在 → 不设 `repo_navigation` 键（旧行为）。
  - 文件存在（含空串或全空白、非法 JSON）→ 用 `loads` 解析；解析失败（抛错）时 `readDraftDeliverable` 必须返回 `null`（fail-closed，触发内核格式重交），不得回落 `[]`。
  - 解析成功（无论值是数组还是对象/标量）→ `out.set("repo_navigation", parsed)` 原样交给下游校验（不静默丢弃、不在 Hub 侧改写）。
- **Hub `turn.ts` contractor 分支**：在现有 `meta` 拷贝块内，对 `omit_plan_nav_ids`、`extra_navigation`：`meta.has(key)` 就 `out.set(key, meta.get(key))`（含 `null` 与错类型原样保留，交给 `acceptContract`/`resolveContractRepoNavigation` 拒收）。既有 `contract_md`/`contract_md_file`/`gate_compat`/`downstream_notes`/`surface_policy`/`public_surface` 提取与 `contract-meta.json` 畸形返回 `null`、不回退 `contract.json` 的规则完全不变。
- 双路径一致验收：对同一份合法 `draft/repo-navigation.json`/`contract-meta.json`，Broker 的 `extra` 与 Hub `readDraftDeliverable` 的新增字段取值逐键相等；对空白/非法 JSON，Broker 返回含 `draft/repo-navigation.json` 的可恢复错误，Hub 返回 `null`；对合法 JSON 但形状非法，Broker 由 Schema 拒收并归因到对应草稿文件名，Hub 原样传给下游校验并由 `validatePlanRepoNavigation`/`resolveContractRepoNavigation` 返回中文问题。
- 字段长度双路径一致：`file` 1..240、`verbatim_anchor` 10..800、`note` 4..240（按 **Unicode 码点**计数，含端点）在 Broker 路径由 B1 Schema 的 `minLength`/`maxLength` 拒收，在 Hub 路径由 B4.2/B4.3 以完全相同范围拒收；同一超短或超长值两条路径都不得放行。

### B3 `normative.ts` 动态尾节注册与唯一反查原语
- `DYNAMIC_SECTION_STARTS` 改为（前五项逐字不变，只在末尾追加一项）：
  `const DYNAMIC_SECTION_STARTS = ["Rework", "Retry", "Tombstone", "Gate Compat", "站主决定", "Repo navigation"];`
  不改 `isDynamicSectionHeading` 的判定规则，不改 `extractNormativeContract`、`normativeContractSha256`、`locateNormalizedSubstring`、`assertNoCodeLeak`、`readGitBlobText` 的既有行为（T105 门禁断言逐条保持成立）。
- 新增导出类型 `UniqueSpanMatch`（形状见 `## Public surface` PS-1）：成功为 `{ ok: true, startLine, endLine }`（1-based 闭区间）；失败为 `{ ok: false, reason, detail }`，`reason ∈ {"TOO_SHORT","NOT_FOUND","AMBIGUOUS","SPAN_TOO_LONG"}`，`detail` 为非空中文字符串。
- 新增导出函数 `locateUniqueNormalizedSpan(haystack, verbatimAnchor, minNormalizedChars = 10, maxSpanLines = 35)`：
  - 折叠语义与既有 `foldWhitespace` 一致：连续空白（含跨行、CRLF 规整）折叠为单个半角空格并去首尾空白；按 **Unicode 码点**计数判断过短（`[...foldedNeedle].length < minNormalizedChars` → `TOO_SHORT`，detail 含“过短”与所需/实际码点数）；非 BMP 字符（如 emoji 代理对）不得因 UTF-16 索引错位导致行号偏移或漏判。
  - 在折叠后的 `haystack` 中查找 `foldedNeedle`：`indexOf` 为 -1 → `NOT_FOUND`（detail 含“未找到”）；从 `firstIdx + 1` 再找仍命中 → `AMBIGUOUS`，detail 逐字为 `在目标文件中命中多处，请补充上下 1..2 行上下文使其唯一`；否则唯一。
  - 起止行号取自 anchor 去掉首尾空白后的首字符与末字符在原文中的 1-based 行号（anchor 首尾空白与结尾换行不计；跨行 anchor 从下一行非空白字符开始、在前一行非空白字符结束的例子里，起止行由首/末非空白字符所在行决定；`\r\n` 只换行一次）。
  - 若 `endLine - startLine + 1 > maxSpanLines` → `SPAN_TOO_LONG`（detail 含“超过”与“行”）。
  - 全部通过 → `{ ok: true, startLine, endLine }`。

### B4 新建 `ts/packages/hub/src/navigation.ts`（公开入口见 `## Public surface` PS-3..PS-8）
文件在 `ts/packages/hub/package.json` 的 `exports` 登记 `"./navigation": "./src/navigation.ts"`；只允许导出 PS-3..PS-8 六个函数（内部辅助函数与常量不导出）；可导入 `node:fs`、`node:path`、`@themis/base/*`、`./mailbox.ts`（仅类型 `Hub`）、`./normative.ts` 既有导出；不得建立循环运行依赖，不得修改 `surface.ts`/`contract.ts`。

#### B4.1 `readBaseSnapshotText(hub, ts, relPosixPath)`（PS-3）
- 路径安全校验（不满足返回 `null`）：非空字符串；不以 `/` 开头、不以 `/` 结尾；不匹配 `^[A-Za-z]:`；不含反斜杠 `\`；不含控制字符（码点 `< 0x20` 或 `0x7f`）；按 `/` 分段后无空段、无 `..` 段。不得改动 `readGitBlobText` 现有路径校验（保留其“任意位置含 `..` 即拒绝”等兼容行为）。
- 设 `baseHead = ts instanceof Map && typeof ts.get("base_head") === "string" ? ts.get("base_head") : ""`；`baseHead` 为空返回 `null`。
- 快路径：当 `ts.workspaces.base` 是 `Map`、其 `path` 是字符串、其 `commit` 等于 `baseHead`、且该目录存在（`existsSync`）时，直接同步读 `join(path, ...relPosixPath.split("/"))` 的 UTF-8 文本；文件不存在或读取抛错返回 `null`（不回退 Git）。
- 否则回退 `readGitBlobText(hub.repo, baseHead, relPosixPath)`。

#### B4.2 `validatePlanRepoNavigation(hub, ts, output)`（PS-4）
- 读取 `raw = output instanceof Map ? output.get("repo_navigation") : undefined`：`raw` 缺失、为 `null` 或为空数组 → 返回 `[null, []]`（100% 兼容历史用例）。
- `raw` 不是数组 → `[null, ["repo_navigation 必须是数组"]]`。
- 条数上限 20：`raw.length > 20` → 问题 `repo_navigation 最多 20 条（实际 <n> 条）`。
- 逐条校验（累计问题；单条失败继续检查其余条，最终有任何问题返回 `[null, problems]`）：
  - 字段结构与长度：条目必须是 `Map`，且 `nav_id`、`kind`、`file`、`verbatim_anchor`、`note` 都是字符串；`nav_id` 匹配 `^NAV-[1-9][0-9]*$`；`kind ∈ {CALL_CHAIN_ENTRY, REUSABLE_HELPER, TYPE_OR_SCHEMA_DEF, PITFALL_OR_INVARIANT}`；按 **Unicode 码点**计数（`[...value].length`，与 B1 Schema 的 `minLength`/`maxLength` 逐一对应，含端点）校验 `file` 1..240、`verbatim_anchor` 10..800、`note` 4..240。缺失/类型错/枚举错/编号格式错各报含下标与字段名的中文问题；长度越界逐字报 `repo_navigation[<下标>].file 长度须为 1..240 个 Unicode 码点（实际 <n> 个）`、`repo_navigation[<下标>].verbatim_anchor 长度须为 10..800 个 Unicode 码点（实际 <n> 个）`、`repo_navigation[<下标>].note 长度须为 4..240 个 Unicode 码点（实际 <n> 个）`。本项任一校验不合格时，对该条只报对应字段问题并跳过该条后续的 `nav_id` 重复登记、`file` 基线读取、`verbatim_anchor` 唯一反查与 `note` 防泄漏检查（不得用非法字段值继续检查产生额外问题）；其余条目仍继续检查。
  - `nav_id` 不得重复 → `repo_navigation 的 nav_id 重复：<nav_id>`。
  - `file`：`readBaseSnapshotText(hub, ts, file)` 返回 `null` → 问题含“基线”“不存在或不可读”与该文件名（如 `repo_navigation[<nav_id>] 的文件在基线 <base_head 前 12 位> 中不存在或不可读：<file>`）。
  - `verbatim_anchor`：`locateUniqueNormalizedSpan(blobText, anchor, 10, 35)`；`ok === false` → 问题含 nav_id、`reason` 与 `detail`（如 `repo_navigation[<nav_id>] 的 verbatim_anchor 未通过唯一反查（<reason>）：<detail>`）。
  - `note`：`assertNoCodeLeak(\`repo_navigation[<nav_id>].note\`, note, 240, 2)` 返回非 null → 该原因作为问题。
- 全部通过时返回 `[records, []]`，`records` 按输入顺序，每条 `Map` 键集合与顺序固定为：`nav_id`（字符串）、`kind`（字符串）、`file`（字符串）、`start_line`（`BigInt`，1-based）、`end_line`（`BigInt`，1-based）、`anchor_preview`（字符串）、`note`（字符串）。
- `anchor_preview` 定义（固定）：取 `verbatim_anchor` 按 LF 切分的第一行，去掉行尾单个 `\r`，再按 Unicode 码点截取前 80 个码点（不额外 trim）。

#### B4.3 `resolveContractRepoNavigation(hub, ts, contractMd, output, autoNavItems = [])`（PS-5）
- 返回 `[PyDict[], string[]]`（有问题时返回 `[[], problems]`）。
- **拦截手写章节**：对 `contractMd` 做围栏感知扫描（跟踪 ```/~~~ 围栏，围栏内标题不算）；围栏外任一行以 `## `（或 `##\t`）开头且去掉前缀与行尾空白后等于 `Repo navigation`，或以 `Repo navigation` 开头且紧跟空白/`(`/`（`/`:`/`：` → 返回问题，逐字为：`合同正文不要手写 ## Repo navigation 节（手数行号易失真）：请在 draft/contract-meta.json 中用 extra_navigation / omit_plan_nav_ids 提交原文锚点，由内核反查行号后自动生成`。
- 读取规划导航：`planRaw = ts.get("verified_plan_nav")`；缺失、`null` 或非数组按空数组处理（历史兼容）；保留其记录原样，不做二次反查。
- `omit_plan_nav_ids`：`output` 为 `Map` 且含该键时，必须是字符串数组（否则问题 `omit_plan_nav_ids 必须是数组`）；其中每个 ID 必须存在于**未过滤的** `planRaw` 的 `nav_id` 集合中，否则问题 `omit_plan_nav_ids 含不存在的规划导航编号：<id>`；校验通过后按该集合从规划导航过滤（保持原顺序）。
- `extra_navigation`：`output` 为 `Map` 且含该键时，必须是数组（否则问题 `extra_navigation 必须是数组`）；逐条按与 B4.2 相同的校验顺序与规则核验：条目必须为 `Map`，五个字段均为字符串；`nav_id` 匹配 `^(?:NAV|EX)-[1-9][0-9]*$`；`kind` 为 B4.2 的同一枚举；按 **Unicode 码点**校验 `file` 1..240、`verbatim_anchor` 10..800、`note` 4..240（与 B1 Schema 的 `minLength`/`maxLength` 逐字段一致，含端点）；缺失/类型错/枚举错/编号格式错各报含下标与字段名的中文问题，长度越界逐字报 `extra_navigation[<下标>].file 长度须为 1..240 个 Unicode 码点（实际 <n> 个）`、`extra_navigation[<下标>].verbatim_anchor 长度须为 10..800 个 Unicode 码点（实际 <n> 个）`、`extra_navigation[<下标>].note 长度须为 4..240 个 Unicode 码点（实际 <n> 个）`；任一条目结构或长度不合格时只报该条对应字段问题并跳过该条后续的 `file` 基线存在、`locateUniqueNormalizedSpan(blobText, anchor, 10, 35)` 与 `note` 防泄漏检查，其余条目继续；通过结构校验后，`file` 基线存在、唯一反查与 `assertNoCodeLeak(\`extra_navigation[<nav_id>].note\`, note, 240, 2)` 的规则与问题格式同 B4.2（`file` 问题与唯一反查问题的标签用 `extra_navigation[<nav_id>]`）；记录形状与 `anchor_preview` 规则同 B4.2。
- 合并顺序：保留的规划项（原顺序）→ `extra_navigation` 项（声明顺序）→ `autoNavItems`（顺序原样）。
- `nav_id` 冲突：`extra_navigation` 内重复、与保留规划项重复、或 `autoNavItems` 与已有项重复 → 问题 `Repo navigation 的 nav_id 重复：<id>`。
- 总数上限 30：合并（含 `autoNavItems`）后条数 `> 30` → 问题 `Repo navigation 合并后共 <n> 条，超过上限 30 条`。
- 历史缺省短路：当 `planRaw` 为空、`omit_plan_nav_ids` 缺省或为空、`extra_navigation` 缺省或为空、`autoNavItems` 为空时，除手写章节扫描外不读基线文件也不访问 `workspaces`/`base_head`，直接返回 `[[], []]`。
- 由 `acceptContract` 调用时 `autoNavItems` 传空数组（C1 缺省；C2 再传入自动禁扰锚点条目）。

#### B4.4 `renderRepoNavigationSection(baseHead, items)`（PS-6）与 `upsertRepoNavigationSection(md, section)`（PS-7）
- `renderRepoNavigationSection`：`items` 为空数组时返回空串 `""`。非空时输出严格为（LF 换行，节尾恰一个 `\n`，条目前后无多余空行）：
  ```
  ## Repo navigation

  > 以下代码定位由内核在基线 `<baseHead 前 12 个字符>` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

  - NAV-1 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/accept.ts`:L192-L215 — <note>（锚点：`<anchor_preview>`）
  ```
  即标题行、空行、说明引用块、空行、随后每条一行 `- <nav_id> [<kind>] \`<file>\`:L<start_line>-L<end_line> — <note>（锚点：\`<anchor_preview>\`）`；字段原样输出，不转义、不加额外说明行；`<baseHead 前 12 个字符>` 取 `baseHead.slice(0, 12)`。
- `upsertRepoNavigationSection(md, section)` 必须围栏感知且幂等：
  1. `section` 去首尾空白为空时原样返回 `md`。
  2. 按行扫描 `md`（跟踪 ```/~~~ 围栏）；围栏外遇到 `## Repo navigation`（判定同 B4.3：去掉 `## ` 与行尾空白后等于 `Repo navigation` 或其后紧跟空白/`(`/`（`/`:`/`：`）的标题行时，删除该节：从该标题行到下一个围栏外以 `## ` 开头的标题行（不含）或文末；其余内容保持原顺序。
  3. 对剩余文本做右去空白（`rstrip`）；若剩余非空，结果为 `剩余文本 + "\n\n" + section 去右空白`，否则为 `section 去右空白`；最后补恰好一个 `\n`。
  - 对同一 `(md, section)` 连续调用两次结果逐字节相同；`md` 中既有 `## Repo navigation` 节被替换为规范节且全篇只保留恰好一个围栏外该标题。

#### B4.5 `prepareContractForJev(rawContractMd, maxChars = 8000)`（PS-8）
- 第 1 步：`const normative = extractNormativeContract(rawContractMd);`（自动剥离 `## Repo navigation`、`## Gate Compat`、`## 站主决定`、`## Rework`、`## Retry`、`## Tombstone` 及 Identity 三行动态元数据，并去首尾空白）。
- 第 2 步：按 Unicode 码点计长（`[...normative].length`）；`<= maxChars` 时直接返回 `normative`（短合同结果与提取结果逐字节一致）。
- 第 3 步（超出时）：按行首 `^## ` 切分为章节（首个 `## ` 之前的标题/前言部分作为一个受保护节）；节标题取 `## ` 之后到行尾并去掉首尾空白；仅当标题严格等于 `Repository facts`、`Steps` 或 `Setup` 之一时该节是低优先级节（`## Steps（…）` 这类带后缀标题按高权威保护，不压缩）。
  - 设 `overage = 总码点数 - maxChars`；顺序扫描低优先级节，仅当 `overage > 0` 且该节码点数 `> 300 + 标记码点数` 时压缩该节：保留该节前 300 个码点（“该节码点数”与“前 300 个码点”均指 `## <标题>` 标题行之后至下一节或文末的内容，从第一个字符起逐码点截取，含空白与换行原样计数、不 trim），并追加标记（前后各一个 LF）：`\n...[truncated low-priority section for JEV]...\n`；`overage` 相应减少；`overage <= 0` 后停止压缩后续低优先级节。
  - 高权威章节 `Goal`、`Scope`、`Public surface`、`Behavior contract`、`Validation commands`、`Definition of done`、`Stop conditions`、`Forbidden` 以及 `Identity`/`Budget`/`Report back`/`Non-goals`/`Steps` 之外的其它节一律不主动压缩。
  - 极端兜底：全部可压缩节处理完仍超过 `maxChars` 时，把拼接结果按 Unicode 码点截断到前 `maxChars` 个码点返回。
- 验收主夹具：`Repository facts` 单节约 9000 码点，经 `prepareContractForJev(md, 8000)` 后必须总码点 `<= 8000`、`## Validation commands`/`## Definition of done`/`## Forbidden` 节完整保留、`## Repo navigation` 与 `## Rework` 不出现、`Goal`/`Scope`/`Public surface`/`Behavior contract` 未被主动压缩。

### B5 接线
- **`engine.ts`**：
  - `verifyDelivery` 的 `suffix === "1-plan"` 返回追加 `...validatePlanRepoNavigation(this.hub, ts, output)[1]`（保留 report 非空与 `externalFactProblems(output)`）。
  - `afterDelivery` 的 `suffix === "1-plan"`：在现有 `external_facts` 逻辑之后，调用 `validatePlanRepoNavigation(this.hub, ts, output)` 并把 `verifiedItems ?? []` 写入 `ts.set("verified_plan_nav", ...)`；每次成功交付都必须覆盖旧值（重新交付没有导航时写入 `[]`，不得沿用旧数组）；不改变 `external_facts` 的既有保存与未核实项发信行为。
- **`accept.ts`**：
  - `acceptContract` 在 `validateContractPublicSurface` 之后、`mkdirSync`/旧稿归档/事件写入与 `ts.set("contract", ...)` 之前调用 `const [navItems, navProblems] = resolveContractRepoNavigation(hub, ts, baseMarkup, output, [])`；`navProblems.length > 0` 时直接 `return navProblems`（此时不得创建 `.agent/plans` 目录、不得归档旧稿、不得写文件、不得改 `ts` 或账本）。
  - 写盘顺序：在 `upsertPublicSurfaceSection`（若有 `surface`）之后、`gateCompatSection` 与 `decisionsSection` 之前，当 `navItems.length > 0` 时执行 `text = upsertRepoNavigationSection(text, renderRepoNavigationSection(pyStrValue(pyItem(ts, "base_head")), navItems))`；`navItems` 为空时不生成该节（旧合同输出保持不变）。
  - `contractEntry`（写入 `ts.set("contract", ...)` 的记录）：仅当 `navItems.length > 0` 时 `contractEntry.set("repo_navigation", navItems)`（为空时不新增该键，保持旧状态形状）；`public_surface` 处理不变。
  - `bumpContractVersion`：除既有 `public_surface` 外，若上一版合同记录含 `repo_navigation`（数组），原样复制到新版合同记录；Markdown 复制与 `- plan_version:` 替换不变（导航节自然保留在复制文本中）。
- **`runexec.ts`**：`runJev` 中把 `contractMd = codePoints(pyStrip(mdText)).slice(0, JEV_CONTEXT_CHARS).join("")` 替换为 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`；`goal`、`contract` JSON、`definition_of_done`、`diff_summary` 与 `3j-jev`/`6j-jev` 其余上下文逻辑不变；`DYNAMIC_SECTION_RE` 与 `dropDynamicExecSections` 不变；`startRework`/`startRetry`/`startTombstoneReset` 既有行为不变（因 `DYNAMIC_SECTION_RE` 不含 `Repo navigation`，下一版 Markdown 自动保留该节）。

### B6 双视图与升版不变式（验收语义）
- 同一合同在“无 `## Repo navigation`”“含 `## Repo navigation`”“修改 `## Repo navigation` 的文字或行号”三种形态下，`extractNormativeContract` 输出逐字节相同、`normativeContractSha256` 相同。
- 用 `## Repo navigation` 里的文字作为 `needle` 调用 `locateNormalizedSubstring(extractNormativeContract(md), needle)` 必须返回 `matched: false`（`matched: false, startLine: null, endLine: null`）；`locateUniqueNormalizedSpan(extractNormativeContract(md), anchor, ...)` 亦不得命中导航节文字。
- 经 `bumpContractVersion`、`startRework`（含 `bumpContractVersion` 与就地改版）、`startRetry`、`startTombstoneReset` 生成的 `.v(N+1).md` 中 `## Repo navigation` 节内容完整保留（标题与条目仍在）；`normativeContractSha256` 在这些升版前后保持一致（未改规范条款时）。

### B7 提示词与运行时文案（只追加，保留既有令牌）
- `scripts/hub/worker.md`：
  - `<!-- 角色:planner -->` 块内追加一条，必须含令牌：`draft/repo-navigation.json`、`1..15`、`1..35`、`verbatim_anchor`、`NAV-1`、`手数行号`、`## Repo navigation`、`5-exec`；语义为：探明关键调用链入口、可复用辅助函数、类型定义与历史陷阱后，可将 1..15 条核心代码锚点写入 `draft/repo-navigation.json`（顶层 JSON 数组，每项含 `nav_id`、`kind`、`file`、`verbatim_anchor`、`note`）；只抄目标文件内唯一命中的 1..35 行原文，严禁手数行号，严禁在 `note` 写伪代码；内核校验唯一命中并自动解算行号，直通合同只读的 `## Repo navigation` 节喂给 `5-exec`。
  - `<!-- 角色:contract -->` 块内追加一条，必须含令牌：`## Repo navigation`、`omit_plan_nav_ids`、`extra_navigation`、`draft/contract-meta.json`、`1-plan`、`EX-1`；语义为：不要在 `contract.md` 正文中手写 `## Repo navigation`；内核自动继承 `1-plan` 核实过的代码地图并生成只读节；如需剔除超范围规划锚点或补充新锚点，在 `draft/contract-meta.json` 中填写 `omit_plan_nav_ids`（如 `["NAV-2"]`）与 `extra_navigation`（如 `EX-1`），同样只给 `verbatim_anchor`、严禁手数行号，由内核反查行号后合入。
  - 不得删改两个角色块与其它角色的既有文字；T110 要求的全部令牌保持逐字存在。
- `ts/packages/hub/src/constants.ts` 的 `ROLE_EXTRA_OUTPUT`：
  - `planner` 字符串在保留现有文字的前提下追加说明，含令牌 `draft/repo-navigation.json`、`verbatim_anchor`、`1..15`、`1..35`、`## Repo navigation`、`手数行号`。
  - `contract` 字符串在保留现有文字的前提下追加说明，含令牌 `omit_plan_nav_ids`、`extra_navigation`、`## Repo navigation`、`手数行号`（仍保留 `contract.md`、`gate_compat`、`downstream_notes`、`surface_policy`、`public_surface` 与 `contract-meta.json` 原文）。
  - `OUTPUT_SPECS` 与其它键不动；`tests/test_gate_t110_baseline.py` 从 `constants.ts` 抽取 `coordinator:` 字符串的既有断言不受影响。
- `ts/packages/hub/src/prompt.ts`：`turnPrompt` 的“交差”清单中，planner 行补可选 `draft/repo-navigation.json`；contract 行在 `contract-meta.json` 说明中补 `omit_plan_nav_ids`、`extra_navigation`；其余行与 `contractParts`/`gateParts`/`auditParts`/`coordinatorParts` 既有令牌不改。运行时 `turnPrompt` 对 planner（`-1-plan`）与 contractor（`-2-contract`）必须分别包含 `draft/repo-navigation.json` 与 `omit_plan_nav_ids`/`extra_navigation`。

### B8 新增测试（属于交付物）
- 新增 `ts/packages/hub/test/repo-navigation.test.ts`，至少覆盖（用临时 git 仓库 + 真实 `Hub`/`Engine`/`REAL_DEPS`/真实 `derive-json`/`validate`，不把业务逻辑抄进测试、不用影子实现替代）：
  1. `locateUniqueNormalizedSpan`：跨行空白/CRLF 精确定位 1-based `[startLine,endLine]`（含 anchor 从下一行非空白字符开始、在前一行非空白字符结束的例子）；`NOT_FOUND`、命中 2 处及以上 `AMBIGUOUS`（detail 含目标逐字文案）、`TOO_SHORT`（< 10 码点）、`SPAN_TOO_LONG`（> 35 行）各返回对应 `reason` 与非空中文 `detail`；非 BMP 字符（emoji 代理对）不错位；既有 `locateNormalizedSubstring` 行为不变。`note` 含代码围栏、unified diff 行或超 2 行/240 码点被 `assertNoCodeLeak` 拦截。
  2. `1-plan → 2-contract` 合并落盘与 `derive-json`/`validate`：`1-plan` 提交 `NAV-1`、`NAV-2` 经真实核验后 `ts.verified_plan_nav` 含两条标准记录（含 `BigInt` 行号与 `anchor_preview`）；`2-contract` 提交 `omit_plan_nav_ids: ["NAV-2"]` 与 `extra_navigation: [EX-1]` 经 `acceptContract(..., REAL_DEPS)` 返回 `[]`，`.v1.md` 中 `## Repo navigation` 恰一处、位于 `## Forbidden` 与可选 `## Public surface` 之后、`## 门禁推代对照`/`## 站主决定` 之前，含 `NAV-1` 与 `EX-1`、不含 `NAV-2`，行号与 `renderRepoNavigationSection` 输出逐字一致；真实 `derive-json`/`validate` 退出 0。拒绝面：合同正文手写该标题（围栏内示例不算）被拒且消息含逐字文案；`omit_plan_nav_ids` 引用不存在的 `NAV-99` 被拒；`extra_navigation` 与保留项同 ID 被拒；合并（含 `autoNavItems`）超过 30 条被拒；`1-plan` 超过 20 条或 `nav_id` 重复被拒；无导航的旧合同被接受且不生成该节、`ts.contract` 无 `repo_navigation` 键、`workspaces`/`base_head` 缺失时短路不报错。字段长度边界：`validatePlanRepoNavigation` 与 `resolveContractRepoNavigation` 对 `file`（0/1、240/241）、`verbatim_anchor`（9/10、800/801）、`note`（3/4、240/241）按 Unicode 码点校验，越界返回含字段名、范围与实际码点数的逐字问题且不对该条产生额外误报，恰好处于上下界的合法值不被长度校验拒收（接受侧用真实存在的合法路径与文本构造）；同一超短/超长字段在 Broker 由 Schema 拒收、在 Hub 返回长度问题。
  3. 双视图不变式：同一合同增删改 `## Repo navigation` 后 `extractNormativeContract` 与 `normativeContractSha256` 逐字节一致；导航节文字不能作为规范原文引用命中；经 `bumpContractVersion`、`startRework`/`startRetry`（`dropDynamicExecSections`）与 `startTombstoneReset` 生成 `.v2.md` 后该节完整保留；`ts.contract.repo_navigation` 随 `bumpContractVersion` 继承。
  4. `prepareContractForJev` 与 `runJev`：含 `## Repo navigation` 与 `## Rework`、`Repository facts` 单节约 9000 码点的长合同经 `prepareContractForJev(md, 8000)` 后：两节被剥离、总码点 `<= 8000`、`## Validation commands`/`## Definition of done`/`## Forbidden` 完整保留、`Goal`/`Scope`/`Public surface`/`Behavior contract` 未被主动压缩、低优先级节正文保留前 300 个码点（含标题后的换行，不 trim）并带指定标记；短合同直接返回提取结果；极端兜底按码点截断到上限。`runJev`（或 `3j-jev` 夹具）`contract_markdown` 为净化结果，`contract_goal` 仍取原始 Goal，`hub-it06.test.ts` 既有 `GOAL_END` 断言通过。
  5. Hub/Broker 双路径：本仓库实现里 `draft/repo-navigation.json` 缺失/合法/空/坏 JSON 下 `readDraftDeliverable("planner", ...)` 的行为；`contract-meta.json` 含 `omit_plan_nav_ids`/`extra_navigation` 时被提取，畸形 `contract-meta.json` 返回 `null`；`acceptContract` 在导航解析失败时不创建 `.agent/plans` 目录、不归档旧稿、不改 `ts`/账本；并对 `file`/`verbatim_anchor`/`note` 的码点长度上下界做 Broker Schema 与 Hub `validatePlanRepoNavigation`/`resolveContractRepoNavigation` 的双路径一致断言。
- 新增 `ts/tests/broker/repo-navigation.test.ts`，用真实 `ControlDb` + `BrokerAdjudicator` + `issueLaunchTicket` + `worker.tool mail_send`（可复用 `contract-surface-schema.test.ts` 夹具模式）覆盖：
  - planner：合法 `draft/repo-navigation.json` 数组经 Schema 进入 `extra` 且 envelope `ok`/attempt `FINALIZED`；空文件、非法 JSON → `VALIDATION_REJECTED` 且消息含 `draft/repo-navigation.json`；合法 JSON 但非数组/条目非对象/缺字段/多余字段/`nav_id` 非 `NAV-N`/`file`、`verbatim_anchor`、`note` 超长或过短 → `VALIDATION_REJECTED` 且消息含 `draft/repo-navigation.json`；缺失该文件时旧路径成功；Broker 不读 state、不起 Git（可用临时目录无 `.git`/`state.json` 仍可完成静态校验来佐证）。
  - contractor：`contract-meta.json` 含 `omit_plan_nav_ids`/`extra_navigation`（合法与非法形状各若干）→ 合法 `ok`/`FINALIZED`，非法 `VALIDATION_REJECTED` 且消息以 `draft/contract-meta.json` 归因；其余六键与既有未知键/畸形行为不变。
- 既有测试纪律：不得修改、删除、跳过或放宽 `ts/packages/hub/test` 与 `ts/tests/broker` 既有用例断言；不得把业务逻辑复制进测试或用硬编码特判绕过。

## Steps
1. 只读预检：逐项核对 Repository facts 列出的文件、符号、行号与现有行为（`normative.ts`、`schema.ts`、`accept.ts`、`engine.ts`、`runexec.ts`、`turn.ts`、`surface.ts`、`adjudicator.ts`、`constants.ts`、`prompt.ts`、`scripts/hub/worker.md`、两份角色 schema、`ts/packages/hub/package.json`、`hub-it06.test.ts`/`public-surface-gate.test.ts`）；发现与合同不符立即停止并在报告里写清文件与行号。
2. 按 B1 修改 `scripts/hub/schemas/planner.json` 与 `scripts/hub/schemas/contract.json`：只加列出的可选属性，保持 11 关键字子集、顶层 `required` 与 `additionalProperties: false` 不变。
3. 按 B3 修改 `ts/packages/hub/src/normative.ts`：`DYNAMIC_SECTION_STARTS` 末尾追加 `"Repo navigation"`（前五项逐字保留）；新增导出 `UniqueSpanMatch` 与 `locateUniqueNormalizedSpan`；不改既有函数行为。
4. 按 B4 新建 `ts/packages/hub/src/navigation.ts` 实现 PS-3..PS-8 六个公开函数（内部辅助不导出，B4.2/B4.3 按 Unicode 码点校验字段长度与 B1 一致）；在 `ts/packages/hub/package.json` 的 `exports` 只加 `"./navigation": "./src/navigation.ts"`；在 `ts` 下执行 `bun install --frozen-lockfile` 刷新安装戳并确认 `git status` 只有预期文件变化。
5. 按 B5 接线 `ts/packages/hub/src/engine.ts`（1-plan 核验与 `verified_plan_nav` 覆盖）、`ts/packages/hub/src/accept.ts`（写盘前解析、章节插入与 `contract.repo_navigation`、`bumpContractVersion` 继承）、`ts/packages/hub/src/runexec.ts`（`runJev` 换用 `prepareContractForJev`，`DYNAMIC_SECTION_RE` 不动）。
6. 按 B2 修改 `ts/packages/hub/src/turn.ts` 与 `ts/packages/broker/src/adjudicator.ts`：planner 的 `repo-navigation.json` 提取与 fail-closed；contractor 的 `omit_plan_nav_ids`/`extra_navigation` 白名单、复制与错误归因；Broker 保持纯静态。
7. 按 B7 同步 `scripts/hub/worker.md`、`ts/packages/hub/src/constants.ts`（`ROLE_EXTRA_OUTPUT.planner`/`contract` 追加）与 `ts/packages/hub/src/prompt.ts`（交差清单两行），保留全部既有令牌与文字。
8. 按 B8 新增 `ts/packages/hub/test/repo-navigation.test.ts` 与 `ts/tests/broker/repo-navigation.test.ts`，覆盖 B8 列出的正反例与双视图/回归面。
9. 按真实改动核对 `ts/mutations/*.ts.json`：只把因本片修改而失配的 `old` 同步为真实新原文（出现次数变化时同步 `count`），保持 `name`/`file`/语义，不删减、不弱化、不新增条目；确保 `mutation-specs.test.ts` 全绿。
10. 运行 Validation commands（G01、V01–V04），记录每条命令、退出码与输出摘要；核对 `git diff` 只在 Scope 内、无依赖/锁文件/自动生成文件/`dist/`/旧门禁改动、无不可见字符与未跟踪临时文件。
11. 写执行报告与 state：逐项说明 D01–D10 的证据；没有内容的字段写空数组或“无”；遇到合同未定义且必须由站主或协调人拍板的行为，停止并在报告与信件中写明。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t112_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V04（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`

## Definition of done
- D01：红线 1：`planner.json` 只新增可选 `repo_navigation`（顶层 `required` 仍为 `["letter","report","state","external_facts"]`），`contract.json` 只新增可选 `omit_plan_nav_ids`/`extra_navigation`（顶层 `required` 仍为 `["letter","report","state"]`）；两份 schema 仍只用 11 关键字、`additionalProperties: false`、ASCII `pattern`、无 `oneOf`/`anyOf`/`minItems`/`maxItems`/`minimum`/`maximum`、无新增 Schema 文件；证据：G01、V03、V04；目的：旧快照与跨阶段复用零破坏，内核能复核新节点。
- D02：红线 2：Broker `adjudicator.ts` 在 planner 与 contractor 两角色上扩展 `draft/repo-navigation.json` 与 `draft/contract-meta.json` 的纯静态解析、键名白名单与 Schema 校验（空白/非法 JSON/非数组/缺字段/多余字段/错类型当场可恢复拒收并归因到对应草稿文件名），不读 state、不起 Git；Hub `turn.ts` 对同一草稿提取一致字段且 `repo-navigation.json` 解析失败返回 `null`；`file`/`verbatim_anchor`/`note` 的长度边界在 Broker Schema 与 Hub B4.2/B4.3 两边按同一 Unicode 码点范围拒收；证据：G01、V02、V04；目的：两条交差路径不漂移且在交差瞬间暴露字段错误。
- D03：`normative.ts` 的 `DYNAMIC_SECTION_STARTS` 仅末尾追加 `"Repo navigation"`（前五项逐字保留）；`UniqueSpanMatch` 与 `locateUniqueNormalizedSpan` 按 B3 以 Unicode 码点计长、空白折叠、返回 1-based 行号，`TOO_SHORT`/`NOT_FOUND`/`AMBIGUOUS`（逐字 detail）/`SPAN_TOO_LONG` 可区分，跨行/CRLF/非 BMP 不错位；既有 `extractNormativeContract`/`normativeContractSha256`/`locateNormalizedSubstring`/`assertNoCodeLeak`/`readGitBlobText` 行为不变；证据：G01、V02；目的：防幻觉、防多处误定位且不破坏 T105 取证语义。
- D04：`navigation.ts` 的 `readBaseSnapshotText` 按 B4.1 做路径安全校验并优先在锁定基线 worktree 同步读取、否则回退 `readGitBlobText`；`validatePlanRepoNavigation` 按 B4.2 做 20 条上限、字段结构校验与按 Unicode 码点的长度校验（`file` 1..240、`verbatim_anchor` 10..800、`note` 4..240，与 B1 一致，越界逐字报长度问题并跳过该条后续检查）、ID 去重、基线文件存在、唯一反查、`note` 防代码泄漏、标准记录（`BigInt` 行号、`anchor_preview` 首行 80 码点）；`engine.ts` 的 1-plan `verifyDelivery` 合并问题、`afterDelivery` 每次成功交付覆盖 `verified_plan_nav`（无导航写 `[]`）；无导航时返回 `[null, []]` 且不访问基线；证据：G01、V02；目的：规划锚点在交付瞬间被真实校验，失败可在同一会话重交。
- D05：`resolveContractRepoNavigation` 按 B4.3 拦截围栏外手写章节（逐字消息）、对照未过滤 `verified_plan_nav` 校验 `omit_plan_nav_ids`、`extra_navigation` 按与 B4.2 相同的字段/码点长度/基线存在/唯一反查/防泄漏规则核验并防冲突、合并顺序与总上限 30（含 `autoNavItems`）、历史缺省短路；`renderRepoNavigationSection`/`upsertRepoNavigationSection` 按 B4.4 逐字渲染、围栏感知且幂等；`acceptContract` 在写盘/归档/改状态之前完成解析（失败无半成品），章节排在 `## Public surface` 之后、`## 门禁推代对照`/`## 站主决定` 之前，空条目不生成章节，`ts.contract.repo_navigation` 仅非空时写入且被 `bumpContractVersion` 继承；证据：G01、V02；目的：执行端从合同直接拿到精确代码地图，合同端可无损增删且不半途改状态。
- D06：双视图不变式：`## Repo navigation` 增删改后 `extractNormativeContract` 与 `normativeContractSha256` 逐字节一致，导航文字不能作为规范原文引用命中（`locateNormalizedSubstring` 返回未匹配）；`runexec.ts` 的 `DYNAMIC_SECTION_RE` 仍只剥 `Rework|Retry|Tombstone`；`bumpContractVersion`/`startRework`/`startRetry`/`startTombstoneReset` 生成的下一版 Markdown 保留该节且规范哈希不变；证据：G01、V02；目的：哈希剥离与返工保留同时成立且不被回归。
- D07：`prepareContractForJev` 按 B4.5 先 `extractNormativeContract` 剥离动态节与代码地图，按 Unicode 码点计长，短合同直返，超长时只把 `Repository facts`/`Steps`/`Setup` 压缩为节正文前 300 个码点（含换行、不 trim）加指定标记并顺序停止，高权威章节完整保护，极端情况按码点兜底截断；`runJev` 的 `contractMd` 改由 `prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 取得且 `goal`/JSON scope/DoD/diff 上下文不变；9000 码点 `Repository facts` 夹具下总码点 `<= 8000` 且 `Validation commands`/`Definition of done`/`Forbidden` 完整；`hub-it06.test.ts` 的 `GOAL_END` 断言通过；证据：G01、V02；目的：JEV 不再被动态尾节或硬截断误导，验收与禁区不再腰斩。
- D08：`scripts/hub/worker.md` 两个角色块、`constants.ts` 的 `ROLE_EXTRA_OUTPUT.planner`/`contract` 与 `prompt.ts` 交差清单按 B7 只改/追加且含全部必需令牌；T106/T108/T109/T110 既有 worker.md/constants.ts/turnPrompt 断言与 `turn-policy.test.ts` 零回归；证据：G01、V02、V04；目的：规划端与合同端实际按新协议交差，界面文字与运行时提示词不矛盾。
- D09：新增测试覆盖 B8：`ts/packages/hub/test/repo-navigation.test.ts` 与 `ts/tests/broker/repo-navigation.test.ts` 用真实 `Engine`/`acceptContract`/`derive-json`/`validate`/`ControlDb`/`BrokerAdjudicator` 覆盖唯一反查、字段长度边界、合并落盘、拒绝面、双视图与升版保留、JEV 净化与优先级压缩、Broker/Hub fail-closed 双路径；`ts/packages/hub/package.json` 仅新增 `./navigation` 导出；`ts/mutations/*.ts.json` 失配锚点按真实新原文同步；`V01`–`V04` 退出码全部为 0；证据：G01、V01、V02、V03、V04；目的：新协议由真实调用与自然后果锁住，不靠纯函数或影子实现。
- D10：兼容与范围：无导航旧合同与旧草稿完全走旧路径，`ts.contract` 不新增 `repo_navigation`、Markdown 输出与既有章节顺序不变；未修改任何 `tests/**`、`desktop/**`、`dist/**`、`ts/package.json`、`ts/bun.lock`、`embedded-assets.ts`、`build-identity.ts`、`schema.ts`、`contract.ts`、`surface.ts`、`dispatcher/src/contract.ts`；无删除、跳过、放宽或弱化既有测试；`source-hygiene.test.ts` 与 `mutation-specs.test.ts` 全绿；所有改动落在 Scope 允许集合内且无未跟踪临时文件；证据：G01、V01、V02、V03、V04、scope、review；目的：扩展类任务零回归且不越界。

## Stop conditions
- 基线、接口、符号或行为与 Repository facts 不符（含 `normative.ts`/`accept.ts`/`engine.ts`/`runexec.ts`/`turn.ts`/`adjudicator.ts`/`surface.ts`/两份角色 schema/`worker.md`/`constants.ts`/`prompt.ts` 现状）。
- 必须修改允许范围之外的文件（如 `tests/**`、`schema.ts`、`surface.ts`、`contract.ts`、`dispatcher/src/contract.ts`、`embedded-assets.ts`、锁文件）才能继续。
- 真实 `derive-json` 或 `validate` 拒绝注入 `## Repo navigation` 后的合同，而修复只能落在禁止修改的文件内。
- 必须新增或升级依赖、访问凭据、远程写入或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为；达到单轮时限。

## Budget
- max_attempts_total: 10（按 task-id 汇总，包括返工版本；调度器跨版本累计，已用掉 0 次、0 秒）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：只读预检 5 分钟、核心实现与接线 18 分钟、测试与必要检查 13 分钟、最终报告与收尾 4 分钟；总计不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D10，列出自检命令（G01、V01–V04）与真实退出码/输出摘要、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；没有内容的字段写空数组或“无”。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有 `test_*.py`、`tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 既有用例断言或 `ts/tests/broker` 既有用例断言。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [TYPE_SHAPE] `ts/packages/hub/src/normative.ts`：`export type UniqueSpanMatch
{ readonly ok: true, readonly startLine: number, readonly endLine: number } | { readonly ok: false, readonly reason: "TOO_SHORT" | "NOT_FOUND" | "AMBIGUOUS" | "SPAN_TOO_LONG", readonly detail: string }`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/normative.ts`：`export function locateUniqueNormalizedSpan(haystack: string, verbatimAnchor: string, minNormalizedChars?: number, maxSpanLines?: number): UniqueSpanMatch`
- PS-3 [EXPORT_SYMBOL] `ts/packages/hub/src/navigation.ts`：`export function readBaseSnapshotText(hub: Hub, ts: PyDict, relPosixPath: string): string | null`
- PS-4 [EXPORT_SYMBOL] `ts/packages/hub/src/navigation.ts`：`export function validatePlanRepoNavigation(hub: Hub, ts: PyDict, output: PyValue): [PyDict[] | null, string[]]`
- PS-5 [EXPORT_SYMBOL] `ts/packages/hub/src/navigation.ts`：`export function resolveContractRepoNavigation(hub: Hub, ts: PyDict, contractMd: string, output: PyValue, autoNavItems?: readonly PyDict[]): [PyDict[], string[]]`
- PS-6 [EXPORT_SYMBOL] `ts/packages/hub/src/navigation.ts`：`export function renderRepoNavigationSection(baseHead: string, items: readonly PyDict[]): string`
- PS-7 [EXPORT_SYMBOL] `ts/packages/hub/src/navigation.ts`：`export function upsertRepoNavigationSection(md: string, section: string): string`
- PS-8 [EXPORT_SYMBOL] `ts/packages/hub/src/navigation.ts`：`export function prepareContractForJev(rawContractMd: string, maxChars?: number): string`

## Rework（返工第 1 轮，内核追加）

- 基线 `08a4c8442a34430bdacc890524ffca80bd73117b` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

        def test_static_dual_views_and_role_protocol():
            """D03/D06/D07/D08：动态双视图、runJev 净化与角色提示词接线。"""
            normative = read_rel(NORMATIVE)
            dynamic = re.search(r"DYNAMIC_SECTION_STARTS\s*=\s*\[(.*?)\];", normative, re.S)
            assert dynamic, "normative.ts 缺少动态节注册"
            starts = re.findall(r'"([^"]+)"|\'([^\']+)\'', dynamic.group(1))
            values = [a or b for a, b in starts]
            assert values[:5] == ["Rework", "Retry", "Tombstone", "Gate Compat", "站主决定"]
            assert values[-1] == "Repo navigation"
            runexec = read_rel(RUNEXEC)
            match = re.search(r"DYNAMIC_SECTION_RE\s*=.*?Rework\|Retry\|Tombstone", runexec, re.S)
            assert match, "runexec 动态节正则必须继续只剥 Rework/Retry/Tombstone"
            assert "contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)" in runexec
            package = json.loads(read_rel("ts/packages/hub/package.json"))
            assert package["exports"].get("./navigation") == "./src/navigation.ts"
            worker = read_rel("scripts/hub/worker.md")
            planner = worker.split("<!-- 角色:planner -->", 1)[1].split("<!-- /角色 -->", 1)[0]
            contractor = worker.split("<!-- 角色:contract -->", 1)[1].split("<!-- /角色 -->", 1)[0]
            for token in ("draft/repo-navigation.json", "1..15", "1..35", "verbatim_anchor", "NAV-1", "手数行号", "## Repo navigation", "5-exec"):
    >           assert token in planner, token
    E           AssertionError: draft/repo-navigation.json
    E           assert 'draft/repo-navigation.json' in '\n**`planner-opus`（规划端）**\n- 只读探查代码库与历史记录，把站主的任务拆成概要步骤，写进 report。\n- 概要步骤包括：目标、非目标、约束、待合同端核实的假设、1–12 个步骤（每步写意图、大致范围、验...- 核实不了的写“未核实”：内核会请站主核实，核实之前合同端开不了工；\n  - 设计稿、交接文档里关于第三方产物的说法是设计意图，不是核实过的事实（T002 的字体包就没有交接文档说的 woff2）。\n- 不派遣，不改任何文件。\n'
    
    tests\test_gate_t112_baseline.py:395: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_prepare_contract_for_jev - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"## Validation commands"}
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_read_draft_deliverable_navigation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n+   Map(5) {\n+     'file' => 'pkg/base.ts',\n+     'kind' => 'CALL_CHAIN_ENTRY',\n+     'nav_id' => 'NAV-1',\n+     'note' => 'note text',\n+     'verbatim_anchor' => 'unique anchor here'\n-   {\n-     file: 'pkg/base.ts',\n-     kind: 'CALL_CHAIN_ENTRY',\n-     nav_id: 'NAV-1',\n-     note: 'note text',\n-     verbatim_anchor: 'unique anchor here'\n    }\n  ]\n"}
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_resolve_render_and_upsert_navigation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ []\n- [\n-   'omit_plan_nav_ids 必须是数组'\n- ]\n"}
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_read_base_and_validate_plan_navigation - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"repeatedAnchor is not defined"}
    FAILED tests/test_gate_t112_baseline.py::test_static_role_schemas_extend_navigation_protocol - json.decoder.JSONDecodeError: Expecting ',' delimiter: line 15 column 71 (char 873)
    FAILED tests/test_gate_t112_baseline.py::test_static_dual_views_and_role_protocol - AssertionError: draft/repo-navigation.json
    assert 'draft/repo-navigation.json' in '\n**`planner-opus`（规划端）**\n- 只读探查代码库与历史记录，把站主的任务拆成概要步骤，写进 report。\n- 概要步骤包括：目标、非目标、约束、待合同端核实的假设、1–12 个步骤（每步写意图、大致范围、验...- 核实不了的写“未核实”：内核会请站主核实，核实之前合同端开不了工；\n  - 设计稿、交接文档里关于第三方产物的说法是设计意图，不是核实过的事实（T002 的字体包就没有交接文档说的 woff2）。\n- 不派遣，不改任何文件。\n'
    6 failed, 2 passed in 4.74s

- V01：退出码 2 ≠ 期望 0

      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(181,30): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(182,29): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(183,29): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(184,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(185,29): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(270,66): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(278,76): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(288,75): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(294,32): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(295,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(296,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(297,33): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(298,31): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(317,30): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(341,30): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(342,29): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(343,29): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(346,29): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(347,38): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/navigation.ts(427,9): error TS2532: Object is possibly 'undefined'.

- V02：退出码 1 ≠ 期望 0; 输出未匹配 (?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [1024.07ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [3810.49ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [33.49ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.36ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.27ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [7.46ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [55.99ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [8.42ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [399.59ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [419.17ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [427.06ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [333.83ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [10.51ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [749.06ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [333.13ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [830.08ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [1296.48ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [730.02ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [60.71ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [9.57ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [19.12ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [7.11ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [6.79ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.21ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [81.61ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [363.24ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [324.66ms]
    
    2 tests failed:
    (fail) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5689.93ms]
    (fail) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [451.67ms]
    
     208 pass
     2 fail
     1911 expect() calls
    Ran 210 tests across 11 files. [148.65s]

- 另有 2 条检查没过，日志从略。

## Rework（返工第 2 轮，内核追加）

- 基线 `a7dc0c660b5c521b690a043ff380c2bea499959c` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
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
                raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
        
    >       raise GateProbeShortCircuitError(
                f"{TAG_SHORT_CIRCUIT} run_bun_probe 短路（entered={entered}, kind={kind}, err={err_name}/{err_code}, rc={rc}）: {tail}"
            )
    E       gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    E       __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"repeatedAnchor is not defined"}
    
    scripts\hub\gate_probe.py:632: GateProbeShortCircuitError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_prepare_contract_for_jev - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"## Validation commands"}
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_read_draft_deliverable_navigation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n+   Map(5) {\n+     'file' => 'pkg/base.ts',\n+     'kind' => 'CALL_CHAIN_ENTRY',\n+     'nav_id' => 'NAV-1',\n+     'note' => 'note text',\n+     'verbatim_anchor' => 'unique anchor here'\n-   {\n-     file: 'pkg/base.ts',\n-     kind: 'CALL_CHAIN_ENTRY',\n-     nav_id: 'NAV-1',\n-     note: 'note text',\n-     verbatim_anchor: 'unique anchor here'\n    }\n  ]\n"}
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_resolve_render_and_upsert_navigation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ []\n- [\n-   'omit_plan_nav_ids 必须是数组'\n- ]\n"}
    FAILED tests/test_gate_t112_baseline.py::test_dynamic_read_base_and_validate_plan_navigation - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"repeatedAnchor is not defined"}
    4 failed, 4 passed in 5.34s

- V01：退出码 2 ≠ 期望 0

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
    packages/hub/test/repo-navigation.test.ts(498,75): error TS2345: Argument of type '{ runPd: () => Promise<(string | number)[]>; contractRequirements: () => Promise<never[]>; budgetProblems: () => Promise<never[]>; revalidateContract: () => Promise<never[]>; }' is not assignable to parameter of type 'ContractDeps'.
      Type '{ runPd: () => Promise<(string | number)[]>; contractRequirements: () => Promise<never[]>; budgetProblems: () => Promise<never[]>; revalidateContract: () => Promise<never[]>; }' is missing the following properties from type 'ContractDeps': heavyWaitSeconds, landTrySeconds, pidAlive, regressionCheckIds
    packages/hub/test/repo-navigation.test.ts(508,23): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, Map<string, string>])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, Map<string, string>], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, Map<string, string>]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, Map<string, string>]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, Map<string, string>]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, Map<string, string>]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'Map<string, string>' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type 'Map<string, string>' is not assignable to type 'string'.
    packages/hub/test/repo-navigation.test.ts(512,26): error TS2769: No overload matches this call.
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
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type 'bigint' is not assignable to type 'string'.
    packages/hub/test/repo-navigation.test.ts(515,83): error TS2345: Argument of type '{ runPd: () => Promise<(string | number)[]>; contractRequirements: () => Promise<never[]>; budgetProblems: () => Promise<never[]>; revalidateContract: () => Promise<never[]>; }' is not assignable to parameter of type 'ContractDeps'.
      Type '{ runPd: () => Promise<(string | number)[]>; contractRequirements: () => Promise<never[]>; budgetProblems: () => Promise<never[]>; revalidateContract: () => Promise<never[]>; }' is missing the following properties from type 'ContractDeps': heavyWaitSeconds, landTrySeconds, pidAlive, regressionCheckIds

- V02：退出码 1 ≠ 期望 0; 输出未匹配 (?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [798.18ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [2750.20ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [8.18ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.15ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.15ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [4.15ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [30.92ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [5.34ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [260.77ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [279.62ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [292.88ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [224.16ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [12.11ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [316.01ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [231.56ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [571.14ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [834.54ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [462.53ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [46.00ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [5.95ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [4.12ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [4.24ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [4.04ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.04ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [62.48ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [225.05ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [236.47ms]
    
    2 tests failed:
    (fail) T112 C1: Repo navigation > resolveContractRepoNavigation > rejects non-array omit_plan_nav_ids [447.05ms]
    (fail) T112 C1: Repo navigation > prepareContractForJev > strips dynamic sections and compresses low-priority sections [474.39ms]
    
     248 pass
     2 fail
     2069 expect() calls
    Ran 250 tests across 12 files. [162.07s]

- 另有 1 条检查没过，日志从略。


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：内核确认 attempt-002 失败数严格递减且无回归；候选仅剩明确实现与类型问题，保留返工提交 08a4c8442a 与 attempt-002 候选继续收敛。
- 已证伪路径（禁止重走）：
  - attempt-002（G01）：沿用候选修复导航与 JEV 切片，但四项动态门禁仍失败。（证据：4 failed, 4 passed in 5.34s）
  - attempt-002（V01）：候选导航实现与测试未通过严格 TypeScript 类型检查。（证据：packages/hub/src/navigation.ts(175,72): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.）
  - attempt-002（V03）：候选未同步 hub-i1 活跃变异锚点，三条原文匹配仍为零。（证据：hub-i1.ts.json D01 空报告不算问题：原文出现 0 次）
