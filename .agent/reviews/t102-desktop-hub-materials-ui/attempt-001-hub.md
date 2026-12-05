# 复审记录：t102-desktop-hub-materials-ui attempt-001（七端信箱 hub）

- 合同：t102-desktop-hub-materials-ui.v1（base 603293d75084c897352b6ff3a7ad7003ef20a66d）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261205T135820640082Z-3a61），终审报告如下

## 终审报告

# T102-7 终审报告（audit-sonnet，只读）

结论：通过。候选 attempt-001 忠实于合同，没有越界、没有弱化测试、没有为过测试写的特判；无阻塞项。

## 1. 核对的材料

- 合同：`.agent/plans/t102-desktop-hub-materials-ui.v1.md`
- 候选补丁：`.agent/runs/t102-desktop-hub-materials-ui/attempt-001/candidate.patch`（9 文件，+729 / −13）
- 执行概述与执行报告：`attempt-001/summary.md`、`attempt-001/executor-report.md`
- 内核的检查记录：`attempt-001/checks/01/checks.json` 与 `baseline/01/checks.json`（含各检查的输出匹配结果）
- 战后门禁：`T102-6-gate-post/report.md`、白盒文件与 `mutations.json`
- 源码：`desktop/web/src/pages/readonly1/`下的四个改动文件、`desktop/web/tests/` 下两份新用例与两份被改的旧用例、`tests/test_gate_t090_baseline.py`、`tests/test_gate_t102_baseline.py`

## 2. 范围、旧断言与「没有弱化测试」

- scope.json：A5 M4 D0 T0，越界 0、警告 0；改动只落在合同允许的 9 个文件里（4改 5 增），没有删文件、没有加依赖、没有提交。
- 三处旧断言逐字照合同改，diff 只有这几行：
  - `desktop/web/tests/hub-turns-panel.test.tsx`：aria-label 期望值换成「信件、回合与材料」；`toHaveLength(2)` → `toHaveLength(6)`，仍是「正好 6」，没改成「至少」。
  - `desktop/web/tests/page-hub-status.test.tsx`：只换 aria-label 一行，其余（焦点落在「信件」段、回合表、合计）一个字不动。
  - `tests/test_gate_t090_baseline.py`：只改四行代码（`SWITCH_LABEL_RE` 的字面量、`HIDDEN_RE` 的取值集合加 materials、hidden 种类表三项、包裹层个数 2→3）；docstring 与两句报错文案一字未动，与合同「站主限定了改动范围」一致。
- 内核摘要里的「删除了 3 行含断言的代码（新增 93 行）」＝上面那三处照实改的旧断言行，不是删检查；新增 93 行是两份新用例里的真断言。
- 新增用例 26 条（`hub-reports-logic.test.ts` 7 条、`hub-reports-panel.test.tsx` 19 条）：逐值断言、DOM 断言、请求参数断言都是实的；全仓库 grep 没有 skip/only/todo/xit；新文件里也没有 fetch / innerHTML / dangerouslySetInnerHTML / `style={{` / `role="status"` 这类禁用词。

## 3. DoD → 实现 → 证据（逐条核对源码，不是只信自述）

