# TASK: t066-desktop-attempt-notify

<!-- 合同端 contract-glm，2026-11-20。基线 e6085f085c（T063 已结项后的末端）。
     规划报告 T066-1-plan 是在旧基线 9da7f2a3 上写的；本合同的路径、接口与断言逐条在新基线上核对过，
     核对结果写在「Repository facts」与「事实核对表」里。 -->

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: ecad6ee5d6425b0fa6ff9b3e7643559847e6332e
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
真实模式的服务窗口里，attempt 的状态按规则变化、而且窗口没有焦点时，前端经宿主弹一条系统通知：状态变成待验收（NEEDS_REVIEW）弹 `awaiting-review`；状态从进行中的四个状态（PREPARING / PREPARED / RUNNING / COLLECTING）离开、且新状态既不在这四个里也不是 NEEDS_REVIEW 时，弹 `attempt-finished`。

## Non-goals
- 托盘；点通知把窗口带到前面；通知开关与设置项；通知里带任务名或 attempt 号（外壳那两条固定文案不改）。
- 服务端推送新的事件类型。
- 改外壳（`desktop/shell/**`）、改服务（`ts/**`）、加依赖、改 README、改 `desktop/web/package.json`。
- 通知历史、通知队列、跨窗口去重、通知去重集合（只在当前窗口按「最近一次见到的状态」去重）。
- 改任何既有测试文件；退役任何既有门禁断言。

## Repository facts

### 入口与调用关系（新基线 e6085f085c 上逐条读过）
- `desktop/web/src/live/hostSettings.ts`：全前端唯一读 `window.themisHost` 的地方；`hostBridge()` 用类型断言取值（不写 `declare global`）。现有导出：`HostEnvelope`（`ok?` / `reason?` / `value?: { theme: string; density: string }`）、`hostHasOpenSettings()`、`hostOpenSettings()`，以及 T063 刚落地的 `hostGetAppearance()`、`hostOnAppearance(listener)`、`hostSaveTheme(pref)`。
- `desktop/web/src/live/mode.ts`：`liveModeIsReal()` 读构建期常量 `__THEMIS_LIVE_MODE__`，等于 `themis-live-real` 才是真；dev server 与 vitest 走夹具模式，恒为假。
- `desktop/web/src/live/events.ts`：导出单例 `liveEvents`（`subscribe(listener)`、`getStatus()`、`getReconnectCount()`）与 `setEventStreamFactoryForTests(factory)`。夹具模式下 `subscribe` 是空操作（不登记监听者、不建流、不排计时器）、`getStatus()` 恒回 `null`；真实模式下 `onSnapshot` / `onUpdate` 只在信封 `ok` 为真且 data 非 null 时更新 status 并通知订阅者（`ok:false` 的推送不更新 status，订阅者也收不到变化）；最后一个订阅者退订时关流。
- `desktop/web/src/App.tsx`：根组件 `App` 按 `useShellWindowRoute()` 的结果渲染 `ShellWindow`（首启页、服务状态页）或 `ServiceApp`；`ServiceApp` 里现有四个 `useEffect`（快捷键、`document.title`、真实模式取 meta、外壳级 `getStatus` 计数）。T063 落地的懒初值、外观订阅与 `useLayoutEffect` 都在，本片不碰。
- `desktop/web/src/api.ts:173`：`StatusRow = (typeof statusJson)[number]`；`desktop/web/src/mock/status.json` 每行的 `attempt`（形如 `ui-readonly-api/attempt-001`）与 `state`（形如 `RUNNING`、`NEEDS_REVIEW`）都是字符串。
- `desktop/web/src/domain/attemptStates.ts`：17 个已知状态，含 `PREPARING`、`PREPARED`、`RUNNING`、`COLLECTING`、`NEEDS_REVIEW`。
- 外壳一侧（本片只读，一个字不改）：`desktop/shell/preload.js:16,21` 用 `exposeInMainWorld("themisHost", …)` 暴露宿主，其中 `notify: (kind) => ipcRenderer.invoke("themis-host:notify", kind)`；`desktop/shell/src/host.js:153-157` 的 `notify(kind)` 只认两个 kind，其余回 `{ ok: false, reason: "bad-kind" }`；`desktop/shell/src/hostcheck.js:24-27` 的文案表是 `attempt-finished`（"attempt 已结束"）与 `awaiting-review`（"有 attempt 等待验收"）。
- 外壳页窗口没有宿主：`desktop/shell/shell-preload.js` 只暴露 `window.themisShell`；设置窗口地址是 `themis-shell://app/index.html#/settings`（`desktop/shell/src/shellprotocol.js:12`），而 `desktop/web/src/shellpages/shellWindowRoute.ts:18-24` 的 `parseShellWindow` 只认 `first-run` 与 `service-status` —— 所以设置窗口挂的是 `ServiceApp`，启动门槛必须挡住它。

