# quizs CLI：TT 需求规格

> 文档编号：QUIZS-REQ-001 · 版本：0.1 · 日期：2026-10-22
> 这份文档从 TT 的角度回答一个问题：TT 内核要 quizs 提供什么。详细设计见 [quizs-cli-设计文档.md](quizs-cli-设计文档.md)（QUIZS-DESIGN-001，下称“设计文档”）。两者冲突时，以本文的需求为准，再去修订设计文档。上位规范是 [设计文档_修订完整版.md](../设计文档_修订完整版.md)。
> 状态：用户 2026-10-22 决定，quizs 等 TT 整体实现（TS 迁移完成）之后再推进。本文供那时开工使用，也供这段时间收集资料时对照。
> 代码位置都钉在 `themis-3.0` 分支的 `3d83854`。

## 0. 目标与范围

**目标**：quizs 是 TT 的工人运行时，替代现在的 pi，以及过渡期的 `claude -p`。它让 TT 内核能**可控、可审计**地驱动各家模型，完成一个回合的工作。

**本文管的**：TT 内核对工人运行时的全部需求，包括功能、接口、架构和注意事项。

**本文不管的**：对外的本机网关、订阅接入、交互终端。它们在设计文档第 7、8、13 章，排在 TT 需求之后再做。

## 1. TT 现在怎么用工人

quizs 要接得上现状，再逐步替换。

### 1.1 岗位名册（`kit_hub.py:117-160`，第 67 轮）

| 岗位 | 载体 | 模型 | 思考 | 工具 | 时限 | 工作目录 |
| --- | --- | --- | --- | --- | --- | --- |
| 协调人 | pi | minimax/MiniMax-M3.1-Flash | high | read、grep、find、ls | 1200 秒 | base |
| 规划端 | claude | claude-opus-5-5 | max（effort） | Read、Grep、Glob、Bash（只放行 `npm view`） | 2400 秒 | base |
| 合同端 | pi | minimax/MiniMax-M3.1-Flash | high | read、grep、find、ls | 2400 秒 | base |
| 门禁端 | pi | cc-switch-step-fun/step-5-preview | high | read、grep、find、ls、edit、write、bash | 2400 秒 | stage |
| 审核端 | pi | cc-switch-qianwenai-token-plan/qwen3.8-max | high | read、grep、find、ls | 2400 秒 | stage |
| 执行端 | 调度器 | cc-switch-step-fun/step-5-preview | high | 由调度器派给执行器 | 合同定 | attempt worktree |

### 1.2 启动方式

- **pi**（`kit_hub.py:1603` 起）：
  - 模型与档位：`--provider --model --thinking`；
  - 输出：`--mode json`；
  - 关掉隐式加载：`--no-approve --no-extensions --no-skills --no-prompt-templates --no-themes`，以及 `--no-context-files`；
  - 工具白名单：`--tools`；
  - 角色说明：`--append-system-prompt <角色文件>`；
  - 会话：`--session-dir`、`--session-id`；
  - 输入：长输入写进文件，用 `@prompt.md` 附上，命令行只放一句话。
- **claude**（`kit_hub.py:1582` 起）：
  - 基本参数：`-p --model --effort --output-format stream-json`；
  - 收窄配置来源：`--setting-sources project`、`--strict-mcp-config`、`--disable-slash-commands`；
  - 工具白名单：`--tools`；
  - 主工作区只读：`--add-dir <主工作区>`，配合 `--disallowedTools` 的写入拒绝规则；
  - 无人应答权限提示：`--permission-prompts none`；
  - 会话：同一阶段内第一回合用 `--session-id`，之后用 `--resume`。

### 1.3 交付、审计与环境

