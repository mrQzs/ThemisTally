# TASK: t062-desktop-repo-switch

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: e0182938055dc050f83a2748cb9be2c9f0cb25cc
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
真实模式下标题栏的「仓库」菜单列出宿主给的仓库清单（`current` 那项打勾）、[添加仓库…] 可点；点别的仓库先弹页面内确认框（「切换仓库」），点 [切换] 经宿主接口切换、失败时在框内显示原因；点 [添加仓库…] 经宿主接口添加，成功后重读清单，新仓库不是当前仓库时再问一次。

## Non-goals
- 不改 `desktop/shell/**`：单实例、宿主函数注入、shellapi、切换收尾次序、存盘、选目录父窗口都归 T064（已结项）。本片只引用 T064 的产物。
- 不改九个外壳 IPC 通道；前端不直连 ipc/relay，只经 `themisHost` 取数（且只经新文件 `hostRepos.ts`）。
- 不改夹具模式的仓库菜单：`TitleBar.tsx` 的 `addRepoItem` 字面量、T006 :1274-1315、`desktop/web/tests/shell-titlebar.test.tsx` 照旧。
- 不改 T032 点名与按字节冻结的文件（`desktop/web/src/shellpages/**`、`FirstRunView.tsx`、`shellpages-first-run.test.tsx`）。
- 不做真窗口冒烟（站主在 T062 落地后做）；不加托盘、打包、通知；不在设置窗口加 [切换到此仓库]；不同时跑几个服务。
- 不改 `README.md`；不改 `desktop/web/src/App.tsx`、`live/mode.ts`、`live/transport.ts`、`live/connection.ts`。

## Repository facts
- 基线：`e6085f085cff872bcef9e10a81ef57be6233519f`（T061、T063、T064 都已结项）。规划报告 `.agent/mailbox/tasks/T062-1-plan/report.md` 是在 T061 之前写的，它引的行号与「六个通道/六个函数」一类计数都已过时；本合同一律按下面的新末端写。
- **宿主接口（T064 已落地，形状不得自改）**——`desktop/shell/src/host.js:197-224`，host 对象共十个函数（`:226-236`）：
  - `listRepos()`（`:199-204`）：注入项不是函数 → `{ok:false, reason:"unavailable"}`；注入项回 `ok !== true` → 原样回；否则 `{ok:true, repos:[{id,name,current}]}`（只三键，带 `path` 也剥掉）。
  - `switchRepo(id)`（`:208-212`）：`id` 不是非空字符串 → `{ok:false, reason:"bad-args"}`（不进注入项）；没有注入项 → `{ok:false, reason:"unavailable"}`；否则原样回注入项的结果，即 `{ok:true}` 或 `{ok:false, reason}`，`reason` 取值 `unknown-repo` / `current-repo` / `write-failed`（`desktop/shell/src/shellapi.js:329-341`）。
  - `addRepo()`（`:216-224`）：没有注入项 → `{ok:false, reason:"unavailable"}`；外壳信封 `kind=cancelled` → `reason:"cancelled"`；`kind=rejected` → `reason` 是 `problem`（只可能是 `not-git` / `no-agent`，`desktop/shell/src/detect.js:84-101`）；`{ok:false, reason:"write-failed"}` → 原样；`kind=saved` → `{ok:true, id}`；别的形状 → `{ok:false, reason:"internal"}`。
  - 页面侧拿到的是 preload 暴露的 `window.themisHost`，共十二个键，含 `listRepos` / `switchRepo` / `addRepo`（`desktop/shell/tests/preload.test.js:55-58`）。
