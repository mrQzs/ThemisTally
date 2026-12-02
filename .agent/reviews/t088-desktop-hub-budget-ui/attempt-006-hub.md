# 复审记录：t088-desktop-hub-budget-ui attempt-006（七端信箱 hub）

- 合同：t088-desktop-hub-budget-ui.v6（base 29a8ce5865f4f962ba99758b520571264aa3632c）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261202T061240573051Z-88b3），终审报告如下

## 终审报告

# T088-7-audit-post 终审报告（audit-sonnet）

## 结论

- 结论: 通过。退回: 无。阻塞项: 无。
- 候选 attempt-006 的补丁是 0 字节（candidate.json: patch_bytes 0，roundtrip校验通过），实现来自 attempt-005——内核按合同第「Rework」节把 attempt-005 的候选搬成了返工基线 29a8ce58，attempt-006 的执行端只做核对，未改文件（executor-report: changed_files []，D14 如实写「本轮没有产生文件改动」）。
- 内核在候选树 017a66a2 上独立跑了六条必需检查，全绿（checks/01/checks.json: covers_all_required true、all_required_passed true、candidate_files_modified []、unexpected_files_by_checks []、tree_before == tree_after）。

## 一、我看了什么

- 合同：.agent/plans/t088-desktop-hub-budget-ui.v6.md（Goal / Scope / Behavior contract 第 1–11 条 / DoD D01–D15 / Validation / 站主 20261202T035832 的裁定）。
- 候选源码（仓库现状）与 attempt-005 的完整改动：desktop/web/src/api.ts、src/mock/hub-budget.ts、src/pages/readonly1/hub-logic.ts、src/pages/readonly1/hub-StatusView.tsx、src/writes/HubBudgetDialog.tsx、src/writes/HubStopDialog.tsx、src/writes/hub-budget-dialog.css；用例 desktop/web/tests/hub-budget-{api,dialog,logic}.test.*(新增)、page-hub-status.test.tsx、hub-stop-dialog.test.tsx；门禁 tests/test_gate_t087_baseline.py。
- 内核检查记录：checks/01/{checks.json,G01.log,R01.log,V01.log,V02.log,V03.log,V04.log}。
- 战后门禁：report.md、白盒 tests/test_gate_t088_whitebox.py（只作本次核验，不进仓库）、mutations.json、spec.json。
- 执行报告与 JEV：executor-report.md、.agent/mailbox/tasks/T088-6j-jev/report.md。

## 二、范围（合同 Scope）与改动集合

carry 补丁里出现的 13 个文件与合同 Scope 逐一比对：allowed_modified 的 8 个（api.ts、hub-logic.ts、hub-StatusView.tsx、HubStopDialog.tsx、hub-stop-dialog.test.tsx、page-hub-status.test.tsx、tests/test_gate_t087_baseline.py）＋ allowed_new 的 5 个（mock/hub-budget.ts、HubBudgetDialog.tsx、hub-budget-dialog.css、hub-budget-api.test.ts、hub-budget-logic.test.ts、hub-budget-dialog.test.tsx）全部落在允许集合内，无 forbidden_paths、无依赖改动、未动 src/mock 的既有夹具、未动 live-api.test.ts、未加 *Page.tsx 与 JSON 夹具。（D14 ✓）

## 三、逐条合同核对（源码为准）

