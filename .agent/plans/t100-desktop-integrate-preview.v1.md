# TASK: t100-desktop-integrate-preview

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 8fb75b626e43f55af9cdd3106c30fe69946b578b
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
把内核的 `integrate <task>/<attempt> --dry-run --json`（第 240 轮的 integration-preview.v1）接成长作业（kind `integrate-preview`），并在 attempt 详情页给待集成（PASS / ACCEPTED_WITH_EXCEPTION）的 attempt 一个「集成预演…」按钮：确认后起作业，作业卡显示排队/运行中，结束按 integration-preview.v1 投影显示能不能落地、方式、没过的原因、冲突文件与检查表；hub 管的 attempt 与 hub 落地锁被占时照内核原文显示。

## Non-goals
- 不改内核与 scripts/；不加依赖；不改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json。
- 不做 branch（不写 git 引用）、不做真 integrate、不做 verdict、不做 mark。
- 不改七端页（T099 在改）。
- 不接 `config hub reports`（它已由 T099 接成读路由，不在本片范围）。
- 不改内核的判定逻辑：hub 管什么、落地锁谁拿着，都由内核说，界面与服务照原文显示。
- 不推翻任何既有过渡断言：t097 的 `test_transitional_pending_is_empty`（PENDING_WRITE_COMMAND_PATHS 仍是空数组）、t009 的 shell-app、page-app.test.tsx:91 与 readonly2-app.test.tsx:106 都照旧成立。
- 结果块只显示任务书列的五样（能不能落地、方式、没过的原因、冲突文件、检查表）；checks_reused、modified_by_checks、unexpected_files_by_checks、record 与各提交号、树都不另加标签显示（AGENTS.md「涉及 UI」第一条），投影里照样保留这些字段。

## Repository facts
- 入口（服务）：`ts/packages/ui/src/server.ts` 的两批路由（`extraRoutes` 与 `kernelAnsweredRoutes`，各在 `...hubRecheckRoutes(...)` 之后）；新文件 `ts/packages/ui/src/integrateroutes.ts` 导出 `integrateRoutes(runner, jobs, timeouts)`、`INTEGRATE_PREVIEW_ARGV`、`INTEGRATE_PREVIEW_JOB_SECONDS`。
- 入口（界面）：`desktop/web/src/pages/tasks/AttemptDetailView.tsx`（已有 `state` 变量、`.tasks-detail__meta` 与 `.tasks-detail__next` 两个 div）渲染新组件 `desktop/web/src/writes/IntegratePreviewAction.tsx`；取数走 `desktop/web/src/api.ts` 的新函数 `startIntegratePreviewJob`，状态管理走新模块 `desktop/web/src/jobs/integrateStore.ts`。
- 调用关系与现有约定（基线 b10c34d6dd 上核过）：
  - 内核 `scripts/pi_dispatch.py`：`cmd_integrate`（:8674附近）——`--json` 只与 `--dry-run` 一起用（否则 EXIT_USAGE=2）；带 `--json` 时 stdout 只有一份 integration-preview.v1，`preview["ok"]` 为真退出 0、为假退出 1（EXIT_FAIL）。`--dry-run` 先走 `_refuse_hub_business`（:8943 起）：hub 登记的 attempt → 「这个 attempt 由 hub 管，落地由 hub 做（主任务 %s）」，退出 EXIT_BLOCKED=3；hub 的落地锁 `.land` 有人拿着 → 「hub 的落地锁 %s 有人拿着（pid %s，%s 起）：主任务结项落地与站主的 exclusive 都拿这把锁，等它放开再预演」，退出 3。「attempt 已集成（ref %s）」（:8729）退出 2；「最新结论为 %s（状态 %s）…」与发布门禁退出 3。退出码常量：EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_BLOCKED, EXIT_DRIFT = 0, 1, 2, 3, 4（:89）。开跑前的拒绝走 stderr 的 `ERROR: …`。
  - Schema `ts/packages/contracts/schemas/integration-preview-v1.schema.json`：19 个顶层必填键（schema_version, attempt, run_dir, contract, target, base, head, merge_base, landing, candidate_tree, merged_tree, conflicts, checks_reused, checks, modified_by_checks, unexpected_files_by_checks, ok, reasons, record），additionalProperties=false；`landing` 取 ff / merge / cherry-pick 之一；checks 每项 7 键（id, required, status, passed, seconds, log, reused_from）；checks_reused 只留 record、ended_at；ok 为真时 reasons 为空、为假时至少一条；log 是路径串。
  - 服务样板：`ts/packages/ui/src/hubrecheckroutes.ts`（作业 kind、七种终态的落定、409/503 提示原文、HUB_RECHECK_JOB_SECONDS=10800、`hubRecheckRoutes(state, timeouts)`）与 `ts/packages/ui/src/smokeroutes.ts`（argv 登记表 SMOKE_PREVIEW_ARGV / SMOKE_RUN_ARGV、201 返回作业对象、`smokeRoutes(runner, table, timeouts)`）。两者都另建一批路由，不并进四张 JOB_* 表与 readRoutes。
  - attempt 白名单：`ts/packages/ui/src/readroutes.ts` 用 `TASK_ID_RE`（@themis/base/secrets）与 `ATTEMPT_RE = /^attempt-[0-9]{3,}$/u`（:66），400 提示原文是「任务 ID 不合法」（:409）与「attempt 编号不合法」（:410）。
  - 待接名单：`ts/packages/ui/src/readroutes.ts:173` 是 `export const PENDING_READ_COMMAND_PATHS: readonly string[] = ["integrate"];`（`config hub reports` 已由 T099 挪走）。**规划报告第 4 节写的「PENDING 变成 ["config hub reports"]」是旧基线的事实；以代码为准：本片后它是空数组 `[]`**。
  - 作业表：`ts/packages/ui/src/jobs.ts` 的 `JobRecord.kind` 与 `create` 的 kind 联合是 `JobKind | "secret-entry" | "smoke" | "hub-recheck"`；`findActive(kind)`、`findActiveTask(kind, task)`（按 `--task=` 判）既有。
  - 前端数据层：`desktop/web/src/api.ts` 的 `export type JobKind = 'runtime-scan' | 'runtime-probe' | 'models' | 'doctor' | 'doctor-record' | 'smoke';`（一字不动）、`JobView.kind: JobKind`、`startSmokeJob(params)` 的写法（postRaw、时限 15、201 才算建成、桩分支转 mock）。`desktop/web/src/jobs/JobCard.tsx` 的 `kind?: JobKind`、JOB_FAILED_TITLES / JOB_PROGRESS_LABELS 两张按 kind 查的表、`timeoutSeconds?: number`；JOB_TIMEOUT_SECONDS 时限表不加新 kind。`desktop/web/src/writes/SmokeAction.tsx` 是「按钮 + Dialog（title/footer）+ JobCard」的样板。`desktop/web/src/pages/tasks/tasks-groups.ts` 转出 `groupOfState`（实现在 `desktop/web/src/shell/attemptGroups.ts`，integrate 组 = PASS、ACCEPTED_WITH_EXCEPTION）。`desktop/web/src/mock/status.json` 里 `status-live-json/attempt-001` 的 state 是 PASS。
