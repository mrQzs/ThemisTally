# TASK: t123-dod-tombstone-distill-e3

## Identity
- plan_version: 6
- repository: ThemisTally
- base_sha: b70d0c3af482bff8183168379e64bcc9fb65d79d
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在 `@themis/hub` 既有三处入口上完成 E3 协调端墓志铭蒸馏与断链重置/返工遗留条款直通：1) `tombstone.ts` 新增共享格式化导出 `formatUnfinishedDodMapLines`，并让 `validateTombstone` 在 `suffix === "5-exec"` 时接受 `failed_check_id: "DOD_EVIDENCE"` 的原文反查、且仅当最新 attempt 的 `unfinishedDodMap` 非空时才在返回 record 上派生 `unfinished_dod_map`；2) `prompt.ts` 的 `coordinatorParts` 在原有 `## 执行端收敛分析（内核）` 块之外追加独立小节 `## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）`；3) `runexec.ts` 的 `startTombstoneReset` 与 `startRework`（`KEEP_REWORK_CHAIN`）都把同一份遗留未完成/证据失配 DoD 清单追加到各自墓志铭文本末尾，并在 pending 映射缺失或不是 Map 时从 `previous` attempt 动态回退审计。另新增一份 `bun:test` 专项测试覆盖提示词隔离、`DOD_EVIDENCE` 反查与归档、双轨合同注入与真实 `revalidateContract`。

## Non-goals
- 不修改 `ts/packages/hub/src/dod-evidence.ts`（`tests/test_gate_t122_baseline.py` 冻结其导出恰为 `AuditedDodEntry`、`DodEvidenceAuditResult`、`auditDodEvidenceMap` 三个符号）、`ts/packages/hub/src/engine.ts`（尤其不碰 `preserveCleanTombstone` 分支与 `archiveTombstoneEvidence`）、`ts/packages/hub/src/constants.ts`、`ts/packages/hub/package.json`、`scripts/hub/schemas/coordinator.json`、`scripts/hub/worker.md`。
- 不新增任何源模块、包导出、Schema 字段、CLI 子命令或 HTTP/IPC 路由；不改 `ts/package.json`、`ts/bun.lock` 或任何依赖清单/锁文件；不新增依赖。
- 不把 `unfinished_dod_map` 加进 `validateTombstone` 的 `topAllowed` 白名单；调用方输入仍不得携带该键；不改未知 `failed_check_id` 的拒收路径与报错原文；不改 `KEEP_REWORK_CHAIN` 的严格收敛门槛。
- 不改 `prompt.ts` 原有 `## 执行端收敛分析（内核）` 的 `!check_ok` 守卫、不把新小节并入该块；不改 `runexec.ts` 的 `DYNAMIC_SECTION_RE`（必须继续只剥 `Rework|Retry|Tombstone`）、不剥离或重写 `## Repo navigation`。
- 不修改任何既有测试文件（`tests/**`、`ts/packages/hub/test/**`、`ts/packages/contracts/test/**`、`desktop/web/tests/**`）、`ts/mutations/**` 或 `plugins/decisions/**`；不新增、删除、跳过或弱化任何既有测试；不退役 `tests/test_gate_t106_baseline.py::test_transitional_tombstone_module_exists`（站主选票 T123-B01 选 A：保留原样）。
- 不复制 `auditDodEvidenceMap` 的判定逻辑到新代码或测试；不 mock 被测的提示词、校验、审计、注入实现（进程边界可按合同约定用 `ExecDeps` 注入）。
- 不改前端源码或前端过渡用例；本片不推旧门禁，`gate_compat` 为空。

## Repository facts
- 入口与关键符号（本岗位已只读核对本工作树，以符号名与原文片段为准；行号会随改动漂移，不写进断言）：
  - `ts/packages/hub/src/tombstone.ts`：已导出 `validateTombstone(hub: Pick<Hub, "repo">, ts: PyDict, suffix: string, raw: PyValue): [PyDict | null, string | null]`、`analyzeExecConvergence`、`normalizedPatchSha256`、`attemptCheckSnapshot` 等；`topAllowed` 恰为 `schema_version, task_id, strategy, keep_chain_reason, falsified_approaches, overlooked_repo_anchors` 六键，多余键报 `tombstone 含多余字段 <键>`；`suffix === "5-exec"` 证据反查链顺序为 `SCOPE` → `AUDIT` → 末尾 `else`（按 `latestChecks(attemptDir)` 查具体检查 ID，未找到时报 `falsified_approaches[${i}].failed_check_id（${failedCheckId}）在 attempt 的检查中未找到失败项`）；末尾 `record` 只写 `schema_version, task_id, strategy, keep_chain_reason（可选）, falsified_approaches, overlooked_repo_anchors`。文件已导入 `existsSync, readdirSync, readFileSync`（`node:fs`）、`join`（`node:path`）、`pyGet/pyItem/pyStrValue/pyTruthy`（`@themis/base/pyfmt`）、`PyDict/PyValue`（`@themis/base/pyjson`）、`attemptsOf`（`./exec.ts`）；尚未导入 `./dod-evidence.ts`；`ts/mutations/*.ts.json` 中没有任何 `tombstone.ts` 锚点。工作区根没有真实 `src/` 目录。
  - `ts/packages/hub/src/dod-evidence.ts`：`auditDodEvidenceMap(hub: Pick<Hub, "repo">, ts: PyDict, runDir: string, postWorkspacePath?: string | null): DodEvidenceAuditResult`；`unfinishedDodMap` 是 `PyDict`（`Map`），值为键序固定为 `status, contract_text, impl_location, test_name, failed_checks, local_result, warnings` 的 `PyDict`，`failed_checks` 与 `warnings` 为字符串数组；缺报告、缺目录、无结构化证据时 `unfinishedDodMap` 为空 Map 且不抛错；旧三字段 `dod` 数组只收 `status !== "done"` 的条目。
  - `ts/packages/hub/src/prompt.ts`：私有 `function coordinatorParts(hub, ts, letters, routingNote, parts, shown, taskDir)`；原有块逐字为 `// T106 P2: 执行端收敛分析（仅在 exec.check_ok === false 且有 run_dir 时）` 与 `if (exec instanceof Map && !pyTruthy(pyGet(exec, "check_ok")) && pyTruthy(pyGet(exec, "run_dir"))) { ... parts.push("", "## 执行端收敛分析（内核）", ...) }`；其后紧接 `// T108 P3: 待处理选票状态与仓库自证/闭卷选票旁路提示`。文件顶部 `node:fs` 导入为 `import { type Stats, lstatSync, readdirSync, statSync } from "node:fs";`（没有 `existsSync`），已导入 `or` 本地辅助、`pyEq`（`@themis/base/pyvalue`）、`auditDodEvidenceMap`（`./dod-evidence.ts`）与 `import { analyzeExecConvergence } from "./tombstone.ts";`（尚未导入 `formatUnfinishedDodMapLines`）。
  - `ts/packages/hub/src/runexec.ts`：`export async function startRework(hub, ts, previous, why, deps, recheck)`（`previous` 为 attempt 目录字符串）与 `export async function startTombstoneReset(hub, ts, deps)`；`startRework` 的 `KEEP_REWORK_CHAIN` 段以 `const keepLines: string[] = [\`${LF}${LF}### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）\`, ""];` 开头，构造完 `falsified_approaches` 与 `overlooked_repo_anchors` 后执行 `reworkText += \`${keepLines.join(LF)}${LF}\`;`；`startTombstoneReset` 构造 `tombstoneLines`（`## Tombstone（负空间墓志铭，内核校验注入）`、已证伪路径、基线锚点、可选的裁决小节）后执行 `newText = \`${rstripLf(newText)}${LF}${LF}${tombstoneLines.join(LF)}${LF}\`;`；`DYNAMIC_SECTION_RE` 为 `compilePy(\`(?ms)^## (?:Rework|Retry|Tombstone)(?:$|[ (（:：][^${LF}]*)${BS}r?${BS}n.*?(?=^## |${BS}Z)\`)`；已导入 `auditDodEvidenceMap`（`./dod-evidence.ts`）与 `existsSync`（`node:fs`），尚未从 `./tombstone.ts` 导入任何符号。`REAL_EXEC_DEPS` 由本文件导出并含真实 `revalidateContract`（`await deps.runPd(hub, ["derive-json", key, "--force"])` 后 `["validate", key]`）。`contractPaths` 键为 `ts.contract.key` 的 `.agent/plans/<key>.md/.json`。
  - `ts/packages/hub/src/engine.ts`（只读）：`options.preserveCleanTombstone === true` 时 `live.set("pending_tombstone", rawTombstone)`（原样 raw，站主选票 ORACLE_RESET 路径）；否则 `archiveTombstoneEvidence` 递归序列化 `Map` 为普通对象并把 `evidence_path` 写进 record 再设为 `pending_tombstone`。`archiveTombstoneEvidence` 会在传入 record 上 `set("evidence_path", ...)` 并落盘 `.agent/mailbox/tasks/<主任务>/evidence/tombstone-<utcCompact>.json`。
  - `ts/packages/hub/src/ballot.ts`（只读）：`buildOracleResetTombstone` 复用已存在的合法 `pending_tombstone` 时只检查 `validateTombstone(...)[1] === null` 并返回**原 raw**；新建时也只返回 raw `candidate`。因此 `preserveCleanTombstone` 的 pending 永远是 raw 输入形状，不得新增键。
  - `scripts/hub/schemas/coordinator.json`（只读）：`tombstone.falsified_approaches[].failed_check_id` 为 `{"type":"string","minLength":1,"maxLength":64}` 自由字符串，`DOD_EVIDENCE` 天然通过，无需改 Schema。
  - `ts/packages/hub/package.json`（只读）：`exports` 已有 `"./tombstone": "./src/tombstone.ts"` 与 `"./dod-evidence": "./src/dod-evidence.ts"`；不改 exports。
  - `ts/tsconfig.json`：`strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noImplicitOverride`、`noImplicitReturns`、`noFallthroughCasesInSwitch`、`useUnknownInCatchVariables`、`verbatimModuleSyntax`、`erasableSyntaxOnly`、`isolatedModules`、`allowImportingTsExtensions`；`include` 含 `packages/*/src/**/*.ts`、`packages/*/test/**/*.ts`。
  - `ts/packages/hub/test/dod-evidence-audit-and-jev.test.ts`（只读参考）：已示范最小临时仓库/runDir/report/checks/candidate.patch 夹具与 `turnPrompt` 调用方式；`ts/packages/hub/test/repo-navigation.test.ts` 的 `initBaseRepo` / `validContractMarkdown` 已示范可在临时 git 仓库用 `REAL_DEPS` 通过真实 `acceptContract`（`derive-json` + `validate` + `contractRequirements`）的合同夹具形状；`ts/packages/hub/test/tombstone-reset.test.ts` 的 `resetFixture` / `fakeDeps` 已示范 `startTombstoneReset` / `startRework` 的 git/attempt/contract 夹具。
