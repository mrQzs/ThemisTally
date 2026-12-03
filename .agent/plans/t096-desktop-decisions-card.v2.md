# TASK: t096-desktop-decisions-card

<!-- 路线图 C6：决策端（JEV）配置卡（只读）。服务侧给 /config 的 decisions 做投影并逐字段补白名单；
     前端在「角色与模型」页加一张只读卡「决策端（JEV）」，显示模式、模型、端点、凭据变量与凭据状态、时限、预算、决策点。
     v2：按审核 B1 把「CONFIG_ALLOW 既有九条」改成「既有八条」（基线实数），并写明末尾追加的是九条。 -->

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: 694575ab476183527ddcb83dfcf2c72fb4308c52
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
「角色与模型」页出现一张只读卡「决策端（JEV）」：显示决策模型的生效模式（off / shadow / on，各带一句中文说明）、配置里写的模式、模型、端点（只显示协议与主机，不显示路径与查询串）、凭据变量名、该变量在凭据页里录没录入、单次时限、预算与启用的决策点；配置里若有疑似凭据或配置写错，卡片只显示内核的报错原文，不显示任何值。服务侧的 `/api/v1/config` 把 decisions 摘要投影成固定的 11 个键（secret 下 4 个，file_dir 不再出现），并逐字段登记白名单：越界的枚举与令牌形状的值一律变成 `<redacted>`。全片没有任何写入口、按钮与链接。

## Non-goals
- 不做任何写入口：不改模式、不改模型、不改凭据、不加按钮与链接（本片是只读卡）。
- 不改内核与 `scripts/**`（`scripts/kit_config.py`、`scripts/codekit/decisions.py`、`scripts/pi_dispatch.py` 一字不动），不改 `ts/packages/config`（内核的 TS 移植，有对拍契约）。
- 不加依赖、不改 `ts/package.json`、`ts/bun.lock`、`desktop/web/package.json`、`desktop/web/package-lock.json`。
- 不新增服务路由：`/api/v1/config` 的路由名、路径、时限与路由条数（28 条）一字不改。
- 不改 `desktop/web/src/pages/RolesPage.tsx`（t053 S05 逐字钉住它的 import 块），不改 `roles-logic.ts`、`roles-styles.css`（t047/t038 钉住），不改 `ts/packages/ui/src/routes.ts`、`server.ts`。
- 不调用、不探测决策模型（不联网、不花钱）；不显示任何凭据的值；不把内核的默认时限（4 秒）与默认预算（20 秒）抄进前端。
- 不在 `src/mock` 下加 JSON（t038 钉死恰好 14 份 JSON）；夹具只写成 .ts。
- 不改任何既有测试文件的期望值（本片只新增两个测试文件）。

## Repository facts
以下事实都在本回合的工作目录里逐条读过（行号按基线 eac1903a）。

### 入口与调用关系
- 内核：`scripts/kit_config.py:1053–1071` 的 `_decisions_summary(config, repo)` —— 交出 `{mode, configured_mode, reason, marker_present, model, base_url, points, env_var_name, battery_lock, secret}`；`secret` 是 `_store.describe(...)` 的结果（name/source/store_mode/system_backend/file_dir）；配置里疑似凭据时只交 `{error: 原文}`，配置写错时也只交 `{error: 原文}`。`scripts/kit_config.py:1038–1050` 的 `_effective()` 给出 `keys` 数组：每项 `{key, value, source, default, description}`，内核里 `decisions` 这一项的 `value` 就是配置里 decisions 段的对象（没配时 value 是 null、source 是 default）。
- 决策端的语义：`scripts/codekit/decisions.py:44` `MODES = ('off','shadow','on')`；`:47` `POINTS = ('report-screen','mutation-equivalence','run-health')`；`:460–531` 的 `settings_from_config` 给出 reason 的七个取值 `not_configured / configured_off / configured / marker / plugin_disabled / permission_missing / plugin_missing`；`:445–456` 的 `_check_base_url` 只收 `https://host[:port]` 或回环地址的 `http`（不收路径、查询串、片段与用户名）；`:497` model 正则是 `^[A-Za-z0-9][A-Za-z0-9._:/~-]{0,99}$`；`:884–898` battery_lock 取值是 `ok / drift / link / null`。模式的中文语义照 `docs/themis-tally-2.6-决策插件.md` §4.3：off 不调用决策模型；shadow 调用并记录、不改输出与退出码；on 的答案进提示位置。疑似凭据的报错原文是 `scripts/pi_dispatch.py:3230` 的 `SECRET_CONFIG_MESSAGE`（只列键路径，不带取值）。
- 服务：`ts/packages/ui/src/readroutes.ts:108` 的 `api.config.get` → `config show --json`；`:547–550` 是这条路由（`exact('/api/v1/config')`，时限 `DEFAULT_TIMEOUT` 30 秒，白名单 `CONFIG_ALLOW`）；`:768–795` 的 `READ_ROUTE_SPECS` 共 28 条；`:730–760` 的 hub turns 路由给出了「跑完 → 解析 → synthetic → completedResponse」的接法。`ts/packages/ui/src/kernelenvelope.ts:119–132`：`synthetic` 给了就不解析 stdout；`ts/packages/ui/src/redaction.ts` 的 `hubTurnsData` 是「先投影拦下多出来的键」的先例。
- 脱敏口径：`ts/packages/base/src/secrets.ts:139` 与 `:254` —— 落在敏感键（如 `secret`）下的字符串默认整个变成 `<redacted>`，普通字符串只遮令牌形状，数字与布尔原样放行；`redaction.ts` 的 `CONFIG_ALLOW` 现**八条**（`decisions.env_var_name` 一条、`decisions.secret` 的四项、`keys` 里 `env_remove` / `env_keep` / `decisions.api_key_env` 各一条），`decisions.secret.file_dir` 故意不登记（它落在 secret 键下，照样被遮掉）。
- 前端：`desktop/web/src/api.ts` —— `read(command, produce)`（`:728–732`，`?mock=loading` 挂起、`?mock=error` 给错误信封、其余交给 produce）、`liveClient()` 为 null 时走夹具分支、`:967` 的 `listSecrets()`（真实 `GET /api/v1/secrets`，时限 120 秒）、`:849` 的 `getHubRoles()` 是「真实 GET + 夹具 read」的标准写法。`desktop/web/src/pages/readonly1/roles-RolesView.tsx` 是只收数据与回调的视图（从 `../../api` 只 `import type`）；`desktop/web/src/pages/RolesPage.tsx` 的 `loadRoles` 是并行四读（roles/profiles/presets/hub），另有单独一次 `getQuizsLive`。`desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx` 是「组件自己取数」的先例（自己引 `getHubTurns`）。`desktop/web/src/pages/readonly2/secrets-logic.ts` 的 `sourceTag(source)` 把 env/credential_store/file/none 映射成标签文字。`desktop/web/src/components/KeyValueList.tsx` 收 `{label, value, mono?}` 数组；`common-Section.tsx` 的 `Section` 收 `title` 与 children。`desktop/web/src/mock/hub-roles.ts` 是 .ts 桩的写法（只 `import type`，不产生运行时循环）。

