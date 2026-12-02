# 复审记录：t092-desktop-log-search-progress attempt-001（七端信箱 hub）

- 合同：t092-desktop-log-search-progress.v1（base 4df92bbeed84b6332197b6437ec4680728747691）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261202T215647915306Z-4198），终审报告如下

## 终审报告

# T092-7 终审报告（audit-sonnet，片 A 进度卡与 [取消]）

## 结论

通过。候选 attempt-001（候选树 a61f9eb56b369f3242514fd8bac4803702146308）忠实实现了合同 `.agent/plans/t092-desktop-log-search-progress.v1.md`；内核在固定候选上跑的 5 条必要检查全绿；战后门禁 44 条变异全被抓住，无等价、无免测文件、`candidate_defects` 为空。没有发现越界、弱化测试或为过测试而写的特判。执行报告唯一的保留项（D09 标 blocked）已由内核的全量 R01 覆盖，不构成退回。

## 一、材料

- 合同：`.agent/plans/t092-desktop-log-search-progress.v1.md`
- 候选补丁 / 执行概述 / 执行报告：`.agent/runs/t092-desktop-log-search-progress/attempt-001/{candidate.patch,summary.md,executor-report.md}`
- 内核检查记录：同目录 `checks/01/{checks.json,V01.log,V02.log,V03.log,G01.log,R01.log}`、`scope.json`、`events-summary.json`、`candidate.stat.txt`
- 战后门禁：`.agent/mailbox/tasks/T092-6-gate-post/report.md` 与 `evidence/mutate-*/mutations.json`
- JEV：`.agent/mailbox/tasks/T092-6j-jev/report.md`
- 我另外读了仓库现状：common-readers.ts、logs-SearchPanel.tsx、logs-SearchResults.tsx、logs-styles.css、styles/tokens.css、live-readers.test.ts、readonly2-logs.test.tsx、logs-search-progress.test.tsx、tests/test_gate_t092_baseline.py。

## 二、逐文件核对（源码优先）

### common-readers.ts
- 只多一行 `import type { SearchJob } from './logs-SearchPanel';`（类型导入，编译后擦除）。模块仍恰好两个 export（第 14 行转出、第 122 行 searchLogs），文件里没有 setInterval —— t059 S01 仍成立。
- 签名加可选第 4 参 `onJob?: (job: SearchJob) => void`；真实分支 201 之后取到 id 之后 `onJob?.({ cancel })` 恰好一次；cancel 是闭包：路径 `'/api/v1/jobs/' + encodeURIComponent(String(id)) + '/cancel'`、正文 `{}`、时限 30；`.then((reply) => reply.status === 200)` → 200 兑现 true、其余兑现 false；postRaw 拒绝时原样 reject（没有 catch 改写成 false）。
- 夹具分支、七个 helper、pollJob、四句固定文案、轮询节奏一字未动。

### logs-SearchPanel.tsx
- 导出 `SearchJob`；`SearchLogsReader` 加可选第 4 参；`import { liveClient } from '../../live/mode'`（运行时引入，与 secrets-entry.ts 同口径）。
- 面板只在 `liveClient() !== null` 时传第 4 参，夹具/离线仍三参 → t010 :2011/:2017 与包内同名断言不用改。
- 进度卡在 form 与 SearchResults 之间，三个类名齐全，文案逐字「检索中…」与「已用 {N} 秒」（半角空格）；`setInterval` + `Date.now()` + `Math.floor`，每 1000 毫秒；成功、失败、取消成功、卸载四条路径都 `stopTimer()`。
- [取消]：拿到句柄且仍 pending 才渲染，variant=secondary / size=sm，loading 文案「正在取消…」（aria-busy、disabled 由 components/Button 自带）。兑现 true → reqRef+1 作废本次请求、清计时器、清句柄、pending 复位、结果区切 cancelled；兑现 false（409）与 reject → 退出 loading、保留句柄、继续等结果，不写错误块、不显示「已取消」。
- `onJob` 与取消回调都带 reqRef/mountedRef 守卫，迟到的旧句柄不生效。
- 无 role=status、scrollIntoView、matchMedia 等禁字，无内联 style，aria-keyshortcuts 仍只有检索框那一个。

