# 13 — 多会话通信架构（bridge / CCR v2 / SessionsV2）

> 本报告回答：**Claude Code 的多个会话之间如何通信**。
> 全部证据来自对 `claude.exe`（v2.1.308，win32-x64）的**只读**分析；分析前后 SHA-256 均为 `c9796ba22a9221586b36371b36f5b66198d66eb4badf6a4cf4a5f7b07becea53`，与 `official-manifest.json` 中 win32-x64 校验和一致 —— 原始样本未被修改，且**从未运行**（`executed: false`）。

---

## 13.0 一句话结论

**多个会话之间不存在本机管道/共享内存式的直连通信。每个会话以 "worker" 身份注册到 Anthropic 远程 bridge 后端，各端（surface：终端、Web、手机）通过挂载到同一 session 的 SSE 长连接收发带序号的帧，由后端中继；跨端交互（权限、钩子、对话框）走 RPC 式 `control_request`/`control_response`。** 会话协调、容量调度、工作心跳、设备信任全部经 HTTPS API 完成。

---

## 13.1 方法与证据分级

**方法**：对 `.bun` 节区域 C（48.3 MB 模块源码，见 `10-bun-payload-architecture.md`）做只读字节扫描定位字面量，再与 `modules/` 下按 `// @bun @bytecode` 定界符提取的 2 505 个模块逐一交叉验证（`grep -l`），最后回到二进制原文复核上下文。本报告所有引用均可在 `modules/m*.js` 中复现。

- **事实（Fact）**：二进制/提取模块中直接观察到的字符串、URL、字段名、枚举值。
- **推断（Inference）**：由事实推导的语义结论，标注依据与置信度。
- **未知（Unknown）**：客户端静态证据无法判定的服务端行为。

---

## 13.2 总体架构：三层 + 一个后端中枢

```
                    ┌──────────────────────────────┐
                    │   Anthropic bridge 后端       │
                    │   (api_base_url, /v1/code,    │
                    │    /v1/environments)          │
                    └───────────┬──────────────────┘
                                │ 中继 / 调度 / 存储
        ┌───────────────────────┼───────────────────────┐
        │ 层2: 会话表面           │ 层1: 环境/运行器        │ 层3: 宿主↔CLI
        │ (SessionsV2 SSE)       │ (bridge environment)   │ (stdio JSON-line)
        ▼                       ▼                       ▼
  CLI/Web/手机 surface     runner 进程              SDK host 进程
  - worker（会话本体）      - registerBridgeEnv       - spawn CLI 子进程
  - client（挂载端）        - pollForWork             - remote_tool_call
  - control RPC             - heartbeatWork           - remote_plumbing_call
  - 断线序号重放            - tool_host_advert        - control_cancel_request
```

- **层 1（环境/运行器）**：决定"哪台机器、哪个进程、以什么容量接哪些会话"。证据：`registerBridgeEnvironment` / `deregisterEnvironment` / `markEnvironmentOffline` / `pollForWork` / `heartbeatWork` / `acknowledgeWork` / `stopWork` / `mintResumeToken` / `reconnectSession`（`m1445_0x15055848f.js`）。
- **层 2（会话表面）**：决定"一个会话的哪些端看到什么、谁能回答什么"。证据：`SessionsV2Client`（`m1803_0x150c90006.js`）、`SSETransport` + `CCRClient`（`m1413_0x1504e3af1.js`）、表面中继策略（`m1856_0x150f3aec2.js`）。
- **层 3（宿主↔CLI 子进程）**：决定"SDK 宿主与 CLI 工作进程之间传什么"。证据：stdio 握手（`m1066_0x150158329.js`）、subtype 协议（`m0130/m0793/m1200/m1411/m1413/m1580/m1810/m1853`）。

---

## 13.3 层 1：环境 / 运行器（bridge environment）

### 13.3.1 注册与领活（Fact）

| 能力 | 端点 / 符号 | 模块 |
|---|---|---|
| 注册环境 | `POST /v1/environments/{envId}` | `m1445`, `m0205_0x14f025e4d.js` |
| 长轮询领活 | `GET /v1/environments/{envId}/work/poll?beta=true`（参数 `reclaim_older_than_ms`、`poll_interval_ms`，10 s 超时） | `m1445`, `m0205` |
| 认领/心跳/停止 | `POST /v1/environments/{envId}/work/{workId}/ack\|heartbeat\|stop?beta=true` | `m0205` |
| 工作统计 | `GET /v1/environments/{envId}/work/stats` | `m0205` |
| 重连会话 | `POST /v1/environments/{envId}/bridge/reconnect` | `m1445` |
| 归档 | `POST /v1/environments/{envId}/archive` | `m0205` |
| 观察全部会话 | `GET /v1/code/sessions/watch?include_trigger_sessions=true&exclude_tags=…`（`sessionsWatch`） | `m1445`, `m1457_0x15057dffc.js` |

