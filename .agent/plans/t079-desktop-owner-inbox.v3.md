# TASK: t079-desktop-owner-inbox

## Identity
- plan_version: 3
- repository: ThemisTally
- base_sha: d6f2da74d62103ab3e4647887f0b0ec1d2cfa68e
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
服务加第 26 条只读路由 `api.hub.inbox.get`（`GET /api/v1/hub/inbox[?unread=1]`，内核 `config hub letters --to=站主 --last=200 [--unread] --json`，逐字段白名单 `HUB_INBOX_ALLOW`）；桌面端加一个「站主收件箱」抽屉（全部/未读切换、概况行、最新的在上、正文可展开、正文只当纯文本），并在「七端与信箱」页首未读行旁放一枚按钮打开它；读路由条数 25→26 的连带改动在四份旧门禁与三份包内用例里成套改掉。

## Non-goals
- 不做写操作：回信、标为已读、移信、停止、改上限一律不做。
- 不做推送：没有轮询、SSE、EventSource；数字随页面重读，抽屉每次打开重读一次。
- 一字不动：内核 `scripts/**`、`ts/packages/config/**`、`ts/packages/hub/**`、`ts/packages/base/**`（含 `secrets.ts` 的白名单引擎）、`api.hub.letters.get` 与 `HUB_LETTERS_ALLOW`、T073 信件抽屉的既有行为与文案、`desktop/web/src/components/**`、`desktop/web/src/shell/**`、`src/live/**`、App 与 PageFrame、任何 README 与文档。
- 不加依赖（`package.json`、`package-lock.json`、`bun.lock` 一字不改）；不新增 `*Page.tsx`；不在 `desktop/web/src/pages/tasks/` 下加文件；`desktop/web/src/mock/` 仍恰 14 份 JSON（只加 `.ts` 夹具）。

## Repository facts
（行号是**新基线 c981e3b264f7e339b5d794fd522c5324bb8d9668** 上读出来的。规划报告 T079-1-plan 的行号取自 f8d4ec07，本节逐条在新基线上核对过；合同正文里的行号一律指新基线。`Identity.base_sha` 写的也是这个 commit（门禁基准测试合入后内核会再改一次起点）——执行端不要拿 base_sha 与 HEAD 比对，也不要改合同。合同端只读核实，没有跑任何测试；基线检查由内核在执行之前跑过并记录，执行端不必再跑一遍整套测试。）
- 内核 CLI：`scripts/kit_config.py:1680–1686`——`config hub letters` 的 argparse 登记了 `--task`（:1682）、`--to`（:1683）、`--unread`（store_true，:1684）、`--last`（:1685）、`--json`（:1686）。所以 `--to=站主 --last=200 [--unread] --json` 能过内核真正的解析器（argparse 认 `--opt=值`）。
- 服务路由：`ts/packages/ui/src/readroutes.ts`（713 行）——`READ_ROUTE_ARGV`（:95–125，**30 个键**：25 条路由 + 5 个变体模板 `api.attempts.list.task`、`api.attempts.file.cursor`、`api.secrets.list.profiles`、`api.secrets.list.check`、`api.plugins.verify.id`）；`FOLLOW_ARGV`（:133–136，两个键，带不含 `=` 的开关 `--complete-lines`，**不并进 READ_ROUTE_ARGV**）；`readRoutes()`（:457–678，**25 条**，末条 `api.plugins.verify` 在 :668–677，可选查询参数的先例是 :671–672 的 `new URL(input.request.url).searchParams.get("id")`）；`READ_ROUTE_SPECS`（:687–713，**25 条**，末条 :712）。三处条数注释：**:1**「// 25 条只读数据路由」、**:456**「建 25 条读路由」、**:682**「25 条读路由的登记表」；表末说明在 **:685**（末句是第 25 条 plugins verify）。`DEFAULT_TIMEOUT` = 30（:44）。`badParam`（:145–147，400，不起子进程）。既有路由的 argv 都**以字面量写在 `handle` 里**（例如 `api.hub.letters.get` 的 `[..., "--task=${task}", "--json"]`），没有从表里引的写法。
- 白名单：`ts/packages/ui/src/redaction.ts`（422 行）——`HUB_LETTERS_ALLOW`（:382–394，**11 条**：schema_version、task + 九条 `letters.*`）、`allowNonNegativeInt`（:104–109，null 放行、bigint 与整数 number 都认）、`allowIsoSecondUtc`、`allowHubTaskId`。两行变异锚点（t073 S02 的 `ANCHORS`）：`[["running_turns", "*"], allowPreviewText],` 与 `[["hub_changes", "*", "after", "model"], allowPreviewName],`——全文件各只出现一次，新白名单**不得重复这两行**。
- 整数与白名单语义：`ts/packages/base/src/pyjson.ts:5`（Python int ↔ **bigint**）；`ts/packages/base/src/secrets.ts` 的 `allowEnum`（用 `kind()` 即 typeof 比较，bigint 与 number 不同类）与 `redactJsonAllowing`（登记路径校验不过整值变 `<redacted>`；**未登记的键照样保留**：字符串走 redactSecrets、数字与布尔原样）。
- 包内用例：`ts/packages/ui/test/argv-templates.test.ts`（:16 `VALUELESS_FLAGS = new Set(["--version", "--json"])`；:75–78 的 `expect(READ_ROUTE_SPECS).toHaveLength(25)`；:80–90 断言每个 `--` 选项含 `=`（开关除外）；:95 起另有 `JOB_ARGV` 的独立 describe，是「另立一张 argv 表」的先例）、`ts/packages/ui/test/routes-auth.test.ts`（:22–47 `READ_ROUTE_EXAMPLES` 25 条、:86 `expect(listed.length).toBe(25)`）、`ts/packages/ui/test/kernel-runner.test.ts`（:52–79 `CASES` 25 行、:103 时限数组 25 个值，末五位 60、150、30、30、30、:104「表里正好覆盖 25 条读路由」）。
- 真内核证据：`ts/packages/contracts/test/schemas.test.ts:83` 的样例 argv（`["config", "hub", "letters", "--task", "T072", "--to", "站主", "--unread", "--last", "5", "--json"]`）确实经 **真 Python 子进程**解析（该文件 :103 的 `spawnSync` + :99 `pd.forwarded_command(argv) or pd.build_parser().parse_args(argv)`），含中文的 argv 能到内核。
- 旧门禁（逐行改法见「兼容性」一节）：`tests/test_gate_t042_baseline.py`（:406–408 条数正则与消息、:539–551 时限数组末五位、下限「不应少于 23」与消息「60、150、30」不动）、`tests/test_gate_t072_baseline.py`（:255–256 与 :612 的 docstring、:281–284、:636–637、:648、:650、:652）、`tests/test_gate_t073_baseline.py`（:455–488 的 S06 抽屉记号、:491–525 的 S07 视图记号、:630–665 的 S11 旧断言）、`tests/test_gate_t076_baseline.py`（:86–90 的旧记号常量、:157–180 的 README 与 T042/T073 记号常量、:163–169 的 `T042_TAIL`、:172–173 的 `T042_COUNT_NEW/OLD`、:175–176 的 `T073_COUNT_NEW/OLD`、:395–455 的 S01、:869–955 的 S10）。`tests/test_gate_t047_baseline.py` 的字节冻结表**不含** `readroutes.ts`（t072 S11 的说明「t047 只删 readroutes.ts 那一条字节冻结」成立），redaction.ts / api.ts / hub-*也不在冻结表里；t047 的 `BASELINE_MOCK_JSON_COUNT = 14` 与 src/pages 顶层页数不受本片影响。
- 前端：`desktop/web/src/api.ts`（文件头 :1 写「14 个读函数」，**不改**；`HubLetter` :281–292，`msg_id` 必填；`HubLettersData` :296；`clone` :351、`okEnvelope` :355、`read()` 的用法见 `getHubStatus` :749–754 与 `getHubLetters` :759–764；带查询参数的 live 分支先例 `verifyPlugins` :1172–1176 的 `client.get<T>(path, query | undefined, 30)`）、`desktop/web/src/pages/readonly1/hub-StatusView.tsx`（props :112 `{ data, getLetters }`；:126–133 关抽屉后用 `rootRef.current?.querySelector(...)?.focus()` 还焦点，注释写明组件库 Button 不收 ref；:140–142 `<p className="hub__unread" data-hub-unread>`；:158–162 `<Drawer open onClose …>`）、`desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx`（`export type HubLettersReader`、props 逐字 `{ task, title, load }`；四条纯函数七个 import；:85–110 是 `<li>` 信件行；展开状态是父组件里的 Set）、`desktop/web/src/pages/HubStatusPage.tsx`（`getLetters={getHubLetters}` 走模块级引用）、`desktop/web/src/mock/`（31 个文件、恰 14 份 JSON）、`desktop/web/tsconfig.json`（`include` 只有 `["src", "vite.config.ts"]`，**tests/ 不在类型检查范围内**）。
- **行内类名（基线事实，本片的 DOM 基线）**：`desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx` 那一段 `<li>`（:85–110）用的类名逐字是：`hub-letter`（:85）、`hub-letter__head`（:86）、`hub-letter__at tt-num`（:87）、`hub-letter__who`（:88）、`hub-letter__first`（:95）、`hub-letter__rest`（:98），行内截断提示那一段是 **`hub-letters__hint`（:109，带 s）**；`desktop/web/src/pages/readonly1/hub-styles.css` 里的同名规则在 :63、:70、:112、:120、:125、:131、:138。**仓库里没有 `hub-letter__hint` 这条类名**（既不在 tsx 里，也不在 css 里）；不要新造、不要改名。
- 新门禁 `tests/test_gate_t079_baseline.py`（门禁端写，S01–S11）与本片写法有关的几条判据（逐条核过两轮审核报告；证据：`.agent/mailbox/tasks/T079-4-audit-pre/report.md`、`.agent/mailbox/tasks/T079-3-gate-pre/report.md`）：
  - S01 用 `_block(text, "export const HUB_INBOX_ARGV", "\n}")` 切块，要求块里 `"api.hub.inbox.get` **恰好 2 次**，声明行逐字是 `export const HUB_INBOX_ARGV: Readonly<Record<string, readonly string[]>> = {`；**S01 还在新路由项这一段里查 `"--to=站主"`、`"--last=200"`、`"--unread"`、`"--json"` 四个记号**（所以路由项里逐字写 argv 字面量，见 B1）。
  - S03 把 `HubInboxData` 的字段摊平（空白归一）后与期望串逐字相等，期望串末项是 `letters: HubLetter[];`（**带分号**）；门禁端另有一版会把两边末尾分号 `rstrip` 后再比。字段名、次序、类型仍逐字钉死。
  - S04 从夹具文件里数 `msg_id:` 与 `unread: true` 的个数（门禁的实现是在 `HUB_INBOX_DATA` 块内数），再用 `(?m)^\s*total\s*:\s*([0-9]+)` 与 `(?m)^\s*unread\s*:\s*([0-9]+)` 取**第一个**数字比对；正文里要能找到 `https?://`；多行正文要写成转义 `\n` 或跨行反引号模板串；`HUB_INBOX_UNREAD` 那一块里要有 `unread_only: true`；夹具连注释一起扫 `fetch`、`EventSource`、`WebSocket`、`XMLHttpRequest`、`innerHTML`、`eval(`。
  - S06 查 `hub-LettersDrawer.tsx` 里的行类名，末条是 **`hub-letters__hint`**（门禁端已把原先写错的 `hub-letter__hint` 改掉；两边与基线一致）。
  - S10 只认 `className="hub-…"` 的静态双引号写法，且该类名在 `hub-styles.css` 里要有规则。
  - S11 的 `T076_OLD` 已由门禁端热修补（只剩四条整份文件禁的记号，另加 `T076_MARKS_OLD` 正向断言）；本合同的 t076 改法以 T073→T076 的先例为准（marks_new = 新系五条、marks_<旧> in = 旧系两条、marks_old = 再旧系七条）。
