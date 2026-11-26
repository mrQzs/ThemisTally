# 复审记录：t079-desktop-owner-inbox attempt-002（七端信箱 hub）

- 合同：t079-desktop-owner-inbox.v4（base 37ee006aa7bc80945089180db7bedb42f68edc91）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261126T222949592639Z-bb05），终审报告如下

## 终审报告

# T079-7-audit-post 终审报告（audit-sonnet）

## 结论

**通过。** 候选（attempt-002，24 个文件）忠实于合同 v4：服务第 26 条只读路由、白名单、桌面端「站主收件箱」抽屉与接线都按 B1–B13 写死实现；四份旧门禁与三份包内用例按「兼容性」一节逐处改过，只删了 3 行断言（都是 25→26 的条数改写，替换后的断言一样或更强），没有删用例、没有弱化。内核的独立复跑五条检查全绿（V01 46、V02 1714、V03 built in、G01 11、R01 1378）。战后门禁的 51 条变异全被抓住，没有查出候选缺陷。

有三条不挡的意见（第六节），最值得站主看的是夹具里那封「站主 → 协调人」的信：它让桩模式下的站主收件箱出现一封不是发给站主的信（合同没钉 to，真实内核不会返回这种信），只影响桩样例，按规矩不构成打回。

## 一、我核了什么

只读材料：候选补丁 `.agent/runs/t079-desktop-owner-inbox/attempt-002/candidate.patch`（123 KB，逐文件看过全部删除行）、`scope.json`、`candidate.stat.txt`、`summary.md`、`executor-report.md`；合同 `.agent/plans/t079-desktop-owner-inbox.v4.md`（逐条 B1–B13 与「兼容性」一节）；内核的五条检查日志 `checks/01/{V01,V02,V03,G01,R01}.log`；战后门禁的 `T079-6-gate-post/report.md` 与 `evidence/mutate-20261126T215826059038Z/{mutations.json,M06,M07,M19,M34}.log`；JEV 判断 `T079-6j-jev/report.md`；以及工作目录里候选应用后的源码与用例（我读的是冻住的那棵快照，不是主工作区）。

方法：先读实现源码，再看检查与门禁记录；「全绿」不作为结论的依据，每条 DoD 的自述都回到源码或日志里找对应物。

## 二、逐条对照合同（实现 → 证据）

