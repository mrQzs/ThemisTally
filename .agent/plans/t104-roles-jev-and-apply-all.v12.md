# TASK: t104-roles-jev-and-apply-all

## Identity
- plan_version: 12
- repository: ThemisTally
- base_sha: 38163468607c2e11792662e8c4b415e57db0689b
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
桌面端「角色与模型」页在页头 actions 区多一枚常显的「JEV 决策端配置…」按钮（不展开 `details.rl-advanced` 也看得见），点开是一个带环境检测的模态框：打开即并行读 `getConfig()` 与 `listSecrets()`，逐项显示模式/配置模式/未生效原因/凭据状态/停用标记/电池锁/模型/端点/决策点（每项带 `<Tag>`）；可「重新检测」、可「运行环境诊断」（`startJob('doctor')` + 500ms 轮询 + 可取消 + 输出摘要）、可用 `<Select label="决策端模式">` 选 off/shadow/on 后点「保存配置」经 `useWriteFlow` 以 `{ action: 'config.decisions', args: { mode }, direct: true }` 生效并刷新。同时修正「一键应用」：`roles-QuickSetup.tsx` 的 `includeAllDispatcher` 与 `RolesPage.tsx` 的 `includeAll` 初值都由 `false` 改为 `true`（配套改 QuickSetup 的说明与复选框文案），`useWriteFlow.successTextOf('role.apply_all', args)` 按 `include_all_dispatcher` 分两句成功轻提示。

## Non-goals
- 不改服务、内核、`ts/**`、`scripts/**`；不加依赖；不改 `desktop/web/package.json` 与 `desktop/web/package-lock.json`（dependency_changes: forbidden）。
- 不改 `desktop/web/src/pages/readonly1/roles-DecisionsCard.tsx`、`desktop/web/tests/page-decisions.test.tsx`、`desktop/web/src/pages/readonly1/roles-decisions-logic.ts`；不改 `desktop/web/src/api.ts`（`getConfig`/`listSecrets`/`startJob`/`getJob`/`cancelJob`/`setDecisionsMode` 与 `JobKind` 的 `'doctor'` 都已存在）。
- 不改任何 `tests/test_gate_*_baseline.py` 与 `tests/test_gate_t104_*.py`（本片不推旧门禁一代，没有 gate_compat）；不改其它既有包内测试（除 Scope 里点名的两份测试的指定点）。
- 不改 `details.rl-advanced` 里既有的 `<DecisionsCard />` 与 `page-decisions.test.tsx` 的任一断言。
- 不改 `src/writes/HubSweepDialog.tsx`（T103）与任何无关文件；不新增 JSON 夹具、不新增 `*Page.tsx`、不新增 `src/mock/**` 文件；不扩 `WriteAction` / `JobKind`；不新增 `desktop/web/src/jobs/**` 下的文件或改 `jobStore`。
- 不做真实服务的网络冒烟（仓库外）。

## Repository facts
（合同端在基线 `5300840cd58e0f31ff733c4eabc39ec03d093f9d` 上只读核实；行号是该基线上的。基线检查由内核在执行之前跑过；执行端不必在动手前重跑整套测试，只按 V01–V05 自检。）

一、要改的三个源文件现状
- `desktop/web/src/pages/RolesPage.tsx`（668 行）：
  - `import { useCallback, useEffect, useRef, useState } from 'react';`；`from '../api'` 的 import 块在 :6-29。
  - `function ApplyAllRolesAction({ reload }: { reload: () => Promise<void> })`（约 :162 起）；`const [includeAll, setIncludeAll] = useState(false);` 在 :181；`onApply` 里两处以 `...(includeAll ? { include_all_dispatcher: 'true' } : {})` 拼 args（:362 的 account 分支、:377 的 profile 分支）；对话框里的复选框是 `<Checkbox label="同时覆盖交互式/默认关闭的调度角色" checked={includeAll} onChange={(checked) => setIncludeAll(checked)} />`（:508-512）。
  - `RolesPage()` 的 `<PageFrame ... actions={(reload) => (<> ... </>)}>` 在 :630 起：当前页头次序是 `<ApplyAllRolesAction reload={reload} />`（:634）→ `<Button variant="secondary" size="md" onClick={() => setMatcherOpen(true)}>自动匹配模型</Button>`（:635-637）→ `<PresetSaveAction reload={reload} roleLabel={roleName} />`（:638）→ `<NewProfileAction reload={reload} />`（:639）→ `<RoleMatcherModal ... />`。`title="角色与模型"`、`description="按角色直接选择已添加凭据提供的模型，或一键为全部岗位套用同一个模型"`、`load={loadRoles}` 与本页其余逻辑一字不改。
  - **静态禁词**：`RolesPage.tsx` 原文（注释也算）不许出现四个整词 `preview`、`getOperation`、`usePreset`、`setPluginEnabled`（t024 S07 / t048 S01 / t053 S05 的静态口径）；也不许出现内联 `style={{` 与 FORBIDDEN_SOURCE_MARKS（见第三节）。
- `desktop/web/src/pages/readonly1/roles-QuickSetup.tsx`（1227 行）：
  - `const [includeAllDispatcher, setIncludeAllDispatcher] = useState(false);` 在 :287；`applyAll`（约 :490 起）两处以 `...(includeAllDispatcher ? { include_all_dispatcher: 'true' } : {})` 拼 args（:498、:508）。
  - 「最省心方式」块：`<strong className="rl-quick__all-title">最省心方式：一个模型管全部</strong>`（:654）与 `<span className="rl-quick__all-hint">选一个凭据和它提供的模型，一键分配给所有 6 个多端协作岗位与核心「执行端」，默认保留规划审核/合同/调度的安全设置。</span>`（:655-657）。
  - 复选框（:789-793）：`<Checkbox label="同时应用到规划审核、合同与调度角色（覆盖默认宿主/关闭设置）" checked={includeAllDispatcher} onChange={setIncludeAllDispatcher} />`。
  - 这个文件没有别的 gate 基准或包内测试按行/按旧文案钉住（合同端在全 `tests/test_gate_*_baseline.py` 与 `desktop/web/tests/**` 检索过 `roles-QuickSetup`、`最省心方式`、`一键应用到全部`、`选一个凭据和它提供的模型`、`同时应用到规划审核`、`include_all` 均无命中）。
- `desktop/web/src/writes/useWriteFlow.ts`（712 行）：
  - `titleOf`（:98 起）里 `role.apply_all` 是 `将所有岗位统一绑定到 ${args.profile}？`（:110，不改）；`config.decisions` 是 `更改决策端（JEV）模式为 ${args.mode}？`（:111）。
  - `successTextOf`（:117 起）里 `role.apply_all` 是 `已将所选岗位统一绑定到 ${args.profile}`（:131，本片要改这一支）；`config.decisions` 是 `已将决策端（JEV）模式改为 ${args.mode}`（:132，不改）；`preset.save` 是 `已保存方案 ${args.name}`（t053 钉住，不改）。
  - `changeSummaryOf`（:138 起）的 `role.apply_all` 分支在 :173（不改）；`readSnapshot`（:199 起）的 `role.apply_all` 分支在 :248-252（读 roles+hub，不改）；`config.decisions` 分支在 :253-257（读 `getConfig()` → `decisionsSnapshot`，不改）。
  - `export function useWriteFlow(reload?: () => Promise<void>): { start: (spec: WriteSpec) => void; flow: FlowRender; busy: boolean }`（:290）；`WriteSpec` 有 `action` / `args: WriteArgs` / `title?` / `direct?: boolean`（:62-70）。
  - 执行分派（:554-561）：`role.apply_all` → `applyAllRoles({ profile: sargs.profile, ...(sargs.include_all_dispatcher === 'true' ? { include_all_dispatcher: true } : {}) }, confirmRef.current)` —— 即 **api 层 `applyAllRoles` 收到的 `include_all_dispatcher` 是布尔 `true`**（不是字符串）；`:562-563` 的 `config.decisions` → `setDecisionsMode(sargs.mode as 'off' | 'shadow' | 'on', confirmRef.current)`，保持原样。
  - `applyFinal` 的 `done` 分支（:354-359）：先 `setToast(successTextOf(spec.action, spec.args))`（`spec.args` 是 `WriteArgs`，值仍是字符串，所以判 `args.include_all_dispatcher === 'true'`），再 `void reloadRef.current?.().catch(() => {})`。direct 模式在无告警、无运行中任务时跳过确认框直接预览→执行→重读→轻提示。
  - t053 S04 / t051 S05 / t044 S03 等旧门禁只钉 `preset.save`、`role.set`、`hub.set` 的文字与 `savePreset(` 在 `setPluginEnabled(` 之前；合同端全量检索 `tests/test_gate_*_baseline.py` 与 `desktop/web/tests/**`，**没有任何门禁或包内测试钉住 `已将所选岗位统一绑定到` 或 `role.apply_all` 的其它文案**。