### 工具链与锁文件
- 服务端在 `ts/`：Bun 工作区（`packageManager: bun@1.4.2`），vitest 2.1.8、typescript 6.0.3；装依赖用 `bun install --frozen-lockfile`（cwd `ts`），跑测试用 `node node_modules/vitest/vitest.mjs run packages/ui/test`（cwd `ts`），类型检查用 `node node_modules/typescript/bin/tsc -p tsconfig.json`（cwd `ts`）。`ts/package.json` 的 `test` 脚本是 `vitest run`。
- 前端在 `desktop/web/`：npm 工程，`npm test` = `vitest run`（vitest 2.1.8、typescript 5.6.3、jsdom 25.0.1、@testing-library/react 16.1.0），`npm run typecheck` = `tsc --noEmit`；装依赖用 `npm ci --no-audit --no-fund`（cwd `desktop/web`）。
- 门禁在仓库根：`python -m pytest tests/test_gate_tNNN_baseline.py -q`。

### 门禁钉住面（逐条搜过）
- `tests/test_gate_t038_baseline.py`：S01 钉死 `src/mock` 下**恰好 14 份 JSON**（夹具只能写成 .ts）；S05 的 `rolesview_problems` 要求 RolesView 里「角色卡网格 → `<HubPosts` → `<ProfilesTable`」的先后次序、且从 `../../api` 只许 `import type`；S08 按字节冻结 `roles-styles.css` 的前缀。
- `tests/test_gate_t045_baseline.py` S06：RolesView 里 `<HubPosts hub={data.hub} profiles={data.profiles.profiles} reload={reload} … />` 的写法与「从 `../../api` 只 import type」。
- `tests/test_gate_t048_baseline.py` S02：RolesViewProps 的既有 prop 一字不改、`<HubPosts … live={live} />` 逐字、不出现内联 style、从 `../../api` 只 import type。
- `tests/test_gate_t051_baseline.py` S08：RolesView 给每张卡传 `candidates` 与 `reload`、从 `../../api` 只 import type。
- `tests/test_gate_t053_baseline.py` S05：`RolesPage.tsx` 的 import 块与四句 JSX 逐字（本片一个字都不许改 RolesPage）。
- `tests/test_gate_t009_baseline.py`：`ALLOWED_API_READS` 只作用于 `PAGE_FILES`（overview / roles / runtimes 三个页面文件），本片不改这三个页面文件；`NEW_SOURCE_FILES` 是固定名单，本片的新文件不在其中；全部 `src` 下的 ts/tsx 文件不许出现四个网络词与 sink 词（`fetch` 等），新文件一律走 `api.ts` 的读函数。
- `tests/test_gate_t016_baseline.py`：`redaction.ts` 里 `allowEnvName / allowEnum / allowId / usedByShape` 与若干字面量（`credential_env`、`env_var_name`、`used_by`、`credential_store`、`windows-credential-manager`、枚举值 `"env" "none" "system" "off" "file"`）必须在；本片只追加，不删。
- `tests/test_gate_t017/t018/t019/t042_baseline.py`：读路由的名字、路径与时限表（本片一条路由都不增不减）。
- `tests/test_gate_t031/t042/t072/t073/t076_baseline.py`：`HUB_ROLES_ALLOW`（15 条）、`QUIZS_PROVIDERS_ALLOW`（4 条）、`QUIZS_LIVE_ALLOW`（8 条）、`HUB_STATUS_ALLOW`（21 条）、`HUB_LETTERS_ALLOW`（11 条）、`PLUGINS_VERIFY_ALLOW`（8 条）的条数、次序与校验器一字不改；`redaction.ts` 里两条变异锚点（`[['running_turns','*'], allowPreviewText],` 与 `[['hub_changes','*','after','model'], allowPreviewName],`）全文件各只能出现一次 —— 本片新增的内容不得重复这两行。
- `tests/` 里**没有**任何门禁钉 `CONFIG_ALLOW` 的条数或路径（grep `CONFIG_ALLOW` 零命中）→ 服务侧补白名单不推旧门禁。
- `ts/packages/ui/test/redaction-routes.test.ts` 的 /config 既有断言：`decisions.env_var_name` 原样、`decisions.secret` 的 name/source/store_mode 原样、`file_dir` 不出现在响应里、`keys[0].value` 里的令牌被遮 —— 本片的投影与这四条一致，照旧通过。
- `desktop/web/tests/page-static.test.ts`（固定文件名单）、`desktop/web/tests/cleanup1-static.test.ts`（扫 `src/components` 与两个 readonly 目录：动作说明表只在 `actionTitle.ts`、`'undeclared'` 只在 `ActorTag.tsx`、`'（UTC '` 只在 `RelativeTime.tsx`、禁词与内联 style）、`desktop/web/tests/live-api.test.ts`（18 个读函数的真实分支断言，本片不改这个文件）、`desktop/web/tests/page-roles.test.tsx`（只测单个组件，不挂 RolesView）。

