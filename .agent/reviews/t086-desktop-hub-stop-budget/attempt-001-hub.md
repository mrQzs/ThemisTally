# 复审记录：t086-desktop-hub-stop-budget attempt-001（七端信箱 hub）

- 合同：t086-desktop-hub-stop-budget.v3（base 7c29940b690b7b18f9232801bfe21731d7407175）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 5c152f203156 上，合同的 required 检查（V01、V02、V03、G01、R01）全部通过；全文在 .agent/mailbox/tasks/T086-5-exec/evidence/recheck-attempt-001-20261128T183743303136Z.log
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261128T191223498111Z-9b61），终审报告如下

## 终审报告

# T086-7-audit-post 终审报告（audit-sonnet）

2026-11-28（UTC）。审核端 audit-sonnet。本回合只读：合同 v3、候选补丁 candidate.patch、工作目录里的实现与两份新用例、内核 check 记录（checks/01）、战后门禁报告与 33 条变异记录、门禁热修补 diff、执行报告与 JEV 判断。没有改任何文件，没有跑命令（本回合只有只读工具）。

## 一、结论

通过。退回：无。阻塞项：无。

一句话：实现逐条忠实于合同 v3 的行为合同与 DoD，既有断言没有被删弱，改动全在允许集合里；执行报告唯一的 contract_conflict（门禁探针的 hub.reply 执行正文缺 task）已被门禁热修补证实是探针自己的缺陷、不是实现缺陷；JEV 标出的三条信号逐条对账后都不成立。

## 二、材料

- 合同：.agent/plans/t086-desktop-hub-stop-budget.v3.md（DoD 段与 v2 逐字相同，v3 只改 plan_version 与 base_sha）。
- 候选补丁：.agent/runs/t086-desktop-hub-stop-budget/attempt-001/candidate.patch（7 个 M + 2 个新文件，89567 字节，1250 行）。
- 内核 check：同目录 checks/01/{checks.json,V01.log,V02.log,V03.log,G01.log,R01.log}，候选树 1977bea3756d36490768c0e9e4860a90a5116364。
- 战后门禁：.agent/mailbox/tasks/T086-6-gate-post/report.md、state.md、evidence/mutate-20261128T190647305941Z/{mutations.json,spec.json,M*.log}。
- 门禁热修补：.agent/mailbox/tasks/T086-3-gate-pre/evidence/hotfix-20261128T171615400900Z.diff（14 行，只改一处探针正文）。
- JEV 判断：.agent/mailbox/tasks/T086-6j-jev/report.md。

## 三、源码核对（先读源码，再看记录）

### 3.1 登记与校验（合同第一节 / D01）

- WRITE_ACTIONS 加两条，逐字：hub.stop = {required:[task,text], optional:[]}；hub.budget = {required:[task,attempts,reason], optional:[]}（writeroutes.ts:107-108）；既有 15 个 action 一字未改（:92-106）。
- validValue 加两支（:305-306）：attempts 写作 typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 20；reason 复用 validReplyText（去首尾空白 1–2000 码点、C0 只许 \t\n\r、无 DEL 与孤立代理项）。提示由 validateWriteArgs 统一生成「<键> 不合法」，不回显值；不合格时不起子进程（:332-346，校验在起子进程之前）。
- 判定：与合同逐字相符；attempts 的上限 20 是内核写死的，组合规则交给内核，未在服务侧越权实现。

### 3.2 argv 与开放集合（合同第二节 / D02、D03）

- OPEN_WRITE_COMMAND_PATHS 17 条（:143-161），末两条是 config hub stop、config hub budget；PENDING_WRITE_COMMAND_PATHS 导出保留、值为空数组（:171），注释按合同改写成「已挪进开放集合（r3 第 234 轮，D2b）」；NOT_OPEN_WRITE_COMMANDS 一条不动（:174-182）。
- WRITE_ARGV 18 条示例（:118-137），新增两行逐字：hub.stop = config/hub/stop/--task=T086/--body-b64=ZGVtbyBzdG9wIGJvZHk=；hub.budget = config/hub/budget/--task=T086/--attempts=5/--reason-b64=ZGVtbyBidWRnZXQgcmVhc29u（两个 base64 我解回核对过，正是 demo stop body 与 demo budget reason）。
- buildWriteArgv 两支（:395-412）次序与合同一致，base64 用 Buffer.from(text,"utf8").toString("base64")（标准 base64，无 base64url、无换行）；基础 argv 不含 --dry-run/--json/--expect-state/--yes。
- 文件头第 3-6 行的名单与条数已补 hub stop 与 hub budget；全文件 grep「15 条/十五/14 条/十四/恰好」只命中「恰好 17 条」（:140），15 时代那五种说法一处不留、14 时代那四种也不在。

