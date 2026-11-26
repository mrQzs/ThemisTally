# themistally-desktop-shell

ThemisTally 的桌面外壳最小骨架（Electron 主进程）。它找 Python、起本机服务、校验握手、开一个安全设置的窗口；关掉**服务**窗口只是缩到托盘、服务继续跑，从托盘点 [退出] 才以 stdin 的 EOF 结束服务，按约定的退出码退出。

本片只做骨架：找 Python → 校验命令行参数 → 起服务并校验握手 → 开窗口 → 关窗口收服务。外壳页在本片就位（界面接线在下一片）；托盘已就位（见下文「托盘」）；设置文件与三项校验的数据层已经就位（见下文「设置与校验」），外壳页的界面与接线在后面一片。从本片起外壳页分支能真的起服务（见下文「外壳页」），控制令牌只留在主进程内存里，不传给任何页面。

主窗口配 preload（`preload.js`，暴露 `window.themisHost` 给服务页调用系统能力），凭据小窗口不配 preload。

## 安装

```bash
npm ci
```

> **注意**：`electron@44.9.0` 的 `package.json` 没有 `scripts`（没有 postinstall），所以 `npm ci` **不会**下载 Electron 本体，只装它的 npm 依赖。要跑真窗口，先执行下面这条下载本体并写 `path.txt`：
>
> ```bash
> node node_modules/electron/install.js
> ```
>
> 这是 `electron@44.9.0` 的 `bin.install-electron` 指向的 `install.js`。纯逻辑的单元测试（`npm test`）不 `require('electron')`，不需要本体。

## 运行

```bash
npm start -- --repo <仓库> --kit <ThemisTally 目录> --assets <desktop/web 的构建产物>
```

`npm start` 等价于 `electron .`。参数：

| 参数 | 必需 | 说明 |
|---|---|---|
| `--repo <路径>` | 是 | 仓库根目录（必须是目录） |
| `--kit <路径>` | 是 | ThemisTally 目录，其下要有 `scripts/pi_dispatch.py` |
| `--assets <路径>` | 是 | `desktop/web` 的构建产物目录，其下要有 `index.html` |
| `--python <命令>` | 否 | 指定 Python 命令或路径；不给则按 `python3`、`python`、`py -3` 顺序找 |
| `--transcript <记录>` | 否 | 用量路由的会话记录，可重复给出，按顺序原样传给服务 |

## 退出码

| 退出码 | 含义 |
|---|---|
| **0** | 正常退出，且服务以 0 退出。外壳页分支：从托盘点 [退出]（或主进程调 `app.quit()`）且服务以 0 退出；或用户在服务 `starting` 期间关掉外壳页；或同一 userData 下起的第二份（单实例）以 0 退出 |
| **1** | 找不到 Python、握手失败或超时、关窗口后服务没有以 0 正常退出、外壳分支找不到产物 index.html、外壳页分支服务状态页开不出来（服务自己退出时回不到那一页的兜底）、切换仓库时首次启动页开不出来 |
| **2** | 命令行参数错（缺必需项、未知选项、位置参数、路径不对） |

每种失败都会先往 stderr 写一行以 `ERROR: ` 开头的说明，再按上表退出。

## 时限

- Python 探测：每个候选 **10 秒**。
- 服务握手：**30 秒**内没有合法的握手行就放弃。
- 关窗口后收服务：关 stdin 后宽限 **10 秒**，服务仍不退才 kill（服务自带 3 秒看门狗，正常情况下 3 秒内就退）。

## 测试

```bash
npm test
```

用 Node 自带的 `node --test`（带 `--test-reporter=tap`），覆盖参数解析、找 Python、握手、起服务与收服务、窗口安全设置、宿主接口的校验与编排、IPC 通道与 preload；不需要 Electron 本体。

## 手工冒烟

自动化测试不起真 Electron 窗口，**真 Electron 不在自动化覆盖内**（自动化测试与门禁都不跑真 Electron），真窗口只能手工冒烟。先 `npm ci`、构建前端产物（`npm --prefix ../web run build`）、下载本体（见上文「安装」的 `node node_modules/electron/install.js`）。冒烟条目：

