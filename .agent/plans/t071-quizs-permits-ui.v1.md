# TASK: t071-quizs-permits-ui

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: 7a303155746ba60cd32bc570be0ea5ad3530a6c3
- risk_level: medium
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: cc-switch-step-fun/step-5-preview · thinking high

## Goal
Quizs 区块的 live 表多一列「名额」：显示已占/容量、排队数与已退出的占用；没有 permits 时显示「—」；这一格有完整的无障碍名称。服务把内核 JSON 里的 permits 原样透传给前端（服务源码不改，只补一条透传用例），两处必然被推翻的旧门禁按写死的改法对齐。

内核两份（`scripts/kit_roles.py` 与 `ts/packages/config/src/roles-probe.ts`）与它们的两份用例是**受保护路径**，执行端永远不得修改；这一部分由协调人/主模型直接实现，做法逐字写死在「Behavior contract」的 D1/D2 里，执行端只按它产出的数据形状写前端与服务用例。

## Non-goals
- 不释放名额：没有按钮、没有写入口、没有写名额库的路径。
- 不做名额历史、告警、趋势、跨套汇总。
- 不改协调人/执行端岗位的路由显示，不改别的区块。
- 不改 Quizs 本体；不改 hub 内核（`scripts/kit_hub.py`、`ts/packages/hub/**`）。
- 不改 `ts/packages/base/src/secrets.ts`（redaction 的白名单口径）与服务源码（`ts/packages/ui/src/**`）。
- 不改 `desktop/web/src/mock/quizs.ts`（夹具；t048 按字节冻结）。
- 不加、不升依赖（`package.json`、`package-lock.json`、`bun.lock` 一字不改）。
- 不写名额库：内核与界面都不写它（`quizs live status` 自己不改名额数据，但它以读写方式打开这个库）。

## Repository facts
- 内核（Python，只读参照）：`scripts/kit_roles.py` 的 `_quizs_live`（约 :1480–1508）跑 `["live","status","--live-dir", <目录>]`，`rows.append(dict(row, status=status))`（status 整份进 `--json`）；文字输出是头行一行 + 按需一行两空格缩进的 note。
- 内核（TS，只读参照）：`ts/packages/config/src/roles-probe.ts` 的 `quizsLive`（约 :457–488）跑同样的参数，status 整份进行；值类型是 pyjson 的 `PyValue`（dict 是 `Map`，整数是 `bigint`，见 `ts/packages/cli/src/main.ts` 的注释与 `ts/packages/base/src/pyfmt.ts` 的 `intRepr`）。
- 受保护路径（执行端永远不得修改）：`scripts/kit_roles.py`（内核的 KIT_LOADED_FILES）、`ts/packages/config/src/roles-probe.ts`（`ts/packages/config/**`）、`ts/packages/contracts/test/fake-cli.ts` 与 `ts/packages/contracts/test/roles-probe.contract.test.ts`（`ts/packages/contracts/**`）。
- 服务：`ts/packages/ui/src/readroutes.ts:637–641` 用 `jsonRoute(…, QUIZS_LIVE_ALLOW)`；白名单只对登记过的路径跑校验函数，没登记的键照默认口径走（键名不命中 `SECRET_KEY` 的原样、数字原样）。t042 的 `test_static_redaction_quizs_allows` 把 `QUIZS_LIVE_ALLOW` 冻结为恰好 8 条路径 → 服务源码与 redaction 都不改。
- 服务用例：`ts/packages/ui/test/quizs-routes.test.ts` 是既有文件，替身部分用 `FAKE_KERNEL_JSON` 给一份内核 JSON。
- 前端：`desktop/web/src/api.ts:257–274` 有 `QuizsLiveStatus`（`state`/`problem`/`missing`/`certificate`/`profile`）、`QuizsLiveRow`、`QuizsLiveData`；`desktop/web/src/pages/readonly1/runtimes-QuizsBlock.tsx:47–53` 的 `LIVE_COLUMNS` 是六列（提供方/来源/状态/证书到期/档案有效期/下一步），live 表在 :120–143，格值是 ReactNode（状态格是 `<Tag>`）；`desktop/web/src/pages/readonly1/runtimes-quizs-logic.ts` 是纯函数文件（`DASH = '—'`、`TagTone` 从 `../../components` 只作类型导入、时刻经 `formatLocalUtc`），现 4401 字节，t048 按字节冻结。
- 表格与标签：`desktop/web/src/components/Table.tsx` 的 `td` 只接受 `className`（不能给 td 加 aria-label）；仓库既有的「格子带完整无障碍名称」写法是 `roles-HubPosts.tsx:127` 的 budgetCell——把内容包进 `<span aria-label={…}>`；`Tag` 渲染成带 `data-tone` 的 span，色调枚举含 `warning`。
- 既有断言与门禁：`desktop/web/tests/page-quizs.test.tsx:145` 断言 live 表六列表头、`:124` 的用例标题写着「六列」；`tests/test_gate_t043_baseline.py:909` 同（`:889` 的用例标题也写着「六列」；`:146` 的 `LIVE_COLUMNS` 常量在本文件里没有别的引用）；`tests/test_gate_t048_baseline.py:133` 按字节冻结 `runtimes-quizs-logic.ts`（`RUNTIMES_LOGIC_REL: (4401, …)`，与现状一致）。
- 工具链：仓库根用 `python -m pytest`；`ts` 是 Bun 工作区（`bun@1.4.2`，`bun install --frozen-lockfile`），vitest 按 `node node_modules/vitest/vitest.mjs run …` 调用（cwd `ts`）；`desktop/web` 是 npm 工程（`npm test` = vitest run，`npm run build` = tsc --noEmit && vite build）。
- 基线检查（合同端已核对）：`runtimes-quizs-logic.ts` 现 4401 字节，与 t048 的冻结一致；本片要改它 → t048:133 那一条必须删掉，其余条目一字不动。合同不要求执行端动手前再跑一遍整套测试（基线由内核在执行前跑过并记录）。

