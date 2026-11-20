# 复审记录：t067-desktop-tray attempt-001（七端信箱 hub）

- 合同：t067-desktop-tray.v1（base 1db19c8d058f5866f2cc872f76f939dbffbb34bf）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（glm-5.3，思考档位要求 high、生效 未回报；回合 20261120T092315950132Z-b072），终审报告如下

## 终审报告

# T067-7-audit-post 报告（终审）

## 结论: 通过

## 一、候选补丁源码逐条对合同（attempt-001，候选树 720b5d59，补丁往返校验一致）

- `src/tray.js`（22 行）：`trayTooltip` 的 U+2014 前缀两侧各一个半角空格、空串/非字符串退回 `Themis Tally`；`closeAction` 三标志只认严格 `true`、缺字段等价于假——与 Behavior contract 逐字一致；不 require electron。对 `src/tray.js` 与 `tests/tray.test.js` 的禁词扫描（dialog、Notification、fetch(、rename(、writeFile、appendFile、mkdir(、unlink(、autoUpdater、crashReporter、persist:、shell: true、showItemInFolder、openExternal、net.request、require("electron")、ipcMain.on、ipcRenderer.send）零命中。
- `main.js`：①require 加 Tray/nativeImage 与 `./src/tray.js`；②`let tray/quitting` 在 second-instance 注册与 `const root` 之间，`showMainWindow` 紧随其后定义（三元先 serviceWindow 后 shellWin、isMinimized→restore→show→focus、双空早退；函数体内无 createSettingsStore/createHostRelay/registerHostIpc/openShellWindow/new BrowserWindow），落在 T064 S07 的 1800 字窗口内；③close 监听挂在 trackWindow 成功之后、`closedByShell = true` 之前，实参逐字 `{ quitting, current: serviceWindow === opened, gone: serviceGone }`，判 hide 才 preventDefault+hide；④`ensureTray` 只在 `tray === null` 建一个 Tray（图标 `path.join(__dirname, "assets", "icon-32.png")`）、菜单两项 click 分别接 showMainWindow 与 app.quit、`tray.on("click")` 接 showMainWindow、before-quit 只在该分支注册一次、`setToolTip(trayTooltip(name))` 在分支外（每次 onRunning 换提示）；⑤before-quit 次序逐字照合同 D5 的 7 步（每次 preventDefault → if(quitting) return → 置真 → 销毁托盘并置空 → 服务窗口活着就 close+return → 否则关活 shellWin → 都不在不做事）；⑥两处 `app.exit(1)` 前各一行 `if (tray !== null) tray.destroy();`；⑦设置窗口 closed 加 `isVisible()`，`serviceWindow.focus(` 形状保留；⑧app.exit(0)/app.exit(1)/app.exit(code) 字面量照留；⑨带参数分支（whenReady 后半）一字未动。D09 计数逐项目视核对（new BrowserWindow 1、runShell( 1、registerShellIpc( 1、createHost( 2、ipcMain.on 3、SERVICE_STATE_CHANNEL 订阅 1、requestSingleInstanceLock/"second-instance" 各 1、`.abort()`/`.stop()`/`服务没有以 0 正常退出`/`app.exit(0)` needle 在、settingsWin.close() 在 flow.stop() 之前）。
- 边界推演（均与合同一致，无偏离）：隐藏窗口下点 [退出] → quitting 放行 close → tracked.closed 既有收尾（先关设置窗口、flow.stop、0 退出才 app.exit(0)）；最后一个窗口自然关而托盘还在时，before-quit 拦下、双窗口都不在则不做事，交给 L446-452 以 app.exit(0) 收（合同 D5 第 7 步写明的路径）；before-quit 重入被 `if (quitting) return` 挡住；切换仓库 current 为假放行、托盘不重建、下次 onRunning 换提示；意外退出 gone 置真放行、兜底 exit(1) 前销毁托盘。
- `package.json` 只改 scripts.test 一行（tray.test.js 加清单末尾、tap 在前）；devDependencies 仍 electron 44.9.0——dependency_manifest_changed 警告确认为误报（W11 亦钉）。
- `README.md` 六处句子、新增「## 托盘」一节（在 ## 外壳页 与 ## 外观 之间）、冒烟第 8 条逐条对上合同；「外壳页在本片就位」全文件一处；带参数那条冒烟与退出码表 1 行未动；「## 托盘」一节没有出现「外壳页在本片就位」。
- `tests/test_gate_t064_baseline.py` 恰好三处改动：L515 断言翻转 + L506 docstring + L40 模块头（快照实文件核对一致）；scope.json 显示全部改动为 A2/M4/D0、violations 空——D11 成立，T060 S05 L399 与 T033 L356 的提示语必然未动（这两份文件不在 diff 里）。
- `tests/tray.test.js` 与实现在一审裁定的分歧点自洽：`{quitting:false,current:true}` 断言为 hide（未照 Step 3 字面写成 allow）；8 种布尔组合、缺字段、非对象、严格 true 边界（含 quitting:1 → hide）均为真断言；无硬编码绕过、无空 catch、无为过测试而写的特判，无悄悄扩大的范围。

## 二、检查与门禁记录

- 内核独立检查（fresh 工作区、候选树=补丁往返 720b5d59）：V01 退出码 0 且匹配 `# pass [1-9]\d*`（366 通过）、G01 12 passed、R01 全量 1227 passed in 1464.92s。全绿有独立依据，不依赖执行器自述。
- 执行器只跑了 R01 的 12 份相关门禁（合同 Step 14 允许「跑改动相关的检查即可」），报告如实标注「R01(相关部分)」并给出取舍理由（其余各份经 grep 核实只读 desktop/web 与 ts）；未跑部分由内核全量补上并通过——不是隐瞒，不算弱化。
- 战后门禁白盒 `tests/test_gate_t067_whitebox.py` 通读全文：W01/W02 是真跑 `src/tray.js` 的 node --test 探针；W03–W10 是剥注释后的精确形状断言（require 接线、状态变量位置、三元逐字、close 实参逐字、ensureTray 分支内外、before-quit 次序、两处销毁、isVisible、调用点三元）；W11 动态列 tests/*.test.js；W12 README 语义；W13 T064 新旧断言。无空心断言。
- 变异 30/30 caught、0 missed、无 equivalent、无 unmutated、无 expect_missed；抽查 M14（去 preventDefault）落在 W07 的真断言失败、M27（scripts.test 去 tray.test.js）落在 W11 的真断言失败，均为有意义变红，不是收集错误。
- 门禁说两个测试文件不需变异，逐条裁定成立：`desktop/shell/tests/tray.test.js` 是新文件，其弱化不改变产品行为（产品行为由 W01/W02 探针、T067 基准门禁与本次人工阅读独立钉住）；`tests/test_gate_t064_baseline.py` 的唯一改动就是合同指定的断言翻转，W13 钉了「新在、旧不在」。
- 白盒文件与变异清单只用于本次核验、不进仓库，本报告未把它们当作回归测试提意见。

## 三、JEV 与执行报告自述核对

- JEV「自述完成而无证据 p=0.93」：D11/D12/D13 按合同本就只以 scope、review 为证据；内核 scope 检查（0 越界）+ 全量 R01 + 本终审对两份门禁完整 diff 与 package.json 的人工核对补齐了证据，逐条对上，无自述不实。
- 内核摘要线索逐条对上：事件流（8891 行）无临时路径、无可疑命令、无工作树外路径、无残留进程；被管道掩盖退出码的命令，执行器已用「V01 exit=」「G01 exit=」回显补跑，且内核独立检查已复证；`.pytest_cache/` 为被忽略产物，不在候选里；运行期间规划路径变化（t066 v2 合同）是规划端自身行为，与执行端无关；工具错误 1 次未影响结果。

## 四、非阻塞意见（不挡，仅记录）

- 合同 D02「既有 23 份测试文件」实为 22 份，一审已记措辞瑕疵，S02/W11 动态核对不写死份数，不影响红绿。
- 站主冒烟按 README 第 8 条走；D13 的三条仓库外风险（隐藏窗口页面计时器节流影响 T066 通知、凭据小窗父窗口隐藏时的表现、托盘提示长度上限）留给冒烟观察。

Verdict: PASS
