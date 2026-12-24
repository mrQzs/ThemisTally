# TASK: t109-gate-probe-sentinel-g1

## Identity
- plan_version: 6
- repository: ThemisTally
- base_sha: 2fb257cc5a3d0c60e12eeb692107d1057b8cfb98
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单一主任务 T109 内交付门禁端 G1 底座：新增只读 JS/TS 探针库 `scripts/hub/gate_probe.py` 并由 `tests/conftest.py` 自动注入；新增一次性副本的工作区感知依赖挂载 `ts/packages/hub/src/positive-mounts.ts`（第三方依赖零拷贝复用、`@themis/*` 重绑到临时副本自身、零穿透拆卸）；把 `acceptGatePre`/`positive.ts` 升级为“静态正例全绿 + 动态哨兵必达真实业务断言且必败”的双验闭环并补齐节点划分、基线短路识别、补丁范围预探路与失败回退；同步 gate schema、草稿提取、Broker 当场校验与角色提示词。旧入口、旧门禁、旧单测与桌面端行为保持不变。

## Non-goals
- 不改变桌面端、Web 页面、外壳、安装器或桌面测试；不修改 `desktop/**`（含 `desktop/web/vite.config.ts` 与两个与 T109 无关的前端过渡用例）。
- 不修改、不退役任何 `tests/test_gate_t*_baseline.py`；`tests/test_gate_t106_baseline.py::test_transitional_tombstone_module_exists` 保持原样。
- 不手改 `ts/packages/cli/src/embedded-assets.ts`，不重建 `dist/`，不重新生成或提交安装器。
- 不新增、升级、删除任何依赖；不改 `ts/package.json`、`ts/package.json` 的工作区声明或 `ts/bun.lock`；`ts/packages/hub/package.json` 只允许新增一条 `exports` 映射。
- 不修改 `ts/packages/hub/src/schema.ts`（`SCHEMA_KEYWORDS` 仍恰好 11 个）、`ts/packages/hub/src/contract.ts`、`ts/packages/hub/src/gatepost.ts`。
- 不把 `tests/test_gate_t109_baseline.py` 或 `positive.patch` 写进仓库；不新增非角色 JSON draft 文件。
- 不修改 `.agent/**`、`AGENTS.md`、调度脚本、凭据或 provider 状态。

## Repository facts
- 入口与现有符号（均以当前 base_sha 实读核实）：
  - `tests/conftest.py`：`SLOW_FIXTURE = "pipeline"`；`_memoized(original)` 里的 `run_capture` 按 `result[0..3]` 访问返回值；`memo_gate_runs()` 只包装模块文件匹配 `test_gate_t\d+_baseline\.py$` 且 `run_capture` 参数名恰为 `["argv", "cwd", "timeout", "env"]` 的函数；`pytest_collection_modifyitems` 按 `TT_FRONTEND_TESTS` 与点名文件决定是否跳过带 `pipeline` 夹具的用例；顶部导入区之后尚无 `scripts/hub` 的 `sys.path` 注入。
  - `scripts/hub/schemas/gate.json`：顶层 `additionalProperties: false`、`required: ["letter","report","state"]`，现有 `static_tests`、`positive_patch_file`、`mutation_spec_file`、`unmutated`、`candidate_defects`，尚无 `dynamic_tests`。
  - `ts/packages/hub/src/schema.ts`：`SCHEMA_KEYWORDS` 恰好 11 个（`type/properties/required/additionalProperties/enum/const/items/minLength/maxLength/pattern/description`），`schemaProblems` 由 `ts/packages/hub/src/delivery.ts` 在装载角色 schema 时调用。
  - `ts/packages/hub/src/positive.ts`：导出 `POSITIVE_PATCH_FILE`、`POSITIVE_PATCH_LIMIT`、`POSITIVE_TIMEOUT`、`POSITIVE_MISSING` 等常量，以及 `positiveExempt(hub, ts)`、`positiveFieldsProblem(workspace, expected, nodes, named)`、`positiveCheck(hub, ts, workspace, output, deps)`；`positiveRun` 与 `withScratch` 目前只跑 `static_tests`，副本在 `git worktree remove --force` 前没有任何依赖挂载。
  - `ts/packages/hub/src/accept.ts`：`collectOnly(workspace, file)` 用 `kernelPytest()` 跑 `--collect-only -q` 并合并 stdout/stderr；`acceptGatePre(hub, ts, workspace, deps, output=null, positiveDeps)` 目前次序为“变更检查 → collectOnly → positiveCheck → bumpContractVersion（已派遣时）→ 提交门禁并挂 oracle → setContractBase → baseline 检查 → hollowBaselineProblems → locked”。
  - `ts/packages/hub/src/runpd.ts`：`kernelPytestEnv(tempRoot?: string)` 只设 `PYTHONDONTWRITEBYTECODE=1` 与可选 `PYTEST_DEBUG_TEMPROOT`；`SCRIPTS_DIR` 在 `ts/packages/hub/src/kernel.ts` 导出；调用点在 `accept.ts`、`positive.ts`、`gatepost.ts`、`sweep.ts`。
  - `ts/packages/hub/src/turn.ts`：`readDraftDeliverable` 的 `v2Role === "gate-pre"` 分支只提取 `static_tests` 与 `positive_patch_file`，自动补 `positive.patch` 的条件是 `existsSync(join(workspaceDir,"positive.patch")) && staticTests !== null && staticTests.length > 0`。
  - `ts/packages/broker/src/adjudicator.ts`：worker 终局校验分支（约 4240–4305 行）只给 `planner`/`contractor`/`auditor` 加旁路字段；`gate-pre` 映射到 `gate.json`，但 `draft/gate-pre.json` 的字段尚未进 `extra` 过 `validateAgainstRoleSchema`。
  - `ts/packages/hub/src/constants.ts`：`ROLE_EXTRA_OUTPUT.gate` 当前要求“无静态断言时 `static_tests` 写 `[]`、不写补丁”；`QUIZS_WORKTREE_NOTE` 是 gate 回合工具说明。
  - `ts/packages/hub/src/prompt.ts`：交差说明写 `draft/gate-pre.json`（`static_tests`、`positive_patch_file`）；`auditParts` 的“门禁端交的正例”一节只列 `positive.tests`，为空时说“static_tests 是空的”。
  - `scripts/hub/worker.md`：gate 角色战前段要求写 `static_tests`/`positive_patch_file`，没有 `gate_probe` 用法；热修补段仍提到旧正例说明。
  - `ts/packages/hub/package.json`：`exports` 尚无 `./positive-mounts`。
  - `desktop/web/vite.config.ts`：`test.include` 含 `gate-probe/**/*.test.{ts,tsx}`，不改它；`desktop/web/package.json` 的 `test` 是 `vitest run`，`vitest` 版本 2.1.8。
  - 既有测试锚点：`tests/test_gate_t105_baseline.py` 只检查 `ts/packages/hub/package.json` 的 `./normative` 与 `./triage`；`tests/test_gate_t106_baseline.py` 只检查 `./tombstone` 与 `constants.ts` 的 `OUTPUT_SPECS.coordinator`；`tests/test_gate_t108_baseline.py` 只检查 `constants.ts` 的 `OUTPUT_SPECS.coordinator` 与 `scripts/hub/coordinator.md`；`ts/packages/hub/test/turn-policy.test.ts` 只要求 gate 提示词含 `draft/gate-pre.json` 与写规则含 `positive.patch`；没有任何既有测试钉住 `static_tests`/`positive_patch_file` 的旧语义或 `positive.ts` 的旧调用次序。
  - 变异锚点：`ts/packages/contracts/test/mutation-specs.test.ts` 只校验活跃 `ts/mutations/*.ts.json`（忽略全部 `*.py.json`），每条 `old` 必须在目标文件恰好出现 `count` 次；活跃清单中可能受本片改动影响的集中在 `ts/mutations/hub-*.ts.json`（如 `hub-r241-prompt.ts.json`、`hub-e2b.ts.json`、`hub-k1.ts.json`、`hub-k7.ts.json`、`hub-r237.ts.json`、`hub-gate-pitfall-*.ts.json`）。`gate-memo.py.json`、`gate-regex-literals.py.json`、`hub-gate-steps.py.json`、`hub-r241.py.json` 引用本片会改的 `tests/conftest.py` 或 `scripts/hub/worker.md`，允许在锚点失配时同步真实新原文。
