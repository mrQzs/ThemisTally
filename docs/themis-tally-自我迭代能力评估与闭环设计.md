# ThemisTally 自我迭代能力评估与闭环设计（R1 + R2）

- **评估基线**：`d:\Code\TT\ThemisTally`（`HEAD a32459e8`，已合入 `90b500f7` 的 R0–R4 与 IT-01～IT-09 及 `a32459e8` 的桌面端优化）
- **仓库边界声明**：所有分析、代码修改、文档、测试与运行验证均严格限定在 `d:\Code\TT\ThemisTally` 仓库内完成，不依赖、不读取、不修改、不回退到独立的 `d:\Code\TT\Quizs` 仓库。

---

## 一、R1：自我迭代现状评估与能力缺口清单

### 1.1 明确结论

**当前不能（以基线 `HEAD a32459e8` 为准）。**

`d:\Code\TT\ThemisTally` 在基线 `a32459e8` 下已经具备“围绕单一人工创建主任务执行 7 端流水线与内核热重启”的半自动能力，但**无法以自身为目标实现多轮自动闭环自我迭代**（即自动发现/生成改进任务、连续推进第 $1 \dots N$ 轮、校验并进入下一轮）。

### 1.2 基线已具备的基础能力

1. **单任务七端自治流水线（`@themis/hub`）**：
   - 在人工通过 `themis hub task new` 或工作台创建主任务 `TNNN` 后，`Engine`（`ts/packages/hub/src/engine.ts:137`）与 `cmdRun`/`supervise`（`ts/packages/hub/src/runner.ts:264,793`）可编排 `L2`（9 阶段 `1-plan` → `7-audit-post`）或 `L1`（`2-contract` → `5-exec` → `6-gate-post` → `7-audit-post`）流转，并通过 `finalize()`（`ts/packages/hub/src/land.ts:144`）落地提交。
2. **内核代码指纹与自举重启钩子（`ts/packages/hub/src/runner.ts`）**：
   - `codeFingerprint()`（`:160`）、`kernelDirty()`（`:189`）、`refuseDirtyKernel()`（`:206`）、`EXIT_RESTART = 75`（`:45`）和 `spawnRunner()`（`:229`）可在源码运行模式下检测内核 TS/模板变更并在两步之间退出或重拉新进程。
3. **模型、认证与配置中心（`@themis/config`、`@themis/quizs-auth`、`@themis/quizs-providers`）**：
   - R1–R4 已打通 API 提供方（`deepseek`、`minimax`、`glm`、`stepfun`）、OAuth/setup-token 订阅账号（`claude-sub`、`codex-sub`）、5 维智能角色匹配（`ts/packages/config/src/matcher.ts`）、`config role apply-all`、`config doctor` 与 `--global` 全局配置中心。
4. **离线 Worker 测试替身（`@themis/quizs-providers`、`@themis/quizs-core`）**：
   - `FakeProvider`（`ts/packages/quizs-providers/src/fake.ts:32`）、`LoopbackSseProvider`（`ts/packages/quizs-providers/src/loopback-sse.ts`）与 `runWorkerV2`（`ts/packages/quizs-core/src/worker-run.ts:195-217`）在 `bundle.test_mode === true` 且 `NODE_ENV !== "production"` 下支持无外部模型通信的端到端执行验证。
5. **桌面端单次触发工作台（`@themis/ui`、`desktop/web`）**：
   - `hubWorkflowRoutes`（`ts/packages/ui/src/hubworkflowroutes.ts:189`）提供 `POST /api/v1/hub/tasks` 与 `POST /api/v1/hub/run`（单次调度），`HubStatusPage.tsx`（`desktop/web/src/pages/HubStatusPage.tsx`）提供“新建主任务…”与“启动 Hub 调度”。

### 1.3 逐项能力缺口清单（G1–G8）

