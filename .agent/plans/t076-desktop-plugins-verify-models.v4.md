# TASK: t076-desktop-plugins-verify-models

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: 1d9cf766f4c716cf747748473128b5aa083a88d1
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
插件页的 [核对全部]（页首）与 [重新核对]（抽屉底栏）从禁用变成可用：点一下经本机服务跑内核的 `plugins verify --json`，把核对结果显示在列表与抽屉里，并刷新插件列表。新建或编辑 profile 时，所选运行时的适配器是 pi 的，可以点 [列出模型] 起一次 `models` 作业，从列出的模型里选；仍然可以手填。

## Non-goals
- 不改内核（scripts/、ts/packages/config、base）、不加依赖、不改根 README.md。
- 不改 quizs 那一支：Quizs 运行时仍走档案下拉（`ProfileForm.tsx` 的 `hasArchive` 分支），提示照旧。
- 不做写操作、不加确认框：核对与列模型都只读。
- 不新增页面（`desktop/web/src/pages` 顶层仍是 10 个页面文件）、不新增 Tab、不动 `PageFrame.tsx`、`App.tsx`、`tab-Events.tsx`、`AttemptDetailView.tsx`、`tab-Checks.tsx`。
- 不动 `desktop/web/src/api.ts` 的既有导出与文件头第 1 行（「第 9 节有示例的 14 个读函数」，t072 钉着），只在该文件末尾追加。
- 不动 `desktop/web/tests/live-api.test.ts`（t048 字节冻结、t043 钉行数），新读函数的用例放新文件。
- 不给模型列表做自动列、缓存、取消、搜索；不给核对结果做自动轮询。
- 不动 `desktop/web/src/pages/readonly1/**`（T073 的信件抽屉与七端与信箱视图）、`desktop/web/src/shell/PageFrame.tsx`。
- 不给插件列表加第九列（t010 钉八列）。
- 不把 ts 工作区的全量 `bun run test` 当本片的检查（门禁机上基线就红，见「Repository facts」）；本片 ts 侧的检查是定点 vitest 命令。

## Repository facts
以下行号与片段都是本基线（54279de5，含门禁文件 `tests/test_gate_t076_baseline.py`）上核过的。

- 服务读路由（`ts/packages/ui/src/readroutes.ts`）：
  - 现在是 **24 条**读路由，本片之后是 **25 条**。三处条数注释：`:1` 「// 24 条只读数据路由」、`:453` 「建 24 条读路由」、`:667` 「24 条读路由的登记表」。
  - `READ_ROUTE_ARGV` 的最后一条是 `api.hub.letters.get`（`:121`）；`readRoutes()` 的最后一项是 `api.hub.letters.get`（`:657`-`:663`）；`READ_ROUTE_SPECS` 的最后一条是 `api.hub.letters.get`（`:695`，path `/api/v1/hub/letters/T072`，`DEFAULT_TIMEOUT`）。
  -插件 id 的正则是 `const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{0,63}$/u;`（`:57`）；`api.plugins.show` 的路由项在 `:597`-`:605`，`:602` 用 `PLUGIN_ID_RE` 校验，失败回 `badParam("插件 ID 不合法")`。
  - 可选查询参数的既有写法（`api.attempts.list`，`:487`-`:495`）：`const task = new URL(input.request.url).searchParams.get("task");`，不合格回 `badParam`，argv 用条件展开拼装，时限走 `at("api.attempts.list", DEFAULT_TIMEOUT)`。
  - `readRoutes()` 里既有插件两条路由都**不登记白名单**（`jsonRoute(..., undefined)`）；本片的新路由登记 `PLUGINS_VERIFY_ALLOW`。
  - **时限数组的真值**（本片之后末五位）：`ts/packages/ui/test/kernel-runner.test.ts:100` 的数组 24 项，末四位是 60、150、30、30；`readroutes.ts:692`-`:696` 的 READ_ROUTE_SPECS 末四条是 quizs.providers(60)、quizs.live(150)、hub.status(30)、hub.letters(30)。本片末尾追加 plugins verify(30) 之后，**末五位是 60（providers）、150（quizs live）、30（hub status）、30（hub letters）、30（plugins verify）**。
- 脱敏白名单（`ts/packages/ui/src/redaction.ts`）：文件末尾是 `HUB_LETTERS_ALLOW`（`:382`-`:394`，11 条路径）；已有 `allowEnum`、`allowPreviewText`（自由文字：字符串且 `redactSecrets(value) === value`，`:89`-`:91`）、`allowPreviewName`、`allowNullablePreviewText`、`tokenShaped`、`allowId`（都在 `:5` 的 import 里）；没有插件相关的白名单或校验函数。**房规：校验函数一律写 `export function`**（`:20` `allowNullableId`、`:82` `allowPreviewName`、`:89` `allowPreviewText`、`:215` `allowHubTaskId` 都是这样）。
- 信封口径（`ts/packages/ui/src/kernelenvelope.ts`）：退出非 0 且 stdout 是合法 JSON 时，HTTP 200、`ok=false`、`exit_code=1`、`data` 照给；stdout 不是 JSON 时 `data=null`、`messages` 里有 ERROR 行。本片不改 `completedResponse`。
- 前端数据层（`desktop/web/src/api.ts`）：文件头第 1 行写「第 9 节有示例的 14 个读函数」，**不动**；桩模式走 `read(command, produce)`（`:612`-`:617`，`?mock=loading` 一直挂起、`?mock=error` 给错误信封、`?mock=empty` 由 produce 给空样例）；真实模式是 `client.get<T>(path, query, timeoutSeconds)`。
- 传输层（`desktop/web/src/live/transport.ts:73`-`:82`）：`buildUrl` 跳过值为 `undefined` 的查询键，所以「不传 id 时 URL 不带查询串」是既有事实。
- 页面框架（`desktop/web/src/shell/PageFrame.tsx`）：`actions` 既可以是 ReactNode，也可以是 `(reload: () => Promise<void>) => ReactNode`（`:31`，T024 起的用法）——页面的 [核对全部] 按钮可以在 `actions` 里拿到 `reload` 传给核对。
- 插件页：
  - `desktop/web/src/pages/PluginsPage.tsx`：`load={getPlugins}`（`:18`）、`isEmpty={isPluginsEmpty}`（`:19`，模块级 const，`:9`-`:10`）、`actions` 里是 `DisabledAction label="核对全部"`（`:22`）、视图收到 `data/getPlugin/reload`（`:25`）。
  - `desktop/web/src/pages/readonly2/plugins-PluginsView.tsx`：`COLUMNS` 恰八列（`:26`-`:35`）；抽屉 `footer` 是 `DisabledAction label="重新核对"`（`:200`）；抽屉内容是 `<PluginDrawer row={openRow} load={getPlugin} />`（`:202`）。
  - `desktop/web/src/pages/readonly2/plugins-PluginDrawer.tsx`：props 是 `{ row, load }`（`:26`）；`cleanup1-merge.test.tsx` 直接渲染 `<PluginDrawer row load />`，本片新增的 props 必须可选。
  - `desktop/web/src/pages/readonly2/plugins-logic.ts`：纯函数集中在这一文件（`enabledView`、`lockView`、`statusTone`、`pluginAction`、`drawerWarning`、`joinList`）；本片的核对结果纯函数也放这里。
