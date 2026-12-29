# TASK: t122-dod-evidence-audit-jev-e2

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: c5df45380ffac870ef8acf04d90bba0770a25258
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在 `@themis/hub` 新增纯确定性审计器 `ts/packages/hub/src/dod-evidence.ts`：以合同 `definition_of_done`、`executor-report.json`、`scope.json`、`candidate.patch` 与 `latestChecks(runDir)` 交叉核对执行端自述的每条 `dod_evidence_map`，产出十类客观穿帮告警、逐条 `AuditedDodEntry` 与 `unfinishedDodMap`，同时对旧版三字段 `dod` 报告保持 `hasStructuredEvidence = false`、`warnings = []` 的零误伤。再把同一份审计结果接到两处下游：`runJev("6j-jev")` 把经内核校对的 DoD 证据与告警写进 `executor_report.text`（整串 `<= 4500` 码点）并在 `observations` 附 `dod_evidence_warnings` / `unfinished_dod_ids`，且 Pass 2 `claims_unsupported` 单 DoD 微切片只含本片 DoD 的证据与告警并把命中告警的 DoD 置顶；`7-audit-post` 的 `turnPrompt` 自动注入《执行端 DoD 证据映射预核查表（dod_evidence_map，内核已校对行号与检查结果）》，让终审按 `src/<file>:L<start>-L<end>` 直接读源码。

## Non-goals
- 不改 `ts/packages/hub/src/tombstone.ts`、`ts/packages/hub/src/engine.ts`，不改 `prompt.ts` 的 `coordinatorParts`，不改 `runexec.ts` 的 `startTombstoneReset` / `startRework`；E3 协调端墓志铭蒸馏不在本片。
- 不改 `plugins/decisions/**`（尤其受锁的 `report-screen.json`），不改 `scripts/hub/**`、`ts/mutations/**`、`desktop/**`、`ts/packages/dispatcher/**`、`ts/packages/broker/**`、`ts/packages/contracts/**`、`tests/**` 或任何既有测试文件。
- 不新增依赖、不改 `ts/package.json`、`ts/bun.lock`；`ts/packages/hub/package.json` 只允许追加一行 `"./dod-evidence": "./src/dod-evidence.ts"`。
- 不判断实现是否真正满足业务语义，只做机械核对；告警不是自动判负，也不替代 JEV / 终审。
- 不为报告中多出、合同中没有的 DoD 发明第十一类告警；不修改 E1 的报告采集协议与 `hydrateExecutorReportWithScope`。
- 不改 `packJevStateWithinCap` 的压缩顺序/上限、`computeJevVolumeProfile` / `evaluateCalibratedGating` 的算法与返回键序、`runJev` 记录的 17 键键序或 Pass 1 `context` 键集合。
- 不改 `prompt.ts` 一审 `4-audit-pre` 段的任何既有文本与顺序、不改 `auditParts` 内 `const listed =` 之后的既有卡片顺序。

## Repository facts
- 入口与关键符号（均已在本工作树只读核对，以符号名为准）：
  - `ts/packages/hub/src/exec.ts`：`export function latestChecks(runDir: string): PyValue` 取 `checks/*/checks.json` 按路径排序后的最后一份 `results`，无检查时返回 `[]`；单条结果常见键为 `id`、`status`（`"passed"` 等）、`passed`（布尔，可选）。
  - `ts/packages/hub/src/mutation-quota.ts`：`export function parseCandidatePatchForQuota(patchText: string, changedNonTestFiles: readonly string[]): CandidatePatchStats`，其中 `modifiedRanges: Map<string, Array<[number, number]>>` **只收录传入名单内的文件**（键经 `normalizePosix`：`\`→`/`、去前导 `./`），Hunk 行区间是候选侧新行号 `[start, end]`；`mergeRanges` 已合并重叠区间，但**不**做 ±3 行扩展。
  - `ts/packages/hub/src/normative.ts`：`export function readGitBlobText(repoRoot: string, commitSha: string, relPosixPath: string): string | null`，安全校验后按 git blob 读取，失败返回 `null`。
  - `ts/packages/base/src/pypath.ts`：`export function firstLinkComponent(root: string, rel: string): string | null`，对绝对路径、盘符、`..` 会抛错；返回非空表示该级是符号链接/junction/reparse point。
  - `ts/packages/hub/src/runexec.ts`：`export async function runJev(hub: Hub, ts: PyDict, suffix: string, deps: ExecDeps = REAL_EXEC_DEPS, probeOptions?: JevProbeOptions): Promise<PyDict>`；`6j-jev` 走 `else` 分支：读取 `runDir/executor-report.json`、`scope.json`、`observations.json`、`summary.md`、`candidate.patch` 后构造 `state`（`contract_goal`、`contract_scope`、`definition_of_done`、`contract_markdown`、`exec_summary`、`diff_summary`、`executor_report`、`observations`，有补丁时 `diff_by_file`），随后 `packJevStateWithinCap(state)` 交 Pass 1，再 `runCoarseToFineProbing({ suffix, battery, state, pass1Result, executorReportJson, patchText, settings, ledger, context, ask, deadlineMs, probeWatermark, effectiveReview, nowMs })`。Pass 1 的 `context` 只有 `["task","stage"]`；最终写入 `ts.get("jev").set(suffix, record)` 的 `record` 键序为 `status, reason, answers, battery, battery_version, at, mode, action_flags, gated_blocked, localization_status, heatmaps, hotspots, action_criteria, volume_profile, calibration_downgraded, calibration_downgraded_dims, required_rebuttal_ids`（17 键，T118 静态核对）。
  - `ts/packages/hub/src/jev-two-pass.ts`：`export interface CoarseToFineProbeInput`（`suffix`、`battery`、`state`、`pass1Result`、`executorReportJson`、`patchText`、`settings`、`ledger`、`context`、`ask`、`deadlineMs`、`probeWatermark?`、`effectiveReview?`、`nowMs?`）；私有 `buildDodSliceState(suffix, baseState, sliceEntries, executorReportJson, patchByFile)` 当前已按 `sliceEntries` 过滤 `executor_report.dod_evidence_map` 与 `diff_summary`，但**不重写**继承来的 `executor_report.text` 与 `observations`；私有 `buildDodSlices(input, triggeredDod)` 先按 `evidence` 过滤元数据 DoD，再在 `6j-jev` 且 `executorReportJson` 为 Map 时按 `doneIds` 与合同 DoD 的交集收敛 `candidates`，随后按 `maxSlices = 8` 切 `independent`（前 7）与 `D_REST`；`export async function runCoarseToFineProbing(input)` 先用 `packJevStateWithinCap(call.slice.sliceState)` 再 `ask`，返回键序 `localization_status, heatmaps, hotspots`。本文件顶部注释说明不导入 `runexec.ts`，仅导出冻结符号。
  - `ts/packages/hub/src/prompt.ts`：`export function turnPrompt(hub: Hub, ts: PyDict, agent: string, taskId: string, letters, workspace, ...)`；终审调用私有 `function auditParts(hub: Hub, ts: PyDict, taskId: string, parts: PyValue[], shown: (path: PyValue) => string)`，内有 `const post = stage === "7-audit-post";` 与 `if (stage === "4-audit-pre") { ... }`、`if (stage === "7-audit-post") { ... }`，`const listed = (key, heading) => ...`；`listed("equivalent", "## 门禁端声明的等价变异（逐条复核：改了真的测不出来吗）")` 之后才推等价变异卡片。`audit-forensics.ts` 已有终审工作树解析语义：`ts.get("workspaces")` 取 `post-<runDir 目录名>`，回退 `<runDir 目录名>`，值是含 `path` 的 Map。
  - `ts/packages/hub/src/audit-forensics.ts` 的 `displayCardPath` 约定：展示路径为 `p.startsWith("src/") ? p : "src/" + p`。本仓库根目录没有真实 `src/` 目录，工作区把仓库根展示为 `src/<仓库相对路径>`。
  - `ts/packages/hub/package.json`：`exports` 当前含 `./navigation`、`./audit-forensics`、`./jev-two-pass`、`./check-guards`、`./fanout`、`./mutation-quota`、`./tombstone` 等全部既有子路径；既有门禁只断言个别键的 `get(...)` 值或成员存在，不钉死 `exports` 键集合。
  - `ts/packages/dispatcher/src/instruction.ts` 冻结的执行端 `impl_location` 形态：`相对路径:起始行-结束行#符号名`；纯删文件 `deleted:相对路径`；二进制 `binary:相对路径`；元数据类 `SCOPE_OR_REVIEW`；`test_name` 为 `测试文件相对路径::覆盖该项的测试名称`（元数据类 `SCOPE_OR_REVIEW`）；契约 DoD 的 `definition_of_done[].evidence` 由 `deriveContractJson` 产出为 `string[]`，手写夹具可能是单个字符串或纯字符串 DoD。
  - `ts/packages/dispatcher/src/collect.ts` 的 `hydrateExecutorReportWithScope` 把数组 `dod_evidence_map` 折算为 Map，并由带证据字段的 `dod[]` 派生 Map；审计器仍需独立容忍 Map / 对象数组 / `dod[]` 内嵌证据三种形态。
  - `plugins/decisions/questions/report-screen.json`：`claims_unsupported` 的 `instructions` 明确读取 `executor_report.text`，故仅改 `observations` 或 `dod_evidence_map` 字段不足（本片只读该文件，不改）。