### 13.3.2 Runner（自托管）面（Fact）

自托管 runner 另有独立端点族（`m0474_0x14f9af36b.js`）：

- `POST /v1/code/runners/self-hosted/runners/register`
- `GET /v1/code/runners/self-hosted/runners/{id}/poll`
- `GET /v1/code/runners/self-hosted/spawn-hints/poll`、`POST .../spawn-hints/nack`
- `POST /v1/code/runners/self-hosted/sessions/{id}/token`（`IssueSessionToken`）、`.../release`、`.../report-failure`
- `POST /v1/code/runners/self-hosted/deregister`、`.../pools…`

日志佐证：`[runner:api] POST /v1/code/runners/self-hosted/runners/register`、`[runner:api] NackSpawnHint`、`[runner:session] registerWorker attempt N`。

### 13.3.3 容量与调速（Fact）

- 会话上限：`maxSessions`（`hasRoom:()=>s.size<e.maxSessions`）。
- 轮询间隔三档：`multisession_poll_interval_ms_not_at_capacity=2000`、`multisession_poll_interval_ms_partial_capacity=2000`、`multisession_poll_interval_ms_at_capacity=600000`（ms）。
- 非独占心跳：`non_exclusive_heartbeat_interval_ms`（默认 0=关闭）；满容量时要求 `non_exclusive_heartbeat_interval_ms>0` 或 `multisession_poll_interval_ms_at_capacity>0` 之一成立（Zod refine）。
- 其他节流参数：`reclaim_older_than_ms=5000`、`session_keepalive_interval_v2_ms=120000`、`sse_connect_timeout_ms=30000`（须 0 或 ≥20000）、`watch_connected_poll_interval_ms=60000`、`watch_fallback_poll_interval_ms=30000`、`watch_session_end_window_ms=600000`。

**推断（Inference，高置信）**：bridge 采用"容量感知的自适应轮询"——有空位时 2 s 级轮询，满容量退到 10 min 级心跳，用 `watch_*` 面做兜底观察，避免满负载时的无效请求。

### 13.3.4 工具宿主广告（Fact）

`tool_host_advert`：环境向 bridge 声明自己能否托管 tool server（`{kind:"advertise", advert}` / `{kind:"withdraw"}`；本地描述为 `{kind:"tool-server", hosting, runner:{pid, proc_start}}`）。广告变化即触发环境重注册（`tool_host_advert_changed` → `bridge_env_reregister`）。`[runner:session]` 日志中有 `session needs a tool server, which this runner cannot host` / `cannot_host`。

---

## 13.4 层 2：会话表面（SessionsV2）—— 真正的"会话间通信"

### 13.4.1 传输：单条 SSE 流 + 序号重放（Fact）

`SessionsV2Client`（`m1803`）：

```
GET {base}/v1/code/sessions/{sessionId}/events/stream
    ?from_sequence_num={lastSequenceNum}      # 断线续传
    &control_only=1                           # 仅控制面模式
Accept: text/event-stream
X-Trusted-Device-Token: …                     # 设备信任令牌
```

- 帧为标准 SSE：`id:` / `event:` / `data:`。
- 重连：指数退避 + `keepRedialling`（无限重拨），日志 `Reconnecting in {n}ms (attempt {a}/{∞}, from_sequence_num=…)`。
- 传输层 `SSETransport`（`m1413`）：`Last-Event-ID` 请求头回传 `lastSequenceNum`；重复帧检测 `DUPLICATE frame seq=… (lastSequenceNum=…, seenCount=…)`；keepalive 间隔上限 `sseKeepaliveMaxIntervalSeconds`；`SSETransport: No response within …`、`Unexpected content type`、`onRefused` 等失败面齐全。

### 13.4.2 帧类型总表（Fact，`m1803` 的 `case` 标签全集）