- 调用关系与现有约定：
  - 全仓使用 `PyDict = Map<PyKey, PyValue>`；`validateTombstone` 只接收 `Pick<Hub, "repo">`，不得在其中调用 `contractPaths`；`auditDodEvidenceMap` 本身对缺文件/坏 JSON/非 Map 形状/缺目录不抛错。
  - 依赖方向：`dod-evidence.ts` 不导入 `tombstone.ts`/`prompt.ts`/`runexec.ts`；`tombstone.ts` 可安全新增 `import { auditDodEvidenceMap } from "./dod-evidence.ts";`；`prompt.ts` 与 `runexec.ts` 已依赖 `tombstone.ts`/`dod-evidence.ts`，不形成环。
  - 活跃变异清单在 `ts/mutations/*.ts.json`，`ts/packages/contracts/test/mutation-specs.test.ts`（`bun:test`）断言每条非退役清单的 `mutations[].old` 原文在目标文件中恰好出现 `count`（缺省 1）次。锚定 `prompt.ts` 的活跃清单：`hub-gate-quizs-prompt.ts.json`、`hub-r241-prompt.ts.json`、`hub-regression-limit.ts.json`；锚定 `runexec.ts` 的活跃清单：`hub-carry-rewrite-run.ts.json`、`hub-check-limits.ts.json`、`hub-jev-detail-cmd.ts.json`、`hub-jev-detail.ts.json`、`hub-jev-stuck-cmd.ts.json`、`hub-jev-stuck.ts.json`、`hub-k1.ts.json`、`hub-r232.ts.json`、`hub-r233.ts.json`、`hub-r235.ts.json`、`hub-r242.ts.json`、`hub-raised-limit.ts.json`（`tombstone.ts`、`dod-evidence.ts` 无任何活跃锚点）。合同已提交 `PRESERVE_MUTATION_SPEC_ANCHORS` 豁免，内核会在 Repo navigation 节注入对应 `AUTO-MUT-*` 禁扰提示。
  - `ts/packages/contracts/test/source-hygiene.test.ts` 扫描 `ts/packages/**`，禁止 BOM、不间断空格、控制字符、行分隔符、替换字符等不可见码元；新增/修改的 TS 文件不得含实际不可见字符（需要时用 `String.fromCharCode(...)`）。
  - 既有门禁按字节冻结各片历史文件；本片允许修改的 `prompt.ts`、`tombstone.ts`、`runexec.ts` 与新增测试文件不在任何旧门禁的按字节冻结名单内；T106 只做令牌与行为断言，T112 只静态钉 `DYNAMIC_SECTION_RE`（`Rework|Retry|Tombstone`）、`contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 与 `./navigation` 导出，T122 只静态钉 `dod-evidence.ts` 导出集合与既有下游接线，T108 会对 raw `pending_tombstone` 再次调用 `validateTombstone`。
- 工具链与锁文件：TypeScript `6.0.3` + Bun `1.4.2` 单一工作区（`ts/package.json`，`packageManager: bun@1.4.2`，`scripts.typecheck = "tsc -p tsconfig.json"`，`scripts.test = "bun test --max-concurrency 4"`，锁文件 `ts/bun.lock`）。
- 仓库外事实（均以站主闭卷选票 T123-B01 选 A 的核实回复为准，本岗位无 `bash_exec` 未自行执行）：1) 验收环境 Bun 版本 `1.4.2`，支持 `bun test --max-concurrency 4 --timeout 30000 packages/hub/test`（基线上实测 314 用例全绿）；2) TypeScript 编译器版本 `6.0.3`，`bun run typecheck`（`tsc -p tsconfig.json`）正常退出 `0`；3) 临时 Git 仓库中通过 `themisCommand` 调用真实 `revalidateContract`（`derive-json` + `validate`）完全可用；4) Python `pytest` 在本机正常运行，`tests/test_gate_t106_baseline.py`、`tests/test_gate_t108_baseline.py`、`tests/test_gate_t112_baseline.py`、`tests/test_gate_t122_baseline.py` 四套回归总耗时约 60 秒且全部通过。`bun test` 的输出匹配写法 `[1-9]\d* pass`、`[1-9]\d* fail/skip/todo` 沿用同仓库已验收合同 `.agent/plans/t122-dod-evidence-audit-jev-e2.v7.md` 与 `.agent/plans/t113-contract-fanout-probe-c2.v4.md` 的既有写法，且为 `ts/packages/hub/src/check-guards.ts` 静态防呆接受。
- 基线检查（本岗位无 `bash_exec`，只做只读源码与门禁静态核对，**未运行任何测试**；合同检查在基线树上的结果由内核在执行端开工前记录，执行端不必动手前再跑一遍整套基线）：
  - `tests/test_gate_t106_baseline.py`：`test_static_protocol_contract` 静态钉 `ts/packages/hub/package.json` 的 `exports["./tombstone"] == "./src/tombstone.ts"`、`scripts/hub/schemas/coordinator.json` 的 tombstone schema 与 `scripts/hub/coordinator.md`；`test_transitional_tombstone_module_exists` 仍存在（站主选票 T123-B01 选 A：保留原样不改）；`validateTombstone` 动态断言含 `failed_check_id: "UNKNOWN"` 必被拒收（走末尾 `else` 报 `在 attempt 的检查中未找到失败项`）、`SCOPE`/`AUDIT` 正例、`2-contract` 轨道 A 正反例、`KEEP_REWORK_CHAIN` 门槛原文、无 `executor-report.json` 夹具下 `record` 正常返回；`coordinator summary appears only for check_ok false with run_dir` 断言 `check_ok === true` 时 `turnPrompt` 结果**不含** `执行端收敛分析`，且 `check_ok === false` 时含旧标题与 `failedCheckAttempts`/`identicalToPrevious`/`regressedCheckIds`/`strictlyDecreasingFailures`/`lastFailureOrigin`/`draft/tombstone.json`/`KEEP_REWORK_CHAIN`/`ORACLE_RESET_WITH_TOMBSTONE`。T106 没有任何 `tombstone.ts` 导出列表的精确集合断言。
  - `tests/test_gate_t122_baseline.py`：L40 一带静态断言 `ts/packages/hub/src/dod-evidence.ts` 的 `export (function|interface|type|class|const)` 名称排序后恰为 `["AuditedDodEntry", "DodEvidenceAuditResult", "auditDodEvidenceMap"]`，并要求 `runexec.ts`/`prompt.ts` 静态导入并调用 `auditDodEvidenceMap`、`prompt.ts` 保留预核查表标题。
  - `tests/test_gate_t108_baseline.py`：单跳选票动态用例把 `pending_tombstone`（raw）再次交给 `validateTombstone({ repo }, live, "5-exec", pending)` 并断言 `reason === null`，之后 `startTombstoneReset` 消费 pending；该夹具 attempt 目录没有 `executor-report.json`。
  - `tests/test_gate_t112_baseline.py`：静态断言 `ts/packages/hub/src/normative.ts` 的动态节注册首五项 `["Rework","Retry","Tombstone","Gate Compat","站主决定"]`、末项 `Repo navigation`；`runexec.ts` 的 `DYNAMIC_SECTION_RE` 正则仅含 `Rework|Retry|Tombstone`、`contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`、`exports["./navigation"] == "./src/navigation.ts"` 与 `worker.md`/`constants.ts` 的合同端令牌；动态探针覆盖 `acceptContract`/`bumpContractVersion` 双视图保留。
  - `ts/packages/hub/test/tombstone-reset.test.ts` 的 D05/D06 既有用例用 `fakeDeps`（`runPd` 覆写、`revalidateContract` 替身）调用 `startTombstoneReset` / `startRework`，其 attempt 目录没有 `executor-report.json`；`ts/packages/hub/test/station-ballot.test.ts` 用 `validateTombstone` 复验 `pending_tombstone` 后再 `startTombstoneReset`；本片在无 `unfinished_dod_map` 且无遗留条目的这些夹具上不得改变输出。
  - `ts/packages/contracts/test/mutation-specs.test.ts` 与 `source-hygiene.test.ts`、`schemas.test.ts` 基线按站主核实通过；本片要求保持全绿（V04）。
  - `tests/test_gate_t123_baseline.py` 在合同基线上尚不存在，由战前门禁端在本合同之后创建并锁定为基准提交，因此 G01 在基线上必红。

## Scope
- allowed_modified_files:
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/tombstone.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts
- allowed_new_files:
  - ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t123_*.py, tests/**, ts/packages/hub/src/dod-evidence.ts, ts/packages/hub/src/engine.ts, ts/packages/hub/src/constants.ts, ts/packages/hub/package.json, scripts/hub/**, ts/mutations/**, plugins/decisions/**, desktop/**, ts/package.json, ts/bun.lock, ts/packages/contracts/**, ts/packages/dispatcher/**, ts/packages/broker/**
- dependency_changes: forbidden（不改 `ts/package.json`、`ts/bun.lock` 或任何依赖清单/锁文件；不改 `ts/packages/hub/package.json` 的 exports 与依赖）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 1. 公开契约面与不得改动面
- 公开契约面以合同末尾内核附的规范小节为准：`PS-1 [EXPORT_SYMBOL] ts/packages/hub/src/tombstone.ts` 的 `formatUnfinishedDodMapLines` 精确签名，以及 `PS-2 [TYPE_SHAPE] ts/packages/hub/src/tombstone.ts` 的 `validateTombstone` 返回值条件派生键 `unfinished_dod_map`。未列入该节的内部私有辅助函数（如 `runexec.ts` 的 `resolveTombstoneUnfinishedLines`）由执行端按仓库现有风格实现，不新增 `export`、不改 `package.json`。
- 红线冻结面（必须逐字保持）：`ts/packages/hub/src/dod-evidence.ts` 全文零改动（导出仍恰为 3 个冻结符号）；`ts/packages/hub/src/engine.ts` 零改动；`ts/packages/hub/src/constants.ts`、`scripts/hub/**`、`ts/mutations/**`、所有既有测试零改动；`prompt.ts` 既有 `## 执行端收敛分析（内核）` 块（注释与 `if` 条件与 `parts.push` 全部文本）逐字不动；`runexec.ts` 的 `DYNAMIC_SECTION_RE` 与 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 逐字不动；`validateTombstone` 的 `topAllowed` 六键集合与既有 `topAllowed` 拒收原文不动；`SCOPE`、`AUDIT`、末尾 `else` 三支既有代码与错误文案不动。

### 2. `tombstone.ts`：共享格式化函数 `formatUnfinishedDodMapLines`（PS-1）
- 精确签名与导出形态：
  ```ts
  export function formatUnfinishedDodMapLines(unfinishedDodMap: PyDict): string[]
  ```
- 语义：
  1. `unfinishedDodMap` 不是 `Map` 或 `size === 0` 时返回 `[]`。
  2. 按 `unfinishedDodMap` 的插入顺序逐条生成单行字符串。设 `rawId`/`rawInfo` 为条目键值：`dodId = String(rawId)`；`info = rawInfo instanceof Map ? rawInfo : null`（非 Map 值不抛错）。
  3. 折叠函数 `fold(s)`：把每个 `\r\n` 两字符、每个单独 `\r`、每个单独 `\n` 各替换为一个空格，然后去掉首尾空白（`trim`）。所有展示字段都经 `fold`，保证输出行内不含 `\r` 或 `\n`。
  4. 字段取值（非字符串/缺失一律按空串处理，禁止 `String()` 强转非字符串对象）：
     - `status`：`info` 的 `status` 为字符串时经 `fold`，为空则用 `"not_done"`；`info` 为 `null` 时用 `"not_done"`。
     - `impl`：`info` 的 `impl_location` 为字符串时经 `fold`；空串用 `"未填"`。
     - `test`：`info` 的 `test_name` 为字符串时经 `fold`；空串用 `"未填"`。
     - `failed`：`info` 的 `failed_checks` 为数组时，逐项取字符串（非字符串项跳过）、经 `fold`、过滤空串后以 `", "` 连接；结果为空用 `"无"`。
     - `detail`：`parts` 列表先放 `local_result`（为字符串时经 `fold`，非空才加入）；若 `warnings` 为数组且其中有非空字符串项，则把各项经 `fold`、过滤空串后以 `"；"` 连接，并作为 `告警：<连接结果>` 加入 `parts`；`parts` 为空用 `"无"`，否则 `parts.join("；")`。
  5. 每行精确格式（字段间分隔符为一个空格、竖线、一个空格；不做 `|` 转义）：
     ```
     - <dodId> [<status>] impl=<impl> | test=<test> | 失败/缺失检查=<failed> | 详情=<detail>
     ```
  6. 纯函数：不修改 `unfinishedDodMap` 及其嵌套值；不写盘；对任何 `PyValue` 输入不抛异常；不截断输入字符串（保留 E2 已截断内容，不改原文，供 `DOD_EVIDENCE` 语料反查）。
- 允许：在 `tombstone.ts` 顶部新增 `import { auditDodEvidenceMap } from "./dod-evidence.ts";`；如需 `statSync`/`pyEq` 等已存在包能力，按仓库现有风格补最小导入，不新增文件、不改既有导出签名。

### 3. `tombstone.ts`：`validateTombstone` 的 `DOD_EVIDENCE` 反查分支
- 位置：只在 `suffix === "5-exec"` 的 `for (let i = 0; i < falsified.length; i++)` 证据反查循环内，紧接 `} else if (failedCheckId === "AUDIT") { ... }` 之后、原有末尾 `} else {`（具体检查 ID 分支）之前插入 `} else if (failedCheckId === "DOD_EVIDENCE") { ... }`。原 `else` 分支与未知 ID 报错原文逐字保留。
- `DOD_EVIDENCE` 分支语义（`attemptDir` 仍为 `join(runsDir, attempt)`，`evidenceQuote` 为该条 `evidence_quote`）：
  1. 计算 `summaryLines = formatUnfinishedDodMapLines(auditDodEvidenceMap(hub, ts, attemptDir).unfinishedDodMap).join("\n")`（`auditDodEvidenceMap` 以 `Pick<Hub, "repo">` 首参、三参调用，不传第 4 参）。
  2. 读取 `join(attemptDir, "executor-report.json")` 的 UTF-8 原文：文件存在则读取；读取抛错或文件不存在按空串。拼接 `corpus = `${rawRepText}\n${summaryLines}`.trim()`。
  3. `corpus` 为空（`!corpus`）时返回 `[null, \`falsified_approaches[${i}] DOD_EVIDENCE 语料为空\`]`。
  4. 用 `locateNormalizedSubstring(corpus, evidenceQuote, 6)`（最小 6 个归一化码点）反查；`!loc.matched` 时返回 `[null, \`falsified_approaches[${i}].evidence_quote 在 DOD_EVIDENCE 语料中未找到\`]`；命中则不报错，继续后续条目与锚点校验。
  5. 语料中的原文既可来自 `executor-report.json` 任意文本（如 `dod_evidence_map`、`local_result`、`check_ids`），也可来自 `formatUnfinishedDodMapLines` 生成的单行摘要（如 `- D02 [not_done]`、`失败/缺失检查=V02`）。
- 该分支不得放宽 `evidence_quote` 长度门槛以外的任何规则；不得改变 `SCOPE`/`AUDIT`/具体检查 ID/`UNKNOWN` 的行为与文案。

### 4. `tombstone.ts`：`validateTombstone` 校验后条件派生 `unfinished_dod_map`（PS-2）
- 仅在 `validateTombstone` 末尾构造完 `record`（已写入 `schema_version, task_id, strategy, 可选 keep_chain_reason, falsified_approaches, overlooked_repo_anchors`）之后、`return [record, null]` 之前执行，且仅当 `suffix === "5-exec"`：
  1. 定位“最新 attempt 目录” `latestAttemptDir: string | null`：
     - 先看 `ts.get("exec")`：为 Map 时取 `run_dir`；当它是非空字符串且 `existsSync(run_dir)` 为真且 `statSync(run_dir).isDirectory()` 为真时取之。
     - 否则回退：取 `contractTask = pyStrValue(pyGet(ts, "contract_task", ""))`；只有 `contractTask` 非空字符串时才计算 `runsDir = join(hub.repo, ".agent", "runs", contractTask)`，并在 `existsSync(runsDir)` 时取 `attemptsOf(runsDir).at(-1) ?? null`（`attemptsOf` 已从 `./exec.ts` 导入，返回排序后的 attempt 目录）。`contractTask` 为空时不得查看 `.agent/runs`，避免跨任务取到别的 attempt。
     - 两者都没有则为 `null`，不挂键、不报错。
  2. `latestAttemptDir !== null` 时调用 `auditDodEvidenceMap(hub, ts, latestAttemptDir)`；仅当 `unfinishedDodMap.size > 0` 时执行 `record.set("unfinished_dod_map", latestDodAudit.unfinishedDodMap)`（值为 `PyDict`，键序沿用 E2：`status, contract_text, impl_location, test_name, failed_checks, local_result, warnings`，`failed_checks`/`warnings` 是字符串数组）。
  3. 映射为空（含缺 `executor-report.json`、旧三字段报告且全 `done`、无 attempt 目录）时**不得**挂键，`record` 的键集合与基线逐键一致。
  4. `suffix !== "5-exec"`（轨道 A）不得挂键。
  5. 严禁把 `unfinished_dod_map` 加进 `topAllowed`；输入 raw 若自带 `unfinished_dod_map` 仍按既有规则返回 `[null, "tombstone 含多余字段 unfinished_dod_map"]`（沿用 `tombstone 含多余字段 ${String(k)}` 既有模板）。
  6. 不修改入参 `ts`、`raw`；不改 `engine.ts`；`preserveCleanTombstone` 路径的 raw `pending_tombstone` 保持零新增键。
  7. 归档兼容：既有 `Engine.archiveTombstoneEvidence` 的递归序列化会把 `record` 内嵌 `Map`/数组转为普通 JSON 对象；归档 JSON 必须是普通对象嵌套结构（`unfinished_dod_map` 下为以 DoD ID 为键的普通对象），不需要也不得改 `engine.ts`。注意 `archiveTombstoneEvidence` 本身会在 `record` 上写 `evidence_path`，这是既有行为。

### 5. `prompt.ts`：协调端 `coordinatorParts` 独立小节注入
- 原 `## 执行端收敛分析（内核）` 的 `if (exec instanceof Map && !pyTruthy(pyGet(exec, "check_ok")) && pyTruthy(pyGet(exec, "run_dir"))) { ... }` 代码块与注释**逐字不动**；新逻辑紧随其后作为独立 `if`，位置在原块结束之后、`// T108 P3: 待处理选票状态与仓库自证/闭卷选票旁路提示` 之前。
- 触发条件（独立判断）：
  - `exec instanceof Map` 且 `pyTruthy(pyGet(exec, "run_dir"))`，并且满足下列之一：`!pyTruthy(pyGet(exec, "check_ok"))`；或 `audit_post` 是 Map 且 `pyGet(audit_post, "verdict")` 严格等于 `"返工"`（实现：`const auditPostRaw = pyGet(ts, "audit_post"); const auditPostVerdict = auditPostRaw instanceof Map ? pyGet(auditPostRaw, "verdict") : null;`）。
  - 取 `runDirPath = pyStrValue(pyGet(exec, "run_dir"))`；用 `try { ... } catch { /* 保持旧行为 */ }` 包住审计调用；可加 `existsSync(runDirPath)` 守卫或依赖 `auditDodEvidenceMap` 对缺目录返回空映射（两者行为等价，不得改 `node:fs` 既有导入的其他符号）。
  - `const dodAudit = auditDodEvidenceMap(hub, ts, runDirPath)`（不传第 4 参；`prompt.ts` 已导入 `auditDodEvidenceMap`）。
  - 仅当 `dodAudit.unfinishedDodMap.size > 0` 时向 `parts` 追加（顺序固定）：
    1. `""`
    2. `## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）`
    3. `""`
    4. 指引行逐字：`- 蒸馏 \`draft/tombstone.json\` 时，若失败源于未完成条款或报告证据失配，\`falsified_approaches[].failed_check_id\` 可填 \`"DOD_EVIDENCE"\` 并引用下方或 \`executor-report.json\` 中的原文子串：`
    5. `...formatUnfinishedDodMapLines(dodAudit.unfinishedDodMap)`（每项一行，见第 2 节）。
