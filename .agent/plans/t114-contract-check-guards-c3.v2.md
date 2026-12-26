# TASK: t114-contract-check-guards-c3

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: cb420582f20c0d9cf0afd429317c0cc110b27b22
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单一主任务 T114 内交付 C3 批次：新建 `ts/packages/hub/src/check-guards.ts`，在 `contract.ts:contractRequirements` 返回前接入 `Validation commands` 静态防呆预检（宿主路径与环境变量、Windows 保留设备名、宽泛 `output_must_match` 的四条空跑反向语料试探、非法正则返回静态问题、新增测试文件防孤儿）；在 `accept.ts:acceptGatePre` 锁定基线时按数值选最新 `baseline/<NN>/checks.json` 采集 `expect_on_base === "pass"` 测试项的 `{ passed, skipped }` 写入 `ts.oracle.baseline_test_counts`；在 `runexec.ts:finishExec` 只读已落盘的 `<runDir>/checks/<NN>/checks.json` 与 `<id>.log`（零新增子进程）做 L1 空跑硬锁与 L2 基线计数单调性硬锁，失败时置 `exec.check_ok = false`、写 `exec.count_monotonicity_problems` 并把问题文本写进 `verdictLine` 与 `exec.check_tail`，同时让下一轮 `## Rework` / `## Retry` 合同正文带出问题原文；同步更新 `scripts/hub/worker.md` 的 contract 角色块。既有合同、门禁、测试、变异锚点、`@themis/dispatcher`、`@themis/broker`、`constants.ts` 与前端全部不变。

## Non-goals
- 不改 `@themis/dispatcher` 的 `validateContract`、检查执行器、`freshWorkspace` 流程或 `ts/packages/dispatcher/src/**`；不改 `@themis/broker`；不改 `ts/packages/hub/src/constants.ts`。
- 不改 `ts/mutations/*.ts.json`、`scripts/hub/schemas/**`、`scripts/hub/coordinator.md`、`scripts/hub/gate_probe.py`、任何既有 `tests/test_gate_t*_baseline.py` 或其它既有 `tests/**`。
- 不改任何既有 `ts/packages/**/test/**`、`ts/tests/**`、`desktop/**`、`dist/**`；不新增 CLI 子命令或 HTTP/IPC 路由。
- 不在 `check --fresh` 的 `freshWorkspace` 流程里启动任何计划外子进程；`check-guards.ts` 不 import `node:child_process`、不跑 git、不读写网络。
- 不把 `output_must_match` 改成别的语义（仍按 Python `re.search(..., re.M)`），不修改 `ts/packages/hub/src/fanout.ts`、`navigation.ts`、`normative.ts`、`surface.ts`、`schema.ts`、`turn.ts`、`taskstate.ts`、`engine.ts`。
- 不改 `ts/package.json`、`ts/bun.lock`，不新增、升级或删除依赖；`ts/packages/hub/package.json` 只允许在 `exports` 追加 `"./check-guards": "./src/check-guards.ts"` 一条映射。
- 不改变 `finishExec`、`acceptGatePre`、`startRework`、`startRetry` 既有分支与文案；不删除、跳过、放宽或弱化任何既有测试断言。
- 不实现 C1（`repo_navigation`）或 C2（`fanout`）的新能力；不重写既有 `## Repo navigation` 或 `## Public surface` 逻辑。

## Repository facts
以下为合同端在当前工作区（基线 `7e0e8f9b` 上）只读核实的事实；行号为当前工作区定位，不构成跨版本不变量，符号名、文案与调用次序是既定事实。

- `ts/packages/hub/src/contract.ts`（593 行）：
  - 顶部已 `import { compilePy } from "@themis/base/pyregex";`、`import { compilePatterns, matches, reEscape } from "@themis/dispatcher/patterns";`、`import type { PyDict, PyValue }`、`loads` 等；`contractPaths(hub, ts): [string, string]` 返回 `.agent/plans/<key>.md` 与 `.agent/plans/<key>.json`。
  - `contractRequirements(hub, ts)` 从约 405 行起：先 `loads(readText(js))` 得 `data`（`PyValue`），构造 `const problems: string[] = [];`，末尾（约 478 行）以 `return problems;` 结束。合同静态检查必须在返回前追加，且不得改写任何既有行。
  - 活跃变异清单命中 `contract.ts`（`ts/mutations/*.ts.json`，不在 Scope）；合同交差的 `PRESERVE_MUTATION_SPEC_ANCHORS` 豁免会让内核把禁扰范围写成 `## Repo navigation` 的 `AUTO-MUT-*` 条目（只读参考）。
- `ts/packages/hub/src/accept.ts`（497 行）：
  - 顶部已从 `./contract.ts` 引入 `contractPaths` 等，已从 `./navigation.ts`、`./surface.ts`、`./fanout.ts` 引入既有符号；`acceptGatePre(hub, ts, output, deps)` 约 319 行起。
  - baseline 流程：`checkedInLane(hub, ts, "基线检查", ["baseline", pyItem(ts.contract, "key")], ...)`（约 401 行）→ `oracle.baseline_exit` / `baseline_tail` → `hollowBaselineProblems` → 门禁正例 → `dict(pyItem(ts, "oracle")).set("locked", true);`（约 485 行）→ `dict(pyItem(ts, "contract")).set("sha256", contractDigest(hub, ts));`（约 486 行）→ 热修补记账 → `return []`。基线失败、deferred、正例失败都在 `locked` 之前返回，并已有 `rollbackAfterCommit` 回滚语义。
  - 基线检查记录真实路径：调度器 `baseline <contract key>` 写 `.agent/runs/<contract key>/baseline/<NN>/checks.json`（`ts/packages/dispatcher/src/check-commands.ts:271-276`；`accept.ts:401` 传入的是 `ts.contract.key` 对应 key，如 `t114-contract-check-guards-c3`），结果项含 `id/argv/cwd/status/passed/log`；`ts.contract_task` 与合同 key 同值（既有夹具 `gate-pre-sentinel.test.ts` 用 `contract_task: "t999-demo"` 与 `key: "t999-demo.v1"`）。
  - 既有 `acceptGatePre` 单测（`ts/packages/hub/test/gate-pre-sentinel.test.ts`、`public-surface-gate.test.ts`）会创建 `baseline/01/checks.json` 与 `01/G01.log`，但合同 JSON 里没有 `expect_on_base === "pass"` 的测试检查项；collect 必须返回空 `Map` 且不写 `baseline_test_counts`，不改动它们对 oracle/回滚的断言。
- `ts/packages/hub/src/runexec.ts`（1501 行）：
  - 顶部已从 `./contract.ts` 引入 `contractPaths, tail, SCOPE_SECTION_RE`，从 `./exec.ts` 引入 `latestChecks` 等；约 97 行有 `const or = (value: PyValue, fallback: PyValue): PyValue => (pyTruthy(value) ? (value as PyValue) : fallback);`。
  - `finishExec(hub, ts, runDir, runCode, deps)` 从约 1056 行起：`checkedInLane(..., ["check", runDir, "--fresh", ...floors], ...)` 得 `[checkCode, checkOut]`；初始化 `exec` Map；`exec.set("check_ok", status === "NEEDS_REVIEW" && checkCode === 0 && !pyTruthy(violations));`（约 1068 行，活跃锚点）；`exec.set("check_tail", tail(checkOut, 20n));`（约 1069 行）；`exec.set("conflicts", ...)`、`exec.set("attempts_left", ...)`、`ts.set("exec", exec)`、`await hub.appendEvent("exec.finished", ...)`。
  - `let verdictLine = \`内核 check --fresh：...\`;` 在约 1140 行；其后既有 `verdictLine += ...` 语句（含活跃锚点 `if (raised.length) verdictLine +=` 与 `verdictLine += \`；全量回归 ...\``）；`fields` 的 `"验证"` 取 `verdictLine`。
  - `startRework` 约 345 行起：`let reworkText = reworkSection(previous, sha, blockers, number, why, rebuilt, state === "TIMEOUT", leftovers, recheckLines(recheck));`（约 394 行，活跃锚点）→ pending 裁决横幅 → tombstone 摘要 → `writeText(md, \`${text}${LF}${LF}${reworkText}\`, false);`（约 452 行）。`startRetry` 约 1010 行起：`let retryText = retrySection(failed, ts, BigInt(pyLenValue(notes)) + 1n);`（约 1019 行，活跃锚点）→ pending 裁决横幅 → `writeText(md, \`${rstripLf(readText(md))}${LF}${LF}${retryText}\`, false);`（约 1039 行）。
  - 活跃变异清单命中 `runexec.ts`（不在 Scope），既有锚点含 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 与 `DYNAMIC_SECTION_RE`（`tests/test_gate_t112_baseline.py:391-393` 钉死）。
  - 既有 `finishExec` 单测夹具（`tests/test_gate_t105_baseline.py:159-178`、`ts/packages/hub/test/gate-claim-triage.test.ts:1300-1435, 2481-2575`）用 mock `runPd` 返回 `[1, ...]` 或 `[0, ...]`，只写 `{ id, argv, status }` / `{ results: [...] }` 的 `checks/01/checks.json`，磁盘上没有 `<id>.log`，也没有 `runDir/contract.json` 或 `.agent/plans/t105.json`；动态核验在这些夹具下必须安全跳过而放行。
