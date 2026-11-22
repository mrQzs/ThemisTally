# 复审记录：t068-desktop-packaging attempt-002（七端信箱 hub）

- 合同：t068-desktop-packaging.v3（base 3968f2978dfaeca0376cc5bb5b73d99c0ea0bbd3）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261122T184448417129Z-bc58），终审报告如下

## 终审报告

# T068-7 终审报告（attempt-002，打包定点返工）

## 0. 结论

**通过**，无阻塞项，不退回。

- 候选补丁（相对返工基线 3968f297 的四个文件）逐条符合合同 v3 第 17 步的三组改动；没有弱化测试、没有为过测试写的特判、没有悄悄扩大的范围。
- D01–D14 逐条有实跑证据，不是自述；JEV 两条「需关注」复核后都不成立。
- 站主冒烟条目按合同仍归站主（未做），不构成本轮阻塞项。

## 1. 候选核对（对照合同 v3 第 17 步，逐组）

先读源码再读检查记录，结论如下。

| 组 | 合同要求（v3 第 189–194 行） | 候选实况（实读工作树） | 判定 |
| --- | --- | --- | --- |
| 17a | 根 `.gitignore` 删掉 attempt-001 追加的注释行与规则行两行，与 T067 基线 `3c65ca27f67c682fb466ba8c5166d313cacc9421` 逐字相同；`desktop/` 开头的非注释行仍恰为三行 | 实读 `.gitignore`：无 T068 注释行、无 `desktop/installer/build/` 规则行；`desktop/` 开头的非注释行恰为 `desktop/**/node_modules/`、`desktop/**/dist/`、`desktop/web/gate-probe/` 三行，其余段落与基线同形 | 合规（与基线「逐字相同」这一条由两处独立核对支撑：执行报告的 `git diff 3c65ca27… -- .gitignore` 输出为空 + 战后门禁在候选树上的同一条实测） |
| 17b | 新建 `desktop/installer/.gitignore`，内容恰好一行 `build/`，末尾一个换行，不写 `node_modules/`、`dist/` | 实读：7 字节，内容 `build/` 一行（无注释、无其它行） | 合规 |
| 17c1 | `desktop/installer/tests/packaging.test.js` 那条 `.gitignore` 用例改成新落点口径：仍用既有 `REPO_ROOT` 读根 `.gitignore`，断言含 `desktop/**/node_modules/` 与 `desktop/**/dist/`、**不含** `desktop/installer/build/`；用既有 `INSTALLER` 读 installer 的 `.gitignore`，非空行恰为 `["build/"]`；标题体现新落点；不许软化、吞失败、skip；该文件其它内容一字不动 | 实读：标题改为「暂存目录由 installer 自己的 .gitignore 忽略，根 .gitignore 不含它、原有两条 desktop 忽略还在」；两条 `lines.includes(...)` 正面断言 + 一条 `!lines.includes("desktop/installer/build/")` 反向断言 + 一条 `assert.deepEqual(installerIgnores, ["build/"])`；路径用 `path.join(REPO_ROOT, ".gitignore")` 与 `path.join(INSTALLER, ".gitignore")`（既有常量，未新增常量）；补丁里这个文件只有一个 hunk，其它用例、变量、写法与 `scripts.test` 清单未动；全文件无 `skip`/`todo` | 合规，断言是双向的（不是「只查存在」） |
| 17c2 | `desktop/installer/README.md` 那句改成指向新落点，措辞照合同第 193 行；`desktop/installer/build/` 字样保留；其它段落一字不动 | 实读：该句与合同第 193 行逐字一致（只差一个硬换行），三个记号 `desktop/installer/.gitignore`、`忽略 \`build/\``、`desktop/installer/build/` 都在；补丁里这个文件只有一个 hunk | 合规 |

补丁只有这四个文件：`changes.json` = A1 M3 D0 T0；`scope.json` = 四项全 `in_scope`、`violations: []`（`.gitignore` 的 `sensitive_file` 只是提醒，合同的 17a 明确允许这一处改动）。合同第 17 步末句要求的「其余 14 个文件一个字都不动」由「候选相对返工基线只有这四个文件的差异」机械保证。

