# 复审记录：t095-desktop-run-health attempt-002（七端信箱 hub）

- 合同：t095-desktop-run-health.v3（base 2c1ae94413bc60e07b64c30719e49a26ee214bdd）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261203T110539364766Z-31bf），终审报告如下

## 终审报告

# T095-7-audit-post 报告（终审）

## 结论

通过。候选树 979b8ee 忠实于合同 v3；上一轮的五处冲突与三处返工点逐条落实；内核在候选上跑的 G01、R01、V01–V05 全绿；战后白盒 7 条全过、24 条变异 24 caught / 0 missed。执行报告的 DoD 自述与内核摘要的线索逐条对得上，没有自述不实。本轮改动没有弱化测试。本轮无阻塞项。

## 一、本轮看的东西

- 候选源码（只读快照里的工作目录 = 候选树 979b8ee）：`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/redaction.ts`、`desktop/web/src/api.ts`、`desktop/web/src/pages/tasks/AttemptDetailView.tsx`、`desktop/web/src/components/RunAssessmentPanel.tsx` 与 `.css`、`desktop/web/src/mock/run-assessment.ts`、`ts/packages/ui/test/status-assess-routes.test.ts`、`ts/packages/ui/test/argv-templates.test.ts`、`desktop/web/tests/{api-run-assessment.test.ts,tasks-run-assessment.test.tsx}`。
- 两次补丁：`attempt-001/candidate.patch`（新增 5 个文件 + 改 5 个）与 `attempt-002/candidate.patch`（改 7 个文件，返工增量）。
- 内核的检查记录：`attempt-002/checks/01/{checks.json,G01.log,R01.log,V01–V05.log}`。
- 战后门禁：`T095-6-gate-post/report.md`、`evidence/whitebox-….py/.log`、`evidence/mutate-…/mutations.json` 与 M01–M24 的日志。
- 合同 `.agent/plans/t095-desktop-run-health.v3.md` 的 Identity、Scope、1.1–1.6、2、3.1–3.4、4、5 与 DoD D01–D15。
- JEV（6j）与一审（4-audit-pre）的结论与不挡意见。

## 二、返工项是否落实（逐条）

| 上一轮的问题 | 合同的依据 | 候选里的事实 | 判定 |
|---|---|---|---|
| 新增的 assess 代码落在 `PREVIEW_ALLOW` 之后（t019 红） | 1.4 的放置硬约束 | `redaction.ts` 的新增块在 292–338（`QUIZS_LIVE_ALLOW` 之后），`PREVIEW_ALLOW` 在 357；attempt-002 的补丁是整块搬家，没动别的行 | 已落实（R01 的 t019 绿） |
| 组件 CSS 自造 `--tt-tone-danger-text`（D12 / check:contract 红） | 3.4、D12 | 改成 `var(--tt-tone-danger-fg)` + `var(--tt-tone-danger-bg)`；两个令牌在 tokens.css:100/152/174 有定义 | 已落实（R01 的 token 门禁绿） |
| 任务号示例大写 T072（TASK_ID_RE 只接小写） | 1.2、4.1 | 夹具、面板用例、路由用例、服务坏值用例全改小写 `t072`；坏任务号那条改用 `Bad/attempt-001` | 已落实 |
| 空串 `?assess=` 与用例节的「坏值七种」冲突 | 1.2、4.1 | 服务用例删掉空串那条，新增「空串 assess 与不带参数一样走缺省路径」（断言 200、argv `['status','--json']`、时限键 `api.status.get`）；坏值改六种 | 已落实（与合同逐字一致） |
| `READ_ROUTE_ARGV` 写成 28 | 4.2 | 改成 `toHaveLength(34)`，用例名同步 | 已落实 |
| 面板从 `'../../api'` 引（编译不过） | 3.1 | `RunAssessmentPanel.tsx:2` 从 `'../api'` 引 | 已落实（V02/V05 typecheck 绿） |
| 门禁探针预建 `Promise.reject`（Vitest 报未处理拒绝） | 合同第 6 节 | 门禁端已热修补，G01 在候选上 12 passed、退出码 0 | 已落实（不是执行端的锅） |
| 上一轮那条「T072 应可读取（保留失败）」的自建用例 | 4.1 允许改写本片自建用例 | 已删除（合同 v3 的示例是小写），删除的是本片自己的新用例，不是既有测试 | 合规 |

## 三、候选源码对合同的逐条核对

