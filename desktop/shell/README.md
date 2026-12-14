# themistally-desktop-shell

ThemisTally 的桌面外壳（Electron 主进程）。它探测原生 `themis` / `quizs` 运行时、起本机服务（`themis.exe ui`）、校验握手、开一个安全设置的窗口；关掉**服务**窗口只是缩到托盘、服务继续跑，从托盘点 [退出] 才以 stdin 的 EOF 结束服务，按约定的退出码退出。

外壳支持两种完整工作流：
- **仓库模式（`--repo <仓库>`）**：绑定目标 Git 仓库（未接入 `.agent/` 时支持弹窗一键自动接入 `onboardRepo`），启动本机服务管理任务、七端 Hub、凭据与配置。
- **全局配置模式（`"__global__"` → `--global`）**：无需先绑定任何 Git 仓库，直接启动全局配置本机服务，先完成订阅账号登录、模型 Profile 与角色自动匹配；随时可绑定新仓库并自动合并全局配置，或从仓库窗口一键切回 `"__global__"` 全局模式。

主窗口配 preload（`preload.js`，暴露 `window.themisHost` 给服务页调用系统能力），凭据小窗口不配 preload；控制令牌只留在主进程内存里，不传给任何页面。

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

### 外壳页分支（常规启动，不带 `--repo`）

```bash
npm start
```

不带命令行参数启动时进入首次启动页 `themis-shell://app/index.html#/first-run`，支持选仓库（含一键自动接入）、进入全局配置模式 `"__global__"`、单实例锁、托盘驻留与仓库/模式切换。

### 直连服务分支（带参数）

```bash
npm start -- --repo <仓库> --assets <desktop/web 的构建产物> [--themis-exe <themis.exe 路径>]
```

`npm start` 等价于 `electron .`。参数（由 `src/args.js` 校验）：

| 参数 | 必需 | 说明 |
|---|---|---|
| `--repo <路径>` | 是 | 仓库根目录（必须是目录） |
| `--assets <路径>` | 是 | `desktop/web` 的构建产物目录，其下要有 `index.html` |
| `--themis-exe <路径>` | 否 | 显式指定 `themis.exe`（或 `themis`）可执行程序路径；不给则由运行时探测器自动查找 |
| `--transcript <记录>` | 否 | 用量路由的会话记录，可重复给出，按顺序原样传给服务 |

## 退出码

| 退出码 | 含义 |
|---|---|
| **0** | 正常退出，且服务以 0 退出。外壳页分支：从托盘点 [退出]（或主进程调 `app.quit()`）且服务以 0 退出；或用户在服务 `starting` 期间关掉外壳页；或同一 userData 下起的第二份（单实例）以 0 退出 |
| **1** | 找不到可用 `themis` 运行时、握手失败或超时、关窗口后服务没有以 0 正常退出、外壳分支找不到产物 `index.html`、服务状态页或切换后的首次启动页开不出来 |
| **2** | 命令行参数错（缺必需项、未知选项、位置参数、路径不对） |

每种失败都会先往 stderr 写一行以 `ERROR: ` 开头的说明，再按上表退出。

## 时限

- 运行时探测（`themis --version` / `quizs --version`）：每个候选 **10 秒**。
- 一键自动接入（`onboardRepo` 执行 `themis install|update`）：**60 秒**。
- 服务握手：**30 秒**内没有合法的握手行（`themis_ui: 1`）就放弃。
- 关窗口后收服务：关 stdin 后宽限 **10 秒**，服务仍不退才 kill（服务自带 3 秒看门狗，正常情况下 3 秒内就退）。

## 测试

```bash
npm test
```

用 Node 自带的 `node --test`（带 `--test-reporter=tap`），覆盖参数解析、运行时探测、握手、起服务（含开发态与打包态 `themis.exe ui`、`--global` 模式）与收服务、窗口安全设置、宿主接口的校验与编排、IPC 通道与 preload、`ThemisShell` 形状锁及全局模式切换；不需要 Electron 本体。

## 手工冒烟

自动化测试不起真 Electron 窗口，**真 Electron 不在自动化覆盖内**，真窗口需手工冒烟。先 `npm ci`、构建前端产物（`npm --prefix ../web run build`）、下载本体（`node node_modules/electron/install.js`）。冒烟条目：

1. 不带参数 `npm start`：打开首次启动页 `themis-shell://app/index.html#/first-run`。
2. 选一个尚未初始化 `.agent/` 的 Git 仓库：弹出「一键接入 Themis Tally」确认框 → 同意后自动执行 `themis install <路径> --merge-global prefer-global` 完成接入并启动 `themis ui` 主窗口。
3. 在首次启动页点击「不绑定仓库，先配置账号与模型」：以 `"__global__"` 哨兵启动 `themis ui --global`，托盘提示为 `Themis Tally — 全局配置模式`，可完成账号/模型配置后再绑定仓库自动合并配置并切换至仓库窗口；已绑定仓库时亦可经标题栏菜单切回 `"__global__"` 全局模式。
4. 在任务管理器中结束本机服务 `themis.exe` 进程 → 外壳回到服务状态页 `themis-shell://app/index.html#/service-status` 并显示退出码与「本机服务意外退出」说明；点「重启服务」→ 主窗口重新出现。
5. 服务起来后点「设置」页签 → 打开唯一设置窗口；调整主题与密度实时广播到所有窗口并持久化。
6. 单实例与托盘：同一 userData 下二次拉起以 0 退出并聚焦已有窗口；关主窗口隐藏到托盘、服务继续跑；托盘 [退出] 后收尾服务并以 0 退出。

