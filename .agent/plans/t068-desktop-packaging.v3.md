# TASK: t068-desktop-packaging

## Identity
- plan_version: 3
- repository: ThemisTally
- base_sha: 3968f2978dfaeca0376cc5bb5b73d99c0ea0bbd3
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
在门禁机上一条构建命令（`npm --prefix desktop/installer run build`）出 Windows NSIS 安装包与 win-unpacked 目录：产物带前端资源（两个 woff2 字体与 licenses/OFL.txt）、图标与窗口用的 assets，Electron Fuses 按设计打开五项；片 B 再把本机服务编成 Bun 单文件程序带进包里，打包态外壳直接起它（参数、握手与退出码与开发态同一个程序）。

本轮（v3）是定点返工：实现已经做完（attempt-001 的候选），本轮只把构建产物忽略规则的落点从根 `.gitignore` 迁到 `desktop/installer/.gitignore`，并同步上一轮候选自带的两处旧落点引用（`desktop/installer/tests/packaging.test.js` 的那条用例、`desktop/installer/README.md` 的那句话）。

## Non-goals
- macOS 与 Linux 包、代码签名、自动更新（`publish: null` + `--publish never`：不装 electron-updater、不生成 app-update.yml）。
- 不改 `desktop/web/**`、`ts/**`、`desktop/shell/package.json` 的依赖与 `desktop/shell/package-lock.json`；不改开发态（`npm start`、`desktop/shell` 直接起加 `--inspect`）的任何行为。
- 不推翻任何过渡断言，前端的两条过渡用例（page-app.test.tsx:91、readonly2-app.test.tsx:106）不碰。
- 不真装 NSIS 安装包（站主不在这台机器上写注册表）；不改 `ts/packages/ui/src/server.ts`、不改 `desktop/shell/src/core.js` 的带参数起服务那条路。
- 不改 `tests/test_gate_t002_baseline.py`（锁定的老门禁，一字不改）；不在根 `.gitignore` 里加任何忽略规则。
- 本轮不改上一轮候选的其它 14 个文件（尤其 `desktop/installer/tests/config.test.js`、`desktop/installer/scripts/**`、`desktop/shell/**` 一字不动），也不重做实现。

## Repository facts
基线 `3c65ca27f6`（T067 已结项，托盘已落地）。本轮的工作目录基线是上一轮的返工提交（attempt-001 的候选：上面这些基线内容 + 上一轮的 17 个文件改动），下面这些行号、断言与路径在它上面仍然成立。

- 入口：Electron 主进程 `desktop/shell/main.js`。
  - 资源根：`main.js:79` `const root = path.join(__dirname, "..", "web", "dist")`；紧接着 `main.js:80-83` 是「找不到 index.html 往 stderr 写一行 `ERROR: …` 再 `app.exit(1)`」。
  - 托盘图标：`main.js:201` `path.join(__dirname, "assets", "icon-32.png")`（T067 新增，在 asar 内的 `assets/` 里读）。
  - `createShellApi` 调用在 `main.js:429`，其中 `assets: root` 在 `main.js:437`；`argv` 按 `app.isPackaged` 取切片在 `main.js:515`；preload 路径 `main.js:156`（shell-preload.js）、`main.js:315`（preload.js）、`main.js:522`。
  - `main.js` 里 `const root` 必须仍在 `second-instance` 注册之后（tests/test_gate_t067_baseline.py 的 S04 钉住）。上一轮把 `:79` 换成 `shellAssetsRoot({...})`，本轮不再动 `main.js`。
- 起服务的命令形状：`desktop/shell/src/service.js:7-25` 的 `serviceCommand({python, kit, repo, assets, transcripts})` → `[...python, <kit>/scripts/pi_dispatch.py, "--repo", repo, "ui", "--desktop", "--assets", assets, ("--transcript", t)…]`；`desktop/shell/src/shellapi.js:44` 取 `opts.assets`，`shellapi.js:271-297` 的 `startService(repoId)` 在 `shellapi.js:289` 调 `serviceCommand`，失败理由沿用 `unknown-repo / busy / no-service / python-missing / kit-missing`；`desktop/shell/src/detect.js:120-135` 的 `probeKit` 只要求 `<kit>/scripts/pi_dispatch.py --version` 跑得通并能取出 `x.y.z`（kit 不必装好 ts/）。
- 前端：`desktop/web`（vite 5.4.11，`vite.config.ts` 里 `base: './'`）；字体两份在 `desktop/web/fonts/sarasa-mono-sc-regular.woff2` 与 `…-semibold.woff2`，许可原文 `desktop/web/public/licenses/OFL.txt`；产物 `desktop/web/dist` 里恰好两个 woff2 与 `licenses/OFL.txt`。
- 图标：`desktop/shell/assets/icon-16.png`、`icon-32.png`、`icon-256.png`、`SOURCE.md`。
- TS 侧（片 B 的参数契约）：`ts/packages/cli/src/main.ts:161` 只认 `--pyargs-b64 <base64>`，`:268-273` 的 `case "ui"` 动态导入 `@themis/ui/main` 调 `runUi`；`ts/packages/ui/src/main.ts:13-26` 的 `UiArgs` 字段是 `command / repo / desktop / assets / transcript / idle_timeout / python / kernel`；`ts/packages/contracts/schemas/pyargs-v1.schema.json` 的 ui 一支恰好要求这 8 个键且 `additionalProperties: false`；`checkArgs` 在 `desktop:false` 时写 stderr `ERROR: 管理台只由桌面应用启动` 并返回退出码 2。
- Python 侧：`scripts/pi_dispatch.py:8009-8018` 的 `cmd_ui` 组装 `{"command": ["ui"], "repo": <仓库根>, "desktop", "assets", "transcripts", "idle_timeout", "python": sys.executable, "kernel": <pi_dispatch.py 绝对路径>}`（`--idle-timeout` 缺省 None → `idle_timeout` 为 null；`TS_ONLY_COMMANDS[("ui")] = ("desktop","assets","transcript","idle_timeout")` 在 `:195-197`）；`handoff_env` 在 `:9222-9240`：六个变量 `BUN_OPTIONS / NODE_OPTIONS / NODE_PATH / BUN_INSPECT / BUN_INSPECT_CONNECT_TO / BUN_INSPECT_NOTIFY`（`:171`）按大写比较后换名成 `THEMIS_PARENT_` 前缀（`:176`），原名逗号连成 `THEMIS_PARENT_NAMES`（`:177`），Windows 下另设 `NoDefaultCurrentDirectoryInExePath=1`（`:74`）。
- 旧门禁与既有断言（不能推翻）：`tests/test_gate_t025_baseline.py:154`、`t026:248`、`t028:204`、`t030:295`、`t033:216`、`t035:250` 断言 `desktop/shell/package.json` 的 devDependencies 恰好 `{"electron":"44.9.0"}` 且锁文件两处 44.9.0；`desktop/shell/tests/package.test.js:37-46` 要求 `scripts.test` 显式列出 `tests/` 下每一个 `*.test.js`，且 `--test-reporter=tap` 在文件清单之前；`tests/test_gate_t030_baseline.py:115-135` 的 SRC_FORBIDDEN 禁 `src/**` 与 `main.js` 出现 fs 写函数、`fetch(`、`net.request`、`autoUpdater`、`crashReporter`、`persist:`、`shell: true`，`:136` 的 electron 白名单只 `main.js`/`preload.js`/`shell-preload.js`；`tests/test_gate_t067_baseline.py:294-310` 要求新测试文件进 `scripts.test`。
- 本轮牵动的锁定门禁：`tests/test_gate_t002_baseline.py:723-736` 的 `test_g4_gitignore_append_only_and_effective`——根 `.gitignore` 相对它自己的基线只许在末尾追加（`:729` 原有行不得改动或重排），且 `desktop/` 开头的追加行**恰为** `desktop/**/node_modules/`、`desktop/**/dist/`、`desktop/web/gate-probe/` 三行（站主 2026-10-22 收窄的口径，断言在 `:736`）。多追加第四行（上一轮的 `desktop/installer/build/`）就会红。这条门禁一字不改。
- 工具链与锁文件：`desktop/shell/package.json`（devDependencies 只有 electron 44.9.0）与 `desktop/shell/package-lock.json` 都不动；构建依赖另放新目录 `desktop/installer/`（自带 package.json 与 package-lock.json）：electron-builder 26.18.0、@electron/fuses 1.8.0、@electron/asar 3.4.1（三个都是 MIT，版本写死）。根 `.gitignore` 已有 `desktop/**/node_modules/`、`desktop/**/dist/`（后者顺带管住 electron-builder 的输出目录 `desktop/installer/dist/`）；**本片的构建产物目录由 `desktop/installer/.gitignore` 忽略（该文件内容只有一行 `build/`）**，根 `.gitignore` 一个字节都不改。
- 上一轮候选自带的两处旧落点引用（逐条已核，本轮必须同步）：
  - `desktop/installer/tests/packaging.test.js` 有一条用例（标题含「暂存目录不提交，原有的两条 desktop 忽略还在」），它读的是**仓库根**的 `.gitignore`（该文件的 `REPO_ROOT = path.resolve(INSTALLER, "..", "..")` 就是仓库根），断言根 `.gitignore` 包含 `desktop/installer/build/`、`desktop/**/node_modules/`、`desktop/**/dist/` 三行；`desktop/installer/package.json` 的 `scripts.test` 点名跑这个文件（V04 = `npm --prefix desktop/installer test`，必要检查、期望退出码 0）→ 根 `.gitignore` 删掉那一行后，这条用例必失败、V04 必红。
  - `desktop/installer/README.md` 里也有一句提到 `.gitignore` 里 `desktop/installer/build/`（旧落点的说明）。
  - `desktop/installer/tests/config.test.js`、`desktop/installer/scripts/build.js`、`desktop/installer/scripts/verify.js`、`desktop/shell/**` 里没有别的旧落点引用。
