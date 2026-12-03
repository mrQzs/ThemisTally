# 复审记录：t093-desktop-log-search-jump attempt-002（七端信箱 hub）

- 合同：t093-desktop-log-search-jump.v3（base 44277b5eca52ca12529014b02e10d7984f0ecbe0）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 55b28f606541 上，合同的 required 检查（G01、R01、V01、V02、V03）全部通过；全文在 .agent/mailbox/tasks/T093-5-exec/evidence/recheck-attempt-002-20261203T052936992822Z.log
- 战后门禁：白盒测试退出码 1；变异检查退出码 None
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261203T070555716227Z-e81d），终审报告如下

## 终审报告

# T093-7-audit-post 终审报告（audit-sonnet，2026-12-03 UTC）

## 0. 结论

**返工**，退回**执行端**。门禁端举证的两处候选缺陷 A、B 我逐条裁定**都成立**；白盒测试没有误读合同，所以不退回战后门禁。候选的其余部分（改动范围、地址编解码、命中链接、高亮语义、t010 按 gate_compat 的四处改写、内核复跑记录）我核过，没有发现越界、偷改断言或为过测试而写的特判。

## 1. 核了什么

- 材料：合同 v3（`.agent/plans/t093-desktop-log-search-jump.v3.md`）、候选补丁（`attempt-002/candidate.patch`）、执行报告（`executor-report.md`、`summary.md`）、战后门禁报告与白盒日志（`T093-6-gate-post/report.md`、`evidence/whitebox-20261203T070524261274Z.log`）、战前门禁（`tests/test_gate_t093_baseline.py`）、内核复跑记录（`T093-5-exec/evidence/recheck-attempt-002-20261203T052936992822Z.log`）。
- 源码（工作目录里已带候选）：`pages/tasks/tasks-route.ts`、`pages/tasks/tab-Files.tsx`、`pages/tasks/common-FileReader.tsx`、`components/TextViewer.tsx`、`components/TextViewer.css`、`components/evidence/viewerLines.ts`、`pages/readonly2/logs-SearchResults.tsx`、`shell/router.ts`、`App.css`。
- 方法：只读。本回合没有运行任何命令、没有写任何文件。实得来自白盒日志；成因是我按源码推演的，推演处标了依据。

## 2. 门禁端举证的候选缺陷：逐条裁定

### A（目标行在第三页时只续读一页）——成立，退回执行端

白盒实得：读取序列只有 `[b.md,null]`、`[b.md,c1]`，没有第三次、0 个高亮；红在 `test_w12_viewer_and_tab_probe` 的第 4 个 it。源码依据：`tab-Files.tsx:77-83` 的 `autoRead.current.attempted` 守卫让每次打开最多放行一次 `loadMore`。

合同依据（不止一处，且互相印证）：
- Goal：「目标行还没读到就自动续读后续页；读到后给那一行加高亮类名与 aria-current=true 并滚进视野」。
- DoD D03：「目标行不在第一页时自动续读到目标行；越界不高亮；读失败照 FileReadNote；**续读没有多出页就停**」——「没有多出页就停」只有在可能续读多次时才是有意义的停止判据。
- Step 4：「目标行未读到且 hasMore 为真时自动续读一页，**读到目标行、读完、或这次续读没有多出页就停**」——同样是把三个停止条件挂在一个循环上。
- 战前门禁自己的说明（`tests/test_gate_t093_baseline.py:16-17`）：「目标行没读到且 hasMore 时自动续读，读到、读完或这次续读没有多出页就停」，探针 it 标题（第 593 行）：「目标行不在第一页且 hasMore：**自动续读到目标行**；读到就停（hasMore 仍为真也不再续读）」。这份门禁我在一审里核过并放行，它定的就是循环读法。
- 规划端的「下游须知」第 4 条：「自动续读必须在『这次续读没有多出页』时停下，否则会对服务无限重试」——这句只有在续读是循环时才有意义。

合同「错误与重试」一节写的是「自动调一次 loadMore」，与上面几处冲突；执行报告的 interpretations 第一条正是按这一句做的（引「自动调一次 loadMore」，采用「每次打开最多自动续读一次」）。DoD 是验收口径，Goal 与 Step 4 与战前门禁三处一致指向循环，故按 DoD 判：**A 成立**。同时记一笔：执行端把这一处读成「一次为准」时，没有在 `contract_conflicts` 里报告它与 D03/Goal/Step 4 的冲突，这是自述上的缺口。

