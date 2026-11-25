# TASK: t073-desktop-hub-letters

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 45a33cc9da957b435ccc92ed3f47938fdba1d2c3
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
服务加第 24 条只读路由 `GET /api/v1/hub/letters/<T>`（内核 `config hub letters --task=<T> --json`，逐字段白名单，正文走默认脱敏）；「七端与信箱」页的任务号变成按钮，点开右侧抽屉看这个主任务的信件（最新的在上、正文可展开）；架构文档 D11 与 UI 文档 6.11、6.13 同步。

## Non-goals
- 不改内核：`scripts/kit_roles.py`、`scripts/kit_hub.py`、`scripts/kit_config.py`、`ts/packages/config`、`ts/packages/hub`、`ts/packages/dispatcher`、`ts/packages/contracts` 一字不动。
- 不读回合记录与账本；不发信、不收信、不停止、不登记；不加轮询、推送、EventSource。
- 不改任何 README（根 `README.md`、`ts/packages/ui/README.md`、`desktop/web/README.md`）：站主任务书把 README 列在「不在范围」，README 的命令一览留给站主提交改写之后那一片。
- 不改共享组件（`desktop/web/src/components/**`）、不改外壳与导航（`desktop/web/src/shell/**`）、不在 `desktop/web/src/pages/` 顶层加新页面。
- 不加、不升依赖（`package.json`、`package-lock.json`、`bun.lock` 一字不改）。
- 不动「七端与信箱」页的导航、页首未读行、阶段格与已结项展开等既有行为。

