# TASK: t070-desktop-secret-entry

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 653a0fcadec2ec309bcd61ac9f7d0acb91b25de9
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
真实模式（`liveClient()` 不为 null）且宿主提供 `openSecretWindow` 时，凭据页每一行的 [录入…] 是可点按钮：点下去先经服务建一次性录入作业（`POST /api/v1/secrets/<name>/entry`），201 拿到 `{job, url}` 就调宿主开凭据小窗口，之后轮询 `GET /api/v1/jobs/<id>` 到终态，终态后重取一次凭据清单，并在那一行的操作格里显示一句结果（已保存 / 已取消 / 失败 / 超时）。

## Non-goals
- 不改服务（`ts/packages/ui/**`）与外壳（`desktop/shell/**`）：录入路由、作业状态机、凭据小窗口都已在位。
- 不改 `desktop/web/src/api.ts`：readonly2 下的源码对 api.ts 只许 import type，写路由直接用 `liveClient()`（照 `common-readers.ts`）。
- 不加依赖、不改锁文件。
- 不做删除/轮换凭据，不做档案表单里的凭据变量编辑，不做一次性页面本身的样式，不管凭据窗口的大小与位置。
- 不在夹具模式下模拟录入流程；夹具模式的界面与今天逐字相同。
- 不做跨页的作业状态常驻：离开凭据页再回来，状态不保留。
- 页面不读、不存、不显示任何凭据值；作业结果里的 `data.set` 与 `data.check` 页面不读。

## Repository facts
- 入口：`desktop/web/src/pages/readonly2/secrets-SecretsView.tsx:88`（每行一个 `DisabledAction label="录入…"`）、`desktop/web/src/pages/SecretsPage.tsx:19`（children 是 `(data) => <SecretsView data={data} />`）。
- 宿主读取点的范本：`desktop/web/src/live/hostRepos.ts`（类型断言取 `window.themisHost`；`hostHasRepoOps` 只判断不调用；`hostSwitchRepo` 把同步抛错与 promise 拒绝都收敛成 `{ok:false, reason:'internal'}`）。
- 真实模式客户端：`desktop/web/src/live/mode.ts:28-37`（`liveClient()`、`setLiveClientForTests`；vitest 与 dev server 下为 null，即夹具模式）；`desktop/web/src/live/transport.ts:206-236`（`getRaw`/`postRaw` 原样交回状态码与正文；401 先 reauth；拿不到回应 reject）；`transport.ts:15-16`（客户端中止时间 = 给的时限 + 5 秒）；`transport.ts:43-55`（`isEnvelope` 判七字段合法信封）。
- 作业轮询的范本：`desktop/web/src/pages/readonly2/common-readers.ts:89-118`（`pollJob`：单条 setTimeout 链，每 1000 毫秒一次；不是 200 停；200 但 state 不是字符串也停；终态交回信封）。
- 服务侧录入路由：`ts/packages/ui/src/secretentry.ts:262`（POST `/api/v1/secrets/<name>/entry`）、`:265-266`（正文必须是零键 JSON 对象）、`:268`（名字不合法回 400）、`:298`（握手成功回 201 `{job, url}`）、`:301-303`（握手前结束回 504/503/502，正文 `{job, url:null}`，其中 `job.envelope` 是终态信封）。
- 服务侧作业路由：`ts/packages/ui/src/jobroutes.ts:284-291`（GET `/api/v1/jobs/<id>`，200 回作业对象，不在表里回 404）、`:294-300`（POST `/api/v1/jobs/<id>/cancel`，正文必须是 JSON 对象）。
- 外壳：`desktop/shell/README.md:83`（`openSecretWindow(url, jobId)` 成功回 `{ok:true}`，失败 reason ∈ {bad-args, busy, load-failed}）、`:97`（凭据窗口同时最多一个；同一个 jobId 再调聚焦并回 ok，别的 jobId 回 busy；两者都不发取消，被拒的作业由页面自己调 `/api/v1/jobs/<id>/cancel`）。
- 静态守卫：`tests/test_gate_t010_baseline.py:465-472`（readonly2 下所有 ts/tsx 都要过源码守卫）、`:513`（禁 role=status）、`:534-550`（对 api.ts 只许 import type）、`:1612-1629` 与 `:3185-3191`（[录入…] 的禁用断言都在夹具模式）、`tests/test_gate_t014_baseline.py:117`（secrets 视图里的 ExternalLinkIcon 14）、`desktop/web/tests/readonly2-static.test.ts:89-128`（同样两条规则，只扫它清单里的 22 份文件）。
- 工具链与锁文件：`desktop/web/package.json`（vitest 2.1.8、typescript 5.6.3、vite 5.4.11；`npm test` = `vitest run`，`npm run build` = `tsc --noEmit && vite build`）、`desktop/web/package-lock.json`（在位，`npm ci` 用它）、`desktop/web/vite.config.ts:12-18`（vitest 收 `src/`、`tests/`、`gate-probe/` 下的 `*.test.ts(x)`，环境 jsdom）、`desktop/web/tsconfig.json`（`include` 只有 `src` 与 `vite.config.ts`，`npm run build` 不对 `tests/` 做类型检查）。
- 仓库外事实（内核记录并已核实）：desktop/web 已装的 vitest 是 2.1.8，`vi` 带 `advanceTimersByTimeAsync` 与 `runOnlyPendingTimersAsync`；本片轮询相关的测试用假计时器加 `advanceTimersByTimeAsync` 推进。
- 基线检查（合同端只读，未运行命令）：静态核对——下列既有断言全在夹具模式或与本片无冲突，本片一条也不推翻：`tests/test_gate_t010_baseline.py:1612-1629`（`mountSecrets` 走 `?mock=data`）、`:3185-3191`（夹具模式下数禁用的 [录入…] 并核对提示「第二阶段接入」）、`desktop/web/tests/readonly2-secrets.test.tsx:78`（直接渲染 SecretsView，没注入 LiveClient）、`desktop/web/tests/readonly2-app.test.tsx:109`；`tests/test_gate_t014_baseline.py:117` 钉的 ExternalLinkIcon 14 本片保留。已知失败：无（基线上除本片新增的门禁文件外应全绿；内核在执行前跑基线检查并记录结果）。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/readonly2/secrets-SecretsView.tsx
  - desktop/web/src/pages/SecretsPage.tsx
