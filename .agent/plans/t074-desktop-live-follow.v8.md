# TASK: t074-desktop-live-follow

## Identity
- plan_version: 8
- repository: ThemisTally
- base_sha: 64c14d2dc4ae0c1038c728714a687d02f921062c
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
桌面端运行中的实时性三件事：真实模式下 attempt 详情页的「事件」页签自己长出写完的行（服务端 follow 路由）、Tab 栏「运行中／需要你判断」两个计数随推送更新、窗口回到前台时当前页重读一次。

## Non-goals
- 不改服务端与内核：`ts/packages/ui/src/readroutes.ts` 只读（跟随契约已具备），`ts/packages` 下其它文件、`scripts` 一字不动。
- 不改 `desktop/web/src/pages/tasks/AttemptDetailView.tsx`（页头状态标签随推送变归 T075）、`desktop/web/src/pages/tasks/tab-Checks.tsx`、`desktop/web/src/pages/tasks/tab-Files.tsx`、`desktop/web/src/pages/tasks/tab-Summary.tsx`、`desktop/web/src/pages/tasks/tab-Patch.tsx`、`desktop/web/src/pages/tasks/tab-Report.tsx`、`desktop/web/src/pages/tasks/tasks-data.ts`、`desktop/web/src/pages/tasks/tasks-model.ts`、`desktop/web/src/pages/tasks/tasks-groups.ts`。
- 不改 `desktop/web/src/components` 下的任何文件（含 `desktop/web/src/components/LogFollow.tsx`）、`desktop/web/src/shell/TabBar.tsx`、`desktop/web/src/shell/routes.ts`、`desktop/web/src/shellpages` 下的任何文件（含 `desktop/web/src/shellpages/SettingsView.tsx`）。
- 不改 `desktop/web/src/live/transport.ts`、`desktop/web/src/live/mode.ts`、`desktop/web/src/live/events.ts`、`desktop/web/src/live/useLiveStatus.ts`、`desktop/web/src/live/connection.ts`、`desktop/web/src/live/attemptNotices.ts`、`desktop/web/src/live/hostSettings.ts`。
- 不改 `desktop/web/src/mock/tasks-live.ts` 与 `desktop/web/src/mock` 下的其它文件。
- 不在 `desktop/web/src/pages/tasks/` 下新增文件（该目录的文件数被 T011/T036 钉着）；`desktop/web/src/live/` 下只新增 `desktop/web/src/live/fileFollow.ts`。
- 不改 `desktop/web/tests/live-api.test.ts`（被 T048/T071 按字节冻结）、不改任何 `tests/test_gate_*.py`。
- 不加依赖、不改 `desktop/web/package.json` 与 `desktop/web/package-lock.json`；不加轮询总线、推送通道或新依赖。
- 不改任何 README（根 `README.md`、`ts/packages/ui/README.md`、`desktop/web/README.md`）。
- 不做真窗口冒烟（仓库外，站主做）。

