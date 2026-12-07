# TASK: t029-desktop-web-connection

<!-- v1：T029 的第 2 片（连接状态与页面接线）。规划报告 `.agent/mailbox/tasks/T029-1-plan/report.md`；
     站主任务书 `.agent/mailbox/tasks/T029/brief.md`。本片是 T027（传输层与只读数据）的 B 片。 -->

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 70184d08e9028dcb51ca6a40179f7f13e9d603b5
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
真实模式（`liveClient() !== null`，含测试注入）下，桌面端前端的连接状态与页面数据由本机服务的请求结果驱动：标题栏的连接胶囊、PageFrame 的离线横幅与「可能已过期」、TabBar 的 offline 状态、以及 meta（仓库名与 kit 版本）都读真实服务；断线时出横幅与「已断开」，下一次请求成功后恢复；夹具模式（开发服务器与 vitest 缺省、`?mock=` 五个取值）的行为一个字都不变。

## Non-goals
- 不做 SSE、作业、日志跟随、写操作接真实路由、凭据录入、`window.themisShell`。
- 不改 `desktop/web/src/shellpages/**` 与 `desktop/web/src/pages/SettingsPage.tsx`（并行的 T032）；不改 `desktop/web/src/api.ts`、`src/live/mode.ts`、`src/live/connection.ts`、`src/mock/**`、`src/shell/TabBar.tsx`。
- 不改 `desktop/web/tests/shell-app.test.tsx`（T009 的过渡断言靠它）；不改任何 `tests/test_gate_*.py`。
- 不改 `desktop/web/package.json` 与 `desktop/web/package-lock.json`，不新增、不升级任何依赖；不新增 `.d.ts` 类型声明文件。
- 不改 `getMetaNow()`：它保持同步返回夹具（门禁 T027 的 s06/s31/p5 与前端 `desktop/web/tests/live-api.test.ts:240` 钉着它）；真实模式的首屏 meta 改走 `getMeta()`。
- 不加 `reconnecting` 状态（留给事件流那一片）。

## Repository facts
- 基线：worktree HEAD `344b5d09d69e47e7a29d4833bb65c2e1fab00332`（T027、T028 已落地）。本片是 T027 的 B 片（连接状态接到界面）。
- 现有实现（行号是基线上的，执行端要自己核对，不要照抄行号）：
  - `desktop/web/src/App.tsx:28-31`：根组件按 `shellWindow` 二选一渲染 `ShellWindow` 或 `ServiceApp`；`:40` ServiceApp 里同步 `const meta = getMetaNow();`；`:74` `offline = shellConnectionState(currentMock()) === 'disconnected'`；`:86` 与 `:92-94` 把 `repoName`、`kitVersion`、`offline` 传给 TitleBar 与 TabBar。
  - `desktop/web/src/shell/TitleBar.tsx:21`：胶囊状态取 `shellConnectionState(currentMock())`；`:25`：仓库菜单列 `SHELL_RECENT_REPOS`；`:73-78`：胶囊传 `SHELL_PID`、`SHELL_STARTED_AT`、`shellStreamText(connState)`。
  - `desktop/web/src/shell/PageFrame.tsx:47`：offline 取 mock；`:84-86`：信封 `ok:false` 一律切 error（刷新时丢掉已有数据）；`:128-131`：错误块固定写「命令（…）返回退出码 N」；`:167-171`：横幅里的 [重新连接] 是 `DisabledAction`（reason「接入本机服务后可用」）。
  - `desktop/web/src/shell/TabBar.tsx` 只吃 props（`offline`、`kitVersion`、`repoName`），本片不改。
  - `desktop/web/src/components/ConnectionPill.tsx:13`：`pid?: number`；`:46`：没给的值显示「未知」（门禁 `tests/test_gate_t005_baseline.py:2258-2263` 钉着）。
  - `desktop/web/src/live/mode.ts:22-27`：`liveClient()` 注入优先、真实构建懒建 `createLiveClient()`、夹具回 `null`；**导出集合固定为四个**（`liveModeIsReal`、`liveClient`、`setLiveClientForTests`、type `LiveClient`），门禁 `tests/test_gate_t027_baseline.py:342` 钉着，不许加导出。
  - `desktop/web/src/live/connection.ts`：`ConnectionState` 只有 `'connected' | 'disconnected'`；`useConnectionState()` 用 `useSyncExternalStore`；状态是模块级单例，`setConnectionState` 是注入口。
  - `desktop/web/src/live/transport.ts:86`：`createLiveClient()` 在**创建时**读 `window.themisHost`（T027 终审意见 1：本片要改成调用时才取）。
  - `desktop/web/src/api.ts:198-205`：`getMeta()` 有真实分支（`/api/v1/meta`，服务端时限 15 秒，`pi_dispatch ` 前缀映射）；`:209-211`：`getMetaNow()` 返回 `clone(metaJson)`；`:148-150`：夹具的错误信封是 `{ok:false, exit_code:2, data:null, output:[], messages:[…], command:<非空>, elapsed_ms:0}`。
  - `desktop/web/src/mock/shell.ts`：`shellConnectionState(mock)`、`shellStreamText(state)`、`SHELL_PID`、`SHELL_STARTED_AT`、`SHELL_RECENT_REPOS`。
  - `desktop/web/src/pages/OverviewPage.tsx:27-37`：`getMetaNow()` 打底、`getMeta()` 刷新；`load` 与 `isEmpty` 是模块级命名函数（门禁 T009 的 `page_wiring_problems` 钉着）。
