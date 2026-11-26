# 复审记录：t076-desktop-plugins-verify-models attempt-002（七端信箱 hub）

- 合同：t076-desktop-plugins-verify-models.v3（base 969784601cbaaf2fa8d0cc066ab77a0986f6a5ec）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261125T225046559274Z-8834），终审报告如下

## 终审报告

# T076-7-audit-post 终审报告（审核端 audit-sonnet）

## 结论

**返工**，退回：执行端。

两条阻塞项都在 `desktop/web/src/writes/ProfileModelField.tsx`（模型字段），分别对应合同 D05 的两句话：跑的时候不该写「没能列出模型」；选「手填…」不该把 model 的值清空、也不该把手填的路堵死。其余部分（服务第 25 条读路由、白名单、插件页接线与失败/重试、旧门禁逐处改写、两份文档）核对下来是忠实的；必要检查在内核自己的树上全绿。

本回合只有只读工具（read / grep / find / ls），没跑命令、没碰主工作区、没改任何文件。

## 一、材料

- 合同：`.agent/plans/t076-desktop-plugins-verify-models.v3.md`
- 候选：`attempt-002/candidate.patch`（8 个文件）。整片 = attempt-001 的候选（基线 96978460）＋ attempt-002 的补丁；attempt-001 相对原基线的改动看 `T076-5-exec/evidence/carry-attempt-001-20261125T200751272552Z.patch`
- 执行报告与内核检查：`attempt-002/executor-report.md`、`attempt-002/summary.md`、`attempt-002/checks/01/checks.json` 与六份日志
- 战后门禁：`T076-6-gate-post/report.md`、`evidence/whitebox-20261125T223926558196Z.py`、`evidence/mutate-20261125T223933111826Z/mutations.json`
- JEV：`T076-6j-jev/report.md`；我一审：`T076-4-audit-pre/report.md`

## 二、内核自己跑的检查（全绿）

| 检查 | 内核记录 | 我的核对 |
| --- | --- | --- |
| V01 `npm test`（desktop/web） | exit 0，157 文件 / 1587 用例全过，output_must_match 匹配 | 含本片四个新用例文件 |
| V02、V04 两个 typecheck | exit 0，空输出，匹配 `^\s*$` | 绿 |
| V03 定点 vitest 五文件 | exit 0，44 passed | 含真内核 `plugins verify --json` 对照用例（2 个） |
| G01 `pytest tests/test_gate_t076_baseline.py -q` | exit 0，10 passed | 本片门禁十节全绿 |
| R01 75 份旧门禁 | exit 0，**1325 passed / 0 failed** | 执行端自述的 t030 junction 失败在门禁域不复现（执行域差异成立，与本片无关） |

## 三、阻塞项（两条，都归执行端）

### B1（执行端）列模型的作业还在排队/运行时，界面同时写「没能列出模型」

合同口径：「错误与重试」一节把「没能列出模型」只留给**失败、超时、取消、建不了作业**；同一片又写「跑时按钮写「正在列出模型…」并 disabled」。现在这两个状态同时出现。

实现（`desktop/web/src/writes/ProfileModelField.tsx:71`-`:76`）：

    const failure =
      createError !== null
        ? failedText(createError.messages)
        : mine !== null && mine.state !== 'succeeded'   // :74
          ? failedText(mine.envelope?.messages ?? [])
          : null;

`mine.state !== 'succeeded'` 把 `queued` 与 `running` 也算成失败，于是 `:107` 的 `<p className="pmf-fail">` 在作业还在跑的时候就写出「没能列出模型」（此时 envelope 还是 null，messages 是空数组，所以是光秃秃的一句，没有内核报错原文）。

触发路径（确定，不需要少见条件）：pi 运行时点 [列出模型] → `ensureJob` → 服务 201 返回 `queued` 的作业（执行端自己的用例替身 `startJob` 就返回 `jobView('queued', null)`）→ 记下 jobId → `mine.state === 'queued'` → 失败文案出现；按钮同时写「正在列出模型…」（`:115` 的 `loading={running}`；`components/Button.tsx:26` 是 `isDisabled = Boolean(disabled) || loading`）。真内核列模型要几秒，这句错话会挂满整个列模型过程，作业成功后才消失。