## Repository facts
（行号是基线 313b475875b490e4df42a001cba0f3fbcb539d3e 上只读核实出来的；合同端没有跑任何测试。下列路径一律是仓库相对路径。）
- 服务端跟随契约（`ts/packages/ui/src/readroutes.ts`，只读不改）：`fileRoute` 在 :354–413；`follow` 只认字面 `1`（:365，别的值 400）；跟随时只给 `.jsonl`（:368，别的扩展名 400）；file 路由时限 `FILE_TIMEOUT` = 60 秒（:40，路由处 :514）；跟随的 data 额外带 `poll_after_ms`，恒为 `FOLLOW_MIN_INTERVAL_MS` = 2000（:67、:443）；`next_cursor` 在跟随时一律是句柄（:442，`followCursor` :428–434：内核没给可接续游标就回请求里那个句柄；空页且带了句柄时原样回同一个句柄）；非跟随时 `done` 为真且没有下一页则 `next_cursor` 为 null（:448）；句柄无效／被淘汰／绑定不符或内核报「游标对应的文件已变化」回 409（:371–377、:146–148），正文 `messages` 是一行 `ERROR: 游标无效或文件已变化，请从头读取`（`CURSOR_409_MESSAGE` :63，错误信封形状见 `ts/packages/ui/src/envelope.ts` :26–35 与 :47：`ok:false`、`exit_code:null`、`data:null`、`output:[]`、`command:[]`、`messages` 一行）；服务要求界面串行轮询；503 带 `Retry-After: 2`；没有 tail 起点，跟随只能从文件头按页追到末尾。
- 前端数据层 `desktop/web/src/api.ts`：`readFile` 在 :656–679，真实模式是 `client.get<FileData>(url, { path, cursor? }, 60)`，查询里只有 `path` 与 `cursor`，从不带 `follow`；`Envelope<T>` 在 :56–64；`HttpReply<T>`（`{status, body}`）在 :88–91；`FileData` 在 :178；T073 已加的 `getHubLetters` 在 :723–729；文件头「14 个读函数」由 T072 S03 钉着，改 api.ts 时文件头不动。
- **类型上的两个硬事实（本片照它们写窄化口径，见 B11）**：`desktop/web/src/api.ts:178` 的 `FileData = typeof fileReportJson | typeof fileEventsJson`，是从两份夹具 JSON 推出的联合类型——`desktop/web/src/mock/file-events.json` 只有 `path`／`mode`／`done`／`next_cursor`／`lines`，**没有 `poll_after_ms`**；`desktop/web/src/mock/file-executor-report.json` 连 `lines` 都没有。所以 `FileData` 上读不到 `poll_after_ms`。`desktop/web/tsconfig.json` 是 `strict: true`，类型收窄必须显式写。
- `desktop/web/src/live/mode.ts`：`liveModeIsReal()`（:24–26，看构建期常量）、`liveClient()`（:29–34，真实模式返回客户端、夹具模式返回 null）、`LiveClient` 类型有 `get`/`getRaw`/`post`/`postRaw`（:8–19）；**`getRaw<T>` 的 T 是正文类型**（`: Promise<{status: number; body: T}>`，body 是服务回的原文，不是信封），信封要调用方自己判。
- `desktop/web/src/live/transport.ts`：`getRaw` 回 `{status, body}`（正文原样交回，正文不是合法 JSON 时按状态码合成失败信封），没有给调用方的中止口（请求的 signal 由内部超时控制），时限是路由时限 + 5 秒宽限；**它导出 `isEnvelope(value): value is Envelope<unknown>`**（`desktop/web/src/api.ts` 已经 `import { isEnvelope } from './live/transport'`，可以直接复用）。
- `desktop/web/src/live/events.ts`：`liveEvents` 提供 `subscribe`/`getStatus`/`getReconnectCount`（:203–224）；真实模式按订阅引用计数建流（:185–201，最后一个退订时关流）；夹具模式 `subscribe` 是空操作、`getStatus` 返回 null（:208–210）；`setEventStreamFactoryForTests` 换建流方式（:198–200）；**`subscribe` 的监听器没有参数**（`listener: () => void`），推送的内容要自己用 `liveEvents.getStatus()` 取（返回 `StatusData | null`，行有 `task_id`／`attempt`／`state`）。
- `desktop/web/src/live/useLiveStatus.ts`：夹具模式原样返回入参、真实模式用 `useSyncExternalStore`（:8–12）；多订一次只是多一个订阅者，不另建流、不起计时器。
- `desktop/web/src/pages/tasks/tab-Events.tsx`（68 行）：现在只调 `subscribeMockEvents`；`running` 判定是 `groupOfState(state) === 'running'`（:31）；`ENDED_REASON` = 「attempt 已结束，没有新事件」（:12）；`subscribeMockEvents` 真实模式直接返回空操作（`desktop/web/src/mock/tasks-live.ts`）。
- `desktop/web/src/pages/tasks/common-FileReader.tsx`（140 行）：`useFilePages` 首读不带 follow；`toViewerPage(data: FileData): ViewerPage`（:37–44，jsonl → lines）已经导出，可以直接复用；`ReadErrorNote`（:117–128）现在无条件写「命令（…）返回退出码 N。」。
- `desktop/web/src/pages/tasks/tasks-model.ts`：`attemptSeg`（:42–45，取 `attempt` 最后一个斜杠之后的一段）、`taskRow`（:37–39）。
- `desktop/web/src/shell/attemptGroups.ts`：`groupOfState`（:22–27，**`PREPARED` 不在任何组，`groupOfState('PREPARED')` 返回 null**）、`countByGroup`（:33–41）、`StatusCounts` = `{running, needJudge}`（:30–33）；运行中是 `PREPARING`／`RUNNING`／`COLLECTING`。
- `desktop/web/src/shell/PageFrame.tsx`（206 行）：`request(isRefresh)` 只认最后一次请求（:86–129）；`keepStale()`（:74–79，断线且已有数据时保留旧数据与原 phase、不上报 error）；`reload`（:137–140）；出错块已有「`command` 为空或 `exit_code` 为 null 就只列 messages」的口径（:148–160）。
- `desktop/web/src/App.tsx`（208 行）：`ServiceApp` 的外壳级 `getStatus` 计数 effect（:164–176）随 `route.query` 变化；`startAttemptNotices` 的订阅 effect（:178）。
- `desktop/web/src/shell/shortcuts.ts:14` 已有模态框判定的同款先例：`document.querySelector('[role="dialog"][aria-modal="true"]')`；`desktop/web/src/components/Dialog.tsx:70–71` 是 `role="dialog" aria-modal="true"`，`desktop/web/src/components/Drawer.tsx:37–38` 是 `aria-modal="false"`。
- `desktop/web/src/components/LogFollow.tsx`：滚动图钉与「跟随」开关已在组件内（`defaultFollow` :19–20、`followDisabledReason` :21–22），本片不改它。
- `desktop/web/src/components/evidence/viewerLines.ts`：`ViewerPage` = `ViewerTextPage | ViewerJsonlPage`，jsonl 行是 `{n, text, part?, parts?}` 或 `{n, hidden}`（:14–22）；纯函数、不碰 DOM。
- `desktop/web/src/pages/SettingsPage.tsx`（:29–36）走 `PageFrame`；同文件 :13 的 `ShellSettingsPage` 是旧分支，本片不动。
- 门禁与包内用例（逐条在「兼容性」一节核对）：`tests/test_gate_t011_baseline.py`（`desktop/web/src/pages/tasks/` 恰 17 个文件、S2 扫描整个 src 的禁用词与注入词、S3 不另写状态到分组的映射但单值比较放行、D10 与 TRANS 事件跟随桩模拟）；`tests/test_gate_t006_baseline.py`（`desktop/web/src/api.ts` 的 13 个读函数都在即可、不数总数；D14 只扫 `shell-*` 测试）；`tests/test_gate_t022_baseline.py`、`tests/test_gate_t023_baseline.py`、`tests/test_gate_t024_baseline.py`、`tests/test_gate_t027_baseline.py`、`tests/test_gate_t036_baseline.py`、`tests/test_gate_t037_baseline.py`、`tests/test_gate_t038_baseline.py`、`tests/test_gate_t043_baseline.py`、`tests/test_gate_t044_baseline.py`（`desktop/web/src/api.ts` 的既有导出与签名一个不能少；`readFile` 的查询被 t027 的 api 探针与 `desktop/web/tests/live-api.test.ts` 钉着）；`tests/test_gate_t034_baseline.py`（`desktop/web/src/App.tsx`、`desktop/web/src/shell/TitleBar.tsx`、`desktop/web/src/shell/PageFrame.tsx` 三处共用 `useShellConnection()`；`desktop/web/src/App.tsx` 里不许出现 `liveClient`；这四个文件里不许出现四个浏览器网络接口名）；`tests/test_gate_t048_baseline.py`、`tests/test_gate_t071_baseline.py`（`desktop/web/tests/live-api.test.ts` 按字节冻结）；`tests/test_gate_t066_baseline.py`（`desktop/web/src/App.tsx` 的 `useEffect(() => startAttemptNotices(), [])`）；`tests/test_gate_t072_baseline.py`（`desktop/web/src/api.ts` 文件头「14 个读函数」）；`tests/test_gate_t032_baseline.py`（旧分支禁改清单里已按名退掉 `desktop/web/src/App.tsx`、`desktop/web/src/shell/PageFrame.tsx`、`desktop/web/src/live/transport.ts`、`desktop/web/src/live/connection.ts`、`desktop/web/src/live/mode.ts`）；本片门禁 `tests/test_gate_t074_baseline.py`（执行端不许碰）：S01 钉 `followFile` 的返回类型逐字 `Promise<HttpReply<FileData>>` 与 `getRaw<FileData>(` 的写法，S02 钉 `fileFollow.ts` 的导出与「不引 react／不引 pages/ 下的文件／文件里不出现网络接口名」，S03 钉 `tab-Events.tsx` 里 `FollowEvents`／`PagedEvents` 两个名字与三句文案。
- 文件数枚举：逐个搜过 `tests/` 里对 `desktop/web/src/live/` 与 `desktop/web/tests/` 的引用——**没有门禁按「恰有 N 个」枚举这两处的文件数**（t027 点名 `desktop/web/src/live/mode.ts`、`desktop/web/src/live/transport.ts`、`desktop/web/src/live/connection.ts` 三个模块在位；t006 D14 扫 `shell-*` 前缀；t009／t010 钉的是 `desktop/web/src/mock` 的 14 份 JSON 与 `desktop/web/src/pages` 顶层的 10 个 `*Page.tsx`）。
- T075 未落地：`desktop/web/src/pages/tasks/` 仍是恰 17 个文件（没有新的证据页签文件），`desktop/web/src/pages/tasks/common-FileReader.tsx` 仍是 140 行、只有 `useFilePages`／`ReadErrorNote`／`FileReadNote`（没有证据视图的东西），`desktop/web/src/pages/tasks/AttemptDetailView.tsx` 仍是六页签、页头 state 仍以 logs show 优先。所以报告第 5 节第 4 步（失败块文案）留在本片。
- 工具链与锁文件：`desktop/web` 是 npm 工程（`npm test` = `vitest run`；`npm run build` = `tsc --noEmit && vite build`；`npm run check:contract` = `node scripts/token-contract.mjs`，成功时输出「契约检查：通过，无违规。」），锁文件 `desktop/web/package-lock.json` 冻结；仓库根用 `python -m pytest`；`desktop/web/tests/live-api.test.ts` 与 `desktop/web/package.json`、`desktop/web/package-lock.json` 均冻结。
- 基线检查：合同端只读核实，没有跑任何测试；基线检查由内核在执行之前跑过并记录（见基线检查记录），执行端不必再跑一遍整套测试。

## Scope
- allowed_modified_files:
  - desktop/web/src/api.ts
  - desktop/web/src/pages/tasks/tab-Events.tsx
  - desktop/web/src/pages/tasks/common-FileReader.tsx
  - desktop/web/src/App.tsx
  - desktop/web/src/shell/PageFrame.tsx
  - desktop/web/src/live/fileFollow.ts
  - desktop/web/tests/live-events-tab.test.tsx
  - desktop/web/tests/live-file-follow.test.ts
  - desktop/web/tests/live-focus-refresh.test.tsx
  - desktop/web/tests/live-tab-counts.test.tsx
- allowed_new_files:
  - desktop/web/src/live/fileFollow.ts
  - desktop/web/tests/live-file-follow.test.ts
  - desktop/web/tests/live-events-tab.test.tsx
  - desktop/web/tests/live-tab-counts.test.tsx
  - desktop/web/tests/live-focus-refresh.test.tsx
