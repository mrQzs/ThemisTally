# TASK: t082-desktop-overlay-initial-focus

<!-- 合同 v2：T082「对话框与抽屉的初始焦点不落在页头关闭钮上：打开后按一下 Esc 就关」。
     规划报告：.agent/mailbox/tasks/T082-1-plan/report.md；任务书：.agent/mailbox/tasks/T082/brief.md。
     基线 b839eeae（站主已把 T004 的 PROBE_P4/PROBE_P5 与 T010 的 drawerBehaviour 两处与 K25 收窄成「焦点在框内」，改前改后都成立）。
     本合同里的路径与行号都在 b839eeae 的工作目录里逐条读过；行号对不上以实际内容为准。
     v2 相对 v1 只改三处（依站主来信 20261126T202924832432Z-owner-36d012）：(1) Scope 加 desktop/web/tests/readonly2-history.test.tsx，第六节补第五处；(2) 第六节按「初始焦点在打开那一刻定、之后渲染出来的内容不挪焦点」改写，插件抽屉的断言写具体元素「重新核对」；(3) 第九节与 D09 的例子更正（DisabledAction 带 disabled、不可聚焦）。
     另为自洽同步了计数/清单/Steps 字样与 Budget 的累计用量数字；其余各节逐字未动。 -->

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 0de6f852a5fb0abc307152193c7134921374fff1
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
对话框与抽屉打开时，初始焦点落在框内第一个**不是页头关闭钮**的可聚焦元素上（正文第一个输入框、底栏第一个按钮）；框内除关闭钮外没有可聚焦元素时落在框的根。于是提示浮出（400ms）之后按一下 Esc 就关得上。

## Non-goals
- 不改 Tooltip、IconButton、Menu、ConnectionPill 的 Esc 处理；提示可见时第一下 Esc 只收提示这条约定照旧。
- 不改 `getFocusable`（`desktop/web/src/components/overlay/focusable.ts`）：关闭钮仍留在可聚焦列表里，Tab 与 Shift+Tab 的循环照旧，关闭钮仍能用 Tab 到达。
- 不加新的对话框或抽屉；不改任何页面的业务逻辑与文案；不改 Dialog 与 Drawer 之外的组件。
- 不改 `tests/` 下的门禁文件与基准测试：站主已在 b839eeae 把那三组旧断言收窄，本片不需要再动它们，也不许动。
- 不修「打开那一刻第一个非关闭钮的可聚焦元素自身带提示时仍要两下 Esc」（见「已知限制」）。
- 不动 desktop/shell、ts、docs、scripts、锁文件；不新增或升级依赖。

## Repository facts
以下事实都在本回合的工作目录（基线 b839eeae）里逐条读过。

### 接线点与现有形状（行号按 b839eeae）
- `desktop/web/src/components/overlay/useOverlayFocus.ts`（29 行）：文件头注释 :1–2 写着「同步聚焦到框内第一个可聚焦元素」；:16–20 是记 opener 与聚焦，`(list[0] ?? root).focus()`，list = `getFocusable(root)`；:21–26 是还焦点的清理函数（StrictMode 下记与还都幂等）。同步聚焦不用 rAF/setTimeout 是这个文件既有的约定。
- `desktop/web/src/components/overlay/focusable.ts:5–12`：FOCUSABLE_SELECTOR = `a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])`；:16–18 按 hidden/disabled 过滤并按源码顺序返回。**带 tabindex 值 -1 的元素不在列表里；带 disabled 的按钮也不在列表里。**
- `desktop/web/src/components/Dialog.tsx`：:64–72 是根 div（`role="dialog"`、`aria-modal="true"`、**已有** `tabIndex={-1}`、onKeyDown）；:37–56 是焦点陷阱（用 `getFocusable(root)` 的首末元素，焦点在根上也拦）；:78 是页头关闭钮 `<IconButton label="关闭（Esc）" icon={<XIcon />} size="sm" onClick={onClose} disabled={!dismissible} />`；文件头注释写着「打开时进框内第一个可聚焦元素」。
- `desktop/web/src/components/Drawer.tsx`：:29–36 是根 div（`role="dialog"`、`aria-modal="false"`、**没有 tabIndex**）；:44 是页头关闭钮 `<IconButton label="关闭（Esc）" icon={<XIcon />} size="sm" onClick={onClose} />`；抽屉不困焦点，onKeyDown 只处理 Esc。
- `desktop/web/src/components/IconButton.tsx:18–26`：永远包一层 Tooltip，`<button type="button" className={…} aria-label={label} {...rest}>`——**`...rest` 透传到 button**，所以写在 IconButton 上的 `data-*` 属性会落到真实的 `<button>` 元素上；`IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>`。Dialog 与 Drawer 的页头里各只有这一枚 IconButton。
- `desktop/web/src/components/Tooltip.tsx`：:8 `const SHOW_DELAY = 400;`；:70–78 提示可见或计时中时 Esc 收起提示并（可见时）stopPropagation；:82–90 只悬停没聚焦时在 document 上另听 keydown。
- 全仓库只有 Dialog.tsx 与 Drawer.tsx 用 `useOverlayFocus`（grep 过 `desktop/web/src`）。

### 各处打开后焦点落在哪（照 b839eeae 的实际内容）
- `desktop/web/src/shell/ShortcutHelp.tsx:21–23`：说明框是 `<Dialog open … title="快捷键"><KeyValueList …/></Dialog>`，正文没有可聚焦元素、没有底栏 → 落在框的根。
- `desktop/web/src/pages/readonly1/hub-StatusView.tsx:159–161`：信件抽屉 `<Drawer open onClose={closeLetters} title={…}><HubLettersDrawer …/></Drawer>`；`hub-LettersDrawer.tsx:68` 打开时正文是「正在读取…」，没有可聚焦元素 → 落在抽屉的根。
- `desktop/web/src/pages/readonly2/plugins-PluginDrawer.tsx:121`：插件抽屉打开时正文是「正在读取…」 → 落在底栏第一个按钮「重新核对」。
- `desktop/web/src/writes/useWriteFlow.ts:260`：写流程 `view` 初值 `{ phase: 'previewing' }`；`WriteConfirmDialog.tsx:145–150` 的 previewing 正文是 `<Skeleton />`，:224–229 的底栏是「取消」加禁用的「确认…」→ 落在「取消」。
- 登记运行时的表单：正文第一个输入框。

