# 复审记录：t091-desktop-secret-verify attempt-001（七端信箱 hub）

- 合同：t091-desktop-secret-verify.v2（base be4b97292bebdb79f1bab2082341b2b2f6de828d）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 b5168430f9b3 上，合同的 required 检查（V01、V02、V03、V04、G01、R01）全部通过；全文在 .agent/mailbox/tasks/T091-5-exec/evidence/recheck-attempt-001-20261202T180512904186Z.log
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 no_opinion；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261202T181727966439Z-d11c），终审报告如下

## 终审报告

# T091-7-audit-post 终审报告（audit-sonnet，2026-12-02 UTC）

结论：通过。候选实现逐条忠实于合同 v2（服务请求体与 argv、set 投影、前端流程、前端视图、T021 兼容性四处逐行核对）；改动范围没有越界，没有删除、跳过或弱化任何既有测试；机器可证的 DoD（D01–D09）都有实跑证据且全绿。D10（站主真窗口冒烟）按合同设计只能人工做，仍未做，已写进下游须知交给站主。战后门禁标了「这条命令预期抓不住」的四条变异逐条裁定：两条声明属实（但都由另一条命令抓住），另外两条声明多余（实际两条命令都抓得住），没有覆盖缺口。

## 0. 本回合审什么

材料：合同 `.agent/plans/t091-desktop-secret-verify.v2.md`；候选补丁 `.agent/runs/t091-desktop-secret-verify/attempt-001/candidate.patch` 与候选树当前内容（快照里的三个源文件、两份新测试、secret-entry-real.test.ts）；执行概述 `summary.md`、执行报告 `executor-report.md`；内核的检查记录 `.agent/runs/.../attempt-001/checks/01/`（checks.json 与各日志）；执行端复核记录 `.agent/mailbox/tasks/T091-5-exec/evidence/`（carry patch 与 recheck 日志）；战后门禁报告、白盒测试与变异记录 `.agent/mailbox/tasks/T091-6-gate-post/`；JEV 判断 `.agent/mailbox/tasks/T091-6j-jev/report.md`；一审报告 `.agent/mailbox/tasks/T091-4-audit-pre/report.md`。

本回合只读：没有运行命令、没有装依赖、没有联网、没有改任何文件。

## 1. 时间线与「执行报告自述 vs 实际证据」的对账

JEV 提示了「自述完成而无证据 p=0.82」与「误导程度 2.80/3」，这两条主要来自执行报告写作当时的事实。逐条对账：

| 时刻 | 事件 | 证据 |
|---|---|---|
| 15:27 | 执行 attempt-001 开始 | run-started.json |
| 15:49 | 候选落盘：base be4b9729 → tree 37ebb012，补丁往返校验「是」 | candidate.json |
| 16:47–16:50 | 内核在 attempt 的 checks/01 跑：V01 0、V02 0、V03 0、V04 0、**G01 1（失败）**、R01 0（1500 passed） | checks/01/checks.json 与各日志 |
| 17:19 | 门禁端热修补门禁文件（+1 行：换回成功宿主） | T091-3-gate-pre/evidence/hotfix-….diff |
| 17:43 | 执行端把候选 carry 到复核工作区 | carry-attempt-001-….patch |
| 18:05 | 复核全量跑：S01/S02 passed；V01 500 passed（58 文件）；V02 passed；V03 1923 passed（185 文件）；V04 built in 1.40s；**G01 9 passed in 18.85s**；**R01 1500 passed in 1127.65s** | recheck-attempt-001-….log |
| 18:12–18:17 | 内核跑 mutate：23 条变异，命令 W1（四条静态用例点名）与 W2（整份白盒文件） | mutate-…/mutations.json |

