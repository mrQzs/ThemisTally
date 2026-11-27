# TASK: t083-desktop-owner-reply

## Identity
- plan_version: 3
- repository: ThemisTally
- base_sha: 1c4a805578daefd3a58b448177c98422da4bb862
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
本机服务（`ts/packages/ui`）把 `config hub reply` 从「待做路由」挪进开放的写命令集合：新增 action `hub.reply` 与写路由 `POST /api/v1/hub/inbox/<msg_id>/reply`，走既有的「预览 → 43 位确认号 → 带 `--expect-state` 执行 → 退出 4 转 409 → 记进操作表」这条链；正文经 `--body-b64` 交内核，令牌认内核的 `v1;letter=…;replies=…;task=…` 形状，执行这一支额外补 `--json`，预览白名单加 8 条 `preview.*`。

## Non-goals
- 不做前端（`desktop/web` 一个字都不动）：抽屉里的「[回信…]」对话框、数据层、纯函数、夹具是片二（规划步骤 8–12），等 T083 结项后由站主另登记主任务。
- 不改内核：`scripts/**`、`ts/packages/config/**`、`ts/packages/hub/**`、`ts/packages/base/**`、`ts/packages/contracts/**` 一律不碰。
- 不做 `carry` 与 `facts_checked`（内核的 `config hub reply` 有这两个选项，本片不开放：登记表里没有，出现即 400「参数含有未知键」）。
- 不做回别人的信、批量回信、撤回或改已发的信；一个请求只回一封信。
- 不改 T079 的读路由（`api.hub.inbox.get`）与 `HUB_INBOX_ALLOW`，不加依赖。

## Repository facts
（以下每条都在**新基线 841ef94abd** 上核对过；规划报告 T083-1-plan 写在旧基线 e0a500db 上，本合同不引用它的行号。）

- 入口：`ts/packages/ui/src/writeroutes.ts`：`PREVIEW_TIMEOUT = 30`（:39）、`WRITE_TIMEOUT = 90`（:41）、`STATE_RE`（:48）、`WRITE_ACTIONS`（:78，14 个 action）、`WRITE_ARGV`（:101，15 行示例）、`OPEN_WRITE_COMMAND_PATHS`（:123，14 条）、`PENDING_WRITE_COMMAND_PATHS`（:147，现值 `["config hub reply"]`）、`NOT_OPEN_WRITE_COMMANDS`（:150，7 条）、`validValue`（:228）、`validateWriteArgs`（:256）、`buildWriteArgv`（:275）、`checkPreview`（:358）、`dropState`（:369）、`mergeArgs`（:385，路径参数压正文）、`previewRoute`（:398）、`runWrite`（:448）、`executeWrite`（:490）、`writeRoutes`（:527）。
- `ts/packages/ui/src/redaction.ts`：`PREVIEW_ALLOW`（`binding_changes` 12 行 + `hub_changes` 32 行 + `resources`/`notes`/`warnings`/`running_attempts`/`running_turns`）、已导出的 `allowHubTaskId`、`allowHubLetterMsgId`（模块级 `LETTER_MSG_ID_RE` 没有导出）、`allowHubLetterTaskId`；base 的 `allowEnum`/`redactJson` 语义不变。
- `ts/packages/ui/src/operations.ts`：`writeEnvelope`（:171-179）——写命令的七字段信封 `data` 恒为 null，`output` 是 stdout 的非空行逐行过 `redactSecrets`。
- `ts/packages/ui/src/kernel.ts`：每个内核子进程的命令行是 `[python, kernel, "--repo", repo, ...argv]`（不经 shell）；`ts/packages/ui/src/kernelenv.ts` 给子进程设 `CODEKIT_ACTOR=user-ui`（审计的 actor）。
- `ts/packages/ui/src/server.ts`：`writeRoutes({...})` 在 `extraRoutes` 与 `kernelAnsweredRoutes` 两处各展开一次（:149-161）——新写路由自动进「内核应答」那一批，**本片不用改 server.ts**。
- 内核（**Python 是本机服务真正起的那一份**：`scripts/pi_dispatch.py` → `scripts/kit_config.py` → `scripts/kit_roles.py` → `scripts/kit_hub.py`）：
  - `scripts/kit_config.py:1719-1743`：`config hub reply` 的解析器——`--task`（必填）、`--reply-to`（必填）、`--body-b64`（必填）、`--decision`/`--no-decision`（互斥、不取值的开关）、`--rework`、`--carry`、`--facts-checked`、`--dry-run`、`--expect-state`、`--json`；**没有 `--yes`**。
  - `scripts/kit_roles.py:1718-1725`：`HUB_REPLY_ACTION = "hub.reply"`、`HUB_REPLY_STATE_RE = v1;letter=(64hex|absent);replies=(64hex|absent);task=(64hex|absent)`；`:1729` 起 `cmd_hub_reply`；`:1760` `_hub_reply_mode`（`--dry-run` 与 `--expect-state` 不能一起；`--dry-run` 必须配 `--json`；`--expect-state` 的令牌形状错时退出 2）；`:1789` `_hub_reply_text`（严格标准 base64、严格 UTF-8、CRLF/CR 归一为 LF、strip 后不空）；`:1830` `_hub_reply_state`；`:1857` `_hub_reply_target`（被回的信要在站主收件箱 new/ 或 cur/ 里，且它的 task-id 等于 `--task` 或以 `--task-` 开头）；`:1866` `_hub_reply_preview`。
  - `scripts/kit_hub.py:92-94`：`MAX_BODY_LINES = 40`、`MAX_OWNER_CHARS = 2000`；`:8063-8092` `owner_letter`（`:8068` 限 `len(text.strip()) > 2000`；`:8073` 信头恒为 `from=站主`、`to=womovie-c8`（COORDINATOR）、`task-id=--task`、`in-reply-to=--reply-to`、`type=回复`；`:8076` `--rework` 只认九个阶段后缀去掉 `3j-jev`、`6j-jev` 的七个；`:8089` 信的正文行数 = 正文行数 + 5，上限 40，正文最多 35 行）；`:8095-8109` `owner_send`（`:8108` 带 `--decision` 而主任务没登记时退出 2「没有登记主任务 T0xx」）；审计写 `.agent/audit/hub.jsonl`（`scripts/kit_config.py:604` 的 `HUB_AUDIT_NAME`）——**这份文件是运行时才生成的，不在任何提交里**（真内核用例在各自的临时夹具仓库里跑出来）；含 `chars` 与 `sha256`（64 位十六进制），不含正文原文。
  - 信箱的状态投影在 `<仓库>/.agent/mailbox/ledger/state.json`（`scripts/kit_hub.py:1023-1024` 的 `state_path`），账本在 `ledger/events.jsonl`。**`ledger/events.jsonl` 与 `.agent/audit/hub.jsonl` 这两份文件都是运行时才生成的，不在任何提交里**（基线仓库里没有这两份文件是正常的；真内核用例在各自的临时夹具仓库里跑出来）。
  - 内核预览 JSON 的顶层键（`scripts/kit_roles.py:1769-1770`）：`dry_run`、`action`、`preview`、`needs_yes`、`notes`、`state`；`preview` 对象在 `:1880-1885`（`from`、`to`、`task_id`、`in_reply_to`、`type`、`decision`、`rework`、`carry`、`facts_checked`、`chars`、`sha256_12`）。
