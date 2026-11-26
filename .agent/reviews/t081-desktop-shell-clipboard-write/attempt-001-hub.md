# 复审记录：t081-desktop-shell-clipboard-write attempt-001（七端信箱 hub）

- 合同：t081-desktop-shell-clipboard-write.v1（base b2109c39dc2e12629029bf7829f4e67cc32025bb）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261126T171019827201Z-78c4），终审报告如下

## 终审报告

# T081-7-audit-post 终审报告（审核端 audit-sonnet）

**结论：通过**（无阻塞项，不退回任何一端）。

## 1. 这一轮我读了什么

- 合同 `.agent/plans/t081-desktop-shell-clipboard-write.v1.md`（全文）
- 候选补丁 `attempt-001/candidate.patch`、`changes.json`、`scope.json`
- 工作目录里的候选源码：`desktop/shell/main.js`（618 行）、`desktop/shell/src/permissions.js`、`desktop/shell/tests/permissions.test.js`、`desktop/shell/package.json`、`desktop/shell/README.md`（:240）
- 执行概述与执行报告 `attempt-001/summary.md`、`executor-report.md`
- 内核的检查记录：基线 `baseline/01/{checks.json,V01.log,V02.log,G01.log,R01.log}`、候选 `attempt-001/checks/01/{checks.json,V01.log,V02.log,G01.log,R01.log}`
- 战后门禁 `T081-6-gate-post/{report.md,report.1.md}`、白盒文件 `evidence/whitebox-20261126T165024556515Z.py`（534 行）、`mutation-spec.json`、`mutations.json`、白盒日志
- JEV 判断 `T081-6j-jev/report.md`
- 我自己的一审 `T081-4-audit-pre/report.md`，以及两处真判定 `src/window.js` 的 isServiceUrl、`src/shellprotocol.js` 的 isShellPageUrl

## 2. 候选是不是忠实于合同（逐条看源码）

**第一节（判定模块）**：`src/permissions.js` 共 18 行——`"use strict"`、不 require 任何东西、导出 `module.exports = { allowPermission };`、参数序逐字 `(permission, requestingUrl, allowNavigation)`；五条规则逐条对得上（权限名逐字相等、地址 typeof string、allowNavigation typeof function、调用结果 `=== true`、try/catch 包住调用、永不抛异常、返回严格布尔）。注释两句，只写不明显的约束。词面禁令（t025 七条、dialog/Notification/showItemInFolder/shell.openExternal、ipcMain.on/ipcRenderer.send、require electron、相对路径 require）全文含注释一个都没有。✓

**第二节（main.js 接线）**：顶层 require 一行落在既有 `./src/*.js` require 一带（zoom.js 与 paths.js 之间）；guardedWindow 体内两行与合同逐字相同（只差缩进与引号风格）；接收者是 `userSession.`，即本窗口自己分区的 session；details缺 requestingUrl 时检查处理函数回退 requestingOrigin。注释改成反映新规则的一句话，避开了全部被计数的字面量。计数我逐个数过（按原文、含注释）：`new BrowserWindow` 1、`runShell(` 1、`.protocol.handle(` 1、`createHost(` 2、`ipcMain.on(` 3、`guardedWindow(` 调用 5（第 36 行是定义，不计）、`Menu.setApplicationMenu(null)` 1、`zoom-changed` 0。✓

**第三节（新测试）**：`tests/permissions.test.js` 用 node:test 与 node:assert/strict；不 require electron、**不加载 main.js**（只 fs.readFileSync 读文本）；用真的 isServiceUrl 与 isShellPageUrl；合同点名的 1–7 条覆盖逐条对上；禁止字面量一个都没有（我全目录 grep 过，命中只在 README/main.js/preload 的既有行，新文件零命中）。断言的全是行为，没有断言 permissions.js 自己的源码文本——这一条被战后白盒 W10 独立证实（换成文字不同的等价参考实现后仍全绿、条数相同）。✓

**第四节（README）**：README:240 那一句换成「权限请求与权限检查只放行本窗口自己页面的剪贴板写入（clipboard-sanitized-write）、其余一律拒绝」，同行其余四处字面量（`new BrowserWindow` 只有一处、`persist:`、`setWindowOpenHandler`、`will-navigate`）原样保留；补丁里 README 只有这一个 hunk，别的行没动。✓

**第五、六、七节**：既有门禁与既有断言没被推翻（见第 3 节）；没有新增重试/超时/状态机；判定是纯函数、无状态、无并发面。✓

## 3. 内核的检查记录（权威口径）

| 检查 | 基线 b2109c39 | 候选树 b383845ce | 判定 |
|---|---|---|---|
| V01 `node --test --test-reporter=tap tests/permissions.test.js` | 退出码 1（文件不存在，43 字节） | 退出码 0，`# fail 0` | 绿 |
| V02 `npm test`（desktop/shell） | 退出码 0，`# pass 393` | 退出码 0，`# tests 403 / # pass 403 / # fail 0` | 绿 |
| G01 `pytest tests/test_gate_t081_baseline.py -q` | 退出码 1（10 个 AssertionError） | 退出码 0，`10 passed` | 绿 |
| R01（76 份门禁） | 退出码 0，`1378 passed` | 退出码 0，`1378 passed` | 绿 |