- 门禁压着的地方（基线上核过，方案照这些写）：
  - t094（:259、:309–324）：jobs.ts 的 kind 联合用前缀正则匹配（`JobKind | "secret-entry" | "smoke"`），在末尾再接一项不破；api.ts 的 `export type JobKind` 必须以 `'doctor-record' | 'smoke';` 结尾；jobStore 的 KINDS 必须以 `'doctor-record', 'smoke']` 结尾；JobCard 的 `smoke: '冒烟失败'`、`smoke: '冒烟进行中'`、`timeoutSeconds?: number`都在；JOB_TIMEOUT_SECONDS 不加动态时限的 kind。
  - t097（:667–677、:101）：`JobKind | "secret-entry" | "smoke" | "hub-recheck"` 至少两处（前缀匹配）；`export type JobKind` 六项一字不动；`findActiveTask` 保留且按 `--task=` 判；`server.ts` 里 `...hubRecheckRoutes(` 恰好出现在两批里且在 `...smokeRoutes(` 之后。
  - t055 / t056（:555–598、:578–626）：jobStore 的 ensureJob / restartJob / useJob / cancelJob / useBusyRuntime 签名都是 `kind: JobKind`；api.ts 的 `startJob(kind: JobKind, runtime?: string)` 逐字。→ 本片不动 jobStore，作业状态另起 integrateStore。
  - t095（:532–565）：AttemptDetailView 对 `../../api` 只能 import type；RunAssessmentPanel 那一块的位置不动；`.tasks-detail__assess` 在 `.tasks-detail__head` 之后、`.tasks-detail__meta` 之前。
  - t011（:2496–2578 的 D12、:2963–2969）：D12 探针页是 `#/tasks/logs-cat/attempt-002`（NEEDS_REVIEW），可用按钮必须在 BUTTON_OK 白名单里、禁用按钮只许「在资源管理器中显示」「重新连接」，不能有含派遣/验收/合并/试跑的按钮；源码里不另写状态↔分组映射（group→状态数组与状态→group 值两种写法都拦，单值比较放行）。
  - t075（:1130）、t011（:2969）：`src/pages/tasks/` 恰 23 个文件、不分子目录；`src/mock/` 恰 14 份 JSON、顶层 `src/pages/` 恰 10 个 `*Page.tsx`（t010/t011/t012/t022/t023）→ 新桩写成 `.ts`、不新增 JSON；新组件放 `src/writes/`，不放 `src/pages/tasks/`。
  - t047：`BASELINE_DIGESTS` 已不含 readroutes.ts（t072 核过）→ readroutes.ts 可改。
  - t099（:86、:89、:687–697、:704–711）：待接名单逐字 `["integrate"]`、它上面的注释里要留着 integrate、pending-reads.test.ts 的 EXAMPLES 里要留着 `integrate:`。→ 本片必须推旧门禁一代（见「兼容性」一节与 gate_compat）。
  - 读 `ts/packages/ui/src/readroutes.ts` 的门禁共 16 份：t016、t017、t018、t019、t021、t031、t042、t072、t073、t076、t079、t080、t089、t095、t096、t099。
