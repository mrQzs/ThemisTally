# TASK: t100-desktop-integrate-preview

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: a410459c0573234040c77355b411413f1a2bba2d
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## v2 相对 v1 的改动（三处，审核端与执行端先看这里）
1. Scope 补上两个必须改的文件：`desktop/web/src/mock/jobs.ts` 与 `tests/test_gate_t094_baseline.py`。`export type JobKind` 六项一字不动、`JobView.kind` 放宽成 `JobKind | 'integrate-preview'` 这两条保留；`desktop/web/src/mock/jobs.ts` 只改一行（见 Scope 与 Steps 9）。
2. 兼容性不再自相矛盾：t094 的源码探针原来在 redaction.ts 全文禁掉 `reasons` 这个键（它是给 smoke 的 steps.*.reasons 定的），而本片的 integration-preview 的 reasons 必须登记在同一份文件里。v2 给 t094 补一条逐字推代（探针只查两个 smoke 白名单），「既登记 reasons 又让 t094 绿」不再同时要求。
3. D10 写死结果块的位置：点「确认」后 Dialog 不关；作业在跑时 Dialog 内渲染作业卡，页面上的「集成预演…」按钮不渲染；作业到终态后 Dialog 内换成结果块（作业卡不再渲染），「集成预演…」按钮回来，可以再预演。创建失败（409/503）与内核拒绝的原文也显示在 Dialog 内。

## Goal
把内核的 `integrate <task>/<attempt> --dry-run --json`（integration-preview.v1）接成长作业（kind `integrate-preview`），并在 attempt 详情页给待集成（PASS / ACCEPTED_WITH_EXCEPTION）的 attempt 一个「集成预演…」按钮：确认后 Dialog 不关，作业卡与结果块都显示在 Dialog 内，结束按 integration-preview.v1 投影显示能不能落地、方式、没过的原因、冲突文件与检查表；hub 管的 attempt 与 hub 落地锁被占时照内核原文显示。

## Non-goals
- 不改内核与 scripts/；不加依赖；不改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json。
- 不做 branch（不写 git 引用）、不做真 integrate、不做 verdict、不做 mark。
- 不改七端页（T099 在改）。
- 不接 `config hub reports`（它已由 T099 接成读路由，不在本片范围）。
- 不改内核的判定逻辑：hub 管什么、落地锁谁拿着，都由内核说，界面与服务照原文显示。
- 不推翻任何既有过渡断言：t097 的 `test_transitional_pending_is_empty`（PENDING_WRITE_COMMAND_PATHS 仍是空数组）、t009 的 shell-app、page-app.test.tsx:91 与 readonly2-app.test.tsx:106 都照旧成立。
- 结果块只显示任务书列的五样（能不能落地、方式、没过的原因、冲突文件、检查表）；checks_reused、modified_by_checks、unexpected_files_by_checks、record 与各提交号、树都不另加标签显示（AGENTS.md「涉及 UI」第一条），投影里照样保留这些字段。
- 不改 `export type JobKind`（六项一字不动）；不放宽别的既有类型。