- 工具链：仓库根 `python -m pytest`；`ts` 是 Bun 工作区（vitest 按 `node node_modules/vitest/vitest.mjs run …`，cwd `ts`）；`desktop/web` 是 npm 工程（`npm test` = vitest run，`npm run build` = tsc --noEmit && vite build）。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/kernel-runner.test.ts
  - ts/packages/ui/test/argv-templates.test.ts
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t076_baseline.py
  - desktop/web/src/api.ts
  - desktop/web/src/mock/hub-inbox.ts
  - desktop/web/src/pages/HubStatusPage.tsx
  - desktop/web/src/pages/readonly1/hub-logic.ts
  - desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx
  - desktop/web/src/pages/readonly1/hub-StatusView.tsx
  - desktop/web/src/pages/readonly1/hub-styles.css
  - desktop/web/tests/hub-logic.test.ts
  - desktop/web/tests/page-hub-status.test.tsx
- allowed_new_files:
  - ts/packages/ui/test/hub-inbox-routes.test.ts
  - ts/packages/ui/test/hub-inbox-real.test.ts
  - desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx
  - desktop/web/tests/api-hub-inbox.test.ts
  - desktop/web/tests/hub-inbox-logic.test.ts
  - desktop/web/tests/hub-inbox-drawer.test.tsx