### 门禁与既有测试（钉住本片不许碰的地方）
- `tests/test_gate_t034_baseline.py:106`：`APP_FORBIDDEN` 含 `\bthemisHost\b`、`\bdeclare\s+global\b`、`\blocalStorage\b`、`\bsessionStorage\b`、`window.open`、`window.confirm`、`themisShell`（子串）、`ServerIcon`；:228-241（S04）另要求 `App.tsx` 里不出现 `\bliveClient\b`；:340-366（S12）用 `strip_ts_comments` 后的原文扫 `App.tsx`。
- `tests/test_gate_t063_baseline.py:355-389`（S05）：`hostSettings.ts` 要有 `export function hostGetAppearance` / `export function hostOnAppearance` / `export function hostSaveTheme` 与 `HostEnvelope.value?`；旧记号 `hostOpenSettings`、`hostHasOpenSettings`、`themisHost`、`openSettings` 与 `typeof x !== 'function'` 照旧；不许 `declare global`、不许读 `window.themisShell`、不许 import api。**它不清点导出个数**，所以本片加两个导出与一个 `notify?` 成员不违反它。
- `tests/test_gate_t060_baseline.py:428-440`（S06）：`hostSettings.ts` 要留 `hostOpenSettings`、`themisHost`、`openSettings`；不许 `declare global`、不许读 `window.themisShell`、不许 import api。
- `tests/test_gate_t036_baseline.py:78,129`：`NEW_SOURCE_FILES` 只是 `live/events.ts` 与 `live/useLiveStatus.ts` 两个具名文件；没有清点 `src/live/` 目录的断言。:960-1090（PROBE_PAGES）：真实模式（`vi.mock('../src/live/mode')` 把 `liveModeIsReal` 置真）渲染 `App`，注入了假流工厂，但**不装** `window.themisHost`。
- `desktop/web/tests/live-pages-live.test.tsx`：同样把真实模式置真并渲染 `App`，也不装 `window.themisHost`。
- `tests/test_gate_t032_baseline.py:117-128`（`UNTOUCHED_REL`）：只含 shellpages 的八个文件与 `desktop/web/vite.config.ts`、`desktop/web/scripts/check-live-build.mjs`，不含本片要动的任何文件。
- `desktop/web/tests/page-app.test.tsx:91` 与 `desktop/web/tests/readonly2-app.test.tsx:106` 的「写入口个数（过渡）」：数的是夹具模式下各页的写按钮个数；本片不加写入口，不受影响。
- `tests/test_gate_t009_baseline.py:773` 与 `tests/test_gate_t011_baseline.py:2992`：注入词到处都不许有；四个浏览器网络接口名只有 `src/live/` 里有才许有。本片的新文件在 `src/live/`，且不写注入词、不写网络接口名。

### 工具链与锁文件
- `desktop/web/package.json`：`test` = `vitest run`；`build` = `tsc --noEmit && vite build`；`typecheck` = `tsc --noEmit`；`check:contract` = `node scripts/token-contract.mjs`（成功时打印「契约检查：通过，无违规。」）。
- `desktop/web/package.json` 依赖：`react` 18.3.1、`react-dom` 18.3.1、`vitest` 2.1.8、`jsdom` 25.0.1、`typescript` 5.6.3、`vite` 5.4.11、`@testing-library/react` 16.1.0。不加依赖、不改锁文件、不改 `package.json`。
- 仓库外事实（内核已核实，本合同按它写）：jsdom 25.0.1 不提供 `EventSource`（`node_modules/jsdom/lib/jsdom/living/interfaces.js` 里搜不到），真实模式下不注入流工厂就建流会抛 `ReferenceError`；jsdom 25.0.1 的 `document.hasFocus()` 返回 `Boolean(this._lastFocusedElement)`，测试里没有元素获得过焦点时恒为 `false`，所以焦点要用 `vi.spyOn(document, 'hasFocus')` 明确设定。

