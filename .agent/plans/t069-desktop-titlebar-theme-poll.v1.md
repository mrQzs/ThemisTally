# TASK: t069-desktop-titlebar-theme-poll

<!-- T069：两处各几行的小缺口合成一片。
     ① 标题栏的主题触发钮显示**实际生效**的暗/亮（设计交接 handoff.md:217 的口径），偏好是跟随系统时按
        (prefers-color-scheme: light) 解析并订阅变化。
     ② 日志检索的作业轮询：GET 回 200 但正文不是作业对象时按失败收尾（交固定失败信封，不再查）。
     规划报告在旧基线 cd5e13de 上写成；本合同的行号与事实全部在新基线 bafb0a8e6 上重核过（差异见「Repository facts」）。 -->

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 409f37234680fe9b402aaf577963e49e28baa6b9
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
标题栏主题触发钮的名称、提示与图标改成显示**实际生效**的主题：实际生效是暗时显示「主题：暗」+ MoonIcon，是亮时显示「主题：亮」+ SunIcon；偏好是跟随系统时按 `(prefers-color-scheme: light)` 是否成立解析（与 tokens.css:157-159 同一判据），并在系统亮暗切换时跟着变，偏好改成暗/亮或组件卸载时退订。日志检索的作业轮询（`pollJob`）收到 HTTP 200 但正文不是作业对象（非 null 的对象、且 state 是字符串）时，立即交回固定失败信封「ERROR: 检索作业的查询回应不合法」并停止，不再发第二次查询。

## Non-goals
- 设置页的主题显示不动（仍按所选偏好显示）；标题栏的其它按钮不动；菜单三项（跟随系统 / 亮 / 暗）与单选勾仍按**偏好**，不按实际生效值。
- `applyTheme` 的写法不动（它仍是唯一写 `data-theme` 的地方）；`desktop/web/src/shell/theme.ts`、`desktop/web/src/App.tsx`、`desktop/web/src/icons/frame.tsx`、`desktop/web/src/styles/tokens.css`、`desktop/web/vite.config.ts` 一个字不改。
- `MonitorIcon` 留在 `desktop/web/src/icons/frame.tsx`（该文件一个字不改），只是标题栏不再引用它。
- 检索的取消、分页、次数上限不动；非 200 立即停、终态交回信封、`state` 不是四个终态之一就 1000 毫秒后再查，这些路径一律照旧。
- 不改 `desktop/shell/**`（外壳）、不新增或升级依赖、不碰 `package.json` 与锁文件。
- 不退役任何既有门禁断言与过渡用例；`tests/test_gate_t069_*.py`（本片新门禁）由门禁端写，执行端不许碰。
- 不动 `desktop/web/src/shellpages/**` 与 `desktop/web/tests/shellpages-*`。

## Repository facts

### 入口（行号取自基线 bafb0a8e6）
- `desktop/web/src/shell/TitleBar.tsx`（本片要改）：
  - `:7` `import { FolderOpenIcon, FolderPlusIcon, MoonIcon, SunIcon, MonitorIcon } from '../icons/frame';` —— 本片从这一行的引入里去掉 `MonitorIcon`（其余四个图标不动）。
  - `:81-85` `themeItems`：三个 radio（id 依次 `system` / `light` / `dark`，label 依次「跟随系统」「亮」「暗」，`checked: theme === '…'`）—— **按偏好**，本片不改。
  - `:87` `const themeLabel = theme === 'dark' ? '暗' : theme === 'light' ? '亮' : '跟随系统';`
  - `:88-95` `themeIcon`：暗 → `<MoonIcon width={16} height={16} />`，亮 → `<SunIcon width={16} height={16} />`，否则 → `<MonitorIcon width={16} height={16} />`。
  - `:178-181` 主题菜单：`<ShellMenu label="主题" align="right" items={themeItems} onSelect={(id) => onThemeChange(id as ThemePref)}>` 包 `<IconButton size="sm" label={`主题：${themeLabel}`} icon={themeIcon} {...trigger} />`。
  - `IconButton`（`desktop/web/src/components/IconButton.tsx:18-24`）：`aria-label` 取 `label`，`Tooltip content={tooltip ?? label}` —— **提示文字缺省就是 label**，所以只要改 label，名称与提示一起变。
- `desktop/web/src/shell/theme.ts`（禁改）：`:4` `export type ThemePref = 'dark' | 'light' | 'system';`；`:7` `export function applyTheme(pref: ThemePref)` —— 暗去掉 `data-theme`，亮写 `light`，跟随系统写 `system`。
- `desktop/web/src/styles/tokens.css:157-159`：`/* 跟随系统：写 data-theme="system" 时，系统为亮色就用亮色 */` + `@media (prefers-color-scheme: light) { :root[data-theme="system"] { … } }` —— 跟随系统时「系统是亮就用亮色，否则用缺省的暗色」，与本片的解析判据一致。
- `desktop/web/src/pages/readonly2/common-readers.ts`（本片要改）：
  - `:83-85` `terminalMessage(state)`：四句固定文案（`ERROR: 检索作业失败` / `ERROR: 检索作业已取消` / `ERROR: 检索作业超时` / `ERROR: 检索作业没有交回结果`），逐字保留。
  - `:86-87` 轮询的两行注释（「不设次数上限（服务的 180 秒时限保证作业会到终态）」、「查询不是 200 一律立即停」）。
  - `:88` `function pollJob(client, path, command)`；`:92-95` 非 200 分支（`resolve(failureEnvelope(command, replyMessages(reply.status, reply.body)))` 后 return）；`:96` `const job = reply.body as { state?: unknown; envelope?: unknown };`；`:97` `const state = String(job.state);`（本片要改的那一句）；`:98-101` 非终态 → `setTimeout(query, 1000)`；`:102-104` 终态 → 交回 `job.envelope`（合法信封）或 `failureEnvelope(command, [terminalMessage(state)])`；`:107` `setTimeout(query, 1000)`（首次查询）。
  - `failureEnvelope`（`:77-80`）产出的信封形状固定：`{ ok: false, exit_code: null, data: null, output: [], messages, command, elapsed_ms: 0 }`。