- **前端取宿主的老路**：`desktop/web/src/live/hostSettings.ts`——`(window as unknown as { themisHost?: HostBridge | null }).themisHost ?? null` 的类型断言，加 `typeof x !== 'function'` 的能力判断；不 `declare global`、不 import api、不读 `window.themisShell`。`live/transport.ts` 用的是另一种写法（`declare global`），**新文件照 hostSettings.ts 写**。
- **标题栏**：`desktop/web/src/shell/TitleBar.tsx`——`addRepoItem` 字面量在 `:24-31`（`trailing: '第二阶段接入'`、`disabled: true`），真实模式分支 `:33-37`，夹具模式分支 `:38-47`。`desktop/web/src/shell/ShellMenu.tsx` 只给触发钮 `{id, aria-haspopup, aria-expanded, aria-controls, onClick}`，**没有「打开」回调**；菜单项的 `id` 逐字进 `data-id`，radio 项的选中态是 `aria-checked`，禁用项是 `aria-disabled`。
- **对话框与提示**：`desktop/web/src/components/Dialog.tsx`（props：`open` / `onClose` / `title` / `children` / `footer` / `dismissible`；`dismissible=false` 时 Esc 不关、关闭钮禁用；框挂到 `body` 下的挂载层）。`desktop/web/src/components/Banner.tsx:26-32`：`tone="danger"` 渲染 `role="alert"`。`desktop/web/src/components/Button.tsx`：有 `variant`（primary / secondary / ghost / danger）、`size`、`loading`、`loadingText`。
- **真实模式的判据**：`desktop/web/src/shell/useShellConnection.ts:14`——`live = liveClient() !== null`（含测试注入；`liveModeIsReal()` 只认构建期常量，不作数）。
- **门禁事实**：
  - `tests/test_gate_t034_baseline.py`：`S05`（`:243-255`）钉着 `TitleBar.tsx` 里有「添加仓库」「第二阶段接入」和 `disabled: true`（夹具分支保留即照旧绿）；`PROBE_SHELL`（`:951-1016`）的真实模式用例在 `:1002-1015`（`:1014` 要求含「第二阶段接入」），本片要改写；同文件的夹具模式用例（`:985-1000`）一字不动；探针的 `it(` 行数是现算的（`:1161-1162`），改写用例不必改别处；探针注册表（`:1154`）与 `PROBE_ORDER` 照旧。
  - `tests/test_gate_t006_baseline.py:1274-1315` 是夹具模式的标题栏断言，照旧绿；`tests/test_gate_t034_baseline.py:342-363`（S12）扫 `TitleBar.tsx`：不许出现四个浏览器网络接口名、T007 注入词、`role="status"`、内联 style、十六进制颜色；`src/live/` 下的文件不受网络词限制（`desktop/web/tests/shell-no-network.test.ts:19-25`）。
  - `tests/test_gate_t034_baseline.py:366-373`（S13）钉着 `live/mode.ts` 一字不改；`tests/test_gate_t012_baseline.py:270-278` 的源码守卫扫的是它自己那批文件加 `App.tsx`、`SettingsPage.tsx`——本片不碰这两个文件，所以「只有 hostSettings.ts 能出现 themisHost」那条老规矩由本片的新文件 `hostRepos.ts` 接手（它就是新的唯一读取点）。
  - `tests/test_gate_t026_baseline.py:132-141` 的 `LOCATION_RULES` 是外壳侧（`desktop/shell`）的扫描：系统对话框（`dialog`）、`Notification`、`openExternal`、`showItemInFolder`、`ipcMain.on`、`ipcRenderer.send`。**词面禁令的读法**：它禁的是系统对话框与系统通知这类能力；前端自己的 React 组件 `Dialog`（`components/Dialog.tsx`）是任务书点名要用的，不在此禁。前端这边照此办理：新文件与改动文件里不出现 `dialog.showMessageBox` 一类系统对话框调用、不出现 `Notification`、`openExternal`、`showItemInFolder`、`ipcMain.on`、`ipcRenderer.send`，也不出现 T007 的注入词与 `role="status"`。
- **基线检查**：内核在执行前跑过基线检查（结果在执行说明里）。执行端不必在动手前再跑一遍整套门禁。

## Scope
- allowed_modified_files:
  - desktop/web/src/shell/TitleBar.tsx
  - tests/test_gate_t034_baseline.py