为什么没被抓住：执行端新用例 `desktop/web/tests/writes-profile-models.test.tsx` 的「成功」用例在 `advance(0)` 之后只断言 `creates`，没断言失败文案缺席；战后门禁的 [g-models-options] 探针（白盒文件 :607-:618）也只断言「正在列出模型…」出现，不断言失败文案缺席。

改法建议：失败文案只在终态且非 succeeded（或 createError 非空）时写；排队/运行中只留按钮的「正在列出模型…」。

### B2（执行端）选「手填…」把 model 的值清空，而且手填的路被堵死

合同口径：「边界输入」一节写「选「手填…」→ 手填提示出现但 **model 的值不清空**」；Goal 写「从列出的模型里选；仍然可以手填」；D05 的目的写「模型可以选，但不把手填的路堵死」。这两条现在都不成立。

实现：`ProfileModelField.tsx:94`-`:95`

    {showSelect ? (
      <Select label="模型" value={inList ? model : ''} onChange={(e) => onChange(e.target.value)} options={selectOptions} />
    ) : ( ...TextField... )}

两个问题叠在一起：

1. **值被清空**：`MANUAL_OPTION` 的 value 是 `''`，onChange 原样交给 `ProfileForm` 的 `setModel`（`ProfileForm.tsx:354` 是 `onChange={setModel}`），所以选「手填…」等于把 model 置空；合同要的是「值不清空」。
2. **手填的路被堵死**：`showSelect`（`:69`）只看「选项非空」，选项非空时 TextField 整个不渲染；选「手填…」只是多一行提示（`:106` 的 `pmf-note`），没有输入框可打字。也就是说一旦列出了模型，这个字段只能在下拉里选，列不出来的模型（内核脱敏掉的、或用户自己知道名字的）再也手填不了——只有换 runtime 或关掉对话框重开才回到文本框。

触发路径：pi 运行时手填一个内核没列出的模型 → 点 [列出模型] → 字段变下拉（值还在状态里但看不见）→ 选一个列表项 → 再选回「手填…」→ model 被清空，且没有输入框可以补。

为什么没被抓住：执行端用例 `writes-profile-models.test.tsx:201`-`:207` 的注释写着「选「手填…」：提示回来，但值不清空」，可断言只有三条——提示出现、控件存在、控件（那个 select 自己）的 value 是 `''`——没有一条断言 model 的值。注释说的是一回事，断言验的是另一回事，是典型的空心断言。

改法建议：选「手填…」时不清空 model 的值，并回到文本框（手填路径保持可用）；用例补一条真断言（例如先手填 `bb/m1`，列出模型后选「手填…」，断言 model 还是 `bb/m1` 且文本框还在）。

## 四、核对过、认为没问题的部分

- **服务路由**（`ts/packages/ui/src/readroutes.ts:666`-`:677`）：路径是 `/api/v1/plugins-verify`，不与 `api.plugins.show` 的 `/plugins/<id>` 合流；id 不合规在 `jsonRoute` 之前回 `badParam("插件 ID 不合法")`；两种 argv 逐字对；时限走 `at("api.plugins.verify", DEFAULT_TIMEOUT)`；不标 public；白名单从 `./redaction.ts` 引入。`READ_ROUTE_ARGV` 与 `READ_ROUTE_SPECS` 只在末尾追加，既有条目一个不动；三处条数注释是 25，第 25 条的逐字注释在。
- **白名单**（`ts/packages/ui/src/redaction.ts:396`-`:421`）：`PLUGINS_VERIFY_ALLOW` 恰 8 条、次序与合同一致；`allowPluginId` 是 `export function`，三个条件（字符串、正则、不像凭据）都在；插件 id 正则与 readroutes.ts 同形。
- **插件页接线**（`PluginsPage.tsx`）：hook 挂在页面上（`usePluginVerify(verifyPlugins)`），`load`/`isEmpty` 仍是模块级标识符，页首按钮是 secondary/md 的 Button、跑时写「正在核对…」并禁用，`verifyState` 传给视图，空态说明写失败文字。
- **核对 hook**（`pages/readonly2/plugins-verify.ts`）：判据是 `data` 是对象且 `data.plugins` 是数组（不看 ok 与退出码），并发用 ref 挡住，卸载后不写状态，成功后 `reload()`；核对全部整份替换、重新核对只更新那一项。
- **视图与抽屉**：`verifyRowMatches` 对不上就不显示；页面级与抽屉级失败各认各的 `failedId`；[重试] 分别不带 id 与带 `openRow.id`；抽屉收到结果才出「核对结果」一节。
- **旧门禁的改写**：t010 相对原基线只剩合同点名的四处（ALLOWED_BUTTONS 加两个名字、两个 it 标题与 disabled 断言、插件段、探针说明）；attempt-002 把 attempt-001 越界改动的两处（凭据 [录入…]、日志 [检索]）改回 `toBe(true)`，与原基线一致（carry 补丁可见原基线就是 true），是恢复不是弱化；t042/t072/t073 的条数与时限记号按合同写死改过；t022 的 DisabledAction 断言改成 not in。R01 1325 passed 印证。
- **文档**：UI 文档 6.8 插件一节加了一条（不新增/删除代码块）；架构文档加在 D13 的 KP 子条下（D11 的插件行被 t001 逐字钉住，不能动），没动 6.11、6.13 的既有句子。

