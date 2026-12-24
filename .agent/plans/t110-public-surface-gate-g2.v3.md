# TASK: t110-public-surface-gate-g2

## Identity
- plan_version: 3
- repository: ThemisTally
- base_sha: af761da8d8536ff14ce457ac41e1bceaa8ecf365
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单一主任务 T110 内交付门禁端与合同端接口重构 G2 的四项能力：合同端可用 `draft/contract-meta.json` 声明 `surface_policy` 与 `public_surface`，`acceptContract` 核验后把规范化形状 `{policy, items}` 写入 `ts.contract.public_surface`，并把规范章节 `## Public surface` 注入 `.agent/plans/<key>.v<N>.md` 规范正文（排在动态尾节之前、纳入 `extractNormativeContract` 指纹）；`positiveCheck` 与 `acceptGatePre` 同步扫描 `positive.patch` 在非测试源文件中新增的未冻结公开导出符号并拒收，`acceptGatePre` 失败走已有 `rollbackAfterCommit` 完整回滚；`gate_pre_status: "BLOCKED_SIGNATURE_GAP"` 的签名缺口经 `validateSignatureGaps` 原文反查后不提交 oracle，同版规划第 1 次由内核 `routineMoves`/`Engine.route` 自动直退 `2-contract`，第 2 次停止代办并唤醒协调端；同步 `contract.json`/`gate.json`、Broker 与 Hub 双路径提取、角色与运行时提示词。旧合同、旧门禁、旧测试与无关桌面端行为保持不变。

## Non-goals
- 不设计未来任务的业务 API，不替任何未来任务决定函数名；本任务只冻结内核 G2 自身的公开协议入口。
- 不给 `ts/packages/hub/src/schema.ts` 增加关键字，不新增独立 Schema 文件，不改 `SCHEMA_KEYWORDS` 的 11 个关键字。
- 不修改、不退役任何 `tests/test_gate_t*_baseline.py`；`tests/test_gate_t106_baseline.py::test_transitional_tombstone_module_exists` 保持原样；不碰前端过渡用例 `desktop/web/tests/page-app.test.tsx`、`desktop/web/tests/readonly2-app.test.tsx`。
- 不手改自动生成文件 `ts/packages/cli/src/embedded-assets.ts`、`ts/packages/quizs-base/src/build-identity.ts`，不重编 `dist/themis.exe`，不改 `dist/**`。
- 不新增、升级、删除任何依赖；不改 `ts/package.json`、`ts/bun.lock`；`ts/packages/hub/package.json` 只允许新增一条 `exports` 映射 `"./surface": "./src/surface.ts"`。
- 不修改 `ts/packages/hub/src/contract.ts`、`ts/packages/hub/src/normative.ts`、`ts/packages/dispatcher/src/contract.ts`、`ts/packages/hub/src/schema.ts`、`ts/packages/hub/src/gatepost.ts`；§B3 的 `validateContractPublicSurface` 与 `checkStubPatchInventedExports` 所需能力在新建的 `surface.ts` 内实现并复用 `normative.ts` 既有导出。
- Broker（`@themis/broker`）只做 `draft/contract-meta.json` 与 `draft/gate-pre.json` 的纯静态 JSON 解析与角色 Schema 校验，不做 Git 读取、合同原文反查、补丁语义扫描或状态机流转。
- 不把 `public_surface` 写进 `.agent/plans/<key>.v<N>.json` 的派生机合同，不要求 `deriveContractJson` 解析 `## Public surface`；只要求注入该节后的 Markdown 能原样通过真实 `derive-json` 与 `validate`。
- 不把 `tests/test_gate_t110_baseline.py` 或 `positive.patch` 写进仓库；不新增非角色 JSON draft 文件。

## Repository facts
- 入口与现有符号（均以 base_sha 实读核实）：
  - `ts/packages/hub/src/schema.ts`：`SCHEMA_KEYWORDS` 只有 11 个（`type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`）；`schemaProblems` 由 `delivery.ts` 在装载角色 schema 时调用，`pattern` 只许 ASCII 且不许 `(?P…`。
  - `scripts/hub/schemas/contract.json`：顶层 `type: "object"`、`additionalProperties: false`、`required: ["letter","report","state"]`；现有 `contract_md`、`contract_md_file`、`gate_compat`；尚无 `surface_policy`/`public_surface`。
  - `scripts/hub/schemas/gate.json`：顶层 `additionalProperties: false`、`required: ["letter","report","state"]`；现有 `static_tests`、`dynamic_tests`、`positive_patch_file`、`mutation_spec_file`、`unmutated`、`candidate_defects`；尚无 `gate_pre_status`/`bound_surface_ids`/`signature_gaps`。
  - `ts/packages/hub/src/normative.ts`：导出 `extractNormativeContract`、`normativeContractSha256`、`locateNormalizedSubstring(haystack, needle, minNormalizedChars=8)`、`assertNoCodeLeak(fieldLabel, text, maxCodePoints=240, maxLines=3)`、`readGitBlobText(repoRoot, commitSha, relPosixPath)`；`DYNAMIC_SECTION_STARTS = ["Rework","Retry","Tombstone","Gate Compat","站主决定"]`（`## Public surface` 不在其中，会进入规范正文与哈希）。
  - `ts/packages/hub/src/contract.ts`：导出 `stripGateCompat`、`stripDecisions`、`gateCompatSection`、`decisionsSection`、`contractPaths`、`contractRequirements`、`PENDING_MARK_RE`；`contractRequirements` 检查 `Scope.forbidden_paths` 含 `tests/test_gate_t110_*.py`、有 G01 且标“必要+基线应失败”、非 `contract_checks` 才要求 R01、合同正文无“待…确认/拍板/决定”、`frozenByGates` 不得命中本片允许改的文件。既有旧门禁（t105/t106/t108/t109）不以字节冻结方式锁住本片 Scope 内任何文件（`test_gate_t105/t106/t108/t109_baseline.py` 未使用 `KEY: (bytes, "sha256")` 冻结条目；t109 只按 token 读 `positive.ts + accept.ts`、`gate.json` 的 `dynamic_tests` 与 `package.json` 的 `./positive-mounts`）。
  - `ts/packages/hub/src/accept.ts`：`acceptContract(hub, ts, output, deps=REAL_DEPS)`（约 171 行）现次序为：合同源→首行校验→`gateCompatProblems`→写 `.agent/plans/<key>.md`（`stripGateCompat(stripDecisions(markup))` 后附 `gateCompatSection` 与 `decisionsSection`）→ `ts.set("contract", new Map(...))` → `revalidateContract`（`derive-json --force`、`validate`、`contractRequirements`）→ 仅新版本跑 `budgetProblems`。`acceptGatePre(hub, ts, workspace, deps=REAL_DEPS, output=null, positiveDeps=REAL_GATE_POST_DEPS)`（约 272 行）在 G1 已直接调用 `patchScopeProblems` 与 `positiveRun`，并有局部闭包 `rollbackAfterCommit` 恢复 `ts.oracle`、`workspaces.gate.commit`、oracle ref、`bumpContractVersion` 产生的合同文件或 `setContractBase(baseHead)`、`git reset --mixed baseHead`。
  - `ts/packages/hub/src/positive.ts`：导出 `positiveCheck(hub, ts, workspace, output, deps)`（约 775 行）、`positiveRun`（约 916 行）、`patchScopeProblems`（约 670 行）、`parseCollectedNodes`、`validateGatePreFields`、`positiveExempt`、`POSITIVE_PATCH_FILE="positive.patch"`；`positiveCheck` 在 `if (tests.length || hasPatch)` 里先 `patchScopeProblems` 再 `positiveRun`；`acceptGatePre` 的 `if (gateFields.hasPatch)` 块同样先 `patchScopeProblems`，再在 `try/catch` 中 `positiveRun`，失败均 `await rollbackAfterCommit(); return …`。
  - `ts/packages/hub/src/engine.ts`：`Engine.route(state, ts, paths, texts)`（约 473 行）调 `routineMoves(texts, ts)`，对每个 move 算 `guard(...)` 与 `MAX_STAGE_REWORKS=3` 的“最后一次返工留给协调人”拦截，再 `deliverCoordinatorLetter` 投递；`workerJob`（约 963 行）只在 `isDelivery(meta.type)`（`交付`/`返工完成`，约 1606 行）时调 `verifyDelivery`（约 1246 行，`3-gate-pre` 走 `acceptGatePre`），非交付 `PAUSE_TYPES`（`提问`/`阻塞`/`交接`/`进度`）只把阶段置 `paused`；`redeliver`（约 1412 行）同一会话重交一次。
  - `ts/packages/hub/src/taskstate.ts`：`invalidateAfter(ts, suffix)`（约 110 行）在 `1-plan` 重新交付时作废下游并清 oracle；`guardRework` 是内部函数（经 `guard` 调用），含 `MAX_STAGE_REWORKS=3` 检查与“没有一审或终审退回 2-contract 记录就拒绝”的分支；`routineMoves(texts, ts?)`（约 389 行）是纯函数，先对非 `交付/返工完成` 的工人信直接返回“要协调人看”；`renderRoutineBrief(repo, ts, move)`（约 516 行）写任例行任务书。
  - `ts/packages/hub/src/turn.ts`：`readDraftDeliverable`（约 406 行）`contractor` 分支现用 `readJsonDictOrNull(contract-meta.json) ?? readJsonDictOrNull(contract.json)`，畸形 `contract-meta.json` 会静默落到旧文件名；`gate-pre` 分支对空/坏/非对象 `draft/gate-pre.json` 返回 `null`，只提取 `static_tests`/`dynamic_tests`/`positive_patch_file` 与 `downstream_notes`。
  - `ts/packages/broker/src/adjudicator.ts`：worker 终局校验分支中 `contractor`（约 4288 行）只读 `draft/contract.md` 写 `extra['contract_md']`，完全不读 `draft/contract-meta.json`；`gate-pre`（约 4296 行）从 `draft/gate-pre.json` 提取 `static_tests`/`dynamic_tests`/`positive_patch_file`，允许键集合为这四键加 `downstream_notes`，未知键/空/坏 JSON/非对象/错类型均返回可恢复错误，错类型在 `validateAgainstRoleSchema(gate.json)` 后以 `draft/gate-pre.json: …` 归因。
  - `ts/packages/hub/src/constants.ts`：`OUTPUT_SPECS.coordinator`（约 189 行）逐字进提示词，被 `tests/test_gate_t106_baseline.py` 与 `tests/test_gate_t108_baseline.py` 按正则 `\bcoordinator:\s*"…"` 抽取并校验既有 token（`draft/repo-bounce.json`、`draft/ballot.json`、`CHECK_FACTS_AND_START`、`OWNER_REWORK_STAGE`、`GRANT_BUDGET_AND_EXEC`、`STOP_TASK`、`--choice`、`extra_attempts` 等）；`ROLE_EXTRA_OUTPUT`（约 195 行）现有 `planner`/`contract`/`gate`/`audit`；`QUIZS_WORKTREE_NOTE`（约 352 行）进运行时提示词。
  - `ts/packages/hub/src/prompt.ts`：`turnPrompt` 的“交差”清单按角色列出草稿文件（contract 行约 520，gate 行约 524）；`coordinatorParts`（约 624 行）、`auditParts`（约 733 行）、`contractParts`（约 784 行）、`gateParts`（约 824 行）；`letterFromOutput`（约 859 行）。
  - `ts/packages/dispatcher/src/contract.ts`：`deriveContractJson(md, title?)`（约 307 行）只从固定章节生成机器合同，不解析 `## Public surface`；`validateContract`（约 520 行）只要求 `REQUIRED_MD_SECTIONS` 齐全，额外的 `## Public surface` 不会被拒。`/themis/dispatcher/instruction`、`/patterns`、`/contract` 已是 `@themis/hub` 的既有依赖导出（`@themis/hub` 的 `dependencies` 已含 `@themis/dispatcher: workspace:*`，`compilePatterns`/`matches` 可从 `@themis/dispatcher/patterns` 导入）。
  - `ts/packages/hub/package.json`：`exports` 已含 `./positive`、`./positive-mounts`、`./normative` 等，尚无 `./surface`。
  - 既有测试锚点：`ts/packages/hub/test/gate-pre-sentinel.test.ts` 用 `setupFixture` 搭临时仓库并直接调用 `acceptGatePre`/`positiveCheck`，夹具里的合同与 gate-pre 输出都没有 `surface_policy`/`public_surface`/`gate_pre_status`（历史缺省路径必须零回归）；`ts/packages/hub/test/hub-it06.test.ts` 用 `new Engine(hub, null, "T002", {...REAL_ENGINE_DEPS})` 调 `engine.route(...)`（约 139–146 行），可作 `Engine.route` 真实夹具；`ts/tests/broker/gate-pre-schema.test.ts` 用真实 `ControlDb` + `BrokerAdjudicator` + `issueLaunchTicket` 跑 `worker.bootstrap`/`worker.tool mail_send` 终局校验（可复制为 contractor 与扩展 gate-pre 用例）；`ts/packages/hub/test/turn-policy.test.ts` 检查 `turnPrompt` 含 `draft/gate-pre.json` 等；`ts/packages/hub/test/self-iterate.test.ts` 已有在临时仓库用真实 `runPd(hub, ["derive-json", key, "--force"])` 跑通的先例（`validatePlan` 同用）。
  - `ts/packages/contracts/test/mutation-specs.test.ts` 只核对活跃 `ts/mutations/*.ts.json` 的每条 `old` 在目标文件恰好出现 `count` 次（忽略 `*.py.json`）；`source-hygiene.test.ts` 禁止 `ts/packages`、`ts/mutations` 内不可见字符（BOM、NBSP、控制字符、U+2028/2029、U+FFFD 等，TAB 与行尾 CR 除外）；`schemas.test.ts` 需全绿。
