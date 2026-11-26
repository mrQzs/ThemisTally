# 复审记录：t076-desktop-plugins-verify-models attempt-003（七端信箱 hub）

- 合同：t076-desktop-plugins-verify-models.v4（base 1d9cf766f4c716cf747748473128b5aa083a88d1）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261126T004424893925Z-0168），终审报告如下

## 终审报告

# T076-7-audit-post 终审报告（audit-sonnet；返工第 2 轮 / attempt-003）

## 结论

**通过**。上一轮的两条阻塞项都已修掉。attempt-003 只改了两个文件（`desktop/web/src/writes/ProfileModelField.tsx` 与它的用例文件），内核在固定候选树（4b834ecf）上跑的六条检查全绿，战后门禁的 116 条变异全部被抓住。没有新的阻塞项。

## 一、上一轮两条阻塞项的复核（复审封板：只看这两条与本轮新改动）

### B1 已解决

- 现在的失败判据（`ProfileModelField.tsx:74-81`）：`createError !== null` → 失败；否则 `mine !== null && terminal(mine.state) && mine.state !== 'succeeded'` → 失败。`terminal()`（`:20-22`）只认 succeeded / failed / cancelled / timed_out 四个终态，queued 与 running 不再进失败分支。
- 跑时按钮写「正在列出模型…」并禁用（`:135`；`components/Button.tsx:31` 的 `loading` 会置 `disabled`），失败文案与按钮文案不再同时出现——旧判据 `mine.state !== 'succeeded'` 正是这样同时出现的。
- 触发路径复核（与上一轮同一条）：点 [列出模型] → 替身 startJob 返回 queued → `ensureJob` 返回 queued（非终态）→ 记下 jobId → 轮询到 running → `mine.state='running'` → 不写失败文案。
- 用例补强（`writes-profile-models.test.tsx:226-241`，新 it「作业还在跑」）：断言跑时页面没有「没能列出模型」、按钮写「正在列出模型…」且 `disabled`，作业成功之后失败文案仍不出现。这条不是空心断言：替身在跑时给 `state='running'`、`envelope=null`，按旧判据会出现「没能列出模型」，此断言会红。
- 战后门禁的探针 [g-models-running] 与变异 F18（失败判据退回）、F19（成功的作业也写失败）、F29（排队不算在跑）都抓住了；内核的变异记录里 F18、F23、F30 均为 caught。

### B2 已解决

- `onSelectChange`（`:101-108`）：值是末项「手填…」（空串）→ 只 `setManual(true)` 并 return，**不调 onChange**，ProfileForm 的 `setModel` 不会被调用，model 的值原样留着；值非空 → `setManual(false)` 并 `onChange(value)`。
- `showSelect = options.length > 0 && !manual`（`:72`）→ 选「手填…」后 TextField 重新渲染（`value={model}`），手填的路没有被堵死（Goal「仍然可以手填」、D05「不把手填的路堵死」）。
- 断言从空心换成真断言（`:201-212`）：切回后控件是 `INPUT`（`tagName`）、值仍是 `stepfun/step-5-preview`、手填提示回来、预览命令仍带 `--model=stepfun/step-5-preview`；再手改成 `zz/own` 后预览带 `--model=zz/own`。被删的三行（提示出现、控件存在、下拉自身 value 为空）都是同一场景下对旧控件的断言，被对 TextField 的更严断言取代，不是放宽。
- 战后门禁的探针 [g-models-manual] 与变异 F23–F28（F23 去掉提前返回、F24 不回文本框、F25 判反、F26 下拉绕过 onSelectChange、F27 选列表项不交 onChange、F28 listed 不复位）全 caught。

## 二、本轮新改动的核对

- 范围：`scope.json` 只有两个 M（ProfileModelField.tsx、writes-profile-models.test.tsx），都在 allowed_modified_files；无新增/删除文件；依赖未动；`tests/test_gate_t076_*.py` 没碰（G01 原样 10 passed）；observations.json 记 `main_repo_changed: false`。
- 手动复盘 manual 状态的三条路径：
  1. 列出成功 → 下拉；选列表项 → 填值、手填提示消失（`:116`）。
  2. 选「手填…」→ 回文本框、值保留、提示回来；再点 [列出模型] → 新作业期间仍是文本框；作业成功且 `data.runtime` 等于当前 runtime → `listed` 变真 → `:83` 复位回下拉。与合同 Behavior contract「作业成功且 data.runtime 等于当前 runtime → … 非空 → 下拉」一致。
  3. 换 runtime → `setJobId(null)` + `setManual(false)`（`:63-65`）→ 退回文本框、值保留（既有用例 `:258` 覆盖）。