- `desktop/web/tests/shell-titlebar.test.tsx`（本片要改）：`:61` it 标题「触发钮名称随偏好变；Esc 后焦点回触发钮」；`:69` `rerender(<TitleBar theme="system" … />)`；`:70` `expect(getByLabelText('主题：跟随系统')).toBeTruthy();`。
- `desktop/web/tests/live-readers.test.ts`（本片要改）：`:59-62` 辅助 `envelopeOf(messages)`（造一个没有 `state` 键的信封）与 `jobOf(state, envelope, id)`；`:66-68` `drain()`；`:238` `describe('searchLogs 真实模式：建作业与查询的报错')`；`:272-292` 「查询回 404：报错信封带「ERROR: 没有这个作业」，之后不再查」—— 本片的两条新用例照它的写法来。

### 门禁与既有测试（钉住本片不许碰的地方）
- `tests/test_gate_t006_baseline.py`：
  - `:119` `ICON_NAMES = ("FolderOpenIcon", "FolderPlusIcon", "MoonIcon", "SunIcon", "MonitorIcon", "RefreshCwIcon")` —— 只在 `:3420` 的 `test_d02_logo_and_frame_icons_static`（`:3446-3450`）里用，查的是 `icons/frame.tsx` 的**导出名**（`exported_names`），**不是** TitleBar 的引用。所以 MonitorIcon 留在 frame.tsx、frame.tsx 一个字不改。
  - `:1440`（探针 PROBE_TITLEBAR 的 D05 用例内）`{ pick: '跟随系统', theme: 'system', label: '主题：跟随系统', checked: 0 },` —— 本片要推翻。
  - `:1561`（同文件 S3 用例内）`for (const [pick, name] of [['亮', 'sun'], ['跟随系统', 'monitor']]) {` —— 本片要推翻。
  - `:3353-3362` `new_source_files()`：`src/api.ts`、`src/App.tsx`、`src/icons/frame.tsx` + 递归 `src/mock/**`、`src/shell/**`、`src/pages/**` 的 `.ts/.tsx` + 三个 showcase 文件 —— **新增的 `src/shell/useResolvedTheme.ts` 会被它扫到**。
  - `:3365-3375` `test_d14_new_sources_guards`：对 `new_source_files()` 每个文件做 `source_rule_problems(label, text)`（`:317-326`：剥注释后整词匹配 `role=status` 与 `matchMedia`/`scrollIntoView`/`ResizeObserver`/`IntersectionObserver`）与 `w4_literal_problems`；问题文案形状是 `f"{label}：不能用 {name}"`（label = 相对 `desktop/web` 的 POSIX 路径，例如 `src/shell/useResolvedTheme.ts`）。
  - `:3406-3417` `test_d14_new_tests_not_skipped`：`desktop/web/tests/shell-*.test.ts(x)` 里不许 skip/only/todo，至少有一个 `it(` —— 本片新增的测试文件若以 `shell-` 开头就受它约束。
  - `:3457-3476` `test_d06_theme_single_writer`：`applyTheme` 是唯一写 `data-theme` 的地方 —— **`new_source_files()` 里除 `theme.ts` 外的文件剥注释后不许出现 `data-theme`**（连注释里也不许）。
  - `:3953-3956` `test_d05_probe_theme` 的 docstring、`:3959-3962` `test_d02_probe_logo_and_icons` 的 docstring：现写「触发钮名称随偏好变」「主题三态图标」—— 本片要把口径改成「随实际生效的主题变」「主题图标（暗/亮两态，跟随系统按实际生效的那一个）」。
  - `:4239` 门禁自检 `assert source_rule_problems("f", "x.matchMedia('q')")` —— **`source_rule_problems` 本身不许改**（它还得报 matchMedia）。
  - 探针分组计数走 `assert_probe_group`（`:3250`），它比的是源码里该分组的用例**条数**；只改期望值不影响计数。