- 工具链与仓库外事实（站主 20261224T003709686584Z-owner-8997b8 在本机 Windows 实跑核实，作为合同前提）：
  - Bun 1.4.2：`--preload` 先加载；缺模块（`ResolveMessage`/`ERR_MODULE_NOT_FOUND`）、缺导出（`SyntaxError`）、语法错（`BuildMessage`）、同步/异步 `assert` 失败（`AssertionError`/`ERR_ASSERTION`）都进 `uncaughtException`，退出码 1；不调 `process.exit(1)` 时 `beforeExit` 仍触发。探针必须用“进入主体”标记区分主体前短路与主体后 `ERR_ASSERTION`；异常监听器用 `fs.writeSync(2, ...)` 同步写信封后立即 `process.exit(1)`。
  - Node v24.22.1 `--test`：`--test-reporter=file:///...` 正常。断言失败的 `test:fail` 带 `cause.name="AssertionError"`/`cause.code="ERR_ASSERTION"`；用例内缺模块 `cause.code="MODULE_NOT_FOUND"`；顶层缺模块/语法错/`process.exit(1)` 是 `test:fail` 且 `name===file`、`cause=undefined`；0 测试文件仍发 `test:pass` 且 `data.name===data.file`。必须排除 `name===file` 的合成事件，0 个子用例判 `GateProbeShortCircuitError`。
  - Windows NTFS Junction（Bun/Node 实测）：`symlinkSync(tgt, link, "junction")` 支持单层与链式；`lstatSync(link).isSymbolicLink()===true`、`isDirectory()===false`；非递归 `rmdirSync` 与 `unlinkSync` 都零穿透，目标文件 SHA-256 不变。
  - Vitest 2.1.8 JSON reporter：导入/转换错仍写 JSON（`numTotalTests=0`、`testResults[0].status="failed"`、`assertionResults=[]`、`message` 含错）；用例失败见 `assertionResults` 的 `fullName`/`status`/`failureMessages`。站主拍板：临时探针放 `<web_dir>/gate-probe/__themis_gate_probe_*`；启动前清 `gate-probe/` 与 `<web_dir>/` 的残留文件，`finally` 删文件与新建空目录；不改 `vite.config.ts`。
  - Python 3.13.16 / pytest 9.1.1：`--collect-only -q` 逐行输出完整参数化 nodeid，末行 `N tests collected`；`-rfE -vv` 的 `short test summary info` 按 `FAILED/ERROR nodeid - Exc: msg` 输出。
  - 主仓依赖实况：根无 `node_modules`；`desktop/web/node_modules` 130 项；`ts/node_modules` 12 项（目录 `.bin/.bun/.vite/@themis/@types`、文件 `.themis-installed`、6 个指向 `.bun/...` 的第三方 Junction）；`ts/node_modules/@themis` 下 14 项都是指向 `ts/packages/*` 的 Junction。挂载跳过普通文件；第三方目录/Junction 建 Junction；`@themis` 按临时副本 `ts/packages/*/package.json` 的 `name` 重绑。
  - 过渡断言：不改 `HEAD`，不删 `test_gate_t106_baseline.py::test_transitional_tombstone_module_exists`（当前为绿），T109 不碰该文件及两个无关前端过渡用例。
- 基线检查：合同端本回合没有 `bash_exec`，未运行任何检查；以上 Repository facts 均为 `fs_read`/`fs_search` 实读结果，工具链行为取自站主实跑核实。合同检查在基线上的结果由内核在执行前运行并写入基线检查记录，执行端不必动手前另跑整套测试；`G01` 在基线上应失败（T109 的新能力尚未实现，门禁文件由门禁端稍后新增）。

## Scope
- allowed_modified_files:
  - tests/conftest.py
  - scripts/hub/schemas/gate.json
  - scripts/hub/worker.md
  - ts/packages/hub/package.json
  - ts/packages/hub/src/accept.ts
  - ts/packages/hub/src/positive.ts
  - ts/packages/hub/src/runpd.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/broker/src/adjudicator.ts
  - ts/mutations/hub-*.ts.json
  - ts/mutations/gate-memo.py.json
  - ts/mutations/gate-regex-literals.py.json
  - ts/mutations/hub-gate-steps.py.json
  - ts/mutations/hub-r241.py.json
  - scripts/hub/gate_probe.py
  - ts/packages/hub/src/positive-mounts.ts