## Repository facts
（行号是基线 686986bab39e5762184e86b85acf33e1c8051e39 上读出来的；合同端只读核实，没有跑任何测试。）
- 内核：`scripts/kit_roles.py:1509–1610`——`HUB_LETTERS_SCHEMA = "hub-letters.v1"`（:1511）、`BODY_LIMIT = 16000`（:1513）、`HUB_LETTER_HEAD`（:1517）、`HUB_LETTER_AT_RE`（:1519）；`_hub_letter_list`（:1523）输出逐字 `{"schema_version": "hub-letters.v1", "task": <T>, "letters": [...]}`（:1527）；每封恰好十个键、键序 msg_id、at、from、to、task_id、in_reply_to、type、unread、body、body_truncated（:1601–1602），缺的头部键给 null，正文按码点截到 16000；排序按（文件名，收件人次序，new 在 cur 前）（:1554–1562），所以从旧到新；`at` 是 `YYYY-MM-DDTHH:MM:SSZ`，开头不合形状给 null（:1605–1610）。
- msg_id：`scripts/kit_hub.py:896–898` 是 `<utc_compact>-<别名>-<6 位十六进制>`，utc_compact 是 `%Y%m%dT%H%M%S%fZ`（:593–594）即 8 位数字、T、12 位数字、Z；别名：站主 owner、内核 kernel、其余照名字（SENDER_ALIAS，:77）。
- 发信人与收件人（kit_hub.py:77–81 的 OWNER/KERNEL/COORDINATOR/ROSTER）：站主、内核、womovie-c8 与六个工人（planner-opus、contract-glm、gate-sonnet、audit-sonnet、exec-step、jev-judge）；收件人名单 HUB_RECIPIENTS（kit_roles.py:1417）。信件头部写的 from/to 就是这些名字（kit_hub.py:6677 的 meta赋值）。
- 信件类型四组（kit_hub.py:78–81）：WORKER_TYPES（交付、返工完成、提问、阻塞、交接、进度）、COORDINATOR_TYPES（开工、返工、通过、等待、停止、汇报、提问）、OWNER_TYPES（任务、回复、停止）、KERNEL_TYPES（核验、阻塞）；并集 15 个：交付、返工完成、提问、阻塞、交接、进度、开工、返工、通过、等待、停止、汇报、任务、回复、核验。
- 阶段（kit_hub.py:96–106）：1-plan、2-contract、3-gate-pre、3j-jev、4-audit-pre、5-exec、6-gate-post、6j-jev、7-audit-post。
- 内核 CLI：`scripts/kit_config.py:1679–1681` 的 `config hub letters --task <T> [--json]`（argparse，`--task=T072` 也认）；任务号不合 `^T[0-9]{3,6}$` 时内核以用法错误退出（kit_roles.py:1536–1540）。
- 服务：`ts/packages/ui/src/readroutes.ts`（684 行）——`READ_ROUTE_ARGV`（:93–121，末条 api.hub.status.get 在 :120）、`readRoutes()`（:453–651，末条在 :646–650）、`READ_ROUTE_SPECS`（:660–684，末条在 :683）；DEFAULT_TIMEOUT 是 30；带路径参数的先例：api.attempts.show（:499–506，pattern `/^\/api\/v1\/attempts\/([^/]+)\/([^/]+)$/u`，不合就 badParam("任务 ID 不合法")）、api.plugins.show（:589–596，badParam("插件 ID 不合法")）；路由从 url.pathname 匹配（app.ts:98、:111），参数是未解码的片段。
- 白名单：`ts/packages/ui/src/redaction.ts`——`allowIsoSecondUtc`（:121，秒级 ISO 8601 UTC，null 放行）、`allowHubTaskId`（:215，null 放行，否则 `^T[0-9]{3,6}$`）、`HUB_STATUS_ALLOW`（:190–212）；`ts/packages/base/src/secrets.ts` 的 `allowEnum`（:275，值相等且类型相同，null 要写进 choices 才放行 null）、AllowList 的 `*` 通配数组下标。
- 前端：`desktop/web/src/api.ts` 的 `getHubStatus`（:688–694，live 分支 `client.get('/api/v1/hub/status', undefined, 30)`、桩分支走 `read()`）；文件头写「14 个读函数」（t072 S03 钉着，不改）。`desktop/web/src/pages/HubStatusPage.tsx` 用 PageFrame；`desktop/web/src/pages/readonly1/hub-StatusView.tsx`（两张表、任务号格是纯文本、rowAttrs 的 data-task 是任务号原文）；`desktop/web/src/pages/readonly1/hub-logic.ts`（`hubStageName` 阶段中文名、`hubClock` 本地时间、`hubPostName` 岗位中文名）。
- 抽屉与焦点：`desktop/web/src/components/Drawer.tsx`（props open/onClose/title/children/footer；打开时焦点进入、关闭后还给触发元素）；`desktop/web/src/components/overlay/useOverlayFocus.ts`；`desktop/web/src/pages/readonly2/plugins-PluginDrawer.tsx`（读取函数作参数、只认最后一次请求、卸载后不写状态）；`desktop/web/src/pages/readonly2/plugins-PluginsView.tsx:125–133`（关闭后自己移焦点的先例）。
- 表格：`desktop/web/src/components/Table.tsx:84–87`（行 keydown 对 Enter preventDefault）、:57–64（rows 换新数组时把表内焦点挪到行）、:113（格里的焦点冒泡到行的 onFocus）。
- 组件：`desktop/web/src/components/Button.tsx:5–7`（variant 有 primary/secondary/ghost/danger，size 有 sm/md/lg）；`desktop/web/src/components/Tag.tsx:4–12`（tone 有 neutral/info/success/warning/danger/brand/attention）。
- 门禁与包内用例的旧断言（逐处改法写在「兼容性」一节）：`tests/test_gate_t042_baseline.py` 的 :406–408（条数注释三处 23 条）、:539–547（时限数组末三位 60、150、30）、:367/:515/:567（「不应少于 23」的下限）、:614/:632（README 的 23 条；本片不改 README，这两处不动）；`tests/test_gate_t072_baseline.py` 的 :281–284（readroutes.ts 的「23 条」至少三处、「22 条」不许有）、:636–640（t042 的记号）、:648/:650/:652（三份包内用例的条数）、:584–588（README 断言；不动）；`ts/packages/ui/test/routes-auth.test.ts`（:1、:3、:20、:45–46、:79、:80、:84、:128）、`ts/packages/ui/test/kernel-runner.test.ts`（:77、:80、:99、:101 的时限数组）、`ts/packages/ui/test/argv-templates.test.ts`（:73、:77、:80–92 的「取值的选项一律 --opt=值」）。
- 文档：`docs/themis-tally-3.0-桌面端.md:675` 的 D11「七端与信箱」行（4 列）；`docs/themis-tally-3.0-桌面端-UI设计.md:752` 的 6.11、:760–762 的 6.13。t001 A19（:497–505）钉 D11 那行的4 列、内容列含「未读的信、思考档位、只读」、命令列含两条旧命令、末列以「是」开头；t001 B12（:589–593）钉 UI 6.11 含「七端与信箱、只读、不启动角色」；t072 S09（:532–571）钉 6.11 含「七端与信箱已是一页，见 6.13」且 UI 文档的 text/json 代码块仍是 10 个/20 个。
- 工具链：仓库根用 `python -m pytest`；`ts` 是 Bun 工作区（vitest 按 `node node_modules/vitest/vitest.mjs run …` 调用，cwd `ts`）；`desktop/web` 是 npm 工程（`npm test` = vitest run，`npm run build` = tsc --noEmit && vite build）。
- 基线检查：合同端只读，没有跑任何测试；基线检查由内核在执行之前跑过并记录（见基线检查记录），执行端不必再跑一遍整套测试。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - desktop/web/src/api.ts
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/tests/hub-logic.test.ts
  - desktop/web/tests/page-hub-status.test.tsx
  - docs/themis-tally-3.0-桌面端.md
  - docs/themis-tally-3.0-桌面端-UI设计.md
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t072_baseline.py
- allowed_new_files:
  - ts/packages/ui/test/hub-letters-routes.test.ts
  - ts/packages/ui/test/hub-letters-real.test.ts
  - desktop/web/src/mock/hub-letters.ts
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/tests/api-hub-letters.test.ts
  - desktop/web/tests/hub-letters-logic.test.ts
  - desktop/web/tests/hub-letters-drawer.test.tsx