| 类别 | 帧类型 |
|---|---|
| 消息内容 | `user` / `assistant` / `text` / `text_delta` / `thinking` / `thinking_delta` / `tool` / `tool_use` / `server_tool_use` / `content_block_start` / `content_block_delta` / `input_json_delta` / `signature_delta` / `message_start` |
| 控制 RPC | `control_request` / `control_response` / `control_cancel_request`（`{type, request_id, request, uuid}`，`issuedRequestIds` 溢出驱逐最旧未答 id） |
| 流式与临时通道 | `stream_event` / `ephemeral_event` |
| 会话状态 | `session_update` / `security_update`（tier elevated）/ `delivery_update` / `conflict_resolved` / `catch_up_truncated` |
| 跨端请求 | `hook` / `permission` / `dialog` |
| 协调结果 | `hold_failed` / `hold_unsure` / `raced` / `lane_full` / `unchanged` / `withheld` |
| 生命周期/错误 | `go` / `sent` / `deadline` / `timeout` / `failed` / `aborted` / `unauthorized` / `unavailable` / `unknown` / `not_first_party` / `not_forwarded_at_create` / `network` / `server` |

### 13.4.3 角色与防回环规则（Fact）

- **只有 worker** 能产出 tool results、回答 RPC：日志 `only the worker produces tool results and …`、`only the worker may answer our RPCs`；`Dropping control_response for this client's request_id from source=…`。
- **自身请求回显丢弃**：`onOwnRequestEchoed` / `A copy of own request … from source=…`。
- `Dropping client_event with no payload.type`、`Dropping malformed control_response`、`Dropping user frame with malformed content`、`Dropping malformed stream_event on ephemeral channel`。
- `tool_host_ended` 处理器存在（tool host 生命周期事件）。

### 13.4.4 跨端 RPC 的载体：RemoteSessionManager（Fact）

`[RemoteSessionManager] Connecting to session …`、`Forwarded hook request cancelled by the worker`、`User dialog request cancelled`、`control_cancel_request for unknown request — nothing pending, ignoring`、`Permission…`。**推断（高置信）**：权限提示、hook、用户对话框由 worker 侧发起，经 bridge 送到任一挂载 surface，应答经 `control_response` 回传；取消走 `control_cancel_request`。

### 13.4.5 表面中继策略（Fact + Inference）

`m1856` 的判定产出：`{kind:"pass"}` / `{kind:"duplicate"}` / `{kind:"observe_surface_request", status}` / `{kind:"admit_leaving", requestId, clientId, status}` / `{kind:"refuse_surface_request", requestId, wireSubtype, status, refusal}` / `{kind:"refuse_request"}` / `{kind:"drop_answer"}` / `{kind:"strip_forwarded_plugins"}`。

输入含 `device_attestation_status`、`surfacePolicy()`、`sessionWriters`、`leavesOwnSurface(...)`、`device_attestation_trusted_device_tagged_id`、`device_attestation_credential_tagged_id`；状态值 `stands` / `observed_below_floor` / `not_client_written`。

**推断（高置信）**：每个 surface 对收到的帧做"设备 attestation × 策略底线 × 写者身份"的三维判定：直接放行 / 只观察不放行 / 认领后离开 / 拒绝；`strip_forwarded_plugins` 说明转发链上的插件声明会被剥除以防跨端污染。

---

## 13.5 层 3：宿主进程 ↔ CLI 子进程

### 13.5.1 握手（Fact，`m1066`）

`claude mcp serve --transport http --port <p>` 要求 **stdin 必须是 pipe，且只有一行 JSON**：

```json
{"v": 1, "session_id", "session_token", "api_base_url"}
```

`api_base_url` 必须是 Anthropic 主机的 https origin；非 Anthropic provider、`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` 开启时拒绝拨号。

### 13.5.2 消息 subtype 协议（Fact）

宿主↔CLI 之间的 subtype 至少包括：`remote_tool_call`、`remote_plumbing_call`、`remote_tools_probe`、`remote_tools_reannounce`、`remote_control_work_secret`、`oauth_token_refresh`、`control_cancel_request`。并有方向校验：`{subtype} is agent-originated and cannot be sent by a host`。

`remote_control_work_secret` 的语义（Zod describe）：*"Request from the CLI subprocess to the SDK host for the session's re-dispatched work secret"*，应答 *"The re-dispatched base64url work secret for the requested session, or null when the host has none available yet"*。**推断（高置信）**：CLI 凭据过期时向宿主重新索取 work secret，是层 3 对层 2 认证链的补齐机制。

---

## 13.6 跨会话状态协同（不止消息中继）