- allowed_new_files:
  - scripts/hub/gate_probe.py
  - ts/packages/hub/src/positive-mounts.ts
  - tests/test_gate_probe_helper.py
  - ts/packages/hub/test/gate-pre-sentinel.test.ts
  - ts/tests/broker/gate-pre-schema.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t109_*.py
  - tests/test_gate_t*.py
  - desktop/**
  - dist/**
  - ts/package.json
  - ts/bun.lock
  - ts/packages/cli/src/embedded-assets.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/contract.ts
  - ts/packages/hub/src/gatepost.ts
- dependency_changes: forbidden（`ts/packages/hub/package.json` 在 allowed_modified_files 中，只允许新增 `./positive-mounts` 导出，不得改 dependencies/devDependencies；`ts/package.json` 与 `ts/bun.lock` 不改）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
以下都是已定做法。`ts/mutations/hub-*.ts.json` 只在所改源码让既有锚点原文失配时同步 `old` 为真实新原文，保持 `name`/`file`/`count` 与变异语义，不删除、不弱化、不新增条目；四个 `.py.json` 同名规则。新增的对外符号、错误消息关键字、次序与拒绝条件按下文逐条实现。

### B1 `scripts/hub/gate_probe.py` 公共接口与 `tests/conftest.py` 注入
- 导出常量：`PROBE_ENVELOPE_RAN = "__THEMIS_PROBE_RAN__"`、`TAG_BEHAVIORAL_FAIL = "[THEMIS:BEHAVIORAL_ASSERT_FAIL]"`、`TAG_SHORT_CIRCUIT = "[THEMIS:SHORT_CIRCUIT]"`、`TAG_USAGE_ERROR = "[THEMIS:PROBE_USAGE_ERROR]"`。
- 导出异常：`GateProbeShortCircuitError(RuntimeError)`（消息含 `TAG_SHORT_CIRCUIT`）、`GateProbeUsageError(RuntimeError)`（消息含 `TAG_USAGE_ERROR`）；两者都不得继承 `AssertionError`。
- `run_capture(argv, cwd, timeout, env=None)`：参数名与顺序必须恰为 `argv, cwd, timeout, env`（`env` 默认 `None`），返回 4 元组 `(returncode, timed_out, combined_output, elapsed_seconds)`，绝不返回 `CompletedProcess`。`returncode` 是整数，超时被杀时为 `None`；`timed_out` 是布尔；`combined_output` 是 stdout/stderr 合并后的 UTF-8 解码文本（坏字节用替换字符）；`elapsed_seconds` 是浮点用时。内部把输出写进 `tempfile.gettempdir()` 下的磁盘临时文件接收合并输出（不用会丢字/死锁的管道），`finally` 删除临时文件；Windows 下建独立进程组，超时时用 `taskkill /PID <pid> /T /F` 杀掉整个进程树并保留已写出的末尾输出；`env is None` 时用 `os.environ` 副本，给了 `env` 时按给定环境运行。
- `_find_worktree_root`（私有，允许同名或等价实现）：先读环境变量 `THEMIS_WORKTREE_ROOT`；未设置时顺着调用栈找到测试文件的 `co_filename`，从该文件所在目录向上找到存在 `.git`（用 `.exists()`，Git worktree 下 `.git` 是普通文件）的目录作为被测 worktree 根；不得用 `gate_probe.__file__` 反推被测 worktree。
- `tests/conftest.py` 顶部导入区之后加入条件路径注入（目录不存在时什么都不做，保证 `test_frontend_skip.py`、`test_gate_regex_literals.py` 把 conftest 复制到无 `scripts/hub` 的临时仓库时照旧工作）：
  - `_OWN_HUB_SCRIPTS = Path(__file__).resolve().parents[1] / "scripts" / "hub"`
  - 仅当 `_OWN_HUB_SCRIPTS.is_dir()` 且字符串不在 `sys.path` 时 `sys.path.insert(0, str(_OWN_HUB_SCRIPTS))`。
  - 不修改 `_memoized`/`memo_gate_runs`/`SLOW_FIXTURE`/`GateModule` 的既有行为；门禁模块直接 `from gate_probe import run_capture` 后，`memo_gate_runs()` 必须能以 `["argv","cwd","timeout","env"]` 识别并包上，返回 4 元组。

### B2 Bun 与 Node test 探针
- `run_bun_probe(source, *, cwd=None, timeout=60, env=None)`：缺省 `cwd = _find_worktree_root(...) / "ts"`。`source` 为空或全空白 → `GateProbeUsageError`；`source` 中出现 `bun:test` 导入（`import ... from "bun:test"`、`import "bun:test"` 或 `require("bun:test")`）→ 直接抛 `GateProbeUsageError` 提示改用 `import assert from "node:assert/strict";`，不启动进程。
  - 用系统临时目录里的临时 ESM preload 脚本（不写进 worktree，`finally` 删除）注册 `uncaughtException`/`unhandledRejection`/`beforeExit`，用 `fs.writeSync(2, ...)` 同步写出结果信封（含“是否进入主体”、错误 `name`、错误 `code`、截断消息）；`uncaughtException` 写完信封立即 `process.exit(1)`。主体进入标记由探针在静态 `import` 之后的第一条语句设置（`globalThis` 上的唯一标记），用于区分主体前短路与主体后断言失败。
  - 运行方式保持 source 中相对导入按 `cwd` 解析（与现有 `bun --eval` 门禁一致）：首选 `bun --preload <preload> --eval <source>`（cwd 为上述目录）；若本机 Bun 1.4.2 的 `--preload` 对 `--eval` 不生效，可改为在 `cwd` 下写唯一临时 `.ts` 探针文件并 `bun --preload <preload> <tmpfile>`，`finally` 必删，退出时 worktree 不新增未跟踪文件；不得改写 source 里的相对导入路径。
  - 分类：退出码 0 且信封显示已进入主体且无错误 → 返回合并输出字符串；信封显示已进入主体且错误是 `AssertionError`/`ERR_ASSERTION` → 抛 `AssertionError`，消息含 `TAG_BEHAVIORAL_FAIL` 与 `PROBE_ENVELOPE_RAN` 与输出末尾；其余一律 `GateProbeShortCircuitError`（消息含 `TAG_SHORT_CIRCUIT` 与输出末尾）：缺模块 `ResolveMessage`/`ERR_MODULE_NOT_FOUND`、缺导出 `SyntaxError`、语法错 `BuildMessage`、进入主体后的非断言异常、未进入主体、无信封、非 0 退出、超时（超时消息还需含“超时”）。
- `run_node_test_probe(source, *, cwd=None, timeout=60, env=None, ext=".test.cjs")`：缺省 `cwd = worktree_root`。空/全空白 `source` → `GateProbeUsageError`。临时探针文件（按 `ext`）与临时自定义 reporter 都写在系统临时目录并 `finally` 全删，不写进 worktree；环境在 `os.environ` 副本（或给定 `env` 副本）上设 `THEMIS_REPO_ROOT = worktree_root.as_posix()`。
  - 运行 `node --test --test-reporter=<reporter_path.resolve().as_uri()> <probe_abs>`（Windows 下必须用 `file:///...` URI）。reporter 监听 `test:pass`/`test:fail` 事件，**排除 `data.name === data.file` 的合成文件级事件**，只统计真实子用例；每次事件后用 `fs.writeSync(1, ...)` 写一行带唯一前缀的 JSON 摘要（含真实子用例数、通过数、失败数、每个失败项的 `name`、`cause.name`、`cause.code`），Python 取最后一行解析；找不到摘要行按短路处理。
  - 分类：真实子用例数为 0（含 0 测试文件只发 `name===file` 的 `test:pass`、顶层缺模块/语法错/`process.exit(1)` 只发 `name===file` 的 `test:fail`、探针里没有任何 `test()`）→ `GateProbeShortCircuitError`；退出码 0 且全部子用例通过 → 返回合并输出；有失败子用例时，若全部失败项的 `cause.name === "AssertionError"` 或 `cause.code === "ERR_ASSERTION"` → 抛 `AssertionError`（含 `TAG_BEHAVIORAL_FAIL` 与 `PROBE_ENVELOPE_RAN` 与输出末尾）；任一失败项 `cause` 为空或为其他错误码（`MODULE_NOT_FOUND`、`TypeError`、`SyntaxError` 等）→ `GateProbeShortCircuitError`（含 `TAG_SHORT_CIRCUIT`）；超时、无摘要、非 0 退出但非断言失败 → `GateProbeShortCircuitError`。

### B3 Vitest pipeline `make_vitest_pipeline`
- 导出 `make_vitest_pipeline(probe_source, *, probe_ext=".test.tsx", web_subdir="desktop/web", timeout=120, run_build=False)`，返回一个名为 `pipeline`、`scope="session"` 的 pytest fixture（调用方写成 `pipeline = make_vitest_pipeline(...)` 即可被 `tests/conftest.py` 的 `SLOW_FIXTURE` 识别）。工厂调用时记录调用方模块的 `f_globals`；fixture 执行时动态取 `f_globals.get("run_capture")`（可调用时用它，否则用 `gate_probe.run_capture`），因此 `conftest.memo_gate_runs()` 包装后的缓存执行器或测试里的 spy 都会生效。
- `web_dir = _find_worktree_root(...) / web_subdir`。启动前清理残留：删除 `<web_dir>` 与 `<web_dir>/gate-probe/` 下文件名以 `__themis_gate_probe_` 开头的普通文件（只删这个前缀，不动其他文件）。探针写到 `<web_dir>/gate-probe/__themis_gate_probe_<唯一串><probe_ext>`；JSON 报告写系统临时目录临时文件。不改 `vite.config.ts`。
- `run_build=False` 时不跑构建；`run_build=True` 时先以 `web_dir` 为 cwd 跑 `npm run build`。随后以 `web_dir` 为 cwd 跑 Vitest（`npm test -- gate-probe/<探针文件名> --reporter=json --outputFile=<临时 json>`，`npm`/`node` 经 `shutil.which` 解析），时限 `timeout` 秒，经调用方 `run_capture` 执行。
- `finally` 必删探针文件与临时 JSON 文件；若 `gate-probe/` 目录是本次新建的，删完探针文件后为空则用非递归 `rmdir` 删除（原本就存在的目录保留）；退出后 `<web_dir>` 与 `<web_dir>/gate-probe/` 不得残留任何 `__themis_gate_probe_*` 文件，`git status` 不变。
- fixture 装配阶段绝不抛业务异常（构建失败、Vitest 失败、超时、JSON 缺失/解析失败、`run_capture` 异常都记进报告对象，保证 pytest `errors == 0`）。返回的 `VitestPipelineReport` 必须提供 `assert_case(title_substring)`：
  - 若构建失败/超时、Vitest 超时、无 JSON、JSON 解析失败或执行器抛错 → 抛 `GateProbeShortCircuitError`（含 `TAG_SHORT_CIRCUIT` 与输出末尾）。
  - 若为套件级导入/转换崩溃（按已核实形态：`numTotalTests == 0`、`testResults` 中有 `status == "failed"` 且 `assertionResults == []`，`message` 含错）→ 抛 `GateProbeShortCircuitError`，消息带套件 `message` 摘录与输出末尾。
  - 否则在全部 `testResults[].assertionResults[]` 中按 `fullName` 包含 `title_substring`（普通子串匹配，空串按匹配全部处理）筛选：0 条 → `GateProbeUsageError`（含 `TAG_USAGE_ERROR` 与可选 fullName 列表）；多于 1 条 → `GateProbeUsageError`（含 `TAG_USAGE_ERROR` 与匹配到的 fullName 列表）。
  - 恰好 1 条：`status == "passed"` → 返回 `None`；`status == "failed"` → 抛 `AssertionError`（含 `TAG_BEHAVIORAL_FAIL`、`PROBE_ENVELOPE_RAN` 与 `failureMessages` 前几行）；其他状态（如 `skipped`/`pending`/`todo`）→ `GateProbeShortCircuitError`（含 `TAG_SHORT_CIRCUIT` 与该状态）。

### B4 `ts/packages/hub/src/positive-mounts.ts` 安全挂载与零穿透拆卸
- 导出 `mountReadonlyNodeModules(mainRepoRoot: string, scratchWorktreeRoot: string): MountedDepsHandle`；handle 至少提供幂等的 `detachAll(): void`。`ts/packages/hub/package.json` 的 `exports` 新增 `"./positive-mounts": "./src/positive-mounts.ts"`（只加这一条）。
- 链接类型：`process.platform === "win32" ? "junction" : "dir"`。挂载只允许在 `scratchWorktreeRoot` 下创建对象，绝不改动主工作区任何已有文件或目录。
- 顶层依赖目录：对 `<root>/node_modules` 与 `<root>/desktop/web/node_modules`，仅当主仓对应目录存在、scratch 父目录存在且 scratch 目标不存在时，建链接指向主仓对应目录，压入 `createdLinks`；主仓不存在或 scratch 已有则跳过。
- `ts/node_modules` 精细挂载：仅当主仓 `ts/node_modules` 存在、scratch `ts/` 存在且 `scratch/ts/node_modules` 不存在时：
  - 在 scratch 建**真实目录** `ts/node_modules`（记入 `createdRealDirs`）。
  - 遍历主仓 `ts/node_modules` 第一层条目（排序稳定）：
    - 遇到普通文件（如 `.themis-installed`）跳过，不复制。
    - 遇到 `@themis` 跳过主仓那一份；在 scratch 建真实目录 `ts/node_modules/@themis`（记入 `createdRealDirs`），再遍历 scratch 自己的 `ts/packages/*` 目录，读每个 `package.json` 的 `name`（必须形如 `@themis/<short>`），为 scratch/ts/node_modules/@themis/<short> 建链接指向 scratch 自己的 `ts/packages/<目录名>`（压入 `createdLinks`）。**不得**把任何 `@themis/*` 指回主仓。
    - 其他条目（第三方包目录、`@types`/`@testing-library` 等 scope 目录、`.bin`、第三方 Junction）一律建链接指向主仓 `ts/node_modules/<entry>`（压入 `createdLinks`）；普通文件跳过。
- 挂载中途抛错时必须按逆序安全摘除本次已建链接后再向上抛，不留半成品。
- `detachAll()` 顺序铁律：
  1. 幂等：已成功拆卸过的 handle 再调用返回（不重复删）；`createdLinks` 逆序逐个处理：先 `lstatSync(linkPath)`，断言 `isSymbolicLink() === true`（不是立即抛错中止，严禁递归删除该路径）；Windows 用不带 `recursive` 的 `rmdirSync(linkPath)`（或 `unlinkSync`）摘除链接，非 Windows 用 `unlinkSync`；每摘除一个就从栈里移除。
  2. 确认全部链接已不存在后，逆序清理 `createdRealDirs`（先 `ts/node_modules/@themis` 再 `ts/node_modules`）：先用 `lstatSync` 确认是真实目录且不是符号链接，再清理空壳目录（首选非递归 `rmdirSync`；用 `rmSync(...,{recursive:true,force:true})` 前必须先确认是真实目录且下面只有本次创建的空壳）；发现非预期内容或非链接立即抛错，不递归删除。
  3. 最后核对主仓被挂载的 `node_modules` 路径（存在过的 `ts/node_modules`、`desktop/web/node_modules`）仍存在且为目录；失败抛错。
- 验收效果：主仓 `ts/packages/foo/src/x.ts` 导出 `v = 1`，scratch 同文件改为 `v = 2`，挂载后在 scratch/ts 下 `bun --eval` 导入 `@themis/foo/src/x.ts` 得 `2`；第三方包仍可从 scratch 导入；`detachAll()` 后主仓 `node_modules` 与源码 SHA-256 不变，拆卸失败必须阻止后续 `git worktree remove`。

### B5 gate schema、草稿提取与 Broker 当场校验
- `scripts/hub/schemas/gate.json`：
  - `required` 仍为 `["letter","report","state"]`、`additionalProperties: false` 不变；
  - `properties` 新增可选 `dynamic_tests`：`{"type":"array","description":"战前：基准测试里动态行为/子探针用例的 pytest 节点名（tests/test_gate_tNNN_baseline.py::用例名）；与 static_tests 互斥且合起来覆盖本文件全部用例","items":{"type":"string","minLength":1}}`；
  - 更新 `static_tests`/`positive_patch_file`/顶层 `description` 的文案，说明 `dynamic_tests` 与“静态非空或基线动态短路时必须交 `positive.patch`、动态哨兵必须失败在真实业务断言”，但只使用 `SCHEMA_KEYWORDS` 的 11 个关键字（禁 `minItems`/`oneOf`/`minimum` 等）；不改其他字段名/枚举/const。
- `ts/packages/hub/src/turn.ts` 的 `v2Role === "gate-pre"` 分支：
  - 从 `draft/gate-pre.json` 提取 `dynamic_tests`：若 `meta` 的 `dynamic_tests` 是数组，则 `out.set("dynamic_tests", dynamicTests)`；不是数组或缺失不设该键（不新增其他 JSON 文件回退）。
  - 自动发现补丁：去掉原先 `staticTests !== null && staticTests.length > 0` 的限制，只要 `existsSync(join(workspaceDir,"positive.patch"))` 为真且 `meta` 未显式填非空 `positive_patch_file`，就 `out.set("positive_patch_file","positive.patch")`（`static_tests` 为 `[]` 或 `meta` 缺失时同样生效）。
- `ts/packages/broker/src/adjudicator.ts` worker 终局校验分支（在 `planner`/`contractor`/`auditor` 旁路之后、构造 payload/`validateAgainstRoleSchema` 之前）：
  - 当 `ctx.manifest.role === 'gate-pre'` 且 `readDraft('gate-pre.json')` 非空时：解析为 JSON；解析失败或顶层不是对象 → 返回含 `draft/gate-pre.json` 的可恢复错误；是对象时，把其中存在（含显式 `null`）的 `static_tests`、`dynamic_tests`、`positive_patch_file` 原样拷入 `extra`，与 `letter/report/state` 一起过 `validateAgainstRoleSchema(gate.json)`。字段类型写错（如 `static_tests` 不是数组、`dynamic_tests` 含非字符串、`positive_patch_file` 不是 `positive.patch` 或多了未知键）必须在 `mail_send` 当场拒绝并返回可恢复错误，不得落盘终局状态。

### B6 `kernelPytestEnv` 增强
- `ts/packages/hub/src/runpd.ts`：`export function kernelPytestEnv(tempRoot?: string, worktreeRoot?: string): Map<string, string>`；无参与单参调用保持旧行为逐字不变。
  - 保留 `PYTHONDONTWRITEBYTECODE="1"`；`tempRoot` 存在时仍设 `PYTEST_DEBUG_TEMPROOT`。
  - 把 `join(SCRIPTS_DIR, "hub")`（`SCRIPTS_DIR` 从 `./kernel.ts` 导入）拼到 `PYTHONPATH` 前面，保留既有 `PYTHONPATH`（大小写不敏感查找，Windows 常见 `Path`/`PATH` 键名差异要处理），用 `path.delimiter` 连接。
  - 传入 `worktreeRoot` 时设 `THEMIS_WORKTREE_ROOT = worktreeRoot`。
  - 总设 `TT_FRONTEND_TESTS = "1"`。
- 调用点：`accept.ts` 的 `collectOnly` 传 `(pytestRoot, workspace)`；`positive.ts` 的正例 pytest 传 `(pytestRoot, scratch)`；`gatepost.ts`/`sweep.ts` 的旧调用不强制改动，保持可用。`runpd.ts` 不得新增循环依赖（`kernel.ts` 不导入 `runpd.ts`）。

### B7 `acceptGatePre` / `positive.ts` 双验闭环
- 保留 `positiveExempt`、`POSITIVE_*` 常量、`positiveFieldsProblem(workspace, expected, nodes, named)`、`positiveCheck(hub, ts, workspace, output, deps)` 的导出与旧调用兼容；`acceptGatePre(hub, ts, workspace, deps=REAL_DEPS, output=null, positiveDeps=REAL_GATE_POST_DEPS)` 签名不变。新增辅助函数放在 `positive.ts`（可导出，名称自定），不修改 `contract.ts`。所有旧测试/直接调用 `positiveCheck` 的行为不得退化。
- `output === null` 的旧入口：跳过正例与新增字段/短路检查，其余流程与现在逐字一致。
- `output !== null` 的固定次序：
  1. `acceptGatePre` 先做既有工作目录变更检查与 `collectOnly(workspace, expected)`（失败/非 0 直接退回，文案保持）。解析收集输出：逐行取以 `${expected}::` 开头的非空行（保留参数化完整 nodeid，忽略摘要/警告行）为 `collectedNodes`。
  2. 字段与节点划分（在提交 oracle 之前）：
     - `static_tests`、`dynamic_tests`、`positive_patch_file` 三者都缺（`null`）时走旧豁免：`positiveExempt(hub, ts)` 为真则跳过全部正例逻辑，否则返回 `POSITIVE_MISSING` 对应文案。
     - `static_tests` 必须是字符串数组且每项非空、以 `${expected}::` 开头（错误文案沿用旧 `positiveFieldsProblem`）；给了 `dynamic_tests` 时同样校验，且 `static_tests` 交集必须为空、并集必须精确等于 `collectedNodes`（漏列/多列都退回并列出排序后的差集，指出节点是否不含 `::` 或参数化 nodeid 未精确匹配）。
     - 未给 `dynamic_tests`（旧 output 过渡兼容）：把 `collectedNodes \ static_tests` 按收集顺序视为隐式 `dynamic_tests`；不因旧夹具未写 `dynamic_tests` 退回。
     - `positive_patch_file` 给了就必须 `=== "positive.patch"`、在工作目录根下、是普通文件、非符号链接、≤ `POSITIVE_PATCH_LIMIT` 字节；`static_tests.length > 0` 而没给补丁 → 沿用旧文案退回（“static_tests 列了 N 个用例，还要交正例…”）。
  3. 源码快速扫描（`positiveExempt(hub, ts)` 为真时跳过）：读 `${expected}` 源码；出现 `marker_present` 标识符（函数定义或调用）或子串 `[THEMIS:PROBE_USAGE_ERROR]`，当场退回，提示改用 `scripts/hub/gate_probe.py` 的探针且不要手写提前跳过/硬编码 usage 标签（导入 `gate_probe.TAG_USAGE_ERROR` 常量不算硬编码字面量）。非豁免门禁不得手写 `marker_present` 跳过。
  4. 记下回退快照后：已派遣时 `bumpContractVersion`（同现在）；`git add` + commit 门禁文件、`update-ref` 写 `refs/themis/oracle/<contract_task>/v<version>`、设置 `workspaces.gate.commit` 与 `ts.oracle = {sha, ref, files:[expected], locked:false}`；`setContractBase(hub, ts, sha, deps)`（同现在）。
  5. 跑 `baseline`（`checkedInLane`，同现在），写 `oracle.baseline_exit`/`baseline_tail`；退出码非 0 时照旧返回（保持既有行为）。再跑 `hollowBaselineProblems`（`exit_code === 1 && errors === 0 && failed >= 1` 的旧口径不变；它仍是合格 baseline 的硬条件）。
  6. 读 baseline 检查记录里门禁检查项的 pytest 日志全文（用 `contract.ts` 既有的 `BASELINE_RECORD_RE` 找记录文件，按 `hollowBaselineProblems` 同样的相对路径规则解析该检查的 `log`，存在才读，读不到按空文本）：
     - **用法错误零容忍**：日志出现 `[THEMIS:PROBE_USAGE_ERROR]` 或 `GateProbeUsageError` → 立即退回（摘录该行），随后按下文“提交后回退”回滚。
     - **基线短路识别**（仅针对 `dynamic_tests` 非空时）：满足任一即 `shortCircuited = true` 并记摘录——(a) 日志任何位置出现 `[THEMIS:SHORT_CIRCUIT]` 或 `GateProbeShortCircuitError`；(b) 某个 dynamic nodeid 的失败摘要行或 FAILURES 段落含 `ModuleNotFoundError`/`ImportError`/`AttributeError`/`FileNotFoundError`/`NameError`/`SyntaxError`/`TypeError`/`JSONDecodeError` 任一异常名；(c) 某个 dynamic nodeid 的失败信息为断言失败且消息含 `不存在`、`is_file()`、`exists()` 或 `not found` 这类文件存在性前置断言特征。静态用例的普通断言失败不得被算成动态短路。
     - 强制补丁判据：若 `static_tests.length > 0`（此时已在第 2 步校验过必须给了补丁）或 `shortCircuited === true`，则工作目录根必须存在 `positive.patch` 且已通过字段校验；若 `shortCircuited` 而没交补丁，返回固定退回话（`<摘录>` 处放短路证据截断）：“基准测试在基线上因模块/文件未建或子探针未达业务断言而短路（<摘录>），必须同时提供工作目录根下的 positive.patch（静态正例 + 动态哨兵空壳桩）证明探针自身无语法/导入错误且能到达真实业务值断言”，并按“提交后回退”回滚。
  7. 交了 `positive.patch`（无论因静态用例还是动态短路）时：
     - **补丁范围预探路**（在创建副本之前）：解析 `positive.patch` 的所有 diff 路径（`diff --git a/... b/...`、`---`/`+++` 行；忽略 `/dev/null` 一侧），归一化为仓库相对 POSIX 路径；出现绝对路径、盘符、`..`、反斜杠或无法解析的路径头 → 退回。读 `contractPaths(hub, ts)[1]` 的合同 JSON（canonical 机器字段）`scope`：`allowed_modified_files` ∪ `allowed_new_files`（同一套通配语义：`*` 不跨 `/`，`**` 跨层级，`?` 单字符）；每一条改动/新增路径都必须匹配该并集，且不得匹配 `scope.forbidden_paths`，也不得以 `tests/` 开头。任一越界即退回并列出越界路径与合同允许集合，**不**创建副本、**不**运行 pytest。
     - 运行 `positiveRun`（在 `ts.base_head` 的一次性副本上），顺序与判据见下。
  8. `positiveRun` 内部：
     - 把补丁复制到 `<task>-3-gate-pre/evidence/positive-<stamp>.patch` 并记 `record.patch`；`record.tests = static_tests`、`record.dynamic_tests = dynamic_tests`。
     - 创建/清理 scratch 与 `mountReadonlyNodeModules(hub.repo, scratch)`：先挂载再 `git apply --whitespace=nowarn`；挂载失败的半成品必须自行清干净；整个正例执行体在 `try { ... } finally { mounts.detachAll(); }` 中，`detachAll()` 失败时向上抛错并**跳过** `git worktree remove --force`（不得在拆卸失败后销毁 worktree）；正常拆卸后才由 `withScratch` 删除副本。补丁打不上 → 退回并附 `tail`（沿用现有文案结构）。把 `${expected}` 从 workspace 拷进 scratch。
     - 若 `static_tests` 非空：以 scratch 为 cwd 跑 `kernelPytest() + static_tests + ["-rfE","-vv","--tb=no"]`，env 用 `kernelPytestEnv(pytestRoot, scratch)`，超时 `POSITIVE_TIMEOUT`；必须 `exit_code === 0`、未超时、且无 `skipped`/`xfailed`/`xpassed`（沿用现有拒绝文案）；日志存 `evidence/positive-<stamp>.log` 并记 `record.log`。未通过时返回现有“静态用例没过”文案。
     - 若 `dynamic_tests` 非空：以 scratch 为 cwd 跑 `kernelPytest() + dynamic_tests + ["-rfE","-vv","--tb=no"]`，env 用 `kernelPytestEnv(pytestRoot2, scratch)`，超时 `POSITIVE_TIMEOUT`；日志存 `evidence/positive-dynamic-<stamp>.log` 并记 `record.dynamic_log`；任一情况即退回并附证据：
       * 超时 → “dynamic_tests 超时没跑完” + 末尾；
       * 日志含 `[THEMIS:PROBE_USAGE_ERROR]` 或 `GateProbeUsageError` → 用法错误退回；
       * 日志含 `[THEMIS:SHORT_CIRCUIT]`、`GateProbeShortCircuitError`、`ModuleNotFoundError`、`ImportError`、`SyntaxError`、`AttributeError`、`FileNotFoundError`、`NameError`、`TypeError`、`JSONDecodeError` → 指出打上哨兵桩后仍短路/崩溃；
       * `exit_code === 0`（动态用例全绿）→ 返回固定话：“打上 positive.patch 哨兵桩后 dynamic_tests 竟然全部通过（0 条失败）：哨兵桩只许写返回哨兵假值的最小空壳（不要在 positive.patch 里代写完整业务实现），且动态测试必须对真实业务返回值/状态做有效断言而非只测 typeof === 'function'”；
       * 有 `error`、有 `skipped`/`xfailed`/`xpassed`、或 `exit_code !== 1`、或 `failed < 1` → 退回并给出计数/摘要；
       * 解析 `-rfE` 的 `short test summary info`：每条 `FAILED <nodeid> - <Exc>: <msg>`（以及 ERROR 行）的异常类型必须都是 `AssertionError`（允许前缀消息里的 `[THEMIS:BEHAVIORAL_ASSERT_FAIL]`），且至少 1 条；出现其他异常类型即退回并列出该行。全部满足才算动态双验通过。
     - 记录 `record.patch`、`record.log`、`record.dynamic_log`、`record.tests`、`record.dynamic_tests` 并存进 evidence；返回 `[]`。
  9. 正例全部通过后：设 `ts.positive_gate = true`（`positiveCheck` 兼容路径同），把 `record` 存入 `oracle.positive`，记 `gate.positive` 事件（保留 `task`、`tests`（static 条数）、`patch` 键，可增加 `dynamic_tests` 计数），`oracle.locked = true`、合同 `sha256`、热修补收尾逻辑与现有 `acceptGatePre` 尾部逐字一致。
  10. 提交后回退（用于第 6 步用法错误/短路缺补丁与第 7/8 步补丁越界、打不上、静态/动态不过等所有在 oracle 提交之后的正例拒绝）：恢复进入第 4 步前的 `ts.oracle` 与 `workspaces.gate.commit`；若 `refs/themis/oracle/...` 是本次新建的则 `git update-ref -d <ref>`，否则恢复原值；`setContractBase(hub, ts, ts.base_head, deps)` 把合同 base_sha 写回基线；在工作目录跑 `git reset -q --mixed <ts.base_head>`，让 `${expected}` 保持为未跟踪新增文件、`positive.patch` 仍在；然后返回拒绝原因。baseline 退出码非 0 的旧路径保持现有行为不额外回退。
  11. 直接调用 `positiveCheck(hub, ts, workspace, output, deps)` 的旧入口仍返回 `[problems, record]`：按 output 显式给出的 `static_tests` 与 `dynamic_tests`（缺省 `[]`）做字段校验（旧形态空 static 且无补丁仍走豁免/缺字段路径），有补丁时做范围预探路与 `positiveRun` 双验（没有 baseline 日志可读，不做短路强制），通过后设 `positive_gate = true` 并返回 record；不要求 `collectedNodes`。`acceptGatePre` 复用同一套字段/范围/`positiveRun` 实现，不写第二份弱化逻辑。

### B8 提示词、说明与兼容性
- `scripts/hub/worker.md` 的 gate 角色段（战前、热修补）：
  - 写明战前可直接 `from gate_probe import run_capture, run_bun_probe, run_node_test_probe, make_vitest_pipeline`，并给出三类探针各一段 5 行内的标准写法（Bun：`run_bun_probe(...)`；Node：`run_node_test_probe(...)`；Vitest：`pipeline = make_vitest_pipeline(PROBE)` 加用例内 `pipeline.assert_case("…")`）。
  - 禁止再手搓 `bun:test` 字符串替换、禁止用 `marker_present()` 一类提前跳过；说明 `[THEMIS:PROBE_USAGE_ERROR]` 零容忍、短路与业务断言标签含义。
  - 说明 `draft/gate-pre.json` 要填 `static_tests`、`dynamic_tests`、`positive_patch_file`：两表互斥、并集精确覆盖 `--collect-only` 全量参数化 nodeid；动态用例在基线上必须因模块/文件未建或探针短路失败（触发强制补丁），打上哨兵桩后必须跑到真实业务值断言并失败。
  - 说明 `positive.patch` 省时写法：静态片段写实；动态函数只返回固定哨兵假值（如 `-999` / `"__STUB__"`，不抛异常、不写完整算法）；补丁路径必须都在合同 Scope 的 `allowed_modified_files` 或 `allowed_new_files` 里，不得碰 `forbidden_paths` 或 `tests/`。
  - 保留 `contract_md_file`、分步写门槛等既有规矩行；热修补段说明 `static_tests`+`dynamic_tests`+补丁照战前规则交（旧任务热修补豁免保留）。
- `ts/packages/hub/src/constants.ts`：`ROLE_EXTRA_OUTPUT.gate` 更新为含 `static_tests`、`dynamic_tests`、`positive_patch_file` 与新强制补丁判据（删除“无静态断言时 static_tests 写 []、不写补丁”的旧说法）；`QUIZS_WORKTREE_NOTE` 增加门禁可用 `scripts/hub/gate_probe.py`（`conftest.py` 已注入路径）与三类探针的说明。
- `ts/packages/hub/src/prompt.ts`：gate 交差说明一行加入 `dynamic_tests`；`auditParts` 的“门禁端交的正例”一节同时展示 `positive.tests`（static）与 `positive.dynamic_tests`，静态为空但动态非空时不得再说“没有静态断言（static_tests 是空的）”；运行时 `turnPrompt(hub, ts, "gate-sonnet", "<task>-3-gate-pre", ...)` 必须包含 `gate_probe`、`run_bun_probe`、`run_node_test_probe`、`make_vitest_pipeline`、`dynamic_tests`、`positive.patch`、`marker_present`、`__STUB__`、`-999`、`assert_case` 这些令牌。
- 兼容性：旧 T105/T106/T108 门禁、`tests/test_gate_memo.py`、`tests/test_frontend_skip.py`、`tests/test_gate_regex_literals.py`、`ts/packages/hub/test`、`ts/tests/broker`、`ts/packages/contracts/test` 全部保持通过；不改既有测试断言；`tests/conftest.py` 注入只在 `scripts/hub` 存在时生效。R27：改完 `ts/packages/hub/package.json` 后在 `ts` 下跑一次 `bun install --frozen-lockfile` 刷新 `ts/node_modules/.themis-installed`（不改锁文件、不增删依赖）。

## Steps
1. 只读预检：逐项核对 Repository facts 里的文件与符号（尤其 `conftest.py` 的 `_memoized`/`memo_gate_runs`、`positive.ts`/`accept.ts` 现有次序、`turn.ts` 与 `adjudicator.ts` 分支、`gate.json`/`schema.ts`、`worker.md`/`constants.ts`/`prompt.ts`、`vite.config.ts` 的 include）；发现与合同不符立即停止并在报告里写明文件与行号。
2. 新增 `scripts/hub/gate_probe.py`：按 B1–B3 实现常量、异常、`run_capture`、根定位、`run_bun_probe`、`run_node_test_probe`、`make_vitest_pipeline`/`VitestPipelineReport`；Windows 路径用 `Path.resolve().as_uri()` 传 Node reporter，Bun/Node/Vitest 都用磁盘输出/同步信封，临时文件与目录在 `finally` 清理。
3. 修改 `tests/conftest.py`：在顶部导入区之后加入 B1 的条件 `scripts/hub` 路径注入，不改任何既有钩子、正则检查与 memo 逻辑。
4. 新增 `ts/packages/hub/src/positive-mounts.ts`：按 B4 实现 `mountReadonlyNodeModules` 与 `MountedDepsHandle.detachAll()`；在 `ts/packages/hub/package.json` 的 `exports` 加 `"./positive-mounts": "./src/positive-mounts.ts"`；在 `ts` 下执行 `bun install --frozen-lockfile` 刷新安装戳并确认 `git status` 只有 `package.json` 的 exports 变化。
5. 修改 `ts/packages/hub/src/runpd.ts`：按 B6 增强 `kernelPytestEnv(tempRoot?, worktreeRoot?)`，从 `./kernel.ts` 导入 `SCRIPTS_DIR`；更新 `accept.ts` 的 `collectOnly` 与 `positive.ts` 的正例调用传入 worktreeRoot。
6. 按 B5 修改 `scripts/hub/schemas/gate.json`（只加 `dynamic_tests` 与文案，仍 11 关键字、`required` 不变）、`ts/packages/hub/src/turn.ts`（提取 `dynamic_tests`、无条件自动补 `positive_patch_file`）、`ts/packages/broker/src/adjudicator.ts`（gate-pre worker 终局校验把 `draft/gate-pre.json` 三字段拷入 `extra` 过 schema，错类型当场拒）。
7. 按 B7 改造 `ts/packages/hub/src/positive.ts` 与 `ts/packages/hub/src/accept.ts`：收集节点划分、字段校验、源码禁令扫描、先提交+baseline+hollow、再从 baseline 日志判 usage/短路、强制补丁与回退、补丁 scope 预探路、`positiveRun` 挂载/静态全绿/动态哨兵校验、证据存档、旧入口与豁免兼容；新增辅助函数集中在 `positive.ts`，不改 `contract.ts`。
8. 按 B8 同步 `scripts/hub/worker.md`、`ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/prompt.ts`，把三类探针 5 行标准写法、禁令、`dynamic_tests`、哨兵假值与补丁范围规则写进实际提示词链路。
9. 新增测试：`tests/test_gate_probe_helper.py`（B1–B3 的正反例：`run_capture` 签名/4 元组/超时与输出、memo 包装、Bun/Node 的缺模块/缺导出/语法错/同步与异步断言失败/全过/空源码/误引 `bun:test`/0 子用例/顶层 `process.exit(1)`、Vitest 套件崩溃/业务失败/0 匹配/多匹配/通过/清理与 run_capture 缓存接入）、`ts/packages/hub/test/gate-pre-sentinel.test.ts`（B4 防串库实跑与主仓哈希不变、detach 失败/幂等、B5 schema/parse/turn/adjudicator 契约描述、B7 双验拦截与回退、旧 `positiveCheck`/豁免兼容、运行时 gate 提示词令牌）、`ts/tests/broker/gate-pre-schema.test.ts`（B5 Broker 对 `draft/gate-pre.json` 错类型当场拒收、合法通过）。
10. 按实际改动核对并同步 `ts/mutations/hub-*.ts.json` 与四个允许的 `.py.json` 里的真实锚点 `old`（不改 `name`/`file`/`count`/`name` 语义，不删条目）；确认没有触碰非 Scope 文件。
11. 运行 Validation commands（G01 与 V01–V06），记录每条命令、退出码与输出摘要；确认 `git diff` 只在 Scope 内、无依赖/锁文件变化、无 `embedded-assets.ts` 或 `dist/` 改动、无 `__themis_gate_probe_*` 残留。
12. 写执行报告与 state：逐条说明 D01–D10 的证据、偏离（没有就写“无”）、决定与遗留；没有内容的字段写空数组/“无”；遇到合同未定义且必须拍板的行为停止并写明。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t109_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V04（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V05（必要）：`python -m pytest tests/test_gate_probe_helper.py tests/test_gate_memo.py tests/test_frontend_skip.py tests/test_gate_t105_baseline.py -q` · cwd：仓库根 · 超时：1200s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`
- V06（必要）：`python -m pytest tests/test_gate_t106_baseline.py tests/test_gate_t108_baseline.py -q` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`

## Definition of done
- D01：`scripts/hub/gate_probe.py` 的 `run_capture` 参数名严格为 `argv, cwd, timeout, env=None` 且返回 4 元组，磁盘文件接收输出、Windows 超时杀进程树、临时文件清理；被 `conftest.memo_gate_runs()` 包装后仍返回可下标访问的 4 元组；证据：G01、V05；目的：旧门禁缓存协议不崩，Windows 管道不再截断输出。
- D02：Bun、Node test、Vitest 三类探针都能把缺模块/缺导出/语法错/0 子用例/套件转换崩溃归为 `GateProbeShortCircuitError`（`[THEMIS:SHORT_CIRCUIT]`），把进入主体后的真实断言失败归为 `AssertionError`（`[THEMIS:BEHAVIORAL_ASSERT_FAIL]` 与 `__THEMIS_PROBE_RAN__`），把空源码/`bun:test` 误引/选择器 0 或多匹配归为 `GateProbeUsageError`（`[THEMIS:PROBE_USAGE_ERROR]`），全过才返回；Vitest fixture 装配不抛错、`finally` 清理 `__themis_gate_probe_*` 与新建空目录；证据：G01、V05；目的：探针未执行或写错不再冒充业务断言失败。
- D03：`tests/conftest.py` 仅在当前 worktree 存在 `scripts/hub` 时把该目录插到 `sys.path[0]`，旧 memo/frontend skip/regex 检查与复制 conftest 的临时仓库场景零回归；证据：V05；目的：`check --fresh`、`baseline`、`integrate` 不依赖 `kernelPytestEnv` 也能导入探针库。
- D04：`mountReadonlyNodeModules` 让 scratch 的 `@themis/*` 解析到 scratch 自己的 `ts/packages/*`、第三方依赖经 Junction 复用，`detachAll()` 先逆序零穿透摘链接再清空壳目录并校验主仓依赖目录完好，拆卸失败阻止 worktree 删除，主仓源码与依赖 SHA-256 不变；证据：G01、V02；目的：正例副本不串回主仓旧源码、拆卸不删主仓文件。
- D05：`acceptGatePre` 按固定次序完成收集节点精确划分、baseline 与 `hollowBaselineProblems`、usage 零容忍、动态基线短路识别、强制 `positive.patch` 与提交后回退、补丁 Scope 预探路、静态全绿与动态“0 error/0 skip/0 短路/失败均为真实业务 AssertionError/至少 1 条/全绿拒收”双验，并保留 `positiveExempt`、`acceptGatePre(output=null)` 与直接 `positiveCheck` 旧入口；证据：G01、V02；目的：T042/T063 类假阳性被内核当场拦住且旧任务热修补不被误伤。
- D06：`gate.json` 只加 `dynamic_tests` 且仍只用 11 关键字、`required` 仍是 `letter/report/state`；`turn.ts` 提取 `dynamic_tests` 并在 `static_tests` 为空时也自动补 `positive_patch_file`；Broker 在 `mail_send` 当场按 gate schema 拒收 `draft/gate-pre.json` 的错类型字段；证据：G01、V02、V04、V03；目的：门禁交差的字段错误在交差瞬间暴露。
- D07：`kernelPytestEnv(tempRoot?, worktreeRoot?)` 注入 `PYTHONPATH`（`SCRIPTS_DIR/hub` 前置且保留旧值）、`THEMIS_WORKTREE_ROOT` 与 `TT_FRONTEND_TESTS=1`，旧无参/单参调用兼容；修改 `ts/packages/hub/package.json` 后只新增 exports 并刷新安装戳，依赖与锁文件不变；证据：V01、V02、V03、scope；目的：前端门禁在核验中不被静默 skip，新鲜检查树可安装。
- D08：`worker.md`、`ROLE_EXTRA_OUTPUT.gate`、`QUIZS_WORKTREE_NOTE` 与运行时 gate 提示词都含三类探针标准写法、禁令、`dynamic_tests`/哨兵假值/补丁范围规则；受影响变异锚点同步后 `mutation-specs.test.ts` 通过、源码卫生通过；证据：G01、V02、V03、V05；目的：后续门禁端实际按新协议交差。
- D09：T105/T106/T108 门禁、`test_gate_memo.py`、`test_frontend_skip.py`、hub/broker/contracts 测试与 G01 全部退出 0；没有删除、跳过或弱化既有测试；不修改 `desktop/**`、旧门禁、`schema.ts`、`embedded-assets.ts`、`dist/`；证据：G01、V02、V03、V04、V05、V06、review；目的：门禁底座升级零回归且不越界。
- D10：所有修改与新增严格落在 Scope 允许集合内，无依赖/锁文件变化、无临时探针文件残留、oracle 仍只有门禁单文件；证据：scope、review；目的：候选可安全集成且不污染工作区。

## Stop conditions
- 基线、接口、符号或文件与 Repository facts 不符（含 `conftest.py`/`accept.ts`/`positive.ts`/`turn.ts`/`adjudicator.ts`/`gate.json` 形状与描述不一致）。
- 必须修改允许范围之外的文件才能继续，或必须新增/升级依赖、改锁文件、重建 `dist/`、手改 `embedded-assets.ts`。
- 实测 Bun 1.4.2 / Node v24.22.1 / Vitest 2.1.8 / pytest 9.1.1 的输出形态与已核实事实冲突，导致探针分类无法按本合同实现。
- `detachAll()` 发现链接不是符号链接、或真实目录里有非预期内容（立即抛错并停止，不得递归删）。
- 验收要求互相冲突，或出现合同没有定义的业务行为；达到单轮时限。

## Budget
- max_attempts_total: 10（按 task-id 汇总，包括返工版本）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：只读预检 5 分钟、实现 17 分钟、测试与必要检查 12 分钟、最终报告与收尾 6 分钟；总计不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D10，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；没有内容的字段写空数组/“无”。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有 `test_*.py`、`tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 既有用例或 `ts/tests/broker` 既有用例。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261224T003709686584Z-owner-8997b8：

> 6 项外部事实已在本机 Windows 实跑核实，裁决如下，请立即开工 `T109-2-contract`：
>
> 1. Bun 1.4.2 `--preload`：preload 先加载；缺模块(`ResolveMessage`/`ERR_MODULE_NOT_FOUND`)、缺导出(`SyntaxError`)、语法错(`BuildMessage`)及同步/异步 `assert` 失败(`AssertionError`/`ERR_ASSERTION`)均进 `uncaughtException`（退出码 1）；不调 `process.exit(1)` 时 `beforeExit` 仍触发。探针须用进入主体标记区分主体前短路与主体后 `ERR_ASSERTION`，异常监听 `fs.writeSync(2,...)` 后立即 `process.exit(1)`。
> 2. Node v24.22.1 `--test`：`--test-reporter=file:///...` 正常。断言失败 `test:fail` 含 `cause.name="AssertionError"`/`cause.code="ERR_ASSERTION"`；用例内缺模块 `cause.code="MODULE_NOT_FOUND"`；顶层缺模块/语法错/`process.exit(1)` 为 `test:fail` 且 `name===file`、`cause=undefined`；**0 测试文件仍发 `test:pass` 且 `data.name===data.file`**，须排除 `name===file` 合成事件，确保 0 子用例判 `GateProbeShortCircuitError`。
> 3. Windows NTFS Junction（Bun/Node 实测）：`symlinkSync(tgt,link,"junction")` 支持单层及链式；`lstatSync(link).isSymbolicLink()===true`、`isDirectory()===false`；非递归 `rmdirSync` 与 `unlinkSync` 均零穿透，目标文件 SHA-256 不变。
> 4. Vitest 2.1.8 JSON reporter：导入/转换错仍写 JSON（`numTotalTests=0`、`testResults[0].status="failed"`、`assertionResults=[]`、`message` 含错）；用例失败见 `assertionResults` 的 `fullName/status/failureMessages`。**拍板：临时探针放 `<web_dir>/gate-probe/__themis_gate_probe_*`（启动前清 `gate-probe/` 与 `<web_dir>/` 残留，`finally` 删文件与新建空目录），不改 `vite.config.ts`**。
> 5. Python 3.13.16 / pytest 9.1.1：`--collect-only -q` 逐行出完整参数化 nodeid + 末行 `N tests collected`；`-rfE -vv` 的 `short test summary info` 按 `FAILED/ERROR nodeid - Exc: msg` 输出。
> 6. 主仓 `node_modules`：根无；`desktop/web/node_modules` 130 项；`ts/node_modules` 12 项（目录 `.bin/.bun/.vite/@themis/@types`、文件 `.themis-installed`、6 个指向 `.bun/...` 的第三方 Junction）；`ts/node_modules/@themis` 下 14 项均是指向 `ts/packages/*` 的 Junction。挂载跳过普通文件，第三方目录/Junction 建 Junction，`@themis` 按临时副本 `ts/packages/*/package.json` 的 `name` 重绑。
> 7. 过渡断言：不改 `HEAD`，不删 `test_gate_t106_baseline.py::test_transitional_tombstone_module_exists`（当前为绿），T109 不碰该文件及两无关前端过渡用例。

## Tombstone（负空间墓志铭，内核校验注入）

- 已切回干净基线：`7e734300ca131fb23bbaa8db5d7c490e49dc063f`（旧 `## Rework`/`## Retry`/旧 `## Tombstone` 已剥离，工作区从干净基线重新开始）
- 无旧 `rework_chain`（直接基于干净基线重置）
- 墓志铭取证路径：`.agent/mailbox/tasks/T109/evidence/tombstone-20261224T032856110948Z.json`