| 编号 | 缺失/阻塞能力 | `d:\Code\TT\ThemisTally` 中的实际代码/流程依据 | 对自我迭代闭环的影响 |
|---|---|---|---|
| **G1** | **缺少自动发现与生成改进任务的能力** | `ts/packages/hub/src/commands.ts:228`（`cmdTaskNew` 仅接受人工输入）；`ts/packages/hub/src/engine.ts:174-187`（`Engine.step` 仅消费既有信箱信件）；`ts/packages/hub/src/runner.ts:329,842`（`runnerMayIdleExit` 在无待办信件后直接空闲退出）；`scripts/hub/coordinator.md:31`；`workflows/*.json`（仅 `REFERENCE_ONLY`）；`plugins/*`（`offline-reference`）。 | 任务只能由人工通过 `hub task new` 或界面输入；邮箱清空后 `hub run` 即退出，TT 无法扫描自身仓库并合成第 $r+1$ 轮改进任务。 |
| **G2** | **缺少跨轮次的多轮闭环控制器** | `ts/packages/hub/src/runner.ts:264-343`（`cmdRun`）、`:793-865`（`supervise`）。 | 仅有单轮信箱消费循环，缺乏外层轮次状态机来串联 `发现任务 -> 注册主任务 -> 执行 Hub 轮次 -> 轮后验证门禁 -> 传递轮次记忆 -> 启动下一轮`，也无法跨轮接管 `EXIT_RESTART = 75`。 |
| **G3** | **内核 TS 硬编码自保护阻塞自修改目标** | `ts/packages/dispatcher/src/patterns.ts:23-28`（`KERNEL_TS_PROTECTED`）；`ts/packages/dispatcher/src/kernel-config.ts:75-79`（`kernelProtectedPaths` 在 `sameDir(root, kitRoot)` 为真时无条件锁定内核目录）；`ts/packages/dispatcher/src/contract-plan.ts:125-236`；`ts/packages/dispatcher/src/prepare.ts:307-331`；`ts/packages/dispatcher/src/collect.ts`；`ts/packages/dispatcher/src/run-quizs.ts:209,262`；`ts/packages/hub/src/turn.ts:797-804`；`ts/packages/broker/src/adjudicator.ts:99-123,1251-1264`（`isWriteProtected`）。 | 当 TT 以自身（`d:\Code\TT\ThemisTally`）为目标仓库时，`sameDir(repo.root, kitRoot)` 恒为 `true`；合同校验拒绝任何修改 `ts/packages/**` 的合同，`BrokerAdjudicator` 拦截对 `ts/packages/**` 的 `fs_write`/`fs_patch`，无法实施自身 TS 源码改进。 |
| **G4** | **合同校验、提示词与战后门禁硬绑定 Python/`pytest`** | `ts/packages/hub/src/contract.ts:405-445`（`contractRequirements` 强制要求 `tests/test_gate_<t>_baseline.py` 的 `expect_on_base: "fail"` 与 `regressionGates`）；`ts/packages/hub/src/prompt.ts:643-695`（`contractParts`/`gateParts` 要求 `python -m pytest` 与 `whitebox.py`）；`ts/packages/hub/src/constants.ts:195-205`（`ROLE_EXTRA_OUTPUT.gate`）；`ts/packages/hub/src/gatepost.ts:291`（`acceptGatePost`）；`ts/packages/hub/src/accept.ts`；`ts/packages/hub/src/sweep.ts`。而 `ts/package.json` 使用 `bun test`，`desktop/web/package.json` 使用 `vitest`。 | 即使处于 `L1` 轻量模式，合同检查、提示词与 `6-gate-post` 仍强制依赖 Python `whitebox.py` 与 `pytest`，导致纯 TS/Bun 自我迭代任务在进入执行前即被合同校验或门禁卡死。 |
| **G5** | **缺少 6 端 Hub 模型就绪门禁与 Hub/Dispatcher 离线闭环验证接缝** | `ts/packages/config/src/roles-probe.ts:418-436`（`doctor` 仅检查 `roles` 的 4 个角色，忽略 `hub_roles` 全部 6 个岗位）；`ts/packages/dispatcher/src/quizs.ts:122-148`（`quizsLiveFiles`）；`ts/packages/hub/src/turn.ts:685-721`；`ts/packages/dispatcher/src/run-quizs.ts:679,743` 强制要求 3 个 live 文件/环境变量或实时订阅账号。 | 启动前无法精确识别哪个 `hub_roles` 岗位缺少凭据/配置；同时缺少面向自动化测试的生产级 `EngineRunner`/`SelfIterateDriver` 接缝，无法在无外部模型下验证连续多轮闭环。 |
| **G6** | **缺少持久化的多轮状态、`.gitignore` 隔离、预算/收敛/失败守卫与干净仓库/轮后门禁** | `ts/packages/hub/src/mailbox.ts:33-56`（仅保存单任务级 `tasks`）；`ts/packages/hub/src/spend.ts`（仅单任务级花费上限）；`.gitignore:1-31`（仅枚举特定 `.agent/*` 子目录，未忽略 `.agent/self-iterate/`）。 | 缺少 `.agent/self-iterate/` 持久化状态与 JSONL 事件流、并发锁、连续失败上限、总美元/Token/墙钟上限、无候选收敛停止、重复候选抑制、`git status --porcelain` 干净检查、轮后回归门禁及 `--resume` 接续。 |
| **G7** | **缺少自我迭代的 CLI、本地 HTTP 服务与桌面端工作台入口** | `ts/packages/cli/src/main.ts:166-213`；`ts/packages/ui/src/hubworkflowroutes.ts`；`ts/packages/ui/src/jobs.ts:17`；`desktop/web/src/pages/HubStatusPage.tsx`。 | 用户无法通过 `themis self-iterate ...`、`/api/v1/self-iterate/*` 或桌面端工作台查看就绪度、扫描候选改进项并启停多轮自我迭代。 |
| **G8** | **缺少 `docs/` 下权威的自我迭代评估与闭环设计文档** | `docs/`（既有 `themis-tally-3.0-r0-r4-改造报告.md` 与 `themis-tally-功能缺口与迭代规划分析.md` 均未系统评估自我迭代闭环能力）。 | 缺少集中说明当前能力结论、代码依据、补齐方案与模型配置后启动流程的工程交付文档。 |