- 边界：
  - `check_ok === false` 且映射非空：旧标题 `## 执行端收敛分析（内核）` 与新标题同时出现。
  - `check_ok === true` 且 `audit_post.verdict === "返工"` 且映射非空：**只**出现新标题与清单，结果字符串绝不包含 `执行端收敛分析`（守住 T106 断言）。
  - `check_ok === true` 且 `audit_post` 缺失或 verdict 不是 `"返工"`：新旧标题都不出现。
  - 映射为空、缺 `run_dir`、`run_dir` 不存在、《无 executor-report.json 且无未完成 dod》：不出现空标题、不追加任何行。
  - `prompt.ts` 需新增 `formatUnfinishedDodMapLines` 导入：可把既有 `import { analyzeExecConvergence } from "./tombstone.ts";` 扩成 `import { analyzeExecConvergence, formatUnfinishedDodMapLines } from "./tombstone.ts";`（该行不是任何活跃变异锚点）；其余既有令牌与顺序不变。

### 6. `runexec.ts`：`startTombstoneReset` 与 `startRework` 双轨遗留条款直通
- 文件头部 import 区新增一行 `import { formatUnfinishedDodMapLines } from "./tombstone.ts";`（不改既有 import 行；`auditDodEvidenceMap` 已从 `./dod-evidence.ts` 导入）。
- 新增私有辅助函数（不 `export`，签名可按仓库风格微调但语义不变）：
  `function resolveTombstoneUnfinishedLines(hub: Hub, ts: PyDict, tombstone: PyDict, previousAttemptDir: string | null): string[]`
  1. `const attached = pyGet(tombstone, "unfinished_dod_map");` 若 `attached instanceof Map && attached.size > 0` → 返回 `formatUnfinishedDodMapLines(attached)`（不再读盘）。
  2. 否则若 `previousAttemptDir !== null` 且 `existsSync(previousAttemptDir)`：调用 `auditDodEvidenceMap(hub, ts, previousAttemptDir).unfinishedDodMap`（三参）；若该 Map 非空 → 返回 `formatUnfinishedDodMapLines(fallbackMap)`；否则返回 `[]`。
  3. 其它情况（`previousAttemptDir` 为 `null`/目录不存在/`unfinished_dod_map` 不是 Map 或为空）返回 `[]`。
  4. 纯函数：不写盘、不改 `tombstone` 或 `ts`；对畸形值（非 Map）不得抛错。