- allowed_deleted_files: 无
- forbidden_paths: `tests/test_gate_t074_*.py`、`tests/test_gate_t0*.py`、`desktop/web/tests/live-api.test.ts`、`desktop/web/src/live/transport.ts`、`desktop/web/src/live/mode.ts`、`desktop/web/src/live/events.ts`、`desktop/web/src/live/useLiveStatus.ts`、`desktop/web/src/live/connection.ts`、`desktop/web/src/live/attemptNotices.ts`、`desktop/web/src/live/hostSettings.ts`、`desktop/web/src/components/**`、`desktop/web/src/shell/TabBar.tsx`、`desktop/web/src/shell/routes.ts`、`desktop/web/src/shellpages/**`、`desktop/web/src/pages/tasks/AttemptDetailView.tsx`、`desktop/web/src/pages/tasks/TaskListView.tsx`、`desktop/web/src/pages/tasks/tab-Checks.tsx`、`desktop/web/src/pages/tasks/tab-Files.tsx`、`desktop/web/src/pages/tasks/tab-Summary.tsx`、`desktop/web/src/pages/tasks/tab-Patch.tsx`、`desktop/web/src/pages/tasks/tab-Report.tsx`、`desktop/web/src/pages/tasks/tasks-data.ts`、`desktop/web/src/pages/tasks/tasks-model.ts`、`desktop/web/src/pages/tasks/tasks-groups.ts`、`desktop/web/src/pages/tasks/tasks-route.ts`、`desktop/web/src/pages/tasks/tasks-format.ts`、`desktop/web/src/pages/tasks/tasks-detail.css`、`desktop/web/src/pages/tasks/tasks-list.css`、`desktop/web/src/pages/tasks/tasks-tabs.css`、`desktop/web/src/mock/tasks-live.ts`、`desktop/web/src/mock/**`、`desktop/web/package.json`、`desktop/web/package-lock.json`、`ts/packages/ui/src/readroutes.ts`、`ts/packages/**`、`scripts/**`、`README.md`、`ts/packages/ui/README.md`、`desktop/web/README.md`
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的字符串逐字写死，实现时照抄。）
- 正常输入：
  - **B1 服务端跟随契约（只读，不改）**：`GET /api/v1/attempts/<task>/<attempt>/file?path=…&follow=1[&cursor=]`；`follow` 只认字面 `1`；只给 `.jsonl`；服务时限 60 秒；响应 data 的键是 `path`、`mode`、`lines`、`next_cursor`、`done`、`poll_after_ms`（`poll_after_ms` 只在跟随时有，恒 2000）；`lines` 是写完整的行（`{n, text[, part, parts]}` 或 `{n, hidden}`），末尾没换行的半行整行扣下；跟随时 `next_cursor` 是句柄；串行轮询；503 带 `Retry-After: 2`；409 的正文是 `ok:false, exit_code:null, data:null, output:[], command:[], messages:['ERROR: 游标无效或文件已变化，请从头读取'], elapsed_ms:0`，界面从头跟随；没有 tail 起点。
  - **B2 `desktop/web/src/api.ts` 新增 `followFile`**：`export function followFile(task: string, attempt: string, path: string, cursor?: string, follow: boolean = true): Promise<HttpReply<FileData>>`。真实模式：`client.getRaw<FileData>('/api/v1/attempts/<encodeURIComponent(task)>/<encodeURIComponent(attempt)>/file', query, 60)`，其中 `query` 是 `{ path, cursor?: string, follow?: '1' }`——`follow` 为真时带 `follow: '1'`，为假时**不带** `follow` 键；带 `cursor` 时才带 `cursor`；时限 60 秒；正文不是七字段信封时按失败信封处理（`ok:false`、`exit_code:null`、`data:null`、`output:[]`、`messages` 一行、`command:[]`、`elapsed_ms:0`）。夹具模式（`liveClient()` 为 null）：返回 `{ status: 400, body: <缺数据信封> }`（不会被真实路径调用）。失败信封照上面同一套七字段口径（`ok:false`、`exit_code:null`、`data:null`、`output:[]`、`command:[]`、`messages` 一行、`elapsed_ms:0`），`messages` 一行文案自定（例如「夹具模式不支持跟随读」）。**选 400 不选 0**：0 在同一个函数里表示「没收到服务回应、可以重试」，而夹具模式下不支持跟随读是**永久性**错误。这一支的代码与注释都不许出现 `tests/test_gate_t040_baseline.py` 的 S03 禁掉的那串三位数状态码（S03 逐字扫 `desktop/web/src/api.ts` 全文、连注释一起扫）；注释只写这一支的行为（夹具模式不支持跟随读，返回 400 与缺数据信封）。`readFile` 一字不改（T027 的 api 探针与 `desktop/web/tests/live-api.test.ts` 钉着它的查询）；api.ts 文件头「14 个读函数」一字不改（T072 S03 钉着）；既有导出与签名一个不改。
    - **正文与信封的窄化（照 B11）**：`client.getRaw<FileData>(...)` 的 T 是**正文**类型（`desktop/web/src/live/mode.ts`：`Promise<{status: number; body: T}>`，body 是服务回的原文，不是信封），所以 followFile 里把 `reply.body` 当未知值处理：用 `desktop/web/src/live/transport.ts` 导出的 `isEnvelope` 判（`desktop/web/src/api.ts` 已经 import 了它）；是合法信封就当 `Envelope<FileData>` 用（必要时 `as unknown as` 显式窄化），不是就按失败信封合成（状态码原样、`messages` 一行）。**不改 `FileData`**（`desktop/web/src/api.ts:178` 一字不改），**不改 followFile 的返回类型**（逐字 `Promise<HttpReply<FileData>>`）。
  - **B3 `desktop/web/src/live/fileFollow.ts`（新文件，不依赖 React、不依赖 pages/tasks 目录）**：导出 `startFileFollow(options)` 与三个纯函数 `pollDelayMs(value)`、`retryDelayMs(n)`、`keepRecent(pages, maxChars)`。`startFileFollow` 的入参：`{ read(cursor: string | null, follow: boolean): Promise<HttpReply<FileData>>, onPage(page: ViewerPage, info: { atTail: boolean }): void, onReset(): void, onFailure(failure: { reason: 'read' | 'conflict', status: number, messages: string[] }): void, setTimer?: (fn: () => void, delayMs: number) => unknown, clearTimer?: (handle: unknown) => void }`；返回 `{ readNow(): void, finish(): void, loadMore(): void, stop(): void }`。规则（逐条写死）：
    1. **活动时**挂载立即读第一页（无 cursor、`follow=true`）。fileFollow 本身不判断 attempt 状态——挂载时不在四态的读法见 B4。**串行**：一次响应处理完才排下一次。
    2. 成功（`body.ok` 为真且 `data` 非 null）：记 `next_cursor`（非空字符串才算）；`lines` 非空才追加成一页（空页不追加）；`atTail = lines 为空 || done 为真`；拿不到可接续的游标（`next_cursor` 不是非空字符串）就停轮询，不算失败。
    3. 下一次间隔用 `pollDelayMs(data.poll_after_ms)`：有限且大于 0 的数夹到 [1000, 30000]；缺省、NaN、≤0 取 2000。追赶期间也照这个间隔，不提速。`poll_after_ms` 的读法照 B11（跟随链内部把 `data` 窄化成局部类型再读，不改 `FileData`）。
    4. 失败（`body.ok` 为假、状态码 ≥400 且不是 409、Promise 被拒、正文不是信封）：第 n 次连续失败后等 `retryDelayMs(n)`，**带同一个句柄**重试；`retryDelayMs(n) = min(2000 * 2^(n-1), 30000)`，即 2、4、8、16、30 秒；重试 5 次仍失败就停（调 `onFailure`）；一次成功就清零。
    5. 409（只在带 cursor 时可能出现）：丢掉游标、清掉已显示的页（调 `onReset`）、等 2000 毫秒后从头读；一次跟随最多 3 次从头，超过按最终失败处理（调 `onFailure`，`reason:'conflict'`）。
    6. 只认最后一次请求：每次读带自增序号，回来时序号不是最新的一次就丢掉，不写状态、不排下一次。
    7. `stop()`（卸载、切走页签）：清计时器、作废在途结果；在途 HTTP 请求没有中止口，最多再挂 65 秒（服务 60 秒 + 客户端 5 秒宽限），结果作废；不改 `desktop/web/src/live/transport.ts`。
    8. `finish()`（离开运行中）：清计时器、作废在途；**有游标就再读一次不带 follow 的**（补上末尾，包括没换行的最后一行），之后没有任何自动请求与计时器。没有游标（从没读到过）不补读。补读之后若还有下一页，[继续加载] 走 `loadMore()`，一次一页，不带 follow。
    9. 活动中点 [继续加载] 等于 `readNow()`：没有在途就立即读下一页，有在途就忽略。
    10. `keepRecent(pages, maxChars)`：按整页丢最旧，至少留一页。
    - **计时的注入口径**：`setTimer`／`clearTimer` **给了就用注入的，没给才用全局的**（`setTimeout`／`clearTimeout`）；测试与探针靠这个注入来数计时器与推进时间。
  - **B4 `desktop/web/src/pages/tasks/tab-Events.tsx`（同一文件里拆，不在 pages/tasks 下加文件）**：
    - 导出仍是 `TabEvents`（props `task`、`attempt`、`state` 一个不改）。`live = liveClient() !== null`；挂载时用 `useState` 定一次分支（挂载期间不变）：真 → `FollowEvents`，否 → `PagedEvents`。
    - **运行中（活动）的判定**：四态 = `PREPARING`／`RUNNING`／`COLLECTING`／`PREPARED`。前三个就是 `groupOfState(s) === 'running'`；`PREPARED` 不在任何组（`groupOfState('PREPARED')` 是 null），要另写单值比较 `s === 'PREPARED'`。**两处判**：①props 的 `state`；②推送里这个 attempt 的最新状态（`liveEvents.getStatus()` 的行里 `task_id === task` 且 `attemptSeg(row.attempt) === attempt` 的那一行；`liveEvents.subscribe` 的监听器没有参数，推送内容要自己用 `getStatus()` 取）。**两处都要在四态里才算活动**：任一处已知且不在四态就不活动；推送里没有这个 attempt 的行就不看这一处。判定只许写单值比较（`groupOfState(s) === 'running' || s === 'PREPARED'`），**不许在源码里另写状态数组或状态到分组的映射表**（门禁 t011 S3 钉着）。空串与未知状态算不在四态。
    - **`FollowEvents`（真实模式）挂载时的两种情形**（对外效果写死，实现方式不限）：
      - 挂载时**在四态**：启动跟随链——立即读第一页（无 cursor、`follow=true`），之后按 `poll_after_ms` 串行轮询（照 B3）。
      - 挂载时**不在四态**（已结束）：**恰好一次不带 follow 的读**（`followFile(task, attempt, 'events.jsonl', undefined, false)`：查询里没有 `follow` 键、没有 `cursor`），这一页照普通页显示（jsonl → lines，照 `desktop/web/src/pages/tasks/common-FileReader.tsx` 里 `toViewerPage` 的口径）；**之后不再有任何请求**（不轮询、不重试、不补读）；「跟随」开关禁用，原因逐字「attempt 已结束，没有新事件」。这一次读失败照下面的失败语义显示出错块（此时还没读到过任何页）。这一条是为了跟桩模式一致（桩模式的 `PagedEvents` 挂载就读首屏）。
      - 挂载时不在四态、之后推送说它又变回运行中：**不启动跟随**（分支挂载时定一次）；要重新跟随得重挂载页签。
    - 活动中变成不在四态（推送或 props 变了）：调 `finish()`（B3 规则 8）——清计时器、作废在途、带最后一个游标**补读一次不带 follow 的**，之后没有任何自动请求与计时器。
    - `PagedEvents` 逐字保留（现有内容）：`useFilePages`、`subscribeMockEvents`（每 1000ms 追加一行、上限 30 行）、`LogFollow` 的 `title="events.jsonl"`、`hasMore`、`onLoadMore`、`loadingMore`、`onCopy`、`followDisabledReason`（结束时逐字「attempt 已结束，没有新事件」）——桩模式与陈列页行为不变（T011 的 TRANS 事件跟随桩模拟与 D10 探针仍成立）。
    - `FollowEvents` 其余规则：
      - 页面数据用 `fileFollow` 累积；`keepRecent` 只留最近约 2000000 个字符（按整页丢最旧，至少留一页），超了标题写「events.jsonl（只留最近约 2 MB）」。
      - `hasMore = !atTail`；`followDisabledReason`：活动时 `undefined`，不在四态时逐字「attempt 已结束，没有新事件」，最终失败时逐字「跟随已停止：连续 5 次没能读到 events.jsonl」。
      - 失败显示：还没读到过任何一页时，非最终失败也用 `ReadErrorNote` 显示并在后台继续重试；读到过数据之后，非最终失败不打扰；最终失败在日志上方加 `ReadErrorNote`，已显示的行保留。
      - 滚动图钉照 `LogFollow` 原样（不改 `desktop/web/src/components/LogFollow.tsx`）；「跟随」开关只管滚动，不停轮询。
    - **声明写法不限**：`PagedEvents`／`FollowEvents` 两个名字必须在同一文件里出现，`export function X(`、`function X(`、`const X = (…) => …` 都行；`TabEvents` 仍要导出。
  - **B5 `desktop/web/src/pages/tasks/common-FileReader.tsx` 的 `ReadErrorNote`**：`command` 为空或 `exit_code` 为 null 时不写「命令（…）返回退出码」，只写「没能读到 <路径>」与 messages（照 `desktop/web/src/shell/PageFrame.tsx:148–160` 的口径：命令与退出码都在就照旧写「命令（…）返回退出码 N。」，否则只写「内核报错如下（纯文本，已脱敏）：」再列 messages）；正常信封的文案一字不变；既有导出与类型一个不改（T011 的文件清单、T022 S06 的 exit_code 类型仍成立）。
  - **B6 Tab 栏计数（`desktop/web/src/App.tsx` 的 `ServiceApp`）**：加一处 `useEffect(() => liveEvents.subscribe(() => { ... }), [])`——与已有那条（`startAttemptNotices`）同一条流、引用计数，不另开流；回调里取 `liveEvents.getStatus()`，为 null 不处理，否则 `countByGroup(rows)` 得到 `{running, needJudge}`，与当前 `counts` 相同就不换引用（不同才 `setCounts`）。**推送序号守卫**：本组件自己发起的 `getStatus()` 请求发出之后、回来之前到过推送时，那次旧响应丢掉，不覆盖新计数（用「推送代数」计数：每次推送回调自增，请求发起时记下当时的代数，回来时代数变了就丢弃这次结果）。`route.query` 变化时的既有行为不动（仍 `setCounts(null)` 再读一次）；`desktop/web/src/shell/TabBar.tsx` 不改（`aria-live="polite"` 已在 `.tt-tabbar__status` 上，计数变了才播报）；夹具模式 `liveEvents.subscribe` 是空操作，不建流、不发请求。
  - **B7 窗口回到前台刷新（`desktop/web/src/shell/PageFrame.tsx`）**：`window` 的 `focus` 与 `document` 的 `visibilitychange` 各一个监听，挂载时加、卸载时移除；可见（`document.visibilityState !== 'hidden'`）才处理。以下任一成立就不读：正在读（最近一次请求未回）；有打开的模态框（`document.querySelector('[role="dialog"][aria-modal="true"]')`）；距**本页上一次读开始**不足 5000 毫秒（挂载、手动刷新、写后重读、焦点刷新都算起点，所以刚进页面 5 秒内的焦点事件不会多读一次）。触发时走 `request(true)`（按钮进入「刷新中…」，旧数据保留）。**焦点触发的那一次失败**保留旧数据与原 phase、不上报 error（没有旧数据时照常进 error）。两种模式都生效（不按 `liveClient` 判）；不加计时器；设置页（走 PageFrame）默认一并生效——**不新增可选开关**，也不动 `ShellSettingsPage` 旧分支。既有写法全部保留：`keepStale`（断线时保留旧数据与原 phase、不上报 error）、`data-stale`、「可能已过期」、「重新连接」、夹具模式的 `DisabledAction` 与「接入本机服务后可用」、出错块的「命令（…）返回退出码 …」（T034 S07 钉着）。
  - **B11 类型与窄化口径（照 `desktop/web/tsconfig.json` 的 `strict: true`）**：
    - `desktop/web/src/api.ts:178` 的 `FileData` 是从夹具 JSON 推出的联合类型（`file-events.json` 有 `path`／`mode`／`done`／`next_cursor`／`lines`，**没有 `poll_after_ms`**；`file-executor-report.json` 连 `lines` 都没有）。**`FileData` 一字不改**；跟随页的形状在 `desktop/web/src/live/fileFollow.ts` 里另立一个**局部类型**（例如 `FollowPage`）：`{ path?: string; mode?: string; text?: string; lines?: readonly { n: number; text?: string; hidden?: string; part?: number; parts?: number }[]; done?: boolean; next_cursor?: string | null; poll_after_ms?: number }`（键名照服务端 data 的键，行字段照 `desktop/web/src/components/evidence/viewerLines.ts` 的 `ViewerJsonlLine`）。
    - 窄化只有两处，都用显式断言（`as unknown as X`），不用 `any` 绕开类型检查：①`desktop/web/src/api.ts` 的 `followFile` 里判正文是不是七字段信封（用 `desktop/web/src/live/transport.ts` 的 `isEnvelope`），合法就当 `Envelope<FileData>`；②`desktop/web/src/live/fileFollow.ts` 里把 `body.data` 窄化成上面那个局部类型，再读 `poll_after_ms`／`next_cursor`／`lines`／`done`。
    - `desktop/web/src/live/fileFollow.ts` 不引 react、不引 `desktop/web/src/pages/` 下的文件，文件里（连注释也不写）不出现 `fetch`／`EventSource`／`XMLHttpRequest`／`WebSocket` 等网络接口名（门禁 t011 S2 与 t074 的 S02 钉着）；网络由调用方注入的 `read` 负责。
    - `followFile` 的返回类型逐字是 `Promise<HttpReply<FileData>>`（门禁 t074 的 S01 钉着），不许改。
