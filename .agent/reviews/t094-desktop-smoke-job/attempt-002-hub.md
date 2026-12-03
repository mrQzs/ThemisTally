# 复审记录：t094-desktop-smoke-job attempt-002（七端信箱 hub）

- 合同：t094-desktop-smoke-job.v3（base f1199276f866f34739f127b148a39e1400f74b0d）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 no_opinion；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261203T063941815922Z-2cd8），终审报告如下

## 终审报告

# T094 终审（audit-sonnet）

## 结论

通过。候选（树 72732876f898de6c34341650019b72c17c80d87f = attempt-001 + attempt-002）忠实于合同 v3：没有越界、没有弱化或跳过测试、没有为过测试写的特判、没有悄悄扩大的范围。内核的必要检查全绿，战后门禁的 19 条变异全被抓住、白盒 7 条全过。没有阻塞项。

## 我核了什么（只读）

- 候选源码：ts/packages/ui/src/{smokeroutes.ts（新建）、redaction.ts、jobs.ts、server.ts}、desktop/web/src/{api.ts、jobs/jobStore.ts、jobs/JobCard.tsx、writes/SmokeAction.tsx（新建）、writes/smoke-action.css（新建）、pages/readonly1/roles-ProfilesTable.tsx、mock/smoke.ts（新建）}、测试四新一改（ts/packages/ui/test/{smoke-routes.test.ts、smoke-real.test.ts、fake-smoke-kernel.mjs}、desktop/web/tests/{smoke-action.test.tsx、smoke-api.test.ts}）、tests/test_gate_t009_baseline.py 的两处断言。
- 内核检查记录：attempt-002/checks/01/{V01,V02,V03,V04,G01,R01} 的日志与 checks.json。
- 战后门禁：T094-6-gate-post/report.md、evidence/mutate-20261203T060102037365Z/mutations.json（caught 19 / missed 0 / skipped 0）、evidence/whitebox-20261203T060059234493Z.py 的七条断言、baseline.log。
- 合同：.agent/plans/t094-desktop-smoke-job.v3.md（Behavior contract 一到十节、DoD D01–D11、兼容性一节、gate_compat）。
- 内核源码（只读核实）：scripts/pi_dispatch.py 的 cmd_smoke；ts/packages/base/src/secrets.ts 的 redactJson 路径匹配（steps.* 与 steps.*.name 的语义）。

## DoD 逐条核对

