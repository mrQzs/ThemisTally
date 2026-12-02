# 复审记录：t089-desktop-hub-turns attempt-003（七端信箱 hub）

- 合同：t089-desktop-hub-turns.v9（base f40e69f44273f190b90298aaea929ed65acd3372）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261202T121500150572Z-83cf），终审报告如下

## 终审报告

# T089-7-audit-post 终审报告（audit-sonnet）

## 结论

**通过**（无阻塞项）。

- 候选：`.agent/runs/t089-desktop-hub-turns/attempt-003/candidate.patch`，基线 `f40e69f44273f190b90298aaea929ed65acd3372`（= 合同 v9 的 `Identity.base_sha`，与 v9.json 一致）。补丁只有 4 insertions / 4 deletions，动的是两份旧门禁。
- 本 attempt 的 4 行逐字对应站主 20261202T082545952946Z 与 20261202T095056469309Z 的裁定：没有放宽、没有删检查、没有撤互钉。
- 产品实现（路由、白名单、投影、前端、README）与四份新用例在基线 `f40e69f` 里（attempt-001/002 的成果），我一并核了。
- 内核在候选树 `c4e8105` 上独立跑的六项检查全绿：V01 45 passed、V02 绿、V03 6 passed、V04 绿、G01 7 passed、R01 **1479 passed**（与合同 Stop conditions 写的基线口径一致）。
- 战后门禁 35 条变异：34 条被白盒抓住，唯一未抓住的 R11 经我逐行复核确为**等价改写**（第五节）。

## 一、本 attempt 的 4 行补丁（逐行）

| 文件 | 位置 | 原值 → 新值 | 依据 |
|---|---|---|---|
| tests/test_gate_t079_baseline.py | :353-354（T073_DIRECT_WANT 第五项） | 「三处改成 26 条」→「三处改成 27 条」 | 站主 20261202T082545952946Z 第 1 条；t073 :640 现在是「三处改成 27 条」 |
| tests/test_gate_t080_baseline.py | :168-169（注释） | 同上一句 | 站主裁定：:168-169 的注释同步一句 |
| tests/test_gate_t080_baseline.py | :170-171（T079_DIRECT_WANT 第五项） | 同上 | 站主裁定：t080 的 T079_DIRECT_WANT 同步这一项 |
| tests/test_gate_t080_baseline.py | :720-723（断言消息） | 同上 | 站主裁定：:722-723 的断言消息同步一句 |

同组其余四项（toBe(25) in routes_auth、60,150,30,30,30 in runner、toHaveLength(25) in argv、条数 25 应改 26）一字未动；t080 :723-725 的互钉判定（集合相等）原样保留。

一致性我核过：t073 里现在确实是「三处改成 27 条」（tests/test_gate_t073_baseline.py:640）；t079 的 T073_DIRECT_WANT 与 t080 的 T079_DIRECT_WANT 现在逐字相同；t080 的 S04 仍用集合相等钉死互钉；t080 的 `t079_old` 禁含清单里的「三处改成 25 条」仍不在 t079 里。

## 二、实现与合同的逐条核对

**路由**（ts/packages/ui/src/readroutes.ts:726-754）

- 多余键 → 400「参数不合格（只接受 task 与 last）」；task 缺失/重复/形状不合 → 400「任务号不合法」；last 重复/空/非整数/前导 0/大于 1000 → 400「last 参数不合格（1 到 1000 的整数）」；裸 `?` 归入 task 缺失支。四类都在起子进程之前（替身用例以 `argvsOf(report)` 断言为空，共 18 个 400 用例）。
- argv 逐字是 `config hub turns --task=<T> [--last=<N>] --json`；时限走 `at(api.hub.turns.get, DEFAULT_TIMEOUT)` = 30 秒；不标 public（401 用例在）；取消照既有 `input.request.signal` 传下去。
- 内核退出非 0 → 照信封回（stdout 合法时 data 照投影与白名单处理后照给，不合法时为 null）；退出 0 且 stdout 非合法 JSON → 500「内核输出不是合法的 JSON」；超时 504。

**白名单与投影**（ts/packages/ui/src/redaction.ts:519-610）

