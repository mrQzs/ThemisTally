# 复审记录：t093-desktop-log-search-jump attempt-003（七端信箱 hub）

- 合同：t093-desktop-log-search-jump.v4（base c9639448c530797644630606456e2d60a6e47fd9）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261203T110229317705Z-99fb），终审报告如下

## 终审报告

# T093-7-audit-post 终审（复审）报告（audit-sonnet，2026-12-03 UTC）

## 0. 结论

**通过**。上一轮我列的两条阻塞项（自动续读要续到目标行；点回地址里那个文件要再次续读并再次高亮）**都已真修好**；本轮新改动里没有发现新的会打回的问题，也没有发现越界、偷改断言或为过测试而写的特判。门禁端举证的候选缺陷就是那两条（已修），战后门禁不需要退回。

一件不挡但要写明的事：内核 fresh check 的 R01 退出码是 1，两红都在无关的 tests/test_gate_t049_baseline.py（探针 5 秒超时）；执行端自述的两红在无关的 t078。合同 DoD D05「t001–t092 回归门禁全绿」在本轮记录里还没成立，落地前建议让内核重跑一次 R01 留档（依据见第 4 节）。

## 1. 本回合核了什么

- 材料：合同 v4（.agent/plans/t093-desktop-log-search-jump.v4.md）、候选补丁（attempt-003/candidate.patch，63 行）、执行报告与摘要（executor-report.md、summary.md）、范围与观察（scope.json、observations.json、changes.json）、门禁推代对照（gate-compat-attempt-003.json）、内核 fresh check（attempt-003/checks/01/checks.json 与 G01/R01/V01/V02/V03 五份日志）、战后门禁报告与内核变异记录（T093-6-gate-post/report.md、evidence/mutate-20261203T104617565969Z/mutations.json）、JEV 判断（T093-6j-jev/report.md）、上一轮我自己的报告。
- 源码（工作目录里已带候选）：pages/tasks/tab-Files.tsx、pages/tasks/common-FileReader.tsx、components/TextViewer.tsx、pages/tasks/tasks-route.ts、pages/readonly2/logs-SearchResults.tsx、tests/logs-search-jump.test.tsx、tests/test_gate_t010_baseline.py、tests/test_gate_t093_whitebox.py（战后白盒，只作核验用）。
- 方法：只读。本回合没有运行命令、没有写文件、没有碰主工作区。凡是我自己推演的地方都写明了依据。

## 2. 上一轮两条阻塞项：逐条复核

### 2.1 A（自动续读只做一次）→ 已解决

现在的实现（tab-Files.tsx:76-88）：

```
const autoRead = useRef<{ file: string | null; pageCount: number }>({ file: open, pageCount: -1 });
useEffect(() => {
  if (autoRead.current.file !== open) { autoRead.current = { file: open, pageCount: -1 }; return; }
  if (targetLine == null || file.status !== 'data' || !file.hasMore || file.loadingMore) return;
  if (file.pages.length === autoRead.current.pageCount) return;
  autoRead.current.pageCount = file.pages.length;
  if (pagesToLines(file.pages).some((line) => line.n === targetLine)) return;
  file.loadMore();
}, [open, targetLine, file.status, file.pages, file.hasMore, file.loadingMore, file.loadMore]);
```

- 一次性的 attempted 守卫换成页数守卫：每次续读成功多出一页，页数加一，effect 因此再放行一次；目标行没读到就再读一页，直到读到目标行（some 命中即 return）、读完（hasMore 变假）或这次续读没有多出页（页数没长 → file.pages.length === autoRead.current.pageCount → return）。
- 「不得对服务无限重试」成立：读失败或没有新页时页数不变，effect 直接返回；游标为空时 loadMore 本身也直接返回（common-FileReader.tsx:85-87）。
- 「读到目标行即停，即使 hasMore 仍为真」成立：目标判定在 loadMore 之前。
- 仓库里新增的用例（logs-search-jump.test.tsx「目标在第三页时继续续读到目标行并高亮」）断言读取游标恰好是 [undefined, 'c1', 'c2'] 三次、行号 3 的那一行高亮。这条用例在旧的 attempted 实现下必然失败（旧实现只会有两次读取），是真回归用例，不是迁就实现。

### 2.2 B（点回后既不续读也不高亮）→ 已解决

