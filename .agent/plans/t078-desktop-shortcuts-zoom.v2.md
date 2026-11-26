# TASK: t078-desktop-shortcuts-zoom

<!-- 合同 v1：T078「键盘快捷键与窗口缩放：Ctrl+R、Ctrl+F、Alt+←、?，Ctrl+加号/减号/0」。
     规划报告：.agent/mailbox/tasks/T078-1-plan/report.md（第 3、6、7、8、9 节）；任务书：.agent/mailbox/tasks/T078/brief.md。
     站主 20261126T051012768462Z-womovie-c8-faf54a 拍板 A：T074 已结项，基线挪到 c7a5616858；Electron 44.9.0 的四条行为由站主 20261125T212849946519Z-owner-6eaa68 实测核实，本合同按核实结果写死，不留未决标注。
     Identity 的 plan_version 与 base_sha 由内核定；executor 与 integration_actions 照内核给的抄。 -->

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 601f2e645f6692f11965751653ba536ef7b1aa28
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
桌面外壳的每个窗口支持 Ctrl+= / Ctrl+Shift+= / Ctrl+小键盘加号 放大一档，Ctrl+- / Ctrl+小键盘减号 缩小一档，Ctrl+0 / Ctrl+小键盘 0 回到 100%；档位固定 0.8、0.9、1.0、1.1、1.25、1.5、1.75、2.0，两端停住但照样拦下按键。前端加四个键：Ctrl+R 让当前页照 [刷新] 的路重读一次，Alt+← 调 `history.back()`，Ctrl+F 把焦点放进当前页第一个可用的查找框并全选，? 打开快捷键说明框。

## Non-goals
- 不做 Ctrl+滚轮缩放：站主实测 Electron 44.9.0 在 `Menu.setApplicationMenu(null)` 的窗口里 Ctrl+滚轮会发 `zoom-changed`，但 `getZoomFactor()` 仍是 1.0（默认不缩放），按任务书「默认不缩放就不做」。本片**不接** `zoom-changed`。（另记：一次合成滚轮发两次 `zoom-changed`，日后要做先处理重复。）
- 不做文本查看器内查找、不做 Alt+→、不做可配置快捷键、不处理 Ctrl+Shift+R。
- 外壳只加缩放：不动 `window.themisHost` 的 12 个成员、IPC 通道白名单、webPreferences 的键、`settings.json` 的键；缩放不持久化（每次启动 100%）。
- 不新增 `new BrowserWindow`；保留 `Menu.setApplicationMenu(null)`；`guardedWindow(` 的调用仍恰好五处。
- 不在 `desktop/web/src/pages/tasks/` 下加文件、不加新的 `*Page.tsx`、不改服务、内核与 `api.ts` 的既有导出、不加依赖。
- 不改 `desktop/web/package.json` 与任何锁文件（按字节冻结）；`desktop/shell/package.json` 只改 `scripts.test`，依赖字段不动。
- 不改既有前端测试文件 `desktop/web/tests/shell-app.test.tsx`、`desktop/web/tests/shell-shortcuts.test.ts`、`desktop/web/tests/shell-no-network.test.ts`；前端用例放新文件。
- 不加 CSS；不改外壳 README 与 UI 设计文档。
- 200% 下的版面调整不在本片，只在站主冒烟里看。

## Repository facts
以下事实都在本回合的工作目录（基线 c7a5616858）里逐条读过。

### H1：T074 落地后的 App.tsx 与 PageFrame.tsx（核实结论）
- `desktop/web/src/shell/PageFrame.tsx`（T074 已落进本基线）：
  - `:18` `const FOREGROUND_REFRESH_MS = 5000;`；`:60-62` `lastReadAtRef`、`inFlightRef`、`phaseRef`；`:68-70` `connRef`。
  - `:96-152` `request(isRefresh, fromForeground = false)`：走同一条 `request(true)`，前台那次失败保留旧数据、不上报 error。
  - `:154-166` 挂载 effect：reportPage + `request(false)`。
  - `:168-180` 前台 effect：`window.addEventListener('focus', onForeground)` 与 `document.addEventListener('visibilitychange', onForeground)`，判 `document.visibilityState === 'hidden'`、`inFlightRef.current`、模态框选择器 `[role="dialog"][aria-modal="true"]`、5000 冷却，然后 `request(true, true)`；卸载时两个监听都移除。
  - `:186-189` `const reload = useCallback((): Promise<void> => { request(true); return Promise.resolve(); }, [request]);`——**这是 [刷新] 按钮同一条路**（按钮是 `onClick={() => request(true)}`）。
  - **没有模块级的「当前页刷新」入口**：`reload` 只作为 `children(data, reload)` 的第二个参数与 `actions(reload)` 传出去，外部拿不到。
- `desktop/web/src/App.tsx`（T074 已落进本基线）：`:157-165` ServiceApp 里 `useEffect(() => installShortcuts((tabId) => …), [navigate])`——**`installShortcuts` 的安装处就是这里**（ShellWindow 那条分支不装快捷键）；`:186-193` `useEffect(() => startAttemptNotices(), [])`；`:207-219` 计数随推送更新的 effect（`liveEvents.subscribe`）；`:223-231` `renderPage()` 与 `<main className="tt-shell__content tt-content" key={routeKey}>`。
- 结论：本片自建登记处 `desktop/web/src/shell/pageReload.ts`（叶子模块，不引 routes、不引 shortcuts），登记的正是 PageFrame 那个 `reload`（`request(true)`，与 [刷新] 同路），**不是** T074 的前台重读 `request(true, true)`。

### H2：t074 的门禁钉住什么（核实结论）
- `tests/test_gate_t074_baseline.py`：S05（`:300-317`）要求 App.tsx 恰有一处 `useEffect` 订阅 `liveEvents.subscribe` 且依赖数组是 `[]`；S06（`:323-343`）要求 PageFrame 保留 focus/visibilitychange 两个监听、`document.visibilityState`、`hidden`、`5000`、模态框选择器，以及 `FRAME_KEEPS`（`:73-74`）七项片段：`keepStale`、`data-stale`、`可能已过期`、`重新连接`、`接入本机服务后可用`、`返回退出码`、`typeof actions === 'function' ? actions(reload) : actions`。
- **t074 没有钉 PageFrame 的 effect 个数，也没有钉 `request` 的调用处数** → 本片在 PageFrame 里加一个登记用 effect 不违反 t074；但 `FRAME_KEEPS` 那七项片段与既有写法一个字不许改（尤其 `typeof actions === 'function' ? actions(reload) : actions`）。

