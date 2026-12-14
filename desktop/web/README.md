# Themis Tally · desktop/web

桌面端 Web 渲染层（React 18 + TypeScript strict + Vite + Vitest），涵盖设计令牌、W4 契约检查、原子组件、浮层与焦点、表单与数据原子、10 栏管理台页面、R1–R4 订阅账号/自动匹配/全局模式交互以及工作台写操作流。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm ci` | 按锁文件可复现安装依赖 |
| `npm run dev` | 本地开发服务器（Vite） |
| `npm run build` | 先 `tsc --noEmit` 再 `vite build`，产物在 `dist/` |
| `npm test` | `vitest run`，跑 `src`、`tests`、`gate-probe` 三处测试 |
| `npm run typecheck` | 只跑 `tsc --noEmit` |
| `npm run check:contract` | W4 契约检查：`node scripts/token-contract.mjs` |

## 目录约定

```text
desktop/web/
  index.html            # 只一个外部 module script，无内联脚本/样式，不写 data-theme
  src/
    main.tsx            # 挂载 App，引入 fonts.css / tokens.css / base.css
    App.tsx / App.css   # 应用框架：标题栏 + 全局配置横幅 + 内容区 + 底部 Tab 栏；组件陈列页在 #/showcase
    styles/
      tokens.css        # 只有 --tt-* 自定义属性与 color-scheme
      base.css          # 基础样式，重置一律包进 :where()
      fonts.css         # 随包字体的两条 @font-face（等距更纱黑体 SC）
    components/         # 基础组件、浮层组件、表单与数据原子组件
      field/            # useFieldA11y、useToggle，不从 index 导出
      overlay/          # 浮层挂载、可聚焦查询与焦点管理，不从 index 导出
    showcase/           # 组件陈列页（*Showcase.tsx）
    shell/              # 应用框架：router/routes/shortcuts/theme、TitleBar/Logo/ShellMenu/TabBar/PageFrame 等
    shellpages/         # 外壳页视图：FirstRunView（含全局配置模式入口）、SettingsView、ServiceStatusView
    pages/              # 10 个管理台 Tab 页面 + AccountsSection（R1 订阅账号）+ RoleMatcherModal（R3 智能匹配）
    writes/             # 写操作确认流、ProfileForm（含订阅账号选择）、RoleBindForm、HubBindForm、双步确认对话框
    mock/               # ?mock= 离线预览夹具数据层
    api.ts              # 真实服务与 mock 双模式数据层（覆盖只读、双步写、作业、账号、匹配、全局上下文与 Hub 工作台）
    domain/
      attemptStates.ts  # 17 个已知 attempt 状态 + 未知兜底
    icons/              # Lucide 图标（React 组件）
  scripts/
    token-contract.mjs  # W4 契约检查（Node，零依赖）
  tests/                # Vitest 测试套件（组件、页面、外壳页、写操作、R1–R4 交互、无网络静态检查等）
  public/
    licenses/           # Lucide ISC 与 Sarasa Gothic OFL 许可原文
  fonts/                # 随包字体，只读，来源与哈希见 fonts/SOURCE.md
  THIRD_PARTY_NOTICES.md
```

## 令牌规则

- 所有颜色、字体、圆角、时长一律取 `--tt-*` 令牌，不写死十六进制、颜色函数或命名颜色。
- 基础重置（`base.css` 里的元素重置）一律包进 `:where()`，特异性降到 0，避免盖过组件的单类规则；`tests/base-reset.test.ts` 会持续核查。
- 主题缺省为**暗色**；亮色 `data-theme="light"`，跟随系统 `data-theme="system"`；由标题栏主题菜单切换（`src/shell/theme.ts` 的 `applyTheme` / `applyDensity`）。外观由桌面外壳持久保存并向所有窗口实时广播。
- `npm run check:contract` 扫描 `src/**/*.{css,ts,tsx}`（排除 `tokens.css` 与 `*.test.*`）：
  - 规则 1（未定义变量）：出现的每个 `--tt-…` 都必须在 `tokens.css` 定义。
  - 规则 2（写死颜色）：十六进制、颜色函数、作为颜色属性取值的命名颜色一律判违规。

## 应用框架、路由与数据层

- 自写 hash 路由（不装 `react-router`）：`#/overview` 总览、`#/tasks` 任务、`#/roles` 角色与模型、`#/hub` 七端与信箱、`#/runtimes` CLI 运行时、`#/secrets` 凭据、`#/logs` 日志与用量、`#/plugins` 插件、`#/history` 历史与审计、`#/settings` 设置；`#/showcase` 组件陈列。快捷键 `Ctrl+1…9` 切前 9 个 Tab，`Ctrl+,` 切设置。
- 真实模式下经 `src/api.ts` 与本机服务（`ts/packages/ui`，仅绑 `127.0.0.1`）通信，支持只读视图、SSE 实时推送、异步作业、双步预览确认写操作、订阅账号管理（`AccountsSection`）、角色职责匹配（`RoleMatcherModal`）、全局配置模式（`/api/v1/context`）及 Hub 工作台（新建主任务、启动调度、正式集成、JEV 决策模式配置）。
- `?mock=` 夹具开关（`src/mock/scenario.ts`）支持 `data`、`loading`、`empty`、`error`、`offline` 五态离线演示。

## 门禁探针目录（Q4）

`gate-probe/`（被根 `.gitignore` 忽略）用于门禁端投放临时探针：文件名 `probe-<唯一标识>.test.tsx`，`vite.config.ts` 的 `test.include` 已覆盖 `gate-probe/**/*.test.{ts,tsx}`；运行 `npm test -- gate-probe/<文件名>`。

## 状态表与 TS 内核一致性

`src/domain/attemptStates.ts` 中的 `ATTEMPT_STATES` 与 TS 调度器内核（`ts/packages/dispatcher/src/`）及本机服务契约（`ts/packages/ui/test/`、`ts/packages/contracts/test/`）保持一致。改动状态集合、路由或壳层契约后，请同步运行桌面端与 TS 工作区测试套件：

```bash
# 前端单测与契约检查
npm --prefix desktop/web test
npm --prefix desktop/web run check:contract

# 桌面外壳契约测试
npm --prefix desktop/shell test

# TS 内核与 UI 服务套件（唯一工作区测试运行器为 bun test）
cd ts && bun run test
```
