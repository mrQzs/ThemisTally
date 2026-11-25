# 复审记录：t072-desktop-hub-status attempt-004（七端信箱 hub）

- 合同：t072-desktop-hub-status.v5（base ac7795b1a11989ecaec4b543a860941f3fb09875）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261125T003137583968Z-c770），终审报告如下

## 终审报告

# T072-7-audit-post 终审报告（审核端）

## 结论

**返工，退回执行端。** 两条阻塞项，都在文字层面、无行为影响、约 5 行改动：t042 两条问题消息的措辞没照合同写死的那句改；UI 文档里多出一张合同没要的图标小表，其中一句还与实现不符。

其余部分逐条核过：候选实现与合同 v5 的 B1–B10 一致；D01–D11 的证据齐（实现 + 用例 + 文档）；内核在门禁机上独立跑的 5 条必需检查全绿（R01 1303 passed、0 failed）；战后白盒的 65 条变异 65 caught、0 missed；门禁端没有声明任何等价变异或不可变异的文件；候选改动的 17 个非测试文件全部进了变异清单；旧门禁没有被削弱。

## 一、这一轮核了什么（只读）

- 合同：`.agent/plans/t072-desktop-hub-status.v5.md`
- 候选：attempt-004 的 candidate.patch 是空的（A0 M0 D0 T0，候选树 1251e304 与基线树相同），实际改动在基线 ac7795b1 里（attempt-001/002/003 的累积）。本轮按工作目录快照逐文件核源码（read/grep），按 carry patch 核改动范围。
- 检查记录：`.agent/runs/t072-desktop-hub-status/attempt-004/checks/01/checks.json` 与 V01/V02/V03/G01/R01 四份日志。
- 战后门禁：`T072-6-gate-post/report.md`、`whitebox-20261125T002758290871Z.py`、`mutations.json`（65 条逐条结果）。
- 本回合我没有可执行命令的工具（只有只读文件工具），没有重跑任何检查；下文引用的退出码与输出都是内核记录里的实测值。

## 二、候选与合同逐条核对（B1–B10）

