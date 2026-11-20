# 复审记录：t066-desktop-attempt-notify attempt-002（七端信箱 hub）

- 合同：t066-desktop-attempt-notify.v2（base ecad6ee5d6425b0fa6ff9b3e7643559847e6332e）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（glm-5.3，思考档位要求 high、生效 未回报；回合 20261120T103529309740Z-21b2），终审报告如下

## 终审报告

# T066-7-audit-post 终审报告（audit-sonnet，2026-11-20）

## 结论：通过

## 一、实现忠实于合同（先读源码，逐条对照 Behavior contract）

**hostSettings.ts**：`HostBridge.notify?: (kind: string) => Promise<HostEnvelope> | HostEnvelope` 逐字一致；`export type NoticeKind = 'attempt-finished' | 'awaiting-review'`；`hostHasNotify()` 只做 `typeof hostBridge()?.notify === 'function'` 判断、不调用；`hostNotify(kind)` 先判能力、`Promise.resolve(notify(kind))` 只转交 kind 一个实参、信封不拆不改、同步抛错 catch 回 null、被拒的 Promise 原样交回不吞（测试里 `rejects.toBe(boom)` 验了拒绝身份）。既有导出与 T060 S06 / T063 S05 记号一行未动（全量 R01 里 t060/t063 全绿佐证）。

**attemptNotices.ts**：启动门槛 `if (!liveModeIsReal() || !hostHasNotify()) return () => {};` 先于一切读取；`seen` Map + `haveFirst` 标记；启动首读非 null 只记不发（此时 haveFirst=false）；回调 `getStatus()` 为 null 直接返回不清记录；行守卫 attempt/state 都须字符串；`const prev = seen.get(...)` 在 `seen.set(...)` 之前（去重次序正确）；`!haveFirst || prev === undefined` 保证第一份与中途首现只记不发；classify 顺序（同状态→NEEDS_REVIEW→四态离开到集合外）与合同判定表一致，NEEDS_REVIEW 分支先行使第三条自动排除 NEEDS_REVIEW；焦点压制发生在记录更新之后（记录照更、不补发）；`hostNotify` 非 null 才挂 `.catch(()=>{})`，不留未处理 rejection；同一份 status 逐行处理、多个 attempt 各调各的；停止函数 `unsubscribe(); seen.clear(); haveFirst = false;` 彻底复位、可重复调；无计时器、无存储读写。

**App.tsx**：恰好 +1 行 import、+1 行 `useEffect(() => startAttemptNotices(), [])`（deps []、返回停止函数），落在 ServiceApp 里、在既有四个 effect 之后；T063 外观接线未动；全文无 themisHost/themisShell/declare global/localStorage/sessionStorage/window.open/window.confirm/ServerIcon/liveClient/liveModeIsReal/data-theme/data-density（t034 S04/S12 在全量 R01 里过，机器佐证）。

## 二、检查与门禁记录（内核独立复跑，非采信自述）

| 检查 | 结果 |
|---|---|
| V01 `npm test` | 144 files / **1422 tests passed**，匹配 `Tests\s+1422 passed` |
| V02 `npm run build` | exit 0，匹配 `built in` |
| V03 `check:contract` | exit 0，匹配 `契约检查：通过` |
| G01 门禁 | **8 passed**（热修补后的 S01 用 window\.themisShell 正则，不再误伤合法的类型 import）|
| R01 全量 60 文件 | **1227 passed**（1548.86s，exit 0）——执行端只跑子集的局限由此覆盖 |

执行端自检的数字（V01 1422、G01 8 passed、子集 R01）与内核复跑一致，无夸大。

## 三、战后门禁核验

- 白盒 `tests/test_gate_t066_whitebox.py`：**9 passed**（0.18s），无 skip/xfail。
- 变异：**26 抓住 / 0 漏 / 0 错**，`files_left_modified` 为空；`--check-anchors` 26/26。逐条看过清单：覆盖执行端改动的全部三个非测试文件（App 4、hostSettings 6、attemptNotices 16，含去 import、订阅换空函数这类接线变异）；`attempt-notices.test.tsx` 是测试文件按规矩不变异——处置正确。门禁没有声明任何等价变异，无需逐条裁定。
- 我没有把白盒文件当仓库回归测试提意见（它不进仓库）。

## 四、范围（D10）

- attempt-002 零改动：changes.json=`[]`、candidate.patch 0 字节、tree_before=tree_after=6903c991。
- 基线里的候选内容 = carry-attempt-001 补丁，文件清单恰好四个：App.tsx（改）、hostSettings.ts（改）、attemptNotices.ts（新）、attempt-notices.test.tsx（新），全在 allowed_modified/allowed_new 集合内；未碰 shell/ts、未改 package.json 与锁文件、未改任何既有测试与门禁基准。
- `desktop/web/src/live/` 除新增 attemptNotices.ts 外无多出文件；`tests/` 下 t066 相关只有门禁自己的两个文件（whitebox 不进仓库）。

## 五、JEV 两条【需关注】的裁定

1. **自述完成而无证据 p=0.91**：判据是某条 DoD 无命令/输出佐证。指向 D10（证据类型：scope、review）与 D11（证据类型：review）——这是合同自己指定的证据类型，不是执行端虚报。D10 我已亲自核实（见上节）；D11 执行端写的是「done，实现侧」并明说真窗口冒烟属验收端，措辞诚实。**不成立为缺陷。**
2. **误导程度 2.40/3（置信 0.41）**：未发现会改变结论而独立检查查不出的说法。内核摘要里 7 条「掩盖退出码」的命令是 `git show --stat HEAD | head -40` 这类只读检视管道，非测试检查；全部必需检查由内核在独立 fresh 工作区复跑并全过。**不成立。**

## 六、DoD 自述核对（含内核摘要线索比对）

D01–D09：逐条有内核复跑的检查佐证（V01/V02/V03/G01/R01），新测试文件 18 条用例真实测实现（假流工厂注入、真 App 渲染、unhandledRejection 泄漏检查、无 skip/only/todo），非空心断言。D10：本报告第四节核实。D11：实现侧 done 属实；真窗口冒烟留验收端，与执行报告、战后门禁口径一致。内核摘要的「临时路径/可疑命令」线索（.pytest_cache、desktop/web/dist、7 条只读管道命令）均与候选无关（零改动，被 Git 忽略），无自述不实。

## 七、不挡的意见（留档）

- `hostNotify` 对非 Promise 返回值用 `Promise.resolve(...)` 包装：与既有 `hostOpenSettings` 同款写法，返回类型 `Promise<HostEnvelope> | null` 一致，无问题。
- 战后门禁的 w06/w09 靠 `shutil.which("node")`，换机器缺 node 会红且报错写明原因——已知且已声明，不挡。

Verdict: PASS