- **G01 那次红是探针自身的夹具状态污染**（busy 宿主带进了「查询非 200」子场景），不是候选违背合同；一审已按热修补流程放行那 +1 行，18:05 的复核里同一个门禁文件是 9 passed。执行端没有为了让 G01 变绿去改实现，这一点做对了。
- **V01 的两个 junction 用例**：执行报告写的是 498 passed / 2 failed（低完整性令牌下 GetFileAttributesW 认得 junction 的环境差异）。内核自己在 16:47 跑的 V01 是退出码 0（500 passed），18:05 复核也是 500 passed；`static-paths.test.ts` 未被本片改动。
- **carry patch 与 candidate.patch 是同一份内容**：两者的 index blob 哈希逐个相同（e457f3d1..dea08c4a 等）、行数同为 837，只是 index 行写成缩写形式。所以 18:05 的复核跑的就是这份候选，不是别的树。
- **「自述完成而无证据」逐条对账**：D01–D09 每条都有命令与输出（见第 4 节）；D10 是执行端如实写的 not_done（不是谎报 done），仍缺人工冒烟。
- **「超出范围 p=0.53」不成立**：scope.json 的 violations 与 warnings 都是空；changes.json 是 5 个 M + 2 个 A，全在合同允许集合内；forbidden_paths（`scripts/**`、`desktop/shell/**`、既有包内测试、两份 README、锁文件、`ts/packages/ui/src/` 的其它源文件）一个没动。
- 合同 v1 → v2 只改了 Identity（plan_version 1→2、base_sha），正文逐节逐行相同（一审第 4 节已核）；本轮按 v2 审，判定口径不变。

## 2. 候选实现逐条对合同（读的是候选树当前内容，不只是补丁）

### 2.1 服务侧 `ts/packages/ui/src/secretentry.ts`

- **校验次序**（合同第一节 1–6 关）：正文非对象 → 400「请求体必须是 JSON 对象」；有 `verify` 以外的键 → 400「请求体含有未知键」；`verify` 在但不是布尔 → 400「verify 必须是布尔值」（不回显值）；凭据名不合法 → 400；执行器收不了 → 503 + Retry-After: 2；作业表满 → 503 + Retry-After: 2。顺序与合同逐条一致，未起子进程、未建作业（拒绝用例都断言 `begins(report)` 为空、作业表为空）。
- **argv**：`entryArgv(name, verify)` 在六项末尾追加 `--verify`；`SECRET_ENTRY_ARGV` 六项逐字未动，新增 `SECRET_ENTRY_VERIFY_ARGV` 为七项（`[...SECRET_ENTRY_ARGV, --verify]`），上限常量 `SECRET_ENTRY_VERIFY_TEXT_MAX = 500` 已导出。五个时限常量、握手、重查、状态机、地址不外泄那五处搜索一字未动。
- **投影**：`projectSet(parsed, verify)` 只在验证作业（按服务自己建的 argv 末尾是不是 `--verify` 判定）额外放行 `verified`（true/false/null 才留）、`verify_note`/`verify_error`（非空字符串且长度 ≤ 500 才留，长度按 UTF-16 码元）；键序 name、stored、backend、error、verified、verify_note、verify_error；非验证作业三个键一个都不出现（既有包内用例「verified 不在 set 里」照旧成立）。
- **没有为过测试而写的特判**：实现里没有硬编码常量、没有偏移量、没有按场景分叉；`projectSet` 与 `verifyLine` 都是按合同规则直接写的。

### 2.2 前端流程 `desktop/web/src/pages/readonly2/secrets-entry.ts`

- 签名 `runSecretEntry(name: string, signal?: AbortSignal, verify?: boolean)`；建作业正文 `verify === true ? {verify:true} : {}`（不勾时逐字是零键空对象）；时限 30/15 秒、轮询 1000 毫秒、取消息规则与九句固定文案一字未改。
- `SecretEntryOutcome` 新增可选字段 `verifyLine?: string`，**只有**「本次带了 verify 且终态是 succeeded」时才出现；其余情形（没带 verify、failed、cancelled、timed_out、error）该键不出现（不是 null、不是空串）。
- `verifyLine` 算法逐支核对：`verified === true` → 「验证通过」；`=== false` → 有非空字符串 `verify_error` 则「验证没过：」+原文，否则「验证没过」；其余（null / 键缺失 / 类型不对）→ 有非空字符串 `verify_note` 则「没有验证：」+原文，否则「没有验证」；`data` 或 `set` 不是对象按拿不到合法 verified 处理；说明文字不截断。全部与合同第三节一致。

