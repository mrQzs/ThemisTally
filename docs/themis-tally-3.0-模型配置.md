# Themis Tally 3.0：在界面里配置模型（Quizs 融入桌面端）

> 状态：**3.0 现役实施规格（原 2026-11-12 草案；2026-12-14 已按第 ⑥ 步去 Python 化、Broker v2 全量切换及 R1–R4 改造同步修订）**。第 9 节保留历史里程碑 M0–M6 的逐期记录。

## 0. 用户决定

| # | 决定 | 原话 |
|---|---|---|
| 1 | 真实任务是做完 quizs 与 tt 的 UI，实现过程中不断自我改进 | “真实的任务就是完成quizs和tt的UI,在实现的过程中不断自我改进”（2026-11-12） |
| 2 | Quizs 不单做界面：融进 TT 的界面，在 TT 的界面里配置不同的 AI 模型 | “quizs融入到tt的界面里,通过tt的ui来配置不同的ai模型”（2026-11-12） |
| 3 | Quizs 是为 TT 设计的，不是 pi 那样的通用 CLI：每个岗位的长处都要在 Quizs 里发挥到最大 | “记得每个角色的优点都要在quizs里发挥到最大出,不同于pi cli,我们的quizs设计就是服务于我们的TT的”（2026-11-13） |

## 1. 目标与不做

**目标**：用户在桌面端与原生 CLI（`themis` / `quizs`）里能看到、能改“每个岗位用哪个运行时、哪个模型、哪个订阅账号、什么思考档位”，支持多角色单模型复用、5 维职责自动匹配与无仓库全局先配置；改动经预览与确认，留历史与审计。

**不做**：
- 不给 Quizs 单做独立 GUI（交互终端 TUI 归入后续演进）；
- 不在界面或日志里显示或回显任何凭据/令牌明文；
- 不让界面替用户做会花钱的事而不确认；
- 岗位的工具白名单、时限、工作目录不开放配置：它们是安全边界，留在内核里。

## 2. 现状（承重事实，2026-12-14 核实）

| 事实 | 出处 |
|---|---|
| 第 ⑥ 步已移除原 Python 运行时与对照脚本，配置中心与七端 Hub 全量运行于 TS 工作区（`@themis/config`、`@themis/hub`、`@themis/cli`、`@themis/ui`），原生入口为 `themis` 与 `quizs` | `ts/packages/config/src/roles-check.ts`、`ts/packages/hub/src/constants.ts` |
| 配置中心管理四个调度角色（`planning_review`、`contract`、`execution`、`scheduler_agent`）与六个可配 Hub 岗位（`coordinator`、`planner`、`contract`、`gate`、`audit`、`exec`），写入经配置锁、整份校验、历史与审计；支持 `--global` 无仓库全局配置模式 | `ts/packages/config/src/{roles-check,roles-commands,global-store}.ts` |
| 适配器登记表包含 `claude-code`、`codex`、`opencode`、`quizs`；其中全部 6 个 `HUB_POST_ADAPTERS` 岗位与无头调度角色均已收敛至 `quizs` + Broker v2，已下线 `pi` 适配器与 `hub_roles.<post>.fallback`（`checkHubRoles` 显式报错拦截 `fallback`） | `ts/packages/config/src/roles-check.ts`（`ADAPTERS`、`HUB_POST_ADAPTERS`、`checkHubRoles`） |
| Hub 缺省模型（`HUB_DEFAULTS`）与内核 `ROSTER` 对齐：协调人/规划端 `deepseek/deepseek-flash`（high），合同端 `minimax/MiniMax-M3.1-Flash`（high），审核端 `minimax/MiniMax-M3.1-Flash`（max），门禁端/执行端 `stepfun/step-5`（high） | `ts/packages/config/src/roles-check.ts`（`HUB_DEFAULTS`）；`ts/packages/hub/src/constants.ts`（`ROSTER`） |
| Quizs 已接通 4 家官方 API 路由（`stepfun`、`deepseek`、`minimax`、`glm`）与 2 家 Tier 1 直连订阅 OAuth 路由（`claude-sub`、`codex-sub`，另有 12 家 Tier 2 扩展槽位），凭据按 `quizs:provider:<name>` / `quizs:account:<id>` 隔离存放在 `CredentialVault` 中 | `ts/packages/quizs-providers/src/{registry,subscription-routes}.ts`、`ts/packages/quizs-auth/src/{account-registry,accounts,oauth,credentials}.ts` |
| R2–R4 已落地单模型多岗复用（`themis config role apply-all` + 每岗独立 `thinking` 覆盖）、5 维职责权重自动匹配（`themis config role match`，含思考档位能力夹紧）及全局配置先配后绑仓库（`--global` / `--merge-global`） | `ts/packages/config/src/{matcher,global-store,roles-commands}.ts` |
| AGENTS.md：换模型或思考级别要用户同意，改角色绑定也算 | `AGENTS.md` |