- allowed_new_files:
  - desktop/web/src/live/hostSecrets.ts
  - desktop/web/src/pages/readonly2/secrets-entry.ts
  - desktop/web/tests/live-host-secrets.test.ts
  - desktop/web/tests/secrets-entry.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t070_*.py
  - tests/test_gate_t0*_baseline.py
  - desktop/web/src/api.ts
  - desktop/web/src/live/transport.ts
  - desktop/web/src/live/mode.ts
  - desktop/web/src/components/**
  - desktop/web/src/pages/readonly2/secrets-styles.css
  - desktop/web/src/pages/readonly2/common-readers.ts
  - ts/**
  - desktop/shell/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 一、宿主读取点 `desktop/web/src/live/hostSecrets.ts`（新文件）

导出（名字与形状逐字）：

```ts
export type HostSecretWindowResult = { ok: true } | { ok: false; reason: string };
export function hostHasSecretWindow(): boolean;
export function hostOpenSecretWindow(url: string, jobId: string): Promise<HostSecretWindowResult>;
```

- 读法照 `hostRepos.ts`：用类型断言取 `window.themisHost`；不 `declare global`、不 import api、不读 `window.themisShell`、不碰 localStorage / sessionStorage。
- `hostHasSecretWindow()`：`themisHost` 是对象且 `typeof host.openSecretWindow === 'function'` 才 true；只判断，绝不调用（调用次数必须为 0）。
- `hostOpenSecretWindow(url, jobId)`：
  - 宿主不在，或 `openSecretWindow` 不是函数 → resolve `{ ok: false, reason: 'unavailable' }`；
  - 同步抛错或 promise 拒绝 → resolve `{ ok: false, reason: 'internal' }`；
  - 回值不是对象、`ok` 不是布尔、`ok:false` 而 `reason` 不是非空字符串 → resolve `{ ok: false, reason: 'internal' }`；
  - `{ ok: true }` → resolve `{ ok: true }`；`{ ok: false, reason: 非空字符串 }` → 原样 resolve；
  - 只把 `url` 与 `jobId` 两个实参转交出去（实参个数 2，顺序 url 在前、jobId 在后）；永不 reject。

### 二、录入流程 `desktop/web/src/pages/readonly2/secrets-entry.ts`（新文件）

导出（名字与形状逐字）：

```ts
export type SecretEntryOutcome = {
  kind: 'succeeded' | 'cancelled' | 'failed' | 'timed_out' | 'error';
  message: string;
};
export function canStartSecretEntry(): boolean;
export function runSecretEntry(name: string, signal?: AbortSignal): Promise<SecretEntryOutcome>;
```

- `canStartSecretEntry()`：`liveClient() !== null && hostHasSecretWindow()`。
- 只能用 `liveClient()` 发请求；对 `../../api` 只许 `import type`（readonly2 的源码守卫）。
- `runSecretEntry(name, signal)` 的流程，顺序与时限钉死：
  1. `client = liveClient()`；为 null → resolve `{ kind: 'error', message: '没有可用的服务连接' }`。
  2. `POST '/api/v1/secrets/' + encodeURIComponent(name) + '/entry'`，正文是零键的 `{}`，时限 **30 秒**（`client.postRaw`）。
     - 请求 reject（拿不到回应）→ resolve `{ kind: 'error', message: 错误对象的 message 原文 }`。
     - 状态码不是 201 → 不开窗、不取消；message 按下面的「取消息规则」取。
     - 状态码是 201 → 正文应是 `{ job, url }`：`job` 是对象、`job.id` 是非空字符串、`url` 是非空字符串。形状不合 → 若能取出非空字符串的 `job.id`，先按第 4 条发一次取消，再 resolve `{ kind: 'error', message: '录入作业的回应不合法' }`。
  3. `hostOpenSecretWindow(url, job.id)`：
     - `{ ok: true }` → 进第 5 条轮询；
     - `{ ok: false, reason }` → 先按第 4 条发一次取消，再 resolve `{ kind: 'error', message: '没能打开凭据窗口：' + 措辞 }`，措辞逐字：`busy` → 「已经开着另一个凭据窗口」、`load-failed` → 「凭据窗口加载失败」、`bad-args` → 「参数不对」、其余（`unavailable`/`internal`/别的词）→ reason 原文；不轮询、不重取清单。
  4. 取消：`POST '/api/v1/jobs/' + encodeURIComponent(jobId) + '/cancel'`，正文是零键的 `{}`，时限 **30 秒**；等它回来，结果一概不管（200、409、404、reject 都一样：不改结论、不发第二次、不改文案）。
  5. 轮询：`GET '/api/v1/jobs/' + encodeURIComponent(jobId)`，时限 **15 秒**；第一次在 **1000 毫秒**之后，之后每 1000 毫秒一次（单条 setTimeout 链，无次数上限，写法照 `common-readers.ts` 的 `pollJob`）。
     - 状态码不是 200 → `{ kind: 'error', message: 取消息规则 }`，停；
     - 200 但正文不是作业对象（`state` 不是字符串）→ `{ kind: 'error', message: '录入作业的查询回应不合法' }`，停；
     - `state` 不是终态（succeeded / failed / cancelled / timed_out）→ 继续查；
     - 终态：`succeeded` → `{ kind: 'succeeded', message: '已保存' }`；`cancelled` → `{ kind: 'cancelled', message: '已取消' }`；`failed` → `{ kind: 'failed', message: 终态信封 messages 的第一条；信封不合法或 messages 为空 → '录入作业失败' }`；`timed_out` → `{ kind: 'timed_out', message: 终态信封 messages 的第一条；信封不合法或 messages 为空 → '录入作业超时' }`；
     - 请求 reject → `{ kind: 'error', message: 错误对象的 message 原文 }`。
  6. 停止信号：`signal` 已 aborted 或收到 abort → 清掉待用的计时器，不再发任何请求；该 Promise 不兑现（不 resolve、不 reject）。
- 取消息规则（用于建作业的非 201 与轮询的非 200）：
  - 正文是七字段合法信封（`isEnvelope`）→ `messages` 的第一条；`messages` 为空 → `ERROR: 服务返回 HTTP <n>`；
  - 正文是 `{ job: { envelope } }` 且 `envelope` 是七字段合法信封 → `envelope.messages` 的第一条；为空 → `ERROR: 服务返回 HTTP <n>`；
  - 都不是 → `ERROR: 服务返回 HTTP <n>`（`<n>` 是状态码数字）。
- 页面不读作业结果里的 `data.set` 与 `data.check`；页面不显示、不存储任何凭据值；一次性地址只用来调宿主，不显示在界面上。

### 三、视图 `desktop/web/src/pages/readonly2/secrets-SecretsView.tsx`

- 属性改成 `{ data: SecretsData; reload?: () => Promise<void> }`：`reload` 是可选属性，现有的 `<SecretsView data={data} />` 写法与既有测试照旧可用。
- 每行操作格里的按钮，四种形态（判定顺序即下列顺序）：
  1. 不能录入（`canStartSecretEntry()` 为假）或名字是遮蔽占位（`isMaskedPlaceholder`）→ `DisabledAction label="录入…" variant="secondary" size="sm" icon={<ExternalLinkIcon width={14} height={14} />}`，提示（reason）三选一，逐字：
     - 夹具模式（`liveClient()` 为 null）→ 缺省的「第二阶段接入」（照旧，t010:3191 钉住）；
     - 名字是遮蔽占位 → 「名字是遮蔽占位，不能录入」；
     - 真实模式但宿主没有 `openSecretWindow` → 「当前环境没有凭据窗口能力」。
  2. 本行正在录入 → `Button variant="secondary" size="sm" loading loadingText="录入中…"`，children 是 `<ExternalLinkIcon width={14} height={14} />` 加「录入…」（loading 时显示转圈与「录入中…」）。
  3. 别的行正在录入 → `Button variant="secondary" size="sm" disabled`，children 同上（图标加「录入…」）；不用 DisabledAction、不带提示。
  4. 其余 → `Button variant="secondary" size="sm"` 可点，onClick 启动录入，children 同上。
- 结果短句：只显示最近一次结束的那一行；在该行的操作格里、按钮之后；开始新的录入时清掉；只一行文本；不写 `role="status"`；不用内联 style；不加新的 CSS 类。
- 结果短句的取法：本次录入的结果 message；文本超过 40 个字符就截断成前 40 个字符加「…」（截断在代码里做，不靠 CSS 的省略号）。
- 组件卸载时给进行中的 `runSecretEntry` 发停止信号（`AbortController.abort()`）；之后不再发请求、不再 setState。
- 同一时刻只有一个录入作业：作业进行中，本行按钮是 loading，其余行的按钮是 disabled。
- 轮询到终态后调一次 `reload?.()`（重取凭据清单，让「来源」列反映新状态）。

### 四、页面 `desktop/web/src/pages/SecretsPage.tsx`

- children 改成 `(data, reload) => <SecretsView data={data} reload={reload} />`；`load`、`isEmpty`、`refreshLabel`、`title`、`description`、`empty` 一律不动。

### 五、样式

- 不改任何 CSS：`secrets-styles.css` 不动；结果短句用普通 `span` 渲染。

### 六、测试（本片新增两份，都要有实打实的用例，不用 skip/only/todo）

- `desktop/web/tests/live-host-secrets.test.ts`：宿主读取点的全部分支——有能力、宿主不在、成员不是函数、同步抛错、promise 拒绝、回值形状不对（null、`ok` 不是布尔、`reason` 是空串）、只转交两个实参。
- `desktop/web/tests/secrets-entry.test.tsx`：
  - 流程层（用假 LiveClient 直接调 `runSecretEntry`）：保存成功、关窗取消、作业失败、作业超时、非 201（400 信封、503、504 的 `{job}` 正文）、建作业回应不合法、开窗回 busy（取消恰好一次、作业号对、不轮询）、查询正文不合法、拿不到回应、停止信号后不再查。
  - 视图层（用 `setLiveClientForTests` 注入假客户端、给 `window.themisHost` 挂假宿主）：真实模式下四种按钮形态与结果短句、遮蔽行禁用、进行中别的行禁用、没有宿主时照旧禁用、夹具模式照旧禁用、卸载后不再发请求、终态后重取一次清单。
  - 测试里只用假名字（如 `TEST_ENTRY_NAME`）与假地址（如 `http://127.0.0.1:1/` 加 32 个字母 a），不出现任何像凭据的值。

### 七、边界输入、错误与重试

- 边界输入：名字里有需要转义的字符时按 `encodeURIComponent` 转义后拼路径；名字是遮蔽占位时根本不发请求。
- 错误与重试：非 201、形状不合法、开窗失败、查询不合法、拿不到回应都按上面的文案给一句话，不自动重试；作业进行中只由用户再点（此时按钮是禁用或 loading，页面不给重试点）。
- 并发、取消与状态变化：同一时刻只有一个录入作业；作业进行中其余行的按钮禁用；外壳同时只开一个凭据窗口，别的作业号会回 busy，页面据此取消新作业并提示；组件卸载发停止信号，轮询停止。
- 兼容性：`SecretsView` 的 props 只增加一个可选属性，向后兼容；`api.ts` 的导出、服务的路由与状态机、外壳的接口一字不改；不新增或删除 JobKind。

## Steps
1. 读 Repository facts 里的文件，确认签名与基线一致；不一致就停止并报告。
2. 新增 `desktop/web/src/live/hostSecrets.ts`（读法与失败信封照 Behavior contract 第一节）。
3. 新增 `desktop/web/src/pages/readonly2/secrets-entry.ts`（流程照 Behavior contract 第二节；只用 `liveClient()`，对 api.ts 只 import type）。
4. 改 `desktop/web/src/pages/readonly2/secrets-SecretsView.tsx`：可选的 `reload` 属性、四种按钮形态、结果短句、卸载时发停止信号、终态后调一次 `reload?.()`。
5. 改 `desktop/web/src/pages/SecretsPage.tsx`：children 接上 `reload`，其余不动。
6. 补两份测试（照 Behavior contract 第六节）：`desktop/web/tests/live-host-secrets.test.ts` 与 `desktop/web/tests/secrets-entry.test.tsx`；既有测试文件一份都不改。
7. 运行 Validation commands 里与改动相关的检查（V01、V02、G01、R01），记录命令与结果。
8. 写执行报告；遇到合同未定义的行为，停止并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。不要把输出写到固定路径，不要自己做变异检查。

- V01（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：600s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t070_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t069_baseline.py -q` · cwd：仓库根 · 超时：4020s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：真实模式且宿主有 openSecretWindow 时，凭据页每行的 [录入…] 可点；点下去按「建作业 → 开窗 → 轮询到终态 → 重取清单」走完，那一行显示一句结果；证据：V01、G01；目的：凭据录入这条路真的接通，不是只把按钮点亮。
- D02：页面不读、不存、不显示任何凭据值，也不读作业结果里的 data.set 与 data.check；证据：G01、review；目的：值只在一次性页面里输入，界面与作业结果都拿不到它。
- D03：夹具模式、真实模式没有宿主、名字是遮蔽占位这三种情形仍是禁用的 [录入…]，提示逐字照旧或照合同写死的那三句；既有断言一条不推翻；证据：R01、V01、G01；目的：今天已有的界面不被新能力改样。
- D04：所有修改都在允许集合内（改两个文件、新增四个文件）；证据：scope。
- D05：没有删除、跳过或弱化既有测试（九份 readonly2-* 执行端测试与其他包内测试一条不动）；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符。
- 必须修改允许范围之外的文件才能继续。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 2（t070-desktop-secret-entry 各版本累计；已用掉 0 次）
- max_wall_seconds_per_attempt: 1200
- max_wall_seconds_total: 2400（累计上限；已用掉 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计
- 时间分配：调查 5 分钟、实现与补测 9 分钟、必要检查 4 分钟、最终报告 2 分钟；总计 20 分钟（单轮时限 1200 秒）

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