## Scope
- allowed_modified_files:
  - ts/packages/ui/test/quizs-routes.test.ts
  - desktop/web/src/api.ts
  - desktop/web/src/pages/readonly1/runtimes-quizs-logic.ts
  - desktop/web/src/pages/readonly1/runtimes-QuizsBlock.tsx
  - desktop/web/src/pages/readonly1/runtimes-styles.css
  - desktop/web/tests/quizs-logic.test.ts
  - desktop/web/tests/page-quizs.test.tsx
  - tests/test_gate_t043_baseline.py
  - tests/test_gate_t048_baseline.py
- allowed_new_files: 无
- allowed_deleted_files: 无
- forbidden_paths: `tests/test_gate_t071_*.py`、`scripts/**`、`ts/packages/base/**`、`ts/packages/cli/**`、`ts/packages/config/**`、`ts/packages/contracts/**`、`ts/packages/dispatcher/**`、`ts/packages/hub/**`、`ts/mutations/**`、`ts/packages/ui/src/**`、`desktop/web/src/mock/**`、`docs/**`
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
- 正常输入：
  - **D1/D2 内核（由协调人/主模型直接实现；执行端不得修改这四个受保护文件）**：
    - 参数：只有当 `<仓库>/.agent/mailbox/quizs-state/provider-permits.sqlite` **是文件**时，才给命令加 `--provider-state-dir <仓库>/.agent/mailbox/quizs-state`；参数逐字 `["live","status","--live-dir", <live 目录>, "--provider-state-dir", <S 目录>]`（次序同 hub）。S 不存在、S 是文件、S 存在但里面没有那个库文件这三种情形一律不加（加了 Quizs 会退出码 2、USAGE）。不加时参数与现在逐字相同。
    - `--json` 的每一行原样带出 permits（status 整份进 rows，内核不裁剪、不改名、不补字段）。
    - 文字输出：permits 是对象时，在头行与 note 之后多打一行 `  名额：已占 {occupied}/{capacity}`（两个空格缩进）；`counts.queued` 是真正的整数且大于 0 时追加 `；排队 {queued}`；`orphaned` 是真正的整数且大于 0 时再追加 `；其中 {orphaned} 个的请求进程已退出`；两个后缀的次序固定（先排队，后已退出）。permits 不是对象（缺键、null）时没有这一行。
    - 「真正的整数」：Python 是 `isinstance(v, int) and not isinstance(v, bool)`；TS 是 `typeof v === "bigint"`（pyjson 的整数是 bigint，float 是 number，bool 是 boolean）。不是整数、缺键、`counts` 不是对象，一律当 0（Python 不要拿字符串或 None 与 0 比较）。
    - 两份实现（Python 与 TS）的文字输出与 `--json` 逐字一致；两处测试替身（`tests/test_kit_roles.py` 的 `FAKE_QUIZS`、`ts/packages/contracts/test/fake-cli.ts` 的假 pi）都改成取 `--live-dir` 后面的那个值（原来取最后一个参数，加了 `--provider-state-dir` 之后会取错）。Python 侧的用例写在 `tests/test_kit_roles.py`（同样由主模型改）。
  - **D3 服务（执行端只补用例，源码不改）**：`GET /api/v1/quizs/live` 的 permits 照 redactJson 的默认口径原样透传（键名都不命中 `SECRET_KEY`，数字原样）；前端拿到的 `data.live[].status.permits` 与内核 `--json` 里的一致。
  - **D4 前端类型（执行端）**：`desktop/web/src/api.ts` 加 `export interface QuizsPermits { capacity: number; occupied: number; orphaned: number; counts: { queued: number; held: number; dispatched: number; unknown_remote: number } | null }`；`QuizsLiveStatus` 加 `permits?: QuizsPermits | null`。`scope` 与 `registered` 界面不用，不写进类型。把 `:257–258` 的注释改成说明 permits 不在服务白名单里、照默认口径透传。既有导出与签名一个不改。
  - **D5 纯函数（执行端）**：`runtimes-quizs-logic.ts` 末尾加 `export function livePermits(permits: QuizsPermits | null | undefined): { usage: string; queued: number; orphaned: number; label: string }`：
    - permits 不是对象，或 `occupied`/`capacity` 不是非负整数（`Number.isInteger` 且 ≥ 0；不是数字、负数、小数、null 都算不是）：返回 `{ usage: '—', queued: 0, orphaned: 0, label: '名额：没有数据' }`。
    - 否则 `usage` 是 `${occupied}/${capacity}`；`queued` 取 `counts.queued`（`counts` 为 null 或不是对象时取 0），`orphaned` 取 `permits.orphaned`，两者都只认非负整数，否则 0。
    - `label` 逐字 `名额：已占 ${occupied} 个，共 ${capacity} 个`；`queued` 大于 0 追加 `；排队 ${queued} 个`；`orphaned` 大于 0 追加 `；其中 ${orphaned} 个的请求进程已退出`。
  - **D6 区块（执行端）**：`LIVE_COLUMNS` 变七列，次序逐字 `['提供方','来源','状态','名额','证书到期','档案有效期','下一步']`。「名额」格的可见内容依次是：usage；`queued` 大于 0 时文字 `排队 ${queued}`；`orphaned` 大于 0 时 `<Tag tone="warning">${orphaned} 个已退出</Tag>`。这一格的无障碍名称是 `label` 全文——把整格可见内容包进 `<span aria-label={label}>`（照 `roles-HubPosts.tsx:127` 的 budgetCell 写法；`Table` 的 `td` 不能加 aria-label）。没有 permits（或 permits 不合格）时这一格显示 `—`。不加按钮、不加内联 style、不加 `role="status"`、不加复制入口。