- 工具链与外部事实：本计划不依赖新的第三方包、外部服务或未核实的包内文件（规划端 `external-facts.json` 为 `[]`）；TypeScript 6.0.3、Bun 1.4.2、pytest 与四条验收命令是仓库现有基线，合同端本回合没有 `bash_exec`，未实跑它们——执行端必须真实运行并记录退出码。
- 基线检查：合同端未运行任何测试；合同检查在基线上的结果由内核在执行前运行并写入基线检查记录，执行端不必动手前另跑整套。`G01` 在基线上应失败（`tests/test_gate_t110_baseline.py` 由门禁端稍后新增，基线还没有该文件）。`V01`–`V04` 在基线上应通过（现有仓库基线）。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/contract.json
  - scripts/hub/schemas/gate.json
  - scripts/hub/worker.md
  - scripts/hub/coordinator.md
  - ts/packages/hub/package.json
  - ts/packages/hub/src/accept.ts
  - ts/packages/hub/src/positive.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/hub/test/gate-pre-sentinel.test.ts
  - ts/tests/broker/gate-pre-schema.test.ts
  - ts/mutations/*.ts.json
  - ts/mutations/*.py.json
  - ts/packages/hub/src/surface.ts
- allowed_new_files:
  - ts/packages/hub/src/surface.ts
  - ts/packages/hub/test/public-surface-gate.test.ts
  - ts/tests/broker/contract-surface-schema.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t110_*.py
  - tests/test_gate_t*.py
  - desktop/**
  - dist/**
  - ts/package.json
  - ts/bun.lock
  - ts/packages/cli/src/embedded-assets.ts
  - ts/packages/quizs-base/src/build-identity.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/contract.ts
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/gatepost.ts
  - ts/packages/dispatcher/src/contract.ts
- dependency_changes: forbidden（`ts/packages/hub/package.json` 在 allowed_modified_files 中，只允许新增 `"./surface": "./src/surface.ts"` 一条导出映射，不得改 dependencies/devDependencies 或其它字段；`ts/package.json` 与 `ts/bun.lock` 不改）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
以下都是已定做法。未列入 `## Public surface` 的内部辅助函数、常量名与文件内部分层由执行端自由设计；已列入的导出名、参数顺序、返回形状、错误消息关键子串与事件名必须逐字一致。`PyDict` 传入运行时是 `Map<string, PyValue>`，`PyValue` 是 `Map`/数组/字符串/布尔/`number`/`bigint`/`null` 的联合；列表是 JS `Array`。

### B0 五条红线与总则（逐条验收）
- **红线 1（Schema 11 关键字子集）**：只修改现有 `scripts/hub/schemas/contract.json` 与 `scripts/hub/schemas/gate.json`，不新增独立 Schema 文件。两份文件只使用 `SCHEMA_KEYWORDS` 的 11 个关键字；绝不使用 `oneOf`、`anyOf`、`minItems`、`maxItems`、`minimum`、`maximum`，也不把新增字段放进顶层 `required`（顶层 `required` 保持 `["letter","report","state"]`，`additionalProperties: false` 不变）。数组基数、枚举间约束、签名的行数/代码泄漏与编号对应等一律在 `@themis/hub` 运行时校验。
- **红线 2（包职责边界）**：`@themis/broker`（`adjudicator.ts`）只做 `draft/contract-meta.json`、`draft/gate-pre.json` 的纯静态 JSON 解析与角色 Schema 校验，不得 `readFileSync`/`git` 读取合同正文、Git 提交树或做原文反查、补丁扫描、状态机流转。全部原文反查、Git 读取、补丁解析与状态变化只在 `@themis/hub`。
- **红线 3（5-exec 可见性）**：`public_surface` 绝不能只存在状态里。`acceptContract` 必须把规范章节 `## Public surface` 写进 `.agent/plans/<key>.v<N>.md` 正文；该标题不加入 `DYNAMIC_SECTION_STARTS`，随 `extractNormativeContract` 进入规范指纹；`5-exec` 只读该 Markdown 就能看到逐字一致的冻结签名。
- **红线 4（derive-json 与 validate 100% 通过）**：注入 `## Public surface` 后的合同必须原样通过真实 `themis derive-json` 与 `themis validate`；`.agent/plans/<key>.v<N>.json` 不要求新增 `public_surface` 字段（`deriveContractJson` 不解析该节），但其派生机合同结构与既有字段保持不变。
- **红线 5（源码卫生与变异锚点同步）**：新增模块在 `ts/packages/hub/package.json` 的 `exports` 登记 `"./surface": "./src/surface.ts"`；不建 `src/index.ts` 桶文件；`ts/packages` 与 `ts/mutations` 不出现不可见字符；改动的既有源码若让 `ts/mutations/*.ts.json` 的 `old` 失配，按真实新原文同步 `old`，保留 `name`/`file`/`count` 与变异语义，不删减、不弱化、不新增条目（`*.py.json` 同理，若有失配只同步 `old`），`mutation-specs.test.ts` 必须全绿。
- **历史兼容**：没有 `surface_policy` 与 `public_surface` 的旧合同（含既有测试夹具）完全走旧路径：`ts.contract` 不新增 `public_surface` 键，不改写手写 `## Public surface`，不执行新增导出扫描；没有 `gate_pre_status`/`bound_surface_ids`/`signature_gaps` 的旧 `gate-pre` 输出完全走旧路径。

### B1 角色 Schema 扩展（只用 11 关键字）
- `scripts/hub/schemas/contract.json` 的 `properties` 新增两项可选属性（文案可照任务书，结构逐键一致）：
  - `surface_policy`：`{"type":"string","enum":["FROZEN_PUBLIC_SURFACE","EXISTING_ENTRYPOINTS_ONLY","CLI_OR_HTTP_SURFACE"],"description":"…"}`。
  - `public_surface`：`{"type":"array","description":"…","items":{"type":"object","additionalProperties":false,"required":["surface_id","kind","entry_path","exact_signature"],"properties":{"surface_id":{"type":"string","pattern":"^PS-[1-9][0-9]*$","description":"…"},"kind":{"type":"string","enum":["EXPORT_SYMBOL","TYPE_SHAPE","CLI_COMMAND","CONFIG_KEY","HTTP_OR_IPC","DOM_SELECTOR"],"description":"…"},"entry_path":{"type":"string","minLength":1,"maxLength":240,"pattern":"^[A-Za-z0-9_./-]+$","description":"…"},"exact_signature":{"type":"string","minLength":3,"maxLength":400,"description":"…"}}}}`。
- `scripts/hub/schemas/gate.json` 的 `properties` 新增三项可选属性（结构逐键一致）：
  - `gate_pre_status`：`{"type":"string","enum":["READY","BLOCKED_SIGNATURE_GAP"],"description":"…"}`。
  - `bound_surface_ids`：`{"type":"array","description":"…","items":{"type":"string","pattern":"^PS-[1-9][0-9]*$"}}`。
  - `signature_gaps`：`{"type":"array","description":"…","items":{"type":"object","additionalProperties":false,"required":["dod_id","normative_quote","missing_aspect","target_path_hint","gap_detail"],"properties":{"dod_id":{"type":"string","minLength":1,"maxLength":64,"description":"…"},"normative_quote":{"type":"string","minLength":8,"maxLength":300,"description":"…"},"missing_aspect":{"type":"string","enum":["EXPORT_NAME","PARAM_OR_OPTION_SHAPE","RETURN_PAYLOAD_SHAPE","ERROR_CLASS_OR_CODE","ENTRY_MODULE_PATH"],"description":"…"},"target_path_hint":{"type":"string","minLength":1,"maxLength":240,"description":"…"},"gap_detail":{"type":"string","minLength":10,"maxLength":240,"description":"…"}}}}`。
- 两份 schema 的顶层 `description` 可补一句新协议说明，但不得改动既有字段名、`enum`、`const`、`required` 或 `pattern`；`gate.json` 中新增节点只能在 `properties` 内，索引不得出现 11 关键字以外的键。

### B2 草稿提取：Broker 与 Hub 双路径一致、畸形 fail-closed
- **Broker contractor 分支（`adjudicator.ts`）**：保留现有 `draft/contract.md` 读取（存在则 `extra['contract_md'] = 原文`）。另当 `draft/contract-meta.json` 存在时（`readDraft('contract-meta.json') !== null`）：
  - 空串或全空白 → 可恢复错误 `draft/contract-meta.json is empty`；JSON 解析失败 → `draft/contract-meta.json is not valid JSON`；顶层不是普通对象（`null`/数组/标量）→ `draft/contract-meta.json must be a JSON object`；这三种都不得落盘终局状态。
  - 允许键集合恰为 `contract_md`、`contract_md_file`、`gate_compat`、`downstream_notes`、`surface_policy`、`public_surface`；出现其它键 → 可恢复错误 `draft/contract-meta.json: unexpected property "<key>"`。
  - `downstream_notes` 存在时必须是字符串，否则 `draft/contract-meta.json: /downstream_notes must be string`；它不拷进 `extra`。
  - 其余五个键只要存在（含显式 `null` 或错类型）就原样拷进 `extra`（`contract_md` 覆盖同名草稿文件值；`contract_md_file`、`gate_compat`、`surface_policy`、`public_surface` 照原值），与 `letter`/`report`/`state` 一起过 `validateAgainstRoleSchema(contract.json)`；类型/枚举/未知项错由 Schema 当场拒收（可恢复错误，attempt 保持 RUNNING）。
  - 归因：当角色为 `contractor` 且 `draft/contract-meta.json` 存在，`validateAgainstRoleSchema` 的错误路径包含 `/contract_md`、`/contract_md_file`、`/gate_compat`、`/surface_policy` 或 `/public_surface` 时，返回 `draft/contract-meta.json: ${err}`。
  - `draft/contract-meta.json` 不存在时保持旧行为（只读 `draft/contract.md`）。
- **Broker gate-pre 分支（`adjudicator.ts`）**：`allowedMetaKeys` 扩为 `static_tests`、`dynamic_tests`、`positive_patch_file`、`downstream_notes`、`gate_pre_status`、`bound_surface_ids`、`signature_gaps`；后三键存在（含显式 `null`）就原样拷进 `extra` 过 `gate.json`；错误归因条件扩为错误路径包含 `/gate_pre_status`、`/bound_surface_ids` 或 `/signature_gaps` 时也返回 `draft/gate-pre.json: ${err}`。其余旧行为（空/坏/非对象/未知键/`downstream_notes` 非字符串）不变。
- **Hub `turn.ts` contractor 分支**：
  - `draft/contract-meta.json` 文件存在时：读原文；若空/坏 JSON/顶层不是 `Map`，`readDraftDeliverable` 必须返回 `null`（fail-closed），不得退回 `contract.json`；若合法 `Map`，只用它，不再读 `contract.json`。
  - `draft/contract-meta.json` 不存在时：保持旧代码读 `draft/contract.json`（坏 JSON 照旧当没有）。
  - 既有 `contract_md`/`contract_md_file`/`gate_compat`/`downstream_notes` 提取规则不变；另对 `surface_policy`、`public_surface` 两个键：`meta.has(key)` 就 `out.set(key, meta.get(key))`（含 `null` 与错类型原样保留，交给 `acceptContract` 的 `validateContractPublicSurface` 拒收）。
- **Hub `turn.ts` gate-pre 分支**：现有 `draft/gate-pre.json` 读取与 fail-closed 规则不变；在 `meta` 合法 `Map` 基础上，对 `gate_pre_status`、`bound_surface_ids`、`signature_gaps`：`meta.has(key)` 就 `out.set(key, meta.get(key))`（含 `null`/错类型，原样交给下游校验；没有旧 JSON 回退）。`static_tests`/`dynamic_tests`/`positive_patch_file`/`downstream_notes` 的既有提取与 `positive.patch` 自动发现完全不变。
- 双路径一致性验收：对同一份合法 `contract-meta.json` 与 `gate-pre.json`，Broker 的 `extra` 与 Hub `readDraftDeliverable` 产出的新增字段取值逐键相等；对空文件、坏 JSON、数组、未知键、错类型，Broker 当场可恢复拒收，Hub 返回 `null`（contractor）或保留错类型（gate-pre 新字段），两者都不静默当作缺省。

### B3 新建 `ts/packages/hub/src/surface.ts`（公开入口见 `## Public surface`）
文件在 `ts/packages/hub/package.json` 的 `exports` 登记 `"./surface": "./src/surface.ts"`，可导入 `./normative.ts`、`./contract.ts`、`@themis/dispatcher/patterns`、`@themis/base/pyjson`、`@themis/base/pyfmt`、`@themis/base/pyre`、`@themis/base/pyreregex` 等既有包；不得反向修改 `normative.ts` 或 `contract.ts`。内部辅助函数不导出。

#### B3.1 `validateContractPublicSurface(hub, ts, contractMd, contractJson, output)`
- 声明判定：设 `hasPolicy = output instanceof Map && output.has("surface_policy")`、`hasSurface = output instanceof Map && output.has("public_surface")`。两者都假 → 返回 `[null, []]`（历史缺省，`contractMd` 里手写的 `## Public surface` 不校验、不改写）。两者只真一个 → 返回 `[null, ["surface_policy 与 public_surface 必须同时提供（只给其中一个按不完整声明拒收）"]]`。
- 类型与枚举：`surface_policy` 非字符串或不在 `FROZEN_PUBLIC_SURFACE`/`EXISTING_ENTRYPOINTS_ONLY`/`CLI_OR_HTTP_SURFACE` → 问题 `surface_policy 只能是 FROZEN_PUBLIC_SURFACE、EXISTING_ENTRYPOINTS_ONLY、CLI_OR_HTTP_SURFACE 之一`；`public_surface` 非数组 → 问题 `public_surface 必须是数组`。每项必须是普通对象且键集合恰为 `surface_id`、`kind`、`entry_path`、`exact_signature`（多键/少键/非对象各报一条含下标的 `public_surface[<i>] …` 问题）。
- 基数：`FROZEN_PUBLIC_SURFACE` 时 `public_surface` 至少 1 条，否则 `surface_policy 为 FROZEN_PUBLIC_SURFACE 时 public_surface 至少要有 1 条`；`EXISTING_ENTRYPOINTS_ONLY` 与 `CLI_OR_HTTP_SURFACE` 允许空数组。
- 逐项字段（按声明顺序累计问题，每项按 `surface_id`→`kind`→`entry_path`→`exact_signature` 顺序）：
  - 四个字符串字段若有首尾空白（`pyStrip(v) !== v`）→ `<字段> 不许有首尾空白`。
  - `surface_id`：字符串且匹配 `^PS-[1-9][0-9]*$`；重复编号 → `public_surface 的 surface_id 重复：<id>`（保留首次出现，后续重复项报问题）。
  - `kind`：字符串且在 `EXPORT_SYMBOL`/`TYPE_SHAPE`/`CLI_COMMAND`/`CONFIG_KEY`/`HTTP_OR_IPC`/`DOM_SELECTOR` 中。
  - `entry_path`：字符串、长度 1..240、匹配 `^[A-Za-z0-9_./-]+$`，且不得以 `/` 开头、不得含 `\`、`..` 路径段或控制字符；必须满足“存在于基线提交树”或“匹配合同 Scope 的 `allowed_modified_files` ∪ `allowed_new_files`”之一：
    - 基线存在 = `readGitBlobText(hub.repo, String(ts.base_head), entry_path) !== null`；
    - Scope 匹配 = 从 `contractJson`（`Map`）读 `scope.allowed_modified_files` 与 `scope.allowed_new_files` 字符串数组合并，用 `@themis/dispatcher/patterns` 的 `compilePatterns`/`matches`（与 `patchScopeProblems` 同一通配语义）判断；`contractJson` 缺失/不是 `Map`/`scope` 缺失时允许集合按空处理；
    - 两者都不成立 → `public_surface[<i>] 的 entry_path 必须存在于基线提交 <base_head> 或匹配合同 Scope（allowed_new_files ∪ allowed_modified_files）：<entry_path>`。
  - `exact_signature`：字符串、按 Unicode 码点长度 3..400；必须通过 `assertNoCodeLeak("public_surface[<i>].exact_signature", sig, 400, 3)`（返回非 null 时把该原因作为问题）；另外不得含实现代码：命中以下任一正则即报 `public_surface[<i>].exact_signature 不得含实现代码（语句分号、赋值或 return 等）`：`/\b(return|throw|if|for|while|switch|try|catch)\b/`、`/\{[^{}]*;[^{}]*\}/`、`/(^|[^=!<>])=(?![=>])/`（`=>` 函数类型不算赋值，`==`/`!=`/`<=`/`>=` 不算）。
- 返回：有问题 → `[null, problems]`；无问题 → `[normalized, []]`，其中 `normalized = new Map([["policy", surface_policy], ["items", items]])`，`items` 按声明顺序，每项 `new Map([["surface_id",…],["kind",…],["entry_path",…],["exact_signature",…]])`（字符串原样）。`contractMd` 仅保留调用形状，不据此放宽路径校验（以 `contractJson.scope` 与 `base_head` 为准）。

#### B3.2 `renderPublicSurfaceSection(policy, items)` 与 `upsertPublicSurfaceSection(md, section)`
- `renderPublicSurfaceSection` 输出严格为（LF 换行，节尾恰一个 `\n`，条目之间无空行）：
  ```
  ## Public surface
  
  - surface_policy: <policy>
  - PS-1 [<kind>] `<entry_path>`：`<exact_signature>`
  ```
  即标题、一个空行、一行 `- surface_policy: <policy>`、随后每条一行 `- <surface_id> [<kind>] \`<entry_path>\`：\`<exact_signature>\``；`items` 为空时只有 policy 一行。字段原样输出，不转义、不加额外说明行。
- `upsertPublicSurfaceSection(md, section)` 必须幂等：
  1. 按行扫描 `md`，删除所有以 `## Public surface`（允许行尾空格）开头的节：从该标题行起，到下一个以 `## ` 开头的标题行之前（不含）或文末；其余内容保持原顺序；
  2. 对剩余文本做 `rstrip`（去掉结尾所有空白/换行）；
  3. 若剩余非空，结果为 `剩余文本 + "\n\n" + section.trimEnd()`，否则为 `section.trimEnd()`；最后补恰好一个 `\n`。
  - 对同一 `section` 连续调用两次结果逐字节相同；`md` 里原本手写的 `## Public surface` 被替换为规范节，且全篇只保留恰好一个 `## Public surface`。

#### B3.3 `checkStubPatchInventedExports(hub, ts, patchText)`
- 触发条件：读 `ts.contract.public_surface`（`Map`）；不存在、不是 `Map`、或 `policy` 不是 `FROZEN_PUBLIC_SURFACE`/`EXISTING_ENTRYPOINTS_ONLY` → 立即返回 `[]`。即：历史无声明与 `CLI_OR_HTTP_SURFACE` 都不执行 TS/Python 导出扫描。
- 补丁解析（按 hunk 行数维护上下文，不能把正文里的 `export` 当声明）：
  - 跟踪当前文件的新侧路径：优先 `diff --git a/<p> b/<p>` 的 `b/` 侧，其次 `+++ b/<p>`；`---` 行只用于识别删除侧；`/dev/null` 跳过该侧；`+++` 行本身不是新增行。路径去掉 `a/`/`b/` 前缀并规整为仓库相对 POSIX 路径；无法解析路径的段忽略。
  - 只扫描 hunk 内以单个 `+` 开头的行（排除 `+++`）。
  - 跳过测试文件：路径任一段为 `tests`/`test`/`__tests__`，或文件名匹配 `\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs|mts|cts|py)$`。
- 提取符号（每个 `(filePath, symbolName)` 去重，按在补丁中首次出现的顺序返回）：
  - TS/JS 系（扩展名 `.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts`），对去掉行首 `+` 后的行：
    - 匹配 `/^\s*export\s+(?:async\s+)?(?:function|const|let|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/` 取第 1 组；
    - 匹配 `/^\s*export\s*\{\s*([^}]+)\}/`：把花括号内容按 `,` 拆分，逐项 `trim`，去掉开头的 `type ` 前缀；若含 ` as ` 取最后一个 ` as ` 之后的文本再 `trim`；忽略空项与以 `*` 开头的项；只保留匹配 `^[A-Za-z_$][A-Za-z0-9_$]*$` 的公开名。
  - Python（`.py` 且非测试文件）：匹配 `/^\+(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)/`（零缩进；名字以 `_` 开头则忽略）。
- 每个提取出的 `(filePath, symbolName)` 只要满足以下任一条即放行：
  1. 基线已有：`readGitBlobText(hub.repo, String(ts.base_head), filePath)` 非 null，且用与上面同类的声明/export list 正则（去掉 `+` 约束，按行匹配）或 Python 顶层零缩进 `def/class`（不含 `_` 开头）在基线全文能提取到同一 `symbolName`；
  2. 当前合同 `ts.contract.public_surface.items` 中存在 `entry_path === filePath` 且其 `exact_signature` 含整词 `symbolName`（标识符边界 `(?<![A-Za-z0-9_$])NAME(?![A-Za-z0-9_$])`，`NAME` 做正则转义）；
  3. 当前合同 Markdown（`contractPaths(hub, ts)[0]`，读不到按空串）中 `## Behavior contract` 或 `## Public surface` 任一节（标题行到下一个 `## ` 标题之前）正文含整词 `symbolName`（同一标识符边界）。
- 三条都不成立 → 追加一条退回原因，逐字为（把 `<filePath>`、`<symbolName>` 换成实际值，一条违规一条）：
  `positive.patch 在 <filePath> 中新增了合同未冻结的公开导出符号 <symbolName>：门禁端不得自行发明 API 命名并锁入禁改测试；若合同漏定了可测入口签名，请在 draft/gate-pre.json 中提交 gate_pre_status: "BLOCKED_SIGNATURE_GAP" 退回合同端补齐`
- 返回全部原因（无违规返回 `[]`）。`parseConfig` 不得误匹配 `parseConfigInternalHelper`；删除行、`---`/`+++` 头、正文补丁示例与测试文件不产生违规。

#### B3.4 `validateSignatureGaps(hub, ts, output)`
- 仅当 `output instanceof Map && pyGet(output, "gate_pre_status") === "BLOCKED_SIGNATURE_GAP"` 时工作；否则返回 `[null, []]`（不校验其他状态，其他状态由 B3.5 管）。
- 校验顺序与规则（累计问题，问题非空返回 `[null, problems]`）：
  1. `signature_gaps` 必须是数组且长度 1..6（`pyGet(output, "signature_gaps")`）；缺失/非数组/长度为 0 或大于 6 → `signature_gaps 必须是 1..6 条的数组`。
  2. 每项必须是普通对象且键集合恰为 `dod_id`、`normative_quote`、`missing_aspect`、`target_path_hint`、`gap_detail`，全为字符串；长度：`dod_id` 1..64、`normative_quote` 8..300、`target_path_hint` 1..240、`gap_detail` 10..240（按 Unicode 码点）；`missing_aspect` ∈ `EXPORT_NAME`/`PARAM_OR_OPTION_SHAPE`/`RETURN_PAYLOAD_SHAPE`/`ERROR_CLASS_OR_CODE`/`ENTRY_MODULE_PATH`。违规报含下标 `signature_gaps[<i>] …` 的具体原因。
  3. 读当前合同：`contractPaths(hub, ts)` 得 `.md` 与 `.json`；`.json` 用 `loads(readText(...))` 解析，读不到/坏 JSON/非 `Map` → `找不到当前合同 .json 或无法解析`；`.md` 读不到 → `找不到当前合同 .md`。
  4. `dod_id` 必须精确等于 `contractJson.definition_of_done[].id` 中某一项（数组项为 `Map`，只认 `id` 字符串相等；不在 → `signature_gaps[<i>].dod_id 不在合同 definition_of_done 里：<dod_id>`）。
  5. `normative_quote`：先过 `assertNoCodeLeak("normative_quote", quote, 300, 3)`；再对 `extractNormativeContract(contractMd)` 的结果调 `locateNormalizedSubstring(normativeBody, quote, 8)`，`matched !== true` → `signature_gaps[<i>].normative_quote 不是规范合同正文的原文子串`（动态尾节里的文字不能冒充）。
  6. `gap_detail` 必须通过 `assertNoCodeLeak("gap_detail", detail, 240, 2)`（返回非 null 时作为问题）。
  7. `target_path_hint` 必须是仓库相对 POSIX 路径：不得以 `/` 开头、不得匹配 `^[A-Za-z]:`、不得含 `\`、不得含 `..` 路径段、不得含控制字符（`/[\x00-\x1f]/`）；否则 `signature_gaps[<i>].target_path_hint 必须是仓库相对 POSIX 路径`。
- 全部通过 → 返回 `[gaps, []]`，`gaps` 为按声明顺序的 `Map` 数组，每项五个字符串键（`dod_id`、`normative_quote`、`missing_aspect`、`target_path_hint`、`gap_detail`）原样。

#### B3.5 `gatePreSurfaceProblems(hub, ts, output)`
- 若 `output` 不是 `Map` 或三个键 `gate_pre_status`、`bound_surface_ids`、`signature_gaps` 一个都不存在 → 返回 `[]`（历史缺省）。
- `gate_pre_status`（缺省视为 `READY`）：
  - 存在时必须是 `READY` 或 `BLOCKED_SIGNATURE_GAP`，否则 `gate_pre_status 只能是 READY 或 BLOCKED_SIGNATURE_GAP`。
  - 等于 `BLOCKED_SIGNATURE_GAP` → 追加 `gate_pre_status=BLOCKED_SIGNATURE_GAP 只能走 workerJob 阻塞分支，不能调用 acceptGatePre`。
  - `READY`（或省略）时：`signature_gaps` 存在且不是数组 → `READY 状态下 signature_gaps 必须是空数组`；是非空数组 → `READY 状态下 signature_gaps 必须为空`；`[]` 允许。
- `bound_surface_ids`（存在时）：
  - 必须是非空或空数组，每项是字符串且匹配 `^PS-[1-9][0-9]*$`，否则 `bound_surface_ids 必须是 PS-编号数组（^PS-[1-9][0-9]*$）`；
  - 已知编号集合 = `ts.contract.public_surface.items[].surface_id`（`Map` 时取） ∪ 当前合同 Markdown 的 `## Public surface` 节中匹配 `^- (PS-[1-9][0-9]*) \[` 的编号；每个 bound id 不在集合中 → `bound_surface_ids 引用了合同 Public surface 里不存在的编号：<id>`。空数组在任何合同下都允许。
- 返回累计问题（无则 `[]`）。

### B4 `acceptContract` / `positiveCheck` / `acceptGatePre` 接入与回滚
- **`acceptContract`（`accept.ts`）**：
  1. 保持既有开头顺序与错误语义（合同源、首行、`gateCompatProblems`、旧稿归档）。在 `normalizeIdentity` 与 `normalizeMarkup` 之后，记 `baseMarkup = pyRstrip(stripGateCompat(stripDecisions(markup)))`。
  2. 取机器合同用于路径校验：`let derived: PyDict = new Map(); try { const [d] = deriveContractJson(`${baseMarkup}${LF}`); if (d instanceof Map) derived = d; } catch { /* 留空 Map，后续 revalidate 报合同错误 */ }`（`deriveContractJson` 从 `@themis/dispatcher/contract` 导入，不新增依赖）。
  3. 调 `const [surface, surfaceProblems] = validateContractPublicSurface(hub, ts, baseMarkup, derived, output);`；`surfaceProblems.length > 0` 时直接返回 `surfaceProblems`（不写文件、不改 `ts.contract`、不记账本）。
  4. `surface !== null` 时：`section = renderPublicSurfaceSection(pyStrValue(pyGet(surface, "policy")), pyGet(surface, "items") as PyValue[])`；`baseMaterial = upsertPublicSurfaceSection(baseMarkup, section)`。`surface === null` 时 `baseMaterial = baseMarkup`（手写节原样保留）。
  5. 再按现有规则拼 `gateCompatSection` 与 `decisionsSection`（`## Public surface` 因此必在动态尾节之前）并写入 `.agent/plans/<key>.md`。
  6. `ts.set("contract", new Map([...]))` 后，若 `surface !== null` 则 `dict(ts.get("contract")).set("public_surface", surface)`；规范形状固定为 `{policy, items}`（`items` 每项四键）。`surface === null` 时不设该键。
  7. 现有 `revalidateContract`（真实 `derive-json --force` + `validate` + `contractRequirements`）与 `budgetProblems` 完成后，**仅当最终 `problems.length === 0`（合同核验与预算全部通过）才 `ts.delete("signature_gaps")`**；核验失败时保留 `signature_gaps`（缺口证据不丢）。任何情况下都不动 `auto_signature_rewinds`。