- **交付**：工人在最后一条消息末尾交一个 ```json 代码块，内核用 `extract_json_block` 解析（`:1175`）。第 18、25、59 轮给它加过几条宽容规则，退路只看最后一块。
- **审计**：内核读自己截下的 `stream.jsonl`。
  - 只按 `\n` 切行（第 56 轮，`:1247`），读不出来的行按越界处理（`:1276`）。
  - `audit_claude_stream`（`:1299`）与 `audit_pi_stream`（`:1489`）核对这几样：工具是否在白名单里、bash 有没有越界、实际模型、档位、用量、是否正常结束。
- **环境**：`worker_env`（`:379`）去掉决策 API 的 key 与宿主会话变量。
- **限流识别**：靠正则猜（`THROTTLE_RE`，`:253`）。

**现状的缺口**（这些就是要 quizs 补的）：
- 装载了哪些工具、记忆、MCP，pi 不回报；
- 档位被静默降级；
- 费用不回报；
- 限流只能靠猜；
- 工具调用只有事后审计，没有事前授权。

## 2. 需求清单

级别：**必须**是开工即要满足的；**应**是第一版可以有记录地推迟的。

### 2.1 回合执行与交付

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-01 | 必须 | **无头单回合**：输入包括提示文件、角色系统提示的附加文件、会话目录与会话 ID（新建或续接）、工作目录、只读根目录。退出码按第 3.3 节分类。 |
| TQ-02 | 必须 | **事件流**：stdout 每行一个 JSON 对象，严格用 LF 分行，Schema 带版本、放进 `@themis/contracts`。<br>字符串里的 U+2028、U+2029、U+0085 一律在写出时转义成 `\uXXXX`：JS 的 `JSON.stringify` 不转义它们，读的一侧用 `splitlines` 就会把一行拆坏（第 56 轮的审计漏洞）。<br>stderr 只放给人看的日志。 |
| TQ-03 | 必须 | **交付块原样**：quizs 不解析 TT 的 JSON 交付块，只保证 `result` 事件里的最后文本原样不变。v2 的 worker 模式改为终结交割 `mail_send`（TQ-40）。 |
| TQ-04 | 必须 | **init 事件**：列出实际给模型的工具清单及其摘要，以及 MCP 服务器、规则与记忆文件（没有就明确写空，有就带摘要）。还要列出请求的模型与档位、注册表版本、该 provider 的 `policy_status`。 |

### 2.2 模型、档位与提供方

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-10 | 必须 | **档位三值、不静默降级**：记 `requested`、`mapped`、`effective` 三个值，外加 `verification_status`。<br>能力不足时按策略二选一：启动前报错，或者显式封顶并在 init 与 result 里写明。<br>教训：pi 把 GLM-5.3 的 max、MiniMax-M3 的 max、qwen3.8-max 的 xhigh 与 max 都静默压成了 high；而 dsf 的 output 只有 2 个 token，根本看不出 DeepSeek 实际有没有思考。 |
| TQ-11 | 必须 | **核对实际模型**：每个响应都核对上游回报的模型 ID，与请求不符就报错并记录。StepFun Step Plan 的条款写明，达到限额时“可能切换至其他模型”；MiniMax 的 M2.7 请求也已被平台转给 M3.1-Flash。 |
| TQ-12 | 必须 | **能力注册表**：每个“provider 加模型”登记以下各项：<br>- 端点：baseUrl、传输方式、协议；<br>- 能力：上下文、输出上限、档位映射、是否接受图片；<br>- 缓存语义与用量字段映射；<br>- 价格与计费方式（套餐还是按量）；<br>- `policy_status`，含“用户已明确接受风险”的标记，以及原话的出处；<br>- 并发上限与 `verified_at`。 |
| TQ-13 | 必须 | **拒绝明文中转**：连非本机地址必须用 HTTPS，配置里出现 `http://` 加非回环地址就拒绝启动并说明原因。教训：`cc-switch-zhipu-glm` 原来是 `http://103.236.76.197:11223` 的第三方中转，合同端、审核端的提示词和 key 一直明文发给第三方。 |

