# 复审记录：t101-desktop-hub-unstick-ui attempt-001（七端信箱 hub）

- 合同：t101-desktop-hub-unstick-ui.v3（base bb2d9bbd41ebe710f7d9b0e360236cb343e44f71）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 e06b96c30033 上，合同的 required 检查（V01、V02、V03、V04、G01、R01）全部通过；全文在 .agent/mailbox/tasks/T101-5-exec/evidence/recheck-attempt-001-20261205T162823954226Z.log
- 战后门禁：白盒测试退出码 1；变异检查退出码 None
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261205T170517032140Z-d5b9），终审报告如下

## 终审报告

# T101-7-audit-post 报告（终审）

## 结论
返工，退回执行端。门禁端举证的两条候选缺陷逐条核对后都成立；其余实现与合同 v3 一致，必要检查现状为绿。

## 我核了什么
- 合同 v3：.agent/plans/t101-desktop-hub-unstick-ui.v3.md（§1–§10、D01–D15、gate_compat）。
- 候选源码（工作目录快照）：desktop/web/src/jobs/hubRecheckStore.ts、desktop/web/src/writes/HubRecheckDialog.tsx、desktop/web/src/writes/hub-recheck-dialog.css、desktop/web/src/api.ts:1776-1902、desktop/web/src/pages/readonly1/hub-logic.ts:392-432、desktop/web/src/pages/readonly1/hub-StatusView.tsx、desktop/web/src/jobs/JobCard.tsx、desktop/web/src/mock/hub-recheck.ts、desktop/web/src/mock/jobs.ts:171、tests/test_gate_t100_baseline.py:588-589、五份新用例。
- 执行与门禁记录：attempt-001/summary.md、executor-report.md、checks/01/checks.json 与 G01.log、candidate.stat.txt；T101-5-exec/evidence/recheck-attempt-001-20261205T162823954226Z.log（16:28 的重跑）；T101-6-gate-post 的白盒 log 与报告。
- 本回合只读，没有自己跑检查（快照里没有可执行环境）；结论以源码逐字核对加已有记录为据。

## 一、门禁端举证的候选缺陷：逐条裁定

### 缺陷 1（W08）清槽后再次确认建的作业不轮询 —— 成立，退回执行端
证据链（都在 desktop/web/src/jobs/hubRecheckStore.ts）：
- 19-24 行 runtime(task) 惰性建槽，新槽 subscribers 为 0；
- 33 行 schedule 的第一道闸是订阅者不大于 0 就 return；
- 73-81 行 订阅者只在 useEffect（依赖 task）里加一次；
- 89-95 行 clearRecheckJob 里 slots.delete(task)，把运行时连同订阅者计数一起丢掉；
- 55-57 行 建作业成功后 commit 再 schedule。

触发路径（具体、可复现）：对话框开着 → 作业跑到终态 → 点 footer 的 [再核验一次] → restart 调 clearRecheckJob(task)（运行时被删）→ 监听器通知触发重渲染 → 取快照时 runtime(task) 新建一个订阅者为 0 的运行时 → 但 useEffect 的依赖 task 没变，effect 不重跑，订阅者计数回不到 1 → 用户点 [确认重新核验] → startRecheckJob 在这个新运行时上 commit 后 schedule 因订阅者为 0 直接返回 → 作业卡停在建成那一刻（queued），每秒查询从不发生，作业永远到不了终态，界面既不给结论也不给 [再核验一次]；只有关框重开（effect 重新挂载）才恢复。

对合同的偏离：§4/§5「[再核验一次]/[重新预览] …再自动重新预览一次（随后可以再次确认重新核验）」、§5「作业进行中：显示作业卡（进度条加已用秒数加 [取消]）」「作业终态：…给结论块」、§7「轮询每秒一次…重开对话框时若槽里有未终态作业，接着轮询并显示进度」——这条路径下轮询根本没起来。