- **`positiveCheck`（`positive.ts`）**：在既有 `if (tests.length || hasPatch)` 块内、`patchScopeProblems` 返回空之后、`positiveRun` 之前：若 `purePathStr(workspace, POSITIVE_PATCH_FILE)` 是文件，读其文本（`pyDecodeUtf8Replace(readFileSync(...))`；文件缺失时按空串）并调 `const invented = checkStubPatchInventedExports(hub, ts, patchText); if (invented.length) return [invented, null];`。其余顺序、返回值与豁免行为不变。旧入口在合同无 `public_surface` 时扫描直接返回 `[]`。
- **`acceptGatePre`（`accept.ts`）**：
  1. 工作目录变更检查与 `expected` 文件存在检查之后、`collectOnly` 之前：当 `output !== null` 时调 `const surfaceProblems = gatePreSurfaceProblems(hub, ts, output); if (surfaceProblems.length) return surfaceProblems;`（在提交 oracle 之前拒收，不产生 ref/commit/合同版本变化）。
  2. 在 `if (gateFields.hasPatch)` 块内、`patchScopeProblems` 返回空之后、`positiveRun` 调用之前（同一个 `try` 内）：读 `purePathStr(workspace, POSITIVE_PATCH_FILE)` 文本并调 `checkStubPatchInventedExports(hub, ts, patchText)`；非空时 `await rollbackAfterCommit(); return invented;`。
  3. `checkStubPatchInventedExports` 与 `positiveRun` 抛错时仍由既有 `catch` 执行 `await rollbackAfterCommit(); throw error;`。回滚后必须恢复：`ts.oracle` 回到进入前的值（原先没有则删键）、`workspaces.gate.commit` 回到原值、oracle ref 回到原值或删除、已 bump 的合同版本文件删除并恢复 `ts.contract` 或把 `base_sha` 写回 `baseHead`、门禁 worktree `git reset -q --mixed baseHead`。

