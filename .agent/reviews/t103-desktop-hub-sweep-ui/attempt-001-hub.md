# 复审记录：t103-desktop-hub-sweep-ui attempt-001（七端信箱 hub）

- 合同：t103-desktop-hub-sweep-ui.v2（base 0c0390ec1ae41e7ceda5e10b73ac43187159006a）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 6f213eeae0b6 上，合同的 required 检查（V01、V02、V03、V04、G01、R01）全部通过；全文在 .agent/mailbox/tasks/T103-5-exec/evidence/recheck-attempt-001-20261205T220550852536Z.log
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261205T222719695923Z-7de3），终审报告如下

## 终审报告

# T103-7-audit-post 终审报告

## 0. 结论
通过。候选补丁恰好 10 个文件、全在合同允许集合内，实现逐条忠实于合同 v2 第 1–9 节；门禁探针热修补后 G01 全绿；战后白盒与 80 条变异全过。无阻塞项。

## 1. 我核了什么
合同 v2（第 1–9 节、Steps、D01–D14、Validation）、候选补丁 candidate.patch 与 changes.json / candidate.stat.txt、工作目录里冻结的 10 个文件源码与四份新用例、执行概述与执行报告、checks/01/G01.log、exec 阶段复跑日志、门禁热修补 diff、战后门禁报告与白盒日志、内核变异记录、JEV 报告。
说明：审核端只读，本回合只读文件与搜索，没有自己跑命令；下面引的检查结果都出自上述证据。

## 2. 范围（无越界）
- api.ts（M）：只在 T101 那一节之后追加 118 行（patch hunk @@ -1901,3 +1901,121，删除 0 行）。
- hub-logic.ts（M）：只改末尾那一行 import type，加追加 34 行（@@ -429,4 +429,38）。
- HubStatusPage.tsx（M）：+1 import、+1 actions 属性（@@ -4,6 +4,7）。
- 新增 7 个文件：mock/hub-sweep.ts、writes/HubSweepDialog.tsx、writes/hub-sweep-dialog.css、四份用例。
候选补丁里的 diff --git 恰好 10 段，全在 allowed_modified_files / allowed_new_files 内。forbidden_paths、任何 tests/test_gate_*_baseline.py、PageFrame.tsx、hub-StatusView.tsx、mock/writes.ts、package.json 与锁文件一个字节没动；既有测试文件一个都没改（D13、D14 成立）。

## 3. 逐条对照合同（第 1–9 节）
- 第 1 节（文件与导出）：api.ts 末尾四个接口 + 三个 export function + 末尾一行 mock import；hub-logic.ts 四个纯函数；mock/hub-sweep.ts 两个导出、只 import type、不引 JSON、情景从 writes 读；HubSweepDialog.tsx 两个导出、自引 CSS、运行时从 ../api 引三个函数、从 hub-logic 引四个纯函数、从 ../components 引 Button 与 Dialog；CSS 八个 hsp- 类名、只用 --tt-* 令牌、无十六进制与颜色函数、无 transparent/none/inherit/currentcolor、无 px 字面量。全部符合。
- 第 2 节（数据层）：预览 POST /api/v1/preview，正文恰 {action:'hub.sweep', args:{}}，时限 30；确认 POST /api/v1/hub/sweep，正文恰 {confirmation}，时限 90；映射取 data.preview.preview / data.preview.notes / data.confirmation；守卫按合同（head/running/pending/last 各字段类型不对整份不合格、被遮成 <redacted> 按 null、flaky 非数组给空数组且非字符串丢掉、notes 非数组给空数组）；不合格时 data 置 null、信封其余原样；parseHubSweepReceipt 拼行再 JSON.parse，三项各自可 null。全部符合。
- 第 3 节（夹具）：成功档、preview-busy、hub-running、preview-fail、busy、exit3、stale、expired 的文案逐字与合同一致；成功回执是 indent=2 的多行 JSON；没有新增 SCENARIOS。全部符合。
- 第 4 节（界面文案）：六行标签、次序与取值分支（还没跑过 / 通过（一过性 N 条）/ 过 / 没过（退出 N）/ — / 正在跑 / 待跑 / 没有）、notes 原样、已标好四句、三句失败文案（stale 那句、结果未知那句、无原因那句）、页头按钮 secondary + sm + 无 aria-label + 可访问名就是可见文字。全部符合。
- 第 5 节（流程）：打开即预览；[确认标记] 按预览禁用（running/pending）且 busy 时禁用；409 退出 4 走固定 stale 那句，退出 3 与确认号失效走内核原文，其余非 200 或 ok 假走内核原文（空则无原因那句），被拒走结果未知那句，五种都清掉预览；[重新预览] 清错误与已标好；关框只 onClose。全部符合。
- 第 6/7/8/9 节：页头四态都渲染 actions（PageFrame 既有行为）；界面只有六行 dl、notes、错误块与那一行已标好；busy 三态、busy 时 dismissible=false、标好之后不重读页面；没有 export async function、WriteAction 未扩、api.ts 文件头「14 个读函数」未动、mock JSON 仍 14 份、页面仍 10 个（由 R01 与 G01 覆盖）。全部符合。

