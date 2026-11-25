# 复审记录：t075-desktop-attempt-evidence attempt-004（七端信箱 hub）

- 合同：t075-desktop-attempt-evidence.v4（base c3425834061362407eb1b5ebcede5d3ade1388d3）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261125T204813804836Z-b65d），终审报告如下

## 终审报告

# T075-7-audit-post 终审报告（审 attempt-004）

## 结论

结论: 通过
退回: 无
阻塞项: 无

受审对象：attempt-004 的候选（树 12c9e951ee8fb67b8aea75dca0eb74f6ebb5ee6a，基线 c3425834）＝ 上一轮返工基线 ＋ 一个文件的 6 增 1 删。

## 一、上一轮阻塞项的复核（逐条）

上一轮只列了一条，归执行端：

【归执行端】tasks-HeadCommits.tsx 的 landedItem 在 integration.json 读失败时整项「落地」不渲染，违反合同「页头的提交与落地」第三条「读取中这两项不显示；读失败写「—」，并在 title 里写明是哪一份没读到」；修法是与同文件 commitItem 同形地返回 { term:'落地', value:'—', title:写明没读到哪一份 }，读取中与 landed 非 true 仍不渲染。

复核结论：已解决。

1. attempt-004/candidate.patch（953 字节，patch_roundtrip_verified=true，roundtrip_tree=12c9e95）只含一个 hunk（@@ -93,7 +93,12 @@），把 `if (root == null) return null;` 换成：

   if (root == null) {
     const file = files[integration];
     // 读失败写「—」并说明是哪一份；还在读的不显示。
     if (file != null && file.status === 'error') return { term: '落地', value: DASH, title: `没能读到 ${integration}` };
     return null;
   }

2. 工作目录快照里的 desktop/web/src/pages/tasks/tasks-HeadCommits.tsx（107 行）与补丁结果逐字一致：landedItem 在 90–108 行，新错误分支在 96–101 行（status==='error' 时返回 term '落地'、value DASH＝U+2014、title 写明没读到哪一份），读取中（files 里还没有这一项）与解析不出对象（status='data'、value=null）仍 return null；`if (!record.landed) return null;`（103 行）原样保留，landed 不是 true 仍不渲染这一项。

3. 与同文件 commitItem（78–82 行）的读失败分支同形：同样的 DASH、同样的「没能读到 <路径>」措辞、同样的 status==='error' 判据。上一轮指出的「同一段代码内自相矛盾」没有了。

4. 合同 v4「页头的提交与落地」四条逐条对照：①有 branch-*.json 取 created_at 最大的一份 →「提交」（未动）；②有 integration.json 且 landed 为 true →「落地」（未动）；③「读取中这两项不显示；读失败写「—」，并在 title 里写明是哪一份没读到」——提交与落地两支现在都有读失败分支；④「清单里既没有 branch-*.json 也没有 integration.json：这两项整个不渲染，readFile 一次都不为它调用」——integration==null 时 paths 不含它、landedItem 先 return null（未动）。

5. 为什么这一支判定为「读失败」而不是「读取中」：useJsonFiles 的 status 只有三个取值（common-EvidenceReader.tsx:19 `JsonFileStatus = 'loading' | 'error' | 'data'`）；读失败（env.ok 为假或 data 为空）写 status='error'（71–76 行），读到但解析不出对象写 status='data'、value=null（78–82 行）；useJsonFiles 只在所有路径都 settle 之后一次性 setState（62–64 行），所以读取中 files 里根本没有这一项。新代码只在 status==='error' 时出「—」，读取中与解析失败都不出，与合同第 148 行一致。

## 二、本轮新改动没有别的内容

- changes.json / scope.json：只 1 个文件（M，desktop/web/src/pages/tasks/tasks-HeadCommits.tsx），scope=in_scope，violations=[]、warnings=[]、ok=true；该文件在合同 v4 的 allowed_modified_files 里。
- 候选补丁里一个测试文件都没有：没有弱化、删除或跳过任何既有断言；没有新增依赖，没有动 package.json 与锁文件。
- 新增源码只有一行注释和一个模板字符串：无网络词、注入词、role=status、内联 style、十六进制颜色（对 src/pages/tasks 的既有核查结论仍然成立，本轮只多了这两行）。
- 上一轮审过的 attempt-002 候选（19 个文件＝11 个源码＋8 个测试）本轮未再改动，源码逐条结论沿用上一轮报告。