## 五、DoD → 测试 → 断言 映射表（合同 v3 的 D01…D10）

| DoD | 测试 | 断言（记号或用例） |
| --- | --- | --- |
| D01 服务第 25 条读路由 | V03（`plugins-verify-routes.test.ts` 7 用例 + 真内核对照）、V04、G01/S01 | 两种 argv 逐字；`?id=Bad` 与 `?id=` 回 400、信封含「插件 ID 不合法」、替身 0 次；无会话 401；退出 1 且 stdout 是 JSON 时 HTTP 200/ok=false/exit_code=1/data 照给；stdout 非 JSON 时 data=null 且有 ERROR 行。S01：`exact("/api/v1/plugins-verify")`、`badParam` 在 `jsonRoute` 之前、`at("api.plugins.verify", DEFAULT_TIMEOUT)`、不标 public、两条 argv 模板与 SPECS 一行、三处「25 条」与第 25 条逐字注释 |
| D02 白名单与 allowPluginId | V03、G01/S02 | S02：`PLUGINS_VERIFY_ALLOW` 恰 8 条且次序逐字、四个枚举取值逐字、`allowPluginId` 导出且三个条件都在、插件 id 正则字面量；V03：越界的 lock/resource 与凭据形状被遮成 `<redacted>`、合格 id 原样 |
| D03 两枚按钮接上内核 | V01（`plugins-verify.test.tsx` 9 个用例）、G01/S06 | 两枚按钮可用（secondary、md、不带提示包裹）、跑时写「正在核对…」并禁用、成功后结论进「状态」格、抽屉底栏只跑当前项、退出 1 但 data 有 plugins 照样显示、data 为 null 与 reject 的失败块（命令/退出码、messages 在 pre）与 [重试]、重试成功后失败块消失、成功后 getPlugins 再被读一次、空态失败写进空态说明 |
| D04 只显示对得上的结果 | V01（对不上的旧结果不显示）、G01/S06 | 结果只在 `verifyRowMatches` 为真时显示（视图状态格与抽屉同一判据） |
| D05 模型字段 | V01（`writes-profile-models.test.tsx`）、V02、G01/S07 | pi 才有 [列出模型]、成功后下拉且 `<redacted>` 不进下拉、选列表项不显示手填提示、失败写「没能列出模型：<第一行>」、空列表退回文本框、换 runtime 退回文本框且值保留、非 pi 无入口、quizs 一支不变。**两处缺口**：跑时不该写「没能列出模型」（B1）、选「手填…」要保留值且手填路可用（B2） |
| D06 旧断言逐处改过 | G01/S10、R01 | t010 的两个按钮名与三处 it 标题与 disabled 改 false、t022 的 DisabledAction 与 offline 用例、t042 的 `r"25\s*条"` 与时限数组末五位、t072 的 25 系五条与 24 系两条「in」、t073 只查 S11 应含清单、两份前端用例的改法；R01 1325 passed（0 failed） |
| D07 条数与文档一致 | G01/S09、R01 | readroutes.ts 三处 25 条与第 25 条注释、ui README 结构表与路由表新增行、两句历史说法照旧 |
| D08 改动都在允许集合内 | 只能人工审阅（attempt-002 的 8 个文件 + attempt-001 的 carry 补丁逐个看过；未见 `tests/test_gate_t076_*.py`、`scripts/`、锁文件、禁区被动过） | — |
| D09 没有删/跳/弱化既有测试 | 只能人工审阅（carry 补丁里被删的断言行逐条看过：都是合同点名的改写，或 attempt-002 已撤回的越界改动） | — |
| D10 执行报告逐项说明 D01… | 只能人工审阅（执行报告逐条列了 D01…D10、命令与结果；真内核形状与合同一致，报告写明无差异） | — |

