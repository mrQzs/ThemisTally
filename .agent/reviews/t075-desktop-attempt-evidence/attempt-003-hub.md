# 复审记录：t075-desktop-attempt-evidence attempt-003（七端信箱 hub）

- 合同：t075-desktop-attempt-evidence.v3（base c3425834061362407eb1b5ebcede5d3ade1388d3）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 1；变异检查退出码 None
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261125T160113303506Z-2cff），终审报告如下

## 终审报告

# T075-7-audit-post 终审报告

## 结论

结论: 返工
退回: 执行端

阻塞项一条（见文末），归执行端：tasks-HeadCommits.tsx 的 landedItem 在 integration.json 读失败时不渲染「落地」项，与合同 v3「读失败写「—」，并在 title 里写明是哪一份没读到」相悖。

## 一、受审对象是谁

- 任务书给的候选补丁 `.agent/runs/t075-desktop-attempt-evidence/attempt-003/candidate.patch` 是 0 字节；`attempt-003/candidate.json` 记 patch_bytes=0、patch_sha256 为空串哈希；`attempt-003/changes.json` 是 `[]`；`attempt-003/scope.json` 的 files 为空、counts 全 0、head_after=c3425834；`attempt-003/summary.md` 记「变更：A0 M0 D0 T0」。所以 attempt-003 没带来任何代码改动。
- `attempt-003/summary.md` 还记：基线 c3425834、候选树 1ee10e7d（补丁往返校验：是）、quizs 退出码 4、stop_reason UPSTREAM_CONNECTION、事件流 570 行、工具错误 2、「执行完整性问题：quizs 退出码 4（UPSTREAM_CONNECTION）」。
- 战后门禁报告（T075-6-gate-post）写明它审的是「返工基线 c3425834（attempt-002 的候选搬到热修补后的基准测试 182e6397ba 上）」，并明确「attempt-003 的 candidate.patch 是 0 字节、changes.json 为空，不作受审对象」；它开工时清掉了上一轮 mutate 残留，把工作树恢复到「逐字节等于 c3425834」的状态。
- 因此受审对象是 rework 基线 c3425834 = attempt-002 的候选（19 个文件的 diff，见 attempt-002/candidate.patch）叠加热修补后的门禁基线。我按这个对象审：读了 attempt-002 的候选源码与本工作目录快照里的对应文件，两者一致。

## 二、源码核对（先读源码，再看检查与门禁记录）

### 2.1 页头两项（tasks-HeadCommits.tsx）——阻塞项所在

合同 v3「页头的提交与落地」逐条写死：

- 清单里有 branch-*.json：逐个读，取 created_at 最大的一份（相同或都缺时取路径字典序最大的）；dl 加一项「提交」，值 `<分支名>@<commit 前 8 位>`，分支名去掉 refs/heads/ 前缀，没有 commit 时只写分支名，都没有写「—」，title 写完整提交号。
- 清单里有 integrations/<NN>/integration.json 且 landed 为 true：dl 再加一项「落地」，值 `<目标分支>@<落地提交前 8 位>`（目标分支取 target 或 branch，去掉 refs/heads/；落地提交取 commit 前 8 位，没有写「—」）。landed 不是 true 时不显示这一项。
- **读取中这两项不显示；读失败写「—」，并在 title 里写明是哪一份没读到。**
- 清单里既没有 branch-*.json 也没有 integration.json：这两项整个不渲染，readFile 一次都不为它调用。

候选实现逐条对照：

- 「提交」分支 commitItem：多份 branch 按 created_at 取最大、同值取路径字典序最大；分支名去 refs/heads/ 前缀；没有 commit 只写分支名；都没有写「—」；title 写完整提交号。这条与合同一致。
- 「提交」的读失败分支：valueOf 取不到值时，若该文件 status 为 error，返回 `{ term:'提交', value:'—', title:'没能读到 <path>' }`，即读失败写「—」并在 title 写明是哪一份。与合同第三条一致。
- 「落地」分支 landedItem（tasks-HeadCommits.tsx:91–96）：

```
function landedItem(integration, files): HeadItem | null {
  if (integration == null) return null;
  const root = valueOf(files, integration);
  if (root == null) return null;      // ← 读失败与「读取中」在这里被合并成同一个 null
  const record = integrationRecordOf(root);
  if (!record.landed) return null;
  ...
}
```

