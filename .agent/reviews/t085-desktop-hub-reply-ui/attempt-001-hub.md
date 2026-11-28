# 复审记录：t085-desktop-hub-reply-ui attempt-001（七端信箱 hub）

- 合同：t085-desktop-hub-reply-ui.v2（base accffd64b81244cbc87a755efe428dbf4f548080）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 6de2ee02b249 上，合同的 required 检查（G01、R01、V01、V02、V03）全部通过；全文在 .agent/mailbox/tasks/T085-5-exec/evidence/recheck-attempt-001-20261128T013831077531Z.log
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261128T020628552548Z-d628），终审报告如下

## 终审报告

# T085-7-audit-post 终审报告（audit-sonnet）

## 结论

通过。候选补丁（attempt-001，13 个文件，+1312/−6）忠实于合同 t085-desktop-hub-reply-ui.v2：第 1–13 条逐条核对一致，D01–D12 的自述都有对应证据；没有越界改动，没有弱化或删除既有测试，没有为过测试写的特判；新样式只用 --tt-* 令牌，无颜色名、十六进制与颜色函数。

## 1. 候选与范围

- 候选 = `.agent/runs/t085-desktop-hub-reply-ui/attempt-001/candidate.patch`：7 改（api.ts、hub-InboxDrawer.tsx、hub-LettersDrawer.tsx、hub-logic.ts、hub-styles.css、hub-inbox-drawer.test.tsx、tests/test_gate_t079_baseline.py）+ 6 新（mock/hub-reply.ts、writes/HubReplyDialog.tsx、writes/hub-reply-dialog.css、tests/hub-reply-api.test.ts、tests/hub-reply-dialog.test.tsx、tests/hub-reply-logic.test.ts），与 candidate.stat.txt 的 13 行一致。
- 全部落在合同 Scope 的 allowed_modified_files / allowed_new_files；冻结名单（live-api.test.ts、roles-hub-logic/turns.test.ts、mock/quizs.ts、mock/hub-roles.ts、roles-styles.css、package.json 与锁文件）一个没碰；ts/、scripts/、desktop/web/src/live/ 没碰；没有新依赖，没有新页面文件，src/mock 的 JSON 仍 14 份。
- t079 门禁文件只改了 ROW_DECL_WANT 这一个常量（就是合同第 13 条钉死的原文），S06 其余断言、S07、S10 一字未动；t080 照过（R01 里 t080 在内）。

## 2. 行为逐条核对（合同 → 实现）

| 合同 | 实现 | 判定 |
|---|---|---|
| §1 能不能回 | hubReplyTaskId 用既有 LETTER_TASK_RE（`/^(T[0-9]{3,6})(?:-(.+))?$/u`）：T085-5-exec→T085，取不出给 null；hubReplyAllowed 只认「提问」「阻塞」且要取得到主任务号；抽屉 action 文案逐字「回信…」、aria-label 逐字「回信给 <显示名>（<主任务号>）」 | 一致 |
| §2 字数 | hubReplyChars = `[...text.trim()].length`；HUB_REPLY_MAX_CHARS=2000；计数逐字 N/2000；0 字或 >2000 时 [预览] 禁用 | 一致 |
| §3 三档决定 | 三档 label 逐字；default→请求不带 decision 键、yes→true、no→false；预览与确认两条请求都按需带键 | 一致 |
| §4 返工 | 七个阶段按合同次序、label 取 hubStageName，没有 3j/6j；Select label 逐字「要某阶段返工」，缺省 ''→不传 rework 键 | 一致 |
| §5 数据层 | 四个类型名字逐字；previewHubReply / sendHubReply 写成 `export function`（不是 async）；live 分支是 `client.post('/api/v1/preview', {action:'hub.reply', args: previewArgs(args)}, PREVIEW_TIMEOUT_SECONDS)`（常量值 30）与 `client.post('/api/v1/hub/inbox/'+encodeURIComponent(reply_to)+'/reply', {task,text,[decision],[rework],confirmation}, WRITE_TIMEOUT_SECONDS)`（90）；确认正文没有 reply_to；映射不出时 data 给 null；parseHubReplyReceipt 用 '\n' 拼后 JSON.parse，取不到给 null；api.ts 文件头「14 个读函数」与既有 13 个读函数一字未动 | 一致 |
| §6 夹具 | 两个导出齐全；对 ../api 只 import type；预览六项与 43 位确认号固定；stale 支 409 + exit_code 4 + 内核那行原文；output 用 JSON.stringify 生成（文件里没有 JSON 字面量） | 一致 |
| §7 对话框 | Dialog open 恒真、title「回信：<task>」、dismissible=busy==='none'；顶部逐字「原信：<第一行>」（空正文「（无正文）」）；textarea aria-label「回信正文」且是正文区第一个可聚焦元素（用例断言 document.activeElement 就是它）；预览六行标签与取值逐字；[预览]/[确认回信] 用组件库 Button；改任一栏清预览；发送中两枚按钮禁用且 dismissible=false；css 只用 --tt-* 令牌 | 一致 |
| §8 信件行 | 新签名逐字（含 `action?: ReactNode`）；action 是 `<li>` 最后一个子节点；不传时 DOM 不变 | 一致 |
| §9 抽屉接线 | 声明逐字不变；replied / sent / replying 三个状态；onSent 四步（记住 msg_id、存 sent、关框、setRound(+1) 重读）；顶部 `<p className="hub-inbox__sent">` 在列表之上且不随重读清空；回过的那一行渲染 `<span className="hub-letter__replied">已回信</span>`；hub-styles.css 补了两条规则；抽屉只 import ./hub-styles.css | 一致 |
| §10 纯函数 | 八个新导出名字逐字，既有导出一个不改；对 ../../api 只 import type | 一致 |
| §11 错误分支 | 预览失败显示 body.messages 原文、预览区不出现、正文保留、可再点 [预览]；确认 409 + exit_code 4 → 逐字「预览之后这封信或任务的状态变了，请重新预览」，三栏保留、预览清空；其它失败 → messages 原文；Promise reject → 逐字「结果未知，请重读收件箱核对」，不轮询操作表 | 一致 |
| §12 用例 | 四份用例都在；dialog 14 例（合同约 10 例）；api 用例走 setLiveClientForTests 注入假客户端，断言路径 / 正文 / 时限 30 / 90；hub-inbox-drawer.test.tsx 只在既有 describe 之前插入一个新 describe，既有 11 条一条不删不弱化；新用例没有 skip / only / todo（grep 全 tests 目录零命中） | 一致 |
| §13 兼容性 | ROW_DECL_WANT 改后与合同逐字一致；联网词整词与禁用子串在新改的三份既有文件与三份新文件里零命中（desktop/web/src 全目录的命中都在 components/、live/、shell/ 的既有文件，live/ 按合同排除）；新样式只用 --tt-* 令牌（tokens.css 里逐个核对：--tt-text-sm/md/caption/caption-strong、--tt-text-1/2/3、--tt-mono-sm、--tt-border、--tt-radius-sm/md、--tt-surface-1/2、--tt-space-1/2/3 都有定义） | 一致 |