- 工具链与锁文件：`ts` 用 bun + vitest（`bun install --frozen-lockfile`、`node node_modules/vitest/vitest.mjs run …`、`bun run typecheck`），`desktop/web` 用 npm + vitest（`npm ci --no-audit --no-fund`、`npm test -- …`、`npm run typecheck`）。不改依赖清单与锁文件。
- 基线检查：G01（`python -m pytest tests/test_gate_t100_baseline.py -q`）在基线树上应当失败（门禁文件由门禁端稍后写好、内核做成基准提交）；R01（t001–t099 全部基线门禁）在基线树上应当通过。基线检查记录由内核在执行之前跑过，执行端不必重跑整套门禁；执行端只跑本片的 V01–V05。
- 规划假设 A1–A9 在新基线上的结论：A1 成立（t094/t097 的 kind 正则是前缀匹配）；**A2 不成立**——除 pending-reads.test.ts 外，tests/test_gate_t099_baseline.py 也钉着待接名单（推旧门禁一代，见「兼容性」）；A3 成立（t011 的 D12 用 NEEDS_REVIEW 的 attempt-002、t095 只管 RUNNING 的面板、t075 只数文件、t077 只查复制与外链，没有门禁在 PASS 页核按钮白名单）；A4 成立（JobView 的 kind 类型没被逐字钉住，但 api.ts 的 JobKind 联合被 t094 钉住，只能另放宽 JobView.kind）；A5 成立（没有门禁钉 src/writes/、src/jobs/、src/mock/ 的文件个数）；A6 成立（TASK_ID_RE 与 ATTEMPT_RE 都不含选项前缀字符，`<task>/<attempt>` 不会被当成选项也逃不出 runs_dir）；A7 成立（app.ts 对 POST 路由的会话、CSRF 与来源校验是通用的，新路由不标 public 即自动受管）；A8 成立（mock/jobs.ts 的桩按模式推进作业；Dialog 组件用 title/footer；tasks-groups导出 groupOfState）；A9 成立（用 groupOfState 判定待集成组即可，不另写映射）。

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
  - tests/test_gate_t099_baseline.py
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
- 允许修改 tests/test_gate_t099_baseline.py 的范围只有「兼容性」一节列出的 7 处（逐字改动见 gate_compat）；该文件的其余部分（docstring、注释、其它用例）一字不动。

## Behavior contract

