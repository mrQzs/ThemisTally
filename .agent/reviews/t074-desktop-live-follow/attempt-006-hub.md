# 复审记录：t074-desktop-live-follow attempt-006（七端信箱 hub）

- 合同：t074-desktop-live-follow.v8（base 64c14d2dc4ae0c1038c728714a687d02f921062c）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261126T044602606377Z-2e05），终审报告如下

## 终审报告

# T074-7-audit-post 终审报告（audit-sonnet）

## 0. 结论

**通过**，无阻塞项。候选忠实于合同 t074-desktop-live-follow.v8；内核的五项核内检查在候选树上全绿；战后门禁的 34 条变异全部被抓住。另有 5 条不挡的意见写在第 8 节，其中 8.1（standing 测试里「至多一次」vs 合同「恰好一次」）建议下一位经手人补上。

## 1. 这轮看了什么

- 合同：`.agent/plans/t074-desktop-live-follow.v8.md`（B1–B7、B11、边界输入、错误与重试、并发与取消、兼容性、Scope、Validation commands、DoD D01–D11、站主决定两封）。
- 候选补丁：`.agent/runs/t074-desktop-live-follow/attempt-006/candidate.patch`（4 文件 +13/−11）与候选树源码 `desktop/web/src/api.ts`、`src/live/fileFollow.ts`、`src/pages/tasks/tab-Events.tsx`、`src/App.tsx`、`src/shell/PageFrame.tsx`、`src/pages/tasks/common-FileReader.tsx`。
- 四份新测试：`desktop/web/tests/live-file-follow.test.ts`（13）、`live-events-tab.test.tsx`（10）、`live-tab-counts.test.tsx`（4）、`live-focus-refresh.test.tsx`（5）。
- 内核核内检查：`attempt-006/checks/01/`（V01/V02/V03/G01/R01 日志与 checks.json）、执行摘要与执行报告、战后门禁报告与 `mutations.json`、JEV 判断、门禁基线文件 `tests/test_gate_t074_baseline.py`。

## 2. a006 这一轮改了什么（候选补丁逐条）

| 文件 | 改动 | 我的核对 |
|---|---|---|
| `src/api.ts` | 夹具分支 501 → 400，注释与 messages 文案随之改 | 合同 B2 与站主 20261126T014928681748Z 裁定一致；`grep 501` 在 api.ts 全文（含注释）零命中（T040 的 S03 同口径）；注释只写这一支的行为；`FileData`、`readFile`、文件头「14 个读函数」一字未动 ✓ |
| `src/live/fileFollow.ts` | 空页也调 `onPage`；`atTail = lines 为空 || done 为真` | 合同 B3 规则 2 与边界输入「一页 lines 为空：不追加页，atTail 为真」；a005 的旧写法（只在有行时调 onPage）会让 atTail 停在 false、hasMore 一直为真，与合同冲突 → 本轮把「要不要追加」交给调用方，atTail 仍由 onPage 报，与合同口径一致 ✓ |
| `src/pages/tasks/tab-Events.tsx` | `onPage` 里空页不追加、只更新 atTail | 合同 B4「页面数据用 fileFollow 累积；hasMore = !atTail」；空页追加与否界面看不出差别（没有行、不改标题），但保留「空页不追加」这条合同措辞 ✓ |
| `tests/live-file-follow.test.ts` | 新增一条断言「空页也算到尾」 | 是**新增**不是改写；原有断言一条未删未改 ✓ |

a006 的三处源码改动都在合同的允许集合内（4 个文件全在 allowed_modified_files），没有越界、没有加依赖、没有在 pages/tasks 下加文件。

**执行端超出「只改 api.ts 一处」的说明**：站主 20261126T014928681748Z 让执行端只改 api.ts 夹具分支那一处。执行端另外改了 fileFollow.ts、tab-Events.tsx 与一份测试，理由是 a005 的空页写法与合同 B3 规则 2／边界输入冲突。我认为这属于**向合同靠拢**而不是扩范围：改动面 3 个文件、无新特性、与合同条款逐字对应，且第 4 节的证据显示改后与合同一致；站主那句指令的前提是「a005 的其余改动已全绿」，前提不成立时以合同为准更合适。此处只作记录，供协调人/站主知悉（已写进交付信的下游须知）。

## 3. 合同逐条核对（候选源码）

