# 复审记录：t090-desktop-hub-turns-ui attempt-001（七端信箱 hub）

- 合同：t090-desktop-hub-turns-ui.v1（base 641d90af5e22a6119cf61da2e5d5b2538c08c285）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261202T140454462888Z-dd5b），终审报告如下

## 终审报告

# T090-7-audit-post 终审报告（audit-sonnet，2026-12-02 UTC）

## 结论
通过。候选补丁忠实于合同 t090-desktop-hub-turns-ui.v1 第 1–10 条；改动只在合同允许集合内；既有测试与断言一条没删没弱化；内核五条检查与门禁的白盒、变异全绿。没有阻塞项，不退回。

## 一、材料
- 合同：.agent/plans/t090-desktop-hub-turns-ui.v1.md
- 候选补丁：.agent/runs/t090-desktop-hub-turns-ui/attempt-001/candidate.patch（7 个文件，A4 M3 D0，591 增 1 删）
- 执行概述与报告：同目录 summary.md、executor-report.md、scope.json、changes.json、observations.json、events-summary.json、checks/01/{checks.json,G01.log,R01.log,V01.log,V02.log,V03.log}
- 战后门禁：.agent/mailbox/tasks/T090-6-gate-post/{report.md,report.1.md,evidence/whitebox-20261202T140149491955Z.py,evidence/mutate-20261202T140153858709Z/mutations.json}
- JEV：.agent/mailbox/tasks/T090-6j-jev/report.md；一审：.agent/mailbox/tasks/T090-4-audit-pre/report.md
- 源码（工作目录快照）：desktop/web/src/pages/readonly1/{hub-TurnsPanel.tsx,hub-turns-logic.ts,hub-StatusView.tsx,hub-styles.css}、desktop/web/tests/{hub-turns-panel.test.tsx,hub-turns-logic.test.ts,page-hub-status.test.tsx}、组件库 {SegmentedControl.tsx,Table.tsx,Drawer.tsx,overlay/useOverlayFocus.ts}、readonly2/{logs-hub-metrics-logic.ts,logs-HubMetrics.tsx}

