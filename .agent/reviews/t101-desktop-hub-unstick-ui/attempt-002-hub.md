# 复审记录：t101-desktop-hub-unstick-ui attempt-002（七端信箱 hub）

- 合同：t101-desktop-hub-unstick-ui.v4（base faba8ed2245546e939ac297acd85667d6634e89f）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261205T193546685204Z-7e81），终审报告如下

## 终审报告

# T101-7-audit-post 报告（终审，attempt-002）

## 结论
通过。上一轮的两条阻塞项都已修好并有用例钉住；本轮四个文件的改动与合同 v4 一致，没有越界、没有弱化测试；必要检查现状全绿。

## 一、复核封板：上一轮两条阻塞项

### 阻塞项 1（clearRecheckJob 删运行时 → 清槽后新作业不轮询）：已解决
现在的实现（desktop/web/src/jobs/hubRecheckStore.ts:89-97）：取该任务号的运行时 → clearTimeout → `rt.timer = null` → `rt.slot = empty()` → `rt.inflight = null` → 通知订阅者。**没有** slots.delete，运行时留在 slots 里，subscribers 计数因此保住了。
修好后的路径逐闸可查：[再核验一次]/[重新预览] → restart（HubRecheckDialog.tsx:54-57）先 clearRecheckJob(task) 再自动重新预览 → 用户点「确认重新核验」→ startRecheckJob：rt.inflight 已置 null（不再被去重挡回，第 48 行）、rt.slot.job 为 null（不是未终态作业，第 49 行）→ commit → schedule：subscribers>0（第 33 行）、timer===null、job 非空、非终态四道闸全过 → 计时器起 → 每秒轮询到终态。对上合同 §4/§5（第 178、185 行）、§7（第 201、204 行）。
证据（判别力够，不是空心用例）：
- desktop/web/tests/hub-recheck-store.test.ts 新增「清槽后再确认仍能在原订阅者下轮询到终态」：清槽后再 startRecheckJob，断言 `expect(vi.getTimerCount()).toBe(1)`——旧实现（删运行时、订阅者归零）下 schedule 直接 return，计时器数为 0，这条会红；新实现继续轮询到 succeeded 且计时器归零。
- desktop/web/tests/hub-recheck-dialog.test.tsx 新增「再核验一次清槽后再次确认仍能轮询到终态」：点「再核验一次」→ 再确认 → 出现进度条 → 轮询到「核验通过」→ 又出现「再核验一次」。旧实现下槽里只会停在 queued（envelope 为 null），界面不会出现「核验通过」，这条会红。

### 阻塞项 2（exit 4 两枚「重新预览」）：已解决
HubRecheckDialog.tsx:119 现在只有一句 `{exit4 && <p>预览之后 attempt 或主任务变了，请重新预览</p>}`，正文里那枚 <Button> 已删；footer（同一文件第 89 行）在 exit 4 时按 `done && !exit4 ? '再核验一次' : '重新预览'` 写「重新预览」。全文件里名字是「重新预览」的 <Button> 只有一枚（另一处是那句 <p> 文案，不是按钮），对上合同 §4 第 175 行「并给一枚「重新预览」按钮」。
证据：用例从 `getAllByRole(...)[0]` 改成 `expect(screen.getAllByRole('button', { name: '重新预览' })).toHaveLength(1)` 再 `getByRole`——是加强，不是放宽。

## 二、本轮新改动逐条核对（4 个文件）
范围：attempt-002/scope.json 四个文件全 in_scope、violations 0、warnings 0；candidate.stat.txt 是 34 增 6 删，与执行报告 D14 的自述一致；没有碰门禁文件、hub-styles.css、page-hub-status.test.tsx 与 T102 的三个文件。
1. desktop/web/src/jobs/hubRecheckStore.ts（+3/-1）：只改 clearRecheckJob；startRecheckJob / useRecheckJob / schedule / query / resetRecheckStoreForTests 一字未动。复位覆盖合同第 136 行点名的三样（job 连同 t0、createError、计时器），外加 creating 归初始态与 inflight 句柄置空；别的任务号的槽一律不动（clearRecheckJob 只按 task 取槽）。不发任何请求（函数体里没有 api 调用）。
2. desktop/web/src/writes/HubRecheckDialog.tsx（+1/-4）：只删正文 exit 4 那枚按钮、保留提示句；footer 的条件与文案表达式一字未动。
3. desktop/web/tests/hub-recheck-store.test.ts（+15/-0）：新增一条用例，其余六条一字未动。
4. desktop/web/tests/hub-recheck-dialog.test.tsx（+15/-1）：exit 4 那条用例加强成「恰好一枚」并改用 getByRole，新增一条用例，其余用例一字未动。
没有为过测试而写的特判、没有硬编码、没有空的异常处理、没有悄悄扩大的范围：这两条新用例走的是真实现（真 store + 假 live client / 夹具 mock），断言的是界面行为与计时器状态。