## 2. DoD → 证据映射（D01–D14 全部在表内）

| DoD | 证据（内核独立复跑的检查 / 实读源码） | 具体断言或实况 |
| --- | --- | --- |
| D01 | V05（`npm --prefix desktop/installer run build`，日志在 attempt-002/checks/01/V05.log） | 日志两行 `OK: dist\Themis Tally Setup 0.0.0.exe` 与 `OK: dist\win-unpacked\Themis Tally.exe`；build.js 的 `checkProducts` 用 `statSync().size === 0` 判非空 |
| D02 | V06（`OK: verify`）+ 实读 `desktop/installer/scripts/verify.js` | `checkWeb()` 比对 `resources/web` 与 `desktop/web/dist` 的文件清单且逐文件 `a.equals(b)`；恰好两个 `.woff2`；`licenses/OFL.txt` 在；`checkAsar()` 断言 `assets/icon-16|32|256.png` 三个图标在 |
| D03 | V06 + verify.js 的 `fuseStates`/`checkFuses` | 打包 exe 五项逐项判（前三关、后两开），开发态 `desktop/shell/node_modules/electron/dist/electron.exe` 再判一次（前三开、后两关）；按输出字面 `  <Name> is Enabled|Disabled` 解析，不只看退出码 |
| D04 | V06 + `checkAsar()` | asar 清单里出现任何含 `node_modules` 的条目即 FAIL；另禁 `tests/`、`README.md`、`package-lock.json` |
| D05 | V06 + `checkAsar()`/`checkNoUpdateFile()` | asar 内 `package.json` 的 `name=themistally-desktop-shell`、`productName=Themis Tally`；`resources` 下（及子目录）无 `app-update.yml` |
| D06 | V07 `# pass 380`（V07.log:2289–2290）、V04 `# pass 11`（V04.log）+ 实读 `desktop/shell/src/paths.js` | `shellAssetsRoot` 非打包态返回 `path.join(opts.dirname, "..", "web", "dist")`（与原式逐字相同）；打包态才走 `resourcesPath/web` |
| D07 | V06（`resources/service/themis-ui.exe` 在且非空）+ V07 的 `packagedservice.test.js` | `packagedServiceCommand` 返回 `[exe, "--pyargs-b64", base64]`，pyargs 恰好 8 键；`packagedservice.test.js` 真跑 `createShellApi`：注入 `serviceExe` 时控制器拿到的命令/env 走打包态，不注入或空串时与 `serviceCommand` 逐字相同且 env 就是 `process.env` 本体 |
| D08 | V06 + `checkServiceProgram`/`checkAutoloadOff`/`checkBunBeBun` | `build/service/build-meta.json` 的 argv 含两个 `--no-compile-autoload-*`；临时目录里 `.env`/`bunfig.toml` 的 preload 标记文件不出现且退出码仍为 2；`BUN_BE_BUN=1` 时 `--version` 打印 1.4.2、不带时不打印；`serviceEnv` 删 `BUN_BE_BUN` |
| D09 | G01 `16 passed`（G01.log） | 门禁基准 16 条（S01–S13 + P01–P03）全绿；S12 断言 installer `.gitignore` 非空行恰为 `["build/"]`、S13 断言 README 新落点三个记号 |
| D10 | R01 `1239 passed`（R01.log:19）、R02 `71 passed`（R02.log） | 全量 67 份旧门禁与基线同口径全过；上一轮唯一红的 `test_gate_t002_baseline.py::test_g4_gitignore_append_only_and_effective` 已转绿 |
| D11 | `scope.json` | 四项全 `in_scope`，无越界、无删除、无类型变更 |
| D12 | V04（改的就是这条用例自己，`# pass 11`）+ 补丁实读 | 那条用例断言是双向的、没被改软；六份旧门禁与 `tests/test_gate_t002_baseline.py` 不在补丁里（一字未改） |
| D13 | G01 的 S13 + 实读两份 README | installer README 有前置条件、命令、产物位置、读 fuse 的命令、站主冒烟条目五要素，且忽略规则那句已指向新落点；`desktop/shell/README.md` 的「## 打包后的路径」是文末新增一节（既有「## 安全设置」等段落在前、未动） |
| D14 | R02 + V04 + `scope.json` + 实读 | 根 `.gitignore` 与 T067 基线同形、`desktop/` 三行不变；installer `.gitignore` 一行 `build/`；两处旧落点引用已同步（README 与 packaging.test.js） |

