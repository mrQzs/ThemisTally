# TASK: t086-desktop-hub-stop-budget

## Identity
- plan_version: 3
- repository: ThemisTally
- base_sha: 5c152f20315626991b4a672323470cc6bab5814a
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
本机服务（ts/packages/ui）把内核第 234 轮已有的 config hub stop 与 config hub budget 从 PENDING 挪进开放的写命令集合：登记两个 action（hub.stop / hub.budget）、拼出各自的 argv、开放两条写路由（POST /api/v1/hub/tasks/<task>/stop 与 POST /api/v1/hub/tasks/<task>/budget），走既有的「预览 → 43 位确认号 → 带 --expect-state 执行 → 退出 4 转 409 → 记进操作表」这条链；正文与理由经 --body-b64 / --reason-b64 交内核，令牌按 action 各认各的形状（v1;task=… 与 v1;task=…;contract=…），执行这一支补 --json；执行时内核退出 3（执行端或 runner 正在办、上限不对、合同重新校验没过）只对这两个 action 转 409，信封带内核原文与 exit_code 3。

## Non-goals
- 不做前端（desktop/** 一个字不动；界面那一片是 T087）。
- 不改内核与 scripts/**；不动 kit_hub.py 的 send --type 停止。
- 不改 hub.reply 的登记、令牌、路由与响应语义（它只跟着第五节第 4 处那个替身判据走）。
- 不改 operations.ts、server.ts、读路由、routes-auth 的条数；不加依赖。
- 不做真内核 budget 用例（本版只做真内核 stop；budget 那部分见第 2 版，理由见「Repository facts」的 A6）。
- 不写站主真服务冒烟（仓库外）：它不是检查，不写进 Validation commands。

## Repository facts
（以下每条都在基线上核对过；行号是那一份基线的，核对时以符号为准。）

- 服务入口 ts/packages/ui/src/writeroutes.ts：STATE_RE（:48）、HUB_REPLY_STATE_RE（:50）、HUB_TASK_RE（:52）、WRITE_ACTIONS（:86，15 个 action）、WRITE_ARGV（:111，16 行示例）、OPEN_WRITE_COMMAND_PATHS（:134，15 条）、PENDING_WRITE_COMMAND_PATHS（:161，现值是 config hub stop 与 config hub budget 两条）、NOT_OPEN_WRITE_COMMANDS（:164，7 条）、validReplyText（:200）、validValue（:262）、validateWriteArgs（:300）、buildWriteArgv（:320 起）、checkPreview（:404 起）、mergeArgs（:385）、previewRoute（:398）、runWrite（:448）、executeWrite（:490）、writeRoutes（:527）。
- ts/packages/ui/src/redaction.ts：PREVIEW_ALLOW 末尾现有 8 条 preview.*（from / to / type / task_id / in_reply_to / rework / carry / sha256_12），allowNonNegativeInt 已导出（null 放行、整数 number ≥ 0、bigint ≥ 0），allowHubLetterTaskId 已导出。
- ts/packages/ui/src/operations.ts：OperationRecord.action 是 readonly string（:33），OperationTable.create(id, action, argv, timeoutSeconds, now)（:79）——按 action 分支退出码时用 op.action 即可，operations.ts 一行不改；writeEnvelope（:170）里 data 恒为 null、output 是 stdout 的非空行、messages 是 messagesOf(stderr)。
- ts/packages/ui/src/kernelenvelope.ts：messagesOf(stderr)（:29）只留 stderr 里以 ERROR 或 WARN 开头的行，逐行过 redactSecrets。所以「内核那一行」必须是 stderr 上一行以 ERROR 开头的文字。
- ts/packages/base/src/secrets.ts 的 redactJsonAllowing：白名单路径末段是 * 时逐元素校验——数组节点本身不校验（路径长 3、深度 2），每个元素单独过校验函数，不合格那一个换成 <redacted>，合格的原样。仓库自己的 ts/packages/ui/test/redaction.test.ts:61 期望 [KEEP_ONE, <redacted>]、:83 期望 [TYPESAFE_API_KEY, <redacted>]。这一条钉死第四节的期望值。
- ts/packages/ui/test/fixtures/fake-write-kernel.mjs 的分支次序：预览一支（argv 里有 --dry-run，:116）→ 读一支（argv 里有 --json 且没有 --dry-run，:138，打 {} 并 process.exit(FAKE_KERNEL_EXIT)）→ 执行一支（FAKE_WRITE_PLAN，:144 起）。写命令的执行 argv 一定带 --expect-state=，读命令不带——这是第五节第 4 处收窄判据的依据。
- 内核（Python 是本机服务真正起的那一份，scripts/pi_dispatch.py → scripts/kit_config.py → scripts/kit_roles.py → scripts/kit_hub.py）：
  - 解析器 scripts/kit_config.py:1756–1782：config hub stop 有 --task（必填）、--body-b64（必填）、--dry-run、--expect-state、--json；config hub budget 有 --task（必填）、--attempts（type=int，必填）、--reason-b64（dest 是 reason_b64，必填）、--dry-run、--expect-state、--json。两条都没有 --yes。
  - 令牌 scripts/kit_roles.py:1897 HUB_STOP_STATE_RE = v1;task=(?:[0-9a-f]{64}|absent)、:1902 HUB_BUDGET_STATE_RE = v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)（内核这两条没有锚点；服务侧本片写带锚点的版本，见第三节）。
  - 预览 scripts/kit_roles.py:1943（stop：顶层键 dry_run、action 取 hub.stop、preview、needs_yes 为假、notes、state；preview 的键是 from / to / task_id / type（停止）/ chars / sha256_12）与 :2004（budget：preview 的键是 task_id / version / attempts_used / max_attempts_total / max_wall_seconds_total / chars / sha256_12；version 与两个上限都是 [现在, 追加之后] 两元数组，「现在」那一项可能是 null）。
  - 落地 JSON：stop 是 {delivered, audit, notes: []}（:1946）、budget 是 {contract, attempts, audit, notes: []}（:2007）。
  - 退出码：stop 没登记 / 已结项 / 已停止 → 退出 2（kit_roles.py:1953 的 _hub_stop_target）；budget 没登记 / 已结项或已停止 / 合同还没写 → 退出 2；budget 的上限不对、Budget 行不唯一、执行端正在办、runner 正在办、合同重新校验没过 → 退出 3（kit_hub.py:8256 的 HubError(..., EXIT_BLOCKED)）；两条命令都可能因等锁超时退出 3。
  - budget 的预览遇到执行端正在办不报错，写进 notes（kit_hub.py:8243–8245）。
- A6（本版最大的风险，已核实）：config hub budget 确认时走 kit_hub.py:8130 raise_budget，它最后调 revalidate_contract（:3053），那里面真跑 derive-json --force（:3056）与 validate（:3065），再走 contract_requirements（:3174：forbidden_paths 要含本片门禁、要有「基线应失败」的门禁检查与「基线应通过」的回归检查、执行模型与 integration 授权）。内核自己的用例 tests/test_kit_roles.py:3598 build_budget 用的是 derive-json 的替身（derive_budget，:3590），照搬不得。本版因此不做真内核 budget 用例，第 2 版单独做；夹具要摆一份过得了 derive-json + validate 的完整合同（放一个空提交当 base_sha、合同写在 .agent/plans/ 下、state.json 里登记主任务与合同键、runs 里摆领取过的 attempt）。
- A1–A5、A7 已核实：OperationRecord 带 action（见上），退出 3 的分支可以在 runWrite 里按 op.action 分；现有路由里没有 POST /api/v1/hub/tasks/… 这类路径（既有 hub.reply 那条是 POST /api/v1/hub/inbox/<id>/reply，与新的两条不撞）；write-argv.test.ts 与 write-config.test.ts 用各自的行表，不遍历 WRITE_ACTIONS 与 WRITE_ARGV 的全表；子进程的 CODEKIT_ACTOR 是 user-ui（kernelenv.ts），审计行的 actor 应是 user-ui。
- 工具链与锁文件：ts/ 下 Bun + Vitest（整包跑法见 Validation commands 的 V03），类型检查 node node_modules/typescript/bin/tsc -p tsconfig.json；依赖用 bun install --frozen-lockfile 装；ts/bun.lock 与 ts/packages/ui/package.json 不许改。
- 基线检查（内核在执行之前跑过，执行端不必重跑）：tests/test_gate_t001 到 t085 在基线上是绿的（R01）；write-argv.test.ts 的 W2 现在是绿的（开放 15 条 + PENDING 2 条 = 内核 17 条带 --dry-run 的命令，逐条相等、互不相交）；本片把两条命令挪进开放集合（开放 17 条、PENDING 变空数组），W2 的比对写法不变，仍然相等。
- 门禁的钉住面（改到的每个文件都用文件名在 tests/test_gate_*_baseline.py 里搜过）：
  - tests/test_gate_t083_baseline.py：S02（OPEN 含恰好一条 config hub reply、旧 14 条都在、PENDING 导出保留且不再含 config hub reply、WRITE_ARGV 旧 15 行的键都在、文件里不许再出现 14 时代的四种条数说法、文件头前 10 行要有 hub reply）、S03（STATE_RE 与 HUB_REPLY_STATE_RE 一字不改、checkPreview 引到它、executeWrite 里有字面量 hub.reply 且 --json 排在 --expect-state= 之前）、S04（PREVIEW_ALLOW 里 8 条 preview.* 逐条、都在 running_turns 那条之后、白名单里没有 state 与 unreadable）、S05（README 的 hub.reply 那行逐字、被钉住的几句与「14 条写路由」仍在）、S06（write-argv.test.ts 的四处改法与两张表比内核集合的写法、替身只加两处、没有 skip/only/todo）。t083 的替身检查（_fake_kernel_problems）只查 SUBACTIONS 的对象字面量、SUBACTIONS.hub.reply 那一行与 stateFor 的 hub.reply 一支，不钉「读一支」的判据。
  - tests/test_gate_t031_baseline.py：替身的 hub 那一组字面量逐字（不许往字面量里加键）、WRITE_ACTIONS 不少于 14、WRITE_ARGV 不少于 15 行、OPEN 不少于 14 且旧 14 条都在、PENDING 导出保留且不含 config hub set 与 config hub unset、PREVIEW_ALLOW 的 binding_changes 行不少于 12 条、allowPreviewName 保留；替身只查 T019/T020 点名的记号还在，不钉「读一支」的判据。
  - tests/test_gate_t019_baseline.py 与 tests/test_gate_t020_baseline.py：writeroutes.ts 的五个 400 提示原文、--dry-run/--json/--expect-state=/--yes/redactJson/PREVIEW_ALLOW 等记号、九条旧路由名、旧 action 名、旧命令路径。
  - tests/test_gate_t016_baseline.py：redaction.ts 的四个校验器与枚举取值。
  - README：tests/test_gate_t042_baseline.py、tests/test_gate_t076_baseline.py、tests/test_gate_t080_baseline.py、tests/test_gate_t083_baseline.py 逐字钉着「23 条读路由、预览、14 条写路由」「本片加的 23 条只读数据路由」以及全文至少一处「14 条写路由」。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/writeroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/README.md
  - ts/packages/ui/test/write-argv.test.ts
  - ts/packages/ui/test/redaction.test.ts
  - ts/packages/ui/test/fixtures/fake-write-kernel.mjs
  - tests/test_gate_t083_baseline.py
- allowed_new_files:
  - ts/packages/ui/test/hub-stop-budget-routes.test.ts
  - ts/packages/ui/test/hub-stop-budget-real.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t086_*.py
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

tests/test_gate_t083_baseline.py 只许改下面点名的两处（站主 2026-11-28 的答复一、二），其余一字不动：
1. 第 101 行 PREVIEW_TAIL 里 preview → type 那一项的枚举取值（回复）改成（回复, 停止）——即那一项的取值列表由只有 回复 改成 回复 与 停止 两个，行的其余部分一字不动；
2. 第 583–584 行 expect(open).toHaveLength(15) 那句与配套的 problems.append 文案里的 15 改成 17。

第 581–582 行（toHaveLength(14) 的那句）不要动：文件里不再有 14，那条断言自然不成立。

## Behavior contract

### 一、登记与校验（writeroutes.ts）
- WRITE_ACTIONS 加两条（既有 15 个 action 一条不改、不改名、不删）：
  - hub.stop 这一项：required 是 task 与 text 两项，optional 是空数组；
  - hub.budget 这一项：required 是 task、attempts、reason 三项，optional 是空数组。
- validValue 加两支（提示固定、不回显请求里的值）：
  - attempts：必须是 number、是整数、在 1–20 之间；不合格 → 400「attempts 不合法」。20 是内核写死的上限（kit_hub.py:8156）；「大于现在的上限」与「至少是已用掉的加 2」是组合规则，交给内核（内核退出 3）。
  - reason：用既有的 validReplyText（去首尾空白后 1–2000 码点，C0 只许制表符、换行符、回车符，无 DEL、无孤立代理项）；不合格 → 400「reason 不合法」。
  - text 那一支既有，照用（400「text 不合法」）；task 那一支既有（^T[0-9]{3,6}$，400「task 不合法」）。
  - 理由的上限：内核对 --reason-b64 只要求「去掉首尾空白不空」，服务取 2000 码点，与正文同一口径；这一条是服务侧的有意上限。
- 其余四类 400 的提示照旧：正文不是对象 →「请求体必须是 JSON 对象」；action 不在登记表里 →「action 不合法」；未知键 →「参数含有未知键」；缺必填键 →「参数缺少必填键」。不合格时不起子进程。

### 二、argv 与开放集合
- OPEN_WRITE_COMMAND_PATHS 加两条（既有 15 条不改、不删）：config hub stop、config hub budget（共 17 条）。
- PENDING_WRITE_COMMAND_PATHS 导出保留，值变成空数组；那段注释改写成「config hub stop、config hub budget 已挪进开放集合（r3 第 234 轮，D2b）」。
- NOT_OPEN_WRITE_COMMANDS 一条不动。
- WRITE_ARGV 加两行示例（既有 16 行不动，共 18 行）：
  - hub.stop 这一行：config、hub、stop、--task=T086、--body-b64=ZGVtbyBzdG9wIGJvZHk=；
  - hub.budget 这一行：config、hub、budget、--task=T086、--attempts=5、--reason-b64=ZGVtbyBidWRnZXQgcmVhc29u。
  - ZGVtbyBzdG9wIGJvZHk= 是 ASCII 正文 demo stop body 的标准 base64；ZGVtbyBidWRnZXQgcmVhc29u 是 ASCII 正文 demo budget reason 的标准 base64（合同端算过，执行端要自己再解一遍核对）。
- buildWriteArgv 加两支，次序写死：
  - hub.stop：config、hub、stop、--task=<task>、--body-b64=<base64>；
  - hub.budget：config、hub、budget、--task=<task>、--attempts=<n>、--reason-b64=<base64>。
  - base64 是正文 UTF-8 的标准 base64（A–Z a–z 0–9 + /，补齐到 4 的倍数）：Buffer.from(text, utf8).toString(base64)；不裁剪、不换行、不用 base64url、不加引号。
  - 基础 argv 里不含 --dry-run、--json、--expect-state、--yes（W3 钉着）；这两条命令内核也没有 --yes。
- writeroutes.ts 文件头与各处注释里写死的条数改成：17 条写路由、17 个写 action、18 条示例、恰好 17 条；文件头前 10 行那份命令名单里补上 hub stop 与 hub budget（hub reply 那一项留着，T083 钉着）。
- 文件里现存的 15 时代说法——十五条写路由（第 3、40、287、539 行）、十五个写 action（第 85 行）、十五条写命令 与 十六条示例（第 105 行）、恰好 15 条（第 131 行）——这五种一处都不许再出现（改成 17 / 17 / 18 的说法）；14 时代的四种说法（十四条写路由、十四个写 action、十五条示例、恰好 14 条）本来就不在文件里，也不许再出现。

### 三、令牌、执行与路由
- 服务另写两条带锚点的令牌正则（内容照抄内核，注释注明出处 scripts/kit_roles.py:1897 与 :1902）：
  - HUB_STOP_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent)$/u
  - HUB_BUDGET_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)$/u
- checkPreview(parsed, action) 四选一：hub.reply → HUB_REPLY_STATE_RE；hub.stop → HUB_STOP_STATE_RE；hub.budget → HUB_BUDGET_STATE_RE；其余 action → 既有的 STATE_RE（一个字不改）。形状不对 → 500「内核的预览不合格」、不发确认号。令牌只认本 action 自己的形状。
- 执行 argv：基础 argv 之后依次是——当 action 是 hub.reply、hub.stop、hub.budget 三个之一时补 --json（这三者用字面量字符串比较，hub.reply 那一个字不改，另加 hub.stop 与 hub.budget），然后是 --expect-state=${state}，最后是仅当预览 needs_yes 为真时才给的 --yes。--json 不进基础 argv；--json 要排在 --expect-state= 之前；这三个 action 的预览 needs_yes 恒为假，所以执行 argv 里没有 --yes。
- 退出码与信封：
  - 退出 0 → 200；data 恒为 null，output 是内核 stdout 的非空行逐行过 redactSecrets（服务不解析它）；
  - 退出 4（内核报「在预览之后变了」）→ 409 的七字段信封（exit_code 是 4）、操作记 stale（既有行为，不动）；
  - 退出 3 只对 hub.stop 与 hub.budget：→ 409 的七字段信封，exit_code 是 3，messages 是内核原文（stderr 那一行），操作记 failed、reason 是 exit（不加新的操作状态，operations.ts 一行不改）；
  - 其他 action 的退出 3 照旧 → 200、ok 为假、操作记 failed；
  - 预览时内核退出 3（上限不对等）照旧 → 200、ok 为假、不发确认号（既有行为，不动）。
  - 理由：409 在这里的意思是「这次没写成，要重新预览」，与退出 4 同义；确认号已经用掉，用 503 加 Retry-After 会引着客户端拿同一个确认号重发。界面按 exit_code 区分 4（状态变了）与 3（正在办或没校验过，稍后再试）。
- 两条写路由（都 POST、都要会话与 CSRF、正文是 JSON 对象、不标 public）：
  - 路由名 api.hub.tasks.stop，路径 /api/v1/hub/tasks/<task>/stop，正则 /^\/api\/v1\/hub\/tasks\/([^/]+)\/stop$/u，路径参数键 task（mergeArgs 照旧：路径参数压正文）。
  - 路由名 api.hub.tasks.budget，路径 /api/v1/hub/tasks/<task>/budget，正则 /^\/api\/v1\/hub\/tasks\/([^/]+)\/budget$/u，路径参数键 task。
  - 正文：stop 是 text 与 confirmation 两项；budget 是 attempts、reason、confirmation 三项；正文里的 task 被路径参数压过；confirmation 不进 args。
  - 预览走既有的 POST /api/v1/preview：stop 的 action 取 hub.stop、args 取 task 与 text；budget 的 action 取 hub.budget、args 取 task、attempts、reason。

### 四、预览白名单（redaction.ts 的 PREVIEW_ALLOW）
- 改一行：preview → type 那一行，枚举取值由只有 回复 改成 回复 与 停止 两个（stop 的 type 是 停止；同一路径命中时全部规则都要过，所以只能加取值、不许再加第二条 preview.type）。
- 末尾追加 4 条（都在既有 8 条 preview.* 之后，仍排在 running_turns.* 那条之后）：
  - preview → version → *（校验函数 allowNonNegativeInt）；
  - preview → attempts_used（校验函数 allowNonNegativeInt）；
  - preview → max_attempts_total → *（校验函数 allowNonNegativeInt）；
  - preview → max_wall_seconds_total → *（校验函数 allowNonNegativeInt）。
- * 是逐元素（base 的 redactJsonAllowing：路径末段是 * 时数组节点本身不校验，每个元素单独过校验函数，不合格那一个换成 <redacted>，别的元素原样；仓库自己的 redaction.test.ts:61、:83 钉着这个语义）：
  - 「现在」那一项可能是 null，allowNonNegativeInt 放行 null；整数 number ≥ 0 与 bigint ≥ 0 都放行；负数、小数、字符串不合格。
  - 逐元素的期望值（照抄，别写成整个数组一起遮）：
    - version=[2,3] → 原样 [2,3]；version=[null,3] → 原样 [null,3]；version=[-1,4] → [<redacted>, 4]；version=[1.5,2] → [<redacted>, 2]；version=[3,2] 里第一个是字符串时 → [<redacted>, 2]。
    - max_attempts_total=[6,9] → 原样；max_attempts_total=[6,9] 里第二项是字符串时 → [6, <redacted>]；max_attempts_total=[-1,3] → [<redacted>, 3]。
    - max_wall_seconds_total=[0,60] → 原样；max_wall_seconds_total=[-1,3] → [<redacted>, 3]；max_wall_seconds_total=[1.5,3] → [<redacted>, 3]。
- 不登记 preview.chars（整数照 redactJson 的默认口径放行）、不登记 preview.decision、preview.facts_checked。
- stop 的 preview.from（站主）、preview.to（womovie-c8）、preview.task_id（T086 形状）、preview.sha256_12 复用既有的那几条，取值相合，一行不动。binding_changes 那 12 行与其余既有行一行不动；白名单里仍然没有 state 与 unreadable 键。

### 五、替身用例（新建 ts/packages/ui/test/hub-stop-budget-routes.test.ts）
- 写法照 ts/packages/ui/test/write-config.test.ts：进程内 createApp + writeRoutes({runner, confirmations, operations})，内核子进程走 test/fixtures/fake-write-kernel.mjs（python 用跑测试的这个 Node）；报告用 support.ts 的 readReport/argvsOf；等子进程起来照 kernel-runner.test.ts 的 waitForBegin 写法，不许固定睡几百毫秒。
- 替身要改四处（只许这四处；T019 点名的记号 FAKE_KERNEL_REPORT、FAKE_WRITE_PREVIEW、FAKE_WRITE_PLAN、FAKE_WRITE_GATE、FAKE_WRITE_BEGIN、--dry-run、--expect-state、ok、stale、audit-fail、pause 一个都不许少、不许改）：
  1. SUBACTIONS 的对象字面量一字不动（t031 D11 用正则逐字钉着 hub 那一组 set 与 unset）。在 const SUBACTIONS = {…}; 之后另起两行：SUBACTIONS.hub.stop = hub.stop 与 SUBACTIONS.hub.budget = hub.budget（右边都是字符串字面量 hub.stop 与 hub.budget；作用与往字面量里加键相同：deriveAction 照样把 config hub stop 推成 hub.stop）。
  2. stateFor(action, items) 加两支：action 是 hub.stop 时给 v1;task=<64hex>（种子 task:hub.stop）；action 是 hub.budget 时给 v1;task=<64hex>;contract=<64hex>（种子 task:hub.budget 与 contract:hub.budget）；其余 action 照旧。
  3. FAKE_WRITE_PLAN 加一档 busy：退出 3，stderr 写一行 ERROR: T086 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试），stdout 空。
  4. 「读一支」的判据收窄一处（本版新增）：把那个 if 的条件从「argv 里含 --json」改成「argv 里含 --json 且 argv 里没有以 --expect-state= 开头的项」——写法用 includes 配 some 的组合，参数逐字是 --json 与 --expect-state=（some 的判据是某一项以 --expect-state= 开头）。写命令的执行一支永远带 --expect-state=（合同第三节），读命令不带，所以三个 hub 写命令的执行落到 FAKE_WRITE_PLAN 那一支，第 3 条的 busy 档才可达；读命令那一支的行为（打 {} 并按 FAKE_KERNEL_EXIT 退出）一个字不变。
     - 这一处改动的已知影响（照实核对过，不许再改别的）：hub.reply 的执行（带 --json 与 --expect-state=）从「读一支」改走「执行一支」——成功时 stdout 是替身 ok 档那行「已写入 execution = manual」（写命令的 data 恒为 null、output 只是 stdout 的非空行，服务不解析它），退出 0 → 200 不变；FAKE_KERNEL_EXIT=4 时仍退出 4 → 409、exit_code 4、操作记 stale 不变。既有 ts/packages/ui/test/hub-reply-routes.test.ts 一个字都不用改、既有用例照旧绿。
     - t083 与 t031 的门禁都不钉这一处判据（它们只查 SUBACTIONS 的字面量、SUBACTIONS.hub.reply 那一行、stateFor 与 T019/T020 的记号），所以 R01 不受影响。
- 用例清单（每条都要有断言）：
  1. 合法基线：预览 POST /api/v1/preview（stop 的 action 取 hub.stop、args 取 task 与 text；budget 的 action 取 hub.budget、args 取 task、attempts、reason）→ 200；data.confirmation 是 43 位；data.preview 是内核整份 JSON（顶层键 dry_run/action/needs_yes/notes/preview，顶层 state 已被拿掉）；令牌原文不出现在响应正文里。
  2. 八类 400 各一例（stop 与 budget 各一半）：正文带未知键 →「参数含有未知键」；缺必填键 →「参数缺少必填键」；task 不是 T0xx →「task 不合法」；attempts 取 0 / 21 / 1.5 / 字符串 5 / true →「attempts 不合法」；text 空（只有空白）与超长（2001 码点）→「text 不合法」；reason 空与超长 →「reason 不合法」；text 与 reason 含 C0 控制字符 → 对应提示。每一例都断言不起子进程（报告里没有 begin 行）。
  3. 执行的 argv：预览拿号后执行 POST /api/v1/hub/tasks/T086/stop（与 /budget），替身报告里的 argv 逐项是 config、hub、stop、--task=T086、--body-b64=<b64>、--json、--expect-state=<令牌>，与 config、hub、budget、--task=T086、--attempts=5、--reason-b64=<b64>、--json、--expect-state=<令牌>（--json 在 --expect-state= 之前；没有 --yes）；base64 解出来逐字等于请求里的正文与理由。
  4. 令牌不外泄：响应正文、替身报告的 expect_state 字段与整条令牌逐字一致，正文里不出现令牌原文。
  5. 409 四种（照 write-config.test.ts 的四查法）：确认号缺失、过期、用第二次、换了参数 → 409，两种提示原文照旧；四种都没有带 --expect-state= 的 begin 行。
  6. 退出 4 → 409：FAKE_WRITE_PLAN=stale → 409、exit_code 是 4、操作记录 state 是 stale。
  7. 退出 3 → 409：FAKE_WRITE_PLAN=busy → 409、exit_code 是 3、messages 恰是那一行 ERROR: T086 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）、操作记录 state 是 failed、reason 是 exit；另加一例 hub.reply 在同一档（FAKE_WRITE_PLAN=busy）下仍回 200、ok 为假（这一支只对 hub.stop 与 hub.budget 转 409）。
  8. 坏令牌 → 500：把 FAKE_WRITE_PREVIEW 覆盖成一份 action 仍是 hub.stop、但 state 是别的形状（例如 v1;config=<64 个 0>）的预览 → 500「内核的预览不合格」、不发确认号；hub.budget 那一支另给一例 state 是 v1;task=<64hex>（缺 contract 段）的 → 同样 500。
  9. 预览的 action 与请求不同时 → 500「内核的预览不合格」。
  10. 白名单：stop 的预览 preview.type 是 停止 时原样放行；budget 的预览里 preview.version、preview.attempts_used、preview.max_attempts_total、preview.max_wall_seconds_total 是合格数值时原样放行，越界的值逐元素遮成 <redacted>（照第四节的期望值：version=[-1,4] → [<redacted>, 4]，max_attempts_total=[6,9] 里第二项是字符串时 → [6, <redacted>]，max_wall_seconds_total=[-1,3] → [<redacted>, 3]；好的那一个元素原样留着，不是整个数组一起遮）。

### 六、真内核用例（新建 ts/packages/ui/test/hub-stop-budget-real.test.ts，本版只做 stop）
- 写法照 ts/packages/ui/test/hub-reply-real.test.ts：git 夹具仓库（系统临时目录，不写进仓库）、startService({repo, assets, python, kernel: join(REPO_ROOT, scripts, pi_dispatch.py)})、引导地址拿会话 cookie；夹具里只写普通文字。
- 夹具的信箱状态 state.json：主任务 T086 登记进去、状态 active，形状照 tests/test_kit_roles.py:3184 build_reply 那份主任务（status、stages 九个后缀等键齐），不要只摆 status 与空 stages；写出来之后先跑一次真内核看它要什么键，缺什么补什么（夹具在临时目录里，补夹具不算越界）。
- 用例清单：
  1. 预览 → 确认 → 落信：预览回 200（data.preview.preview.from 是 站主、to 是 womovie-c8、type 是 停止、task_id 是 T086、chars 是正文去空白后的码点数、sha256_12 是 12 位小写十六进制；响应正文里搜不到正文原文）；带确认号执行 → 200、data 是 null、output 里有内核 --json 的行（delivered 与 audit）；随后 <仓库>/.agent/mailbox/inbox/womovie-c8/ 下多出一封信，头部 from 是 站主、type 是 停止、task-id 是 T086。
  2. 审计：<仓库>/.agent/audit/hub.jsonl 多一行，含 chars 与 sha256（其前 12 位与预览的 sha256_12 相同）、actor 是 user-ui、不含正文原文。
  3. 并发保护：预览之后改 state.json 里 T086 的 status（改成 blocked），再带同一个确认号执行 → 409、exit_code 是 4、操作记录 state 是 stale；收件箱目录与 .agent/audit/hub.jsonl 逐字节不变（执行前后各读一次比字节）。
  4. 已结项 → 预览 200、ok 为假、exit_code 是 2、messages 是内核原文（内含「已结项」）；收件箱与审计不变。
- 真内核 budget 的那几例（预览字段 → 确认 → 合同出新版本、审计 validated 为真；预览后改状态 → 409 与 4；执行端正在办 → 预览 notes 有那一句、确认 → 409 与 3；attempts 太小 → 预览 200、ok 假、exit_code 3）本版不做，见第 2 版。

### 七、README（ts/packages/ui/README.md）
- 写路由表加两行（照既有行的写法与列宽）：
  - POST /api/v1/hub/tasks/<task>/stop    config hub stop --task=<task> --body-b64=<base64>（90 秒）
  - POST /api/v1/hub/tasks/<task>/budget    config hub budget --task=<task> --attempts=<n> --reason-b64=<base64>（90 秒）
- 「写操作」一节另起两条，讲 hub.stop 与 hub.budget：action 逐字 hub.stop / hub.budget；必填 task、text / task、attempts、reason；正文与理由经 --body-b64 / --reason-b64 交（标准 base64 的 UTF-8）；执行这一支带 --json（内核交 delivered/audit/notes 或 contract/attempts/audit/notes，服务不解析它、data 恒为 null）；令牌是 v1;task=… 与 v1;task=…;contract=… 两种（服务按 action 另核）；执行时内核退出 3 → 409、exit_code 是 3（界面据此提示「稍后再试」，与退出 4 的 409 分开），预览退出 3 照旧回 200、ok 为假。
- 条数与名单：改 README 之前，先用文件名在 tests/test_gate_*_baseline.py 里搜 README.md，把每一处钉住 README 的断言逐条抄下来；被逐字钉住的句子一个字不动（含「23 条读路由、预览、14 条写路由」「本片加的 23 条只读数据路由」，以及全文里那处「14 条写路由」——t083 的 S05 要求全文至少保留一处「14 条写路由」）；只改没被钉住的计数：「写操作」一节与「已知限制」里那两处条数改成 17，并把「已知限制」里「写路由覆盖 N 条」的那份名单补上 hub reply、hub stop、hub budget。
- 其余既有段落（「## 日志跟随」「状态码：201 作业创建成功」「**作业表只在内存里**」「第 2 片加 20 条只读数据路由」等）一字不动。

### 八、兼容性（被钉住的面，逐条点名）
1. ts/packages/ui/test/write-argv.test.ts（本片只许改下面点名的六处，其余一字不动、不许 skip/only/todo）：
   - W1 的 --yes 用例：内核的 config hub stop 与 config hub budget 都没有 --yes，把 hub.stop 与 hub.budget 归到「不该接受 --yes」那一支（与 hub.reply 同一支或新起一支），其余 action 照旧要求 --yes。
   - W2 的 describe 标题里的「= 15 条」改成「= 17 条」；expect(open).toHaveLength(15) 改成 toHaveLength(17)；那两行注释保留「config hub reply 已挪进开放集合」这句话，另加一句「config hub stop、config hub budget 已挪进开放集合（r3 第 234 轮，D2b）」；「两张表合起来与内核集合相等、互不相交」的写法不动。
   - W2 里那个 it 的标题「OPEN_WRITE_COMMAND_PATHS 恰好 15 条」改成「恰好 17 条」（标题与断言不许打架）。
   - W3 的 examples 表加两条：hub.stop 对应 task T086 与 text demo stop body；hub.budget 对应 task T086、attempts 5、reason demo budget reason；四个禁用开关那部分不动。
   - W4 的 action 名单那个 Object.keys(WRITE_ACTIONS).sort() 的期望数组加 hub.budget 与 hub.stop（字典序：hub.budget < hub.reply < hub.set < hub.stop < hub.unset）；新增（不许改写既有用例）hub.stop 与 hub.budget 的取值用例与 buildWriteArgv 的逐项断言。
2. ts/packages/ui/src/redaction.ts 的 PREVIEW_ALLOW：t019、t031、t083 钉着既有那些行 —— 本片只改 preview.type 那一行的取值并在末尾追加 4 条，那些行一行不动。
3. ts/packages/ui/src/writeroutes.ts：t019、t020、t031、t083 钉着旧 action 名、旧命令路径、五个 400 提示原文、那四个开关的记号、九条旧路由名、旧 OPEN 的 14 条、PENDING 的导出 —— 本片只加不改（OPEN 加两条、PENDING 变空数组、登记表加两条、示例表加两行、路由表加两条、令牌正则加两条）。
4. ts/packages/ui/README.md：见第七节。
5. tests/test_gate_t083_baseline.py：只许改 Scope 里点名的两处；其余断言一字不动。
6. 替身 ts/packages/ui/test/fixtures/fake-write-kernel.mjs：只许改第五节点名的四处；SUBACTIONS 的对象字面量一字不动。
7. 前端（desktop/web/**）：本片一个字都不动。
8. 第 2 版要做的事（本片不落地、不改任何文件）：真内核 budget 用例（第六节末尾那条），它要改 ts/packages/ui/test/hub-stop-budget-real.test.ts（届时是修改文件）。
9. base 的白名单语义（ts/packages/base/src/secrets.ts 的 redactJsonAllowing）：路径末段是 * 的规则逐元素校验——坏的是那一个元素，不是整个数组。本片不得改 base，也不许在服务这一侧另写一套遮蔽逻辑来凑别的期望；白名单路径末段的 * 一律按逐元素理解（第四节与用例 10 的期望值照此）。

## Steps
1. 读基线：读 ts/packages/ui/src/{writeroutes,redaction,operations,kernelenvelope}.ts、ts/packages/ui/test/{write-argv,write-config,redaction,hub-reply-routes,hub-reply-real}.test.ts、test/support.ts、test/harness.ts、test/fixtures/fake-write-kernel.mjs、ts/packages/ui/README.md，以及 scripts/kit_config.py（两条命令的解析器）、scripts/kit_roles.py（cmd_hub_stop / cmd_hub_budget 与两条令牌正则）、scripts/kit_hub.py（owner_letter、owner_send、owner_budget、budget_plan、raise_budget）；并用文件名在 tests/test_gate_*_baseline.py 里搜 writeroutes.ts、redaction.ts、README.md、write-argv.test.ts、fake-write-kernel.mjs，把每一处钉住这五个文件的断言逐条读一遍，确认本合同的写法与它们一致；不一致就停下报告，不要照抄本文的行号。
2. writeroutes.ts 的登记与校验（第一节）：WRITE_ACTIONS 加两条；validValue 加 attempts 与 reason 两支。
   - 验收：替身用例与 W4 的八类 400 都绿；风险：把 base 的 TASK_ID_RE（小写 slug）当主任务号。
3. writeroutes.ts 的 argv 与开放集合（第二节）：buildWriteArgv 加两支、WRITE_ARGV 加两行、OPEN 加两条、PENDING 变空数组、文件头与各处注释里的条数改成 17 / 17 / 18（15 时代那五种说法一处都不许留）。
   - 验收：W1（--yes 豁免）、W2（17 条且与内核集合相等）、W3（基础 argv 干净）全绿；风险：base64 算错（用例里解回来核对）。
4. writeroutes.ts 的令牌、执行与路由（第三节）：两条带锚点的正则、checkPreview 四选一、executeWrite 补 --json（三个 hub action）、runWrite 里 hub.stop 与 hub.budget 的退出 3 → 409、两条写路由。
   - 验收：替身用例的 argv 逐项断言、坏令牌 500、退出 4 与退出 3 两条 409 全绿；风险：--json 混进基础 argv（W3 会红）；退出 3 的分支误伤别的 action。
5. redaction.ts 的白名单（第四节）：改 preview.type 那一行，末尾追加 4 条；遮蔽语义按逐元素（坏的是那一个元素）。
   - 验收：redaction.test.ts 的新 describe 绿（合格值原样、越界的那一个元素遮成 <redacted>、好的那一个原样留着）；风险：动了 binding_changes 那 12 行（t031/t019 会红）；把逐元素写成整个数组一起遮（用例 10 会红）。
6. 替身与既有用例（第五节 + 兼容性第 1、6 条）：改 fake-write-kernel.mjs 的四处、改 write-argv.test.ts 的六处、改 redaction.test.ts（追加一个 describe）、新建 hub-stop-budget-routes.test.ts。
   - 验收：三份文件全绿；hub-reply-routes.test.ts 一个字都没改、它的既有用例仍绿；风险：改写既有断言（不许）；替身改到第五处（不许）。
7. 真内核 stop 用例（第六节）：新建 hub-stop-budget-real.test.ts。
   - 验收：四条用例绿；只在临时夹具仓库里写文件；风险：Windows 上真内核慢（时限已放宽）、state.json 的键不全（照 build_reply 的形状补）。
8. README（第七节）：路由表加两行、「写操作」另起两条、条数照门禁的钉住口径改。
   - 验收：t042、t076、t080、t083 的 README 断言仍绿（R01）。
9. 门禁那两处（Scope 末尾）：改 tests/test_gate_t083_baseline.py 的第 101 行与第 583–584 行，逐字照合同写。
   - 验收：R01 里 t083 绿；风险：改了别的行。
10. 跑检查并写报告：跑 Setup 与 Validation commands 里与改动相关的检查，把命令与结果写进执行报告；遇到合同没有定义的行为就停下报告。
    - 两条硬规矩：① 遇到合同与既有测试或门禁冲突时不要越界改范围外的文件——写进执行报告的 contract_conflicts，继续做范围内能做的部分；② 临时文件不许写到固定路径，照 AGENTS.md 用 mktemp 建临时目录，用完在同一条命令里删掉。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这一步 V01–V03 结构性必红（基线上也红，还会被当成「基线上该红」放过去）。装依赖之后不要改 ts/package.json、ts/bun.lock（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-stop-budget-routes.test.ts packages/ui/test/hub-stop-budget-real.test.ts packages/ui/test/write-argv.test.ts packages/ui/test/redaction.test.ts packages/ui/test/write-config.test.ts packages/ui/test/write-routes.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`node node_modules/typescript/bin/tsc -p tsconfig.json` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^$`
- V03（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：3600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t086_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py -q` · cwd：仓库根 · 超时：5040s · 期望退出码：0 · 输出须匹配：`\d+ passed`

（V01 与 V03 的 --maxWorkers=4 --minWorkers=1 必须一起给：vitest 2.1.8 只给 --maxWorkers 会报 RangeError（minThreads 与 maxThreads 冲突，minWorkers 缺省是核数减一）；默认按核数开 worker，每个再起 Python/Node/Bun 子进程，本机 16 核跑不下。限并发只走在命令行上，不改 ts/vitest.config.ts。）

## Definition of done
- D01：WRITE_ACTIONS 登记 hub.stop（必填 task/text）与 hub.budget（必填 task/attempts/reason），两个 action 的 400 每一类（未知键、缺键、task 不合法、attempts 取 0/21/1.5/字符串 5/true、text 与 reason 的空/超长/C0）都回固定提示且不起子进程；证据：V01（替身用例的 400 各例、W4 新用例）；目的：形状不对的请求在起子进程之前就被挡住。
- D02：buildWriteArgv 两条分支的 argv 逐项与次序照第二节（config hub stop --task= --body-b64=、config hub budget --task= --attempts= --reason-b64=），base64 是标准 base64 且解出来逐字等于请求里的正文与理由，基础 argv 不含那四个开关；证据：V01（W1/W3、替身用例的 argv 逐项断言）；目的：argv 拼错内核会拒收，而错在差不多上最难发现。
- D03：OPEN_WRITE_COMMAND_PATHS 17 条且与内核的 --dry-run 集合逐条相等、PENDING_WRITE_COMMAND_PATHS 导出保留且是空数组、NOT_OPEN_WRITE_COMMANDS 不动、文件里的条数写成 17/17/18（15 时代那五种说法一处都不许留）；证据：V01（W2）、G01；目的：开放的写命令必须真的能预览与比对令牌。
- D04：令牌按 action 四选一（hub.stop 认 v1;task=…、hub.budget 认 v1;task=…;contract=…、hub.reply 与其余照旧），形状不对回 500「内核的预览不合格」、不发号；证据：V01（替身用例的坏令牌两例）；目的：令牌比对是防「预览到执行之间被人改了」的唯一闸门。
- D05：hub.reply、hub.stop、hub.budget 的执行 argv 带 --json 且 --json 在 --expect-state= 之前、基础 argv 里没有 --json、三个 action 都没有 --yes；证据：V01（替身用例的 argv 逐项断言）、G01；目的：界面要拿到内核交的那份 JSON，操作表要留下痕迹。
- D06：退出 4 → 409、exit_code 4、操作记 stale；hub.stop 与 hub.budget 的退出 3 → 409、exit_code 3、messages 是内核那一行（替身 busy 档 stderr 上那一句原文）、操作记 failed 与 reason exit（不加新状态）；别的 action 的退出 3 照旧 200；预览退出 3 照旧 200、ok 为假、不发号；证据：V01（替身用例的 stale 与 busy 两例）、G01；目的：界面要靠 exit_code 区分「状态变了」与「正在办，稍后再试」。
- D07：两条写路由 api.hub.tasks.stop 与 api.hub.tasks.budget 在位（POST /api/v1/hub/tasks/<task>/stop 与 /budget，路径参数键 task、路径参数压正文、不标 public，要会话与 CSRF），四种 409 与操作表那条链照旧；证据：V01、G01；目的：写路由是既有链上的一条，不是另一条链。
- D08：PREVIEW_ALLOW 里 preview.type 放行 回复 与 停止、末尾多 4 条 budget 的数值叶子；合格值原样放行，越界的值逐元素遮成 <redacted>（坏的是那一个元素，好的那一个原样留着），binding_changes 那 12 行与其余既有行一行不动、白名单里仍无 state；证据：V01（redaction.test.ts 的新 describe、替身用例第 10 例）、V02、G01；目的：二道脱敏既不遮掉合法预览，也不放过越界值。
- D09：真内核端到端（stop）：预览 → 确认 → 协调人收件箱多出这封 停止 信、.agent/audit/hub.jsonl 多一行（有 chars 与 sha256，actor 是 user-ui，无正文原文）、预览后改动主任务状态再确认 → 409、exit_code 4、收件箱与审计逐字节不变、已结项 → 预览 200/ok 假/exit_code 2；证据：V01（真内核用例）；目的：这一片写的是真落信、真改信箱，替身证不了。
- D10：既有断言一条不推翻——write-argv.test.ts 只改兼容性第 1 条点名的六处，redaction.test.ts 只追加一个 describe，替身只改四处（对象字面量之后新加的两行 + stateFor + FAKE_WRITE_PLAN 的 busy 一档 + 读一支的判据收窄一处），tests/test_gate_t083_baseline.py 只改 Scope 末尾点名的两处，其余既有测试文件一个字都没动（不许 skip/only/todo）；ts/packages/ui/test/hub-reply-routes.test.ts 一个字都没改且既有用例仍绿；证据：V01、V03、R01、G01、review；目的：既有测试是别的片的契约。
- D11：README 与行为同步——写路由表多两行、「写操作」另起两条讲 --body-b64 / --reason-b64 / --json / 两种令牌 / 退出 3 转 409，被逐字钉住的句子一字不动、全文仍有「14 条写路由」、既有段落一字不动；证据：V01、R01、G01；目的：README 是这一片对外的说明，不许与实现对不上。
- D12：所有修改都在允许集合内（两份新文件在 allowed_new_files，没有删文件；tests/test_gate_t086_*.py、别的 tests/test_gate_*、scripts/**、ts/packages/{base,config,contracts,hub}/**、desktop/**、ts/packages/ui/src/{server,routes,operations,confirmations,kernelenvelope,readroutes,app}.ts、ts/vitest.config.ts、ts/packages/ui/package.json、ts/bun.lock 一个都没动，依赖没变）；证据：scope；目的：越界改文件会让范围检查直接判负。
- D13：没有删除、跳过或弱化既有测试；证据：review、V01、V03；目的：既有测试是别的片的契约，不能借机削弱。
- D14：合同正文与实现逐条对得上（不留悬着未定的地方）：action 名逐字 hub.stop / hub.budget、路由名 api.hub.tasks.stop / api.hub.tasks.budget、argv 次序、令牌按 action 四选一、白名单那 5 处与逐元素语义、替身那四处、README 那几行、门禁那两处；证据：review、V01、V02、G01；目的：下游不用再猜。

变异对照（每条都要有用例杀掉）：

| # | 变异 | 杀它的用例 |
|---|---|---|
| M1 | attempts 放过 0 或 21 或小数或字符串 | 替身用例的 attempts 五例 + W4 新用例 |
| M2 | reason 用了别的上限（不是 2000 码点）或放过空白 | 替身用例的 reason 三例 |
| M3 | buildWriteArgv 的 hub.stop 少给 --body-b64= 或把它拆成两项 | 替身用例的 argv 逐项断言 |
| M4 | hub.budget 的 argv 少给 --reason-b64= 或次序错 | 替身用例的 argv 逐项断言 |
| M5 | OPEN 没加那两条（或 PENDING 没清空） | W2 的 17 条断言与集合比对 |
| M6 | 令牌校验对 hub.stop 也用 config/local 形状 | 替身用例的坏令牌 500 一例 |
| M7 | hub.budget 的令牌只核 task 一段（不核 contract） | 替身用例的「缺 contract 段」一例 |
| M8 | 执行时漏带 --json | 替身用例的执行 argv 逐项断言 |
| M9 | --json 混进基础 argv | W3 |
| M10 | 退出 3 没有转 409 | 替身用例的 busy 一例 |
| M11 | 退出 3 转了 409 但别的 action 也被转 | 替身用例里 hub.reply 的 busy 一例（仍回 200） |
| M12 | preview.type 只放行 回复，停止信的 type 被遮成 <redacted> | 替身用例的白名单一例 + 真内核 stop 的预览字段断言 |
| M13 | PREVIEW_ALLOW 少登记 budget 的四个叶子 | redaction.test.ts 的新 describe |
| M14 | 白名单里动了 binding_changes 那 12 行 | t031 与 t019 门禁（R01） |
| M15 | 路径参数不压正文 | 替身用例：正文给错 task 时回 409 参数不符 |
| M16 | PENDING_WRITE_COMMAND_PATHS 的导出被删 | W2（编译期就红）、t031 门禁 |
| M17 | 白名单把带 * 的数组整个遮掉（而不是逐元素） | 替身用例第 10 例（version=[-1,4] → [<redacted>,4]、max_attempts_total 里第二项是字符串 → [6,<redacted>]） |
| M18 | 替身「读一支」的判据没收窄（busy 档仍是死代码） | 替身用例的 busy 一例（断言 messages 是内核那一行） |

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 WRITE_ACTIONS 不是 15 个 action、OPEN_WRITE_COMMAND_PATHS 不是 15 条、内核的 config hub stop / config hub budget 解析器变了（多了 --yes、改了 --body-b64 / --reason-b64 的名字）、两条令牌正则的形状变了、base 的 redactJsonAllowing 对 * 不再是逐元素）。
- 必须修改允许范围之外的文件才能继续（例如要动 tests/test_gate_* 里 t083 之外的那几份、scripts/**、ts/packages/{base,config,contracts,hub}/**、desktop/**、src/server.ts、src/operations.ts、ts/vitest.config.ts、package.json、ts/bun.lock）。遇到这种冲突：不要越界改，写进执行报告的 contract_conflicts，继续做范围内能做的部分。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 真内核的行为与合同写的不一致（例如预览回的 action 不是 hub.stop、或落信不进协调人的收件箱），且修正要越过允许范围。
- 达到单轮时限（本版单次 3600 秒）。

## Budget
- max_attempts_total: 6（按 task-id 汇总，包括返工版本与第 2 版；累计已用 0 次）
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 21600（累计已用 0 秒，21600 ≥ 2 倍单次时限；第 2 版的真内核 budget 用例也走这个上限）
- cost_budget: tracking-only（只统计）
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：读基线与核对门禁钉住面 15 分钟；writeroutes 的登记、argv、令牌与路由 35 分钟；redaction 的白名单 10 分钟；替身与既有用例的改动 25 分钟；替身用例 30 分钟；真内核 stop 用例 30 分钟；README 10 分钟；门禁那两处 5 分钟；必要检查（V01–V03、R01、G01）30 分钟；最终报告 10 分钟；总计约 200 分钟，不超过单轮时限（3600 秒）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D14，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里要写清：hub.stop 与 hub.budget 的完整 argv（预览与执行各一条，逐项）；令牌四选一的实现位置；17 条变异各由哪条用例杀掉；白名单那 5 处与逐元素语义的实际结果（举 version=[-1,4] 与 max_attempts_total 第二项是字符串两例）；替身改的四处各是什么；真内核 stop 用例里审计行的实测字段与 actor；git diff --stat 里没有任何 tests/test_gate_*（除 tests/test_gate_t083_baseline.py 那两处）、scripts/**、desktop/**、ts/packages/{base,config,contracts,hub}/**、ts/packages/ui/src/{server,routes,operations,confirmations,kernelenvelope,readroutes,app}.ts、ts/vitest.config.ts。
- 遇到合同与既有测试或门禁的冲突：一律写进执行报告的 contract_conflicts（哪一处、合同要求什么、实际是什么），不要越界改文件。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过（改断言的那几处是照新事实改数字与名单，不是删断言）。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不改 tests/test_gate_t083_baseline.py 里 Scope 末尾点名的两处以外的任何一行；不改别的 tests/test_gate_*.py（含 tests/test_gate_t086_*.py）；不改 scripts/**、ts/packages/config/**、ts/packages/hub/**、ts/packages/base/**、ts/packages/contracts/**、desktop/**、docs/**、ts/packages/ui/src/{server,routes,localhttp,kernelenv,operations,confirmations,kernelenvelope,readroutes,app}.ts、ts/packages/ui/package.json、ts/vitest.config.ts、ts/bun.lock。
- 不改 ts/packages/ui/test/ 里除 write-argv.test.ts、redaction.test.ts、fixtures/fake-write-kernel.mjs 之外的任何既有文件（hub-reply-routes.test.ts 一个字都不许动）；不删 PENDING_WRITE_COMMAND_PATHS 这个导出；不改 NOT_OPEN_WRITE_COMMANDS；不改 PREVIEW_ALLOW 里 binding_changes 那 12 行与其余既有行；不改 base 的 allowEnum/redactJson/TASK_ID_RE/redactJsonAllowing；不给新写路由加 public 标记；不抽掉 STATE_RE 与 HUB_REPLY_STATE_RE。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261128T131352029552Z-owner-105cb1：

> 站主：两条都照你们的建议，规划端的默认也都认可。
>
> 1. t083 S06 改成 17，不退役。合同 Scope 放开 tests/test_gate_t083_baseline.py 里 S06 钉 `toHaveLength(15)` 的那一处（约 583–584 行），与 write-argv.test.ts 的那一行同步改成 17；t083 其余断言一字不动。
> 2. 选甲：t083 S04 那一项改成 ("回复", "停止")，redaction.ts 写成 allowEnum("回复", "停止")。合同同样只放开 S04 那一项（约 101、483–486 行），其余不动。
> 3. 默认照写：
>    - 执行时内核退出 3 回 409，只对 hub.stop、hub.budget，信封带内核原文、exit_code 3（界面靠 exit_code 区分 3 与 4）；
>    - 三条 hub 命令执行时都补 --json；
>    - reason 上限 2000 码点；
>    - attempts 取 1–20，“已用 + 2”的下限由内核挡，服务照转原文。
> 4. 量钉住面时，改到的每个文件都用文件名在 tests/test_gate_*_baseline.py 里搜，门禁读门禁的链查到底：第 231 轮与 T083 都在 writeroutes.ts 上撞过 t031、t047、t072。整套 vitest 检查带 `--maxWorkers=4 --minWorkers=1`。
