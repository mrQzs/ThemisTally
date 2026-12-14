# quizs CLI 设计文档

> 文档编号：QUIZS-DESIGN-001 · 版本：0.1（草案）· 日期：2026-10-22  
> 上位规范：[设计文档_修订完整版.md](../设计文档_修订完整版.md)（THEMIS-DESIGN-002 v2.1，下称“上位规范”）。本文细化上位规范里的 quizs-worker（第 9、10 章）与 quizs-bridge（第 12 章），并增加对外网关与缓存设计。两者冲突时以上位规范为准，同时修订本文。  
> 配套：TT 的实现语言迁移计划 [themis-tally-3.0-ts迁移.md](themis-tally-3.0-ts迁移.md)。quizs 与 TT 的 TS 内核共用 `ts/` 工作区和 `@themis/*` 基础包。  
> 状态：设计草案，尚未实现。用户 2026-10-22 决定：等 TT 整体实现（TS 迁移完成）之后再推进，在此之前由用户补充资料。外部事实核验于 2026-10-21 至 22，来源见第 16 章。文中“现行”指 `themis-3.0` 分支 `3fbb2d1` 的状态。

快速导航：[决定与目标](#0-决定目标与范围) · [总体架构](#2-总体架构) · [Agent 核心](#3-agent-核心) · [Provider 层](#6-provider-层) · [订阅与合规](#7-订阅接入与合规) · [网关](#8-本机网关) · [缓存设计](#9-缓存设计) · [与 TT 集成](#10-与-tt-的集成) · [实施计划](#14-实施计划与验收) · [开放问题](#15-开放问题)

## 0. 决定、目标与范围

### 0.1 用户决定（2026-10-22）

| # | 决定 |
| --- | --- |
| 1 | 自研 quizs CLI，替代 pi 作为 TT 的工人运行时：pi 有不兼容的地方 |
| 2 | 像 CCS、magpie 那样，提供订阅接入与第三方接口 |
| 3 | 参照 Claude Code CLI 的技术架构来实现 |
| 4 | 重点设计内部缓存：让订阅侧的缓存更持久，并为 TT 提供更好的支撑 |
| 5 | 技术栈与 Claude Code 一致：TypeScript，运行时 Bun；TT 也在后续实现中逐步迁到同一技术栈 |
| 6 | 先写设计文档 |

### 0.2 目标

| 编号 | 目标 | 验收口径 |
| --- | --- | --- |
| G1 | 替代 pi，作为 TT 的工人运行时 | TT 的只读角色先迁、命令角色后迁；行为符合上位规范第 9、10 章 |
| G2 | 统一接入订阅与第三方 API | 订阅只走官方允许的方式（第 7 章）；同一个本机网关同时服务 TT、quizs 自身与其他工具 |
| G3 | 参照 Claude Code 的架构 | 主循环、工具、权限、hooks、会话、压缩、子代理、MCP、无头模式都有对应设计（第 2.3 节） |
| G4 | 缓存命中更高、保持更久 | provider 支持缓存时，回合内缓存读取占输入 95% 以上；同一会话续接与返工新会话的首个请求能命中稳定层；每次缓存写入都能归因（第 9 章） |
| G5 | 可审计 | 每次请求的模型、档位三值、用量与缓存字段、工具调用都落盘，供 TT 核验；缺失记未知，不记 0 |
| G6 | 与 TT 同栈 | TypeScript 加 Bun，和 TT 的 TS 内核共用基础包（第 2.4 节） |

### 0.3 非目标

- 伪装成别的客户端（例如伪装成 Claude Code）去使用订阅；读取、转存或中转其他应用的登录凭据（第 7.1 节）。
- 把“让 Claude Code 使用非 Claude 模型”作为受支持的功能。网关在技术上可以转发，但 Anthropic 明确不背书、不支持这种用法[^gw]，本文不承诺它的兼容性。
- 浏览器自动化、多用户的远程服务、云端部署、IDE 插件。

[^gw]: Claude Code 文档 LLM gateway protocol 一页：Anthropic 不背书也不支持把 Claude Code 路由到非 Claude 模型。

### 0.4 为什么要替换 pi

下列问题都是 TT 实跑中撞到的，出处见上位规范与 `docs/themis-tally-3.0-r3-七端与信箱.md`（下称 r3）：

| 问题 | 现象 | 出处 |
| --- | --- | --- |
| 思考档位静默降级 | GLM-5.3 要求 max；pi 只在模型配置写了 xhigh 或 max 的映射时才开放这两档，于是静默按 high 发送，没有任何提示 | r3 §6.2，上位规范 §12.4 |
| 错误与限流不统一 | 内核只能用正则（429、throttl、rate limit、quota）猜 pi 的限流报错 | `kit_hub.py:236`，第 38 轮 |
| 装载信息不可审计 | pi 没有 init 事件，内核查不到实际装载的工具、MCP 与记忆 | `kit_hub.py:1367-1432` |
| 没有命令级权限 | bash 没有命令白名单，越界只能事后按字符串判定，反复误报 | 第 41、45 轮，上位规范 §5.3 |
| 缓存命中率差异大 | 同样经 pi：step-5-preview 为 95%—97%，GLM-5.3 只有 27%—54%（第 9.1 节）。原因未定：智谱的 Anthropic 兼容端点有用户报告缓存异常（第 9.4 节），不一定是 pi 的问题 | 本机回合记录 |
| 费用不回报 | pi 的回合没有费用字段，只能记“未回报” | `kit_hub.py:1168-1180` |

pi 的内部实现（源码仓库 `earendil-works/pi`，原 `badlogic/pi-mono`；核对的是 2026-10-21 发布的 v1.4.0，本机装的是 1.3.0，相关代码两版一致）：

- **provider 抽象**：每个线路协议一套实现（OpenAI Chat 与 Responses、Anthropic Messages、Google 等），每个模型带一张思考级别映射表与兼容开关。
- **档位降级的来源**：`clampThinkingLevel` 在请求的级别不可用时，先往更高级别找，再往更低级别找。GLM 的映射表没写 xhigh、max，要求 max 就落到 high。对 Anthropic 的 adaptive 模型，pi 把 xhigh、max 都映射成 high，除非映射表另有写法。
- **pi 并非不做缓存**：Anthropic 请求在每个 system 块、最后一个工具定义、最后一条消息上放断点（3 到 4 个），可选 1 小时 TTL；OpenAI 请求用会话 ID 作 `prompt_cache_key`；还有一个在 TTL 用到 90% 时重放请求的保温器，只在估计能省 0.05 美元以上时才发。
- **会冒用 Claude Code 的身份**：用 Anthropic 订阅令牌时，pi 发送 `user-agent: claude-cli/...`、`x-app: cli`，在系统提示里加一段自称 Claude Code 的话，并把工具改成 Claude Code 的名字。Anthropic 支持中心明文禁止“向 Anthropic 服务器误报身份”的第三方工具（第 7.1 节）。TT 现在没有经 pi 使用 Anthropic 订阅：规划工人走的是官方 `claude` 程序。

所以替换 pi 的理由不是“它不做缓存”，而是上表的审计性与兼容性问题；还有 TT 需要的缓存账本、账号粘性与调度配合（第 9 章），pi 都没有，也没法由内核控制。

## 1. 设计原则

1. **事实由内核写，模型只提议**（上位规范 INV-01、INV-11）。quizs 在 TT 模式下不写任何权威状态，只经协议向内核提交请求。
2. **工具执行之前授权**（上位规范 §5.2）。TT 模式下，每个工具调用先经内核 broker 裁决；通用模式下按权限规则裁决。不做“先执行、事后审计”。
3. **只走官方授权通道**（上位规范 §0.2、§12.1）。不伪装客户端，不中转别人的凭据（第 7 章）。
4. **字节稳定**。同样的语义输入，必须渲染出同样的请求字节。这是 prompt cache 能命中的前提（第 9.3 节）。
5. **显式上下文**。不隐式扫描插件、记忆或规则文件；要装规则文件就显式装配并记摘要（上位规范 §2.1）。
6. **一切可观测**。每次请求的用量、缓存字段、档位、耗时都落盘；缺失的数据记为未知，不补成 0（上位规范 INV-11）。

## 2. 总体架构

### 2.1 分层

```mermaid
flowchart TB
    subgraph FRONT["quizs 前端"]
        TUI["交互终端"]
        HL["无头模式 -p（stream-json）"]
        WK["worker 模式（TT）"]
        GW["bridge serve（本机网关）"]
    end
    FRONT --> CORE["Agent 核心：主循环、上下文装配、会话、压缩、子代理"]
    CORE --> TOOLS["工具层：通用工具、TT 七工具、MCP 客户端与服务器"]
    CORE --> PERM["权限与 hooks"]
    CORE --> PROV["Provider 层：统一消息模型、协议适配器、能力注册表"]
    GW --> PROV
    PROV --> CACHE["缓存层：前缀构建、断点与 TTL、账号粘性、缓存账本、保温"]
    PROV --> AUTH["账号与凭据：系统凭据库、官方支持的 OAuth、API key"]
    PROV --> UP["上游：Anthropic API、OpenAI、Gemini、第三方 API、官方 claude 程序"]
    CORE --> STORE["存储：SQLite、内容寻址对象、会话记录"]
    WK -->|"上位规范第 8 章协议"| KERNEL["TT 内核"]
```

### 2.2 四种运行形态

| 形态 | 命令 | 使用者 | 输入输出 | 权限来源 |
| --- | --- | --- | --- | --- |
| 交互 | `quizs` | 人 | 终端界面 | 设置文件里的权限规则与模式，交互确认 |
| 无头 | `quizs -p` | 脚本、过渡期的 TT hub | `text`、`json`、`stream-json`，可选双向 `--input-format stream-json` | 设置文件与命令行；无人应答时按规则拒绝 |
| worker | `quizs worker run --launch-fd <N>` | TT 内核 | 上位规范第 8 章的帧协议 | 只有内核签发的启动 manifest，不读任何设置文件或 hooks |
| 网关 | `quizs bridge serve` | 其他工具（含 Claude Code、pi）与 quizs 自身 | OpenAI、Anthropic 兼容的本机 HTTP 接口 | 网关配置；只监听本机回环地址（第 8.2 节） |

### 2.3 与 Claude Code 的对应

下表左列来自 Claude Code 官方文档（2026-10-21 核验，文档版本约 v2.1.305）。右列是 quizs 的对应设计。

| Claude Code | quizs | 差别 |
| --- | --- | --- |
| 主循环：收集上下文、行动、验证，交织进行；一次 query 由若干 turn 组成，以 result 收尾（子类型 success、error_max_turns 等） | 同样的循环与收尾结构（第 3.1 节） | TT 模式增加完整响应栅栏与退出陷阱（上位规范 §9） |
| 内置工具 Read、Write、Edit、Grep、Glob、Bash、WebFetch、Agent 等；只读工具可并发，写入与命令串行 | 通用工具面同名、同语义（第 4.1 节） | TT 模式换成上位规范的七工具 |
| 权限模式 default、acceptEdits、plan、dontAsk、bypassPermissions 等；规则按 deny、ask、allow 求值，首个命中生效 | 同样的模式与规则语法 | TT 模式的权限只来自启动 manifest |
| hooks：PreToolUse、PostToolUse 等，stdin 收 JSON，退出码 2 表示阻断 | 兼容其中一个子集（第 5.3 节） | TT 模式禁用用户 hooks |
| 设置层级：managed、命令行、项目本地、共享项目、用户 | 同 | — |
| 记忆：CLAUDE.md 分层拼接，作为 system prompt 之后的用户消息注入；无 CLAUDE.md 时原生读 AGENTS.md | 记忆与规则文件显式装配，进入上下文第 L2 层 | 不隐式扫描（原则 5） |
| 会话：JSONL 转录，`--resume`、`--continue`、`--fork-session`；条目格式属内部实现 | SQLite 为权威，记录每次请求的规范字节；JSONL 只作导出 | 续接时原样重放请求字节（第 9.6 节） |
| 自动压缩：到上下文上限时先清旧工具输出再摘要；PreCompact、PostCompact | 有，且以缓存为先（第 3.4、9.9 节） | 只追加，不改写历史 |
| 子代理：独立上下文，父级只收最终结果 | 同 | 子任务原样复用父级前缀（第 3.5 节） |
| MCP：stdio 与 HTTP，工具名 `mcp__<server>__<tool>` | 同；quizs 还能作为 MCP 服务器 | 用于驱动官方 claude 程序（第 7.2 节） |
| 无头 stream-json：system/init、assistant、user、result 等事件 | 兼容同样的结构，增加字段 | 增加缓存明细与档位三值（第 10.5 节） |
| prompt caching：自动；请求按“系统提示、项目上下文、对话”排序；订阅额度内主对话缺省 1 小时 TTL | 独立的缓存层，显式管理断点、TTL、账号粘性与保温 | 第 9 章 |
| LLM gateway：`ANTHROPIC_BASE_URL`；网关必须原样转发 `cache_control`、`anthropic-beta` 等字段 | 网关形态实现同样的透传要求 | 第 8.4 节 |

### 2.4 代码组织

quizs 与 TT 的 TS 内核用同一个工作区，即仓库根的 `ts/`（TT 迁移计划 `docs/themis-tally-3.0-ts迁移.md` 第 2.1 节）：
- `@themis/` 前缀的包与 TT 共用，由 TT 的迁移计划维护；
- quizs 自己的包用 `@quizs/` 前缀，同样放在 `ts/packages/` 下，共用 `ts/bun.lock` 与 tsconfig；
- 包都是 `private`，不发布。发布物是单文件程序，包名不影响使用者。

| 包 | 职责 | 与 TT 共用 |
| --- | --- | --- |
| `@themis/base` | 共享基础库。TT 迁移第 ① 步交付：`publish`（永不覆盖的原子发布）、`pyjson`（与 Python 内核逐字节兼容的 JSON，只用于复算 Python 写出的摘要）、`secrets`（疑似凭据检测与脱敏）、`locks`、`jsonl`。以后补：`sqlite`（启动时读回版本）、`objects`（内容寻址对象库）、`jcs`（RFC 8785 规范化，quizs 的新请求字节用它，Q0 阶段做） | 是 |
| `@themis/contracts` | JSON Schema（2020-12）与契约测试。上位规范的七工具、LaunchManifest、UnifiedTurnRequest、回执、错误码的 Schema 也放在这里 | 是 |
| `@quizs/core` | 主循环、上下文装配、会话、压缩、子代理 | 否 |
| `@quizs/tools` | 工具注册表、通用工具、七工具客户端、MCP 客户端与服务器 | 否 |
| `@quizs/providers` | 统一消息模型、协议适配器、能力注册表 | 否 |
| `@quizs/cache` | 前缀构建、断点与 TTL、账号粘性、缓存账本、保温 | 否 |
| `@quizs/auth` | 账号、系统凭据库、OAuth | 否 |
| `@quizs/gateway` | 本机网关 | 否 |
| `@quizs/cli` | 命令行与终端界面 | 否 |

运行时与依赖：

- 运行时用 Bun，固定在与 TT 工作区相同的 1.4.2。发布物用 `bun build --compile` 打成单文件可执行程序，与 Claude Code 的原生安装版相同（本机 `claude` 2.1.307 内嵌 Bun v1.4.4）。代码保持 Node 24 兼容，作为后备运行时。
- 依赖写精确版本，提交锁文件；每个 worktree 各自运行 `bun install --frozen-lockfile`，不链接共享 `node_modules`。调用 Claude 用官方 `@anthropic-ai/sdk`，调用 OpenAI 用官方 `openai` SDK，调用 Gemini 用 Google 官方 SDK，MCP 用官方 TypeScript SDK；不用第三方的“统一 SDK”替代官方 SDK，以免丢掉 `cache_control`、thinking 等协议字段。Schema 校验与 TT 的契约测试用同一个 Ajv 8（`Ajv2020`，strict 模式）。
- SQLite 必须是含 WAL-reset 修复的版本（3.51.3 及以上，上位规范 §7.1）。TT 已实测：Bun 1.4.2 内置 3.53.2，Node 24.19 的 `node:sqlite` 是 3.53.3，都满足。进程启动时读回 `sqlite_version()`，低于 3.51.3 就拒绝运行。

## 3. Agent 核心

### 3.1 主循环

```text
准备：装配上下文（第 3.2 节），冻结本回合的 context manifest
循环：
  推理：流式请求上游，边收边解析，不执行半截工具调用
  校验：完整响应到达后，校验每个工具调用的 Schema、预算与权限
  执行：只读工具可并发，写入与命令串行；每个结果先落盘，再回送模型
  直到：响应里没有工具调用，或触发下列任一终止条件
终止：end_turn、预算耗尽（工具调用、模型请求、墙钟、费用）、用户或内核中断、拒绝（refusal）、不可恢复错误
收尾：写 result（文本、用量、缓存明细、费用、会话 ID），TT 模式下完成终结交割
```

- **预算**：工具调用与模型请求的上限按角色给出（上位规范 §9.1 的表，执行端 350、规划端 300……），墙钟由调用方给出，费用按注册表价格估算；价格未知时按预留额度计，不当作 0。
- **中断**：交互模式下 Esc 或 Ctrl+C；无头模式收到信号；TT 模式由内核取消。中断后正在执行的工具按其副作用类别处理（上位规范 §9.5）。
- **终止原因**统一为上位规范 §12.3 的取值：`TOOL_CALLS`、`END_TURN`、`MAX_TOKENS`、`REFUSAL`、`CANCELLED`、`UPSTREAM_ERROR`。输出被截断时记 `TRUNCATED_OUTPUT`。
- **进度检查**：执行类角色的预算用过一半、却还没运行过任何必需检查时，以对话中的 system 消息提醒一次（上位规范 §15.4 记录的“调试螺旋”）。
- **TT 模式**另有完整响应栅栏与退出陷阱：没有被内核接受的终结交割就不算完成，最多补问两次（上位规范 §9.1、§9.2）。

### 3.2 上下文装配：五层前缀

上下文按稳定性从高到低排列。前缀越稳定，缓存越能复用（第 9.3 节）。

| 层 | 内容 | 稳定性 | 放在哪里 |
| --- | --- | --- | --- |
| L0 | 工具定义：按名字排序，Schema 冻结并带版本 | 同一角色固定 | `tools` |
| L1 | 角色系统提示：模板渲染结果，不含任何动态值 | 同一角色固定 | `system`，末尾设断点 |
| L2 | 显式装配的项目规则（如 `AGENTS.md`）、任务材料（合同、简报、站主决定原文） | 同一任务内稳定 | 首条用户消息的前部，末尾设断点 |
| L3 | 会话历史，只追加 | 回合内增长 | `messages`，自动断点随之后移 |
| L4 | 本回合的动态输入：新信、剩余时限、“上一回合超时作废”、站主原话 | 每回合都变 | 末尾的用户消息，或对话中的 system 消息 |

- 日期、时间、路径、进程号、随机 ID 不得进入 L0—L2。需要告诉模型的动态信息放在 L4。
- 模型支持对话中的 system 消息时（Claude Opus 5.5、Sonnet 5.5 等），模式切换、时限提醒这类操作员指令以 `{"role":"system"}` 消息追加到 `messages` 末尾，不改顶层 `system`。改顶层 `system` 会让整段历史失去缓存。
- 规则文件进 L2 时记来源与摘要（`source=project_rules`），只作行为指引，不产生授权（上位规范 §2.1）。

### 3.3 会话

- **权威记录**：SQLite 记录每个会话的有序请求与响应。每次请求保存“规范请求对象”的内容摘要，对象本身存进内容寻址对象库。续接时，从这些对象重建出与上次逐字节相同的前缀，再追加新内容（第 9.6 节）。
- **导出**：JSONL 只作给人看的导出，不作为续接的依据；Claude Code 自己也声明它的转录条目格式属内部实现、随版本变化。
- **续接与分叉**：`quizs -p --resume <id>`、`--continue`、`--fork-session`，语义与 Claude Code 相同。分叉复制前缀到新会话 ID，原会话不变。
- **TT 模式**：会话按（任务、角色、阶段）划分，不跨角色、不跨任务（上位规范 §9.3）。返工开新会话，但新会话的 L0—L2 与旧会话逐字节相同，所以首个请求仍能命中这三层。

### 3.4 压缩

- **只追加**。不删除、不改写历史里的消息。最新的 Claude 模型会校验历史有没有被改写：改写会使之后的 thinking 块失效，部分新账户会直接收到 400。需要逐回合提醒的内容，用对话中的 system 消息追加，不要“注入后再删除”。
- **优先用服务端压缩**：provider 支持时（如 Anthropic 的服务端压缩），把压缩产物原样保留在历史里。
- **客户端压缩**作为后备：生成摘要后开一个新会话，新会话的前缀是原样的 L0—L2 加摘要，让稳定层继续命中。
- 压缩一定会让 L3 的缓存失效，所以只在必要时、并且在回合边界做；每次压缩都记入缓存账本（第 9.10 节）。
- 触发阈值按模型窗口与注册表给出；单个大文件导致摘要后立刻重新装满时，停止并报错，不无限压缩（与 Claude Code 的做法相同）。

### 3.5 子代理与子任务

- 子代理有独立的上下文，父级只收到最终结果，与 Claude Code 相同。
- **子任务原样复用父级前缀**：压缩、标题、摘要、子代理这类旁路请求，必须原样复制父级的 `tools`、`system` 与 `model`，再在末尾追加自己的内容。任何一处不同，都会错过父级已经写好的缓存。
- 子代理用不同的模型时，缓存不能共享（缓存按模型隔离）；这是有意的取舍，要在注册表里记录这种调用的预期成本。

## 4. 工具系统

### 4.1 两套工具面

| 工具面 | 使用场景 | 工具 |
| --- | --- | --- |
| 通用面 | 交互与无头模式 | `Read`、`Write`、`Edit`、`Grep`、`Glob`、`Bash`（Windows 另有 `PowerShell`）、`Agent`（子代理）；可选 `WebFetch`、任务清单。名称与语义参照 Claude Code 的工具参考文档 |
| TT 面 | worker 模式 | 上位规范的七工具：`fs_read`、`fs_list`、`fs_write`、`fs_patch`、`bash_exec`、`state_record`、`mail_send`，全部交给内核 broker 裁决；若设计待决项 D-01 获批，再加 `fs_search`（上位规范 §10.10） |

### 4.2 工具定义的字节稳定

- 工具定义按名字排序；描述与 Schema 冻结并带版本，摘要写进 context manifest。
- 同一会话里工具集不变。增删或重排工具会让全部缓存失效。需要临时不让模型用某个工具时，在执行层拒绝，不从定义里删掉。
- MCP 工具同样进 L0。延迟加载会在会话中途改变工具集；quizs 的做法与 Claude Code 的延迟模式相同：会话首次请求确定的工具集，在整段对话里保持不变。

### 4.3 并行

- 通用面与 Claude Code 相同：只读工具（`Read`、`Grep`、`Glob`，以及标记为只读的 MCP 工具）可以并发；写入与命令串行。
- 一个响应里的全部工具结果，在下一条用户消息里一起返回，并且放在任何文本之前；不执行的调用也要返回带错误标记的结果。
- TT 面默认不并行（上位规范 §9.1）。等协议明确了依赖关系，再放开只读工具的并行。

### 4.4 MCP

- **客户端**：支持 stdio 与 HTTP 两种传输；项目级的 MCP 配置要经用户信任确认才加载，与 Claude Code 相同。TT 模式不加载任何 MCP 配置，除非启动 manifest 显式列出。
- **服务器**：quizs 自己实现一个 MCP 服务器，把工具提供给外部的 agent。主要用途是驱动官方 `claude` 程序时，把 TT 的工具接给它（第 7.2 节，magpie 也是这样做的）。

### 4.5 输出预算

工具输出按上位规范 §10.7 截断：stdout 与 stderr 的摘要合计不超过 32 KiB，超过时保留头尾；完整输出写进内容寻址对象，回送模型的只有摘要与对象引用。大输出不得原样塞进上下文，否则既浪费上下文，也会让后续请求的缓存写入暴涨。

## 5. 权限、hooks 与沙箱

### 5.1 通用模式

- 权限模式：`default`（只读免确认）、`acceptEdits`、`plan`、`dontAsk`（未预批准的一律拒绝，适合无人值守）、`bypassPermissions`。不做 Claude Code 的 `auto` 分类器模式，留作后续。
- 规则语法与 Claude Code 相同：`Tool` 或 `Tool(限定符)`，按 deny、ask、allow 的顺序求值，首个命中生效；任何作用域的 deny 压过其他作用域的 allow。路径用 gitignore 语法，`//` 开头为绝对路径。
- 设置层级：managed、命令行、项目本地、共享项目、用户。项目设置里的 allow 规则与 hooks，要在用户确认信任工作区之后才生效。
- 无头模式下没有人应答时，需要确认的调用一律拒绝，并告诉模型不要重试。

### 5.2 TT 模式

- 不读取任何设置文件、权限规则、hooks、记忆与 MCP 配置。权限只来自内核签发的启动 manifest。
- 每个工具调用先在本地校验 Schema、字节预算与角色工具集，再交给内核 broker 做最终裁决（上位规范 §5.2 的双重裁剪）。本地校验通过不代表获准。
- 违规按上位规范 §5.3 分级：零效果的拒绝只记警告，策略违规计数，严重违规立即中止。

### 5.3 hooks

兼容 Claude Code hooks 协议的一个子集，方便沿用现有脚本：事件 `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`PreCompact`、`Stop`；stdin 输入 JSON；退出码 0 表示成功（stdout 若是单个 JSON 对象就按 JSON 解析），2 表示阻断，其他值表示非阻断错误。TT 模式禁用全部用户 hooks。

### 5.4 沙箱

quizs 自身不是沙箱。命令执行的隔离按上位规范第 11 章由执行后端负责：TT 模式下 `bash_exec` 交给内核的执行域；通用模式下 `Bash` 以用户账户运行，与 Claude Code 相同，并在文档与界面上如实说明。

## 6. Provider 层

### 6.1 统一消息模型与协议适配器

内部只有一种消息模型，即上位规范 §12.2 的 `UnifiedTurnRequest`：有序的消息，每条消息由带类型的块组成（`text`、`tool_call`、`tool_result`、`thinking`、`opaque_provider`），外加工具定义、模型、档位、输出上限与缓存计划。适配器负责把它翻译成各家的协议，再把各家的流式响应翻译回统一的事件（上位规范 §12.3）。

| 适配器 | 上游协议 | 实现方式 |
| --- | --- | --- |
| `anthropic` | Anthropic Messages API：流式、工具、adaptive thinking、`cache_control`、对话中的 system 消息、缓存诊断 | 官方 `@anthropic-ai/sdk` |
| `openai-responses`、`openai-chat` | OpenAI Responses、Chat Completions | 官方 `openai` SDK |
| `gemini` | Gemini API | Google 官方 SDK |
| `openai-compatible` | 第三方的 OpenAI 兼容端点（DeepSeek、通义、阶跃等） | `openai` SDK 加自定义 base URL |
| `anthropic-compatible` | 第三方的 Anthropic 兼容端点（例如 GLM 的编程端点） | `@anthropic-ai/sdk` 加自定义 base URL |
| `claude-code` | 官方 `claude` 程序，子进程，`-p --output-format stream-json` | 不碰任何凭据；见第 7.2 节 |

翻译规则：

- **thinking 块与模型绑定**。原样回传给产生它的模型；换模型时不转发，交给上游按规则丢弃。不同模型之间不共享缓存，也不共享 thinking。
- **工具调用 ID** 在统一模型里保持原样，适配器只做格式转换，不重新编号，以免续接时前缀字节变化。
- **system 指令的位置**：上游支持对话中的 system 消息时用它；不支持时退化为末尾用户消息里的文本块，并在注册表里记这项能力。
- **错误**统一映射为上位规范 §14.3 的错误码与原因码，原始错误体另存，不丢细节。

### 6.2 能力注册表

每个可用的“provider + 模型”都要登记，字段沿用上位规范 §12.1，另加缓存与合规两组：

| 字段组 | 字段 | 说明 |
| --- | --- | --- |
| 身份 | `provider_ref`、`model_id`、`adapter_id`、`registry_revision` | 精确 ID；provider 前缀要写明实际指向的端点 |
| 授权与合规 | `authorization_mode`、`official_source_url`、`verified_at`、`policy_status` | `policy_status` 取 `verified_allowed`、`verified_restricted`、`unverified`；`unverified` 的条目默认不启用（第 7.5 节） |
| 能力 | `context_window`、`max_output_tokens`、`tool_support`、`reasoning_supported_levels`、`mapping_rules`、`supports_mid_conversation_system` | 未知能力不猜 |
| 缓存 | `cache.mode`、`cache.min_tokens`、`cache.ttl_options`、`cache.default_ttl`、`cache.key_param`、`cache.retention_param`、`cache.isolation`、`cache.usage_fields`、`cache.pricing` | `cache.mode` 取 `explicit_breakpoints`、`automatic_prefix`、`explicit_object`、`none`；`cache.isolation` 写明按组织、工作区、账号还是模型隔离；`cache.pricing` 记读取、写入（分 TTL）与存储的价格倍数 |
| 计费 | `pricing`、`rate_scope`、`billing_scope` | 价格来源与核验日期；不内置猜测的价格 |

价格倍数一律从注册表读，不写死在代码里。同一家的不同模型，缓存读取的价格倍数也不同：例如 Anthropic 文档写明，缓存读取一般是基础输入价的 0.1 倍，Claude Opus 5.5 是 0.05 倍，Claude Fable 5.1 是 0.025 倍；5 分钟写入是 1.25 倍，1 小时写入是 2 倍。

### 6.3 思考档位

按上位规范 §12.4 记三个值：`requested_level`（用户要求）、`mapped_level`（实际发送）、`effective_level`（供应商确认）。

- 能力不足时，按 `degradation_policy` 处理：`reject` 在启动前报错；`allow_explicit` 发送封顶后的档位，并在回执与界面上标明“封顶”及原因。绝不像 pi 那样静默降级。
- 只有供应商在响应里明确回报了档位，才能把 `effective_level` 记为确认值；否则记 `unknown`。
- 档位与 thinking 配置都会进入请求前缀；同一条路由要固定它们，不按请求变化，否则会让缓存失效（第 9.9 节）。

### 6.4 账号、Slot 与凭据

- **存储**：凭据只存系统凭据库：Windows 凭据管理器、macOS 钥匙串（不经命令行参数传值）、Linux Secret Service。没有安全存储时不回退成明文文件，除非用户显式选择，并在 `auth status` 里标为弱保护（上位规范 §12.5）。
- **OAuth**：只为官方明确支持第三方客户端的 provider 实现，用 PKCE 加系统浏览器；`policy_status` 未核实的不实现、不启用。
- **不碰别人的凭据**：不读取 Claude Code、Codex 等其他应用的凭据文件或钥匙串条目，也不提供“自动发现账号”这类功能。magpie 会读取这些登录信息来发现账号，quizs 对 Claude 明确不能这样做（第 7.1 节）。
- **多账号**：同一个 provider 可以登记多个账号（Slot）。路由与粘性见第 9.5 节；切换账号只在用户批准的范围内进行（上位规范 §12.6）。

### 6.5 重试、限流与额度窗口

沿用上位规范 §12.6：每个逻辑请求最多 3 次上游发送，指数退避加抖动，`Retry-After` 是下限，不能超过 deadline。另有两类不在请求内等待：

- **带解除时刻的额度窗口**：本次 attempt 以 `QUOTA_HELD` 结束，输入扣留到解除时刻，到点续接；不计失败，不耗预算。
- **没有解除时刻的限流**：按连续次数阶梯延后，5、10、20、40 分钟，最长 60 分钟；连续 5 次后转人工。

### 6.6 用量与费用口径

每次请求的用量统一成下列字段，并标明来源（`provider_reported`、`estimated`、`unknown`）：

| 统一字段 | Anthropic 的对应 | 说明 |
| --- | --- | --- |
| `input_uncached` | `input_tokens` | 最后一个断点之后、未缓存的部分 |
| `cache_read` | `cache_read_input_tokens` | 从缓存读取的部分 |
| `cache_write_5m`、`cache_write_1h` | `cache_creation.ephemeral_5m_input_tokens`、`ephemeral_1h_input_tokens` | 按 TTL 分开的写入 |
| `output`、`thinking` | `output_tokens`、`output_tokens_details.thinking_tokens` | — |

- 总输入等于 `input_uncached + cache_read + cache_write_*`。只看 `input_uncached` 会严重低估上下文规模。
- 各家字段名不同，映射写在注册表的 `cache.usage_fields`。2026-10-21 按官方文档核对：

| provider | 缓存读取 | 缓存写入 | 注意 |
| --- | --- | --- | --- |
| OpenAI Responses | `usage.input_tokens_details.cached_tokens` | `cache_write_tokens`，分项 `ttl_30m_tokens`、`ttl_12h_tokens`（GPT-5.6 起） | `cached_tokens` 只含计费的读取 |
| OpenAI Chat Completions | `usage.prompt_tokens_details.cached_tokens` | `cache_write_tokens` | — |
| Gemini | `usageMetadata.cachedContentTokenCount` | 无 | Interactions API 用 `usage.total_cached_tokens` |
| DeepSeek | `usage.prompt_cache_hit_tokens` | 无；未命中为 `prompt_cache_miss_tokens` | — |
| 智谱 GLM | `usage.prompt_tokens_details.cached_tokens` | 无 | Anthropic 兼容端点有用户报告从不返回写入数（第 9.4 节） |
| 阿里百炼 | OpenAI 兼容：`prompt_tokens_details.cached_tokens`；Anthropic 兼容：`cache_read_input_tokens` | `cache_creation_input_tokens` | `input_tokens` 不等于创建加命中，后端会追加约 10 个 token |
| 阶跃 StepFun | `usage.cached_tokens`（在顶层，不在 `prompt_tokens_details` 下） | 无 | — |
| Kimi | Chat：`prompt_tokens_details.cached_tokens`；Messages：`cache_read_input_tokens` | Chat：`cache_write_tokens`；Messages：`cache_creation` 按 5 分钟与 1 小时分列 | 响应头另有 `Msh-Usage-Cache-Write-Tokens-5m`、`-1h` |
| MiniMax | Anthropic 兼容：`cache_read_input_tokens`；OpenAI 兼容：`prompt_tokens_details.cached_tokens` | 未说明 | — |

  provider 不回报写入数时，`cache_write_*` 记为未知，不记 0。命中率只能按“读取 ÷ 总输入”算，写入归因（第 9.10 节）只能靠前缀摘要推断。
- 某些 CLI 回报的是会话累计值（例如 Claude Code 的 `total_cost_usd`），按回合记账时必须用“本次累计减上次累计”；直接相加会严重高估（TT 第 16 轮的教训：工人花费按回合相加 125.73 美元，实际 82.47 美元）。
- 费用按注册表价格与缓存倍数计算；价格未知时记未知，并保留预算预留，不按 0 结算。

## 7. 订阅接入与合规

> **2026-12-14 架构修订说明（Decision A2，修订 §7.1–§7.3）**：经内部评审正式裁决，自 ThemisTally 3.0 R1 起，**直连订阅 OAuth 路由**（Tier 1：`claude-sub` 经 `https://api.anthropic.com/v1/messages` + `anthropic-beta: oauth-2025-04-20`；`codex-sub` 经 `https://chatgpt.com/backend-api/codex/responses` 保持 `store: false, stream: true`）作为正式受支持路线并入 `quizs`（与官方 API Key 路线并行）。下述 §7.1–§7.3 保留 2026-10-21 原文作为历史条款背景与风险依据；直连订阅 OAuth 路线必须在代码与产品层强制满足以下三条硬性护栏：
> 1. **显式风险披露（`SUBSCRIPTION_OAUTH_RISK_WARNING`）**：在 `ts/packages/quizs-auth/src/account-registry.ts` 中将订阅类提供方明确标注为 `riskTier: "subscription_oauth_unofficial"` 并附带 `oauthRiskWarning`；`loginAccount`（CLI 与桌面端）在发起登录前强制触发 `onRiskWarning` 风险提示，告知用户上游限流、会话失效及账号条款限制风险，并建议高合规场景使用官方 API Key。
> 2. **零外部凭据采集（Zero External Credential Harvesting）**：继续严格遵守 §7.1 第 3 条红线——绝不扫描、读取、导入或中转 `~/.claude/.credentials.json`、`~/.codex/auth.json` 等任何外部 CLI 或宿主应用的登录态，仅接受用户显式发起的 PKCE 环回授权或手动粘贴的 Setup Token，且以独立命名空间（`quizs:account:<id>`）隔离存入受保护的 `CredentialVault`（私钥文件强制 `0o600` 权限并拒绝符号链接/junction）。
> 3. **有界退避与 `Retry-After` 遵从**：OAuth 令牌/用量请求（`fetchWithBackoff`，覆盖 `429`/`502`/`503`/`504`）与订阅推理请求（`SubscriptionProvider`，覆盖 `429`/`529`/`502`/`503`，并将 `HTTP 529` 明确归类为 `RATE_LIMIT`）均强制实施有界指数退避（默认最多 3 次重试、基础退避 500ms、封顶 15s）、优先遵从上游 `Retry-After`（秒数或 HTTP-date），并在 `AbortSignal` 取消时立即中止退避等待。

### 7.1 原则

1. 只走 provider 官方允许的接入方式。每种方式在注册表里登记官方依据与核验日期；没有核实的默认关闭。
2. 不伪装成别的客户端（包括伪装成 Claude Code 的请求头、系统提示或用户代理）。
3. 不收集、存储或中转其他应用的登录凭据与会话令牌；登录必须在 provider 自己的流程里完成。
4. 合规状态会变。注册表的 `verified_at` 过期（缺省 90 天）就要重新核验，`doctor` 会提示。

Anthropic 的条款原文（Claude Code 文档 Legal and compliance 一页，2026-10-21 核验）：

> Developers building products or services that interact with Claude's capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow.

同一页也写明，这条限制不阻止终端用户用自己的订阅登录未修改的 Claude Code 程序。另外，Pro 与 Max 的用量额度是按“普通的、个人的使用”来设定的。

Claude 支持中心的登录说明（文章 13189465）还有两句与 quizs 直接相关：

> The preferred way to access Anthropic services using third-party software, tools, or services ("third-party tools"), including open-source projects, is through API key authentication through Claude Console or a supported cloud provider.

> Use of third-party tools that misrepresent their identity to Anthropic's servers, attempt to route third-party traffic against subscription limits, or otherwise violate applicable terms or policies is prohibited and such use may be enforced against.

这段条款在 2026 年改过几次：2 月到 4 月初的版本更严，写明订阅令牌用在 Claude Code 与 Claude.ai 之外的任何产品里（包括 Agent SDK）都违反消费者条款；4 月中旬改成现在的措辞；8 月底加入“不得收集、存储或中转凭据”。所以第 4 条的定期复核是必需的。

### 7.2 Claude 的两条合规路径

| 路径 | 做法 | 缓存由谁掌控 | 适用 |
| --- | --- | --- | --- |
| A：官方 API | 用 Claude Console 的 API key（或受支持的云厂商）直连 Anthropic API。据 Claude 支持中心（文章 17154008），Max 与 Team 套餐附带每月 API 额度：Max 5x 为 100 美元，Max 20x 为 200 美元，Team 标准席位 20 美元、高级席位 100 美元（池上限 500 美元），在用 API key 运行时覆盖 `claude -p` 与 Agent SDK；Claude API 文档说明这份额度也覆盖 Claude API。具体以账户页面为准 | quizs 完全掌控：断点、TTL、保温、诊断 | 首选。TT 的工人、网关里的 Claude 路由 |
| B：驱动官方 `claude` 程序 | 用户自己在未修改的 Claude Code 里登录订阅；quizs 以子进程方式运行 `claude -p --output-format stream-json`，经 `--mcp-config` 把 quizs 的工具（MCP 服务器）接给它，用 `--resume` 续接会话 | Claude Code 自己掌控；订阅在额度内时，主对话缺省用 1 小时 TTL | 用户希望使用订阅额度时；TT 规划工人现在就是这样运行的 |

路径 B 的实现要点：

- quizs 不读取、不保存、不转发 Claude Code 的任何凭据；只启动程序、传参数、读它的输出流。
- 启动参数沿用 TT 实测过的那一套：`--setting-sources project`、`--strict-mcp-config`、`--disable-slash-commands`、白名单 `--tools`、`--permission-prompts none`、关闭自动记忆与 advisor（r3 §6.1）。
- 为了让不同工作目录之间也能共享缓存，加 `--exclude-dynamic-system-prompt-sections`：它把随目录变化的内容（如自动记忆的位置）移出系统提示，放进首条用户消息。Claude Code 文档写明，它的缓存“实际上限于一台机器和一个目录”。
- 双向的 `--input-format stream-json` 在 stdin 上的逐行协议，文档没有公开；第一版只用文档化的“每回合一次 `-p`，加 `--resume` 续接”，不依赖未公开的控制协议。
- 用量取 `result` 事件的 `usage` 与 `modelUsage`；`total_cost_usd` 是客户端估算，不是账单。

不做的事：从 Claude Code 的凭据文件或钥匙串里取令牌；用订阅令牌直接调用 API；用 Agent SDK 承载订阅登录（Agent SDK 文档写明，除非事先获批，不允许第三方开发者为其产品提供 claude.ai 登录或订阅额度）。

### 7.3 其他订阅

2026-10-21 按各家官方文档核验（引文与链接见第 16 章）：

| 订阅 | 官方立场 | quizs 的做法 | 初始 `policy_status` |
| --- | --- | --- | --- |
| OpenAI ChatGPT（Plus、Pro） | OpenAI 提供官方通道 Sign in with ChatGPT 的“ChatGPT plan usage”：对开源与本地托管的应用开放，付费或远程托管的应用要另行申请；只能调用 `POST /v1/responses`，每次 `store:false`、`stream:true`，不支持 `prompt_cache_retention` 等若干字段。Codex CLI 自己的 ChatGPT 登录是 Codex 的，官方建议自动化场景用 API key | 按 Sign in with ChatGPT 的官方流程接入；不复用 Codex CLI 的 OAuth 客户端，不读 `~/.codex/auth.json` | `verified_restricted`（本地、开源；字段受限） |
| GitHub Copilot | 官方支持 OpenCode 使用 Copilot 订阅；Copilot SDK（已 GA）经 Copilot CLI 的 JSON-RPC 通信，支持 GitHub OAuth App 等认证；Copilot CLI 的 ACP 服务器在公开预览中。计费改为 AI Credits；可接受使用政策禁止过度的自动化批量活动 | 只经 Copilot SDK 或 ACP 接入；不做非官方的 Copilot API 代理 | `verified_restricted` |
| Google Gemini（Gemini CLI、Code Assist、Antigravity） | 明文禁止第三方软件复用 Gemini CLI 或 Antigravity 的 OAuth，违者可停用账号，二次违规永久封禁；第三方 agent 使用 Gemini 的官方方式是 Vertex AI 或 Google AI Studio 的 API key | 只接 API key；不接订阅 OAuth | 订阅：不接入；API key：`verified_allowed` |
| 智谱 GLM Coding Plan | 只限白名单工具（Claude Code、Codex、OpenCode、Pi Coding Agent、Cline 等）；禁止在自建应用、网站、机器人、SaaS 中直接调用 API；违规超过三次可封号 | quizs 不在白名单里，不能使用 Coding Plan 的额度；用智谱的标准 API（按量计费），或请智谱把 quizs 列入支持工具 | `verified_restricted`（quizs 不可用该额度） |
| 阿里百炼 Coding Plan | 只限编程工具；严禁以 API 调用的形式用于自动化脚本、自定义应用后端或任何非交互式批量调用；违规封禁且不退款 | TT 的无人值守调用属于禁止范围；只用百炼的标准 API | `verified_restricted`（TT 不可用） |
| Kimi Code 会员 | 允许在官方客户端与第三方平台使用（手动配置 API key），要求保持工具真实的身份标识，篡改 User-Agent 属违规；自建产品请用 Kimi 开放平台 | 可作为第三方工具接入，如实发送 quizs 自己的 User-Agent；TT 的自动化是否算“编程场景”要用户判断 | `verified_restricted` |
| MiniMax M Plan | Subscription Key 可用于任何 OpenAI 或 Anthropic 兼容的工具；面向个人的交互式开发，生产用途建议按量 | 可接入；TT 的自动化建议用按量 API | `verified_restricted` |
| 通义 Qwen Code 的免费 OAuth | 已于 2026-04-15 停止 | 不接入 | 不适用 |

**对 TT 的直接影响**（用户 2026-10-22 确认：两者用的都是编程套餐的额度）：

- `cc-switch-zhipu-glm/glm-5.3`（合同端、审核端）实际连的是第三方中转 `http://103.236.76.197:11223/anthropic`：明文 HTTP，不是智谱官方端点。提示词（合同、仓库代码、证据）和 key 都以明文发给了第三方。用户 2026-10-22 得知后删除了这个提供方。按当天的调研与实测，合同端改用 `minimax/MiniMax-M3`（high），审核端改用 `minimax/MiniMax-M3.1-Flash`（max，pi 实测确实发出 max）。教训：注册表要登记每个 provider 实际指向的端点与传输方式（第 7.4 节），不能凭名字推断。
- `token/qwen3.7-plus`（协调人）用的是阿里百炼 Coding Plan（用户 2026-10-22 确认）。百炼禁止任何非交互式的自动化调用，违者封禁且不退款；hub 无人值守地驱动协调人正属于禁止范围。用户当天决定换掉协调人，最终按调研与实测改用 `minimax/MiniMax-M3.1-Flash`（high），由 TT 按内核轮次切换。同日查明阿里 Token Plan（`token-plan.cn-beijing.maas.aliyuncs.com`，qwen3.8-max）同样明文禁止自动化与非交互调用，个人版的输入输出还会被用于训练，也不能给 hub 用。

### 7.4 第三方 API

按量付费的第三方 API（智谱 GLM、阶跃 Step、通义千问、DeepSeek、Kimi、MiniMax 等）用各自控制台签发的 API key 接入，属于正常的授权使用。TT 现在用到的 `cc-switch-zhipu-glm/glm-5.3`、`bb/step-5-preview`、`token/qwen3.7-plus` 都要在注册表里写明它们实际指向的端点与授权方式；指向转接网关的，作为单独的 provider 登记，并声明额外的信任边界（上位规范 §12.1）。

### 7.5 注册表里的合规状态

| `policy_status` | 含义 | 默认 |
| --- | --- | --- |
| `verified_allowed` | 已按官方文档核实允许这种接入方式 | 可启用 |
| `verified_restricted` | 官方允许但有限制（例如只限个人使用、只限某些客户端） | 可启用，界面与回执写明限制 |
| `unverified` | 没有找到官方依据，或依据已过期 | 不启用；用户强制启用时，每次启动都提示，并在回执里标记 |

## 8. 本机网关

### 8.1 端点

| 端点 | 协议 | 用途 |
| --- | --- | --- |
| `POST /v1/messages`、`POST /v1/messages/count_tokens` | Anthropic Messages | 供 Claude Code（`ANTHROPIC_BASE_URL`）与其他 Anthropic 兼容客户端使用 |
| `POST /v1/chat/completions`、`POST /v1/responses` | OpenAI | 供 pi、OpenAI 兼容客户端使用 |
| `GET /v1/models` | 两者 | 按路由组列出可用模型 |

Gemini 原生协议留到后续版本。

### 8.2 认证与暴露范围

- 只监听 `127.0.0.1`，不开 CORS；校验 `Host` 头，防 DNS 重绑定；请求体有大小上限。
- 每个客户端一枚本机令牌，存系统凭据库，客户端把它当作 API key 发送。网关不接受上游的真实凭据。
- 缺省不记录请求与响应正文，只记用量、缓存字段、耗时与错误类别；需要排查时由用户显式打开，并经 `@themis/base` 的 `secrets` 脱敏。

### 8.3 路由组

- 路由组把一个对外的模型名映射到一组候选（provider、账号、模型）。同一请求前缀按亲和键固定到同一账号（第 9.5 节）。
- 回退必须事先配置，并记录实际的 provider 与模型；不静默换模型，不越过用户批准的账号与数据边界（上位规范 §12.6）。
- 不同模型之间不共享缓存，回退的代价要在用量页上显示。

### 8.4 透传要求

上游是 Anthropic 原生协议时，网关遵守 Claude Code 文档对 LLM 网关的要求：

- 原样转发 `anthropic-version`、`anthropic-beta` 请求头，以及请求体的全部字段，包括 `cache_control`、`thinking`、`context_management`、`output_config`、`tool_choice`。网关丢掉 `cache_control` 却仍然返回成功时，整个对话每一轮都会按未缓存计费。
- 流式响应逐事件转发，不缓冲；保留 SSE 的 `ping`，否则会触发客户端的空闲看门狗。
- 错误体原样转发，客户端的重试逻辑依赖上游的原始措辞。

跨协议转换时（例如 OpenAI 客户端用 Anthropic 模型），网关负责把缓存语义翻译过去：为 Anthropic 上游补上断点（第 9.4 节的策略），为 OpenAI 上游派生 `prompt_cache_key`（第 9.5 节）。

### 8.5 与订阅的关系

- 网关上的 Claude 路由只能走第 7.2 节的路径 A（API key）。Claude Code 文档写明，客户端一旦使用网关凭据，请求就按 token 向凭据所有者计费，订阅额度不再适用。
- 网关不转发、不中转任何订阅登录凭据。
- 不实现 CLIProxyAPI 的“Claude Code 伪装”：对非 Claude Code 的客户端替换系统提示，并发送 `claude-cli/...` 的用户代理。这正是第 7.1 节第 2 条禁止的做法。

### 8.6 用量记账

按客户端、provider、账号、模型分别记录请求数、各类 token、缓存读写、命中率、估算费用与错误；用量页同时显示缓存写入的归因（第 9.10 节）。

### 8.7 与 CCS、magpie、CLIProxyAPI 的对照

用户要求 quizs 像 CCS、magpie 那样提供订阅接入与第三方接口。三者的做法（2026-10-21 按各自仓库与文档核对，版本见第 16 章）与 quizs 的取舍：

| 方面 | CCS | magpie | CLIProxyAPI | quizs |
| --- | --- | --- | --- | --- |
| 订阅接入 | Claude 账号：每个档案一个隔离目录，经 `CLAUDE_CONFIG_DIR` 运行真实的 `claude`；其他 OAuth 提供方经 CLIProxyAPI | 订阅的 Claude 请求由本机真实的 `claude` 程序应答，工具经 MCP 桥接；会读取其他应用的登录来发现账号 | 自带多家 OAuth 登录（Codex、Claude、Antigravity、Kimi 等），凭据存在 `~/.cli-proxy-api` | Claude 只走第 7.2 节的路径 A 或 B；其他订阅只走官方通道（第 7.3 节）；不读其他应用的凭据 |
| 多账号路由 | 缺省轮询，可改 `fill-first` | `routing=`：`smart`（缺省，先用额度最早刷新的订阅）、`order`、`rotate`、`usage`、`pace`、`weight` | `round-robin`（缺省）、`weighted-round-robin`、`fill-first` | 路由组加亲和键（第 8.3、9.5 节） |
| 缓存粘性 | 只经 CLIProxyAPI 的会话亲和（`ccs cliproxy pool --enable`） | `stays=auto`：上一次应答的缓存读加写至少 1,024 token，且在 5 分钟内；有 1 小时写入时粘住一小时 | `session-affinity`，缺省关闭；会话识别的优先级是各客户端的会话头、`prompt_cache_key`、会话 ID、首条消息摘要；绑定保留 1 小时，子会话继承父会话的凭据 | 由缓存账本按 TTL 与成本模型决定（第 9.5、9.10 节） |
| 格式转换 | 经本地 Anthropic 兼容代理，把 Claude Code 接到 OpenAI 兼容的提供方 | OpenAI Chat、OpenAI Responses、Anthropic Messages、Gemini 之间互转 | OpenAI、Gemini、Claude、Codex 之间互转 | Anthropic 与 OpenAI 两种入口，经统一消息模型转换（第 6.1、8.1 节） |
| 用量 | 合并 Claude 本地日志、CCS 实例与 CLIProxyAPI 的统计；缓存不分读写 | token、缓存读写（5 分钟与 1 小时分列）、费用，可导出 OTLP | v6.10 起不内置统计，v8 有可选的用量队列 | 统一用量字段，带写入归因（第 6.6、9.10 节） |
| 伪装 | OAuth 档案沿用 CLIProxyAPI 的设置 | 不伪装：订阅的 Claude 请求就是 Claude Code 自己发的 | 对非 Claude Code 客户端缺省开启“Claude Code 伪装” | 不做（第 7.1 节） |
| 预热 | — | 每天定时为每个账号发一个极小请求，提前开始 5 小时额度窗口 | — | 本版不做（第 15 章 Q-09） |

quizs 借鉴的是 magpie 的“按缓存价值决定粘不粘”、CLIProxyAPI 的会话识别优先级与“子会话继承父会话账号”。凭据管理和伪装这两项，三者的做法 quizs 都不采用。

## 9. 缓存设计

### 9.1 现状与目标

本机 `.agent/mailbox/turns/` 下全部回合的用量统计（2026-10-22）。命中率按“缓存读取 ÷（未缓存输入 + 缓存读取 + 缓存写入）”计算：

| 回合 | 载体 · 模型 | 回合内缓存命中率 |
| --- | --- | ---: |
| 规划工人 | claude · Opus 5.5 | 97% |
| 门禁、审核（第 36 轮之前） | claude · Sonnet 5.5 | 96%—97% |
| 执行端 attempt | pi · step-5-preview | 97% |
| 门禁（现行） | pi · step-5-preview | 95% |
| 协调人（现行） | pi · qwen3.7-plus | 73% |
| 合同端（含第 46 轮之前的 qwen） | pi · GLM-5.3 | 54% |
| 审核端（现行） | pi · GLM-5.3 | 27% |

由此看到三个问题：

1. **回合内**：Claude Code 自己能做到 96%—97%，pi 接 step 也有 95% 以上；缺口集中在 GLM 与 qwen。偏低的原因还没定：可能是用量上报口径不同，也可能是端点本身（智谱的 Anthropic 兼容端点有用户报告缓存异常，见第 9.4 节）。Q1 阶段用 quizs 的适配器实测区分。
2. **跨回合**：TT 的回合间隔大多在 5 到 60 分钟之间。规划回合的中位时长是 27 分钟，执行端 attempt 约 28 分钟；协调人每次被唤醒的间隔，就是工人一个回合的时长。缺省的 5 分钟 TTL 在回合之间必然过期。
3. **冷写入**：每封信起一个新进程、返工开新会话、上下文重组，都会让前缀整段重写。

目标（G4）：

| 场景 | 目标 |
| --- | --- |
| 回合内 | provider 支持缓存时，缓存读取占全部输入 95% 以上 |
| 同一会话续接（协调人被唤醒、同阶段重试） | 首个请求命中 L0—L3 |
| 返工的新会话 | 首个请求命中 L0—L2 |
| 同一角色的不同任务 | 首个请求命中 L0—L1 |
| 每次缓存写入 | 都能在缓存账本里归因（第 9.10 节） |

### 9.2 三层缓存

| 层 | 是什么 | 谁控制 | 寿命 |
| --- | --- | --- | --- |
| 远端 prompt cache | provider 按前缀缓存（Anthropic 显式断点、OpenAI 自动前缀、Gemini 显式缓存对象等） | provider；quizs 通过请求的形状与路由影响它 | TTL 以内；按组织、工作区或账号，以及模型隔离 |
| 缓存账本 | 本地记录每段前缀写在哪个账号、何时写入、预计何时过期、读写了多少 | quizs | 本地 SQLite，长期保存 |
| 本地内容缓存 | 按内容摘要缓存文件读取、仓库索引、token 计数、确定性子查询的结果 | quizs | 本地对象库，内容变了自然失效 |

“订阅的缓存更持久”主要靠前两层：远端缓存能不能命中、能活多久，取决于请求字节是否稳定、路由是否固定、TTL 是否选对；账本让这些决定有数据可依，而不是凭感觉。

### 9.3 前缀工程

prompt cache 是前缀匹配：前缀里任何一个字节变了，它之后的缓存全部失效。渲染顺序是 `tools`、`system`、`messages`。所以第 3.2 节的五层前缀，就是按稳定性从高到低排好的顺序。

字节稳定规则：

1. 结构化内容（工具 Schema、合同 JSON 等）一律用 JCS（RFC 8785，`@themis/base` 的 `jcs`）规范化：对象键排序，数字与字符串按固定规则编码，不依赖运行时的键顺序。`pyjson` 只用来复算 Python 内核写出的摘要，不用于新的请求字节。
2. 工具按名字排序；描述与 Schema 冻结并带版本。
3. L0—L2 里不出现时间、日期、绝对路径、进程号、随机 ID、会话 ID；需要告诉模型的放进 L4。
4. 路径统一写成仓库相对路径与正斜杠；换行统一为 LF；文本不做隐式的 Unicode 归一化（上位规范 §4.2）。
5. 角色模板只代入稳定值。“条件成立就多拼一段”的写法会制造多份前缀，改成固定结构。
6. 同一条路由固定模型、thinking 配置与 effort。要改 effort，用 provider 支持的“逐消息 effort”机制，或者开新会话。
7. 会话中途不增删工具、不改顶层 `system`；动态指令用对话中的 system 消息（第 3.2 节）。

代码审查时要找的静默失效：

| 写法 | 为什么破坏缓存 |
| --- | --- |
| 系统提示里拼接 `new Date()`、`Date.now()` | 前缀每次都变 |
| 前部内容里出现 `crypto.randomUUID()`、请求 ID | 每个请求都独一无二 |
| `JSON.stringify` 未规范化、遍历 `Set` 或 `Map` 生成内容 | 序列化顺序不确定，字节不同 |
| 把会话 ID、用户名拼进系统提示 | 每个会话一份前缀 |
| 按开关条件拼接系统提示段落 | 每种开关组合一份前缀 |
| 每次调用按条件生成不同的工具列表 | 工具排在最前面，什么都缓存不住 |

验证方法：同一逻辑输入在两个独立进程里渲染，请求字节必须完全相同（CI 测试）；每个角色模板保存一份黄金样本，渲染结果变化时测试失败，迫使改动者确认这次变化是有意的。

### 9.4 断点与 TTL 策略

**Anthropic**（显式断点，每个请求最多 4 个）：

| 断点 | 位置 | TTL |
| --- | --- | --- |
| 1 | L1 末尾，即工具定义加角色系统提示 | 1 小时：同一角色在一小时内多半会再次用到 |
| 2 | L2 末尾，即项目规则加任务材料 | 1 小时 |
| 3 | 会话尾部，用自动断点，随对话后移 | 按间隔选：工具循环内用 5 分钟；预计下一次续接在 5 到 60 分钟之后时用 1 小时 |
| 4 | 长回合的中间断点 | 一个回合追加超过约 15 个位置时插入，避免 20 个位置的回看窗口找不到上一个缓存 |

约束：长 TTL 的断点必须排在短 TTL 之前；自动断点占用 4 个名额中的一个；会话尾部选 1 小时时，前面的显式断点也必须是 1 小时。

**TTL 的选法**按官方指南，看“共享同一前缀的两次请求的启动间隔”：

| 启动间隔 | TTL |
| --- | --- |
| 5 分钟以内（连续的工具循环） | 5 分钟：每次请求都会续期，更便宜 |
| 5 到 60 分钟（回合之间、等工人交付） | 1 小时：只有这个区间值得付双倍写入价 |
| 60 分钟以上（等站主回复、下游阶段很长） | 两者都没用：按计划保温（第 9.7 节），或者接受一次冷写入 |

quizs 用缓存账本的历史间隔，加上 TT 的状态（例如协调人的下一次唤醒时间约等于当前工人回合的预计时长）估计这个间隔。

**成本模型**：按注册表里该模型的价格倍数计算，不用固定规则。基础价为 1 时，5 分钟写入 1.25、1 小时写入 2、读取 r（多数模型 0.1，Claude Opus 5.5 为 0.05，Claude Fable 5.1 为 0.025）。在 r = 0.1 时，5 分钟 TTL 两次请求就回本，1 小时 TTL 要三次。读取越便宜，回本点越低；对 Fable 5.1 这类模型，官方指南指出“在 5 分钟 TTL 下用 `max_tokens: 0` 保温”通常比 1 小时 TTL 更省。quizs 对每段前缀分别估算“1 小时写入”“5 分钟加保温”“接受冷写入”三种方案的期望成本，选最低的一个，并把决定与依据记进账本。

**其他 provider**：

2026-10-21 按各家官方文档核对。价格倍数以注册表为准，这里只用来说明量级：

| provider | 缓存方式 | 最小长度（token） | 保留时长 | 读取价（相对未命中输入） | quizs 的做法 |
| --- | --- | --- | --- | --- | --- |
| OpenAI（GPT-5.6 起） | 自动前缀缓存。隐式断点在最近一条消息末尾，另可加显式断点 `prompt_cache_breakpoint`，每个请求最多写 4 个断点；`prompt_cache_options.prewarm` 可不出输出地预热 | 1,024 个可见输入 | `prompt_cache_options.ttl` 缺省 `30m`。指南写 Responses API 可设 `12h`，API 参考只列 `30m`，两处不一致 | 读 0.1 倍；写 1.25 倍（30m）或 2.5 倍（12h） | L1、L2 末尾放显式断点；TTL 按本节的间隔规则选；`12h` 等 Q1 实测可用再启用 |
| OpenAI（GPT-5.5 及更早） | 自动前缀缓存。GPT-5.5 每 2,048 token 一个隐式断点，不支持显式断点；`prompt_cache_key` 影响路由 | 随请求设置变化 | `prompt_cache_retention`：`in_memory`（闲置 5 到 10 分钟清除，最长 1 小时）或 `24h`；GPT-5.5 只支持 `24h` | 按模型的缓存价，没有写入费 | 回合间隔可能超过 10 分钟的角色用 `24h`；`prompt_cache_key` 见第 9.5 节 |
| Gemini API | 隐式缓存（2.5 及以后缺省开启，不保证节省）；显式缓存对象 CachedContent（只支持 Gemini 3 与 2.5，Gemini 4 Argon 起不支持） | 隐式：2,048 到 4,096，按模型；Vertex AI 文档的数字不同 | 隐式：未公开；显式：缺省 1 小时，可任意设 | Vertex AI 文档写折扣 90%；显式缓存另按小时收存储费 | 默认靠隐式缓存：大而稳定的内容放前面，短时间内发相似前缀。显式缓存只在 L0—L2 很大、复用次数可以预测时用，存储费计入成本模型 |
| DeepSeek | 磁盘缓存，自动。按“缓存前缀单元”整单元匹配：每个请求在用户输入末尾、模型输出末尾各产生一个单元 | 未公开 | 通常几小时到几天内清除，尽力而为 | 2% 到 3% | 固定的 `user_id`（第 9.5 节）；Anthropic 兼容端点忽略 `cache_control`，不发；保温没有意义 |
| 智谱 GLM（标准 API） | 隐式，自动 | 无硬阈值，建议重复前缀在 500 以上 | 未公开 | GLM-5.3：命中 2 元、输入 8 元（每百万 token），即 25%。缓存文档另写“通常 50%”，两处不一致；缓存存储费限时免费 | Q1 分别实测 OpenAI 兼容端点与 Anthropic 兼容端点，选命中率高的一个。Anthropic 兼容端点有用户报告：追加式对话的相邻回合缓存读取为 0，从不返回写入数（智谱反馈 issue #354、#411，官方未回复）。TT 合同端、审核端的低命中率（第 9.1 节）先从这里查 |
| 阿里百炼 | 隐式（自动，不能关）与显式（`cache_control: {"type":"ephemeral"}`）二选一。显式最多 4 个标记，向前回看 20 个块，工具定义上的标记被忽略；Responses API 另有 Session 缓存 | 1,024；智谱部署的 GLM、稀宇部署的 MiniMax 为 512 | 隐式：不定期清理；显式：5 分钟，命中后重置 | 隐式命中约 20%；显式创建 125%、命中 10% | 用显式缓存时，断点只能放在消息里：第一个断点放在 L2 末尾，L0、L1 随它一起缓存 |
| 阶跃 StepFun | 自动，超过 256 token 启用，以 256 token 为单元做前缀匹配 | 256 | 未公开；按 LRU 淘汰，高峰期更容易被逐出 | step-5-preview：命中 0.70 元、未命中 7 元，即 10%（2026-10-14 起由 0.35 元调为 0.70 元） | 保持前缀稳定即可。TT 现用的 step-5-preview 回合内命中率已在 95% 以上 |
| Kimi | 自动，只有 kimi-k3 支持写入。Chat 与 Responses 用 `prompt_cache_options: {"mode":"implicit","ttl":...}`；Messages 端只认顶层 `cache_control` | 未公开（按块存储） | `5m` 或 `1h`，首次写入时锁定，命中按原 TTL 续期；两种 TTL 的缓存互不共享 | 命中 10%；1 小时写入为 2 倍 | 同一亲和键固定一种 TTL，不在两种之间来回换 |
| MiniMax | 自动；前缀顺序为工具、system、消息 | 512 | 未公开 | M3.1-Flash 10%，M3 20% | 保持前缀稳定；保留时长未知，不做保温 |

两条通用规则：

- **第三方的 Anthropic 兼容端点不能照搬 Anthropic 的断点策略**。它们对 `cache_control` 的处理各不相同：DeepSeek 忽略，阿里百炼只认消息里的标记，Kimi 只认顶层的。适配器按注册表的 `cache.mode` 发送。
- **文档之间的矛盾在 Q1 阶段实测**：OpenAI 的 `12h`、Gemini 的最小长度、智谱的命中价。实测结果写回注册表（第 15 章 Q-11）。

### 9.5 账号粘性与路由

缓存按组织与工作区隔离（Anthropic 的 Claude API；Bedrock 与 Google Cloud 只按组织），并按模型隔离，从不跨组织共享。所以：

- **亲和键** = 摘要（provider、模型、L0 摘要、L1 摘要、L2 摘要）。L3 属于会话自己。
- 亲和键相同的请求固定到同一个账号与工作区。只要账本估计“留在原账号的缓存价值”大于切换的收益，就不切换（例如原账号要限流等待很久，切换才划算）。
- 账号失效或限流导致切换时，记成一次“冷写入”，原因写进账本。
- 不把同一前缀分散到多个账号或工作区做负载均衡。官方文档专门提醒：同一提示的流量分散到多个工作区，会各写各读，命中率因此变低。
- **`prompt_cache_key`**（OpenAI；GPT-5.6 之前会影响路由）：由亲和键加子代理编号派生。OpenAI 建议每个 key 合计每分钟约 15 个请求以内，超过会溢出到别的机器，命中率下降。magpie 有用户报告，同一对话的并发子代理共用一个 key 之后命中率下降（issue #2937）。GPT-5.6 起路由自动，key 只用于分账与防止跨用户的命中探测，quizs 仍按同样规则派生。
- **DeepSeek 的 `user_id`** 用于隔离缓存：每个安装或每个 TT 项目固定一个值。按会话或按请求变化，会让 L0—L2 无法跨会话共享。
- **Kimi** 的两种 TTL 互不共享缓存：同一亲和键固定一种 TTL。
- **magpie 的规则可以作为起点**：上一次应答的缓存读加写至少 1,024 token、且在 5 分钟以内，就留在原账号；有 1 小时写入时，留一小时（第 8.7 节）。quizs 用账本里的 TTL 与成本模型代替这两个固定阈值。

### 9.6 会话持久与续接

- 续接时从内容寻址对象重建逐字节相同的前缀（第 3.3 节），这是跨进程、跨重启命中缓存的前提。quizs 退出后会话仍能续接；缓存还在不在，取决于 TTL，账本记录了预计的过期时间。
- TT 中常见的续接：协调人每次被唤醒（同一会话，按主任务划分）；同一阶段内的格式重试；超时作废后的重开（上位规范 §6.9）。
- 返工开新会话（上位规范 §6.9），但 L0—L2 逐字节不变，所以新会话的首个请求仍命中这三层。
- 路径 B（驱动官方 `claude` 程序）：保持同一工作目录与会话 ID（`--resume`）；加 `--exclude-dynamic-system-prompt-sections`；订阅在额度内时主对话缺省 1 小时 TTL；改用 API key 时可设 `CLAUDE_CODE_PROMPT_CACHE_TTL=1h`。

### 9.7 保温与预热

- **机制**：Anthropic 的 `max_tokens: 0` 请求会写入或续期缓存，并立即返回，不产生输出 token，只按缓存写入或读取计费。断点要放在与真实请求共享的最后一块上，不能放在占位消息上；thinking 与 effort 的设置要与真实请求一致。它不能与流式、`thinking.type: "enabled"`、结构化输出、强制工具选择同用，也不能放进批处理。OpenAI 的对应机制是 GPT-5.6 起的 `prompt_cache_options.prewarm: true`，按写入价计费。
- **值得保温的情形**：下一次使用的时间可以预测（例如 TT 调度器知道审核会在战后门禁交付后立即开始）；间隔在 5 到 60 分钟之间；前缀够大；按第 9.4 节的成本模型，保温比 1 小时写入或冷写入更省。
- **不值得的情形**：请求本来就连续（间隔不到 5 分钟）；前缀很小或低于最小可缓存长度；前缀每次都不同；为许多可能用不上的前缀做投机性保温。
- **策略**：缺省关闭；按路由显式开启；设每日预算上限；只在账本预测 TTL 内再次使用的概率超过阈值时才保温；每次保温都记录成本，以及后来有没有被真正用上，用来校正预测。
- **与 pi 的区别**：pi 也有保温器，在 TTL 用到 90% 时重放请求，估计能省 0.05 美元以上才发。quizs 按 TT 的调度预测决定保不保，并在账本里记每次保温最后有没有用上。
- magpie 的“每日预热 5 小时窗口”是提前启动订阅的用量计时窗口，与 prompt cache 无关，不在本版范围内（第 15 章）。

### 9.8 并发与扇出

缓存条目要等第一个响应**开始流式输出**之后才能被读取。前缀相同的 N 个并发请求，每个都要付全价写入。所以：

- 有两个以上亲和键相同的请求将要同时开始时（例如 TT 的并行 runner 同时启动同一个角色，或者子代理扇出），先发一个，等它的第一个流式 token 到达，再放行其余的。
- TT 的不同任务只共享 L0—L1（同一角色），能错开的就按“首 token 之后再放行”错开。
- 并发的子代理各用自己的 `prompt_cache_key`（第 9.5 节），不共用一个 key。

### 9.9 压缩、子任务与 thinking

- 子任务原样复用父级的 `tools`、`system` 与 `model`（第 3.5 节）。
- 压缩会让 L3 失效，只在必要时、在回合边界做（第 3.4 节）。
- 只追加：不删除逐回合的提醒；provider 支持时用“只在下一回合显示”的 system 消息，否则保留之前的文本块。
- thinking 与 effort 按路由固定。改动会让消息缓存失效，在某些模型上连工具与系统提示的缓存也失效。
- 图片的增删会让消息缓存失效；需要看图时，尽量在会话早期一次给齐。

### 9.10 缓存账本

| 字段 | 说明 |
| --- | --- |
| `prefix_digest`、`layer` | 到某一层为止的累积前缀摘要，以及层号 |
| `provider_ref`、`model_id`、`account_id`、`workspace` | 缓存的隔离维度 |
| `ttl`、`tokens` | TTL 与前缀的 token 数 |
| `first_written_at`、`last_written_at`、`last_read_at`、`expected_expire_at` | 时间点 |
| `writes`、`reads`、`write_tokens`、`read_tokens` | 计数 |
| `est_cost_saved` | 按注册表价格倍数估算的节省 |
| `last_write_reason` | `new_content`、`ttl_expired`、`prefix_changed`、`account_switched`、`model_changed`、`compaction`、`unknown` |
| `last_miss_diagnosis` | provider 给出的未命中原因，例如 Anthropic 缓存诊断返回的 `cache_miss_reason` |

写入的归因：把本次请求每一层的前缀摘要，与同一会话、同一账号的上一个请求比较。前缀没变、但距上次读取已超过 TTL，记 `ttl_expired`；第 k 层的摘要变了，记 `prefix_changed`，并指出是哪个组成部分变了；账号不同，记 `account_switched`。Anthropic 还提供缓存诊断：请求里带上一个响应的 ID（`diagnostics.previous_message_id`），响应会说明前缀在哪里分叉（模型、系统提示、工具还是消息），quizs 把它记进 `last_miss_diagnosis`。

账本的用途：选 TTL、决定是否保温、解释每次写入、驱动用量页、在命中率回退时报警。

### 9.11 TT 调度配合

- quizs 向 TT 内核提供“缓存温度”查询：某个角色、某个任务的前缀还剩多少 TTL。调度器在几个就绪回合之间选择时，优先选前缀即将过期的那个。
- 同一任务的相邻阶段尽量在 TTL 内接着跑：JEV 紧跟上游交付（现行已是这样），一审紧跟战前门禁与 JEV；工人回合预计不到 60 分钟时，保持协调人会话的缓存。
- 等站主回复这类时长不定的等待，不保温，让缓存自然过期。
- 每个任务结项时报告缓存命中率、写入归因与估算节省，并入 TT 的用量统计。

### 9.12 指标与诊断

- **命中率**按请求、回合、会话、角色、账号分别统计。
- **健康循环的特征**：缓存读取逐回合增长；每次写入约等于上一回合新增的内容；未缓存部分只是尾部。如果每次写入都接近整段对话的大小，说明前缀在断点之前被改写了。
- **回归测试**：每个支持缓存的 provider，在 CI 里断言“第二次相同的请求有缓存读取”。缓存失效最常见的形态是悄悄回退：请求照常成功，只是账单变高。
- **报警**：某角色的命中率比基线低出阈值；或者写入量突然接近整段上下文。
- **排查命令**：`quizs cache explain <会话>` 列出每个请求的读、写与归因；对 Anthropic 附上缓存诊断结果。

### 9.13 本地内容缓存

- **文件读取**：按 blob 摘要缓存（上位规范 §4.3 的不可变对象），重复读取不再碰磁盘。这一层省的是 I/O，不是模型 token。省模型 token 靠第 4.5 节：大输出只回送摘要与引用。
- **仓库索引**：文件清单、符号索引按 manifest 摘要缓存，供 `fs_list` 与 D-01 的 `fs_search` 快速回答。
- **token 计数**：按（内容摘要、模型的分词器）缓存。
- **确定性子查询**：对输入完全相同的纯函数类调用（例如同一题库、同一输入的 JEV 问答；对某个摘要固定的文件做摘要）可以复用结果。必须按调用类型显式开启，键是（模型、参数、输入摘要）。复用的结果在记录里标明“复用自哪次调用”，不能冒充一次新的调用，因为 TT 把这些结果当作证据。有副作用的工具调用、创作性的生成一律不缓存。

## 10. 与 TT 的集成

### 10.1 worker 模式

`quizs worker run --launch-fd <N>` 实现上位规范第 8 至 10 章：经继承的句柄兑换一次性票据，取得启动 manifest；工具调用全部经内核 broker；以 terminal `mail_send` 完成终结交割；心跳与期限由内核单调时钟控制；回合结束时上报用量与审计字段（第 10.5 节）。这一形态要等 TT 内核实现第 8 章的协议之后才能启用（TT 迁移计划的第 ⑤ 步）。

### 10.2 过渡期：被现行 hub 调用

协议就绪之前，quizs 以无头模式接入现行 hub，与 hub 现在调用 `claude` 和 `pi` 的方式相同：`kit_hub.py` 增加一个 quizs 适配器，按回合启动 `quizs -p --output-format stream-json`。为了让内核的回合审计比对 pi 更完整，quizs 的事件流提供：

- `init` 事件：实际装载的工具清单及其摘要、MCP 服务器（缺省为空）、装载的记忆与规则文件（缺省为空，装了就带摘要）、请求的模型、档位的要求值与映射值、注册表版本、合规状态。
- `result` 事件：统一口径的用量（含缓存读写明细）、费用及其来源、终止原因、思考档位三值。

交付仍用现行的 JSON 交付块（上位规范 §9.6），直到 worker 模式可用。

### 10.3 替换 pi 的顺序

| 顺序 | 角色 | 理由 |
| --- | --- | --- |
| 1 | 协调人（2026-10-22 起从百炼编程套餐的 qwen 换到 `minimax/MiniMax-M3.1-Flash`） | 回合短、只读、风险最低。迁到 quizs 之前先确认 MiniMax key 的计费方式（Q-13） |
| 2 | 合同端、审核端（2026-10-22 起从第三方中转的 GLM-5.3 换到 MiniMax-M3 与 MiniMax-M3.1-Flash） | pi 的档位降级与低缓存命中原先集中在这里；迁之前同样先确认 MiniMax key 的计费方式（Q-13） |
| 3 | 规划工人（现为 Opus 5.5，经 `claude`） | 取决于第 7.2 节选路径 A 还是路径 B |
| 4 | 门禁端、执行端（现为 step-5-preview） | 命令角色；等执行域满足上位规范第 11 章的 STRICT 要求之后再迁 |

每迁一个角色，都要用一个完整的切片对比迁移前后：交付质量、回合数、耗时、缓存命中率、费用。

### 10.4 共享包

见第 2.4 节。`@themis/base` 与 `@themis/contracts` 由 TT 的迁移计划维护。quizs 要加的子模块（`jcs`、`sqlite`、`objects`）与上位规范的 Schema，接口以上位规范第 4、7、8、10、12 章为准。任何一方要改共用的接口，都同时修订另一方的文档。

迁移期间 TT 内核仍是 Python。quizs 与内核之间只经命令行、文件与上位规范的协议交互（第 10.1、10.2 节），不跨语言调用函数。

### 10.5 审计字段

| 字段 | 内容 |
| --- | --- |
| 工具 | 实际提供给模型的工具清单与其摘要 |
| 上下文来源 | MCP 服务器、记忆与规则文件，各带摘要；没有就明确为空 |
| 模型 | 请求的模型、上游回报的实际模型 |
| 档位 | `requested_level`、`mapped_level`、`effective_level`、`verification_status` |
| 用量 | 每次请求的统一用量字段（第 6.6 节），含缓存读写 |
| 费用 | 金额与来源（`provider_reported`、`estimated`、`unknown`） |
| 工具调用 | 次数、名称、被拒的调用及原因 |
| 缓存 | 每次写入的归因（第 9.10 节） |

## 11. 存储

- **SQLite** 存会话、请求与响应的摘要引用、工具调用、账号、注册表、缓存账本、用量、保温任务、网关客户端。启动时读回 `sqlite_version()`，低于 3.51.3 就拒绝运行；权威表用 WAL 与 `synchronous=FULL`（上位规范 §7.1）。
- **内容寻址对象**：请求与响应的规范对象、大工具输出、会话导出，路径为 `objects/sha256/<摘要>`，先写临时文件、校验摘要、再不覆盖地发布（上位规范 §4.3）。
- **目录**：用户数据目录下的 `quizs/`（Windows 为 `%LOCALAPPDATA%`，macOS 为 `~/Library/Application Support`，Linux 为 `$XDG_DATA_HOME`），按项目分子目录；不放进仓库。
- **保留**：会话记录缺省保留 30 天（与 Claude Code 的 `cleanupPeriodDays` 缺省一致），可配置；缓存账本与用量长期保留。

## 12. 安全与隐私

- 凭据只在系统凭据库里，从不写进日志、会话记录或诊断包；日志与诊断经 `@themis/base` 的 `secrets` 脱敏。
- 不读取其他应用的凭据，不做账号自动发现（第 6.4 节）。
- 网关只监听本机回环地址，按客户端发令牌，校验 `Host`，不开 CORS（第 8.2 节）。
- MCP 服务器只从显式配置加载；项目级配置要经用户信任确认。
- 缺省没有遥测；将来若加，必须用户主动开启，并且不含提示词、响应、路径与凭据。
- 会话记录属于敏感数据，只存本机；导出时脱敏。
- TT 模式下，quizs 不把自己的凭据传给工具子进程；命令的环境由执行域从空白白名单构造（上位规范 §11.3）。

## 13. 命令行接口

```text
quizs                                   交互模式
quizs -p "<提示>" [--output-format text|json|stream-json] [--input-format stream-json]
      [--resume <会话> | --continue] [--fork-session] [--model <模型>] [--effort <档位>]
      [--allowedTools ...] [--disallowedTools ...] [--tools ...] [--max-turns N]
quizs worker run --launch-fd <N>        TT worker 模式
quizs bridge serve [--port <端口>] [--group <路由组>]
quizs auth login|logout|status [<provider>/<账号>]
quizs accounts list|add|remove|default
quizs models [--provider <provider>]
quizs registry show|verify [<provider>/<模型>]
quizs cache stats|explain <会话>|ledger|warm <会话>
quizs session list|show|resume|fork|export
quizs mcp list|add|remove
quizs doctor
```

命令行选项的名字与语义尽量和 Claude Code 保持一致，方便使用者迁移，也方便 TT 的适配器复用现有的启动参数逻辑。

## 14. 实施计划与验收

| 阶段 | 内容 | 出口条件 |
| --- | --- | --- |
| Q0：工作区与基础 | 在 TT 的 `ts/` 工作区里建 `@quizs/*` 包；`@themis/base` 补 `jcs`、`sqlite`、`objects`；`@themis/contracts` 补上位规范的 Schema；注册表格式 | 契约测试通过；SQLite 读回版本不低于 3.51.3；`jcs` 通过 RFC 8785 的测试向量 |
| Q1：Provider 核心与无头模式 | `anthropic`（API key）、`anthropic-compatible`、`openai-compatible` 适配器（先接 GLM、Step、Qwen）；统一消息模型；流式；用量与缓存字段归一；缓存层第一版（五层前缀、断点、TTL 选择、账本） | 每个 provider 通过“第二次相同请求有缓存读取”测试；字节稳定测试通过；GLM 的实测命中率与 pi 对比有结论 |
| Q2：TT 只读角色 | hub 兼容的无头输出；`kit_hub.py` 增加 quizs 适配器；协调人、合同端、审核端迁到 quizs | 一个完整切片在 quizs 上跑通；命中率、费用、回合数与 pi 对比 |
| Q3：官方 `claude` 程序适配与 MCP 服务器 | `claude-code` 适配器（`--resume`、`--mcp-config`、`--exclude-dynamic-system-prompt-sections`）；quizs 的 MCP 服务器 | 规划工人能在该适配器下运行，审计字段齐全，不接触任何 Claude 凭据 |
| Q4：本机网关 | `bridge serve`、路由组、账号粘性、透传、用量页 | Claude Code 与 pi 经网关使用 GLM、Step 通过契约测试；Anthropic 上游的 `cache_control` 透传测试通过 |
| Q5：worker 模式与命令角色 | TT 内核实现上位规范第 8 章后切到 worker 模式；执行域满足 STRICT 后迁门禁端与执行端 | 上位规范第 10 章的七工具契约测试通过；命令角色的负面测试通过 |
| Q6：交互终端与其余功能 | 交互界面、hooks、子代理、技能等 | 与 Claude Code 对应功能的行为测试 |

每个阶段都沿用 TT 的做法：变更有测试，关键逻辑有变异检验，结论写进进度记录。

## 15. 开放问题

| 编号 | 问题 | 需要谁决定 |
| --- | --- | --- |
| Q-01 | （已解决）Bun 内置的 SQLite 是否不低于 3.51.3：TT 实测 Bun 1.4.2 内置 3.53.2，满足 | — |
| Q-02 | Claude 走路径 A（API key，含订阅附带的 API 额度）还是路径 B（驱动官方程序）；规划工人要不要迁 | 用户 |
| Q-03 | 第 7.3 节里“未核实”的订阅，哪些值得逐家核实并接入 | 用户 |
| Q-04 | 要不要统一各角色的工具定义，以便跨角色共享 L0。这样能多命中一层，但违背最小权限（上位规范 §5.1）。建议不统一 | 用户 |
| Q-05 | 设计待决项 D-01：只读内容搜索工具 `fs_search`（上位规范 §10.10） | 用户 |
| Q-06 | 保温的每日预算上限与默认策略 | 用户 |
| Q-07 | 过渡期 hub 兼容输出：沿用 Claude Code 的 stream-json 结构，还是贴近 pi 的 `--mode json` | 建议沿用 Claude Code 的结构 |
| Q-08 | 交互终端是否第一版就做 | 用户 |
| Q-09 | 是否提供 magpie 那种“每日预热 5 小时窗口”的功能 | 用户；需先核实各家条款 |
| Q-10 | （已答复，2026-10-22）两者用的都是编程套餐的额度。影响见第 7.3、10.3 节 | — |
| Q-11 | 各家缓存文档之间的矛盾：OpenAI 的 `ttl: "12h"`、Gemini 的最小长度、智谱的命中价（第 9.4 节） | Q1 阶段实测 |
| Q-12 | （已答复，2026-10-22）`token/qwen3.7-plus` 是阿里百炼 Coding Plan。协调人换到 `bb/step-5-preview` | — |
| Q-13 | 两个套餐对无人值守调用都没写禁止条款，但都有保留：(1) MiniMax 的 key 是 M Plan 订阅还是按量。M Plan 定位个人交互式，官方建议生产环境用按量，M3 是否在套餐内也没写明。(2) StepFun Step Plan（`cc-switch-step-fun`，门禁端、执行端在用）定位非生产，超限时可能被切换模型，要不要发邮件要书面确认 | 用户 |

## 16. 参考资料

外部资料（2026-10-21 至 22 核验）：

| 编号 | 来源 | 用途 |
| --- | --- | --- |
| E01 | [How Claude Code works](https://code.claude.com/docs/en/how-claude-code-works) | 主循环、上下文满时的处理、子代理、checkpoint |
| E02 | [Tools reference](https://code.claude.com/docs/en/tools-reference) | 内置工具与并行规则 |
| E03 | [Permissions](https://code.claude.com/docs/en/permissions)、[Permission modes](https://code.claude.com/docs/en/permission-modes) | 权限模式与规则语法 |
| E04 | [Hooks](https://code.claude.com/docs/en/hooks) | hooks 事件与协议 |
| E05 | [Settings](https://code.claude.com/docs/en/settings)、[Memory](https://code.claude.com/docs/en/memory) | 设置层级、记忆与 AGENTS.md |
| E06 | [Sessions](https://code.claude.com/docs/en/sessions)、[Headless](https://code.claude.com/docs/en/headless)、[CLI reference](https://code.claude.com/docs/en/cli-reference) | 会话、无头模式、命令行选项 |
| E07 | [Prompt caching（Claude Code）](https://code.claude.com/docs/en/prompt-caching) | Claude Code 的缓存排序、TTL 规则与失效操作 |
| E08 | [LLM gateway protocol](https://code.claude.com/docs/en/llm-gateway-protocol) | 网关的透传要求 |
| E09 | [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) | 订阅凭据的使用条款 |
| E10 | [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)、[Agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop) | Agent SDK 的循环与授权说明 |
| E11 | [Prompt caching（API）](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) | 断点、TTL、价格倍数、最小长度、失效规则、预热 |
| E12 | [Cache diagnostics](https://platform.claude.com/docs/en/build-with-claude/cache-diagnostics) | 未命中原因诊断 |
| E13 | [Rate limits](https://platform.claude.com/docs/en/api/rate-limits) | 缓存读取与限速 |
| E14 | [Use the Claude Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)、[API credits for subscribers](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers) | 订阅附带的 API 额度 |
| E15 | [magpie](https://github.com/yetone/magpie/wiki) | 订阅接入、路由组与缓存粘性 |
| E16 | [Prompt caching（OpenAI 指南）](https://developers.openai.com/api/docs/guides/prompt-caching)、[Responses create（API 参考）](https://developers.openai.com/api/reference/resources/responses/methods/create) | 自动缓存、断点、TTL、预热；两页对 `12h` 的说法不一致 |
| E17 | [Sign in with ChatGPT：ChatGPT plan usage](https://developers.openai.com/siwc/token-sharing-open-source)、[Codex 认证](https://learn.chatgpt.com/docs/auth) | ChatGPT 套餐额度的官方通道与限制；Codex 的两种登录 |
| E18 | [Gemini 缓存](https://ai.google.dev/gemini-api/docs/generate-content/caching)、[Vertex AI context cache](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/context-cache/context-cache-overview) | 隐式与显式缓存；两处最小长度不一致 |
| E19 | [DeepSeek KV cache](https://api-docs.deepseek.com/guides/kv_cache)、[DeepSeek Anthropic API](https://api-docs.deepseek.com/guides/anthropic_api) | 磁盘缓存、`user_id` 隔离；兼容端点忽略 `cache_control` |
| E20 | [智谱 上下文缓存](https://docs.bigmodel.cn/cn/guide/capabilities/cache)、[智谱 价格](https://docs.bigmodel.cn/cn/guide/start/pricing) | 隐式缓存与命中价 |
| E21 | [阿里百炼 上下文缓存](https://help.aliyun.com/zh/model-studio/context-cache) | 隐式与显式缓存、标记规则 |
| E22 | [阶跃星辰 Prompt 缓存](https://platform.stepfun.com/docs/zh/guides/developer/prompt-cache)、[价格](https://platform.stepfun.com/docs/zh/pricing/details) | 自动缓存与命中价 |
| E23 | [Kimi Context caching](https://platform.kimi.ai/docs/guide/context-caching) | TTL 锁定与参数 |
| E24 | [MiniMax Prompt caching](https://platform.minimax.io/docs/api-reference/text-prompt-caching) | 自动缓存、最小长度 |
| E25 | [GitHub Copilot 支持 OpenCode](https://github.blog/changelog/2026-01-16-github-copilot-now-supports-opencode/)、[Copilot SDK](https://github.com/github/copilot-sdk)、[ACP server](https://docs.github.com/en/copilot/reference/acp-server) | Copilot 订阅的官方接入方式 |
| E26 | [Gemini CLI 条款](https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md)、[Gemini CLI FAQ](https://geminicli.com/docs/resources/faq/)、[Antigravity 条款](https://antigravity.google/terms) | 禁止第三方复用 OAuth |
| E27 | [GLM Coding Plan 支持的工具](https://docs.bigmodel.cn/cn/coding-plan/tool/others)、[GLM Coding Plan FAQ](https://docs.bigmodel.cn/cn/coding-plan/faq) | 工具白名单与禁止自建应用 |
| E28 | [阿里百炼 Coding Plan](https://help.aliyun.com/zh/model-studio/coding-plan) | 禁止 API 调用与自动化 |
| E29 | [Kimi Code 会员说明](https://www.kimi.com/en/help/kimi-code/membership-guide) | 第三方工具与真实身份标识 |
| E30 | [MiniMax M Plan FAQ](https://platform.minimax.io/docs/m-plan/faq) | Subscription Key 的适用范围 |
| E31 | [Claude 支持中心：登录说明](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account)、[Max 与 Team 的每月 API 额度](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-and-team-plans) | 第三方工具条款；订阅附带的 API 额度 |
| E32 | [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)（v8.0.38，`config.example.yaml`） | 路由、会话亲和、伪装选项 |
| E33 | [CCS](https://github.com/kaitranntt/ccs)（v8.10.0）、[CCS 文档](https://docs.ccs.kaitran.ca/) | 档案、OAuth 流程、pool 预设 |
| E34 | [magpie 源码](https://github.com/yetone/magpie)（v0.1.1318，`docs/reference.md`、`docs/subsystems/gateway-routing.md`）、[issue #2937](https://github.com/yetone/magpie/issues/2937) | 粘性阈值、会话识别、预热；共用 `prompt_cache_key` 的用户报告 |
| E35 | [pi](https://github.com/earendil-works/pi)（v1.4.0：`packages/ai/src/models.ts`、`anthropic-messages.ts`、`openai-responses.ts`，`packages/coding-agent/src/core/cache-warmer.ts`） | 档位映射、缓存断点、保温器、订阅请求头 |
| E36 | [智谱反馈 issue #354](https://github.com/zai-org/feedback/issues/354)、[#411](https://github.com/zai-org/feedback/issues/411) | Anthropic 兼容端点缓存异常的用户报告，官方未确认 |

E34 的 issue 与 E36 是用户报告，不是官方结论；文中引用时都已注明。

项目内部依据：

| 编号 | 位置 | 用途 |
| --- | --- | --- |
| I01 | `设计文档_修订完整版.md`（THEMIS-DESIGN-002 v2.1） | 上位规范 |
| I02 | `docs/themis-tally-3.0-r3-七端与信箱.md` | 七端 hub 的设计与 54 轮实跑记录 |
| I03 | `scripts/kit_hub.py`、`scripts/pi_dispatch.py` | 现行的回合启动、审计、用量与缓存记录 |
| I04 | `.agent/environment.md` | 工具链与模型 ID |
| I05 | `.agent/mailbox/turns/`、`.agent/runs/`（本机运行数据） | 第 0.4、9.1 节的统计 |
| I06 | `docs/themis-tally-3.0-ts迁移.md`（TT 的实现语言迁移计划 v1.1，提交 `0e697e3`） | 共用的 `ts/` 工作区、`@themis/*` 基础包、Bun 与 SQLite 的实测 |
