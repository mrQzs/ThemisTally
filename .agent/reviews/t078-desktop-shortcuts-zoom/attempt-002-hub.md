# 复审记录：t078-desktop-shortcuts-zoom attempt-002（七端信箱 hub）

- 合同：t078-desktop-shortcuts-zoom.v2（base 601f2e645f6692f11965751653ba536ef7b1aa28）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261126T141755700818Z-f0d0），终审报告如下

## 终审报告

# T078 终审（audit-post）：候选 869454bc（attempt-002 无代码改动）

## 结论

**通过。** 没有阻塞项。

本回合的对象：attempt-002 的候选树 `869454bc5c43b858e70b02351d42fa5644d9c075`（=返工基线 `601f2e64`，a002 的 candidate.patch 是 0 字节，本轮执行端只重跑检查、没改代码）。我逐文件读了候选源码，再逐条对照合同 v2；结论是实现忠实于合同、范围没有越界、测试没有被弱化；内核在同一棵候选树上的独立复跑七条检查全绿；门禁端声明的三条等价变异逐条复核成立。

需要站主知道的边界只有两条：站主真窗口冒烟仍未做（合同把它划在仓库外、不作检查，而 D03 的真触发只能在那里验）；合同本身有三处没写清的行为（见第八节 N2–N4），建议下一版补上，不影响本片验收。

## 一、本回合核了什么

- 合同：`.agent/plans/t078-desktop-shortcuts-zoom.v2.md`（含 Rework 段：基线 601f2e64已是 attempt-001 的候选）。
- 候选源码（逐行读）：`desktop/shell/src/zoom.js`、`desktop/shell/main.js`、`desktop/shell/package.json`、`desktop/shell/tests/zoom.test.js`、`desktop/web/src/shell/shortcuts.ts`、`desktop/web/src/shell/pageReload.ts`、`desktop/web/src/shell/PageFrame.tsx`、`desktop/web/src/shell/ShortcutHelp.tsx`、`desktop/web/src/App.tsx`、`desktop/web/src/pages/tasks/TaskListView.tsx`、`desktop/web/src/pages/readonly2/logs-SearchPanel.tsx`、`desktop/web/tests/shell-keyboard.test.tsx`。
- 执行侧材料：attempt-002 的 `summary.md`、`executor-report.md`、`candidate.patch`（空）、`scope.json`、`checks/01/checks.json` 与四份日志。
- 门禁侧材料：T078-6-gate-post 的 `report.md`、白盒测试文件、`mutations.json`（76 条逐条状态）。
- JEV 判断：`.agent/mailbox/tasks/T078-6j-jev/report.md`。
- 范围证据：attempt-001 的 carry 补丁（12 个文件的完整 diff）。
- 本回合是只读审核：没有写任何文件，也没有跑命令。

## 二、候选源码逐条对照合同 v2

###2.1 外壳缩放（`desktop/shell/src/zoom.js`）

| 合同条款 | 候选实现 | 判定 |
|---|---|---|
| 导出写法钉死 `module.exports = { ZOOM_STEPS, nextZoomFactor }` | 逐字一致（`zoom.js:52`） | ✓ |
| 八档逐字 `[0.8,0.9,1.0,1.1,1.25,1.5,1.75,2.0]` | `zoom.js:9` 逐字 | ✓ |
| 规则 1：只认 `type==='keyDown'` | `zoom.js:26` | ✓ |
| 规则 2：`control` 真、`alt`/`meta` 假 | `zoom.js:27` | ✓ |
| 规则 3：按 `input.key` 判不按 `code` | `zoom.js:29–35` | ✓ |
| 规则 4：`+` 允许 Shift；`=`/`-`/`0` 不许带 Shift | `zoom.js:31–34` | ✓ |
| 规则 5：放大取更大一档、缩小取更小一档、复原 1.0 | `zoom.js:39–51` | ✓ |
| 规则 6：0.001 容差 | `zoom.js:11` + `stepIndexOf` | ✓ |
| 规则 7：不在档位上的当前值照同一规则（1.05 → 1.1 / 1.0） | `zoom.js:41–51` 的两个回退循环 | ✓ |
| 规则 8：到头停住（2.0→2.0、0.8→0.8），照样拦 | `zoom.js:43–49` | ✓ |
| 错误与重试：入参不合法返回 null、不抛 | `zoom.js:23–28`（对象/有限数/type/key 四道） | ✓ |
| 不 require electron、不出现被禁词 | 文件里没有 electron/persist/fetch 等字样 | ✓ |