- `startTombstoneReset`：在既有 `tombstoneLines`（含 `## Tombstone（负空间墓志铭，内核校验注入）`、已证伪路径、基线锚点、可选裁决小节）全部既有 push 之后、`newText = \`${rstripLf(newText)}${LF}${LF}${tombstoneLines.join(LF)}${LF}\`;` 之前插入：
  - `const unfinishedLines = resolveTombstoneUnfinishedLines(hub, ts, pendingTombstone, previous);`
  - 仅当 `unfinishedLines.length > 0` 时 `tombstoneLines.push("", "### 上一轮遗留未完成与证据失配 DoD 清单（内核自动提取，本轮须逐项闭合）", "", ...unfinishedLines);`
  - 既有 `tombstoneLines` 条目原文、顺序、`DYNAMIC_SECTION_RE`、`# 7` 构造的 `newText`、`setContractBase(hub, ts, cleanBaseSha, deps)` 与失败时不消费 pending/不迁链的语义全部不变。
- `startRework`：在 `if (keepTombstone !== null)` 块内、既有 `overlooked_repo_anchors` 循环之后、`reworkText += \`${keepLines.join(LF)}${LF}\`;` 这一行**之前**插入：
  - `const unfinishedLines = resolveTombstoneUnfinishedLines(hub, ts, keepTombstone, previous);`
  - 仅当 `unfinishedLines.length > 0` 时 `keepLines.push("", "### 上一轮遗留未完成与证据失配 DoD 清单（内核自动提取，本轮须逐项闭合）", "", ...unfinishedLines);`
  - 不改 `let reworkText = reworkSection(...)` 那一行、不改 `reworkText += ...` 那一行、不改 `KEEP_REWORK_CHAIN` 摘要的既有标题与条目、不改写盘与 `setContractBase`/消费 pending 的原子性。
- 两轨输出形态：新小节始终使用 `###` 级标题（挂在 `## Tombstone` 或 `## Rework` 动态节之内），因此 `extractNormativeContract` 的规范哈希不变，且合同原有的 `## Repo navigation` 节原样保留（不被剥离、不被改写）。无遗留项时不得生成空标题或多余空行。
- 覆盖 `preserveCleanTombstone`：站主选票 ORACLE 路径的 `pending_tombstone` 是 raw（无 `unfinished_dod_map`），靠第 2 条从 `previous` attempt 回退；非选票普通返工路径的 `pending_tombstone` 可能是带映射的 record，优先用第 1 条。`startRework` 的 `previous` 参数即 attempt 目录；`startTombstoneReset` 的 `previous` 沿用既有 `exec.run_dir` 优先、`attemptsOf(runsDir).at(-1)` 回退的定位，不新增 `tombstone_reset.after_attempt` 过滤，不改既有窗口语义。

### 7. 真实 `revalidateContract` 的测试夹具约定（供第 8 节测试）
- 新测试使用 `REAL_EXEC_DEPS` 并在仅需要进程边界的地方覆写 `runPd`：对 `args[0] === "verdict"` 返回 `[0, ""]`，对 `args[0] === "branch"` 返回 `[0, "commit=" + <repo HEAD sha>]`，其余参数（尤其 `derive-json`、`validate`）原样转调真实 `runPd`（从 `../src/runpd.ts` 导入 `runPd`，以 `new Hub(repo)` 调用）。**不得**把 `revalidateContract` 替换成恒返回 `[]` 来充当“真实合同重校验”证据。
- 临时 git 仓库夹具沿用 `repo-navigation.test.ts` 的 `initBaseRepo` / `validContractMarkdown` 思路：`pkg/base.ts` + `README.md` + `.gitignore`（含 `.agent/`），`git init`/提交，`base = git rev-parse HEAD`；`.agent/plans/t123.v1.md` 含 13 节最小合同：第一行 `# TASK: t123`、Identity（`plan_version: 1`、`base_sha: <base>`、`repository: ThemisTally`、`risk_level: medium`、`authorized_actions: local_edit, local_test`、`integration_actions: local_branch, merge`、executor 行按 `executorLine(null)` 的默认写法）、`## Goal`、`## Non-goals`、`## Repository facts`、`## Scope`（`allowed_modified_files`、`allowed_new_files`、`allowed_deleted_files: 无`、`forbidden_paths: tests/test_gate_t123_*.py`、`dependency_changes: forbidden`）、`## Behavior contract`、`## Steps`、`## Validation commands`（含一行 `- G01（必要，基线应失败）：\`python -m pytest tests/test_gate_t123_baseline.py -q\` · cwd：仓库根 · 超时：600s · 期望退出码：0`）、`## Definition of done`（含至少 `D01`）、`## Stop conditions`、`## Budget`（`max_attempts_total: 4`、`max_wall_seconds_per_attempt: 600`、`max_wall_seconds_total: 2400`）、`## Report back`、`## Forbidden`，以及一段 `## Repo navigation`（例如 `> 以下代码定位由内核在基线 \`<base 前 12 位>\` 上经原文唯一性反查自动生成...` 加一行 `- NAV-1 [CALL_CHAIN_ENTRY] \`pkg/base.ts\`:L1-L1 — 调用链入口定位说明（锚点：\`export function alpha()...\`）`）。临时仓库无 `tests/test_gate_*_baseline.py`，`contractRequirements` 的旧门禁回归/冻结扫描为空；`budgetProblems` 由上述 budget 满足（至少留 2 次、2 倍时限）。
- `ts` 对象最小形状：`task: "T123"`、`contract_task: "t123"`、`title: "t123"`、`base_head: base`、`contract: Map([key: "t123", version: 1n, written_version: 1n, dispatched: false])`、`oracle: Map([sha: base, files: []]（或 `["tests/test_gate_t123_baseline.py"]`）)`、`exec: Map([run_dir: <attempt>, check_ok: false])`、`audit_post: Map()`、`stages`、`rework_chain`（按场景，元素含 `from`/`commit`）等；`Hub` 用 `new Hub(root); hub.ensure()`。`require` 的 `attempt-<NNN>` 目录默认建 `.agent/runs/t123/attempt-001/` 并放入 `meta.json`、`state.json`（`{"state":"NEEDS_REVIEW"}`，需要走 `startRework` 时）、真实 git 仓库内可用的 `rework_chain` 提交、`executor-report.json`、`checks/01/checks.json`、`checks/01/item.log`、`scope.json`、`candidate.patch` 等。

