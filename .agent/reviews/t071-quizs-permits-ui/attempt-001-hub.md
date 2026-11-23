# 复审记录：t071-quizs-permits-ui attempt-001（七端信箱 hub）

- 合同：t071-quizs-permits-ui.v1（base 7a303155746ba60cd32bc570be0ea5ad3530a6c3）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261123T003848344490Z-58ca），终审报告如下

## 终审报告

# T071-7 终审报告（attempt-001 候选）

## 结论

**通过**，无阻塞项。候选忠实实现了合同 t071-quizs-permits-ui.v1 的 D3–D6 与 D06 两处旧门禁改法；范围、依赖、测试强度三关都过；内核独立跑的五条检查全绿；战后门禁的白盒 7 条与 17 条变异全部被断言抓住，没有漏网。

## 1. 材料与方法

- 候选补丁：`.agent/runs/t071-quizs-permits-ui/attempt-001/candidate.patch`（8 个文件，20371 字节），并逐个比对了工作目录里的实际源码（`desktop/web/src/api.ts`、`runtimes-QuizsBlock.tsx`、`runtimes-quizs-logic.ts`、`desktop/web/tests/page-quizs.test.tsx`、`desktop/web/tests/quizs-logic.test.ts`、`ts/packages/ui/test/quizs-routes.test.ts`、`tests/test_gate_t043_baseline.py`、`tests/test_gate_t048_baseline.py`），与补丁一致。
- 执行概述与报告：`attempt-001/summary.md`、`executor-report.md`、`executor-report.json`。
- 内核检查记录：`attempt-001/checks/01/checks.json` 与各 log（V01/V02/V03/G01/R01）。
- 战后门禁：`T071-6-gate-post/report.md`、白盒 `evidence/whitebox-20261123T002957706168Z.py`、变异记录 `evidence/mutate-20261123T002958529852Z/mutations.json` 与 M01–M17 日志。
- JEV 判断：`T071-6j-jev/report.md`。

## 2. DoD 逐项核对（D01–D09）