- allowed_deleted_files: 无
- forbidden_paths: `tests/test_gate_t073_*.py`、`scripts/**`、`ts/packages/base/**`、`ts/packages/cli/**`、`ts/packages/config/**`、`ts/packages/contracts/**`、`ts/packages/dispatcher/**`、`ts/packages/hub/**`、`ts/mutations/**`、`ts/packages/ui/src/server.ts`、`ts/packages/ui/src/writeroutes.ts`、`desktop/web/src/components/**`、`desktop/web/src/shell/**`、`desktop/web/src/mock/hub-status.ts`、`desktop/web/src/pages/readonly1/roles-logic.ts`、`desktop/web/src/pages/readonly1/roles-HubPosts.tsx`、`desktop/web/src/pages/readonly1/roles-styles.css`、`README.md`、`ts/packages/ui/README.md`、`desktop/web/README.md`
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的字符串逐字写死，实现时照抄。）
- 正常输入：
  - **B1 服务路由**：`ts/packages/ui/src/readroutes.ts` 加一条 GET 路由，名字 `api.hub.letters.get`，pattern 逐字 `/^\/api\/v1\/hub\/letters\/([^/]+)$/u`，追加在路由表末（api.hub.status.get 之后）；路径参数不合 `^T[0-9]{3,6}$` 时回 `badParam("任务号不合法")`（400），**不起内核**；argv 逐字 `["config", "hub", "letters", "--task=" + <T>, "--json"]`；处理器逐字 `jsonRoute(state, ["config", "hub", "letters", `--task=${task}`, "--json"], at("api.hub.letters.get", DEFAULT_TIMEOUT), input, HUB_LETTERS_ALLOW)`，不标 public（不带会话 401）。`READ_ROUTE_ARGV` 末尾加 `"api.hub.letters.get": ["config", "hub", "letters", "--task=T072", "--json"]`；`READ_ROUTE_SPECS` 末尾加 `{ name: "api.hub.letters.get", path: "/api/v1/hub/letters/T072", timeoutSeconds: DEFAULT_TIMEOUT }`。
    **argv 的选项值一律写成 `--opt=值`**（readroutes.ts 文件头第 3 行、argv-templates.test.ts:80–92）：所以是 `--task=T072`，不是 `--task` `T072` 两项；内核的 argparse 两种都认。
    **条数注释**：readroutes.ts 全文含「23 条」的地方有三处要改成「24 条」——:1 文件头「// 23 条只读数据路由（…」、:451 readRoutes() 说明「建 23 条读路由（…」、:655 登记表说明「23 条读路由的登记表：…」；:658 的「本片加的 hub status 读路由（第 23 条）」**原文保留**（hub status 确是第 23 条），在其后补一句本片的，逐字写：「本片加的 hub letters 读路由（第 24 条）：GET /api/v1/hub/letters/<T> → config hub letters --task=<T> --json，时限 30 秒（DEFAULT_TIMEOUT）。」；「api.hub.roles.get 是第 20 条」原文保留；去注释后不出现 WRITE。`redaction.ts` 的 `HUB_LETTERS_ALLOW` 要在 readroutes.ts 的 import 里加进去。
  - **B2 白名单 HUB_LETTERS_ALLOW**（`ts/packages/ui/src/redaction.ts` 新导出，恰好 11 条路径，次序如下）：
    1. `["schema_version"]` → `allowEnum("hub-letters.v1")`
    2. `["task"]` → `allowHubTaskId`（null 放行；内核从不给 null）
    3. `["letters", "*", "msg_id"]` → 新导出校验函数：null 放行，否则合 `^[0-9]{8}T[0-9]{12}Z-(?:owner|kernel|womovie-c8|planner-opus|contract-glm|gate-sonnet|jev-judge|audit-sonnet|exec-step)-[0-9a-f]{6}$`（kit_hub.py:896–898 的 new_msg_id 与 SENDER_ALIAS）
    4. `["letters", "*", "at"]` → `allowIsoSecondUtc`（null 放行）
    5. `["letters", "*", "from"]` → `allowEnum("womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主", "内核", null)`
    6. `["letters", "*", "to"]` → 同上
    7. `["letters", "*", "task_id"]` → 新导出校验函数：null 放行，否则合 `^T[0-9]{3,6}(?:-(?:1-plan|2-contract|3-gate-pre|3j-jev|4-audit-pre|5-exec|6-gate-post|6j-jev|7-audit-post))?$`（kit_hub.py:96–106 的九个阶段）
    8. `["letters", "*", "in_reply_to"]` → 新导出校验函数：null 放行，否则是字面的 `none` 或第 3 条的 msg_id 形状
    9. `["letters", "*", "type"]` → `allowEnum("交付", "返工完成", "提问", "阻塞", "交接", "进度", "开工", "返工", "通过", "等待", "停止", "汇报", "任务", "回复", "核验", null)`
    10. `["letters", "*", "unread"]` → `allowEnum(true, false)`
    11. `["letters", "*", "body_truncated"]` → `allowEnum(true, false)`
    **body 不登记**，照默认口径过 redactSecrets（secrets.ts 的 redactJsonAllowing 对没登记的字符串走 redactSecrets）：只遮像凭据的片段，其余原样。注释里写清每个取值的出处，以及 body 不登记的理由（任务书实测：2848 封信过一遍 redactSecrets 只改动 54 封、1.9%，没有一封丢掉一半以上的字；若把正文登记成 allowPreviewText，这 54 封会整封变成 `<redacted>`）。合格的值（含 null）原样返回；越界的枚举、不合形状的值变 `<redacted>`。既有导出与函数一个不改；redaction.ts 里两行变异锚点（现 :322 与 :340）一字不动。
  - **B3 前端数据层**：`desktop/web/src/api.ts` 加两个导出类型与一个读函数（既有导出与签名一个不改；文件头「14 个读函数」**不改**，t072 S03 钉着它）：
    - `export interface HubLetter { msg_id: string; at: string | null; from: string | null; to: string | null; task_id: string | null; in_reply_to: string | null; type: string | null; unread: boolean; body: string; body_truncated: boolean; }`
    - `export interface HubLettersData { schema_version: string; task: string | null; letters: HubLetter[]; }`
    - `export function getHubLetters(task: string): Promise<Envelope<HubLettersData>>`：live 分支逐字 `client.get<HubLettersData>(`/api/v1/hub/letters/${encodeURIComponent(task)}`, undefined, 30)`；桩分支 `read(['config', 'hub', 'letters', `--task=${task}`, '--json'], (mode) => okEnvelope(['config', 'hub', 'letters', `--task=${task}`, '--json'], mode === 'empty' ? clone(EMPTY_HUB_LETTERS) : clone(HUB_LETTERS_DATA)))`。
  - **B4 夹具**：`desktop/web/src/mock/hub-letters.ts`（新，只 .ts，不动 mock 下的14 份 JSON）导出 `HUB_LETTERS_DATA` 与 `EMPTY_HUB_LETTERS`；从 `../api` 只 `import type`。样例覆盖多种类型、一封 unread 为 true、一封 at 为 null、一封 body_truncated 为 true、一封正文里含 `<b>x</b>`；`EMPTY_HUB_LETTERS` 的 letters 是空数组。文件里不出现任何像凭据的值。
  - **B5 纯函数**（加在 `desktop/web/src/pages/readonly1/hub-logic.ts`，从 `../../api` 只 `import type`，不碰 DOM、不引计时器；既有导出不改）：
    - `hubLetterName(who: string | null): string`：null → 「—」；站主 → 「站主」；内核 → 「内核」；jev-judge → 「JEV」；其余六个工人走既有的 `hubPostName`（womovie-c8→协调人、planner-opus→规划端、contract-glm→合同端、gate-sonnet→门禁端、audit-sonnet→审核端、exec-step→执行端）；未知原样。
    - `hubLetterStage(taskId: string | null): string`：null → 「—」；合 `^T[0-9]{3,6}$` → 「主任务」；形如 `T073-5-exec` →阶段中文名（用既有的 `hubStageName`，5-exec → 「执行」）；阶段后缀未知 → 该后缀原样；整体不认 → 原样。
    - `hubLetterTypeTone(type: string | null): HubTone`：「阻塞」→ danger；「返工」「返工完成」→ warning；「交付」「通过」「核验」→ success；其余（含 null）→ neutral。
    - `hubLetterTime(at: string | null, msgId: string): string`：at 非 null 且能解析成日期 → 本地时间 `MM-DD HH:mm`（照既有 hubClock 的写法）；否则（at 为 null 或解析不了）→ 信件编号 msgId。
    - `hubLetterBodyParts(body: string): { first: string; rest: string }`：按换行切分；first 是第一段（body 为空则空串）；rest 是其余各段用换行连起来（没有其余则空串）。
    - `hubLettersNewestFirst(letters: readonly HubLetter[]): HubLetter[]`：返回倒序的新数组，不改原数组。
    - `hubLetterTruncatedNote(truncated: boolean): string`：true → 「正文过长，只显示了前 16000 字」；false → 空串。
  - **B6 抽屉**（新文件 `desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx`）：导出 `export type HubLettersReader = (task: string) => Promise<Envelope<HubLettersData>>;` 与 `export function HubLettersDrawer({ task, title, load }: { task: string; title: string | null; load: HubLettersReader })`。读取函数作参数，只认最后一次请求，卸载后不写状态（照 plugins-PluginDrawer.tsx 的写法）。四种状态与逐字文案：读取中 → 「正在读取…」；出错 → 「没能读到信件」+ 内核报错原文（信封 messages逐行原样）+ 一个「重试」按钮（点了重新读一次同一个 task）；空 → 「这个主任务还没有信」；列表 → `ul`/`li`，最新的在上（用 `hubLettersNewestFirst`）。
    每封一项的第一行：时刻（`hubLetterTime`）、「发信人 → 收信人」（两端都用 `hubLetterName`）、信件类型的标签（`Tag`，tone 取 `hubLetterTypeTone`，文案是 type 原文；type 为 null 时不画标签）、阶段标签（`Tag`，tone neutral，文案 `hubLetterStage(task_id)`）；unread 为 true 时加一个 `Tag` tone info、文案「未读」。
    正文：缺省只显示第一行（`hubLetterBodyParts(body).first`）；rest 非空时画一个「展开」/「收起」按钮（带 `aria-expanded`，展开后写「收起」），展开后用 `white-space: pre-wrap` 显示 rest；`body_truncated` 为 true 时末尾加一行 `hubLetterTruncatedNote` 的文字。
    信件正文是不可信内容：只当纯文本渲染，不解析链接、Markdown 或 HTML；不用 `dangerouslySetInnerHTML`、不写内联 style、不用 `role="status"`；新源码连注释都不出现浏览器网络接口名与 HTML 写入接口名。
  - **B7 视图接线**（改 `desktop/web/src/pages/readonly1/hub-StatusView.tsx`）：新增 prop `getLetters: HubLettersReader`。任务号那一格：任务号合 `^T[0-9]{3,6}$` 时渲染 `Button`（`variant="ghost"`、`size="sm"`、等宽字形），文案是任务号原文，`aria-label` 逐字「查看 T072 的信件」（把 T072 换成实际任务号）；不合或为 null 时保持纯文本（null 显示「—」）。按钮的 `onKeyDown` 里对 Enter 调 `e.stopPropagation()`（Table.tsx:84 的行 keydown 对 Enter preventDefault，别让按钮的 Enter 被行吃掉）。`rowAttrs` 的 `data-task` 仍是字符串（另存一个任务号字段，null 时写「—」）。表格的 rows 要用 `useMemo` 包住（Table.tsx:57–64 在 rows 换新数组时会把表内焦点挪到行）。点按钮打开右侧抽屉：`<Drawer open onClose title={…}>` 里渲染 `<HubLettersDrawer key={taskNo} task={taskNo} title={任务标题} load={getLetters} />`；抽屉标题是任务号与标题（标题为 null 时只有任务号）。关抽屉后把焦点还给那枚按钮（记按钮的 ref，关闭后 `.focus()`）。既有表格、阶段格、已结项展开、空态、页首未读行一个不改。
  - **B8 页面**（改 `desktop/web/src/pages/HubStatusPage.tsx`）：把 `getHubLetters` 以模块级引用传给 `<HubStatusView data={data} getLetters={getLetters} />`；视图不在运行时引 api（t009:848–863 的规则）。页面的 load、isEmpty、empty 一律不改。
  - **B9 样式**：抽屉的样式加在既有的 `desktop/web/src/pages/readonly1/hub-styles.css`（**不新增 CSS 文件**）；只用设计令牌，不写十六进制颜色与颜色函数；尺寸用 --tt-space-*；除 0 与 1px 外的 px 字面量所在行带出处注释。
  - **B10 文档**：
    - 架构文档 `docs/themis-tally-3.0-桌面端.md` 的 D11 表（:675）的「七端与信箱」行：仍是 4 列；内容列保留「未读的信」「思考档位」「只读」三个词，并把「回合记录与信件的只读命令接入时补」改成「信件已接入（T073），回合记录与账本仍待接入」；命令列保留 `config hub status --json` 与 `config hub show --json`，并补 `config hub letters --task <T> --json`（第 222 轮）；末列仍是「是」开头（写成「是（T072、T073）」）。该行以外的 D11 各行与 §2.9 一字不动。
    - UI 文档 `docs/themis-tally-3.0-桌面端-UI设计.md`：6.11（:752）保留第一句「需求与合同、反馈流、推进仍不做；七端与信箱已是一页，见 6.13，只读、不启动角色。」，第二句改成「接入之后七端与信箱只读回合记录与账本，不启动角色（架构文档 D1、D11）。」；6.13（:760 起）加一段写 B6–B8 的抽屉规格。**不加也不改 text/json 代码块**（仍是 10 个 text、20 个 json）。文档里不出现「msg-id」「载体」「前置条件」这类词（称「信件编号」）。