### 服务
- 正常输入：`POST /api/v1/attempts/<task>/<attempt>/integrate-preview`，正文必须是 JSON 对象且没有键（不是对象回 400「请求体必须是 JSON 对象」，有键回 400「请求体含有未知键」），task 过 `TASK_ID_RE`（不合回 400「任务 ID 不合法」），attempt 过 `/^attempt-[0-9]{3,}$/u`（不合回 400「attempt 编号不合法」）。三条 400 都在起子进程之前，runner一次都不被调用。
- argv 逐字：`["integrate", "<task>/<attempt>", "--dry-run", "--json"]`（顺序不可换）。导出登记表 `INTEGRATE_PREVIEW_ARGV = ["integrate", "demo-task/attempt-001", "--dry-run", "--json"]`（照 SMOKE_*_ARGV 的写法），供用例逐项对照，也供「过内核真正的解析器」那条用例用。
- 处理链（次序不可换）：校验（400）→ 同一 attempt 已有未终态的预演作业 → 409「这个 attempt 已经有一个集成预演在跑」→ `runner.canAccept()` 为假 → 503「服务繁忙，请稍后重试」（带 `retry-after: 2`）→ `jobs.create` 返回 null → 503「作业表已满，请稍后重试」→ 起作业，回 201 与作业对象（jobView 八键）。作业 kind 是 `integrate-preview`；时限 `timeouts["job.integrate-preview"] ?? INTEGRATE_PREVIEW_JOB_SECONDS`，`INTEGRATE_PREVIEW_JOB_SECONDS = 10800`（与 hub-recheck 同量级：要在重活车道里排队跑合同检查）。
- 409 只按 attempt 判（照站主任务书）：同 kind、未终态、argv 含 `<task>/<attempt>` 这一项的作业存在即409；不同 attempt 不挡。已知风险（不阻塞本片，写在这里备查）：执行器只有 4 个并发槽 + 16 个排队，一个预演在内核车道里可能等几小时；同时开 4 个以上预演会把读路由挤到排队。改成全局只许一个预演比任务书严，需站主另行拍板，本片不做。
- 结果落定（照 runRecheck / runSmoke 的写法）：
  - 退出 0 且 stdout解析不出合法 JSON → failed、reason `invalid-json`、信封「ERROR: 内核输出不是合法的 JSON」；
  - 退出 0 → succeeded；
  - 退出非 0 → failed、reason `exit`；data 能解析就投影，解析不了是 null；messages 是内核 stderr 原文（`messagesOf(stderr)`，例如「ERROR: 这个 attempt 由 hub 管，落地由 hub 做（主任务 T096）」与落地锁那一句）；退出 1 带预览（ok 为假）、退出 3（hub 管的 attempt、落地锁被拿着）、退出 2（attempt 已集成）都走这一支，**退出 3 不当成服务错误**；
  - 超时 → timed_out（timeoutEnvelope）；取消 → cancelled；起不了子进程 → failed/spawn-error「ERROR: 起不了内核子进程」；输出超限 → failed/output-too-large「ERROR: 内核输出超过上限」；服务在关 → failed/closing「ERROR: 服务正在关闭」。
- 投影（`ts/packages/ui/src/redaction.ts`）：新增 `integratePreviewData(parsed)` 与 `INTEGRATE_PREVIEW_ALLOW`。顶层只留 schema 的 19 个键；`checks` 每项只留 7 个键；`checks_reused` 只留 record、ended_at。`INTEGRATE_PREVIEW_ALLOW` 按路径登记叶子（写法照 HUB_RECHECK_RESULT_ALLOW：键写成带引号的字符串字面量，不用解构式）。**日志只给路径**：`checks[].log` 本来就是相对仓库根的路径串，不登记日志内容，也不另加字段。
- `ts/packages/ui/src/jobs.ts`：`JobRecord.kind` 与 `create` 的 kind 联合接成 `JobKind | "secret-entry" | "smoke" | "hub-recheck" | "integrate-preview"`（新项接在 `"hub-recheck"` 之后；`export type JobKind` 六项一字不动）。新增 `findActiveAttempt(kind, run)`：同 kind、未终态、argv 含 `run`（即 `<task>/<attempt>`）这一项的作业；`findActive` 与 `findActiveTask` 既有行为一字不动。
- `ts/packages/ui/src/server.ts`：两处并进 `...integrateRoutes(runner, jobs, timeouts)`（extraRoutes 与 kernelAnsweredRoutes，各在 `...hubRecheckRoutes(...)` 之后），顶部 import。
- `ts/packages/ui/src/readroutes.ts`：`PENDING_READ_COMMAND_PATHS` 变成空数组 `[]`；它上面那段 `/** … */` 注释保留（门禁按 `/** … */` + 紧跟 const 的形状找它），改成「待接的只读命令：空（都接了路由或作业）」这类不再列任何待接项的说法，注释里不得再出现 `integrate` 与 `config hub reports`。三处读路由条数注释（29 条）与登记表的其余内容一字不动（本片不加读路由）。

