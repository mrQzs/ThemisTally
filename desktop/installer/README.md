# Themis Tally 桌面端打包（Windows）

一条命令在门禁机上出 Windows NSIS 安装包与 `win-unpacked` 目录：产物带前端资源（两个 woff2 字体与
`licenses/OFL.txt`）、托盘与窗口用的 assets，Electron Fuses 按设计打开五项；片 B 再把本机服务编成
Bun 单文件程序带进包里，打包态的外壳直接起它（参数、握手与退出码与开发态同一个程序）。

本目录只放**构建期**依赖（electron-builder、@electron/fuses、@electron/asar，版本写死）。运行期依赖
仍归 `desktop/shell`（devDependencies 只有 electron 44.9.0，一个字不动）。

## 前置条件

按顺序跑（缺任一项，`build` 会以一行 `ERROR: …` 报出该跑的命令并非 0 退出，自己不下载 Electron、不装 Bun）：

1. 前端产物：`npm --prefix ../web ci && npm --prefix ../web run build`——产出 `desktop/web/dist`（含
   `index.html`、两个 `.woff2`、`licenses/OFL.txt`）。
2. Electron 运行时：`npm --prefix ../shell ci`——产出 `desktop/shell/node_modules/electron/dist/electron.exe`
   （`electronDist` 复用它，不另下 Electron）。
3. Bun（片 B 编译本机服务用，1.4.2）：在 PATH 上能找到 `bun` / `bun.exe`。入口在 `ts/` 工作区里，
   `ts/node_modules` 不在时构建脚本会先按提交在案的 `ts/bun.lock` 跑一次 `bun install --frozen-lockfile`
   （不新增、不改动任何依赖）。
4. 本目录自己的依赖：`npm ci`（第一次构建会下 nsis-3.0.4.1 / nsis-resources-3.4.1 / 7zip / icons 到
   `%LOCALAPPDATA%\electron-builder\Cache`，本机能下）。

## 命令

- `npm ci`：装构建期依赖（`package-lock.json` 已提交，版本写死）。
- `npm test`：纯配置检查（不构建、不联网）——`tests/config.test.js` 核 `electron-builder.json` 与两份
  package.json 的写死取值，`tests/packaging.test.js` 核两个脚本的契约记号与 `.gitignore`。
- `npm run build`：清空并重建 `build/app/`（从 `../shell` 只拷 `main.js`、`preload.js`、`shell-preload.js`、
  `package.json`、`src/**`、`assets/**`），编译 `build/service/themis-ui.exe`，再调 electron-builder
  出 `--win nsis --x64 --publish never`；产物齐全时打两行 `OK: <产物路径>`。
- `npm run verify`：验收产物——`dist/win-unpacked/Themis Tally.exe`、`dist/win-unpacked/resources/app.asar`、
  `dist/Themis Tally Setup 1.0.0.exe` 都在且非空；asar 里只有外壳自己的文件（没有别的 node_modules）；
  `resources/web` 与 `desktop/web/dist` 逐字节相同、恰好两个 `.woff2`、`licenses/OFL.txt` 在；asar 内
  `package.json` 的 `name` 是 `themistally-desktop-shell`、`productName` 是 `Themis Tally`（userData 取
  `%APPDATA%\Themis Tally`）；`resources` 下没有 `app-update.yml`；五个 fuse 逐项读回比对（打包 exe 与开发态
  `desktop/shell/node_modules/electron/dist/electron.exe` 各一次）；片 B 的服务程序在、编译 argv 带两个
  `--no-compile-autoload-*`、不带 `--desktop` 时退出码 2 且 stderr 是「管理台只由桌面应用启动」、临时目录里
  的 `.env` / `bunfig.toml` 不被自动读取、`BUN_BE_BUN` 会让它表现成 bun CLI。全过打 `OK: verify`，任一
  项不成立打 `FAIL: …` 并非 0 退出。

## 产物位置

- `dist/Themis Tally Setup 1.0.0.exe`：NSIS 安装包（缺省每用户一键安装，不要管理员权限）。
- `dist/win-unpacked/Themis Tally.exe`：免安装目录（验收与冒烟都用它，路径带空格，调用不经 shell）。
- `dist/win-unpacked/resources/app.asar`：外壳自己的文件。
- `dist/win-unpacked/resources/web`：前端产物（不进 asar：服务是另一个进程，读不了 asar）。
- `dist/win-unpacked/resources/service/themis-ui.exe`：片 B 编出的本机服务程序。

`build/` 与 `dist/` 都是本机产物，不提交（原来在 `.gitignore` 里 `desktop/installer/build/`，现在由
`desktop/installer/.gitignore` 忽略 `build/`；`dist/` 由既有的 `desktop/**/dist/` 覆盖）。

## 读 fuse

```
node node_modules/.bin/electron-fuses read --app "../dist/win-unpacked/Themis Tally.exe"
```

Windows 上 `.bin` 里是 `electron-fuses.cmd`；`verify` 不经 shell，用 `process.execPath` 直接跑
`node_modules/@electron/fuses/dist/bin.js`。输出的字面措辞是 `  <Name> is Enabled|Disabled`，`verify`
逐项判这五个的状态：打包后的 exe 上 `RunAsNode`、`EnableNodeOptionsEnvironmentVariable`、
`EnableNodeCliInspectArguments` 关，`OnlyLoadAppFromAsar`、`EnableEmbeddedAsarIntegrityValidation` 开；
开发态那份 `electron.exe` 五项仍是 Electron 缺省（前三个开、后两个关），开发态的 `--inspect` 还在。

## 站主冒烟条目

1. 用 `dist/win-unpacked/Themis Tally.exe` 走首次启动页 → 选仓库、Python、kit → 启动 → 主窗口打开 →
   改外观、切仓库正常 → 关服务窗口只隐藏到托盘，托盘 [退出] 后以 0 退出（T067 起）。
2. 片 B 之后：kit 指向只装了 kit、没有 `ts/` 的仓库也能起服务（服务程序自带，不要求用户机器上有 Bun 与
   装好的 `ts/`）；结束 `themis-ui.exe` 进程后回到服务状态页。kit 自带 `ts/` 却没装依赖时，配置页显示内核的
   “TS 实现没装好”，按提示在那个 kit 的 `ts/` 下装依赖。
3. 只核安装包的产出与内容，不真装（站主不在这台机器上写注册表）。

版本取 `desktop/shell/package.json`（当前 `1.0.0`）；`publish: null` + `--publish never`，不装 electron-updater、不生成 `app-update.yml`。