- 模型字段（`desktop/web/src/writes/ProfileForm.tsx`）：`MODEL_HELP = '手填的模型没有核实'`（`:26`）、`MODEL_ERROR`（`:25`）定义在本文件（t046 钉住文案与位置）；非 Quizs 分支渲染 `TextField label="模型"` + `help={MODEL_HELP}`（`:337`-`:345`）；Quizs 分支渲染 `Select label="模型"`（`:326`-`:334`）；字段次序是 ID → runtime → 模型 → thinking → 凭据变量；`buildArgs`、预览、门控在 `:262`-`:300`。
- 作业模块（`desktop/web/src/jobs/jobStore.ts`）：`ensureJob(kind, runtime)`（`:96`-`:104`）——槽里是本 runtime 的作业直接返回；槽里是别的 runtime 的**未终态**作业返回 null 且不新建；槽里是别的 runtime 的**终态**作业则新建。`restartJob(kind, runtime)`（`:106`-`:112`）——只在槽里作业已终态且 runtime 相同时才新建。轮询每秒一次（`:161`-`:168`），首次查询在 0 毫秒（`:180`-`:186`）。
- 模型列表解析（`desktop/web/src/writes/RuntimeModels.tsx`）：`modelsData(job)` 在 `:29`-`:46`，**没有导出**；`REDACTED = '<redacted>'`（`:16`）；`modelsData` 的判据是 `data.runtime` 是字符串且 `data.models` 是数组；行形状是 `{ provider, model, allowed }`；同页的「模型」入口在 `:122`-`:136`，忙于别的 runtime 时用 `DisabledAction label="模型" reason={'正在列 ' + busy + ' 的模型'}`。
- 门禁与旧断言（行号是本基线的，其余一个字不动）：
  - `tests/test_gate_t010_baseline.py`：`ALLOWED_BUTTONS` 在 `:2946`-`:2947`；plugins 探针 it 标题 `:2272`（末段「[核对全部] 禁用」）、`:2286`（`expect(btn.disabled).toBe(true)`）、`:2522`（it 标题「footer：[重新核对] 禁用（secondary、md）」）、`:2526`（disabled true）、过渡用例 it 标题 `:3185`、插件段 `:3196`-`:3205`、可用按钮白名单用例 `:3216`、探针说明 `:3604`-`:3609`。
  - `tests/test_gate_t022_baseline.py`：`:321`（`assert "DisabledAction" in text`）、`:815`-`:823`（offline 用例）、`:1321`-`:1323`（探针说明）。
  - `tests/test_gate_t042_baseline.py`：`:405`-`:408`（readroutes.ts 的条数正则 `len(re.findall(r"24\s*条", text)) < 3` 与消息）、`:539`-`:549`（时限数组与末四位：`:539` `if len(values) < 23:`、`:540` 消息「时限数组不应少于 23 个值（末尾补 60、150、30）」、`:541` `if len(values) >= 4:`、`:542`-`:549` 四段 `values[-4]`=60 providers / `values[-3]`=150 live / `values[-2]`=30 hub status / `values[-1]`=30 hub letters）、`:598`-`:634`（README 一节，钉的是「23 条只读数据路由」等历史说法）。
  - `tests/test_gate_t072_baseline.py`：`:281`-`:284`（`text.count("24 条") < 3`）、`:584`-`:588`（ui README 的「23 条读路由」）、`:636`-`:640`（`t042.count("24 条") < 2`）、`:645`-`:655`（S11 的记号：`toBe(24)`、`toHaveLength(24)`、`60, 150, 30, 30]`）。
  - `tests/test_gate_t073_baseline.py`：`:60`-`:63`（readroutes.ts 的三处旧「23 条」说法与两句逐字注释）、`:314`-`:320`、`:637`-`:655`（S11 的记号：t042 的 `r"24\s*条"`、t072 的 `text.count("24 条") < 3` 等）。
  - 包内用例：`ts/packages/ui/test/routes-auth.test.ts:47`（示例路径表末条是 `api.hub.letters.get`）、`:85`（`expect(listed.length).toBe(24)`）、`:1`-`:3` 与 `:20`-`:22`（文件头的「24 条读路由」）；`ts/packages/ui/test/kernel-runner.test.ts:78`（CASES 末条）、`:81`、`:100`（时限数组 24 项）、`:1`；`ts/packages/ui/test/argv-templates.test.ts:73`、`:77`（`toHaveLength(24)`）、`:1`。
  - 前端用例：`desktop/web/tests/readonly2-app.test.tsx` 的 describe 标题「夹具下的写入口（过渡）」在 `:106`，`:107` it 标题、`:115`（`toEqual(['核对全部'])`）、`:122`（`toEqual(['核对全部', '重新核对'])`）；`desktop/web/tests/readonly2-plugins.test.tsx:239`-`:241`（抽屉底栏 disabled true、variant=secondary）、`:302`-`:321`（悬停 400ms 出「第二阶段接入」那条）。
- 文档：`ts/packages/ui/README.md` 的结构表 `src/readroutes.ts` 行写「23 条读路由的表」（`:24`）、`src/redaction.ts` 行（`:23`）、路由表一节（`:54` 起）、「连接空闲超时」那一条（`:119`）。「本片加的 23 条只读数据路由」（`:54`）与「23 条读路由、预览、14 条写路由」（`:119`）被 t042、t072 逐字钉着，本片不动这两句。
- 工具链：`desktop/web/package.json` 的 `test` 是 `vitest run`、`typecheck` 是 `tsc --noEmit`、`build` 是 `tsc --noEmit && vite build`；`ts/package.json` 的 `test` 是 `vitest run`、`typecheck` 是 `tsc -p tsconfig.json`（bun 工作区）。ts 侧跑定点用例的命令写法是 `node node_modules/vitest/vitest.mjs run <用例路径…>`（cwd `ts`），T072（`.agent/plans/t072-desktop-hub-status.v6.md:223`）与 T073 两片都用它配 `Tests\s+[1-9]\d* passed`。
- 基线检查（记录在 `.agent/runs/t076-desktop-plugins-verify-models/baseline/01/checks.json`，base_sha 54279de5…）：V01 `npm test`（desktop/web）绿（36.3s）、V02 `npm run typecheck` 绿、V04 `bun run typecheck`（ts）绿、G01 红（预期，基线应失败）、R01 绿（1314s）；**V03 `bun run test`（ts）基线就红**：退出 1、耗时 1781.8s、输出 `Tests 2 failed | 2171 passed | 2 skipped`，两处失败都是 `packages/contracts/test/harness.ts:59` 的探针起不来（`spawnSync node ETIMEDOUT` / `spawnSync bun.exe ETIMEDOUT`），与本片无关，也没有开关可钉——所以本片的 ts 侧必要检查用定点命令。
- 执行端不必在动手前先跑一遍整套门禁：基线检查由内核在执行之前跑过并记录。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/README.md
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - desktop/web/src/api.ts
  - desktop/web/src/pages/PluginsPage.tsx
  - desktop/web/src/pages/readonly2/plugins-PluginsView.tsx
  - desktop/web/src/pages/readonly2/plugins-PluginDrawer.tsx
  - desktop/web/src/pages/readonly2/plugins-logic.ts
  - desktop/web/src/pages/readonly2/plugins-styles.css
  - desktop/web/src/writes/ProfileForm.tsx
  - desktop/web/src/writes/RuntimeModels.tsx
  - desktop/web/tests/readonly2-app.test.tsx
  - desktop/web/tests/readonly2-plugins.test.tsx
  - tests/test_gate_t010_baseline.py
  - tests/test_gate_t022_baseline.py
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - docs/themis-tally-3.0-桌面端.md
  - docs/themis-tally-3.0-桌面端-UI设计.md
  - desktop/web/src/mock/plugins-verify.ts
  - desktop/web/src/pages/readonly2/plugins-verify.ts
  - desktop/web/src/writes/ProfileModelField.tsx
  - desktop/web/src/writes/profile-model-field.css
  - desktop/web/tests/api-plugins-verify.test.ts
  - desktop/web/tests/plugins-verify.test.tsx
  - desktop/web/tests/writes-profile-models.test.tsx
  - ts/packages/ui/test/plugins-verify-real.test.ts
  - ts/packages/ui/test/plugins-verify-routes.test.ts