| 合同条 | 要求 | 实现里是什么 | 证据 |
|---|---|---|---|
| B1 路由 | 第 26 条 GET /api/v1/hub/inbox，pattern 逐字 exact()，只认「无参」或「恰好一个 unread=1」，其余 badParam 且不起内核 | readroutes.ts:692–708：others>0 / values>1 / values[0]!=="1" 三条拒绝条件，badParam 文案逐字；argv 两条字面量写在 handle 里；jsonRoute(…, HUB_INBOX_ALLOW) | hub-inbox-routes.test.ts 的五类坏参数各一例回 400 且 `argvsOf(report)` 为空；白盒 W06 探针「其余写法一律 400 且内核调用记录为空」；R1–R8 变异全被抓住 |
| B1 另立表 | HUB_INBOX_ARGV 位置/声明行/两条键/闭合 `};` 单独一行/块内记号恰好两次；不并进 READ_ROUTE_ARGV | readroutes.ts:141–149：紧跟 FOLLOW_ARGV 之后，声明行逐字，两条键各一行，`};` 单独一行，块内 `"api.hub.inbox.get` 恰好 2 次；READ_ROUTE_ARGV 只有无参那条 | argv-templates.test.ts 新增 describe「HUB_INBOX_ARGV 过内核真正的解析器」断言带 --unread 的那条不在 READ_ROUTE_ARGV 里；G01 S01 |
| B1 条数注释 | 三处「25 条」→「26 条」；:685 末尾补本片那一句（23/24/25 那几句原文保留） | readroutes.ts:1、:468、:714 均为「26 条」，:717 末尾补的那一句与合同逐字相同；文件里再无「25 条」 | t042 :407/:408、t072 :281/:282、t073 S11、t076 S01/S10 的互钉记号；G01 S11、R01 |
| B2 白名单 | 恰好 16 条路径、次序逐字、last 用 allowEnum(200n)、信件九条复用 filter、HUB_LETTERS_ALLOW 与两行锚点一字不动 | redaction.ts:407–416：7 条顶层 + `...HUB_LETTERS_ALLOW.filter(([path]) => path[0] === "letters")`；diff 里 redaction.ts 只有新增块，HUB_LETTERS_ALLOW 未动 | hub-inbox-routes.test.ts：七个顶层键的合格值与越界值各一例、信件键两例、未登记键不丢（凭据形状只遮那一段）；白盒 A1–A4 变异（含 200n→200）全被抓住 |
| B3 数据层 | 接口多行每项一行末项带分号；live 分支逐字；桩分支 command 与参数一致 | api.ts:306–314（摊平后等于合同串）、:784–791 | api-hub-inbox.test.ts 的 live 两例（路径/查询/时限）与桩四例；G01 S03 |
| B4 夹具 | 三个导出按序、整份文件只一处信件数组、计数对得上、多行正文转义 \n、https:// 链接、<b>x</b>、body_truncated、事由跨主任务、禁用词 | mock/hub-inbox.ts：4 封在 DATA 里、UNREAD.letters 为空、total 4/unread 2 与 msg_id: 4 / unread: true 2 对得上；正文含 `第一行：摘要\n第二行…`、https://example.com/t079/plan、<b>x</b>；task_id 有 T078-5-exec / T079-1-plan / T078-2-contract；只有 `import type` | G01 S04；api-hub-inbox.test.ts 核对夹具计数 |
| B5 纯函数 | 四个函数的签名与文案逐字 | hub-logic.ts 末尾：hubInboxSummary/hubInboxButtonLabel/hubInboxTaskLabel/hubInboxEmptyText；200 写成常量 INBOX_LAST | hub-inbox-logic.test.ts 与 hub-logic.test.ts 各一组；G01 S05 |
| B6 共用行 | 同文件导出 HubLetterRow；taskLabel 不传时 DOM 与现在逐字相同；类名一个不改（`hub-letters__hint`） | hub-LettersDrawer.tsx:33–61：类名与原来逐字相同，taskLabel 给了才多挂一枚主任务号 Tag；仓库里没有 `hub-letter__hint`（全仓库 grep 为空） | 既有 hub-letters-drawer.test.tsx 10 条与 page-hub-status.test.tsx 原样通过（V02）；t073 S06/S09；G01 S06 |
| B7 抽屉 | SegmentedControl「全部/未读」+ aria-label 逐字；四态文案；只认最后一次请求；正文纯文本；类名静态双引号 | hub-InboxDrawer.tsx 全文件：aria-label「收件箱范围」、loading/error/空态/列表四态、「重试」按钮、useEffect 的 alive 标志只认最后一次、类名全静态双引号；无 dangerouslySetInnerHTML/内联 style/role=status；新源码里没有网络或 HTML 写入接口名（全目录 grep 为空） | hub-inbox-drawer.test.tsx 11 条（四态、两种空态、切换重读、旧请求不覆盖、卸载不写状态、正文里 <b> 与链接原样显示、innerHTML 不含 <b> 与 href=）；白盒 D1–D8 变异全被抓住 |
| B8 视图 | 按钮是未读段的兄弟元素、secondary/sm、data-hub-inbox-button、无障碍名称取 data.unread['站主']（>0 的 number）、两抽屉互斥、关抽屉焦点归还 | hub-StatusView.tsx：ownerUnread() 取 `unread['站主']` 且 `typeof count === 'number' && count > 0`；按钮紧跟 `<p data-hub-unread>`；openLetters 置 openInbox=false、openInboxDrawer 置 openTask=null；closeInboxDrawer 用 `[data-hub-inbox-button]` 还焦点 | page-hub-status.test.tsx 新增四条（文案/无障碍名称/兄弟元素/previousElementSibling、0 与非 0、开抽屉四封最新在上、关抽屉焦点归还、两抽屉互斥）；白盒 V5/V8 六种输入、M34 等变异 |
| B9 页面 | getHubInbox 以模块级引用传给视图 | HubStatusPage.tsx：`import { getHubInbox, … } from '../api'` + `getInbox={getHubInbox}` | 白盒 G2（页面不引 getHubInbox 被抓住）、G3（页面把别的读取函数当收件箱的被抓住）；W04 静态 import + W07 页面探针 |
| B10 样式 | 只加在 hub-styles.css、只用设计令牌、无 px 字面量、类名一一对应 | hub-styles.css 新增 61 行：只用 --tt-space-* / --tt-text-* / --tt-surface-2 / --tt-radius-md，无十六进制与 px | G01 S10（类名双向核对） |
| B11–B13 用例 | 三份新前端用例 + 两份新服务用例 + 改两份 | hub-inbox-routes.test.ts（替身，6 条）、hub-inbox-real.test.ts（真内核真服务，3 条）、api-hub-inbox.test.ts（7 条）、hub-inbox-logic.test.ts、hub-inbox-drawer.test.tsx（11 条）、hub-logic.test.ts 与 page-hub-status.test.tsx 追加 | V01 46 passed、V02 1714 passed；既有用例一条不删（下面第四节） |
| 兼容性 | 四份旧门禁 + 三份包内用例逐处改 | t042 :407/:408/:541–553；t072 :281/:282/:636/:637/:648/:650/:652；t073 只改 S11；t076 的 T042_TAIL 六条、T042_COUNT_NEW/OLD、T073_COUNT_NEW/OLD、marks_new/marks_25_in/marks_old、三条直查 | 与合同写死的改法逐字一致；G01 S11 与 R01 全绿 |
| 范围 | 17 改 + 7 新，无越界、无删除、无依赖变化、README 与文档未动、src/mock 仍恰 14 份 JSON、不新增 *Page.tsx | scope.json：violations 空、warnings 空、D=0、T=0；find src/mock 的 *.json 恰 14 份；patch 里没有 package.json / lock / README / docs | D10 成立 |