- 调用关系与现有约定：
  - 全仓使用 `PyDict = Map<PyKey, PyValue>` 与 `bigint`；本片不向状态写 bigint。`tsconfig.json` 开启 `strict`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`verbatimModuleSyntax`、`erasableSyntaxOnly`、`isolatedModules`：可选属性要写 `?: T | undefined`，类型导入必须 `import type`，不得用枚举/参数属性等不可擦除语法。
  - `jev-two-pass.ts` 不得反向运行时导入 `runexec.ts`；`dod-evidence.ts` 不得导入 `contract.ts` 的 `contractPaths`（本片首参只保证有 `{ repo }`）。
  - 活跃变异清单在 `ts/mutations/*.ts.json`，`ts/packages/contracts/test/mutation-specs.test.ts` 断言每条非退役清单的 `mutations[].old` 原文在目标文件中恰好出现 `count`（缺省 1）次；`runexec.ts` 与 `prompt.ts` 均被大量活跃清单锚定（`ts/mutations` 下无任何 `jev-two-pass.ts` 锚点）。
  - T115 用 `audit_function_slice(prompt, "auditParts")` 从 `function auditParts(` 切到下一个顶格 `function`/`export function`，再按 `if (stage === "4-audit-pre")` 与 `  const listed =` 切一审段；只要既有令牌不删、不改，新增内容放在 `if (stage === "7-audit-post")` 分支内（`const listed =` 之前）不会破坏一审断言。
- 工具链与锁文件：TypeScript `6.0.3` + Bun `1.4.2` 单一工作区（`ts/package.json`，`packageManager: bun@1.4.2`，锁文件 `ts/bun.lock`）；`ts/package.json` 的 `typecheck` 为 `tsc -p tsconfig.json`、`test` 带 `--max-concurrency 4`；`ts/tsconfig.json` 的 `include` 含 `packages/*/test/**/*.ts`。
- 基线检查（本岗位无 `bash_exec`，只做了只读源码与门禁静态核对，**未运行任何测试**；合同检查在基线树上的结果由内核在执行端开工前记录，执行端不必动手前再跑一遍整套基线）：
  - `tests/test_gate_t112_baseline.py` 在基线上存在；其静态断言钉住 `runexec.ts` 的 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`、`DYNAMIC_SECTION_RE`（仍只剥 `Rework|Retry|Tombstone`）与 `ts/packages/hub/package.json` 的 `exports["./navigation"] == "./src/navigation.ts"`；本片逐字保留这三处。
  - `tests/test_gate_t115_baseline.py` 静态切 `auditParts` 一审段并运行时断言一审/终审旧令牌；`tests/test_gate_t116_baseline.py` 与 `tests/test_gate_t117_baseline.py` 断言 `prompt.ts` 旧令牌，T117 还断言终审卡片 `CARD_TITLE` 出现在 `## 门禁端声明的等价变异` 之后；本片只在 `7-audit-post` 分支追加新小节，不删改既有文本。
  - `tests/test_gate_t118_baseline.py` 静态断言 `runexec.ts` 的 `packJevStateWithinCap(state)`、`settings.timeout_seconds = 10.0;`、`settings.budget_seconds = 10.5;`、`runCoarseToFineProbing({`、`state.set("contract_middle_excerpt", excerpt)` 与 `jev-two-pass.ts` 的冻结导出；动态夹具 `executor-report.json = {}`（无结构化证据）并用 `ts.contract.key = "t118-probe.v2"`，且断言 `record` 17 键键序与 Pass 1 `context` 恰为 `["task","stage"]`。本片必须保证 `hasStructuredEvidence === false && warnings.length === 0` 时不改动 `state` 与 `context`。
  - `tests/test_gate_t119_baseline.py` 断言 `packJevStateWithinCap` 行为、`buildBalancedDiffExcerpt` / `computeJevVolumeProfile` / `evaluateCalibratedGating` 导出与 `runCoarseToFineProbing` 返回键序；本片不改这些算法与键序。
  - `tests/test_gate_t106_baseline.py` 夹具的 `ts.contract` 无 `"key"`（见其 `fixture()`）、`exec.run_dir` 指向的临时 runDir 没有 `candidate.json`；本片必须不调用 `contractPaths` 且对缺文件平稳降级。
  - `tests/test_gate_t105/110/111/114_baseline.py` 对 `ts/packages/hub/package.json` 只做个别 `exports[...]` 取值/成员断言，不钉键集合，追加 `./dod-evidence` 不破坏它们。
  - `ts/packages/contracts/test/source-hygiene.test.ts` 扫描 `ts/packages` 下所有文件，禁止 BOM、不间断空格、控制字符、行分隔符、替换字符等不可见码元；新增/修改的 TS 文件不得含实际不可见字符（需要时用 `String.fromCharCode(...)`）。
  - 过渡断言核查：`tests/test_gate_t106_baseline.py::test_transitional_tombstone_module_exists` 与前端 `desktop/web/tests/page-app.test.tsx` / `readonly2-app.test.tsx` 的过渡用例本片均不推翻、不修改；本片不推旧门禁，`gate_compat` 为空。
  - `tests/test_gate_t122_baseline.py` 在合同基线上尚不存在，由战前门禁端在本合同之后创建并锁定为基准提交，因此 G01 在基线上必红。

## Scope
- allowed_modified_files:
  - ts/packages/hub/package.json
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/jev-two-pass.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/dod-evidence.ts
  - ts/packages/hub/test/dod-evidence-audit-and-jev.test.ts