## 3. 设计

### 3.1 一处配置：七端的名册接进配置中心

名册分成两层：

- **内核里的岗位定义**（不可配置）：岗位名、角色、Broker v2 工具白名单（含 `fs_search` 等 8 工具）、时限、工作目录、流转方式，以及“这个岗位允许哪些适配器”。
- **配置中心里的岗位绑定**（可配置）：`dispatch.config.json` 的 `hub_roles` 段，键是岗位，值是 `{"profile": "<profile 的 id>", "thinking": "<可选每岗思考覆盖>"}`（`fallback` 已随去 `pi` 化下线，配置中写入 `fallback` 会被 `config validate` 拒绝）。Profile 本身支持可选 `account` 字段绑定订阅账号（R1）。

```json
"hub_roles": {
  "coordinator": { "profile": "quizs-deepseek-high" },
  "planner": { "profile": "quizs-deepseek-high" },
  "contract": { "profile": "quizs-minimax-high" },
  "gate": { "profile": "quizs-step-high" },
  "audit": { "profile": "quizs-minimax-max", "thinking": "max" },
  "exec": { "profile": "quizs-step-high" }
}
```

- 岗位名用角色名（`coordinator`、`planner`、`contract`、`gate`、`audit`、`exec`），不用工人历史代号（`womovie-c8`、`gate-sonnet` 等）。JEV 不在这里：由 `decisions.*` 与任务级 `--jev off|advisory|gating` 管理。
- **没有 `hub_roles` 或缺某个岗位时，采用 `HUB_DEFAULTS` 缺省值**（与 `ROSTER` 逐项一致）。
- **零唯一性限制（R2）**：允许任意数量乃至全部 6 个 `hub_roles.*` 与 `roles.execution` 复用同一个 `profile` / 模型 / 订阅账号；不同岗位仍可通过 `hub_roles.<post>.thinking` 保持各自独立的思考档位。`contract` 与 `audit` 共用同一模型或账号时仅输出非阻塞警告（“审核少一层独立性；照样生效”）。
- **每个岗位允许的适配器**（`HUB_POST_ADAPTERS`）：

| 岗位 | 允许的适配器 | 说明 |
|---|---|---|
| `coordinator`、`planner`、`contract`、`gate`、`audit`、`exec` | `quizs` | 全六岗已统一运行于 `quizs` + Broker v2 受控工具面；支持 API Key 路由与 Tier 1 订阅 OAuth 路由 |

### 3.2 原生 CLI 命令（`themis config` / `themis auth` / `themis hub`）

所有读命令均支持 `--json`，配置写命令支持 `--dry-run --json`、`--expect-state`、`--global` 与 `--repo <路径>`：