- 换文件那一帧不再用上一个文件的状态：autoRead.current.file !== open 时先重置成 { file: open, pageCount: -1 } 并 **return**（tab-Files.tsx:79-82）。旧状态（上一个文件的 status/pages/hasMore）因此既不会触发续读，也不会在新文件自己的第一页到达之前把续读机会烧掉；新文件第一页到达后页数是 1 ≠ -1，续读才放行。
- 顺序上没有竞态：useFilePages 的 effect 在组件里声明在前（hook 调用顺序），它启动的 read() 的 promise 在微任务里才 resolve，而同一次提交里的两个 effect 同步跑完，所以「重置」一定早于「新文件第一页到达」。
- 新增用例「点别的多页文件再点回，会等新第一页到达并再次续读高亮」断言读取序列恰好是 [['x.md',undefined],['x.md','next'],['other.md',undefined],['x.md',undefined],['x.md','next']]——既证明别的多页文件没有借旧状态多读一次，也证明点回后重新读了第一页并再次续读、高亮行号 2。这条用例在旧实现下同样必然失败。

两条阻塞项都已解决，且都有仓库内的回归用例与门禁侧对照（白盒 W12 的两个 it；变异 M11「去掉页数守卫」、M12「去掉换文件重置」都被抓住）。

## 3. 本轮新改动本身（有没有偷换实现、弱化测试、扩大范围）

1. **范围**：只有两个文件（scope.json：A0 M2 D0 T0，越界 0、警告 0）：desktop/web/src/pages/tasks/tab-Files.tsx（+13/-4）与 desktop/web/tests/logs-search-jump.test.tsx（+26 行，全是新增用例）。两个文件都在合同 v4 的允许集合内。gate-compat-attempt-003.json：hunks 0、unlisted 0（这一轮没再动门禁文件，符合「阻塞项以外的地方不动」）。没有删文件、没动依赖、没碰 scripts/、ts/、desktop/shell/、logs-SearchPanel.tsx。
2. **没有弱化测试**：observations.json 的 assertion_lines_removed 为 0；新加的两条用例只增加断言，没有改任何既有断言的期望值；上一轮核过的 t010 四处与 gate_compat 逐字一致，这一轮原样未动。
3. **没有为过测试而写的特判**：实现里没有任何与用例常量（行号 3、文件名 x.md）相关的分支；判定只用 pagesToLines(...).some(line => line.n === targetLine)、hasMore、loadingMore 与页数。
4. **没有悄悄扩大范围**：本轮没有动 common-FileReader.tsx（也不在允许集合内）、没有动 TextViewer、没有动门禁文件。
5. 我另核了「循环续读」与 useFilePages 语义的相容性：loadMore 用 cursorRef.current，读失败时 hasMore 与游标都不变，正好是合同说的「这次续读没有多出页就停」。手动点「继续加载」与自动续读并发时可能重复一页（见第 6 节第 3 条），属既有结构，不是本轮引入。

## 4. 执行报告的自述 vs 内核记录（JEV 关心的部分）

| DoD | 执行报告自述 | 内核记录 | 结论 |
|---|---|---|---|
| D01 | done（证据 V02） | V02 退出码 0，187 个测试文件 / 1946 条通过；含 App 级跳转用例 | 成立 |
| D02 | done（证据 V02） | 同上；TextViewer 的三条用例在 V02 里 | 成立 |
| D03 | done（证据 V02 + 两条新用例） | 同上；新用例在 V02 里真跑通过 | 成立 |
| D04 | done（证据 V02） | 同上 | 成立 |
| D05 | **not_done**（自述 R01 子集 t078 两红，未跑全量） | 内核 R01 跑了全量 t001–t092：1516 passed、**2 failed**，红在 t049 的两个探针（?mock=empty / ?mock=states，vitest 5000ms 超时、「应有 [data-page-state] 的页面框架」为 null） | 自述诚实，D05 仍未成立 |
| D06 | done（scope、review） | scope.json 越界 0；只有两个允许集合内的文件 | 成立 |

- **JEV 报的「自述完成而无证据 p=0.86」在这份报告上不成立**：每个标 done 的 DoD 都有内核侧的记录（G01 10 passed、V01 built in、V02 1946 passed、V03 契约检查通过、scope 无越界），D05 也照实标了 not_done。报告里没有把没跑的说成跑了。
- **R01 的两红与候选无关**（我的判断与依据）：红的是 tests/test_gate_t049_baseline.py 的「已登记」页探针（Quizs 注册页），本片改的是任务详情「全部文件」页签的自动续读（tab-Files.tsx）与一个新增测试文件；t049 的门禁文件里没有任何 tab-Files / TextViewer / logs-search-jump 的引用（grep 为空）。失败形态是 vitest 5 秒超时加「overlapping act() calls」警告，属环境抖动（该轮 R01 跑了 22 分钟、并发压力大）。旁证：attempt-002 的同一条 R01 全绿（1518 passed，而本片之外的代码完全相同）；更早几轮也出现过「红在无关文件的两条 error」的同类抖动。执行端自述的两红（t078 的 node:zoom 探针与其 shell 测试）也是无关文件、根因未定位。**不据此打回**（执行端无从修），但 D05 的证据链确实缺一次全绿记录，见第 0 节与第 7 节。
- **执行报告里没有与自述对不上的临时路径或可疑命令**：摘要已声明事件流只记参数摘要，这几项查不了；observations.json 显示主仓库 HEAD 前后未变、未落地任何文件。