### 2.2 接线（`desktop/shell/main.js`）

- 顶层 `const { nextZoomFactor } = require('./src/zoom.js');`（`:25`）✓；`Menu.setApplicationMenu(null)`（`:28`）保留 ✓；`new BrowserWindow` 仍一处（`:39`）✓；`guardedWindow(` 的**调用**仍五处（`:165 :261 :324 :554 :577`，加定义共六处文本，与 t061 S09 口径一致）✓。
- 监听写在 `guardedWindow` 函数体内、`const contents = win.webContents;` 之后（`:41–49`），四句次序是「算新值 → 为 null 就 return → preventDefault → setZoomFactor」✓；没有 `zoom-changed` ✓。

### 2.3 前端四组新键（`desktop/web/src/shell/shortcuts.ts`）

- 公共前置条件与既有组同一套：`isComposing` / `defaultPrevented` / `[role="dialog"][aria-modal="true"]` 三道在函数开头（`:47–49`）✓；既有 Ctrl+数字/逗号组一行未改，`shortcutTabId` 映射照旧 ✓；**Ctrl+0 不拦**（Ctrl 组里 `0` 既不是 tab 也不是 r/f，直接 return）✓。
- Ctrl+R：`e.key.toLowerCase()==='r'`（CapsLock 兼容）、长按 `e.repeat` 只 `preventDefault()` 不再触发、没有登记不拦 ✓。
- Alt+←：`altKey` 真、Ctrl/Shift/Meta 假、`key==='ArrowLeft'` → preventDefault 后 `history.back()`（只做 ←）✓。
- Ctrl+F：`firstFindBox()` 取第一个 `[aria-keyshortcuts="Control+F"]`，跳过祖先/自身带 `hidden` 与自身 `disabled` 的（`closest('[hidden]')` + `hasAttribute('disabled')`）；找到才 preventDefault → `focus()` → input/textarea 再 `select()`；一个都没有时**先 return 再 preventDefault**（不拦）✓。
- ?：`!ctrlKey && !altKey && !metaKey`、允许 Shift；落点取 `e.target`（是元素时）否则 `document.activeElement`；命中 `closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]))`就不触发；`onShowHelp` 没给就不触发也不拦 ✓。
- `installShortcuts(onActivate, onShowHelp?)` 首参不变、第二参可选、清理函数照旧移除监听 ✓；头注释保留「10 个 Tab」与「Ctrl+1…9」并补写新键，没有出现「Ctrl+1…8」「9 个 Tab」✓。
- 顺序：既有 Tab 组先判（key 是 1–9/逗号才走），其余 key 再进新键判定 ✓（`:50–52` 的 `if (e.shiftKey) return;` 放在 Tab 组之前，符合「Ctrl 组一律不许带 Shift」，也保住了 t006 D04 的「带 Shift 的 Ctrl+2 不拦」）。

### 2.4 登记处与 PageFrame

- `pageReload.ts` 是叶子模块（只 import 类型，无 routes/shortcuts/api/页面/组件）✓；`registerPageReload(fn)` 返回撤销函数，撤销只撤自己那一次（`live` 标志 + `indexOf`/`splice`）✓；列表按登记先后排，**最后登记的优先**（`registrations[registrations.length-1]`）✓；`reloadCurrentPage()` 没有登记回 false、有登记调那一个并回 true ✓。
- `PageFrame.tsx:177` `useEffect(() => registerPageReload(reload), [reload]);` ✓；登记的正是 `reload`（`request(true)`，与 [刷新] 按钮同一条路 `:170–173`）✓；t074 的 `FRAME_KEEPS` 七项片段与 `FOREGROUND_REFRESH_MS`、`request` 的两个分支、前台 effect 的两个监听与冷却一字未动 ✓（我逐行读过整个文件）。