- 边界输入：
  - permits 缺 `occupied`/`capacity`/`counts`，值是 null/字符串/布尔/小数：内核按 D1/D2 的口径（该打的照打，取值两边逐字一致）；前端按 D5 的兜底显示 `—`。
  - 名额库目录存在但库文件不在：内核不加参数（输出与现在逐字相同，没有 permits，也就没有名额行），界面显示 `—`，不报错。
  - `--json` 里 status 整份原样带出 permits。
- 错误与重试：不适用（本片不新增重试语义；服务源码不改，内核跑 Quizs 的错误处理照现状：退出码非 0 或输出不是 `quizs.live-status.v1` 的对象时记问题）。
- 并发、取消与状态变化：不适用（只读展示；内核与界面都不写名额库）。
- 兼容性：
  - 服务 `GET /api/v1/quizs/live` 的信封七字段不变；`data.live[]` 的既有键不变；`api.ts` 只新增导出，既有导出与签名不改。
  - `desktop/web/tests/page-quizs.test.tsx` 的六列表头那一处按七列改；`tests/test_gate_t043_baseline.py` 与 `tests/test_gate_t048_baseline.py` 各按下面 Steps 的写死改法改；这两处之外的旧门禁与既有包内测试一条都不推翻、不删、不弱化。
  - 受保护路径（内核两份与它们的两份用例、`tests/test_kit_roles.py`）由协调人/主模型直接改并合入基线；本合同的 Scope 与 DoD 不含它们。