后果不是边角：日志文件动辄几十上百页，目标行在第三页以后时，用户点了命中既看不到高亮也看不到目标行，功能等于没跳。

### B（点别的文件再点回，不再续读也不再高亮）——成立，退回执行端

白盒实得：点回 b.md 后只重读了第一页 `[b.md,null]`，没有续读、没有高亮，再等 6 拍也不变。成因（源码 + 门禁端的一次性诊断一致，我按源码复核）：

1. `open` 变化的那一轮渲染里，`useFilePages` 的状态还是上一个文件的（`status='data'`、`pages` 是上一个文件的、`hasMore` 也是上一个文件的）；`tab-Files.tsx:77-83` 的 effect 先把标记重置，随后条件全部成立 → 把 `attempted` 置真并调 `file.loadMore()`。
2. 同一提交里 `useFilePages` 的 effect（`common-FileReader.tsx:59-66`）刚把游标重置成空，`loadMore`（同文件 85-87 行）直接 return——这一页没读出来，标记却已经烧掉。
3. 新文件的第一页到达后，effect 再跑时 `attempted` 已是真 → 不再续读 → 目标行不在第一页 → 不高亮。

门禁端的甲/乙两组对照与源码推演一致：上一个文件只有一页时旧状态的 `hasMore` 为假，守卫提前 return，标记没被烧掉，所以那一组正常。合同依据是白纸黑字的边界输入：「用户在文件表里点别的文件 → 不高亮（只有当前打开的文件等于地址里的 file 时才传 targetLine）；**点回地址里那个文件 → 再次高亮**」。这一条与「一次还是多次」怎么读无关：按执行端自己的读法，点回后也该续读一次并高亮，实得连这一次都没有。触发路径常见（打开多页文件 → 点另一个多页文件 → 点回）。**B 成立**。

修复的落点必须在 `tab-Files.tsx`：`common-FileReader.tsx` 不在合同的允许修改集合内。

### 白盒测试本身

两个红点都按合同原文写，没有误读：目标行在第三页要续读两次（D03）、点回要重新打开并再次续读并高亮（边界输入）。白盒文件与变异清单只用于本次核验，不进仓库，也不作为回归测试提意见。**不退回战后门禁**。

## 3. 我自己核过、认为没问题的部分

1. **范围**：9 个文件全在合同允许集合内（`candidate.stat.txt`；内核摘要「A1 M8 D0，越界 0」）：`tasks-route.ts`、`tab-Files.tsx`、`TextViewer.tsx`、`TextViewer.css`、`logs-SearchResults.tsx`、`logs-styles.css`、`readonly2-logs.test.tsx`、新增 `logs-search-jump.test.tsx`、`tests/test_gate_t010_baseline.py`。没有删文件、没有改依赖、没有碰 `scripts/`、`ts/`、`desktop/shell/`、`logs-SearchPanel.tsx`。
2. **门禁改写不是弱化**：t010 的四处与合同 gate_compat 逐字一致（`gate-compat-attempt-002.json`：4 hunks、unlisted 0、unchanged 0）：it 标题、a 计数 0→4、文档串、链接白名单。`readonly2-logs.test.tsx` 的旧用例按合同「兼容性」一节改（a 与 role/tabindex 合计 0 → a=4、role/tabindex=0，button=1 保留）。JEV 报的「弱化测试 p=0.62」在这两处不成立：都是合同事先写明的需求性变化，且断言强度未降（仍是恰等）。
3. **地址编解码**：`fileLinePath` 对 task/attempt/file 各 `encodeURIComponent` 一次并写 `tab=files`；`fileLineOfQuery` 只认十进制正整数的 line、file 非空才认，解析走 `decodeSafe`（`+` → 空格）。router 的 `buildHash` 用 `URLSearchParams` 合并且同名参数 path 覆盖当前值，所以从带 file/line 的详情页再点第二条命中不会留下两个 `file` 参数，`mock` 保留。`crossViewPath` 只在当前地址确有 file/line 时清成空值，不带新参数时三个路径函数一字不变。
4. **命中链接**：`a.r2-item__loc`，可见文字恰为 `path:line`，无 `tabindex`、无 `role`，href 为 `#` + `fileLinePath` 产出 + 有 mock 时接 `&mock=`；修饰键或非左键不拦，走浏览器默认行为。
5. **高亮语义**：只有 `line.n === targetLine` 的那一行加 `tt-viewer__row--target` 与 `aria-current=true`；不传 `targetLine` 时 className 仍是 `tt-viewer__row`、DOM 不变；text 模式跨页按整份文件数行号（`viewerLines.ts`），jsonl 用服务给的 n；行不在或被 filter 滤掉时不高亮。
6. **内核复跑记录**（`recheck-attempt-002-20261203T052936992822Z.log`）：G01 10 passed、R01 1518 passed、V01 `built in`、V02 187 files / 1944 passed、V03 契约检查通过。我在一审提的「应用级探针改动点之后的断言从未真跑过」这一条已经消掉——那些断言（tab/file/line/mock、视图是详情页、全部文件页签 aria-selected、readFile 收到 (task, attempt, path)、查看器标题、恰好一行高亮、行号=2）在改后的门禁上真跑并通过了。