1. 不带参数 `npm start`：打开首次启动页 `themis-shell://app/index.html#/first-run`（此时显示的是桩数据）。
2. 带齐 `--repo` / `--kit` / `--assets` 起服务分支，行为与现在相同：窗口能开、页面能用；关掉窗口服务随之退出、外壳以 0 退出；起一个凭据录入作业，凭据小窗口里 **Ctrl+V 能粘贴**。
3. 关掉外壳页窗口，外壳以 **0** 退出。
4. 不带参数 `npm start`，在首次启动页选好仓库、Python 与 kit，然后点「启动」（**T032 已落地，页面点得动**）：服务真的起来、主窗口打开、外壳页窗口关闭；在任务管理器里结束服务进程 → 外壳回到服务状态页 `themis-shell://app/index.html#/service-status` 并显示退出码，说明是「本机服务意外退出」那一句（跑起来之后才退出的 exited 带 `afterRunning: true`，页面据此给说明，退出码那一行仍是真实码）；点页面上的「重启服务」→ 主窗口重新出现；关掉主窗口 → 窗口隐藏到托盘、服务继续跑；从托盘点 [退出] → 服务随之结束、外壳以 0 退出。
5. 服务起来后点「设置」页签 → 出现标题为「设置」的第二个窗口，显示仓库列表、Python、kit、主题、密度；再点 [打开设置] 不出现第三个窗口；关掉设置窗口后服务窗口与服务进程还在，再点又能打开；在设置窗口里改**密度**，关掉再打开读回改过的值（主题读回不在本片）。
6. 单实例：不带参数 `npm start` 起第一份（进到首次启动页，或起好一个仓库的服务），保持它开着；在**同一个 userData** 下再 `npm start` 起第二份 → 第二份以 **0** 退出、不另起服务、第一份的窗口还在（第二份想拉起时第一份的窗口被唤起：最小化时先还原再聚焦）。
7. 切换仓库：起好一个仓库的服务后，从仓库列表切到另一个仓库（宿主接口 `switchRepo(id)`，T064 只做主进程一侧，前端入口在 T062）→ 应用不退出、旧服务窗口收起、出现首次启动页并自动起新仓库的服务、开出新服务窗口；过程中不出现服务状态页。
8. 托盘：起好一个仓库的服务后关掉服务窗口 → 应用不退出、窗口隐藏、托盘图标还在、服务还是那一个；托盘右键 [显示窗口] → 窗口回到前台；托盘右键 [退出] → 设置窗口跟着关、服务停掉、外壳以 0 退出、托盘图标消失；在同一个 userData 下再 `npm start` 起第二份 → 隐藏的窗口被显示出来。

## 宿主接口 `window.themisHost`

preload 只把十二个函数原样转交给主进程的固定 IPC 通道，参数怎么填、会不会越界，一律由主进程校验；控制令牌只留在主进程，页面经 IPC 也拿不到它。每个函数成功回 `{ ok: true }`，失败回 `{ ok: false, reason: "…" }`——`reason` 是下表的固定词，错误消息（可能带着引导地址、一次性页面令牌或正文片段）一律不外传。

