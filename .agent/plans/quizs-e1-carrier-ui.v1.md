# TASK: quizs-e1-carrier-ui

## Identity
- plan_version: 1
- repository: ThemisTally
- base_sha: d0ca33bcc859aa5cd5aefc18fe621de417cd12af
- risk_level: low
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution

## Goal
总览“运行中”那块的长时间空闲标签按执行载体写计数单位：status 行带 `carrier: "quizs"` 时写“（N 个心跳）”，其余照旧写“（N 个增量）”。CLI 运行时页“能担任”一栏改按适配器判断（不再按 runtime id），quizs 适配器显示“执行端”。只改 desktop/web 的两个纯函数文件、两处调用点与对应的三个测试文件。

## Non-goals
- 不改内核、服务、schema 与任何 `ts/**`、`scripts/**`、`tests/**` 下的文件。
- 不改 `desktop/web/src/api.ts` 与 `desktop/web/src/mock/**`（status 的夹具被很多计数断言用着，一行都不加）。
- 不在总览、任务页或 attempt 详情里加载体标签或说明文字：只换计数单位。
- 不改运行时页的其他规则（`canProbe`、`canModels`、来源标签、命令截断、操作按钮）与 tasks 页。
- 不加、不升依赖。

## Repository facts
- 内核（只读参照，第 215 轮起）：`status --json` 的行只在执行载体是 Quizs 的 attempt 上多一个末尾键 `"carrier": "quizs"`（`scripts/pi_dispatch.py` 的 `cmd_status`，`ts/packages/dispatcher/src/status.ts` 的 `cmdStatus`），pi 的行没有这个键；`ts/packages/contracts/schemas/status-v1.schema.json` 里它是可选属性 `{"enum": ["quizs"]}`。Quizs 的 attempt 的 `live.deltas_since_last_tool` 数的是上次工具调用之后的心跳（15 秒一个），`long_idle` 在满 40 个时为真；内核自己的文字写“（N 个心跳）”（status.ts 的 `liveText`）。
- `desktop/web/src/api.ts` 的 `StatusRow` 是 `(typeof statusJson)[number]`，夹具 `src/mock/status.json` 的行都没有 `carrier`，所以 `StatusRow` 上没有这个属性。`desktop/web/src/pages/readonly1/overview-logic.ts` 已有读宽松字段的写法：`type LooseRow`（约 :25–33）与 `function loose(row)`（约 :35），`idleDeltas(row)`（约 :110）读 `live.deltas_since_last_tool`，`longIdle(row)` 在它上面。
- `desktop/web/src/pages/readonly1/overview-AttemptList.tsx` 的 `AttemptRow`（约 :35–41）渲染标签：`<Tag tone="warning">` 里依次是图标、文字“长时间没有工具调用”、`deltas != null` 时的 `（<span className="tt-num">{deltas}</span> 个增量）`；它从 `./overview-logic` 引入 `checksInfo, idleDeltas, liveElapsed, longIdle, rowName, toolCalls`。
- `desktop/web/src/pages/readonly1/runtimes-logic.ts`：`canServe(id)`（约 :5）按 runtime id 写死 pi、claude-code、codex、opencode 四个值，其余“—”；`isUnconnected(id)`（约 :13）只对 `opencode` 为真。调用点只有 `runtimes-RuntimesView.tsx` 约 :64：`能担任: isUnconnected(rt.id) ? <span className="rt-dim">{canServe(rt.id)}</span> : canServe(rt.id)`。行数据 `rt` 有 `adapter` 字段。
- 内核的适配器表（`scripts/kit_roles.py` 的 `ADAPTERS`，只读参照）：pi 的 headless 角色是 execution 与 contract；claude-code、codex 是交互式宿主；opencode 没有；quizs 自第 214 轮起是 execution。界面上的对应文字：execution 是“执行端”，contract 是“合同端”。
- 测试：
  - `desktop/web/tests/page-logic.test.ts`：约 :104–113 测 `idleDeltas`；约 :179–185 测 `canServe`（五个 id 与适配器同名的值）。
  - `desktop/web/tests/page-overview.test.tsx`：约 :9–14 有 `row(over)` 帮手（`Object.assign` 后断言成 `StatusRow`），约 :71–84 是运行中那块的用例，断言标签文字逐字是“长时间没有工具调用（6420 个增量）”、`data-tone` 是 warning。
  - `desktop/web/tests/page-runtimes.test.tsx`：约 :29–33 的 `RUNTIMES` 夹具五行 id 与适配器同名，约 :82 断言“能担任”一栏是 `['执行端、合同端','交互式宿主','交互式宿主','未接通','—']`。
