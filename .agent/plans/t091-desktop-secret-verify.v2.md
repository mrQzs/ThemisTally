# TASK: t091-desktop-secret-verify

## Identity
- plan_version: 2
- repository: ThemisTally
- base_sha: b5168430f9b362ad2b3b60e3df46a8524f1e5b14
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
凭据录入加一个「存完验证一次」的选项（服务与界面）：`POST /api/v1/secrets/<name>/entry` 的请求体可以带可选布尔 `verify`（缺省假），为真时内核 argv 末尾加 `--verify`，终态信封的 `data.set` 多放行 `verified`、`verify_note`、`verify_error` 三个键；凭据页多一个缺省不勾、用一次就复位的复选框，勾了才发 `verify: true`；作业成功后在「已保存」后面接一行验证结果（验证通过 / 验证没过：… / 没有验证：…），没勾就不显示这一行。

## Non-goals
- 不改内核与 scripts/（`scripts/kit_config.py`、`scripts/codekit/decisions.py`、`scripts/pi_dispatch.py` 一律不动）。
- 不改服务的作业状态机、时限、握手、重查与地址不外泄那套；五个时限常量（600 / 30 / 630 / 15 / 30）一个不动。
- 不改其它作业类型、其它读路由与写路由；`ts/packages/ui/src/` 下的 `server.ts`、`jobroutes.ts`、`jobs.ts`、`app.ts`、`routes.ts`、`readroutes.ts`、`kernel.ts`、`kernelenvelope.ts`、`envelope.ts` 一律不动。
- 不加依赖、不改锁文件、不改 `ts/package.json`、`ts/bun.lock`、`ts/vitest.config.ts`、`desktop/web/package.json`、`desktop/web/package-lock.json`。
- 不做「始终验证」的设置；勾选状态只活在组件里，不碰 localStorage / sessionStorage / cookie。
- 不改外壳（`desktop/shell/**`）。
- 不改既有包内测试文件与内核替身（`ts/packages/ui/test/secret-entry.test.ts`、`ts/packages/ui/test/fixtures/fake-secret-kernel.mjs`、`desktop/web/tests/secrets-entry.test.tsx` 等）。
- 不改两份 README（`ts/packages/ui/README.md`、`desktop/web/README.md`）：既有门禁逐字钉着它们的结构表与条数。
- 不改 CSS、不加 CSS 文件、不用内联 style；不加第二道确认；不做「记住上次的选择」。

## Repository facts
- 入口与现状（行号以基线 0c087512 为准）：
  - `ts/packages/ui/src/secretentry.ts:29`：`export const SECRET_ENTRY_ARGV` 六项（`config secret set EXAMPLE_KEY --no-browser --timeout=600`）；`:37`：`const SET_KEYS` 四键（name、stored、backend、error）；`:87`：`entryArgv(name)`；`:115`：`projectSet(parsed)`；`:265-266`：校验的前两关（请求体必须是 JSON 对象 / 请求体含有未知键）；`:270`：`const argv = entryArgv(name)`；`:67`：`badEntry` 固定提示不回显请求里的值。
  - `desktop/web/src/pages/readonly2/secrets-entry.ts:9-12`：`export type SecretEntryOutcome`（kind + message 两键）；`:92`：建作业的正文是零键的 `{}`；`:129-141`：`terminalOutcome` 按终态给固定文案。
  - `desktop/web/src/pages/readonly2/secrets-SecretsView.tsx:83-97`：`shortResult`（超过 40 字截断）；`:139-146`：结果短句是操作格里按钮之后的一个普通 `span`（不带 class、不写 role）；`:158-170`：页面栈是 Table → InfoNote → section（“来源”标签）。
  - `desktop/web/src/components/Checkbox.tsx`：ARIA 自绘的 `span`（role=checkbox、aria-checked），props 是 checked / onChange / label / disabled，可见文字就是无障碍名称；`desktop/web/src/components/index.ts:33` 导出它；`desktop/web/src/components/field/useToggle.tsx`：点击切换、空格切换、禁用时不带 tabindex。