## 三、执行报告的 DoD 自述 ↔ 实际

| DoD | 自述 | 我核到的 | 判定 |
|---|---|---|---|
| D01 | 路由成立、argv 逐字、五类坏参数 400 且内核记录为空、内核退出 1 回 200 | 实现与用例逐条对上；R1–R8 变异全被抓住 | 成立 |
| D02 | 白名单 16 条、200n、越界遮罩、未登记键不丢、HUB_LETTERS_ALLOW 未动 | redaction.ts diff 只有新增；A1–A4 变异全被抓住 | 成立 |
| D03 | 真内核逐字段一致、别人的信不出现、total/unread 对得上、无信箱为空 | hub-inbox-real.test.ts 起真 Bun 服务 + 真 Python 内核，3 条用例；V01 里跑通 | 成立 |
| D04 | 接口与读函数逐字、live/桩两条分支 | api.ts 逐字对上；api-hub-inbox.test.ts 7 条 | 成立 |
| D05 | 四个纯函数有用例 | 两份用例文件各有 | 成立 |
| D06 | 抽屉四态、两种空态、切换重读、只认最后一次、卸载不写状态、最新在上、正文纯文本 | hub-inbox-drawer.test.tsx 逐条对应 | 成立 |
| D07 | 按钮是兄弟元素、文案与无障碍名称、焦点归还、两抽屉互斥 | page-hub-status.test.tsx 新增四条 + 白盒六种输入 | 成立 |
| D08 | T073 行为与文案不变、<li> 抽成同文件导出、回退未触发 | DOM 逐字相同（diff 里只是把原 <li> 整段搬进组件）；既有 10 条用例原样过；仓库无 hub-letter__hint | 成立 |
| D09 | 四份旧门禁与三份包内用例逐处改、互钉链自洽 | 与合同写死的改法逐字一致；G01 S11 + R01 1378 全绿 | 成立 |
| D10 | 全在允许集合内、无依赖变化、README 与 docs 未动、mock 仍 14 份 JSON | scope.json violations 空；我自己 find 过 14 份 JSON；patch 里无 lock/README | 成立 |
| D11 | 报告逐项说明 | 报告有 interpretations 三条（各有 quote/adopted/reason） | 成立 |