### 2.3 前端视图 `desktop/web/src/pages/readonly2/secrets-SecretsView.tsx`

- 用 `../../components` 导出的现成 `Checkbox`（没有自己造控件）；位置在 Table 之后、InfoNote 之前，裹一个不带 class 的普通 `div`，没有新加 `<section>`。
- 只在 `canStartSecretEntry()` 为真时渲染（夹具模式与宿主没有凭据窗口能力时界面与今天逐字相同）。
- 可见文字（也是无障碍名称）逐字：「下一次录入存完验证一次（会联网、会花一点钱，只对决策端的凭据有效）」；缺省不勾；勾选状态只在组件 state 里（没有 localStorage / sessionStorage / cookie）；开始一次录入时取当前值并立刻复位；录入中 `disabled`；把值传给 `runSecretEntry(name, ctrl.signal, verify)`。
- 结果行：在该行操作格里「已保存」那个 `span` **之后**渲染 `<div>{result.verifyLine}</div>`，不加 class、不写 role、不用内联 style、不加 CSS 文件；没勾、没成功或失败时都不渲染。四种按钮形态、`disabledReason` 三句、卸载发停止信号、终态后调一次 `reload?.()`、ExternalLinkIcon 14 全部照旧。
- diff 逐 hunk 看过：按钮、reload、`shortResult`、`disabledReason` 一行没动。

### 2.4 T021 兼容性改动（合同第七节，逐行核对）

候选对 `tests/test_gate_t021_baseline.py` 只有 4 个 hunk，全在合同点名的位置：

1. 第 386 行附近：`for bad in ("--verify", "--tty"):` → `for bad in ("--tty",):`，并紧跟一条正向断言 `--verify` 必须出现在 `secretentry.ts`（strip 注释后的真代码里）。没有把「不许出现」改成「不许出现在别处」之类的放宽。
2. 第 420 行附近：`if "verified" in code:` → 三条带引号的键 `verified` / `verify_note` / `verify_error` 都要出现。
3. 只改文字三处：docstring 的「（六项、无 --verify/--tty）」→「（六项、无 --tty；另有七项的验证样例）」；docstring 的「set 白名单投影（无 verified）」→「set 白名单投影（验证作业多三个键）」；ASSUMPTIONS 里「set 投影丢 verified」那一条改成描述新规则，且仍写明「键数随内核是否报错而变，不写死恰好三个键」。判据一个没动。
4. 文件其余内容一个字不动（4 个 hunk 之外无改动）。

R01 在候选上 1500 passed，说明既有过渡断言一条没被推翻（T070 的 S01–S05 与三份探针、T010 的夹具断言、T026 的地址正则、T014 的 ExternalLinkIcon 14、`readonly2-static.test.ts` 的源码守卫）。

### 2.5 新增与追加的测试（第五节 1–7 / 1–6 条覆盖）

