# TASK: t105-gate-claim-triage-p1

## Identity
- plan_version: 24
- repository: ThemisTally
- base_sha: 278a0584a7d3d01f8cb92c53638b9305e022f0e3
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在 T105 单片内按 P1a → P1b → P1c 的固定顺序完整落实 L2 自迭代 P1：新增 `ts/packages/hub/src/normative.ts` 与 `ts/packages/hub/src/triage.ts` 的规范合同提取/哈希、空白归一化原文反查与真实行号、防代码泄漏检查、锁定提交树安全读取、同指纹防缠讼计算与三选一裁决核验；扩展 `scripts/hub/schemas/coordinator.json`、Broker 静态旁路校验与 Hub 协调端读取；打通 `taskstate`、`engine`、`exec`、`runexec`、`prompt`、`constants` 与 `scripts/hub/coordinator.md`，让协调端可以凭 `draft/triage-verdict.json` 对 `exec.gate_claim` 做 `REJECT_GATE_CLAIM`（驳回并返工 `5-exec`）、`APPROVE_GATE_HOTFIX`（放行 `3-gate-pre` 热修补）、`REWIND_CONTRACT`（退回 `2-contract`）三选一立案，并完成取证归档（同秒不覆盖）、同 `(normative_contract_sha256, oracle_sha)` 指纹黑名单抑制、门禁全绿/未跑的有效驳回过滤、`gate_disputes` 优先，以及升级版合同时的一次性裁决横幅注入。交付后，协调端不越权、投信不直接重派执行端、老状态与普通协调回合保持兼容，全部行为由新建 `ts/packages/hub/test/gate-claim-triage.test.ts` 与门禁测试 `tests/test_gate_t105_baseline.py` 验证。

## Non-goals
- 不拆分 T105、不缩减 P1 范围、不改变 P1a → P1b → P1c 的强制实施顺序。
- 不实现 P2/P3 的其它协调端裁决类型，不把本协议扩成通用申诉平台；裁决枚举只有 `REJECT_GATE_CLAIM`、`APPROVE_GATE_HOTFIX`、`REWIND_CONTRACT` 三项。
- 不改桌面端、页面、API、mock 夹具、localhttp、docs 或任何前端过渡用例（`desktop/web/tests/page-app.test.tsx`、`desktop/web/tests/readonly2-app.test.tsx` 不在允许修改范围）。
- 不改 `ts/packages/cli/src/embedded-assets.ts`（自动生成的嵌入产物；合入后由站主统一重跑 `ts/tools/embed-assets.mjs` 同步），不改 `ts/tools/**`。
- 不改 `ts/packages/hub/src/commands.ts`，不改变站主 `ownerSend` 回复直接清 `exec.gate_claim = false` 的最高优先级兜底。
- 不改 `ts/packages/hub/src/schema.ts` 的 11 关键字子集校验器；不在 `scripts/hub/schemas/` 下新建非角色 JSON；不创建 `ts/packages/hub/src/index.ts` 桶文件。
- 不新增依赖、不改 `dependencies` / `devDependencies`、不改 `ts/package.json` 与 `ts/bun.lock`。
- 不在 Broker（`@themis/broker`）中读取任务状态、Git 历史或引入 `@themis/hub` 依赖；Broker 只做静态 JSON 解析与角色 Schema 校验，涉及 Git 提交树与任务状态的反查全部放在 Hub。
- 不在 `Engine.deliverCoordinatorLetter` 内部直接调用 `runExec`、`startRework`、`startRetry` 或起调度器子进程；只在投递协调端信件后，由后续 `runExec` 生成新版合同时注入已驳回裁决横幅。
- 不修改既有任何测试文件、Python 门禁基准 `tests/test_gate_*_baseline.py` 或 `tests/test_gate_t105_*.py`，不退役任务书列出的任何 Python 过渡断言；不删除、跳过或弱化变异项。
- 不把执行报告自由文本里的投诉直接当作裁决证据；必须以合同规范正文与锁定基准测试提交树的原文反查为准。

## Repository facts
以下均为本回合在基线上只读核对过的仓库事实（行号基于 `base_sha`，执行时以符号与文件实况为准）：

- `ts/packages/hub/package.json`：已有显式 `"exports"` 子路径表（如 `"./turn": "./src/turn.ts"`、`"./taskstate": "./src/taskstate.ts"`、`"./engine": "./src/engine.ts"`、`"./exec": "./src/exec.ts"`、`"./runexec": "./src/runexec.ts"`、`"./contract": "./src/contract.ts"` 等）；`dependencies` 现有五个 `workspace:*` 依赖。本片只新增 `./normative` 与 `./triage` 两个子路径导出，不动依赖。
- `ts/packages/hub/src/taskstate.ts`：`hotfixReason(ts)` 在 195–208 行认 `exec.conflicts`、`exec.gate_claim`、终审退回 `3-gate-pre` 与站主指定门禁返工；`guardRework` 在 212–215 行对 `suffix === "5-exec" && exec.gate_claim` 硬拦，原文为“执行端说门禁测试有错，协调人核实不了……不能返工执行端”；`guard(ts, meta)` 在 273 行，先核对主任务、站主收信人、阶段归属、依赖与站主指定返工，再分发 `guardStart` / `guardRework`；`hotfixReason` 的站主分支为 `pyEq(pyGet(orDict(pyGet(ts, "owner_rework")), "suffix"), "3-gate-pre") && pyTruthy(pyGet(execution, "run_dir"))`；`allowedMoves(ts)` 在 329 行、`stageStatusTable(ts)` 在 489 行；`gatePattern(ts)` 为 `tests/test_gate_<taskLower>_*.py`。
- `ts/packages/hub/src/engine.ts`：`coordinatorTurn` 在 250 行，遍历 `output.letters` 时在 336 行调用 `this.deliverCoordinatorLetter(current, item)`；`route` 在 397 行以 `KERNEL` 调用 `this.deliverCoordinatorLetter(state, item, KERNEL)`；`deliverCoordinatorLetter(state, item, sender = COORDINATOR)` 在 419 行，先 `guard(ts, meta)`（约 432 行），再做 `reworkCarry`、brief 落盘与阶段副作用（约 441–487 行），末尾 `hub.deliver(meta, fields)` 后 `saveState(state)`；热修补分支在 459–464 行，条件是 `if (kind === "返工" && stage === "3-gate-pre" && hotfixReason(live)) {`（`ts/mutations/hub-i2.ts.json` 的 X09 锚点原文），先取 `previous_oracle`，新建 `ts.hotfix`，若 `exec.gate_claims` 存在则写入 `claims` 与 `run_dir`，随后 `appendEvent("hotfix.started", ...)`；随后写站主返工原话、返工计数与阶段 `assigned`。
- `ts/packages/hub/src/accept.ts`：`bumpContractVersion` 改 `plan_version`，`setContractBase` 改 `base_sha`（约 216–239 行）；提交基准测试时写 `ts.oracle = {sha, ref, files, locked}`（约 300–331 行）。`ts/packages/hub/src/contract.ts:326` 的 `contractPaths(hub, ts)` 返回 `[.agent/plans/<key>.md, .agent/plans/<key>.json]`。
- `ts/packages/hub/src/exec.ts`：`latestChecks(runDir)` 在 205–208 行返回最近一份 `checks.json` 的 `results`，没有记录时为 `[]`；`gateClaims`、`GATE_CLAIM_RE`、`THINKING_GATE_RE`、`unreportedGateClaims` 在 829–866 行附近（现有 `hub-g1.ts.json` 等变异锚点引用）；`retrySection`、`reworkSection` 已导出（约 698–707、768–769 行），`reworkSection` 末尾可接 leftovers/recheck 段。
- `ts/packages/hub/src/runexec.ts`：`runExec` 在 145 行；`startRework` 在 330 行，先 `bumpContractVersion`，再 `writeText(md, ... reworkSection(...))`，然后 `setContractBase`，失败返回“返工合同没有建成”；`startRetry` 在 648 行，写 `retrySection` 后 `deps.revalidateContract`；`finishExec` 在 668 行，先 `check --fresh`、读 `executor-report.json`，在 686–693 行仅在 `checkCode !== 0` 时提取 `gateClaims` / `unreportedGateClaims`，有投诉即置 `exec.gate_claim = true` 与 `exec.gate_claims`，记 `exec.gate_claimed`；交付信“验证”为 `verdictLine`，“需协调人决定”为 `decide`（含“给 gate-sonnet 发返工（热修补），或给站主发提问”口径）。
- `ts/packages/hub/src/turn.ts`：`readDraftDeliverable` 的 `v2Role === "dispatcher"` 分支（约 355–383 行）读 `draft/coordinator-letters.json` 与 `draft/state.md`，只返回 `letters`、`state` 两个键；非法 JSON 返回 `null`。
- `ts/packages/broker/src/adjudicator.ts`：`validateTerminalDeliverables` 在 4050 行起；dispatcher 分支读 `draft/coordinator-letters.json`，组 `payload = { letters, state: stateText ?? args.summary }` 过 `validateAgainstRoleSchema(schemaPath, payload)`；`requiresDispatcherSchema` 覆盖 `DELIVERED` 与 `HANDOFF`。
- `scripts/hub/schemas/coordinator.json`：顶层 `type: "object"`、`additionalProperties: false`、`required: ["letters", "state"]`；文件当前为 CRLF。`ts/packages/hub/src/schema.ts:13-15` 的 `SCHEMA_KEYWORDS` 仅含 `type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`，且 `additionalProperties` 只能为 `false`；`delivery.ts` 的 `deliveryFiles()` 扫描 `scripts/hub/schemas/*.json`。
- `scripts/hub/coordinator.md`（87 行，CRLF）现有流转与门禁热修补规则；`ts/packages/hub/src/constants.ts:190` 的 `OUTPUT_SPECS.coordinator` 描述 `draft/coordinator-letters.json` 与 `draft/state.md`；`ts/packages/hub/src/prompt.ts` 的 `coordinatorParts` 在约 564 行拼协调人输入，`outputSpec` 在 523–525 行取 `OUTPUT_SPECS`。
- `ts/mutations/hub-*.ts.json` 中大量锚点引用本片会改的 `taskstate.ts`、`engine.ts`、`exec.ts`、`runexec.ts`、`turn.ts`、`prompt.ts`、`constants.ts`；`ts/mutations/hub-i2.ts.json:641-644` 的 X09 锚点原文是 `if (kind === "返工" && stage === "3-gate-pre" && hotfixReason(live)) {`。`ts/packages/contracts/test/mutation-specs.test.ts` 校验这些锚点。另有 `ts/mutations/base-f.ts.json` 引用 `taskstate.ts` 的 `relativeTo` 报错文字（本片不改该函数，不要动该锚点）。
- 既有测试面：`ts/packages/hub/test/` 现有五个文件（`exec-brief-forwarding.test.ts`、`hub-it06.test.ts`、`self-iterate.test.ts`、`single-model-reuse.test.ts`、`turn-policy.test.ts`）；`exec-brief-forwarding.test.ts:54-81` 是临时 Hub + `Engine.deliverCoordinatorLetter(state, letter)`（2 参数）的既有范式；这五个文件里没有钉住 `gate_claim` 拒绝文案、`rejected_gate_claims` 或 `triage-verdict`。`ts/tests/broker/adjudicator-tools.test.ts:1288-1368` 有 dispatcher terminal `mail_send` 的缺文件、畸形 schema、合法 schema 三段式测试。`ts/tests/test_gate_*_baseline.py` 中没有任何用例引用本片会改的 Hub/Broker/schema 文件或 `gate_claim` / `triage-verdict` 字样（已按文件名与关键字检索）。
- 工具链与锁文件：`ts/` 为 Bun `1.4.2` 工作区（`ts/package.json` 的 `typecheck` 为 `tsc -p tsconfig.json`，`ts/bun.lock` 提交，`ts/node_modules` 不提交）；`tests/` 为 `python -m pytest`。`tests/test_gate_t105_baseline.py` 在合同基线上尚不存在，由战前门禁端在本合同之后创建；`gate_post_mode` 为 `contract_checks`。
- 基线检查：内核已在基线副本上执行过 Validation commands（G01 基线应失败，V01–V04 基线应通过；记录见内核基线检查记录）。执行端不必在动手前重跑整套基线测试；发现基线、接口或必要文件与本合同不符时按 Stop conditions 停下报告。规划端声明无仓库外事实；本合同的工具链与命令事实均来自仓库内 `package.json` 与站主任务书，不依赖未核实的外部事实。

## Scope
- allowed_modified_files:
  - scripts/hub/coordinator.md
  - scripts/hub/schemas/coordinator.json
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/hub/package.json
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/exec.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/src/turn.ts
  - ts/mutations/hub-*.ts.json
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/triage.ts
  - ts/packages/hub/test/gate-claim-triage.test.ts