---

## 二、R2：多轮自动闭环自我迭代补足设计与实现

针对 G1–G8 全部缺口，按 `ThemisTally` 现有 TS 工作区（`@themis/config`、`@themis/dispatcher`、`@themis/hub`、`@themis/cli`、`@themis/ui`）与桌面端（`desktop/web`）生产标准完成闭环补齐：

### 2.1 内核自修改双钥匙安全策略与 TS 原生 `L1`/`contract_checks` 门禁（补齐 G3、G4）

1. **配置 Schema 扩展（`ts/packages/config/src/validate.ts`、`commands.ts`）**：
   - 新增可选配置节 `self_iterate`（省略时保持完全向后兼容，缺省 `enabled: false`、`allow_kernel_modification: false`、`default_tier: "L1"`、`max_rounds: 3`、`max_consecutive_failures: 2`、`total_cap_usd: null`、`total_cap_tokens: null`、`max_wall_seconds: 7200`、`post_round_checks: string[]`），通过 `checkSelfIterate`（`validate.ts:311-365,395`）校验子键合法性与类型边界。
2. **双钥匙授权解锁内核 TS 修改（`dispatcher` + `hub`）**：
   - 默认 `protectKernelTs` 在所有路径保持 `true` 不变；`PROTECTED_PATTERNS`（`.agent/**`、`.claude/**`、`.agents/**`、`**/AGENTS.md`、`plugins/decisions/**` 等）与 `extra_protected_paths`、`scope.forbidden_paths`（`gatePattern(ts)`）在任何模式下**绝对受保护**；既有 `ts/mutations/*.ts.json` 变异锚点保持不变。
   - 仅当**同时满足两把钥匙**时才对特定任务放行 `KERNEL_TS_PROTECTED`：
     - **Key 1（合同声明）**：任务合同显式包含 `allow_kernel_self_modify: true`（`ts/packages/dispatcher/src/contract.ts` 解析并核对 MD Identity 与 JSON 一致性）。
     - **Key 2（仓库配置授权）**：生效仓库配置中 `self_iterate.allow_kernel_modification === true`（`ts/packages/dispatcher/src/contract-plan.ts:111` `effectiveAllowKernelConfig(repo)`）。
   - `TurnRunner.run`（`ts/packages/hub/src/turn.ts:737-740,804`）进一步把 `protectKernelTs: false` **严格限制在 `5-exec` 执行阶段**，协调人、规划、合同、门禁与审核阶段始终保持 `protectKernelTs: true`。
