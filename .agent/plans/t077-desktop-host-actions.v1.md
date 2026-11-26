# TASK: t077-desktop-host-actions

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: c1e4898ae5ec17cbcfd711ce663f817b6714f0d1
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
任务页（attempt 详情）的三处「第二阶段接入」接通：① 各页签查看器的复制钮真的把「已显示的文字」交给已有的复制函数，结果文案与执行报告页签一致；② 摘要里的外部链接在有宿主时经 `window.themisHost.openExternal` 打开，取消不写提示、其余失败写一行带网址与原因码的说明；③ 「全部文件」页签去掉行内的禁用按钮，改为证据表上方一个、查看器上方一个「在资源管理器中显示」，有宿主时经 `window.themisHost.reveal` 打开 attempt 目录与点开的证据文件，没有宿主时两个按钮照旧禁用。另把 `EffortPair` 收到的逗号连起来的多个生效档位拆开显示（判断规则不变）。

## Non-goals
- 不改外壳（`desktop/shell/**`）、不改服务与内核（`ts/**`、`scripts/**`）、不改 `desktop/web/src/api.ts` 的既有导出、不加依赖（`package.json` 与锁文件一字不改）。
- 不做「复制路径」、不做「在资源管理器中显示」的批量版本；不改其他页面的复制与链接（例如 `src/writes/WriteConfirmDialog.tsx` 的空 `onCopy` 不在本片）。
- 不在 `desktop/web/src/pages/tasks/` 加文件（`tests/test_gate_t011_baseline.py:2961` 与 `desktop/web/tests/tasks-static.test.ts:9-17` 钉死恰 23 个）。
- 不改 `Table.tsx`、`TextViewer.tsx`、`LogFollow.tsx`、`SafeMarkdown.tsx`、`copyText.ts`、`CopyNote.tsx`、`DisabledAction.tsx`、`tasks-tabs.css`。
- 不改 UI 设计文档与架构文档（本片不动 `docs/**`）。
- 不改「全部文件」表以外的表格与页签结构；不改行内打开（点行 / 按 Enter）的既有行为。

## Repository facts
（行号是基线 `c7a5616858f6f23aeae966b41659a123cee215a5` 上读出来的；合同端只读核实，没有跑任何测试或构建。基线检查由内核在执行之前跑过并记录，执行端不必再跑一遍整套测试。）

