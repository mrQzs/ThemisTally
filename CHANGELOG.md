# 变更记录

## 3.0 演进：R0–R4 改造与 IT-01～IT-09 工程闭环（2026-12-14）

设计梳理与交付记录见 [docs/themis-tally-3.0-r0-r4-改造报告.md](docs/themis-tally-3.0-r0-r4-改造报告.md) 与 [docs/themis-tally-功能缺口与迭代规划分析.md](docs/themis-tally-功能缺口与迭代规划分析.md)。在 `3e9e1a2a` 基线之上完成 R1–R4 四大核心改造，并一次性收口 P0/P1 迭代项 **IT-01～IT-09** 及内部评审裁决 **Decision A2 / A3**：

- **R1 多订阅账号接入 & Decision A2 修订**：`@themis/quizs-auth` 与 `@themis/quizs-providers/subscription-routes` 实现 14 家提供方注册表（Tier 1 完整落地的 `claude-sub` / `codex-sub` 与 12 家 Tier 2 扩展槽位）、PKCE 环回授权与 Setup Token 导入、`quizs:account:<id>` 命名空间与跨平台 `0o600` 防符号链接保险库、`THEMIS_OAUTH_STUB=1` 受控桩、到期前 60 秒自动刷新及全链路环境变量/日志脱敏；依据 **Decision A2** 修订 `docs/quizs-cli-设计文档.md` §7 与 `docs/quizs-cli-TT需求规格.md` §4，正式采纳直连订阅 OAuth 路由并强制执行显式风险披露（`SUBSCRIPTION_OAUTH_RISK_WARNING`）、零外部凭据采集以及 `429`/`529`/`5xx` 有界指数退避（遵从 `Retry-After`，`HTTP 529` 规范化为 `RATE_LIMIT`）。
- **R2 单模型多角色复用**：保持零唯一性限制，支持 `themis config role apply-all`（及桌面端「一键全部复用」）与 `hub_roles.<post>.thinking` 每岗独立思考覆盖；`providerPermitScope` 将 `account_id` 纳入并发桶哈希（`DEFAULT_SUBSCRIPTION_CONCURRENCY = 4`、`DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS = 60_000`）；`hubWarnings` 在合同端与审核端同模型或同账号时输出非阻塞告警。
- **R3 角色职责导向 5 维自动匹配**：`ts/packages/config/src/matcher.ts` 实现 `Q1`–`Q8` 8 题问卷加权匹配引擎（+1.50 凭据池加成、+0.35 主力复用加成、3 级确定性平手决胜、默认保护非无头调度角色）；IT-07 进一步补齐 `supportedThinkingForCandidate` 真实思考档位夹紧、`isTargetCompatible` 严格适配器过滤、`gpt-4o`/`qwen3-coder-plus` 能力种子、Provider 双向别名解析（`deepseek` ↔ `deepseek-api` 等）以及 `roles-probe.ts` 在全局/订阅模式下的模型与思考档位就绪校验。
- **R4 绑定仓库与模型配置顺序自由化**：`ts/packages/config/src/global-store.ts` 支持 `--global`（与 `--repo` 互斥）、非 Git 目录自动回退全局配置目录（`THEMIS_CONFIG_HOME` / `XDG_CONFIG_HOME` / `~/.config/themis`）及 `themis install|update --merge-global auto|prefer-global|prefer-repo` / `--sync-global`；桌面端以 `"__global__"` 哨兵支持未绑定仓库先配置、绑定仓库一键合并迁移及从仓库窗口一键切回 `"__global__"` 全局模式。
- **IT-01 变异覆盖与回归底座**：新增 5 份 R1–R4 高信号变异清单（`ts/mutations/r1-oauth-subscription.ts.json`、`r2-single-model-reuse.ts.json`、`r3-matcher.ts.json`、`r4-global-store.ts.json`、`r1-r4-ui-routes.ts.json`，共 54 条变异），100% 通过 `mutation-specs.test.ts`、`source-hygiene.test.ts` 与实跑 `themis mutate` 击杀验证（54/54 全部抓住，0 逃逸）。
- **IT-02 桌面端真实 PKCE 与写确认收口**：`accountroutes.ts` 接入 `onAuthorizeUrl` 异步会话以经 Electron `openExternal` 弹起系统浏览器并保留手动粘贴回调码兜底；`bind-profile`、`match/apply`、`roles/apply-all` 统一纳入双步预览确认与 `--expect-state` 并发保护；清理 `redaction.ts` 中已下线的 `"pi"` 枚举残余。
- **IT-03 & IT-04 Broker 单写事务与跨平台隔离基础**：消除 `run-quizs.ts` 与 `hub/src/turn.ts` 中绕过 `BrokerKernel` 的裸 SQL `UPDATE tasks`，统一经控制库状态机事务递增 `state_version`；增补 `native/linux/` 与 `native/macos/` 隔离后端及 POSIX 进程存活校验基础。
- **IT-05 & IT-06 Broker v2 8 工具面与 Hub 提效**：正式将 `worktree-fs` 原生 `grep` 能力作为第 8 个 Broker v2 受控工具 `fs_search` 接线暴露至契约、裁决器与 Hub 工具面，统一 `HUB_TURN_LIMITS` 与 `ROSTER`；Hub 引入 `L1`/`L2` 复杂度分层、连续返工 Clean Reboot、`--after` 跨任务上下文注入与 JEV `off | advisory | gating` 三档策略。
- **IT-08 桌面工作台升级与全仓文档对齐**：桌面端开放 `hub task new`、`hub run` 长作业、带二次显式目标确认的正式 `integrate` 及 `config decisions`（JEV 策略编辑）；全面同步 `README.md`、`CHANGELOG.md`、`desktop/{installer,shell,web}/README.md`、`docs/themis-tally-3.0-模型配置.md` 及 R0–R4 报告，消除所有过时 Python / `themis-ui.exe` / `vitest` / `pi` 漂移描述。
- **IT-09 命名去债务、包级单测与 Decision A3 归档边界**：环境变量优先支持 `THEMIS_*`（保留旧变量兼容回退）；现代化 `.claude/settings.example.json`（改用 `themis`/`quizs` 原生命令并继续禁止 `Bash(themis ui*)`）与 `.codex/config.example.toml`；为 7 个 `quizs-*` 包补齐包级单元测试目录；为 `ts/vitest.config.ts` 补写保留空壳说明注释（`bun test` 为唯一运行器）；依据 **Decision A3** 在文档中明确 `tests/test_gate_t*_baseline.py`（102 份冻结归档、不删除）、`quizs-shadow`、7 个 `offline-reference` 插件及 3 份 `REFERENCE_ONLY` 工作流的归档边界。

## 3.0 开箱接入：新仓库一键自动接入与开箱即用配置（2026-12-09，`3e9e1a2a`）

- **CLI 与桌面端一键接入（`onboardRepo`）**：`desktop/shell` 在选目录或启动服务检测到 Git 仓库缺少 `.agent/` 时弹窗引导一键执行 `themis install|update`，自动补齐 `.agent/`、四个技能、内置 `quizs.exe` 绑定、`AGENTS.md` / `.gitignore` 无损补齐与信箱初始化。
- **开箱预置配置模板**：`.agent/dispatch.config.example.json` 预置 `runtimes.quizs`、5 个 API Profile 与全部 6 个 `hub_roles` 默认绑定，并随资产嵌包打包进 `themis.exe`。

## 3.0 终审闭环修复：Broker 物理写边界、v2 审计与租约看门狗（2026-12-09，`497a6088`）

- 封堵 Broker v2 物理写边界与工作区隔离路径缺口，补齐 v2 模型核对、思考档位三值、用量审计及租约看门狗（关闭终审清单 P0-1～P2-22）。

## 3.0 第 ⑥ 步：融合 Quizs、升级 Broker v2 并全量移除 Python 运行时（2026-12-08，`80e4d28c`）

- **全量去 Python 化**：移除原 Python 调度器/启动器/对照脚本，`themis.exe`、`quizs.exe` 与 Win32 原生辅助程序（`worktree-runner.exe`、`worktree-fs.exe`、`broker-pipe.exe`）构成完整的 5 可执行文件原生分发包；桌面端安装包（`desktop/installer`）改为打包该 5 个原生程序与 `build-meta.json` 并禁用历史 `themis-ui.exe` / `--pyargs-b64` / `pi_dispatch.py` 路径。
- **Broker v2 主路径切换**：`dispatcher` 与 `hub` 全量切入 `BrokerKernel` + `quizs worker run --launch-fd`；全部 6 个 `HUB_POST_ADAPTERS` 收敛至 `quizs`，正式下线 `pi` 适配器与 `hub_roles.<post>.fallback`。

## 桌面端 1.0.0：3.0 桌面端——管理台（2026-10-19 至 12-06）

设计说明 [docs/themis-tally-3.0-桌面端.md](docs/themis-tally-3.0-桌面端.md) 与 [docs/themis-tally-3.0-桌面端-UI设计.md](docs/themis-tally-3.0-桌面端-UI设计.md)。管理台由三部分组成：`desktop/web`（界面）、`ts/packages/ui`（本机服务，只绑 127.0.0.1）、`desktop/shell`（Electron 外壳）；`desktop/installer` 出 Windows 安装包。下面按片号各写一行，截至 T105。

- T001：两份设计文档写明七端的位置：桌面端不启动、不唤醒、不停止角色进程，只读它们的状态与记录。
- T002：前端工程骨架（`desktop/web`）、设计令牌与五个基础组件（按钮、卡片、横幅、标签、状态标签）。
- T003：前端随包带等距更纱黑体 SC 0.36.0。
- T004：浮层与焦点：对话框、抽屉、菜单、轻提示、悬浮提示与图标按钮。
- T005：表单与数据组件：文本框、选择框、勾选框、开关、分段控件、页签、表格、键值列表、面包屑、骨架屏、空态与连接胶囊。
- T006：应用框架：标题栏、页签栏、九个页面的骨架与示例数据，组件陈列页。
- T007：证据组件：命令行、档位对照、遮蔽值、下一步提示、安全的 Markdown 与文本查看器。
- T008：差异视图与日志跟随组件。
- T009：只读页面一：总览、角色与模型、CLI 运行时。
- T010：只读页面二：凭据、日志与用量、插件、历史与审计。
- T011：任务列表与 attempt 详情页。
- T012：外壳页：首次启动、设置、服务状态与恢复。
- T013：只读页的视觉遗留修整。
- T014：任务页与外壳页的重复组件合并，界面不变。
- T015：本机服务骨架（`ts/packages/ui`）：只绑 127.0.0.1、安全基线与启动握手。
- T016：本机服务的只读路由与二道脱敏白名单；证据文件经不透明句柄读取。
- T017：本机服务的实时推送（SSE，先发全量快照）与作业。
- T018：证据日志可以跟随，只给写完的 JSONL 行。
- T019：本机服务的写配置路由：预览、确认号与操作终态。
- T020：本机服务加 profile、runtime 的写路由；慢请求不被空闲超时断开。
- T021：本机服务的凭据录入作业，外壳可凭控制令牌取消。
- T022：写操作的确认框与流程。
- T023：删除与回滚的写入口。
- T024：需要填表单的写入口。
- T025：Electron 外壳最小骨架：带参数起本机服务并开窗口。
- T026：外壳给服务页的宿主接口：重新认证、凭据小窗口、外部打开、在资源管理器中显示、通知。
- T027：前端接真实服务：传输层与只读数据。
- T028：外壳的设置文件与系统选择对话框（仓库、Python、kit、会话目录）。
- T030：不带参数启动进首次启动页，外壳页用自己的 preload。
- T031：本机服务加七端岗位绑定的读写路由。
- T032：外壳页接上外壳接口，不再显示桩数据。
- T033：从外壳页起服务；服务意外退出回到服务状态页。
- T034：前端显示与真实服务的连接状态，各页接上真实数据。
- T035：服务状态页的 [重启服务] 接通；同一个外壳里可以第二次起服务。
- T036：实时状态、作业与日志跟随接上真实服务。
- T037：写操作接上真实路由：预览、确认、执行与操作终态。
- T038：“角色与模型”页加“七端岗位”一组。
- T039：服务状态页分清启动失败与跑起来之后的意外退出，说明各不相同。
- T040：写操作在真实模式下的收尾修整。
- T041：CLI 运行时页可以手动登记运行时。
- T042：本机服务加 Quizs 的两条读路由。
- T043：CLI 运行时页加 Quizs 一块。
- T044：“七端岗位”的改绑定与恢复缺省的写流程。
- T045：“七端岗位”加 [改绑定…]、[恢复缺省…] 入口与表单。
- T046：profile 表单接 quizs 运行时，模型与思考档位从 Quizs 已批准的提供方档案里选。
- T047：“七端岗位”每行显示岗位拿到了什么：档位三值、回合时限与工具、Quizs 预算、最近一回合。
- T048：“七端岗位”加证书一列：绑在 quizs 上的岗位显示 live 证书状态。
- T049：没登记运行时也显示 Quizs 一块；窗口初始标题改成应用名。
- T050：修正新建 profile 第二次打开时 Quizs 档案一直停在“读取中”。
- T051：角色卡的 [更改…]：在界面里给四个派遣角色换绑定。
- T052：改绑定的两个表单每次打开都按当时的绑定预填。
- T053：[保存当前为方案…]：在界面里把当前角色绑定存成方案。
- T054：运行时页的 [扫描 PATH]：扫出本机的 CLI，逐个登记。
- T055：运行时表每行的 [探测] 与 [模型]。
- T056：[运行就绪检查]：逐个角色显示就绪卡。
- T057：就绪检查加 [核验]：按版本记录核验，结果卡写明版本记录。
- T058：运行时页的空态只替换“已登记”表，就绪检查与 Quizs 一块照常显示。
- T059：日志页的检索在真实模式下走服务的检索作业。
- T060：服务窗口里的“设置”打开单独的设置窗口。
- T061：外观设置生效（外壳侧）：每个窗口启动时用已保存的主题与密度，改了当场跟着变。
- T062：标题栏的仓库菜单在真实模式下列出设置里的仓库，能切换和添加；应用只开一份。
- T063：外观设置生效（页面侧）：页面用已保存的外观起步、跟着变，紧凑密度生效。
- T064：仓库切换与单实例（外壳侧）：只开一份应用；宿主接口能列出、切换、添加仓库。
- T065：修正页面首帧读不到已保存的外观。
- T066：attempt 结束、等待验收时弹系统通知。
- T067：系统托盘：关掉服务窗口缩到托盘、服务继续跑；托盘菜单 [显示窗口]、[退出]。
- T068：打包：Windows 安装包（NSIS），带前端资源、字体、图标与打包好的本机服务。
- T069：标题栏主题按钮显示实际生效的暗或亮；日志检索遇到不合法的回应按失败收尾。
- T070：凭据页的 [录入…] 接通：在外壳的凭据小窗口里录入 API key。
- T071：运行时页的 Quizs 一块显示各家名额的已占/容量与已退出的占用。
- T072：“七端与信箱”只读页：主任务的九个阶段与各方未读。
- T073：“七端与信箱”点开主任务看信件往来（只读抽屉）。
- T074：运行中的实时性：事件跟随、计数随推送更新、回到前台刷新。
- T075：attempt 详情补全证据：合同、范围、逐条检查、结论与提交。
- T076：插件页的核对接通；新建 profile 时模型可以从列出的模型里选。
- T077：任务页的复制、外部链接与“在资源管理器中显示”接通；思考档位多值拆开显示。
- T078：键盘快捷键（Ctrl+R、Ctrl+F、Alt+←、?）与窗口缩放（Ctrl+加号、Ctrl+减号、Ctrl+0）。
- T079：站主收件箱：“七端与信箱”页列出发给站主的信（跨主任务，只读）。
- T080：本机服务加按岗位的用量读路由（七端各岗位与各主任务的回合用量）。
- T081：真窗口里的复制钮能用：外壳只放行本窗口自己页面的剪贴板写入。
- T082：对话框与抽屉打开后按一下 Esc 就关，初始焦点不落在页头的关闭钮上。
- T083：本机服务加站主回信的写路由（预览、确认号、并发保护）。
- T084：“日志与用量”页的用量页签加“七端各岗位”一节。
- T085：站主收件箱的提问与阻塞信加 [回信…]（预览、确认号、并发保护）。
- T086：本机服务加停止主任务与追加 attempt 预算的写路由（预览、确认号、并发保护），只有服务一侧。
- T087：「七端与信箱」页的主任务行加 [停止…]（对话框：预览、确认号、并发保护）。
- T088：主任务行加 [追加预算…]（对话框：预览、确认号、并发保护）。
- T089：本机服务加一个主任务逐回合记录的读路由。
- T090：主任务抽屉加回合视图（各岗位每一回合的用时、结果与用量）。
- T091：凭据录入加「存完验证一次」的选项（服务与界面）。
- T092：日志检索有进度、可以取消。
- T093：日志检索的命中可以点开并跳到那一行。
- T094：运行时页可以起冒烟：先预览，确认后真跑，有花费上限。
- T095：在跑的 attempt 显示运行健康判断（status --assess）。
- T096：决策端（JEV）配置卡：只读显示决策模型的配置与凭据状态。
- T097：本机服务加「解卡」的两条写路由：重新核验判失败的执行（作业，不重跑执行端）与触发站主回归，只有服务一侧。
- T098：桌面端版本号 1.0.0，安装包名改读 desktop/shell/package.json；构建脚本先查本机 Electron 缓存，缓存里没有就报错，不自己联网下载。
- T099：本机服务加主任务材料的读路由（基准测试、各阶段报告与变异记录）与前端数据层，只有服务与数据层。
- T100：attempt 详情页的集成预演（integrate --dry-run，只对 hub 之外的 attempt）。
- T101：七端页的「解卡」：判失败的执行 [重新核验…]（对话框：预览、确认号、并发保护）。
- T102：七端页主任务抽屉的材料页签：基准测试、门禁（战前、战后与变异表）、审核、其余阶段，与「信件 | 回合」排在同一行。
- T103：七端页页头加 [跑站主回归…]（对话框：预览、确认号、并发保护）。
- T104：七端页 [追加预算…] 认得「已排队」：执行端或 runner 正在办时不再拒绝，改为排队，完成行不再写成「已追加」。
- T105：连接胶囊在真实模式显示本机服务的 pid、启动时刻与事件流；写确认框底栏显示确认号与有效期。
- 规则：AGENTS.md 写明代理（规划端、执行器、七端各岗位）不启动、不驱动管理台；`.claude/settings.example.json` 拒绝经 `dispatch-pi.sh` 与 `pi_dispatch.py` 起 `ui`。