### 界面
- 按钮：attempt 状态属于待集成组（PASS、ACCEPTED_WITH_EXCEPTION，用 `groupOfState(state) === 'integrate'` 判定，不另写状态映射）时，在 `.tasks-detail__meta` 之后、`.tasks-detail__next` 之前渲染 `<div className="tasks-detail__integrate"><IntegratePreviewAction task={task} attempt={attempt} /></div>`。别的状态不渲染按钮。对 hub 管的 attempt **不隐藏**：内核的判法要读账本，界面复刻这套规则容易不一致，所以照常显示、由内核拒绝、照原文显示。
- 按钮文字逐字：「集成预演…」（Button variant="ghost" size="sm"，aria-label="集成预演"）。在跑时按钮不显示，由作业卡占位；到终态后按钮回来，可以再预演。按钮不做禁用态（禁用态会碰 t011 与 tasks-app 的禁用按钮清单）。
- 确认框（Dialog，title「集成预演」）正文两行逐字：「只预演，不建分支、不落地。」「可能要排队跑检查，可能要二十分钟以上。」footer 两个按钮：「取消」「确认」（取消在左、确认在右，照 SmokeAction）。确认前不发任何请求。
- 作业卡（JobCard，kind="integrate-preview"，timeoutSeconds={10800}）逐字：标题「集成预演 <task>/<attempt>」；排队「排队中」、运行中「运行中」（JobCard 既有文字）；进度条 aria-label「集成预演进行中」；失败标题「集成预演失败」；取消「已取消」、超时「超时（超过 10800 秒），已停止」（JobCard 既有文字）。
- 结果块（作业到终态且 `envelope.data` 是一份合格的 integration-preview.v1 时，**退出 0 与退出 1 都显示**；这时不显示 JobCard 的失败块）：第一行「能落地」（ok 为真）或「不能落地」（ok 为假）；「方式」：ff 写「快进」、merge 写「合并」、cherry-pick 写「挑」（是文字不是按钮）；「没过的原因」：reasons 逐条列出，只在 ok 为假时有；「冲突文件」：conflicts 逐条列出，只在非空时有；检查表 aria-label「预演检查」，五列表头逐字「编号」「必需」「结论」「用时」「沿用」：必需写「是」或「否」；结论照 status 原文；用时写 `N 秒`，null 写「—」；沿用写「是」或「否」，沿用来源（reused_from 的路径）放进该格的 title 属性。
- 退出 1（ok 为假）且带预览时，页面不得出现「集成预演失败」与「内核报错（退出码 1）」这两处误导文字：JobCard 新增一个可选属性（默认 false，既有行为一字不变），组件在「作业 failed 且 data 是合格预演」时把它置上并自己渲染结果块。
- 内核拒绝（failed 且 data 为 null）：JobCard 的失败块照 messages 原文显示（例如「ERROR: 这个 attempt 由 hub 管，落地由 hub 做（主任务 T096）」、「ERROR: hub 的落地锁 … 有人拿着 … 等它放开再预演」）。
- 创建时 409 或 503：JobCard 的 createError 显示服务回的原话（「这个 attempt 已经有一个集成预演在跑」/「服务繁忙，请稍后重试」/「作业表已满，请稍后重试」）。
- 数据层（`desktop/web/src/api.ts`）：新增 `IntegrationPreviewCheck` 与 `IntegrationPreview` 两个类型（19 个顶层键一个不少，类型照 schema；schema允许为空的写 `| null`）、`startIntegratePreviewJob(task, attempt): Promise<HttpReply<JobView>>`（真实分支 POST `/api/v1/attempts/<task>/<attempt>/integrate-preview`，正文 `{}`，时限 15；201 才算建成；桩分支转新桩）。`export type JobKind` 一字不动；`JobView.kind` 放宽成 `JobKind | 'integrate-preview'`。
- 作业状态（`desktop/web/src/jobs/integrateStore.ts`，新模块，不并进 jobStore——t055/t056/t094 钉着 jobStore 的签名与 KINDS 结尾）：按 `<task>/<attempt>` 分槽；轮询每秒一次、setTimeout 链、卸载即停；查询 404 落 failed；查询与取消复用 api.ts 的 getJob / cancelJob；导出 `resetIntegrateStoreForTests` 供用例复位。
- 桩（`desktop/web/src/mock/integrate-preview.ts`）：照 mock/jobs.ts、mock/smoke.ts 的写法，桩分支下也能走完「按钮 → 确认框 → 作业 → 结果块」；桩给的 envelope.data 是一份合格的 integration-preview.v1（19 键，ok 为真，landing 为 ff，checks 两项）。

### 边界与错误
- 服务的 400 / 409 / 503 三类都不起内核子进程（409 与 503 是作业表与执行器容量的判定，不起子进程）。
- 退出 2（attempt 已集成）与退出 3（两种 hub 拒绝）都是作业失败（reason=exit），data 为 null，messages 是内核原文；界面不得把它们渲染成服务故障。
- 界面只显示任务书列的五样；checks_reused、modified_by_checks、unexpected_files_by_checks、record 与各提交号、树都不另加标签（AGENTS.md「涉及 UI」第一条）；代码层的无障碍名称保留（进度条 aria-label、检查表 aria-label、按钮 aria-label）。