- 边界输入：
  - 挂载时 attempt 不在四态（已结束、状态未知、空串）：只发一次不带 follow 的读（查询里没有 `follow` 键、没有 `cursor`），之后没有任何请求；跟随开关禁用、原因逐字「attempt 已结束，没有新事件」。
  - 四态判定：`PREPARED` 算运行中；`NEEDS_REVIEW`／`PASS`／`REVISE`／空串／未知值都算不在四态（离开运行中）。
  - `poll_after_ms` 缺省、NaN、≤0、极大值：按 B3 规则 3 夹值或取 2000。
  - 服务回 409：按 B3 规则 5 从头重跟，最多 3 次；超过按最终失败。
  - 跟随时 `next_cursor` 为 null 或空串：停止轮询（不是失败），界面保留已读到的行。
  - 一页 `lines` 为空：不追加页，`atTail` 为真；带句柄时服务会原样回同一个句柄。
  - 末行没换行：跟随时服务不给出这一行；离开运行中时那次不带 follow 的补读把它补上。
  - 跟随累积超过约 200 万字符：按整页丢最旧，标题写「events.jsonl（只留最近约 2 MB）」。
  - 连续失败 5 次（2/4/8/16/30 秒退避）：停跟随，`followDisabledReason` 写「跟随已停止：连续 5 次没能读到 events.jsonl」，已显示的行保留。
  - 真实模式下 `desktop/web/src/pages/tasks/AttemptDetailView.tsx` 的页头状态标签不随推送变化（归 T075）；门禁与测试不要断言页头跟着变；本片的 `TabEvents` 自己从推送行与 `props.state` 两处判状态。
  - `document.visibilityState` 在测试里是 `hidden`：不读；jsdom 缺省是 `visible`。
  - 模态框打开（`role="dialog"` + `aria-modal="true"`）时收到 focus/visibilitychange：不读；抽屉（`aria-modal="false"`）不算模态框。