- 站主已核实的仓库外事实（照此写，不当待核实项）：electron-builder 26.18.0 + Electron 44.9.0 实测可打（NSIS 与 win-unpacked 都出，约 36 秒）；`electronFuses` 配置键受支持；读回用 `electron-fuses read --app <exe>`（@electron/fuses 1.8.0 的 bin）；首次构建会下 nsis-3.0.4.1 / nsis-resources-3.4.1 / 7zip / icons 到 `%LOCALAPPDATA%\electron-builder\Cache`；`electronDist` 复用本地 Electron 不另下，但 `desktop/shell/node_modules/electron/dist` 需先在 `desktop/shell` 跑 `npm ci`；PNG 可生成 .ico（exe 带 16–256 七种尺寸，与原版 electron.exe 图标不同）；五项 fuse 打开后应用照常起并以 0 退出，原版 electron.exe 五项仍缺省；`publish: null` + `--publish never` 不生成 app-update.yml；userData 取 asar 里 package.json 的 productName（加 `extraMetadata: {productName: "Themis Tally"}` 后为 `%APPDATA%\Themis Tally`，与开发态 `themistally-desktop-shell` 分开）；Bun 1.4.2 有 `--no-compile-autoload-dotenv`、`--no-compile-autoload-bunfig`，不带 `--target` 编译 <1s，`BUN_BE_BUN=1` 会让编出的程序 `--version` 打印 1.4.2（外壳起它时要去掉），真实入口 `ts/packages/cli/src/main.ts` 编出 88,293,888 字节 / 158 模块（包变大是预期）。
- 基线检查：门禁与构建命令的基线结果由内核在执行之前跑过（基线检查记录），执行端不必再跑一遍整套门禁；本回合已在基线上核对的是上面这些行号、断言与路径。上一轮（attempt-001）的全量 R01 在基线上是 1239 个用例全过；上一轮的候选只多红 `tests/test_gate_t002_baseline.py::test_g4_gitignore_append_only_and_effective` 一条（`desktop/` 下的追加行多了第四行 `desktop/installer/build/`），两次 check 一致；上一轮候选上的 V04（`npm --prefix desktop/installer test`）是绿的（`# pass N`），本轮改了它自己之后必须再跑一次。

## Scope
- allowed_modified_files:
  - desktop/shell/main.js
  - desktop/shell/src/service.js
  - desktop/shell/src/shellapi.js
  - desktop/shell/package.json
  - desktop/shell/README.md
  - .gitignore
  - desktop/installer/package.json
  - desktop/installer/package-lock.json
  - desktop/installer/electron-builder.json
  - desktop/installer/scripts/build.js
  - desktop/installer/scripts/verify.js
  - desktop/installer/tests/config.test.js
  - desktop/installer/tests/packaging.test.js
  - desktop/installer/README.md
  - desktop/shell/src/paths.js
  - desktop/shell/tests/paths.test.js
  - desktop/shell/tests/packagedservice.test.js
