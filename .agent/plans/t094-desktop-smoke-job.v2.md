# TASK: t094-desktop-smoke-job

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 7c803111745c5371f8fe996b2af1f0a6bd011c20
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
界面里能起一次冒烟：角色与模型页的 profile 行旁多一个 [冒烟…]，点它先向服务要预览（服务跑内核 `smoke --dry-run --json`，不起模型、不花钱），弹确认框逐字写清提供方、模型、思考档位、每步时限与内核给的「会联网、会花钱，最长 N 秒」；用户确认后才起真跑作业（`smoke --json`，会联网、会花钱），跑的过程中显示进度、已用秒数并可取消；结束后逐步显示每一步通过与否、失败原因原文、用时与花费（没回报的写「未回报」），再给合计。同一时刻只有一个冒烟作业；每次单独确认，没有「记住确认」。

## Non-goals
- 不改内核与 scripts/（`scripts/pi_dispatch.py` 一律不动）；不改 `desktop/shell/**`；不改 `docs/**`。
- 不改服务的四张作业表（`JOB_KINDS` / `JOB_ARGV` / `JOB_TIMEOUTS` / `JOB_ALLOW` 仍是六项），不改 `ts/packages/ui/src/jobroutes.ts`、`readroutes.ts`、`routes.ts`、`app.ts`、`kernel.ts`、`kernelenvelope.ts`、`envelope.ts`；不改 `readRoutes()` 的 19 条读路由（新的冒烟路由另建一批）。
- 不改 `JobKind` 六项（ts 侧）、不改前端既有导出的签名与函数体（`startJob`、`ensureJob`、`restartJob`、`useJob`、`cancelJob`、`useBusyRuntime`、`getJob`）。
- 不做定时冒烟、不做「记住确认」/「始终允许」、不写 storage、不记 cookie。
- 不加依赖；不改 `ts/package.json`、`ts/bun.lock`、`ts/vitest.config.ts`、`ts/vitest.global-setup.mjs`、`desktop/web/package.json`、`desktop/web/package-lock.json`、`desktop/web/vite.config.ts`；不改两份 README。
- 不在桌面应用里设置凭据环境变量：真跑可能因认证失败而结束，界面照原文显示失败原因（这是预期行为，不在本片修）。
- 不做「按 adapter 只给 pi 显示」：角色与模型页拿不到 runtime 的 adapter（见「Repository facts」）。

## Repository facts
- 内核 smoke（`scripts/pi_dispatch.py`，只读核实，本片不改）：
  - 参数在 10037-10047：`provider` 与 `model` 必填；`thinking` 缺省 high；`timeout` 是 int、缺省 300；另有 `--out`、`--keep`、`--json`、`--dry-run`。
  - 校验在 9864-9868：provider 与 model 过 `^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$`；thinking 只能是七档（off、minimal、low、medium、high、xhigh、max）。
  - `--dry-run` 必须带 `--json`、不能带 `--out`（9923-9928）。
  - 预览对象在 9936-9938，恰好十个键：`schema_version`（`smoke.v1`）、`dry_run`（true）、`provider`、`model`、`thinking`、`timeout`、`steps`（两个步名 `no_tools`、`tools`）、`credential_env`（变量名数组）、`max_seconds`（`2 × timeout`；timeout 为 0 时是 null）、`notice`（「会联网、会花钱，最长 N 秒」或「不限时」）。
  - 真跑 `smoke.v1` 在 10008-10011，顶层十六个键：`schema_version`、`dry_run`（false）、`provider`、`model`、`thinking`、`timeout`、`pi_version`、`ok`、`exit_code`、`wall_seconds`、`cost_usd`、`prompt_tokens`、`cache_read_tokens`、`output_tokens`、`steps`、`workspace`；每一步十个键（9993-9997）：`name`、`ok`、`wall_seconds`、`exit_code`、`timed_out`、`reasons`、`cost_usd`、`prompt_tokens`、`cache_read_tokens`、`output_tokens`。
  - 真跑没过时退出码是 1，stdout 照样是 smoke.v1（9913-9920）；找不到 pi 等 DispatchError 时 stdout 是空的、stderr 有 ERROR 行。
- 服务侧（`ts/packages/ui/src/`）：
  - `jobroutes.ts`：四张作业表六项（`JOB_KINDS`/`JOB_ARGV`/`JOB_TIMEOUTS`/`JOB_ALLOW`）、作业对象是 `jobView` 的八键、创建回 201 与查询/取消沿用 `/api/v1/jobs`。
  - `secretentry.ts` 是「另建一批路由 + 自带 run 函数 + 自己 settle 作业 + 自己投影」的先例：它不并进四张表，只把 `jobs.ts` 的 kind 放宽成 `JobKind | "secret-entry"`。
  - `jobs.ts`：`JobRecord.kind` 与 `JobTable.create` 的 kind 参数已放宽成 `JobKind | "secret-entry"`（T021 门禁要求这种写法至少两处）。
  - `server.ts`：`extraRoutes` 与 `kernelAnsweredRoutes` 两批都并进 `secretEntryRoutes(...)`；`kernelAnsweredRoutes` 是给跑满路由时限的请求放宽连接空闲超时用的。
  - `app.ts`：POST 先过 CSRF 三查再读正文；处理函数拿得到 `input.request` 与 `input.body`。
  - `kernel.ts`：子进程命令行是 `[python, kernel, "--repo", repo, ...argv]`，所以冒烟的 argv 第一项是 `smoke`。
  - `redaction.ts`：白名单是「路径末段 → 校验函数」；命中路径的值不合格就换成 `<redacted>`；没登记的字符串只过 `redactSecrets`；`hubTurnsData` 是「先投影拦下多出的键、再进白名单」的先例。
  - `ts/packages/base/src/secrets.ts`：`SECRET_KEY_RE` 把 `credential_env`、`prompt_tokens`、`cache_read_tokens`、`output_tokens` 这类键名当敏感键（不逐条登记就整片变 `<redacted>`）；`allowEnum` 要求「值相等且类型相同」（int 与 float、bigint 与 number 都不相等），所以 `exit_code` 要 `allowEnum(0n, 1n, 0, 1)` 才同时收 bigint 与 number。