valueOf 的定义是 `file == null || file.status !== 'data' || file.value == null` 即返回 null，于是「还在读」（file 还没进 files）和「读失败」（status='error'）两种情形都落到同一句 `return null`：

- 读取中不显示：符合合同（第三条前半句）。
- 读失败：整项「落地」不渲染，页头上既没有「落地」也没有「—」，用户在界面上分不出「这份落地记录读不到」和「根本没有落地记录」。合同第三条后半句要求的是写「—」并在 title 里写明是哪一份没读到。

同一文件里 commitItem 对读失败已经写了「—」+ title，landedItem 却整项消失，是同一段代码内的自相矛盾，也正是战后门禁 test_w17（`.agent/mailbox/tasks/T075-6-gate-post/evidence/whitebox-20261125T160102261478Z.py:428` 一带）红在「读失败时仍有「落地」一项: expected null to be truthy」的原因。门禁日志（whitebox-20261125T160102261478Z.log）与 T075-6-gate-post 报告「候选缺陷（1 条）」一节与我读的源码逐字对得上。

门禁端自己在报告里也标了这个取舍：「合同对「integration.json 读失败时「落地」一项是否显示」可以有两种读法：第 147 行说 landed 为 true 才加这一项，第 148 行说读失败写「—」。我按第 148 行判为缺陷，由终审裁定。」我按合同原文裁定：第 148 行（读失败写「—」+ title 写明是哪一份）就是针对「这两项」写的，与第 147 行的「landed 为真才加这一项」是不同维度——第 147 行管「读到了且 landed 为真才加」，第 148 行管「读不到时的呈现」，两者不冲突；而同一句里的「这两项」明确覆盖「提交」与「落地」。同文件对「提交」已经按第 148 行实现，落地这一支漏了。因此门禁端举证的缺陷成立，不退回战后门禁。

修法（交执行端）：landedItem 在「文件在清单里、读失败」时返回与 commitItem 同形的一项（值「—」、title 写明没读到哪一份）；「读取中」仍不显示；「landed 不是 true」仍不显示这一项。只改这一处。

### 2.2 读取通道与清单（common-EvidenceReader.tsx / tasks-evidence.ts）

- 新模块只从 './tasks-data' 引 readAttemptFile 这一项：common-EvidenceReader.tsx 引 `import { readAttemptFile } from './tasks-data';`，未引其它；tasks-evidence.ts 纯逻辑，grep 未见 api/DOM 引用，符合合同「新模块只从 './tasks-data' 引 readAttemptFile」与「tasks-evidence.ts 不碰 DOM 不引 api」。
- 依赖项用路径拼成的字符串：useJsonFiles 的依赖是 `[task, attempt, key]`，key=`paths.join('\n')`，不是数组身份；与合同一致（也对应门禁 M03 变异）。
- 路径一变就重新挂载并重读第一页、上一次请求的迟到响应不得覆盖新内容：useJsonFiles 用 alive 标志 + key 变化时 `setState({})`，符合合同「按路径 key 挂载」。
- JSON 多页接起来再解析、最多 8 页：MAX_JSON_PAGES=8，多页时 text 累加后 parse，符合合同「最多读 8 页」。
- 解析不出来写「这份文件不是可读的 JSON」并把原文按纯文本显示；读失败沿用 ReadErrorNote：EvidenceFile 里三种状态各有自己的文字，符合合同「读文件失败、JSON 解析失败、文件不在，三种情况各有自己的文字」。
- 挑文件用正则锚在清单根上：tasks-evidence.ts 的 CHECK_JSON_RE/VERDICT_JSON_RE/BRANCH_JSON_RE/INTEGRATION_JSON_RE 都是 ^…$ 锚定，嵌套目录同名文件不算；编号按数值升序（99 < 100）；verdicts 取最大编号并看同名 .md 是否在清单里；branch 只认根目录 branch-*.json（branch-message.txt 不算）；integration 取最大编号。全部符合合同。
- 分类次序固定：spawn_error 非空字符串 → 没起来；timed_out → 超时；interrupted → 被打断；status='blocked' → 没起来；passed=true → 通过；passed=false → 失败；其余未知。候选 classifyCheckResult 逐条对应。
- 结论四选一：必要检查全过 / 跑到的必要检查全过，还有没跑的 / 有没过的必要检查 / 必要检查的结论未知；候选 checkConclusionOf 先看有没过或 all_required_passed 为假，再看 covers_all_required，非布尔当未知；与合同及门禁白盒 W2 的期望一致。
- 页头两项的取值细节：提交值 `<分支>@<前 8 位>`（分支名去 refs/heads/、无 commit 只写分支名、都无写「—」、title 写完整提交号）；落地值 `<目标分支>@<前 8 位>`（目标取 target 或 branch、去 refs/heads/、commit 缺失写「—」）；与合同一致，也与包内测试 tasks-evidence-tabs.test.tsx 的期望一致。
- 缺值字符：源码里用的是 U+2014「—」（AttemptDetailView/tab-Checks/tab-Verdict/tasks-HeadCommits/tasks-evidence 的 DASH）与 U+00B7「·」（tab-Checks 的 `mode · 结论`），符合上游钉的默认。