## Repository facts
- 入口（服务）：`ts/packages/ui/src/server.ts` 的两批路由（`extraRoutes` 与 `kernelAnsweredRoutes`，各在 `...hubRecheckRoutes(...)` 之后）；新文件 `ts/packages/ui/src/integrateroutes.ts` 导出 `integrateRoutes(runner, jobs, timeouts)`、`INTEGRATE_PREVIEW_ARGV`、`INTEGRATE_PREVIEW_JOB_SECONDS`。
- 入口（界面）：`desktop/web/src/pages/tasks/AttemptDetailView.tsx`（已有 `state` 变量、`.tasks-detail__meta` 与 `.tasks-detail__next` 两个 div）渲染新组件 `desktop/web/src/writes/IntegratePreviewAction.tsx`；取数走 `desktop/web/src/api.ts` 的新函数 `startIntegratePreviewJob`，状态管理走新模块 `desktop/web/src/jobs/integrateStore.ts`。
- 内核 `scripts/pi_dispatch.py`：`cmd_integrate`——`--json` 只与 `--dry-run` 一起用（否则 EXIT_USAGE=2）；带 `--json` 时 stdout 只有一份 integration-preview.v1，`preview['ok']` 为真退出 0、为假退出 1（EXIT_FAIL）。`--dry-run` 先走 `_refuse_hub_business`：hub 登记的 attempt → 「这个 attempt 由 hub 管，落地由 hub 做（主任务 %s）」，退出 EXIT_BLOCKED=3；hub 的落地锁有人拿着 → 「hub 的落地锁 %s 有人拿着（pid %s，%s 起）：主任务结项落地与站主的 exclusive 都拿这把锁，等它放开再预演」，退出 3。「attempt 已集成（ref %s）」退出 2；「最新结论为 %s（状态 %s）…」与发布门禁退出 3。退出码常量 EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_BLOCKED, EXIT_DRIFT = 0, 1, 2, 3, 4。开跑前的拒绝走 stderr 的 `ERROR: …`。
- Schema `ts/packages/contracts/schemas/integration-preview-v1.schema.json`：19 个顶层必填键（schema_version, attempt, run_dir, contract, target, base, head, merge_base, landing, candidate_tree, merged_tree, conflicts, checks_reused, checks, modified_by_checks, unexpected_files_by_checks, ok, reasons, record），additionalProperties=false；`landing` 取 ff / merge / cherry-pick 之一；checks 每项 7 键（id, required, status, passed, seconds, log, reused_from）；checks_reused 只留 record、ended_at；ok 为真时 reasons 为空、为假时至少一条；log 是路径串。
- 服务样板：`ts/packages/ui/src/hubrecheckroutes.ts`（作业 kind、七种终态的落定、409/503 提示原文、HUB_RECHECK_JOB_SECONDS=10800、`hubRecheckRoutes(state, timeouts)`）与 `ts/packages/ui/src/smokeroutes.ts`（argv 登记表 SMOKE_PREVIEW_ARGV / SMOKE_RUN_ARGV、201 返回作业对象、`smokeRoutes(runner, table, timeouts)`）。两者都另建一批路由，不并进四张 JOB_* 表与 readRoutes。
- attempt 白名单：`ts/packages/ui/src/readroutes.ts` 用 `TASK_ID_RE` 与 `ATTEMPT_RE = /^attempt-[0-9]{3,}$/u`，400 提示原文是「任务 ID 不合法」与「attempt 编号不合法」。
- 待接名单：`ts/packages/ui/src/readroutes.ts` 的 `PENDING_READ_COMMAND_PATHS` 现在是 `["integrate"]`；本片后它是空数组 `[]`。
- 作业表：`ts/packages/ui/src/jobs.ts` 的 `JobRecord.kind` 与 `create` 的 kind 联合是 `JobKind | "secret-entry" | "smoke" | "hub-recheck"`；`findActive(kind)`、`findActiveTask(kind, task)`（按 `--task=` 判）既有。
- 前端数据层：`desktop/web/src/api.ts` 的 `export type JobKind = 'runtime-scan' | 'runtime-probe' | 'models' | 'doctor' | 'doctor-record' | 'smoke';`（一字不动）、`JobView.kind: JobKind`、`startSmokeJob(params)` 的写法（postRaw、时限 15、201 才算建成、桩分支转 mock）。`desktop/web/src/jobs/JobCard.tsx` 的 `kind?: JobKind`、JOB_FAILED_TITLES / JOB_PROGRESS_LABELS 两张按 kind 查的表、`timeoutSeconds?: number`；JOB_TIMEOUT_SECONDS 时限表不加新 kind。`desktop/web/src/writes/SmokeAction.tsx` 是「按钮 + Dialog（title/footer）+ JobCard」的样板。`desktop/web/src/pages/tasks/tasks-groups.ts` 转出 `groupOfState`（实现在 `desktop/web/src/shell/attemptGroups.ts`，integrate 组 = PASS、ACCEPTED_WITH_EXCEPTION）。`desktop/web/src/mock/status.json` 里 `status-live-json/attempt-001` 的 state 是 PASS。
- 本片必须连带改的一个既有文件：`desktop/web/src/mock/jobs.ts` 的本地函数 `kindFailedEnvelope(kind: JobKind, runtime: string | null)` 与它在 `mockGetJob` 的 error 分支里的调用（第 282 行：`kindFailedEnvelope(job.view.kind, job.runtime)`）。`JobView.kind` 一放宽成 `JobKind | 'integrate-preview'`，这个调用就过不了 `tsc --noEmit`（TS2345）。桩本身不建 integrate-preview 的作业（`mockStartJob` 的 kind 仍是 JobKind），所以只放宽这个本地函数的参数类型就够，行为不变。
- 门禁压着的地方（基线上核过，方案照这些写）：
  - t094：jobs.ts 的 kind 联合用前缀正则匹配（`JobKind | "secret-entry" | "smoke"`），在末尾再接一项不破；api.ts 的 `export type JobKind` 必须以 `'doctor-record' | 'smoke';` 结尾；jobStore 的 KINDS 必须以 `'doctor-record', 'smoke']` 结尾；JobCard 的 `smoke: '冒烟失败'`、`smoke: '冒烟进行中'`、`timeoutSeconds?: number` 都在；JOB_TIMEOUT_SECONDS 不加动态时限的 kind；t094 的 `test_s02_kind_and_allowlists` 原来在 redaction.ts 全文禁掉 `reasons` 这个键（去注释后不许出现 `"reasons"` 或 `'reasons'`），这条与本片登记 integration-preview 的 reasons 冲突，本片推它一代（见「兼容性」）。
  - t097：`JobKind | "secret-entry" | "smoke" | "hub-recheck"` 至少两处（前缀匹配）；`export type JobKind` 六项一字不动；`findActiveTask` 保留且按 `--task=` 判；`server.ts` 里 `...hubRecheckRoutes(` 恰好出现在两批里且在 `...smokeRoutes(` 之后。
  - t055 / t056：jobStore 的 ensureJob / restartJob / useJob / cancelJob / useBusyRuntime 签名都是 `kind: JobKind`；api.ts 的 `startJob(kind: JobKind, runtime?: string)` 逐字。本片不动 jobStore，作业状态另起 integrateStore。
  - t095：AttemptDetailView 对 `../../api` 只能 import type；RunAssessmentPanel 那一块的位置不动；`.tasks-detail__assess` 在 `.tasks-detail__head` 之后、`.tasks-detail__meta` 之前。
  - t011：D12 探针页是 `#/tasks/logs-cat/attempt-002`（NEEDS_REVIEW），可用按钮必须在 BUTTON_OK 白名单里、禁用按钮只许「在资源管理器中显示」「重新连接」，不能有含派遣/验收/合并/试跑的按钮；源码里不另写状态↔分组映射（group→状态数组与状态→group 值两种写法都拦，单值比较放行）。
  - t075 / t011：`src/pages/tasks/` 恰 23 个文件、不分子目录；`src/mock/` 恰 14 份 JSON、顶层 `src/pages/` 恰 10 个 `*Page.tsx`。新桩写成 `.ts`、不新增 JSON；新组件放 `src/writes/`，不放 `src/pages/tasks/`。
  - t047：`BASELINE_DIGESTS` 已不含 readroutes.ts（t072 核过），readroutes.ts 可改。
  - t099：待接名单逐字 `["integrate"]`、它上面的注释里要留着 integrate、pending-reads.test.ts 的 EXAMPLES 里要留着 `integrate:`。本片必须推旧门禁一代（见「兼容性」与 gate_compat）。
  - 读 `ts/packages/ui/src/readroutes.ts` 的门禁共 16 份：t016、t017、t018、t019、t021、t031、t042、t072、t073、t076、t079、t080、t089、t095、t096、t099。
- 工具链与锁文件：`ts` 用 bun + vitest（`bun install --frozen-lockfile`、`node node_modules/vitest/vitest.mjs run …`、`bun run typecheck`），`desktop/web` 用 npm + vitest（`npm ci --no-audit --no-fund`、`npm test -- …`、`npm run typecheck`）。不改依赖清单与锁文件。
- 基线检查：G01（`python -m pytest tests/test_gate_t100_baseline.py -q`）在基线树上应当失败（门禁文件由门禁端写好、内核做成基准提交）；R01（t001–t099 全部基线门禁）在基线树上应当通过。基线检查记录由内核在执行之前跑过，执行端不必重跑整套门禁；执行端只跑本片的 V01–V05。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/jobs.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/src/server.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/test/pending-reads.test.ts
  - desktop/web/src/api.ts
  - desktop/web/src/jobs/JobCard.tsx
  - desktop/web/src/pages/tasks/AttemptDetailView.tsx
  - desktop/web/src/mock/jobs.ts
  - tests/test_gate_t099_baseline.py
  - tests/test_gate_t094_baseline.py
  - desktop/web/src/jobs/integrateStore.ts
  - desktop/web/src/mock/integrate-preview.ts
  - desktop/web/src/writes/IntegratePreviewAction.tsx
  - desktop/web/src/writes/integrate-preview.css
  - desktop/web/tests/integrate-preview.test.tsx
  - ts/packages/ui/src/integrateroutes.ts
  - ts/packages/ui/test/integrate-routes.test.ts