- `HUB_TURNS_ALLOW` 恰 32 条叶子（顶层 3 + 每行 23 + totals 6），路径与校验器逐条与合同一致；容器键 `turns`/`totals` 未登记。
- 六个新校验器：`allowHubTurnsId`（形状 `^[0-9]{8}T[0-9]{12}Z-[0-9a-f]{4}$`，不放行 null）、`allowHubTurnsSessionKey`（null 放行、形状 + tokenShaped）、`allowHubTurnsExitCode`（null/bigint/整数 number，不设下限）、`allowNullableBool`、`allowHubTurnsBool`（只放行布尔）、`HUB_TURNS_ADAPTER_ENUM = allowEnum(claude, pi, quizs, dispatcher, jev, null)`（没有复用 HUB_ADAPTER_ENUM）。
- 投影 `hubTurnsData`：顶层只留 5 键、行只留 23 键（次序与内核 HUB_TURN_FIELDS 一致）、totals 只留 6 键；不是对象的行丢掉；缺键不补 null。

**前端**（desktop/web/src/api.ts:329-371 与 :877-884、src/mock/hub-turns.ts、tests/api-hub-turns.test.ts）

- `getHubTurns(task, last?)`：live 分支 GET `/api/v1/hub/turns`，查询带 task（给了才带 last）、时限 30、信封原样透传；桩分支命令数组与合同逐字相同，空态给空样例、给了 last 给截断那一份、每次深拷贝。
- 三个类型的可空性与合同逐项一致；夹具含五种情形（claude 有花费、Quizs 有 token 且花费 null、没交上的 output_ok 假且 token 全 null、超时的、truncated 为真）。

**文档**

- readroutes.ts 三处条数注释是 28（:1、:474、:762）；README 结构表与路由表同步，并新增 hub/turns 一行；README 两句「23 条」原样保留。
- `// Quizs 两条读路由的 argv 与时限见上。` 在 readroutes.ts:767（登记表说明的 `*/` 之后、READ_ROUTE_SPECS 声明之前）逐字存在；t042 的 800 字窗口一个字未动（t042 不在本次补丁里）。

## 三、DoD → 证据映射

| DoD | 由谁证明 | 证据 |
|---|---|---|
| D01 | hub-turns-routes.test.ts 的 5 条替身用例 + hub-turns-real.test.ts | checks/01/V01.log（45 passed）、G01.log（7 passed） |
| D02 | redaction.ts 的 32 条叶子与六个校验器；「越界值逐叶遮、合法数字保留」用例 | V01.log、V02.log（typecheck 绿）、G01.log |
| D03 | redaction.ts 的投影；「投影拦下顶层/行内/totals 的额外键、缺键不补」用例；真内核用例的键序断言 | V01.log、G01.log |
| D04 | hub-turns-real.test.ts（真内核 CLI 与路由 data 逐字段相等、last=2 只截 turns 而 totals 仍全部、未登记任务为空） | V01.log（该文件 1 test 5288ms passed） |
| D05 | readroutes.ts:1/:474/:762、routes-auth.test.ts:89 的 toBe(28)、argv-templates.test.ts:77 的 toHaveLength(28)、kernel-runner.test.ts:106 的 28 项时限数组（末位 30）、README | V01.log、V02.log、R01.log（1479 passed）、G01.log |
| D06 | api.ts:329-371 与 :877-884、mock/hub-turns.ts、desktop/web/tests/api-hub-turns.test.ts（live + 桩五态 + 深拷贝） | checks/01/V03.log（6 passed）、V04.log（typecheck 绿）、G01.log |
| D07 | scope.json：A0 M2 D0 T0、越界 0、警告 0；两份文件都在合同 allowed_modified_files 内 | attempt-003/scope.json、summary.md |
| D08 | 4 行补丁全是把旧字面推一代；t080 的互钉集合判定原样；R01 条数与基线同（1479） | candidate.patch、R01.log |
| D09 | 执行报告 compatibility_checks 逐行给了「候选树里已是新值，核对通过」/「已按原值 → 新值改完」；readroutes.ts:767 的指引注释连位置与理由都列了 | executor-report.md |
| D10 | 六份门禁推一代到 28 系、互钉未撤、t079/t080 那一项按裁定同步；内核在候选树上跑 R01 | R01.log（1479 passed） |