| 命令 | 作用 |
|---|---|
| `themis config hub show [--json]` | 查看六个岗位的生效绑定：profile、适配器、提供方、模型、思考档位、订阅账号、来源（config/default）、回合时限与 Broker v2 工具面（`turn`）、最近回合实际记录（`last_turn`） |
| `themis config hub set <岗位> <profile> [--thinking <档位>]` | 修改单个岗位的绑定与可选岗级思考档位覆盖 |
| `themis config hub unset <岗位>` | 取消该岗位覆盖，回到内核缺省 |
| `themis config role apply-all --profile <id> [--include-all-dispatcher]` | 一键将全部 6 个 Hub 岗位及 `roles.execution` 统一绑定至指定 `quizs` Profile（保留各岗已有 `thinking` 覆盖） |
| `themis config role match [--answers <json\|文件>] [--scope all\|hub\|dispatcher] [--include-all-dispatcher] [--apply]` | 基于 5 维能力矩阵与 8 题问卷（`Q1`–`Q8`）执行确定性角色模型匹配，自动按提供方支持档位夹紧 `thinking` |
| `themis config profile add\|edit <id> --runtime <r> --model <provider/model> [--account <id>] [--thinking <档位>]` | 管理模型 Profile（支持绑定订阅账号 `account` 或环境变量 `credential_env`） |
| `themis config doctor [--global] [--record <task>.v<N>] [--json]` | 角色与岗位就绪总览（校验模型列表、思考档位支持度、凭据/订阅账号状态与运行时可执行性） |
| `themis auth providers\|login\|list\|usage\|refresh\|logout` | 管理多订阅账号（PKCE 环回 / Setup Token 登录、5h/7d 用量快照、刷新与注销；登录订阅路线前显示 `SUBSCRIPTION_OAUTH_RISK_WARNING`） |
| `themis hub status\|task new\|run\|send\|take\|metrics\|exec-recheck` | 七端 Hub 主任务登记、调度运行、站主交互与核验 |

### 3.3 什么时候生效，记在哪里

- Hub 在**每个回合开始时**经 `ts/packages/hub/src/bindings.ts`（`boundSpec`）读取生效绑定并透传 `account` 与岗级 `thinking`；改动配置后下一回合即生效。
- 每个回合的 `result.json` 与账本记录模型、档位三值、绑定来源（`config` 或 `default`）与 `profile` ID。
- **执行端例外**：合同的 executor 在合同写出/初次 `prepare` 时锁定（`.agent/runs/<task>/binding-v<N>.json`，兼容可选 `account` 字段），已派遣合同版本不受后续改配置影响。
- **运行中切换保护**：目标岗位有在途回合（`.agent/mailbox/turns/<工人>/<回合>/` 尚无 `result.json`）时，预览返回 `running_turns` 与 `needs_yes: true`，写入须显式确认（`--yes` 或桌面端确认框）。

### 3.4 授权

- `AGENTS.md` 规矩不变：代理改岗位绑定等于换模型，必须先征得用户同意。
- 界面上的改动是用户本人发起的：经双步预览（`--dry-run` + `confirmation` 令牌 + `--expect-state` 乐观锁）确认后落盘，审计记 `user-ui`。

## 4. Quizs 这一侧

`quizs` 已融合进本仓库 `ts/packages/quizs-*`，编译产出 `dist/quizs.exe` 并随安装包与 `themis install` 一并分发。内核与桌面端只经 `quizs` CLI 拿事实：

| 现役命令 | 作用 |
|---|---|
| `quizs providers list [--json]` | 列出全部已登记的 API 提供方（`stepfun`、`deepseek`、`minimax`、`glm`）与订阅提供方（`claude-sub`、`codex-sub`）档案：模型、协议、可用思考档位、上下文/输出上限与计费方式 |
| `quizs auth providers\|login\|list\|usage\|refresh\|logout [--json]` | 管理订阅账号生命周期（与 `themis auth ...` 共用 `@themis/quizs-auth` 实现，支持 PKCE 环回与 Setup Token，绝不读取外部 CLI 凭据） |
| `quizs auth check --credential-ref <名> [--json]` | 检查指定凭据引用（`quizs:provider:<name>` 或 `quizs:account:<id>`）是否存在于 `CredentialVault`，不输出值 |
| `quizs live status --live-dir <目录> [--json]` | 检查指定 live 目录（`.agent/mailbox/quizs-live/<提供方>/`）的 live plan、提供方档案与资格证书状态及到期时刻 |
| `quizs doctor [--json]` | 检查运行时、SQLite 版本、提供方与原生辅助程序就绪状态 |
| `quizs worker run --launch-fd <N>` | Broker v2 正式无头工人执行入口（经继承句柄兑换启动清单，8 工具全由 Broker 裁决） |