- 内核事实（只读核实，本片不改内核）：
  - `scripts/kit_config.py:1843-1850`：`config secret` 子命令的 `set` 收 `--verify`（开关，help 是「存完向决策模型发一次最小请求（会联网、会花钱）」）；选项可以放在位置参数之后。
  - `scripts/kit_config.py:1573-1577`：stored 为真且带 `--verify` 时把 `_verify_stored` 的结果并进 stdout；不带 `--verify` 时 stdout 恒有 `verified: null`。
  - `scripts/kit_config.py:1581-1598`：`_verify_stored` 的三种结果——名字与 `decisions.api_key_env` 不一致 → `{"verified": null, "verify_note": "decisions.api_key_env 是 X，不是 Y；没有探测"}`（不探测）；配置里有疑似凭据 → `{"verified": null, "verify_note": "…；没有探测"}`（不探测）；探测失败 → `{"verified": false, "verify_error": <reason>}`；探测成功 → `{"verified": true}`。
  - `scripts/kit_config.py:295-298`：`load_config` 在配置文件不在时回 `{}`；`scripts/pi_dispatch.py:3233-3243`：`secret_config_error` 在配置里没有 `decisions` 键时回 None；`scripts/codekit/decisions.py:37` 与 `:459-535`：`settings_from_config({}, …)` 不抛错，`api_key_env` 缺省是 `TYPESAFE_API_KEY`，缺省 base_url 是官方端点（`official` 为真）。
  - 结论：临时仓库上带 `--verify` 录一个与 decisions 无关的名字，只得到 `verified: null` 加一句「…没有探测」，不联网、不花钱。
- 门禁与既有测试（只读核实）：
  - `tests/test_gate_t021_baseline.py`：`test_static_secret_entry_module` 的 `:388-390` 禁 `--verify` 与 `--tty` 出现在 `secretentry.ts`；`:420-421` 禁 `verified` 出现在 `secretentry.ts`；`:358`、`:360` 是 docstring 文字；`:205-206` 是 ASSUMPTIONS 里「set 投影丢 verified」那一条。
  - `tests/test_gate_t026_baseline.py:238`：只钉 `secretentry.ts` 的页面地址正则。
  - `tests/test_gate_t070_baseline.py:181-235`：钉 `secrets-entry.ts` 的三个导出与十二句文案；`:647-916` 的视图探针：结果短句只数操作格里不带 button 的 SPAN 且至多一条、「已保存」那个 span 不带 class 与 role、建作业正文必须是 `{}`、outcome 用 toEqual 比成 `{ kind, message }` 两键。
  - `tests/test_gate_t010_baseline.py:1531-1665`：凭据探针全在夹具模式（`#/secrets?mock=data`），断言表四列、每行一个禁用的 [录入…]、单元格内没有可聚焦元素、视图根没有内联 style、没有 h1、每个 section 的 aria-labelledby 指向存在的 h2、整页恰一个 data-page-state。
  - `tests/test_gate_t014_baseline.py:117`：钉 secrets 视图里的 ExternalLinkIcon 14。
  - `desktop/web/tests/readonly2-static.test.ts`：源码守卫（禁 role=status、禁内联 style（只在 logs-UsagePanel.tsx）、禁 hex 颜色与颜色函数、禁 h1、禁 data-page-state、禁 Intl、对 api.ts 只 import type）与「src/mock/ 仍恰有 14 份 JSON」「src/pages/ 顶层仍恰有 10 个 *Page.tsx」。
  - `ts/packages/ui/test/secret-entry.test.ts`：argv 六项逐字、正文带键回 400「请求体含有未知键」、set 投影没有 verified、command 六项。
  - `ts/packages/ui/test/secret-entry-real.test.ts`：真内核一条用例（临时仓库 + 临时 XDG_CONFIG_HOME，名字 `THEMIS_UI_TEST_<hex>`）。
  - `desktop/web/tests/secrets-entry.test.tsx`：建作业正文 `{}`、outcome 两键、视图四种按钮形态与结果短句。
- 工具链与锁文件：
  - `ts/` 是 Bun 工作区（`packageManager: bun@1.4.2`，锁文件 `ts/bun.lock`，vitest 2.1.8，typescript 6.0.3）；整包跑法 `node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1`；类型检查 `node node_modules/typescript/bin/tsc -p tsconfig.json`（strict + exactOptionalPropertyTypes + noUncheckedIndexedAccess，include 覆盖 `packages/*/test/**`）；依赖用 `bun install --frozen-lockfile` 装；`ts/vitest.global-setup.mjs` 在装好戳记与 bun.lock 不一致时整轮停下（本片不改 package.json 与 bun.lock，戳记不会过期）。
  - `desktop/web` 是 npm 工程（vitest 2.1.8、typescript 5.6.3；`npm test` = `vitest run`，`npm run build` = `tsc --noEmit && vite build`）；`desktop/web/tsconfig.json` 的 include 只有 `src` 与 `vite.config.ts`（tests/ 不过 tsc，但被 vitest 读到；`vite.config.ts` 的 test.include 含 `tests/**/*.test.{ts,tsx}`）；依赖用 `npm ci --no-audit --no-fund` 装。