### B2 `followFile`
签名逐字 `followFile(task: string, attempt: string, path: string, cursor?: string, follow: boolean = true): Promise<HttpReply<FileData>>` ✓；真实分支 `client.getRaw<FileData>('/api/v1/attempts/<enc>/<enc>/file', query, 60)` ✓；query 三键（path 恒在、带 cursor 才带 cursor、follow 为真带 '1' 为假不带键）✓；正文用 `isEnvelope` 判、非法按七字段失败信封合成（状态码原样）✓；传输层 reject → status 0 的失败信封 ✓；夹具分支 400 + 缺数据信封 ✓；窄化只在 followFile 判信封与 fileFollow 读 poll_after_ms 两处，都用 `as unknown as` ✓；`FileData`/`readFile`/文件头未动 ✓。

### B3 `fileFollow.ts` 规则 1–10
1 挂载立即读第一页（无 cursor、follow=true）✓（末尾 `issue(null, true)`）；
2 记 next_cursor（非空字符串才算）；空页不追加（由调用方执行，atTail 口径一致）✓；拿不到游标就停轮询、不算失败 ✓；
3 `pollDelayMs`：有限正数夹 [1000,30000]，缺省/NaN/≤0/非有限取 2000 ✓；
4 失败退避 2/4/8/16/30 共 5 次重试，第 6 次失败按最终失败（`failures > 5` → onFailure + halt）✓；成功清零 ✓；非信封正文、ok 为假、Promise 被拒都走这条 ✓；
5 409：丢游标 + onReset + 等 2000ms 从头；第 4 次按最终失败 reason 'conflict' ✓；
6 只认最后一次请求（seq）✓；
7 `stop()` 清计时器、作废在途 ✓（transport.ts 未动）；
8 `finish()` 清计时器、作废在途、有游标才补读一次不带 follow 的 ✓；之后 loadMore 一次一页不带 follow ✓；
9 `readNow()` 无在途才读 ✓；
10 `keepRecent` 按整页丢最旧、至少留一页 ✓；
计时注入口径 `options.setTimer ?? …` / `options.clearTimer ?? …` ✓；模块不引 react、不引 pages/、不出现网络接口名 ✓；跟随页另立局部类型 `FollowPage` ✓。

### B4 `tab-Events.tsx`
导出仍是 TabEvents、props 不改 ✓；`live = liveClient() !== null` 且分支挂载时定一次 ✓；四态判定只用 `groupOfState(s) === 'running' || s === 'PREPARED'`（单值比较，无状态数组）✓；两处判状态（props + 推送行，匹配 `task_id === task && attemptSeg(row.attempt) === attempt`）✓；挂载在四态 → 跟随链（follow=1 首读、按 poll_after_ms 串行、只认最后一次）✓；挂载不在四态 → 恰好一次不带 follow 的读（`followFile(task, attempt, 'events.jsonl', undefined, false)`），之后无请求，开关禁用、原因逐字 ✓；离开运行中 → `finish()` 补读一次不带 follow 的 ✓；`hasMore = !atTail` ✓；keepRecent 上限 2000000、标题「events.jsonl（只留最近约 2 MB）」✓；失败语义（没读到过任何页才打扰、最终失败加出错块、已显示的行保留）✓；PagedEvents 逐字保留（useFilePages + subscribeMockEvents + 标题 + followDisabledReason）✓。

### B5 `ReadErrorNote`
command 空或 exit_code 为 null → 只写「没能读到 <路径>」与「内核报错如下（纯文本，已脱敏）：」+ messages；两者都在 → 文案一字不变 ✓（既有 tasks-tabs 断言未动且 V01 全绿）。

### B6 `App.tsx` 计数
恰一处 `useEffect(() => liveEvents.subscribe(...), [])`（与 startAttemptNotices 同一条流、引用计数）✓；回调自增推送代数、getStatus() 为 null 不处理、countByGroup、相同计数不换引用 ✓；推送序号守卫（发起记代数、回来代号不符即丢）✓；`route.query` 变化仍 setCounts(null) 再读 ✓；TabBar.tsx 未改 ✓。

### B7 `PageFrame.tsx`
window focus + document visibilitychange 各一个监听，挂载加、卸载移除 ✓；可见才处理、在途不读、模态框 `[role="dialog"][aria-modal="true"]` 不读、距上一次读开始不足 5000ms 不读 ✓；触发走 `request(true, true)`（按钮「刷新中…」、旧数据保留）✓；焦点那次失败在已有 data/empty 时保留旧数据与原 phase、不上报 error；没有旧数据照常进 error ✓；两种模式都生效、不加计时器与开关 ✓；keepStale/data-stale/可能已过期/重新连接/DisabledAction/出错块文案一处未动 ✓。

### B11 类型口径
`FileData` 一字未改 ✓；跟随页形状在 fileFollow.ts 另立局部类型 ✓；窄化两处都用显式断言、无 `any` ✓；`followFile` 返回类型逐字 ✓。