- 宿主接口：`desktop/shell/preload.js:16-22`——`window.themisHost` 暴露 `openExternal(url)`（:19）与 `reveal(relPath)`（:20），各自只转交一个实参给 `ipcRenderer.invoke`。`desktop/shell/src/host.js:129-144` 的 `openExternalUrl`：`isExternalUrl` 不合格回 `{ok:false,reason:'bad-url'}`（:130）；确认框回假回 `{ok:false,reason:'cancelled'}`（:137）；打开抛错回 `{ok:false,reason:'open-failed'}`（:139-141）；成功回 `{ok:true}`（:143）。`desktop/shell/src/host.js:146-149` 的 `reveal`：路径不合格回 `{ok:false,reason:'bad-path'}`，成功回 `{ok:true}`。`desktop/shell/src/ipc.js:53` 一带：来源不对回 `forbidden`，api 抛错回 `internal`。`desktop/shell/src/hostcheck.js` 校验 `reveal` 的字面（只用正斜杠、不含 `..`、冒号与空段）。`desktop/shell/src/host.js:229-233` 的返回对象里 `openExternal` 与 `reveal` 都在。
- 前端读宿口的范本：`desktop/web/src/live/hostSecrets.ts`（41 行）——`hostBridge()` 用类型断言取 `window.themisHost`；`hostHasSecretWindow()` 只判 `typeof host?.openSecretWindow === 'function'`（不调用）；`hostOpenSecretWindow` 缺能力回 `{ok:false,reason:'unavailable'}`，同步抛错 / promise 拒绝 / 回值形状不对回 `{ok:false,reason:'internal'}`，`{ok:true}` 与 `{ok:false,reason:<非空字符串>}` 原样；永不 reject。`desktop/web/src/live/` 下现有 10 个文件（attemptNotices、connection、events、fileFollow、hostRepos、hostSecrets、hostSettings、mode、transport、useLiveStatus），没有 hostOpen。
- 任务页源码：`desktop/web/src/pages/tasks/` 现有 23 个文件（14 个 .tsx + 6 个 .ts + 3 个 css）。九个页签在 `AttemptDetailView.tsx:26-36`（摘要、合同、范围、补丁、检查、结论、执行报告、事件、全部文件）。
- **空复制钮共 8 处**（`onCopy={() => undefined}`）：`tab-Summary.tsx:59`、`tab-Files.tsx:91`、`tab-Events.tsx:93`（夹具分支 PagedEvents 的 LogFollow）与 `tab-Events.tsx:218`（真实分支 FollowEvents 的 LogFollow）、`tab-Checks.tsx:224`（CheckLog 的 TextViewer）、`tab-Contract.tsx:50`（合同副本的 TextViewer）、`tab-Verdict.tsx:179`（复审记录的 TextViewer）、`common-EvidenceReader.tsx:141`（JSON 证据读不出来时按纯文本显示的 TextViewer）。`tab-Scope.tsx` 只有表格，没有查看器。
- 复制范本：`desktop/web/src/pages/tasks/tab-Report.tsx`（39 行）——`const [copy, setCopy] = useState<CopyResult | null>(null)`（:18）、`onCopy={(text) => { void copyText(text).then(setCopy); }}`（:32-34）、`<CopyNote result={copy} />`（:36）。`copyText` 与 `type CopyResult` 从 `../../components` 引（:7），`CopyNote` 从 `../../components/CopyNote` 引（:4）。
- 复制实现：`desktop/web/src/components/copyText.ts`（28 行）——`CopyResult = 'copied' | 'unavailable' | 'failed'`；`COPY_RESULT_TEXT` 三条文字逐字是「这个环境没有剪贴板接口」「已复制」「复制失败」；`copyText(text, clipboard?)` 成功 `copied`、缺 writeText `unavailable`、抛错或被拒 `failed`。`desktop/web/src/components/CopyNote.tsx`（14 行）——`result` 为 null 时不渲染任何元素，否则 `<p className="tt-copy-note">{COPY_RESULT_TEXT[result]}</p>`，不设 role。`desktop/web/src/components/index.ts:79-80` 导出 `copyText`、`COPY_RESULT_TEXT` 与 `type CopyResult`（**不导出 CopyNote**，CopyNote 从 `components/CopyNote` 直接引）。
- 复制钮与「已显示的文字」：`desktop/web/src/components/TextViewer.tsx:94`——交给 `onCopy` 的文本是过滤后、跳过隐藏行的文字（`rows.filter(({line}) => line.hidden == null).map(...).join('\n')`）；`:91-93` 过滤时先滤掉隐藏行；复制钮是 `IconButton`，aria-label 逐字「复制已显示的文字」（:122）。`LogFollow` 把 `onCopy` 透给 TextViewer，所以事件页签的过滤（过滤框）自然生效。
- 摘要链接：`desktop/web/src/pages/tasks/tab-Summary.tsx`（69 行）——`const [openLink, setOpenLink] = useState<string | null>(null)`（:22）；`SafeMarkdown` 的 `onOpenLink={setOpenLink}`（:60）；`{openLink != null && <p className="tasks-tab__note">打开外部链接在第二阶段接入：{openLink}</p>}`（:66）。`desktop/web/src/components/SafeMarkdown.tsx:36-43`：放行的链接渲染成 `<button type="button" className="tt-md__link">`，点时 `onOpenLink(node.url)`；**不渲染 a 元素、不带网址属性**。
- 全部文件页签：`desktop/web/src/pages/tasks/tab-Files.tsx`（98 行）——`FileRow` 有 path/size/action 三个字段（:11-15）；`COLUMNS` 三列「路径」「大小」「操作」（:17-21）；`REVEAL_LABEL` 逐字「在资源管理器中显示」（:28）；每行一个 `DisabledAction`（:60-69，label 是 REVEAL_LABEL，reason 缺省「第二阶段接入」，variant ghost、size sm、icon 是 `FolderOpenIcon`）；点开的文件用 `TextViewer`（:80-89，`onCopy` 在 :91）；`attemptFailure != null` 时提前 return 只给行内出错块（:47-53）。`desktop/web/src/shell/DisabledAction.tsx`（31 行）——`Tooltip` 包一个 `disabled` 的 `Button`，`reason` 缺省逐字「第二阶段接入」。`desktop/web/src/pages/tasks/tasks-tabs.css`：`.tasks-tab` 是纵向 flex（:3），`.tasks-tab__file-row` 是横向 flex（:13），`.tasks-tab__note` 是小字说明（:25）——**本片不动这份 CSS**。
- 表格约定：`desktop/web/src/components/Table.tsx` 的文件头写明表格单元格里不放可聚焦元素（键盘按行打开）。
- 思考档位：`desktop/web/src/components/EffortPair.tsx`（56 行）——`effectiveList`（:14-19）把字符串当一个值、数组按数组取、空项滤掉；`state` 的判断是「列表为空 → unknown」「每项都等于要求 → same」「否则 differs」（:33）；多个值用「、」连接（:41-48），每项各自是 `.tt-effort__level` 元素；`differs` 时追加 `Tag tone="warning"` 文案「与要求不同」（:50-57）。`desktop/web/src/pages/tasks/tasks-model.ts:32-33` 的行类型带 `effort_requested?: string | null` 与 `effort_effective?: string | null`；`AttemptDetailView.tsx:108` 把两者交给 `EffortPair`。
- 内核与服务：`scripts/pi_dispatch.py:8986` 的 status 每行带 `effort_requested`；`:9012-9023` 的 `_effective_effort`：pi 走 `events.get("assistant_thinking_levels")`，collect 已按首次出现次序去重，`",".join(shown) or None`（多个生效档位用英文逗号连成一个字符串）。服务侧 `ts/packages/ui/src/readroutes.ts:465-490` 的 `api.status.get` **没有登记白名单**（`redaction.ts` 里的 `HUB_STATUS_ALLOW`、`CONFIG_ALLOW` 等是别的路由的），走 `redactJson`（`ts/packages/base/src/secrets.ts:259`）的默认口径；`effort_requested`/`effort_effective` 不是凭据形状的键，原样到界面。
- 目录与证据路径：`.agent/runs/<task>/<attempt-NNN>/…`（`scripts/kit_logs.py:239-243`、`:384-386` 的形式 C 是 `runs/task/attempt-NNN`）；证据清单是 attempt 目录下的 POSIX 相对路径（`kit_logs.py:246-247` 的 docstring「attempt 之下递归枚举的普通文件 [(POSIX 相对路径, 字节数)]」、`:557` 的 `"evidence": [{"path": rel, "bytes": size}]`）。前端拿到的 `attempt` 形如 `attempt-002`，`evidence[].path` 形如 `summary.md`、`checks/01/V01.log`。
- 门禁：`tests/test_gate_t011_baseline.py`（3506 行）——`TASKS_FILES` 23 项（:85-93），`:2961` 断言「src/pages/tasks/ 应恰是合同清单里的 23 个文件」；`TAB_LABELS` 九个页签（:124）；D11 探针（tabs 探针）:2107-2152；TRANS 夹具探针（app 探针）:2364-2382；D12 探针（app 探针）:2495-2570，可用按钮白名单 `BUTTON_OK` 在 :2496-2497，禁用按钮清单 `['在资源管理器中显示','重新连接']` 在 :2514；模块 docstring :34 提到「5 个禁用入口」；`test_d11_probe_files` 的 docstring :3164、`test_transitional_app_probe_fixture_values` 的 docstring :3178 各有一处旧说法；探针按分组数用例（`assert_probe_group`），**改文字不改 it 条数**。`desktop/web/tests/tasks-static.test.ts:9-17` 钉死同一份 23 个文件名清单，`:36-70` 钉禁用词（网络词、注入词、字体词、ServerIcon）、`:72-80` 钉不渲染 role=status / 不用 matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver / 不写内联 style、`:96-108` 钉不写十六进制颜色与颜色函数。`tests/test_gate_t007_baseline.py:2145-2240` 的 EffortPair 探针与 `desktop/web/tests/evidence-effort.test.tsx` 的既有用例都**没有带逗号的输入**。`tests/test_gate_t074_baseline.py:203-233` 只钉 tab-Events 的导出、props、三句文案与 import，全文无 `onCopy`；`tests/test_gate_t075_baseline.py:52` 只有 `TAB_LABELS`，无 `onCopy` 与按钮个数。
- 包内用例的旧断言：`desktop/web/tests/tasks-tabs.test.tsx:294`（it 标题）、`:305`（表头数 3）、`:311`（`sizeAt = 表头数 - 2`）、`:315-317`（reveals 5 个且都禁用）、`:329-346`（悬停 400ms 出「第二阶段接入」，取面板里第一个同名按钮）、`:107-124`（链接那一行「打开外部链接在第二阶段接入：https://example.com/a?b=1」）；`desktop/web/tests/tasks-app.test.tsx:114`（it 标题）、`:128`（reveals 5 个）、`:160-182`（禁用入口只有「在资源管理器中显示」）。
- 工具链：仓库根用 `python -m pytest`；`desktop/web` 是 npm 工程（`desktop/web/package.json`：`test` = `vitest run`，`build` = `tsc --noEmit && vite build`，`typecheck` = `tsc --noEmit`），依赖为 react 18.3.1、vitest 2.1.8、jsdom 25.0.1、typescript 5.6.3。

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
  - desktop/web/tests/tasks-tabs.test.tsx
  - desktop/web/tests/tasks-app.test.tsx
  - desktop/web/tests/evidence-effort.test.tsx
  - tests/test_gate_t011_baseline.py