| 函数 | 说明 | 失败时的 `reason` |
|---|---|---|
| `reauth()` | 带控制令牌 `POST /control/bootstrap` 换新的引导地址，校验通过才重新加载主窗口 | `rate-limited`（60 秒内第 4 次）、`request-failed`（连不上、超时）、`bad-response`（非 200、非 JSON、`ok` 不是 true、`data.bootstrap` 不是字符串或不在服务 origin 下）、`load-failed` |
| `openSecretWindow(url, jobId)` | 开一个 560×480 的凭据小窗口装服务给的一次性 HTML 表单；关窗即取消该作业 | `bad-args`（地址形状不对、作业号形状不对）、`busy`（已经有一个凭据窗口且是别的作业）、`load-failed` |
| `openExternal(url)` | 先弹确认框，确认后交给系统浏览器 | `bad-url`（不是 http/https，或带首尾空白与换行）、`cancelled`（用户取消）、`open-failed`（打不开） |
| `reveal(relPath)` | 在系统文件管理器里显示 `<仓库>/.agent/` 下的一个文件或目录 | `bad-path`（路径不合格、不存在、或经重解析点跑到 `.agent` 外） |
| `notify(kind)` | 发一条系统通知 | `bad-kind`（不是下表里的类型名） |
| `openSettings()` | 开设置外壳窗口（`themis-shell://app/index.html#/settings`，标题「设置」）；已经开着就聚焦，不另开第二个 | `unavailable`（这条分支不提供设置窗口，例如带参数起服务）、`load-failed`（设置窗口加载失败） |
| `saveTheme(pref)` | 保存主题（转交 `themis-host:save-theme`），走既有 `saveSettings({ theme: pref })`；成功回 `{ok:true, value:{theme, density}}` | `bad-args`（`pref` 不在 `THEME_VALUES`）、`write-failed`（写盘失败）——与下面「外观」一节的 reason 词表一致 |
| `listRepos()` | 列出设置里的仓库（不带路径），`current` 标记正在跑的服务的仓库 | `unavailable`（这条分支没有注入，例如带参数起服务）、`forbidden`（来源不认 / 当前没有服务实例） |
| `switchRepo(id)` | 不退出应用切到另一个仓库：先存盘，成功了才停旧服务、回首次启动页（随后自动起新仓库的服务）；校验或存盘失败什么都**不**动 | `bad-args`（`id` 不是非空字符串）、`unknown-repo`（`id` 不在仓库列表）、`current-repo`（已在跑的仓库）、`write-failed`（写盘失败）、`unavailable`、`forbidden` |
| `addRepo()` | 弹选目录对话框添加仓库（重复添加同一路径沿用原 id） | `cancelled`（用户取消）、`not-git`（目录不是 Git 仓库）、`no-agent`（目录没有 `.agent`）、`write-failed`（写盘失败）、`unavailable`、`forbidden` |

`getAppearance()` 同步读当前外观（`sendSync`），`onAppearance(cb)` 订阅外观事件，详见下面「外观」一节。

两种情形对所有函数通用：来源不是主窗口、或主窗口当前显示的不是服务 origin 下的页面 → `forbidden`；其余没列出的意外 → `internal`。

- **凭据窗口同时最多 1 个**：同一个 `jobId` 再调聚焦并回 `{ ok: true }`，别的 `jobId` 回 `busy` 并聚焦；两者都不开新窗口、不发取消（被拒的作业由页面自己调 `/api/v1/jobs/<id>/cancel`）。窗口关掉之后可以再开。
- **限速**：`reauth` 每 60 秒最多 3 次（滑动窗口），失败的也占名额。
- **relPath 的基准是 `<仓库>/.agent/`**，参数不带 `.agent/` 前缀（例如填 `runs/t026/attempt-001/summary.md`）。
- **通知类型名与文案写死在主进程**，渲染进程给的额外参数不进文案：

| 类型名 | 标题 | 正文 |
|---|---|---|
| `attempt-finished` | ThemisTally | attempt 已结束 |
| `awaiting-review` | ThemisTally | 有 attempt 等待验收 |

- **设置窗口只此一个**：`openSettings()` 开一个标题「设置」的外壳页窗口（`themis-shell://app/index.html#/settings`），已经开着就还原并聚焦，不另开第二个；关掉它应用不退出、服务不停，焦点回到服务窗口；从托盘点 [退出]、服务窗口真被关掉时它跟着关（隐藏到托盘时设置窗口留着）。**只保存、不重启服务**：在设置窗口里改 Python、kit 或会话记录目录，保存后下次起服务才生效（本片不重启服务）。

## 设置与校验

外壳页的数据层：`src/settings.js`（设置文件）、`src/detect.js`（三项校验与自动检测）、`src/shellapi.js`（`window.themisShell` 十个成员的主进程实现，九个真方法加一个占位）。起服务的状态机在 `src/serviceflow.js`（纯模块，不 require electron），起停子进程仍走 `src/service.js`。

### 设置文件

位置是 `<userData>/settings.json`（Electron 的 userData 目录由调用方注入，模块不自己找）。字段固定，写盘只写这些键、按这个顺序：

| 字段 | 取值 |
|---|---|
| `version` | 固定 `1` |
| `repos` | 仓库条目数组，每项 `{id, name, path, lastOpened}` |
| `currentRepo` | 当前仓库的 id，没有为 `null` |
| `transcriptDirs` | 会话记录目录数组，每项 `{id, path}` |
| `theme` | `system` / `light` / `dark` |
| `density` | `standard` / `compact` |
| `pythonPath` | 指定的 Python 路径，没有为 `null` |
| `kitPath` | 指定的 ThemisTally 目录，没有为 `null` |