## 三、检查记录核对（现状是绿的）
- attempt-002/checks/01：G01.log 9 passed；V01.log 199 个测试文件 2033 条用例通过（比 attempt-001 的 2031 多两条，正是本轮新增的两条用例）；V04.log 5 个文件 37 条通过（store 6 条、dialog 12 条）；R01.log 1599 passed（内核自己跑的全量，20 分钟）。
- 执行报告里的「R01（相关部分）159 passed」是执行端自选的 18 份门禁子集，报告的 limitations 里已如实写明「R01 未跑全量」；内核的全量 R01 补上了这一条，没有被拿子集冒充全量。
- 战后门禁：白盒 18 passed（evidence/whitebox-20261205T190542697580Z.log）；34 条变异 34/34 抓住（M01 退回 slots.delete、M08 exit 4 再加一枚按钮、M10 restart 不先清槽这几条正对着本轮两处返工）；门禁报告明确把上一轮那两条候选缺陷撤销。
- JEV：上轮标的「自述完成而无证据」在本轮不成立——D14 的 34 增 6 删有 candidate.stat.txt 与 scope.json 对上，D13 的条数与 V01/V04 日志一致。

## 四、忠实度与范围（继承上一轮已核过的部分）
本轮只动4 个文件，其余 11 个文件（api.ts 新段、JobCard.tsx、mock/jobs.ts、mock/hub-recheck.ts、hub-logic.ts、hub-StatusView.tsx、hub-recheck-dialog.css、t100 门禁那两行与三份未动的用例）与上一轮逐条核对过的候选一致，结论不变：与合同 v4 的 §1–§9 对得上，没有越界文件，没有碰禁止路径。
合同 v4 与 v3 的 DoD 清单逐条相同（我对比了 D01–D15 十五条原文），v4 只是把我上一轮的两条阻塞项写进了返工节，没有新增要求；本轮实现正是这两条要求的原文。

## 五、DoD → 证据 → 断言（抽查本轮相关项）
| DoD | 由谁证明 | 断言 |
| --- | --- | --- |
| D04（分槽、清槽只清本任务号、别的任务不受影响） | hub-recheck-store.test.ts 新增用例 + 既有「clearRecheckJob 只清指定槽」用例 | 清槽后 job 归 null、计时器数 1、再确认后轮询到 succeeded、别的任务号的计时器与作业不变 |
| D04（界面路径：再核验一次后能再确认并轮询到终态） | hub-recheck-dialog.test.tsx 新增用例 | 点「再核验一次」→ 再确认 → 进度条存在 → 出现「核验通过」→ 又出现「再核验一次」→ 计时器归零 |
| D05（exit 4 给一枚「重新预览」） | hub-recheck-dialog.test.tsx exit 4 用例 | getAllByRole('button', {name:'重新预览'}) 长度恰为 1，点它后出现「确认重新核验」 |
| D13 / D14 / D15 | V01、V04、scope、candidate.stat | 199 文件 2033 用例通过；4 个文件全 in_scope；无删除、跳过或弱化既有断言 |
其余 DoD（D01–D03、D06–D12、D15）本轮无改动，沿用上一轮逐条核对过的结论与证据（V04/G01/R01/源码逐字）。

## 六、不挡的意见（写进报告，不进阻塞项；请站主定要不要做）
1. 在途写回的坑仍在：clearRecheckJob 把 inflight 置空后，若真有一个建作业请求在途，它回来时 `slots.get(task) === rt` 仍成立，会把旧作业写回槽并接着轮询。界面到不了——「重新预览」/「再核验一次」只在预览被拒、终态或出错时渲染，这三种情况下建作业请求都不在途，且 busy/creating 把按钮禁用；合同也没为这条路径写行为。要根治需加一代计数器（约 5 行），请站主定。
2. 继承上一轮：作业在跑时对话框仍显示预览七行且确认键可点；建作业失败时同一份 messages 显示两遍；确认请求在途时也显示「预览中…」；视图用空串作键会留一条空串槽；exit 3 与 exit 4 的文案在对话框与 hub-logic 各写一遍。
3. 门禁自身两处既有松处仍在（S01 的 _type_decl 也认 export type 形状；last_check 的可空检查会被内层可空标记满足），门禁端已标注未改。
4. 战后门禁的 W08 是源码形态钉，行为改对了但写法不同也可能被下一轮判红；建议下一轮改成行为探针。

## 七、结论
通过。不退回任何一方；下一步按流程交站主回归与验收。

Verdict: PASS