- allowed_new_files:
  - desktop/web/src/live/hostRepos.ts
  - desktop/web/tests/live-repos.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - desktop/shell
  - desktop/web/src/shellpages
  - desktop/web/src/App.tsx
  - desktop/web/src/live/mode.ts
  - desktop/web/src/live/transport.ts
  - desktop/web/src/live/connection.ts
  - desktop/web/src/pages/SettingsPage.tsx
  - desktop/web/tests/shell-titlebar.test.tsx
  - desktop/web/tests/shellpages-first-run.test.tsx
  - tests/test_gate_t062_*.py
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 一、新文件 `desktop/web/src/live/hostRepos.ts`（`themisHost` 的唯一读取点）

导出的名字与形状（逐字写死，不许改名、不许改形状）：

```ts
export interface HostRepo { id: string; name: string; current: boolean }
export type HostRepoResult = { ok: true } | { ok: false; reason: string };
export type HostAddRepoResult = { ok: true; id: string } | { ok: false; reason: string };
export function hostHasRepoOps(): boolean
export function hostListRepos(): Promise<HostRepo[] | null>
export function hostSwitchRepo(id: string): Promise<HostRepoResult>
export function hostAddRepo(): Promise<HostAddRepoResult>
```

细则：

- 读法照 `hostSettings.ts`：类型断言取 `window.themisHost`；**不 `declare global`**、不 import `api`、不读 `window.themisShell`、不碰 `window.themisShell`/`localStorage`/`sessionStorage`。
- `hostHasRepoOps()`：`listRepos`、`switchRepo`、`addRepo` 三个都是函数才回 `true`；只判断，不调用。
- `hostListRepos()`：
  - 没有这个能力（`window.themisHost` 不在，或 `listRepos` 不是函数）→ `resolve(null)`；
  - 调用抛错（同步抛或 promise 拒绝）→ `resolve(null)`；
  - 回值不是对象、`ok` 不为 `true`、`repos` 不是数组 → `resolve(null)`；
  - 否则 `resolve` 过滤后的数组：只留 `id` 是非空字符串的条目；`name` 是字符串就用它、不是字符串就用 `id`；`current` 取 `entry.current === true`（其余一律 `false`）；条目不是对象就丢掉。空数组照原样回（空数组不是 `null`）。
- `hostSwitchRepo(id)`：没有这个能力 → `resolve({ok:false, reason:"unavailable"})`；调用抛错 → `resolve({ok:false, reason:"internal"})`；回 `{ok:true}` → `resolve({ok:true})`；回 `{ok:false, reason: 非空字符串}` → 原样 resolve；别的形状 → `resolve({ok:false, reason:"internal"})`。只把 `id` 这一个实参转交出去。
- `hostAddRepo()`：没有这个能力 → `{ok:false, reason:"unavailable"}`；调用抛错 → `{ok:false, reason:"internal"}`；回 `{ok:true, id: 非空字符串}` → `{ok:true, id}`；回 `{ok:false, reason: 非空字符串}` → 原样；别的形状 → `{ok:false, reason:"internal"}`。

### 二、`TitleBar` 真实模式的仓库菜单

- 真实模式（`live` 为真）点仓库触发钮时，菜单由关变开的那一次调一次 `hostListRepos()`；清单到达后按回值顺序列出全部仓库：
  - 每个仓库一项：`{kind:'radio', id: `repo:${id}`, label: <span className="tt-titlebar__repo">{name}</span>, checked: current}`；`current` 那项 `checked` 为 `true`，其余 `false`。
  - 仓库项之后一条分隔线 `{kind:'separator'}`，然后是 [添加仓库…]：`{kind:'item', id:'add-repo', label:'添加仓库…', icon:<FolderPlusIcon width={14} height={14} />}`——**不带 `trailing`、不带「第二阶段接入」、不禁用**。
  - 清单是空数组时：不画分隔线，菜单里只有 [添加仓库…]。