### B5 `Engine.workerJob` 的 `BLOCKED_SIGNATURE_GAP` 专用分支
- 触发条件：`suffix === "3-gate-pre"` 且 `pyGet(output, "gate_pre_status") === "BLOCKED_SIGNATURE_GAP"`，**无论信件 `type` 是 `阻塞` 还是 `交付`/`返工完成`**。该条件下不调用 `verifyDelivery`/`acceptGatePre`，绝不提交 `oracle`、不动 oracle ref、不改合同 base_sha，也不走 `afterDelivery`/`invalidateAfter`/`autoJev`。
- 先调 `const [gaps, gapProblems] = validateSignatureGaps(this.hub, ts, output)`；按结果分两路：
  - **`gapProblems.length > 0`（核验未过）**：当作同一类交付核验失败：第一次用 `redeliver(...)` 在同一会话里当场重交一次（提示带 `gapProblems`）；重交后仍不过时，阶段置 `status: "failed"`、`note: head(problems.join("；"), 600)`、`problems` 保留、`redelivered: true`、`last_letter` 保留原信类型，`fields["内核核验"] = "未通过（同一会话里已经当场重交过一次）：" + head(problems.join("；"), 1200)`，信件照常投递协调人；不设 `ts.signature_gaps`，不写 evidence，不 `autoJev`。即使原信是 `阻塞`（非交付类型）也按此失败分支处理，不得落入普通 `paused` 分支。
  - **`gapProblems.length === 0` 且 `gaps !== null`（核验通过）**：
    1. 写证据文件 `.agent/mailbox/tasks/<taskId>/evidence/signature-gaps-<utcCompact()>.json`（`taskId` 为 `"<T>-3-gate-pre"`，目录不存在先 `mkdirSync(..., {recursive:true})`）；内容为 UTF-8 JSON 数组，每项五键（`dod_id`、`normative_quote`、`missing_aspect`、`target_path_hint`、`gap_detail`，字符串原样，顺序同声明），元素顺序同 `gaps`；
    2. `ts.set("signature_gaps", gaps)`；
    3. 阶段 `3-gate-pre`：`fields = fields`（放回阶段），`status = "paused"`、`note = ""`、`paused_at = utcNow()`、`last_letter = "阻塞"`，删除 `problems`、`redelivered`、`timed_out`、`budget_stop`、`isolation_repair` 这些已办完的标记；
    4. `fields.set("内核核验", "已核实 " + String(gaps.length) + " 处公开契约面签名缺口（signature_gaps）")`（`fields["验证"]` 等其他字段照原信；若先前同一会话重交过一次，照既有逻辑保留“第一次…重交了一次”的说明）；
    5. 记账本事件 `gate_pre.signature_gap_reported`，至少含 `task`（主任务）、`gaps`（bigint 条数）、`dod_ids`（各条 `dod_id` 的字符串数组）；
    6. `hub.saveState(current)` 后 `hub.deliver(meta, letterFields(fields))` 投递给协调人（信件 `from` 仍为 `gate-sonnet`、`to` 为 `womovie-c8`、`task-id` 为 `<T>-3-gate-pre`，`type` 保留工人原信类型，不改写为其它类型）；随后 `return`，不写 `delivered_at`，不进入常规的 `delivered`/`failed`/`paused` 分支。