- `tests/test_gate_t012_baseline.py`：
  - `:76-83` `SHELLPAGES_FILES`、`:97` `FORBIDDEN_CALLS` —— T012 的静态扫描只管 `src/shellpages/**`，不管 `src/shell/**`。
  - `:3030` `PROBE_APP = PRELUDE + r"""…"""`（探针里的 TypeScript 源码是一段字符串），`:3037-3038` 探针里的 `themeTrigger()` 辅助。
  - `:3071` D08 用例「在设置页选亮：标题栏触发钮变「主题：亮」…；在标题栏选跟随系统：设置页分段跟着变、不再调 saveSettings」，`:3088` `expect(themeTrigger().getAttribute('aria-label')).toBe('主题：跟随系统');` —— 本片要推翻。
  - `:3804` `def test_transitional_d08_theme_sync_through_app(pipeline)` —— `:3088` 属于这条**过渡**用例；本片只改期望值，**不退役这条用例**（它的退役条件是「接真实外壳那一片」，与本片无关）。
- `tests/test_gate_t059_baseline.py`（`common-readers.ts` 的写法钉死）：
  - `:91` `FORBIDDEN_CALLS = ("matchMedia", "scrollIntoView", "ResizeObserver", "IntersectionObserver")`；`:81` `NETWORK_RE`；`:85-87` `FORBIDDEN_WORDS` / `BAD_ENTRY_FRAGMENTS`。
  - `:211-293` `test_s01_common_readers_real_branch`：**export 语句恰好两个**（`export { getHistoryEntry, getPlugin } from '../../api';` 与 `export function searchLogs(`，逐字）、转出语句的前一条语句以分号结尾、四句固定文案逐字在、setTimeout 链（不用 setInterval）与 `1000`、四个终态字面量在、**全文（含注释）避开禁字与井号十六进制与颜色函数**、对 `../../api` 只许 `import type`。
  - `:310-324` `test_s03_live_readers_test_updated`：`live-readers.test.ts` 的记号（`searchLogs`、`/api/v1/jobs`、四句文案里的三句等）要在、不能有 skip/only/todo —— 本片只**追加**用例，不影响它。
- `tests/test_gate_t063_baseline.py:225-243`：`src/shell/theme.ts` 剥注释后不许出现 `matchMedia`（与 `classList|className|.style|document.body|localStorage|sessionStorage` 一起）—— 所以解析**不能**写进 theme.ts。
- `tests/test_gate_t034_baseline.py:242-256`（S05 TitleBar 记号）与 `tests/test_gate_t062_baseline.py:195-225`（S02 TitleBar 接线记号：`../live/hostRepos`、`hostListRepos`/`hostSwitchRepo`/`hostAddRepo`、`repo:` 前缀、`aria-expanded`、`Dialog`、「切换仓库」等文案、`SHELL_RECENT_REPOS`/`第二阶段接入`/`useShellConnection()` 保留、`disabled: true`）：本片改主题段与图标引入，**不碰**这些记号，它们照旧成立。T062 的探针（`:523`）用 `theme="dark"` 渲染 TitleBar，不受影响。
- `desktop/web` 包内静态测试（`cleanup2-static.test.ts`、`page-static.test.ts`、`readonly2-static.test.ts`、`tasks-static.test.ts`、`shellpages-static.test.ts`、`evidence-static.test.ts`、`diff-static.test.ts`、`cleanup1-static.test.ts`）的扫描范围是 `src/components`、`src/pages`、`src/shellpages`、`src/icons` 等清单，**不含 `src/shell`** —— 新增的 `src/shell/useResolvedTheme.ts` 不受它们约束（只受 T006 D14 约束）。

### 工具链与锁文件
- `desktop/web/package.json`：`test` = `vitest run`；`build` = `tsc --noEmit && vite build`（**含类型检查**）；`typecheck` = `tsc --noEmit`；`check:contract` = `node scripts/token-contract.mjs`。开发依赖：`vitest 2.1.8`、`jsdom 25.0.1`、`typescript 5.6.3`、`vite 5.4.11`；运行依赖 `react 18.3.1` / `react-dom 18.3.1`。
- `desktop/web/vite.config.ts`：`test.environment = 'jsdom'`，include `src/**`、`tests/**`、`gate-probe/**` 的 `*.test.{ts,tsx}`；**没有 setupFiles**，也不许加（它在 T032 `test_transitional_s09_baseline_files_untouched` 的冻结清单里）。
- `desktop/web/package-lock.json` 存在；本片 `dependency_changes: forbidden`，不改 `package.json` 与锁文件。

### 仓库外事实（内核已核实，合同按事实写）
- jsdom 25.0.1 **没有实现** `window.matchMedia`。
- vitest 2.1.8 的 jsdom 环境把 `window` 设成全局对象，并给 `matchMedia` 定义了可配置的 getter/setter：没被赋值时取 jsdom 窗口上的 `matchMedia`（值为 `undefined`），赋值后返回赋的值。所以 `'matchMedia' in window` 为真但**不能调用** → 判断必须写 `typeof window.matchMedia === 'function'`。
- react 18.3.1 导出 `useSyncExternalStore`（解析钩子可以用它订阅媒体查询）。
- vitest 2.1.8 的 `vi.stubGlobal(name, value)` 会保存 `globalThis` 上该属性的原描述符并改写成普通数据属性，`vi.unstubAllGlobals()` 原样还原 → 测试里装假 matchMedia 用 `vi.stubGlobal('matchMedia', fake)` + `afterEach` 里 `vi.unstubAllGlobals()` 即可（不碰 `vite.config.ts`）。
- 现有包内测试与门禁探针**都没有**给 matchMedia 打桩（全仓 grep 只有禁字清单），所以在 jsdom 里跟随系统一律按暗解析。