### 2.3 工具与权限

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-20 | 必须 | **工具面精确**：只给内核清单里的工具，没给的工具不出现在请求里。只读岗位只有 read、grep、find、ls。 |
| TQ-21 | 必须 | **事前授权**：bash 命令执行前按规则判定，包括允许、拒绝、越界路径、碰主工作区等情况。被拒的调用不执行，返回带错误标记的结果，并记入事件。内核的事后审计只作第二道防线。 |
| TQ-22 | 必须 | **参数先校验**：工具参数先按 JSON Schema 校验再执行，不合就拒绝，并记一次“提供方工具调用格式错误”，不悄悄修正。教训：有用户报告 MiniMax 会把数组参数包进一个虚构的 `item` 键，还会把数字写成字符串。 |
| TQ-23 | 必须 | **执行顺序**：同一响应里的多个调用，只要涉及写或 bash，就按模型给出的顺序串行；只有纯读可以并行。结果按调用 ID 对回去。教训：M3.1-Flash 把 write 和 read 并行发出，read 先执行、报 ENOENT；也有报告说 MiniMax 的并行结果对错了号。 |
| TQ-24 | 必须 | **写入范围**：写只在工作目录内，主工作区只读，对应 claude 的 `--add-dir` 加写入拒绝规则。 |
| TQ-25 | 应 | **输出预算**：单个工具输出按上位规范 §10.7 截断，大输出存进对象库，只回摘要与引用。 |

### 2.4 上下文与会话

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-30 | 必须 | **显式上下文**：不隐式加载项目规则、记忆、MCP、技能、扩展、模板、主题，对应 pi 的 `--no-context-files` 与 RESOURCE_FLAGS。要装的由内核显式给出，并记下摘要。 |
| TQ-31 | 必须 | **会话**：按 ID 新建或续接，会话存在内核指定的目录里。续接时前缀逐字节相同；返工开新会话，但稳定层（L0—L2）与旧会话相同，见设计文档第 3.2、9.6 节。 |
| TQ-32 | 应 | **压缩**：只追加，只在回合边界做，并记入缓存账本。 |

### 2.5 用量、缓存、费用

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-33 | 必须 | **统一用量**：字段统一，包含缓存读与写；拿不到的记“未知”，不记 0。费用要带来源。每回合只给本回合的增量，不给会话累计。教训：claude 的 `total_cost_usd` 是累计值，第 16 轮按回合相加，把 82 美元算成了 125 美元。 |
| TQ-34 | 应 | **缓存工程**：前缀字节稳定、断点与 TTL 策略、账号粘性、缓存账本（设计文档第 9 章），并给 TT 提供查询“缓存温度”的接口。 |

### 2.6 限流、额度、并发、期限

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-35 | 必须 | **错误分类结构化**：result 里给出错误类，内核不用再拿正则去猜。错误类包括：<br>- 限流（带解除时刻，内核据此判 `QUOTA_HELD`）；<br>- 额度用尽、认证失败；<br>- 上游 5xx、超时；<br>- 格式错误、拒绝回答。 |
| TQ-36 | 必须 | **并发上限**：每个 provider 或套餐都有并发上限，例如阿里 Token Plan 个人版标准档写明 3—4 个 Agent。超出时排队，并发出排队事件，不让请求无声卡住。教训：qwen3.8-max 第一次测评，连续 3 题卡满 300 秒、一个字没回；单独重跑十几秒就好了。 |
| TQ-37 | 必须 | **期限与取消**：<br>- 内核给出 deadline，quizs 在到期前留出最后一次交付的时间，到期即停；<br>- 定期发心跳事件；<br>- 收到取消信号就中止当前工具；<br>- bash 子进程放进带 KILL_ON_JOB_CLOSE 的 Job，超时连整棵进程树一起结束。 |