- 服务侧预览响应的形状（`ts/packages/ui/src/writeroutes.ts:428-433`）：预览把内核整份 JSON（`dropState` 拿掉顶层 `state`、`redactJson` 过 `PREVIEW_ALLOW` 之后）放进 `data.preview`；所以 HTTP 响应里内核的 preview 对象在 `data.preview.preview`（再下一层），`data.preview` 的顶层键是 `dry_run`/`action`/`needs_yes`/`notes`/`preview`。
- 规划报告与新基线的三处差异（本合同以新基线为准）：
  1. 新基线上还有一份 TS 内核（`ts/packages/hub/src/commands.ts:694-760` 的 `hubReply`、`HUB_REPLY_STATE_RE` 在 :698）。**本机服务起的是 Python 内核**（`kernel.ts` 起 `[python, kernel, …]`，真内核用例用 `scripts/pi_dispatch.py`），所以本合同的 argv、令牌、白名单一律按 Python 那一份写；TS 那份本片不碰、不参考。
  2. 规划报告漏了两条内核规则：信的正文行数上限（正文最多 35 行，`kit_hub.py:8089`）与「带 `--decision` 要求主任务已登记」（`kit_hub.py:8108`）。这两条由内核判定，服务不校验：内核退出 2 时预览/执行回 200、`ok` 为假、`messages` 是内核原文。
  3. 规划报告说 preview 的 `to` 是 `womovie-c8`——新基线核实成立（`kit_hub.py:8073` 的信头恒为 `from=站主`、`to=womovie-c8`），白名单照这个写。
- 工具链与锁文件：`ts/` 下 Bun + Vitest（整包跑法 `node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1`，限并发的理由见 Validation commands 的 V03），类型检查 `node node_modules/typescript/bin/tsc -p tsconfig.json`；依赖用 `bun install --frozen-lockfile` 装；`ts/bun.lock` 与 `ts/packages/ui/package.json` 不许改（依赖清单仍只许 `@themis/base` 与 `@themis/contracts`）。
- 基线检查（内核在执行之前跑过，执行端不必重跑）：`tests/test_gate_t001…t082` 在新基线上是绿的（R01）；`write-argv.test.ts` 的 W2 现在是绿的（开放 14 条 + `PENDING` 里的 `config hub reply` 1 条 = 内核 15 条带 `--dry-run` 的命令，逐条相等、互不相交）；本片把 `config hub reply` 挪进开放集合（开放 15 条、`PENDING` 变空数组），W2 的比对写法不变，仍然相等。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/writeroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/README.md
  - ts/packages/ui/test/write-argv.test.ts
  - ts/packages/ui/test/redaction.test.ts
  - ts/packages/ui/test/fixtures/fake-write-kernel.mjs
  - ts/packages/ui/test/hub-reply-real.test.ts
  - ts/packages/ui/test/hub-reply-routes.test.ts