`attempt-001/checks/01/checks.json`：covers_all_required=true、all_required_passed=true、modified_by_checks=false、candidate_files_modified=[]、unexpected_files_by_checks=[]。四条必要检查在候选树上全绿，且检查过程没有改动候选树。R01 与基线同数（1378），说明既有门禁一条没被顶掉。

## 4. DoD → 证据（以内核记录为准）

| DoD | 证据 | 结论 |
|---|---|---|
| D01 判定模块五条规则 | G01（Q1 探针 48 条 eq 全绿；Q3–Q6 十一种改坏写法各被至少一条用例杀死）、V01 十个用例、战后白盒 W09 | 达成 |
| D02 两处接线接同一条判定 | G01 S02；战前门禁 Q5（任一边退回一律拒绝都红）；白盒 W04–W07（真跑 guardedWindow 原文）、W01逐字比对 | 达成 |
| D03 只对本窗口自己的页面放行 | V01 用例 6–9（真 isServiceUrl / 真 isShellPageUrl）；G01 Q1；白盒 W05/W08（两个 session 各认各的来源判定） | 达成 |
| D04 既有测试与门禁照旧、计数不变 | V02 403/403 全过；R01 1378 passed（与基线同数）；我自己数过的计数 | 达成 |
| D05 新测试覆盖每条规则、三个点名变异被杀 | G01 Q3–Q6；白盒 W10（只断言行为）；我逐条读过用例 | 达成 |
| D06 改动在允许集合内、README 与新规则一致 | changes.json / scope.json（A2 M3 D0 T0，violations 空、ok=true）；补丁里只有 5 个文件 | 达成 |

## 5. 执行报告的自述 vs 内核记录（逐条对）

- 范围与文件：自述与 changes.json/scope.json 一致（A2 M3 D0 T0，5 个文件都在允许集合内，forbidden_paths 未碰）。✓
- D01/D02/D03/D05 的自述都能落到具体断言上，没有「自述完成而无证据」的情况。✓
- **不自述的一处**：D04 的自述写「V02：403 条用例 402 过 1 败（junction 用例）」「R01：1413 条用例 1372 过、41 条失败（bun install 建不了 symlink、junction）」，而内核在同一棵候选树上跑出的 V02 是 403/403 全过、R01 是 1378 passed 全过。也就是说执行端那次自跑所在的环境是降级的（bun install 要联网建 symlink、junction 的解析结果不同），内核复跑在带网络的环境里做，两边都照实记录了。执行报告的自述**比事实更悲观**（把环境造成的红算成了失败），不是把红说成绿。
- 判为**不挡**：触发后果是「读执行报告的人会以为有 41 条门禁在红」，不是产品正确性或安全问题；内核记录已经是绿的，不需要改代码或改测试来凑。要补的只是执行报告的措辞（把「41 条失败」改成「执行域内失败，内核复跑全绿」），而执行端这一轮已封版，不值得为一句措辞返工。
- JEV 的「自行解读合同 p=0.94」：执行报告列了 4 条 `interpretations`（README 新句缝回原行、拒绝形状的断言写法、require 行的位置、注释的说法）。我逐条对过合同原文，四条都落在合同留的余地里（合同第二节明确说引号单双皆可，第三节只给判据不给断言写法），没有一条是应当停下来问而没问的实质冲突。✓
- JEV 的「临时路径/可疑命令」线索：内核摘要写明 quizs 事件流只记工具参数摘要（digest_only），这几项查不了。我在 events.jsonl 里能看到的 `C:\Code\ThemisTally\...` 只有内核自己写的 run 产物目录；候选里没有任何绝对路径或临时路径（测试用 `path.join(__dirname, "..", "main.js")`）。✓
- 站主真窗口冒烟：执行报告如实写「未做，只作对照说明」，没有拿它当通过依据。✓

## 6. 门禁端声明的核对（白盒与变异）

- 白盒 9 条在候选上全绿（`9 passed in 1.23s`）。我读了白盒文件本身：W04–W09 不是文本比对，而是把候选 main.js 里 `guardedWindow` 的原文用括号配平取出来、放进 vm 上下文（假 session 按分区记下注册的处理函数、假 BrowserWindow、真的 nextZoomFactor 与 allowPermission、真的 isServiceUrl/isShellPageUrl），照 Electron 的签名真调两个处理函数。W04/W05/W06/W07/W08/W09 的断言都不是空心的（条数由源码数出，不手数）。
- 变异 32 条：mutations.json 里 caught=32 / missed=0 / skipped=0 / error=0，每条 count_found=1（锚点都命中）、退出码都 ≠ 0。我按 spec 逐条看过 old→new：main.js 11 条、package.json 3 条、README 3 条、permissions.js 15 条，每一条都真的改变行为或形状，没有等价变异（如 `perm-url-no-typeof` 去掉 typeof 判定、`perm-catch-allows` 把 catch 改成放行、`main-request-on-default-session` 改到 defaultSession），也没有只改空白的装饰性变异。声明成立。
- 「candidate_defects 为空」：本回合输入没有「门禁端举证的候选缺陷」一节；我自己独立找了一遍（判定模块、接线、计数、README 语义、范围），没有找到真实缺陷。
- 战后白盒文件与变异清单只在 `.agent/mailbox/tasks/T081-6-gate-post/` 下、不进仓库，不是回归测试；门禁端自己写的提醒（W01 依赖 git 里的基线提交、参考实现是门禁端自己写的）按规则不当缺陷提。