## 2.12.0：3.0 第二轮——角色绑定与配置中心（2026-10-18）

设计说明 [docs/themis-tally-3.0-r2-角色绑定与配置中心.md](docs/themis-tally-3.0-r2-角色绑定与配置中心.md)（2gate：闸一经四轮收敛到零 Blocking；闸二按实现的五步分片审核，逐轮的结论与修正记在 `.agent/design/3.0-r2-实现进度.md`）。用户决定：P1 做轻量底座（不抽 Pi 适配器）、执行模型以绑定为准、配置写入加锁、信任边界另立任务。本轮由规划端直接实现，没有派遣 Pi。

- **配置锁、写入事务、历史与审计**（D7）：所有写配置的入口都经过写入事务（`config_transaction`；runtime 同时改配置与本机文件时用 `config_transactions`，两个资源在同一把锁里）——配置锁（不抢占，令牌核对后才释放）、整份校验、补判中断的事务与外部改动、快照（疑似凭据只存哈希）、先写 intent 审计、再原子替换、最后写 commit（commit 写不进时配置已经生效，报审计不全，下一次写入时补判）；`config history`、`history show <编号>`、`rollback <编号>`。不覆盖的原子发布 `publish_new` 供版本记录与 `kit_install` 共用。
- **配置 v3**（D1、D2）：`runtimes`（只写适配器）、`profiles`、`roles`（四个角色各自允许的模式）、`presets`、`active_preset`，由 `scripts/kit_roles.py` 解析与校验，用到时才导入；适配器登记表（pi、claude-code、codex、opencode），本轮只有 pi 接通执行与合同两个 headless 角色。
- **按角色写的合同与按版本的记录**（D4、D5、D6）：executor 分三类（按角色、写死、旧合同，按 raw 合同判定）。按角色写（`role:execution`）时，prepare 在分配 attempt 之前预检，冻结合同之后在任务锁内以不覆盖的方式发布 `.agent/runs/<task>/binding-v<N>.json`（别人抢先就采用胜者，最后统一核对合同哈希、`PI_EXEC_*` 与允许列表），同一版本之后的 attempt 沿用它；run、verdict、branch、integrate 的 G0 都核对记录；执行模型来源写进摘要；executor.json 缺失时各处从记录读回。写死的合同与绑定不同时只打 NOTE。
- **运行中切换的确认**（D8）：写入会改变 execution 或 contract 的生效绑定、而这一刻有 attempt 在运行时要 `--yes`；扫描时看不了的位置不当作“没有在运行”。
- **本机文件**（D3）：`.agent/dispatch.local.json` 只放本机 CLI 的命令，读写之前核对不被跟踪、已被忽略、不经过链接；命令的解析顺序为 `PI_DISPATCH_PI_CMD` → 本机文件 → PATH，run 在预检运行它之前就做批处理安全检查。
- **配置中心的命令**（4.1、D10）：`config runtime list|scan|add|remove|probe`、`config models`、`config profile show|add|edit|remove`、`config role show|set`、`config preset list|show|save|use|diff|remove`、`config doctor`（每个角色的就绪总览，只运行只读探测，不调用模型；`--record <task>.vN` 按一个合同版本的执行模型记录核验，命令与 run 的解析顺序相同；命令里有相对路径时报未就绪）；doctor 与 `config doctor` 共用 `pi_model_readiness`。
- **凭据不出现在输出与记录里**（D9）：共用检查 `secret_config_error`（键名像令牌也算）；配置中心的读命令先整份校验配置；内核读配置的唯一入口 `Repo.config()` 遇到疑似凭据就拒绝；三个命令入口的报错遮令牌形状；CLI 的输出照 doctor 用 `redact_secrets`；规则变严之前存下的快照与审计 target 不显示。
- 其他：`resolve_run_dir` 不跟随链接；决策插件题库在运行时与展示时先查链接；`tests/test_dispatch.py` 在 pytest 下失败的检查会让用例失败。
- 规则与技能：AGENTS.md（executor 的两种写法、改绑定要用户同意、`config` 子命令在 Codex 沙箱里的分类、新的 `.agent/` 文件）、plan-task（按角色写的合同）、check-pi-env（`config doctor`）、review-pi（执行模型来源与版本记录的 G0）、dispatch-pi（prepare 的记录与退出码）；README；`.claude/settings.example.json` 放行只读的 `config` 子命令。
- 测试：`tests/test_kit_roles.py`（配置 v3、运行中切换、凭据的各个入口、本机文件、配置中心的命令 M1–M10）、`tests/test_kit_config.py`（锁与事务 T1–T12）、`tests/test_dispatch.py`（内核 K1–K17：两个进程抢发布、旧持有者恢复后采用胜者、写法漂移、G0 的注入与坏 meta、链接与损坏的记录、本机文件与批处理包装）、`tests/test_kit_v300.py`（装进目标仓库后 `config role show` 与 `config doctor` 可用）。

## 2.11.0：3.0 第一轮——日志管理与插件管理（2026-10-18）

设计说明 [docs/themis-tally-3.0-四端分层解耦架构.md](docs/themis-tally-3.0-四端分层解耦架构.md)（总体，拟议第 2 版）与 [docs/themis-tally-3.0-r1-日志与插件管理.md](docs/themis-tally-3.0-r1-日志与插件管理.md)（第一轮，2gate 闸一四轮、闸二三轮后零 Blocking）。第一轮按 3.0 自己的做法推进：T1（`logs`）由规划端子代理写合同与 oracle（A 组），T2（`plugins`）由 Pi 作为合同端起草合同与 oracle、规划审核端审定后发布（B 组），两项实现都派给 Pi；实测记录在 `.agent/design/3.0-首轮实测.md`。

- **`logs`（`scripts/kit_logs.py`，只读）**：`list`、`show`、`search`、`usage`。证据枚举不走 `os.walk`，每一级先查链接（junction 也算），显式路径按段栈处理 `..`，所有写法的目标都还要 `resolve` 后落在 runs 根之下；列不出来的目录按层处理（runs 根退出 1、目标解析退出 2、其余跳过）；`usage` 汇总执行端的 `events-summary.json` 与 `--transcript` 给出的 Claude Code 会话记录（按 `message.id` 分组、只比较最终记录、流式中间记录不计数），只报 token、注明是下界。
- **`plugins`（`scripts/kit_plugins.py`）**：`list`、`show`、`verify` 只读，`enable`、`disable` 只改配置的 `plugins` 段。插件目录、清单、资源与决策插件题库在读之前逐级查链接（悬空链接也算），锁列只取 一致 / 漂移 / 无效 / 本轮不支持，链接类失败的原因写 `无效：链接`；状态用 `check_permission_intersection` 判定；改配置之前先查原配置，不合法就拒绝并附一条在原配置上执行得了的修复提示；写入只经 `write_checked`，决策插件生效时先核对题库并给出恢复顺序，`--dry-run` 与无变化走同一条检查链；变化摘要 `plugins.<键>: 旧 → 新`。带 `depends_on` 或 `conflicts` 的插件本轮不支持启用。
- **调度器**：`logs`、`plugins` 在 argparse 之前截获并整段转发（只消费完整合法的全局 `--repo`，遇到其他以 `-` 开头的词就交回 argparse）；`KIT_LOADED_FILES` 加两个文件（随之受保护、随 kit 发放）；公开 `is_link_or_junction` 与新增 `first_link_component`，前者对含 NUL 的路径返回假。
- **配置管理器**：`plugins` 键（`enabled`、`allowed_permissions`，只校验格式）与修复提示（先用整份校验模拟“执行之后的配置”，模拟通过才给出）；公开 `write_checked` 与 `plugins_section_error`。
- **决策插件**：`verify_battery_lock` 遇到读不出的问题清单也报 `battery_drift`，不再冒出 OSError（`config validate`、`prepare`、`doctor` 原来都会在这里冒堆栈）。
- 文档：README 命令表与功能列表、AGENTS.md 的 Codex 沙箱一节、`.claude/settings.example.json` 的放行规则。
- 测试：`tests/test_kit_logs_oracle.py`（规划端 oracle，93 个）与 `tests/test_kit_logs.py`（执行端，12 个）；`tests/test_kit_plugins_oracle.py`（合同端起草、规划审核端审定与增补，113 个，其中 4 个文件符号链接变体在没有权限的 Windows 上跳过）与 `tests/test_kit_plugins.py`（执行端，8 个）；`tests/test_kit_v300.py`（转发、链接谓词、安装布局）；`tests/test_kit_config.py`、`tests/test_kit_v280.py` 各有增补。
- 过程：两项实现各派了两次 Pi，第二次之后都由规划端按 rework.md 第四节补齐小缺口（T1 是列举之间的竞态，T2 是 show 与 list 的输出格式）；起草任务的返工基线只能手工建（总体设计 15.2 第 13 项）。

## 2.10.0：integrate 沿用检查结果，执行器的自检写法与解读清单（2026-10-15）

设计说明 [docs/themis-tally-2.10-集成沿用与执行器纪律.md](docs/themis-tally-2.10-集成沿用与执行器纪律.md)。2026-10-15 的评估选了两类小改动，每轮都省时间、少返工；用户决定的两项均选推荐项。改动都在调度器、规则文件与技能里，由规划端直接做。