- allowed_new_files:
  - ts/packages/hub/src/dod-evidence.ts
  - ts/packages/hub/test/dod-evidence-audit-and-jev.test.ts
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t122_*.py, tests/**, ts/packages/hub/src/tombstone.ts, ts/packages/hub/src/engine.ts, scripts/hub/**, plugins/decisions/**, ts/mutations/**, desktop/**, ts/package.json, ts/bun.lock, ts/packages/contracts/**, ts/packages/dispatcher/**, ts/packages/broker/**
- dependency_changes: forbidden（不改 `ts/package.json`、`ts/bun.lock` 或任何依赖清单/锁文件；`ts/packages/hub/package.json` 只追加 exports 一行，不增删依赖）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 1. 新模块 `ts/packages/hub/src/dod-evidence.ts` 的精确类型与导出
模块只允许导出以下三个符号（其余辅助函数/常量必须私有，不加 `export`）：

```ts
export interface AuditedDodEntry {
  readonly dodId: string;
  readonly contractText: string;
  readonly contractEvidence: string;
  readonly isMetadataDod: boolean;
  readonly reportedStatus: string;       // "done" | "not_done" | "blocked" | "omitted"
  readonly implLocation: string;
  readonly implFile: string | null;
  readonly implStartLine: number | null;
  readonly implEndLine: number | null;
  readonly implSymbol: string | null;
  readonly implInCandidateDiff: boolean;
  readonly testName: string;
  readonly testFile: string | null;
  readonly checkIds: string[];
  readonly passedCheckIds: string[];
  readonly failedOrMissingCheckIds: string[];
  readonly localResult: string;
  readonly warnings: string[];
}

export interface DodEvidenceAuditResult {
  readonly hasStructuredEvidence: boolean;
  readonly entries: AuditedDodEntry[];
  readonly warnings: string[];
  readonly unfinishedDodMap: PyDict;
}

export function auditDodEvidenceMap(
  hub: Pick<Hub, "repo">,
  ts: PyDict,
  runDir: string,
  postWorkspacePath?: string | null,
): DodEvidenceAuditResult;
```

- 第 4 参数省略或传 `undefined` 等价于 `null`（冻结签名为 `postWorkspacePath?: string | null`，不要写成必填）。
- **红线**：首参必须是 `Pick<Hub, "repo">`，函数体只能访问 `hub.repo`；**严禁调用 `contractPaths(hub, ts)`**。读取 `ts.get("contract")` 时必须先确认它是 Map、`key` 是非空字符串且 `join(hub.repo, ".agent", "plans", `${key}.json`)` 存在，才可 `loads(readText(...))`；否则回退读 `join(runDir, "contract.json")`；仍不存在/坏 JSON/非对象时 `contractDodList = []`，不得抛错。
- 函数不得修改传入的 `ts`、report/scope/patch 对象；不得写盘；不得新增任何外部命令或依赖。
- 任何单个文件读取/解析失败只导致该项“无法证实”的降级，**函数本身对缺文件、坏 JSON、非 Map 形状、目录/链接、缺权限不得抛异常**。调用方（`runexec.ts`、`prompt.ts`）仍须用 `try { ... } catch { /* 保持旧行为 */ }` 包住审计调用作最后保险。
- 允许的既有内部依赖：`latestChecks`（`./exec.ts`）、`parseCandidatePatchForQuota`（`./mutation-quota.ts`）、`readGitBlobText`（`./normative.ts`）、`firstLinkComponent`（`@themis/base/pypath`）、`@themis/base/pyjson` / `pyfmt` / `pyre` 与 `node:fs`、`node:path`。从补丁文本取全部涉及路径可直接解析 `diff --git a/<p> b/<p>` 行或复用 `splitPatchByFile`；若复用 `splitPatchByFile`，`jev-two-pass.ts` 对它只能 `import type`，不得形成运行时循环依赖。

### 2. 输入采集与候选树
1. **合同 DoD**：按第 1 节优先级取得合同 JSON 的 `definition_of_done` 数组；逐项只接受 Map（纯字符串/非 Map 条目安全跳过）。`id` 取 trim 后字符串（空则跳过），`text` 取 `text` 字段字符串（非字符串按 `""`），`evidence` 读原始值后归一化：
   - `string` → `[trim 后非空的一个词元]`；
   - `string[]` → 逐项 trim、过滤空串；词元比较用小写（`toLowerCase()`）；
   - 其他形状 → `[]`。
   `evidenceTokens.length > 0 && evidenceTokens.every((t) => t === "scope" || t === "review")` 才 `isMetadataDod = true`；`contractEvidence` 为原始词元按 `", "` 连接（无则 `""`）。合同内重复 ID 只保留第一次。
2. **执行报告**：读 `join(runDir, "executor-report.json")`（缺失/坏 JSON/非 Map → 空 Map）。`hasStructuredEvidence` 判定：
   - `report.get("dod_evidence_map")` 是 Map（**空 Map 也算**），或是元素为 Map/普通对象的数组（**空数组也算**），或是普通非数组对象；
   - **或** `report.get("dod")` 数组中任意 Map 元素带有键 `impl_location` / `test_name` / `check_ids` 之一。
   否则 `hasStructuredEvidence = false`。
   格式归一化：Map/普通对象按自身键序取出条目（`dod_id` 或 `id` 键存在非空字符串时也可作为键）；数组逐项取 Map/普通对象，`id` 取 `dod_id` 或 `id`，trim 后去重只留第一条。条目中的字符串字段：非字符串（含 `null`、`number`、`bigint`、Map、数组）一律按 `""`（`check_ids` 按 `[]`），不得 `String()` 强转。
3. **范围删除文件**：读 `join(runDir, "scope.json")`，`files` 数组里 `status === "D"` 的 Map 项，其 `path` 经第 3 节路径归一化后收入 `deletedPaths: Set<string>`；缺文件/坏形状 → 空集合。
4. **补丁 Hunk 区间**：读 `join(runDir, "candidate.patch")` 文本；从补丁里取**全部** `diff --git` 涉及的仓库相对路径（含测试文件与新增文件），全部传给 `parseCandidatePatchForQuota(patchText, allPaths)`，得到 `modifiedRanges`。**不得**沿用调用方“非测试文件”名单，否则测试文件 Hunk 丢失。无补丁/空文本 → 空 Map。
5. **最近一次检查**：`latestChecks(runDir)` 返回数组时逐项取 Map，`id` 为非空字符串的项写入 `checkMap: Map<string, { passed: boolean }>`，`passed = (item.passed === true || item.status === "passed")`；重复 ID 取最后一次。非数组/空数组 → 空 Map。
6. **候选树来源**：`postWorkspacePath` 非空字符串且不是空白时优先用它作为 worktree 根；否则读 `join(runDir, "candidate.json")` 的 `tree` 字段，字符串且非空时作为树 sha；否则回退 `ts.get("base_head")` 非空字符串。三者都没有 → `treeAvailable = false`（依赖树的告警一律跳过，不误报）。有树 sha 时用 `readGitBlobText(hub.repo, treeSha, relPath)` 读文件，`null` 表示不存在/不可读。
7. **文本文件行数**：`text === ""` 时 `totalLines = 0`；否则按 `/\r?\n/` 切分，若末尾元素为 `""`（文本以换行结尾）则去掉末尾一个空串元素，剩余数组长度即 `totalLines`（如 `"a\n"` → 1、`"a\n\n"` → 2、`"a"` → 1）。`text.includes("\0")` 视为二进制文件。

### 3. 路径解析与单文件安全读取
- 归一化函数：输入先 trim，去前导 `./`（可多次），把 `\` 换成 `/`；拒绝空串、以 `/` 开头、盘符 `^[A-Za-z]:`、含 `..` 段、含 `\0` 的路径（视为不安全）。
- 从 `impl_location` 解析：先剥掉第一个 `#` 及其后的 `implSymbol`（trim，空则 `null`），剩余部分按最后一个 `:<L?数字>(-<L?>数字>)?` 拆出 `path`、`implStartLine`、`implEndLine`（`L`/`l` 前缀可有可无；只有起始行时 `endLine = null`；`startLine`/`endLine` 是正整数，`0` 或负数按解析失败处理为 `null`；`endLine < startLine` 仍保留原值以便报越界）。无 `:行号` 则 `startLine = endLine = null`。若 `impl_location` 为 `""` 或 trim 后恰为 `SCOPE_OR_REVIEW`，不解析位置。
- 读取候选文件：候选路径列表为 `[norm(normalized)]`，若以 `src/` 开头再追加去掉一层 `src/` 的版本（去重、保持顺序）。先验证路径安全：
  - 用 `postWorkspacePath` 时：对每个候选调 `firstLinkComponent(postWorkspacePath, candidate)`，结果为非 null 或抛错则**拒绝读取**（视为不可证实，既不报不存在也不报越界，`implInCandidateDiff = false`）；否则 `statSync`/`readFileSync(join(postWorkspacePath, candidate), "utf8")`，抛错则视为不存在。
  - 用树 sha 时：`readGitBlobText(hub.repo, treeSha, candidate)` 返回非 null 字符串即存在（空串算存在）。
  - 第一个命中的候选作为 `implFile`；都不存在时 `implFile` 取最后一个候选（即去 `src/` 的规范化路径），`testFile` 同理。
  - `treeAvailable === false` 时不尝试存在性读取，`implFile` 取去一层 `src/` 的规范化路径（若安全），`implFile = null` 仅在原始路径不安全/为空时成立。
- 展示路径函数（Pass 1/Pass 2/预核查表复用）：`displayPath(p) = p.startsWith("src/") ? p : "src/" + p`（与 `audit-forensics.ts` 的 `displayCardPath` 一致）。

### 4. 结构化模式下的条目合并与状态归一化
- `entries` 顺序：先按合同 DoD 顺序逐条生成；每条按归一化 `dodId` 从报告证据索引取值（有则用报告条目，无则合成为 `reportedStatus = "omitted"` 且只带 `[OMITTED_CONTRACT_DOD:<id>]` 告警的条目）；随后按报告自身顺序追加合同里没有的孤儿条目。合同为空时只列报告条目。重复 ID 去重（合同优先、首次保留）。
- 非结构化模式（`hasStructuredEvidence === false`）：`entries = []`、`warnings = []`、`unfinishedDodMap` 仍从 `report.get("dod")` 生成（见第 7 节）；不产生任何告警。
- 状态归一化：`reportedStatus` = 原值 trim + 小写后若属于 `done` / `not_done` / `blocked` 则取之，否则一律 `"not_done"`；报告缺失条目合成时为 `"omitted"`。
- 字段初值：`implLocation` 取报告条目 `impl_location`（字符串，trim；非字符串 `""`）；`testName` 取 `test_name` 同理；`localResult` 取 `local_result`（字符串按原值，非字符串 `""`）；`checkIds`：`check_ids` 为数组时逐项取字符串、trim、非空、按首次出现去重；为字符串时取 trim 后单个词元；其他 `[]`。
- `passedCheckIds` / `failedOrMissingCheckIds`：遍历 `checkIds`，`checkMap.get(cid)?.passed === true` 的进 `passedCheckIds`，其余（未通过或 `checkMap` 中没有/为空）进 `failedOrMissingCheckIds`，两边保持 `checkIds` 相对顺序。

### 5. 十类告警的精确触发条件与文案
仅当 `hasStructuredEvidence === true` 时执行；告警按以下顺序追加到该条目的 `warnings`（同一检查 ID 不重复报）：

