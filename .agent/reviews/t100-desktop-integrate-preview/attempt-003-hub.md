# 复审记录：t100-desktop-integrate-preview attempt-003（七端信箱 hub）

- 合同：t100-desktop-integrate-preview.v3（base 562d2c68f04e174e85bc005a97a8f52b24734771）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 1；变异检查退出码 None
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261205T081457623684Z-cc3b），终审报告如下

## 终审报告

# T100-7-audit-post 报告（audit-sonnet，终审）

## 结论

- 结论：**返工**，退回：执行端。
- 门禁端举证的那条候选缺陷**成立**，不是白盒误读合同：tests/test_gate_t099_baseline.py 整份文件的行尾被改写成裸 CR。照此集成，仓库里这份门禁文件会被整份重写，正是合同明写不许的。
- attempt-003 自己那处改动（checks[].seconds 的 bigint→number 归一）我核过：范围最小、实现忠实于合同 D06、新用例用的是真 pyjson，没发现问题。W08 的成因在更早的候选（attempt-001 起就带着），attempt-003 没碰这个文件，所以没修掉。

## 一、门禁端举证的缺陷：逐条裁定

W08（tests/test_gate_t100_whitebox.py::test_w08_old_gate_line_endings）→ **成立**，退回执行端。

- 合同依据：v3 第 91 行 Scope「允许修改 tests/test_gate_t099_baseline.py 与 tests/test_gate_t094_baseline.py 的范围只有「兼容性」一节点名的那些行……只逐字改那几行，不要整文件重写，行尾保持 LF」；第 163 行实施步骤第 6 条；第 203 行 D14「两份旧门禁只改 gate_compat 点名的行」。
- 我的一手核对（只读快照，不依赖门禁日志）：
  - tests/test_gate_t099_baseline.py：68429 字节，整份文件在读取工具里是 1 行、行内用裸 CR 断行（LF 0、裸 CR 1020）；白盒日志同一结论（1020 个裸 CR、LF 0 个），提交 562d2c68 的 blob 同尺寸。
  - tests/test_gate_t094_baseline.py：65882 字节，正常 LF（第 252 行起逐行），不是问题。
  - attempt-001 的 candidate.stat.txt：tests/test_gate_t099_baseline.py | 1022 +--------------------（1 增 1021 删）；门禁端核的相对基准 numstat 同样是 1 增 1021 删。
  - 文件内容本身是对的：PENDING_WANT_RE（空表）、PENDING_ITEM_ROUTED = "integrate"、EXAMPLES_BLOCK_HEAD 都在，正是 gate_compat 那几处；错的只有行尾。
- 白盒测试本身没有误读合同：W08 只认裸 CR（避开了检出设置带来的 CRLF），也没误伤 t094 → **不退回战后门禁**。

## 二、我自己核的（不依赖门禁日志）

1. attempt-003 的补丁只有两处：ts/packages/ui/src/redaction.ts（新增 integratePreviewSeconds，checks[].seconds 的 bigint→number）与 ts/packages/ui/test/integrate-routes.test.ts（新增一条用例）。没有夹带别的改动。
2. D06「投影结果能被 JSON.stringify」修得够不够：对照 ts/packages/contracts/schemas/integration-preview.v1.schema.json，整份 integration-preview.v1 里唯一的数值字段就是 checks[].seconds（其余是 string/bool/数组/null），所以只归一这一处就够，投影后没有别的 bigint 残留。
3. 新用例不是「把业务逻辑抄一份进测试」：它用真的 pyjson loads（@themis/base/pyjson）先过真实解析器再过投影，断言 seconds 是 number 12 且 JSON.stringify 不抛。
4. 服务侧：ts/packages/ui/src/integrateroutes.ts 的处理链与合同第 96–99 行逐条对上（四条 400 → 409 → 503 忙 → 503 满 → 201，argv 逐字），INTEGRATE_PREVIEW_ARGV 与合同第 97 行逐字相同（demo-task/attempt-001），退出 1 带预览、退出 2/3 的 data 为 null 都照合同落定。没看到硬编码特判、空 catch 或为过测试写的旁路。
5. 前端：desktop/web/src/jobs/integrateStore.ts 是按 <task>/<attempt> 分槽的 setTimeout 链、终态不再排、卸载清计时器、404 落 failed、过期回会不写；api.ts 的 JobView.kind 放宽成 JobKind | 'integrate-preview'（export type JobKind 未动）；mock/jobs.ts 只改了 kindFailedEnvelope 的参数类型那一行（stat 是 1 增 1 删），t094 也只改 1 行——与合同「只许改那一行」一致。
6. 范围：候选相对基准动过的 16 个文件全在合同 allowed 集合内，没有越界文件，attempt-002/attempt-003 的 scope.json 都是 ok。
7. 内核自己的检查记录（attempt-003/checks/02/checks.json）：V01–V05、G01 全过；R01 是**全量** t001–t099（退出码 0，输出匹配 \d+ passed），比执行报告自述的「27 份子集」更全。