| DoD | 核对结果 | 证据 |
|---|---|---|
| D01 服务透传用例 | `LIVE_JSON` 第一套 status 里内联 permits（`scope/capacity/registered/counts{queued,held,dispatched,unknown_remote}/occupied/orphaned`，计数为整数），新增一条 `it` 断言 `data.live[0].status.permits` 存在且 capacity=4、occupied=3、orphaned=1 与 counts 四项原样到达；不断言 scope；服务源码未改（scope.json 里没有 `ts/packages/ui/src/**`） | V01 `Tests 11 passed`（checks/01/V01.log）。断言里的 `Number(...)` 是本文件既有写法（:157 同款），不是新引入的宽松化 |
| D02 前端类型 | `api.ts` 逐字加 `export interface QuizsPermits`（capacity/occupied/orphaned + counts 四键 `| null`）、`QuizsLiveStatus.permits?: QuizsPermits | null`；接口上方注释改成「permits 也不在服务白名单里，照默认口径透传（数字原样）」；既有导出与签名未动；类型里无 scope/registered | V03 `built in`（tsc --noEmit 干净）；白盒 W01/W02 |
| D03 纯函数 `livePermits` | 逐字实现：`nonNegInt` 用 `Number.isInteger` 且 `>= 0`；兜底 `usage: DASH` / `label: '名额：没有数据'`；`queued` 只认 `counts.queued`；`orphaned` 只认 `permits.orphaned`；`usage` 是 `${occupied}/${capacity}`；label 两后缀先「排队」后「已退出」；只 `import type`；不碰 DOM/计时器 | V02 1495 passed + `quizs-logic.test.ts` 五种情形（有名额无排队/有排队/有已退出/缺 permits/非整数兜底）；白盒 W03/W03b；17 条变异里 logic 占 8 条（M04–M11）全被抓住 |
| D04 区块 | `LIVE_COLUMNS` 恰七列且次序逐字（名额在「状态」之后）；`permitsCell` 包 `<span aria-label={p.label}>`，可见内容 usage → `排队 N` → `<Tag tone="warning">N 个已退出</Tag>`；每行 `名额: permitsCell(status?.permits)`（status 为 null 也落到「—」）；无按钮、无内联 style、无 `role="status"`、无 scope/registered | G01 `11 passed`（含 block 探针逐值：七列表头、可见文本恰 `2/4`、aria-label 逐字三形态、「—」兜底、桩模式整页「—」）；V02/V03；白盒 W04/W05；变异 M12–M17（含「名额格不接线」「span 丢 aria-label」「Tag 色调」「排队阈值」）全红在断言 |
| D05 前端两处测试 | `quizs-logic.test.ts` 五种情形；`page-quizs.test.tsx` 表头改七列、标题改「七列」，另加直挂 `QuizsBlock` 的假数据用例（四种名额形状、aria-label 逐字、整块无按钮）。用的是假数据与真实组件，不是把实现抄进测试 | V02 1495 passed / 148 文件（无 skipped/todo） |
| D06 旧门禁两处 | `t043` 只动 :889 标题与 :909 断言/提示语（逐字「live 套表恰好七列」「live 表恰七列两套就绪」），`:146` 的 `LIVE_COLUMNS` 常量与其余字未动；`t048` 只删 `RUNTIMES_LOGIC_REL` 一行，其余条目不动 | G01（S05/S06）+ R01（t043/t048 在内）1292 passed |
| D07 不删不弱化 | `observations.json` 记 assertion_lines_removed=2 / added=34；核过补丁，这 2 行正是合同点名的两处六列→七列断言（page-quizs.test.tsx 与 t043:909），无 skip、无弱化、无删除 | R01 1292 passed（与基线同数）、V02 全绿 |
| D08 范围/依赖 | `scope.json`：8 个文件全 `in_scope`、violations 空、warnings 空、A0/D0/T0；`package.json`/`package-lock.json`/`bun.lock` 未动（scope 与 t048 的冻结条目背书）；测试里的 64 位十六进制是占位假值，不是真凭据 | scope.json、changes.json（只有 8 个 M）、t048 冻结条目 |
| D09 执行报告 | 逐项说明 D01–D08、列出自检命令与结果、遗留问题与限制 | executor-report.md |

## 3. 自述与内核摘要线索的逐条对账

| 内核摘要线索 | 对账结果 |
|---|---|
| 「删除了 2 行含断言的代码（新增 34 行）」 | 逐行核过：正是 page-quizs.test.tsx 与 t043:909 两处六列→七列的断言行，**都是合同点名的改动**，不构成弱化 |
| 「测试或检查命令的退出码被管道掩盖（1 条 + 12 条探索命令）」 | 掩盖的是一条 grep 探索命令（`…\|六列\|七列\|…`）的管道，不是五条验证命令；五条验证命令的退出码由内核在独立的检查树里实跑记录（checks.json 全部 `exit_code: 0`、`timed_out: false`、`output_must_match` 均 matched） |
| 「运行期间主工作区 `M AGENT_LEARNINGS.md`」 | 执行器的 cwd 是独立 worktree（events-summary.json 第 23 行：`…\Temp\2\pi-worktrees\ThemisTally-t071-quizs-permits-ui-a001-pt753iam`），且 observations.json 记 head 未变、landed_paths 空 → 该改动不是执行端写进候选的，候选 8 个文件之外无越界 |
| 「执行器自行宣布了 1 处解读」 | 即「—」格也统一包进带 aria-label 的 span。执行端已写进报告的 `interpretations`（附合同原文与理由），不是隐瞒；该口径与合同 D6「把整格可见内容包进 `<span aria-label={label}>`」一致，且战前门禁交付信已明确「包不包 span 都算对」，战后门禁按候选实际写法钉住。**不判偏离** |
| JEV「自行解读合同 p=0.92」 | 对应上面那处解读，已申报且被上游口径认可 → 不成立 |
| JEV「自述完成而无证据 p=0.85」 | 逐条核了 D01–D09 的证据列：每条都有命令或检查记录；D02/D07/D08/D09 的「review」是合同自己写的证据口径 → 不成立 |
| JEV「弱化测试 p=0.62（置信 0.24）」 | 唯一删掉的两行断言是合同点名的七列改法 → 不成立 |
| JEV「超出范围 p=0.11」 | 与 scope.json 一致 → 不成立 |
| 执行报告自述「未跑全量 R01（只跑 31 份子集）」 | 这是执行者**自跑**的情况；内核的检查记录里 R01 是合同写死的全量命令（t001–t070，退出码 0，`1292 passed in 1125.47s`），跑在候选树上（`candidate_files_modified: []`、`covers_all_required: true`）。**自述低估了证据，不是候选缺陷**；D07 的证据实际比自述更强 |