1. `[OMITTED_CONTRACT_DOD:<id>] 合同 DoD 未在 dod_evidence_map 中交代` —— 合同有该 `dodId` 而报告证据索引没有（含合成条目）。
2. 仅当 `reportedStatus === "done" && !isMetadataDod` 时执行 3–10：
   - 3. `checkIds.length === 0` → `[EVIDENCE_GAP:<id>] 报 done 但未绑定任何验收检查 ID`。
   - 4. 对每个 `cid`：`checkMap.size > 0 && !checkMap.has(cid)` → `[PHANTOM_CHECK:<id>] 引用了未运行或不存在的检查 <cid>`。
   - 5. 对每个 `cid`：`checkMap.has(cid) && checkMap.get(cid)!.passed !== true` → `[FAILED_CHECK_CITED:<id>] 引用的检查 <cid> 在内核 check --fresh 中实际未通过`。
   - 6. `implLocation.trim() === ""` 或 `implLocation.trim() === "SCOPE_OR_REVIEW"` → `[MISSING_IMPL_LOCATION:<id>] 业务 DoD 报 done 但未填实现位置 file:line`；此时不再做 7–9 的文件/行号检查（`implFile/implStartLine/implEndLine/implSymbol` 仍按第 3 节能解析就填，`implInCandidateDiff = false`）。
   - 7. 否则分形态：
     - **deleted**：`implLocation` 以 `deleted:` 开头，或第 3 节解析出的 `implFile` 在 `deletedPaths` 中。当 `implFile` 不匹配该前缀时按普通规则解析（前缀形态取 `deleted:` 后的路径）。若 `treeAvailable === true` 且该文件仍在候选树中存在且不在 `deletedPaths` 中，则不豁免，按普通文本文件继续 7a–7c；否则豁免：免行号检查、不报 7–9 的任何告警，`implInCandidateDiff = false`。
     - **binary**：`implLocation` 以 `binary:` 开头（路径取前缀之后），或按普通路径读到的文本含 `\0`。`treeAvailable === false` 时豁免；为 true 时文件存在即豁免（不要求行号）；文件不存在 → `[NONEXISTENT_IMPL_FILE:<id>] impl_location 指向不存在的文件 <implFile>`。
     - **普通文本文件** 7a–7c（`implLocation` 非空且非 `SCOPE_OR_REVIEW`、非 `deleted:`/`binary:`）：
       - 7a. `treeAvailable === true` 且候选路径/解析均找不到文件 → `[NONEXISTENT_IMPL_FILE:<id>] impl_location 指向不存在的文件 <implFile>`，并跳过 7b/7c 的行号告警（`implInCandidateDiff = false`）；路径不安全/被符号链接拒绝时视为不可证实，跳过 7a–7c。
       - 7b. 否则若 `implStartLine === null` → `[MISSING_IMPL_LINE:<id>] impl_location（<implLocation>）缺少具体行号 file:line`。
       - 7c. 若文件已读到且 `implStartLine !== null`：`totalLines` 按第 2.7 节计算；`implStartLine < 1 || implStartLine > totalLines || (implEndLine !== null && (implEndLine < implStartLine || implEndLine > totalLines))` → `[IMPL_LINE_OUT_OF_RANGE:<id>] impl_location 行号超出 <implFile> 实际总行数 <totalLines>`。
       - 7d. `implInCandidateDiff`：`implStartLine !== null` 时取 `[implStartLine, implEndLine ?? implStartLine]`，与 `modifiedRanges.get(implFile)` 中任一区间 `[a,b]` 满足 `a <= end + 3 && b >= start - 3` 即为 `true`；`modifiedRanges` 同时按归一化后的 `implFile` 与原样 key 查找；`implStartLine === null` 或路径不可证实时为 `false`。
   - 8. `testName.trim() === ""` 或 `testName.trim() === "SCOPE_OR_REVIEW"` → `[MISSING_TEST_NAME:<id>] 业务 DoD 报 done 但未绑定覆盖测试 test_name`。
   - 9. `testName` 非空且非 `SCOPE_OR_REVIEW` 且含 `::`：取第一个 `::` 之前的部分 trim 为 `filePart`（空则跳过），按第 3 节归一化并构造候选（剥一层 `src/`）；`testFile` 记命中/规范化的仓库相对路径。仅当 `treeAvailable === true` 时核对：候选在候选树存在则通过；都不存在则再查 `ts.get("oracle")?.get("sha")` 非空字符串时用 `readGitBlobText(hub.repo, oracleSha, candidate)`，oracle 树命中则通过；两树都无（或 oracle sha 缺失）→ `[NONEXISTENT_TEST_FILE:<id>] test_name 指向不存在的测试文件 <testFile>`。`treeAvailable === false` 时不报此项。
   - 10. 孤儿条目（报告有、合同无）不额外加“合同无此 DoD”类告警，但仍按上述 2–9 的同一套规则核对。
- `warnings` 顶层数组 = 各 `entries` 的 `warnings` 按 `entries` 顺序拼接（保持插入顺序）。
- `contractText`/`contractEvidence` 对孤儿条目为 `""`、`isMetadataDod = false`。

### 6. 旧三字段兼容（`hasStructuredEvidence === false`）
- `warnings` 必须为空数组 `[]`；`entries` 为空数组 `[]`；对旧报告零误报。
- 仍从 `report.get("dod")` 数组（逐项 Map/对象，`id` 非空）生成 `unfinishedDodMap`：仅收录状态归一化后 `!== "done"` 的条目，按报告顺序；键顺序与第 7 节相同，`impl_location`/`test_name`/`local_result` 取该条同名字符串（缺则 `""`），`failed_checks = []`，`warnings = []`，`contract_text` 取合同同 ID 的 `text` 截 160 码点或 `""`。
- 纯字符串 DoD 元素、非 Map 元素安全跳过。

### 7. `unfinishedDodMap` 的精确形状
对 `entries` 中满足 `reportedStatus !== "done" || entry.warnings.length > 0` 的条目（保持 `entries` 顺序）写入 `unfinishedDodMap.set(dodId, new Map<string, PyValue>([...]))`，键顺序固定为：

1. `status` → `reportedStatus`（字符串）
2. `contract_text` → `head(contractText, 160)`（按 Unicode 码点截断）
3. `impl_location` → `implLocation`
4. `test_name` → `testName`
5. `failed_checks` → `failedOrMissingCheckIds`（字符串数组）
6. `local_result` → `head(localResult, 180)`（码点）
7. `warnings` → `entry.warnings`（字符串数组）

`unfinishedDodMap` 的类型是 `PyDict`（即 `Map<PyKey, PyValue>`），不是普通 JS 对象。`head` 按码点切片（可用 `@themis/base/pyre` 的 `codePoints`），不得用 `.slice(0, n)` 按 UTF-16 切。

### 8. 下游 ①：`runexec.ts` 的 `6j-jev` Pass 1 注入
- 在 `runJev` 的 `6j-jev` `else` 分支调用 `auditDodEvidenceMap(hub, ts, runDir)`（不传 `postWorkspacePath`），用 `try/catch` 包裹，异常时 `dodAudit = undefined` 并保持旧行为。变量类型 `DodEvidenceAuditResult | undefined`（`runexec.ts` 用 `import type { DodEvidenceAuditResult } ...` 与值导入 `auditDodEvidenceMap`）。
- 仅当 `dodAudit !== undefined && (dodAudit.hasStructuredEvidence || dodAudit.warnings.length > 0)` 时，在构造好 `state` 之后、`deps.ask` 之前做以下四处修改（否则 `state` 一字不改）：
  1. `state.executor_report` 是 Map（不是则新建并保持原值？保持原值即可：只有原本就是 Map 时才改）时，把 `text` 重写为：
     - 行格式（每条 DoD 一行，内部字段分隔符为 ` | `）：
       `D0x: status=<reportedStatus> | impl=<implLocation 或 -> | test=<testName 或 -> | checks_passed=[<passedCheckIds 以 "," 连接>] | local_result=<head(localResult,180) 或 -> | kernel_warnings=[<warnings 以 "；" 连接，空写 ->]`
     - 先放一行标题 `## dod_evidence_map（内核校对，warnings 优先）`；随后**先列 `warnings.length > 0` 的条目、再列其余条目**（各组内部保持 `entries` 顺序）；再在原 `text` 非空且仍有剩余码点时追加 `\n\n## 原执行报告摘要\n` + 原 `text`。
     - 最终整串按 Unicode 码点硬截断到 `<= 4500` 码点（`codePoints(...).slice(0, 4500).join("")`）；截断后仍须保证所有告警条目所在前缀尽量保留（告警条目已排在前面）。
  2. `state.executor_report.set("dod_evidence_map", pyGet(report, "dod_evidence_map", null))`（原样透传，Map/数组/null 均可；追加在既有键之后，不重排既有键）。
  3. `state.observations` 是 Map 时 `set("dod_evidence_warnings", dodAudit.warnings)`（字符串数组，空数组也写）。
  4. 同处 `set("unfinished_dod_ids", [...dodAudit.unfinishedDodMap.keys()])`（按 Map 插入顺序，键为字符串）。
- 不修改 Pass 1 的 `context`（仍恰为 `["task","stage"]`），不改 `settings.*`、`record` 的 17 键键序、也不改 `"3j-jev"` 分支任何行为。
- 把 `dodAudit` 作为可选字段传入 `runCoarseToFineProbing({ ..., dodAudit })`（`3j-jev` 时传 `undefined` 或省略）。