| 机制 | 符号 / 端点 | 模块 | 说明 |
|---|---|---|---|
| 会话注册 | `registerWorker` → `POST /v1/code/sessions/{id}/worker/register`（响应 `worker_epoch`）；`PUT /v1/code/sessions/{id}/worker` 更新状态；`POST .../worker/events` 上报（`{worker_epoch, events:[{payload}]}`）；`GET .../worker/events/stream`；`.../worker/diagnostics` | `m0287/m0474/m0491/m1410/m1413` | worker 生命周期与事件上报 |
| 目录同步 | `registerWorkerDirSyncForMidTurn`、`hostSyncsMidTurn`、`heardSyncAnswer`、`workerDirSync` | `m1871_0x150f69112.js`, `m2326_0x151810ed3.js` | turn 执行期间的跨端目录同步 |
| 跨会话持有凭据 | `startCrossSessionHoldReceipt`、`holds`、`holdersTurnUnanswered`、`runs_by_holders_rule` | `m1871`, `m2337_0x15183cf5c.js` | 与层 2 的 `hold_failed`/`hold_unsure`/`raced` 对应，保护 transcript apply 一致性 |
| 会话迁移 | `/v1/code/sessions/{id}/teleport-events`（游标分页拉取）、`/move-to-cloud`、`/archive` | `m0463_0x14f4add40.js`, `m2323_0x151806f1d.js` | 会话在不同宿主间搬迁 |
| 文件同步 | `/v1/code/sessions/{id}/file`、`/synced_file`、`/mark_read` | 二进制字符串 | surface 间文件可见性 |
| Cloud Home（Hearth） | `decodeHearthWorkerBinding`、`startCloudHomeSeed`、`HEARTH_BINDING_CHANGED_HINT`、`createHeadlessHearthMount`、`formatHomeAppliedLine`/`formatHomeRestoreLine` | 二进制字符串 | 云端 home 目录播种/恢复 |
| 记忆挂载 | `/v1/code/memory/`、`/v1/code/local/memory/mounts`、`/v1/code/local/memory/credential` | 二进制字符串 | 跨会话记忆 |
| MCP over bridge | `/v1/code/mcp/ccr`、`/v1/code/mcp/hearthbot`、`/v1/code/mcp/ccr-artifacts`、`/v1/code/mcp/` | 二进制字符串 | 桥上暴露的 MCP 服务 |
| 孤儿唤醒 | `tengu_ccr_orphan_restore_wake`、`[print.ts] Waking the session for background…` | 二进制字符串 | 宿主重启后恢复无人值守会话 |
| 内部事件 | `getInternalEventsPort`（`epoch()/postBatch()/listPage()`）、`readInternalEventsForCatchUp`、`readSubagentInternalEvents`、`tengu_ccr_internal_events_dropped` | `m1413` | 主线程 + 子 agent 事件补发 |

---

## 13.7 认证与设备信任链（Fact）

```
work secret（base64url JSON：session_ingress_token + api_base_url）
   │  校验失败面：not valid JSON / Unsupported work secret version /
   │            missing or empty session_ingress_token / missing api_base_url
   ▼
POST /v1/code/sessions/{id}/bridge
   │  响应：worker_jwt + expires_in + api_base_url + worker_epoch（+ mcp_config）
   │  失败面：403 source=… / response malformed / worker_epoch invalid
   ▼
SessionsV2Client / CCRClient（ingressToken = worker_jwt，epoch = worker_epoch）
   │  JWT 过期 → auth_401_recovery / init_4091_recovery 刷新
   ▼
设备信任：X-Trusted-Device-Token；GET /v1/code/sessions/{id}/device（注册）；
         403 untrusted_device → "enrolling this computer and retrying"
```

- work secret 也落盘于 `/home/claude/.claude/remote/.session_ingress_token`（`CLAUDE_CODE_REMOTE` 场景），并有 `.session_ingress_token.e<epoch>` 临时文件清扫逻辑。
- 日志脱敏正则覆盖 `"session_ingress_token"|"environment_secret"|"access_token"|"secret"|"token"` → `[REDACTED]`。
- 相关环境变量：`CLAUDE_CODE_REMOTE_SESSION_ID`、`CLAUDE_CODE_ENVIRONMENT_KIND`、`CLAUDE_CODE_REMOTE`、`CLAUDE_CODE_SESSION_ACCESS_TOKEN`。

---

## 13.8 澄清：本机没有"会话间 IPC"（有界否定）

