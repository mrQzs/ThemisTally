# TASK: t119-jev-volume-calibration-j2

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: e64f63aaa8cf2370692127f19b55050853dcbd78
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在 `ts/packages/hub/src/jev-two-pass.ts` 与 `ts/packages/hub/src/runexec.ts` 落地 J2 的三项能力：用按文件公平配额、硬上限 `<= maxChars`（默认 5600 码点）的 `buildBalancedDiffExcerpt` 取代 `runJev` 的补丁前缀硬截断，并在 6j 状态里附带可回收的 `diff_by_file`；用纯客观指标实现 `SMALL / MEDIUM / LARGE` 三档 `computeJevVolumeProfile` 与动态有效阈值、探针水位；用纯函数 `evaluateCalibratedGating` 统一计算 action 拦截、大任务 Pass 2 微切片印证消假阳与 `required_rebuttal_ids`，并把 `volume_profile`、`calibration_downgraded`、`calibration_downgraded_dims`、`required_rebuttal_ids` 追加进 `ts.jev[suffix]` 记录并输出体量档位摘要。历史空合同/空补丁夹具（含 `hub-it06`）保持 `MEDIUM`（0.35 / 0.70 / 0.52）零波动。

## Non-goals
- 不改 `ts/packages/hub/src/inputs.ts`、`audit.ts`、`audit-forensics.ts`、`turn.ts`、`ts/packages/broker/src/adjudicator.ts` 与 `scripts/hub/worker.md`；审核快照脱敏与 `jev_advisory_rebuttals` 守卫留给 J3。
- 不改锁定题库 `plugins/decisions/**`（含 `questions/*.json` 与 `lock.json`）、不改 `ts/mutations/*.ts.json`、不改 `ts/packages/hub/package.json`（`./jev-two-pass` 已导出）、不改 `ts/package.json` 与 `ts/bun.lock`。
- 不改 `tests/test_gate_t112_baseline.py`，不改 `ts/packages/hub/test/hub-it06.test.ts`，不改 `ts/packages/hub/test/jev-two-pass-probing.test.ts`；不放宽、不删除任何既有断言。
- 不新增依赖、不新增包导出、不新增持久化文件；不把 `required_rebuttal_ids` 接成审核守卫，不改 UI。
- 不改 `runCoarseToFineProbing` 的返回键集合（仍只有 `localization_status`、`heatmaps`、`hotspots`），不改其 8 切片上限、20 秒总预算、单次 `Promise.all` 并发屏障、逐切片失败 fail-open 与不改输入状态/题库的语义。
- 不在 `jev-two-pass.ts` 新增 `## Public surface` 之外的任何 `export`；旧导出 `extractContractMiddleExcerpt`、`splitPatchByFile`、`packJevStateWithinCap`、`runCoarseToFineProbing`、`formatJevGatingReworkBlockers`、`ProbeAsk`、`CoarseToFineProbeInput`、`JevProbeOptions` 的签名与既有行为保持不变。

## Repository facts
- 入口与复用点：
  - `ts/packages/hub/src/jev-two-pass.ts`：已有 `splitRawLines`、`stripEol`、`codePoints`（来自 `@themis/base/pyre`）、`deepClone`、`measureSerializedCodePoints`；已有导出见上；`packJevStateWithinCap` 当前先 `redactState(cloned)`，再按 `shrinkOrder = ["contract_middle_excerpt", "exec_summary", "diff_summary", "planned_goal", "contract_markdown"]` 缩减，再按 `deleteOrder = ["definition_of_done", "observations", "contract_scope", "contract_goal", "contract_summary", "executor_report"]` 删除；`runCoarseToFineProbing` 当前 `probeWatermark` 缺省 0.52、`effectiveReview` 缺省取 `battery.thresholds.review` 或 0.35，返回键固定为 `localization_status`、`heatmaps`、`hotspots`。
  - `ts/packages/hub/src/runexec.ts`：`isJevActionFlag` 为文件私有函数；`const JEV_CONTEXT_CHARS = 8000;`；`export async function runJev(hub: Hub, ts: PyDict, suffix: string, deps: ExecDeps = REAL_EXEC_DEPS, probeOptions?: JevProbeOptions): Promise<PyDict>`；6j 分支从 `runDir` 读 `executor-report.json`、`scope.json`、`observations.json`、`summary.md`、`candidate.patch`，当前 `diffExcerpt = codePoints(pyStrip(rawPatchText)).slice(0, 5600).join("")`；Pass 1 调用 `deps.ask(settings, ledgerPath, battery, packJevStateWithinCap(state), context)`；随后 `runCoarseToFineProbing({...})` 传 `probeWatermark: probeOptions?.probeWatermark`、`effectiveReview: probeOptions?.effectiveReview`、`nowMs: probeOptions?.nowMs`；`record` 当前 13 键顺序为 `status, reason, answers, battery, battery_version, at, mode, action_flags, gated_blocked, localization_status, heatmaps, hotspots, action_criteria`；`reportJevStuck`、`jevStuck`、`JEV_STUCK` 在文件尾部。
  - `ts/packages/hub/src/normative.ts`：`export function extractNormativeContract(contractMd: string): string` 剔除动态尾节与 Identity 的 `plan_version`、`base_sha`、`executor` 行；`jev-two-pass.ts` 可直接 `import { extractNormativeContract } from "./normative.ts"`（normative 只依赖 node 标准库，无循环依赖）。
  - `ts/packages/hub/src/exec.ts`：`export function jevFlag(answer: PyValue, question: PyValue, thresholds: PyValue): string` 读取 `thresholds.action` / `review` / `severity_action`；`@themis/dispatcher/decision-records` 的 `answerValue(answer)` 对 `noul` 返回置信度 `|2p-1|`，对 `score` 直接取 `confidence`。
  - `ts/packages/base/src/secrets.ts`：`redactState(value, limit = 6000)` 递归处理每个字符串，单个字符串超过 6000 码点时按码点截成头 3000 + `"\n[...]\n"` + 尾 3000；`fullExcerpt` 与 `diff_by_file` 每项都 <= 5600，因此不会再触发中段腰斩。
  - `ts/plugins` 无关；锁定题库 `plugins/decisions/questions/report-screen.json` 的 `thresholds` 为 `{"review": 0.35, "action": 0.70, "severity_action": 2.0}`；`loadContractScreen()` 加载模板里的 `contract-screen` 题库。