## Steps
1. 读 `desktop/web/src/api.ts`、`desktop/web/src/pages/readonly1/runtimes-QuizsBlock.tsx`、`desktop/web/src/pages/readonly1/runtimes-quizs-logic.ts`、`desktop/web/src/components/Table.tsx`、`ts/packages/ui/test/quizs-routes.test.ts`、`tests/test_gate_t043_baseline.py`、`tests/test_gate_t048_baseline.py`，确认符号与本合同时一致；不一致就停下报告，不要照抄本文的行号。
2. `ts/packages/ui/test/quizs-routes.test.ts`：在替身部分的 `LIVE_JSON` 里给第一套的 status 加 permits（形状照站主核实的 `{scope, capacity, registered, counts:{queued,held,dispatched,unknown_remote}, occupied, orphaned}`，计数是整数），新增一条用例：`GET /api/v1/quizs/live` 的 `data.live[0].status.permits` 存在，`capacity`/`occupied`/`orphaned` 与 `counts` 四项数字原样到达。**不断言 `permits.scope`**（脱敏口径未核实，值可能被遮）；服务源码不改；既有用例一条不删、不弱化。
3. `desktop/web/src/api.ts`：按 D4 加 `QuizsPermits` 与 `QuizsLiveStatus.permits`，改 `:257–258` 的注释；既有导出与签名不改。
4. `runtimes-quizs-logic.ts`：按 D5 在末尾加 `livePermits`（不碰 DOM、不引计时器、时刻与既有纯函数一样只经 `formatLocalUtc`；从 `../../api` 只 `import type`；`—` 用文件里已有的 `DASH`）。
5. `runtimes-QuizsBlock.tsx`：按 D6 加第七列与名额格（`Tag` 从 `../../components` 引；不加按钮、不加内联 style、不加 `role="status"`、不加复制入口；纯逻辑一律放纯函数文件）。
6. 样式：默认**不改** `runtimes-styles.css`（名额格用既有的类与 Tag 即可）。只有当新增的类名没有现成样式时，才在文件末尾追加一条 `.rt-quizs*` 规则：只用令牌（不写十六进制颜色与颜色函数，`border-radius` 只用 `var()`），除 0 与 1px 外的 px 字面量所在行带出处注释；`.rt-quizs` 规则里不写 `min-width: 900px`、不写 `text-align: right`。
7. `desktop/web/tests/quizs-logic.test.ts`：给 `livePermits` 加用例——有名额无排队、有排队、有已退出、缺 permits、非整数兜底（usage 是 `—`、label 是 `名额：没有数据`）。
8. `desktop/web/tests/page-quizs.test.tsx`：`:145` 的表头断言改成七列 `['提供方','来源','状态','名额','证书到期','档案有效期','下一步']`（`:124` 的用例标题里的「六列」一并改成「七列」）；另加直挂 `QuizsBlock` 的假数据用例：有名额（usage 可见）、有排队、有已退出（warning Tag）、没有 permits（显示 `—`）、名额格的无障碍名称等于 label 全文、整块没有按钮。
9. `tests/test_gate_t043_baseline.py`：只改两处——`:909` 的断言改成 `expect(headsOf(lt), 'live 套表恰好七列').toEqual(['提供方','来源','状态','名额','证书到期','档案有效期','下一步'])`；`:889` 的用例标题里的「live 表恰六列两套就绪」改成「live 表恰七列两套就绪」。该文件其余字（模块说明、ASSUMPTIONS 里的旧措辞、`:144–146` 的常量与注释——`:146` 的 `LIVE_COLUMNS` 在本文件里没有别的引用、S05/S06/S07/S10 的规矩）一律不动。
10. `tests/test_gate_t048_baseline.py`：只改一处——删掉 `BASELINE_DIGESTS` 里 `RUNTIMES_LOGIC_REL: (4401, "203845eaeb026767cc7f683572734caf6d691eebebcaeaf322b23e587f33347f"),` 这一行；其余条目（含 `MOCK_QUIZS_REL`）一字不动。
11. 跑 Validation commands 里与改动相关的检查，记录命令与结果。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
- S02：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
<!-- S01 与 S02 是必需的：内核的 fresh 检查树里没有 node_modules，缺了这两步，ts 与 desktop/web 的检查结构性必红。
     装依赖之后不要改 ts/package.json、ts/bun.lock、desktop/web/package.json、desktop/web/package-lock.json（dependency_changes: forbidden）。 -->

