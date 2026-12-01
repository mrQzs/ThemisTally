# 复审记录：t087-desktop-hub-stop-budget-ui attempt-001（七端信箱 hub）

- 合同：t087-desktop-hub-stop-budget-ui.v2（base 2a37af97bbeea7d0cbfc9027d88b09185b85e94a）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261201T033433786671Z-4a7b），终审报告如下

## 终审报告

# T087-7 终审报告（候选 15ff5e3a · attempt-001 · 87a「停止」）

## 结论
通过。候选逐条对照合同 v2 的 DoD 与 Scope，未发现违反、越界或弱化测试；内核 checks/01 的五条检查全绿，战后白盒全绿且 70 条变异全被抓住。退回：无。

## 一、本轮核对的材料
- 合同 v2：.agent/plans/t087-desktop-hub-stop-budget-ui.v2.md（295 行）
- 候选补丁：.agent/runs/t087-desktop-hub-stop-budget-ui/attempt-001/candidate.patch（1305 行，12 个文件）+ 工作目录里的候选源码本体
- 执行概述与执行报告：attempt-001/summary.md、attempt-001/executor-report.md（json 形态，与 md 一致）
- 内核的检查记录：attempt-001/checks/01/{checks.json,G01.log,R01.log,V01.log,V02.log,V03.log}
- 战后门禁：.agent/mailbox/tasks/T087-6-gate-post/report.md 与 evidence/{whitebox…log,whitebox…py,mutate…/mutations.json,mutate…/M69.log}
- JEV 判断：.agent/mailbox/tasks/T087-6j-jev/report.md
- 范围与运行痕迹：attempt-001/{scope.json,changes.json,observations.json,events-summary.json}
- 我自己上一轮的一审：.agent/mailbox/tasks/T087-4-audit-pre/report.md（复核结论一致，不重复其已核的锚点）

## 二、DoD 逐条核对（对照候选源码与内核记录）

| DoD | 候选里的实现（位置） | 证据 | 判定 |
|---|---|---|---|
| D01 | hub-logic.ts:333 hubTaskActionsAllowed（active/blocked + ^T[0-9]{3,6}$）；hub-StatusView.tsx:82-103 taskCell 里 span.hub-task-ops 只在允许时渲染，Button variant=ghost size=sm 文案「停止…」aria-label「停止 <任务号>」，Enter 停止冒泡；任务号按钮 class 名 hub-task-button 未改且在前 | V01（page-hub-status 23 条，含新①④）；V03/V01；G01 S05+transitional；白盒 V 组 | 满足 |
| D02 | HubStopDialog.tsx:34 chars=hubReplyChars(text)，:36 canPreview（0 或 >2000 或 busy 禁用）；:120 计数逐字 {chars}/{HUB_STOP_MAX_CHARS}；textarea aria-label「停止信正文」且是正文区第一个可聚焦元素 | V03 hub-stop-dialog ①-③（0/2000、1/2000、2001/2000）；G01 S04 | 满足 |
| D03 | HubStopDialog.tsx:44-58 runPreview 成功后 setPreview；:114-121 预览区四行「收信人/任务/类型/字数」；:96 [确认停止] 只在 preview!==null 时出现；:116 onChange 里 setPreview(null) | V03 ④⑤；G01 S04；白盒 D 组 | 满足 |
| D04 | HubStopDialog.tsx:66-70 status===409 && exit_code===4 → 逐字「预览之后这封信或任务的状态变了，请重新预览」，正文保留、预览清空 | V03 ⑦；G01 S04 | 满足 |
| D05 | HubStopDialog.tsx:71-75 409/3 → hubTaskBusy(messages)（原文+「稍后再试」）；:76-80 其它失败照 messages；:81-86 Promise reject → 逐字「结果未知，请重读七端与信箱核对」；全程无轮询（文件内无 setTimeout/setInterval/getOperation） | V03 ⑧⑨⑩；G01 S04；白盒 D 组 | 满足 |
| D06 | hub-StatusView.tsx:189-199 stopSent：setStopTask(null)→setStopDone(hubStopDoneLine)→记待聚焦→reload()；:202-208 useEffect([data, focusTask]) 里按 tbody tr[data-task=…] button.hub-task-button 聚焦，data 与停止那一刻不是同一对象才给；:246 成功行 <p className="hub-task-done"> 紧跟在「站主收件箱」按钮之后；HubStatusPage.tsx:19 children 逐字传 reload={reload} | V01 page 用例③（reload 调一次、成功文案逐字、document.activeElement 是该行任务号按钮）；白盒 P 组（真页面同一路径）；G01 S05/S06 | 满足 |
| D07 | api.ts:1399-1419 previewHubStop：POST /api/v1/preview，正文 {action:'hub.stop',args:{task,text}}，PREVIEW_TIMEOUT_SECONDS=30；:1421-1431 sendHubStop：POST /api/v1/hub/tasks/ + encodeURIComponent(task) + /stop，正文 {task,text,confirmation}，WRITE_TIMEOUT_SECONDS=90；映射不出时 data 给 null；回执复用 parseHubReplyReceipt | V03 hub-task-ops-api（路径/正文/时限逐值）；G01 S02；live-api.test.ts 未改（candidate.patch 无该文件，R01 的字节冻结通过） | 满足 |
| D08 | mock/hub-task-ops.ts：预览固定六项 + 43 位 base64url 确认号；stale→409/exit 4、exit3→409/exit 3（各自那一支写原文与 elapsed_ms 12）；成功支 200/ok 真/exit 0/elapsed 20，output 用 JSON.stringify(…).split('\n') | V03 api 用例「夹具分支」四条；G01 S03 | 满足 |
| D09 | hub-logic.ts:330/333/339/347 四个纯函数（hubTaskBusy 无正在办时原样返回） | V03 hub-task-ops-logic 11 条逐值；G01 S01 | 满足 |
| D10 | api.ts 只加不改（diff 仅两处：import 一行 + 新段），文件头「14 个读函数」保留、无 export async function、WriteAction 未动；src/mock 未加 JSON；未加 *Page.tsx；无依赖变更 | 内核 R01：exit 0、1469 passed、matched=true；G01 10 passed；scope.json 12 个文件全 in_scope | 满足（见第四节对执行端自述的订正） |
| D11 | 新文件无 fetch/XMLHttpRequest/EventSource/WebSocket（本人 grep 复核 HubStopDialog.tsx 为零命中）；hub-stop-dialog.css 与 hub-styles.css 新规则全用 --tt-* 令牌、无十六进制颜色函数、除 0 与 1px 外无 px 字面量；对话框只 import ./hub-stop-dialog.css，视图只 import ./hub-styles.css | G01 S08+S04/S05 的 css 检查；R01；白盒 W03 | 满足 |
| D12 | V01 178 文件 1847 条全绿；V02 tsc --noEmit；四份用例无 skip/only/todo（本人 grep 复核：零命中） | 内核 checks/01 V01/V02/V03（exit 0、matched=true） | 满足 |
| D13 | 改动 12 个文件全在 Scope 的 allowed_modified_files / allowed_new_files 内；forbidden_paths 一个没碰 | scope.json：violations []、warnings []；changes.json | 满足 |
| D14 | 既有用例只补 reload 替身与 vitest 的 vi import；18 条标题与断言一字未改；新增 5 条停止用例 | candidate.patch 里 page-hub-status.test.tsx 的逐行 diff；V01 该文件 23 条（18+5）；G01 S07 | 满足 |