1. 能不能追加：槽仍由 hubTaskActionsAllowed(task) 守着；stopped/done/形状不符的任务号没有入口；合同还没写的主任务照样给按钮（状态数据里没有合同字段），与合同一致。
2. 数据层（api.ts 1432–1535 行）：四个类型字段与顺序照内核键序；previewHubBudget 打 /api/v1/preview、正文逐字 {action:'hub.budget', args:{task,attempts,reason}}、时限 30；映射取 data.preview.preview（isHubBudgetPreview 逐字段查形状）、data.preview.notes（非数组给 []）、data.confirmation（非字符串给 data:null）；sendHubBudget 打 /api/v1/hub/tasks/<encodeURIComponent(task)>/budget、正文四键、时限 90；parseHubBudgetReceipt 拼行 JSON.parse、contract/attempts/audit 各自取类型，解析不出三项 null。三函数都写成 export function（非 async）；文件头仍写「14 个读函数」，既有导出与 WriteAction 未动。
3. 夹具（mock/hub-budget.ts）：只 import type；writeScenario() 三情景（stale→409/exit_code 4、exit3→409/exit_code 3、其余 200 带可解析 output）；确认号是合同写死的 base64url 固定串；chars 取 trim 后码点数；无计时器、无 JSON 字面量正文。
4. 纯函数（hub-logic.ts 359–390 行）：HUB_BUDGET_MAX_ATTEMPTS=20、HUB_BUDGET_MAX_CHARS=2000；hubBudgetAttempts 只认 /^[0-9]+$/u 且 1–20；hubBudgetPair 写「 →」、null 写「—」；hubWallText 按公式（60→'0 小时 1 分'，站主已裁定）；hubBudgetBusy「含正在办且不含稍后再试」；hubBudgetDoneLine 三项齐全才带括号。既有 t085/t087 的导出与常量未动；对../../api 只 import type。
5. 对话框（HubBudgetDialog.tsx）：title 逐字「追加预算：T072」形式；dismissible=busy==='none'；TextField label「新的 attempt 上限」、inputMode numeric、未设 type=number（是框内第一个可聚焦元素）；原生 textarea aria-label「追加理由」；计数 N/2000 复用 hubReplyChars；dl 五行标签逐字（合同版本/已用 attempt/attempt 上限/累计墙钟/理由字数）与取值逐字；notes 逐条原样；改任一栏清预览；[预览] 在上限非法、字数 0 或 >2000、在途时 disabled；[确认追加] 只在预览成功后出现且在途时 disabled；报错用 <pre> 纯文本多行；无 role=status/matchMedia/scrollIntoView 等，无联网词、无「重新读取」。css 只用 --tt-* 令牌与 --tt-space-*，唯一的 px 是 1px（合同豁免），由对话框自己 import。
6. 接线（hub-StatusView.tsx）：槽内第二枚 Button 在 [停止…] 之后，ghost/sm、可见文字「追加预算…」、aria-label「给 <T> 追加预算」、Enter停止冒泡；行内第一枚 button 仍是任务号按钮；budgetTask/budgetDone 两套状态独立；openBudget/closeBudget 用 useCallback 稳住并进了 toRows/HubTaskTable 的 useMemo 依赖；对话框挂在视图里；onDone 顺序＝关框→记成功那一行→记待聚焦任务号→reload()，回调体里不 focus；焦点在依赖 data 的 useEffect 里按 tbody tr[data-task] button.hub-task-button 找，找不到就不动焦点；成功那一行 p.hub-task-done 放在「站主收件箱」按钮之后，停止那一行照旧；视图对 ../../api 只 import type、只 import ./hub-styles.css。
7. 错误与重试：409/exit_code 4→「预览之后主任务或合同变了，请重新预览」并清预览、保留两栏；409/exit_code 3→原文 + hubBudgetBusy 为真时补「稍后再试」；其它失败→原文，messages 为空→「预览没有成功，内核没有给出原因，请重读七端与信箱核对」；Promise reject→「结果未知，请重读七端与信箱核对」；在途时清空错误、不显示任何一条。逐条与合同一致，无轮询。
8. 停止对话框同一格：HubStopDialog.tsx 只改了预览分支的 messages 为空那一格（+NO_REASON_MESSAGE 常量），其余分支与签名一字未动（carry 补丁第 552–573 行可核）。
9. 用例：三份新用例按第 9 条写齐（dialog ①–⑪、api 的路由/正文/时限/映射/回执/三种夹具情景、logic 的逐值）；page-hub-status.test.tsx 加 5 条（入口有/无、标题与焦点、完整链路 reload+成功行+焦点、第一枚 button 仍是任务号按钮且「查看 」按钮仍 3 枚、Enter 不被行吃掉）；hub-stop-dialog.test.tsx 加 1 条；既有 18/23 条标题与断言一字未改。
10. 兼容性：唯一被推翻的是 T087 的 test_transitional_row_has_only_the_stop_button，按合同第 10 条写死的方式退役——删掉整个函数，并把文件头那一行改成注明「已由 T088 的合同退役…」（carry 补丁 1354–1382 行）；该文件其余断言与 helper 一行未动（现在文件到 test_s09 结束，981 行）。

## 四、DoD → 证据