- allowed_deleted_files: 无
- forbidden_paths: `tests/test_gate_t079_*.py`、`scripts/**`、`ts/packages/base/**`、`ts/packages/config/**`、`ts/packages/contracts/**`、`ts/packages/dispatcher/**`、`ts/packages/hub/**`、`ts/packages/ui/src/server.ts`、`ts/packages/ui/src/writeroutes.ts`、`desktop/web/src/components/**`、`desktop/web/src/shell/**`、`desktop/web/src/live/**`、`desktop/web/src/pages/tasks/**`、`docs/**`、`README.md`、`ts/packages/ui/README.md`、`desktop/web/README.md`
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
（下面的字符串逐字写死，实现时照抄。）
- 正常输入：
  - **B1 服务路由（第 26 条）**：`ts/packages/ui/src/readroutes.ts` 在路由表末（`api.plugins.verify` 之后）加一条 GET 路由，名字 `api.hub.inbox.get`，pattern 逐字 `exact("/api/v1/hub/inbox")`，不标 public（不带会话 401）。查询参数**只认两种**：一个参数都没有（`?` 后为空也算没有），或者恰好一个 `unread=1`。其余一律 `badParam("收件箱参数不合格（只接受 unread=1）")`（400），**在起内核之前返回、内核调用记录为空**：`unread=0`、`unread=true`、`unread=2`、`unread=`、重复的 `unread`（两个 unread 参数）、别的键（`task=…`、`last=…`）、`unread=1` 与别的键同时出现，都算不合格。
    argv 逐字：无参 `["config", "hub", "letters", "--to=站主", "--last=200", "--json"]`；`unread=1` 时在 `--json` 之前插 `--unread`，即 `["config", "hub", "letters", "--to=站主", "--last=200", "--unread", "--json"]`。处理器最终走 `jsonRoute(state, argv, at("api.hub.inbox.get", DEFAULT_TIMEOUT), input, HUB_INBOX_ALLOW)`。
    **路由项里逐字写这两条 argv（不引表）**：新路由那一项的 `handle` 里必须出现上面两条 argv **字面量**（照仓库既有路由的写法：argv 直接写在 `handle` 内），**不要改成引用 `HUB_INBOX_ARGV` 或别的表**——门禁 S01 在新路由项这一段里查 `"--to=站主"`、`"--last=200"`、`"--unread"`、`"--json"` 四个记号，引用表就查不到。查询参数的读法照 `api.plugins.verify` 的先例（`new URL(input.request.url).searchParams`）：没有参数走无参那条 argv，恰好 `unread=1` 走带 `--unread` 那条，其余先 `badParam` 再返回（不起内核）。
    `READ_ROUTE_ARGV` 末尾加一条 `"api.hub.inbox.get": ["config", "hub", "letters", "--to=站主", "--last=200", "--json"]`（无参模板；`routes-auth.test.ts` 要求每条 SPEC 在这张表里有模板）。
    **带 `--unread` 的那条不并进 `READ_ROUTE_ARGV`**：`--unread` 不含 `=`，而 `argv-templates.test.ts:16` 的 `VALUELESS_FLAGS` 只有 `--version` 与 `--json`，并进去就破 :80–90 的既有断言。照 `FOLLOW_ARGV`（:133–136）的先例另立一张表。
    **另立表的写法逐字钉死（门禁 S01 按切块后的记号数判定，写法不对就红）**：
    - 位置：紧跟在 `FOLLOW_ARGV` 的闭合 `};` 之后（中间可以隔一行注释，不要再放别的导出）；
    - 声明行逐字：`export const HUB_INBOX_ARGV: Readonly<Record<string, readonly string[]>> = {`
    - 两条键各占一行，逐字：
      `  "api.hub.inbox.get": ["config", "hub", "letters", "--to=站主", "--last=200", "--json"],`
      `  "api.hub.inbox.get.unread": ["config", "hub", "letters", "--to=站主", "--last=200", "--unread", "--json"],`
    - **闭合的 `};` 单独一行**（不与最后一条模板同行）；
    - 这个对象体内（连同它上面的注释）**不得出现第三处 `"api.hub.inbox.get`**——门禁切块后要求这个字符串恰好出现 2 次（两条键各一次）。把整个对象写成一行会让闭合括号不在行首，切块会延到文件里下一个 `};`，块内可能出现第三处记号而红。
    `READ_ROUTE_SPECS` 末尾加 `{ name: "api.hub.inbox.get", path: "/api/v1/hub/inbox", timeoutSeconds: DEFAULT_TIMEOUT }`。
    **条数注释**：readroutes.ts 里三处「25 条」改成「26 条」——:1「// 26 条只读数据路由（…」、:456「建 26 条读路由（…」、:682「26 条读路由的登记表：…」。:685 的表末说明里，第 23、24、25 条那几句**原文保留**，「api.hub.roles.get 是第 20 条」**原文保留**；在其末尾补一句本片的，逐字写：「本片加的 hub inbox 读路由（第 26 条）：GET /api/v1/hub/inbox[?unread=1] → config hub letters --to=站主 --last=200 [--unread] --json，时限 30 秒（DEFAULT_TIMEOUT）。」去注释后不出现 WRITE。`redaction.ts` 的 `HUB_INBOX_ALLOW` 要加进 readroutes.ts 的 import。
  - **B2 白名单 `HUB_INBOX_ALLOW`**（`ts/packages/ui/src/redaction.ts` 新导出，**恰好 16 条路径**，次序如下）：
    1. `["schema_version"]` → `allowEnum("hub-inbox.v1")`
    2. `["to"]` → `allowEnum("站主")`
    3. `["task"]` → `allowEnum(null)`（本路由只给 `--to`，内核给 null）
    4. `["unread_only"]` → `allowEnum(true, false)`
    5. `["last"]` → **`allowEnum(200n)`**（内核的 200 经 pyjson 解析成 bigint；写 `allowEnum(200)` 会把 last 遮成 `<redacted>`）
    6. `["total"]` → `allowNonNegativeInt`
    7. `["unread"]` → `allowNonNegativeInt`
    8.–16. 九条信件路径：`...HUB_LETTERS_ALLOW.filter(([path]) => path[0] === "letters")`——**复用，不抄一份**（`HUB_LETTERS_ALLOW` 本身的 11 条与两行变异锚点一字不动）。
    注释里写清每个取值的出处（内核 `config hub letters --to=…` 的输出）与「last 是 bigint」的理由。合格值原样到达；登记键的越界值变 `<redacted>`；**未登记的键不丢**（字符串走 redactSecrets，只遮像凭据的片段；数字与布尔原样）——「白名单拦下多出的键」按这个语义落成两条用例，不改 `secrets.ts`。
  - **B3 前端数据层**：`desktop/web/src/api.ts` 加一个导出类型与一个读函数（既有导出与签名一个不改；文件头「14 个读函数」**不改**）：
    - `export interface HubInboxData` 按**多行**写（照 `api.ts` 里既有接口的写法），**每个字段单独一行、每项末尾一个分号（含最后一项）**，字段的次序与类型逐字如下：`schema_version: string`、`to: string`、`task: string | null`、`unread_only: boolean`、`last: number`、`total: number`、`unread: number`、`letters: HubLetter[]`（`HubLetter` 复用既有的）。门禁把这段摊平（空白归一）后逐字比较，**摊平后必须等于**：`schema_version: string; to: string; task: string | null; unread_only: boolean; last: number; total: number; unread: number; letters: HubLetter[];`——**末项 `letters: HubLetter[];` 的分号要写上**（门禁端另有一版会把两边末尾分号 rstrip 后再比，带分号照样相等；写成不带分号就可能差一个字符）。字段名、次序、类型一个不改。
    - `export function getHubInbox(unreadOnly: boolean): Promise<Envelope<HubInboxData>>`：live 分支逐字 `client.get<HubInboxData>('/api/v1/hub/inbox', unreadOnly ? { unread: '1' } : undefined, 30)`；桩分支走 `read()`：`read(command, (mode) => okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_INBOX) : clone(unreadOnly ? HUB_INBOX_UNREAD : HUB_INBOX_DATA)))`，其中 `command` 是 `['config', 'hub', 'letters', '--to=站主', '--last=200', ...(unreadOnly ? ['--unread'] : []), '--json']`（桩的 command 与参数一致；夹具数据按 unreadOnly 取未读那一份，未读那份的 `unread_only` 是 true）。
  - **B4 夹具**：`desktop/web/src/mock/hub-inbox.ts`（新，只 `.ts`，不动 mock 下的 14 份 JSON）导出 `HUB_INBOX_DATA`、`HUB_INBOX_UNREAD`、`EMPTY_HUB_INBOX`；从 `../api` 只 `import type`（`import type { HubInboxData } from "../api";`）。**写法逐字钉死（门禁 S04 按文件里的记号数判定，不看语义）**：
    - 三个导出按这个次序写在文件里：`HUB_INBOX_DATA`、`HUB_INBOX_UNREAD`、`EMPTY_HUB_INBOX`。
    - **整份文件里只出现一处信件数组**：4 封信（2 封未读、2 封已读）全部写在 `HUB_INBOX_DATA.letters` 里；`HUB_INBOX_UNREAD.letters` 是**空数组**（`letters: [],`），`HUB_INBOX_UNREAD` 的 `total: 0,`、`unread: 0,`、`unread_only: true,`。理由：门禁 S04 要数 `msg_id:` 与 `unread: true` 的个数（整份文件数与 `HUB_INBOX_DATA` 块内数两种数法都要对得上），再拿 `(?m)^\s*total\s*:\s*([0-9]+)`、`(?m)^\s*unread\s*:\s*([0-9]+)` 找到的第一个数字比对——所以 `HUB_INBOX_DATA` 的 `total` 必须等于 `msg_id:` 的个数（4）、`unread` 必须等于 `unread: true` 的个数（2），而第二份导出里**不能再出现 `msg_id:` 或 `unread: true`**，否则两个数都对不上。这样「整份文件计数」「按导出块计数」「只数 DATA 块」三种数法都对得上。
    - 每个字段单独一行、缩进两格、键名在行首（门禁用 `(?m)^\s*total\s*:` 这类正则找）：`  total: 4,` / `  unread: 2,` / `  unread_only: false,`（DATA）；`  total: 0,` / `  unread: 0,` / `  unread_only: true,`（UNREAD）；`EMPTY_HUB_INBOX` 是 `  letters: [],` / `  total: 0,` / `  unread: 0,` / `  unread_only: false,`。
    - 每封信的字段：`msg_id`（各不相同）、`at`、`from`、`to`、`task_id`、`in_reply_to`、`type`（这六个可以 null，但键都要在）、`unread`（布尔）、`body`、`body_truncated`。
    - **多行正文**：至少一封的正文写成普通双引号字符串里的转义换行（文件里能看到 `\n` 两个字符），例如 `body: "第一行\n第二行。"`；也可以用跨行反引号模板串，但只用一种写法、不要混。
    - **链接文字必须带协议**：有一封的正文里写一段带 `https://` 的文字（例如 `... 详见 https://example.com/t078/plan`）——不带协议的门禁认不出来。
    - **尖括号正文**：有一封的正文里出现字面的 `<b>x</b>`。
    - **截断标记**：有一封 `body_truncated: true,`，其余 `body_truncated: false,`。
    - **事由跨主任务**：4 封信的 `task_id` 至少有两个不同开头（例如 `T078-2-contract` 与 `T079-1-plan`）。
    - 文件里**不出现**这些词（连注释也不要）：`fetch`、`EventSource`、`WebSocket`、`XMLHttpRequest`、`innerHTML`、`eval(`；正文里不出现 JSON 形状（`{`、`}`、成对的引号）；也不出现像凭据的值。
    - `EMPTY_HUB_INBOX` 的 `letters` 是空数组、`total` 与 `unread` 都是 0。
  - **B5 纯函数**（加在 `desktop/web/src/pages/readonly1/hub-logic.ts`，从 `../../api` 只 `import type`，不碰 DOM、不引计时器；既有导出一个不改）：
    - `hubInboxSummary(total: number, unread: number): string`：`共 ${total} 封，未读 ${unread} 封`；`total > 200` 时接「，显示最近 200 封」。
    - `hubInboxButtonLabel(unread: number): string`：0 时「站主收件箱」；大于 0 时「站主收件箱，N 封未读」。
    - `hubInboxTaskLabel(taskId: string | null): string`：从 `task_id` 里取开头的主任务号（`^T[0-9]{3,6}`，例如 `T078-5-exec` 取 `T078`）；取不到（null、空串、形状不认）写「—」。
    - `hubInboxEmptyText(unreadOnly: boolean): string`：false 时「没有发给站主的信」；true 时「没有未读的信」。
    列表倒序复用既有的 `hubLettersNewestFirst`。
  - **B6 信件行共用**：把 `hub-LettersDrawer.tsx` 里那一段 `<li>` 抽成**同一个文件里新导出**的组件：`export function HubLetterRow({ letter, expanded, onToggle, taskLabel }: { letter: HubLetter; expanded: boolean; onToggle: () => void; taskLabel?: string | null })`。展开状态（Set）仍由父组件持有；`taskLabel` 不传或为 null 时**不渲染**主任务号那一项——T073 抽屉不传这个属性，**DOM 与现在逐字相同**（类名 `hub-letter`、`hub-letter__head`、`hub-letter__at tt-num`、`hub-letter__who`、`hub-letter__first`、`hub-letter__rest`、`hub-letters__hint` 与文本都不变）。其中 **`hub-letters__hint` 是行内截断提示那一段的类名**（基线 `hub-LettersDrawer.tsx:109`，`hub-styles.css:70` 有同名规则）；**仓库里没有 `hub-letter__hint` 这条类名**——不要新造、不要改名。`HubLettersDrawer` 的 props 逐字不改（仍是 `{ task, title, load }`）。**依据**：t073 S06 只查 `hub-LettersDrawer.tsx` 这一个文件里的记号（`HubLettersReader` 类型、`HubLettersDrawer` 的 props 逐字、四态文案、`aria-expanded`、`<ul`、`<li`、七个纯函数从 `./hub-logic` 引、`Tag` 从 `../../components` 引、无 `style={{` / `dangerouslySetInnerHTML` / `role="status"`），抽成同文件的组件后这些记号都还在该文件里；t073 S09 的 `white-space: pre-wrap` 规则仍接在 `hub-letter__rest` 上。**回退条件**：若 T073 的既有用例（`desktop/web/tests/hub-letters-drawer.test.tsx`、`page-hub-status.test.tsx`）因这次抽取而红，改走第二条路——`hub-InboxDrawer.tsx` 自己写 `<li>` 行（纯函数仍从 `./hub-logic` 引，不抄逻辑），并在执行报告里写明回退与原因。
  - **B7 收件箱抽屉**（新文件 `desktop/web/src/pages/readonly1/hub-InboxDrawer.tsx`）：导出 `export type HubInboxReader = (unreadOnly: boolean) => Promise<Envelope<HubInboxData>>;` 与 `export function HubInboxDrawer({ load }: { load: HubInboxReader })`。顶部用组件库的 `SegmentedControl` 做两段切换（「全部」「未读」），**`aria-label` 必填**，逐字「收件箱范围」；默认「全部」；切到「未读」时用 `unread=true` 重读一次。读取函数作参数，只认最后一次请求，卸载后不写状态（照 `hub-LettersDrawer.tsx` 的写法）。四种状态与逐字文案：读取中「正在读取…」；出错「没能读到收件箱」+ 信封 messages 逐行原样 + 一个「重试」按钮（点了重读同一个范围）；空态用 `hubInboxEmptyText`（两种文案）；有信时先给概况行 `hubInboxSummary`，再给 `ul`/`li` 列表（最新的在上，用 `hubLettersNewestFirst`），每封用 B6 的共用信件行并传 `taskLabel={hubInboxTaskLabel(letter.task_id)}`。信件正文是不可信内容：只当纯文本渲染，不解析链接、Markdown 或 HTML；不用 `dangerouslySetInnerHTML`、不写内联 style、不用 `role="status"`；新源码连注释都不出现浏览器网络接口名与 HTML 写入接口名。**抽屉自己的类名写成静态双引号字面量**（`className="hub-inbox__…"`，不用模板串、不用单引号），并与 B10 的样式一一对应。
  - **B8 视图接线**（改 `desktop/web/src/pages/readonly1/hub-StatusView.tsx`）：新增 prop `getInbox: HubInboxReader`（**必填**）。页首按钮是 `<p className="hub__unread" data-hub-unread>` 的**兄弟元素**（同一父容器内、紧跟在这段之后），**不放进那一段**——`desktop/web/tests/page-hub-status.test.tsx` 对这一段的 textContent 逐字断言，按钮放进去就改了那段文本。按钮用组件库 `Button`（`variant="secondary"`、`size="sm"`），可见文案逐字「站主收件箱」，无障碍名称用 `hubInboxButtonLabel(unread)`（0 时「站主收件箱」，大于 0 时「站主收件箱，N 封未读」）；未读数取 `data.unread['站主']`，是大于 0 的 number 才算未读数，否则按 0 算。按钮上带一个 data 属性（逐字 `data-hub-inbox-button`）便于关抽屉后找回焦点。两个抽屉**互斥**：打开收件箱抽屉时关掉任务号抽屉，反之亦然，同一时刻只开一个。关抽屉后用 `rootRef.current?.querySelector<HTMLButtonElement>('[data-hub-inbox-button]')?.focus()` 把焦点还给按钮（组件库 Button 不收 ref，照 :126–133 的既有做法）。既有的未读行、表格、阶段格、已结项展开、空态、任务号按钮一个不改。
  - **B9 页面接线**（改 `desktop/web/src/pages/HubStatusPage.tsx`）：把 `getHubInbox` 以**模块级引用**传给视图（`getInbox={getHubInbox}`，从 `../api` 引）；视图不在运行时引 api（t009 的规则）。页面的 load、isEmpty、empty 一律不改。
  - **B10 样式**：新样式只加在既有的 `desktop/web/src/pages/readonly1/hub-styles.css`（**不新增 CSS 文件**）；只用设计令牌，不写十六进制颜色与颜色函数；尺寸用 `--tt-space-*`；除 0 与 1px 外的 px 字面量所在行带出处注释。抽屉的类名在源码里是静态双引号字面量（`className="hub-inbox__…"`），在 CSS 里要有同名规则（例如 `.hub-inbox__list`、`.hub-inbox__row`）。
  - **B11 服务替身用例**（新 `ts/packages/ui/test/hub-inbox-routes.test.ts`，照 `ts/packages/ui/test/hub-letters-routes.test.ts` 的写法）：不带会话 401；两条 argv 逐项精确（无参与 `unread=1`）；五类坏参数各一例（`unread=0`、`unread=true`、重复的 `unread`、别的键、`unread=`）回 400 且**内核调用记录为空**；白名单：七个顶层键的合格值各一例原样到达（`last` 的 200 原样到达）、每个登记键的越界值各一例被遮成 `<redacted>`、信件键抽两例证明与 `HUB_LETTERS_ALLOW` 共用、未登记键里凭据形状的字符串被局部遮而其余原样；内核退出 1 时回 200 且信封 ok 为假。假凭据在运行时拼出来，文件里不出现整串。
  - **B12 真内核用例**（新 `ts/packages/ui/test/hub-inbox-real.test.ts`，照 `hub-letters-real.test.ts` 的写法）：临时仓库的信箱里给站主放 new/ 两封、cur/ 两封，另有一封给别的收件人；断言直接跑 CLI 与经路由（全部与 `unread=1` 两种）的结果逐字段一致；别人的信不出现；`total` 与 `unread` 对得上；没有信箱时 letters 为空、total 为 0。夹具正文里不放 JSON，也不放像凭据的文字。
  - **B13 前端用例**：新 `desktop/web/tests/api-hub-inbox.test.ts`（live 分支打 `/api/v1/hub/inbox`、未读时带 `unread=1`；桩分支两条：`HUB_INBOX_DATA` 那份与 `HUB_INBOX_UNREAD` 那份——后者的 `unread_only` 为 true、`letters` 为空、`total`/`unread` 为 0）、新 `desktop/web/tests/hub-inbox-logic.test.ts`（B5 的四个纯函数）、新 `desktop/web/tests/hub-inbox-drawer.test.tsx`（三态与两种空态；切换时以 unread 参数重读；只认最后一次请求；最新的在上；概况行含超过 200 时的后半句；主任务号；带尖括号与链接的正文原样显示；未读档有信时自己造 reader 造数据，不依赖夹具的未读样例）、改 `desktop/web/tests/hub-logic.test.ts`（B5 的纯函数用例）与 `desktop/web/tests/page-hub-status.test.tsx`（既有的渲染调用补 `getInbox`；补「按钮在 0 与非 0 时的文案与无障碍名称」「打开抽屉」「关抽屉后焦点回到按钮」的用例）。既有用例一条不删、不弱化。