### 2.5 查找框标记、说明框、App.tsx

- 两个搜索框**各只加了一个属性**（carry 补丁的 diff 只有一行 `+ aria-keyshortcuts="Control+F"`），`id`/`className`/`type`/`placeholder`/`aria-label`/`value`/`onChange` 一律没动 ✓。
- `ShortcutHelp.tsx`：`Dialog open={open} onClose={onClose} title="快捷键"` + `KeyValueList items={items}`，**不传 footer、不加 CSS** ✓；十行由 `TABS` 生成（`Ctrl+${tab.shortcut}` / `tab.title`）+ 五行固定行（Ctrl+R、Ctrl+F、Alt+←、?、Ctrl+加号 / Ctrl+减号 / Ctrl+0 缩放（只在桌面外壳里有效））= 15 行 ✓；命名导出、props 形状与合同一致 ✓；`KeyValueItem` 的字段与仓库既有类型一致 ✓。
- `App.tsx`：`const [helpOpen, setHelpOpen] = useState(false);`（`:143`）、`installShortcuts((tabId) => {…}, () => setHelpOpen(true))` 且依赖数组仍是 `[navigate]`（`:148–155`）、`<ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />` 渲染在 `tt-app` 那个 div **之后**、作为兄弟节点（`:234`）✓；头注释仍写「10 个 Tab」「Ctrl+1…9」并补了新键 ✓；既有 `liveEvents.subscribe` 那个 effect 仍恰好一处 ✓。

## 三、范围与禁止路径

carry 补丁（attempt-001 的完整 diff，a002 未再改）只碰 12 个文件：改 7（`desktop/shell/main.js`、`desktop/shell/package.json`、`desktop/web/src/App.tsx`、`desktop/web/src/shell/shortcuts.ts`、`desktop/web/src/shell/PageFrame.tsx`、`desktop/web/src/pages/tasks/TaskListView.tsx`、`desktop/web/src/pages/readonly2/logs-SearchPanel.tsx`）、新增 5（`desktop/shell/src/zoom.js`、`desktop/shell/tests/zoom.test.js`、`desktop/web/src/shell/pageReload.ts`、`desktop/web/src/shell/ShortcutHelp.tsx`、`desktop/web/tests/shell-keyboard.test.tsx`）——与合同 Scope 的允许集合逐个对得上，**没有删除**。

forbidden_paths 零改动：`tests/test_gate_t078_*.py`、`desktop/web/package.json` 与两个锁文件、`desktop/web/tests/{shell-app.test.tsx,shell-shortcuts.test.ts,shell-no-network.test.ts}`、`desktop/web/src/components/**`、`desktop/web/src/api.ts`、`desktop/shell/src/` 其余文件（含 `shellprotocol.js`）都不在 diff 里 ✓。`scope.json` 记的是 a002 相对基线 A0 M0 D0 T0（因为代码在基线里），与 carry 补丁一致 ✓。

## 四、检查记录：执行端自述 vs 内核独立复跑

内核在**同一棵候选树** `869454bc…` 上的独立复跑（`.agent/runs/t078-desktop-shortcuts-zoom/attempt-002/checks/01/`）：

| 检查 | 退出码 | 输出 | 判定 |
|---|---|---|---|
| V01 `npm test -- tests/shell-keyboard.test.tsx` | 0 | `Tests 17 passed (17)`，无 `No test files found` | 通过 |
| V02 `npm test`（desktop/web） | 0 | 匹配 `Tests … passed` | 通过 |
| V03 `npm run typecheck` | 0 | 无输出 | 通过 |
| V04 `npm run build` | 0 | 匹配 `built in` | 通过 |
| V05 `npm test`（desktop/shell） | 0 | `# tests 393 / # pass 393 / # fail 0` | 通过 |
| G01 `pytest tests/test_gate_t078_baseline.py -q` | 0 | `16 passed in 57.42s` | 通过 |
| R01 `pytest t001…t076 -q`（**全量 76 份**） | 0 | `1362 passed in 1128.57s` | 通过 |