- 没有为过测试写的特判：失败判据读真实作业状态，手填处理读真实选择事件，实现里没有硬编码测试输入、没有空心异常处理。
- 没有削弱既有测试：新增 9 行断言、删 3 行旧断言（被取代），6 条用例一条没删；V01 全量 157 文件 / 1588 用例绿。

## 三、独立检查与门禁记录核对

- 内核 checks（`attempt-003/checks/01/checks.json`，候选树 4b834ecf，fresh 工作区，`modified_by_checks: false`）：V01 exit 0（157 文件 / 1588 用例）、V02 exit 0、V03 exit 0（5 文件 / 44 用例，含 plugins-verify-real 的真内核逐字段对照）、V04 exit 0、G01 exit 0（10 passed）、R01 exit 0（75 份旧门禁 **1325 passed**，1058 秒）。六条的 `output_must_match` 全部 `matched: true`，`covers_all_required: true`、`all_required_passed: true`。执行端自述「R01 只跑了 10 份（219 passed）」的缺口，由内核的 R01 全量补齐，执行端在 limitations 里如实写了。
- 战后门禁：白盒 33 条全绿；内核的变异记录（`mutate-20261126T000116872215Z/mutations.json`）baseline passed + 116 条全 `caught`，没有 equivalent / expected_missed / unmutated 条目。
- 门禁端声明的「测不出来」的一条：换 runtime 的 effect 里的 `setManual(false)` 没打变异。我核过：`manual` 只在 options 非空时影响界面，而 options 非空要求 `listed` 为真；换 runtime 后 jobId 清空、`listed` 变假，options 必为空，下次列出成功时另一条 effect 复位 manual。两条路径的可观察行为相同，属等价改动，同意不打。
- 门禁端问的第 1 点（合同步骤 10 点名的「忙于别的 runtime → 禁用并写『正在列 <id> 的模型』」用例缺）：行为在实现里（`:133` 的 `DisabledAction` 分支，reason 是「正在列 <id> 的模型」），战后门禁的白盒探针 [g-models-busy] 与静态 w10 钉过；仓库里没有对应的回归用例。裁定见下面 F1（不挡）。

## 四、JEV 三条线索的核对

- 「自行解读合同」（p=0.94）：执行报告 interpretations 两条引的是我上一轮给的改法，不是对合同含糊句子的自选读法；「新的一次列出成功 → 回到下拉」与合同 Behavior contract 一致；没有未列出的冲突。
- 「自述完成而无证据」（p=0.90）：DoD 逐条都能指到命令；内核在固定候选上独立跑了六条检查并全绿。唯一缺口是执行端没跑 R01 全量，内核的 R01 全量 1325 passed 补上，执行端如实自述。
- 「弱化测试」（p=0.54）：observations.json 记 `assertion_lines_added 9 / assertion_lines_removed 3`，逐行看过：删的三行是对旧控件（Select）的断言，被对 TextField 的更严断言取代。
- 「超出范围」（p=0.12）：scope.json `ok: true`，与之一致。

## 五、不挡的意见（建议类，不进阻塞项）

- **F1（覆盖缺口）**：合同步骤 10 点名的「忙于别的 runtime → 禁用并写『正在列 <id> 的模型』」用例仍不在 `writes-profile-models.test.tsx`（执行端 limitations 第 2 条自述）。行为在实现里（`:133`），本轮战后门禁的白盒探针 [g-models-busy] 与静态 w10 钉过，但白盒文件不进仓库，仓库里没有回归用例。裁定：不挡——返工说明限定「阻塞项以外的地方不动」，这不是删测试也不是行为错误；建议下一片（或站主指定时）补上，且要写进 `desktop/web/tests/` 里的用例，不能只留在门禁存档里。
- **F2（与合同字面的差）**：`tests/test_gate_t073_baseline.py` 的 S11 被禁清单被换成 24 系（合同第 5 条写的是「被禁的旧记号照旧」）。一审已裁定不挡（换回或留着都能过 G01 与 R01），本轮不再升级；语义上现在是禁掉刚过期的 24 系，与合同字面有差，站主要求逐字一致的话要连 t001 那样逐字钉一起处理。
- **F3（口径提醒）**：B2 的「model 的值不清空」按合同字面落在「选『手填…』那一刻」，执行端按这个读法做了；若站主的口径是「列出模型那一刻不清空手填的值」，实现与读法都无碍，站主知悉即可。
- **F4（本轮没动的既有别扭）**：`desktop/web/src/api.ts` 文件头仍写「14 个读函数」（t072 钉着），按合同不改，留给下一片连 t072 一起统一（合同端已记）。

## 六、结论

通过。无阻塞项。

Verdict: PASS