### 已证伪路径（禁止重走）

- attempt-004（G01）：Bun 临时探针引用了未写入文件的 __MARKER_KEY__，且拼接的 wrapped 字符串未实际使用。；证据原文：「E           gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 无信封 (exit=1): \n__THEMIS_ENVELOPE__:{"__THEMIS_PROBE_RAN__":true,"entered":false,"errorName":"ReferenceError","errorCode":null,"message":"__MARKER_KEY__ is not defined"}\n\n__THEMIS_EXIT_1__\n」
- attempt-004（G01）：Node 自定义 reporter 启动失败，未产生摘要，最简单通过用例被误归为短路。；证据原文：「E           gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_node_test_probe 无摘要 (exit=7):     at async runChain (node:internal/test_runner/runner:1132:7) {
E                 code: 'ERR_INVALID_ARG_TYPE'
E               }」
- attempt-004（V01）：挂载器主仓 node_modules 路径变量声明在错误作用域，且 readdirSync 条目仍未收窄。；证据原文：「packages/hub/src/positive-mounts.ts(133,26): error TS2304: Cannot find name 'mainTsNm'.」
- attempt-004（V05）：B7/B8 与新增测试大量缺失，仅靠注释占位，交付未覆盖合同主体。；证据原文：「ERROR: file or directory not found: tests/test_gate_probe_helper.py