## 4. 阻塞项（两条，都归执行端）

见交差信 blockers 字段：

1. **自动续读要续到目标行**（D03）：改成循环——目标行没读到且 hasMore 为真就再读一页，直到读到目标行、读完、或这次续读没有多出页（页数没长、读失败）才停；读到目标行即停，即使 hasMore 仍为真；不得对服务无限重试。
2. **点回地址里那个文件要再次续读并再次高亮**：不要让上一个文件的状态触发续读，也不要在新文件自己的第一页到达之前烧掉续读标记。

两条都要在 `desktop/web/tests/logs-search-jump.test.tsx` 补用例（目标行在第三页 → 续读到它并高亮；点别的多页文件再点回 → 再次续读并高亮），修完重跑 V02 与 G01/R01。

## 5. 不挡的意见（写在这里，不进阻塞项）

1. **滚动容器要真窗口核一次**：`.tt-viewer__body` 只有 `overflow-x: auto`（`TextViewer.css:43-46`），按 CSS 规则计算出的 `overflow-y` 因此是 `auto`，但这个元素没有高度约束、不是纵向滚动容器，`scrollTop` 赋值很可能是空操作；真正的纵向滚动容器是 `.tt-shell__content`（`App.css:11-15`，`overflow-y: auto`）。`TextViewer.tsx:99-112` 的向上找第一个 `overflowY` 为 auto/scroll 的祖先会停在 `.tt-viewer__body` 上。合同把滚动的核验交给站主真窗口冒烟（Non-goals 明确「不对滚动距离做自动化断言」），实现手法也与站主 12-02 答复的做法一致，所以我不把它写成阻塞项；但站主冒烟时值得确认目标行确实滚进了视野。
2. **`TextViewer.tsx:46-49` 的注释错位**：`filter` 的属性注释被 `targetLine` 的注释挤开（`filter?: string;` 现在没有注释）。两条注释对调即可。
3. **`fileLineOfQuery` 对同名参数取最后一个**，而 `tabOfQuery`/`mockOfQuery` 取第一个。合同没规定，没写断言。若以后要统一口径再改。
4. **执行报告的自述已过时**：报告写 G01 退出码 1、R01-PARTIAL 2 failed、D05 blocked；那是门禁热修补之前的运行结果（attempt 的 checks/01 里 G01 起于 02:14Z，热修补在 02:59Z）。内核复跑（05:29Z）G01 10 passed、R01 1518 passed 全绿。这不是候选的缺陷，但返工时 D05 应按复跑结果写。
5. **合同「错误与重试」一节与 D03 的措辞冲突**（「自动调一次 loadMore」 vs 「自动续读到目标行」）。本片按 DoD 执行即可；建议合同端下一版把这一句改成「自动续读，读到目标行、读完、或这次续读没有多出页就停」，免得再被读成一次。
6. 门禁端记的两条观察（`fileLineOfQuery` 取最后一个、地址前进后退时 TabFiles 不重挂载）合同都没定义，不挡。

## 6. 方法说明

本回合只有只读工具：没有运行命令、没有写文件、没有碰主工作区。所有判断来自合同、候选源码、门禁文件与内核提供的执行/门禁证据；A、B 的成因是我按候选源码逐行推演的结果（推演链条已写在上文，门禁端的诊断与之一致）。

Verdict: REVISE