| DoD | 候选里的实现 | 证据 |
|---|---|---|
| D01 | `OPTIONS` 六段逐字有序；`aria-label="信件、回合与材料"`；`useState<'letters'\|'turns'\|'materials'>('letters')`；仍是组件库 SegmentedControl（radiogroup + radio + aria-checked） | hub-TurnsPanel.tsx；V01 hub-turns-panel 11 条；G01 7 passed |
| D02 | 材料区第一次选中才挂载（`materialsOpened`），四个段共用一次 `load(task)`（无 stage）；`section` 不在 useEffect 依赖里所以切段不重读；换 key整棵重挂、复位「信件」 | hub-ReportsPanel.tsx 的 useEffect `[task, load, round]`；V01「默认信件不读，材料段共用一次请求，换 key 复位」；真实模式断言 `['/api/v1/hub/reports', { task: 'T094', stage: undefined }, 30]` |
| D03 | 四段内容与次序（基准测试 / 门禁战前+战后 / 审核一审+终审 / 其余五块+协调块）；标题「阶段中文名 · 工人中文名」来自 `hubStageName`/`hubLetterName`，不抄一份；四类空态逐字 | hub-reports-logic.ts 的 `SECTION_SUFFIXES`、`hubReportsStageTitle`；V01 四条标题数组断言 |
| D04 | 报告只进 `<pre className="hub-reports__report">{report.text}</pre>`；截断行、历史行逐字；文件与证据只列名字与大小；`stage.state` 全程不读不画 | hub-ReportsPanel.tsx 的 `ReportText`；V01「报告纯文本、截断、历史、文件与证据，不显示 state」（并断言 DOM 里没有 `b` 元素） |
| D05 | 变异表三列「编号/名字/结果」、计数行「抓住 · 漏掉 · 跳过 · 出错」、null 写「—」、四个状态中文、集合外原样；只在门禁（战后）那块画 | `MUTATION_COLUMNS`、`hubReportsMutationStatus`；V01 变异边界两条 + 真实模式 T094 表格断言 |
| D06 | 旧断言只改被需求推翻的那几处；其余用例一条不删不放宽 | 内核 R01（T001–T100）1599 passed；V01 全套 196 文件 2022 条 passed（含 hub-letters-drawer、page-app、readonly2-app、t090 相关） |
| D07 | `.hub-turns-switch .tt-seg { flex-wrap: wrap; }` 一条，不缩短段名、不加第二层页签；报告与表格有 `pre-wrap`、`overflow-wrap: anywhere`、`min-width: 0` | hub-reports.css；G01。**人工项未做**：站主真窗口 100%/200% 冒烟（见第 7 节） |
| D08 | 4 改 5 增都在允许集合内；无删除、无 skip、无依赖变化 | scope.json；candidate.stat.txt |
| D09 | V02 tsc、V03 vite build 通过；新 CSS 由 `hub-ReportsPanel.tsx` 引入 → `hub-TurnsPanel.tsx` → 视图，链路到 `src/main.tsx`；只用 `--tt-*` 令牌，唯一 px 是 1px，无 `[hidden]`、选择器不落 div | V02/V03 日志；tokens.css 里用到的令牌都存在；R01 里 t013（CSS 可达）通过 |

## 4. 执行报告的自述是否属实

- D01–D09 的自述逐条对得上源码与检查记录，没有「自述完成而无证据」的项；唯一的缺口是 D07 的真窗口冒烟，执行端在 limitations 里明说没做，不是虚报。
- JEV 的三条提示：
  - 「自行解读合同」——执行端确实写了两条 `interpretations`（oracle 标签的 N 取自 ref；coordinator 为 null 时仍画「协调 · 协调人」空块），不是默默自选一种。
  - 「自述完成而无证据」——对应的是 D07 的人工项，已如实标注。
  - 「弱化测试」（p=0.60，置信 0.20）——删的三行是合同点名的改名，个数口径仍是「正好 6」「正好 3」，没有放宽或删检查；不成立。
- 内核摘要里的线索（临时路径、可疑命令）：events-summary 的 `temp_path_uses`、`suspicious_commands`、`outside_worktree_paths`、`masked_exit_commands` 全为空，`command_evidence` 是 digest_only 无法逐条查；没有能与自述对不上的线索。新增的忽略路径只有 `.pytest_cache/` 与 `desktop/web/dist/`（构建产物），不随候选进仓库。

## 5. 两条 interpretations 的复核（战后门禁点名请终审裁）

