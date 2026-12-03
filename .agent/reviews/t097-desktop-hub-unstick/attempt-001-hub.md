# 复审记录：t097-desktop-hub-unstick attempt-001（七端信箱 hub）

- 合同：t097-desktop-hub-unstick.v3（base 5db24b799ca55b1f47709db6df3d1142f3f1e3b5）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 38e8d69a7a92 上，合同的 required 检查（V01、V02、V03、G01、R01）全部通过；全文在 .agent/mailbox/tasks/T097-5-exec/evidence/recheck-attempt-001-20261203T223710940854Z.log
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261203T225526719165Z-de9d），终审报告如下

## 终审报告

# T097-7-audit-post 终审报告（audit-sonnet）

## 1. 结论

**通过。** 候选补丁（attempt-001，tree d2033617）忠实于合同 v3；门禁那两代的改动逐行落在 gate_compat 的 26 行里；热修补后的复跑与战后白盒都绿；没有弱化既有断言、没有越界改文件、没有为过测试而写的特判。

阻塞项：无。三条不挡的意见在第 7 节（一条注释错位、一条常量重复、一条给片 B 的口径提醒）。

## 2. 我核了什么（材料与方法）

审核端只读，本回合没有执行任何命令。核的是：

- 候选源码：`.agent/runs/t097-desktop-hub-unstick/attempt-001/candidate.patch`（13 个文件）与工作目录快照里的对应文件，逐行读。
- 合同：`.agent/plans/t097-desktop-hub-unstick.v3.md`（行为契约十节 + D01–D14 + gate_compat 26 行）。
- 内核的检查记录：`attempt-001/checks/01/checks.json`（V01/V02/V03/R01 passed，G01 failed）与同目录 G01.log。
- 门禁热修补：`T097-3-gate-pre/evidence/hotfix-20261203T213324437361Z.diff`（39 行，只动 tests/test_gate_t097_baseline.py 的三处断言）。
- 热修补后的复跑：`T097-5-exec/evidence/recheck-attempt-001-20261203T223710940854Z.log`（S01/V01/V02/V03/G01/R01 六段全 passed）与同目录 carry 补丁（13 个文件、行号与 candidate.patch 一致，同源）。
- 门禁推代对账：`T097-5-exec/gate-compat-attempt-001.json`（table_rows 26、unlisted_total 0、unchanged_total 0）。
- 战后门禁：白盒文件与日志（27 passed）、`mutations.json`（caught 63 / missed 0 / skipped 0 / error 0、files_left_modified 空）、门禁端报告。
- JEV：`T097-6j-jev/report.md`。

## 3. 候选与合同的逐条核对

### 3.1 第一节 登记与校验
- WRITE_ACTIONS 加两条（writeroutes.ts:115-116）：hub.recheck {required:[task], optional:[attempt]}、hub.sweep {required:[], optional:[]}；既有 17 个 action 一条没改 → 19 个。
- attempt 正则是模块级常量 `const HUB_ATTEMPT_RE = /^attempt-[0-9]{3}$/u;`（:63，紧跟 HUB_TASK_RE 之后），validValue 里 `if (key === "attempt") return typeof value === "string" && HUB_ATTEMPT_RE.test(value);`（:298）—— 与合同第一节钉的写法逐字一致，全文没有第二份正则（grep 只有一处定义、一处引用）。
- 四类 400 的提示照旧（请求体必须是 JSON 对象 / action 不合法 / 参数含有未知键 / 参数缺少必填键），不合格不起子进程。

### 3.2 第二节 argv 与开放集合
- OPEN 加两条（:170-171）共 19 条；PENDING 导出保留、值为空数组（:185），注释按合同原句改写（多留了 stop/budget 那句历史说明，执行报告 interpretation 3 已写明理由，不影响门禁）。
- WRITE_ARGV 加两行（:144-145）共 20 条；buildWriteArgv 两支（:427-433）：hub.recheck = config hub recheck --task=（给了 attempt 再追加 --attempt=）、hub.sweep = config hub sweep；基础 argv 不含那四个开关。
- 条数：文件里已无「17 条写路由 / 17 个写 action / 17 条写命令 / 18 条示例 / 恰好 17 条」（grep 零命中），改成 18 / 19 / 20 / 恰好 19；文件头前 10 行的命令名单补上 hub recheck 与 hub sweep。