## 三、内核的检查记录（固定候选树上的独立复跑）

checks/01/checks.json：mode=fresh，candidate_tree=12c9e95，tree_before==tree_after==12c9e95，modified_by_checks=false，unexpected_files_by_checks=[]，covers_all_required=true，all_required_passed=true，六条必需检查全 passed：

- V01（npm test -- tests/tasks-evidence.test.ts tests/tasks-evidence-tabs.test.tsx）exit 0，日志 43 passed（19＋24），output_must_match 匹配、must_not_match 未命中。
- V02（npm test）exit 0，153 个测试文件 / 1575 条全过。
- V03（npm run build）exit 0，tsc --noEmit ＋ vite build，日志 built in 1.52s。
- V04（npm run check:contract）exit 0，「契约检查：通过，无违规。」
- G01（python -m pytest tests/test_gate_t075_baseline.py -q）exit 0，13 passed in 5.45s。
- R01（t001–t072 全量门禁，-q）exit 0，1314 passed in 1124.70s。

执行端自述的数字与内核记录逐条对得上（V01 43 passed、V02 153/1575、V04 契约检查通过、G01 13 passed）；自述里「R01 未跑全量（实测 1214s）」是它自己那轮的情况，内核后来在固定候选上把 R01 全量跑通了（1314 passed），自述没有因此失实。

## 四、战后门禁的记录与逐条复核

- 白盒 tests/test_gate_t075_whitebox.py 在新候选上 15 passed（证据 whitebox-20261125T203829192225Z.log：15 passed in 5.95s）。上一轮红的 test_w17（页头「落地」读失败）转绿；新增 W8 两条（读取中两项都不显示、landed 不是 true 不画「落地」）。白盒里 W7 的断言是「读失败时仍有「落地」一项」、值为「—」、title 含该路径，正对着合同第 148 行。
- 20 条变异全部实跑（mutate-20261125T203836312118Z/mutations.json）：S（-k test_w0，只跑 6 条静态断言）抓住 10、预期内漏掉 10、意外漏掉 0；F（全量）抓住 20/20、漏掉 0；skipped 0、error 0；files_left_modified=[]（跑完工作树干净）。没有 xfail/skip/only 的自陈。
- 门禁端标「S 预期内漏掉」的十条，我逐条核了那两条命令真的测不到：S 只选 test_w01–test_w06，这六条都是读候选源码的静态断言（接线、样式类名、CSS 规则、hook 依赖、按钮与挑文件正则）。M04（JSON 最多读 3 页）、M05（卸载后不标失效）、M06（清单外日志也去读）、M09（有备注的门禁不给按钮）、M10（落地为真时不显示）、M13（超时判定取反）、M17（读失败退回旧行为）、M18（title 不写是哪一份）、M19（不写「—」）、M20（不判 landed）都是运行时行为变异，静态断言原理上测不出，F（真实挂载）全部抓住；声明成立。
- 改动文件的覆盖：执行端改过的 11 个非测试源码文件每个至少一条变异——AttemptDetailView(M01,M02)、common-EvidenceReader(M03–M05)、tab-Checks(M06)、tab-Contract(M07)、tab-Scope(M08)、tab-Verdict(M09)、tasks-HeadCommits(M10,M17–M20)、tasks-detail.css(M11)、tasks-evidence.ts(M12,M13)、tasks-route(M14)、tasks-tabs.css(M15,M16)。与 attempt-002 候选的源码文件清单逐个对上，没有「没法变异」的文件。
- 门禁端举证的候选缺陷：0 条，这一轮没有需要我裁定的候选缺陷。
- 门禁端自陈的两处合同读法，我按合同原文裁定（都不是阻塞项）：
  1. 「提交」与「落地」一起等两份读完才画：合同第 148 行「读取中这两项不显示」按字面读就是「读取中不显示」；实现是两份都 settle 才一次性 setState，所以读取中两项都不出现，等于满足该句；最终状态正确，只是「提交」晚出现。与合同不冲突，不设阻塞项。
  2. integration.json 读到但解析不出对象时「落地」整项不显示：合同只写「读失败写「—」」，解析失败不是读失败；同文件「提交」一支同样处理，前后一致。合同没写死这一支，不设阻塞项。