- 门禁与旧用例的硬约束（逐条核实过）：
  - `tests/test_gate_t012_baseline.py:3232-3259`：外壳页 11 个场景零 api 调用、零网络调用；`:3293-3311`：夹具模式下经 App 打开 `#/settings` 只许调 `getMetaNow` 与 `getStatus`，**不许调 `getMeta`**（前端 `desktop/web/tests/shellpages-isolation.test.tsx:157-176` 同款）。
  - `tests/test_gate_t012_baseline.py:496-508`（`forbidden_api_problems`）：App.tsx 等文件里不许出现 `themisHost`、`declare global`、`localStorage`、`sessionStorage`、`window.open`、`window.confirm`、`window.themisShell`、`ServerIcon`。
  - `tests/test_gate_t006_baseline.py:3326-3342`（d08）与 `tests/test_gate_t011_baseline.py`（S2）：`desktop/web/src/` 下（`src/live/` 除外）不许出现 `fetch`、`XMLHttpRequest`、`EventSource`、`WebSocket` 四个整词，注释与字符串都算；`tests/test_gate_t006_baseline.py:3345-3375`（d14）：不许出现 `role=status`、`matchMedia`、`scrollIntoView`、`ResizeObserver`、`IntersectionObserver` 与注入词，不许内联 style，不许十六进制颜色。
  - `tests/test_gate_t022_baseline.py:266-269`：`ErrorInfo.exit_code: number | null` 与 children 的 `reload` 参数；`tests/test_gate_t024_baseline.py:326-331`：`actions?: ReactNode | ((reload: () => Promise<void>) => ReactNode)` 与 `typeof actions === 'function' ? actions(reload) : actions`。
  - `tests/test_gate_t009_baseline.py:136`：`ALLOWED_API_READS` 含 `getMeta`、`getMetaNow`；`:864-889`（`page_wiring_problems`）：页面的 `load`/`isEmpty` 必须是模块级命名函数、从 `../api` 只许引读函数。
  - `tests/test_gate_t027_baseline.py:1182-1186`：全仓唯一 mock `../src/live/mode` 的门禁探针（tasks 探针），它的工厂给了 `liveModeIsReal`、`liveClient`、`setLiveClientForTests`——本片不许从 `../src/live/mode` 引这三个以外的符号，也不许给 mode.ts 加导出。
  - `tests/test_gate_t027_baseline.py:413`（s06）、`:520`（s31）、`:1074-1080`（p5）与 `desktop/web/tests/live-api.test.ts:240`：注入假客户端后 `getMetaNow()` 仍回 `{kit_version:'2.12.0', repo_name:'demo-repo'}`。
  - `desktop/web/tests/` 按文件名搜过：`App.tsx` 只被 `desktop/web/tests/forms-patches-css.test.ts:128-129` 扫（断言它不含 `EvidenceShowcase`，不受影响）；`TitleBar.tsx`、`PageFrame.tsx`、`TabBar.tsx`、`ConnectionPill.tsx`、`OverviewPage.tsx`、`src/mock/shell.ts` 没有断言写法的静态用例；`desktop/web/tests/live-transport.test.ts` 的 18 条旧用例只许追加、不许改。
- 工具链与锁文件：`desktop/web` 用 npm + Vite 5.4.11 + Vitest 2.1.8 + TypeScript 5.6.3（`desktop/web/package.json`）；锁文件 `desktop/web/package-lock.json`（lockfileVersion 3）；`npm test` = `vitest run`，`npm run build` = `tsc --noEmit && vite build`，`npm run check:contract` = `node scripts/token-contract.mjs`（通过时打印「契约检查：通过，无违规。」）。
- 基线检查：基线上 `desktop/web` 的既有用例与 T001–T028 门禁应全绿（R01）；本片门禁 `tests/test_gate_t029_baseline.py` 由门禁端写、内核做成基线提交，**纯基线上不存在**（G01 在纯基线上应失败，在内核的基线提交上应失败于「实现没做」的那些断言）。
- 仓库外事实：本片没有依赖仓库外事实（工具链与检查参数都由仓库内的 `package.json`、锁文件与既有脚本决定；检查命令按内核给的格式钉死）。