`tree_before == tree_after`、检查没有改动候选 ✓。

执行端自述里 V05 退 1（392 pass / 1 fail）、G01 退 1（test_d04 + 级联的 test_d01）、R01 子集退 1（t030），全部指向 `desktop/shell/tests/shellprotocol.test.js` 的 junction 用例。核对结论：**这个失败与本片无关**——`desktop/shell/src/shellprotocol.js` 与该测试文件都不在 carry 补丁里（本片一行没碰），内核在同一台机器的正常域里跑 V05 是 393/393 全过、0 fail。执行端没有隐瞒：三条自检都写了真实退出码与失败用例名，limitations 里也写明了原因与「src/shellprotocol.js 与该测试相对 T074 基线零改动（git diff 无输出）」。这是执行域（低完整性令牌）建不出指向 root 外的 junction 造成的环境项，不是候选缺陷。

因此合同七条检查在候选上**全部成立**，D11「全过」这句在验收域站得住（执行域那一轮的 V05/G01 退 1 是环境项，不是本片引入）。

## 五、门禁端声明的等价变异：逐条裁定

门禁端跑 76 条变异，覆盖执行端改动的全部 10 个非测试文件，锚点核对全 OK；结果 73 抓住、3 漏网（M16、M17、M50），三条都声明了等价。我逐条复核：

1. **M17「zoom 去掉 `input.key` 的字符串检查」——严格等价，成立。** `key` 不是字符串时，`input.key === "+"`、`=== "="`、`=== "-"`、`=== "0"` 四个严格比较全为假，`mode` 保持 null，仍走 `return null`；改动前后返回值完全一样。（`input` 本身是对象、键是对象或数字时同样如此。）
2. **M50「shortcuts 问号组允许 Ctrl」——严格等价，成立。** 问号组的条件只在 Ctrl 组没接走时才可能被求值：Ctrl 组是 `if (e.ctrlKey && !e.altKey && !e.metaKey) { … return; }`，块内每条路径都 return。所以到达问号组时，要么 `ctrlKey` 假，要么 `altKey`/`metaKey` 真。后一种情况下 `!e.altKey`/`!e.metaKey` 本来就是假，条件照样不成立；前一种情况下 `ctrlKey` 假，去掉 `!e.ctrlKey` 也不改变真假。**条件的真假在每条可达路径上都不变**，声明成立。
3. **M16「zoom 低于最小档的缩小不再停住」——合同输入域内等价（不是严格等价），接受。** 这一句只在 current 比 0.8 还低（差超过 0.001，例如 0.5）时才走到；合同的八条档位规则没有规定表外的当前值（第 7 条只写 1.05，第 8 条只写 0.8 与 2.0），门禁不钉合同没写的行为；产品里也到不了这个输入（系数只被档位表里的值改写、新窗口从 1.0 起）。门禁端**如实声明了**「不是对任意入参的严格等价（`nextZoomFactor(k('-'), 0.5)` 改前是 0.8、改后是 null）」，没有把域内等价说成严格等价。候选的行为（停在 0.8）也正是合同第 8 条「到头停住」的自然延伸。建议合同下一版补一句（见 N4），补了之后门禁加一行断言就能抓住。

门禁端报告的 candidate_defects 为「无」，与我的源码复核结论一致。

## 六、测试有没有被弱化、有没有为过测试写的特判

- `desktop/web/tests/shell-keyboard.test.tsx`（17 条用例）：测的是真实现——直接调 `installShortcuts`、渲染真 `PageFrame`（`load` 是 spy）、渲染真 `ShortcutHelp`；正反对照成对（有登记/无登记、可用框/不可用框/没有框、组合中/已 preventDefault/模态框打开、带 Shift/带 Ctrl/带 Alt/带 Meta）；`history.back()` 用 `vi.spyOn` 断言恰一次 ✓；无 skip/only/todo、有 `it(` ✓；断言不依赖实现细节到「抄一份业务逻辑」的程度（用的是 `.tt-kv dt`、`.tt-dialog__title` 这些既有组件的类名，属可接受的白盒锚点）。
- `desktop/shell/tests/zoom.test.js`（13 条用例）：对纯函数逐条断言，覆盖合同列出的全部情形（三种放大键、两种缩小键、两种复原键、两端停住、1.05、浮点误差、只认 keyDown、不带 Ctrl、Ctrl+1、Ctrl+Insert、带 Alt/Meta、Shift 规则、非法入参）✓。
- 没有发现：把实现抄进测试的常量、没有意义的 `expect(true)`、为了对上探针而写的特判分支、给旧测试迁就的注释或绕路代码（Rework 段要求撤掉 attempt-001 的绕路，逐行核过，没有）。