- 真实模式拿不到清单时（`hostListRepos()` 回 `null`）退回原来的形状：一项 `{kind:'radio', id: repoName, label:<span className="tt-titlebar__repo">{repoName}</span>, checked:true}`、一条分隔线、一个禁用的 [添加仓库…]：`{kind:'item', id:'add-repo', label:'添加仓库…', icon:<FolderPlusIcon width={14} height={14} />, disabled:true}`——不带 `trailing`、不带「第二阶段接入」。
- 夹具模式分支与 `addRepoItem` 那段字面量（`label:'添加仓库…'`、`trailing:'第二阶段接入'`、`disabled:true`）**逐字不变**，仍只服务夹具模式。
- 菜单项 id：仓库项是 `repo:<id>`；添加项仍是 `add-repo`；两者不撞名。夹具模式的仓库项 id 照旧是仓库名（不变）。
- **不改 `ShellMenu.tsx`**：标题栏在触发钮的 `onClick` 上包一层——先看 `trigger['aria-expanded']`，为 `false`（正要打开）时调一次 `hostListRepos()`（**只真实模式调，夹具模式一次也不调**），再调 `trigger.onClick()`。

### 三、确认框、切换与添加

- 选中一个仓库项（id 以 `repo:` 开头）：弹确认框——标题「切换仓库」，正文逐字「当前仓库的服务会停止，进行中的作业会被取消」，底栏两个按钮：[取消]（`variant="secondary"`）、[切换]（`variant="primary"`）。标题、正文、按钮文案逐字照抄，标点照抄。
- 点 [取消]：框关闭，不调 `switchRepo`，界面别的不变。
- 点 [切换]：调 `hostSwitchRepo(那个 id)`，**恰好一次**；调用的那段时间里 [切换] 按钮进入 `loading` 态、文字换成「正在切换…」，[取消] 禁用，框的 `dismissible` 为 `false`（Esc 与关闭钮都不关）。
- `hostSwitchRepo` 回 `{ok:true}`：框关闭，不做别的动作（切换收尾归外壳，本片不管）。
- 回 `{ok:false, reason}`：框不关，框内用 `role="alert"` 的元素显示 `reason` **原文**（逐字，不翻译、不加前缀）；[取消] 与 [切换] 恢复可点，可以再点 [切换] 重试。
- 选中 [添加仓库…]：调 `hostAddRepo()`，**恰好一次**。
  - 回 `{ok:true, id}`：重读一次清单（`hostListRepos()`）并按新清单刷新菜单；新清单里那一项 `current` 不是 `true`（或清单里没有这一项）时，接着弹「切换仓库」确认框问要不要切过去（标题、正文、按钮同上）；已经是当前仓库就不问，框也不开。
  - 回 `{ok:false, reason:"cancelled"}`：静默关掉框（用户自己取消的），不显示错误。
  - 回别的 `{ok:false, reason}`（`not-git` / `no-agent` / `write-failed` / `internal` / `unavailable`）：框开着，标题「添加仓库」，框内用 `role="alert"` 的元素显示 `reason` 原文。
- 框用 `components/Dialog`；`role="alert"` 用 `components/Banner` 的 `tone="danger"`（它渲染 `role="alert"`）或一个 `role="alert"` 的普通元素，二者择一，但 `role="alert"` 元素里必须能读到 `reason` 原文。

### 四、边界输入

- 真实模式但宿主没有这三个函数（`hostHasRepoOps()` 为 `false`）：菜单走「拿不到清单」的退回形状；[添加仓库…] 是禁用的，点不到。
- 清单里出现重复 `id`：照回值顺序列，不去重。
- 清单里 `name` 是空字符串：照原样列（label 为空）。
- 点当前仓库那一项：照样弹确认框（宿主会回 `current-repo`，框内显示 `current-repo` 原文）。
- 宿主回来的 `reason` 一律原样显示，不做映射表、不加中文前缀。

### 五、并发、取消与状态变化

- 清单是异步拿的：菜单先按当前状态渲染（还没拿到就是退回形状），清单到达后重渲染成真实清单。
- 打开菜单期间可以再点触发钮关掉它；关掉后清单照样到达并更新状态（下次打开时直接是新的清单）。
- 切换进行中：禁用 [取消]、禁用 Esc 与关闭钮；切换失败后恢复可点。
- 同时只开一个确认框：确认框开着时菜单项点不到（菜单已关），不叠框。
- 本片不做多窗口 / 多实例协调（外壳侧的事）。

### 六、兼容性