- 不得在 `verifyDelivery` 里处理 `BLOCKED_SIGNATURE_GAP` 来代替上述分支；`workerJob` 的 `isDelivery` 判定保持只认 `交付`/`返工完成`。

### B6 `taskstate.ts` 联动与 `Engine.route` 自动直退计数
- **`guardRework`**：新增放行条件，放在 L1 检查与 `stageBusy`/`owner_rework` 判断之后、其余“没有一审或终审退回记录…”分支之前：`if (suffix === "2-contract" && pyTruthy(pyGet(ts, "signature_gaps"))) return null;`。
- **`invalidateAfter(ts, suffix)`**：当 `suffix === "1-plan"` 时同时 `ts.delete("signature_gaps")` 与 `ts.delete("auto_signature_rewinds")`（同版规划以 `1-plan` 重交为重置点；`2-contract` 升版/重交不清 `auto_signature_rewinds`）。
- **`routineMoves(texts, ts?)`（保持纯函数，不写 ts）**：在解析出 `sender`/`kind`/`suffix` 后、通用“只认交付/返工完成”拦截之前：若 `sender === "gate-sonnet"`、`suffix === "3-gate-pre"`、`ts !== undefined` 且 `pyTruthy(pyGet(ts, "signature_gaps"))`：
  - 取 `count = pyIntOf(pyGet(ts, "auto_signature_rewinds", 0n))`；
  - `count < 1n` 时生成一个例行动作 `move("返工", "2-contract")` 并在该 move `Map` 上写 `signature_gap_auto: true`，`continue`（对 `阻塞` 与 `交付`/`返工完成` 信件都生效，回复 `reply_to` 取该信 `msg-id`）；
  - `count >= 1n` 时返回 `[[], "战前门禁在同一版规划下第 2 次上报合同签名缺口，交协调人分诊（防 2-contract ↔ 3-gate-pre 乒乓循环）"]`（停止代办，让 `Engine.route` 返回失败原因唤醒协调人）。
  - 其余 `signature_gaps` 为空/缺省的旧路径逐字不变。
- **`Engine.route`（`engine.ts`）**：
  - 识别 `const isSignatureGapRewind = pyTruthy(pyGet(move, "signature_gap_auto"));`；仅当 `isSignatureGapRewind` 为真时跳过既有的 `MAX_STAGE_REWORKS` 拦截（`done + 1n >= BigInt(MAX_STAGE_REWORKS)` 那段），其他任何返工（包括普通 `2-contract` 返工）不豁免；`guard(...)` 仍照常调用（由 B6 的 `guardRework` 放行）。
  - 只在 `deliverCoordinatorLetter(...)` 返回空（该封返工信成功投递）后：`const count = pyIntOf(pyGet(ts, "auto_signature_rewinds", 0n)); ts.set("auto_signature_rewinds", count + 1n);` 并 `await this.hub.appendEvent("route.signature_gap_rewind", [["task", pyItem(ts, "task")], ["to", taskId], ["count", count + 1n]])`。投递失败/被 `guard` 拒绝时不增加计数、不记该事件。
- **`renderRoutineBrief(repo, ts, move)`**：当 `suffix === "2-contract"`、`kind === "返工"` 且 `pyTruthy(pyGet(ts, "signature_gaps"))` 时，在任务书中专设一节（优先于 `内核核验没过` 与 `审核退回` 两节）：
  - 标题逐字 `## 返工的原因：战前门禁核实发现公开契约面签名缺口`；
  - 逐条列出每条缺口：``- <dod_id>（缺失：<missing_aspect>，目标路径：<target_path_hint>）：<gap_detail>``，下一行 ``  引用合同原文：<normative_quote>``；
  - 末行指令逐字包含：`请在 draft/contract-meta.json（surface_policy + public_surface）与 contract.md 里钉死上述公开入口的精确签名后重交；未列入 public_surface 的内部私有辅助函数留给执行端自由设计。`
  - 既有“材料”清单、`HOTFIX_REVIEW`、审核退回与最近审核阻塞项逻辑不变。

### B7 提示词、模板与运行时同步
- `scripts/hub/worker.md`：
  - `<!-- 角色:contract -->` 段新增公开契约面规范：凡涉及新增模块/新增导出函数、类或类型/新增 CLI 子命令或 HTTP/IPC 路由的任务，必须在 `draft/contract-meta.json` 填写 `surface_policy`（`FROZEN_PUBLIC_SURFACE`、`EXISTING_ENTRYPOINTS_ONLY`、`CLI_OR_HTTP_SURFACE` 三选一）与 `public_surface`（1..n 项，每项 `surface_id` 形如 `PS-1`、`kind`、`entry_path`、`exact_signature`），两字段必须同时提供；内核会把规范章节 `## Public surface` 写进 `.agent/plans/<key>.v<N>.md`（执行端与门禁端共同只读来源，不在 `public_surface` 里的内部私有辅助函数留给执行端自由设计；签名不得塞实现代码）。
  - `<!-- 角色:gate -->` 战前段新增：只允许测基线已有公开入口与合同 `## Public surface` 冻结的签名；`draft/gate-pre.json` 可填 `gate_pre_status`（缺省/正常写 `READY`；缺可测公开签名时写 `BLOCKED_SIGNATURE_GAP`）、`bound_surface_ids`（本基准覆盖的 `PS-N`，必须存在于合同 `public_surface`）、`signature_gaps`（1..6 条，每条 `dod_id` 必须存在于合同 `definition_of_done`、`normative_quote` 必须是规范合同正文的原文子串、`missing_aspect` 五选一、`target_path_hint`、`gap_detail`）；严禁自己猜函数名/参数顺序，缺签名必须报 `BLOCKED_SIGNATURE_GAP` 退回合同端；`READY` 状态下 `signature_gaps` 必须为空；`positive.patch` 不得新增合同未冻结的公开导出符号（否则内核拒收并点名该符号与文件）。
  - `<!-- 角色:audit -->` 一审段新增：核对门禁测试是否只依赖基线既有入口或合同 `## Public surface` 冻结签名，是否越界依赖了未列入 `public_surface` 的私有内部实现细节，并核对 `bound_surface_ids` 与合同条目对应。
  - 文件末尾“草稿产物”清单同步：合同端写 `draft/contract-meta.json` 可含 `surface_policy`/`public_surface`；门禁端 `draft/gate-pre.json` 可含 `gate_pre_status`/`bound_surface_ids`/`signature_gaps`。
- `scripts/hub/coordinator.md`：新增一节（放在战前门禁流程后或专用小节），说明同版规划下第 1 次已核实 `signature_gaps` 由内核自动直退 `2-contract`（不占协调人回合），第 2 次会以“第 2 次上报合同签名缺口”唤醒协调人；协调人需核查是合同端漏补签名还是门禁端过度索要内部私有细节，据此给 `2-contract` 或 `3-gate-pre` 发返工；`auto_signature_rewinds` 与 `signature_gaps` 只在 `1-plan` 重新交付后重置，并保留既有全部 token（`draft/tombstone.json`、`draft/repo-bounce.json`、`draft/ballot.json`、`CHECK_FACTS_AND_START`、`OWNER_REWORK_STAGE`、`GRANT_BUDGET_AND_EXEC`、`STOP_TASK`、`--choice`、`extra_attempts` 等）。
- `ts/packages/hub/src/constants.ts`：
  - `ROLE_EXTRA_OUTPUT.contract` 追加 `draft/contract-meta.json` 的 `surface_policy`/`public_surface` 说明（保留现有 `contract.md`、`gate_compat`、`downstream_notes` 原文）。
  - `ROLE_EXTRA_OUTPUT.gate` 追加 `gate_pre_status`、`bound_surface_ids`、`signature_gaps`、`BLOCKED_SIGNATURE_GAP` 说明与“不得新增合同未冻结的公开导出符号”（保留现有 `static_tests`/`dynamic_tests`/`positive_patch_file`/`-999`/`__STUB__` 原文与 `GATE_CONTRACT_CHECKS_EXTRA_OUTPUT`）。
  - `ROLE_EXTRA_OUTPUT.audit` 追加 `public_surface`/`bound_surface_ids`/`内部实现细节` 检查要求（保留现有 `draft/review.json` 原文）。
  - `OUTPUT_SPECS.coordinator` 在现有字符串末尾追加一句（不得删除或改动既有字符）：说明第 2 次 `signature_gaps`（`BLOCKED_SIGNATURE_GAP`）唤醒时核查合同漏签名还是门禁索要私有细节，`auto_signature_rewinds` 与 `signature_gaps` 在 `1-plan` 重交后重置。`OUTPUT_SPECS` 其余键可不动。
- `ts/packages/hub/src/prompt.ts`：
  - `turnPrompt` 的“交差”清单：contract 行补 `contract-meta.json`（`surface_policy`、`public_surface`、`gate_compat`、`downstream_notes`）；gate 战前行补 `gate_pre_status`、`bound_surface_ids`、`signature_gaps`。
  - `contractParts` 追加合同端公开契约面说明（含 `surface_policy`、`public_surface`、`FROZEN_PUBLIC_SURFACE`、`EXISTING_ENTRYPOINTS_ONLY`、`CLI_OR_HTTP_SURFACE`、`exact_signature`、`PS-1`、`## Public surface`、`contract-meta.json`）；若 `ts.contract.public_surface` 存在则列出 policy 与条目摘要。
  - `gateParts` 战前分支追加签名缺口协议说明（含 `gate_pre_status`、`BLOCKED_SIGNATURE_GAP`、`signature_gaps`、`bound_surface_ids`、`dod_id`、`normative_quote`、`missing_aspect`、`EXPORT_NAME`、`PARAM_OR_OPTION_SHAPE`、`RETURN_PAYLOAD_SHAPE`、`ERROR_CLASS_OR_CODE`、`ENTRY_MODULE_PATH`、`public_surface`、`合同未冻结的公开导出符号`）；保留 T109 既有全部令牌（`gate_probe`、`run_bun_probe`、`run_node_test_probe`、`make_vitest_pipeline`、`dynamic_tests`、`positive.patch`、`marker_present`、`__STUB__`、`-999`、`assert_case`）。
  - `auditParts` 一审（`4-audit-pre`）追加公开契约面复核要求，必须含令牌 `public_surface`、`bound_surface_ids`、`内部实现细节`、`公开契约面`。
  - `coordinatorParts` 追加“公开契约面签名缺口（内核）”一节（每回合都输出，使运行时协调人提示词恒定含令牌 `signature_gaps`、`BLOCKED_SIGNATURE_GAP`、`auto_signature_rewinds`、`第 2 次`），说明首次由内核自动直退 `2-contract`、第 2 次由协调人分诊是合同漏签名还是门禁索要私有细节；若 `ts.signature_gaps` 存在则逐条列出缺口摘要。
  - 既有 T106/T108/T109 提示词断言与 `turn-policy.test.ts` 的既有断言全部保持通过，只能追加不能删改旧 token。