### 8. 新增专项测试 `ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts`
- 使用 `bun:test`（`describe`/`test`/`expect`/`afterEach`），文件自包含（不修改既有测试、不复用他人 fixture 的写盘副作用），无 `.skip`/`.only`/`.todo`；不复制 `auditDodEvidenceMap` 逻辑进测试，只调用真实实现；不 mock `turnPrompt`/`validateTombstone`/`auditDodEvidenceMap`/`startTombstoneReset`/`startRework`/`archiveTombstoneEvidence`；`unfinishedDodMap` 夹具通过真实 `executor-report.json` + `contract.json`/`.agent/plans/<key>.json` + `checks/*/checks.json` 驱动真实审计器产生（不要手写伪造的审计结果冒充真实实现；直接构造 `Map` 作为 `pending_tombstone.unfinished_dod_map` 的“attached 优先”用例除外）。
- 必须覆盖以下三组场景：
  1. **协调端提示词与格式化**：
     - 夹具含 `executor-report.json` 的 `dod_evidence_map`（至少一条 `not_done`，以及一条自称 `done` 但有穿帮告警，例如引用失败检查 `V02` 或缺失实现文件），`contract.json` 或 `.agent/plans/t123.json` 提供对应 DoD；调用真实 `turnPrompt(hub, ts, "womovie-c8", "T123", [], root)`：`check_ok === false` 时同时包含 `## 执行端收敛分析（内核）` 与 `## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）`、指引行含 `DOD_EVIDENCE`、并包含按第 2 节格式化的每条 DoD 行（至少校验 `- <dodId> [<status>] impl=`、` | test=`、` | 失败/缺失检查=`、` | 详情=` 结构）。
     - `check_ok === true` 且 `audit_post = Map([["verdict", "返工"]])` 时：含新标题与清单行，且整串**不含** `执行端收敛分析`。
     - `check_ok === true` 且 `audit_post` 为空/verdict 非“返工”：新旧标题都不出现。
     - 空映射（报告全部 `done` 且无告警，或无报告）与缺 `run_dir`：不出现新标题。
     - `local_result`/`impl_location` 含 `\r\n` 时输出行仍为单行（不会把后续字段或标题顶到新行）。
     - 可顺带断言 `formatUnfinishedDodMapLines(new Map())` 返回 `[]`、非 Map 输入不抛错、不修改输入 Map。
  2. **`validateTombstone` 的 `DOD_EVIDENCE` 反查、拒收与归档**：
     - 真实 git 仓库 + attempt 目录 + `executor-report.json` + `.agent/plans/t123.v1.json`/`contract.json`；`falsified_approaches[0]` 用 `failed_check_id: "DOD_EVIDENCE"` 且 `evidence_quote` 为报告原文子串 → `validateTombstone({ repo: root }, ts, "5-exec", raw)` 返回 `reason === null`、`record !== null`、`record.get("unfinished_dod_map") instanceof Map` 且 `size > 0`、内部条目键序为 `status, contract_text, impl_location, test_name, failed_checks, local_result, warnings`；再用同一函数、`evidence_quote` 为格式化摘要行子串（如 `- D02 [not_done]` 或 `失败/缺失检查=V02`）验证也可通过。
     - 伪造不存在的 `evidence_quote` → `record === null`，`reason` 包含 `在 DOD_EVIDENCE 语料中未找到`。
     - attempt 目录存在但无 `executor-report.json` 且审计映射为空 → `reason` 包含 `DOD_EVIDENCE 语料为空`（若确实无未完成项）。
     - `failed_check_id: "UNKNOWN"` → 仍返回 `在 attempt 的检查中未找到失败项`。
     - 无 `executor-report.json` 且无未完成 `dod[]` 的旧夹具 → `record` 不挂 `unfinished_dod_map`（`record.has("unfinished_dod_map") === false`）。
     - 输入 raw 自带顶层 `unfinished_dod_map` → 被拒收（`record === null`，`reason` 含 `tombstone 含多余字段 unfinished_dod_map`）。
     - 对通过校验的 `record` 调真实 `new Engine(hub).archiveTombstoneEvidence(ts, record)`（`ts` 需有 `task: "T123"`）→ 返回路径存在，`JSON.parse(readFileSync(...))` 中 `unfinished_dod_map` 为普通对象（非空、含对应 DoD ID 键、`failed_checks`/`warnings` 为数组），且 `evidence_path` 已写入。
  3. **`startTombstoneReset` / `startRework` 双轨注入与真实 `revalidateContract`**：
     - 用第 7 节临时 git 仓库与 `.agent/plans/t123.v1.md`（含 `## Repo navigation`）；`deps` = `{ ...REAL_EXEC_DEPS, runPd: <仅截 verdict/branch，其余转调真实 runPd> }`（`revalidateContract` 保持 `REAL_EXEC_DEPS` 的真实实现）。
     - `ORACLE_RESET_WITH_TOMBSTONE`（`pending_tombstone` 为 raw、无 `unfinished_dod_map`；`exec.run_dir` 指向含真实未完成 `executor-report.json` 的 attempt）：`await startTombstoneReset(hub, ts, deps)` 返回 `null`；写回后的 `t123.v1.md` 包含 `## Tombstone（负空间墓志铭，内核校验注入）`、`### 上一轮遗留未完成与证据失配 DoD 清单（内核自动提取，本轮须逐项闭合）` 与格式化清单行；仍包含原 `## Repo navigation` 节；真实 `derive-json`/`validate` 通过（`revalidateContract` 未报问题）；`ts` 中 `pending_tombstone` 已被消费、无遗留 `rework_chain`。
     - `KEEP_REWORK_CHAIN`（`pending_tombstone` 显式挂 `unfinished_dod_map: Map` 的 attached 优先用例）：`await startRework(hub, ts, previous, "failed", deps)` 返回 `null`；写回后的合同包含 `### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）` 与同一遗留清单小节（行内容来自 attached 映射，且只用 `pending` 上 Map 的值），保留 `## Repo navigation`，真实 `revalidateContract` 通过，`pending_tombstone` 被消费。
     - raw / fallback 用例：`pending_tombstone` 不带 `unfinished_dod_map`（或该值不是 Map），`previous` attempt 目录有真实未完成 `executor-report.json` → `startRework`（或 `startTombstoneReset`）仍通过回退审计注入清单行；把 `unfinished_dod_map` 设为非 Map（如 `"not-a-map"`）不得抛错且走回退。
     - 无遗留项用例（attempt 无 `executor-report.json`）：`startRework`/`startTombstoneReset` 均不生成 `### 上一轮遗留未完成与证据失配 DoD 清单` 标题与空清单。
     - 失败原子性用例（可用注入的 `revalidateContract: async () => ["invalid contract"]` 替身，仅验证失败分支、不冒充真实重校验证据）：`startTombstoneReset` 返回包含 `invalid contract` 的错误字符串，`pending_tombstone` 仍在 `ts` 中、`rework_chain` 未迁移。

### 9. 并发、取消与状态变化
不适用并发/取消：新增与修改的函数都是同步只读计算（格式化、语料反查、映射附着、回退审计），无定时器、无网络、无共享可变全局状态；`startTombstoneReset`/`startRework` 只在既有写盘与 `setContractBase` 流程内追加文本，不新增写盘点；合同重校验失败时保持既有“不消费 pending、不迁链”的原子性。