- 门禁（`tests/test_gate_*.py`，不许改）：t009 钉住 id 与适配器同名时的“能担任”五个值与 pi 行的“长时间没有工具调用（6420 个增量）”，它约 :80 的说明写明探针只用 id 与适配器相同的行；t013、t014 核对 overview-AttemptList 的引入路径（CopyNote 从 `./common-CopyNote`，copyText 从 components）；t043 核对运行时表的表头；t055 核对 canProbe 与 canModels 的规则。这几个门禁都不按字节冻结要改的四个源文件，改完要照样通过。
- 工具链：`desktop/web` 是 npm 工程（`npm test` 是 vitest run，`npm run build` 是 tsc --noEmit 再 vite build），依赖由 Setup 装好；`ts` 是 Bun 工作区。

## Scope
- allowed_modified_files:
  - desktop/web/src/pages/readonly1/overview-logic.ts
  - desktop/web/src/pages/readonly1/overview-AttemptList.tsx
  - desktop/web/src/pages/readonly1/runtimes-logic.ts
  - desktop/web/src/pages/readonly1/runtimes-RuntimesView.tsx
  - desktop/web/tests/page-logic.test.ts
  - desktop/web/tests/page-overview.test.tsx
  - desktop/web/tests/page-runtimes.test.tsx
- allowed_new_files: 无
- allowed_deleted_files: 无
- forbidden_paths: `scripts/**`、`ts/**`、`tests/**`、`docs/**`、`desktop/web/src/mock/**`、`desktop/web/src/api.ts`、`desktop/web/package.json`、`desktop/web/package-lock.json`
- dependency_changes: forbidden
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
- 正常输入：
  - B1：`overview-logic.ts` 新增导出 `export function idleUnit(row: StatusRow): '心跳' | '增量'`。行的 `carrier` 恰好是字符串 `'quizs'` 时返回 `'心跳'`，其余一律返回 `'增量'`。读法照文件里已有的 `loose(row)`：在 `LooseRow` 上加 `carrier?: unknown`，不改 `api.ts`、不改夹具。
  - B2：`overview-AttemptList.tsx` 的标签文字变成“长时间没有工具调用（N 个{单位}）”，单位取 `idleUnit(row)`；其余标记不变：数字仍在 `<span className="tt-num">` 里，`deltas` 为 null 时整个括号不出现，标签色调、图标、`data-long-idle` 都照旧。没有 `carrier` 的行渲染结果与现在逐字相同。
  - B3：`runtimes-logic.ts` 的 `canServe` 与 `isUnconnected` 改为按适配器判断，名字不变，参数改名为 `adapter`：
    - `canServe`：`'pi'` 返回 `'执行端、合同端'`；`'claude-code'` 与 `'codex'` 返回 `'交互式宿主'`；`'opencode'` 返回 `'未接通'`；`'quizs'` 返回 `'执行端'`；其他任何值返回 `'—'`。
    - `isUnconnected`：只有 `'opencode'` 为真。
    - 两处的文档注释改成“按适配器对应”。
  - B4：`runtimes-RuntimesView.tsx` 只改那一处调用：`canServe` 与 `isUnconnected` 都传 `rt.adapter`。这个文件的其余字一个不改。
- 边界输入：
  - `carrier` 是 `'pi'`、空串、null、数字、数组（例如 `['quizs']`）或对象时，B1 都返回 `'增量'`。
  - runtime 的 id 与适配器不同时只看适配器：id `qz`、适配器 `quizs` 显示“执行端”；id `pi-glm`、适配器 `pi` 显示“执行端、合同端”；id `opencode`、适配器 `custom` 显示“—”且不淡显；id `oc2`、适配器 `opencode` 显示“未接通”并包在 `span.rt-dim` 里。
- 错误与重试：不适用（纯展示，不新增读取或请求）。
- 并发、取消与状态变化：不适用（纯函数与无状态渲染）。
- 兼容性：既有导出与它们的名字不变，只多一个 `idleUnit`；id 与适配器同名的行（现有夹具与门禁 t009 用的全是这种）显示结果与现在完全相同；pi 行的标签文字与现在逐字相同。