- `ts/packages/hub/package.json`（56 行）：`exports` 为对象映射，最后一项是 `"./fanout": "./src/fanout.ts"`；既有 `./accept`、`./contract`、`./runexec`、`./navigation` 等全部保留。
- `scripts/hub/worker.md`（141 行，CRLF）：`<!-- 角色:contract -->` 在第 25 行、`<!-- /角色 -->` 在第 45 行（contract 块），其中已含 T110/T112/T113 令牌（`surface_policy`、`public_surface`、`exact_signature`、`draft/contract-meta.json`、`## Repo navigation`、`omit_plan_nav_ids`、`extra_navigation`、`1-plan`、`EX-1`、`fanout_waivers`、`INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT`、`PRESERVE_MUTATION_SPEC_ANCHORS`、`SCHEMA_META_ONLY_NO_CONSUMER_CHANGE`、`target_path`、`reason`、`AUTO-MUT-` 等）。`tests/test_gate_t112_baseline.py:396-405` 断言 contract 块的 6 个令牌，`tests/test_gate_t113_baseline.py:114-116` 断言 contract 块的 8 个令牌，只做“包含”断言。
- `ts/packages/base/package.json` 导出 `"./pyregex": "./src/pyregex/search.ts"`；`ts/packages/base/src/pyregex/search.ts:152` 为 `export function compilePy(pattern: string, flags = 0): PyPattern`，导出 `FLAG_MULTILINE`（parser.ts:17）与 `PyReError`；`PyPattern.search(text, pos?)` 返回 `PyMatch | null`。调度器对 `output_must_match` 的判定是 `compilePy(pattern, FLAG_MULTILINE).search(text) !== null`（`ts/packages/dispatcher/src/command-runner.ts:194`）。
- `ts/packages/dispatcher/src/command-runner.ts:153` 把日志路径写进结果：`["log", \`${path.basename(outDir)}/${cid}.log\`]`（即 `"01/<id>.log"`）；`check-commands.ts:210` 把结果写到同一目录 `checks.json`；`check-commands.ts:271-276` 的 baseline 目录为 `.agent/runs/<key>/baseline/<pad2(nextNumber)>`。`ts/packages/dispatcher/src/status.ts:71` 导出 `getState`，`:98` 导出 `latestNumbered`（两位以上数字条目取数值最大者）；`command-runner.ts:59` 导出 `nextNumber`、`check-commands.ts:63` 有 `pad2`。编号目录必须按数值比较取最新（`09` 在 `10` 之前）。
- 活跃变异锚点与卫生：`ts/packages/contracts/test/mutation-specs.test.ts` 以 `RETIRED_PRE_CUTOVER_SPECS` 排除退役清单，其余活跃清单逐条核对 `old` 在目标文件（CRLF 规整为 LF）中的出现次数；`ts/packages/contracts/test/source-hygiene.test.ts` 禁止 `ts/packages` 内 BOM、NBSP、控制字符、U+2028/2029、U+FFFD 等不可见字符（TAB 与行尾 CR 除外）。
- 既有合同/接线测试的兼容事实：`ts/packages/hub/test/repo-navigation.test.ts` 与 `public-surface-gate.test.ts` 用 `REAL_DEPS` 调真实 `acceptContract`，其夹具合同只有 `python -m pytest tests/test_gate_t112_baseline.py -q`（无 `output_must_match`）与 `allowed_new_files: pkg/new.ts`（不匹配新增测试文件正则），C3 静态预检对其返回空问题；`contract-fanout-probe.test.ts` 注入 `contractRequirements: async () => []`。
- 工具链与外部事实：规划端 `external_facts` 为 `[]`，站主已预先拍板本片为纯仓内 TypeScript 改造；`bun run typecheck`、`bun test --max-concurrency 4 --timeout 30000 ...` 与 `python -m pytest ... -q` 的调用与输出匹配沿用已验收合同 `t113-contract-fanout-probe-c2` 在同仓库、同 Bun/TypeScript 基线上的写法；合同端本回合无 `bash_exec`，未实跑。
- 基线检查：合同端未运行任何测试；合同检查在基线上的结果由内核在执行之前跑过（基线检查记录），执行端不必动手前先跑一遍整套测试。G01 在基线上应失败（`tests/test_gate_t114_baseline.py` 由门禁端稍后新增，基线还没有该文件）；V01–V05 在基线上应通过（Setup `S01` 先按 `ts/bun.lock` 链接依赖）。

## Scope
- allowed_modified_files:
  - scripts/hub/worker.md
  - ts/packages/hub/package.json
  - ts/packages/hub/src/accept.ts
  - ts/packages/hub/src/contract.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/check-guards.ts
  - ts/packages/hub/test/check-guards-monotonicity.test.ts