### 规划假设的核实结论
- A1 成立：在 RolesView 的 `<HubPosts … />` 之后、`<ProfilesTable … />` 之前加一行 `<DecisionsCard />`，不破坏 t038 S05 的次序（网格 < HubPosts < ProfilesTable 仍成立）、t045 S06、t048 S02、t051 S08、t023 的 `<ProfilesTable … reload … />` 断言；RolesView 从 `../../api` 仍然只 import type（卡片自己取数）。
- A2 成立：t009 的 `view_api_problems` 只扫三个页面文件（本片不改），新文件不在 `NEW_SOURCE_FILES` 里；卡片无按钮、无链接、无输入框，t009 的角色页探针（可用按钮白名单、D08 表结构）照旧成立。
- A3 成立：`api.config.get` 的路由名、路径、时限、条数注释与 `READ_ROUTE_SPECS` 一字不改；改的只是处理器内部（解析 → 投影 → synthetic）。t016/t017/t018/t019/t042 的路由表照旧通过。
- A4 成立：`redaction-routes.test.ts` 的四条 /config 断言与新投影一致；`redaction.test.ts` 直接测 `redactJson`，不经投影，不受影响。
- A5 成立：`redaction.ts` 只追加（白名单条目、两个新校验器、一个新投影函数），既有字面量与两条变异锚点都留着。
- A6 成立：`desktop/web/src/live/mode.ts` 的 `setLiveClientForTests(client | null | undefined)` 可以注入假客户端；新测试文件里用它做真实模式用例，用完在自己的 `afterEach` 里复位。
- A7 定案：`decisions.error` 登记 `allowPreviewText`（自由文字、原来就不像凭据才放行）；内核的报错原文只列键路径、不带取值，过 `redactSecrets` 之后原样。若实测发现原文被遮，改成新登记的 `allowDecisionError`（只多一条白名单条目），并在执行报告里写明。

### 基线检查
合同端只有只读工具，没有 shell，没有跑 npm 与 pytest。上面的结论都是逐文件只读核对得出的。合同检查在基线上的结果由内核在执行之前跑过并记录（基线检查记录 `.agent/runs/t096-desktop-decisions-card/baseline/01/`）：本片门禁基准 G01 在基线上红（13 个用例全是断言失败，没有收集失败、没有环境错；红的原因是新文件与新记号还不存在），V01/V04 在基线上红（目标测试文件尚不存在），V02/V03/V05/V06 与回归 R01 在基线上已绿。**执行端不必在动手前再跑一遍整套测试**，直接按 Steps 实现，最后跑 Validation commands。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/redaction.ts
  - ts/packages/ui/src/readroutes.ts
  - desktop/web/src/api.ts
  - desktop/web/src/pages/readonly1/roles-RolesView.tsx