### logs-SearchResults.tsx
- `SearchState` 加 `{ kind: 'cancelled' }`；渲染「结果」头 + 一行「已取消」，没有 pre、没有按钮、不显示 NOTE、不显示命中分组；其余三态一字未动。

### logs-styles.css
- 只用已声明令牌（我在 styles/tokens.css 逐个查过）：--tt-space-3/4、--tt-surface-1、--tt-border、--tt-radius-lg、--tt-text-1/2 是颜色；--tt-text-sm（400 13px/20px）与 --tt-mono-sm（400 12px/18px）是字体简写，用在 `font:` 上是对的。没有井号十六进制、没有颜色函数、没有硬编码颜色，flex 布局没有裸 1fr，已有规则一字未动。

### 三个测试文件
- live-readers.test.ts：只改了共享假客户端的 postRaw（按路径后缀 /cancel 分流 scenario.cancel）与 Scenario 接口加一个可选键；既有 describe 与既有断言一字未改。新增 3 条用例断言 onJob 恰好一次、句柄 keys 恰为 ['cancel']、请求形状逐字 `{path:'/api/v1/jobs/j1/cancel', body:{}, timeout:30}`、200→true、409→false、reject 原样抛、不传回调时 postRaw 恰好一次、非 201 与夹具分支不回调。
- readonly2-logs.test.tsx：只追加一个 describe（beforeEach 注入假客户端、afterEach 复位 undefined），覆盖四参调用、进度卡逐字文案、取消三种结局；既有断言一字未改。
- logs-search-progress.test.tsx（新文件）：假计时器 + StrictMode，覆盖秒数逐秒递增、结束/失败/卸载清计时器（getTimerCount()=0）、卸载后迟到回应不抛错、StrictMode 下句柄与取消照旧。
- 三个文件都没有 skip / only / todo；新增用例 12 条（V01 由 39 变 51）。

## 三、范围与「有没有弱化测试」

- scope.json：A1 M6 D0 T0，violations 空、warnings 空；candidate.stat.txt：7 files changed, 372 insertions, 8 deletions。
- 补丁里被删掉的行共 8 行，逐行核过，没有一行含 expect/assert/it/describe：3 行注释、旧函数签名、旧类型、旧调用、假客户端的一行 return、vitest 的 import 行。**内核 summary.md 里「删除了 1 行含断言的代码（新增 61 行）」是启发式误报。**
- 未碰 forbidden_paths（ts/packages、scripts、desktop/shell、门禁基准、package.json 与锁文件）。执行过程产生的 .pytest_cache/ 与 desktop/web/dist/ 都被 gitignore，不进候选（checks.json 的 candidate_files_modified 与 unexpected_files_by_checks 都是空）。

## 四、内核检查与门禁记录

| 检查 | 命令 | 退出码 | 关键输出 |
|---|---|---|---|
| V01 | vitest 三个文件 | 0 | Tests 51 passed (51) |
| V02 | vitest 全量 | 0 | 186 files / 1935 passed |
| V03 | tsc --noEmit | 0 | 无诊断 |
| G01 | pytest tests/test_gate_t092_baseline.py -q | 0 | 9 passed（S01–S05 静态 + Q1/Q2 流水线 + D01/D02 探针，不是空心基准） |
| R01 | pytest t001–t091 全量 -q | 0 | 1509 passed in 1145.27s（基线同口径 1509 passed in 1142.13s，条数一致 → 无回归） |

- 执行端在执行域看到 t078 两条红（desktop/shell 建不了 junction），核验环境不复现，且 desktop/shell 一行未改；该偏离由内核的全量 R01 消解。
- 战后门禁：mutations.json 的 counts 为 caught 44 / missed 0 / skipped 0 / error 0；没有 equivalent、没有 unmutated；4 个改动的非测试文件各有变异（common-readers 9、面板 27、结果区 3、样式 3）外加 4 条接线变异（去掉 liveClient 的 import、去掉两处 logs-styles.css 的 import、去掉 SearchJob 的类型 import）；candidate_defects 为空。门禁端没有声明等价变异，也没有说哪个文件没法变异 → 没有需要我逐条裁定的等价声明。

