# TASK: t077-desktop-host-actions

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: c75aed6eca37a6f3e2a11c7e40a1aecf3b6b50b9
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
任务页（attempt 详情）的三处「第二阶段接入」接通：① 各页签查看器的复制钮真的把「已显示的文字」交给已有的复制函数，结果文案与执行报告页签一致；② 摘要里的外部链接在有宿主时经 window.themisHost.openExternal 打开，取消不写提示、其余失败写一行带网址与原因码的说明；③ 「全部文件」页签去掉行内的禁用按钮，改为证据表上方一个、查看器上方一个「在资源管理器中显示」，有宿主时经 window.themisHost.reveal 打开 attempt 目录与点开的证据文件，没有宿主时两个按钮照旧禁用；禁用态与可点态都带各自的 aria-label。另把 EffortPair 收到的逗号连起来的多个生效档位拆开显示（判断规则不变）。

## Non-goals
- 不改外壳（desktop/shell/**）、不改服务与内核（ts/**、scripts/**）、不改 desktop/web/src/api.ts 的既有导出、不加依赖（package.json 与锁文件一字不改）。
- desktop/web/src/shell/ 下除 DisabledAction.tsx 之外的文件一律不改；DisabledAction.tsx 只加一个可选的 aria-label 转发（见 B7），不改它的其它行为。
- 不做「复制路径」、不做「在资源管理器中显示」的批量版本；不改其他页面的复制与链接（例如 src/writes/WriteConfirmDialog.tsx 的空 onCopy 不在本片）。
- 不在 desktop/web/src/pages/tasks/ 加文件（tests/test_gate_t011_baseline.py:85-93 的 TASKS_FILES 23 项与 desktop/web/tests/tasks-static.test.ts:9-17 钉死同一份清单）。
- 不改 Table.tsx、TextViewer.tsx、LogFollow.tsx、SafeMarkdown.tsx、copyText.ts、CopyNote.tsx、tasks-tabs.css、DisabledAction.css。
- 不改 UI 设计文档与架构文档（本片不动 docs/**）。
- 不改「全部文件」表以外的表格与页签结构；不改行内打开（点行 / 按 Enter）的既有行为。

## Repository facts
（行号是基线 c7a5616858f6f23aeae966b41659a123cee215a5 上读出来的；合同端只读核实，没有跑任何测试或构建。基线检查由内核在执行之前跑过并记录，执行端不必再跑一遍整套测试。）

- 基线检查：内核在执行前跑过 .agent/runs/t077-desktop-host-actions/baseline/01/checks.json——V01 是 Tests 1663 passed、V02 是 built in 1.38s、R01 是 1362 passed（都通过），G01 按预期红（12 failed、2 passed：本片目标还没做）。合同端本回合只读核实，未跑任何命令。
- 宿主接口：desktop/shell/preload.js:16-22——window.themisHost 暴露 openExternal(url)（:19）与 reveal(relPath)（:20），各自只转交一个实参给 ipcRenderer.invoke。desktop/shell/src/host.js:129-144 的 openExternalUrl：URL 不合格回 ok 假 reason 为 bad-url（:130）；确认框回假回 ok 假 reason 为 cancelled（:137）；打开抛错回 ok 假 reason 为 open-failed（:139-141）；成功回 ok 真（:143）。desktop/shell/src/host.js:146-149 的 reveal：路径不合格回 ok 假 reason 为 bad-path，成功回 ok 真。desktop/shell/src/ipc.js:53 一带：来源不对回 forbidden，api 抛错回 internal。desktop/shell/src/hostcheck.js 校验 reveal 的字面（只用正斜杠、不含 ..、冒号与空段）。
- 前端读宿口的范本：desktop/web/src/live/hostSecrets.ts（41 行）——hostBridge() 用类型断言取 window.themisHost；hostHasSecretWindow() 只判成员是不是函数（不调用）；hostOpenSecretWindow 缺能力回 ok 假 reason 为 unavailable，同步抛错 / promise 拒绝 / 回值形状不对回 ok 假 reason 为 internal，ok 真与 ok 假带非空 reason 的形状原样；永不 reject。desktop/web/src/live/ 下现有 10 个文件，没有 hostOpen。
- 任务页源码：desktop/web/src/pages/tasks/ 现有 23 个文件（14 个 .tsx + 6 个 .ts + 3 个 css）。九个页签在 AttemptDetailView.tsx:26-36（摘要、合同、范围、补丁、检查、结论、执行报告、事件、全部文件）。
- 空复制钮共 8 处（onCopy={() => undefined}）：tab-Summary.tsx:59、tab-Files.tsx:91、tab-Events.tsx:93（夹具分支 PagedEvents 的 LogFollow）与 tab-Events.tsx:218（真实分支 FollowEvents 的 LogFollow）、tab-Checks.tsx:224（CheckLog 的 TextViewer）、tab-Contract.tsx:50（合同副本的 TextViewer）、tab-Verdict.tsx:179（复审记录的 TextViewer）、common-EvidenceReader.tsx:141（JSON 证据读不出来时按纯文本显示的 TextViewer）。tab-Scope.tsx 只有表格，没有查看器。
- 复制范本：desktop/web/src/pages/tasks/tab-Report.tsx（39 行）——用 useState 存 CopyResult（:18）、onCopy 写作 onCopy={(text) => { void copyText(text).then(setCopy); }}（:32-34）、下面渲染 <CopyNote result={copy} />（:36）。copyText 与 type CopyResult 从 ../../components 引（:7），CopyNote 从 ../../components/CopyNote 引（:4）。
- 复制实现：desktop/web/src/components/copyText.ts（28 行）——CopyResult 是 copied / unavailable / failed 三选一；COPY_RESULT_TEXT 三条文字逐字是「这个环境没有剪贴板接口」「已复制」「复制失败」；copyText(text, clipboard?) 成功 copied、没有 writeText 时直接回 unavailable 且一次也不调用 writeText（:23-24）、抛错或被拒 failed。desktop/web/src/components/CopyNote.tsx（14 行）——result 为 null 时不渲染任何元素，否则渲染一个 class 为 tt-copy-note 的 p，内容是 COPY_RESULT_TEXT[result]，不设 role。desktop/web/src/components/index.ts:79-80 导出 copyText、COPY_RESULT_TEXT 与 type CopyResult（不导出 CopyNote，CopyNote 从 components/CopyNote 直接引）。
- 复制钮与「已显示的文字」：desktop/web/src/components/TextViewer.tsx:94——交给 onCopy 的文本是过滤后、跳过隐藏行的文字（先滤掉隐藏行，再把每行的文字 join('\n')）；复制钮是 IconButton，aria-label 逐字「复制已显示的文字」（:122）。LogFollow 把 onCopy 透给 TextViewer，所以事件页签的过滤（过滤框）自然生效。
- 摘要链接：desktop/web/src/pages/tasks/tab-Summary.tsx（69 行）——用 useState 存 openLink（:22）；SafeMarkdown 的 onOpenLink 传 setOpenLink（:60）；openLink 非空时在下方写一行 class 为 tasks-tab__note 的 p，文字是「打开外部链接在第二阶段接入：<网址>」（:66）。desktop/web/src/components/SafeMarkdown.tsx:36-43：放行的链接渲染成一个 class 为 tt-md__link 的 button（type 为 button），点时调 onOpenLink(node.url)；不渲染 a 元素、不带网址属性。
- 全部文件页签：desktop/web/src/pages/tasks/tab-Files.tsx（98 行）——FileRow 有 path/size/action 三个字段（:11-15）；COLUMNS 三列「路径」「大小」「操作」（:17-21）；REVEAL_LABEL 逐字「在资源管理器中显示」（:28）；每行一个 DisabledAction（:60-69，label 是 REVEAL_LABEL，reason 缺省「第二阶段接入」，variant ghost、size sm、icon 是 FolderOpenIcon）；点开的文件用 TextViewer（:80-89，onCopy 在 :91）；attemptFailure 非空时提前 return 只给行内出错块（:47-53）。desktop/web/src/pages/tasks/tasks-tabs.css：.tasks-tab 是纵向 flex（:3），.tasks-tab__file-row 是横向 flex（:13），.tasks-tab__note 是小字说明（:25）——本片不动这份 CSS。
- 禁用的写入口组件：desktop/web/src/shell/DisabledAction.tsx（31 行）——DisabledActionProps 只有 label/reason/variant/size/icon；渲染的是 Tooltip 包一个 disabled 的 Button（Button 带类 tt-disabled-action），Button 里面依次是 icon 与 label；不转发任何 aria-label（所以给 DisabledAction 传 aria-label 会被 TypeScript 的多余属性检查挡下）。desktop/web/src/shell/DisabledAction.css 只有一条规则：.tt-disabled-action 设 pointer-events:none——禁用的 button 不派发鼠标事件，靠外层 Tooltip 包裹 span 弹出提示。
- Button 与 Tooltip 的形状：desktop/web/src/components/Button.tsx:14-43——ButtonProps 继承 ButtonHTMLAttributes，未识别的属性经 ...rest 落到原生 button（:36），所以 aria-label 可以原样传下去；desktop/web/src/components/Tooltip.tsx:99-116——Tooltip 用 cloneElement 给子元素加 aria-describedby，外面套一个 class 为 tt-tooltip-wrap 的 span，因此被包的按钮的 parentElement 就是这个 span（tests/test_gate_t011_baseline.py:2144 与 desktop/web/tests/tasks-tabs.test.tsx:336 的悬停用例正是对 b.parentElement 触发 mouseEnter）。
- 表格约定：desktop/web/src/components/Table.tsx 的文件头写明表格单元格里不放可聚焦元素（键盘按行打开）。实现上每行的 tr 上的 tabIndex 是行上的 roving tabindex（键盘按行打开要它），不是单元格里的元素——因此「单元格（tbody td）里没有可聚焦元素」与「行上的 tabindex 照旧」两件事同时成立。
- 思考档位：desktop/web/src/components/EffortPair.tsx（56 行）——effectiveList（:14-19）把字符串当一个值、数组按数组取、空项滤掉；state 的判断是「列表为空 → unknown」「每项都等于要求 → same」「否则 differs」（:33）；多个值用「、」连接（:41-48），每项各自是 .tt-effort__level 元素；differs 时追加一个 tone 为 warning 的 Tag，文案「与要求不同」（:50-57）。desktop/web/src/pages/tasks/tasks-model.ts:32-33 的行类型带 effort_requested 与 effort_effective（都可空）；AttemptDetailView.tsx:108 把两者交给 EffortPair。
- 内核与服务：scripts/pi_dispatch.py:8986 的 status 每行带 effort_requested；:9012-9023 的 _effective_effort：pi 走 events.get 里的 assistant_thinking_levels，collect 已按首次出现次序去重，用英文逗号 join（多个生效档位用英文逗号连成一个字符串）。服务侧 ts/packages/ui/src/readroutes.ts:465-490 的 api.status.get 没有登记白名单，走 redactJson（ts/packages/base/src/secrets.ts:259）的默认口径；effort_requested 与 effort_effective 不是凭据形状的键，原样到界面。
- 目录与证据路径：.agent/runs/<task>/<attempt-NNN>/…（scripts/kit_logs.py:239-243、:384-386 的形式 C 是 runs/task/attempt-NNN）；证据清单是 attempt 目录下的 POSIX 相对路径（kit_logs.py:246-247 的 docstring、:557 的 evidence 数组里每项有 path 与 bytes 两个键）。前端拿到的 attempt 形如 attempt-002，evidence 里的 path 形如 summary.md、checks/01/V01.log。
- 门禁：tests/test_gate_t011_baseline.py（3506 行）——TASKS_FILES 23 项（:85-93），:2961 断言「src/pages/tasks/ 应恰是合同清单里的 23 个文件」；TAB_LABELS 九个页签（:124）；D11 探针（tabs 探针）:2107-2152；TRANS 夹具探针（app 探针）:2364-2382；D12 探针（app 探针）:2495-2570，可用按钮白名单 BUTTON_OK 在 :2496-2497，禁用按钮清单是「在资源管理器中显示」与「重新连接」两项（:2514）；模块 docstring :34 提到「5 个禁用入口」；test_d11_probe_files 的 docstring :3164、test_transitional_app_probe_fixture_values 的 docstring :3178 各有一处旧说法；探针按分组数用例（assert_probe_group），改文字不改 it 条数。desktop/web/tests/tasks-static.test.ts:9-17 钉死同一份 23 个文件名清单，:36-70 钉禁用词、:72-80 钉不渲染 role=status / 不用 matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver / 不写内联 style、:96-108 钉不写十六进制颜色与颜色函数。tests/test_gate_t007_baseline.py:2145-2240 的 EffortPair 探针与 desktop/web/tests/evidence-effort.test.tsx 的既有用例都没有带逗号的输入。tests/test_gate_t074_baseline.py:203-233 只钉 tab-Events 的导出、props、三句文案与 import，全文无 onCopy；tests/test_gate_t075_baseline.py:52 只有 TAB_LABELS，无 onCopy 与按钮个数。
- 改 src/shell/DisabledAction.tsx 不会踩到别的门禁：tests/test_gate_t009_baseline.py:3276-3278 与 tests/test_gate_t011_baseline.py:2830-2832 的 WATCHED 名单里有 src/shell/DisabledAction.tsx，但那两处只比较流水线运行前后的摘要（t009:3301、:3373、断言 :3811；t011:3213-3215），不是与基线比对；仓库里按字节冻结文件的写法是 路径: (字节数, sha256 摘要)（scripts/kit_hub.py:2982-3008 的 FREEZE_ENTRY_RE），全仓库只有 src/icons/index.tsx 两处（t008:106、t009:156）用了这种写法，src/shell/DisabledAction.tsx 没有被任何门禁按字节冻结。tests/test_gate_t045_baseline.py:381-383 的「本片不给按钮加 aria-label（DisabledAction 不接受该 prop）」查的是 HubBindForm.tsx 源码里不出现 aria-label 四个字，与 src/shell/DisabledAction.tsx 无关（那句括号里的说明会过时，断言不动）。
- T077 门禁的探针口径（据 .agent/mailbox/tasks/T077-4-audit-pre/report.md）：D04 探针按 button 的 aria-label 找两个「在资源管理器中显示」按钮，并断言表上方按钮的 aria-label 逐字是「在资源管理器中显示 attempt 目录」（无宿主时那个禁用的按钮也要有）；S4 静态检查要求 tab-Files.tsx 源码里有两处 aria-label 记号、含 tasks-tab__file-row 与 tasks-tab__note、没有「操作」列表头。
- 包内用例的旧断言：desktop/web/tests/tasks-tabs.test.tsx:294（it 标题）、:305（表头数 3）、:311（sizeAt 等于表头数减 2）、:315-317（reveals 5 个且都禁用）、:329-346（悬停 400ms 出「第二阶段接入」，取面板里第一个同名按钮）、:107-124（链接那一行「打开外部链接在第二阶段接入：https://example.com/a?b=1」）；desktop/web/tests/tasks-app.test.tsx:114（it 标题）、:128（reveals 5 个）、:160-182（禁用入口只有「在资源管理器中显示」）。
- 工具链：仓库根用 python -m pytest；desktop/web 是 npm 工程（desktop/web/package.json：test 是 vitest run，build 是 tsc --noEmit 加 vite build，typecheck 是 tsc --noEmit），依赖为 react 18.3.1、vitest 2.1.8、jsdom 25.0.1、typescript 5.6.3。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/tasks/tab-Summary.tsx
  - desktop/web/src/pages/tasks/tab-Files.tsx
  - desktop/web/src/pages/tasks/tab-Events.tsx
  - desktop/web/src/pages/tasks/tab-Checks.tsx
  - desktop/web/src/pages/tasks/tab-Contract.tsx
  - desktop/web/src/pages/tasks/tab-Verdict.tsx
  - desktop/web/src/pages/tasks/common-EvidenceReader.tsx
  - desktop/web/src/components/EffortPair.tsx
  - desktop/web/src/shell/DisabledAction.tsx
  - desktop/web/tests/tasks-tabs.test.tsx
  - desktop/web/tests/tasks-app.test.tsx
  - desktop/web/tests/evidence-effort.test.tsx
  - tests/test_gate_t011_baseline.py
  - desktop/web/src/live/hostOpen.ts
  - desktop/web/tests/live-host-open.test.ts
  - desktop/web/tests/tasks-host-actions.test.tsx
- allowed_new_files:
  - desktop/web/src/live/hostOpen.ts
  - desktop/web/tests/live-host-open.test.ts
  - desktop/web/tests/tasks-host-actions.test.tsx
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t077_*.py、desktop/shell/**、ts/**、scripts/**、desktop/web/src/api.ts、desktop/web/src/shell/DisabledAction.css、desktop/web/src/shell/Logo.tsx、desktop/web/src/shell/PageFrame.tsx、desktop/web/src/shell/PageFrame.css、desktop/web/src/shell/ShellMenu.tsx、desktop/web/src/shell/ShellMenu.css、desktop/web/src/shell/ShellStatusContext.tsx、desktop/web/src/shell/TabBar.tsx、desktop/web/src/shell/TabBar.css、desktop/web/src/shell/TitleBar.tsx、desktop/web/src/shell/TitleBar.css、desktop/web/src/shell/attemptGroups.ts、desktop/web/src/shell/relativeTime.ts、desktop/web/src/shell/router.ts、desktop/web/src/shell/routes.ts、desktop/web/src/shell/shortcuts.ts、desktop/web/src/shell/theme.ts、desktop/web/src/shell/useResolvedTheme.ts、desktop/web/src/shell/useShellConnection.ts、desktop/web/src/components/Table.tsx、desktop/web/src/components/TextViewer.tsx、desktop/web/src/components/LogFollow.tsx、desktop/web/src/components/SafeMarkdown.tsx、desktop/web/src/components/copyText.ts、desktop/web/src/components/CopyNote.tsx、desktop/web/src/pages/tasks/tasks-tabs.css、desktop/web/src/pages/tasks/tab-Patch.tsx、desktop/web/src/pages/tasks/tab-Scope.tsx、desktop/web/src/pages/tasks/tasks-detail.css、desktop/web/src/pages/tasks/tasks-list.css、desktop/web/package.json、desktop/web/package-lock.json、docs/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的字符串逐字写死，实现时照抄。）

- **B1 宿主读取点 desktop/web/src/live/hostOpen.ts（新文件）**
  - 导出：export type HostOpenResult = { ok: true } | { ok: false; reason: string };
  - export function hostHasOpenExternal(): boolean——window.themisHost 的 openExternal 是函数才 true；只判断，不调用宿主。
  - export function hostHasReveal(): boolean——window.themisHost 的 reveal 是函数才 true；只判断，不调用宿主。
  - export function hostOpenExternal(url: string): Promise<HostOpenResult>——只把 url 这一个实参转交出去。
  - export function hostReveal(relPath: string): Promise<HostOpenResult>——只把 relPath 这一个实参转交出去。
  - 语义照 src/live/hostSecrets.ts：没有能力 → ok 假 reason 为 unavailable；同步抛错、promise 拒绝、回值形状不对（不是对象、ok 不是布尔、ok 假而 reason 不是非空字符串）→ ok 假 reason 为 internal；ok 真原样；ok 假带非空 reason 原样；永不 reject（不抛错、不 reject）。
  - 读法照 hostSecrets.ts：用类型断言取 window.themisHost；不写 declare global、不读 window.themisShell、不 import api、不 import 任何组件。

- **B2 复制接通（八个页签组件）**
  - 八处 onCopy={() => undefined} 全部改成与 tab-Report.tsx 同一种写法：onCopy={(text) => { void copyText(text).then(setCopy); }}，并在该查看器下面渲染 <CopyNote result={copy} />；copyText 与 type CopyResult 从 ../../components 引，CopyNote 从 ../../components/CopyNote 引。
  - 复制的文字是查看器「已显示的文字」：TextViewer 交给 onCopy 的就是过滤后、跳过隐藏行的文字（TextViewer.tsx:94）；事件页签走 LogFollow，过滤框过滤之后只复制匹配的行。
  - 复制结果的三条文字只出现在 components/copyText.ts；本片不新写剪贴板代码、不另写结果文案、不在别处写「已复制」这类字面量。
  - 没有剪贴板接口时（navigator.clipboard 没有 writeText）：copyText 直接回 unavailable，一次也不调用 writeText；界面只显示一行「这个环境没有剪贴板接口」。这一情形不产生任何「已显示的文字」的写入断言。
  - 新增的 useState 必须写在该文件里所有提前 return 之前（tab-Summary.tsx、tab-Files.tsx、tab-Events.tsx 的两个分支、tab-Checks.tsx 的两个组件、tab-Contract.tsx、tab-Verdict.tsx、common-EvidenceReader.tsx 里都有提前 return；hook 写在 return 之后会违反 React 的 hook 顺序规则）。
  - 换文件时清掉上一次的结果：所看的文件路径变化时，复制结果回到「没有复制过」（用路径做 key 的子组件，或 useEffect 依赖路径清空，二者选一）。
  - 读失败（渲染的是 FileReadNote 或 ReadErrorNote）时不显示复制结果行。
  - desktop/web/src/pages/tasks/ 下不再出现 onCopy={() => undefined}。

- **B3 摘要里的外部链接（tab-Summary.tsx）**
  - 没有宿主（hostHasOpenExternal() 为假）：行为逐字不变，仍在摘要下方写一行「打开外部链接在第二阶段接入：<网址>」（现在的 :66）。
  - 有宿主：点链接时调 hostOpenExternal(url) 一次（能力判断在点击时才做，渲染期不碰宿主）。
    - ok 真 → 什么都不写；
    - ok 假且 reason 是 cancelled → 什么都不写（用户取消是正常结束）；
    - 其余失败（bad-url、open-failed、internal、forbidden、unavailable）→ 在摘要下方写一行，逐字格式「没能打开外部链接：<网址>（<原因码>）」，原因码是 reason 原文。
  - 每次新的点击先清掉上一行的失败说明；失败行用 .tasks-tab__note，不设 role=status，不是那条唯一的 role=alert。
  - 有宿主时不再把网址记进「第二阶段接入」那一行的状态。

- **B4 「全部文件」页签（tab-Files.tsx）**
  - 证据表去掉「操作」列：表头只剩「路径」「大小」两列；行内不再有按钮；单元格（tbody td）里没有可聚焦元素；Table.tsx 行上的 roving tabindex（tr 上的 tabIndex）照旧保留（点行 / 按 Enter 打开文件的行为照旧，Table.tsx 不改）。
  - 证据表上方放一个「在资源管理器中显示」按钮：有能力时是 Button（variant 为 ghost、size 为 sm、icon 用 FolderOpenIcon），没有能力时是 DisabledAction（label 逐字「在资源管理器中显示」，reason 逐字「第二阶段接入」，variant ghost、size sm、icon 是 FolderOpenIcon）。
  - 点开某个文件后，查看器上方再放一个同样的「在资源管理器中显示」按钮（同样按能力在 Button 与 DisabledAction 之间选）。只要点开了文件就显示，文件读失败时也在；整个 attempt 读不到（页面提前 return，只给行内出错块）时两个按钮都不出现。
  - 两个按钮的可见文字都是「在资源管理器中显示」，禁用态与可点态都各自带 aria-label：表上方那个是「在资源管理器中显示 attempt 目录」，查看器上方那个是「在资源管理器中显示 <证据相对路径>」（aria-label 以可见文字开头）。源码里这两处 aria-label 逐字写进 tab-Files.tsx：可点态写 aria-label="在资源管理器中显示 attempt 目录"，查看器那个写 aria-label={`在资源管理器中显示 ${相对路径}`}。
  - DOM 结构（便于门禁与复审核对）：按钮行的容器是一个 class 为 tasks-tab__file-row 的 div；可点态的 button 是这个 div 的直接子元素；禁用态时同一个 div 里是 DisabledAction 渲染的 span.tt-tooltip-wrap，button 的 parentElement 就是这个 span（悬停提示靠它，.tt-disabled-action 的 pointer-events:none 不改）。不改 tasks-tabs.css。
  - 实参：表上方那个调 hostReveal('runs/' + task + '/' + attempt)；查看器上方那个调 hostReveal('runs/' + task + '/' + attempt + '/' + 证据相对路径)。前端不重复校验路径，交给宿主判（hostcheck.js 拒反斜杠、冒号、空段、. 与 ..）。
  - 失败：ok 假带 reason → 就近写一行，逐字格式「没能在资源管理器中显示 <路径>：<原因码>」（表上方那个写 <task>/<attempt>，查看器上方那个写证据相对路径），用 .tasks-tab__note；换文件自动清掉上一条失败行；ok 真不写任何东西。
  - 没有宿主时这两个按钮禁用，页面其余可见行为与现在一致（表格两列、点行打开、行内出错块、caption 与「跳过的链接 N 个」那一行都照旧）。

- **B5 EffortPair（desktop/web/src/components/EffortPair.tsx）**
  - 只对字符串：按英文逗号拆开，每段去首尾空白，去掉空项；high,xhigh → 两个值 high 与 xhigh；只有逗号与空白 → 空列表。
  - 数组输入照旧（不拆、不去重、不改语义）。
  - 不去重：high,high → 两个 high（显示「high、high」）。
  - 判断规则与类名不变：列表为空 → data-state 为 unknown、显示「生效 未知」；每项都逐字等于要求 → same；否则 differs 并带「与要求不同」的 warning 标签；没有要求时整格仍是「—」。多个值用「、」连接，每项各自是 .tt-effort__level 元素。
  - 空串、缺失（undefined/null）、只有逗号与空白 → 显示「未知」。

- **B6 界面规则**
  - 不动 tasks-tabs.css；按钮行复用 .tasks-tab__file-row；失败行复用 .tasks-tab__note；复制结果用 CopyNote（.tt-copy-note）。
  - 单元格（tbody td）里不放可聚焦元素；出错行不设 role=status，也不进页面里那条唯一的 role=alert。
  - 任务页源码规则照旧：不出现网络词、注入词、字体词、ServerIcon；不用 matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver；不写内联 style；不写十六进制颜色与颜色函数；不拼接 --tt- 令牌名（desktop/web/tests/tasks-static.test.ts 的清单）。
  - T011 D12 的按钮白名单不用改：D12 探针环境没有宿主，两个「在资源管理器中显示」按钮都是禁用的，文字逐字在既有的禁用按钮清单里（tests/test_gate_t011_baseline.py:2514）；可用按钮白名单（:2496-2497）只管可点的按钮，探针里没有可点的这个按钮。

- **B7 DisabledAction 的最小扩展（desktop/web/src/shell/DisabledAction.tsx）**
  - DisabledActionProps 增加一个可选成员，名字逐字是 aria-label（在接口里写成带引号的 'aria-label'?: string），类型 string。
  - 组件把这个值原样转发给内部的 Button（Button 的 props 继承 ButtonHTMLAttributes，...rest 会落到原生 button），所以 DOM 上出现 aria-label 属性。
  - 不传时渲染结果与现在逐字一致（DOM 上不出现 aria-label 属性，label/reason/variant/size/icon 的行为、Tooltip 包裹、tt-disabled-action 类、CSS 一律不动）。
  - 不改这个组件的导出、命名、默认值与渲染结构；其它页面现有用法一个字不动（它们不传 aria-label，行为不变）。
  - 不改 desktop/web/src/shell/DisabledAction.css。

- 边界输入：
  - 宿主对象存在但成员不是函数（openExternal 或 reveal 不是函数）→ 视为没有能力：hostHasOpenExternal() 与 hostHasReveal() 为 false，按钮禁用；调用时回 unavailable。
  - 宿主回 ok 假而 reason 为空串、或 ok 不是布尔这类形状不对的值 → 收敛成 internal（页面写一行带 internal 的失败说明）。
  - 宿主同步抛错或 promise 拒绝 → 收敛成 internal，页面不崩。
  - 打开的证据文件读不到（FileReadNote）→ 查看器上方的「在资源管理器中显示」按钮仍然出现（路径已知），但没有复制结果行。
  - 证据路径里有子目录（checks/01/V01.log）→ 实参是 runs/<task>/<attempt>/checks/01/V01.log，斜杠原样，不做 URL 编码。
  - 同一页签里连续点不同的文件 → 上一次的复制结果与失败行都清掉。
  - EffortPair 的 effective 是数组 → 照旧不拆；是带逗号的字符串 → 按 B5 拆；是空串或只含空白与逗号 → 「未知」。
- 错误与重试：不新增重试机制；失败只写一行说明，用户再点一次就重新调一次宿主。宿主自己弹确认框，界面不重复弹。
- 并发、取消与状态变化：宿主调用是异步的，结果只写到本页签自己的 state；cancelled 是宿主侧的取消，不写提示。不适用写路由那种并发写。
- 兼容性：下列旧断言是错的，改为对同一输入断言新的结果（只改点名的行，其余一字不动，不删不弱化，不改 it 条数）：
  - tests/test_gate_t011_baseline.py（探针是 Python 里的 TS 字符串，改动要过它自带的语法自检）：
    1. :2108 的 it 标题：现在「三列与大小格式、每行「在资源管理器中显示」禁用、整行打开文本查看器、caption 写跳过的链接数」→ 改成「两列与大小格式、表上方与查看器上方各一个禁用的「在资源管理器中显示」、整行打开文本查看器、caption 写跳过的链接数」。
    2. :2112：expect(headersOf(table[0]).length).toBe(3); → .toBe(2);
    3. :2119：const sizeAt = headersOf(table[0]).length - 2; → const sizeAt = headersOf(table[0]).length - 1;
    4. :2124-2126 三行：现在
       ```
       const reveals = qa(table[0], 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(reveals.length, '每行一个禁用入口').toBe(5);
       reveals.forEach((b) => expect(b.disabled, '在资源管理器中显示应禁用').toBe(true));
       ```
       改成
       ```
       const reveals = qa(table[0], 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(reveals.length, '表里没有按钮').toBe(0);
       const panelReveals = qa(panel(), 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(panelReveals.length, '表上方一个禁用入口').toBe(1);
       panelReveals.forEach((b) => expect(b.disabled, '在资源管理器中显示应禁用').toBe(true));
       ```
       并在 :2127 的 fireEvent.click(rows[2]); 与 await settle(); 之后加三行：
       ```
       const openedReveals = qa(panel(), 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(openedReveals.length, '表上方与查看器上方各一个').toBe(2);
       openedReveals.forEach((b) => expect(b.disabled, '在资源管理器中显示应禁用').toBe(true));
       ```
    5. :2364 的 it 标题：现在「详情：页头与 attempt 表外的夹具值；全部文件页签 5 个禁用入口」→ 改成「详情：页头与 attempt 表外的夹具值；全部文件页签表上方一个禁用入口」。
    6. :2378：现在 expect(qa(table, 'button').filter((b) => textOf(b) === '在资源管理器中显示').length).toBe(5); → 改成 expect(qa(table, 'button').filter((b) => textOf(b) === '在资源管理器中显示').length, '表里没有按钮').toBe(0);，并在其后加一行 expect(qa(panel(), 'button').filter((b) => textOf(b) === '在资源管理器中显示').length, '表上方一个禁用入口').toBe(1);
    7. :2559 的 it 标题：现在「每个「在资源管理器中显示」都 disabled；两页上没有别的写入口按钮」→ 改成「「在资源管理器中显示」都 disabled；两页上没有别的写入口按钮」。
    8. :2564-2566 三行：现在
       ```
       const reveals = qa(table, 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(reveals.length).toBe(5);
       reveals.forEach((b) => expect(b.disabled).toBe(true));
       ```
       改成
       ```
       const reveals = qa(table, 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(reveals.length, '表里没有按钮').toBe(0);
       const panelReveals = qa(panel(), 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(panelReveals.length, '表上方一个禁用入口').toBe(1);
       panelReveals.forEach((b) => expect(b.disabled).toBe(true));
       ```
    9. :3164（test_d11_probe_files 的 docstring）：「证据文件表三列与大小格式、每行「在资源管理器中显示」禁用、整行按段打开（jsonl 的隐藏行占位）、caption 的跳过链接数、悬停 400ms 出「第二阶段接入」」→ 改成「证据文件表两列与大小格式、表上方与查看器上方各一个禁用的「在资源管理器中显示」、整行按段打开（jsonl 的隐藏行占位）、caption 的跳过链接数、悬停 400ms 出「第二阶段接入」」。
    10. :3178（test_transitional_app_probe_fixture_values 的 docstring）：「详情页头与全部文件页签 5 个禁用入口」→ 改成「详情页头与全部文件页签表上方一个禁用入口」。
    11. 模块 docstring :34 里那一处「5 个禁用入口」→ 改成「全部文件页签表上方一个禁用入口」（同一句里的其他字样照旧）。
  - desktop/web/tests/tasks-tabs.test.tsx：
    1. :294 的 it 标题：现在「三列与大小格式、禁用入口、整行打开与 caption」→ 改成「两列与大小格式、禁用入口、整行打开与 caption」。
    2. :305：expect(qa(table, 'thead th').length).toBe(3); → .toBe(2);
    3. :311：const sizeAt = qa(table, 'thead th').length - 2; → const sizeAt = qa(table, 'thead th').length - 1;
    4. :315-317 三行：现在
       ```
       const reveals = qa(table, 'button').filter((b) => text(b) === '在资源管理器中显示');
       expect(reveals.length, '每行一个禁用入口').toBe(5);
       reveals.forEach((b) => expect((b as HTMLButtonElement).disabled).toBe(true));
       ```
       改成
       ```
       const reveals = qa(table, 'button').filter((b) => text(b) === '在资源管理器中显示');
       expect(reveals.length, '表里没有按钮').toBe(0);
       const panelReveals = qa(panel(), 'button').filter((b) => text(b) === '在资源管理器中显示');
       expect(panelReveals.length, '表上方一个禁用入口').toBe(1);
       panelReveals.forEach((b) => expect((b as HTMLButtonElement).disabled).toBe(true));
       ```
       并在点开 rows[2] 之后加：面板里这样的按钮恰 2 个且都禁用。
  - desktop/web/tests/tasks-app.test.tsx：
    1. :128：现在 expect(qa(table, 'button').filter((b) => text(b) === '在资源管理器中显示').length).toBe(5); → 改成 expect(qa(table, 'button').filter((b) => text(b) === '在资源管理器中显示').length, '表里没有按钮').toBe(0);，并在其后加一行 expect(qa(document, 'main button').filter((b) => text(b) === '在资源管理器中显示').length, '表上方一个禁用入口').toBe(1);
  - desktop/web/tests/evidence-effort.test.tsx：追加用例（既有用例一条不删、不弱化）：high,xhigh 对 requested 为 high 时显示「要求 high · 生效 high、xhigh 与要求不同」且 data-state 为 differs、带「与要求不同」；high 对 high 仍是「要求 high · 生效 high」、data-state 为 same、不带标签；空串、只有逗号与空白、缺失都是「要求 high · 生效 未知」、data-state 为 unknown；high,high 显示「high、high」且不去重；数组输入（high 与 max）照旧。
  - 看过、确认不用改：tests/test_gate_t011_baseline.py 的 D11 悬停提示用例（:2138-2152，取面板里第一个同名按钮；改后就是表上方那个，它的 parentElement 仍是 Tooltip 的包裹 span，提示文字仍是「第二阶段接入」）、链接文字用例（:1941-1952：探针没有宿主，那一行逐字不变）、D12 的按钮白名单与禁用清单（:2496-2497、:2514）、D12 的 a[href] 检查（:2524-2527）、tests/test_gate_t007_baseline.py 的 EffortPair 探针（没有带逗号的输入）、desktop/web/tests/tasks-tabs.test.tsx:329-346 的悬停用例与 :107-124 的链接文字用例、desktop/web/tests/tasks-app.test.tsx:160-182 的禁用入口用例、desktop/web/tests/tasks-static.test.ts（文件清单与源码规则都因本片而不变）、desktop/web/tests/tasks-evidence-tabs.test.tsx（T075 的页签用例，不碰查看器复制钮）、tests/test_gate_t045_baseline.py:381-383（查的是 HubBindForm.tsx 的源码，与本片改 src/shell/DisabledAction.tsx 无关）。

## Steps
1. 读 Repository facts 里点名的文件（八个页签组件、common-EvidenceReader.tsx、components/EffortPair.tsx、components/copyText.ts、components/CopyNote.tsx、components/TextViewer.tsx、components/SafeMarkdown.tsx、components/Button.tsx、components/Tooltip.tsx、shell/DisabledAction.tsx、shell/DisabledAction.css、live/hostSecrets.ts、tasks-tabs.css、scripts/pi_dispatch.py、scripts/kit_logs.py、ts/packages/ui/src/readroutes.ts、desktop/web/package.json），确认符号与本合同时一致；不一致就停下报告，不要照抄本文的行号。
2. desktop/web/src/live/hostOpen.ts（新）：按 B1 写四个导出；语义照 hostSecrets.ts；只转交一个实参；永不 reject；不 import 任何组件或 api。
3. desktop/web/src/shell/DisabledAction.tsx：按 B7 加一个可选的带引号成员 aria-label 并转发给内部 Button；不传时渲染与现在逐字一致；不碰 CSS、不碰其它页面的用法。
4. 八个页签组件：按 B2 把八处 onCopy={() => undefined} 换成 copyText 加 CopyNote；useState 写在提前 return 之前；换文件清掉结果；读失败时不显示结果行。
5. tab-Summary.tsx：按 B3 接外部链接（无宿主逐字不变；有宿主点一次调一次；ok 与 cancelled 不写字；其余写一行「没能打开外部链接：<网址>（<原因码>）」）。
6. tab-Files.tsx：按 B4 去掉「操作」列与行内按钮；表上方与查看器上方各一个「在资源管理器中显示」（可点态是 Button、禁用态是 DisabledAction，两态都带各自的 aria-label；按钮行是 .tasks-tab__file-row，可点态按钮是该 div 的直接子元素）；实参分别是 runs/<task>/<attempt> 与 runs/<task>/<attempt>/<证据路径>；失败写一行；不改 tasks-tabs.css。
7. components/EffortPair.tsx：按 B5 只对字符串按英文逗号拆（去首尾空白、去空项、不去重），数组照旧，判断规则与类名不变。
8. desktop/web/tests/live-host-open.test.ts（新）：按 B1 写用例——能力判断不调用宿主（挂一个会记账的假宿主，断言记账为零）；没有能力 → unavailable；同步抛错 / promise 拒绝 / 形状不对 → internal；ok 真与 ok 假带 cancelled 原样；永不 reject（用例里不出现未捕获的拒绝）；用例结束后把 window.themisHost 删掉。
9. desktop/web/tests/tasks-host-actions.test.tsx（新）：按 B3、B4、B7 写用例——有宿主时点摘要链接调 openExternal 恰一次（ok 与 cancelled 都不写失败行，bad-url / open-failed / internal / forbidden 各写一行且含网址与原因码）；没有宿主时那一行逐字是「打开外部链接在第二阶段接入：<网址>」；表上方按钮调 reveal 恰一次且实参逐字是 runs/<task>/<attempt>；点开文件后查看器上方按钮调 reveal 恰一次且实参逐字是 runs/<task>/<attempt>/<证据路径>；bad-path 写一行失败说明；没有宿主时两个按钮都禁用、且两个按钮都带各自的 aria-label；有宿主时两个按钮也各带各自的 aria-label，且表上方按钮的 parentElement 是 .tasks-tab__file-row 那个 div。假宿主挂在 window.themisHost 上，用例结束后删掉；剪贴板照 desktop/web/tests/cleanup2-render.test.tsx 的 withNavigatorClipboard 写法。
10. desktop/web/tests/tasks-tabs.test.tsx：按「兼容性」一节逐处改，并追加复制用例（点查看器的复制钮把已显示的文字交给 copyText，三种剪贴板情形各显示对应文案；没有剪贴板接口时只出现「这个环境没有剪贴板接口」这一行；事件页签过滤之后只复制匹配的行；换文件清掉上一次的结果）。
11. desktop/web/tests/tasks-app.test.tsx：按「兼容性」一节改那一处；desktop/web/tests/evidence-effort.test.tsx：按「兼容性」一节追加用例。
12. tests/test_gate_t011_baseline.py：按「兼容性」一节逐处改（十一处），只改点名的行，it 条数不变。
13. 跑 Validation commands 里与改动相关的检查，记录命令与结果；写执行报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了它 V01、V02 结构性必红。装依赖之后不要改 desktop/web/package.json 与 desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t077_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py -q` · cwd：仓库根 · 超时：4500s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：宿主读取点成立——desktop/web/src/live/hostOpen.ts 导出 HostOpenResult、hostHasOpenExternal、hostOpenExternal、hostHasReveal、hostReveal；能力判断不调用宿主；unavailable、internal、原样三类都有用例；永不 reject；只转交一个实参；证据：V01、G01；目的：页面只经一个口子碰宿主，坏回值不会炸界面。
- D02：复制接通——八处查看器的复制钮都把「已显示的文字」交给 copyText，三种剪贴板情形各显示对应文案（文案只在 copyText.ts）；没有剪贴板接口时只显示「这个环境没有剪贴板接口」这一行且不写任何内容；事件页签过滤之后只复制匹配的行；换文件清掉上一次的结果；src/pages/tasks/ 下不再有空 onCopy；证据：V01、G01；目的：复制到的是用户看到的那些行。
- D03：摘要链接——有宿主时点一次调一次 openExternal；ok 与 cancelled 都不写字；bad-url、open-failed、internal、forbidden 各写一行（含网址与原因码）；没有宿主时那一行逐字不变；证据：V01、G01；目的：链接真能打开，失败时说得清为什么。
- D04：全部文件页签——表头两列、表里没有按钮、单元格（tbody td）里没有可聚焦元素而行上的 roving tabindex 照旧；表上方与查看器上方各一个「在资源管理器中显示」，禁用态与可点态都带各自的 aria-label（「在资源管理器中显示 attempt 目录」「在资源管理器中显示 <证据相对路径>」）；可点态按钮是 .tasks-tab__file-row 的直接子元素；reveal 的实参恰为 runs/<task>/<attempt> 与 runs/<task>/<attempt>/<证据路径>，各一次；没有宿主时两个按钮禁用且悬停提示仍是「第二阶段接入」；失败写一行；证据：V01、G01；目的：目录与点开的文件能在资源管理器里定位到。
- D05：思考档位拆值——high,xhigh 对 high 显示「生效 high、xhigh」并带「与要求不同」；high 不带标记；空串、缺失、只有逗号与空白显示「未知」；数组输入照旧；不去重；证据：V01、G01；目的：一个运行里出现过的多个档位要看得见。
- D06：旧断言按写死的改法改过——T011 的十一处、tasks-tabs.test.tsx 的四处、tasks-app.test.tsx 的一处逐处照「兼容性」一节改；it 条数不变；既有用例一条不删、不跳过、不弱化；证据：G01、R01、V01；目的：门禁与新行为对齐，不削弱门禁。
- D07：界面规则——不动 tasks-tabs.css；按钮行复用 .tasks-tab__file-row；失败行复用 .tasks-tab__note；单元格（tbody td）里没有可聚焦元素；出错行不设 role=status；两个按钮在禁用态与可点态都带各自的 aria-label 且以可见文字开头；DisabledAction 除新增一个可选 aria-label 转发外渲染逐字不变（其它页面不受影响）；证据：V01、G01、R01、review；目的：键盘与读屏都能用，共享组件的其它用法不受影响。
- D08：范围与依赖——所有修改都在允许集合内（scope 报告无越界，含新增允许的 desktop/web/src/shell/DisabledAction.tsx）；src/pages/tasks/ 仍恰 23 个文件；package.json 与锁文件一字未改；没有新增依赖；证据：scope、review。
- D09：检查全绿——V01、V02、G01、R01 都过；证据：V01、V02、G01、R01。
- D10：执行报告逐项说明 D01–D09，列出自检命令与结果、遗留问题与阻塞原因；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 window.themisHost 的成员名、八处空 onCopy 的位置、TASKS_FILES 的 23 项、TAB_LABELS 的九个页签、TextViewer 交给 onCopy 的文本口径、DisabledAction 的 props 与渲染结构）。
- 必须修改允许范围之外的文件才能继续（例如要改 desktop/shell/**、ts/**、scripts/**、desktop/web/src/api.ts、TextViewer.tsx、LogFollow.tsx、SafeMarkdown.tsx、copyText.ts、CopyNote.tsx、tasks-tabs.css、DisabledAction.css、在 src/pages/tasks/ 加文件、或加依赖）。
- 重新核对后发现有门禁按字节冻结 desktop/web/src/shell/DisabledAction.tsx（按 路径: (字节数, sha256 摘要) 的写法冻结），或改它会让 tests/test_gate_t009_baseline.py 与 tests/test_gate_t011_baseline.py 的 WATCHED 断言变红——停下报告，不要自行改那份门禁。
- 有不在「兼容性」一节点名的门禁文件因为本片的新文案、新按钮或新的字面数而失败：停下报告，不要改那份门禁。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与核实事实 20 分钟；hostOpen、DisabledAction 的最小扩展与八个页签的复制接通 30 分钟；摘要链接 15 分钟；全部文件页签 25 分钟；EffortPair 10 分钟；三份新用例与两份旧用例 40 分钟；改 T011 门禁 15 分钟；跑检查与写报告 25 分钟；合计约 3 小时（单轮 90 分钟）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D10，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Rework（返工第 1 轮，内核追加）

- 基线 `0ac0623b9db9786250ce5ddba155979c2ce330b3` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D04（blocked）：表头两列、表里无按钮、tbody td 无可聚焦元素、行 roving tabindex 照旧；表上方与查看器上方各一个「在资源管理器中显示」，可点态 Button/禁用态 DisabledAction，两态各带 aria-label（「在资源管理器中显示 attempt 目录」「在资源管理器中显示 <证据路径>」），按钮行复用 .tasks-tab__file-row、可点态按钮是其直接子元素；bad-path 等失败写一行；没宿主两按钮禁用且悬停仍是「第二阶段接入」——这些 V01（tasks-host-actions）与 T077 D04 探针的非实参断言都过。唯一没过：reveal …
- D09（blocked）：V01（1692 passed）、V02（built）全绿；R01 相关门禁 T007/T009/T011/T045/T074/T075 全绿；G01 因 D04 探针双重 runs/ 笔误有 1 条红（13 过）。该红非实现问题、门禁禁改，需合同端修正探针（RUN 去 'runs/' 或断言改 [[RUN]]）后 G01 才能退出码 0，故 D09 标 blocked。

## Rework（返工第 2 轮，内核追加）

- 基线 `c75aed6eca37a6f3e2a11c7e40a1aecf3b6b50b9` 是 attempt-002 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 门禁端在上一轮之后改过基准测试（热修补）：工作目录里的基准测试是新的。上一轮对着旧测试的检查结果不作数，先把合同的检查跑一遍，以新的基准测试为准。
- 上一轮如果为了对上旧测试写过绕路（凑记号的注释、迁就旧测试里错误断言的代码），热修补之后就用不着了，这一轮撤掉：留着会让门禁的检查变空心。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 终审列的阻塞项（原文）

（这个候选之后终审没有退回执行端：以合同与新的基准测试为准）

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D09（blocked）：V01（1693 passed）、V02（built in 1.59s）、R01 相关七份门禁（240 passed）全绿；G01 因门禁探针自身差一笔而退出码 1（1 failed, 13 passed）。阻塞原因：tests/test_gate_t077_baseline.py 的 PROBE_ACTIONS「D04 全部文件页签」第二个 it，探针第 400 行（门禁源码第 688 行）expect(host.reveal.mock.calls[2]).toEqual([RUN + '/notes/没有.txt'])。该 it 里 reveal 实际被调 4 次（表上方 1 次、查看器…
- 限制：G01 未通过（1 failed, 13 passed），原因如上，属门禁探针差一笔，非实现问题；在门禁修正前 D09 只能标 blocked。
- 限制：R01 只跑了与本片改动相关的七份门禁（t002/t007/t009/t011/t045/t074/t075，240 passed），没有跑全量 74 份；其余门禁不引用本片改动的文件。
- 限制：为复现探针失败详情，曾把门禁夹具生成的探针临时写到 desktop/web/gate-probe/ 单跑并打印 mock.calls，跑完即删（该目录在 .gitignore 内），git status 除本轮改动外干净。