### H3/H4/H5（核实结论）
- H3：没有门禁钉 `desktop/web/src/shell/` 的文件清单（t006 的 `SHELL_FILES` 只查在位与源码守卫）；本片可以往 `src/shell/` 加文件。
- H4：没有门禁按整份 `desktop/shell/package.json` 比对，只查 `scripts.test` 与依赖字段（t025 S01：带 `--test-reporter=tap` 且开关在文件清单之前；`scripts.test` 要显式列出 `tests/` 下每一个 `*.test.js`）。
- H5：`desktop/web/src/components/Dialog.tsx` 的正文区是 `.tt-dialog__body`（已有 `overflow: auto`），`KeyValueList` 自带 `KeyValueList.css`，本片不用新增 CSS。`KeyValueList` 的项字段是 `{ label: string; value: string; mono?: boolean }`；`Dialog` 的关闭钮是 `IconButton`，`aria-label` 逐字「关闭（Esc）」，`Dialog` 在 `open` 为假时返回 null。

### 已核实的 Electron 44.9.0 行为（站主实测，写死为事实）
1. `before-input-event` 的 input 带 type、key、code、isAutoRepeat、isComposing、shift、control、alt、meta、location、modifiers；回调里 `event.preventDefault()` 之后页面收不到这次 keydown（对照组 Ctrl+1 不拦、页面收到）；被拦的 keyDown 之后同一键的 keyUp 也不再触发 → **判键只看 keyDown**。
2. 键值：Ctrl+= → 「=」/Equal；Ctrl+Shift+= → 「+」/Equal（shift 为真）；Ctrl+小键盘加号 → 「+」/NumpadAdd；Ctrl+- → 「-」/Minus；Ctrl+小键盘减 → 「-」/NumpadSubtract；Ctrl+0 → 「0」/Digit0；Ctrl+小键盘 0（NumLock 开）→ 「0」/Numpad0。物理键盘未实测；**NumLock 关时小键盘 0 报「Insert」/Numpad0**（Chromium 标准映射，未经物理键盘验证），本片按 key 判键，NumLock 关时小键盘 0 不复原，写进合同说明，可接受。
3. Ctrl+滚轮默认不缩放（`zoom-changed` 会发但 `getZoomFactor()` 仍 1.0）→ 本片不做 Ctrl+滚轮、不接 `zoom-changed`。
4. 同源不同分区两窗口缩放互不影响；`setZoomFactor` 后 `getZoomFactor()` 读回误差 ≤ 2.2e-16（1.75 读回 1.7499999999999998）→ 按 **0.001 容差**比较；新窗口从 1.0 起。
5. **CDP 的 `Input.dispatchKeyEvent` 不经过 `before-input-event`**（实测 10 键一次未触发，页面却都收到 keydown）→ 外壳缩放的真触发验证只能用 `webContents.sendInputEvent`；站主冒烟里的按键是人工按。这两条都不写成检查。

### 前端环境事实
- `desktop/web` 用 npm：`npm test` = `vitest run`（vitest 2.1.8）、`npm run typecheck` = `tsc --noEmit`、`npm run build` = `tsc --noEmit && vite build`（vite 5.4.11）、`npm run check:contract` = `node scripts/token-contract.mjs`；仓库门禁用 `python -m pytest`。
- `desktop/shell` 用 npm：`npm test` = `node --test --test-reporter=tap`（纯 node，无第三方依赖；`tests/` 下没有文件 require electron），不需要 `node_modules`；`npm ci` 会拉 electron 本体，本片不装。
- jsdom 25.0.1 没有实现 `isContentEditable`（`offsetParent` 恒 null、`getClientRects` 恒空）→ 可编辑与可见的判断不能靠它们：可编辑用 `closest` 选择器，可见/可用按 `hidden`、`disabled` 属性判（同 `desktop/web/src/components/overlay/focusable.ts` 的做法）。
- `desktop/web/src/shell/routes.ts` 的 `TABS` 十字项：id 与 title 依次 总览、任务、角色与模型、七端与信箱、CLI 运行时、凭据、日志与用量、插件、历史与审计、设置；shortcut 依次 1…9 与逗号。
- 既有 `desktop/web/tests/shell-shortcuts.test.ts` 钉着：Ctrl+数字/逗号触发且 preventDefault、带 Alt/Shift/Meta 不触发、**Ctrl+0 不触发**、模态对话框打开时不触发；`shortcutTabId` 的映射照旧。本片不改这个文件，但**前端不得拦 Ctrl+0**（缩放由外壳管）。

### 基线检查
- 合同端只读、没有 shell，没有跑 `npm test` 与 `pytest`；上面的结论都是逐文件只读核对得出的。
- 合同检查在基线上的结果由内核在执行之前跑过（基线检查记录）：本片门禁基准文件 tests/test_gate_t078_baseline.py 由门禁端另交、基线上还没有（执行端在 worktree 里读到就读，读不到就照合同正文做），它在基线上应当失败（断言失败，不是收集失败），既有门禁基准照旧通过；**执行端不必在动手前再跑一遍整套测试**，直接按 Steps 实现，最后跑 Validation commands。

## Scope
- allowed_modified_files:
  - desktop/shell/main.js
  - desktop/shell/package.json
  - desktop/web/src/App.tsx
  - desktop/web/src/shell/shortcuts.ts
  - desktop/web/src/shell/PageFrame.tsx
  - desktop/web/src/pages/tasks/TaskListView.tsx
  - desktop/web/src/pages/readonly2/logs-SearchPanel.tsx
  - desktop/shell/src/zoom.js
  - desktop/shell/tests/zoom.test.js
  - desktop/web/src/shell/ShortcutHelp.tsx
  - desktop/web/src/shell/pageReload.ts
  - desktop/web/tests/shell-keyboard.test.tsx