- **integrate 沿用 `check --fresh` 的结果**：最近一次 `check --fresh` 没有中止、测的是同一棵候选树、合同的每条检查都跑过（含非必要的）、必要检查全过、没有改动候选文件或产生新文件，而预演合并得到的树相对候选树只在 `planner_paths`（合同、复审记录、设计说明）下有差异时，不建验证副本、不重跑；`integration.json` 记 `checks_reused`（哪份记录、检查时间、多出的规划文件），结果逐条标 `reused_from`。其余情况照旧重跑，并先打印原因（例如“当前末端相对候选多了规划路径之外的改动：README.md”）。`--recheck` 强制重跑，`--skip` 也意味着重跑；只看内容、不看时间。kit-install 那一轮 `check --fresh` 368 秒、integrate 370 秒，末端只比基线多了合同文件，这种情况现在省掉一遍全量。`check` 中止的记录也写 `mode`。
- **执行说明的“自检照抄”**：执行器有 shell 且合同授权 `local_test` 时，机器合同摘要在每条检查下面给出现成的写法：bash 是 `set -o pipefail; <命令> 2>&1 | tail -n 40`（cwd 不是 `.` 时前面加 `cd <cwd> &&`，env 写在命令前）；只有 PowerShell 时是 `& '<程序>' … 2>&1 | Select-Object -Last 40; "exit=$LASTEXITCODE"`。期望退出码不是 0 的检查写明期望值。第 5 条与 AGENTS.md 的截短规则改成“照抄这一行；自己临时写的测试命令接管道时，开头加 `set -o pipefail;`”。起因：有记录的两轮都掩盖了测试退出码（serve-loop 7 条、kit-install 12 条），写法都是照抄合同的检查命令再接 `2>&1 | tail -N`。
- **执行报告的 `interpretations`**：报告格式多一个必填列表，合同没写死、执行器自己定下的做法每条一项 `{"quote", "adopted", "reason"}`，没有就是空列表。规则第 6 条与 AGENTS.md 的“Pi 执行器”一节写明这类地方不算矛盾，按最合理的读法继续并写进这个列表。`report-status.json` 记条数，缺失或不是列表时记 `interpretations_missing`。摘要把它和 `contract_conflicts`、`unresolved_questions` 一样算作报告过的取舍，缺失时写一句备注。`review-draft` 的骨架与独立复审简报把它和事件流里的解读线索（`interpretation_mentions`，最多 10 条，带行号）并排列出。只提示，不挡门禁（用户决定）。起因：pi-native-events 与 kit-install 的执行器都只在推理里定下解读，报告的 `unresolved_questions` 是空的。
- **改名**：AGENTS.md（“本仓库用 Code-Kit 协作”）、`.codex/config.example.toml`，以及调度器的文档串和提示里的 PI-Kit 改成 Code-Kit（执行器照抄进过 `kit_install.py` 的文档串）。已经装进别的仓库的 AGENTS.md 不会被 `kit_install` 改写。
- 技能：review-pi（integrate 沿用的条件与 `--recheck`、自定解读的复审、自检照抄）、dispatch-pi 排错表两行、plan-task 的合同说明与 test-design、review-template 与 independent-review。
- 测试：`tests/test_kit_v2100.py`（40 个：沿用条件的每一种不满足、规划路径差异与配置、自检写法的 bash / cwd / env / PowerShell、执行说明与报告格式、报告字段的计数与缺失、摘要的三种情况、复审骨架的线索、改名）；`tests/test_dispatch.py` 新增 1 项场景（10 个检查：执行说明的自检写法与解读字段、缺字段的备注、复审骨架列出解读与线索、树相同与只多复审记录时沿用并落地、`--recheck`、`--skip`、多了 README 时重跑、最近一次 fresh 只跑了一部分时不沿用、之后的就地检查不影响沿用）。

## 2.9.0：安装与更新——Code-Kit 的第一轮实战（2026-10-15）

设计说明 [docs/themis-tally-2.9-安装与更新.md](docs/themis-tally-2.9-安装与更新.md)。用户决定让 Code-Kit 先在自己身上实战：Pi 执行器实现主体，规划端写 oracle、合同与复审，并第一次实机使用 2.8 的多命令变异、`review-draft` 与 `integrate`。实机记录见 [docs/ThemisTally实机反馈.md](docs/ThemisTally实机反馈.md)。

- **`scripts/kit_install.py`**（Pi 执行器实现，合同 kit-install.v1，attempt-001 600 秒一次通过）：`check` / `install` / `update <目标仓库> [--force]`。发放内容取自调度器的常量（`pi_dispatch.py`、`dispatch-pi.sh`、`KIT_LOADED_FILES`、四个技能的两份副本、五个示例与说明；不含 `__pycache__` 与 `.pyc`），每个文件一行状态 `ADD|SAME|UPDATE|KEEP|CONFLICT|APPEND|MANUAL|REMOVED`，最后一行 JSON 汇总。安装记录 `.agent/kit-install.json` 记每个文件装进去时的 sha256：目标仍是上次装的原样而 kit 更新了是 `UPDATE`，目标改过是 `KEEP`（不覆盖，`--force` 先备份到 `.agent/kit-backup/<时间>/`）。已有的 AGENTS.md 永远不写，只列出缺少的 kit 章节；`.gitignore` / `.gitattributes` 只追加缺少的规则；已有的 `dispatch.config.json` 不碰。目标不是 Git 仓库根、就是 kit 自己、路径上有符号链接或 junction、记录损坏等一律拒绝（退出 2），拒绝时一个字节都不写。
- **规划端补全**（独立复审建议 REVISE，依据是 R1；R1 是合同与 oracle 的疏漏，所以 PASS 加补全）：R1 写入用的临时文件名先查后用——目标里一个同名的符号链接原先会让 kit 字节写到仓库外，现在写前用 `lexists` 核对、临时文件以 `O_CREAT | O_EXCL` 新建，备份目录选名也用 `lexists`；R2 git 不在 PATH、记录嵌套过深、kit 缺文件与其余读写失败都是一行 `ERROR:` 加退出 2，不再抛堆栈；R3 AGENTS.md 的章节按合同第 3 条比较去掉首尾空白的整行；文档串里 kit 的名字；执行器拒绝用例的合法基线。oracle 补五个用例。
- **doctor 的 kit 检查**：`facts.kit` 报告布局（`source` 本仓库就是 kit、`installed` 装在本仓库、`external` 从外部 kit 目录运行）、缺少的运行时文件，装进来的布局再按安装记录列出安装之后改过与缺失的文件；都只作提示，不让 doctor 判失败。
- **`.gitattributes`**：`plugins/*/README.md` 与 `tests/fixtures/11/*.txt` 设为 `-text`。v2 的测试按字节核对它们，系统级 `core.autocrlf=true` 下新检出的 worktree 会把它们转成 CRLF，干净副本上的全量因此失败 6 项——这会让每一次 `check --fresh` 与 `integrate` 的全量检查失败。草稿树上的全量跑出来的。
- **`review-draft` 的说明注释**不再含占位记号：verdict 按行拒收含它的记录，原来填完判断也交不上（端到端测试一次替换掉所有占位，掩盖了它；实机第一次用就撞上）。
- 测试：oracle `tests/test_kit_install_oracle.py`（规划端，21 个用例）、执行器测试 `tests/test_kit_install.py`（5 个）、`tests/test_dispatch.py` 新增 doctor 布局场景并给 review-draft 加了注释的断言；`plan-task/test-design.md` 新增“写入安全按写入的每一个路径列”。

## 2.8.0：规划端吞吐与两处保护缺口（2026-10-15）

设计说明 [docs/themis-tally-2.8-规划端吞吐.md](docs/themis-tally-2.8-规划端吞吐.md)。执行端已经稳定（KitExperiment 最近 14 轮里 13 轮首轮 PASS），每轮的成本在规划端的手工步骤；另补 2.6/2.7 漏下的两处保护。用户决定的四项均选推荐项。

- **`integrate <run-dir>`**：验证后落地。建候选分支 → `git merge-tree --write-tree` 在对象库里预演合并到当前分支末端（冲突就停）→ 临时 worktree 停在末端、写入候选的改动（未暂存，与 `check --fresh` 同一布局），跑合同的 setup 与全部检查，前后快照都要等于合并结果 → 全部通过才 `commit-tree` 加主工作区 `git merge --ff-only` → `mark INTEGRATED --ref <新提交>` → 清理 worktree。主工作区从头到尾不停在 cherry-pick 的中间状态；冲突、检查失败、快进被拒（主工作区有会被覆盖的本地改动）都什么也不落地，退出码 1。落地要合同 `integration` 含 `merge`；只有 `local_branch` 时验证后建好提交、打印落地命令，退出码 3。有 attempt 在跑时拒绝落地（`--while-running`）；`--dry-run` 只验证；只对基线成立的检查可以 `--skip <ID> --reason`。记录在 `<run-dir>/integrations/NN/`。`branch` 与它共用建候选提交的代码，并在提示里指向 integrate。
- **`mutate` 一份清单多条命令，变异带预期**：`commands`（每条 `id`、`argv`，可选 `cwd`、`timeout_seconds`）代替两份清单，每条变异只套用一次、每条命令各跑一次；`expect_missed`（这些命令预期漏掉，例如合同留给 oracle 的规则）与 `equivalent`（等价理由，所有命令都预期漏掉）。结果行带 `[命令]` 与“预期内 / 意外漏掉 / 意外：标了预期漏掉却被抓住”，汇总按命令分预期与意外，`mutations.json` 多 `commands`、`unexpected`、`counts_by_command`（单命令清单的记录形状与输出不变）；退出码不变。决策模型只问意外漏掉的。`--check-anchors` 不符时列出最相近的至多 3 行，或每一处出现的行号与下一行。
- **`review-draft <run-dir>`**：按 review-template 写 `.agent/reviews/<task-id>/<attempt>.md` 的骨架（已存在要 `--force`）：基线、候选、模型、用时、token、门禁的机械部分（`evaluate_gates`）、DoD 的检查结果与目的、各轮变异（意外漏掉的写成固定格式）、执行报告的 `contract_conflicts` / `limitations` / `unresolved_questions` 与摘要“复审需要关注”的原文；判断留 `【待填】`。同时写 `<run-dir>/review-brief.md` 给独立复审。**verdict 拒收仍含 `【待填` 的复审记录。**
- **metrics 的最终去向与价格估算**：按各 attempt 的 `state.json` 分直接集成 / 补完后集成（SUPERSEDED 带 ref）/ 放弃 / 未定，加“最终集成率”与表里的“最终”列（KitExperiment：验收未通过的 8 个任务里 7 个补完后集成，最终集成率 97%）。配置新键 `pricing`（按 `<provider>/<model>` 给每百万 token 的 input / output / cache_read / cache_write 单价、币种、来源、日期），metrics 用 token 乘单价估算费用并注明来源；kit 不内置价格、不联网查。`config set` 的键路径只在第一个点处分开，`pricing.openai/gpt-4.1` 这样的子键可以写。
- **kit 自己加载的文件受保护**：`KIT_LOADED_FILES`（`scripts/kit_config.py`，`scripts/codekit/` 下的 `__init__`、`decisions`、`secrets`、`plugins`、`planner`、`planner_protocol`、`protocols`，`plugins/decisions/**`）并入内置的受保护路径：目标仓库把 kit 复制进 `scripts/` 时，合同不能把它们委派出去，执行器改了是 G2 越界。只列实际加载的，v2 参考实现的其余模块不在其列；单元测试用 import 扫描核对这份清单。
- **决策问题清单核对内容锁**：`decisions.load_locked_batteries` 先用 `codekit/plugins.py` 的 `validate_lock` 核对锁与 manifest，再核对 questions/ 下每份清单的字节与锁里的 sha256，多出或缺少都算不符（`battery_drift`；只差 CRLF 时直说）。`prepare`（决策生效时）、`doctor`、`config validate` 把它当错误；`collect`、`mutate`、`wait --assess` 本次不问、记一条无意见并在 summary 写明，命令照常完成。生成锁的脚本进 kit：`python scripts/codekit/decisions.py --write-lock plugins/decisions`（`--check-lock` 只核对）。`.gitattributes` 把 `plugins/decisions/**` 设为 `-text`：系统级 `core.autocrlf=true` 会在检出时把清单转成 CRLF。
- 技能：review-pi 第 5–9 步（多命令变异、复审简报、review-draft、integrate 与并行批次）、mutation-check.md 新增“多条命令与预期”、review-template 与 independent-review 的说明、plan-task 合同模板与指南的 `merge`、dispatch-pi 的并行批次。
- 测试：`tests/test_kit_v280.py`（15 个：内容锁的各种不符、`--write-lock` 逐字节重现与复审过的改动、受保护清单与 import 一致、变异清单校验、锚点提示）；`tests/test_dispatch.py` 新增 4 项场景（integrate 的落地、dry-run、没有 merge、冲突、末端上检查失败、快进被拒、有 attempt 在跑；多命令变异、锚点提示、review-draft、verdict 拒收；锁不符时 prepare / doctor / config validate 与运行中跳过、kit 文件不能进合同范围；metrics 最终去向、价格估算、`config set pricing`）。

## 2.7.0：配置管理器（2026-10-13）

设计说明 [docs/themis-tally-2.7-配置管理器.md](docs/themis-tally-2.7-配置管理器.md)。用户要求一个简单的配置管理器，能配置 Jev key 等；四项决定均选推荐项（CLI 加一次性本机网页、系统凭据库、全部键、规划端直接做）。

- **`scripts/kit_config.py`**（标准库单文件，调度器的 `config …` 子命令原样转发）：`show [--json]` 列出 `dispatch.config.json` 每个键的生效值、来源（config / default / 环境变量）与说明，决策模式的生效值与原因、标记文件、凭据来源；`validate` 整份校验（复用调度器各键自己的校验函数：`extra_protected_paths`、`planner_paths`、`commit_trailers`、`release_check`、`decisions` 等，未知键是错误，下划线说明键放过）；`set <键路径> <值>` / `unset`（值先按 JSON 解析，键路径最多两层；写前整份校验，无效不写；原子替换，保留说明键与顺序）；`init` 从 kit 的示例生成；`decisions off|shadow|on` 与 `decisions marker on|off`。
- **凭据库 `scripts/codekit/secrets.py`**：以环境变量名为名字；解析顺序环境变量 → 系统凭据库（Windows 凭据管理器经 `ctypes` 调 `advapi32`，`TargetName` 为 `code-kit:<名>`；macOS `security`；Linux `secret-tool`）→ `~/.config/code-kit/secrets/<名>`（0600，Windows 上 `icacls` 只留当前用户）；进程级开关 `CODEKIT_SECRET_STORE=system|file|off`。只报有无与来源，不报值。`decisions.py` 在环境变量缺失时问它；`doctor` 多报 `secret_source` 与 `secret_store_mode`。Windows 凭据管理器用一次性测试条目实机往返过（存、读、删）。
- **`config secret set <名>`**：一次性本机网页（`127.0.0.1` 随机端口、24 字节随机令牌路径、拒绝外来 Host、`no-referrer`、`autocomplete=off`、只接受一次 POST、十分钟关闭、不记日志），用户粘贴后值直接进凭据库；`--tty` 用 `getpass`；规划端只看到 `{"stored": true, "backend": …, "verified": null}`；`--verify` 存完向决策模型发一次最小请求（会联网、会花钱，要用户明确加）。`secret check` 报来源，`secret remove` 报从哪里删了；没有打印值的命令。
- **技能**：check-pi-env 第 8、9 步（配置与凭据都走配置管理器）、dispatch-pi 的决策一节、review-pi 的 `release_check.allow` 写法。
- 测试：`tests/test_kit_config.py`（12 个用例：配置命令、文件凭据库、假 advapi32 的 Windows 后端往返、一次性网页的令牌/Host/一次性/超时、命令从不打印值、决策模型取存着的 key）；`tests/test_dispatch.py` 新增 1 项场景 11 个检查（转发、doctor 来源、环境变量缺失时决策调用带上凭据库里的 key、标记文件、没有 kit_config.py 时的提示）；既有测试把 `CODEKIT_SECRET_STORE` 设为 off，不碰真实凭据库。