- allowed_new_files:
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/triage.ts
  - ts/packages/hub/test/gate-claim-triage.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t105_*.py
  - desktop/**
  - ts/tools/**
  - ts/packages/cli/src/embedded-assets.ts
- dependency_changes: forbidden（`ts/packages/hub/package.json` 只允许在 `exports` 中新增 `./normative` 与 `./triage` 两个子路径，`dependencies` / `devDependencies` 一字不动；不改 `ts/package.json` 与 `ts/bun.lock`）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

`ts/packages/hub/package.json`、`ts/mutations/hub-*.ts.json` 与 `scripts/hub/schemas/coordinator.json` 的修改边界：
- `ts/packages/hub/package.json` **只许新增两个 exports 键**（`"./normative": "./src/normative.ts"`、`"./triage": "./src/triage.ts"`），既有 exports、字段顺序与依赖一字不动。
- `ts/mutations/hub-*.ts.json` **只许在既有代码被合法改写导致锚点原文失配时**同步为真实新原文；严禁删减、弱化、新增或重排变异项，严禁改非 `hub-*.ts.json` 的变异文件（例如 `base-f.ts.json`）。
- `scripts/hub/schemas/coordinator.json` 只许按第四节在顶层 `properties` 增可选 `triage_verdict`（保持现有 CRLF 风格），顶层 `required` 与既有 `letters`/`state` 定义一字不动。

## Behavior contract

### 一、实施顺序与硬性边界（P1a → P1b → P1c）
1. **P1a**：先建 `normative.ts`、`triage.ts` 并登记 `package.json` 子路径导出，先固定纯函数接口与测试（测试写在新建的 `ts/packages/hub/test/gate-claim-triage.test.ts`），再接上层。
2. **P1b**：`scripts/hub/schemas/coordinator.json` → `ts/packages/broker/src/adjudicator.ts` → `ts/packages/hub/src/turn.ts`，只做静态 Schema 与旁路输入协议，不接状态机。
3. **P1c**：`taskstate.ts` → `engine.ts` → `exec.ts` → `runexec.ts` → `prompt.ts` → `constants.ts` → `scripts/hub/coordinator.md`，补齐状态机闭环与 `gate-claim-triage.test.ts` 的全链路用例。
4. 每一步都必须在可用状态下收口再进入下一段；任何前序接口未稳定不得同时改三处。单片多 attempt 是允许的，不得以一次 attempt 全交付为前提缩减范围。
5. 三决策与目标阶段一一对应：`REJECT_GATE_CLAIM` 只放行 `5-exec` 返工；`APPROVE_GATE_HOTFIX` 只放行 `3-gate-pre` 热修补返工；`REWIND_CONTRACT` 只放行 `2-contract` 返工。
6. 收尾顺序：先完成纯裁决校验与取证准备，再修改 `gate_claim`、黑名单、`hotfix`、`pending_gate_adjudication` 与阶段 `assigned`，最后投信与保存状态。任何拒收不得留下阶段状态副作用、取证文件或黑名单记录。

### 二、P1a：`ts/packages/hub/src/normative.ts`（纯函数底座）
新建文件，导出下列 5 个函数；严格 TS 设置下（`strict`、`verbatimModuleSyntax`、`erasableSyntaxOnly`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、NodeNext）不得有类型错误，不得导入上层状态机模块形成循环，不得有不可见字符。

1. `extractNormativeContract(contractMd: string): string`
   - 先把 `\r\n` 与单独的 `\r` 规整为 `\n`。
   - 按顶层二级标题（行首 `## `）切分章节；剔除标题起始关键字为 `Rework`、`Retry`、`Tombstone`、`Gate Compat`、`站主决定` 的动态尾节，兼容 `## Rework（返工第 1 轮，内核追加）`、`## Rework`、`## Retry（重派第 1 次，内核追加）`、`## Tombstone（...）`、`## Gate Compat`、`## 站主决定（内核附原文）` 及中英文括号/冒号等变体；只认顶层标题，不误伤规范章节内的正文。
   - 在 `## Identity` 节内剔除 `plan_version`、`base_sha`、`executor` 三行动态元数据（允许行首 `-` 或 `*` 与任意空白，允许值两侧有反引号；例如 `- plan_version: 1`、`* base_sha: ...`、`- executor: role:execution`）；同节其余行（`repository`、`risk_level`、`authorized_actions`、`integration_actions`、`allow_kernel_self_modify` 等）原样保留。
   - 保留首行 `# TASK: ...` 与全部规范章节原文（不重排、不改写），仅剔除上述动态部分，最后对结果 `trim()`。
   - 不变式：无论合同历经 `bumpContractVersion`、`setContractBase`，或追加/改写 `## Rework`、`## Retry`、`## Gate Compat`、`## 站主决定`、`## Tombstone`，只要规范条款未改，提取结果逐字节相同；改动任一规范条款字词后提取结果立即变化。
2. `normativeContractSha256(contractMd: string): string`
   - 返回 `extractNormativeContract(contractMd)` 以 UTF-8 编码的 SHA-256 小写 64 位十六进制摘要。
3. `locateNormalizedSubstring(haystack: string, needle: string, minNormalizedChars = 8): { matched: boolean; startLine: number | null; endLine: number | null }`
   - 将 `needle` 做空白折叠（连续空白 `\s+` 折叠为单个半角空格并去首尾空白）；若折叠后 Unicode 码点数 `< minNormalizedChars`（缺省 8），直接返回 `{ matched: false, startLine: null, endLine: null }`。
   - 在 `haystack` 中构建“归一化字符 → 原始字符偏移 → 1-based 行号”的映射（`\r\n`、`\r`、`\n` 都按换行计行；`haystack` 的空白串同样折叠为单个空格再做匹配，映射保留首末原始偏移）。查找归一化 `needle` 的首次出现位置，返回该片段在原始 `haystack` 中覆盖的 `[startLine, endLine]`（1-based，包含起止行）；未命中返回 `{ matched: false, startLine: null, endLine: null }`。
   - 必须正确处理跨换行、缩进与多空格引用；不得用 `indexOf` 直接猜行号；按码点而非 UTF-16 码元计字符数。
4. `assertNoCodeLeak(fieldLabel: string, text: string, maxCodePoints = 240, maxLines = 3): string | null`
   - 合法返回 `null`；违规返回中文错误原因（含 `fieldLabel` 与具体原因）。
   - 按 Unicode 码点计数，超过 `maxCodePoints` 报错；非空行（去掉纯空白行后）数超过 `maxLines` 报错。
   - 含 Markdown 代码围栏（连续三个反引号或连续三个 `~`）报错。
   - 含 unified diff 补丁行（行首匹配 `^\+\s`、`^-\s` 或 `^@@\s`）报错；因此 `adjudication_note` 要避免行首 `- ` 列表符号，写成普通中文行或 `；` 分隔。
   - 不得用宽泛正则拦 `class`/`function`/`interface` 英文词：例如“与 `class Engine` 职责冲突”必须放行返回 `null`。
5. `readGitBlobText(repoRoot: string, commitSha: string, relPosixPath: string): string | null`
   - 路径安全校验：`relPosixPath` 为空、绝对路径（以 `/` 开头或带盘符）、含反斜杠 `\`、含 `..` 路径段或 NUL 字符时，直接返回 `null`；不得把未校验路径拼进 shell。
   - 通过参数数组调用 git（不拼 shell），先以 `git cat-file -e <commitSha>:<relPosixPath>` 做存在校验，再以 `git show <commitSha>:<relPosixPath>` 读取并解码为 UTF-8 文本；提交或文件不存在、git 退出非 0 或异常时返回 `null`。

`ts/packages/hub/package.json` 的 `exports` 新增 `./normative` 与 `./triage` 子路径（指向 `./src/normative.ts`、`./src/triage.ts`）。

### 三、P1a：`ts/packages/hub/src/triage.ts`（同指纹与立案核验）
新建文件，导出 `TriageDecision`（`"REJECT_GATE_CLAIM" | "APPROVE_GATE_HOTFIX" | "REWIND_CONTRACT"`）、`gateClaimFingerprint`、`validateTriageVerdict`（可另导出类型别名，但不改下列签名与语义）：

1. `gateClaimFingerprint(hub: Hub, ts: PyDict): { fingerprint: string; normativeSha: string; oracleSha: string }`
   - 读取当前生效合同 Markdown：`contractPaths(hub, ts)[0]` 指向的文件（读不到时按空串计算，不抛异常）；`normativeSha = normativeContractSha256(contractMd)`。
   - `oracleSha` 取 `ts.oracle.sha`（为真值字符串时），否则回退 `ts.base_head`（为真值字符串时），否则空串；照 Python 真值语义。
   - `fingerprint = `${normativeSha}:${oracleSha}``。写入黑名单、查询黑名单、`finishExec` 抑制与 `validateTriageVerdict` 必须全部复用这一个函数，不得另写第二套算法。
2. `validateTriageVerdict(hub: Hub, ts: PyDict, verdict: PyValue, expectedDecision: TriageDecision): [PyDict | null, string | null]`
   - 校验顺序：`verdict` 存在且是 PyDict（Map）；`schema_version === "themis.triage.v1"`；`decision === expectedDecision`；否则返回 `[null, 中文原因]`（指明缺裁决、不是对象、版本不符或决策与目标阶段不符）。
   - 合同引用核验：读当前生效合同文本 `contractPaths(hub, ts)[0]`，用 `extractNormativeContract` 提取规范正文，调用 `locateNormalizedSubstring(normativeBody, verdict.normative_contract_quote, 8)`；未命中（包括引用动态追加的 `Rework`/`Retry`/`Gate Compat`/`站主决定`/`Tombstone` 尾节、被改写、少于 8 归一化码点）时，拒收原因逐字包含：`triage-verdict.json 的 normative_contract_quote 不是当前规范合同正文的精确原文子串（请用 fs_read 核对合同正文，勿引用动态追加的 Rework/Retry 日志或自行改写字词）`。
   - 门禁测试文件与代码引用核验：`gate_test_file` 必须是字符串且属于当前锁定集合——精确等于 `ts.oracle.files` 中某一项，或匹配 `gatePattern(ts)`（`tests/test_gate_<taskLower>_*.py`，`*` 匹配单层、`**` 任意层；不得凭文件名相似放行）。以 `ts.oracle.sha` 为提交（无则回退 `ts.base_head`）调用 `readGitBlobText(hub.repo, commit, gate_test_file)` 读取锁定提交树中的测试源码；读不到返回清晰中文原因；再调用 `locateNormalizedSubstring(testSource, verdict.gate_test_quote, 8)`，未命中返回清晰中文原因（指明不是锁定提交树中该文件原文的精确子串或不足 8 个归一化码点）。
   - 裁决依据核验：`adjudication_note` 必须为字符串并调用 `assertNoCodeLeak("adjudication_note", note, 240, 3)`，非空错误即拒收。
   - 全部通过返回规范化裁决记录 PyDict，键至少包含：`schema_version`、`task_id`、`decision`、`normative_contract_quote`、`contract_lines`（`[startLine, endLine]` 两个 1-based 整数）、`gate_test_file`、`gate_test_quote`、`gate_test_lines`（`[startLine, endLine]`）、`adjudication_note`、`normative_contract_sha256`、`oracle_sha`、`fingerprint`、`adjudicated_at`（UTC 时间字符串，例如 `utcNow()`）。
   - 任何失败都返回 `[null, 原因]`，不得产生文件或状态副作用。

### 四、P1b：协调端静态旁路协议（Schema、Broker、Hub 读取）
1. `scripts/hub/schemas/coordinator.json`：
   - 顶层 `required` 保持 `["letters", "state"]` 不变，顶层 `additionalProperties: false` 不变，既有 `letters`/`state` 定义不动。
   - 在顶层 `properties` 新增可选属性 `"triage_verdict"`：`type: "object"`、`additionalProperties: false`；`required` 为 `["schema_version", "task_id", "decision", "normative_contract_quote", "gate_test_file", "gate_test_quote", "adjudication_note"]`（7 个封闭字段）；`schema_version` 用 `"const": "themis.triage.v1"`；`decision` 用 `"enum": ["REJECT_GATE_CLAIM", "APPROVE_GATE_HOTFIX", "REWIND_CONTRACT"]`；其余字符串字段都写 `minLength: 1` 与 `maxLength`：`task_id` 128、`normative_contract_quote` 2000、`gate_test_file` 260、`gate_test_quote` 2000、`adjudication_note` 600。
   - **只许使用** `ts/packages/hub/src/schema.ts` 的 11 个关键字（`type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`）；不得使用 `oneOf`/`anyOf`/`allOf`/`minimum`/`maximum`/`minItems`/`maxItems`，`additionalProperties` 只能为 `false`；`pattern` 若用必须纯 ASCII 且不含 `(?P`。
2. `ts/packages/broker/src/adjudicator.ts`（`validateTerminalDeliverables` 的 dispatcher 分支）：
   - 读取 `draft/triage-verdict.json`：文件不存在（`readDraft(...) === null`）时 payload 保持只有 `letters` 与 `state`，旧行为 100% 不变。
   - 文件存在时（包括空白字符串、空文件）必须解析 JSON：空白/非法 JSON、`null`、数组、字符串、数字等非纯对象一律返回清晰错误字符串（让 terminal `mail_send` 当场以校验错误退回）；合法纯对象则作为 `payload.triage_verdict` 一并传给 `this.validateAgainstRoleSchema(schemaPath, payload)`，由角色 Schema 校验 7 字段、版本常量、三枚举与长度。
   - Broker 只做静态解析与 Schema 校验：不得读任务状态、不得调用 git、不得引入 `@themis/hub` 依赖、不得新增依赖。
3. `ts/packages/hub/src/turn.ts` 的 `readDraftDeliverable`（`v2Role === "dispatcher"` 分支）：
   - `draft/triage-verdict.json` 不存在时，返回 Map 的键集合与旧结构完全一致（只有 `letters`、`state`，不挂 `triage_verdict` 键）。
   - 文件存在时用 `loads` 解析：解析失败或结果不是 Map 时返回 `null`（本回合交付失败，不静默当作“未提供”）；合法 Map 时把同一对象挂到返回 Map 的 `"triage_verdict"` 键上。
   - 不得把裁决对象混进 `letters` 或 `state`。

### 五、P1c：`taskstate.ts` 的 guard、提示与状态表
1. `guard` 保持原有签名向后兼容（2 参数调用 `guard(ts, meta)` 行为与旧版完全一致），新增可选第 3 参数 `options?: { gateClaimDecision?: TriageDecision }` 并透传给 `guardRework`。
2. `guardRework` 中 `exec.gate_claim` 为真时（`owner_rework` 命中对应阶段的提前放行分支保持在其前面，站主指定返工优先级不变）：
   - `suffix === "5-exec"`：仅当 `options?.gateClaimDecision === "REJECT_GATE_CLAIM"` 放行；否则返回清晰中文拒收指引，必须包含 `draft/triage-verdict.json`、三种决策 `REJECT_GATE_CLAIM` / `APPROVE_GATE_HOTFIX` / `REWIND_CONTRACT`，以及“或给站主发提问”；原有 `collect_failed`、`stalled`、`attempts_left` 与审核退回等后续拦截照旧保留。
   - `suffix === "3-gate-pre"`：`exec.gate_claim` 为真时仅当 `options?.gateClaimDecision === "APPROVE_GATE_HOTFIX"` 放行；否则返回指向 `draft/triage-verdict.json` 的中文拒收指引。`exec.gate_claim` 为假时既有 `hotfixReason` 放行逻辑（`exec.conflicts`、终审退回、站主指定）完全不变。
   - `suffix === "2-contract"`：`exec.gate_claim` 为真时仅当 `options?.gateClaimDecision === "REWIND_CONTRACT"` 放行（在“没有一审或终审退回”拦截之前判定）；`exec.gate_claim` 为假时既有审核退回/`exec.conflicts` 放行逻辑不变。
   - 三决策互不放行非对应阶段：`gateClaimDecision` 与目标阶段不匹配时不得绕过任何拦截。
3. `allowedMoves(ts)` 与 `stageStatusTable(ts)`：当 `exec.gate_claim` 为真时，显式给出协调端可写 `draft/triage-verdict.json` 立案裁决的提示，点名三种决策与对应阶段（`REJECT_GATE_CLAIM` 驳回并返工 `5-exec` / `APPROVE_GATE_HOTFIX` 放行 `3-gate-pre` 热修补 / `REWIND_CONTRACT` 退回 `2-contract`）；不得伪造一条实际 guard 不允许的返工步骤，普通状态的既有输出与测试保持兼容。

### 六、P1c：`engine.ts` 的立案、归档、状态更新与投信
1. `coordinatorTurn` 把本回合输出里的 `triage_verdict`（`output.get("triage_verdict")`，没有则为空）传给 `deliverCoordinatorLetter`。`deliverCoordinatorLetter(state, item, sender = COORDINATOR, triageVerdict: PyValue = null)` 的新增第 4 参数必须可选且默认空，旧的两参数/三参数调用行为完全不变；为方便单测，若未传第 4 参数但 `item` 上直接挂了 `triage_verdict`，也按同一份裁决处理。`route` 以 `KERNEL` 调用时不做裁决强制。
2. 立案触发条件：仅当 `sender === COORDINATOR`、`ts.exec.gate_claim` 为真、信件 `type === "返工"`、目标阶段为 `5-exec`、`3-gate-pre` 或 `2-contract` 之一，且 `owner_rework.suffix` 不等于该目标阶段（非站主指定返工）时进入裁决路径；站主指定返工（`owner_rework`）、普通信件以及 `exec.gate_claim` 为假时的既有流程保持 100% 不变，站主 `commands.ts` 的 `ownerSend` 回复清 `gate_claim` 最高优先级不变。
3. 校验与拒收顺序（任何拒收不得留下副作用）：
   - 先根据目标阶段确定期望决策：`5-exec` → `REJECT_GATE_CLAIM`；`3-gate-pre` → `APPROVE_GATE_HOTFIX`；`2-contract` → `REWIND_CONTRACT`。
   - 先调用 `validateTriageVerdict(this.hub, ts, triageVerdict, expectedDecision)`（纯只读，不改状态、不写文件）；失败时按既有拒收机制记 `letter.rejected` 事件并返回原因，不改阶段状态、不写 brief、不计返工次数、不写证据、不改 `gate_claim`/黑名单/hotfix/pending、不投信。
   - 校验通过后再以 `guard(ts, meta, { gateClaimDecision: expectedDecision })` 过状态机（阶段忙、attempt 用完、审核退回等仍按既有规则拒收）；guard 失败同样只记 `letter.rejected` 并返回原因，不产生任何状态或证据副作用。
   - guard 放行后，再按各自决策完成“写取证文件 → 改状态 → 写 brief / 更新阶段与计数 → 投信”，最后由既有 `saveState(state)` 一次性保存（先写文件再一次性保存状态，避免出现“信已投但状态没记”或“状态记了但证据不在”）。
4. 取证归档（三条决策共用）：目录为 `.agent/mailbox/tasks/<ts.task>/evidence/`（主任务目录，例如 `T105`），文件名为 `triage-<utcCompact>.json`（`utcCompact()` 生成 UTC 紧凑时间戳）；若目标同名文件已存在（同秒重试），必须改用不覆盖前一份的后续名称（如 `triage-<utcCompact>-2.json`、`-3`… 直到未占用，或用独占创建失败后递增重试），绝不覆盖已有取证；文件内容为规范化裁决记录（含 `evidence_path`）的 UTF-8 JSON。状态与事件中记录实际相对仓库根的 POSIX 相对路径（例如 `.agent/mailbox/tasks/T105/evidence/triage-20261222T002628Z.json`）。
5. `REJECT_GATE_CLAIM`（目标 `5-exec`）：
   - 写取证文件；置 `exec.gate_claim = false`；把 `gateClaimFingerprint(this.hub, ts).fingerprint` 追加进 `ts.rejected_gate_claims`（缺键或非数组时先按空数组重建，去重：同一指纹只保留一条）；把带 `evidence_path` 的规范化裁决记录写入 `ts.pending_gate_adjudication`；追加账本事件 `gate_claim.rejected`（字段至少含 `task`、`decision`、`fingerprint`、`contract_lines`、`gate_test_file`、`gate_test_lines`、`evidence_path`）；随后照常写 brief、给 `5-exec` 阶段标 `assigned`、返工计数加一并投递返工信。
   - 严禁在 `deliverCoordinatorLetter` 内直接调用 `runExec`、`startRework`、`startRetry` 或起子进程；执行端只在下一次 `runExec` 生成新版合同时看到裁决横幅。
6. `APPROVE_GATE_HOTFIX`（目标 `3-gate-pre`）：
   - 写取证文件；**保留 `exec.gate_claim` 为真**（不得提前清掉，否则 `hotfixReason` 失效），也不写黑名单与 `pending_gate_adjudication`。
   - 让既有热修补分支照常建立 `ts.hotfix`（包含 `reason`、`at`、`previous_oracle`，以及 `exec.gate_claims`/`run_dir` 存在时的既有字段），并把带 `evidence_path` 的规范化裁决记录写入 `ts.hotfix` 的附加字段（例如 `adjudication`，字段名固定为 `adjudication`）；追加账本事件 `gate_claim.hotfix_approved`（字段同第 5 条的公共字段）；随后照常写 brief、返工计数、阶段 `assigned` 并投递热修补返工信。
   - 既有 `hotfixReason` 条件原句 `if (kind === "返工" && stage === "3-gate-pre" && hotfixReason(live)) {` 尽量保持原字面不变（`ts/mutations/hub-i2.ts.json` X09 锚点）；必须改动时只许按 V03 同步真实新原文，不得删减或弱化变异项。
7. `REWIND_CONTRACT`（目标 `2-contract`）：
   - 写取证文件；置 `exec.gate_claim = false`；不写黑名单与 `pending_gate_adjudication`；追加账本事件 `gate_claim.contract_rewound`（字段同公共字段）；随后照常写 brief、给 `2-contract` 阶段标 `assigned`、返工计数加一并投递返工信，走既有合同返工与后续重走流程。
8. 普通回合：`exec.gate_claim` 不为真时，不要求 `triage-verdict.json`，`deliverCoordinatorLetter` 的校验、carry、brief、热修补、计数、阶段 `assigned` 与投信行为与旧版逐项一致；Broker/Hub 对“没有该旁路文件”的旧行为不变。

### 七、P1c：`exec.ts` / `runexec.ts` 的前置过滤、结构化申诉与同指纹抑制
1. 结构化 `gate_disputes`（`exec.ts`）：新增提取辅助函数（可命名为 `gateDisputes(report)`），读取 `executor-report.json` 可选数组字段 `gate_disputes`，元素可含字符串字段 `test_file`、`test_case`、`contract_excerpt`、`reason` 等；对非对象/缺字段/空值元素容错且不得抛异常；把每个有效元素汇总为非空摘要文本。若 `gate_disputes` 存在且能提出非空申诉摘要，则优先使用这些摘要，不再回退旧正则；否则完全回退现有 `gateClaims(report)`（并在无报告时回退 `unreportedGateClaims(runDir)`）的既有逻辑。`GATE_CLAIM_RE`、`THINKING_GATE_RE`、`gateClaims`、`unreportedGateClaims` 的原有行为与文字不得改动。
2. `finishExec`（`runexec.ts`）：仍仅在 `checkCode !== 0` 时提取申诉（先用结构化 `gate_disputes`，否则旧正则/超时摘录）；无申诉时一切照旧。有申诉时按下列优先次序决定是否置 `exec.gate_claim = true`：
   - **前置无效甩锅过滤（情形 A）**：用 `latestChecks(runDir)` 分类检查项。门禁检查项的判定：`results` 中该行的 `argv`（数组）任一元素精确等于 `ts.oracle.files` 中某一项，或按 `gatePattern(ts)`（`tests/test_gate_<taskLower>_*.py`）匹配；通过态为 `status === "passed"` 或 `passed === true`。若（i）存在至少一条门禁检查行且这些门禁行全部通过，或（ii）一条门禁检查行都没有、已配置门禁（`oracle.files` 非空或 `oracle.locked` 为真）且至少存在一条非门禁失败检查行，则视为“门禁基准测试未失败或未进入裁决”：**不置 `exec.gate_claim`、不置 `exec.gate_claims`**，追账本事件 `exec.gate_claim_ignored`（含 `task`、`run_dir`、原因），并在交付信的“验证”（`verdictLine`）里加入“门禁基准测试未失败或未进入裁决，忽略门禁异议”。`latestChecks` 为 `[]` 时不得当作门禁全绿（只有同时有非门禁失败行才适用情形 A(ii)）。
   - **同指纹防缠讼黑名单（情形 B）**：否则调用 `gateClaimFingerprint(this.hub, ts)` 取 `fingerprint`；安全读取 `ts.rejected_gate_claims`（缺键或非数组按空数组处理，不抛异常）；如果列表包含该指纹字符串，则**不置 `exec.gate_claim`、不置 `exec.gate_claims`**，追账本事件 `exec.gate_claim_suppressed`（含 `task`、`run_dir`、`fingerprint`），并在交付信“验证”里加入“同一合同与基准测试版本下的门禁异议已被裁决驳回，不再锁定执行端返工”。
   - **正常置位**：上述两种情形都未命中时，保持既有行为：置 `exec.gate_claim = true`、写 `exec.gate_claims`（最多 8 条、每条按码点截 600）、追账本事件 `exec.gate_claimed`，并在“需协调人决定”中照旧提示热修补或给站主发提问。
   - 交付信“需协调人决定”里的门禁提示必须以“本次是否实际置了 `exec.gate_claim`”为条件，不得仅凭 `claims.length`；被忽略或被抑制时不得再提示热修补或提问。
   - 申诉权恢复：`oracle.sha` 变化（热修补锁定新提交）或规范合同正文被改写导致 `normativeSha` 变化时指纹自然变化，同指纹黑名单不再命中，正常置 `gate_claim = true`；老任务 `state.json` 缺 `rejected_gate_claims`、`pending_gate_adjudication` 或 `exec.gate_claims` 键时全部安全回退，不抛 `KeyError`/`PyCrash`。
3. 延迟注入裁决横幅（`runexec.ts` 的 `startRework` / `startRetry`）：
   - 当 `ts.pending_gate_adjudication` 存在时，生成新版合同（`## Rework（...）` 或 `## Retry（...）` 动态尾节）时，把裁决渲染为尾节内的小节，标题逐字：`### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）`。内容至少包括：合同原文引用与真实行号（`contract_lines`）、门禁测试文件与真实行号（`file:Lstart-Lend`）、裁决依据 `adjudication_note`、取证路径 `evidence_path`。
   - 横幅只能拼入动态尾节（`## Rework` / `## Retry` 内，在下一个顶层 `## ` 或文本末尾之前），不得落入规范正文；因为 `extractNormativeContract` 剔除整段动态尾节，注入后 `normativeContractSha256` 必须与注入前相同。
   - **消费时机**：只有在 `writeText` 把新版合同成功写盘，且该路径后续的 `setContractBase` / `revalidateContract` 全部无错返回后，才 `ts.delete("pending_gate_adjudication")`；建版失败（`bumpContractVersion` 失败、写入异常、`setContractBase` 或 `revalidateContract` 返回问题）必须保留该键，不得吞掉待注入记录。
   - 只消费一次：同一记录在后续返工/重派不得重复注入；`startRework` 保留既有 `dropRetrySections` 行为（旧 Retry 整节丢弃，含其中旧横幅）；`reworkSection` / `retrySection` 的既有调用方签名保持兼容（可加可选参数，默认空串时输出与旧版逐字节相同）。

### 八、P1c：提示词与协调端模板（`constants.ts`、`prompt.ts`、`scripts/hub/coordinator.md`）
1. `ts/packages/hub/src/constants.ts` 的 `OUTPUT_SPECS.coordinator`：在既有 `draft/coordinator-letters.json` 与 `draft/state.md` 说明之后补充可选旁路 `draft/triage-verdict.json` 的说明（7 字段、三枚举、用于 `exec.gate_claim` 立案）；既有字段名与句子不改。
2. `ts/packages/hub/src/prompt.ts`：仅当 `exec.gate_claim` 为真时，在协调人本回合输入里加入 `draft/triage-verdict.json` 字段说明与三选一规则：`schema_version` 固定 `themis.triage.v1`；`task_id`；`decision` 三枚举及对应目标阶段；`normative_contract_quote` 必须是当前规范合同正文精确原文子串（归一化后至少 8 字符）；`gate_test_file` 必须在当前锁定的门禁测试集合内；`gate_test_quote` 必须是锁定提交树中该测试文件的精确原文子串（归一化后至少 8 字符）；`adjudication_note` 限 240 码点、不超过 3 非空行、禁代码围栏与 diff；并说明只有在 `exec.gate_claim` 为真且要发这三类返工之一时才必须写，给站主发提问/汇报不需要，站主回复清 `gate_claim` 的最高优先级不变。`exec.gate_claim` 不为真时不得多出这段输入（普通回合零额外负担）；`outputSpec` 与既有提示段落保持不变。
3. `scripts/hub/coordinator.md`：新增“战前门禁异议立案裁决”一节（不删改既有规则），写明：`exec.gate_claim` 为真时，若要给 `exec-step`（5-exec）、`gate-sonnet`（3-gate-pre）或 `contract-glm`（2-contract）发返工，先用 `fs_read`/`fs_search` 核对当前合同正文与锁定基准测试源码，再写 `draft/triage-verdict.json`；三个决策的语义与对应阶段；引用必须逐字来自合同规范正文与锁定提交树测试文件，不得引用动态尾节的 Rework/Retry/站主决定日志或自行改字；`adjudication_note` 限 240 码点、最多 3 非空行、禁代码围栏与 diff；内核核验不通过会以核验信退回且不产生任何状态副作用；同指纹重复投诉会被抑制；站主回复清 `gate_claim` 的最高优先级不变。
4. 以上三个文件都是源头资源；**不要手改 `ts/packages/cli/src/embedded-assets.ts`**（合入后由站主统一重跑 `embed-assets.mjs`），不改 `ts/tools/**`。

### 九、P1c：新建 `ts/packages/hub/test/gate-claim-triage.test.ts`
只新建这一个测试文件，不改任何既有测试文件；禁止 `skip`、`only`、`todo`；测真实实现，不把业务逻辑抄一份进测试；可直接引入 `@themis/broker`（如 `@themis/broker/adjudicator`）做静态校验；临时目录用 `mkdtempSync(join(tmpdir(), ...))` 并在 `afterEach` 清理，不写固定路径。至少覆盖：
1. 规范合同提取与哈希：`bumpContractVersion` 式改 `plan_version`、`setContractBase` 式改 `base_sha`、改 `executor`、追加/改写 `## Rework` / `## Retry` / `## Gate Compat` / `## 站主决定` / `## Tombstone` 变体，`normativeContractSha256` 恒定；改写任一规范条款字词后哈希变化；`\r\n` 与 `\n` 归一；Identity 只剔除三行、其余 Identity 行保留。
2. `locateNormalizedSubstring`：跨换行/缩进/多空格引用命中并返回原始 1-based `[startLine, endLine]`（含 `\r\n` 情况）；少于 8 归一化码点或篡改标识符返回 `matched:false` 与两个 `null`。`assertNoCodeLeak`：按 Unicode 码点超 240（含多字节字符）、非空行超 3、三个反引号或 `~~~` 围栏、行首 `+ ` / `- ` / `@@ ` diff 行均被拦；含 `class Engine` 的正常中文归因放行返回 `null`。`readGitBlobText`：在临时 git 仓库读取真实提交中的文本；空路径、绝对路径、盘符、反斜杠、`..`、NUL 返回 `null`；不存在提交或文件返回 `null`。
3. `triage.ts`：`gateClaimFingerprint` 返回 `normSha:oracleSha`，无 `oracle.sha` 时回退 `base_head`；`validateTriageVerdict` 正常记录包含双引用、双行号、规范哈希、oracle、fingerprint、时间；错误版本、错误决策、引用动态尾节/被篡改合同/不足 8 字符合同引用、不在锁定集合的测试文件、篡改测试引用、超长/多行/围栏/diff 的 `adjudication_note` 均返回中文拒收原因且无副作用。
4. `taskstate` guard 矩阵：`gate_claim` 为真时，无选项或非对应决策下 `5-exec` / `3-gate-pre` / `2-contract` 分别被拦且指引含 `draft/triage-verdict.json` 与三枚举；`REJECT_GATE_CLAIM` 只放行 `5-exec`，`APPROVE_GATE_HOTFIX` 只放行 `3-gate-pre`，`REWIND_CONTRACT` 只放行 `2-contract`；两参数旧调用在普通状态下行为不变；`allowedMoves` 与 `stageStatusTable` 在 `gate_claim` 为真时给出裁决提示。
5. `engine.deliverCoordinatorLetter` 全链路（临时真实 Hub/Engine + 临时 git 仓库 + 真实 `.agent/plans/<key>.md` 合同与锁定提交树中的门禁测试文件）：
   - `REJECT_GATE_CLAIM`：合法裁决返回 `null`，投递返工信、`5-exec` 为 `assigned`；`exec.gate_claim === false`；`rejected_gate_claims` 含该指纹且重复不增条；取证文件落盘在 `.agent/mailbox/tasks/<主任务>/evidence/triage-<utcCompact>.json` 且状态记录实际相对路径；同秒第二次裁决不覆盖第一份（生成不冲突的新文件名）；`pending_gate_adjudication` 含双引用双行号、note 与 `evidence_path`；账本事件 `gate_claim.rejected`；未调用 `runExec`/`startRework`/`startRetry`。
   - 拒收分支：缺裁决、错决策、错目标、错误引用、门禁文件不在锁定集合时返回中文原因；`5-exec`/`3-gate-pre`/`2-contract` 阶段状态不变、`gate_claim` 不变、无证据文件、无黑名单/无 pending 新增、信未投递、记 `letter.rejected`。
   - `APPROVE_GATE_HOTFIX`：合法裁决后投递返工信、`3-gate-pre` 为 `assigned`；`exec.gate_claim` 保持为真；`hotfix.adjudication` 含裁决证据且 `previous_oracle` 等既有字段仍在；事件 `gate_claim.hotfix_approved`；错决策/缺裁决拒收。
   - `REWIND_CONTRACT`：合法裁决后 `2-contract` 为 `assigned`、`exec.gate_claim === false`、事件 `gate_claim.contract_rewound`、无黑名单/无 pending；错决策/缺裁决拒收。
   - 普通回合：`exec.gate_claim` 为假时两参数 `deliverCoordinatorLetter(state, letter)` 照旧投递、无需旁路裁决；旧任务缺新键不崩溃。
6. `finishExec` 与 `gate_disputes`：用临时 runDir 与可控 `ExecDeps`（仅替换 `runPd`，其余用 `REAL_EXEC_DEPS`）验证：门禁行全绿但另一非门禁检查失败 → 不置 `gate_claim`、事件 `exec.gate_claim_ignored`、“验证”含规定文字；无门禁行但已配置门禁且存在别的失败行 → 同样忽略；`latestChecks` 为空且无其他失败行 → 不当成门禁全绿（有申诉照常置位）；门禁行失败 → 照常置 `gate_claim` 并写 `gate_claims`；`gate_disputes` 非空优先于旧正则（报告文字不含 `GATE_CLAIM_RE` 词也能识别；空数组则回退旧正则；畸形元素不崩）；同指纹命中 → 抑制、事件 `exec.gate_claim_suppressed`、“验证”含规定文字；`oracle.sha` 改变或合同规范正文改写后指纹变化 → 申诉权恢复（再次置位）；旧状态缺 `rejected_gate_claims` 不崩。
7. `startRework` / `startRetry` 横幅：带 `pending_gate_adjudication` 生成新版合同时，`## Rework` / `## Retry` 动态尾节内出现逐字标题 `### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）`，包含合同行号、`file:Lstart-Lend`、`adjudication_note` 与取证路径；注入前后 `normativeContractSha256` 相同；成功建版后 `pending_gate_adjudication` 被删除且二次返工/重派不再注入；模拟建版失败（如 `revalidateContract` 返回问题）时 `pending_gate_adjudication` 保留。
8. Broker 静态校验与 Schema：`scripts/hub/schemas/coordinator.json` 满足 `schemaProblems` 空结果（仅 11 关键字、封闭对象、7 必填字段、版本常量与三枚举）；`schemaErrors` 对合法裁决通过，对缺字段、额外字段、错误版本、非法枚举、超长字符串（`task_id`>128、`adjudication_note`>600 等）报错；通过 `BrokerAdjudicator` 或等价真实静态入口验证 dispatcher terminal `mail_send`：没有 `draft/triage-verdict.json` 时旧行为不变；文件为空白/非法 JSON/数组/null/多余字段时报错；合法 `triage_verdict` 与 `letters` 一起通过校验。若 `readDraftDeliverable` 仍未导出，可在 `turn.ts` 仅新增导出以便真实单测，不得改其行为；至少验证文件不存在时不挂键、合法 Map 时挂 `triage_verdict`、非法 JSON 返回 `null`。

### 十、兼容性（被钉住的面与不动清单）
1. 既有 Hub 测试五个文件一个都不改且必须保持绿（V02）：`exec-brief-forwarding.test.ts` 的两参数 `deliverCoordinatorLetter(state, letter)`、`hub-it06.test.ts` 的 `guardStart`/`routineMoves`/`stageStatusTable` 等、`self-iterate.test.ts`、`single-model-reuse.test.ts`、`turn-policy.test.ts`。
2. 既有 Broker 测试（V04）一个都不改且必须保持绿；dispatcher 没有 `triage-verdict.json` 时 payload 与校验行为不变。
3. 契约检查（V03）：`schemas.test.ts`、`source-hygiene.test.ts`、`mutation-specs.test.ts` 全绿；新增/修改的 `.ts`、`.json`、`.md` 无 BOM、NBSP、零宽字符；`coordinator.json` 只用 11 关键字；变异锚点只在合法改写引起失配时同步 `ts/mutations/hub-*.ts.json` 的真实新原文，不删减、不弱化、不新增；若失配落在非 `hub-*.ts.json`（例如 `base-f.ts.json`），说明实现碰到了该文件原文，应调整实现保持原文不变，不得越界改那个变异文件。
4. `commands.ts` 不改，站主 `ownerSend` 回复清 `gate_claim` 的最高优先级不变；`schema.ts` 不改；`ts/packages/hub/package.json` 只加两个 exports；`ts/tools/**` 与 `embedded-assets.ts` 不改；`scripts/**` 只改 `coordinator.md` 与 `schemas/coordinator.json`；`desktop/**` 与两个前端过渡用例不动。
5. 旧 Python 门禁基准 `tests/test_gate_*_baseline.py` 与 `tests/test_gate_t105_*.py` 一个都不改；任务书列出的过渡断言全部照旧成立（尤其 T097 的 `test_transitional_pending_is_empty`，本片没有新增内核写命令路径），无需退役任何一条；旧桌面门禁 R01 不列入本片 Validation commands。
6. 老任务状态向后兼容：`rejected_gate_claims`、`pending_gate_adjudication`、`hotfix.adjudication`、`exec.gate_claims` 缺键或类型异常时安全回退，不抛 `KeyError`/`PyCrash`；`exec.gate_claim` 不为真时普通协调回合与既有 Broker 流程 100% 不变。

## Steps
1. 读取 Repository facts 中列出的文件，核对签名、常量与基线一致（`guard`、`deliverCoordinatorLetter`、`finishExec`、`latestChecks`、`reworkSection`/`retrySection`、`coordinator.json`、`adjudicator.ts` 的 dispatcher 分支、`turn.ts` 的 dispatcher 分支、`package.json`、变异锚点 `hub-i2.ts.json` X09）；不一致就停止并报告。
2. 【P1a-1】新建 `ts/packages/hub/src/normative.ts` 实现第二节 5 个函数；在新建 `ts/packages/hub/test/gate-claim-triage.test.ts` 先写纯函数用例（规范哈希稳定/变化、CRLF、行号反查、短引用/篡改、防泄漏边界、git blob 路径安全与真实读取）。验收：`bun test packages/hub/test/gate-claim-triage.test.ts` 对应用例绿。风险：UTF-16 码元 vs 码点计数；跨 CRLF/缩进的归一化映射把行号算错；宽泛代码正则误杀 `class Engine` 中文归因；路径未校验就拼命令。
3. 【P1a-2】新建 `ts/packages/hub/src/triage.ts` 实现 `gateClaimFingerprint` 与 `validateTriageVerdict`，复用 `normative.ts` 与 `contractPaths`/`gatePattern`；在 `ts/packages/hub/package.json` 的 exports 加 `./normative` 与 `./triage`（不动依赖）；补指纹、决策矩阵、双原文反查与中文拒收原因用例。风险：读错合同版本；`oracle.sha` 为空时未回退 `base_head`；把动态尾节当规范正文；门禁文件只凭名字相似放行。
4. 【P1b-1】改 `scripts/hub/schemas/coordinator.json`：顶层 properties 增可选 `triage_verdict`（7 字段封闭对象、11 关键字、const/enum/minLength/maxLength），保持 CRLF 与顶层 required；在测试里加 `schemaProblems`/`schemaErrors` 用例。风险：误用 `minItems`/`oneOf`/非 false 的 additionalProperties；改动既有 letters/state。
5. 【P1b-2】改 `ts/packages/broker/src/adjudicator.ts` 与 `ts/packages/hub/src/turn.ts`：dispatcher terminal 静态读取并校验可选 `draft/triage-verdict.json`；Hub 协调端读取并挂 `triage_verdict`（不存在不挂键、非法 JSON 失败）；补缺失/空白/非法 JSON/数组/null/多余字段/合法裁决各例与“无文件旧行为不变”用例。风险：空白文件被当作“未提供”；把非对象塞进 payload；Broker 引入 Hub 或读取状态/Git。
6. 【P1c-1】改 `ts/packages/hub/src/taskstate.ts`：`guard` 可选 `options.gateClaimDecision`、`guardRework` 三决策阶段放行与中文指引、`allowedMoves`/`stageStatusTable` 提示；补 guard 矩阵与旧调用兼容用例。风险：破坏两参数旧行为；`owner_rework` 提前放行被挪后；一个决策绕过别的阶段。
7. 【P1c-2】改 `ts/packages/hub/src/engine.ts`：`coordinatorTurn` 透传 `triage_verdict`；`deliverCoordinatorLetter` 先纯校验与 guard，再按 `REJECT_GATE_CLAIM`/`APPROVE_GATE_HOTFIX`/`REWIND_CONTRACT` 完成取证归档（同秒不覆盖）、状态更新、事件与投信；保留热修补条件原句与 `previous_oracle` 逻辑；补全链路、拒收无副作用、同秒取证不覆盖、三条决策与普通回合用例。风险：投信前就改阶段状态；错序清 `gate_claim` 导致热修补识别失效；在投信内直接重派；拒收时留下证据/黑名单/pending。
8. 【P1c-3】改 `ts/packages/hub/src/exec.ts` 与 `ts/packages/hub/src/runexec.ts` 的 `finishExec`：`gate_disputes` 提取优先、旧正则兼容、门禁全绿/未跑过滤、同指纹黑名单抑制、事件与“验证”文案、申诉权恢复；补 finishExec 各场景与老状态兼容用例。风险：空 `latestChecks` 被当成门禁全绿；把“有申诉”当“已置 gate_claim”；把超时摘录正则改坏；事件名写错。
9. 【P1c-4】改 `ts/packages/hub/src/runexec.ts` 的 `startRework`/`startRetry`（及必要时 `exec.ts` 的尾节渲染可选参数）：把 `pending_gate_adjudication` 注入动态尾节横幅，成功建版后删除，失败保留，只消费一次且不改变规范哈希；补横幅内容、行号、`file:Lstart-Lend`、二次不重复、失败保留用例。风险：横幅拼到规范正文；在 `setContractBase`/`revalidateContract` 失败前过早删除；重派时重复注入。
10. 【P1c-5】改 `ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/prompt.ts`、`scripts/hub/coordinator.md`：补旁路说明与 `gate_claim` 真时的三选一规则；保持既有规则与普通回合无额外负担；不手改 `embedded-assets.ts`。验收：相关提示/模板用例或断言绿；既有提示文字不被误删。
11. 【检测与锚点】运行 V01–V04；若 `mutation-specs.test.ts` 因合法改写失配，只按真实新原文同步 `ts/mutations/hub-*.ts.json`，不删减不弱化；若失配在非 `hub-*.ts.json` 或要改范围外文件，停下写 `contract_conflicts`，不改越界文件。验收：V01–V04 全绿、`git diff --stat` 无范围外文件、无依赖变化。
12. 【报告与纪律】写执行报告：逐项对应 D01–D17，列出运行过的命令与结果、P1a/P1b/P1c 完成状态、取证与横幅行为、事件名、同步过的变异锚点（如有：文件/用例名/旧值→新值）、`contract_conflicts`（若有）、遗留风险。两条硬规矩：① 遇到合同与既有测试/门禁冲突时不要越界改文件，写进执行报告 `contract_conflicts` 并继续做范围内能做的部分；② 临时文件不写固定路径，用临时目录并在同一条命令或测试 `afterEach` 里清理。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，漏了这一步 V01–V04 会结构性必红。装依赖之后不得修改 ts/package.json、ts/bun.lock 或任何依赖声明（dependency_changes: forbidden）。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。需要截短输出时照执行说明「机器合同摘要」里每条检查的「自检照抄」写法（bash 以 `set -o pipefail;` 开头）。不要把输出写到固定路径；不要自己做变异检查（故意改坏实现）：验收端会在固定候选上做。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t105_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V01（必要，基线应通过）：`bun run typecheck` · cwd：ts · 超时：300s · 期望退出码：0
- V02（必要，基线应通过）：`bun test packages/hub/test` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V03（必要，基线应通过）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：300s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`
- V04（必要，基线应通过）：`bun test --max-concurrency 4 tests/broker` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`[1-9]\d* pass`

说明：G01 指向的 `tests/test_gate_t105_baseline.py` 由战前门禁端在本合同之后创建并锁定为基准提交，基线树上尚不存在（因此 G01 在基线必红）；`V02` 跑的是 `packages/hub/test` 目录，基线上既有五份测试通过、执行端新增 `gate-claim-triage.test.ts` 后自动纳入执行；不额外添加指向尚不存在新文件的基线应通过检查；不加入旧桌面门禁 R01（本任务启用 `contract_checks` 战后模式）。

## Definition of done
- D01：`extractNormativeContract` 对 `plan_version` / `base_sha` / `executor` 三行动态元数据与 `Rework` / `Retry` / `Tombstone` / `Gate Compat` / `站主决定` 动态尾节（含中英文括号变体）稳定，保留其余规范章节与 Identity 其他行，`normativeContractSha256` 为 64 位小写 hex 且只随规范条款变化；证据：V02（`gate-claim-triage.test.ts` 第 1 组）、G01；目的：规范合同指纹必须只反映合同真正的规范条款，不能被升版或追加日志改写。
- D02：`locateNormalizedSubstring` 空白折叠后返回原始 1-based `[startLine, endLine]`（支持跨行、缩进、CRLF），少于 8 归一化码点与篡改引用拒收；`assertNoCodeLeak` 按码点/非空行/围栏/diff 行拦截且放行含 `class Engine` 的中文归因；`readGitBlobText` 拒绝空、绝对路径、盘符、反斜杠、`..`、NUL 并在失败时返回 `null`；证据：V02（第 2 组）、G01；目的：裁决引用必须是可核对的真实原文与真实行号，不能靠幻觉或代码/补丁绕过。
- D03：`triage.ts` 的 `gateClaimFingerprint` 按 `normativeSha:oracleSha` 统一计算（无 oracle.sha 时回退 `base_head`）；`validateTriageVerdict` 校验版本、期望决策、规范正文合同引用、锁定集合内的门禁文件与锁定提交树测试引用、`adjudication_note` 物理限制，成功返回含双引用双行号/fingerprint/timestamp 的规范化记录，失败给中文原因且无副作用；证据：V02（第 3 组）、G01；目的：立案必须有双向原文证据，指纹算法只能有一份。
- D04：`scripts/hub/schemas/coordinator.json` 只使用 11 个关键字，顶层 `required` 仍为 `["letters", "state"]`，可选 `triage_verdict` 是 7 字段封闭对象、版本 `const` 与三枚举正确、字符串 `minLength/maxLength` 与合同一致，`schemaProblems` 无问题；证据：V02（第 8 组）、V03（`schemas.test.ts`）、G01；目的：Hub 复核器与 Broker 静态校验必须对同一份 Schema 达成一致。
- D05：Broker 在 dispatcher terminal `mail_send` 静态校验可选 `draft/triage-verdict.json`（缺失保持旧 payload；空白/非法 JSON/非纯对象/多余字段/错版本/错枚举/超长均被拒；合法则与 `letters` 一起通过），Broker 不读状态/Git/不引入 Hub 依赖；Hub `readDraftDeliverable` 仅在文件存在且为合法 Map 时挂 `triage_verdict` 键，不存在不挂键，非法 JSON 返回 `null`；证据：V02（第 8 组）、V04（broker 全量）、G01；目的：畸形裁决在静态入口被挡住，普通协调回合 100% 不受影响。
- D06：`guard` 可选第三参数向后兼容；`exec.gate_claim` 为真时，无对应决策对 `5-exec`/`3-gate-pre`/`2-contract` 的返工均被拦且指引含 `draft/triage-verdict.json` 与三枚举；`REJECT_GATE_CLAIM` 只放行 `5-exec`、`APPROVE_GATE_HOTFIX` 只放行 `3-gate-pre`、`REWIND_CONTRACT` 只放行 `2-contract`；`allowedMoves` 与 `stageStatusTable` 给出三选一提示；站主 `owner_rework` 优先级不变；证据：V02（第 4 组）、G01；目的：三决策必须分别只放行对应阶段，旧调用与站主覆盖不能被破坏。
- D07：`REJECT_GATE_CLAIM` 链路先完成只读校验与 guard 再产生副作用；校验通过后取证归档到 `.agent/mailbox/tasks/<主任务>/evidence/triage-<utcCompact>.json` 且同秒重试不覆盖，置 `exec.gate_claim = false`，去重追加指纹到 `rejected_gate_claims`，写 `pending_gate_adjudication`（含双引用双行号、note 与实际相对证据路径），记 `gate_claim.rejected`，投递返工信给 `5-exec` 并标 `assigned`；拒收（缺裁决/错决策/错引用/错目标）不改阶段状态、不写证据/黑名单/pending、不投信，记 `letter.rejected`；`deliverCoordinatorLetter` 不直接调用 `runExec`/`startRework`/`startRetry`；证据：V02（第 5 组）、G01；目的：驳回必须可取证、可追溯且不破坏状态机原子性。
- D08：`APPROVE_GATE_HOTFIX` 校验通过后取证归档、保留 `exec.gate_claim = true`、把裁决记录写进 `ts.hotfix.adjudication` 且保留 `previous_oracle` 等既有字段、记 `gate_claim.hotfix_approved`、放行 `3-gate-pre`；`REWIND_CONTRACT` 校验通过后取证归档、置 `exec.gate_claim = false`、记 `gate_claim.contract_rewound`、放行 `2-contract`，不写黑名单/pending；两者缺裁决或错决策均拒收；证据：V02（第 4、5 组）、G01；目的：批准热修补与退回合同必须走各自既有闭环且不误伤热修补状态。
- D09：`pending_gate_adjudication` 横幅仅注入新版合同的 `## Rework` / `## Retry` 动态尾节，标题逐字 `### 战前门禁异议裁决（已驳回，以本合同与锁定基准测试为准）`，含合同引用与真实行号、`file:Lstart-Lend`、`adjudication_note` 与取证路径；仅在成功写盘且 `setContractBase` / `revalidateContract` 无错后删除；建版失败保留；只消费一次；注入前后 `normativeContractSha256` 不变；证据：V02（第 7 组）、G01；目的：执行端必须在新版合同里看到已驳回裁决，且横幅不能改变规范指纹。
- D10：`finishExec` 支持 `executor-report.json` 可选 `gate_disputes` 且非空优先于旧正则，空/缺失回退旧 `gateClaims` / `unreportedGateClaims`；门禁检查全绿或已配置门禁但未跑到且存在非门禁失败时，不置 `exec.gate_claim`/`gate_claims`，记 `exec.gate_claim_ignored` 并在“验证”写明“门禁基准测试未失败或未进入裁决，忽略门禁异议”；空 `latestChecks` 不得当作门禁全绿；正常门禁失败仍置位；证据：V02（第 6 组）、G01；目的：把无效甩锅挡在锁死返工之前，同时不放过真实门禁失败。
- D11：同 `(normativeSha, oracleSha)` 指纹命中 `rejected_gate_claims` 时不置 `exec.gate_claim`/`gate_claims`，记 `exec.gate_claim_suppressed` 并在“验证”写明“同一合同与基准测试版本下的门禁异议已被裁决驳回，不再锁定执行端返工”；`oracle.sha` 变化或规范合同正文改写后指纹变化、申诉权恢复；老状态缺新键安全回退；指纹读取与写入共用 `gateClaimFingerprint`；证据：V02（第 3、6 组）、G01；目的：防同指纹缠讼，同时保留新基准或新合同下的合法申诉。
- D12：`OUTPUT_SPECS.coordinator` 补充可选 `draft/triage-verdict.json` 说明；`prompt.ts` 仅在 `exec.gate_claim` 为真时给出 7 字段、三枚举与物理限制规则，`gate_claim` 为假无额外输入；`scripts/hub/coordinator.md` 新增“战前门禁异议立案裁决”规则且不动既有规则；`embedded-assets.ts` 未改；证据：V02（相关用例/断言）、V03（`source-hygiene`）、G01、review；目的：协调端能按同一协议立案，普通回合不多负负担。
- D13：新建 `ts/packages/hub/test/gate-claim-triage.test.ts` 存在，用真实模块覆盖 D01–D12 所列行为（含 Broker/AJv 静态校验与 real Engine/Hub/git 全链路），无 skip/only/todo，不复制业务逻辑；既有五个 Hub 测试、Broker 测试与 contracts 测试一字未改且全绿；证据：V02、V03、V04、G01；目的：新协议用真实实现证明，不靠放宽或空断言。
- D14：`ts/packages/contracts/test/mutation-specs.test.ts` 通过（V03）；仅在合法改写导致锚点原文失配时同步 `ts/mutations/hub-*.ts.json` 的真实新原文，未删减、弱化或新增变异项，未改非 `hub-*.ts.json` 变异文件；热修补条件原句（X09）优先保持原字面；证据：V03；目的：既有变异检查能力不能因本次自修改被削弱。
- D15：所有修改严格落在 Scope 允许集合内：只改 11 个既有文件（其中 `ts/packages/hub/package.json` 只加两个 exports，`ts/mutations/hub-*.ts.json` 只同步真实锚点原文）+ 新增 3 个文件（`normative.ts`、`triage.ts`、`gate-claim-triage.test.ts`），无删除；`tests/test_gate_t105_*.py`、`tests/test_gate_*_baseline.py` 与其余 `tests/**`、`desktop/**`、`docs/**`、`ts/tools/**`、`embedded-assets.ts`、`schema.ts`、`commands.ts`、既有 Hub 测试、`ts/package.json`、`ts/bun.lock`、`scripts/**` 里除允许两个之外的文件均未动，依赖无变化；证据：scope；目的：越界改动会直接判负并破坏他人契约。
- D16：兼容性保持：旧 Python 门禁基准一字未改；不推翻任务书任何过渡断言（T097 `test_transitional_pending_is_empty` 等）；两个前端过渡用例不在修改范围；`exec.gate_claim` 为假时两参数 `deliverCoordinatorLetter`、普通协调回合、既有 Broker 行为与旧状态（缺 `rejected_gate_claims`/`pending_gate_adjudication`/`hotfix.adjudication`/`exec.gate_claims`）全部照旧，安全回退不崩；证据：V01、V02、V03、V04、review；目的：新协议只服务本片能力，不制造回退。
- D17：验证闭环成立：G01（`tests/test_gate_t105_baseline.py`）在基线上失败、实现后通过；V01（`bun run typecheck`）、V02（`bun test packages/hub/test`，实际执行新测试文件）、V03（schemas/source-hygiene/mutation-specs）、V04（`bun test --max-concurrency 4 tests/broker`）全部退出 0 且通过计数匹配；证据：V01、V02、V03、V04、G01；目的：门禁红转绿且既有回归全部保持绿色。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `guard` / `deliverCoordinatorLetter` / `finishExec` / `latestChecks` / `reworkSection` / `retrySection` 签名或行为变了、`coordinator.json` 当前结构与描述不符、`adjudicator.ts` dispatcher 分支位置/结构变了、`package.json` exports 或依赖块不同、`hub-i2.ts.json` X09 锚点原文或 `base-f.ts.json` 锚点不符）。
- 必须修改允许范围之外的文件才能继续（尤其是 `tests/**`、`desktop/**`、`docs/**`、`ts/tools/**`、`embedded-assets.ts`、`schema.ts`、`commands.ts`、既有测试、非 `hub-*.ts.json` 变异文件、其它 packages、`ts/package.json`、`ts/bun.lock`、除允许两个外的 `scripts/**`）。遇到冲突：不要越界改，写进执行报告 `contract_conflicts`，继续做范围内能做的部分。
- 战前门禁端交付的 `tests/test_gate_t105_baseline.py` 与本合同硬性写法冲突（函数名/导出名、三枚举字符串、schema 字段与 11 关键字、事件名 `gate_claim.rejected` / `gate_claim.hotfix_approved` / `gate_claim.contract_rewound` / `exec.gate_claim_ignored` / `exec.gate_claim_suppressed`、取证路径 `.agent/mailbox/tasks/<主任务>/evidence/triage-<utcCompact>.json`、横幅标题、`draft/triage-verdict.json` 路径、`themis.triage.v1`、目标阶段映射）：停下并报告，不要私自换写法绕过；门禁文件本身禁止修改。
- 需要新增或升级依赖、远程写入、访问凭据、提升权限，或必须手改 `embedded-assets.ts`、拆分 T105、缩减 P1 范围、实现 P2/P3。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如要求在投信函数内直接重派执行端、在 Broker 内读状态/Git、改旧门禁或退役过渡断言）。
- 达到单轮时限（单次 2400 秒）。

## Budget
- max_attempts_total: 20（按 task-id `t105-gate-claim-triage-p1` 汇总，包括返工版本；累计已用 0 次；单片完整 P1 跨多个 attempt 是允许的，不得以减少范围为代价）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 30190（累计已用 0 秒；14400 ≥ 2 倍单次时限，给这一版至少留 2 次 attempt）
- cost_budget: tracking-only（只统计）
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读基线与核对接口 3 分钟；P1a（normative/triage/exports 与纯函数测试）10 分钟；P1b（schema/Broker/turn 与测试）5 分钟；P1c 状态机（taskstate/engine 与全链路测试）8 分钟；P1c 执行与提示（exec/runexec/prompt/constants/coordinator.md 与测试）7 分钟；运行 V01–V04 与修正/报告 7 分钟；总计约 40 分钟（2400 秒），不超过单轮时限。若单轮内未完成全部阶段，照已完成的 P1a→P1b→P1c 顺序交付当前进度并在执行报告与状态断点写明未完成部分，下一 attempt 继续，不得缩减范围。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D17，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里要写清：P1a/P1b/P1c 各自完成状态；`normative.ts` 与 `triage.ts` 的导出函数与行为要点；取证归档路径规则与同秒不覆盖的处理；三决策分别改了什么状态与事件名；`pending_gate_adjudication` 横幅注入与消费时机；`exec.gate_claim_ignored` / `exec.gate_claim_suppressed` 的触发条件与“验证”文案；`gate_disputes` 优先级；同步过的变异锚点（如有：文件/用例名/旧原文→新原文）；`git diff --stat` 证明无范围外文件；`contract_conflicts`（若有：哪一处、合同要求什么、实际是什么）。
- 遇到合同与既有测试或门禁的冲突：一律写进执行报告的 `contract_conflicts`，不要越界改文件。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过（包括既有测试与新增测试）；不修改既有任何测试文件；不删除、弱化或新增变异项。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不改 `tests/test_gate_t105_*.py`、`tests/test_gate_*_baseline.py`、`tests/**`、`desktop/**`、`docs/**`、`ts/tools/**`、`ts/packages/cli/src/embedded-assets.ts`、`ts/packages/hub/src/schema.ts`、`ts/packages/hub/src/commands.ts`、`ts/packages/hub/src/index.ts`、`ts/packages/hub/test/` 既有五个文件、`ts/tests/**`、`ts/packages/{contracts,base,config,dispatcher,ui}/**`、`ts/package.json`、`ts/bun.lock`、`scripts/**`（除 `scripts/hub/coordinator.md` 与 `scripts/hub/schemas/coordinator.json`）。
- 不在 Broker 中读任务状态、Git 历史或引入 `@themis/hub` 依赖；不新建 `scripts/hub/schemas/` 下的非角色 JSON；不给 `deliverCoordinatorLetter` 加直接重派执行端的调用；不改变 `commands.ts` 的站主最高优先级；不手改 `embedded-assets.ts`；不改 `ts/packages/hub/package.json` 的依赖；不在 `ts/packages/hub/src/` 建桶文件 `index.ts`。
- 不把 `adjudication_note` 写成超过 240 码点、超过 3 个非空行、带代码围栏或 diff 行的内容；不把动态尾节里的文字当作规范合同引用。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261222T002537903855Z-owner-b79761：

> 站主拍板：选 A，维持单片 T105 完整 L2 自迭代，不拆片。
>
> 请立即开工 T105-2-contract（contract-glm），并在合同中严格落实：
> 1. 实施顺序固定为 P1a（normative.ts + triage.ts + exports）→ P1b（coordinator.json + adjudicator.ts + turn.ts）→ P1c（taskstate.ts + engine.ts + exec.ts + runexec.ts + prompt.ts + constants.ts + coordinator.md + gate-claim-triage.test.ts），沿用任务书预算（max_attempts_total: 6、max_wall_seconds_per_attempt: 2400、max_wall_seconds_total: 14400）。
> 2. Identity 必须含 allow_kernel_self_modify: true；Validation commands 必须含 G01（基线应失败，python -m pytest tests/test_gate_t105_baseline.py -q）与 V01–V04（基线应通过，不含旧桌面门禁 R01），Setup 含 S01（bun install --frozen-lockfile，cwd ts）。
> 3. 细节确认：单测统一写在新建 ts/packages/hub/test/gate-claim-triage.test.ts（可直接引入 @themis/broker 测试静态校验，不改既有测试）；裁决取证落盘至 .agent/mailbox/tasks/<主任务>/evidence/triage-<utcCompact>.json 且同秒不覆盖；pending_gate_adjudication 仅在升版合同写盘成功后消费；APPROVE_GATE_HOTFIX 保留热修补状态，REJECT_GATE_CLAIM 与 REWIND_CONTRACT 清 gate_claim。

## Rework（返工第 1 轮，内核追加）

- 基线 `a5e5ca2d88f7510ff178b28c90cc095360676ebe` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

## Rework（返工第 2 轮，内核追加）

- 基线 `986ea9400454a42f407efea24f3b4b20c309dbbc` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

      
        {
      -   "endLine": 4,
      +   "endLine": 1,
          "matched": true,
      -   "startLine": 3,
      +   "startLine": 4,
        }
      
      - Expected  - 2
      + Received  + 2
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a002-verify-g9h2dzvd\ts\[eval]:23:59)
            at C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a002-verify-g9h2dzvd\ts\[eval]:91:15
      
      FAIL fingerprint and verdict use real contract and locked test text 56 |   const hub = { repo, contractPaths };
      57 |   expect(gateClaimFingerprint(hub, ts)).toEqual({ fingerprint: `${normativeContractSha256(contract)}:${oracle}`, normativeSha: normativeContractSha256(contract), oracleSha: oracle });
      58 |   const verdict = new Map<string, PyValue>([["schema_version", "themis.triage.v1"], ["task_id", "T105"], ["decision", "REJECT_GATE_CLAIM"], ["normative_contract_quote", quote], ["gate_test_file", "locked.py"], ["gate_test_quote", testQuote], ["adjudication_note", "规范合同与测试均要求驳回"]]);
      59 |   const [record, reason] = validateTriageVerdict(hub, ts, verdict, "REJECT_GATE_CLAIM");
      60 |   expect(reason).toBeNull();
      61 |   expect(record!.get("contract_lines")).toEqual([7, 7]);
                                                   ^
      error: expect(received).toEqual(expected)
      
        [
          7,
      -   7,
      +   1,
        ]
      
      - Expected  - 1
      + Received  + 1
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a002-verify-g9h2dzvd\ts\[eval]:61:41)
            at C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a002-verify-g9h2dzvd\ts\[eval]:91:15
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...1)\n      at C:\\Code\\.tt-worktrees\\ThemisTally-t105-gate-claim-triage-p-a002-verify-g9h2dzvd\\ts\\[eval]:91:15\n\n').returncode
    2 failed, 1 passed in 2.98s

- V01：退出码 2 ≠ 期望 0

                Type 'IteratorYieldResult<[string, string] | [string, boolean] | [string, string[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, boolean] | [string, string[]]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, boolean]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'boolean' is not assignable to type 'string'.
    packages/hub/test/gate-claim-triage.test.ts(332,28): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, boolean] | [string, never[]])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, boolean] | [string, never[]], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, boolean] | [string, never[]]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, boolean] | [string, never[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, boolean] | [string, never[]]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, boolean]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'boolean' is not assignable to type 'string'.
    packages/hub/test/gate-claim-triage.test.ts(363,28): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, string]> | null | undefined): Map<string, string>', gave the following error.
        Argument of type '([string, string] | [string, boolean] | [string, never[]])[]' is not assignable to parameter of type 'Iterable<readonly [string, string]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, string] | [string, boolean] | [string, never[]], undefined>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, string] | [string, boolean] | [string, never[]]>' is not assignable to type 'IteratorResult<readonly [string, string], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, string] | [string, boolean] | [string, never[]]>' is not assignable to type 'IteratorYieldResult<readonly [string, string]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, string] | [string, boolean] | [string, never[]]' is not assignable to type 'readonly [string, string]'.
                    Type '[string, boolean]' is not assignable to type 'readonly [string, string]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'boolean' is not assignable to type 'string'.
    packages/hub/test/gate-claim-triage.test.ts(417,20): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, number]> | null | undefined): Map<string, number>', gave the following error.
        Argument of type '([string, number] | [string, boolean])[]' is not assignable to parameter of type 'Iterable<readonly [string, number]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[string, number] | [string, boolean], undefined>' is not assignable to type 'IteratorResult<readonly [string, number], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[string, number] | [string, boolean]>' is not assignable to type 'IteratorResult<readonly [string, number], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[string, number] | [string, boolean]>' is not assignable to type 'IteratorYieldResult<readonly [string, number]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[string, number] | [string, boolean]' is not assignable to type 'readonly [string, number]'.
                    Type '[string, boolean]' is not assignable to type 'readonly [string, number]'.
                      Type at position 1 in source is not compatible with type at position 1 in target.
                        Type 'boolean' is not assignable to type 'number'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, number])[] | null | undefined): Map<string, number>', gave the following error.
        Type 'boolean' is not assignable to type 'number'.

- V02：退出码 1 ≠ 期望 0

    (pass) D06: taskstate guard 矩阵 > guard: gate_claim 为假时，普通返工放行 [0.04ms]
    (pass) D12: 提示词与模板 > OUTPUT_SPECS.coordinator 包含 triage-verdict.json 说明 [0.14ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [530.92ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [249.19ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [639.99ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [541.39ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [2.49ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [23181.07ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [361.19ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5613.33ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1783.60ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1528.49ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [2406.65ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5939.87ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1285.22ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [330.14ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [346.72ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1628.52ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.85ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [48.16ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [218.81ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [229.77ms]
    
    3 tests failed:
    (fail) exec-step coordinator brief forwarding (Bug #11) > dispatchAttempt copies tasks/<task>-5-exec/brief.md to runDir/coordinator-brief.md before dispatcher run [38.79ms]
    (fail) D02: 原文反查与行号定位 > locateNormalizedSubstring: 空白折叠匹配 [3.29ms]
    (fail) D02: 原文反查与行号定位 > assertNoCodeLeak: 超过 240 码点返回错误 [0.14ms]
    
     50 pass
     3 fail
     573 expect() calls
    Ran 53 tests across 6 files. [47.80s]

- 另有 1 条检查没过，日志从略。

## Rework（返工第 3 轮，内核追加）

- 基线 `a7320243bf9df23a2e54526e6fe8181f17933ccf` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    =========================== short test summary info ===========================
    FAILED tests/test_gate_t105_baseline.py::test_state_machine_and_static_input_protocol - AssertionError: PASS bad citations leave no side effects
      PASS rejection archives, deduplicates and never covers same-second evidence
      PASS finishExec ignores invalid blame and suppresses same fingerprint
      PASS pending banner stays in dynamic section and is consumed once
      FAIL three decisions only open their target 312 | }
      313 | 
      314 | /** value[key]（字符串键）：不是字典、没有这个键时照 Python 抛异常。 */
      315 | export function pyItem(value: PyValue | undefined, key: string): PyValue {
      316 |   if (value instanceof Map) {
      317 |     if (!value.has(key)) throw new PyCrash("KeyError", pyRepr(key));
                                           ^
      error: 'audit_pre'
       kind: "KeyError",
      
            at pyItem (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\packages\base\src\pyfmt.ts:317:32)
            at guardRework (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\packages\hub\src\taskstate.ts:235:20)
            at deliverCoordinatorLetter (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\packages\hub\src\engine.ts:450:27)
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\[eval]:58:31)
      
      FAIL hotfix approval retains claim; rewind clears without blacklist 312 | }
      313 | 
      314 | /** value[key]（字符串键）：不是字典、没有这个键时照 Python 抛异常。 */
      315 | export function pyItem(value: PyValue | undefined, key: string): PyValue {
      316 |   if (value instanceof Map) {
      317 |     if (!value.has(key)) throw new PyCrash("KeyError", pyRepr(key));
                                           ^
      error: 'audit_pre'
       kind: "KeyError",
      
            at pyItem (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\packages\base\src\pyfmt.ts:317:32)
            at guardRework (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\packages\hub\src\taskstate.ts:235:20)
            at deliverCoordinatorLetter (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\packages\hub\src\engine.ts:450:27)
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\[eval]:91:25)
            at C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\ts\[eval]:150:15
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...)\n      at C:\\Code\\.tt-worktrees\\ThemisTally-t105-gate-claim-triage-p-a003-verify-55ryyrxt\\ts\\[eval]:150:15\n\n').returncode
    1 failed, 2 passed in 3.05s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/engine.ts(444,78): error TS2345: Argument of type 'PyValue | undefined' is not assignable to parameter of type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(461,9): error TS2531: Object is possibly 'null'.
    packages/hub/src/engine.ts(461,30): error TS2339: Property 'set' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'set' does not exist on type 'string'.
    packages/hub/src/engine.ts(469,60): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(470,30): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(470,93): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(476,27): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(476,86): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(477,30): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(477,93): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(480,9): error TS2531: Object is possibly 'null'.
    packages/hub/src/engine.ts(480,30): error TS2339: Property 'set' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'set' does not exist on type 'string'.
    packages/hub/src/engine.ts(482,27): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(482,86): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(483,30): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/engine.ts(483,93): error TS2322: Type 'PyValue | undefined' is not assignable to type 'PyValue'.
      Type 'undefined' is not assignable to type 'PyValue'.
    packages/hub/src/normative.ts(149,19): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/normative.ts(161,17): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/runexec.ts(733,25): error TS2488: Type 'string | number | bigint | boolean | PyValue[] | PyDict' must have a '[Symbol.iterator]()' method that returns an iterator.
    packages/hub/src/runexec.ts(733,25): error TS18047: 'checks' is possibly 'null'.

