# TASK: t067-desktop-tray

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 1db19c8d058f5866f2cc872f76f939dbffbb34bf
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
外壳页分支在服务窗口第一次打开时建**一个**系统托盘：图标用 `assets/icon-32.png`，提示文字 `Themis Tally — <仓库名>`，菜单两项 [显示窗口] 与 [退出]。用户关掉服务窗口**只隐藏**（服务继续跑、设置窗口与外壳页的状态都不变）；[显示窗口] 与单实例的 second-instance 都能把隐藏或最小化的窗口还原、显示、聚焦；[退出] 与主进程调 `app.quit()` 走同一条挂在 `before-quit` 上的收尾（先关设置窗口、再收服务，服务以 0 退出外壳才以 0 退出），托盘随退出销毁。

## Non-goals
- `desktop/web/**` 与 `ts/**` 一个字不改（前端一条不碰）；不新增依赖（`desktop/shell/package.json` 只改 `scripts.test`，锁文件一字不动）。
- 带参数起服务的分支（`--repo …`）行为不变：不建托盘、不注册 `before-quit`、不挂关窗拦截。
- 不做：点系统通知把窗口带到前面、托盘菜单里切换仓库、最小化到托盘、开机自启、托盘图标随主题换色、打包。
- 外壳 IPC、外壳页协议、`createShellApi` 的十个成员、`src/settings.js` 的键表、`src/serviceflow.js` 的状态机一字不改。
- 不改 `desktop/shell/src/**` 里除新增 `src/tray.js` 以外的任何文件；不删改既有测试文件（新增测试文件写进 `scripts.test`）。
- 旧门禁只许改 `tests/test_gate_t064_baseline.py` 一处断言（连带两处描述文字）；过渡断言与前端两条（过渡）用例一条不推翻。

## Repository facts
- 入口：`desktop/shell/main.js` 的 `runShellPage()`（外壳页分支，基线 L52 起）与 `app.whenReady()`（带参数分支，L456 起）。本片只动 `runShellPage` 这一支。
- 调用关系与现有约定（基线 `cd5e13de`，行号照此）：
  - L5：`const { app, BrowserWindow, session, Menu, ipcMain, shell, dialog, Notification, protocol, nativeTheme } = require("electron");`（没有 Tray 与 nativeImage）。
  - L52-68：单实例。`app.requestSingleInstanceLock()` 拿不到就 `app.exit(0); return;`；拿到就注册 `app.on("second-instance", …)`（优先活着的 `serviceWindow`，其次活着的 `shellWin`；`isMinimized()` 时 `restore()`，然后 `focus()`，**没有 show()**）。`const root = path.join(__dirname, "..", "web", "dist");` 在其后。
  - L88-101：`let shellWin = null; let settingsWin = null; let closedByShell = false; let userClosedShell;`（`shellClosedByUser` 的兑现）、`let shellTracked = null; let serviceWindow = null; let serviceGone = false; let repoOps = null;`。
  - L173-185：`createSettingsWindow()`；`opened.once("closed", …)` 里 L182 是 `if (serviceWindow !== null && !serviceWindow.isDestroyed()) serviceWindow.focus();`（本片给这一句加 `isVisible()` 判断）。
  - L189 起：`flow = createServiceFlow({ onRunning: async ({ origin, control, repo, bootstrap }) => { … } })`。`onRunning` 开头 L191-192：`const settings = store.load().settings; const entry = settings.repos.find((item) => item.id === repo) || null;`（`entry.name` 就是仓库名；取不到条目就用 `repo` 这个 id）。
  - L265-284：建服务窗口 → `serviceWindow = opened;` → `serviceGone = false;` → L277-281 `tracked = await trackWindow(opened, () => opened.webContents.loadURL(bootstrap));`，catch 里 L280 `if (!opened.isDestroyed()) opened.close();`（**这一下发生在挂 close 监听之前**）→ L282 `closedByShell = true;` → L283 关掉外壳页窗口。
  - L286-301：`tracked.closed.then(async () => { … })`——身份检查 `if (serviceWindow !== opened) return;`、`if (serviceGone) return;`、L293 关设置窗口、L294 `const stop = await flow.stop();`、L296 `app.exit(0);`、L299-300 `ERROR: 服务没有以 0 正常退出` + `app.exit(1);`。
  - L305-336：`flow.subscribe((state, info) => { … })`——L310 `serviceGone = true;`（在关服务窗口之前）、L316/L325/L332 关服务窗口、L333 `app.exit(1);`（意外退出的兜底）。
  - L340-367：`switchRepoEntry(id, runningId)`——L346 `serviceWindow = null;`（在关旧服务窗口之前）、L364 关旧服务窗口、L360 `app.exit(1);`（切换后首次启动页开不出来）。
  - L446-452：用户关掉外壳页之后 `if (state.kind === "starting") await flow.abort(); else if (state.kind === "running") await flow.stop(); app.exit(0);`。
  - 全仓库没有 `window-all-closed`、`before-quit`、`will-quit` 的订阅。
