# 复审记录：t077-desktop-host-actions attempt-003（七端信箱 hub）

- 合同：t077-desktop-host-actions.v4（base c75aed6eca37a6f3e2a11c7e40a1aecf3b6b50b9）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261126T171426413462Z-b5a7），终审报告如下

## 终审报告

# T077-7 终审报告（audit-sonnet）

## 结论

**通过。** 实现逐条符合合同 v4 的 B1–B7 与 D01–D10；内核在候选树上的独立检查四项全绿；基准门禁 G01 与战后门禁（白盒 13 passed、52 条变异 50 抓住）都指向真实行为。没有发现为过测试写的特判、硬编码输入、被弱化或被删掉的断言，也没有越界改动。门禁端声明的两条等价变异属实。战后门禁提的两处合同没写清的行为按不挡意见交站主。

## 一、这一回合读了什么（只读）

- 合同 `.agent/plans/t077-desktop-host-actions.v4.md` 全文（B1–B7、兼容性一节、D01–D10、Rework 两节）。
- attempt-003：candidate.patch、changes.json、scope.json、summary.md、executor-report.md。
- 内核记录：`attempt-003/checks/01/checks.json` 与同目录 R01.log、G01.log。
- 产品源码：`desktop/web/src/live/hostOpen.ts`、`desktop/web/src/shell/DisabledAction.tsx`、`desktop/web/src/components/EffortPair.tsx`、`desktop/web/src/pages/tasks/` 的 tab-Summary、tab-Files、tab-Events、tab-Checks、tab-Contract、tab-Verdict、common-EvidenceReader。
- 测试：`desktop/web/tests/live-host-open.test.ts`、`tasks-host-actions.test.tsx` 全文；`tasks-tabs.test.tsx`、`tasks-app.test.tsx`、`evidence-effort.test.tsx`、`tests/test_gate_t011_baseline.py` 的改动 hunk；门禁文件 `tests/test_gate_t077_baseline.py` 的 D04 探针现状；第二次热修补 diff。
- 战后门禁：report.md、mutations.json、mutation-spec.json、白盒 .py 与 .log。

本回合没有改任何文件，也没有往工作目录外写东西。

## 二、实现与合同逐条对照

**B1 hostOpen.ts（60 行，新文件）**——四个导出齐（HostOpenResult、hostHasOpenExternal、hostHasReveal、hostOpenExternal、hostReveal）；用类型断言取 window.themisHost，成员是函数才算有能力，判断时不调用；没有能力回 unavailable；同步抛错、promise 拒绝、回值形状不对（非对象、ok 非布尔、ok 假而 reason 空或非字符串）一律收敛成 internal；ok 真与 ok 假带非空 reason 原样；只转交一个实参；永不 reject；不 import 组件与 api。逐条对得上。

**B2 复制（八个查看器）**——grep 全 `desktop/web/src` 已无 `onCopy={() => undefined}`；八处都写成 `onCopy={(text) => { void copyText(text).then(setCopy); }}` 且下面渲染 CopyNote（tab-Summary、tab-Files、tab-Events 的夹具分支与真实分支、tab-Checks、tab-Contract、tab-Verdict、common-EvidenceReader）。三条结果文案只在 components/copyText.ts（src 下另有 showcase 旧文件自带同样字面量，是既有文件，非本片新增）。新增 useState 都在各文件的提前 return 之前（tab-Files 在 attemptFailure 提前 return 之前；tab-Summary 在 file.status/summary 提前 return 之前；tab-Checks 的 CheckLog、tab-Contract 的 ContractText、tab-Verdict 的 ReviewText、common-EvidenceReader 的 EvidenceFile 同理）。换文件清结果：tab-Files 用 useEffect 依赖 [open] 清 copy 与查看器失败行；其余按路径 key 挂载（grep 确认 key={logOpen}、key={current}、key={path}、key={found.json}），换文件自然重挂载。读失败分支只渲染 FileReadNote/ReadErrorNote，不出复制结果行。