### B8 测试与验收矩阵（新增/扩展测试属于交付物）
- 新增 `ts/packages/hub/test/public-surface-gate.test.ts`，至少包含以下真实路径用例（用临时 git 仓库 + 真实 `Hub`/`Engine`/`REAL_DEPS`；禁止用影子实现替代业务逻辑；只在临时仓库/时钟等边界做夹具）：
  1. **真实 `acceptContract` → `derive-json` → `validate`**：构造含 `definition_of_done` 与 Scope 的合法合同 Markdown，经 `acceptContract(..., REAL_DEPS)` 提交带 `surface_policy: "FROZEN_PUBLIC_SURFACE"` 与 `public_surface`（`entry_path` 指向基线已有文件至少一条、以及 Scope `allowed_new_files` 新文件至少一条）的 output：返回 `[]`；`.agent/plans/<key>.v1.md` 恰有一个 `## Public surface` 且位于 `## Gate Compat`/`## 站主决定` 之前，条目行与 `renderPublicSurfaceSection` 输出逐字一致；`ts.contract.public_surface` 满足 `{policy, items}` 且 items 四键齐全；派生 `.json` 存在且真实 `validate` 退出 0；`normativeContractSha256` 在改写 `exact_signature` 后变化、在追加 `## Rework` 后不变。
  2. **Surface 拒绝面**：只给 `surface_policy` 或只给 `public_surface` → 拒收；`FROZEN_PUBLIC_SURFACE` + 空数组 → 拒收；重复 `PS-1` → 拒收；`entry_path` 既不在 `base_head` 也不在 Scope → 拒收且消息含该路径；`exact_signature` 含 `{ return 1; }` 或代码围栏或 4 行 → 拒收；`CLI_OR_HTTP_SURFACE` + 空 `public_surface` 被接受且导出扫描不执行；无新字段的旧合同仍被接受且 `ts.contract` 无 `public_surface` 键。
  3. **`positiveCheck` 防脑补**：合同 `public_surface` 冻结 `export function parseConfig(...)`；`positive.patch` 多导出 `export function parseConfigInternalHelper(...)` → `positiveCheck` 返回含逐字退回原因的结果并点出 `parseConfig` 与 `parseConfigInternalHelper` 不是整词误匹配；只新增冻结导出、基线已有导出或非 `export` 局部函数（及测试文件）时放行；`EXISTING_ENTRYPOINTS_ONLY` 场景同样扫描；`CLI_OR_HTTP_SURFACE` 与旧合同不扫描。
  4. **`acceptGatePre` 防脑补与完整回滚**：在 G1 夹具（可复用 `gate-pre-sentinel.test.ts` 的 `setupFixture`/`fakeBaselineDeps` 模式）上让门禁提交含未冻结导出的 `positive.patch`，`acceptGatePre` 拒收且消息含逐字原因；失败后 `ts.oracle` 恢复进入前值（原无则无键）、oracle ref 恢复/删除、`workspaces.gate.commit` 恢复、合同版本与 `base_sha` 恢复为 `baseHead`、门禁 worktree `HEAD` 回到 `baseHead` 且基准测试文件回到未跟踪新增状态；同一夹具里只含冻结导出与非导出辅助函数时通过。另验证 `acceptGatePre` 对 `bound_surface_ids` 格式错/引用不存在编号、`READY` + 非空 `signature_gaps`、`gate_pre_status: "BLOCKED_SIGNATURE_GAP"` 走 `acceptGatePre` 均在任何 commit/ref 产生前拒收。
  5. **`validateSignatureGaps` 反查**：伪造不存在 `dod_id` → 拒收；编造规范正文没有的 `normative_quote`、只出现在 `## Rework` 动态节的文字 → 拒收；`gap_detail` 含代码围栏/超 2 行/超 240 码点 → 拒收；长度 0 或 7 条、额外键、错枚举 → 拒收；真实 DoD + 规范原文子串 + 合法 `gap_detail` → 返回五键规范化数组。
  6. **`workerJob` 阻塞分支（真实 Engine）**：用真实 `Engine` + 可控 runner/worktree 夹具（不调真实模型）让 `3-gate-pre` 交回带合法 `BLOCKED_SIGNATURE_GAP` + `signature_gaps` 的输出（分别用信件 `type: "阻塞"` 与 `交付` 各跑一次）：不产生 oracle commit/ref，不调用 `acceptGatePre`（可用探针/夹具证明合同与 gate worktree HEAD 未变）；`ts.signature_gaps` 等于核实后的缺口；evidence 目录存在 `signature-gaps-*.json` 且 `JSON.parse` 后与输入缺口五字段逐条相等；阶段 `3-gate-pre` 为 `paused`、`last_letter: "阻塞"`、`fields["内核核验"]` 含 `已核实 1 处公开契约面签名缺口（signature_gaps）`；协调人收件箱新增该信；账本新增 `gate_pre.signature_gap_reported`。对伪造 DoD/原文的缺口：同一会话 `redeliver` 一次，第二次仍不过时阶段 `failed`、`内核核验` 含 `未通过`、无 `ts.signature_gaps`、无 oracle。
  7. **自动直退闭环**：`routineMoves` 是纯函数（对 `ts` 不写入 `auto_signature_rewinds` 或 `signature_gaps`）：`signature_gaps` 非空 + `auto_signature_rewinds` 缺省时对 `gate-sonnet` 的 `3-gate-pre` 信（`阻塞` 与 `交付` 各一次）返回唯一 `返工 → 2-contract` 且 move 带 `signature_gap_auto: true`；`auto_signature_rewinds: 1n` 时返回 `[[], 逐字原因]`。真实 `Engine.route`（用 `hub-it06.test.ts` 的 `new Engine(hub, null, task, {...REAL_ENGINE_DEPS})` 夹具并预置 `2-contract` 阶段 `delivered`、`signature_gaps`、合同 validated 状态）首次成功投递后 `ts.auto_signature_rewinds` 变 `1n`、账本出现 `route.signature_gap_rewind`、`2-contract` 任务书含标题 `## 返工的原因：战前门禁核实发现公开契约面签名缺口` 与全部缺口字段及重交指令；人为让 `guard` 拒收（如 `2-contract` 设为 `assigned` 忙态）时返回失败原因且 `auto_signature_rewinds` 仍为 `0n`、无该账本事件。`renderRoutineBrief` 对同版第 2 次（`auto_signature_rewinds: 1n`）不再生成 move；`invalidateAfter(ts, "1-plan")` 后两个键都清空、再次允许首个自动直退。合同端补充重交并被 `acceptContract` 核验通过后 `signature_gaps` 清空、`auto_signature_rewinds` 保留；核验失败时 `signature_gaps` 保持。
  8. **真实 Broker 双角色 terminal mail**：扩展现有 `ts/tests/broker/gate-pre-schema.test.ts` 或新增 `ts/tests/broker/contract-surface-schema.test.ts`，用真实 `ControlDb` + `BrokerAdjudicator` + `issueLaunchTicket` 与 `worker.tool mail_send`：
     - contractor：合法 `draft/contract-meta.json`（含 `surface_policy` + `public_surface`、可含 `gate_compat`/`downstream_notes`）→ `envelope.ok === true` 且 attempt `FINALIZED`；空文件、坏 JSON、数组、未知键、`surface_policy` 错枚举、`public_surface` 错形状/多余键/缺键、`downstream_notes` 非字符串 → `VALIDATION_REJECTED`（retryable）、错误消息含 `draft/contract-meta.json`、attempt 仍 `RUNNING`；`contract-meta.json` 不存在时旧 `contract.md` 路径仍成功。
     - gate-pre：合法 `gate_pre_status`/`bound_surface_ids`/`signature_gaps` → `ok`；错枚举、非数组、`PS-0`/小写编号、缺字段、多余键、字段越界 → `VALIDATION_REJECTED` 且消息含 `draft/gate-pre.json`；既有 T109 的 9 个反例继续全部拒收（不得放宽）。
     - 另验证 Hub `readDraftDeliverable` 对同一份 contractor/gate-pre 草稿的提取结果与 Broker 允许字段一致，畸形 `contract-meta.json` 返回 `null`，`gate-pre.json` 新字段错类型保留给下游拒收。