### 9. 下游 ①：`jev-two-pass.ts` 的 Pass 2 单 DoD 微切片
- `CoarseToFineProbeInput` 增补可选字段（`exactOptionalPropertyTypes` 下显式写 `| undefined`）：
  `dodAudit?: DodEvidenceAuditResult | undefined;`
  并在文件顶部 `import type { DodEvidenceAuditResult } from "./dod-evidence.ts";`（仅类型导入，不得运行时导入 `runexec.ts` 或 `dod-evidence.ts`）。
- 定义“审计生效”条件：`input.dodAudit !== undefined && (input.dodAudit.hasStructuredEvidence || input.dodAudit.warnings.length > 0)`。**审计未生效时，切片数量、顺序、`sliceState` 内容、热力与返回键序必须与基线逐字一致。**
- `buildDodSliceState`（仅 `suffix === "6j-jev"` 且审计生效时）在既有 `dod_evidence_map` 过滤之后额外：
  - 把 `sliceState.executor_report.text` 重写为只含本片 `sliceEntries`（按其顺序）对应审计条目的证据行（格式与第 8 节行格式相同，不含原标题与原摘要；把 non-slice 条目的行全部去掉），整串按码点硬截断到 `<= 4500`；某条目 id 无审计条目时跳过（全部缺失则写 `""`）。
  - `sliceState.observations` 若为 Map：把 `dod_evidence_warnings` 设为“本片条目 warnings 按片内条目顺序拼接”的数组；把 `unfinished_dod_ids` 设为本片条目中出现在 `unfinishedDodMap` 的 id（按片内条目顺序）。不得把其它 DoD 的告警或 unfinished id 泄漏进本片。
- `buildDodSlices`（仅 `suffix === "6j-jev"` 且审计生效时）：
  - 在既有 `evidence` 过滤与既有 `doneIds` 交集筛选之后：把 `filtered` 中“在审计条目里 `warnings.length > 0`、但不在当前 `candidates` 里”的条目按 `filtered` 原顺序补进 `candidates` 末尾（按 id 去重）。
  - 对 `candidates` 做**稳定分区**：命中告警（该 id 的审计条目 `warnings.length > 0`）的排前，其余排后；两组内部都保持原相对顺序。
  - 之后再做既有的 `maxSlices = 8` / `D_REST` 切分，保证命中告警的 DoD 一定进入 `D01..D07` 且不会被截掉。
- 其余探测逻辑（`runCoarseToFineProbing` 的 `maxSlices`、文件名切片、热力、`localization_status/heatmaps/hotspots` 返回键序、`pack` 调用）不变。

### 10. 下游 ②：`prompt.ts` 的 `7-audit-post` 预核查表注入
- 仅放在 `auditParts` 内既有 `if (stage === "7-audit-post") { ... }` 分支内（`const listed =` 之前）；**不触碰** `if (stage === "4-audit-pre")` 前后任何既有文本、不删改任何既有令牌与卡片顺序。
- 触发条件：`post === true` 且 `pyGet(pyGet(ts, "exec"), "run_dir")` 是非空字符串/可转成正整数路径的文本（实现时用安全取值：`const execObj = ts instanceof Map ? ts.get("exec") : undefined; const runDirRaw = execObj instanceof Map ? execObj.get("run_dir") : undefined;`，`typeof runDirRaw === "string" && runDirRaw.trim() !== ""` 才继续；不是则整段跳过，不读文件、不抛错）。
- 解析终审工作树：`dirName = purePathName(runDir)`；取 `ts.get("workspaces")`（Map）里的 `post-<dirName>`，没有则取 `<dirName>`，其 `path` 为非空字符串时作为 `postWorkspacePath`，否则 `null`。整个审计调用与格式化用 `try/catch` 包住，异常时直接跳过注入。
- 调用 `auditDodEvidenceMap(hub, ts, runDir, postWorkspacePath)`；仅当 `dodAudit.entries.length > 0 && (dodAudit.hasStructuredEvidence || dodAudit.unfinishedDodMap.size > 0)` 时向 `parts` 追加：
  - 空串 `""`、标题 `## 执行端 DoD 证据映射预核查表（dod_evidence_map，内核已校对行号与检查结果）`、空串 `""`；
  - 每条 `entries` 一行（顺序同 `entries`），格式：
    `- <dodId> [<reportedStatus>]` +
    （若 `warnings.length > 0`）` [告警] 内核穿帮提示：<warnings 以 "；" 连接>` +
    ` | 实现位置：<impl 描述> | 覆盖测试：<test 描述> | 检查：<checks 描述> | 自述：<head(localResult, 180) 或 （空）>`
    - `impl 描述`：`implFile` 非空且 `implStartLine !== null` 时写 `` `displayPath(implFile)`:L<start>-L<end> ``（`implEndLine === null` 时只写 `:L<start>`）；若 `implSymbol` 非空接 `（#<symbol>）`，若 `implInCandidateDiff` 为真再在括号内补 `，命中候选 diff`（如 `（#parseFoo，命中候选 diff）`；无 symbol 时写 `（命中候选 diff）`）。否则写原始 `implLocation`（空写 `（未填）`）。
    - `test 描述`：`testName` 为空写 `（未填）`；否则当 `testFile` 非空时写 `` `displayPath(testFile)`::<caseName> ``（`caseName` 为第一个 `::` 之后的部分），没有 `::` 时只写原 `testName`。
    - `checks 描述`：无 `checkIds` 写 `（无）`；否则按 `checkIds` 顺序逐个写 `<cid>(passed)` 或 `<cid>(failed_or_missing)`（冻结口径：`checkId` 在 `passedCheckIds` 写 `<cid>(passed)`，否则写 `<cid>(failed_or_missing)`；不需要也不得为此外新增导出）。
- 该小节只属于终审：`4-audit-pre`、其他岗位不得出现标题或表行；无 `run_dir`、审计抛错、无 `entries`（旧报告）或 `hasStructuredEvidence === false && unfinishedDodMap.size === 0` 时不注入。

### 11. 并发、取消与状态变化
不适用并发/取消：审计器是同步只读函数，无共享可变状态、无定时器、无网络；每次调用独立。调用方只修改当次 `state`/`parts` 局部对象，不写盘。唯一允许的写盘仍是原有报告写盘逻辑。

### 12. 错误、降级与兼容性
- 错误与降级：见第 1、2、3 节；任何缺文件/坏 JSON/越界路径/符号链接/权限错误都按“无法证实”跳过对应告警，不得抛异常；调用方 `try/catch` 兜底。
- 公开 API 兼容：`@themis/hub` 只新增 `"./dod-evidence": "./src/dod-evidence.ts"`；既有 exports（含 `./navigation`、`./audit-forensics`、`./check-guards`、`./fanout`、`./jev-two-pass`、`./mutation-quota`、`./tombstone`）原样保留。`AuditedDodEntry`、`DodEvidenceAuditResult`、`auditDodEvidenceMap` 为唯一新增公开符号；`CoarseToFineProbeInput` 只新增可选 `dodAudit` 字段。
- 旧报告兼容：三字段 `dod: [{id,status,note}]` 报告 `hasStructuredEvidence = false`、`warnings = []`、`entries = []`，`runJev` 不改 `state`、`turnPrompt` 不注入表（`entries.length === 0`）。
- 数据与格式兼容：不修改 E1 的 `executor-report.json` 协议；`impl_location` 兼容 `path:42`、`path:42-58#fn`、`src/path:L42-L58`、`deleted:`、`binary:`、`SCOPE_OR_REVIEW`；`evidence` 兼容 `string[] | string` 与纯字符串 DoD。
- 变异锚点兼容：`runexec.ts`、`prompt.ts`、`jev-two-pass.ts` 的**全部既有行逐字不变**，新增只落在空行/语句边界或函数内部新增片段，不得插进任何既有行中间；`ts/mutations/**` 零改动，`ts/packages/contracts/test/mutation-specs.test.ts` 必须全绿（V04）。`ts/packages/hub/package.json` 只在 `exports` 末项 `"./jev-two-pass": "./src/jev-two-pass.ts"` 之后追加一行 `"./dod-evidence": "./src/dod-evidence.ts"`（保留 JSON 2 空格缩进与换行）。
- 既有门禁兼容：T106（`contract` 无 `key`、无 `candidate.json`）、T112（三条锚点）、T115（一审切片与终审旧令牌）、T116/T117（提示词令牌与卡片顺序）、T118（17 键与 `["task","stage"]`）、T119（pack/键序）全部保持通过（V05）；不改任何既有测试文件、不删不跳不弱化；不推旧门禁，无 `gate_compat`。