3. **TS 原生 `L1` / `contract_checks` 战后验证（无 Python/`pytest` 依赖）**：
   - `ts/packages/hub/src/taskstate.ts` 与 `commands.ts` 为主任务增加可选 `allow_self_modify` 与 `gate_post_mode`（`"whitebox_mutate" | "contract_checks"`）。
   - 从 `runexec.ts` 抽出无环叶子模块 `ts/packages/hub/src/contract-checks.ts`（导出 `attemptContract`、`runContractChecks`、`checkLabel`、`checksLog`），消除 `runexec <-> gatepost` 循环依赖。
   - 当 `gate_post_mode === "contract_checks"` 时，`contract.ts`、`prompt.ts`、`constants.ts` 与 `gatepost.ts`（`acceptGatePostContractChecks`，`ts/packages/hub/src/gatepost.ts:199`）跳过对 `tests/test_gate_<t>_baseline.py` 和 Python `whitebox.py` 的强约束，直接在 `post-<attempt>` 隔离工作树中以 `setup + required checks`（例如 `bun run typecheck`、`bun test`）完成只读验收并产出 `gate_post` 记录。

### 2.2 改进任务自动发现与合成（补齐 G1）

- **`ts/packages/hub/src/self-discover.ts`**：
  - 定义 `SelfIterateCandidate` 结构（包含基于 `sha256` 的稳定 `id`、`slug`、`title`、`tier`、`priority`、`category`、`target_files`、`allow_kernel_self_modify`、`brief`、`source`、`rationale`）。
  - `scanSelfIterateCandidates(repoRoot, options)` 严格限定在 `repoRoot` 内且仅引用已提交至 `HEAD` 的仓库相对路径（防止符号链接逃逸或外部仓库路径污染，并确保 `cmdTaskNew` 的 `uncommittedReferences()` 校验通过），自动识别缺失测试覆盖的包、可操作 `TODO:`/`FIXME:` 标记、配置/文档漂移信号，并结合历史已尝试 ID 与活跃主任务目标文件去重排序。
  - `discoverSelfIterateCandidates(ctx, driver?)` 支持模型规划辅助发现与确定性扫描的合并、校验和兜底。

### 2.3 六端模型就绪门禁与离线闭环验证接缝（补齐 G5）

- **`ts/packages/hub/src/self-readiness.ts`**：
  - `checkSelfIterateReadiness(repoRoot, options?)` 在不修改 `.agent/mailbox/` 的只读前提下，逐项校验：
    1. Git 仓库有效性及非游离 `HEAD`；
    2. 全部 6 个 `hub_roles`（`coordinator`、`planner`、`contract`、`gate`、`audit`、`exec`）绑定及 `hub_roles.exec.profile === roles.execution.profile` 一致性；
    3. `quizs` 运行时与 Windows 原生组件（`worktree-runner.exe`、`worktree-fs.exe`、`broker-pipe.exe`）；
    4. 按提供方类型核验实时凭据：订阅模式（`claude-sub`、`codex-sub`）校验 `AccountStore` 状态非 `expired`/`missing_secret`；API 模式（`deepseek`、`minimax`、`glm`、`stepfun`）严格对齐 `quizsLiveFiles`（同时要求 `plan.json`、`profile.json`、`qualification.json` 三件齐全或对应环境变量齐全且 `QUIZS_PROFILE_IDS` 匹配）。
  - 未配置实时模型时返回 `ready: false`、`mode: "unconfigured"` 及具体可执行的 `next_steps` 修复命令，并在 `start` 时以 `EXIT_BLOCKED (3)` 快速失败而不破坏工作区。