| 观察 | 判定 |
|---|---|
| `CreateNamedPipeW` / `CreatePipe` / `isNamedPipeSocket` / `jsNamedPipeContextLiveCount` | **Fact**：来自内嵌 Bun runtime 的 Node 兼容层与进程管理，非会话通信（见 `06-complete-inventory.md` 的导出表结论：静态链接 V8/napi/uv/llhttp） |
| `grep '\\.\pipe'` 零命中 | **Fact**：应用中无 Windows 命名管道路径 |
| `127.0.0.1` / `localhost` 用途 | **Fact**：OAuth 回调、`[agent-proxy] relay listening on 127.0.0.1:`、`ws://127.0.0.1:`（浏览器调试）、沙箱回环豁免 —— 均非会话间信道 |
| `getInternalEventsPort` | **Fact**：是 ports/adapters 风格的抽象接口（`epoch()/postBatch()/listPage()`），**不是网络端口** |

**结论（Inference，高置信）**：同一台机器上另开一个 `claude` 只是**独立的新会话**，彼此不直连；跨会话/跨设备协同必须经远程 bridge。本地共享的只有 `~/.claude` 下的持久状态（历史、配置等），那属于存储而非通信。

---

## 13.9 端点总表（Fact，二进制字符串去重）

`/v1/code/`：`sessions`、`sessions/{id}`、`sessions/{id}/bridge`、`sessions/{id}/events`、`sessions/{id}/events/stream`、`sessions/{id}/worker`、`sessions/{id}/worker/register`、`sessions/{id}/worker/events`、`sessions/{id}/worker/events/stream`、`sessions/{id}/worker/diagnostics`、`sessions/{id}/remote`、`sessions/{id}/device`、`sessions/{id}/teleport-events`、`sessions/{id}/file`、`sessions/{id}/synced_file`、`sessions/{id}/mark_read`、`sessions/{id}/archive`、`sessions/{id}/move-to-cloud`、`sessions/{id}/sign-commit`、`sessions/{id}/agent-proxy`、`sessions/watch`、`runners/self`、`runners/self-hosted/*`、`auth/refresh`、`agent-proxy`、`mcp/*`、`memory/*`、`local/memory/*`、`scm-connectors/{provider}/{id}/tunnel`、`github/*`、`triggers/*`、`webhook`、`.well-known/jwks.json`

`/v1/environments/`：`{envId}`、`{envId}/work/poll`、`{envId}/work`、`{envId}/work/{workId}/ack|heartbeat|stop`、`{envId}/work/stats`、`{envId}/archive`、`{envId}/bridge/reconnect`

---

## 13.10 复现方式

```bash
cd reports/modules
# 会话表面（SessionsV2）
grep -o 'case"[a-z_]*"' m1803_0x150c90006.js | sort -u
grep -o '.\{80\}from_sequence_num.\{120\}' m1803_0x150c90006.js | head -3
# SSE 传输与 CCR 客户端
grep -o '.\{60\}Last-Event-ID.\{80\}' m1413_0x1504e3af1.js | head -2
grep -o 'DUPLICATE frame seq=[^;]\{0,60\}' m1413_0x1504e3af1.js | head -2
# 环境中枢
grep -o 'async [a-zA-Z]*(' m1445_0x15055848f.js | sort -u
grep -o '/v1/environments/[^"`]*' m0205_0x14f025e4d.js | sort -u
# 表面中继策略
grep -o 'kind:"[a-z_]*"' m1856_0x150f3aec2.js | sort | uniq -c | sort -rn
# 宿主↔CLI 握手
grep -o '.\{100\}must be a pipe.\{200\}' m1066_0x150158329.js | head -2
# 工作密钥
grep -o '.\{40\}work secret[^;]\{0,100\}' m1410_0x1504e1af2.js | head -6
```

---

## 13.11 未知与证据边界

1. **服务端行为未知**：中继策略的服务端执行、配额、保留期、`worker_epoch` 语义均无法从客户端证明；本报告只覆盖客户端可见的契约。
2. **`/bridge` 与 `/v1/environments` 双基址关系未知**：两者在客户端并存（前者发 session 级 JWT，后者管环境/工作），推断为同一后端的不同服务面，但无法从样本确认部署拓扑。
3. **`Fe.governs()` / `longestGapMs()` / `pollCause()` / `expectWork()`**（轮询调速 governor）只观察到调用点，其内部策略未见展开。
4. **Hearth 协议细节未知**：只观察到绑定/播种/挂载符号，未恢复 wire 格式。
5. **静态证据不等于运行行为**：所有结论来自字符串与模块源码，未经运行时验证（样本 `executed: false`）；断线重放、去重、防回环的实际时序需动态捕获确认。
6. `12-context-payload-byte-audit.md`（README 引用）关注 prompt cache/上下文字节，与本报告无重叠；两者结论相互独立。