- 边界输入：
  - 任务号是 null 或不合 `^T[0-9]{3,6}$`：任务号格保持纯文本，不画按钮；点不开抽屉。
  - 信件的头部字段是 null（from/to/task_id/in_reply_to/type/at 缺了）：白名单放行 null；界面照 B5 的口径显示（「—」、不画类型标签）。
  - 信件的 task_id 带阶段后缀（如 T073-5-exec）：白名单放行；界面显示阶段中文名。
  - 信件的 in_reply_to 是字面的 `none`：白名单放行。
  - task_id 是空串、type 是空串这类不合形状的值：白名单不放行，遮成 `<redacted>`；界面原样显示 `<redacted>`。
  - 没有信箱、或这个主任务没有信：内核退出0、letters 是 []；抽屉显示空态「这个主任务还没有信」，不报错。
  - 内核退出非 0：回 200、信封 ok 为假；抽屉显示「没能读到信件」与内核报错原文，并给「重试」。
  - 正文里嵌着 JSON 或像凭据的片段：正文走默认脱敏，界面显示脱敏后的正文（可能与内核原文不同，这是预期的）。
  - 同一个主任务有几十封信：列表照「最新的在上」排，不分页、不加虚拟滚动。
- 错误与重试：服务侧沿用既有 jsonRoute 语义（内核退出非 0 → 200、ok 为假），不新增语义；界面照现有只读页的做法显示错误与「重试」，不加轮询、推送、EventSource；抽屉每次打开读一次。
- 并发、取消与状态变化：抽屉只认最后一次请求（后到的旧请求不覆盖新任务的结果），卸载后不写状态；换任务时用 key 重挂，展开状态随之清空。视图里 rows 用 useMemo，避免重渲染时 Table 抢焦点。关抽屉后焦点回到打开的那枚按钮。不适用写路由那种并发写。
- 兼容性：下列旧断言是错的，改为对同一输入断言新的结果（只改点名的行，其余一字不动，不删不弱化）：
  - `tests/test_gate_t042_baseline.py`：
    - :406 的注释「条数注释：三处 23 条」改成「三处 24 条」；:407 的 `if len(re.findall(r"23\s*条", text)) < 3:` 改成 `if len(re.findall(r"24\s*条", text)) < 3:`；:408 的消息逐字改成「readroutes.ts 的条数注释应有三处改成 24 条（文件头、readRoutes() 说明、登记表说明）」。
    - :539–547 的时限数组断言从看**末三位**改成看**末四位**：`len(values) < 23` 的下限**不动**（:540 的消息「末尾补 60、150、30」也**不动**，t072:639 找它）；把 `if len(values) >= 3:` 改成 `if len(values) >= 4:`，并把四条断言改成：`values[-4]` 是 60 或 `QUIZS_PROVIDERS_TIMEOUT`（消息「时限数组的倒数第四个值应是 60（providers）」）、`values[-3]` 是 150 或 `QUIZS_LIVE_TIMEOUT`（消息「时限数组的倒数第三个值应是 150（live）」）、`values[-2]` 是 30 或 `DEFAULT_TIMEOUT`（消息「时限数组的倒数第二个值应是 30（hub status）」）、`values[-1]` 是 30 或 `DEFAULT_TIMEOUT`（消息「时限数组的最后一个值应是 30（hub letters）」）。
    - :367、:515、:567 的「不应少于 23」**不动**（是下限，24 条也满足；t072:639 数它们至少两处）。:614、:632 的 README 断言**不动**（本片不改 README）。
  - `tests/test_gate_t072_baseline.py`：
    - :255–256 的 docstring 里「四处含「22 条」的注释按 B1 逐处改（全文不再有「22 条」），「第 20 条」原文保留」照旧，但「「23 条」至少三处」改成「「24 条」至少三处」。
    - :281–282：`if text.count("23 条") < 3:` 改成 `if text.count("24 条") < 3:`，消息逐字改成「「24 条」应出现至少三处（文件头、readRoutes() 说明、登记表说明），实际 {text.count('24 条')}」；:283–284 的「22 条」检查**不动**。
    - :612 的 docstring 里「t042 的 23 条与时限数组末三位 60/150/30」改成「t042 的 24 条与时限数组末四位 60/150/30/30」。
    - :636–637：`if t042.count("23 条") < 3:` 改成 `if t042.count("24 条") < 2:`（t042 改后字面「24 条」只有 :406 注释与 :408 消息两处），消息逐字改成「t042 的条数注释 23 应改 24（仍要求三处）」。:638–640 的注释与「不应少于 23」「60、150、30」两处检查**不动**（t042 的下限不动、消息保留原样）。
    - :648：`"toBe(23)"` 改成 `"toBe(24)"`、`"toBe(22)" in routes_auth` 改成 `"toBe(23)" in routes_auth`；:650：`"60, 150, 30]" not in runner` 改成 `"60, 150, 30, 30]" not in runner`；:652：`"toHaveLength(23)"` 改成 `"toHaveLength(24)"`、`"toHaveLength(22)" in argv` 改成 `"toHaveLength(23)" in argv`。
    - :584–588 的 README 断言**不动**（本片不改 README）。
  - `ts/packages/ui/test/routes-auth.test.ts`：示例表 `READ_ROUTE_EXAMPLES` 末尾加一行 `"api.hub.letters.get": "/api/v1/hub/letters/T072",`；:84 的 `expect(listed.length).toBe(23)` 改成 `toBe(24)`；:1、:3、:20、:79、:80、:128 的说明与标题里的「23 条」改成「24 条」（:79 现在写的是「22 条读路由都要会话（T17）」，一并改成 24）。
  - `ts/packages/ui/test/kernel-runner.test.ts`：`CASES` 末尾加一行 `{ name: "api.hub.letters.get", path: "/api/v1/hub/letters/T072", argv: READ_ROUTE_ARGV["api.hub.letters.get"] ?? [] }`；:101 的时限数组末尾补一个 30（末四位是 60、150、30、30）；:1、:80、:99 的说明与标题里的「23 条」改成「24 条」。
  - `ts/packages/ui/test/argv-templates.test.ts`：:77 的 `expect(READ_ROUTE_SPECS).toHaveLength(23)` 改成 `toHaveLength(24)`；:1 与 :73 的说明与标题里的「23 条」改成「24 条」。
  - `desktop/web/tests/page-hub-status.test.tsx`：补「点任务号按钮打开抽屉」「关闭后焦点回到那枚按钮」「data-task 仍是字符串」的用例（既有用例一条不删、不弱化）。
  - 看过、确认不用改：`tests/test_gate_t001_baseline.py`（A19 与 B12 都还成立）、t006、t009、t010、t011、t012、t013、t014、t017、t018、t019、t022–t024、t031、t036、t038、t041、t043–t048、t047 的字节冻结表（不含本片要改的文件）；`desktop/web/tests/page-app.test.tsx` 与 `readonly2-app.test.tsx` 只数旧页面的写入口；`desktop/web/tests/cleanup1-static.test.ts` 的 TOUCHED 清单是固定的；`desktop/web/tests/page-css.test.ts` 只覆盖四份既有 CSS。