二、复用与依赖（只读）
- `desktop/web/src/pages/readonly1/roles-decisions-logic.ts`（106 行，不改）导出：`decisionsModeText(mode)`、`decisionsReasonText(reason)`、`decisionsConfiguredModeText(mode)`、`decisionsModelText(model)`、`decisionsEnvNameText(name)`、`decisionsEndpointText(baseUrl)`、`decisionsPointsText(points)`、`decisionsSecondsText(value)`、`decisionsCredentialText(status, source?)`、`decisionsCredentialMatch(secrets, envName)`、`decisionsCredentialStatus(secrets, envName)`、`decisionsCredentialReadStatus(phase: 'loading'|'error'|'ok', secrets, envName)`、`decisionsHasBlockingReason(reason)`、`decisionsErrorText(data)`、`decisionsFailureText(exitCode, messages)`、`decisionsConfigValue(data, key)`、类型 `DecisionsCredentialStatus`。文案逐字：`off · 关闭：不调用决策模型。` / `shadow · 影子：调用并记录，不改输出与退出码。` / `on · 生效：答案进入提示位置。`；七种 reason 文案见该文件 `REASON_TEXT`；`decisionsCredentialText('found', source)` 走 `sourceTag(source).label`（环境变量 / 系统凭据库 / 0600 文件），`loading`→`读取中`、`error`→`读不出`、`missing`→`未录入`。
- `desktop/web/src/pages/readonly1/roles-DecisionsCard.tsx`（163 行，不改）：现成写法可照抄 —— 用 `useEffect` 分别读 `getConfig()` 与 `listSecrets()`（慢的不阻塞另一条），`ReadState<T>` 三态，`MODE_OPTIONS` 三项逐字、`validMode(v)`（非 `off`/`shadow`/`on` 当 `off`），`useWriteFlow` + `<WriteFlow flow={flow} />`，行用 `<dt>/<dd>`（`KeyValueList`）。
- `desktop/web/src/api.ts`（不改）：
  - `export function getConfig(): Promise<Envelope<ConfigData>>`（真实模式 `GET /api/v1/config`，时限 30；夹具模式 `CONFIG_MOCK`，`?mock=empty` 给 `{ decisions: null, keys: [] }`）；`ConfigData.decisions?: ConfigDecisions | null`；`ConfigDecisions` 字段：`mode?`、`configured_mode?`、`reason?`、`marker_present?: boolean|null`、`model?`、`base_url?`、`points?: string[]|null`、`env_var_name?`、`battery_lock?: string|null`、`error?: string|null`（均可空，越界值是 `<redacted>`）。
  - `export function listSecrets(): Promise<Envelope<SecretsData>>`（真实模式 `GET /api/v1/secrets`，时限 120；夹具模式 `mock/secrets.json`：`TYPESAFE_API_KEY` 的 `source` 是 `'none'`、`used_by` 含 `{kind:'decisions'}`）。
  - `export interface HttpReply<T> { status: number; body: Envelope<T> }`；`Envelope<T>` 七字段 `ok / exit_code / data / output / messages / command / elapsed_ms`。
  - 作业：`export function startJob(kind: JobKind, runtime?: string): Promise<HttpReply<JobView>>`（真实模式 `postRaw('/api/v1/jobs', body, 15)`，**201 且 body 是信封 → `body.data` 才是 JobView**；`body` 由 201 的 data 重包成 `okEnvelope`）；`getJob(id): Promise<HttpReply<JobView>>`（`getRaw('/api/v1/jobs/<id>', undefined, 15)`；200 → `body.data` 是 JobView）；`cancelJob(id): Promise<HttpReply<JobView>>`（`postRaw('/api/v1/jobs/<id>/cancel', {}, 30)`；200 → `body.data`）。`JobKind` 含 `'doctor'`；`startJob('doctor')` 不带 runtime 时正文恰 `{ kind: 'doctor' }`。
  - `JobView` 八键：`id: string; kind; state: JobState; reason: string|null; created_ms: number; started_ms: number|null; finished_ms: number|null; envelope: Envelope<unknown>|null`；`JobState = 'queued'|'running'|'succeeded'|'failed'|'cancelled'|'timed_out'`。
  - 夹具 `src/mock/jobs.ts` 的 doctor：`mockStartJob('doctor')` 回 201（JobView，queued）；`mockGetJob` 第一次回 running，第二次回终态（第奇数次 `failed` 且 `envelope.ok=false, exit_code=1, data={ready:false, roles}`、`output` 与 `messages` 都是空数组；第偶数次 `succeeded` 且 `envelope.ok=true, exit_code=0, data={ready:true, roles}`、`command=[... 'config','doctor','--json']`）；`mockCancelJob` 在非终态时回 200 落 `cancelled`、`envelope: null`，已终态回 409。**不用计时器**。
  - 写路由：`preview(action, args)` 真实模式 `POST /api/v1/preview`，正文 `{ action, args: writeArgs(args, action) }`（时限 30）；`writeArgs`（:666 起）把 `include_all_dispatcher: 'true'` 转成 JSON 布尔 `true`、空串/空数组键丢掉、`mode` 等原样传。`setDecisionsMode(mode, confirmation)` 真实模式 `POST /api/v1/config/decisions`，正文恰 `{ mode, confirmation }`（时限 90）；夹具模式 `mockSetDecisionsMode`。
- `desktop/web/src/components`（都从 `../components` 引）：`Dialog`（`open, onClose, title, children?, footer?, dismissible?（缺省 true）, size?('md'|'lg')`；`role="dialog" aria-modal="true"`，关框/卸载把焦点还给打开它的元素）、`Select`（`label, options: {value,label}[], value, onChange, disabled?` 等原生属性）、`Tag`（`tone: 'neutral'|'info'|'attention'|'success'|'warning'|'danger'|'escalate'|'brand'`、`mono?`）、`Button`（`variant: 'primary'|'secondary'|'ghost'`、`size: 'sm'|'md'`）、`Banner`（`tone: 'info'|'danger'`、`onClose?`）、`Checkbox`（`label, checked, onChange`）。
- `desktop/web/src/shell/PageFrame.tsx`（不改）：`actions` 可以是 `ReactNode` 或 `(reload: () => Promise<void>) => ReactNode`；页头 `.tt-page__actions` 在 loading/data/empty/error 四态都渲染。

三、工具链、测试与静态守卫
- `desktop/web/package.json` scripts：`test = vitest run`（vitest 2.1.8）、`typecheck = tsc --noEmit`、`build = tsc --noEmit && vite build`、`check:contract = node scripts/token-contract.mjs`。跑整套 vitest 必须同时给 `--maxWorkers=4 --minWorkers=1`（2.1.8 只给 max 会 RangeError；默认按核数开 worker 本机跑不下）。
- 内核 fresh 检查树没有 `node_modules`：Setup S01 先 `npm ci --no-audit --no-fund`（cwd `desktop/web`，900s）。
- `npm run check:contract`（`scripts/token-contract.mjs`，扫 `src/**/*.{css,ts,tsx}`，`*.test.*` 除外，先剥 `/* */` 注释）：(1) 只能引用 `src/styles/tokens.css` 里已定义的 `--tt-*` 变量；组件 CSS 里不许声明 `--tt-*:`；**同一行里同一个 `--tt-*` 令牌出现两次也算违规**（脚本有 `seen` 去重，第二次会报「未定义变量」）；(2) 任何位置的十六进制颜色（`#` 后 3/4/6/8 位 hex，连 `'#add'` 这种字符串也算）都违规（`'#/secrets'` 不是 hex，安全）；(3) 颜色函数 `rgb/rgba/hsl/hsla/hwb/lab/lch/oklab/oklch/color(` 违规；(4) CSS 颜色类属性（`color`、各 `*-color`、`background`、`border`、`outline`、`box-shadow`、`fill`、`stroke`、`text-decoration` 等）取值里不许 148 个命名颜色，`transparent` / `currentColor` 在脚本里虽放行但本片仍不用。
- `desktop/web/tests/shell-no-network.test.ts`（V04 会跑）：递归读 `src` 下全部文件（不论扩展名，注释与字符串都算），整词 `fetch` / `XMLHttpRequest` / `EventSource` / `WebSocket` 一个都不许（仅 `src/live/` 放行）；新 TSX 与 CSS 连注释里都不能出现。
- 全仓/既有静态用例的口径（V04 里会跑到的新文件相关部分）：新 TSX 不写内联 `style={{`，不出现 `dangerouslySetInnerHTML / innerHTML / outerHTML / insertAdjacentHTML / eval( / new Function / document.write / srcdoc / DOMParser / matchMedia / scrollIntoView / ResizeObserver / IntersectionObserver`，不写 `role="status"`，不写死颜色（`#hex` 与颜色函数）。新 CSS 照 `src/writes/hub-budget-dialog.css` 与 `hub-recheck-dialog.css` 的写法：只用已定义的 `--tt-*` 令牌（如 `--tt-space-1/2/3`、`--tt-text-1/2/3`、`--tt-surface-1/2`、`--tt-border`、`--tt-radius-sm/md`、`--tt-text-md/caption-strong`、`--tt-mono-sm` 等，实现前先在 `src/styles/tokens.css` 里核对名字确实存在）、不出现 bare `transparent`/`none`/`inherit`/`currentcolor`、除 `0` 与 `1px` 外的 px 字面量所在行带 `/* 出处说明 */` 注释、类名统一 `jev-` 前缀，并由 `JevConfigDialog.tsx` `import './jev-config-dialog.css';` 引入（没被 import 的 CSS 打包不进去）。
- `desktop/web/tests/page-decisions.test.tsx`（247 行，不改）：用 `setLiveClientForTests(client)` 注入假 `LiveClient`（`{ get, post, getRaw, postRaw }`），`afterEach` 复位 `setLiveClientForTests(undefined)`；真实模式按 `calls` 记录 `path/query/timeout`；`ok(...)` / `fail(...)` / `defer()` / `answer()` 写法可照抄。新测试可以直接照这一套写假客户端（弹窗会用到四个方法：`get`、`post`、`getRaw`、`postRaw`）。
- `desktop/web/tests/page-app.test.tsx:91`：渲染 `#/roles` 时整页 disabled 按钮数是 6（方案条、planner 改绑定、4 个缺省行恢复缺省）；新入口按钮一直可点、不加 `disabled`，这条不变。
- `desktop/web/tests/beginner-ux-overhaul.test.tsx`：`vi.mock('../src/api', ...)` 包装全部导出为 spy（`hoisted.spies['applyAllRoles']` 记的是执行时 api 层收到的第一个参数）；既有断言 `textOf(quick)).toContain('最省心方式：一个模型管全部')`（:229）、`:247/:392/:578` 的 `expect.objectContaining({ profile: ... })` 在默认勾选变成 true 后仍成立（多出来的 `include_all_dispatcher: true` 不破坏 objectContaining）；`:824` 与 `:1701` 的「一键全部复用」弹窗用例也不依赖复选框初值。
- `desktop/web/tests/r1-r4-desktop.test.tsx`（65KB）：合同端读取时被工具的受保护夹具规则拒绝，开工后由执行端自己读；里面有角色与模型页相关用例，本片在该文件内按既有写法补充/调整「一键全部复用」默认 `include_all_dispatcher: true` 与顶栏「JEV 决策端配置…」入口的断言，其它用例与断言一字不动。
- `desktop/web/tests/writes-flow.test.tsx`（V03 里跑）不涉及 `role.apply_all`；`writes-preset-save.test.tsx`、`page-decisions.test.tsx` 等既有文件都不动。
- 全量检索 `tests/test_gate_*_baseline.py`：没有任何门禁钉住 `roles-QuickSetup.tsx`、`include_all_dispatcher`、`role.apply_all` 的文案、`最省心方式`、`一键全部复用`、`一键应用到全部`、`同时应用到规划审核`。旧门禁对 `RolesPage.tsx` 的静态断言要求保留 `<PresetSaveAction reload={reload} roleLabel={roleName} />` 且排在 `<NewProfileAction reload={reload} />` 之前、不出现 `DisabledAction`、不出现第一节列的四个整词与内联 style；本片的新增（import 与一行 `<JevConfigAction reload={reload} />`）不推翻它们。合同端另外在基线树上只读核对了本片要改的源文件内容（行号、文案、分派与 `writeArgs`/`startJob`/`getJob`/`cancelJob` 的形状），**基线检查记录以内核执行前跑的那份为准**；本片是 `contract_checks` 战后校验模式，没有 G01/R01。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/RolesPage.tsx
  - desktop/web/src/pages/readonly1/roles-QuickSetup.tsx
  - desktop/web/src/writes/useWriteFlow.ts
  - desktop/web/tests/beginner-ux-overhaul.test.tsx
  - desktop/web/tests/r1-r4-desktop.test.tsx
  - desktop/web/src/writes/JevConfigDialog.tsx
  - desktop/web/src/writes/jev-config-dialog.css
  - desktop/web/tests/jev-config-dialog.test.tsx