1. **1.1 路由与缺省**：`api.status.get` 的路由名、pattern 与 handler 主体没改，只在开头加了 assess 分支；缺省仍是 `['status','--json']` + `at('api.status.get', DEFAULT_TIMEOUT)` + `statusEnvelope`。SSE 通道（events.ts）没动 → 「信封与 SSE 逐字节一致」靠 diff 人工审阅成立。
2. **1.2 参数校验**：`getAll('assess')`；`values.length === 1 && values[0] !== ''` 才进 assess 分支 → 空串与不带参数都落回缺省；`parts.length !== 2` → 400「判断参数不合格（只接受 task/attempt 一个）」；`TASK_ID_RE` 不合 → 400「任务 ID 不合法」；`ATTEMPT_RE` 不合 → 400「attempt 编号不合法」；两个以上 assess → 同一个 400；六种坏值全部在 `state.runner.run` 之前 return，runner 调用 0 次；400 不回显请求值（走既有 `badParam`）。分支里那句 `values.length !== 1` 是死代码（进了分支就一定是 1），不影响行为，只是冗余。
3. **1.3 argv 与时限**：`STATUS_ASSESS_ARGV` 另立一张表（`api.status.assess` → `['status','demo-task/attempt-001','--json','--assess']`），没有并进 `READ_ROUTE_ARGV`；`VALUELESS_FLAGS` 没扩；`STATUS_ASSESS_TIMEOUT = 120`，时限键 `api.status.assess`（`at('api.status.assess', STATUS_ASSESS_TIMEOUT)`），缺省的 `api.status.get` 语义没动。
4. **1.4 投影**：`statusAssessData` 顶层是数组时逐行 `projectKeys(row, ['attempt','state','assessment'])`，行不是 Map 就丢；assessment 是 Map 时按 10 键投影，readings 是 Map 时按 4 键投影；缺键不补 null；assessment 为 null 原样；顶层不是数组原样返回。放在 PREVIEW_ALLOW 之前 ✓（1.4 的硬约束）。
5. **1.5 白名单**：`STATUS_ASSESS_ALLOW` 13 条叶子逐条对上（mode 枚举、seconds 用 `allowNonNegativeInt`、三个布尔用 `allowHubTurnsBool`、status 枚举、reason 用 `allowNullablePreviewText`、4 个读数用 `allowFiniteNumber`（number 与 bigint 都接）、action 枚举、confidence 用 `allowNullableFiniteNumber`）；`assessment` 与 `readings` 两层容器不登记。`allowEnum` 是从 `@themis/base/secrets` 导入的，`projectKeys`/`allowHubTurnsBool`/`allowNullablePreviewText`/`allowNonNegativeInt` 都是函数声明（提升），模块初始化没有 TDZ 风险。
6. **1.6 响应**：assess 分支走 `completedResponse({argv, exitCode, wallSeconds, stdout, stderr, json:false, synthetic: parsed === undefined ? null : statusAssessData(parsed), allow: STATUS_ASSESS_ALLOW})`，与合同给的写法逐字一致；退出 0 且 stdout 解析不了 → 500「内核输出不是合法的 JSON」；非 completed → `runResponse`（超时 504、command 是 assess 的 argv）。
7. **2 前端取数**：两个 interface 与合同逐字一致；真实分支 `client.get<RunAssessmentRow[]>('/api/v1/status', { assess: `${task}/${attempt}` }, 120)`；桩分支 `read(['status', `${task}/${attempt}`, '--json','--assess'], …)`，夹具从 `./mock/run-assessment` 引入（是 .ts，`src/mock` 的 JSON 仍是 14 份）；`getStatus()` 一字未动。
8. **3.1–3.4 界面**：面板在 `src/components/`（不在 `src/pages/tasks/`，t011 S1 的 23 个文件集没动），运行时从 `'../api'` 引；`AttemptDetailView.tsx` 只加一行 import 与 114–118 的条件渲染，位置在 `.tasks-detail__head` 之后、`.tasks-detail__meta` 之前，不进 `.tasks-detail__next`；逐字文案与合同一致（判断一下 / 会调用决策模型、花一点钱 / 确认 / 取消 / 正在判断… / 没能取到判断 / 决策没开或读不到事件 / 这个 attempt 已经不在运行 / 事实压过了模型 / 决策模型建议注意 / {n} 秒没有新事件 / 尾部在重复 / 尾部没有重复 / 建议 {动作} / 置信度 0.71 / 模型没有意见：{原文}）；readings 四个读数不显示；没有 role=status/alertdialog、Dialog、Toast、dangerouslySetInnerHTML、内联 style、setInterval、网络整词；确认块 `role="group"` + `aria-label="运行健康判断"`；CSS 只用 tokens.css 里已定义的令牌（我逐个核了 `--tt-tone-warning-fg/bg`、`--tt-tone-danger-fg/bg`、`--tt-text-md-medium`、`--tt-space-2` 都有定义），没有十六进制与颜色函数，没有 px 字面量。