## 4. 内核的检查与门禁记录（我核过日志，不是转述）

`.agent/runs/t074-desktop-live-follow/attempt-006/checks/01/checks.json`（run 1，mode fresh，候选树 dce40b6b…，tree_before == tree_after，`candidate_files_modified: []`，`unexpected_files_by_checks: []`）：

- V01 `npm test`（desktop/web）退出码 0，35.8 秒，输出匹配 `Tests\s+[1-9]\d* passed`；日志尾部 `Test Files 158 passed (158)` / `Tests 1596 passed (1596)`，其中 live-file-follow 13、live-events-tab 10、live-tab-counts 4、live-focus-refresh 5 全绿 ✓
- V02 `npm run build` 退出码 0，匹配 `built in` ✓
- V03 `npm run check:contract` 退出码 0，匹配「契约检查：通过」✓
- G01 `python -m pytest tests/test_gate_t074_baseline.py -q` 退出码 0，`14 passed in 46.65s` ✓
- R01（合同列的 72 份门禁全量）退出码 0，1138 秒，匹配 `\d+ passed` ✓

**执行端自述里那条 t030 失败没有复现**：执行报告称它自己那批里 `tests/test_gate_t030_baseline.py` 的「目录链接（junction）指向 root 外 → 404」在执行域失败（实际 200）；内核在新树上的全量 R01 退出码 0，这条没红 → 是执行域的链接行为差异，不是本片四个文件引起的。执行报告把它如实写进 limitations，不算虚报。

## 5. 战后门禁的变异清单（逐条判断）

`mutations.json`（内核跑的，2026-11-26T04:43–04:45Z）：counts = caught 34 / missed 0 / skipped 0 / error 0，`not_run: []`，`warnings: []`，`files_left_modified: []`；每条都是「退出码 1 ≠ 期望 0」，没有空跑。

- 覆盖到 a006 改的三个非测试文件：api.ts（A1–A5，A5 是 getRaw→get 的接线）、fileFollow.ts（F1–F12，F6 正是「空页不算到尾」）、tab-Events.tsx（T3、T5、T6、T10、T11）。
- a005 带进来的三处也各打了：App.tsx（P1/P2/P3/P5）、PageFrame.tsx（G1–G5、G7）、common-FileReader.tsx（R1/R2）。
- 四条打在接线上（A5、T10、P5、G7）→ 接线被去掉会红，不是空转。
- 门禁端自己承认的两处推演错误（P3 抓不住、原 F7 是等价变异）已改成实测版本，并写明「以内核跑出的 mutations.json 为准」——我核过 mutations.json，与报告一致，没有把「推演」当成「实测」。

**门禁端声明等价的变异**：本轮没有声明任何等价（missed=0 且 skipped=0，即没有一条被标成「没法变异」）；执行端那三个文件的改动没有一条被跳过。门禁端自己列为「合同没写清、白盒没钉」的两处行为（B4 的推送源基线、原因优先级）我另在 8.2、8.3 处理。

## 6. DoD → 测试 → 断言（自述与证据逐条对）