- **B1 服务路由**：`ts/packages/ui/src/readroutes.ts` :120（argv 模板逐字 config/hub/status/--json）、:646-649（路由项 GET、路径逐字、处理器逐字 jsonRoute(state, [...], at("api.hub.status.get", DEFAULT_TIMEOUT), input, HUB_STATUS_ALLOW)、不标 public）、:683（SPECS 条目 timeoutSeconds: DEFAULT_TIMEOUT）、:1/:451/:655-658（四处条数注释已是 23 条；:657 写成「第 21、22 两条」，:658 补了本片那一句）。一致。
- **B2 白名单**：`redaction.ts` :190-212 恰 21 条路径、次序与合同逐条相同（stage/worker 枚举不带 null，四处该放 null 的放 null）；:215-218 allowHubTaskId（null 放行 + ^T[0-9]{3,6}$）、:221-225 allowHubSlug（null 放行 + ^[a-z0-9][a-z0-9-]{0,40}$ 且 !tokenShaped）。两行变异锚点（running_turns、hub_changes after model）在三个补丁里 grep 都零命中，未被碰。一致。
- **B3 前端数据层**：`api.ts` :1「14 个读函数」、:248-274 三个类型逐字、:688-694 getHubStatus（live 分支 client.get('/api/v1/hub/status', undefined, 30)；桩分支 read(['config','hub','status','--json'], mode === 'empty' ? clone(EMPTY_HUB_STATUS) : clone(HUB_STATUS_DATA))）。既有导出与签名未改。一致。
- **B4 夹具**：`desktop/web/src/mock/hub-status.ts` 导出 HUB_STATUS_DATA（active/blocked/done/stopped 各一，九个阶段覆盖 idle/assigned/delivered/failed/paused 与 null，未读协调人 1、站主 2）与 EMPTY_HUB_STATUS（tasks 空、八个全 0），只 import type，文件里没有凭据形状的值。一致。
- **B5 导航与快捷键**：`shell/routes.ts` :44 hub 在 roles 之后、shortcut 4、Icon LayersIcon、Page HubStatusPage；runtimes-history 顺延 5-9，settings 仍是 ','；TABS 10 项；shortcuts.ts/TabBar.tsx/App.tsx 只改注释（10 个 Tab、Ctrl+1…9）。一致。
- **B6 纯函数**：`hub-logic.ts` 五个导出（未读行拼法与全 0、分组与排序、九个阶段名、阶段与主任务状态中文与色调、hubStageLabel 逐字格式），只 import type 加 hubPostName，不碰 DOM 不引计时器；排序对读不出数字的排最后且保持输入顺序（比较器返回 0，JS 排序稳定）。一致。
- **B7 视图**：`hub-StatusView.tsx` 根 data-page=hub、未读行 data-hub-unread、两张 Table（aria-label 逐字）、四列逐字、每行 data-task、「已结项 N 个」用 Button 带 aria-expanded、缺省收起、N=0 不渲染、空态标题逐字、hub-cell 无文字且 aria-label 与 title 逐字相同、span 写在 td 里（Table 不接受 td 的 aria-label）。一致。
- **B8 页面**：`HubStatusPage.tsx` 用 PageFrame、title 逐字、不写 description、load={getHubStatus}、isEmpty 是模块级函数（tasks 空且未读全 0）、empty 标题逐字。一致。
- **B9 样式**：`hub-styles.css` 六个 .hub-cell[data-status=…] 规则与合同 B9 的令牌逐字相同（none 透明 + --tt-border 描边），无十六进制与颜色函数，唯一的 px 是 1px（合同豁免），尺寸走 --tt-space-*；这些令牌在 styles/tokens.css 都有定义（白盒 W-S04 与变异 M48 都核过）。一致。
- **B10 文档**：架构文档 :258（§2.9 那句逐字，含内核侧旧写法括注）与 :675（D11 行仍四列、命令列两条命令、末列「是（T072）」）；UI 文档 :758（6.11）、:766-777（6.13 规格）、:317（4.2 图标表那行 `| 七端与信箱 | layers |`，图标格逐字只写 layers）、5.3、:1079（8.6）；根 README :321（同一行补 config hub status --json）；ui README :23/:24/:54/:77/:119；desktop/web README :40/:42/:67/:69。text/json 代码块数量未变（G01 的 S09 核过）。除阻塞项 2 那张多余的小表外一致。

## 三、DoD 逐条（证据在候选里）

| DoD | 证据 | 判定 |
|---|---|---|
| D01 | readroutes.ts :120/:646-649/:683；V01 的 argv 逐字、401、退出 1 回 200 且 ok 假 | 成立 |
| D02 | redaction.ts :190-212 与两个校验函数；V01 的逐字段放行与遮罩；W-S01 逐条核过；M08-M18 全被抓住 | 成立 |
| D03 | ts/packages/ui/test/hub-status-real.test.ts 三例（真内核逐字段相等、无信箱、state.json 坏 ok 假） | 成立 |
| D04 | api.ts :1/:248-274/:688-694；api-hub-status.test.ts 覆盖 live 与桩五态 | 成立（报告字段有残留，见第六节） |
| D05 | hub-logic.ts 与 hub-logic.test.ts（测真实现，未把逻辑抄进测试） | 成立 |
| D06 | hub-StatusView.tsx 与 page-hub-status.test.tsx（未读行、两张表、展开、出错、空、未读全 0、空但有未读） | 成立 |
| D07 | routes.ts :44-49；page-hub-status.test.tsx 的导航用例；V02/V03 | 成立 |
| D08 | 架构文档 :258/:675、UI 文档 :758/:766-777/:317/5.3/:1079、三份 README 逐处 | 成立（小表见阻塞项 2） |
| D09 | 18份门禁与 3+4 份用例按兼容性一节改过；R01 1303 passed | 两处措辞未照写死的那句改（阻塞项 1） |
| D10 | scope 越界 0；package.json/lock 未动；凭据形状的值运行时拼（TOKEN_SLUG/TOKEN_TITLE） | 成立 |
| D11 | 执行报告逐项说明 D01-D10、列命令与结果 | 成立（有一条字段残留，见第六节） |