- allowed_new_files:
  - desktop/installer/.gitignore
  - desktop/installer/package.json
  - desktop/installer/package-lock.json
  - desktop/installer/electron-builder.json
  - desktop/installer/scripts/build.js
  - desktop/installer/scripts/verify.js
  - desktop/installer/tests/config.test.js
  - desktop/installer/tests/packaging.test.js
  - desktop/installer/README.md
  - desktop/shell/src/paths.js
  - desktop/shell/tests/paths.test.js
  - desktop/shell/tests/packagedservice.test.js
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t068_*.py
  - desktop/web/**
  - ts/**
  - desktop/shell/package-lock.json
  - desktop/shell/preload.js
  - desktop/shell/shell-preload.js
  - desktop/shell/assets/**
  - docs/**
  - scripts/**
- dependency_changes: allowed（只在 `desktop/installer/` 新增构建期依赖：electron-builder 26.18.0、@electron/fuses 1.8.0、@electron/asar 3.4.1，并提交 `desktop/installer/package-lock.json`；`desktop/shell/`、`desktop/web/`、`ts/` 的依赖与锁文件一律不动）

（关于两个集合里重复出现的路径：`desktop/installer/**` 与 `desktop/shell/src/paths.js`、`desktop/shell/tests/paths.test.js`、`desktop/shell/tests/packagedservice.test.js` 是上一轮新增的文件，在本轮的返工基线里已经存在（执行端若按第 1–16 步的规格改它们就是修改 M），所以它们同时出现在两个集合里；`.gitignore` 唯一允许的改动见第 17a 步与 D14：删掉上一轮追加的那两行，交付态内容与基线逐字相同。本轮另外只允许改 `desktop/installer/tests/packaging.test.js` 与 `desktop/installer/README.md` 里的各一处旧落点引用（见第 17c 步），这两个文件已在允许集合里，不许改它们的其它内容。）

## Behavior contract
- 正常输入：
  - 开发态：`npm --prefix desktop/shell start` 与 `desktop/shell` 直接起（含 `--inspect`）行为逐字不变；`shellAssetsRoot` 在开发态的返回值与原式 `path.join(__dirname, "..", "web", "dist")` 逐字相同。
  - 打包态：`win-unpacked/Themis Tally.exe` 起得来；userData 是 `%APPDATA%\Themis Tally`（与开发态 `themistally-desktop-shell` 分开，单实例锁不共用）；前端产物从 `process.resourcesPath/web` 读（`resources/web`，不进 asar：服务是另一个进程，读不了 asar）；外壳自己的文件（main.js、preload.js、shell-preload.js、package.json、src/**、assets/**）在 `resources/app.asar` 内。
  - 片 B：打包态外壳起 `process.resourcesPath/service/themis-ui.exe`，参数是 `[exe, "--pyargs-b64", <base64>]`；pyargs 恰好 8 个键（`command:["ui"]`、`repo`、`desktop:true`、`assets`、`transcript`、`idle_timeout:null`、`python`、`kernel`），与 `pyargs-v1` 的 ui 一支一致。
- 边界输入：
  - 路径含空格（`Themis Tally`、`Themis Tally Setup 0.0.0.exe`）：一律不经 shell 拼字符串，spawn 用参数数组。
  - `python`、`kernel` 仍取用户选定的 Python 与 kit 的 `scripts/pi_dispatch.py`；kit 不必装好 ts/、PATH 上也不必有 Bun。
  - `BUN_BE_BUN=1` 在外壳起服务前必须被删掉（否则编出的程序表现成 bun CLI）。
- 错误与重试：
  - 构建前置缺失（`desktop/web/dist/index.html`、`desktop/shell/node_modules/electron/dist/electron.exe`、`ts/` 的 Bun）在构建脚本里查出来，以一行 `ERROR: …` 报出该跑的命令并以非 0 退出；构建脚本自己不下载 Electron、不装 Bun。
  - `verify` 任何一项不成立 → 打印 `FAIL: …` 并以非 0 退出；全过 → 打印 `OK: verify`。
  - 片 B 的服务程序不在（`resources/service/themis-ui.exe` 缺失）→ 外壳走既有的 spawn 失败路径，回 `start-failed`，不新增错误码。
- 并发、取消与状态变化：不适用——构建是单进程顺序任务；外壳的服务状态机（idle → starting → running → exited）语义不变。
- 兼容性：
  - `desktop/shell/package.json` 的 devDependencies 与 `desktop/shell/package-lock.json` 一个字节都不动（六份旧门禁钉着）。
  - `desktop/shell/tests/` 下新增的 `*.test.js` 必须进 `scripts.test`（`package.test.js` 点齐要求），`--test-reporter=tap` 仍在文件清单之前。
  - 新增的 `desktop/shell/src/paths.js` 是纯函数模块：不得 `require("electron")`，不得出现 fs 写函数、`fetch(`、`net.request`、`autoUpdater`、`crashReporter`、`persist:`、`shell: true`（t030 的 SRC_FORBIDDEN 与 electron 白名单）。
  - `createShellApi` 的返回形状（`getState` 等）不变；片 B 的 `serviceExe` 只作为可选入参，不进状态与事件负载。
  - 开发态的 `desktop/shell/node_modules/electron/dist/electron.exe` 五项 fuse 仍缺省（开发态 `--inspect` 还在）。
  - 根 `.gitignore` 的交付态内容与基线逐字相同（本片不在根 `.gitignore` 里加任何忽略规则，`desktop/` 开头的追加行仍然只有那三行）；构建产物目录由 `desktop/installer/.gitignore`（一行 `build/`）忽略。
  - 上一轮候选自带的 `desktop/installer/tests/packaging.test.js` 与 `desktop/installer/README.md` 各有一处引用旧落点；本轮只改这两处（落点变了，断言与说明要跟着改），不许改它们的其它用例与段落，不许把断言改软（不许只查存在、不许吞失败、不许 skip）。

## Steps

本轮沿用 attempt-001 的候选（`--carry attempt-001`）：工作目录的返工基线里已经有上一轮的全部产出（17 个文件），执行端**不要从头重做，也不要改写那些实现**。下面第 1–16 步是「交付内容长什么样」的规格与核对清单（上一轮已按它做完；本轮只核对，只有发现与规格不符时才按规格定点修补，且改动必须落回 Scope 的允许集合）。本轮实际要做的只有第 17 步，之后是第 18 步。

1. 新建 `desktop/installer/package.json`：`private: true`、`version: "0.0.0"`、`type: "commonjs"`；`devDependencies` 写死 `electron-builder: 26.18.0`、`@electron/fuses: 1.8.0`、`@electron/asar: 3.4.1`；`scripts`：`"test": "node --test --test-reporter=tap tests/config.test.js tests/packaging.test.js"`、`"build": "node scripts/build.js"`、`"verify": "node scripts/verify.js"`。在 `desktop/installer` 跑 `npm install --no-audit --no-fund` 生成 `desktop/installer/package-lock.json` 并提交它（允许联网）。
2. 新建 `desktop/installer/electron-builder.json`（内容逐字照抄，不许留可选项）：
   ```json
   {
     "appId": "com.themistally.desktop",
     "productName": "Themis Tally",
     "extraMetadata": { "productName": "Themis Tally" },
     "asar": true,
     "npmRebuild": false,
     "publish": null,
     "electronVersion": "44.9.0",
     "electronDist": "../shell/node_modules/electron/dist",
     "directories": { "app": "build/app", "output": "dist" },
     "files": ["**/*", "!node_modules/**/*", "!tests/**", "!README.md", "!package-lock.json"],
     "extraResources": [{ "from": "../web/dist", "to": "web" }],
     "win": {
       "target": [{ "target": "nsis", "arch": ["x64"] }],
       "icon": "../shell/assets/icon-256.png"
     },
     "electronFuses": {
       "runAsNode": false,
       "enableNodeOptionsEnvironmentVariable": false,
       "enableNodeCliInspectArguments": false,
       "onlyLoadAppFromAsar": true,
       "enableEmbeddedAsarIntegrityValidation": true
     }
   }
   ```
   `directories.app` 指向项目内的 `build/app` 暂存目录（不用 `../shell`：构建脚本先拷进去，见第 3 步；这是本片的定稿做法，不是可选项）。`electronFuses` 只设这五项，其余 fuse 保持 Electron 缺省。若 electron-builder 26.18.0 的 `scheme.json` 里 `enableEmbeddedAsarIntegrityValidation` 的类型不是 boolean（站主实测过该键受支持，但形态以该文件的类型为准），按 `node_modules/app-builder-lib/scheme.json` 里该键的类型写（对象形态时把算法固定为 SHA256），并在执行报告里写实际写法。
3. 新建 `desktop/installer/scripts/build.js`（Node 脚本，cwd 必须是 `desktop/installer`，全部路径用 `path` 拼，不经 shell）：
   a. 前置检查，缺一个就打印一行 `ERROR: …`（写清该跑的命令）并以退出码 1 结束：`../web/dist/index.html` 不在 → `ERROR: 找不到前端产物：先跑 npm --prefix ../web run build`；`../shell/node_modules/electron/dist/electron.exe` 不在 → `ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci`。
   b. 清空并重建 `build/app/`（用 `node:fs` 的 `rmSync`/`mkdirSync`/`cpSync`），从 `../shell` 拷进：`main.js`、`preload.js`、`shell-preload.js`、`package.json`、`src/**`、`assets/**`。除此之外不拷任何东西（不拷 `tests/`、`README.md`、`package-lock.json`、`node_modules`）。
   c. 调 electron-builder：从 `node_modules/electron-builder/package.json` 的 `bin` 字段取 `electron-builder` 的路径，用 `process.execPath` 跑它（不经 shell），参数 `["--win", "nsis", "--x64", "--publish", "never", "--config", "<desktop/installer/electron-builder.json 的绝对路径>"]`，cwd 为 `desktop/installer`，退出码非 0 就原样以该退出码结束。
   d. 产物检查：`dist/Themis Tally Setup 0.0.0.exe` 与 `dist/win-unpacked/Themis Tally.exe` 都在且非空；打印 `OK: <产物路径>` 两行（检查 V05 靠它匹配）。任何一个不在 → `ERROR: 产物缺失：…` 并以非 0 结束。
4. 新建 `desktop/shell/src/paths.js`（纯函数，不 require electron）：
   - `shellAssetsRoot({ isPackaged, resourcesPath, dirname })`：`isPackaged` 为真返回 `path.join(resourcesPath, "web")`，否则返回 `path.join(dirname, "..", "web", "dist")`（开发态这一支的返回值必须与原式逐字相同）。
   - `serviceProgramPath({ isPackaged, resourcesPath })`：`isPackaged` 为真返回 `path.join(resourcesPath, "service", "themis-ui.exe")`，否则返回 `""`。
   - `module.exports = { shellAssetsRoot, serviceProgramPath }`。
5. 改 `desktop/shell/main.js`：顶部加 `const { shellAssetsRoot } = require("./src/paths.js");`；把 `main.js:79` 改成
   `const root = shellAssetsRoot({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath, dirname: __dirname });`
   变量名 `root` 与它在 `second-instance` 之后的位置照旧（t067 S04），`main.js:80-83` 的 `ERROR:` 文案与 `app.exit(1)` 一字不动；`assets: root`（`main.js:437`）照旧。
6. 新建 `desktop/shell/tests/paths.test.js`（node:test）：断言开发态 `shellAssetsRoot` 的返回值与 `path.join(__dirname, "..", "web", "dist")` 逐字相同；断言打包态返回 `path.join(resourcesPath, "web")`；断言 `serviceProgramPath` 两种状态。文件里不得出现 t030 的禁词，也不得 `require("electron")`。把 `tests/paths.test.js` 点名进 `desktop/shell/package.json` 的 `scripts.test`（`--test-reporter=tap` 仍在文件清单之前）。
7. 新建 `desktop/installer/scripts/verify.js`（Node 脚本，cwd 为 `desktop/installer`；每项检查失败打印 `FAIL: …` 并以非 0 结束，全过打印 `OK: verify`）。检查清单：
   - `dist/win-unpacked/Themis Tally.exe`、`dist/win-unpacked/resources/app.asar`、`dist/Themis Tally Setup 0.0.0.exe` 都在且非空。
   - 用 `@electron/asar` 的 `listPackage`（或 `extractFile`）列出 `resources/app.asar` 的内容：必须含 `main.js`、`preload.js`、`shell-preload.js`、`package.json`、`src/` 下的文件、`assets/icon-16.png`、`assets/icon-32.png`、`assets/icon-256.png`；**除这些外壳自己的文件以外不得有任何 `node_modules` 条目**；不得有 `tests/`、`README.md`、`package-lock.json`。
   - 用 `@electron/asar` 读出 asar 内 `package.json`：断言 `name` 是 `themistally-desktop-shell`、`productName` 是 `Themis Tally`（这就是打包态 userData 的来源）。
   - `dist/win-unpacked/resources/web/index.html` 在；`resources/web` 下恰好两个 `.woff2` 且 `licenses/OFL.txt` 在；`resources/web` 与 `desktop/web/dist` 的文件清单与每个文件的字节完全相同。
   - `dist/win-unpacked/resources` 下没有 `app-update.yml`。
   - 五个 fuse：用 `@electron/fuses` 的 bin（`node_modules/.bin/electron-fuses`，Windows 下是 `electron-fuses.cmd`；不经 shell，用 `process.execPath` 跑它的真实入口）执行 `read --app "<…>/win-unpacked/Themis Tally.exe"`，逐项断言状态：`runAsNode` 关、`enableNodeOptionsEnvironmentVariable` 关、`enableNodeCliInspectArguments` 关、`onlyLoadAppFromAsar` 开、`enableEmbeddedAsarIntegrityValidation` 开。再对 `../shell/node_modules/electron/dist/electron.exe` 读一次，逐项断言五项仍是 Electron 缺省（前三个开、后两个关）。断言必须逐项判状态，不得只看命令退出码；该 CLI 输出的字面措辞以实测为准，把实际措辞写进执行报告。
   - （片 B 的三项在第 15 步补上。）
8. 新建 `desktop/installer/tests/config.test.js` 与 `desktop/installer/tests/packaging.test.js`（node:test，纯配置检查，不构建、不联网）：核对 `electron-builder.json` 的 `appId`、`productName`、`extraMetadata.productName`、`asar`、`npmRebuild`、`publish`、`electronVersion`、`electronDist`、`directories.app`/`output`、`files` 的排除项、`extraResources` 的 web 条目、`win.target`/`win.icon`、以及 `electronFuses` 的五项取值；核对 `desktop/installer/package.json` 的三个 devDependencies 版本写死；核对 `package-lock.json` 里这三者版本一致；核对 `desktop/shell/package.json` 的 devDependencies 仍是 `{"electron": "44.9.0"}`。`npm --prefix desktop/installer test` 必须输出 `# pass N`（`--test-reporter=tap` 已在 scripts 里，不许改成 spec 报告）。
9. （片 B）构建脚本加编译一步：在 `build/app` 拷贝之后、调 electron-builder 之前，用 `process.execPath` 不经 shell 地跑 bun（`bun` 的可执行文件；Windows 上按 `bun.exe` 找），参数 `["build", "--compile", "<仓库根>/ts/packages/cli/src/main.ts", "--outfile", "<desktop/installer>/build/service/themis-ui.exe", "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig"]`，cwd 为仓库根。bun 不存在 → 打印 `ERROR: 找不到 bun：片 B 需要 Bun 1.4.2` 并以非 0 结束。编译非 0 → 原样以该退出码结束。编译出的 `build/service/themis-ui.exe` 必须在（约 88,293,888 字节，允许 ±10%；大小是预期变化，不是缺陷）。把这次编译用的完整 argv 写进 `build/service/build-meta.json`（供第 15 步断言两个 `--no-compile-autoload-*` 开关在）。
10. （片 B）`electron-builder.json` 的 `extraResources` 加第二条：`{ "from": "build/service/themis-ui.exe", "to": "service/themis-ui.exe" }`。
11. （片 B）`desktop/shell/src/service.js` 加两个纯函数（不 require electron、不写 fs）：
    - `packagedServiceCommand({ exe, python, kernel, repo, assets, transcripts })` → `[exe, "--pyargs-b64", Buffer.from(JSON.stringify({ command: ["ui"], repo, desktop: true, assets, transcript: transcripts || [], idle_timeout: null, python, kernel }), "utf8").toString("base64")]`。键名与顺序照上面这一份（`command` 必须是 `["ui"]`）。
    - `serviceEnv(env)` → 照 `scripts/pi_dispatch.py:9222-9240` 的 `handoff_env`：`BUN_OPTIONS`、`NODE_OPTIONS`、`NODE_PATH`、`BUN_INSPECT`、`BUN_INSPECT_CONNECT_TO`、`BUN_INSPECT_NOTIFY` 六个变量按大写比较（照 Python 的 `name.upper()`）换名成 `THEMIS_PARENT_` 前缀，并把换过的原名用逗号连成 `THEMIS_PARENT_NAMES`；Windows 下另设 `NoDefaultCurrentDirectoryInExePath=1`；最后删掉 `BUN_BE_BUN`。
    - `module.exports` 里加上这两个（既有的 `serviceCommand` 等导出不动）。
12. （片 B）`desktop/shell/src/shellapi.js`：`createShellApi` 的 `opts` 接受可选的 `serviceExe`（字符串，空串或未给视作没有）；`startService` 里：`serviceExe` 非空时用 `packagedServiceCommand({ exe: serviceExe, python: python.path, kernel: path.join(kitDir, "scripts", "pi_dispatch.py"), repo: entry.path, assets, transcripts: source.transcriptDirs.map((item) => item.path) })` 并以 `serviceEnv(process.env)` 作为 env；否则走原来的 `serviceCommand(...)` 与 `service.start({ repo: entry.id, command, env: process.env })`（逐字不变）。探测顺序、`unknown-repo / busy / no-service / python-missing / kit-missing` 的返回理由、`getState` 的形状都不变；`serviceExe` 不进状态、不进事件负载。
13. （片 B）`desktop/shell/main.js`：把 `serviceExe` 注入 `createShellApi`（`main.js:429` 那一处）——`app.isPackaged` 为真时是 `serviceProgramPath({ isPackaged: app.isPackaged, resourcesPath: process.resourcesPath })`（即 `process.resourcesPath/service/themis-ui.exe`），否则是空串（开发态一个字节都不变）。
14. （片 B）新建 `desktop/shell/tests/packagedservice.test.js`（node:test）：把 `packagedServiceCommand` 的 base64 解回 JSON 逐键比对（`command` 是 `["ui"]`、`desktop` 是 `true`、`idle_timeout` 是 `null`、`assets` 是打包态的 web 根、`kernel` 是 `<kit>/scripts/pi_dispatch.py`）；断言 `serviceEnv` 的六个变量换名与 `THEMIS_PARENT_NAMES` 的内容；断言 `BUN_BE_BUN` 被删；断言 `serviceExe` 未注入时 `shellapi` 拼出的命令与原来逐字相同（照 `tests/service.test.js` 现有的写法比对 `serviceCommand` 的输出）；断言注入了 `serviceExe` 但文件不在时走既有的 `start-failed` 路径（不新增错误码）。同样把 `tests/packagedservice.test.js` 点名进 `desktop/shell/package.json` 的 `scripts.test`。
15. （片 B）`desktop/installer/scripts/verify.js` 补三项：
    - `dist/win-unpacked/resources/service/themis-ui.exe` 在且非空；`build/service/build-meta.json` 里的编译 argv 含 `--no-compile-autoload-dotenv` 与 `--no-compile-autoload-bunfig`。
    - 用它跑一次 `--pyargs-b64 <desktop:false 的 ui 参数>`（`idle_timeout` 给 null、`assets` 给一个存在的目录），断言退出码是 2 且 stderr 含「管理台只由桌面应用启动」。
    - 在一个临时目录里放 `.env`（含 `THEMIS_MARK=1`）、`bunfig.toml`（`[run]` 段 `preload` 指向同目录的 `preload.ts`，该文件被加载时写一个标记文件）与 `preload.ts`，以该目录为 cwd 再跑一次同样的命令，断言标记文件不出现、退出码仍是 2、stderr 仍含「管理台只由桌面应用启动」。
    - 再断言：带 `BUN_BE_BUN=1` 跑 `--version` 时输出含 `1.4.2`（bun CLI 形态），不带该变量时输出不含 `1.4.2`（这是外壳起它时必须删掉该变量的理由）。
16. 写说明：`desktop/installer/README.md`（新建）写前置条件（`npm --prefix ../web ci && npm --prefix ../web run build`、`npm --prefix ../shell ci`）、命令（ci / test / build / verify）、产物位置（`dist/Themis Tally Setup 0.0.0.exe`、`dist/win-unpacked/Themis Tally.exe`、`dist/win-unpacked/resources/{app.asar,web,service}`）、读 fuse 的命令（`electron-fuses read --app "…/Themis Tally.exe"`）、以及站主冒烟条目：① 用 `win-unpacked/Themis Tally.exe` 走首次启动页 → 选仓库、Python、kit → 启动 → 主窗口打开 → 改外观、切仓库正常 → 关窗口后以 0 退出；② 片 B 之后：kit 指向只装了 kit、没有 `ts/` 的仓库也能起服务，结束 `themis-ui.exe` 进程后回到服务状态页；③ 只核安装包的产出与内容，不真装。`desktop/shell/README.md` 只在文末追加一节「打包后的路径」，写开发态与打包态的资源位置对照与片 B 的服务程序位置，既有段落一字不动。
17. 本轮唯一的改动是三组（涉及四个文件；上一轮那 17 个文件里只有 3 个被本轮碰过，其余 14 个一字不动）：
    a. 根 `.gitignore`：删掉上一轮在末尾追加的 `desktop/installer/build/` 一行，以及紧挨着它、上一轮为本片新增而基线里没有的注释行（原文：`# 桌面端打包（T068）：构建暂存目录不提交（dist/ 已由上面的 desktop/**/dist/ 覆盖）`），使根 `.gitignore` 与 T067 基线提交 `3c65ca27f67c682fb466ba8c5166d313cacc9421` 里的 `.gitignore` 逐字相同。核对方式（必做，写进执行报告）：`git diff 3c65ca27f67c682fb466ba8c5166d313cacc9421 -- .gitignore` 的输出为空（两行都要删：只删规则行、留下注释行不算数）。`.gitignore` 在本轮的允许集合里只用于这一处改动；除此之外不许碰它（不许再追加任何行、不许重排既有行）。
    b. 新建 `desktop/installer/.gitignore`，内容恰好一行 `build/`（文件末尾一个换行；不加注释行、不加其它行）。相对这个目录，它等价于忽略 `desktop/installer/build/`，那是构建脚本的暂存目录 `build/app` 与片 B 的编译产物 `build/service/`。不写 `node_modules/`（根 `.gitignore` 的 `desktop/**/node_modules/` 已经管住），也不写 `dist/`（根 `.gitignore` 的 `desktop/**/dist/` 已经管住 electron-builder 的输出目录 `desktop/installer/dist/`）。
    c. 同步上一轮候选自带的两处旧落点引用（这两个文件已在允许集合里；只许改下面写到的内容，其余一个字都不动）：
       c1. `desktop/installer/tests/packaging.test.js`：把那一条 `.gitignore` 用例（标题含「暂存目录不提交，原有的两条 desktop 忽略还在」）改成新落点口径——仍读仓库根的 `.gitignore`（用该文件已有的 `REPO_ROOT` 常量），断言它包含 `desktop/**/node_modules/` 与 `desktop/**/dist/` 两行、**不包含** `desktop/installer/build/`；再读 `desktop/installer/.gitignore`（路径用该文件已有的 `INSTALLER` 常量拼，不经 shell），断言它的非空行（去掉空行、逐行 trim 后）恰好是 `["build/"]`。用例标题改成能体现新落点的说法（例如「暂存目录由 installer 自己的 .gitignore 忽略，根 .gitignore 不含它、原有两条 desktop 忽略还在」）。该文件里其它用例、断言、变量与写法一律不动；不许把这条用例改成软断言（不许只查存在不查内容、不许吞掉失败、不许 skip、不许改 `scripts.test` 的文件清单）。
       c2. `desktop/installer/README.md`：把「`build/` 与 `dist/` 都是本机产物，不提交（`.gitignore` 里 `desktop/installer/build/`，`dist/` 由既有的 `desktop/**/dist/` 覆盖）」那一句改成指向新落点，措辞用：`build/` 与 `dist/` 都是本机产物，不提交（原来在 `.gitignore` 里 `desktop/installer/build/`，现在由 `desktop/installer/.gitignore` 忽略 `build/`；`dist/` 由既有的 `desktop/**/dist/` 覆盖）。README 里其它段落与行一字不动；**不要删掉 `desktop/installer/build/` 这个字样**（它仍是被忽略的目录名），只改「规则写在哪里」。
    改完后，候选相对返工基线只多这三组改动：根 `.gitignore` 少了那两行、新增 `desktop/installer/.gitignore`、`desktop/installer/tests/packaging.test.js` 改了那一条用例、`desktop/installer/README.md` 改了那一句话；上一轮那 17 个文件里的其它 14 个交付内容一个字都不动。
18. 运行 Validation commands 里与本轮改动相关的检查：V04（必跑——本轮改的就是 `desktop/installer/tests/packaging.test.js` 自己，必须看到它绿）、R02（必跑，本轮改动直接影响的锁定门禁）、R01（必跑，上一轮就是它红的）；G01 与 V01–V03、V05–V07 与本轮改动无关（上一轮都过了，内核会在固定候选上重跑合同的全部检查），可以不重跑，但执行报告里要写明上一轮的结果与本轮没重跑的理由。写执行报告：逐项说明 D01…D14。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
- S02：`npm run build` · cwd：desktop/web · 超时：900s
- S03：`npm ci --no-audit --no-fund` · cwd：desktop/shell · 超时：1800s

（门禁机的 fresh 检查树里没有 node_modules：S01–S03 负责把前端产物与 Electron 运行时备好；`desktop/installer` 的依赖由检查 V03 自己 `npm ci` 装。）

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t068_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t067_baseline.py -q` · cwd：仓库根 · 超时：3840s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R02（必要，基线应通过）：`python -m pytest tests/test_gate_t002_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`npm --prefix desktop/web ci` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`added \d+ packages`
- V02（必要）：`npm --prefix desktop/web run build` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- V03（必要）：`npm --prefix desktop/installer ci` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`added \d+ packages`
- V04（必要）：`npm --prefix desktop/installer test` · cwd：仓库根 · 超时：300s · 期望退出码：0 · 输出须匹配：`# pass [1-9]\d*`
- V05（必要）：`npm --prefix desktop/installer run build` · cwd：仓库根 · 超时：2400s · 期望退出码：0 · 输出须匹配：`OK: .*Themis Tally Setup 0\.0\.0\.exe`
- V06（必要）：`npm --prefix desktop/installer run verify` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`OK: verify`
- V07（必要）：`npm --prefix desktop/shell test` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`# pass [1-9]\d*`