### 兼容性（既有断言的逐条改动，只照实改，不放宽）
1. `ts/packages/ui/test/pending-reads.test.ts`：`const EXAMPLES: Readonly<Record<string, readonly string[]>> = {` 这一张表里删掉 `integrate: ["integrate", "demo-task/attempt-001", "--dry-run", "--json"],` 这一行，表变成空表 `{}`；文件里其余（import、commandPath、parseWithKernel、三条用例的写法与断言）一字不动。三条用例在空表下仍然成立（名单与表的键相等、不与已接路由重名、解析器用例空转）。integrate 示例过内核真解析器（`--json` 与 `--dry-run` 都为真）的覆盖挪进新用例 `ts/packages/ui/test/integrate-routes.test.ts`。
2. `tests/test_gate_t099_baseline.py`（推旧门禁一代，7 处，逐字见 gate_compat）：
   - `PENDING_WANT_RE` 改成要求 `PENDING_READ_COMMAND_PATHS:readonlystring\[\]=\[\]`（待接名单空了）；
   - `PENDING_ITEM_KEEP` 改成 `PENDING_ITEM_ROUTED = "integrate"`，语义从「要留着」翻成「不该再列成待接项」；
   - `test_s01_service_route_and_pending_list` 里那处 `if PENDING_ITEM_KEEP not in block_flat:` 改成 `if PENDING_ITEM_ROUTED in block_flat:`，提示句改成「integrate 那一项应删掉（已接成集成预演作业）」；
   - `test_s01b_pending_reads_examples` 里那条 `assert examples, …` 改成 `assert EXAMPLES_BLOCK_HEAD in read_rel(PENDING_TEST_REL), …`（表空了，表本身仍要在）；`if "integrate:" not in ex_flat:` 改成 `if "integrate:" in ex_flat:`，提示句改成「integrate 那一项应删掉（已接成集成预演作业）」。
   - 该文件的 docstring、注释与其余用例一字不动。
3. 不改任何其它既有测试文件：`desktop/web/tests/*` 的既有文件、`ts/packages/ui/test/*` 的其余文件、`tests/test_gate_*` 的其余 98 份，一律不动。
4. 不推翻的过渡断言：t097 的 `test_transitional_pending_is_empty`（PENDING_WRITE_COMMAND_PATHS 仍空）、t009 的 shell-app、page-app.test.tsx:91、readonly2-app.test.tsx:106。

### 并发、取消与状态变化
- 同一 attempt 同时只许一个未终态的预演作业（409）；不同 attempt 可以各起一个（409 按 attempt 判，照任务书）。
- 作业状态机照既有六态：queued → running → succeeded / failed / cancelled / timed_out。取消走既有的 `POST /api/v1/jobs/<id>/cancel`（对任何 kind 都有效），界面用 api.ts 的 cancelJob。
- 界面轮询：每秒一次、setTimeout 链、组件卸载即停；查询 404 落 failed（照 jobStore 的既有处理）。
- 界面在跑时不显示按钮，作业卡占位；到终态后按钮回来可再预演。