no tests ran in 0.00s」

### 落笔前必读基线代码锚点

（无）

## Rework（返工第 1 轮，内核追加）

- 基线 `2fb257cc5a3d0c60e12eeb692107d1057b8cfb98` 是 attempt-005 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过；上一轮执行报告里没做完的也列在下面。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

    E         {'clean': True, 'packageValue': 2, 'same': True, 'third': 7, 'v': 2}
    E         
    E         Full diff:
    E           {
    E         +     'error': 'Error: detachAll: main repo directory missing after detach: '
    E         +     'C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-uPAdgt\\pytest-of-MrQzs\\pytest-0\\test_dynamic_mounts_rebind_scr0\\fixture\\desktop\\web\\node_modules',
    E         -     'v': 2,
    E         -     'packageValue': 2,
    E         -     'same': True,
    E         -     'third': 7,
    E         -     'clean': True,
    E           }
    
    tests\test_gate_t109_baseline.py:277: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t109_baseline.py::test_dynamic_runtime_gate_turn_prompt - AssertionError: gate_probe
    assert 'gate_probe' in '# 本回合输入（内核）\n\n- 你：gate-sonnet（门禁端）\n- 主任务：T109 Gate Probe\n- 本回合的任务：T109-3-gate-pre\n- 工作目录：C:\\Users\\MrQzs\\AppDat...xpect_missed`，等价改写加 `equivalent`）；交差前用 `bash_exec`（`cwd` 设为 `build/` 或 `tmp/`，通过参数引用 `src/` 文件）把每条 command 跑一遍都要退出 0\n'
    FAILED tests/test_gate_t109_baseline.py::test_static_sentinel_protocol_surface - AssertionError: dynamic_tests
    assert 'dynamic_tests' in '// 第 241 轮（候选 #126 想法②）：战前门禁交的正例。kit_hub.py 的 POSITIVE_* 常量、positive_exempt、positive_fields_problem、positive_scrub、\n...    record.set("contract", pyItem(pyItem(ts, "contract"), "key"));\n    hotfixes.push(record);\n  }\n  return [];\n}\n'
    FAILED tests/test_gate_t109_baseline.py::test_dynamic_run_capture_contract_and_timeout - assert (1 is None)
    FAILED tests/test_gate_t109_baseline.py::test_dynamic_bun_probe_classifies_assertion_short_circuit_and_usage - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe (exit=0, entered=False, error=None/None): __THEMIS_ENVELOPE__:{"__THEMIS_PROBE_RAN__":false,"entered":false,"errorName":null,"errorCode":null,"message":""}
    FAILED tests/test_gate_t109_baseline.py::test_dynamic_mounts_rebind_scratch_packages_and_preserve_main - AssertionError: assert {'error': 'Er...node_modules'} == {'v': 2, 'pac...hird': 7, ...}
      
      Left contains 1 more item:
      {'error': 'Error: detachAll: main repo directory missing after detach: '
                'C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-uPAdgt\\pytest-of-MrQzs\\pytest-0\\test_dynamic_mounts_rebind_scr0\\fixture\\desktop\\web\\node_modules'}
      Right contains 5 more items:
      {'clean': True, 'packageValue': 2, 'same': True, 'third': 7, 'v': 2}
      
      Full diff:
        {
      +     'error': 'Error: detachAll: main repo directory missing after detach: '
      +     'C:\\Users\\MrQzs\\AppData\\Local\\Temp\\themis-check-pytest-uPAdgt\\pytest-of-MrQzs\\pytest-0\\test_dynamic_mounts_rebind_scr0\\fixture\\desktop\\web\\node_modules',
      -     'v': 2,
      -     'packageValue': 2,
      -     'same': True,
      -     'third': 7,
      -     'clean': True,
        }
    5 failed, 4 passed in 3.56s