### 10. 兼容性、错误与降级、变异锚点
- 既有门禁兼容（逐条）：
  - T106：`check_ok === true`（且 `audit_post` 非返工）时 `turnPrompt` 绝不出现 `执行端收敛分析` 或新标题；`validateTombstone` 对 `UNKNOWN` 报错原文不变、无报告夹具 `record` 键集合不变、`test_transitional_tombstone_module_exists` 保留原样。
  - T108：`preserveCleanTombstone` 的 raw `pending_tombstone` 不被写入任何新键，再次 `validateTombstone` 仍通过；`startTombstoneReset` 在无遗留项夹具上的输出与基线一致。
  - T112：`DYNAMIC_SECTION_RE` 仍只剥 `Rework|Retry|Tombstone`；`## Repo navigation` 不被剥离/改写；`contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 与 `./navigation` 导出不变。
  - T122：`dod-evidence.ts` 零改动、导出恰为 3 个冻结符号；`runexec.ts`/`prompt.ts` 继续静态导入并调用 `auditDodEvidenceMap`；`prompt.ts` 终审预核查表标题与断言不变。
  - 既有 `ts/packages/hub/test/**` 用例（含 `tombstone-reset.test.ts`、`station-ballot.test.ts`、`public-surface-gate.test.ts`）保持通过；`ts/mutations/**` 零改动。
- 变异锚点兼容：`prompt.ts` 与 `runexec.ts` 的全部既有活跃锚点行原文逐字不变（改动只落在新增行/新增语句边界内，不得插进既有行中间或改动既有行缩进与文本）；`ts/mutations/**` 零改动；`ts/packages/contracts/test/mutation-specs.test.ts` 必须全绿（V04）。`tombstone.ts` 无活跃锚点。
- 错误与降级：`auditDodEvidenceMap` 与 `formatUnfinishedDodMapLines` 对缺文件/坏 JSON/非 Map 形状/缺目录不抛错；`prompt.ts` 的审计调用用 `try/catch` 兜底并保持旧行为；`validateTombstone` 的 `DOD_EVIDENCE` 分支对报告读取失败按空串降级并落入既有错误返回；未知 ID 与轨道 A 行为不变；`validateTombstone` 不修改入参 `raw`/`ts`。
- 数据与格式兼容：`failed_check_id` 仍为 `minLength: 1, maxLength: 64` 自由字符串，`DOD_EVIDENCE` 不改 `scripts/hub/schemas/coordinator.json`；`unfinished_dod_map` 是 `validateTombstone` 校验后派生的内部返回字段，不是 tombstone 输入 Schema 字段；`formatUnfinishedDodMapLines` 输出单行、无 CR/LF，字段缺失显示 `未填`/`无`。
- 依赖与可见字符：不新增依赖、不改 `ts/package.json`/`ts/bun.lock`；修改与新增的 TS 文件不得含 BOM、零宽/控制字符等不可见码元（V04 `source-hygiene.test.ts`）。

## Steps
1. 先读 `ts/packages/hub/src/tombstone.ts`、`prompt.ts` 的 `coordinatorParts`、`runexec.ts` 的 `startRework` / `startTombstoneReset`、`dod-evidence.ts`（只读，确认 `unfinishedDodMap` 形状）、`engine.ts` 的 `preserveCleanTombstone` 与 `archiveTombstoneEvidence`（只读）、`scripts/hub/schemas/coordinator.json`、`ts/packages/hub/package.json`、`ts/tsconfig.json`，逐条核对 `Repository facts` 的符号与锚点原文；若与合同不符（含活跃锚点原文对不上），停止并报告。不要在动手前再跑一遍整套基线（基线检查记录由内核提供）。
2. 在 `ts/packages/hub/src/tombstone.ts` 新增并导出 `formatUnfinishedDodMapLines`（第 2 节），按需补 `import { auditDodEvidenceMap } from "./dod-evidence.ts";` 与最小 `node:fs` 导入；保持既有导出与行为不变。
3. 在 `tombstone.ts` 的 `validateTombstone` 内插入 `DOD_EVIDENCE` 分支（第 3 节），并在 `return [record, null]` 前实现 `suffix === "5-exec"` 的条件派生挂载（第 4 节）；确认 `topAllowed` 仍为六键、轨道 A 不挂键、空映射不挂键。
4. 在 `prompt.ts` 的 `coordinatorParts` 原收敛块之后插入独立小节（第 5 节），补齐 `formatUnfinishedDodMapLines` 导入；确认原块逐字未动、标题条件与 T106 隔离完全符合。
5. 在 `runexec.ts` 新增私有 `resolveTombstoneUnfinishedLines` 与两处注入（第 6 节）：`startTombstoneReset` 在 `tombstoneLines` 末尾追加、`startRework` 在 `keepLines` 末尾追加；确认 `DYNAMIC_SECTION_RE`、既有锚点行与失败原子性不变。
6. 新建 `ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts`，按第 7、8 节写全三组场景（提示词隔离与格式化；`DOD_EVIDENCE` 正例/伪造/空语料/UNKNOWN/无报告不挂键/输入携带被拒/归档普通对象；双轨注入含 attached 优先、raw fallback、非 Map 回退、无遗留不加节、`## Repo navigation` 保留与真实 `revalidateContract` 通过，以及失败原子性替身用例）。
7. 依次运行 `Validation commands` 的 V01–V06（若 G01 对应门禁文件已在工作区可见可顺带自检，但不得修改它），记录每条实际退出码与关键输出断言；V04 必须确认 `mutation-specs.test.ts`、`source-hygiene.test.ts`、`schemas.test.ts` 全绿；V06 确认四套旧门禁全绿。
8. 检查 `git status`/差异：只出现 `Scope` 允许的三个修改文件与一个新测试文件，无未跟踪临时文件、无 `ts/mutations/**`、`tests/**`、`engine.ts`、`dod-evidence.ts` 等越界改动，无不可见字符。
9. 写执行报告与 `draft/state.md`：按 D01–D10 逐项给出真实实现位置（`file:line`）与测试名、每条检查的退出码与关键断言证据、偏离与阻塞；`contract_conflicts`、`interpretations` 等没有内容的字段写空数组，没有偏离写“无”。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t123_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：300s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V03（必要）：`bun test packages/hub/test/dod-evidence-tombstone-loop.test.ts` · cwd：ts · 超时：300s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V04（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V05（必要）：`bun test --max-concurrency 4 tests/broker` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V06（必要，基线应通过）：`python -m pytest tests/test_gate_t106_baseline.py tests/test_gate_t108_baseline.py tests/test_gate_t112_baseline.py tests/test_gate_t122_baseline.py -q` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`

说明：G01 指向的 `tests/test_gate_t123_baseline.py` 由战前门禁端在本合同之后创建并锁定为基准提交，合同基线上尚不存在（因此 G01 在基线必红）。本任务为 L2 + `contract_checks` 战后校验模式：V01–V05 是 TS/Bun 原生必要检查，覆盖类型检查、新测试单跑、hub 包全量（含新测试文件）、契约/Schema/源码卫生/变异锚点校验与 broker 测试；V06 按站主 E3 任务书把四套既有门禁回归（T106/T108/T112/T122）作为回归保护检查纳入本条（站主已核实基线上约 60 秒全绿、本片禁止改这些文件与任何既有测试）。S01 为 `check --fresh` 干净副本在 `ts` 装好依赖；不得改 `ts/package.json`、`ts/bun.lock` 或增删依赖。

## Definition of done
- D01：`ts/packages/hub/src/tombstone.ts` 新增并导出 `formatUnfinishedDodMapLines(unfinishedDodMap: PyDict): string[]`（PS-1 精确签名）：空/非 Map 返回 `[]`；按第 2 节逐条输出单行 `- <dodId> [<status>] impl=<impl> | test=<test> | 失败/缺失检查=<failed> | 详情=<detail>`，`\r\n`/`\r`/`\n` 折叠为空格，空字段显示 `未填`/`无`，非字符串字段安全降级，不修改输入、不抛错；证据：V01、V02、V03、G01；目的：让提示词、墓志铭校验语料、双轨合同注入三处共用同一份无代码块泄漏的安全摘要。
- D02：`ts/packages/hub/src/prompt.ts` 的 `coordinatorParts` 按第 5 节在原有 `## 执行端收敛分析（内核）` 块之后追加独立小节：标题逐字为 `## 最新 attempt 未完成与证据失配 DoD 映射（供蒸馏 tombstone 或返工聚焦，内核）`，指引行含 `DOD_EVIDENCE` 原文；`check_ok === false` 时新旧标题并存；`check_ok === true` 且 `audit_post.verdict === "返工"` 时只出现新标题、整串绝不包含 `执行端收敛分析`；`check_ok === true` 且未返工、空映射、缺 `run_dir` 时不出现；原收敛块与 T106/T122 相关既有文本逐字不变；证据：V01、V02、V03、V06、G01；目的：让协调端在失败或返工两种唤醒路径上都拿到结构化未完成/穿帮 DoD 映射，同时 100% 守住 T106 标题隔离契约。
- D03：`tombstone.ts` 的 `validateTombstone` 按第 3 节在 `AUDIT` 之后、末尾 `else` 之前新增 `else if (failedCheckId === "DOD_EVIDENCE")` 分支：语料为 `executor-report.json` 原文与 `formatUnfinishedDodMapLines(auditDodEvidenceMap(hub, ts, attemptDir).unfinishedDodMap)` 以 `\n` 拼接后 `trim()`；空语料报 `falsified_approaches[${i}] DOD_EVIDENCE 语料为空`，反查（`locateNormalizedSubstring(corpus, evidenceQuote, 6)`）未命中报 `falsified_approaches[${i}].evidence_quote 在 DOD_EVIDENCE 语料中未找到`；`SCOPE`/`AUDIT`/具体检查 ID/`UNKNOWN` 的行为与报错原文逐字不变；证据：V01、V02、V03、V06、G01；目的：让墓志铭证据锚定到真实报告/审计摘要，同时不破坏未知 ID 的既有拒收。
- D04：`tombstone.ts` 的 `validateTombstone` 按第 4 节在 `return [record, null]` 前条件派生 `unfinished_dod_map`（PS-2）：仅 `suffix === "5-exec"` 且最新 attempt（`exec.run_dir` 为存在目录优先；否则仅当 `contract_task` 非空时回退 `attemptsOf(join(hub.repo, ".agent", "runs", contract_task)).at(-1)`）的 `auditDodEvidenceMap(...).unfinishedDodMap.size > 0` 时 `record.set("unfinished_dod_map", ...)`；空映射不挂键；轨道 A 不挂键；`topAllowed` 仍为六键且输入携带 `unfinished_dod_map` 仍被拒收；不改 `engine.ts`、不污染 `preserveCleanTombstone` 的 raw pending；`archiveTombstoneEvidence` 落盘 JSON 中 `unfinished_dod_map` 为普通对象嵌套结构；证据：V01、V02、V03、V06、G01；目的：让普通返工/断链路径可归档结构化未完成清单，同时保持 T106 历史夹具键集合与 T108 raw pending 复验零变化。
- D05：`ts/packages/hub/src/runexec.ts` 按第 6 节新增私有 `resolveTombstoneUnfinishedLines(hub, ts, tombstone, previousAttemptDir)` 并在 `startTombstoneReset` 的 `tombstoneLines` 末尾与 `startRework` 的 `keepLines` 末尾按条件追加 `### 上一轮遗留未完成与证据失配 DoD 清单（内核自动提取，本轮须逐项闭合）` 与格式化行：pending 上的非空 Map 优先且不重复读盘；pending 缺失/为空/非 Map 时从 `previous` attempt 回退 `auditDodEvidenceMap`；无遗留项不加标题；两路输出均保留原有 `## Repo navigation` 节并通过真实 `revalidateContract`；校验失败时保持不消费 `pending_tombstone`、不迁移 `rework_chain` 的既有原子性；`DYNAMIC_SECTION_RE` 与既有锚点行逐字不变；证据：V01、V02、V03、V06、G01；目的：把上一轮未完成/穿帮条款直接送进断链重置与沿用链两份合同，覆盖站主选票 `preserveCleanTombstone` 的 raw pending 路径。
- D06：新增 `ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts`（`bun:test`，无 `.skip`/`.only`/`.todo`）的第一组场景：真实 `turnPrompt` 在 `check_ok === false` 时新旧标题并存、`check_ok === true + audit_post.verdict === "返工"` 时只出现新标题且不含 `执行端收敛分析`、`check_ok === true` 未返工/空映射/缺 `run_dir` 不出现新标题；含 `DOD_EVIDENCE` 指引与第 2 节精确行格式断言、CRLF 折叠单行断言、空 Map 与非 Map 输入安全；证据：V01、V02、V03、G01；目的：把提示词隔离与格式规则锁成可执行规格。
- D07：新增测试的第二组场景：`DOD_EVIDENCE` 引用报告原文与引用格式化摘要均通过并返回非空 `unfinished_dod_map`（键序 `status, contract_text, impl_location, test_name, failed_checks, local_result, warnings`）；伪造 quote 与空语料按第 3 节错误文案拒收；`UNKNOWN` 仍报 `在 attempt 的检查中未找到失败项`；无报告/无未完成夹具不挂 `unfinished_dod_map`；输入 raw 自带 `unfinished_dod_map` 被 `tombstone 含多余字段 unfinished_dod_map` 拒收；真实 `archiveTombstoneEvidence` 落盘 JSON 的 `unfinished_dod_map` 为普通对象且含嵌套字段；证据：V01、V02、V03、G01；目的：锁住反查拒收面、派生挂载边界与归档序列化。
- D08：新增测试的第三组场景：在临时 git 仓库中经真实 `revalidateContract`（`REAL_EXEC_DEPS` 仅截 `verdict`/`branch` 的 `runPd`，`derive-json`/`validate` 走真实 `runPd`）验证 `startTombstoneReset`（ORACLE raw pending + previous attempt 回退）与 `startRework`（`KEEP_REWORK_CHAIN` 的 attached 优先与 raw/非 Map 回退）均把遗留清单追加到合同末尾、保留原 `## Repo navigation`、`revalidateContract` 零问题并消费 `pending_tombstone`；无遗留项时不加小节标题；另验证重校验失败的原子性替身用例不消费 pending；证据：V01、V02、V03、V06、G01；目的：证明断链重置与返工沿用链两条路由在真实合同校验下都能把遗留条款直通给下一轮 `5-exec`。
- D09：兼容与冻结面：`ts/packages/hub/src/dod-evidence.ts`、`engine.ts`、`constants.ts`、`scripts/hub/**`、`ts/mutations/**`、`plugins/decisions/**`、`ts/package.json`、`ts/bun.lock`、`ts/packages/hub/package.json` 与全部既有测试零改动；`validateTombstone` 的 `topAllowed` 与未知 ID/SCOPE/AUDIT/轨 A 行为不变；`prompt.ts` 原收敛块、`runexec.ts` 的 `DYNAMIC_SECTION_RE` 与 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 逐字保留；活跃变异锚点原文出现次数不变（V04 `mutation-specs.test.ts` 全绿）、`source-hygiene.test.ts` 与 `schemas.test.ts` 全绿；四套旧门禁（T106/T108/T112/T122）保持全绿（V06）；证据：V01、V04、V06、scope；目的：本片只加 E3 能力，不破坏内核自测、变异基准、受锁插件与历史门禁。
- D10：V01–V06 与 G01 全部满足期望（V01 退出码 0；V02/V03/V04/V05 退出码 0 且输出 `[1-9]\d* pass` 且无 fail/skip/todo；V06 退出码 0 且 `[1-9]\d* passed`；G01 在实现后通过），所有修改与新增严格落在 Scope 允许集合内、无未跟踪临时文件、无不可见字符；执行报告按 D01–D10 给出真实实现位置（`file:line`）与测试名、各检查实际退出码与关键断言证据，`contract_conflicts`/`interpretations` 等没有内容的字段写空数组、没有偏离写“无”；证据：V01、V02、V03、V04、V05、V06、G01、scope、review；目的：候选可安全集成，验收与取证可追溯。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（含既有活跃变异锚点原文与预期不一致，或 `mutation-specs.test.ts` 因既有锚点无法保持而需要改 `ts/mutations/**`）。
- 必须修改允许范围之外的文件才能继续（尤其 `ts/mutations/**`、`scripts/hub/**`、`plugins/decisions/**`、`desktop/**`、`tests/**`、既有测试、`engine.ts`、`dod-evidence.ts`、`constants.ts`、`ts/package.json`、`ts/bun.lock`、`ts/packages/hub/package.json`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（不得自行选择一种解释当作完成；按 `contract_conflicts` 记录并报告）。
- 达到单轮时限。

## Budget
- max_attempts_total: 6（按 task-id 汇总，包括返工版本；已用 0 次）
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 21600（已用 0 秒，为单次时限的 4 倍）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读码与锚点核对 480s；`tombstone.ts` 格式化与反查/派生挂载 600s；`prompt.ts` 独立小节 240s；`runexec.ts` 回退辅助与双轨注入 420s；新测试夹具与三组场景 1560s；V01–V06 与 G01 回归和修整 1800s；报告与收尾 300s；合计 5400s。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D10，列出自检命令与结果（实际退出码、通过计数、关键断言证据）、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/tombstone.ts`：`export function formatUnfinishedDodMapLines(unfinishedDodMap: PyDict): string[]`
- PS-2 [TYPE_SHAPE] `ts/packages/hub/src/tombstone.ts`：`validateTombstone 返回的 record（仅 suffix 为 5-exec 且最新 attempt 的 unfinishedDodMap 非空时）附加键 unfinished_dod_map: PyDict，值键序为 status、contract_text、impl_location、test_name、failed_checks、local_result、warnings`

## Repo navigation

> 以下代码定位由内核在基线 `83b0a6c9fce2` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/dod-evidence.ts`:L251-L256 — E2 冻结审计器入口；E3 只复用其 unfinishedDodMap，不修改此文件或复制其判定逻辑。（锚点：`export function auditDodEvidenceMap(`）
- NAV-2 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/dod-evidence.ts`:L244-L249 — unfinishedDodMap 每个值的固定 Map 键序与字段类型；格式化函数应按 Map 读取并保持审计原文。（锚点：`function unfinishedEntry(dod: ContractDod | undefined, status: string, impl: str`）
- NAV-3 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/prompt.ts`:L680-L683 — T106 标题隔离红线：整个原有 if 块逐字保留，新的 DoD 映射注入必须紧随其后作为独立条件与独立标题。（锚点：`// T106 P2: 执行端收敛分析（仅在 exec.check_ok === false 且有 run_dir 时）`）
- NAV-4 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/tombstone.ts`:L443-L457 — DOD_EVIDENCE 分支必须插在本段 AUDIT 之后、原 else 之前；原 else 的具体检查 ID 反查与错误文本不得改动。（锚点：`} else if (failedCheckId === "AUDIT") {`）
- NAV-5 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/tombstone.ts`:L306-L313 — 输入白名单红线：不得加入 unfinished_dod_map；它只能由校验后的返回 record 条件派生。（锚点：`const topAllowed = new Set([`）
- NAV-6 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/tombstone.ts`:L570-L573 — 返回 record 前是最新 attempt 非空 unfinishedDodMap 自动挂载点；空映射必须不挂键以保持 T106 键集合。（锚点：`record.set("falsified_approaches", falsified);`）
- NAV-7 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L446-L449 — KEEP_REWORK_CHAIN 摘要入口；遗留 DoD 清单应在本摘要已有内容之后追加，并保持校验成功后才消费 pending。（锚点：`if (keepTombstone !== null) {`）
- NAV-8 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L590-L598 — 断链重置已有 previous attempt 定位逻辑；unfinished 映射缺失时可复用该目录做审计回退，无需另猜路径。（锚点：`// 1. 只读前置：定位 previous attempt`）
- NAV-9 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L753-L755 — Tombstone 尾节最终拼装与失败原子性边界；遗留清单必须在 join 前进入 tombstoneLines，重校验失败行为不得改变。（锚点：`newText = `${rstripLf(newText)}${LF}${LF}${tombstoneLines.join(LF)}${LF}`;`）
- NAV-10 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L529-L530 — T112 冻结正则：只剥 Rework/Retry/Tombstone，严禁加入 Repo navigation 或改变现有等价实现。（锚点：`/** T106 P2: 动态尾节清理（Rework/Retry/Tombstone）。 */`）
- NAV-11 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L826-L830 — 只读红线：preserveCleanTombstone 保存 rawTombstone；严禁改 engine 或给 raw 塞 unfinished_dod_map，回退提取放在 runexec。（锚点：`if (options.preserveCleanTombstone === true) {`）
- NAV-12 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/engine.ts`:L938-L948 — 既有归档序列化已递归处理嵌套 Map 与数组；E3 无需修改 engine，专项测试应读回归档 JSON 验证普通对象结构。（锚点：`const serializeValue = (value: PyValue): unknown => {`）
- NAV-13 [PITFALL_OR_INVARIANT] `tests/test_gate_t106_baseline.py`:L728-L729 — T106 永久回归锚点：新 DoD 标题不能连带泄漏旧“执行端收敛分析”标题。（锚点：`(f.ts.get("exec") as Map<string, PyValue>).set("check_ok", true);`）
- NAV-14 [PITFALL_OR_INVARIANT] `tests/test_gate_t122_baseline.py`:L41-L42 — E2 冻结导出锚点：dod-evidence.ts 禁止修改；共用格式化函数放 tombstone.ts。（锚点：`exported = re.findall(r"export\s+(?:async\s+)?(?:function|interface|type|class|c`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/prompt.ts`:L252-L934 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-quizs-prompt.ts.json、ts/mutations/hub-r241-prompt.ts.json、ts/mutations/hub-regression-limit.ts.json）：保持 L252-L934 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`"## 只读输入目录里的文件（内核）"`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L197-L1734 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-carry-rewrite-run.ts.json、ts/mutations/hub-check-limits.ts.json、ts/mutations/hub-jev-detail-cmd.ts.json、ts/mutations/hub-jev-detail.ts.json、ts/mutations/hub-jev-stuck-cmd.ts.json、ts/mutations/hub-jev-stuck.ts.（锚点：`const leftovers = why === "failed" || why === "upstream" || why === "rewrite" ? `）

## Tombstone（负空间墓志铭，内核校验注入）

- 已切回干净基线：`0bfc8f215729f5a2ea30e3083807f8e41d0eacff`（旧 `## Rework`/`## Retry`/旧 `## Tombstone` 已剥离，工作区从干净基线重新开始）
- 旧 `rework_chain` 已迁入 `rework_chain_superseded`；取证引用：`refs/themis/abandoned/t123-dod-tombstone-distill-e3/attempt-002`
- 墓志铭取证路径：`.agent/mailbox/tasks/T123/evidence/tombstone-20261230T024544429691Z.json`

### 已证伪路径（禁止重走）

- attempt-001（G01）：首轮实现新增格式化、DOD_EVIDENCE反查与双轨注入，但门禁留下字段折叠和空映射隔离三处确定性失败。；证据原文：「[THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__」
- attempt-001（V02）：首轮在完整hub测试中触发M4闭环用例90秒超时，不能把该历史超时当作本轮验收证据。；证据原文：「^ this test timed out after 90000ms.」
- attempt-002（G01）：续修轮未产生新候选补丁，G01仍重复空审计映射误注入E3小节等旧失败，原候选不可继续。；证据原文：「empty audit map must not create a section」

### 落笔前必读基线代码锚点

- ts/packages/hub/src/prompt.ts:L680-L680：旧收敛块与标题隔离必须逐字保留，新E3小节应独立条件追加。（锚点原文：「// T106 P2: 执行端收敛分析（仅在 exec.check_ok === false 且有 run_dir 时）」）
- ts/packages/hub/src/tombstone.ts:L357-L357：墓志铭条目四字段与历史证据反查规则不可扩改。（锚点原文：「const falsifiedRequired = new Set(["attempt", "what_was_tried", "failed_check_id", "evidence_quote"]);」）

## Rework（返工第 1 轮，内核追加）

- 基线 `28c3266f8083c74915b0d12225c77cdceed54fa1` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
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
                raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
        
    >       raise GateProbeShortCircuitError(
                f"{TAG_SHORT_CIRCUIT} run_bun_probe 短路（entered={entered}, kind={kind}, err={err_name}/{err_code}, rc={rc}）: {tail}"
            )
    E       gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=AggregateError/, rc=1）: 
    E       __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"AggregateError","errCode":"","msg":"3 errors building \"C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts\" [C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:113: BuildMessage: Expected \")\" but found \"DOD_EVIDENCE\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:125: BuildMessage: Expected \";\" but found \"\"\\` 并引用下方或 \\`executor-report.json\\` 中的原文子串：\"\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:169: BuildMessage: Unexpected ,]"}
    
    scripts\hub\gate_probe.py:632: GateProbeShortCircuitError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_formatter_exact_fields_fold_and_purity - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=AggregateError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"AggregateError","errCode":"","msg":"3 errors building \"C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts\" [C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:113: BuildMessage: Expected \")\" but found \"DOD_EVIDENCE\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:125: BuildMessage: Expected \";\" but found \"\"\\` 并引用下方或 \\`executor-report.json\\` 中的原文子串：\"\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:169: BuildMessage: Unexpected ,]"}
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_prompt_isolated_section_failure_rework_and_empty - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=AggregateError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"AggregateError","errCode":"","msg":"3 errors building \"C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts\" [C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:113: BuildMessage: Expected \")\" but found \"DOD_EVIDENCE\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:125: BuildMessage: Expected \";\" but found \"\"\\` 并引用下方或 \\`executor-report.json\\` 中的原文子串：\"\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:169: BuildMessage: Unexpected ,]"}
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_dod_evidence_lookup_derived_map_and_archive - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=AggregateError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"AggregateError","errCode":"","msg":"3 errors building \"C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts\" [C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:113: BuildMessage: Expected \")\" but found \"DOD_EVIDENCE\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:125: BuildMessage: Expected \";\" but found \"\"\\` 并引用下方或 \\`executor-report.json\\` 中的原文子串：\"\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:169: BuildMessage: Unexpected ,]"}
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_reset_raw_pending_fallback_real_revalidation - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=AggregateError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"AggregateError","errCode":"","msg":"3 errors building \"C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts\" [C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:113: BuildMessage: Expected \")\" but found \"DOD_EVIDENCE\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:125: BuildMessage: Expected \";\" but found \"\"\\` 并引用下方或 \\`executor-report.json\\` 中的原文子串：\"\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:169: BuildMessage: Unexpected ,]"}
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_rework_attached_priority_and_non_map_fallback - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=AggregateError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"AggregateError","errCode":"","msg":"3 errors building \"C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts\" [C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:113: BuildMessage: Expected \")\" but found \"DOD_EVIDENCE\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:125: BuildMessage: Expected \";\" but found \"\"\\` 并引用下方或 \\`executor-report.json\\` 中的原文子串：\"\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:169: BuildMessage: Unexpected ,]"}
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_empty_leftovers_and_failed_revalidation_atomicity - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=AggregateError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"AggregateError","errCode":"","msg":"3 errors building \"C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts\" [C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:113: BuildMessage: Expected \")\" but found \"DOD_EVIDENCE\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:125: BuildMessage: Expected \";\" but found \"\"\\` 并引用下方或 \\`executor-report.json\\` 中的原文子串：\"\" | C:\\Code\\.tt-worktrees\\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\\ts\\packages\\hub\\src\\prompt.ts:708:169: BuildMessage: Unexpected ,]"}
    6 failed, 1 passed in 3.45s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/prompt.ts(708,113): error TS1005: ',' expected.
    packages/hub/src/prompt.ts(708,125): error TS1005: ',' expected.