- 仓库内事实（合同端逐条核过）：
  1. `desktop/shell/tests/**` 下没有任何文件 `require` main.js 或 electron（唯一命中是 `tests/package.test.js` 里 `pkg.main === "main.js"` 的字面量）——改 main.js 碰不到包内单测。
  2. `src/settings.js` 的 `isRepoEntry` 要求条目有 `id`、`name`、`path`、`lastOpened` 四个键，`name` 是必填字符串——`entry.name` 可直接用。
  3. `src/service.js` 的 `stopService` 只 resolve 不 reject；`src/serviceflow.js` 的 `stop()` 只 await 它并返回 `{exited, code, signal}`；`abort()` 的 `kill` 包在 try/catch、`waitExit` 只 resolve——**`flow.stop()` 与 `flow.abort()` 都不会 reject**。所以本片的退出收尾没有「catch 后强行退出」的兜底分支（合同不新增这种分支）。
  4. 门禁计数（照基线核过，本片改动后必须仍然成立）：`new BrowserWindow` 恰好 1 处（T025/T035/T060）；`runShell(` 在**原文**（含注释）里恰好 1 处（T035 S04）；`registerShellIpc(` 在 `runShellPage` 原文里恰好 1 次（T035 S04）；`createHost(` 剥注释后恰好 2 次（T060 S04）；`ipcMain.on` 恰好 3 处（T061 S07）；发 `SERVICE_STATE_CHANNEL` 的订阅回调恰好 1 个（T060 S05）；剥注释后 `requestSingleInstanceLock`、`"second-instance"` 各恰好 1 次（T064 S07）；`.abort()`、`.stop()`、`服务没有以 0 正常退出`、`app.exit(0)` 四个 needle 照留（T035 S04:428）；`settingsWin.close()` 在 `flow.stop()` 之前（T060 S05）；T030 的 `MAIN_WIRING_MARKERS` 与 `SHELL_WIRING_MARKERS` 照旧。
  5. T064 S07 的形状窗口：`code[code.find("second-instance") : +1800]` 这段里要有 `restore`、其后要有 `focus`，还要出现 `serviceWindow` 与 `shellWin`——所以共用逻辑若抽成 helper，**helper 必须定义在这段窗口里**（即紧挨 `app.on("second-instance", …)` 之后）。
  6. 词面禁令（T026 LOCATION_RULES / T030 / T035 SRC_FORBIDDEN，连注释一起扫 `src/**` 与 main.js）：`persist:`、`shell: true`、fs 写函数（`writeFile(`/`writeFileSync(`/`appendFile(`/`mkdir(`/`rm(`/`unlink(`/`rename(` 等）、`fetch(`、`net.request`、`autoUpdater`、`crashReporter`；`dialog`、`Notification`、`showItemInFolder`、`shell.openExternal` 只许出现在 main.js；`require("electron")` 只许 main.js、preload.js、shell-preload.js（T035 ELECTRON_ALLOWED；T026 只扫 main.js、preload.js、src/**、tests/**）；`ipcMain.on` 与 `ipcRenderer.send` 在 desktop/shell 下除 main.js 外一处都不许有。**新模块与新测试文件里连注释都不许出现这些词。**
  7. `package.json` 的 `scripts.test` 必须显式列出 `tests/` 下每一个 `*.test.js`（T026 S02、T035 S02、`tests/package.test.js`），`--test-reporter=tap` 必须在文件清单之前；`devDependencies` 仍是 `{"electron": "44.9.0"}`，`package-lock.json` 不动。
  8. README 必须继续满足的既有 pin：「外壳页在本片就位」**只在一行**里（T064 S10、T030/T035/T039 的 needle）；退出码表 0 那行有「第二份」、1 那行有「服务状态页」「切换」且**没有**「服务意外退出」（T064 S10、T035 S05、T039 S06）；冒烟第 4 条（以「4. 」开头的那行）保留「并显示退出码」「本机服务意外退出」「themis-shell://app/index.html#/service-status」「重启服务」「T032 已落地，页面点得动」（T039 S06）；「服务状态页」在 README 里至少 2 处；「no-previous」「重启服务」在文（T035 S05）；`## 外壳页` 一节与它的 needle 清单（T030 S05）一字不动。
- 工具链与锁文件：`desktop/shell` 用 Node 自带 `node --test --test-reporter=tap`（`package.json` 的 `scripts.test`），**包内单测不需要 `node_modules`、不需要 Electron 本体**；`electron@44.9.0` 只是 devDependency（`npm ci` 不下载本体）。仓库根的门禁是 `python -m pytest`；其中 T057/T058/T059/T060/T063 会在 `desktop/web` 跑 vitest（依赖装好时跳过重装），所以 check 前需要在 `desktop/web` 装依赖（见 Setup）。
- 站主已核实的仓库外事实（2026-11-20 在 Electron 44.9.0 上实测，合同按事实写，不再核实）：
  1. `require("electron")` 的 `Tray`、`Menu` 是 function，`nativeImage` 是 object；`nativeImage.createFromPath(<icon-32.png 绝对路径>)` 得到 32×32 非空图；`new Tray(图)`、`setToolTip`、`setContextMenu(Menu.buildFromTemplate([…]))`、`on("click")` 照常工作；`getBounds()` 给出任务栏真实位置；`destroy()` 之后 `isDestroyed()` 立刻为 true。
  2. 退出语义：`app.quit()` 先发 `before-quit`，在那里 `preventDefault()` 后 1.5 秒窗口仍在、未销毁、无 `will-quit`；`before-quit` 不拦但某个窗口的 `close` 被 `preventDefault` 时这次退出取消（窗口与进程都在）；什么都不拦时 `before-quit → closed → will-quit` 约 50 毫秒后进程结束，`closed` 回调里起的 3 秒计时器跑不完；经 `app.quit()` 退出时不发 `window-all-closed`；`app.exit(3)` 进程以 3 退出且不发 `before-quit`/`will-quit`。**所以「`before-quit` 每次都 `preventDefault()`、收尾一律以 `app.exit` 结束」是必须的**：不拦的话 Electron 会抢在 `flow.stop()` 之前结束进程。
  3. `close` 里 `preventDefault()` 再 `hide()` 成立：窗口未销毁、`isVisible` 为 false、webContents 照常执行脚本、`getAllWindows()` 仍是 1 个、无 `window-all-closed`；之后 `show()`、`focus()` 后 `isVisible` 为 true。
  4. 站主的冒烟收尾也经主进程调 `app.quit()`，正好走 `before-quit` 这条路——退出流程必须挂在 `before-quit` 上，不能只写在托盘菜单的点击回调里。
- 基线检查：内核在基线提交上跑过 R01（基线应通过）与 G01（基线应失败）；合同端在基线上逐份读过上面点名的源码与门禁，核对了行号、断言文本与模块导出。执行端不必再跑一遍整套测试，按 Validation commands 跑改动相关的检查即可。

## Scope
- allowed_modified_files:
  - desktop/shell/main.js
  - desktop/shell/package.json
  - desktop/shell/README.md
  - tests/test_gate_t064_baseline.py
- allowed_new_files:
  - desktop/shell/src/tray.js
  - desktop/shell/tests/tray.test.js
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t067_*.py, desktop/web/**, ts/**, docs/**, desktop/shell/package-lock.json, desktop/shell/preload.js, desktop/shell/shell-preload.js, desktop/shell/src/args.js, desktop/shell/src/control.js, desktop/shell/src/core.js, desktop/shell/src/detect.js, desktop/shell/src/handshake.js, desktop/shell/src/host.js, desktop/shell/src/hostcheck.js, desktop/shell/src/hostrelay.js, desktop/shell/src/ipc.js, desktop/shell/src/launch.js, desktop/shell/src/python.js, desktop/shell/src/service.js, desktop/shell/src/serviceflow.js, desktop/shell/src/settings.js, desktop/shell/src/shellapi.js, desktop/shell/src/shellipc.js, desktop/shell/src/shellprotocol.js, desktop/shell/src/window.js
- dependency_changes: forbidden（`desktop/shell/package.json` 只许改 `scripts.test` 一行里的文件清单；`devDependencies` 与 `package-lock.json` 一字不动）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 新纯模块 `desktop/shell/src/tray.js`（不 require electron）
- 导出两个函数（`module.exports = { trayTooltip, closeAction }`），文件里只许有这两个函数与必要的注释。
- `trayTooltip(name)` → 字符串：
  - `name` 是非空字符串 → `"Themis Tally — " + name`，其中破折号是 **U+2014 em dash**，破折号两侧各**一个**半角空格（逐字形如 `Themis Tally — demo`）。
  - `name` 是空串、`null`、`undefined` 或非字符串 → 退回 `"Themis Tally"`（没有名字就没有破折号与尾随空格）。
- `closeAction(state)` → `"hide"` 或 `"allow"`：
  - 入参形状 `{ quitting, current, gone }`；三个标志**只有严格等于 `true` 才算真**（`false`/`undefined`/`null`/`0` 等一律算假）。
  - 只有 `quitting === false`（即不是 true）**且** `current === true` **且** `gone !== true` 时回 `"hide"`；其余一切情况回 `"allow"`。
  - 入参不是对象或缺字段 → 按上面「只有严格 true 才算真」处理（缺字段等价于假）。
- 模块与它的单测都**不许** `require("electron")`；都**不许**出现 Repository facts 第 6 条列的任何禁词（连注释）。

### `main.js`：关服务窗口 = 隐藏（D2）
- 在 `onRunning` 里，**`trackWindow` 成功之后**（catch 块之后、`closedByShell = true;` 那一段之前）给服务窗口挂一个 `close` 监听：
  - 判定经纯模块：`closeAction({ quitting, current: serviceWindow === opened, gone: serviceGone })`；结果不是 `"hide"` 就直接 return（放行这次关闭）。
  - 判成 `"hide"` 就 `event.preventDefault();` 再 `opened.hide();`——窗口不销毁、服务继续跑、设置窗口与外壳页的状态都不变。
- 外壳自己关服务窗口的几条路**逐条放行**（不许拦）：
  1. 意外退出的三条（基线 L316/L325/L332）：此前 L310 已经先置 `serviceGone = true` → `gone` 为真 → 放行。
  2. 切换仓库（基线 L364 关旧服务窗口）：此前 L346 已经先置 `serviceWindow = null` → `current` 为假 → 放行。
  3. 服务窗口加载失败那一次（基线 L280 `opened.close();`）：发生在挂 `close` 监听**之前** → 天然放行。
  4. 退出流程（`before-quit` 里关服务窗口）：`quitting` 已置真 → 放行。
- 挂监听的位置不许提前到 `trackWindow` 之前，也不许挂到 `opened` 以外的窗口上。

### `main.js`：托盘（D3）
- 状态：`runShellPage` 里加两个变量 `let tray = null;` 与 `let quitting = false;`（放在 `app.on("second-instance", …)` 注册之后、`const root = …` 之前）。
- 建托盘：**只在 `onRunning` 里、服务窗口就位之后**建；`tray === null` 时建一次，全程只有一个 Tray（切换仓库不重建）。
  - 图标：`nativeImage.createFromPath(path.join(__dirname, "assets", "icon-32.png"))`（`assets/icon-32.png` 已在基线里）。
  - 菜单：`Menu.buildFromTemplate([...])` 两项，标签逐字 **[显示窗口]** 与 **[退出]**；[显示窗口] 的 click 调显示逻辑，[退出] 的 click 调 `app.quit()`（走 `before-quit` 那条路）。
  - `tray.on("click", …)`：单击图标等同 [显示窗口]。
  - `app.on("before-quit", …)` **只在建托盘的那一处注册一次**（注册在 `tray === null` 的分支里，第二次起不再注册）。
- 提示文字：**每次 `onRunning` 都更新**一次，仓库名取本 run 的仓库在设置里的条目 `name`（`entry === null` 时用仓库 id `repo`）：`tray.setToolTip(trayTooltip(仓库名))`。切换仓库后新服务起来时自动换成新仓库名。
- 带参数起服务的分支：不建托盘、不注册 `before-quit`、不挂关窗拦截。

### `main.js`：显示窗口（D4）
- 抽一个 `showMainWindow()`（定义在 `runShellPage` 内，**紧挨 `app.on("second-instance", …)` 注册之后**，`const root = …` 之前），逻辑：
  - 目标：先取还活着的 `serviceWindow`（`!== null && !isDestroyed()`），没有就取还活着的 `shellWin`，都没有就什么都不做。
  - 目标是最小化的（`isMinimized()`）先 `restore()`，然后 `show()`，然后 `focus()`。
- `app.on("second-instance", …)` 的处理函数改成调 `showMainWindow()`（不再自己写一份取窗与聚焦的逻辑）；托盘的 [显示窗口] 与单击图标也调同一个 `showMainWindow()`。
- `showMainWindow()` 的定义里不许出现 `createSettingsStore`、`createHostRelay`、`registerHostIpc`、`openShellWindow`、`new BrowserWindow`（它在锁与 `const root` 之间，T064 S07 查这一段）。

### `main.js`：退出（D5）与托盘销毁（D6）
- `before-quit` 的处理函数（注册在建托盘那一处，只注册一次）：
  1. **每次都先 `event.preventDefault();`**（理由见 Repository facts 的站主实测：不拦的话 Electron 的默认退出会抢在 `await flow.stop()` 之前把进程结束掉）。
  2. `if (quitting) return;`——第二次及以后的 `before-quit` 什么都不做（防止收尾重入）。
  3. `quitting = true;`（此后关窗一律放行）。
  4. 销毁托盘：`if (tray !== null) { tray.destroy(); tray = null; }`。
  5. 关当前主窗口：**服务窗口活着**（`serviceWindow !== null && !serviceWindow.isDestroyed()`）就 `serviceWindow.close();` 然后 return——放行这次关闭 → `tracked.closed.then(async …)` 兑现 → 先关设置窗口 → `await flow.stop()` → 服务以 0 退出则 `app.exit(0)`，否则写一行 `ERROR: 服务没有以 0 正常退出` 并 `app.exit(1)`（这一段现成的收尾一个字都不改）。
  6. 否则**外壳页窗口活着**就 `shellWin.close();`——它的 `closed` 兑现 `userClosedShell` → 走基线 L446-452（`starting` 期间 `flow.abort()`，`running` 期间 `flow.stop()`）→ `app.exit(0)`。
  7. 两个窗口都不在就**什么都不做**：此时另一条收尾已经在跑（例如用户关掉外壳页 → 默认 `app.quit()` → 这里拦下，交给 L446-452 收完；那条路以 `app.exit` 结束，不会卡死）。
- 所有退出口都是 `app.exit(...)`：它不触发 `before-quit`/`will-quit`，所以「每次都 preventDefault」不会让应用退不掉。
- 托盘销毁的三个位置：`before-quit` 里（上面第 4 步）、意外退出兜底（基线 L333 `app.exit(1);` 之前）、切换后首次启动页开不出来（基线 L360 `app.exit(1);` 之前）。后两处各加**一行** `if (tray !== null) tray.destroy();`。
- `app.exit(0)`、`app.exit(1)`、`app.exit(code)` 的字面量**照留**，不许包成 helper。

### `main.js`：设置窗口的焦点（D7）
- 基线 L182 那一句改成：`if (serviceWindow !== null && !serviceWindow.isDestroyed() && serviceWindow.isVisible()) serviceWindow.focus();`——服务窗口被用户隐藏着时不要把它弹出来；T060 S03 的 `serviceWindow.focus(` 形状仍然匹配。

### `desktop/shell/package.json`
- 只改 `scripts.test`：把 `tests/tray.test.js` 加进文件清单（`--test-reporter=tap` 仍在清单之前；其余既有测试文件一个不许删、不许改名）。
- `devDependencies`、`dependencies`、`package-lock.json` 一字不动。

### `desktop/shell/README.md`
- 改六处既有句子（逐处写死，允许执行端润色措辞，但事实与 pin 必须如下）：
  1. 首段（L3）那句「关窗口就以 stdin 的 EOF 结束服务，按约定的退出码退出」改成：关掉**服务**窗口只是缩到托盘、服务继续跑；从托盘点 [退出] 才以 stdin 的 EOF 结束服务、按约定的退出码退出。
  2. 第二段（L5）那句里的「托盘仍没有」删掉，改成「托盘已就位（见下文「托盘」）」之类；**「外壳页在本片就位」必须留着，且全文件只在一行里**；这一行不许再出现「托盘仍没有」「单实例」「多仓库切换」。
  3. 退出码表 0 那行（L43）：把「用户关掉服务窗口且服务以 0 退出」改成「从托盘点 [退出]（或主进程调 `app.quit()`）且服务以 0 退出」；**「第二份」必须留着**。
  4. 手工冒烟第 4 条（L70）的**尾巴**「关掉主窗口 → 服务随之结束、外壳以 0 退出」改成「关掉主窗口 → 窗口隐藏到托盘、服务继续跑；从托盘点 [退出] → 服务随之结束、外壳以 0 退出」；这一条**前面一个字都不许动**（T039 的 needle 全在这条里）。
  5. 宿主接口一节里设置窗口那一条（L106）的「服务窗口被关掉时它跟着关」改成：从托盘点 [退出]、服务窗口真被关掉时它跟着关（隐藏到托盘时设置窗口留着）。
  6. 「从外壳页起服务」一节里那条（L197）「用户关掉服务窗口 → 收服务（stdin EOF、宽限 10 秒、超时 kill）→ 服务以 0 退出，外壳以 **0** 退出；否则往 stderr 写一行 `ERROR: 服务没有以 0 正常退出` 并以 **1** 退出」改成：用户关掉服务窗口只是隐藏到托盘、服务继续跑；从托盘点 [退出]（或主进程调 `app.quit()`）→ 收服务（stdin EOF、宽限 10 秒、超时 kill）→ 服务以 0 退出，外壳以 **0** 退出；否则写同一行 `ERROR: 服务没有以 0 正常退出` 并以 **1** 退出。
- 新增一节「## 托盘」（放在「## 外壳页」之后、「## 外观」之前），写清：托盘只在外壳页分支建、服务窗口第一次打开时建一个、全程只有一个；图标 `assets/icon-32.png`；提示文字 `Themis Tally — <仓库名>`（破折号是 U+2014，两侧各一个空格），切换仓库后提示跟着换成新仓库名（取不到名字用仓库 id）；菜单两项 [显示窗口]、[退出]，单击图标等同 [显示窗口]；关掉服务窗口只是隐藏到托盘，服务继续跑；[显示窗口] 与单实例的 second-instance 都把隐藏或最小化的窗口还原、显示、聚焦（优先服务窗口，其次外壳页窗口）；[退出] 与主进程调 `app.quit()` 走同一条挂在 `before-quit` 上的流程：先关设置窗口、再收服务，服务以 0 退出外壳才以 0 退出，托盘随退出销毁、不留孤儿图标；服务意外退出与切换仓库时托盘照旧在。
  - 这一节**不许**出现「外壳页在本片就位」这句（T064 S10 要求全文件只在一行）。
- 手工冒烟加一条（第 8 条）：托盘冒烟——起好一个仓库的服务后关掉服务窗口 → 应用不退出、窗口隐藏、托盘图标还在、服务还是那一个；托盘右键 [显示窗口] → 窗口回到前台；托盘右键 [退出] → 设置窗口跟着关、服务停掉、外壳以 0 退出、托盘图标消失；同一 userData 再起一份 → 隐藏的窗口被显示出来。
- L68（带参数分支那条）**一字不改**。

### 旧门禁：只改一处（写进 allowed_modified_files）
- `tests/test_gate_t064_baseline.py::test_s10_readme` 的 **L515**：`assert "托盘" in frame_line, "「托盘」仍要列在「仍没有」里"` 改成 `assert "托盘仍没有" not in frame_line, "本片做了托盘，不许再说「托盘仍没有」"`（只改这一条断言与它的消息）。
- 连带两处**描述文字**（不改任何断言逻辑）：**L506** 的用例 docstring 里「（托盘与「外壳页在本片就位」留着）」改成「（「外壳页在本片就位」留着；本片做了托盘，不再列进「仍没有」）」；**L40** 的模块头里「（「托盘」与「外壳页在本片就位」留着）」改成同一句新说法。
- **不许改**的其他旧门禁：`tests/test_gate_t060_baseline.py`（S05 L399 的提示语）、`tests/test_gate_t033_baseline.py`（L356 的提示语）——这两处的**断言本身仍然成立**（收尾经退出路径仍可达），只是提示语会过时；按本片范围一律不动。过渡断言（T006–T034 的 web/ts、T015、T021、T027、T032、T034）与前端两条（过渡）用例一条不推翻。

### 边界输入
- 仓库名取不到（设置里没有这一条）：提示文字用仓库 id 当名字（`trayTooltip(repo)`）。
- 仓库名是空串或非字符串：提示文字退回 `Themis Tally`。
- 托盘菜单的 [显示窗口] 在两个窗口都不在时（服务窗口已销毁、外壳页窗口也没有）：什么都不做，不抛错。
- 用户在服务窗口隐藏着的时候关掉设置窗口：不抢焦点（D7）。
- 服务意外退出（服务自己退了）：托盘照旧在，服务状态页照旧可见，窗口收尾照旧（`serviceGone` 已置真，关服务窗口的那几下都放行）。
- 切换仓库：旧服务窗口照旧被关掉（`serviceWindow` 已置 null，放行），新服务起来后托盘提示换成新仓库名；托盘**不重建**（仍是一个）。

### 错误与重试
- 托盘图标文件不在（`nativeImage.createFromPath` 拿不到图）：本片不额外兜底（基线里 `assets/icon-32.png` 已在位）。
- `flow.stop()` / `flow.abort()` 不会 reject（见 Repository facts 第 3 条），所以退出收尾没有 catch 分支；服务以非 0 退出时照旧写一行 `ERROR: 服务没有以 0 正常退出` 并 `app.exit(1)`。
- `before-quit` 拦下退出后如果两个窗口都不在：什么都不做（另一条收尾在跑并以 `app.exit` 结束）。

### 并发、取消与状态变化
- `before-quit` 可能被触发多次（用户点 [退出] 之后又来一次）：第一次 `preventDefault()` 并置 `quitting = true`；第二次及以后 `if (quitting) return;`，不再重复关窗。
- 用户点 [退出] 之后、收尾还在跑的时候又点了一次托盘 [退出]：托盘已在第一次 `before-quit` 里销毁，第二次点不到；即使 `before-quit` 再来一次也被 `quitting` 挡住。
- 服务窗口被隐藏期间服务自己退出：走既有的意外退出那条路（`serviceGone = true` → 服务状态页 / 兜底以 1 退出），托盘在兜底那次 `app.exit(1)` 之前销毁。
- 切换仓库期间托盘不变：仍是同一个 Tray，只是提示文字跟着换。

### 兼容性（公开 API、数据与格式）
- 公开接口不变：`window.themisHost` 十二个成员、外壳 IPC 九条、`createShellApi` 十个成员、`src/settings.js` 的键表、`src/serviceflow.js` 的状态机、`desktop/web/**` 与 `ts/**` 一个字不改。
- 本片**故意推翻**的旧断言：只有 T064 S10 的那一条（见上）。
- 本片**不动**的旧门禁：T025、T026、T028、T030、T031、T032、T033、T035、T036、T037、T038、T039、T040–T059、T061、T063、T065（只被本片的写法满足，不改门禁）。
- 新增的公开面只有两个：纯模块 `src/tray.js` 的 `trayTooltip` 与 `closeAction`（供单测与 main.js 用）。

## Steps
1. 读 Repository facts 里点名的文件与门禁，确认行号、计数与断言文本一致；不一致就停下并报告（Stop conditions）。
2. **新建 `desktop/shell/src/tray.js`**：按 Behavior contract 实现 `trayTooltip` 与 `closeAction`；文件里不出现任何禁词、不 `require("electron")`。
3. **新建 `desktop/shell/tests/tray.test.js`**（Node 自带 `node --test` + `node:assert/strict`）：至少覆盖——`trayTooltip("demo")` 逐字等于 `"Themis Tally \u2014 demo"`（破折号用 `"\u2014"` 转义写法断言，避免不可见字符被编辑器改掉）；`trayTooltip("")`、`trayTooltip(null)`、`trayTooltip(undefined)` 逐字等于 `"Themis Tally"`；`closeAction` 的 8 种布尔组合逐个断言（只有 `{quitting:false,current:true,gone:false}` 回 `"hide"`，其余 7 种回 `"allow"`）；缺字段的入参回 `"allow"`。测试文件里不出现 `require("electron")`、`ipcMain.on`、`ipcRenderer.send` 与任何禁词。
4. **`desktop/shell/package.json`**：把 `tests/tray.test.js` 加进 `scripts.test` 的文件清单（`--test-reporter=tap` 留在清单之前）；别的键一字不动。
5. **`desktop/shell/main.js` 的 require**：L5 的 electron 解构里加 `Tray` 与 `nativeImage`；另加一行 `const { trayTooltip, closeAction } = require("./src/tray.js");`。
6. **`main.js` 的状态与显示 helper**：在 `app.on("second-instance", …)` 注册之后、`const root = …` 之前，加 `let tray = null;`、`let quitting = false;`，并定义 `showMainWindow()`（目标取活着的 `serviceWindow`、其次活着的 `shellWin`；`isMinimized()` 时先 `restore()`，再 `show()`，再 `focus()`；两个窗口都不在就什么都不做）。把 `app.on("second-instance", …)` 的处理函数改成调 `showMainWindow()`。这一段里不许出现 `createSettingsStore`、`createHostRelay`、`registerHostIpc`、`openShellWindow`、`new BrowserWindow`。
7. **`main.js` 的建托盘**：定义 `ensureTray(仓库名)`（放在 `runShellPage` 内的 helper 区，`createSettingsWindow` 之后即可）：`tray === null` 时新建（`new Tray(nativeImage.createFromPath(path.join(__dirname, "assets", "icon-32.png")))`、`setContextMenu(Menu.buildFromTemplate([{label:"显示窗口",click:…showMainWindow()},{label:"退出",click:…app.quit()}]))`、`tray.on("click", …showMainWindow())`，并在这一处注册一次 `app.on("before-quit", …)`）；每次调用都 `tray.setToolTip(trayTooltip(仓库名))`。
8. **`main.js` 的关窗拦截**：在 `onRunning` 里 `trackWindow` 成功之后（catch 块之后）给 `opened` 挂 `close` 监听，判定经 `closeAction({ quitting, current: serviceWindow === opened, gone: serviceGone })`，判成 `"hide"` 就 `event.preventDefault(); opened.hide();`，其余放行。
9. **`main.js` 的接线与提示更新**：在 `onRunning` 里服务窗口就位后（挂完 close 监听即可）调 `ensureTray(entry === null ? repo : entry.name)`。
10. **`main.js` 的退出与托盘销毁**：`before-quit` 的处理函数按 Behavior contract 写（每次先 `preventDefault()`、`if (quitting) return;`、置 `quitting = true`、销毁托盘、关活着的服务窗口，否则关活着的 `shellWin`，两个都不在就什么都不做）；意外退出的兜底（基线 L333 `app.exit(1);` 之前）与切换失败（基线 L360 `app.exit(1);` 之前）各加一行 `if (tray !== null) tray.destroy();`；`app.exit(0)`/`app.exit(1)`/`app.exit(code)` 的字面量照留。
11. **`main.js` 的 D7**：基线 L182 那句 `serviceWindow.focus()` 加上 `serviceWindow.isVisible()` 判断。
12. **`desktop/shell/README.md`**：按 Behavior contract 改六处句子、加「## 托盘」一节、加第 8 条冒烟；L68 不动；「外壳页在本片就位」全文件只在一行。
13. **改旧门禁一处**：按 Behavior contract 改 `tests/test_gate_t064_baseline.py` 的 L515（连带 L506 docstring 与 L40 模块头的描述文字）；别的门禁一个文件都不许动。
14. **自检**：跑 Validation commands 里的 V01（`npm test`，cwd `desktop/shell`），记录命令与结果；G01 与 R01 由验收端在候选上跑（门禁端稍后把 T067 基准合入基线提交）。写执行报告；遇到合同没有定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands

- V01（必要）：`npm test` · cwd：desktop/shell · 超时：900s · 期望退出码：0 · 输出须匹配：`# pass [1-9]\d*`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t067_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py -q` · cwd：仓库根 · 超时：3780s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：纯模块 `src/tray.js` 在位，导出 `trayTooltip` 与 `closeAction`，不 require electron、不含任何禁词；`trayTooltip("demo")` 逐字是 `Themis Tally — demo`（U+2014，两侧各一空格），空名/非字符串退回 `Themis Tally`；`closeAction` 只有 `{quitting:false,current:true,gone:false}` 回 `"hide"`，其余回 `"allow"`；证据：V01、G01、review；目的：托盘提示与「关窗是隐藏还是放行」两处判定可单测、可复审（不靠真 Electron 窗口）。
- D02：新测试文件 `desktop/shell/tests/tray.test.js` 在位并写进 `package.json` 的 `scripts.test`（`--test-reporter=tap` 仍在文件清单之前，既有 23 份测试文件一个没删）；证据：V01、R01、review；目的：T035 S02 与 T026 S02 的「scripts.test 显式列出 tests/ 下每一个 *.test.js」继续成立，新判定有回归保护。
- D03：用户关掉服务窗口只隐藏——`close` 监听挂在 `trackWindow` 成功之后，判定经 `closeAction`，判成 hide 就 `preventDefault()` + `hide()`；外壳自己关服务窗口的四条路（意外退出三处先置 `serviceGone = true`、切换先置 `serviceWindow = null`、加载失败那次在挂监听之前、退出流程 `quitting` 为真）逐条放行；证据：G01、review；目的：关窗不再结束服务，且不会把外壳自己关窗的路径误拦成隐藏（否则留下活着的孤儿窗口）。
- D04：托盘只建一个——`onRunning` 里服务窗口就位后、`tray === null` 时建一次，图标 `assets/icon-32.png`、菜单两项 [显示窗口] 与 [退出]、单击图标等同 [显示窗口]；提示文字每次 `onRunning` 按本 run 的仓库名（取不到用 id）更新，切换仓库后跟着换；`before-quit` 只注册一次；带参数分支不建托盘；证据：G01、review；目的：托盘常驻、退出入口唯一，切换仓库不产生第二个 Tray。
- D05：[显示窗口] 与 second-instance 共用同一段逻辑（`showMainWindow()`，紧挨 `second-instance` 注册之后定义）：先取活着的 `serviceWindow`、其次活着的 `shellWin`，最小化的先 `restore()` 再 `show()` 再 `focus()`；T064 S07 的「second-instance 之后 1800 字」窗口里能看到 restore、focus、serviceWindow、shellWin；证据：G01、R01；目的：隐藏着的窗口能被唤回来（T064 的单实例与本片的托盘共用一条路）。
- D06：退出流程挂在 `before-quit` 上——每次先 `preventDefault()`，`if (quitting) return;`，置 `quitting = true`，销毁托盘，关活着的服务窗口（走既有 `tracked.closed` 收尾：先关设置窗口、再 `flow.stop()`、服务以 0 退出才 `app.exit(0)`），否则关活着的 `shellWin`（走 L446-452 的 `app.exit(0)`），两个都不在就什么都不做；`app.exit(0)`/`app.exit(1)`/`app.exit(code)` 的字面量照留；证据：G01、R01、review；目的：Electron 的默认退出不会抢在 `await flow.stop()` 之前结束进程（T060 复审记过的同类竞争），退出码规则不变。
- D07：托盘在三个位置销毁——`before-quit` 里、意外退出的兜底 `app.exit(1)` 之前、切换失败 `app.exit(1)` 之前（各加一行 `if (tray !== null) tray.destroy();`）；证据：G01、review；目的：不留孤儿托盘图标。
- D08：设置窗口关闭时只有在服务窗口可见时才 `focus()`（L182 加 `isVisible()` 判断），T060 S03 的 `serviceWindow.focus(` 形状仍匹配；证据：G01、R01；目的：用户把服务窗口隐藏到托盘后，关设置窗口不会把隐藏的窗口弹出来。
- D09：`main.js` 的形状约束全部照旧——`new BrowserWindow` 1 处；`runShell(` 原文 1 处（新注释里不许出现这两个记号）；`registerShellIpc(` 在 `runShellPage` 原文 1 次；`createHost(` 2 次；`ipcMain.on` 3 处；发 `SERVICE_STATE_CHANNEL` 的订阅回调 1 个；剥注释后 `requestSingleInstanceLock`、`"second-instance"` 各 1 次；`.abort()`、`.stop()`、`服务没有以 0 正常退出`、`app.exit(0)` 四个 needle 照留；`settingsWin.close()` 在 `flow.stop()` 之前；T030 的接线标记一个不少；`desktop/shell/src/**` 与新测试文件里没有禁词、没有 `require("electron")`、没有 `ipcMain.on`/`ipcRenderer.send`；证据：G01、R01；目的：本片只在既有形状上加东西，不破坏 T025/T026/T030/T033/T035/T060/T061/T064 钉着的接线。
- D10：README 与实际行为一致——六处句子按 Behavior contract 改、新增「## 托盘」一节与第 8 条冒烟；「外壳页在本片就位」全文件只在一行；退出码表 0 那行仍有「第二份」、1 那行仍有「服务状态页」与「切换」且没有「服务意外退出」；冒烟第 4 条的既有 needle 一个没删；L68 不动；证据：G01、R01、review；目的：站主能照 README 冒烟托盘，T064 S10/T035 S05/T039 S06 的 README 断言继续成立。
- D11：旧门禁只改了一处——`tests/test_gate_t064_baseline.py` 的 L515（连带 L506 docstring 与 L40 模块头的描述文字）；T060 S05 L399 与 T033 L356 的提示语、过渡断言、前端两条（过渡）用例一条没动、没删、没弱化；证据：scope、review；目的：回归保护强度不降，只把「托盘仍没有」这句过时的话改掉。
- D12：所有修改都在 Scope 的允许集合内；`desktop/shell/package.json` 只改了 `scripts.test`，`devDependencies` 与 `package-lock.json` 一字不动，`desktop/web/**` 与 `ts/**` 一个字没改；证据：scope；目的：候选补丁可被独立复跑（依赖清单与锁文件不动）。
- D13：站主冒烟要留意的三条风险只作提示、不进 DoD 也不设门禁——隐藏窗口后页面计时器可能被节流（影响 T066 的通知）、凭据小窗的父窗口被隐藏时的表现、托盘提示长度上限；证据：review；目的：本片的 DoD 只覆盖仓库内可验证的行为，仓库外的观察留给站主冒烟。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `desktop/shell/assets/icon-32.png` 不在、`src/settings.js` 的条目没有 `name` 键、T064 待改那行不是 L515）。
- 必须修改允许范围之外的文件才能继续（尤其是 `desktop/web/**`、`ts/**`、`desktop/shell/package-lock.json`、别的门禁文件）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 2
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 4800
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读源码与门禁 20 分钟；纯模块与单测 25 分钟；main.js 四处接线 40 分钟；README 与旧门禁 25 分钟；跑 V01 与写报告 15 分钟；总计约 125 分钟，单轮上限 2400 秒（`t067-desktop-tray` 累计已用 0 次 attempt、0 秒；本版留 2 次 attempt）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D13，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261120T052919107791Z-owner-de0ec9：

> 摘要: 三条仓库外事实都成立，放行合同端
> 提交: 无
> 验证: 站主 11-20 在 Electron 44.9.0 上的探针（仓库外），每个场景各起一次 Electron，记事件与退出码
> 偏离: 无
> 需协调人决定: 无
>
> 逐条核实结果：
> 1. Tray 与 nativeImage：成立。
>    - require('electron') 里 Tray、Menu 是 function，nativeImage 是 object。
>    - nativeImage.createFromPath('desktop/shell/assets/icon-32.png' 的绝对路径) 得到 32×32 的非空图。
>    - new Tray(图)、setToolTip、setContextMenu(Menu.buildFromTemplate([显示窗口, 退出]))、on('click') 都照常工作。getBounds() 给出任务栏上的真实位置（33×48）。
>    - destroy() 之后 isDestroyed() 立刻是 true。
> 2. 退出语义：成立，四种情形都实测过。
>    - app.quit() 先发 before-quit，在那里 preventDefault：1.5 秒后窗口还在、没被销毁，没有 will-quit。
>    - before-quit 不拦，但某个窗口的 close 被 preventDefault：这次退出取消，窗口还在、进程还在，没有 will-quit。
>    - 什么都不拦：before-quit → closed → will-quit，前后约 50 毫秒，进程随即结束。closed 回调里起的 3 秒计时器没跑完，它要写的标记文件不存在。经 app.quit() 退出时也不发 window-all-closed。
>    - app.exit(3)：进程以 3 退出，before-quit 与 will-quit 都没发。
>    - 所以规划推荐的“before-quit 每次都 preventDefault、收尾以 app.exit 结束”是对的：不拦的话，Electron 会抢在 flow.stop() 之前结束进程。
> 3. close 里 preventDefault 再 hide()：成立。
>    - 窗口没被销毁、isVisible 为 false，webContents 照常执行脚本，getAllWindows 仍是 1 个，没有 window-all-closed。
>    - 之后 show()、focus()，isVisible 为 true。
>
> 另：站主的冒烟收尾也经主进程调 app.quit()，正好走 before-quit 这条路，合同照规划写就行。