## Scope
- allowed_modified_files:
  - desktop/web/src/App.tsx
  - desktop/web/src/shell/TitleBar.tsx
  - desktop/web/src/shell/PageFrame.tsx
  - desktop/web/src/pages/OverviewPage.tsx
  - desktop/web/src/components/ConnectionPill.tsx
  - desktop/web/src/live/transport.ts
  - desktop/web/tests/live-transport.test.ts
- allowed_new_files:
  - desktop/web/src/shell/useShellConnection.ts
  - desktop/web/tests/live-app.test.tsx
  - desktop/web/tests/live-shell.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t029_*.py
  - tests/**
  - desktop/web/src/shellpages/**
  - desktop/web/src/pages/SettingsPage.tsx
  - desktop/web/src/api.ts
  - desktop/web/src/live/mode.ts
  - desktop/web/src/live/connection.ts
  - desktop/web/src/mock/**
  - desktop/web/src/shell/TabBar.tsx
  - desktop/web/tests/shell-app.test.tsx
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - ts/**
  - desktop/shell/**
  - scripts/**
  - docs/**
  - schemas/**
  - .agent/**
  - AGENTS.md
- dependency_changes: forbidden（不新增、不升级、不删除任何依赖；`desktop/web/package.json` 与 `package-lock.json` 一个字节都不动）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 一、真实模式怎么判定

- UI 侧一律用 `liveClient() !== null` 判定真实模式（与 `src/api.ts` 的判据一致；测试注入也算真实模式）。
- **不许**用 `liveModeIsReal()` 判定界面行为（它不认测试注入，注入的用例会走错分支）；**不许**往 `src/live/mode.ts` 加导出（门禁钉死为四个）。
- `src/live/mode.ts` 与 `src/live/connection.ts` 一字不改。

### 二、连接状态钩子（新文件 `desktop/web/src/shell/useShellConnection.ts`）

- 导出 `useShellConnection(): { live: boolean; state: ConnectionState }`：
  - `live`：`liveClient() !== null`；
  - `state`：`live` 为真时取 live 的连接状态（`useConnectionState()`），否则取 `shellConnectionState(currentMock())`（夹具行为一字不变）。
- **两个来源无条件都取**（守 hooks 规则）：`useConnectionState()` 一律调用，不许按条件调用。
- 三个消费方（`App.tsx` 的 ServiceApp、`TitleBar.tsx`、`PageFrame.tsx`）**共用这一个钩子**，不许各写一份判定逻辑。
- 钩子不发请求：它只调用 `liveClient()` 判定模式（真实构建下这一步只懒建缺省客户端，不发请求）。
- 钩子文件里不许出现那四个浏览器网络接口名（连注释都不许）、不许出现注入词、不许写死色值、不许有 `role=status`。

### 三、`desktop/web/src/App.tsx` 接线（全部在 ServiceApp 里）

- meta 从同步值改成 state：
  - **夹具模式**（`live` 为假）：初值仍是 `getMetaNow()`（同步、逐字照旧）；**不许调 `getMeta()`**（门禁 T012 的隔离探针与前端 `shellpages-isolation.test.tsx` 钉着：经 App 打开 `#/settings` 只许调 `getMetaNow` 与 `getStatus`）。
  - **真实模式**：初值是占位 `{kit_version: '—', repo_name: '—'}`；挂载后调 `getMeta()` 一次，信封 `ok` 且 `data` 非空时换成服务给的值；失败（信封 `ok:false` 或 Promise 被拒）保持占位「—」，不报错、不闪红、不重试。
  - 卸载后不写状态（用 alive 标志）。
- `offline` 取第二节的钩子：真实模式用 live 的连接状态，夹具模式仍是 `shellConnectionState(currentMock()) === 'disconnected'`。
- 传给 TitleBar 的 `repoName`、传给 TabBar 的 `kitVersion`/`repoName`/`offline` 按上面的值走；`TabBar.tsx` 不改（它只吃 props）。
- 根组件 `App` 不发任何请求、不调 `liveClient()`：一切请求与模式判定都发生在 ServiceApp 及其子树里。

### 四、`desktop/web/src/shell/TitleBar.tsx` 接线

- 胶囊的 `state` 取第二节的钩子（夹具模式一字不变）。
- 真实模式下胶囊浮层的三行（pid、启动于、事件流）都显示「—」：pid 与启动于传字符串「—」，事件流也传「—」（SSE 还没接，写「已订阅 /api/v1/events」是假话）。
- 夹具模式下三行照旧：`SHELL_PID`、`SHELL_STARTED_AT`、`shellStreamText(connState)`。
- 仓库菜单：真实模式只列当前仓库名一项（meta 回来前是「—」，radio 且选中）；夹具模式照旧列 `SHELL_RECENT_REPOS`。两模式都保留「添加仓库…」项与它的禁用状态与 trailing 文案「第二阶段接入」。
- `desktop/web/src/components/ConnectionPill.tsx`：只把 `pid?: number` 放宽成 `pid?: number | string`；**「未知」兜底不动**（没给的值仍显示「未知」，门禁 T005 钉着）；其余（`state` 的三个取值、`attempt`、`startedAt`、`stream`、浮层结构、无障碍属性）一字不改。

### 五、`desktop/web/src/shell/PageFrame.tsx` 接线

- `offline` 取第二节的钩子（夹具模式一字不变）。
- **(a) [重新连接]（只在真实模式）**：横幅里的 [重新连接] 是一个可点的按钮（不是 `DisabledAction`，不写 reason「接入本机服务后可用」）；点了重跑本页的 load（等价于既有的 `request(true)` 刷新路径：进刷新态、跑一次 load、成功后更新）。夹具模式仍是禁用的 `DisabledAction`（T006/T010/T011 的探针钉着）。
- **(b) 合成失败信封的错误文案（按信封形状判定，两种模式都适用）**：信封的 `command` 为空数组或 `exit_code` 为 `null` 时，**不写**「命令（…）返回退出码 …」那句，只列 `messages` 的原文（每条一行）。夹具模式的错误信封本来就有非空 `command` 与数字 `exit_code`（`src/api.ts:148-150`），所以夹具模式的错误块文案逐字不变。
- **(c) 已有数据时刷新失败且已断开（只在真实模式）**：请求失败（信封 `ok:false` 或 Promise 被拒）且当前连接状态是 `disconnected` 且页面已经有数据（`data != null`，原 phase 是 `data` 或 `empty`）时：保留旧数据、**保持原 phase**、不切到 error、不清空数据、**不向 Tab 栏上报 error**（`reportPage` 不报 error）。没有旧数据时照旧进 error 态。
- 横幅文案沿用现有那一句「与本机服务的连接断开。下面是断开前的数据，可能已过期。」（两种模式同一句，不另造文案）；有数据时标题旁照旧有「可能已过期」Tag，根元素照旧带 `data-stale`。
- **必须保留被静态钉住的写法**：`ErrorInfo.exit_code: number | null`；`children` 的第二个参数 `reload: () => Promise<void>`；`actions?: ReactNode | ((reload: () => Promise<void>) => ReactNode)` 与 `typeof actions === 'function' ? actions(reload) : actions`。
- 既有的五态骨架（`phase` 的 loading/data/empty/error、`reqRef` 只认最近一次请求、卸载后不写状态、`reportPage` 上报）逐字保留。

### 六、`desktop/web/src/pages/OverviewPage.tsx` 接线

- 说明（`description`）的初值按模式分：
  - **夹具模式**：照旧 `${getMetaNow().repo_name} · kit ${getMetaNow().kit_version}`；
  - **真实模式**：初值是占位「—」（一个占位符，不是「— · kit —」）；`getMeta()` 兑现后改成 `${env.data.repo_name} · kit ${env.data.kit_version}`；失败保持「—」。
- `getMeta()` 的调用保留（夹具模式下它不读网络、只回夹具）；真实模式下总览页自己发一次 `getMeta`，App 也发一次——**接受这次重复**，不加缓存、不加 context。
- 守 T009 的 `page_wiring_problems`：`load` 与 `isEmpty` 仍是模块级命名函数、从 `../api` 只引读函数（`getMeta`、`getMetaNow`、`getStatus`、`getHistory` 都在 `ALLOWED_API_READS` 里）、照旧从 `pages/readonly1/` 引视图。
- 真实模式下首屏**不许出现**「demo-repo」或「kit 2.12.0」这类夹具值。

### 七、`desktop/web/src/live/transport.ts`：宿主接口改成调用时取

- `createLiveClient(options)`：
  - 显式给了 `options.host` 就用它（哪怕是 `null`）；
  - **没给时不在创建时读**，而是在每次需要宿主的时候（即 `runReauth()` 里）读 `window.themisHost`（`typeof window === 'undefined'` 时当没有宿主）。理由（T027 终审意见 1）：缺省客户端在页面挂载早期就被建出来，那时宿主接口可能还没出现。
- 其余行为一字不变（T027 的 18 条旧用例照旧通过）：401 的并发去重、`reauth` 的返回值与异常不冒泡、失败分类的七条文案与优先级、时限（服务端时限 + 5 秒）、连接状态上报（收到任何 HTTP 响应置 `connected`，断线与超时置 `disconnected`）、信封七字段校验。
- **不要动**与中止时限有关的那两处代码（门禁的变异锚点 `transport-abort-flag` 在本文件里出现两处）。
- `desktop/web/tests/live-transport.test.ts`：只**追加**一条用例——先 `createLiveClient({ fetch: 回 401 的假 fetch })`，再设 `window.themisHost = { reauth: spy }`，调 `get` 后断言 spy 恰好被调 1 次、信封是 `ERROR: 会话已失效`；旧的 18 条用例一字不改。

### 八、外壳页路由零请求

- 根组件 `App` 仍按 `shellWindow` 二选一渲染 `ShellWindow` 或 `ServiceApp`（判定沿用 `useShellWindowRoute()`，不改）。
- 地址是外壳页路由（`#/first-run`、`#/service-status`）时：**零请求**（不调 `getMeta`、不调 `getStatus`、页面不 load）、**不显示离线横幅**（`ShellWindow` 不渲染 `PageFrame`，根组件也不碰 `liveClient()`）。
- 这条对真实模式与夹具模式都成立。

### 九、真实模式下的四种页面状态

- **加载**：请求未兑现时显示骨架（既有 `phase: 'loading'`）。
- **出错**：信封 `ok:false` 且没有可保留的旧数据（第五节 (c) 的情形除外）→ 出错块。
- **离线**：连接状态 `disconnected` → danger 横幅；有数据时另有「可能已过期」与 `data-stale`。
- **空**：信封 `ok` 且 `isEmpty` 为真 → 空态（既有 `phase: 'empty'`）。
- 这四种状态在真实模式下都由请求结果与连接状态驱动，各有一条用例。

### 十、夹具模式一字不变

- `?mock=` 的五个取值（`data`/`offline`/`error`/`loading`/`empty`）的既有行为、既有文案、既有 DOM 约定（`data-page-state`、`data-stale`、`role="alert"`、禁用的 [重新连接]、胶囊的 `data-state`）全部不变。
- 夹具模式经 App 打开 `#/settings` 仍只调 `getMetaNow` 与 `getStatus`，零网络调用。
- 默认测试环境零请求（T006/T010/T011 的「运行时不连服务」探针照旧通过）。

### 十一、并发、取消与兼容性

- App 的 meta 请求：挂载一次；卸载后不写状态。
- PageFrame：只认最近一次请求（既有 `reqRef` 逻辑不变）；刷新期间按钮进刷新态。
- 传输层：并发 401 只调一次 `reauth`（既有行为）。
- 兼容性：`src/api.ts` 的读函数签名、名字与夹具分支行为一律不变；`Envelope` 的七字段与 `exit_code: number | null` 不变；`getMetaNow()` 的返回值不变；`PageFrame`、`TitleBar`、`ConnectionPill` 的公开 props 只放宽 `ConnectionPill` 的 `pid` 类型，其余 prop 名与语义不变。

### 十二、源码守卫（照抄门禁的规则）

- `desktop/web/src/` 下（`src/live/` 除外）不许出现 `fetch`、`XMLHttpRequest`、`EventSource`、`WebSocket` 四个整词，连注释与字符串都不许。
- `App.tsx` 里不许出现 `themisHost`、`declare global`、`localStorage`、`sessionStorage`、`window.open`、`window.confirm`、`window.themisShell`、`ServerIcon`。
- `desktop/web/src/` 下不许出现 `role=status`、`matchMedia`、`scrollIntoView`、`ResizeObserver`、`IntersectionObserver`、注入词、内联 style、十六进制颜色。
- 新代码里不许写死任何机器路径（测试、脚本、注释都不许）。

## Steps
1. **读基线**：读 `desktop/web/src/App.tsx`、`src/shell/TitleBar.tsx`、`src/shell/PageFrame.tsx`、`src/shell/TabBar.tsx`、`src/components/ConnectionPill.tsx`、`src/live/{mode,transport,connection}.ts`、`src/mock/shell.ts`、`src/pages/OverviewPage.tsx`、`src/api.ts`，以及 `tests/test_gate_t006_baseline.py`（d08/d14）、`tests/test_gate_t009_baseline.py`（`ALLOWED_API_READS`、`page_wiring_problems`）、`tests/test_gate_t012_baseline.py`（`forbidden_api_problems`、隔离探针）、`tests/test_gate_t022_baseline.py`（PageFrame 静态钉子）、`tests/test_gate_t024_baseline.py`（actions 联合类型）、`tests/test_gate_t027_baseline.py`（mode 导出集合、getMetaNow 的钉子）、`desktop/web/tests/{live-transport,live-mode,shellpages-isolation}.test.*`。**签名与形状与本文一致就继续；不一致就停下并报告**（不要照抄本文的行号）。
2. **传输层**：改 `desktop/web/src/live/transport.ts`——`window.themisHost` 改成调用时取（显式 `options.host` 仍优先），其余一字不动；在 `desktop/web/tests/live-transport.test.ts` 末尾追加第七节那条用例。
3. **连接状态钩子**：新建 `desktop/web/src/shell/useShellConnection.ts`（第二节）。
4. **App**：改 `desktop/web/src/App.tsx`——meta 改 state（夹具只 `getMetaNow`、真实模式占位「—」后由 `getMeta()` 填）、`offline` 取钩子；根组件不碰请求与 `liveClient()`。
5. **TitleBar 与胶囊**：改 `desktop/web/src/shell/TitleBar.tsx`（胶囊状态取钩子、真实模式三行「—」、仓库菜单只列当前仓库）；改 `desktop/web/src/components/ConnectionPill.tsx`（只放宽 `pid` 类型）。
6. **PageFrame**：改 `desktop/web/src/shell/PageFrame.tsx`——`offline` 取钩子，实现第五节 (a)(b)(c)；保留被静态钉住的写法。
7. **总览页**：改 `desktop/web/src/pages/OverviewPage.tsx`——说明的初值按模式分（第六节）。
8. **补测**（新建文件，都在 `desktop/web/tests/` 下）：
   - `live-app.test.tsx`（App 级真实模式）：用 `setLiveClientForTests(...)` 注入假客户端；每条用例之后复位 `setLiveClientForTests(undefined)`、把连接状态复位成 `connected`、清掉地址栏 hash。至少覆盖：外壳页路由（`#/first-run`、`#/service-status`）下假客户端的 `get` 调用 0 次且页面没有离线横幅文字；meta 先占位「—」后填成服务给的值；断线（请求被拒）出 danger 横幅与胶囊「已断开」、下一次请求成功后横幅消失；四种状态各一例（加载、出错、离线、空）；PageFrame 的 [重新连接] 在真实模式可点并重跑 load。
   - `live-shell.test.tsx`（可选，用于把 TitleBar/PageFrame 的单测与 App 级用例分开；也可以不建，把那些用例并进 `live-app.test.tsx`）。
   - 用例测真实实现：不许把被测模块整体 mock 掉；只许注入 T027 留下的注入口（`setLiveClientForTests`、`setConnectionState`）与假的 `fetch`。
9. **跑检查**：跑 Validation commands 里与改动相关的检查（V01–V03 必跑，G01/R01 按机器时间决定跑哪几条），把命令与结果写进执行报告；遇到合同未定义的行为就停下并报告。
   - **两条硬规矩**：① 遇到合同与既有测试（或门禁）冲突时，不许越界改范围外的文件——把冲突写进执行报告的 `contract_conflicts`（哪一处、合同要求什么、实际是什么），然后继续做范围内的部分；不许为了让检查变绿去改 `tests/test_gate_*`。② 临时文件不许写到 `/tmp` 这类固定路径；照 AGENTS.md 用 `T=$(mktemp -d)`，用完在同一条命令里 `rm -rf "$T"`；测试草稿用完立刻删掉。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

（若 `npm ci` 因无网络失败：改试 `npm ci --offline`（用本机 npm 缓存）；仍失败就在执行报告里写明，V01/V02/V03 可由 G01/R01 内部的 npm 流水线覆盖。不要改 `package.json` 与锁文件，也不要往仓库外复制依赖目录。）

## Validation commands
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t029_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py -q` · cwd：仓库根 · 超时：1800s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- V03（必要）：`npm run check:contract` · cwd：desktop/web · 超时：300s · 期望退出码：0 · 输出须匹配：`契约检查：通过`

说明：G01 的 `tests/test_gate_t029_baseline.py` 由门禁端写好、内核做成基线提交（基线提交已含该文件），纯基线 `344b5d0` 上不存在（纯基线应失败）。R01 是 T001–T028 的门禁回归（基线应通过），其中 T006/T009/T010/T011/T012/T022/T023/T024 的前端流水线会自己跑 `npm ci` 与构建。V01/V02/V03 需要 `desktop/web/node_modules`，由 Setup 的 `npm ci` 装好；若 Setup 因无网络失败，在执行报告里写明。V02 的 `npm run build` 含 `tsc --noEmit`，新代码必须过严格类型检查。

## Definition of done
- D01：真实模式判定与连接状态钩子就位：界面一律用 `liveClient() !== null` 判定真实模式（不用 `liveModeIsReal()`）；新增 `desktop/web/src/shell/useShellConnection.ts` 导出 `useShellConnection()`，返回 `{ live, state }`，两个状态源无条件都取（守 hooks 规则）；`App.tsx`、`TitleBar.tsx`、`PageFrame.tsx` 三处共用它（不许各写一份）；`src/live/mode.ts` 与 `src/live/connection.ts` 一字未改、`mode.ts` 的导出集合仍是四个；证据：V01、R01、scope；目的：真实模式与夹具模式只有一处判定，注入的用例与生产构建走同一条路。
- D02：App 的 meta 异步化：真实模式首屏是占位「—」（标题栏仓库名、TabBar 的 kit 版本都是「—」），`getMeta()` 兑现后换成服务给的值（`pi_dispatch 2.12.0` → `kit 2.12.0`），失败保持「—」；夹具模式仍只调 `getMetaNow` 与 `getStatus`，**一个 `getMeta` 都不调**（门禁 T012 的隔离探针与前端 `shellpages-isolation.test.tsx` 照旧通过）；根组件 `App` 不发请求、不调 `liveClient()`；证据：V01、R01；目的：夹具模式的调用面被门禁钉死，多调一次 `getMeta` 就会把既有契约推翻。
- D03：标题栏的连接信息：真实模式下胶囊状态取 live 连接状态（断线「已断开」、恢复「已连接」），浮层三行（pid、启动于、事件流）都是「—」；仓库菜单只列当前仓库名；夹具模式一字不变（`SHELL_PID`、`SHELL_STARTED_AT`、`shellStreamText`、`SHELL_RECENT_REPOS` 照旧，「添加仓库…」照旧禁用）；`ConnectionPill` 只放宽 `pid` 的类型成 `number | string`，「未知」兜底不动；证据：V01、R01；目的：真实模式下没有进程号与事件流可显示，写死夹具值就是撒谎。
- D04：PageFrame 的离线与失败：真实模式下断线出 danger 横幅与「可能已过期」（有数据时）+ `data-stale`；[重新连接] 可点并重跑本页 load；下一次请求成功后横幅消失；`command` 为空或 `exit_code` 为 `null` 的信封只列 `messages` 原文，不出现「命令（）返回退出码」；已有数据且已断开时刷新失败保留旧数据与原 phase、不切 error、不向 Tab 栏报 error；没有旧数据时照旧进 error 态；夹具模式下 (a)(c) 一律照旧（禁用的 [重新连接]、错误块文案）、错误文案规则不改变夹具输出；被静态钉住的写法（`exit_code: number | null`、children 的 `reload`、`actions` 联合类型与 `typeof actions === 'function'` 分派）都在；证据：V01、R01；目的：断线时用户看到的是「旧数据可能过期」而不是一片错误，重连后自动恢复。
- D05：总览页的说明：真实模式初值是占位「—」，`getMeta()` 回来后变成「仓库名 · kit 版本」，首屏不出现「demo-repo」或「kit 2.12.0」；夹具模式照旧；`load`/`isEmpty` 仍是模块级命名函数、从 `../api` 只引读函数；证据：V01、R01；目的：首屏不能拿夹具值冒充真实服务给的值。
- D06：外壳页路由零请求：地址是 `#/first-run` 或 `#/service-status` 时，注入的假客户端一次都没被调用，页面没有离线横幅（真实模式与夹具模式都成立）；证据：V01、R01；目的：外壳页由 `themis-shell://app/` 提供，那里没有本机服务，发请求只会失败。
- D07：传输层的宿主接口改成调用时取：显式 `options.host` 仍优先；没给时在 `runReauth()` 里才读 `window.themisHost`；新用例断言「先建客户端、后出现 `window.themisHost`」时 `reauth` 恰好被调 1 次且信封是 `ERROR: 会话已失效`；T027 的 18 条旧用例照旧通过；与中止时限有关的两处代码没动；证据：V01、R01；目的：缺省客户端在页面挂载早期就建出来，那时宿主接口可能还没出现。
- D08：四种状态由请求结果驱动：真实模式下加载、出错、离线、空各有一条例子（用例在 `desktop/web/tests/live-app.test.tsx` 或 `live-shell.test.tsx` 里）；断线出横幅、恢复后消失；证据：V01；目的：站主要求的四种状态各自可验证，不是靠肉眼。
- D09：夹具模式一字不变：`?mock=` 五个取值的既有行为、文案与 DOM 约定全部不变；夹具模式经 App 打开 `#/settings` 只调 `getMetaNow` 与 `getStatus`、零网络调用；默认测试环境零请求（T006/T010/T011 的「运行时不连服务」探针照旧通过）；既有前端用例与 `desktop/web/tests/shell-app.test.tsx` 一字未改；证据：V01、R01；目的：夹具模式是别的片的契约，本片不许削弱。
- D10：源码守卫照旧：`desktop/web/src/` 下（`src/live/` 除外）没有那四个浏览器网络接口名（连注释都不许）；`App.tsx` 里没有 `themisHost`、`declare global`、`localStorage`、`sessionStorage`、`window.open`、`window.confirm`、`window.themisShell`、`ServerIcon`；新代码没有 `role=status`、`matchMedia` 等禁用词、内联 style、十六进制颜色；新代码里没有写死的机器路径；证据：V01、R01、G01；目的：门禁的整树扫描是既有契约，不许因为接线而破例。
- D11：类型与构建：`npm run build`（含 `tsc --noEmit`）通过，`npm run check:contract` 通过；`desktop/web/package.json` 与 `package-lock.json` 一个字节没动；证据：V02、V03；目的：钩子与三处接线是跨文件的类型改动，类型不过就等于没接上。
- D12：门禁与回归全绿：G01 通过；R01 全绿；`git diff --stat` 里没有任何 `tests/**`、`ts/**`、`desktop/shell/**`、`scripts/**`、`docs/**`、`schemas/**`、`desktop/web/src/shellpages/**`、`desktop/web/src/pages/SettingsPage.tsx`、`desktop/web/src/api.ts`、`desktop/web/src/live/mode.ts`、`desktop/web/src/live/connection.ts`、`desktop/web/src/mock/**`、`desktop/web/src/shell/TabBar.tsx`、`desktop/web/tests/shell-app.test.tsx`、`desktop/web/package.json`、`desktop/web/package-lock.json` 的改动；证据：G01、R01、scope；目的：既有门禁是别的片的契约，本片不许削弱，也不许越界。
- D13：范围与卫生：所有修改都在允许集合内（新增的 `desktop/web/src/shell/useShellConnection.ts`、`desktop/web/tests/live-app.test.tsx`、`desktop/web/tests/live-shell.test.tsx` 都在 `allowed_new_files`）；没有删除、跳过或弱化既有测试（新测试里不写 skip/only/todo；`desktop/web/tests/live-transport.test.ts` 只追加不改旧用例）；临时文件照 AGENTS.md 用 `T=$(mktemp -d)` 并在同一命令里 `rm -rf "$T"`；构建产物 `dist/` 不提交；遇到合同与既有测试或门禁冲突时不越界改文件，写进执行报告的 `contract_conflicts`；证据：scope、review；目的：越界改文件会让范围检查直接判负。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `liveClient()` 的语义变了、`mode.ts` 的导出集合已被门禁改过、`PageFrame` 的静态钉子写法变了）。
- 必须修改允许范围之外的文件才能继续（例如要动 `tests/**`、`ts/**`、`desktop/shell/**`、`scripts/**`、`docs/**`、`desktop/web/package.json`、`desktop/web/package-lock.json`、`src/shellpages/**`、`src/pages/SettingsPage.tsx`、`src/api.ts`、`src/live/mode.ts`、`src/live/connection.ts`、`src/mock/**`、`src/shell/TabBar.tsx`、`desktop/web/tests/shell-app.test.tsx`）。遇到这种冲突：**不要越界改**，写进执行报告的 `contract_conflicts`，继续做范围内的部分。
- 需要新增或升级依赖、写 `.npmrc`、装全局包、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（本版单次 3600 秒）。

## Budget
- max_attempts_total: 2（按 task-id 汇总，包括返工版本；累计已用 0 次，还剩 2 次）
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 7200（累计已用 0 秒；7200 ≥ 0 + 2×3600，留足两次完整 attempt）
- cost_budget: 12 USD（只统计；调度器强制次数与墙钟，费用不强制）
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：读基线与核对事实 6 分钟；transport 改动 8 分钟；钩子与 App 10 分钟；TitleBar 与 PageFrame 12 分钟；总览页与胶囊 4 分钟；新用例 12 分钟；必要检查（V01–V03）5 分钟；最终报告 3 分钟；总计 60 分钟（到时限就把没做完的写进执行报告，按「transport → 钩子/App → TitleBar/PageFrame → 总览页 → 用例」的次序压缩）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D13，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里要写清：真实模式的判定用了哪一句、新用例各覆盖了哪几条 DoD、`git diff --stat` 里**没有**任何 `tests/**`、`ts/**`、`desktop/shell/**`、`scripts/**`、`docs/**`、`schemas/**`、`src/shellpages/**`、`SettingsPage.tsx`、`api.ts`、`mode.ts`、`connection.ts`、`mock/**`、`TabBar.tsx`、`shell-app.test.tsx`、`package.json`、`package-lock.json`。
- 遇到合同与既有测试或门禁的冲突：一律写进执行报告的 `contract_conflicts`（哪一处、合同要求什么、实际是什么），不要越界改文件；合同没写死的地方按最合理的读法继续并写进 `interpretations`。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；新测试里不写 skip / only / todo。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不改 `tests/**`、`ts/**`、`desktop/shell/**`、`scripts/**`、`docs/**`、`schemas/**`；不改 `desktop/web/package.json` 与 `desktop/web/package-lock.json`；不加任何依赖。
- 不改 `desktop/web/src/shellpages/**`、`desktop/web/src/pages/SettingsPage.tsx`、`desktop/web/src/api.ts`、`desktop/web/src/live/mode.ts`、`desktop/web/src/live/connection.ts`、`desktop/web/src/mock/**`、`desktop/web/src/shell/TabBar.tsx`、`desktop/web/tests/shell-app.test.tsx`。
- 不改 `getMetaNow()`；不给 `src/live/mode.ts` 加导出；不在 `desktop/web/src/live/` 以外的任何 `src/**` 文件里出现 `fetch`、`XMLHttpRequest`、`EventSource`、`WebSocket` 整词（注释和字符串都算）。
- 不在根组件 `App` 里发请求或调 `liveClient()`；外壳页路由下不许发任何请求。
- 不在代码、测试、脚本或注释里写死任何机器的绝对路径。