## 宿主接口 `window.themisHost`

preload 只把宿主函数原样转交给主进程的固定 IPC 通道，参数怎么填、会不会越界，一律由主进程校验；控制令牌只留在主进程，页面经 IPC 也拿不到它。每个函数成功回 `{ ok: true }`，失败回 `{ ok: false, reason: "…" }`——`reason` 是固定词，错误消息一律不外传。

| 函数 | 说明 | 失败时的 `reason` |
|---|---|---|
| `reauth()` | 带控制令牌 `POST /control/bootstrap` 换新的引导地址，校验通过才重新加载主窗口 | `rate-limited`（60 秒内第 4 次）、`request-failed`、`bad-response`、`load-failed` |
| `openSecretWindow(url, jobId)` | 开一个 560×480 的凭据小窗口装服务给的一次性 HTML 表单；关窗即取消该作业 | `bad-args`、`busy`、`load-failed` |
| `openExternal(url)` | 先弹确认框，确认后交给系统浏览器（亦用于 OAuth PKCE 授权跳转） | `bad-url`、`cancelled`、`open-failed` |
| `reveal(relPath)` | 在系统文件管理器里显示 `<仓库>/.agent/` 下的一个文件或目录（全局模式下屏蔽） | `bad-path` |
| `notify(kind)` | 发一条系统通知（`attempt-finished` / `awaiting-review`） | `bad-kind` |
| `openSettings()` | 开唯一设置外壳窗口（`themis-shell://app/index.html#/settings`） | `unavailable`、`load-failed` |
| `saveTheme(pref)` | 保存主题（`themis-host:save-theme`），写盘并广播外观事件 | `bad-args`、`write-failed`、`unavailable`、`forbidden` |
| `listRepos()` | 列出设置里的仓库（不带路径），`current` 标记正在跑的仓库 | `unavailable`、`forbidden` |
| `switchRepo(id)` | 切换仓库或切回 `"__global__"` 全局配置模式：先持久化设置，再优雅停旧服务并拉起目标模式（切 `"__global__"` 直接以 `--global` 重启服务，切仓库则回首次启动页自动拉起新仓库服务） | `bad-args`、`unknown-repo`、`current-repo`、`write-failed`、`unavailable`、`forbidden` |
| `addRepo()` | 弹选目录对话框添加仓库（未接入 `.agent/` 时触发 `onboardRepo` 一键接入并按 `--merge-global` 合并全局配置，随后切换到新仓库） | `cancelled`、`not-git`、`no-agent`、`write-failed`、`unavailable`、`forbidden` |

`getAppearance()` 同步读当前外观（`sendSync`），`onAppearance(cb)` 订阅外观事件。

- **凭据窗口同时最多 1 个**；**`reauth` 每 60 秒最多 3 次**；**`relPath` 基准为 `<仓库>/.agent/`**（全局模式不可用）。
- 两种情形对所有函数通用：来源不是主窗口、或主窗口当前显示的不是服务 origin 下的页面 → `forbidden`；其余意外 → `internal`。

## 设置、运行时探测与一键接入

数据层由 `src/settings.js`（设置文件）、`src/detect.js`（仓库校验与 `themis`/`quizs` 运行时探测）、`src/shellapi.js`（`window.themisShell` 主进程实现）与 `src/serviceflow.js`（服务状态机）组成；起停子进程走 `src/service.js`。

### 设置文件

位置是 `<userData>/settings.json`，原子写入（先写 `.tmp` 再改名），坏文件自动备份为 `settings.bad-<UTC 时刻>.json` 并回退缺省设置。不存凭据、不存控制令牌。

| 字段 | 取值 |
|---|---|
| `version` | 固定 `1` |
| `repos` | 仓库条目数组，每项 `{id, name, path, lastOpened}` |
| `currentRepo` | 当前仓库 id，全局模式或未选定为 `null` |
| `transcriptDirs` | 会话记录目录数组，每项 `{id, path}` |
| `theme` | `system` / `light` / `dark`（缺省 `"dark"`） |
| `density` | `standard` / `compact`（缺省 `"standard"`） |
| `pythonPath` | 保留的兼容键名（现用于存放用户手工选择的 `quizs` / `bun` 运行时路径，缺省 `null`） |
| `kitPath` | 可选的外部 ThemisTally 目录（缺省 `null`） |

### 校验与一键接入（`onboardRepo`）