## 四、查「为过测试而写的特判 / 硬编码 / 空的异常处理 / 悄悄扩范围」

- **特判**：组件按「行的 attempt 末段 == 当前 attempt 段」找行（合同 3.3 明写），不是特判；服务端的分支条件与合同 1.2 一一对应，没有为了让某个用例过而加的旁路。
- **硬编码**：用例里的任务号 `t072`、夹具里的 `37 秒 / 0.71` 是合同与夹具规定的值，不是从输入抄来的。
- **空的异常处理**：面板的 `catch` 不是空处理——它落到出错块（「没能取到判断」+ 空 pre），合同 3.2 与门禁探针都写明「请求 reject 时 pre 是空的」，符合合同。
- **扩范围**：内核 changes.json 只有 7 个 M（RunAssessmentPanel.css、mock/run-assessment.ts、api-run-assessment.test.ts、tasks-run-assessment.test.tsx、redaction.ts、argv-templates.test.ts、status-assess-routes.test.ts），全在合同 Scope 的 allowed_modified_files 里；没有新增文件，没有碰 `tests/test_gate_t095_*.py`、`desktop/web/src/pages/tasks/**`、`desktop/web/src/mock/*.json`。
- 内核摘要的「新增被 Git 忽略的路径 `.pytest_cache/`、`desktop/web/dist/`」是被忽略的构建产物，不进候选（changes.json 无新增文件），不构成越界。

## 五、执行报告与内核摘要线索的对照（自述是否属实）

| 内核摘要的线索 | 执行报告的自述 | 核对结果 |
|---|---|---|
| 「删除了 10 行含断言的代码（新增 14 行）」 | D14：「未删改既有测试；按 v3 修正了新增用例中的大写任务号、空串预期与 28/34 项误写」；摘要里另写了「补强空数据与未找到行的界面错误覆盖」 | 属实但枚举不全：面板用例里那条「没找到行或请求失败…」被拆成「空数据显示标题与空报错，不自动重试」与「信封失败或没找到行显示标题与内核报错原文」，被删的两行是 `it(...)` 标题行与该用例里的 `expect(request).toHaveBeenCalledTimes(1)`。语义没有弱化——「不自动重试」的断言原样搬到新的一条用例里（仍在），而且「没找到行」这条以前只在标题里写着、并没有真的跑到，现在被 `envelope([])` 真的覆盖了。**不是弱化测试**（JEV 的「弱化测试 p=0.50、置信 0.00」不成立）。 |
| 「新增被 Git 忽略的路径 .pytest_cache/、desktop/web/dist/」 | 报告没提 | 不进候选，不是缺陷；只是提醒提交时别顺手带上 |
| 「变更：A0 M7 D0 T0 · 越界 0」 | D15：「git status 显示仅 7 个允许文件发生本轮修改」 | 一致（changes.json 正好 7 个 M） |
| 「工具错误 1」 | 报告未提 | 摘要注明「工具错误 1」，候选与检查都正常，不影响结论 |
| JEV「自述完成而无证据 p=0.86」 | 每条 DoD 都写了证据（V01–V05、G01、R01） | 不成立：G01/R01/V01–V05 是内核在候选树上实跑的（checks.json 里 exit_code=0、output_must_match 全部 matched=true），D12 另有执行端的 `npm run check:contract` 自检，而 R01 里的 token 门禁也覆盖了同一件事。 |
| JEV「超出范围 p=0.08」 | — | 不成立：7 个文件全在 allowed 集合内 |

## 六、检查与门禁记录