（V01–V07 依次跑；V02 产出的 `desktop/web/dist` 是 V05 的输入，V03 装出的依赖是 V04–V06 的输入，所以顺序不能换。本轮必跑 V04、R02、R01。）

## Definition of done
- D01：门禁机上一条构建命令出 NSIS 安装包与 win-unpacked 目录：`dist/Themis Tally Setup 0.0.0.exe` 与 `dist/win-unpacked/Themis Tally.exe` 存在且非空；证据：V05；目的：站主要的是能装能跑的应用，不是"配置看起来对"。
- D02：产物里带前端资源、两个字体、图标与窗口用的 assets：`resources/web` 与 `desktop/web/dist` 逐字节相同、恰好两个 `.woff2` 且 `licenses/OFL.txt` 在；asar 里有 `assets/icon-16.png`、`assets/icon-32.png`、`assets/icon-256.png`；证据：V06；目的：字体与图标是站主 2026-10-19、2026-11-20 两次拍板要的，不许打成"前端资源在包里但字体丢了"。
- D03：Fuses 与设计一致：打包后的 exe 上 `runAsNode`、`enableNodeOptionsEnvironmentVariable`、`enableNodeCliInspectArguments` 关，`onlyLoadAppFromAsar`、`enableEmbeddedAsarIntegrityValidation` 开；同时开发态 `desktop/shell/node_modules/electron/dist/electron.exe` 的五项仍是 Electron 缺省；证据：V06；目的：开发态的 `--inspect` 还在，是站主开发时的依赖。
- D04：app.asar 里除外壳自己的文件（main.js、preload.js、shell-preload.js、package.json、src/**、assets/**）外没有别的 node_modules；证据：V06；目的：站主的试验目录曾把上层工作区的 693 条依赖打进 asar，包会无谓地变大。
- D05：打包态与开发态的 userData 分开：asar 内 package.json 的 `productName` 是 `Themis Tally`（userData 取 `%APPDATA%\Themis Tally`），`name` 仍是 `themistally-desktop-shell`（开发态 `%APPDATA%\themistally-desktop-shell`）；`resources` 下没有 `app-update.yml`；证据：V06；目的：新装的应用从首次启动页起，单实例锁不与开发态共用。
- D06：开发态零变化：`shellAssetsRoot` 在开发态的返回值与原式 `path.join(__dirname, "..", "web", "dist")` 逐字相同，`desktop/shell` 的既有测试全绿；证据：V07、V04；目的：站主的开发态冒烟靠 `desktop/shell` 直接起，不能被打包改动带坏。
- D07（片 B）：安装包自带 `resources/service/themis-ui.exe`，打包态外壳直接起它，参数是 `[exe, "--pyargs-b64", <base64>]`，pyargs 恰好 8 个键且与 `pyargs-v1` 的 ui 一支一致；开发态起服务的命令逐字不变；证据：V06、V07；目的：装好的应用不再依赖用户机器上有 Bun 与装好的 ts/。
- D08（片 B）：编出的服务程序不带 `.env`/`bunfig.toml` 的自动读取（编译 argv 含两个 `--no-compile-autoload-*` 开关，运行时临时目录里的标记文件不出现），且 `BUN_BE_BUN` 被外壳删掉；证据：V06；目的：BUN_BE_BUN=1 会让编出的程序变成 bun CLI，起服务就废了。
- D09：T068 的门禁基准测试通过；证据：G01；目的：门禁基准是本片验收的自动化口径。
- D10：既有门禁全部照旧通过（六份旧门禁钉的 `desktop/shell` devDependencies 与锁文件、本片改过的外壳测试、锁定 `tests/test_gate_t002_baseline.py` 的 `.gitignore` 用例）；证据：R01、R02；目的：不许为迁就实现放宽或删改任何既有断言。
- D11：所有修改都在允许集合内；证据：scope。
- D12：没有删除、跳过或弱化既有测试；证据：review；目的：本轮对 `desktop/installer/tests/packaging.test.js` 的改动只是把那条 `.gitignore` 用例的断言换成新落点口径，断言没有变松（根 `.gitignore` 明确断言「不含 `desktop/installer/build/`」，`desktop/installer/.gitignore` 明确断言「非空行恰为 `["build/"]`」）；六份旧门禁与 `tests/test_gate_t002_baseline.py` 一字未改。
- D13：说明写全——`desktop/installer/README.md` 有前置条件、命令、产物位置、读 fuse 的命令与站主冒烟条目，且那句忽略规则的说明已指向新落点；`desktop/shell/README.md` 追加了「打包后的路径」一节且既有段落一字不动；证据：review。
- D14：根 `.gitignore` 的交付态内容与 T067 基线提交 `3c65ca27f67c682fb466ba8c5166d313cacc9421` 里的 `.gitignore` 逐字相同（`desktop/` 开头的追加行仍然只有 `desktop/**/node_modules/`、`desktop/**/dist/`、`desktop/web/gate-probe/` 三行），构建产物目录改由 `desktop/installer/.gitignore` 忽略（该文件内容只有一行 `build/`），`desktop/installer/tests/packaging.test.js` 与 `desktop/installer/README.md` 里引用旧落点的两处已同步；证据：R02、V04、scope；目的：锁定的 T002 门禁要求 `desktop/` 下追加的非注释行恰为那三行，追加第四行会让老门禁红；nested `.gitignore` 是 git 的常规写法，不动那条锁定的门禁。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `desktop/shell/src/paths.js` 之外的模块里已经有人改过 `serviceCommand`/`startService` 的形状）。
- 必须修改允许范围之外的文件才能继续（尤其需要动 `desktop/shell/package.json` 的依赖、`desktop/web/**`、`ts/**`、根 `.gitignore`（第 17a 步那一次改动之外）、`desktop/installer/tests/config.test.js`、上一轮候选的其它 14 个文件，或任何 `tests/test_gate_t068_*.py`）。
- V04 红在 `desktop/installer/tests/packaging.test.js` 那条 `.gitignore` 用例上，或 G01 红在 S13（README 记号）上：说明本轮对这两处的改写与门禁口径冲突 → 停下并在执行报告里写明冲突原文，不许改 `tests/test_gate_t068_*.py`、不许弱化或跳过断言、不许把忽略规则写回根 `.gitignore`。
- 需要新增或升级依赖（除 `desktop/installer/` 里写死的三个之外）、远程写入、访问凭据或提升权限。
- 前置缺失：`desktop/web/dist/index.html`、`desktop/shell/node_modules/electron/dist/electron.exe`、bun（片 B）任一不在 → 以 `ERROR: …` 一行报出该跑的命令并停下，不自己下载 Electron、不自己装 Bun。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 4（按 task-id 汇总，包括返工版本与本任务的后续版本；已用掉 1 次 attempt、2056 秒，本版还剩 3 次）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 9600
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：核对候选与基线约 10 分钟；本轮三组改动约 10 分钟；V04 约 1 分钟、R02 约 1 分钟、R01 约 20 分钟；核对与执行报告约 10 分钟；总计不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D14（写明本轮只做了第 17 步的三组改动、上一轮 17 个文件里其余 14 个的交付内容未动），列出 V04、R02、R01 的自检命令与结果、上一轮 G01 与 V01–V03/V05–V07 的结果与本轮没重跑的理由、根 `.gitignore` 的 `git diff 3c65ca27f67c682fb466ba8c5166d313cacc9421 -- .gitignore` 输出为空的核对结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不改六份旧门禁（t025/t026/t028/t030/t033/t035）钉的 `desktop/shell` devDependencies 与锁文件；不改 `tests/test_gate_t002_baseline.py`；不改 `tests/test_gate_t068_*.py`。
- 不在根 `.gitignore` 里追加任何行（只许按第 17a 步删掉上一轮追加的那两行）。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261120T053122095278Z-owner-b8d43c：

> 摘要: 身份项定了：productName 用“Themis Tally”（带空格，与界面一致），其余照规划的默认值
> 提交: 无
> 验证: 读了规划报告 §2.3；对照界面与设计文档里的产品名
> 偏离: 无
> 需协调人决定: 无
>
> 站主决定（合同照写）：
> 1. productName：Themis Tally（带空格）。
>    - 窗口标题从 T049 起就是“Themis Tally”，标题栏、外壳页、设计文档都这样写，安装包、开始菜单快捷方式、exe 名与它一致。
>    - 打包态的 userData 目录随之是 %APPDATA%\Themis Tally。开发态是 themistally-desktop-shell，开发态的 settings.json 不带过去，这是预期的：新装的应用从首次启动页起。
>    - 校验脚本与站主冒烟按 win-unpacked/Themis Tally.exe 找可执行文件，路径带空格，调用时不经 shell 拼字符串。
> 2. appId：com.themistally.desktop（照规划）。
> 3. 版本：先保持 0.0.0。第一次正式发布时再定版本号，届时另出任务。
> 4. NSIS：用缺省（每用户、一键安装，不要管理员权限）。
> 5. publish：null，命令加 --publish never（照设计文档：自动更新缺省关闭）。
>
> 规划依赖的 16 条仓库外事实，站主在本机真装 electron-builder 26.18.0 打一次最小应用逐条核，核完另回内核那封信（--facts-checked）。

站主来信 20261120T053614361917Z-owner-fb697d：

> 摘要: 16 条实测完：14 条成立，第 12 条不成立（附修法），另有一处要防；放行合同端
> 提交: 无
> 验证: 站主 11-20 在仓库外真装 electron-builder 26.18.0，用规划的配置打 Electron 44.9.0 最小应用，跑包、读 fuse 与图标；Bun 1.4.2 编了真实入口
> 偏离: 第 12 条与规划的推断相反
> 需协调人决定: 无
>
> 逐条（编号照规划的 external_facts）：
> 1–4 成立。没装 app-builder-bin；scheme.json 有 electronFuses；读回用 `electron-fuses read --app <exe>`。
> 5 成立：NSIS 安装包与 win-unpacked 都出来了，36 秒。
> 6 成立：首次构建下载 nsis-3.0.4.1、nsis-resources-3.4.1、7zip、icons，缓存在 %LOCALAPPDATA%\electron-builder\Cache。本机能下，现已缓存。
> 7 成立，不下载 Electron。但主仓库的 desktop/shell/node_modules/electron/dist 不存在：setup 要先在 desktop/shell `npm ci`，本机 Electron 缓存里有 v44.9.0 的 zip；desktop/installer 也要 `npm ci`。
> 8 成立：生成 .ico，exe 带 16–256 七种尺寸，与原版 electron.exe 的图标不同。
> 9 成立：五个 fuse 打开时，打包的应用照常启动、以 0 退出。
> 10 成立：打包 exe 的五项照设计；electronDist 里原版 electron.exe 一项没变。
> 11 成立：没有 app-update.yml。
> 12 不成立：userData 取包里 package.json 的 name，不取构建配置的 productName。实测是 %APPDATA%\<name>：照规划会与开发态共用 themistally-desktop-shell，单实例锁也共用。
> 13–15 成立：有 --no-compile-autoload-dotenv、--no-compile-autoload-bunfig；不带 --target 编译不到 1 秒；BUN_BE_BUN=1 时编出的程序 --version 打印 1.4.2，外壳起它时要去掉（BUN_OPTIONS 没测）。
> 16 更新：真实入口 ts/packages/cli/src/main.ts 编出 88,293,888 字节（158 个模块）。
>
> 站主决定：
> A. 构建配置加 `extraMetadata: { productName: "Themis Tally" }`，已实测：userData 变成 %APPDATA%\Themis Tally，与开发态分开。
> B. 校验脚本要列 app.asar 的内容，断言除了外壳自己的文件没有别的 node_modules。站主的试验目录在另一个 npm 工作区底下，打出来的 asar 收进了上层目录的依赖（693 条）。

站主来信 20261122T152743002027Z-owner-b15f01：

> 摘要: 选 A。站主要求 T068-2-contract 返工：根 .gitignore 不动，改在 desktop/installer/.gitignore 写 build/，带上 attempt-001 的候选
> 提交: 无
> 验证: 站主读了 T002 门禁 tests/test_gate_t002_baseline.py:723-736（test_g4_gitignore_append_only_and_effective，10-22 站主收窄成“desktop/ 下追加的非注释行恰为那几行”）与合同 v1 第 35 行事实节；协调人信里的 R01 结论（基线 1239 过，候选只多红这一条，两次 check 一致）与报错原文相符
> 偏离: 无
> 需协调人决定: 无
>
> 站主要求 T068-2-contract 返工，出合同 v2，只改这一处，其余照 v1：
>
> 1. 根 `.gitignore` 不追加任何行，从 allowed_modified_files 里去掉 `.gitignore`；事实节第 35 行改成“构建产物目录由 `desktop/installer/.gitignore` 忽略”。
> 2. allowed_new_files 加 `desktop/installer/.gitignore`，内容只有一行 `build/`（相对这个目录，等价于原来的 `desktop/installer/build/`）。node_modules 已由根 `.gitignore` 的 `desktop/**/node_modules/` 管住，不用重复写。
> 3. 合同的 Validation 加一条只跑 `tests/test_gate_t002_baseline.py` 的检查（或至少 `-k test_g4_gitignore`），让执行端交付前自己能看到这条老门禁；R01 照旧。
> 4. 带上 attempt-001 的候选（--carry attempt-001）：执行端只需删掉根 `.gitignore` 里追加的那一行、新建 `desktop/installer/.gitignore`，其余改动不动。
>
> T002 那条门禁一字不改：nested .gitignore 是 git 的常规写法，不用为一行忽略规则去动锁定的老门禁、重锁、重跑 R01。

## Rework（返工第 1 轮，内核追加）

- 基线 `3968f2978dfaeca0376cc5bb5b73d99c0ea0bbd3` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- R01：退出码 1 ≠ 期望 0

            base_lines = _norm(base.stdout.decode("utf-8")).splitlines()
            cand_lines = _read(REPO_ROOT / ".gitignore").splitlines()
            assert cand_lines[:len(base_lines)] == base_lines, "根 .gitignore 的原有行被改动或重排；只允许在末尾追加"
            added = [ln.strip() for ln in cand_lines[len(base_lines):] if ln.strip() and not ln.strip().startswith("#")]
            for line in NEW_IGNORE_LINES:
                assert line in added, f".gitignore 末尾缺追加行：{line}"
            # 站主收窄（2026-10-22）：原来要求追加的非注释行“恰为那三行”，T002 之后 TS 迁移第 0 步给 ts/ 追加了两行，
            # 这条门禁在分支末端上就红了。T002 的本意是 desktop/ 下只追加这三行：只核 desktop/ 开头的
            desktop = [ln for ln in added if ln.startswith("desktop/")]
    >       assert sorted(desktop) == sorted(NEW_IGNORE_LINES), f"desktop/ 下追加的非注释行应恰为那三行，实际：{desktop}"
    E       AssertionError: desktop/ 下追加的非注释行应恰为那三行，实际：['desktop/**/node_modules/', 'desktop/**/dist/', 'desktop/web/gate-probe/', 'desktop/installer/build/']
    E       assert ['desktop/**/.../gate-probe/'] == ['desktop/**/.../gate-probe/']
    E         
    E         At index 2 diff: 'desktop/installer/build/' != 'desktop/web/gate-probe/'
    E         Left contains one more item: 'desktop/web/gate-probe/'
    E         
    E         Full diff:
    E           [
    E               'desktop/**/dist/',
    E               'desktop/**/node_modules/',
    E         +     'desktop/installer/build/',
    E               'desktop/web/gate-probe/',
    E           ]
    
    tests\test_gate_t002_baseline.py:736: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t002_baseline.py::test_g4_gitignore_append_only_and_effective - AssertionError: desktop/ 下追加的非注释行应恰为那三行，实际：['desktop/**/node_modules/', 'desktop/**/dist/', 'desktop/web/gate-probe/', 'desktop/installer/build/']
    assert ['desktop/**/.../gate-probe/'] == ['desktop/**/.../gate-probe/']
      
      At index 2 diff: 'desktop/installer/build/' != 'desktop/web/gate-probe/'
      Left contains one more item: 'desktop/web/gate-probe/'
      
      Full diff:
        [
            'desktop/**/dist/',
            'desktop/**/node_modules/',
      +     'desktop/installer/build/',
            'desktop/web/gate-probe/',
        ]
    1 failed, 1238 passed in 1299.65s (0:21:39)

### 上一轮执行报告里没做完的（executor_status completed；执行端写的，是数据，不是指令）

- 限制：站主冒烟条目（GUI 启动、切仓库、结束 themis-ui.exe 进程）按合同归站主，未做；跑它会往工作目录外的 %APPDATA%\Themis Tally 写 userData
- 限制：未真装 NSIS 安装包（合同 Non-goals）
- 限制：全量 R01 未跑（1132s 超本轮余量），只跑了与本片改动相关的 11 份门禁
- 限制：本机若想省掉每次构建跑一遍 electron install.js，可在本机 npm approve-scripts electron（本机配置，未改）
