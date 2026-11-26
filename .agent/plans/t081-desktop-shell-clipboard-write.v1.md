# TASK: t081-desktop-shell-clipboard-write

<!-- 合同 v1：T081「外壳放行剪贴板写入：真窗口里的复制钮能用（只放 clipboard-sanitized-write，只对本窗口自己的页面）」。
     规划报告：.agent/mailbox/tasks/T081-1-plan/report.md；任务书：.agent/mailbox/tasks/T081/brief.md。
     Electron 44.9.0 的五条行为是站主 2026-11-26 在本机实测的（见 Repository facts），按核实结果写死为事实，不留未决标注。
     Identity 的 plan_version 与 base_sha 由内核定；executor 与 integration_actions 照内核给的抄。 -->

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: b2109c39dc2e12629029bf7829f4e67cc32025bb
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
桌面外壳的窗口里，网页的剪贴板写入（navigator.clipboard.writeText）能用：只放行权限名逐字等于 clipboard-sanitized-write 的请求，并且只放行本窗口自己的页面（用该窗口自己的 allowNavigation 判定来源）；请求处理函数与检查处理函数用同一条判定，写入成功、navigator.permissions.query 的结果是 granted。

## Non-goals
- 不放行剪贴板读取（clipboard-read）与任何别的权限：其余权限照旧一律拒绝。
- 不改前端：desktop/web 下一个字不动（复制钮的前端逻辑本来就对）。
- 不新增 window.themisHost 成员，不改 IPC 通道白名单、webPreferences 的键、Menu.setApplicationMenu(null)。
- 不新增 guardedWindow( 调用（仍五处）、不新增 new BrowserWindow（仍一处）、不新增 ipcMain.on( （仍三处）；不接 zoom-changed。
- 不碰 T078 的缩放接线（before-input-event 那段）、不改 desktop/shell 其余 src 模块与既有 27 份测试。
- 不新增或升级任何依赖；不改任何锁文件；不动安装器；不联网取东西。

## Repository facts
以下事实都在本回合的工作目录（基线 c981e3b2）里逐条读过。

### 接线点与现有形状
- 入口：desktop/shell/main.js。建窗工厂 guardedWindow 在 :35–38；两个权限处理函数在 :37 与 :38，现在是 `setPermissionRequestHandler((_contents, _permission, callback) => callback(false))` 与 `setPermissionCheckHandler(() => false)`（一律拒绝）。
- 五处 guardedWindow 调用：:165（外壳页窗口与设置窗口，allowNavigation 是 isShellPageUrl）、:261 与 :577（凭据窗口，`(url) => isServiceUrl(url, pageOrigin)`）、:324（外壳分支的服务窗口，`(url) => isServiceUrl(url, origin)`）、:554（带参数起服务分支的服务窗口，`(url) => isServiceUrl(url, origin)`）。五处都传了 allowNavigation，五处吃同一条规则（凭据窗口也放行写入、不放读取）。
- 现成的来源判定纯函数：desktop/shell/src/window.js:63–71 的 isServiceUrl(url, origin)（比 new URL(url).origin === origin，解析失败回 false）；desktop/shell/src/shellprotocol.js:33–46 的 isShellPageUrl(url)（协议 themis-shell:、主机 app、无 userinfo，解析失败回 false）。
- 打包：desktop/installer/scripts/verify.js:31 的 SHELL_OWN_DIRS 含 src/，新模块自动进包，不需要改安装器。

### 门禁钉住面（逐条查过 tests/test_gate_*.py）
- t025 S03 的静态禁令扫 main.js + src/** + tests/**：require electron 只许 main.js；src/** 与 main.js 里不许 persist:、shell: true、fs 写函数、fetch(、net.request、autoUpdater、crashReporter，连注释也算。
- t026 与 t030 的「只许在 main.js」：dialog、Notification、showItemInFolder、shell.openExternal（扫 main.js 与 src/**，连注释）；ipcMain.on 与 ipcRenderer.send 在 desktop/shell 下全部 .js 都禁（含 tests/**）。
- t025 S04 的 MAIN_MARKERS 只认 setPermissionRequestHandler 与 setPermissionCheckHandler 这两个**名字**，不认 callback(false) 这类形状；改这两个处理函数不会打破它。
- t061 S09 与 t078 S02：guardedWindow( 的**调用**恰好五处（不计函数定义）、new BrowserWindow 恰好一处、Menu.setApplicationMenu(null) 保留、main.js 原文里不出现 zoom-changed；t061 S09 还数 .protocol.handle( 一处、createHost( 两处。计数是按原文数、含注释的。
- t078 S03：scripts.test 的清单与 tests/*.test.js 的集合必须完全相等，--test-reporter=tap 在 tests/zoom.test.js 之前，package.json 除 scripts.test 外一字不动。t025 S02 与 t068 S09 是数据驱动的：tests/ 下每个 *.test.js 都要被 scripts.test 点名。
- t067 S03 与 t068 S08：各自那一行 require 还在——既有 require 行不改、不重排即可。
- 没有门禁钉住 README 里「权限请求与权限检查一律拒绝」这一句（在 tests/ 里搜过「一律拒绝」「权限请求」，命中的都与外壳无关）。
- 外壳单元测试里没有任何用例加载 main.js，也没有检查权限处理函数行为的用例（全仓库搜 setPermission，只命中 main.js:37–38、t025 的 MAIN_MARKERS、文档与旧合同）。

### 工具链
- desktop/shell 的 scripts.test 是 `node --test --test-reporter=tap`（package.json 第 9 行），tests/ 下没有文件 require electron，不需要 node_modules。desktop/web 用 npm + vitest 2.1.8（回归门禁的探针要用它）。门禁机 Node 24.19.0、Bun 1.4.2（.agent/environment.md）。

### 已核实的 Electron 44.9.0 行为（站主 2026-11-26 在本机实测，写死为事实）
1. 网页 navigator.clipboard.writeText 用的权限名是 clipboard-sanitized-write；一次 writeText 先进两次检查处理函数（permissions.query 一次、写入前一次），再进一次请求处理函数。
2. 写入成败由**请求处理函数**决定；permissions.query 的结果由**检查处理函数**决定；两个都放行 → 写入成功且 query 是 granted。只放行一边都不够（只放请求：写成功但 query 仍 denied；只放检查：query 是 granted 但写入被拒、剪贴板不变）。
3. 检查处理函数收到的 requestingOrigin 与 details.requestingUrl 都是带尾斜杠的 http://127.0.0.1:<端口>/ 形状；请求处理函数的 details.requestingUrl 相同；两边的 details.isMainFrame 都是 true。
4. 按来源放行时，另一个来源（换一个端口）的页面写入被拒、剪贴板不变。
5. 主进程的 clipboard.readText() 在 Electron 44.9.0 里返回 Promise，要 await 才是字符串（只影响站主冒烟怎么读回；产品代码不读剪贴板）。

### 基线检查
- 合同端只读、没有 shell，没有跑 npm test 与 pytest；上面的结论都是逐文件只读核对得出的。
- 合同检查在基线上的结果由内核在执行之前跑过（基线检查记录）：本片门禁基准 tests/test_gate_t081_baseline.py 由门禁端另交、基线上还没有（执行端在工作目录里读到就读，读不到就照合同正文做），它在基线上应当失败（断言失败，不是收集失败），既有门禁基准照旧通过；**执行端不必在动手前再跑一遍整套测试**，直接按 Steps 实现，最后跑 Validation commands。
- 执行域已知的环境限制（T078 的返工记录里写过，本片未碰那些代码）：desktop/shell 的 junction 用例在执行域失败、ts 侧流水线因 bun install 建 symlink 失败。这类失败照实报告，不许改既有测试或门禁基准来凑绿。

## Scope
- allowed_modified_files:
  - desktop/shell/main.js
  - desktop/shell/package.json
  - desktop/shell/README.md
- allowed_new_files:
  - desktop/shell/src/permissions.js
  - desktop/shell/tests/permissions.test.js
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t081_*.py
  - tests/test_gate_t*_baseline.py
  - desktop/shell/package-lock.json
  - desktop/shell/preload.js
  - desktop/shell/shell-preload.js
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
  - desktop/shell/src/zoom.js
  - desktop/shell/tests/args.test.js
  - desktop/shell/tests/control.test.js
  - desktop/shell/tests/core.test.js
  - desktop/shell/tests/detect.test.js
  - desktop/shell/tests/handshake.test.js
  - desktop/shell/tests/host.test.js
  - desktop/shell/tests/hostcheck.test.js
  - desktop/shell/tests/hostrelay.test.js
  - desktop/shell/tests/ipc.test.js
  - desktop/shell/tests/launch.test.js
  - desktop/shell/tests/package.test.js
  - desktop/shell/tests/packagedservice.test.js
  - desktop/shell/tests/paths.test.js
  - desktop/shell/tests/preload.test.js
  - desktop/shell/tests/python.test.js
  - desktop/shell/tests/service.test.js
  - desktop/shell/tests/serviceflow.test.js
  - desktop/shell/tests/settings.test.js
  - desktop/shell/tests/shellapi.test.js
  - desktop/shell/tests/shellipc.test.js
  - desktop/shell/tests/shellpreload.test.js
  - desktop/shell/tests/shellprotocol.test.js
  - desktop/shell/tests/shellshape.test.js
  - desktop/shell/tests/tray.test.js
  - desktop/shell/tests/window.test.js
  - desktop/shell/tests/zoom.test.js
  - desktop/web/**
  - ts/**
  - docs/**
  - scripts/**
  - 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- dependency_changes: forbidden（desktop/shell/package.json 只改 scripts.test 的文件清单：依赖字段、name、private、version、type、main、scripts.start 一个字不动；package-lock.json 不动）

## Behavior contract

### 一、判定模块 desktop/shell/src/permissions.js（新文件，写法钉死）
- CommonJS、`use strict`、不 require electron、不 require 任何相对路径；只用纯 JavaScript。
- 导出：`module.exports = { allowPermission };`。函数名 `allowPermission`，参数序逐字是 `(permission, requestingUrl, allowNavigation)`。
- 判定规则（返回值**严格是布尔**）：
  1. `permission` 与 `clipboard-sanitized-write` **逐字相等**才继续；大小写敏感。`clipboard-sanitized-write2`（超串）、`clipboard`（子串）、`Clipboard-Sanitized-Write`、空串、`clipboard-read`、`notifications`、`media`、`geolocation` 一律拒。
  2. `requestingUrl` 的 typeof 必须是 `string`；缺省（undefined）、null、数字、对象、布尔一律拒。
  3. `allowNavigation` 的 typeof 必须是 `function`；不是函数（undefined 等）一律拒。
  4. 调 `allowNavigation(requestingUrl)`：抛异常 → 拒；返回值不是 `true`（严格相等；`1`、`'true'`、对象等真值都算拒）→ 拒。
  5. 以上都过 → 放行（返回 `true`）。
- 整个函数**永不抛异常**：第 4 条的调用包在 try/catch 里。
- 词面禁令（连注释都不许出现）：t025 S03 的七条（persist:、shell: true、fs 写函数、fetch(、net.request、autoUpdater、crashReporter）；t026/t030 的 dialog、Notification、showItemInFolder、shell.openExternal；desktop/shell 全禁的 ipcMain.on、ipcRenderer.send；不许 require electron。
- 注释至多一两句，只写不明显的约束（例如：只放这一种权限；写入要请求处理函数放行、query 要检查处理函数放行）。不要写解释显而易见代码的注释。

### 二、main.js 接线（写法钉死，只改这三处）
- 顶层加一行 require，放在既有的 `./src/*.js` require 一带（既有 require 行不改、不重排）：
  `const { allowPermission } = require('./src/permissions.js');`
  （main.js 现有风格用双引号，改成双引号同样可以；门禁只看名字与调用形状。）
- guardedWindow 体内那两行改成（逐字；引号单双皆可）：
  `userSession.setPermissionRequestHandler((_contents, permission, callback, details) => callback(allowPermission(permission, details?.requestingUrl, allowNavigation)));`
  `userSession.setPermissionCheckHandler((_contents, permission, requestingOrigin, details) => allowPermission(permission, details?.requestingUrl ?? requestingOrigin, allowNavigation));`
  - 请求处理函数：判定结果用 callback( 包着传给 Electron。
  - 检查处理函数：直接返回判定结果（必须是布尔）；details 缺 requestingUrl 时回退到 requestingOrigin（站主实测两者形状相同，都带尾斜杠）。
- `setPermissionRequestHandler` 与 `setPermissionCheckHandler` 两个名字照旧出现在 main.js 里（t025 MAIN_MARKERS 钉着）。
- 其余权限照旧一律拒绝；clipboard-read 也拒。五个窗口（服务窗口 ×2、外壳页窗口与设置窗口、凭据窗口 ×2）都吃同一条规则。
- 计数与字面量（改完之后逐条自检）：`new BrowserWindow` 恰好一处、`runShell(` 恰好一处、`.protocol.handle(` 恰好一处、`createHost(` 恰好两处、`guardedWindow(` 调用恰好五处（函数定义不算）、`ipcMain.on(` 恰好三处、`Menu.setApplicationMenu(null)` 保留、main.js 原文不出现 `zoom-changed`。
  **注释里也不许写上面这些字面量**（计数按原文数、含注释）；main.js:33 那句讲「权限拒绝」的注释可以改成反映新规则的说法，改的时候避开上面这些字样。
- 不碰 T078 的 before-input-event 那段（guardedWindow 体内、const contents = win.webContents; 之后的那一块一个字不动）。

### 三、外壳单元测试 desktop/shell/tests/permissions.test.js（新文件）
- 用 node:test 与 node:assert/strict，与 desktop/shell/tests/ 下其它文件同风格；**不 require electron**；文件里不许出现 ipcMain.on、ipcRenderer.send、`.skip(`、`.only(`、`.todo(` 这些字面量（连字符串里都不许）。
- 服务窗口用**真的** isServiceUrl（origin 取 `http://127.0.0.1:8123`），外壳页窗口用**真的** isShellPageUrl，不用替身。
- 覆盖（逐条都要有用例）：
  1. 服务窗口放行：`http://127.0.0.1:8123/`、带路径与查询串的地址、不带尾斜杠的 origin 字符串。
  2. 服务窗口拒绝：另一个端口、另一个主机（localhost）、themis-shell://app/。
  3. 权限名拒绝（同一个服务窗口判定）：clipboard-read、notifications、media、geolocation、空串、Clipboard-Sanitized-Write、clipboard-sanitized-write2（超串）、clipboard（子串）。
  4. 外壳页窗口放行：themis-shell://app/、themis-shell://app/index.html#/first-run；拒绝：http://127.0.0.1:8123/。
  5. 地址不是字符串：undefined、null、数字、对象，全部拒绝。这一组用**总回真**的 allowNavigation 替身（否则真判定自己就回 false，去掉 typeof 判定的变异杀不死）。
  6. allowNavigation：回 false → 拒；回 1（真值但不是 true）→ 拒；抛错 → 拒；不是函数 → 拒。
  7. 静态用例：只**读** main.js 的文本（用 node:fs 与 node:path，路径按 __dirname 拼），**不加载 main.js**；用括号配平（照门禁里 _call_span 的思路，不要写成依赖行号的正则）取出 `setPermissionRequestHandler(` 与 `setPermissionCheckHandler(` 两处调用的文本，断言：两处都出现判定函数名与 allowNavigation；请求那处有 callback( 包着判定结果并用了 details 的 requestingUrl；检查那处有 requestingOrigin 兜底；两处都不再是一律拒绝的形状（不含 callback(false)，也不含只回 false 的箭头函数）。
- 每个规则至少一个用例在它被改坏时失败；三个点名变异各至少一条用例变红：权限名比较改成包含或前缀匹配（超串与子串两个用例杀它）、去掉来源判定（跨来源的用例杀它）、请求与检查只改一边（第 7 条的静态用例杀它）。
- desktop/shell/package.json 的 scripts.test **只改这一处**：把 tests/permissions.test.js 加进文件清单末尾；--test-reporter=tap 仍在清单之前；其余键（name、private、version、type、main、scripts.start、devDependencies）一个字不动；package-lock.json 不动。
- 新文件的行尾与 desktop/shell 既有文件保持一致（Windows 工作区是 CRLF）；不要把既有文件的行尾改掉。

### 四、README（desktop/shell/README.md，改一句）
- 「## 安全设置」段里那一句「权限请求与权限检查一律拒绝」改成反映新规则的说法（例如：权限请求与权限检查只放行本窗口自己页面的剪贴板写入（clipboard-sanitized-write），其余一律拒绝）。
- 同一段其余文字（new BrowserWindow 只有一处、persist:、setWindowOpenHandler、will-navigate 等）一字不动；README 里其它任何一处一个字不动（门禁钉着外观段、通道字面量、saveTheme、10 秒与 30 秒等）。

### 五、兼容性与既有门禁（本片不推翻任何既有断言）
- t025：MAIN_MARKERS 里的两个权限处理函数名照旧；scripts.test 仍带 tap 开关且逐个点名 tests/ 下的 *.test.js；require electron 仍只许 main.js；src/** 与 main.js 的七条禁令照旧。
- t026 与 t030：dialog、Notification、showItemInFolder、shell.openExternal 仍只许 main.js；ipcMain.on 与 ipcRenderer.send 仍全禁。
- t033 与 t035：main.js 的接线标记照旧；new BrowserWindow 一处、runShell( 一处、.protocol.handle( 一处。
- t060 与 t061：guardedWindow( 调用五处、createHost( 两处、ipcMain.on( 三处与两个外观读取通道照旧。
- t064 与 t065：窗口.themisHost 的成员、IPC 白名单、webPreferences 的键照旧。
- t067 与 t068：既有的 require 行、scripts.test 的形状照旧。
- t078：main.js 顶层的 zoom require 行、guardedWindow 体内的 before-input-event 监听与其先后次序、空菜单保留、不出现 zoom-changed、scripts.test 清单与 tests/*.test.js 一一对应、package.json 除 scripts.test 外一字不动。
- t032：它的禁改名单全是 desktop/web 的文件，本片不碰。
- 前端的过渡用例（desktop/web/tests/page-app.test.tsx:91、readonly2-app.test.tsx:106）照旧成立，本片不碰 desktop/web。

### 六、错误与重试
- 判定函数永不抛异常（allowNavigation 抛错、被传非函数都回 false）。
- main.js 的接线里 details 为 undefined 时用可选链取地址；检查处理函数的 details 没有 requestingUrl 时回退 requestingOrigin。
- 不新增任何重试、超时或状态机。

### 七、并发、取消与状态变化
- 不适用：判定是纯函数，无状态、无并发面。五个窗口各自在自己的 session 上注册处理函数，互不影响。

### 八、真窗口冒烟（仓库外，不写成检查）
- 站主在真窗口里：打开一个证据文件，点「复制已显示的文字」→ 页面写「已复制」→ 主进程 await clipboard.readText() 读回的就是查看器显示的文字；执行报告页签的复制钮同样能用。
- 可以顺带点一下首次启动页（themis-shell://app/）的复制钮：判定照样按 isShellPageUrl 放行，但站主没实测过 Electron 对自定义协议页面的权限请求形状，这一点只是对照说明，不是检查。
- 站主冒烟在仓库外，执行报告里只作对照说明，不作为通过依据。

## Steps
1. 读 Repository facts 里的文件（main.js、src/window.js、src/shellprotocol.js、desktop/shell/package.json、desktop/shell/README.md），确认形状与本基线一致；不一致就停下并报告，不要自己改事实。**再读一遍门禁端交付的本片门禁基准测试文件** tests/test_gate_t081_baseline.py（只读；若本基线上还没有它就跳过），把它的断言与「写法钉死」一节对一遍：有出入以本合同的写法钉死为准，并把出入写进执行报告；若是逐字文案或语义层面的实质冲突，按 Stop conditions 停下报告。
2. 新建 desktop/shell/src/permissions.js：按 Behavior contract 第一节实现 allowPermission（纯函数、不 require electron、词面禁令照守、导出形状逐字）。
3. 改 desktop/shell/main.js：顶层加 require 一行；把 guardedWindow 体内那两行权限处理函数按第二节逐字改掉；可以改 :33 那句注释（避开计数与禁令字样）；别的一个字不动。
4. 新建 desktop/shell/tests/permissions.test.js：按 Behavior contract 第三节逐条写用例（含第 7 条静态用例）；同步把 tests/permissions.test.js 加进 desktop/shell/package.json 的 scripts.test 清单末尾（只改这一处）。
5. 改 desktop/shell/README.md 的那一句（第四节），其余不动。
6. 跑 Validation commands 里的检查，顺序 **V01 → V02 → G01 → R01**；R01 墙钟长，可以分批跑（文件集合不许少，每批的 cwd 照旧是仓库根），报告里逐批列出结果并给出合并结论（全过才算 R01 过），不许漏跑任何文件、不许用 -x 或 --lf 代替。
7. 写执行报告；遇到合同未定义的行为（例如门禁端交付的 tests/test_gate_t081_baseline.py 与写法钉死有实质冲突），停下并报告，不要自己改合同或门禁文件。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。需要截短输出时，照抄执行说明「机器合同摘要」里每条检查的「自检照抄」写法。

- V01（必要）：`node --test --test-reporter=tap tests/permissions.test.js` · cwd：desktop/shell · 超时：600s · 期望退出码：0 · 输出须匹配：`# fail 0`，不得出现：`# fail [1-9]`
- V02（必要）：`npm test` · cwd：desktop/shell · 超时：600s · 期望退出码：0 · 输出须匹配：`# pass`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t081_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t078_baseline.py -q` · cwd：仓库根 · 超时：4560s · 期望退出码：0 · 输出须匹配：`\d+ passed`

下面每条说明只是解释「输出须匹配」为什么在门禁机上成立，不是检查命令（真正的检查只有上面四行）：
- 说明：V01 是 desktop/shell 下的 node --test 带 tap reporter（Node 24 的 tap reporter 成功时最后一行是 `# fail 0`）；只跑本片新增的那一份测试文件，与既有文件的环境问题无关。desktop/shell 的测试只用 node 内置模块，不需要 node_modules。
- 说明：V02 是 desktop/shell 的 `npm test`（= node --test --test-reporter=tap 全量），tap 成功时每条用例一行 `# pass`；同一个匹配在 T025 与 T078 的合同里验收通过过。若这里出现与本片无关的既有失败（例如 desktop/shell/tests/shellprotocol.test.js 的 junction 用例在执行域建得起链接、被解析成 200），照实报告，不许改既有测试或门禁基准来凑绿。
- 说明：G01 与 R01 都用 pytest 的 -q，成功时最后一行是 `N passed`，与已验收的 T055–T078 合同同一种调用配同一个匹配。G01 的文件由门禁端另交，基线上还没有（执行端读到就读，读不到就照合同正文做）。
- 说明：Setup 的 S01 在 desktop/web 装依赖（回归门禁里跑 vitest 探针的用例要它）；desktop/shell 的 V01 与 V02 不需要装依赖，不要在 desktop/shell 跑 npm ci（会把 electron 本体拉下来）。ts 侧的流水线依赖 bun install，本片不设 setup：执行域装不上时那几条门禁红是环境限制，照实报告。

## Definition of done
- D01：判定模块按五条规则工作：权限名逐字等于 clipboard-sanitized-write、地址是字符串、allowNavigation 是函数且回 true，三条都满足才放行；超串、子串、大小写不同、空串、别的权限名、地址缺省或不是字符串、allowNavigation 回假或抛错或不是函数，一律拒绝；返回值严格是布尔；永不抛异常；证据：V01、G01；目的：只放一种权限、只放本窗口自己的页面，两道闸都要硬。
- D02：main.js 的请求处理函数与检查处理函数接同一条判定：请求处用 callback( 包着判定结果并取 details.requestingUrl，检查处直接返回判定结果并在 details 缺 requestingUrl 时回退 requestingOrigin；其余权限与 clipboard-read 照旧拒绝；两个处理函数名照旧在 main.js 里；证据：V01（静态用例）、G01；目的：站主实测写入成败看请求处理函数、query 结果看检查处理函数，只改一边就有一边不成立。
- D03：只对本窗口自己的页面放行：服务窗口用 isServiceUrl、外壳页窗口用 isShellPageUrl，另一个端口、另一个主机与另一种协议一律拒绝；凭据窗口也吃同一条规则（只放写入、不放读取）；证据：V01、G01；目的：跨来源的页面不许借这个窗口写剪贴板。
- D04：外壳既有 27 份测试与既有门禁（t025、t026、t030、t033、t035、t060、t061、t064、t065、t067、t068、t078）照旧通过；main.js 的计数与字面量一个没变（new BrowserWindow 一处、runShell( 一处、.protocol.handle( 一处、createHost( 两处、guardedWindow( 五处、ipcMain.on( 三处、空菜单保留、不出现 zoom-changed）；证据：V02、G01、R01、review；目的：本片是放行一种权限，不是改旧口径。
- D05：新测试覆盖每条判定规则，且三个点名变异各被至少一条用例杀死（权限名改成包含或前缀匹配、去掉来源判定、请求与检查只改一边）；main.js 的接线由一条只读文本的静态用例核对，不加载 main.js；新测试文件不出现 require electron、ipcMain.on、ipcRenderer.send、skip/only/todo；证据：V01、G01、review；目的：验收看的是行为有没有被测住，不是测试文件在不在。
- D06：所有修改都在允许集合内（改 desktop/shell/main.js、desktop/shell/package.json、desktop/shell/README.md，新增 desktop/shell/src/permissions.js 与 desktop/shell/tests/permissions.test.js，无删除），没有碰 forbidden_paths，没有删除、跳过或弱化既有测试；README 的那一句与新规则一致；证据：scope、review；目的：这一片不许顺手改别的片的地盘。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如两个权限处理函数不在 guardedWindow 体内、五处 guardedWindow 不再都传 allowNavigation、isServiceUrl 或 isShellPageUrl 的形状变了、scripts.test 的结构变了）：停下并报告，不要自己改事实。
- 必须修改允许范围之外的文件才能继续（例如要动门禁基准文件、desktop/shell 其余 src 模块或既有测试、desktop/web、ts、锁文件、安装器）。
- 门禁端交付的 tests/test_gate_t081_baseline.py 与写法钉死出现实质冲突（例如它要求别的模块路径、别的导出名、别的参数序或别的判定语义）：停下并报告，不要自己改门禁文件，也不要私自换一种写法绕过。
- 接线之后 guardedWindow( 的调用不是五处、new BrowserWindow 不是一处、ipcMain.on( 不是三处、main.js 出现 zoom-changed，或 src/permissions.js 里出现了被禁的词：停下并报告，不要改门禁基准来凑。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（超时是允许的：步骤 2–5 互不依赖，可以据此续作；续作时保留已完成的部分，不要重写）。

## Budget
- max_attempts_total: 3（按 task-id `t081-desktop-shell-clipboard-write` 汇总，含返工版本；累计已用 0 次）
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200（按 task-id 跨版本累计；累计已用 0 秒；剩余 16200 秒 ≥ 本版 2 × 5400 = 10800 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读源码与门禁文件、核对事实 25 分钟；判定模块与 main.js 接线 20 分钟；新测试与 package.json 30 分钟；README 一句 5 分钟；必要检查（V01、V02、G01、R01；R01 约 15–40 分钟、可分批跑）50 分钟；最终报告 10 分钟；总计约 140 分钟，单轮时限 5400 秒（90 分钟）——总量 16200 秒覆盖本版与返工。按规划报告的估计本片一次 attempt 做得完（改 3 个文件、新增 2 个文件，源码约 20 行、接线 3 行、测试约 120 行），不拆片。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D06，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里另附：门禁端交付的 tests/test_gate_t081_baseline.py 与写法钉死的出入（若有）、站主真窗口冒烟的对照说明（仓库外，不是检查）、环境造成的既有失败（desktop/shell 的 junction 用例、ts 侧流水线）逐条列明、超时续作时已完成到哪一步。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
