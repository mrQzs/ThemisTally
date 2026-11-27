# 复审记录：t084-desktop-usage-by-post-ui attempt-002（七端信箱 hub）

- 合同：t084-desktop-usage-by-post-ui.v3（base 0413785fd4f934c9d2e5905cd12c7acec9e61bdb）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261127T210915657321Z-20f5），终审报告如下

## 终审报告

# T084-7 终审报告（audit-sonnet）

## 0. 结论

结论：通过。上一轮两条阻塞项（执行端挂载守卫、合同参照）都已解决；候选实现忠实于合同 v3，改动面全在允许集合内，测试没有被弱化或写成特判；内核 checks/02 的 V01/V02/V03/G01/R01 全绿，战后门禁白盒 15 条全过、109 条变异全被抓住。

## 1. 本回合核对的材料

- 合同：.agent/plans/t084-desktop-usage-by-post-ui.v3.md
- 候选：.agent/runs/t084-desktop-usage-by-post-ui/attempt-002/candidate.patch（12 个文件）与 scope.json
- 执行概述与执行报告：attempt-002/summary.md、attempt-002/executor-report.md
- 内核检查记录：attempt-002/checks/01 与 checks/02 的 checks.json 及 V01/V02/V03/G01/R01 日志
- 战后门禁：.agent/mailbox/tasks/T084-6-gate-post/report.md、evidence/whitebox-*.log、evidence/mutate-20261127T210820730773Z/mutations.json
- JEV 判断：.agent/mailbox/tasks/T084-6j-jev/report.md
- 工作目录快照里的源码逐个读：logs-HubMetrics.tsx、logs-hub-metrics-logic.ts、logs-UsagePanel.tsx、logs-LogsView.tsx、LogsPage.tsx、api.ts、mock/hub-metrics.ts、logs-styles.css、readonly1/hub-logic.ts、components/Button.tsx、tests/test_gate_t084_baseline.py

## 2. 上一轮阻塞项逐条复核

【执行端】已解决。desktop/web/src/pages/readonly2/logs-HubMetrics.tsx 的挂载效应现在逐字是 useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, [])：setup 里先复位 true、cleanup 里再置 false（attempt-001 的旧写法 useEffect(() => () => { mountedRef.current = false; }, []) 没有了）。开发模式 StrictMode 双跑时，第一遍 cleanup 把 mountedRef 置 false 后，第二遍 setup 又复位成 true，挂载那次读的回包不再被丢弃；再加上 reqRef 序号只认最后一次，两个请求里第二个胜出，合计行与两张表都会出来。卸载后不写状态仍由 cleanup 里那一句保证。新用例 desktop/web/tests/readonly2-hub-metrics.test.tsx 里有一条用 <StrictMode> 包住这一节的用例（断言读回后合计行与「按岗位」表在文档里、不停在「正在读取…」），G01 的 S08 与探针的 StrictMode 用例都过。

【合同端】已解决。合同 v3「Behavior contract / 并发、取消与状态变化」里那句括号已从 logs-SearchPanel.tsx 改成 desktop/web/src/shell/PageFrame.tsx:69-74，并逐字钉死了写法与理由；Steps 第 5 步的指针一并同步；Non-goals 与「兼容性」都记了 logs-SearchPanel.tsx:33-38 的同一毛病属本片范围外、建议另开一片。执行报告里写的是「挂载守卫照 v3 写的」，不是偏离。

## 3. 范围与改动面