- 既有测试与硬约束：
  - `tests/test_gate_t112_baseline.py` 静态断言 `runexec.ts` 含 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`、`DYNAMIC_SECTION_RE` 匹配 `Rework|Retry|Tombstone`、`state.set("contract_middle_excerpt", excerpt)` 等，必须原样保留。
  - `tests/test_gate_t118_baseline.py` 断言 `jev-two-pass.ts` 的旧导出存在、`runJev` 签名含 `probeOptions?: JevProbeOptions`、`runexec.ts` 含 `from "./jev-two-pass.ts"`、`packJevStateWithinCap(state)`、`settings.timeout_seconds = 10.0;`、`settings.budget_seconds = 10.5;`、`runCoarseToFineProbing({`、`state.set("contract_middle_excerpt", excerpt)`、`formatJevGatingReworkBlockers(jev6, battery)`、`pyItem(ts, "jev")`、`why === "jev_gating"`、`why === "audit" || why === "jev_gating"`、热力标题与 `- localization_status:` / `- hotspot:` 文案；动态用例对 `runCoarseToFineProbing` 断言返回键恰为 `["localization_status", "heatmaps", "hotspots"]`；对 6j `runJev` 断言 `record.keys()` 原 13 键列表（本次按 `gate_compat` 精确演进为 13 键 + 4 新键）、`gated_blocked === true`、`localization_status === "PROBED"`、`heatmaps.get("claims_unsupported").length === 3`、`action_criteria` 精确 Map、`action_flags` 含 `claims_unsupported` 与 `→ 定位病灶: D02=0.93`、Pass 1 state 满足 `contract_markdown` 不含 `REWORK_SENTINEL` 且 <= 8000 码点、含 `contract_middle_excerpt`、`exec_summary` 与 `diff_summary` 各 <= 5600 码点、`dumps(redactState(st), {ensureAscii:false,separators:[",",":"]})` <= 19200 码点、`ctx.keys()` 恰为 `["task", "stage"]`。
  - `ts/packages/hub/test/hub-it06.test.ts` 的 IT-06D 夹具：合同 md 为 `# Contract\n\n## Goal\n` 加约 3320 码点的 `longGoal`（规范正文约 3340 码点，> 2500 且 < 6000）；合同 json 的 `scope.allowed_modified_files` 只有 `README.md`、`definition_of_done` 为长度 1 的数组 `["done"]`；`mockTrippingAsk` 对第一道 `noul` 题返回 0.99，期望 gating 仍拦截、advisory 不拦截，因此 3j 档位为 `MEDIUM`（阈值保持 0.35 / 0.70 / 0.52）即可零波动。
  - `ts/packages/hub/test/jev-two-pass-probing.test.ts` 与 `tests/test_gate_t118_baseline.py` 有一批直接调用 `runCoarseToFineProbing` 的用例不传 `probeWatermark` / `effectiveReview`，必须继续得到 0.52 / 0.35 缺省行为；`packJevStateWithinCap` 既有断言（小状态等于 `redactState(state)[0]`、超限 <= 19200、幂等）保持不变。
  - `ts/packages/contracts/test/mutation-specs.test.ts` 要求所有活跃 `ts/mutations/*.ts.json` 的 `old` 原文在目标文件中恰好出现 `count`（缺省 1）次；`runexec.ts` 内 `await reportJevStuck(hub);`（含行首两个空格与换行）是 `hub-jev-stuck.ts.json` 的活跃锚点，`jevStuck`/`reportJevStuck`/`JEV_STUCK` 及 `hub-jev-detail*.ts.json`、`hub-r242.ts.json`、`hub-k1.ts.json`、`hub-r237.ts.json`、`hub-carry-rewrite-run.ts.json`、`hub-check-limits.ts.json` 在 `runexec.ts` 其他段的锚点都必须保持原文与出现次数不变；`ts/packages/contracts/test/source-hygiene.test.ts` 要求源码无不可见字符。
  - `ts/packages/hub/test/public-surface-gate.test.ts` 不涉及 `jev-two-pass.ts` 导出清单，但 `public_surface` 与 `fanout_waivers` 会由内核在执行前校验。
- 工具链与锁文件：`ts/package.json` 声明 `packageManager: bun@1.4.2`、`typescript: 6.0.3`、脚本 `typecheck: tsc -p tsconfig.json`；锁文件 `ts/bun.lock`；`ts/node_modules` 被 `.gitignore` 的 `ts/**/node_modules/` 忽略，`postinstall` 写的戳记也在 `ts/node_modules/.themis-installed`。
- 仓库外事实（站主 20261228T034630197084Z-owner-6aa628 已实测核实）：运行机已安装 Bun 1.4.2、TypeScript 6.0.3、Python pytest 与 `scripts/hub/gate_probe.py`（`run_bun_probe`）；已在基线 `90171c85` 实测 `bun run typecheck`、`bun test`、`tests/test_gate_t112_baseline.py`、`tests/test_gate_t118_baseline.py` 均退出码 0。本字片不要求执行端在动手前重跑整套基线（内核在执行前已记录基线检查）。

## Scope
- allowed_modified_files:
  - ts/packages/hub/src/jev-two-pass.ts
  - ts/packages/hub/src/runexec.ts
  - tests/test_gate_t118_baseline.py
  - ts/packages/hub/test/jev-volume-calibration.test.ts
- allowed_new_files:
  - ts/packages/hub/test/jev-volume-calibration.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t119_*.py
  - tests/test_gate_t112_baseline.py
  - ts/packages/hub/test/hub-it06.test.ts
  - ts/packages/hub/test/jev-two-pass-probing.test.ts
  - ts/packages/hub/package.json
  - ts/package.json
  - ts/bun.lock
  - ts/mutations/**
  - plugins/decisions/**
  - ts/packages/hub/src/inputs.ts
  - ts/packages/hub/src/audit.ts
  - ts/packages/hub/src/audit-forensics.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/broker/src/adjudicator.ts
  - scripts/hub/worker.md
- dependency_changes: forbidden（不增删依赖、不改 package.json 与 bun.lock）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### A. 纯函数契约（`ts/packages/hub/src/jev-two-pass.ts`）
- `BalancedDiffBundle`（PS-2）、`buildBalancedDiffExcerpt(patchText: string, maxChars?: number): BalancedDiffBundle`（PS-1，`maxChars` 缺省 5600）。
- `JevVolumeTier`（PS-3）、`JevVolumeProfile`（PS-4）、`JevVolumeInput`（PS-5）、`computeJevVolumeProfile(input: JevVolumeInput): JevVolumeProfile`（PS-6）。
- `JevCalibrationInput`（PS-7）、`JevCalibrationResult`（PS-8）、`evaluateCalibratedGating(input: JevCalibrationInput): JevCalibrationResult`（PS-9）。
- 以上三个函数都是纯函数：不读文件、不读 `Date`/`process`、不修改入参（Map/数组/对象内部值不得被就地改写），相同输入反复调用返回相同结果；除 PS-1..PS-9 的 9 个符号外不新增任何 `export`。内部切片/截断辅助函数保持文件私有。

### B. `buildBalancedDiffExcerpt`（公平配额 Diff 打包器）
- 切块：按原始行切分（保留每行行尾换行，优先复用 `splitRawLines`/`stripEol`），行首去 EOL 后以 `diff --git ` 开头的行开始新块。路径键按既有 `splitPatchByFile` 同一规则：`/^diff --git a\/(.+) b\/(.+)$/` 命中取 `m[2]`，不命中（含引号路径等）归入键 `"(patch)"`。同名路径的多个块按出现顺序拼接合并成一块，Map 插入位置取首次出现的顺序。
- 无 `diff --git ` 头的回退：整段补丁中存在以 `@@` 开头、或以 `--- ` / `+++ ` 开头、或去 EOL 后恰为 `"---"` / `"+++"` 的行时，把整段补丁作为单块，键固定为 `"(patch)"`。空串、纯空白或不含上述任何特征的文本返回 `{ fullExcerpt: "", perFileDiffs: 空 Map, changedLines: 0, fileLineCounts: 空 Map }`。
- 真实改动行统计：对每个合并后的块逐行（去 CRLF/CR/LF 后）计数，行首为 `+` 且不以 `"+++ "` 开头且去 EOL 后不等于 `"+++"` 计 1 行，行首为 `-` 且不以 `"--- "` 开头且去 EOL 后不等于 `"---"` 计 1 行；`fileLineCounts` 记录每个路径的计数，`changedLines` 是所有块计数之和。`diff --git`、`index`、`---`/`+++` 文件头与 `@@` 头都不计入。
- `perFileDiffs`：对每个合并后的块独立做公平截断，每个值硬上限 5600 码点（与 `maxChars` 取值无关，始终 5600）；未被截断的块原样保留，被截断的块按下面“单块公平截断”规则产出并带截断标记。
- `fullExcerpt` 总额分配（两轮注水）：`maxChars = Math.max(0, Math.floor(maxChars))`，块数 N：
  1. `baseShare = Math.max(180, Math.floor(maxChars / N))`；若 `N * 180 > maxChars`，则 `baseShare = Math.floor(maxChars / N)`。
  2. 第一轮：码点数 `<= baseShare` 的块原样全取，回收 `baseShare - len` 之和为 `surplus`；其余为待裁剪大块。
  3. 第二轮：`sumExcess = 所有待裁剪大块的 (len - baseShare) 之和`；每个待裁剪大块预算 `budget_i = baseShare + Math.floor(surplus * (len_i - baseShare) / sumExcess)`（`sumExcess === 0` 时 `budget_i = baseShare`）；按“单块公平截断”把块压到 `<= budget_i` 码点。
  4. 把所有块输出按路径首次出现顺序直接拼接（不额外插分隔符）得到 `fullExcerpt`；若仍有任何原因超过 `maxChars`，最后再按码点硬截到 `maxChars`。无论输入如何，必须满足 `[...fullExcerpt].length <= maxChars`。
- 单块公平截断（预算 B 码点，B >= 0）：
  - 块的码点数 `<= B`：原样返回，不附标记。
  - 否则：把块拆成“首个 `@@` 之前的文件头行”和各 Hunk（每个 Hunk 以其 `@@` 头行开头）。先按原顺序保留文件头行；若文件头总长已超过 B，则把文件头按码点截到 B 后返回（仍保证 <= B）。文件头之后，按原顺序尽量纳入能完整放下的全部 `@@` 头行（一旦某个 `@@` 头放不下就停止继续加头），剩余空间按码点预算在各 Hunk 的 `+`/`-` 改动行（以及上下文行可选，但不得把 `+`/`-` 行首改写成别的字符）之间均匀轮流抽取（第 1 轮每 Hunk 各取 1 行、第 2 轮再各取 1 行……，Hunk 内按原行序；抽到的行含其原行尾换行、超过剩余预算的最后一行按码点截断或跳过，直至放不下下一行）。截断发生在原块有任何内容被舍弃时：在已选内容末尾附固定标记 `"\n... [file diff truncated fairly] ...\n"`（若剩余预算不足容纳整段标记，则把标记截成能放下的前缀，绝不突破 B）。
  - 结果必须保持：文件头（`diff --git` 至少为其前缀，预算 >= 块头长度时完整）存在；被截断的大文件末尾或其前缀中含 `... [file diff truncated fairly] ...` 标记；所有保留的 `+`/`-` 行仍以原 `+`/`-` 开头；不整块丢弃任何在第二轮拿到正预算的文件。
- `maxChars` 边界：`maxChars <= 0` 时 `fullExcerpt` 为 `""`；`maxChars` 很小（如 5、33、200）时仍严格 `[...fullExcerpt].length <= maxChars`；6 文件共 600 行（约 24000 字符）的补丁在默认 5600 下 `changedLines === 600`，`[...fullExcerpt].length <= 5600`，6 个文件的 `diff --git` 头与各自 `@@` 头都出现在 `fullExcerpt` 中。非 BMP 字符（如 emoji）全部按码点计数，不得用 UTF-16 `.length` 做预算判断。

### C. `packJevStateWithinCap` 与 `diff_by_file` 回收
- `packJevStateWithinCap(state, maxChars = 19200)` 保留既有行为：先 `deepClone` 再 `redactState`，未超限直接返回脱敏结果（与 `redactState(state)[0]` 相等），幂等（`packJevStateWithinCap(packJevStateWithinCap(s))` 等于 `packJevStateWithinCap(s)`）。
- 回收优先级：`diff_by_file` 是最低优先级明细。脱敏后若 `measured > maxChars` 且结果中存在 `diff_by_file`，必须**先于任何 `shrinkOrder` 缩减**整体删除 `diff_by_file` 并重新测量（落实“优先删除 `diff_by_file`、保留 `diff_summary` 主摘要”：若等到 `deleteOrder` 或让 `shrinkOrder` 先跑，`shrinkOrder` 会先把 `diff_summary` 甚至 `contract_markdown` 缩减/删除，违背主摘要保留）。删除 `diff_by_file` 后仍超限时，再按原 `shrinkOrder = ["contract_middle_excerpt", "exec_summary", "diff_summary", "planned_goal", "contract_markdown"]` 缩减，最后按原 `deleteOrder = ["definition_of_done", "observations", "contract_scope", "contract_goal", "contract_summary", "executor_report"]` 删除，最后兜底仍按既有做法逐键删除直到 `<= maxChars` 或只剩必要键。
- `diff_summary` 不进入 `deleteOrder`，且 `diff_by_file` 先被回收的前提下保持主摘要不被整键删除；`diff_by_file` 不在 `shrinkOrder` 中、也不被按内容缩减，只做整键删除。
- 任何输入下最终 `dumps(redactState(packed)[0], { ensureAscii: false, separators: [",", ":"] })` 的码点数 `<= maxChars`（默认 19200）。

### D. `computeJevVolumeProfile`（三档客观画像）
- 输入字段语义（均为客观量，不读执行端自述）：
  - `suffix`：`"3j-jev"` 或 `"6j-jev"`。
  - `mdText`：原始合同 Markdown 全文（读不到合同或空文件时为 `""`）；`normativeChars = codePoints(extractNormativeContract(mdText)).length`（用原始合同，不用压缩后的 `contractMd`）。
  - `contract`：合同 JSON（`PyValue`，可能是 `Map` 或普通对象，缺失为空 `Map`）；`dodCount` 取 `contract.definition_of_done` 为数组时的长度，否则 0。
  - `fileCount`：`suffix === "3j-jev"` 时取 `contract.scope` 的 `allowed_modified_files`、`allowed_new_files`、`allowed_deleted_files` 三数组（只取字符串项），逐项 `pyStrip` 后跳过空串、`"无"` 以及含 `*` 或 `?` 的模式串，再按首次出现去重后的数量；`suffix === "6j-jev"` 时取 `scope.json.files` 数组长度，为 0 或缺失时回退 `patchFileCount`（即 `buildBalancedDiffExcerpt(...).perFileDiffs.size`）。
  - `changedLines`：`3j-jev` 恒传 0；`6j-jev` 传 `buildBalancedDiffExcerpt(rawPatchText).changedLines`。
  - `baseReview`、`baseAction`：从 `thresholds`（`PyValue`，可 `Map` 或普通对象）读 `review` / `action`，为有限数字则用之，否则分别回退 `0.35` / `0.70`。
- 分层（按顺序判定，先 LARGE 后 SMALL）：
  1. `LARGE`：`(suffix === "6j-jev" && changedLines >= 250) || fileCount >= 5 || dodCount >= 6 || normativeChars >= 6000`。此时 `probeWatermark = 0.50`，`effectiveReview = baseReview`，`effectiveAction = Math.min(0.78, Number((baseAction + 0.06).toFixed(2)))`（基准 0.70 时为 0.76）。
  2. `SMALL`：不满足 LARGE，且 `fileCount === 1` 且 `dodCount >= 1 && dodCount <= 2` 且 `normativeChars > 0 && normativeChars <= 2500` 且（`suffix === "3j-jev"` 或 `(changedLines > 0 && changedLines <= 40)`）。此时 `probeWatermark = 0.50`，`effectiveReview = Math.max(0.28, Number((baseReview - 0.03).toFixed(2)))`（基准 0.35 时为 0.32），`effectiveAction = Math.max(0.60, Number((baseAction - 0.06).toFixed(2)))`（基准 0.70 时为 0.64）。
  3. `MEDIUM`：其余全部情况（含 6j 空补丁 `changedLines === 0` 且不满足 LARGE、空合同/空 DoD 且不满足 LARGE、`normativeChars === 0`、`dodCount === 0` 或 > 2 但不足 6、`fileCount` 2..4 且无 LARGE 触发等）。此时 `probeWatermark = 0.52`，`effectiveReview = baseReview`，`effectiveAction = baseAction`。
- 基准 `0.35 / 0.70` 下三档常量为：`SMALL`（0.32 / 0.64 / 0.50）、`MEDIUM`（0.35 / 0.70 / 0.52）、`LARGE`（0.35 / 0.76 / 0.50）。边界值按上述 `>=` / `<=` / `>` 严格判定：`fileCount = 4` 不触发 LARGE、`fileCount = 5` 触发；`dodCount = 5` 不触发、`6` 触发；`changedLines = 249` 不触发 LARGE、`250` 触发（仅 6j）；`normativeChars = 6000` 触发 LARGE、`2500` 与 `0` 的 SMALL 边界同理；6j 的 `changedLines = 40` 可为 SMALL、`41` 不可、`0` 不可。

### E. `evaluateCalibratedGating`（校准拦截、大任务消假阳与 `required_rebuttal_ids`）
- 输入 `JevCalibrationInput`：`profile`、`answers`（Pass 1 的 `answers`，`PyValue`）、`heatmaps`（`probeResult.heatmaps`，`PyValue`）、`localizationStatus`（`probeResult.localization_status` 字符串）、`thresholds`（有效阈值，见 F 节）。所有遍历按题名 `cmpCodePoints` 升序；`answers` 非 Map、缺项、非有限数值、非 `noul`/`score` 类型一律忽略且不抛异常。
- 逐题处理：
  - `noul` 题：取有限 `p1 = answer.noul`。该题微切片列表 `slices` 为 `heatmaps.get(name)` 中每项是 Map 且 `slice_id` 为字符串、`prob` 为有限数字的条目（只算 `heatmaps` 里的成功条目，数量即“成功微切片数”）；`sliceCount = slices.length`，`maxSliceProb = max(prob)`（无切片时视为不存在）。`actionCandidate = p1 >= profile.effectiveAction`。
    - 降级条件（全部满足才降级）：`actionCandidate` 且 `profile.tier === "LARGE"` 且 `localizationStatus === "PROBED"` 且 `sliceCount >= 2` 且 `maxSliceProb < 0.55`（严格小于，0.55 不降级）。降级时该题不进入 `flaggedActionQuestions`，题名按序进入 `calibrationDowngradedDims`；否则若 `actionCandidate` 则题名按序进入 `flaggedActionQuestions`（`SINGLE_SLICE` 的本地归因条目不算 Pass 2 印证，`LOW_WATERMARK`、`SKIPPED_TIME_BUDGET`、`NOT_ANSWERED` 同样不降级）。
    - `required_rebuttal_ids`（按题名序累积、全局去重、保持首次出现顺序）：
      - `sliceCount >= 2`：把 `slices` 按 `prob` 降序、`prob` 相同按 `slice_id` 升序排序后，取 `prob >= 0.62` 的前 3 条，加入 `<题名>.<slice_id>`。若该题已降级，另取排序后的第 1 条（最高分微切片）加入 `<题名>.<slice_id>`（即使其 `prob < 0.62`；降级时它与上面的 >= 0.62 集合互斥）。
      - `sliceCount < 2`：当 `p1 >= 0.64` 时，若 `sliceCount === 1` 加入 `<题名>.<slice_id>`，否则加入父题名 `<题名>`；`p1 < 0.64` 不加入任何 ID（如 `p1 = 0.56` 且所有微切片 `<= 0.25` 时该题贡献为空）。
  - `score` 题：取有限 `score` 与 `confidence`（缺省 0）。`score` 始终按 `thresholds.severity_action`（缺省 99）判定：`score >= severity_action` 时进入 `flaggedActionQuestions`，绝不因 tier 或微切片降级。`score >= 1.8 && confidence >= 0.50` 时把父题名（如 `risk` / `severity`）加入 `required_rebuttal_ids`。
  - 其他 `type`：跳过。
- 输出 `JevCalibrationResult`：`flaggedActionQuestions`（题名升序）、`calibrationDowngraded`（`calibrationDowngradedDims.length > 0`）、`calibrationDowngradedDims`（题名升序）、`requiredRebuttalIds`（确定性顺序，跨题去重）。

### F. `runJev` 接线（`ts/packages/hub/src/runexec.ts`）
- 保留 `isJevActionFlag` 与 `JEV_CONTEXT_CHARS = 8000`；扩展 `./jev-two-pass.ts` 的 import 以引入 `buildBalancedDiffExcerpt`、`computeJevVolumeProfile`、`evaluateCalibratedGating` 与所需类型。raw 合同 Markdown 要在 `try` 外可读（如外层 `let contractMdRaw = ""`，`try` 内 `const mdText = readText(mdPath);` 后赋 `contractMdRaw = mdText;`），并逐字保留 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 这一行。
- 6j 分支：读 `scope` 后计算 `scopeFileCount = Array.isArray(pyGet(scope, "files")) ? pyGet(scope, "files").length : 0`；`bundle = buildBalancedDiffExcerpt(rawPatchText)`（默认 5600）；状态里 `diff_summary` 取 `bundle.fullExcerpt`（非空才加，保留现有 truthy 条件）；`bundle.perFileDiffs.size > 0` 时加入 `["diff_by_file", new Map(bundle.perFileDiffs)]`（`PyDict` Map：路径 → <= 5600 码点串）。不再用 `codePoints(pyStrip(rawPatchText)).slice(0, 5600)` 前缀截断。3j 分支 `changedLines = 0`、`scopeFileCount = 0`、`patchFileCount = 0`。
- buildFileSlice 与 buildDodSliceState（探针切片）构造出的切片状态必须 `delete("diff_by_file")`，不得让单个微切片继承全量逐文件明细；其余切片隔离、8 片上上限、并发屏障与 fail-open 语义保持原样。
- `thresholds` 取 `or(pyGet(battery, "thresholds"), new Map())`；`profile = computeJevVolumeProfile({ suffix: suffix === "3j-jev" ? "3j-jev" : "6j-jev", mdText: contractMdRaw, contract, scopeFileCount, patchFileCount: perFileDiffs.size, changedLines, thresholds })`。
- Pass 1 仍调用 `deps.ask(settings, ledgerPath, battery, packJevStateWithinCap(state), context)`（保留 `packJevStateWithinCap(state)` 原文）。随后调用 `runCoarseToFineProbing({...})`，其中 `probeWatermark: probeOptions?.probeWatermark ?? profile.probeWatermark`、`effectiveReview: probeOptions?.effectiveReview ?? profile.effectiveReview`，`nowMs: probeOptions?.nowMs` 不变；其余入参与 `deadlineMs: startedMs + 20000` 不变。
- 有效阈值 Map：复制 `thresholds` 的键后覆写 `review = profile.effectiveReview`、`action = profile.effectiveAction`，`severity_action` 若原为有限数字则原样保留（缺失时不写该键、沿用缺省 99）；该 Map 传给 `jevFlag(answer, question, effectiveThresholds)` 与 `evaluateCalibratedGating`，`isJevActionFlag` 若继续使用也传同一 Map。score 题的 `severity_action` 不随档位变化。
- 拦截判定改由 `decision = evaluateCalibratedGating({ profile, answers, heatmaps: probeHeatmaps, localizationStatus, thresholds: effectiveThresholds })` 给出：遍历升序题名时，只有 `decision.flaggedActionQuestions` 中的题进入 `flaggedAction` 与 `actionCriteriaMap`，文案格式沿用现有 `label（name）` 与 `→ 定位病灶: <slice_id>=<pyFixed(prob,2)>` 拼接；`gatedBlocked = jevMode === "gating" && pyItem(result, "status") === "answered" && flaggedAction.length > 0`。降级题不进 `action_flags`、不触发 `gated_blocked`，但 `lines` 中仍按 `jevFlag` 输出标签。
- `record` 键顺序：原 13 键（`status, reason, answers, battery, battery_version, at, mode, action_flags, gated_blocked, localization_status, heatmaps, hotspots, action_criteria`）顺序不变，之后依次追加 `volume_profile`、`calibration_downgraded`、`calibration_downgraded_dims`、`required_rebuttal_ids`。
- `volume_profile` 是 `PyDict` Map，键按固定顺序：`tier, fileCount, changedLines, dodCount, normativeChars, baseReview, baseAction, probeWatermark, effectiveReview, effectiveAction`；整数字段 `fileCount`、`changedLines`、`dodCount`、`normativeChars` 用 `BigInt`（PyInt），`tier` 用字符串，其余阈值字段用 number。`calibration_downgraded` 为 boolean；`calibration_downgraded_dims` 与 `required_rebuttal_ids` 为 string 数组。
- report 热力章节：在既有标题 `## 二阶分片热力清单（Coarse-to-Fine Heatmap）` 之后、`- localization_status:` 之前新增一行体量摘要：`- 体量校准档位：<tier>（files=<fileCount>, lines=<changedLines>, dod=<dodCount> -> review=<pyFixed(effectiveReview,2)>, action=<pyFixed(effectiveAction,2)>, watermark=<pyFixed(probeWatermark,2)>）`；既有 `- localization_status:`、每题的 `- <q>: ...` 与 `- hotspot: ...` 行格式原样保留。

### G. 错误与边界、并发与状态
- 所有以上函数对空补丁、空合同、缺失 scope/files/definition_of_done、`answers` 为空/非 Map、`heatmaps` 缺题、非有限概率、非字符串 slice_id 都不得抛异常，按上述确定性回退处理。
- 并发、取消与状态变化：不涉及新的异步或并发逻辑；`runCoarseToFineProbing` 的 8 切片上限、20 秒总预算、单次 `Promise.all` 并发屏障、逐切片失败 fail-open 与不改输入状态/题库的既有语义不得改变。

### H. 兼容性
- 旧导出与旧行为：`extractContractMiddleExcerpt`、`splitPatchByFile`、`packJevStateWithinCap`（除上述 `diff_by_file` 回收优先级外的入参与返回类型）、`runCoarseToFineProbing`（无 `probeWatermark`/`effectiveReview` 传入时仍为 0.52 / 0.35）、`formatJevGatingReworkBlockers`、`ProbeAsk`、`CoarseToFineProbeInput`、`JevProbeOptions` 全部保留，既有 `ts/packages/hub/test/jev-two-pass-probing.test.ts` 与 `tests/test_gate_t118_baseline.py` 的动态/静态断言（除下表唯一一行）不得破坏。
- 唯一允许的既有测试演进：`tests/test_gate_t118_baseline.py` 中 `test_dynamic_carry_guard_start_rework_real_chain` 内的 `record.keys()` 精确列表断言行（基线物理第 554 行），只追加 `volume_profile`、`calibration_downgraded`、`calibration_downgraded_dims`、`required_rebuttal_ids` 四键，原 13 键顺序与其他字符不动（合同末尾 `## 门禁推代对照` 已给出逐字 old / new），该文件不得有其他任何修改。不放宽、不删除、不新增其他断言。
- `tests/test_gate_t112_baseline.py`、`ts/packages/hub/test/hub-it06.test.ts`、`ts/packages/hub/test/jev-two-pass-probing.test.ts`、`ts/packages/hub/package.json`、`ts/package.json`、`ts/bun.lock`、`ts/mutations/*.ts.json`、`plugins/decisions/**` 零改动；`runexec.ts` 中受 `ts/mutations/*.ts.json` 保护的原文（尤其 `  await reportJevStuck(hub);`、`jevStuck` 的 answered 早退、reason 变更早退、since/last/detail 等）与出现次数保持不变，`source-hygiene.test.ts` 无不可见字符。
- `hub-it06.test.ts` IT-06D：合同 json 1 个路径、1 条 DoD、规范正文约 3340 码点 → `MEDIUM`（0.35 / 0.70 / 0.52），0.99 仍触发 action 拦截，期望与基线一致。
- 公开 API 与数据：除 PS-1..PS-9 与 record 的 4 个新键、`state` 的 `diff_by_file` 键、report 新增体量摘要行外，不新增其他公开入口、CLI、HTTP/IPC 路由或持久化格式。

## Steps
1. 读取 Repository facts 中列出的文件，确认函数、常量、断言与基线一致；不一致就停止并报告。
2. 【纯函数与公平打包】在 `ts/packages/hub/src/jev-two-pass.ts` 新增 PS-1..PS-9 的类型与三个纯函数（可按需增加文件私有辅助函数，绝不新增其他 `export`）：先实现 `buildBalancedDiffExcerpt` 的切块、同名合并、无 `diff --git` 回退 `"(patch)"`、真实改动行统计、两轮注水配额、单块公平截断与 `\n... [file diff truncated fairly] ...\n` 标记，再实现 `computeJevVolumeProfile` 与 `evaluateCalibratedGating`；复用既有 `splitRawLines`、`stripEol`、`codePoints`、`cmpCodePoints`、`pyStrip`、`pyGet`、`extractNormativeContract`（从 `./normative.ts` 导入）。更新文件头注释里旧的“仅导出 PS-1..PS-8”说明（不得改旧导出签名）。
3. 【状态回收】改 `packJevStateWithinCap`：超限时先整体删除 `diff_by_file` 并重测，再走原 `shrinkOrder` 与原 `deleteOrder`；`diff_summary` 不进 `deleteOrder`；未超限、幂等与小状态等于 `redactState(state)[0]` 的既有行为保持不变。
4. 【切片隔离】在 `buildDodSliceState` 与 `buildFileSlice` 克隆出的切片状态中 `delete("diff_by_file")`；其余切片逻辑不动。
5. 【runJev 接线】按 Behavior contract F 节改 `runexec.ts`：保留 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`、`state.set("contract_middle_excerpt", excerpt)`、`settings.timeout_seconds = 10.0;`、`settings.budget_seconds = 10.5;`、`runCoarseToFineProbing({`、`packJevStateWithinCap(state)`、`deps.ask(settings, ledgerPath, battery, packJevStateWithinCap(state), context)` 与 `await reportJevStuck(hub);` 等既有原文；6j 分支按 `bundle` 装配 `diff_summary` 与 `diff_by_file`；计算 `profile` 后把有效覆盖传给探针；用 `evaluateCalibratedGating` 的输出构造 `flaggedAction`、`actionCriteriaMap`、`gatedBlocked`；`jevFlag` 改传有效阈值 Map（`review=effectiveReview`、`action=effectiveAction`、`severity_action` 原值保留）；`record` 原 13 键后追加 4 键且 `volume_profile` 键序固定；report 热力章节加体量摘要行。
6. 【新增专项测试】新建 `ts/packages/hub/test/jev-volume-calibration.test.ts`（`bun:test`，不写 `.skip`/`.only`/`.todo`），至少覆盖：
   - 公平打包 + 真实 `redactState` 往返：6 文件共 600 行（总长约 24000 字符）补丁，`changedLines === 600`、`[...fullExcerpt].length <= 5600`、`perFileDiffs.size === 6` 且每项 `<= 5600`；经 `@themis/base/secrets` 的 `redactState` 处理后第 1、3、4、6 个文件的 `diff --git` 头、`@@` 头与变更行仍在且不含中段 `[...]`（构造补丁正文时避免长 hex、令牌、邮箱等会触发脱敏替换的字符串）；另测无 `diff --git` 的极简 unified diff 落到键 `"(patch)"`、同名路径多块按序合并、超长单文件截断后保留文件头与能容纳的 `@@` 头并含截断标记、非 BMP 字符按码点计、`maxChars` 极小（如 5、33、200）仍不越界、空补丁返回空包。
   - 三档画像：20 行单文件 2 条 DoD 且规范正文 `<= 2500` → `SMALL`（0.32 / 0.64 / 0.50）；3 文件 90 行 3 条 DoD 与 6j 空补丁（`changedLines === 0`）以及空合同 → `MEDIUM`（0.35 / 0.70 / 0.52）；520 行 6 文件或 6 条 DoD → `LARGE`（0.35 / 0.76 / 0.50）；边界 4/5 文件、`changedLines` 249/250（6j）、`dodCount` 5/6、`normativeChars` 2500/6000（用非 BMP 字符验证码点计数）。
   - `SMALL` 防漏拦（`runJev` 真实接线，注入 ask/nowMs）：20 行单文件 2 DoD 的 6j 任务 Pass 1 `noul = 0.66` → tier SMALL、`gated_blocked === true`；`MEDIUM` 同概率不拦截。
   - `LARGE` 消假阳与负例：520 行 6 文件 6 DoD 的 6j 任务 Pass 1 `claims_unsupported = 0.77`，Pass 2 返回 D01..D06 均 `<= 0.25` → `gated_blocked === false`、`calibration_downgraded === true`、`calibration_downgraded_dims` 含该题、最高分微切片进入 `required_rebuttal_ids`；若 Pass 2 中 `D03 = 0.88` 或 Pass 2 超时未返回（不足 2 条成功微切片）或 `localization_status === "SINGLE_SLICE"` → `gated_blocked` 保持 `true`；`score >= severity_action` 即使 tier LARGE 也不降级。
   - 双高门控与 `record`：`p1 = 0.56` 且微切片全 `<= 0.25` 时该题不进 `required_rebuttal_ids`；`D03 = 0.88` 时 `required_rebuttal_ids` 含 `claims_unsupported.D03`；同题 >= 4 个热点最多取 3 个且按概率降序、同分按 `slice_id` 升序；未跑 >= 2 切片且 `p1 >= 0.64` 时唯一切片取 `<q>.<slice_id>`、无切片取 `<q>`；`score >= 1.8 && confidence >= 0.50` 取父题名；`record` 键顺序为原 13 键后追加 4 键、`volume_profile` 10 键顺序固定、report 含体量摘要行；`packJevStateWithinCap` 超限时先删 `diff_by_file`、`diff_summary` 保留且总序列化 `<= 19200`。
   - 测试测真实实现（真实 `buildBalancedDiffExcerpt`、`computeJevVolumeProfile`、`evaluateCalibratedGating`、`packJevStateWithinCap` 与 `runJev`），不把业务逻辑抄进测试，不新增依赖。
7. 【精确演进 T118 键列表】只改 `tests/test_gate_t118_baseline.py` 中 `test_dynamic_carry_guard_start_rework_real_chain` 的 `record.keys()` 断言行（基线第 554 行）：按合同末尾 `## 门禁推代对照` 的 old / new 逐字替换，追加 `volume_profile`、`calibration_downgraded`、`calibration_downgraded_dims`、`required_rebuttal_ids`；该文件不得有其他改动。
8. 运行 Validation commands 中与改动相关的检查（G01、V01..V05，全部应通过），记录命令与结果；门禁基线 `tests/test_gate_t119_baseline.py` 由门禁端交付，不要在 `5-exec` 中新建或修改它。
9. 写执行报告并交差；遇到合同未定义且无法按既有约定确定的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

本任务采用 L2 + `contract_checks` 战后校验模式：G01 为战前门禁基线，V01/V02 为 T119 任务书指定的既有门禁回归，V03..V05 为 TS/Bun 原生必要检查；不新增旧 Python 门禁回归 R01，不使用 vitest。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t119_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`python -m pytest tests/test_gate_t112_baseline.py -q` · cwd：仓库根 · 超时：300s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V02（必要）：`python -m pytest tests/test_gate_t118_baseline.py -q` · cwd：仓库根 · 超时：300s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V03（必要）：`bun run typecheck` · cwd：ts · 超时：300s · 期望退出码：0
- V04（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V05（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`

## Definition of done
- D01：`buildBalancedDiffExcerpt` 按文件公平配额打包并在默认 5600 码点下硬保证 `[...fullExcerpt].length <= 5600`，6 文件 600 行补丁的 6 个文件头与 Hunk 头一个不丢，经真实 `redactState` 后不被中段腰斩；证据：V04、G01；目的：让 Pass 1 在 `redactState` 的安全上限内看到完整多文件改动，杜绝后续文件被截丢导致的假阳性。
- D02：6j 状态用 `fullExcerpt` 作 `diff_summary`，`perFileDiffs.size > 0` 时附 `diff_by_file`，`packJevStateWithinCap` 超限时优先整体删除 `diff_by_file` 并保留主摘要 `diff_summary`，总序列化始终 `<= 19200`，探针切片不继承全量 `diff_by_file`；证据：V02、V04、G01；目的：在状态总预算内兼顾逐文件明细与主摘要，且不破坏微切片的物理隔离。
- D03：`computeJevVolumeProfile` 只用客观输入（去重有效 scope 路径数 / `scope.json.files` 长度回退 `perFileDiffs.size`、真实改动行数、DoD 数、规范合同码点数、题库阈值）把任务分为 `SMALL / MEDIUM / LARGE`，阈值与探针水位精确为 0.32/0.64/0.50、0.35/0.70/0.52、0.35/0.76/0.50，空合同与 6j 空补丁落入 `MEDIUM`；证据：V04、G01；目的：随任务体量自适应校准，同时让历史夹具零波动。
- D04：`evaluateCalibratedGating` 统一计算 action 拦截：`SMALL` 拦截 0.66、`MEDIUM` 不拦截 0.66、`LARGE` 在 `PROBED` 且同题 `>= 2` 条成功微切片且全部 `< 0.55` 时降级为 advisory；任一切片 `>= 0.55`、单切片本地归因、非 `PROBED`、超时或 `score` 题都不降级；证据：V04、G01；目的：只对已有双切片低分印证的大任务高 `noul` 报警消假阳，不放走真实缺陷。
- D05：`required_rebuttal_ids` 按题筛 `sliceProb >= 0.62` 前 3 条、降级题取最高分微切片、未跑 `>= 2` 切片且 `p1 >= 0.64` 时取 `<q>.<slice_id>` 或 `<q>`、`score >= 1.8 && confidence >= 0.50` 取题名；`record` 在原 13 键后追加 4 键且 `volume_profile` 10 键顺序固定，report 热力章节输出体量摘要行；证据：V02、V04、G01；目的：为下游 J3 提供精确、确定性、可审计的双高覆写清单与画像记录。
- D06：既有测试与基线零回归：`tests/test_gate_t112_baseline.py`、按合同 gate_compat 精确演进后的 `tests/test_gate_t118_baseline.py`、`bun run typecheck`、`packages/hub/test`（含 `hub-it06`、`jev-two-pass-probing` 与新增测试）、`schemas`/`source-hygiene`/`mutation-specs` 全部通过，`ts/mutations/*.ts.json` 锚点零失配；证据：V01、V02、V03、V04、V05、G01；目的：保证 J2 不破坏 J1、既有门禁、锁定题库与既有回归网。
- D07：所有修改都在允许集合内，未触碰任何 forbidden_paths；证据：scope；目的：把变更限制在 2 个源码文件、1 个新测试与既有门禁的唯一断言行。
- D08：没有删除、跳过或弱化既有测试，既有测试只按合同 gate_compat 精确演进 `record.keys()` 一行，新增测试为真实断言；证据：review；目的：防止以放宽断言换取检查变绿。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `runexec.ts` 的 `runJev`/`record` 结构、`jev-two-pass.ts` 旧导出、`tests/test_gate_t118_baseline.py` 第 554 行断言、`report-screen.json` 阈值与描述不同）。
- 必须修改允许范围之外的文件才能继续（尤其是 `tests/test_gate_t119_*.py`、T112 基线、`hub-it06.test.ts`、`jev-two-pass-probing.test.ts`、`ts/mutations/*.ts.json`、`ts/packages/hub/package.json`、`ts/package.json`、`ts/bun.lock`、`plugins/decisions/**`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如需要改 `runexec.ts` 里受 `ts/mutations/*.ts.json` 保护的原文且无法绕开）。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（按 task-id `t119-jev-volume-calibration-j2` 跨版本累计，含返工版本）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 9600（4 × 单次上限，给本版至少留 2 次 attempt 与 2 倍单次时限）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：调查与读码 300s、实现与补测 1200s、必要检查 700s、最终报告 200s（合计 2400s，不超过单轮时限）

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D08，列出自检命令与结果（G01、V01..V05）、遗留问题与阻塞原因；报告未涉及的列表字段写空数组，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改 `tests/test_gate_t119_*.py` 或任何其它禁改路径。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function buildBalancedDiffExcerpt(patchText: string, maxChars?: number): BalancedDiffBundle`
- PS-2 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface BalancedDiffBundle { readonly fullExcerpt: string, readonly perFileDiffs: Map<string, string>, readonly changedLines: number, readonly fileLineCounts: Map<string, number> }`
- PS-3 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`type JevVolumeTier: "SMALL" | "MEDIUM" | "LARGE"`
- PS-4 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface JevVolumeProfile { readonly tier: JevVolumeTier, readonly fileCount: number, readonly changedLines: number, readonly dodCount: number, readonly normativeChars: number, readonly baseReview: number, readonly baseAction: number, readonly probeWatermark: number, readonly effectiveReview: number, readonly effectiveAction: number }`
- PS-5 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface JevVolumeInput { readonly suffix: "3j-jev" | "6j-jev", readonly mdText: string, readonly contract: PyValue, readonly scopeFileCount: number, readonly patchFileCount: number, readonly changedLines: number, readonly thresholds: PyValue }`
- PS-6 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function computeJevVolumeProfile(input: JevVolumeInput): JevVolumeProfile`
- PS-7 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface JevCalibrationInput { readonly profile: JevVolumeProfile, readonly answers: PyValue, readonly heatmaps: PyValue, readonly localizationStatus: string, readonly thresholds: PyValue }`
- PS-8 [TYPE_SHAPE] `ts/packages/hub/src/jev-two-pass.ts`：`interface JevCalibrationResult { readonly flaggedActionQuestions: string[], readonly calibrationDowngraded: boolean, readonly calibrationDowngradedDims: string[], readonly requiredRebuttalIds: string[] }`
- PS-9 [EXPORT_SYMBOL] `ts/packages/hub/src/jev-two-pass.ts`：`export function evaluateCalibratedGating(input: JevCalibrationInput): JevCalibrationResult`

## Repo navigation

> 以下代码定位由内核在基线 `90171c8554a9` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [REUSABLE_HELPER] `ts/packages/hub/src/jev-two-pass.ts`:L169-L174 — 现有状态脱敏与 19200 码点封顶入口；diff_by_file 回收顺序在此扩展。（锚点：`export function packJevStateWithinCap(state: PyDict, maxChars: number = 19200): `）
- NAV-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/jev-two-pass.ts`:L712-L713 — SINGLE_SLICE 分支入口；这里的概率来自 Pass 1，不能当作真实 Pass 2 微切片印证。（锚点：`// 5. 单切片零冗余（两轴候选数均 < 2）`）
- NAV-3 [REUSABLE_HELPER] `ts/packages/hub/src/jev-two-pass.ts`:L619-L620 — 现有热点从全题库热力取前三；required_rebuttal_ids 需按题从原始 heatmaps 另算。（锚点：`function buildHotspots(heatmaps: PyDict, effectiveReview: number): PyDict[] {`）
- NAV-4 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L1451-L1452 — 待替换的补丁前缀硬截断；新 fullExcerpt 与 changedLines 应来自完整原始补丁。（锚点：`rawPatchText = readText(purePathStr(runDir, "candidate.patch"));`）
- NAV-5 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L1493-L1496 — J1 探针接线点；画像水位与有效 review 应在此回退，同时保留 probeOptions 覆盖。（锚点：`deadlineMs: startedMs + 20000,`）
- NAV-6 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/runexec.ts`:L1546-L1547 — record 精确键列表所在装配；四个校准字段按合同追加，T118 基线同步演进。（锚点：`["localization_status", localizationStatus], ["heatmaps", probeHeatmaps], ["hots`）
- NAV-7 [PITFALL_OR_INVARIANT] `tests/test_gate_t118_baseline.py`:L554-L554 — 唯一允许精确演进的既有键列表断言；不得删除或放宽其他断言。（锚点：`assert.deepEqual([...record.keys()], ["status", "reason", "answers", "battery", `）
- NAV-8 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L1402-L1405 — 现役静态 action 判定；校准 gating 应集中替代 noul 分支并保持 score 的 severity_action 语义。（锚点：`/** IT-06：判断单条 JEV 回答是否达到 action 级拦截阈值（noul >= action 或 score >= severity_action`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L180-L1652 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-carry-rewrite-run.ts.json、ts/mutations/hub-check-limits.ts.json、ts/mutations/hub-jev-detail-cmd.ts.json、ts/mutations/hub-jev-detail.ts.json、ts/mutations/hub-jev-stuck-cmd.ts.json、ts/mutations/hub-jev-stuck.ts.（锚点：`const leftovers = why === "failed" || why === "upstream" || why === "rewrite" ? `）

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t118_baseline.py", "test": "test_dynamic_carry_guard_start_rework_real_chain", "old": "assert.deepEqual([...record.keys()], [\"status\", \"reason\", \"answers\", \"battery\", \"battery_version\", \"at\", \"mode\", \"action_flags\", \"gated_blocked\", \"localization_status\", \"heatmaps\", \"hotspots\", \"action_criteria\"]);", "new": "assert.deepEqual([...record.keys()], [\"status\", \"reason\", \"answers\", \"battery\", \"battery_version\", \"at\", \"mode\", \"action_flags\", \"gated_blocked\", \"localization_status\", \"heatmaps\", \"hotspots\", \"action_criteria\", \"volume_profile\", \"calibration_downgraded\", \"calibration_downgraded_dims\", \"required_rebuttal_ids\"]);"}
```

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261228T034630197084Z-owner-6aa628：

> 1. 仓库外事实已实测核实：运行机已安装 Bun 1.4.2、TypeScript 6.0.3、Python pytest 与 scripts/hub/gate_probe.py（run_bun_probe），已在基线 90171c85 实测跑通 bun run typecheck、bun test、tests/test_gate_t112_baseline.py 与 tests/test_gate_t118_baseline.py（均退出码 0）。
>
> 2. 规划假设裁定（单合同 t119-jev-volume-calibration-j2，不拆片，max_attempts_total >= 4）：
> - buildBalancedDiffExcerpt(patchText, maxChars = 5600)：无 diff --git 头但含 @@ 或 ---/+++ 的 unified diff 回退为单块键 "(patch)"；同名路径多块按序合并；超额大文件保留文件头与能容纳的 @@ 头、各 Hunk 均匀抽取 +/- 行并附 "\n... [file diff truncated fairly] ...\n"，硬保证 [...fullExcerpt].length <= maxChars。
> - 6j 状态：diff_summary 取 bundle.fullExcerpt；perFileDiffs.size > 0 时附 diff_by_file（PyDict Map：路径 → <=5600 串）；packJevStateWithinCap 在 shrinkOrder 后、deleteOrder 最前优先删除 diff_by_file，保留 diff_summary。
> - computeJevVolumeProfile：纯客观输入（3j 去重有效 scope 路径数，6j 取 scope.json.files 长度、空时回退 perFileDiffs.size；normativeChars = codePoints(extractNormativeContract(mdText)).length）；空合同或 6j 空补丁（changedLines === 0）落入 MEDIUM（0.35 / 0.70 / 0.52），hub-it06 零波动。
> - evaluateCalibratedGating：导出纯函数；大任务消假阳仅限 tier === "LARGE" 且 localization_status === "PROBED" 且该 noul 题在 heatmaps 有 >=2 条成功微切片且 maxSliceProb < 0.55（SINGLE_SLICE 本地归因不算 Pass 2 印证；score 题保持 severity_action 不降级）。jevFlag 传有效阈值 Map（review: effectiveReview, action: effectiveAction, severity_action）。required_rebuttal_ids 按题筛 sliceProb >= 0.62 前 3 条（降级题取最高分微切片；未跑 >=2 切片且 p1 >= 0.64 时有唯一切片取 <q>.<slice_id> 否则取 <q>；score >= 1.8 && confidence >= 0.50 取题名）。
> - volume_profile Map 键固定为 tier, fileCount, changedLines, dodCount, normativeChars, baseReview, baseAction, probeWatermark, effectiveReview, effectiveAction；record 在原 13 键后追加 volume_profile, calibration_downgraded, calibration_downgraded_dims, required_rebuttal_ids；在 draft/contract-meta.json 声明 tests/test_gate_t118_baseline.py 第 554 行 record.keys 断言的 gate_compat 以及 runexec.ts 的 PRESERVE_MUTATION_SPEC_ANCHORS fanout_waivers。

## Rework（返工第 1 轮，内核追加）

- 基线 `e64f63aaa8cf2370692127f19b55050853dcbd78` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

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
    E           warning: in the working copy of 'README.md', LF will be replaced by CRLF the next time Git touches it
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\ntrue !== false\n"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t119_baseline.py::test_dynamic_diff_fallback_duplicate_paths_and_fair_single_file - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t119_baseline.py::test_dynamic_pack_reclaims_diff_detail_and_preserves_primary_summary - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"detail must be reclaimed first\n\ntrue !== false\n"}
    FAILED tests/test_gate_t119_baseline.py::test_dynamic_volume_profile_tiers_thresholds_and_objective_inputs - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n'SMALL' !== 'MEDIUM'\n"}
    FAILED tests/test_gate_t119_baseline.py::test_dynamic_calibrated_gating_downgrade_boundaries_and_invalid_answers - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ []\n- [\n-   'scope_creep'\n- ]\n"}
    FAILED tests/test_gate_t119_baseline.py::test_dynamic_runjev_small_medium_large_state_record_and_slice_isolation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    warning: in the working copy of 'README.md', LF will be replaced by CRLF the next time Git touches it
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\ntrue !== false\n"}
    5 failed, 6 passed in 1.76s

- V03：退出码 2 ≠ 期望 0

                        Type 'Map<string, string>[]' is missing the following properties from type 'Map<string, string[]>': clear, delete, get, has, and 3 more.
      Overload 2 of 4, '(entries?: readonly (readonly [string, Map<string, string[]>])[] | null | undefined): Map<string, Map<string, string[]>>', gave the following error.
        Type '[Map<string, string>]' is not assignable to type 'Map<string, string[]>'.
    packages/hub/test/jev-volume-calibration.test.ts(731,26): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, number])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, number], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, number]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, number]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, number]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, number]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'number' is not assignable to type 'string'.
    packages/hub/test/jev-volume-calibration.test.ts(748,25): error TS2769: No overload matches this call.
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
    packages/hub/test/jev-volume-calibration.test.ts(767,25): error TS2769: No overload matches this call.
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

- V04：退出码 1 ≠ 期望 0

    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > 手工停止优先清票、--choice 非法组合报 EXIT_USAGE、无票 taskFacts 令牌不变 [598.71ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > applyBudgetRaise 直接在外部状态锁内调用不会重入死锁 [2040.39ms]
    (pass) D04/D05/D06: hubReply 预览/确认/陈旧令牌、四动作、锁不重入与失败回滚 > coordinator prompt 与 outputSpec 完整包含 P3 协议要点 [6.72ms]
    (pass) parseOwnerBallotChoice 额外边界 > 显式空串抛 EXIT_USAGE 而不回退正文 [0.17ms]
    
    packages\hub\test\tombstone-reset.test.ts:
    (pass) D01: 收敛/回归/死锁分析 > normalizedPatchSha256: CRLF 与临时 index 头不影响哈希 [0.15ms]
    (pass) D01: 收敛/回归/死锁分析 > attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log） [4.70ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤 [27.44ms]
    (pass) D01: 收敛/回归/死锁分析 > analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组） [5.14ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 真实日志与干净基线锚点自动定位行号 [240.90ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 伪造日志与伪造锚点拒收 [241.79ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离 [240.97ms]
    (pass) D02: 墓志铭校验与反查 > validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制 [191.32ms]
    (pass) D03: 协议层与 Broker RPC > readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象 [8.87ms]
    (pass) D03: 协议层与 Broker RPC > Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示 [270.50ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断 [220.16ms]
    (pass) D04: guard 守卫与 Engine 投信零副作用 > Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage [555.76ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费 [760.46ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费 [430.16ms]
    (pass) D05/D06: 断链重置、KEEP 消费与提示词渲染 > prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议 [38.83ms]
    (pass) D07: routineMoves 六条件首轮直退 > 纯范围越界直退 [4.22ms]
    (pass) D07: routineMoves 六条件首轮直退 > 非门禁失败直退 [3.89ms]
    (pass) D07: routineMoves 六条件首轮直退 > 门禁争议唤醒 [4.82ms]
    (pass) D07: routineMoves 六条件首轮直退 > 末次预算唤醒 [4.48ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.96ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [46.00ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [210.47ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [182.67ms]
    
    2 tests failed:
    (fail) J2 Volume Calibration > packJevStateWithinCap with diff_by_file > deletes diff_by_file first when over cap [3.93ms]
    (fail) J2 Volume Calibration > packJevStateWithinCap with diff_by_file > preserves diff_summary when diff_by_file is deleted [1.31ms]
    
     319 pass
     2 fail
     3289 expect() calls
    Ran 321 tests across 19 files. [110.49s]