## Steps
1. 读 Repository facts 里点名的文件，确认符号与本合同时一致；不一致就停下报告，不要照抄行号。
2. 按 B1 改 `overview-logic.ts`。
3. 按 B2 改 `overview-AttemptList.tsx`（`idleUnit` 加进从 `./overview-logic` 的那一行引入，其余引入不动）。
4. 按 B3、B4 改 `runtimes-logic.ts` 与 `runtimes-RuntimesView.tsx`。
5. 补测试，既有用例与断言一条不删、不改、不弱化：
   - `page-logic.test.ts`：`idleUnit` 对 `carrier` 为 `'quizs'` 返回心跳，对没有这个键、`'pi'`、null、数字、`['quizs']`、对象都返回增量；`canServe('quizs')` 是“执行端”；`isUnconnected` 对 `opencode` 为真、对 `quizs` 为假。
   - `page-overview.test.tsx`：新用例在同一次渲染里放两行运行中：一行带 `carrier: 'quizs'`，`live` 为 `{ tool_calls: 5, elapsed_seconds: 700, deltas_since_last_tool: 45, long_idle: true }`，它的标签文字逐字是“长时间没有工具调用（45 个心跳）”、`data-tone` 是 warning；另一行没有 `carrier`，`deltas_since_last_tool` 为 120，标签文字逐字是“长时间没有工具调用（120 个增量）”。
   - `page-runtimes.test.tsx`：新用例用边界输入里的四行（id 与适配器不同）渲染运行时表，按行断言“能担任”的文字，并断言只有适配器 `opencode` 那一行的这一格包在 `span.rt-dim` 里。原来的 `RUNTIMES` 夹具与断言不动。
6. 跑 V01 与 V02，记录命令与结果。G01 要二十分钟上下，由验收端跑，执行端不必自跑。
7. 写执行报告；遇到合同没有定义的行为，停下报告。

## Setup
- S01：`npm ci --no-audit --no-fund` · cwd：desktop/web · 超时：900s
- S02：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。需要截短输出时，照抄执行说明“机器合同摘要”里每条检查的“自检照抄”写法。不要把输出写到 `/tmp/v01.txt` 这类固定路径。不要自己做变异检查（故意改坏实现，包括把仓库复制到临时目录去改）：验收端会在固定候选上做。

- V01（必要）：`npm test` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`Tests\s+[1-9]\d* passed`
- V02（必要）：`npm run build` · cwd：desktop/web · 超时：900s · 期望退出码：0 · 输出须匹配：`built in`
- G01（必要）：`python -m pytest tests/test_gate_t009_baseline.py tests/test_gate_t013_baseline.py tests/test_gate_t014_baseline.py tests/test_gate_t043_baseline.py tests/test_gate_t055_baseline.py -q` · cwd：仓库根 · 超时：2400s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：`idleUnit` 按 B1 与边界输入判断；证据：V01 中 page-logic 的新用例；目的：Quizs 的 attempt 数的是心跳，不能被写成消息增量，拿不准的值一律回到 pi 的说法。
- D02：总览标签按 B2 显示，Quizs 行是“（45 个心跳）”，pi 行与现在逐字相同；证据：V01 中 page-overview 的新用例与原有用例，G01 的 t009；目的：站主一眼看出一个 Quizs 执行端空闲了多久，pi 的显示不受影响。
- D03：“能担任”按 B3、B4 按适配器显示，quizs 是“执行端”，id 与适配器不同的行显示对，改过的四个源文件过类型检查与构建；证据：V01 中 page-logic 与 page-runtimes 的新用例，V02，G01 的 t009、t043、t055；目的：运行时页说清每个登记的 runtime 能担任什么，跟用户给它起的名字无关。
- D04：验收端在候选上用 mutate 做的下列变异都要被测试抓住：`idleUnit` 恒返回增量；`idleUnit` 对任何真值的 `carrier` 都返回心跳；调用点改回传 `rt.id`；`canServe('quizs')` 返回“—”；`isUnconnected` 对 `quizs` 为真；证据：review（mutate）；目的：新规则有测试把守，不只是碰巧通过。
- D05：所有修改都在允许集合内，没有改依赖、夹具与 `api.ts`；证据：scope。
- D06：没有删除、跳过或弱化既有测试，原有断言一字未改；证据：review。
- D07：执行报告逐项说明 D01–D06，列出自检命令与结果、遗留问题；证据：review。

## Stop conditions
- 基线、接口或必要文件与 Repository facts 不符（例如 `overview-logic.ts` 没有 `LooseRow` 与 `loose`，或调用点不止一处）。
- 必须修改允许范围之外的文件才能继续（例如要改 `api.ts`、夹具、门禁或内核）。
- 需要新增或升级依赖、远程写入、访问凭据或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为。
- 达到单轮时限。

## Budget
- max_attempts_total: 2
- max_wall_seconds_per_attempt: 3000
- max_wall_seconds_total: 6000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Quizs 不回报费用，以 StepFun 套餐账单为准）
- 时间分配：读代码与核实事实 8 分钟；实现 10 分钟；补测试 12 分钟；跑 V01 与 V02 6 分钟；写报告 4 分钟

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D07，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