没有「只能人工审阅」的 DoD：D01–D10 都有机器可跑的证据。

## 四、内核的独立检查（attempt-003/checks/01/checks.json）

六项 required 检查全过；候选树 `c4e8105` 跑前跑后一致（modified_by_checks=false、candidate_files_modified 为空、unexpected_files_by_checks 为空）：V01 退出 0（45 passed）、V02 退出 0、V03 退出 0（6 passed）、V04 退出 0、G01 退出 0（7 passed）、R01 退出 0（1479 passed，1165 秒）。执行端自述「未跑全量 R01、由验收端跑」这条限制，已被内核这一次补上。

## 五、战后门禁的复核

- 变异 35 条：caught 34、missed 1（R11）、skipped 0、error 0；`expected_missed` = 1 与实际相符；跑完 `files_left_modified` 为空（候选已复原）。
- **R11 的等价裁定：我独立复核，成立。** `completedResponse`（ts/packages/ui/src/kernelenvelope.ts:121-123）只在 `run.synthetic !== undefined` 时才读 `run.json`；本路由（readroutes.ts:752-753）恒给 synthetic（解析不出来是 null，否则是 `hubTurnsData(parsed)`）；`hubTurnsData`（redaction.ts:597-610）的两个返回点是 `parsed` 本身或一个 Map，都不会是 undefined。所以这一调用点里 json 的真假读不到，响应逐字节不变。同一调用点真正决定 data 的是 synthetic（R09，W04 抓住）与白名单（R10，W05 抓住）。
- 没有「没法变异」的改动文件：相对原始基线改动的 5 个非测试文件（readroutes.ts、redaction.ts、api.ts、mock/hub-turns.ts、README.md）每条都有变异且都被抓住。
- 门禁端声明的候选缺陷：无。

## 六、发现与意见（不挡，不进阻塞项）

1. **战后门禁的白盒文件还留在共享工作目录里**：`tests/test_gate_t089_whitebox.py` 与 `mutation-spec-*.json` 是本次核验产物，候选补丁不含它（patch 只有两份门禁文件）；合并时别把它们带进仓库。按规矩，这份白盒只用于本次核验，不当回归测试。
2. **合同 v9 头注释的 hunk 计数是笔误**：写着 30 个 hunk（t076 6、t079 8、t080 16），实际 32（t080 18）。执行端按逐行表改、没按这个数裁表，候选不受影响；登记备查。
3. **t080 模块 docstring 第 22 行仍写上一代的说法**（「三处改成 25 条」推成「三处改成 26 条」）。合同「兼容性」一节明写 :22-:23 的模块 docstring 散文照旧不动，所以执行端不改是对的；只是散文比实际落后一代，看的人容易误会。
4. **门禁 R11 的说明里写「hubTurnsData 的三个返回点」，实际是两个**（return parsed / return top）。散文笔误，不影响等价裁定。
5. **路由调用 `completedResponse` 时的 json 标志在这个调用点是死的**（synthetic 恒有定义）。行为等价，属可读性问题。
6. **投影对「stdout 顶层不是对象」这一支原样透传 parsed**（合同没写这一支；内核 hub_turns 恒给对象）。触发路径几乎不存在，交给后面片处理即可。
7. **JEV 两条提示的核对**：「自述完成而无证据 p=0.90」——执行报告 D01–D06 多写「候选已有…本轮未改动」，证据来自基线里 attempt-001/002 的实现；但内核已在候选树上独立跑 V01–V04、G01、R01 全绿，这些 DoD 现在有独立证据，提示消解。「自行解读合同 p=0.51」——执行报告的 interpretations 只有一条，是站主裁定的返工范围（只补四处），与合同 Rework 一致，不构成合同冲突；执行报告 contract_conflicts 为空。

## 七、结论

通过。候选可进验收与合并；合并时注意第六节第 1 条（白盒文件不进仓库）。

Verdict: PASS