## 四、检查与门禁记录

- 内核在门禁机上的独立跑：V01 退出 0（41 passed）、V02 退出 0（151 files / 1532 tests）、V03 退出 0（built in）、G01 退出 0（11 passed）、R01 退出 0（1303 passed、0 failed）。执行报告里说的 t030 junction 探针失败（actual 200 / expected 404）在门禁机上没有复现 → 那条「限制」作废，不必再处理。
- 战后白盒：10 passed；65 条变异 65 caught / 0 missed / 0 skipped；基线命令退出 0；files_left_modified 空。
- 变异清单与改动文件的对应：readroutes 7、redaction 11、api 2、mock 2、hub-logic 10、hub-StatusView 9、HubStatusPage 4、hub-styles 3、routes 3、App/TabBar/shortcuts 各 1、文档 11 = 65；执行端改动清单里的 17 个非测试文件与之一一对应，没有漏网的改动文件。门禁端没有声明 equivalent，也没有声明不可变异的文件 → 没有需要我裁定的等价性主张，也不必退回战后门禁。
- 门禁端提示的两条可能漏网：L10（hubPostName 换成恒等）被 M32 抓住，M2（夹具里唯一 done 改成 active）被 M22 抓住；C3（未定义令牌）被 M48 抓住。
- 旧门禁没有被削弱：把三个补丁里被删掉的 assert / problems.append 行逐条看过（carry patch 与 attempt-001/002 patch），删掉的断言都有等价或更强的替代（页数 9→10、阈值 22→23、末两位改末三位且多一条、t001 的 D11 行按合同换断言），没有删断言、没有加 skip/xfail。
- 白盒文件与变异清单只用于本次核验、不进仓库（tests/test_gate_t072_whitebox.py 是门禁端工作目录里的文件，不在候选树里），不按「会留在仓库里的回归测试」提意见。

## 五、执行报告与 JEV 的核对

- JEV「自行解读合同 p=0.93」：执行报告 interpretations 列了三条（B7 缺省收起的读法、B6 hubUnreadAllZero 的口径、R01 跑全量），未列的不是读法分歧，而是照抄写死的字符串没照做（阻塞项 1、2），所以按偏离处理，不按解释处理。
- JEV「自述完成而无证据 p=0.88」：D01-D10 都有命令或用例（D10/D11 依合同本就以 scope 与人工审阅为证据）。我核过 D04 的实现本身（api.ts 三个类型与 getHubStatus 都在，V02/V03 绿），实现成立；报告里 dod 的 D04 多带了 "done": false 与 "status_note": "" 两个残留字段，与 "status": "done" 自相矛盾，属报告卫生问题，不挡。
- JEV「超出范围 p=0.08」「弱化测试 p=0.08」：我核过 18 份门禁的改动，未见删断言、加 skip 或弱化；两处偏离都是文字层面（见阻塞项），不构成范围扩大到行为层。
- 执行端报告写「本轮逐个复跑合同检查，未发现需要新改代码的阻塞项」——这句对合同「兼容性」一节的 t042 两条消息与 UI 文档那张小表不成立（那两处正是本轮该改而没改的），照实记在这里。

## 六、阻塞项（两条，都归执行端）

**阻塞项 1（执行端）：tests/test_gate_t042_baseline.py 的两条问题消息要照合同 v5「兼容性」一节点名的写法改成「不应少于 23」。**