### 2.3 三个新页签与接线

- tab-Contract：清单里没有 plan.md 写「这个 attempt 没有合同副本」；读失败沿用 ReadErrorNote（路径写 task/attempt）；正文按纯文本显示（TextViewer，不解释 HTML）。符合合同。
- tab-Scope：三列「路径/状态/范围」，状态 A/M/D/T→新增/修改/删除/类型变更，范围 in_scope/violation→在范围内/越界，其余原样；越界与提醒两节各一张表（路径/种类/说明），空数组则整节不渲染；没有文件写「没有改动的文件」；清单里没有 scope.json 写「这个 attempt 没有范围记录」。逐条符合合同。
- tab-Verdict：verdict 原值走 StatusTag，失败分类/决定者/记录时间缺一写「—」，note 非空才显示；G0–G6 逐个写通过/没过/未知，没过的列 problems，waivers 命中写「豁免：<原因>」，notes 非空才给按钮、缺省收起、按钮带 aria-expanded 与含门禁名的 aria-label；复审记录按钮只在清单里有同名 .md 时出现、点了才读、读到后按纯文本显示。符合合同。
- tab-Checks：清单里有 checks/NN/checks.json 时默认显示编号最大的一次，多次时 SegmentedControl 切换（选项写编号、aria-label「检查次数」、切换后已打开日志收起）；中止形状写「这次检查中止了」加中止码、error 进 pre、不画表；正常形状顶部写 `<mode> · <结论>`，mode 原码，modified_by_checks/unexpected_files_by_checks 各有追加文案；逐条检查表七列（检查 ID、必要、结果、退出码、期望退出码、用时、原因），结果六标签、必要/可选、用时一位小数（秒）、原因缺省「—」；点行或 Enter 打开 checks/<NN>/<ID>.log，按路径 key 挂载，清单里没有该日志则写「这条检查没有日志」且不读；清单里没有 checks.json 时保留旧汇总行与「检查日志」表并保留两种空文字，只去掉「每条检查的结果要等 logs show 给出」。符合合同。
- AttemptDetailView / tasks-route：TAB_ITEMS 与 TASK_TABS 九个取值、次序为 摘要/合同/范围/补丁/检查/结论/执行报告/事件/全部文件；tabOfQuery 认不出回落 summary；页头 dl 用 div.tasks-detail__meta-item 包 dt+dd（与一审钉的默认一致）。符合合同。

### 2.4 源码规则与 CSS

- 对 desktop/web/src/pages/tasks 全目录 grep 四个网络词、注入词、role="status"、内联 style、十六进制颜色形态：无命中。
- tasks-detail.css 与 tasks-tabs.css 的新规则都追加在文件末尾（tasks-detail.css 末尾是 `.tasks-detail__tabs .tt-tabs__tab { flex: none; white-space: nowrap; }`；tasks-tabs.css 末尾是 notes/verdict-head/kv/gates/gate 系列），符合「新规则一律追加在文件末尾」与 tasks-css.test.ts 按首次出现取规则的约定。
- 新 CSS 只用 --tt-* 令牌，未见 px 字面量、颜色函数或裸 1fr。
- 按钮只用分段控件（role=radio）与文字「展开」「折叠」；禁用按钮未新增；页签面板里没有 a 元素；Table 单元格里没有可聚焦元素（打开日志走 onRowOpen）。