- `ts/packages/ui/test/secret-entry-verify.test.ts`（新，7 个用例）：两个 argv 登记表逐字、实际 argv 六项/七项对照；`{verify:false}` 与 `{}` 的 argv/command/data.set 全等；五种非布尔 verify 回 400 且不起子进程；未知键优先（含 `{"verify":"yes","x":1}`）；四种 stdout 的键集合与键序逐字核对（多余键不外泄）；长度与类型边界（500 留、501 丢、空串丢、非字符串丢、250 个 emoji 留 / 251 个丢）；非验证作业三个键一个都不放行。
- `ts/packages/ui/test/secret-entry-real.test.ts`（**只追加**一个用例，既有断言一条不改）：临时仓库 + 临时 XDG 录 `THEMIS_UI_TEST_` 名字，断言 succeeded、`set.verified` 为 null、`set.verify_note` 含名字与「没有探测」、`command` 以 `--verify` 结尾、`verify_error` 不在 set 里，并核对临时凭据库里的值。这条在 18:05 的 V01 里真跑绿（`secret-entry-real.test.ts` 2 tests passed，新增那条 1924ms）。
- `desktop/web/tests/secrets-entry-verify.test.tsx`（新，10 个用例）：缺省不勾与文字逐字、位置与父 div 无 class 且不在 section 里、夹具模式与无宿主时没有复选框、勾了发 `{verify:true}` 与不勾发 `{}`、开始后复位与录入中禁用、三种结果文案与两种兜底、data/set 不是对象的处理、失败/取消/超时/非 201/查询非 200 时 outcome 仍只有两键、结果行是「已保存」之后的 div（无 class/role/style）、不勾或失败不显示、卸载重挂仍不勾。
- 三个测试文件都没有 skip / only / todo；没有把业务逻辑抄一份进测试（断言都打在真实实现上）。

## 3. 战后门禁的产物逐条复核

- 白盒测试在候选上 8 passed（11.69s）。变异 23 条：服务 10（argv 追加、路由不传 verify、未知键不拒、非布尔不拒、两关对调、null 不投影、空串放行、500 丢、不按自己 argv 判作业、键序对调）、流程 5（正文恒 {}、终态不传 verify、verified:false 分支去掉、succeeded 一律带 verifyLine、空串 note 当有说明）、视图 6（去掉 Checkbox 引入、不复位、不传勾选值、不禁用、用 span 代替 div、不看 canStartSecretEntry）、T021 两条。每条 old/new 我都对过源码，是等价的破坏性改写，没有把实现改成另一种仍正确的写法。
- 结果：W1 抓到 21 条、漏 2 条；W2 抓到 23 条、漏 0 条；`unexpected_missed` 为空；`files_left_modified` 为空（变异后源码都复原了）。
- **门禁端标了「预期抓不住」的四条，裁定如下**：
  - **E03（verified:false 那一支去掉，W1 预期漏）**：属实。W1 是四条静态接线检查，源码里「验证没过：」字面量仍在，静态判据看不出分支被废；实测 W1 漏、W2 抓到（运行时流程探针给出「没有验证」而不是「验证没过：」）。已被抓住，无缺口。
  - **E05（空串的 verify_note 当有说明，W1 预期漏）**：属实。同理，静态看不出 `: null` 变成 `: ''`；实测 W1 漏、W2 抓到（兜底句「没有验证」变成「没有验证：」）。已被抓住，无缺口。
  - **T01（t021 的 `--verify` 正向断言去掉，W2 预期漏）**：**声明多余**。W2 是整份白盒文件，包含 W4（t021 兼容性静态检查），实测 W1 与 W2 **都**抓到，mutations.json 里这条的 `unexpected` 记的就是 W2。是清单写错了方向，不是覆盖缺口。
  - **T02（t021 又禁起 `--verify`，W2 预期漏）**：同上，**声明多余**，W1/W2 都抓到。
  - 结论：四条里没有一条是真缺口；门禁端给每条都留了另一条能抓的命令，实际结果与声明一致或更强。
- **门禁文件能不能留在仓库里当回归测试**：我查了 `tests/test_gate_t091_baseline.py`——它只用 `git status` 做「流水线前后自比」，没有「相对基线的改动范围」「共享页面上整页没有某种元素」这类集成后必然失败的断言；「恰好」字样只出现在 argv 六项这种产品代码断言上（集成后仍成立）。可以留。
- 战后门禁的白盒测试文件与变异清单只用于本次核验，不进仓库——这一点与前几轮一致，我不把它们当回归测试提意见。

## 4. DoD → 测试 → 断言 映射表（沿用一审的表，本轮补强证据来源）