- allowed_new_files:
  - ts/packages/ui/src/integrateroutes.ts
  - ts/packages/ui/test/integrate-routes.test.ts
  - desktop/web/src/writes/IntegratePreviewAction.tsx
  - desktop/web/src/writes/integrate-preview.css
  - desktop/web/src/jobs/integrateStore.ts
  - desktop/web/src/mock/integrate-preview.ts
  - desktop/web/tests/integrate-preview.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t100_*.py
  - scripts
  - ts/packages/contracts
  - docs
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- `desktop/web/src/mock/jobs.ts` 只许改一行：`kindFailedEnvelope` 的参数类型从 `JobKind` 放宽成 `JobKind | 'integrate-preview'`（该文件其余部分一字不动，含注释与行尾）。
- 允许修改 `tests/test_gate_t099_baseline.py` 与 `tests/test_gate_t094_baseline.py` 的范围只有「兼容性」一节点名的那些行（逐字见 gate_compat）；两个文件的其余部分（docstring、注释、其它用例）一字不动。改这两份文件时只逐字改那几行，不要整文件重写，行尾保持 LF（attempt-001 把 t099 整份重写成 CRLF，diff 变成全文件）。

## Behavior contract

### 服务
- 正常输入：`POST /api/v1/attempts/<task>/<attempt>/integrate-preview`，正文必须是 JSON 对象且没有键（不是对象回 400「请求体必须是 JSON 对象」，有键回 400「请求体含有未知键」），task 过 `TASK_ID_RE`（不合回 400「任务 ID 不合法」），attempt 过 `/^attempt-[0-9]{3,}$/u`（不合回 400「attempt 编号不合法」）。四条 400 都在起子进程之前，runner 一次都不被调用。
- argv 逐字：`["integrate", "<task>/<attempt>", "--dry-run", "--json"]`（顺序不可换）。导出登记表 `INTEGRATE_PREVIEW_ARGV = ["integrate", "demo-task/attempt-001", "--dry-run", "--json"]`，供用例逐项对照，也供「过内核真正的解析器」那条用例用。
- 处理链（次序不可换）：校验（400）→ 同一 attempt 已有未终态的预演作业 → 409「这个 attempt 已经有一个集成预演在跑」→ `runner.canAccept()` 为假 → 503「服务繁忙，请稍后重试」（带 `retry-after: 2`）→ `jobs.create` 返回 null → 503「作业表已满，请稍后重试」→ 起作业，回 201 与作业对象（jobView 八键）。作业 kind 是 `integrate-preview`；时限 `timeouts["job.integrate-preview"] ?? INTEGRATE_PREVIEW_JOB_SECONDS`，`INTEGRATE_PREVIEW_JOB_SECONDS = 10800`。
- 409 只按 attempt 判（照站主任务书）：同 kind、未终态、argv 含 `<task>/<attempt>` 这一项的作业存在即 409；不同 attempt 不挡。已知风险（不阻塞本片，写在这里备查）：执行器只有 4 个并发槽 + 16 个排队，一个预演在内核车道里可能等几小时；同时开 4 个以上预演会把读路由挤到排队。改成全局只许一个预演比任务书严，需站主另行拍板，本片不做。
- 结果落定（照 runRecheck / runSmoke 的写法）：
  - 退出 0 且 stdout 解析不出合法 JSON → failed、reason `invalid-json`、信封「ERROR: 内核输出不是合法的 JSON」（这一句原文要逐字出现在 integrateroutes.ts 里）；
  - 退出 0 → succeeded；
  - 退出非 0 → failed、reason `exit`；data 能解析就投影，解析不了是 null；messages 是内核 stderr 原文（`messagesOf(stderr)`，例如「ERROR: 这个 attempt 由 hub 管，落地由 hub 做（主任务 T096）」与落地锁那一句）；退出 1 带预览（ok 为假）、退出 3（hub 管的 attempt、落地锁被拿着）、退出 2（attempt 已集成）都走这一支，退出 3 不当成服务错误；
  - 超时 → timed_out（timeoutEnvelope）；取消 → cancelled；起不了子进程 → failed/spawn-error「ERROR: 起不了内核子进程」；输出超限 → failed/output-too-large「ERROR: 内核输出超过上限」；服务在关 → failed/closing「ERROR: 服务正在关闭」。
- 投影（`ts/packages/ui/src/redaction.ts`）：新增 `integratePreviewData(parsed)` 与 `INTEGRATE_PREVIEW_ALLOW`。
  - 顶层只留 schema 的 19 个键；`checks` 每项只留 7 个键；`checks_reused` 只留 record、ended_at。
  - 逐键点到，不要用通用投影：这 19 个顶层键与 7 个 check 键要在 `integratePreviewData` 的函数体里各写一次带引号的字符串字面量（写法照 HUB_RECHECK_RESULT_ALLOW：键写成带引号的字符串字面量，不用解构式）；`checks_reused` 的两个键 `record` 与 `ended_at` 也要点到。
  - `INTEGRATE_PREVIEW_ALLOW` 按路径登记叶子，`checks` 下的叶子路径以 `["checks", "*", …]` 起（逐条写满，不用展开 `...`）。
  - 日志只给路径：`checks[].log` 本来就是相对仓库根的路径串，不登记日志内容，也不另加字段。
  - 投影结果必须能被 JSON.stringify：内核的 JSON 解析器（pyjson）把 Python 的 int 解析成 bigint、把对象给成 Map，投影要把整数归一成 number、把对象变成普通对象，别把 bigint 与 Map 原样带进信封（bigint 会让 JSON.stringify 抛错）。
- `ts/packages/ui/src/jobs.ts`：`JobRecord.kind` 与 `create` 的 kind 联合接成 `JobKind | "secret-entry" | "smoke" | "hub-recheck" | "integrate-preview"`（新项接在 `"hub-recheck"` 之后；`export type JobKind` 六项一字不动）。新增 `findActiveAttempt(kind, run)`：同 kind、未终态、argv 含 `run`（即 `<task>/<attempt>`）这一项的作业；`findActive` 与 `findActiveTask` 既有行为一字不动。
- `ts/packages/ui/src/server.ts`：两处并进 `...integrateRoutes(runner, jobs, timeouts)`（extraRoutes 与 kernelAnsweredRoutes，各在 `...hubRecheckRoutes(...)` 之后），顶部 import。
- `ts/packages/ui/src/readroutes.ts`：`PENDING_READ_COMMAND_PATHS` 变成空数组 `[]`；它上面那段 `/** … */` 注释保留（门禁按 `/** … */` + 紧跟 const 的形状找它），改成「待接的只读命令：空（都接了路由或作业）」这类不再列任何待接项的说法，注释里不得再出现 `integrate` 与 `config hub reports`。三处读路由条数注释（29 条）与登记表的其余内容一字不动（本片不加读路由）。

