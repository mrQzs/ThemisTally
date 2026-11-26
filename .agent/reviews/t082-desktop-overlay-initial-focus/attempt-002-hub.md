# 复审记录：t082-desktop-overlay-initial-focus attempt-002（七端信箱 hub）

- 合同：t082-desktop-overlay-initial-focus.v2（base 0de6f852a5fb0abc307152193c7134921374fff1）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261126T231116492471Z-a8f4），终审报告如下

## 终审报告

# T082-7 终审报告（audit-sonnet）

## 结论

**通过。** 无阻塞项。

审查方式：只读。读了合同 v2、两轮候选补丁、快照里的三个源文件与四份前端用例、执行报告与执行概述、内核 checks.json、战后门禁报告与变异记录、6j 的 JEV 判断。没有改任何文件，没有跑命令（只读工具）。

## 1. 候选改动清单与范围核对

| 文件 | 哪一轮改的 | 合同 Scope | 判断 |
|---|---|---|---|
| desktop/web/src/components/overlay/useOverlayFocus.ts | attempt-001 | allowed_modified_files | 在允许集合内 |
| desktop/web/src/components/Dialog.tsx | attempt-001 | allowed_modified_files | 在允许集合内 |
| desktop/web/src/components/Drawer.tsx | attempt-001 | allowed_modified_files | 在允许集合内 |
| desktop/web/tests/dialog.test.tsx | attempt-001 | allowed_modified_files | 在允许集合内 |
| desktop/web/tests/drawer.test.tsx | attempt-001 | allowed_modified_files | 在允许集合内 |
| desktop/web/tests/readonly2-plugins.test.tsx | attempt-001 | allowed_modified_files | 在允许集合内 |
| desktop/web/tests/readonly2-history.test.tsx | attempt-002（只加一行） | allowed_modified_files（v2 新加） | 在允许集合内 |

- attempt-002 的 changes.json 只列 readonly2-history.test.tsx 一项（M），与 candidate.patch 一致；summary 记 A0 M1 D0 T0、越界 0。
- forbidden_paths 逐个核过：IconButton.tsx、Tooltip.tsx、overlay/focusable.ts 与合同 Repository facts 记的形状逐字一致（IconButton 仍 `{...rest}` 铺在 button 上；Tooltip 的 SHOW_DELAY 仍是 400；focusable 的选择器与过滤规则未变）；门禁文件、页面代码、desktop/shell、ts、docs、scripts、package.json/package-lock.json 一律未碰。工作目录里没有 gate-probe/ 残留。
- 无新增、无删除文件；没有删除、跳过或弱化既有测试（四份用例里 grep 不到 .skip/.only/.todo/xit/xdescribe；整个 tests 目录里只有一处无关的 `skipped_links` 字符串）。

## 2. 实现忠实性（对合同第二、三、六节逐点）

| 合同要求 | 候选实际 | 判断 |
|---|---|---|
| 标记属性定名 `data-overlay-close`、值空字符串，写在 Dialog/Drawer 的页头关闭钮 IconButton 上 | 两处均写作 `data-overlay-close=""`，经 IconButton 的 `...rest` 落到真实 button | 符合 |
| 识别不靠可见文字或 aria-label | useOverlayFocus 只按 `hasAttribute('data-overlay-close')` 判；代码里没有 aria-label/「关闭（Esc）」字样 | 符合 |
| 初始焦点：取 getFocusable(root)，跳过带标记的元素，取剩下的第一个；一个不剩时落根 | `getFocusable(root).filter((el) => !el.hasAttribute('data-overlay-close'))` → `list[0] ?? root` → `target.focus()` | 符合（门禁 v2 的 S01 也认这个写法） |
| 同步聚焦，不改 rAF/setTimeout、记 opener、还焦点、StrictMode 幂等、依赖 `[open, rootRef]` | 该文件其余部分一字未动，依赖数组仍是 `[open, rootRef]`，cleanup 里仍还焦点并清 opener | 符合 |
| 关闭钮仍留在 getFocusable 列表里，Tab 与焦点循环不变 | Dialog 的焦点陷阱仍用未过滤的 `getFocusable(root)`；用例断言 list[0] 仍是关闭钮 | 符合 |
| Drawer 根补 tabIndex={-1}，且不进可聚焦列表 | Drawer 根加了 `tabIndex={-1}`；选择器 `[tabindex]:not([tabindex="-1"])` 把它排除；用例断言 `list.includes(drawer)===false` | 符合 |
| 三处文件头注释改成新规则 | useOverlayFocus.ts / Dialog.tsx / Drawer.tsx 的注释都改成「第一个不是页头关闭钮的可聚焦元素」 | 符合 |
| 第六节第五处：readonly2-history.test.tsx 在 `const d = await open(5);` 与 `advanceTimersByTime(400)` 之间插 `act(() => { closeBtn().focus(); });`，其余一字不动 | 补丁正是这一行；标题、之后的断言、条数都没动 | 符合 |