为什么门禁探针没抓到：执行端自己的 hub-recheck-store.test.ts 只验了清槽后别的任务号的计时器还在（第 61 行那条）；hub-recheck-dialog.test.tsx 的 exit 4 用例（第 77 行）点完 [重新预览] 只断言「确认重新核验」重新出现，没有「再确认 → 推进计时器 → 到终态」这一段。

### 缺陷 2（W10）exit 4 两枚「重新预览」 —— 成立，退回执行端
HubRecheckDialog.tsx 的 footer：canRestart 为真时渲染一枚按钮，文案是 done 且非 exit4 时写再核验一次、否则写重新预览；exit 4 时 done 为真、canRestart 为真，于是 footer 渲染一枚「重新预览」。正文 exit4 块（122-125 行）又渲染一枚写着重新预览的按钮。两个都 onClick 调 restart。合同 §4 写的是「退出 4 的终态：显示一行「预览之后 attempt 或主任务变了，请重新预览」，并给一枚「重新预览」按钮」——现在给了两枚同名按钮（读屏用户听到两个一样的名字，鼠标用户看到两个一样的按钮）。执行端自己的用例（hub-recheck-dialog.test.tsx 第 92 行）用 getAllByRole 取第 0 个，是知情保留，不是误读。

## 二、阻塞项（2 条，都归执行端）

1. 清槽后新作业不轮询（hubRecheckStore.ts 的 clearRecheckJob）。就地复位该任务号的槽（job/t0/createError/creating 回到初始态、清该槽计时器、通知订阅者），不要删运行时；并补一条用例覆盖「再核验一次 → 再确认 → 轮询到终态」。就地复位时顺带看一眼 inflight：当前两枚按钮在 busy 或 creating 时禁用，这条路径不可达，但别留一个清槽后旧的在途请求又把作业写回槽里的坑。
2. exit 4 两枚「重新预览」（HubRecheckDialog.tsx）。只留一枚；footer 那枚在 exit 4 时已经是「重新预览」，删正文那一枚改动最小。用例里用 getAllByRole 取第 0 个的写法要跟着改成 getByRole。

## 三、检查记录核对（现状是绿的，别拿旧记录说事）
- attempt-001/checks/01/G01.log（14:33 跑）里 G01 红（6 passed / 3 failed：S01 三条应导出类型、S02 三条含空格文案、S04 作业卡标题），用的是门禁热修补前的门禁文件——日志里 pytest 印出的源码片段能看到那三处旧写法。这份记录已经过时。
- 热修补（T101-3-gate-pre/evidence/hotfix-20261205T150417530943Z.diff，14:55–15:25Z）之后，T101-5-exec/evidence/recheck-attempt-001-20261205T162823954226Z.log（16:28Z）里：V01 199 文件 2031 用例通过，V02 typecheck 通过，V03 build 通过，V04 5 文件 35 用例通过，G01 9 passed，R01 1599 passed。必要检查现在全绿。
- 执行报告自述的 blocked 与 G01 不绿是执行当时（13:57–14:31Z）的事实，自述没有造假；D13 的 11/4/5/11/4 条与 it.each 展开后的 35 条一致，D14 的 6 改 9 增与 candidate.stat.txt 一致。
- 范围核对：改动 15 个文件 = 合同允许的 6 个修改（api.ts、JobCard.tsx、mock/jobs.ts、hub-StatusView.tsx、hub-logic.ts、tests/test_gate_t100_baseline.py）加 9 个新增（mock/hub-recheck.ts、jobs/hubRecheckStore.ts、writes/HubRecheckDialog.tsx、writes/hub-recheck-dialog.css 与五份用例），没有越界文件，也没有碰禁止路径。
- tests/test_gate_t100_baseline.py 第 588-589 行与合同 gate_compat 的 new 值逐字一致（正则含可选的 hub-recheck 一支，提示句写出新的联合）——战后门禁 W13 说逐字比对没对上，此处可以结案。2-contract 下游须知里提的 t101 门禁第 104 行转义问题也已解决（该行现为转义形态），G01 9 passed 印证。