### 界面
- 按钮：attempt 状态属于待集成组（PASS、ACCEPTED_WITH_EXCEPTION，用 `groupOfState(state) === 'integrate'` 判定，不另写状态映射）时，在 `.tasks-detail__meta` 之后、`.tasks-detail__next` 之前渲染 `<div className="tasks-detail__integrate"><IntegratePreviewAction task={task} attempt={attempt} /></div>`。别的状态不渲染按钮。对 hub 管的 attempt 不隐藏：内核的判法要读账本，界面复刻这套规则容易不一致，所以照常显示、由内核拒绝、照原文显示。
- 按钮文字逐字：「集成预演…」（Button variant="ghost" size="sm"，aria-label="集成预演"）。按钮不做禁用态（禁用态会碰 t011 与 tasks-app 的禁用按钮清单）。
- 确认框（Dialog，title「集成预演」）正文两行逐字：「只预演，不建分支、不落地。」「可能要排队跑检查，可能要二十分钟以上。」footer 两个按钮：「取消」「确认」（取消在左、确认在右，照 SmokeAction）。确认前不发任何请求。
- 结果块的位置（这一条写死）：点「确认」后 Dialog 不关。作业在跑时，Dialog 内渲染作业卡（JobCard），同时页面上的「集成预演…」按钮不渲染；作业到终态后，Dialog 内换成结果块（作业卡不再渲染），「集成预演…」按钮重新渲染，可以再预演。创建失败（409 / 503）的服务原话也显示在 Dialog 内（作业卡的 createError 就在 Dialog 内）。
- 作业卡（JobCard，kind="integrate-preview"，timeoutSeconds={10800}）逐字：标题「集成预演 <task>/<attempt>」；进度条 aria-label「集成预演进行中」；失败标题「集成预演失败」；取消「已取消」、超时「超时（超过 10800 秒），已停止」（JobCard 既有文字）。排队与运行中的字样照 JobCard 既有实现（门禁不钉这两个词，不要另造）。
- 结果块（作业到终态且 `envelope.data` 是一份合格的 integration-preview.v1 时，退出 0 与退出 1 都显示；这时不显示 JobCard 的失败块）：第一行「能落地」（ok 为真）或「不能落地」（ok 为假）；「方式」：ff 写「快进」、merge 写「合并」、cherry-pick 写「挑」（是文字不是按钮）；「没过的原因」：reasons 逐条列出，只在 ok 为假时有；「冲突文件」：conflicts 逐条列出，只在非空时有；检查表 aria-label「预演检查」，五列表头逐字「编号」「必需」「结论」「用时」「沿用」：必需写「是」或「否」；结论照 status 原文；用时写 `N 秒`，null 写「—」；沿用写「是」或「否」，沿用来源（reused_from 的路径）放进该格的 title 属性。
- 退出 1（ok 为假）且带预览时，页面不得出现「集成预演失败」与「内核报错（退出码 1）」这两处误导文字：JobCard 新增一个可选属性（默认 false，既有行为一字不变），组件在「作业 failed 且 data 是合格预演」时把它置上并自己渲染结果块。
- 内核拒绝（failed 且 data 为 null）：JobCard 的失败块照 messages 原文显示（例如「ERROR: 这个 attempt 由 hub 管，落地由 hub 做（主任务 T096）」、「ERROR: hub 的落地锁 … 有人拿着 … 等它放开再预演」），这一块也在 Dialog 内。
- 数据层（`desktop/web/src/api.ts`）：新增 `IntegrationPreviewCheck` 与 `IntegrationPreview` 两个类型（19 个顶层键一个不少）与 `startIntegratePreviewJob(task: string, attempt: string): Promise<HttpReply<JobView>>`（真实分支 POST `/api/v1/attempts/<task>/<attempt>/integrate-preview`，正文 `{}`，时限 15；201 才算建成；桩分支转新桩）。
  - `export type JobKind` 一字不动；`JobView.kind` 放宽成 `JobKind | 'integrate-preview'`。
  - `IntegrationPreview` 的字段写法照门禁：顶层 19 个键各一行，类型照 schema；`schema_version` 写 `string`（不写字面量联合）；`checks_reused` 另起一个 interface（例如 `IntegrationPreviewChecksReused`）装 record 与 ended_at，字段写成 `checks_reused: IntegrationPreviewChecksReused | null`（可空标记要写在分号之前）；`merged_tree`、`checks[].passed`、`checks[].seconds`、`checks[].log`、`checks[].reused_from` 照 schema 可空，写 `| null`。
  - 桩（`desktop/web/src/mock/integrate-preview.ts`）对 `../api` 只做类型导入（import type），不做运行时导入。
- 作业状态（`desktop/web/src/jobs/integrateStore.ts`，新模块，不并进 jobStore——t055/t056/t094 钉着 jobStore 的签名与 KINDS 结尾）：按 `<task>/<attempt>` 分槽；轮询每秒一次、setTimeout 链、卸载即停；查询 404 落 failed；查询与取消复用 api.ts 的 getJob / cancelJob；导出 `resetIntegrateStoreForTests` 供用例复位。
- 谁调 startIntegratePreviewJob：`desktop/web/src/writes/IntegratePreviewAction.tsx` 自己调 api.ts 的 `startIntegratePreviewJob(task, attempt)` 起作业（这个调用要出现在该组件文件里），store 只负责按 `<task>/<attempt>` 记作业号与轮询。
- 桩（`desktop/web/src/mock/integrate-preview.ts`）：照 mock/jobs.ts、mock/smoke.ts 的写法，桩分支下也能走完「按钮 → 确认框 → 作业 → 结果块」；桩给的 envelope.data 是一份合格的 integration-preview.v1（19 键，ok 为真，landing 为 ff，checks 两项）。
- `desktop/web/src/mock/jobs.ts`（本片唯一要连带改的既有前端文件）：只改一行——本地函数 `kindFailedEnvelope` 的参数类型从 `JobKind` 放宽成 `JobKind | 'integrate-preview'`；该文件其余部分（注释、行尾、其余桩逻辑）一字不动。桩不建 integrate-preview 的作业（`mockStartJob` 的 kind 仍是 JobKind），这一支走不到，行为不变。

### 边界与错误
- 服务的 400 / 409 / 503 三类都不起内核子进程（409 与 503 是作业表与执行器容量的判定，不起子进程）。
- 退出 2（attempt 已集成）与退出 3（两种 hub 拒绝）都是作业失败（reason=exit），data 为 null，messages 是内核原文；界面不得把它们渲染成服务故障。
- 界面只显示任务书列的五样；checks_reused、modified_by_checks、unexpected_files_by_checks、record 与各提交号、树都不另加标签（AGENTS.md「涉及 UI」第一条）；代码层的无障碍名称保留（进度条 aria-label、检查表 aria-label、按钮 aria-label）。
- 界面这一段的所有文案逐字来自本节；不要另加标签或说明文字。