- allowed_new_files:
  - ts/packages/ui/test/config-decisions.test.ts
  - desktop/web/src/mock/config.ts
  - desktop/web/src/pages/readonly1/roles-decisions-logic.ts
  - desktop/web/src/pages/readonly1/roles-DecisionsCard.tsx
  - desktop/web/tests/page-decisions.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t096_*.py
  - tests/test_gate_t0*_baseline.py
  - scripts/**
  - ts/packages/config/**
  - ts/packages/base/**
  - ts/packages/contracts/**
  - desktop/shell/**
  - desktop/web/src/pages/RolesPage.tsx
  - desktop/web/src/pages/readonly1/roles-logic.ts
  - desktop/web/src/pages/readonly1/roles-styles.css
  - desktop/web/src/pages/readonly2/secrets-logic.ts
  - desktop/web/src/pages/readonly2/secrets-SecretsView.tsx
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - ts/package.json
  - ts/bun.lock
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 服务侧 · 投影（`ts/packages/ui/src/redaction.ts`）
- 新增并导出 `export function configDecisionsData(parsed: PyValue): PyValue`，写法照同文件的 `hubTurnsData`：
  - `parsed` 不是 Map → 原样返回；`parsed` 里没有 `decisions` 键 → 原样返回；`decisions` 的值不是 Map → 原样返回（不猜、不补 null）。
  - 否则**新建**一个顶层 Map（照抄 parsed 的其它键），把 `decisions` 换成投影后的 Map：
    - decisions 只保留这 11 个键，**缺键不补 null**：`mode`、`configured_mode`、`reason`、`marker_present`、`model`、`base_url`、`points`、`env_var_name`、`battery_lock`、`secret`、`error`。
    - `secret` 的值是 Map 时，只保留 4 个键：`name`、`source`、`store_mode`、`system_backend`（`file_dir` **不出现**，不是被遮掉而是不在响应里）；`secret` 不是 Map 时原样保留该值。
  - 不改内核交出来的原对象：顶层与 secret 都新建 Map，不就地删键。
  - `/config` 的**其它顶层键**（`keys` 等）一字不动。

### 服务侧 · 白名单（`ts/packages/ui/src/redaction.ts` 的 `CONFIG_ALLOW`）
- 既有**八条**一字不动（`decisions.env_var_name` 一条、`decisions.secret` 的四项、`keys` 里 `env_remove` / `env_keep` / `decisions.api_key_env` 各一条），在**末尾追加九条**（顺序照下面），每条在注释里写明取值出处。这九条的**路径、校验器与次序**是硬要求；源码里的引号形式（单引号或双引号）不承载语义，照本文件既有风格写即可。
  1. `[['decisions','mode'], allowEnum('off','shadow','on')]`
  2. `[['decisions','configured_mode'], allowEnum('off','shadow','on')]`
  3. `[['decisions','reason'], allowEnum('not_configured','configured_off','configured','marker','plugin_disabled','permission_missing','plugin_missing')]`
  4. `[['decisions','marker_present'], allowEnum(true,false)]`
  5. `[['decisions','model'], allowDecisionModel]`（新导出的校验函数）
  6. `[['decisions','base_url'], allowDecisionBaseUrl]`（新导出的校验函数）
  7. `[['decisions','points','*'], allowEnum('report-screen','mutation-equivalence','run-health')]`
  8. `[['decisions','battery_lock'], allowEnum('ok','drift','link',null)]`
  9. `[['decisions','error'], allowPreviewText]`
- 两个新校验器（都 `export function`，注释注明出处是 `scripts/codekit/decisions.py`）：
  - `allowDecisionModel(value)`：是字符串、过 `/^[A-Za-z0-9][A-Za-z0-9._:/~-]{0,99}$/u`、且 `tokenShaped(value)` 为假。
  - `allowDecisionBaseUrl(value)`：是字符串；`new URL(value)` 能解析；协议是 `http` 或 `https`；`http` 只允许 hostname 是 `127.0.0.1`、`::1` 或 `localhost`；username 与 password 为空；search 与 hash 为空；pathname 是空串或 `/`；端口不是 0；且 `tokenShaped(value)` 为假。
- `keys` 里 `[key=decisions]` 的 `value.timeout_seconds` 与 `value.budget_seconds` **不登记**：数字与布尔照 `redactJson` 的缺省口径原样放行（登记成整数校验反而会把 4.0 这类小数遮掉）。既有三条 `keys` 白名单（`env_remove` / `env_keep` / `api_key_env`）不动。
- 白名单只为「放行形状正确且不是凭据的值」开口子；命中路径但校验不通过的值一律变成 `<redacted>`。

### 服务侧 · 路由接线（`ts/packages/ui/src/readroutes.ts`）
- 只改 `api.config.get` 这条路由的 handler，**路由名、方法、路径、时限（30 秒）、argv、路由条数注释与 `READ_ROUTE_SPECS` 一字不改**：
  - 跑 `['config','show','--json']`；解析 stdout；**解析不出且退出码是 0** → 回 500「内核输出不是合法的 JSON」（与既有语义一致）。
  - 其余情形走 `completedResponse`：`json: false`、`synthetic: parsed === undefined ? null : configDecisionsData(parsed)`、`allow: CONFIG_ALLOW`。
  - 退出码非 0 但 stdout 是合法 JSON 时，照旧回 200 与该 JSON（经投影与白名单）。
- 不新增路由、不改 `routes.ts` 与 `server.ts`。

### 前端 · 读函数（`desktop/web/src/api.ts`）
- 新增三个类型与一个函数，既有导出与既有函数**一字不改**：
  - `export interface ConfigDecisions`：`mode?`、`configured_mode?`、`reason?`、`marker_present?`、`model?`、`base_url?`、`points?`、`env_var_name?`、`battery_lock?`、`error?`（除了 `points` 是 `string[]`，其余都是可空的可选字段；越界的枚举值服务会遮成 `<redacted>`，所以都按普通字符串收，不用字面量联合把它挡在类型外）。**不声明 `secret`**：前端不读 `secret`（凭据状态走 `listSecrets()` + `sourceTag()`），服务仍会回 secret 四项，`file_dir` 不出现。
  - `export interface ConfigKeyRow`：`key: string`、`value: unknown`、`source?`、`default?`、`description?`。
  - `export interface ConfigData`：`decisions?: ConfigDecisions | null`、`keys?: ConfigKeyRow[] | null`，并带 `[key: string]: unknown`（服务的 /config 还有别的顶层键）。
  - `export function getConfig(): Promise<Envelope<ConfigData>>`：真实分支 `client.get<ConfigData>('/api/v1/config', undefined, 30)`，失败不回落桩；夹具分支 `read(['config','show','--json'], …)`，产出 `okEnvelope(['config','show','--json'], clone(CONFIG_MOCK))`；`?mock=empty` 时给 `{ decisions: null, keys: [] }`。
- 夹具桩 `desktop/web/src/mock/config.ts`（新，**只能写成 .ts**，不加 JSON；只 `import type { ConfigData } from '../api';`，不产生运行时循环）：导出一份默认样例 —— `decisions` 给 `mode: 'shadow'`、`configured_mode: 'shadow'`、`reason: 'configured'`、`marker_present: false`、`model: 'jev-1.13.0'`、`base_url: 'https://api.typesafe.ai'`、`points: ['report-screen','mutation-equivalence','run-health']`、`env_var_name: 'TYPESAFE_API_KEY'`、`battery_lock: 'ok'`、`secret` 四项（name/source/store_mode/system_backend，**没有 file_dir**）；`keys` 给一条 `key: 'decisions'` 的行，`value` 里带 `api_key_env`、`model`、`timeout_seconds: 4`、`budget_seconds: 20`、`max_state_chars`、`points`。

### 前端 · 纯函数（`desktop/web/src/pages/readonly1/roles-decisions-logic.ts`，新文件，不碰 `roles-logic.ts`）
- `decisionsModeText(mode)`：`off` → `off · 关闭：不调用决策模型。`；`shadow` → `shadow · 影子：调用并记录，不改输出与退出码。`；`on` → `on · 生效：答案进入提示位置。`；其它值或缺 → `—`（占位符）。
- `decisionsReasonText(reason)`：`not_configured` → `没有配置 decisions，默认关闭。`；`configured_off` → `配置里写的是 off。`；`configured` → `配置里写的就是这个模式。`；`marker` → `存在标记文件 .agent/DECISIONS_OFF，等同关闭。`；`plugin_disabled` → `插件没启用（plugins.enabled 里没有 decisions），等同关闭。`；`permission_missing` → `权限里没有 network-decisions，等同关闭。`；`plugin_missing` → `插件目录不存在，等同关闭。`；其它值或缺 → `—`。
- `decisionsEndpointText(baseUrl)`：用 `new URL(value)` 取 `origin`（带协议与端口）；解析不出或缺 → `—`。内核保证 base_url 没有路径与查询串，这一步是兜底。
- `decisionsPointsText(points)`：用 `、` 连接；空列表或缺 → `无`。
- `decisionsSecondsText(value)`：是有限数字 → `<数字> 秒`（例如 `4 秒`）；缺、null 或不是数字 → `缺省`。前端**不抄**内核的 4 秒 / 20 秒常量。
- `decisionsCredentialText(status, source?)`：`loading` → `读取中`；`error` → `读不出`；`missing` → `未录入`；`found` → `已录入（<来源标签>）`，来源标签取 `sourceTag(source).label`（从 `../readonly2/secrets-logic` 引 `sourceTag`，照 `hub-TurnsPanel.tsx` 引 readonly2 纯函数的先例）。
- 这个文件里不出现四个网络词、内联 `style`、`role=status`、`matchMedia` 一类禁用接口，也不写死颜色。

### 前端 · 卡片（`desktop/web/src/pages/readonly1/roles-DecisionsCard.tsx`，新文件）
- 自己取数：挂载时并行调 `getConfig()` 与 `listSecrets()`（都是 `api.ts` 的读函数），卸载之后不再写状态；两个读各自一份状态，互不牵连（凭据读慢不影响配置那几行）。
- 渲染 `Section` 的 `title` 逐字 `决策端（JEV）`，里面放 `KeyValueList`；**没有按钮、链接与输入框**，也没有 `<pre>`。
- 行（标签逐字，顺序逐字）：`模式`、`配置的模式`、`未生效的原因`、`模型`、`端点`、`凭据变量`、`凭据状态`、`时限`、`预算`、`决策点`。
  - `模式` 的值是 `decisionsModeText(decisions.mode)`。
  - `配置的模式` 的值是 `configured_mode` 的原文（off / shadow / on），缺 → `—`。
  - `未生效的原因` **只在** `reason` 是 `marker` / `plugin_disabled` / `permission_missing` / `plugin_missing` 之一时出现，值是 `decisionsReasonText(reason)`；其它 reason 不出这一行。
  - `模型` 是 `model` 原文，缺 → `—`；`端点` 是 `decisionsEndpointText(base_url)`；`凭据变量` 是 `env_var_name` 原文，缺 → `—`。
  - `凭据状态`：先在 `listSecrets()` 的 `secrets` 里找 `used_by` 含 `{kind:'decisions'}` 的那一行；找不到再按 `name` 等于 `env_var_name` 找；都没有 → `未录入`。找到且 `source` 不是 `none` → `已录入（<来源标签>）`；`source` 是 `none` → `未录入`。凭据读还在飞 → `读取中`；凭据读失败（信封 ok 为假）→ `读不出`。
  - `时限` 与 `预算`：从 `keys` 里 `key` 等于 `decisions` 的那一行的 `value` 里取 `timeout_seconds` 与 `budget_seconds`（`value` 不是对象或键不存在时按缺省算），值是 `decisionsSecondsText(...)`。
  - `决策点` 是 `decisionsPointsText(decisions.points)`。
- **配置报错**：`decisions.error` 是非空字符串时，卡片**只显示这一段原文**（内核原文逐字，一个字都不改、不加前缀、不加标点），不显示上面任何一行。
- **配置读不出**（信封 ok 为假）：卡片只显示一行 `没能读到决策端配置：命令 config show --json 返回退出码 <N>。`，后面跟同一段里的 `messages`（用 `；` 连接，放在同一个 `<p>` 里；不出现 `<pre>`）。`<N>` 取信封里的 `exit_code`；`exit_code` 是 null（超时）时那里照写 `null`，句式与数字时相同。
- 卡片的内容由 `roles-decisions-logic.ts` 的纯函数算出来，组件里不写业务判断。

### 前端 · 接线（`desktop/web/src/pages/readonly1/roles-RolesView.tsx`）
- 加一条 import `import { DecisionsCard } from './roles-DecisionsCard';` 与一行 `<DecisionsCard />`，位置在 `<HubPosts … />` 之后、`<ProfilesTable … />` 之前。
- 既有 JSX、`RolesViewData`、`RolesViewProps` 一字不改；从 `../../api` 仍然只 `import type`（不新增 api 的导入）；不出现内联 `style`；不引入新的 CSS 文件（用现成的 `Section` 与 `KeyValueList` 的类）。
- `RolesPage.tsx` 一个字都不改。

### 正常输入 / 边界输入 / 错误与重试
- 正常输入：`/config` 给出完整的 decisions 摘要、`/secrets` 给出凭据清单 → 卡片显示上面十行（`未生效的原因` 按条件出现）。
- 边界输入：`decisions` 整个缺失、`keys` 里没有 `decisions` 那一行、`points` 为空数组、`mode` 是服务遮过的 `<redacted>` → 对应的行显示 `—` / `缺省` / `无` / 模式行的 `—`，卡片不崩、不报错。
- 错误与重试：配置读失败 → 只显示那一行报错；凭据读失败 → 只把「凭据状态」那一行显示成 `读不出`，其余行照常；两个读都不 reject 到界面（读函数本身给的是信封）。
- 并发、取消与状态变化：卡片只读两个读，没有取消与重试入口；卸载之后到达的回应不写状态（`alive` 标志照 `hub-TurnsPanel.tsx` 的写法）。页面刷新（reload）会重新挂载卡片并重读。

### 兼容性
- **本片不推翻任何旧门禁断言，也不推旧门禁一代**：没有 gate_compat 条目。
- 照旧成立、逐条点名：t038 S01（`src/mock` 恰好 14 份 JSON）与 S05（RolesView 的次序与「只 import type」）与 S08（`roles-styles.css` 不动）；t045 S06；t048 S02；t051 S08；t053 S05（`RolesPage.tsx` 的 import 块逐字）；t009（`ALLOWED_API_READS` 只管三个页面文件；新文件不在 `NEW_SOURCE_FILES`；全部 src 不出现网络词与 sink 词）；t016（`redaction.ts` 的既有字面量）；t017/t018/t019/t042（读路由名、路径与时限表）；t031/t042/t072/t073/t076（既有白名单的条数、次序与两条变异锚点）；`ts/packages/ui/test/redaction-routes.test.ts` 的四条 /config 断言；`desktop/web/tests/page-static.test.ts`、`cleanup1-static.test.ts`、`live-api.test.ts`、`page-roles.test.tsx` 的既有断言。
- 既有测试一律不删、不跳、不改期望值；本片对包内测试只做**新增**（两个新文件）。
- 服务对前端的形状变化：`/api/v1/config` 的 `data.decisions` 现在最多 11 个键、`data.decisions.secret` 最多 4 个键（`file_dir` 从「被遮掉」变成「不出现」）；前端没有既有代码读 /config（改之前一个地方都没有读它），所以没有既有消费者受影响。

## Steps
1. 读 Repository facts 里的文件（`ts/packages/ui/src/redaction.ts`、`ts/packages/ui/src/readroutes.ts`、`ts/packages/base/src/secrets.ts`、`scripts/kit_config.py:1038–1071`、`scripts/codekit/decisions.py:44–47` 与 `:445–531`、`desktop/web/src/api.ts`、`desktop/web/src/pages/readonly1/roles-RolesView.tsx`、`desktop/web/src/pages/readonly1/hub-TurnsPanel.tsx`、`desktop/web/src/pages/readonly2/secrets-logic.ts`、`desktop/web/src/components/KeyValueList.tsx`、`desktop/web/src/mock/hub-roles.ts`），确认签名与本基线一致；不一致就停下并报告，不要自己改事实。
2. **`ts/packages/ui/src/redaction.ts`**：新增 `allowDecisionModel`、`allowDecisionBaseUrl` 两个导出的校验函数与 `configDecisionsData` 投影函数（照 `hubTurnsData` 的写法）；在 `CONFIG_ALLOW` 末尾追加九条（既有八条一字不动）；注释里写明每条取值的出处。
3. **`ts/packages/ui/src/readroutes.ts`**：只改 `api.config.get` 的 handler（解析 → 投影 → `synthetic` → `completedResponse`，白名单仍是 `CONFIG_ALLOW`）；路由名、路径、时限、argv、条数注释与 `READ_ROUTE_SPECS` 一字不改。
4. **`ts/packages/ui/test/config-decisions.test.ts`**（新）：照 `ts/packages/ui/test/redaction-routes.test.ts` 的替身写法（`setJson` 给一份内核 JSON，取 `GET /api/v1/config`）：逐条断言 —— 合格的 mode/configured_mode/reason/marker_present/model/base_url/points/battery_lock 原样放行；越界的 mode 与 reason 变成 `<redacted>`；令牌形状的 model 与 base_url 变成 `<redacted>`；decisions 里多出来的键不出现；`secret.file_dir` 不出现；`secret` 的四项原样；`error` 的内核原文原样出现；`keys` 那一行原样（既有 /config 用例照旧通过）。既有文件一个字都不改。
5. **`desktop/web/src/api.ts`**：加 `ConfigDecisions`、`ConfigKeyRow`、`ConfigData` 三个类型与 `getConfig()`（真实 30 秒、夹具走新桩、`?mock=empty` 给空样例）；既有导出与既有函数一字不改。
6. **`desktop/web/src/mock/config.ts`**（新）：只 `import type`，导出默认样例（见 Behavior contract）；不加 JSON。
7. **`desktop/web/src/pages/readonly1/roles-decisions-logic.ts`**（新）：按 Behavior contract 写纯函数（模式、原因、端点、决策点、秒数、凭据状态），逐字文案照抄；不碰 `roles-logic.ts`。
8. **`desktop/web/src/pages/readonly1/roles-DecisionsCard.tsx`**（新）：自己调 `getConfig()` 与 `listSecrets()`，按 Behavior contract 渲染 `Section` + `KeyValueList`；配置报错只显示原文；配置读不出只显示那一行；不出现按钮、链接、`<pre>`、内联 style 与禁字。
9. **`desktop/web/src/pages/readonly1/roles-RolesView.tsx`**：加一条 import 与一行 `<DecisionsCard />`（HubPosts 之后、ProfilesTable 之前）；其余一字不改。
10. **`desktop/web/tests/page-decisions.test.tsx`**（新）：夹具模式与真实模式各有用例 —— 三种模式的说明逐字；已录入（带来源标签）/未录入/读取中/读不出；配置报错时只显示内核原文；端点只显示 origin（带协议与端口）；时限与预算缺省时显示 `缺省`；决策点空时显示 `无`。真实模式用 `setLiveClientForTests` 注入假客户端（断言请求路径 `/api/v1/config` 与 `/api/v1/secrets`），用完在自己的 `afterEach` 里 `setLiveClientForTests(undefined)` 复位。既有测试文件一个字都不改。
11. 先跑 Setup 的两条准备命令（ts 与 desktop/web 各装一次依赖），再跑 Validation commands 里与改动相关的检查（顺序 V03 → V01 → V02 → V04 → V05 → V06 → G01 → R01）。R01 的墙钟可能逼近上限：可以分批跑（文件集合不许少，每批的 cwd 照旧是仓库根），但报告里要逐批列出结果并给出合并结论（全过才算 R01 过），不许漏跑任何文件、不许用 `-x` / `--lf` 代替。
12. 写执行报告；遇到合同未定义的行为（例如服务回的字段形状与合同写的类型对不上、或 `decisions.error` 的原文过 `redactSecrets` 之后被遮了），停下并报告，不要自己改合同。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 与 S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步，ts 与 desktop/web 的检查结构性必红。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/config-decisions.test.ts --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：2400s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`node node_modules/typescript/bin/tsc -p tsconfig.json` · cwd：ts · 超时：900s · 期望退出码：0
- V04（必要）：`npm test -- tests/page-decisions.test.tsx --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`，不得出现：`No test files found`
- V05（必要）：`npm test -- --maxWorkers=4 --minWorkers=1` · cwd：desktop/web · 超时：2400s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V06（必要）：`npm run typecheck` · cwd：desktop/web · 超时：900s · 期望退出码：0
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t096_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py tests/test_gate_t091_baseline.py tests/test_gate_t092_baseline.py -q` · cwd：仓库根 · 超时：5460s · 期望退出码：0 · 输出须匹配：`\d+ passed`

上面每条检查的「输出须匹配」为什么成立：`ts` 包的 vitest 2.1.8 成功时打印「Tests  N passed」；`desktop/web` 的 `npm test` 也是 vitest 2.1.8，同样打印「Tests  N passed」，只跑指定文件的那一条另加「不得出现 No test files found」（vitest 找不到文件时会这么写，防止「0 个用例也是绿色」）。`--maxWorkers=4 --minWorkers=1` 两个一起给（vitest 2.1.8 只给 max 会 RangeError；默认按核数开 worker，每个再起子进程，本机 16 核跑不下）。门禁与回归那两条用 pytest 的 `-q`，成功时最后一行是「N passed」。G01 的门禁基准文件由门禁端交付、内核做成基线提交；基线上它应当失败（断言失败，不是收集失败），本片做完之后它必须通过。R01 里 t009 与 t038 会起 npm 流水线，墙钟可能逼近上限，可以分批跑但不许漏文件。

## Definition of done
- D01：服务侧给 `/api/v1/config` 的 decisions 做投影：只留 11 个键（mode、configured_mode、reason、marker_present、model、base_url、points、env_var_name、battery_lock、secret、error），secret 下只留 4 个键，`file_dir` 不出现（不是被遮掉），/config 的其它顶层键一字不动；目的：把内核可能多给的键挡在界面之外，同时不遮掉用户要看的字段；证据：V01、V02、G01。
- D02：白名单逐字段放行 decisions 的枚举、model、base_url、points 与 error，越界的枚举与令牌形状的值变成 `<redacted>`；凭据值与 file_dir 永远不在响应里；`CONFIG_ALLOW` 的既有八条一字不动、末尾追加九条；目的：白名单只开口子给形状正确且不是凭据的值；证据：V01、V02、G01。
- D03：前端在「角色与模型」页出现只读卡「决策端（JEV）」，逐字显示模式（off/shadow/on 各带一句中文说明）、配置的模式、模型、端点（只 origin）、凭据变量、凭据状态、时限、预算、决策点；配置报错时只显示内核原文；目的：用户能一眼看到决策端当前是什么状态、又缺什么；证据：V04、V05、G01。
- D04：凭据状态走凭据页同一条数据路径（`listSecrets()` + `sourceTag`），四态逐字：读取中 / 读不出 / 已录入（带来源标签）/ 未录入；端点只显示协议与主机；时限与预算没配时显示「缺省」（前端不抄内核的 4 秒 / 20 秒）；目的：显示的是真状态，不是猜的默认值；证据：V04、V05、G01。
- D05：既有门禁与既有包内断言照旧成立：RolesPage.tsx 一个字未改、RolesView 只多一行 `<DecisionsCard />`、既有路由表与既有白名单一条未动、`src/mock` 仍恰好 14 份 JSON、既有测试文件一字未改；目的：这一片不许顺手改别的主任务钉住的面；证据：V02、V03、V05、V06、R01。
- D06：所有修改都在允许集合内（可改 4 个文件、可增 5 个文件、可删 0 个），没有碰 forbidden_paths（本片门禁 `tests/test_gate_t096_*.py`、其余门禁基准、`scripts/**`、`ts/packages/config|base|contracts/**`、`desktop/shell/**`、RolesPage.tsx、roles-logic.ts、roles-styles.css、secrets-logic.ts、secrets-SecretsView.tsx、四个依赖与锁文件），没有加依赖；目的：这一片不许顺手改别的片的地盘；证据：scope。
- D07：没有删除、跳过或弱化既有测试；两个新测试文件里的用例真测实现（替身内核 JSON 测服务端的放行与投影、假客户端测前端的真实模式），既有断言的期望值一个字没改；目的：过了检查不是目标，真正要保住的是「决策端配置与凭据状态看得见、且不放行不该放行的值」这件事被测到；证据：V01、V04、review。
- D08：`npm run typecheck`、ts 的 `tsc -p tsconfig.json`、两份新测试、两个包的整套测试、本片门禁 G01 与回归 R01 全过；目的：新加的类型与白名单不许破坏别处；证据：V01、V02、V03、V04、V05、V06、G01、R01。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 CONFIG_ALLOW 的既有**八条**与这里写的不一样、`completedResponse` 不接受 synthetic、api.ts 里没有 `liveClient`/`read`/`listSecrets`、KeyValueList 的 props 不是 `{label, value}`、mock 目录里的 JSON 不是 14 份），停下并报告实际形状，不要自己猜。
- 必须修改允许范围之外的文件才能继续（例如要动 `RolesPage.tsx`、`roles-logic.ts`、`roles-styles.css`、`secrets-logic.ts`、`secrets-SecretsView.tsx`、`ts/packages/base/**`、`scripts/**`、任何门禁基准、依赖与锁文件）。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如服务回的 `decisions` 字段名与合同写的不一样、`/config` 的 `keys` 里没有 `decisions` 那一行、凭据页的 `used_by` 里没有 `kind: decisions` 的项）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 达到单轮时限。

## Budget
- max_attempts_total: 3（按 task-id `t096-desktop-decisions-card` 汇总，含返工版本；累计已用 0 次 → 本版留 3 次）
- max_wall_seconds_per_attempt: 7200
- max_wall_seconds_total: 21600（按 task-id 跨版本累计；累计已用 0 秒 → 剩余 21600 秒 ≥ 本版 2 × 7200 = 14400 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读源码与门禁 25 分钟；服务端投影与白名单 45 分钟；服务端测试 30 分钟；前端 api.ts 与桩 30 分钟；纯函数与卡片 60 分钟；前端测试 45 分钟；必要检查（V03、V01、V02、V04、V05、V06、G01、R01；R01 可分批，约 40–70 分钟）120 分钟；最终报告 15 分钟；总计约 370 分钟，单轮时限 7200 秒（120 分钟）不够一次做完 —— 执行端按「服务端先做完并交报告」的顺序推进，必要时停下报告剩余部分；总量 21600 秒覆盖本版与两次返工。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…D08，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