- 文件不存在 → 用缺省设置起来。
- 文件是坏 JSON、顶层不是对象、或任一已知键取值不合法（例如 `theme: "neon"`）→ **整份当坏文件**：用缺省设置起来，并把坏文件的原始字节另存成同目录下的 `settings.bad-<UTC 时刻>.json`（时刻格式 `YYYYMMDDTHHMMSSmmmZ`）。副本**不覆盖**已有同名文件，依次试 `-2`、`-3`……直到没人占用的名字。
- 未知键忽略，下次写盘自然丢掉；写盘是原子写：先写 `settings.json.tmp`，再换名覆盖正式文件。写失败就删掉临时文件并抛出错误，正式文件一个字节都不动。
- **设置文件里不存凭据，也不存控制令牌**：设置模块根本不接收这两个字段，控制令牌只留在主进程内存里。

`saveSettings` 只认六个键——`theme`、`density`、`removeRepo`、`removeTranscriptDir`、`resetPython`、`resetKit`——**不接受任何路径**（路径只能来自系统选择框）。整包合格才应用并写盘；任一项不合格（补丁形状不对、取值不在表里、id 不存在、要移除的正是当前仓库）就整体拒绝，设置与文件的字节都不变。三个失败原因：`bad-patch` / `unknown-id` / `current-repo`。

### 三项校验

| 校验 | 判据 |
|---|---|
| 仓库 | 只看文件系统：`<仓库>/.git` 存在（目录或文件都算，worktree 是文件）且 `<仓库>/.agent` 是目录 |
| Python | 能跑起来且版本 ≥ 3.10；自动检测按 `python3` → `python` → `py -3` 的顺序，第一个可用即用 |
| kit | 用可用的 Python 跑 `<kit>/scripts/pi_dispatch.py --version`，退出码为 0 并取到 `x.y.z` 版本号 |

- 三项校验都不写任何文件。
- 子进程一律不经 shell（`shell: false`、`windowsHide: true`，stdio 只收两路输出），**每个子进程 10 秒**时限：到点杀进程并按失败处理，不把外壳挂死。
- 探测失败的原因词（模块内部用）：`version-too-old`、`bad-output`、`timeout`、`no-command`、`python-unusable`、`kit-unusable`。

### 选择器与返回值

四个选择器（`pickRepo` / `pickPython` / `pickKit` / `pickTranscriptDir`）各有三种结果：取消 → `{kind: "cancelled"}`；校验不过 → `{kind: "rejected", problem, path}`（不写盘）；校验通过 → `{kind: "saved", path, id?, state}`（写盘，`id` 只有仓库与会话目录有）。只有保存才写盘，被拒与取消都不碰设置文件。`getState` 的返回值形状与 `desktop/web/src/shellpages/themisShell.ts` 逐字段一致，由 `tests/shellshape.test.js` 读那份类型文件比对钉住。`startService` 真的起服务（见下文「外壳页」），`restartService` 按当前状态重启（见下文「外壳页」的 reason 词表）。

## 外壳页

不带命令行参数启动时（`npm start`，等价 `electron .`）走外壳页分支：用自定义协议 `themis-shell://app/` 加载 `desktop/web/dist` 的前端产物，打开首次启动页 `themis-shell://app/index.html#/first-run`。分支判定在起服务之前——argv 里出现 `--repo`（或 `--repo=…`）才走服务分支，否则走这里；外壳分支不解析参数，起不起服务由页面点「启动」决定（见下文「从外壳页起服务」）。

- 产物在 `desktop/web/dist`，先构建前端：
  ```bash
  npm --prefix ../web run build
  ```
- 协议只登记 `standard` 与 `secure` 两个 privileges（不加 `supportFetchAPI`、`corsEnabled`）；协议 handler 注册在窗口自己的分区 session 上。响应头带与服务页逐字相同的 CSP，外加 `X-Content-Type-Options: nosniff`。
- 协议只读产物根内的普通文件：越界、路径上任一级的链接/junction、二次解码（解码后仍含 `%`）、目录、未知扩展名，一律回 **404** 且不带正文细节。