- 基线检查（合同端只读核对；检查在基线上的结果由内核在执行之前跑过并记录，执行端不必再跑一遍）：本片不推翻任何一条既有断言——T021 门禁除兼容性一节那一处外不改、T070 的 S01–S05 与三份探针不受影响、T010 的凭据探针全在夹具模式（复选框只在 `canStartSecretEntry()` 为真时渲染）、`desktop/web/tests/readonly2-app.test.tsx` 与 `page-app.test.tsx` 的两条过渡用例只数夹具模式下的禁用写入口、T026 的页面地址正则、T014 的 ExternalLinkIcon 14 都照旧通过。已知失败：无（除本片新增的门禁文件外基线应全绿）。

## Scope
- allowed_modified_files:
  - ts/packages/ui/src/secretentry.ts
  - ts/packages/ui/test/secret-entry-real.test.ts
  - desktop/web/src/pages/readonly2/secrets-entry.ts
  - desktop/web/src/pages/readonly2/secrets-SecretsView.tsx
  - tests/test_gate_t021_baseline.py
- allowed_new_files:
  - ts/packages/ui/test/secret-entry-verify.test.ts
  - desktop/web/tests/secrets-entry-verify.test.tsx
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t091_*.py
  - tests/test_gate_t001_baseline.py
  - tests/test_gate_t002_baseline.py
  - tests/test_gate_t003_baseline.py
  - tests/test_gate_t004_baseline.py
  - tests/test_gate_t005_baseline.py
  - tests/test_gate_t006_baseline.py
  - tests/test_gate_t007_baseline.py
  - tests/test_gate_t008_baseline.py
  - tests/test_gate_t009_baseline.py
  - tests/test_gate_t010_baseline.py
  - tests/test_gate_t011_baseline.py
  - tests/test_gate_t012_baseline.py
  - tests/test_gate_t013_baseline.py
  - tests/test_gate_t014_baseline.py
  - tests/test_gate_t015_baseline.py
  - tests/test_gate_t016_baseline.py
  - tests/test_gate_t017_baseline.py
  - tests/test_gate_t018_baseline.py
  - tests/test_gate_t019_baseline.py
  - tests/test_gate_t020_baseline.py
  - tests/test_gate_t022_baseline.py
  - tests/test_gate_t023_baseline.py
  - tests/test_gate_t024_baseline.py
  - tests/test_gate_t025_baseline.py
  - tests/test_gate_t026_baseline.py
  - tests/test_gate_t027_baseline.py
  - tests/test_gate_t028_baseline.py
  - tests/test_gate_t030_baseline.py
  - tests/test_gate_t031_baseline.py
  - tests/test_gate_t032_baseline.py
  - tests/test_gate_t033_baseline.py
  - tests/test_gate_t034_baseline.py
  - tests/test_gate_t035_baseline.py
  - tests/test_gate_t036_baseline.py
  - tests/test_gate_t037_baseline.py
  - tests/test_gate_t038_baseline.py
  - tests/test_gate_t039_baseline.py
  - tests/test_gate_t040_baseline.py
  - tests/test_gate_t041_baseline.py
  - tests/test_gate_t042_baseline.py
  - tests/test_gate_t043_baseline.py
  - tests/test_gate_t044_baseline.py
  - tests/test_gate_t045_baseline.py
  - tests/test_gate_t046_baseline.py
  - tests/test_gate_t047_baseline.py
  - tests/test_gate_t048_baseline.py
  - tests/test_gate_t049_baseline.py
  - tests/test_gate_t050_baseline.py
  - tests/test_gate_t051_baseline.py
  - tests/test_gate_t052_baseline.py
  - tests/test_gate_t053_baseline.py
  - tests/test_gate_t054_baseline.py
  - tests/test_gate_t055_baseline.py
  - tests/test_gate_t056_baseline.py
  - tests/test_gate_t057_baseline.py
  - tests/test_gate_t058_baseline.py
  - tests/test_gate_t059_baseline.py
  - tests/test_gate_t060_baseline.py
  - tests/test_gate_t061_baseline.py
  - tests/test_gate_t062_baseline.py
  - tests/test_gate_t063_baseline.py
  - tests/test_gate_t064_baseline.py
  - tests/test_gate_t065_baseline.py
  - tests/test_gate_t066_baseline.py
  - tests/test_gate_t067_baseline.py
  - tests/test_gate_t068_baseline.py
  - tests/test_gate_t069_baseline.py
  - tests/test_gate_t070_baseline.py
  - tests/test_gate_t071_baseline.py
  - tests/test_gate_t072_baseline.py
  - tests/test_gate_t073_baseline.py
  - tests/test_gate_t074_baseline.py
  - tests/test_gate_t075_baseline.py
  - tests/test_gate_t076_baseline.py
  - tests/test_gate_t077_baseline.py
  - tests/test_gate_t078_baseline.py
  - tests/test_gate_t079_baseline.py
  - tests/test_gate_t080_baseline.py
  - tests/test_gate_t081_baseline.py
  - tests/test_gate_t082_baseline.py
  - tests/test_gate_t083_baseline.py
  - tests/test_gate_t084_baseline.py
  - tests/test_gate_t085_baseline.py
  - tests/test_gate_t086_baseline.py
  - tests/test_gate_t087_baseline.py
  - tests/test_gate_t088_baseline.py
  - tests/test_gate_t089_baseline.py
  - tests/test_gate_t090_baseline.py
  - scripts/**
  - desktop/shell/**
  - ts/packages/ui/src/server.ts
  - ts/packages/ui/src/jobroutes.ts
  - ts/packages/ui/src/jobs.ts
  - ts/packages/ui/src/app.ts
  - ts/packages/ui/src/routes.ts
  - ts/packages/ui/src/readroutes.ts
  - ts/packages/ui/src/kernel.ts
  - ts/packages/ui/src/kernelenvelope.ts
  - ts/packages/ui/src/envelope.ts
  - ts/packages/ui/src/jobs-service.ts
  - ts/packages/ui/test/secret-entry.test.ts
  - ts/packages/ui/test/fixtures/**
  - ts/packages/ui/test/routes-auth.test.ts
  - ts/packages/ui/test/harness.ts
  - ts/packages/ui/test/support.ts
  - ts/packages/ui/README.md
  - ts/package.json
  - ts/bun.lock
  - ts/vitest.config.ts
  - ts/vitest.global-setup.mjs
  - desktop/web/src/api.ts
  - desktop/web/src/live/**
  - desktop/web/src/components/**
  - desktop/web/src/pages/readonly2/secrets-styles.css
  - desktop/web/src/pages/readonly2/common-readers.ts
  - desktop/web/src/pages/SecretsPage.tsx
  - desktop/web/tests/secrets-entry.test.tsx
  - desktop/web/tests/readonly2-static.test.ts
  - desktop/web/package.json
  - desktop/web/package-lock.json
  - desktop/web/vite.config.ts
  - desktop/web/README.md
  - docs/**
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

### 一、服务侧：请求体与 argv（`ts/packages/ui/src/secretentry.ts`）

- `POST /api/v1/secrets/<name>/entry` 的正文只多认一个可选键 `verify`（布尔）。其余键一律不认。
- 校验次序逐条固定（顺序即下列顺序，任一关不过都**不起子进程、不建作业**）：
  1. 正文不是 JSON 对象（数组、字符串、数字、null）→ 400「请求体必须是 JSON 对象」（既有，一字不改）。
  2. 正文里有 `verify` 以外的任何键 → 400「请求体含有未知键」（既有，一字不改；`{"name":"X"}` 照旧是这一句）。
  3. `verify` 在但不是布尔（字符串、数字、null、对象、数组都算不是布尔）→ 400「verify 必须是布尔值」（新增，固定文字，不回显请求里的值）。
  4. 凭据名不合法 → 400「凭据名不合法」（既有）。
  5. 执行器收不了 → 503「服务繁忙，请稍后重试」+ `Retry-After: 2`（既有）。
  6. 作业表满 → 503「作业表已满，请稍后重试」+ `Retry-After: 2`（既有）。
- `verify` 缺省或为 `false`：与今天完全一样——argv 是六项 `config secret set <名> --no-browser --timeout=600`，`data.set` 只有四个键。
- `verify` 为 `true`：argv 末尾加 `--verify`，逐字是七项 `config secret set <名> --no-browser --timeout=600 --verify`。
- 两个 argv 登记表都导出（名字由本节定死）：
  - `SECRET_ENTRY_ARGV`：六项，示例名 `EXAMPLE_KEY`（**逐字不变**）。
  - `SECRET_ENTRY_VERIFY_ARGV`：七项，示例名 `EXAMPLE_KEY`（新增）。
- 五个时限常量（`SECRET_ENTRY_PAGE_SECONDS` 600、`SECRET_ENTRY_MARGIN_SECONDS` 30、`SECRET_ENTRY_JOB_SECONDS` 630、`SECRET_ENTRY_HANDSHAKE_SECONDS` 15、`SECRET_ENTRY_RECHECK_SECONDS` 30）、握手核对、重查 `config secret check`、作业状态机、地址不外泄那五处搜索：**一个字都不动**。

### 二、服务侧：`data.set` 的投影

- `data` 仍然是 `{set, check}` 两个键；`set` 是白名单投影。
- 四个基本键 `name`、`stored`、`backend`、`error` 的取值照旧原样投影（值可以是 null），键序不变。
- **验证作业**（argv 末尾是 `--verify`）额外放行三个键，每键有约束：
  - `verified`：值是 `true`、`false` 或 `null` 时照原样投影；是别的类型（字符串、数字、对象、数组）就丢掉这个键。
  - `verify_note`：值是非空字符串且长度在 1 到 500 之间时照原样投影；否则丢掉这个键。
  - `verify_error`：与 `verify_note` 同规则。
  - 长度按 JavaScript 字符串长度（UTF-16 码元）计；上限常量导出为 `SECRET_ENTRY_VERIFY_TEXT_MAX = 500`。
- 键序：`name`、`stored`、`backend`、`error`、`verified`、`verify_note`、`verify_error`；只放实际出现的键。
- **非验证作业**的 `data.set` 里这三个键一个都不出现（既有的包内用例断言「`verified` 不在 set 里」照旧成立）。
- 「是不是验证作业」按服务自己建的 argv 判断（末尾是不是 `--verify`），不靠内核输出的其它内容判断。

### 三、前端录入流程（`desktop/web/src/pages/readonly2/secrets-entry.ts`）

- `runSecretEntry(name: string, signal?: AbortSignal, verify?: boolean)`：第三个参数可选，缺省按「不验证」处理。
- 建作业的正文：`verify === true` 时是 `{"verify": true}`，否则是零键的 `{}`（逐字空对象）。时限仍是 30 秒，路径、取消、轮询节奏（1000 毫秒一次）、查询时限 15 秒、取消息规则、固定文案（「没有可用的服务连接」「录入作业的回应不合法」「没能打开凭据窗口：…」「录入作业的查询回应不合法」「已保存」「已取消」「录入作业失败」「录入作业超时」「ERROR: 服务返回 HTTP 」）一律不变。
- `SecretEntryOutcome` 多一个可选字段 `verifyLine?: string`：**只有**「本次请求带了 verify 且终态是 succeeded」时才出现这个键；其余情形（没带 verify、作业失败、取消、超时、出错）这个键一律**不出现**（不是 null、不是空串）。
- `verifyLine` 的算法（读终态作业对象里的 `envelope.data.set`；`data` 或 `set` 不是对象就按「拿不到合法的 verified」处理）：
  - `verified` 是 `true` → 「验证通过」。
  - `verified` 是 `false` → 有非空字符串的 `verify_error` 就给「验证没过：」加原文，否则给「验证没过」。
  - 其余（`null`、键缺失、类型不对）→ 有非空字符串的 `verify_note` 就给「没有验证：」加原文，否则给「没有验证」。
  - 说明文字原样附在冒号后面，不截断；不带冒号的两句就是「验证没过」与「没有验证」。
- 页面仍不读、不存、不显示任何凭据值；`data.check` 仍然不读。

### 四、前端视图（`desktop/web/src/pages/readonly2/secrets-SecretsView.tsx`）

- 用 `../../components` 导出的 `Checkbox` 组件（不要自己造控件）。
- 位置：表格之后、`InfoNote` 之前；**不要新加 `<section>`**（t010 钉着每个 section 的 aria-labelledby 要指向存在的 h2），用一个不带 class 的普通 `div` 裹住即可。
- 渲染条件：只在 `canStartSecretEntry()` 为真时渲染。夹具模式（没有服务连接）与真实模式但宿主没有凭据窗口能力时，界面与今天逐字相同（没有这个复选框）。
- 可见文字（也是无障碍名称）逐字：「下一次录入存完验证一次（会联网、会花一点钱，只对决策端的凭据有效）」。
- 缺省不勾；勾选状态只存在组件状态里（不写 storage、不记 cookie）；**开始一次录入时取当前值并立刻复位成不勾**（用一次就消耗）；组件卸载再挂载仍是缺省不勾。
- 录入进行中复选框禁用（`disabled`）。
- 开始录入时把当时的勾选值传给 `runSecretEntry(name, ctrl.signal, verify)`；勾了才发 `verify: true`，不勾就发 `{}`。
- 结果行：终态是 succeeded 且本次带了 verify 时，在该行操作格里「已保存」那个 `span` **之后**渲染一个 `<div>`：不加 class、不写 `role`、不用内联 style、不加 CSS 文件；内容是 `verifyLine` 原文（不截断）。用 `div` 不用 `span`，是因为既有探针数操作格里的 SPAN 至多一条。
- 没勾、作业没成功、或作业失败时都不渲染这一行。「已保存」那句照旧是普通 `span`、40 字截断、不带 class 与 role。
- 四种按钮形态、`disabledReason` 的三句提示、卸载发停止信号、终态后调一次 `reload?.()`、`ExternalLinkIcon` 14：全部照旧不动。

### 五、测试（本片新增两个文件、追加一个用例）

- `ts/packages/ui/test/secret-entry-verify.test.ts`（新文件）：照 `ts/packages/ui/test/secret-entry.test.ts` 的自建 app + 内核替身写法，覆盖：
  1. 带 `verify:true` 与不带 verify 两种 argv 逐字对照 `SECRET_ENTRY_ARGV` 与 `SECRET_ENTRY_VERIFY_ARGV`（用替身报告里的 argv 行）。
  2. `{"verify": false}` 与 `{}` 等价：argv 与 `data.set` 都一样。
  3. `{"verify": "yes"}`、`{"verify": 1}`、`{"verify": null}`、`{"verify": {}}` → 400「verify 必须是布尔值」，且报告里没有 begin 行（不起子进程）。
  4. `{"name": "X"}` 与 `{"verify": true, "x": 1}` → 400「请求体含有未知键」，不起子进程。
  5. 用替身的 `FAKE_SECRET_STDOUT` 喂四种 stdout：`verified: true`；`verified: false` 加 `verify_error`；`verified: null` 加 `verify_note`；多出一个别的键。逐字核对投影的键集合与键序。
  6. 长度与类型边界：501 个字符的 `verify_note` 丢掉这个键、500 个字符的留下、空串丢掉；`verified` 是字符串时丢掉这个键。
  7. 非验证作业的 `data.set` 里没有 `verified`、`verify_note`、`verify_error`。
- `ts/packages/ui/test/secret-entry-real.test.ts`（**只追加**一个用例，既有断言一条不改）：用 `{"verify": true}` 录同一个 `THEMIS_UI_TEST_` 名字；作业 succeeded；`set.verified` 是 null；`set.verify_note` 含这个名字与「没有探测」；信封的 `command` 以 `--verify` 结尾；全程不联网、不对决策模型发请求、不花钱。
- `desktop/web/tests/secrets-entry-verify.test.tsx`（新文件）：照 `desktop/web/tests/secrets-entry.test.tsx` 的假 LiveClient + 假宿主写法，覆盖：
  1. 缺省不勾（复选框的 aria-checked 是 false）。
  2. 勾了请求体是 `{"verify": true}`，不勾是 `{}`。
  3. 开始一次录入之后复位成不勾；卸载再挂载也是不勾。
  4. 三种结果文案逐字（「验证通过」「验证没过：<原文>」「没有验证：<原文>」）与两种兜底（「验证没过」「没有验证」）。
  5. 没勾（或作业没成功）时不显示结果行。
  6. 夹具模式下没有这个复选框。
- 三个测试文件都不用 skip / only / todo；测试测真实实现，不把业务逻辑抄一份进测试。

### 六、边界输入、错误与重试、并发与取消

- 边界输入：`verify` 缺省 / false / true 三种；`verify` 是别的类型；正文带别的键；正文不是对象；说明文字为空或超长；`verified` 是 null 或类型不对。
- 错误与重试：服务侧 400 / 503 的文案与今天一致（新加一条 400「verify 必须是布尔值」）；界面侧不自动重试，作业进行中只由用户再点。
- 并发、取消与状态变化：同一时刻只有一个录入作业（既有）；取消与停止信号的行为不变；本片不新增并发面。
- 风险（写进报告，不改时限）：验证探测会占用作业时限 630 秒里 30 秒的余量——任务书要求时限不变，本片照旧不动五个时限常量。

### 七、兼容性（旧断言因本片需求必须改的，只照实改，不放宽）

文件 `tests/test_gate_t021_baseline.py`，用例 `test_static_secret_entry_module`（只改这一处用例，文件其余内容一个字不动）：

1. 第 388-390 行：`for bad in ("--verify", "--tty"):` → 改成 `for bad in ("--tty",):`（只禁 `--tty`）；紧跟着加一条正向断言：`"--verify"` 要出现在 `secretentry.ts` 的代码里（门禁的 `strip_ts_comments` 已剥掉注释，所以它必须出现在真代码里，不能只写在注释里）。
2. 第 420-421 行：`if "verified" in code:` 加上那句「set 的白名单投影应丢掉恒为 null 的 verified」→ 改成三条正向断言：`"verified"`、`"verify_note"`、`"verify_error"` 三个**带引号**的键都要出现在 `secretentry.ts` 里。
3. 只改文字（不改判据）：第 358 行 docstring 里的「（六项、无 --verify/--tty）」→「（六项、无 --tty；另有七项的验证样例）」；第 360 行 docstring 里的「set 白名单投影（无 verified）」→「set 白名单投影（验证作业多三个键）」；第 205-206 行 ASSUMPTIONS 里「「set 投影丢 verified」…」那一条 → 改成描述新规则（验证作业多放行 `verified`、`verify_note`、`verify_error`；非验证作业仍然一个都不放行；键数随内核是否报错而变，不写死「恰好三个键」）。
4. 一律不改：T021 门禁的其余断言、ts 包的 `secret-entry.test.ts`（argv 六项、未知键 400、投影与 command 逐字）、`secret-entry-real.test.ts` 的既有用例、内核替身 `fake-secret-kernel.mjs`、其它门禁文件、desktop/web 包内既有用例。

其它兼容面（一条既有过渡断言都不推翻）：T070 门禁的 S01–S05 与三份探针（建作业正文仍是 `{}`、outcome 仍是 `{kind, message}` 两键、结果短句仍是唯一的 SPAN）、T010 的凭据探针（全在夹具模式）、`desktop/web/tests/readonly2-app.test.tsx` 与 `page-app.test.tsx` 的两条过渡用例、T026 的页面地址正则、T014 的 ExternalLinkIcon 14、`readonly2-static.test.ts` 的源码守卫。

## Steps
1. 读 Repository facts 里的文件，确认签名与基线一致；不一致就停下并报告。
2. 改 `ts/packages/ui/src/secretentry.ts`：请求体只认 `verify`（布尔）与新的校验次序、argv 追加 `--verify`、导出 `SECRET_ENTRY_VERIFY_ARGV` 与 `SECRET_ENTRY_VERIFY_TEXT_MAX`、`data.set` 的投影多三个键与长度约束；五个时限常量、握手、重查、状态机、地址不外泄那套一字不动。
3. 照「Behavior contract 第七节（兼容性）」逐条改 `tests/test_gate_t021_baseline.py`（只改那两处判据与三处文字，其余一个字不动）。
4. 新增 `ts/packages/ui/test/secret-entry-verify.test.ts`（照 `secret-entry.test.ts` 的自建 app + 替身写法，覆盖第五节 1–7 条）。
5. 往 `ts/packages/ui/test/secret-entry-real.test.ts` 末尾追加一个用例（既有断言一条不改）。
6. 改 `desktop/web/src/pages/readonly2/secrets-entry.ts`：第三个可选参数 `verify`、建作业正文、`SecretEntryOutcome` 的可选字段 `verifyLine` 与它的算法；其余流程与文案一字不动。
7. 改 `desktop/web/src/pages/readonly2/secrets-SecretsView.tsx`：复选框（Checkbox、缺省不勾、用一次就复位、录入中禁用）、开始录入时取值传给 `runSecretEntry`、结果行用 `div` 渲染；按钮形态与结果短句那套一字不动。
8. 新增 `desktop/web/tests/secrets-entry-verify.test.tsx`（覆盖第五节 1–6 条）。
9. 跑 Setup 与 Validation commands 里的每一条，把命令与结果写进执行报告；遇到合同未定义的行为就停下并报告。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s

## Validation commands
必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态。不要把输出写到固定路径，不要自己做变异检查（故意改坏实现）。

- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test --maxWorkers=4 --minWorkers=1` · cwd：ts · 超时：3600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`node node_modules/typescript/bin/tsc -p tsconfig.json` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`^$`
- V03（必要）：`npm test` · cwd：desktop/web · 超时：1200s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V04（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t091_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py tests/test_gate_t071_baseline.py tests/test_gate_t072_baseline.py tests/test_gate_t073_baseline.py tests/test_gate_t074_baseline.py tests/test_gate_t075_baseline.py tests/test_gate_t076_baseline.py tests/test_gate_t077_baseline.py tests/test_gate_t078_baseline.py tests/test_gate_t079_baseline.py tests/test_gate_t080_baseline.py tests/test_gate_t081_baseline.py tests/test_gate_t082_baseline.py tests/test_gate_t083_baseline.py tests/test_gate_t084_baseline.py tests/test_gate_t085_baseline.py tests/test_gate_t086_baseline.py tests/test_gate_t087_baseline.py tests/test_gate_t088_baseline.py tests/test_gate_t089_baseline.py tests/test_gate_t090_baseline.py -q` · cwd：仓库根 · 超时：5340s · 期望退出码：0 · 输出须匹配：`\d+ passed`

（V01 的 `--maxWorkers=4 --minWorkers=1` 必须一起给：vitest 2.1.8 只给 `--maxWorkers` 会报 `RangeError: options.minThreads and options.maxThreads must not conflict`；默认按核数开 worker，每个再起 Python/Node/Bun 子进程，本机 16 核、提交上限 20 GB 跑不下。限并发只走在命令行上，**不改 `ts/vitest.config.ts`**。）

## Definition of done
- D01：服务认 `verify`：正文只多认一个布尔键；带 `verify: true` 时 argv 恰是七项（末尾 `--verify`），不带时与今天逐字相同；`SECRET_ENTRY_ARGV` 六项不变，另导出七项的 `SECRET_ENTRY_VERIFY_ARGV`；证据：V01、G01；目的：验证是一次单独确认的一次性动作，不是常开开关。
- D02：`verify` 不是布尔回 400「verify 必须是布尔值」且不起子进程；未知键回 400「请求体含有未知键」（`{"name":"X"}` 照旧）；证据：V01、G01；目的：请求体的形状有唯一解，服务与界面不一致时早失败。
- D03：验证作业的 `data.set` 多放行 `verified`、`verify_note`、`verify_error`（各有类型与长度约束，键序 name、stored、backend、error、verified、verify_note、verify_error）；非验证作业的 `data.set` 与今天逐字相同（这三个键一个都不出现）；证据：V01、G01、R01；目的：界面拿得到验证结论，又拿不到超出白名单的东西。
- D04：验证永远不花钱：临时仓库上带 `--verify` 的录入只得到 `verified: null` 与一句「…没有探测」，不联网、不对决策模型发请求；证据：V01（`secret-entry-real.test.ts` 的追加用例）、G01；目的：花钱的那条路必须在没有网、没有钱的地方被测住。
- D05：凭据页多一个缺省不勾的复选框，文字逐字「下一次录入存完验证一次（会联网、会花一点钱，只对决策端的凭据有效）」；只在能录入时渲染；开始一次录入后复位、不记状态；证据：V03、V04、G01、R01；目的：用户每次都看得见、都得自己勾，勾选不跨次保留。
- D06：勾了请求体是 `{"verify": true}`、不勾是 `{}`；作业成功后操作格里「已保存」之后多一行验证结果（`div`，不加 class/role/内联 style），三种文案与两种兜底逐字；没勾或没成功就不显示这一行；证据：V03、V04、G01；目的：结果说清楚这一次到底验没验、为什么。
- D07：既有过渡断言一条不推翻（T021 门禁除兼容性一节那一处外、T070 的 S01–S05 与三份探针、T010 的夹具断言、`readonly2-app.test.tsx` 与 `page-app.test.tsx` 的两条过渡用例、T026 的页面地址正则、T014 的 ExternalLinkIcon 14、`readonly2-static.test.ts` 的源码守卫）；T021 那一处照兼容性一节逐条照实改，不放宽（只把「不许出现 --verify / 不许出现 verified」换成「--verify 要出现、三个带引号的键要出现」）；证据：R01、review；目的：旧的门禁与旧的行为一个字都不许被顺手改掉。
- D08：所有修改都在允许集合内（改 5 个文件、新增 2 个文件），没有碰 forbidden_paths；依赖清单与锁文件不变；证据：scope、review。
- D09：没有删除、跳过或弱化既有测试；新增与追加的测试都有实打实的用例，不用 skip/only/todo；证据：V01、V03、review。
- D10：站主真窗口冒烟（仓库外，任务书要求）：复选框缺省不勾、文案对；不勾录入一个测试名，结果里没有验证行；勾选那条用一个与 decisions 无关的名字，只看「没有验证：…」那一行；顺手看一眼两行结果把表格行撑高后的样子；证据：review（执行报告里的冒烟记录）。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `secretentry.ts` 里没有 `SECRET_ENTRY_ARGV` / `SET_KEYS` / `entryArgv` / `projectSet`，`secrets-entry.ts` 不再导出 `runSecretEntry`，`components/index.ts` 不再导出 `Checkbox`，或这些文件被改名、整体挪位）。
- 必须修改允许范围之外的文件才能继续（尤其是要动 `scripts/**`、`ts/packages/ui/src/` 的其它源文件、既有包内测试、两份 README、或 t021 以外的任何门禁文件）。
- `tests/test_gate_t021_baseline.py` 的那两处判据与三处文字在基线上**已经不是**合同写的样子（例如行号变了、那几处不再描述「不许出现 --verify / 不许出现 verified」）：停下并报告，不要顺手改别的断言或探针来对上。
- 门禁端交付的本片门禁文件（`tests/test_gate_t091_baseline.py`）与本合同的「写法钉死」（400 提示、两个 argv 登记表的名字、长度上限常量的名字、outcome 字段名 `verifyLine`、复选框文字、三种结果文案）出现实质冲突：停下并报告，不要私自换一种写法绕过。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如要在本片显示凭据的值、要做「始终验证」的设置、要把勾选状态存起来）。
- 达到单轮时限。

## Budget
- max_attempts_total: 3（按 task-id `t091-desktop-secret-verify` 汇总，包括返工版本；已用掉 0 次）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 7200（累计上限；已用掉 0 秒）
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：调查 10 分钟、实现与补测 20 分钟、必要检查 15 分钟、最终报告 5 分钟；总计 50 分钟（单轮时限 2400 秒）

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01…，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不对真决策模型发请求、不花钱：任何验证都只许在临时仓库上用一个与 decisions 无关的名字。