## 六、执行报告与内核摘要的交叉核对

- 内核摘要「删除了 2 行含断言的代码（新增 2 行）」：核对下来是 attempt-002 把 t010 的两处 `expect(btn.disabled).toBe(false)` 改回 `toBe(true)`——这两行是 attempt-001 越界改的（carry 补丁可见原基线是 true），改回是恢复更强断言，不是弱化。执行报告的 D06/D09 自述与代码一致，没有自述不实。
- 内核摘要「新增被 Git 忽略的路径：`.pytest_cache/`、`desktop/web/dist/`」：跑 pytest 与构建留下的产物，不在候选补丁里（candidate.patch 只有 8 个文件），不用管。
- JEV「自行解读合同 p=0.90」：执行报告列了 4 条 interpretations（S06 文案落位、t042 注释、文档落位、撤回两处越界），这一条大致对得上；但 B2 那种「注释写的是一回事、断言验的是另一回事」既没进 interpretations，也没进 contract_conflicts——正是 JEV 说的那类。
- JEV「自述完成而无证据 p=0.85」：逐条看过，D01…D10 都有对应检查或人工审阅项，没有空口自述。
- 合同「站主决定」三条：退役 t010 插件段（已按写死改法改，ALLOWED_BUTTONS 加了「核对全部」「重新核对」）、[列出模型] 只给 adapter 为 pi（已实现，非 pi 无入口）、真内核形状以真内核为准（V03 的真内核用例通过，字段集合与合同一致，执行报告写明无差异）。

## 七、战后门禁的核验

- 内核的变异记录（`mutations.json`）：baseline passed，102 条变异全部 `caught`，没有 missed / equivalent / expect_missed 条目。门禁端自报「变异没在本地实跑」由内核这份记录补上，可采信。
- 清单覆盖：readroutes 10、redaction 11、api.ts 7、夹具 3、PluginsPage 9、hook 8、视图 14、抽屉 8、logic 5、ProfileModelField 17、ProfileForm 3、RuntimeModels 1、两份样式表 2、ui README 3、两份文档 2。
- 白盒测试 29 条全绿（13 静态 + 16 探针），探针跑完即删、不进仓库；我不把白盒文件当回归测试提意见。
- 缺口（不挡，但下一轮门禁值得补）：清单里没有针对「跑时不该写失败文案」与「选「手填…」不清空值 / 文本框要回来」的变异或探针，所以 B1、B2 两个真实缺陷在 102 条变异下一条都没被测出来。下一轮的战后门禁建议给这两个行为面各补一条探针。
- 门禁端指出的「PluginsPage.tsx 与 plugins-PluginsView.tsx 各有一份 failureText/verifyFailureText」：确实是同一句判据、同一段文案的两份拷贝。合同没要求只留一份，视图那一份是 S06 逐字文案的要求，页面那一份喂空态说明，不挡。

## 八、建议（不挡）

1. 失败文案的两份逻辑（`failureText` / `verifyFailureText`）建议合并成一处导出，免得以后只改一处。
2. 文档那句落在架构文档 D13 的 KP 子条下（合同写的是「插件页与本机服务那一段」），t001 只对 D11 的插件行逐字钉、对 D13 只做存在性断言，所以不违反门禁；若站主要求位置严格，改到 D11 会撞 t001 的逐字钉，要一并处理。
3. `plugins-verify-real.test.ts` 的真内核用例换机器跑不动时照既有写法跳过，这个约定要保留。

Verdict: REVISE