说明：内核对 attempt-002 的独立 check run（`checks/01/checks.json`）把 G01/R01/R02/V01–V07 全跑了，`covers_all_required: true`、`all_required_passed: true`、`candidate_files_modified: []`、`unexpected_files_by_checks: []`。执行报告说 V01/V02 本轮没重跑，但内核复跑时它们也全绿，没有留下未验证项。

## 3. 门禁与变异核对（战后门禁）

- 白盒 W01–W06（`evidence/whitebox-*.py`）断言实在，不是空心：W01 断言 attempt-001 的注释行与规则行**都**不在根 `.gitignore` 且 `desktop/` 开头的非注释行恰为那三条；W02 按字节断言 installer `.gitignore` 末尾有换行且非空行恰为 `["build/"]`；W03 用 `git check-ignore -v --no-index` 实测「build/app、build/service 由 installer 自己的规则忽略」「dist/、node_modules/ 由根规则管、installer 不重复写」「六个要提交的文件一个都不被误伤」；W04 比对合同第 193 行的措辞（去空白）并断言旧措辞不在、且 `desktop/installer/build/` 字样仍在；W05 用正则确认双向断言存在且无 `skip/todo`；W06 真跑 `node --test --test-reporter=tap packaging.test.js` 并要求 `# pass N`。
- 变异（`mutations.json`）：M01/M02 打根 `.gitignore`、M03/M04 打 installer `.gitignore`、M05/M06 打 README，`caught: 6 / missed: 0`，无 `expect_missed`、无 `equivalent`、无 `unmutated` 逃生口；`files_left_modified: []`（还原干净）。内核对 M01/M02/M04 提的「插入型变异」提醒（M02 只加回注释行、M04 只加一行 `node_modules/`）经核对属于真会被 W01/W02 抓住的行为改变，不是无效变异。
- 白盒文件与 `mutation-spec.json` 是本次核验件，不在候选补丁里（`changes.json` 只四个文件），不进仓库。

## 4. 实现忠实度抽查（attempt-001 继承的部分）

这是本片第一次走终审，故对继承实现做抽查（合同第 1–16 步的规格）：

- `desktop/installer/scripts/build.js`：前置检查 → `stageApp()` 只拷 `main.js/preload.js/shell-preload.js/package.json/src/assets` → 编译服务 → 调 electron-builder（`--win nsis --x64 --publish never --config <绝对路径>`，用 `process.execPath`，不经 shell）→ `checkProducts()` 打两行 `OK:`。无硬编码测试输入、无空异常处理、无为过测试的特判。
- `desktop/installer/scripts/verify.js`：十项检查各自 `fail()` 一行 `FAIL:` 并非 0 退出；asar 用 `@electron/asar` 的 `listPackage`/`extractFile` 读；fuse 逐项判状态。逻辑与合同第 7 步逐条对应。
- `desktop/installer/electron-builder.json`：`appId`/`productName`/`extraMetadata.productName`/`asar`/`npmRebuild`/`publish:null`/`electronVersion 44.9.0`/`electronDist`/`directories`/`files` 排除项/`extraResources` 两条/`win.target nsis`/`win.icon`/`electronFuses` 五项，逐项与合同第 2 步一致。
- `desktop/shell/src/paths.js`：纯函数、不 `require("electron")`、无 t030 禁词；开发态返回值与原式逐字相同。
- `desktop/shell/src/service.js`：`packagedServiceCommand` 的 8 键 pyargs、`serviceEnv` 的六个变量按大写比较换名 + `THEMIS_PARENT_NAMES` + Windows 守卫 + 删 `BUN_BE_BUN`，与 `scripts/pi_dispatch.py` 的 `handoff_env` 口径一致；开发态 `serviceCommand` 未动。
- `desktop/shell/main.js`：`root = shellAssetsRoot({isPackaged: app.isPackaged, …})`、`serviceExe: serviceProgramPath({…})`，打包态分流成立。
- `desktop/shell/tests/{paths,packagedservice}.test.js`：require 真实实现并真跑（含 `createShellApi` 的注入/不注入两条路），不是把业务逻辑抄一份进测试。