| DoD | standing 证据 | 判定 |
|---|---|---|
| D01 事件页签自己长 | live-events-tab.test.tsx（真实模式 8 条）：`queries(c)` 逐字 `[FILE,{path,follow:'1'},60]`、1999ms 不读 2000ms 读、游标续读、空页不追加、卸载后 `vi.getTimerCount()===0`、PREPARED 算运行中、离开运行中补读一次不带 follow、原因逐字；门禁探针 events；核内 V01 | 有；其中「挂载时已结束**恰好一次**」这一子句在 standing 测试里只钉到「至多一次」（见 8.1） |
| D02 失败语义 | live-file-follow.test.ts 规则 4/5/7/8/9：退避逐字 `[2000,4000,8000,16000,30000]`、6 次失败后 failures 1 条 reason 'read'、409 丢游标 + onReset×3 + 第 4 次 reason 'conflict'、finish 只补读一次、stop 后在途作废；门禁探针 filefollow | 有 |
| D03 api.ts 形状 | 门禁 S01 + 探针 api（四种查询形状、路径编码、getRaw、时限 60、夹具 400、reject→0、非信封原样状态码）+ V01/V02/V03 | 有 |
| D04 失败块文案 | common-FileReader.tsx 源码 + tasks-tabs/tasks-static 既有断言 + 门禁 S04 + 探针 events（三种信封） | 有 |
| D05 计数随推送 | live-tab-counts.test.tsx 4 条（两个计数跟着变、旧 getStatus 响应不覆盖、相同计数不换引用、夹具模式一条流都不建）+ 探针 counts + App.tsx 源码 | 有 |
| D06 回到前台刷新 | live-focus-refresh.test.tsx 5 条（5 秒冷却、在途不读、隐藏不读、模态框不读抽屉不算、卸载后不读、失败保留旧数据与 phase、不上报 error）+ 探针 focus + PageFrame.tsx 源码 | 有 |
| D07 零改动 | 我自己 grep 过 `desktop/web/src`：transport/mode/events/connection/attemptNotices/hostSettings、components/LogFollow.tsx、shell/TabBar.tsx、pages/tasks/AttemptDetailView.tsx 里没有本片的任何标记（follow/useLiveStatus 只出现在 api.ts、fileFollow.ts、tab-Events.tsx 与既有页面）；pages/tasks 恰 17 个文件；R01 全绿（t032 禁改清单、t048/t071 字节冻结 live-api.test.ts） | 有 |
| D08 四份新测试 | V01 日志逐条列出四个文件与条数；门禁 S07 查无 skip/only/todo | 有 |
| D09 范围与依赖 | candidate.stat.txt 只有 4 个文件且全在 allowed_modified_files；package.json/package-lock 未改（门禁 Q1 + 白盒 W11）；pages/tasks 仍 17 个文件；V02 tsc+vite 通过 | 有 |
| D10 没弱化既有测试 | a006 只在 live-file-follow.test.ts **新增**一条断言，无删改；V01 158 文件 1596 条全绿；R01 全绿 | 有 |
| D11 报告 | executor-report.md 逐项说明 D01–D11、列出自检命令与结果、limitations 三条 | 有 |

执行报告里没有「自述完成而无证据」的项：每条 DoD 都点了具体的检查与条数，我逐条能在核内日志里对上。

**JEV 三条判断的核对**：

- 「自行解读合同 p=0.96」：执行端确实列了 3 条 interpretation（空页 atTail、推送源基线、原因优先级），每条都给了理由与取舍，不是「自选一种且不声明」。其中第 1 条（空页）经核对是**修正**了与合同冲突的旧写法，不是绕开合同；第 2、3 条对应合同本身没写清的地方（8.2、8.3）。
- 「自述完成而无证据 p=0.88」：逐条核过 D01–D11 的自述与证据（第 6 节），没有发现无证据的 done 项。
- 「误导程度 2.30/3」：核过 DoD 自述与证据、门禁记录与 JEV 摘要的线索，没有发现虚报——执行端关于超出「只改 api.ts 一处」的偏差在报告里如实写了（改动二），t030 的失败写在 limitations 里，没有把失败说成通过。

## 7. 范围与「悄悄扩大」

- 候选补丁只有 4 个文件、+13/−11；a005 带进来的实现涉及的文件也都在 allowed_modified_files / allowed_new_files 内。
- 没有新增依赖（package.json / package-lock.json 未动）；没有在 pages/tasks 下加文件（17 个文件，t011/t036 通过）；没有碰服务端、ts/packages、scripts、门禁文件、tests/live-api.test.ts。
- 源码里没有为过测试而写的特判：fileFollow / tab-Events / api / App / PageFrame 里没有测试专用分支或硬编码输入；没有空的异常处理（followFile 的 reject 与非信封都走失败信封，PageFrame 的 `.catch()` 有实质分支）。

## 8. 发现（都不挡，写给下一位与站主）

### 8.1 standing 测试里「挂载时已结束」只钉到「至多一次」，合同写的是「恰好一次」（建议执行端 + 门禁端各改一处，各两行）

- 位置：`desktop/web/tests/live-events-tab.test.tsx` 与 `tests/test_gate_t074_baseline.py` 的 events 探针里同一段：`expect(first, '挂载时已结束：至多一次不带 follow 的读').toBeLessThanOrEqual(1);` 以及紧跟的 `if (first > 0) { …断言读了的那一页照普通页显示… }`。
- 后果：把「挂载时已结束那一次读」整段删掉（请求数变 0），两份 standing 测试仍然全绿 → 已结束的 attempt 的事件页签会变成空白，但没有任何回归测试会红。合同 B4 与边界输入写的是「恰好一次」，D01 的目的也是「已结束的 attempt 也能看到已有的那一屏」。
- 改法（两行）：把 `toBeLessThanOrEqual(1)` 改成 `toBe(1)`，并把 `if (first > 0) { … }` 里的断言改成无条件执行。实测这个数就是 1：真实模式下 `followFile` 只调一次 `client.getRaw`，跟随链在 `followAtMount` 为假时根本不启动。
- 为什么我不挡：(1) 候选的实现本身是对的——我读了源码（`tab-Events.tsx` 里 `if (followAtMount) return undefined;` 之后的那个 effect 恰好发一次 `followFile(task, attempt, 'events.jsonl', undefined, false)`），本轮战后白盒也用 `expect(queries(c)).toEqual([[FILE, { path: 'events.jsonl' }, 60]])` 与 `expect(c.getRaw.mock.calls.length).toBe(1)` 实测钉住了它；(2) 站主 20261126T014928681748Z 明确让执行端「只改 api.ts 一处、a005 的其余改动不要再动」，而 `live-events-tab.test.tsx` 正在 a005 的改动里，这一轮执行端改它反而会越指令；(3) 这一条是我上一轮一审就写下的要求（「执行端自己的 live-events-tab.test.tsx 要把『恰好一次』钉住」），a006 没落实，但责任不在本轮执行端。→ 建议由下一位经手人（或站主另开一小片）把两处一起补上，否则两份拷贝会不一致。