## 2.6.1：测试命令的退出码被掩盖时进“复审需要关注”（2026-10-12）

- **summary**：掩盖退出码的命令按是否测试或检查命令（pytest、unittest、run_tests、npm test、go test、cargo test、tox、compileall、mypy、ruff、eslint、tsc 等）分开：有测试命令被 `| tail` 之类掩盖时，写进“复审需要关注”——执行器没有看到被检查程序的退出码，报告里的 `reported_exit_code` 是推断值，以 `check` 为准；只有探索命令（grep、git diff 接 head）时仍是备注。`events-summary.json` 的 `masked_exit_commands` 每条多一个 `check` 布尔值。
  - 起因：KitExperiment serve-loop a001 的 15 条掩盖退出码的命令里 7 条是 pytest 自检（V01–V04 全部 `2>&1 | tail -n N`），2.6.0 的备注把它们与 8 条 grep/head 探索命令混在一起，独立复审逐条读事件流才分出来。
- **plan-task/test-design**：同一信号的两个窗口各钉一条（serve-loop 的 oracle 漏钉“运行当中的中断”，变异 M14 漏掉，独立复审顺带发现 `running` 标志放在建目录之后的缝）。
- 测试：`tests/test_dispatch.py` 的 2.5.0 场景改为核对关注项与 `check` 标记。

## 2.6.0：决策插件（Jev）与跨库引入（2026-10-12）

设计说明 [docs/themis-tally-2.6-决策插件.md](docs/themis-tally-2.6-决策插件.md)。把“便宜但要判断”的事交给决策模型：它对一个 state 回答类型化的问题（choice / score / noul），返回概率与置信度，不写文本。三条不变量：**决策只是意见，G0–G6、verdict、计数、退出码永远不读它**；**一切 fail-open**（无 key、超时、限流、422、畸形或自相矛盾的回复都记为“无意见”，命令照常完成）；**只发脱敏后的相关片段**，凭据只认环境变量名，记录不存 state 原文。本轮全部离线验证，真实调用 NOT_RUN。

- **插件 `plugins/decisions/`**（声明式：manifest、锁、`questions/*.json` 问题清单进内容锁，permission `network-decisions`）与受信任核心模块 `scripts/codekit/decisions.py`（标准库：问题形状校验、回复校验——概率键集合等于选项集合、和为 1、choice 必须是最大项、score 均值与分布一致——脱敏与“整段不发”、时钟预算、记录、可注入的传输）。接口形状按 TypeSafe 的 `POST /v1/systemone`；模型钉 `jev-1.13.0`（别名会漂移，调过阈值的要钉版本）。
- **配置** `.agent/dispatch.config.json` 的 `decisions`：`mode`（`off | shadow | on`，缺省 off）、`api_key_env`（缺省 `TYPESAFE_API_KEY`；自定义 `base_url` 必须配自己的变量名，官方凭据不会发给别的主机）、`model`、`timeout_seconds`、`budget_seconds`（每条命令的总时钟预算）、`max_state_chars`、`points`。标记文件 `.agent/DECISIONS_OFF` 一票否决；`plugins.enabled` / `allowed_permissions` 存在却没有列入时等同 off。配置写错在 prepare 就报（用法错误），不悄悄变成 off。
- **D1 报告筛查**（`run`/`collect`）：报告自述完成而无证据、自行解读合同、超出范围、弱化测试（noul）与误导程度（score）；summary.md 新节“决策”列出每题的 p 与置信度；`on` 模式下 p ≥ 0.70 或 severity ≥ 2 的进“复审需要关注”，每行标注“决策模型提示”。
- **D2 变异等价**（`mutate`，attempt 与 `--tree` 都是）：每条 MISSED 问“等价改写 / 测试缺口”；`mutations.json` 每条加 `decision`，`on` 模式下结果行加后缀 `决策：可能等价 p=0.85`；caught/missed/skipped/error 的判定与计数不变。记录在 `mutations/NN/decisions.jsonl`（`--tree` 在记录目录）。
- **D3 运行健康**（`wait --assess [--assess-interval 60]`、`status --assess`）：代码先算没有新事件多久、尾部是否重复，模型只判推进 / 被挡 / 打转 / 完成与建议（keep_waiting / prepare_next_contract / collect）；静默超过 180 秒时事实优先于模型；连续两次或一次高置信度的非等待建议才在 `on` 模式下提示。**永远不停止运行。**
- **`decisions replay`**：把 shadow / on 的答案与后来的 verdict、变异、tick 并排，按通过类 / 未通过类给每题均值：分不开的问题在这个仓库上不能开 on，分得开的阈值放在两者之间（官方“用自己的数据画曲线”）。`metrics` 多一行决策调用数、token 与估算费用。
- **`doctor`** 的 `decisions` 块：生效模式与原因、环境变量名与是否已设置（只记布尔值）、端点、清单摘要、官方 SDK 常量对照；`--probe-decisions` 发一次最小请求（会联网、会花钱，只在用户批准后）。
- **`release-check`**（来自 hermes-jev-skills 的 `check_release.py`）：扫描 `git ls-files -co --exclude-standard` 里的凭据形状、家目录路径（含 Windows 写法）、内网地址；仓库之外的拒绝清单（`CODEKIT_RELEASE_DENYLIST` 或 `~/.config/code-kit/release-denylist.txt`，命中只报编号）；二进制列为未扫描；扫到 0 个文件算失败；`--allow <glob>:<模式名>` 与配置 `release_check.allow` 放过假阳性。推送前跑它，代替口头提醒“夹具带本机路径前缀”。
- **DoD 的“目的”子句**（来自 opus-manager 的“为什么这样验收”）：`- D01: 文本；证据：V01；目的：…` 进 JSON 的 `definition_of_done[].intent`（可写在证据前后；老合同不受影响）；变异设计与独立复审按它判断。
- **技能**：plan-task / contract-guide 写“目的”子句；review-pi 读“决策”节的方法、D2 后缀的含义、推送前 `release-check`、独立复审可换另一家只读 CLI（复审记录写明工具与模型）；check-pi-env 的 doctor 决策块与探测要批准；dispatch-pi 的 `wait --assess`；hermes 的运维规则：先 shadow、日志安静不算在跑、在真正运行的地方验证、按时钟设上限。
- 语言风险（官方文档）：英语为主，中日韩准确率较低；问题全部英文，state 里优先放代码与命令。先 shadow 若干轮，回放之后再定。
- 测试：`tests/test_decisions.py`（pytest，20 个用例，离线）；`tests/test_dispatch.py` 新增 3 项场景 32 个检查（本机回放服务：shadow / on、fail-open、标记文件、配置错误、D3 的 state 与两次 tick、doctor、replay、metrics、release-check、intent）。另外去掉了 2.5.0 时重复追加的一份 `test_v250_summary_notes_and_doctor_note`。

## 2.5.0：把 KitExperiment 的教训回流（2026-10-12）

设计说明 [docs/themis-tally-2.5-回流.md](docs/themis-tally-2.5-回流.md)。2.4.2 之后 KitExperiment 跑了 13 轮，反馈文档“待改进（调度工具）”里的条目没有一条实现过；这一版全部处理，并把“每轮必须回流”写成 review-pi 的必做步骤。

- **`mutate --tree <路径>`**：对任意一棵树（规划端的草稿 worktree）原地做变异，不要求 attempt；判定与 attempt 模式是同一段代码（循环抽成 `_run_mutation_rounds`：只认退出码非 0 或超时，会话中断记为出错，只插入代码标出）。记录写到系统临时目录（结束时打印路径）或 `--out` 指定的空目录，不写进被变异的树；每条变异之后恢复原文件，结束时核对清单里的文件逐字节未变。`--check-anchors` 只核对每条 `old` 的出现次数，不运行命令、不写文件，有不符时退出码 1。attempt 模式的输出与记录不变。
  - 起因：三轮反馈点名“规划端最想要的”；规划端的临时脚本曾把任何非零退出码都算抓住，掩盖了会话中断。
- **`validate`**：Budget 的“时间分配”子项“约 N 分钟”合计超过 `max_wall_seconds_per_attempt` 的 70% 时警告（run-cli-once 的 31 分钟对 1800 秒在 validate 时就能看出）。DoD 行以“；证据”分隔，正文里的“证据”二字不再截断（win-supervise 的 D05 以“证据一半”开头被解析成空串）；没有“；证据”的老写法仍按第一个“证据”分，历史合同回放不变。
- **summary**：三类新备注——掩盖退出码的写法（`| tail`、`| head`、`|| true` 等，开了 pipefail 或读了 PIPESTATUS 的不计）、创建了临时目录而同一条命令里没有清理（`mkdtemp(`、`mktemp`；上下文管理器的 `TemporaryDirectory()` 不算）、执行器自己宣布裁定的短语（“judgment call”“I'll note this as an interpretation”“我理解为”等，与“提到歧义”分开列：报告没有列出 contract_conflicts / unresolved_questions 时是“复审需要关注”，列出了就是备注）。events-summary.json 多四个键：`masked_exit_commands`、`temp_dirs_without_cleanup`、`interpretation_mention_count`、`interpretation_mentions`。都只作提示，不参与门禁判定。
- **`doctor`**：不带 `--provider/--model` 时在 `notes` 写明未检查执行模型与凭据。
- **技能**：plan-task 加“新方向先量钉住面”“码名、事件名先在草稿上跑一遍”“oracle 的 harness 照顾进程内与持久两种对象”“heredoc 会折叠反斜杠”；review-pi 的 mutation-check 把“草稿上先跑一遍”改成 `mutate --tree` 的用法并加锚点预检；review-pi SKILL 加第 11 步**回流**：没有 Code-Kit 的改动提交或“本轮无需改动”记录不算收尾。
- 测试：`tests/test_dispatch.py` 新增 3 项场景（25 个检查）：`--tree` 的判定、恢复、记录位置、`--out`、`--check-anchors`、参数组合与基线失败；时间分配警告与 DoD 分隔；三类备注的识别、事件摘要与 summary.md、doctor 的提示。

## 2.4.2：提示只插入代码的变异（2026-10-07）

- `mutate` 读入清单后，对 `new` 包含完整 `old` 的变异给出 WARN：原代码仍在，只插入了新代码；插入的代码不改变被测行为时，漏掉说明不了缺少测试。
  - 结果行与 `mutations.json` 也标出这类变异（`只插入代码`、`insertion_only`），`mutations.json` 另记 `warnings`；不阻止运行，因为“在前面插入一个提前返回”是正当的变异。
  - 起因：KitExperiment supervisor-stream-facts 复审时，一条“回收之前计算事实”的变异只在前面多算了一次，回收之后的计算还在；结果是漏掉，几乎被当成测试缺口。
- 测试：`tests/test_dispatch.py` 新增 1 项检查，覆盖不改行为的插入（漏掉）、改变行为的插入（抓住）与普通替换。

## 2.4.1：变异结果写明日志（2026-10-06）

- `mutate` 每一行结果写出位置编号与日志路径，例如 `CAUGHT  M17 <名称>  退出码 1 ≠ 期望 0  日志 mutations/01/M17.log`。
  - 日志一直按清单位置编号；变异名称里自带的编号（例如 M37）与它无关。
  - 起因：KitExperiment 复审时在清单中间插入一项，抽查日志时看错了文件。
- 测试：`tests/test_dispatch.py` 新增 1 项检查，覆盖抓住、漏掉与跳过三种行。

## 2.4.0：调度器修完 KitExperiment 实机反馈的其余问题（2026-10-06）

2.3.0 之后，[KitExperiment 实机反馈](docs/KitExperiment实机反馈.md)“待改进（调度工具）”里还剩六项，这一版全部处理；另外修了一处回归。

- **shell 命令里的工作副本外路径**。2.3.0 只扫描命令里的主仓库路径；现在系统目录、家目录、其他仓库或 worktree 的绝对路径也记入 `outside_worktree_paths`（`main_repo: false`）。
  - 同一路径只记一次，带第一次出现的事件流行号与命令条数。
  - G2 只作提示，命令失败也提示：失败不代表没有读到。
  - 不计入的：`/dev/null` 与标准流、已由临时路径扫描记录的路径、`"$T"/x` 与 `$(pwd)/x` 这类接在变量后面的路径，以及第一段在本机不存在的“路径”（sed 表达式、正则一类的文字）。
  - 回放 KitExperiment 的全部 15 个历史 attempt：
    - runner a001 的 `ls /usr/bin/python3* /usr/local/bin/python3* /opt/homebrew/bin/python3*` 现在会列出；
    - 另有三个 attempt 的命令里出现测试数据或被测调用里的系统路径（`'PATH': '/usr/bin:/bin'`、`resolve_executable('/bin/sh', …)`、测试源码里的 `"/etc"`），只作提示。
- **执行说明第 5 条**。补上合规的截短写法：`T=$(mktemp -d); <命令> > "$T/out" 2>&1; echo "exit=$?"; tail -n 20 "$T/out"; rm -rf "$T"`。同时写明 `rm -rf "$T"` 之后不再接任何命令（`date`、`git status` 这类只读命令也不接），并点名主仓库、其他 worktree、家目录与系统目录都在禁止之列。
- **`rm -rf "$T"` 之后追加只读命令**：扫描不放宽，仍列为可疑命令；改从执行说明上避免这种写法。
  - 2.1.0 取消临时目录删除豁免时，Codex 审查给出过四种构造命令（删除不可达、只是注释、删的是字面量、变量实际指向源码），都能骗过“这条删除是安全清理”的判断。
  - “删除之后只剩只读命令”的判断同样依赖 shell 解析，所以不做。
- **validate 核对 Repository facts 里的 `.agent/` 文件**。路径规则原来要求首字符是字母或数字，`.agent/reviews/…` 这类点目录路径从未被核对。
  - 现在不在基线里的规划文件单独提示：执行器的 worktree 按基线创建，读不到它们，也不得去主仓库读。
  - 用 KitExperiment 的全部合同回放：只在 posix-identity-env v2 上提示，正是反馈里的那一例（上一轮复审与 v1 合同不在侧分支基线里）。