- 既有测试纪律：不得修改、删除、跳过、放宽 `tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 既有用例断言、`ts/tests/broker` 既有用例断言；允许在 `ts/packages/hub/test/gate-pre-sentinel.test.ts` 与 `ts/tests/broker/gate-pre-schema.test.ts` 追加用例或抽取参数化夹具，但既有断言逐字保留、不得放宽。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/surface.ts`：`export function validateContractPublicSurface(hub: Hub, ts: PyDict, contractMd: string, contractJson: PyDict, output: PyValue): [PyDict | null, string[]]`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/surface.ts`：`export function renderPublicSurfaceSection(policy: string, items: readonly PyDict[]): string`
- PS-3 [EXPORT_SYMBOL] `ts/packages/hub/src/surface.ts`：`export function upsertPublicSurfaceSection(md: string, section: string): string`
- PS-4 [EXPORT_SYMBOL] `ts/packages/hub/src/surface.ts`：`export function checkStubPatchInventedExports(hub: Hub, ts: PyDict, patchText: string): string[]`
- PS-5 [EXPORT_SYMBOL] `ts/packages/hub/src/surface.ts`：`export function validateSignatureGaps(hub: Hub, ts: PyDict, output: PyValue): [PyDict[] | null, string[]]`
- PS-6 [EXPORT_SYMBOL] `ts/packages/hub/src/surface.ts`：`export function gatePreSurfaceProblems(hub: Hub, ts: PyDict, output: PyValue): string[]`

## Steps
1. 只读预检：逐项核对 Repository facts 里的文件、符号与行号（`schema.ts` 11 关键字；`accept.ts` 的 `acceptContract`/`acceptGatePre`/`rollbackAfterCommit`；`positive.ts` 的 `positiveCheck`/`positiveRun`/`patchScopeProblems`；`taskstate.ts` 的 `invalidateAfter`/`guardRework`/`routineMoves`/`renderRoutineBrief`；`engine.ts` 的 `workerJob`/`route`/`redeliver`/`isDelivery`；`turn.ts` 的 `readDraftDeliverable`；`adjudicator.ts` 的 contractor 与 gate-pre 分支；`constants.ts`/`prompt.ts` 与 `worker.md`/`coordinator.md`）；发现与合同不符立即停止并在报告里写清文件与行号。
2. 修改 `scripts/hub/schemas/contract.json` 与 `scripts/hub/schemas/gate.json`：只加 B1 列出的可选属性，逐字保持 11 关键字子集、顶层 `required` 与 `additionalProperties: false` 不变；用 `ts/packages/hub/src/schema.ts` 的 `schemaProblems` 口径自查新增节点。
3. 新建 `ts/packages/hub/src/surface.ts`：按 B3.1–B3.5 实现 PS-1..PS-6 六个导出与私有辅助函数（不导出辅助名）；在 `ts/packages/hub/package.json` 的 `exports` 只加 `"./surface": "./src/surface.ts"`；在 `ts` 下执行 `bun install --frozen-lockfile` 刷新安装戳并确认 `git status` 只有 `package.json` 的 exports 变化。
4. 按 B2 修改 `ts/packages/hub/src/turn.ts` 与 `ts/packages/broker/src/adjudicator.ts`：contractor 与 gate-pre 两角色新字段提取、畸形 fail-closed 与错误归因；Broker 保持纯静态（不引入 fs 读合同正文/git）。
5. 按 B4 修改 `ts/packages/hub/src/accept.ts` 与 `ts/packages/hub/src/positive.ts`：`acceptContract` 的声明校验、`## Public surface` 注入与 `ts.contract.public_surface`/成功清 `signature_gaps`；`positiveCheck` 与 `acceptGatePre` 两条路径接入 `checkStubPatchInventedExports` 与 `gatePreSurfaceProblems`，`acceptGatePre` 失败一律走 `rollbackAfterCommit`。
6. 按 B5–B6 修改 `ts/packages/hub/src/engine.ts` 与 `ts/packages/hub/src/taskstate.ts`：`workerJob` 的 `BLOCKED_SIGNATURE_GAP` 专用分支、`guardRework` 放行、`invalidateAfter("1-plan")` 重置、`routineMoves` 自动直退与纯函数约束、`renderRoutineBrief` 缺口专节、`Engine.route` 仅成功投递后计数且仅豁免 `signature_gap_auto` 的返工上限。
7. 按 B7 同步 `scripts/hub/worker.md`、`scripts/hub/coordinator.md`、`ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/prompt.ts`：追加三角色与协调端协议文本、运行时提示词令牌，保留 T106/T108/T109 既有 token 逐字不变。
8. 按 B8 新增/扩展测试：`ts/packages/hub/test/public-surface-gate.test.ts`（或同时在 `gate-pre-sentinel.test.ts` 追加用例，不删改旧断言）、`ts/tests/broker/contract-surface-schema.test.ts`（或扩展 `gate-pre-schema.test.ts`，不删改旧断言）；覆盖真实 `acceptContract`→`derive-json`→`validate`、`positiveCheck` 拒收、`acceptGatePre` 拒收并完整回滚、`workerJob` 阻塞分支、`routineMoves`/`Engine.route` 自动直退、`invalidateAfter` 重置、真实 Broker terminal mail 与 Hub 双路径。
9. 按真实改动逐条核对 `ts/mutations/*.ts.json` 与 `ts/mutations/*.py.json` 锚点：只同步因本片修改而失配的 `old` 为真实新原文，保持 `name`/`file`/`count`/语义不变，不删减、不弱化、不新增条目。
10. 运行 Validation commands（G01、V01–V04），记录每条命令、退出码与输出摘要；确认 `git diff` 只在 Scope 内、无依赖/锁文件/自动生成文件/`dist/` 改动、无不可见字符、无未跟踪临时文件残留。
11. 写执行报告与 state：逐条说明 D01–D12 的证据、偏离（没有就写“无”）、决定与遗留；没有内容的字段写空数组/“无”；遇到合同未定义且必须拍板的行为停止并写明。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t110_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V04（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`

## Definition of done
- D01：红线 1：`contract.json` 只新增可选 `surface_policy`/`public_surface`，`gate.json` 只新增可选 `gate_pre_status`/`bound_surface_ids`/`signature_gaps`；两份 schema 仍只用 11 关键字、顶层 `required` 与 `additionalProperties: false` 不变、无 `oneOf`/`anyOf`/`minItems`/`maxItems`/`minimum`/`maximum`、无新增 schema 文件；证据：G01、V03、V04；目的：旧快照与跨阶段复用零破坏，内核能复核新节点。
- D02：红线 2：Broker `adjudicator.ts` 在 contractor 与 gate-pre 两角色上扩展 `draft/contract-meta.json` / `draft/gate-pre.json` 的纯静态解析与 Schema 校验（空/坏/非对象/未知键/错类型当场可恢复拒收且错误含对应文件名），不含 Git/合同正文/状态机逻辑；Hub `turn.ts` 对同一草稿提取一致字段，`contract-meta.json` 畸形即返回 `null`、不退回旧文件名；证据：G01、V02、V04；目的：两条交差路径不漂移且在交差瞬间暴露字段错误。
- D03：红线 3+4：`validateContractPublicSurface` 按 B3.1 校验声明（历史缺省兼容、只给一个字段 fail-closed、FROZEN 非空、编号唯一、路径在基线或 Scope、签名长度/行数与代码泄漏检查）；`acceptContract` 把 `## Public surface` 幂等注入 `.agent/plans/<key>.v<N>.md`（同一 section 重复 upsert 逐字节相同、全篇恰一个该标题）并排在 `## Gate Compat`/`## 站主决定` 之前，存入 `ts.contract.public_surface = {policy, items}`；真实 `derive-json` 与 `validate` 退出 0；`normativeContractSha256` 随 `exact_signature` 变化、不随追加 `## Rework` 变化；`signature_gaps` 仅在合同核验与预算全过时清空、失败保留且不动 `auto_signature_rewinds`；证据：G01、V02、V03；目的：执行端与门禁端只读同一份冻结签名，且不破坏机器合同。
- D04：`checkStubPatchInventedExports` 按 B3.3 逐文件/逐 hunk 只扫新增行，识别 TS/JS 声明与 export list 公开别名、Python 顶层公开符号，排除测试文件与 `_` 私有名，按整词匹配基线导出/合同 `public_surface`/合同 `## Behavior contract`/`## Public surface` 正文；`positiveCheck` 与 `acceptGatePre` 两条路径都接入；`acceptGatePre` 拒收时经 `rollbackAfterCommit` 恢复 `oracle`、oracle ref、`workspaces.gate.commit`、合同版本/base_sha 与门禁 worktree HEAD；`CLI_OR_HTTP_SURFACE` 与历史无声明合同不扫描；证据：G01、V02；目的：门禁端不能私自脑补 API 命名并锁入禁改测试，失败不污染状态。
- D05：`validateSignatureGaps` 按 B3.4 校验 1..6 条、五字段形状与越界、真实 `definition_of_done` id、`locateNormalizedSubstring` 规范正文原文反查（动态节不算）、`gap_detail` 代码泄漏与 `target_path_hint` 路径形态；`gatePreSurfaceProblems` 按 B3.5 校验 `bound_surface_ids` 格式与合同对应、`READY` 下 `signature_gaps` 必须为空、`BLOCKED_SIGNATURE_GAP` 不得走 `acceptGatePre`；`acceptGatePre` 在提交 oracle 前拒收这些错误；证据：G01、V02、V04；目的：门禁端不能编造需求退单，也不能引用不存在的公开条目。
- D06：`Engine.workerJob` 对 `suffix === "3-gate-pre"` 且 `gate_pre_status === "BLOCKED_SIGNATURE_GAP"` 的信件（`阻塞` 与 `交付`/`返工完成` 均适用）走专用分支：先 `validateSignatureGaps`；未过时同一会话重交一次、仍不过则阶段 `failed`/`内核核验` 含未通过、不设 `signature_gaps`、不产生 oracle；通过时不调用 `acceptGatePre`、不提交 oracle/ref、不改合同 base_sha，写 `evidence/signature-gaps-<utcCompact>.json`、`ts.signature_gaps = gaps`、阶段 `paused` 且 `last_letter: "阻塞"`、`fields["内核核验"]` 含 `已核实 N 处公开契约面签名缺口（signature_gaps）`、记 `gate_pre.signature_gap_reported` 并把信投递协调人；证据：G01、V02；目的：有效缺口不被当失败，也不伪造门禁通过。
- D07：`guardRework` 对带 `signature_gaps` 的 `2-contract` 放行；`invalidateAfter(ts, "1-plan")` 清空 `signature_gaps` 与 `auto_signature_rewinds`；`routineMoves` 保持纯函数：同版第 1 次对 `gate-sonnet` 的 `3-gate-pre` 信生成带 `signature_gap_auto: true` 的 `返工 → 2-contract`，第 2 次（`auto_signature_rewinds >= 1n`）返回逐字原因 `战前门禁在同一版规划下第 2 次上报合同签名缺口，交协调人分诊（防 2-contract ↔ 3-gate-pre 乒乓循环）`；`Engine.route` 仅在返工信成功投递后把 `auto_signature_rewinds` 加一并记 `route.signature_gap_rewind`，且仅对 `signature_gap_auto` 动作跳过 `MAX_STAGE_REWORKS` 上限；`renderRoutineBrief` 为 `2-contract` 生成标题逐字 `## 返工的原因：战前门禁核实发现公开契约面签名缺口` 的专节，逐条列出 `dod_id`/`missing_aspect`/`target_path_hint`/`gap_detail`/`normative_quote` 并指示在 `draft/contract-meta.json` 与 `contract.md` 钉死签名后重交；证据：G01、V02；目的：首次零协调端回合补签名，第二次防乒乓并唤醒协调端。
- D08：`scripts/hub/worker.md`、`scripts/hub/coordinator.md`、`constants.ts`（`ROLE_EXTRA_OUTPUT` 与 `OUTPUT_SPECS.coordinator` 追加且保留旧 token）、`prompt.ts`（contract/gate-pre/audit/coordinator 运行时提示词）同步 G2 协议；运行时 `turnPrompt` 对 `contract-glm`、`gate-sonnet`（`3-gate-pre`）、`audit-sonnet`（`4-audit-pre`）、`womovie-c8` 分别包含 B7 列出的必需令牌，且 T106/T108/T109 门禁与 `turn-policy.test.ts` 的既有断言零回归；证据：G01、V02、V04；目的：后续各角色实际按新协议交差，运行时不与模板矛盾。
- D09：红线 5 与兼容：`ts/packages/hub/package.json` 只新增 `./surface` 导出（无依赖/锁文件变化）；`ts/packages/hub/src/surface.ts` 存在且不在 `src/index.ts` 桶文件；源码卫生与 `mutation-specs.test.ts` 通过（失配锚点只同步真实新原文，不删减或弱化变异）；证据：G01、V03、scope；目的：候选可集成且不破坏变异追踪。
- D10：验收证据覆盖真实路径：新测试真实跑通 `acceptContract → derive-json → validate`、`positiveCheck` 拒收私造导出、`acceptGatePre` 拒收并完整回滚、`workerJob` 阻塞分支、`routineMoves`/`Engine.route` 自动直退、真实 Broker（`ControlDb`+`BrokerAdjudicator`+`mail_send`）terminal mail 与 Hub 双路径；`G01`、`V01`、`V02`、`V03`、`V04` 退出码全部为 0；证据：G01、V01、V02、V03、V04；目的：闭环由真实调用与自然后果证明，不由纯函数或影子实现冒充。
- D11：不删除、跳过、放宽或弱化任何既有测试（`tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 与 `ts/tests/broker` 既有用例断言）；不修改 `desktop/**`、旧门禁、`schema.ts`、`contract.ts`、`normative.ts`、`dispatcher/src/contract.ts`、`embedded-assets.ts`、`build-identity.ts`、`dist/**`、锁文件；证据：G01、V01、V02、V03、V04、scope、review；目的：扩展类任务零回归且不越界。
- D12：所有修改与新增严格落在 Scope 允许集合内，无未跟踪临时文件或不可见字符残留，`ts.contract.public_surface` 仅在声明有效时存在；执行报告逐项给出 D01–D12 证据、四条全量命令与 G01 的命令/退出码/输出摘要，没有内容的字段写空数组或“无”；证据：scope、review；目的：候选可安全集成且验收可追溯。

## Stop conditions
- 基线、接口、符号或行号与 Repository facts 不符（含 `accept.ts`/`positive.ts`/`taskstate.ts`/`engine.ts`/`turn.ts`/`adjudicator.ts`/`contract.json`/`gate.json`/`constants.ts`/`prompt.ts` 的现状）。
- 必须修改允许范围之外的文件、必须新增/升级依赖或改锁文件、必须手改自动生成文件或重编 `dist/`。
- 真实 `derive-json` 或 `validate` 拒绝注入 `## Public surface` 后的合同，而改动只能落在禁止修改的 `ts/packages/dispatcher/src/contract.ts` 或 `ts/packages/hub/src/normative.ts` 内。
- `rollbackAfterCommit` 无法恢复上述任一状态，或 `schema.ts` 的 11 关键字子集无法表达 B1 的形状。
- 验收要求互相冲突，或出现合同没有定义的业务行为；达到单轮时限。

## Budget
- max_attempts_total: 10（按 task-id 汇总，包括返工版本；调度器跨版本累计，已用掉 0 次、0 秒）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：只读预检 5 分钟、协议与核心实现 20 分钟、测试与必要检查 12 分钟、最终报告与收尾 3 分钟；总计不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D12，列出自检命令（G01、V01–V04）与真实退出码/输出摘要、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；没有内容的字段写空数组/“无”。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有 `test_*.py`、`tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 既有用例断言或 `ts/tests/broker` 既有用例断言。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261224T070816563382Z-owner-5cab11：

> 保留：保持 tests/test_gate_t106_baseline.py 原样，不纳入 T110 Scope，保持 T105/T106/T108/T109 旧门禁零回归。同意协调人对首次已核实 signature_gaps 自动直退的窄豁免处理；请立即向 contract-glm（T110-2-contract）发开工，继续推进 T110。

## Rework（返工第 1 轮，内核追加）

- 基线 `e0a5a237faf1eb345472b6d9146a82e87c85ed94` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

            if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
                return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"
        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
    >           raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
    E           AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n    false,\n+   '这批信不是例行流转：gate-sonnet 的“阻塞”要协调人看'\n-   '内核代办到一半，“返工 → contract-glm（T999-2-contract）”没有发：fixture delivery failure'\n  ]\n"}
    
    scripts\hub\gate_probe.py:605: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t110_baseline.py::test_static_g2_protocol_reaches_role_documents - AssertionError: surface_policy
    assert 'surface_policy' in '你是 {{仓库}} 项目的后台工人，名字是 `{{名字}}`（角色：{{角色}}）。协调人是 `{{协调人}}`，站主是最终拍板人。\n\n本提示词规定你和协调人怎样协作。它优先于仓库 AGENTS.md 的“角色判定”：你不是规划端....md` 与 `draft/state.md`。\n- 同一个思路连续失败 3 次就停止重试：在 `draft/state.md` 记清试过的方法，再通过 `mail_send` 发送 `QUESTION` 或 `BLOCKED`。\n'
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_stub_patch_rejects_invented_exports - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n0 !== 1\n"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_signature_gap_validation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_gate_pre_surface_problems - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_signature_gap_routine_moves_are_pure - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n+ actual - expected\n\n+ 'gate-sonnet 的“阻塞”要协调人看'\n- null\n"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_g2_runtime_prompts_cover_four_roles - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"contract-glm 运行时提示词缺少 surface_policy"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_accept_contract_real_derive_and_validate - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"derive-json 失败：\nWARN  Identity 的 executor 应写成 `provider/model · thinking <级别>`\nWARN  Budget 缺少 max_attempts_total\nWARN  Budget 缺少 max_wall_seconds_per_attempt\nWARN  Budget 缺少 max_wall_seconds_total\n已写入 .agent/plans/t110.v1.json\nWARN  基线提交中没有 AGENTS.md：worktree 基于基线创建，执行器将看不到执行规则\nWARN  .agent/runs/ 尚未被 .gitignore 忽略；prepare 会拒绝运行\nERROR risk_level 必须是 low/medium/high 之一\nERROR authorization.executor 必须包含 local_edit\nERROR 至少需要一个 required 为 true 的检查：没有可独立运行的检查，验收门禁无法通过\nERROR D01 的 evidence 必须是非空字符串数组"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_positive_and_gate_pre_reject_and_rollback - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"checkStubPatchInventedExports is not defined"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_worker_job_signature_gap_branch - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ undefined\n- [\n-   Map(5) {\n-     'dod_id' => 'D01',\n-     'gap_detail' => '合同尚未给出可测函数的完整公开签名',\n-     'missing_aspect' => 'EXPORT_NAME',\n-     'normative_quote' => '冻结 parseConfig 的公开签名',\n-     'target_path_hint' => 'pkg/base.ts'\n-   }\n- ]\n"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_engine_route_counts_and_signature_gap_brief - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n    false,\n+   '这批信不是例行流转：gate-sonnet 的“阻塞”要协调人看'\n-   '内核代办到一半，“返工 → contract-glm（T999-2-contract）”没有发：fixture delivery failure'\n  ]\n"}
    10 failed, 6 passed in 7.65s

- V01：退出码 2 ≠ 期望 0

    packages/hub/src/surface.ts(150,28): error TS2345: Argument of type 'string | null' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/surface.ts(150,56): error TS2345: Argument of type 'string | null' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/surface.ts(155,9): error TS2322: Type 'string | undefined' is not assignable to type 'string | null'.
      Type 'undefined' is not assignable to type 'string | null'.
    packages/hub/src/surface.ts(156,28): error TS2345: Argument of type 'string | null' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/surface.ts(156,56): error TS2345: Argument of type 'string | null' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/surface.ts(224,63): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/surface.ts(307,28): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/surface.ts(308,29): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/surface.ts(309,30): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/surface.ts(310,28): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/surface.ts(396,26): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/surface.ts(397,36): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/surface.ts(474,62): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/surface.ts(547,73): error TS2345: Argument of type 'string | number | bigint | boolean | PyValue[] | PyDict' is not assignable to parameter of type 'string'.
      Type 'number' is not assignable to type 'string'.
    packages/hub/src/surface.ts(593,26): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/turn.ts(546,65): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/turn.ts(547,65): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/turn.ts(588,67): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/turn.ts(589,71): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/turn.ts(590,65): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.

- V03：退出码 1 ≠ 期望 0; 输出未匹配 (?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)

    packages\contracts\test\mutation-specs.test.ts:
    138 |         const found = occurrences(text.split(CRLF).join(LF), item.old.split(CRLF).join(LF));
    139 |         if (found !== (item.count ?? 1)) stale.push(`${name} ${item.name}：原文出现 ${found} 次`);
    140 |       }
    141 |     }
    142 |     expect(activeSpecs).toBeGreaterThan(150);
    143 |     expect(stale).toEqual([]);
                            ^
    error: expect(received).toEqual(expected)
    
    - []
    + [
    +   "hub-r237.ts.json W02 TS 照抄带来的旧对照不去掉：原文出现 0 次",
    + ]
    
    - Expected  - 1
    + Received  + 3
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t110-public-surface-gate-a001-verify-8n4ih4y0\ts\packages\contracts\test\mutation-specs.test.ts:143:19)
    (fail) 变异清单 > 所有 *.ts.json 结构完整，且活跃清单的每条变异原文在目标文件里恰好出现 count 次（缺省 1） [114.78ms]
    
    packages\contracts\test\schemas.test.ts:
    (pass) 契约 Schema 在 strict 下能编译 > contracts/schemas/ 的每一份 [366.99ms]
    (pass) 契约 Schema 在 strict 下能编译 > 仓库根的 plugin-*、quizs-v2-* 与 quizs-prototype-v3.* Schema [252.79ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 215 轮）：carrier 可以不写、写了只认 quizs；别的键照旧不收 [13.91ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 224 轮）：effort_requested 与 effort_effective 每行都要有，取值是非空字符串或 null [0.26ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 238 轮）：assessment 可以不写、可以是 null；是对象时十个键都要有、不多收，读数四个、置信度是数或 null [0.44ms]
    (pass) 契约 Schema 在 strict 下能编译 > integrate（第 240 轮）：integration-preview-v1 的合格与不合格样例 [6.98ms]
    (pass) 契约 Schema 在 strict 下能编译 > hub-reports-v1（第 240 轮）：阶段、报告、证据与变异的形状；目录不在的阶段 report、state、mutation 是 null；多键少键都不过 [9.38ms]
    
    packages\contracts\test\source-hygiene.test.ts:
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > 规则：node:*、@themis/base/* 与 localhttp 内部的相对路径可以，别的不行 [0.60ms]
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > ts/packages/ui/src/localhttp 下的源码照规则导入 [0.87ms]
    (pass) 源码卫生 > 判断规则认得出 BOM、不间断空格、控制字符、行分隔符与替换字符，放过补充平面字符的代理对 [0.09ms]
    (pass) 源码卫生 > ts/packages 与 ts/mutations 里没有看不见的字符 [70.41ms]
    
     11 pass
     1 fail
     11907 expect() calls
    Ran 12 tests across 3 files. [878.00ms]

## Rework（返工第 2 轮，内核追加）

- 基线 `af761da8d8536ff14ce457ac41e1bceaa8ecf365` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
                raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
        
    >       raise GateProbeShortCircuitError(
                f"{TAG_SHORT_CIRCUIT} run_bun_probe 短路（entered={entered}, kind={kind}, err={err_name}/{err_code}, rc={rc}）: {tail}"
            )
    E       gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    E       __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"pyIntOf is not defined"}
    
    scripts\hub\gate_probe.py:607: GateProbeShortCircuitError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t110_baseline.py::test_static_g2_protocol_reaches_role_documents - AssertionError: surface_policy
    assert 'surface_policy' in '你是 {{仓库}} 项目的后台工人，名字是 `{{名字}}`（角色：{{角色}}）。协调人是 `{{协调人}}`，站主是最终拍板人。\n\n本提示词规定你和协调人怎样协作。它优先于仓库 AGENTS.md 的“角色判定”：你不是规划端....md` 与 `draft/state.md`。\n- 同一个思路连续失败 3 次就停止重试：在 `draft/state.md` 记清试过的方法，再通过 `mail_send` 发送 `QUESTION` 或 `BLOCKED`。\n'
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_stub_patch_rejects_invented_exports - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n0 !== 1\n"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_signature_gap_validation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_gate_pre_surface_problems - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_signature_gap_routine_moves_are_pure - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"pyIntOf is not defined"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_g2_runtime_prompts_cover_four_roles - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"contract-glm 运行时提示词缺少 surface_policy"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_accept_contract_real_derive_and_validate - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"derive-json 失败：\nWARN  Identity 的 executor 应写成 `provider/model · thinking <级别>`\nWARN  Budget 缺少 max_attempts_total\nWARN  Budget 缺少 max_wall_seconds_per_attempt\nWARN  Budget 缺少 max_wall_seconds_total\n已写入 .agent/plans/t110.v1.json\nWARN  基线提交中没有 AGENTS.md：worktree 基于基线创建，执行器将看不到执行规则\nWARN  .agent/runs/ 尚未被 .gitignore 忽略；prepare 会拒绝运行\nERROR risk_level 必须是 low/medium/high 之一\nERROR authorization.executor 必须包含 local_edit\nERROR 至少需要一个 required 为 true 的检查：没有可独立运行的检查，验收门禁无法通过\nERROR D01 的 evidence 必须是非空字符串数组"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_positive_and_gate_pre_reject_and_rollback - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n2 !== 1\n"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_worker_job_signature_gap_branch - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ undefined\n- [\n-   Map(5) {\n-     'dod_id' => 'D01',\n-     'gap_detail' => '合同尚未给出可测函数的完整公开签名',\n-     'missing_aspect' => 'EXPORT_NAME',\n-     'normative_quote' => '冻结 parseConfig 的公开签名',\n-     'target_path_hint' => 'pkg/base.ts'\n-   }\n- ]\n"}
    FAILED tests/test_gate_t110_baseline.py::test_dynamic_engine_route_counts_and_signature_gap_brief - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=ReferenceError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"pyIntOf is not defined"}
    10 failed, 6 passed in 8.01s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/surface.ts(67,18): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(73,24): error TS18048: 'inner' is possibly 'undefined'.
    packages/hub/src/surface.ts(92,18): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(102,10): error TS18048: 'name' is possibly 'undefined'.
    packages/hub/src/surface.ts(102,40): error TS2322: Type 'string | undefined' is not assignable to type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(112,10): error TS18048: 'name' is possibly 'undefined'.
    packages/hub/src/surface.ts(112,40): error TS2322: Type 'string | undefined' is not assignable to type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(150,9): error TS2322: Type 'string | undefined' is not assignable to type 'string | null'.
      Type 'undefined' is not assignable to type 'string | null'.
    packages/hub/src/surface.ts(151,28): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(151,49): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(157,9): error TS2322: Type 'string | undefined' is not assignable to type 'string | null'.
      Type 'undefined' is not assignable to type 'string | null'.
    packages/hub/src/surface.ts(158,28): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(158,49): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/surface.ts(595,26): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/taskstate.ts(407,21): error TS2304: Cannot find name 'pyIntOf'.


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：attempt-001 的 G01 为 10 failed/6 passed、V01 为 31 条错误；attempt-002 的 G01 仍为 10 failed/6 passed、V01 降至 14 条，失败数严格下降且无回归，上一轮候选可继续修补。
- 已证伪路径（禁止重走）：
  - attempt-001（G01）：首轮仅完成部分协议实现，提前收尾且未实跑验收，positive 路径缺少导入。（证据：__THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"ReferenceError","errCode":"","msg":"checkStubPatchInventedExports is not defined"}）
  - attempt-002（V01）：第二轮沿用候选修补，但新增 pyIntOf 调用未导入，且 D06–D08/D10/D12 仍未完成。（证据：packages/hub/src/taskstate.ts(407,21): error TS2304: Cannot find name 'pyIntOf'.）