### 事实核对表（规划报告第 5 节 A1–A7 → 新基线上的实际事实）
| 规划假设 | 新基线上的实际事实 | 本片的处置 |
|---|---|---|
| A1 T063 落地后 `hostSettings.ts` 仍以 `hostBridge()` 为唯一读取点、App 的 `ServiceApp` 可加 effect | 成立：`hostSettings.ts` 已有外观三函数与 `HostEnvelope.value?`；`App.tsx` 的 `ServiceApp` 存在，已有四个 `useEffect`，加第五个不违反任何断言 | 按规划做：`hostSettings.ts` 加 `notify?` 与两个导出，`ServiceApp` 里加一个 `useEffect` |
| A2 没有门禁清点 hostSettings 导出集合、清点 `src/live/` 文件、钉死 ServiceApp 的 useEffect 个数 | 成立：T060 S06 与 T063 S05 只按记号查；T034 S04 只查 `liveClient` 不出现；没有清点 `src/live/` 文件的断言 | 允许新增文件与新增导出 |
| A3 设置外壳窗口挂 ServiceApp 且没有 themisHost | 成立（`shellprotocol.js:12` + `shellWindowRoute.ts:18-24` + `shell-preload.js` 只暴露 themisShell） | 启动门槛必须挡它：不订阅、不建流 |
| A4 真实模式渲染 App 的既有测试都不装 `themisHost.notify` | 成立（T036 PROBE_PAGES、`live-pages-live.test.tsx`） | 按门槛，既有测试行为一字不变 |
| A5 同一个 attempt id 不会从 NEEDS_REVIEW 回到进行中状态 | 成立：`ts/packages/dispatcher/src/prepare.ts:80-101` 的 `allocateAttempt` 每次 prepare 新分配 `attempt-NNN`（编号只增不减）；`ts/packages/dispatcher/src/evidence.ts:22-26` 的 `TERMINAL_STATES` 含 `NEEDS_REVIEW`；`ts/packages/dispatcher/src/attempt-commands.ts:75` 的 `ENDED_NOT_INTEGRATED` 说明 NEEDS_REVIEW 之后只能走 mark（INTEGRATED / ABANDONED / SUPERSEDED） | 去重只按「最近一次见到的状态」比，不加集合；不额外处理来回变的情况 |
| A6 过渡断言一条都不推翻 | 成立（见上面的门禁清单：`t032` 的 `UNTOUCHED_REL`、`t034` S04/S12、`t060` S06、`t063` S05/S06、`page-app.test.tsx:91`、`readonly2-app.test.tsx:106`） | 允许修改的文件只有四个（两个新、两个改），既有测试文件与门禁文件一个都不许改 |
| A7 `StatusRow.attempt` 与 `state` 都是字符串，`PREPARED` 是合法状态 | 成立（`api.ts:173`、`mock/status.json`、`domain/attemptStates.ts`） | `attempt` 或 `state` 不是字符串的行跳过 |

- 基线检查：本回合逐条读了上面列出的文件与行号（`desktop/web/src/live/{hostSettings,mode,events}.ts`、`desktop/web/src/App.tsx`、`desktop/web/src/api.ts`、`desktop/web/src/mock/status.json`、`desktop/web/src/domain/attemptStates.ts`、`desktop/web/src/shellpages/shellWindowRoute.ts`、`desktop/web/package.json`、`desktop/shell/preload.js`、`desktop/shell/shell-preload.js`、`desktop/shell/src/{host.js,hostcheck.js,shellprotocol.js}`、门禁 `t009/t011/t032/t034/t036/t060/t063`、既有用例 `live-pages-live.test.tsx`、`page-app.test.tsx`、`readonly2-app.test.tsx`、调度器源码 `ts/packages/dispatcher/src/{prepare.ts,evidence.ts,attempt-commands.ts}`）。整套检查在基线上的结果由内核在执行之前跑过并记入「基线检查记录」，执行端不必再跑一遍。