- allowed_new_files:
  - desktop/web/src/live/hostOpen.ts
  - desktop/web/tests/live-host-open.test.ts
  - desktop/web/tests/tasks-host-actions.test.tsx
- allowed_deleted_files: 无
- forbidden_paths: `tests/test_gate_t077_*.py`、`desktop/shell/**`、`ts/**`、`scripts/**`、`desktop/web/src/api.ts`、`desktop/web/src/shell/**`、`desktop/web/src/components/Table.tsx`、`desktop/web/src/components/TextViewer.tsx`、`desktop/web/src/components/LogFollow.tsx`、`desktop/web/src/components/SafeMarkdown.tsx`、`desktop/web/src/components/copyText.ts`、`desktop/web/src/components/CopyNote.tsx`、`desktop/web/src/components/DisabledAction.tsx`、`desktop/web/src/pages/tasks/tasks-tabs.css`、`desktop/web/src/pages/tasks/tab-Patch.tsx`、`desktop/web/src/pages/tasks/tab-Scope.tsx`、`desktop/web/src/pages/tasks/tasks-detail.css`、`desktop/web/src/pages/tasks/tasks-list.css`、`desktop/web/package.json`、`desktop/web/package-lock.json`、`docs/**`
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的字符串逐字写死，实现时照抄。）