### 兼容性（既有断言的逐条改动，只照实改，不放宽）
1. `ts/packages/ui/test/pending-reads.test.ts`：`const EXAMPLES: Readonly<Record<string, readonly string[]>> = {` 这一张表里删掉 `integrate: ["integrate", "demo-task/attempt-001", "--dry-run", "--json"],` 这一行，表变成空表 `{}`；文件里其余（import、commandPath、parseWithKernel、三条用例的写法与断言）一字不动。三条用例在空表下仍然成立。integrate 示例过内核真解析器（`--json` 与 `--dry-run` 都为真）的覆盖挪进新用例 `ts/packages/ui/test/integrate-routes.test.ts`。
2. `tests/test_gate_t099_baseline.py`（推旧门禁一代，7 处，逐字见 gate_compat）：
   - `PENDING_WANT_RE` 改成要求 `PENDING_READ_COMMAND_PATHS:readonlystring\[\]=\[\]`（待接名单空了）；
   - `PENDING_ITEM_KEEP` 改成 `PENDING_ITEM_ROUTED = "integrate"`，语义从「要留着」翻成「不该再列成待接项」；
   - `test_s01_service_route_and_pending_list` 里那处 `if PENDING_ITEM_KEEP not in block_flat:` 改成 `if PENDING_ITEM_ROUTED in block_flat:`，提示句改成「integrate 那一项应删掉（已接成集成预演作业）」；
   - `test_s01b_pending_reads_examples` 里那条 `assert examples, …` 改成 `assert EXAMPLES_BLOCK_HEAD in read_rel(PENDING_TEST_REL), …`（表空了，表本身仍要在）；`if "integrate:" not in ex_flat:` 改成 `if "integrate:" in ex_flat:`，提示句改成「integrate 那一项应删掉（已接成集成预演作业）」。
   - 该文件的 docstring、注释与其余用例一字不动。
3. `tests/test_gate_t094_baseline.py`（推旧门禁一代，1 处，逐字见 gate_compat）：`test_s02_kind_and_allowlists` 里那条 `if re.search(r"[\"']reasons[\"']", red):` 改成只查两个 smoke 白名单（`SMOKE_PREVIEW_ALLOW` 与 `SMOKE_RESULT_ALLOW` 各自的那段数组），提示句一字不动。理由：这条断言本意是 smoke 的 `steps.*.reasons` 不登记（登记成 allowPreviewText 会让整句在像凭据时被遮，丢原文）；本片要把 integration-preview 的 `reasons` 登记在同一份 redaction.ts 里（门禁 G01 的 S02 要求 `integratePreviewData` 点到 `reasons` 这个键），全文禁键与新事实不可兼得，所以把断言收窄到它本来的对象（smoke 的两个白名单），不放宽任何一条断言，也不改它的提示句。该文件的 docstring、注释与其余用例一字不动。
4. 不改任何其它既有测试文件：`desktop/web/tests/*` 的既有文件、`ts/packages/ui/test/*` 的其余文件、`tests/test_gate_*` 的其余 97 份，一律不动。
5. 不推翻的过渡断言：t097 的 `test_transitional_pending_is_empty`（PENDING_WRITE_COMMAND_PATHS 仍空）、t009 的 shell-app、page-app.test.tsx:91、readonly2-app.test.tsx:106。

### 并发、取消与状态变化
- 同一 attempt 同时只许一个未终态的预演作业（409）；不同 attempt 可以各起一个（409 按 attempt 判，照任务书）。
- 作业状态机照既有六态：queued → running → succeeded / failed / cancelled / timed_out。取消走既有的 `POST /api/v1/jobs/<id>/cancel`（对任何 kind 都有效），界面用 api.ts 的 cancelJob。
- 界面轮询：每秒一次、setTimeout 链、组件卸载即停；查询 404 落 failed（照 jobStore 的既有处理）。
- 界面在跑时不渲染「集成预演…」按钮，Dialog 内由作业卡占位；到终态后按钮回来可再预演。