## Steps
1. 先读 `ts/packages/hub/src/exec.ts`（`latestChecks`）、`mutation-quota.ts`（`parseCandidatePatchForQuota`）、`normative.ts`（`readGitBlobText`）、`runexec.ts` 的 `runJev` 6j 分支、`jev-two-pass.ts` 的 `buildDodSliceState` / `buildDodSlices` / `runCoarseToFineProbing`、`prompt.ts` 的 `auditParts`、`ts/packages/hub/package.json`，逐条核对 `Repository facts` 的签名与锚点原文；若与合同不符（含锚点原文对不上），停止并报告。
2. 在 `ts/packages/hub/package.json` 追加 `"./dod-evidence": "./src/dod-evidence.ts"` 导出；新建 `ts/packages/hub/src/dod-evidence.ts`，按第 1–7 节实现类型、输入采集、路径安全读取、模式识别、十类告警、`unfinishedDodMap`，保持导出只有三个冻结符号、无不可见字符、无额外依赖。
3. 接通 `runexec.ts` 的 `runJev("6j-jev")`：按第 8 节调用审计并按条件改写 `state`（`executor_report.text`、`dod_evidence_map`、`observations.dod_evidence_warnings`、`unfinished_dod_ids`），并把 `dodAudit` 传给 `runCoarseToFineProbing`；确认未命中条件时 `state` 与基线逐字一致、`context` 仍恰为 `["task","stage"]`。
4. 接通 `jev-two-pass.ts`：按第 9 节给 `CoarseToFineProbeInput` 加可选 `dodAudit?: DodEvidenceAuditResult | undefined`，在 `buildDodSliceState` / `buildDodSlices` 实现单 DoD 文本与 observations 隔离、告警 DoD 并集与稳定置顶；确认无审计或不生效时原顺序、数量、内容与返回键序不变。
5. 接通 `prompt.ts`：按第 10 节在 `auditParts` 的 `if (stage === "7-audit-post")` 分支内追加预核查表注入与安全降级，保持 `4-audit-pre` 段、`const listed` 之后既有卡片顺序与所有旧令牌不变。
6. 新建 `ts/packages/hub/test/dod-evidence-audit-and-jev.test.ts`（`bun:test`，不 mock 被测实现），覆盖：
   1. `auditDodEvidenceMap` 十类告警逐一可复现：`OMITTED_CONTRACT_DOD`、`EVIDENCE_GAP`、`PHANTOM_CHECK`（引用不存在的 `V99`）、`FAILED_CHECK_CITED`（引用失败的 `V02`）、`MISSING_IMPL_LOCATION`、`NONEXISTENT_IMPL_FILE`、`MISSING_IMPL_LINE`（漏写 `:line`）、`IMPL_LINE_OUT_OF_RANGE`（20 行文件填 `:99`）、`MISSING_TEST_NAME`、`NONEXISTENT_TEST_FILE`；
   2. 兼容/安全边界：`deleted:legacy/old.ts` 且 `scope.json` 标 `status: "D"`、`binary:assets/icon.png`、数组/字符串双态 `evidence` 的 `SCOPE_OR_REVIEW` 元数据 DoD、纯字符串 DoD 元素不抛错、旧三字段 `dod` 报告 `hasStructuredEvidence === false` 且 `warnings === []`、仅传 `{ repo }` 且 `ts.contract` 无 `key` 时不抛错（回退 `runDir/contract.json` 或空 DoD）、`unfinishedDodMap` 键序与 `contract_text` 160 / `local_result` 180 码点截断、`implInCandidateDiff` 的 ±3 行交叠；
   3. 下游 ①：真实临时 git 仓库 + 真实 `report/scope/checks/candidate.patch/candidate.json`，调用真实 `runJev("6j-jev", ...)`，注入的 `ask` 捕获 Pass 1 出站 state：`executor_report.text` 码点数 `<= 4500` 且含 `[FAILED_CHECK_CITED:D02]` 与 DoD 证据行，`observations.dod_evidence_warnings` 含告警，`executor_report.dod_evidence_map` 透传；同时覆盖旧三字段报告调用 `runJev` 不改变 `state`（仍含原 `text`、无 `dod_evidence_warnings`）；
   4. 下游 ① Pass 2：`runJev` 或直接 `runCoarseToFineProbing`（传入构造好的 `dodAudit`）捕获每片 `ask` 的 `state`，断言命中告警的 DoD 排在 `dod` 轴队列最前（在 `D_REST` 之前）、每片 `executor_report.text` 只含本片 DoD 的证据/告警、其它片告警不泄漏、无告警时切片顺序与 `state` 不变；
   5. 下游 ②：真实 `turnPrompt(hub, ts, "audit-sonnet", "T001-7-audit-post", [], workspace)`（含真实 `run_dir`、`workspaces` 的 `post-<attempt>`、协议/报告/候选树）生成的提示词包含 `## 执行端 DoD 证据映射预核查表`、`` `src/<file>`:L<start>-L<end> ``、测试名、检查状态与 `[告警] 内核穿帮提示：`；同一 `ts` 的 `T001-4-audit-pre` 不含该表；无 `run_dir` 或无结构化证据时不出现该表。
7. 运行 `Validation commands` 的 V01–V05（以及 G01 若工作区可见该门禁文件，但不得修改它），逐条记录实际退出码与关键输出断言；V04 必须确认 `mutation-specs.test.ts` 全绿。
8. 写执行报告与 `draft/state.md`：按 D01–D10 逐项给出真实实现位置（`file:line`）与测试名，记录每条检查的退出码与通过计数；没有内容的字段写空数组或“无”。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t122_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：300s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V03（必要）：`bun test packages/hub/test/dod-evidence-audit-and-jev.test.ts` · cwd：ts · 超时：300s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V04（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：300s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`，不得出现 `[1-9]\d* fail`、`[1-9]\d* skip`、`[1-9]\d* todo`
- V05（必要）：`python -m pytest tests/test_gate_t106_baseline.py tests/test_gate_t111_baseline.py tests/test_gate_t112_baseline.py tests/test_gate_t115_baseline.py tests/test_gate_t116_baseline.py tests/test_gate_t117_baseline.py tests/test_gate_t118_baseline.py tests/test_gate_t119_baseline.py -q` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`

说明：G01 指向的 `tests/test_gate_t122_baseline.py` 由战前门禁端在本合同之后创建并锁定为基准提交，合同基线上尚不存在（因此 G01 在基线必红）；本任务为 L2 + `contract_checks` 战后校验模式，没有旧格式 R01，V01–V05 覆盖任务书与规划报告列出的全部 TS/Bun 回归、新测试单跑、变异锚点与源码卫生（含 T106/T111/T112/T115–T119 既有门禁回归）。S01 为 `check --fresh` 干净副本准备 TS 依赖；不得改 `ts/package.json`、`ts/bun.lock` 或增删依赖。