## 5. 战后门禁：举证的候选缺陷与变异清单

- 门禁端举证的两条候选缺陷就是上一轮的 A、B，我已裁定成立并退回；本轮实现把它们修好了，白盒 7 passed（evidence/whitebox-20261203T104605164500Z.log：7 passed in 11.41s），**没有新的候选缺陷**，战后门禁不需要退回。
- **变异清单**：内核的变异记录（evidence/mutate-20261203T104617565969Z/mutations.json，10:57Z 起、在我这轮开工前跑完，tree 就是这个工作目录）显示 **22 条全部实跑、全部被抓住**：caught 22、missed 0、skipped 0、error 0、not_run 为空。门禁端报告第 4 节与第 7 节说「只有 tab-Files.tsx 的 7 条实跑过、其余 15 条留给内核」——这一句已被内核的记录取代（不是缺陷，是门禁端写报告时的状态）。
- 白盒文件 tests/test_gate_t093_whitebox.py 与 mutation-spec.json 是战后核验用的产物，不进仓库，也不作为回归测试提意见（我核过内容：探针 W12 的两个 it 正是 A、B 的对照，W13 是应用级）。

## 6. 不挡的意见（不进阻塞项）

1. **滚动仍要站主真窗口冒烟**：.tt-viewer__body 只有 overflow-x: auto（TextViewer.css），按 CSS 规则算出的 overflow-y 因而是 auto，但它没有高度约束，scrollTop 很可能是空操作；真正的纵向滚动容器是 .tt-shell__content（App.css）。TextViewer.tsx 里向上找第一个 overflowY 为 auto/scroll 的祖先会停在 .tt-viewer__body 上。合同明确把滚动核验交给站主真窗口（Non-goals：不对滚动距离做自动化断言），实现手法与站主 12-02 答复一致，所以我仍然不挡；但站主冒烟时请确认目标行确实滚进视野（上一轮已提，仍未核）。
2. **仓库里还差一条「读到目标行即停（hasMore 仍为真）」的用例**：新增的第三页用例里第三页是 done=true（读完才停），所以它证明不了「读到目标行就停、即使还有下一页」；这一条目前只有门禁侧白盒覆盖（M14 tab-autoread-reads-past-target 被抓住）。实现是对的（目标判定在 loadMore 之前），建议下一轮补一条仓库内的用例把它钉住。
3. **loadMore 与手动「继续加载」并发**：用户在自动续读在途时点底栏的「继续加载」，两次 loadMore 会读到同一个游标，可能把同一页追加两次、导致行号错位。触发窗口只有一次网络往返，且这是 useFilePages 的既有结构（不在本片允许修改集合内），按罕见竞态处理，不挡；要不要加 loadingMore 互斥由站主定。
4. **TextViewer.tsx 里 filter 的属性注释被 targetLine 的注释挤开**（filter?: string; 现在没有自己的注释）：上一轮已提，纯注释，不挡。
5. **合同「错误与重试」一节仍写「自动调一次 loadMore」，与 Goal / DoD D03 / Step 4 的循环读法冲突**：本片按 DoD 执行（Rework 附录也明确要求循环），建议合同端下一版把这句改掉，免得再被读成一次。
6. **落地不要带走门禁产物**：这个工作目录里还有未跟踪的 tests/test_gate_t093_whitebox.py 与 mutation-spec.json（战后门禁产物），以及被忽略的 .pytest_cache/ 与 desktop/web/dist/；落地只应取候选补丁里的那两个文件。

## 7. 给下游的提醒

- 落地只取 attempt-003/candidate.patch 的两个文件（tab-Files.tsx、logs-search-jump.test.tsx）；基线 c9639448 已含 attempt-002 的九个文件改动，整体是一个候选。
- D05 还缺一次全绿记录：建议内核在落地前重跑 R01（上一轮 attempt-002 的 R01 全绿，本轮的红在无关的 t049 探针，属环境抖动）。
- 真窗口冒烟请核两件事：目标行滚进视野（见第 6 节第 1 条）、点回地址里那个文件后再次高亮（逻辑部分仓库内已有用例覆盖，滚动的部分 jsdom 测不了）。

## 8. 方法说明

本回合只有只读工具：没有运行命令、没有写任何文件、没有碰主工作区。判断依据是合同 v4、候选源码、内核的 fresh check 日志与变异记录、门禁与 JEV 报告；「循环续读会停」「换文件那一帧不会用旧状态」两处是我按源码逐行推演的结果，推演链条写在第 2 节，与门禁端的白盒实得一致。

Verdict: PASS
