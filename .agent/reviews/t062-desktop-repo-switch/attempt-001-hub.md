# 复审记录：t062-desktop-repo-switch attempt-001（七端信箱 hub）

- 合同：t062-desktop-repo-switch.v1（base e0182938055dc050f83a2748cb9be2c9f0cb25cc）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（glm-5.3，思考档位要求 high、生效 未回报；回合 20261120T103511253030Z-eb0d），终审报告如下

## 终审报告

# T062-7-audit-post 报告（终审）

## 结论：通过

## 一、实现忠实性（先读源码，再看记录）

对 candidate.patch 四个文件逐行读了源码，并与快照实文件比对一致：

- **hostRepos.ts（合同第一节）**：导出名与签名逐字照合同；类型断言读 window.themisHost，无 declare global、无 import api、不读 themisShell、不碰存储；hostHasRepoOps 三函数判 typeof 且不调用；hostListRepos 的能力缺失/同步抛/promise 拒绝/形状不对全收敛 null，过滤规则（非空字符串 id、name 回退 id、current 只认 === true、非对象丢弃、空数组照回）逐条对上；hostSwitchRepo/hostAddRepo 的 unavailable/internal/原样回传分支与「只转交 id」都正确。catch 块回固定失败信封是合同写死的行为，不是空心异常处理。
- **TitleBar.tsx（合同第二、三、四、五节）**：真实模式三分支（退回形状/空清单/真实清单）与合同逐字对应（repo: 前缀、current 勾选、分隔线、可点 [添加仓库…] 不带 trailing）；退回形状的禁用项用 {...addRepoEntry, disabled:true}，不带「第二阶段接入」；夹具分支与 addRepoItem 字面量逐字未动；触发钮 onClick 包层只看 trigger['aria-expanded']===false 且只在 live 下读清单（对照 ShellMenu 源码确认 trigger props 与开合语义）；确认框标题/正文/按钮逐字、[取消] secondary、[切换] primary、loading=「正在切换…」、dismissible={!switching}、失败 role=alert 原文且可重试；添加成功重读清单、非当前再问一次（重读回 null 也问，符合「清单里没有这一项」）、cancelled 静默、别的拒绝在「添加仓库」框显示原文；onSelect 夹具模式早退保持原 no-op。未发现硬编码测试输入、特判或为过测试而写的分支。
- **T034 门禁改写**：恰为合同第五步三处＋执行端自述的 waitFor import（见三）；夹具用例 :985-1000 一字未动（:999 的「第二阶段接入」断言仍在）；被删的那行断言正是合同点名要换的真实用例断言，不是弱化。live-repos.test.tsx 18 条 it≥14，含 themisHost/setLiveClientForTests/切换仓库 记号，无 skip/only/todo/xit。
- **范围（D08）**：changes.json 恰为 2 新（hostRepos.ts、live-repos.test.tsx）＋2 改（TitleBar.tsx、test_gate_t034_baseline.py），全在允许集合；forbidden_paths 未碰；依赖未动（Q1 前后 digest 相等）。运行窗口内 .agent/plans/t066-* 的变化是主工作区规划端并发所致，不在候选里。

## 二、检查与门禁记录

- 内核 checks/02（fresh，独立工作树）：G01 退出 0（9 passed：S01-S05 静态＋npm 流水线＋两份探针），R01 全量 1466s 退出 0、匹配 \d+ passed，covers_all_required 与 all_required_passed 均 true，检查未改动候选。
- **checks/01 R01 首跑失败已查明**：vite build 在验证树里报「Cannot read directory … being used by another process」连 vite.config.ts 都加载不了，失败全部集中在依赖 npm build 的无关门禁（t002/t003/t004 的 build/dist/probe 系）且 1-4 秒即失败——Windows 文件锁的瞬时环境故障，与候选改动无关；fresh 复跑全绿是权威结果。
- 战后门禁：白盒 4 passed（3.44s）；18 条变异全部 caught（退出码 1），0 漏 0 跳 0 错，无等价变异声明；抽查白盒断言均有实质内容（ok===true 严格等值、'yes'/1 不算、reason 空串 internal、aria-busy、data-variant、Esc 与关闭钮、重试两次、单项清单仍有分隔线、恢复后再开列真实清单、夹具点仓库项不碰宿主）。两个免变异的测试文件其改动由 S04 记号断言＋Q1 npm test 实跑＋全量 R01 实跑覆盖，确属不用变异。门禁端未举证候选缺陷（本回合输入也无该节）。

## 三、执行端三处 interpretations 的裁定

1. **waitFor import**：合同 5.2 用例 a 写明「等清单到达」，探针原 import 无等待工具，增列是必要读法；不碰夹具用例/S05/注册表/PROBE_ORDER。成立，不构成违反「只许动三处」。
2. **TitleBar 不显式调 hostHasRepoOps**：合同第四节只钉「hostHasRepoOps() 为 false 时走退回形状」这一可观察结果；hostListRepos 在能力缺失时回 null 天然覆盖。可观察行为一致，成立。
3. **添加失败框加 [关闭] 钮**：合同只钉框开、标题「添加仓库」、role=alert 原文，未钉该框按钮；role=alert 原文断言完好。成立。

## 四、DoD 自述与内核线索逐条对上

- 内核摘要的可疑点只有「6＋8 条命令退出码被 tail 管道掩盖」：执行报告已如实把它写成 limitation（reported_exit_code 是推断值），且这些命令覆盖的检查（G01、T034、T006/T012、全量 R01）全部由内核 checks/02 独立复跑通过，V02 的 tsc 亦被 R01 内 npm run build/npm test（含类型链）覆盖。无固定临时路径写入、无可疑命令、无自述不实：九条 DoD 的自述与独立证据一一对应。
- 「新增被 Git 忽略的路径」（.pytest_cache、dist、node_modules）是构建产物，不在候选。执行端「R01 未全量」是自述 limitation，内核全量已补。

## 五、JEV 判断的裁定

- 自行解读合同 p=0.95：三处解读全部按协议写进 interpretations 且经上文裁定不与合同冲突；无未申报的第四处。不成立为问题。
- 自述完成而无证据 p=0.84：九条 DoD 均有对应检查，且内核独立复跑全绿。不成立。
- 误导 2.42：最重的疑点（R01 部分跑、管道掩盖退出码）都在报告里如实披露，并有内核独立结果背书。不成立。
- 弱化测试 p=0.46（置信 0.08）：唯一删除的断言是合同点名改写的那条；夹具侧同款断言保留。不成立。

## 六、不挡的意见

1. 退回形状菜单项 id＝repoName 是合同原文；若仓库名本身以「repo:」开头，点它会剥前缀弹确认框——合同未定义、正常名不触发、后果只是弹框后 unknown-repo 原文显示。给站主冒烟与后续片知悉即可。
2. checks/01 型 vite 文件锁失败建议后续验证回合遇到时直接 fresh 复跑，不必逐条排查候选。

## 核验路径

- 候选：.agent/runs/t062-desktop-repo-switch/attempt-001/{candidate.patch,changes.json,checks/01/checks.json,checks/02/checks.json,executor-report.md,summary.md}
- 快照实文件：desktop/web/src/live/hostRepos.ts、desktop/web/src/shell/{TitleBar.tsx,ShellMenu.tsx}、desktop/web/tests/live-repos.test.tsx、tests/test_gate_t034_baseline.py、tests/test_gate_t062_baseline.py
- 战后：.agent/mailbox/tasks/T062-6-gate-post/{report.md,evidence/…}、.agent/mailbox/tasks/T062-6j-jev/report.md

Verdict: PASS