## 五、DoD 自述与内核摘要的对账

这一轮的执行报告是完整 JSON（executor-report.md），D01–D11 逐项给了证据；与内核摘要没有对不上的地方：

- 内核摘要「变更 A0 M1 D0 T0、越界 0、警告 0」——与 scope.json/changes.json 一致。
- 内核摘要「新增被 Git 忽略的路径 .pytest_cache/…、desktop/web/dist/」——构建与 pytest 的产物，都被忽略，不进候选。
- 内核摘要「Quizs 的事件流只记工具参数的摘要（command_evidence 是 digest_only），可疑命令、临时路径、工作副本外路径与掩盖退出码查不了」——执行端自述做过一次取证实验（在工作目录内备份、同一条 python -c 里把 landedItem 临时改回旧行为再删备份，跑完还原）。命令本身内核查不了，但结果侧有三处独立证据对得上：战后门禁开工时 git diff 与 attempt-004 的 candidate.patch 逐字节相同（6 增 1 删）、内核检查用的候选树 12c9e95 与 candidate.json 一致、检查跑在另一个 fresh 工作区且 tree_before==tree_after、unexpected_files_by_checks=[]。没有发现自述与记录矛盾之处，据此不写「自述不实」。
- 执行端诚实写在 limitations 与 unresolved_questions 里的遗留：「落地」读失败这一支没有包内回归断言——我核过属实：包内 desktop/web/tests/tasks-evidence-tabs.test.tsx 只有「读失败：「提交」写「—」，title 里写明是哪一份没读到」一条；tests/test_gate_t075_baseline.py 的 D06 探针只覆盖多份 branch、landed 为 true、landed 不是 true、以及「没有文件时不渲染也不读文件」。这一支的回归证据只在白盒 W7（白盒不进仓库）。

## 六、遗留与不挡的意见（不进阻塞项）

1. 「落地」读失败这一支在仓库里没有回归断言：执行端本轮受返工「只改这一处」的约束没补（符合返工要求），门禁端也没动基准测试与包内测试（符合任务书）。合同「兼容性」一节点名的旧断言里没有这一条，D06 的证据清单是 V01/V02/G01，合同不要求新增断言。要不要补一条包内断言是站主的预算取舍；我写进下游须知，验收端冒烟时按行为核对。
2. 页头两项一起出现（等 branch 与 integration 都读完才画）：与合同「读取中这两项不显示」不冲突，最终状态正确；站主真窗口冒烟时留意观感。
3. 解析不出对象的 integration.json / branch-*.json：整项不显示，合同没写这一支。
4. 工作目录里留着未跟踪的 tests/test_gate_t075_whitebox.py（门禁端产物；合同把 tests/test_gate_t075_*.py 列在 forbidden_paths）。它不在候选补丁里，但验收端合并前请确认它不进仓库。
5. 执行端自述文件行尾一度被写成 LF、已恢复 CRLF：工作目录的只读快照把行尾统一了，我核不了行尾；门禁端记录了文件 sha256 与「CRLF 107 行不变」，补丁往返校验也通过，按门禁的证据采信，不作发现。

## 七、我这回合做了什么、没做什么

- 做了：读合同 v4；读 attempt-004 的 candidate.patch、changes.json、scope.json、candidate.json、summary.md、executor-report.md、events-summary.json 与 checks/01 的 checks.json 及 V01–V04/G01/R01 日志；读候选源码 tasks-HeadCommits.tsx 与 common-EvidenceReader.tsx；读战后门禁报告、白盒脚本与 mutations.json；核上一轮阻塞项是否解决；逐条复核十条「S 预期内漏掉」的声明与 11 个源码文件的变异覆盖；对账执行报告自述与内核摘要；核包内测试与 G01 探针的实际覆盖面。
- 没做：没有实跑任何测试、构建、白盒或变异（本回合工具只有只读）；没有改任何文件（审核端只读）。

Verdict: PASS