## 4. 执行报告、检查记录与 JEV 的自洽
- 执行端自跑那一轮 G01 是红的（7 passed / 1 failed）。它没有为过探针把实现放宽（探针信封 ok=false 时，实现照合同把 data 置 null），也没有改门禁文件，而是停下如实报告并给出门禁端两条待修点。这两条与门禁端热修补的三处逐字对上：第 626、978 行替身 envOf 没传退出码（成功档要显式给 0，否则 ok 恒假）、第 958 行脱敏档要求六行全破折号（按合同第六行应是「没有」）。
- 热修补是改对探针，不是放宽断言迁就实现：补的退出码让成功预览 ok 为真；第六行按合同改成「没有」。
- 修补后复跑（exec 阶段 recheck 日志）：V01 2121 passed、V02 passed、V03 passed、V04 62 passed、G01 8 passed、R01 1615 passed。候选在当前门禁文件下全绿。
- JEV 的两条需关注我核过：执行报告自述 blocked 属实（当时门禁探针确实红），DoD D01–D14 的证据都能在 changes.json、复跑日志与门禁记录里对上，没有「自述完成而无证据」的项；超出范围 p=0.10 与弱化测试 p=0.06 也与实际相符。

## 5. 战后门禁的证据
- 白盒 4 passed、8 个 it 全过，candidate_defects 为空。
- 内核变异记录：baseline passed，caught 80、missed 0；执行端改的 6 个非测试文件每个至少一条变异。
- 门禁端刻意没列的三条等价改写我逐条判：runConfirm 的 || hubSweepDisabled(...) 守卫（按钮已 disabled，React 不派发 onClick）、runPreview 的 busy 守卫、409 退出 3 的专门分支（与其余非 200 分支行为完全相同）——都真等价，判定成立。
- 一审点名的三处承重点（api.ts 的 ok 假 / confirmation 非字符串守卫、hub-logic 第六行「没有」、替身 envOf 的退出码）分别被 it2、it1 与 it4 覆盖，变异 A02、A03、A06、A22、L08 都标为抓住，与内核记录一致。

## 6. 查过但不成立的怀疑
- 硬编码与特判：四份用例都对真实实现断言（注入假 live client 走真实分支、夹具模式走 mock），没有把业务逻辑抄进测试，没有 skip / only / todo。
- 空心断言：CSS 八个类名既有规则也被对话框用到，样式表由对话框 import 接进应用，W01 钉住接线，不空心。
- 悄悄扩大范围、越界、弱化既有测试：没有。

## 7. 非阻塞观察（不挡）
1. 开发模式 StrictMode 双预览：main.tsx 套着 StrictMode，React 18 开发版把挂载效应跑两遍，打开对话框可能发两次预览请求（后一次覆盖前一次，界面与确认号仍自洽，生产构建不受影响）。这是 T101 的 HubRecheckDialog 的既有写法，本片按合同「照 T101 的写法」照抄，要不要统一去重由站主定。
2. api.ts 没复用 T101 的 recheckText，改用自己写的 hubSweepNullableText/Number/Bool。合同 Repository facts 建议复用，但 recheckText 分不清「类型不对」与「被遮成 <redacted>」（都给 null），而本片守卫要区分这两种；行为与合同第 2 节逐条一致，属合理展开。
3. runPreview 用 useCallback(..., [])，闭包里的 busy 永远是首帧的 none，函数内那句 if (busy !== 'none') return 实际不生效；不重复发请求靠的是 [重新预览] 按钮的 disabled 与 busy 三态。属可读性/健壮性取舍。
4. 工作目录里还留着门禁端的白盒文件 tests/test_gate_t103_whitebox.py 与根目录 mutation-spec.json，二者都不在候选补丁里（候选只有 10 个文件），按门禁端说明不进仓库，集成时别带进去。

## 8. 阻塞项
无。

Verdict: ACCEPTED_WITH_EXCEPTION