## 3. 检查记录：G01 的红是门禁自身的错，不是候选的错

- attempt-001 的内核记录（`checks/01/checks.json`，2026-11-28T00:23 起）：G01 exit 1（6 passed / 2 failed：S02 三条、S03 四条），R01 exit 0、V01 exit 0、V02 exit 0、V03 exit 0。
- 那 7 条红的根因在门禁文件自己身上：_one_quote 把单引号归一成双引号后 _flat 里不再有单引号，而 S02 / S03 拿带单引号的片段去比，恒假；_call_body 经 _balanced 取到的一段不含闭括号，TIMEOUT_TAIL_RE 的 `\)$` 永不命中，两条时限断言恒假。战前门禁端第二次热修补（T085-3-gate-pre/evidence/hotfix-20261128T005523881259Z.diff，00:50）改了这两处（_call_body 取段连闭括号一起给、三处比较改用 `_flat(piece)`）。我核过这份差异：只放宽了这两个笔误点，没有碰任何对候选的断言强度，也没有把红从「结构上不可能」改成「碰巧能过」。
- 执行端按合同重跑（`.agent/mailbox/tasks/T085-5-exec/evidence/recheck-attempt-001-20261128T013831077531Z.log`）：S01 passed、**G01 8 passed in 0.18s**、R01 1451 passed、V01 175 文件 1812 tests、V02 passed、V03 3 文件 38 tests。
- 两跑交叉核对：复跑与内核记录里 R01 的 1451 passed、V03 的 38 passed 完全一致；carry patch 的文件清单与 candidate.stat.txt 一致（13 个文件）→ 复跑跑的是同一棵候选树，候选本身一字节没改。所以 attempt-001 记录里 G01 的红已被门禁热修补后的复跑取代，候选在修好的门禁下全绿。
- 执行报告把 D08 标成 blocked，并把门禁矛盾写进 contract_conflicts 与 unresolved_questions，是如实上报不是隐瞒；门禁修好后这一条自动解除，不算遗留缺陷。JEV 给的「自述完成而无证据 p=0.76 / 误导程度 2.54」主要来自表面状态（executor_status=completed 而 G01 红），逐条核对后不成立：D01–D12 的自述都有对应文件与检查结果，D08 还主动标了 blocked。

## 4. 战后门禁的判断

- 白盒 `tests/test_gate_t085_whitebox.py`（会留在仓库里当回归门禁）：候选上 7 passed，无 skip / xfail（报告与日志一致）。
- 内核的 mutate --tree 记录（mutations.json）：caught 46、missed 0、skipped 0、error 0，unexpected_missed 与 unexpected_caught 都是空。清单里没有 equivalent / unmutated / expect_missed，即没有把哪条改动声明成「测不出来」。
- 执行端改的 4 份测试文件不做变异：测试文件本身不参与变异是合理的（变测试不是变实现），我同意门禁端这条判断。
- 门禁端说 candidate_defects 为空，我逐条复核后同意：合同的每一条写死项在候选里都能找到对应实现，没有「合同要求 A、实现做 B」的地方。