- **B1 宿主读取点 `desktop/web/src/live/hostOpen.ts`（新文件）**
  - 导出：`export type HostOpenResult = { ok: true } | { ok: false; reason: string };`
  - `export function hostHasOpenExternal(): boolean`——`window.themisHost?.openExternal` 是函数才 true；**只判断，不调用宿主**。
  - `export function hostHasReveal(): boolean`——`window.themisHost?.reveal` 是函数才 true；只判断，不调用宿主。
  - `export function hostOpenExternal(url: string): Promise<HostOpenResult>`——只把 `url` 这**一个**实参转交出去。
  - `export function hostReveal(relPath: string): Promise<HostOpenResult>`——只把 `relPath` 这**一个**实参转交出去。
  - 语义照 `src/live/hostSecrets.ts`：没有能力 → `{ ok: false, reason: 'unavailable' }`；同步抛错、promise 拒绝、回值形状不对（不是对象、`ok` 不是布尔、`ok:false` 而 `reason` 不是非空字符串）→ `{ ok: false, reason: 'internal' }`；`{ ok: true }` 原样；`{ ok: false, reason: <非空字符串> }` 原样；**永不 reject**（不抛错、不 reject）。
  - 读法照 `hostSecrets.ts`：用类型断言取 `window.themisHost`；不写 `declare global`、不读 `window.themisShell`、不 import api、不 import 任何组件。

- **B2 复制接通（八个页签组件）**
  - 八处 `onCopy={() => undefined}` 全部改成与 `tab-Report.tsx` 同一种写法：`onCopy={(text) => { void copyText(text).then(setCopy); }}`，并在**该查看器下面**渲染 `<CopyNote result={copy} />`；`copyText` 与 `type CopyResult` 从 `../../components` 引，`CopyNote` 从 `../../components/CopyNote` 引。
  - 复制的文字是查看器「已显示的文字」：TextViewer 交给 `onCopy` 的就是过滤后、跳过隐藏行的文字（`TextViewer.tsx:94`）；事件页签走 LogFollow，过滤框过滤之后只复制匹配的行。
  - 复制结果的三条文字只出现在 `components/copyText.ts`；本片不新写剪贴板代码、不另写结果文案、不在别处写「已复制」这类字面量。
  - 新增的 `useState` 必须写在**该文件里所有提前 return 之前**（`tab-Summary.tsx`、`tab-Files.tsx`、`tab-Events.tsx` 的两个分支、`tab-Checks.tsx` 的两个组件、`tab-Contract.tsx`、`tab-Verdict.tsx`、`common-EvidenceReader.tsx` 里都有 `if (...) return`；hook 写在 return 之后会违反 React 的 hook 顺序规则）。
  - 换文件时清掉上一次的结果：所看的文件路径变化时，复制结果回到「没有复制过」（用路径做 key 的子组件，或 `useEffect` 依赖路径清空，二者选一）。
  - 读失败（渲染的是 `FileReadNote` / `ReadErrorNote`）时不显示复制结果行。
  - `desktop/web/src/pages/tasks/` 下**不再出现** `onCopy={() => undefined}`。

- **B3 摘要里的外部链接（`tab-Summary.tsx`）**
  - 没有宿主（`hostHasOpenExternal()` 为假）：行为逐字不变，仍在摘要下方写一行「打开外部链接在第二阶段接入：<网址>」（现在的 :66）。
  - 有宿主：点链接时调 `hostOpenExternal(url)` **一次**（能力判断在点击时才做，渲染期不碰宿主）。
    - `{ ok: true }` → **什么都不写**；
    - `{ ok: false, reason: 'cancelled' }` → **什么都不写**（用户取消是正常结束）；
    - 其余失败（`bad-url`、`open-failed`、`internal`、`forbidden`、`unavailable`）→ 在摘要下方写一行，逐字格式「没能打开外部链接：<网址>（<原因码>）」，原因码是 `reason` 原文。
  - 每次新的点击先清掉上一行的失败说明；失败行用 `.tasks-tab__note`，不设 `role="status"`，不是那条唯一的 `role="alert"`。
  - 有宿主时不再把网址记进「第二阶段接入」那一行的状态。