- 现状：:515 `problems.append(f"条数断言的值不少于 23（新事实），实际 toBe({m.group(1)})")`；:540 `problems.append(f"时限数组不少于 23 个值（末尾补 60、150、30），实际 {len(values)}")`。
- 依据：合同 v5「兼容性」一节 :514-515 与 :539-540 逐字要求「不应少于 23（新事实）」与「不应少于 23 个值（末尾补 60、150、30）」；仓库里的新门禁 tests/test_gate_t072_baseline.py:638 的注释也写明这四条消息的原文是「不应少于 22」、合同逐字改成「不应少于 23」；carry patch 显示这两行是在 attempt-003 里从「不应少于 22…」改成了「不少于 23…」——那是热修补前旧门禁 S11（数「不少于 23」）的迁就句。合同 v5「Rework（返工第 3 轮）」明写这类迁就旧测试的绕路「热修补之后就用不着了，这一轮撤掉」，本轮执行端没撤。
- 改法：只把这两条消息里的「不少于 23」改成「不应少于 23」。断言 `elif int(m.group(1)) < 23:`、`if len(values) < 23:` 与「末尾补 60、150、30」都不动。改完 t042 字面「不应少于 23」是四处、字面「23 条」仍是三处（:408、:614、:632），不要添第四处「23 条」。
- 验收：G01 与 R01 仍要绿（S11 数「不应少于 23」≥2、「23 条」≥3，改后满足）。

**阻塞项 2（执行端）：删掉 docs/themis-tally-3.0-桌面端-UI设计.md :325-330 的「七端与信箱页（6.13）用到的图标：| 图标 | 用在哪 | ...」小表。**

- 范围：:325 intro 一行、:326 空行、:327-:329 表头/分隔/数据三行、:330 末尾空行；删后 4.2 表后只留一个空行接「## 5. 应用框架」。
- 依据一：这张小表是 attempt-003 为迁就热修补前的旧 S09 正则（要求图标名在表格第一格）加的，门禁端在3-gate-pre 的下游须知里写明「新正则不认它也不需要它」；合同 v5 的 B10 对 UI 文档只点了 6.11、新增 6.13、4.2 图标表加一行 layers、5.3 加顺序、8.6 改快捷键，没有这张表；合同 v5「Rework（返工第 3 轮）」要求把迁就旧测试的绕路撤掉。
- 依据二（它写错了一件事）：表里说 layers 用在「侧栏项与页面标题左侧」，而实现里页面标题左侧没有图标——PageFrame 的页头只有 `<h1 className="tt-page__title">{title}</h1>`（desktop/web/src/shell/PageFrame.tsx:178），layers 只出现在 TabBar（desktop/web/src/shell/TabBar.tsx:70）。
- 4.2 表里那行 `| 七端与信箱 | `layers` |` 留着，6.13、5.3、8.6 不动。
- 验收：G01 的 S09 与战后白盒 W-S06 都只要求 4.2 段里有那一行（正则 `^\|\s*七端与信箱\s*\|\s*`layers`\s*\|\s*$`），删掉小表后仍要绿。

## 七、不挡的意见（写在这里，不进阻塞项）

1. 门禁 S11 的阈值仍是 ≥2（tests/test_gate_t072_baseline.py:639），t042 改完后是四处；以后可把阈值收紧到 4（或在白盒里按合同核四处），本片不挡。
2. 战后白盒没有核 t042 的四处消息（grep「不应少于」在白盒里零命中），而门禁端的下游须知说「战后白盒按合同核四处」；这一轮由终审自己核出并退回，改完后不必再回战后门禁。
3. 合同 v5 的 Repository facts 说 desktop/web/README.md :67 的 9 条 #/… 不带反引号，实际基线就带反引号（carry patch 的上下文可见）；执行端照文件既有写法加了 #/hub，门禁 S10 两种写法都认——不用改，合同那条事实是错的。
4. 执行报告的 dod 里 D04 的 "done": false 与 "status_note": "" 是残留字段，与 "status": "done" 矛盾；下一轮报告别带这类残留（不影响候选）。
5. 10 个 Tab 在窄窗口的观感仍留给站主真窗口冒烟（合同没把它列进验收），本轮不挡。
6. 执行端报告的 t030 junction 失败在门禁机上没有复现（R01 1303 passed、0 failed），那条「请验收端复跑」的限制作废，不必再处理。

## 八、复审范围

下一轮只复核这两条阻塞项与新改动的内容；其余部分本轮已核过，不重查。

Verdict: REVISE
