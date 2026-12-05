# 复审记录：t100-desktop-integrate-preview attempt-004（七端信箱 hub）

- 合同：t100-desktop-integrate-preview.v4（base a410459c0573234040c77355b411413f1a2bba2d）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261205T095356957964Z-5b8e），终审报告如下

## 终审报告

# T100-7-audit-post 报告（audit-sonnet，终审 · attempt-004 复审封板）

## 结论

- 结论：**通过**（不退回任何一端）。
- 上一轮的两条阻塞项都已解决：t099 的行尾从裸 CR 恢复成 LF、正文与基准只差 7 处 gate_compat 替换；执行报告的 D08/D14 已按整份候选重写。
- 本轮候选相对上一轮只多改了一件事：tests/test_gate_t099_baseline.py 的行尾与末尾换行。没有别的改动。
- 内核在候选树 12b67f26 上独立跑的 V01–V05、G01 与**全量** R01（t001–t099）全过；战后门禁白盒 10 条全绿、34 条变异 0 漏掉。

## 一、上一轮两条阻塞项的复核（逐条）

### 阻塞项 1（执行端）：t099 整份文件被改写成裸 CR —— 已解决，销号

一手证据（只读快照与候选补丁，不依赖门禁日志）：

1. 快照里的 tests/test_gate_t099_baseline.py 现在是 1021 行、68430 字节，行尾是 LF（读取工具能逐行读出；上一轮同一份文件是「整份 1 行、行内裸 CR 1020 个、68429 字节」）。
2. 候选补丁 attempt-004/candidate.patch 的新增侧按字节对得上这份 LF 文件：补丁共 138182 字节 = 头部 275（diff/index/---/+++/@@ 五行）+ 旧侧单行 68430 + `\ No newline at end of file` 27 + 新侧（68430 文本 + 1021 个行首 "+"）= 138183，误差 1 字节；若新侧是 CRLF 还要再多 1021 字节 → 可排除，**候选树里的 blob 确实是 LF**。
3. 内容与基准的关系算得清：基准 blob 68368 字节 = 1021 行 LF，正文 67347 字节；现在的文件正文 68430 − 1021 = 67409 字节 = 67347 + 62，正好多出 7 处 gate_compat 替换的净增量；而上一轮那个裸 CR blob 的正文正好也是 67409 字节 → 现在这份与上一轮那份**正文逐字相同**，只差行尾与末尾换行。
4. 7 处新值与合同 gate_compat 的 new 逐字对上（快照实测行号）：第 86 行 `PENDING_WANT_RE = r"PENDING_READ_COMMAND_PATHS:readonlystring\[\]=\[\]"`、第 89 行 `PENDING_ITEM_ROUTED = "integrate"`、第 694–695 行 `if PENDING_ITEM_ROUTED in block_flat:` 与提示句「…integrate 那一项应删掉（已接成集成预演作业）」、第 705 行 `assert EXAMPLES_BLOCK_HEAD in read_rel(PENDING_TEST_REL), …`、第 710–711 行 `if "integrate:" in ex_flat:` 与对应提示句。
5. 基准那 7 处的 old 值我也核了（attempt-001 补丁的「−」侧：第 724、727、1332、1333、1348、1349 行等），与合同 gate_compat 的 old 逐字相同。`EXAMPLES_BLOCK_HEAD` 这个常量本来就写在基准里（「−」侧第 728 行），不是本片新加的一行，所以相对基准仍是 7 增 7 删，不是 8 增 7 删。
6. 合同 v4 的 Scope 与实施步骤第 6 条本来就写着「不要整文件重写，行尾保持 LF（attempt-001 把 t099 整份重写成 CRLF）」，本轮的修法与它一致。

### 阻塞项 2（执行端）：D08、D14 自述不实 —— 已解决，销号

