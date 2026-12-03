# TASK: t095-desktop-run-health

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: fbcce8df409d4784294be44e678a9064db1f14f4
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
服务侧：给「在跑的 attempt 的运行健康判断」一个读取入口——`GET /api/v1/status?assess=<task>/<attempt-NNN>` 才带 `--assess`（缺省不带，因为那会调用决策模型、花钱），响应先投影再过逐字段白名单；界面侧：任务页 attempt 详情里，只有 `state === 'RUNNING'` 的 attempt 旁边有一枚可用的「判断一下」按钮，点一下先提示「会调用决策模型、花一点钱」，确认后取一次判断并显示（answered / no_opinion / null 三态，被事实压过与提醒各有醒目标记），不轮询。

## Non-goals
- 不改内核与 scripts/（`scripts/pi_dispatch.py` 一个字不改）；不加依赖；不做自动判断、不做通知、不做轮询。
- 不新开读路由：不改 `READ_ROUTE_SPECS`（28 条）、`READ_ROUTE_ARGV`、三处「28 条」注释、路由登记表的长注释与它的声明一带。
- 不改 `/api/v1/status` 的缺省行为（argv、时限键、信封、504、SSE 都一字不动）；不改 `statusEnvelope`；不改 SSE（`ts/packages/ui/src/events.ts`）。
- 不改 `desktop/web/src/mock/status.json` 等既有夹具、`tasks-data.ts`、`tasks-live.ts`、总览各文件、`shell-app.test.tsx`、`desktop/web/src/components/` 下既有的 79 个文件（逐个列在 Scope 的 forbidden_paths 里）。
- 不显示 readings 的四个读数（数据照留，界面不显示）。
- 不改 `ts/packages/ui/README.md`（t080、t089 钉着它的路由表与结构表）。
- 不在 `desktop/web/src/pages/tasks/` 下新增任何文件（t011 S1 把那个目录的文件集钉死为恰好 23 个）。

## Repository facts
（合同端只读核实；行号是本基线上的。基线检查由内核在执行前跑过，执行端不必在动手前重跑整套测试。本节里出现的每个路径都是仓库根起的完整相对路径，在 base_sha cec6a9f1fd420c893900bafa73f5ad237c39f489 上都存在。）

一、服务侧（ts/packages/ui）
- `ts/packages/ui/src/readroutes.ts`：`api.status.get` 的 handler 在 486-506，argv 恰是 `["status","--json"]`，时限键 `"api.status.get"`（缺省 `DEFAULT_TIMEOUT`=30）；`badParam(message)` 是 400（163-165）；`jsonRoute(state, argv, timeoutSeconds, input, allow)` 是普通 `--json` 路由（181-199）。
- 同文件 hub turns 路由（727-756）给出了「先投影再过白名单」的现成写法：`parseJsonData(outcome.stdout)` → 退出 0 且解析不了就 `errorResponse(500, "内核输出不是合法的 JSON")` → `completedResponse({argv, exitCode, wallSeconds, stdout, stderr, json: false, synthetic: parsed === undefined ? null : hubTurnsData(parsed), allow: HUB_TURNS_ALLOW})`。
- argv 登记表有三张：`READ_ROUTE_ARGV`（99-133）、`FOLLOW_ARGV`（142-145）、`HUB_INBOX_ARGV`（152-155）；前两张的注释写明「不并进 READ_ROUTE_ARGV」的理由（`--complete-lines` / `--unread` 是不含 `=` 的开关，并进去会破 argv 模板的既有断言）。VALUELESS_FLAGS 只有 `--version` 与 `--json`（t089 钉着，不扩）。
- `ts/packages/ui/src/redaction.ts`：`allowNonNegativeInt`（109，null 放行、bigint 与 number 都接、number 要是整数且 ≥0）、`allowNullablePreviewText`（245）、`allowHubTurnsBool`（542，只放行 `typeof value === "boolean"`）、`hubTurnsData`（597：先投影、缺键不补 null、容器本身不登记）。

二、内核（只读，不改）
- `scripts/pi_dispatch.py` 的 status 子命令（10124-10128）：位置参数 `task_id`（nargs="?"）、`--json`、`--assess`。
- `cmd_status`（9115-9140）：位置参数不合 `TASK_ID_RE` 时按 `resolve_run_dir(repo, target)` 解析成单个 attempt；`--assess` 时只给 `state == "RUNNING"` 的行加 `assessment`（决策没开、run-health 没启用或事件文件读不了时是 `None`）；`--json` 只输出 JSON，不另打文字。
- 判断的十个键与取值（`ts/packages/dispatcher/src/run-health.ts` 268-271 与 `ts/packages/contracts/schemas/status-v1.schema.json`）：`mode`（off / shadow / on）、`seconds_since_new_event`（非负整数）、`output_is_repeating`（布尔）、`status`（answered / no_opinion）、`reason`（字符串或 null）、`readings`（`progressing` / `blocked` / `looping` / `done` 四个数或 null）、`action`（keep_waiting / prepare_next_contract / collect）、`confidence`（数或 null）、`overridden`（布尔）、`alert`（布尔）。不带 `--assess` 时行里没有 `assessment` 这个键。
- pyjson 把 Python 的整数解析成 bigint（`ts/packages/ui/src/redaction.ts` 的注释与 `allowNonNegativeInt` 都按这个写），浮点解析成 number。

