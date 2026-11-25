# 复审记录：t073-desktop-hub-letters attempt-001（七端信箱 hub）

- 合同：t073-desktop-hub-letters.v1（base 45a33cc9da957b435ccc92ed3f47938fdba1d2c3）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261125T093804246715Z-3d69），终审报告如下

## 终审报告

# T073-7 终审报告（T073-7-audit-post）

## 结论
通过。没有阻塞项。五条不挡的意见在第六节。

## 一、材料
- 候选补丁：`.agent/runs/t073-desktop-hub-letters/attempt-001/candidate.patch`（23 个文件，+1404/−66）与 candidate.stat.txt
- 执行报告与内核摘要：executor-report.md、summary.md
- 合同：`.agent/plans/t073-desktop-hub-letters.v1.md`（B1–B10、兼容性一节、D01–D11）
- 战后门禁：T073-6-gate-post 的 report.md、mutation-spec（49 条）、内核的 mutations.json 与 49×3 份逐条日志
- 源码逐份读过：readroutes.ts、redaction.ts、api.ts、mock/hub-letters.ts、hub-logic.ts、hub-LettersDrawer.tsx、hub-StatusView.tsx、HubStatusPage.tsx、hub-styles.css、两份文档、t042/t072、三份包内服务用例、七份前端用例

## 二、B1–B10 逐条核对（实现忠实度）
| 合同 | 候选实现 | 判定 |
|---|---|---|
| B1 服务路由 | readroutes.ts:122 argv 模板、:653–662 路由项、:696 SPECS 条目；pattern 逐字 `/^\/api\/v1\/hub\/letters\/([^/]+)$/u`；任务号不合 `^T[0-9]{3,6}$` 先回 badParam("任务号不合法")、再起内核；未标 public；三处「23 条」改「24 条」（:1、:453、:667），:658「（第 23 条）」原文保留并在其后逐字补第 24 条那句；全文无「22 条」 | 符合 |
| B2 白名单 | redaction.ts:349/358/363 三个新校验函数，:382–394 的 HUB_LETTERS_ALLOW 恰好 11 条、次序逐字；body 未登记并写明 2848 封/54 封/1.9% 的理由；redaction.ts 只增不删（53 行全加），两行变异锚点（:338–341 一带）未动 | 符合 |
| B3 数据层 | api.ts:280/295 两个类型、:723–729 getHubLetters；live 分支逐字 `client.get(`/api/v1/hub/letters/${encodeURIComponent(task)}`, undefined, 30)`；桩分支 command 逐字、empty 给空样例；文件头「14 个读函数」未动 | 符合 |
| B4 夹具 | mock/hub-letters.ts 只 `import type`；四封信覆盖多类型、一封 unread、一封 at null、一封 body_truncated、正文含 `<b>x</b>`；无像凭据的值 | 符合 |
| B5 纯函数 | hub-logic.ts 末尾七个函数逐条对上：null→「—」、jev-judge→JEV、六个工人走既有 hubPostName、类型色调、时刻走既有 hubClock 写法、正文按换行拆分、倒序不改原数组、截断提示逐字 | 符合 |
| B6 抽屉 | hub-LettersDrawer.tsx 导出 `HubLettersReader` 与 `HubLettersDrawer({task,title,load})`；四态文案逐字（正在读取…／没能读到信件＋报错原文＋重试／这个主任务还没有信／列表）；只认最后一次请求与卸载后不写状态（alive 守卫）；正文纯文本渲染——无 dangerouslySetInnerHTML、无内联 style、无 role="status"，新源码与注释都不出现网络接口名与 HTML 写入接口名（grep 复核过） | 符合 |
| B7 视图 |任务号格合 `^T[0-9]{3,6}$` 画 ghost/sm 按钮（等宽字形由 hub-styles.css 的 `.tt-table td .hub-task-button` 给）、aria-label「查看 <T> 的信件」、Enter 停止冒泡、data-task 仍是字符串（null 兜「—」）、rows 与分组都 useMemo、抽屉标题是任务号加标题、关抽屉后把焦点还给那枚按钮 | 符合（焦点归还的实现手段与合同写的「记 ref」不同，见第六节 c） |
| B8 页面 | HubStatusPage.tsx 以模块级引用 `getLetters={getHubLetters}` 传给视图；load/isEmpty/empty 未改 | 符合 |
| B9 样式 | 只加在既有 hub-styles.css（+88 行、无新文件）；只用 --tt-* 令牌，无十六进制与颜色函数，唯一的 px 是 1px | 符合 |
| B10 文档 | 架构文档 D11 行仍 4 列、内容列三个词保留并改成合同写死的句子、命令列补 `config hub letters --task <T> --json`、末列「是（T072、T073）」；UI 文档 6.11 第一句保留、第二句改成合同写死那句，6.13 加一段抽屉规格；text/json 代码块一个没动；不出现「msg-id」「载体」「前置条件」 | 符合 |

## 三、范围、依赖与旧断言
- 23 个文件全在合同的 allowed 集合内（16 改 7 增、0 删）；三份 README 未动；package.json / package-lock.json / bun.lock 未动；内核摘要「变更 A7 M16 D0 T0 · 越界 0 · 警告 0」与候选一致。
- 「兼容性」一节点名的改动逐字对上：t042 的三处 23→24、时限数组由末三位改末四位（values[-4]=60 providers、[-3]=150 live、[-2]=30 hub status、[-1]=30 hub letters，消息逐条对应）、下限「不应少于 23」与「末尾补 60、150、30」未动；t072 的 `t042.count("24 条") < 2` 及其逐字消息、三处 toBe/toHaveLength、三份包内用例的 23→24；routes-auth / kernel-runner / argv-templates 的四处改法与说明文字。
- **没有一条旧断言被删掉或放宽**：唯一看着像放宽的是 t072 里 `t042.count("24 条") < 2`（原 < 3），但那是合同逐字指定的改法（合同写明 t042 改后字面「24 条」只剩两处），消息「仍要求三处」也是合同逐字给的。
- 内核摘要「删除了 3 行含断言的代码」的线索 = t042 与 t072 里三条 problems.append 消息行（23→24 的改写），每条都被合同点名，与执行报告 D09 的自述一致，不是偷偷删断言。