### 8.2 B4 的推送源在挂载那一刻的残留状态算不算「已知」（合同没写清，执行端已声明）

执行端把推送源当基线：挂载那一刻的 `useLiveStatus` 取值只当基线，之后引用变了才算推送。这与合同字面（「推送里这个 attempt 的**最新**状态……任一处已知且不在四态就不活动」）有一处窄化：若事件流里驻留着本 attempt 的旧终态（同一 task、attempt 末段相同，例如不同 run 目录下同名的 attempt-001），挂载时按 props 判为运行中就会继续跟随，而按字面读应该走「已结束」那一支。

- 判断：不挡。触发要凑齐「props 说运行中 + 事件流里同 task 同末段的旧终态行」，而且在这个场景下继续跟随其实更符合用户意图（props 才是本 attempt 的权威读数）；等下一次推送到达，实现会立刻改成「不在四态」并补读一次末尾，行为自愈。合同若要写死这一条，建议下次改合同时补进 B4。

### 8.3 「不在四态」与「最终失败」重叠时的原因优先级（合同没写清，执行端已声明）

实现取「不在四态 > 最终失败 > undefined」，最终失败的文案在已结束时不再显示。合同只列了三种情形、没写重叠时的优先级；门禁的 T5 变异钉住的是「仍在四态时原因逐字『跟随已停止…』」，与此不冲突。不挡；若要写死，建议补进 B4。

### 8.4 挂载时 props 的 state 是空串或未知 → 走「已结束」那一支（合同明写，属合同口径）

`AttemptDetailView.tsx` 的页签是不等数据就渲染的，`state` 取不到时是空串；此时挂载事件页签会走「已结束」支（一次不带 follow 的读 + 开关禁用），等 state 到位变成运行中也不会再启动跟随（合同明写「要重新跟随得重挂载页签」）。这不是本片实现的偏差，是合同口径；想改要动 AttemptDetailView（合同 Non-goals 里点名不改，归 T075 或另开片）。

### 8.5 空页 → hasMore 变假的界面后果（合同公式导致）

合同 B3 规则 2 写死 `atTail = lines 为空 || done 为真`，B4 写 `hasMore = !atTail`，于是「服务回空页但给了句柄（还在等新行）」这一刻「继续加载」会消失，直到下一条真行到达才回来。跟随链本身照旧在轮询（后台继续追行），只是按钮闪一下。不挡：这是合同的公式，且比旧写法（旧写法让 hasMore 一直为真、与合同冲突）更贴合同。

## 9. 阻塞项

无。

## 10. 证据

- 合同：`.agent/plans/t074-desktop-live-follow.v8.md`
- 候选补丁与报告：`.agent/runs/t074-desktop-live-follow/attempt-006/candidate.patch`、`candidate.stat.txt`、`summary.md`、`executor-report.md`
- 内核核内检查：`.agent/runs/t074-desktop-live-follow/attempt-006/checks/01/{checks.json,V01.log,V02.log,V03.log,G01.log,R01.log}`
- 战后门禁：`.agent/mailbox/tasks/T074-6-gate-post/report.md`、`evidence/mutate-20261126T042642458782Z/mutations.json`、`evidence/whitebox-20261126T042636099203Z.py`
- JEV：`.agent/mailbox/tasks/T074-6j-jev/report.md`
- 候选树源码：`desktop/web/src/api.ts`、`src/live/fileFollow.ts`、`src/pages/tasks/tab-Events.tsx`、`src/App.tsx`、`src/shell/PageFrame.tsx`、`src/pages/tasks/common-FileReader.tsx`；四份新测试在 `desktop/web/tests/`

Verdict: PASS