## Steps
1. 读本合同的 Repository facts 里点名的文件，确认签名与基线一致；不一致就停止并报告。
2. `ts/packages/ui/src/jobs.ts`：kind 联合接 `"integrate-preview"`（接在 `"hub-recheck"` 之后，`export type JobKind` 不动），新增 `findActiveAttempt(kind, run)`（同 kind、未终态、argv 含 `run` 这一项）；`findActive` 与 `findActiveTask` 一字不动。
3. `ts/packages/ui/src/redaction.ts`：新增 `integratePreviewData(parsed)`（顶层 19 键、checks 每项 7 键、checks_reused 只留 record/ended_at，逐键点到；整数归一成 number）与 `INTEGRATE_PREVIEW_ALLOW`（按路径登记叶子，`checks` 下的叶子以 `["checks", "*", …]` 起；写法照 HUB_RECHECK_RESULT_ALLOW）。
4. 新建 `ts/packages/ui/src/integrateroutes.ts`：路由 `api.attempts.integrate-preview`（POST，pattern `/^\/api\/v1\/attempts\/([^/]+)\/([^/]+)\/integrate-preview$/u`，不标 public）、四条 400 提示、409、两个 503、argv 逐字、时限、结果落定的七种终态；导出 `integrateRoutes`、`INTEGRATE_PREVIEW_ARGV`、`INTEGRATE_PREVIEW_JOB_SECONDS`。
5. 接线与挪名单：`ts/packages/ui/src/server.ts` 两处并进 `...integrateRoutes(runner, jobs, timeouts)`；`ts/packages/ui/src/readroutes.ts` 的 `PENDING_READ_COMMAND_PATHS` 改成 `[]` 并改它上面那段注释（不含 integrate、不含 config hub reports）；`ts/packages/ui/test/pending-reads.test.ts` 的 EXAMPLES 去掉 integrate 一行（表空）。
6. 旧门禁推一代：`tests/test_gate_t099_baseline.py` 按「兼容性」第 2 条改那 7 处、`tests/test_gate_t094_baseline.py` 按「兼容性」第 3 条改那 1 处，都逐字照 gate_compat；只改那几行，不要整文件重写，行尾保持 LF；其余一个字不动。
7. 新建 `ts/packages/ui/test/integrate-routes.test.ts`（替身 runner，照 smoke 与 hub-recheck 的用例写）：四条 400（都不起子进程）；argv 逐字；成功；ok 为假（退出 1 带预览）；退出 3 两种（原文进 messages、data 为 null）；退出 2（data 为 null）；409（同 attempt 挡、不同 attempt 不挡）；两个 503；超时；取消；投影只有 schema 的 19 键与 checks 的 7 键（对照 `ts/packages/contracts/schemas/integration-preview-v1.schema.json`）；`INTEGRATE_PREVIEW_ARGV` 过内核真正的解析器（照 pending-reads.test.ts 的 parseWithKernel 写法，`json` 与 `dry_run` 都为真）。
8. 前端数据层：`desktop/web/src/api.ts` 加 `IntegrationPreviewCheck`、`IntegrationPreview`（字段写法照 Behavior contract 那一段）、`startIntegratePreviewJob`，`JobView.kind` 放宽成 `JobKind | 'integrate-preview'`（`export type JobKind` 不动）；新建 `desktop/web/src/jobs/integrateStore.ts`；新建 `desktop/web/src/mock/integrate-preview.ts`（桩；不新增 JSON；对 `../api` 只 import type）。
9. `desktop/web/src/mock/jobs.ts`：只改 `kindFailedEnvelope` 的参数类型那一行（`JobKind` → `JobKind | 'integrate-preview'`），其余一字不动。
10. `desktop/web/src/jobs/JobCard.tsx`：`kind` 类型放宽成 `JobKind | 'integrate-preview'`；JOB_FAILED_TITLES 加 `'integrate-preview': '集成预演失败'`；JOB_PROGRESS_LABELS 加 `'integrate-preview': '集成预演进行中'`；JOB_TIMEOUT_SECONDS 不加；新增一个可选属性（默认 false）用来在「failed 且带合格预演」时不显示失败块；既有行为一字不改。
11. 新建 `desktop/web/src/writes/IntegratePreviewAction.tsx` 与 `desktop/web/src/writes/integrate-preview.css`（组件引入样式，只用令牌，不写死颜色、不写内联 style、不写 px 字面量除非带 /* 出处注释 */）：按钮、确认框、作业卡、结果块、检查表；文字照 Behavior contract 逐字；确认后 Dialog 不关，作业卡与结果块都渲染在 Dialog 内；组件自己调 `startIntegratePreviewJob(task, attempt)` 起作业。`desktop/web/src/pages/tasks/AttemptDetailView.tsx`：渲染新组件（运行时引入，不动对 `../../api` 的 import type），位置与条件照 Behavior contract。
12. 新建 `desktop/web/tests/integrate-preview.test.tsx`：夹具模式 `#/tasks/status-live-json/attempt-001?mock=data`（夹具是 PASS）；真实模式照 t095 的做法注入假 live client，核对请求的路径与正文。覆盖：按钮的显示条件（PASS、ACCEPTED_WITH_EXCEPTION 显示；NEEDS_REVIEW、INTEGRATED 不显示）、确认框文字、确认后 Dialog 不关且作业卡在 Dialog 内、终态后结果块在 Dialog 内、排队与运行中、ok 为真与为假的结果块、冲突、检查表的五列、两种 hub 拒绝的原文、409、超时、取消、退出 1 带预览时不出现「集成预演失败」与「内核报错（退出码 1）」。
13. 跑 Validation commands 中与改动相关的检查（V01–V05），记录命令与结果；写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01/S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步 V01–V05 结构性必红。装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。G01 在基线树上应当失败（门禁文件由门禁端写好、内核做成基准提交），这是它「基线应失败」的含义；候选树上必须退出 0 并输出「\d+ passed」。基线检查记录由内核提供，执行端不重跑整套门禁。

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/integrate-routes.test.ts packages/ui/test/pending-reads.test.ts packages/ui/test/jobs.test.ts packages/ui/test/redaction.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- V03（必要）：`npm test -- tests/integrate-preview.test.tsx tests/tasks-app.test.tsx tests/tasks-tabs.test.tsx --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V04（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- V05（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t100_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py tests/test_gate_t097_baseline.py tests/test_gate_t098_baseline.py tests/test_gate_t099_baseline.py -q` · cwd：仓库根 · 超时：5880s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务接成作业：POST /api/v1/attempts/<task>/<attempt>/integrate-preview 接受空 JSON 正文，argv 逐字是 integrate <task>/<attempt> --dry-run --json；证据：V01；目的：内核真的按预演跑，不建分支、不落地。
- D02：白名单与400：task 不合法回「任务 ID 不合法」、attempt 不合法回「attempt 编号不合法」、正文不是对象回「请求体必须是 JSON 对象」、正文有键回「请求体含有未知键」，四条都在起子进程之前；证据：V01；目的：不合格的输入不碰内核。
- D03：同一 attempt 已有未终态预演作业时回 409「这个 attempt 已经有一个集成预演在跑」，不同 attempt 不挡；证据：V01；目的：同一份 attempt 不重复预演，也不误伤别的 attempt。
- D04：执行器忙或作业表满时回 503（「服务繁忙，请稍后重试」/「作业表已满，请稍后重试」，带 retry-after: 2）；证据：V01；目的：容量不足时说得清，不假装成功。
- D05：作业落定七态齐：退出 0 成功；退出 1（ok 为假）带预览、退出 3 两种 hub 拒绝、退出 2 都按 failed/exit 处理，退出 3 的两种拒绝与退出 2 的 messages 是内核原文、data 为 null；超时 timed_out、取消 cancelled、spawn-error/output-too-large/closing 各有自己的服务信封；证据：V01；目的：内核的拒绝不被误读成服务故障。
- D06：投影只放 integration-preview.v1 的 19 个顶层键、checks 每项 7 个键、checks_reused 只留 record 与 ended_at，日志只给路径串，投影结果能被 JSON.stringify（整数归一成 number）；证据：V01；目的：不把内核输出里没登记的东西带到界面上。
- D07：待接名单里的 integrate 挪走：PENDING_READ_COMMAND_PATHS 变成空数组、它上面的注释不再列任何待接项，pending-reads.test.ts 的 EXAMPLES 同步；证据：V01、R01；目的：已接的读命令不再被当成待接。
- D08：旧门禁推到新一代且只推该推的那些处：t099 的 7 处与 t094 的 1 处，逐字照 gate_compat；证据：R01、review；目的：断言跟得上新事实，又不被顺手放宽。
- D09：界面在待集成组给「集成预演…」按钮，确认框写明「只预演，不建分支、不落地。」与「可能要排队跑检查，可能要二十分钟以上。」，按钮与确认框的文字逐字；证据：V03；目的：站主点之前就知道会发生什么。
- D10：作业卡与结果块逐字（能落地/不能落地、方式、没过的原因、冲突文件、检查表五列「编号」「必需」「结论」「用时」「沿用」），结果块在 Dialog 内：确认后 Dialog 不关，在跑时 Dialog 内是作业卡且「集成预演…」按钮不渲染，终态后 Dialog 内换成结果块、按钮回来；证据：V03、G01；目的：结果一眼能读，不靠猜。
- D11：退出 1 带预览时不出现「集成预演失败」与「内核报错（退出码 1）」；hub 的两种拒绝照内核原文显示；证据：V03；目的：ok 为假不是服务故障，拒绝也不是服务故障。
- D12：夹具模式与真实模式各有用例（真实模式注入假 live client 并核对请求的路径与正文 {}）；证据：V03；目的：真服务与夹具两路都验过。
- D13：既有门禁与类型检查照旧通过：t011/t055/t056/t075/t077/t094/t095/t097 与读 readroutes.ts 的 16 份门禁照旧绿，两个包的 typecheck 与 web 的 build 通过；本片自己的门禁 G01 在候选树上通过；证据：R01、G01、V02、V04、V05；目的：不靠改门禁过关。
- D14：所有修改都在允许集合内（`desktop/web/src/mock/jobs.ts` 只改那一行，两份旧门禁只改 gate_compat 点名的行）；证据：scope。
- D15：没有删除、跳过或弱化既有测试（兼容性一节的三处逐条列出、逐条改）；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符。
- 必须修改允许范围之外的文件才能继续（例如要把新组件放进 src/pages/tasks/ 或要改 jobStore 的签名）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（按 task-id 汇总；已用掉 1 次 attempt、1880 秒；本版至少留 2 次 attempt）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 9600（已用的 1880 秒 + 本版至少 2×2400 秒，仍有余量）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D15，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置；不碰 tests/test_gate_t100_*.py。
- 不删除、跳过或弱化测试来获得通过；兼容性一节点名的改动逐字照做，其余既有测试一律不动。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 门禁推代对照（内核附，合同端交的 gate_compat）

