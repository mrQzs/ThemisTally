# ThemisTally 3.0 架构梳理与 R1–R4 功能改造交付报告

> **基准版本**：`d:\Code\TT\ThemisTally`（`master` / `themis-3.0` 基线提交 `3e9e1a2a`）  
> **参考文档**：`README.md`、`docs/quizs-cli-设计文档.md`  
> **适用范围**：`themis` / `quizs` 原生 CLI 与 Electron + React 桌面端应用（`desktop/shell` + `desktop/web`）

---

## 目录

- [R0：软件现有架构、多角色与多模型配置体系梳理](#r0软件现有架构多角色与多模型配置体系梳理)
- [R1：扩充订阅账号接入能力](#r1扩充订阅账号接入能力)
- [R2：扩充模型配置以支持多角色模型复用](#r2扩充模型配置以支持多角色模型复用)
- [R3：角色职责导向的模型自动匹配](#r3角色职责导向的模型自动匹配)
- [R4：绑定仓库与模型配置顺序自由化](#r4绑定仓库与模型配置顺序自由化)
- [双端操作指引与验证基准说明](#双端操作指引与验证基准说明)

---

## R0：软件现有架构、多角色与多模型配置体系梳理

### 0.1 包拓扑与运行时架构

ThemisTally 3.0 已将原 Python 启动器与调度内核全量迁移至 **Bun（`bun@1.4.2`）+ TypeScript（`typescript@6.0.3`）** 统一工作区，采用严格编译选项（`strict`、`verbatimModuleSyntax`、`erasableSyntaxOnly`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`moduleResolution: "NodeNext"`）。工作区各包不设 `src/index.ts` 桶文件，全部通过各自 `package.json` 的 `"exports"` 子路径映射对外暴露接口。

1. **核心内核与工作区包（`ts/packages/*`）**：
   - `contracts` / `quizs-contracts`：定义 Quizs 提供方契约、事件契约与 Broker v2 启动清单（`src/quizs/provider.ts`、`src/quizs/v2-launch-manifest.ts`、`src/quizs/v2-tools.ts`）。
   - `base`：提供时钟、JCS（RFC 8785）、进程监管（`supervise.ts`）、跨平台原生桥（`native.ts`：`credentialRead` / `credentialWrite` / `credentialDelete`）及脱敏规则（`secrets.ts`：`secretLikePaths`、`redactSecrets`、`redactJson`）。
   - `quizs-base`：提供 Quizs 会话存储（`store.ts`）、SQLite 名额许可池（`permits.ts`：`ProviderPermitStore`）与并发域哈希（`permit-scope.ts`：`providerPermitScope`）。
   - `quizs-auth`：管理凭据保险库边界（`credentials.ts`：`CredentialVault`）、内存泄露防线（`secrets.ts`：`SecretGuard`）及隐藏输入（`input.ts`：`readHiddenSecret`）。
   - `quizs-providers`：实现供应商适配器与路由规范，包含直连 API 路由（`stepfun.ts`、`deepseek.ts`、`minimax.ts`、`glm.ts`、`live-route.ts`、`live-plan.ts`、`live-status.ts`）、能力注册表（`registry.ts`）与测试替身（`fake.ts`、`loopback-sse.ts`）。
   - `quizs-core`：无头工人执行循环（`worker-run.ts`：`runWorkerV2` / `openProviderFromBundle`、`turn.ts`、`prepare.ts`、`usage.ts`）。
   - `quizs-cli`：独立 `quizs` 可执行程序入口（`src/main.ts`，编出 `dist/quizs.exe`），提供 `worker run|turn`、`qualify turn`、`session inspect|events|recover`、`snapshot capture`、`permits list|release`、`providers list`、`live status`、`auth ...`、`doctor`、`runtime`。
   - `broker`：Broker v2 沙箱裁决器与受控启动器（`src/adjudicator.ts`：`BrokerAdjudicator`；`src/launcher.ts`：`BrokerKernel`；`src/control-db.ts`：`ControlDb`），管理子进程环境变量剥离（`SECRET_ENV_NAMES`、`STRIPPED_CHILD_ENV_NAMES`）与工作区工具裁决。
   - `config`：配置中心（`cli.ts`、`commands.ts`、`validate.ts`、`transaction.ts`、`history.ts`、`write-commands.ts`、`secret-config.ts`、`secret-store.ts`、`roles-check.ts`、`roles-binding.ts`、`roles-commands.ts`、`roles-local.ts`、`roles-probe.ts`）。
   - `dispatcher`：调度器核心（`repo.ts`：`Repo.discover`；`executor.ts`：`allowedExecutorCheck`、`loadBindingRecord`；`quizs.ts`：`quizsLiveFiles`、`buildQuizsProviderBundle`；`run-quizs.ts`：`quizsReadiness`）。
   - `hub`：七端多角色接力引擎（`constants.ts`、`bindings.ts`、`turn.ts`、`runner.ts`，其中 `TS_KERNEL_PACKAGES = ["base", "config", "dispatcher", "hub", "cli"]` 参与内核指纹校验）。
   - `cli`：`themis` 主程序入口（`src/main.ts`、`src/install.ts`、`src/assets.ts`），打包为单文件 `dist/themis.exe`。
   - `ui`：基于 `Bun.serve` 的本机管理台 HTTP/SSE 服务（`main.ts`、`server.ts`、`app.ts`、`kernel.ts`、`lockdir.ts`、`events.ts`、`readroutes.ts`、`writeroutes.ts`、`redaction.ts`），仅监听 `127.0.0.1` 并统一返回 7 字段 `Envelope<T>`（`ok`、`exit_code`、`data`、`output`、`messages`、`command`、`elapsed_ms`）。

2. **桌面端封装（`desktop/*`）**：
   - `desktop/shell`：Electron 主进程（`main.js`、`src/shellapi.js`、`src/service.js`、`src/detect.js`、`src/host.js`、`src/shellipc.js`），通过 `ThemisShell` 10 方法与 `SHELL_CHANNELS` 9 条 IPC 通道管理首次启动与服务进程生命周期。
   - `desktop/web`：React + Vite 管理台前端（`App.tsx`、`api.ts`、`shell/routes.ts` 定义的 10 个有序 Tab、`shellpages/FirstRunView.tsx`、`pages/{RolesPage,RuntimesPage,SecretsPage}.tsx`、`writes/{ProfileForm,RoleBindForm,HubBindForm}.tsx`）。
   - `desktop/installer`：Windows 安装包打包工程。

### 0.2 双层角色体系与适配器矩阵

系统在 `ts/packages/config/src/roles-check.ts` 与 `ts/packages/hub/src/constants.ts` 中严格定义了两层角色映射体系：

1. **Dispatcher 核心调度角色（`ROLES`，共 4 个）**：

| 角色键 | 允许模式（`ROLE_MODES`） | 缺省模式（`DEFAULT_ROLES`） | 职责说明 |
| --- | --- | --- | --- |
| `planning_review` | `["interactive_host", "headless"]` | `{ mode: "interactive_host" }` | 规划审核与任务拆分 |
| `contract` | `["manual", "headless"]` | `{ mode: "manual" }` | 任务合同编制与冻结 |
| `execution` | `["headless"]` | `null`（由 `.agent/dispatch.config.json` 或合同指定） | 代码实现（由调度器派发至 worktree） |
| `scheduler_agent` | `["disabled", "headless"]` | `{ mode: "disabled" }` | 无人值守定时巡检代理 |

2. **Hub 名册与可配岗位（`ROSTER` 7 端与 `HUB_POSTS` 6 可配岗位）**：
   - `ROSTER`（`hub/src/constants.ts`）包含 **7 个内部协作端**（注：`OWNER = "站主"` 为外部人类收件人，不计入 `ROSTER`）：

| `ROSTER` 键 | `role` | 中文名（`label`） | 默认载体（`adapter`） | 是否属于 `HUB_POSTS`（`hub_roles.*` 可配） |
| --- | --- | --- | --- | --- |
| `womovie-c8` | `coordinator` | 调度代理端（协调人） | `quizs` | 是（`hub_roles.coordinator`） |
| `planner-opus` | `planner` | 规划端 | `quizs` | 是（`hub_roles.planner`） |
| `contract-glm` | `contract` | 合同端 | `quizs` | 是（`hub_roles.contract`） |
| `gate-sonnet` | `gate` | 门禁端 | `quizs` | 是（`hub_roles.gate`） |
| `audit-sonnet` | `audit` | 审核端 | `quizs` | 是（`hub_roles.audit`） |
| `exec-step` | `exec` | 执行端 | `dispatcher`（名册路由标记；底层由调度器经 `BrokerKernel` 强制派发至 `quizs`，`HUB_POST_ADAPTERS.exec = ["quizs"]`，缺省 `stepfun/step-5` high） | 是（`hub_roles.exec`） |
| `jev-judge` | `jev` | JEV 端 | `jev`（内部决策评估器） | **否**（固定内部端） |

3. **运行时适配器（`ADAPTERS` in `roles-check.ts`）**：
   - 支持 `["claude-code", "codex", "opencode", "quizs"]` 四种适配器（不存在 `"human"` 适配器）；其中 `quizs` 支持 `["execution", "contract"]` 的无头角色以及全部 6 个 `HUB_POST_ADAPTERS` 岗位。

### 0.3 `3e9e1a2a` 仓库配置与开箱即用基线

- **仓库级配置文件与状态目录**：
  - 共享配置：`<repo>/.agent/dispatch.config.json`（由 `themis install` 拷贝自 `.agent/dispatch.config.example.json`，在 `3e9e1a2a` 中开箱预置 `runtimes.quizs`、5 个 API Profile：`quizs-deepseek-high`、`quizs-minimax-high`、`quizs-minimax-max`、`quizs-glm`、`quizs-step-high`，并将 `roles.execution` 绑定为 `quizs-step-high`，全部 6 个 `hub_roles` 均有默认绑定）。
  - 本机覆盖（被 `.gitignore` 忽略）：`<repo>/.agent/dispatch.local.json`（存放 `runtimes.<id>.command` 本机可执行路径）。
  - Hub 信箱与运行时目录：`<repo>/.agent/mailbox/`（包含 `ledger/`、`turns/`、`quizs-live/`、`quizs-state/`）；Broker v2 状态库：`<repo>/.agent/control.db` 与 `<repo>/.agent/broker/`（不存在 `.agent/hub/` 目录）。
  - 配置顶层 v3 键集合 `V3_KEYS = ["runtimes", "profiles", "roles", "presets", "active_preset", "hub_roles"]`；改造前 `PROFILE_KEYS = ["runtime", "model", "options", "credential_env"]`；思考档位基线为 `THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"]`（其中 Quizs 规范档位为 `off | low | medium | high | max`）。
  - 凭据边界：`CredentialVault`（`quizs-auth/src/credentials.ts`）通过 Windows 凭据管理器存储 API Key（键格式 `quizs:provider:<name>`）；`config/src/secret-store.ts` 管理 `CODEKIT_SECRET_STORE`（`system` / `file` / `off`）环境变量凭据。

### 0.4 `pi`、`ccs`、`magpie` 仓库文档基线核查结论

根据 `docs/quizs-cli-设计文档.md`（§6.4、§7.1–§7.3、§8.7）及 `README.md` 的基线设计约束：
- **`magpie`**：通过扫描本机 `~/.claude/.credentials.json`、`~/.codex/auth.json` 等外部应用登录态自动发现账号，并在后台预热订阅窗口。`docs/quizs-cli-设计文档.md` §7.1 与 §6.4 明确立下合规红线：**禁止收集、读取或中转其他 CLI 应用的登录凭据，禁止伪装成官方客户端 User-Agent**，因此不以 `magpie` 作为凭据采集参考。
- **`pi`（Pi CLI）**：偏重单机 Agent 循环、上下文前缀组装、输出限制与保温器机制，其相关运行时范式已吸收进 `quizs-core`，但 `pi` 本身并非多订阅账号凭据管理方案。
- **`ccs`（CCS v8.10.0）**：在隔离目录/命名账号模型下显式管理多账号、支持独立的登录与切换周期且不破坏宿主默认配置，与 ThemisTally 的安全与合规边界高度一致，因此选定 **`ccs`** 作为 R1 订阅账号体系的主要参考对象。

---

## R1：扩充订阅账号接入能力

### 1.1 现状分析

改造前基线在订阅账号与直连路由方面存在以下结构性缺口：
1. **凭据命名空间与跨平台限制**：`CredentialVault.nameFor`（`ts/packages/quizs-auth/src/credentials.ts`）仅接受 `^quizs:provider:([a-z0-9][a-z0-9_.-]{0,95})$` 格式，且 `osEntry` 仅支持 `process.platform === "win32"`（非 Windows 平台无显式私有文件降级，也无独立账号元数据索引）。
2. **模型与路由枚举硬编码**：`live-plan.ts` 将模型限制为 4 个固定 API 模型（`step-5`、`deepseek-flash`、`MiniMax-M3.1-Flash`、`glm-5.4`）且要求 `credential_ref` 必须匹配 `^quizs:provider:...`；`live-route.ts` 与 `registry.ts` 仅识别 `stepfun`、`deepseek`、`minimax`、`glm` 四条 API 路线。
3. **Worker 与预检强依赖静态资格证书**：`openProviderFromBundle`（`ts/packages/quizs-core/src/worker-run.ts`）仅处理 `fake`、`loopback-sse` 和 `LiveProvider.open`，而 `LiveProvider.open`、`dispatcher/src/quizs.ts` 及 `run-quizs.ts` 均强依赖 `.agent/mailbox/quizs-live/<provider>/qualification.json` 与手工环境变量导入的 API Key。
4. **配置中心与 UI 缺少账号绑定字段**：`PROFILE_KEYS` 缺少 `account` 字段；`themis` / `quizs` CLI 及桌面端 `SecretsPage.tsx`、`ProfileForm.tsx` 仅面向 `credential_env` 环境变量，缺少 OAuth / Setup Token 登录、刷新、用量查询及注销入口。

### 1.2 改造方案

#### （1）主要参考对象选定与对比取舍
本轮明确选定 **`ccs`** 作为主要参考对象，并与 `magpie`、`pi` 进行如下取舍：

| 对比维度 | `ccs`（选定主参考） | `magpie`（不选为主参考） | `pi`（仅作 Agent 运行时参考） | ThemisTally R1 落地策略 |
| --- | --- | --- | --- | --- |
| 账号隔离模型 | 命名隔离的多账号实例（按账号维度存储配置与授权状态） | 依赖自动探测多处外部登录态并聚合调度池 | 无独立多订阅账号管理中心 | 借鉴 `ccs` 命名隔离 `account_id`，元数据存 `<configHome>/accounts/index.json`，密钥独立入库 |
| 凭据采集方式 | 用户显式发起登录并绑定至命名账号 | 扫描 `~/.claude`、`~/.codex` 等其他客户端文件（违反设计文档 §7.1） | 依赖单套环境变量或交互会话 | 严格禁止扫描外部凭据；仅通过显式 PKCE 环回登录或用户手动粘贴 `setup_token` |
| 协议与身份合规 | 独立账号目录，不篡改宿主工具身份 | 调真实 CLI + MCP，部分复用本地会话 | 不涉及多账号网关伪装 | 直连官方端点或受控测试环回，严禁伪装 User-Agent |
| 配额与并发隔离 | 账号级并发/路由隔离 | `smart` 窗口路由与每日预热 | 单会话无账号池调度 | `account_id` 纳入 `providerPermitScope`，并支持 `fetchUsage` 快照查询 |

#### （2）账号目录与可扩展类型清单（Tier 1 与 Tier 2）
在 `ts/packages/quizs-auth/src/account-registry.ts` 定义 `ACCOUNT_PROVIDERS`（`AccountProviderDescriptor`）：
- **Tier 1（本轮完整实现：登录、存储、自动刷新、用量探测、Profile 绑定、Worker 调度派发）**：
  1. `claude-sub`（`Claude Subscription (Pro / Max)`）：支持 `oauth_pkce` 与 `setup_token`，对接 Anthropic Messages API（`https://api.anthropic.com/v1/messages`，`anthropic-beta: oauth-2025-04-20`）及用量端点（`https://api.anthropic.com/api/oauth/usage`），默认模型覆盖 `claude-sonnet-4-20250514`、`claude-opus-4-20250514`、`claude-haiku-4-5-20251001` 等。
  2. `codex-sub`（`Codex / ChatGPT Subscription (Plus / Pro)`）：支持 `oauth_pkce` 与 `setup_token`，对接 `POST https://chatgpt.com/backend-api/codex/responses`（严格遵循 `docs/quizs-cli-设计文档.md` §7.3 的 `store: false, stream: true` 约束）及用量端点（`https://chatgpt.com/backend-api/wham/usage`），默认模型覆盖 `gpt-5.3-codex`、`gpt-5-codex`、`gpt-5`、`o3`。
- **Tier 2（本轮注册表声明元数据、预留统一扩展槽位，共 12 种后续可扩展账号类型）**：
  1. `gemini-oauth`（Gemini Code Assist / Google OAuth，`subscription`，`oauth_pkce` / `device_code`）
  2. `copilot-oauth`（GitHub Copilot Subscription，`subscription`，`device_code` / `oauth_pkce`）
  3. `openai-api`（OpenAI Platform API Key，`api_key`）
  4. `anthropic-api`（Anthropic Console API Key，`api_key`）
  5. `deepseek-api`（DeepSeek API Key，`api_key`）
  6. `stepfun-api`（StepFun Step Plan API Key，`api_key`）
  7. `minimax-api`（MiniMax M-Plan API Key，`api_key`）
  8. `glm-api`（Zhipu GLM Coding Plan API Key，`api_key`）
  9. `qwen-oauth`（Qwen Code OAuth，`subscription`，`oauth_pkce` / `device_code`）
  10. `cursor-sub`（Cursor Subscription，`subscription`，`oauth_pkce`）
  11. `windsurf-sub`（Windsurf Subscription，`subscription`，`oauth_pkce`）
  12. `antigravity-oauth`（Antigravity OAuth，`subscription`，`oauth_pkce`）

#### （3）OAuth PKCE / Setup-Token / 刷新 / 用量与受控桩
- 在 `ts/packages/quizs-auth/src/oauth.ts` 定义可插拔 `OAuthDriver` 接口（`startPkceLoopback`、`completePkceCode`、`refreshToken`、`fetchUsage`、`importSetupToken`）与统一编排函数 `loginAccount`、`refreshAccount`、`fetchAccountUsage`、`logoutAccount`：
  - **PKCE 环回流程**：`generatePkcePair` 生成 `code_verifier`、`S256` `code_challenge` 与 `state`；`createLoopbackListener` 在 `127.0.0.1` 临时端口启动 HTTP 监听 `/callback`，校验 `state` 一致性后以 `code_verifier` 换取 `access_token`、`refresh_token` 与 `expires_at`；支持 `--no-browser --code <code_or_url>` 离线粘贴回调码。
  - **Setup-Token 导入**：直接校验并登记用户手动输入的令牌（支持自动解析 JWT `exp`），归类为 `auth_mode: "setup_token"`。
  - **受控测试桩（`THEMIS_OAUTH_STUB=1`）**：`createOAuthDriver` 自动切换至 `StubOAuthDriver`，在真实 `127.0.0.1` 环回端口暴露 `/stub-authorize` 校验 `state` 与 `S256` `code_challenge`，颁发固定格式 stub 令牌（`themis_stub_atok_*` / `themis_stub_rtok_*`）与确定性用量快照（`window_5h_remaining_pct: 92`、`window_7d_remaining_pct: 84`、`status: "stub"`），实现零外部网络与零真实密钥的端到端流转验证。

#### （4）Vault 存储边界、跨平台与全链路脱敏
- **Vault 键扩展与跨平台边界（`credentials.ts`）**：`parseCredentialRef` 同时接受 `^quizs:provider:...`（`Quizs.provider.v1`）与 `^quizs:account:...`（`Quizs.account.v1`），两类服务命名空间隔离不碰撞。保留 Windows 凭据管理器 `osEntry` 与构造器 `EntryFactory` 测试注入；当处于非 `win32` 平台或设置 `THEMIS_VAULT_BACKEND=file` 时，启用 `<configHome>/vault/` 私有文件后端，原子写入并强制 `0o600` 权限，读取时拒绝符号链接（`lstatSync`）和宽权限（`(st.mode & 0o077) !== 0`）。
- **元数据索引分离（`accounts.ts`）**：`AccountStore` 将非敏感元数据写入 `<configHome>/accounts/index.json`（`schema_version: "themis.accounts.v1"`，写入前经过 `SecretGuard.assertSafe` 检查），实时计算状态 `active | expiring | expired | missing_secret`（距过期 $\le 15$ 分钟为 `expiring`）。
- **环境变量剥离与日志/HTTP 脱敏**：
  - `broker/src/adjudicator.ts` 与 `broker/src/launcher.ts` 扩展 `SECRET_ENV_NAMES`、`STRIPPED_CHILD_ENV_NAMES` / `STRIPPED_WORKER_ENV`，剥离 `CLAUDE_SETUP_TOKEN`、`CLAUDE_CODE_OAUTH_TOKEN`、`CODEX_OAUTH_TOKEN`、`OPENAI_ACCESS_TOKEN`、`OPENAI_REFRESH_TOKEN`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_OAUTH_TOKEN`、`THEMIS_SETUP_TOKEN`、`THEMIS_OAUTH_TOKEN` 等变量，并对子进程输出及遥测中的 Bearer / OAuth JSON 字段（`access_token`、`refresh_token`、`setup_token`、`id_token`）自动替换为 `[REDACTED]`。
  - `base/src/secrets.ts` 与 `quizs-auth/src/secrets.ts` 扩展 `secretLikePaths` 与 `OAUTH_TOKEN_PATTERNS`，拦截 `sk-ant-oat*`、JWT `eyJ*`、stub 令牌及 OAuth JSON 字段。
  - `ui/src/redaction.ts` 新增 `ACCOUNTS_ALLOW`、`ACCOUNT_PROVIDERS_ALLOW` 并在 `PROFILES_ALLOW` 放行 `account`，确保任何秘钥字段绝不进入 `/api/v1/*` 响应。

#### （5）端到端运行时执行与双端交互
- **配置 Schema 与直连 Provider**：`PROFILE_KEYS` 扩展为 `["runtime", "model", "options", "credential_env", "account"]`；`live-plan.ts` 放开模型名称至注册表与订阅路由校验并支持 `^quizs:(?:provider|account):...`；`SubscriptionProvider`（`subscription-routes.ts`）封装 Anthropic Messages / Codex Responses SSE 流解析器（`parseClaudeMessagesSse`、`parseCodexResponsesSse`）、`SubscriptionTransport` 测试注入点、以及到期前 60 秒自动刷新（`refreshToken`）。
- **Worker 与 Dispatcher 贯通**：`V2ProviderBundle` 新增 `mode: "subscription"`、`account_id`、`subscription_mode`；`openProviderFromBundle`（`worker-run.ts`）识别订阅包并打开 `SubscriptionProvider`；`dispatcher/src/quizs.ts`（`buildQuizsProviderBundle`）与 `run-quizs.ts`（`subscriptionAccountReadiness`、`quizsReadiness`）在订阅模式下直接校验 `AccountStore` / `CredentialVault` 与 `ProviderPermitStore` 占用情况，无需静态 `qualification.json`。
- **CLI 与桌面端**：
  - CLI：`themis auth providers|login|list|usage|refresh|logout`（`cli/src/main.ts`）与对称的 `quizs auth ...`（`quizs-cli/src/main.ts`），以及 `themis config profile add|edit --account <id>`。
  - 桌面端：`ui/src/accountroutes.ts` 提供 `/api/v1/accounts/providers`、`GET /api/v1/accounts`、`POST /api/v1/accounts/{login,refresh,usage,logout,bind-profile}`；`SecretsPage.tsx` 下方嵌入 `AccountsSection.tsx` 实现订阅账号登录弹窗（PKCE / Setup Token）、刷新、用量查询、注销；`ProfileForm.tsx` 增加「订阅账号（可选）」下拉选择器。

### 1.3 涉及模块

| 所属阶段 | 文件路径 | 核心符号 / 改动职责 |
| --- | --- | --- |
| M1 | `ts/packages/quizs-auth/package.json` | 导出 `"./account-registry"`、`"./accounts"`、`"./oauth"` |
| M1 | `ts/packages/quizs-auth/src/account-registry.ts` | `ACCOUNT_PROVIDERS`（2 个 Tier 1 + 12 个 Tier 2）、`AccountRecord`、`UsageSnapshot` |
| M1 | `ts/packages/quizs-auth/src/accounts.ts` | `AccountStore`、`resolveConfigHome`、`accountCredentialRef`、`computeAccountStatus` |
| M1 | `ts/packages/quizs-auth/src/oauth.ts` | `OAuthDriver`、`DefaultOAuthDriver`、`StubOAuthDriver`（`THEMIS_OAUTH_STUB=1`）、`loginAccount`、`refreshAccount`、`fetchAccountUsage`、`logoutAccount` |
| M1 | `ts/packages/quizs-auth/src/credentials.ts` | `CredentialVault`（支持 `quizs:account:*`、`0o600` 文件后端、`EntryFactory`） |
| M1 | `ts/packages/quizs-auth/src/secrets.ts` & `ts/packages/base/src/secrets.ts` | `SecretGuard`、`containsOAuthOrBearerToken`、`secretLikePaths` |
| M1 | `ts/packages/contracts/src/quizs/v2-launch-manifest.ts` | `V2ProviderBundle` 新增 `mode: 'subscription'`、`account_id`、`subscription_mode` |
| M1 | `ts/packages/quizs-providers/src/subscription-routes.ts` & `package.json` | `SUBSCRIPTION_ROUTES`、`SubscriptionProvider`、`parseClaudeMessagesSse`、`parseCodexResponsesSse` |
| M1 | `ts/packages/quizs-providers/src/{live-plan,live-route,live-status,registry}.ts` | `assertLivePlan`、`assertSubscriptionRoute`、`isSubscriptionRoute`、`listSubscriptionProviders` |
| M1 | `ts/packages/quizs-core/src/worker-run.ts` | `subscriptionContextFromEnvelope`、`openProviderFromBundle` |
| M1 | `ts/packages/broker/src/{adjudicator,launcher}.ts` | `SECRET_ENV_NAMES`、`STRIPPED_CHILD_ENV_NAMES`、`STRIPPED_WORKER_ENV`、`redactSecretsInText` |
| M1 | `ts/packages/quizs-cli/src/main.ts` | `quizs auth providers|login|list|usage|refresh|logout` |
| M2 | `ts/packages/config/src/{roles-check,roles-binding,roles-commands,roles-probe}.ts` | `PROFILE_KEYS` 新增 `account`、`--account` 读写、订阅账号 `doctor` 就绪校验 |
| M2 | `ts/packages/dispatcher/src/{executor,quizs,run-quizs}.ts` | `loadBindingRecord`、`buildQuizsProviderBundle`、`subscriptionAccountReadiness`、`quizsReadiness` |
| M2 | `ts/packages/hub/src/{bindings,turn}.ts` | `boundSpec` 传递 `account`、`TurnRunner.run` 生成订阅 turn plan 与 bundle |
| M2 | `ts/packages/cli/src/main.ts` | `routeAuth`（`themis auth ...`） |
| M3 | `ts/packages/ui/src/{accountroutes,redaction,server}.ts` | `/api/v1/accounts/*` 7 条路由、`ACCOUNTS_ALLOW`、`ACCOUNT_PROVIDERS_ALLOW` |
| M3 | `desktop/web/src/pages/{AccountsSection,SecretsPage}.tsx` & `writes/ProfileForm.tsx` & `api.ts` | 订阅账号管理卡片、PKCE/Token 登录对话框、Profile 账号绑定控件 |

### 1.4 验收标准

1. **Tier 1 & Tier 2 注册表完备**：`listAccountProviders()` 返回 2 个 `tier1Implemented: true`（`claude-sub`、`codex-sub`）与 12 个 Tier 2 可扩展账号描述符。
2. **受控 OAuth PKCE & Setup Token 全流程**：在 `THEMIS_OAUTH_STUB=1` 下通过 `themis auth login`、`quizs auth login` 与 `POST /api/v1/accounts/login` 完成环回 PKCE 授权与 Setup Token 导入，成功写入 `accounts/index.json` 与 Vault；可执行 `refresh`、`usage`（返回 5h/7d 快照）与 `logout`（同时移除索引记录与 Vault 密钥）。
3. **跨平台与安全边界**：非 `win32` 或 `THEMIS_VAULT_BACKEND=file` 下 Vault 文件权限为 `0o600` 且拒绝符号链接；`accounts/index.json`、`GET /api/v1/accounts`、子进程环境变量及 stderr 日志中均不出现明文 `access_token` / `refresh_token` / `setup_token`。
4. **Worker 订阅直连派发**：绑定 `claude-sub` 或 `codex-sub` 账号的 Profile 可跳过静态 `qualification.json`，通过 `SubscriptionProvider` + `openProviderFromBundle` 完成本地环回 SSE 回合与工具调用解析。

---

## R2：扩充模型配置以支持多角色模型复用

### 2.1 现状分析

对基线源码的核查显示，多角色模型复用在结构上可行，但在并发控制、提示语义、字段透传和批量操作上存在 4 个具体改造点：
1. **Schema 无唯一性阻塞但缺显式 UX 引导**：`roles-check.ts` 对 `roles.*` 与 `hub_roles.*` 并不强制不同岗位使用不同 Profile 或模型，但 CLI 与桌面端缺乏快速将单一模型复用至全部岗位的操作路径，且基线 `hubWarnings` 需明确保持非阻塞语义。
2. **名额锁未按订阅账号隔离且默认并发偏紧**：`providerPermitScope`（`ts/packages/quizs-base/src/permit-scope.ts`）原先仅哈希 `{ provider, scope }`，未纳入 `account_id`，导致同一供应商的不同订阅账号共享并发桶，而单一账号共享多岗重叠回合时又需要稳定的排队窗口与合理的默认并发上限。
3. **`account` 字段在绑定与调度链路中的透传断点**：`bindingTuple`、`resolveRoleExecutor`、`hubBinding`、`hubSide`、`loadBindingRecord`、`boundSpec` 及 `quizsReadiness` 均按无 `account` 假设设计，无法在多个岗位复用同一个订阅账号 Profile 时将 `account` 一致传递给运行期与合同版本记录（同时必须保持对无 `account` 的历史 `binding-v<N>.json` 100% 兼容）。
4. **每岗 `thinking` 档位的独立保留**：当多个 Hub 岗位指向同一个 `profile`（例如共享同一个 `claude-sonnet-4` 或 `step-5` Profile）时，必须确保 `hub_roles.<post>.thinking` 能够覆盖或保留各自的思考级别（如 `audit` 保持 `max`/`high` 而 `gate` 保持 `medium`），不被全局覆盖抹平。

### 2.2 改造方案

1. **零唯一性限制与非阻塞独立性警告**：
   - `roles-check.ts`、`roles-binding.ts`、`RoleBindForm.tsx`、`HubBindForm.tsx` 保持零唯一性限制，允许任意数量甚至全部 Hub 岗位与 `roles.execution` 指向同一 `profile`、`model` 与 `account`。
   - `hubWarnings`（`roles-commands.ts`）在 `contract` 与 `audit` 解析到相同 `(provider, model)` 或相同非空 `account` 时输出中文告警（提示“审核少一层独立性；照样生效”），严格保持 **非阻塞**（退出码 `0`、`ok: true`），并在 `RoleBindForm.tsx` / `HubBindForm.tsx` 展示复用提示横幅。
2. **按 `(provider, scope, account_id)` 划分 Permit Scope 与订阅并发排队**：
   - `providerPermitScope`（`quizs-base/src/permit-scope.ts`）将可选 `account_id` 纳入摘要输入，使同一 `provider` 下不同账号拥有独立配额桶，而同一账号下的多岗位共用同一配额桶并在 `ProviderPermitStore`（`provider-permits.sqlite`）中通过 `queued -> held -> dispatched -> complete` 有序排队。
   - `quizs-base/src/permits.ts` 定义 `DEFAULT_SUBSCRIPTION_CONCURRENCY = 4`、`MIN_SUBSCRIPTION_CONCURRENCY = 2`、`DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS = 60_000` 与 `resolveSubscriptionCapacity`，确保 6 个 Hub 岗位 + `execution` 在并发或重叠唤醒时平滑排队而不会触发 `QUEUE_TIMEOUT` 或假饿死中断。
3. **`account` 全链路透传与旧版记录兼容**：
   - `bindingTuple` 返回 8 元组 `[mode, profile, runtime, adapter, provider, model, thinking, account]`；`resolveRoleExecutor`、`hubBinding`、`hubSide`、`boundSpec` 完整透传 `account`。
   - `loadBindingRecord`（`dispatcher/src/executor.ts`）允许可选字段 `account?: string | null`，对不含 `account` 的既有 `binding-v<N>.json` 保持完全向后兼容。
4. **每岗 `thinking` 独立保留与一键全部复用**：
   - `hubBinding` 优先取 `hub_roles.<post>.thinking`，未设时回退到 `profile.options.thinking` 或 `"high"`。
   - 新增 CLI 命令 `themis config role apply-all --profile <id> [--include-all-dispatcher] [--global] [--repo <path>] [--yes] [--json]`（`roles-commands.ts: roleApplyAll`）：将全部 6 个 `hub_roles.*`（`coordinator`、`planner`、`contract`、`gate`、`audit`、`exec`）及 `roles.execution` 绑定至指定 `quizs` Profile，**同时保留各 `hub_roles.<post>` 已有的 `thinking` 覆盖值**；若传入 `--include-all-dispatcher`，则同步将 `planning_review`、`contract`、`scheduler_agent` 切换为 `headless` 并绑定同一 Profile（保留 `scheduler_agent.cadence_seconds`）。
   - 桌面端在 `RolesPage.tsx` 提供「一键全部复用」按钮及 `ApplyAllRolesAction` 对话框，经 `POST /api/v1/roles/apply-all` 走同一事务内核执行。

### 2.3 涉及模块

| 所属阶段 | 文件路径 | 核心符号 / 改动职责 |
| --- | --- | --- |
| M1 | `ts/packages/quizs-base/src/permit-scope.ts` | `providerPermitScope`（将 `account_id` 纳入 scope 摘要） |
| M1 | `ts/packages/quizs-base/src/permits.ts` | `DEFAULT_SUBSCRIPTION_CONCURRENCY` (4)、`MIN_SUBSCRIPTION_CONCURRENCY` (2)、`DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS` (60000)、`resolveSubscriptionCapacity`、`ProviderPermitStore` |
| M1 | `ts/packages/quizs-core/src/worker-run.ts` | `permitScope` 传递 `permitAccountId` 与 `queueTimeoutMs` |
| M2 | `ts/packages/config/src/roles-check.ts` | `HUB_SIDE_FIELDS` 新增 `account`、`hubBinding` 保留岗级 `thinking` 并输出 `account`、`hubSide` |
| M2 | `ts/packages/config/src/roles-binding.ts` | `bindingTuple`（8 元组含 `account`）、`resolveRoleExecutor` |
| M2 | `ts/packages/config/src/roles-commands.ts` | `roleApplyAll`、`hubWarnings`（非阻塞同模型/同账号告警）、`roleRows` |
| M2 | `ts/packages/dispatcher/src/executor.ts` & `quizs.ts` | `loadBindingRecord` 兼容可选 `account`、`subscriptionPermitScope` |
| M2 | `ts/packages/hub/src/{bindings,turn}.ts` | `boundSpec` 保留 `account` 与每岗 `thinking`、`TurnRunner.run` 映射 `requestedThinkingLevel` |
| M2 | `ts/packages/cli/src/main.ts` | `config role apply-all` 参数解析与路由 |
| M3 | `ts/packages/ui/src/matchroutes.ts` | `POST /api/v1/roles/apply-all`（`api.roles.apply_all`） |
| M3 | `desktop/web/src/pages/RolesPage.tsx` & `writes/{RoleBindForm,HubBindForm}.tsx` | `ApplyAllRolesAction`（「一键全部复用」弹窗）、复用允许提示横幅 |

### 2.4 验收标准

1. **零阻塞同模型配置**：将全部 6 个 `hub_roles.*` 与 `roles.execution` 绑定至同一 `profile`（包括单订阅账号下同一模型），`config validate` 返回退出码 `0` 且无错误；`contract` 与 `audit` 同模/同账号时仅输出 `WARN` 提示而不拦截写入。
2. **每岗 `thinking` 独立生效**：执行 `apply-all` 或逐岗设置不同 `thinking`（如 `audit` 为 `max`、`gate` 为 `medium`）后，`config hub show --json` 及 `TurnRunner` 派发清单中的 `requested_thinking_level` 按岗位各自保留，互不覆盖。
3. **单账号多岗并发排队不死锁**：多岗位共享同一 `(provider, account_id)` 时，经过 `ProviderPermitStore` 排队等待与释放均能正常完成，无 `QUEUE_TIMEOUT` 误报，旧版不含 `account` 的 `binding-v<N>.json` 可正常读取。
4. **双端入口一致**：CLI `themis config role apply-all` 与桌面端「一键全部复用」按钮对配置产生的变更及返回值一致。

---

## R3：角色职责导向的模型自动匹配

### 3.1 现状分析

改造前配置中心仅通过静态模板 `.agent/dispatch.config.example.json` 固定分配模型（协调人/规划端用 `deepseek-flash`，合同/审核用 `MiniMax-M3.1-Flash`，门禁/执行用 `step-5`），存在以下不足：
1. **无法适配用户实际拥有的模型池与订阅账号**：当用户仅配置了 `claude-sub` 或 `codex-sub`，或同时混配订阅与 API 模型时，系统无法自动评估已有 Profile 对各岗位的适配度。
2. **缺少场景化与角色职责加权机制**：不同项目在架构拆解、代码库规模、合同与审计严格度、配额敏感度、自治度及响应延迟上的诉求差异明显，而 `ADAPTERS[*].options` schema 禁止向 profile 随意新增未登记字段（如 `options.capabilities`），必须通过外置的确定性评估引擎实现匹配。
3. **需要保护默认交互式调度角色**：`roles.planning_review`（`interactive_host`）、`roles.contract`（`manual`）和 `roles.scheduler_agent`（`disabled`）在默认形态下有特定人机协作语义，自动匹配不能在未经确认的情况下擅自将其改为 `headless`。

### 3.2 改造方案

在 `ts/packages/config/src/matcher.ts` 实现完全确定性、无副作用、可复现的 5 维能力加权评分与自动匹配引擎（`recommendModels` / `applyMatchRecommendationsToConfig`），不修改 `ADAPTERS[*].options` schema。

#### （1）5 个归一化能力维度（$0 \le C_{p,d} \le 10$）

| 维度 ID（`CapabilityDimension`） | 中文语义 | 衡量重点 |
| --- | --- | --- |
| `architecture_planning` | 架构规划能力 | 系统拆解、消除歧义、多步长程规划 |
| `contract_rigor` | 合同严谨度 | 形式化边界精度、对抗性审查、审计质疑度 |
| `code_execution` | 代码执行力 | 工具调用稳定性、多文件编辑、测试-修复闭环 |
| `latency_economy` | 速度与配额经济性 | 回合响应时延、高频路由与门禁的配额消耗效率 |
| `context_depth` | 上下文深度 | 大型代码库/Monorepo 理解与跨模块综合能力 |

#### （2）候选模型 5D 能力矩阵（$C_{p,d}$）
按候选 Profile 的 `model.id` 转小写后执行**最长前缀匹配**（未命中任何已知前缀的自定义模型确定性回退至 `[6.0, 6.0, 6.0, 6.0, 6.0]`）。凭据池分类规则（`classifyProfilePool`）：Profile 若带有非空 `account` 或 `model.provider` 为订阅类型（如 `claude-sub`、`codex-sub`）归类为 `"subscription"`，否则为 `"api"`。

| 模型匹配前缀（`SEEDED_CAPABILITIES`） | 凭据池类别 | `architecture_planning` | `contract_rigor` | `code_execution` | `latency_economy` | `context_depth` |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `claude-opus-4` | `subscription` | 9.8 | 9.6 | 9.0 | 4.5 | 9.5 |
| `claude-sonnet-4` | `subscription` | 8.8 | 8.9 | 9.2 | 7.6 | 9.0 |
| `claude-haiku-4` | `subscription` | 6.6 | 7.0 | 7.4 | 9.6 | 7.4 |
| `gpt-5.3-codex` / `gpt-5-codex` / `codex` | `subscription` | 8.7 | 8.8 | 9.6 | 7.2 | 8.8 |
| `gpt-5`（非 codex） | `subscription` | 9.2 | 9.0 | 8.8 | 6.8 | 9.0 |
| `o3` | `subscription` | 9.5 | 9.4 | 8.4 | 4.2 | 8.5 |
| `gemini-2.5-pro` | `subscription` | 8.7 | 8.4 | 8.5 | 7.0 | 9.8 |
| `gemini-2.5-flash` | `subscription` | 6.8 | 6.9 | 7.2 | 9.4 | 8.8 |
| `deepseek-reasoner` | `api` | 8.9 | 8.8 | 8.2 | 6.5 | 8.0 |
| `deepseek-flash` / `deepseek` | `api` | 7.4 | 7.5 | 7.9 | 9.2 | 7.8 |
| `minimax-m3.1-flash` / `minimax` | `api` | 7.3 | 7.8 | 8.0 | 9.0 | 8.2 |
| `glm-5.4` / `glm` | `api` | 7.8 | 8.2 | 8.1 | 8.4 | 8.0 |
| `step-5` / `step` | `api` | 7.7 | 7.9 | 8.5 | 8.3 | 8.0 |
| `*`（未知自定义模型回退） | 按 `account` 推断 | 6.0 | 6.0 | 6.0 | 6.0 | 6.0 |

#### （3）各角色/岗位基础权重表（$w_{r,d}$，$\sum_d w_{r,d} = 1.00$）

| 目标 ID（`MatchTargetId`） | `architecture_planning` | `contract_rigor` | `code_execution` | `latency_economy` | `context_depth` | 基础 `thinking` |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `hub.coordinator` | 0.30 | 0.20 | 0.10 | 0.20 | 0.20 | `medium` |
| `hub.planner` | 0.40 | 0.20 | 0.10 | 0.05 | 0.25 | `high` |
| `hub.contract` | 0.20 | 0.45 | 0.10 | 0.05 | 0.20 | `high` |
| `hub.gate` | 0.10 | 0.35 | 0.15 | 0.30 | 0.10 | `medium` |
| `hub.audit` | 0.15 | 0.40 | 0.20 | 0.05 | 0.20 | `high` |
| `hub.exec` | 0.10 | 0.15 | 0.45 | 0.15 | 0.15 | `medium` |
| `roles.execution` | 0.10 | 0.15 | 0.45 | 0.15 | 0.15 | `medium` |
| `roles.planning_review` | 0.40 | 0.20 | 0.10 | 0.05 | 0.25 | `high` |
| `roles.contract` | 0.20 | 0.45 | 0.10 | 0.05 | 0.20 | `high` |
| `roles.scheduler_agent` | 0.15 | 0.15 | 0.15 | 0.45 | 0.10 | `low` |

#### （4）8 道带权重评分问题清单（`Q1`–`Q8`）及精确权重增量 $\Delta w_{q,r,d}$ 与加分规则

所有权重增量均叠加到原始基础权重 $w_{r,d}$ 上，先执行非负截断 $\max(0, \cdot)$ 再归一化，使调整后权重满足 $\sum_d w'_{r,d} = 1$：

| 题号 | 问题键（默认值） | 可选答案与精确调整规则（$\Delta w_{q,r,d}$ / $\text{bonus}$） |
| --- | --- | --- |
| `Q1` | `project_focus`<br>（默认 `feature_delivery`） | - `greenfield_arch`：`hub.coordinator`, `hub.planner`, `roles.planning_review` 的 `architecture_planning` `+0.15`<br>- `feature_delivery`：`hub.exec`, `roles.execution` 的 `code_execution` `+0.15`<br>- `bugfix_maintenance`：`hub.exec`, `hub.gate`, `roles.execution` 的 `code_execution` `+0.10` 且 `contract_rigor` `+0.05`<br>- `security_compliance`：`hub.contract`, `hub.gate`, `hub.audit`, `roles.contract` 的 `contract_rigor` `+0.20` |
| `Q2` | `codebase_scale`<br>（默认 `medium`） | - `small`：全部角色/岗位的 `latency_economy` `+0.08`<br>- `medium`：无调整（`0`）<br>- `large_monorepo`：`hub.planner`, `hub.contract`, `hub.audit`, `hub.exec`, `roles.planning_review`, `roles.contract`, `roles.execution` 的 `context_depth` `+0.15` |
| `Q3` | `verification_strictness`<br>（默认 `balanced`） | - `fast_iteration`：`hub.gate`, `hub.audit` 的 `latency_economy` `+0.10` 且 `contract_rigor` `-0.05`<br>- `balanced`：无调整（`0`）<br>- `strict_contract_audit`：`hub.contract`, `hub.gate`, `hub.audit`, `roles.contract` 的 `contract_rigor` `+0.15` |
| `Q4` | `quota_sensitivity`<br>（默认 `balanced`） | - `quality_first`：`hub.planner`, `hub.contract`, `hub.audit` 的 `latency_economy` `-0.10`、`architecture_planning` `+0.05`、`contract_rigor` `+0.05`<br>- `balanced`：无调整（`0`）<br>- `quota_saver`：`hub.coordinator`, `hub.gate`, `roles.scheduler_agent` 的 `latency_economy` `+0.20`；`hub.exec`, `roles.execution` 的 `latency_economy` `+0.10` |
| `Q5` | `execution_autonomy`<br>（默认 `autonomous_multi_file`） | - `guided_small_steps`：`hub.gate` 的 `contract_rigor` `+0.05`<br>- `autonomous_multi_file`：`hub.exec`, `roles.execution` 的 `code_execution` `+0.15` 且 `context_depth` `+0.05` |
| `Q6` | `latency_tolerance`<br>（默认 `standard`） | - `low_latency`：`hub.coordinator`, `hub.gate`, `roles.scheduler_agent` 的 `latency_economy` `+0.15`<br>- `standard`：无调整（`0`）<br>- `deep_review_ok`：`hub.audit`, `hub.contract` 的 `contract_rigor` `+0.10` |
| `Q7` | `reuse_preference`<br>（默认 `allow_single_model`） | 设 $p^*$ 为 `hub.exec` 在叠加 `Q7` 加分前得分最高的兼容 Profile（并列按 3 级决胜选首项）：<br>- `allow_single_model`：除 `hub.exec` 外的所有目标 $r$，若候选为 $p^*$ 则加 **`+0.35`**<br>- `prefer_specialized_when_available`：加 **`0`** |
| `Q8` | `pool_filter`<br>（默认 `all_configured`） | - `all_configured`：加 **`0`**<br>- `subscription_only`：`pool === "subscription"` 的候选加 **`+1.50`**，`api` 加 `0`<br>- `api_only`：`pool === "api"` 的候选加 **`+1.50`**，`subscription` 加 `0` |

#### （5）总分公式、3 级平手决胜、`thinking` 升降档与默认模式保护规则
- **总分计算**：
  $$S(r, p) = \text{round}_4\!\left(\sum_{d} w'_{r,d} \cdot C_{p,d} + \text{bonus}(Q_7, Q_8, r, p)\right)$$
- **3 级确定性平手决胜**（当 $S(r, p_1) === S(r, p_2)$ 时依次比较）：
  1. 主导维度 $d^* = \arg\max_d w'_{r,d}$ 上的能力分 $C_{p, d^*}$ 更高者胜出（权重相同按 `CAPABILITY_DIMENSIONS` 声明顺序取先者）；
  2. 凭据可用提示 `hasUsableCredentialHint` 为真者（已就绪/未过期的 `account` 或已设非空 `credential_env`）优先于未就绪者；
  3. `profileId` 字典序升序（`a < b`）胜出。
- **`thinking` 档位升降档规则**（`recommendThinkingForTarget`，档位序列 `["low", "medium", "high", "max"]`）：
  - **升档（+1，封顶 `max`）**：对 `hub.planner`、`hub.contract`、`hub.audit`、`roles.planning_review`、`roles.contract`，若满足 `Q3 === "strict_contract_audit"` 或 `Q1 === "security_compliance"`（或 `hub.audit` 且 `Q6 === "deep_review_ok"`），在基础档位上加一档。
  - **降档（-1，保底 `low`）**：对 `hub.coordinator`、`hub.gate`、`hub.exec`、`roles.execution`、`roles.scheduler_agent`，若满足 `Q4 === "quota_saver"`（或 `hub.gate` / `roles.scheduler_agent` 且 `Q3 === "fast_iteration"`），在基础档位上减一档。
- **`interactive_host` / `manual` / `disabled` 默认保护规则**：
  - 默认 `include_all_dispatcher: false` 时，推荐与 `--apply` 仅更新 6 个 `hub_roles.*` 和 `roles.execution`（`headless`），自动标记 `roles.planning_review`、`roles.contract`、`roles.scheduler_agent` 为 `preserved: true`（原因 `preserves_default_non_headless_mode`）保持原样；仅当显式传入 `--include-all-dispatcher` 或勾选桌面端「同时覆盖交互式/默认关闭的调度角色」时，才将其切换为 `headless` 并绑定匹配结果。
- **双端流程**：
  - CLI：`themis config role match [--answers <json|path>] [--scope all|hub|dispatcher] [--include-all-dispatcher] [--apply] [--global] [--repo <path>] [--yes] [--json]`。
  - 桌面端：`RolesPage.tsx` 提供「自动匹配模型」入口打开 `RoleMatcherModal.tsx`，读取 `GET /api/v1/match/questionnaire`，点击「生成推荐预览」调用 `POST /api/v1/match/recommend`，点击「一键应用匹配结果」调用 `POST /api/v1/match/apply`（经 `KernelRunner` 执行事务落盘并回显变更）。

### 3.3 涉及模块

| 所属阶段 | 文件路径 | 核心符号 / 改动职责 |
| --- | --- | --- |
| M2 | `ts/packages/config/package.json` | 导出 `"./matcher"` |
| M2 | `ts/packages/config/src/matcher.ts` | `CAPABILITY_DIMENSIONS`、`MATCH_QUESTIONNAIRE`、`SEEDED_CAPABILITIES`、`ROLE_BASE_WEIGHTS`、`computeAdjustedWeights`、`recommendThinkingForTarget`、`recommendModels`、`applyMatchRecommendationsToConfig` |
| M2 | `ts/packages/config/src/roles-commands.ts` | `roleMatch`、`readAccountReadyMap`、`parseAnswersArg`、`parseScopeArg` |
| M2 | `ts/packages/cli/src/main.ts` | `config role match` 命令选项解析与转发 |
| M3 | `ts/packages/ui/src/{matchroutes,redaction,server}.ts` | `GET /api/v1/match/questionnaire`、`POST /api/v1/match/recommend`、`POST /api/v1/match/apply`、`MATCH_QUESTIONNAIRE_ALLOW`、`MATCH_RECOMMEND_ALLOW` |
| M3 | `desktop/web/src/pages/{RoleMatcherModal,RolesPage}.tsx` & `api.ts` | 8 题问卷评估弹窗、推荐分数预览列表与一键应用流 |

### 3.4 验收标准

1. **规则与权重可复现性**：相同候选池与 `Q1`–`Q8` 输入在任意时刻多次执行 `recommendModels` 返回完全一致的分数（精确到 4 位小数）、平手决胜顺序和 `thinking` 档位，且严格符合 §3.2 公式推导。
2. **默认保护与全量切换**：未启用 `--include-all-dispatcher` 时，执行 `match --apply` 不得改变 `roles.planning_review`（`interactive_host`）、`roles.contract`（`manual`）、`roles.scheduler_agent`（`disabled`）；启用后三者同步转为 `headless`。
3. **跨池偏好与单模型锚定**：切换 `Q7 = "allow_single_model"` / `"prefer_specialized_when_available"` 与 `Q8 = "subscription_only"` / `"api_only"` 时，推荐结果可正确向 `hub.exec` 主力或指定凭据池收敛。
4. **双端完整应用**：CLI `--apply` 与桌面端 `RoleMatcherModal` 均可经由配置事务（`withConfigTransaction`）写入并持久化，且 `config validate` 校验通过。

---

## R4：绑定仓库与模型配置顺序自由化

### 4.1 现状分析

改造前基线在命令行与桌面端四处强制要求「先有 Git 仓库且已安装 `.agent/`」，导致用户无法先登录账号、配置 Profile 与自动匹配模型：
1. **配置中心硬耦合 `discoverRepo()`**：`config/src/{commands,transaction,history,roles-local}.ts` 将 `discoverRepo()` 作为入口前提，事务锁、历史快照与审计默认落盘在 `ctx.repo.agentDir`（`.agent/`），且 `roles-local.ts` 的 `checkLocal` 强制执行 `git ls-files` 与 `git check-ignore`。
2. **`themis ui` 入口强制发现仓库**：`ts/packages/cli/src/main.ts` 的 `cmd === "ui"` 分支无条件调用 `Repo.discover(repoArg).root`，未给全局无仓库模式提供入口。
3. **UI 服务层假设 `repo !== null`**：`ui/src/{main,kernel,events,lockdir,readroutes}.ts` 假设 `repo` 必为有效仓库路径，`.ui.lock` 只能建在 `<repo>/.agent/.ui.lock`，`EventHub` 对 `this.repo` 调用 `fingerprint`，`KernelRunner` 固定拼装 `--repo <repo>`。
4. **桌面壳与首次启动页门控**：`desktop/shell/{main.js,src/shellapi.js,src/service.js}` 拒绝未登记在 `settings.repos` 中的仓库 ID（`"unknown-repo"`），`serviceCommand` / `packagedServiceCommand` 硬编码 `--repo`；`FirstRunView.tsx` 与 `firstRunModel.ts` 只有在四步仓库检查全绿后才允许进入管理台。

### 4.2 改造方案

#### （1）全局配置目录与无仓库回退
- 在 `ts/packages/config/src/global-store.ts` 定义全局配置根目录解析优先级（`resolveGlobalConfigHome`）：
  1. `process.env.THEMIS_CONFIG_HOME`（测试隔离与自定义目录首选）；
  2. `process.env.XDG_CONFIG_HOME ? join(XDG_CONFIG_HOME, "themis") : ...`；
  3. `join(homedir(), ".config", "themis")`。
- 全局目录布局（`globalLayout`）：包含 `dispatch.config.json`、`dispatch.local.json`、`audit/config.jsonl`、`config-history/`、`ui-locks/.ui.lock`、`accounts/index.json`、`vault/`。
- **目标解析器（`resolveConfigTarget`）**：支持显式 `--global`（与 `--repo` 互斥）；当未传 `--repo` 且当前目录不在 Git 仓库中时，自动平滑回退到 `mode: "global"`，返回 `globalRepoLike(configHome)`（`isGlobal: true`）。
- **配置事务与 Git 检查兼容**：`transaction.ts`、`history.ts` 通过 `isGlobalRepo` 将锁、快照与审计路径无缝切换至 `configHome`；`roles-local.ts` 在全局模式下跳过 `git ls-files` / `git check-ignore` 检查，仅校验符号链接并附加非阻塞提示 `GLOBAL_MODE_SKIP_GIT_NOTE`（`"global_mode_skip_git_check"`）。

#### （2）UI Server `--global` 行为与 `"__global__"` 桌面桥接哨兵
- **UI Server（`ts/packages/ui/src/`）**：
  - `main.ts`：`checkArgs` 接受 `global: true` 且 `repo: null`（互斥检查 `--global` 与 `--repo`）。
  - `lockdir.ts`：`acquireUiLock(null, ...)` 在 `<configHome>/ui-locks/.ui.lock` 上拿锁，避免与任何仓库锁冲突。
  - `kernel.ts`：`KernelRunner` 在 `repo === null` 时将子进程 `cwd` 设为 `configHome`，注入 `THEMIS_CONFIG_HOME`，并为非 `--version` 命令附带 `--global` 参数。
  - `events.ts`：`EventHub` 在 `repo === null` 时跳过 `fingerprint`，直接推送空数组快照并靠心跳保活。
  - `readroutes.ts` & `globalroutes.ts`：配置类路由（`config`、`profiles`、`roles`、`runtimes`、`secrets`、`hub/roles`、`meta`）通过 `KernelRunner` 正常读写全局配置；纯仓库路由（`status`、`attempts`、`usage`、`plugins`、`hub/status|letters|metrics|turns|reports`）返回 `ok: true` 的非崩溃空全局态响应；新增 `GET /api/v1/context` 返回 `{ mode: "global" | "repo", repo_root, config_home, bound, global_has_customizations }`。
- **桌面端保留 `ThemisShell` 契约（`desktop/shell` + `desktop/web`）**：
  - 不更改 `ThemisShell` 10 方法签名及 `SHELL_CHANNELS` 9 条 IPC 通道（确保 `shellshape.test.js` 契约锁定不受破坏）；不改变 `FirstRunView` 初始渲染 4 步结构（确保 `shellpages-first-run.test.tsx` 保持全绿）。
  - `FirstRunView.tsx` 底部新增「不绑定仓库，先配置账号与模型」按钮，点击后调用 `shell.startService("__global__")`。
  - `shellapi.js` 识别 `repoId === "__global__"` 哨兵，跳过 `settings.repos` 查找与 `checkRepo` / `onboardRepo`，交由 `service.js`（`serviceCommand` / `packagedServiceCommand`）生成 `["ui", "--global", "--desktop", "--assets", assets, ...]`；`main.js` 设置托盘提示为 `"全局配置模式"`，并在 `isGlobal` 下安全屏蔽 `showItem` 文件夹定位。
  - `App.tsx` 根据 `GET /api/v1/context` 的 `mode === "global"` 渲染顶部全局配置横幅（「全局配置模式（未绑定仓库）」+「绑定仓库并应用当前配置」按钮），并在 `/tasks`、`/hub` 页面展示需要绑定仓库的友好引导卡，同时允许用户无阻进入「角色与模型」「凭据」「CLI 运行时」等页面完成全部配置。

#### （3）全局 -> 仓库无缝绑定生命周期与 `mergeGlobalIntoRepo` 策略
- **Electron 进程切换生命周期（严禁原地改造运行中 `--global` 进程）**：
  - 当用户在全局管理台点击「绑定仓库并应用当前配置」时，`App.tsx` 调用 `window.themisHost.addRepo()`（`desktop/shell/main.js`）。
  - 主进程依次执行：`api.pickRepo()` 选择目录 -> 若未接入则弹窗确认并执行 `onboardRepo`（运行 `themis install|update <target> --merge-global prefer-global`）-> 调用 `switchRepoEntry(id, "__global__")` 持久化 `currentRepo`、优雅关闭 `--global` `themis ui` 进程（释放 `ui-locks/.ui.lock`）-> 重新打开首次启动页并自动以 `--repo <path>` 启动新的仓库态 `themis ui` 进程（获取 `<repo>/.agent/.ui.lock`）。
- **合并模式与 `3e9e1a2a` 兼容性（`global-store.ts` & `cli/src/install.ts`）**：
  - `mergeGlobalIntoRepo(repoRoot, mode, configHome)` 支持三种合并策略：
    - `auto`（默认）：保留仓库基线已有字段，补充全局新增 `runtimes`/`profiles`/`presets`，并将全局已自定义的 `roles`、`hub_roles` 及其引用的 Profile/Runtime 一并带入仓库。
    - `prefer-global`：全局配置的条目与 `active_preset` 覆盖仓库模板默认条目（`dispatch.local.json` 中指向仓库内置 `scripts/quizs.exe` 的 `quizs` 运行时保留安全优先）。
    - `prefer-repo`：仅当仓库缺少对应键或条目时才从全局补充，不覆盖仓库既有条目。
  - `themis install <target> [--merge-global auto|prefer-global|prefer-repo] [--sync-global]` 与 `themis update ...` 集成上述合并；**当全局配置目录为空或不存在时，`hasGlobalCustomizations` 为 `false`，`themis install` 输出与 `3e9e1a2a` 基线逐字节完全一致**。

### 4.3 涉及模块

| 所属阶段 | 文件路径 | 核心符号 / 改动职责 |
| --- | --- | --- |
| M2 | `ts/packages/config/src/global-store.ts` & `package.json` | `resolveGlobalConfigHome`、`globalLayout`、`globalRepoLike`、`isGlobalRepo`、`resolveConfigTarget`、`hasGlobalCustomizations`、`mergeGlobalConfigObjects`、`mergeGlobalIntoRepo` |
| M2 | `ts/packages/config/src/{commands,transaction,history,validate,roles-local,roles-probe}.ts` | `resolveTargetForCommand`、`effectiveRepo`、`auditPath`、全局跳过 Git 检查及 `globalMode` 就绪分支 |
| M2 | `ts/packages/cli/src/{main,install}.ts` | `themis ui --global`、`themis config --global`、`themis install|update --merge-global|--sync-global` |
| M3 | `ts/packages/ui/src/{main,server,kernel,lockdir,events,readroutes,globalroutes,redaction}.ts` | `--global` 服务启动、`ui-locks/.ui.lock`、`KernelRunner` 全局参数、`EventHub` 空心跳、`GET /api/v1/context` |
| M3 | `desktop/shell/{main.js,src/shellapi.js,src/service.js,src/detect.js}` | `"__global__"` 哨兵、托盘/Reveal 保护、`--global` 启动命令行、`addRepo -> install --merge-global prefer-global -> switchRepoEntry` 切换编排 |
| M3 | `desktop/web/src/{App.tsx,api.ts,shellpages/FirstRunView.tsx,shellpages/firstRunModel.ts}` | 「不绑定仓库，先配置账号与模型」入口、全局模式横幅、`/tasks`/`/hub` 引导门控、「绑定仓库并应用当前配置」触发器 |

### 4.4 验收标准

1. **顺序 A（先绑仓库再配模型）完全保持基线**：无全局配置时执行 `themis install <repo>` 生成的 `.agent/dispatch.config.json` 与 `3e9e1a2a` 基线完全一致；后续通过 CLI 或桌面端配置账号、Profile 与角色匹配正常生效。
2. **顺序 B（先配账号与模型、后绑仓库）双端贯通**：在无 Git 仓库目录下（或 `THEMIS_CONFIG_HOME` 隔离目录中），`themis auth login`、`themis config profile add`、`themis config role match --apply`、`themis config role apply-all` 及 `themis ui --global` 均可正常读写全局配置；随后对新仓库执行 `themis install <repo> --merge-global prefer-global`（或在桌面端触发 `addRepo`），全局配置的 Profile、`roles`、`hub_roles` 与 `active_preset` 完整合并入 `<repo>/.agent/dispatch.config.json`，不丢失任何配置项。
3. **进程锁与窗口切换干净**：桌面端从 `"__global__"` 切换至绑定仓库时，旧 `--global` 服务进程正常退出并释放 `ui-locks/.ui.lock`，新仓库服务成功接管并持有 `<repo>/.agent/.ui.lock`。
4. **已有契约锁测试零退化**：`ThemisShell` 接口、`SHELL_CHANNELS`、`FirstRunView` 四步首屏、`TABS` 10 栏及 `READ_ROUTE_ARGV` / `OPEN_WRITE_COMMAND_PATHS` 锁定契约全部保持完好。

---

## 双端操作指引与验证基准说明

### 5.1 双端关键操作路径汇总

| 操作场景 | CLI（`themis` / `quizs`）路径 | 桌面端（Electron + React）路径 |
| --- | --- | --- |
| **订阅账号登录与管理（R1）** | `themis auth providers`<br>`themis auth login --provider claude-sub --account work --mode pkce`<br>`themis auth login --provider codex-sub --account c1 --mode token --token <tok>`<br>`themis auth list \| usage \| refresh \| logout` | 顶部栏进入 **凭据**（`SecretsPage`）→ 下方 **订阅账号（OAuth / Setup Token）** 卡片 → 点击「添加 / 登录账号」→ 选择 `claude-sub` / `codex-sub` 及 PKCE 或 Setup Token 方式登录；支持「刷新令牌」「查询用量」「注销」 |
| **Profile 绑定订阅账号与多岗复用（R1 + R2）** | `themis config profile add my-claude --runtime quizs --model claude-sub/claude-sonnet-4 --account work --thinking high`<br>`themis config role apply-all --profile my-claude [--include-all-dispatcher]` | **角色与模型**（`RolesPage`）→「新建 profile」/「编辑」（`ProfileForm` 选择「订阅账号（可选）」）→ 点击「一键全部复用」选择目标 Profile 并确认应用 |
| **角色职责自动匹配（R3）** | `themis config role match --answers '{"project_focus":"security_compliance","pool_filter":"subscription_only"}' --apply` | **角色与模型**（`RolesPage`）→ 点击「自动匹配模型」（`RoleMatcherModal`）→ 完成 `Q1`–`Q8` 8 题问卷与范围选择 →「生成推荐预览」核对分数与 `thinking` →「一键应用匹配结果」 |
| **无仓库先配置、后绑定仓库（R4）** | 直接运行 `themis auth ...` / `themis config ... --global` / `themis ui --global --desktop --assets ...`；随后运行 `themis install <repo> --merge-global prefer-global`（或 `--sync-global`） | 首次启动页（`FirstRunView`）点击「不绑定仓库，先配置账号与模型」进入全局模式完成账号与模型配置 → 点击全局横幅或引导页「绑定仓库并应用当前配置」→ 选择目录一键接入并自动切换至仓库服务窗口 |

### 5.2 生产验证基准命令范围

后续集成与回归验证需在工作区执行以下规范命令（禁止弱化契约锁测试）：

| 验证范围 | 规范命令 | 覆盖重点 |
| --- | --- | --- |
| TS Monorepo 类型检查 | `cd ts && bun run typecheck` | `typescript@6.0.3` 全工作区严格模式与 `exactOptionalPropertyTypes` 校验 |
| TS 单元测试与 R1–R4 套件 | `cd ts && bun run test`（`bun test --max-concurrency 4`） | 全量已有测试 + `quizs-auth`、`config`、`hub`、`ui`、`cli` 等包新增验收回归 |
| 桌面端 Web 校验与构建 | `cd desktop/web && npm run typecheck && npm test && npm run build` | `tsc --noEmit`、Vitest 套件（含 `shellpages-first-run.test.tsx`、`shell-tabbar.test.tsx` 及 R1–R4 桌面交互）与生产产物构建 |
| 桌面端 Shell 契约与进程测试 | `cd desktop/shell && npm test` | `shellshape.test.js`、`service.test.js`、`packagedservice.test.js` 等 Node 内置测试 |
| 单二进制与资源嵌入构建 | `bun ts/tools/embed-assets.mjs && bun ts/tools/build-executables.mjs` | 重新嵌入前端产物并编出 `dist/themis.exe` 与 `dist/quizs.exe` |

## 六、IT-01～IT-09 后续收口与架构裁决记录（2026-12-14）

在 R0–R4 源码落地后，针对全模块缺口复盘（见 `docs/themis-tally-功能缺口与迭代规划分析.md`）集中完成了 **IT-01～IT-09** 收口修复与两项关键架构裁决：

1. **IT-01（R1–R4 变异覆盖与源码卫生）**：
   - 新增 5 份高信号变异清单（总计 54 条非纯插入变异），均以 `bun test` 为执行命令并全部通过 `mutation-specs.test.ts`、`source-hygiene.test.ts` 与实跑 `themis mutate --tree ..` 击杀验证（**54/54 全部抓住，0 逃逸，0 跳过，0 出错**）：
     - `ts/mutations/r1-oauth-subscription.ts.json`（13 条，13/13 击杀）：覆盖 Tier-1 守卫、风险等级与回调、PKCE `S256`（含 RFC 7636 向量）/state/`code_verifier` 校验、Vault 符号链接拦截、账号过期状态、`fetchWithBackoff` 重试与 `Retry-After`、HTTP `529` `RATE_LIMIT` 归类及 `SUBSCRIPTION_RETRYABLE_STATUSES`；
     - `ts/mutations/r2-single-model-reuse.ts.json`（10 条，10/10 击杀）：覆盖每岗 `thinking` 覆盖与透传、`account` 透传、非阻塞 `hubWarnings`、`roleApplyAll` 保留岗级 `thinking` 及 `--include-all-dispatcher` 保护；
     - `ts/mutations/r3-matcher.ts.json`（12 条，12/12 击杀）：覆盖 `Q1`/`Q2` 权重增量与非负截断、`+1.50` 池加成、`+0.35` 复用加成、3 级平手决胜、`isTargetCompatible` 严格适配器校验、思考档位能力夹紧及默认非无头角色保护；
     - `ts/mutations/r4-global-store.ts.json`（10 条，10/10 击杀）：覆盖 `--global`/`--repo` 互斥、非 Git 目录自动回退全局、`THEMIS_CONFIG_HOME` 优先级、`hasGlobalCustomizations` 与 `mergeGlobalConfigObjects` / `mergeGlobalIntoRepo` 三种合并模式（`auto` / `prefer-global` / `prefer-repo`）；
     - `ts/mutations/r1-r4-ui-routes.ts.json`（9 条，9/9 击杀）：覆盖 `globalroutes.ts` `/api/v1/context` 全局/仓库模式判定、`accountroutes.ts` 两阶段 PKCE 会话表上限与终态拒收及 `bind-profile` 双步确认、`matchroutes.ts` 问卷与 `match/apply` / `roles/apply-all` 双步确认。
2. **IT-02（桌面端真实 PKCE 与写确认闭环）**：补齐 `accountroutes.ts` 异步 PKCE 授权 URL 返回 + `openExternal` 浏览器唤起与回调码兜底；将 `bind-profile`、`match/apply`、`roles/apply-all` 统一纳入双步预览确认与 `--expect-state`；支持从已绑定仓库切回 `"__global__"` 全局模式并清理 `redaction.ts` 中已下线的 `"pi"` 枚举残余。
3. **IT-03 & IT-04（单写事务与跨平台隔离基础）**：消除绕过 `BrokerKernel` 的裸 SQL `UPDATE tasks`，统一经控制库状态机事务更新状态；补齐 `native/linux/` 与 `native/macos/` 隔离封装及 POSIX 进程存活核验基础。
4. **IT-05 & IT-06（Broker v2 `fs_search` 与 Hub 提效）**：将 `worktree-fs` 原生 `grep` 正式接线暴露为第 8 个受控工具 `fs_search` 并对齐 `HUB_TURN_LIMITS` 与 `ROSTER`；引入 `L1`/`L2` 复杂度分层、连续返工 Clean Reboot、`--after` 跨任务上下文注入与 JEV `off | advisory | gating` 三档模式。
5. **IT-07 & Decision A2（Matcher 能力闭环、命名统一与 OAuth 合规修订）**：`matcher.ts` 接入 `supportedThinkingForCandidate` 思考档位夹紧、`isTargetCompatible` 严格过滤与 `gpt-4o`/`qwen3-coder-plus` 种子；`account-registry.ts` 与 `registry.ts` 实现 `deepseek` ↔ `deepseek-api` 等双向别名映射；`roles-probe.ts` 补齐全局与订阅模式下的 `model_listed` / `thinking_supported` 校验；依据 **Decision A2** 修订 `docs/quizs-cli-设计文档.md` §7 与 `docs/quizs-cli-TT需求规格.md` §4，正式采纳直连订阅 OAuth 路线并强制显式风险提示（`SUBSCRIPTION_OAUTH_RISK_WARNING`）、零外部凭据采集及 `429`/`529`/`5xx` 有界指数退避（遵从 `Retry-After`）。
6. **IT-08 & IT-09 & Decision A3（工作台能力、文档同步、命名清理与归档边界）**：桌面端开放 `hub task new`、`hub run`、带二次确认的正式 `integrate` 与 `config decisions`；全面消除 `README.md`、`CHANGELOG.md`、`desktop/{installer,shell,web}/README.md`、`docs/themis-tally-3.0-模型配置.md` 文档漂移；现代化 `.claude/settings.example.json`（保留 `Bash(themis ui*)` 禁止规则）与 `.codex/config.example.toml`；在 `ts/vitest.config.ts` 补充空壳保留说明注释并明确 `bun test` 为唯一运行器；依据 **Decision A3** 在文档中明确 102 份冻结 Python 门禁基准测试（不删除）、`quizs-shadow`、7 个 `offline-reference` 插件及 3 份 `REFERENCE_ONLY` 工作流的归档边界。

### 6.1 全波次合流与独立对抗审查终验记录（2026-12-14 实测）

| 门禁项目 | 实测命令 | 实测结果 |
| --- | --- | --- |
| TS 类型检查 | `cd ts && bun x tsc -p tsconfig.json --noEmit` | **0 错误**（退出码 0） |
| 资产嵌包与构建标识幂等性 | 连续两次 `bun tools/embed-assets.mjs && bun tools/build-identity.mjs` | **100% 幂等**（`embedded-assets.ts` 摘要 `e37419975d1c...`，`BUILD_ID` = `e2c8fbd3e854...`） |
| TS 工作区全量测试 + 审查修复复测 | `bun test --max-concurrency 4 --timeout 20000` + 审查修复批 13 文件 + 真机 E2E & 切流集成 | 全量 192 文件实跑通过（仅 8 条 Windows/B-03 环境 skip），审查修复批 **101/101 通过（13,220 断言）**，真机 `stepfun/step-5` E2E + 独立单文件切流集成 **6/6 通过（808 断言）** |
| R1–R4 变异集实杀验证 | `themis mutate --tree .. --spec ../ts/mutations/r*.ts.json`（5 份清单） | **54/54（100%）全部抓住**，0 逃逸 / 0 跳过 / 0 出错 |
| 桌面端 Shell 契约与进程测试 | `cd desktop/shell && npm test` | **375/375 通过**（0 失败，所有冻结 IPC/preload 契约保持不变） |
| 桌面端 Web 契约、类型、测试与构建 | `cd desktop/web && npm run check:contract && npm run typecheck && npm test && npm run build` | 契约无违规，`tsc` 0 错误，**209 文件 / 2,148 条测试全绿**，`vite build` 成功 |
| 原生工具、单文件可执行程序与安装包 | `build-native.mjs` + `build-executables.mjs` + `desktop/installer` `npm test && npm run build && npm run verify` | installer 单测 **17/17 通过**，`OK: dist\Themis Tally Setup 1.0.0.exe`，`OK: verify`，5/5 服务二进制 SHA-256 逐字节一致（`themis.exe` `40A62DD1...`、`quizs.exe` `DE01E0E8...`、`broker-pipe.exe` `2A69D309...`、`worktree-fs.exe` `F3326A12...`、`worktree-runner.exe` `B081A0E9...`）；剥离 `PATH` 单文件隔离冒烟与打包态 `--repo` / `--global` UI 引导握手全部通过 |
| 独立对抗性审查闭环 | 只读独立审查覆盖 R0–R4、A2/A3、IT-01～IT-09 | 核销 1 项 P0（`seatbelt-worktree.sb` SBPL last-match-wins 规则顺序）、4 项 P1（`SecretGuard` 遍历 `Map`/`Set`、`parseCodexResponsesSse` INV-09 截断屏障、旧 `/accounts/login` 与 `refresh`/`usage` 锁外 I/O、`smoke.ts` POSIX `.exe` 门控）及全部 P2 项，并补齐回归测试 |