| DoD | 测试 | 断言 | 判定 | 本轮证据 |
|---|---|---|---|---|
| D01 服务认 verify；argv 七项；两个登记表 | 执行端新测试 `secret-entry-verify.test.ts`「登记表逐字」「{verify:false} 与 {} 等价」；门禁 S01 与服务探针 | `SECRET_ENTRY_ARGV` 六项 toEqual、`SECRET_ENTRY_VERIFY_ARGV` 七项 toEqual、`SECRET_ENTRY_VERIFY_TEXT_MAX` 为 500、实际 argv 与 command 六/七项逐字 | 机器可证 | V01（500 passed）＋ G01（9 passed）＋ 白盒 W01 |
| D02 非布尔回 400 且不起子进程；未知键照旧 | 新测试「verify 的非布尔值都回固定 400」「未知键优先于 verify 类型」；门禁探针一 | messages toEqual `[ERROR: verify 必须是布尔值]`、`begins(report)` 为空、`jobs.size` 为 0、未知键仍是「请求体含有未知键」、次序两两核对 | 机器可证 | V01 ＋ G01 ＋ 白盒 W01 |
| D03 验证作业多放行三键（类型/长度/键序）；非验证作业与今天逐字相同 | 新测试「四种 stdout 的键集合与键序逐字核对」「长度与类型边界」「非验证作业…一个都不放行」；门禁探针一 | 键数组逐字 toEqual；true/false/null 各一条；500 留 / 501 丢 / 空串丢 / 非字符串丢 / 字符串型 verified 丢 / 250 emoji 留 / 251 丢；非验证作业 `key in set` 为 false | 机器可证 | V01 ＋ G01 ＋ 白盒 W01 ＋ 变异 S06–S10 全被抓 |
| D04 验证永远不花钱（临时仓库上只得到 verified:null 与「没有探测」） | 执行端在 `secret-entry-real.test.ts` 追加的真内核用例（真内核、临时仓库、临时 XDG） | 作业 succeeded、`set.verified` 为 null、`set.verify_note` 含名字与「没有探测」、`verify_error` 不在 set 里、`command` 以 `--verify` 结尾、临时凭据库里的值核对 | 机器可证（真跑） | 18:05 V01：`secret-entry-real.test.ts` 2 tests passed，新增那条 1924ms |
| D05 复选框缺省不勾、文字逐字、只在能录入时渲染、开始后复位、不记状态、录入中禁用 | 执行端新前端测试「缺省不勾、文字逐字」「夹具模式与没有宿主时不渲染」「勾选请求一次就复位、进行中禁用」；门禁 S03 与视图探针 | aria-checked=false、文字 toEqual 逐字、父元素 DIV 且无 class、closest(section) 为空、位置在表后说明前、夹具/无宿主时页面里没有复选框、开始后复位 false、录入中 aria-disabled=true 且 tabindex 消失、卸载重挂仍不勾 | 机器可证 | V03（1923 passed）＋ V04 ＋ G01 ＋ 白盒 W03 |
| D06 勾了发 `{verify:true}`、不勾发 `{}`；成功后「已保存」之后多一行 div；三种文案与两种兜底；没勾/没成功不显示 | 执行端新前端测试「勾了才发 {verify:true}」「三种结果与两种兜底逐字」「带 verify 但失败、取消、超时或出错时 outcome 仍只有两键」「成功时五种文案与长说明都原样显示」；门禁 S02 与流程/视图探针 | postRaw body toEqual `{verify:true}` / 零键 `{}`、五种文案 toEqual、其余情形 `Object.keys(outcome).sort()` 恰是 `[kind, message]`、结果行 tagName DIV 且无 class/role/style 且在「已保存」span 之后、不勾或失败时没有结果行、长说明不截断 | 机器可证 | V03 ＋ G01 ＋ 白盒 W02/W03 ＋ 变异 E01–E05、V01–V06 全被抓 |
| D07 既有过渡断言一条不推翻；T021 那一处照兼容性一节逐条照实改、不放宽 | R01（t001–t090 全量）＋ 本轮逐 hunk 复核 | R01 在候选上 1500 passed；T021 只改合同点名的 2 处判据与 3 处文字，判据是「不许出现 --verify/--tty」→「只禁 --tty + --verify 必须出现」、「不许出现 verified」→「三个带引号的键必须出现」，不是放宽 | 机器证「没推翻」；「没放宽」靠本轮逐行复核（已核） | R01 1500 passed（18:05）＋ candidate.patch 的 4 个 hunk 逐行读过 |
| D08 改动都在允许集合内、没碰 forbidden_paths、依赖与锁文件不变 | 调度器的范围门禁（scope.json/changes.json）＋ 复核 | violations 与 warnings 为空；5 M + 2 A 全在允许集合；forbidden_paths 一个没动；依赖清单与锁文件不在 diff 里 | 机器可证 | scope.json、changes.json、candidate.patch 文件清单 |
| D09 没有删除、跳过或弱化既有测试；新测试是实打实的用例 | R01 ＋ V01 ＋ V03 ＋ 逐文件读 | 三份新增/追加文件里没有 skip/only/todo；`secret-entry-real.test.ts` 的既有断言一条没改（diff 是纯追加 +33 行）；既有门禁与包内测试全绿 | 机器可证 | R01 ＋ V01 ＋ V03 ＋ 补丁 diff |
| D10 站主真窗口冒烟（仓库外，人工） | 执行报告里的冒烟记录 | 无机器判据 | **只能人工审阅**；执行端如实标 not_done（被禁止启动/驱动桌面管理台），仍缺这一次人工冒烟 | 见第 5 节第 1 条 |