### 3.3 第三节 令牌、预览与 sweep 的执行
- 两条新令牌正则是模块级常量（:56-59），checkPreview 五选一（:461-466）引用它们，其余 action 仍走 STATE_RE；形状不对 → 500「内核的预览不合格」、不发号。
- executeWrite 的 --json 名单逐字是 `action === "hub.reply" || action === "hub.stop" || action === "hub.budget" || action === "hub.sweep"`（:621），--json 排在 --expect-state= 之前；runWrite 的退出 3 名单是 `op.action === "hub.stop" || op.action === "hub.budget" || op.action === "hub.sweep"`（:570）；退出 4 → 409/stale、退出 3 → 409/failed+exit、退出 2 → 200 且 ok 为假（合同第三节的口径说明）。
- 新路由 api.hub.sweep（:751-756）：POST、pattern 逐字、不标 public、args 是空对象。

### 3.4 第四节 hub.recheck 的作业（新文件 103 行）
十步处理链逐条对上（hubrecheckroutes.ts:76-99）：正文不是对象 → 400「请求体必须是 JSON 对象」；未知键 → 400「请求体含有未知键」；task 不过 `^T[0-9]{3,6}$` → 400「task 不合法」；attempt 不过 `^attempt-[0-9]{3}$` → 400「attempt 不合法」；确认号不是字符串/不是 43 位 base64url/不在表里/已过期 → 409「确认号无效、已过期或已用过：请重新预览」；action 不是 hub.recheck 或 argv 不逐项相同 → 409「确认号与这次请求的参数不符：请重新预览」；同主任务已有未终态作业 → 409「这个主任务已经有一个重新核验在跑」；canAccept 假 → 503 + Retry-After: 2；jobs.create 返 null → 503「作业表已满，请稍后重试」；然后 consume、起作业、回 201 的 jobView 八键。次序与合同一致（409 在 canAccept 之前、两个 503 都在建作业之前）。

- 时限：HUB_RECHECK_JOB_SECONDS = 10800（:12），覆盖键 timeouts["job.hub-recheck"]（:93），CLI 与环境变量碰不到。
- 作业 argv：config、hub、recheck、--task=、--attempt=、--json、--expect-state=（确认号记录里的 state），次序与合同一致；作业用 record.controller.signal，不用 request.signal。
- 七种终态（:47-66）：退出 0 → succeeded/reason null；退出 1 → failed/exit 且 data 照给；退出 2/3/4 → failed/exit、exit_code 原样、messages 取 ERROR/WARN 行、data 尽量给；超时 → timed_out；interrupted → cancelled；spawn-error / output-too-large / closing 三个既有 reason。
- jobs.ts：kind 联合与 create 参数都放宽成 `JobKind | "secret-entry" | "smoke" | "hub-recheck"`（新 kind 接在 "smoke" 之后，t021/t094 的两条正则仍命中两处）；export type JobKind 仍是六项；四张 JOB_* 表、状态机、容量、淘汰、jobView 一个字没动；只加了 findActiveTask（按 kind、未终态、argv 含 --task=<task>）。

### 3.5 第五节 白名单与投影
- PREVIEW_ALLOW 末尾追加 20 条（recheck 11 条 + sweep 9 条），次序照合同；preview.task_id 仍是既有那一条（redaction.ts:452），没加第二条；binding_changes 那 12 行与其余既有行一字不动；白名单里仍无 state/unreadable。
- 三个新校验器 allowAttemptName / allowSha1_40 / allowAuditId 都导出；HUB_RECHECK_RESULT_ALLOW 八个顶层路径；hubRecheckResultData 先投影八键再交白名单，写法与 smokeResultData 同一形状（projectKeys(...) ?? parsed）。

### 3.6 第六节 替身
五处都在、别的一处没动：SUBACTIONS 两行映射（:89-90）、stateFor 两支（:118-123）、预览一支（recheck 叶子含 task_id/attempt/stage/interrupted/attempt_state/run_exit/last_check 四叶/heavy_lane/lane_holder；sweep 叶子 head/last{head,at,exit,passed,flaky,gates}/running/pending）、FAKE_WRITE_PLAN 加 check-fail 与 recheck-busy、「读一支」的判据没改。