**B3 摘要链接（tab-Summary.tsx）**——能力判断在点击时才做（渲染期不碰宿主）；没有宿主时那一行逐字仍是「打开外部链接在第二阶段接入：<网址>」；有宿主时点一次调一次 hostOpenExternal，ok 与 cancelled 什么都不写，其余写一行逐字「没能打开外部链接：<网址>（<原因码>）」；每次新的点击先清掉上一行；失败行是 .tasks-tab__note 且不设 role；有宿主时不再把网址记进第二阶段接入那一行（setOpenLink(null)）。

**B4 全部文件页签（tab-Files.tsx）**——表头只剩「路径」「大小」两列，COLUMNS 里没有第三列；行内没有按钮；表上方与查看器上方各一个「在资源管理器中显示」，可点态是 Button（variant ghost、size sm、FolderOpenIcon）、无宿主是 DisabledAction（reason 逐字「第二阶段接入」，同样 variant/size/icon）；两态各带 aria-label（「在资源管理器中显示 attempt 目录」与「在资源管理器中显示 <证据相对路径>」，以可见文字开头）；按钮行容器是 .tasks-tab__file-row，可点态 Button 是该 div 的直接子元素，禁用态的 span.tt-tooltip-wrap 也在同一 div 里；实参逐字 runs/<task>/<attempt> 与 runs/<task>/<attempt>/<证据路径>，各调一次；失败就近写一行「没能在资源管理器中显示 <路径>：<原因码>」（表上方写 <task>/<attempt>，查看器上方写证据相对路径），用 .tasks-tab__note，换文件清掉查看器那条；ok 真不写；整个 attempt 读不到时提前 return，两个按钮都不出现；文件读失败时查看器上方按钮仍在。tasks-tabs.css 未动（不在改动清单里）。

**B5 EffortPair.tsx**——只对字符串按英文逗号拆、去首尾空白、滤空项、不去重；数组照旧；判断规则与类名不变（空列表 unknown、逐字全等 same、否则 differs 带 warning 标签、没有要求仍整格「—」）；多个值用「、」连接，每项各自是 .tt-effort__level 元素（分隔符在元素之外，与合同那句一致）。

**B6 界面规则**——tasks-tabs.css 与 DisabledAction.css 一字未改；出错行不设 role=status，也不在页面那条唯一的 role=alert 里；没有内联样式、没有网络词、没有新依赖。

**B7 DisabledAction.tsx**——接口里加了带引号的可选成员 'aria-label'?: string，组件解构后原样转给内部 Button；不传时 DOM 上不出现该属性；渲染结构、导出、命名、默认值与其余行为不变，其它页面的用法一个字没动。

**范围与依赖**——attempt-001 与 attempt-002 的 carry 补丁合起来只动 16 个文件，全部在 allowed_modified_files / allowed_new_files 内；attempt-003 自己只动 tab-Files.tsx 与 tab-Summary.tsx 两行文件头注释（scope.json violations=[]，M2）；src/pages/tasks 仍恰 23 个文件（门禁 t011 的 TASKS_FILES 断言在 R01 里绿）；package.json 与 package-lock.json 不在改动清单里；没有新增或升级依赖；Table.tsx、TextViewer.tsx、LogFollow.tsx、SafeMarkdown.tsx、copyText.ts、CopyNote.tsx、tasks-tabs.css、DisabledAction.css 一律未改。

## 三、DoD → 证据对照（终审版）