## 7. README 的语义真伪（机械检查抓不到的部分，我读了一遍）

新句：「权限请求与权限检查只放行本窗口自己页面的剪贴板写入（clipboard-sanitized-write）、其余一律拒绝」。与代码逐句对得上：请求处理函数只在 `permission === "clipboard-sanitized-write"` 且 `allowNavigation(details.requestingUrl) === true` 时 callback(true)，其余（clipboard-read、notifications、media、geolocation、超串/子串/大小写不同/空串）一律 callback(false)；检查处理函数同一条规则回布尔；「本窗口自己页面」就是每个窗口自己的 allowNavigation（服务窗口按 origin、外壳页窗口按 isShellPageUrl、凭据窗口按它那个 pageOrigin）。句子里没有说假话，也没有多承诺（没说「所有窗口都放行」，也没说「读取也放行」）。✓

## 8. 有没有越界、弱化测试或为过测试而写的特判

- **越界**：没有。5 个文件全在 Scope 里；`desktop/web`、`ts/`、`docs/`、`scripts/`、锁文件、安装器都没动。
- **弱化/删除既有测试**：没有。既有 27 份测试文件一个没改，package.json 只在清单末尾追加一项；R01 与基线同为 1378 passed。
- **为过测试而写的特判**：没有。permissions.js 是通用规则实现（不认具体 origin、不认具体窗口）；新测试里的 `yes = () => true` 只用在「地址不是字符串」那一组，是为了让 typeof 判定成为唯一拒绝理由（合同点名要求），其余各组都用真的 isServiceUrl/isShellPageUrl；静态用例断言的是接线形状（合同「写法钉死」），不是把实现抄一份。
- **空心断言**：没有。判定模块被 main.js 真 require 并在两个处理函数里真用；打包面把 `src/**` 带进 asar（安装器 SHELL_OWN_DIRS 含 `src/`），不是死代码。
- **悄悄扩大的范围**：没有。新增的前向约束只有一条——新测试的静态用例要求 main.js 里两个权限处理函数各只注册一处（合同第 7 条只要求「两个处理函数都被核到」，执行端顺手多钉了「各一处」）。战前门禁已向下游写明；后面的片若要在别处再注册权限处理函数，要先改这份测试或退役它。

## 9. 发现（不挡，不进阻塞项）

1. 执行报告的 V02/R01 数字与内核记录不符（第 5 节）：执行端环境降级导致它自己看到的红比事实多。结论不受影响，措辞应改成「执行域内失败，内核复跑全绿」。不返工。
2. 执行报告 D06 写「新文件行尾与既有文件一致（CRLF，逐文件核对 crlf 数 == 总换行数）」：快照里 desktop/shell 的文件（包括未改的 src/window.js）是 LF。新文件与既有文件一致这条成立，只是「CRLF」这个描述与快照对不上。不影响任何检查。
3. 新测试里的 `call(permission, url, nav)` 是纯转发包装，可直接调 `allowPermission`；`functionBody`/`callSpan` 的括号配平是本片自己写的小工具（合同明确要求照 `_call_span` 的思路、不许写依赖行号的正则），照写不算抄业务逻辑，只是多写了约 40 行。不影响验收。
4. 真窗口冒烟仍未做（合同第八节，仓库外）：请求处理函数靠 `details.requestingUrl` 取地址，若 Electron 44.9.0 的该字段缺失或形状与站主实测不同，写入会一律被拒（表现为「复制钮还是不能用」而不是报错）。合同 Repository facts 第 3 条写的是站主 2026-11-26 的实测，我没有理由推翻它，但这一条只能由站主在真窗口里点一次复制钮来证。已写进下游须知。
5. 放行的写权限是 Chromium 的 sanitized write（不含读取），合同与实现都只放这一种，`clipboard-read` 一律拒，与 Non-goals 一致。

## 10. 结论

**通过**。候选逐条忠实于合同，范围没有越界，既有测试与门禁一个没被削弱，内核的四条必要检查在候选树上全绿，战后白盒 9 条全绿、32 条变异全部被抓住。执行报告的两处不准（V02/R01 的数字、CRLF 的措辞）只影响报告读者对环境的印象，不构成产品正确性或安全问题，按口径不升级为阻塞项。

无阻塞项，不退回任何一端。

Verdict: PASS