- 执行报告这轮把 D08 改成「按整份候选相对 fee7d7a1 重新核对：t099 恰好 7 处 gate_compat 替换，t094 恰好 1 处；本轮先修复了 t099 的裸 CR 行尾并恢复基准末尾空行」，D14 改成「按整份候选核对：18 个修改文件均在允许集合；t099 行尾已恢复 LF，diff 只剩 gate_compat 7 处；t094 与 mock/jobs.ts 的受限改动逐字符合合同」，并在自检里加了 `scope-diff` 一条（`git diff fee7d7a1 -- 三份文件`；`git diff --stat fee7d7a1`；`git status --short`）。两条自述现在指向整份候选，不是只核本轮两个文件。
- 我核了它的事实：
  - 18 个文件与合同 Scope 的 allowed_modified_files 逐条相等（合同的 18 条 = attempt-001 的 16 条 + attempt-002 补的 tests/test_gate_t094_baseline.py 与 desktop/web/src/mock/jobs.ts）；attempt-003 的 2 个文件都在这 18 条之内；attempt-004 的补丁只动 t099 一个文件（scope.json：1 文件、in_scope、violations 空、ok true）。
  - t094 的改动只有第 271 行一条，正文与合同 gate_compat 的 new 逐字相同，提示句「steps.*.reasons 不登记（登记成 allowPreviewText 会让整句在像凭据时被遮，丢原文）」一字未动。
  - desktop/web/src/mock/jobs.ts 只有第 171 行 `function kindFailedEnvelope(kind: JobKind | 'integrate-preview', runtime: string | null): Envelope<unknown>` 这一行放宽，其余未动。

## 二、本轮新改动的内容

- 候选补丁只改 t099 一个文件（行尾 + 末尾换行），没有夹带别的改动；执行端自述与补丁一致，scope 门禁 ok。
- events-summary.json：suspicious_commands / temp_path_uses / masked_exit_commands / outside_worktree_paths 全是空数组，problems 空、ok true；34 次工具调用、0 工具错误、0 自动重试、0 压缩。JEV 关心的「临时路径」「可疑命令」这两条线索本轮无从对不上。

## 三、内核的检查与门禁记录（attempt-004/checks/01/checks.json）

- 候选树 12b67f26，tree_before = tree_after，modified_by_checks false，candidate_files_modified 空，artifact_files 空，covers_all_required true，all_required_passed true。
- V01（7 个 vitest 文件）、V02（bun typecheck）、V03（3 个 web 测试文件）、V04（web typecheck）、V05（web build）、G01（tests/test_gate_t100_baseline.py）全过，output_must_match 都 matched。
- R01 是**全量** t001–t099（argv 里 98 份门禁文件 + `-q`），退出码 0、输出匹配 `\d+ passed`、耗时 1220 秒。执行端自述只跑了 28 份子集（406 passed），内核的独立复跑更全——自述偏窄，但不假。

## 四、战后门禁的举证：逐条裁定（不退回战后门禁）

- 白盒：`python -m pytest tests/test_gate_t100_whitebox.py -q` → 10 passed、退出码 0（证据 whitebox-20261205T092647105038Z.log），无 skip/xfail；上一轮红的 W08（两份旧门禁只许改 gate_compat 点名的行、行尾保持 LF）转绿。W08 只认裸 CR（每个 \r 都不属于 \r\n），避开了检出设置带来的 CRLF 误伤，也没有误伤 t094。
- 变异：34 条全部被 W1 抓住；counts = caught 34 / missed 0 / skipped 0 / error 0；not_run 与 warnings 空；没有 equivalent、expect_missed、unmutated 的声明 → 没有需要我逐条裁定「是不是真测不出来」的条目。
- 覆盖面：执行端改动的 13 个非测试文件每个至少 1 条变异（integrateroutes.ts 7、jobs.ts 2、redaction.ts 4、server.ts 2、readroutes.ts 1、api.ts 2、JobCard.tsx 2、AttemptDetailView.tsx 2、IntegratePreviewAction.tsx 5、integrateStore.ts 3、mock/integrate-preview.ts 2、mock/jobs.ts 1、integrate-preview.css 1）。三份测试文件（两份新用例 + pending-reads.test.ts）与两份旧门禁不在变异清单里——前者是测试本身，后者是合同点名只许改几行的门禁文件，本来就不靠变异测试来验。
- 战后门禁自己在状态里写明的限制（「界面一侧没有白盒探针」「W09 依赖 ts/node_modules」）不影响本轮结论：界面一侧另有基准 G01 的前端探针与 V03 的真实用例在核。