## 5. 执行概述 / 门禁记录 / JEV 三方对账

- 执行报告的 DoD 自述与内核 check 记录逐条对得上：D01–D14 引用的检查（V05/V06/V07/V04/G01/R01/R02/scope）全部在内核独立复跑里存在且退出码 0；报告给出的数字（G01 16 passed、R01 1239 passed、R02 71 passed、V04 # pass 11、V07 # pass 380、V05 两行 OK:、V06 OK: verify）与日志逐字一致。
- 内核摘要里的线索逐条对上：「掩盖退出码的写法（3 条命令）」是 `ls`/`grep` 探索命令加 `|| true`，不是检查命令；所有必要检查都由内核另跑并留了真实退出码，不影响任何 DoD 结论。「删除了 1 行含断言的代码」正是合同 17c1 要求改的那条用例（断言换口径、变双向，未删未软）。没有「临时路径写死」「自述与实际不符」的情形。
- JEV（6j-jev）两条「需关注」复核后都不成立：
  - 「自行解读合同」p=0.94：执行报告的 JSON `interpretations` 明确列了两条并附合同原文与理由（R01 跑全量 vs 只跑相关部分；V01/V02 与 prepare 的 S01/S02 等价且 `desktop/web/**` 未动），不是无声解读；合同 v3 第 195 行也确实允许 G01/V01–V03/V05–V07 不重跑但要写明理由。
  - 「自述完成而无证据」p=0.91：14 条 DoD 逐条都能落到实跑检查或本次 review/scope 证据上（见 §2），不存在无证据的 done。

## 6. 门禁端举证的候选缺陷

本回合输入没有「门禁端举证的候选缺陷」一节；战后门禁自报无 candidate_defects（`无候选缺陷`），与本终审的核对结果一致。

## 7. 非阻塞发现（建议，不挡；由站主决定）

1. **build.js 的 `ensureElectron()` 与合同「构建脚本自己不下载 Electron」有出入**：`electron/dist/electron.exe` 缺失但 `node_modules/electron/install.js` 在时，它先跑 install.js（优先本机 Electron 缓存，缓存没有且有网时会下载），失败才打合同那句 `ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci` 并非 0 退出。触发路径明确（无 Electron 缓存 + 有网络）。这条在 attempt-001 的执行报告 `interpretations` 里已声明（理由：本机 npm 11.17 拦 install 脚本，直接报错会让 V05 在门禁机上必失败），合同 v3 也把它记成事实与限制（「本机若想省掉每次构建跑一遍 electron install.js，可在本机 npm approve-scripts electron」），属已披露的既定做法，不作为本轮阻塞项；若站主要严格回到合同措辞，改法是让 `desktop/shell` 的 `npm ci` 真落 electron/dist（或在 README 写明本机需 approve-scripts）。
2. 执行报告说「删掉上一轮**末尾**追加的两行」，实际那两行追加在 `desktop/web/gate-probe/` 之后（不是文件末尾）；结果一致，只是措辞不准。
3. 内核摘要提到执行中有 3 条命令用 `|| true` 抹掉管道退出码（都是探索用 ls/grep），执行报告未提；必要检查由内核独立复跑过，不影响任何结论，但执行端的习惯值得提醒。
4. 站主冒烟条目（GUI 首次启动页、切仓库、结束 `themis-ui.exe` 进程）按合同归站主，仍未做；不真装 NSIS 安装包是合同 Non-goals（非缺陷）。
5. 工作目录里遗留战后门禁的核验件 `tests/test_gate_t068_whitebox.py` 与 `mutation-spec.json`（不在候选补丁内），提交交付物时不要把它们当成交付内容带进仓库。
6. 留仓门禁的长期风险提醒（非本轮缺陷）：S11「不许新增 reason 错误码」是对共享文件 `desktop/shell/src/shellapi.js` 的全局否定；S07/S09/S10 连注释一起扫 t030 禁词。本轮这两处未动。

## 8. 交差

结论：通过。退回：无。阻塞项：无。

Verdict: PASS