- **B4 「全部文件」页签（`tab-Files.tsx`）**
  - 证据表**去掉「操作」列**：表头只剩「路径」「大小」两列；行内不再有按钮；表格单元格里没有任何可聚焦元素；点行 / 按 Enter 打开文件的行为照旧。
  - 证据表**上方**放一个按钮：有能力时是 `Button`（`variant="ghost"`、`size="sm"`、icon 用 `FolderOpenIcon`），没有能力时是 `DisabledAction`（`label` 逐字「在资源管理器中显示」，`reason` 逐字「第二阶段接入」，悬停理由照旧）。按钮行放在 `.tasks-tab__file-row` 里（横向 flex，按钮不会被拉满宽）；**不改 `tasks-tabs.css`**。
  - **点开某个文件后**，查看器上方再放一个同样的「在资源管理器中显示」按钮（有能力时可点，没有能力时是 DisabledAction）。只要点开了文件就显示，文件读失败时也在；整个 attempt 读不到（页面提前 return，只给行内出错块）时两个按钮都不出现。
  - 两个按钮的可见文字都是「在资源管理器中显示」，各自带 aria-label：表上方那个是「在资源管理器中显示 attempt 目录」，查看器上方那个是「在资源管理器中显示 <证据相对路径>」（aria-label 以可见文字开头）。
  - 实参：表上方那个调 `hostReveal('runs/' + task + '/' + attempt)`；查看器上方那个调 `hostReveal('runs/' + task + '/' + attempt + '/' + <证据相对路径>)`。前端不重复校验路径，交给宿主判（`hostcheck.js` 拒反斜杠、冒号、空段、`.`、`..`）。
  - 失败：`{ ok: false, reason }` → 就近写一行，逐字格式「没能在资源管理器中显示 <路径>：<原因码>」（表上方那个写 `<task>/<attempt>`，查看器上方那个写证据相对路径），用 `.tasks-tab__note`；换文件自动清掉上一条失败行；`{ ok: true }` 不写任何东西。
  - 没有宿主时这两个按钮禁用，页面其余可见行为与现在一致（表格两列、点行打开、行内出错块、caption 与「跳过的链接 N 个」那一行都照旧）。

- **B5 `EffortPair`（`desktop/web/src/components/EffortPair.tsx`）**
  - **只对字符串**：按英文逗号 `,` 拆开，每段去首尾空白，去掉空项；`'high,xhigh'` → 两个值 `high`、`xhigh`；`' , '` → 空列表。
  - **数组输入照旧**（不拆、不去重、不改语义）。
  - **不去重**：`'high,high'` → 两个 `high`（显示「high、high」）。
  - 判断规则与类名不变：列表为空 → `data-state="unknown"`、显示「生效 未知」；每项都逐字等于要求 → `same`；否则 `differs` 并带「与要求不同」的 warning 标签；没有要求时整格仍是「—」。多个值用「、」连接，每项各自是 `.tt-effort__level` 元素。
  - `''`、缺失（undefined/null）、`' , '` → 显示「未知」。

- **B6 界面规则**
  - 不动 `tasks-tabs.css`；按钮行复用 `.tasks-tab__file-row`；失败行复用 `.tasks-tab__note`；复制结果用 `CopyNote`（`.tt-copy-note`）。
  - 表格单元格里不放可聚焦元素；出错行不设 `role="status"`，也不进页面里那条唯一的 `role="alert"`。
  - 任务页源码规则照旧：不出现网络词、注入词、字体词、ServerIcon；不用 matchMedia、scrollIntoView、ResizeObserver、IntersectionObserver；不写内联 style；不写十六进制颜色与颜色函数；不拼接 `--tt-` 令牌名（`desktop/web/tests/tasks-static.test.ts` 的清单）。
  - **T011 D12 的按钮白名单不用改**：T011 的探针环境没有宿主，两个「在资源管理器中显示」按钮都是禁用的，文字逐字在既有的禁用按钮清单里（`tests/test_gate_t011_baseline.py:2514`）；可用按钮白名单（:2496-2497）只管可点的按钮，探针里没有可点的这个按钮。

- 边界输入：
  - 宿主对象存在但成员不是函数（`openExternal`/`reveal` 不是函数）→ 视为没有能力：`hostHasOpenExternal()`/`hostHasReveal()` 为 false，按钮禁用；调用时回 `unavailable`。
  - 宿主回 `{ ok: false, reason: '' }` 或 `{ ok: 'x' }` 这类形状不对的值 → 收敛成 `internal`（页面写一行带 `internal` 的失败说明）。
  - 宿主同步抛错或 promise 拒绝 → 收敛成 `internal`，页面不崩。
  - 打开的证据文件读不到（`FileReadNote`）→ 查看器上方的「在资源管理器中显示」按钮仍然出现（路径已知），但没有复制结果行。
  - 证据路径里有子目录（`checks/01/V01.log`）→ 实参是 `runs/<task>/<attempt>/checks/01/V01.log`，斜杠原样，不做 URL 编码。
  - 同一页签里连续点不同的文件 → 上一次的复制结果与失败行都清掉。
  - `EffortPair` 的 `effective` 是数组 → 照旧不拆；是带逗号的字符串 → 按 B5 拆；是空串或只含空白与逗号 → 「未知」。