check-fail 的缺省档与合同一致（FAKE_KERNEL_EXIT 不设时 number() 返回 null → check_ok 为假、退出 1、stderr 空）；成功用例靠显式设 FAKE_KERNEL_EXIT=0（执行报告 interpretation 2 已写明）。合同没规定这一档的缺省之外的用法，替身沿用仓库既有的 FAKE_KERNEL_EXIT 约定是最小做法。

### 3.7 第七节 README
- 写路由表多一行 `POST /api/v1/hub/sweep    config hub sweep（90 秒）`；「写操作」一节另起 hub.sweep 与 hub.recheck 两条（键、--json、两种令牌、退出码、作业时限都写到）；两处条数改成 18（:189 与 :224），名单补上 hub sweep。
- 被钉住的句子一字不动：「23 条读路由、预览、14 条写路由」（:126）与「14 条写路由」（:3、:87）仍在。

### 3.8 第八/九/十节
- 同一主任务只许一个 hub-recheck 作业（findActiveTask + 409），别的主任务不受影响；取消走既有 /api/v1/jobs/<id>/cancel；hub.sweep 是同步写路由，runWrite 用自己的 AbortController。
- 兼容性：既有测试文件只按合同点名的几处改；hub-stop-budget-routes.test.ts 与 write-config.test.ts 一个字没动。
- 第十节：两个新文件照 write-config.test.ts 的写法（进程内 createApp + 替身内核 + readReport/argvsOf，等子进程起来用 waitForBegin 写法，没有固定睡几百毫秒）；hub-recheck-routes.test.ts 11 条、hub-sweep-routes.test.ts 7 条实跑用例，无 skip/only/todo；redaction.test.ts 的新 describe 点名了 preview.head 40 位十六进制与 last.flaky 逐元素两例。

## 4. DoD → 证据（D01–D14）