## 5. 我自己另外查的（门禁抓不到或只部分抓到的）

- 颜色名与颜色函数：hub-styles.css 新增的两条规则与 hub-reply-dialog.css 里没有颜色名、没有十六进制、没有 rgb/hsl；hub-reply-dialog.css 里唯一的 px 字面量是 `1px`（合同允许）。W06 只核对令牌在 tokens.css 里有没有定义、类名与规则双向对齐，这两点成立。
- 硬编码与临时路径：candidate.patch 里没有绝对路径、临时目录或 AppData 路径；执行器自述里也没有在仓库外落盘的痕迹（summary 说事件流只记 digest，可疑命令查不了，这一点我只能按候选范围与指纹判断，没发现异常）。
- 特判：没有为过测试写的分支——纯函数与数据层没有针对用例输入的特判；夹具里的固定值（站主 / womovie-c8 / 43 位确认号 / 12 位 sha256_12 / 固定回执）都是合同第 6 条写死要固定的值。
- 空心断言：新增的 css 由 HubReplyDialog.tsx 自己 import，接线真实存在；新增用例都经 setLiveClientForTests 注入假客户端打真实的 api.ts 与真实组件，没有把业务逻辑抄一份进测试。

## 6. 执行端 5 处取舍（逐条裁定：都有合理默认，不挡）

1. 预览请求 reject 也显示「结果未知，请重读收件箱核对」：合同第 11 条只定义了确认请求 reject 的文案；预览 reject 时没有 messages 可显示，同一句成立，也避免未处理的 rejection。
2. dismissible={busy === 'none'}（预览中也锁住）：合同只要求发送中为 false；预览在飞时关框会把结果写进已卸载的组件。
3. 确认成功判定用 status===200 && body.ok：合同第 11 条把「status 200 但 ok 为假且退出码非 0」列为失败，没定义 ok 为真而退出码非 0 的情形；服务的 ok 与 exit_code 一致。
4. 只有 audit 没有 delivered 时写「已回信（审计 Y）」：合同第 9 条定义三种组合，第四种按同一句式补全。
5. 六个新文件统一 CRLF：Scope 未规定行尾，仓库既有文件就是 CRLF。

## 7. 不挡的意见（给站主 / 协调人参考）

- hub-reply-dialog.css 里 `.hr-dialog__label` 用了 `min-width: 5rem`。合同第 7 条说「尺寸取 --tt-space-*」，但 --tt-space-* 里没有接近 5rem 的值，而合同给 px 字面量的例外只写 0 与 1px，rem 不在 px 规则内。这是解释问题不是缺陷；若站主要求严格取令牌，改成 var(--tt-space-4) 之类即可。
- 组件级行为（初始焦点、改栏清空、抽屉重读、焦点归还）由候选自带的 vitest 用例背书（焦点断言、reads===2 断言），战后白盒没有 React 探针——门禁端自己已声明这个局限。行为面有执行端用例 + 白盒静态片段两层，按门禁端的说明我认为不必补；真要补，按其写法加第二个探针即可。
- 白盒文件留在仓库里逐字钉了一批片段（t079 的 ROW_DECL_WANT、信件行新签名、对话框几行、抽屉次序）；后面的片合法改到这些地方之前，要先由站主改 tests/test_gate_t085_whitebox.py（门禁端的下游须知仍然有效）。
- 内核 attempt-001 的检查记录里 G01 仍是红的（那是门禁热修补之前的快照）；以执行端复跑记录为准。协调人若要一份「内核自己跑」的绿记录，让内核在现门禁上再跑一次 G01 即可，候选不用动。

## 8. 证据

- 候选与范围：`.agent/runs/t085-desktop-hub-reply-ui/attempt-001/candidate.patch`、`candidate.stat.txt`、`changes.json`
- 合同：`.agent/plans/t085-desktop-hub-reply-ui.v2.md`
- 执行：`.agent/runs/t085-desktop-hub-reply-ui/attempt-001/summary.md`、`executor-report.md`、`checks/01/checks.json` 与 G01/R01/V01/V02/V03 日志
- 门禁热修补与复跑：`.agent/mailbox/tasks/T085-3-gate-pre/evidence/hotfix-20261128T005523881259Z.diff`、`.agent/mailbox/tasks/T085-5-exec/evidence/recheck-attempt-001-20261128T013831077531Z.log`、`carry-attempt-001-20261128T011905035667Z.patch`
- 战后门禁：`.agent/mailbox/tasks/T085-6-gate-post/report.md`、`evidence/mutate-20261128T015643727081Z/mutations.json`、`evidence/whitebox-20261128T015641597888Z.py`

Verdict: ACCEPTED_WITH_EXCEPTION