内核摘要里的线索我也对了：「新增被 Git 忽略的路径」只有 `.pytest_cache/` 与 `desktop/web/dist/`（跑检查的产物，不在候选里，scope 的 24 个文件不含它们）；「删除了 3 行含断言的代码（新增 203 行）」我逐行找到了这 3 行——argv-templates 的 `toHaveLength(25)→(26)`、kernel-runner 的时限数组 25→26 个值、routes-auth 的 `toBe(25)→toBe(26)`，三处都被同等或更强的断言替换，没有别的删除；摘要没有列「临时路径」或「可疑命令」，报告里也没有与之冲突的自述。

## 四、测试有没有被弱化

- candidate.patch 里被删除的 `expect(` 行只有 3 行（上面那三处条数改写），每一行都有对应的更强断言。
- t042/t072/t073/t076 的删除行逐条核过：全是 25 系改成 26 系的记号与消息，没有删掉任何一条「应含」检查，没有把「恰好」放宽成「不少于」。下限「不应少于 23」、消息「末尾补 60、150、30」两处按合同原样留着。
- page-hub-status.test.tsx 的既有用例只加了 `getInbox={inboxReader}` 参数与四条新用例，一条不删；hub-logic.test.ts 只追加四个纯函数的 describe；routes-auth/kernel-runner/argv-templates 只加条目与改条数。
- 门禁端声明的变异清单 51 条覆盖了执行端改动的每一个非测试文件（readroutes 8、redaction 4、hub-logic 6、hub-InboxDrawer 8、hub-StatusView 8、hub-LettersDrawer 4、api.ts 4、HubStatusPage 3、mock 3、css 3），全部被抓住，没有 equivalent / expect_missed / unmutated。

## 五、战后门禁的四点（门禁端请我判断的）

1. **G2 两头背书** —— 成立：W04 静态查页面 import 里有 getHubInbox，W07 在桩 data 模式下渲染 HubStatusPage 并点页首按钮开抽屉、按夹具核对封数与概况行。M44（G2）与 M45（G3）日志里 W04 与 W07 都红了，红在指定的位置。
2. **按钮未读数六种输入** —— 成立：白盒探针覆盖站主 3、别人 5 而站主 0、站主 -2、缺键、NaN、字符串 3；V5（改取协调人的）与 V8（不查是不是 number）两条变异都被抓住，不靠等价改写（上一版那条 `>0` 改 `>=0` 确实等价，门禁端已换掉，判断正确）。
3. **夹具里那封发给协调人的信** —— 我的判断见第六节第一条：属实，合同没钉 to，真实内核（hub-inbox-real.test.ts）明确断言站主收件箱里每封信的 to 都是「站主」，所以这封信只在桩模式出现；不构成打回，但建议站主定夺。
4. **R6/R7/D1/V7 靠运行时报错让探针红** —— 我逐条翻了日志，判定成立且红在指定探针上：
   - M07（R7 去掉 HUB_INBOX_ALLOW 的 import）：W06 服务路由探针红，报「Vitest 退出码 1 / 输出里没有 Tests N passed」，探针内两用例失败（路由回 500、data 为 null）。
   - M19（D1 去掉共用信件行的 import）：W04 接线红（缺 import 记号）+ W07 探针 5 条红（HubLetterRow is not defined），红在抽屉/视图/页面三组。
   - M34（V7 去掉收件箱抽屉的 import）：W04 红 + W07 探针 3 条红（HubInboxDrawer is not defined），红在视图的按钮/互斥与页面那三组。
   - M06（R6 处理器换用信件那份白名单）：同在 W06 服务路由探针。
   这些是「import 被摘掉 → 接线断 → 探针红」，探针确实走到了那条接线，判定为真阳性。