- **本片推翻的断言只有一处**：`tests/test_gate_t034_baseline.py` 的 `PROBE_SHELL` 真实模式用例（`:1002-1015`，其中 `:1014` 要求含「第二阶段接入」）。改法见 Steps 第五步。
- **照旧绿、不许动**：T034 `S05`（`:253-255`，夹具字面量保留即绿）、T034 `PROBE_SHELL` 的夹具模式用例（`:985-1000`）、T034 `PROBE_PILLROWS`、T006 夹具模式的标题栏断言（`:1274-1315`）、`desktop/web/tests/shell-titlebar.test.tsx`、T032 点名与按字节冻结的文件、T030/T033 的九个外壳通道、T026/T035/T060/T028 的外壳侧门禁（本片不碰 `desktop/shell`，它们照旧绿）。
- **公开形状**：`hostRepos.ts` 是新模块，没有既有调用方；`TitleBar` 的 props（`theme` / `onThemeChange` / `repoName`）与导出不变；`App.tsx` 不改。

## Steps

1. 读 Repository facts 里的文件，确认签名与基线一致；不一致就停止并报告。
2. 新建 `desktop/web/src/live/hostRepos.ts`：按上面第一节的导出与细则实现（能力判断照 `hostSettings.ts` 的写法；不 `declare global`）。
3. 改 `desktop/web/src/shell/TitleBar.tsx`：
   3.1 真实模式的菜单（清单、勾选、顺序、分隔线、可用的 [添加仓库…]、拿不到清单时的退回形状）；夹具分支与 `addRepoItem` 字面量逐字不动。
   3.2 触发钮的 `onClick` 包一层：正要打开菜单时读一次清单（只真实模式）。
   3.3 确认框与切换、添加的交互（`Dialog` + `Banner tone="danger"`），按第三、四、五节写。
4. 新建 `desktop/web/tests/live-repos.test.tsx`（执行端测试），按下面的「前端测试的验收要点」逐条写用例；不用 `.skip` / `.only` / `.todo` / `xit`。
5. 改 `tests/test_gate_t034_baseline.py`——**只许动下面这三处，其余一字不动**：
   5.1 文件头 docstring 里的那一句：
     - 原句：「- shell：TitleBar 仓库菜单——真实模式只列当前仓库名一项（radio 选中）、夹具模式照旧列 SHELL_RECENT_REPOS、「添加仓库…」两模式都保留禁用（D05、D04）。」
     - 改成：「- shell：TitleBar 仓库菜单——真实模式按宿主给的清单列出全部仓库（current 那项 radio 选中）、「添加仓库…」可点；宿主不可用或清单拿不到时退回只列当前仓库名一项并把「添加仓库…」禁用（不带「第二阶段接入」）；夹具模式照旧列 SHELL_RECENT_REPOS、「添加仓库…」禁用带「第二阶段接入」（D05、D04）。」
   5.2 `PROBE_SHELL`（`:951-1016`）里 `:1002-1015` 的真实模式用例换成两条：
     - a)「真实模式：列出宿主给的仓库、当前项选中，「添加仓库…」可点」：先设 `(window as any).themisHost = { listRepos: async () => ({ ok: true, repos: [{ id: 'live-repo', name: 'live-repo', current: true }, { id: 'other', name: 'other-repo', current: false }] }), switchRepo: async () => ({ ok: true }), addRepo: async () => ({ ok: false, reason: 'cancelled' }) };`，再 `setLiveClientForTests(fakeClient)`，渲染 `TitleBar`（`repoName="live-repo"`），点开菜单，**等清单到达**（等到 `menuitemradio` 变成两项）再断言：两项 `menuitemradio`，文字依次含 `live-repo` 与 `other-repo`，第一项 `aria-checked="true"`、第二项 `aria-checked="false"`；[添加仓库…] 是 `menuitem`、没有 `aria-disabled`、文字里不含「第二阶段接入」。
     - b)「真实模式：宿主不可用时只列当前仓库名一项，「添加仓库…」禁用」：`delete (window as any).themisHost`，`setLiveClientForTests(fakeClient)`，渲染 `TitleBar`（`repoName="live-repo"`），点开菜单，断言：恰好一项 `menuitemradio`、文字含 `live-repo`、`aria-checked="true"`；[添加仓库…] 的 `aria-disabled="true"`、文字里不含「第二阶段接入」。
     - 夹具模式那条用例（`:985-1000`）一字不动。
   5.3 `PROBE_SHELL` 的 `afterEach` 里加一行 `delete (window as any).themisHost;`（现有的 `setConnectionState` / `setLiveClientForTests` 照旧）。
   5.4 `S05`（`:243-255`）、`PROBE_PILLROWS`、探针注册表（`:1154`）与 `PROBE_ORDER` 一律不动。
