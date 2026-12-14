# Themis Tally 桌面端打包（Windows）

一条命令在门禁机上出 Windows NSIS 安装包与 `win-unpacked` 目录：产物带前端资源（两个 woff2 字体与 `licenses/OFL.txt`）、托盘与窗口用的 assets，Electron Fuses 按设计打开五项；并把原生 CLI 与 Win32 隔离辅助程序编成 5 个独立可执行文件带进包里，打包态外壳直接启动 `resources/service/themis.exe ui`（不依赖 Python 或目标机上的 Bun）。

本目录只放**构建期**依赖（`electron-builder`、`@electron/fuses`、`@electron/asar`，版本写死）。运行期依赖仍归 `desktop/shell`（`devDependencies` 只有 `electron 44.9.0`）。

## 前置条件

按顺序跑（缺任一项，`build` 会以一行 `ERROR: …` 报出该跑的命令并非 0 退出，自己不下载 Electron、不装 Bun）：

1. 前端产物：`npm --prefix ../web ci && npm --prefix ../web run build`——产出 `desktop/web/dist`（含 `index.html`、两个 `.woff2`、`licenses/OFL.txt`）。
2. Electron 运行时：`npm --prefix ../shell ci`——产出 `desktop/shell/node_modules/electron/dist/electron.exe`（`electronDist` 复用它；本机缓存命中时 `build.js` 会自动调用 `install.js` 解压，不联网下载）。
3. Bun（`1.4.2`）：在 `PATH` 上能找到 `bun` / `bun.exe`。编译脚本位于仓库 `ts/tools/`，若 `ts/node_modules` 不存在，构建脚本会先按提交在案的 `ts/bun.lock` 跑一次 `bun install --frozen-lockfile`（不新增、不改动任何依赖）。
4. 本目录自己的依赖：`npm ci`（第一次构建会下 nsis-3.0.4.1 / nsis-resources-3.4.1 / 7zip / icons 到 `%LOCALAPPDATA%\electron-builder\Cache`）。

## 命令

- `npm ci`：装构建期依赖（`package-lock.json` 已提交，版本写死）。
- `npm test`：纯配置检查（不构建、不联网）——`tests/config.test.js` 核 `electron-builder.json` 与两份 `package.json` 的写死取值，`tests/packaging.test.js` 核两个脚本的契约记号与 `.gitignore`。
- `npm run build`：清空并重建 `build/app/`（从 `../shell` 只拷 `main.js`、`preload.js`、`shell-preload.js`、`package.json`、`src/**`、`assets/**`）；先跑 `bun ts/tools/build-native.mjs` 产出并复制 Win32 原生辅助程序（`worktree-runner.exe`、`worktree-fs.exe`、`broker-pipe.exe`）到 `build/service/`，再跑 `bun ts/tools/build-executables.mjs --out-dir desktop/installer/build/service --quiet` 编译 `themis.exe`、`quizs.exe` 并写入 `build-meta.json`；最后调 `electron-builder` 出 `--win nsis --x64 --publish never`。产物齐全时打两行 `OK: <产物路径>`。
- `npm run verify`：验收产物——
  - `dist/win-unpacked/Themis Tally.exe`、`dist/win-unpacked/resources/app.asar`、`dist/Themis Tally Setup <版本>.exe` 都在且非空；
  - `app.asar` 里只有外壳自己的文件（不含 `node_modules`、`tests/`、`README.md`、`package-lock.json` 与已移除的 `src/python.js`，且源码不含禁用残留词）；
  - `resources/web` 与 `desktop/web/dist` 逐字节相同、恰好两个 `.woff2`、`licenses/OFL.txt` 在；
  - `asar` 内 `package.json` 的 `name` 是 `themistally-desktop-shell`、`productName` 是 `Themis Tally`（userData 取 `%APPDATA%\Themis Tally`）；
  - `resources` 下没有 `app-update.yml`；
  - 五项 Electron Fuses 逐项读回比对（打包 exe 与开发态 `desktop/shell/node_modules/electron/dist/electron.exe` 各一次）；
  - `resources/service/` 含完整的 5 个独立可执行文件（`themis.exe`、`quizs.exe`、`worktree-runner.exe`、`worktree-fs.exe`、`broker-pipe.exe`）及 `build-meta.json`；
  - `build-meta.json` 中各编译目标的 argv 均带 `--compile` 与全部四个 `--no-compile-autoload-*`（`dotenv` / `bunfig` / `tsconfig` / `package-json`）；
  - `themis.exe ui` 不带 `--desktop` 时退出码 2 且 stderr 含「管理台只由桌面应用启动」；临时目录里的 `.env` / `bunfig.toml` 不被自动读取；`BUN_BE_BUN` 剥离校验覆盖 `themis.exe` 与 `quizs.exe`；`quizs.exe providers list`、`quizs.exe doctor` 及打包态 `themis.exe ui --desktop` 握手（`themis_ui: 1`）全部通过。全过打 `OK: verify`，任一项不成立打 `FAIL: …` 并非 0 退出。