> **关于资格续签的现状说明**：`quizs` CLI **没有** `quizs live renew` 子命令。订阅账号路由（`claude-sub`、`codex-sub`）无需静态 `qualification.json`，令牌过期通过 `themis auth refresh` / `quizs auth refresh` 或到期前 60 秒自动刷新完成；官方 API 路线的资格认证仍由 `quizs qualify turn` 配合外部续签流程管理。

### 4.1 按岗位定制：每个岗位的长处在 Quizs 里放到最大

全部 6 个可配岗位均已迁至 `quizs` + Broker v2，并按岗位职责赋予精确的工具面（`HUB_TURN_LIMITS` 与 `ROSTER` 均已对齐 Broker v2 8 工具集，含只读 `fs_search`）：

| 岗位 | 工具面（Broker v2） | 回合时限 | 关键定制机制 |
|---|---|---|---|
| 协调人（`coordinator`） | `fs_read`、`fs_list`、`fs_search`、`fs_write`、`state_record`、`mail_send` | 600 秒 | 内核代办例行流转，仅例外唤醒；每回合新会话防上下文膨胀 |
| 规划端（`planner`） | `fs_read`、`fs_list`、`fs_search`、`fs_write`、`state_record`、`mail_send` | 2400 秒 | 只读调查与概要拆解，支持 `--after` 跨任务上下文注入 |
| 合同端（`contract`） | `fs_read`、`fs_list`、`fs_search`、`fs_write`、`fs_patch`、`state_record`、`mail_send` | 2400 秒 | 内核自动 `derive-json` 与 `validate` 校验合同结构 |
| 门禁端（`gate`） | `fs_read`、`fs_list`、`fs_search`、`fs_write`、`fs_patch`、`bash_exec`、`state_record`、`mail_send` | 2400 秒 | 战前黑盒基准锁入 oracle、战后白盒测试 + 变异锚点/执行门禁 |
| 审核端（`audit`） | `fs_read`、`fs_list`、`fs_search`、`fs_write`、`state_record`、`mail_send` | 2400 秒 | 最高思考档位独立复核证据与等价变异，档位三值防静默降级 |
| 执行端（`exec`） | 按合同授权（独立 worktree 隔离） | 按合同预算 | 句柄级写入边界拦截与 `check --fresh` 干净副本独立验证 |

## 5. 本机服务的路由（`ts/packages/ui`）

- **只读与查询路由**：
  - `GET /api/v1/context`（当前运行模式 `repo` / `global`、`config_home` 与全局配置状态）
  - `GET /api/v1/hub/roles`（`config hub show --json`）
  - `GET /api/v1/quizs/providers`（`config quizs providers --json`）
  - `GET /api/v1/quizs/live`（`config quizs live --json`）
  - `GET /api/v1/accounts/providers`、`GET /api/v1/accounts`
  - `GET /api/v1/match/questionnaire`、`POST /api/v1/match/recommend`
- **双步预览确认写路由（`POST /api/v1/preview` → `confirmation` + `--expect-state` → `OperationTable`）**：
  - `POST /api/v1/hub/roles/<岗位>`（`config hub set`）与 `POST /api/v1/hub/roles/<岗位>/unset`（`config hub unset`）
  - `POST /api/v1/roles/apply-all`（`config role apply-all`）与 `POST /api/v1/match/apply`（`config role match --apply`）
  - `POST /api/v1/accounts/bind-profile`（走 `profile.edit` 预览确认）
  - `POST /api/v1/decisions`（`config decisions off|shadow|on`）
- **账号与工作台作业路由**：
  - `POST /api/v1/accounts/{login,refresh,usage,logout}`（PKCE 异步会话返回授权 URL 供外壳 `openExternal` 打开浏览器，并支持手动粘贴回调码）
  - `POST /api/v1/hub/tasks`（`hub task new`）、`POST /api/v1/hub/run`（`hub run` 长作业）、`POST /api/v1/attempts/<task>/<attempt>/integrate`（正式集成，需显式二次目标确认）

## 6. 界面