6. 运行 Validation commands 中与改动相关的检查（前端用例由 T034 门禁的流水线代跑：`npm ci`、`npm test`、`npm run build`、`npm run check:contract`、探针；`desktop/web` 下已装好依赖时也可以单独跑 `npm test`）。
7. 写执行报告；遇到合同未定义的行为，停止并报告。

### 前端测试 `desktop/web/tests/live-repos.test.tsx` 的验收要点（每条至少一条用例）

1. `hostRepos`：没有 `window.themisHost` 时 `hostHasRepoOps()` 为 `false`、`hostListRepos()` 回 `null`；只给了一部分函数时也为 `false`。
2. `hostRepos`：`listRepos` 回 `{ok:true, repos:[{id,name,current,别的键}]}` 时只留 `{id,name,current}`；`id` 不是非空字符串的条目丢掉；`current` 不是 `true` 的一律 `false`；`name` 不是字符串时用 `id`。
3. `hostRepos`：`switchRepo` 抛错 → `{ok:false, reason:'internal'}`；回 `{ok:false, reason:'unknown-repo'}` → 原样；只把 `id` 一个实参转交出去。
4. `hostRepos`：`addRepo` 回 `{ok:true, id:'r2'}` → `{ok:true, id:'r2'}`；回 `{ok:false, reason:'not-git'}` → 原样。
5. 标题栏（真实模式：注入假客户端 + 设 `window.themisHost`）：菜单列出清单里的仓库（顺序照回值）、`current` 那项 `aria-checked="true"`、[添加仓库…] 可点（没有 `aria-disabled`、不含「第二阶段接入」）。
6. 标题栏（真实模式，宿主不可用）：只列 `repoName` 一项 + 一个禁用的 [添加仓库…]（不含「第二阶段接入」）。
7. 标题栏（真实模式，`listRepos` 回 `{ok:false}` 或抛错）：退回同 6 的形状。
8. 确认框：点别的仓库项 → 框的标题是「切换仓库」、正文含「当前仓库的服务会停止，进行中的作业会被取消」、有 [取消] 与 [切换] 两个按钮；点 [取消] → 框关、`switchRepo` 没被调。
9. 切换：点 [切换] → `switchRepo` 恰好被调一次、实参是那个 `id`；回 `{ok:true}` → 框关。
10. 切换失败：回 `{ok:false, reason:'unknown-repo'}` → 框里 `role="alert"` 的文字是 `unknown-repo`、框没关。
11. 切换进行中：[切换] 的文字是「正在切换…」、[取消] 禁用。
12. 添加：点 [添加仓库…] → `addRepo` 恰好被调一次；回 `{ok:true, id:'r2'}` → 重读清单、菜单里出现 `r2`，且因为 `r2` 不是 `current`，再弹一次「切换仓库」确认框。
13. 添加被拒：回 `{ok:false, reason:'not-git'}` → 框开着、`role="alert"` 的文字是 `not-git`。
14. 夹具模式：菜单列 `SHELL_RECENT_REPOS`、[添加仓库…] 禁用带「第二阶段接入」、宿主函数一次都没被调（`window.themisHost` 上放计数器，断言 0）。

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t062_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py -q` · cwd：仓库根 · 超时：3780s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：真实模式的仓库菜单按清单顺序列出全部仓库（`current` 那项 `aria-checked="true"`），[添加仓库…] 可点且不带「第二阶段接入」；证据：G01、R01；目的：用户看得见设置里有哪些仓库、当前是哪个，添加入口不再被「第二阶段接入」挡住。
- D02：宿主不可用或清单拿不到时，菜单退回只列 `repoName` 一项 + 一个禁用的 [添加仓库…]（不带 trailing）；证据：G01、R01；目的：没有宿主能力时界面不空、也不假装能添加。
- D03：切到别的仓库前弹「切换仓库」确认框（标题、正文、[取消]/[切换] 逐字）；点 [取消] 不调 `switchRepo`、什么都不变；证据：G01；目的：切换会停掉当前仓库的服务，必须由用户点头。
- D04：点 [切换] 调 `switchRepo(id)` 恰好一次、期间显示「正在切换…」；失败时框内 `role="alert"` 显示 `reason` 原文、框不关；证据：G01；目的：切换要么真发生、要么把原因留在用户眼前。
- D05：点 [添加仓库…] 调 `addRepo` 恰好一次；成功后重读清单，新 `id` 不是当前仓库时再弹一次确认框；被拒（`not-git` / `no-agent` 等）时框内 `role="alert"` 显示 `reason` 原文；证据：G01；目的：新加的仓库不会悄悄成为当前仓库，拒绝的原因看得见。
- D06：`hostRepos.ts` 是 `themisHost` 的唯一读取点，不 `declare global`、不 import api；新文件与改动文件里没有系统对话框 / 系统通知 / `openExternal` / `showItemInFolder` / `ipcMain.on` / `ipcRenderer.send` / T007 注入词 / `role="status"` / 内联 style / 十六进制颜色；证据：G01、R01、review；目的：前端的取数只有一个入口，静态守卫不误红。
- D07：夹具模式的菜单与 `addRepoItem` 字面量逐字不变（T034 `S05`、T006 夹具断言照旧绿）；T034 `PROBE_SHELL` 的真实模式用例按合同改写、其余照旧；证据：R01；目的：夹具演示与旧断言不被本片推翻。
- D08：所有修改都在允许集合内；证据：scope。
- D09：没有删除、跳过或弱化既有测试；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `host.js` 三个函数的形状与本合同的写法不同、`TitleBar.tsx` 的夹具分支已经不是合同写的样子）。
- 必须修改允许范围之外的文件才能继续。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 2
- max_wall_seconds_per_attempt: 3000
- max_wall_seconds_total: 6000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读基线与事实核对 20 分钟；实现（新模块 + 标题栏）60 分钟；补前端测试与 T034 改法 45 分钟；跑检查与写报告 25 分钟；合计约 150 分钟（单次时限 50 分钟，最多 2 次 attempt）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不碰 `desktop/shell/**`（外壳侧归 T064）；不碰 `tests/test_gate_t062_*.py`（本片的门禁由门禁端写）。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261119T201032576734Z-owner-d53d96：

> 答复 T062 的拆片（记为站主决定）：同意规划第 9 节拆成两片，分法如下。
>
> 1. **外壳侧另立 T064**（20:10Z 已登记，`--after T061`）。规划第 2、3 节，第 4 节的单实例、宿主接口三个新函数、shellapi、选目录父窗口，第 5 节第 1–6 步，第 6 节外壳侧的门禁，都已由我转写进 T064 的任务书。T064 不用等 T063：它只改 desktop/shell，不碰前端。
> 2. **T062 只做前端侧**，即规划第 4 节“前端”和第 5 节第 7–10 步：
>    - 新文件 `live/hostRepos.ts`；
>    - TitleBar 真实模式的菜单与回退；
>    - 「切换仓库」确认框，以及切换、添加的交互；
>    - 前端测试，T034 p6 的改法。
>    - T062 不碰 desktop/shell。
> 3. **T062 的合同端等 T061、T063、T064 都结项**再开工，我已经补了 `task after --on T064`。宿主函数的名字、返回形状、错误码以 T064 落地后的代码为准，规划报告里的写法只作参考，对不上就写进合同的事实一节。
> 4. 真窗口冒烟在 T062 落地之后由我来做，照任务书「验收要看的」。