## 3. DoD → 证据 → 判断

| DoD | 证据（我核过的） | 判断 |
|---|---|---|
| D01 三种落点在 Dialog/Drawer 各有用例 | dialog.test.tsx 三条（正文输入框 / 底栏「取消」/ 框根）、drawer.test.tsx 三条（同构，第三条另钉 tabindex=-1 且不进列表）；内核 V01、G01 全绿 | 成立 |
| D02 推进 1 秒后一下 Esc 就关 | 两份文件各有该用例：假定时器在打开前启用 → advanceTimersByTime(1000) → `fireEvent.keyDown(document.activeElement, {key:'Escape'})` → 框消失、onClose 一次、焦点回触发按钮。改前必红成立：旧实现焦点在关闭钮、400ms 提示已浮出，Esc 被 Tooltip 吃掉并 stopPropagation | 成立 |
| D03 关闭钮仍可经 Tab 到达、提示浮出后第一下 Esc 只收提示 | Dialog 那条用焦点陷阱把末元素 Tab 送回关闭钮并断言 `data-overlay-close` 与 aria-label；Drawer 那条断言关闭钮仍在可聚焦列表且排第一再由代码聚焦；两份都断言逐层 Esc | 成立 |
| D04 关闭后焦点回打开前的元素 | 两份文件各有一条专测（含从框根上按 Esc 关的那条），既有 Esc 用例也保留 | 成立 |
| D05 标记定名与落点 | 见第 2 节；IconButton/Tooltip 未改 | 成立 |
| D06 Drawer 根 tabIndex=-1 | 见第 2 节 | 成立 |
| D07 五处旧口径改写、既有门禁与用例没删没弱化 | 五处都在（dialog/drawer 两条、plugins 标题与断言与 :316–329、history 第五处）；条数 dialog 12、drawer 9、plugins 11、history 11，我逐个数过；既有四条/两条用例都还在；R01 在候选上 1402 passed（与基线同数） | 成立 |
| D08 改动都在允许集合内 | 见第 1 节 | 成立 |
| D09 已知限制写进执行报告 | 执行报告 limitations 与 D09 都写了「第一个非关闭钮的可聚焦元素自身带提示时仍要两下 Esc，本片不修」；我核过现有浮层的落点（见下游须知 3），当前没有已知框把焦点落到带提示的元素上 | 成立 |

## 4. 测试质量核对（没有越界或弱化）

- 旧口径被改写时，旧断言的实质没有丢：旧 dialog/drawer 用例断言「可聚焦列表第一个是关闭钮、aria-label 是『关闭（Esc）』」，新的「关闭钮仍可经 Tab 到达 / 仍在可聚焦列表里」用例把这两点都接住了（`list[0]` 是关闭钮、aria-label 是「关闭（Esc）」、`data-overlay-close` 是空串）。
- plugins 那条「Enter 打开」保留了改写前的全部事实（aria-modal=false、没有遮罩、Esc 关闭、焦点回触发行、data-selected、tabindex=0），只把「焦点在关闭钮」按合同第六节换成「焦点在抽屉内、不是关闭钮、等于底栏『重新核对』」，Esc 改发在 document.activeElement 上；没有出现合同点名不许写的「去掉关闭钮后的可聚焦列表第一个」。
- 没有硬编码输入，没有为过测试写的特判：产品代码里没有出现任何测试专用分支或按用例名/标题分支的逻辑；useOverlayFocus 的判断只有 `data-overlay-close` 一个条件。
- 「改前必红」不是空心断言：Esc 发在 document.activeElement 上（不是框根），假定时器在打开前启用，断言框消失 + onClose 恰好一次 + 焦点回触发按钮；战后门禁把「去掉 filter / filter 方向反了 / 取最后一个」三条变异都抓住，正是这条用例的红。

## 5. 内核检查与门禁记录