### 2.7 安全与凭据

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-38 | 必须 | **凭据只按名字从系统凭据库取**：<br>- 不进配置文件、日志、事件流、会话记录；<br>- 不读别的应用的凭据；<br>- 录入只走本机一次性网页或终端的隐藏输入。<br>教训：用户把 API key 直接贴进了对话。 |
| TQ-39 | 必须 | **子进程环境**：<br>- 环境从白名单构造；<br>- 去掉 NODE_OPTIONS、NODE_PATH、BUN_OPTIONS、BUN_INSPECT* 这类运行时注入变量；<br>- Bun 运行时带 `--no-env-file` 与显式的 `--config`。<br>教训：Bun 默认会从当前目录加载 `.env`，以及 `bunfig.toml` 里的 preload 脚本，第 64 轮实测确认。 |

### 2.8 将来：v2 worker 模式

| 编号 | 级别 | 需求 |
| --- | --- | --- |
| TQ-40 | 应（等 TT 内核实现上位规范第 8 章） | 经继承的句柄兑换一次性票据，拿到启动 manifest；七个工具全部经内核 broker 裁决；用终结交割 `mail_send` 结束回合；心跳与期限由内核的单调时钟控制（上位规范第 8—10 章）。 |

## 3. 接口约定

### 3.1 命令行（过渡期，替代 pi）

```text
quizs worker turn
  --provider <id> --model <id> --thinking <off|low|medium|high|xhigh|max> [--on-unsupported reject|cap]
  --tools <清单> [--bash-policy <规则文件>]
  --system-append <角色说明文件>
  --session-dir <目录> --session-id <ID> [--resume]
  --cwd <工作目录> --readonly-root <主工作区>
  --deadline <Unix 毫秒>
  --prompt @<提示文件>
```

参数名尽量对齐 pi 与 claude 现有的写法，`kit_hub.py` 换载体时只需改一处。

### 3.2 事件（JSONL，字段节选）

| 事件 | 关键字段 |
| --- | --- |
| `init` | schema_version、quizs 版本、注册表版本、provider、model、thinking 三值、tools（名字加摘要）、mcp（列表，缺省为空）、context_files（列表，缺省为空）、policy_status |
| `message_start`、`message_delta`、`message_end` | role、文本与思考的增量、usage（本次请求） |
| `tool_call`、`tool_result` | call_id、name、args 摘要、是否获准及原因、结果摘要或对象引用、耗时 |
| `retry`、`queued` | 原因、等待毫秒、第几次 |
| `heartbeat` | 已用时间、剩余时间 |
| `result` | stop_reason、final_text、usage（本回合合计，含缓存读写）、cost 与来源、thinking 三值、实际模型、error_class |

### 3.3 退出码

| 码 | 含义 |
| --- | --- |
| 0 | 回合正常结束（交付块在 final_text 里） |
| 2 | 用法错误 |
| 3 | 额度扣留：带解除时刻，内核判 `QUOTA_HELD` |
| 4 | 上游错误：认证失败、5xx、拒绝回答，具体看 error_class |
| 5 | 到期或被取消 |
| 6 | 策略违规：模型试图调用禁止的工具或命令，且已被拒绝 |
| 7 | quizs 内部错误 |

## 4. 架构

```text
quizs CLI（worker turn、之后的 worker run、auth、registry、cache）
  └ Agent 核心：主循环、上下文装配（五层前缀）、会话、压缩
      ├ 工具层：工具注册表、事前授权（bash 规则）、参数校验、执行顺序、输出预算
      ├ Provider 层：统一消息模型、协议适配器、能力注册表、档位映射、模型核对
      │    适配器：anthropic（官方 SDK）、openai-responses/chat、anthropic-compatible、openai-compatible、
      │            claude-code（驱动官方 claude 程序，见设计文档第 7.2 节）、
      │            subscription-routes（直连订阅 OAuth 路由：`claude-sub` / `codex-sub`，见下方 2026-12-14 修订）
      ├ 缓存层：前缀与断点、TTL、账号粘性、缓存账本
      ├ 凭据：系统凭据库（Windows 凭据管理器经 bun:ffi）与非 Windows 0o600 文件保险库
      └ 存储：SQLite（3.51.3 及以上，启动时读回版本）、内容寻址对象
```