- **双层离线验证接缝（`SelfIterateDriver`）**：
  - 支持注入 `EngineRunner` 测试替身驱动真实 `Hub` + `Engine` + `finalize` + Git `HEAD` 前进完成至少 2 轮连续闭环；同时支持以 Broker v2 + `LoopbackSseProvider`/`FakeProvider` 校验内核自修改边界。

### 2.4 多轮闭环控制器与持久状态守卫（补齐 G2、G6）

- **`.gitignore` 与 `.agent/self-iterate/` 持久化布局**：
  - 在 `.gitignore` 新增 `.agent/self-iterate/`，保证状态文件不污染 `git status --porcelain`。
  - `.agent/self-iterate/state.json`（`schema_version: "themis.self-iterate.v1"`）、`events.jsonl`（全生命周期审计事件流）、`.lock`（`DirLock` 并发互斥锁）与 `.stop`（原子停机信号文件）。
- **闭环状态机（`ts/packages/hub/src/self-iterate.ts`）**：
  - 入口先检查 `.lock`、`git status --porcelain` 干净工作区守卫（除非 `--allow-dirty-repo`）及 `checkReadiness`；
  - 每轮执行 `停止信号/预算/连续失败守卫 -> 发现候选（无新候选即以 converged_no_candidates 正常收口） -> 分配单调 TNNN -> 记录 base_head 与 pre_fp -> cmdTaskNew -> 子进程运行 themis hub run --task TNNN（捕获 EXIT_RESTART = 75 重试直至任务脱离 active） -> 轮后验证门禁 verifyPostRound`；
  - 若本轮落地改变了 `codeFingerprint(repoRoot)`，自动落盘 `state.json`、释放 `.lock` 并以 `--resume` 拉起新进程，确保第 $r+1$ 轮加载最新 TS 模块。

### 2.5 CLI、本地 HTTP 服务与桌面端工作台入口（补齐 G7、G8）

1. **CLI（`ts/packages/cli/src/main.ts`）**：
   - `themis self-iterate readiness [--repo <DIR>] [--json]`
   - `themis self-iterate discover [--repo <DIR>] [--limit N] [--json]`
   - `themis self-iterate start [--repo <DIR>] [--max-rounds N] [--tier L1|L2] [--max-failures N] [--cap-usd F] [--cap-tokens N] [--max-wall-seconds N] [--allow-kernel-modify] [--allow-dirty-repo] [--allow-dirty-kernel] [--resume] [--dry-run] [--json]`
   - `themis self-iterate status [--repo <DIR>] [--json]`
   - `themis self-iterate stop [--repo <DIR>] [--json]`
2. **本地 HTTP 服务（`ts/packages/ui`）**：
   - `ts/packages/ui/src/jobs.ts`：在 `ExtendedJobKind` 中新增 `"self-iterate"`，并在 `JobTable.create` 中强制执行 `"self-iterate"` 与 `"hub-run"` 的互斥校验（任一方处于 `queued | running` 时抛出 `JobConflictError`，路由返回 `409 Conflict`）。
   - `ts/packages/ui/src/hubworkflowroutes.ts`：在 `POST /api/v1/hub/run` 增加 `findActive("self-iterate")` 检查与 `JobConflictError` 捕获。
   - `ts/packages/ui/src/selfiterateroutes.ts`：定义 `SELF_ITERATE_JOB_SECONDS = 10_800` 与 `SELF_ITERATE_TIMEOUT_SECONDS = { status: 30, discover: 120, stop: 30 }`（单位均为秒），挂载 `GET /api/v1/self-iterate/status`、`POST /api/v1/self-iterate/discover`、`POST /api/v1/self-iterate/start`（返回 `201 Created` 八键 `JobView`）、`POST /api/v1/self-iterate/stop`；全部经认证 + CSRF + 非全局模式校验（全局模式 `repo === null` 返回 `409`）。
   - `ts/packages/ui/src/server.ts`：挂载 `selfIterateRoutes` 并纳入 `kernelAnsweredRoutes` 以豁免 Bun 请求空闲超时。
