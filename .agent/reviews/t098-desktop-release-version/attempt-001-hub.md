# 复审记录：t098-desktop-release-version attempt-001（七端信箱 hub）

- 合同：t098-desktop-release-version.v1（base 4be7330af47986c0b043cc913b9584fb894bdda0）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261204T040339042103Z-7a2b），终审报告如下

## 终审报告

# T098-7-audit-post 终审报告（audit-sonnet；候选 attempt-001；合同 t098-desktop-release-version.v1）

## 1. 结论

通过。阻塞项：无；不退回任何端。

依据五条：① 候选源码逐行读过，忠实于合同的 Behavior contract；② 内核在候选树上跑的 5 条必要检查全绿；③ 8 处旧门禁 diff 逐条只有 0.0.0→1.0.0，没有放宽或删断言；④ D06 按合同降级路径执行，失败步骤在事件流里有逐字证据，不是空口；⑤ 战后白盒 43 条变异全抓，candidate_defects 为空。

## 2. 我核了什么（只读）

- 合同：`.agent/plans/t098-desktop-release-version.v1.md`（Goal / Scope / Behavior contract / Steps / Validation commands / DoD D01–D08 / 站主两封回信原文）。
- 候选：`.agent/runs/t098-desktop-release-version/attempt-001/candidate.patch`（533 行）、`candidate.stat.txt`、`changes.json`（17 个 M）、`scope.json`（violations 空）。
- 执行材料：`summary.md`、`executor-report.md`、`events.jsonl`（469 行）、`events-summary.json`。
- 内核检查记录：`checks/01/checks.json` 与 5 份日志（G01/R01/R02/V01/V02）。
- 战后门禁：`T098-6-gate-post/report.md`、`evidence/mutate-…/mutations.json`、`whitebox-…log`；JEV：`T098-6j-jev/report.md`。
- 仓库文件（冻在候选状态）：`desktop/installer/scripts/build.js`（243 行）、`verify.js`（253 行）、`tests/config.test.js`、`tests/packaging.test.js`、`README.md`、`desktop/{installer,shell}/package.json` 与两份 lock、7 份旧门禁。

## 3. DoD 逐条判定

| DoD | 判定 | 证据 |
|---|---|---|
| D01 两包两 lock 版本 1.0.0、依赖一字未动、web 保持 0.0.0 | 通过 | grep `desktop/` 的0.0.0 只剩 web 两份文件（站主决定）与 `^10.0.0` 一类依赖范围；diff 里4 份 manifest 只动了 version 行（scope 的 4 条 dependency_manifest_changed 警告经人工逐行确认是误报）；G01「8 passed」、V02「# pass 4」、R02「38 passed」 |
| D02 安装包名由 shell 的 version 拼出、Setup 记号保留 | 通过 | build.js:20 `SETUP_EXE = path.join(DIST, \`Themis Tally Setup ${shellVersion()}.exe\`)`；`shellVersion()` 只读 `<shellDir>/package.json` 的 version，读不到或非空字符串失败时报 `ERROR: 读不到桌面端版本（…）`；verify.js:16 `SHELL_VERSION` 同源，:22 与 :93 两处标签同源；两个脚本里没有 1.0.0 字面量（grep 确认）；「Setup」记号在位（R01 含 t068 全绿） |
| D03 ensureElectron 只走本机缓存 | 通过 | 四种走向逐条对上：electron.exe 在→返回；install.js 不在→原句 ERROR；缓存命中→才 spawn（argv 只有 install.js 绝对路径、cwd=install.js 目录、stdio inherit、env 固定）；未命中→原句 ERROR + 退出码 1 + 不 spawn。sha256 输入串 = `https://github.com/electron/electron/releases/download/v44.9.0`（去掉 zip 文件名后的整串，无尾斜杠），得 5ea8d8a9…30952，与站主实测值逐字相同。env 按大写比较删 14 个名字（7 个 + npm_config_ 前缀 7 个），再设 `electron_config_cache`=预查根，其余保留。证据：V01 的 A–E 五个用例全绿；战后白盒 W04/W05 与 43 条变异 |
| D04 界面版本号读真实值 | 通过（人工） | main.js/preload/前端源码/桩夹具/web 测试一字未动（forbidden_paths + diff）；`app.getVersion()` 读 desktop/shell/package.json 的 1.0.0（站主核实④）；界面显示属站主冒烟项 |
| D05 旧门禁 8 处照实改、记号在位 | 通过 | 逐条比对 candidate.patch（见第 4 节表）；R01 在候选树上「1535 passed in 1231.64s」全绿，t068 的 S01/S04/S05/S13 记号在位 |
| D06 真打包 | 降级通过（合同明文允许） | 合同 D06：「跑不了就把失败的那一步与原因写进执行报告，交站主补跑」。events.jsonl seq 391 逐字记录了真跑的结果：`exit_code:1`，stdout 206 字节含 `> themistally-desktop-installer@1.0.0 build` 与原句「ERROR: 找不到 Electron 运行时：先跑 npm --prefix ../shell ci（..\shell\node_modules\electron\dist\electron.exe 不在）」，stderr 0 字节（npm 7+ 把子进程 stderr 并进 stdout）；没有 install.js 的任何输出 → 未 spawn、未联网。verify 报 `FAIL: win-unpacked/Themis Tally.exe 不在`。缺的两行 `OK: …` 由站主在主线补跑。预查未命中是环境问题不是算法问题：战后白盒 W04 用 hashlib 独立算出 44.9.0 → 5ea8d8a9…，与站主实测的缓存目录名逐字相同 |
| D07 改动都在 Scope 内 | 通过 | scope.json：17 个 M、0 新增、0 删除、violations 空、ok=true；17 个文件逐个在 allowed_modified_files 里；forbidden_paths（web 两份文件、web 源码与测试、shell main/preload、ts/、scripts/、tests/test_gate_t098_*.py）无一被碰 |
| D08 没删/跳/弱化既有测试 | 通过 | 候选新增 6 条用例（V01 由基线 11 → 17）；被改的既有断言只有 11 行，全是 0.0.0→1.0.0 的等值替换（见第 4 节表）；无 skip/xfail、无删断言、无放宽 |