### 基线核对：规划报告（cd5e13de）与新基线（bafb0a8e6）的差异
| 规划报告写的 | 新基线实际 | 合同按哪个写 |
|---|---|---|
| TitleBar 第 6 行是 frame 图标引入 | 第 **7** 行（`:7`） | :7 |
| TitleBar 主题段 `:50-64`、`:87-91` | `:81-95`（themeItems `:81-85`、themeLabel `:87`、themeIcon `:88-95`） | :81-95 |
| T062 未落地 | 已落地：TitleBar 已有「仓库」菜单；新增 `tests/test_gate_t062_baseline.py` 与 `desktop/web/tests/live-repos.test.tsx` | T062 的门禁与基准一并纳入检查；T062 的断言一条不许被本片推翻 |
| T006 `:1440` / `:1561` / D14 `:3365-3375` | 行号一致 | 一致 |
| T012 `:3088` | 一致 | 一致 |
| `shell-titlebar.test.tsx:70` | 一致（it 标题在 `:61`） | 一致 |
| `common-readers.ts` pollJob `:86-109` | `:88-109`（`String(job.state)` 在 `:97`） | :88-109 |

### 基线检查
本回合逐条读了上面列出的源码、测试与门禁文件（行号见上），核对了要推翻的断言的原文与所在用例/分组；全套检查在基线上的结果由内核在执行之前跑过并记入「基线检查记录」，执行端不必再跑一遍。

## Scope
- allowed_modified_files:
  - desktop/web/src/shell/TitleBar.tsx
  - desktop/web/src/pages/readonly2/common-readers.ts
  - desktop/web/tests/shell-titlebar.test.tsx
  - desktop/web/tests/live-readers.test.ts
  - tests/test_gate_t006_baseline.py
  - tests/test_gate_t012_baseline.py
- allowed_new_files:
  - desktop/web/src/shell/useResolvedTheme.ts
  - desktop/web/tests/shell-resolved-theme.test.tsx