> **2026-12-14 架构修订说明（Decision A2，修订 §4 Provider 路线）**：正式采纳 **直连订阅 OAuth**（Tier 1：`claude-sub`、`codex-sub`，实现于 `@themis/quizs-auth` 与 `@themis/quizs-providers/subscription-routes`）作为 `quizs` 的受支持路线，与官方 API Key 路线并行。该路线必须严格满足三条约束：① **显式用户风险披露**（`riskTier: "subscription_oauth_unofficial"` + `SUBSCRIPTION_OAUTH_RISK_WARNING`，登录前强制触发 `onRiskWarning`）；② **零外部凭据采集**（禁止扫描或复用其他客户端的 `~/.claude` / `~/.codex` 凭据文件，仅支持显式 PKCE 环回授权或手动导入 Setup Token，密钥隔离存储于 `quizs:account:<id>` 命名空间且拒绝符号链接）；③ **有界 `429`/`529`/`5xx` 指数退避**（OAuth 与订阅推理请求均默认最多 3 次重试、优先遵从 `Retry-After`、封顶 15s、`HTTP 529` 归类为 `RATE_LIMIT` 并支持 `AbortSignal` 即时取消）。详见 [quizs-cli-设计文档.md](quizs-cli-设计文档.md) §7 修订说明。

- **工作区**：放在 TT 的 `ts/` 工作区里，包名 `@quizs/core`、`@quizs/tools`、`@quizs/providers`、`@quizs/cache`、`@quizs/auth`、`@quizs/cli`。
- **共用 TT 的基础包**：
  - `@themis/base`：已有 pyjson、secrets、locks、publish、jsonl、clock、native，以后补 jcs、sqlite、objects；
  - `@themis/contracts`：Schema 放这里，quizs 的事件 Schema 也放这里。
- **运行时**：Bun 1.4.2，与 TT 同一个固定版本；发布物用 `bun build --compile` 打成单文件；Node 24 作后备。
- **接入 TT 分两段**：
  1. 过渡期：`kit_hub.py` 加一个 quizs 载体，交付照旧是 JSON 块。先替只读岗位（协调人、合同端、审核端），再替门禁端，执行端排在执行域满足 STRICT 之后（设计文档第 10.3 节）。
  2. TT 内核做完上位规范第 8 章与迁移第 ⑤ 步之后，切到 worker 模式（TQ-40）。
- **禁区**：quizs 的包不在 TT 内核的 TS 禁区名单里（第 69 轮），可以由执行器按合同的 Scope 开发；改动 `@themis/base` 仍属内核改动。

## 5. 注意事项：已经踩过的坑