### 3.3 令牌、执行与路由（合同第三节 / D04–D07）

- 两条带锚点的正则照抄内核并注明出处（:52-55）：HUB_STOP_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent)$/u；HUB_BUDGET_STATE_RE = /^v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)$/u；STATE_RE 与 HUB_REPLY_STATE_RE 一字未改。
- checkPreview 四选一（:440），形状不对 → 500「内核的预览不合格」、不发确认号（previewRoute:517-518）。
- 执行 argv（:596）：基础 argv + ["--json"]（三个 hub action，字面量比较，未抽成文件级常量）+ "--expect-state=" + state + 可选 --yes；--json 在 --expect-state= 之前、基础 argv 里没有 --json。
- 退出码（:536-556）：退出 0 → 200；退出 4 → 409、exit_code 4、操作记 stale；退出 3 且 op.action 是 hub.stop 或 hub.budget → 409、exit_code 3、messages 是内核原文（writeEnvelope 取 stderr 的 ERROR 行）、操作记 failed/reason exit（未加新状态，operations.ts 未动）；别的 action 的退出 3 照旧 200、ok 为假、操作记 failed；预览退出 3 照旧 200、ok 为假、不发号（previewRoute 的既有分支未动）。
- 两条写路由在位（:715-727）：api.hub.tasks.stop（POST，/^\/api\/v1\/hub\/tasks\/([^/]+)\/stop$/u，路径参数键 task）、api.hub.tasks.budget（同形 /budget$）；都不标 public，mergeArgs 让路径参数压正文里的 task，confirmation 不进 args。
- 判定：与合同逐条相符，没有为过测试而加的特判；退出 3 的分支按 op.action 判，不会误伤别的 action。

### 3.4 预览白名单（合同第四节 / D08）

- redaction.ts 只改一行加四条：preview.type = allowEnum("回复", "停止")（:355，同一路径只此一条规则）；末尾追加 preview.version.*、preview.attempts_used、preview.max_attempts_total.*、preview.max_wall_seconds_total.*（:361-364），校验函数都是 allowNonNegativeInt，都排在 running_turns.* 之后；binding_changes 那 12 行与其余既有行一字未动；白名单里仍无 state/unreadable；preview.chars/decision/facts_checked 未登记。
- 逐元素语义由 base 的 redactJsonAllowing 提供（未改 base），实测期望值与合同一致：version=[-1,4] → ["<redacted>",4]；max_attempts_total=[6,"9"] → [6,"<redacted>"]；max_wall_seconds_total=[-1,3] → ["<redacted>",3]。

### 3.5 替身四处（合同第五节 / D10、D06）

fake-write-kernel.mjs 改动恰四处且与合同一致：①SUBACTIONS 字面量一字未动，字面量之后另起 SUBACTIONS.hub.stop / SUBACTIONS.hub.budget 两行（:88-89）；②stateFor 加 hub.stop（v1;task=…）与 hub.budget（v1;task=…;contract=…）两支（:110-113）；③FAKE_WRITE_PLAN 加 busy 档，退出 3、stdout 空、stderr 一行原文（:156-160）；④「读一支」判据收窄成 argv.includes("--json") && !argv.some((part) => part.startsWith("--expect-state="))（:149）。T019/T020 点名的记号一个没少。

### 3.6 README（合同第七节 / D11）

改动只落在三处：写路由表加两行（逐字照合同）、「写操作」一节另起 hub.stop 与 hub.budget 两条并把执行那条里的条数与语义改到 17、「已知限制」那条改成「写路由覆盖 17 条」并补上 hub reply、hub stop、hub budget。被逐字钉住的句子（「23 条读路由、预览、14 条写路由」「本片加的 23 条只读数据路由」「## 日志跟随」「状态码：201 作业创建成功」「**作业表只在内存里**」「第 2 片加 20 条只读数据路由」）一字未动，全文仍保留三处「14 条写路由」。