D01–D06、D08、D09 有机器判据且全绿；D07 的「没推翻」由 R01 证明、「没放宽」由本轮逐行复核证明；D10 按合同与任务书的设计只能人工审阅，且尚未做。

## 5. 发现（都不挡）

1. **D10 站主真窗口冒烟仍未做**（唯一未闭合的一条）。执行端被禁止启动/驱动桌面管理台，做不了；合同 D10 的证据本来就是人工记录，所以这不是执行端的失职，也不该退回执行端。已写进下游须知：站主合并前按 T091 任务书跑一次（复选框缺省不勾与文案逐字；不勾录入一个测试名、结果里没有验证行；勾选用一个与 decisions 无关的名字，只看「没有验证：…」；顺手看一眼两行结果把表格行撑高的样子）。
2. **执行报告的 blocked 状态已经过时**：G01 与 V01 在 18:05 的复核里全绿（9 passed / 500 passed），R01 也是全量 1500 passed。不要按执行报告里的 blocked 再退回执行端。
3. **门禁端的两处 expect_missed 是多余声明**：T01/T02 标 `expect_missed: [W2]`，实测 W1 与 W2 都抓到（mutations.json 的 `unexpected` 记的就是 W2）。方向写反了，不影响结论；若以后复用这份清单可以删掉那两处。
4. **变异清单是抽样，不是逐分支枚举**：没有单独为「`verified` 是字符串就丢」「说明 501 就丢」这两支各列一条变异。这两支由执行端包内新测试与门禁运行时探针覆盖（V01 500 passed 里逐字断言），不是覆盖缺口，只是变异清单没逐支列。
5. **JEV 的两条提示在证据补齐后不再成立**：「自述完成而无证据」逐条对账后只剩 D10（人工项，且执行端没谎报）；「超出范围」不成立（范围门禁 violations 为空）。

## 6. 留给下游

- 站主：合并前补 D10 的真窗口冒烟（要点见第 5 节第 1 条）。
- 协调人：本片不需要返工；候选可直接进入站主验收与合并。
- 门禁端：探针坑清单里补上「一条用例多个子场景时，换了宿主或假服务脚本的子场景结束后要显式重装宿主与脚本」；本片门禁文件以后若再改，仍走热修补并把差异交一审。
- 执行端：无需动作；若站主要补冒烟记录，只要按任务书跑一次并把记录写进报告即可。

Verdict: ACCEPTED_WITH_EXCEPTION
