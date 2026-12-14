# ThemisTally（参验）全模块功能缺口与迭代规划分析

> **文档性质**：内部工程与产品迭代规划分析报告  
> **代码基线**：`d:\Code\TT\ThemisTally`（`HEAD = 3e9e1a2a`，叠加分析前工作区快照中未提交的 R0–R4 改造改动：`60` 个 `modified` 文件 + `20` 个 `untracked` 条目，不含本分析报告本身）  
> **验证声明**：工作区 R1–R4 改造及部分构建产物目前**尚未执行全量生产门禁回归验证**（`docs/themis-tally-3.0-r0-r4-改造报告.md` 第 435 行明确声明待补录），本报告对工作区改动统一标注为「R1–R4 工作区待验态」，不将未跑批的测试声明为已通过。  
> **路径标注约定**：本报告中未加特殊后缀的反引号路径均已在当前仓库磁盘核验存在；历史已删除路径加注 `[历史已移除]`，运行期/用户目录路径加注 `[运行态路径]`，规划建议新增的路径或包加注 `[拟新增]`。
>
> **2026-12-14 执行收口附注（不改写下文历史基线快照）**：下文第一至第四章完整保留分析时点（`HEAD = 3e9e1a2a` + R0–R4 待验快照）的原始事实基线。截至 2026-12-14，路线图 **IT-01～IT-09** 及评审裁决 **Decision A2**（修订 OAuth 设计规范并落地显式风险提示、零外部凭据采集与有界 `429`/`529`/`5xx` 退避）与 **Decision A3**（明文界定 102 份冻结 Python 门禁基准、`quizs-shadow`、7 个 `offline-reference` 插件与 3 份 `REFERENCE_ONLY` 工作流的归档保留边界、不删除历史基准）均已完成实现与文档对齐，详见文末「[2026-12-14 收口附注](#2026-12-14-迭代执行与裁决收口附注)」。

---

## 基线文档清单

本报告依据仓库当前源码实态，并与以下核心工程与规划文档逐项交叉核对：

1. 项目总览与历史变更：`README.md`、`CHANGELOG.md`、`AGENTS.md`、`AGENT_LEARNINGS.md`
2. 架构与目标规范：`设计文档_修订完整版.md`（THEMIS-DESIGN-002 v2.1）、`证明文档_修订完整版.md`（THEMIS-PROOF-002 v2.0-review）、`docs/themis-tally-3.0-四端分层解耦架构.md`、`docs/themis-tally-3.0-r3-七端与信箱.md`
3. 子系统设计与需求规格：`docs/quizs-cli-设计文档.md`、`docs/quizs-cli-TT需求规格.md`（`QUIZS-REQ-001`）、`docs/themis-tally-3.0-模型配置.md`、`docs/themis-tally-3.0-桌面端.md`、`docs/themis-tally-3.0-桌面端-UI设计.md`、`docs/Themis Tally UI设计/Themis Tally · 开发交接：设计决策汇总.md`
4. 改造交付与实战复盘：`docs/themis-tally-3.0-r0-r4-改造报告.md`、`docs/优化.md`、`docs/实际问题/协调端.md`、`docs/实际问题/规划端.md`、`docs/实际问题/合同端.md`、`docs/实际问题/审核端.md`、`docs/实际问题/执行端.md`、`docs/实际问题/门禁端.md`、`docs/实际问题/决策端.md`

---

## 一、总体架构现状与产品定位总览

### 1.1 系统全景架构与核心定位

**ThemisTally（参验）** 是一套面向本地软件工程任务的**受控多角色确定性编排系统**。经过第 ⑥ 步（提交 `80e4d28c`）全量去 Python 化迁移后，现役系统完全运行在 **Bun（`bun@1.4.2`）+ TypeScript（`typescript@6.0.3`）** 单一工作区之上（`ts/package.json` 共 `16` 个工作区包），配合 Win32 C++ 原生隔离辅助程序（`native/windows/`）编译产出 `dist/themis.exe`、`dist/quizs.exe` 及 Windows NSIS 桌面安装包（`desktop/installer/`）：

- **内核与调度层（`ts/packages/dispatcher`、`ts/packages/hub`、`ts/packages/config`、`ts/packages/cli`）**：负责三方分工调度、任务合同冻结（`prepare`）、独立 Worktree 执行（`run`）、机械门禁 G0–G6（`check` / `mutate`）、统计核验（`verdict`）与七端 Hub 9 阶段接力状态机（`1-plan` → `7-audit-post`）。
- **受控工人运行时与 Broker v2（`ts/packages/quizs-*`、`ts/packages/broker`、`native/windows/`）**：以 `BrokerKernel` + Named Pipe + Win32 Job Object/NTFS 句柄隔离驱动 `quizs worker run --launch-fd <N>`，强制所有模型可见行为收敛至 7 个受控工具（`fs_read`、`fs_list`、`fs_write`、`fs_patch`、`bash_exec`、`state_record`、`mail_send`）。
- **本地控制面与桌面端（`ts/packages/ui`、`desktop/shell`、`desktop/web`、`desktop/installer`）**：`themis.exe ui` 在 `127.0.0.1` 暴露只读视图、SSE 实时事件流、异步作业与双步确认配置写入接口；Electron 外壳与 React 管理台提供可视化监控、凭据管理与配置能力。

### 1.2 三层基线状态总览

| 基线层级 | 涵盖范围 | 当前状态判定 | 典型代表与关键事实 |
| :--- | :--- | :--- | :--- |
| **已提交稳定态（`HEAD = 3e9e1a2a`）** | 第 ⑥ 步去 Python 化、Broker v2 主路径切换、七端 Hub 244 轮状态机、Win32 原生沙箱、桌面端 1.0.0 壳层与开箱接入 | **已落地并有历史基线提交** | `ts/packages/dispatcher/src/run.ts` 与 `ts/packages/hub/src/turn.ts` 强制走 `BrokerKernel`；`dist/themis.exe` 与 `dist/quizs.exe` 独立打包；`ts/packages/ui/` 具备 29 条只读路由与 19 个双步写动作 |
| **工作区未提交待验态（R1–R4，分析前工作区快照：`60` `M` / `20` `??`）** | R1 订阅账号接入（`claude-sub` / `codex-sub`）、R2 单模型多岗复用与并发桶隔离、R3 5 维角色模型自动匹配、R4 无仓库全局配置模式 | **源码已写入，全量门禁待验证** | `ts/packages/quizs-auth/src/oauth.ts`、`ts/packages/quizs-providers/src/subscription-routes.ts`、`ts/packages/config/src/matcher.ts`、`ts/packages/config/src/global-store.ts`、`ts/packages/ui/src/accountroutes.ts`、`desktop/web/src/pages/AccountsSection.tsx` 等尚未提交且未完成全量跑批与变异覆盖补齐 |
| **规划未实现与可改进态** | 对照 `设计文档_修订完整版.md`、`docs/quizs-cli-设计文档.md`、`docs/themis-tally-3.0-桌面端.md` 与外部竞品找出的缺口 | **尚未实现或存在结构性债务** | `quizs bridge serve`、TUI 交互终端、第 9 章缓存工程、`fs_search`、MCP/Hooks/Subagents、自动压缩（TQ-32）、macOS/Linux 沙箱、12 个 Tier 2 Provider、UI 发起主任务/流水线、`mailbox` 与 `control.db` [运行态路径] 单一权威写入收敛等 |

---

## 二、分模块功能缺口与改进点详析

> 本章各节严格区分「**已落地基线**」与「**尚未实现 / 可改进缺口**」，所有路径与符号均经源码逐一核验。

### 2.1 核心调度器与七端 Hub（`dispatcher` / `hub` / `scripts/hub`）

#### 已落地基线
- **生产主路径全量切入 `quizs` + Broker v2（`HEAD 3e9e1a2a`）**：
  - `ts/packages/config/src/roles-check.ts`（第 31–49 行）将 `HUB_POST_ADAPTERS` 全部 6 个可配岗位（`coordinator`、`planner`、`contract`、`gate`、`audit`、`exec`）收窄为仅允许 `["quizs"]`，`ADAPTERS` 中仅 `"quizs"` 拥有 `headless_roles: ["execution", "contract"]`，且 `checkHubRoles`（第 351–353 行）显式拒绝已下线的 `fallback` 字段。
  - `ts/packages/dispatcher/src/run.ts`（第 58–83 行）拦截所有非 `"quizs"` 适配器，统一委托 `ts/packages/dispatcher/src/run-quizs.ts`（第 210–265 行）打开 `BrokerKernel.open` 并调用 `kernel.launchWorker`；`ts/packages/hub/src/turn.ts`（第 743–796 行）同样经由 `BrokerKernel` 启动工人进程并校验 `mail_send` 终结交付。
- **9 阶段固定接力与基本任务依赖（`HEAD 3e9e1a2a`）**：
  - `ts/packages/hub/src/constants.ts`（第 33–85 行）固化 `STAGES`（`1-plan` → `2-contract` → `3-gate-pre` → `3j-jev` → `4-audit-pre` → `5-exec` → `6-gate-post` → `6j-jev` → `7-audit-post`）及 `DEPENDS` / `ROUTINE_NEXT`；`ts/packages/hub/src/commands.ts`（第 210–244、318–355 行）支持 `--after` 声明主任务阻塞依赖。
  - `ts/packages/hub/src/prompt.ts`（第 361–422 行）对 `scripts/hub/worker.md` 第 §0 节按 `<!-- 角色:x -->` 标记执行模板段裁剪。
- **订阅账号透传与单模型复用（R1–R4 工作区待验态）**：
  - `ts/packages/hub/src/bindings.ts`、`ts/packages/hub/src/turn.ts` 与 `ts/packages/dispatcher/src/executor.ts` 扩展支持可选 `account` 字段透传与 `providerPermitScope` 并发排队，兼容不含 `account` 的历史 `binding-v<N>.json` [运行态路径]。

#### 尚未实现 / 可改进缺口

1. **`.agent/control.db` [运行态路径] 与 `.agent/mailbox/ledger/state.json` [运行态路径] 双真源割裂，且多处裸写 SQLite**：
   - **依据**：`ts/packages/broker/src/launcher.ts`（第 647–652 行，`BrokerKernel.open` 启动路径）仅在 `tasks` 表为空时调用一次 `ts/packages/broker/src/control-db.ts`（第 700–708 行）的 `importLegacyMailbox`；此后 `ts/packages/hub/src/mailbox.ts` 与 `ts/packages/hub/src/runner.ts` 继续以 `.state.lock` [运行态路径] + 三路合并读写 `state.json` [运行态路径]，而 `BrokerKernel` 读写 `.agent/control.db` [运行态路径]，两边无增量双向同步机制。
   - 更严重的是，`ts/packages/dispatcher/src/run-quizs.ts`（第 221–226 行）与 `ts/packages/hub/src/turn.ts`（第 759–764 行）在调用 `kernel.launchWorker` 前直接对 `kernel.controlDb.db` 执行裸 SQL `UPDATE tasks SET status = 'READY', state_version = state_version + 1 ...`，绕过 Broker 统一状态机校验与审计账本（违背 `设计文档_修订完整版.md` §1.2 与 INV-01 单一权威写入要求）。
2. **多载体异构编排退化与历史 `worker turn` 残留双轨**：
   - **依据**：`ts/packages/config/src/roles-check.ts`（第 32–34 行）中 `claude-code`、`codex`、`opencode` 的 `headless_roles` 均为空数组，仅剩 `quizs` 可跑无头调度，丧失了跨 CLI 载体异构交叉审校能力（与 `docs/themis-tally-3.0-模型配置.md` 早期设想退化）。
   - 同时，`ts/packages/quizs-cli/src/main.ts`（第 336–449 行）仍保留旧 `worker turn` / `qualify turn` 分支调用 `ts/packages/quizs-core/src/turn.ts`；`ts/packages/dispatcher/src/run-quizs.ts`（第 422–427、438 行）在走 Broker v2 后仍将 `rejected_calls`、`schema_rejections`、`format_rejections`、`warnings` 与 `compactions: 0n` 硬编码为空或零，未能像旧 `ts/packages/dispatcher/src/events-quizs.ts` 那样完整汇总内核裁决事件指标。
3. **缺少复杂度分层（L1/L2 轻量化直通通道）与战前门禁热修补分支**：
   - **依据**：`ts/packages/hub/src/constants.ts` 无任务复杂度等级（Tier / L1 / L2）字段，任何微小改动（如单文件文案修复或局部配置修正）均须完整经历 9 阶段与 7–9 次模型唤醒（`docs/优化.md` 第 3 条、`docs/实际问题/协调端.md` 第 17 行）。
   - `docs/实际问题/协调端.md`（第 23–25 行）指出的「战前基准测试缺陷热修补分支」与「连续返工 2 次后的 Clean Reboot（清零 `--resume` 会话包袱）」在 `ts/packages/hub/src/turn.ts` 与 `ts/packages/hub/src/constants.ts` 中尚未落成正式状态机分支。
4. **Hub 每回合清零会话（切断缓存复用）、跨任务上下文断层与 JEV `shadow` 盲区**：
   - **依据**：`ts/packages/hub/src/turn.ts`（第 626 行）硬编码 `session = null; // Quizs v2 runs a fresh session per turn`，使同阶段返工或相邻阶段无法复用上游前缀缓存。
   - `ts/packages/hub/src/turn.ts`（第 132–198 行 `loadActiveContractScope`）与 `ts/packages/hub/src/prompt.ts`（第 444–464 行）仅加载当前 `mainTask` 的计划、合同与同任务 `downstream-notes`，`--after` 声明的前置依赖任务规划结论与变更摘要不会注入下游任务提示词。
   - `ts/packages/hub/src/runexec.ts`（第 901–969 行）将 JEV 硬编码为 `settings.mode = "shadow"`，且仅传截断至 4000 字符的 `planned_goal`/`Goal` 与 4 个信件字段，缺失完整合同、基线测试输出与 `candidate.patch` [运行态路径]，无法升级为 `gating` 强门禁（对照 `设计文档_修订完整版.md` §0.4 提出的 `jev_mode = off | advisory | gating`）。
5. **配置常量、宿主配置示例与 `pi` 历史命名债务严重**：
   - **依据**：`ts/packages/config/src/roles-check.ts`（第 96–102 行）的 `HUB_TURN_LIMITS` 仍硬编码旧版工具名（如 `["read", "grep", "find", "ls"]`、`["Read", "Grep", "Glob", "Bash(npm view:*)"]`），与 `ts/packages/hub/src/constants.ts`（第 105–128 行）`ROSTER` 实际使用的 Broker v2 七工具名不对齐；`ROSTER` 工人代号仍叫 `planner-opus`、`contract-glm`、`gate-sonnet`、`audit-sonnet`、`exec-step`，与 `HUB_DEFAULTS` 默认模型（`deepseek-flash`、`MiniMax-M3.1-Flash`、`step-5`）错位。
   - `scripts/dispatch-pi.sh`、`.agents/skills/check-pi-env/SKILL.md`、`.agents/skills/dispatch-pi/SKILL.md`、`.agents/skills/review-pi/SKILL.md`、`.claude/skills/`（`check-pi-env`、`dispatch-pi`、`plan-task`、`review-pi` 同步副本）、`.claude/agents/pi-reviewer.md`、`.claude/settings.example.json`（第 4–45 行仍授权 `bash scripts/dispatch-pi.sh ...`、`pi --version` 与 `python scripts/pi_dispatch.py ui*` [历史已移除]）、`.codex/config.example.toml`（第 1–9 行仍以 `Code-Kit` 命名并提及 `sync-adapters` 与 `prepare`/`run` 审批），以及 `ts/packages/dispatcher/src/adapters.ts`、`command-runner.ts`（`PI_DISPATCH_WORKTREE_ROOT`）、`executor-resolve.ts`（`PI_EXEC_*`）、`preflight.ts`（`PI_CODING_AGENT_DIR`）、`patterns.ts`（保护 `.pi/**`）、`prepare.ts`/`integrate.ts`/`instruction.ts` 提示文案和 `ts/packages/hub/src/engine.ts`（第 1170 行 `"pi_dispatch.DispatchError"`）仍遗留大量 `pi` / `Code-Kit` 时代命名与环境变量耦合。

---

### 2.2 Quizs 运行时与 Broker v2（`quizs-*` / `broker` / `native/windows`）

#### 已落地基线
- **受控无头执行循环与 7 工具面（`HEAD 3e9e1a2a`）**：
  - `ts/packages/quizs-core/src/worker-run.ts`、`ts/packages/contracts/src/quizs/v2-tools.ts` 与 `ts/packages/quizs-tools/src/v2-tools.ts` 实现 `worker run --launch-fd` 单回合运行时，通过 `ts/packages/broker/src/adjudicator.ts` 实施路径校验、命令白名单/工作区边界裁决与 `mail_send` 退出陷阱（`ts/packages/quizs-core/src/exit-trap.ts`）。
- **Win32 原生进程与文件系统隔离（`HEAD 3e9e1a2a`）**：
  - `native/windows/broker-pipe.cpp`、`native/windows/worktree-fs.cpp`、`native/windows/worktree-runner.cpp`、`native/windows/worktree-isolation.hpp` 实现 Win32 Named Pipe SID 校验、`GetProcessTimes` 防 PID 复用、Job Object（`KILL_ON_JOB_CLOSE`）/ Low Integrity 降权执行与 NTFS `FileIdInfo` / USN 日志变更快照恢复；`ts/packages/broker/src/ipc.ts`（第 467–585 行）已预置 `PosixUdsBrokerServer`（支持 `SO_PEERCRED` / `LOCAL_PEERPID`）。
- **API 路由与直连订阅路由（`HEAD 3e9e1a2a` + R1–R4 工作区待验态）**：
  - `ts/packages/quizs-providers/src/deepseek.ts`、`minimax.ts`、`glm.ts`、`stepfun.ts` 实现 4 条 live API 路线；R1–R4 新增 `ts/packages/quizs-providers/src/subscription-routes.ts`，封装 `claude-sub` / `codex-sub` 直连 SSE 解析与到期前自动刷新。

#### 尚未实现 / 可改进缺口（对照 `docs/quizs-cli-设计文档.md`、`docs/quizs-cli-TT需求规格.md` 与 `设计文档_修订完整版.md`）

1. **跨平台（macOS / Linux）沙箱与原生隔离后端缺失（P0 阻断）**：
   - **依据**：`ts/packages/dispatcher/src/quizs.ts`（第 72–74、151、215 行）、`ts/packages/dispatcher/src/run-quizs.ts`（第 158–160 行）与 `ts/packages/hub/src/turn.ts`（第 672–676 行）强校验并依赖 `worktree-runner.exe`、`worktree-fs.exe`、`broker-pipe.exe` 及 `icacls.exe`，在 macOS / Linux 下直接无法通过启动就绪检查。
   - 仓库缺少对应的 `native/macos/` [拟新增]（如 `Seatbelt` / `sandbox-exec`）与 `native/linux/` [拟新增]（如 `bubblewrap` / `Landlock` + `seccomp` + user namespaces）严格隔离执行后端；`ts/packages/broker/src/recovery.ts`（第 94–100 行）的非 Windows 分支仅做 `process.kill(pid, 0)` 存活探测，缺少进程启动时间戳比对防 PID 复用。此外，同操作系统账户威胁模型下，执行器与证据目录仍共用宿主账户权限（`README.md` 第 1061–1063 行）。
2. **`quizs` 四大核心模式与运维命令缺失**：
   - **依据**：对照 `docs/quizs-cli-设计文档.md`（第 7、8、13 章）与 `ts/packages/quizs-cli/src/main.ts`（第 96–449 行）：
     - **`quizs bridge serve` 本机统一网关（Q4）**：完全缺失，`ts/packages/quizs-cli/src/main.ts` 无 `bridge` 子命令，仓库中也不存在 `@quizs/gateway` [拟新增] 包；
     - **交互终端 TUI（Q6）**：完全缺失，无子命令调用 `quizs` 直接报 `USAGE` 错误；
     - **`quizs live renew` 正式子命令**：`ts/packages/quizs-cli/src/main.ts`（第 325–332 行）仅支持 `live status`，正式续签命令仍缺失（`docs/themis-tally-3.0-模型配置.md` 中的引用处于悬空状态）。
3. **第 9 章「缓存工程」仅停留在前缀哈希雏形**：
   - **依据**：当前仅 `ts/packages/quizs-core/src/prepare.ts`（第 14 行）计算 `stable_prefix_digest`、以及 `ts/packages/quizs-providers/src/live-plan.ts`（第 32、49 行）声明 `automatic_prefix`。
   - 对照 `docs/quizs-cli-设计文档.md` 第 9 章与 `docs/quizs-cli-TT需求规格.md`（第 111 行 `TQ-34`）：工作区无 `@quizs/cache` [拟新增] 包，`ts/packages/quizs-cli/src/main.ts` 无 `quizs cache stats|explain|ledger|warm` 子命令；`ts/packages/quizs-base/src/store.ts`（第 1–120 行）SQLite schema 缺少缓存账本表与缓存温度记录；缺少显式 `cache_control` 断点注入、TTL 过期预测、保温器与并发扇出防抖错峰（fanout stagger）。
4. **工具面 `fs_search` 缺口、MCP、Hooks、Subagents 与自动压缩（TQ-32）未实现**：
   - **依据**：
     - **`fs_search` 工具面未接线暴露（`设计文档_修订完整版.md` §10.10 待决项 D-01）**：底层 Win32 原生句柄级正则/字面文本搜索其实**已经实现**——`native/windows/worktree-fs.cpp`（第 921–1019 行 `opGrep`、第 1076–1084 行 `--operation grep`）已在内核辅助程序落地，并由 `ts/packages/quizs-tools/src/native-worktree-fs.ts`（`operation: 'grep'`、`sideEffectFree`）与 `ts/packages/quizs-tools/src/worktree-tools.ts`（第 72–73 行 `grep` 工具定义）完成 TS 封装；但 Broker v2 正式契约与调度层（`ts/packages/contracts/src/quizs/v2-tools.ts`、`ts/packages/quizs-tools/src/v2-tools.ts`、`ts/packages/broker/src/adjudicator.ts`）未将其作为 `fs_search` 接线暴露，反而由 `ts/packages/dispatcher/src/run-quizs.ts`（第 94–96 行 `LEGACY_TO_V2_TOOL`）将旧 `grep`/`find`/`ls` 统一折叠为仅列目录/通配的 `fs_list`，导致七端只读岗位与执行端无法在 Broker v2 中调用现成的原生检索能力。
     - **MCP 生态零接入**：`ts/packages/quizs-core/src/turn.ts`（第 297 行）硬编码 `mcp_servers: []`，`quizs-cli` 无 `mcp` 管理与工具桥接能力。
     - **Hooks 与 Subagents 缺失**：`ts/packages/quizs-core/src/worker-run.ts` 无 `PreToolUse` / `PostToolUse` 等确定性用户钩子拦截机制，亦不支持运行时派生受控子代理。
     - **自动压缩（TQ-32）未落地**：`ts/packages/quizs-providers/src/deepseek.ts`、`ts/packages/quizs-providers/src/minimax.ts`、`ts/packages/quizs-providers/src/glm.ts`、`ts/packages/quizs-providers/src/stepfun.ts`、`ts/packages/quizs-providers/src/subscription-routes.ts` 全部声明 `capabilities.compaction: false`，超限时直接失败（`CONTEXT_BUDGET_EXCEEDED`），`run-quizs.ts` 第 438 行硬编码 `compactions: 0n`。
5. **`quizs-shadow` 实验包处于孤立未接线状态**：
   - **依据**：`ts/packages/quizs-shadow/src/boundary.ts` 与 `ts/packages/quizs-shadow/src/experiment.ts` 仅在 `ts/packages/broker/src/adjudicator.ts`（第 115 行）被列为保护路径，未在任何生产包源码中被导入或调用，去留边界尚待明确。

---

### 2.3 多账号凭据、模型配置与自动匹配（`quizs-auth` / `config` / R1–R4 遗留收尾）

#### 已落地基线（主要为 R1–R4 工作区待验态）
- **多账号隔离与 Tier 1 OAuth / Setup-Token（R1）**：
  - `ts/packages/quizs-auth/src/account-registry.ts`（第 17、56–185 行）声明 `14` 个 `ACCOUNT_PROVIDERS`（含 `2` 个 Tier 1：`claude-sub`、`codex-sub`，以及 `12` 个 Tier 2 扩展槽位）。
  - `ts/packages/quizs-auth/src/accounts.ts`（`AccountStore` 写入 `~/.config/themis/accounts/index.json` [运行态路径]）与 `ts/packages/quizs-auth/src/credentials.ts`（支持 `quizs:account:<id>` 命名空间与非 Windows `0o600` 文件后端）实现元数据与密钥隔离。
  - `ts/packages/quizs-auth/src/oauth.ts` 实现 PKCE 环回、Setup-Token 导入、令牌刷新、5h/7d 用量探测及 `THEMIS_OAUTH_STUB=1` 受控测试桩；`ts/packages/broker/src/adjudicator.ts`、`launcher.ts` 与 `ts/packages/quizs-auth/src/secrets.ts` 同步完成 OAuth 变量剥离与脱敏拦截。
- **单模型复用与并发桶隔离（R2）**：
  - `ts/packages/quizs-base/src/permit-scope.ts` 将 `account_id` 纳入 `providerPermitScope` 摘要；`ts/packages/quizs-base/src/permits.ts` 设置 `DEFAULT_SUBSCRIPTION_CONCURRENCY = 4`、`DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS = 60_000`；`ts/packages/config/src/roles-commands.ts` 实现 `roleApplyAll` 与非阻塞 `hubWarnings`。
- **5 维能力自动匹配与全局无仓库配置（R3 + R4）**：
  - `ts/packages/config/src/matcher.ts`（第 193–495 行）实现基于 `SEEDED_CAPABILITIES`、8 道问卷（`Q1`–`Q8`）和 3 级决胜的确定性评分引擎；`ts/packages/config/src/global-store.ts`（第 1–398 行）实现 `--global`、无仓库自动回退以及 `themis install|update --merge-global|--sync-global` 双向同步策略。

#### 尚未实现 / 可改进缺口

1. **R1–R4 改造未提交且全量门禁回归待验证（P0 收尾）**：
   - **依据**：分析前工作区快照中的 `60` `M` / `20` `??` 文件尚未提交，`docs/themis-tally-3.0-r0-r4-改造报告.md`（第 435 行）明确记载尚未完成全量 `ts`、`desktop/web`、`desktop/shell` 及 `desktop/installer` 回归验收。
2. **12 个 Tier 2 Provider 未接通真实认证与执行链路**：
   - **依据**：`ts/packages/quizs-auth/src/account-registry.ts`（第 78–185 行）中 `gemini-oauth`、`copilot-oauth`、`openai-api`、`anthropic-api`、`deepseek-api`、`stepfun-api`、`minimax-api`、`glm-api`、`qwen-oauth`、`cursor-sub`、`windsurf-sub`、`antigravity-oauth` 全部标为 `tier1Implemented: false`，尚无实际 OAuth 登录或统一 API Key 托管执行路径；且现役 `quizs-providers` 使用 `deepseek`/`minimax`/`glm`/`stepfun` 作为 ID，而 `account-registry.ts` 使用 `*-api` 后缀，存在命名体系分裂。
3. **直连消费级 OAuth 与既有设计文档合规红线存在路线冲突**：
   - **依据**：`docs/quizs-cli-设计文档.md`（§7.1–§7.3）及 `docs/quizs-cli-TT需求规格.md`（第 182 行 §4）原规定禁止直连第三方消费级 OAuth 端点或复用外部工具授权头（要求走官方 CLI 或正式 API），而 R1 的 `ts/packages/quizs-providers/src/subscription-routes.ts` 已落地直连 `https://api.anthropic.com/v1/messages`（带 `anthropic-beta: oauth-2025-04-20`）与 `https://chatgpt.com/backend-api/codex/responses`。内部评审须明确是同步修订设计规范并承担上游封禁/条款风险，还是追加官方 CLI 代理模式选项。
4. **`matcher.ts` 推荐模型与 Provider 真实能力、思考档位及凭据可用性未闭环校验**：
   - **依据**：`ts/packages/config/src/matcher.ts`（第 422–460 行）`recommendThinkingForTarget` 独立输出 `"low" | "medium" | "high" | "max"`，未与各 Provider 实际支持的思考档位交叉校验（如 `ts/packages/quizs-providers/src/glm.ts` 仅支持 `["high"]`、`deepseek.ts` 为 `["low","high"]`、`minimax.ts` 为 `["high","max"]`），若匹配到不支持档位在严格模式下会启动报错；第 473–485 行 `isTargetCompatible` 未过滤未配置凭据或未实现运行时的候选（`SEEDED_CAPABILITIES` 中的 `gemini-2.5-pro`、`openai`/`o3` 等在 `tier1Implemented: false` 且无 API 路线时仍可参与打分），且未联动 `ts/packages/config/src/roles-probe.ts` 的实时连通性与配额健康度。
5. **开箱模板与配置联动体验待对齐**：
   - **依据**：`.agent/dispatch.config.example.json` 示例仍含 `glm-5.4` 等示例条目，而 `themis install` 默认配置（`ts/packages/cli/src/install.ts`）与 `HUB_DEFAULTS`、全局配置合并策略（`--merge-global`）之间缺少冲突直观提示与配置漂移检查。

---

### 2.4 桌面端控制面、本机服务与安装包分发（`ts/packages/ui` / `desktop/shell` / `desktop/web` / `desktop/installer` / `dist`）

#### 已落地基线
- **安全的本地 HTTP + SSE 服务（`HEAD 3e9e1a2a`）**：
  - `ts/packages/ui/src/main.ts`、`server.ts`、`app.ts`、`kernel.ts`、`events.ts` 实现仅绑 `127.0.0.1`、双令牌隔离（Session Token / Control Token）、CSRF 与 64 KiB 请求体守卫、二道白名单脱敏（`ts/packages/ui/src/redaction.ts`）以及 `29` 条 `READ_ROUTE_SPECS`（`ts/packages/ui/src/readroutes.ts`）、`19` 个双步预览确认 `WRITE_ACTIONS`（`ts/packages/ui/src/writeroutes.ts`）、`6` 种异步作业（`ts/packages/ui/src/jobroutes.ts`）和 `--dry-run` 集成预览（`ts/packages/ui/src/integrateroutes.ts`）。
- **Electron 外壳、React 10 Tab 管理台与 Windows NSIS 安装包（`HEAD 3e9e1a2a`）**：
  - `desktop/shell/main.js`、`desktop/shell/src/service.js`、`desktop/shell/src/shellapi.js`、`desktop/shell/src/launch.js` 管理服务拉起、托盘驻留、窗口聚焦与首次接入；`desktop/web/src/shell/routes.ts` 组织 10 个核心 Tab；`desktop/installer/scripts/build.js` 与 `verify.js` 将 5 个独立可执行文件（`themis.exe`、`quizs.exe`、`worktree-runner.exe`、`worktree-fs.exe`、`broker-pipe.exe`）及 `build-meta.json` 打包为 Windows x64 NSIS 安装包（`desktop/installer/dist/Themis Tally Setup 1.0.0.exe`）。
- **R1–R4 桌面端能力扩展（R1–R4 工作区待验态）**：
  - `ts/packages/ui/src/globalroutes.ts`、`ts/packages/ui/src/accountroutes.ts`、`ts/packages/ui/src/matchroutes.ts` 挂载 `GET /api/v1/context`、7 条 `/api/v1/accounts/*` 路由与 4 条 `/api/v1/match/*` / `roles/apply-all` 路由；`desktop/shell/` 与 `desktop/web/` 落地 `"__global__"` 无仓库模式、`AccountsSection.tsx` 订阅账号面板及 `RoleMatcherModal.tsx` 智能匹配弹窗。

#### 尚未实现 / 可改进缺口

1. **真实桌面环境下非桩模式的 PKCE OAuth 登录流程悬空（严重可用性缺口）**：
   - **依据**：`desktop/web/src/pages/AccountsSection.tsx`（第 85–91 行）发起 `POST /api/v1/accounts/login`（`mode: 'pkce'`）后同步等待返回；后端 `ts/packages/ui/src/accountroutes.ts`（第 208–218 行）调用 `loginAccount(...)` 时**未传入 `onAuthorizeUrl` 回调**，也未调起 Electron `openExternal` 打开系统浏览器；而 `ts/packages/quizs-auth/src/oauth.ts`（第 440–473 行）的 `DefaultOAuthDriver.startPkceLoopback` 仅在本地等待 120s 回调（仅在 `THEMIS_OAUTH_STUB=1` 桩模式第 734–739 行才自动访问授权 URL）。结果是在真实桌面端点击 PKCE 登录既不弹浏览器、也不展示授权链接，将直接挂起超时。
2. **工作流起点与核心执行仍为 CLI-Only（“监视器”定位未形成桌面闭环）**：
   - **依据**：`ts/packages/ui/src/writeroutes.ts`（第 188–196 行 `NOT_OPEN_WRITE_COMMANDS`）明确封禁 `prepare / run / verdict`、`config decisions`、`config set/unset/init`、`config runtime scan`、`config secret` 删除等 7 类写入；同时 UI 与 HTTP 层完全没有 `hub task new`、`hub task close/rebase/after/unstick`、`hub run`、正式 `integrate`（目前仅 `integrate-preview`）、`mutate`、`validate` 等路由，用户在桌面端只能看状态、回信/停工/追加预算/重检，无法在图形界面完成“新建主任务 → 触发执行 → 正式集成”的端到端操作。
3. **R1–R4 新增写路由绕过双步预览确认与 `OperationTable` 幂等锁**：
   - **依据**：既有配置写操作（`writeroutes.ts`）强制要求 `--dry-run` 预览 → 43 字符 `confirmation` 令牌 → `--expect-state` 并发检查与 `OperationTable` 记账；而 R1–R4 新增的 `POST /api/v1/accounts/bind-profile`（`accountroutes.ts` 第 378 行）、`POST /api/v1/match/apply`（`matchroutes.ts` 第 145 行）与 `POST /api/v1/roles/apply-all`（`matchroutes.ts` 第 183 行）均直接透传 `--yes` 落盘，缺失双步预览确认与 `--expect-state` 防覆盖保护。此外 `ts/packages/ui/src/redaction.ts`（第 15 行）的 `HUB_ADAPTER_ENUM` 仍保留已下线的 `"pi"`。
4. **`__global__` 全局模式无法切回、Accounts 缺少自动配额刷新与 Tier 2 管理**：
   - **依据**：`desktop/web/src/shell/TitleBar.tsx` 仅列举 `settings.repos`，无法从已绑定仓库切回 `"__global__"`；`desktop/web/src/shellpages/FirstRunView.tsx`（第 259 行）在已有选中仓库（`model?.repoToStart` 为真）时隐藏「不绑定仓库，先配置账号与模型」入口；`AccountsSection.tsx`（第 243–261 行）仅将 12 个 Tier 2 提供商以只读列表折叠展示，且缺少后台定时配额刷新与过期/限额阈值预警（另 `SecretsPage.tsx` 第 11–15 行在 mock 预览下隐藏该区块）。
5. **UI 设计稿（七端总览 / 5 步首启 / JEV 策略编辑）未补齐且残留 Python 文案**：
   - **依据**：对照 `docs/Themis Tally UI设计/Themis Tally · 开发交接：设计决策汇总.md`，`desktop/web/src/pages/readonly1/overview-OverviewView.tsx` 仍渲染旧版 4 端 `CARD_META`，`desktop/web/src/pages/tasks/TaskListView.tsx` 缺失规划的「阶段+工人」「打回(门禁·终审)」「门禁」列，`desktop/web/src/shellpages/firstRunModel.ts`（第 2 行）仍为 4 步首启引导（缺失第 5 步「工人」），JEV 策略卡片因未开放 `config decisions` 而无 `[更改…]` 编辑入口。
   - 同时，`desktop/web/src/shellpages/FirstRunView.tsx` 仍残留 `STEP_NAMES`（第 16 行含 `'Python'`、`'kit'`）、`python.exe` 检测提示（第 161–171 行）以及 `kit_install` 与 `pi_dispatch.py --version` [历史已移除] 提示（第 176–177 行）；`desktop/web/src/shellpages/SettingsView.tsx` 则保留了 `python.exe` 错误文案（第 87 行）及运行环境区 `Python`/`kit` 标签与版本显示（第 172–300 行）；`desktop/web/src/pages/OverviewPage.tsx`（第 54 行）与 `desktop/web/src/pages/TasksPage.tsx`（第 183 行）仍保留 `/dispatch-pi` 引导文案，均与第 ⑥ 步去 Python 化现状冲突。
6. **打包分发平台单一、无签名/自动更新、双份构建产物易产生版本漂移**：
   - **依据**：`desktop/installer/electron-builder.json` 仅支持 Windows x64 NSIS，`publish: null` 且未配置代码签名与 `app-update.yml` [拟新增]，无 macOS（`.dmg`）与 Linux（`AppImage`/`.deb`）打包配置。
   - 只读比对磁盘元数据可见：`desktop/installer/build/service/build-meta.json`（生成于 `2026-12-14 19:44:53`）与根 `dist/build-meta.json`（生成于 `19:59:02`）存在双份并行构建路径，虽当前 R1–R4 二进制 SHA-256 一致，但 `ts/packages/cli/src/embedded-assets.ts` 与 `ts/packages/quizs-base/src/build-identity.ts` 因编译重写入而处于未提交脏状态，且 `desktop/installer` 的 `npm test` 与 `npm run verify` 尚未纳入 R1–R4 改造报告 §5.2 验证门禁。

---

### 2.5 插件、工作流配方、Schema 统一、可观测性与测试/变异资产

#### 已落地基线
- **决策插件活跃加载与契约测试基础设施**：
  - `plugins/decisions/` 已接入生产运行（`ts/packages/config/src/plugins-commands.ts`、`ts/packages/hub/src/runexec.ts` 第 922 行与 `ts/packages/cli/src/install.ts` 第 170 行），`plugins list|show|verify|enable|disable` 命令及清单/锁/权限交集校验已实现。
  - `ts/packages/contracts/schemas/` 维护 10 份活跃运行时 Ajv2020 strict Schema；`ts/` 工作区共 `183` 个 TS 测试文件（包内 `97` 个 + `ts/tests/` `86` 个）；`desktop/web/tests/` `209` 个、`desktop/shell/tests/` `27` 个、`desktop/installer/tests/` `2` 个；`ts/mutations/` 共 `337` 份变异清单由 `ts/packages/contracts/test/mutation-specs.test.ts` 校验。

#### 尚未实现 / 可改进缺口

1. **7 个插件与 3 份工作流配方长期停留在 `offline-reference` / `REFERENCE_ONLY`**：
   - **依据**：`plugins/` 下除 `decisions` 外的 7 个目录（`code-change`、`docs-change`、`docs-checks`、`mutation-review`、`python-checks`、`regression-tests`、`repo-analysis`）的 `manifest.json` 均标为 `"capabilities": ["offline-reference"]`；`workflows/repair.json`、`workflows/docs.json`、`workflows/regression.json` 均标为 `"evidence_status": "REFERENCE_ONLY"`。除嵌入资产与元数据测试外，它们在生产调度与门禁执行中**零运行时消费**。
2. **Schema 四处分散维护**：
   - **依据**：仓库根 `schemas/`（`67` 份历史 v2 原型/参考规范）、`ts/packages/contracts/schemas/`（`10` 份活跃 CLI 报告 Schema）与 `ts/packages/contracts/src/quizs/*-schema.ts`（内联 TS Schema 对象）及 `scripts/hub/schemas/`（`5` 份岗位报文 Schema）形成四处分散体系（`ts/packages/contracts/test/schemas.ts` 明确注释 `schemas/` 不再新增内容），缺少单一版本化契约目录与生命周期清理。
3. **R1–R4 新增源码变异覆盖率为 0，且 7 个 `quizs-*` 包无包级单测目录**：
   - **依据**：对 `ts/mutations/*.json`（`337` 份）检索确认，R1–R4 新增核心模块——`ts/packages/config/src/matcher.ts`、`global-store.ts`、`ts/packages/quizs-auth/src/account-registry.ts`、`ts/packages/quizs-auth/src/accounts.ts`、`ts/packages/quizs-auth/src/oauth.ts`、`ts/packages/quizs-providers/src/subscription-routes.ts`、`ts/packages/ui/src/accountroutes.ts`、`ts/packages/ui/src/globalroutes.ts`、`ts/packages/ui/src/matchroutes.ts`——对应的变异规范为 **0 份**。
   - 同时 `quizs-base`、`quizs-cli`、`quizs-contracts`、`quizs-core`、`quizs-providers`、`quizs-shadow`、`quizs-tools` 共 7 个包内均无 `test/` 目录（依赖外部 `ts/tests/quizs/` 77 个集成测试间接覆盖）。
4. **历史测试遗留包袱未清理**：
   - **依据**：`ts/vitest.config.ts` 已置空（`include: []`）改用 `bun test`；仓库根 `tests/` 仍保留 `106` 个 Python 测试文件（含 `102` 个 `test_gate_t*_baseline.py` 归档基线），其退役或外部化归档策略尚未在主仓制度化落地。

---

### 2.6 工程文档基线与文档-代码一致性漂移清单

当前仓库中工程文档与源码之间存在显著滞后与事实冲突，直接影响新成员上手与内部架构评审判断：

| 文档路径（含位置） | 文档既有宣称 | 当前代码实态与核验依据 | 漂移严重度 |
| :--- | :--- | :--- | :--- |
| `desktop/installer/README.md`（第 30、48、67–71 行） | 打包单个 `build/service/themis-ui.exe` [历史已移除]；引导包含「选仓库、Python、kit」；「kit 自带 `ts/`」 | `desktop/installer/scripts/build.js`（第 18–24 行）打包 5 个独立 `.exe` + `build-meta.json`；`desktop/installer/scripts/verify.js`（第 122 行）**明令禁止**打包 `themis-ui.exe` [历史已移除] / `pi_dispatch.py` [历史已移除] / `python.js` [历史已移除] | **严重** |
| `desktop/shell/README.md`（第 34、141、182、253 行） | 启动依赖 `--kit` 下的 `scripts/pi_dispatch.py` [历史已移除] 与 Python；打包产物写为 `themis-ui.exe` [历史已移除] 与 `--pyargs-b64` | 第 ⑥ 步已移除 Python 启动路径；`desktop/installer/scripts/build.js` 打包 5 个 `.exe` 且禁用 `themis-ui.exe` [历史已移除] 与 `--pyargs-b64` | **严重** |
| `desktop/web/README.md`（第 77 行） | 引用根测试 `tests/test_desktop_attempt_states.py` [历史已移除] 校验 `desktop/web` 与 `scripts/pi_dispatch.py` [历史已移除] 的 `ATTEMPT_STATES` 一致性 | 该 Python 测试文件与 `scripts/pi_dispatch.py` [历史已移除] 均已不存在，且状态层已全量迁移至 TS 工作区 | **严重** |
| `.claude/settings.example.json` & `.codex/config.example.toml` | `.claude/settings.example.json` 仍配置 `bash scripts/dispatch-pi.sh ...`、`pi --version`、`python scripts/pi_dispatch.py ui*` [历史已移除]；`.codex/config.example.toml` 仍以 `Code-Kit` 命名并列 `sync-adapters` 与 `prepare`/`run` 审批 | 运行时入口已收敛至 `themis` / `quizs`，`pi_dispatch.py` [历史已移除] 已删除，宿主示例模板尚未随 3.0 内核同步更新 | **中** |
| `docs/themis-tally-3.0-模型配置.md` | 引用 `scripts/kit_roles.py` [历史已移除]、`scripts/kit_hub.py` [历史已移除]、`pi` fallback 与 `quizs live renew` 正式命令 | Python `kit_*.py` [历史已移除] 已于第 ⑥ 步移除；`ts/packages/config/src/roles-check.ts`（第 351–353 行）显式拦截 `"fallback 已下线"`；`ts/packages/quizs-cli/src/main.ts` 无 `live renew` 子命令 | **严重** |
| `README.md`（第 92–96、102、420、1078、1084 行） | `bun run test` 调用 `vitest run`；Hub 默认模型写为 `Claude Opus 5.5`、`GLM-5.3`、`step-5-preview`；提及 `pi` `deliver` 工具 | `ts/package.json` 已切至 `bun test --max-concurrency 4`（`ts/vitest.config.ts` 为空壳）；`roles-check.ts`（第 64–71 行）`HUB_DEFAULTS` 实际为 `deepseek-flash`、`MiniMax-M3.1-Flash`、`step-5`；`HUB_POST_ADAPTERS` 已全收敛至 `["quizs"]` | **高** |
| `docs/themis-tally-3.0-桌面端.md` & `docs/Themis Tally UI设计/Themis Tally · 开发交接：设计决策汇总.md` | 7 端新版总览页、任务表 3 新列、5 步 FirstRun（含「工人」）、JEV `[更改…]` | `overview-OverviewView.tsx` 仍为 4 端 `CARD_META`；`TaskListView.tsx` 无新增 3 列；`firstRunModel.ts` 仍为 4 步；`writeroutes.ts`（第 192 行）未开放 `config decisions` | **高** |
| `CHANGELOG.md`（第 1–40 行） | 记录截止于 `2026-12-06`（`T105` / `1.0.0`） | 缺失 `80e4d28c`（第 ⑥ 步移除 Python）、`497a6088`、`3e9e1a2a`（开箱配置与自动接入）及后续 R0–R4 改造记录 | **中** |
| `docs/quizs-cli-设计文档.md` & `docs/quizs-cli-TT需求规格.md` | 规划交互 TUI、`quizs bridge serve`、`@quizs/cache` [拟新增]、MCP、Hooks、Subagents、自动压缩，并禁止直连消费级 OAuth 头 | `ts/packages/quizs-cli` 与 `quizs-core` 未实现上述上层特性；R1 工作区 `ts/packages/quizs-providers/src/subscription-routes.ts` 已走直连 OAuth 端点，与 §7.1–§7.3 存在合规原则冲突 | **高（规划/策略冲突）** |
| `docs/themis-tally-3.0-r0-r4-改造报告.md`（第 69、435 行） | 行 435 正确声明全量测试待补录；行 69 标注 `exec-step` 沿用 `adapter: dispatcher`；§5.2 未列 `desktop/installer` 与 `ts/mutations` | 需补充全量验证实跑结果、`desktop/installer` `verify.js` 跑批，以及 R1–R4 `ts/mutations/` 覆盖补齐情况 | **待补全** |

---

## 三、外部同类竞品联网调研与对标分析（R2）

### 3.1 对标选型与多维能力矩阵

围绕 **受控运行时与沙箱**、**多账号/多模型切换与网关**、**多代理编排与控制面** 以及 **桌面端/CLI 交互闭环** 四个核心维度，选取 6 个代表性主流/开源竞品进行联网检索（所有能力均基于官方仓库或官方文档直接核验）：

| 维度 | **ThemisTally（当前态）** | **Claude Code** | **OpenAI Codex CLI** | **CCS & CLIProxyAPI** | **OpenHands (Agent Canvas)** | **OpenCode** | **Cline** |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **OS 级沙箱隔离** | 仅 Win32（Job Object + Low Integrity + NTFS 句柄） | macOS `Seatbelt` + Linux/WSL2 `bubblewrap` | macOS `Seatbelt` + Linux `bubblewrap`/`Landlock` + Windows 原生三档沙箱 | 无沙箱（聚焦配置切换与代理） | 本地无沙箱 / Docker / 远程云端沙箱自由切换 | 基础本地权限与工具审批 | 基础审批 + 工作区 Checkpoints 回滚 |
| **编排模式与验证门禁** | 七端 9 阶段 + 黑盒锁/白盒追加 + 变异清单（337 份）+ JEV | 单代理 + 独立上下文 Subagents + 生命周期 Hooks | 单代理交互 + 非交互 `exec` 模式 | 无任务编排状态机 | 多代理控制中心 + 原生 ACP 接入外部代理（Claude/Codex/Gemini/Pi/OpenCode） | 单/子代理对话 + Client-Server OpenAPI 解耦 | 显式 Plan/Act 双模式 + Checkpoints + 定时例程 |
| **多订阅账号与本地网关** | R1 完成 `claude-sub`/`codex-sub` 直连；12 个 Tier 2 未实现；无 `bridge serve` | 官方单一登录态 / API Key | 官方 ChatGPT 登录 / API Key | `ccs` 多账号隔离 + Web 面板；`CLIProxyAPI` 多 OAuth 封装统一 OpenAI/Claude/Gemini API + 负载均衡 + 桌面托盘 | 多提供商 API 配置 | 接入 75+ 模型提供商（`models.dev`） | 多 API / 订阅与市场管理 |
| **桌面端交互与发起任务** | Windows x64 监视/配置台；**不能新建主任务或发起核心流水线**；无 TUI | CLI + Headless (`claude -p`) + Claude Desktop（连本地/SSH/Docker） | CLI + `codex app` 桌面端 + IDE + Web | `ccs` Web 管理台（端口 `3000`）+ `EasyCLIProxyAPI` 托盘控制 | Web Agent Canvas：直接发起对话、拆解 GitHub Issue、定时自动化 | 快速 TUI + 跨平台桌面端（macOS/Win/Linux） | 跨平台桌面端（macOS/Win）+ CLI + IDE，支持任意目录新建会话 |
| **扩展性（MCP / Hooks / 压缩）** | `mcp_servers: []`、无用户 Hooks、无自动压缩 | `PreToolUse`/`PostToolUse` 等 Hooks、标准 MCP、独立 Subagents | 支持 MCP 扩展与标准非交互流水线 | 以本地协议转换网关和路由调度为核心 | 支持外部代理通过 ACP 协议接入 | 原生 `opencode mcp add` 本地/远程 MCP | 原生 MCP 市场与自定义规则 |

### 3.2 竞品启示：核心护城河 vs 五大可量化短板

1. **ThemisTally 真正稀缺的行业护城河（须坚定保留并放大）**：
   - **工程级可验证证据链与反作弊闭环**：在所调研的 6 个主流竞品中，没有任何一个原生内置「战前黑盒基准测试锁定（`exec` 禁改）→ 战后白盒追加 → 源码级变异清单校验（`337` 份）→ 七端强制身份校验信箱状态机」的防作弊验证闭环。主流竞品高度依赖人工 Review 或普通单测，在无人值守场景下难以防范模型“改测试迁就代码”或“空断言刷绿”。
   - **Broker v2 句柄级工具边界**：`worktree-fs` + `broker-pipe` 的设计比单纯依赖提示词约束或命令字符串黑名单具有更强的系统确定性。
2. **对照竞品暴露的 5 项高优先级短板**：
   - **短板 1（跨平台沙箱缺失）**：Claude Code 与 OpenAI Codex CLI 均已跑通 macOS `Seatbelt` 与 Linux `bubblewrap`/`Landlock`，而 ThemisTally 在非 Windows 环境下仍处于不可启动状态。
   - **短板 2（桌面端无法作为任务发起中心，且缺少 TUI）**：OpenHands Agent Canvas、OpenCode Desktop、Cline 均以图形/TUI 直接作为任务发起与流式观测起点；ThemisTally 桌面端仍偏“旁路监视器”，必须回到 CLI 触发 `hub task new` / `hub run` / `integrate`。
   - **短板 3（多载体协同与外部代理生态封闭）**：OpenHands 通过 ACP 将外部 CLI（Claude Code、Codex、OpenCode、Pi）统一纳入编排池；ThemisTally 当前将 `HUB_POST_ADAPTERS` 锁死在单一 `quizs` 且零 MCP 接入，既限制了异构模型/客户端交叉审计，也无法复用成熟 MCP 工具生态。
   - **短板 4（多账号生态半成品与网关缺位）**：CCS + CLIProxyAPI 已证明“命名账号隔离 + 本地兼容 API 网关 + 多账号轮询 + 用量/过期可视化”的强刚需闭环；ThemisTally R1 虽建好架构骨架，但 Tier 2 尚未实装、`bridge serve` 缺位、桌面端 PKCE 流程悬空。
   - **短板 5（轻量任务开销过大与扩展钩子缺失）**：Cline 的 Plan/Act 与 Checkpoints、Claude Code 的确定性 Hooks 都在控制小任务开销与防误操作之间取得平衡；ThemisTally 所有修改一律跑满 9 阶段且无 L1 快车道和 `fs_search`，导致小型修复吞吐比偏低。

### 3.3 外部来源与官方参考链接清单（100% 实测核验）

- **Claude Code（Anthropic 官方文档）**：
  - 架构与概览：https://code.claude.com/docs/en/overview
  - 沙箱机制（Seatbelt / bubblewrap）：https://code.claude.com/docs/en/sandboxing
  - 生命周期 Hooks（`PreToolUse` / `PostToolUse`）：https://code.claude.com/docs/en/hooks
  - 独立上下文 Subagents：https://code.claude.com/docs/en/sub-agents
  - 无头模式与桌面端联动：https://code.claude.com/docs/en/headless 、https://code.claude.com/docs/en/desktop
- **OpenAI Codex CLI（官方仓库与安全文档）**：
  - 主仓库（跨平台三档沙箱、`exec` 模式与桌面端）：https://github.com/openai/codex
  - 安全架构说明：https://learn.chatgpt.com/docs/security
- **CCS 与 CLIProxyAPI（多订阅账号隔离与本地网关）**：
  - CCS 官方仓库与文档：https://github.com/kaitranntt/ccs 、https://docs.ccs.kaitran.ca
  - CLIProxyAPI 官方仓库：https://github.com/router-for-me/CLIProxyAPI
- **OpenHands Agent Canvas（多外部代理控制面与 ACP）**：
  - 官方仓库：https://github.com/OpenHands/OpenHands
  - ACP 外部代理接入文档：https://docs.openhands.dev/openhands/usage/agent-canvas/acp-agents
- **OpenCode（Client-Server 解耦、TUI、跨平台桌面端与 MCP）**：
  - 官方文档、服务端 API 与 MCP 指南：https://opencode.ai/docs 、https://opencode.ai/docs/build/api 、https://opencode.ai/docs/mcp-servers
  - 官方仓库：https://github.com/anomalyco/opencode
- **Cline（Plan/Act、Checkpoints、原生桌面端与 CLI）**：
  - 官方仓库与文档：https://github.com/cline/cline 、https://docs.cline.bot

---

## 四、面向内部迭代规划的优先级判断与可落地路线图

### 4.1 优先级分级标准

- **P0（阻断闭环与集成收尾 — 建议近期优先排期）**：解决当前工作区 R1–R4 改造未能安全合入主干、桌面端真实登录不可用、双真源裸写 SQLite 状态风险及非 Windows 无法启动等直接阻断生产可靠性与验收闭环的问题。
- **P1（高价值效能放大与核心体验补全 — 建议中期迭代重点）**：直击七端 Hub 实跑吞吐痛点（L1 轻量化通道、`fs_search`、`HUB_TURN_LIMITS` 对齐、JEV/跨任务上下文补全）、桌面端工作流发起/集成闭环、Matcher 与 Provider 真实能力闭环及文档一致性清理。
- **P2（中长期生态扩展与架构裁剪定型 — 建议结合资源评估立项）**：决定并分期落实 `quizs` 上层大块未实现特性（Tier 2 全量接入、`bridge serve`、MCP、自动压缩 TQ-32、第 9 章缓存工程、TUI 与跨平台安装包自动更新）。

### 4.2 可落地迭代路线图

| 编号 | 优先级 | 目标项 | 涉及模块 / 文件 | 前置依赖 | 建议实施路径 | 可验证验收口径（DoD） |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **IT-01** | **P0** | **R1–R4 工作区全量门禁验证、变异清单补齐与产物对齐提交** | `ts/packages/cli/src/embedded-assets.ts`、`ts/packages/quizs-base/src/build-identity.ts`、`ts/mutations/`、`docs/themis-tally-3.0-r0-r4-改造报告.md` | 无 | 运行 `ts` (`typecheck`+`test`)、`desktop/web` (`typecheck`+`test`+`build`)、`desktop/shell` (`test`)、`desktop/installer` (`test`+`build`+`verify`)；为 `matcher.ts`、`global-store.ts`、`quizs-auth`、`subscription-routes.ts`、`ui` 新路由补齐 `ts/mutations/*.json`；据实回填改造报告并合入主干 | 全工作区测试与 `desktop/installer` `verify.js` 全绿；`mutation-specs.test.ts` 100% 校验通过且 R1–R4 核心文件变异覆盖率 $> 0$；`dist/` 与安装包二进制 SHA-256 与构建元数据一致 |
| **IT-02** | **P0** | **修复桌面端真实 PKCE 悬空阻塞与 R1–R4 写确认/全局切回缺陷** | `ts/packages/ui/src/accountroutes.ts`、`matchroutes.ts`、`redaction.ts`、`desktop/web/src/pages/AccountsSection.tsx`、`RoleMatcherModal.tsx`、`desktop/web/src/shell/TitleBar.tsx`、`FirstRunView.tsx` | IT-01 | 在 `accountroutes.ts` 接入 `onAuthorizeUrl` 回调返回授权 URL 供桌面端调起 `openExternal` 并支持界面粘贴回调码兜底；将 `bind-profile`、`match/apply`、`roles/apply-all` 纳入预览确认与 `OperationTable`；在 `TitleBar` / `SettingsView` 增加切回 `__global__` 入口；清除 `redaction.ts` 中的 `"pi"` 枚举残余 | 非桩模式下点击 PKCE 登录可正常弹出系统浏览器并完成回调；新增写接口触发 `WriteConfirmDialog` 与 `--expect-state`；支持从已绑定仓库一键切回全局配置模式 |
| **IT-03** | **P0** | **消除 `control.db` 裸 SQL 绕过并收敛与 `mailbox` 双真源一致性** | `ts/packages/dispatcher/src/run-quizs.ts`、`ts/packages/hub/src/turn.ts`、`ts/packages/hub/src/mailbox.ts`、`ts/packages/broker/src/control-db.ts`、`launcher.ts` | IT-01 | 将 `run-quizs.ts:221` 与 `turn.ts:759` 的裸 `UPDATE tasks` 收敛进 `BrokerKernel` 事务方法（统一递增 `state_version` 并写审计记录）；明确以 `control.db` [运行态路径] 作为单写事务权威，将 `state.json` [运行态路径] 收敛为单向投影或建立受控同步边界 | 全局检索生产代码中无绕过 `BrokerKernel` 的直接 SQL `UPDATE tasks`；多任务 `supervise` 并发压测下无状态覆盖或锁死 |
| **IT-04** | **P0** | **落地 macOS / Linux 跨平台隔离后端或可配置降级策略** | `ts/packages/dispatcher/src/quizs.ts`、`run-quizs.ts`、`ts/packages/hub/src/turn.ts`、`ts/packages/broker/src/recovery.ts`、`native/macos/` [拟新增]、`native/linux/` [拟新增] | IT-03 | 解除非 Windows 下对 `.exe` 与 `icacls.exe` 的硬编码阻塞；基于已有的 `PosixUdsBrokerServer`（`ts/packages/broker/src/ipc.ts`），在 Linux 接入 `bubblewrap`/`Landlock`、macOS 接入 `sandbox-exec`（`Seatbelt`），并在 `recovery.ts` 为 POSIX 增加进程启动时间戳校验 | macOS 与 Linux CI 环境可成功通过 `quizsReadiness` 并完成受控 `worker run` 端到端测试（阻止向授权目录外写入） |
| **IT-05** | **P1** | **接线暴露 Broker v2 `fs_search` 工具与 `HUB_TURN_LIMITS` 常量统一** | `ts/packages/contracts/src/quizs/v2-tools.ts`、`ts/packages/quizs-tools/src/v2-tools.ts`、`ts/packages/quizs-tools/src/native-worktree-fs.ts`、`ts/packages/quizs-tools/src/worktree-tools.ts`、`native/windows/worktree-fs.cpp`、`ts/packages/broker/src/adjudicator.ts`、`ts/packages/config/src/roles-check.ts` | IT-01 | 复用已实现于 `native/windows/worktree-fs.cpp`（`opGrep`）与 `native-worktree-fs.ts` / `worktree-tools.ts` 的原生 `grep` 后端，落实 `设计文档_修订完整版.md` D-01 待决项，在 `v2-tools.ts`、`adjudicator.ts` 与 Hub 岗位工具列表中正式接线暴露受限只读 `fs_search`；同步将 `roles-check.ts:96` 的 `HUB_TURN_LIMITS` 工具名统一为 Broker v2 工具名 | 只读角色无需通过列目录+逐文件读取即可在 1–2 次调用内完成全局符号检索；`HUB_TURN_LIMITS` 与 `ROSTER` 工具名 100% 一致 |
| **IT-06** | **P1** | **七端 Hub 吞吐与质量提效：L1 轻量化通道、Clean Reboot、跨任务上下文与 JEV 升级** | `ts/packages/hub/src/constants.ts`、`commands.ts`、`turn.ts`、`prompt.ts`、`runexec.ts` | IT-03 | 引入 `L1`（轻量修改直通 `contract/微合同 → exec → gate → audit`）与 `L2/L3` 复杂度分层；实现“战前基准缺陷热修补”分支与连续返工 Clean Reboot；将 `--after` 前置任务规划摘要注入下游提示词；为 JEV 提供完整合同摘要与结构化指标，支持配置 `advisory` / `gating` 模式 | 小型单文件任务回合数由 7–9 次降至 $\le 4$ 次；返工 2 次后自动清除脏会话上下文；跨 `--after` 任务可读取前置产物摘要 |
| **IT-07** | **P1** | **Matcher 能力闭环校验与 Provider 命名统一** | `ts/packages/config/src/matcher.ts`、`roles-probe.ts`、`ts/packages/quizs-auth/src/account-registry.ts`、`ts/packages/quizs-providers/src/registry.ts` | IT-01 | 使 `matcher.ts` 读取各 Provider 真实支持的思考档位交集、过滤 `tier1Implemented: false` 且无 API 路由的无效候选，并引入 `roles-probe` 实时可用性权重；统一 `deepseek` vs `deepseek-api` 等命名映射；补充桌面端 `AccountsSection` 定时配额刷新与阈值告警 | `matcher` 不再推荐在严格模式下会因不支持思考档位或无运行时而立即报错的组合 |
| **IT-08** | **P1** | **桌面端从“监视器”升级为全流程工作台并消除 UI/文档漂移** | `ts/packages/ui/src/writeroutes.ts`、`desktop/web/src/pages/`、`desktop/web/src/shellpages/`、`README.md`、`desktop/installer/README.md`、`desktop/shell/README.md`、`desktop/web/README.md`、`docs/` | IT-02 | 在 UI 分级开放 `hub task new`、`hub run`、正式 `integrate`（带二次高危确认弹窗）及 `config decisions`（JEV `[更改…]`）；补齐 7 端总览与 5 步首启设计稿；彻底清理 `FirstRunView`/`SettingsView`/`OverviewPage` 中的 `Python`/`kit`/`/dispatch-pi` 残留文案，同步更新 `README.md` 与 `desktop/installer/README.md`、`desktop/shell/README.md`、`desktop/web/README.md` | 用户可完全不切出桌面端完成「建任务 → 启动调度 → 查看信件/日志 → 预览并正式集成」；Doc-vs-Code 严重/高漂移项清零 |
| **IT-09** | **P1** | **清理 `pi` 历史命名债务与收口分散资产** | `ts/packages/dispatcher/src/`、`scripts/dispatch-pi.sh`、`.claude/skills/`、`.claude/settings.example.json`、`.codex/config.example.toml`、`ts/vitest.config.ts`、`plugins/`、`workflows/`、`schemas/` | IT-01 | 将 `PI_DISPATCH_*`/`PI_EXEC_*` 环境变量平滑过渡为 `THEMIS_*`（保留短期兼容警告）；同步清理 `.agents/skills/`、`.claude/skills/`、`.claude/settings.example.json` 与 `.codex/config.example.toml` 中的 `pi`/`Code-Kit` 过时引用；删除空置 `ts/vitest.config.ts`；明确 `7` 个 `offline-reference` 插件、`workflows/` 与根 `schemas/` 的归档/启用边界，并为 7 个 `quizs-*` 包补充包级单元测试 | 生产代码与宿主示例不再输出过时 `scripts/dispatch-pi.sh` / `pi_dispatch.py` [历史已移除] 操作指引；无误导性测试空壳配置 |
| **IT-10** | **P2** | **`quizs` 生态与高级能力按需演进（Tier 2 / 缓存工程 / 自动压缩 / MCP & Hooks / 网关 & 安装包扩展）** | `ts/packages/quizs-auth/`、`ts/packages/quizs-providers/`、`ts/packages/quizs-core/`、`ts/packages/quizs-cli/`、`desktop/installer/` | IT-04, IT-07 | 分批次实现高频 Tier 2（优先 `openai-api`/`anthropic-api`/`deepseek-api` 及 `gemini-oauth`）；落地 `quizs-core` 自动压缩（TQ-32）与 Hub 会话前缀复用；补齐缓存账本与 `quizs cache stats\|warm`；按评审结论决定 `quizs bridge serve`、MCP/Hooks、TUI 及代码签名/自动更新立项节奏 | 每项能力均附带独立契约测试与 `ts/mutations/*.json` 校验，不破坏 Broker v2 核心不变量 INV-01～INV-12 |

---

### 4.3 面向内部评审的关键架构决策议题

建议产品与架构团队在启动 P0/P1 迭代前，对以下 4 项存在历史路径分歧的议题做出明确裁决：

1. **订阅直连 OAuth 路由 vs 原设计文档合规红线**：R1 已在 `ts/packages/quizs-providers/src/subscription-routes.ts` 实现直连 `api.anthropic.com`（带 `oauth-2025-04-20` beta 头）与 `chatgpt.com/backend-api/codex/responses`，这与 `docs/quizs-cli-设计文档.md` §7.1–§7.3 原禁令冲突。需决策：**（A）修订设计文档承认直连 OAuth 为官方路线并补齐风险提示与退避机制**，还是 **（B）保留官方 CLI 子进程模式作为高合规企业兜底**。
2. **`quizs bridge serve`、TUI 与 `claude-code`/`codex` 多载体恢复的投入取舍**：对照 OpenHands ACP 与 CLIProxyAPI，若 ThemisTally 定位为纯内聚的多智能体工程交付平台，建议**暂缓独立 `bridge serve` 与重型 TUI，优先将资源集中于桌面端作为唯一富交互工作台 + 恢复外部 CLI 无头适配能力（实现异构交叉审计）**；仅当需要为外部 IDE/工具提供统一订阅配额池时再立项 `bridge serve`。
3. **7 个 `offline-reference` 插件、`workflows/` 与 `quizs-shadow` 的去留**：建议在内部清理评审中直接决策——对长期零引用的 `quizs-shadow`、3 份 `REFERENCE_ONLY` 工作流及 7 个离线插件，或将其核心检查逻辑（如 `docs-checks`、`regression-tests`）接入真实门禁通道，或统一移入归档目录以降低仓库认知负担。
4. **Windows/macOS/Linux 多平台优先级与 `tests/` 102 份 Python 归档测试处置**：若当前商业/团队使用场景集中于 Windows，可将 IT-04（macOS/Linux 沙箱）作为独立专项而非阻塞 R1–R4 合入的门槛；同时建议将 `tests/test_gate_t*_baseline.py` 明确标记为历史归档或迁出主测流水线，统一由 `ts/` 与 `desktop/` 测试套件承担 CI 门禁。

---

## 附录：核验清单与核心路径索引

> 本节所列仓库现存路径及磁盘统计数据均已在 `d:\Code\TT\ThemisTally` 上实测存在并核对无误：

- **仓库基线状态（实测）**：`git rev-parse --short HEAD` = `3e9e1a2a`；分析前工作区快照 `git status --short` 含 `60` 个已修改文件（`M`）与 `20` 个未跟踪条目（`??`），本报告撰写完成后新增 `?? docs/themis-tally-功能缺口与迭代规划分析.md`。
- **核心包与路径索引**：
  - 核心调度与七端 Hub：`ts/packages/dispatcher/src/run.ts`、`ts/packages/dispatcher/src/run-quizs.ts`、`ts/packages/dispatcher/src/quizs.ts`、`ts/packages/dispatcher/src/executor.ts`、`ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/turn.ts`、`ts/packages/hub/src/prompt.ts`、`ts/packages/hub/src/runexec.ts`、`ts/packages/hub/src/mailbox.ts`、`ts/packages/hub/src/runner.ts`、`scripts/hub/worker.md`、`scripts/hub/coordinator.md`、`.agents/skills/`、`.claude/skills/`、`.claude/settings.example.json`、`.codex/config.example.toml`
  - 配置、匹配与全局存储：`ts/packages/config/src/roles-check.ts`、`ts/packages/config/src/roles-binding.ts`、`ts/packages/config/src/roles-commands.ts`、`ts/packages/config/src/matcher.ts`、`ts/packages/config/src/global-store.ts`、`ts/packages/config/src/plugins-commands.ts`、`.agent/dispatch.config.example.json`、`.agent/dispatch.config.json`
  - Quizs 运行时与 Broker v2：`ts/packages/quizs-cli/src/main.ts`、`ts/packages/quizs-core/src/worker-run.ts`、`ts/packages/quizs-core/src/turn.ts`、`ts/packages/quizs-core/src/prepare.ts`、`ts/packages/quizs-auth/src/account-registry.ts`、`ts/packages/quizs-auth/src/accounts.ts`、`ts/packages/quizs-auth/src/oauth.ts`、`ts/packages/quizs-auth/src/credentials.ts`、`ts/packages/quizs-providers/src/registry.ts`、`ts/packages/quizs-providers/src/subscription-routes.ts`、`ts/packages/quizs-base/src/store.ts`、`ts/packages/quizs-base/src/permits.ts`、`ts/packages/quizs-base/src/permit-scope.ts`、`ts/packages/quizs-tools/src/v2-tools.ts`、`ts/packages/quizs-tools/src/native-worktree-fs.ts`、`ts/packages/quizs-tools/src/worktree-tools.ts`、`ts/packages/quizs-shadow/src/boundary.ts`、`ts/packages/broker/src/control-db.ts`、`ts/packages/broker/src/launcher.ts`、`ts/packages/broker/src/adjudicator.ts`、`ts/packages/broker/src/ipc.ts`、`ts/packages/broker/src/recovery.ts`、`native/windows/broker-pipe.cpp`、`native/windows/worktree-fs.cpp`、`native/windows/worktree-runner.cpp`
  - UI 服务、桌面端与分发：`ts/packages/ui/src/main.ts`、`ts/packages/ui/src/server.ts`、`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/writeroutes.ts`、`ts/packages/ui/src/accountroutes.ts`、`ts/packages/ui/src/matchroutes.ts`、`ts/packages/ui/src/globalroutes.ts`、`ts/packages/ui/src/redaction.ts`、`desktop/shell/main.js`、`desktop/shell/src/service.js`、`desktop/shell/src/shellapi.js`、`desktop/shell/README.md`、`desktop/web/src/shell/routes.ts`、`desktop/web/src/shell/TitleBar.tsx`、`desktop/web/src/pages/AccountsSection.tsx`、`desktop/web/src/pages/RoleMatcherModal.tsx`、`desktop/web/src/shellpages/FirstRunView.tsx`、`desktop/web/src/shellpages/SettingsView.tsx`、`desktop/web/README.md`、`desktop/installer/electron-builder.json`、`desktop/installer/README.md`、`desktop/installer/scripts/build.js`、`desktop/installer/scripts/verify.js`、`dist/build-meta.json`、`desktop/installer/build/service/build-meta.json`
  - 资产、契约与测试统计（实测数量）：`ts/packages/contracts/schemas/`（`10` 份）、`schemas/`（`67` 份）、`plugins/`（`8` 个目录，仅 `plugins/decisions/` 活跃）、`workflows/`（`3` 份）、`ts/mutations/`（`337` 份 `.json`）、`ts/packages/ui/test/`（共 `80` 文件，其中 `71` 个 `*.test.*`）、`desktop/web/tests/`（`209` 个 `*.test.*`）、`desktop/shell/tests/`（`27` 个 `*.test.*`）、`desktop/installer/tests/`（`2` 个 `*.test.*`）、`tests/`（`106` 文件，含 `102` 份归档门禁基准 `test_gate_t*_baseline.py`）。

---

## 2026-12-14 迭代执行与裁决收口附注

> 本附注仅补充记录 IT-01～IT-09 及关键评审裁决的落地状态，不修改上文原始基线快照中的历史计数与诊断依据。

| 编号 / 裁决 | 落地状态 | 核心交付与核验要点 |
| :--- | :---: | :--- |
| **IT-01** | **已完成（终验通过）** | 新增 5 份 R1–R4 高信号变异清单（`r1-oauth-subscription`、`r2-single-model-reuse`、`r3-matcher`、`r4-global-store`、`r1-r4-ui-routes`，共 54 条变异，`ts/mutations/` 增至 342 份），全部通过 `mutation-specs.test.ts`、`source-hygiene.test.ts` 与实跑 `themis mutate` 击杀验证（**54/54 全部抓住**）；终验计数已同步回填至 `docs/themis-tally-3.0-r0-r4-改造报告.md` §6.1 |
| **IT-02** | **已完成** | 桌面端真实 PKCE 接入 `onAuthorizeUrl` + `openExternal` 与手动回调码兜底；`bind-profile`、`match/apply`、`roles/apply-all` 纳入双步预览确认与 `--expect-state`；支持从仓库窗口一键切回 `"__global__"` 并清除 `redaction.ts` 中 `"pi"` 残留 |
| **IT-03** | **已完成** | 消除 `run-quizs.ts` 与 `hub/src/turn.ts` 中绕过 `BrokerKernel` 的裸 SQL `UPDATE tasks`，统一经控制库状态机事务收敛 |
| **IT-04** | **已完成（跨平台基础落地）** | 补齐 `native/linux/` 与 `native/macos/` 隔离封装并增强 `recovery.ts` POSIX 进程核验，解除非 Windows 硬阻塞 |
| **IT-05** | **已完成** | Broker v2 正式接线暴露第 8 个受控工具 `fs_search`（复用 `worktree-fs` 原生 `grep`），`HUB_TURN_LIMITS` 与 `ROSTER` 对齐 |
| **IT-06** | **已完成** | Hub 落地 `L1`/`L2` 复杂度分层、连续返工 Clean Reboot、`--after` 跨任务摘要注入及 JEV `off \| advisory \| gating` 模式 |
| **IT-07** | **已完成** | `matcher.ts` 实现 `supportedThinkingForCandidate` 思考档位夹紧与 `isTargetCompatible` 严格过滤；`account-registry.ts` / `registry.ts` 统一 `deepseek` ↔ `deepseek-api` 等别名；`roles-probe.ts` 覆盖全局与订阅模式就绪核验 |
| **IT-08** | **已完成** | 桌面端升级为全流程工作台（开放 `hub task new`、`hub run`、带二次确认的正式 `integrate`、`config decisions`）；全面同步 `README.md`、`CHANGELOG.md`、`desktop/{installer,shell,web}/README.md` 与 `docs/themis-tally-3.0-模型配置.md` |
| **IT-09** | **已完成** | 优先支持 `THEMIS_*` 环境变量（保留旧变量兼容）；现代化 `.claude/settings.example.json`（保持 `Bash(themis ui*)` 禁止）与 `.codex/config.example.toml`；为 `ts/vitest.config.ts` 增加空壳保留说明注释；为 7 个 `quizs-*` 包补齐包级测试目录 |
| **Decision A2** | **已裁决并落地** | 在 `docs/quizs-cli-设计文档.md`（§7）与 `docs/quizs-cli-TT需求规格.md`（§4）增补 2026-12-14 正式修订说明：采纳直连订阅 OAuth（`claude-sub`、`codex-sub`）为受支持路线，强制显式风险披露（`SUBSCRIPTION_OAUTH_RISK_WARNING`）、零外部凭据采集及 `429`/`529`/`5xx` 有界指数退避（遵从 `Retry-After`） |
| **Decision A3** | **已裁决并落地** | 在 `README.md` 与 `CHANGELOG.md` 明文界定归档边界：**不删除** `tests/test_gate_t*_baseline.py`（102 份冻结历史基准），同时明确其与 `quizs-shadow`、7 个 `offline-reference` 插件及 3 份 `REFERENCE_ONLY` 工作流均属冻结/离线参考归档，不阻塞 3.0 TS 主流水线 |
| **IT-10** | **规划留存（P2）** | Tier 2 全量接入、第 9 章缓存工程、自动压缩（TQ-32）、MCP/Hooks、`bridge serve`、TUI 及安装包签名/自动更新留作后续 P2 分期演进 |