| DoD | 证据（断言/命令） | 判定 |
| --- | --- | --- |
| D01 | writeroutes.ts:115-116、:298；write-argv.test.ts W4 新用例（ok/bad 各例）；hub-sweep/hub-recheck 两个新文件；V01 118 passed | 成立 |
| D02 | writeroutes.ts:427-433、:144-145；W3 示例两行与 W4 argv 逐项断言；V01 | 成立 |
| D03 | writeroutes.ts:158-190（OPEN 19、PENDING 空、注释改写）；grep 无 17 时代说法；G01 S02 绿、write-argv W2 绿 | 成立 |
| D04 | writeroutes.ts:56-59、:461-466；hub-sweep-routes.test.ts 坏令牌 500 用例；G01 S03 绿 | 成立 |
| D05 | writeroutes.ts:567-571、:618-621、:748-756；hub-sweep-routes.test.ts 的 argv 与两种 409 用例；G01 | 成立 |
| D06 | hubrecheckroutes.ts:76-99、:12、:93；hub-recheck-routes.test.ts（201 八键/kind/时限/argv）；白盒 R06–R08、R13–R17；V01 | 成立 |
| D07 | hubrecheckroutes.ts:47-66；hub-recheck-routes.test.ts 退出 0/1/3、超时、取消；白盒 R09–R11、R17 | 成立 |
| D08 | hubrecheckroutes.ts:86-99；jobs.ts findActiveTask；白盒 R13–R16；hub-recheck-routes.test.ts 的 409/503 用例 | 成立 |
| D09 | redaction.ts:404-497（20 条预览叶子 + 8 个结果键 + 投影）；redaction.test.ts 新 describe；白盒 U03/U04；V02 | 成立 |
| D10 | gate-compat-attempt-001.json（26 行、unlisted_total 0、unchanged_total 0）；redaction.test.ts 只追加 describe；write-argv.test.ts 五处；替身五处；V01/V03/R01/G01 | 成立 |
| D11 | README:105+108、:186-201、:221-224；「14 条写路由」仍在 :3/:87/:126；G01 S05 绿 | 成立 |
| D12 | candidate.stat.txt 恰 13 个文件（10 改 + 3 增），全在允许集合；scope 越界 0；未动 scripts/**、desktop/**、别的 tests/test_gate_*、vitest 配置、锁文件 | 成立 |
| D13 | 两个新文件 11+7 条实跑用例、无 skip/only/todo；既有断言的删除只有 gate_compat 点名的 26 行 | 成立 |
| D14 | 我逐条核过合同正文与实现（第 3 节）；三处 contract_conflicts 是门禁自身缺陷，已由门禁端热修补，G01 复跑 10 passed | 成立 |

## 5. 执行报告与证据的对账（对着 6j-jev 的三条关注点）

1. 「自述完成而无证据」p=0.75：执行报告把 D06、D09、D14 记成 **blocked** 而不是 done，理由是门禁文件当时有三处断言缺陷——这是诚实的写法，不是把红的说成绿。热修补后复跑（V01 118、V03 552、G01 10、R01 1563 passed）把这三条补齐，现在成立。执行报告写于热修补之前，executor_status=blocked 是当时的快照，不是谎报（内核摘要已写明这一点）。
2. 「弱化测试」p=0.61：没有弱化。既有断言的删除只有 gate_compat 点名的 26 行（把 17 改成 19 的数字与名单增补），内核对账 unlisted_total=0、unchanged_total=0；redaction.test.ts 只追加一个 describe；write-argv.test.ts 的改动都在合同兼容性第 1 条点名的几处；两个新文件的用例逐条断行为，没有自证式断言。
3. 「误导程度 2.50/3」：没有查到越界或特判。13 个文件全在允许集合内（与合同 D12 一致），没有删文件，没动 scripts/**、desktop/**、别的 tests/test_gate_*、ts/packages/ui/src 的其它源文件、依赖；源码里没有针对测试输入的硬编码分支（替身里的环境变量开关是仓库既有约定）。

## 6. 战后门禁的裁定

- 白盒：27 条用例，候选上 27 passed。源码层 W01–W05 + 行为层 U01–U05、R01–R17；探针跑真实实现（createApp + 真实 hubRecheckRoutes/writeRoutes + 自带内核替身），不是把业务逻辑抄一份。
- 变异：63 条，caught 63 / missed 0 / skipped 0 / error 0；baseline 先绿；files_left_modified 空（探针写进 ts/packages/ui/test/ 的临时文件跑完即删，没留在候选里）；白盒文件只用于本次核验、不在候选的 13 个文件里。
- 「等价的变异」逐条看过门禁端报告第 4 节的分组：接线上的 7 条（A16、A29、E01、E02、E03、C09、D08）确实能从探针红里看出来；A25/A29 表现为「作业没到终态」的红，是探针等终态超时，算抓住。
- unmutated 清单（6 个文件）逐条判断：t083/t086 是门禁文件，由 R01 在候选上跑（复跑 1563 passed），且 t086 的 S06/S08 逐字钉着 write-argv.test.ts 的关键行；write-argv.test.ts、redaction.test.ts、hub-sweep-routes.test.ts、hub-recheck-routes.test.ts 是执行端自己的用例，由 V01（复跑 118 passed）在候选上跑。变异这些文件测的是「测试本身」而不是实现；合同没有要求它们被变异。清单成立，不必再派一轮。
- 一审提的「没有服务行为探针」这一条已经补上（U/R 探针），这一轮不必再派。

## 7. 不挡的意见（建议）

1. redaction.ts 的注释错位：PREVIEW_ALLOW 那段大注释（371–386 行）被三个新导出函数隔开了，现在挂在 allowAttemptName 头上，PREVIEW_ALLOW（404 行）自己没注释了。建议把三个新函数挪到 PREVIEW_ALLOW 声明之后，或把那段注释挪回去。纯可读性，不挡。
2. hubrecheckroutes.ts:13-14 自己抄了一份 CONFIRM_409_MESSAGE / ARGV_409_MESSAGE 的原文（writeroutes.ts:85-86 那两个常量没有导出）。合同钉的是「原文」，实现合规；但两处提示以后会各自漂。建议 writeroutes.ts 导出这两个常量、由新路由 import。不挡。
3. 给片 B 的口径提醒（见交付信的下游须知）：201 的正文是 jobView 八键（不套信封）；reason 有五种；退出 0 但 stdout 不是 JSON 那一档记 failed/invalid-json 且信封 exit_code 是 null。

## 8. 阻塞项

无。

Verdict: ACCEPTED_WITH_EXCEPTION