- allowed_new_files:
  - ts/packages/hub/src/check-guards.ts
  - ts/packages/hub/test/check-guards-monotonicity.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t114_*.py
  - tests/test_gate_t*.py
  - tests/conftest.py
  - scripts/hub/gate_probe.py
  - scripts/hub/coordinator.md
  - scripts/hub/schemas/**
  - ts/package.json
  - ts/bun.lock
  - ts/mutations/**
  - ts/packages/cli/src/embedded-assets.ts
  - ts/packages/quizs-base/src/build-identity.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/fanout.ts
  - ts/packages/hub/src/navigation.ts
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/surface.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/broker/**
  - ts/packages/dispatcher/**
  - ts/packages/contracts/**
  - ts/tests/**
  - desktop/**
  - dist/**
- dependency_changes: forbidden（`ts/packages/hub/package.json` 在 allowed_modified_files 中，只允许在 `exports` 追加 `"./check-guards": "./src/check-guards.ts"` 一条导出映射，不得改 dependencies/devDependencies、scripts 或其它字段；`ts/package.json` 与 `ts/bun.lock` 不改）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

以下都是已定做法。`## Public surface` 节（内核按 `draft/contract-meta.json` 写入，`surface_policy = FROZEN_PUBLIC_SURFACE`，PS-1..PS-5）冻结的导出名、参数顺序、返回形状与错误消息关键子串必须逐字一致；未列入公开面的内部辅助函数、常量、正则与文件内分层由执行端自由设计。运行时类型约定：`PyDict` 是 `Map<string, PyValue>`，`PyValue` 是 `Map`/数组/字符串/布尔/`number`/`bigint`/`null` 的联合；列表是 JS `Array`；`bigint` 用 `BigInt(...)` 构造。

### B0 红线与兼容性（逐条验收）
- **红线 1（公开面冻结）**：`ts/packages/hub/src/check-guards.ts` 只导出 PS-1 的 `TestRunCounts` 与 PS-2..PS-5 的四个函数，其它辅助一律不 `export`。`ts/packages/hub/package.json#exports` 只追加 `"./check-guards": "./src/check-guards.ts"`（给 `"./fanout": "./src/fanout.ts"` 补逗号并新增该行），既有导出逐字保留。不建 `src/index.ts` 桶文件。
- **红线 2（静态预检只挂在 hub 合同校验）**：静态检查只在 `ts/packages/hub/src/contract.ts:contractRequirements` 返回前追加一次调用；不修改 `@themis/dispatcher` 的 `validateContract`，不改 `contractRequirements` 既有规则、顺序或文案。
- **红线 3（动态核验零子进程、只读落盘）**：`check-guards.ts` 不得 import `node:child_process`，不得调用 `spawn`/`spawnSync`/`exec`/`execSync`/`execFile`/`execFileSync`，不得跑 git、不得发网络请求；`finishExec` 的计数核验只读 `<runDir>/checks/<NN>/checks.json` 与日志文件，绝不向 `freshWorkspace` 增加任何进程、文件或 git 操作。`acceptGatePre` 的基线采集同样只读 `baseline/<NN>/checks.json`、日志与合同 JSON。
- **红线 4（变异锚点纪律）**：`contract.ts`、`accept.ts`、`runexec.ts` 的全部既有活跃变异锚点原文与出现次数逐字不变；`ts/mutations/*.ts.json` 一律不改。只允许新增 import 行、新增语句/新私有辅助函数与新增条件分支，不得重排、改写、缩写、合并或格式化任何既有代码行（尤其是 `exec.set("check_ok", status === "NEEDS_REVIEW" && checkCode === 0 && ...)`、`exec.set("check_tail", tail(checkOut, 20n));`、`dict(pyItem(ts, "oracle")).set("locked", true);`、`let reworkText = reworkSection(...)`、`retrySection(failed, ts, BigInt(pyLenValue(notes)) + 1n)`、`writeText(md, ...)`、`contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)`、`DYNAMIC_SECTION_RE`、`verdictLine` 既有 `+=` 行与 `if (raised.length) verdictLine +=` 行）。
- **红线 5（旧门禁、旧测试与提示词令牌零回归）**：`tests/test_gate_t105/t110/t111/t112/t113_baseline.py` 零改动通过（V05）；`tests/test_gate_t112_baseline.py` 钉死的 `DYNAMIC_SECTION_RE` 与 `contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 原文不动；`scripts/hub/worker.md` 只在 `<!-- 角色:contract -->` 块末尾追加，T110/T112/T113 全部既有令牌逐字保留，其它角色块不动；不改既有 `ts/packages/hub/test/*.test.ts` 用例与断言。
- **红线 6（源码卫生与既有测试纪律）**：`ts/packages` 内不出现不可见字符（`source-hygiene.test.ts`）；解析 ANSI 时用转义写法，源码里不得出现实际 ESC 字符。不修改、删除、跳过或放宽任何既有断言，不把业务逻辑复制进测试，不为过测试写硬编码特判。

### B1 新模块 `ts/packages/hub/src/check-guards.ts` 与包导出
- 模块只导出 PS-1..PS-5：
  - PS-1 `export interface TestRunCounts { readonly runner: "pytest" | "bun" | "vitest" | "node", readonly passed: number, readonly failed: number, readonly skipped: number, readonly zeroCollected: boolean }`（运行时字段与类型一致；`passed/failed/skipped` 是非负整数 `number`）。
  - PS-2 `export function staticCheckCommandProblems(contractJson: PyValue): string[]`
  - PS-3 `export function parseTestRunnerCounts(argv: readonly string[], logText: string): TestRunCounts | null`
  - PS-4 `export function collectBaselinePassCounts(contractJson: PyValue, baselineChecksJsonPath: string): PyDict`
  - PS-5 `export function verifyFreshCheckTestCounts(runDir: string, contractJson: PyValue, baselineCounts: PyValue): string[]`
- 只使用 `node:fs`、`node:path`、`@themis/base/pyregex`（`compilePy`、`FLAG_MULTILINE`）与 `@themis/base/pyjson` 的类型/`loads`（或等价最小 JSON 读取）；不产生任何副作用（不写文件、不改全局状态）。
- `ts/packages/hub/package.json` 的 `exports` 追加 `"./check-guards": "./src/check-guards.ts"`，其余键与值不变。

### B2 `staticCheckCommandProblems(contractJson)` 静态防呆预检
- **B2.0 输入与遍历**：`contractJson` 不是 `Map` 时返回 `[]`。命令按「`setup` 数组顺序，再 `checks` 数组顺序」遍历 `setup`、`checks`（非数组按空处理）；单条命令不是 Map 时跳过；第 `i` 条的检查 id 取 `id` 为非空字符串的值，否则 `setup[i]` / `checks[i]`（`i` 从 0 起）。`argv` 只取数组里的字符串项；`cwd` 只在是非空字符串时参与。所有规则对 `setup` 与 `checks` 同样生效；错误文本中的 `<id>` 用上述 id。
- **B2.1 宿主机路径与环境变量展开**：对每条命令的每个 `argv` 字符串项与 `cwd`（按此顺序）：
  - 命中宿主机路径正则 `/[A-Za-z]:\\Users\\|(?:^|[\s"'=])\/(?:Users|home)\/[A-Za-z0-9_.-]+/u` 或环境变量正则 `/\$(?:HOME|USERPROFILE)\b|%(?:USERPROFILE|APPDATA|LOCALAPPDATA)%/iu` 时，该命令加一条问题，逐字为：`` `检查 ${id} 的命令含硬编码宿主机路径或环境变量展开（${token}）：请改用相对路径或由调度器设置的环境变量` ``，其中 `token` 是首个命中的整段文本（`token` 取该字符串中命中的子串 `match[0]`）。同一条命令该类问题最多一条。
- **B2.2 Windows 保留设备名**：对每条命令的每个 `argv` 字符串项与 `cwd`（按此顺序），先从文本中删除所有 `/dev/null`（不区分大小写）片段，再用 `/(?:^|[\\/]|>[>\\s]*)(?:nul|con|aux|prn|com[1-9]|lpt[1-9])(?:\.[A-Za-z0-9]+)?(?:$|[\\/\s"'])/iu` 匹配；命中时该命令加一条问题，逐字为：`` `检查 ${id} 的命令含 Windows 保留设备名（${token}）：请改用 /dev/null 或正常路径名` ``，`token` 为首个命中的子串 `match[0]` 去掉首尾空白后的文本。同一条命令该类问题最多一条。必须放行 `/dev/null`、`console.test.ts`、`null`、`config`、`tsconfig.json`、`com10`、`lpt10` 等正常标识符；`nul`、`aux`、`com1`、`lpt9`、`nul.txt`、`data/nul`、`C:\tmp\con` 必须命中。
- **B2.3 测试运行器识别**：`runnerOf(argv)`（B3 复用同一判定）返回 `"pytest" | "vitest" | "bun" | "node" | null`：任一 `argv` token 的 basename（按 `/` 与 `\` 切分、去 `.exe`/`.cmd`/`.bat`、小写比较）为 `pytest` → `"pytest"`；否则任一 token 的 basename 为 `vitest` → `"vitest"`；否则第一个 token 的 basename 为 `bun` 且任一后续 token 精确等于 `test` → `"bun"`；否则第一个 token 的 basename 为 `node` 且任一 token 精确等于 `--test` → `"node"`；都不满足 → `null`。`bun run typecheck`、`tsc --noEmit` 等不是测试运行器。
- **B2.4 `output_must_match` 非法正则与空跑反向语料**：仅对 `runnerOf(argv) !== null` 的命令执行。取该命令的 `output_must_match`：只有它是数组且至少含一个字符串时才处理（非字符串项忽略）。对每个字符串 pattern，用 `compilePy(pattern, FLAG_MULTILINE)` 编译：
  - 编译抛错（如 `(`、`[` 等）→ 加一条问题，逐字为：`` `检查 ${id} 的 output_must_match 正则无法编译：${pattern}（${错误文本}）` ``（错误文本取 `error instanceof Error ? error.message : String(error)`，含 `PyReError` 时用其 message）；`staticCheckCommandProblems` 不得把异常抛给调用方。只要该命令有任一 pattern 编译失败，就跳过该命令的空跑语料试探（仍继续执行后面的规则）。
  - 全部 pattern 编译成功时，对四条空跑反向语料按顺序逐条试跑（语料逐字为：`"0 pass\n0 fail\nRan 0 tests"`、`"collected 0 items\n=== no tests ran in 0.01s ==="`、`"No test files found, exiting with code 0"`、`"ℹ tests 0\nℹ pass 0\nℹ fail 0"`）：若某条语料能让**全部** pattern 各自 `compilePy(pattern, FLAG_MULTILINE).search(corpus) !== null`，则加一条问题，逐字为：`` `检查 ${id} 的 output_must_match 过于宽泛（在‘0 用例通过’的空跑输出上也能匹配成功），请要求匹配至少 1 条通过用例（如 [1-9]\d* pass 或 \d+ passed）` ``，取第一条命中的语料后停止；每条命令最多一条该类问题。`[1-9]\d* passed`、`[1-9]\d* pass` 与 `(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)` 必须通过；单独的 `0 fail`、`\d+ pass`、`(?s).*` 等必须在某条语料上全匹配而被拦下。
- **B2.5 新增测试文件防孤儿**：仅当 `contractJson.scope` 是 Map 且 `allowed_new_files` 是数组时执行。按 `allowed_new_files` 顺序，对每个字符串条目 `file`：若不含任何通配符（`*`、`?`、`[`、`]`）且匹配 `^tests/test_[A-Za-z0-9_]+\.py$` 或 `^ts/.+\.(?:test|spec)\.[cm]?tsx?$`，则必须至少被一条 `required !== false`（缺省为 true；仅显式 `false` 不算必要）的 `checks` 项覆盖：
  - 覆盖判定（按 `checks` 顺序，任一命中即覆盖；非 Map 或 `argv` 非数组的检查跳过）：
    1. 归一化 `cwd`：反斜杠转 `/`、去掉前导 `./`、posix 规范化、去尾 `/`；空串或 `.` 归一为仓库根 `""`；若 `cwd` 是绝对路径（`/` 开头或 `^[A-Za-z]:`）或规范化后以 `..` 开头，则该检查不覆盖任何仓库内测试文件。
    2. 若 `argv[0]` 的 basename（小写、去 `.exe`）为 `bun` 且 `argv[1]` 为 `run` 且 `argv[2]` 属于 `test`、`test:unit`、`test:packages` → 覆盖 `cwd` 归一化后的目录树（`cwd` 为仓库根时覆盖全仓）。
    3. 否则提取位置参数：从 `argv` 去掉第 1 个 token（程序名），从左到右扫描其余 token：以 `-` 开头的 token 若属于带值选项集合 `-k`、`-t`、`-m`、`-c`、`--timeout`、`--max-concurrency`、`--maxWorkers`、`--minWorkers`、`--bail`、`--rerun-each`、`--seed`、`--root`、`--config`、`--dir` 且下一个 token 存在，则连同下一个 token 一起跳过（`--opt=value` 连写只跳过自身），其余 `-` 开头的只跳过自身；运行器/子命令关键字不计为位置参数（`-m` 后的 `pytest` 已随 `-m` 跳过；`bun` 后的 `test`/`run`/`x`；`bun run`/`bun x`/`bunx`/`npx` 后的 `vitest`；`vitest` 后的 `run`/`watch`）；其余字符串 token 为位置参数。选项取值（如 `4`、`30000`）绝不能当作路径。
    4. 若该检查是测试运行器（`runnerOf` 非 null）且提取出的位置参数为空 → 覆盖 `cwd` 归一化后的目录树（裸 `python -m pytest -q`、`bun test --max-concurrency 4 --timeout 30000` 均按此覆盖）。
    5. 每个位置参数 `token`：截掉第一个 `::` 及其后（Pytest nodeid）；反斜杠转 `/`；若以 `/` 开头或 `^[A-Za-z]:` 开头则忽略；与归一化 `cwd` 拼成仓库相对路径后做 posix 规范化（`cwd` 为仓库根时直接规范化 `token`）；若结果以 `..` 开头则忽略；记结果仓库相对路径为 `P`（`""` 表示仓库根）。
    6. 覆盖条件：`P === ""`（全仓）或 `P === file` 或 `file.startsWith(P + "/")`（目录前缀；必须按 `/` 边界，`foo.test.ts.bak` 不算被 `foo.test.ts` 覆盖）。
  - 未被任何必要检查覆盖时加一条问题，逐字为：`` `新增测试文件 ${file} 没有被任何必要（required !== false）的 Validation command 覆盖：请把它或父测试目录写进至少一条必要检查命令，或让必要的测试运行器命令不传路径以覆盖其 cwd 目录树` ``；每个文件最多一条，按 `allowed_new_files` 顺序。
- **B2.6 问题顺序与健壮性**：`staticCheckCommandProblems` 依次输出：`setup` 逐条（每条：B2.1 → B2.2 → B2.4 编译错误按 pattern 顺序 → B2.4 语料最多一条）→ `checks` 逐条（同样次序）→ B2.5 孤儿文件（按 `allowed_new_files` 顺序）。任何字段缺失、类型不符或非预期形状都按下述规则跳过，函数不得抛异常、不得有副作用，重复调用结果一致。

### B3 `parseTestRunnerCounts(argv, logText)` 四框架日志计数解析
- `argv` 经 B2.3 的 `runnerOf` 判定；`null` → 返回 `null`。解析前先从 `logText` 剥离 ANSI 转义序列（ESC `[` 参数 `m` 等色码），再判断；`logText` 为空或纯空白 → `null`。无法识别摘要的非空日志 → `null`（不得把“识别不了”当成通过或空跑）。识别为空跑时返回 `{ runner, passed: 0, failed: 0, skipped: 0, zeroCollected: true }`。
- **pytest**（`runner` 为 `"pytest"`）：
  - 日志任何位置匹配 `/collected 0 items|no tests ran/iu` → 空跑（`zeroCollected: true`）。
  - 否则从日志末尾向上找第一条摘要行：该行去首尾空白、去掉首尾的 `=` 与空白后，只由数字、空格、逗号与 `passed`/`failed`/`skipped`/`error`/`errors`/`xfailed`/`xpassed`/`deselected`/`warning`/`warnings`/`rerun` 以及结尾的 `in <数字>s` 组成；同时支持默认 `=== 7 passed, 1 skipped in 0.12s ===` 与 `-q` 的 `3 failed, 5 passed, 1 skipped in 5.41s`。从该行提取 `(\d+)\s+passed`、`(\d+)\s+failed`、`(\d+)\s+skipped`（缺省 0）返回 `{ runner: "pytest", passed, failed, skipped, zeroCollected: false }`；找不到摘要行 → `null`。
- **bun**（`runner` 为 `"bun"`）：
  - 日志任一行匹配 `^\s*0 test files\b`（不区分大小写）或含 `Ran 0 tests` / `matched 0 tests`（不区分大小写）→ 空跑（`zeroCollected: true`）。
  - 否则扫描所有行：行内匹配 `/^\s*(\d+)\s+pass\b/u`、`/^\s*(\d+)\s+fail\b/u`、`/^\s*(\d+)\s+(?:skip|todo)\b/u`，每类取最后一次出现的数字（`skipped` = 最后一次 `skip` + 最后一次 `todo`，缺省 0）；至少命中 `pass`、`fail`、`skip`、`todo` 中一类才返回 `{ runner: "bun", passed, failed, skipped, zeroCollected: false }`，否则 `null`。
- **vitest**（`runner` 为 `"vitest"`）：
  - 日志匹配 `/No test files found/iu` → 空跑（`zeroCollected: true`）。
  - 否则取最后一条匹配 `/^\s*Tests\s+(.+)$/u` 的行，从该行提取 `(\d+)\s+passed`、`(\d+)\s+failed`、`(\d+)\s+skipped`（缺省 0）；该行至少含这三个关键字之一才返回 `{ runner: "vitest", passed, failed, skipped, zeroCollected: false }`，否则 `null`（覆盖 `Tests  7 passed (7)`、`Tests  1 failed | 6 passed (7)`、`Tests  1 failed | 5 passed | 1 skipped (7)` 等形态）。
- **node**（`runner` 为 `"node"`）：
  - 日志任一行匹配 `/^\s*(?:ℹ|#)\s*tests\s+0\b/u` → 空跑（`zeroCollected: true`）。
  - 否则扫描所有行匹配 `/^\s*(?:ℹ|#)\s*(pass|fail|skipped)\s+(\d+)\b/u`（同时兼容 `node:test` 默认 spec 报告的 `ℹ pass N` 与 TAP 的 `# pass N`），每类取最后一次出现；至少出现过 `pass` 或 `fail` 才返回 `{ runner: "node", passed: pass ?? 0, failed: fail ?? 0, skipped: skipped ?? 0, zeroCollected: false }`，否则 `null`。

### B4 `collectBaselinePassCounts(contractJson, baselineChecksJsonPath)` 基线计数采集
- 返回 `PyDict`（`Map<string, PyValue>`），每个条目是 `[checkId, Map([['passed', BigInt(...)], ['skipped', BigInt(...)]])]`；无可用条目时返回空 `Map`（`size === 0`）。函数不抛异常：`contractJson` 不是 Map、`baselineChecksJsonPath` 不存在/不可读/不是合法 JSON/顶层不是 Map/`results` 不是数组时一律返回空 `Map`。
- 遍历 `contractJson.checks`（数组；非数组按空）的每个 Map 条目：`id` 为非空字符串且 `expect_on_base === 'pass'` 才处理。在 `baselineChecksJsonPath` 的 `results` 数组里找第一个 `id === checkId` 的 Map 结果；找不到或该结果既不是 `status === 'passed'` 也不是 `passed === true` 时跳过。
- **日志定位（双路径兼容，两条路径都按“祖父目录优先、同级目录回退”）**：`logRel` = 结果项 `log` 为非空字符串时取它，否则 `${checkId}.log`；候选路径 A = `join(dirname(dirname(baselineChecksJsonPath)), logRel)`，候选路径 B = `join(dirname(baselineChecksJsonPath), logRel)`。取第一个 `existsSync` 且为普通文件的候选；两者都不存在则跳过（兼容不落盘日志的历史 mock 夹具）。读取日志文本，`trim()` 为空则跳过。
  - 真实调度器记录 `log` 形如 `01/R01.log`，命中候选 A（`baseline/01/R01.log`）；单测手写夹具可能写 `R01.log`，命中候选 B（`baseline/01/R01.log`）。
- `argv` 优先取结果项的 `argv`（数组且元素为字符串），否则取合同检查项的 `argv`；调用 `parseTestRunnerCounts(argv, logText)`，返回 `null` 则跳过。成功时 `countsMap.set(checkId, new Map([['passed', BigInt(counts.passed)], ['skipped', BigInt(counts.skipped)]]))`（即使 `passed` 为 0 也按 bigint 存储）。
- 结果键顺序按合同 `checks` 顺序；同一 `id` 重复时后写覆盖先写。

### B5 `verifyFreshCheckTestCounts(runDir, contractJson, baselineCounts)` 动态空跑与单调性核验
- 定位最新检查轮次：枚举 `<runDir>/checks` 下的直接子目录，只取目录名匹配 `^[0-9]{2,}$` 的目录，按 `BigInt(目录名)` 数值取最大者（`10` 必须新于 `09`；并列取先枚举到的）；`<runDir>/checks` 不存在、没有匹配目录、或最新目录下 `checks.json` 不存在/不可读/不是合法 JSON/顶层不是 Map 时返回 `[]`（不回退到更旧轮次）。
- `contractJson` 不是 Map → `[]`；`checks.json` 的 `results` 不是数组 → `[]`。
- 按合同 `checks` 顺序遍历每个 Map 检查项：`id` 为非空字符串且 `required !== false` 才处理；在 `results` 里找第一个 `id` 相同的 Map 结果项，找不到则跳过。
  - `argv` 优先取结果项 `argv`（数组且元素为字符串），否则取合同检查项 `argv`；都没有则跳过。
  - **日志定位**：与 B4 相同的双路径（`logRel` 取结果项 `log` 或 `${id}.log`；候选 A = `join(dirname(dirname(checksJsonPath)), logRel)` 优先，候选 B = `join(dirname(checksJsonPath), logRel)` 回退）；`!existsSync` 或不是普通文件、或内容 `trim()` 为空 → `continue` 安全跳过（历史 mock `runPd` 夹具零误伤）。
  - `counts = parseTestRunnerCounts(argv, logText)`；为 `null`（非测试运行器或无法识别摘要）→ `continue`。
  - **规则 A（L1 与 L2 通用防空跑硬锁）**：`counts.zeroCollected === true || counts.passed <= 0` 时加入问题，逐字为：`` `检查 ${id} 虽然退出码为 0，但实际通过用例数为 0（空跑假绿）：请核对测试过滤参数或测试文件路径` ``。
  - **规则 B（L2 基线计数单调性硬锁）**：当 `baselineCounts instanceof Map`、`baselineCounts.has(id)`、且该合同检查项 `expect_on_base === 'pass'` 时：取 `base = baselineCounts.get(id)`，要求它是 Map 且 `passed`/`skipped` 可转为 bigint（`bigint`、整数 `number` 或整数字符串；否则跳过规则 B）；若 `BigInt(counts.passed) < basePassed || BigInt(counts.skipped) > baseSkipped`，加入问题，逐字为：`` `回归检查 ${id} 用例计数退化：基线 passed=${basePassed}, skipped=${baseSkipped}，当前候选 passed=${counts.passed}, skipped=${counts.skipped}（严禁静默删减既有测试或新增 skip）` ``。
- 每个检查项按「规则 A 后规则 B」的顺序追加；返回全部问题的 `string[]`（没有问题返回 `[]`）。同一检查同时触发 A、B 时两条都保留。计数高于基线（如基线 `42`、当前 `45`、`skipped` 不增）必须放行。

### B6 三处接线（只增行、不改既有行）
- **B6.1 `ts/packages/hub/src/contract.ts`**：在文件顶部既有 import 之后新增 `import { staticCheckCommandProblems } from './check-guards.ts';`；在 `contractRequirements` 末尾既有 `return problems;` 之前新增 `problems.push(...staticCheckCommandProblems(data));`。不改变任何既有 import、判断、文案或顺序。
- **B6.2 `ts/packages/hub/src/accept.ts`**：新增 import（`contractPaths` 已在 `./contract.ts` 的 import 列表，按需补 `loads`/`readText`/`existsSync`/`readdirSync` 等已有可用导入或 `node:fs` 读取，不新增依赖）；在 `acceptGatePre` 中 `dict(pyItem(ts, 'oracle')).set('locked', true);` 这一行之后、最终 `return []` 之前（必须在所有可能返回问题的校验之后，且不得改变 `rollbackAfterCommit` 回滚语义；推荐紧跟 `locked` 行并在 `dict(pyItem(ts, 'contract')).set('sha256', ...)` 之前）新增基线计数采集：
  - 先读生效合同 JSON：`contractPaths(hub, ts)[1]`；文件不存在/读失败/JSON 解析失败/顶层不是 Map 时跳过（不抛异常、不返回问题）。
  - `baselineRoot = purePathStr(hub.repo, '.agent', 'runs', taskId, 'baseline')`，其中 `taskId` 为合同 JSON 的 `task_id`（非空字符串时优先，与调度器 `cmdBaseline` 写出的 `repo.runsDir/<task_id>/baseline` 完全一致），否则回退 `pyStrValue(pyItem(ts, 'contract_task'))`；若目录不存在或无匹配目录则什么都不写。
  - 按 B5 同规则（直接子目录名匹配 `^[0-9]{2,}$`、`BigInt` 数值最大、并列取先枚举到的）取最新目录；其 `checks.json` 不存在则跳过。
  - `counts = collectBaselinePassCounts(contractJson, checksJsonPath)`；仅当 `counts.size > 0` 时 `dict(pyItem(ts, 'oracle')).set('baseline_test_counts', counts)`；为空时不设该键（旧夹具与无回归测试的合同零变化）。
  - L1 与 L2 都执行采集；基线失败、deferred、正例失败等提前返回的路径不得写入该键。
- **B6.3 `ts/packages/hub/src/runexec.ts`**：新增 `import { verifyFreshCheckTestCounts } from './check-guards.ts';`；`contractPaths` 顶部已 import。
  - **`finishExec`**：保持既有行原文不变（仅在其后新增行）。在 `exec.set('check_tail', tail(checkOut, 20n));` 之后、`ts.set('exec', exec)` 之前新增：
    - 声明 `let countProblems: string[] = [];`；
    - 仅当 `checkCode === 0` 时：读取合同 JSON，先试 `<runDir>/contract.json`（存在、可读、解析为 Map 则用），否则回退 `contractPaths(hub, ts)[1]`（同上）；两者都没有或都解析失败时用空 `Map`；读 `const baselineCounts = pyGet(or(pyGet(ts, 'oracle'), new Map()), 'baseline_test_counts');`；调用 `countProblems = verifyFreshCheckTestCounts(runDir, contractJson, baselineCounts);`。`checkCode !== 0` 时不调用、`countProblems` 保持空数组。
    - `countProblems.length > 0` 时：`exec.set('check_ok', false);`、`exec.set('count_monotonicity_problems', countProblems);`，并在既有 `check_tail` 文本之后追加 `用例计数核验失败：` 加 `countProblems.join('；')`（既有文本非空时以一个 LF 分隔，为空时直接写），再 `exec.set('check_tail', ...)`。
  - **`verdictLine`**：在既有 `let verdictLine = ...;` 行之后新增一行 `if (countProblems.length > 0) verdictLine += ` + 反引号包裹的模板字符串（内容为 `；用例计数核验失败：${countProblems.join('；')}`）（不改任何既有 `verdictLine +=` 行）；由于交付信 `fields` 的 `验证` 取 `verdictLine`，问题文本（含检查 ID 与 `基线 passed=..., skipped=...，当前候选 passed=..., skipped=...`）必须出现在交付信的 `验证` 字段。
  - 既有 `ts.set('exec', exec)`、`hub.appendEvent('exec.finished', ...)` 与所有错误/门禁异议分支保持不变；`exec.check_ok = false` 使 `6-gate-post` 条件不满足（既有 `taskstate.ts:191` 行为），硬拦截进入战后门禁。
  - **下一轮 `## Rework` / `## Retry` 可见**：在 `startRework` 中既有 `writeText(md, ...)` 之前，若 `ts.exec` 是 Map 且 `ts.exec.count_monotonicity_problems` 是非空字符串数组，则向 `reworkText` 追加：先一个空行，再标题行 `### 用例计数核验失败（内核）`，再一个空行，随后每项一行 `- <问题原文>`（行间以 LF 连接）；在 `startRetry` 中既有 `writeText(md, ...)` 之前对 `retryText` 做同样追加。没有该键或数组为空时不得改变既有 `reworkText`/`retryText`。该逻辑可抽为不导出的私有辅助函数，但不得导出新符号。

### B7 `scripts/hub/worker.md` contract 角色块
- 只在 `<!-- 角色:contract -->` 与 `<!-- /角色 -->` 之间的块内、C2 那条列表项之后追加一条提醒；不得改写、删除或重排该块任何既有行，不得改动 planner/audit/gate 等其它角色块。
- 追加内容必须包含令牌：`Validation commands`、`output_must_match`、`[1-9]\d* pass`、`[1-9]\d* passed`、`0 用例空跑`、`check-guards`、`baseline_test_counts`、`count_monotonicity_problems`、`skip`；语义为：C3 的 `check-guards` 静态预检会用四条空跑反向语料试探测试运行器检查项的 `output_must_match`，合同端必须要求匹配至少 1 条通过用例（`[1-9]\d* pass` / `[1-9]\d* passed`），否则在“0 用例空跑”输出上也能匹配的宽泛正则会退回；`baseline → check --fresh` 会按 `baseline_test_counts` 做测试计数单调性核验，在 `count_monotonicity_problems` 中拦截空跑、删测或新增 `skip`。
- T110/T112/T113 既有令牌逐字保留（见 Repository facts）；`tests/test_gate_t112_baseline.py` 与 `tests/test_gate_t113_baseline.py` 的包含断言必须继续通过。

### B8 新增测试 `ts/packages/hub/test/check-guards-monotonicity.test.ts`
测试必须调用真实实现（`../src/check-guards.ts`、`../src/contract.ts` 的 `contractRequirements`、`../src/accept.ts` 的 `acceptGatePre`、`../src/runexec.ts` 的 `finishExec`/`startRework`/`startRetry`/`REAL_EXEC_DEPS`、`../src/mailbox.ts` 的 `Hub`），使用 `mkdtempSync` 临时目录并在 `finally`/`afterEach` 清理；最少覆盖：
- **静态预检（单元 + 真实 `contractRequirements`）**：`nul`、`aux`、`com1`、`lpt9`、`nul.txt`、`data/nul` 被拦；`/dev/null`、`console.test.ts`、`null`、`config`、`tsconfig.json` 放行；`C:\Users\alice`、`/home/bob`、`$HOME`、`%USERPROFILE%`、`%APPDATA%` 被拦；`output_must_match` 为 `0 fail`、`\d+ pass`、`(?s).*` 时被四条反向语料至少一条全匹配拦下，`[1-9]\d* pass`、`[1-9]\d* passed`、`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)` 放行；非法正则 `(` 与 `[` 返回包含检查 id、原文与 `无法编译` 的静态问题而不是抛异常；孤儿新增测试 `ts/packages/hub/test/orphan.test.ts` 未覆盖时被拦，经 `cwd: 'ts'` 的 `bun test --max-concurrency 4 --timeout 30000 packages/hub/test` 覆盖后放行；`--max-concurrency`/`--timeout` 的取值 `4`/`30000` 不被当路径；Pytest nodeid `tests/test_guard_x.py::test_a` 剥 `::` 后覆盖 `tests/test_guard_x.py`；`required: false` 的检查不构成覆盖；裸 `bun test --max-concurrency 4` 与 `bun run test` 覆盖其 `cwd` 目录树；`contractJson` 非 Map 返回 `[]`；上述至少一例经真实 `contractRequirements(hub, ts)`（在临时 Hub 仓写 `.agent/plans/<key>.md` 与 `.json`）验证返回问题，正常合同返回 `[]`。
- **日志计数解析（`parseTestRunnerCounts`）**：pytest 默认摘要与 `-q` 摘要、pytest `collected 0 items`/`no tests ran` 空跑；bun 的 `pass`/`fail`/`skip`/`todo` 汇总与 `0 test files`/`Ran 0 tests`/`matched 0 tests` 空跑；vitest 的 `Tests  N passed`、`Tests  1 failed | 6 passed`、含 `skipped` 形态与 `No test files found` 空跑；node 的 `ℹ pass/fail/skipped` 与 TAP `# pass/# fail/# skipped` 及 `# tests 0`/`ℹ tests 0` 空跑；带 ANSI 色码的摘要仍能解析；非测试运行器（`bun run typecheck`、`tsc --noEmit`）返回 `null`；无法识别摘要的非空日志与空白日志返回 `null`。
- **`collectBaselinePassCounts` 与双日志路径**：`checks.json` 不存在返回空 `Map`；`log: '01/R01.log'` 命中祖父目录、`log: 'R01.log'` 命中同级目录；日志缺失或为空的条目跳过；`status: 'failed'` 或 `expect_on_base !== 'pass'` 的检查跳过；返回值为 `Map` 且 `passed`/`skipped` 为 `typeof === 'bigint'`。
- **`verifyFreshCheckTestCounts`**：`<runDir>/checks` 不存在或 `checks.json` 不存在返回 `[]`；没有 `<id>.log` 的 mock 结果项跳过返回 `[]`；`0 pass`、`collected 0 items`、`No test files found` 触发规则 A 且含检查 id；L2 基线 `42/0` 对候选 `41/0` 与 `42/1` 分别触发规则 B 且消息含 `基线 passed=42, skipped=0，当前候选 passed=41, skipped=0` 与 `skipped=1`；`45/0` 返回 `[]`；`checks/09` 与 `checks/10` 并存时选 `10`；非测试运行器检查跳过。
- **`acceptGatePre` 接线**：用真实 `acceptGatePre` 与 mock `runPd`（参考 `ts/packages/hub/test/gate-pre-sentinel.test.ts` 的最小夹具）在临时 git 仓上让 baseline 通过：合同 JSON 含 `expect_on_base: 'pass'` 的 pytest 测试项、`baseline/01/checks.json` 与 `01/R01.log` 正常时，`ts.oracle.baseline_test_counts` 为 Map 且该 id 的 `passed`/`skipped` 为 bigint；日志缺失或合同无 `expect_on_base === 'pass'` 项或合同 JSON 不可解析时不设 `baseline_test_counts` 键；既有 oracle 字段与回滚行为不变。
- **`finishExec` 接线**：真实 `finishExec`，`state.json` 为 `NEEDS_REVIEW`、`scope.json` 无违规、mock `runPd` 使 checkCode 为 0，`runDir/contract.json` 或 `.agent/plans/<key>.json` 带检查项、`checks/01/checks.json` 加日志就位：L1（无 `baseline_test_counts`）空跑时 `exec.check_ok === false`、`exec.count_monotonicity_problems` 含规则 A 消息、`fields.get('验证')` 与 `exec.check_tail` 都含该消息；L2 基线 `42/0` 变 `41/0` 与 `42/1` 时 `check_ok === false` 且规则 B 原文出现在 `count_monotonicity_problems`、`验证`、`check_tail`；`45/0` 时 `check_ok === true` 且 `exec.has('count_monotonicity_problems') === false`；日志缺失或合同 JSON 缺失的历史 mock 夹具 `check_ok === true` 且无问题键；`checkCode !== 0` 时不写 `count_monotonicity_problems`。
- **Rework/Retry 可见**：在一次产出 `count_monotonicity_problems` 的 `finishExec` 后，分别真实调用 `startRetry` 与 `startRework`（`why: 'failed'`，临时 git 仓，mock `runPd` 按既有夹具返回 `commit=<sha>` 等、`revalidateContract` 返回 `[]`），断言写出的下一版合同 Markdown 含 `### 用例计数核验失败（内核）` 与问题原文（检查 ID 与基线/当前计数）；没有 `count_monotonicity_problems` 时不出现该标题。
- **公开面/导出/提示词/无子进程**：`package.json#exports['./check-guards'] === './src/check-guards.ts'` 且 `./fanout`、`./navigation` 既有导出保留；`worker.md` contract 块含 B7 新令牌并保留 T110/T112/T113 令牌；`check-guards.ts` 源码不含 `child_process`、`spawn`、`exec(`/`execSync` 等子进程调用；不修改任何既有测试文件。

## Steps
1. 只读预检：逐项核对 Repository facts 中的文件、符号、行与行为（`contract.ts` 的 `contractRequirements` 与导出、`accept.ts` 的 `acceptGatePre` 与 `locked` 行、`runexec.ts` 的 `finishExec`/`verdictLine`/`startRework`/`startRetry`、`package.json#exports`、`worker.md` 的 contract 块与既有令牌、`pyregex` 的 `compilePy` 与 `FLAG_MULTILINE`、`mutation-specs.test.ts` 与既有夹具、内核生成的 `AUTO-MUT-*` 导航）；发现不符立即停止并在报告里写清文件与行号。
2. 新建 `ts/packages/hub/src/check-guards.ts`，按 PS-1..PS-5 与 B1–B5 实现类型、运行器识别、静态预检、四框架日志解析、基线计数采集与 fresh 核验（不导出任何其它符号、不起子进程）；在 `ts/packages/hub/package.json` 的 `exports` 追加 `'./check-guards': './src/check-guards.ts'`。
3. 按 B6 接线 `contract.ts`（import 加返回前调用）、`accept.ts`（`locked` 后按数值最新 baseline 采集并写入 `oracle.baseline_test_counts`）、`runexec.ts`（`finishExec` 计数核验与 `check_ok`/`count_monotonicity_problems`/`check_tail`/`verdictLine`，`startRework`/`startRetry` 追加失败节）；逐字保护三文件既有活跃变异锚点。
4. 按 B7 在 `scripts/hub/worker.md` 的 `<!-- 角色:contract -->` 块末尾追加 C3 提醒，逐字保留 T110/T112/T113 令牌与其它角色块。
5. 按 B8 新增 `ts/packages/hub/test/check-guards-monotonicity.test.ts` 并覆盖全部要求面（真实调用、正反例、双日志路径、四框架、L1/L2、41/42、42/1、45/0、无日志 mock、latest numeric、非法正则不抛、Rework/Retry 可见、导出/提示词/无子进程）。
6. 运行 Validation commands（G01、V01–V05），记录命令、退出码与输出摘要；核对 `git status`/`git diff` 只在 Scope，且无依赖/锁文件/`ts/mutations/**`/旧门禁/既有测试/`dist/` 变动、无不可见字符与未跟踪临时文件、三处接线文件既有锚点未扰动（V04 的 `mutation-specs.test.ts` 全绿）。
7. 写执行报告与 state：逐项说明 D01–D07 的证据；没有内容的字段写空数组或“无”；遇到合同未定义且必须由站主或协调人拍板的行为，停止并在报告与信件中写明。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t114_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要，基线应通过）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要，基线应通过）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V03（必要，基线应通过）：`bun test --max-concurrency 4 --timeout 30000 packages/dispatcher/test` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V04（必要，基线应通过）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V05（必要，基线应通过）：`python -m pytest tests/test_gate_t105_baseline.py tests/test_gate_t110_baseline.py tests/test_gate_t111_baseline.py tests/test_gate_t112_baseline.py tests/test_gate_t113_baseline.py -q` · cwd：仓库根 · 超时：1200s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`

## Definition of done
- D01：`staticCheckCommandProblems` 按 B2 完成静态防呆预检：宿主机路径与环境变量（`C:\Users\`、`/Users/`、`/home/`、`$HOME`、`%USERPROFILE%`、`%APPDATA%`、`%LOCALAPPDATA%`）、Windows 保留设备名（放行 `/dev/null`、`console.test.ts`、`null`、`config`、`tsconfig.json`、`com10`、`lpt10`）、非法 `output_must_match` 正则返回静态问题而不抛异常、四条空跑反向语料全匹配拦截、新增测试文件防孤儿（cwd 归一化、`::nodeid` 剥离、带值选项跳值、裸运行器与 `bun run test`/`test:unit`/`test:packages` 按 cwd 树覆盖、仅 `required: false` 不覆盖）；经真实 `contractRequirements` 接线生效且对既有合同夹具零误报；证据：G01、V02；目的：把“0 用例空跑假绿”、宿主路径/设备名误写与孤儿测试在合同收下之前就退回。
- D02：`parseTestRunnerCounts` 按 B3 解析 pytest（默认与 `-q`）、bun、vitest、node spec/TAP 四框架摘要并识别各自空跑标记，ANSI 剥离，非测试运行器与无法识别摘要的非空日志返回 `null`；证据：G01、V02；目的：动态核验只信真实落盘摘要，不把识别不了当通过或空跑。
- D03：`collectBaselinePassCounts` 与 `acceptGatePre` 接线：baseline 通过并写入 `locked` 后按数值选最新 `.agent/runs/<contract_task>/baseline/<NN>/checks.json`，仅采集 `expect_on_base === 'pass'` 且状态通过、日志真实存在非空的测试项，`passed`/`skipped` 为 bigint 的嵌套 Map，双日志路径（`01/R01.log` 祖父目录优先、`R01.log` 同级回退），缺文件/空日志/坏合同安全跳过，`counts.size > 0` 才写 `ts.oracle.baseline_test_counts`，不改既有回滚与 oracle 行为；证据：G01、V02；目的：把基线可比较的通过/跳过计数锁进 oracle，给 L2 单调性提供真实基线。
- D04：`verifyFreshCheckTestCounts` 与 `finishExec` 接线：仅 `checkCode === 0` 时读最新 `checks/<NN>/checks.json` 与日志（零新增子进程），L1 对空跑（`zeroCollected || passed <= 0`）硬锁、L2 对 `expect_on_base === 'pass'` 的基线计数要求 `passed` 不降且 `skipped` 不升；发现问题时 `exec.check_ok = false`、写 `exec.count_monotonicity_problems`、`exec.check_tail` 与交付信 `验证` 都带精确问题文本（含检查 ID 与基线/当前计数），`41/42` 与 `42/1` 被拦、`45/0` 放行、无 `<id>.log` 或合同 JSON 缺失的历史 mock 夹具安全放行；`startRework`/`startRetry` 写出的下一版合同含 `### 用例计数核验失败（内核）` 与问题原文；证据：G01、V02；目的：无额外进程即可在 fresh 检查后拦截空跑、删测与新增 skip，并让下一轮执行端直接看到差值。
- D05：公开面、提示词与锚点：`check-guards.ts` 只导出 PS-1..PS-5；`package.json#exports` 只追加 `./check-guards`；`worker.md` 只在 contract 块追加 C3 提醒并保留 T110/T112/T113 全部令牌；`contract.ts`/`accept.ts`/`runexec.ts` 既有活跃变异锚点原文与次数零扰动，`contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)` 与 `DYNAMIC_SECTION_RE` 原文不动，`ts/mutations/**`、`constants.ts`、`dispatcher`、`broker` 未改；`source-hygiene.test.ts` 与 `mutation-specs.test.ts` 全绿；证据：G01、V01、V04、V05；目的：公开面冻结、锚点不变、旧门禁与旧提示词协议零回归。
- D06：新增 `ts/packages/hub/test/check-guards-monotonicity.test.ts` 按 B8 覆盖全部面（真实 `contractRequirements`/`acceptGatePre`/`finishExec`/`startRetry`/`startRework` 调用、四框架、双日志路径、L1/L2、41/42、42/1、45/0、无日志 mock、latest numeric `10` 新于 `09`、非法正则不抛、Rework/Retry 可见、导出/提示词/无子进程），不复制业务逻辑绕过实现；证据：G01、V02；目的：新能力由真实调用与自然后果锁住。
- D07：范围与回归：改动只在 2 个新增与 5 个修改文件内，无依赖/锁文件/`ts/mutations/**`/旧门禁/既有 `tests/**`/既有 hub 测试/`desktop/**`/`dist/**`/自动生成文件改动，无删除、跳过、放宽或弱化既有测试；G01 与 V01–V05 退出码全部为 0；证据：V01、V02、V03、V04、V05、scope、review；目的：扩展类任务零越界、零回归。

## Stop conditions
- 基线、接口、符号或行为与 Repository facts 不符（含 `contractRequirements`/`acceptGatePre`/`finishExec`/`startRework`/`startRetry`/`compilePy`/`package.json`/`worker.md`/既有夹具现状）。
- 必须修改允许范围之外的文件（如 `ts/packages/dispatcher/src/**`、`ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/navigation.ts`、`ts/mutations/*.ts.json`、既有 `tests/**`、锁文件）才能继续。
- 必须新增或升级依赖、访问凭据、远程写入或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为；达到单轮时限。

## Budget
- max_attempts_total: 10（按 task-id 汇总，包括返工版本；调度器跨版本累计，已用掉 0 次、0 秒）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：只读预检 5 分钟、`check-guards.ts` 实现 15 分钟、三处接线与提示词 6 分钟、测试 10 分钟、必要检查与最终报告 4 分钟；总计不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D07，列出自检命令（G01、V01–V05）与真实退出码/输出摘要、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；没有内容的字段写空数组或“无”。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有 `test_*.py`、`tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 既有用例断言或 `ts/tests` 既有用例断言；不修改 `ts/mutations/*.ts.json`。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [TYPE_SHAPE] `ts/packages/hub/src/check-guards.ts`：`export interface TestRunCounts { readonly runner: "pytest" | "bun" | "vitest" | "node", readonly passed: number, readonly failed: number, readonly skipped: number, readonly zeroCollected: boolean }`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/check-guards.ts`：`export function staticCheckCommandProblems(contractJson: PyValue): string[]`
- PS-3 [EXPORT_SYMBOL] `ts/packages/hub/src/check-guards.ts`：`export function parseTestRunnerCounts(argv: readonly string[], logText: string): TestRunCounts | null`
- PS-4 [EXPORT_SYMBOL] `ts/packages/hub/src/check-guards.ts`：`export function collectBaselinePassCounts(contractJson: PyValue, baselineChecksJsonPath: string): PyDict`
- PS-5 [EXPORT_SYMBOL] `ts/packages/hub/src/check-guards.ts`：`export function verifyFreshCheckTestCounts(runDir: string, contractJson: PyValue, baselineCounts: PyValue): string[]`

## Repo navigation

> 以下代码定位由内核在基线 `7e0e8f9b1841` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [REUSABLE_HELPER] `ts/packages/hub/src/contract.ts`:L12-L12 — 合同校验已使用 pyregex；新模块应复用同一 compilePy 语义。（锚点：`import { compilePy } from "@themis/base/pyregex";`）
- NAV-2 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/contract.ts`:L473-L474 — contractRequirements 的返回前接入点；保留既有问题数组与返回行为。（锚点：`if (!["local_branch", "merge"].every((name) => integration.some((item) => pyEq(i`）
- NAV-3 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/package.json`:L47-L47 — exports 末尾登记形态；C3 新模块须在同对象追加 check-guards 导出。（锚点：`"./fanout": "./src/fanout.ts"`）
- NAV-4 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/accept.ts`:L485-L486 — baseline 锁定与合同哈希写入处；基线测试计数应在此附近按条件写入。（锚点：`dict(pyItem(ts, "oracle")).set("locked", true);`）
- NAV-5 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/accept.ts`:L323-L324 — baseline 接入函数签名；不要破坏依赖注入和返回值。（锚点：`export async function acceptGatePre(hub: Hub, ts: PyDict, workspace: string, dep`）
- NAV-6 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L1068-L1069 — fresh 检查后初始化执行结论的位置；计数问题须在此后、交付信定稿前覆盖失败。（锚点：`exec.set("check_ok", status === "NEEDS_REVIEW" && checkCode === 0 && !pyTruthy(v`）
- NAV-7 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/runexec.ts`:L1162-L1162 — 交付信验证行定稿点；动态计数差值必须拼入此处与 check_tail。（锚点：`let verdictLine = `内核 check --fresh：${checkCode === 0 ? "通过" : `失败（退出码 ${checkCo`）
- NAV-8 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/exec.ts`:L133-L135 — 真实 item.log 的祖父目录定位规则；新模块还须兼容 mock 的同级回退路径。（锚点：`/** checks[-1].parent.parent / str(item.get("log") or "")。 */`）
- NAV-9 [PITFALL_OR_INVARIANT] `ts/packages/dispatcher/src/command-runner.ts`:L153-L153 — 真实检查记录把日志写成 NN/id.log，对应 checks/NN/id.log。（锚点：`["log", `${path.basename(outDir)}/${cid}.log`],`）
- NAV-10 [TYPE_OR_SCHEMA_DEF] `ts/packages/dispatcher/src/check-commands.ts`:L207-L208 — checks.json 结果字段尾部；逐条结果来自真实 runCommandItem 记录。（锚点：`["covers_all_required", coversAll], ["all_required_passed", requiredOk],`）
- NAV-11 [PITFALL_OR_INVARIANT] `tests/test_gate_t105_baseline.py`:L167-L167 — 历史 mock 只写极简记录且不落日志；动态解析必须安全跳过，不能误伤旧用例。（锚点：`writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results`）
- NAV-12 [PITFALL_OR_INVARIANT] `scripts/hub/worker.md`:L25-L25 — 合同端角色块唯一起始标记；C3 只在块内追加提醒并保留所有既有令牌。（锚点：`<!-- 角色:contract -->`）
- AUTO-MUT-1 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/accept.ts`:L82-L494 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-check-limits.ts.json、ts/mutations/hub-e2b.ts.json、ts/mutations/hub-k1.ts.json、ts/mutations/hub-k7.ts.json、ts/mutations/hub-r237.ts.json）：保持 L82-L494 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红（锚点：`"key") as string], checksSeconds(hub, ts, 1800),`）
- AUTO-MUT-2 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/contract.ts`:L45-L526 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-e1a.ts.json、ts/mutations/hub-e1b.ts.json、ts/mutations/hub-gate-freeze-repo.ts.json、ts/mutations/hub-gate-freeze.ts.json、ts/mutations/hub-identity-note.ts.json、ts/mutations/hub-r237.ts.json）：保持 L45-L526 等锚点原文出现（锚点：`return start < 0 ? Math.max(0, length + start) : Math.min(start, length);`）
- AUTO-MUT-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/runexec.ts`:L178-L1495 — 禁扰内核自测变异锚点（来自 ts/mutations/hub-carry-rewrite-run.ts.json、ts/mutations/hub-check-limits.ts.json、ts/mutations/hub-jev-detail-cmd.ts.json、ts/mutations/hub-jev-detail.ts.json、ts/mutations/hub-jev-stuck-cmd.ts.json、ts/mutations/hub-jev-stuck.ts.（锚点：`const leftovers = why === "failed" || why === "upstream" || why === "rewrite" ? `）

## Rework（返工第 1 轮，内核追加）

- 基线 `cb420582f20c0d9cf0afd429317c0cc110b27b22` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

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
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t114_baseline.py::test_dynamic_static_command_problems - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t114_baseline.py::test_dynamic_baseline_and_fresh_count_locks - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"R01 基线条目必须是 Map"}
    FAILED tests/test_gate_t114_baseline.py::test_dynamic_contract_requirements_static_guard_wiring - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Scope 的 forbidden_paths 要包含 tests/test_gate_t114_*.py\nValidation commands 要有一条运行 tests/test_gate_t114_baseline.py 的必要检查\n执行模型要写成：- executor: role:execution\nintegration_actions 要写 local_branch, merge"}
    FAILED tests/test_gate_t114_baseline.py::test_dynamic_finish_exec_and_rework_retry_count_visibility - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    4 failed, 4 passed in 12.17s