- 前端（`desktop/web/src/`）：
  - `api.ts`：`export type JobKind` 现有五项（末尾加 `smoke`）；`startJob(kind, runtime?)`、`getJob(id)`、`cancelJob(id)` 三个导出被门禁逐字钉着，签名与函数体一个字都不许改；真实模式走 `live/transport.ts` 的 `post` / `postRaw` / `getRaw`。
  - `jobs/jobStore.ts`：`KINDS` 五项（顺序 scan、probe、models、doctor、doctor-record）；`snaps` 与 `subscribers` 两张 `Record<JobKind, …>`；既有五个导出（`ensureJob`/`restartJob`/`cancelJob`/`useJob`/`resetJobStoreForTests`）与 `useBusyRuntime`；轮询是 `setTimeout` 链、每 1000 毫秒一次、卸载即停、已用秒数是 `Math.floor((Date.now() - t0) / 1000)`。
  - `jobs/JobCard.tsx`：三张按 kind 查的表（失败标题、进度条 aria-label、时限）；props 是 title/job/elapsedSeconds/createError/onCancel/children/kind/failedDetail；四种终态的文字逐字（「已用 N 秒」「已取消」「超时（超过 N 秒），已停止」）。
  - `pages/readonly1/roles-ProfilesTable.tsx`：七列（ID、runtime、模型、thinking、凭据变量、被引用、操作），操作列里现有 [编辑] 与 [删除]；profile 行有 provider、model、options.thinking、credential_env。
  - `pages/RolesPage.tsx`：角色与模型页只并行读 roles / profiles / presets / hub，**没有 runtimes**，所以这一页拿不到 runtime 的 adapter（`RolesViewData` 里也没有 adapter 字段）。
  - `mock/jobs.ts` 是作业桩；`readonly2-static.test.ts` 钉着 `src/mock/` 仍恰有 14 份 JSON（本片不新增 JSON）。
- 门禁与既有测试（只读核实）：
  - `tests/test_gate_t017_baseline.py`：四张表各六项、readRoutes 19 条、`jobroutes.ts` 不许出现新 kind。
  - `tests/test_gate_t021_baseline.py`：`export type JobKind` 六项一个不动、不许收 secret-entry；四张表仍六项；`jobs.ts` 里 `JobKind | "secret-entry"` 至少两处。
  - `tests/test_gate_t054/t055/t056/t057_baseline.py`：`api.ts` 的 `export type JobKind = …;` 那一行按「含这几类」核对；`jobStore.ts` 的 KINDS 次序正则与 `snaps`/`subscribers` 两张表各加一项；既有五个导出与 `useBusyRuntime` 的签名照旧；JobCard 三张表逐项。
  - `desktop/web/tests/page-app.test.tsx:91-99`：角色页禁用按钮恰 6 个、运行时页 0、总览 0（夹具模式）。
  - `desktop/web/tests/page-roles.test.tsx`：profile 表七列逐字、[编辑] 可点。
- 工具链与锁文件：`ts/` 是 Bun 工作区（`packageManager: bun@1.4.2`，`ts/bun.lock`，vitest 2.1.8，typescript 6.0.3）；整包跑法 `node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1`；类型检查 `node node_modules/typescript/bin/tsc -p tsconfig.json`；依赖用 `bun install --frozen-lockfile` 装；`ts/vitest.config.ts` 的 include 是 `packages/*/test/**/*.test.ts`。`desktop/web` 是 npm 工程（vitest 2.1.8、typescript 5.6.3；`npm test` = `vitest run`，`npm run build` = `tsc --noEmit && vite build`）；依赖用 `npm ci --no-audit --no-fund` 装。
- 基线检查（合同端只读核对；检查在基线上的结果由内核在执行之前跑过并记录，执行端不必再跑一遍）：本片**不推翻任何一条既有断言**——四张表仍六项、`jobroutes.ts` 与 `readroutes.ts` 一个字不动、`JobKind` 六项不动、`api.ts` 与 `jobStore.ts` 的既有导出签名不动、[冒烟…] 平时是可点的按钮（不是 DisabledAction），所以 `page-app.test.tsx:91` 的「角色页 6 个禁用按钮」与 `readonly2-app.test.tsx` 的同类计数照旧成立。已知失败：无（除本片新增的门禁文件外基线应全绿）。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/jobs.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/src/server.ts
  - desktop/web/src/api.ts
  - desktop/web/src/jobs/jobStore.ts
  - desktop/web/src/jobs/JobCard.tsx
  - desktop/web/src/pages/readonly1/roles-ProfilesTable.tsx