- allowed_new_files:
  - desktop/web/src/writes/JevConfigDialog.tsx
  - desktop/web/src/writes/jev-config-dialog.css
  - desktop/web/tests/jev-config-dialog.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t104_*.py
  - tests/test_gate_*_baseline.py
  - ts/**
  - scripts/**
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - desktop/web/src/pages/readonly1/roles-DecisionsCard.tsx
  - desktop/web/src/pages/readonly1/roles-decisions-logic.ts
  - desktop/web/src/api.ts
  - desktop/web/tests/page-decisions.test.tsx
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- `desktop/web/src/pages/RolesPage.tsx` 允许改动的既有内容只有三处：(1) 加一行 `import { JevConfigAction } from '../writes/JevConfigDialog';`；(2) :181 的 `const [includeAll, setIncludeAll] = useState(false);` 改成 `useState(true)`；(3) 页头 actions 里在 `<ApplyAllRolesAction reload={reload} />` 与 `自动匹配模型` 按钮之间加一行 `<JevConfigAction reload={reload} />`。其余内容（`loadRoles`、并发读与失败判定、`load={loadRoles}`、`description`、children、其它页头按钮与次序、`ApplyAllRolesAction` 的其它逻辑/文案/复选框 label）一字不改；不引入 `preview` / `getOperation` / `usePreset` / `setPluginEnabled` 四个整词（注释也算）；不写内联 style。
- `desktop/web/src/pages/readonly1/roles-QuickSetup.tsx` 允许改动的既有内容只有三处：(1) :287 的 `useState(false)` 改成 `useState(true)`；(2) `rl-quick__all-title` 保留「最省心方式：一个模型管全部」不动，`rl-quick__all-hint` 的文字换成 Behavior contract 第 6 节的逐字新文案；(3) :791 的 `Checkbox label` 换成 Behavior contract 第 6 节的逐字新文案。其余一字不改。
- `desktop/web/src/writes/useWriteFlow.ts` 允许改动的既有内容只有一处：`successTextOf` 里 `role.apply_all` 那一行（:131）改成 Behavior contract 第 5 节的两句条件模板；`titleOf`、`changeSummaryOf`、`readSnapshot`、执行分派与其它文字一字不改。
- `desktop/web/tests/beginner-ux-overhaul.test.tsx` 允许改动：在 QuickSetup 的「一键应用到全部」相关用例里补充/调整断言（默认勾选、勾选时 `applyAllRoles` 收到 `include_all_dispatcher: true`、取消勾选后不带该键），既有断言不删不弱化、其它用例不动。
- `desktop/web/tests/r1-r4-desktop.test.tsx` 允许改动：与角色与模型页相关的既有用例/新增用例里补「一键全部复用」默认 `include_all_dispatcher: true` 与顶栏存在「JEV 决策端配置…」入口的断言；其它用例与断言一字不动。

## Behavior contract

### 1. 文件、导出与接线
- 新文件 `desktop/web/src/writes/JevConfigDialog.tsx`：
  - `import './jev-config-dialog.css';`（样式表必须在组件里被 import）。
  - 运行时从 `../api` 引 `getConfig`、`listSecrets`、`startJob`、`getJob`、`cancelJob`；类型（`ConfigData`、`SecretsData`、`JobView`、`Env…` 按需）用 `import type`。
  - 从 `../pages/readonly1/roles-decisions-logic` 引纯函数（`decisionsModeText`、`decisionsConfiguredModeText`、`decisionsReasonText`、`decisionsHasBlockingReason`、`decisionsModelText`、`decisionsEndpointText`、`decisionsEnvNameText`、`decisionsCredentialMatch`、`decisionsCredentialReadStatus`、`decisionsCredentialText`、`decisionsPointsText`、`decisionsErrorText`、`decisionsFailureText`）——**不另抄一份文案表**，显示的文字一律经这些函数。
  - 从 `../components` 引 `Button`、`Dialog`、`Select`、`Tag`（需要时再加 `Banner`）；从 `./useWriteFlow` 引 `useWriteFlow`；从 `./WriteConfirmDialog` 引 `WriteFlow`。
  - 导出恰两个函数：`export function JevConfigDialog({ onClose, reload }: { onClose: () => void; reload: () => Promise<void> })` 与 `export function JevConfigAction({ reload }: { reload: () => Promise<void> })`（可另导出类型，不导出别的组件）。
- `JevConfigAction`：一枚按钮 + 一个打开状态；按钮可见文字逐字「JEV 决策端配置…」（U+2026），`variant="secondary"`、`size="md"`，不加 `disabled`、不设 `aria-label`（可访问名就是可见文字）；点开渲染 `<JevConfigDialog onClose={() => setOpen(false)} reload={reload} />`，关框后按钮回到未打开态。
- `JevConfigDialog`：挂载即打开（`<Dialog open onClose={onClose} title="JEV 决策端配置" …>`）；内部自持 `useWriteFlow` 与 `<WriteFlow flow={flow} />`；底部 footer 放「关闭」（ghost、md → `onClose`）与「保存配置」（primary、md）。关框/卸载时清掉诊断轮询定时器。
- 新文件 `desktop/web/src/writes/jev-config-dialog.css`：类名统一 `jev-` 前缀（如 `jev-dialog`、`jev-rows`、`jev-group`、`jev-row`、`jev-actions`、`jev-diag`、`jev-diag__status`、`jev-diag__output`、`jev-diag__error`）；只用 `tokens.css` 里已定义的 `--tt-*`；不写十六进制/颜色函数/命名颜色；不用 bare `transparent`/`none`/`inherit`/`currentcolor`；除 `0` 与 `1px` 外的 px 字面量所在行带 `/* 出处说明 */` 注释（能不用 px 就最好）。
- `RolesPage.tsx`：只按 Scope 的三处改（import、`includeAll` 初值、页头加 `<JevConfigAction reload={reload} />`，位置在 `<ApplyAllRolesAction reload={reload} />` 与「自动匹配模型」按钮之间）。

### 2. 打开弹窗：自动环境检测（并行、互不阻塞）
- 挂载时并行发起 `getConfig()` 与 `listSecrets()` 各一次（用两个并行的 Promise，不串行）；两条各自有自己的读取阶段（config 三态 `loading | ok | error`，credentials 三态 `loading | ok | error`），**先到的先渲染，慢的一条不阻塞另一条**（照 `roles-DecisionsCard.tsx` 的写法）。
- 两条都没回来时显示一行「正在检测环境…」；配置到了（`config.ok && config.data`）就渲染清单，凭据行在凭据回来前按 `decisionsCredentialReadStatus('loading', null, envVar)` 显示「读取中」。
- 配置读不出（`!config.ok` 或 `config.data == null`）：清单不渲染，只显示一行 `decisionsFailureText(configEnv.exit_code, configEnv.messages)`（`getConfig()` 抛出时等价于 `exit_code: null`、`messages: []`；沿用 `DecisionsCard` 的兜底信封写法）。
- `decisions.error` 是非空字符串（`decisionsErrorText(data) !== null`）：清单不渲染，只显示该内核原文。
- 凭据读失败（`!secrets.ok` 或 `secrets.data == null` 或 reject）：凭据阶段当 `'error'`，凭据状态显示「读不出」，其它行照常显示（不因凭据失败隐藏整张清单）。
- 环境检测用到的值：`decisions = data.decisions`（可能为 `null`）；`secretData = 凭据 ok 时的 data，否则 null`；`found = decisionsCredentialMatch(secretData, decisions?.env_var_name)`；`credStatus = decisionsCredentialReadStatus(credPhase, secretData, decisions?.env_var_name)`。

### 3. 环境检测清单（逐字；每行 标签 + 值 + `<Tag>` 徽章）
清单是四个分组（`<h3 className="jev-group__title">`，逐字为 `模式`、`凭据`、`策略与安全锁`、`模型、端点与决策点`），每组是一个 `<dl>`，行是 `<div className="jev-row"><dt>标签</dt><dd>值 <Tag tone=…>徽章</Tag></dd></div>`。行的标签、值、徽章文字与 `tone` 逐条如下：
1. 组「模式」：
   - 行「当前生效模式」：值 `decisionsModeText(decisions?.mode)`；徽章：`mode === 'on'` → `success`「生效」；`mode === 'shadow'` → `info`「影子」；其余（含 `'off'`、缺失、`'<redacted>'`、`null`）→ `neutral`「关闭」。
   - 行「配置的模式」：值 `decisionsConfiguredModeText(decisions?.configured_mode)`；徽章：`configured_mode` 与 `mode` 都属于 `off|shadow|on` 且相同 → `success`「一致」；两者都属于 `off|shadow|on` 但不同 → `warning`「未一致」；其余 → `neutral`「未知」。
   - 行「未生效原因」：值 `decisionsReasonText(decisions?.reason)`；徽章：`decisionsHasBlockingReason(decisions?.reason)` 为真 → `warning`「已拦截」，否则 `neutral`「说明」。
2. 组「凭据」：
   - 行「凭据变量」：值 `decisionsEnvNameText(decisions?.env_var_name)`；徽章：`decisions?.env_var_name` 是去掉首尾空白后非空的字符串 → `info`「已配置」，否则 `warning`「未配置」。
   - 行「凭据状态」：值 `decisionsCredentialText(credStatus, found?.source)`；徽章按 `credStatus`：`'found'` → `success`「已录入」；`'missing'` → `warning`「未录入」；`'loading'` → `neutral`「读取中」；`'error'` → `danger`「读不出」。
   - 当且仅当 `credStatus === 'missing'` 时，在凭据组下方显示一枚按钮「前往凭据页配置」（`secondary`、`size="sm"`）：点击先设 `window.location.hash = '#/secrets'`，再调 `onClose()`。
3. 组「策略与安全锁」：
   - 行「停用标记」：`decisions?.marker_present === true` → 值「存在 .agent/DECISIONS_OFF 标记」、徽章 `danger`「已停用」；`=== false` → 值「没有停用标记」、徽章 `success`「正常」；其余（`null`/缺失/`'<redacted>'`）→ 值「—」、徽章 `neutral`「未知」。
   - 行「电池锁」：值 `decisions?.battery_lock` 是字符串时原样显示，否则「—」；徽章：`'ok'` → `success`「正常」；`'drift'` 或 `'link'` → `warning`「告警」；其余 → `neutral`「未知」。
4. 组「模型、端点与决策点」：
   - 行「模型」：值 `decisionsModelText(decisions?.model)`；徽章：`decisions?.model` 是非空字符串 → `success`「已配置」，否则 `warning`「未配置」。
   - 行「端点」：值 `decisionsEndpointText(decisions?.base_url)`；徽章：值不是「—」→ `success`「已配置」，否则 `warning`「未配置」。
   - 行「决策点」：值 `decisionsPointsText(decisions?.points)`；徽章：`decisions?.points` 是非空数组 → `success`「已配置」，否则 `neutral`「无」。
- 环境检测区的操作按钮（横向一行，`secondary`、`size="sm"`）：一直有「重新检测」与「运行环境诊断」；诊断作业在跑时另有「取消诊断」。

### 4. 重新检测、内核环境诊断与轮询/取消
- 「重新检测」：清掉检测失败/`decisions.error` 状态，把 config 与 credentials 各自置回 `loading`（显示「正在检测环境…」），再并行发一轮 `getConfig()` 与 `listSecrets()` 各一次；用递增序号（或等价办法）丢弃上一轮的迟到回应，旧回应不得覆盖新一轮。
- 「运行环境诊断」：当前没有活跃诊断作业时，点击调 `startJob('doctor')`（只传一个参数，正文由 api 层发 `{ kind: 'doctor' }`）；每次点击都新起作业并替换旧 job（不复用旧作业、不走 `src/jobs/jobStore.ts`）。
  - `startJob` 回应 `status === 201 && body.ok && body.data != null`：`setJob(body.data)`（`JobView`）；否则置诊断错误行：`诊断没能启动：` + （`body.messages.join('；')` 非空时用原文，否则 `内核没有给出原因`）；Promise 被拒写 `诊断没能启动：服务没有回应`；`job` 置 `null`。
  - 轮询：`job` 非 `null` 且 `job.state` 是 `'queued'` 或 `'running'` 时，用 `setInterval(…, 500)` 每 500ms 调一次 `getJob(job.id)`；回应 `status === 200 && body.ok && body.data != null` 就 `setJob(body.data)`；到终态（`succeeded`/`failed`/`cancelled`/`timed_out`）即停；回应 `status === 404` 时把 `job` 落成 `{ ...job, state: 'failed', envelope: body 信封 }` 并停；其它回应不动 job、继续等下一次。`useEffect` 的 cleanup、组件卸载/关框都必须 `clearInterval`，并用 `alive` 标志保证卸载后不写状态。
  - 「取消诊断」（只在 `job` 活跃即 queued/running 时显示，`secondary`、`size="sm"`）：点击调 `cancelJob(job.id)`；回应 `status === 200 && body.ok && body.data != null` → `setJob(body.data)`（cancelled）；否则诊断错误行写 `取消诊断失败：` + （`body.messages.join('；')` 非空时用原文，否则 `服务没有回应`）；Promise 被拒写 `取消诊断失败：服务没有回应`。
  - 诊断区块（首次点过「运行环境诊断」之后才出现；首次点击前不渲染）：标题「内核环境诊断」；状态行标签「诊断状态」，值 + `<Tag>` 按 `job.state`：
    - `queued` →「排队」`neutral`；`running` →「检测中」`info`；
    - `succeeded` 且 `job.envelope?.ok === true` →「通过」`success`；`succeeded` 且（`envelope` 为 `null` 或 `envelope.ok !== true`）→「发现问题」`warning`；
    - `failed` →「失败」`danger`；`cancelled` →「已取消」`neutral`；`timed_out` →「超时」`warning`。
    （`job` 为 `null` 而只有创建失败时，这一行显示「—」`neutral`；`job` 尚在创建中也显示「检测中」`info`。）
  - 输出摘要（`<pre className="jev-diag__output">`）：当 `job` 是终态且 `job.envelope !== null` 时显示：先把 `[...envelope.output, ...envelope.messages]` 逐行列出；若这两者都为空，则当 `envelope.data !== null && envelope.data !== undefined` 时显示 `JSON.stringify(envelope.data, null, 2)`，否则显示「（诊断没有输出）」。非终态或没有 envelope 时不渲染这一块。
  - 诊断错误行（`<pre className="jev-diag__error">`）：有错误原文时显示，无则渲染 `null`。

### 5. JEV 模式配置与保存（useWriteFlow）
- 一块「JEV 模式配置」，含 `<Select label="决策端模式">`，`options` 三项逐字（与 `DecisionsCard` 的 `MODE_OPTIONS` 一样）：
  - `{ value: 'off', label: 'off · 关闭（不调用决策模型）' }`
  - `{ value: 'shadow', label: 'shadow · 影子（调用并记录，不改输出与退出码）' }`
  - `{ value: 'on', label: 'on · 生效（答案进入提示位置）' }`
- `selectedMode` 初始 `'off'`；检测到的 `decisions` 到达后，若用户还没有手动改过选择，则设为 `validMode(decisions?.configured_mode ?? decisions?.mode)`（非 `off|shadow|on` 一律当 `'off'`）；用户手动改选后本弹窗生命周期内不再被检测结果覆盖（点「重新检测」也不覆盖）。
- 底部主按钮「保存配置」（`primary`、`size="md"`，`disabled={writeBusy}`）：点击调 `start({ action: 'config.decisions', args: { mode: selectedMode }, direct: true })`。`useWriteFlow` 的 `reload` 回调是 `async () => { await Promise.all([recheckEnvironment(), reload()]); }`——即成功（direct 直通或确认框确认后重读兑现）时同时重新跑一遍弹窗自己的环境检测（`getConfig()` + `listSecrets()`）和外层 `reload()`；`WriteFlow` 自己负责弹确认框/轻提示/终态（不另写写流程，不直接调 `preview` 或 `setDecisionsMode`）。
- `useWriteFlow` 成功轻提示（`successTextOf`）里 `role.apply_all` 一支改成逐字两句条件模板：
  ```
  if (action === 'role.apply_all') {
    return args.include_all_dispatcher === 'true'
      ? `已将全部核心角色与多端岗位统一绑定到 ${args.profile}`
      : `已将多端岗位与执行端统一绑定到 ${args.profile}`;
  }
  ```
  其余 `successTextOf` 分支与 `titleOf`（含 `将所有岗位统一绑定到 ${args.profile}？`、`更改决策端（JEV）模式为 ${args.mode}？`）一字不改。

### 6. 一键应用默认值、文案与写参数（目标 B）
- `roles-QuickSetup.tsx`：
  - `const [includeAllDispatcher, setIncludeAllDispatcher] = useState(true);`（只改初值；`applyAll` 里 `...(includeAllDispatcher ? { include_all_dispatcher: 'true' } : {})` 的两处写法不动）。
  - `rl-quick__all-title` 仍是「最省心方式：一个模型管全部」；`rl-quick__all-hint` 的文字逐字换成：`选一个凭据和它提供的模型，默认同时应用到全部 6 个多端协作岗位与全部 4 个核心工作角色；如需保留规划审核给当前对话宿主或保持调度代理关闭，取消勾选下方选项即可。`
  - Checkbox 的 `label` 逐字换成：`同时应用到规划审核、合同与调度角色（默认已勾选；取消勾选则保留规划审核给当前对话宿主、调度代理保持关闭）`；`checked` / `onChange` 不动。
  - 效果：默认勾选时点「一键应用到全部」发出的 `role.apply_all` 写参数含 `include_all_dispatcher: 'true'`（`preview` 请求正文里 `writeArgs` 把它变成布尔 `true`；`useWriteFlow` 分派 `applyAllRoles` 时也传布尔 `true`）；取消勾选后 args 不再带这个键。
- `RolesPage.tsx` 的 `ApplyAllRolesAction`：`const [includeAll, setIncludeAll] = useState(true);`（只改初值；两处 `...(includeAll ? { include_all_dispatcher: 'true' } : {})` 与复选框 label「同时覆盖交互式/默认关闭的调度角色」不动）。效果：「一键全部复用」弹窗默认勾选、点「确认全部复用」时 `applyAllRoles` 收到 `{ profile, include_all_dispatcher: true }`；手动取消勾选后收到 `{ profile }`（不带该键）。

### 7. 界面规则与无障碍
- 不加不必要的次级说明/图例：清单只有上面点名的四组行与徽章，诊断区只有状态行、输出摘要与错误行，不叠额外说明文字。
- 可访问名保留：页头按钮的可访问名就是可见文字「JEV 决策端配置…」；对话框由 `Dialog` 给 `role="dialog"`/`aria-modal` 与标题；`Select` 有可见 `label="决策端模式"`。
- 新 TSX 不写 `role="status"`、不写内联 `style={{`、不出现网络整词与第三节列的禁用接口（注释里也不行）。

### 8. 并发、取消与状态变化
- 环境检测两条请求并行，乱序回来各更新各的；「重新检测」/保存后刷新都按递增序号丢弃过期回应，卸载后不写状态。
- 诊断作业同一时间只认一个 `job`：活跃期间「运行环境诊断」不再发第二个 `startJob`（按钮禁用或点击即忽略均可，但不得建出第二个作业）；取消只发一次 `cancelJob`；终态后定时器必须已清；关框/卸载后 `getJob` 调用次数不再增加。
- 保存走 `useWriteFlow` 的 `busy`：写流程在跑时「保存配置」禁用，对话框其余按钮不受影响；关框不打断已发出的写流程（`WriteFlow` 与 `useWriteFlow` 随 `JevConfigDialog` 卸载而收起是允许的，但合同要求的刷新与轻提示在框仍开着时须走通）。

### 9. 兼容性（不许破的既有断言）
1. `page-decisions.test.tsx`（不改）：`DecisionsCard` 仍恰含「更改…」一枚按钮、行集合与文案逐字、`config.decisions` 两步确认照旧；`roles-decisions-logic.ts` 与 `roles-DecisionsCard.tsx` 一字不改，本片不动 `details.rl-advanced` 里的 `<DecisionsCard />`。
2. `page-app.test.tsx:91`：`#/roles` 的 disabled 按钮数仍为 6（新入口按钮可点、不加 disabled）。
3. `beginner-ux-overhaul.test.tsx` 既有断言：`最省心方式：一个模型管全部`、`已有 3 个模型配置`、`details.rl-advanced` 默认折叠、`applyAllRoles` 的 `objectContaining({ profile: … })` 断言都仍成立；`:237-243` 的下拉选项断言不变。
4. `writes-flow.test.tsx`（不改）：`role.set`、`preset.use` 等既有流程不受 `role.apply_all` 文案改动影响；`useWriteFlow` 的 `titleOf`/`changeSummaryOf`/`readSnapshot`/分派链其它分支一字不动。
5. t024 S07 / t048 S01 / t053 S05 的静态口径：`RolesPage.tsx` 原文（注释也算）不出现 `preview`、`getOperation`、`usePreset`、`setPluginEnabled` 四个整词；仍保留 `<PresetSaveAction reload={reload} roleLabel={roleName} />` 且排在 `<NewProfileAction reload={reload} />` 之前；不出现 `DisabledAction`；不出现内联 style 与第三节列的禁用接口。
6. `desktop/web/src/mock/secrets.json`、`src/mock/config.ts`、`src/mock/jobs.ts`、`src/mock/writes.ts` 不改（新弹窗只用现有 api 函数与夹具分支；需要「已录入 / 未录入 / 读失败 / 作业成功 / 作业失败 / 取消」的用例用自己的假 `LiveClient` 注入，形状照 `page-decisions.test.tsx`）。
7. `desktop/web/package.json` 与 `package-lock.json` 一个字节不动；`src/mock` 的 JSON 仍恰 14 份、`src/pages` 顶层 `*Page.tsx` 仍恰 10 个；不新增 `src/mock/**` 文件。
8. 本片不改任何 `tests/test_gate_*_baseline.py` 与 `tests/test_gate_t104_*.py`：没有 gate_compat。

### 10. 测试要求（目标 C）
- 新建 `desktop/web/tests/jev-config-dialog.test.tsx`：不少于 5 条 `it(...)`，不用 `skip`/`only`/`todo`（含 `xit`/`xtest`/`xdescribe`/`.fails`）。用 `setLiveClientForTests(fakeClient)` 注入假 `LiveClient`（`get` / `post` / `getRaw` / `postRaw` 四个方法都要给；`afterEach` 必须 `setLiveClientForTests(undefined)`、`cleanup()`、还原假计时器与 `window.location.hash`），覆盖：
  1. 渲染 `<RolesPage />`（`getRoles`/`getProfiles`/`getPresets`/`getHubRoles`/`listAccounts`/`listAccountProviders`/`getQuizsLive` 照既有测试方式用夹具或注入假客户端就绪），`details.rl-advanced` 仍折叠，`.tt-page__actions` 里直接找得到按钮「JEV 决策端配置…」。
  2. 点开弹窗自动并行发 `GET /api/v1/config`（时限 30）与 `GET /api/v1/secrets`（时限 120）各一次；渲染模式/配置模式/未生效原因/凭据变量/凭据状态/停用标记/电池锁/模型/端点/决策点（按第 3 节的标签、值与徽章文字，至少覆盖：阻断原因 `marker`、凭据未录入时的「未录入」与「前往凭据页配置」按钮、电池锁与停用标记的「正常/已停用」两种态）；点「前往凭据页配置」后 `window.location.hash` 为 `#/secrets` 且弹窗关闭（`onClose` 被调或对话框节点消失）。
  3. 点「重新检测」后 `GET /api/v1/config` 与 `GET /api/v1/secrets` 各再发一次（总数各 2 次），屏幕回到/经过「正在检测环境…」，回应后清单更新。
  4. 点「运行环境诊断」：断言 `POST /api/v1/jobs` 正文恰 `{ kind: 'doctor' }`（不带 `runtime`），回应 201 带 JobView（`queued` 或 `running`）；用假计时器 `vi.useFakeTimers()` 推进 500ms/1000ms 断言 `GET /api/v1/jobs/<id>` 被按 500ms 间隔调用并渲染「检测中」→终态（`succeeded` 且 `envelope.ok` 真）显示「通过」与输出摘要（`envelope.output`/`messages` 有内容时逐行显示；都空且 `data` 非空时显示 `JSON.stringify(data, null, 2)`）；另测运行中「取消诊断」调 `POST /api/v1/jobs/<id>/cancel`（正文 `{}`）并显示「已取消」；再测关框/卸载后推进计时器 `GET /api/v1/jobs/<id>` 次数不再增加。
  5. 把 `<Select label="决策端模式">` 切到 `shadow` 或 `on`，点「保存配置」：假客户端承接 `POST /api/v1/preview`（正文 `{ action: 'config.decisions', args: { mode: 'on' } }`，回 `data.ok` 真、`confirmation` 非空、`needs_yes: false`、`warnings: []`、`running_attempts: []` 的预览信封）与 `POST /api/v1/config/decisions`（正文 `{ mode: 'on', confirmation: <预览的确认号> }`，回 200 ok），断言写请求发出后弹窗重新发 `GET /api/v1/config`（环境检测刷新）且传入的 `reload` 被调一次。
- 更新 `desktop/web/tests/beginner-ux-overhaul.test.tsx`：在 QuickSetup 相关用例中按可访问名找复选框（`role=checkbox`，可访问名含「同时应用到规划审核」）断言默认 `checked === true`；点「一键应用到全部」后断言 `applyAllRoles` 收到的第一个参数含 `include_all_dispatcher: true`（布尔，`useWriteFlow` 分派时转的；同时含 `profile`）；取消勾选后再点「一键应用到全部」断言该次调用的第一个参数不含 `include_all_dispatcher`（或为 `false`/`undefined`）。已有断言（`objectContaining({ profile })` 等）保留、不删不弱化。
- 更新 `desktop/web/tests/r1-r4-desktop.test.tsx`：先读该文件，找到渲染角色与模型页/「一键全部复用」的既有用例，按该文件既有假服务/桩写法补：点「一键全部复用」→「确认全部复用」后 `role.apply_all` 的写参数默认带 `include_all_dispatcher: true`（布尔），取消勾选「同时覆盖交互式/默认关闭的调度角色」后不再带该键；以及顶栏 `.tt-page__actions` 里存在按钮「JEV 决策端配置…」（不展开 `details.rl-advanced`）。新增用例或补断言皆可，既有断言不删不弱化、其它用例一字不动。

## Steps
1. 读 Repository facts 点名的文件（`RolesPage.tsx`、`roles-QuickSetup.tsx`、`useWriteFlow.ts`、`roles-decisions-logic.ts`、`roles-DecisionsCard.tsx`、`api.ts` 的 `getConfig`/`listSecrets`/`startJob`/`getJob`/`cancelJob`/`setDecisionsMode`/`writeArgs`、`src/components/{Dialog,Select,Tag,Button,Checkbox}.tsx`、`src/writes/hub-budget-dialog.css`、`src/styles/tokens.css`、`tests/page-decisions.test.tsx`、`tests/beginner-ux-overhaul.test.tsx`、`tests/r1-r4-desktop.test.tsx`），确认签名、行号与文案与本合同一致；不一致就停下并报告，不要照抄本文行号。
2. 新建 `desktop/web/src/writes/jev-config-dialog.css`（`jev-` 前缀，只用已定义令牌）。
3. 新建 `desktop/web/src/writes/JevConfigDialog.tsx`（第 1–5、7、8 节：并行检测、四组清单与徽章、重新检测、doctor 作业的 500ms 轮询/取消/输出摘要、模式选择与 `useWriteFlow` 保存、`JevConfigAction` 入口）。
4. 改 `desktop/web/src/pages/RolesPage.tsx`（Scope 的三处：import `JevConfigAction`、`includeAll` 初值 true、页头在 `ApplyAllRolesAction` 与「自动匹配模型」之间加 `<JevConfigAction reload={reload} />`）。
5. 改 `desktop/web/src/pages/readonly1/roles-QuickSetup.tsx`（Scope 的三处：`includeAllDispatcher` 初值 true、hint 文案、checkbox label 文案）。
6. 改 `desktop/web/src/writes/useWriteFlow.ts`（只有 `successTextOf` 的 `role.apply_all` 一支，第 5 节的两句模板）。
7. 新建 `desktop/web/tests/jev-config-dialog.test.tsx`（第 10 节五项，≥5 条 `it(`）；改 `desktop/web/tests/beginner-ux-overhaul.test.tsx` 与 `desktop/web/tests/r1-r4-desktop.test.tsx` 的指定点。
8. 运行 V01–V05 并记录结果；按结果修到全绿（超时或失败照实写进执行报告）。
9. 写执行报告：逐项说明 D01…D13、自检命令与结果、遗留问题与阻塞原因。遇到合同未定义的行为，停下并报告，不要自己改合同。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 必需：内核的 fresh 检查树里没有 node_modules，desktop/web 的 check:contract / typecheck / test / build 缺了它结构性必红。装依赖之后不要改 package.json 与 package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。本片是 `contract_checks` 战后校验模式，没有 G01/R01（不跑 `tests/test_gate_*_baseline.py`）。基线检查记录由内核在执行之前跑过，执行端不必在动手前重跑整套测试；只按下面五条自检并在执行报告里记录命令与结果。

- V01（必要）：`npm run check:contract` · cwd：desktop/web · 超时：300s · 期望退出码：0
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- V03（必要）：`npm test -- --maxWorkers=4 --minWorkers=1 tests/jev-config-dialog.test.tsx tests/beginner-ux-overhaul.test.tsx tests/r1-r4-desktop.test.tsx tests/page-decisions.test.tsx tests/writes-flow.test.tsx` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V04（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V05（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0

## Definition of done
- D01：`RolesPage` 顶栏的 `.tt-page__actions` 在 loading/data/empty/error 四态下都有「JEV 决策端配置…」按钮（`secondary`/`md`、一直可点），不展开 `details.rl-advanced` 也看得见；`details.rl-advanced` 仍默认折叠且其中既有的 `<DecisionsCard />` 与 `roles-DecisionsCard.tsx`、`roles-decisions-logic.ts` 一字未改；证据：V03、V04、V05；目的：入口一眼可见，又不推翻既有决策端卡。
- D02：打开弹窗自动并行调用 `getConfig()` 与 `listSecrets()`（时限 30/120），先到的先渲染；按第 3 节逐字渲染四组环境检测清单与 `<Tag>` 徽章（模式/配置模式/未生效原因/凭据变量/凭据状态/停用标记/电池锁/模型/端点/决策点），凭据未录入时出现「前往凭据页配置」并设 `#/secrets` 后关框；「重新检测」再各拉一次；证据：V03、V04；目的：环境状态由内核实说，不让用户自己猜。
- D03：弹窗有 `<Select label="决策端模式">` 三项逐字（off/shadow/on）；「保存配置」经 `useWriteFlow` 发 `{ action: 'config.decisions', args: { mode }, direct: true }`，成功时刷新弹窗环境检测并调外层 `reload()`，有风险/运行中任务时由 `WriteFlow` 弹确认框；证据：V03、V04；目的：写操作沿用统一预览/确认/重读通道。
- D04：「运行环境诊断」调 `startJob('doctor')`（正文 `{ kind: 'doctor' }`）、500ms 轮询 `getJob(jobId)` 至终态，渲染诊断状态（排队/检测中/通过/发现问题/失败/已取消/超时）与输出摘要（`output`/`messages`，空则 `data` 的 JSON，都空显示「（诊断没有输出）」）；活跃时可「取消诊断」调 `cancelJob(jobId)`；关框或卸载清掉定时器且迟到回应不写状态；证据：V03、V04；目的：诊断是可取消、不泄漏定时器的作业。
- D05：`roles-QuickSetup.tsx` 的 `includeAllDispatcher` 初值为 `true`，`rl-quick__all-hint` 与复选框 `label` 换成第 6 节的逐字新文案，「最省心方式：一个模型管全部」标题不动；默认点击「一键应用到全部」的 `role.apply_all` 参数带 `include_all_dispatcher`（字符串 `'true'` 在 WriteArgs，api 层布尔 `true`），取消勾选后不带；证据：V03、V04；目的：默认值、文案与真正改了哪些角色一致。
- D06：`RolesPage.tsx` 的 `ApplyAllRolesAction` 里 `includeAll` 初值为 `true`：「一键全部复用」弹窗默认勾选，`applyAllRoles` 默认收到 `{ profile, include_all_dispatcher: true }`；手动取消勾选后收到 `{ profile }`；证据：V03、V04；目的：与弹窗文案「分配给所有工作角色与七端岗位」一致。
- D07：`successTextOf('role.apply_all', args)` 逐字按 `args.include_all_dispatcher === 'true'` 分两句：`已将全部核心角色与多端岗位统一绑定到 ${args.profile}` / `已将多端岗位与执行端统一绑定到 ${args.profile}`；其它分支文字与 `titleOf`/`changeSummaryOf`/分派链一字不改；证据：V03、V04；目的：成功轻提示与真实改动一致。
- D08：新测试 `desktop/web/tests/jev-config-dialog.test.tsx` ≥5 条 `it(`、无 skip/only/todo，覆盖第 10 节五项；`beginner-ux-overhaul.test.tsx` 补默认勾选/取消勾选断言；`r1-r4-desktop.test.tsx` 补「一键全部复用」默认 `include_all_dispatcher: true` 与顶栏「JEV 决策端配置…」入口断言；既有断言不删不弱化；证据：V03、V04、review；目的：修复被可重复的用例钉住。
- D09：契约与静态守卫通过：`check:contract` 退出 0；`jev-config-dialog.css` 类名 `jev-` 前缀、只用已定义 `--tt-*` 令牌、无十六进制/颜色函数/命名颜色、无 bare `transparent`/`none`/`inherit`/`currentcolor`、除 0/1px 外 px 行带 `/* … */` 注释、且被 `JevConfigDialog.tsx` import；新 TSX 无内联 `style={{`、无网络整词、无 `role="status"` 与禁用接口；证据：V01、V04、review；目的：令牌契约与静态守卫是硬门槛。
- D10：`npm run typecheck`、`npm run build` 与 `npm test`（带 `--maxWorkers=4 --minWorkers=1`，含 `page-decisions.test.tsx` 与 `writes-flow.test.tsx`）全部退出 0 且输出有 `Tests [1-9]… passed`；证据：V02、V03、V04、V05。
- D11：所有改动都在 Scope 的允许集合内；没有修改任何 forbidden 路径（含任何 `tests/test_gate_*_baseline.py`、`desktop/web/package.json`、`package-lock.json`、`roles-DecisionsCard.tsx`、`roles-decisions-logic.ts`、`api.ts`、`page-decisions.test.tsx`、`ts/**`、`scripts/**`）；证据：scope。
- D12：没有删除、跳过或弱化既有测试；只按 Scope 改 `beginner-ux-overhaul.test.tsx` 与 `r1-r4-desktop.test.tsx` 的指定点，其它包内测试一字不动；证据：review、scope。
- D13：没有新增依赖、JSON 夹具或 `*Page.tsx`；未改 `WriteAction` / `JobKind` / `src/mock/**` / `src/jobs/**`；证据：scope、review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `api.ts` 没有 `startJob`/`getJob`/`cancelJob`/`setDecisionsMode`/`getConfig`/`listSecrets` 或形状不同、`roles-decisions-logic.ts` 缺少点名的纯函数、`useWriteFlow` 的 `role.apply_all` 分派与本合同时不一致、`Checkbox`/`Dialog`/`Select`/`Tag` 的 props 与本合同不符）。
- 必须修改允许范围之外的文件才能继续（例如要改 `roles-DecisionsCard.tsx`、`roles-decisions-logic.ts`、`api.ts`、`src/components/**`、`src/mock/**`、`src/jobs/**`、`package.json`、`package-lock.json`、任何 `tests/test_gate_*_baseline.py`、`page-decisions.test.tsx`）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如 `r1-r4-desktop.test.tsx` 里的既有断言与新默认值实质冲突且无法按合同只补该补的断言）。
- 达到单轮时限：停下并写执行报告，说明做完了哪些、还差哪些；不要拆片、不要改需求。

## Budget
- max_attempts_total: 13（按 task-id 汇总，包括返工版本；本版之前已用掉 0 次）
- max_wall_seconds_per_attempt: 1800
- max_wall_seconds_total: 13500（按 task-id 跨版本累计；本版之前已用掉 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：读代码与事实核对 120s；新 CSS 与 `JevConfigDialog.tsx` 480s；三处源文件改动 120s；三份测试（新建与两处更新）420s；跑 V01–V05 与修正 360s；最终报告 120s；预计合计约 1620s，不超过单轮 1800s（超时上限以各条检查与调度器墙钟强制为准）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D13，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置；不碰 `tests/test_gate_t104_*.py`，也不碰任何 `tests/test_gate_*_baseline.py`。
- 不删除、跳过或弱化测试来获得通过；既有测试只按 Scope 点名的两处改。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Rework（返工第 1 轮，内核追加）

- 基线 `6ed821bde2f99860e7f83630a445f410dae047d7` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

## Rework（返工第 2 轮，内核追加）

- 基线 `c10e65ed5f0c904e6aea321f7b1d0f6dde4a31a2` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                    [33mwidth[39m=[32m"16"[39m
                  [36m>[39m
                    [36m<path[39m
                      [33md[39m=[32m"M18 6 6 18"[39m
                    [36m/>[39m
                    [36m<path[39m
                      [33md[39m=[32m"m6 6 12 12"[39m
                    [36m/>[39m
                  [36m</svg>[39m
                [36m</button>[39m
              [36m</span>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</body>[39m
    [36m</html>[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- true[39m
    [31m+ false[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m446:80[22m[39m
        [90m444| [39m
        [90m445| [39m    [35mawait[39m [34mwaitFor[39m(() [33m=>[39m {
        [90m446| [39m      [34mexpect[39m(calls[33m.[39mpostRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath [33m===[39m [32m'/api/v1/config/deci[39m…
        [90m   | [39m                                                                               [31m^[39m
        [90m447| [39m    })[33m;[39m
        [90m448| [39m    [35mawait[39m [34msettle[39m()[33m;[39m
    [90m [2m❯[22m runWithExpensiveErrorDiagnosticsDisabled node_modules/@testing-library/dom/dist/config.js:[2m47:12[22m[39m
    [90m [2m❯[22m checkCallback node_modules/@testing-library/dom/dist/wait-for.js:[2m124:77[22m[39m
    [90m [2m❯[22m Timeout.checkRealTimersCallback node_modules/@testing-library/dom/dist/wait-for.js:[2m118:16[22m[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m4 passed[39m[22m[90m (5)[39m
    [2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m60 passed[39m[22m[90m (63)[39m
    [2m   Start at [22m 19:32:32
    [2m   Duration [22m 3.65s[2m (transform 1.73s, setup 0ms, collect 4.69s, tests 2.99s, environment 1.67s, prepare 263ms)[22m

- V04：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                    [33mwidth[39m=[32m"16"[39m
                  [36m>[39m
                    [36m<path[39m
                      [33md[39m=[32m"M18 6 6 18"[39m
                    [36m/>[39m
                    [36m<path[39m
                      [33md[39m=[32m"m6 6 12 12"[39m
                    [36m/>[39m
                  [36m</svg>[39m
                [36m</button>[39m
              [36m</span>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</body>[39m
    [36m</html>[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- true[39m
    [31m+ false[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m446:80[22m[39m
        [90m444| [39m
        [90m445| [39m    [35mawait[39m [34mwaitFor[39m(() [33m=>[39m {
        [90m446| [39m      [34mexpect[39m(calls[33m.[39mpostRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath [33m===[39m [32m'/api/v1/config/deci[39m…
        [90m   | [39m                                                                               [31m^[39m
        [90m447| [39m    })[33m;[39m
        [90m448| [39m    [35mawait[39m [34msettle[39m()[33m;[39m
    [90m [2m❯[22m runWithExpensiveErrorDiagnosticsDisabled node_modules/@testing-library/dom/dist/config.js:[2m47:12[22m[39m
    [90m [2m❯[22m checkCallback node_modules/@testing-library/dom/dist/wait-for.js:[2m124:77[22m[39m
    [90m [2m❯[22m Timeout.checkRealTimersCallback node_modules/@testing-library/dom/dist/wait-for.js:[2m118:16[22m[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m213 passed[39m[22m[90m (214)[39m
    [2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m2195 passed[39m[22m[90m (2198)[39m
    [2m   Start at [22m 19:32:36
    [2m   Duration [22m 71.49s[2m (transform 3.33s, setup 0ms, collect 39.40s, tests 142.38s, environment 67.06s, prepare 10.15s)[22m

## Rework（返工第 3 轮，内核追加）

- 基线 `a77c579772d6f88e0b470586bca33f0178a63f1e` 是 attempt-004 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m getElementError node_modules/@testing-library/dom/dist/query-helpers.js:[2m20:35[22m[39m
    [90m [2m❯[22m getMultipleElementsFoundError node_modules/@testing-library/dom/dist/query-helpers.js:[2m23:10[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m55:13[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m145:19[22m[39m
        [90m143| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'正常'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m144| [39m    [90m// 凭据未录入 -> 未录入 + 前往凭据页配置[39m
        [90m145| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'未录入'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m146| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByRole[39m([32m'button'[39m[33m,[39m { name[33m:[39m [32m'前往凭据页配置'[39m }))[33m.[39m[34mtoB[39m…
        [90m147| [39m  })[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/jev-config-dialog.test.tsx[2m > [22mJEV 决策端配置对话框（t104）[2m > [22m点「重新检测」后再各发一次 GET /api/v1/config 与 GET /api/v1/secrets（总数各 2 次）
    [31m[1mAssertionError[22m: expected +0 to be 1 // Object.is equality[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- 1[39m
    [31m+ 0[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m187:73[22m[39m
        [90m185| [39m    [35mawait[39m [34msettle[39m()[33m;[39m
        [90m186| [39m
        [90m187| [39m    [34mexpect[39m(calls[33m.[39m[35mget[39m[33m.[39m[34mfilter[39m((c) [33m=>[39m c[33m.[39mpath [33m===[39m [32m'/api/v1/config'[39m)[33m.[39mlength…
        [90m   | [39m                                                                        [31m^[39m
        [90m188| [39m    [34mexpect[39m(calls[33m.[39m[35mget[39m[33m.[39m[34mfilter[39m((c) [33m=>[39m c[33m.[39mpath [33m===[39m [32m'/api/v1/secrets'[39m)[33m.[39mlengt…
        [90m189| [39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m4 passed[39m[22m[90m (5)[39m
    [2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m61 passed[39m[22m[90m (63)[39m
    [2m   Start at [22m 19:54:19
    [2m   Duration [22m 4.11s[2m (transform 1.99s, setup 0ms, collect 5.29s, tests 2.21s, environment 1.96s, prepare 280ms)[22m

- V04：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m getElementError node_modules/@testing-library/dom/dist/query-helpers.js:[2m20:35[22m[39m
    [90m [2m❯[22m getMultipleElementsFoundError node_modules/@testing-library/dom/dist/query-helpers.js:[2m23:10[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m55:13[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m145:19[22m[39m
        [90m143| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'正常'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m144| [39m    [90m// 凭据未录入 -> 未录入 + 前往凭据页配置[39m
        [90m145| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'未录入'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m146| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByRole[39m([32m'button'[39m[33m,[39m { name[33m:[39m [32m'前往凭据页配置'[39m }))[33m.[39m[34mtoB[39m…
        [90m147| [39m  })[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/jev-config-dialog.test.tsx[2m > [22mJEV 决策端配置对话框（t104）[2m > [22m点「重新检测」后再各发一次 GET /api/v1/config 与 GET /api/v1/secrets（总数各 2 次）
    [31m[1mAssertionError[22m: expected +0 to be 1 // Object.is equality[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- 1[39m
    [31m+ 0[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m187:73[22m[39m
        [90m185| [39m    [35mawait[39m [34msettle[39m()[33m;[39m
        [90m186| [39m
        [90m187| [39m    [34mexpect[39m(calls[33m.[39m[35mget[39m[33m.[39m[34mfilter[39m((c) [33m=>[39m c[33m.[39mpath [33m===[39m [32m'/api/v1/config'[39m)[33m.[39mlength…
        [90m   | [39m                                                                        [31m^[39m
        [90m188| [39m    [34mexpect[39m(calls[33m.[39m[35mget[39m[33m.[39m[34mfilter[39m((c) [33m=>[39m c[33m.[39mpath [33m===[39m [32m'/api/v1/secrets'[39m)[33m.[39mlengt…
        [90m189| [39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m213 passed[39m[22m[90m (214)[39m
    [2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m2196 passed[39m[22m[90m (2198)[39m
    [2m   Start at [22m 19:54:24
    [2m   Duration [22m 76.63s[2m (transform 3.79s, setup 0ms, collect 45.07s, tests 144.65s, environment 74.65s, prepare 11.53s)[22m

## Rework（返工第 4 轮，内核追加）

- 基线 `18b15f3679f95c37fe4147d78356ce5c57c36d71` 是 attempt-005 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

1. D08/第10节第1项：desktop/web/tests/jev-config-dialog.test.tsx 未渲染 RolesPage，未在 .tt-page__actions 中断言「JEV 决策端配置…」入口存在且 details.rl-advanced 默认折叠；孤立渲染 JevConfigAction 不能替代该要求。
2. D08/第10节：beginner-ux-overhaul.test.tsx 未补 QuickSetup 复选框默认 checked=true、默认 applyAllRoles 收到布尔 include_all_dispatcher=true、取消后不含该键的断言；r1-r4-desktop.test.tsx 未补「一键全部复用」默认/取消 include_all_dispatcher 断言，也未补 .tt-page__actions 的 JEV 入口断言。全文件检索均无对应关键词，原有 objectContaining({profile}) 断言仍在，不能证明新行为。
3. D02/D03/D04/D08：新测试断言不完整。重新检测未断言经过「正在检测环境…」及回应后更新；诊断未按500ms/1000ms推进并钉住轮询间隔，未覆盖 output+messages 逐行、data JSON、全空「（诊断没有输出）」分支；保存用例只断言 reload 被调用过，而第10节要求被调一次。请补精确断言，不删改或弱化既有断言。

## Rework（返工第 5 轮，内核追加）

- 基线 `60681ab60019fa8a5b51fc587ab2cbe6f4971d0e` 是 attempt-007 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    [31m[1mAssertionError[22m: expected false to be truthy[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- true[39m
    [31m+ false[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m323:74[22m[39m
        [90m321| [39m    [34mexpect[39m(jobPost[33m?.[39mbody)[33m.[39m[34mtoEqual[39m({ kind[33m:[39m [32m'doctor'[39m })[33m;[39m
        [90m322| [39m
        [90m323| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m   | [39m                                                                         [31m^[39m
        [90m324| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m325| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/4]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/jev-config-dialog.test.tsx[2m > [22mJEV 决策端配置对话框（t104）[2m > [22m运行中可「取消诊断」调 POST /api/v1/jobs/<id>/cancel 正文 {} 并显示「已取消」
    [31m[1mError[22m: Aborting after running 10000 timers, assuming an infinite loop![39m
    [36m [2m❯[22m src/writes/JevConfigDialog.tsx:[2m125:30[22m[39m
        [90m123| [39m    [35mif[39m (job [33m&&[39m (job[33m.[39mstate [33m===[39m [32m'queued'[39m [33m||[39m job[33m.[39mstate [33m===[39m [32m'running'[39m)) {
        [90m124| [39m      [35mconst[39m jobId [33m=[39m job[33m.[39mid[33m;[39m
        [90m125| [39m      pollTimerRef[33m.[39mcurrent [33m=[39m [34msetInterval[39m(() [33m=>[39m {
        [90m   | [39m                             [31m^[39m
        [90m126| [39m        [35mif[39m ([33m![39maliveRef[33m.[39mcurrent) [35mreturn[39m[33m;[39m
        [90m127| [39m        [34mgetJob[39m(jobId)[33m.[39m[34mthen[39m((reply) [33m=>[39m {
    [90m [2m❯[22m commitHookEffectListMount node_modules/react-dom/cjs/react-dom.development.js:[2m23189:26[22m[39m
    [90m [2m❯[22m commitPassiveMountOnFiber node_modules/react-dom/cjs/react-dom.development.js:[2m24970:11[22m[39m
    [90m [2m❯[22m commitPassiveMountEffects_complete node_modules/react-dom/cjs/react-dom.development.js:[2m24930:9[22m[39m
    [90m [2m❯[22m commitPassiveMountEffects_begin node_modules/react-dom/cjs/react-dom.development.js:[2m24917:7[22m[39m
    [90m [2m❯[22m commitPassiveMountEffects node_modules/react-dom/cjs/react-dom.development.js:[2m24905:3[22m[39m
    [90m [2m❯[22m flushPassiveEffectsImpl node_modules/react-dom/cjs/react-dom.development.js:[2m27078:3[22m[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (5)[39m
    [2m      Tests [22m [1m[31m4 failed[39m[22m[2m | [22m[1m[32m60 passed[39m[22m[90m (64)[39m
    [2m   Start at [22m 21:42:38
    [2m   Duration [22m 11.58s[2m (transform 10.31s, setup 0ms, collect 18.29s, tests 8.71s, environment 3.06s, prepare 464ms)[22m

- V04：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    [31m[1mAssertionError[22m: expected false to be truthy[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- true[39m
    [31m+ false[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m323:74[22m[39m
        [90m321| [39m    [34mexpect[39m(jobPost[33m?.[39mbody)[33m.[39m[34mtoEqual[39m({ kind[33m:[39m [32m'doctor'[39m })[33m;[39m
        [90m322| [39m
        [90m323| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m   | [39m                                                                         [31m^[39m
        [90m324| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m325| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/4]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/jev-config-dialog.test.tsx[2m > [22mJEV 决策端配置对话框（t104）[2m > [22m运行中可「取消诊断」调 POST /api/v1/jobs/<id>/cancel 正文 {} 并显示「已取消」
    [31m[1mError[22m: Aborting after running 10000 timers, assuming an infinite loop![39m
    [36m [2m❯[22m src/writes/JevConfigDialog.tsx:[2m125:30[22m[39m
        [90m123| [39m    [35mif[39m (job [33m&&[39m (job[33m.[39mstate [33m===[39m [32m'queued'[39m [33m||[39m job[33m.[39mstate [33m===[39m [32m'running'[39m)) {
        [90m124| [39m      [35mconst[39m jobId [33m=[39m job[33m.[39mid[33m;[39m
        [90m125| [39m      pollTimerRef[33m.[39mcurrent [33m=[39m [34msetInterval[39m(() [33m=>[39m {
        [90m   | [39m                             [31m^[39m
        [90m126| [39m        [35mif[39m ([33m![39maliveRef[33m.[39mcurrent) [35mreturn[39m[33m;[39m
        [90m127| [39m        [34mgetJob[39m(jobId)[33m.[39m[34mthen[39m((reply) [33m=>[39m {
    [90m [2m❯[22m commitHookEffectListMount node_modules/react-dom/cjs/react-dom.development.js:[2m23189:26[22m[39m
    [90m [2m❯[22m commitPassiveMountOnFiber node_modules/react-dom/cjs/react-dom.development.js:[2m24970:11[22m[39m
    [90m [2m❯[22m commitPassiveMountEffects_complete node_modules/react-dom/cjs/react-dom.development.js:[2m24930:9[22m[39m
    [90m [2m❯[22m commitPassiveMountEffects_begin node_modules/react-dom/cjs/react-dom.development.js:[2m24917:7[22m[39m
    [90m [2m❯[22m commitPassiveMountEffects node_modules/react-dom/cjs/react-dom.development.js:[2m24905:3[22m[39m
    [90m [2m❯[22m flushPassiveEffectsImpl node_modules/react-dom/cjs/react-dom.development.js:[2m27078:3[22m[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/4]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m212 passed[39m[22m[90m (214)[39m
    [2m      Tests [22m [1m[31m4 failed[39m[22m[2m | [22m[1m[32m2195 passed[39m[22m[90m (2199)[39m
    [2m   Start at [22m 21:42:51
    [2m   Duration [22m 119.37s[2m (transform 15.05s, setup 0ms, collect 83.02s, tests 174.88s, environment 141.52s, prepare 18.98s)[22m

## Rework（返工第 6 轮，内核追加）

- 基线 `3cb24b628fc86c96252533e9423184a3dd1d0695` 是 attempt-008 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

        [90m 68| [39m  [35mconst[39m totalRoles [33m=[39m activePreset [33m?[39m activePreset[33m.[39mroles[33m.[39mlength [33m:[39m [34m0[39m[33m;[39m
        [90m 69| [39m  [35mconst[39m hubCount [33m=[39m data[33m.[39mhub[33m.[39mok [33m&&[39m data[33m.[39mhub[33m.[39mdata [33m?[39m data[33m.[39mhub[33m.[39mdata[33m.[39mposts[33m.[39m…
        [90m   | [39m                                                                      [31m^[39m
        [90m 70| [39m  [35mreturn[39m (
        [90m 71| [39m    [33m<[39m[33mdiv[39m [33mclassName[39m[33m=[39m[32m"rl"[39m [33mdata-page[39m[33m=[39m[32m"roles"[39m[33m>[39m
    [90m [2m❯[22m renderWithHooks node_modules/react-dom/cjs/react-dom.development.js:[2m15486:18[22m[39m
    [90m [2m❯[22m mountIndeterminateComponent node_modules/react-dom/cjs/react-dom.development.js:[2m20103:13[22m[39m
    [90m [2m❯[22m beginWork node_modules/react-dom/cjs/react-dom.development.js:[2m21626:16[22m[39m
    [90m [2m❯[22m beginWork$1 node_modules/react-dom/cjs/react-dom.development.js:[2m27465:14[22m[39m
    [90m [2m❯[22m performUnitOfWork node_modules/react-dom/cjs/react-dom.development.js:[2m26599:12[22m[39m
    [90m [2m❯[22m workLoopSync node_modules/react-dom/cjs/react-dom.development.js:[2m26505:5[22m[39m
    [90m [2m❯[22m renderRootSync node_modules/react-dom/cjs/react-dom.development.js:[2m26473:7[22m[39m
    [90m [2m❯[22m recoverFromConcurrentError node_modules/react-dom/cjs/react-dom.development.js:[2m25889:20[22m[39m
    [90m [2m❯[22m performConcurrentWorkOnRoot node_modules/react-dom/cjs/react-dom.development.js:[2m25789:22[22m[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/3]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/jev-config-dialog.test.tsx[2m > [22mJEV 决策端配置对话框（t104）[2m > [22m点「运行环境诊断」发 POST /api/v1/jobs 正文恰 { kind: "doctor" }，500ms 轮询到终态显示「通过」与输出摘要
    [31m[1mAssertionError[22m: expected false to be truthy[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- true[39m
    [31m+ false[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m323:74[22m[39m
        [90m321| [39m    [34mexpect[39m(jobPost[33m?.[39mbody)[33m.[39m[34mtoEqual[39m({ kind[33m:[39m [32m'doctor'[39m })[33m;[39m
        [90m322| [39m
        [90m323| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m   | [39m                                                                         [31m^[39m
        [90m324| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m325| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (5)[39m
    [2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m61 passed[39m[22m[90m (64)[39m
    [2m   Start at [22m 22:09:12
    [2m   Duration [22m 4.78s[2m (transform 2.26s, setup 0ms, collect 6.36s, tests 2.71s, environment 2.07s, prepare 325ms)[22m

- V04：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

        [90m 68| [39m  [35mconst[39m totalRoles [33m=[39m activePreset [33m?[39m activePreset[33m.[39mroles[33m.[39mlength [33m:[39m [34m0[39m[33m;[39m
        [90m 69| [39m  [35mconst[39m hubCount [33m=[39m data[33m.[39mhub[33m.[39mok [33m&&[39m data[33m.[39mhub[33m.[39mdata [33m?[39m data[33m.[39mhub[33m.[39mdata[33m.[39mposts[33m.[39m…
        [90m   | [39m                                                                      [31m^[39m
        [90m 70| [39m  [35mreturn[39m (
        [90m 71| [39m    [33m<[39m[33mdiv[39m [33mclassName[39m[33m=[39m[32m"rl"[39m [33mdata-page[39m[33m=[39m[32m"roles"[39m[33m>[39m
    [90m [2m❯[22m renderWithHooks node_modules/react-dom/cjs/react-dom.development.js:[2m15486:18[22m[39m
    [90m [2m❯[22m mountIndeterminateComponent node_modules/react-dom/cjs/react-dom.development.js:[2m20103:13[22m[39m
    [90m [2m❯[22m beginWork node_modules/react-dom/cjs/react-dom.development.js:[2m21626:16[22m[39m
    [90m [2m❯[22m beginWork$1 node_modules/react-dom/cjs/react-dom.development.js:[2m27465:14[22m[39m
    [90m [2m❯[22m performUnitOfWork node_modules/react-dom/cjs/react-dom.development.js:[2m26599:12[22m[39m
    [90m [2m❯[22m workLoopSync node_modules/react-dom/cjs/react-dom.development.js:[2m26505:5[22m[39m
    [90m [2m❯[22m renderRootSync node_modules/react-dom/cjs/react-dom.development.js:[2m26473:7[22m[39m
    [90m [2m❯[22m recoverFromConcurrentError node_modules/react-dom/cjs/react-dom.development.js:[2m25889:20[22m[39m
    [90m [2m❯[22m performConcurrentWorkOnRoot node_modules/react-dom/cjs/react-dom.development.js:[2m25789:22[22m[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/3]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/jev-config-dialog.test.tsx[2m > [22mJEV 决策端配置对话框（t104）[2m > [22m点「运行环境诊断」发 POST /api/v1/jobs 正文恰 { kind: "doctor" }，500ms 轮询到终态显示「通过」与输出摘要
    [31m[1mAssertionError[22m: expected false to be truthy[39m
    
    [32m- Expected[39m
    [31m+ Received[39m
    
    [32m- true[39m
    [31m+ false[39m
    
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m323:74[22m[39m
        [90m321| [39m    [34mexpect[39m(jobPost[33m?.[39mbody)[33m.[39m[34mtoEqual[39m({ kind[33m:[39m [32m'doctor'[39m })[33m;[39m
        [90m322| [39m
        [90m323| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m   | [39m                                                                         [31m^[39m
        [90m324| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m325| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m212 passed[39m[22m[90m (214)[39m
    [2m      Tests [22m [1m[31m3 failed[39m[22m[2m | [22m[1m[32m2196 passed[39m[22m[90m (2199)[39m
    [2m   Start at [22m 22:09:17
    [2m   Duration [22m 86.77s[2m (transform 4.34s, setup 0ms, collect 55.11s, tests 151.13s, environment 91.48s, prepare 14.18s)[22m

## Rework（返工第 7 轮，内核追加）

- 基线 `8ebce8c0014ba3e9cf42732ff8a091e74e85a713` 是 attempt-010 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                  [33mclass[39m=[32m"tt-btn tt-btn--primary tt-btn--md"[39m
                  [33mdata-size[39m=[32m"md"[39m
                  [33mdata-variant[39m=[32m"primary"[39m
                  [33mtype[39m=[32m"button"[39m
                [36m>[39m
                  [0m保存配置[0m
                [36m</button>[39m
              [36m</div>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</div>[39m
      [36m<div[39m
        [33mclass[39m=[32m"tt-app"[39m
      [36m>[39m
        [36m<div[39m
          [33maria-live[39m=[32m"polite"[39m
          [33mclass[39m=[32m"tt-toast-region"[39m
          [33mrole[39m=[32m"status"[39m
        [36m/>[39m
      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m76:38[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m52:17[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m336:19[22m[39m
        [90m334| [39m
        [90m335| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m336| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m337| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m338| [39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (5)[39m
    [2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m62 passed[39m[22m[90m (64)[39m
    [2m   Start at [22m 23:15:33
    [2m   Duration [22m 4.62s[2m (transform 2.30s, setup 0ms, collect 6.34s, tests 2.66s, environment 2.10s, prepare 332ms)[22m

- V04：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                  [33mclass[39m=[32m"tt-btn tt-btn--primary tt-btn--md"[39m
                  [33mdata-size[39m=[32m"md"[39m
                  [33mdata-variant[39m=[32m"primary"[39m
                  [33mtype[39m=[32m"button"[39m
                [36m>[39m
                  [0m保存配置[0m
                [36m</button>[39m
              [36m</div>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</div>[39m
      [36m<div[39m
        [33mclass[39m=[32m"tt-app"[39m
      [36m>[39m
        [36m<div[39m
          [33maria-live[39m=[32m"polite"[39m
          [33mclass[39m=[32m"tt-toast-region"[39m
          [33mrole[39m=[32m"status"[39m
        [36m/>[39m
      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m76:38[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m52:17[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m336:19[22m[39m
        [90m334| [39m
        [90m335| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m336| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m337| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m338| [39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m212 passed[39m[22m[90m (214)[39m
    [2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m2197 passed[39m[22m[90m (2199)[39m
    [2m   Start at [22m 23:15:38
    [2m   Duration [22m 82.68s[2m (transform 4.27s, setup 0ms, collect 52.84s, tests 148.97s, environment 83.41s, prepare 13.06s)[22m

## Rework（返工第 8 轮，内核追加）

- 基线 `8ebce8c0014ba3e9cf42732ff8a091e74e85a713` 是 attempt-014 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                  [33mclass[39m=[32m"tt-btn tt-btn--primary tt-btn--md"[39m
                  [33mdata-size[39m=[32m"md"[39m
                  [33mdata-variant[39m=[32m"primary"[39m
                  [33mtype[39m=[32m"button"[39m
                [36m>[39m
                  [0m保存配置[0m
                [36m</button>[39m
              [36m</div>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</div>[39m
      [36m<div[39m
        [33mclass[39m=[32m"tt-app"[39m
      [36m>[39m
        [36m<div[39m
          [33maria-live[39m=[32m"polite"[39m
          [33mclass[39m=[32m"tt-toast-region"[39m
          [33mrole[39m=[32m"status"[39m
        [36m/>[39m
      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m76:38[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m52:17[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m336:19[22m[39m
        [90m334| [39m
        [90m335| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m336| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m337| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m338| [39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m3 passed[39m[22m[90m (5)[39m
    [2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m62 passed[39m[22m[90m (64)[39m
    [2m   Start at [22m 00:04:22
    [2m   Duration [22m 5.78s[2m (transform 3.08s, setup 0ms, collect 7.97s, tests 3.37s, environment 2.55s, prepare 431ms)[22m

- V04：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                  [33mclass[39m=[32m"tt-btn tt-btn--primary tt-btn--md"[39m
                  [33mdata-size[39m=[32m"md"[39m
                  [33mdata-variant[39m=[32m"primary"[39m
                  [33mtype[39m=[32m"button"[39m
                [36m>[39m
                  [0m保存配置[0m
                [36m</button>[39m
              [36m</div>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</div>[39m
      [36m<div[39m
        [33mclass[39m=[32m"tt-app"[39m
      [36m>[39m
        [36m<div[39m
          [33maria-live[39m=[32m"polite"[39m
          [33mclass[39m=[32m"tt-toast-region"[39m
          [33mrole[39m=[32m"status"[39m
        [36m/>[39m
      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m76:38[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m52:17[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m336:19[22m[39m
        [90m334| [39m
        [90m335| [39m    [34mexpect[39m(calls[33m.[39mgetRaw[33m.[39m[34msome[39m((c) [33m=>[39m c[33m.[39mpath[33m.[39m[34mstartsWith[39m([32m'/api/v1/jobs/'[39m)…
        [90m336| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m337| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'诊断完成，所有检查通过'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m338| [39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m212 passed[39m[22m[90m (214)[39m
    [2m      Tests [22m [1m[31m2 failed[39m[22m[2m | [22m[1m[32m2197 passed[39m[22m[90m (2199)[39m
    [2m   Start at [22m 00:04:29
    [2m   Duration [22m 98.36s[2m (transform 4.73s, setup 0ms, collect 67.88s, tests 159.44s, environment 109.07s, prepare 17.33s)[22m

## Rework（返工第 8 轮，内核追加）

- 基线 `a4e9b7fdcf141e53ccd2c1d7d37f5f8feeaf74f9` 是 attempt-015 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

1. D08/第10节：beginner-ux-overhaul.test.tsx 与 r1-r4-desktop.test.tsx 仍未补取消勾选后再次应用、断言 applyAllRoles 第一个参数不含 include_all_dispatcher（或 false/undefined）的回归用例；现有默认勾选、布尔 true 与 JEV 入口断言保留。
2. D02/D04/D08/第10节：重新检测未让第二次回应提供可区分的清单值并断言回应后更新；诊断成功用例未在500ms/1000ms后分别断言job GET次数，未覆盖 output+messages 逐行、二者空时 data JSON、全空「（诊断没有输出）」分支。保存 reload 一次已补齐，不再重复列为阻塞。

## Rework（返工第 9 轮，内核追加）

- 基线 `38163468607c2e11792662e8c4b415e57db0689b` 是 attempt-016 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V03：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                  [33mdata-size[39m=[32m"md"[39m
                  [33mdata-variant[39m=[32m"primary"[39m
                  [33mtype[39m=[32m"button"[39m
                [36m>[39m
                  [0m保存配置[0m
                [36m</button>[39m
              [36m</div>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</div>[39m
      [36m<div[39m
        [33mclass[39m=[32m"tt-app"[39m
      [36m>[39m
        [36m<div[39m
          [33maria-live[39m=[32m"polite"[39m
          [33mclass[39m=[32m"tt-toast-region"[39m
          [33mrole[39m=[32m"status"[39m
        [36m/>[39m
      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m getElementError node_modules/@testing-library/dom/dist/query-helpers.js:[2m20:35[22m[39m
    [90m [2m❯[22m getMultipleElementsFoundError node_modules/@testing-library/dom/dist/query-helpers.js:[2m23:10[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m55:13[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m800:19[22m[39m
        [90m798| [39m
        [90m799| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'没有停用标记'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m800| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'正常'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m801| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'jev-model-v2'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m802| [39m  })[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m4 passed[39m[22m[90m (5)[39m
    [2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m67 passed[39m[22m[90m (68)[39m
    [2m   Start at [22m 00:47:52
    [2m   Duration [22m 4.73s[2m (transform 2.27s, setup 0ms, collect 6.26s, tests 2.85s, environment 2.06s, prepare 355ms)[22m

- V04：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

                  [33mdata-size[39m=[32m"md"[39m
                  [33mdata-variant[39m=[32m"primary"[39m
                  [33mtype[39m=[32m"button"[39m
                [36m>[39m
                  [0m保存配置[0m
                [36m</button>[39m
              [36m</div>[39m
            [36m</div>[39m
          [36m</div>[39m
        [36m</div>[39m
      [36m</div>[39m
      [36m<div[39m
        [33mclass[39m=[32m"tt-app"[39m
      [36m>[39m
        [36m<div[39m
          [33maria-live[39m=[32m"polite"[39m
          [33mclass[39m=[32m"tt-toast-region"[39m
          [33mrole[39m=[32m"status"[39m
        [36m/>[39m
      [36m</div>[39m
    [36m</body>[39m
    [90m [2m❯[22m Object.getElementError node_modules/@testing-library/dom/dist/config.js:[2m37:19[22m[39m
    [90m [2m❯[22m getElementError node_modules/@testing-library/dom/dist/query-helpers.js:[2m20:35[22m[39m
    [90m [2m❯[22m getMultipleElementsFoundError node_modules/@testing-library/dom/dist/query-helpers.js:[2m23:10[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m55:13[22m[39m
    [90m [2m❯[22m node_modules/@testing-library/dom/dist/query-helpers.js:[2m95:19[22m[39m
    [36m [2m❯[22m tests/jev-config-dialog.test.tsx:[2m800:19[22m[39m
        [90m798| [39m
        [90m799| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'没有停用标记'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m800| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'正常'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m   | [39m                  [31m^[39m
        [90m801| [39m    [34mexpect[39m(screen[33m.[39m[34mgetByText[39m([32m'jev-model-v2'[39m))[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
        [90m802| [39m  })[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m213 passed[39m[22m[90m (214)[39m
    [2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m2202 passed[39m[22m[90m (2203)[39m
    [2m   Start at [22m 00:47:57
    [2m   Duration [22m 84.90s[2m (transform 4.33s, setup 0ms, collect 54.50s, tests 151.15s, environment 87.39s, prepare 13.53s)[22m