- allowed_deleted_files: 无
- forbidden_paths: tests/test_gate_t069_*.py, desktop/web/src/shell/theme.ts, desktop/web/src/App.tsx, desktop/web/src/icons/frame.tsx, desktop/web/src/styles/tokens.css, desktop/web/vite.config.ts, desktop/web/src/shellpages/**, desktop/web/tests/shellpages-*, desktop/web/tests/cleanup2-*, desktop/shell/**, desktop/web/package.json, desktop/web/package-lock.json
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- `desktop/web/tests/` 下除上面两个新文件与 `shell-titlebar.test.tsx`、`live-readers.test.ts` 以外的既有测试文件一个都不许改；`tests/` 下除 `test_gate_t006_baseline.py`、`test_gate_t012_baseline.py` 以外的既有门禁文件一个都不许改（门禁端另写本片自己的基准）。

## Behavior contract

### 正常输入
- **实际生效主题的判定**（新文件 `desktop/web/src/shell/useResolvedTheme.ts` 负责，路径固定，不许改名——T006 D14 的豁免按这个相对路径逐字匹配）：
  - 偏好是 `'dark'` → 实际生效 **暗**；偏好是 `'light'` → 实际生效 **亮**；偏好是 `'system'` → 查媒体查询 `(prefers-color-scheme: light)`：`matches` 为真 → **亮**，否则 → **暗**。
  - 判定「有没有可用的 matchMedia」必须写成 `typeof window.matchMedia === 'function'`（**不许**写 `'matchMedia' in window`：vitest 的 jsdom 环境给 window 定义了值为 `undefined` 的 getter，那样判会误判成「有」）。调用 matchMedia 抛错时按**暗**处理，不把异常抛给调用方。
  - 订阅：偏好是 `'system'` 且 matchMedia 可用时，在媒体查询上 `addEventListener('change', …)`；偏好改成 `'dark'`/`'light'`、或组件卸载时 `removeEventListener('change', …)`。偏好不是 `'system'` 时**一次都不订阅**（不 add、不 remove）。
  - 媒体查询对象上没有 `addEventListener`/`removeEventListener`（老式 API）时按「不可用」处理：按暗、不订阅、不抛错。
  - 切到跟随系统的那一帧就要读到当时的 `matches`（不许有过时的一帧）；订阅函数与快照函数按偏好缓存（例如 `useCallback`/`useMemo` 依赖 `[pref]`），不许每次渲染都重新订阅。
  - 推荐用 react 18.3.1 的 `useSyncExternalStore`（订阅函数、`getSnapshot`、`getServerSnapshot` 三个都要给）。用 `useState`+`useEffect` 也行，但首帧不许过时。
  - 该文件里**不许**出现 `data-theme`（连注释里也不许：T006 D06 剥注释后扫 `new_source_files()`）、不许碰 `document.documentElement`、不许写存储、不许出现 `matchMedia` 以外的另外三个禁用接口（`scrollIntoView`/`ResizeObserver`/`IntersectionObserver`）与 `role="status"`、不许写十六进制颜色与颜色函数名。
- **标题栏触发钮**（`TitleBar.tsx`）：
  - `:7` 的引入去掉 `MonitorIcon`（其余四个图标照旧）；文件里不再引用 `MonitorIcon`。
  - 触发钮的 `label` 改成 `主题：${实际生效是暗 ? '暗' : '亮'}`，图标按实际生效取：暗 → `<MoonIcon width={16} height={16} />`，亮 → `<SunIcon width={16} height={16} />`。
  - 提示文字（Tooltip）随 label 变（`IconButton` 缺省用 label 当提示内容），不另传 `tooltip`。
  - 菜单三项与单选勾**仍按偏好**：偏好是跟随系统时菜单里带勾的仍是「跟随系统」。
  - `TitleBar.tsx` 里**不许**出现 `matchMedia`（解析在钩子里），也不许出现 `data-theme`。
  - `TitleBar` 的 props（`theme`/`onThemeChange`/`repoName`）与 `App.tsx` 的调用一个字不改。
- **pollJob**（`common-readers.ts`）：
  - 200 的正文先判是不是作业对象：`typeof body === 'object' && body !== null && typeof body.state === 'string'`。
  - 不是 → 立即 `resolve(failureEnvelope(command, ['ERROR: 检索作业的查询回应不合法']))` 并 `return`（不再排下一次查询；Promise 立刻兑现，不挂住）。
  - 是 → `state` 直接用那个字符串（不再 `String(...)`）；不是四个终态之一 → 1000 毫秒后再查（照旧）；是终态 → 交回 `job.envelope`（合法信封）或 `failureEnvelope(command, [terminalMessage(state)])`（四句旧文案逐字不动）。
  - 新文案逐字是 `ERROR: 检索作业的查询回应不合法`；写成模块内的常量（**不导出**），`export` 语句仍恰好两个（`export { getHistoryEntry, getPlugin } from '../../api';` 与 `export function searchLogs(`）。
  - 非 200 立即停、拿到回应就 reject 的路径照旧；不设次数上限（`:86` 那句注释仍成立，可补半句「正文不是作业对象也立即停」）。

### 边界输入
- 没有可调用的 matchMedia（jsdom 默认）：跟随系统显示「主题：暗」+ MoonIcon，**不抛错**。
- matchMedia 返回 `matches === false`：跟随系统按暗；`matches === true`：按亮。
- 系统在亮暗之间切换：跟随系统时触发钮名称与图标跟着变（订阅生效）。
- 偏好从跟随系统改成暗/亮：退订；显示按偏好（暗 → 「主题：暗」+ MoonIcon，亮 → 「主题：亮」+ SunIcon），与系统当前是亮是暗无关。
- 组件卸载：退订，之后系统再变不再更新（不报「setState on unmounted」之类的错）。
- 偏好一开始就是暗/亮：全程不订阅媒体查询。
- pollJob 的正文是 `null` → 不合法 → 失败收尾；正文是数组（`typeof` 是 object 但没有 `state` 键）→ 不合法；正文的 `state` 不是字符串（例如数字 `5`）→ 不合法；正文的 `state` 是未知字符串（例如 `'queued'`）→ **照旧** 1000 毫秒后再查；正文是合法作业对象但 `envelope` 不合法 → 照旧 `terminalMessage(state)` 的四句之一。

### 错误与重试
- 解析钩子不抛错：matchMedia 不可用或抛错一律按暗。
- pollJob 里「正文不合法」不是服务错误，是终态失败：立即交回固定失败信封，不重试、不再查询；其余路径的重试节奏（1000 毫秒一次、无次数上限）不变。
- 两条新包内用例在旧实现上的失败形态不是断言失败：正文为 `null` 时旧代码在 `String(job.state)` 抛 TypeError，外层 Promise 永不兑现（表现为超时）并伴随未处理的 rejection；正文是对象但没有 `state` 时旧代码每秒继续查，第二条查询拿不到回应而 reject。写用例时按新行为断言，不要依赖旧实现的错误形态。

### 并发、取消与状态变化
- 解析钩子的订阅跟随当前偏好：偏好变化时先退订旧的再订新的（React 订阅切换的既有语义），不存在两套订阅并存。
- pollJob 没有取消（既有行为不变），也没有次数上限。

### 兼容性
- **本片推翻的旧断言（逐处写死「现在的值 → 目标值」）**：
  1. `tests/test_gate_t006_baseline.py:1440`：`{ pick: '跟随系统', theme: 'system', label: '主题：跟随系统', checked: 0 },` → `{ pick: '跟随系统', theme: 'system', label: '主题：暗', checked: 0 },`（其余三个字段不动；`checked: 0` 仍指菜单里第一项「跟随系统」带勾）。
  2. `tests/test_gate_t006_baseline.py:1561`：`for (const [pick, name] of [['亮', 'sun'], ['跟随系统', 'monitor']]) {` → `for (const [pick, name] of [['亮', 'sun'], ['跟随系统', 'moon']]) {`（jsdom 没有 matchMedia，跟随系统解析成暗 → 月亮图标；`'moon'` 是该探针里已有的形状名，`:1557` 就用它）。
  3. `tests/test_gate_t006_baseline.py:3365-3375`（`test_d14_new_sources_guards`）：给 `src/shell/useResolvedTheme.ts` 这**一个**文件豁免恰好一条「不能用 matchMedia」，其余守卫（`role=status`、另外三个禁用接口、W4 的十六进制与颜色函数）照旧；`source_rule_problems`（`:317-326`）本身**不改**（`:4239` 的自检还要它报 matchMedia）。docstring 里注明这是站主 2026-11-20 为 T069 放开的（跟随系统时按 `prefers-color-scheme` 解析实际主题，只有这一个文件可以用 matchMedia）。
  4. `tests/test_gate_t012_baseline.py:3088`：`expect(themeTrigger().getAttribute('aria-label')).toBe('主题：跟随系统');` → `expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');`（同一条用例的其余断言不动；`test_transitional_d08_theme_sync_through_app` **不退役**、不改用例结构）。
  5. `desktop/web/tests/shell-titlebar.test.tsx:70`：`expect(getByLabelText('主题：跟随系统')).toBeTruthy();` → `expect(getByLabelText('主题：暗')).toBeTruthy();`；`:61` 的 it 标题「触发钮名称随偏好变；Esc 后焦点回触发钮」→「触发钮名称随实际生效的主题变；Esc 后焦点回触发钮」。
  6. `tests/test_gate_t006_baseline.py:3953-3956` 与 `:3959-3962` 两条 docstring 的措辞改成新口径（随实际生效的主题变 / 主题图标暗亮两态，跟随系统按实际生效的那一个）；只改说明文字，断言逻辑不动。
- **不受影响的旧门禁与旧测试**：`tests/test_gate_t006_baseline.py` 的 `ICON_NAMES`（查的是 `icons/frame.tsx` 的导出，MonitorIcon 留着）、D06（theme.ts 是唯一写 `data-theme` 的地方）、D14 的其余守卫与 `test_d14_new_tests_not_skipped`、S3 图标分组里 `'moon'`/`'sun'` 的形状名；`tests/test_gate_t012_baseline.py` 的其余过渡断言与 `SHELLPAGES_FILES` 扫描；`tests/test_gate_t059_baseline.py` 的 S01/S02/S03；`tests/test_gate_t063_baseline.py`（theme.ts 禁 matchMedia、探针只用暗/亮）；`tests/test_gate_t034_baseline.py` 的 S05；`tests/test_gate_t062_baseline.py` 的 S02/S03 与它的探针；`tests/test_gate_t032_baseline.py` 的冻结清单（`vite.config.ts`、七份 `shellpages-*` 测试等）；`desktop/web/tests/appearance-app.test.tsx`（只用暗/亮）、`shell-app.test.tsx`（只看 `data-theme`）、`shellpages-app.test.tsx`（只看暗/亮）。
- **取代关系**：`.agent/plans/t006-desktop-shell.v2.md:178` 与 `:197` 里「触发钮名称与提示随偏好（主题：暗/主题：亮/主题：跟随系统），不按实际明暗（不用 matchMedia）」由本片的设计取代（那两行是已派遣的旧合同，不改文件，只在此写明取代关系）。
- `desktop/web/src/icons/frame.tsx` 的 `MonitorIcon` 导出保留（不再被标题栏引用，但门禁仍查它的导出）。

## Steps
1. 读 Repository facts 里列的文件，确认 TitleBar 的主题段（`:81-95`）、common-readers 的 pollJob（`:88-109`）、T006 的三处（`:1440`/`:1561`/`:3365-3375`）、T012 的 `:3088`、`shell-titlebar.test.tsx:61/:70` 的现状与本节一致；不一致就停下并报告。
2. **新增 `desktop/web/src/shell/useResolvedTheme.ts`**：按 Behavior contract 的判定与订阅规则写（`typeof window.matchMedia === 'function'` 判可用；`(prefers-color-scheme: light)` 的 `matches` 判定；偏好是跟随系统才订阅；退订在偏好变化与卸载时；订阅与快照函数按偏好缓存；首帧不过时）。文件里不许出现 `data-theme`、不许出现另外三个禁用接口、`role="status"`、十六进制颜色与颜色函数名。
3. **改 `desktop/web/src/shell/TitleBar.tsx`**：`:7` 的引入去掉 `MonitorIcon`；`themeLabel`/`themeIcon` 改成按钩子给出的实际生效主题取（暗 → 「暗」+ MoonIcon，亮 → 「亮」+ SunIcon）；触发钮的 `label` 仍是 `主题：${…}`；`themeItems`（`:81-85`）与菜单的单选勾一个字不改；文件里不出现 `matchMedia`。
4. **改 `tests/test_gate_t006_baseline.py`**：按「兼容性」逐处写死改 `:1440`、`:1561`、D14 的豁免（只对 `src/shell/useResolvedTheme.ts` 滤掉恰好一条「不能用 matchMedia」）与两条 docstring 的措辞；`source_rule_problems` 与其它用例一个字不动。
5. **改 `tests/test_gate_t012_baseline.py:3088`**：期望值改成 `'主题：暗'`；用例其余部分与 `test_transitional_d08_theme_sync_through_app` 的结构一个字不动。
6. **改 `desktop/web/tests/shell-titlebar.test.tsx`**：`:70` 的期望改成 `getByLabelText('主题：暗')`；`:61` 的 it 标题改成「触发钮名称随实际生效的主题变；Esc 后焦点回触发钮」。
7. **改 `desktop/web/src/pages/readonly2/common-readers.ts`**：在非 200 分支之后、`state` 取值之前判正文是不是作业对象；不是就 resolve 固定失败信封「ERROR: 检索作业的查询回应不合法」并 return；`state` 直接用字符串；新文案写成模块内常量（不导出）；四句旧文案、两个 export、1000 与 setTimeout 链、夹具分支一个字不动；注释可补半句但要避开 T059 的禁字表。
8. **新增 `desktop/web/tests/shell-resolved-theme.test.tsx`**：在文件内装假 matchMedia（`vi.stubGlobal('matchMedia', fake)`，`afterEach` 里 `vi.unstubAllGlobals()` 还原），假对象要能改 `matches`、记录 add/removeEventListener 的调用；至少覆盖六种情况：跟随系统+系统亮（名称「主题：亮」、图标是 SunIcon、菜单里打勾的仍是「跟随系统」）、跟随系统+系统暗（「主题：暗」+ MoonIcon）、系统在亮暗之间切换时名称跟着变、偏好从跟随系统 rerender 成暗/亮时退订（listener 数归零）且显示按偏好、卸载时退订、没有 matchMedia 时跟随系统按暗且不抛错。文件名以 `shell-` 开头 → 受 T006 `test_d14_new_tests_not_skipped` 约束：不许 skip/only/todo，至少一个 `it(`。
9. **在 `desktop/web/tests/live-readers.test.ts` 的 `describe('searchLogs 真实模式：建作业与查询的报错')`（`:238`）里追加两条用例**，照 `:272-292` 的 404 用例写法：建作业 201；查询回 200 且正文分别是 `null` 与「没有 state 的对象」（例如 `envelopeOf(['ERROR: 服务返回 HTTP 200'])`）；两条都要 `drain()`、推进 1000 毫秒后拿到整个信封逐字相等（`ok: false`、`exit_code: null`、`data: null`、`output: []`、`messages: ['ERROR: 检索作业的查询回应不合法']`、`command` 是 searchCommand 的数组、`elapsed_ms: 0`），再推进 5000 毫秒后 `getRaw.length` 仍为 1、`getTimerCount()` 为 0。（可再加一条 `state` 不是字符串的用例。）不许改动该文件里既有用例。
10. 运行 Validation commands 里与改动相关的检查（V01、V02、V03；G01 与 R01 若单次时限内跑不完，在执行报告里写明跑过哪些、剩哪些），记录命令与结果。
11. 写执行报告；遇到合同未定义的行为，停止并报告。报告里没有内容的字段写空数组（例如 `contract_conflicts`、`interpretations`），不要留空字符串或「无」。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。变异检查（故意改坏实现）由验收端在固定候选上做，执行端不要自己做。

- V01（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`（`build` = `tsc --noEmit && vite build`，同时是类型检查）
- V03（必要）：`python -m pytest tests/test_gate_t006_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t062_baseline.py -q` · cwd：仓库根 · 超时：3600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t069_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py -q` · cwd：仓库根 · 超时：3960s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：标题栏触发钮的名称、提示与图标显示**实际生效**的主题（暗 → 「主题：暗」+ MoonIcon，亮 → 「主题：亮」+ SunIcon），菜单三项与单选勾仍按偏好（跟随系统时带勾的仍是「跟随系统」）；证据：V01、V03；目的：设计交接 handoff.md:217 定的是显示实际生效的那一个，偏好只是「怎么决定的」。
- D02：偏好是跟随系统时按 `(prefers-color-scheme: light)` 解析并订阅其变化；偏好改成暗/亮或组件卸载时退订；偏好不是跟随系统时一次都不订阅；没有可调用的 matchMedia 时按暗、不抛错；证据：V01；目的：系统切换时按钮要跟着变，退订要干净，否则会漏更新或泄漏监听。
- D03：`matchMedia` 只出现在新增的 `desktop/web/src/shell/useResolvedTheme.ts` 一个文件里；`theme.ts`、`TitleBar.tsx`、`App.tsx`、`icons/frame.tsx`、`tokens.css` 一个字不改；T006 的 D14 只对那一个文件豁免「不能用 matchMedia」一条，其余守卫（`role=status`、另外三个禁用接口、W4）照旧；证据：V03、G01；目的：本片只放开一处窄口子，别顺手把整个守卫拆了。
- D04：pollJob 收到 200 但正文不是作业对象（非 null 对象且 state 是字符串）时，立即交回固定失败信封「ERROR: 检索作业的查询回应不合法」并停止（Promise 兑现、计时器归零、不再发第二次查询）；其余路径不变（非 200 立即停、未知 state 1000 毫秒后再查、终态交回信封或四句旧文案）；证据：V01、V03；目的：这两处是「日志页停在正在检索…」和「每秒一直查」的根因。
- D05：`common-readers.ts` 的 `export` 仍恰好两个、四句旧文案逐字保留、setTimeout 链与 1000 不变、全文避开 T059 的禁字（连注释）；证据：V03；目的：新文案与新注释不能把既有门禁的写法钉死碰坏。
- D06：包内测试全绿（`npm test`）且类型检查与构建通过（`npm run build`）；证据：V01、V02；目的：钩子的类型与订阅写法要真的能编译、真的能跑。
- D07：被本片推翻的旧断言逐处按「兼容性」一节改到位（T006 `:1440`、`:1561`、D14 豁免、两条 docstring；T012 `:3088`；`shell-titlebar.test.tsx:70` 与 `:61`），其余旧断言一条不动；点名 pytest（t006/t012/t059/t034/t063/t062）全绿；证据：V03、R01；目的：本片放开的只是这两处行为，别的门禁强度不因它下降。
- D08：T012 的过渡用例 `test_transitional_d08_theme_sync_through_app` 不退役、只改 `:3088` 的期望值，用例结构与其它断言一字未动；证据：V03、R01；目的：它的退役条件是「接真实外壳那一片」，与本片无关。
- D09：新行为都有包内用例钉住——解析钩子的六种情况（系统亮/系统暗/系统切换/偏好改暗/偏好改亮/卸载/无 matchMedia）与 pollJob 的两条新用例（正文为 null、正文没有 state）；证据：V01；目的：过了检查不是目标，这些行为各自有独立证据才算数。
- D10：本片新门禁 `tests/test_gate_t069_baseline.py` 在候选上通过（该文件由门禁端写，执行端不许碰）；证据：G01；目的：新旧两套门禁一起把本片的两处行为钉住。
- D11：全套回归门禁（t001–t067，含 T006/T012/T059/T063/T032/T062/T034）全绿；证据：R01；目的：本次只改主题显示与轮询收尾，别顺手碰坏别的片。
- D12：所有修改都在允许集合内（`TitleBar.tsx`、`common-readers.ts`、`shell-titlebar.test.tsx`、`live-readers.test.ts`、`test_gate_t006_baseline.py`、`test_gate_t012_baseline.py`，新增 `useResolvedTheme.ts` 与 `shell-resolved-theme.test.tsx`），没有改依赖与锁文件、没有碰禁改路径、没有退役任何既有断言；证据：scope、review；目的：本片的边界是八个文件，不越。
- D13：站主真窗口冒烟三段通过（设置里主题选跟随系统时标题栏按钮显示「主题：暗」或「主题：亮」且与当时系统偏好一致、菜单里打勾的仍是「跟随系统」；主题选亮/选暗时按钮照旧）——**这条的运行期证据在仓库外**，由站主落地后跑真窗口冒烟；候选里没有这份证据，验收按「静态门禁 + 站主冒烟」判；证据：review；目的：jsdom 没有媒体查询，真实系统偏好下的显示只能靠真窗口证明。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（特别是 TitleBar 的主题段不在 `:81-95`、T006 的三处不在 `:1440`/`:1561`/`:3365-3375`、T012 的断言不在 `:3088`、pollJob 不在 `:88-109`、或 `useResolvedTheme.ts` 已被别人建好）。
- 必须修改允许范围之外的文件才能继续（例如必须改 `theme.ts`、`App.tsx`、`icons/frame.tsx`、`tokens.css`、`vite.config.ts`、其它既有测试文件或门禁文件，或必须改 `package.json` 才能过检查）。
- T006 D14 的豁免只能给 `src/shell/useResolvedTheme.ts` 这一个文件；若实现上确实需要第二个文件用 matchMedia，停下报告，不要自行扩大豁免。
- T012 的 `:3088` 改期望值若会破坏该用例的结构（而不只是期望值），停下报告，不许自行退役这条过渡用例。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（2700 秒）。

## Budget
- max_attempts_total: 3（按 task-id 汇总，包括返工版本；本版之前已用 0 次）
- max_wall_seconds_per_attempt: 2700
- max_wall_seconds_total: 8100（按 task-id 汇总；本版之前已用 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读源码与门禁、核对基线形状 8 分钟；写钩子与改 TitleBar 10 分钟；改两处门禁与两处包内测试 12 分钟；补两条 pollJob 用例 6 分钟；跑 V01/V02/V03 与必要检查 10 分钟；写执行报告 4 分钟；总计约 50 分钟（不超过单轮时限 2700 秒）。若第一次超时，第二次只做定点补齐，不缩范围。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D13，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；报告里没有内容的字段写空数组（例如 `contract_conflicts`、`interpretations`），不要留空字符串或「无」。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；本片唯一被改写的既有断言是「兼容性」一节逐条写死的那六处（其中四处是期望值、两处是 D14 的窄豁免与 docstring 措辞），新判定不许比旧判定松。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不碰 `desktop/web/src/shell/theme.ts`、`desktop/web/src/App.tsx`、`desktop/web/src/icons/frame.tsx`、`desktop/web/src/styles/tokens.css`、`desktop/web/vite.config.ts`、`desktop/web/src/shellpages/**`、`desktop/web/tests/shellpages-*`、`desktop/shell/**`、`desktop/web/package.json`、`desktop/web/package-lock.json`。
- 不碰 `tests/test_gate_t069_*.py`（本片新门禁由门禁端写）。
- 不在 `useResolvedTheme.ts` 里写 `data-theme`，不在 `TitleBar.tsx` 里写 `matchMedia`，不在 `common-readers.ts` 里写第二个 `export` 或删掉四句旧文案。