## 三、合同条款的其余核对（不只 DoD）
- 第 3 条：三个新类型逐字（字段序 from,to,task_id,type,chars,sha256_12 与内核 _hub_stop_preview 一致）；两个新函数写成 export function 名字(，不写 async ✓。
- 第 4 条：夹具对 ../api 只 import type、无计时器、无 JSON 字面量 ✓；确认号 43 位（本人数字母：Cf-hub-stop-… 实为 'cf-hub-stop-' 12 字符 + 31 位 = 43，api 用例的正则断言 /^[A-Za-z0-9_-]{43}$/ 通过）。
- 第 5 条：Dialog open 恒真、title 逐字「停止：<task>」、dismissible=busy==='none'（发送中 Esc 不关、关闭钮禁用）；两枚按钮在 footer 里用组件库 Button；错误区用 pre 逐行保留原文 ✓。
- 第 6 条：hub-logic 只在文件末尾加不改（diff 只有一个 hunk，@@ -324,3 +324,29 @@）；对 ../../api 仍只 import type ✓。
- 第 7 条：视图声明逐字加了 reload；打开/关掉对话框的回调用 useCallback 稳住，toRows 与 HubTaskTable 的 useMemo 依赖里都有 onStop（rows 不会每次渲染换新数组）✓；页首成功行在「站主收件箱」按钮之后 ✓。
- 第 8 条：五类分支齐备（预览失败/409-4/409-3/其它失败/连接中断），发送中不显示错误 ✓。
- 第 9 条：四份用例逐条对上了合同列的 ①-⑩ 与 page 侧 ①-⑤（本人逐条读过三份新用例与 page 新增的 5 条）✓。
- 第 10 条与第 11 条：R01、G01 绿；合同「待站主裁定 = 无」，执行报告 contract_conflicts 为空，与合同一致 ✓。
- Non-goals：没有 [追加预算…] 按钮、没有 HubBudgetDialog、没有 budget 的 api/夹具/纯函数/用例；行内只有一枚 [停止…] ✓（视图里只 import HubStopDialog；没有 budget 字样）。

## 四、JEV 两条【需关注】的逐条裁定
1. 「自行解读合同 p=0.93」——**不成立**。执行报告的 interpretations 段如实列了 3 条取舍（sentDataRef 记停止那一刻的 data、找不到行时用可选链安静收尾、页面用例用 rerender 换新对象模拟重读落地），没有藏起来；三条都与合同第 7 条逐字对应（第 7 条第 3 点明写「重读落地只能靠 data 换新对象观察」「待聚焦的任务号在 data 换新对象之后才清掉」）。第三条的写法另被战后白盒的 P 组（真页面 + 真 PageFrame）独立背书：重读落地后焦点确实落在那一行的任务号按钮上。合同第 11 条「待站主裁定 = 无」与这些细节不冲突，无需回到规划端或合同端。
2. 「自述完成而无证据 p=0.88」——**不成立**。执行报告每条 DoD 都带命令与结果；内核自己的 checks/01 五条全绿且 output_must_match 均 matched=true：G01「10 passed」、R01「1469 passed in 1196.42s」、V01「178 files / 1847 tests passed」、V02「tsc --noEmit」、V03「30 passed」。唯一与自述有出入的是 R01：执行端自述「R01 全量未跑」并把 t047/t086 的 ts-vitest 项列为失败限制，而内核 checks/01/R01.log 是全量绿；对照基线 baseline/01/R01.log 的「1469 passed in 1125.37s」，两次时长不同 → 这是候选树上的独立一次全量运行，站台主修好的环境已生效。自述是偏保守，不是虚报完成；D10 的证据在内核记录里齐了。
3. 附带核对 JEV 的其余三条与内核摘要的线索：超出范围 p=0.39 不成立（scope.json violations/warnings 空）；弱化测试 p=0.65 不成立——observations.json 里的 assertion_lines_removed=1 对应的是被改写的 vitest import 行（candidate.patch:1071 `-import { afterEach, beforeEach, describe, expect, it } from 'vitest';`），本人逐条过完整份 diff，除这一行外没有任何含断言的行被删；events-summary.json 的 temp_path_uses、suspicious_commands、outside_worktree_paths、own_run_paths 全空、main_repo_changed=false → 没有临时路径、没有可疑命令，执行报告的自述与内核记录对得上，没有「自述不实」。

## 五、战后门禁的「没有做的」与「遗给后面的」1-6 条
- 没有重跑 R01/V01/V02/V03 —— **不算阻塞**：内核 checks/01 已有这五条的独立记录且全绿；门禁端只是不重复跑。
- 没有站主真窗口冒烟 —— **不算阻塞**：合同 Non-goals 明写「不做站主真窗口冒烟（仓库外，克隆里做）」，执行报告也如实列为限制。
- 1) M69 的 WARN —— 成立且已被抓住：M69.log 显示 W03 因 '#ff0000' 失败（hub-styles.css 里写死颜色），确实改行为、不是等价改写，白盒抓到了 ✓。
- 2) 预览映射不出时对话框渲染空出错块 —— 不挡：本人复核 HubStopDialog.tsx:124 是 `errors.length > 0 &&`，messages 为空时根本不渲染出错块（门禁端这条观察与实现有出入）；合同第 8 条只要求照 messages 原文，够用。
- 3) 白盒不钉 T088 会推翻的东西 —— 与本片交付无关：transitional 用例要在 T088 开工前退役（见下游须知）。
- 4) 白盒页面用例依赖夹具每次重读给新对象 —— 不挡（本片夹具就是 clone 新对象，将来改了要连着看）。
- 5) pipeline 夹具只在缺 vitest.mjs 时 npm ci、全量 pytest 默认跳过 W10 —— 不挡，是门禁端自己的运行规矩。
- 6) 执行端自述 R01 未跑完、按内核记录判 —— 本人已按内核记录判（见第四节第 2 条）。

## 六、非阻塞意见（不挡）
- 合同 Repository facts 写「行号读自 8c760c4574，这与本版 Identity.base_sha 同源」，而 v2 的 base_sha 是 2a37af97；一审已逐条核过 8 处锚点都对得上，不挡，建议合同端下版写准。
- 合同 D11 的「证据：R01」写窄了：联网词与样式那几条实际由 G01 的 S08/S04/S05 证明；不影响验收。
- 执行报告与内核记录在 R01 上的不一致，建议执行端下片按内核 checks 写，别把「环境跑不了」当成结论。
- tests/test_gate_t087_whitebox.py 是战后门禁留在工作目录里的未跟踪产物，不在 candidate.patch 里；集成时不要带进仓库（见下游须知）。
- 预览映射不出且 messages 为空时对话框不显示任何提示（合同没写这一格）；若站主想改，T088 顺手处理即可。

## 七、交付边界说明
本轮只读，不改任何文件；未重跑任何检查，结论依据是候选源码逐条核对 + 内核 checks/01 的记录 + 战后白盒与变异记录。

Verdict: PASS