scope.json：新增 5、修改 7、删除 0、越界 0、警告 0。candidate.patch 只含合同允许的 12 个文件：5 个新文件（src/mock/hub-metrics.ts、src/pages/readonly2/logs-HubMetrics.tsx、logs-hub-metrics-logic.ts、tests/api-hub-metrics.test.ts、tests/readonly2-hub-metrics.test.tsx）与 7 个允许修改的文件。forbidden_paths（ts/packages/**、scripts/**、desktop/shell/**、desktop/web/package*.json、tests/test_gate_t084_*.py）一个没碰；依赖清单与锁文件没改（t044 过）。tests/test_gate_t084_*.py 是门禁端自己的文件，不在候选补丁里。既有 DOM 的改动只有 logs-UsagePanel.tsx 里的一行 <HubMetricsSection reader={getHubMetrics} />，加一个 import 与一个 prop。

## 4. 合同逐条核对（要点）

- 数据层：api.ts 新增四个接口与 getHubMetrics()；真实模式逐字 client.get<HubMetricsData>('/api/v1/hub/metrics', undefined, 30)；桩模式 read(['config','hub','metrics','--json'], …)，empty 给 EMPTY_HUB_METRICS、其余给 HUB_METRICS_DATA，每次 clone。既有导出与类型一字未改（diff 只有三个纯新增 hunk）。
- 夹具：mock/hub-metrics.ts 逐字与合同一致（五个工人、两个主任务、合计 28 / 8619.8 / 10.23 / 10 / 4282000 / 105100 / 2 / 3121.0），各项自洽（回合 18+3+4+2+1=28、秒 8619.8、花费 10.23、回报回合 10、读上下文 4282000、输出 105100、执行端两项等于两个主任务之和）。
- 一节的结构：section.r2-card + h2.r2-usage__heading「七端各岗位」（useId，aria-labelledby 指向标题），一个内联 style 都没有。
- 合计行：独占一个 p元素，整段文字逐字为 28 个回合 · 143.7 分钟 · $10.23（10 个回合回报了花费） · 执行端 2 个 attempt；三种花费情形（全回报只写 $X.XX、部分回报紧接「（N 个回合回报了花费）」、未回报写「花费未回报」）、分钟一位小数且过千带千分位、四个数各包 span.tt-num，都对。
- 两张表：「按岗位」8 列表头逐字、numeric 恰是除首列外的 7 列；「按主任务」6 列表头逐字、numeric 恰是除首列外的 5 列；花费格写「未回报」时仍带 tt-num（Table 按列位置加类）；按钮文字「按主任务 2 个」、secondary/sm、只改 aria-expanded、不带 aria-label、默认收起、收起时表不在文档里。
- 状态：读取中「正在读取…」（p.r2-dim）、出错（命令逐字、退出码、pre 里 messages 换行连、[重试]）、空态「这个仓库还没有七端的回合」；三态都不渲染 .tt-empty；空态不出表与按钮；这一节出错时上面的执行端卡与两张旧表照常（有专门用例）。
- 岗位名：hubLetterName（readonly1/hub-logic.ts），名册外的 helper-x 原样。
- 格式函数：四个纯函数命名与签名逐字在 logs-hub-metrics-logic.ts，只引 common-format 的 formatThousands，没有 Intl/toLocaleString。

## 5. DoD → 断言/检查 映射

| DoD | 由哪条断言/检查证明 |
| --- | --- |
| D01 | api-hub-metrics.test.ts 的 live 分支逐字 GET/30 秒/无查询、桩分支 data/empty/error/loading 与深拷贝五个用例；G01 S01 |
| D02 | readonly2-hub-metrics.test.tsx 的「节的结构」用例（section.r2-card、h2、无内联 style、无 .tt-empty）与 G01 S04/S05 的次序断言 |
| D03 | 合计行三个用例（部分回报逐字、全回报不带尾巴、花费未回报）；G01 探针 |
| D04 | 「按岗位」表用例（八列五行逐格文本 + 除首列每格带 tt-num）；G01 探针 |
| D05 | 「按主任务」用例（默认收起、展开六列逐格、tt-num 逐格、aria-expanded）；G01；R01 的 t010 白名单 |
| D06 | 读取中/出错/reject/空态/出错不牵连旧内容五个用例；R01 的 t010（.tt-empty 与内联 style 探针） |
| D07 | candidate.patch 里 t010 只有一个 hunk（ALLOWED_BUTTONS 追加一个名字，其余未动）；R01 的 t010 26 passed；G01 S07 |
| D08 | G01 S03/S04 与 R01 的 t010（r2_code_files 扫 readonly2 全部 ts/tsx） |
| D09 | scope.json（A5 M7、越界 0、警告 0） |
| D10 | candidate.patch 的 diff：readonly2-logs.test.tsx 只加一个 prop；两份新用例无 skip/only/todo |
| D11 | executor-report.md 逐项 D01–D12，与 checks/02 的记录逐条相符 |
| D12 | G01 S08 的逐字正则 + StrictMode 用例 + 变异 S01（去掉 setup 里的 mountedRef.current = true）被抓住 |

## 6. 测试强度与「没有为过测试而特判」

两份新用例都渲染真实组件并断言真实 DOM（文本、class、aria 属性、在不在文档里），没有把业务逻辑抄进测试，也没有把被测组件 mock 掉；读取次数按合同不钉死；没有 skip/only/todo；既有用例一条没删没改。执行端没有为过门禁写特判：合计行、表格、错误块的文字都是合同逐字钉死的值，格式化走四个纯函数而不是在用例里对齐。战后门禁声称 109 条变异全部被抓住（mutations.json：caught 109、error 0），我抽查 S01（去掉 setup 里的 true）、S02（把读取并进挂载效应）、S03（cleanup 里置 true）、S05/S06（去掉两道守卫）、S07（序号不递增）确实在清单里且都被抓住；变异覆盖执行端改的 8 个非测试文件每个至少一条，没有「没法变异」的文件。门禁端声明行为层面的证据是基准门禁 S08 与探针，与我的核对一致。

## 7. 内核检查与门禁记录

attempt-002/checks/02：V01（Test Files 171 passed、Tests 1771 passed）、V02（typecheck 退出码 0）、V03（build，输出 built in）、G01（tests/test_gate_t084_baseline.py 10 passed：S01–S08 + q1_npm_test_green + d01_section_probe）、R01（t001–t082 全量 1431 passed，退出码 0）；all_required_passed=true，candidate_files_modified 与 unexpected_files_by_checks 均为空。attempt-002/checks/01 的 R01 退出码 1，失败的是 ts/packages/ui 的 follow 用例（t018 的 test_pipeline_follow_tests、t021 的 test_pipeline_locked_existing，报 expected <redacted> to match /^[A-Za-z0-9_-]{43}$/u），本片候选没碰 ts/packages 与服务端，checks/02 原样重跑全绿，判为服务端用例的环境抖动，与本片无关。

## 8. JEV 判断核对

- 「自行解读合同 p=0.93」：执行报告里确实列了两条 interpretation（ok 为假且 exit_code 为 null 时按 2 显示；样式在 logs-styles.css 末尾追加最小规则），都写了理由，合同的 Report back 也要求把合同未定义的取舍写进 interpretations。两条都不违反合同正文（合同只钉死 reject 时按 2、样式只许追加不改既有），我按不挡的意见记在第 9 节。
- 「自述完成而无证据 p=0.83」：逐条对下来，DoD 里证据是 scope/diff/review 的三条（D09、D10、D11）按合同就是这三样，其余每条都有命令、输出或用例；执行报告里 V01/V02/V03/G01 的自述与内核 checks/02 的记录逐条相符（R01 那条执行端只跑了相关部分并写明了，内核在候选树上跑了全量，全绿）。
- 「超出范围 p=0.23」「弱化测试 p=0.06」：与我的核对一致，不成立。

## 9. 不挡的意见（建议类，不列进阻塞项）

1. 超时一类信封的 exit_code 是 null，这时出错块会写「返回退出码 2。」，读者会以为是普通失败而不是超时。合同只钉死了 reject 按 2，属合同未定义的边角，执行端已写进 interpretations。若站主在意，可另约一句口径。
2. 读取效应是 useEffect(() => { load(); }, [load])，而 load 依赖 reader。仓库里两个调用点的 reader 都是稳定的（LogsPage 传模块级导入的 getHubMetrics；测试里是一次性创建的 vi.fn），实际只读一次；但若以后有人传每次渲染新建的函数，这一节会随父组件重渲染重复读。当前不算缺陷。
3. 读取函数 reject 时 messages 是空数组，出错块里会留一个空的 pre 框。合同要求 reject 时 messages 空数组，这条满足，空框只是观感。
4. V03 的产物 desktop/web/dist/ 与 .pytest_cache/ 留在工作区（都被 Git 忽略，不进候选），执行报告已交代。
5. attempt-002/checks/01 的 R01 抖动已在第 7 节记下，不必处理。

## 10. 证据

- 合同：.agent/plans/t084-desktop-usage-by-post-ui.v3.md
- 候选：.agent/runs/t084-desktop-usage-by-post-ui/attempt-002/candidate.patch、scope.json
- 执行：.agent/runs/t084-desktop-usage-by-post-ui/attempt-002/summary.md、executor-report.md
- 检查记录：.agent/runs/t084-desktop-usage-by-post-ui/attempt-002/checks/02/checks.json 与同目录 V01/V02/V03/G01/R01 日志
- 战后门禁：.agent/mailbox/tasks/T084-6-gate-post/report.md、evidence/mutate-20261127T210820730773Z/mutations.json
- 本报告：.agent/mailbox/tasks/T084-7-audit-post/report.md

Verdict: PASS