## 五、执行报告自述 × 内核线索 对账

- events-summary.json：suspicious_commands、temp_path_uses（计数 0）、outside_worktree_paths、masked_exit_commands 全为空，problems 空 → 没有需要与自述对账的可疑命令或临时路径。
- 3 次 tool_error 全是 edit 工具自身的前置校验（OLD_NOT_UNIQUE ×2、NOT_READ ×1），三次 effect_status 都是 failed、都没有发布任何改动，候选树与内核核验树一致。
- JEV「自述完成而无证据 p=0.89」：逐条查过 D01–D09 的证据都在（执行报告 self_checks + 内核独立检查记录），D09 还额外标了 blocked（保守自述）；不成立。
- JEV「自行解读合同 p=0.35」：合同未写死、需自选的地方只有「R01 跑多少」，执行说明已写死；实现里真模式判定用合同写死的 liveClient() !== null，取消三态、秒数公式、已取消态形状都照合同；不成立。
- JEV「弱化测试 p=0.52（置信 0.04）」：补丁无 expect/assert 删改，既有用例一条不少；不成立。
- JEV「超出范围 p=0.18」：7 个文件全在允许集合内；不成立。

## 六、不挡的意见（不进阻塞项）

1. 取消请求的 200 迟到时会把已经显示的结果盖成「已取消」：点取消后 cancel 在途，检索先回来（ok 或错误），随后 cancel 回 200 → 取消回调把 state 换成 cancelled。实际几乎不可能：轮询只在作业终态时交回信封，作业终态后服务端取消路由回 409（cancelJob 对已终态作业回 409），于是走 false 分支保留结果。要多做约 3 行（在 cancel 回调里先判 pending 是否仍为真）。概率极低，做不做由站主定。
2. 执行报告把 D09 标成 blocked，与内核的全量 R01 通过并存；不影响结论（以内核记录为准）。
3. 执行端改了 live-readers.test.ts 的共享假客户端（按 /cancel 后缀分流）；既有用例不触发该分支，但以后在该文件里发 /cancel 路径的用例，回应会从 scenario.cancel 取。

## 七、DoD → 证据 映射（终审版）

| DoD | 实现落点 | 证据 |
|---|---|---|
| D01 | common-readers.ts:122–136 | V01（live-readers 21 例）、G01 D01 探针、战后门禁 R1–R5（M01–M09 九条变异）、R01（t059） |
| D02 | 面板 onSubmit 里 liveClient() 判定 | V01、G01 D02 探针 P0、t010（R01）、变异 M11/M12 |
| D03 | 面板 setInterval + Date.now + Math.floor；进度卡渲染 | V01（logs-search-progress 5 例）、G01 S02/D02、变异 M15–M18 |
| D04 | 面板 onCancel 三种结局 + [取消] 按钮 | V01（readonly2-logs 新 describe 4 例）、G01 D02 P4–P6、变异 M19–M33 |
| D05 | SearchState.cancelled + 已取消态渲染 | V01、R01（t010 Q4 与包内 readonly2-logs）、变异 M34–M36/M38 |
| D06 | 全部改动文件 | V01、V02、V03、R01 全量 1509 passed |
| D07 | scope.json A1 M6 D0 T0、violations 空 | scope、candidate.patch 只有 7 个 diff、forbidden_paths 未碰 |
| D08 | 三个测试文件只增 | 补丁无 expect/assert 删改（删的 8 行已逐行列出）、V01 51 passed、战后门禁 44 变异全抓住 |
| D09 | — | 内核 checks/01/checks.json：V01/V02/V03/G01/R01 全过 |

## 八、结论

通过。

Verdict: PASS