`window.themisShell` 由顶层 `shell-preload.js` 暴露（只 require electron、自包含，恰好一次 `exposeInMainWorld`），成员共十一个：`getState`、`pickRepo`、`pickPython`、`pickKit`、`pickTranscriptDir`、`saveSettings`、`startService`、`restartService`、`openExternal`、`on`，加本片新增的 `getAppearance`（同步读外观）。其中前十个与 `desktop/web/src/shellpages/themisShell.ts` 的 `interface ThemisShell` 逐字一致；`getAppearance` 要等 T063 片 B 给 `themisShell.ts` 加上之后才恢复逐名相等（`createShellApi` 的主进程实现仍返回十个成员，与 `themisShell.ts` 一致）。每个方法只把声明的实参转交一条固定 IPC 通道，再拆信封：`{ok:true,value}` → resolve `value`；`{ok:false,reason}` → 以 `new Error(reason)` reject（`reason` 只进 `Error.message`，错误细节不外传）。`on('service-state', listener)` 与 `on('appearance', listener)` 分别订阅服务状态与外观事件：preload 侧各注册一个 `ipcRenderer.on`，每次 `on` 登记一条独立订阅，退订只删自己那一条、可重复调用，别的事件名同步回一个空的退订函数；监听函数只收到 `state`/外观对象一个实参（Electron 的事件对象不过桥），`on` 与退订都不发 IPC。

九条通道都在主进程经 `ipcMain.handle` 注册（不用 `ipcMain.on`），来源三条件核对：发送者是外壳窗口的 webContents、frame 非空、frame 当前显示的是 `themis-shell://app/` 页面；来源不对回 `forbidden`，api 抛错回 `internal`，都不外传错误消息。

| 通道 | 方法 |
|---|---|
| `themis-shell:get-state` | `getState()` |
| `themis-shell:pick-repo` | `pickRepo()` |
| `themis-shell:pick-python` | `pickPython()` |
| `themis-shell:pick-kit` | `pickKit()` |
| `themis-shell:pick-transcript-dir` | `pickTranscriptDir()` |
| `themis-shell:save-settings` | `saveSettings(patch)` |
| `themis-shell:start-service` | `startService(repo)` |
| `themis-shell:restart-service` | `restartService()` |
| `themis-shell:open-external` | `openExternal(url)` |

服务状态另有一条单向推送：主进程用 `webContents.send` 把 `ServiceState`（`themis-shell:service-state`，与 `SERVICE_STATE_CHANNEL` 同值）发给当前外壳页窗口，负载只有 `state` 一个实参。它是主进程 → 页面的推送，**不**进上表的 invoke 白名单（`SHELL_CHANNELS` 仍恰好九个），也不注册 `ipcMain.handle`。

### 从外壳页起服务

`startService(repo)` 里的 `repo` 是仓库 **id**（不是路径）。主进程按这个 id 在设置列表里查，查不到回 `{ok:false, reason:"unknown-repo"}`，不起进程、不改状态；然后沿用设置里的 Python（没有就自动探测，不可用回 `python-missing`），kit **按目标仓库算**（设置里的 `kitPath` 优先，否则用目标仓库的 `path`，不看当前仓库的缓存结果，不可用回 `kit-missing`），最后用与服务分支同一个 `serviceCommand` 拼出命令：`python`、`<kit>/scripts/pi_dispatch.py`、`--repo`、`ui`、`--desktop`、`--assets`，再加会话目录的各条 `--transcript`。命令交给 `src/serviceflow.js` 的控制器起进程、读握手。

- 同一个仓库正在 `starting` 或 `running` → 直接回 `{ok:true, value:null}`（幂等）；**别的**仓库正忙 → `{ok:false, reason:"busy"}`。两者都不再起进程。
- 起进程之后的失败：先发 `exited` 状态再回信封，`reason` 只有 `handshake-failed` 与 `start-failed` 两种；错误细节（路径、令牌、报错原文）不外传。
- 没注入控制器或产物目录时回 `{ok:false, reason:"no-service"}`。
- `restartService()` 按控制器的当前状态决定，**不新增控制器方法**：
  - `state.kind` 是 `exited` → 走 `startService(exited 里那个 repo id)`（不是 `currentRepo`），命令按**当前**设置重新拼（换过 `kitPath`/`pythonPath` 之后跟着变）；失败时的 reason 与 `startService` 完全一致：`unknown-repo`（仓库已从设置里移除）、`python-missing`、`kit-missing`、`no-service`，以及控制器原样回传的 `handshake-failed`、`start-failed`。
  - `state.kind` 是 `starting` 或 `running` → `{ok:true, value:null}`（幂等，什么也不做，不起进程）。
  - 其余（`idle`，含没有注入控制器）→ `{ok:false, reason:"no-previous"}`，不起进程。