## Validation commands
- V01（必要）：`node node_modules/vitest/vitest.mjs run packages/ui/test/quizs-routes.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V03（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t071_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- R01（必要，基线应通过）：`python -m pytest tests/test_gate_t001_baseline.py tests/test_gate_t002_baseline.py tests/test_gate_t003_baseline.py tests/test_gate_t004_baseline.py tests/test_gate_t005_baseline.py tests/test_gate_t006_baseline.py tests/test_gate_t007_baseline.py tests/test_gate_t008_baseline.py tests/test_gate_t009_baseline.py tests/test_gate_t010_baseline.py tests/test_gate_t011_baseline.py tests/test_gate_t012_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t015_baseline.py tests/test_gate_t016_baseline.py tests/test_gate_t017_baseline.py tests/test_gate_t018_baseline.py tests/test_gate_t019_baseline.py tests/test_gate_t020_baseline.py tests/test_gate_t021_baseline.py tests/test_gate_t022_baseline.py tests/test_gate_t023_baseline.py tests/test_gate_t024_baseline.py tests/test_gate_t025_baseline.py tests/test_gate_t026_baseline.py tests/test_gate_t027_baseline.py tests/test_gate_t028_baseline.py tests/test_gate_t030_baseline.py tests/test_gate_t031_baseline.py tests/test_gate_t032_baseline.py tests/test_gate_t033_baseline.py tests/test_gate_t034_baseline.py tests/test_gate_t035_baseline.py tests/test_gate_t036_baseline.py tests/test_gate_t037_baseline.py tests/test_gate_t038_baseline.py tests/test_gate_t039_baseline.py tests/test_gate_t040_baseline.py tests/test_gate_t041_baseline.py tests/test_gate_t042_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t044_baseline.py tests/test_gate_t045_baseline.py tests/test_gate_t046_baseline.py tests/test_gate_t047_baseline.py tests/test_gate_t048_baseline.py tests/test_gate_t049_baseline.py tests/test_gate_t050_baseline.py tests/test_gate_t051_baseline.py tests/test_gate_t052_baseline.py tests/test_gate_t053_baseline.py tests/test_gate_t054_baseline.py tests/test_gate_t055_baseline.py tests/test_gate_t056_baseline.py tests/test_gate_t057_baseline.py tests/test_gate_t058_baseline.py tests/test_gate_t059_baseline.py tests/test_gate_t060_baseline.py tests/test_gate_t061_baseline.py tests/test_gate_t062_baseline.py tests/test_gate_t063_baseline.py tests/test_gate_t064_baseline.py tests/test_gate_t065_baseline.py tests/test_gate_t066_baseline.py tests/test_gate_t067_baseline.py tests/test_gate_t068_baseline.py tests/test_gate_t069_baseline.py tests/test_gate_t070_baseline.py -q` · cwd：仓库根 · 超时：4140s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：服务透传用例成立——`GET /api/v1/quizs/live` 的 `data.live[].status.permits` 存在，`capacity`/`occupied`/`orphaned` 与 `counts` 四项数字原样到达（服务源码一个字没改）；证据：V01；目的：界面拿得到真实占用，不是自己编的数。
- D02：前端类型齐了——`api.ts` 导出 `QuizsPermits`，`QuizsLiveStatus.permits` 是可选可空，既有导出与签名一个没改；证据：V03、review；目的：内核给的字段有地方落，且不牵动别的调用点。
- D03：纯函数 `livePermits` 对四种形状（有名额无排队、有排队、有已退出、缺 permits）与非整数兜底给出逐字的 usage/queued/orphaned/label（不合格时 usage 是 `—`、label 是 `名额：没有数据`）；证据：V02；目的：缺数据时显示「—」而不是把坏值显示成数字。
- D04：Quizs 区块 live 表是七列，列头逐字 `['提供方','来源','状态','名额','证书到期','档案有效期','下一步']`；名额格显示 usage、排队 `排队 N`、已退出的 `<Tag tone="warning">N 个已退出</Tag>`；整格的无障碍名称是 label 全文（`aria-label` 等于 `名额：已占 X 个，共 Y 个`…）；没有 permits 时显示 `—`；整块没有按钮；证据：V02、V03、G01；目的：站主在运行时页一眼看到每家已占/容量与被已退出请求占住的名额。
- D05：前端两处测试补齐——`quizs-logic.test.ts` 覆盖 `livePermits` 的五种情形，`page-quizs.test.tsx` 覆盖七列表头、四种名额形状、无障碍名称与「整块没有按钮」；证据：V02；目的：显示对了、读屏也念得对。
- D06：旧门禁两处按写死的改法改过——`tests/test_gate_t043_baseline.py:909`（表头七列、提示语「live 套表恰好七列」）与 `:889`（用例标题「live 表恰七列两套就绪」）；`tests/test_gate_t048_baseline.py:133`（删掉 `RUNTIMES_LOGIC_REL` 那一条字节冻结，其余条目一字不动）；证据：G01、R01；目的：门禁与新行为对齐，不削弱门禁。
- D07：既有测试与门禁一条不删、不跳过、不弱化（唯一允许的改动是 `desktop/web/tests/page-quizs.test.tsx` 的六列表头那一处改成七列）；证据：review、R01、V02。
- D08：所有修改都在允许集合内（scope 报告无越界），没有新增或升级依赖（`package.json`、`package-lock.json`、`bun.lock` 一字未改），测试里不出现像凭据的值；证据：scope、review。
- D09：执行报告逐项说明 D01–D08，列出自检命令与结果、遗留问题；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `runtimes-QuizsBlock.tsx` 的列定义、`runtimes-quizs-logic.ts` 的导出集合、`api.ts` 的既有导出与本合同时的不一样）。
- 必须修改允许范围之外的文件才能继续（例如要改 `ts/packages/base/src/secrets.ts`、`ts/packages/ui/src/**`、`desktop/web/src/mock/quizs.ts`、`scripts/**`、`ts/mutations/**`、内核两份受保护文件或新的依赖）。
- 基线里内核还没带上名额库（`scripts/kit_roles.py` 与 `ts/packages/config/src/roles-probe.ts` 仍不带 `--provider-state-dir`），因而 G01 失败：停下报告，不要改门禁文件，也不要自己去改那两个受保护文件。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 3
- max_wall_seconds_per_attempt: 3600
- max_wall_seconds_total: 10800
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：读代码与核实事实 15 分钟；服务用例 10 分钟；前端三处 35 分钟；前端测试 20 分钟；旧门禁两处 10 分钟；跑检查与写报告 30 分钟；总计约 2 小时（单轮上限 60 分钟，超了分两次 attempt 也可）。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D09，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261122T223233782574Z-owner-ead492：

> 已核实（Quizs 主检出 f01126c，按内核的调法 bun + main.ts、hub 的 minimax live 目录实跑，脚本 ui/t071_facts.sh）。
> ① permits 形状与任务书一致：hub 的真名额库上输出 {"scope":"<64 位十六进制>","capacity":4,"registered":true,"counts":{"queued":0,"held":0,"dispatched":0,"unknown_remote":0},"occupied":0,"orphaned":0}，计数都是 JSON 整数。live 文件认不出路由时为 null，这一条是看源码（live status 在 profile 为 null 时给 null），没有实跑到。
> ② 不给 --provider-state-dir：退出码 0，输出里没有 permits 这个键（与现在一样）。给的路径不存在：退出码 2，USAGE。给的是普通文件：退出码 2，USAGE（Expected an existing directory）。
> 更正与补充：给的是存在的目录、但里面没有名额库文件 provider-permits.sqlite 时，同样退出码 2，USAGE（No provider permit store in this directory），什么也不建。所以内核加参数的判据要写成“<仓库>/.agent/mailbox/quizs-state/provider-permits.sqlite 是文件”，只看目录在不在不够。
> ③ 更正：任务书说 live status 对名额库“只读、不写也不建文件”不准确。它不改名额数据，库不在时也不建文件（见 ②）；但它以读写方式打开 SQLite 库，实测一次调用之后 provider-permits.sqlite 大小不变、修改时刻变了（关库时的 WAL 检查点）。合同里写“不改名额数据”，不要写“不碰文件”；内核与界面照旧不写它。