- **validate 比较“基线应失败 / 基线应通过”与 `expect_on_base`**。
  - Markdown 写了而 JSON 不同是错误：规划端以为 baseline 核对过探针，实际没有核对。
  - 只有 JSON 写了是警告：baseline 照常核对，只是 plan.md 里看不到。
  - 同一检查的几行说法不一也是错误。
  - derive-json 与 validate 共用同一个标注解析。
  - 两个仓库的 420 份合同只有 posix-identity-env v2 的 V06 报错（Markdown 写“基线应失败”，JSON 是 any）。
- **跨机器复审的提示**：
  - summary 记下派遣环境（platform、Python 与仓库路径）；
  - attempt 在另一台机器（按系统名比较）或另一处仓库派遣时，`check` 与 `verdict` 打印 NOTE，门禁 G0 留备注；
  - 执行 worktree 不存在时，G6 写明没有重新快照、只凭候选补丁的往返校验，此前是静默跳过；
  - verdict 除 G3 外也打印 G0 与 G6 的备注。
- **回归：validate 与 prepare 丢掉了合同校验的警告**。bbe0121（2026-10-03）引入固定字节加载时，`validate_contract` 返回的警告被丢弃，例如“必要检查没有被任何 DoD 引用”与“授权了 local_test 但工具集没有 shell”。现已恢复；两个仓库的现有合同因此多出 5 条“必要检查 V01 没有被任何 DoD 引用”。
- **测试**：
  - `tests/test_dispatch.py` 新增 17 项检查（共 288 项）；用 2.3.0 运行新测试时，其中 10 项失败、2 项守护已有行为。
  - 2.3.0 的主仓库扫描用例改为只比较主仓库记录：兄弟目录与 `/usr/bin` 现在记为工作副本外路径。
  - 旧行为特征化用例 LB-GATES-030 原来断言“worktree 不存在时 G6 没有备注”，那是标注为“可疑”的旧行为；现在按后继实现断言新增的备注。
  - 全量 unittest 1410 项通过，跳过 39 项。
  - `codekit01_legacy.py --check` 仍只有合同模板一处已知差异。

## 2.3.0：调度器按 KitExperiment 实机反馈修正（2026-10-06）

`scripts/pi_dispatch.py` 此前锁定在 a4fa199（2.2.2），用户同意解锁后修正以下四处。旧实现的锁定预期仍由 a4fa199 的 Git 对象生成，不受影响。

- **附件不再暴露主仓库路径**。合同与执行说明原来以运行目录的绝对路径附上，附件名会原样出现在发给执行器的消息里；KitExperiment 的两次运行中，执行器据此读取主仓库，第二次时合同已明文禁止。现在两份副本放在中性的临时目录里附上，内容与运行目录中的文件逐字节相同，运行结束后删除；`run.json` 记录副本的路径与 SHA-256。
- **访问主仓库判为 G2 不通过**。工具参数落在主仓库里，或 shell 命令里出现主仓库路径（例如 `cd "<主仓库>"`），`events-summary.json` 的记录带 `main_repo: true`，summary 标明“位于主仓库”，verdict 的 G2 判为不通过，只能显式豁免。本 attempt 的运行目录与附件目录仍记为自己的路径。主仓库以外的工作副本外路径仍只作提示。
- **扫描 shell 命令里的主仓库路径**。原来只看工具调用的路径参数，`cd <绝对路径>` 一类的访问漏报。
- **`mutate` 不再把 pytest 会话中断记为抓住**。变异让 KeyboardInterrupt 冒出测试时，pytest 以退出码 2 结束，后面的用例都没有运行；退出码 2 且日志里有 `!!! KeyboardInterrupt !!!` 横幅时，记为出错并写明原因。
- 测试：`tests/test_dispatch.py` 新增 9 项检查（共 271 项）；两处旧测试改为不依赖工作区版本号：fixture 表头的 `tool_version` 固定写旧实现的 2.2.2，`--version` 的用例核对格式与工作区声明的版本。全量 unittest 1410 项通过，跳过 39 项。

## 未发布：KitExperiment 迁移到 macOS 后的自测反馈

两个仓库从 Windows 拷到 macOS 15.7.9（x86_64）后，第一次在 POSIX 上跑全量自测：Python 3.9.6 下 1408 项中 4 项失败、66 项报错。

逐任务记录、有效做法与待改进项（含因调度器锁定暂未修改的扫描与执行说明问题）见 [KitExperiment 实机反馈](docs/KitExperiment实机反馈.md)。

- **产品缺陷：POSIX 上路径静态审阅不可用**。
  - 现象：`protocols._link_target_text` 直接引用 `stat.IO_REPARSE_TAG_MOUNT_POINT`，这个常量只在 Windows 上定义。macOS/Linux 上每个非链接分段都抛 AttributeError，`resolve_existing_path_for_review`、`seal_bytes` 与 `read_sealed` 因此无法使用。
  - 修复：改为模块常量（getattr，缺省 0xA0000003）。POSIX 的 lstat 没有 `st_reparse_tag`，标签按 0 处理。
- **产品缺陷：macOS 自带 Python 3.9.6 上导入有副作用（违反 01-A14）**。
  - 现象：导入 `codekit.sealing` 与 `codekit.baseline` 时会打开 `/dev/urandom`。原因是 secrets 与 tempfile 都导入 random，random 一导入就取熵播种。这正是 `dispatch-pi.sh` 首选的 `python3`；Python 3.12 不受影响。
  - 修复：sealing 改用首次使用才导入的代理，保留可被测试替换的模块属性 `secrets`；baseline 改为在函数内导入。
- **测试的平台假设：符号链接用例**。
  - 现象：PhysicalPathTests 与 SealingTests 用未解析的临时目录写绝对链接目标。macOS 上 `/var → /private/var` 是根外的系统链接，逐跳核对按设计判为 `E_PATH_ESCAPE`，用例测到的就不再是它要测的规则。
  - 修复：POSIX 上改用 resolve 后的临时目录，Windows 不变。
  - 产品行为不变：目标路径经过根外系统链接的绝对链接，仍按设计失败关闭。
- **测试的平台假设：legacy CLI 用例**。
  - Markdown 检查行按解释器文件名生成（macOS 上是 `python3`），三个用例却写死了 `python`。其中 LB-CONTRACT-018 因替换落空而空转通过，现补上替换前的计数断言。
  - LB-EXIT-026 用 PY 所在目录模拟“没有 git”，但 Xcode 的 `usr/bin` 里同时有 git。POSIX 上改为空目录，Windows 不变。
- **新增两项静态检查**：上面两处产品缺陷只在 POSIX 上，或只在 macOS 自带的 Python 3.9 上暴露，在 Windows 上跑自测发现不了。所以补了两项在所有平台都会运行的源码检查：
  - codekit 源码不得直接引用 `stat.IO_REPARSE_TAG_*` 与 `stat.FILE_ATTRIBUTE_*`；
  - F049 导入的模块在模块级不导入 random、secrets 与 tempfile。

  两项检查都能在修复前的源码上命中对应缺陷。
- **实测结果**：
  - Python 3.9.6 与 3.12.14 的全量 unittest 都是 1408 项全部通过，跳过 39 项：Windows/NTFS 特性、大小写不敏感的 APFS、未安装 jsonschema，以及归属其他模块的用例。
  - 两项静态检查是在全量运行之后补的，单独运行通过（ImportSideEffectTests 5 项）。
  - `tests/test_dispatch.py` 在两个解释器上都是 262 项全部通过。
- **规划指南（scheduler-exact-inputs 的实机反馈）**：plan-task 的 test-design.md 在“分支与类型逐项隔离”一节新增一行：
  - 多个参数共用一条类型规则时，每个参数各自用两种反例：与合法值相等的子类，以及不可哈希的值；
  - 说明 `None`、`5` 分辨不出 `isinstance` 与精确类型。
  - 实机：调度器合同只对一个参数测了不可哈希的值，`observe` 冒出 `TypeError`，要靠 v2 返工修正。
- **规划指南（KitExperiment runtime 移植的实机反馈）**：
  - plan-task 新增三条：
    - 要求与现有实现逐项一致时，把参考源码与参考测试放进基线，并由规划端提交 oracle 测试（逐字移植的参考测试、失败关闭用例、与参考逐项比较的差分测试）作为验收标准，不在合同里意译接口；
    - 草稿验证统计失败用例时把 pytest 的 `SUBFAILED` 算进去；
    - 列出要改掉的旧断言时写明“下列旧断言是错的”，不要只写“至少包括”的列表。
  - 实测结果：
    - 前四份只给意译接口的合同，候选都与参考不同；
    - 按新做法写的 v2 一次完成，canonical 层与参考逐个定义的 AST 相同，27 个变异全部被抓住。
- **执行器的临时文件写法**：
  - 问题：执行器为了“保留真实退出码”把检查输出写到固定的 `/tmp/v01.txt` 等路径再 `rm -f`，KitExperiment 已出现两次。
  - 改进：合同模板 Validation 一节与 AGENTS.md 执行器一节补上合规写法——直接运行检查命令，确要截短就用 `T=$(mktemp -d)` … `rm -rf "$T"`。
  - 未改动：`pi_dispatch.py` 的执行说明属于锁定的旧实现（a4fa199），本次没有修改。
- **跨机复审**：在 macOS 上复审了 Windows 上派遣的 attempt。
  - in_place 检查因 worktree 不在本机而拒绝运行；`check --fresh` 按 prepare 时记录的 `core.autocrlf=true` 快照，与候选树一致。
  - `verdict` 在 worktree 不存在时跳过重新快照，以候选补丁的往返校验为准。

## 未发布：Fiction-Wiki 的 macOS 执行反馈

- 离线适配器现在要求 `run_started` 恰好出现一次且位于序号 0，拒绝拼接或重放前缀被误结算为成功；新增对应回归测试。

- 修复Bash3.2在`set -u`下展开空数组导致包装器无法启动的问题；保持Python版本检查、解释器回退、参数与退出码传递。
- 增加包装器回归场景，覆盖python3、python、py -3、全部不可用及带空格/字面量参数。
- 新增`plan-task/test-design.md`：合法基线与独立反例、非空/partial分支、类型边界、逐字段摘要与真实模型链。
- 委派清单和合同模板加入按实机反馈控制任务大小与时间分配；已开始任务不能改名重置预算。
- 执行说明加入反例隔离指引，以及检查完成后转报告、时间不足明确未运行项的要求。
- 复审指南区分机械caught和有效行为捕获；记录P1-01/P1-02各两轮的成果、剩余测试缺口与执行范围问题。详见[实机反馈](docs/Fiction-Wiki实机反馈.md)。
- 独立复审说明禁止通过环境工具隐式写入，或借用其他检查正在清理的临时环境；需要复现时由主验收端提供稳定解释器或执行探针。
- P1-03再次出现固定临时路径读写/删除后，临时路径扫描改为保留每个不同的命中片段，摘要逐条展示事件号、命令行号与摘录；超过50条时明确标出未展示数量及原始证据位置。这是事后取证改进，不是命令阻断或沙箱。
- 明确故意改坏实现的变异默认由验收端执行，local_test不自动授权额外变异；补充真实旧版本标识与跨集合唯一性的合同设计提醒。
- 根据legacy适配验收补充同码守卫的独立反例、必要检查真实退出码与验收侧错误变异纠正案例；区分实现正确、测试遗漏和规划补充。
- 根据决定记录验收补充required-nullable精确错误、关联条件同码遮蔽、非空投影与DB/DTO默认值分层；必需字段测试使用独立预期清单，避免随实现缺陷一起漏测。
- 明确实际JSON入口须有合法正例及反例，子DTO的缺字段测试不能替代顶层协议证明；独立复审按候选树汇总追加变异，不能只看最新的小清单。
- 区分可独立违反的规则与被其他约束蕴含的边界；无法构造单一语义错误时，分别核验接受集合、字段错误协议及Schema，不把等价变异算成产品漏洞。
- 独立复审先核对worktree与仓库相对路径；错误glob和截断目录列表不能证明基线已删除，也不能据此自行换到主工作区验收。
- 测试返工逐项核对原缺口；保留有效覆盖允许修正旧输入与弱断言，不能以纯追加行数或零删除代替验收。
- 与 2.2.0–2.2.2（WoMovieTest netperf 反馈）合并：执行说明第 7 条用本节的写法；第 8 条（变异检查由验收端做、临时改坏时备份放工作目录内）与第 9 条（反例隔离、摘要逐字段验证）并存。

## 2.2.2（2026-09-24）：Repository facts 的路径也按检查 cwd 找

| 反馈 | 改进 |
|---|---|
| 2.2.1 的「Repository facts 文件不在基线」核对把一份合同里相对项目子目录（检查的 cwd `UITest/`）写的 8 个路径全报成不存在：合同习惯按检查的 cwd 写相对路径 | 除仓库根外，也按合同 `checks` / `setup` 里每个 `cwd` 各找一遍，任一命中即算存在 |

**自测**：`test_v22_netperf_feedback` 增至 17 项断言；全套自测通过。

## 2.2.1（2026-09-24）：同一项目 P3 阶段的两条反馈

| 反馈 | 改进 |
|---|---|
| `netperf-diff` 与 `netperf-report` 并行派遣，diff 合同的 Repository facts 写着 `report.ts` 的类型「基线已含」，其实那是同批另一份合同才会产出的文件。执行器正确地按停止条件 BLOCKED（149 s，零改动），但一轮 attempt 与一次验收就此花掉 | `validate`（prepare、baseline 同样经过它）核对 Repository facts 里用反引号点名的仓库相对文件（至少一个 `/`、有扩展名、不含通配符、不在 `allowed_new_files` 里）是否存在于基线：缺失即 WARN「Repository facts 提到的文件在基线 … 中不存在——若它由同批的另一份合同产出，等那份集成后再以新 HEAD 为基线」。自测里示例合同点名的虚构文件现在先放进测试仓库的基线 |
| `branch` 的输出用「→」连接分支名与提交，规划端在 cp1252 控制台里用 grep 抓提交 ID 时得到乱码 | `branch` 另打印一行纯 ASCII 的 `commit=<sha> branch=<name>` |

**自测**：`test_v22_netperf_feedback` 增至 16 项断言；全套自测通过。

## 2.2.0（2026-09-24）：WoMovieTest netperf 项目的反馈