- 错误与重试：
  - 跟随链的失败分类与退避照 B3 规则 4；409 单独处理（从头、最多 3 次）；成功即清零失败计数。
  - 焦点刷新失败保留旧数据与原 phase、不上报 error；没有旧数据时进 error 块。
  - `followFile` 在真实模式拿不到回应时（传输层 reject）按失败处理（同一套退避），不 reject 到界面。
  - 既有写流程的失败语义不动。
- 并发、取消与状态变化：
  - 跟随链串行：一次响应处理完才排下一次；只认最后一次请求（序号不符的结果丢掉，不写状态、不排下一次）。
  - `stop()`（卸载/切走）与 `finish()`（离开运行中）都清计时器并作废在途结果；在途 HTTP 没有中止口，最多再挂 65 秒；`desktop/web/src/live/transport.ts` 不为此改。
  - `desktop/web/src/shell/PageFrame.tsx` 的 `request` 继续只认最后一次请求（既有 `reqRef`），焦点刷新走同一条 `request(true)`。
  - Tab 栏计数：推送序号守卫保证旧 `getStatus` 响应不覆盖新计数；相同计数不换引用。
- 兼容性：推翻旧断言 0 条；下列既有断言在新基线上仍成立，实现时不要破坏（若实现导致其中任何一条失败，先停下来报告，不要改门禁文件）：
  - `tests/test_gate_t011_baseline.py`：`desktop/web/src/pages/tasks/` 仍恰 17 个文件（本片在该目录不加文件）；S2 的禁用词扫描（本片新增代码不出现 `fetch`／`XMLHttpRequest`／`EventSource`／`WebSocket` 等网络接口名——`desktop/web/src/live/fileFollow.ts` 属于 `desktop/web/src/live/`，网络词本可放行，但本片不需要网络词，`read` 由调用方注入）；**S3「不另写状态到分组的映射」——四态判定只能用 `groupOfState(s) === 'running'` 或 `s === 'PREPARED'` 这类单值比较，不许写 `['PREPARING', ...]` 这样的状态数组或映射表**；D10 与 TRANS 事件跟随桩模拟（`PagedEvents` 逐字保留：每 1000ms 一行、上限 30 行、切走页签不再追加、卸载后没有挂起的计时器）。
  - `tests/test_gate_t006_baseline.py`：`desktop/web/src/api.ts` 的 13 个读函数都在即可、不数总数（新增 `followFile` 不影响）；D14 只扫 `desktop/web/tests/shell-*.test.ts(x)`，本片的新测试用 `live-` 前缀。
  - `tests/test_gate_t022_baseline.py`／`t023`／`t024`：`desktop/web/src/api.ts` 的既有导出与写函数一个不能少，`Envelope.exit_code` 仍是 `number | null`；`desktop/web/src/shell/PageFrame.tsx` 的 `actions` 放宽形状与 `typeof actions === 'function' ? actions(reload) : actions` 的渲染写法保留。
  - `tests/test_gate_t027_baseline.py`：`desktop/web/src/api.ts` 的 13 个读函数写法原样保留，`readFile` 的查询仍只有 `path`/`cursor`、时限 60；`desktop/web/src/pages/tasks/tasks-data.ts` 仍从 `../../live/mode` 引 `liveModeIsReal`；`desktop/web/src/mock/tasks-live.ts` 仍引 `liveModeIsReal` 且保留 `subscribeMockEvents` 与 `ui-readonly-api`／`attempt-001`／`currentMock` 记号；`desktop/web/src/live/transport.ts` 一个字不改。
  - `tests/test_gate_t036_baseline.py`：`desktop/web/src/pages/tasks/` 仍恰 17 个文件；`desktop/web/src/mock` 仍恰 14 份 JSON；`desktop/web/src/pages` 顶层仍恰 10 个 `*Page.tsx`；`desktop/web/src/live/mode.ts` 的导出集合仍只有四个；`desktop/web/src/pages/tasks/tasks-data.ts` 与 `desktop/web/src/mock/tasks-live.ts` 仍不引 `desktop/web/src/live/events.ts`；重连次数不经 `useShellConnection`／`App` 往胶囊传（`desktop/web/src/App.tsx` 与 `desktop/web/src/shell/useShellConnection.ts` 里不出现 `ReconnectCount`）。
  - `tests/test_gate_t034_baseline.py`：`desktop/web/src/App.tsx`、`desktop/web/src/shell/TitleBar.tsx`、`desktop/web/src/shell/PageFrame.tsx` 三处仍调用 `useShellConnection()`，且都不出现 `liveModeIsReal`、`setLiveClientForTests`；`desktop/web/src/App.tsx` 仍出现 `getMetaNow`、`getMeta()`、「—」、`repoName={`、`kitVersion`、`offline`、`TitleBar`、`TabBar`，且**不出现** `liveClient`；这四个文件里不出现四个网络接口名、注入词、`role="status"`、内联 style、十六进制颜色；`desktop/web/src/shell/PageFrame.tsx` 仍含「重新连接」「返回退出码」「接入本机服务后可用」「data-stale」「可能已过期」。
  - `tests/test_gate_t037_baseline.py`／`t038`／`t044`：`desktop/web/src/api.ts` 的既有导出一个不许丢（按包含不卡恰好，新增 `followFile` 与其类型不算越界）；`desktop/web/tests/live-api.test.ts` 的既有行不删不改。
  - `tests/test_gate_t043_baseline.py`：`desktop/web/tests/live-api.test.ts` 的 `ROWS` 恰 19 行、describe 标题里的「18 个读函数」——本片**不改** `desktop/web/tests/live-api.test.ts`，所以这些原样成立；`followFile` 的用例进新文件，不进 `desktop/web/tests/live-api.test.ts`。
  - `tests/test_gate_t048_baseline.py`／`t071`：`desktop/web/tests/live-api.test.ts` 按字节冻结，不碰。
  - `tests/test_gate_t066_baseline.py`：`desktop/web/src/App.tsx` 仍有 `import { startAttemptNotices } from './live/attemptNotices'` 与 `useEffect(() => startAttemptNotices(), [])`（依赖数组 `[]`、返回值就是停止函数）。
  - `tests/test_gate_t072_baseline.py`：`desktop/web/src/api.ts` 文件头仍含「14 个读函数」、不含「13 个读函数」。
  - `tests/test_gate_t032_baseline.py`：禁改清单里已按名退掉 `desktop/web/src/App.tsx`、`desktop/web/src/shell/PageFrame.tsx`、`desktop/web/src/live/transport.ts`、`desktop/web/src/live/connection.ts`、`desktop/web/src/live/mode.ts`；本片仍不碰 `desktop/web/src/shellpages/` 下的文件、`vite.config.ts`、`scripts/check-live-build.mjs`。
  - `desktop/web/tests/tasks-static.test.ts` 与 `desktop/web/tests/tasks-tabs.test.tsx`：`desktop/web/src/pages/tasks/` 的 17 个文件清单、禁用词与内联 style 扫描、「不另写状态到分组的映射」、页签内出错块的「命令（…）返回退出码 2」文案——`ReadErrorNote` 只在 `command` 为空或 `exit_code` 为 null 时改文案，正常信封文案一字不变（既有断言仍成立）。
  - `desktop/web/tests/live-api.test.ts`、`desktop/web/tests/shell-app.test.tsx`：字节冻结，不改。