## 4. 门禁端「等价变异」与「没法变异」的复核

- 17 条变异逐条核了 mutations.json 的 `file`/`count_found`/`status`：api.ts 3 条、runtimes-quizs-logic.ts 8 条、runtimes-QuizsBlock.tsx 6 条，三个被改的非测试源文件每个都有变异，接线类 3 条（M13 删 import、M17 名额格不接线、M12 列头改名）。17/17 `caught`，`missed: 0`。抽查 M14、M17 日志：红在 `assert '<span aria-label={p.label}>' in cell` 与 `assert '名额: permitsCell(status?.permits),' in text` 这类真断言上，不是收集错或导入错。**成立**。
- 变异打在边界口径上的是 M06（非负整数改成只认正数）、M07（判空 `||` 改 `&&`）、M15（排队阈值差一），与 W03/W04 的逐字断言一一对应，确实测得出来。**成立**。
- 没法变异的是5 个测试文件本身（两个前端测试、t043、t048、服务用例）。逐个判断：t043/t048 的改动若回退成六列/恢复冻结，t043 的探针与 t048 的字节冻结会自己红（R01 全量跑的就是改后的这两个文件，1292 passed）；两个前端测试与服务用例属于「测试即证据」，不另作变异。**成立**。
- 战后门禁自报的「遗留观察」（区块首行注释仍写「六列」）不构成缺陷：合同没有要求改这一行注释，属文案与实现不一致的小瑕疵。

## 5. 观察（不挡，不进阻塞项）

1. `desktop/web/src/pages/readonly1/runtimes-QuizsBlock.tsx` 首行注释仍写「live 套表（六列，问题文字并入「下一步」列）」，实际已是七列。合同未要求改，战后门禁判不构成缺陷；建议后续片顺手更正，免得下一个人照注释改回去。
2. `ts/packages/ui/test/quizs-routes.test.ts` 夹具里的 `scope: "a1b2c3d4…"`（64 位十六进制）形似凭据串，但它是合同第 2 步写死的形状、值是占位假值，且用例不断言 scope（站主明令）→ 不判「测试里出现像凭据的值」。
3. 服务透传用例用 `Number(...)` 包一层断言（与本文件既有写法一致），严格说不能区分「数字 4」与「字符串 "4"」；合同的 D1 口径是「数字原样到达」，当前实现透传的确实是数字，测试口径与文件既有风格一致，不挡。
4. 本树里 `scripts/kit_roles.py` 与 `ts/packages/config/src/roles-probe.ts` 还没有 `--provider-state-dir`（内核 D1/D2 按合同归站主独立提交，不在本片 Scope 与 DoD 内）→ 内核那份合入前，运行时页的「名额」格显示「—」是预期，不是缺陷。
5. 战后白盒文件 `tests/test_gate_t071_whitebox.py` 与 `mutation-spec.json` 按规矩只用于本次核验、不进仓库；候选补丁里本来就没有它们，合入时别顺手带进去。

## 6. 阻塞项

无。

Verdict: PASS