| 项 | 行为 |
|---|---|
| 仓库检查（`checkRepo`） | 仅看文件系统：`<仓库>/.git` 存在（目录或文件）且 `<仓库>/.agent` 是目录 |
| 一键接入（`onboardRepo`） | 当 `pickRepo` 或 `startService` 遇到仅有 `.git` 而缺少 `.agent/` 的仓库时，弹窗征求用户同意；同意后以 `shell: false` 执行 `themis install`（若已有 `.agent/kit-install.json` 则执行 `update`）并带 `--merge-global <prefer-global\|auto>`，自动补齐 `.agent/`、四个技能、内置 `quizs.exe` 绑定、默认配置与信箱目录 |
| 运行时探测（`detectThemisRuntime`） | 打包态优先复用随包 `resources/service/themis.exe`；开发态按外部 `kitPath` / 仓库内 `scripts/themis.exe` / 根 `dist/themis.exe` / `bun ts/packages/cli/src/main.ts` 探测 `themis --version` 与 `quizs --version`（各 10 秒超时，不依赖 Python） |

### 全局配置模式（`"__global__"`）与切回

- **进入全局模式**：首次启动页点击「不绑定仓库，先配置账号与模型」调用 `startService("__global__")`；`shellapi.js` 识别 `"__global__"` 哨兵，跳过仓库检查与 `onboardRepo`，生成 `["themis.exe", "ui", "--global", "--desktop", "--assets", assets, ...]` 并启动本机服务（锁位于 `<configHome>/ui-locks/.ui.lock`）。
- **全局 → 仓库无缝绑定**：用户在全局管理台点击绑定仓库时触发 `addRepo()` → `onboardRepo` 执行 `themis install <target> --merge-global prefer-global` → `switchRepoEntry` 持久化新 `currentRepo`、优雅关闭 `--global` 进程释放全局锁、再以 `--repo <path>` 启动仓库态服务。
- **仓库 → 全局切回**：已绑定仓库的管理台可调用 `switchRepo("__global__")`；`selectRepo("__global__", runningId)` 将 `currentRepo` 置 `null` 并写盘，`switchRepoEntry` 停掉当前仓库服务后直接调用 `api.startService("__global__")` 切回全局配置模式。

## 外壳页与安全设置

- 外壳页使用特权自定义协议 `themis-shell://app/`（仅注册 `standard` 与 `secure`），只读产物根内的普通文件，防穿越、防符号链接/junction、防二次解码，响应头带与服务页一致的 CSP 与 `X-Content-Type-Options: nosniff`。
- `window.themisShell` 由 `shell-preload.js` 暴露，对应 9 条 `SHELL_CHANNELS` invoke 通道（`get-state`、`pick-repo`、`pick-python`、`pick-kit`、`pick-transcript-dir`、`save-settings`、`start-service`、`restart-service`、`open-external`）以及单向推送 `themis-shell:service-state` / `themis-shell:appearance` 与同步读 `themis-shell:get-appearance`（接口契约由 `tests/shellshape.test.js` 锁定）。
- 服务进程启动前经 `serviceEnv()` 剥离并转存 6 个运行时注入变量（`BUN_OPTIONS`、`NODE_OPTIONS`、`NODE_PATH`、`BUN_INSPECT*`），在 Windows 设置 `NoDefaultCurrentDirectoryInExePath=1`，并显式删除 `BUN_BE_BUN`（防止单文件 Bun 编译产物退化为 bun CLI）。
- 所有窗口共用 `guardedWindow` 工厂：独立非持久化内存分区、`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、仅放行本窗口剪贴板写入、`setWindowOpenHandler` 一律拒绝、`will-navigate` 限制在同源。

## 打包后的路径

外壳文件与本机服务在开发态与打包态的路径由 `src/paths.js` 按 `app.isPackaged` 分流：

- **开发态**（`npm start`）：外壳页产物在 `desktop/web/dist`；`serviceProgramPath` 返回空串，由 `detectThemisRuntime` 探测 `dist/themis.exe` 或 `bun ts/packages/cli/src/main.ts` 并经 `serviceCommand` 拼出 `[..., "ui", "--repo" <repo> | "--global", "--desktop", "--assets", <assets>]`。
- **打包态**（`desktop/installer` 产出）：外壳源码在 `resources/app.asar`；前端产物在 asar 之外的 `resources/web`；本机服务与随包工具位于 `resources/service/`（包含 `themis.exe`、`quizs.exe`、`worktree-runner.exe`、`worktree-fs.exe`、`broker-pipe.exe` 与 `build-meta.json`），外壳通过 `packagedServiceCommand` 直接以原生参数启动 `resources/service/themis.exe ui (--repo <repo> | --global) --desktop --assets <assets>`。
- **userData 隔离**：打包态为 `%APPDATA%\Themis Tally`，与开发态 `%APPDATA%\themistally-desktop-shell` 互相隔离。

打包与产物验证见 `desktop/installer/README.md`。