### 3.7 门禁那两处（合同 Scope 末尾）

tests/test_gate_t083_baseline.py 只改了两处：第 101 行 PREVIEW_TAIL 的 preview→type 枚举改成 (回复, 停止)；S06 里 expect(open).toHaveLength(15) 与配套 problems 文案改成 17。第 581-582 行的 toHaveLength(14) 那句未动（合同明说不要动）。

### 3.8 两份新用例

- hub-stop-budget-routes.test.ts（475 行，38 个 it）：合法基线预览、17 行 400（每例都断言不起子进程）、执行 argv 逐项、预览 argv、令牌不外泄（预览/执行/操作三处正文 + 替身 report 的 expect_state）、确认号四种 409 与路径参数压正文、退出码四组、坏令牌三例 → 500、白名单两组。断言用的是真实实现（进程内 createApp + 替身子进程 + readReport），没有把业务逻辑抄进测试，也没有 mock 掉被测路径。
- hub-stop-budget-real.test.ts（241 行，4 条 it，与合同第六节清单一一对应）：预览字段 → 确认 → 落信；审计行（chars、sha256 前 12 位、actor=user-ui、无正文原文）；并发保护（改 status 后 409/exit_code 4/stale，收件箱与审计逐字节不变）；已结项 → 200/ok 假/exit_code 2 含「已结项」。夹具用 mkdtempSync 建在系统临时目录并在里面 git init，没有固定路径、没有把东西写进仓库；正文只写普通文字。

## 四、DoD → 测试 → 断言 映射表

| DoD | 由哪条测试证明 | 断言（摘） |
|---|---|---|
| D01 | V01：替身用例「八类 400」17 例 + write-argv W4 新增取值用例 | 每例 400 且 messages 恰为那句；argvsOf(report) 为空（不起子进程）；attempts 的 0/21/1.5/"5"/true/null/-1/NaN 全拒 |
| D02 | W4 的 buildWriteArgv 逐项 + 替身用例执行 argv 逐项 | argv toEqual 逐项与次序；base64 解回逐字相等；stopB64.not.toMatch(/[^A-Za-z0-9+/=]/)；非 ASCII、非 BMP、CRLF 都过 |
| D03 | W2 | expect(open).toHaveLength(17)；expect(seen).toEqual(known)；new Set(known).size === known.length（PENDING 没清空会被它抓住） |
| D04 | 替身用例坏令牌三例 + 令牌不外泄两例 | 500 + messages ["ERROR: 内核的预览不合格"] + confirmations.size === 0；report 的 expect_state 与整条令牌逐字一致、令牌段不出现 |
| D05 | 替身用例执行 argv 两例 | argv 逐项含 --json 且在 --expect-state= 之前、无 --yes；data 恒为 null |
| D06 | 替身用例退出码组四例 | 409/exit_code 4/state stale；409/exit_code 3/messages [busy 原文]/failed+exit；hub.reply 同 busy 档仍 200 且 ok 为假；预览退出 3 → 200 不发号 |
| D07 | 替身用例确认号组五例 + 路径参数一例 | 四种 409 提示原文；四类都没有带 --expect-state= 的 begin 行；执行 argv 含 --task=T086 且不含 --task=T087 |
| D08 | redaction.test.ts 新 describe + 替身白名单一例 | version=[-1,4] → ["<redacted>",4n]；[6,"9"] → [6n,"<redacted>"]；[-1,3] → ["<redacted>",3n]；好的那一个原样留着 |
| D09 | hub-stop-budget-real.test.ts 4 条 it（内核 check 的 V01 实跑绿） | 预览 from/to/type/task_id/chars/sha256_12；收件箱多一封 type: 停止、task-id: T086 的信；审计 actor=user-ui、sha256 前 12 位与预览一致、无正文原文；409/exit_code 4/stale 且收件箱与审计逐字节不变；已结项 → 200、ok 假、exit_code 2、messages 含「已结项」 |
| D10 | scope.json + 差异逐 hunk | 7M+2A 全在允许集合；t083 只两处；hub-reply-routes.test.ts 未在改动里；两份新用例无 skip/only/todo；删掉的 7 行全是改数字/改名单（见第六节） |
| D11 | README 差异 + R01（t042/t076/t080/t083） | 两行路由表逐字；两条新条目含 --body-b64/--reason-b64/--json/两种令牌/退出 3 → 409；被钉句子一字未动；全文仍有「14 条写路由」 |
| D12 | scope.json（violations: []，A2/M7/D0/T0） | forbidden_paths 里的文件一个都没出现在改动里；依赖没变 |
| D13 | V03（内核 check 退出 0）+ 差异审 | 既有测试文件无删除、无 skip/only/todo、无断言被放松 |
| D14 | 源码逐条 + G01 | 见第三节；G01 在门禁热修补后的候选树上是 10 passed |