## Definition of done
- D01：新建 `ts/packages/hub/src/dod-evidence.ts`，恰好导出 `AuditedDodEntry`、`DodEvidenceAuditResult`、`auditDodEvidenceMap`（首参 `Pick<Hub, "repo">`、第 4 参数可省略、`unfinishedDodMap: PyDict`），不导出其它符号；不调用 `contractPaths(hub, ts)`，合同来源按安全 `key` → `.agent/plans/<key>.json` → `runDir/contract.json` → `[]` 回退；仅传 `{ repo }` 且 `ts.contract` 无 `key`、缺 `candidate.json`/`scope.json`/`executor-report.json` 时不抛错；`ts/packages/hub/package.json` 只追加 `"./dod-evidence": "./src/dod-evidence.ts"` 且保留全部既有 exports；证据：V01、V02、V03、V04、G01；目的：给 E2 与后续 E3 一个不依赖完整 `Hub`、可在缺夹具环境安全降级的内核审计入口。
- D02：模式识别与旧报告兼容按第 2、4、6 节实现：Map / 对象数组 / 普通对象 `dod_evidence_map` 与 `dod[]` 内嵌证据均视为结构化（空 Map/空数组也算），三字段 `dod` 旧报告 `hasStructuredEvidence === false`、`warnings === []`、`entries === []` 且仍从 `dod[]` 生成 `unfinishedDodMap`；纯字符串/非 Map DoD 元素、`string | string[]` 两种 `evidence`、`dod_id`/`id` 双键、非字符串字段安全降级；`SCOPE_OR_REVIEW` 元数据 DoD（含 `evidence` 为 `["scope","review"]` 或 `"scope"`）零误报；证据：V01、V02、V03、G01；目的：E1 历史与手写夹具都不因形态差异误报或崩溃。
- D03：十类告警与文案按第 5 节逐字实现，条目顺序为合同 DoD 顺序后接报告孤儿顺序，`warnings` 顶层按条目顺序拼接；`PHANTOM_CHECK` 只在 `checkMap` 非空时对未知 `cid` 触发、`FAILED_CHECK_CITED` 只对已知但未通过者触发、`EVIDENCE_GAP` 只在 `done && !isMetadataDod && checkIds.length === 0` 触发；`deleted:`/`deletedPaths`、`binary:`/含 `\0`、`src/` 前缀、`42`/`42-58#fn`/`L42-L58` 行号形态、空文件 0 行、`IMPL_LINE_OUT_OF_RANGE`、`implInCandidateDiff` ±3 行交叠均按合同判定；证据：V02、V03、G01；目的：把机械穿帮变成稳定、可断言、无自由裁量的告警。
- D04：`unfinishedDodMap` 与 `entries` 字段按第 4、7 节实现：`PyDict` 键顺序固定为 `status, contract_text, impl_location, test_name, failed_checks, local_result, warnings`，仅收录 `reportedStatus !== "done"` 或有告警的条目（旧模式仅 `status !== "done"` 的 `dod[]`），`contract_text` 截 160 码点、`local_result` 截 180 码点，不修改输入 `ts`/report/scope/patch 对象；证据：V01、V02、V03；目的：E3 与下游 ② 可直接复用同一份未完成/穿帮清单而无需重算。
- D05：`runJev("6j-jev")` 按第 8 节接通：审计结果仅在 `hasStructuredEvidence || warnings.length > 0` 时注入 `executor_report.text`（整串严格 `<= 4500` 码点，告警条目排在前面并含 `[FAILED_CHECK_CITED:D02]` 等告警原文）、`executor_report.dod_evidence_map`（原样透传）、`observations.dod_evidence_warnings` 与 `unfinished_dod_ids`；旧报告或审计失败时 `state` 一字不改；Pass 1 `context` 仍恰为 `["task","stage"]`，`record` 17 键键序不变，`3j-jev` 分支无变化；证据：V01、V02、V03、V05、G01；目的：让受锁 `report-screen.json` 的 `claims_unsupported` 直接读到经内核校对的证据与告警，同时不破坏既有 JEV 记录契约。
- D06：`jev-two-pass.ts` 按第 9 节接通：`CoarseToFineProbeInput` 只增可选 `dodAudit?: DodEvidenceAuditResult | undefined`；审计生效时 `buildDodSliceState` 把单片 `executor_report.text` 重写为只含本片 DoD 的证据/告警并把 `observations.dod_evidence_warnings`/`unfinished_dod_ids` 过滤到本片，`buildDodSlices` 先并入告警条目再稳定分区把命中告警的 DoD 置顶且不被 `maxSlices` 截掉；无审计或旧报告时切片数量、顺序、内容与热力逐字不变；证据：V01、V02、V03、V05、G01；目的：让 Pass 2 单 DoD 微切片物理隔离证据、把有限探测预算优先花在穿帮项上。
- D07：`prompt.ts` 的 `auditParts` 按第 10 节在 `if (stage === "7-audit-post")` 分支内注入预核查表：标题逐字为 `## 执行端 DoD 证据映射预核查表（dod_evidence_map，内核已校对行号与检查结果）`，每行含 `- <dodId> [<reportedStatus>]`、告警时含 ` [告警] 内核穿帮提示：`、`实现位置：` 的 `` `src/<repo-relative>`:L<start>-L<end> ``（含 `#symbol`/`命中候选 diff` 备注）、`覆盖测试：`、`检查：` 的 `V01(passed)`/`V02(failed_or_missing)`、`自述：`；只读终审工作树解析沿用 `workspaces[post-<dirName>]` 回退 `<dirName>`；`4-audit-pre`、无 `run_dir`、无结构化证据或旧报告不注入，异常不抛出；`4-audit-pre` 段与 `const listed` 之后既有卡片顺序和全部旧令牌不变；证据：V01、V02、V03、V05、G01；目的：终审直接按图索骥读源码，减少盲搜回合。
- D08：兼容性与不可破坏锚点：T112 的 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`、`DYNAMIC_SECTION_RE`（Rework|Retry|Tombstone）与 `./navigation` 导出逐字保留；T115–T119 的静态/动态断言全部保持；`ts/mutations/*.ts.json` 零改动且既有锚点原文出现次数不变（V04 `mutation-specs.test.ts` 全绿）；`ts/packages/**` 无不可见字符（V04 `source-hygiene.test.ts` 全绿）；不改 `tombstone.ts`/`engine.ts`/`coordinatorParts`/`startTombstoneReset`/`startRework`、`plugins/decisions/**`、`scripts/hub/**`、`desktop/**`、`tests/**`、`ts/package.json`、`ts/bun.lock`；证据：V04、V05、V01、scope；目的：本片只加 E2 能力，不破坏内核自测、变异基准与受锁插件。
- D09：新增 `ts/packages/hub/test/dod-evidence-audit-and-jev.test.ts`（`bun:test`，无 `.skip`/`.only`/`.todo`）真实覆盖第 6 步列出的五组场景：十类告警逐项、deleted/binary/元数据/旧报告/`{repo}` 缺 key 边界、`runJev("6j-jev")` Pass 1 出站 state 与 `<= 4500` 码点及 `[FAILED_CHECK_CITED:D02]`、Pass 2 单 DoD 隔离与告警置顶、真实 `turnPrompt` 终审提示词含 `src/<file>:L<start>-L<end>` 与告警且一审不含该表；测试不 mock 被测审计/切片/提示词实现（仅决策 `ask` 用最小替身捕获出站状态）；证据：V01、V02、V03、V04、G01；目的：用可执行规格锁定十条机械规则与两下游联动，而非只测格式化。
- D10：V01–V05 全部退出码 0 且通过计数匹配（V02/V03/V04 的 `bun test` 输出为 `[1-9]\d* pass` 且无 fail/skip/todo，V05 为 `[1-9]\d* passed`），G01 在实现后通过；所有修改与新增严格落在 Scope 允许集合内、无未跟踪临时文件、无不可见字符；执行报告按 D01–D10 给出真实实现位置（`file:line`）与测试名、各检查实际退出码与关键断言、`contract_conflicts`/`interpretations` 等没有内容的字段写空数组或“无”；证据：V01、V02、V03、V04、V05、G01、scope、review；目的：候选可安全集成、验收可追溯。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（含既有锚点原文与预期不一致，或 `mutation-specs.test.ts` 因既有锚点无法保持而需要改 `ts/mutations/**`）。
- 必须修改允许范围之外的文件才能继续（尤其 `ts/mutations/**`、`scripts/hub/**`、`plugins/decisions/**`、`desktop/**`、`tests/**`、既有测试、`ts/package.json`、`ts/bun.lock`、`tombstone.ts`、`engine.ts`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（不得自行选择一种解释当作完成；按 `contract_conflicts` 记录并报告）。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（按 task-id 汇总，包括返工版本；已用 0 次）
- max_wall_seconds_per_attempt: 1800
- max_wall_seconds_total: 7200（已用 0 秒，为单次时限的 4 倍）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读码与锚点核对 180s；`dod-evidence.ts` 类型/采集/安全读取/十类告警 420s；`runexec.ts` 与 `jev-two-pass.ts` 接线 240s；`prompt.ts` 预核查表注入 120s；新增测试五组场景 420s；V01–V05 回归与修整 300s；报告与收尾 120s；合计 1800s。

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
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/dod-evidence.ts`：`export function auditDodEvidenceMap(hub: Pick<Hub, "repo">, ts: PyDict, runDir: string, postWorkspacePath?: string | null): DodEvidenceAuditResult`
- PS-2 [TYPE_SHAPE] `ts/packages/hub/src/dod-evidence.ts`：`export interface AuditedDodEntry (18 readonly fields in order): strings dodId, contractText, contractEvidence, reportedStatus, implLocation, testName, localResult; nullable strings implFile, implSymbol, testFile; nullable numbers implStartLine, implEndLine; booleans isMetadataDod, implInCandidateDiff; string[] checkIds, passedCheckIds, failedOrMissingCheckIds, warnings`
- PS-3 [TYPE_SHAPE] `ts/packages/hub/src/dod-evidence.ts`：`export interface DodEvidenceAuditResult { readonly hasStructuredEvidence: boolean, readonly entries: AuditedDodEntry[], readonly warnings: string[], readonly unfinishedDodMap: PyDict }`
- PS-4 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`export interface CoarseToFineProbeInput 增补可选字段 dodAudit?: DodEvidenceAuditResult | undefined，其余既有字段与默认值不变`

## Repo navigation

> 以下代码定位由内核在基线 `3a9b7c7a9b0c` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L1429-L1429 — T112 精确锚点；新增 6j 审计接线不得改动此语句。（锚点：`contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS);`）
- NAV-2 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/jev-two-pass.ts`:L671-L677 — Pass 2 单 DoD 状态构造入口；当前只裁剪 dod_evidence_map，需同时隔离 text 和告警。（锚点：`function buildDodSliceState(`）
- NAV-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/jev-two-pass.ts`:L787-L790 — DoD 切片截断点；告警置顶应在此选择之前完成，避免告警 DoD 落入 D_REST。（锚点：`const slices: SliceCandidate[] = [];`）
- NAV-4 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/jev-two-pass.ts`:L759-L761 — 现有 done ID 与合同 DoD 交集筛选入口；排序不得破坏无告警时的原顺序。（锚点：`if (suffix === "6j-jev" && executorReportJson instanceof Map) {`）
- NAV-5 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/prompt.ts`:L746-L746 — 审核提示词私有构造入口；终审预核查表放在此函数的 post 分支。（锚点：`function auditParts(hub: Hub, ts: PyDict, taskId: string, parts: PyValue[], show`）
- NAV-6 [REUSABLE_HELPER] `ts/packages/hub/src/exec.ts`:L204-L208 — 审计器检查状态来源；空结果表示无法区分未运行与不存在，不能据此报 PHANTOM_CHECK。（锚点：`/** attempt 最近一次 check 的逐条结果；没跑过时为空。 */`）
- NAV-7 [REUSABLE_HELPER] `ts/packages/hub/src/mutation-quota.ts`:L283-L286 — 复用 Hunk 解析；审计调用应传全部补丁文件路径，不能沿用非测试文件过滤口径。（锚点：`export function parseCandidatePatchForQuota(`）
- NAV-8 [REUSABLE_HELPER] `ts/packages/hub/src/normative.ts`:L247-L247 — 候选树安全读取入口；拒绝绝对路径、盘符、反斜杠、.. 与 NUL，失败返回 null。（锚点：`export function readGitBlobText(repoRoot: string, commitSha: string, relPosixPat`）
- NAV-9 [PITFALL_OR_INVARIANT] `ts/packages/hub/package.json`:L46-L46 — exports 精确锚点；只追加 ./dod-evidence，保留既有 navigation、audit-forensics、jev-two-pass 等导出。（锚点：`"./navigation": "./src/navigation.ts",`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/prompt.ts`:L251-L894 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-gate-quizs-prompt.ts.json、ts/mutations/hub-r241-prompt.ts.json、ts/mutations/hub-regression-limit.ts.json）：保持 L251-L894 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`"## 只读输入目录里的文件（内核）"`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L180-L1693 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-carry-rewrite-run.ts.json、ts/mutations/hub-check-limits.ts.json、ts/mutations/hub-jev-detail-cmd.ts.json、ts/mutations/hub-jev-detail.ts.json、ts/mutations/hub-jev-stuck-cmd.ts.json、ts/mutations/hub-jev-stuck.ts.（锚点：`const leftovers = why === "failed" || why === "upstream" || why === "rewrite" ? `）

## Rework（返工第 1 轮，内核追加）

- 基线 `c5df45380ffac870ef8acf04d90bba0770a25258` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过；上一轮执行报告里没做完的也列在下面。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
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
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t122_baseline.py::test_static_frozen_surface_exports_and_real_wiring - AssertionError: PS-1 exact signature
    assert None
     +  where None = <function search at 0x00000000011DFBA0>('export\\s+function\\s+auditDodEvidenceMap\\s*\\(\\s*hub\\s*:\\s*Pick\\s*<\\s*Hub\\s*,\\s*[\\"\']repo[\\"\']\\s*>\\s*,...\s*:\\s*string\\s*,\\s*postWorkspacePath\\??\\s*:\\s*string\\s*\\|\\s*null\\s*,?\\s*\\)\\s*:\\s*DodEvidenceAuditResult', '// DoD 证据映射审计器：以合同 definition_of_done、executor-report.json、scope.json、candidate.patch\n// 与 latestChecks(runDir) 交叉核对...dCodePoints(localResult, 180)],\n          ["warnings", []],\n        ]));\n      }\n    }\n  }\n  return result;\n}\n', re.DOTALL)
     +    where <function search at 0x00000000011DFBA0> = re.search
     +    and   re.DOTALL = re.S
    FAILED tests/test_gate_t122_baseline.py::test_dynamic_ten_warning_classes_fields_order_and_unfinished_map - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ []\n- [\n-   'D01',\n-   'D02',\n-   'D03',\n-   'D04',\n-   'D05',\n-   'D06',\n-   'D07',\n-   'D08',\n-   'D09',\n-   'D10',\n-   'D11'\n- ]\n"}
    FAILED tests/test_gate_t122_baseline.py::test_dynamic_legacy_metadata_deleted_binary_and_unsafe_inputs - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   {\n+     checkIds: [],\n+     contractEvidence: '',\n+     contractText: '',\n+     dodId: 'D01',\n+     failedOrMissingCheckIds: [],\n+     implEndLine: null,\n+     implFile: null,\n+     implInCandidateDiff: false,\n+     implLocation: '',\n+     implStartLine: null,\n+     implSymbol: null,\n+     isMetadataDod: false,\n+     localResult: '',\n+     passedCheckIds: [],\n+     reportedStatus: 'done',\n+     testFile: null,\n+     testName: '',\n+     warnings: []\n+   },\n+   {\n+     checkIds: [],\n+     contractEvidence: '',\n+     contractText: '',\n+     dodId: 'D02',\n+     failedOrMissingCheckIds: [],\n+     implEndLine: null,\n+     implFile: null,\n+     implInCandidateDiff: false,\n+     implLocation: '',\n+     implStartLine: null,\n+     implSymbol: null,\n+     isMetadataDod: false,\n+     localResult: '',\n+     passedCheckIds: [],\n+     reportedStatus: 'blocked',\n+     testFile: null,\n+     testName: '',\n+     warnings: []\n+   }\n+ ]\n- []\n"}
    FAILED tests/test_gate_t122_baseline.py::test_dynamic_line_shapes_empty_file_and_diff_boundaries - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"all line-shape fixtures must be audited\n+ actual - expected\n\n+ []\n- [\n-   'L01',\n-   'L02',\n-   'L03',\n-   'L04',\n-   'L05',\n-   'L06',\n-   'L07',\n-   'L08',\n-   'L09'\n- ]\n"}
    FAILED tests/test_gate_t122_baseline.py::test_dynamic_runjev_pass1_audit_injection_and_legacy_noop - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'README.md', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t122_baseline.py::test_dynamic_pass2_audited_slices_isolate_text_and_prioritize_warnings - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'README.md', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"warned D09 must displace the eighth slot\n\ntrue !== false\n"}
    FAILED tests/test_gate_t122_baseline.py::test_dynamic_turn_prompt_precheck_table_and_stage_guards - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    7 failed, 1 passed in 9.93s