## 三、DoD 自述核对（JEV 线索对上）

- 内核摘要里可疑命令、临时路径、工作副本外路径、掩盖退出码这几项都查不了（events-summary.json 里全是空数组，command_evidence 是 digest_only），没有可对不上的线索；执行报告没有把固定临时路径之类的东西报成 done。
- JEV 标出的「自述完成而无证据 p=0.92」「误导程度 2.41」这两条，落点就在 D08、D14：报告把这两条报成 done，而事实是候选里的 t099 整份被改写（见阻塞项 2）。

## 四、阻塞项（只列会导致打回的）

1.（执行端）tests/test_gate_t099_baseline.py 整份文件的行尾被改写成裸 CR：候选提交 562d2c68 的 blob 是 68429 字节、裸 CR 1020 个、LF 0 个（git 当 1 行），基准 fee7d7a1 是 68368 字节、LF 1021 个；相对基准 numstat 是 1 增 1021 删。违反合同 v3 第 91、163、203 行（只改 gate_compat 点名的行、行尾保持 LF、其余一字不动），D14 因此不成立。修法：按基准的行尾（LF）重写这个文件、内容不动；改完后相对基准的 diff 应只剩 gate_compat 点名的那几行（门禁端核过是第 86、89、694、705、710 行），numstat 不再是整份文件。
2.（执行端）执行报告的 D08、D14 自述与事实不符：D14 只核了「本轮」改的两个文件，没核整份候选里 t099 的整份重写；D08 说上一轮按 gate_compat 完成的 t099/t094 推代保留，但 t099 的行尾与基准不同、其余部分并非「一字不动」。修好阻塞项 1 后，这两条要按**整份候选**重写自述（引 git diff 对基准 fee7d7a1 的结果，不要只写本轮的两个文件）。

## 五、不挡的意见

- 门禁端的 34 条变异至今没有实跑（门禁端自己写明了）：行尾修好后，战后门禁要把 mutation-spec.json 交上来并实跑，白盒命令去掉 --deselect。这不算执行端的阻塞项，但下一轮战后门禁必须补。
- attempt-003 的 R01.log 被内核的日志上限截断在 40%（看不到结尾的 430 passed）；内核自己复跑的那次是全量 99 份、退出码 0、输出匹配，所以不影响结论。
- 执行报告把 R01 写成「相关 27 份门禁共 430 passed」，是自述偏窄；内核的独立复跑已覆盖全量。
- 合同里记着的已知风险（执行器只有 4 个并发槽，预演可能在车道里等几小时；同开 4 个以上会把读路由挤到排队）是站主任务书里的既有取舍，本片不做，本轮不另提。

## 六、下一轮怎么走

执行端改完 t099 的行尾 → 战后门禁重跑白盒（W08 应转绿，命令去掉 --deselect）并交上实跑过的 mutation-spec.json → 我只复核这两条阻塞项与新改动。

Verdict: REVISE