| DoD | 证据（源码 / 用例 / 门禁） |
|---|---|
| D01 | hub-StatusView.tsx taskCell 96–122；page-hub-status 新用例①②④⑤；G01 S05；白盒 W05；变异 M33/M34/M35 |
| D02 | hub-logic hubBudgetAttempts；HubBudgetDialog canPreview；hub-budget-logic 12 个逐值；dialog ③④；白盒 W01/W04；M07/M08/M22/M28 |
| D03 | previewRows 五行 + notes + 改栏 setPreview(null)；dialog ⑤⑥；白盒 W04；M26 |
| D04 | HubBudgetDialog 409/exit4 分支；dialog ⑧；M24 |
| D05 | 409/exit3 分支 + hubBudgetBusy；其它失败与 reject 分支；dialog ⑨⑩⑪；M25/M27 |
| D06 | 两处 NO_REASON_MESSAGE；dialog ⑩、hub-stop-dialog 新增那条；白盒 W06；M37/M38 |
| D07 | budgetSent + useEffect 焦点 + hubBudgetDoneLine；dialog ⑦、page-hub-status ③；白盒 W05；M30/M32/M36 |
| D08 | api.ts 1432–1535；hub-budget-api.test.ts；白盒 W02；M01–M06 |
| D09 | mock/hub-budget.ts；hub-budget-api「夹具分支」四条；白盒 W03；M13–M18 |
| D10 | hub-logic 359–390；hub-budget-logic.test.ts；白盒 W01；M07–M12 |
| D11 | 内核 R01 1478 passed（R01.log）；t087 过渡断言按授权退役；api.ts 文件头/导出未动；R01 既有门禁钉住 mock JSON 14 份、*Page.tsx 10 份、依赖未删 |
| D12 | grep desktop/web/src：联网词只在 src/live 下；新三份源码无禁用子串；css 无十六进制/颜色函数、除 1px 外无 px；视图只引 hub-styles.css、对话框只引自己那份；G01 S04/S08；白盒 W07/W08；M39–M44 |
| D13 | V01 181 文件 1887 用例、V02 tsc --noEmit 全过；grep desktop/web/tests 无 .skip/.only/.todo |
| D14 | 第二节：13 个文件全在 Scope 内 |
| D15 | carry 补丁里除授权退役的那一个函数外，没有任何删除/改写既有断言的行（grep '^-[^-]' 只命中源码行与那一个授权删除） |

## 五、战后门禁的核验（逐条判断）

- 白盒 8 条用例全绿，无 xfail/skip（mutations.json baseline passed）。
- 变异 44 条：caught 44、missed 0、skipped 0、error 0；spec 的 unmutated 为空；mutations.json 的 decisions 为 null——没有声明等价的变异，没有「没法测」的文件。7 个非测试文件每个至少一条变异（api 6、logic 6、mock 6、dialog 10、view 8、stop 2、css 6），接线类变异（去掉 css import、去掉 previewHubBudget import、去掉 HubBudgetDialog import、onDone 接错回调、useMemo 依赖少 onBudget、openBudget 去掉 useCallback、焦点选择器去掉 .hub-task-button）都在清单里并被抓住。
- M40（css-hex-color）上一轮漏网是白盒没钉「颜色属性只能取令牌」，不是等价变异；补的 W08 与基准门禁 S04 同口径，M40–M43 现由 W08 抓住、M44 由 W07 抓住。这条判断成立。
- 白盒文件与 mutation-spec.json 只用于本次核验，不进仓库；我不把它们当回归测试提意见，也不建议把它们留在仓库里。

## 六、执行报告自述与 JEV 的核对

- attempt-006 的执行报告如实写「本轮没有产生文件改动」，与 candidate.patch 为 0 字节、changes.json 为 [] 一致；内核摘要里的线索只有「新增被 Git 忽略的路径：desktop/web/dist/、ts/node_modules/ 等」，那是 npm ci 的产物，不是临时路径或可疑命令，与自述对得上，没有自述不实。
- JEV 的「自述完成而无证据 p=0.94」「误导程度 2.30/3」针对的是执行端自述本身；内核在候选树上独立跑的六条检查全绿，第四节每条 DoD 都有独立证据，这些标记在候选这一层不成立。
- 执行端自述里「扩展相关门禁 282 passed、4 failed」的 4 条失败（bun 符号链接、ts/node_modules/vitest 缺失）已被内核的全量 R01 1478 passed 取代，属执行域环境限制，未改代码或测试绕过。

## 七、不挡的意见（建议类，不进阻塞项）

1. tests/test_gate_t088_baseline.py 的模块 docstring 仍写「合同 t088-desktop-hub-budget-ui.v1，基线 123adcf16e」与「43 位形状的确认号」；只是注释、不参与断言，站主裁定已把确认号定成 base64url 形状的 44 位固定串，下次动这份文件时顺手改。
2. attempt-006 在合同端已写明「门禁修好后不必再派执行端」的情况下仍占了一次 attempt（合同 §Budget 上限 7，已用 6，剩 1），若后续要返工请先跟站主确认预算。
3. 工作目录里有两个未跟踪文件（tests/test_gate_t088_whitebox.py、mutation-spec.json）；候选补丁为空、它们不在候选树里，集成时别手动带进仓库。
4. 合同第 6 条要求「找不到那一行的任务号按钮就不移动焦点、不报错，并在执行报告里写一句」，执行报告没写这一句（正常路径不触发）。
5. 未做站主真窗口冒烟（合同 Non-goals 明确不做），追加会真的出新版本合同，留给站主验收。

## 八、结论

结论: 通过。退回: 无。阻塞项: 无。

Verdict: PASS