## Scope
- allowed_modified_files:
  - desktop/web/src/live/hostSettings.ts
  - desktop/web/src/App.tsx
  - desktop/web/src/live/attemptNotices.ts
  - desktop/web/tests/attempt-notices.test.tsx
- allowed_new_files:
  - desktop/web/src/live/attemptNotices.ts
  - desktop/web/tests/attempt-notices*.test.ts
  - desktop/web/tests/attempt-notices*.test.tsx
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t066_*.py, desktop/shell/**, ts/**, desktop/web/package.json, desktop/web/package-lock.json, desktop/web/vite.config.ts, desktop/web/scripts/**, desktop/web/src/api.ts, desktop/web/src/mock/**, desktop/web/src/domain/**, desktop/web/src/shellpages/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- 既有测试文件（`desktop/web/tests/` 里除上面两个新文件以外的）与 `tests/` 下的门禁基准文件一个都不许改；门禁基准文件由门禁端写，执行端不许碰。

## Behavior contract

### 正常输入

1. **`desktop/web/src/live/hostSettings.ts` 新增**（沿用现有 `hostBridge()` 类型断言写法；既有导出与记号一行不动；不写 `declare global`、不读 `window.themisShell`、不 import api）：
   - `HostBridge` 接口加一个成员：`notify?: (kind: string) => Promise<HostEnvelope> | HostEnvelope;`
   - `export type NoticeKind = 'attempt-finished' | 'awaiting-review';`
   - `export function hostHasNotify(): boolean;` —— 只判断 `hostBridge()?.notify` 是不是函数（`typeof … !== 'function'` 的老口径），**只判断、不调用**。
   - `export function hostNotify(kind: NoticeKind): Promise<HostEnvelope> | null;` —— `notify` 是函数才调；**只转交 `kind` 一个实参**；信封原样交回（不拆、不改字段）；没有这个能力回 `null`；调用同步抛错回 `null`；返回的 Promise 原样交回调用方（不吞拒绝，吞拒绝是调用方 `attemptNotices.ts` 的事）。

2. **新文件 `desktop/web/src/live/attemptNotices.ts`**：只导出 `export function startAttemptNotices(): () => void`。
   - **启动门槛**：`liveModeIsReal()` 为真**且** `hostHasNotify()` 为真，才订阅 `liveEvents`；否则一个订阅都不建（不读 `getStatus`、不建流、不排计时器、不调宿主），返回一个空停止函数（`() => {}`）。能力在启动时判一次。
   - **记录**：`Map<string, string>`（键 = StatusRow 的 `attempt`，值 = `state`），外加一个「已经拿到第一份 status」的标记。
   - **第一份**：启动时先读一次 `liveEvents.getStatus()`；非 null 就当作第一份，只记下来、不发通知。启动时读到 null，则第一份由订阅回调带来，同样只记不发、不比较。
   - **每次回调**：读 `liveEvents.getStatus()`；为 null 不处理、不清记录。逐行处理：`attempt` 或 `state` 不是字符串的行跳过。
   - **判定（只看已记下来的 attempt）**：
     - `prev === next`：不算变化，不发。
     - `next === 'NEEDS_REVIEW'`：发 `awaiting-review`。
     - `prev` 属于 `{PREPARING, PREPARED, RUNNING, COLLECTING}`，且 `next` 不在这个集合里、也不是 `NEEDS_REVIEW`：发 `attempt-finished`。
     - 其余情况不发：四个进行中状态之间互变不发；中途第一次出现的 attempt 只记不发；不是从进行中状态离开的也不发。
   - **去重**：按「最近一次见到的状态」比。推送里状态没变就不算变化，所以同一个新状态只发一次；**每次判定后都更新记录**（含被焦点压下的那次），焦点离开后不补发。status 里暂时缺了的 attempt 不删记录，重新出现时照常比。
   - **焦点**：判出 kind 的当时 `document.hasFocus()` 为 true 就不发（但仍更新记录）。
   - **调宿主**：`hostNotify(kind)` 的结果一律吞掉——同步抛错、Promise 被拒、回 `{ ok: false }` 都不冒泡、不留未处理的 rejection、不影响页面。
   - **多个 attempt**：同一份 status 里有几个 attempt 判出 kind，就调几次，不合并。
   - **停止函数**：退订、清空记录与「已拿到第一份」的标记；可以重复调；之后再启动从头开始（第一份照样只记）。不起计时器、不读写存储。

3. **`desktop/web/src/App.tsx`**：`ServiceApp` 里加一个 `useEffect(() => startAttemptNotices(), [])`（返回停止函数）与一行 import（`./live/attemptNotices`）。既有渲染、props 与 T063 的外观接线（懒初值、外观订阅、`useLayoutEffect` 里的 `applyTheme`/`applyDensity`）一行不动。`App.tsx` 里不出现 `themisHost`、`themisShell`、`declare global`、`localStorage`、`sessionStorage`、`window.open`、`window.confirm`、`ServerIcon`、`liveClient`、`liveModeIsReal`、`data-theme`、`data-density`（连注释里也不许）。

### 边界输入
- 夹具模式（dev server 与 vitest）：`liveModeIsReal()` 为假 → 不订阅、不建流、不调宿主、不读 `getStatus`。
- 宿主不在 / 没有 `notify` / `notify` 不是函数：同上，什么都不做。
- 设置外壳窗口（`#/settings`，挂 `ServiceApp` 但没有 themisHost）：同上，什么都不做（不建一条连不上的事件流、不排重连）。
- `getStatus()` 回 null：不处理、不清记录。
- status 里某行缺 `attempt` 或 `state`、或两者不是字符串：跳过该行。
- 中途第一次出现的 attempt：只记下来，不发。
- 同一份 status 里同一个 attempt 出现两次：按行依次处理（后一行与前一行比；状态相同就不算变化）。
- `document.hasFocus()` 为 true：不发，但仍更新记录（用户正看着页面时不打扰，焦点离开后也不补发）。
- 宿主调用同步抛错 / 返回 Promise 且被拒 / 回 `{ ok: false }` / 回 `{ ok: true }`：都不抛到页面、不留未处理的 rejection；失败不重试、不提示。
- 断线重连后的 snapshot：照常与记录比，断线期间变了的发一次（`events.ts` 的 `onSnapshot` 会通知订阅者）；`ok:false` 的推送不更新 status，本模块也就收不到变化。
- 停止后再启动：从头开始（第一份只记、不发）。
- React StrictMode 下的「启动 → 停止 → 启动」：由停止时彻底复位保证正确。

### 错误与重试
- 通知判定与宿主调用都不抛错给调用方；宿主失败忽略、不重试、不提示。
- 订阅建立不额外处理失败（`events.ts` 的 `subscribe` 现状不抛）。

### 并发、取消与状态变化
- 订阅是唯一数据源；每次回调同步处理完，不排队、不合并。
- 组件卸载 → React 调停止函数 → 退订并清空记录；停止函数可重复调用。

### 兼容性
- `window.themisHost` 的既有成员与行为不变；前端只新增读取点，不改外壳暴露面（`desktop/shell` 一个字不改）。
- `hostSettings.ts` 的既有导出与 T060 S06 / T063 S05 的记号全部保留（`hostOpenSettings`、`hostHasOpenSettings`、`themisHost`、`openSettings`、`typeof x !== 'function'`、三个外观函数、`HostEnvelope.value?`）；只新增 `NoticeKind`、`hostHasNotify`、`hostNotify` 与 `HostBridge.notify?`。
- `App.tsx` 的既有渲染与 T063 S06 的记号（`useLayoutEffect` 里 `applyTheme`/`applyDensity`、六个外观/桥的导入名）全部保留。
- 既有测试文件一个不改；过渡断言一条不退役（`tests/test_gate_t032_baseline.py::test_transitional_s09_baseline_files_untouched`、`tests/test_gate_t034_baseline.py` 的 S04/S12、`tests/test_gate_t060_baseline.py` 的 S06、`tests/test_gate_t063_baseline.py` 的 S05/S06、`desktop/web/tests/page-app.test.tsx:91` 与 `desktop/web/tests/readonly2-app.test.tsx:106` 的写入口个数）。
- 副作用（要在执行报告里写明，不是缺陷）：真实模式的服务窗口里事件流从此常开（不再只在总览页、任务页开），连接胶囊在所有页面都跟着事件流显示。

## Steps
1. 读「Repository facts」列出的文件，确认签名与基线一致；不一致就停止并报告。
2. `desktop/web/src/live/hostSettings.ts`：加 `NoticeKind`、`HostBridge.notify?`、`hostHasNotify()`、`hostNotify(kind)`；既有导出与记号一行不动。
3. 新建 `desktop/web/src/live/attemptNotices.ts`：按 Behavior contract 写启动门槛、判定表、去重、焦点、宿主失败吞掉、停止函数；只导出 `startAttemptNotices`。
4. `desktop/web/src/App.tsx`：加一行 import 与 `useEffect(() => startAttemptNotices(), [])`（放在 `ServiceApp` 里）；其余一行不动。
5. 新建 `desktop/web/tests/attempt-notices.test.tsx`（可再拆一个 `attempt-notices-units.test.ts`）：模块层用例（第一份不发、两种 kind 的判定、进行中四态互变不发、同一状态只发一次、中途出现不发、有焦点不发、宿主不在 / 抛错 / 被拒 / 回 ok:false 都不抛、断线重连后的 snapshot、停止后再启动）与 App 接线用例（真实模式 + 假宿主 + 假流：没焦点时恰好调 1 次、参数是 `awaiting-review`；有焦点时 0 次；夹具模式下 0 次且不建流）。
   - 写法：真实模式照 `desktop/web/tests/live-events-hook.test.tsx` 用 `vi.mock('../src/live/mode')`；假流照 `desktop/web/tests/live-pages-live.test.tsx` 用 `setEventStreamFactoryForTests`；宿主用 `window.themisHost = { notify: vi.fn() }`；焦点用 `vi.spyOn(document, 'hasFocus')` 明确设定（jsdom 里默认 false）。
6. 运行 Validation commands 中与改动相关的检查，记录命令与结果。
7. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
- V01（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- V03（必要）：`npm run check:contract` · cwd：desktop/web · 超时：300s · 期望退出码：0 · 输出须匹配：`契约检查：通过`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t066_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py -q` · cwd：仓库根 · 超时：3780s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：宿主通知入口就位——`hostHasNotify()` 只判断不调用；`hostNotify(kind)` 只转交 `kind` 一个实参、信封原样、没有能力或同步抛错回 `null`；T060 S06 与 T063 S05 的记号照旧；证据：V01、G01；目的：宿主读取点只能有一个，且没有能力时页面不受影响。
- D02：判定表正确——变成 `NEEDS_REVIEW` 发 `awaiting-review`；从 `PREPARING`/`PREPARED`/`RUNNING`/`COLLECTING` 离开、且新状态不在该集合也不在 `NEEDS_REVIEW` 时发 `attempt-finished`；四个进行中状态之间互变不发；证据：V01、G01；目的：把「进行中→进行中」误判成「已结束」是最容易犯的错。
- D03：第一份 status 不发、中途第一次出现的 attempt 不发、同一状态只发一次（去重按最近一次见到的状态）；证据：V01、G01；目的：打开窗口时已经存在的状态不算新事。
- D04：只在没有焦点时发；被焦点压下的那次仍更新记录、焦点离开后不补发；证据：V01、G01；目的：用户正看着页面时不打扰，也不攒着事后补弹。
- D05：宿主不在、调用抛错、Promise 被拒、回 `ok:false` 都不抛到页面、不留未处理的 rejection；证据：V01；目的：通知失败不能影响页面。
- D06：夹具模式与没有 `notify` 的宿主下一个订阅都不建、不读 `getStatus`、不调宿主；真实模式且有 `notify` 时才订阅；设置外壳窗口（挂 `ServiceApp` 但没有宿主）不订阅；证据：V01、G01；目的：别给连不上的窗口建一条永远重连的事件流。
- D07：断线重连后的 snapshot 照常与记录比、断线期间变了的发一次；停止后再启动从头开始；停止函数可重复调用；证据：V01；目的：断线与重启都不能丢通知或重复通知。
- D08：`App.tsx` 只多一个 import 与一个 `useEffect`；既有渲染与 T063 的外观接线照旧；`App.tsx` 里没有 `themisHost`/`themisShell`/`liveClient`/`data-theme`/`data-density`；证据：V01、V02、R01；目的：接线要小，别把根组件的既有约束碰歪。
- D09：类型检查与构建通过（`npm run build` 含 `tsc --noEmit`），新增行为都有用例，契约检查通过；证据：V01、V02、V03；目的：过了检查不是目标，行为各自有独立证据才算数。
- D10：所有修改都在允许集合内；没有改既有测试文件、没有退役任何过渡断言、没有加依赖、没有碰 `desktop/shell/**` 与 `ts/**`；证据：scope、review；目的：本片放开的只是「前端能弹通知」。
- D11：站主落地后的真窗口冒烟通过——在冒烟克隆里造一个 attempt，状态从 RUNNING 改成 NEEDS_REVIEW：窗口没焦点时主进程记到一次通知、有焦点时一次都没有；证据：review；目的：jsdom 里没有真正的系统通知，只能靠真窗口验。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（特别是 `window.themisHost` 的成员名、`notify` 的 kind 字面量、`StatusRow` 的 `attempt`/`state` 形状、`events.ts` 的 `getStatus`/`subscribe` 语义）。
- 必须修改允许范围之外的文件才能继续（例如必须改 `desktop/shell/**`、`ts/**`、既有测试文件、门禁基准文件，或必须改 `package.json` 才能过检查）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（1800 秒）。

## Budget
- max_attempts_total: 2（按 task-id 汇总，包括返工版本；本片已用 0 次、0 秒）
- max_wall_seconds_per_attempt: 1800
- max_wall_seconds_total: 3600
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与定位门禁 6 分钟；实现两个源码文件加一个新模块 10 分钟；补新测试文件 8 分钟；跑 V01–V03 与 G01 必要检查 4 分钟；写执行报告 2 分钟；总计约 30 分钟（不超过单轮时限 1800 秒）。若第一次超时，第二次只做定点补齐，不缩范围。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D11，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；报告里没有内容的字段写空数组（例如 `contract_conflicts`、`interpretations`）。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不退役任何既有门禁断言；不改既有测试文件与门禁基准文件。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不碰 `desktop/shell/**`、`ts/**`、`desktop/web/package.json` 与锁文件、`desktop/web/src/{api.ts,mock/**,domain/**,shellpages/**}`、既有测试文件、门禁基准文件。
- 不在 `App.tsx` 里出现 `themisHost`、`themisShell`、`declare global`、`localStorage`/`sessionStorage`、`window.open`/`window.confirm`、`ServerIcon`、`liveClient`、`liveModeIsReal`、`data-theme`、`data-density`（含注释）。
- 不在 `hostSettings.ts` 里写 `declare global`、读 `window.themisShell`、import api。
- 不加依赖。

## Rework（返工第 1 轮，内核追加）

- 基线 `ecad6ee5d6425b0fa6ff9b3e7643559847e6332e` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D01（blocked）：hostHasNotice/hostNotify 行为已实现并经 V01 与门禁 units 探针验证；但 G01 的 S01 用裸子串 assert "themisShell" not in text，把合同要求保留的预存在 import ../shellpages/themisShell 误判为违规，导致 G01 无法整体转绿（见 contract_conflicts）。T060 S06/T063 S05 用正确 window.themisShell 正则，均通过
- 限制：G01 因门禁 S01 的裸子串断言缺陷无法整体转绿（退出码 1）；行为已由 units/app 探针与 V01 充分验证。需门禁端把 S01 的 "themisShell" not in text 改为与 T060/T063 一致的 window\s*\.\s*themisShell 正则
- 限制：D11 真窗口系统通知冒烟需验收端执行（jsdom 无法产生真系统通知）