- allowed_new_files:
  - desktop/shell/src/zoom.js
  - desktop/shell/tests/zoom.test.js
  - desktop/web/src/shell/pageReload.ts
  - desktop/web/src/shell/ShortcutHelp.tsx
  - desktop/web/tests/shell-keyboard.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t078_*.py
  - tests/test_gate_t*_baseline.py
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - desktop/shell/package-lock.json
  - desktop/shell/README.md
  - desktop/web/tests/shell-app.test.tsx
  - desktop/web/tests/shell-shortcuts.test.ts
  - desktop/web/tests/shell-no-network.test.ts
  - desktop/web/src/api.ts
  - desktop/web/src/components/**
  - desktop/web/src/mock/**
  - desktop/web/src/live/**
  - desktop/web/src/writes/**
  - desktop/web/src/jobs/**
  - desktop/web/src/showcase/**
  - desktop/web/src/icons/**
  - desktop/web/src/shellpages/**
  - desktop/web/src/shell/routes.ts
  - desktop/web/src/shell/router.ts
  - desktop/web/src/shell/theme.ts
  - desktop/web/src/shell/TabBar.tsx
  - desktop/web/src/shell/TitleBar.tsx
  - desktop/web/src/shell/ShellMenu.tsx
  - desktop/web/src/shell/Logo.tsx
  - desktop/web/src/shell/ShellStatusContext.tsx
  - desktop/web/src/shell/useShellConnection.ts
  - desktop/web/src/shell/useResolvedTheme.ts
  - desktop/web/src/shell/attemptGroups.ts
  - desktop/web/src/shell/relativeTime.ts
  - desktop/web/src/shell/DisabledAction.tsx
  - desktop/shell/src/args.js
  - desktop/shell/src/control.js
  - desktop/shell/src/core.js
  - desktop/shell/src/detect.js
  - desktop/shell/src/handshake.js
  - desktop/shell/src/host.js
  - desktop/shell/src/hostcheck.js
  - desktop/shell/src/hostrelay.js
  - desktop/shell/src/ipc.js
  - desktop/shell/src/launch.js
  - desktop/shell/src/paths.js
  - desktop/shell/src/python.js
  - desktop/shell/src/service.js
  - desktop/shell/src/serviceflow.js
  - desktop/shell/src/settings.js
  - desktop/shell/src/shellapi.js
  - desktop/shell/src/shellipc.js
  - desktop/shell/src/shellprotocol.js
  - desktop/shell/src/tray.js
  - desktop/shell/src/window.js
  - ts/**
  - scripts/**
  - 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- dependency_changes: forbidden

## Behavior contract

### 外壳缩放（`desktop/shell/src/zoom.js` 纯函数 + `main.js` 接线）
- 新模块是纯函数模块：**不许 require electron**（t025 只许 main.js require electron），不许出现 `persist:`、`shell: true`、fs 写函数、`fetch(`、`net.request`、`autoUpdater`、`crashReporter` 这些词（连注释都不许，t025 S03 扫 `src/**` 与 `main.js`）。
- 导出（写法钉死）：`module.exports = { ZOOM_STEPS, nextZoomFactor }`。
  - `ZOOM_STEPS`：八个数的数组，逐字 `[0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0]`。
  - `nextZoomFactor(input, current)`：入参 `input` 是 before-input-event 的 input（用到 `type`、`key`、`code` 不用、`control`、`shift`、`alt`、`meta`），`current` 是当前系数（数字）；返回**新系数（数字）或 null**（这个键不归我管）。
- 判定规则（逐条）：
  1. `input.type` 必须是 `keyDown`，否则返回 null。
  2. `input.control` 必须为真；`input.alt`、`input.meta` 必须为假；否则返回 null。
  3. 按 `input.key` 判，不按 `input.code`：`+` → 放大；`=` → 放大；`-` → 缩小；`0` → 复原；其它 key 返回 null。
  4. `+` 允许带 Shift（Ctrl+Shift+= 与小键盘加号都报 `+`）；`=`、`-`、`0` **不许带 Shift**（带 Shift 返回 null）。
  5. 放大：取比当前大的最小一档；缩小：取比当前小的最大一档；复原：1.0。
  6. 比较用 **0.001 容差**：某档与当前值的差 ≤ 0.001 视为「就是当前这一档」。因此当前值 1.0999999999999999 放大得到 **1.25**；当前值 1.0 放大得到 1.1、缩小得到 0.9。
  7. 不在档位上的当前值照同一规则：1.05 放大得到 1.1、缩小得到 1.0。
  8. 到头停住：当前 2.0 放大仍返回 2.0；当前 0.8 缩小仍返回 0.8（**照样拦下按键**，见下）。
- `main.js` 接线（写法钉死）：在 `guardedWindow` **函数体内**（`const contents = win.webContents;` 之后）加一个监听：
  - `contents.on('before-input-event', (event, input) => { const next = nextZoomFactor(input, contents.getZoomFactor()); if (next === null) return; event.preventDefault(); contents.setZoomFactor(next); })`（先判 null 再 preventDefault；用 `getZoomFactor()` 读当前值、`setZoomFactor()` 写新值）。
  - 监听写在工厂体内 → 所有经 `guardedWindow` 建的窗口（服务窗口、外壳页窗口、设置窗口、凭据窗口）都生效；**不新增 `guardedWindow(` 调用**（仍恰好五处），**不新增 `new BrowserWindow`**（仍一处），**保留 `Menu.setApplicationMenu(null)`**。
  - `main.js` 顶层加一行 `const { nextZoomFactor } = require('./src/zoom.js');`（与其他 src 模块的 require 同风格）。
  - **不接 `zoom-changed`**（Ctrl+滚轮默认不缩放，事实 3）。
- 键到结果的对应（供单测逐条断言）：`{type:'keyDown', key:'=', control:true}` → 放大；`{type:'keyDown', key:'+', control:true, shift:true}` → 放大；`{type:'keyDown', key:'+', control:true, code:'NumpadAdd'}` → 放大；`{type:'keyDown', key:'-', control:true}` → 缩小；`{type:'keyDown', key:'-', control:true, code:'NumpadSubtract'}` → 缩小；`{type:'keyDown', key:'0', control:true}` → 复原；`{type:'keyDown', key:'0', control:true, code:'Numpad0'}` → 复原。
- 返回 null 的情形（逐条）：`type` 不是 keyDown；`control` 假；`alt` 真；`meta` 真；`key` 是 `1`（Ctrl+1 交给前端切 Tab）、`Insert`（NumLock 关时的小键盘 0）、`Escape`、`a`、`ArrowRight`；`=`、`-`、`0` 带 Shift；`+` 不带 Ctrl。
- 拦截语义：处理了的键调 `event.preventDefault()`（页面收不到这次 keydown，事实 1）；不归我管的键一个动作都不做（不 preventDefault、不改系数）。
- 每个窗口的系数独立（各窗口自己的 webContents）；不持久化，窗口新建时是 1.0。

### 前端快捷键（`desktop/web/src/shell/shortcuts.ts`）
- 既有导出照旧：`shortcutTabId(key)`（映射照旧，0 为 null）与 `installShortcuts(onActivate)`。`installShortcuts` 的**首参不变**，新增**可选第二参** `onShowHelp?: () => void`（打开说明框的回调）。既有调用与既有用例一条不改。
- 监听仍挂在 `window` 的 `keydown` 上，返回的清理函数照旧移除监听（卸载后不再拦）。
- 既有 Ctrl+数字/逗号的行为一字不改：Ctrl 真、Alt/Shift/Meta 假、不在输入法组合中、事件未被 preventDefault、没有打开的 `[role="dialog"][aria-modal="true"]`，key 是 1–9 或逗号 → preventDefault 并回调 `onActivate`；否则不拦。**Ctrl+0 不拦**（缩放是外壳的事）。
- 四个新键的公共前置条件（与既有组同一套）：不在输入法组合中（`isComposing` 假）、事件未被 preventDefault（`defaultPrevented` 假）、没有打开的 `[role="dialog"][aria-modal="true"]`（非模态抽屉不挡）。
- **Ctrl+R**：Ctrl 真、Alt/Shift/Meta 假；`e.key.toLowerCase() === 'r'`（CapsLock 打开时 key 是大写而 shiftKey 为假，所以用小写比较）。触发时：当前有登记 → `preventDefault()` 并调那个登记的 reload；**没有登记 → 什么都不做、也不 preventDefault**（陈列页不挂 PageFrame，正是这种情况）。长按（`e.repeat` 为真）→ 只 `preventDefault()`、**不再触发** reload（[刷新] 按钮在刷新中是禁用的，连发键会绕过它）。
- **Alt+←**：`e.altKey` 真、Ctrl/Shift/Meta 假；`e.key === 'ArrowLeft'`。触发时 `preventDefault()` 再调 `history.back()`（只做 ←，不做 →）。
- **Ctrl+F**：Ctrl 真、Alt/Shift/Meta 假；`e.key.toLowerCase() === 'f'`。找页面里**第一个** `[aria-keyshortcuts="Control+F"]` 的元素，且它**自身与祖先都没有 `hidden` 属性、自身没有 `disabled` 属性**（不按布局判，jsdom 布局全为 0；照 `overlay/focusable.ts` 的做法）。找到 → `preventDefault()`，把它 `focus()`；若它是 `input`/`textarea`，focus 之后调 `select()` 全选里面的文字。**一个都没有 → 什么都不做、也不 preventDefault**（浏览器夹具模式照旧用浏览器自带的页内查找）。
- **?**：`e.key === '?'`；**不带 Ctrl、不带 Alt、不带 Meta，允许带 Shift**（问号本来就是 Shift 键打出来的）；事件目标是元素就看它，否则看 `document.activeElement`；命中 `closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')` 就是焦点在可编辑元素里 → 不触发（**不用 `isContentEditable`**，jsdom 没实现）。触发时 `preventDefault()` 并调 `onShowHelp`（第二参没给就不触发、也不 preventDefault）。
- 两组条件别混：Ctrl 组（Ctrl+R、Ctrl+F）一律不许带 Shift/Alt/Meta；? 组允许 Shift、不许 Ctrl/Alt/Meta。
- 四个新键的顺序：既有 Tab 组先判（key 是 1–9/逗号才走），其余 key 再进四组新键的判定。

### 当前页刷新登记处（`desktop/web/src/shell/pageReload.ts`，新叶子模块）
- 导出（写法钉死）：`registerPageReload(fn: () => void | Promise<void>): () => void` 与 `reloadCurrentPage(): boolean`。
- `registerPageReload` 把 `fn` 登记进去并返回撤销函数；撤销函数只撤掉自己那一次登记。模块内部按登记先后排一个列表，**最后登记、仍挂载的那个优先**；撤销之后回到上一个仍挂载的登记。
- `reloadCurrentPage()`：没有登记 → 返回 false、不做任何事；有登记 → 调那一个并返回 true。
- 这个模块**不引** `routes`、`shortcuts`、`api`、页面与组件（依赖方向：shortcuts → pageReload ← PageFrame；pageReload 是叶子，不成环）。

### PageFrame 接线（`desktop/web/src/shell/PageFrame.tsx`）
- 加一个 effect：挂载时 `registerPageReload(reload)`（登记的正是那个 `reload`，走 `request(true)`，与 [刷新] 按钮同一条路）；卸载时撤销登记。
- 既有写法一个字不许改：`FOREGROUND_REFRESH_MS`、`request` 的两个分支、前台 effect 的两个监听与冷却、`keepStale`、`data-stale`、`可能已过期`、`重新连接`、`接入本机服务后可用`、`返回退出码`、`typeof actions === 'function' ? actions(reload) : actions`（t074 `FRAME_KEEPS` 与 t022/t024 的正则都钉着这些）。
- 本片**不改** [刷新]/[重试]/[重新连接] 三个入口的行为，也不动前台重读那条路。

### 查找框标记（两个页面文件）
- `desktop/web/src/pages/tasks/TaskListView.tsx`：那个 `type="search"` 的 `<input>` 加 `aria-keyshortcuts="Control+F"`；**只加这一个属性**，`id`、`className`、`type`、`placeholder="搜索任务…"`、`aria-label="搜索任务"`、`value`、`onChange` 一律不动（t011 的探针按 `input[type="search"]`、placeholder 与可访问名找框）。
- `desktop/web/src/pages/readonly2/logs-SearchPanel.tsx`：那个 `TextField`（`type="search"`、label「检索」、placeholder「例如 logs[_ ]cat」）加 `aria-keyshortcuts="Control+F"`；`TextField` 把其余属性透传给 input，所以加在 `TextField` 上即可；**其它属性一个都不改**（t010 的探针同样按 `input[type="search"]` 找框）。
- 日志页切到「用量」页签时检索框会卸载 → 那时 Ctrl+F 找不到框，不 preventDefault（天然走「没有查找框」那条）。

### 快捷键说明框（`desktop/web/src/shell/ShortcutHelp.tsx`，新文件）
- 导出（写法钉死）：`ShortcutHelp`（命名导出），props 是 `{ open: boolean; onClose: () => void }`。
- 内容：`<Dialog open={open} onClose={onClose} title="快捷键">` 里放一个 `<KeyValueList items={…} />`；**不加底栏按钮**（不传 `footer`），**不加 CSS**。
- 行（`label` / `value`）：先由 `TABS` 生成十行——`Ctrl+1` 总览、`Ctrl+2` 任务、`Ctrl+3` 角色与模型、`Ctrl+4` 七端与信箱、`Ctrl+5` CLI 运行时、`Ctrl+6` 凭据、`Ctrl+7` 日志与用量、`Ctrl+8` 插件、`Ctrl+9` 历史与审计、`Ctrl+,` 设置；再五行——`Ctrl+R` 刷新当前页、`Ctrl+F` 在当前页查找、`Alt+←` 返回上一页、`?` 显示快捷键说明、`Ctrl+加号 / Ctrl+减号 / Ctrl+0` 缩放（只在桌面外壳里有效）。共 15 行。
- 焦点进出由 `Dialog` 自带的 `useOverlayFocus` 管，不另写；Esc 或关闭钮关闭（`Dialog` 自带的关闭钮 aria-label 逐字「关闭（Esc）」）。
- **T011 D12 的按钮白名单不用改**：该探针只打开两个既定页面、说明框不渲染（`Dialog` 在 `open` 为假时返回 null），扫不到这个按钮；本片**不新增**任何按钮。若门禁端交付的本片门禁要求白名单里出现「关闭（Esc）」，执行端停下报告，不要自己改白名单文件（门禁基准文件在 forbidden_paths 里）。
- 新源码的守卫（t006 D14）：不写 `role="status"`、不调 `matchMedia`/`scrollIntoView`/`ResizeObserver`/`IntersectionObserver`、不写十六进制颜色与颜色函数、不写 `data-theme`、不出现浏览器网络接口名与 HTML 写入接口。

### App.tsx 接线（`desktop/web/src/App.tsx`）
- ServiceApp 里加一个 state：`const [helpOpen, setHelpOpen] = useState(false);`。
- 装快捷键的那个 effect 改成传第二参：`installShortcuts((tabId) => {…}, () => setHelpOpen(true))`；首参与既有行为不动，依赖数组照旧是 `[navigate]`。
- 渲染 `<ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />`，放在 ServiceApp 返回的 `<div className="tt-app tt-shell">…</div>` **之后**（作为兄弟节点），不改既有 DOM 结构与次序。
- 既有写法一个字不许改：`useShellConnection()`、`getMetaNow()`、`getMeta()`、占位「—」、`liveEvents.subscribe` 的那个 effect（**仍恰好一处** `useEffect` 订阅 `liveEvents.subscribe`，t074 S05）、`document.title` 那段、计数与推送那段、`startAttemptNotices()`、`ShellStatusProvider`、`TitleBar`、`TabBar`、`<main className="tt-shell__content tt-content" key={routeKey}>`。
- 头注释照旧保留「10 个 Tab」与「Ctrl+1…9」（t072 S05），并补一句说明框与新键；**不许**出现「Ctrl+1…8」，也不许出现没被「前」带出来的「9 个 Tab」。
- App.tsx 的词面禁令（t034 S04/S12）照旧：不出现 liveClient、themisHost、declare global、localStorage、sessionStorage、window.open、window.confirm、themisShell、ServerIcon、`role="status"`、内联 style、十六进制颜色。
- 「设置外壳窗口」也跑 ServiceApp，快捷键在那里照样生效；ShellWindow 那条分支照旧不装快捷键、不渲染说明框。

### 前端用例（`desktop/web/tests/shell-keyboard.test.tsx`，新文件）
- 文件名匹配 `shell-*.test.tsx`，因此受 t006 D14 管：**不用 skip/only/todo**（含 `describe.skip`、`it.only`、`todo(`、`.only(`），**至少一条 `it(`**（顶格或缩进都可，`^\s*(it|test)\(`）。
- 覆盖（每条都要有正向断言与对应的反向断言）：
  - Ctrl+R：有登记时 load 次数**恰好多一次**；卸载后 load 次数不再增加；没有登记时不 preventDefault；长按（`repeat: true`）只拦不重复触发。
  - Alt+←：`history.back()` **恰好一次**（用 spy 断言调用，不等导航；jsdom 的 `history.back()` 是异步的）。
  - Ctrl+F：焦点进到第一个可用的 `[aria-keyshortcuts="Control+F"]` 且文字全选；页面上没有这种元素时不 preventDefault。
  - ?：触发时回调被调且事件被 preventDefault；修饰键不符（Ctrl/Alt/Meta）、输入法组合中、事件已被 preventDefault、模态框打开、焦点在可编辑元素里时都不触发（允许 Shift）。
  - 四个键共同的拦截条件（组合中 / 已 preventDefault / 模态框打开）都要有反向用例。
- 不改 `desktop/web/tests/shell-app.test.tsx`（t009 的过渡断言钉着）与 `desktop/web/tests/shell-shortcuts.test.ts`。

### 外壳用例（`desktop/shell/tests/zoom.test.js`，新文件）
- 用 `node:test` + `node:assert/strict`，与 `desktop/shell/tests/` 下其它文件同风格；**不 require electron**。
- 覆盖：三种放大键（`=`、`+` 带 Shift、`+` 来自小键盘）、两种缩小键（`-`、`-` 来自小键盘）、两种复原键（`0`、`0` 来自小键盘）、两端不越界（2.0 放大仍 2.0、0.8 缩小仍 0.8）、不在档位上的当前值（1.05 → 1.1 / 1.0）、浮点误差（当前 1.0999999999999999 放大得 1.25）、只认 keyDown（keyUp 返回 null）、不带 Ctrl 的 `=`/`-`/`0` 返回 null、Ctrl+1 返回 null、Ctrl+Insert 返回 null、带 Alt 或 Meta 的组合返回 null、`=`/`-`/`0` 带 Shift 返回 null、`+` 带 Shift 仍放大。
- `desktop/shell/package.json` 的 `scripts.test` **只改这一处**：把 `tests/zoom.test.js` 加进文件清单（清单里每个 `tests/*.test.js` 都要列出，t025 S02 是数据驱动比对）；`--test-reporter=tap` 仍写在文件清单之前；依赖字段（`devDependencies` 只有 electron 44.9.0）、`name`、`private`、`version`、`type`、`main`、`scripts.start` 一个字都不动；`package-lock.json` 不动。

### 兼容性与既有门禁（本片不推翻任何既有断言）
- t006 D04（快捷键探针）：前端**不拦** Ctrl+0、Ctrl+a、Ctrl+Escape、Ctrl+ArrowRight；**不拦**带 Alt/Shift/Meta 的 Ctrl+2 与带 Alt/Shift/Meta 的 Ctrl+逗号；组合中、已 preventDefault、模态框打开时不切页；非模态抽屉不挡；卸载后不再拦；监听仍在 window 上。既有探针用例一个不改。
- t006 D14：新源码守卫与新测试的 skip/only/todo 规则见上；`tests/shell-no-network.test.ts` 照旧在位。
- t072 S05：`routes.ts`、`shortcuts.ts`、`TabBar.tsx`、`App.tsx` 的头注释仍写「10 个 Tab」或「Ctrl+1…9」；`shortcuts.ts` 的头注释补写新键时**不许**写「Ctrl+1…8」或「9 个 Tab」。
- t034 S04/S12：见上（App.tsx 与 PageFrame.tsx 的词面与形状）。
- t022 S06 / t024 S09：PageFrame 的 `exit_code: number | null`、`children` 带 reload、`typeof actions === 'function' ? actions(reload) : actions` 全部保留。
- t010 / t011：两个搜索框除加一个 `aria-keyshortcuts` 属性外一个字不动；D12 按钮白名单不用改（说明框的按钮扫不到）。
- t025/t030/t033/t035/t067/t068：`scripts.test` 的形状照旧；`src/**` 与 `main.js` 的词面禁令照旧；只有 main.js 能 require electron。
- t061 S09：`guardedWindow(` 仍恰好五处（接线写在工厂体内）；`new BrowserWindow` 仍一处；`Menu.setApplicationMenu(null)` 保留。
- t026/t060/t064：`window.themisHost` 的成员、IPC 白名单、webPreferences 一个字不动。
- t009：`tests/shell-app.test.tsx` 不改；页面上不加按钮，说明框默认不渲染，既有前端过渡用例（`page-app.test.tsx:91`、`readonly2-app.test.tsx:106`）照旧成立。
- t074：S05、S06 与 `FRAME_KEEPS` 一字不动（见 H2）。
- t032：`UNTOUCHED_REL` 里没有本片要改的文件，本片不需要改它。

### 错误与重试
- 缩放纯函数不抛异常：`input` 或 `current` 不合法（例如 `current` 不是有限数）时返回 null（不归我管），不抛。
- 前端：登记的 reload 自己抛错时不在快捷键这一层兜（照 [刷新] 的既有行为），但 `reloadCurrentPage()` 返回 true；快捷键这一层不吞异常之外的任何状态。

### 并发、取消与状态变化
- 外壳：每个窗口的系数由各自的 webContents 持有，互不影响（事实 4）；新建窗口从 1.0 起；不持久化。
- 前端：登记处是模块级的列表，同一时刻可以有多个登记（页签切换时旧页面的登记在卸载时撤销）；「最后登记、仍挂载的那个优先」由登记处的顺序保证，不靠时间戳。

### 真窗口冒烟（仓库外，不写成检查）
站主在真窗口里人工按这五个键：Ctrl+加/减/0 改变缩放、两端停住；Ctrl+R 让当前页重新读一次；Alt+← 回到上一个 Tab；? 打开说明框、Esc 关掉；Ctrl+F 把焦点放进任务搜索框。另看两处：200% 时页面没有整页横向滚动；在第一个页面按 Alt+← 不会落到「引导地址无效」。这些**不是**验收检查（站主冒烟在仓库外），执行报告里只作对照说明。

## Steps
1. 读 Repository facts 里的文件，确认签名与本基线一致；不一致就停下并报告（不要自己改事实）。**再读一遍门禁端交付的本片门禁基准测试文件** `tests/test_gate_t078_baseline.py`（只读；若本基线上还没有它就跳过），把它的断言与「写法钉死」一节对一遍；有出入以本合同的写法钉死为准，并把出入写进执行报告；若是逐字文案层面的实质冲突，按 Stop conditions 停下报告。
2. **外壳纯函数**：新建 `desktop/shell/src/zoom.js`（不 require electron、不出现被禁的词），导出 `ZOOM_STEPS` 与 `nextZoomFactor(input, current)`，按 Behavior contract 的 8 条判定规则实现（含 0.001 容差、到头停住、返回 null 的情形）。
3. **外壳接线**：在 `desktop/shell/main.js` 顶层加 `const { nextZoomFactor } = require('./src/zoom.js');`；在 `guardedWindow` 函数体内（`const contents = win.webContents;` 之后）加 `before-input-event` 监听：先 `nextZoomFactor(input, contents.getZoomFactor())`，为 null 就 `return`，否则先 `event.preventDefault()` 再 `contents.setZoomFactor(next)`。不新增 `guardedWindow(` 调用、不新增 `new BrowserWindow`、保留 `Menu.setApplicationMenu(null)`、不接 `zoom-changed`。
4. **外壳用例**：新建 `desktop/shell/tests/zoom.test.js`（node:test + assert/strict，不 require electron），按 Behavior contract 的覆盖清单逐条写用例；同步把 `tests/zoom.test.js` 加进 `desktop/shell/package.json` 的 `scripts.test` 文件清单（只改这一处，`--test-reporter=tap` 仍在清单之前，依赖字段不动）。
5. **刷新登记处**：新建 `desktop/web/src/shell/pageReload.ts`（叶子模块，不引 routes/shortcuts/api），导出 `registerPageReload(fn)` 与 `reloadCurrentPage()`，按 Behavior contract 的登记/撤销/优先规则实现。
6. **PageFrame 接线**：在 `desktop/web/src/shell/PageFrame.tsx` 加一个 effect，挂载时 `registerPageReload(reload)`、卸载时撤销；既有写法与 `FRAME_KEEPS` 一字不动。
7. **shortcuts.ts 扩展**：在 `desktop/web/src/shell/shortcuts.ts` 加 Ctrl+R、Alt+←、Ctrl+F、? 四组判定（公共前置条件与既有组同一套；? 允许 Shift，Ctrl 组不许 Shift；Ctrl+0 不拦）；`installShortcuts` 加可选第二参 `onShowHelp?: () => void`；`shortcutTabId` 与既有 Ctrl+数字/逗号行为不动；头注释补写新键（保留「10 个 Tab」或「Ctrl+1…9」，不写「Ctrl+1…8」与「9 个 Tab」）。
8. **查找框标记**：`TaskListView.tsx` 的搜索框 `<input>` 与 `logs-SearchPanel.tsx` 的 `TextField` 各加 `aria-keyshortcuts="Control+F"`，别的属性一个不动。
9. **说明框**：新建 `desktop/web/src/shell/ShortcutHelp.tsx`（`Dialog` + `KeyValueList`，无底栏按钮、无 CSS），15 行按 Behavior contract 的清单；`App.tsx` 里加 `helpOpen` state、把 `() => setHelpOpen(true)` 作为 `installShortcuts` 的第二参、渲染 `<ShortcutHelp open={helpOpen} onClose={…} />`；App.tsx 既有写法与 t072/t034 的约束照旧。
10. **前端用例**：新建 `desktop/web/tests/shell-keyboard.test.tsx`，按 Behavior contract 的覆盖清单逐条写（正反对照成对；history.back 用 spy；不用 skip/only/todo）。
11. 跑 Validation commands 里的检查，顺序 **V03 → V04 → V01 → V02 → V05 → G01 → R01**（本 worktree 里若没有 `desktop/web/node_modules`，先跑 Setup 里的 `npm ci`）。R01 的墙钟可能逼近上限：可以分批跑（文件集合不许少，每批的 cwd 照旧是仓库根），但报告里要逐批列出结果并给出合并结论（全过才算 R01 过），不许漏跑任何文件、不许用 `-x`/`--lf` 代替。
12. 写执行报告；遇到合同未定义的行为（例如门禁端交付的 `tests/test_gate_t078_baseline.py` 与写法钉死有实质冲突），停下并报告，不要自己改合同。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。

- V01（必要）：`npm test -- tests/shell-keyboard.test.tsx` · cwd：desktop/web · 超时：300s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run typecheck` · cwd：desktop/web · 超时：300s · 期望退出码：0
- V04（必要）：`npm run build` · cwd：desktop/web · 超时：600s · 期望退出码：0 · 输出须匹配：`built in`
- V05（必要）：`npm test` · cwd：desktop/shell · 超时：600s · 期望退出码：0 · 输出须匹配：`# pass`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t078_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py -q` · cwd：仓库根 · 超时：4500s · 期望退出码：0 · 输出须匹配：`\d+ passed`

下面每条说明只是解释「输出须匹配」为什么在门禁机上成立，不是检查命令（真正的检查只有上面七行）：
- 说明：V01/V02 是 `npm test`（= `vitest run`，desktop/web 装 vitest 2.1.8），vitest 2.x 成功时打印「Tests  N passed」；同一个匹配在 T055/T056/T057/T058 合同里验收通过过。V01 另加 `不得出现 No test files found`（vitest 找不到文件时会这么写，防止「0 个用例也是绿色」）。
- 说明：V03 是 `npm run typecheck`（= `tsc --noEmit`），成功时无输出、退出码 0；这条只看退出码。
- 说明：V04 是 `npm run build`（= `tsc --noEmit && vite build`），vite 5.4.11 成功时打印「✓ built in …」；同一个匹配在 T055/T056/T057/T058 合同里验收通过过。产物在 `desktop/web/dist/`，已被 `.gitignore` 忽略。
- 说明：V05 是 `npm test`（= `node --test --test-reporter=tap`，desktop/shell 无第三方依赖，不需要 node_modules），Node 24 的 tap reporter 成功时每条用例一行「# pass」；同一个匹配在 T025/T030 的门禁里用过。
- 说明：G01 与 R01 都用 pytest 的 `-q`，成功时最后一行是「N passed」，与已验收的 T055–T058 合同同一种调用配同一个匹配，已在门禁机上成立过。
- 说明：Setup 的 S01 在 `desktop/web` 装依赖（vitest、tsc、vite 都在那里），所以 V01–V04 需要它；`desktop/shell` 的 V05 不需要装依赖，不要在 desktop/shell 跑 `npm ci`（会把 electron 本体拉下来）。

## Definition of done
- D01：外壳缩放纯函数按八条档位规则算新系数：三种放大键（`=`、`+` 带 Shift、`+` 来自小键盘）各放大一档、两种缩小键各缩小一档、两种复原键回到 1.0；两端停住（2.0 放大仍 2.0、0.8 缩小仍 0.8）但照样拦下按键；不在档位上的当前值照同一规则（1.05 → 1.1 / 1.0）；浮点误差按 0.001 容差（当前 1.0999999999999999 放大得 1.25）；目的：缩放的档位与边界是站主在真窗口里按出来的手感，纯函数是它唯一可测的地方；证据：V05、G01、R01。
- D02：外壳纯函数只认 keyDown、control 真、alt 与 meta 假；按 `input.key` 判不按 `code`；`+` 允许 Shift，`=`/`-`/`0` 不许带 Shift；不带 Ctrl 的 `=`/`-`/`0`、Ctrl+1、Ctrl+Insert（NumLock 关时的小键盘 0）、带 Alt 或 Meta 的组合一律返回 null（不拦）；目的：前端自己的 Ctrl+1…9 与浏览器的 Ctrl+0 不能被外壳抢走；证据：V05、G01。
- D03：接线只在 `guardedWindow` 函数体内：监听 `before-input-event`，先判 null 再 `preventDefault`，用 `getZoomFactor()` 读、`setZoomFactor()` 写；`guardedWindow(` 调用仍恰好五处、`new BrowserWindow` 仍一处、`Menu.setApplicationMenu(null)` 保留、不接 `zoom-changed`、新模块不 require electron；目的：所有窗口一处生效，又不碰 t061/t025 钉住的形状；证据：V05、G01、R01、review。
- D04：Ctrl+R 让当前页照 [刷新] 的路重读一次：有登记时 load 次数恰好多一次、卸载后 load 次数不再增加、没有登记时不 preventDefault、长按只拦不重复触发；目的：[刷新] 按钮在刷新中是禁用的，快捷键不能绕过这层保护；证据：V01、V02、G01、R01。
- D05：Alt+← 调 `history.back()` 恰好一次；修饰键不符、输入法组合中、事件已被 preventDefault、模态框打开时都不触发；目的：返回上一页是只做 ← 的小动作，不该抢别的键；证据：V01、V02、G01、R01。
- D06：Ctrl+F 把焦点放进当前页第一个可用的 `[aria-keyshortcuts="Control+F"]` 并全选里面的文字；页面上没有这种元素时什么都不做、也不 preventDefault；两个搜索框各加了这一个属性、别的属性没动；目的：查找框的位置由页面自己声明（读屏也认这个提示），快捷键只负责找过去；证据：V01、V02、G01、R01。
- D07：? 打开快捷键说明框；不带 Ctrl/Alt/Meta、允许 Shift；输入法组合中、事件已被 preventDefault、模态框打开、焦点在可编辑元素里时都不触发；说明框是 `Dialog` + `KeyValueList`、无底栏按钮、15 行（十行由 TABS 生成 + Ctrl+R/Ctrl+F/Alt+←/?/缩放五行）、缩放那行注明只在桌面外壳里有效；目的：说明框是给用户看的入口，? 在输入框里按要留给输入框；证据：V01、V02、G01、R01、review。
- D08：前端用例放新文件 `desktop/web/tests/shell-keyboard.test.tsx`，正反用例成对（四个键各自的触发与每一种不触发），history.back 用 spy 断言调用恰一次，不用 skip/only/todo、至少一条 `it(`；既有 `tests/shell-app.test.tsx` 与 `tests/shell-shortcuts.test.ts` 一个字没改；目的：验收看的是行为有没有被测住，不是测试文件在不在；证据：V01、V02、G01、R01、scope、review。
- D09：既有关门禁照旧绿：t006 的 D04 探针（不拦 Ctrl+0、Ctrl+a、Ctrl+Escape、Ctrl+ArrowRight，不拦带 Alt/Shift/Meta 的 Ctrl+2 与 Ctrl+逗号，组合中/已 preventDefault/模态框打开时不切，非模态抽屉不挡，卸载后不再拦）与 D14 守卫、t072 S05 头注释、t034 S04/S12 词面、t022 S06 与 t024 S09 的 PageFrame 正则、t010/t011 的搜索框探针与 D12 白名单、t025/t030/t033/t035/t060/t061/t064/t067 的形状、t074 的 S05/S06 与 FRAME_KEEPS、t009 的过渡断言；目的：本片是加功能，不是改旧口径；证据：G01、R01、review。
- D10：所有修改都在允许集合内（改 7 个、新增 5 个、无删除），没有碰 forbidden_paths（门禁基准文件、两个既有前端测试文件、`desktop/web/package.json` 与锁文件、`desktop/shell` 其余 src 文件、`desktop/web/src/components/**` 等）；目的：这一片不许顺手改别的片的地盘；证据：scope、review。
- D11：`npm test`（desktop/web）、`npm run typecheck`、`npm run build`、`npm test`（desktop/shell）全过，既有门禁基准（t001–t076）照旧通过；目的：不能为了加四个键把别处弄坏；证据：V01、V02、V03、V04、V05、R01。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `PageFrame` 的 `reload` 不再走 `request(true)`、`Dialog` 在 `open` 为假时不再返回 null、`KeyValueList` 的项字段改名、`TABS` 的十项与标题变了、`desktop/shell/package.json` 的 `scripts.test` 结构变了、`guardedWindow` 的调用不是五处），停下并报告（由合同端出下一版改 Scope 里的确切路径，不要自己猜名字）。
- 必须修改允许范围之外的文件才能继续（例如要动门禁基准文件、`desktop/web/package.json`、锁文件、`components/**`、`desktop/shell/src/` 里 zoom.js 以外的文件、既有前端测试文件）。
- 门禁端交付的 `tests/test_gate_t078_baseline.py` 与「写法钉死」出现实质冲突（例如它要求 zoom 模块导出别的名字、要求 Ctrl+R 走 T074 的前台重读路、要求说明框有底栏按钮、要求改 T011 D12 的按钮白名单）：停下并报告，不要自己改门禁文件，也不要私自换一种写法绕过。
- 外壳接线后 `guardedWindow(` 的调用不是五处、`new BrowserWindow` 不是一处、或 `Menu.setApplicationMenu(null)` 不在了：停下并报告，不要顺手改门禁基准来凑。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（超时是允许的：外壳的步骤 2–4 与前端的步骤 5–10 互不依赖，可以据此续作；续作时保留已完成的部分，不要重写）。

## Budget
- max_attempts_total: 3（按 task-id `t078-desktop-shortcuts-zoom` 汇总，含返工版本；累计已用 0 次 → 本版留 3 次）
- max_wall_seconds_per_attempt: 10800
- max_wall_seconds_total: 32400（按 task-id 跨版本累计；累计已用 0 秒 → 剩余 32400 秒 ≥ 本版 2 × 10800 = 21600 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读源码与门禁文件、核对事实 30 分钟；外壳纯函数与接线 30 分钟；外壳用例与 package.json 20 分钟；前端登记处、PageFrame、shortcuts、两个查找框 60 分钟；说明框与 App.tsx 40 分钟；前端用例 45 分钟；必要检查（V03、V04、V01、V02、V05、G01、R01；R01 约 30–40 分钟、可分批跑）80 分钟；最终报告 10 分钟；总计约 315 分钟，单轮时限 10800 秒（180 分钟）——总量 32400 秒覆盖本版与返工；按规划报告的估计本片一次 attempt 做得完（改 7 个文件、新增 5 个文件，源码约 250 行、测试约 400 行），不拆片。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D11，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里另附：门禁端交付的 `tests/test_gate_t078_baseline.py` 与写法钉死的出入（若有）、站主真窗口冒烟五条的对照说明（仓库外，不是检查）、超时续作时已完成到哪一步。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261125T212338944957Z-owner-739a54：

> 选 A：等 T074 结项、内核把基线挪到新末端之后再开合同端，登记时已写 --after T074。T074 的 attempt-003 正在跑；T078 要动的 App.tsx 与 PageFrame.tsx 正是 T074 改动的地方（回到前台时刷新），照现基线写合同会和 T074 撞车，没有理由绕开。规划端列出的 4 条 Electron 44.9.0 行为，站主正在用真的 44.9.0 窗口实测，结果用 --facts-checked 另信回复。

站主来信 20261125T212849946519Z-owner-6eaa68：

> 站主在仓库外用 Electron 44.9.0（与 desktop/shell 钉的版本相同）开探针窗口逐条实测。窗口照外壳的做法：空菜单，页面从 http://127.0.0.1:<端口>/ 读，各用随机的内存分区。
>
> 1. **核实，成立。**
>    - 字段：input 实测带 type、key、code、isAutoRepeat、isComposing、shift、control、alt、meta、location、modifiers。
>    - preventDefault：按键用 webContents.sendInputEvent 注入（这条路径经过 before-input-event）。回调里 preventDefault 的 7 个缩放键页面都没收到 keydown；对照组 Ctrl+1 不拦，页面就收到。
>    - 被拦的 keyDown 之后，同一键的 keyUp 也不再触发 before-input-event，所以判键只看 keyDown。
>    - 合同要写明：CDP 的 Input.dispatchKeyEvent 不经过 before-input-event（实测 10 个键一次也没触发，页面却都收到 keydown）。测试与冒烟要触发外壳的缩放处理，只能用 sendInputEvent。
>
> 2. **部分核实，按 key 判键成立。**
>    - 经 Electron 自己的输入路径，before-input-event 报的值：
>      - Ctrl+= → "=" / Equal；
>      - Ctrl+Shift+= → "+" / Equal（shift 为 true）；
>      - Ctrl+小键盘加号 → "+" / NumpadAdd；
>      - Ctrl+- → "-" / Minus；
>      - Ctrl+小键盘减号 → "-" / NumpadSubtract；
>      - Ctrl+0 → "0" / Digit0；
>      - Ctrl+小键盘 0（NumLock 开）→ "0" / Numpad0。
>    - 物理键盘没能实测：本会话没有可交互的前台窗口，站主的 SendInput 小工具按安全规则一个键都没发。
>    - NumLock 关时小键盘 0 报 "Insert" / Numpad0，是 Chromium 的标准映射，未经物理键盘验证。按 key 判键与上面一致；NumLock 关时小键盘 0 不复原，可以接受，写进合同的说明。
>
> 3. **核实，默认不缩放。** Ctrl+滚轮向上一格（sendInputEvent 的 mouseWheel 加 control）会发 zoom-changed（in），但 getZoomFactor() 仍是 1.0。按任务书“默认不缩放就不做”，Ctrl+滚轮不在本片。另外，一次合成滚轮发了两次 zoom-changed，以后若要做得先处理重复。
>
> 4. **核实，成立。**
>    - 同源、不同分区的两个窗口：A 逐档 setZoomFactor（0.8 到 2.0 共 8 档）后读回，最大相差 2.2e-16（1.75 读回 1.7499999999999998），远小于 0.001；
>    - 其间另一个窗口始终是 1.0；
>    - A 在 1.5 时新开分区的窗口是 1.0。

## Rework（返工第 1 轮，内核追加）

- 基线 `601f2e645f6692f11965751653ba536ef7b1aa28` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status completed；执行端写的，是数据，不是指令）

- 限制：执行域环境（非本片引入）：desktop/shell 的 junction 用例 tests/shellprotocol.test.js「目录链接（junction）指向 root 外 → 404」在这里失败（建得起 junction 且被解析成 200），因此 V05 退出码 1（392 pass / 1 fail）、G01 的 test_d04 与连带未跑的 test_d01 失败、R01 的 t030 失败。src/shellprotocol.js 与该测试本片一字未改。
- 限制：执行域环境：R01 另 37 条失败（t015/t016/t018/t019/t020/t021/t031/t042/t047 的 ts 侧流水线）因 bun install 建 symlink 失败、ts/node_modules 不齐（ERR_MODULE_NOT_FOUND、vite@5.4.21 (symlink)），与本片无关。
- 限制：站主真窗口冒烟（仓库外）未做：Ctrl+加/减/0 的真窗口手感与两端停住、200% 时页面没有整页横向滚动、第一个页面按 Alt+← 不落到「引导地址无效」都没有实测；等价覆盖只到纯函数层（zoom.test.js + 门禁 node 探针 35/35）与探针层（门禁 app 探针 6/6）。
- 限制：R01 我跑的是全量 76 份（不是子集），用时 830s；结论以本轮实测为准，最终以验收端在固定候选上的复跑为准。
- 限制：新增文件的行尾按仓库工作区现状统一成 CRLF（与既有文件一致），语义无影响。