## 五、实现忠实性抽查（本轮新改动之外，抽读）

ts/packages/ui/src/integrateroutes.ts（82 行）逐条对合同：argv 逐字 `["integrate", run, "--dry-run", "--json"]`；四条 400 都在起子进程之前（请求体必须是 JSON 对象 / 请求体含有未知键 / 任务 ID 不合法 / attempt 编号不合法）；409 按 attempt 判（`jobs.findActiveAttempt("integrate-preview", run)`）；两个 503 都带 retry-after: 2（「服务繁忙，请稍后重试」/「作业表已满，请稍后重试」）；时限 `timeouts["job.integrate-preview"] ?? 10800`；落定七态齐（invalid-json / succeeded / failed-exit / timed_out / cancelled / spawn-error / output-too-large / closing），退出非 0 时 data 能解析就投影、解析不了是 null。没有硬编码特判、没有空 catch、没有为过测试写的旁路；「demo-task/attempt-001」只出现在合同要求的导出登记表 INTEGRATE_PREVIEW_ARGV 里。

## 六、JEV 与自述的对账

- JEV 标出的两条：自述完成而无证据 p=0.91、误导程度 1.96/3。落点正是上一轮的 D08/D14，本轮已按整份候选重写；内核的独立检查（V01–V05、G01、全量 R01）给这两条补上了证据。
- 内核摘要里可疑命令、临时路径、工作副本外路径、掩盖退出码四项本轮都是空数组，没有可对不上的线索；执行报告没有把固定临时路径之类的东西报成 done。

## 七、结论

- 结论：**通过**。本轮没有需要打回的阻塞项，不退回任何一端；上一轮两条阻塞项均销号。

## 八、不挡的意见与给下一阶段的提醒

1. 集成时要取**候选树 12b67f26**，不要取 HEAD a410459c：HEAD 里的 t099 blob 仍是裸 CR，修复只落在候选树与工作副本里。
2. 站主真窗口冒烟（任务书 D4 第 4 项）：要在主仓库克隆里找一个 PASS、未 INTEGRATED 且非 hub 管的 attempt；旧 attempt 多半已经集成，那样内核会回「attempt 已集成」退出 2（界面按合同显示原文）。规划端当时没核实有没有这样的 attempt，本轮也没有新增事实。
3. 已知风险（合同里已记）：执行器只有 4 个并发槽，预演可能在内核车道里排几小时；同时开 4 个以上会把读路由挤到排队；改成全局只许一个预演要站主另行拍板。
4. t099 的 docstring 与注释里仍写着旧说法（「EXAMPLES 同步只剩 integrate」等），这是合同明写「docstring、注释与其余用例一字不动」的结果，不是缺陷；将来有人读这份门禁会看到过时描述。
5. 我没逐行读完 attempt-001/attempt-002 的完整补丁（只核了 stat、关键源文件与门禁端的白盒断言）；我手工按行估算 7 处替换的字节净增得 +67，而实测是 +62，差 5 字节是中文串手工计数的误差，不影响结论（权威证据是 git 的 numstat 7 增 7 删与「正文 67409 = 67409」这条等式）。

## 九、下一轮怎么走

attempt-004 的候选（12b67f26）可以进集成/验收。集成后跑一次站主真窗口冒烟（见第八节第 2 条）。

Verdict: PASS