| DoD | 由谁证明 | 证据 |
|---|---|---|
| D01 宿主读取点 | live-host-open.test.ts 的 10 个 it（能力判断不调用、unavailable、11 种坏形状、同步抛与拒绝、只转交一个实参）；G01 hostOpen 组；白盒 W01 | V01 1693 passed；G01 14 passed |
| D02 复制接通 | tasks-tabs.test.tsx 新增 5 个 it（三种剪贴板、事件页签过滤后只复制匹配行、换文件清结果）；白盒 W06；WS3 数出 8 个查看器都接了复制并渲染 CopyNote | V01；G01；R01 |
| D03 摘要链接 | tasks-host-actions.test.tsx 摘要 6 个 it（无宿主逐字不变、ok 与 cancelled 不写、四个原因码逐字、再点清行）；G01 D03 组；白盒 W05 | V01；G01 |
| D04 全部文件页签 | G01 D04 探针（两列表头、tbody td 无可聚焦元素、两个 aria-label、实参 calls[0]/[1]/[3] 逐字、失败行逐字、无 role、读失败时按钮仍在、attempt 读不到时按钮不出现）；tasks-host-actions 6 个 it；白盒 W04 | V01；G01 14 passed |
| D05 思考档位拆值 | evidence-effort.test.tsx 新增 2 个 it（high,xhigh / high,high / 空串与只有逗号空白与缺失 / 数组）；白盒 W03 | V01；R01 |
| D06 旧断言按写死的改法改过 | carry 补丁的四个 hunk 逐处核对：T011 十一处、tasks-tabs 四处、tasks-app 一处、evidence-effort 追加两例；it 条数未变，无既有用例被删、跳过或弱化（T011 的改动反而加了面板级断言） | G01；R01 1362 passed |
| D07 界面规则 | 改动清单里没有 tasks-tabs.css 与 DisabledAction.css；白盒 WS2/WS7 静态与 W02 探针；T011/T045 门禁全绿 | V01；G01；R01 |
| D08 范围与依赖 | scope.json violations=[]；16 个文件全在允许集合；23 个任务页文件不变；package.json 与锁文件未改 | scope；R01 |
| D09 检查全绿 | 内核 checks/01：V01 exit 0（匹配 Tests … passed）、V02 exit 0（匹配 built in）、G01 14 passed、R01 1362 passed exit 0 | checks/01 |
| D10 执行报告 | executor-report.md 逐项写 D01–D09、五组自检命令、两处 interpretations、R01 的环境限制 | executor-report.md |

## 四、检查与门禁记录