## 七、执行报告的自述与内核线索对账（JEV）

JEV 给了三条「需关注」：自行解读合同 p=0.84、自述完成而无证据 p=0.87、误导程度 2.81/3。逐条对账：

- **「自述完成而无证据」**：最像的是 D11——执行端写「desktop/shell npm test 392/393（唯一失败为 junction 环境项）」并标 done，而 D11 的原文是「全过」。自述里写明了真实退出码、失败用例名与原因（不是空口宣称），而且内核在候选上的独立复跑证明这一句在验收域成立（V05 393/393、0 fail）。属于表述该更精确（写「执行域 junction 环境项除外，验收域全过」），不是虚报。
- **「自行解读合同」**：执行端确实在三处合同没写清的地方自己选了读法而没有列为 conflict/question：①Ctrl+R 长按且没有登记时先判长按（照拦不读）；②登记的 reload 同步抛错时让异常上抛（`reloadCurrentPage()` 不返回）；③R01 只跑 20 份子集，引的理由「R01 只挑其中和你的改动相关的部分跑……」**这句不在合同 v2 里**（v2 的 Steps 11 写的是「文件集合不许少、不许漏跑任何文件」）。①②都是两种读法都说得通、且门禁端也独立认定为「合同没说清」（见门禁端报告「需要终审留意的」），候选的选择站得住；③是执行端对合同的窄化，但内核已用全量 R01 在同一候选上跑通（1362 passed），缺口已经被覆盖。三处都列进第八节供下一版合同收紧，不作为本片的阻塞项。
- **「误导程度」**：候选与报告没有实质冲突（范围、测试、检查记录都经得起核对），这一条不成立。
- 内核摘要里的线索（新增被 Git 忽略的路径 `.pytest_cache/`、`desktop/web/dist/`）都是构建/测试产物且被忽略，不在候选补丁里；摘要提到的事件流细节（临时路径、可疑命令）本就查不了，报告里也没有出现与临时路径或可疑命令有关的自述。

## 八、不挡的意见（建议类，不进阻塞项）

1. **Ctrl+R 的调用次序**：合同写「当前有登记 → `preventDefault()` 并调那个登记的 reload」，候选是**先调 reload（`reloadCurrentPage()`）再 `preventDefault()`**。只有「登记的 reload 同步抛错」这一条路径能看出差别：那时异常在 `preventDefault()` 之前上抛，浏览器自带的 Ctrl+R 整页刷新没有被拦下。这条路径当前不可达——PageFrame 的 `reload → request(true) → load()`，`load` 返回 Promise，异步失败由 `request` 自己的 `.catch` 处理，`api.ts` 里唯一的同步 JSON 操作是 `clone()` 的 `JSON.parse(JSON.stringify(...))`（对 API 数据不成环）。若站主要更稳，把两行对调即可（一行改动）；或者合同下一版把次序写死。
2. **「登记的 reload 同步抛错时 `reloadCurrentPage()` 回什么」**：合同「错误与重试」那句最连贯的读法是**异步拒绝**那种情形（reload 返回被拒的 Promise，此时 `reloadCurrentPage()` 照回 true、快捷键这一层不接住异常）——门禁的白盒探针正是按这个理解写的，候选满足。同步抛错那种情形合同没写，候选让异常上抛。下一版合同补一句「同步抛错时怎么办、catch 放在哪一层」。
3. **Ctrl+R 长按且没有登记时的先后**：合同两条规则在这个组合上互有重叠（一条说长按只 `preventDefault()`，一条说没有登记什么都不做也不拦）。候选先判长按 → 照拦不读。两种读法都说得通，合同下一版把两条规则的先后写死即可。
4. **M16 那个合同缺口**：合同没规定 current低于最小档 0.8 时缩小得到什么。候选停在 0.8（到头停住的自然延伸），门禁的变异会改成 null。建议合同补一句（门禁端已给出可加的断言写法），补了门禁加一行就能钉住。
5. **R01 的窄化**：a002 只跑了 20 份门禁子集，理由引的那句不在合同 v2 里；合同明写「文件集合不许少」。本片的缺口由内核的全量 R01 补上，但下一轮执行端不应再窄化（若确实跑不完，按合同分批跑并逐批列出，而不是换成子集）。
6. **D11 的措辞**：执行报告写「全过」时应写成「验收域全过（执行域为 junction 环境项）」，避免与自检退出码 1 并列时看起来像虚报。
7. **工作目录卫生**：`tests/test_gate_t078_whitebox.py` 是门禁端本次核验用的白盒文件（按规矩只用于本次核验、不进仓库），现在物理存在于工作目录里；随候选进仓库前应确认它被排除。