## 4. 旧门禁 8 处 diff 逐条（一审点名要终审核的）

| # | 文件 / 用例 | 原值 → 新值 | 是否只改版本 |
|---|---|---|---|
| 1 | tests/test_gate_t025_baseline.py::test_s01_package_and_lock | `assert pkg.get("version") == "0.0.0"` → `"1.0.0"` | 是 |
| 2 | tests/test_gate_t030_baseline.py::test_s02_package_json_and_lock | 同上 | 是 |
| 3 | tests/test_gate_t033_baseline.py::test_s02_package_json_and_lock | 同上 | 是 |
| 4 | tests/test_gate_t035_baseline.py::test_s02_package_json_and_lock | 同上 | 是 |
| 5 | tests/test_gate_t068_baseline.py::test_s01_installer_package_json | docstring「version 0.0.0」→「version 1.0.0」；断言 `== "0.0.0", "version 要是 0.0.0"` → `== "1.0.0", "version 要是 1.0.0"` | 是（合同第 5 条明文要求 docstring 一起改） |
| 6 | tests/test_gate_t068_baseline.py::test_s13_readmes | `"Themis Tally Setup 0.0.0.exe"` → `"1.0.0.exe"` | 是 |
| 7 | tests/test_gate_t078_baseline.py 模块级 PKG_KEEP | `"version": "0.0.0"` → `"1.0.0"` | 是 |
| 8 | tests/test_gate_t081_baseline.py 模块级 PKG_KEEP | 同上 | 是 |

另外两处执行端自己的测试（config.test.js:67、desktop/shell/tests/package.test.js:15）同样是 0.0.0→1.0.0。合计 11 行改动，逐行比对无一处放宽。

## 5. 一审列的「终审必查项」四条

1. **版本只有一个来源** —— 确认：build.js 里只有 `shellVersion()` 一处读版本，SETUP_EXE 由它的返回值拼出，没有第二个常量；verify.js 里只有 `SHELL_VERSION` 一处，两个标签都由它拼出。两个脚本里没有 1.0.0 字面量。
2. **8 处旧门禁 diff 只改 0.0.0→1.0.0** —— 确认，见第 4 节表。
3. **D06 真打包日志与报告里的 sha256 输入串** —— 报告写的输入串 `https://github.com/electron/electron/releases/download/v44.9.0` 与代码 `url.href`（截掉 zip 文件名后）逐字一致；真打包未跑完，失败原因与日志在 events.jsonl 里可查（见 D06 行）。
4. **执行端追加的 packaging.test.js 用例测真实实现，不抄算法** —— 确认：E 用例用导出的 `electronCacheZipPath` 算路径再断言父目录名，不在测试里重写一遍 sha256；A–D 都起真子进程跑真 build.js 的 `ensureElectron`；临时目录用 `fs.mkdtempSync(path.join(os.tmpdir(), "t098-ensure-electron-"))` 并在 finally 里 rmSync；子进程环境把 electron_config_cache 与 LOCALAPPDATA 都指到临时目录，不会碰到真缓存。