- 内核在候选树上跑的：G01（`tests/test_gate_t095_baseline.py -q`，12 passed，退出码 0；S01–S07 的源码层记号检查 + Q1/Q2/D01–D03 三份 Vitest 探针都在跑，说明门禁文件本身留在仓库里仍然成立）、R01（1518 passed，20 分钟）、V01（4 文件 47 tests）、V02（`tsc -p tsconfig.json`）、V03（188 文件 1953 tests）、V04（2 文件 18 tests）、V05（`tsc --noEmit`）。全部 required 且 passed，`output_must_match` 全部 matched。
- 战后白盒：7 条（5 条源码层 + 2 条流水线）在候选上全过；服务探针 18 条断言覆盖 D05/D02/D04/D03 四个面，含六种坏值、空串缺省、500/504/退出非 0 三种结局、正文逐字与投影语义。
- 变异：24 条，内核实跑，**caught 24 / missed 0 / skipped 0 / error 0**，`files_left_modified` 为空（没有把变异留在工作目录里）。覆盖了服务端 6 条、脱敏 6 条、api.ts 2 条、接线 2 条、面板 4 条、样式 2 条、夹具 2 条。
- 门禁端自陈「没有实跑变异，只核对了锚点」——实跑是内核做的，证据在 mutations.json，24/24 被捕获；这一条不构成退回理由。
- 战后门禁没有举证的候选缺陷（candidate_defects：无），本回合也没有「门禁端举证的候选缺陷」一节需要逐条裁定。

## 七、DoD → 测试 → 断言 映射表（终审版）

| DoD | 由哪条测试/记录证明 | 具体断言 | 备注 |
|---|---|---|---|
| D01 | V01（`status-assess-routes.test.ts` 两条）+ 白盒 | V01：带参时 argv 恰为 `['status','t072/attempt-001','--json','--assess']`、timeout 120；覆盖 `{'api.status.assess':7,'api.status.get':9}` 时 timeout 恰为 7（证明走新键）；缺省时 argv 恰为 `['status','--json']`、timeout 30 | 「信封与 SSE 逐字节一致」无自动断言 → 只能人工审阅（SSE 与缺省 handler 未改，diff 可查） |
| D02 | V01「坏值六种」+「空串走缺省」+ 变异 M01/M02/M06 | 六种各断言 400、`messages` 逐字、`calls` 长度 0；空串断言 200、`ok`、argv `['status','--json']`、timeout 9（走 api.status.get 键） | 白盒另覆盖十条边界（尾斜杠、空任务、空 attempt、`-attempt`、带字母、两位、大写任务号、65 位任务号、空串加另一个 assess、编码斜杠） |
| D03 | V01「先投影再白名单」+ G01 S02 + 变异 M07–M12 | V01：`body.data` 逐字相等（三层多余键消失、mode/action/status/seconds/output_is_repeating 变 `<redacted>`、assessment 为 null 原样、缺键不补 null、非对象的行被丢） | 变异全被捕获，投影的三层都不是空心 |
| D04 | V01（三条）+ 白盒边界 | 退出非 0 → 200 且 `ok` 假、`messages` 只留 ERROR/WARN；退出 0 且 stdout 非 JSON → 500 且提示逐字；超时 → 504 且 `command` 恰是 assess 的 argv | 白盒另核 stdout 为 null、退出非 0 且非 JSON 的两种边界，与合同 1.6 一致 |
| D05 | V01（`argv-templates.test.ts`）+ V02 + R01 + G01 S01 | `STATUS_ASSESS_ARGV` 的键恰是 `['api.status.assess']`、不在 `READ_ROUTE_ARGV` 里、`READ_ROUTE_ARGV` 恰 34 项、`VALUELESS_FLAGS` 恰两项 | 34 项我按合同与源码核过（28 是读路由条数，不是 argv 项数） |
| D06 | V04（`api-run-assessment.test.ts`）+ G01 S03 + 变异 M13/M14 | 真实分支 path 逐字、query 恰 `{assess:'t072/attempt-001'}`、时限 120、信封透传；桩分支五态（data/empty/error/loading）与深拷贝 | `getStatus()` 未动 |
| D07 | V04「详情页只在 RUNNING 接线」+ G01 S06 | RUNNING：`.tasks-detail__assess` 的前一个兄弟是 `tasks-detail__head`、后一个是 `tasks-detail__meta`、块内无 `.tt-next`、有「判断一下」按钮；NEEDS_REVIEW：没有该按钮 | 实现条件是 `state === 'RUNNING'`，其余状态一律不渲染 |
| D08 | V04 前两条 + G01 S04 | 确认前 `request` 未被调用、取消后仍未被调用、确认块有 `role=group`+名称「运行健康判断」；确认后恰 1 次、参数是 `(t072,'attempt-001')`、读取中「正在判断…」；再点一次回到确认块且请求数仍为 1 | |
| D09 | V04 五条 + G01 S04 | answered 四件逐字；no_opinion「模型没有意见：http_500」与空原因；assessment 为 null「决策没开或读不到事件」；行里没有 assessment 键「这个 attempt 已经不在运行」；出错块「没能取到判断」+ pre 是内核原文 | 本轮新增「空数据」与「没找到行」两条，pre 为空 |
| D10 | V04 answered 用例 + G01 S05 | 「事实压过了模型」「决策模型建议注意」两行都在、有 `.run-assessment__warning` 底色、页面里查不到 progressing/blocked/looping | CSS 只用已定义令牌（我逐个核过定义） |
| D11 | V04「拿到结果后推进假计时器不轮询」 | 推进 600 秒后请求数仍为 1 | 组件源码无任何定时器 |
| D12 | R01（t011 S1、t087 S08/S09）+ G01 S05 | `src/pages/tasks/` 文件集 23 个、`src/mock` 的 JSON 恰 14 份、`src/pages` 顶层恰 10 个 `*Page.tsx`、src 下无网络整词 | 执行端另跑 `npm run check:contract` 通过（令牌已定义、不自造） |
| D13 | 人工审阅 diff + G01 S01/S02/S03/S06 | readroutes 只新增一张表、一个常量、一个分支与一个时限键；redaction 只新增两块（位置在 PREVIEW_ALLOW 之前）、既有表与函数语义未改；api.ts 只新增类型与函数；AttemptDetailView 只加 import 与一处渲染 | 「一字不改」只能靠 diff 人工审阅（本轮我核过） |
| D14 | diff 人工审阅 + 执行报告 D14 + V01/V03/V04/R01 | 既有测试一条没删没改名没放宽；本片自建用例里与 v3 冲突的断言（大写任务号、空串预期、28/34、面板两条拆开）逐条改了并在报告里说明 | 见第五节的枚举不全说明（不挡） |
| D15 | 内核 scope/changes.json | 7 个 M 全在 allowed_modified_files，无新增、无删除、无越界 | |