- **“角色与模型”页**：展示 4 个调度角色、6 个七端岗位（含档位三值、时限与 Broker v2 工具面、Quizs 预算、最近回合与证书/账号状态）、Profile 列表（含订阅账号选择），以及「一键全部复用」与「自动匹配模型（8 题问卷）」弹窗。
- **“凭据”页**：包含 API Key 凭据录入（经独立凭据小窗口，值不经过主界面）与 `AccountsSection` 订阅账号管理卡片（PKCE / Setup Token 登录、显式风险提示、刷新、用量快照与注销）。
- **“CLI 运行时”页**：展示已登记运行时、就绪检查（`config doctor`）与 Quizs 区块（API 与订阅提供方档案、live 证书与名额占用）。
- **全局配置模式（`"__global__"`）**：未绑定仓库即可先登录订阅账号、配置 Profile 并执行角色自动匹配；绑定仓库时自动按 `--merge-global prefer-global` 合并入 `.agent/dispatch.config.json`，且支持从已绑定仓库一键切回全局模式。

## 7. 历史分期与演进对照

| 期 | 内容 | 现状 |
|---|---|---|
| M0–M4 | 桌面端真实服务、外壳页、`hub_roles`、`config hub`、`quizs providers/live` 与界面接入 | 已于 1.0.0（T001–T105）全部落地 |
| M5 | 全六岗迁入 `quizs` + Broker v2、去 Python 化（第 ⑥ 步）、MiniMax/GLM/StepFun/DeepSeek 全通 | 已于 `80e4d28c`～`3e9e1a2a` 完成（`pi` 与 `fallback` 已下线） |
| R1–R4 + IT-01~IT-09 | 多订阅账号 OAuth/Setup-Token、单模型多岗复用、5 维职责自动匹配、无仓库全局配置、工作台闭环与能力校验闭环 | 已落地（详见 `docs/themis-tally-3.0-r0-r4-改造报告.md` 与 `CHANGELOG.md`） |

## 8. 风险与防护

| # | 事项 | 现役处理 |
|---|---|---|
| 1 | 用户把岗位绑到模型不支持的思考档位或未登记模型 | `matcher.ts` 自动按提供方实际支持档位夹紧（`supportedThinkingForCandidate`）；`config doctor`（`roles-probe.ts`）校验 `model_listed` 与 `thinking_supported` |
| 2 | 合同端与审核端绑到同一个模型或同一个订阅账号 | `hubWarnings` 在预览与执行时输出非阻塞警告（“审核少一层独立性；照样生效”），不拦截 |
| 3 | 订阅 OAuth 路由上游限流或条款变动风险 | 登录前强制触发 `SUBSCRIPTION_OAUTH_RISK_WARNING`；OAuth 与推理请求均实施有界指数退避与 `Retry-After` 遵从；绝不采集其他 CLI 凭据 |
| 4 | 写配置并发覆盖 | 桌面端与 CLI 配置写操作统一走配置锁、双步预览确认与 `--expect-state` 乐观并发检查 |

## 9. 历史里程碑记录（2026-11-12 至 2026-12-14）

| 期 | 状态 |
|---|---|
| M0 | T027–T040（2026-11-12 至 11-14）落地 |
| M1 | 已落地（r3 第 154 轮）：`hub_roles` 校验、`config hub show\|set\|unset` 与 hub 每回合读绑定 |
| M2 | 已合入 Quizs（2026-11-13）：`providers list`、`live status --live-dir`、`auth check`；信箱按提供方分 `quizs-live/<提供方>/` |
| M3 | 七端岗位读写路由与 Quizs 读路由（T031、T042），`config hub status\|letters\|metrics\|turns\|reports` 全部落地 |
| M4 | T038–T049（2026-11-14 至 11-17）界面全量落地，随后迭代至 1.0.0（T105） |
| M5 | 第 ⑥ 步（`80e4d28c`，2026-12-08）完成全量去 Python 化、融合 `quizs` 与 Broker v2，全部六岗收敛至 `quizs` 并下线 `pi` 与 `fallback`；`497a6088` 与 `3e9e1a2a`（2026-12-09）补齐物理边界审计与一键自动接入 |
| R1–R4 & IT-01~IT-09 | 2026-12-14 完成多订阅账号（`claude-sub`、`codex-sub`）、单模型多岗复用、5 维自动匹配、无仓库全局配置与桌面工作台闭环；详见 `CHANGELOG.md` 与 `docs/themis-tally-3.0-r0-r4-改造报告.md` |