### 前端用例现状（行号按 b839eeae）
- `desktop/web/tests/dialog.test.tsx`：:62–66 是旧口径「打开时焦点进框内第一个可聚焦元素（关闭钮「关闭（Esc）」）」；:69–80 焦点陷阱用例；:82–90 Esc 关闭并还焦点；:92–102 关闭钮关闭；:104–123 卸载还焦点。:11–19 有 `FOOTER`（取消/确定）与 `focusables()` 帮手；:22–32 的 Harness 正文是 `<p>正文</p><input aria-label="名称" />`。
- `desktop/web/tests/drawer.test.tsx`：:54–56 是旧口径「打开时焦点进抽屉第一个可聚焦元素」；:59–68 不困焦点；:70–80 Esc 关闭并还焦点。Harness 正文是 `<p>说明</p><input aria-label="备注" />`。
- `desktop/web/tests/readonly2-plugins.test.tsx`：:160–175 是插件抽屉用例（:169 断言「打开后焦点在关闭钮」）；:316–329 是「关闭钮的提示出现后：第一次 Esc 只关提示，第二次才关抽屉」，它依赖「打开后焦点在关闭钮」。

### 门禁钉住面（逐条查过 tests/test_gate_*.py）
- 站主已在 b839eeae 收窄：`tests/test_gate_t004_baseline.py:1020–1026`（PROBE_P4，现在只钉「焦点在对话框内」与「框内第一个可聚焦元素是关闭钮」）、`:1218–1224`（PROBE_P5，只钉「焦点在抽屉内」）、`tests/test_gate_t010_baseline.py:1126–1143`（drawerBehaviour 第一条：打开后焦点在抽屉内）、`:1145–1157`（400ms 内 Esc 那条：焦点在抽屉内）、`:1158–1178`（K25：等提示之前先 `focusOn(closeBtn())`，其余照旧）。**这四条改前改后都成立，本片不需要再动它们，也不许改它们。**
- t011 D12 的按钮白名单（`tests/test_gate_t011_baseline.py:2501–2535`）只在任务页与详情页的 `main` 里查按钮（rootEl 是 `document.querySelector('main')`），判定看 `aria-label` 或可见文字、role、aria-pressed、disabled；该文件里 grep 不到 Dialog 与 `role="dialog"`，浮层挂在 body 下 → 关闭钮加 `data-*` 不进白名单判定。
- t006 的组件与页面守卫不枚举按钮的属性集合：扫 SVG 时按 `SKIP_PREFIX = ("aria-", "sc-", "data-")` 跳过 `data-` 前缀（`tests/test_gate_t006_baseline.py:681`），查 html/body 属性的 `attrsOf`（:1225–1231）只针对 documentElement 与 body。
- `tests/test_gate_t078_baseline.py:859` 断言说明框里只有一个按钮且 aria-label 是「关闭（Esc）」；`tests/test_gate_t010_baseline.py:2949` 的 ALLOWED_BUTTONS 含「关闭（Esc）」：判定看 aria-label，加 `data-*` 不影响。
- t022、t073、T078 的其余断言只钉「焦点在框内」。

### 工具链与锁文件
- `desktop/web` 是 npm 工程：scripts.test = `vitest run`（vitest 2.1.8）、build = `tsc --noEmit && vite build`、typecheck = `tsc --noEmit`；依赖 React 18.3.1、jsdom 25.0.1、@testing-library/react 16.1.0；**没有 @testing-library/user-event**（package.json 里只有 @testing-library/dom 与 @testing-library/react），jsdom 里没有原生 Tab 的焦点移动。
- `desktop/web/tsconfig.json` 的 include 只有 `["src", "vite.config.ts"]`：`tests/` 下的文件不过 tsc，但会被 vitest 读到。
- 锁文件是 `desktop/web/package-lock.json`（lockfileVersion 3），`npm ci` 可复现；根 .gitignore 里已忽略 `desktop/**/node_modules/` 与 `desktop/**/dist/`。
- 门禁用 `python -m pytest`。

### 已核实的仓库外事实（内核记录，照抄）
- jsdom 25.0.1：focus() 落在不是可聚焦区域的元素上直接返回；div 只有带可解析的 tabindex 属性才算可聚焦区域。**所以 Drawer 的根必须补 `tabIndex={-1}`，否则 jsdom 里 focus() 是空操作，「框内只有关闭钮时落根」在用例里钉不住。**
- desktop/web 没装 @testing-library/user-event：jsdom 用例里没有原生 Tab 的焦点移动，只有 fireEvent 与组件自带的焦点陷阱可用。

### 基线检查
- 合同端只读、没有 shell，没有跑任何测试；上面的结论都是逐文件只读核对得出的。
- 合同检查在基线上的结果由内核在执行之前跑过（基线检查记录）：本片门禁基准 `tests/test_gate_t082_baseline.py` 由门禁端另交、基线上还没有（执行端在工作目录里读到就读，读不到就照合同正文做），它在基线上应当失败（断言失败，不是收集失败）；既有门禁基准照旧通过。**执行端不必在动手前再跑一遍整套测试**，直接按 Steps 实现，最后跑 Validation commands。

## Scope
- allowed_modified_files:
  - desktop/web/src/components/overlay/useOverlayFocus.ts
  - desktop/web/src/components/Dialog.tsx
  - desktop/web/src/components/Drawer.tsx
  - desktop/web/tests/dialog.test.tsx
  - desktop/web/tests/drawer.test.tsx
  - desktop/web/tests/readonly2-plugins.test.tsx
  - desktop/web/tests/readonly2-history.test.tsx