三、前端侧（desktop/web）
- `desktop/web/src/api.ts`：`getStatus()`（750-756）真实模式 `client.get<StatusData>('/api/v1/status', undefined, 30)`、桩模式 `read(['status'], (mode) => okEnvelope(['status'], mode === 'empty' ? clone(EMPTY_STATUS) : clone(statusJson)))`；`read(command, produce)`（728-733）是桩入口（loading 挂起、error 给错误信封，都先于情景）；`client.get(path, query?, timeoutSeconds?)`（`desktop/web/src/live/transport.ts`）的 query 是 `Record<string, string | undefined>`。
- `desktop/web/src/pages/tasks/AttemptDetailView.tsx`：页头是 `.tasks-detail__head`（状态标签与思考档位）、元信息是 `.tasks-detail__meta`、下一步是 `.tasks-detail__next`；`state` 取 logs show 的 state（优先）或 status 行里的 state；`nextStepOf(state, task, attempt)` 在 RUNNING 时给 null。

四、门禁钉住面（都在本基线上核过）
- **t011 S1（tests/test_gate_t011_baseline.py:2962-2988）**：`desktop/web/src/pages/tasks/` 下的文件集必须**恰好**是那 23 个（多一个就红）；`desktop/web/src/mock/` 的 JSON 必须恰好 14 份；`desktop/web/src/mock/` 的 `.ts` 是**超集**检查（`set(BASELINE_MOCK_TS + MOCK_FILES) <= ts`，可新增 `.ts`）。→ 本片在 `desktop/web/src/pages/tasks/` 不新增文件，界面组件放 `desktop/web/src/components/`。
- **t011 D12（:2505-2563）**：详情页 `main` 里的可用按钮必须在白名单里（'刷新'、'重试'…）或带 role=tab/option/radio 或 aria-pressed；该探针用的详情夹具行状态是 `NEEDS_REVIEW`（:1177-1180），本片的按钮只在 `RUNNING` 时渲染，不进它的视野。
- **t011 PROBE_DETAIL**：RUNNING 时 `.tt-next` 恰为 0——本片不进 `.tasks-detail__next`、不用 `NextStep`。
- **t027 S06 与 api 探针（:394-411、:946-956）**：`desktop/web/src/api.ts` 的既有读函数写法照旧；`getStatus()` 仍无查询参数（探针断言 query 为空）；加新函数不破这些断言。
- **t089**：`VALUELESS_FLAGS` 不扩；`desktop/web/src/api.ts` 的桩分支要从 `desktop/web/src/mock/` 引入夹具并把夹具名用到（照 `getHubTurns` 引 `desktop/web/src/mock/hub-turns.ts` 的写法）。
- **t075**：`desktop/web/src/pages/tasks/tasks-detail.css` 的新规则只能追加在基线最后一条规则之后（`LAST_BASELINE_RULE`）。
- **t087 S08/S09**：`desktop/web/src` 下（`desktop/web/src/live` 除外）不出现整词 fetch / XMLHttpRequest / EventSource / WebSocket；`desktop/web/src/mock` 的 JSON 仍恰好 14 份；`desktop/web/src/pages` 顶层仍恰好 10 个 `*Page.tsx`；新样式只用 `--tt-*` 令牌、注释之外不写十六进制颜色与颜色函数、除 0 与 1px 外的 px 字面量所在行带 `/* 出处注释 */`。
- **t016 / t017 / t018 / t019 / t042**：读路由的名字与时限（`("api.status.get", "/api/v1/status", 30)` 等）——本片不新开读路由，这些一处都不动。
- **t009 `view_api_problems`（:848-862）**：readonly1 的视图从 `desktop/web/src/api.ts` 只许 `import type`；本片新增的取数组件文件（完整路径见 Scope 一节）不属该规则的视野（先例：`desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx` 在运行时引 `getHubTurns`）；`desktop/web/src/pages/tasks/AttemptDetailView.tsx` 对 api 仍然只 `import type`。

五、基线检查
内核在基线上跑过门禁与两套前端检查；基线检查记录由内核提供（判读只认其中 base_sha 与 Identity.base_sha 相等的那一份）。本任务新增的门禁文件由门禁端写、在基线上应当失败（它断言的是本片新增的行为）。执行端不必在动手前再跑一遍整套测试，只跑 Setup 与 Validation commands 里跟自己改动相关的检查。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - desktop/web/src/api.ts
  - desktop/web/src/pages/tasks/AttemptDetailView.tsx