- (a) oracle 标签的 N 取自 ref 里的版本数字，`version` 参数不覆盖 ref：合同对这个函数的输出就是按 ref 的形状给「<族> v<N>」，这条读法与合同字面一致；合同也没写二者不一致时怎么办（白盒没钉是对的）。接受。`version` 形参未使用（写成 `_version`），tsc 不报，与 HubTurnsPanel 既有写法同风格。
- (b) `data.coordinator` 为 null 时仍渲染「协调 · 协调人」块并显示「这个阶段没有材料」：合同要求「其余」固定六个块，同时允许 coordinator 为 null；兜底对象写死 `worker: 'womovie-c8'`、`exists: false`，标题由 `hubReportsCoordinatorTitle('T102')`→「协调」、`hubLetterName('womovie-c8')`→「协调人」，空态逐字「这个阶段没有材料」。既保块数又不伪造报告，接受。

## 6. 战后门禁的裁定

- 白盒 10 条在候选上全绿、54 条变异每条都被抓住、`--check-anchors` 0 条不符、`candidate_defects` 为空；白盒文件与 `mutation-spec.json` 不进仓库，按规矩不当回归测试提意见。
- 变异清单覆盖了四个改动的非测试文件（hub-TurnsPanel 10、hub-ReportsPanel 29、hub-reports-logic 11、hub-reports.css 4）；接线类变异（去掉 import、把 `setMaterialsOpened` 换成 `setTurnsOpened`、依赖里加 section、去掉 alive 守卫、postGate 改段、协调人兜底改工人与 exists、去掉换行规则、去掉 pre-wrap）都在清单里并被抓住。
- 门禁端说「五个改动是测试文件，不变异」——判定成立：测试是规格不是被测对象；`tests/test_gate_t090_baseline.py` 的改动改的是门禁本身，不是候选行为。

## 7. 不挡的意见（写进报告，不进阻塞项）

1. `hubReportsOracleLabel` 的族没有白名单：形状正则 `^refs/themis/oracle/(.+)/v([0-9]+)$` 比内核的「任务号小写-slug」族宽。合同只钉「形状」，门禁也只钉形状，所以不挡；若站主要收紧，应先改合同再改实现，别在集成后单方面改。
2. `hubReportsOracleLabel` 的 `version` 形参没用上（见第 5 节）。假数据里 ref 与 version 一致，实际数据若不一致，按 ref 显示。
3. 若内核某次少给了某个阶段（`data.stages` 里查不到该项），面板会跳过这一块，而不是画「这个阶段没有材料」；内核按 Repository facts 会给齐九个阶段加协调人一项，属边界观察。
4. 执行端自述的 R01 只跑了 8 份门禁（142 passed）；内核自己跑了完整 T001–T100（1599 passed），覆盖面已够，不另计。
5. 换行规则放在新 CSS 文件里（合同指定），样式随 `hub-ReportsPanel.tsx` 静态引入进包，链路成立；`hub-reports.css` 由材料面板引入而不是视图，视图没被改动，与范围一致。

## 8. 尚未闭口的人工项（交给站主，不挡本片）

- D07 的证据是「review（站主真窗口冒烟）、G01」。G01 已过；真窗口 100% 与 200% 缩放下抽屉内与整页都不出横向滚动条这一条，本回合无人能做，执行端已如实标注。集成前请站主在真窗口跑一次并把结果记进 review。

## 9. 给协调人的并行风险（不挡本片，来自 t102 门禁会留在仓库当回归测试）

- t102 门禁 S04 钉住「视图仍应从 ./hub-TurnsPanel 引 HubTurnsSwitch」，而并行片 T101 正是改 `hub-StatusView.tsx` 的那一片：T101 若改掉这个 import，集成后 t102 门禁会红。请与 T101 那边确认保留该 import。
- t102 门禁 S06 要求 `hub-turns-panel.test.tsx` 里 radio 个数断言全文件只出现一处且是 6；以后往那份文件再加同类断言，要先改 S06。

## 10. 结论

通过。候选可集成；站主的真窗口冒烟与 T101 的 import 保留两项按第 8、9 节跟进。

Verdict: PASS