| DoD | 结论 | 我核到的证据 |
|---|---|---|
| D01 服务另建一批路由、两个 argv 登记表、七字段信封、201 八键作业 | 通过 | smokeroutes.ts 导出 smokeRoutes/SMOKE_PREVIEW_ARGV（七项，末两项 --dry-run --json）/SMOKE_RUN_ARGV（六项）；预览回 200 七字段信封（envelopeBody 手工拼七键），真跑回 201 的 jobView 八键、kind=smoke；不并进 readRoutes() 与四张表（server.ts 只并进 extraRoutes 与 kernelAnsweredRoutes，T017 的 19 条不变） |
| D02 四键校验、七类 400、不起子进程不建作业 | 通过 | validate() 顺序与七条固定提示照合同；smoke-routes.test.ts 的「七类 400」用例断言 begins() 为空且 jobs.size=0；G01 服务探针 it2 |
| D03 时限 2×timeout+120、第二个 409、取消沿用既有路由 | 通过 | seconds = SMOKE_STEP_COUNT(2)×timeout + SMOKE_MARGIN_SECONDS(120)；findActive('smoke') 非空即 409「已经有一个冒烟在跑」；取消走既有 /api/v1/jobs/<id>/cancel；smoke-routes.test.ts「第二个 smoke 409；取消 cancelled；服务侧时限 timed_out」；白盒探针 it3/it4 |
| D04 两份白名单、投影键序、workspace 只放行 null、bigint 与 number 都收、reasons 不登记 | 通过 | redaction.ts：SMOKE_PREVIEW_ALLOW 十条、SMOKE_RESULT_ALLOW 顶层十四 + steps.* 九项（无 reasons）+ workspace 末位、SMOKE_RESULT_KEYS 十六键（steps 在 workspace 前）；secrets.ts 的 allowStep 支持 *，所以 steps.*.prompt_tokens 这类逐条登记确实生效（secretKey 命中的键名不会把值整片遮掉）；smoke-routes.test.ts 断言 workspace→<redacted>、大整数 token 原样、exit_code=2→<redacted>、reasons 原文保留 |
| D05 入口位置与条件、次序 [编辑][删除][冒烟…]、确认框五行、时限为空或 0 禁用 | 通过 | roles-ProfilesTable.tsx 的操作列次序与六条入口条件逐条在；SmokeAction.tsx 的确认框五行（提供方/模型/思考档位/每步时限/notice 原文）与「请给一个时限」+ [确认] 禁用；t009 的 D08/D11 两处断言与合同新值逐字相同；G01 前端探针 it1 断言按钮恰是 [编辑][删除][冒烟…] |
| D06 确认后才起作业、进度、已用秒数、可取消、逐步结果与合计 | 通过 | stage 三段（loading/confirm/job）；JobCard kind=smoke 且 timeoutSeconds=preview.timeout×2+120；ResultRows 逐步给名称·通过/没过、reasons 原文、用时、花费/未回报、合计、workspace 非 null 写「临时目录已保留」；smoke-action.test.tsx 的 failed 也有逐步结果用例 |
| D07 每次单独确认、界面 DisabledAction + 服务端 409 | 通过 | openDialog 每次重新 loadPreview，无记忆确认；useBusyRuntime('smoke') 返回槽里的 provider/model（jobStore 的 startSmokeJob 把 runtime 记成 provider/model），别的行是 DisabledAction「正在冒烟 p/m」；服务端 409 兜底 |
| D08 既有行为照旧、只照实改 t009 两处 | 通过 | candidate.patch 里 t009 恰两个一处行 hunk，新值与合同「兼容性」一节、gate_compat 逐字相同，原值已不在；没有把「正好 N」改成「至少 N」，没有删检查；R01 1518 passed（含 t017/t021/t054–t057） |
| D09 范围 | 通过 | 全候选 17 个文件（8 改 9 增）全在 allowed_modified_files/allowed_new_files；forbidden_paths（tests/test_gate_t094_*.py 与其它门禁文件）一个没动；scope.json violations=[]；依赖与锁文件未变 |
| D10 不删不跳不弱化、真内核只跑 dry-run、不分环境 | 通过 | smoke-real.test.ts 没有 skip/only/todo、没有「缺 pi」分支、不探 pi，固定断言 ok=true、两步、max_seconds=2×timeout、notice 含会联网会花钱；内核 V01 里它真跑并通过（见下）；t009 两处是站主裁定放开的照实改，不是弱化 |
| D11 站主真窗口冒烟 | 不在本片范围 | 执行端没做也没自述做过，符合合同 |

## 候选源码复核要点（我自己读的，不只看报告）

1. 预览非零退出：attempt-002 把 data 的判定改成「退出码非 0 或解析不出 JSON 就是 null」，与合同第一节一致（attempt-001 那里是错的）。ok 仍取退出码是否为 0；真跑一侧退出码 1 时 data 照样是 smoke.v1（resultEnvelope 不看退出码），两条路的差别与合同一致。
2. 白名单顺序：SMOKE_RESULT_ALLOW 里 workspace 移到 steps.* 之后，白名单是「路径→校验器」的匹配表，顺序不影响匹配，只为与合同第三节的字面次序一致；投影键序由 SMOKE_RESULT_KEYS 决定，未动（变异 M03 被抓住，说明键序确实被测到）。
3. messages：kernelenvelope.ts 的 messagesOf 只留 ERROR/WARN 开头的行并逐行过 redactSecrets（既有函数，未改），所以「普通行不透出」是既有行为，不是本片新写的过滤。
4. 入口与入口条件：SmokeAction 拿的是 profile 的 provider/model 与 options.thinking（缺省 high），入口条件六个条款（都是字符串、非空、不是 <redacted>）逐条在；按钮平时是 Button（不是 DisabledAction），所以 page-app.test.tsx 的禁用按钮计数照旧成立（R01 + V03 绿）。
5. 没有为过测试写的特判：smokeroutes.ts 的校验与时限是通用实现；两个 argv 登记表里的 demo 值是合同明文要求的示例值；mock 桩用请求参数回填，没有按测试夹具硬编码。
6. 界面样式只用设计令牌（smoke-action.css 全是 var(--tt-*)），没有写死颜色。

## 检查与门禁记录的核对