## 产物位置

- `dist/Themis Tally Setup 1.0.0.exe`：NSIS 安装包（缺省每用户一键安装，不要管理员权限）。
- `dist/win-unpacked/Themis Tally.exe`：免安装目录（验收与冒烟都用它，路径带空格，调用不经 shell）。
- `dist/win-unpacked/resources/app.asar`：外壳自己的文件。
- `dist/win-unpacked/resources/web`：前端产物（不进 asar：服务是另一个进程，读不了 asar）。
- `dist/win-unpacked/resources/service/`：完整的 5 可执行文件包与构建元数据：
  - `themis.exe`（原生 CLI 与桌面本机服务 `themis.exe ui`）
  - `quizs.exe`（受控无头工人运行时 CLI）
  - `worktree-runner.exe`（Win32 Job Object / Low Integrity 隔离执行器）
  - `worktree-fs.exe`（Win32 NTFS 句柄级文件读写与 `grep` 辅助程序）
  - `broker-pipe.exe`（Broker v2 Named Pipe 通道辅助程序）
  - `build-meta.json`（编译参数与产物元数据）

`build/` 与 `dist/` 都是本机产物，不提交（由 `desktop/installer/.gitignore` 与仓库根 `.gitignore` 覆盖）。

## 读 fuse

```bash
node node_modules/@electron/fuses/dist/bin.js read --app "dist/win-unpacked/Themis Tally.exe"
```

Windows 上 `.bin` 里是 `electron-fuses.cmd`；`verify` 不经 shell，用 `process.execPath` 直接跑 `node_modules/@electron/fuses/dist/bin.js`。输出的字面措辞是 `  <Name> is Enabled|Disabled`，`verify` 逐项判这五个的状态：打包后的 exe 上 `RunAsNode`、`EnableNodeOptionsEnvironmentVariable`、`EnableNodeCliInspectArguments` 关，`OnlyLoadAppFromAsar`、`EnableEmbeddedAsarIntegrityValidation` 开；开发态那份 `electron.exe` 五项仍是 Electron 缺省（前三个开、后两个关），开发态的 `--inspect` 还在。

## 站主冒烟条目

1. 用 `dist/win-unpacked/Themis Tally.exe` 走首次启动页 → 选择已有或未接入仓库（支持弹窗一键自动接入）或直接点击「不绑定仓库，先配置账号与模型」进入全局配置模式 → 主窗口打开 → 改外观、切仓库/切回全局模式正常 → 关服务窗口只隐藏到托盘，托盘 [退出] 后以 0 退出。
2. 打包态自带完整的 5 个原生可执行程序，目标机器无需安装 Bun 或 Python；结束 `themis.exe` 进程后外壳回到服务状态页并可一键重启服务。
3. 只核安装包的产出与内容，不真装（避免在构建机上写注册表）。

版本取 `desktop/shell/package.json`（当前 `1.0.0`）；`publish: null` + `--publish never`，不装 `electron-updater`、不生成 `app-update.yml`。