- 错误与重试：不新增重试机制；失败只写一行说明，用户再点一次就重新调一次宿主。宿主自己弹确认框，界面不重复弹。
- 并发、取消与状态变化：宿主调用是异步的，结果只写到本页签自己的 state；`cancelled` 是宿主侧的取消，不写提示。不适用写路由那种并发写。
- 兼容性：下列旧断言是错的，改为对同一输入断言新的结果（**只改点名的行，其余一字不动，不删不弱化，不改 it 条数**）：
  - `tests/test_gate_t011_baseline.py`（探针是 Python 里的 TS 字符串，改动要过它自带的语法自检）：
    1. `:2108` 的 it 标题：现在「三列与大小格式、每行「在资源管理器中显示」禁用、整行打开文本查看器、caption 写跳过的链接数」→ 改成「两列与大小格式、表上方与查看器上方各一个禁用的「在资源管理器中显示」、整行打开文本查看器、caption 写跳过的链接数」。
    2. `:2112`：`expect(headersOf(table[0]).length).toBe(3);` → `.toBe(2);`。
    3. `:2119`：`const sizeAt = headersOf(table[0]).length - 2;` → `const sizeAt = headersOf(table[0]).length - 1;`。
    4. `:2124-2126` 三行：现在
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
       并在 `:2127` 的 `fireEvent.click(rows[2]);` 与 `await settle();` 之后加三行：
       ```
       const openedReveals = qa(panel(), 'button').filter((b) => textOf(b) === '在资源管理器中显示');
       expect(openedReveals.length, '表上方与查看器上方各一个').toBe(2);
       openedReveals.forEach((b) => expect(b.disabled, '在资源管理器中显示应禁用').toBe(true));
       ```
    5. `:2364` 的 it 标题：现在「详情：页头与 attempt 表外的夹具值；全部文件页签 5 个禁用入口」→ 改成「详情：页头与 attempt 表外的夹具值；全部文件页签表上方一个禁用入口」。
    6. `:2378`：现在 `expect(qa(table, 'button').filter((b) => textOf(b) === '在资源管理器中显示').length).toBe(5);` → 改成 `expect(qa(table, 'button').filter((b) => textOf(b) === '在资源管理器中显示').length, '表里没有按钮').toBe(0);`，并在其后加一行 `expect(qa(panel(), 'button').filter((b) => textOf(b) === '在资源管理器中显示').length, '表上方一个禁用入口').toBe(1);`。
    7. `:2559` 的 it 标题：现在「每个「在资源管理器中显示」都 disabled；两页上没有别的写入口按钮」→ 改成「「在资源管理器中显示」都 disabled；两页上没有别的写入口按钮」。
    8. `:2564-2566` 三行：现在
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
    9. `:3164`（`test_d11_probe_files` 的 docstring）：「证据文件表三列与大小格式、每行「在资源管理器中显示」禁用、整行按段打开（jsonl 的隐藏行占位）、caption 的跳过链接数、悬停 400ms 出「第二阶段接入」」→ 改成「证据文件表两列与大小格式、表上方与查看器上方各一个禁用的「在资源管理器中显示」、整行按段打开（jsonl 的隐藏行占位）、caption 的跳过链接数、悬停 400ms 出「第二阶段接入」」。
    10. `:3178`（`test_transitional_app_probe_fixture_values` 的 docstring）：「详情页头与全部文件页签 5 个禁用入口」→ 改成「详情页头与全部文件页签表上方一个禁用入口」。
    11. 模块 docstring `:34` 里那一处「5 个禁用入口」→ 改成「全部文件页签表上方一个禁用入口」（同一句里的其他字样照旧）。
  - `desktop/web/tests/tasks-tabs.test.tsx`：
    1. `:294` 的 it 标题：现在「三列与大小格式、禁用入口、整行打开与 caption」→ 改成「两列与大小格式、禁用入口、整行打开与 caption」。
    2. `:305`：`expect(qa(table, 'thead th').length).toBe(3);` → `.toBe(2);`。
    3. `:311`：`const sizeAt = qa(table, 'thead th').length - 2;` → `const sizeAt = qa(table, 'thead th').length - 1;`。
    4. `:315-317` 三行：现在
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
       并在点开 `rows[2]` 之后加：面板里这样的按钮恰 2 个且都禁用。
  - `desktop/web/tests/tasks-app.test.tsx`：
    1. `:128`：现在 `expect(qa(table, 'button').filter((b) => text(b) === '在资源管理器中显示').length).toBe(5);` → 改成 `expect(qa(table, 'button').filter((b) => text(b) === '在资源管理器中显示').length, '表里没有按钮').toBe(0);`，并在其后加一行 `expect(qa(document, 'main button').filter((b) => text(b) === '在资源管理器中显示').length, '表上方一个禁用入口').toBe(1);`。
  - `desktop/web/tests/evidence-effort.test.tsx`：**追加**用例（既有用例一条不删、不弱化）：`'high,xhigh'` 对 `requested='high'` 显示「要求 high · 生效 high、xhigh 与要求不同」且 `data-state="differs"`、带「与要求不同」；`'high'` 对 `'high'` 仍是「要求 high · 生效 high」、`data-state="same"`、不带标签；`''`、`' , '`、缺失都是「要求 high · 生效 未知」、`data-state="unknown"`；`'high,high'` 显示「high、high」且不去重；数组输入（`['high','max']`）照旧。
  - 看过、确认不用改：`tests/test_gate_t011_baseline.py` 的 D11 悬停提示用例（:2138-2152，取面板里第一个同名按钮，改后就是表上方那个，提示文字仍是「第二阶段接入」）、链接文字用例（:1941-1952：探针没有宿主，那一行逐字不变）、D12 的按钮白名单与禁用清单（:2496-2497、:2514）、D12 的 `a[href]` 检查（:2524-2527）、`tests/test_gate_t007_baseline.py` 的 EffortPair 探针（没有带逗号的输入）、`desktop/web/tests/tasks-tabs.test.tsx:329-346` 的悬停用例与 `:107-124` 的链接文字用例、`desktop/web/tests/tasks-app.test.tsx:160-182` 的禁用入口用例、`desktop/web/tests/tasks-static.test.ts`（文件清单与源码规则都因本片而不变）、`desktop/web/tests/tasks-evidence-tabs.test.tsx`（T075 的页签用例，不碰查看器复制钮）。