## 四、执行报告与内核线索对账（JEV 四条）
- 自行解读合同：执行端在 interpretations 里逐条给了 quote/adopted/reason 共六条（B7 焦点归还的实现手段、routes 用例用 startApp、hubLetterStage 对超长号段的读法、title 的用途、七个纯函数的用例放新文件、t042 下限不动）。我逐条核过：六条都落在合同没写死的地方，行为与合同不冲突，没有一条被合同逐字禁止。不构成冲突，不退回。
- 自述完成而无证据：D01–D10 每条都点了 V01/V02/V03/G01/R01。我核了 D03 的真内核用例（hub-letters-real.test.ts 起真 Bun 服务与真内核，与 CLI 输出逐字段相等）与 D06 的「只认最后一次请求」（仓库里那条用例真能抓住 alive 守卫被删——变异 M15 证实）。
- 超出范围：无。
- 误导程度：唯一没有独立一方复跑的是 R01 的那一条失败（t030 的 junction 越界用例，执行端判为执行域符号链接行为差异）。它测的 src/shellprotocol.js 本片一字未动，采信执行端的解释；但严格说是自述，见第六节 d。
- 弱化测试：旧断言的改动全部是合同「兼容性」一节点名的改法，见第三节。

## 五、战后门禁的变异清单逐条复核
- 覆盖：13 个非测试文件全部有变异（readroutes 2、redaction 7、api 3、mock 2、抽屉 11、视图 9、纯函数 9、样式 1、页面 1、两份文档各 1、t042 1、t072 1 = 49）。
- 我把 mutations.json 里 49×3 的逐命令结果拉出来重排成表逐条对账：**每一条变异都被至少一条命令抓住；没有出现「命令没列进 expect_missed 却没红」的条目**。清单里 expect_missed 列进去的命令确实没抓住（如 W0 对 D1/D3/D4/D5/D7/D8 那几条白名单变异、W2 对 L3–L12 与 V4–V8 与 G1–G9），没列进去的命令都抓住了。
- 有 13 条比清单说得更强（清单以为会漏、实际抓住了）：M03/M04/M05/M06/M08/M09（W0 抓住白名单的正则与枚举）、M25（W0、W1 抓住去掉 hubLetterName 的 import）、M26/M27/M28/M34/M37（W0 抓住任务号形状、aria-label、Enter/Space、ghost/primary、「主任务」）。这是清单写保守了，不是候选缺陷。
- 覆盖空档（门禁端自己列的，我不当阻塞项）：D03 的真内核逐字段一致没有白盒探针（靠 V01 的 hub-letters-real.test.ts 顶住，我读过那条用例，是真服务真内核）；「卸载后不写状态」在 React 18 下没有可观察行为（实现里 alive 守卫在，且 M15 证明「只认最后一次请求」那条用例能抓住它）；真实模式下整页点开抽屉没有探针（接线由 P1 变异与 W0 的 S08 记号顶住）。
- 白盒文件与变异清单按规矩只用于本次核验、不进仓库；我没有把它们当会留在仓库里的回归测试来提意见。

## 六、不挡的意见（建议，不退回）
a. 仓库里那条「卸载后不写状态：旧请求兑现时不报错」在 React 18 下是空的（React 不再对卸载后的 setState 报警），删掉 alive 守卫它照样绿；真正兜住这条行为的是同文件「只认最后一次请求」那条用例（M15 证实）。建议以后改成钉行为而不是钉 console.error，或并入那条。
b. 夹具里那封 msg_id 写成 letter-without-time 不是内核会给的形状（真内核是<utc>-<别名>-<6 位十六进制>），是执行端为了演示 at 为 null 编的。桩模式不过白名单、无害；但留在 mock 里容易让人以为编号可以这么写。
c. B7 写的是「记按钮的 ref，关闭后 .focus()」，实现改成了按行上的 data-task 查回那枚按钮（组件库 Button 不收 ref，components/** 是禁区）。行为等价且有用例钉住（page-hub-status 的「关抽屉后焦点回到那枚按钮」），但有一处边角：若那枚按钮在「已结项」那张折叠表里、而用户此刻把表收了，查回来的按钮不存在，焦点就还不了。要用户在抽屉打开时折叠表才碰到，罕见，按站主决定要不要处理。
d. R01 唯一失败（t030 的 junction 越界用例）由执行端判为执行域符号链接行为差异，没有独立一方复跑；该用例测的文件本片没动，风险低，但建议验收端在执行域外复跑一次。
e. 门禁端提的 Table roving tabindex 读屏次序（先「行」后「按钮」）是既有行为、不是本片引入；要处理请另开一片。

## 七、我没做的
- 没跑任何测试（本回合只读；核验依据是候选源码、内核的执行记录与门禁的变异记录）。
- 没逐字核 49 份旧门禁的每一条断言（靠 t042/t072 的改法逐字对照、执行端 R01 的自述与候选范围）。
- 没复核 D03 那条真内核用例在验收环境的可跑性（依赖 git 与真内核）。

Verdict: PASS