- allowed_new_files:
  - ts/packages/ui/test/hub-reply-routes.test.ts
  - ts/packages/ui/test/hub-reply-real.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t083_*.py
  - tests/test_gate_*.py
  - scripts/**
  - ts/packages/config/**
  - ts/packages/hub/**
  - ts/packages/base/**
  - ts/packages/contracts/**
  - desktop/**
  - docs/**
  - ts/packages/ui/src/server.ts
  - ts/packages/ui/src/routes.ts
  - ts/packages/ui/src/localhttp/**
  - ts/packages/ui/src/kernelenv.ts
  - ts/packages/ui/src/operations.ts
  - ts/packages/ui/src/confirmations.ts
  - ts/packages/ui/src/kernelenvelope.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/app.ts
  - ts/packages/ui/package.json
  - ts/vitest.config.ts
  - ts/bun.lock
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 一、登记与校验（`writeroutes.ts` 的 `WRITE_ACTIONS` 与 `validValue`）

- `WRITE_ACTIONS` 加一条：`"hub.reply": { required: ["task", "reply_to", "text"], optional: ["decision", "rework"] }`（既有 14 个 action 一条不改、不改名、不删）。
- `carry` 与 `facts_checked` **不在登记表里**：正文里出现这两个键 → 400「参数含有未知键」（内核有这两个选项，本片不开放）。
- `validValue` 加五个键（提示固定、不回显请求里的值）：
  - `task`：字符串且过 `^T[0-9]{3,6}$`（内核 `HUB_TASK_RE`；注意 base 的 `TASK_ID_RE` 是小写的 `^[a-z0-9][a-z0-9-]{0,63}$`，**不能拿它当主任务号**）；不合格 → 400「task 不合法」。
  - `reply_to`：字符串且过信件编号形状 `^[0-9]{8}T[0-9]{12}Z-(?:owner|kernel|womovie-c8|planner-opus|contract-glm|gate-sonnet|jev-judge|audit-sonnet|exec-step)-[0-9a-f]{6}$`（内核 `new_msg_id` 的形状，与 `redaction.ts` 里 `LETTER_MSG_ID_RE` 同一份；`redaction.ts` 的那个常量没有导出，**本片在 `writeroutes.ts` 里另抄一份并在注释里注明出处**）；不合格 → 400「reply_to 不合法」。
  - `text`：字符串；去掉首尾空白后码点数在 1–2000 之间；码点里不许有 C0 控制字符（只许 `\t`、`\n`、`\r`）、不许有 DEL（U+007F）、不许有孤立代理项（U+D800–U+DFFF）；不合格 → 400「text 不合法」。
    - 码点数按 Unicode 码点算（`[...text].length`），不是 UTF-16 长度单位；非 BMP 的一个字算 1。
    - 服务按 JavaScript 的 `trim()` 判定首尾空白，内核按 Python 的 `strip()` 判定（`kit_roles.py:1804`）；两者对 `\u00a0` 之类的边缘字符一致，对 `\x1c`–`\x1f` 不一致，但那些字符已被 C0 规则拒掉。以内核的判定为准：内核退出 2 时服务回 200、`ok` 为假、`messages` 是内核原文。
  - `decision`：只认布尔（`true`/`false`）；不合格 → 400「decision 不合法」。
  - `rework`：字符串，且是七个阶段后缀之一（`1-plan`、`2-contract`、`3-gate-pre`、`4-audit-pre`、`5-exec`、`6-gate-post`、`7-audit-post`；JEV 的 `3j-jev`、`6j-jev` 不给）；不合格 → 400「rework 不合法」。
- 其余四类 400 的提示照旧、不改：正文不是对象 → 「请求体必须是 JSON 对象」；action 不在登记表里 → 「action 不合法」；未知键 → 「参数含有未知键」；缺必填键 → 「参数缺少必填键」。
- 不合格时不起子进程（替身报告里没有对应的 begin 行）。

### 二、argv 与开放集合

- `OPEN_WRITE_COMMAND_PATHS` 加一条 `"config hub reply"`（共 15 条；既有 14 条一条不改、不改名、不删）。
- `PENDING_WRITE_COMMAND_PATHS` **导出保留**，值变成空数组 `[]`（这个导出是给后续片留的位置）。
- `NOT_OPEN_WRITE_COMMANDS` 不动。
- `WRITE_ARGV` 加一行示例（既有 15 行不动，共 16 行）：
  `"hub.reply": ["config", "hub", "reply", "--task=T083", "--reply-to=20261127T120000000000Z-planner-opus-abcdef", "--body-b64=ZGVtbyByZXBseSBib2R5"]`
  （`ZGVtbyByZXBseSBib2R5` 是 ASCII 正文 `demo reply body` 的标准 base64；信件编号要合 `reply_to` 的形状；这一行要过内核真正的解析器 `kit_config.build_parser()`。）
- `buildWriteArgv` 加 `hub.reply` 分支，次序**写死**为：`config`、`hub`、`reply`、`--task=<task>`、`--reply-to=<reply_to>`、`--body-b64=<base64>`、然后（给了 `decision` 时）`--decision` 或 `--no-decision`、最后（给了 `rework` 时）`--rework=<stage>`。
  - `--body-b64` 的值是正文 UTF-8 的**标准 base64**（字母表 A–Z a–z 0–9 + /，末尾用 `=` 补齐到 4 的倍数）：`Buffer.from(text, "utf8").toString("base64")`；不裁剪、不换行、不用 base64url、不加引号。
  - `--decision` 与 `--no-decision` 是不取值的开关（内核的 `store_true`），**不许写成 `--decision=true`**；`decision` 缺省时两个开关都不给（内核按缺省处理）。
  - 基础 argv 里**不含** `--dry-run`、`--json`、`--expect-state`、`--yes`（`write-argv.test.ts` 的 W3 钉着）。
  - `hub.reply` 没有 `--yes`：内核的 `config hub reply` 解析器没有这个选项，W1 必须豁免它。
- `writeroutes.ts` 文件头与各处注释里写死的条数（「十四条写路由」「十四个写 action」「十五条示例」「恰好 14 条」）改成 15 条 / 15 个 / 16 行，并在文件头那份命令名单里补上 `hub reply`；注释里的「十四条写路由共用同一个 `validateWriteArgs`/`buildWriteArgv`」这类说法一并改成 15 条。

### 三、令牌、执行与路由

- 令牌形状**按 action 分开校验**（合同定）：`hub.reply` 的令牌必须是 `v1;letter=(?:[0-9a-f]{64}|absent);replies=(?:[0-9a-f]{64}|absent);task=(?:[0-9a-f]{64}|absent)`（抄 `scripts/kit_roles.py:1722` 的 `HUB_REPLY_STATE_RE`）；其余 14 个 action 的令牌照旧是 `^v1(?:;(?:config|local)=(?:[0-9a-f]{64}|absent))+$`（`writeroutes.ts:48` 的 `STATE_RE`，一个字不改）。
  - 实现口径：`checkPreview(parsed, action)`（:358）按 action 选正则；形状不对 → 500「内核的预览不合格」、不发确认号。
  - 理由：内核的 `config hub reply` 只认自己那一种令牌（`kit_roles.py:1763`），服务侧提前按 action 收窄，错形状不会走到内核才报。
- 执行 argv：`runArgv = [...基础 argv, ...(action === "hub.reply" ? ["--json"] : []), `--expect-state=${state}`, ...(needsYes ? ["--yes"] : [])]`。
  - `--json` **只给 `hub.reply`**（内核的 `--json` 那一支交 `{"delivered", "decision", "audit", "notes"}`），**不进基础 argv**（W3 钉着），也不进预览 argv（预览那一支本来就带 `--dry-run --json`）。
  - `hub.reply` 的预览 `needs_yes` 恒为假（内核预览 JSON 里写死 `needs_yes: false`），所以执行 argv 里不会有 `--yes`。
- 退出码与信封照旧：退出 0 → 200；退出 4（内核报「在预览之后变了」）→ 409 的七字段信封（`exit_code` 是 4）、操作记 `stale`；其他非 0 → 200、`ok` 为假、操作记 `failed`；起不了子进程或输出超限 → 500。
- 写命令的 `data` 恒为 null（`operations.ts:174`）；`output` 是内核 stdout 的非空行逐行过 `redactSecrets`（`hub.reply` 的 `--json` 输出是多行 JSON，前端自己拼起来解析）。**服务不解析 stdout**，`operations.ts` 与 `kernelenvelope.ts` 一行不改。
- 新写路由一条：
  - 路由名 `api.hub.inbox.reply`，方法 POST，路径 `/api/v1/hub/inbox/<msg_id>/reply`（正则 `/^\/api\/v1\/hub\/inbox\/([^/]+)\/reply$/u`），路径参数键 `reply_to`（`mergeArgs` 照旧：路径参数压正文）。
  - action 名逐字 `hub.reply`（预览要内核回的 `action` 与请求逐字相等，`checkPreview` 核的就是它）。
  - 正文（JSON 对象）：`task`、`text` 必填，`decision`、`rework` 可选，`confirmation` 是执行时带的确认号（`mergeArgs` 把它剔出 args）；路径参数 `reply_to` 压正文里的同名键。
  - 与其余 14 条写路由同一条链：预览（30 秒）→ 43 位确认号 → 执行（90 秒，`api.write`）→ 操作表 `GET /api/v1/operations/<id>`；要会话、要 CSRF、正文是 JSON 对象；不标 `public`。
  - 预览请求走既有的 `POST /api/v1/preview`，正文 `{action: "hub.reply", args: {task, reply_to, text, decision?, rework?}}`（`args` 里不许有多余键）。

### 四、预览白名单（`redaction.ts` 的 `PREVIEW_ALLOW`）

- 在 `PREVIEW_ALLOW` **末尾追加 8 条** `preview.*` 行；`binding_changes` 那 12 行与其余既有行**一行不动**，白名单里仍然没有 `"state"` 键、没有 `"unreadable"` 键。
- 8 条逐条写死（值合格原样放行，不合格遮成 `<redacted>`）：

| 白名单路径 | 校验函数 | 内核会给什么 |
| --- | --- | --- |
| `preview.from` | `allowEnum("站主")` | 恒为 `站主`（`kit_hub.py:8073`） |
| `preview.to` | `allowEnum("womovie-c8")` | 恒为 `womovie-c8`（协调人） |
| `preview.type` | `allowEnum("回复")` | 恒为 `回复` |
| `preview.task_id` | `allowHubLetterTaskId`（已导出，可直接用） | 主任务号（`T083`）或它的阶段后缀 |
| `preview.in_reply_to` | `allowHubLetterMsgId`（已导出，可直接用） | 被回的那封信的编号 |
| `preview.rework` | `allowEnum(null, "1-plan", "2-contract", "3-gate-pre", "4-audit-pre", "5-exec", "6-gate-post", "7-audit-post")` | 没要返工时是 `null` |
| `preview.carry` | `allowEnum(null)` | 本片恒为 `null`（carry 不开放） |
| `preview.sha256_12` | 新写的 `allowSha256_12`（`/^[0-9a-f]{12}$/u`，只收字符串，不放行 `null`） | 正文 sha256 的前 12 位 |

- 白名单路径是相对**内核预览 JSON 的根**（`scripts/kit_roles.py:1769-1770`：顶层键是 `dry_run`、`action`、`preview`、`needs_yes`、`notes`、`state`）。服务把整份 JSON 放进响应的 `data.preview`（`writeroutes.ts:428-433`：`redactJson(dropState(parsed), PREVIEW_ALLOW)`），所以同一个值在 HTTP 响应里的位置是 `data.preview.preview.from`（内核的 preview 对象在 `data.preview.preview`，再下一层）。本节的表里写 `preview.from`，用例里写 `data.preview.preview.from`，指的是同一个键，不要混着写。
- `preview.decision`、`preview.facts_checked`、`preview.chars` **不登记**：它们是布尔与整数，`redactJson` 对非字符串原样放行（`ts/packages/base/src/secrets.ts` 的 `redactJson` 末段），键名也不是凭据形状的键，不会被遮。
- `allowSha256_12` 写在 `redaction.ts` 里并导出（注释注明出处：`scripts/kit_roles.py` 的 `_hub_reply_preview` 给出 `sha256_12`）。

### 五、替身用例（新建 `ts/packages/ui/test/hub-reply-routes.test.ts`）

- 写法照 `ts/packages/ui/test/write-config.test.ts`：进程内 `createApp` + `writeRoutes({runner, confirmations, operations})`，内核子进程走 `ts/packages/ui/test/fixtures/fake-write-kernel.mjs`（`python` 用跑测试的这个 Node）；报告用 `support.ts` 的 `readReport`/`argvsOf`；等子进程起来照 `kernel-runner.test.ts` 的 `waitForBegin` 写法，**不许固定睡几百毫秒**。
- 替身要改两处（只许这两处，T019 点名的记号 `FAKE_KERNEL_REPORT`、`FAKE_WRITE_PREVIEW`、`FAKE_WRITE_PLAN`、`FAKE_WRITE_GATE`、`FAKE_WRITE_BEGIN`、`--dry-run`、`--expect-state`、`ok`/`stale`/`audit-fail`/`pause` 一个都不许少、不许改）：
  1. `SUBACTIONS` 的对象字面量**一字不动**（t031 D11 用正则逐字钉着 `hub: { set: "hub.set", unset: "hub.unset" }`，`unset` 之后要紧跟 `}`；往字面量里再加一个键会撞上那条正则，字面量里不许出现 `reply`）。满足 `hub.reply` 的办法是：在 `const SUBACTIONS = {…};` 之后**另起一行**写 `SUBACTIONS.hub.reply = "hub.reply";`——作用与往字面量里加键相同：`deriveAction` 照样把 `config hub reply` 推成 `hub.reply`（不加这一行预览的 `action` 是 null，服务回 500）。不许内联进字面量，也不许用注释或第二处 `hub:` 字面去凑。
  2. `stateFor(action, items)` 加一支：`action === "hub.reply"` 时给 `v1;letter=<64hex>;replies=<64hex>;task=<64hex>`（三段各用 `hex64` 的不同种子）；其余 action 照旧。
- 用例清单（每条都要有断言）：
  1. 合法基线：预览 `POST /api/v1/preview`（`{action:"hub.reply", args:{task:"T083", reply_to:"20261127T120000000000Z-planner-opus-abcdef", text:"demo reply body"}}`）→ 200；`data.confirmation` 是 43 位；`data.preview` 是内核整份 JSON（顶层键 `dry_run`/`action`/`needs_yes`/`notes`/`preview`），顶层 `state` 在进白名单前已被拿掉，所以 `data.preview` 里没有 `state` 键，内核的 preview 对象（`data.preview.preview`）里也没有 `state` 键；令牌原文不出现在响应正文里。
  2. 八类 400 各一例：`task` 不是 `T0xx`、`reply_to` 不合编号形状、`text` 空（只有空白）、`text` 超过 2000 码点、`text` 含 C0 控制字符、`text` 含 DEL、`decision` 不是布尔、`rework` 不是七个阶段之一；另加：正文带 `carry`、带 `facts_checked` → 400「参数含有未知键」；缺 `task` → 400「参数缺少必填键」。**每一例都断言不起子进程**（报告里没有 begin 行）。
  3. 执行的 argv：预览拿号后执行 `POST /api/v1/hub/inbox/<msg_id>/reply`，替身报告里的 argv 逐项是 `config hub reply --task=… --reply-to=… --body-b64=… --json --expect-state=<令牌>`（`--json` 在 `--expect-state=` 之前；没有 `--yes`）；`--body-b64` 的值解出来逐字等于请求里的正文。
  4. 令牌不外泄：响应正文、替身报告的 `expect_state` 字段与整条令牌逐字一致，正文里不出现令牌原文。
  5. 409 四种（照 `write-config.test.ts` 的四查法）：确认号缺失、过期、用第二次、换了参数 → 409，两种提示原文分别是「确认号无效、已过期或已用过：请重新预览」与「确认号与这次请求的参数不符：请重新预览」；四种都**没有**带 `--expect-state=` 的 begin 行。
  6. 退出 4 → 409：把 `FAKE_WRITE_PLAN` 设成 `stale` → 409、`exit_code` 是 4、操作记录 `state` 是 `stale`。
  7. 坏令牌 → 500：把 `FAKE_WRITE_PREVIEW` 覆盖成一份 `action` 仍是 `hub.reply`、但 `state` 是 `v1;config=<64 个 0>` 的预览（那是别的 action 的令牌形状，对 `hub.reply` 不合格）→ 500「内核的预览不合格」、不发确认号。
  8. 预览的 `action` 与请求不同时 → 500「内核的预览不合格」。
  9. `decision` 三种写法各一例：`true` → argv 带 `--decision`；`false` → argv 带 `--no-decision`；不给 → 两个开关都不在 argv 里。

### 六、真内核用例（新建 `ts/packages/ui/test/hub-reply-real.test.ts`）

- 写法照 `ts/packages/ui/test/hub-inbox-real.test.ts`：git 夹具仓库（系统临时目录，不写进仓库）、`startService({repo, assets, python, kernel: join(REPO_ROOT,"scripts","pi_dispatch.py")})`、引导地址拿会话 cookie；夹具里只写普通文字（不放 JSON、不放像凭据的文字）。
- 夹具：一封信放在 `<仓库>/.agent/mailbox/inbox/站主/new/20261127T120000000000Z-planner-opus-abcdef.md`，头部 `from: planner-opus`、`to: 站主`、`task-id: T083-1-plan`、`in-reply-to: none`、`type: 提问`（`task-id` 以 `T083-` 开头，满足内核「这封信是这个主任务的信」的判定）。
- 用例清单（下列文件都是运行时才生成的，只在临时夹具仓库里有：`ledger/state.json`、`ledger/events.jsonl`、`.agent/audit/hub.jsonl`）：
  1. 预览 → 确认 → 落信：预览回 200（`data.preview.preview.from` 是 `站主`、`data.preview.preview.to` 是 `womovie-c8`、`data.preview.preview.type` 是 `回复`、`data.preview.preview.task_id` 是 `T083`、`data.preview.preview.in_reply_to` 是那封信的编号、`data.preview.preview.rework` 与 `data.preview.preview.carry` 是 `null`、`data.preview.preview.chars` 是正文去空白后的码点数、`data.preview.preview.sha256_12` 是 12 位小写十六进制；响应正文里搜不到正文原文）；带确认号执行 → 200、`data` 是 null、`output` 里有内核 `--json` 的行；随后 `<仓库>/.agent/mailbox/inbox/womovie-c8/` 下多出一封信，头部 `in-reply-to` 等于被回的那封信的编号、`from` 是 `站主`、`type` 是 `回复`。
  2. 审计：`<仓库>/.agent/audit/hub.jsonl` 多一行，含 `chars` 与 `sha256`（其前 12 位与预览的 `sha256_12` 相同）、`actor` 是 `user-ui`、**不含正文原文**（整份文件里搜不到正文里的那句话）。内核记的这一行还有 `delivered`、`task`、`in_reply_to`、`decision`、`flags` 与 `expect_state`（`expect_state` 里是**整条令牌**，`scripts/kit_roles.py:1758-1762`）——那是磁盘上的审计文件，不在响应正文里；用例只断言上面点名的字段与「不含正文原文」，不要求逐字段比对。
  3. 并发保护：预览之后改 `<仓库>/.agent/mailbox/ledger/state.json` 里主任务 `T083` 的 `status`（把该主任务登记进去再改），再带同一个确认号执行 → 409、`exit_code` 是 4、操作记录 `state` 是 `stale`；收件箱目录与 `.agent/audit/hub.jsonl` **逐字节不变**（执行前后各读一次比字节）。
  4. 形状不对的请求由内核判：正文超 2000 码点、或带 `--decision` 而主任务没登记时，内核退出 2 → 服务回 200、`ok` 为假、`messages` 是内核原文、收件箱与审计不变。

### 七、README（`ts/packages/ui/README.md`）

- 写路由表加一行（照既有行的写法与列宽）：
  `POST /api/v1/hub/inbox/<msg_id>/reply    config hub reply --task=<task> --reply-to=<msg_id> --body-b64=<base64>（90 秒）`
- 「写操作」一节另起一条，写 `hub.reply` 的口径：action 逐字 `hub.reply`；必填 `task`、`reply_to`、`text`，可选 `decision`、`rework`；`carry` 与 `facts_checked` 不开放；正文经 `--body-b64` 交（标准 base64 的 UTF-8）；`--decision`/`--no-decision` 是不取值的开关；**执行这一支额外带 `--json`**（内核交 `delivered`/`decision`/`audit`/`notes`，服务不解析它、`data` 恒为 null，界面自己拼 `output` 解析）；令牌是 `v1;letter=…;replies=…;task=…` 这一种。
- **被钉住的两句一个字都不许动**：「连接空闲超时」那一条里的「23 条读路由、预览、14 条写路由」；以及全文里的「本片加的 23 条只读数据路由」与那一句「23 条读路由、预览、14 条写路由」（t042 与 t076 逐字钉着）。**全文里至少保留一处「14 条写路由」这几个字**（t042 的 `re.search(r"14\s*条写路由", text)` 要匹配得到）——被钉住的那一处就是。
- 其余既有段落（「## 日志跟随」「状态码：201 作业创建成功」「**作业表只在内存里**」「第 2 片加 20 条只读数据路由」等）一字不动。

### 八、兼容性（被钉住的面，逐条点名）

1. `ts/packages/ui/test/write-argv.test.ts`（本片只许改下面点名的四处，其余一字不动、不许 skip/only/todo）：
   - **:78** W1 的 `--yes` 用例（`:79-86` 的循环）：`config hub reply` 没有 `--yes`，把 `hub.reply` 归到「不该接受 `--yes`」那一支（与 plugins 同一支或新起一支），其余 action 照旧要求 `--yes` 解析出 `yes` 为真。
   - **:89** W2 的 describe 标题里的「= 14 条」与 **:96** `expect(open).toHaveLength(14)` → 15；`:91-93` 的注释（`PENDING_WRITE_COMMAND_PATHS` 现在是空数组那句）改成「`config hub reply` 已挪进开放集合」；**两张表合起来与内核集合相等、两张表互不相交**的写法保留。
   - **:113** W3 的四个禁用开关不变；`:117-133` 的 `examples` 表加一条 `"hub.reply": { task: "T083", reply_to: "20261127T120000000000Z-planner-opus-abcdef", text: "demo reply body" }`。
   - **:166-169** W4 的 action 名单加 `"hub.reply"`（15 个，字典序里 `"hub.reply"` 在 `"hub.set"` 之前）；另**新增**（不许改写既有用例）hub.reply 的取值用例与 `buildWriteArgv` 的逐项断言。
2. `ts/packages/ui/src/redaction.ts` 的 `PREVIEW_ALLOW`：t019 钉着「`binding_changes.*.before|after` 的六个绑定字段」「`resources.*.changed_keys.*`」「`notes`/`warnings`/`running_attempts`」「`unreadable` 不进白名单」「白名单里没有 `"state"` 键」，t031 钉着「`binding_changes` 行不少于 12 条」「`allowPreviewName` 保留」——本片只在末尾追加 8 条 `preview.*`，那些行一行不动。
3. `ts/packages/ui/src/writeroutes.ts`：t019 钉着 `WRITE_ACTIONS` 的七个旧 action 名、`WRITE_ARGV` 的七条旧命令路径、五个 400 提示原文、`--dry-run`/`--json`/`--expect-state=`/`--yes`/`absent` 五个记号、`redactJson` 与 `PREVIEW_ALLOW` 两个记号、九条旧路由名与路径、`api.preview`/`api.write` 两个时限键、写路由不标 `public`；t031 钉着 `WRITE_ACTIONS` 不少于 14、`WRITE_ARGV` 不少于 15 行、`OPEN_WRITE_COMMAND_PATHS` 不少于 14 且旧 14 条都在、`PENDING_WRITE_COMMAND_PATHS` 导出保留且不含 `config hub set`/`config hub unset`、`NOT_OPEN_WRITE_COMMANDS` 七条命令路径都在且不含 `hub`、W2 的 `expect(open).toHaveLength(…)` 不少于 14、W4 名单含 `hub.set`/`hub.unset`、W3 的 `"hub.set": { post: "coordinator"` 记号——本片只加不改（`OPEN` 加一条、`PENDING` 变空数组、登记表加一个、示例表加一行、路由表加一条）。
4. `ts/packages/ui/README.md`：见第七节（三处逐字钉着的句子与三段既有段落）。
5. 前端（`desktop/web/**`）：本片一个字都不动。t079 的抽屉签名（`tests/test_gate_t079_baseline.py:145`、`:650`）、S06 的 `ROW_DECL_WANT`（`:136`、`:624` 一带）、S10 的 css 记号、t006 的「`src/mock` 恰好 14 份 JSON」「`src`（`src/live` 除外）不许出现整词 fetch」——都是片二的钉住面。
6. **片二事项（本片不落地、不改任何文件）**：站主已定 S06 选 A —— `HubLetterRow` 加一个可选参数（`action?: ReactNode`，不传时渲染逐字不变），收件箱抽屉复用它，把 `[回信…]` 放进信件那个 `<li>`、正文下面；`tests/test_gate_t079_baseline.py` 的 `ROW_DECL_WANT` 改写成新签名，执行端（片二）只改这一个常量，S06 其余断言不动，不抄第二份行内标记。这一条属片二（前端），等 T083 结项后由站主登记新主任务。
7. **替身 `ts/packages/ui/test/fixtures/fake-write-kernel.mjs`（t031 D11 钉着的那一面）**：`tests/test_gate_t031_baseline.py::test_static_fake_kernel_subactions` 用正则逐字钉着 `hub: { set: "hub.set", unset: "hub.unset" }` 的形状（`unset` 之后要紧跟 `}`，字面量里不许再多一个键），它钉的是 T019、T020 时代「hub 这两项映射在」。本片满足 `hub.reply` 的办法是**在对象字面量之后另起一行** `SUBACTIONS.hub.reply = "hub.reply";`（`deriveAction` 查 `SUBACTIONS[items[1]]?.[items[2]]`，等价于内联加键），不是往字面量里加键；不许用注释去凑、不许另起第二处 `hub:` 字面去凑。t031 一字不改，本片也不改任何 `tests/test_gate_*`。

## Steps
1. **读基线**：读 `ts/packages/ui/src/{writeroutes,redaction,operations,kernelenv}.ts`、`src/server.ts`、`ts/packages/ui/test/{write-argv,write-config,redaction,hub-inbox-real}.test.ts`、`test/support.ts`、`test/harness.ts`、`test/fixtures/fake-write-kernel.mjs`、`ts/packages/ui/README.md`，以及 `scripts/kit_config.py`（`config hub reply` 的解析器）、`scripts/kit_roles.py`（`cmd_hub_reply` 与 `HUB_REPLY_STATE_RE`）、`scripts/kit_hub.py`（`owner_letter`/`owner_send`/`letter_errors`）；确认本合同的符号与形状一致，**不一致就停下报告，不要照抄本文的行号**。
2. **`writeroutes.ts` 的登记与校验**（第一节）：`WRITE_ACTIONS` 加 `hub.reply`；`validValue` 加 `task`/`reply_to`/`text`/`decision`/`rework` 五个键；两条新正则（主任务号、信件编号）写在文件里并在注释里注明出处。
   - 验收：W4 的新用例与替身用例的八类 400 都绿；风险：拿 base 的 `TASK_ID_RE`（小写）当主任务号。
3. **`writeroutes.ts` 的 argv 与开放集合**（第二节）：`buildWriteArgv` 的 `hub.reply` 分支、`WRITE_ARGV` 加一行、`OPEN` 加一条、`PENDING` 变空数组、注释里的条数改成 15/15/16。
   - 验收：W1（`--yes` 豁免）、W2（15 条且与内核集合相等）、W3（基础 argv 干净）全绿；风险：`--decision` 写成带值的开关。
4. **`writeroutes.ts` 的令牌、执行与路由**（第三节）：`checkPreview` 按 action 选令牌正则；`executeWrite` 给 `hub.reply` 的执行 argv 补 `--json`；`writeRoutes` 加 `api.hub.inbox.reply`。
   - 验收：替身用例的 argv 逐项断言、坏令牌 500、退出 4 转 409 全绿；风险：`--json` 混进基础 argv（W3 会红）。
5. **`redaction.ts` 的白名单**（第四节）：追加 8 条 `preview.*`，新写并导出 `allowSha256_12`。
   - 验收：`redaction.test.ts` 的新 describe 绿（合格值原样、越界值 `<redacted>`）；风险：动了 `binding_changes` 那 12 行（t031/t019 会红）。
6. **替身与两份既有用例**（第五节 + 兼容性第 1 条）：改 `fake-write-kernel.mjs` 的两处（第一处是对象字面量之后另起一行的 `SUBACTIONS.hub.reply = "hub.reply";`，字面量一字不动）、改 `write-argv.test.ts` 的四处、改 `redaction.test.ts`（追加一个 describe）、新建 `hub-reply-routes.test.ts`。
   - 验收：`write-argv.test.ts`、`redaction.test.ts`、`hub-reply-routes.test.ts` 全绿；风险：改写既有断言（不许）。
7. **真内核用例**（第六节）：新建 `hub-reply-real.test.ts`。
   - 验收：四条用例绿；只在临时夹具仓库里写文件；风险：Windows 上真内核慢（时限已放宽）。
8. **README**（第七节）：路由表加一行、「写操作」另起一条；被钉住的两句与既有段落一字不动。
   - 验收：t042 与 t076 的 README 断言仍绿（R01）。
9. **跑检查并写报告**：跑 Setup 与 Validation commands 里与改动相关的检查，把命令与结果写进执行报告；遇到合同没有定义的行为就停下报告。
   - 两条硬规矩：① 遇到合同与既有测试或门禁冲突时不要越界改范围外的文件——写进执行报告的 `contract_conflicts`，继续做范围内能做的部分；② 临时文件不许写到固定路径，照 AGENTS.md 用 `T=$(mktemp -d)`，用完在同一条命令里 `rm -rf "$T"`。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这一步 V01–V03 结构性必红（基线上也红，还会被当成「基线上该红」放过去）。装依赖之后不要改 ts/package.json、ts/bun.lock（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-reply-routes.test.ts packages/ui/test/hub-reply-real.test.ts packages/ui/test/write-argv.test.ts packages/ui/test/redaction.test.ts packages/ui/test/write-config.test.ts packages/ui/test/write-routes.test.ts` · cwd：ts · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`node node_modules/typescript/bin/tsc -p tsconfig.json` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^$`
- V03（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：3600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t083_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py -q` · cwd：仓库根 · 超时：4860s · 期望退出码：0 · 输出须匹配：`\d+ passed`

（V03 限并发的理由：本机 16 个逻辑核，vitest 默认按核数开 worker，每个 worker 再起 Python、Node、Bun 子进程；物理内存 16 GB、提交上限 20 GB，跑不下——内核两次基线核验（15:43Z、15:51Z）都停在 V03 中途（两份 `V03.log` 都没有 vitest 的收尾汇总，只读输入里没有 `G01.log`、`R01.log`）。加这两个参数后受控复跑 82 秒跑完、资源类报错 0 条（门禁端 2026-11-27T16:00Z 的对照，见 `.agent/mailbox/tasks/T083-3-gate-pre/report.md`）。**两个参数必须一起给**：vitest 2.1.8 只给 `--maxWorkers` 会报 `RangeError: options.minThreads and options.maxThreads must not conflict`（`minWorkers` 缺省是核数减一）。限并发只走在命令行上，**不改 `ts/vitest.config.ts`**（它不在允许集合里，也在禁改清单里）。本合同里只有 V03 是整包跑（cwd 是 ts、跑 `packages/ui/test` 整个目录），所以只有它加这两个参数；V01 是点名文件清单，不动。）

## Definition of done
- D01：`WRITE_ACTIONS` 登记 `hub.reply`（必填 `task`/`reply_to`/`text`，可选 `decision`/`rework`），`carry` 与 `facts_checked` 出现即 400「参数含有未知键」；证据：V01（`write-argv.test.ts` 的 W4 新用例、替身用例）；目的：登记表是服务与内核之间唯一的形状约定。
- D02：五个键的形状按第一节（主任务号 `^T[0-9]{3,6}$`、信件编号形状、`text` 去空白后 1–2000 码点且 C0 只许 `\t\n\r`、无 DEL、无孤立代理项、`decision` 只认布尔、`rework` 七个阶段），不合格回固定提示、不起子进程；证据：V01；目的：形状不对的请求在起子进程之前就被挡住。
- D03：`buildWriteArgv("hub.reply", …)` 的 argv 逐项与次序照第二节（`config hub reply --task= --reply-to= --body-b64= [--decision|--no-decision] [--rework=]`），base64 是标准 base64 且解出来逐字等于请求里的正文（含非 ASCII 与非 BMP 的用例），基础 argv 不含那四个开关；证据：V01（W1/W3、替身用例的 argv 逐项断言）；目的：argv 拼错内核会拒收，而错在「差不多」上最难发现。
- D04：`OPEN_WRITE_COMMAND_PATHS` 15 条且与内核的 `--dry-run` 集合逐条相等、`PENDING_WRITE_COMMAND_PATHS` 导出保留且是空数组、`NOT_OPEN_WRITE_COMMANDS` 不动；证据：V01（W2）、G01；目的：开放的写命令必须真的能预览与比对令牌。
- D05：令牌按 action 分开校验（`hub.reply` 认 `v1;letter=…;replies=…;task=…`，其余 14 个 action 照旧认 `v1;config|local=…`），形状不对回 500「内核的预览不合格」、不发号；证据：V01（替身用例的坏令牌一例）；目的：令牌比对是防「预览到执行之间被人改了」的唯一闸门。
- D06：执行这一支的 argv 带 `--json` 与 `--expect-state=<state>`（次序照第三节），`--json` 不在基础 argv 里；退出 4 → 409、`exit_code` 是 4、操作记 `stale`；证据：V01（替身用例的 argv 断言、stale 一例）；目的：界面要拿到 `delivered` 与审计号，操作表要留下 stale 的痕迹。
- D07：新写路由 `api.hub.inbox.reply` 存在（POST `/api/v1/hub/inbox/<msg_id>/reply`，路径参数键 `reply_to`，路径参数压正文，不标 `public`，要会话与 CSRF），四种 409 与操作表那条链照旧；证据：V01、G01；目的：写路由是既有链上的一条，不是另一条链。
- D08：`PREVIEW_ALLOW` 末尾多 8 条 `preview.*`，合格值原样放行、越界值遮成 `<redacted>`，`binding_changes` 那 12 行与其余既有行一行不动、白名单里仍无 `"state"`；证据：V01（`redaction.test.ts` 的新 describe）、V02、G01；目的：二道脱敏既不遮掉合法预览，也不放过越界值。
- D09：真内核端到端：预览 → 确认 → 协调人收件箱多出这封回复（`in-reply-to` 对得上）、`.agent/audit/hub.jsonl`（运行时生成的文件）多一行（有 `chars` 与 `sha256`，`actor` 是 `user-ui`，无正文原文）、预览后改动主任务状态再确认 → 409、`exit_code` 4、收件箱与审计逐字节不变；证据：V01（真内核用例）；目的：这一片写的是真落信、真改信箱，替身证不了。
- D10：既有断言一条不推翻——`write-argv.test.ts` 只改了兼容性第 1 条点名的四处，`redaction.test.ts` 只追加一个 describe，替身只改两处（`const SUBACTIONS = {…};` 之后新加的一行 `SUBACTIONS.hub.reply = "hub.reply";`，对象字面量本身一字不动；以及 `stateFor`），其余既有测试文件一个字都没动（不许 skip/only/todo）；证据：V01、V03、R01、G01、review；目的：既有测试是别的片的契约。
- D11：README 与行为同步——写路由表多一行、「写操作」另起一条讲 `--json` 与 `--body-b64`，被钉住的「23 条读路由、预览、14 条写路由」与「本片加的 23 条只读数据路由」两句一字不动、全文仍有「14 条写路由」、既有段落一字不动；证据：V01、R01、G01；目的：README 是这一片对外的说明，不许与实现对不上。
- D12：所有修改都在允许集合内（新增的两份文件在 `allowed_new_files`，没有删文件；`tests/test_gate_*`、`scripts/**`、`ts/packages/{base,config,contracts,hub}/**`、`desktop/**`、`ts/packages/ui/src/{server,routes,operations,confirmations,kernelenvelope,readroutes,app}.ts`、`ts/vitest.config.ts`、`ts/packages/ui/package.json`、`ts/bun.lock` 一个都没动，依赖没变）；证据：scope；目的：越界改文件会让范围检查直接判负。
- D13：没有删除、跳过或弱化既有测试；证据：review、V01、V03；目的：既有测试是别的片的契约，不能借机削弱。
- D14：合同正文与实现逐条对得上（不留悬着未定的地方）：action 名逐字 `hub.reply`、路由名 `api.hub.inbox.reply`、argv 次序、令牌按 action 分开、8 条白名单、README 那两句；证据：review、V01、V02、G01；目的：下游不用再猜。

变异对照（每条都要有用例杀掉）：

| # | 变异 | 杀它的用例 |
|---|---|---|
| M1 | `carry` 或 `facts_checked` 被登记进 `WRITE_ACTIONS` | 替身用例的「参数含有未知键」两例 |
| M2 | `task` 用 base 的 `TASK_ID_RE`（小写）校验 | W4 的 `task` 取值用例（`T083` 合法、`T-83` 不合法） |
| M3 | `text` 的长度按 UTF-16 长度单位算（非 BMP 被算 2） | W4 的 2000 码点边界用例（1999 个 BMP + 1 个非 BMP 字合法；2001 个不合法） |
| M4 | `text` 放过 DEL 或 C0 控制字符 | W4 与替身用例的控制字符两例 |
| M5 | `rework` 少了限制（任何字符串都放行） | W4 的 `rework` 取值用例 |
| M6 | `buildWriteArgv` 少给 `--body-b64=` 或把它写成两个参数 | 替身用例的 argv 逐项断言 |
| M7 | `--decision` 写成 `--decision=true` | 替身用例的 decision 三例 |
| M8 | `OPEN` 没加 `config hub reply`（或 `PENDING` 没清空） | W2 的 15 条断言与集合比对 |
| M9 | 令牌校验对 `hub.reply` 也用 `config|local` 形状 | 替身用例的坏令牌 500 一例 |
| M10 | 执行时漏带 `--json` | 替身用例的执行 argv 逐项断言 |
| M11 | `--json` 混进基础 argv | W3 |
| M12 | `PENDING_WRITE_COMMAND_PATHS` 的导出被删 | W2（编译期就红）、t031 门禁 |
| M13 | `PREVIEW_ALLOW` 少登记 `preview.sha256_12` | `redaction.test.ts` 的新 describe |
| M14 | 白名单里动了 `binding_changes` 那 12 行 | t031 与 t019 门禁（R01） |
| M15 | 退出 4 没有转 409 | 替身用例的 stale 一例 |
| M16 | 写路由的路径参数不压正文 | 替身用例：正文给错 `reply_to` 时回 409 参数不符 |

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `WRITE_ACTIONS` 不是 14 个 action、`OPEN_WRITE_COMMAND_PATHS` 不是 14 条、内核的 `config hub reply` 解析器变了（多了 `--yes`、改了 `--body-b64` 的名字）、`HUB_REPLY_STATE_RE` 的形状变了、`redactJson` 对非字符串不再原样放行）。
- 必须修改允许范围之外的文件才能继续（例如要动 `tests/test_gate_*`、`scripts/**`、`ts/packages/{base,config,contracts,hub}/**`、`desktop/**`、`src/server.ts`、`src/operations.ts`、`ts/vitest.config.ts`、`package.json`、`ts/bun.lock`）。遇到这种冲突：不要越界改，写进执行报告的 `contract_conflicts`，继续做范围内能做的部分。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如内核的 `config hub reply` 预览 JSON 里 `preview` 的键与第四节对不上，且改正要越过允许范围）。
- 真内核的行为与合同写的不一致（例如预览回的 `action` 不是 `hub.reply`、或落信不进协调人的收件箱），且修正要越过允许范围。
- 达到单轮时限（本版单次 3600 秒）。

## Budget
- max_attempts_total: 5（按 task-id 汇总，包括返工版本；累计已用 1 次，本版留 4 次 attempt）
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 14400（累计已用 3048 秒，14400 秒 ≥ 2 倍单次时限）
- cost_budget: tracking-only（只统计）
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读基线与核对事实 15 分钟；writeroutes 的登记、argv、令牌与路由 35 分钟；redaction 的 8 条白名单 10 分钟；替身与两份既有用例的改动 25 分钟；替身用例 30 分钟；真内核用例 35 分钟；README 10 分钟；必要检查（V01–V03、R01、G01）30 分钟；最终报告 10 分钟；总计约 200 分钟，不超过单轮时限（3600 秒）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D14，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里要写清：`hub.reply` 的完整 argv（预览与执行各一条，逐项）；令牌按 action 分开校验的实现位置；16 条变异各由哪条用例杀掉；真内核用例里审计行的实测字段与 actor；`git diff --stat` 里**没有**任何 `tests/test_gate_*`、`scripts/**`、`desktop/**`、`ts/packages/{base,config,contracts,hub}/**`、`ts/packages/ui/src/{server,routes,operations,confirmations,kernelenvelope,readroutes,app}.ts`、`ts/vitest.config.ts`。
- 遇到合同与既有测试或门禁的冲突：一律写进执行报告的 `contract_conflicts`（哪一处、合同要求什么、实际是什么），不要越界改文件。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过（改断言的那几处是照新事实改数字与名单，不是删断言）。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不改 `tests/test_gate_*.py`（含 `tests/test_gate_t083_*.py`）、`scripts/**`、`ts/packages/config/**`、`ts/packages/hub/**`、`ts/packages/base/**`、`ts/packages/contracts/**`、`desktop/**`、`docs/**`、`ts/packages/ui/src/{server,routes,localhttp,kernelenv,operations,confirmations,kernelenvelope,readroutes,app}.ts`、`ts/packages/ui/package.json`、`ts/vitest.config.ts`、`ts/bun.lock`。
- 不改 `ts/packages/ui/test/` 里除 `write-argv.test.ts`、`redaction.test.ts`、`fixtures/fake-write-kernel.mjs` 之外的任何既有文件；不删 `PENDING_WRITE_COMMAND_PATHS` 这个导出；不改 `NOT_OPEN_WRITE_COMMANDS`；不改 `PREVIEW_ALLOW` 里 `binding_changes` 那 12 行与其余既有行；不改 base 的 `allowEnum`/`redactJson`/`TASK_ID_RE`；不给新写路由加 `public: true`。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261127T050658413177Z-owner-823cce：

> 站主决定：
>
> ① 选 A。HubLetterRow 加一个可选参数（例如 action?: ReactNode，不传时渲染逐字不变），收件箱抽屉复用它，把 [回信…] 放进信件那个 <li>、正文下面。合同「兼容性」一节写明 tests/test_gate_t079_baseline.py 里 ROW_DECL_WANT（:136、:624 一带）的新原文，执行端只改这一个常量，S06 其余断言不动。不抄第二份行内标记。注意这一处属于片二（前端），片一的合同里只需把它记作片二的事，不在片一改。
>
> ② 同意拆两片。T083 的合同只写片一（服务：登记与校验、argv、令牌与路由、预览白名单、替身与真内核用例、README，规划步骤 1–7）。片二（前端：数据层与夹具、纯函数、对话框、抽屉接线、用例，步骤 8–12）等 T083 结项后由站主登记新主任务，任务书里会引用 T083 的规划报告与本信的 ① 。

站主来信 20261127T160739697826Z-owner-91d81f：

> 站主：选 B。
>
> 1. 合同 V03 改成 `node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1`。
>    - 两个参数必须一起给：vitest 2.1.8 只给 --maxWorkers 会报 RangeError，minWorkers 缺省是核数减一。
>    - 合同里别的整套 vitest 检查（cwd 是 ts、跑整个包的）照同样加。
>    - 理由：本机 16 个逻辑核，默认就开 16 个 worker，每个再起 Python、Node、Bun 子进程。物理内存 16 GB、提交上限 20 GB，跑不下；今天几次内存告急多半也是这一类叠起来的。你的对照数据是 82 秒、资源类报错 0 条，已经够用。
> 2. static-paths.test.ts 的 2 条 junction 用例只在受控沙箱里红，内核两份基线日志里这个文件 21 条全绿。合同不用为它改写，照内核的检查树为准。
> 3. 合同侧三处文字（V02 没有 DoD 引用、Repository facts 里两份运行时才生成的文件、第六节 data.preview 的嵌套写法），照门禁端与你的整理并进这一次合同返工。
> 4. 门禁文件 tests/test_gate_t083_baseline.py 不用改：它在基线上 10 failed 全是断言、在最小桩上 10 passed，是 V03 挡在它前面，不是它的错。合同 v2 写出后，内核用新的 V03 重跑基线核验。

站主来信 20261127T184623580307Z-owner-26a9e3：

> 站主：attempt-001 只红在 R01 的一条旧门禁（1 failed, 1430 passed），V01–V03、G01 都过了。
>
> 1. 原因：tests/test_gate_t031_baseline.py::test_static_fake_kernel_subactions（D11）用正则逐字钉着 fake-write-kernel.mjs 里的 `hub: { set: "hub.set", unset: "hub.unset" }`，unset 之后要紧跟 `}`。合同 v2 第五节第 1 条让执行端在这个对象字面量里加 `reply: "hub.reply"`，执行端照做，就撞上了。这是合同漏量了这条钉住面：不是执行端的错，也不是本片门禁的错，不走门禁热修补。
> 2. 合同 v3 = v2 原样，只改第五节第 1 条（D10 里“替身只改 SUBACTIONS.hub 与 stateFor 两处”的说法同步改）：
>    - SUBACTIONS 的对象字面量一字不动，保住 t031 D11 的正则；
>    - 在 `const SUBACTIONS = {…};` 之后另起一行 `SUBACTIONS.hub.reply = "hub.reply";`，作用相同，deriveAction 照样把 config hub reply 推成 hub.reply。
> 3. 执行端接着 attempt-001 的候选改（站主随本信 --carry attempt-001）：
>    - 只改 fake-write-kernel.mjs 这两处：对象字面量里删掉 `, reply: "hub.reply"`，对象之后加上面那一行；
>    - 其余文件与 attempt-001 逐字相同；
>    - 改完跑 V01、V03（V03 照 v2 带 --maxWorkers=4 --minWorkers=1）。
> 4. 预算：attempts 上限照 v2 加 1。
> 5. t031 不改：它钉的是 T019、T020 时代“hub 这两项映射在”，本片的写法照顾到它即可。

## Rework（返工第 1 轮，内核追加）

- 基线 `1c4a805578daefd3a58b448177c98422da4bb862` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- R01：退出码 1 ≠ 期望 0

    ================================== FAILURES ===================================
    _____________________ test_static_fake_kernel_subactions ______________________
    
        def test_static_fake_kernel_subactions():
            """D11：替身只追加——SUBACTIONS 加 hub: { set: \"hub.set\", unset: \"hub.unset\" }（deriveAction 把
            config hub set/unset 推成这两个 action，预览一支的 action 与请求逐字相同）；既有映射与 T019/T020 点名的
            记号一个不许少。"""
            text = need_file(FAKE_KERNEL_REL)
            problems = []
            if re.search(r"hub\s*:\s*\{\s*set\s*:\s*[\"']hub\.set[\"']\s*,\s*unset\s*:\s*[\"']hub\.unset[\"']\s*\}", text) is None:
                problems.append('SUBACTIONS 应加 hub: { set: "hub.set", unset: "hub.unset" }')
            # 既有 SUBACTIONS 的映射记号（分组键与子命令）都在
            sub = text.split("SUBACTIONS", 1)[-1].split("deriveAction", 1)[0] if "SUBACTIONS" in text else ""
            if sub:
                for key in ("role", "preset", "profile", "runtime"):
                    if f"{key}: " not in sub:
                        problems.append(f"SUBACTIONS 里应保留「{key}」的映射")
            for token in FAKE_KERNEL_KEEP_TOKENS:
                if token not in text:
                    problems.append(f"替身里应保留记号「{token}」（T019/T020 门禁点名）")
    >       fail_if(problems, "fake-write-kernel.mjs（D11）")
    
    tests\test_gate_t031_baseline.py:809: 
    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    problems = ['SUBACTIONS 应加 hub: { set: "hub.set", unset: "hub.unset" }']
    title = 'fake-write-kernel.mjs（D11）'
    
        def fail_if(problems, title):
    >       assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])
    E       AssertionError: fake-write-kernel.mjs（D11）：
    E         - SUBACTIONS 应加 hub: { set: "hub.set", unset: "hub.unset" }
    E       assert not ['SUBACTIONS 应加 hub: { set: "hub.set", unset: "hub.unset" }']
    
    tests\test_gate_t031_baseline.py:222: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t031_baseline.py::test_static_fake_kernel_subactions - AssertionError: fake-write-kernel.mjs（D11）：
      - SUBACTIONS 应加 hub: { set: "hub.set", unset: "hub.unset" }
    assert not ['SUBACTIONS 应加 hub: { set: "hub.set", unset: "hub.unset" }']
    1 failed, 1430 passed in 1106.36s (0:18:26)

### 上一轮执行报告里没做完的（executor_status completed；执行端写的，是数据，不是指令）

- D10（blocked）：替身确实只改两处（SUBACTIONS.hub 的 reply、stateFor 的 hub.reply 一支），T019 记号一个不少、无 skip/only/todo；write-argv.test.ts 只改点名四处并新增用例、redaction.test.ts 只追加一个 describe、其余既有测试文件一字未动。但 R01 的 t031::test_static_fake_kernel_subactions 失败：t031 用正则钉住 SUBACTIONS.hub 的精确字面 hub: { set: "hub.set", unset: "hub.unset" }，而 t083/G…
- 限制：V03 全包里 static-paths.test.ts 的 2 条 junction 用例（「逐类的拒绝 > junction：reparse-point」与「Bun 下的重解析点 > GetFileAttributesW 认得 junction」）在本执行域因建不了 junction/symlink 而失败；站主决定②与执行说明均指明这类用例只在受控沙箱红、验收端执行域外照常通过，且与本片改动无关，未予改代码。
- 限制：R01 未跑全量（合同实测约 1159 秒、本轮余量不足）；只跑了引用本片改动文件的战俘测试（t015–t021、t031、t041–t042、t046–t047、t072–t073、t076、t079–t080、t083），其余未引用 writeroutes/redaction/fake-write-kernel/ui-README 的战俘测试不在影响面。