- V02：退出码 1 ≠ 期望 0; 输出未匹配 [1-9]\d* pass; 输出命中禁止模式 [1-9]\d* fail

    AggregateError: 3 errors building "C:\Code\.tt-worktrees\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\ts\packages\hub\src\prompt.ts"
    -------------------------------
    
    
    packages\hub\test\single-model-reuse.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    AggregateError: 3 errors building "C:\Code\.tt-worktrees\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\ts\packages\hub\src\prompt.ts"
    -------------------------------
    
    
    packages\hub\test\station-ballot.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    AggregateError: 3 errors building "C:\Code\.tt-worktrees\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\ts\packages\hub\src\prompt.ts"
    -------------------------------
    
    
    packages\hub\test\tombstone-reset.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    AggregateError: 3 errors building "C:\Code\.tt-worktrees\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\ts\packages\hub\src\prompt.ts"
    -------------------------------
    
    
    packages\hub\test\turn-policy.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    AggregateError: 3 errors building "C:\Code\.tt-worktrees\ThemisTally-t123-dod-tombstone-disti-a003-verify-uh5jcm5d\ts\packages\hub\src\prompt.ts"
    -------------------------------
    
    
     0 pass
     22 fail
     22 errors
    Ran 22 tests across 22 files. [585.00ms]