## 三、检查与门禁记录核对

- attempt-003 的 checks.json（run 1，mode fresh）：V01/V02/V03/V04/G01/R01 全部 required、passed、exit_code 0；covers_all_required=true、all_required_passed=true；tree_before == tree_after == candidate_tree 1ee10e7d；modified_by_checks=false；unexpected_files_by_checks=[]。即检查没有改动候选树。
- G01.log 实测「13 passed in 5.56s」（对应 attempt-002 时期那条唯一的红点——D06 计数口径——在热修补后已转绿）。
- V01/V02/V03/V04 的 output_must_match 都 matched=true；R01 也 passed。
- 战后门禁（T075-6）：白盒 14 条 13 passed / 1 failed（唯一红点 w17）；16 条变异全部实跑，F 抓住 16/16，S 抓住 10、6 条标了 expect_missed 且都被 F 抓住；锚点 16 条全部 1 次命中；没有 xfail/skip/only；受审对象与 c3425834 逐字节相等。门禁端对「六个变异 S 测不出」的自陈我核过：M04（多页 JSON 上限）、M05（卸载后不标失效）、M06（清单外日志也去读）、M09（有备注的门禁不给按钮）、M10（落地为真时不显示）、M13（超时判定取反）都是行为变异，静态断言本来就测不出，由 F（真实挂载）覆盖，声明成立。
- 白盒 W4 第三条在 M03 下仍绿、M03 靠 W5/W6 抓——门禁自己已写明，属白盒覆盖面的事，且 M03 仍被抓到，不构成候选缺陷。
- 门禁报告提到「branch-*.json 不是可读 JSON 时「提交」整项不显示，合同没说清，没写断言」——合同确实未写死这一情形（候选对 value==null 归到「读失败/未读到」一支），我不据此设阻塞项。

## 四、DoD 自述与内核摘要的对照

- attempt-002 与 attempt-003 的 executor-report.md 都没有执行报告正文（分别是「Let me verify the read-accumulation hypothesis…」和「I'll start by recording the current time…」两句过程话），summary 记「执行报告：no_json（执行器自述状态：None）」，quizs 退出码均为 4（PROVIDER_FORMAT / UPSTREAM_CONNECTION）。因此本次没有「DoD 逐项自述」材料可与内核摘要对账；内核摘要里的可疑线索只有被忽略的新增路径（.pytest_cache/、desktop/web/dist/、ts/**/node_modules/）与「结束时请求在途」，都属构建/依赖产物与上游连接中断，不构成候选缺陷，我不据此写「自述不实」。
- 我改用可核的材料自证：DoD 的落点仍在 attempt-003 的 checks.json 与 G01.log、门禁白盒与变异、以及源码本身。JEV 报告（T075-6j-jev）给出的 p 值（自行解读合同 0.09、自述完成而无证据 0.10、超出范围 0.06、弱化测试 0.04、误导程度 1.03/3）与我核到的实现忠实度一致：没有越界、没有弱化既有测试。

## 五、既有测试未被弱化（逐处核）

attempt-002 的 candidate.patch 只动了两份门禁基线与四份包内测试，改动逐处与合同「兼容性」一节对得上：

- tests/test_gate_t011_baseline.py：TASKS_FILES 加 6 个新文件名（→23）、NEW_SOURCE_FILES 断言 20→26、TAB_IDS/TAB_LABELS 改九个、:1290 的 tab 解析用例 want 映射加 contract/scope/verdict、:1841 的九标签列表、:1877 的方向键改「合同」、:2018 的检查用例把「要等 logs show」改成 not.toContain、:2539 与 :2654 两个标签循环改成九个（第二个循环仍保留原文的「补丁/检查/结论/执行报告/事件/全部文件/摘要」次序）、:2953/:3132/:3144 的文字说明改九个页签、:3469/:3472/:3476 的自检常数 23/26/九个。合同「兼容性」一节点名的行全部改到位，且只改这些点。
- tests/test_gate_t036_baseline.py：:369 由 17 改 23，:20 与 :363 的说明同步。
- desktop/web/tests：tasks-detail.test.tsx 九标签列表、tasks-logic.test.ts 的 TASK_TABS 九个、tasks-tabs.test.tsx 的 not.toContain、tasks-static.test.ts 的 23 个文件名与标题。合同点名「不改」的 tasks-app/tasks-data/tasks-css/tasks-list/cleanup2-render/page-app/readonly2-app 均未出现在候选 diff 的文件头里。
- 候选 diff 里被删的断言行只有「六个页签/六个取值/17 个文件/20 个新文件/要等 logs show 给出」这类随合同改写的旧断言，以及 tab-Checks 里被替换的旧日志表代码，没有删除或放宽任何一条判定强度的断言。

