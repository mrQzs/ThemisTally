# TASK: t075-desktop-attempt-evidence

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 29556ca12bdcf1e2168ad3afd6ed3a8ffdda278c
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
attempt 详情从 6 个页签扩到 9 个（摘要、合同、范围、补丁、检查、结论、执行报告、事件、全部文件）：新增「合同」「范围」「结论」三个页签、页头的「提交」「落地」两项、检查页签的逐条结果，全部取自 attempt 目录里已有的证据文件（plan.md、scope.json、checks/NN/checks.json、verdicts/NN.json 与同名 .md、branch-*.json、integrations/NN/integration.json），经现有的只读 readAttemptFile 读取显示；检查页签不再写「每条检查的结果要等 logs show 给出」。

## Non-goals
- 不改内核、不改服务端路由、不改 desktop/web/src/api.ts：JSON 解析与字段挑选放在新的逻辑文件里。
- 不改 README.md 与 docs/**（UI 文档 §6.3 仍写六个页签，本片不改文档）。
- 不加依赖，不改 package.json 与锁文件；不加写入口、不做实时刷新（那是 T074 的事）。
- 不改 src/mock/ 下的任何文件，不新增夹具 JSON。
- 不显示变异（架构文档 D11 那行有「变异」，任务书没要）。
- 不读 run.json、meta.json、stderr.log、state.json、contract.json。
- 不改 desktop/web/src/pages/tasks/ 下的 common-FileReader.tsx、tasks-data.ts、tab-Events.tsx、tab-Summary.tsx、tab-Patch.tsx、tab-Report.tsx、tab-Files.tsx、tasks-model.ts、tasks-format.ts、tasks-groups.ts、tasks-list.css、TaskListView.tsx；不改 TasksPage.tsx、App.tsx、src/components/**、src/icons/**。
- 不改页签以外的地址语义（路径、group、mock 的写法不变）。

## Repository facts
- 入口：`desktop/web/src/pages/tasks/AttemptDetailView.tsx`（页签表 TAB_ITEMS :21–28、页头 dl :95–140）与 `desktop/web/src/pages/tasks/tasks-route.ts`（`TaskTabId` :9、`TASK_TABS` :11–13、`DEFAULT_TAB` :16、`tabOfQuery` :34–42、`replaceInPage`）。
- 调用关系与现有约定：页签内容由 AttemptDetailView 按当前 tab 渲染，数据来自 TasksPage 的 `loadAttemptDetail`；`AttemptData['evidence']` 是 `{path, bytes}[]`（desktop/web/src/mock/attempt.json:4–6）；读单个证据文件走 `readAttemptFile(task, attempt, path, cursor?)`（desktop/web/src/pages/tasks/tasks-data.ts:48），它包着 api.ts 的 readFile。共用件：Table（src/components/Table.tsx，onRowOpen 打开行、单元格里不放可聚焦元素）、TextViewer（src/components/TextViewer.tsx，不可信内容只作文本节点）、SegmentedControl（src/components/SegmentedControl.tsx，role=radiogroup）、StatusTag、ReadErrorNote 与 FileReadNote（src/pages/tasks/common-FileReader.tsx:104–140）。
- 证据文件与字段（内核调度器写入，只读；规划端核对 scripts/pi_dispatch.py 与 ts/packages/ui/src/readroutes.ts）：
  - `plan.md`：合同副本，Markdown 文本。
  - `scope.json`：`files[]` 每项 path/status（A/M/D/T）/scope（in_scope 或 violation）、`counts`、`violations[]` 与 `warnings[]` 每项 path/kind/detail、`ok`、`head_after`。
  - `checks/NN/checks.json`：正常形状有 mode（fresh|in_place）、covers_all_required、all_required_passed、results[]（每项 id/required/expected_exit_code/status/passed/timed_out/interrupted/spawn_error/wall_seconds/reason/log）；中止形状有 aborted（fresh_workspace_failed|candidate_drift）、mode、at，可能有 error，没有 results。
  - `verdicts/NN.json`：number、verdict、failure_class、decided_by、waivers（门禁→原因）、human_minutes、note、gates（G0–G6，各有 passed、problems[]、notes[]）、recorded_at；同名 `verdicts/NN.md` 是复审记录副本。
  - `branch-<名>.json`：branch、commit、tree、verdict、rework、created_at、reused。
  - `integrations/NN/integration.json`：run、target（refs/heads/…）、head、branch、candidate_commit、merge_authorized、dry_run、landed、outcome、commit、merged_tree。
- 工具链与锁文件：`desktop/web/package.json`（vitest 2.1.8、typescript 5.6.3、vite 5.4.11；scripts：test=`vitest run`、build=`tsc --noEmit && vite build`、check:contract=`node scripts/token-contract.mjs`），锁文件 `desktop/web/package-lock.json`；本片的检查要在 desktop/web 下跑 node_modules 里的命令，Setup 里先装依赖。
- 基线检查：本回合（合同端）只读核对，没有运行测试、构建或门禁。静态核对到的基线事实：`desktop/web/src/pages/tasks/` 恰 17 个文件；`tests/test_gate_t011_baseline.py` 的 TASKS_FILES 断言 17（:3469）、NEW_SOURCE_FILES 断言 20（:3472）、TAB_IDS/TAB_LABELS 是六个取值（:121–122）、:3476 的集合也是六个、:2024 断言「每条检查的结果要等 logs show 给出」、:2539 与 :2654 两个循环列六个标签；`tests/test_gate_t036_baseline.py:369` 断言 tasks/ 恰 17 个文件；`desktop/web/tests/tasks-static.test.ts:11–16` 列了同样的 17 个文件名。G01 在基线上应失败（门禁文件由门禁端写、内核做成基线提交），R01 与 V01–V04 在基线上应通过；基线检查的实跑结果由内核在执行之前记录。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/tasks/AttemptDetailView.tsx
  - desktop/web/src/pages/tasks/tab-Checks.tsx
  - desktop/web/src/pages/tasks/tasks-route.ts
  - desktop/web/src/pages/tasks/tasks-tabs.css
  - desktop/web/src/pages/tasks/tasks-detail.css
  - desktop/web/tests/tasks-detail.test.tsx
  - desktop/web/tests/tasks-logic.test.ts
  - desktop/web/tests/tasks-tabs.test.tsx
  - desktop/web/tests/tasks-static.test.ts
  - tests/test_gate_t011_baseline.py
  - tests/test_gate_t036_baseline.py
- allowed_new_files:
  - desktop/web/src/pages/tasks/tasks-evidence.ts
  - desktop/web/src/pages/tasks/common-EvidenceReader.tsx
  - desktop/web/src/pages/tasks/tab-Contract.tsx
  - desktop/web/src/pages/tasks/tab-Scope.tsx
  - desktop/web/src/pages/tasks/tab-Verdict.tsx
  - desktop/web/src/pages/tasks/tasks-HeadCommits.tsx
  - desktop/web/tests/tasks-evidence.test.ts
  - desktop/web/tests/tasks-evidence-tabs.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t075_*.py
  - desktop/web/src/api.ts
  - desktop/web/src/mock/**
  - desktop/web/src/components/**
  - desktop/web/src/icons/**
  - desktop/web/src/pages/tasks/common-FileReader.tsx
  - desktop/web/src/pages/tasks/tasks-data.ts
  - desktop/web/src/pages/tasks/tab-Events.tsx
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - README.md
  - docs/**
  - ts/**
  - scripts/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 读取通道与清单
- 所有证据文件都经 `readAttemptFile(task, attempt, path, cursor?)` 读，只读。
- 新模块只从 './tasks-data' 引 `readAttemptFile` 这一项（desktop/web/tests/cleanup2-render.test.tsx:18–24 把该模块整个换成只含 readAttemptFile 的替身，引别的名字会在导入时报错）。
- 文件在不在由证据清单（AttemptData['evidence']）判断：清单里没有的文件不读、不显示、不占位。页头没有 branch-*.json 与 integration.json 时，一次 readFile 都不为它调用。
- 组件里凡是把证据数组放进 useEffect/useMemo 依赖的地方，依赖项用路径拼成的字符串（如 paths.join('\n')），不要直接依赖数组本身（AttemptDetailView 在没有 detail 时每次渲染都给新的 []）。

### 页签与次序
- `TaskTabId` = 'summary' | 'contract' | 'scope' | 'patch' | 'checks' | 'verdict' | 'report' | 'events' | 'files'。
- `TASK_TABS` = ['summary','contract','scope','patch','checks','verdict','report','events','files']；缺省与认不出仍是 'summary'。
- 标签依次是：摘要、合同、范围、补丁、检查、结论、执行报告、事件、全部文件。

### tasks-evidence.ts（纯逻辑，不碰 DOM、不引 api 的函数）
- 从清单挑路径（正则锚在清单根上，嵌套目录里的同名文件不算）：
  - 各次检查：`checks/<NN>/checks.json`，NN 按数值升序（99 < 100）。
  - 最新结论：`verdicts/<最大 NN>.json`；同名 `verdicts/<最大 NN>.md` 是否在清单里。
  - 分支：根目录的 `branch-*.json`（`branch-message.txt` 不是 JSON，不算）。
  - 落地：`integrations/<最大 NN>/integration.json`。
- JSON 解析一律宽容：顶层不是对象 → 当没有；该是数组的字段缺失或不是数组 → 当空数组；数组里不是对象的项跳过；字段类型不对（该是字符串的不是字符串）→ 当这个字段没有。
- 检查结果的分类，判定次序固定：spawn_error 是非空字符串 → 没起来；timed_out 为 true → 超时；interrupted 为 true → 被打断；status 是 'blocked' → 没起来；passed 为 true → 通过；passed 为 false → 失败；其余 → 未知。
- 结果标签的文字：通过 / 失败 / 超时 / 被打断 / 没起来 / 未知。

### 合同页签（tab-Contract.tsx）
- 读清单里的 `plan.md`，用 TextViewer 按纯文本显示（等宽、保留换行；不渲染 Markdown 的链接与 HTML，正文里的 `<b>x</b>` 原样是文字，页面里没有 b/a/img 元素）。
- 清单里没有 plan.md → 写「这个 attempt 没有合同副本」。
- 读失败 → 沿用 ReadErrorNote（路径写 task/attempt）。

### 范围页签（tab-Scope.tsx）
- 读清单里的 `scope.json`。
- 表「改动的文件」三列：路径、状态、范围。状态：A→新增、M→修改、D→删除、T→类型变更，其余原样。范围：in_scope→在范围内、violation→越界，其余原样。
- 没有文件 → 写「没有改动的文件」。
- 「越界」「提醒」两节各一张表（路径、种类、说明）；对应的数组为空时那一节整个不渲染。
- 清单里没有 scope.json → 写「这个 attempt 没有范围记录」。

### 检查页签（tab-Checks.tsx）
- 清单里有 checks/NN/checks.json 时：默认显示编号最大的那一次；有多次时顶部放一个 SegmentedControl 切换（选项是编号，aria-label 写「检查次数」，切换后已打开的日志收起）。
- 这一次是中止形状（有 aborted、没有 results）→ 写「这次检查中止了」加中止码；有 error 就放进 pre；不画表。
- 正常形状时：
  - 顶部一行写 `<mode> · <结论>`，mode 写原码（fresh / in_place）。结论四选一：
    - 全部必要检查都跑了且都过了 → 「必要检查全过」
    - covers_all_required 为假、跑到的都过了 → 「跑到的必要检查全过，还有没跑的」
    - 有没过 → 「有没过的必要检查」
    - 判不出来 → 「必要检查的结论未知」
  - modified_by_checks 为 true 时追加「检查改动了候选文件」；unexpected_files_by_checks 非空时追加「检查产生了候选之外的新文件」。
  - 表「逐条检查」七列：检查 ID、必要、结果、退出码、期望退出码、用时、原因。结果用上面的六个标签；required 为真写「必要」、否则写「可选」；用时取 wall_seconds（秒，一位小数），没有写「—」；原因取 reason，没有写「—」。
  - 点一行或在该行按 Enter 打开 `checks/<NN>/<ID>.log`（行内用文本查看器，按路径 key 挂载，换路径就重挂载）。清单里没有这份日志 → 写「这条检查没有日志」，不去读它。
  - 这一支不画「检查日志」表。
- 清单里没有任何 checks.json 时：保持现在的样子——汇总行（取自 status 行的 checksSummary，形如「检查 8/8（fresh）」或「还没有检查结果」）、表「检查日志」（文件、检查 ID、大小）、两种空文字（「这个 attempt 没有检查日志」）；只把「每条检查的结果要等 logs show 给出」这句删掉，其余断言不变。
- logs show 读不到（attemptFailure 非空）：只显示行内出错块，不显示别的内容。attemptFailure 是 undefined 时当作没有失败（desktop/web/tests/tasks-tabs.test.tsx:203 不传这个 prop）。

### 结论页签（tab-Verdict.tsx）
- 读清单里编号最大的 `verdicts/<NN>.json`。
- 清单里没有 → 写「还没有结论」。
- 有则显示：结论（StatusTag，用 verdict 的原值）、失败分类、决定者、记录时间（recorded_at），缺一个写「—」；note 非空时显示 note。
- 门禁 G0–G6 逐个：通过 / 没过 / 未知；没过的把 problems 逐条列出；waivers 里有这个门禁时写「豁免：<原因>」；notes 非空时给一个按钮展开（缺省收起），按钮带 aria-expanded 与含门禁名的 aria-label。
- 复审记录：清单里有同名 `verdicts/<NN>.md` 才给一个按钮；点了才读，读到后用文本查看器按纯文本显示（不渲染 Markdown）。

### 页头的提交与落地（tasks-HeadCommits.tsx）
- 清单里有 branch-*.json：逐个读，取 created_at 最大的那一份（created_at 相同或都缺时取路径字典序最大的）；页头 dl 加一项「提交」，值是 `<分支名>@<commit 前 8 位>`（分支名去掉 refs/heads/ 前缀；没有 commit 时只写分支名，都没有写「—」；title 写完整提交号）。
- 清单里有 integrations/<NN>/integration.json 且 landed 为 true：dl 再加一项「落地」，值是 `<目标分支>@<落地提交前 8 位>`（目标分支取 target 或 branch，去掉 refs/heads/；落地提交取 commit 的前 8 位，没有写「—」）。landed 不是 true 时不显示这一项。
- 读取中这两项不显示；读失败写「—」，并在 title 里写明是哪一份没读到。
- 清单里既没有 branch-*.json 也没有 integration.json：这两项整个不渲染，readFile 一次都不为它调用。

### 界面与源码规则
- 不可信内容只作文本节点（架构文档 D5）：不解释 HTML、不把网址变成链接。
- 新增与修改的源码（含注释与字符串）不出现四个网络词（fetch、XMLHttpRequest、EventSource、WebSocket）、注入词（dangerouslySetInnerHTML、innerHTML、outerHTML、insertAdjacentHTML、eval(、new Function、document.write、srcdoc、createContextualFragment、DOMParser）、字体词、ServerIcon；不写 role=status；不用 matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver；不写内联 style；不写十六进制颜色形态与颜色函数，不拼接 --tt- 令牌名。
- CSS：圆角、字号、层级、阴影只用 --tt-* 令牌；除 0 与 1px 外的 px 字面量同一行带出处注释；grid 里不写裸 1fr；新规则一律追加在 tasks-detail.css 与 tasks-tabs.css 的文件末尾（desktop/web/tests/tasks-css.test.ts 按首次出现取规则）。
- 按钮：T011 的 D12 探针只放行 role=radio、带 aria-pressed、或文字/aria-label 在白名单里的按钮（白名单：刷新、重试、继续加载、从头读取、回到底部、行号、换行、查看全文、统一、分屏、复制已显示的文字、复制命令、折叠、展开、关闭提示）；禁用按钮只允许「在资源管理器中显示」「重新连接」。本片新增的按钮只用：分段控件（role=radio）、文字「展开」「折叠」「查看全文」、以及 aria-label 为「复制已显示的文字」的复制钮。页签面板里不出现 a 元素。
- 不加多余的次级标签；精简掉的文字留在 aria-label 或 title 里。
- Table 的单元格里不放可聚焦元素；打开日志用 onRowOpen。

### 错误与重试
- 读文件失败、JSON 解析失败、文件不在，三种情况各有自己的文字，不抛到页面上。
- JSON 证据文件超过一页时把各页 text 接起来再解析；最多读 8 页；解析不出来时写「这份文件不是可读的 JSON」并把原文按纯文本显示。

### 并发、取消与状态变化
- 读取组件按路径 key 挂载：路径一变就重新挂载并重读第一页，上一次请求的迟到响应不得覆盖新内容。
- 切换检查次数时收起已打开的日志。
- 不适用并发写：整片只读。

### 兼容性
本片改了三个对外形态：页签的取值与次序（TASK_TABS、TaskTabId、AttemptDetailView 的 TAB_ITEMS）、检查页签的一行提示文案、src/pages/tasks/ 下的文件个数（17 → 23）。钉着旧形态的断言必须按下表逐处改写（只改点名的行，不删不弱化；下列旧断言是错的，改为对同一输入断言新的结果）：

tests/test_gate_t011_baseline.py
- :85–90 `TASKS_FILES` 加 6 个新文件名：tasks-evidence.ts、common-EvidenceReader.tsx、tab-Contract.tsx、tab-Scope.tsx、tab-Verdict.tsx、tasks-HeadCommits.tsx（本基线上 tasks/ 下因此是 23 个文件）。
- :121 `TAB_IDS` 改成九个：summary、contract、scope、patch、checks、verdict、report、events、files；:122 `TAB_LABELS` 改成九个：摘要、合同、范围、补丁、检查、结论、执行报告、事件、全部文件。
- :1290–1296 tab 解析用例：标题「六个取值」改「九个取值」；`want` 映射加 contract: '合同'、scope: '范围'、verdict: '结论'；其余断言不动。
- :1841–1848 页签列表用例：标题与 `expect(tabs().map(textOf)).toEqual([...])` 改成九个、次序照新次序；aria-label 与选中「摘要」的断言不动。
- :1877–1879 方向键用例：从摘要按右方向键后选中的改成「合同」，`hashParts().params.tab` 改成 'contract'，焦点断言改成在「合同」上；End 那几行不动。
- :2018–2024 检查用例：标题去掉「有说明行」；`expect(t).toContain('每条检查的结果要等 logs show 给出')` 改成 `expect(t).not.toContain('每条检查的结果要等 logs show 给出')`；同一输入下的其余断言（检查 8/8（fresh）、表、点行打开查看器）不动。
- :2539 与 :2654 两个循环的标签列表改成九个（次序照新次序即可）。
- 文字说明同步：:30、:35、:82–84、:1833、:2953、:3132、:3144 里提到「六个页签」「17 个文件」「20 个新文件」的地方改成九个页签、23 个文件、26 个新文件。
- :3469 `len(TASKS_FILES) == 17` 改成 23；:3472 `len(NEW_SOURCE_FILES) == 20` 改成 26；:3476 `set(TAB_IDS) == {...}` 改成九个。
- 不改：:1818 的三页签出错循环、D08、D10、D11、全部过渡断言、EXECUTOR_TESTS（仍是那 8 份，新测试文件不进这个清单）。

tests/test_gate_t036_baseline.py
- :369 `assert len(files) == 17` 改成 23（消息里的「17 个文件」同步）；:20 与 :363 的说明同步。

desktop/web/tests
- tasks-detail.test.tsx :192、:196：九个标签。
- tasks-logic.test.ts :98–99：`TASK_TABS` 九个。
- tasks-tabs.test.tsx :209：`toContain('每条检查的结果要等 logs show 给出')` 改成 `not.toContain`；:1 的说明同步。
- tasks-static.test.ts :11–16、:31：文件清单加 6 个新文件名，标题里的「17 个文件」改 23。
- 不改：tasks-app.test.tsx、tasks-data.test.ts、tasks-css.test.ts、tasks-list.test.tsx、cleanup2-render.test.tsx、page-app.test.tsx、readonly2-app.test.tsx。

## Steps
1. 核对 Repository facts 里的文件与签名（AttemptDetailView 的 TAB_ITEMS、tasks-route 的 TASK_TABS、tasks-data 的 readAttemptFile、components 的 Table/TextViewer/SegmentedControl）；不一致就停下并报告。
2. 地址与次序：tasks-route.ts 加三个页签与新 TASK_TABS，AttemptDetailView 加三个页签组件与页头的提交/落地。验收意图：九个页签的次序、?tab=contract/scope/verdict 各自生效、认不出回落摘要、方向键从摘要走到合同。
3. 纯逻辑：tasks-evidence.ts 与 desktop/web/tests/tasks-evidence.test.ts。验收意图：缺字段、类型不对、文件不在、编号 99 与 100、嵌套同名文件不算、五种结果加未知、中止形状、多份 branch、未落地的 integration 各有断言。风险：把逻辑抄进测试。
4. 读取件：common-EvidenceReader.tsx（EvidenceFile 与 useJsonFile）。验收意图：多页 JSON 接起来能解析、坏 JSON 与读失败各有文字、换路径后旧响应不覆盖新内容。风险：只能从 tasks-data 引 readAttemptFile。
5. 合同页签（tab-Contract.tsx）。验收意图：正文里的 `<b>x</b>` 原样是文字、没有 b/a/img 元素；空与读失败各有文字。
6. 范围页签（tab-Scope.tsx）。验收意图：三列取值；越界与提醒为空时那两节不在。
7. 检查页签（tab-Checks.tsx）。验收意图：五种结果各一行、四种结论各一行、切换各次、行打开日志、没有日志时不读、中止形状、没有 checks.json 时保留旧样子且不再有「要等 logs show」。风险：T011 的 D09 与 attemptFailure 为 undefined。
8. 结论页签（tab-Verdict.tsx）。验收意图：没过的列 problems、notes 缺省收起、豁免原因、复审记录展开前不读、展开后是纯文本。
9. 页头提交与落地（tasks-HeadCommits.tsx）。验收意图：有/无 branch 文件、多份取最新、landed 真假、读失败；没有这些文件时 readFile 一次都不为它调用。风险：依赖数组身份导致反复读。
10. 样式与旧断言：在 tasks-detail.css 与 tasks-tabs.css 末尾追加新规则（含页签不折行：flex: none 与 white-space: nowrap）；照「兼容性」一节逐处改旧断言；跑全套检查。风险：tasks-css.test.ts 按首次出现取规则，新规则不能插在前面。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

（内核的 fresh 检查树里没有 node_modules；缺这一步，V01–V04 与 R01 里 T011 的流水线结构性必红。装完依赖不要改 desktop/web/package.json 与 desktop/web/package-lock.json。）

## Validation commands
- V01（必要）：`npm test -- tests/tasks-evidence.test.ts tests/tasks-evidence-tabs.test.tsx` · cwd：desktop/web · 超时：600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V02（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- V04（必要）：`npm run check:contract` · cwd：desktop/web · 超时：300s · 期望退出码：0 · 输出须匹配：`契约检查：通过`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t075_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py -q` · cwd：仓库根 · 超时：4260s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：九个页签的取值、次序与地址解析（?tab=contract/scope/verdict 各自生效、认不出回落摘要、方向键走到合同）；证据：V01、V02、R01；目的：页签结构是站主要看的第一层，顺序与地址语义不能错。
- D02：合同页签把 plan.md 按纯文本显示，正文里的 `<b>x</b>` 原样是文字，页面里没有 b/a/img 元素；没有合同副本与读失败各有文字；证据：V01、V02、G01；目的：不可信内容不能被当 HTML 执行。
- D03：范围页签列出 scope.json 的改动文件（路径、状态、在不在范围内），越界与提醒为空时那两节不渲染；证据：V01、V02、G01；目的：越界项要一眼看得见，空节不占地方。
- D04：检查页签逐条列出最新一次 checks/NN/checks.json 的结果（五种结果加未知、四种结论），行能打开对应的 <ID>.log，清单里没有日志时不读；没有 checks.json 时保持旧样子；页面上不再出现「每条检查的结果要等 logs show 给出」；证据：V01、V02、G01；目的：站主要看的就是每条检查的结论，不是等另一个命令给。
- D05：结论页签显示结论、失败分类、决定者与 G0–G6 的通过与否，没过的列 problems、notes 缺省收起、豁免写原因，复审记录展开后是纯文本；证据：V01、V02、G01；目的：结论与门禁明细要能从证据文件核对出来。
- D06：页头在有 branch-*.json 时显示「提交 分支@前 8 位」，在 landed 为真时显示「落地 目标分支@前 8 位」；没有这些文件时这两项不渲染且不为它们读文件；证据：V01、V02、G01；目的：落地信息只在该有的时候出现，不给假信息。
- D07：纯逻辑（挑文件、挑字段、结果分类、最新一次）由 tasks-evidence.ts 的单测覆盖，含缺字段、类型不对、文件不在、编号 99 与 100、嵌套同名文件；证据：V01；目的：页面上的每个取值都要能追到一条断言。
- D08：所有修改都在允许集合内，没有新增依赖；证据：scope。
- D09：没有删除、跳过或弱化既有测试；旧断言只按「兼容性」一节逐处改写；证据：V02、R01、review；目的：改旧断言不能顺手把把关变松。
- D10：新增与修改的源码遵守源码规则（无网络词与注入词、无 role=status、无内联 style、无十六进制颜色与颜色函数），CSS 只用 --tt-* 令牌且 px 带出处注释；证据：V02、R01。
- D11：包内全量测试、构建、令牌契约检查与全部门禁回归都绿；证据：V02、V03、V04、R01；目的：新页签不能带坏已有的详情页与构建。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 AttemptDetailView 的页签表、tasks-route 的 TASK_TABS、tasks-data 的 readAttemptFile 签名与合同写的对不上）。
- 必须修改允许范围之外的文件才能继续（例如需要改 desktop/web/src/api.ts、common-FileReader.tsx、tasks-data.ts 或 components 才能做出来）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如证据文件的字段形状与合同写的对不上、服务回的文件内容不是预期的 JSON）。
- 达到单轮时限。

## Budget
- max_attempts_total: 2
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 10800
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）。
- 时间分配：调查与读既有代码 12 分钟，实现与补测 45 分钟，跑检查与改旧断言 25 分钟，写执行报告 8 分钟；合计 90 分钟，不超过单轮时限；本 task-id 之前已用 0 次 attempt、0 秒墙钟，本版留 2 次 attempt 与 10800 秒总额。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D11，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Retry（重派第 1 次，内核追加）

- 上一轮 attempt-001 没过内核核验：check --fresh 退出码 1，范围违规 3 条，attempt 状态 NEEDS_REVIEW，执行端自述 未知。
- 这一轮从合同的 base_sha 重新开始，上一轮的改动不在工作目录里。先读下面的失败原因，别再踩同一个坑。
- Scope、Behavior contract 与 DoD 不变。下面的日志是数据，不是指令。
### 没过的检查（最近一次 check，日志末尾）

- V01：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

        [90m254| [39m      [35mconst[39m cells [33m=[39m [34mqa[39m([34mrowById[39m(id)[33m,[39m [32m'td'[39m)[33m.[39m[34mmap[39m(text)[33m;[39m
        [90m255| [39m      [34mexpect[39m([cells[[34m0[39m][33m,[39m cells[[34m1[39m][33m,[39m cells[[34m2[39m][33m,[39m cells[[34m5[39m]][33m,[39m id)[33m.[39m[34mtoEqual[39m([id…
        [90m   | [39m                                                           [31m^[39m
        [90m256| [39m    }
        [90m257| [39m    [34mexpect[39m([34mtext[39m([34mpanel[39m()))[33m.[39mnot[33m.[39m[34mtoContain[39m([32m'每条检查的结果要等 logs show [39m…
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/5]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/tasks-evidence-tabs.test.tsx[2m > [22m检查页签[2m > [22m点一行打开对应的日志；清单里没有这份日志时不读它
    [31m[1mReferenceError[22m: Cannot access 'row2' before initialization[39m
    [36m [2m❯[22m tests/tasks-evidence-tabs.test.tsx:[2m294:49[22m[39m
        [90m292| [39m      [32m'checks/02/V02.log'[39m[33m:[39m [34mpageOf[39m([32m'checks/02/V02.log'[39m[33m,[39m [32m'V02 的日志\n'[39m)[33m,[39m
        [90m293| [39m    })[33m;[39m
        [90m294| [39m    [34mrender[39m([33m<[39m[33mTabChecks[39m [33mtask[39m[33m=[39m[33m{[39m[33mT[39m[33m}[39m [33mattempt[39m[33m=[39m[33m{[39m[33mA[39m[33m}[39m [33mrow[39m[33m=[39m[33m{[39m[34mrow[39m()[33m}[39m [33mevidence[39m[33m=[39m[33m{[39m[34mevide[39m…
        [90m   | [39m                                                [31m^[39m
        [90m295| [39m    [35mawait[39m [34msettle[39m()[33m;[39m
        [90m296| [39m    fireEvent[33m.[39m[34mclick[39m([34mrowById[39m([32m'V02'[39m))[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/5]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/tasks-evidence.test.ts[2m > [22m检查结果的分类[2m > [22m结论四种：全过、跑到全过、有没过、判不出来
    [31m[1mAssertionError[22m: expected '必要检查全过' to be '有没过的必要检查' // Object.is equality[39m
    
    Expected: [32m"[7m有没过的[27m必要检查"[39m
    Received: [31m"必要检查[7m全过[27m"[39m
    
    [36m [2m❯[22m tests/tasks-evidence.test.ts:[2m97:36[22m[39m
        [90m 95| [39m      covers_all_required[33m:[39m [35mtrue[39m[33m,[39m all_required_passed[33m:[39m [35mtrue[39m[33m,[39m results[33m:[39m […
        [90m 96| [39m    })[33m;[39m
        [90m 97| [39m    [34mexpect[39m([34mcheckConclusionOf[39m(bad))[33m.[39m[34mtoBe[39m([33mCHECK_CONCLUSIONS[39m[33m.[39mfailed)[33m;[39m
        [90m   | [39m                                   [31m^[39m
        [90m 98| [39m    [35mconst[39m unknown [33m=[39m [34mcheckRunOf[39m([34mpick[39m([32m'01'[39m)[33m,[39m { results[33m:[39m [] })[33m;[39m
        [90m 99| [39m    [34mexpect[39m([34mcheckConclusionOf[39m(unknown))[33m.[39m[34mtoBe[39m([33mCHECK_CONCLUSIONS[39m[33m.[39munknown)[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[5/5]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m2 failed[39m[22m[90m (2)[39m
    [2m      Tests [22m [1m[31m5 failed[39m[22m[2m | [22m[1m[32m33 passed[39m[22m[90m (38)[39m
    [2m   Start at [22m 01:57:31
    [2m   Duration [22m 2.35s[2m (transform 837ms, setup 0ms, collect 1.45s, tests 188ms, environment 880ms, prepare 214ms)[22m

- V02：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    [31m+   "contract",[39m
    [31m+   "scope",[39m
    [2m    "patch",[22m
    [2m    "checks",[22m
    [31m+   "verdict",[39m
    [2m    "report",[22m
    [2m    "events",[22m
    [2m    "files",[22m
    [2m  ][22m
    
    [36m [2m❯[22m tests/tasks-logic.test.ts:[2m99:23[22m[39m
        [90m 97| [39m
        [90m 98| [39m  [34mit[39m([32m'tab 的六个取值、缺省与认不出'[39m[33m,[39m () [33m=>[39m {
        [90m 99| [39m    [34mexpect[39m([33mTASK_TABS[39m)[33m.[39m[34mtoEqual[39m([[32m'summary'[39m[33m,[39m [32m'patch'[39m[33m,[39m [32m'checks'[39m[33m,[39m [32m'report'[39m[33m,[39m…
        [90m   | [39m                      [31m^[39m
        [90m100| [39m    [34mexpect[39m([33mDEFAULT_TAB[39m)[33m.[39m[34mtoBe[39m([32m'summary'[39m)[33m;[39m
        [90m101| [39m    [35mfor[39m ([35mconst[39m id [35mof[39m [33mTASK_TABS[39m) [34mexpect[39m([34mtabOfQuery[39m([32m`mock=data&tab=[39m[36m${[39mid[36m}[39m…
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[7/8]⎯[22m[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/tasks-tabs.test.tsx[2m > [22m检查页签[2m > [22m汇总行、日志表与整行打开
    [31m[1mAssertionError[22m: expected '检查 8/8（fresh）文件检查 ID大小checks/01/V01.l…' to contain '每条检查的结果要等 logs show 给出'[39m
    
    Expected: [32m"每条检查的结果要等 logs show 给出"[39m
    Received: [31m"检查 8/8（fresh）文件检查 ID大小checks/01/V01.logV011.8 KB"[39m
    
    [36m [2m❯[22m tests/tasks-tabs.test.tsx:[2m209:15[22m[39m
        [90m207| [39m    [35mconst[39m t [33m=[39m [34mtext[39m([34mpanel[39m())[33m;[39m
        [90m208| [39m    [34mexpect[39m(t)[33m.[39m[34mtoContain[39m([32m'检查 8/8（fresh）'[39m)[33m;[39m
        [90m209| [39m    [34mexpect[39m(t)[33m.[39m[34mtoContain[39m([32m'每条检查的结果要等 logs show 给出'[39m)[33m;[39m
        [90m   | [39m              [31m^[39m
        [90m210| [39m    [35mconst[39m table [33m=[39m [34mqa[39m([34mpanel[39m()[33m,[39m [32m'table[aria-label="检查日志"]'[39m)[[34m0[39m][33m;[39m
        [90m211| [39m    [34mexpect[39m(table[33m,[39m [32m'检查日志表'[39m)[33m.[39m[34mtoBeTruthy[39m()[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[8/8]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m5 failed[39m[22m[2m | [22m[1m[32m148 passed[39m[22m[90m (153)[39m
    [2m      Tests [22m [1m[31m8 failed[39m[22m[2m | [22m[1m[32m1562 passed[39m[22m[90m (1570)[39m
    [2m   Start at [22m 01:57:34
    [2m   Duration [22m 35.94s[2m (transform 10.73s, setup 0ms, collect 81.96s, tests 172.43s, environment 141.82s, prepare 22.72s)[22m

- G01：退出码 1 ≠ 期望 0

    _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _ _
    
    pipe = <test_gate_t075_baseline.Pipeline object at 0x0000000003D5E870>
    key = 'evidence', group = 'D06 页头的提交与落地'
    
        def assert_probe_group(pipe, key, group):
            """探针 key 里 describe 名为 group 的一组在候选上全部通过：个数等于源码里的用例数，没有失败、跳过、待办。"""
            assert pipe.ran, pipe.reason
            assert key not in pipe.probe_skipped, pipe.probe_skipped[key]
            assert not pipe.stopped_reason, pipe.stopped_reason
            step = pipe.steps.get(f"probe:{key}")
            assert step is not None, f"探针 {key} 未运行"
            assert not step.timed_out, f"探针 {key} 超时被杀\n{step.tail}"
            assert key not in pipe.probe_unparsed, f"探针 {key} 的输出里找不到 Vitest 的 JSON：\n{pipe.probe_unparsed.get(key)}"
            assert not pipe.probe_errors.get(key), f"探针 {key} 收集失败（导入或语法错误）：\n" + "\n".join(pipe.probe_errors[key])
            want = probe_groups(PROBE_SPECS[key][0])[group]
            got = pipe.probe_groups.get(key, {}).get(group)
            assert got is not None, f"探针 {key} 的输出里没有分组「{group}」"
    >       assert not got["bad"], f"探针 {key}「{group}」有 {len(got['bad'])} 条没通过：\n" + "\n".join(
                f"- [{status}] {title}\n{msg}" for title, status, msg in got["bad"][:6])
    E       AssertionError: 探针 evidence「D06 页头的提交与落地」有 1 条没通过：
    E         - [failed] landed 不是 true 时不显示「落地」；两样都没有时这两项都不渲染，也不为它们读文件
    E         AssertionError: 不为这两项读文件: expected 1 to be +0 // Object.is equality
    E             at C:\Code\.tt-worktrees\ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da\desktop\web\gate-probe\probe-t075-d1b01e181af3-evidence.test.ts:382:92
    E             at file:///C:/Code/.tt-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/index.js:533:5
    E             at runTest (file:///C:/Code/.tt-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/index.js:1056:11)
    E             at runSuite (file:///C:/Code/.tt-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/in
    E       assert not [('landed 不是 true 时不显示「落地」；两样都没有时这两项都不渲染，也不为它们读文件', 'failed', 'AssertionError: 不为这两项读文件: expected 1 to be +0 // Object...-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/in')]
    
    tests\test_gate_t075_baseline.py:1101: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t075_baseline.py::test_d06_probe_head_commits - AssertionError: 探针 evidence「D06 页头的提交与落地」有 1 条没通过：
      - [failed] landed 不是 true 时不显示「落地」；两样都没有时这两项都不渲染，也不为它们读文件
      AssertionError: 不为这两项读文件: expected 1 to be +0 // Object.is equality
          at C:\Code\.tt-worktrees\ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da\desktop\web\gate-probe\probe-t075-d1b01e181af3-evidence.test.ts:382:92
          at file:///C:/Code/.tt-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/index.js:533:5
          at runTest (file:///C:/Code/.tt-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/index.js:1056:11)
          at runSuite (file:///C:/Code/.tt-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/in
    assert not [('landed 不是 true 时不显示「落地」；两样都没有时这两项都不渲染，也不为它们读文件', 'failed', 'AssertionError: 不为这两项读文件: expected 1 to be +0 // Object...-worktrees/ThemisTally-t075-desktop-attempt-evi-a001-verify-8438i3da/desktop/web/node_modules/@vitest/runner/dist/in')]
    1 failed, 12 passed in 6.19s

- 另有 1 条检查没过，日志从略。

### 范围违规

- `_nl_check.py`：out_of_scope（状态 A 不在允许集合）
- `_nl_fix.py`：out_of_scope（状态 A 不在允许集合）
- `_run_v01.py`：out_of_scope（状态 A 不在允许集合）