- allowed_new_files: 无
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t082_*.py
  - tests/test_gate_t*_baseline.py
  - desktop/web/src/components/overlay/focusable.ts
  - desktop/web/src/components/IconButton.tsx
  - desktop/web/src/components/Tooltip.tsx
  - desktop/web/src/components/Menu.tsx
  - desktop/web/src/components/ConnectionPill.tsx
  - desktop/web/src/shell/DisabledAction.tsx
  - desktop/web/src/pages/**
  - desktop/web/src/writes/**
  - desktop/web/src/shell/**
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - desktop/shell/**
  - ts/**
  - docs/**
  - scripts/**
  - 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh
- dependency_changes: forbidden（装依赖只由 Setup 的 npm ci 做，package.json 与 package-lock.json 一个字不动）

## Behavior contract

### 一、标记属性（合同定名）
- 名字逐字是 `data-overlay-close`，值是空字符串（写成 `data-overlay-close=""`）。
- 落点：`desktop/web/src/components/Dialog.tsx:78` 与 `desktop/web/src/components/Drawer.tsx:44` 的那枚页头关闭钮 `<IconButton …>` 上，直接写成一个属性，不另包一层元素。
- 透传前提：`IconButton` 把 `...rest` 铺在 `<button>` 上（IconButton.tsx:22），所以这个属性会落到真实的 `<button>` 元素上；Dialog 与 Drawer 的页头里各只有这一枚 IconButton，因此框内带这个属性的元素有且只有页头关闭钮。
- 识别不靠可见文字、不靠 `aria-label`：关闭钮的 aria-label 仍是「关闭（Esc）」，文字与图标不变。
- 不在 IconButton 上加新 prop、不改 IconButtonProps、不改 IconButton.tsx。

### 二、初始焦点规则（useOverlayFocus）
- 取 `getFocusable(root)`（顺序与列表内容不变），**跳过带 `data-overlay-close` 的元素**，取剩下的第一个；一个都不剩时落根。
- 三种情形（可判定口径）：
  1. 框内有正文输入框（输入框在 DOM 里排在关闭钮之后）→ 焦点在那个输入框上；
  2. 框内没有正文可聚焦元素、只有底栏按钮 → 焦点在底栏第一个按钮上；
  3. 框内除关闭钮外没有可聚焦元素 → 焦点在框的根上（`document.activeElement` 就是根这个元素本身）。
- 同步聚焦照旧：不用 rAF、不用 setTimeout；记 opener、还焦点、StrictMode 下记与还的幂等、effect 依赖 `[open, rootRef]` 一律照旧。
- 关闭钮**仍然留在 `getFocusable` 的列表里**：Tab 与 Shift+Tab 的循环、Dialog 焦点陷阱的首末元素都不变，关闭钮仍能用 Tab 到达。
- 文件头注释要改成反映新规则的一句话（useOverlayFocus.ts:1–2；Dialog.tsx 的文件头注释与 Drawer.tsx 的文件头注释里「进框内第一个可聚焦元素」那半句同样改）。注释只写这条不明显的约定，不加解释显而易见的注释。

### 三、Drawer 的根补 tabIndex={-1}
- `desktop/web/src/components/Drawer.tsx` 的根 div（:29–36）现在**没有** tabIndex；本片加 `tabIndex={-1}`（与 Dialog 的根一致）。
- 它不进 `getFocusable`：选择器里是 `[tabindex]:not([tabindex="-1"])`（focusable.ts:11）；既有用例里的 `focusables()` 用同一套选择器，列表不变。
- 行为说明：根带 tabIndex 值 -1 之后，在抽屉里点不可聚焦的区域，浏览器把焦点移到根上；此后按 Esc 也会关抽屉（Esc 走 Drawer 根的 onKeyDown）。jsdom 的 `fireEvent.mouseDown` 不移动焦点，所以既有用例与门禁不受影响。

### 四、行为说明：各处打开后焦点落在哪
照第二节的规则，在 b839eeae 上的落点：快捷键说明框 → 框的根；七端与信箱页的信件抽屉 → 抽屉的根；插件抽屉 → 底栏「重新核对」；历史抽屉 → 底栏第一个按钮（「本机资源」那一条的底栏是带 disabled 的 DisabledAction，不可聚焦，那一条的初始焦点落在抽屉根、一下 Esc 就关）；写确认框 → 底栏「取消」；登记运行时的表单 → 正文第一个输入框。

### 五、前端用例的写法（Dialog 与 Drawer 各自）
两份用例文件各写齐下面四类用例，用例名要写明断言的是什么。

(A) 三种落点，各一条：
- 正文有输入框：打开后 `document.activeElement` 是那个输入框（既不是关闭钮，也不是根）。
- 只有底栏按钮：另起一个 Harness（正文只有一段文字、没有输入框；footer 仍是取消/确定），打开后 `document.activeElement` 是底栏第一个按钮（可见文字「取消」）。
- 框内只有关闭钮：另起一个 Harness（没有正文可聚焦元素、没有 footer），打开后 `document.activeElement` 是框的根（Dialog 的根 / Drawer 的根）。

(B) 推进 1 秒后一下 Esc 就关（这条在改之前必红）：
- 假定时器在**打开之前**启用（两份文件现有的 beforeEach 已有 `vi.useFakeTimers()`，保持即可；新写的用例里也显式写一句 `vi.useFakeTimers()`，不依赖别处）。
- 打开后 `act(() => { vi.advanceTimersByTime(1000); })`。
- 然后**在 `document.activeElement` 上**发一次 Esc：`fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })`。
- 断言：框消失（`document.querySelector('[role="dialog"]')` 为 null）、onClose 恰好被调一次、焦点回到打开前的元素。
- 为什么必须发在 activeElement 上：改之前焦点在页头关闭钮上，1000ms 后 Tooltip 的提示已浮出，Esc 被 Tooltip 的 onKeyDown 吃掉并 stopPropagation，框不关，这条用例红；改之后焦点在正文输入框上（不带提示包裹），Esc 冒泡到框根，框关，这条用例绿。若把 Esc 发在框的根上，改之前也绿，钉不住本片。

(C) 关闭钮仍可经 Tab 到达；提示浮出后第一下 Esc 只收提示、第二下才关：
- Dialog（走焦点陷阱）：把焦点放到可聚焦列表的最后一个元素上，按 Tab（不按 Shift）→ 焦点回到列表的第一个元素，也就是页头关闭钮（aria-label 是「关闭（Esc）」，且带 `data-overlay-close`）。然后 `act(() => { vi.advanceTimersByTime(400); })` → 出现 `role="tooltip"`；在关闭钮上发 Esc → 提示消失、框还在；再在关闭钮上发一次 Esc → 框关。
- Drawer（不困焦点，jsdom 里也没有原生 Tab）：断言关闭钮仍在可聚焦列表里（用文件里已有的 `focusables(root)` 帮手，选择器与 focusable.ts 一致），再用代码把焦点移上去（`act(() => { close.focus(); })`），然后推进 400ms，之后同上：第一下 Esc 只收提示、第二下才关框。

(D) 关闭后焦点回到打开前的元素：打开前把焦点放在触发按钮上（现有 openDialog/openDrawer 帮手已经这么做），关闭后断言 `document.activeElement` 是那个触发按钮。既有的「Esc 调一次 onClose、消失、焦点回触发按钮」用例保留；(B) 那条里也顺带断言这一条。

既有用例一条不许删、也不许改口径：dialog.test.tsx 的焦点陷阱（:69）、Esc 关闭还焦点（:82）、关闭钮关闭（:92）、卸载还焦点（:104）；drawer.test.tsx 的不困焦点（:59）、Esc 关闭还焦点（:70）。

### 六、兼容性与本片改写的既有断言
初始焦点按**打开那一刻**定：`useOverlayFocus` 的 effect 依赖是 `[open, rootRef]`，打开时同步取一次 `getFocusable(root)`，跳过带 `data-overlay-close` 的页头关闭钮，落到**当时**框内第一个不是页头关闭钮的可聚焦元素；**之后才渲染出来的内容不挪焦点**（正文读完、按钮出现都不重跑 effect）。因此断言要写打开那一下的具体元素，**不要写「去掉关闭钮后的可聚焦列表第一个」**：打开之后 DOM 里会多出排在底栏之前的元素（例如插件抽屉正文的「复制 lock_sha256」IconButton），那时列表第一个已经不是焦点所在的那个。

本片推翻的只有四份前端用例里的五处（改写，不是删掉、不是弱化）：
- `desktop/web/tests/dialog.test.tsx:62–66`：旧口径「打开时焦点进框内第一个可聚焦元素（关闭钮「关闭（Esc）」）」改写为「打开时焦点在正文第一个输入框（不是页头关闭钮）」。
- `desktop/web/tests/drawer.test.tsx:54–56`：旧口径「打开时焦点进抽屉第一个可聚焦元素」改写为「打开时焦点在正文第一个输入框（不是页头关闭钮）」。
- `desktop/web/tests/readonly2-plugins.test.tsx:160–175`：用例标题与 :169 的断言改写为「打开后焦点在抽屉内、且在底栏的『重新核对』上（不是页头关闭钮）」：断言焦点在抽屉元素内、不是关闭钮、且**等于底栏那个可见文字为「重新核对」的按钮**（用文件里已有的 `buttonByText(d, '重新核对')` 查）。理由：插件抽屉打开那一刻正文还是「正在读取…」，当时框内第一个不是关闭钮的可聚焦元素就是底栏「重新核对」；之后正文渲染出来也不挪焦点。:170 那一发 Esc 改成发在 `document.activeElement` 上（此时焦点在「重新核对」上，它不带提示包裹，Esc 直接关抽屉）；:172 焦点回触发行照旧。
- `desktop/web/tests/readonly2-plugins.test.tsx:316–329`：「关闭钮的提示出现后…」那条不再依赖「打开后焦点在关闭钮」，改成**先显式把焦点移到关闭钮**（`act(() => { closeBtn().focus(); })`）再推进 400ms 等提示，其余断言照旧。
- `desktop/web/tests/readonly2-history.test.tsx:288–289`（v2 新增的第五处）：这条既有用例「焦点与 Esc 同 D05：提示出现后第一次 Esc 只关提示；焦点在抽屉外 Esc 不关、点抽屉外不关」在 `const d = await open(5);`（:288）之后、`act(() => { vi.advanceTimersByTime(400); });`（:289）之前插一行 `act(() => { closeBtn().focus(); });`，让提示仍靠关闭钮获得焦点才浮出；语义不变（仍是「提示浮出后第一下 Esc 只收提示、第二下才关抽屉」）。`closeBtn()` 是该文件 :64 已有的帮手（`dialog()!.querySelector('button[aria-label="关闭（Esc）"]')`），直接用即可。**该文件其余一字不动**：标题不改、:291 之后的断言不改、用例条数不加不减。

本片不推翻、照旧通过的：t004 的 PROBE_P4 与 PROBE_P5、t010 的 drawerBehaviour 两条与 K25（站主已在 b839eeae 收窄成改前改后都成立）、t011 D12 的按钮白名单、t006 的组件与页面守卫、t022、t062、t073、t078、t005。

### 七、错误与重试
不适用：改动是同步的一行选择逻辑加一个属性，没有新的失败模式，没有重试与超时。

### 八、并发、取消与状态变化
不适用：useOverlayFocus 的 effect 依赖仍是 `[open, rootRef]`；打开/关闭的时序、StrictMode 下记与还的幂等照旧。

### 九、已知限制（本片不修，写进行为说明）
目前界面上没有已知的框会在打开时把焦点落到带提示的元素；若以后某个框打开时第一个非关闭钮的可聚焦元素是 IconButton，提示浮出后仍要两下 Esc（逐层关闭的约定），本片不处理。

### 十、站主真窗口冒烟（仓库外，不写成检查）
按 ? 打开说明框，等 1 秒，按一下 Esc 就关；七端与信箱页打开一个主任务的信件抽屉，等 1 秒，按一下 Esc 就关；登记运行时的表单打开后焦点在第一个输入框。冒烟在仓库外，执行报告里只作对照说明，不作为通过依据。

## Steps
1. 读 Repository facts 里的文件，确认形状与本基线一致；不一致就停下并报告，不要自己改事实。**再读一遍门禁端交付的本片门禁基准测试文件** `tests/test_gate_t082_baseline.py`（只读；基线上还没有它就跳过），把它的断言与第二节到第六节对一遍：有出入以本合同的写法为准；若出现逐字文案或语义层面的实质冲突，按 Stop conditions 停下报告。
2. 改 `desktop/web/src/components/overlay/useOverlayFocus.ts`：按第二节取「第一个不带 `data-overlay-close` 的可聚焦元素，没有则落根」，并把文件头注释改成新规则；记 opener、清理时还焦点、依赖数组一个字不动。
3. 改 `desktop/web/src/components/Dialog.tsx`：给 :78 的页头关闭钮 `<IconButton …>` 加 `data-overlay-close=""`；把文件头注释里「打开时进框内第一个可聚焦元素」那半句改成新规则；根的 `tabIndex={-1}`、焦点陷阱、Esc 处理、遮罩 mousedown 一律不动。
4. 改 `desktop/web/src/components/Drawer.tsx`：给根 div 加 `tabIndex={-1}`；给 :44 的页头关闭钮加 `data-overlay-close=""`；改文件头注释；其余一个字不动。
5. 改 `desktop/web/tests/dialog.test.tsx`：按第五节改写 :62–66 那条，并补齐 (A)(B)(C)(D) 四类用例；既有用例保留。
6. 改 `desktop/web/tests/drawer.test.tsx`：按第五节改写 :54–56 那条，并补齐 (A)(B)(C)(D) 四类用例；既有用例保留。
7. 改 `desktop/web/tests/readonly2-plugins.test.tsx`：按第六节改写 :160–175 的标题与 :169 的断言、:170 那一发 Esc 的落点；改写 :316–329 那条（先显式聚焦关闭钮再等提示）。
8. 改 `desktop/web/tests/readonly2-history.test.tsx`：按第六节第五处，在 :288 的 `const d = await open(5);` 之后、:289 的 `act(() => { vi.advanceTimersByTime(400); });` 之前插一行 `act(() => { closeBtn().focus(); });`；该文件其余一字不动。
9. 跑 Validation commands 里的检查，顺序 **V01 → V02 → G01 → R01**；R01 墙钟长，可以分批跑（文件集合不许少，每批的 cwd 照旧是仓库根），报告里逐批列出结果并给出合并结论（全过才算 R01 过），不许漏跑任何文件、不许用 -x 或 --lf 代替。
10. 写执行报告；遇到合同未定义的行为，停下并报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

<!-- 内核的 fresh 检查树里没有 node_modules，缺了这一步 V01 与 V02 结构性必红。装依赖之后不要改 desktop/web/package.json 与 desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。需要截短输出时，照抄执行说明「机器合同摘要」里每条检查的「自检照抄」写法。不要把输出写到固定路径。不要自己做变异检查（故意改坏实现，包括把仓库复制到临时目录去改）：验收端会在固定候选上做。

- V01（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run typecheck` · cwd：desktop/web · 超时：600s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t082_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t081_baseline.py -q` · cwd：仓库根 · 超时：4680s · 期望退出码：0 · 输出须匹配：`\d+ passed`

下面每条说明只是解释「输出须匹配」为什么在门禁机上成立，不是检查命令（真正的检查只有上面四行）：
- 说明：V01 是 desktop/web 的 `npm test`（= `vitest run`），vitest 2.1.8 成功时最后一行是 `Tests  N passed`；本片改的四份用例都在 `tests/` 下，vitest 的 include 覆盖 `tests/**/*.test.{ts,tsx}`。
- 说明：V02 是 desktop/web 的 `npm run typecheck`（= `tsc --noEmit`），`desktop/web/tsconfig.json` 只查 `src` 与 `vite.config.ts`；它证明在 IconButton 上写 `data-overlay-close=""` 过 tsc（带连字符的 JSX 属性名不按 props 类型检查）。不需要 `npm run build`：本片不改令牌与样式表，vite build 只会多出被 .gitignore 忽略的 dist。
- 说明：G01 与 R01 都用 pytest 的 `-q`，成功时最后一行是 `N passed`，与已验收的 T081 合同同一种调用配同一个匹配。G01 的文件由门禁端另交，基线上还没有（执行端读到就读，读不到就照合同正文做）；它应当是断言失败而不是收集失败。
- 说明：Setup 的 S01 在 desktop/web 装依赖；V01 与 V02 需要它，R01 里跑 vitest 探针的门禁也需要它。装完不要改 package.json 与 package-lock.json。

## Definition of done
- D01：初始焦点按新规则落：正文第一个输入框、底栏第一个按钮、框内只有关闭钮时落框的根，三种情形在 Dialog 与 Drawer 各有用例钉住；证据：V01、G01；目的：过了检查不等于落点对，这三条落点才是站主要的行为。
- D02：打开后推进 1 秒，在当前焦点元素上发一次 Esc，框就关（onClose 恰好一次、框消失）；这条在改之前必红（焦点在关闭钮上时提示浮出、Esc 被 Tooltip 吃掉）；证据：V01、G01；目的：站主在真窗口里要的是「一下 Esc 就关」，不是「焦点不在关闭钮上」这句描述。
- D03：关闭钮仍可经 Tab 到达（Dialog 走焦点陷阱、Drawer 断言它在可聚焦列表里再由代码聚焦），提示浮出后第一下 Esc 只收提示、第二下才关；证据：V01、G01；目的：新规则不许把关闭钮从 Tab 序列里踢出去，也不许改 Tooltip 的逐层关闭约定。
- D04：关闭后焦点回到打开前的元素；证据：V01、G01；目的：打开前的位置要还回去，这是浮层的基本约定。
- D05：标记属性定名 `data-overlay-close`、值空字符串，写在 Dialog 与 Drawer 的页头关闭钮 IconButton 上并经 rest 透传到 button；识别不靠可见文字或 aria-label；IconButton 与 Tooltip 一字未改；证据：V01、G01、review；目的：靠文字认按钮迟早会认错，靠专用标记才不会。
- D06：Drawer 的根补了 `tabIndex={-1}`，框内只有关闭钮时焦点能落在根上；根不进可聚焦列表；证据：V01、G01；目的：没有这个属性，jsdom 里 focus() 是空操作，「落根」这条就钉不住。
- D07：四份前端用例里五处旧口径按第六节改写，既有门禁与既有前端用例一条没删、没弱化；t004 的 PROBE_P4 与 PROBE_P5、t010 的 drawerBehaviour 两条与 K25、t011 D12 的按钮白名单、t006、t022、t062、t073、t078 照旧通过；证据：V01、G01、R01、review；目的：本片是改初始焦点，不是改旧口径、也不是绕过门禁。
- D08：所有修改都在允许集合内（三个源文件 + 四份前端用例，无新增、无删除），没有碰 forbidden_paths，没有删除、跳过或弱化既有测试；证据：scope、review；目的：这一片不许顺手改别的片的地盘。
- D09：已知限制写进执行报告：目前界面上没有已知的框会在打开时把焦点落到带提示的元素；若以后某个框打开时第一个非关闭钮的可聚焦元素是 IconButton，提示浮出后仍要两下 Esc（逐层关闭的约定），本片不处理；证据：review；目的：没修的风险要说出来，不要让站主以为已经全好了。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 Drawer 的根已经有 tabIndex、IconButton 不再透传 rest、getFocusable 的选择器变了、Tooltip 的 SHOW_DELAY 不再是 400）：停下并报告，不要自己改事实。
- 必须修改允许范围之外的文件才能继续（例如要动 focusable.ts、IconButton.tsx、Tooltip.tsx、门禁基准文件、页面代码、锁文件、desktop/shell、ts）。
- 门禁端交付的 `tests/test_gate_t082_baseline.py` 与写法钉死出现实质冲突（例如它要求别的属性名、别的落点规则或别的用例口径）：停下并报告，不要自己改门禁文件，也不要私自换一种写法绕过。
- t004、t010、t011、t006 这几门在候选上红，且能定位到本片改动（加 `data-*`、给 Drawer 根加 tabIndex、改初始焦点）：停下并报告，不要改门禁基准来凑绿。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限（超时是允许的：步骤 2–8 互不依赖，可以据此续作；续作时保留已完成的部分，不要重写）。

## Budget
- max_attempts_total: 3（按 task-id `t082-desktop-overlay-initial-focus` 汇总，含返工版本；累计已用 1 次）
- max_wall_seconds_per_attempt: 3000
- max_wall_seconds_total: 9000（按 task-id 跨版本累计；累计已用 1112 秒；剩余 7888 秒 ≥ 本版 2 × 3000 = 6000 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读源码与门禁文件、核对事实 20 分钟；三个源文件 15 分钟；三份前端用例 35 分钟；必要检查（V01、V02、G01、R01；R01 约 15–40 分钟、可分批跑）45 分钟；最终报告 10 分钟；总计约 125 分钟，单轮时限 3000 秒（50 分钟）——总量 9000 秒覆盖本版与返工。按规划报告的估计本片一次 attempt 做得完（改 6 个文件，源码约 15–25 行、前端用例约 150–220 行），不拆片。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D09，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 报告里另附：门禁端交付的 `tests/test_gate_t082_baseline.py` 与写法钉死的出入（若有）、站主真窗口冒烟的对照说明（仓库外，不是检查）、已知限制（第一个非关闭钮的可聚焦元素自身带提示时仍要两下 Esc）、超时续作时已完成到哪一步。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261126T182901627744Z-owner-5a6cf0：

> 站主处理完了，合同端可以开工：
>
> 1. 三组旧门禁断言已由站主收窄并落地（提交 b839eeae），本任务的基线已由站主挪到这个提交（task rebase，内核另有核验信）。收窄的口径是改前改后都成立的“焦点在框内”，不是新行为本身：
>    - tests/test_gate_t004_baseline.py PROBE_P4：去掉“activeElement 等于框内第一个可聚焦元素”，保留“焦点在对话框内”与“框内第一个可聚焦元素是关闭钮”（关闭钮在 DOM 次序上仍排第一，本任务不改它）；
>    - PROBE_P5：改成“焦点在抽屉内”；
>    - tests/test_gate_t010_baseline.py drawerBehaviour：两处 toBe(closeBtn()) 改成“焦点在抽屉内”；K25 在等提示之前先 focusOn(closeBtn())，其余照旧；docstring 同步。
>    在当前代码上跑过这四条门禁用例，都过。所以本任务不需要在合同里再动这些旧门禁；新行为的具体落点（第一个非关闭钮的可聚焦元素，没有就落到根）由本任务自己的门禁钉死。规划报告是在旧基线上写的，合同端在新基线上核对一遍这几处行号。
>
> 2. 知会的两点照规划办：Drawer 根补 tabIndex={-1}，写进合同的行为说明；第一个非关闭钮的可聚焦元素本身带提示时仍要两下 Esc（历史抽屉的本机资源那一条），本任务不修，写进合同的已知限制。

站主来信 20261126T202924832432Z-owner-36d012：

> 站主决定，三件一并：站主要求 T082-2-contract 返工出 v2，执行端接着 attempt-001 的候选改（--carry attempt-001：越界 0 条、候选里有活）。
>
> (1) 选 (a)。合同已经写出，基线不能再挪，(b) 走不通。v2 把 desktop/web/tests/readonly2-history.test.tsx 加进 allowed_modified_files，第六节补上第五处：:288 的 open(5) 之后、:289 的 advanceTimersByTime(400) 之前插一行 act(() => { closeBtn().focus(); });，与合同给 readonly2-plugins.test.tsx:316–329 开的方子相同，语义不变（提示仍靠关闭钮获得焦点才出现）。该文件其余一字不动。
>
> (2) 照实测与第四节改写第六节：初始焦点在打开那一刻定，落到当时框内第一个不是页头关闭钮的可聚焦元素；之后才渲染出来的内容不挪焦点（useOverlayFocus 的 effect 依赖 [open, rootRef]）。插件抽屉打开时正文还没读完，所以焦点在底栏「重新核对」上，断言写这个，不写“去掉关闭钮后的可聚焦列表第一个”。执行端已照第四节实现，不用改代码。
>
> (3) 更正第九节的例子与 D09 的文字：DisabledAction 渲染的按钮带 disabled，不可聚焦，历史抽屉「本机资源」那一条初始焦点落在抽屉根，一下 Esc 就关。改成：“目前界面上没有已知的框会在打开时把焦点落到带提示的元素；若以后某个框打开时第一个非关闭钮的可聚焦元素是 IconButton，提示浮出后仍要两下 Esc（逐层关闭的约定），本片不处理”。
>
> v2 只改这三处，其余逐字保留。执行端照 v2 在 attempt-001 的候选上只补 readonly2-history.test.tsx 那一行，产品代码不用动。

## Rework（返工第 1 轮，内核追加）

- 基线 `0de6f852a5fb0abc307152193c7134921374fff1` 是 attempt-001 的候选（内核把它搬到当前基准测试上建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 合同在这个候选之后重写过，站主要求接着这个候选改：以本合同（重写后的版本）的 Scope、Behavior contract 与 DoD 为准。候选里已经做对的保留；没做到的、和本合同不一致的照本合同改。下面列的是上一轮按旧合同跑的检查没过的地方，只作参考，以本合同的检查为准。
- 前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮按旧合同没过的地方（只作参考；下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- V01：退出码 1 ≠ 期望 0; 输出未匹配 Tests\s+[1-9]\d* passed

     [32m✓[39m tests/live-connection.test.ts [2m([22m[2m3 tests[22m[2m)[22m[90m 25[2mms[22m[39m
     [32m✓[39m tests/skeleton.test.tsx [2m([22m[2m2 tests[22m[2m)[22m[90m 53[2mms[22m[39m
     [32m✓[39m tests/shellpages-route.test.ts [2m([22m[2m3 tests[22m[2m)[22m[90m 5[2mms[22m[39m
     [32m✓[39m tests/shell-router.test.ts [2m([22m[2m6 tests[22m[2m)[22m[90m 18[2mms[22m[39m
     [32m✓[39m tests/shell-theme.test.ts [2m([22m[2m2 tests[22m[2m)[22m[90m 6[2mms[22m[39m
     [32m✓[39m tests/status-tag.test.tsx [2m([22m[2m8 tests[22m[2m)[22m[90m 45[2mms[22m[39m
     [32m✓[39m tests/jobs-doctor-record-page.test.tsx [2m([22m[2m18 tests[22m[2m)[22m[33m 31941[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(b) 填 logs-cat.v2 点 [核验]：创建正文恰两个键，进度与已用秒数与 [取消]，[核验] 禁用，每秒查同一个作业号 [33m2245[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(c) succeeded：结果块标题「版本记录 .agent/runs/logs-cat/binding-v2.json」+ 就绪卡（八个键值行、说明行），不加汇总行 [33m1347[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(d) failed 带 data：照样显示结果块（✗ 未就绪、问题列表、凭据不可用），不显示「核验失败」与内核报错 [33m1325[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(e) failed 没有 data：显示「核验失败」与内核报错原文，不显示结果块 [33m1327[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(f) 那一行缺 record 键：标题写「版本记录 —」，其余照常 [33m1323[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(g) 点 [取消] 只发一次（正文恰 {}）；取消后落「已取消」，再点是新作业且 [取消] 可点；超时显示「超时（超过 600 秒），已停止」 [33m2639[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(i) 卸载再挂载看到同一个作业、不再发创建请求；跑完显示结果；结束后同值再点、换值再点都只发一次新的创建请求 [33m5273[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(k) 两类作业各管各的：doctor 在跑时 [核验] 仍可点、核验在跑时 [运行就绪检查] 仍可点；两条进度条各带自己的名字 [33m1728[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（真实模式）[2m > [22m(l) 没点过：不排每秒空转的计时器，也没有作业请求 [33m2616[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（桩模式）[2m > [22m(m) logs-cat.v2 的奇偶两支：第奇数份没就绪（failed 带 data、不显示核验失败），第偶数份就绪（✓ 就绪、凭据可用） [33m4829[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（桩模式）[2m > [22m(n) 别的记录落 failed 且没有 data：显示「核验失败」与内核那句原文，不显示结果块 [33m2413[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（桩模式）[2m > [22m(o) loading 开关：一直 running（进度条与已用秒数），[核验] 一直禁用，doctor 空闲不受影响 [33m2228[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（桩模式）[2m > [22m(p) error 开关：落 failed 且没有 data，显示「核验失败」，不显示结果块 [33m1316[2mms[22m[39m
       [33m[2m✓[22m[39m 按版本记录核验（桩模式）[2m > [22m(q) 两类作业可以同时跑：doctor 与 doctor-record 各建一个、两条进度条各带自己的名字 [33m1228[2mms[22m[39m
    
    [31m⎯⎯⎯⎯⎯⎯⎯[1m[7m Failed Tests 1 [27m[22m⎯⎯⎯⎯⎯⎯⎯[39m
    
    [31m[1m[7m FAIL [27m[22m[39m tests/readonly2-history.test.tsx[2m > [22m历史与审计：差异抽屉[2m > [22m焦点与 Esc 同 D05：提示出现后第一次 Esc 只关提示；焦点在抽屉外 Esc 不关、点抽屉外不关
    [31m[1mAssertionError[22m: expected null not to be null[39m
    [36m [2m❯[22m tests/readonly2-history.test.tsx:[2m290:60[22m[39m
        [90m288| [39m    [35mconst[39m d [33m=[39m [35mawait[39m [34mopen[39m([34m5[39m)[33m;[39m
        [90m289| [39m    [34mact[39m(() [33m=>[39m { vi[33m.[39m[34madvanceTimersByTime[39m([34m400[39m)[33m;[39m })[33m;[39m
        [90m290| [39m    [34mexpect[39m(document[33m.[39m[34mquerySelector[39m([32m'[role="tooltip"]'[39m))[33m.[39mnot[33m.[39m[34mtoBeNull[39m()[33m;[39m
        [90m   | [39m                                                           [31m^[39m
        [90m291| [39m    fireEvent[33m.[39m[34mkeyDown[39m([34mcloseBtn[39m()[33m,[39m { key[33m:[39m [32m'Escape'[39m })[33m;[39m
        [90m292| [39m    [34mexpect[39m(document[33m.[39m[34mquerySelector[39m([32m'[role="tooltip"]'[39m))[33m.[39m[34mtoBeNull[39m()[33m;[39m
    
    [31m[2m⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯[22m[39m
    
    [2m Test Files [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m165 passed[39m[22m[90m (166)[39m
    [2m      Tests [22m [1m[31m1 failed[39m[22m[2m | [22m[1m[32m1719 passed[39m[22m[90m (1720)[39m
    [2m   Start at [22m 12:12:54
    [2m   Duration [22m 34.49s[2m (transform 6.51s, setup 0ms, collect 52.44s, tests 146.32s, environment 89.36s, prepare 14.21s)[22m

- G01：退出码 1 ≠ 期望 0

       ✓ tests/shell-theme.test.ts (2 tests) 5ms
       ✓ tests/status-tag.test.tsx (8 tests) 57ms
       ✓ tests/jobs-doctor-record-page.test.tsx (18 tests) 31905ms
         ✓ 按版本记录核验（真实模式） > (b) 填 logs-cat.v2 点 [核验]：创建正文恰两个键，进度与已用秒数与 [取消]，[核验] 禁用，每秒查同一个作业号 2229ms
         ✓ 按版本记录核验（真实模式） > (c) succeeded：结果块标题「版本记录 .agent/runs/logs-cat/binding-v2.json」+ 就绪卡（八个键值行、说明行），不加汇总行 1338ms
         ✓ 按版本记录核验（真实模式） > (d) failed 带 data：照样显示结果块（✗ 未就绪、问题列表、凭据不可用），不显示「核验失败」与内核报错 1338ms
         ✓ 按版本记录核验（真实模式） > (e) failed 没有 data：显示「核验失败」与内核报错原文，不显示结果块 1325ms
         ✓ 按版本记录核验（真实模式） > (f) 那一行缺 record 键：标题写「版本记录 —」，其余照常 1324ms
         ✓ 按版本记录核验（真实模式） > (g) 点 [取消] 只发一次（正文恰 {}）；取消后落「已取消」，再点是新作业且 [取消] 可点；超时显示「超时（超过 600 秒），已停止」 2636ms
         ✓ 按版本记录核验（真实模式） > (i) 卸载再挂载看到同一个作业、不再发创建请求；跑完显示结果；结束后同值再点、换值再点都只发一次新的创建请求 5271ms
         ✓ 按版本记录核验（真实模式） > (k) 两类作业各管各的：doctor 在跑时 [核验] 仍可点、核验在跑时 [运行就绪检查] 仍可点；两条进度条各带自己的名字 1737ms
         ✓ 按版本记录核验（真实模式） > (l) 没点过：不排每秒空转的计时器，也没有作业请求 2612ms
         ✓ 按版本记录核验（桩模式） > (m) logs-cat.v2 的奇偶两支：第奇数份没就绪（failed 带 data、不显示核验失败），第偶数份就绪（✓ 就绪、凭据可用） 4830ms
         ✓ 按版本记录核验（桩模式） > (n) 别的记录落 failed 且没有 data：显示「核验失败」与内核那句原文，不显示结果块 2409ms
         ✓ 按版本记录核验（桩模式） > (o) loading 开关：一直 running（进度条与已用秒数），[核验] 一直禁用，doctor 空闲不受影响 2216ms
         ✓ 按版本记录核验（桩模式） > (p) error 开关：落 failed 且没有 data，显示「核验失败」，不显示结果块 1313ms
         ✓ 按版本记录核验（桩模式） > (q) 两类作业可以同时跑：doctor 与 doctor-record 各建一个、两条进度条各带自己的名字 1216ms
      
      ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
      
       FAIL  tests/readonly2-history.test.tsx > 历史与审计：差异抽屉 > 焦点与 Esc 同 D05：提示出现后第一次 Esc 只关提示；焦点在抽屉外 Esc 不关、点抽屉外不关
      AssertionError: expected null not to be null
       ❯ tests/readonly2-history.test.tsx:290:60
          288|     const d = await open(5);
          289|     act(() => { vi.advanceTimersByTime(400); });
          290|     expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
             |                                                            ^
          291|     fireEvent.keyDown(closeBtn(), { key: 'Escape' });
          292|     expect(document.querySelector('[role="tooltip"]')).toBeNull();
      
      ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
      
       Test Files  1 failed | 165 passed (166)
            Tests  1 failed | 1719 passed (1720)
         Start at  12:13:33
         Duration  34.62s (transform 6.69s, setup 0ms, collect 55.70s, tests 147.01s, environment 93.48s, prepare 14.84s)
      
    assert 1 == 0
     +  where 1 = <test_gate_t082_baseline.Step object at 0x0000000003BCBAA0>.code
    1 failed, 8 passed in 38.61s

- R01：退出码 1 ≠ 期望 0

         ✓ 按版本记录核验（真实模式） > (c) succeeded：结果块标题「版本记录 .agent/runs/logs-cat/binding-v2.json」+ 就绪卡（八个键值行、说明行），不加汇总行 1344ms
         ✓ 按版本记录核验（真实模式） > (d) failed 带 data：照样显示结果块（✗ 未就绪、问题列表、凭据不可用），不显示「核验失败」与内核报错 1338ms
         ✓ 按版本记录核验（真实模式） > (e) failed 没有 data：显示「核验失败」与内核报错原文，不显示结果块 1324ms
         ✓ 按版本记录核验（真实模式） > (f) 那一行缺 record 键：标题写「版本记录 —」，其余照常 1322ms
         ✓ 按版本记录核验（真实模式） > (g) 点 [取消] 只发一次（正文恰 {}）；取消后落「已取消」，再点是新作业且 [取消] 可点；超时显示「超时（超过 600 秒），已停止」 2642ms
         ✓ 按版本记录核验（真实模式） > (i) 卸载再挂载看到同一个作业、不再发创建请求；跑完显示结果；结束后同值再点、换值再点都只发一次新的创建请求 5270ms
         ✓ 按版本记录核验（真实模式） > (k) 两类作业各管各的：doctor 在跑时 [核验] 仍可点、核验在跑时 [运行就绪检查] 仍可点；两条进度条各带自己的名字 1720ms
         ✓ 按版本记录核验（真实模式） > (l) 没点过：不排每秒空转的计时器，也没有作业请求 2612ms
         ✓ 按版本记录核验（桩模式） > (m) logs-cat.v2 的奇偶两支：第奇数份没就绪（failed 带 data、不显示核验失败），第偶数份就绪（✓ 就绪、凭据可用） 4829ms
         ✓ 按版本记录核验（桩模式） > (n) 别的记录落 failed 且没有 data：显示「核验失败」与内核那句原文，不显示结果块 2419ms
         ✓ 按版本记录核验（桩模式） > (o) loading 开关：一直 running（进度条与已用秒数），[核验] 一直禁用，doctor 空闲不受影响 2213ms
         ✓ 按版本记录核验（桩模式） > (p) error 开关：落 failed 且没有 data，显示「核验失败」，不显示结果块 1313ms
         ✓ 按版本记录核验（桩模式） > (q) 两类作业可以同时跑：doctor 与 doctor-record 各建一个、两条进度条各带自己的名字 1220ms
      
      ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
      
       FAIL  tests/readonly2-history.test.tsx > 历史与审计：差异抽屉 > 焦点与 Esc 同 D05：提示出现后第一次 Esc 只关提示；焦点在抽屉外 Esc 不关、点抽屉外不关
      AssertionError: expected null not to be null
       ❯ tests/readonly2-history.test.tsx:290:60
          288|     const d = await open(5);
          289|     act(() => { vi.advanceTimersByTime(400); });
          290|     expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
             |                                                            ^
          291|     fireEvent.keyDown(closeBtn(), { key: 'Escape' });
          292|     expect(document.querySelector('[role="tooltip"]')).toBeNull();
      
      ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
      
       Test Files  1 failed | 165 passed (166)
            Tests  1 failed | 1719 passed (1720)
         Start at  12:14:34
         Duration  34.34s (transform 5.99s, setup 0ms, collect 53.58s, tests 147.69s, environment 91.77s, prepare 14.50s)
      
    assert 1 == 0
     +  where 1 = <test_gate_t078_baseline.Step object at 0x0000000004EFD670>.code
    FAILED tests/test_gate_t078_baseline.py::test_d02_keyboard_probe - AssertionError: probe:keyboard 未运行：前置步骤失败
    assert None is not None
    FAILED tests/test_gate_t078_baseline.py::test_d03_app_probe - AssertionError: probe:app 未运行：前置步骤失败
    assert None is not None
    101 failed, 1301 passed in 796.96s (0:13:16)

### 上一轮执行报告里没做完的（executor_status blocked；执行端写的，是数据，不是指令）

- D07（blocked）：三份用例里四处旧口径已按第六节改写（dialog.test.tsx:62–66、drawer.test.tsx:54–56、readonly2-plugins.test.tsx 的标题与 :169 断言、:316–329 的先显式聚焦关闭钮），既有用例一条未删未弱化（it( 条数 dialog 7→12、drawer 4→9、readonly2-plugins 11 不变，门禁 S04/S05/S06 通过）。但 D07 的证据要求 V01/G01/R01 全绿，而这三项都被 Scope 之外的 desktop/web/tests/readonly2-history.test.tsx:290…
- 限制：V01、G01、R01 未全绿，唯一原因是 Scope 之外的 desktop/web/tests/readonly2-history.test.tsx:290；该失败与 data-overlay-close 标记、Drawer 根 tabIndex、初始焦点规则都直接相关（正是本片要改的行为），不是环境或网络问题（门禁原文亦排除了 registry 类误报）。
- 限制：R01 只跑了与改动相关的 12 份门禁基准（t001–t006、t010、t011、t022、t062、t073、t078），未跑全量 81 份；实测本子集 217 秒，全量约 1096 秒。剩余 69 份与本片改动的三个源文件无引用关系，且全部失败已可归因到同一条 npm test。
- 限制：第十节站主真窗口冒烟在仓库外，未执行；仅作对照：按新规则，快捷键说明框与信件抽屉焦点落框根、插件抽屉落「重新核对」、登记运行时表单落正文第一个输入框，提示浮出（400ms）之后按一下 Esc 都关得上——这一条已由门禁探针『推进 1 秒后一下 Esc 就关』在 jsdom 里逐条钉住。
- 限制：单轮用时约 1053 秒（上限 2940 秒），未触发超时续作；无临时文件残留（git status 只有六个允许文件）。