## Steps
1. 读 Repository facts 里点名的文件（readroutes.ts、redaction.ts、kit_roles.py、kit_hub.py、api.ts、hub-StatusView.tsx、hub-logic.ts、HubStatusPage.tsx、Drawer.tsx、Table.tsx、三份包内服务用例、点名的门禁），确认符号与本合同时一致；不一致就停下报告，不要照抄本文的行号。
2. `ts/packages/ui/src/redaction.ts`：按 B2 加两个校验函数与 `HUB_LETTERS_ALLOW`（11 条路径）；注释写清每个取值的出处与 body 不登记的理由；两行变异锚点一字不动；既有导出与函数一个不改。
3. `ts/packages/ui/src/readroutes.ts`：按 B1 加 argv 模板、路由项与 SPECS 条目；**三处「23 条」按 B1 改成「24 条」**（:1、:451、:655）；「（第 23 条）」保留，后面补 B1 那一句；去注释后不出现 WRITE。
4. `ts/packages/ui/test/hub-letters-routes.test.ts`（新）：替身用例——argv 逐字是 `["config","hub","letters","--task=T072","--json"]`；不带会话 401；任务号不合 `^T[0-9]{3,6}$` 回 400 且不起内核（断言内核 argv记录为空）；合格值与 null 原样到达（十一个登记字段各一例）；每类越界各一例被遮成 `<redacted>`（msg_id、at、from、to、task_id、in_reply_to、type、unread/body_truncated 各一）；正文里一段键值形状的假凭据被局部遮掉、其余原样（假值在运行时拼出来，文件里不出现整串）；内核退出 1 时回 200 且信封 ok 为假。结构照 `ts/packages/ui/test/hub-status-routes.test.ts`。
5. `ts/packages/ui/test/hub-letters-real.test.ts`（新）：真内核用例——在带信箱夹具的仓库上，路由 data 与 `config hub letters --task <T> --json` 逐字段一致；没有信箱时 letters 为空；夹具信的 task-id 合 `^T[0-9]{3,6}$` 或带九个阶段之一的后缀；**夹具正文里不放 JSON，也不放像凭据的文字**（redactSecrets 会重写正文里的 JSON，逐字相等会不成立）。结构照 `ts/packages/ui/test/hub-status-real.test.ts`；夹具写在 Git 忽略的目录里，不写进仓库。
6. `ts/packages/ui/test/routes-auth.test.ts`、`kernel-runner.test.ts`、`argv-templates.test.ts`：按「兼容性」一节逐处改；既有用例一条不删、不弱化。
7. `desktop/web/src/mock/hub-letters.ts`（新）：按 B4 写夹具；从 `../api` 只 import type；不出现像凭据的值。
8. `desktop/web/src/api.ts`：按 B3 加两个类型与 `getHubLetters(task)`；既有导出与签名不改；文件头「14 个读函数」不改。
9. `desktop/web/src/pages/readonly1/hub-logic.ts`：按 B5 加七个纯函数；从 `../../api` 只 import type；时刻用本地时间（测试里用本地时间构造 ISO 串，不写死时区）。
10. `desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx`（新）与 `hub-styles.css`（改）：按 B6、B9 写抽屉与样式；视图从 `./hub-logic` 引纯函数；不加新的 CSS 文件（cleanup1-css 与 t013 D09 要求每份 CSS 能从 main.tsx 到达）。
11. `desktop/web/src/pages/readonly1/hub-StatusView.tsx` 与 `desktop/web/src/pages/HubStatusPage.tsx`：按 B7、B8 接线；按钮的 Enter 停止冒泡、rows 用 useMemo、关抽屉后焦点回到按钮、data-task 仍是字符串。
12. 前端测试（新建 `desktop/web/tests/api-hub-letters.test.ts`、`hub-letters-logic.test.ts`、`hub-letters-drawer.test.tsx`；改 `desktop/web/tests/hub-logic.test.ts` 与 `page-hub-status.test.tsx`）：数据层两条分支各有用例；七个纯函数各有用例；抽屉四态、未读标签、展开与收起、`<b>x</b>` 原样显示成文字。
13. 两份文档：按 B10 逐处改；t001 A19、B12 与 t072 S09 仍成立；不动任何代码块。
14. 改 `tests/test_gate_t042_baseline.py` 与 `tests/test_gate_t072_baseline.py`：按「兼容性」一节逐处改，只改点名的行，其余一字不动。
15. 跑 Validation commands 里与改动相关的检查，记录命令与结果；写执行报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 与 S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步，V01–V03 结构性必红。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-letters-routes.test.ts packages/ui/test/hub-letters-real.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t073_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py -q` · cwd：仓库根 · 超时：4260s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务新路由成立——`GET /api/v1/hub/letters/<T>` 的 argv 逐字是 `["config","hub","letters","--task=<T>","--json"]`、不带会话 401、任务号不合法回 400 且不起内核、内核退出 1 时回 200 且 ok 为假；证据：V01、G01；目的：界面拿的是内核的只读事实，不是自己编的数。
- D02：白名单逐字段成立——11 条路径、次序逐字、合格值与 null 原样、越界的枚举与不合形状的值变 `<redacted>`、body 不登记（走默认脱敏）、两行变异锚点一字未动；证据：V01、G01；目的：不把凭据形状的文本漏到界面上，也不把54 封正文整封遮掉。
- D03：真内核一致——路由 data 与 `config hub letters --task <T> --json` 逐字段一致；没有信箱时为空；证据：V01；目的：白名单没有把合法字段挡掉。
- D04：前端数据层成立——`api.ts` 导出两个类型与 `getHubLetters(task)`，live 分支打 `/api/v1/hub/letters/<T>`、桩分支给样例与空样例；既有导出与签名未改；证据：V02、V03；目的：页面拿得到真数据，夹具模式也能看到样子。
- D05：逻辑函数成立——显示名、阶段名、类型色调、时刻、第一行与其余的拆分、最新在上的排序、截断提示都有用例；证据：V02；目的：显示对了，读屏与展开也说得清。
- D06：抽屉成立——读取中、出错与重试、空、列表四态都有用例；未读标签、展开与收起、`<b>x</b>` 原样显示成文字都有用例；只认最后一次请求、卸载后不写状态；证据：V02；目的：站主点开就能看完这个主任务的信。
- D07：接线成立——从任务号按钮打开抽屉、Enter 不被行吃掉、rows 换新数组不抢焦点、关闭后焦点回到那枚按钮、data-task 仍是字符串；证据：V02、V03；目的：键盘与读屏都能用。
- D08：文档同步——架构文档 D11 行与 UI 文档 6.11/6.13 写了新路由与信件抽屉；UI 文档的 text/json 代码块一个没加没改；证据：G01、R01、review；目的：文档与实现不打架。
- D09：旧断言按写死的改法改过——t042、t072 与三份包内服务用例逐处照「兼容性」一节改；其余旧门禁与既有包内测试一条不删、不跳过、不弱化；证据：G01、R01、V01；目的：门禁与新行为对齐，不削弱门禁。
- D10：所有修改都在允许集合内（scope 报告无越界），没有新增或升级依赖（package.json、package-lock.json、bun.lock 一字未改），README 一份未改，测试里不出现像凭据的值；证据：scope、review。
- D11：执行报告逐项说明 D01–D10，列出自检命令与结果、遗留问题；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 READ_ROUTE_ARGV / READ_ROUTE_SPECS 的条数、redaction.ts 的既有导出集合、内核输出的十个键、Table.tsx 的焦点行为）。
- 必须修改允许范围之外的文件才能继续（例如要改 `ts/packages/base/src/secrets.ts`、`ts/packages/ui/src/server.ts`、`ts/packages/ui/src/writeroutes.ts`、`desktop/web/src/components/**`、内核文件、README 或新的依赖）。
- 有不在「兼容性」一节点名的门禁文件因为本片的新路由、新导出或新的字面数而失败：停下报告，不要改那份门禁。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 5
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与核实事实 20 分钟；服务路由与白名单 20 分钟；两份服务用例 25 分钟；前端数据层与纯函数 25 分钟；抽屉、样式与接线 25 分钟；前端用例 20 分钟；两份文档与两份旧门禁 25 分钟；跑检查与写报告 20 分钟；总计约 3 小时（单轮 90 分钟）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D11，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