- allowed_new_files:
  - ts/packages/ui/test/status-assess-routes.test.ts
  - desktop/web/src/components/RunAssessmentPanel.tsx
  - desktop/web/src/components/RunAssessmentPanel.css
  - desktop/web/src/mock/run-assessment.ts
  - desktop/web/tests/tasks-run-assessment.test.tsx
  - desktop/web/tests/api-run-assessment.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t095_*.py
  - scripts/**
  - ts/packages/dispatcher/**
  - ts/packages/contracts/**
  - ts/packages/ui/README.md
  - desktop/web/src/mock/status.json
  - desktop/web/src/mock/tasks-*.ts
  - desktop/web/src/pages/tasks/tasks-data.ts
  - desktop/web/src/pages/tasks/TaskListView.tsx
  - desktop/web/src/pages/tasks/tasks-detail.css
  - desktop/web/src/pages/readonly1/**
  - desktop/web/src/shellpages/**
  - desktop/web/tests/shell-app.test.tsx
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - ts/package.json
  - ts/bun.lock
  - desktop/web/src/components/ActorTag.tsx
  - desktop/web/src/components/Banner.css
  - desktop/web/src/components/Banner.tsx
  - desktop/web/src/components/Breadcrumb.css
  - desktop/web/src/components/Breadcrumb.tsx
  - desktop/web/src/components/Button.css
  - desktop/web/src/components/Button.tsx
  - desktop/web/src/components/Card.css
  - desktop/web/src/components/Card.tsx
  - desktop/web/src/components/Checkbox.css
  - desktop/web/src/components/Checkbox.tsx
  - desktop/web/src/components/CommandLine.css
  - desktop/web/src/components/CommandLine.tsx
  - desktop/web/src/components/ConnectionPill.css
  - desktop/web/src/components/ConnectionPill.tsx
  - desktop/web/src/components/CopyNote.css
  - desktop/web/src/components/CopyNote.tsx
  - desktop/web/src/components/Dialog.css
  - desktop/web/src/components/Dialog.tsx
  - desktop/web/src/components/DiffView.css
  - desktop/web/src/components/DiffView.tsx
  - desktop/web/src/components/Drawer.css
  - desktop/web/src/components/Drawer.tsx
  - desktop/web/src/components/EditNote.css
  - desktop/web/src/components/EditNote.tsx
  - desktop/web/src/components/EmptyState.css
  - desktop/web/src/components/EmptyState.tsx
  - desktop/web/src/components/IconButton.css
  - desktop/web/src/components/IconButton.tsx
  - desktop/web/src/components/KeyValueList.css
  - desktop/web/src/components/KeyValueList.tsx
  - desktop/web/src/components/LogFollow.css
  - desktop/web/src/components/LogFollow.tsx
  - desktop/web/src/components/MaskedValue.css
  - desktop/web/src/components/MaskedValue.tsx
  - desktop/web/src/components/Menu.css
  - desktop/web/src/components/Menu.tsx
  - desktop/web/src/components/NextStep.css
  - desktop/web/src/components/NextStep.tsx
  - desktop/web/src/components/RelativeTime.tsx
  - desktop/web/src/components/SafeMarkdown.css
  - desktop/web/src/components/SafeMarkdown.tsx
  - desktop/web/src/components/SegmentedControl.css
  - desktop/web/src/components/SegmentedControl.tsx
  - desktop/web/src/components/Select.css
  - desktop/web/src/components/Select.tsx
  - desktop/web/src/components/Skeleton.css
  - desktop/web/src/components/Skeleton.tsx
  - desktop/web/src/components/StatusTag.css
  - desktop/web/src/components/StatusTag.tsx
  - desktop/web/src/components/Switch.css
  - desktop/web/src/components/Switch.tsx
  - desktop/web/src/components/Table.css
  - desktop/web/src/components/Table.tsx
  - desktop/web/src/components/Tabs.css
  - desktop/web/src/components/Tabs.tsx
  - desktop/web/src/components/Tag.css
  - desktop/web/src/components/Tag.tsx
  - desktop/web/src/components/TextField.css
  - desktop/web/src/components/TextField.tsx
  - desktop/web/src/components/TextViewer.css
  - desktop/web/src/components/TextViewer.tsx
  - desktop/web/src/components/Toast.css
  - desktop/web/src/components/Toast.tsx
  - desktop/web/src/components/Tooltip.css
  - desktop/web/src/components/Tooltip.tsx
  - desktop/web/src/components/actionTitle.ts
  - desktop/web/src/components/copyText.ts
  - desktop/web/src/components/diff/parseDiff.ts
  - desktop/web/src/components/diff/splitPairs.ts
  - desktop/web/src/components/evidence/ansi.ts
  - desktop/web/src/components/evidence/markdown.ts
  - desktop/web/src/components/evidence/viewerLines.ts
  - desktop/web/src/components/field/useFieldA11y.tsx
  - desktop/web/src/components/field/useToggle.tsx
  - desktop/web/src/components/index.ts
  - desktop/web/src/components/overlay/MountLayer.tsx
  - desktop/web/src/components/overlay/focusable.ts
  - desktop/web/src/components/overlay/useOverlayFocus.ts
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的文案逐字写死，实现时照抄。方括号只是标记，按钮文字不带方括号。）

### 1. 服务的读取入口（ts/packages/ui）

1.1 路由与缺省
- 路由仍是 `GET /api/v1/status`（不新开第 29 条读路由；`READ_ROUTE_SPECS`、`READ_ROUTE_ARGV`、三处「28 条」注释与登记表的长注释一处都不改）。
- **不带 `assess` 查询参数时，现有路径一字不改**：argv 恰是 `["status","--json"]`，时限键仍是 `"api.status.get"`（缺省 30 秒），信封与 SSE 逐字节一致，504 与 500 的既有口径照旧。
- 带 `assess` 查询参数时走 assess 分支（下面第 1.2–1.5 条）。其他查询参数照今天的口径忽略，不新增拒绝。

1.2 参数校验（在起子进程之前）
- 取 `new URL(input.request.url).searchParams.getAll("assess")`。为空（没有这个参数，或给了空串）→ 走缺省路径。
- 恰好一个值时，按唯一一个 `/` 拆成两段：`task` 与 `attempt`。多于一个 `/`、没有 `/`、或给了两个以上 `assess` → 回 400，提示原文逐字「判断参数不合格（只接受 task/attempt 一个）」，**不起子进程**（runner 调用 0 次）。
- `task` 过 `TASK_ID_RE`（服务已有的那个任务号正则），不合格 → 400，提示原文逐字「任务 ID 不合法」。
- `attempt` 过 `/^attempt-[0-9]{3,}$/u`，不合格 → 400，提示原文逐字「attempt 编号不合法」。
- 400 的响应不回显请求里的值（照 `badParam` 的既有口径）。

1.3 argv 与时限
- assess 分支的 argv 逐字是 `["status", "<task>/<attempt>", "--json", "--assess"]`（位置参数在前，`--json` 在后，`--assess` 最后）。
- 另立一张 argv 登记表 `STATUS_ASSESS_ARGV`（照 `FOLLOW_ARGV`、`HUB_INBOX_ARGV` 的写法与注释口径）：`export const STATUS_ASSESS_ARGV: Readonly<Record<string, readonly string[]>> = { "api.status.assess": ["status", "demo-task/attempt-001", "--json", "--assess"] };`。**不并进 `READ_ROUTE_ARGV`**；`VALUELESS_FLAGS` 不扩（仍只有 `--version` 与 `--json`）。
- 时限用单独的键与单独的常量：`export const STATUS_ASSESS_TIMEOUT = 120;`，时限键 `"api.status.assess"`（缺省 120 秒，测试入口的时限覆盖照 `at(name, fallback)` 的既有写法）。**不复用 `"api.status.get"`**，那个键的语义一字不变。

1.4 投影（先投影，再过白名单）
- 在 `redaction.ts` 新增 `export function statusAssessData(parsed: PyValue): PyValue`，照 `hubTurnsData` 的写法：
  - 顶层是数组时，每一行只留 `attempt`、`state`、`assessment` 三个键（行里没有的键不补）；行不是 Map 时该行被丢掉（照 `hubTurnsData` 里 `projected === null ? [] : [projected]` 的写法）。
  - `assessment` 是对象（Map）时只留十个键：mode、seconds_since_new_event、output_is_repeating、status、reason、readings、action、confidence、overridden、alert；缺键不补 null。`assessment` 是 null 时原样保留（是 null 就还是 null）。`assessment` 键本身不存在时该行就没有这个键。
  - `readings` 是对象时只留四个读数：progressing、blocked、looping、done；`readings` 是 null 时原样保留。
  - 顶层不是数组时原样返回 `parsed`（照 `hubTurnsData` 里 `top === null` 的处理）。

1.5 白名单（13 条叶子路径）
- 在 `redaction.ts` 新增 `export const STATUS_ASSESS_ALLOW: AllowList`，路径前缀是 `["*","assessment", …]`（行是数组里的元素，所以是 `*`）：
  - `mode`：`allowEnum("off", "shadow", "on")`
  - `seconds_since_new_event`：`allowNonNegativeInt`（整数经 pyjson 是 bigint，这个校验器两种都接）
  - `output_is_repeating`、`overridden`、`alert`：布尔（用 `allowHubTurnsBool`）
  - `status`：`allowEnum("answered", "no_opinion")`
  - `reason`：`allowNullablePreviewText`
  - `readings` 的四个读数（路径 `["*","assessment","readings","progressing"]` 等）：有限数，**number 与 bigint 都接**
  - `action`：`allowEnum("keep_waiting", "prepare_next_contract", "collect")`
  - `confidence`：null 或有限数（number 与 bigint 都接）
- `assessment` 与 `readings` 这两层容器**不登记**（照 T089 的经验：容器登记了就走不到叶子）。
- 效果：多出的键在行、assessment、readings 三层都被拦下（不在投影清单里的键根本不出现在 data 里）；不合规的值变成 `<redacted>`；null 与缺键各自原样。

1.6 响应
- assess 分支**不用** `statusEnvelope`（那是缺省那条的），但信封字段形状要一致（ok、exit_code、data、output、messages、command、elapsed_ms），照 hub turns 路由的写法：`completedResponse({argv, exitCode, wallSeconds, stdout, stderr, json: false, synthetic: parsed === undefined ? null : statusAssessData(parsed), allow: STATUS_ASSESS_ALLOW})`。
- 退出 0 却解析不了 stdout → 500，提示原文逐字「内核输出不是合法的 JSON」。
- 退出非 0 → 200 信封、ok 为假、messages 带内核的 ERROR 行（照 `runResponse` 的既有口径）。
- 超时 → 504 超时信封，command 是 assess 的 argv（不含 python、kernel、--repo）。
- 缺省那条路由的 handler、argv、时限键与 504/500 口径**一字不改**。

### 2. 前端取数（desktop/web/src/api.ts）

- 新增类型（逐字）：
  - `export interface RunAssessment { mode: string; seconds_since_new_event: number; output_is_repeating: boolean; status: 'answered' | 'no_opinion'; reason: string | null; readings: { progressing: number; blocked: number; looping: number; done: number } | null; action: string; confidence: number | null; overridden: boolean; alert: boolean; }`
  - `export interface RunAssessmentRow { attempt: string; state: string; assessment: RunAssessment | null; }`
- 新增函数：`export function getRunAssessment(task: string, attempt: string): Promise<Envelope<RunAssessmentRow[]>>`
  - 真实模式：`client.get<RunAssessmentRow[]>('/api/v1/status', { assess: `${task}/${attempt}` }, 120)`（路径逐字 `/api/v1/status`，查询只有一个键 `assess`，时限 120 秒）。
  - 桩模式：`read(['status', `${task}/${attempt}`, '--json', '--assess'], (mode) => okEnvelope(command, mode === 'empty' ? clone(EMPTY_RUN_ASSESSMENT) : clone(RUN_ASSESSMENT_FIXTURE)))`；夹具从 `'./mock/run-assessment'` 引入（照 t089 对 `getHubTurns` 的写法：引入夹具名并把它用到），夹具文件是 `.ts`（不新增 `src/mock` 的 JSON，那里的 JSON 必须恰好 14 份）。
  - `getStatus()` 一字不改（仍无查询参数、30 秒；t027 的探针断言它的 query 为空）。

### 3. 界面（desktop/web）

3.1 入口
- 新文件 `desktop/web/src/components/RunAssessmentPanel.tsx`（样式在同目录 `RunAssessmentPanel.css`）：**不放在 `desktop/web/src/pages/tasks/` 下**（t011 S1 把那个目录的文件集钉死为恰好 23 个）。它从 `'../../api'` 运行时引 `getRunAssessment`（先例：`desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx` 运行时引 `getHubTurns`）。
- `desktop/web/src/pages/tasks/AttemptDetailView.tsx` 只做接线：在 `state === 'RUNNING'` 时渲染 `<RunAssessmentPanel task={task} attempt={attempt} />`；**其余状态一律不渲染**（NEEDS_REVIEW、PASS、REVISE、ESCALATE、PREPARED、INTEGRATED、CANCELLED、TIMEOUT 等）。
- 位置：`AttemptDetailView.tsx` 里 `.tasks-detail__head` 那一行**之后**、`.tasks-detail__meta` 之前，单独一个 `div`（类名 `tasks-detail__assess`）。**不进 `.tasks-detail__next`，不用 `NextStep`**（t011 的探针要求 RUNNING 时 `.tt-next` 恰为 0）。`.tasks-detail__head` 这一行的内容一字不改。
- 组件自己的 props：`{ task: string; attempt: string }`。它自己取数（不靠 props 传数据）。

3.2 交互（逐字文案）
- 初始：一枚可用的按钮「判断一下」（组件库 `Button`，variant secondary、size sm）。
- 点一下：按钮下面出现行内确认，一行提示逐字「会调用决策模型、花一点钱」，两个按钮「确认」「取消」。**确认之前不发任何请求**；点「取消」回到初始状态，也**不发请求**。
- 点「确认」：发**一次** `getRunAssessment(task, attempt)`；读取中显示一行逐字「正在判断…」。
- 拿到结果后显示下面的结果块；**不轮询**（不许 setInterval、不许用定时器重读）；再点「判断一下」要重新确认一次。
- 请求失败或信封 ok 为假：行内出错块，标题逐字「没能取到判断」，下面一个 `pre` 放内核报错原文（`env.messages` 逐行、用换行连；空就是空）；**不自动重试**。

3.3 结果的四种显示（逐字文案）
- 找到这一行（行的 `attempt` 末段等于当前 attempt 段）且行里有 `assessment` 键：
  - `assessment` 是 null → 一行逐字「决策没开或读不到事件」。
  - `assessment.status === 'answered'`：显示四件——
    - 多久没有新事件：逐字「{n} 秒没有新事件」（n 是 `seconds_since_new_event` 的整数值）；
    - 尾部是否重复：`output_is_repeating` 为真写「尾部在重复」，为假写「尾部没有重复」；
    - 模型给的动作：逐字「建议 {动作}」，动作的中文逐字是 keep_waiting→「继续等」、prepare_next_contract→「准备下一版合同」、collect→「收集证据」；
    - 置信度：`confidence` 不是 null 时逐字「置信度 {0.71}」（两位小数）；是 null 时这一件不显示。
    - `readings` 四个读数**不显示**。
  - `assessment.status === 'no_opinion'`：显示原因原文——`reason` 不是空串时逐字「模型没有意见：{reason 原文}」，是空串或 null 时逐字「模型没有意见」；另外照 3.3 的前两件显示「{n} 秒没有新事件」与尾部是否重复；动作按内核给的 `action` 显示（「建议 {动作}」，中文同上）。
  - `assessment.overridden` 为真 → 额外一行逐字「事实压过了模型」。
  - `assessment.alert` 为真 → 额外一行逐字「决策模型建议注意」。这两行用醒目的色调（`--tt-tone-warning-*` 一类令牌），**不弹窗**、不弹 Toast。
- 找到这一行但行里**没有** `assessment` 键（这一行已经不在运行）→ 一行逐字「这个 attempt 已经不在运行」。
- 没找到这一行 → 走 3.2 的出错块（「没能取到判断」）。

3.4 界面规矩
- 不用 `role="status"`、不用 `role="alertdialog"`、不用 Dialog、不用 Toast；不用 `dangerouslySetInnerHTML`、不用内联 `style={{`；不出现整词 fetch / XMLHttpRequest / EventSource / WebSocket（连注释里都不许）。
- 样式只用 `--tt-*` 令牌；注释之外不写十六进制颜色与颜色函数；除 0 与 1px 外的 px 字面量所在行带 `/* 出处注释 */`。
- 读屏可用：按钮文字逐字就是「判断一下」「确认」「取消」，行内确认块用 `role="group"` + `aria-label`（逐字「运行健康判断」）。

### 4. 用例

4.1 服务（新建 `ts/packages/ui/test/status-assess-routes.test.ts`；用 harness 的假 runner，**不真的调用决策模型**）
- 缺省：请求 `/api/v1/status` 时 runner 收到的 argv 恰是 `["status","--json"]`，时限键是 `api.status.get`。
- 带参数：请求 `/api/v1/status?assess=T072/attempt-001` 时 argv 恰是 `["status","T072/attempt-001","--json","--assess"]`，时限 120 秒（用时限覆盖键 `api.status.assess` 验证它走的是新键）。
- 坏值七种回 400 且 runner 调用 0 次：空串、缺 `/`、两个 `/`、坏任务号、坏 attempt 号、两个 `assess`、值以 `-` 开头。
- 投影与白名单：内核给一行带多出的键（行里多一个键、assessment 里多一个键、readings 里多一个键）→ 多出的键不出现在 data 里；不合格的值（mode 是别的串、action 是别的串、status 是别的串、seconds 是负数、output_is_repeating 是字符串）→ 变成 `<redacted>`；assessment 为 null 原样；缺键不补 null。
- 退出非 0 → 200 信封、ok 为假、messages 带 ERROR 行；超时 → 504、command 是 assess 的 argv；退出 0 但 stdout 不是合法 JSON → 500、提示逐字「内核输出不是合法的 JSON」。
4.2 argv 模板（改 `ts/packages/ui/test/argv-templates.test.ts`，**只加一个 describe**，既有用例一个字不改）
- 用 `parseWithKernel` 解析 `STATUS_ASSESS_ARGV["api.status.assess"]` 通过、json 为真。
- 断言 `STATUS_ASSESS_ARGV` 的键不在 `READ_ROUTE_ARGV` 里；`READ_ROUTE_ARGV` 仍是 28 条、`VALUELESS_FLAGS` 仍只有 `--version` 与 `--json`。
4.3 前端取数（新建 `desktop/web/tests/api-run-assessment.test.ts`）
- 真实模式（注入假 client）：path 逐字 `/api/v1/status`、query 恰是 `{ assess: 'T072/attempt-001' }`、时限 120；信封原样透传。
- 桩模式五态：`data` 给夹具、`empty` 给空样例、`error` 给错误信封、`loading` 永不兑现；深拷贝（改返回值不动夹具）。照 `desktop/web/tests/api-hub-turns.test.ts` 的写法。
4.4 界面（新建 `desktop/web/tests/tasks-run-assessment.test.tsx`）
- 点「判断一下」→ 出现提示逐字「会调用决策模型、花一点钱」与「确认」「取消」；**确认前请求数为 0**；点「取消」后请求数仍为 0。
- 点「确认」→ 请求恰好 1 次、参数是 (task, attempt)；读取中显示逐字「正在判断…」。
- answered：显示「{n} 秒没有新事件」「尾部没有重复」「建议 {动作}」「置信度 0.71」；overridden 为真时显示逐字「事实压过了模型」；alert 为真时显示逐字「决策模型建议注意」。
- no_opinion：显示原因原文（逐字「模型没有意见：http_500」）与事实那两件。
- assessment 为 null：显示逐字「决策没开或读不到事件」。
- 行里没有 assessment 键：显示逐字「这个 attempt 已经不在运行」。
- 请求失败：显示逐字「没能取到判断」与内核报错原文。
- 不是 RUNNING（NEEDS_REVIEW）时没有「判断一下」按钮。
- 拿到结果后推进假计时器，请求数不增（不轮询）。
- 新用例不用 skip / only / todo；既有前端用例一条不改（只加新文件）。

### 5. 兼容性（本片不许破的钉住面）
- t011 S1（`desktop/web/src/pages/tasks/` 的文件集恰 23 个、`desktop/web/src/mock` 的 JSON 恰 14 份）、D12（按钮白名单）、PROBE_DETAIL（RUNNING 时 `.tt-next` 恰 0）；t027 S06 与 api 探针（`getStatus()` 无查询参数）；t075（`desktop/web/src/pages/tasks/tasks-detail.css` 的规则追加位置）；t077（详情页探针）；t089（VALUELESS_FLAGS 不扩、api.ts 引夹具的写法）；t087 S08/S09；t016 / t017 / t018 / t019 / t042（读路由的名字与条数）；t009（视图对 api 只 import type）。
- `AttemptDetailView.tsx` 里除了「加一个 RunAssessmentPanel 的渲染」以外，既有结构、文案与 `.tasks-detail__head` / `.tasks-detail__meta` / `.tasks-detail__next` 的内容一字不改；`.tasks-detail__next` 里不加任何东西。
- `api.ts` 里 `getStatus()` 与其余既有读函数一字不改（只新增函数与类型）。
- `readroutes.ts` 里 `READ_ROUTE_SPECS`、`READ_ROUTE_ARGV`、`FOLLOW_ARGV`、`HUB_INBOX_ARGV`、`VALUELESS_FLAGS` 与 `api.status.get` 的 handler 一字不改（只新增一张表、一个常量、一个分支与一个时限键）。
- 既有测试一个都不删、不改名、不放宽；本片不改任何旧门禁文件（`tests/test_gate_t095_*.py` 是 forbidden）。
- `desktop/web/src/components/` 下既有的 79 个文件一个都不改（本片只在该目录新增两个文件）。
- 站主的真窗口冒烟（仓库外）不在本片的检查里。

### 6. 兼容旧门禁时的规矩
若执行时发现某份旧门禁的探针在本片的新按钮上红了（例如在 RUNNING 的详情页上数可用按钮），照站主 12-01 的测试规则**逐条**列进执行报告的 `contract_conflicts`（文件、用例名、原值 → 需要的值），并停下来报告；**不许**自行放宽或删掉旧断言，**不许**在本片里改旧门禁文件。

## Steps
1. 读 Repository facts 里点名的文件（`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/redaction.ts`、`ts/packages/ui/test/argv-templates.test.ts`、`ts/packages/ui/test/harness.ts`；`scripts/pi_dispatch.py` 的 status 子命令与 `cmd_status`；`ts/packages/dispatcher/src/status.ts` 与 `ts/packages/dispatcher/src/run-health.ts`；`ts/packages/contracts/schemas/status-v1.schema.json`；`desktop/web/src/api.ts`、`desktop/web/src/live/transport.ts`、`desktop/web/src/pages/tasks/AttemptDetailView.tsx`、`desktop/web/src/components/Button.tsx`；`desktop/web/tests/api-hub-turns.test.ts`、`desktop/web/tests/api-hub-metrics.test.ts`；`tests/test_gate_t011_baseline.py`、`tests/test_gate_t027_baseline.py`、`tests/test_gate_t075_baseline.py`、`tests/test_gate_t089_baseline.py`），确认符号与本合同时一致；不一致就停下并报告，不要照抄本文的行号。
2. 按第 1 条写服务：`readroutes.ts` 加 `STATUS_ASSESS_ARGV`、`STATUS_ASSESS_TIMEOUT`、assess 分支（参数校验、argv、时限键、投影、白名单、响应）；`redaction.ts` 加 `statusAssessData` 与 `STATUS_ASSESS_ALLOW`。缺省分支一字不改。
3. 按第 4.1、4.2 条写服务的用例（新建 `ts/packages/ui/test/status-assess-routes.test.ts`；`ts/packages/ui/test/argv-templates.test.ts` 只加一个 describe）。
4. 按第 2 条写 `desktop/web/src/api.ts` 的类型与 `getRunAssessment`，并新建 `desktop/web/src/mock/run-assessment.ts` 的夹具（answered 一份、null 一份、空样例一份）。`getStatus()` 一字不改。
5. 按第 3 条写 `desktop/web/src/components/RunAssessmentPanel.tsx` 与 `desktop/web/src/components/RunAssessmentPanel.css`（逐字文案照抄；不轮询）；`desktop/web/src/components/` 下别的文件一个都不动。
6. 按第 3.1 条改 `desktop/web/src/pages/tasks/AttemptDetailView.tsx`：只在 `state === 'RUNNING'` 时渲染面板，位置在 `.tasks-detail__head` 之后、`.tasks-detail__meta` 之前。
7. 按第 4.3、4.4 条写两份前端用例（新建 `desktop/web/tests/tasks-run-assessment.test.tsx` 与 `desktop/web/tests/api-run-assessment.test.ts`，不改既有用例）。
8. 运行 Validation commands 中与改动相关的检查（V01–V05），记录命令与结果；G01、R01 由内核在候选树上跑。点名跑 t011、t075、t077 这三份门禁（全量 pytest 默认跳过它们）。
9. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01/S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步 V01–V05 结构性必红（'vitest'/'tsc' is not recognized）。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t095_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py -q` · cwd：仓库根 · 超时：5460s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/status-assess-routes.test.ts packages/ui/test/argv-templates.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1800s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`tsc -p tsconfig.json`
- V03（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`，不得出现：`No test files found`
- V04（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/tasks-run-assessment.test.tsx tests/api-run-assessment.test.ts` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`[1-9]\d* passed`，不得出现：`No test files found`
- V05（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`tsc --noEmit`