## 二、先读源码：实现与合同逐条对照
1. 第 1 条（文件与导出）：新文件 hub-turns-logic.ts 只放纯函数、对 ../../api 只 import type、不碰 DOM/计时器/样式表，注释里也没有禁用词；hub-TurnsPanel.tsx 导出三样（HubTurnsReader 类型、HubTurnsPanel、HubTurnsSwitch），运行时从 ../../api 只引 getHubTurns，其余 api 类型用 type 引入——视图、逻辑文件、页面都只对 ../../api 引类型，符合 Z 方案的例外只落在这一个文件上。
2. 第 2 条（九个纯函数签名）：逐字对上（export const HUB_TURNS_LAST = 200 也在）。复用而非抄算法：阶段名 hubStageName、岗位名 hubLetterName、分钟/花费/合计花费/计数用 ../readonly2/logs-hub-metrics-logic 的四个函数。
3. 第 3 条（八列逐列写法）：阶段用 /^(T[0-9]{3,6})(?:-(.+))?$/u，null 写「—」、无后缀写「协调」、有后缀走 hubStageName（未知后缀原样，因为 hubStageName 是 STAGE_NAMES[stage] ?? stage）、不匹配写原文；开始是本地时刻（Date 的本地取值，null「—」、坏值原文）；结局按 timed_out → output_ok true → false → null 依次命中，越权 > 0 时接「 · 越权 N」（N 走 countText）；花费走 costText；token 三项皆 null 才写「未回报」，否则三项都给、标签「读/缓存/出」、三个数各包一层 tt-num；载体是 adapter · model_requested，effort_effective 接「 · 档位 X」，全空写「—」，models 不显示；行序照内核顺序不另排序（toRows 就是 map，没有 sort）。
4. 第 4 条（合计、提示、表格）：合计行的写法与 readonly2/logs-HubMetrics.tsx:145-151 逐字同形（四个数各包 tt-num，花费整段包住，含「（N 个回合回报了花费）」），数值全部走 totals 而不是显示行数，有回合时才显示；truncated 时下一行逐字「只显示最后 200 个回合」（.hub-turns__note）；表格用组件库 Table，aria-label 是 `${task} 的回合`，th scope=col 由组件库给，只有用时（分钟）与花费两列 numeric。
5. 第 5 条（回合面板）：签名逐字；挂载读一次 load(task, HUB_TURNS_LAST)；alive 写法（成功与失败两支都先看 alive，卸载后不写状态）；三态文案逐字（正在读取…／没能读到回合＋pre 里 messages.join('\n')＋组件库 Button variant=secondary size=sm 的「重试」／这个主任务还没有回合）；连接中断时错误正文为空（catch 里 messages: []），不是空 catch 吞掉一切——错误标题与重试仍在。
6. 第 6 条（切换）：options 是两个字面量对象 [{value:'letters',label:'信件'},{value:'turns',label:'回合'}]、受控、aria-label 逐字「信件与回合」；两个区各由不带 class 的 <div hidden={…}> 包住（信件区 hidden={view !== 'letters'}，回合区 hidden={view !== 'turns'}），CSS 没给它们写 display，src 里也没有全局 [hidden] 规则（我扫过：只有 focusable.ts 的 hasAttribute('hidden') 与 shortcuts.ts 的 closest('[hidden]')，CSS 里没有 [hidden] 选择器）；回合面板第一次选中才挂载（opened 标记），之后只切 hidden，所以切回再切来不重读；切换容器在视图里带 key={openTask}，换任务整棵重挂、复位到 [信件]。
7. 第 7 条（接线）：视图的声明、页面 children、useCallback 个数都没动；抽屉那段逐字是 <Drawer …><HubTurnsSwitch key={openTask} task={openTask}><HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} /></HubTurnsSwitch></Drawer>，信件那一行原样保留（t073 S07 要看它）。切换是 Drawer 的第一个子元素，所以 useOverlayFocus 聚焦到的框内第一个可聚焦元素就是 [信件] 段。
8. 第 8 条（样式）：八个类各有非空规则，颜色只用 --tt-* 令牌，尺寸只用 --tt-space-*，没有十六进制颜色、没有 px 字面量（因此也不需要 /* 出处注释 */）；没有 [hidden] 选择器；选择器不落 div。
9. 第 9 条（用例）：两份新用例把 ①–⑦ 逐条钉住了（默认不读、切回合读一次且参数逐字 (T072,200)、切回切来不重读、换 key 复位且不自动读、三态、只认最后一次请求、卸载后不写状态、合计行逐字＋四个 tt-num、截断提示、八列表头与逐格取值、aria-label、radiogroup/radio/aria-checked、包裹层不带 class）；页面级那条还钉了初始焦点落在 [信件] 段与关抽屉焦点归还——这是一审第七节第 5 条建议补的那条，补上了。注入的 load 在每条用例里都是同一个引用，不会反复触发 effect。
10. 第 10 条（兼容性）：t087 S05/S06/S07/S08/S09、t073、t079、t072、t084、t085 由内核的 R01 全量跑过（1494 passed）；api.ts、components/**、src/mock/**、hub-logic.ts、hub-LettersDrawer.tsx、HubStatusPage.tsx 一个字没改（scope.json 的文件清单可证）。

实现里没有为过测试而写的特判：没有硬编码任务号、没有影子变量、没有偏移量；面板逻辑与用例里的夹具互不耦合（夹具在测试文件里自己造，实现只认类型）。

## 三、范围与「有没有弱化测试」
- scope.json：A4 M3 D0 T0，violations 空、warnings 空，七个文件全在合同允许集合内（3 个 allowed_modified + 4 个 allowed_new），没有删除文件。
- observations.json：assertion_lines_added 85、assertion_lines_removed 0、skip_markers_added 空——既有用例的断言一行没删、没改预期值。
- page-hub-status.test.tsx 的补丁只有 +22 行、0 删（新增那一条用例）。既有 28 条标题都在；两份新用例文件里没有 skip/only/todo（全 tests 目录扫过，只有无关的 skipped_links 字段名）。
- 用例总数对得上账：基线 V01 是 182 文件 / 1893 条，候选 V01 是 184 文件 / 1913 条，正好 +2 文件 +20 条（逻辑 8 + 面板 11 + 页面 1）。没有既有用例被换掉。

## 四、内核检查与门禁记录
- 内核 checks.json（候选树 9de9c3b，checks 未改候选树）：G01 6 passed；R01 全量 1494 passed（1171 秒）；V01 184/1913；V02 tsc --noEmit；V03 48 passed（逻辑 8 + 面板 11 + 页面 29）。五条 output_must_match 全部 matched=true，modified_by_checks=false、candidate_files_modified 空。执行报告里「未跑 R01 全量」这条限制已被内核的全量 R01 覆盖，不影响结论。
- 战后门禁：白盒 W01–W04 静态接线 + W11–W15 行为探针（L1–L7、P1–P7、V1、V2 共 17 个探针）在候选上全绿，candidate_defects 为空；探针是起 Vitest 测真实组件，不是抄实现。
- 变异：mutations.json 的内核记录是 caught 44 / missed 0 / skipped 0 / error 0。我逐条看过 44 个变异名，都是行为面变异（任务号位数上沿、空 session_key、补零、坏时刻、超时优先、退出码 null、越权 0、token 条件与标签、档位、连接符、合计参数、提示数字、上限 200、opened、默认段、两个包裹层、两处 alive、读取中、原文、variant、两个 aria-label、numeric、表头、用时、tt-num、提示取反、空数组、透传 load、key、任务号写死、横向、类改名、加 [hidden]），不是「改白盒断言对象」的假变异。门禁没有声明等价变异，也没有说哪个文件不可变异；M44 工具标的「只插入代码」警告成立（它插入 [hidden] 规则，正面撞 W04），M28（重试按钮 variant）只有静态用例抓住也属实——variant 不改变行为，行为面由执行端用例覆盖。

## 五、执行报告 DoD 自述与内核线索对账（JEV）
- events-summary.json：suspicious_commands、temp_path_uses、outside_worktree_paths、masked_exit_commands、tool_errors 全空；ambiguity_mentions 0；main_repo_changed=false；新增被忽略路径只有 .pytest_cache/（git 忽略，不进候选，也没进 scope 清单）。没有「临时路径写死」「掩盖退出码」一类线索需要与自述对账，自述没有不实之处。
- JEV 的「自述完成而无证据 p=0.91」落在 D14/D15：这两条的执行报告 note 没有写命令。但实质证据在别处且成立——D14 是 scope.json（violations 空、文件清单逐个在允许集合内）与 changes.json；D15 是 observations.json（assertion_lines_removed=0、skip_markers_added 空）、R01 里 t087 S07 与 V01 的 1893→1913 计数差。属报告措辞问题，不是把没做的事说成做了。
- 误导程度 1.76/3（置信 0.40）：对照源码后，执行报告对 D01–D15 的描述与实现一致，没有夸大。

## 六、DoD → 证据
- D01：G01/S02（组件库 SegmentedControl、options 两对象、aria-label 逐字、useState 初值 letters）+ V03 面板用例第 7 条（role=radiogroup、role=radio、aria-checked true/false）+ 页面用例的 radiogroup 断言。
- D02：面板用例第 1、2 条（默认不调、恰好一次、参数 ('T072',200)、切回同一节点不再读、换 key 复位不自动读）+ 白盒 P1、V2（页面级换任务复位）+ G01/S02 的 load(task, HUB_TURNS_LAST)。
- D03：面板用例三态三条 + 白盒 P2、P3（原文换行、重试参数、重试期间回到读取中、空数组不出合计与提示）。
- D04：面板用例「只认最后一次请求」「挂载后立刻卸载」两条 + 白盒 P6、P7（晚到的成功与失败都不写状态）。
- D05：逻辑用例阶段/时刻/结局/花费/token/载体逐值 + 面板用例八列表头与逐格取值、th scope=col、aria-label「T072 的回合」、数字列带 tt-num 且其余列不带 + 白盒 L1–L5、P5 + G01/S01、S02。
- D06：逻辑用例合计三种花费情形 + 面板用例合计行逐字与四个 tt-num + 白盒 L6、P4（合计→提示→表格的次序）+ 对照 logs-HubMetrics.tsx:145-151 同形。
- D07：逻辑用例截断提示逐字 + 面板用例 truncated 那一行 + 页面用例「只显示最后 200 个回合」+ 白盒 L7、P3、P4。
- D08：G01/S02、S03（视图声明逐字、只 import ./hub-styles.css、面板运行时只引 getHubTurns）+ R01 里 t087 S05/S06/S08。
- D09：hub-LettersDrawer.tsx 未在改动清单里（scope 可证）+ 页面用例的初始焦点在 [信件] 段与关抽屉焦点归还 + R01 里 t073/t079。
- D10：G01/S04（八个类非空、只用令牌、没有 [hidden]、选择器不落 div、样式表仍由视图引入）+ 我核对 hub-styles.css 新增 55 行确实无十六进制颜色、无 px。
- D11：G01/S06 + R01 里 t087 S08 全 src 整词扫描；两份新文件连注释里都没有禁用词。
- D12：R01 里 t087 S09（mock 的 JSON 仍 14 份、*Page.tsx 仍 10 个）+ scope（api.ts、components、mock、hub-logic.ts 一个字没改）。
- D13：V01（184/1913）、V02、V03（48 条）+ G01/S05（既有标题都在、总数只增、三份用例无 skip/only/todo）。
- D14：scope.json + changes.json（人工审阅，七个文件逐个在允许集合内）。
- D15：observations.json（断言行只增不删、skip 标记为空）+ G01/S05 + R01 里 t087 S07（人工审阅）。

## 七、不挡的意见（建议类，不进阻塞项）
1. 合计行用了 summary?.turns 这样的可选链：那个分支里 summary 必非 null，可选链只是因为 summary 是另一个 const、TS 收窄不过去。改成在分支里取或写 summary! 更直白；行为无差别。
2. HubTurnsPanel 的 load 是 useEffect 的依赖（合同第 9 条已写明注入必须给稳定引用）。产品路径不传 load、走缺省 getHubTurns，所以本片没有触发；将来加第二个调用方时若传内联箭头函数会每次渲染都重读，建议后续片在调用处留一行注释或用 useMemo。
3. .hub-turns__error-msg 用了 word-break: break-all：内核原文里没有空格的路径会被从中间断行；overflow-wrap: anywhere 更贴近别处的写法。不挡。
4. rowHeight={40} 与组件库缺省值相同，属冗余但无害。
5. 合同 Repository facts 说视图 useCallback 有 6 个，实际基线是 10 个（一审第七节第 1 条已记）：文档层面的事，不影响实现。
6. 执行端在仓库根留下了 .pytest_cache/（被 Git 忽略、未进候选）：跑 pytest 时没在临时目录里跑。不影响结论，只是习惯。

## 八、结论
通过。实现忠实于合同，范围没有越界，测试没有被弱化或放宽，门禁与内核的检查、探针、变异记录彼此对得上且属实；DoD 自述与内核线索无矛盾。无阻塞项，不退回任何一方。

Verdict: PASS