3. **桌面端工作台（`desktop/web`）**：
   - `desktop/web/src/api.ts` 与 `desktop/web/src/mock/hub-self-iterate.ts`：提供 `getSelfIterateStatus`、`discoverSelfIterate`、`startSelfIterate`、`stopSelfIterate` 强类型接口与完整 mock 夹具支持。
   - `desktop/web/src/components/SelfIteratePanel.tsx` 与 `desktop/web/src/pages/HubStatusPage.tsx`：基于既有设计令牌与组件库（`Card`、`Button`、`Tag`、`Banner`）展示 6 端就绪徽标、阻塞提示与下一步指引、多轮进度/花费/历史列表、候选改进任务扫描清单以及启停与作业取消控制，同时不改变 `HubStatusPage` 原有表格、按钮与首屏单次读契约。

---

## 三、用户配置模型后的启动与使用指南

当用户在 `d:\Code\TT\ThemisTally` 中准备好模型凭据后，按以下步骤即可直接启动多轮自动闭环自我迭代：

### 3.1 配置模型凭据与角色绑定

1. **订阅模型方式（`claude-sub` / `codex-sub`）**：
   ```powershell
   themis auth login --provider claude-sub --account claude-default
   themis config profile add claude-opus --runtime quizs --model claude-opus-4-20250514 --account claude-default
   ```
2. **API 模型方式（`deepseek` / `minimax` / `glm` / `stepfun`）**：
   - 完成对应提供方 `quizs` live 资格文件（`.agent/mailbox/quizs-live/<provider>/{plan.json,profile.json,qualification.json}` 或配置 `QUIZS_LIVE_PLAN` / `QUIZS_PROVIDER_PROFILE` / `QUIZS_QUALIFICATION` 环境变量）与 profile 登记。
3. **绑定 6 个 Hub 岗位（且保证 `hub_roles.exec.profile === roles.execution.profile`）**：
   ```powershell
   themis config role match --scope all --apply
   # 或手工绑定指定岗位（位置参数）：
   themis config hub set exec <exec_profile_id>
   themis config role set execution <exec_profile_id>
   ```
   > 说明：若用户先通过 `--global` 在全局配置中心完成认证与角色/profile 绑定，在仓库未单独配置 `hub_roles` 时 `checkSelfIterateReadiness` 会只读回退读取全局配置；如需将全局配置显式合并写入目标仓库 `.agent/dispatch.config.json`，可执行 `themis install <repo> --merge-global prefer-global`。
4. **（可选）若允许自我迭代修改 `ts/packages/**` 内核源码，启用双钥匙 Config 授权**：
   ```powershell
   themis config set self_iterate.enabled true
   themis config set self_iterate.allow_kernel_modification true
   themis config validate --json
   ```

### 3.2 启动与监控多轮自我迭代

1. **就绪检查与候选扫描**：
   ```powershell
   themis self-iterate readiness --json
   themis self-iterate discover --limit 10 --json
   ```
2. **启动多轮自动闭环**（支持 `L1` TS 原生模式或 `L2` 完整 9 阶段）：
   ```powershell
   themis self-iterate start --max-rounds 3 --tier L1 --allow-kernel-modify --cap-usd 15 --json
   ```
3. **查看进度或安全请求停止**：
   ```powershell
   themis self-iterate status --json
   themis self-iterate stop --json
   ```
4. **桌面端操作**：打开“七端与信箱”标签页，在底部“多轮自动闭环自我迭代”卡片中点击 **检查就绪状态** / **发现改进任务** / **启动自我迭代**，运行中可通过 **请求停止**（当前轮安全完成后停机）或 **取消作业** 进行控制。