| # | 问题 | 现象与出处 | quizs 的应对 |
| --- | --- | --- | --- |
| 1 | 档位静默降级 | pi 把要求的 max、xhigh 压成 high，不提示（第 36、65、67 轮实测） | TQ-10 |
| 2 | 提供方地址不明，明文中转 | cc-switch-zhipu-glm 实为第三方明文 HTTP 中转（2026-10-22 发现） | TQ-12、TQ-13；注册表登记真实端点，不凭名字推断 |
| 3 | 套餐条款 | 阿里 Token Plan 与 Coding Plan 明文禁止自动化调用（用户已明确接受 qwen3.8-max 的风险）；MiniMax M Plan 定位个人交互式；StepFun Step Plan 定位非生产，超限可能被切换模型；Claude 订阅不许经第三方工具转用（`cpa`）；Google 禁止复用 Gemini 订阅的 OAuth | 注册表的 `policy_status` 与“用户已接受风险”的记录；启动时在 init 里标出 |
| 4 | 工具调用格式异常 | MiniMax 的数组参数被包装、数字变成字符串、并行结果对错号（用户报告） | TQ-22、TQ-23 |
| 5 | 并行写读次序 | M3.1-Flash 并行发出 write 和 read，read 先执行报 ENOENT（第 65 轮 smoke） | TQ-23 |
| 6 | 套餐并发限额 | Token Plan 标准档 3—4 个 Agent；qwen 首次测评连续卡满 300 秒 | TQ-36 |
| 7 | JSONL 断行 | U+2028、U+2029、U+0085 让 `splitlines` 把一行拆成两段，工具调用从审计里消失（第 56 轮） | TQ-02 写出时转义；读的一侧只按 `\n` 切 |
| 8 | Bun 的隐式加载 | 当前目录的 `.env` 与 `bunfig.toml` 的 preload 会被加载（第 64 轮实测） | TQ-39 |
| 9 | Windows 上起不了 `.cmd` | Node 自 18.20.2、20.12.2 起不经 shell 就不能起 .cmd、.bat（CVE-2024-27980），Python 却起得了 | 把垫片解析成“node 加脚本”，不改用 shell:true |
| 10 | 码点与 UTF-16 | 切片、长度、报错位置按 UTF-16 算会与 Python 的结果不一致，还会切出孤立代理项（TS 迁移第 ① 步） | 用 `@themis/base` 的 pyre、pyjson 工具 |
| 11 | 换行与哈希 | 在 Windows 上用文本模式写文件，`\n` 被写成 `\r\n`，再比哈希就全错（规划端的测评脚本吃过这个亏） | 需要按字节比的文件用二进制写 |
| 12 | 费用累计 | claude 回报的是会话累计费用（第 16 轮） | TQ-33 |
| 13 | key 进了对话 | 用户直接把 key 贴进聊天 | TQ-38；`quizs auth` 只走本机网页或终端隐藏输入 |
| 14 | 模型下线或被改路由 | MiniMax-M2.7 已转到 M3.1-Flash，11 月 18 日下线 | TQ-11；注册表的 `verified_at` 过期就提醒 |
| 15 | 缓存语义各家不同 | DeepSeek 忽略 `cache_control`；Kimi 的 TTL 在首次写入时锁定；阿里的显式缓存标记只认消息里的 | 设计文档第 9.4 节的逐家策略 |
| 16 | 选模型靠猜 | 2026-10-22 用 7 道自动判分题测出了各模型的差距，例如写测试抓变异：step-5 与 qwen3.8-max 满分，MiniMax 多半写坏 | 把这 7 道题做成 quizs 的 provider 回归测试，新模型上岗前先跑 |

## 6. 验收（开工时）

- **契约测试**：每条需求一条，正反两面都要有。
- **对照**：同一片真实切片，pi 与 quizs 各跑一遍，比较交付质量、回合数、耗时、缓存命中、费用（设计文档第 10.3 节）。
- **故障注入**：会话写到一半被杀、上游断流、限流带解除时刻、并发排队、到期。
- **安全负面测试**：
  - 明文 HTTP 地址拒绝启动；
  - 被禁的 bash 不执行；
  - 参数不合 Schema 就拒绝；
  - 注入变量不进子进程；
  - 凭据不进日志与事件。
- **provider 回归**：第 5 节第 16 条那 7 道题，每个上岗的“provider 加模型”都要跑。

## 7. 开放问题

见设计文档第 15 章。本文另加三条：

| 编号 | 问题 |
| --- | --- |
| R-01 | 事件流沿用 Claude Code 的 stream-json 结构（设计文档 Q-07 的建议），还是直接用第 3.2 节的新结构，再给 TT 写一个适配层 |
| R-02 | quizs 上线之后，pi 是否保留作后备载体，保留多久 |
| R-03 | 对用户已明确接受风险的套餐（例如 qwen3.8-max），quizs 在启动时只提示一次，还是每个回合都在 init 里标出 |