宿主接口（`createHost` 建的十个函数）经 `src/hostrelay.js` 的中转注册：`registerHostIpc` 在整个外壳分支只注册一次，调用转给当前服务实例的 host，服务窗口被外壳关掉时清掉。所以同一个外壳进程里第二次起服务不会重复注册 IPC（同一通道第二次 `ipcMain.handle` 会抛错）。

握手成功后：状态置 `running`（带握手里的 `pid` 与 ISO 的 `startedAt`），主进程经 `createHost` 建宿主接口（控制令牌只进这个闭包），用 `guardedWindow` 开服务窗口（新内存分区、`preload.js`、导航判定 `isServiceUrl`），**服务窗口建好之后**才关外壳页窗口——窗口次序永远是先建新窗口再关旧窗口，任何时刻都不出现零窗口。

随后：

- 用户关掉服务窗口只是隐藏到托盘、服务继续跑；从托盘点 [退出]（或主进程调 `app.quit()`）→ 收服务（stdin EOF、宽限 10 秒、超时 kill）→ 服务以 0 退出，外壳以 **0** 退出；否则往 stderr 写一行 `ERROR: 服务没有以 0 正常退出` 并以 **1** 退出。
- 服务在 `running` 期间自己退出（不是外壳停的，看 `info.byShell`）→ 回到服务状态页 `themis-shell://app/index.html#/service-status` 并显示退出码：已经有外壳窗口开着就不另开窗口（页面自己经 `service-state` 事件显示错误），没有就新开一个；窗口次序永远是先建新窗口再关服务窗口。只有服务状态页开不出来时才往 stderr 写一行 `ERROR: 服务意外退出（退出码 N）`、关掉服务窗口、以 **1** 退出。
- 用户在 `starting` 期间关掉外壳页 → 先中止子进程（`kill` 后等它的 `exit`，最多 3 秒，不留孤儿）再以 **0** 退出；用户在 `idle` 期间关掉外壳页 → 直接以 **0** 退出。

`exitCode` 用子进程给的数字码（服务自己 `exit(3)` → 3；握手前退出 2 → 2）；没有数字码（被信号结束、spawn 失败、外壳自己杀的握手失败进程）记 `-1`。跑起来之后才退出的 `exited` 另带 `afterRunning: true`（服务自己退出、跑起来之后外壳自己 stop、`onRunning` 失败后的收服务都算）；启动阶段的退出（握手失败、握手超时、spawn 失败、握手前退出、`starting` 期间 abort）不带这个键——判据是赋值前那一刻的状态是不是 `running`，所以键按 run 算。服务状态页靠它分辨退出码 1 的两种含义：带键的一律是「本机服务意外退出……」，不带键的照旧按码（1 已经在另一个窗口里打开了、2 应用文件不完整）。「是不是外壳自己结束的」标志（`info.byShell`）只留在主进程，不进事件负载、不进 `getState().service`——`byShell` 不在 `ServiceState` 里。`getState().service` 与事件载荷一致。

**此时首次启动页显示的是桩数据**：页面接 `window.themisShell` 在 T032（点「启动」那一步要等它落地）；在此之前页面显示的仍是桩数据，控制令牌只留在主进程，渲染进程经 IPC 也拿不到它。

Electron 本体没有 postinstall，第一次运行才下载；自动化测试与门禁都不跑真 Electron，纯逻辑测试也不需要本体。

## 托盘