在 WoMovieTest（TypeScript + Playwright 的 UI 回归仓库）上由 Claude Code 2.1.281 担任规划端，把「网络性能压榨点探查」拆成 13 份合同交给 `step/step-5-preview`（thinking high）。规划端在 `.agent/reviews/pi-kit-feedback.md` 里记录了 11 条反馈，逐条处理如下（#5 核实不成立：`doctor --out` 本来就会创建 `_env/`）。

| 反馈 | 改进 |
|---|---|
| `contract-guide.md` 说 setup 要手工补进 JSON，其实 `derive-json` 会解析 Markdown 的 `## Setup` 节，模板与指南都没提 | contract-template.md 增加可选的 `## Setup` 节；contract-guide 第六节写明 Markdown 也能写 setup 行，validate 不比较它 |
| 按「先提交合同再派遣」的流程，HEAD 必然比 base_sha 多一个合同提交，13 份合同 13 次 WARN「base_sha 不是当前 HEAD」，真正该看的警告被淹没 | validate / prepare / baseline：base 与 HEAD 的差异只在规划路径（`planner_paths`，缺省 `.agent/plans/**` 等）时降为 `NOTE`，并列出差异文件；差异碰到代码时仍是 WARN。`_print_messages` 认识 `NOTE：` 前缀 |
| Windows 上 `core.autocrlf=true` 时每次 `git add .agent/**` 都刷一屏「LF will be replaced by CRLF」 | `gitattributes.append.txt` 追加 `.agent/** text eol=lf` |
| 目标仓库已有 AGENTS.md 时，README 只说「合并内容」；实际还要给执行器加项目禁区（不打生产站、不读凭据目录） | AGENTS.md 执行器一节新增「本仓库额外的禁区」占位；README 安装步骤写明合并时的三个决定 |
| `baseline` 对只新增测试文件的合同，V03 在基线上必然 failed，输出「基线上未通过（修复后应通过）」读起来像修复类任务 | 检查没有 `expect_on_base`、日志显示找不到文件或用例（`Could not find`、`ENOENT`、`no tests found`、`collected 0 items`、`找不到`…）时，说明改为「只新增测试文件的合同在基线上本就如此，属正常；有效性改用变异检查证明」 |
| dispatch-pi / review-pi 写「第一个候选 ff-only」，前提是 HEAD 仍是基线；按上面的流程 ff-only 必然失败 | 两个技能改为「HEAD 仍是基线才 ff-only，否则 cherry-pick」；`branch` 按当前 HEAD 直接打印合适的集成命令 |
| 漏掉的变异由规划端补测试，这一步没有痕迹 | review-template 的变异一行改为固定格式：`<变异名> → 归因 → 处理`，便于从复审记录统计 |
| **collect-cdp 的 verdict 被 G6 拒绝**：列出的「被修改的候选文件」全是 `.agent/**` 等基线文件。根因是系统级 gitconfig 在运行期间被外部重写（`core.autocrlf` 由 true 变 false），autocrlf=true 检出的 CRLF 工作副本在重新快照时不再归一 | prepare 在 meta.json 记录生效的 `core.autocrlf`（`git_autocrlf`）；`snapshot_tree` 与 `tree_from_patch` 一律 `git -c core.autocrlf=<记录值>` 执行（候选、check 前后、fresh 副本、mutate、verdict、branch、cleanup 全部沿用），证据不再随后来的全局配置变化漂移。G6 仍有差异时，用 `git diff --ignore-cr-at-eol` 判断是否只差行尾，是就提示「core.autocrlf 在运行后被改动（记录 X，现在 Y）」而不是「候选被修改」。doctor 记录 `repository.git_autocrlf` |
| 三个执行器都自发做突变反测，写法都是 `T=$(mktemp -d)` 暂存原文件、改坏、跑测试、cp 回来、rm -rf，每次触发「可疑命令 + 临时目录」两类提示 | AGENTS.md 与执行说明写明：验收端会用 `mutate` 做变异检查，执行器不必自做；确要临时改坏，备份放工作目录内并在同一条命令里删除 |
| 执行器自述「S01 未执行」，其实 prepare 已经跑过 setup；执行器看不到 prepare 的日志 | 执行说明新增「准备阶段已经做过的事（prepare）」：列出每条 setup 的命令、cwd、退出码，注明不必重跑 |

**实机结果**（截至 2.2.0 发布时）：P1 采集层 4 份合同已派遣，3 份 PASS 集成（url-headers 186 s、collect-perf 384 s、collect-cdp 873 s），变异检查分别 10 抓 9、8 抓 6、10 抓 10；漏掉的都归因为合同测试清单遗漏，由规划端补测。中风险的 collect-cdp 用 `pi-reviewer` 做了独立复审，8 条发现均不阻断。

**自测**：新增 `test_v22_netperf_feedback`（13 项断言），全套自测通过；每处修正都有对应断言。

## 2.1.0（2026-09-23）：Codex 规划端试跑的反馈

在 WoMovieSubCheck 上第一次由 Codex CLI 0.156.0 担任规划端，完成一个子任务的规划、派遣与验收（a001 REVISE → a002 PASS）。Codex 在该仓库的 `.agent/reviews/export-relative-output/tooling-notes.md` 中记录了 10 条工具问题，逐条核实后处理如下。

| 反馈 | 改进 |
|---|---|
| a001 的执行器用 `tempfile.mkdtemp()` 在工作目录外建目录并 `os.chdir` 进去，留下两个空目录。自动范围检查没有发现（越界 0），是 Codex 复审时人工发现的，判 SCOPE_VIOLATION | 事件摘要新增 `temp_path_uses` 与 `temp_path_use_count`：命令中出现 tempfile、mktemp、`/tmp`、`/var/tmp`、`$TMPDIR` / `$TEMP` / `$TMP`、`%TEMP%`、`AppData\Local\Temp` 等写法时，记下行号，一律列入“复审需要关注”。<br>扫描前先把工作目录与本 attempt 运行目录换成 `<worktree>`，因为默认的 worktree 就建在系统临时目录下。只屏蔽认得准的完整参数：左右边界、引号与空格都按完整参数判断。同名前缀的兄弟目录、引号前后的拼接、转义的引号、反斜杠转义的空白、含变量的路径、用 `..` 跳出去的路径，认不准就不屏蔽，照常计入。`<worktree>` 里名叫 tmp 的子目录不算临时路径，`>/tmp/x` 这样不带空格的重定向照常计入。<br>AGENTS.md 与执行说明写明：临时文件是“不访问工作目录以外的路径”唯一的例外，用途只限中间产物，只能用测试框架管理的目录，或在同一条命令里用 `T=$(mktemp -d)` 新建、以 `rm -rf "$T"` 作为最后一步。<br>1.2.4 的“删除本条命令用 mktemp 新建的临时路径不算可疑命令”取消：这类删除照常列为可疑命令，由复审核对。原因见下文的 Codex 审查 |
| “contract_conflicts: none found. Let me double check for inconsistencies …”被提示为“提到合同有歧义或矛盾” | 提示改为“提到合同的歧义、矛盾或一致性，可能只是在检查，需要核实”，这正是 Codex 在原始反馈里建议的两种做法之一。<br>排除规则只新增一类：关键词后面直接跟着独立的否定答案，例如 “inconsistencies: none found.”“矛盾：无。”，或报告标题“### 合同矛盾”下一行的“未发现。”。“矛盾：未发现解决办法”这类答案后面还有别的内容的，仍然计入。<br>只是在检查的句子不排除，试跑的那一处仍会提示。单独的 no 不算答案；答案之后必须是句末标点、文本结尾，或换行后接空行、标题、列表。<br>1.2.0 的否定前缀收紧为必须紧挨关键词，中间只允许 any、real、seem、internal、任何、发现这类固定的填充词：“no fix for this inconsistency”“不可调和的矛盾”“not merely inconsistent”“不仅矛盾”都仍然计入。双重否定（cannot … without、isn't without、not un-、并非没有）照常计入；句点后面紧跟标识符时（如 `None.__class__`）不算句末 |
| 沙箱内 doctor 报“执行模型不在可用模型列表中”，沙箱外正常 | doctor 记录 `executor_model_list`：退出码、行数、没有表格时的原因、脱敏后的 stderr 末尾。<br>- `pi --list-models` 本身失败时单独报告，建议在沙箱外运行，`executor_model_listed` 记为 null；<br>- 模型表格只解析表头之后的行。pi 0.87 没有可用或匹配的模型时，输出的是一句说明而不是表格。现在分别报告“pi 没有任何可用模型”（多半读不到 `~/.pi/agent`）与“没有与该模型匹配的”；<br>- doctor、预检与 smoke 的结果写出之前统一脱敏，因为 pi 转述 models.json 的解析错误时可能带出其中的凭据。<br>&nbsp;&nbsp;- 先去掉 ANSI 样式；文本里嵌着的 JSON 对象或数组按键名处理，包括日志前缀后面跨行的对象与嵌套在字符串里的 JSON：只遮敏感键下的字符串，计数与布尔值保留；这些 JSON 一律按脱敏后的结构重新写出，不照抄原文，因为重复的键解码后只剩最后一个值，原文里前面的值可能就是凭据；<br>&nbsp;&nbsp;- 其余按文本处理：PEM 私钥整块遮蔽；疑似凭据的键（含 Authorization、API key，键名可以带任意层转义的引号）后面的值一律遮到行尾，连同后面缩进的续行；值在本行确定不了结束时（空值、以 `{` `[` 开头、以逗号或反斜杠结尾、YAML 块标量（`|` `>` `|2-` 等，可以带 # 注释）、引号没在本行闭合），遮蔽这条输出的其余部分，所以每行带前缀的多行日志、隔着空行的对象也不会漏；常见的令牌前缀也会遮蔽；<br>&nbsp;&nbsp;- 事件摘要中的错误信息先脱敏再截断，`final_error` 同样脱敏。<br>原始记录不改动：派遣的事件流与 stderr 在本机被 Git 忽略的 `.agent/runs/` 中；smoke 的原始日志在系统临时目录的 `pi-smoke-*` 中，成功且没有 `--keep` 时删除 |
| branch 到最后一步才报 Git 身份缺失 | 用 `git var GIT_AUTHOR_IDENT` 与 `GIT_COMMITTER_IDENT` 判定，与 commit-tree 同一套规则。<br>- doctor 提前给出备注，并记录 `repository.git_identity`；<br>- branch 在按补丁重建候选树、写任何 Git 对象之前拒绝，并列出可用的环境变量 |
| 候选提交自动附上配置中的 Claude 署名，与 Codex 规划端不符 | branch 新增两个参数：<br>- `--trailer "Key: value"`：可重复，追加在配置的尾注之后；<br>- `--no-config-trailers`：去掉 dispatch.config.json 的固定尾注。<br>尾注含回车、换行等控制字符时报用法错误，配置中的尾注同样校验；标题中的换行合并成空格，主题行始终是一行 |
| 提权命令列表漏了 `verdict` | `verdict` 会重新快照候选，要写 Git 对象。AGENTS.md、dispatch-pi、README、`.codex/config.example.toml` 的列表都补上 `verdict`，并补上 `smoke`：它在系统临时目录中运行，并联网调用模型。只改 `.agent/runs/` 中状态的 `mark` 列入可以在沙箱内运行的命令 |
| PowerShell 把 `wait` 的退出码 3 显示成 1 | 文档写明在 PowerShell 中用 `…; exit $LASTEXITCODE`，并说明 `python scripts/pi_dispatch.py` 与 bash 入口等价 |
| 沙箱内 pytest 访问共享临时目录，报 WinError 5 | AGENTS.md 写明两种做法：把测试临时目录放进工作区，或在沙箱外运行。前者先 `mkdir -p .agent/runs/_tmp`，再用 `--basetemp=.agent/runs/_tmp/pytest`：<br>- pytest 不会创建上级目录；<br>- `.agent/runs/` 被 Git 忽略，不会改变主工作区的指纹；<br>- pytest 每次运行前会清空 basetemp，只能指向专门的目录 |
| 只补测试的任务，baseline 只能说明“缺用例”，不能证明测试有效 | plan-task 按检查的形态写：<br>- 只选中新增测试节点的检查写“基线应失败”，并写明原因是缺用例；<br>- 运行已有测试文件或整个套件的检查照常通过，按回归保护写；<br>- 测试的有效性一律用变异证明：在 DoD 中列出必须抓住的最小变异，验收时用 `mutate` 核对 |
| prepare 提示“在 worktree 中按项目规则准备依赖”，与 dispatch-pi 的要求不一致 | 提示改为与技能一致：出新版本合同补上 setup，再重新 prepare；不在 worktree 里手工准备，否则 `check --fresh` 无法复现 |

**用真实历史回放**：用 WoMovieSubCheck 的 50 个历史 attempt，对比 2.0.0 与 2.1.0 的事件摘要。
- 工作目录外的临时路径用法有 67 处，分布在 19 个 attempt 中。多数是执行器在 `python -c` 检查里用 `tempfile.mkdtemp()` 建了目录却没有删除，这正是新规则要提示的。
- 屏蔽工作目录之前，这个数字是 270 处：执行器用绝对路径 cd 进自己的 worktree，也被当成了临时目录。
- 可疑命令从 1 条变为 2 条，多出的是原来被豁免的 mktemp 删除。
- 歧义提示从 48 处变为 49 处：否定前缀收紧后，“These aren't strictly contradictory”这类带保留的说法会提示。

**自测中发现的既有缺陷**：在 Windows 上，`branch` 生成的提交说明是 CRLF 换行。
- 原因：说明文件用文本模式写入，commit-tree 原样写进提交对象。
- 修正：改为按字节写入，并加了回归测试。
- 影响：WoMovieSubCheck 的 94 个可达提交里没有 CRLF 的提交说明。

**Codex 审查**：用本机 Codex CLI 0.156.0（只读沙箱）审查，原文与逐条处理见 [docs/Codex审查-2.1.md](docs/Codex审查-2.1.md)。
- 第一轮结论为 REVISE，提出 12 条发现，全部核实成立。两条高严重度：
  - 歧义过滤会漏掉明确发现的矛盾；
  - 临时目录的“已清理”判定会被不执行的删除骗过。更严重的是，`T=$(mktemp -d >/dev/null; printf %s src); rm -rf "$T"` 这种删源码的命令，也会被当成清理临时目录。这个漏洞从 1.2.4 起就存在。