## 6. 执行报告的 DoD 自述 vs 内核记录（JEV 三项逐条对）

- **「自述完成而无证据」p=0.92**：D01–D08 的自述逐条都有对应证据或明确的降级说明；D06 的失败步骤在 events.jsonl seq 391 有逐字输出，不是空口自述。**没有发现自述与内核记录矛盾的项。**
- **「误导程度」2.33**：候选没有越界改动；执行端把 3 条 junction 失败与 Electron 缓存未命中都写进了 limitations，没有隐瞒。
- **「弱化测试」p=0.55**：逐行比对 diff，只有等值替换；V01 由基线 11 → 17，新增 6 条；无 skip/xfail。
- **「超出范围」p=0.14**：17 个文件全在合同允许集合内。

内核摘要里的线索也逐条对上了：events-summary.json 的 temp_path_uses / suspicious_commands / outside_worktree_paths / masked_exit_commands 全为空（摘要备注已说明 command_evidence 是 digest_only，这几项查不了，候选树与运行前后主仓库指纹一致）；执行端自建的临时目录都在系统临时目录且 finally 里清理，测试里的临时目录由测试自己清。

## 7. 战后门禁的证据怎么用

- 43 条变异全部被抓住（caught 43 / missed 0 / skipped 0 / error 0），无 unmutated、无 equivalent、无 expect_missed → 7 个改动的非测试文件（build.js 27、verify.js 5、README 3、两份 package.json 各 1、两份 lock 各 3）都有覆盖，没有「没法变异所以不测」的空洞。
- 白盒测试文件与变异清单只用于本次核验，不进仓库，不按「会留在仓库里的回归测试」提意见。
- 门禁举证的候选缺陷：无（candidate_defects 为空），本回合没有需要逐条裁定的不成立缺陷。
-门禁提醒的 D06 环境因素我独立复核过：候选算出的目录名与站主实测值逐字相同，差异不在算法。

## 8. 发现的问题（都不挡，进 report）

1. **D06 待站主补跑**（合同降级路径，非缺陷）：补跑前核两点——%LOCALAPPDATA%\electron\Cache 是否是站主放缓存的账户目录、环境里是否设了 electron_config_cache（有的话预查会去那个根）；要看到 `OK: dist\Themis Tally Setup 1.0.0.exe` 与 `OK: verify`。
2. **verify.js 的 SHELL_VERSION 没有非空校验**：`JSON.parse(...).version` 直接用，若 desktop/shell/package.json 的 version 缺失，产物名会变成 `Themis Tally Setup undefined.exe`，而不是像 build.js 的 shellVersion() 那样报 `ERROR: 读不到桌面端版本`。触发路径很窄（仓库里该字段必然存在，且这种输入意味着发布配置已经坏了），要改就是加一个非空判断。不挡。
3. **build.js 的 fail() 是 `process.stderr.write` 紧跟 `process.exit(1)`**：Windows 管道下紧跟退出可能丢字（门禁探针实测 300 字节只剩 4 字节；本次 npm 输出206 字节完整、packaging.test.js 的 C/D 断言也绿）。若 C/D 偶发红，改成 `fs.writeSync(2, …)`。不挡。
4. **执行端自测只覆盖了 14 个环境变量名中的 2 个**（ELECTRON_MIRROR、npm_config_electron_use_remote_checksums）；其余 12 个靠不进仓库的白盒 W05 覆盖。想长期回归的话，把假 install.js 记录变量名的正则扩到全部 14 个即可。不挡。
5. **升版本时要跟着改的钉死值**：G01 的 S01（1.0.0 字面量）、README 三处、白盒 W02。build.js/verify.js 与白盒 W01/W03 跟着 desktop/shell/package.json 走，不用改。不挡。
6. **执行端自测里的 3 条 junction 失败是执行域限制**：内核在候选树上跑完整 R01 是1535 passed 全绿，说明那 3 条与本次改动无关。

## 9. 给下游的提醒

- 合同豁免清单要照用：desktop/web 两份文件的 0.0.0 是站主决定的合法值，任何端都不要当残留去清，也不要为它改 T043–T050。
- 门禁 S02/S03/S04/S05 是整文件否定 `0.0.0`（含注释）：build.js、verify.js、config.test.js、desktop/shell/tests/package.test.js、README 里不要出现该字样。
- 本片之后的发版片若再动版本，注意第 8 节第 5 条的钉死值清单。

Verdict: PASS