## Steps
1. 读本合同的 Repository facts 里点名的文件，确认签名与基线一致；不一致就停止并报告。
2. `ts/packages/ui/src/jobs.ts`：kind 联合接 `"integrate-preview"`（接在 `"hub-recheck"` 之后，`export type JobKind` 不动），新增 `findActiveAttempt(kind, run)`（同 kind、未终态、argv 含 `run` 这一项）；`findActive` 与 `findActiveTask` 一字不动。
3. `ts/packages/ui/src/redaction.ts`：新增 `integratePreviewData(parsed)`（顶层 19 键、checks 每项 7 键、checks_reused 只留 record/ended_at）与 `INTEGRATE_PREVIEW_ALLOW`（按路径登记叶子，写法照 HUB_RECHECK_RESULT_ALLOW，键写成带引号的字符串字面量）。
4. 新建 `ts/packages/ui/src/integrateroutes.ts`：路由 `api.attempts.integrate-preview`（POST，pattern `/^\/api\/v1\/attempts\/([^/]+)\/([^/]+)\/integrate-preview$/u`，不标 public）、三条 400 提示、409、两个 503、argv 逐字、时限、结果落定的七种终态；导出 `integrateRoutes`、`INTEGRATE_PREVIEW_ARGV`、`INTEGRATE_PREVIEW_JOB_SECONDS`。
5. 接线与挪名单：`ts/packages/ui/src/server.ts` 两处并进 `...integrateRoutes(runner, jobs, timeouts)`；`ts/packages/ui/src/readroutes.ts` 的 `PENDING_READ_COMMAND_PATHS` 改成 `[]` 并改它上面那段注释（不含 integrate、不含 config hub reports）；`ts/packages/ui/test/pending-reads.test.ts` 的 EXAMPLES 去掉 integrate 一行（表空）。
6. `tests/test_gate_t099_baseline.py`：只改「兼容性」第 2 条列出的 7 处，逐字照 gate_compat；其它一个字不动。
7. 新建 `ts/packages/ui/test/integrate-routes.test.ts`（替身 runner，照 smoke 与 hub-recheck 的用例写）：400 三条（都不起子进程）；argv 逐字；成功；ok 为假（退出 1 带预览）；退出 3 两种（原文进 messages、data 为 null）；退出 2（data 为 null）；409（同 attempt 挡、不同 attempt 不挡）；两个 503；超时；取消；投影只有 schema 的 19 键与 checks 的 7 键（对照 `ts/packages/contracts/schemas/integration-preview-v1.schema.json`）；`INTEGRATE_PREVIEW_ARGV` 过内核真正的解析器（照 pending-reads.test.ts 的 parseWithKernel 写法，`json` 与 `dry_run` 都为真）。
8. 前端数据层：`desktop/web/src/api.ts` 加 `IntegrationPreviewCheck`、`IntegrationPreview`、`startIntegratePreviewJob`，`JobView.kind` 放宽成 `JobKind | 'integrate-preview'`（`export type JobKind` 不动）；新建 `desktop/web/src/jobs/integrateStore.ts`；新建 `desktop/web/src/mock/integrate-preview.ts`（桩；不新增 JSON）。
9. `desktop/web/src/jobs/JobCard.tsx`：`kind` 类型放宽成 `JobKind | 'integrate-preview'`；JOB_FAILED_TITLES 加 `'integrate-preview': '集成预演失败'`；JOB_PROGRESS_LABELS 加 `'integrate-preview': '集成预演进行中'`；JOB_TIMEOUT_SECONDS 不加；新增一个可选属性（默认 false）用来在「failed 且带合格预演」时不显示失败块；既有行为一字不改。
10. 新建 `desktop/web/src/writes/IntegratePreviewAction.tsx` 与 `desktop/web/src/writes/integrate-preview.css`（组件引入样式，只用令牌，不写死颜色、不写内联 style、不写 px 字面量除非带 /* 出处注释 */）：按钮、确认框、作业卡、结果块、检查表；文字照 Behavior contract 逐字。`desktop/web/src/pages/tasks/AttemptDetailView.tsx`：渲染新组件（运行时引入，不动对 `../../api` 的 import type），位置与条件照 Behavior contract。
11. 新建 `desktop/web/tests/integrate-preview.test.tsx`：夹具模式 `#/tasks/status-live-json/attempt-001?mock=data`（夹具是 PASS）；真实模式照 t095 的做法注入假 live client，核对请求的路径与正文。覆盖：按钮的显示条件（PASS、ACCEPTED_WITH_EXCEPTION 显示；NEEDS_REVIEW、INTEGRATED 不显示）、确认框文字、排队与运行中、ok 为真与为假的结果块、冲突、检查表的五列、两种 hub 拒绝的原文、409、超时、取消、退出 1 带预览时不出现「集成预演失败」与「内核报错（退出码 1）」。
12. 跑 Validation commands 中与改动相关的检查（V01–V05），记录命令与结果；写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01/S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步 V01–V05 结构性必红。装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。G01 在基线树上应当失败（门禁文件由门禁端稍后写好、内核做成基准提交），这是它「基线应失败」的含义；候选树上必须退出 0 并输出「\d+ passed」。基线检查记录由内核提供，执行端不重跑整套门禁。

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/integrate-routes.test.ts packages/ui/test/pending-reads.test.ts packages/ui/test/jobs.test.ts packages/ui/test/redaction.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- V03（必要）：`npm test -- tests/integrate-preview.test.tsx tests/tasks-app.test.tsx tests/tasks-tabs.test.tsx --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V04（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- V05（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t100_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py tests/test_gate_t097_baseline.py tests/test_gate_t098_baseline.py tests/test_gate_t099_baseline.py -q` · cwd：仓库根 · 超时：5880s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务接成作业：POST /api/v1/attempts/<task>/<attempt>/integrate-preview 接受空 JSON 正文，argv 逐字是 integrate<task>/<attempt> --dry-run --json；证据：V01；目的：内核真的按预演跑，不建分支、不落地。
- D02：白名单与400：task 不合法回「任务 ID 不合法」、attempt 不合法回「attempt 编号不合法」、正文不是对象回「请求体必须是 JSON 对象」、正文有键回「请求体含有未知键」，四条都在起子进程之前；证据：V01；目的：不合格的输入不碰内核。
- D03：同一 attempt已有未终态预演作业时回 409「这个 attempt 已经有一个集成预演在跑」，不同 attempt 不挡；证据：V01；目的：同一份 attempt 不重复预演，也不误伤别的 attempt。
- D04：执行器忙或作业表满时回 503（「服务繁忙，请稍后重试」/「作业表已满，请稍后重试」，带 retry-after: 2）；证据：V01；目的：容量不足时说得清，不假装成功。
- D05：作业落定七态齐：退出 0 成功；退出 1（ok 为假）带预览、退出 3 两种 hub 拒绝、退出 2 都按 failed/exit 处理，退出 3 的两种拒绝与退出 2 的 messages 是内核原文、data 为 null；超时 timed_out、取消 cancelled、spawn-error/output-too-large/closing 各有自己的服务信封；证据：V01；目的：内核的拒绝不被误读成服务故障。
- D06：投影只放 integration-preview.v1 的 19 个顶层键、checks 每项 7 个键、checks_reused 只留 record 与 ended_at，日志只给路径串；证据：V01；目的：不把内核输出里没登记的东西带到界面上。
- D07：待接名单里的 integrate 挪走：PENDING_READ_COMMAND_PATHS 变成空数组、它上面的注释不再列任何待接项，pending-reads.test.ts 的 EXAMPLES 同步；证据：V01、R01；目的：已接的读命令不再被当成待接。
- D08：旧门禁 t099 推到新一代且只推这 7 处；证据：R01、review；目的：待接名单这条断言跟得上新事实，又不被顺手放宽。
- D09：界面在待集成组给「集成预演…」按钮，确认框写明「只预演，不建分支、不落地。」与「可能要排队跑检查，可能要二十分钟以上。」，按钮与确认框的文字逐字；证据：V03；目的：站主点之前就知道会发生什么。
- D10：作业卡四态（排队、运行中、失败、取消、超时）与结果块逐字（能落地/不能落地、方式、没过的原因、冲突文件、检查表五列「编号」「必需」「结论」「用时」「沿用」）；证据：V03；目的：结果一眼能读，不靠猜。
- D11：退出 1 带预览时不出现「集成预演失败」与「内核报错（退出码 1）」；hub 的两种拒绝照内核原文显示；证据：V03；目的：ok 为假不是服务故障，拒绝也不是服务故障。
- D12：夹具模式与真实模式各有用例（真实模式注入假 live client 并核对请求的路径与正文 {}）；证据：V03；目的：真服务与夹具两路都验过。
- D13：既有门禁与类型检查照旧通过：t011/t055/t056/t075/t077/t094/t095/t097 与读 readroutes.ts 的 16 份门禁照旧绿，两个包的 typecheck 与 web 的 build 通过；本片自己的门禁 G01 在候选树上通过；证据：R01、G01、V02、V04、V05；目的：不靠改门禁过关。
- D14：所有修改都在允许集合内；证据：scope。
- D15：没有删除、跳过或弱化既有测试（兼容性一节的两处逐条列出、逐条改）；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 PENDING_READ_COMMAND_PATHS 在基线上不是 ["integrate"]，或 jobs.ts 的 kind 联合与本合同时的不一样）。
- 必须修改允许范围之外的文件才能继续（例如要把新组件放进 src/pages/tasks/ 或要改 jobStore 的签名）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如内核退出码与合同写的0/1/2/3 对不上）。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（按 task-id 汇总；已用掉 0 次；本版至少留 2 次 attempt）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 9600
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：调查与读码 20 分钟、服务实现 45 分钟、服务用例 25 分钟、前端实现 45 分钟、前端用例 25 分钟、检查与报告 30 分钟；总计约 190 分钟，单轮上限 2400 秒。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D15，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置；不碰 tests/test_gate_t100_*.py。
- 不删除、跳过或弱化测试来获得通过；兼容性一节点名的两处改动逐字照做，其余既有测试一律不动。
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
```