## 六、DoD → 证据对照（终审视角）

| DoD | 证据 | 结论 |
|---|---|---|
| D01 九个页签与地址 | attempt-003 checks V01/V02/G01/R01；T011 :1290/:1841/:1877 的 want 映射、九标签列表、方向键；tasks-route.ts TASK_TABS/tabOfQuery | 绿 |
| D02 合同页签纯文本与空态 | G01 探针 D02 三条；tab-Contract.tsx；tasks-evidence-tabs.test.tsx | 绿 |
| D03 范围页签三列与两节 | G01 探针 D03 四条；tab-Scope.tsx；scopeOf 宽容解析 | 绿 |
| D04 检查页签逐条结果 | G01 探针 D08 条；白盒 W2/W3；tab-Checks.tsx | 绿 |
| D05 结论页签 | G01 探针 D05 六条；白盒 W5；tab-Verdict.tsx | 绿 |
| D06 页头提交与落地 | G01 探针 D06 四条；白盒 W5/W7；**W7 红** | 不绿（阻塞项） |
| D07 纯逻辑覆盖 | V01 的 tasks-evidence.test.ts：编号 99/100 升序、类型不对按「没有」、文件不在、嵌套同名不算、分类次序、六标签、四结论、缺字段写「—」 | 绿（合同点名的「99 与 100」「类型不对」两条我核到） |
| D08 范围与无新依赖 | scope.json/checks.json（ok=true、无越界）、V03 构建通过、T011 S1/S9 | 绿 |
| D09 未弱化既有测试 | 候选 diff 逐处核对（见第五节） | 绿 |
| D10 源码规则 | 对 src/pages/tasks 的 grep 无命中；T011 S4/S7；V04 令牌契约 | 绿 |
| D11 全量绿 | attempt-003 V01/V02/V03/V04/G01/R01 全 passed | 绿 |

## 七、阻塞项（一次列全）

1. 【归执行端】desktop/web/src/pages/tasks/tasks-HeadCommits.tsx 的 landedItem（现 91–96 行）：integration.json 读失败时整项「落地」不渲染，违反合同 v3「页头的提交与落地」第三条「读取中这两项不显示；读失败写「—」，并在 title 里写明是哪一份没读到」。改成与同文件 commitItem 已有读失败分支同形的处理：读失败时返回 term='落地'、value='—'、title 写明没读到的是哪一份；「读取中」仍不显示；「landed 不是 true」仍不渲染这一项。只改这一处。

## 八、不挡的意见（不进阻塞项）

1. 战后门禁的 W4 第三条（Fresh）在 M03 变异下仍绿，要辨出 M03 得让父组件 rerender 两次再数读取次数；M03 仍被 W5/W6 抓到，白盒整体仍能抓住该变异，属门禁覆盖面的事，且白盒文件不进仓库，不提为问题。
2. branch-*.json 内容不是可读 JSON 时「提交」整项不显示，合同未写死这一情形（只写了「读失败」）；若站主要更细的文案，可由合同端下一版补一句，不在本片拦。
3. attempt-003 的 quizs 在上游连接中断下结束且没留执行报告正文，DoD 自述缺材料；本回合的 DoD 结论因此全部落在 checks/门禁/源码证据上，未采信任何自述。

## 九、我这回合做了什么、没做什么

- 做了：只读核对合同 v3、attempt-002/003 的候选与检查记录、战后门禁报告与白盒脚本/日志、一审与 JEV 报告，以及工作目录快照里 11 个被改源码与 4 个被改测试文件；逐处核兼容性改动与源码规则；对门禁端举证的候选缺陷按合同原文裁定。
- 没做：没有实跑任何测试、构建或白盒（只读工具，无 bash 权限）；没有重跑变异；没有修改任何文件（审核端只读）。

Verdict: REVISE