- 内核 checks.json（attempt-002/checks/01）：V01 exit 0（日志 `Test Files 166 passed (166)`）、V02 exit 0、G01 exit 0（`10 passed in 38.05s`）、R01 exit 0（`1402 passed in 1056.97s`，78 份门禁全集，一条不少）；tree_before == tree_after == 候选树 c30d4174，modified_by_checks=false，candidate_files_modified 空。
- 基线那轮的 R01 也是 1402 passed：候选没有让任何一条门禁消失。
- 执行端自述那轮的 R01 有红（ts 与 desktop/shell 缺依赖），归因属环境缺失；以内核的 check 为准，现已全绿，不构成遗留。

## 6. 战后门禁与变异（逐条裁定）

- 白盒：静态 5 条 + 探针 1 条，6 passed。探针是行为级的（真渲染 Dialog/Drawer，断言 document.activeElement 是哪个元素、Tab 被不拦、document 上的监听器收不到 Esc、推进 1 秒后一下 Esc 关掉并还焦点），不是文本对不上那种空心断言；白盒文件按规矩只用于本次核验、不进仓库，我没有把它当回归测试提意见。
- 变异 24 条：mutations.json 逐条 status=caught，W1（整份白盒）caught 24、漏 0，W2（只跑探针）caught 24、漏 0，expected_missed 0，跳过 0、出错 0。三个改动过的源文件都有变异（useOverlayFocus 8、Dialog 9、Drawer 7），锚点覆盖 filter、落根兜底、还焦点、依赖数组、标记、tabIndex、Esc 分支、stopPropagation、onKeyDown 挂载。
- 门禁端没有声明等价的变异，也没有声明不可变异的文件 → 我这边没有需要逐条判「是不是真的测不出来」的项；门禁端声明「合同第九节的已知限制没有覆盖也不该覆盖」，核对合同第九节确实写明本片不修、D09 只要求写进报告，成立。

## 7. 执行报告自述与内核线索的核对

- 内核摘要：events-summary.json 里 suspicious_commands 空、temp_path_uses 0、outside_worktree_paths 空、masked_exit_commands 空、problems 空、ok=true、tool_errors 0、exit code 0、final stopReason=stop。内核没有留下「临时路径」「可疑命令」线索，因此不存在「自述与线索对不上」的情形；报告里「本轮只改这一个文件」「没跑变异检查」「未提交未推送」等自述与 changes.json、checks.json 一致，属实。
- 6j JEV 两条【需关注】的复核：
  - 「自行解读合同」：报告有 interpretations 两条——保留 attempt-001 已做对的改动（与合同 Rework 一致）、只插一行其余不动（与合同第六节第五处一致），没有出现合同未定义的业务行为，也没有把解读藏起来。该条不成立。
  - 「自述完成而无证据」：DoD 的证据（V01、G01、R01、具体门禁名与用例名）现在都能在内核 checks.json 与门禁记录里对上。该条不成立。

## 8. 不挡的意见（不构成阻塞）

1. 门禁基准 S06 的文件级否定（整份 readonly2-plugins.test.tsx 里不许出现「打开后焦点在关闭钮」）将来会误伤一条正当的「显式聚焦关闭钮后焦点在关闭钮上」的用例；一审已提过，本片不挡，建议收窄到那条用例正文，或在退役说明里写清适用范围。
2. 战后白盒的静态几条钉死了候选的语句写法；按规矩这份白盒不进仓库，不提为入库意见；若将来入库，改到那三处的片要先退役 test_s01–s03（门禁端自己已经写明）。
3. 真浏览器里 getFocusable 只过滤 hidden 属性与 disabled，不看 CSS 可见性：若某个框打开那一刻第一个非关闭钮的可聚焦元素恰好被 CSS 藏起来，focus() 会落空、Esc 仍关不上。现有浮层打开那一刻都没有这种情况（底栏按钮是普通 Button，不带提示），合同也禁止本片动 focusable.ts，故只作提醒。
4. tests/test_gate_t082_baseline.py 与 tests/test_gate_t082_whitebox.py 目前是工作目录里的未跟踪新文件；入库与否、何时退役由门禁端与集成环节定（G01 依赖基准文件存在）。
5. readonly2-history.test.tsx 里 `const d = await open(5);` 仍未被使用（基线即如此，非本片引入）；tests 不过 tsc（tsconfig include 只有 src 与 vite.config.ts），无碍。

## 9. 结论

实现忠实于合同 v2；测试没有弱化、没有硬编码、没有特判；范围没有扩大；内核四条必要检查全绿；战后门禁 24 条变异全部被行为级探针抓住。**通过。**

Verdict: PASS