## Steps
1. 读 Repository facts 里点名的文件（八个页签组件、`common-EvidenceReader.tsx`、`components/EffortPair.tsx`、`components/copyText.ts`、`components/CopyNote.tsx`、`components/TextViewer.tsx`、`components/SafeMarkdown.tsx`、`shell/DisabledAction.tsx`、`live/hostSecrets.ts`、`tasks-tabs.css`、`scripts/pi_dispatch.py`、`scripts/kit_logs.py`、`ts/packages/ui/src/readroutes.ts`、`desktop/web/package.json`），确认符号与本合同时一致；不一致就停下报告，不要照抄本文的行号。
2. `desktop/web/src/live/hostOpen.ts`（新）：按 B1 写四个导出；语义照 `hostSecrets.ts`；只转交一个实参；永不 reject；不 import 任何组件或 api。
3. 八个页签组件：按 B2 把八处 `onCopy={() => undefined}` 换成 `copyText` + `CopyNote`；`useState` 写在提前 return 之前；换文件清掉结果；读失败时不显示结果行。
4. `tab-Summary.tsx`：按 B3 接外部链接（无宿主逐字不变；有宿主点一次调一次；ok 与 cancelled 不写字；其余写一行「没能打开外部链接：<网址>（<原因码>）」）。
5. `tab-Files.tsx`：按 B4 去掉「操作」列与行内按钮；表上方与查看器上方各一个「在资源管理器中显示」（各有 aria-label）；实参分别是 `runs/<task>/<attempt>` 与 `runs/<task>/<attempt>/<证据路径>`；失败写一行；不改 `tasks-tabs.css`。
6. `components/EffortPair.tsx`：按 B5 只对字符串按英文逗号拆（去首尾空白、去空项、不去重），数组照旧，判断规则与类名不变。
7. `desktop/web/tests/live-host-open.test.ts`（新）：按 B1 写用例——能力判断不调用宿主（挂一个会记账的假宿主，断言记账为零）；没有能力 → `unavailable`；同步抛错 / promise 拒绝 / 形状不对 → `internal`；`{ok:true}` 与 `{ok:false,reason:'cancelled'}` 原样；永不 reject（用例里不出现未捕获的拒绝）；用例结束后把 `window.themisHost` 删掉。
8. `desktop/web/tests/tasks-host-actions.test.tsx`（新）：按 B3、B4 写用例——有宿主时点摘要链接调 `openExternal` 恰一次（ok 与 cancelled 都不写失败行，bad-url / open-failed / internal / forbidden 各写一行且含网址与原因码）；没有宿主时那一行逐字是「打开外部链接在第二阶段接入：<网址>」；表上方按钮调 `reveal` 恰一次且实参逐字是 `runs/<task>/<attempt>`；点开文件后查看器上方按钮调 `reveal` 恰一次且实参逐字是 `runs/<task>/<attempt>/<证据路径>`；`bad-path` 写一行失败说明；没有宿主时两个按钮都禁用。假宿主挂在 `window.themisHost` 上，用例结束后删掉；剪贴板照 `desktop/web/tests/cleanup2-render.test.tsx` 的 `withNavigatorClipboard` 写法。
9. `desktop/web/tests/tasks-tabs.test.tsx`：按「兼容性」一节逐处改，并**追加**复制用例（点查看器的复制钮把已显示的文字交给 `copyText`，三种剪贴板情形各显示对应文案；事件页签过滤之后只复制匹配的行；换文件清掉上一次的结果）。
10. `desktop/web/tests/tasks-app.test.tsx`：按「兼容性」一节改那一处；`desktop/web/tests/evidence-effort.test.tsx`：按「兼容性」一节追加用例。
11. `tests/test_gate_t011_baseline.py`：按「兼容性」一节逐处改（十一处），只改点名的行，it 条数不变。
12. 跑 Validation commands 里与改动相关的检查，记录命令与结果；写执行报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，缺了它 V01、V02 结构性必红。装依赖之后不要改 desktop/web/package.json 与 desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t077_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py -q` · cwd：仓库根 · 超时：4500s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：宿主读取点成立——`desktop/web/src/live/hostOpen.ts` 导出 `HostOpenResult`、`hostHasOpenExternal`、`hostOpenExternal`、`hostHasReveal`、`hostReveal`；能力判断不调用宿主；unavailable、internal、原样三类都有用例；永不 reject；只转交一个实参；证据：V01、G01；目的：页面只经一个口子碰宿主，坏回值不会炸界面。
- D02：复制接通——八处查看器的复制钮都把「已显示的文字」交给 `copyText`，三种剪贴板情形各显示对应文案（文案只在 `copyText.ts`）；事件页签过滤之后只复制匹配的行；换文件清掉上一次的结果；`src/pages/tasks/` 下不再有空 `onCopy`；证据：V01、G01；目的：复制到的是用户看到的那些行。
- D03：摘要链接——有宿主时点一次调一次 `openExternal`；`ok` 与 `cancelled` 都不写字；`bad-url`、`open-failed`、`internal`、`forbidden` 各写一行（含网址与原因码）；没有宿主时那一行逐字不变；证据：V01、G01；目的：链接真能打开，失败时说得清为什么。
- D04：全部文件页签——表头两列、表里没有按钮；表上方与查看器上方各一个「在资源管理器中显示」（各有 aria-label）；`reveal` 的实参恰为 `runs/<task>/<attempt>` 与 `runs/<task>/<attempt>/<证据路径>`，各一次；没有宿主时两个按钮禁用；失败写一行；证据：V01、G01；目的：目录与点开的文件能在资源管理器里定位到。
- D05：思考档位拆值——`'high,xhigh'` 对 `'high'` 显示「生效 high、xhigh」并带「与要求不同」；`'high'` 不带标记；`''`、缺失、`' , '` 显示「未知」；数组输入照旧；不去重；证据：V01、G01；目的：一个运行里出现过的多个档位要看得见。
- D06：旧断言按写死的改法改过——T011 的十一处、`tasks-tabs.test.tsx` 的四处、`tasks-app.test.tsx` 的一处逐处照「兼容性」一节改；`it` 条数不变；既有用例一条不删、不跳过、不弱化；证据：G01、R01、V01；目的：门禁与新行为对齐，不削弱门禁。
- D07：界面规则——不动 `tasks-tabs.css`；按钮行复用 `.tasks-tab__file-row`；失败行复用 `.tasks-tab__note`；表格单元格里没有可聚焦元素；出错行不设 `role="status"`；两个按钮有各自的 aria-label 且以可见文字开头；证据：V01、G01、review；目的：键盘与读屏都能用。
- D08：范围与依赖——所有修改都在允许集合内（scope 报告无越界）；`src/pages/tasks/` 仍恰 23 个文件；`package.json` 与锁文件一字未改；没有新增依赖；证据：scope、review。
- D09：检查全绿——V01、V02、G01、R01 都过；证据：V01、V02、G01、R01。
- D10：执行报告逐项说明 D01–D09，列出自检命令与结果、遗留问题与阻塞原因；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `window.themisHost` 的成员名、八处空 `onCopy` 的位置、`TASKS_FILES` 的 23 项、`TAB_LABELS` 的九个页签、`TextViewer` 交给 `onCopy` 的文本口径）。
- 必须修改允许范围之外的文件才能继续（例如要改 `desktop/shell/**`、`ts/**`、`scripts/**`、`desktop/web/src/api.ts`、`TextViewer.tsx`、`LogFollow.tsx`、`SafeMarkdown.tsx`、`copyText.ts`、`CopyNote.tsx`、`tasks-tabs.css`、在 `src/pages/tasks/` 加文件、或加依赖）。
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
- 时间分配：读代码与核实事实 20 分钟；hostOpen 与八个页签的复制接通 30 分钟；摘要链接 15 分钟；全部文件页签 25 分钟；EffortPair 10 分钟；三份新用例与两份旧用例 40 分钟；改 T011 门禁 15 分钟；跑检查与写报告 25 分钟；总计约 3 小时（单轮 90 分钟）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D10，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