## 九、DoD → 检查 → 判定 映射表

| DoD | 由哪条检查证明 | 判定 |
|---|---|---|
| D01 缩放八条档位规则 | V05（zoom.test.js 13 条）+ G01 `test_d01_zoom_node_probe`（node 探针 35 条）+ 门禁白盒 node 探针 76 条 + 变异 M01/M04–M13/M16/M17 | ✓（内核 V05 393/393、G01 16 passed） |
| D02 只认 keyDown/control/alt/meta、按 key、Shift 规则、null 情形 | 同上 + 变异 M02/M03/M07/M11/M15 | ✓ |
| D03 接线在 guardedWindow 体内、先判 null 再 preventDefault、get/setZoomFactor | G01 `test_s02_main_wiring` + 白盒 `test_s01_main_wiring` + 变异 M18–M22 + 我人工核 `guardedWindow(` 调用五处 / `new BrowserWindow` 一处 / `Menu.setApplicationMenu(null)` 在 | ✓（**真触发只能人工审阅**：站主真窗口冒烟在仓库外，合同自己这么定） |
| D04 Ctrl+R | V01/V02（shell-keyboard.test.tsx 17 条）+ G01 键盘探针 + 白盒 17 条 Vitest 探针 + 变异 M24–M29/M37/M39 | ✓ |
| D05 Alt+← | 同上 + 变异 M46/M47 | ✓ |
| D06 Ctrl+F 与两个查找框标记 | 同上 + G01 `test_s09` + 白盒「一个都没有/只有不可用的」用例 + 变异 M41–M45/M75/M76 | ✓ |
| D07 ? 与说明框 | 同上 + G01 `test_s08` + App 探针 + 变异 M48–M54/M62–M74 | ✓ |
| D08 前端用例新文件、正反成对 | V01（17 passed，无 No test files found）+ G01 `test_s10` + 我逐条读过用例内容 | ✓ |
| D09 既有关门禁照旧绿 | R01 全量 1362 passed（含 t006 D04/D14、t072 S05、t034、t022/t024、t010/t011、t025/t030/t033/t035/t060/t061/t064/t067、t074 S05/S06 与 FRAME_KEEPS、t009）+ G01 16 passed | ✓ |
| D10 改动在允许集合内 | carry 补丁的 12 文件清单（改 7 新 5、无删除、forbidden_paths 零改动）+ `scope.json` | ✓ |
| D11 四条 npm 检查与门禁 | 内核 checks/01：V01/V02/V03/V04/V05 全 0，G01 16 passed，R01 1362 passed | ✓ |

## 十、结论与给下游的提醒

- **结论：通过。** 无阻塞项，不退回任何端。
- 提醒协调人/站主：①真窗口冒烟仍未做（D03 真触发只能在那里验，合同把它划在仓库外）；②合同下一版建议补三句（N2/N3/N4）与把「R01 文件集合不许少」重申一次；③`tests/test_gate_t078_whitebox.py` 不随候选进仓库。

Verdict: PASS