## 六、不挡的意见（建议类，不进阻塞项）

1. **夹具里有一封不是发给站主的信**（`desktop/web/src/mock/hub-inbox.ts` 第四封：`to: 'womovie-c8'`）。行内会渲染成「站主 → 协调人」，并且 `page-hub-status.test.tsx` 里有一条断言正好钉了这句。真实内核 `--to=站主` 永不返回这种信（真内核用例逐条断言 `letters.every(row => row["to"] === "站主")`），所以这只会出现在桩模式。合同 B4 没钉 to，门禁也不查，按规矩不挡。要改的话是一处 `to` 加一处断言。站主决定要不要做。
2. **`ts/packages/ui/test/routes-auth.test.ts:83` 的 it 标题还写「25 条读路由」**（断言已是 26）。合同的「兼容性」一节点名的行号清单（:1、:3、:20、:81、:130）没点到它，执行端照合同改没有越界，是合同漏了一行。纯文案，一处即可。
3. **执行报告 limitations 里有两句自相矛盾**：一处说 desktop/shell/node_modules 在执行域未安装，另一处说已单独跑出 desktop/shell 的 npm test「# pass 392 / # fail 1」。内核的独立 R01 在装好依赖的环境里 1378 全绿，说明那 3 项红确实是执行域建不了 junction 的环境问题、与本片无关；报告那句话写得不准，但不需要回执行端。

## 七、JEV 四条信号的复核

- 「自行解读合同 p=0.94」：报告的 interpretations 有三条（B6 的 taskLabel 读法、B5 的 200 常量、kernel-runner 里的记号注释），每条都有 quote/adopted/reason。我逐条对了合同：这三条读法都成立且不违反任何写死的字串，第三条（把「60, 150, 30, 30, 30, 30]」写进注释供门禁记号核对）是 t072/t076 S11 的现实要求，符合合同「注释不参与判定」的口径。唯一没写进 interpretations 的是夹具那封信的收件人（属数据选择，不属合同解读）。判据关心的事由已由报告承担。
- 「自述完成而无证据 p=0.88」：D01–D11 每条都有对应命令或测试（D10 的「review」类证据我另行核了 scope.json、mock 计数与 lock 未改）。成立。
- 「超出范围 p=0.21」：scope.json 24 个文件全在允许集合内，0 越界 0 警告。成立。
- 「弱化测试 p=0.57」：全补丁只有 3 行 expect( 被删，都是条数 25→26；无 skip、无 loosen。成立。

## 八、证据

- 候选：`.agent/runs/t079-desktop-owner-inbox/attempt-002/{candidate.patch, scope.json, candidate.stat.txt, summary.md, executor-report.md}`
- 内核检查：`.agent/runs/t079-desktop-owner-inbox/attempt-002/checks/01/{V01.log,V02.log,V03.log,G01.log,R01.log}`
- 合同：`.agent/plans/t079-desktop-owner-inbox.v4.md`
- 战后门禁：`.agent/mailbox/tasks/T079-6-gate-post/report.md`、`evidence/mutate-20261126T215826059038Z/{mutations.json, M06.log, M07.log, M19.log, M34.log}`
- JEV：`.agent/mailbox/tasks/T079-6j-jev/report.md`

Verdict: PASS