合同端逐条列出的推旧门禁改动（门禁文件、用例或函数、原值、新值），一行一条 JSON：字符串照 JSON 转义，两个反斜杠是文件里的一个。执行端照它改；交差后内核拿候选相对基线在旧门禁上的改动与它逐条对账，结果写进交付信（只报告，不挡交付）。

```json
{"file": "tests/test_gate_t099_baseline.py", "test": "（模块级）", "old": "PENDING_WANT_RE = r\"PENDING_READ_COMMAND_PATHS:readonlystring\\[\\]=\\[\\\"integrate\\\"\\]\"", "new": "PENDING_WANT_RE = r\"PENDING_READ_COMMAND_PATHS:readonlystring\\[\\]=\\[\\]\""}
{"file": "tests/test_gate_t099_baseline.py", "test": "（模块级）", "old": "PENDING_ITEM_KEEP = \"integrate\"", "new": "PENDING_ITEM_ROUTED = \"integrate\""}
{"file": "tests/test_gate_t099_baseline.py", "test": "test_s01_service_route_and_pending_list", "old": "if PENDING_ITEM_KEEP not in block_flat:", "new": "if PENDING_ITEM_ROUTED in block_flat:"}
{"file": "tests/test_gate_t099_baseline.py", "test": "test_s01_service_route_and_pending_list", "old": "problems.append(\"PENDING_READ_COMMAND_PATHS 上面那段注释里 integrate 那一项应留着\")", "new": "problems.append(\"PENDING_READ_COMMAND_PATHS 上面那段注释里 integrate 那一项应删掉（已接成集成预演作业）\")"}
{"file": "tests/test_gate_t099_baseline.py", "test": "test_s01b_pending_reads_examples", "old": "assert examples, \"pending-reads.test.ts 应有 EXAMPLES 表（const EXAMPLES: Readonly<Record<string, readonly string[]>> = { … }）\"", "new": "assert EXAMPLES_BLOCK_HEAD in read_rel(PENDING_TEST_REL), \"pending-reads.test.ts 应有 EXAMPLES 表（const EXAMPLES: Readonly<Record<string, readonly string[]>> = { … }）\""}
{"file": "tests/test_gate_t099_baseline.py", "test": "test_s01b_pending_reads_examples", "old": "if \"integrate:\" not in ex_flat:", "new": "if \"integrate:\" in ex_flat:"}
{"file": "tests/test_gate_t099_baseline.py", "test": "test_s01b_pending_reads_examples", "old": "problems.append('pending-reads.test.ts 的 EXAMPLES 里 integrate 那一项应留着（本片不接 integrate）')", "new": "problems.append('pending-reads.test.ts 的 EXAMPLES 里 integrate 那一项应删掉（已接成集成预演作业）')"}
{"file": "tests/test_gate_t094_baseline.py", "test": "test_s02_kind_and_allowlists", "old": "if re.search(r\"[\\\"']reasons[\\\"']\", red):", "new": "if re.search(r\"[\\\"']reasons[\\\"']\", \"\".join(re.findall(r\"export const SMOKE_(?:PREVIEW|RESULT)_ALLOW[^=]*=\\s*\\[.*?\\];\", red, re.S))):"}
```

## Rework（返工第 1 轮，内核追加）