- 边界输入：
  - 收件箱没有信（`letters` 为空、`total` 为 0）：抽屉给空态，不报错；「全部」为空是「没有发给站主的信」，「未读」为空是「没有未读的信」。
  - 信件头部字段是 null（from/to/task_id/in_reply_to/type/at）：白名单放行 null；界面照 B5/B6 的口径显示（「—」、不画类型标签）。
  - 信件的 `task_id` 带阶段后缀（如 `T078-5-exec`）：白名单放行；主任务号显示 `T078`。
  - `total > 200`：概况行接「，显示最近 200 封」；列表只给内核返回的那些。
  - 坏参数（见 B1）：回 400 且不起内核；界面读不到数据时走出错分支。
  - 内核退出非 0：回 200、信封 ok 为假；抽屉显示「没能读到收件箱」与内核报错原文，并给「重试」。
  - 正文里嵌着 JSON 或像凭据的片段：正文走默认脱敏，界面显示脱敏后的正文（这是预期的）。
- 错误与重试：服务侧沿用既有 `jsonRoute` 语义（内核退出非 0 → 200、ok 为假），不新增语义；界面照现有只读页的做法显示错误与「重试」，不加轮询、推送、EventSource；抽屉每次打开读一次。
- 并发、取消与状态变化：抽屉只认最后一次请求（后到的旧请求不覆盖新范围的结果），卸载后不写状态；切换范围时重读；两个抽屉互斥；关抽屉后焦点回到打开的那枚按钮。不适用写路由那种并发写。
- 兼容性：下列旧断言是错的，改为对同一输入断言新的结果（只改点名的行，其余一字不动，不删不弱化；规划报告第 8 节的行号取自 f8d4ec07，下面是新基线上的实际行号与逐字改法）：
  - `ts/packages/ui/src/readroutes.ts`：:1「// 25 条只读数据路由」→「// 26 条只读数据路由」；:456「建 25 条读路由」→「建 26 条读路由」；:682「25 条读路由的登记表」→「26 条读路由的登记表」；:685 末尾补 B1 那一句（第 23、24、25 条那几句与「api.hub.roles.get 是第 20 条」原文保留）。
  - `ts/packages/ui/test/routes-auth.test.ts`：`READ_ROUTE_EXAMPLES`（:22–47）末尾加一行 `"api.hub.inbox.get": "/api/v1/hub/inbox",`；:86 `expect(listed.length).toBe(25)` → `toBe(26)`；:1、:3、:20、:81、:130 说明与标题里的「25 条」改成「26 条」。
  - `ts/packages/ui/test/kernel-runner.test.ts`：`CASES`（:52–79）末尾加一行 `{ name: "api.hub.inbox.get", path: "/api/v1/hub/inbox", argv: READ_ROUTE_ARGV["api.hub.inbox.get"] ?? [] },`；:103 的时限数组末尾补一个 30（变成 26 个值，末六位 60、150、30、30、30、30）；:1、:82、:101 说明与标题里的「25 条」改成「26 条」。
  - `ts/packages/ui/test/argv-templates.test.ts`：:77 `expect(READ_ROUTE_SPECS).toHaveLength(25)` → `toHaveLength(26)`；:1 与 :73 附近的说明与标题里的「25 条」改成「26 条」；**新增**一个独立 describe「HUB_INBOX_ARGV 过内核真正的解析器」：两条模板都解析得了、带 `--json` 的 json 为真，并断言 `--unread` 那条**不在** `READ_ROUTE_ARGV` 里。
  - `tests/test_gate_t042_baseline.py`：:406 的注释「条数注释：三处 25 条」→「条数注释：三处 26 条」；:407 `if len(re.findall(r"25\s*条", text)) < 3:` → `if len(re.findall(r"26\s*条", text)) < 3:`；:408 的消息逐字改成「readroutes.ts 的条数注释应有三处改成 26 条（文件头、readRoutes() 说明、登记表说明）」。:539 `if len(values) < 23:` 与 :540 的消息「时限数组不应少于 23 个值（末尾补 60、150、30）」**不动**；:541 `if len(values) >= 5:` → `if len(values) >= 6:`；:542–551 的六条断言逐字改成（下标与消息成对）：`if values[-6] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):` / 消息「时限数组的倒数第六个值应是 60（providers）」；`if values[-5] not in ("150", "QUIZS_LIVE_TIMEOUT"):` / 「时限数组的倒数第五个值应是 150（live）」；`if values[-4] not in ("30", "DEFAULT_TIMEOUT"):` / 「时限数组的倒数第四个值应是 30（hub status）」；`if values[-3] not in ("30", "DEFAULT_TIMEOUT"):` / 「时限数组的倒数第三个值应是 30（hub letters）」；`if values[-2] not in ("30", "DEFAULT_TIMEOUT"):` / 「时限数组的倒数第二个值应是 30（plugins verify）」；`if values[-1] not in ("30", "DEFAULT_TIMEOUT"):` / 「时限数组的最后一个值应是 30（hub inbox）」。
  - `tests/test_gate_t072_baseline.py`：:255–256 的 docstring 里「至少三处写 25 条」→「至少三处写 26 条」；:281 `if text.count("25 条") < 3:` → `if text.count("26 条") < 3:`；:282 的消息逐字改成「「26 条」应出现至少三处（文件头、readRoutes() 说明、登记表说明），实际 {text.count('26 条')}」；:283–284 的「22 条」检查**不动**；:612 的 docstring「t042 的 25 条与时限数组末五位」→「t042 的 26 条与时限数组末六位」；:636 `if t042.count("25 条") < 2:` → `if t042.count("26 条") < 2:`；:637 的消息逐字改成「t042 的条数注释 25 应改 26（仍要求三处）」；:638–640 的注释与「不应少于 23」「60、150、30」两处检查**不动**；:648 `"toBe(25)" not in routes_auth` → `"toBe(26)" not in routes_auth`、`"toBe(24)" in routes_auth` → `"toBe(25)" in routes_auth`；:650 `"60, 150, 30, 30, 30]" not in runner` → `"60, 150, 30, 30, 30, 30]" not in runner`；:652 `"toHaveLength(25)" not in argv` → `"toHaveLength(26)" not in argv`、`"toHaveLength(24)" in argv` → `"toHaveLength(25)" in argv`。
  - `tests/test_gate_t073_baseline.py`（只改 S11，:630–665；S01–S10 一个字不动）：
    - 对 t042 的**应含清单**（:646 附近那一组）逐字改成：`'r"26\\s*条"'`（文件里两个反斜杠，与现在 `'r"25\\s*条"'` 同一写法）、`len(values) >= 6:`、`values[-6]`、`values[-5]`、`values[-4]`、`values[-3]`、`values[-2]`、`values[-1]`；**禁含清单**逐字改成：`'r"25\\s*条"'`、`len(values) >= 5:`、`三处 25 条`、`三处改成 25 条`。
    - 对 t072 的**应含清单**逐字改成：`text.count("26 条") < 3`、`t042.count("26 条") < 2`、`"toBe(26)" not in routes_auth`、`"toBe(25)" in routes_auth`、`"60, 150, 30, 30, 30, 30]" not in runner`、`"toHaveLength(26)" not in argv`、`"toHaveLength(25)" in argv`；**禁含清单**逐字改成 25 系七条：`text.count("25 条") < 3`、`t042.count("25 条") < 2`、`"toBe(25)" not in routes_auth`、`"toBe(24)" in routes_auth`、`"60, 150, 30, 30, 30]" not in runner`、`"toHaveLength(25)" not in argv`、`"toHaveLength(24)" in argv`。
    - 自己那三条直查：:659 的 `"toBe(24)" in routes_auth` → `"toBe(25)" in routes_auth`、消息里的「条数 24 应改 25」→「条数 25 应改 26」；:661–662 的 `"60, 150, 30, 30]" in runner` → `"60, 150, 30, 30, 30]" in runner`；:663–664 的 `"toHaveLength(24)" in argv` → `"toHaveLength(25)" in argv`、消息里的「toHaveLength 应改 25」→「toHaveLength 应改 26」。
  - `tests/test_gate_t076_baseline.py`：:86–90 的 `OLD_COUNT_NOTES`（24 系）、`LETTERS_NOTE_KEEP`（第 24 条）、`VERIFY_NOTE_WANT`（第 25 条）**不动**；:163–169 的 `T042_TAIL` 由五条改成六条（下标与消息成对，同 t042 那六条）；:172 `T042_COUNT_NEW = r'r"26\s*条"'`、:173 `T042_COUNT_OLD = r'r"25\s*条"'`；:443 的消息「readroutes.ts 的「{old}」应改成 25 条」→「应改成 26 条」；:444 `if text.count("25 条") < 3:` → `if text.count("26 条") < 3:`、:445 的消息「readroutes.ts 的三处条数注释应写「25 条」」→「「26 条」」；:897–898 的 t042 **应含清单**改成 `(T042_COUNT_NEW, "len(values) >= 6:", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]", "values[-1]", "三处改成 26 条")`、**禁含清单**改成 `(T042_COUNT_OLD, "len(values) >= 5:", "三处改成 25 条")`；:912–919 的 `marks_new` 改成 `('text.count("26 条") < 3', 't042.count("26 条") < 2', '"toBe(26)" not in routes_auth', '"toHaveLength(26)" not in argv', '"60, 150, 30, 30, 30, 30]" not in runner')`、`marks_24_in` 改名成 `marks_25_in`、内容改成 `('"toBe(25)" in routes_auth', '"toHaveLength(25)" in argv')`、`marks_old` 改成 25 系七条 `('text.count("25 条") < 3', 't042.count("25 条") < 2', '"toBe(25)" not in routes_auth', '"toBe(24)" in routes_auth', '"60, 150, 30, 30, 30]" not in runner', '"toHaveLength(25)" not in argv', '"toHaveLength(24)" in argv')`，并把 :922–938 的引用 `marks_new + marks_24_in` 改成 `marks_new + marks_25_in`；:948–955 的三条直查改成「`"toBe(26)" not in routes_auth` 且 `"toBe(25)" in routes_auth`」「`"60, 150, 30, 30, 30, 30]" not in runner` 且 `"60, 150, 30, 30, 30]" in runner`」「`"toHaveLength(26)" not in argv` 且 `"toHaveLength(25)" in argv`」，消息里的旧数字同步。:849–852 的 S09（ui README「25 条读路由的表」）**不动**（本片不改 README）。
    - **:175–176（本片新增，t076 S10 用它们查 t073 S11 对 t042 的应含清单，不改就 R01 红）**：`:175` → `T073_COUNT_NEW = (r'r"26\\s*条"', r'r"26\s*条"')`；`:176` → `T073_COUNT_OLD = (r'r"25\\s*条"', r'r"25\s*条"')`——写法与 :172–173 的 `T042_COUNT_*` 同一款：原始字符串、两个变体都认（文件里那句注释「非原始字符串 / 原始字符串两种都认」照抄不动）。
    - **:943（本片新增）**：S10 末段那条失败消息逐字改成「t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\"26\\s*条\"」（消息不参与判定，但别留错话）。
    - **:872–873（本片新增，纯注释）**：S10 的 docstring 里「t042 的条数正则改 25」与「t072、t073 的「25 条」」同步成 26（「改 26」「「26 条」」）；注释不参与判定。
  - `desktop/web/tests/page-hub-status.test.tsx`：按 B13 补 `getInbox` 与新按钮的用例（既有用例一条不删、不弱化）。
  - 看过、确认不用改：`tests/test_gate_t001_baseline.py`–`tests/test_gate_t078_baseline.py` 里除上面点名的四份之外的全部（t006 d06 只查 13 个读函数在不在，多导出一个不碍事；t047 的字节冻结表不含本片要改的文件；t009/t010/t011/t012/t013/t014/t017/t018/t019/t022–t036/t038/t039/t040/t041/t043–t071/t075/t077/t078 与本片无关；t032 S09 钉的是外壳、PageFrame、App、src/live/**）；`desktop/web/tests/page-app.test.tsx` 与 `readonly2-app.test.tsx` 只数旧页面的写入口；`desktop/web/tests/cleanup1-static.test.ts` 的清单不含新文件（新文件只在允许集合里）。

## Steps
1. 读 Repository facts 里点名的文件（readroutes.ts、redaction.ts、secrets.ts、pyjson.ts、kit_config.py 的 letters 段、三份包内用例、四份旧门禁、api.ts、hub-StatusView.tsx、hub-LettersDrawer.tsx、hub-logic.ts、HubStatusPage.tsx、desktop/web/tsconfig.json），确认符号与本合同时一致；不一致就停下报告，不要照抄本文的行号。
2. `ts/packages/ui/src/redaction.ts`：按 B2 加 `HUB_INBOX_ALLOW`（16 条路径，信件九条用 `HUB_LETTERS_ALLOW.filter(...)` 复用）；注释写清出处与「last 是 bigint」；`HUB_LETTERS_ALLOW` 与两行变异锚点一字不动；既有导出与函数一个不改。
3. `ts/packages/ui/src/readroutes.ts`：按 B1 加路由、argv 模板、`HUB_INBOX_ARGV`（多行写法、位置与闭合写法照 B1）与 SPECS 条目；**路由项里逐字写两条 argv 字面量**；**三处「25 条」改成「26 条」**（:1、:456、:682）；:685 末尾补 B1 那一句；第 23/24/25 条那几句原文保留；去注释后不出现 WRITE。
4. `ts/packages/ui/test/hub-inbox-routes.test.ts`（新）：按 B11 写替身用例。
5. `ts/packages/ui/test/hub-inbox-real.test.ts`（新）：按 B12 写真内核用例。
6. `ts/packages/ui/test/routes-auth.test.ts`、`kernel-runner.test.ts`、`argv-templates.test.ts`：按「兼容性」一节逐处改；既有用例一条不删、不弱化。
7. `desktop/web/src/mock/hub-inbox.ts`（新）：按 B4 写夹具（导出次序、字段行首、整份文件只一处信件数组、链接带 `https://`、多行正文用转义 `\n`、`<b>x</b>`、`body_truncated: true`、事由跨两个主任务、禁用词）；从 `../api` 只 import type；不出现像凭据的值。
8. `desktop/web/src/api.ts`：按 B3 加类型与 `getHubInbox`（接口多行、每项一行、末项带分号）；既有导出与签名不改；文件头「14 个读函数」不改。
9. `desktop/web/src/pages/readonly1/hub-logic.ts`：按 B5 加四个纯函数；从 `../../api` 只 import type；不碰 DOM 与计时器。
10. `desktop/web/src/pages/readonly1/hub-LettersDrawer.tsx`（改）与 `hub-InboxDrawer.tsx`（新）：按 B6、B7 抽出行组件并写收件箱抽屉（类名用静态双引号）；类名一个都不许改（含行内截断提示的 `hub-letters__hint`）；若 B6 的回退条件触发，按第二条路自己写行并在报告里写明。
11. `desktop/web/src/pages/readonly1/hub-StatusView.tsx` 与 `desktop/web/src/pages/HubStatusPage.tsx`：按 B8、B9 接线（按钮是未读段的兄弟元素、两个抽屉互斥、关抽屉后焦点回到按钮）。
12. `desktop/web/src/pages/readonly1/hub-styles.css`：按 B10 加样式，只用设计令牌，类名与源码里的静态双引号写法一一对应。
13. 前端用例：按 B13 新建三份、改两份。
14. 四份旧门禁：按「兼容性」一节逐处改，只改点名的行，其余一字不动；改完自查四份之间互钉的链条（t076 S10 → t073 S11 → t042/t072）：**t076 的 :175–176 两条记号必须一起改成 26 系/25 系**，否则 t076 S10 红、R01 红。
15. 跑 Validation commands 里与改动相关的检查，记录命令与结果；写执行报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 与 S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步，V01–V03 结构性必红（基线上也红，还会被当成「基线上该红」放过去）。装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/hub-inbox-routes.test.ts packages/ui/test/hub-inbox-real.test.ts packages/ui/test/routes-auth.test.ts packages/ui/test/kernel-runner.test.ts packages/ui/test/argv-templates.test.ts` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm test` · cwd：desktop/web · 超时：1800s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t079_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t078_baseline.py -q` · cwd：仓库根 · 超时：4560s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务新路由成立——`GET /api/v1/hub/inbox` 的 argv 逐项精确（无参与 `unread=1` 两种）、不带会话 401、五类坏参数各一例回 400 且内核调用记录为空、内核退出 1 时回 200 且 ok 为假；证据：V01、G01；目的：界面拿的是内核的只读事实，不是自己编的数。
- D02：白名单逐字段成立——16 条路径、次序逐字、`last` 用 `200n` 且合格的 200 原样到达、越界值变 `<redacted>`、未登记的键不丢（凭据形状的字符串被局部遮）、`HUB_LETTERS_ALLOW` 与两行变异锚点一字未动；证据：V01、G01；目的：不把凭据形状的文本漏到界面上，也不把合法字段挡掉。
- D03：真内核一致——路由 data 与 `config hub letters --to=站主 --last=200 [--unread] --json` 逐字段一致；别人的信不出现；`total`/`unread` 对得上；没有信箱时为空；证据：V01；目的：白名单与参数写法都站得住。
- D04：前端数据层成立——`api.ts` 导出 `HubInboxData` 与 `getHubInbox(unreadOnly)`，`HubInboxData` 的字段名、次序、类型逐字（摊平后与 `schema_version: string; to: string; task: string | null; unread_only: boolean; last: number; total: number; unread: number; letters: HubLetter[];` 相等），live 分支打 `/api/v1/hub/inbox` 且未读时带 `unread=1`、桩分支给两份样例与空样例；既有导出与「14 个读函数」未改；证据：V02、V03；目的：页面拿得到真数据，夹具模式也能看到样子。
- D05：逻辑函数成立——概况行（含超过 200 时的后半句）、按钮无障碍名称（0 与非 0）、主任务号、两种空态文案都有用例；证据：V02；目的：显示对了，读屏也说得清。
- D06：抽屉成立——读取中、出错与重试、两种空态、列表四态都有用例；切换时以 unread 参数重读、只认最后一次请求；最新的在上；主任务号显示；正文里的尖括号与链接文字原样显示成文字；证据：V02；目的：站主点开就能看完发给自己的信。
- D07：接线成立——按钮是未读段的兄弟元素（既有的四段 textContent 断言仍成立）、按钮在 0 与非 0 时的文案与无障碍名称正确、打开抽屉、两个抽屉互斥、关抽屉后焦点回到按钮；证据：V02、V03；目的：键盘与读屏都能用。
- D08：T073 的既有行为与文案不变——`hubLettersDrawer` 的 props 与四态文案不变、抽出的行组件渲染的 DOM 逐字相同（行内类名 `hub-letter`、`hub-letter__head`、`hub-letter__at tt-num`、`hub-letter__who`、`hub-letter__first`、`hub-letter__rest` 与行内截断提示的 **`hub-letters__hint`** 一个都不许改，仓库里没有 `hub-letter__hint`）、t073 S06/S09 的记号仍在 `hub-LettersDrawer.tsx` 里；若触发回退则按第二条路并在报告里写明；证据：V02、G01、R01；目的：不为了新功能拆掉旧抽屉。
- D09：旧断言按写死的改法改过——t042、t072、t073、t076 与三份包内用例逐处照「兼容性」一节改；四份门禁互钉的链条自洽（t076 S10 → t073 S11 → t042/t072；**t076 的 `:175–176` 两条记号改成 26 系/25 系**）；其余旧门禁与既有包内测试一条不删、不跳过、不弱化；证据：G01、R01、V01；目的：门禁与新行为对齐，不削弱门禁。
- D10：所有修改都在允许集合内（scope 报告无越界），没有新增或升级依赖（package.json、package-lock.json、bun.lock 一字未改），README 与文档一份未改，`src/mock` 仍恰 14 份 JSON，没有新 `*Page.tsx`，测试里不出现像凭据的值；证据：scope、review。
- D11：执行报告逐项说明 D01–D10，列出自检命令与结果、遗留问题与阻塞原因；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 readRoutes()/READ_ROUTE_SPECS 的条数与末条、`redaction.ts` 的既有导出集合、`kit_config.py` 的 letters 选项、api.ts 的 `read()`/`okEnvelope()`/`client.get` 形状、desktop/web/tsconfig.json 的 include）。
- 必须修改允许范围之外的文件才能继续（例如要改 `ts/packages/base/src/secrets.ts`、`ts/packages/ui/src/server.ts`、`ts/packages/ui/src/writeroutes.ts`、`desktop/web/src/components/**`、内核文件、README、文档或新的依赖）。
- 有不在「兼容性」一节点名的门禁文件因为本片的新路由、新导出或新的字面数而失败：停下报告，不要改那份门禁。
- B6 的回退条件触发且第二条路也走不通（既有用例仍红）：停下报告。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 5
- max_wall_seconds_per_attempt: 5400
- max_wall_seconds_total: 16200
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与核实事实 20 分钟；服务路由与白名单 20 分钟；两份服务用例 25 分钟；前端数据层与纯函数 20 分钟；抽屉、样式与接线 30 分钟；前端用例 20 分钟；四份旧门禁与三份包内用例的连带改动 30 分钟；跑检查与写报告 25 分钟；总计约 3 小时（单轮 90 分钟）。本任务累计已用 0 次、0 秒，这一版仍留了 5 次 attempt 与 3 倍单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D11，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