- allowed_new_files:
  - ts/packages/ui/test/plugins-verify-routes.test.ts
  - ts/packages/ui/test/plugins-verify-real.test.ts
  - desktop/web/src/mock/plugins-verify.ts
  - desktop/web/src/pages/readonly2/plugins-verify.ts
  - desktop/web/src/writes/ProfileModelField.tsx
  - desktop/web/src/writes/profile-model-field.css
  - desktop/web/tests/plugins-verify.test.tsx
  - desktop/web/tests/api-plugins-verify.test.ts
  - desktop/web/tests/writes-profile-models.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t076_*.py
  - scripts/**
  - ts/packages/config/**
  - ts/packages/base/**
  - base/**
  - README.md
  - desktop/web/tests/live-api.test.ts
  - desktop/web/src/pages/readonly1/**
  - desktop/web/src/shell/PageFrame.tsx
  - desktop/web/src/pages/tasks/tab-Events.tsx
  - desktop/web/src/writes/profile-form.css
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
- 正常输入：
  - 服务：`GET /api/v1/plugins-verify`（不带 id）→ argv 恰为 `["plugins", "verify", "--json"]`；`GET /api/v1/plugins-verify?id=<合法插件 id>` → argv 恰为 `["plugins", "verify", "<id>", "--json"]`。时限 `DEFAULT_TIMEOUT`（30 秒）。
  - 服务信封口径不变（`completedResponse`）：退出 0 → `ok=true`、`data` 照给；退出 1 且 stdout 是合法 JSON → HTTP 200、`ok=false`、`exit_code=1`、`data` 照给；退出 1 且 stdout 不是 JSON → `data=null`、`messages` 里有 ERROR 行。**前端按 `data` 判有没有核对结果，不看 `ok` 与退出码。**
  - 前端插件页：[核对全部] 跑全部（整份替换结果），[重新核对] 跑当前抽屉那一项（只更新那一项）；成功后调 `reload()` 刷新列表。核对结果有结果（`data` 是对象且 `data.plugins` 是数组）就显示；`data` 为 null 或请求失败算读失败。
  - 接线（本片只此一种）：核对 hook 挂在页面上——`PluginsPage.tsx` 的组件体里 `const verify = usePluginVerify(verifyPlugins);`（页面源码里出现 `usePluginVerify(verifyPlugins)`），页面的 [核对全部] 调 `verify.run(null, reload)`；视图通过新增的**可选** prop `verifyState` 拿 hook 的返回，抽屉底栏的 [重新核对] 调 `verifyState?.run(openRow.id, reload)`；视图被直接渲染（没有 `verifyState`）时按钮仍可点，但不发起请求、不报错。
  - 前端模型：pi 运行时点 [列出模型] → 起 `models` 作业（按 runtime）；作业成功且 `data.runtime` 等于当前 runtime → 选项是每行的 `provider/model`（去重、去掉 provider 或 model 等于 `<redacted>` 的行、去掉不合 `validModel` 的行）；非空 → 下拉（末项「手填…」）；空 → 当没列出（文本框照旧）。
- 边界输入：
  - `id` 不合格（空串、大写、带斜杠、超 64 字符）→ 400 `badParam("插件 ID 不合法")`，**不起内核**（替身计数为 0）。
  - `?id=`（空串）按不合格处理（`PLUGIN_ID_RE` 不匹配）。
  - 前端 `verifyPlugins()` 不传 id 时 URL 不带查询串（`transport.ts` 跳过 `undefined` 的查询键）。
  - 核对结果只在「锁与资源仍等于列表行」时显示：对不上就当没有旧结果，不显示。
  - 模型的 `manual` 状态：选了列表项 → 不显示手填提示；选「手填…」→ 手填提示出现但 **model 的值不清空**；换 runtime → 退回文本框，model 的值保留。
- 错误与重试：
  - 核对读失败（`data` 为 null 或请求失败）：页面级失败显示在插件视图顶部，文字「没能核对：命令（…）返回退出码 N。」；没收到回应写「没有收到服务的回应」；`messages` 放在 `pre` 里；附 [重试] 按钮（重试就是再跑一次同样的核对）。抽屉级失败显示在抽屉里，同样带 [重试]。空态没有列表时，失败写进空态说明，再点 [核对全部] 就是重试。
  - 列模型失败、超时、取消、建不了作业 → 写「没能列出模型」（`messages` 非空时接「：<第一行>」），文本框照旧可手填。
- 并发、取消与状态变化：
  - 同一时间只跑一次核对（`running` 时再点两个入口都不起第二次）。
  - `models` 作业按 kind 只有一个槽（与运行时页的 [模型] 共用）：忙于别的 runtime 时本处用 `DisabledAction label="列出模型" reason="正在列 <id> 的模型"`；先 `ensureJob('models', runtime)`、再按需 `restartJob('models', runtime)`，**次序不能反**（反了会把别人的作业当自己的）。
  - 只认这次记下的作业 id 与这个 runtime 的结果；组件卸载后不写状态。
- 兼容性（下列旧断言是错的，改为对同一输入断言新的结果；行号是本基线的，其余一个字不动）：
  1. `tests/test_gate_t010_baseline.py`
     - `:2946`-`:2947` 的 `ALLOWED_BUTTONS` 加两个名字：`'核对全部'`、`'重新核对'`；其余名字照旧。
     - `:2272` 的 it 标题末段「；[核对全部] 禁用」改成「；[核对全部] 可点」。
     - `:2286` 的 `expect(btn.disabled).toBe(true)` 改成 `toBe(false)`；`:2287`-`:2289`（`data-variant=secondary`、`data-size=md`、`ListChecksIcon` 16）照旧。
     - `:2522` 的 it 标题「footer：[重新核对] 禁用（secondary、md）」改成「footer：[重新核对] 可点（secondary、md）」；`:2526` 的 disabled 断言 `true` 改 `false`；`:2527`-`:2528` 照旧。
     - `:3185` 的 it 标题里「插件页 [核对全部]（抽屉开时加 [重新核对]）禁用」改成「插件页 [核对全部]（抽屉开时加 [重新核对]）可用」。
     - `:3196`-`:3205` 的插件段改成：`await mountApp('#/plugins?mock=' + mock);` 之后断言 `disabledWrites().map((b) => textOf(b))` 等于 `[]`；再 `await openByEnter(tbodyRows()[2]);` 之后仍等于 `[]`；插件段里那条「提示是『第二阶段接入』」的断言删掉（按钮不禁用、没有提示包裹）。凭据 2、日志 0、历史 0、其余仍禁用的悬停提示（`:3189`-`:3194`、`:3206`-`:3213`）一个字不动，这条测试不整条删。
     - `:3604`-`:3609` 的探针说明里「[核对全部] 禁用」与「[重新核对] 禁用」改成「可点」，其余照旧。
  2. `tests/test_gate_t022_baseline.py`
     - `:321` 的 `assert "DisabledAction" in text` 改成 `assert "DisabledAction" not in text`，消息改成「插件页不再有 DisabledAction（核对全部、重新核对 已接上）」。
     - `:815` 的 it 标题末段「；「核对全部」照旧禁用带提示」改成「；「核对全部」也可点」；`:820` 的 `expect(check.disabled).toBe(true)` 改成 `toBe(false)`；`:822` 的 `expect(await tipOf(check)).toBe('第二阶段接入')` 删掉（按钮不禁用、没有提示包裹）；`:818`-`:819` 照旧。
     - `:1321`-`:1323` 的探针说明里「[核对全部] 照旧禁用带提示」改成「[核对全部] 可点」。
  3. `tests/test_gate_t042_baseline.py`
     - `:405`-`:408`：`len(re.findall(r"24\s*条", text)) < 3` 改成 `len(re.findall(r"25\s*条", text)) < 3`，消息里的「三处改成 24 条」改成「三处改成 25 条」（readroutes.ts 的三处条数注释改成 25 条）。
     - `:539`-`:540` 照旧不动：`if len(values) < 23:` 与消息「时限数组不应少于 23 个值（末尾补 60、150、30）」原样保留。
     - `:541`-`:549` 整段替换为下面这段（下标与取值的对应来自 `ts/packages/ui/test/kernel-runner.test.ts:100` 与 `ts/packages/ui/src/readroutes.ts:692`-`:696`：本片之后末五位是 60 providers、150 quizs live、30 hub status、30 hub letters、30 plugins verify）：

```python
        if len(values) >= 5:
            if values[-5] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):
                problems.append(f"时限数组的倒数第五个值应是 60（providers），实际 {values[-5]}")
            if values[-4] not in ("150", "QUIZS_LIVE_TIMEOUT"):
                problems.append(f"时限数组的倒数第四个值应是 150（live），实际 {values[-4]}")
            if values[-3] not in ("30", "DEFAULT_TIMEOUT"):
                problems.append(f"时限数组的倒数第三个值应是 30（hub status），实际 {values[-3]}")
            if values[-2] not in ("30", "DEFAULT_TIMEOUT"):
                problems.append(f"时限数组的倒数第二个值应是 30（hub letters），实际 {values[-2]}")
            if values[-1] not in ("30", "DEFAULT_TIMEOUT"):
                problems.append(f"时限数组的最后一个值应是 30（plugins verify），实际 {values[-1]}")
```
     - `:598`-`:634` 的 README 一节照旧不动（它钉的是「23 条只读数据路由」等历史说法，本片的 README 改动不碰那两句）。
  4. `tests/test_gate_t072_baseline.py`
     - `:281`-`:284`：`text.count("24 条") < 3` 与消息里的「24 条」都改成 25（「22 条」那句照旧）。
     - `:584`-`:588` 照旧（ui README 的「23 条读路由」要求保留，README 那两句本片不改）。
     - `:636`-`:640`：`t042.count("24 条") < 2` 改成 `t042.count("25 条") < 2`，消息照旧。
     - `:645`-`:655`（S11）：`"toBe(24)" not in routes_auth` → `"toBe(25)" not in routes_auth`；`"toBe(23)" in routes_auth` → `"toBe(24)" in routes_auth`；`"toHaveLength(24)" not in argv` → `"toHaveLength(25)" not in argv`；`"toHaveLength(23)" in argv` → `"toHaveLength(24)" in argv`；`"60, 150, 30, 30]" not in runner` → `"60, 150, 30, 30, 30]" not in runner`。
  5. `tests/test_gate_t073_baseline.py`
     - `:637`-`:655`（S11）：t042 的记号 `r"24\s*条"` → `r"25\s*条"`；t072 的记号 `text.count("24 条") < 3` → `text.count("25 条") < 3`、`t042.count("24 条") < 2` → `t042.count("25 条") < 2`、`"toBe(24)" not in routes_auth` → `"toBe(25)" not in routes_auth`、`"toHaveLength(24)" not in argv` → `"toHaveLength(25)" not in argv`、`"60, 150, 30, 30]" not in runner` → `"60, 150, 30, 30, 30]" not in runner`、`"toHaveLength(23)" in argv` → `"toHaveLength(24)" in argv`、`"toBe(23)" in routes_auth` → `"toBe(24)" in routes_auth`。被禁的旧记号（`r"23\s*条"` 等）照旧。
     - `:277`-`:320`（S01）不改：它要求 readroutes.ts 里不再有「23 条」的三处旧说法、保留「第 23 条」与「第 24 条」两句逐字注释；本片把三处条数改成 25 之后这两句原文照旧保留，S01 仍绿。
  6. 包内用例（`ts/packages/ui/test/`）
     - `routes-auth.test.ts`：`:47` 之后加一行 `"api.plugins.verify": "/api/v1/plugins-verify",`；`:85` 的 `expect(listed.length).toBe(24)` 改成 `toBe(25)`；文件头 `:1`-`:3` 与 `:20`-`:22` 的「24 条读路由」改成 25。
     - `kernel-runner.test.ts`：`:78` 之后加一行 `{ name: "api.plugins.verify", path: "/api/v1/plugins-verify", argv: READ_ROUTE_ARGV["api.plugins.verify"] ?? [] },`；`:100` 的时限数组末尾补一个 30（24 项 → 25 项，末尾五项是 60、150、30、30、30）；`:81` 的 describe 标题与 `:1` 的文件头「24 条」改成 25。
     - `argv-templates.test.ts`：`:77` 的 `expect(READ_ROUTE_SPECS).toHaveLength(24)` 改成 25；`:73` 的 it 标题与 `:1` 的文件头注释里的「24 条」改成 25。
  7. `desktop/web/tests/readonly2-app.test.tsx`
     - describe 标题「夹具下的写入口（过渡）」（`:106`）保留；`:107` 的 it 标题照改（插件不再是禁用的写入口）；`:115` 的 `toEqual(['核对全部'])` 改成 `toEqual([])`；`:122` 的 `toEqual(['核对全部', '重新核对'])` 改成 `toEqual([])`。
  8. `desktop/web/tests/readonly2-plugins.test.tsx`
     - `:239`-`:241`：抽屉底栏 [重新核对] 的 `expect(footer.disabled).toBe(true)` 改成 `toBe(false)`；`data-variant=secondary` 的断言照旧。
     - `:302`-`:321` 整条改成断言新行为：抽屉底栏的 [重新核对] 是可点的 Button（`disabled` 为 false、没有 `.tt-tooltip-wrap` 包裹、没有 400ms 提示）。
  9. 不推翻、照旧不动的旧断言：`desktop/web/tests/page-app.test.tsx:91`、t006/t009/t024/t046/t050 的模型字段探针、`desktop/web/tests/cleanup1-merge.test.tsx` 对 `PluginDrawer` 的直接渲染（新增 props 可选）、`desktop/web/tests/readonly2-static.test.ts`（8 个 it）、t013/t014 的 `copyText`/`COPY_RESULT_TEXT`。
  10. 公开接口的兼容性：`desktop/web/src/api.ts` 的既有导出一个不改，只在末尾追加 `PluginsVerifyRow`、`PluginsVerifyData`、`verifyPlugins`；`ts/packages/ui/src/readroutes.ts` 的 `READ_ROUTE_ARGV`、`READ_ROUTE_SPECS`、`readRoutes()` 都只在末尾追加，既有条目一个不动；`redaction.ts` 只在末尾追加。

## Steps
1. 读 `Repository facts` 里点名的文件与行号，确认签名与本基线一致；不一致就停下并报告，不要照着旧基线的行号改。
2. 服务路由（`ts/packages/ui/src/readroutes.ts`）：
   - 三处条数注释改成 25（`:1`、`:453`、`:667`）；`:667` 起的登记表说明末尾补一句逐字注释：「本片加的 plugins verify 读路由（第 25 条）：GET /api/v1/plugins-verify?id=<插件 id> → plugins verify [--id] --json，时限 30 秒（DEFAULT_TIMEOUT）。」（「api.hub.roles.get 是第 20 条」「第 23 条」「第 24 条」三句原文照旧保留）。
   - `READ_ROUTE_ARGV` 末尾加两条：`"api.plugins.verify": ["plugins", "verify", "--json"]` 与 `"api.plugins.verify.id": ["plugins", "verify", "example-plugin", "--json"]`。
   - `readRoutes()` 末尾（`api.hub.letters.get` 那一项之后）加一项：name `api.plugins.verify`、method `GET`、pattern `exact("/api/v1/plugins-verify")`、handler 取 `new URL(input.request.url).searchParams.get("id")`；`id !== null` 且不合 `PLUGIN_ID_RE` 时 `return badParam("插件 ID 不合法")`（在起内核之前）；argv 为 `id === null ? ["plugins", "verify", "--json"] : ["plugins", "verify", id, "--json"]`；走 `jsonRoute(state, argv, at("api.plugins.verify", DEFAULT_TIMEOUT), input, PLUGINS_VERIFY_ALLOW)`；不标 `public`。
   - 路径**必须**是 `/api/v1/plugins-verify`：不能是 `/api/v1/plugins/verify`（那条路径会被 `api.plugins.show` 的正则抢走，且 `verify` 本身是合法插件 id）。
   - `READ_ROUTE_SPECS` 末尾加一行：`{ name: "api.plugins.verify", path: "/api/v1/plugins-verify", timeoutSeconds: DEFAULT_TIMEOUT },`。
   - import 里从 `"./redaction.ts"` 引入 `PLUGINS_VERIFY_ALLOW`。不改 `completedResponse`、不改信封口径。
3. 白名单（`ts/packages/ui/src/redaction.ts`）：文件末尾追加模块级正则 `const PLUGIN_ID_RE = /^[a-z][a-z0-9-]{0,63}$/u;`（与 readroutes.ts 里的同一形状）、**`export function allowPluginId(value: PyValue): boolean`**（写成 `export function`，不要写成 `export const … = (…) =>`；三个条件都成立才放行：字符串、合 `PLUGIN_ID_RE`、且 `!tokenShaped(value)`）、导出 `PLUGINS_VERIFY_ALLOW: AllowList`，恰 8 条路径、次序如下：
   - `["ok"]` → `allowEnum(true, false)`
   - `["plugins_root_link"]` → `allowEnum(true, false)`
   - `["plugins", "*", "id"]` → `allowPluginId`
   - `["plugins", "*", "lock"]` → `allowEnum("一致", "漂移", "无效", "本轮不支持")`
   - `["plugins", "*", "resource"]` → `allowEnum("一致", "不一致", null)`
   - `["plugins", "*", "problems", "*"]` → `allowPreviewText`
   - `["not_installed", "*"]` → `allowPreviewText`
   - `["problems", "*"]` → `allowPreviewText`
   注释里写明取值出处（内核 `plugins verify --json` 的输出形状）。既有白名单与两行变异锚点一个不动。
4. 服务用例：新建 `ts/packages/ui/test/plugins-verify-routes.test.ts`（照 `hub-status-routes.test.ts`、`hub-letters-routes.test.ts` 的替身写法：用 fake-kernel 起真服务，断言（a）不带 id 的 argv 恰为 `["plugins", "verify", "--json"]`；（b）带合法 id 的 argv 恰为 `["plugins", "verify", "example-plugin", "--json"]`；（c）`?id=Bad` 与 `?id=`（空串）回 400、信封 messages 含「插件 ID 不合法」、替身一次都没起；（d）不带会话回 401；（e）退出 1 且 stdout 是合法 JSON 时 HTTP 200、`ok=false`、`exit_code=1`、`data.plugins` 是数组且字段完整；（f）退出 1 且 stdout 不是 JSON 时 `data=null`、`messages` 里有 ERROR 行；（g）白名单行为：越界的 lock/resource 值被遮成 `<redacted>`，合法 id 原样，凭据形状的 id 与 problems 被遮，合格值原样）。新建 `ts/packages/ui/test/plugins-verify-real.test.ts`（照 `hub-letters-real.test.ts` 的开关与环境）：起真内核跑 `plugins verify --json`，把服务回的信封 `data` 与命令输出逐字段对照（字段集合：`ok`、`plugins_root_link`、`plugins`（每项 `id`/`lock`/`resource`/`problems`）、`not_installed`、`problems`）；断言 `data.plugins` 是数组、每个元素四个键都在；真内核给出退出 1 时断言 `ok=false`、`exit_code=1`、`data` 仍在（退出 0 时断言 `ok=true`）；**不钉具体的锁/资源取值与路径**（本机 kit 的 plugins 目录状态与脱敏口径会变）。真内核不可用时照既有真内核用例的写法跳过。
5. 数据层：`desktop/web/src/api.ts` 末尾追加 `PluginsVerifyRow`（`id: string; lock: string; resource: string | null; problems: string[];`）、`PluginsVerifyData`（`ok: boolean; plugins_root_link: boolean; plugins: PluginsVerifyRow[]; not_installed: string[]; problems: string[];`）与 `verifyPlugins(id?: string)`：真实模式 `client.get<PluginsVerifyData>('/api/v1/plugins-verify', id === undefined ? undefined : { id }, 30)`；桩模式走 `read(...)`，命令是 `['plugins', 'verify', '--json']` 或 `['plugins', 'verify', id, '--json']`。新建 `desktop/web/src/mock/plugins-verify.ts`（只放 .ts，不新增 JSON）：`PLUGINS_VERIFY_DATA` 三行——两行 lock 与 resource 都是「一致」，一行 `docs-checks` 的 lock 是「漂移」、resource 是「不一致」、problems 一句普通文字（不带像凭据的内容）；`EMPTY_PLUGINS_VERIFY` 是 plugins 为空数组；桩按 id 过滤：id 在表里只给那一行，不在表里给报缺信封（照 `getPlugin` 的 `missingEnvelope` 写法），`?mock=empty` 给空样例。
6. 核对逻辑：新建 `desktop/web/src/pages/readonly2/plugins-verify.ts`，导出类型 `PluginVerifyReader = (id?: string) => Promise<Envelope<PluginsVerifyData>>` 与 **`export function usePluginVerify(read: PluginVerifyReader)`**（写成 `export function`，不要写成 `export const … = (…) =>`）；返回 `{ running, results, failure, failedId, run, clearFailure }`——`results` 是按插件 id 的 `ReadonlyMap`；`failure` 含 `exit_code` 与 `messages`；`run(id: string | null, reload: () => Promise<void>)` 的行为：running 时直接返回；`id` 为 null 是核对全部（结果整份替换）、否则只更新那一项；成功后调 `reload()` 刷新列表；失败写 `failure`（`id` 非 null 时记 `failedId`）；只认未卸载的组件。**判据**：`env.data` 是对象且 `env.data.plugins` 是数组就算有结果（不管 `ok` 与 `exit_code`），否则算读失败（含 reject）。`desktop/web/src/pages/readonly2/plugins-logic.ts` 追加纯函数：`verifyRowMatches(row, result)`（`row.lock === result.lock && row.resource === (result.resource ?? '-')`）、`verifyPassed(result)`（`result.lock === '一致' && result.resource === '一致'`）、`verifyNotPassedWords(result)`（不过的项写成「锁<lock>」「资源<resource 或 未核对>」，多项用「、」连接）。
7. 插件页接线：
   - `desktop/web/src/pages/PluginsPage.tsx`：从 `../api` 引入 `verifyPlugins`（**只有本文件可以引入 api.ts 的值**；`pages/readonly2/**` 的源码对 api.ts 只许 `import type`）；**hook 挂在页面上**：组件体里 `const verify = usePluginVerify(verifyPlugins);`（页面源码里出现 `usePluginVerify(verifyPlugins)`）；`load={getPlugins}`、`isEmpty={isPluginsEmpty}` 仍是模块级标识符，不动；`actions` 改成 `(reload) => <Button …>`（`PageFrame` 的 `actions` 可以是 `(reload: () => Promise<void>) => ReactNode`），按钮 `variant="secondary"`、`size="md"`、图标仍是 `ListChecksIcon` 16，跑的时候文字写「正在核对…」并 `disabled`，不跑时写「核对全部」，onClick 调 `verify.run(null, reload)`；视图 props 增加 `verifyState={verify}`；空态时把失败文字写进空态说明。
   - `desktop/web/src/pages/readonly2/plugins-PluginsView.tsx`：新增**可选** prop `verifyState`（hook 的返回值；测试直接渲染本视图时不传也不报错）；抽屉 `footer` 的 [重新核对] 换成 `Button`（`variant="secondary"`、`size="md"`），跑时文字「正在核对…」并 `disabled`，onClick 调 `verifyState?.run(openRow.id, reload)`（没有 `verifyState` 时不发请求、不报错）；页面顶部放核对失败的块（文字「没能核对：命令（…）返回退出码 N。」或「没有收到服务的回应」，`messages` 放 `pre` 里，附 [重试]）；抽屉正文顶部加一节「核对结果」；列表仍是八列，核对结果写在「状态」格里：通过写 Tag「核对通过」（success），不过写 Tag「核对未过」（danger）并接一段文字（沿用 `r2-plugins__reason` 这个类名，不过的项用「、」连接，有 problems 再接「：<problems 用「；」连接>」）；结果与列表行对不上（`verifyRowMatches` 为假）就不显示。
   - `desktop/web/src/pages/readonly2/plugins-PluginDrawer.tsx`：新增 props 全部可选（核对结果、核对失败、重核回调、重核中），直接被渲染时缺省不报错；核对成功后抽屉详情重读一次。
   - `desktop/web/src/pages/readonly2/plugins-styles.css`：本片新增的样式类放这里（不改既有类）。
8. 插件页前端用例：新建 `desktop/web/tests/api-plugins-verify.test.ts`（真实模式断言 path `/api/v1/plugins-verify`、带 id 时 query 是 `{ id }`、不带 id 时 URL 不带查询串、时限 30；桩模式断言命令与信封）与 `desktop/web/tests/plugins-verify.test.tsx`（两枚按钮可用；点 [核对全部] 后按钮写「正在核对…」并禁用；成功后结果按 data 显示、通过写「核对通过」、不过写「核对未过」与不过的项；退出 1（`ok=false`）但 data 有 plugins 照样显示；data 为 null 与 reject 显示失败块与 [重试]，重试成功后失败块消失；成功后 `getPlugins` 再被读一次；对不上的旧结果不显示；空态时点 [核对全部] 失败写进空态说明）。按「兼容性」一节改 `desktop/web/tests/readonly2-plugins.test.tsx` 与 `desktop/web/tests/readonly2-app.test.tsx`。
9. 模型字段：
   - 新建 `desktop/web/src/writes/ProfileModelField.tsx`（只在 profile 对话框打开时挂载）：props 至少含 `runtime`、`adapter`、`model`、`onChange`、`help`（MODEL_HELP 原文）、`error`（MODEL_ERROR 原文）、`validModel`（布尔）。默认状态与现在一字不差：`TextField label="模型"` + `help`（手填的模型没有核实）；只有 `adapter === 'pi'` 时额外显示 [列出模型] 按钮（`variant="secondary"`、`size="sm"`）；点它：先 `ensureJob('models', runtime)`，拿到的作业已是终态且属于本 runtime 时再 `restartJob('models', runtime)`（次序不能反）；记下这次的作业 id，只认这个 id 与这个 runtime（`data.runtime` 等于当前 runtime）的结果；跑时按钮写「正在列出模型…」并 `disabled`，文本框照旧可填；忙于别的 runtime 时用 `DisabledAction label="列出模型" variant="secondary" size="sm" reason="正在列 <id> 的模型"`；成功：选项 = 每行 `provider/model`，去掉 provider 或 model 等于 `<redacted>` 的行、去掉不合 `validModel` 的行、去重；非空 → `Select label="模型"`，末项 `{ value: '', label: '手填…' }`；空 → 当没列出（仍是文本框）；**不自动选第一项**；选了列表项 → 只显示下拉、不显示手填提示；选「手填…」→ 手填提示出现但 model 的值不清空；失败、超时、取消、建不了作业 → 写「没能列出模型」（`messages` 非空时接「：<第一行>」），文本框照旧手填；换 runtime → 退回文本框，model 的值保留。
   - `desktop/web/src/writes/ProfileForm.tsx`：非 Quizs 分支的模型字段换成 `<ProfileModelField ... />`（`MODEL_HELP`、`MODEL_ERROR` 两个常量仍留在本文件，t046 钉住）；Quizs 分支（档案下拉）与 `buildArgs`、预览、门控一行不改；对话框里 input 的次序照旧（ID、runtime、模型、凭据变量）。
   - `desktop/web/src/writes/RuntimeModels.tsx`：只把 `modelsData`（及它用到的 `ModelsRow`、`ModelsData` 类型）加上 `export`，其余一行不改。
   - 新样式放新文件 `desktop/web/src/writes/profile-model-field.css`；`desktop/web/src/writes/profile-form.css` 一行不动（t046 钉着它每个选择器都要在 `ProfileForm.tsx` 里用到）。
10. 模型用例：新建 `desktop/web/tests/writes-profile-models.test.tsx`：pi 运行时对话框里有 [列出模型]，claude-code/opencode/quizs 没有；成功路径——点 [列出模型] 起 `models` 作业（断言 kind 是 `models`、参数是 runtime），完成后出现下拉，选一项 → model 填入、手填提示消失、预览命令带 `--model=`；手填路径照旧（`TextField`「模型」+「手填的模型没有核实」）；失败（`?mock=error`）、超时、取消、建不了作业 → 写「没能列出模型」，文本框照旧；列表里 `<redacted>` 的行不出现在下拉里；换 runtime → 退回文本框且 model 的值保留；忙于别的 runtime → 禁用并写「正在列 <id> 的模型」；quizs 一支不变（既有的 writes-profile-quizs、writes-profile-form 用例一条不改且全绿）。假计时器下先推进 0 毫秒（首次查询）、再推进 1000 毫秒（轮询）。
11. 旧门禁、文档与自检：按「兼容性」一节逐处改 `tests/test_gate_t010_baseline.py`、`tests/test_gate_t022_baseline.py`、`tests/test_gate_t042_baseline.py`、`tests/test_gate_t072_baseline.py`、`tests/test_gate_t073_baseline.py`（只改记号与断言，不删整条测试；t042 的时限数组按上面写死的替换块改）；`ts/packages/ui/README.md`：结构表 `src/readroutes.ts` 行的「23 条读路由的表」改成「25 条读路由的表」、`src/redaction.ts` 行补上 plugins verify 白名单、路由表加一行 `GET /api/v1/plugins-verify` → `plugins verify --json`（30 秒），而「本片加的 23 条只读数据路由」与「连接空闲超时」那一条的「23 条读路由、预览、14 条写路由」两句**照旧不动**（t042、t072 逐字钉着）；两份文档（`docs/themis-tally-3.0-桌面端.md`、`docs/themis-tally-3.0-桌面端-UI设计.md`）只在插件页与本机服务那一段补本片的一句话，**不新增或删除代码块**（t072、t073 钉着 UI 文档的 text 代码块 10 个、json 代码块 20 个），不改 6.11 与 6.13 两节的既有句子。然后跑 Validation commands 里与改动相关的检查，写执行报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
- S02：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
<!-- S01 与 S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步，desktop/web 的 V01/V02 与 ts 的 V03/V04 结构性必红。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。

- V01（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- V03（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/plugins-verify-routes.test.ts packages/ui/test/plugins-verify-real.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V04（必要）：`bun run typecheck` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^\s*$`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t076_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py -q` · cwd：仓库根 · 超时：4320s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务新增第 25 条读路由 `api.plugins.verify`（`GET /api/v1/plugins-verify`，可选查询参数 `id`）：argv 两种形态、参数不合规回 400 且不起内核、退出 1 且 stdout 是合法 JSON 时 `data` 照给而 `ok=false`、`exit_code=1`；证据：V03、V04、G01；目的：核对走的是内核真的 `plugins verify`，不是界面自己算的锁与资源。
- D02：`PLUGINS_VERIFY_ALLOW` 恰 8 条路径与 `allowPluginId` 就位：合格值原样、越界枚举与凭据形状被遮成 `<redacted>`；证据：V03、G01；目的：核对结果里混进的凭据形状文字不会原样进界面。
- D03：插件页 [核对全部] 与 [重新核对] 可用、跑时写「正在核对…」、成功后显示结果并刷新列表、失败有失败块与 [重试]、退出 1 但有 data 照样显示；证据：V01、G01；目的：站主点的两枚按钮真的接到内核。
- D04：核对结果只在锁与资源仍等于列表行时显示，对不上的旧结果不显示；证据：V01；目的：列表重读后不把过期的核对结论留在界面上。
- D05：模型字段——pi 运行时才有 [列出模型]、成功可从下拉选、选列表项不再显示手填提示、手填路径一字未变、失败写「没能列出模型」、换 runtime 退回文本框且值保留、quizs 一支不变；证据：V01、V02、G01；目的：模型可以选，但不把手填的路堵死，也不改别的适配器的行为。
- D06：「兼容性」一节点名的旧断言逐处按写死的改法改过（同一输入、新的结果），没有整条删测试、没有弱化断言；证据：G01、R01、review；目的：门禁继续钉住本片要保的行为，而不是被删成绿的。
- D07：条数与文档一致（本片之后读路由是 25 条），旧门禁里的条数记号同步改过；证据：R01、review。
- D08：所有修改都在允许集合内（新增文件都在 `allowed_new_files`，门禁文件 `tests/test_gate_t076_*.py` 没碰）；证据：scope。
- D09：没有删除、跳过或弱化既有测试（除了「兼容性」一节逐条写死的改写）；证据：review。
- D10：执行报告逐项说明 D01…，列出自检命令与结果；若真内核 `plugins verify --json` 的输出形状与本合同写死的不一致，以真内核为准并在报告里写明差异；证据：review。

## Stop conditions
- 基线、接口或必要文件与 `Repository facts` 不符（行号对不上不算不符，以文件内容为准）。
- 必须修改允许范围之外的文件才能继续（尤其是 `scripts/`、`ts/packages/config`、`base/`、根 `README.md`、`live-api.test.ts`、`profile-form.css`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 10800
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与核对事实 25 分钟、服务与白名单实现 30 分钟、服务用例 20 分钟、前端插件页实现与用例 45 分钟、模型字段实现与用例 35 分钟、旧门禁与文档 20 分钟、必要检查 30 分钟、写报告 10 分钟；总计约 215 分钟（≤ 单轮 5400 秒 × 累计上限内）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 真内核 `plugins verify --json` 的实际输出形状若与合同写死的不一致：以真内核为准，在报告里逐字段写明差异。
- ts 侧的必要检查是 V03 的定点 vitest 命令；ts 工作区的全量 `bun run test` 不在本片的检查里（门禁机上基线就红：`packages/contracts/test/harness.ts:59` 的两条探针 `spawnSync node/bun.exe ETIMEDOUT`，`Tests 2 failed | 2171 passed | 2 skipped`，与本片无关）。要在本地跑全量套件自检可以跑，但不要把它当本片的验收证据。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过（「兼容性」一节点名的改写除外）。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261125T094306416045Z-owner-799597：

> 批准，两件都照规划报告的写法做：
>
> 1. 退役 tests/test_gate_t010_baseline.py::test_transitional_app_probe_states_fixture_values_and_write_entries 里插件那一部分：D09 第一条 it 的插件段（基线 467d49c7 上约 :3196–:3206，断言 [核对全部]、[重新核对] 是禁用按钮、悬停提示“第二阶段接入”）改成断言本片的新行为（两枚按钮可用、点了跑核对）；ALLOWED_BUTTONS（约 :2946–:2947）加“核对全部”“重新核对”两个名字。凭据 2、日志 0、历史 0、五态与夹具值照旧保留，这条测试不整条删、其余断言一个字不动。合同里写成“下列旧断言是错的，改为对同一输入断言新的结果”，逐行写死。
> 2. [列出模型] 只给 adapter 为 pi 的运行时：同意（内核只有 pi 适配器能列模型）。其余适配器照旧手填，提示照旧。
>
> 另：规划没能实跑 plugins verify --json，合同里用真内核用例钉输出形状与退出码（有问题时退出 1）的做法同意；若真内核用例的结果与规划从源码读出的形状不一致，以真内核为准，执行端在报告里写明。

## Rework（返工第 1 轮，内核追加）

- 基线 `969784601cbaaf2fa8d0cc066ab77a0986f6a5ec` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D03（not_done）：实现与用例都已完成：PluginsPage 里 usePluginVerify(verifyPlugins)，页首 [核对全部] 是 secondary/md 的 Button（图标 ListChecksIcon 16、跑时 loadingText「正在核对…」并 disabled），视图经 verifyState 拿到 hook，抽屉底栏 [重新核对] 是 secondary/md 的 Button 调 verifyState?.run(openRow.id, reload)，成功后 reload() 刷新列表；页面级失败块带命令/退出码、messages 在 pre 里与 [重试]，抽屉…
- D06（not_done）：五份旧门禁的逐处改写已按合同写死改法完成：t010 的 ALLOWED_BUTTONS 加「核对全部」「重新核对」、两处 it 标题与 expect(btn.disabled) 改 false、D09 插件段改成 toEqual([]) 并删掉「第二阶段接入」断言、探针说明改「可点」；t022 的 assert "DisabledAction" not in text 与新消息、offline 用例改 false 并删 tipOf、探针说明改「可点」；t042 的 25\s*条 正则与消息、时限数组末五位替换块（下限「不应少于 23」与「60、150、30」未动）；t072/t073 的 2…
- D07（not_done）：readroutes.ts 三处 25 条、ui README 结构表 src/readroutes.ts 行改「25 条读路由的表」、src/redaction.ts 行补 plugins verify 白名单、路由表加一行 GET /api/v1/plugins-verify → plugins verify [<id>] --json（30 秒），「本片加的 23 条只读数据路由」与「23 条读路由、预览、14 条写路由」两句照旧未动；三份包内用例与 t072/t073 的条数记号已同步。但 G01 的 S09 最后一次实跑因 redaction.ts 行的写法（缺「plugins v…
- 限制：V01（desktop/web 全量 npm test）没有跑，只跑了与改动相关的五个测试文件（共 66 个用例，全绿）；全量结果由验收端在固定候选上复核。
- 限制：R01（75 份旧门禁全量）没有跑，只实跑了 G01 一份且未在最后三处修改后复跑；t010/t022/t042/t072/t073 的改写是否正确只能由验收端复跑确认。
- 限制：G01 最后一次实跑 4 failed / 6 passed；其中 S04（mock 夹具双引号）与 S09（ui README 的 redaction 行）的修复已写入文件但未复跑验证，S06（视图三处逐字文案）未修。
- 限制：合同步骤 11 要求的两份文档（docs/themis-tally-3.0-桌面端.md、docs/themis-tally-3.0-桌面端-UI设计.md）的一句话补充没有做（不新增或删除代码块的约束未验证）。
- 限制：desktop/web/src/mock/plugins-verify.ts 里 copyPluginsVerify 与 pluginsVerifyRow 两个导出在把 id 过滤挪进 api.ts 后已无人调用，是死代码；本意是删掉，因工具被收回未处理。
- 另有 1 项从略，见上一轮的执行报告。

## Rework（返工第 2 轮，内核追加）

- 基线 `1d9cf766f4c716cf747748473128b5aa083a88d1` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

两条，都归执行端。
B1（执行端）desktop/web/src/writes/ProfileModelField.tsx:71-76 的失败判据是 mine.state !== 'succeeded'，把 queued/running 也算成失败，于是 :107 的 pmf-fail 在作业还在跑的时候就写「没能列出模型」，与按钮的「正在列出模型…」同时出现；合同把这句只留给失败/超时/取消/建不了作业。触发路径确定：pi 运行时点 [列出模型] → 服务 201 返回 queued 的作业（执行端自己的用例替身 startJob 就返回 jobView('queued', null)）→ 失败文案出现，直到作业成功才消失。现有用例与战后门禁探针都没断言跑时失败文案缺席，所以没被抓住。改法：失败文案只在终态且非 succeeded（或 createError 非空）时写。
B2（执行端）ProfileModelField.tsx:94-95 的 Select onChange 把「手填…」的 '' 原样交给 ProfileForm 的 setModel（ProfileForm.tsx:354），model 被清空（合同要求值不清空）；且 showSelect(:69) 只看选项非空，选项非空时 TextField 整个不渲染，选「手填…」只多一行提示（:106）没有输入框可打字——列出模型之后手填这条路被堵死，与 Goal「仍然可以手填」、D05「不把手填的路堵死」冲突。执行端用例 writes-profile-models.test.tsx:201-207 的注释写着「提示回来，但值不清空」，断言却只查提示出现与下拉框自身的 value 为空，没有一条断言 model 的值，是空心断言。改法：选「手填…」保留 model 的值并回到文本框，用例补一条真的断言 model 值的检查。