- V05：退出码 4 ≠ 期望 0; 输出未匹配 [1-9]\d* passed

    ERROR: file or directory not found: tests/test_gate_probe_helper.py
    
    
    no tests ran in 0.00s

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D02（not_done）：探针分类逻辑未完整实现
- D05（not_done）：双验闭环未实现
- D06（not_done）：turn.ts/adjudicator.ts 更新未完成
- D08（not_done）：提示词更新未完成
- D09（not_done）：测试文件未创建
- D10（not_done）：变异锚点未同步
- 限制：时间不足，未能完成 B5-B8 的完整实现
- 限制：未能运行 Validation commands 验证改动
- 另有 2 项从略，见上一轮的执行报告。


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：内核判定 strictlyDecreasingFailures=true 且 hasRegression=false；attempt-005 的 6 个范围内文件包含可复用的探针、挂载器、schema 与注入基础，主体仍未完成但无需推倒，故保留返工链并在候选上补齐，避免再次从零实现。
- 已证伪路径（禁止重走）：
  - attempt-005（G01）：把主体标记拼接在静态 import 之前，导致正确 Bun 源码未进入主体而误报短路。（证据：E           gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe (exit=0, entered=False, error=None/None): __THEMIS_ENVELOPE__:{"__THEMIS_PROBE_RAN__":false,"entered":false,"errorName":null,"errorCode":null,"message":""}）
  - attempt-005（G01）：run_capture 超时后未按合同返回 None，破坏四元组协议。（证据：>           assert timed[0] is None and timed[1] is True and isinstance(timed[3], float)
E           assert (1 is None)）
  - attempt-005（G01）：detachAll 对主仓本不存在的 desktop/web/node_modules 误报拆卸失败。（证据：Left contains 1 more item:
  {'error': 'Error: detachAll: main repo directory missing after detach: ）
  - attempt-005（V05）：只交付基础设施，未创建合同要求的新增测试，V05 无法运行。（证据：ERROR: file or directory not found: tests/test_gate_probe_helper.py


no tests ran in 0.00s）