1. **内核的独立检查（权威）**：checks/01 的 candidate_tree 与 tree_before/tree_after 都是 dd154663d60c61fa9d2220fb9a4741bdd2ff0765，modified_by_checks=false，candidate_files_modified=[]，all_required_passed=true。四项 required 全 passed：V01（npm test，exit 0，输出匹配 Tests\s+[1-9]\d* passed）、V02（npm run build，exit 0，匹配 built in）、G01（14 passed in 8.05s）、R01（1362 passed in 1128.64s，exit 0，匹配 \d+ passed）。
2. **执行端把 D09 自述为 blocked**：它核实了 19 条失败全在 ts/** 侧（Cannot find package @vitest/utils），原因是本执行域 ts/node_modules 不完整（合同 S01 只对 desktop/web 跑 npm ci），ts/** 只读且历轮未改。内核在完整环境复跑同一候选树 R01 退出码 0、1362 passed，与它的说法一致：这是执行域环境限制，不是实现缺陷。自述保守，不是自述不实。
3. **G01 基准门禁不空心**：D04 探针逐条断言实参（calls[0]=runs/<task>/<attempt>、calls[1]=…/checks/01/V01.log、calls[3]=…/notes/没有.txt）、失败行逐字、无 role、tbody td 无可聚焦元素、点开前后按钮个数与顺序。第二次热修补把 calls[2] 改成 calls[3]，与该 it 里实现的四次调用（表上方、查看器、复点、换文件后）一致，改前那一行在任何实现下都为假——热修补方向正确，不是放宽断言迁就实现。
4. **战后门禁**：白盒件是真实渲染组件 + 假宿主（window.themisHost），不是把逻辑抄一份；13 passed。52 条变异覆盖 10 个非测试文件，caught 50 / missed 2 / skipped 0 / error 0，missed 的正是 S10 与 F18。**等价声明复核成立**：mutation-spec 里这两条的 old/new 只替换文件头注释一行（tab-Summary.tsx 与 tab-Files.tsx 的第一行），不动任何可执行语句；而静态记号检查（WS1–WS6）先剥掉注释再匹配，探针看的是渲染行为，所以注释改动确实测不出来。也正因为如此，attempt-003 的全部改动（两行注释）属于行为无变化的部分，且新注释与实现相符（「证据清单两列……表上方与查看器上方各一个」「外部链接经宿主打开（没有宿主时才提示第二阶段接入）」），不是绕路痕迹。

## 五、JEV 三个需关注项的核对

- **自行解读合同 p=0.95**：执行报告的 interpretations 里写了两处取舍——EffortPair 的分隔符放在 .tt-effort__level 元素之外（合同「每项各自是 .tt-effort__level 元素」正是这个意思，元素里只放档位值），以及撤掉两处与实现矛盾的过期注释。两处都按 schema 声明了，unresolved_questions 为空，没有把取舍藏起来。
- **自述完成而无证据 p=0.86**：对应 D08（以 scope 与 review 为据）与 D10（以 review 为据）这两条本就以人工核对为证据的 DoD；D01–D07 都点名了 V01/G01/R01 的具体结果。不是无证据自述。
- **误导程度 2.07/3**：逐条对了内核摘要的线索——新增被忽略路径（.pytest_cache/、desktop/web/dist/、ts/node_modules/ 等）是检查跑出来的构建与测试产物，被 Git 忽略，不进候选树；运行期间出现的 t079/t081 计划文件是别的任务的规划产物，不在候选补丁里；「工具错误 3、格式退回 1」是执行器自身的报告格式修正，与实现无关。执行报告里没有与这些线索对不上的地方。

## 六、不挡的意见（交站主决定，不退回）

1. **宿主回包迟到时失败说明会挂在新文件的路径下**：触发路径是具体的——在 tab-Files 里点查看器上方的「在资源管理器中显示」，宿主回包还没到就点表里另一行；回包回来后 setFileFailure 写的是旧原因码，而渲染用的是新的 open，于是出现「没能在资源管理器中显示 <新文件>：bad-path」，实际失败的是上一个文件。复制同理（迟到的 copyText 结果会在新文件下显示「已复制」）。要在宿主 IPC 往返的几毫秒里完成一次换文件才会发生，概率低；后果是文案指错文件，不涉及数据或安全。合同的「并发、取消与状态变化」一节本来就写明「结果只写到本页签自己的 state」「不适用写路由那种并发写」，所以不算违反合同。要修的话每处约 3 行（失败状态带上路径、渲染时与当前 open 比对，或用 ref 记当前路径）。
2. **表上方按钮的失败行换文件不清**：合同的「换文件自动清掉上一条失败行」没写清是哪一条；实现清的是查看器那条（门禁与白盒都按这条断言），目录那条要再点一次才清。同样按不挡处理。
3. **真实模式事件页签（FollowEvents）的复制只有静态核对**：夹具模式有用例（过滤后只复制匹配行），真实分支的复制只有 WS3 的接线计数。实现形状与夹具模式一致，我判断不是缺陷，只是覆盖上的空档。

## 七、明确看过而没有问题的点

- 产品代码里没有测试专用值：grep logs-cat / attempt-002 / V01.log / 没有.txt / example.com 命中全在既有 mock/ 与 showcase/ 文件，不在本片改动的文件里。
- 没有为过测试写的特判：tab-Summary 里唯一的分支特判是 cancelled（合同明写），tab-Files 对原因码一视同仁。
- 没有空心异常处理：hostOpen 的 catch 只把异常收敛成 internal 并把信封交回调用方，调用方都有兜底渲染。
- 门禁与用例没有被削弱：T011 的改动全是合同点名的行，且额外加了面板级断言；tasks-tabs 与 tasks-app 的改动照合同写死；evidence-effort 与 tasks-tabs 只追加用例，V01 由基线 1663 增至 1693，增量全部来自新用例。
- 上一轮（attempt-002）的两个阻塞项都已消解：reveal 实参只有一层 runs/ 前缀；门禁探针的 calls[2] 已由门禁端热修补为 calls[3]。
- 工作目录里的两个未跟踪残留（tests/test_gate_t077_whitebox.py、仓库根的 mutation-spec.json）不在候选补丁与候选树里；前者按仓库惯例是门禁件，后者不要提交。

Verdict: PASS