## Definition of done
- D01：服务有一条显式的判断入口：`GET /api/v1/status?assess=<task>/<attempt-NNN>` 的 argv 逐字是 `["status","<task>/<attempt>","--json","--assess"]`；**缺省不带参数时 argv 仍恰是 `["status","--json"]`**、时限键仍是 `api.status.get`、信封与 SSE 逐字节一致；证据：V01、V02、G01；目的：判断会花钱，只在用户点了之后才发生。
- D02：坏值（空串、缺 `/`、两个 `/`、坏任务号、坏 attempt、两个 `assess`、以 `-` 开头）在起子进程之前回 400，提示逐字，runner 调用 0 次；证据：V01、G01；目的：服务不合法的输入不会变成子进程。
- D03：判断的响应先投影再过白名单：多出的键在行、assessment、readings 三层都被拦下，不合规的值变成 `<redacted>`，null 与缺键各自原样；assessment 的十个键与 readings 的四个读数按合同登记；证据：V01、G01；目的：界面上只有内核真的那几个字段。
- D04：assess 分支的结局映射齐全：退出 0 出 200 信封、退出 0 但 stdout 不是 JSON 出 500「内核输出不是合法的 JSON」、退出非 0 出 ok 为假的 200 信封、超时出 504 且 command 是 assess 的 argv；时限用单独的键 `api.status.assess`（120 秒），不复用 `api.status.get`；证据：V01、G01；目的：接口的每种结局都有确定的形状。
- D05：`STATUS_ASSESS_ARGV` 另立一张表，不并进 `READ_ROUTE_ARGV`；`READ_ROUTE_SPECS` 仍 28 条、`READ_ROUTE_ARGV` 仍 28 条、`VALUELESS_FLAGS` 仍只有 `--version` 与 `--json`；证据：V01、V02、R01、G01；目的：不推翻六份旧门禁钉住的「正好 28 条」。
- D06：前端有 `getRunAssessment(task, attempt)`：真实模式 GET `/api/v1/status`、查询 `{ assess: '<task>/<attempt>' }`、时限 120，桩模式走 read() 并给夹具；`getStatus()` 一字不改（仍无查询参数、30 秒）；证据：V04、V05、V03、G01；目的：读判断的入口是显式的，不影响既有的总览与任务页取数。
- D07：详情页里只有 `state === 'RUNNING'` 的 attempt 有「判断一下」按钮；其余状态没有；按钮在 `.tasks-detail__head` 之后、`.tasks-detail__meta` 之前，不在 `.tasks-detail__next` 里、不用 NextStep；证据：V04、V03、R01；目的：不在跑就没有可判断的东西，也不占「下一步」那一块。
- D08：确认提示逐字「会调用决策模型、花一点钱」，确认前与取消后请求数都是 0，确认后恰好请求一次；再点一次要重新确认；证据：V04；目的：花钱的动作有明确的知情与同意。
- D09：四种显示逐字：answered（秒数没有新事件、尾部是否重复、建议动作、置信度 0.71）、no_opinion（原因原文）、assessment 为 null（「决策没开或读不到事件」）、行里没有 assessment（「这个 attempt 已经不在运行」）；出错时（「没能取到判断」+ 内核报错原文）；证据：V04；目的：界面上说得清是哪种情况。
- D10：被事实压过与提醒各有醒目的一行（逐字「事实压过了模型」「决策模型建议注意」），不弹窗、不弹 Toast；readings 四个读数不显示；证据：V04、R01；目的：提醒看得见但不打断，四个读数是内部的数。
- D11：不轮询：拿到结果后推进假计时器，请求数不增；证据：V04；目的：每次判断都花钱，不能自动反复问。
- D12：`desktop/web/src/pages/tasks/` 的文件集仍是那 23 个（t011 S1）、`desktop/web/src/mock` 的 JSON 仍恰好 14 份、`desktop/web/src/pages` 顶层仍恰好 10 个 `*Page.tsx`、新增样式只用 `--tt-*` 令牌、src 下不出现整词 fetch/XMLHttpRequest/EventSource/WebSocket；证据：R01、G01；目的：不推翻既有门禁钉住的东西。
- D13：`desktop/web/src/pages/tasks/AttemptDetailView.tsx` 除加渲染以外一字不改；`desktop/web/src/api.ts` 里 `getStatus()` 与其余既有读函数一字不改；`ts/packages/ui/src/readroutes.ts` 里 `READ_ROUTE_SPECS` / `READ_ROUTE_ARGV` / `FOLLOW_ARGV` / `HUB_INBOX_ARGV` / `VALUELESS_FLAGS` / `api.status.get` 的 handler 一字不改；证据：R01、V05、G01、scope；目的：既有接口与门禁都不因本片变样。
- D14：既有测试一个都没删、没改名、没放宽；本片没有改任何旧门禁文件；新用例没有 skip/only/todo；证据：V01、V03、V04、R01、review；目的：这一片自己站得住，也不弱化既有测试。
- D15：所有修改都在允许集合内；证据：scope。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如内核的 status 不收 `--assess`、判断的键不是十个、api.ts 的 `getStatus` 已经有查询参数）。
- 必须修改允许范围之外的文件才能继续（例如要在 `desktop/web/src/pages/tasks/` 新增文件、要改 `desktop/web/src/pages/tasks/tasks-detail.css`、要改旧门禁文件 `tests/test_gate_t0*.py`、要改 `desktop/web/src/mock/status.json`、要改 `desktop/web/src/components/` 下既有的文件）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（3600 秒）：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 10800
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与事实核对 15 分钟；服务实现 25 分钟；服务用例 20 分钟；前端实现 25 分钟；前端用例 20 分钟；跑检查 15 分钟；最终报告 10 分钟；合计约 130 分钟（单次 attempt 上限 3600 秒）
- 说明：这三个上限是 `t095-desktop-run-health` 各版本的累计上限（调度器跨版本累计）；本任务已用掉 0 次 attempt、0 秒；R01 那条回归门禁检查自身的超时上限是 5460 秒，不是 attempt 时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D15，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