## 八、不挡的意见（不构成打回，由站主决定做不做）

1. 执行报告 D14 的枚举没写全：面板那条用例的拆分与「不自动重试」断言的搬家只在摘要里提了一句「补强空数据与未找到行的界面错误覆盖」，没逐条写。实质没弱化，但下一片若还有类似改写，执行报告最好逐条列（文件、用例名、原断言 → 新断言）。
2. `readroutes.ts` 的 assess 分支里 `if (values.length !== 1 || parts.length !== 2)` 的前半句是死代码（进了分支就必然是 1）。不影响行为，留着也无妨；想干净可以删。
3. 面板的 `catch` 把异常吞成空 pre。合同 3.2 与门禁探针都这么定，不算缺陷；但从产品角度看，抛异常时给用户一句「网络断了」会比空白更友好——要改就是改合同口径，本片不必动。
4. 门禁文件 docstring 与合同 Repository facts 正文里的 `base_sha` 还写着 eac1903a（Identity 已是 d8f3ece）：纯文档过期，一审已判不挡，本轮维持。要不要改请站主拍板。
5. 本片工作目录里有两个不属于候选的文件（`tests/test_gate_t095_whitebox.py`、`mutation-spec.json`），是战后门禁为本次核验加的；提交时只取候选补丁，别带进去。

## 九、读过的仓库事实（便于复核）

- `ts/packages/ui/src/readroutes.ts`：47（STATUS_ASSESS_TIMEOUT）、165–167（STATUS_ASSESS_ARGV）、505–531（assess 分支与缺省分支的界）、缺省分支 531 起未改。
- `ts/packages/ui/src/redaction.ts`：5（`allowEnum` 从 base 导入）、109/245（allowNonNegativeInt / allowNullablePreviewText）、292–338（新增块）、357（PREVIEW_ALLOW）、591（allowHubTurnsBool）、638（projectKeys）。
- `desktop/web/src/api.ts`：60（夹具引入）、185–186（两个 interface）、761–768（getRunAssessment）。
- `desktop/web/src/pages/tasks/AttemptDetailView.tsx`：6（import）、114–118（条件渲染）。
- `desktop/web/src/components/RunAssessmentPanel.tsx`（89 行）、`RunAssessmentPanel.css`（31 行）、`desktop/web/src/mock/run-assessment.ts`。
- `desktop/web/src/styles/tokens.css`：29（--tt-text-md-medium）、39（--tt-space-2）、99/151/173（warning）、100/152/174（danger）。
- `tests/test_gate_t095_baseline.py`：S01–S07 的记号检查与 Q1/Q2/D01–D03 三份 Vitest 探针（门禁文件留在仓库里仍成立，候选上 12 passed）。

Verdict: PASS