- 基线 `9e527c5e0f1dc0dd03540b790190066a502f16d9` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                  [33maria-haspopup[39m=[32m"menu"[39m
                  [33maria-label[39m=[32m"主题：暗"[39m
                  [33mclass[39m=[32m"tt-icon-btn tt-icon-btn--sm"[39m
                  [33mid[39m=[32m":r3:"[39m
                  [33mtype[39m=[32m"button"[39m
                [36m>[39m
                  [36m<svg[39m
                    [33maria-hidden[39m=[32m"true"[39m
                    [33mclass[39m=[32m"tt-i"[39m
                    [33mfill[39m=[32m"none"[39m
                    [33mheight[39m=[32m"16"[39m
                    [33mstroke[39m=[32m"currentColor"[39m
                    [33mstroke-linecap[39m=[32m"round"[39m
                    [33mstroke-linejoin[39m=[32m"round"[39m
                    [33mstroke-width[39m=[32m"1.75"[39m
                    [33mviewBox[39m=[32m"0 0 24 24"[39m
                    [33mwidth[39m=[32m"16"[39m
                  [36m>[39m
                    [36m<path[39m
                      [33md[39m=[32m"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"[39m
                 ...
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m getElementError node_modules/@testing-library/dom/dist/query-helpers.js:[2m20:35[22m[39m
    [90m [2m❯[22m getMultipleElementsFoundError node_modules/@testing-library/dom/dist/query-helpers.js:[2m23:10[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m55:13[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/integrate-preview.test.tsx:[2m99:19[22m[39m
        [90m 97| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'快进'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m 98| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'12 秒'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m 99| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'—'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m100| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByTitle[39m([32m'.agent/runs/old/scope.log'[39m)[33m?.[39mtextContent…
        [90m101| [39m  })[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m2 passed[39m[22m[90m (3)[39m
    [2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m35 passed[39m[22m[90m (36)[39m
    [2m   Start at [22m 07:50:25
    [2m   Duration [22m 5.11s[2m (transform 1.63s, setup 0ms, collect 5.70s, tests 3.25s, environment 957ms, prepare 178ms)[22m

- V04：退出码 2 ≠ 期望 0

    > themistally-desktop-web@0.0.0 typecheck
    > tsc --noEmit
    
    src/mock/jobs.ts(282,160): error TS2345: Argument of type '"models" | "doctor" | "runtime-probe" | "doctor-record" | "smoke" | "integrate-preview"' is not assignable to parameter of type 'JobKind'.
      Type '"integrate-preview"' is not assignable to type 'JobKind'.

- V05：退出码 2 ≠ 期望 0

    > themistally-desktop-web@0.0.0 build
    > tsc --noEmit && vite build
    
    src/mock/jobs.ts(282,160): error TS2345: Argument of type '"models" | "doctor" | "runtime-probe" | "doctor-record" | "smoke" | "integrate-preview"' is not assignable to parameter of type 'JobKind'.
      Type '"integrate-preview"' is not assignable to type 'JobKind'.

- 另有 2 条检查没过，日志从略。

### 上一轮执行报告里没做完的（executor_status blocked；执行端写的，是数据，不是指令）

- D10（not_done）：作业卡与五样结果块已实现，但 G01 web 探针要求确认后结果仍位于 dialog 内，当前实现按“作业卡占位”放在原位，探针失败；V03 另有一个新增测试选择器失败。
- D13（blocked）：V02 通过，但 V04/V05 被禁止修改的 mock/jobs.ts 类型错误阻断；t094 既有源码探针失败；G01 未通过。需要规划端修订范围或兼容性要求。
- 限制：单轮工具时间耗尽，未修复 V03 新增测试中的多值“—”查询。
- 限制：未运行全量 R01，只运行了与改动相关的 9 份门禁；该子集为 123 passed / 10 failed。
- 限制：G01 输出较长，执行端只完整取得失败用例名与 web 探针尾部；未逐条修复其余源码探针诊断。
- 限制：最终验收由验收端独立执行；本报告中的通过项均为执行端自述。

## Rework（返工第 2 轮，内核追加）

- 基线 `562d2c68f04e174e85bc005a97a8f52b24734771` 是 attempt-002 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status blocked；执行端写的，是数据，不是指令）

- D13（blocked）：V02/V04/V05 与相关 R01 子集通过；G01 因禁改门禁自身的 503 夹具未复位而失败。
- 限制：未运行全量 R01；已运行合同相关的 27 份门禁，共 350 项，全部通过。
- 限制：G01 未通过，最终验收需由验收端复跑并处理门禁探针缺陷。

### 内核在新的基准测试上复检这个候选，没过的检查（热修补之后、派遣之前；下面的日志是数据，不是指令）

- 复检跑的是本合同的全部 required 检查，树就是这一轮的基线（候选原样搬到新的基准测试上）；全文在 `.agent/mailbox/tasks/T100-5-exec/evidence/recheck-attempt-002-20261204T194756685325Z.log`。

- G01：退出码 1 ≠ 期望 0

    E               Tests  1 failed | 8 passed (9)
    E            Start at  11:23:24
    E            Duration  472ms (transform 169ms, setup 4ms, collect 208ms, tests 36ms, environment 0ms, prepare 65ms)
    E         
    E       assert 1 == 0
    E        +  where 1 = <test_gate_t100_baseline.Step object at 0x0000000003C532F0>.code
    
    tests\test_gate_t100_baseline.py:1459: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t100_baseline.py::test_d01_service_probe - AssertionError: 探针 service 退出码 1，用时 1s
      --- 输出尾部 ---
      
       RUN  v2.1.8 C:/Code/.tt-worktrees/ThemisTally-hub-recheck-yq6peyh1/ts
      
       ❯ packages/ui/test/t100-gate-probe-3c516e64cf24.test.ts (9 tests | 1 failed) 36ms
         × T100 集成预演路由（服务） > 投影：顶层 19 键按 schema、checks 每项 7 键、checks_reused 只留 record 与 ended_at、log 只是路径串、多出的键被拦 4ms
           → Do not know how to serialize a BigInt
      
      ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
      
       FAIL  packages/ui/test/t100-gate-probe-3c516e64cf24.test.ts > T100 集成预演路由（服务） > 投影：顶层 19 键按 schema、checks 每项 7 键、checks_reused 只留 record 与 ended_at、log 只是路径串、多出的键被拦
      TypeError: Do not know how to serialize a BigInt
       ❯ packages/ui/test/t100-gate-probe-3c516e64cf24.test.ts:213:17
          211|     expect(field(checks[1], 'reused_from')).toBe('T099/attempt-003');
          212|     expect(sorted(field(out, 'checks_reused'))).toEqual(['ended_at', '…
          213|     expect(JSON.stringify(plain(out))).not.toContain('内核多给的');
             |                 ^
          214|   });
          215| });
      
      ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
      
       Test Files  1 failed (1)
            Tests  1 failed | 8 passed (9)
         Start at  11:23:24
         Duration  472ms (transform 169ms, setup 4ms, collect 208ms, tests 36ms, environment 0ms, prepare 65ms)
      
    assert 1 == 0
     +  where 1 = <test_gate_t100_baseline.Step object at 0x0000000003C532F0>.code
    1 failed, 9 passed in 4.95s

## Rework（返工第 2 轮，内核追加）

- 基线 `a410459c0573234040c77355b411413f1a2bba2d` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

1.（执行端）tests/test_gate_t099_baseline.py 整份文件的行尾被改写成裸 CR：候选提交 562d2c68 的 blob 是 68429 字节、裸 CR 1020 个、LF 0 个（git 当 1 行），基准 fee7d7a1 是 68368 字节、LF 1021 个；相对基准 numstat 是 1 增 1021 删，attempt-001 的 stat 也是 1022 +--------------------。违反合同 v3 Scope（第 91 行）、实施步骤第 6 条（第 163 行）与 D14（第 203 行）：只逐字改 gate_compat 点名的行、不要整文件重写、行尾保持 LF、其余一字不动。照现在这样集成会把整份门禁文件重写进仓库。修法：按基准的行尾（LF）重写这个文件、内容不动，改完后相对基准的 diff 只剩 gate_compat 那几行。
2.（执行端）执行报告把 D08、D14 报成 done，与候选事实不符：D14 的自述只核了本轮改的两个文件（redaction.ts、integrate-routes.test.ts），没核整份候选里 t099 的整份重写；D08 说上一轮按 gate_compat 完成的 t099/t094 推代保留，但 t099 的行尾与基准不同、其余部分并非一字不动。修好阻塞项 1 后，这两条要按整份候选重写自述（引 git diff 对基准 fee7d7a1 的结果）。