## 四、忠实度核对（通过的部分）
- api.ts（§1/§2）：三个 interface 逐字；previewHubRecheck 真实分支 post 到 /api/v1/preview，正文是 action 加 args、args 只有 task 不带 attempt；映射 data.preview.preview、data.preview.notes、data.confirmation，状态码非 200、ok 假、data null、confirmation 非字符串时 data 置 null；宽容解析只硬要求 task_id 与 attempt 是字符串，布尔、文本、数字字段的脱敏值一律当未知。startHubRecheckJob 走 postRaw 到 /api/v1/hub/tasks/ 加任务号加 /recheck，正文逐字只有 confirmation，201 才 toJobView，其余原样交回；getHubRecheckJob 转 getJob(id)，cancelHubRecheckJob 转 cancelJob(id)；parseHubRecheckResult 八键逐个取、数字只认整数。新段落没有 export async function，既有导出与 export type JobKind 六项未动（只有 JobView.kind 与 toJobView 的 cast 两行放宽）。
- hub-logic.ts（§1/§4）：HUB_RECHECK_TIMEOUT_SECONDS = 10800；预览七行标签与取值、结论四行、三种结论行、exit 3 与 exit 4 提示逐字；对 ../../api 只 import type，不碰 DOM 与计时器。
- mock/hub-recheck.ts（§3）：T071 可核与 T072 内核拒绝两档原文；expired、stale、hub-running、busy 四档状态码与原文；按查询次数 queued 到 running 再到终态；timeout、取消、404、已结束 409 都对；不用计时器、不引 JSON、用 writeScenario 读情景，WriteScenario 未扩。
- JobCard（§9.7）：两张标签表各加一项、props 放宽、时限表未加。
- 视图接线（§6）：第三枚按钮在 .hub-task-ops 槽里 [追加预算…] 之后，aria-label 逐字是重新核验加任务号，React onKeyDown 停冒泡之外还加了只拦重新核验按钮的原生捕获监听；三个 useCallback（打开、关闭、终态）；关框先置空、再记焦点、再 reload()，回调体里不 focus()；焦点仍走依赖 data 的既有 useEffect；对话框挂在视图里；对 ../../api 仍只 import type、仍只 import ./hub-styles.css。
- 对话框流程（§4/§5）：自动预览、预览被拒只给「重新预览」、建作业失败按服务原文、终态四类（succeeded、exit 1、exit 3、exit 4）、终态由本对话框呈现时给 JobCard 传 suppressFailure、关框把 finished 交给视图。
- css（§1）：hr- 前缀、只用 --tt-* 令牌、无十六进制与颜色函数、px 字面量只有 0 与 1px 档。
- 用例（Steps 10）：五份各自不少于 3 条、无 skip/only/todo；G01 的 S05 也查了这一点。

## 五、不挡的意见（写进报告，不进阻塞项；请站主定要不要做）
1. 作业在跑时对话框仍显示预览七行，footer 的「确认重新核验」也仍可点（点了走 inflight 与未终态去重，不发请求）。合同没写死这一档。
2. 建作业失败时同一份服务 messages 显示两遍（对话框自己的 hr-error 块加 JobCard 的 createError 块「重新核验失败」）。
3. 确认请求在途时也显示「预览中…」（busy 与预览共用一个标志）。
4. 视图用 useRecheckJob(recheckTask ?? 空串) 观察槽，slots 里会留一条键为空串的槽（无害）。
5. 对话框没有复用 hub-logic 的 hubRecheckExitHint，exit 3 与 exit 4 的文案在对话框与 hub-logic 各写一遍；以后改文案要改两处。
6. 门禁自身两处既有松处仍在（_type_decl 也认 export type 形状；last_check 的可空检查会被内层的可空标记满足），门禁端已标注、本次未改。
7. 战后门禁的 W08 是源码形态钉（要求出现逐个通知订阅者的固定写法），行为修好但写法不同也可能被下一轮判红；建议下一轮改成行为探针。

## 六、复核封板
下一轮（复审）只复核上面两条阻塞项与新改动，不重开已过的部分。

Verdict: REVISE