- allowed_new_files:
  - ts/packages/ui/src/smokeroutes.ts
  - ts/packages/ui/test/smoke-routes.test.ts
  - ts/packages/ui/test/smoke-real.test.ts
  - ts/packages/ui/test/fake-smoke-kernel.mjs
  - desktop/web/src/writes/SmokeAction.tsx
  - desktop/web/src/writes/smoke-action.css
  - desktop/web/src/mock/smoke.ts
  - desktop/web/tests/smoke-action.test.tsx
  - desktop/web/tests/smoke-api.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t094_*.py
  - tests/test_gate_t001_baseline.py
  - tests/test_gate_t002_baseline.py
  - tests/test_gate_t003_baseline.py
  - tests/test_gate_t004_baseline.py
  - tests/test_gate_t005_baseline.py
  - tests/test_gate_t006_baseline.py
  - tests/test_gate_t007_baseline.py
  - tests/test_gate_t008_baseline.py
  - tests/test_gate_t009_baseline.py
  - tests/test_gate_t010_baseline.py
  - tests/test_gate_t011_baseline.py
  - tests/test_gate_t012_baseline.py
  - tests/test_gate_t013_baseline.py
  - tests/test_gate_t014_baseline.py
  - tests/test_gate_t015_baseline.py
  - tests/test_gate_t016_baseline.py
  - tests/test_gate_t017_baseline.py
  - tests/test_gate_t018_baseline.py
  - tests/test_gate_t019_baseline.py
  - tests/test_gate_t020_baseline.py
  - tests/test_gate_t021_baseline.py
  - tests/test_gate_t022_baseline.py
  - tests/test_gate_t023_baseline.py
  - tests/test_gate_t024_baseline.py
  - tests/test_gate_t025_baseline.py
  - tests/test_gate_t026_baseline.py
  - tests/test_gate_t027_baseline.py
  - tests/test_gate_t028_baseline.py
  - tests/test_gate_t030_baseline.py
  - tests/test_gate_t031_baseline.py
  - tests/test_gate_t032_baseline.py
  - tests/test_gate_t033_baseline.py
  - tests/test_gate_t034_baseline.py
  - tests/test_gate_t035_baseline.py
  - tests/test_gate_t036_baseline.py
  - tests/test_gate_t037_baseline.py
  - tests/test_gate_t038_baseline.py
  - tests/test_gate_t039_baseline.py
  - tests/test_gate_t040_baseline.py
  - tests/test_gate_t041_baseline.py
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t043_baseline.py
  - tests/test_gate_t044_baseline.py
  - tests/test_gate_t045_baseline.py
  - tests/test_gate_t046_baseline.py
  - tests/test_gate_t047_baseline.py
  - tests/test_gate_t048_baseline.py
  - tests/test_gate_t049_baseline.py
  - tests/test_gate_t050_baseline.py
  - tests/test_gate_t051_baseline.py
  - tests/test_gate_t052_baseline.py
  - tests/test_gate_t053_baseline.py
  - tests/test_gate_t054_baseline.py
  - tests/test_gate_t055_baseline.py
  - tests/test_gate_t056_baseline.py
  - tests/test_gate_t057_baseline.py
  - tests/test_gate_t058_baseline.py
  - tests/test_gate_t059_baseline.py
  - tests/test_gate_t060_baseline.py
  - tests/test_gate_t061_baseline.py
  - tests/test_gate_t062_baseline.py
  - tests/test_gate_t063_baseline.py
  - tests/test_gate_t064_baseline.py
  - tests/test_gate_t065_baseline.py
  - tests/test_gate_t066_baseline.py
  - tests/test_gate_t067_baseline.py
  - tests/test_gate_t068_baseline.py
  - tests/test_gate_t069_baseline.py
  - tests/test_gate_t070_baseline.py
  - tests/test_gate_t071_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t074_baseline.py
  - tests/test_gate_t075_baseline.py
  - tests/test_gate_t076_baseline.py
  - tests/test_gate_t077_baseline.py
  - tests/test_gate_t078_baseline.py
  - tests/test_gate_t079_baseline.py
  - tests/test_gate_t080_baseline.py
  - tests/test_gate_t081_baseline.py
  - tests/test_gate_t082_baseline.py
  - tests/test_gate_t083_baseline.py
  - tests/test_gate_t084_baseline.py
  - tests/test_gate_t085_baseline.py
  - tests/test_gate_t086_baseline.py
  - tests/test_gate_t087_baseline.py
  - tests/test_gate_t088_baseline.py
  - tests/test_gate_t089_baseline.py
  - tests/test_gate_t090_baseline.py
  - tests/test_gate_t091_baseline.py
  - tests/test_gate_t092_baseline.py
  - scripts/**
  - desktop/shell/**
  - docs/**
  - ts/packages/ui/src/jobroutes.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/routes.ts
  - ts/packages/ui/src/app.ts
  - ts/packages/ui/src/kernel.ts
  - ts/packages/ui/src/kernelenvelope.ts
  - ts/packages/ui/src/envelope.ts
  - ts/packages/ui/src/events.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/README.md
  - ts/packages/ui/test/fixtures/**
  - ts/packages/ui/test/support.ts
  - ts/packages/ui/test/harness.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/jobs.test.ts
  - ts/packages/ui/test/jobs-service.test.ts
  - ts/packages/ui/test/secret-entry.test.ts
  - ts/packages/ui/test/secret-entry-real.test.ts
  - ts/package.json
  - ts/bun.lock
  - ts/vitest.config.ts
  - ts/vitest.global-setup.mjs
  - ts/vitest.setup.mjs
  - desktop/web/src/live/**
  - desktop/web/src/components/**
  - desktop/web/src/mock/jobs.ts
  - desktop/web/src/pages/RolesPage.tsx
  - desktop/web/src/pages/readonly1/roles-RolesView.tsx
  - desktop/web/src/pages/readonly1/roles-logic.ts
  - desktop/web/src/pages/readonly1/roles-styles.css
  - desktop/web/src/jobs/job-card.css
  - desktop/web/src/writes/useWriteFlow.ts
  - desktop/web/src/writes/WriteConfirmDialog.tsx
  - desktop/web/tests/page-app.test.tsx
  - desktop/web/tests/page-roles.test.tsx
  - desktop/web/tests/readonly2-app.test.tsx
  - desktop/web/tests/jobs-store.test.ts
  - desktop/web/tests/jobs-api.test.ts
  - desktop/web/tests/live-api.test.ts
  - desktop/web/tests/readonly2-static.test.ts
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - desktop/web/vite.config.ts
  - desktop/web/tsconfig.json
  - desktop/web/README.md
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 一、服务侧：新的一批路由（`ts/packages/ui/src/smokeroutes.ts`，新文件）

- 导出 `smokeRoutes(runner: KernelRunner, table: JobTable, timeouts: Readonly<Record<string, number>> = {}): readonly Route[]`；`server.ts` 把它**同时**并进 `extraRoutes` 与 `kernelAnsweredRoutes`（各一批，位置在 `secretEntryRoutes(...)` 之后）。这两条路由不并进 `readRoutes()`，四张 `JOB_*` 表一个字不动。
- 两条路由（都不标 `public`，都要会话）：
  - `POST /api/v1/smoke/preview`，路由名 `api.smoke.preview`：取预览。
  - `POST /api/v1/smoke/jobs`，路由名 `api.smoke.jobs`：起真跑作业。
- 入参校验（两条路由共用同一个校验函数，顺序固定；任一关不过都**不起子进程、不建作业**）：
  1. 正文不是 JSON 对象（数组、字符串、数字、null）→ 400「请求体必须是 JSON 对象」。
  2. 正文里有 `provider`、`model`、`thinking`、`timeout` 以外的键 → 400「请求体含有未知键」。
  3. 四个键里缺任何一个 → 400「请求体缺少必填键」。
  4. `provider` 不是字符串或不过 `^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$` → 400「provider 不合法」。
  5. `model` 同上 → 400「model 不合法」。
  6. `thinking` 不是七档之一（off、minimal、low、medium、high、xhigh、max）→ 400「thinking 不合法」。
  7. `timeout` 不是 1 到 3600 的整数（布尔、小数、字符串、null、0、负数都不行）→ 400「timeout 不合法」。
  - 提示一律固定，**不回显请求里的值**。
- argv 登记表（导出，名字定死，示例值用 `demo-provider` / `demo-model` / `high` / `300`）：
  - `SMOKE_PREVIEW_ARGV`：`smoke --provider=demo-provider --model=demo-model --thinking=high --timeout=300 --dry-run --json`（七项）。
  - `SMOKE_RUN_ARGV`：`smoke --provider=demo-provider --model=demo-model --thinking=high --timeout=300 --json`（六项，与预览只差 `--dry-run`）。
  - 选项的值一律写成 `--opt=值`；实际 argv 用请求里的值替换示例值。
- 预览路由的行为：
  - 跑 `SMOKE_PREVIEW_ARGV` 的实际形状，时限 30 秒（常量 `SMOKE_PREVIEW_SECONDS = 30`；测试入口可用 `timeouts["smoke.preview"]` 覆盖，CLI 与环境变量碰不到）。
  - 回**七字段信封**（照 `kernelenvelope.ts` 的 `envelopeResponse`）：`ok` 是内核退出码是否为 0；`data` 是投影并白名单后的预览对象（十个键，见第三节）；内核退出非 0 或 stdout 解析不出 JSON 时 `data` 是 null、`ok` 是 false、`messages` 是 stderr 里以 ERROR/WARN 开头的行（逐行过 `redactSecrets`）。
- 真跑路由的行为：
  - 表里已有**未终态**的 smoke 作业时 → 409「已经有一个冒烟在跑」（一个冒烟一次只能有一个）。
  - 执行器收不了 → 503「服务繁忙，请稍后重试」+ `Retry-After: 2`；作业表满 → 503「作业表已满，请稍后重试」+ `Retry-After: 2`。
  - 作业 kind 是 `"smoke"`；argv 是 `SMOKE_RUN_ARGV` 的实际形状（**不带** `--dry-run`）。
  - 作业时限 = `SMOKE_STEP_COUNT × timeout + SMOKE_MARGIN_SECONDS`，其中 `SMOKE_STEP_COUNT = 2`（内核的 smoke 两步）、`SMOKE_MARGIN_SECONDS = 120`（盖住 `pi --version` 的 60 秒与收尾）；测试入口可用 `timeouts["job.smoke"]` 覆盖。
  - 创建成功回 **201**，正文是八键作业对象（`jobView`，与既有六类作业同一形状，不套信封、不套 data）；终态信封的 `data` 是投影并白名单后的 smoke.v1（见第三节）。
  - 冒烟没过（内核退出码 1）时：作业 `state` 是 `failed`、`reason` 是 `exit`，**终态信封的 data 照样是 smoke.v1**（内核行为：stdout 有 smoke.v1）；服务这一侧出错（起不了子进程、超时、取消、关停）照 `secretentry.ts` 的做法落终态并给相应的信封。
  - 查询与取消沿用既有路由：`GET /api/v1/jobs/<id>` 与 `POST /api/v1/jobs/<id>/cancel`（这两条路由不按 kind 过滤，smoke 作业在表里就能查、能取消；取消后终态是 `cancelled`）。
- 服务侧**不做**的事：不设置凭据环境变量（桌面应用的环境里未必有终端里设的那些变量）；真跑因此可能以认证失败结束，界面照原文显示失败原因。

### 二、服务侧：作业 kind 的放宽（`ts/packages/ui/src/jobs.ts`）

- `JobRecord.kind` 与 `JobTable.create` 的 kind 参数都放宽成 `JobKind | "secret-entry" | "smoke"`（两处都要这样写，T021 门禁的 `JobKind | "secret-entry"` 正则仍命中两处）。
- `export type JobKind` 仍是六项，一个字不动。
- 新增一个查表方法：`JobTable.findActive(kind: JobKind | "secret-entry" | "smoke"): JobRecord | null`——返回表里第一个 kind 相同且未终态的作业，没有就 null（服务用它判 409）。
- 作业状态机（queued → running → 四种终态）、容量 100、淘汰规则、`jobView` 的八键：一个字不动。

### 三、服务侧：白名单（`ts/packages/ui/src/redaction.ts`）

- 新增两个导出白名单与两个投影函数（名字定死）：
  - `SMOKE_PREVIEW_ALLOW`：十个路径——`schema_version`（`smoke.v1`）、`dry_run`（true）、`provider`（`allowBindingName`）、`model`（`allowBindingName`）、`thinking`（七档枚举）、`timeout`（非负整数，bigint 与 number 都接）、`steps` 的每个元素（`no_tools` 或 `tools`）、`credential_env` 的每个元素（`allowEnvName`）、`max_seconds`（非负整数或 null）、`notice`（自由文字，照 `allowPreviewText`：本来就不像凭据才放行）。
  - `SMOKE_RESULT_ALLOW`：顶层十六个路径——`schema_version`（`smoke.v1`）、`dry_run`（false）、`provider` 与 `model`（`allowBindingName`）、`thinking`（七档枚举）、`timeout`（非负整数）、`pi_version`（自由文字，`allowPreviewText`）、`ok`（布尔）、`exit_code`（`allowEnum(0n, 1n, 0, 1)`：bigint 与 number 都收）、`wall_seconds`（非负有限数，bigint 与 number 都接）、`cost_usd`（非负有限数或 null）、`prompt_tokens` 与 `cache_read_tokens` 与 `output_tokens`（非负整数或 null）、`workspace`（**只放行 null**：非 null 的路径一律换成 `<redacted>`）、`steps` 的每个元素再逐字段——`name`（`no_tools` 或 `tools`）、`ok`（布尔）、`wall_seconds`（非负有限数）、`exit_code`（整数或 null）、`timed_out`（布尔）、`cost_usd`（非负有限数或 null）、`prompt_tokens` 与 `cache_read_tokens` 与 `output_tokens`（非负整数或 null）。
  - `steps.*.reasons` **不登记**：没登记的自由文字只过 `redactSecrets`，失败原因原文因此保留（登记成 `allowPreviewText` 反而会让整句在像凭据时变 `<redacted>`，丢原文）。
  - 投影函数 `smokePreviewData(parsed)` 与 `smokeResultData(parsed)`：先只留白名单里出现的顶层键（照 `hubTurnsData` 的写法，多出的键先被投影拦下），再交给白名单。
- `credential_env`、`prompt_tokens`、`cache_read_tokens`、`output_tokens` 这几个键名像凭据（`SECRET_KEY_RE` 命中），必须逐条登记才不会被遮成 `<redacted>`。
- 既有白名单（`CONFIG_ALLOW`、`HUB_ROLES_ALLOW`、`HUB_TURNS_ALLOW` 等）与既有投影函数：一个字不动。

### 四、前端：数据层（`desktop/web/src/api.ts`）

- `export type JobKind` 末尾加 `'smoke'`（五项变六项，既有五项一个字不动；门禁按「含这几类」核对，照旧通过）。
- 新增类型 `SmokeParams`（四个字段 `provider: string`、`model: string`、`thinking: string`、`timeout: number`）与 `SmokePreview`（预览的十个字段，值的类型照服务交回的形状）。
- 新增两个导出（既有 `startJob` / `getJob` / `cancelJob` 的签名与函数体一个字不改）：
  - `previewSmoke(params: SmokeParams): Promise<HttpReply<SmokePreview>>`：真实模式 `POST /api/v1/smoke/preview`，正文恰四个键，等回应时限 30 秒；桩模式转 `src/mock/smoke.ts`。
  - `startSmokeJob(params: SmokeParams): Promise<HttpReply<JobView>>`：真实模式 `POST /api/v1/smoke/jobs`，正文恰四个键，等回应时限 15 秒；桩模式转 `src/mock/smoke.ts`。
- 桩（`desktop/web/src/mock/smoke.ts`，新文件）：`mockPreviewSmoke` 与 `mockStartSmokeJob`，形状照 `src/mock/jobs.ts` 的既有桩（预览给一份完整的十字段夹具；作业给一个八键作业对象，第一次查询 succeeded）。不新增 JSON 夹具文件。

### 五、前端：作业状态（`desktop/web/src/jobs/jobStore.ts`）

- `KINDS` 末尾加 `'smoke'`（次序 scan、probe、models、doctor、doctor-record、smoke；T055/T056/T057 的次序正则后面允许再接别的类，照旧命中）。
- `snaps` 与 `subscribers` 两张 `Record<JobKind, …>` 各加 `'smoke'` 一项（`resetJobStoreForTests` 照 `KINDS` 复位，冒烟的槽也要被复位）。
- 新增两个导出（既有五个导出与 `useBusyRuntime` 的签名一个字不改；它们不用于 `'smoke'`）：
  - `startSmokeJob(params: SmokeParams): Promise<JobView | null>`：调 `api.ts` 的 `startSmokeJob`；201 且正文是合法作业对象才算建成（落进 `'smoke'` 槽、`t0` 是回应到达的时刻），否则落 `createError`。
  - `useSmokeJob(): { job: JobView | null; elapsedSeconds: number; createError: Envelope<unknown> | null; creating: boolean; cancel: () => void }`：订阅 `'smoke'` 槽，轮询、已用秒数公式、取消与既有各类完全一致。
- 轮询（`setTimeout` 链、1000 毫秒、卸载即停、没有作业时不排计时器）、已用秒数公式、`useSyncExternalStore`：照旧。

### 六、前端：作业卡（`desktop/web/src/jobs/JobCard.tsx`）

- 三张按 kind 查的表各加一项 `'smoke'`：失败标题「冒烟失败」、进度条 aria-label「冒烟进行中」；**时限表不加 `'smoke'`**（冒烟的时限是动态的）。既有五项一个字不动。
- 新增可选属性 `timeoutSeconds?: number`：给了就用它显示 timed_out 的那句「超时（超过 N 秒），已停止」；不给就照旧按表查（既有五类的行为一个字不变）。
- 其余 props 与四种终态的文字：一个字不动。

### 七、前端：入口与对话框（`desktop/web/src/writes/SmokeAction.tsx` 新文件、`desktop/web/src/writes/smoke-action.css` 新文件、`desktop/web/src/pages/readonly1/roles-ProfilesTable.tsx` 改）

- 入口位置：角色与模型页的 profile 表，**操作列**里（有 provider 与 model 的那一行）。列头七列一个字不改。
- 入口按钮：可见文字逐字「冒烟…」，`variant="ghost"`、`size="sm"`（照同一个操作列里的 [删除] 的写法）。
- 哪些行有入口：**provider 与 model 都有值、且值不是 `<redacted>`** 的行；provider/model 缺一个、或是 `<redacted>` 的行不加这个按钮（那一列显示的还是今天的 `—`）。
- 入口按钮**平时始终可点**（不是 DisabledAction）：这样 `page-app.test.tsx:91` 的「角色页禁用按钮恰 6 个」照旧成立。
- 对话框（用 `desktop/web/src/components` 的 `Dialog`；只用这一个对话框，不嵌套；按阶段换内容）：
  1. **取预览**：点入口后立刻调 `previewSmoke({ provider, model, thinking: profile 的 thinking 缺省时用 `high`, timeout: 300 })`；这一阶段显示「正在取预览…」。预览失败就把错误原文显示出来，不进确认框。
  2. **确认框**：逐字写出这几行——
     - 「提供方：<provider>」
     - 「模型：<model>」
     - 「思考档位：<thinking>」
     - 「每步时限：<timeout> 秒」
     - 内核给的 `notice` 原文一行（预览里的那句「会联网、会花钱，最长 N 秒」）
     - 时限可以改（一个数字输入）；改了就重新取预览（再取一次预览、确认框里的字段跟着更新）。
     - 时限为空、或小于 1 时：[确认] 禁用，并在下面显示「请给一个时限」。
     - 两个按钮：「确认」与「取消」。
  3. **作业阶段**：确认后调 `startSmokeJob`，用 `JobCard`（`kind="smoke"`、`timeoutSeconds` 给作业时限）显示进度条、已用秒数与 [取消]。
  4. **结果**：作业终态后逐步显示——每一步一行，依次是步骤名（「通过」或「没过」）、失败原因原文（`reasons` 逐条照原文，不翻译不截断）、用时（「用时 N 秒」）、花费（「花费 X 美元」；内核没回报就写「未回报」）；再给一行合计（「合计」）；`workspace` 不是 null 时给一行「临时目录已保留」。
     - 结果一律从 `job.envelope?.data` 读：**作业 failed 时也有 data**（冒烟没过是内核退出码 1，不是服务出错），所以失败时同样逐步显示。
     - 作业 failed 且 data 读不出来时，照 JobCard 的既有办法显示内核报错原文（`messages`，没有就「内核报错」）。
- 每次点 [冒烟…] 都重新取预览、重新确认；没有「记住确认」；对话框关掉再打开重来。
- 同一时刻只有一个冒烟作业：冒烟进行中时，**别的** profile 行显示 DisabledAction「正在冒烟 <provider>/<model>」，本行显示 [取消]。服务端同时用 409 兜底（界面把 409 的提示原文显示出来）。
- 界面规则照 AGENTS.md「涉及 UI」两条：不加多余的次级标签与说明；精简文字时保留代码层的无障碍名称。样式表只由 `SmokeAction.tsx` 引 `smoke-action.css`（照 `runtime-scan.css` 的写法），只用设计令牌，不写死颜色。

### 八、测试（本片新增四个文件）

- `ts/packages/ui/test/smoke-routes.test.ts`（新文件，照 `ts/packages/ui/test/secret-entry.test.ts` 的自建 app + 内核替身写法；替身内核是 `ts/packages/ui/test/fake-smoke-kernel.mjs`，新文件，放 `test/` 下不放 `test/fixtures/` 下）：
  1. 预览与真跑的 argv 逐字对照 `SMOKE_PREVIEW_ARGV` 与 `SMOKE_RUN_ARGV`（真跑的那条断言里 `--dry-run` 不出现）。
  2. 七类 400：正文不是对象、未知键、缺键、provider 不合法、model 不合法、thinking 不合法、timeout 是 0 / 负数 / 小数 / 字符串 / 布尔；每一种都不起子进程（替身报告里没有运行记录）。
  3. 预览的 `data` 键集合与键序逐字（十个键）；`credential_env` 的变量名在；`notice` 原文在；内核多给的键不在 `data` 里。
  4. 真跑：201 且正文是八键作业对象；查询作业拿到终态信封，`data` 是 smoke.v1 的十六个顶层键；内核退出码 1 时作业 failed 但 `data` 照样在。
  5. 白名单：`workspace` 非 null 时是 `<redacted>`；`prompt_tokens` 等三个键在（值是 bigint 也要放行）；`exit_code` 是 0/1 时在、其它值不在；`reasons` 的原文保留。
  6. 第二个 smoke 作业 → 409；取消 → `cancelled`；服务侧时限到 → `timed_out`。
- `ts/packages/ui/test/smoke-real.test.ts`（新文件，**只跑 `--dry-run`**，不起 pi、不调模型、不花钱）：断言预览的 `steps` 恰两项（`no_tools`、`tools`）、`max_seconds` 等于 2×timeout、`notice` 含「会联网、会花钱」。本机缺 pi 导致内核报错时，按仓库既有 real 用例的写法跳过（照 `ts/packages/ui/test/secret-entry-real.test.ts` 的跳过条件，不许自造新的跳过机制）。
- `desktop/web/tests/smoke-api.test.ts`（新文件）：`api.ts` 的 `previewSmoke` 与 `startSmokeJob` 的真实分支（假 LiveClient）断言路径、正文恰四个键、时限；桩分支断言返回夹具；`jobStore` 的冒烟槽：建成、轮询、取消、`resetJobStoreForTests` 复位。
- `desktop/web/tests/smoke-action.test.tsx`（新文件）：[冒烟…] 出现在有 provider 与 model 的行、缺 provider 或 model 的行没有；点它先取预览；确认框那五行逐字；时限改小后重新取预览；时限为空或 0 时 [确认] 禁用且显示「请给一个时限」；确认后起作业并显示进度与 [取消]；确认框阶段与作业阶段各能取消一次；结束后逐步显示通过与否、失败原因原文、用时、花费与「未回报」，以及「临时目录已保留」；冒烟进行中别的行显示「正在冒烟 <provider>/<model>」。
- 四个测试文件都不用 skip / only / todo；测试测真实实现，不把业务逻辑抄一份进测试。

### 九、边界输入、错误与重试、并发与取消

- 边界输入：正文不是对象、未知键、缺键、provider/model 不合法、thinking 不合法、timeout 是 0 / 负数 / 小数 / 字符串 / 布尔；profile 的 provider 或 model 缺失或是 `<redacted>`；界面时限为空或 0；内核退出码 1；内核找不到 pi（stdout 空、stderr 有 ERROR）；`workspace` 非 null。
- 错误与重试：界面不自动重试；预览失败照原文显示，不进确认框；真跑失败照原文显示（`messages` 或逐步的失败原因）。界面不自动重发真跑请求。
- 并发、取消与状态变化：同一时刻只有一个冒烟作业（服务端 409 + 界面上的 DisabledAction）；取消走既有 `POST /api/v1/jobs/<id>/cancel`，终态 `cancelled`；对话框关掉不取消已经在跑的作业（作业比对话框活得久，关掉对话框后作业照跑、照查）。
- 风险（写进报告，不改时限）：真跑会联网、会花钱；本片的防线是「先预览（不花钱）、每次单独确认、服务端一次只收一个冒烟、作业时限 = 2×timeout + 120 秒」。

### 十、兼容性（旧断言因本片需求必须改的：没有）

- 本片**不推翻任何一条既有断言**，也**不需要改任何既有门禁文件或包内测试**：四张 `JOB_*` 表仍六项、`jobroutes.ts` 与 `readroutes.ts` 一个字不动、`export type JobKind` 六项不动、`api.ts` 与 `jobStore.ts` 的既有导出签名不动、[冒烟…] 平时是可点的按钮（不是 DisabledAction），所以 `desktop/web/tests/page-app.test.tsx:91` 的「角色页 6 个禁用按钮」、`readonly2-app.test.tsx` 的同类计数、`page-roles.test.tsx` 的七列与 [编辑] 照旧成立。
- 因此交差**不给 gate_compat**（不推旧门禁一代）。

## Steps
1. 读 Repository facts 里的文件，确认签名与基线一致；不一致就停下并报告。
2. 新增 `ts/packages/ui/src/smokeroutes.ts`：两条路由、共用的四键校验、两个 argv 登记表、时限常量、409 与两个 503、预览与真跑的落终态、投影后过白名单。
3. 改 `ts/packages/ui/src/jobs.ts`：`JobRecord.kind` 与 `JobTable.create` 的 kind 参数放宽成 `JobKind | "secret-entry" | "smoke"`；新增 `findActive`；其余一个字不动。
4. 改 `ts/packages/ui/src/redaction.ts`：加 `SMOKE_PREVIEW_ALLOW`、`SMOKE_RESULT_ALLOW` 与两个投影函数；既有白名单一个字不动。
5. 改 `ts/packages/ui/src/server.ts`：把 `smokeRoutes(runner, jobs, timeouts)` 同时并进 `extraRoutes` 与 `kernelAnsweredRoutes`；其余一个字不动。
6. 新增 `ts/packages/ui/test/fake-smoke-kernel.mjs` 与 `ts/packages/ui/test/smoke-routes.test.ts`（覆盖第八节 1–6 条）、`ts/packages/ui/test/smoke-real.test.ts`（只跑 dry-run）。
7. 改 `desktop/web/src/api.ts`：`JobKind` 加 `'smoke'`，加 `SmokeParams`、`SmokePreview` 与 `previewSmoke`、`startSmokeJob`；既有三个作业函数一个字不动。
8. 新增 `desktop/web/src/mock/smoke.ts`；改 `desktop/web/src/jobs/jobStore.ts`（KINDS、snaps、subscribers、`startSmokeJob`、`useSmokeJob`；既有导出不动）；改 `desktop/web/src/jobs/JobCard.tsx`（三张表加 smoke、加可选 `timeoutSeconds`；其余不动）。
9. 新增 `desktop/web/src/writes/SmokeAction.tsx` 与 `desktop/web/src/writes/smoke-action.css`；改 `desktop/web/src/pages/readonly1/roles-ProfilesTable.tsx`（操作列加 [冒烟…]，列头与其余按钮不动）。
10. 新增 `desktop/web/tests/smoke-api.test.ts` 与 `desktop/web/tests/smoke-action.test.tsx`（覆盖第八节后两条）。
11. 跑 Setup 与 Validation commands 里的每一条，把命令与结果写进执行报告；遇到合同未定义的行为就停下并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。不要把输出写到固定路径，不要自己做变异检查（故意改坏实现）。

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：3600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`node node_modules/typescript/bin/tsc -p tsconfig.json` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^$`
- V03（必要）：`npm test` · cwd：desktop/web · 超时：1200s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V04（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t094_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py -q` · cwd：仓库根 · 超时：5460s · 期望退出码：0 · 输出须匹配：`\d+ passed`

（V01 的 `--maxWorkers=4 --minWorkers=1` 必须一起给：vitest 2.1.8 只给 `--maxWorkers` 会报 `RangeError`；默认按核数开 worker，每个再起 Python/Node/Bun 子进程，本机 16 核、提交上限 20 GB 跑不下。限并发只走在命令行上，**不改 `ts/vitest.config.ts`**。）

## Definition of done
- D01：服务另建一批路由（不进 `readRoutes()`、不进四张表）：`POST /api/v1/smoke/preview` 跑 `smoke --provider=… --model=… --thinking=… --timeout=… --dry-run --json` 并回七字段信封，`POST /api/v1/smoke/jobs` 跑同一条去掉 `--dry-run` 并起 kind 为 `smoke` 的作业（回 201 与八键作业对象）；两个 argv 登记表导出；证据：V01、G01；目的：预览不花钱、真跑才花钱，两条路的命令行逐字可查。
- D02：入参只认 provider、model、thinking、timeout 四个键，取值照内核（provider/model 过名字正则、thinking 七档、timeout 是 1–3600 的整数）；七类错误都回 400 且不起子进程、不建作业，提示固定不回显请求里的值；证据：V01、G01；目的：请求的形状有唯一解，服务与界面不一致时早失败、不花钱。
- D03：作业时限 = 2×timeout + 120 秒；同一时刻只收一个冒烟（第二个回 409）；取消沿用既有作业取消路由；证据：V01、G01；目的：花钱的那条路一次只开一条，超时与取消都有终点。
- D04：预览与结果逐字段登记白名单（`SMOKE_PREVIEW_ALLOW` 十条、`SMOKE_RESULT_ALLOW` 顶层十六条 + 每步字段），多出的键先被投影拦下；`workspace` 只放行 null（非 null 变 `<redacted>`）；`credential_env` 与三项 token 逐条登记；`reasons` 不登记、原文保留；证据：V01、G01；目的：界面拿得到每一步的结论与原因，拿不到用户目录与任何凭据。
- D05：界面在角色与模型页 profile 行的操作列给出 [冒烟…]（provider 与 model 都有值且不是 `<redacted>` 的行才有，平时可点）；点它先取预览，确认框逐字写清提供方、模型、思考档位、每步时限与内核的 notice；时限为空或 0 时 [确认] 禁用并显示「请给一个时限」；证据：V03、V04、G01；目的：花钱之前那一屏必须看得懂、必须由人点头。
- D06：确认后才起作业；跑的过程中显示进度、已用秒数并可取消；结束后逐步显示通过与否、失败原因原文、用时与花费，没回报写「未回报」，再给合计；`workspace` 非 null 写「临时目录已保留」；作业 failed（冒烟没过）时同样逐步显示；证据：V03、V04、G01；目的：结果说得清这一次冒烟到底过没过、为什么、花了多少。
- D07：每次单独确认（不记状态、不做「始终允许」）；同一时刻只有一个冒烟作业（界面上的 DisabledAction + 服务端 409）；证据：V03、V04、G01；目的：冒烟是用户一次次点头的事，不是常开开关。
- D08：既有过渡断言一条不推翻（四张 `JOB_*` 表仍六项、`jobroutes.ts` 与 `readroutes.ts` 一个字不动、`export type JobKind` 六项不动、`api.ts` 与 `jobStore.ts` 的既有导出签名不动、`page-app.test.tsx:91` 的「角色页 6 个禁用按钮」与 `readonly2-app.test.tsx` 的同类计数、`page-roles.test.tsx` 的七列）；证据：R01、review；目的：旧的门禁与旧的行为一个字都不许被顺手改掉。
- D09：所有修改都在允许集合内（改 7 个文件、新增 9 个文件），没有碰 forbidden_paths；依赖清单与锁文件不变；证据：scope、review。
- D10：没有删除、跳过或弱化既有测试；新增的四个测试文件都有实打实的用例，不用 skip/only/todo；真内核用例只跑 `--dry-run`（不起 pi、不花钱）；证据：V01、V03、review。
- D11：站主真窗口冒烟（仓库外，任务书要求）：在主仓库的克隆上到角色与模型页，点 [冒烟…]，看确认框的字段与「会联网、会花钱」那句，然后点取消，不真跑；证据：review（执行报告里的冒烟记录）。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `jobroutes.ts` 不再是四张表六项、`jobs.ts` 的 kind 放宽写法变了、`redaction.ts` 没有 `hubTurnsData`、内核的 smoke 子命令名或字段变了、`api.ts` 没有 `JobKind` / `startJob`、`jobStore.ts` 没有既有五个导出、`components` 里没有 `Dialog`）。
- 必须修改允许范围之外的文件才能继续（尤其是要动 `scripts/**`、`ts/packages/ui/src/` 的其它源文件、既有包内测试、两份 README、或任何门禁文件）。
- 门禁端交付的本片门禁文件（`tests/test_gate_t094_baseline.py`）与本合同的「写法钉死」（两个 argv 登记表的名字、两个白名单的名字、七个思考档位、[冒烟…]、确认框五行、「请给一个时限」「未回报」「临时目录已保留」「正在冒烟 <provider>/<model>」）出现实质冲突：停下并报告，不要私自换一种写法绕过。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如要在本片显示凭据的值、要做「记住确认」的设置、要在界面里设置凭据环境变量、要把冒烟真跑接到定时任务上）。
- 达到单轮时限。

## Budget
- max_attempts_total: 3（按 task-id `t094-desktop-smoke-job` 汇总，包括返工版本；已用掉 0 次）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 7200（累计上限；已用掉 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：调查 12 分钟、实现与补测 25 分钟、必要检查 15 分钟、最终报告 5 分钟；总计 57 分钟（单轮时限 2400 秒）

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不在测试里真的调用模型、不花钱：真内核用例只许跑 `--dry-run`，真跑一律用替身。