- 内核检查（attempt-002/checks/01）：V01 退出 0，60 个测试文件、509 条测试全过（基线是 58 文件 500 条；新增 smoke-routes 8 条 + smoke-real 1 条，日志里逐条可见 ✓）；V02 tsc 退出 0；V03 1944 条全过；V04 built in；G01 10 passed（门禁的服务探针与前端探针都真跑了，一审时「前端探针没实跑过」的顾虑已消除）；R01 1518 passed。
- 战后门禁：白盒 7 条（6 静态 + 1 服务探针）全过，断言不空心（S1 逐条比对白名单路径次序与键序、S2 比对操作列源码次序与六条入口条件、S4 要求 t009 新值恰一次且原值不在、S5 要求 smoke-real 里没有 pi 分支与跳过记号）；变异 19 条 caught 19 / missed 0，改动过的七个文件都至少一条。
- 门禁端声明没有等价变异、也没有「没法变异」的文件；它说明 api.ts、jobStore.ts、JobCard.tsx、server.ts、SmokeAction.tsx、smoke-action.css 没有新写变异——这些由基准门禁（tests/test_gate_t094_baseline.py 的 S01–S06 与两份探针）与包内测试（smoke-action.test.tsx、smoke-api.test.ts）覆盖，核验环境里两份探针都真跑过，我认可这个判断。

## JEV 三条疑点的核对

1. 「自行解读合同 p=0.59」：指的是预览「ok」的两种写法。执行端在 interpretations 里列了两条并给了理由；战后门禁也发现了合同自身那句自相矛盾（退出 0 但解析不出 JSON 时，ok 该不该是 false）。候选取 ok=退出码是否为 0（合同第一节的主定义），界面两种情况都显示「内核报错」，用户可见行为一致。判为不挡。
2. 「自述完成而无证据 p=0.84」：逐条对过 DoD，每一条都有对应命令或测试（见上表）。D10 在执行报告里写的是 blocked，那是执行端自己沙箱里 PATH 没有 pi（内核退出 3），不是候选缺陷；内核的权威 V01 里 smoke-real 是绿的，19 条变异也没有一条靠它糊过去。
3. 「弱化测试 p=0.43」：本片确实删了一段代码与改了两条旧断言——删的是 smoke-real 里的「缺 pi」分支（站主 20261203T015208771688Z 明令「不分环境…去掉缺 pi 的分支…不要在用例里绕」），改的是 t009 的两条断言（站主同一封来信逐条给了原值→新值）。两处都照实改，没有放宽、没有跳过，符合合同的 DoD10 与兼容性一节。

## 不挡的意见（建议，不退回）

1. 合同的 Repository facts 说「dry-run 不起 pi…所以装没装 pi 结果一样」——内核层面不成立：scripts/pi_dispatch.py 第 9862 行 pi_cmd = resolve_pi_command() 在第 9869 行 if args.dry_run 之前（smoke_mode 的注释「在找仓库、找 pi 之前报」也没做到）。后果有两个：桌面服务进程的 PATH 里没有 pi 时，预览直接退出 3，界面停在报错、进不了确认框（真跑本来也要 pi，所以功能自洽，但站主做 D11 之前要知道）；ts 包内测试现在也需要 pi 在 PATH 才全绿（核验机有 pi，所以 V01 绿）。要不要把 resolve_pi_command 挪到 dry-run 分支之后是内核的事，scripts/** 本片禁改，建议另开一单。
2. 执行报告把 D10 写成 blocked、V01 写退出 1，那是它自己沙箱的事实；内核的权威 V01 是绿的。交差时别把这两处当成候选缺陷（已在下游须知里写明）。
3. 合同第一节「内核退出非 0 或 stdout 解析不出 JSON 时 data 是 null、ok 是 false」与同节「ok 是内核退出码是否为 0」在「退出 0 但解析不出 JSON」时互相矛盾；候选取 ok=true、data=null。界面两种都显示「内核报错」，行为一致，但后续片若要统一这句，两份探针与白盒要连带改。
4. 冒烟在跑时，本行的按钮写着「取消」，点它其实是重新打开对话框（停在 job 阶段，JobCard 里才有真的 [取消]）。取消做得到，但要两步。合同只说「本行显示 [取消]」，两种读法都说得通；站主真窗口冒烟时可以顺手看一眼是不是符合预期。
5. ts/packages/ui/test/smoke-real.test.ts 第 2 行还留着未用的 import { spawnSync }（attempt-002 删了用法没删导入）。tsc 过了、仓库没有 lint 门禁，只是死代码，下次动这个文件时顺手删掉即可。
6. 工作目录里有战后门禁的产物（仓库根的 mutation-spec.json、tests/test_gate_t094_whitebox.py）。它们不在候选树 72732876f8 里；集成时取候选树，别把工作目录整体提交。
7. 点 [确认] 到 201 回来之间，别的行还显示 [冒烟…]（忙状态看的是作业槽里的作业，槽要等回包才填上），这段时间第二个请求会被服务端 409 挡住。窄竞态、有兜底，不挡。

## 结论

通过。无阻塞项，不退回任何一端。

Verdict: PASS