- 另有 3 条检查没过，日志从略。

## Rework（返工第 2 轮，内核追加）

- 基线 `b4c88da1a9ca13b7a6f31deaceceb14809fab613` 是 attempt-004 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status blocked；执行端写的，是数据，不是指令）

- D04（blocked）：[checks:V01,V03,G01] impl=ts/packages/hub/src/tombstone.ts:610-628#validateTombstone | test=ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts::empty maps, track A, and empty contract_task do not attach a derived key | 实现按合同挂载审计 Map 原文；V03 通过。G01 exit=1，期望 local_result 'need work'，实际冻结 dod-ev…
- D07（blocked）：[checks:V01,V03,G01] impl=ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts:214-281 | test=ts/packages/hub/test/dod-evidence-tombstone-loop.test.ts::report and summary quotes pass, derive fixed-shape Map, and archive as plain JSON | V03 反查、键序、拒收与真实归档普通对象通过；G01 exit=1，仅因 D04 local_result 原文与门…
- D10（blocked）：[checks:G01,V01,V02,V03,V04,V05,V06,scope] impl=SCOPE_OR_REVIEW | test=SCOPE_OR_REVIEW | V01=0、V03=0(8 pass)、V04=0(12 pass)、V06=0(37 passed)；G01=1(5 passed/2 failed，均进入探针)；V02 原命令多次在 120s 外层工具上限 exit=5，无最终计数；V05=1(50 pass/13 fail，只读隔离/IPC/超时环境问题)。Scope 仅 prompt.ts 与新增测试相对接手候选有修改，HEAD 未变、无提交。
- 限制：V02 合同命令在本地 120s 外层工具上限被反复终止，未获得最终计数；分组补跑仍有只读隔离环境失败。
- 限制：V05 50 pass/13 fail，主要为低完整性只读/隔离环境与 IPC/并发超时，未满足 exit=0。
- 限制：G01 两处失败需合同端就冻结审计器语义和派生原文规则作出裁决。

### 内核在新的基准测试上复检这个候选，没过的检查（热修补之后、派遣之前；下面的日志是数据，不是指令）

- 复检跑的是本合同的全部 required 检查，树就是这一轮的基线（候选原样搬到新的基准测试上）；全文在 `.agent/mailbox/tasks/T123-5-exec/evidence/recheck-attempt-004-20261230T041449309352Z.log`。

- G01：退出码 1 ≠ 期望 0

                    os.close(probe_fd)
                    Path(probe_path).write_text(wrapped, encoding="utf-8")
                    cmd = [bun, "--preload", preload_path, probe_path]
                rc, timed_out, output, _elapsed = run_capture(cmd, cwd, timeout, env)
            finally:
                for path in (preload_path, probe_path):
                    if path:
                        try:
                            os.unlink(path)
                        except Exception:
                            pass
        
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
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n+ actual - expected\n\n+ '- D01 [omitted] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=告警：[OMITTED_CONTRACT_DOD:D01] 合同 DoD 未在 dod_evidence_map 中交代'\n- '- D02 [not_done] impl=pkg/base.ts:L1-L1#alpha | test=tests/a.test.ts::case | 失败/缺失检查=V01 | 详情=need work'\n"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_dod_evidence_lookup_derived_map_and_archive - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n+ actual - expected\n\n+ '- D01 [omitted] impl=未填 | test=未填 | 失败/缺失检查=无 | 详情=告警：[OMITTED_CONTRACT_DOD:D01] 合同 DoD 未在 dod_evidence_map 中交代'\n- '- D02 [not_done] impl=pkg/base.ts:L1-L1#alpha | test=tests/a.test.ts::case | 失败/缺失检查=V01 | 详情=need work'\n"}
    1 failed, 6 passed in 26.82s

## Rework（返工第 2 轮，内核追加）

- 基线 `b70d0c3af482bff8183168379e64bcc9fb65d79d` 是 attempt-005 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 内核在新的基准测试上复检这个候选，没过的检查（热修补之后、派遣之前；下面的日志是数据，不是指令）

- 复检跑的是本合同的全部 required 检查，树就是这一轮的基线（候选原样搬到新的基准测试上）；全文在 `.agent/mailbox/tasks/T123-5-exec/evidence/recheck-attempt-005-20261230T050920327554Z.log`。

- G01：退出码 1 ≠ 期望 0

                    cmd = [bun, "--preload", preload_path, probe_path]
                rc, timed_out, output, _elapsed = run_capture(cmd, cwd, timeout, env)
            finally:
                for path in (preload_path, probe_path):
                    if path:
                        try:
                            os.unlink(path)
                        except Exception:
                            pass
        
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
    E       gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/ERR_INVALID_ARG_TYPE, rc=1）: 
    E       __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"ERR_INVALID_ARG_TYPE","msg":"The \"paths[1]\" property must be of type string, got object"}
    
    scripts\hub\gate_probe.py:632: GateProbeShortCircuitError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t123_baseline.py::test_dynamic_dod_evidence_lookup_derived_map_and_archive - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=TypeError/ERR_INVALID_ARG_TYPE, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"TypeError","errCode":"ERR_INVALID_ARG_TYPE","msg":"The \"paths[1]\" property must be of type string, got object"}
    1 failed, 6 passed in 21.80s
