# TASK: t098-desktop-release-version

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 4be7330af47986c0b043cc913b9584fb894bdda0
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
两个桌面包（desktop/installer、desktop/shell）与两份 lock（各自的 package-lock.json）的版本字段统一改成 1.0.0；安装包文件名不再写死，从 desktop/shell/package.json 的 version 拼出 `Themis Tally Setup 1.0.0.exe`；desktop/installer/scripts/build.js 的 ensureElectron 收紧成只走本机 Electron 缓存（缓存预查不到就报原来那句 ERROR、不调 install.js、不联网）；界面上的版本号因此显示真实值 1.0.0（前端源码不改）。

## Non-goals
- 不改内核、scripts/、ts/ 下的任何文件。
- 不改 desktop/web 的前端源码与 web 测试（desktop/web/src/**、desktop/web/tests/** 一律不动）；浏览器开发用的桩夹具 app.version '0.0.0' 与 web 测试里注入的 '0.0.0' 保持原样（那是「示意」值，不是桌面端版本）。
- 不改 desktop/web/package.json 与 desktop/web/package-lock.json：两份文件里的 "version": "0.0.0" 是合法值，保持不变（desktop/web 是不发布的前端构建包，版本号不进安装包元数据、也不显示；站主 20261204T002916194346Z 决定）。desktop/web 的产物构建步骤（npm ci 与 npm run build）照跑。
- 不加依赖、不升级 Electron（44.9.0）与 electron-builder（26.18.0）。
- 不写 CHANGELOG，不新写发版说明；desktop/installer/README.md 只同步 3 处版本事实。
- 不动 desktop/web/tests/shell-no-network.test.ts。
- 不改 .agent/ 下的历史合同与复审记录。
- 不做整套回归与安装包冒烟（另片）。

## Repository facts
- 入口：
  - desktop/installer/scripts/build.js：:18 `const SETUP_EXE = path.join(DIST, "Themis Tally Setup 0.0.0.exe");`；:31-43 `ensureElectron()`；:165-169 主流程（missingPrerequisites → stageApp → compileService → runElectronBuilder → checkProducts），一加载就执行，`fail()` 调 process.exit(1)。
  - desktop/installer/scripts/verify.js：:20 SETUP_EXE；:91 `[SETUP_EXE, "Themis Tally Setup 0.0.0.exe"]`；末行打 `OK: verify`。
  - desktop/installer/tests/config.test.js:67（`assert.equal(pkg.version, "0.0.0")`）与 :71（scripts.test 逐字）；desktop/installer/tests/packaging.test.js（两个脚本的记号清单、根 .gitignore、shell 的 scripts.test 清单）。
  - desktop/shell/tests/package.test.js:15（`assert.equal(pkg.version, "0.0.0")`）。
  - 版本字段：desktop/{installer,shell}/package.json 第 4 行；两份 package-lock.json（desktop/installer、desktop/shell）的第 3 行（顶层 version）与第 9 行（packages[""].version）。desktop/web/package.json 与 desktop/web/package-lock.json 的 "version": "0.0.0" 按站主决定保持不变。
- 调用关系与现有约定：
  - installer 的 scripts.test（`node --test --test-reporter=tap tests/config.test.js tests/packaging.test.js`）被 config.test.js:71 与 T068 门禁 S01 逐字钉住 → 本片的新用例只能加在 packaging.test.js 里，不新建测试文件、不改 scripts.test。
  - build.js 与 verify.js 全程不经 shell（T068 S04/S05 与 packaging.test.js 都断言没有 shell: true）；路径带空格，spawn 一律用参数数组。
  - T068 门禁 S04 钉住 build.js 的记号（"ERROR: 找不到前端产物"、"npm --prefix ../web run build"、"ERROR: 找不到 Electron 运行时"、"npm --prefix ../shell ci"、"ERROR: 找不到 bun"、"rmSync"、"mkdirSync"、"cpSync"、"../shell"、"main.js"、"preload.js"、"shell-preload.js"、"package.json"、"src"、"assets"、"node_modules/electron-builder/package.json"、"bin"、"process.execPath"、"--win"、"nsis"、"--x64"、"--publish"、"never"、"--config"、"electron-builder.json"、"OK: "、"win-unpacked"、"Themis Tally.exe"、"Setup"、"ERROR: 产物缺失"、"--compile"、"--outfile"、"ts/packages/cli/src/main.ts"、"themis-ui.exe"、"--no-compile-autoload-dotenv"、"--no-compile-autoload-bunfig"、"build-meta.json"），S05 钉住 verify.js 的记号；这些记号一律保留。
  - 外壳的 app.getVersion() 读应用 package.json 的 version（站主核实：开发态读 desktop/shell/package.json，打包后读 asar 里的 package.json）；界面上的版本号来自外壳 getState 的 appVersion（main.js 的 `appVersion: app.getVersion()`），前端源码里没有写死的桌面端版本 → 本片不改前端代码。
  - electron-builder 26.18.0 的 NSIS 缺省安装包名是 `${productName} Setup ${version}.${ext}`，${version} 取 build/app/package.json（build.js 暂存进去的那份 desktop/shell/package.json）的 version；electron-builder.json 的 extraMetadata 只覆盖 productName，不覆盖 version。
- 工具链与锁文件：
  - Node 24：node --test 默认是 spec 报告（输出「ℹ pass N」，没有「# pass」）→ 跑 shell / installer 的测试必须带 --test-reporter=tap。
  - electron 44.9.0、electron-builder 26.18.0、@electron/fuses 1.8.0、@electron/asar 3.4.1（installer 的 lock 写死，不改）。
  - 两份 lock（desktop/installer、desktop/shell）只改 version 字段（顶层 version 与 packages[""].version），依赖条目一字不动；desktop/web 的 lock 一字不动。
  - electron 包没有 scripts 字段（不跑 postinstall）→ npm ci 之后 electron/dist 不在，ensureElectron 负责从本机缓存落一份。
- 基线检查（本回合只读核对，基线 ce98d1c3）：
  - grep 全仓库 `0.0.0`：指向桌面端版本的命中只有 3 份 package.json（installer、shell、web）、3 份 lock 的各 2 处、build.js:18、verify.js:20 与 :91、config.test.js:67、desktop/shell/tests/package.test.js:15、desktop/installer/README.md 的 3 处、7 份旧门禁的 8 处；其中 desktop/web 那两份文件里的 6 处按站主决定保留 0.0.0、不属本片清理范围；其余命中是桩夹具、门禁样本与依赖范围（见「兼容性」里的豁免清单）。
  - 逐字核对：T068 门禁 S04/S05 的记号在 build.js / verify.js 里在位；旧门禁里那 8 处断言所在的函数名与原文都已抄下（gate_compat 逐条给出）。
  - desktop/shell 与 desktop/installer 的测试只用 node 内置模块（shell 的 26 个测试文件都不 require electron）→ 不装 node_modules 也能跑。
  - 合同各检查在基线上的结果由内核在执行前跑过并记录（基线检查记录）；执行端不必再跑一遍整套基线。

## Scope
- allowed_modified_files:
  - desktop/installer/package.json
  - desktop/installer/package-lock.json
  - desktop/shell/package.json
  - desktop/shell/package-lock.json
  - desktop/installer/scripts/build.js
  - desktop/installer/scripts/verify.js
  - desktop/installer/tests/config.test.js
  - desktop/installer/tests/packaging.test.js
  - desktop/shell/tests/package.test.js
  - desktop/installer/README.md
  - tests/test_gate_t025_baseline.py
  - tests/test_gate_t030_baseline.py
  - tests/test_gate_t033_baseline.py
  - tests/test_gate_t035_baseline.py
  - tests/test_gate_t068_baseline.py
  - tests/test_gate_t078_baseline.py
  - tests/test_gate_t081_baseline.py
- allowed_new_files: 无
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t098_*.py
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - desktop/web/src/**
  - desktop/web/tests/**
  - desktop/shell/main.js
  - desktop/shell/preload.js
  - desktop/shell/shell-preload.js
  - desktop/shell/src/**
  - ts/**
  - scripts/**
- dependency_changes: forbidden（只改 desktop/installer 与 desktop/shell 的 package.json / package-lock.json 的 version 字段；dependencies、devDependencies 与 lock 里的包条目一字不动）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
- 正常输入：
  - 版本：desktop/installer/package.json 与 desktop/shell/package.json 的 "version" 都是 "1.0.0"；两份 package-lock.json（desktop/installer、desktop/shell）的顶层 "version" 与 packages[""].version 都是 "1.0.0"。desktop/web 的两份文件版本保持 "0.0.0"（不改）。
  - 安装包名：build.js 与 verify.js 都从 desktop/shell/package.json 读 version（缺省 shellDir = desktop/shell），拼成 `Themis Tally Setup ${version}.exe`（本片是 `Themis Tally Setup 1.0.0.exe`）；源码里仍要出现 "Setup" 字样（T068 记号）。
  - ensureElectron(shellDir) 的四种走向：
    1. `<shellDir>/node_modules/electron/dist/electron.exe` 存在 → 立刻返回（不 spawn、不报错）。
    2. install.js 不存在 → 打印原句并以退出码 1 结束：`ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci（<electron.exe 相对 INSTALLER 的路径> 不在）`（相对路径算法照现状：path.relative(INSTALLER, electron)）。
    3. 缓存预查命中 → spawn `<shellDir>/node_modules/electron/install.js`（argv 只有 install.js 的绝对路径，cwd 是 install.js 所在目录，stdio: "inherit"，env 按下面的边界输入固定）；跑完退出码非 0 或 electron.exe 仍不在 → 原句 ERROR + 退出码 1。
    4. 缓存预查没命中 → 原句 ERROR + 退出码 1，**不 spawn install.js**（本片的关键：不联网）。
  - 界面版本号：前端源码不改；外壳 app.getVersion() 读 desktop/shell/package.json 的 1.0.0 → 设置页「桌面端」与「关于」显示 1.0.0。
- 边界输入：
  - 缓存根（依次取第一个非空值）：
    1. env.electron_config_cache（非空字符串）；
    2. path.join(env.LOCALAPPDATA, "electron", "Cache")（LOCALAPPDATA 非空时）；
    3. path.join(os.homedir(), "AppData", "Local", "electron", "Cache")。
  - 版本号 ver：读 `<shellDir>/node_modules/electron/package.json` 的 version；读不到或不是非空字符串 → 视为预查失败（走上面第 4 种走向：原句 ERROR，不 spawn）。
  - zip 名：`electron-v${ver}-${process.platform}-${process.arch}.zip`（本机是 electron-v44.9.0-win32-x64.zip）。
  - 预查路径：`<缓存根>/<sha256 十六进制>/<zip 名>`。
    - sha256 的输入串按 @electron/get 5.1.0 的算法从缺省下载地址推导：地址是 `https://github.com/electron/electron/releases/download/v${ver}/<zip 名>`；去掉 hash 与 search 后取 pathname 的 dirname，再对这一整串取 sha256 十六进制。
    - 站主在本机实测：ver = 44.9.0 时该目录名逐字是 `5ea8d8a9b31b6adae9bf3c2dbe1ac40908da7b96143379b3ba53f43037430952`。实现算出的目录名必须与该值逐字相同；算不出这个值就是输入串取法不对，以该钉死值为准调整输入串，并在执行报告里写明实际用的输入串。
    - 镜像变量会改下载地址、进而改哈希；本片的预查只按缺省地址算，所以子进程环境里必须清掉镜像变量（见下）。
  - 子进程环境（spawn install.js 时的 env）：
    - 从 process.env 复制；
    - 按名字大写比较删掉这些（Windows 上环境变量名不区分大小写，所以按大写比较着删）：ELECTRON_MIRROR、ELECTRON_NIGHTLY_MIRROR、ELECTRON_CUSTOM_DIR、ELECTRON_CUSTOM_FILENAME、ELECTRON_CUSTOM_VERSION、force_no_cache、electron_use_remote_checksums，以及它们的 npm_config_ 前缀形式（npm_config_electron_mirror、npm_config_electron_nightly_mirror、npm_config_electron_custom_dir、npm_config_electron_custom_filename、npm_config_electron_custom_version、npm_config_force_no_cache、npm_config_electron_use_remote_checksums）。理由：install.js 明确读 npm_config_electron_use_remote_checksums（设了就走远程校验和＝联网）；npm 跑脚本时镜像类变量会以 npm_config_ 前缀出现在环境里（留在环境里就可能改下载地址，哈希就与预查对不上）；子进程是直接跑 node install.js（不经 npm），删掉 npm_config_ 前缀的同名变量不影响 npm 本身。
    - 设 electron_config_cache = 刚才预查用的那个缓存根（install.js 把它当 cacheRoot 传给 @electron/get）。
    - 其余环境变量原样保留。
- 错误与重试：
  - 上面四种走向里的 ERROR 都以退出码 1 结束，句子逐字照旧（T068 门禁与 packaging.test.js 都钉着它）。
  - 不做重试；install.js 跑完仍没有 electron.exe 就直接报 ERROR。
- 并发、取消与状态变化：不适用——构建脚本一次性运行，没有跨进程共享的可变状态；取消由进程退出处理。
- 兼容性：
  - 旧门禁只照实改 0.0.0 → 1.0.0，不放宽、不删断言（逐条见下）：
    1. tests/test_gate_t025_baseline.py 的 test_s01_package_and_lock：`assert pkg.get("version") == "0.0.0"` → `assert pkg.get("version") == "1.0.0"`。
    2. tests/test_gate_t030_baseline.py 的 test_s02_package_json_and_lock：同上。
    3. tests/test_gate_t033_baseline.py 的 test_s02_package_json_and_lock：同上。
    4. tests/test_gate_t035_baseline.py 的 test_s02_package_json_and_lock：同上。
    5. tests/test_gate_t068_baseline.py 的 test_s01_installer_package_json：docstring 里的 `version 0.0.0` → `version 1.0.0`；断言 `assert pkg.get("version") == "0.0.0", "version 要是 0.0.0"` → `assert pkg.get("version") == "1.0.0", "version 要是 1.0.0"`。
    6. tests/test_gate_t068_baseline.py 的 test_s13_readmes：`"Themis Tally Setup 0.0.0.exe", "win-unpacked", "Themis Tally.exe",` → `"Themis Tally Setup 1.0.0.exe", "win-unpacked", "Themis Tally.exe",`。
    7. tests/test_gate_t078_baseline.py 的模块级 PKG_KEEP：`"version": "0.0.0"` → `"version": "1.0.0"`。
    8. tests/test_gate_t081_baseline.py 的模块级 PKG_KEEP：同上。
  - 执行端自己的测试照实改两处：desktop/installer/tests/config.test.js:67 与 desktop/shell/tests/package.test.js:15，都是 "0.0.0" → "1.0.0"。
  - T068 门禁 S04/S05 的记号全部保留："ERROR: 找不到 Electron 运行时"、"npm --prefix ../shell ci"、"Setup"、"OK: "、"OK: verify"、"FAIL: " 等。
  - installer 的 scripts.test 不动；不新建测试文件。
  - 验收 grep（用精确写法 `"version": "0.0.0"`、`Setup 0.0.0`，不要直接搜 `0.0.0`）：范围只限 desktop/installer 与 desktop/shell 的两包两 lock，以及 build.js、verify.js、desktop/installer/tests/config.test.js、desktop/shell/tests/package.test.js、desktop/installer/README.md 里原本要清的位置；这几处命中必须清零。豁免清单：
    - desktop/web/package.json 与 desktop/web/package-lock.json 里的 `"version": "0.0.0"`：合法值（站主决定不改），不算残留；
    - .agent/ 下的历史合同与复审记录；
    - ts/ 下的 0.0.0-fake 一类；
    - 门禁样本字符串 tests/test_gate_t006_baseline.py:4345 里的 `themistally-desktop-web@0.0.0 test`；
    - T012 门禁里的夹具断言（tests/test_gate_t012_baseline.py:879-885、:1459、:1638、:2770、:2948）与 t032:660、t063:694 里的 `app: { version: '0.0.0', ... }` 桩状态；
    - desktop/web/src/mock/* 与 desktop/web/tests/* 里注入的 app.version（含 desktop/web/tests/shellpages-settings.test.tsx:220 的「版本 0.0.0」）；
    - lock 与依赖范围里的 `^10.0.0`、`>=10.0.0`、`^18.0.0` 一类子串。

## Steps
1. 读 Repository facts 里点名的文件，确认行号、记号与基线一致；不一致就停下并报告，不要凭猜测改。
2. 版本：desktop/installer 与 desktop/shell 的 2 份 package.json 的 "version" 与 2 份 lock（各自的 package-lock.json）的顶层 "version" 与 packages[""].version 改成 "1.0.0"；改完逐个核对 diff 只有 version 字段变了（dependencies / devDependencies / lock 里的包条目一字不动）。desktop/web 的 package.json 与 package-lock.json 一字不动（版本留 0.0.0）。
3. build.js 按 Behavior contract 改：
   - 新增纯函数并按下面的名字导出（门禁端按这些名字写探针，不许改名）：
     - `ensureElectron(shellDir)`：shellDir 缺省 desktop/shell；
     - `shellVersion(shellDir)`：读 `<shellDir>/package.json` 的 version；
     - `electronCacheRoot(env)`：env 缺省 process.env；
     - `electronArtifactUrl(version)`：缺省下载地址；
     - `electronZipName(version)`：`electron-v${version}-${process.platform}-${process.arch}.zip`；
     - `electronCacheZipPath(shellDir, env)`：预查的 zip 绝对路径。
   - `shellVersion` 读不到或版本不是非空字符串 → fail(`ERROR: 读不到桌面端版本（<相对路径>）`)。
   - `SETUP_EXE` 改成由 `shellVersion()` 拼出 `Themis Tally Setup ${version}.exe`（源码里仍有 "Setup" 字样）。
   - ensureElectron 按上面四种走向改：electron.exe 在 → 返回；install.js 不在 → 原句 ERROR；缓存预查命中 → 才 spawn install.js（env 按 Behavior contract 固定）；预查没命中 → 原句 ERROR、退出码 1、不 spawn。
   - 主流程包进 `if (require.main === module) { ... }`（missingPrerequisites → stageApp → compileService → runElectronBuilder → checkProducts），这样 require build.js 不会跑主流程。
   - 现有记号一字不动（ERROR 三句、"npm --prefix ../shell ci"、"npm --prefix ../web run build"、"OK: "、"Setup"、"ERROR: 产物缺失"…）；全程不出现 shell: true。
4. verify.js：新增 SHELL 常量并从 desktop/shell/package.json 读版本；SETUP_EXE 与 checkProducts 里的标签都改成动态；"OK: verify"、"FAIL: " 等记号不动。
5. desktop/installer/tests/packaging.test.js 追加五个用例（不新建文件、不改 scripts.test）：
   - A electron.exe 已在：假 shell 目录里有 node_modules/electron/dist/electron.exe → 子进程退出码 0，假 install.js 没被调用（标记文件不存在）。
   - B 缓存命中：假 shell 有 node_modules/electron/package.json（version 44.9.0）与 node_modules/electron/install.js（假脚本：写标记文件并造出 dist/electron.exe，绝不联网），缓存 zip 放在导出的 electronCacheZipPath 算出来的位置 → 子进程退出码 0，标记文件存在。
   - C 缓存缺失：同 B 但不放缓存 zip → 子进程退出码 1，stderr 含 "ERROR: 找不到 Electron 运行时" 与 "npm --prefix ../shell ci"，标记文件不存在（install.js 没被调用）。
   - D install.js 不在：假 shell 里没有 install.js、没有 electron.exe → 退出码 1，stderr 含同一句 ERROR。
   - E 缓存目录名：electronCacheZipPath 对 ver = 44.9.0 的父目录名逐字等于 5ea8d8a9b31b6adae9bf3c2dbe1ac40908da7b96143379b3ba53f43037430952。
   - 子进程用 process.execPath 起 `node -e "require(<build.js 绝对路径>).ensureElectron(<假 shell 绝对路径>)"`，不经 shell；临时目录用 fs.mkdtempSync(path.join(os.tmpdir(), "t098-ensure-electron-"))，用完 rmSync 清掉；子进程环境里 electron_config_cache 与 LOCALAPPDATA 都指向临时目录（不许碰到真缓存）；缓存目录名用导出的路径函数算，不在测试里抄一份算法。
6. desktop/installer/tests/config.test.js：:67 改成 "1.0.0"；追加一条用例，断言 desktop/installer 与 desktop/shell 两包两 lock 的 version（package.json 的 "version"；lock 的顶层 "version" 与 packages[""].version）都是 "1.0.0"。desktop/web 不在断言范围内（按站主决定，它的版本留 0.0.0）。
7. desktop/shell/tests/package.test.js:15 改成 "1.0.0"。
8. desktop/installer/README.md 改 3 处：:33 与 :44 的 `Themis Tally Setup 0.0.0.exe` → `Themis Tally Setup 1.0.0.exe`；:74 的「版本先保持 `0.0.0`」→ 「版本取 `desktop/shell/package.json`（当前 `1.0.0`）」。只改这三处，其余一字不动。
9. 7 份旧门禁按「兼容性」清单逐条照实改（共 8 处），只改 0.0.0 → 1.0.0，不放宽、不删断言、不改别的字。
10. 跑包内测试：desktop/installer 的 `node --test --test-reporter=tap tests/config.test.js tests/packaging.test.js`；desktop/shell 的整包 `npm test`（26 个测试文件，只用 node 内置模块，不需要 node_modules）。有失败就停下修，修完再跑。
11. 真打包（在 worktree 里按顺序跑）：
    a. `npm --prefix desktop/web ci` 与 `npm --prefix desktop/web run build`（要出 desktop/web/dist/index.html；这一步只产前端产物，不碰 desktop/web 的 package.json 与 package-lock.json）；
    b. `npm --prefix desktop/shell ci`（装 electron 44.9.0；缓存命中时不联网）；
    c. `npm --prefix desktop/installer ci`；
    d. `npm --prefix desktop/installer test`、`npm --prefix desktop/installer run build`、`npm --prefix desktop/installer run verify`；
    e. 期望：build 的日志里有两行 `OK: ...`，其中安装包那行是 `OK: dist\Themis Tally Setup 1.0.0.exe`；verify 末行是 `OK: verify`。
    f. 跑不了（联网 npm ci 不通、electron-builder 工具链下载不了、PATH 上没有 bun 等）：在执行报告里写明失败的是哪一步、命令、退出码与原因，不要跳过不写；由站主在主线上补跑。
12. 写执行报告（逐项对 D01…，附命令与结果、真打包日志或跑不了的原因、遗留问题）。

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不要用 tail/echo 的成功退出码作为检查通过证据。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t098_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py tests/test_gate_t093_baseline.py tests/test_gate_t094_baseline.py tests/test_gate_t095_baseline.py tests/test_gate_t096_baseline.py tests/test_gate_t097_baseline.py -q` · cwd：仓库根 · 超时：5760s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R02（必要，基线应通过）：`python -m pytest tests/test_gate_t061_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`node --test --test-reporter=tap tests/config.test.js tests/packaging.test.js` · cwd：desktop/installer · 超时：300s · 期望退出码：0 · 输出须匹配：`# pass \d+`
- V02（必要）：`node --test --test-reporter=tap tests/package.test.js` · cwd：desktop/shell · 超时：300s · 期望退出码：0 · 输出须匹配：`# pass \d+`

## Definition of done
- D01：desktop/installer 与 desktop/shell 两个 package.json 与两份 lock 的版本字段都是 1.0.0，依赖字段一字未动；desktop/web 的两份文件版本保持 0.0.0（不改）；证据：G01、V02、R02；目的：版本是一个事实，不是各写一遍的巧合。
- D02：build.js 与 verify.js 不再写死版本，安装包名由 desktop/shell/package.json 的 version 拼出（`Themis Tally Setup 1.0.0.exe`），"Setup" 记号保留；证据：G01、V01；目的：以后改版本只改一处，产物名不会与真实版本脱节。
- D03：ensureElectron 只走本机缓存：electron.exe 在 → 直接返回；缓存命中 → 才 spawn install.js 且子进程环境按合同固定（镜像/强制下载/远程校验和变量全删、electron_config_cache 设成预查用的缓存根）；缓存没命中或 install.js 不在 → 报原句 ERROR、退出码 1、不 spawn install.js；证据：V01（packaging.test.js 的 A–E 五个用例）、G01；目的：构建脚本不联网（T068 终审的不挡意见①）。
- D04：界面版本号读真实值：外壳 app.getVersion() 取 desktop/shell/package.json 的 1.0.0，前端源码与桩夹具一字不改（设置页与关于页显示 1.0.0）；证据：G01、review；目的：界面上写的版本要是真的那个，不是示意值。
- D05：旧门禁只照实改 0.0.0 → 1.0.0（8 处），没有放宽或删除任何断言；T068 的记号（"ERROR: 找不到 Electron 运行时"、"npm --prefix ../shell ci"、"Setup"）逐字在位；证据：R01、review；目的：老门禁继续钉住打包契约。
- D06：真打包跑过一次（web 的 npm ci 与 build、shell 与 installer 的 npm ci、installer 的 test/build/verify），日志里有 `OK: dist\Themis Tally Setup 1.0.0.exe` 与 `OK: verify`；跑不了就把失败的那一步与原因写进执行报告，交站主补跑；证据：review（执行报告里的日志）。
- D07：所有修改都在 Scope 的允许集合内；证据：scope。
- D08：没有删除、跳过或弱化既有测试；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 build.js / verify.js 的记号行不在预期位置）。
- 必须修改允许范围之外的文件才能继续（例如需要改 installer 的 scripts.test 或新建测试文件）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 缓存哈希算不出站主实测的钉死值 5ea8d8a9b31b6adae9bf3c2dbe1ac40908da7b96143379b3ba53f43037430952（说明 @electron/get 的缓存布局理解有误）：停下报告，不要改算法去迁就别的值。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 3（按 task-id 汇总，包括返工版本；本片已用掉 0 次）
- max_wall_seconds_per_attempt: 2700
- max_wall_seconds_total: 7200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：调查 8 分钟、实现与补测 15 分钟、包内测试与门禁 10 分钟、真打包与验收 8 分钟、最终报告 4 分钟；总计 45 分钟，不超过单轮时限 2700 秒。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、真打包日志（或跑不了的原因）、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里要写明：build.js 实际用的 sha256 输入串；spawn install.js 时删掉了哪些环境变量（逐个列）；真打包的产物名。
- 改了哪些既有断言要逐条列出（文件、用例名、原值 → 新值）：只照实改 0.0.0 → 1.0.0。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；改版本相关的旧断言时只照实改 0.0.0 → 1.0.0，并逐条列进交付信。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不在测试或脚本里写死本机绝对路径（临时目录用 os.tmpdir()）。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261203T234218694405Z-owner-15f5aa：

> 摘要: 站主核实了 4 条仓库外事实：都成立，其中 2 条补了细节。核的是从 npm 取下的 electron 44.9.0、@electron/get 5.1.0、app-builder-lib 26.18.0 原包源码（版本与 lock 一致）和本机 Electron 缓存。
>
> ① electron 44.9.0 install.js：成立。
> - 原文：`cacheRoot: process.env.electron_config_cache`、`force: process.env.force_no_cache === 'true'`；
> - `electron_use_remote_checksums` 或 `npm_config_electron_use_remote_checksums` 有值时才不用自带的 `./checksums.json`；
> - extractFile 解压到 `dist/` 并写 `path.txt`。
> - 补充：
>   - 脚本开头 `isInstalled()` 为真就直接 `exit(0)`；
>   - `ELECTRON_OVERRIDE_DIST_PATH` 会改 electron.exe 的查找位置；
>
> ② @electron/get 5.1.0 缓存布局：成立。
> - `Cache.getCacheDirectory(url)` 去掉 hash 与 search、pathname 取 dirname，再对整串 URL 做 sha256 十六进制；
> - 缓存路径是 `path.resolve(cacheRoot, 那个哈希, 文件名)`；
> - 缺省 cacheRoot 是 `envPaths('electron', {suffix:''}).cache`，Windows 上是 `%LOCALAPPDATA%\electron\Cache`；
> - 缺省 BASE_URL 是 `https://github.com/electron/electron/releases/download/`，路径段是 `v<ver>`，文件名 `electron-v<ver>-<platform>-<arch>.zip`；
> - 命中后 validateArtifact，校验和对不上就落回重新下载。
> - 实测：
>   - 本机缓存里正好有 `5ea8d8a9b31b6adae9bf3c2dbe1ac40908da7b96143379b3ba53f43037430952/electron-v44.9.0-win32-x64.zip`；
>   - 按上述算法对缺省地址算出的哈希正是它。
> - 补充：下载地址受镜像环境变量影响，镜像不同哈希就不同，查缓存要按同样的规则先定地址。
>   - 变量见 artifact-utils.js 的 mirrorVar（ELECTRON_MIRROR 等）；
>   - 本机这些变量都没设。
>
> ③ electron-builder 26.18.0 的 NSIS 安装包名：成立。
> - NsisTarget.installerFilenamePattern 是 `"${productName} " + "Setup " + "${version}" + archSuffix + ".${ext}"`。
> - 只打一个架构、且与缺省架构相同（本仓库 x64）时 archSuffix 为空；现有产物名印证了这点。
> - version 取 `info.metadata.version`：
>   - directories.app 是 build/app，走两份 package.json 的布局，metadata 读的是 `build/app/package.json`，也就是 build.js 暂存进去的 desktop/shell/package.json；
>   - electron-builder.json 的 extraMetadata 只覆盖 productName，不覆盖 version。
>
> ④ Electron app.getVersion()：成立。
> - 返回应用 package.json 的 version，找不到才退回可执行文件自身的版本；
> - 开发态读 desktop/shell/package.json，打包后读 asar 里的 package.json（就是③那份）。

站主来信 20261204T002916194346Z-owner-3a6b06：

> 摘要: 站主决定：`desktop/web` 的 package.json 与 package-lock.json 不改，版本留 0.0.0；在 v1 上只改下面三处，重交合同，其余照 v1。
>
> 理由：
> - 用户看到的版本只来自 `desktop/shell/package.json`：安装包名取 build/app 里暂存的那份，`app.getVersion()` 也读它。
> - `desktop/web` 是不发布的前端构建包，版本号不进安装包元数据，也不显示。
> - 这两份文件被 T043–T050 共 8 份门禁按字节冻结。为一个不显示的版本号去改 8 份门禁不值。
>
> 要改的三处：
> 1. 从 allowed_modified_files 拿掉 `desktop/web/package.json` 与 `desktop/web/package-lock.json`。Steps 与 DoD 里有关 web 改 1.0.0 的句子删掉。
> 2. 合同端自加的“三包三 lock 版本一致”断言，改成只断言 shell 与 installer 的两包两 lock 都是 1.0.0。也可以去掉，由合同端定。
> 3. Validation commands 照内核要求加一条必要、基线应通过的回归，跑 tests/test_gate_t061_baseline.py、t064、t065 三份。
>
> 要求：
> - 不重新调查，直接在 v1 正文上改这几处后交出。上一回合把 40 分钟用完了，这回合控制在 15 分钟内。
> - 任务书里“仓库里不再有指向桌面端版本的 0.0.0”一句，按本决定理解为：web 包除外。