- V02：退出码 1 ≠ 期望 0

    (pass) D06: taskstate guard 矩阵 > guard: gate_claim 为真时，APPROVE_GATE_HOTFIX 拦截 5-exec [0.05ms]
    (pass) D06: taskstate guard 矩阵 > guard: gate_claim 为假时，普通返工放行 [0.04ms]
    (pass) D12: 提示词与模板 > OUTPUT_SPECS.coordinator 包含 triage-verdict.json 说明 [0.16ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [488.62ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [233.02ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [603.70ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [496.48ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [2.60ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [15850.68ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [330.48ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5320.06ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1706.66ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1114.02ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1512.65ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5358.93ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1107.99ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [285.50ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [265.81ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1425.98ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.73ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [44.81ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [182.88ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [192.51ms]
    
    2 tests failed:
    (fail) D02: 原文反查与行号定位 > locateNormalizedSubstring: 空白折叠匹配 [1.27ms]
    (fail) D02: 原文反查与行号定位 > assertNoCodeLeak: 超过 3 非空行返回错误 [0.13ms]
    
     51 pass
     2 fail
     575 expect() calls
    Ran 53 tests across 6 files. [37.39s]

- 另有 1 条检查没过，日志从略。

## Rework（返工第 4 轮，内核追加）

- 基线 `1fa47e49330d3c13802a877363cc901f48b197e8` 是 attempt-004 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    E         
    E       assert 1 == 0
    E        +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...nonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t105-gate-claim-triage-p-a004-verify-f42ylb4_\\ts\\[eval]:99:180)\n\n').returncode
    
    tests\test_gate_t105_baseline.py:53: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t105_baseline.py::test_state_machine_and_static_input_protocol - AssertionError: PASS bad citations leave no side effects
      PASS rejection archives, deduplicates and never covers same-second evidence
      PASS finishExec ignores invalid blame and suppresses same fingerprint
      PASS pending banner stays in dynamic section and is consumed once
      FAIL three decisions only open their target 54 |       expect(await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to))).toContain("draft/triage-verdict.json");
      55 |       expect((f.ts.get("stages") as Map<string, PyValue>).get(suffix)!.get("status")).not.toBe("assigned");
      56 |       const bad = await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to), "womovie-c8", new Map(f.verdict).set("decision", decision === "REJECT_GATE_CLAIM" ? "REWIND_CONTRACT" : "REJECT_GATE_CLAIM"));
      57 |       expect(bad).toContain("裁决");
      58 |       const ok = await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to), "womovie-c8", new Map(f.verdict).set("decision", decision));
      59 |       expect(ok).toBeNull();
                            ^
      error: expect(received).toBeNull()
      
      Received: "没有一审或终审退回 2-contract 的记录，也没有内核核验失败，站主也没有指定返工"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a004-verify-f42ylb4_\ts\[eval]:59:18)
      
      FAIL hotfix approval retains claim; rewind clears without blacklist 94 |     expect(hotfix.get("previous_oracle")).toBe(f.ts.get("base_head"));
      95 |     expect(hotfix.get("adjudication")).toBeTruthy();
      96 |     expect(f.ts.has("rejected_gate_claims")).toBe(false);
      97 |     expect(events(f.hub).some(e => e.event === "gate_claim.hotfix_approved")).toBe(true);
      98 |     const g = fixture();
      99 |     expect(await new Engine(g.hub).deliverCoordinatorLetter(g.state, g.letter("2-contract", "contract-glm"), "womovie-c8", new Map(g.verdict).set("decision", "REWIND_CONTRACT"))).toBeNull();
                                                                                                                                                                                              ^
      error: expect(received).toBeNull()
      
      Received: "没有一审或终审退回 2-contract 的记录，也没有内核核验失败，站主也没有指定返工"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a004-verify-f42ylb4_\ts\[eval]:99:180)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...nonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t105-gate-claim-triage-p-a004-verify-f42ylb4_\\ts\\[eval]:99:180)\n\n').returncode
    1 failed, 2 passed in 3.61s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/engine.ts(462,9): error TS2531: Object is possibly 'null'.
    packages/hub/src/engine.ts(462,30): error TS2339: Property 'set' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'set' does not exist on type 'string'.
    packages/hub/src/engine.ts(481,9): error TS2531: Object is possibly 'null'.
    packages/hub/src/engine.ts(481,30): error TS2339: Property 'set' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'set' does not exist on type 'string'.
    packages/hub/src/normative.ts(149,19): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.
    packages/hub/src/normative.ts(161,17): error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.
      Type 'undefined' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0

    (pass) D06: taskstate guard 矩阵 > guard: gate_claim 为真时，APPROVE_GATE_HOTFIX 拦截 5-exec [0.06ms]
    (pass) D06: taskstate guard 矩阵 > guard: gate_claim 为假时，普通返工放行 [0.04ms]
    (pass) D12: 提示词与模板 > OUTPUT_SPECS.coordinator 包含 triage-verdict.json 说明 [0.14ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [550.08ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [266.45ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [686.44ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [580.89ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [2.58ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [16445.32ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [401.60ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5249.17ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1809.97ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1114.52ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1662.30ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5463.78ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1117.13ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [264.14ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [308.51ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1546.20ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.63ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [40.38ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [212.97ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [200.11ms]
    
    2 tests failed:
    (fail) D02: 原文反查与行号定位 > locateNormalizedSubstring: 空白折叠匹配 [0.81ms]
    (fail) D02: 原文反查与行号定位 > assertNoCodeLeak: 超过 3 非空行返回错误 [0.12ms]
    
     51 pass
     2 fail
     575 expect() calls
    Ran 53 tests across 6 files. [38.83s]

- 另有 1 条检查没过，日志从略。

## Rework（返工第 5 轮，内核追加）

- 基线 `03fbf5ead96557eea25b824c9124e7086fd1f5ef` 是 attempt-005 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0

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
    +   "hub-r232.ts.json T13 TS 复检没过的检查不进返工节：原文出现 0 次",
    + ]
    
    - Expected  - 1
    + Received  + 3
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a005-verify-lf2oo82z\ts\packages\contracts\test\mutation-specs.test.ts:143:19)
    (fail) 变异清单 > 所有 *.ts.json 结构完整，且活跃清单的每条变异原文在目标文件里恰好出现 count 次（缺省 1） [176.75ms]
    
    packages\contracts\test\schemas.test.ts:
    (pass) 契约 Schema 在 strict 下能编译 > contracts/schemas/ 的每一份 [509.23ms]
    (pass) 契约 Schema 在 strict 下能编译 > 仓库根的 plugin-*、quizs-v2-* 与 quizs-prototype-v3.* Schema [344.66ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 215 轮）：carrier 可以不写、写了只认 quizs；别的键照旧不收 [13.61ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 224 轮）：effort_requested 与 effort_effective 每行都要有，取值是非空字符串或 null [0.25ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 238 轮）：assessment 可以不写、可以是 null；是对象时十个键都要有、不多收，读数四个、置信度是数或 null [0.39ms]
    (pass) 契约 Schema 在 strict 下能编译 > integrate（第 240 轮）：integration-preview-v1 的合格与不合格样例 [6.15ms]
    (pass) 契约 Schema 在 strict 下能编译 > hub-reports-v1（第 240 轮）：阶段、报告、证据与变异的形状；目录不在的阶段 report、state、mutation 是 null；多键少键都不过 [22.04ms]
    
    packages\contracts\test\source-hygiene.test.ts:
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > 规则：node:*、@themis/base/* 与 localhttp 内部的相对路径可以，别的不行 [1.79ms]
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > ts/packages/ui/src/localhttp 下的源码照规则导入 [1.09ms]
    (pass) 源码卫生 > 判断规则认得出 BOM、不间断空格、控制字符、行分隔符与替换字符，放过补充平面字符的代理对 [0.11ms]
    (pass) 源码卫生 > ts/packages 与 ts/mutations 里没有看不见的字符 [100.58ms]
    
     11 pass
     1 fail
     11876 expect() calls
    Ran 12 tests across 3 files. [1236.00ms]

## Rework（返工第 6 轮，内核追加）

- 基线 `9b8413cf2a62df67c91b118d26b2845b5f01467c` 是 attempt-006 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

B1（D09，执行端）：合同第七节第3点/D09要求 startRework 与 startRetry 均注入裁决横幅并成功建版后消费；runexec.ts:669–679 的 startRetry 完全不读 pending_gate_adjudication，重派路径不会注入也不会删除。且 runexec.ts:389–393 横幅只有行号，没有 normative_contract_quote/gate_test_quote 原文，不满足“合同原文引用与真实行号”。
B2（D06，执行端）：合同第五节第3点要求 allowedMoves 与 stageStatusTable 在 gate_claim 为真时显式给出 triage-verdict.json、三枚举及对应阶段提示；taskstate.ts:346–364、506–564 均未实现，guard 拒收文案不能替代。
B3（D07，执行端）：engine.ts:458–485 在 reworkCarry（496）与 brief 校验（503）之前已归档 evidence、清 gate_claim、改黑名单/pending/hotfix并写账本；漏 brief 或非法 carry 会在投信/saveState 前拒收，却留下证据与状态/账本副作用，违反任何拒收无副作用要求。须先完成所有可能拒收的输入校验或完整回滚。
B4（D13，执行端）：合同第九节/D13强制 gate-claim-triage.test.ts 用真实模块覆盖 D01–D12；实际30个用例没有 D04/D05 Schema/Broker/readDraftDeliverable、D06 完整矩阵与提示、D07/D08 Engine全链路、D09 startRework/startRetry、D10/D11 finishExec、D12 prompt/模板行为测试。G01部分探针不能替代该覆盖义务；须补真实行为测试，而非放宽断言。

## Rework（返工第 7 轮，内核追加）

- 基线 `bebe25a6415ad704261e4df3ef738b9426475d75` 是 attempt-007 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

B4（D13，执行端）：合同第九节/D13强制 ts/packages/hub/test/gate-claim-triage.test.ts 用真实模块覆盖 D01–D12，但 attempt-007 未修改该文件，仍为484行、30个用例，缺 D04/D05 Schema/Broker/readDraftDeliverable、D06 3×3 guard矩阵与allowedMoves/stageStatusTable提示、D07/D08 Engine全链路与拒收无副作用、D09 startRework/startRetry、D10/D11 finishExec、D12 prompt条件输入与模板行为测试。G01黑盒探针不能替代该文件明确的覆盖义务；须补齐真实行为测试，不得复制业务逻辑、只查常量字符串或放宽断言。

## Rework（返工第 8 轮，内核追加）

- 基线 `1183e2a946bcfeb99986c5d71fb3844116ec51a1` 是 attempt-008 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    E         
    E       assert 1 == 0
    E        +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...nonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t105-gate-claim-triage-p-a008-verify-xm0l2j1n\\ts\\[eval]:99:180)\n\n').returncode
    
    tests\test_gate_t105_baseline.py:53: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t105_baseline.py::test_state_machine_and_static_input_protocol - AssertionError: PASS bad citations leave no side effects
      PASS rejection archives, deduplicates and never covers same-second evidence
      PASS finishExec ignores invalid blame and suppresses same fingerprint
      PASS pending banner stays in dynamic section and is consumed once
      FAIL three decisions only open their target 54 |       expect(await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to))).toContain("draft/triage-verdict.json");
      55 |       expect((f.ts.get("stages") as Map<string, PyValue>).get(suffix)!.get("status")).not.toBe("assigned");
      56 |       const bad = await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to), "womovie-c8", new Map(f.verdict).set("decision", decision === "REJECT_GATE_CLAIM" ? "REWIND_CONTRACT" : "REJECT_GATE_CLAIM"));
      57 |       expect(bad).toContain("裁决");
      58 |       const ok = await engine.deliverCoordinatorLetter(f.state, f.letter(suffix, to), "womovie-c8", new Map(f.verdict).set("decision", decision));
      59 |       expect(ok).toBeNull();
                            ^
      error: expect(received).toBeNull()
      
      Received: "没有一审或终审退回 2-contract 的记录，也没有内核核验失败，站主也没有指定返工"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a008-verify-xm0l2j1n\ts\[eval]:59:18)
      
      FAIL hotfix approval retains claim; rewind clears without blacklist 94 |     expect(hotfix.get("previous_oracle")).toBe(f.ts.get("base_head"));
      95 |     expect(hotfix.get("adjudication")).toBeTruthy();
      96 |     expect(f.ts.has("rejected_gate_claims")).toBe(false);
      97 |     expect(events(f.hub).some(e => e.event === "gate_claim.hotfix_approved")).toBe(true);
      98 |     const g = fixture();
      99 |     expect(await new Engine(g.hub).deliverCoordinatorLetter(g.state, g.letter("2-contract", "contract-glm"), "womovie-c8", new Map(g.verdict).set("decision", "REWIND_CONTRACT"))).toBeNull();
                                                                                                                                                                                              ^
      error: expect(received).toBeNull()
      
      Received: "没有一审或终审退回 2-contract 的记录，也没有内核核验失败，站主也没有指定返工"
      
            at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t105-gate-claim-triage-p-a008-verify-xm0l2j1n\ts\[eval]:99:180)
      
      
    assert 1 == 0
     +  where 1 = CompletedProcess(args=['bun', '--eval', '\nimport { expect } from "bun:test";\nconst cases: Array<[string, () => void ...nonymous> (C:\\Code\\.tt-worktrees\\ThemisTally-t105-gate-claim-triage-p-a008-verify-xm0l2j1n\\ts\\[eval]:99:180)\n\n').returncode
    1 failed, 2 passed in 3.85s

- V02：退出码 1 ≠ 期望 0

    (pass) D11: 同指纹防缠讼黑名单 > 合同规范正文变化后指纹变化 [1.33ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [648.35ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [281.32ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [674.81ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [560.37ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [1.29ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [17420.30ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [345.96ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5631.31ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1853.90ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1188.58ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1891.35ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [6210.96ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1311.87ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [311.93ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [337.78ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1688.54ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.67ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [45.25ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [206.02ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [266.12ms]
    
    4 tests failed:
    (fail) D06: taskstate guard 矩阵 > allowedMoves: gate_claim 为真时给出裁决提示 [0.68ms]
    (fail) D06: taskstate guard 矩阵 > stageStatusTable: gate_claim 为真时给出裁决提示 [0.64ms]
    (fail) D08: Engine APPROVE_GATE_HOTFIX 与 REWIND_CONTRACT > REWIND_CONTRACT: 合法裁决清 gate_claim [260.93ms]
    (fail) D09: startRework/startRetry 横幅注入 > 横幅标题在 runexec.ts 中逐字正确 [0.33ms]
    
     81 pass
     4 fail
     614 expect() calls
    Ran 85 tests across 6 files. [42.74s]

## Rework（返工第 9 轮，内核追加）

- 基线 `dc6b01d92ae1468c24afd4c8d9c4794c16445639` 是 attempt-011 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V02：退出码 1 ≠ 期望 0

    (pass) D11: 同指纹防缠讼黑名单 > oracle.sha 变化后指纹变化 [3.76ms]
    (pass) D11: 同指纹防缠讼黑名单 > 合同规范正文变化后指纹变化 [3.11ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [796.50ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [337.08ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [890.69ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [837.75ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [1.89ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [23154.48ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [468.95ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [7415.97ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [2603.57ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1740.77ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [2607.11ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [7833.35ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1769.85ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [424.13ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [470.19ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [2115.77ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.98ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [71.75ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [312.73ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [334.25ms]
    
    3 tests failed:
    (fail) D06: taskstate guard 矩阵 > allowedMoves: gate_claim 为真时给出裁决提示 [1.32ms]
    (fail) D06: taskstate guard 矩阵 > stageStatusTable: gate_claim 为真时给出裁决提示 [1.06ms]
    (fail) D08: Engine APPROVE_GATE_HOTFIX 与 REWIND_CONTRACT > REWIND_CONTRACT: 合法裁决清 gate_claim [326.37ms]
    
     82 pass
     3 fail
     619 expect() calls
    Ran 85 tests across 6 files. [56.54s]

## Rework（返工第 10 轮，内核追加）

- 基线 `343549313dbe8174816b11ad9a6cd7b2003d57af` 是 attempt-012 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V02：退出码 1 ≠ 期望 0

    (pass) D11: 同指纹防缠讼黑名单 > gateClaimFingerprint 返回一致格式 [1.15ms]
    (pass) D11: 同指纹防缠讼黑名单 > oracle.sha 变化后指纹变化 [1.30ms]
    (pass) D11: 同指纹防缠讼黑名单 > 合同规范正文变化后指纹变化 [1.39ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [682.69ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [325.99ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [765.53ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [590.39ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [1.29ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [16476.21ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [350.06ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5068.43ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1709.31ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1055.13ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1578.81ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5289.39ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1117.70ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [270.96ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [290.62ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1441.43ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [2.36ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [41.26ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [193.53ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [216.80ms]
    
    2 tests failed:
    (fail) D06: taskstate guard 矩阵 > allowedMoves: gate_claim 为真时给出裁决提示 [0.90ms]
    (fail) D06: taskstate guard 矩阵 > stageStatusTable: gate_claim 为真时给出裁决提示 [0.67ms]
    
     83 pass
     2 fail
     621 expect() calls
    Ran 85 tests across 6 files. [39.59s]

## Rework（返工第 11 轮，内核追加）

- 基线 `365d9cd250183dada41df00ed5bc32a695871739` 是 attempt-013 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

B4（D13，执行端）：gate-claim-triage.test.ts 现有 62 个用例仍未满足合同第九节/D13 的真实模块覆盖义务。D05 的 Broker 用例只写文件并用原生 JSON.parse，未调用 Broker 静态入口或 Hub readDraftDeliverable；D06 未覆盖完整 3×3 guard 矩阵、全部提示与 owner_rework 优先级；D07/D08 未验证完整取证、同秒不覆盖、黑名单去重、hotfix 字段、assigned/事件及各类拒收无副作用；D09 未调用 startRework/startRetry，只读源码或调用不含横幅的 retrySection；D10/D11 未调用 finishExec 验证忽略、抑制、恢复、结构化申诉与提示文案；D12 未调用 turnPrompt 验证 gate_claim 真假条件输入和完整模板规则。须直接调用真实模块补齐上述行为测试，不得以原生 JSON.parse、只读源码常量、文本提取或纯函数辅助函数替代，不得复制业务逻辑、skip/xfail 或放宽断言。

## Rework（返工第 12 轮，内核追加）

- 基线 `2e1c40703feb4f8e0832e6f989bbd304f85b52d1` 是 attempt-014 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/test/gate-claim-triage.test.ts(779,70): error TS2339: Property 'get' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'get' does not exist on type 'string'.
    packages/hub/test/gate-claim-triage.test.ts(880,74): error TS2339: Property 'get' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'get' does not exist on type 'string'.
    packages/hub/test/gate-claim-triage.test.ts(935,74): error TS2339: Property 'get' does not exist on type 'string | number | bigint | boolean | PyValue[] | PyDict'.
      Property 'get' does not exist on type 'string'.

- V02：退出码 1 ≠ 期望 0

    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [588.06ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [272.98ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [664.00ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [542.43ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [2.39ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [16890.71ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [327.91ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5303.88ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1767.92ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1125.94ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1603.97ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5565.07ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1124.43ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [267.30ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [318.03ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1492.84ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.87ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [45.72ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [209.11ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [222.50ms]
    
    6 tests failed:
    (fail) D06: taskstate guard 矩阵 > allowedMoves: gate_claim 为真时给出裁决提示 [1.52ms]
    (fail) D06: taskstate guard 矩阵 > stageStatusTable: gate_claim 为真时给出裁决提示 [0.54ms]
    (fail) D09: startRework/startRetry 横幅注入 > startRework 注入横幅并消费 pending_gate_adjudication [175.17ms]
    (fail) D09: startRework/startRetry 横幅注入 > startRetry 注入横幅并消费 pending_gate_adjudication [6.10ms]
    (fail) D12: 提示词与模板 > turnPrompt 在 gate_claim 为真时加入裁决说明 [6.73ms]
    (fail) D12: 提示词与模板 > turnPrompt 在 gate_claim 为假时不加入裁决说明 [6.47ms]
    
     76 pass
     6 fail
     614 expect() calls
    Ran 82 tests across 6 files. [40.16s]

## Rework（返工第 13 轮，内核追加）

- 基线 `fb71a73625e3887b85935272b8f9f9ef31d28d18` 是 attempt-015 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V02：退出码 1 ≠ 期望 0

    (pass) D12: 提示词与模板 > turnPrompt 在 gate_claim 为真时加入裁决说明 [6.26ms]
    (pass) D12: 提示词与模板 > turnPrompt 在 gate_claim 为假时不加入裁决说明 [6.27ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [522.25ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [253.38ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [637.24ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [509.52ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [2.21ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [15157.01ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [321.11ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5101.73ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1620.41ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1046.67ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1568.46ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5209.05ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1089.04ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [246.13ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [313.98ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1417.94ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.57ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [45.85ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [209.46ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [208.92ms]
    
    3 tests failed:
    (fail) D06: taskstate guard 矩阵 > allowedMoves: gate_claim 为真时给出裁决提示 [1.55ms]
    (fail) D09: startRework/startRetry 横幅注入 > startRework 注入横幅并消费 pending_gate_adjudication [165.90ms]
    (fail) D09: startRework/startRetry 横幅注入 > startRetry 注入横幅并消费 pending_gate_adjudication [7.14ms]
    
     79 pass
     3 fail
     620 expect() calls
    Ran 82 tests across 6 files. [37.27s]

## Rework（返工第 14 轮，内核追加）

- 基线 `242269b4df5b03204d9a5c98118f5974faab8d46` 是 attempt-016 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

B4（D13，执行端）：gate-claim-triage.test.ts 仍未满足合同第九节/D13 的真实模块覆盖义务。全文件未导入或调用 Broker dispatcher 静态校验入口与 Hub readDraftDeliverable；D06 缺完整 3×3 guard 矩阵、三枚举与对应阶段提示及 owner_rework 优先级；D07/D08 未验证取证落盘与实际路径、同秒不覆盖、黑名单去重、pending/hotfix 完整字段、assigned/账本/投信及各类拒收无证据与状态副作用；D09 虽已直接调用 startRework/startRetry，仍未验证横幅位于动态尾节、真实行号、规范哈希不变、只消费一次与建版失败保留；D10/D11 未调用 finishExec 验证忽略、空 latestChecks、正常置位、结构化申诉、同指纹抑制、新指纹恢复、事件与规定文案；D12 虽已调用 turnPrompt，仍未验证真假条件输入下的完整七字段/三枚举/240 码点/3 非空行/围栏/diff/锁定集合及站主优先级规则。须直接调用真实模块补齐上述行为测试，不得以原生 JSON.parse、只读源码常量、文本提取或纯函数辅助函数替代，不得复制业务逻辑、skip/xfail 或放宽断言。

## Rework（返工第 15 轮，内核追加）

- 基线 `242269b4df5b03204d9a5c98118f5974faab8d46` 是 attempt-017 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

B4（D13，执行端）：attempt-017 候选补丁为空，gate-claim-triage.test.ts 与 attempt-016 内容哈希相同，仍未满足合同第九节/D13 的真实模块覆盖义务。须直接调用 Broker dispatcher 静态校验入口与 Hub readDraftDeliverable，覆盖缺失/合法/空白/非法 JSON/非对象/多余字段及旧行为；补齐 D06 完整 3×3 guard 组合、三枚举与对应阶段提示及 owner_rework 优先级；验证 D07/D08 三决策取证落盘与实际路径、同秒不覆盖、黑名单去重、pending/hotfix 完整字段、assigned/账本/投信及各类拒收无证据与状态副作用；验证 D09 横幅位置、真实行号、规范哈希不变、只消费一次和失败保留；直接调用 finishExec 覆盖 D10/D11 忽略、空 latestChecks、正常置位、结构化申诉、同指纹抑制、新指纹恢复、事件与规定文案；直接调用 turnPrompt 验证真假条件输入及完整七字段/三枚举/物理限制规则。不得以原生 JSON.parse、只读源码常量、文本提取或纯函数辅助函数替代真实模块行为，不得复制业务逻辑、skip/xfail 或放宽断言。

## Rework（返工第 15 轮，内核追加）

- 基线 `8f17ddcd9754fa3e178f2c5f5c3b7e91781339ef` 是 attempt-018 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/test/gate-claim-triage.test.ts(475,53): error TS2339: Property 'controlDb' does not exist on type 'Hub'.
    packages/hub/test/gate-claim-triage.test.ts(475,64): error TS2554: Expected 1 arguments, but got 4.
    packages/hub/test/gate-claim-triage.test.ts(486,34): error TS2341: Property 'validateTerminalDeliverables' is private and only accessible within class 'BrokerAdjudicator'.
    packages/hub/test/gate-claim-triage.test.ts(502,53): error TS2339: Property 'controlDb' does not exist on type 'Hub'.
    packages/hub/test/gate-claim-triage.test.ts(502,64): error TS2554: Expected 1 arguments, but got 4.
    packages/hub/test/gate-claim-triage.test.ts(514,34): error TS2341: Property 'validateTerminalDeliverables' is private and only accessible within class 'BrokerAdjudicator'.
    packages/hub/test/gate-claim-triage.test.ts(530,53): error TS2339: Property 'controlDb' does not exist on type 'Hub'.
    packages/hub/test/gate-claim-triage.test.ts(530,64): error TS2554: Expected 1 arguments, but got 4.
    packages/hub/test/gate-claim-triage.test.ts(542,34): error TS2341: Property 'validateTerminalDeliverables' is private and only accessible within class 'BrokerAdjudicator'.
    packages/hub/test/gate-claim-triage.test.ts(558,53): error TS2339: Property 'controlDb' does not exist on type 'Hub'.
    packages/hub/test/gate-claim-triage.test.ts(558,64): error TS2554: Expected 1 arguments, but got 4.
    packages/hub/test/gate-claim-triage.test.ts(570,34): error TS2341: Property 'validateTerminalDeliverables' is private and only accessible within class 'BrokerAdjudicator'.
    packages/hub/test/gate-claim-triage.test.ts(586,53): error TS2339: Property 'controlDb' does not exist on type 'Hub'.
    packages/hub/test/gate-claim-triage.test.ts(586,64): error TS2554: Expected 1 arguments, but got 4.
    packages/hub/test/gate-claim-triage.test.ts(606,34): error TS2341: Property 'validateTerminalDeliverables' is private and only accessible within class 'BrokerAdjudicator'.
    packages/hub/test/gate-claim-triage.test.ts(1372,33): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'.
    packages/hub/test/gate-claim-triage.test.ts(1408,33): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'.
    packages/hub/test/gate-claim-triage.test.ts(1444,33): error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'.

- V02：退出码 1 ≠ 期望 0

    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [578.27ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [523.01ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [1.11ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [14854.69ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [301.88ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [4825.80ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1570.15ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1054.65ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1448.00ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5179.39ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1054.52ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [254.75ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [319.22ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1388.41ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.62ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [54.17ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [215.75ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [204.60ms]
    
    9 tests failed:
    (fail) D05: Broker 静态校验与 Hub 读取 > BrokerAdjudicator: 缺失 triage-verdict.json 时旧行为不变 [6.23ms]
    (fail) D05: Broker 静态校验与 Hub 读取 > BrokerAdjudicator: 空白 triage-verdict.json 报错 [5.45ms]
    (fail) D05: Broker 静态校验与 Hub 读取 > BrokerAdjudicator: 非法 JSON 报错 [5.34ms]
    (fail) D05: Broker 静态校验与 Hub 读取 > BrokerAdjudicator: 非对象报错 [6.15ms]
    (fail) D05: Broker 静态校验与 Hub 读取 > BrokerAdjudicator: 合法 triage_verdict 通过校验 [5.93ms]
    (fail) D11: 同指纹防缠讼黑名单 > finishExec: 门禁全绿时忽略 gate_claims [7.87ms]
    (fail) D11: 同指纹防缠讼黑名单 > finishExec: 同指纹抑制 gate_claim [6.82ms]
    (fail) D11: 同指纹防缠讼黑名单 > finishExec: 新指纹恢复 gate_claim [6.29ms]
    (fail) D12: 提示词与模板 > OUTPUT_SPECS.coordinator: 包含完整字段说明 [0.63ms]
    
     89 pass
     9 fail
     664 expect() calls
    Ran 98 tests across 6 files. [36.51s]

## Rework（返工第 16 轮，内核追加）

- 基线 `874fb36f3337e48f75536d19a5b5b95d92f6f6e6` 是 attempt-019 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V02：退出码 1 ≠ 期望 0

    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [516.00ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [228.65ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [591.35ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [486.64ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [1.08ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [14642.40ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [324.98ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [4939.81ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1614.54ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1008.36ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1477.65ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [4960.52ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1012.72ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [208.57ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [239.63ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1363.83ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.57ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [41.57ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [176.38ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [175.30ms]
    
    6 tests failed:
    (fail) D05: Broker 静态校验与 Hub 读取 > Broker 静态校验: 空白 triage-verdict.json 返回 null [1.44ms]
    (fail) D05: Broker 静态校验与 Hub 读取 > Broker 静态校验: 非法 JSON 返回 null [1.26ms]
    (fail) D05: Broker 静态校验与 Hub 读取 > Broker 静态校验: 非对象返回 null [1.43ms]
    (fail) D05: Broker 静态校验与 Hub 读取 > Broker 静态校验: 合法 triage_verdict 通过 readDraftDeliverable [1.21ms]
    (fail) D11: 同指纹防缠讼黑名单 > finishExec: 门禁全绿时忽略 gate_claims [440.67ms]
    (fail) D11: 同指纹防缠讼黑名单 > finishExec: 同指纹抑制 gate_claim [431.50ms]
    
     92 pass
     6 fail
     682 expect() calls
    Ran 98 tests across 6 files. [37.23s]

## Rework（返工第 17 轮，内核追加）

- 基线 `18c0892a0248ca4f744e845c792cce6256024683` 是 attempt-020 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V02：退出码 1 ≠ 期望 0

    (pass) D12: 提示词与模板 > turnPrompt 在 gate_claim 为真时加入裁决说明 [7.52ms]
    (pass) D12: 提示词与模板 > turnPrompt 在 gate_claim 为假时不加入裁决说明 [7.32ms]
    (pass) D12: 提示词与模板 > turnPrompt: gate_claim 为真时包含完整规则 [7.07ms]
    (pass) D12: 提示词与模板 > OUTPUT_SPECS.coordinator: 包含完整字段说明 [0.20ms]
    
    packages\hub\test\hub-it06.test.ts:
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06A: L1 tier runs lightweight 4-stage flow (2-contract -> 5-exec -> 6-gate-post -> 7-audit-post) and finalizes without oracle/audit_pre [590.02ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06B: Clean Reboot archives state.md, logs clean_reboot event, and injects clean-slate briefing on >= 2 non-hotfix reworks [274.00ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06C: --after injects bounded upstream task summaries into 1-plan/2-contract prompts and releaseDependents letter (done & waiting) [684.66ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-06D: JEV off | advisory | gating modes — gating blocks 4-audit-pre and 7-audit-post on action threshold while advisory does not [541.94ms]
    (pass) IT-06 Hub Efficiency & Quality + IT-03/IT-04/IT-08 guards > IT-03 / IT-04 / IT-08: workerEnv strips THEMIS_DECISIONS_API_KEY and turn.ts has zero raw SQL & dual-source protection [1.38ms]
    
    packages\hub\test\self-iterate.test.ts:
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > runs >= 2 continuous L1/contract_checks closed-loop rounds end-to-end with zero Python/pytest and advances HEAD [16559.99ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > acceptGatePost in contract_checks mode verifies candidate cleanly without Python/pytest [391.24ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces double-key kernel protection in dispatcher validatePlan and BrokerKernel/TurnRunner boundary [5500.81ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > handles EXIT_RESTART = 75 child-runner retry loop (preserving --allow-dirty-kernel only when set) and codeFingerprint --resume respawn [1881.73ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > supports config set self_iterate.* and config validate round-trip [1295.13ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > checks readiness strictly (unconfigured -> EXIT_BLOCKED without mutating repo; 6-role live bundle -> ready: true) [1743.13ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > enforces all loop guards: dirty repo, DirLock, missing Key 2, failures, USD/token/wall caps, convergence, .stop, post_verify [5825.77ms]
    (pass) M4: Multi-Round Self-Iteration Closed Loop, Safety & Readiness > discovers deterministic candidates, validates model candidates, and suppresses duplicates/active overlaps [1196.55ms]
    
    packages\hub\test\single-model-reuse.test.ts:
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 1. hubBindings, boundSpec, loadBindingRecord (with & without account), quizsReadiness & ProviderPermitStore concurrency [280.71ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 2. TurnRunner propagates shared subscription account + per-post thinking overrides across all Hub posts [383.91ms]
    (pass) M2 R2 Single-Model Multi-Role Reuse in Hub & Dispatcher > 3. Concurrent multi-post BrokerKernel worker turns sharing 1 subscription account & 1 permit store complete without deadlock [1570.75ms]
    
    packages\hub\test\turn-policy.test.ts:
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles [0.87ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks [45.15ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules [206.51ms]
    (pass) Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22) > P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json [221.74ms]
    
    1 tests failed:
    (fail) D11: 同指纹防缠讼黑名单 > finishExec: 门禁全绿时忽略 gate_claims [29.46ms]
    
     97 pass
     1 fail
     684 expect() calls
    Ran 98 tests across 6 files. [41.97s]

## Rework（返工第 18 轮，内核追加）

- 基线 `278a0584a7d3d01f8cb92c53638b9305e022f0e3` 是 attempt-021 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

B4（D13，执行端）：attempt-021 只修正三个 finishExec 用例的 checks 目录与 base_head，目标测试文件与 attempt-020 内容相同，未补齐合同第九节/D13 的真实模块覆盖义务。须直接调用 BrokerAdjudicator dispatcher terminal 静态入口，覆盖缺失/合法/空白/非法 JSON/非对象/多余字段/错版本/错枚举/超长及旧行为；补齐 D06 全部 3×3 guard 组合、三枚举与对应阶段提示及 owner_rework 优先级；直接断言 D07/D08 三决策取证文件内容与实际路径、同秒不覆盖、黑名单去重、pending/hotfix 完整字段、assigned、账本与投信，以及缺裁决/错决策/错目标/错引用/未锁定文件/brief/carry 拒收无证据与状态副作用；验证 D09 横幅位于动态尾节、真实行号、规范哈希不变、只消费一次和失败保留；直接调用 finishExec 覆盖 D10/D11 忽略、空 latestChecks、正常置位、结构化申诉优先与回退、同指纹抑制、新指纹恢复、事件、规定文案及忽略/抑制时不再提示热修补或提问；直接调用 turnPrompt 验证真假条件输入与完整七字段/三枚举/240 码点/3 非空行/围栏/diff/锁定集合/站主优先级规则。不得以原生 JSON.parse、只读源码常量、文本提取、测试内模拟业务逻辑或纯函数辅助函数替代真实模块行为，不得复制业务逻辑、skip/xfail 或放宽断言。