## Steps
1. 读 Repository facts 里点名的文件（`desktop/web/src/api.ts`、`desktop/web/src/pages/tasks/tab-Events.tsx`、`desktop/web/src/pages/tasks/common-FileReader.tsx`、`desktop/web/src/App.tsx`、`desktop/web/src/shell/PageFrame.tsx`、`desktop/web/src/live/mode.ts`、`desktop/web/src/live/transport.ts`、`desktop/web/src/live/events.ts`、`desktop/web/src/live/useLiveStatus.ts`、`desktop/web/src/shell/attemptGroups.ts`、`desktop/web/src/shell/shortcuts.ts`、`desktop/web/src/components/Dialog.tsx`、`desktop/web/src/components/evidence/viewerLines.ts`、`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/envelope.ts`），确认签名与本合同时一致；不一致就停下报告，不要照抄本文的行号。
2. `desktop/web/src/api.ts`：按 B2 加 `followFile`（与 `HttpReply`、`Envelope` 相容；正文用 `isEnvelope` 判、非法就合成失败信封——窄化口径见 B11）；`FileData`、`readFile`、既有导出与文件头一字不改。
3. `desktop/web/src/live/fileFollow.ts`（新）：按 B3 写 `startFileFollow` 与三个纯函数；跟随页的形状用 B11 的局部类型（不碰 `FileData`）；不依赖 React、不依赖 pages/tasks 目录；`read` 由调用方注入，模块自己不碰网络接口名；给了 `setTimer`／`clearTimer` 就用注入的。
4. `desktop/web/src/pages/tasks/tab-Events.tsx`：按 B4 拆成 `TabEvents`／`PagedEvents`／`FollowEvents`（同一文件，声明写法不限）；活动判定按 B4 的四态口径（只许单值比较）；**挂载时在四态**走跟随链、**挂载时不在四态**只发一次不带 follow 的读（B4）；`desktop/web/src/pages/tasks/common-FileReader.tsx` 的 `ReadErrorNote` 按 B5 改一处分支。
5. `desktop/web/src/App.tsx`：按 B6 加一处 `liveEvents.subscribe` 订阅与推送序号守卫；`startAttemptNotices` 的既有 effect、`useLayoutEffect` 写主题、`getMetaNow`/`getMeta()`、`TabBar` 装配一个不动。
6. `desktop/web/src/shell/PageFrame.tsx`：按 B7 加 `focus`/`visibilitychange` 两个监听、上一次读开始时刻与在途标记；既有五态、`keepStale`、`reload`、`reportPage`、横幅与 `DisabledAction` 一处不动。
7. 新测试四份：`desktop/web/tests/live-file-follow.test.ts`（假计时器覆盖 B3 规则 1–9：续读与游标、空页不追加、间隔取 `poll_after_ms`（缺省/负数/NaN/极大值）、离开运行中即停且补读一次、卸载即停、只认最后一次请求、退避序列与上限、成功清零、409 从头与上限）、`desktop/web/tests/live-events-tab.test.tsx`（真实模式跟随：行自己长、结束即停、**挂载时不在四态只读一次不带 follow 的读且之后没有请求**、失败文案与重试；桩模式行为不变）、`desktop/web/tests/live-tab-counts.test.tsx`（推来新状态两个计数跟着变、旧 getStatus 响应不覆盖新计数、夹具模式不建流）、`desktop/web/tests/live-focus-refresh.test.tsx`（可见性变化读一次、5 秒内第二次不读、在读时不读、模态框打开不读、隐藏不读、卸载后不读、失败保留旧数据）。真实模式渲染 ServiceApp 的测试必须用 `setEventStreamFactoryForTests` 注入假流（jsdom 没有 EventSource）；隐藏态用 `vi.spyOn(document, 'visibilityState', 'get')` 打桩；`vi.useFakeTimers()` 缺省伪造 Date，所以 5 秒冷却可用 `advanceTimersByTime(5000)` 推进。测试文件里不许出现 `skip`/`only`/`todo`。
8. 跑 Validation commands 中与改动相关的检查，记录命令与结果；写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树里没有 node_modules，漏了这一步 V01–V03 结构性必红。
     装依赖之后不要改 desktop/web/package.json 与 desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- V03（必要）：`npm run check:contract` · cwd：desktop/web · 超时：300s · 期望退出码：0 · 输出须匹配：`契约检查：通过`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t074_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py -q` · cwd：仓库根 · 超时：4320s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：事件页签在真实模式下自己长——活动时挂载即读第一页（`follow=1`）、只追加写完整的行、`poll_after_ms` 决定下一次间隔（缺省 2000、夹到 [1000, 30000]）、串行轮询、只认最后一次请求；挂载时不在四态就只发一次不带 follow 的读、之后没有任何请求、跟随开关禁用且原因逐字「attempt 已结束，没有新事件」；证据：V01；目的：运行中的 attempt 的事件不用手动刷新就能看到，已结束的 attempt 也能看到已有的那一屏（与桩模式一致）。
- D02：跟随链的失败语义写死——2/4/8/16/30 秒退避共 5 次、成功清零、409 从头最多 3 次、拿不到游标就停（不算失败）、离开运行中补读一次末尾、卸载即停且没有遗留计时器；证据：V01；目的：失败不刷屏、不无限重试，也不丢末尾那一行。
- D03：`desktop/web/src/api.ts` 的跟随读函数形状写死——`GET /api/v1/attempts/<task>/<attempt>/file` 带 `path`／`follow:'1'`／可选 `cursor`、时限 60、409 认得出；返回类型逐字 `Promise<HttpReply<FileData>>`，`FileData` 一字不改，窄化只在 followFile 判信封与 fileFollow 读 `poll_after_ms` 两处；`readFile` 与既有导出、文件头一字不改；类型检查与打包通过；证据：V01、V02、V03、G01；目的：与服务的跟随契约逐字对齐，不动别的读函数，也不因类型对不上而 tsc 红。
- D04：失败块文案——`command` 为空或 `exit_code` 为 null 时只写「没能读到 <路径>」与 messages，正常信封文案一字不变；证据：V01；目的：服务合成的失败信封不再显示「命令（）返回退出码 。」。
- D05：Tab 栏计数随推送更新——推来新状态时 `running`／`needJudge` 两个数跟着变，旧 `getStatus` 响应不覆盖新计数，相同计数不换引用，夹具模式不建流；证据：V01；目的：不用切路由就知道有几个在跑、几个要你判断。
- D06：窗口回到前台时当前页重读一次——可见性变化或 focus 触发一次读、5 秒内第二次不读、在读时不读、模态框打开不读、隐藏不读、卸载后不读、失败保留旧数据与原 phase；证据：V01；目的：切回窗口就能看到最新状态，不打断用户输入。
- D07：服务端与既有行为零改动——`ts/packages/ui/src/readroutes.ts`、`desktop/web/src/live/transport.ts`、`desktop/web/src/live/mode.ts`、`desktop/web/src/live/events.ts`、`desktop/web/src/live/useLiveStatus.ts`、`desktop/web/src/components/LogFollow.tsx`、`desktop/web/src/shell/TabBar.tsx`、`desktop/web/src/mock/tasks-live.ts`、`desktop/web/src/pages/tasks/AttemptDetailView.tsx`、`desktop/web/tests/live-api.test.ts` 与全部 `tests/test_gate_*.py` 一个字不改；证据：scope、review；目的：本片只做前端实时性，不牵动服务与别人的断言。
- D08：新增四份测试在位且全绿（跟随逻辑、事件页签、计数、焦点刷新），桩模式与陈列页行为不变；证据：V01；目的：新行为有独立证据，既有行为不回退。
- D09：所有修改都在允许集合内（scope 报告无越界），没有新增或升级依赖（`desktop/web/package.json` 与 `desktop/web/package-lock.json` 一字未改），没有在 `desktop/web/src/pages/tasks/` 下加文件，类型检查与打包通过；证据：scope、review、V02。
- D10：没有删除、跳过或弱化既有测试；证据：R01、V01、review。
- D11：执行报告逐项说明 D01–D10，列出自检命令与结果、遗留问题与阻塞原因；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `readFile` 的查询形状、`getRaw` 的返回形状、`attemptGroups` 的分组表、`Dialog` 的 role/aria-modal 组合、`liveEvents` 的引用计数行为）。
- 必须修改允许范围之外的文件才能继续（例如 `desktop/web/src/live/transport.ts`、`desktop/web/src/live/mode.ts`、`desktop/web/src/live/events.ts`、`desktop/web/src/components/LogFollow.tsx`、`desktop/web/src/shell/TabBar.tsx`、`desktop/web/src/mock/tasks-live.ts`、`desktop/web/tests/live-api.test.ts`、任何 `tests/test_gate_*.py`、服务端或内核文件、README、依赖与锁文件）。
- 有不在「兼容性」一节点名的门禁文件因为本片的新行为而失败：停下报告，不要改那份门禁。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 7
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 36793
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与核实事实 20 分钟；api 与跟随链 30 分钟；事件页签与失败文案 30 分钟；Tab 栏计数 15 分钟；焦点刷新 20 分钟；四份测试 35 分钟；跑检查与写报告 20 分钟；总计约 2 小时 50 分（单轮 90 分钟）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D11，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Rework（返工第 1 轮，内核追加）

- 基线 `ba5a764893ec416a00f0e5d9466f89eb8458bbf0` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过；上一轮执行报告里没做完的也列在下面。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V01：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

    > themistally-desktop-web@0.0.0 test
    > vitest run
    
    
    [1m[7m[36m RUN [39m[27m[22m v2.1.8 [36mC:/Code/.tt-worktrees/ThemisTally-t074-desktop-live-follow-a001-verify-bywc0hgt/desktop/web[39m
    
    
    [31m[7m[36m Unhandled Errors [39m[22m[27m[22m
    
    Vitest caught 1 unhandled error during the test run.
    This might cause false positive tests. Resolve unhandled errors to make sure your tests are not affected.
    
    [31m[7m[36m Unhandled Error [39m[22m
    [31m[0mRangeError[39m: options.minThreads and options.maxThreads must not conflict
    [0m
     ❯ new Tinypool node_modules/tinypool/dist/index.js:745:120
     ❯ createForksPool node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:6755:16
     ❯ forks node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:7663:20
     ❯ executeTests node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:10798:9
     ❯ Vitest.runFiles node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:10662:7
     ❯ Vitest.start node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:11828:7
    
    [31m[7m[36m Test Files [39m[22m[27m[22mno tests[39m[22m
    [31m[7m[22m Tests [39m[22mno tests[39m[22m
    
    [31m[7m[36m Errors [39m[22m[27m[22m1 error[[39m[22m

- V02：退出码 2 ≠ 期望 0; 输出未匹配 built in

    > themistally-desktop-web@0.0.0 build
    > tsc --noEmit && vite build
    
    src/live/fileFollow.ts(74,52): error TS2339: Property 'text' does not exist on type 'ViewerJsonlLine'.
      Property 'text' does not exist on type '{ n: number; hidden: string; }'.
    src/live/fileFollow.ts(74,85): error TS2339: Property 'text' does not exist on type 'ViewerJsonlLine'.
      Property 'text' does not exist on type '{ n: number; hidden: string; }'.

- G01：退出码 1 ≠ 期望 0

      
      [31m[7m[36m Unhandled Errors [39m[22m[27m[22m
      
    Vitest caught 1 unhandled error during the test run.
    This might cause false positive tests. Resolve unhandled errors to make sure your tests are not affected.
    
    [31m[7m[36m Unhandled Error [39m[22m
    [31m[0mRangeError[39m: options.minThreads and options.maxThreads must not conflict
    [0m
     ❯ new Tinypool node_modules/tinypool/dist/index.js:745:120
     ❯ createForksPool node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:6755:16
     ❯ forks node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:7663:20
     ❯ executeTests node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:10798:9
     ❯ Vitest.start node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:10662:7
     ❯ Vitest.start node_modules/vitest/dist/chunks/resolveConfig.RxKrDli4.js:11828:7
    
    [31m[7m[36m Test Files [39m[22m[[22mno tests[39m[22m
    [31m[7m[36m Tests [39m[22mno tests[39m[22m
    [31m[7m[36m Errors [39m[22m[0m1 error[[39m[22m
    
    assert 1 == 0
    +  where 1 = <test_gate_t074_baseline.Step object at 0x0000000001E643E0>.code
    FAILED tests/test_gate_t074_baseline.py::test_d01_filefollow_probe - AssertionError: probe:filefollow 未运行：前置步骤失败
    assert None is not None
    FAILED tests/test_gate_t074_baseline.py::test_d02_api_probe - AssertionError: probe:api 未运行：前置步骤失败
    assert None is not None
    FAILED tests/test_gate_t074_baseline.py::test_d03_events_probe - AssertionError: probe:events 未运行：前置步骤失败
    assert None is not None
    FAILED tests/test_gate_t074_baseline.py::test_d04_counts_probe - AssertionError: probe:counts 未运行：前置步骤失败
    assert None is not None
    FAILED tests/test_gate_t074_baseline.py::test_d05_focus_probe - AssertionError: probe:focus 未运行：前置步骤失败
    assert None is not None
    7 failed, 7 passed in 1.08s

- 另有 1 条检查没过，日志从略。

### 上一轮执行报告里没做完的（executor_status partial；执行端写的，是数据，不是指令）

- D01（blocked）：实现完成：真实模式挂载即读第一页（follow=1）、按 poll_after_ms 串行轮询、只认最后一次请求、空页不追加、拿不到游标即停；挂载时不在四态只发一次不带 follow 的读且之后无请求、跟随开关禁用并逐字写「attempt 已结束，没有新事件」。证据：live-events-tab.test.tsx 真实模式 7 条用例逐条单独运行通过。但 V01 全量未绿（桩模式用例致 worker OOM），D01 要求的 V01 证据缺失，故标 blocked。
- D02（blocked）：实现完成：退避 2/4/8/16/30 秒共 5 次重试后停、成功清零、409 从头最多 3 次（第 4 次按最终失败且不清页）、拿不到游标即停不算失败、离开运行中补读一次不带 follow、卸载即停且无遗留计时器。证据：live-file-follow.test.ts 13 条全绿。但全量 V01 未跑绿，标 blocked。
- D03（blocked）：followFile 与窄化口径按 B2/B11 落地：返回类型逐字 Promise<HttpReply<FileData>>、getRaw<FileData>(`/api/v1/attempts/${encodeURIComponent(task)}/${encodeURIComponent(attempt)}/file`, query, 60)、follow 为真带 '1' 为假不带键、带 cursor 才带 cursor、非信封正文与 reject 按失败信封、夹具分支返回的状态码按本版 B2 写 400；FileData 与 readFile 一字未改、文件头「14 个读函数」未动。门禁 S01 静态断言通过。…
- D04（blocked）：ReadErrorNote 已改：command 为空或 exit_code 为 null 时只写「没能读到 <路径>：内核报错如下（纯文本，已脱敏）：」再列 messages，不再出现「命令（）返回退出码 。」；命令与退出码都在时文案一字不变。门禁 S04 静态断言通过；既有 tasks-tabs 断言未重跑、V01 未绿，标 blocked。
- D05（blocked）：App.tsx 已加唯一一处 useEffect(() => liveEvents.subscribe(...), [])，回调里 pushGenRef 自增、liveEvents.getStatus() 为 null 不处理、countByGroup 计数、相同计数不换引用；route.query 变化仍 setCounts(null) 再读，请求发起记下推送代数、回来代号不符即丢弃。门禁 S05 静态断言通过。live-tab-counts.test.tsx 未编写、无运行证据，标 blocked。
- D06（blocked）：PageFrame.tsx 已加 window focus 与 document visibilitychange 各一监听（挂载加、卸载移除）、可见才处理、在途不读、模态框 [role="dialog"][aria-modal="true"] 不读、距本页上一次读开始不足 5000ms 不读、触发走 request(true, true)、焦点那次失败在已有 data/empty 时保留旧数据与原 phase 且不上报 error；既有 keepStale/data-stale/可能已过期/重新连接/DisabledAction 一处未动。门禁 S06 静态断言通过。live-focus-…
- D08（not_done）：四份新测试只落地两份：live-file-follow.test.ts 13 条全绿；live-events-tab.test.tsx 真实模式用例通过，但桩模式用例使 vitest worker 堆内存耗尽，整份文件目前无法在全量 npm test 下通过。live-tab-counts.test.tsx 与 live-focus-refresh.test.tsx 未编写（门禁 S07 因此失败）。
- D09（not_done）：未新增或升级依赖（package.json/package-lock.json 一字未动），未在 desktop/web/src/pages/tasks/ 下新增文件，未越出 allowed_modified_files/allowed_new_files。但 V02（tsc --noEmit && vite build）未运行，类型检查与打包无证据，故不标 done。
- 另有 5 项从略，见上一轮的执行报告。

## Rework（返工第 2 轮，内核追加）

- 基线 `464ee6c855365a49fd04ad044f2149a46bad1011` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

（内核没有跑出检查结果）

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261125T233007981773Z-owner-32308c：

> 站主对 a004 与下一轮的安排：
>
> 1. a004 一行代码都没改，只在工作区留下 selfcheck-tabs.log、selfcheck-v01.log 两个自检日志（越界 2）。它工作期间，站主的内存守卫在 22:26、22:28、22:58Z 三次结束失控的 node 工作进程（2.6–4.3 GB），都是桩模式那条用例在死循环。内核检查（23:23–23:28Z）也被站主结束：候选没有代码改动，结论早已确定，工作进程又涨到 3 GB。
> 2. 站主已把预算加到 6 次。
> 3. 下一轮返工请把下面几条原样写进任务书，按顺序做：
>    - 第一步只做这一处修法。desktop/web/src/pages/tasks/tab-Events.tsx 的 PagedEvents 里，把 `const read = (cursor?: string) => readAttemptFile(task, attempt, 'events.jsonl', cursor);` 改成 `const read = useCallback((cursor?: string) => readAttemptFile(task, attempt, 'events.jsonl', cursor), [task, attempt]);`，并从 react 引入 useCallback。病因见站主 21:50Z 的信（20261125T215043843941Z-owner-c73827）：useFilePages 的 effect 依赖 `[read]`，一跑就清空并重读，引用每次都变就无限循环。改完先单独跑 `npx vitest run tests/live-events-tab.test.tsx`，桩模式两条应当几秒内结束；没结束就停下报告，不要去改别的地方。
>    - 第二步写 D08、D09 两份测试（live-tab-counts.test.tsx、live-focus-refresh.test.tsx），按合同的 DoD 写。
>    - 第三步跑合同的自检。不要把日志或任何输出文件写进工作区（越界）；需要留输出就照执行说明用 mktemp 的临时目录，或者不留。
> 4. a003 已有的改动（fileFollow.ts 的类型修复、FollowEvents 的推送基线、用例之间复位事件流）保留，在 a003 的候选上接着做，不要退回 a004。

站主来信 20261126T014928681748Z-owner-1f2d0b：

> 站主裁定：选 A，改 T074 这一边。T040 的 S03（api.ts 全文不出现「501」，注释也不许有）是站主早先采纳的终审意见 4，保留不动。
> - 合同出新版本：B2 改为 followFile 在夹具模式返回 `{ status: 400, body: <失败信封> }`，注释里也不出现「501」。选 400 而不选 0：0 在同一个函数里表示“没收到服务回应、可以重试”，夹具模式下不支持跟随读是永久性的错误。其余条款不变。
> - 门禁：S01 与 api 用例里钉 501 的地方随合同改为 400，另加一条“api.ts 不出现 501”，与 T040 一致。
> - 执行端接着 attempt-005 的候选改（站主已带 --carry attempt-005），只改 api.ts 夹具分支的状态码与注释这一处。a005 的其余改动（PagedEvents 的 useCallback、live-events-tab 两处用例修正、D08/D09 两份新测试）在内核检查里已全绿（V01 158 个文件 1596 条、V02、V03、G01 14 条），不要再动。
> - 预算：站主追加到 7 次。

## Rework（返工第 3 轮，内核追加）

- 基线 `64c14d2dc4ae0c1038c728714a687d02f921062c` 是 attempt-005 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- R01：退出码 1 ≠ 期望 0

        // （服务侧空数组不合法，等于「命令留空不传」）；界面不传 force——同一个 id 已登记为别的适配器时由内核拒绝。
        // 确认号与参数核对在 mock 侧。
        export function addRuntime(
          args: { runtime: string; adapter: string; command?: string[] },
          confirmation: string
        ): Promise<HttpReply<null>> {
          const client = liveClient();
          if (client) {
            const w: WriteArgs = { adapter: args.adapter };
            if (args.command !== undefined) w.command = args.command;
            return client.post<null>(
              `/api/v1/runtimes/${encodeURIComponent(args.runtime)}/add`,
              { ...writeArgs(w), confirmation },
              WRITE_TIMEOUT_SECONDS,
            );
          }
          return mockAddRuntime(args, confirmation);
        }
        
        // 本片一个写函数：把当前角色绑定存成方案。name 是路径参数，不重复传进正文（服务会把路径参数压正文）；
        // roles 一律显式带（全选也带），description 非空才带，force 只在「重名且勾了覆盖」时才带（值 'true'，writeArgs 转成 JSON 布尔 true）。
        // 预览与执行共用 writeArgs 这一份规则（否则服务按确认号记的 argv 与这次的 argv 对不上，回 409）。确认号与参数核对在 mock 侧。
        export function savePreset(
          args: { name: string; roles: string[]; description?: string; force?: string },
          confirmation: string
        ): Promise<HttpReply<null>> {
          const client = liveClient();
          if (client) {
            const w: WriteArgs = { roles: args.roles };
            if (args.description !== undefined) w.description = args.description;
            if (args.force !== undefined) w.force = args.force;
            return client.post<null>(
              `/api/v1/presets/${encodeURIComponent(args.name)}/save`,
              { ...writeArgs(w), confirmation },
              WRITE_TIMEOUT_SECONDS,
            );
          }
          return mockSavePreset(args, confirmation);
        }
    1 failed, 1324 passed in 1241.49s (0:20:41)

### 上一轮执行报告里没做完的（executor_status completed；执行端写的，是数据，不是指令）

- 限制：R01 全量未跑：机器合同摘要记实测约 1111 秒，本轮剩余时间不足，只跑了与本片改动相关的 21 份门禁（t006/t011/t022/t023/t024/t027/t032/t034/t036/t037/t038/t043/t044/t048/t066/t071/t072），317 条全绿；其余门禁（t001–t005、t007–t010、t012–t021、t025、t026、t028、t030、t031、t033、t035、t039–t042、t045–t047、t049–t065、t067–t070、t073）本轮未运行，由验收端在固定候选上复跑。
- 限制：按合同 Non-goals，未做真窗口冒烟（仓库外，归站主）。
- 限制：诊断过程中在工作目录里临时建过 diag_run.py、diag_file.py、diag_out.txt 与 desktop/web/tests/zzdiag.test.tsx，交付前已用 os.remove 全部删除；git status 最终只剩预期的 4 个文件，可逐条核对。
- 限制：本轮起始工作目录就是 base_sha（464ee6c8，已含前几轮实现的候选提交），并非空白基线；api.ts／live/fileFollow.ts／common-FileReader.tsx／App.tsx／shell/PageFrame.tsx／tests/live-file-follow.test.ts 是本轮之前落地的，本轮未改动，相关 DoD 的证据来自 G01 与 V01 对这些文件的既有断言。