- 第二轮复核：12 条中 8 条已修正、4 条部分修正，另有 6 条新发现。
- 第三轮复核：第二轮的 10 项中 3 项已修正、7 项部分修正，另有 8 条新发现。当时换成了白名单式的 bash 语句切分。
- 第四轮复核：15 项中 4 项已修正、11 项部分修正，另有 10 条新发现（8 条中、2 条低）。例如：
  - 赋值后面接管道或 `&`，其实是在子 shell 里执行；
  - `printf -v "T"` 与 `command exit` 能绕过检查；
  - heredoc 的结束词只匹配了前缀；
  - 相邻句子的否定其实在说别的。
- 第五轮复核：减法去掉的各项都判为“已不适用”，Codex 另核对了 25 条历史反例，确认没有因此漏掉提示。剩下的三处另有 5 条中、1 条低的发现，都改成了最保守的写法：
  - 路径屏蔽的左边界、引号拼接与带空格的参数；
  - 否定前缀跨越任意字符；
  - “no. 4”这类编号与换行续写被当成否定答案；
  - 多层转义的 Authorization 与含反斜杠的值漏遮。
- 第六轮复核：标出两条阻止发布的问题，一并修正：
  - 常见日志格式下的脱敏缺口：日志前缀后的多行 JSON、`API key` 的写法、键名后的 ANSI 样式、折行的 Digest；
  - 上一轮引入的回归：`>/tmp/x` 这样不带空格的重定向漏提示。
  另有两条不阻止发布的低严重度问题，也已修正：路径屏蔽的少见写法（引号前的拼接、转义的引号、变量），以及双重否定与 `None.__class__` 这样的句点。
- 第七轮复核：只剩一条阻止发布的问题：每行带前缀的多行日志、不缩进的 PEM 私钥、隔着空行的续行仍会漏遮。改为值在本行确定不了结束时遮蔽输出的其余部分，PEM 整块遮蔽。另有四条不阻止发布的低严重度问题，也已修正：
  - JSON 扫描的平方级耗时：只在像 JSON 开头的位置尝试解析，占位符一次还原；
  - 反斜杠转义的空白；
  - 两种双重否定；
  - NUL 与占位符的碰撞。
- 第八轮复核：结论为 PASS。Codex 认为“遮蔽其余部分”损失的诊断细节可以接受：退出码、模型行数、认证结果等独立记录仍然保留。另有三条不阻止发布的低风险残余，提交前一并修正，并请 Codex 针对这三处做了第九轮确认：
  - YAML 块标量（`password: |-`）的值在下一行；
  - `[2026-09-23 12:34:56]` 这样的时间戳被当成 JSON 数组候选，长日志变慢；
  - 深度过大的完整 JSON 在按结构脱敏时仍会抛出 RecursionError。
- 第九轮确认：指出第八轮收尾时顺带加入的“没有需要遮蔽的 JSON 照抄原文”引入了回归：重复的键解码后只剩最后一个值，原文里前面的凭据会原样保留。已撤回这一改动；YAML 块标量补上带注释与数字在前的写法。随后请 Codex 做了第十轮确认。
- 第十轮确认：结论为 PASS。另指出一条不阻止发布的低风险问题：重新写出 JSON 时，原文里转义的孤立代理码点会变成按 UTF-8 写不出去的字符，让预检的写出步骤异常退出。已改为恢复成 JSON 的 Unicode 转义，并补回归测试。
- 各轮发现全部核实成立。

**结论是做减法**：四轮下来，这几处检测总能被构造的写法绕过。它们只是给验收端的提示，想在提示阶段替复审判断“已清理”“只是在检查”，得不偿失。历史回放也显示，被删掉的豁免几乎没有省下提示：mktemp 删除豁免只起过一次作用，“已清理”降为备注在真实数据里也只有一处。所以：
- 去掉“已清理”判定与 1.2.4 的删除豁免，连同为它写的 bash 语句切分；
- 去掉“只是在检查”的排除；
- 保留确定性高的部分：路径屏蔽、紧跟在关键词后面的独立否定答案、脱敏。

每处修正都有回归测试。在副本上逐个退回修正做变异验证，48 个变异全部被测试抓住。自测从 199 项增加到 235 项。

## 2.0.0（2026-09-23）：规划端通用化，同时支持 Claude Code 与 Codex；规则统一到 AGENTS.md

| 变动 | 说明 |
|---|---|
| **AGENTS.md 成为唯一的规则文件，删除 CLAUDE.md** | 原 CLAUDE.md 的规划端规则、`.claude/rules/agent-files.md` 的 `.agent/` 目录规则都并入 AGENTS.md。开头新增“角色判定”：收到 `TASK:` 合同的是 Pi 执行器，只适用执行器一节；其余情况是规划端。<br>- Codex 与 Pi 原生读取 AGENTS.md；<br>- Claude Code 2.1.277 起在没有 CLAUDE.md 时原生读取；<br>- 仓库另有 CLAUDE.md，或 Claude Code 不能原生读取时，用一行 `@AGENTS.md` 导入。<br>AGENTS.md 约 8.5 KB，低于 Codex 默认的 32 KiB 读取上限 |
| **技能的唯一来源改为 `.agents/skills/`** | Codex 原生读取这里的技能，Claude Code 只读 `.claude/skills/`，所以新增 `sync-adapters [--check]`：<br>- 把四个 PI-Kit 技能整目录复制过去；<br>- `--check` 只比较，不一致时退出 1；<br>- 不碰仓库自己的其他技能。<br>Pi 也会发现 `.agents/skills`，但调度器启动执行器时本来就带 `--no-skills`，执行器看不到规划端技能。用 `codex debug prompt-input` 实测（Codex 0.156.0）：四个技能与 AGENTS.md 全文都被读入 |
| **技能正文不再绑定 Claude Code** | 技能之间按名称引用；两个工具的调用写法写在 AGENTS.md 与 README 中（Claude Code `/名称`，Codex `$名称`）。`$ARGUMENTS` 后加了一句说明：它在 Codex 中不会被替换，参数就是用户调用技能时附带的文字。check-pi-env 与环境模板同时记录两种规划端的事实（版本、模型与推理强度、规则文件、技能、Codex 的沙箱 / 审批 / 项目信任） |
| **独立复审要求与工具无关** | 复审要求移到 `review-pi/independent-review.md`，并补充“合同列出的每条规则是否都有测试把守”以及读取变异检查记录。<br>- Claude Code：`pi-reviewer` 子代理改为薄适配层，读取这份要求；<br>- Codex：用 `codex exec --sandbox read-only` 另开会话 |
| **新增 `wait <run-dir> [--timeout 秒]`** | Codex 没有后台完成通知。`wait` 阻塞等待 attempt 结束（缺省最多 540 秒）：结束时退出 0，仍在运行时退出 3 并打印进度；刚在后台启动、还没开始的 attempt 最多再等 60 秒 |
| **Codex 的沙箱与配置** | `prepare`、`run`、`check`、`baseline`、`mutate`、`branch`、`cleanup`、`collect` 会写 Git 元数据（`.git` 下的 objects、worktrees、refs）或仓库之外的 worktree，`run` 还要联网。`workspace-write` 沙箱中 `.git` 是只读的，所以这些命令要批准在沙箱外运行。`validate`、`derive-json`、`status`、`metrics`、`wait`、`doctor`、`sync-adapters` 可以在沙箱内运行。新增的 `.codex/config.example.toml` 只设置推理强度与审批策略的项目默认值 |
| **调度器** | 受保护路径加入 `.codex/**`，执行说明与机器合同摘要同步列出 `.agents/`、`.claude/`、`.codex/`。doctor 同时记录 `claude` 与 `codex` 的版本，并提示以下情况：<br>- 有 CLAUDE.md 却没有 `@AGENTS.md`；<br>- AGENTS.md 超过 32 KiB；<br>- Claude Code 技能副本不一致；<br>- 仍是 1.x 布局。 |
| **升级说明** | README 新增“从 1.x 升级”：移动技能目录、合并规则、删除 CLAUDE.md、运行 `sync-adapters`。合同格式、证据目录与状态没有变化，已派遣的合同与证据不受影响 |

**Codex 审查**：用本机 Codex CLI 0.156.0（gpt-6-astra，只读沙箱）做了六轮审查，原文与逐条处理见 [docs/Codex审查-2.0.md](docs/Codex审查-2.0.md)。
- 第一轮全面审查，提出 8 条发现；
- 第二至第五轮复核上一轮的修正，各发现一处遗漏；
- 第六轮结论为 PASS。

全部发现都已核实成立并修正：
- `sync-adapters` 删除旧副本前，校验解析后的路径确实在仓库内；`.claude`、`.claude/skills` 或技能目录是链接时拒绝，以免删到仓库外或删掉 `.agents/skills` 中的源；读取时也不跟随链接；
- 升级步骤补上 `mkdir -p .agents/skills`，并要求先把 CLAUDE.md 与 `agent-files.md` 中项目自己的规则迁进 AGENTS.md，再删旧文件；
- 不再说项目配置能免去审批：`workspace-write` 沙箱中 `.git` 只读，写 Git 元数据的调度命令都要批准在沙箱外运行；
- `wait` 遇到 state.json 缺失或损坏时退出 1，不再报“已结束”；
- `sync-adapters --check` 在部分技能缺少源文件时也判为失败；
- 只用 Codex、没有装 Claude Code 副本时，doctor 不再报“副本不一致”；
- review-pi 中遗留的 `/dispatch-pi` 写法改为技能名加链接；
- 遍历技能目录时跳过 Windows junction 与其他重解析点：Python 3.12 之前 `islink` 认不出 junction；
- 读取源目录、读取副本、写入与删除副本，一律先确认路径与其上级都不是指向仓库之外的链接；
- doctor 的规则文件检查：CLAUDE.md 链接到本仓库的 AGENTS.md 属于合法做法，不提示；指向仓库之外时只提示，不读取。

每处修正都有回归测试：链接类的测试用真实的 junction 与符号链接，并做了变异验证，退回旧写法时测试失败。自测从 164 项增加到 199 项。

## 独立为 PI-Kit 仓库（2026-09-23，工具版本仍为 1.3.0）

| 变动 | 说明 |
|---|---|
| 套件从 `claude-pi-kit/` 目录移植为独立的 git 仓库 PI-Kit | 调度工具、Skill、模板与自测原样保留，与 1.3.0 逐字节一致 |
| 新增 `docs/` | 收入《方案.md》（设计来源）、《审阅意见.md》（审阅与改动理由）和《Codex审查报告.md》（原文；原文中指向审查时本机文件的链接改成了纯文本路径）。README 与本记录中原来指向“上一级目录”的引用，改为指向 `docs/` |
| 新增 `gitattributes.append.txt`，安装步骤补一条 | 实机反馈：Windows 上开启 `core.autocrlf` 时，`dispatch-pi.sh` 检出后是 CRLF 换行，bash 无法执行。WoMovieSubCheck 用 `*.sh text eol=lf` 解决了这个问题。本仓库自己的 `.gitattributes` 也这样设置 |
| 新增 `.gitignore` | 忽略 Python 缓存 |

## 1.3.0（2026-09-23）：mutate 子命令（变异检查）

| 反馈 | 改进 |
|---|---|
| 连续三批复审，规划器都手写一次性脚本做变异检查：把实现改坏一点，看新增测试会不会失败。export-command 的 11 个变异漏掉 1 个（测试只用了绝对路径），negation-coverage 的 9 个变异漏掉 1 个（合同写了去重，测试清单却没有重复词的用例）。这两处缺口 fresh 检查都看不出来。手写脚本还要自己处理 CRLF、恢复文件、记录结果，Bash heredoc 又会吞掉反斜杠 | 新增 `mutate <run-dir> --spec <清单.json>`：<br>- 在干净副本（与 `check --fresh` 相同）上先运行一次不变异的 command，必须通过；<br>- 再逐个套用变异，失败记为抓住、通过记为漏掉，锚点出现次数不符记为跳过；<br>- 每次运行后恢复原文件，记录写到 `mutations/NN/`，执行 worktree 与候选都不受影响；<br>- 清单用 JSON 写，按 LF 书写即可，CRLF 文件自动处理 |
| 漏掉的变异该怎么处理，原来没有写下来 | review-pi 新增 mutation-check.md：怎样为每条规则选最小变异，以及漏掉的四种原因（合同遗漏、执行器少写、等价变异、输入观察不到）各自的处理。复审模板加一行“变异检查”；plan-task 要求测试清单覆盖每一条规则（含去重、排序、边界） |

## 1.2.7（2026-09-23）：分支主题行不重复 task-id；过长标题的提示；重新标定“长时间没有工具调用”

| 反馈 | 改进 |
|---|---|
| apply-patch 的集成提交主题是 `apply-patch: apply-patch：补丁校验……`：合同标题本身以 task-id 开头，`branch` 又加了一次前缀 | `branch` 的主题行：标题已以 task-id 加冒号（半角或全角）或空格开头时原样使用，否则仍写 `<task-id>: <标题>` |
| export-command 开跑两分多钟、19 次工具调用后，`status` 就提示“长时间没有工具调用（3160 个增量）”，其实执行器只是在正常地规划实现。用 45 次实机运行的事件流标定：两次工具调用之间的长段几乎全是思考增量；正常运行中最长的一段在 4200 个以内；超过 1 万的 4 次都是用时最长的运行（1200 秒以上），其中 2 次超时 | 阈值从 2000 改为 6000，dispatch-pi 的说明同步写明标定依据 |
| export-command 的合同第一次 derive-json 时忘了 `--title`，标题取了 Goal 的整个第一段（约 100 字），要到查看 JSON 时才发现，只好加 `--title … --force` 重新生成 | 没给 `--title`、取自 Goal 的标题超过 60 字时，derive-json 打印 NOTE，提示标题会成为提交主题行并给出改法；不影响退出码。plan-task 与合同指南写明标题的用途 |

## 1.2.6（2026-09-23）：删除缓存目录不再列为可疑命令

| 反馈 | 改进 |
|---|---|
| job-cli 的执行器在收尾时运行 `rm -rf subtitle_qa/__pycache__ tests/__pycache__`，被列为“递归或强制删除”。1.2.4 起摘要会显示命中的那一行，一眼就能看出删的只是被 Git 忽略的缓存目录，但复审者每次仍要专门说明一遍 | 每个 rm 目标都是工作副本内的缓存目录时，改记在“备注”：<br>- 目录名为 `__pycache__`、`.pytest_cache`、`.mypy_cache`、`.ruff_cache`、`.hypothesis`；<br>- 路径是相对路径，不含 `..`、`~` 或变量。<br>混有任何其他目标时仍列为可疑命令。用这次的真实命令回放，识别正确 |

## 1.2.5（2026-09-23）：长时间没有工具调用的提示，超时但候选完整时的收尾