托盘只在外壳页分支建，服务窗口第一次打开时建一个、全程只有一个（切换仓库不重建）；带参数起服务的分支不建托盘。图标是 `assets/icon-32.png`，提示文字是 `Themis Tally — <仓库名>`（破折号是 U+2014，两侧各一个半角空格）：仓库名取本 run 的仓库在设置里的条目 `name`，取不到就用仓库 id，名字是空串或非字符串时只留 `Themis Tally`。切换仓库后新服务起来，提示文字跟着换成新仓库名。

菜单两项：**[显示窗口]** 与 **[退出]**，单击托盘图标等同 [显示窗口]。

- 关掉服务窗口只是**隐藏**到托盘：窗口不销毁、服务继续跑、设置窗口与外壳页的状态都不变。外壳自己关服务窗口的那几条路照旧放行——服务意外退出、切换仓库、以及退出收尾自己关的那一次。
- [显示窗口] 与单实例的 second-instance 共用同一段逻辑：先取还活着的服务窗口，没有就取还活着的外壳页窗口；目标最小化时先 `restore()`，再 `show()`，再 `focus()`；两个窗口都不在就什么都不做。
- [退出] 与主进程调 `app.quit()` 走同一条挂在 `before-quit` 上的流程：先 `preventDefault()` 拦下 Electron 的默认退出（否则它会抢在 `await flow.stop()` 之前结束进程），再销毁托盘、关掉还活着的服务窗口——这次关闭被放行，于是走上面「从外壳页起服务」那条既成的收尾：先关设置窗口、再收服务（stdin EOF、宽限 10 秒、超时 kill），服务以 0 退出外壳才以 0 退出，否则写一行 `ERROR: 服务没有以 0 正常退出` 并以 1 退出。服务窗口已经不在时就关外壳页窗口（走它既有的以 0 退出）；两个都不在就什么都不做。
- 托盘随退出销毁，不留孤儿图标：`before-quit` 里销毁一次，服务意外退出的兜底与切换仓库后首次启动页开不出来这两处 `app.exit(1)` 之前各销毁一次。服务意外退出与切换仓库期间托盘照旧在（同一个托盘，只是提示文字跟着换）。
- 用户把服务窗口隐藏着的时候关掉设置窗口：不抢焦点，不会把隐藏的窗口弹出来。

## 外观

外观由两个字段决定：`theme`（`system` / `light` / `dark`）与 `density`（`standard` / `compact`），合起来称外观对象 `{ theme, density }`。**缺省主题是暗**（`DEFAULT_SETTINGS.theme` 为 `"dark"`，密度仍 `"standard"`）；没有 `settings.json` 时 `load()` 读出 `{ theme: "dark", density: "standard" }`。已存成 `"system"` 的旧设置文件**不迁移**，照旧跟随系统。纯函数 `appearanceOf(settings)` 从整份设置里取出这两个字段，返回新对象（不返回入参本身）。

主进程在两个启动分支都提供**同步**外观读取，页面在第一次渲染前就能拿到已保存的外观：

- 宿主侧（服务页经 `window.themisHost`）：`getAppearance()` 走 `ipcRenderer.sendSync("themis-host:get-appearance")`，**同步**返回外观对象；主进程答 `null` 表示「此刻没有可读的外观」，页面据此用缺省暗、标准。
- 外壳侧（外壳页经 `window.themisShell`）：`getAppearance()` 走 `ipcRenderer.sendSync("themis-shell:get-appearance")`，语义相同。
- 两个读取通道都由 `ipcMain.on` 注册（只此三处，全在 `main.js`）：外壳分支注册宿主与外壳两条，带参数起服务分支只注册宿主那条且恒答 `null`（没有设置存储）。处理函数每条路径恰好给 `event.returnValue` 赋一次——Electron 的 `returnValue` 第一次赋值就是给渲染进程的回复，之后的赋值不会报错、直接被丢掉，所以主进程先在局部变量里算好、只赋一次；来源不认、没有可读的外观、读出错一律回 `null`（发到没有监听的通道渲染进程会卡住，所以主进程必须保证有监听就一定答）。

任何一次成功保存只要改了主题或密度，所有还开着的窗口当场收到外观事件（负载只有外观对象一个实参）：服务窗口收 `"themis-host:appearance"`（`onAppearance(cb)` 订阅），外壳页窗口与设置窗口各收 `"themis-shell:appearance"`（`on('appearance', cb)` 订阅）。保存失败、外观没变（同值重写、空补丁）、只改仓库等情况不广播。