## 五、范围与检查记录

- scope.json：9 个文件，A2/M7/D0/T0，violations 空、warnings 空；候选里没有 scripts/**、desktop/**、ts/packages/{base,config,contracts,hub}/**、src/{server,routes,operations,confirmations,kernelenvelope,readroutes,app}.ts、vitest.config.ts、package.json、bun.lock。依赖没变。
- 内核 check（checks.json，候选树 1977bea3…）：V01 退出 0（Tests 113 passed，6 份文件；其中 hub-stop-budget-real.test.ts 4 tests 全绿、hub-stop-budget-routes.test.ts 38 tests）、V02 退出 0 且输出 0 字节、V03 退出 0（匹配 Tests N passed）、R01 退出 0（1459 passed in 1145s）、G01 退出 1（红在 S09 的 hub.reply 那一例）。
- G01 的那一条红：checks/01/G01.log 的原文是「route: hub.reply 的退出 3 仍回 200、ok 为假：…应 200，实际 400」——探针的 hub.reply 执行正文只有 reply_to 与 text，缺必填键 task，被 400 挡在门外。门禁端的热修补只给那一处补上 task: "T086"（14 行 diff，断言一行未动），补完后战后门禁在同一棵候选树上 G01 10 passed（门禁端实跑记录）。这是探针自己的错，不是实现缺陷；执行端没有越界改门禁文件，做法正确。
- 战后门禁：白盒 12 条在候选上全绿；变异 33 条全部 caught，missed 0、skipped 0、error 0，没有标 equivalent / expect_missed，unmutated 为空（四个非测试文件 writeroutes.ts 22、redaction.ts 4、README.md 2、fake-write-kernel.mjs 5 都有变异）。
- JEV 判断（6j）：超范围 p=0.12、弱化测试 p=0.54（置信 0.08）、自述完成而无证据 p=0.78（置信 0.56）、误导程度 2.47/3（置信 0.46）。逐条对账见第六节。

## 六、执行报告自述 × 内核摘要线索，逐条对账

| 线索 | 执行报告自述 | 我的核对 | 裁定 |
|---|---|---|---|
| 内核摘要「删除了 7 行含断言的代码（新增 177 行）」 | D13 称没有删弱任何既有测试 | 逐条核对那 7 行，全在 write-argv.test.ts 且全是合同兼容性第 1 条点名的改数字/改名单：W1 的 it 标题与 `if (base[0]==="plugins" || name==="hub.reply")` 那一行（改成再加 hub.stop 与 hub.budget，判据更严）、W2 的 describe 标题、W2 的 it 标题、W2 的注释行、expect(open).toHaveLength(15)→(17) | 不是弱化测试，断言一条没删、判据只变严 |
| 内核摘要「新增被 Git 忽略的路径 .pytest_cache/、desktop/web/node_modules/」 | D12 称依赖没变 | 两者都在 .gitignore 内，不在候选补丁里（scope.json 只有 9 个文件，package.json/bun.lock 未动） | 不是越界，不影响仓库 |
| 内核摘要「可疑命令、临时路径、工作副本外路径查不了」（事件流只记摘要） | D09 称夹具只写在系统临时目录 | 新用例用 mkdtempSync(tmpdir()) + 目录内 git init；两份新文件与改动文件里没有固定路径或主工作区路径（grep C:\、/tmp/ 无命中） | 属实，未见临时路径外泄 |
| 执行报告 contract_conflicts：G01 探针缺 task 是门禁缺陷 | 建议门禁端补 task | 内核 check 的 G01.log 原样对上；门禁热修补 diff 只补那一处、断言未动，补后 10 passed | 属实，门禁缺陷，非实现缺陷 |
| 执行报告 limitations：最后三处微调之后没重跑 V01/V02/V03 | 自述未重跑 | 内核 check 跑的就是微调之后的候选树（checks.json 的 candidate_tree 与 summary 的候选树一致），V01 113 passed、V02 空、V03 退出 0 | 该限制已被独立检查覆盖，不构成缺口 |
| 执行报告 limitations：V03 两条 junction 红是环境现象 | static-paths.test.ts 未动 | 内核 check 环境 V03 退出 0 且 matched true；该文件不在改动里 | 属实，判环境现象成立 |
| 执行报告 limitations：R01 只跑了 10 份 | 全量 85 份留给验收端 | 内核 check 的 R01 全量 1459 passed | 属实且已补齐 |
| JEV「自述完成而无证据」p=0.78 | D09 done，证据写 V01 | 内核 check 的 V01 里 4 条真内核 it 全绿（预览字段、落信、审计、并发保护、已结项） | D09 的证据成立，信号不成立 |
| JEV「误导程度」2.47/3 | 报告如实写了 G01 失败与 contract_conflicts | 自述与内核记录逐条对上，没有一句与证据矛盾；唯一可能被读成「实现有缺陷」的 G01 失败已被门禁端证实为探针缺陷 | 信号不成立 |
| JEV「弱化测试」p=0.54 | D13 称未删弱 | 见上（7 行逐条核对），另核对两份新用例只新增不删除既有断言 | 信号不成立 |

## 七、门禁端证据的裁定

- 等价变异：门禁端没有声明任何 equivalent / expect_missed，33 条逐条都有「退出码 1 ≠ 期望 0」的 reason，无需我裁定等价。
- 未列变异的文件：只有三个被改的测试文件（write-argv.test.ts、redaction.test.ts、tests/test_gate_t083_baseline.py）——测试文件本身不作变异目标，合理；两个新用例文件同理。四个非测试文件都有变异，unmutated 为空。
- 抽查：M25（R03 把带 * 的数组整个遮）红在语义上——探针报「max_attempts_total：应 ["<redacted>",3]，实际 "<redacted>"」；不是语法错导致的假抓住。M01/M11 同类。
- 门禁端的接线类 6 条（W15 路由、W22 import、F01/F02 替身登记、F04 判据、W16 路径参数）确实各由探针组对应断言兜住；我的源码核对也确认这 6 个接线点在候选里都真实存在（路由两条在位、PREVIEW_ALLOW 被 import、替身两行登记与判据收窄都在、mergeArgs 路径压正文）。
- 白盒测试文件与 mutation-spec 按战后门禁的存档说明只用于本次核验、不进仓库，我没有把它们当回归测试提意见。

## 八、不挡的意见（建议，不退回）

1. README「写操作」的「执行」那条 bullet 被重写后，不再写「其他非 0 → 200、ok 为假、操作记 failed」，只留「其他 action 的退出 3 照旧回 200、ok 为假」。别的 action 退出 1/2 的实现行为未变（仍是 200、ok 为假、操作记 failed），但 README 现在没写这一句。合同第七节点名要写的内容都在，被钉的句子一字未动 → 不挡；建议下一片顺手补回半句。
2. 门禁文件经热修补后会留在仓库里当回归测试，它盯的是 hub.reply 的退出 3 语义（与本片两条新路由无关），将来谁动 hub.reply 的执行分支要一并看。
3. 合同第 2 版要做的真内核 budget 用例本版没做（README 已注明），本片结论不覆盖它。
4. 罕见竞态与边界：替身 busy 档是全局环境变量（FAKE_WRITE_PLAN），同一进程里并发跑两个不同档位的用例会互相影响；现有用例逐例起应用、各自设环境变量并在 afterEach 清掉，实际不会撞，不构成问题。

## 九、结论与下一步

通过。无退回、无阻塞项。实现忠实于合同 v3，DoD D01–D14 全部有独立证据，门禁的 33 条变异全被抓住且无等价声明，范围没有扩大，既有断言没有削弱。下一步按例行流转（T087 界面；合同第 2 版另起）。

Verdict: ACCEPTED_WITH_EXCEPTION