- V01：退出码 2 ≠ 期望 0

                    Type '[string, string[]]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'string[]' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, string])[] | null | undefined): Map<string, string>', gave the following error.
        Type '[string]' is not assignable to type 'string'.
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(141,48): error TS2769: No overload matches this call.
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
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(165,48): error TS2769: No overload matches this call.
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
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(201,24): error TS18049: 'entry' is possibly 'null' or 'undefined'.
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(201,30): error TS2339: Property 'keys' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'keys' does not exist on type 'string'.
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(203,14): error TS18049: 'entry' is possibly 'null' or 'undefined'.
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(203,20): error TS2339: Property 'get' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'get' does not exist on type 'string'.
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(204,14): error TS18049: 'entry' is possibly 'null' or 'undefined'.
    packages/hub/test/dod-evidence-audit-and-jev.test.ts(204,20): error TS2339: Property 'get' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'get' does not exist on type 'string'.

- V02：退出码 1 ≠ 期望 0; 输出命中禁止模式 [1-9]\d* fail

    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.27ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [6.93ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [40.37ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [7.38ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [271.93ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [262.65ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [253.46ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [206.08ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [13.05ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [623.22ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [254.51ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [619.51ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [794.15ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [437.38ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [38.28ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [5.60ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [4.71ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [4.25ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [4.78ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [1.01ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [44.66ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [262.37ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [237.30ms]
    
    8 tests failed:
    (fail) dod-evidence audit > D02: old three-field dod report returns hasStructuredEvidence=false [8.74ms]
    (fail) dod-evidence audit > D03: EVIDENCE_GAP warning [3.06ms]
    (fail) dod-evidence audit > D03: PHANTOM_CHECK warning [4.32ms]
    (fail) dod-evidence audit > D03: FAILED_CHECK_CITED warning [4.30ms]
    (fail) dod-evidence audit > D03: MISSING_IMPL_LOCATION warning [3.88ms]
    (fail) dod-evidence audit > D03: MISSING_TEST_NAME warning [2.60ms]
    (fail) dod-evidence audit > D04: unfinishedDodMap key order and truncation [2.92ms]
    (fail) dod-evidence audit > D02: SCOPE_OR_REVIEW metadata DoD zero warnings [2.85ms]
    
     312 pass
     8 fail
     3484 expect() calls
    Ran 320 tests across 21 files. [188.00s]

- 另有 1 条检查没过，日志从略。

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D08（not_done）：[checks:V04] impl=SCOPE_OR_REVIEW | test=SCOPE_OR_REVIEW | 未运行 V04 验证变异锚点（时间不足）；需验收端独立运行 bun test packages/contracts/test/mutation-specs.test.ts 确认全绿
- D10（not_done）：[checks:V01,V02,V03,V04,V05] impl=SCOPE_OR_REVIEW | test=SCOPE_OR_REVIEW | 未运行 V01-V05 验证（时间不足）；需验收端独立运行全部检查确认退出码 0 与通过计数