服务窗口标题栏的主题菜单经宿主函数 `saveTheme(pref)` 存主题（转交 `"themis-host:save-theme"`，invoke 通道，进 `HOST_CHANNELS` 末尾第七项）：成功回 `{ ok: true, value: { theme, density } }`（`value` 是刚存下的外观对象）；失败回 `{ ok: false, reason }`，`reason` 固定为 `bad-args`（`pref` 不在 `THEME_VALUES`，优先于 `unavailable`）、`unavailable`（这条分支没有注入保存能力）、`forbidden`（来源检查不通过 / 当前没有服务实例）、`write-failed`（写盘失败）、`internal`（注入的实现抛错）。它走既有 `saveSettings({ theme: pref })`，写盘成功且外观变了会触发上面的广播。

五个新通道字面量（preload 里硬写、`src/*.js` 里是常量，两处一致由单测逐字比对）：`"themis-host:save-theme"`（invoke）、`"themis-host:get-appearance"`（同步读）、`"themis-host:appearance"`（推送）、`"themis-shell:get-appearance"`（同步读）、`"themis-shell:appearance"`（推送）。两个读取通道与两个事件通道都**不**进 `HOST_CHANNELS`/`SHELL_CHANNELS` 的 invoke 白名单。

建窗背景色由纯函数 `backgroundFor(theme, systemDark)` 取：暗 `#0C111A`、亮 `#F3F5F9`、跟随系统与任何非法值按 `systemDark`（主进程传 `nativeTheme.shouldUseDarkColors`）取。外壳页窗口（含设置窗口）与两个分支的服务窗口建窗时设 `backgroundColor`，凭据窗口不设——首帧不闪白/不闪黑。

## 安全设置

两种窗口走同一个建窗工厂（`new BrowserWindow` 只有一处）：用随机内存分区（不以 `persist:` 开头），权限请求与权限检查只放行本窗口自己页面的剪贴板写入（clipboard-sanitized-write）、其余一律拒绝，`setWindowOpenHandler` 一律拒绝，`will-navigate` 只允许该窗口自己的 origin。

- 主窗口：`mainWebPreferences(分区, preload.js 的绝对路径)`——T025 的十键加 `preload`，`contextIsolation`、`sandbox` 开，`nodeIntegration`、`webSecurity` 等按设计文档关严。
- 凭据窗口：`webPreferences(另一个分区)`——十键、**没有** `preload`，也不该有：它只装服务给的一次性 HTML 表单。

控制令牌与引导地址只留在主进程内存，不写日志、不写磁盘、不进页面；带令牌的控制请求只发往 `127.0.0.1`。

## 打包后的路径

外壳自己的文件与它要用的资源，在开发态和打包态落在不同位置（`src/paths.js` 的 `shellAssetsRoot` 按 `app.isPackaged` 分流）：

- 开发态（`npm start` 或 `desktop/shell` 直接起）：外壳页产物在 `desktop/web/dist`，由 `path.join(__dirname, "..", "web", "dist")` 得出——和 T067 及以前的写法逐字相同。
- 打包态（`desktop/installer` 出的安装包 / win-unpacked）：`main.js`、`preload.js`、`shell-preload.js`、`package.json`、`src/**`、`assets/**` 在 `resources/app.asar` 里；前端产物在 asar 之外的 `resources/web`（服务是另一个进程，读不了 asar），即 `path.join(process.resourcesPath, "web")`。
- 打包态的本机服务程序（T068 片 B）：`resources/service/themis-ui.exe`，即 `path.join(process.resourcesPath, "service", "themis-ui.exe")`；外壳拿到的是 `[exe, "--pyargs-b64", <base64>]` 三段参数，pyargs 与 `pi_dispatch.py ui` 转交给 TS 的那一份一致（恰好 8 个键）。开发态没有这个程序，`serviceProgramPath` 返回空串，起服务仍走 Python 起 `pi_dispatch.py` 那条路。
- 打包态的 userData 是 `%APPDATA%\Themis Tally`（asar 内 `package.json` 的 `productName`），与开发态的 `%APPDATA%\themistally-desktop-shell` 分开：单实例锁不共用，新装的应用从首次启动页起。

打包与产物的验证见 `desktop/installer/README.md`。