| 反馈 | 改进 |
|---|---|
| 规划器把需要用户拍板的设计说明写进了 `.agent/designs/`（复数）。调度器缺省的规划路径是 `.agent/design/**`，dispatch-pi 的说明却没有列出这一项，于是无从知道应当放在哪里 | dispatch-pi 的说明列全缺省规划路径；plan-task 第 3 节写明设计说明放在 `.agent/design/<主题>.md`，逐条列出需要用户决定的问题与建议 |
| 对齐 DP 的性能改写（F5）：cProfile 显示候选枚举占七成时间，分阶段计时却显示它只要 0.07 秒；真正的瓶颈是精确分数沿路径累加后，分母变成上千位的大整数 | plan-task：改写算法、又要求结果不变时，先在副本上完成新算法，在测试里保留原实现的逐字副本作为标准答案，用大量带平局的随机用例与接近真实的数据逐项比对；性能问题先分阶段计时，Windows 上的 cProfile 会严重放大调用多的函数 |
| 稀疏 DP 的合同已经给出完整算法与取舍规则，执行器仍用约 950 秒、十几万字符从头推导等价性，中途几次推翻合同里正确的规则。写完代码与测试后来不及写报告就超时了。规划器是从 `status` 的 `live:6t 945s`（工具调用次数长时间不动）才察觉的 | `status` 对运行中的 attempt 统计上次工具调用之后的消息增量，达到 2000 个时提示“长时间没有工具调用（N 个增量）”。plan-task：规划器已有验证过的实现时，合同写明“不需要重新证明，以比对测试为准”，必要时直接写进实现；时限按实现、测试与运行估算 |
| 这次超时的候选其实已经完整（fresh 检查全部通过），缺的只是执行报告。排障表原来只建议出一个只收尾的 vN+1 | 排障表与 review-pi 增加第二条路径：候选完整时，由规划器逐项复审代替报告，直接集成返工提交并标 SUPERSEDED，不必为一份报告再派一轮 |

## 1.2.4（2026-09-23）：可疑命令写明命中的那一行

| 反馈 | 改进 |
|---|---|
| 摘要把一条“递归或强制删除”列入复审需要关注，但只显示命令的前 300 个字符：那是一段写配置文件的 heredoc，真正的 `rm -rf` 在第 50 行（最后一行），摘要里看不到。复审者只好到 events.jsonl 里找出完整命令 | 可疑命令记下命中所在的行（过长时截取命中附近）、它是命令的第几行、事件流行号；摘要写成“命令第 50 / 50 行 `rm -rf …`（事件流第 N 行）” |
| 找到后发现删除的是这条命令开头用 `TMPD="$(mktemp -d)"` 新建的临时目录，完全无害；执行器常这样清理临时目录 | 删除本条命令用 mktemp 新建的临时路径时，改记在“备注”，不列为可疑命令。判断从严：<br>- 变量只有这一次赋值，也没有 `read` / `for` / `printf -v` 这类按名字改写它的写法；命令含 `eval` 或 nameref 时一律不算；<br>- 每个 rm 目标都恰好是变量本身。<br>带子路径（`"$TMPD"/x`）、结尾斜杠或额外目标都仍按可疑命令处理：mktemp 失败时变量为空，子路径会落到根目录。<br>用这次的真实命令回放：其中嵌的 python 代码以字符串形式提到变量名，不影响判断，识别为临时目录清理 |

## 1.2.3（2026-09-23）：单值字段可以带括号说明

| 反馈 | 改进 |
|---|---|
| 合同写了 `- dependency_changes: forbidden（只加命令入口，不增删依赖）`，想告诉执行器：给 pyproject.toml 加命令入口不算依赖变更。derive-json 把整段文字都当成了取值，校验报“必须是 forbidden 或 allowed”，还报 Markdown 与 JSON 不一致，而 JSON 正是从这份 Markdown 生成的。列表字段写“无（…）”一直可以正常解析，单值字段却不行 | Identity 各项与 `dependency_changes` 只取括号前的值，全角、半角括号都可以；说明文字保留在 Markdown 中给执行器看。合同指南补充这条写法 |

## 1.2.2（2026-09-23）：记录“候选已并入后续提交”

| 反馈 | 改进 |
|---|---|
| 某任务第二次 attempt 判了 REVISE 且预算用尽，剩余测试由规划器补齐后集成。调度工具仍把它当作“待集成”，为其他任务 prepare 时一直提示范围重叠；`mark INTEGRATED` 又只接受通过验收的候选 | `mark` 新增 `SUPERSEDED`：<br>- 用于已结束、尚未集成、但候选已经并入后续提交的 attempt；<br>- 必须带 `--ref`（包含该候选的提交）与 `--reason`（由谁、怎样收尾）。<br>SUPERSEDED 不算待集成。review-pi 的“后续动作”写明规划器直接补齐时的做法 |
| 合同检查行写着“（必要，基线应失败）”，执行器在推理中反复斟酌这是否与“期望退出码 0”矛盾，最后写进 limitations | 执行说明的机器合同摘要把基线期望写成完成后的要求：“基线上预期失败（用来证明修复），你完成后它必须通过” |

## 1.2.1（2026-09-23）：范围重叠只看最新 attempt

| 反馈 | 改进 |
|---|---|
| 某任务的 attempt-001 判了 REVISE，返工后 attempt-002 已经集成；为其他任务 prepare 时，仍提示“与未集成的 attempt-001（REVISE）改动范围重叠” | 每个任务只看最新的 attempt：返工后的新 attempt 代表这个任务的现状，旧 attempt 的候选已经并入返工基线；最新 attempt 已集成或放弃时不再提示 |
| 执行器在第 230 秒把一次 edit 写成了正文里的 `<tool_call><function=edit>…`，Pi 没有执行它，回合随之结束。事件流完整、stopReason=stop，摘要只显示“执行报告：no_json”，看起来像是执行器忘了写报告 | 最终 assistant 消息的正文含有工具调用标记时，记为执行完整性问题，G1 不通过，并说明“模型把工具调用写成了文本，Pi 没有执行，运行没有做完”。排障文档说明怎样处理 |

另外补充了一条对齐任务的实机经验（写在 plan-task 中）：用来证明“不会揉大组”的测试若都用等长的对子，恰好掩盖了代价公式在时长不等时的问题。设计代价或阈值时，要用参差的真实形态数据做一次模拟。

## 1.2.0（2026-09-23）：合同矛盾的声明与核对

| 反馈 | 改进 |
|---|---|
| 执行器在推理中发现合同的行为说明（“按 finding_id 去重”）与步骤（“该 cue 只有一条”）互相矛盾，写下 “This is ambiguous” 后自行选了前者，把测试写成断言两条，并把 DoD 标为 done。报告只在 limitations 里写了一句“按合同不去重”，独立复审代理通读事件流才发现 | 执行说明第 6 条写明：合同内部前后矛盾也属于需求冲突，不要自行选定一种解释当作完成。<br>- 报告新增 `contract_conflicts` 字段：两处原文、暂时采用的做法、理由；相关 DoD 标为 blocked；<br>- AGENTS.md 模板同步这一条 |
| 验收端只能靠通读事件流发现这类情况 | 调度器扫描执行器的推理与回复，把提到“歧义 / 矛盾”的摘录记入 `events-summary.json` 的 `ambiguity_mentions`：<br>- 报告没有声明时列入“复审需要关注”，已声明时记为备注；<br>- `verdict` 打印 G3 提示，报告列出的矛盾要逐条裁定。<br>以下情况不计入：否定说法（no ambiguity、没有矛盾），附近没有提到合同、规范或步骤的领域用语，以及合同正文自己反复使用的词（如对齐状态 ambiguous） |
| 回看已有的 21 个 attempt：超时的 rule-source-conflict v1 有 13 处提及，它正是在一句含义不明的合同上推演了约 10 分钟 | 同上；排障文档说明两类提示的处理方式 |
| 探针在基线上失败，只说明第一条断言有效；后面的断言在基线上根本没运行到，写错了也看不出来 | plan-task 与合同指南：<br>- 多段探针派遣前在草稿修复上跑一次；<br>- “某条 finding 由哪些模块产生”要实测；<br>- 同一行为只在 Behavior contract 写一次 |
| 返工期间，同批的其他任务已经合入集成分支 | plan-task 的返工一节：可以把返工提交重放到当前 HEAD，再作为新版本的 base_sha；通过后集成分支快进即可 |

实机验证：pipeline-core v2 按上述做法出合同（返工提交重放到当前 HEAD；探针先在草稿修复上验证），一次通过。

其他：
- `TOOL_VERSION` 升为 1.2.0。
- 自测从 124 项增加到 136 项。

## 1.1.2（2026-09-22）：超时收尾

| 反馈 | 改进 |
|---|---|
| 执行器在一轮推理里推演了约 10 分钟才开始改文件，写完代码与测试时已到 1200 秒时限，被终止前没有自检，也没有执行报告（候选本身在干净副本上全部通过） | 执行说明的“运行事实”写明：<br>- 执行器看不到已用时间，开始时用 shell 记下时间并定期对比；<br>- 用时过半前应开始修改文件；<br>- 剩余不到五分之一时停止扩展，先运行检查并写报告 |
| 超时但候选完整时，怎样收尾没有说明 | 排障文档补充：先 `check --fresh` 验证并复审；判 REVISE（TIMEOUT）；用 `branch --rework` 取得返工基线，出只收尾的新版本合同 |

## 1.1.1（2026-09-22）：第二轮实机反馈

| 反馈 | 改进 |
|---|---|
| 执行器为了对比基线行为，用 `git stash push` 暂存自己的改动，跑完探针再 `git stash pop`。这次恢复成功了，但一旦失败，候选就会丢失 | 执行说明第 4 条与 AGENTS.md 模板写明：不要用 git stash / checkout -- / reset 临时撤掉自己的改动；需要对比时在报告中说明，由验收端用 `baseline` 在基线副本上运行 |
| 规划器的设计说明放在 `.agent/design/`，运行期间写入会被报成“规划路径之外的变化” | `planner_paths` 缺省值加入 `.agent/design/**` |
| `baseline` 对 `expect_on_base` 为 any 的回归测试套件提示“基线上已通过”，在每个合同上都出现 | 提示改为“基线上已通过（回归保护属正常；若用来证明修复，标注 expect_on_base: fail 并改写）” |

实机验证：1.1.0 的规划路径分类在第四批中按预期生效。规划器在运行期间写入的合同只出现在“备注”，没有进入“复审需要关注”。`derive-json`、`baseline`、prepare 的运行提醒都在真实合同上用过。

## 1.1.0（2026-09-22）：根据实机反馈改进

来源：在 `WoMovieSubCheck` 上用真实模型 `step/step-5-preview`（thinking high）执行审核报告拆出的子任务，其中有 3–4 个任务的并行批次。下表每一项都对应一次实际遇到的问题。

| 反馈（实际发生的情况） | 改进 |
|---|---|
| 规划器在运行期间往 `.agent/plans/` 写下一个合同，摘要只会说“主工作区的 HEAD 或状态发生变化”，无法判断是谁改了什么 | 运行结束时比较前后两次内容树，在 `observations.json` 的 `main_repo_changes` 中列出变化的路径与 HEAD 前后值。<br>- 规划路径（`planner_paths`，缺省 `.agent/plans/**`、`.agent/reviews/**`、`.agent/*.md`）的变化只记为“备注”；<br>- 其他路径与 HEAD 的变化列入“复审需要关注”，并写进 G2 的门禁备注 |
| 执行器 4 次把 worktree 绝对路径中的 `pi-worktrees` 拼成 `pi-worktres`，edit / read 失败，摘要只显示“工作副本外路径” | 执行说明要求用相对于工作目录的路径，不要手写绝对路径。越界访问记录 `failed`（调用是否失败）与 `exists`（路径是否存在），摘要写成“调用失败，路径不存在，可能是手写绝对路径时拼错” |
| 执行器重新读取随消息附上的 plan.md（位于 attempt 运行目录），被报为越界访问 | 本 attempt 运行目录中的文件记入 `own_run_paths`，只在“备注”中提及；执行说明也说明两份文件已随消息附上 |
| `git stash list` 被报为“可疑命令（git 写操作）” | `git stash list/show` 与 `git tag -l/--list` 不再计入 |
| 用 Write 工具写合同时，`\u200e` 转义被写成了实际的 U+200E。Markdown 看起来与 JSON 一致，校验却报命令不一致，执行器也会读到不可见字符 | validate 对 Markdown 与 JSON 中的不可见格式字符（Unicode 类别 Cf）给出警告，写明行号与码点；文档建议探针里用 `chr(0x200E)` |
| 每个修复任务都要手工确认探针在基线上会失败，否则探针区分不了修复前后 | 新增 `baseline <plan-key>`：在基线副本上运行合同检查，不创建 attempt，也不计入预算，结果写入 `.agent/runs/<task-id>/baseline/NN/`。检查项可以声明 `expect_on_base: fail / pass`（Markdown 写“基线应失败 / 基线应通过”），不符时退出码为 1 |
| JSON 合同需要手工与 Markdown 同步，命令、正则里的反斜杠与转义很容易出错 | 新增 `derive-json <plan-key> [--title] [--force] [--print]`：按模板格式从 Markdown 生成 JSON，写完立即校验 |
| `validate .agent/plans/x.v1.md` 报“计划标识不合法”；`status <attempt 路径>` 显示“没有 attempt 记录” | `validate` / `prepare` / `baseline` / `derive-json` 接受 `.agent/plans/` 下合同文件的路径；`status` 接受 task-id.vN、task-id/attempt-NNN 或 attempt 路径，运行中的 attempt 显示工具调用次数与已用时间 |
| 并行批次需要人工保证各任务改动范围不重叠 | prepare 检查其他任务中尚未集成的 attempt，改动范围重叠时给出警告；有 attempt 正在运行时提醒不要改动主工作区 |
| 并行批次的集成方式（第一个快进，其余 cherry-pick）、复审时范围重叠的 `sed` 输出造成的误读、执行器漏掉合同列出的别名写法 | 写进 dispatch-pi 的“并行批次”与 review-pi 的复审经验 |

其他：
- `TOOL_VERSION` 升为 1.1.0。
- 自测从 97 项增加到 124 项。

## 1.0.0（2026-09-22）

- 从《方案.md》（见 `docs/`）提取并扩充的首个版本。
- Codex 审查的 18 条发现全部修正。
- 用模拟 Pi 完成端到端自测，97 项。
