# TASK: t113-contract-fanout-probe-c2

## Identity
- plan_version: 4
- repository: ThemisTally
- base_sha: 74de5ff8d76e98ac4365dcd0152c6bcdc3efdccb
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单一主任务 T113 内交付 C2 批次：新建 `ts/packages/hub/src/fanout.ts` 的 `runContractFanoutProbe`，在 `acceptContract` 写盘前对合同做四类一阶扇出静态预检（1a 包导出、1b 新增包内模块、2 活跃变异锚点、3 Schema 消费端、4 静态反向 import），失败时零副作用阻断；扩展 `fanout_waivers` 双端协议（Broker Schema/白名单/归因与 Hub 提取 fail-closed）；规则 2 豁免时自动生成符合 T112 七键规范的 `AUTO-MUT-*` 排雷导航；规则 4 的修改警告与变异清单修改提醒写入 `ts.contract.fanout_audit_warnings`、随 `bumpContractVersion` 继承，并按非热修补 `4-audit-pre` 注入例行与协调人两条 brief 路径；同步 contract/audit 角色提示词。旧合同、旧门禁、既有测试与全部活跃变异锚点保持不变。

## Non-goals
- 不实现 C3：不新建、不实现 `check-guards.ts`、`Validation commands` 静态防空跑预检或 `baseline → check --fresh` 计数单调性核验。
- 不修改 `ts/packages/hub/src/contract.ts`、`ts/packages/hub/src/runexec.ts`、`ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/navigation.ts`、`ts/packages/hub/src/normative.ts`、`ts/packages/hub/src/surface.ts`、`ts/packages/hub/src/schema.ts`、`scripts/hub/coordinator.md`、任何既有 `tests/**`（含 `tests/test_gate_t*_baseline.py` 与 `tests/test_gate_t113_*.py`）。
- 不修改 `ts/mutations/*.ts.json`；不改 `ts/package.json`、`ts/bun.lock`；`ts/packages/hub/package.json` 只允许在 `exports` 追加 `"./fanout": "./src/fanout.ts"`，不得改 dependencies/devDependencies 或其它字段。
- 不新增、升级或删除依赖；不新增仓库外事实（规划端 `external_facts` 为 `[]`）。
- 不做二阶调用链、动态 `import()`/`require()`、跨仓消费者或运行时反射分析。
- 不修改 `scripts/hub/schemas/contract.json` 的顶层 `required`、既有属性与 11 关键字子集；不新增独立 Schema 文件；不修改 `ts/packages/hub/src/constants.ts` 的 `ROLE_EXTRA_OUTPUT`。
- 不改既有 `ts/packages/hub/test/*.test.ts` 与 `ts/tests/broker/*.test.ts` 的用例或断言（只允许新增 `ts/packages/hub/test/contract-fanout-probe.test.ts`）；不改 `desktop/**`、`dist/**`、`ts/packages/cli/src/embedded-assets.ts`、`ts/packages/quizs-base/src/build-identity.ts`。
- 不让 `@themis/broker` 读状态、起 git、读合同正文或做基线原文反查；Broker 只做纯静态 JSON 解析、白名单与角色 Schema 校验。
- 不把 `AUTO-MUT-*` 导航或 `fanout_audit_warnings` 升级为规范约束，不写进规范正文；`## Repo navigation` 节保持只读参考语义。

## Repository facts
以下为合同端在工作区（基线上）只读核实的事实；行号为当前工作区定位，不构成跨版本不变量，符号名、文案与调用次序是既定事实。

- `ts/packages/hub/src/accept.ts`（488 行）：
  - 顶部已从 `./navigation.ts` 引入 `resolveContractRepoNavigation, renderRepoNavigationSection, upsertRepoNavigationSection`，从 `./surface.ts` 引入 `validateContractPublicSurface`；`./contract.ts` 与 `./heavy.ts` 等既有 import 保留。
  - `acceptContract` 次序：`contractSource` → 首行校验 → `gateCompatProblems` → 版本/路径已存在检查 → `normalizeIdentity`/`normalizeMarkup` → `deriveContractJson(baseMarkup)`（异常时留空 Map `new Map()`；正常时返回含 `scope` Map 的合同字典，`scope` 四个列表缺省为 `[]`）→ `validateContractPublicSurface(hub, ts, baseMarkup, derived, output)` → `const [navItems, navProblems] = resolveContractRepoNavigation(hub, ts, baseMarkup, output, []);` → `mkdirSync(purePathParent(path), { recursive: true })` → 旧稿归档/事件/写盘 → `contractEntry`（仅非空时写入 `public_surface` 与 `repo_navigation`）→ `ts.set("contract", contractEntry)` → `revalidateContract` → 仅新版本跑 `budgetProblems`。在 `mkdirSync` 之前为止没有任何文件、目录、事件或 `ts` 副作用。
  - `bumpContractVersion` 只复制 Markdown 并替换 `- plan_version:`，随后按 `prevPublicSurface`/`prevRepoNav` 的写法显式继承 `public_surface` 与 `repo_navigation`；新字段不会自动继承。
- `ts/packages/hub/src/navigation.ts`（505 行）：
  - 导出 `readBaseSnapshotText(hub, ts, relPosixPath): string | null`：路径安全校验后优先读 `ts.workspaces.base`（要求 `commit === base_head` 且目录存在），否则回退 `readGitBlobText`（git blob）。
  - 导出 `resolveContractRepoNavigation(hub, ts, contractMd, output, autoNavItems = []): [PyDict[], string[]]`：围栏感知拦截手写 `Repo navigation` 标题；对照未过滤的 `ts.verified_plan_nav` 校验 `omit_plan_nav_ids`；对 `extra_navigation` 逐条做字段/码点长度/基线存在/`locateUniqueNormalizedSpan` 唯一反查/`assertNoCodeLeak` 校验；合并顺序为 `keptPlanItems + validatedExtraItems + autoNavItems`，查重后 `> 30` 报 `Repo navigation 合并后共 <N> 条，超过上限 30 条`。
  - 导出 `renderRepoNavigationSection(baseHead, items)`：每条直接读取 7 键 `nav_id`、`kind`、`file`、`start_line`、`end_line`、`anchor_preview`、`note` 并渲染 `- <nav_id> [<kind>] \`<file>\`:L<start>-L<end> — <note>（锚点：\`<anchor_preview>\`）`；`autoNavItems` 不再做第二次数值/长度校验，由 `fanout.ts` 自行保证。
  - 导出 `upsertRepoNavigationSection`：章节排在 `## Public surface` 之后、`## Gate Compat`/`## 站主决定` 之前。
- `ts/packages/hub/src/normative.ts` 导出 `locateUniqueNormalizedSpan`（空白折叠、唯一命中、1-based `[startLine, endLine]`、非 BMP 不错位）、`assertNoCodeLeak`、`readGitBlobText`。`ts/packages/hub/src/surface.ts` 的 `validateContractPublicSurface` 返回 `[PyDict | null, string[]]`；非 null 时 `surface` 是 `Map{policy, items}`，`items` 是由 `Map{surface_id, kind, entry_path, exact_signature}` 组成的数组（真实形状，不是原始 `public_surface` 数组）。
- `ts/packages/dispatcher/src/patterns.ts` 导出 `compilePatterns(patterns, ignoreCase?)` 与 `matches(compiled, path)`：整串 glob（`*` 单层、`**` 任意层、`?` 单字符），与合同 Scope 语义一致；`@themis/dispatcher/patterns` 已被 `surface.ts` 使用，`@themis/hub` 依赖 `@themis/dispatcher`。
- `ts/packages/hub/src/turn.ts` contractor 分支（约 910–947 行）：读 `contract-meta.json`（空/坏 JSON/非对象 `return null`，不回退旧 `contract.json`；文件不存在才读 `contract.json`）；现拷入 `contract_md`/`contract_md_file`/`gate_compat`/`surface_policy`/`public_surface`/`omit_plan_nav_ids`/`extra_navigation` 与 `downstream_notes`；`v2Role === "planner"` 分支读 `repo-navigation.json`（解析失败返回 `null`）。
- `ts/packages/broker/src/adjudicator.ts`（4636 行）contractor 终局分支：约 4332–4369 行读 `draft/contract-meta.json`，空/坏 JSON/非对象分别返回 `draft/contract-meta.json is empty` / `is not valid JSON` / `must be a JSON object`；`allowedContractMetaKeys` 现为八键（`contract_md`、`contract_md_file`、`gate_compat`、`downstream_notes`、`surface_policy`、`public_surface`、`omit_plan_nav_ids`、`extra_navigation`），未知键返回 `draft/contract-meta.json: unexpected property "<key>"`；复制循环把七键原样拷入 `extra`；约 4485–4499 行的 schema 错误归因已含 `/contract_md`、`/contract_md_file`、`/gate_compat`、`/surface_policy`、`/public_surface`、`/omit_plan_nav_ids`、`/extra_navigation`，命中返回 `draft/contract-meta.json: ${err}`。
- `scripts/hub/schemas/contract.json`（126 行，CRLF）：顶层 `type: "object"`、`additionalProperties: false`、`required: ["letter", "report", "state"]`；现有属性 `letter`/`report`/`state`/`contract_md`/`contract_md_file`/`gate_compat`/`surface_policy`/`public_surface`/`omit_plan_nav_ids`/`extra_navigation`。只使用 `ts/packages/hub/src/schema.ts` 的 `SCHEMA_KEYWORDS` 11 关键字子集（`type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`）；`additionalProperties` 只许 `false`，`pattern` 只许 ASCII 且不得含 `(?P`。
- `ts/packages/hub/package.json`：`exports` 为对象映射，最后一项是 `"./navigation": "./src/navigation.ts"`；现有 `./accept`、`./navigation`、`./surface`、`./taskstate`、`./turn`、`./engine` 等全部保留。
- `ts/packages/hub/src/taskstate.ts`（728 行）：`HOTFIX_REVIEW` 在第 527 行；`renderRoutineBrief(repo, ts, move)` 从第 537 行起，含 `const hotfixDiff = suffix === "4-audit-pre" && kind === "开工" ? pyGet(pyItem(ts, "oracle"), "hotfix_diff") : null;`、`const hotfix = pyTruthy(hotfixDiff) ? str(hotfixDiff) : null;`，末尾为 `if (hotfix !== null) lines.push("", "## 这是门禁热修补之后的重做", "", ...HOTFIX_REVIEW);` 与 `return lines.join(LF) + LF;`（第 613–614 行）。文件内多处活跃变异锚点（`hub-a`、`hub-hotfix-brief`、`base-f`、`hub-k1` 等）。
- `ts/packages/hub/src/engine.ts`（1981 行）：`ApplyCoordinatorDeliveryOptions.briefPrefix`（第 181 行）；`hotfixReason` 从 `./taskstate.ts` 导入（第 55 行）；`route`（第 477 行起）用 `renderRoutineBrief` 生成例行 brief；`applyValidatedCoordinatorLetter`（第 699 行起）在 `(kind === "开工" || kind === "返工") && WORKERS.includes(to)` 块内取 `const brief = pyGet(item, "brief");`，构造 `const briefExtras = { repoBounce: repoBounceRecord, briefPrefix: options.briefPrefix ?? null, };`，随后 `if (rosterSpec(to).adapter === "quizs") this.writeBrief(meta.get("task-id") as string, brief as string, briefExtras); else if (typeof brief === "string" && pyStrip(brief)) this.writeBrief(meta.get("task-id") as string, brief, briefExtras);`；`writeBrief`（第 955 行）按 `repoBounce`、`briefPrefix`、正文顺序以空行连接写 `brief.md`。`hotfixReason(ts)` 在 `taskstate.ts` 第 207 行起，其判定只看 `exec.conflicts`/`exec.gate_claim`/`audit_post`/`owner_rework`，不检查 `ts.hotfix`。engine.ts 内 `hub-i1`、`hub-k1`、`hub-dirty-landing` 等有大量活跃变异锚点。
- `scripts/hub/worker.md`（139 行，CRLF）：`<!-- 角色:contract -->` 在第 25 行、`<!-- 角色:audit -->` 在第 82 行。contract 块现含 T110/T112 令牌（`## Repo navigation`、`omit_plan_nav_ids`、`extra_navigation`、`draft/contract-meta.json`、`1-plan`、`EX-1`、`surface_policy`、`public_surface`、`exact_signature` 等）；audit 块含 T110/T111 令牌（`public_surface`、`bound_surface_ids`、`公开契约面`、`defect_rulings`、`candidate_defects` 等）。
- 活跃变异清单与退役：`ts/mutations/*.ts.json` 中存在活跃清单命中 `ts/packages/hub/src/accept.ts`、`taskstate.ts`、`engine.ts`（如 `hub-e2b.ts.json`、`hub-check-limits.ts.json`、`hub-k1.ts.json`、`hub-a.ts.json`、`base-f.ts.json`、`hub-hotfix-brief.ts.json`、`hub-i1.ts.json`、`hub-dirty-landing.ts.json` 等；另有若干活跃清单，以真实文件为准；`hub-budget-stop.ts.json`、`hub-i2.ts.json`、`hub-j3a.ts.json` 等属退役清单）。`ts/packages/contracts/test/mutation-specs.test.ts`（145 行）以 `RETIRED_PRE_CUTOVER_SPECS = new Set([...])` 列出退役文件名；活跃清单逐条按 `text.split(CRLF).join(LF)` 与 `old.split(CRLF).join(LF)` 不重叠计数，必须恰好等于 `count ?? 1`；清单结构固定 `{ mutations: [{ name, file, old, count? }] }`。
- 既有测试设施：`ts/packages/hub/test/repo-navigation.test.ts` 给出本仓库的测试模式：`afterEach` 清理临时目录与 `ControlDb`、临时 git 仓（`git init` + commit 产出 `base`）、真实 `Hub`、`acceptContract`/`bumpContractVersion`（可注入 `deps = { runPd, contractRequirements, budgetProblems, revalidateContract }`）、`Engine`、`BrokerAdjudicator`/`ControlDb`/`issueLaunchTicket`/`initFileAttributes()`；`ts/packages/broker/src/adjudicator.ts` 的 worker 夹具见 `ts/tests/broker/contract-surface-schema.test.ts` 与 `worker-run-e2e.test.ts`。
- 旧门禁基准（本片不得修改，只作兼容性约束）：`tests/test_gate_t112_baseline.py` 断言 `contract.json` 顶层 `required == ["letter", "report", "state"]`、`additionalProperties is False`、11 关键字与禁用关键字清单、`omit_plan_nav_ids`/`extra_navigation` 形状、`ts/packages/hub/package.json` 的 `./navigation` 导出、`worker.md` contract 块六个令牌与 planner 块令牌、`acceptContract` 无 Scope 极简合同夹具（`ts` 仅含 `base_head`/`task`/`contract_task`/`contract`/`verified_plan_nav`，无 `workspaces`，无 `## Scope`）与无导航旧合同的零回归；`tests/test_gate_t110_baseline.py` 断言 contract/gate Schema 顶层 `required` 与 `surface_policy`/`public_surface` 形状、`worker.md` 与 `constants.ts` 的 T110 令牌；`tests/test_gate_t111_baseline.py` 断言 gate/audit schema 与 `ROLE_EXTRA_OUTPUT` 令牌。
- 工具链与外部事实：规划端未声明任何仓库外事实（`external_facts: []`）；本片纯仓内 TypeScript/JSON/Markdown 改造。验证命令沿用已验收合同 `t112-repo-navigation-jev-c1` / `t111-gate-post-quota-dismissal-g3` 在同仓库、同 Bun/TypeScript 基线上的调用与输出匹配：`bun run typecheck`（cwd `ts`）、`bun test --max-concurrency 4 --timeout 30000 packages/hub/test`、`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts`、`bun test --max-concurrency 4 --timeout 30000 tests/broker`，输出匹配沿用 `(?s)(?=.*[1-9]\\d* pass)(?=.*\\b0 fail\\b)`；`python -m pytest ... -q` 沿用既有 `\\d+ passed` 匹配。合同端本回合无 `bash_exec`，未实跑。
- 基线检查：合同端未运行任何测试；合同检查在基线上的结果由内核在执行之前跑过（基线检查记录），执行端不必动手前先跑一遍整套测试。G01 在基线上应失败（`tests/test_gate_t113_baseline.py` 由门禁端稍后新增，基线还没有该文件）；V01–V05 在基线上应通过（现有仓库基线，Setup `S01` 先按 `ts/bun.lock` 链接依赖）。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/contract.json
  - scripts/hub/worker.md
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/hub/package.json
  - ts/packages/hub/src/accept.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/fanout.ts
- allowed_new_files:
  - ts/packages/hub/src/fanout.ts
  - ts/packages/hub/test/contract-fanout-probe.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t113_*.py
  - tests/test_gate_t*.py
  - tests/conftest.py
  - scripts/hub/gate_probe.py
  - scripts/hub/coordinator.md
  - ts/package.json
  - ts/bun.lock
  - ts/mutations/**
  - ts/packages/cli/src/embedded-assets.ts
  - ts/packages/quizs-base/src/build-identity.ts
  - ts/packages/hub/src/contract.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/hub/src/navigation.ts
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/surface.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/contract-checks.ts
  - ts/packages/hub/src/positive.ts
  - ts/packages/dispatcher/src/contract.ts
  - ts/packages/dispatcher/src/patterns.ts
  - ts/packages/contracts/**
  - ts/tests/**
  - desktop/**
  - dist/**
- dependency_changes: forbidden（`ts/packages/hub/package.json` 在 allowed_modified_files 中，只允许在 `exports` 追加 `"./fanout": "./src/fanout.ts"` 一条导出映射，不得改 dependencies/devDependencies 或其它字段；`ts/package.json` 与 `ts/bun.lock` 不改）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract

以下都是已定做法。未列入内核写入的 `## Public surface` 节（`surface_policy = FROZEN_PUBLIC_SURFACE`，PS-1、PS-2）的内部辅助函数、常量名、缓存结构与文件内分层由执行端自由设计；已冻结的导出名、参数顺序、返回形状、错误消息关键子串与 Markdown 标题必须逐字一致。`PyDict` 在运行时是 `Map<string, PyValue>`，`PyValue` 是 `Map`/数组/字符串/布尔/`number`/`bigint`/`null` 的联合；列表是 JS `Array`；`bigint` 行号由 `BigInt(...)` 构造。

### B0 红线与总则（逐条验收）
- **红线 1（公开面冻结）**：`ts/packages/hub/src/fanout.ts` 只导出 `## Public surface` 冻结的 `FanoutProbeResult` 与 `runContractFanoutProbe`，其余辅助函数/常量/缓存全部不导出（名字自由）。`ts/packages/hub/package.json#exports` 只追加 `"./fanout": "./src/fanout.ts"`，既有导出逐字保留（给 `"./navigation": "./src/navigation.ts"` 补逗号并新增该行）。不建 `src/index.ts` 桶文件。
- **红线 2（零副作用边界）**：`acceptContract` 中 `runContractFanoutProbe` 必须在 `validateContractPublicSurface` 通过之后、`resolveContractRepoNavigation` 与 `mkdirSync`/旧稿归档/写盘/`appendEvent`/`ts.set("contract", ...)` 之前调用；`fanout.blockingProblems` 非空时 `acceptContract` 直接 `return fanout.blockingProblems`，不得创建 `.agent/plans` 或任何目录，不得归档旧稿、写合同文件、追加事件或修改 `ts`。
- **红线 3（无 Scope 与历史短路）**：`runContractFanoutProbe` 开头若 `!(derived instanceof Map) || !(derived.get("scope") instanceof Map)`，立即返回 `{ blockingProblems: [], autoNavItems: [], auditPreWarningsMd: "" }`，不读盘、不起 git。`derived.scope` 存在但 `allowed_modified_files`、`allowed_new_files`、`allowed_deleted_files` 三个列表均为空、`surface` 为 `null`、且 `output` 不含 `fanout_waivers` 键时，同样不访问基线（零读盘、零 git 调用）返回空结果。T112 的无 Scope 极简合同夹具必须零改动通过。
- **红线 4（基线读盘纪律）**：
  - 解析基线目录 `baseDir`：若 `ts.workspaces.base` 是 Map 且 `path` 为非空字符串、`commit === base_head`、且 `path` 是存在的目录 → 用该目录；否则若在 `hub.repo` 执行一次 `git rev-parse HEAD` 的结果等于 `base_head` → 用 `hub.repo`；否则 `baseDir = null`。
  - `baseDir !== null` 时，全部基线文件读取与目录枚举都用 `node:fs` 直读该目录；单次 `runContractFanoutProbe` 调用内对同一文件、同一目录的读取结果缓存复用（每个文件至多读一次，`package.json`、`mutation-specs.test.ts`、清单 JSON 与源文件都算）。
  - `baseDir === null` 时：规则 1a 仍可用 `readBaseSnapshotText(hub, ts, "ts/packages/<pkg>/package.json")` 做单文件基线读取（读不到按未映射处理）；规则 2 与规则 4 整体短路（不阻断、不告警、不自动导航）。
  - `runContractFanoutProbe` 是同步接口，不得启动异步子进程；除至多一次 `git rev-parse HEAD` 外不得启动任何 git 子进程，禁止逐文件 `git show`。规则 2、规则 4、规则 1a、规则 3 各自只在存在触发对象时才读盘。
- **红线 5（Schema 11 关键字与双端 Fail-Closed）**：`scripts/hub/schemas/contract.json` 只新增可选属性 `fanout_waivers`；不得使用 `oneOf`/`anyOf`/`minItems`/`maxItems`/`minimum`/`maximum`/`uniqueItems`；`pattern` 只写 ASCII 且不含 `(?P`；顶层 `required` 保持 `["letter", "report", "state"]`、`additionalProperties: false` 不变。Broker 与 Hub 双端都拒收 `null`/非数组/非法条目。
- **红线 6（变异锚点纪律）**：`ts/packages/hub/src/accept.ts`、`taskstate.ts`、`engine.ts` 的全部既有活跃变异锚点原文与出现次数必须逐字不变；`ts/mutations/*.ts.json` 一律不改。只允许新增 import 行、新增语句/辅助函数与新增条件分支，不得重排、缩写、合并或格式化既有代码行（尤其 `renderRoutineBrief` 的 `hotfixDiff`/`hotfix`/`HOTFIX_REVIEW`/`return lines.join(LF) + LF;` 行、`applyValidatedCoordinatorLetter` 的 `briefExtras` 对象字面量与 `writeBrief` 调用行、`acceptContract`/`bumpContractVersion` 的既有行）。
- **红线 7（源码卫生与既有约定）**：`ts/packages` 内不出现不可见字符（`source-hygiene.test.ts` 禁止 BOM、NBSP、控制字符、U+2028/2029、U+FFFD 等，TAB 与行尾 CR 除外）；既有测试纪律不变：不修改、删除、跳过或放宽任何既有断言，不把业务逻辑复制进测试，不为过测试写硬编码特判。

### B1 Schema 与 `fanout_waivers` 双端协议
- `scripts/hub/schemas/contract.json` 的 `properties` 新增可选属性 `fanout_waivers`，结构与任务书逐键一致（`description` 文案按任务书）：
  - `{"type":"array","description":"合同交差一阶扇出预检的显式豁免声明（写在 draft/contract-meta.json）：确认无需扩大 Scope 时逐项声明豁免理由","items":{"type":"object","additionalProperties":false,"required":["rule_id","target_path","reason"],"properties":{"rule_id":{"type":"string","enum":["INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT","PRESERVE_MUTATION_SPEC_ANCHORS","SCHEMA_META_ONLY_NO_CONSUMER_CHANGE"],"description":"豁免的扇出规则编号"},"target_path":{"type":"string","minLength":1,"maxLength":260,"description":"触发该扇出规则的源文件、Schema 文件或包 package.json 相对路径"},"reason":{"type":"string","minLength":8,"maxLength":240,"description":"确认不构成范围遗漏的具体技术依据"}}}}`。
  - 其余既有属性、顶层 `required`、`additionalProperties: false` 与 `type: "object"` 逐字不变；不新增其它属性。
- Broker `ts/packages/broker/src/adjudicator.ts`：
  - `allowedContractMetaKeys` 增加 `'fanout_waivers'`（共九键：`contract_md`、`contract_md_file`、`gate_compat`、`downstream_notes`、`surface_policy`、`public_surface`、`omit_plan_nav_ids`、`extra_navigation`、`fanout_waivers`）；未知键仍返回 `draft/contract-meta.json: unexpected property "<key>"`。
  - 复制循环键列表增加 `'fanout_waivers'`，存在即原样拷入 `extra`（显式 `null` 或错类型交给角色 Schema 拒收）。
  - schema 错误归因条件增加 `err.includes('/fanout_waivers')`，命中返回 `` `draft/contract-meta.json: ${err}` ``。既有八键、`downstream_notes`、空/坏 JSON/非对象行为与归因不变。
- Hub `ts/packages/hub/src/turn.ts` contractor 分支：在现有 `meta !== null` 拷贝块内新增：
  - 当 `meta.has("fanout_waivers") && meta.get("fanout_waivers") !== undefined` 时检查 `Array.isArray(value)`：若为 `null` 或任何非数组值（对象、字符串、数字、布尔）→ `readDraftDeliverable` 必须 `return null`（fail-closed）；若为数组 → `out.set("fanout_waivers", value as PyValue)` 原样传出（数组内条目不在此处校验，非法条目由 `runContractFanoutProbe` 记阻断、Broker 由 Schema 拒收）。
  - 未提供该键时不设该键；`meta.has("fanout_waivers")` 但值为 `undefined` 时不处理。既有 `omit_plan_nav_ids`/`extra_navigation` 原样拷贝、其余键提取、`contract-meta.json` 畸形返回 `null` 且不回退 `contract.json` 的规则完全不变。
- 双路径一致：同一份合法 `contract-meta.json` 的 `fanout_waivers`，Broker `extra['fanout_waivers']` 与 Hub `readDraftDeliverable("contractor", ...).get("fanout_waivers")` 语义相等（数组元素：Broker 为普通对象、Hub 为 `Map`，与既有 `public_surface` 一致）。非法 `rule_id`、`target_path` 空或超 260 码点、`reason` 少于 8 或多于 240 码点、缺字段、多余字段、`null`/非数组：Broker 由 `contract.json` Schema 拒收且错误以 `draft/contract-meta.json` 归因；Hub 对 `null`/非数组返回 `null`，对数组内非法条目原样传给 `runContractFanoutProbe` 并记阻断（B5）。

### B2 规则 1a（包导出硬拦截，不可豁免）
- 仅当 `surface` 是 Map 且 `surface.get("items")` 是数组时执行，按 `items` 顺序逐项检查；`surface === null` 或非 Map 时跳过 1a。
- 仅处理 `kind` 为 `"EXPORT_SYMBOL"` 或 `"TYPE_SHAPE"` 且 `entry_path` 匹配 `^ts/packages/([^/]+)/src/(.+\.ts)$` 的条目；其它 `kind` 或路径不触发。
- 读取基线 `ts/packages/<pkg>/package.json`（`baseDir` 直读，否则 `readBaseSnapshotText`；文件缺失、解析失败或无 `exports` 视为未映射）；收集 `exports` 内所有字符串值（对象/数组值递归展开，嵌套条件对象内的字符串也算）：
  - 值等于 `./src/<rel>`（`<rel>` 是 `entry_path` 去掉 `ts/packages/<pkg>/src/` 前缀后的部分）→ 已映射；
  - 值以 `./src/` 开头且含 `*` 时，把 `*` 当作任意非空串（可含 `/`）按前缀/后缀匹配 `./src/<rel>`，命中 → 已映射。
- 未映射时：若 `ts/packages/<pkg>/package.json` 被 `allowed_modified_files` 任一模式覆盖（`compilePatterns`/`matches` 整串匹配）→ 通过；否则加入 `blockingProblems`，逐字为：
  - `` `[1a] public_surface ${surface_id} 的入口 ${entry_path} 未映射到 ts/packages/${pkg}/package.json#exports，且 ts/packages/${pkg}/package.json 不在 allowed_modified_files（规则 1a 不可豁免）` ``
- 任何 `fanout_waivers` 条目都不能放行 1a（枚举中没有 1a 规则；伪造其它 `rule_id` 只对 1b/2/3 生效）。

### B3 规则 1b（新增包内模块）
- 遍历 `allowed_new_files`（非数组视为空）的每个字符串条目 `P`（空白条目跳过），对匹配 `^ts/packages/([^/]+)/src/.+\.ts$` 且不以 `.test.ts` 或 `.spec.ts` 结尾的 `P`（包名 `<pkg>`）：
  - `ts/packages/<pkg>/package.json` 被 `allowed_modified_files` 覆盖 → 通过；
  - 否则若存在合法豁免（B5）`rule_id === "INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT"` 且 `target_path === P` 或 `target_path === "ts/packages/<pkg>/package.json"` → 通过；
  - 否则加入 `blockingProblems`，逐字为：`` `[1b] 新增包内模块 ${P} 未映射到 exports，且 ts/packages/${pkg}/package.json 不在 allowed_modified_files（可填 INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT 豁免）` ``。
- `.test.ts`/`.spec.ts` 结尾的新文件与 `test/` 下（不含 `/src/`）的新文件不触发；通配模式（如 `ts/packages/hub/src/*.ts`）按字面条目判定（不以测试后缀结尾即触发，按 Fail-Closed 处理）。

### B4 规则 2（活跃变异锚点、退役隔离与 `AUTO-MUT-*` 自动导航）
- 触发对象 `targetSet2`：`allowed_modified_files ∪ allowed_deleted_files` 的字符串模式（去空白）与基线中 `ts/packages/` 下的文件集合的交集；字面模式若在基线不存在则不产生锚点（无基线文本即无活跃锚点）。只有 `baseDir !== null` 且 `targetSet2` 非空时才读取 `ts/mutations/` 与 `ts/packages/contracts/test/mutation-specs.test.ts`；否则规则 2 不产生阻断、警告或自动条目。
- 退役集合：从基线 `ts/packages/contracts/test/mutation-specs.test.ts` 提取 `const RETIRED_PRE_CUTOVER_SPECS = new Set([` 与 `]);` 之间的全部字符串字面量（单双引号均可）作为退役文件名集合；文件不存在或该模式未命中时退役集合为空（不得按文件名或修改时间猜测）。
- 遍历基线 `ts/mutations/` 下所有 `*.ts.json` 文件名（字典序），跳过退役集合中的文件名；解析失败的文件跳过；对每份活跃清单的 `mutations` 数组逐条取 `name`/`file`/`old`：
  - 仅当 `old` 为非空字符串、`file` 命中 `targetSet2`、且 `old.split(CRLF).join(LF)` 在基线 `file` 文本的 `split(CRLF).join(LF)` 中不重叠出现 ≥ 1 次时，记为 `file` 上的一条活跃锚点（`CRLF = String.fromCharCode(13, 10)`、`LF = String.fromCharCode(10)`，与 `mutation-specs.test.ts` 同法）；同一 `old` 出现多次取首次命中。
  - 行区间在 LF 规范化文本（`\r\n`→`\n`）上按 JS 字符串索引计算 1-based 行号：`startLine = 1 + 命中起点之前的 "\n" 个数`，`endLine = startLine + old 规范化文本中 "\n" 的个数`；不得按 UTF-16 码元长度或码点重算行号，非 BMP 字符不得使行号偏移。
  - 该 `file` 上存在活跃锚点时：若 `ts/mutations/<spec>.ts.json` 被 `allowed_modified_files` 覆盖 → 该清单对该文件无需豁免（计入 B7 变异清单修改提醒）；否则若存在合法豁免（B5）`PRESERVE_MUTATION_SPEC_ANCHORS` 且 `target_path === <file>` 或 `target_path === "ts/mutations/<spec>.ts.json"` → 该清单对该文件的活跃锚点已豁免（保留用于 AUTO-MUT）；否则该清单对该文件产生阻断。
- 阻断（未豁免且清单未在 Scope）：按目标文件路径 UTF-16 码元升序聚合，每个目标文件一条，逐字为：
  - `` `[2] ${file} 命中活跃变异清单 ${specPaths.join("、")}（共 ${activeAnchorCount} 条活跃锚点），但对应 ts/mutations/<spec>.ts.json 不在 allowed_modified_files（可填 PRESERVE_MUTATION_SPEC_ANCHORS 豁免）` ``
  - `specPaths` 为未豁免清单的 `ts/mutations/<name>` 路径升序；`activeAnchorCount` 为这些清单在该文件上的活跃锚点数之和。
- `AUTO-MUT-*` 自动导航：仅对「有已豁免活跃锚点且该文件无未豁免清单」的目标文件生成，按目标文件路径 UTF-16 码元升序编号 `AUTO-MUT-1`、`AUTO-MUT-2`…；每个条目是恰含且按此顺序含 7 键的 `PyDict`：
  - `nav_id`: `"AUTO-MUT-<N>"`
  - `kind`: `"PITFALL_OR_INVARIANT"`
  - `file`: 目标文件仓库相对 POSIX 路径
  - `start_line`: `BigInt(minStart)`（该文件全部已豁免活跃锚点的最小 `startLine`）
  - `end_line`: `BigInt(maxEnd)`（最大 `endLine`）
  - `anchor_preview`: 该文件首个活跃锚点（已豁免清单按文件名字典序、清单内数组顺序）的 `old` 规范化 LF 文本的首个非空行去首尾空白后的前 80 个 Unicode 码点（`[...line].slice(0, 80).join("")`，不可用 UTF-16 `slice` 截断代理对）；必须是非空字符串，不得为 `undefined`。
  - `note`: 按模板 `` `禁扰内核自测变异锚点（来自 ${specs}）：保持 L${minStart}-L${maxEnd} 等锚点原文出现次数不变，否则 mutation-specs.test.ts 必红` ``，`specs` 为该文件已豁免清单的 `ts/mutations/<name>` 以 `、` 连接；总长超过 240 个 Unicode 码点时按码点截断到 240（保留前缀）；最终长度必须是 4..240 个 Unicode 码点。
- 容量：`keptPlanCount` = `ts.verified_plan_nav`（数组）中 Map 条目数减去其 `nav_id` 出现在 `output.omit_plan_nav_ids`（且该值是字符串数组；非数组或含非字符串时忽略全部 omit）中的条目数；`validatedExtraCount` = `output.extra_navigation`（数组）中与 `navigation.ts` 的 `validateNavItem`/`verifyNavAgainstBase` 同规则校验通过的条目数：字段恰为 `nav_id`/`kind`/`file`/`verbatim_anchor`/`note`、`nav_id` 匹配 `^(?:NAV|EX)-[1-9][0-9]*$`、`kind` 属四枚举、`file` 1..240 码点、`verbatim_anchor` 10..800 码点、`note` 4..240 码点且无代码泄漏（`assertNoCodeLeak`）、基线文件存在且 `locateUniqueNormalizedSpan` 唯一命中。容量 `cap = Math.max(0, 30 - keptPlanCount - validatedExtraCount)`；自动条目只取排序后的前 `cap` 条，其余静默丢弃（不阻断）。容量计算绝不因腾位置而丢弃或改写任何 `extra_navigation` 条目：非法 extra 仍由 `resolveContractRepoNavigation` 按原规则拒收。

### B5 `fanout_waivers` 的 Hub 侧再次校验（Fail-Closed）
- 从 `output`（仅当 `output instanceof Map`）读取 `fanout_waivers`：
  - 键不存在或值为 `undefined` → 无豁免（不产生问题）。
  - 存在但值不是数组 → 加入阻断 `fanout_waivers 必须是数组`（不应用任何豁免）。
  - 数组逐项校验：必须是 Map，且恰含 `rule_id`、`target_path`、`reason` 三个键（缺键或多余键均不合法）；`rule_id` 必须是 `INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT`、`PRESERVE_MUTATION_SPEC_ANCHORS`、`SCHEMA_META_ONLY_NO_CONSUMER_CHANGE` 之一；`target_path` 是非空字符串且 Unicode 码点数 1..260；`reason` 是字符串且 Unicode 码点数 8..240（`[...value].length`）。不合法条目加入阻断 `` `fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）` `` 且不生效；其余合法条目照常生效。
- `target_path` 匹配一律逐字相等（不去空白、不做 glob）：1b 用 `allowed_new_files` 条目字符串或对应 `ts/packages/<pkg>/package.json`；2 用被改源文件仓库相对路径或对应 `ts/mutations/<name>`；3 用被改的 `scripts/hub/schemas/<role>.json`。
- 阻断问题顺序固定为：豁免条目校验问题 → 规则 1a（按 `surface.items` 顺序）→ 规则 1b（按 `allowed_new_files` 顺序）→ 规则 2（按目标文件路径升序）→ 规则 3（按 Schema 路径升序）→ 规则 4 删除（按目标文件路径升序）。

### B6 规则 3（角色 Schema 与 Broker/Hub 消费端联动）
- 列出被 `allowed_modified_files` 覆盖的角色 Schema：`baseDir !== null` 时枚举基线 `scripts/hub/schemas/*.json` 文件并取路径被任一 `allowed_modified_files` 模式覆盖者；`baseDir === null` 时取 `allowed_modified_files` 中逐字匹配 `^scripts/hub/schemas/[^/]+\.json$` 的字面条目。按路径升序处理。
- 对每个此类 `schemaPath`：若 `ts/packages/broker/src/adjudicator.ts` 与 `ts/packages/hub/src/turn.ts` 都不被 `allowed_modified_files` 覆盖（两者均不在才阻断；任一在 Scope 即通过），且不存在合法豁免（B5）`SCHEMA_META_ONLY_NO_CONSUMER_CHANGE` 且 `target_path === schemaPath`，加入 `blockingProblems`，逐字为：
  - `` `[3] 修改 ${schemaPath} 但 ts/packages/broker/src/adjudicator.ts 与 ts/packages/hub/src/turn.ts 均不在 allowed_modified_files（可填 SCHEMA_META_ONLY_NO_CONSUMER_CHANGE 豁免）` ``

### B7 规则 4（静态反向 import 扫描与一审预警）
- 目标集合：仅当 `baseDir !== null` 时执行。枚举基线 `ts/packages/*/src/**/*.ts`（递归，排除文件名以 `.test.ts` / `.spec.ts` 结尾者）：`modTargets` = 被 `allowed_modified_files` 覆盖的基线文件；`delTargets` = 被 `allowed_deleted_files` 覆盖的基线文件；同一路径同时命中时按删除处理（不列入 `modTargets`）。两者皆空时规则 4 完全短路（不读源文件、无告警、无阻断）。
- 扫描调用方：遍历同一枚举集合（`ts/packages/*/src/**/*.ts`，排除 `*.test.ts`/`*.spec.ts`；`test/` 目录不在扫描范围），读文本并做注释剥离（`//` 行注释与 `/* */` 块注释替换为空格、保留换行；字符串与模板字面量内容不剥离），在剥离后的文本上识别以下静态语句并记录其 `import`/`export` 关键字在 LF 规范化文本中的 1-based 行号：
  - `import ... from "<spec>"` / `export ... from "<spec>"`（支持 `type` 修饰、默认/命名/命名空间混合、多行）；符号列表：默认导入 → `default`；`{ a, b as c }` → 取被导出名 `a`、`b`（去 `as 别名`）；`* as ns` → `*`；`export { x } from` → `x`；同一语句内按书写顺序去重后以 `, ` 连接。
  - 副作用 `import "<spec>"` → 符号写作 `<spec>` 字面量（不含引号）。
  - 忽略 `import(...)` 动态导入、`require(...)`、注释与普通字符串中的伪语句、`node:*` 与第三方裸包（不解析也不报错）。
  - 行号按 LF 规范化文本中 `import`/`export` 关键字前的 `"\n"` 个数加 1 计算；非 BMP 字符不得使行号偏移。
- 解析 `spec` 为仓库相对 POSIX 路径：
  - 以 `./` 或 `../` 开头：相对调用方目录解析并规范化 `.`/`..`；结果以 `.ts`/`.tsx` 结尾直接采用，否则追加 `.ts`；结果不在 `ts/packages/*/src/` 下则不当作匹配。
  - 以 `@themis/<pkg>/<subpath>` 开头：读基线 `ts/packages/<pkg>/package.json` 的 `exports`（缓存）——键 `./<subpath>` 的字符串值（或嵌套条件对象内的字符串值）去掉前导 `./` 后拼成 `ts/packages/<pkg>/<value>`；通配键（含 `*`）把 `*` 代入键与值后再匹配；无匹配则不解析。
  - 其它（`@themis/<pkg>`、外部包、`node:*`）不解析、不报错。
- 调用方为「外部」当且仅当其路径不被 `allowed_modified_files`、`allowed_deleted_files`、`allowed_new_files` 任一模式覆盖（整串 glob 匹配），且不等于目标文件自身。
- 删除阻断：对每个 `delTargets` 文件汇总其外部调用方条目（按调用方路径 UTF-16 码元升序、同路径按行号升序），每条形如 `` `${caller}:L${line} → ${symbols}` ``，最多列前 15 条；存在至少 1 条时每个目标文件一条阻断，逐字为：
  - `` `[4] 删除 ${target} 但范围外静态调用方仍导入它：${entries.join("、")}${more}` ``，其中 `more` 为 `（其余 N 处省略）` 或空串。
- 修改警告：对全部 `modTargets` 汇总外部调用方条目（同一排序与前 15 条上限，跨目标合计最多 15 条），至少 1 条时生成 Markdown 节，标题行逐字为 `## 一阶反向引用扇出核查清单（内核静态扫描，供一审复核兼容性）`，空一行后每条一行，格式逐字为 ``- `${caller}`:L${line} → ${symbols}``（调用方路径用反引号包裹，符号列表不用）；超过 15 条时追加一行 `- （其余 N 处省略）`；节内不用代码围栏。
- 变异清单修改提醒：规则 2 未被短路时，对退役过滤后存在活跃清单文件名 `ts/mutations/<name>` 被 `allowed_modified_files` 覆盖（含通配 Scope）的清单，按文件名升序生成 Markdown 节，标题行逐字为 `## 变异清单修改提醒（内核静态扫描，供一审复核）`，空一行后每份清单一行，格式逐字为 `- 修改了 ts/mutations/<name>：请一审重点核查候选没有借机删除、放宽或弱化变异断言与条目`；最多列前 15 份，多余追加 `- （其余 N 份活跃清单同样在 Scope 内）`；节内不用代码围栏。
- `auditPreWarningsMd` 组装：两节都存在时《一阶反向引用扇出核查清单》在前、《变异清单修改提醒》在后，以空行分隔拼接；末尾不带换行；都不存在时为 `""`。

### B8 `acceptContract`、`bumpContractVersion` 与 brief 注入接线
- `FanoutProbeResult` 返回对象：`blockingProblems: string[]`（顺序见 B5）、`autoNavItems: PyDict[]`（B4）、`auditPreWarningsMd: string`（B7）。
- `ts/packages/hub/src/accept.ts`：
  - 在 `validateContractPublicSurface` 成功之后、`const [navItems, navProblems] = resolveContractRepoNavigation(...)` 之前新增：`const fanout = runContractFanoutProbe(hub, ts, derived, surface, output);` 与 `if (fanout.blockingProblems.length > 0) return fanout.blockingProblems;`（零副作用，见红线 2）。
  - 将既有调用改为传入自动导航：`const [navItems, navProblems] = resolveContractRepoNavigation(hub, ts, baseMarkup, output, fanout.autoNavItems);`（既有 `navProblems` 返回不变）。
  - 构造 `contractEntry` 时：若 `fanout.auditPreWarningsMd` 非空，`contractEntry.set("fanout_audit_warnings", fanout.auditPreWarningsMd)`；为空不设该键（旧合同零变化）。
  - `bumpContractVersion`：读取旧 `ts.contract` 的 `fanout_audit_warnings`，为非空字符串时复制到 `bumpedContract`（与 `repo_navigation` 继承并列）。
- `ts/packages/hub/src/taskstate.ts`（`renderRoutineBrief`）：在 `return lines.join(LF) + LF;` 之前新增分支：当 `suffix === "4-audit-pre"`、非热修补（判定见下）、且 `ts.contract.fanout_audit_warnings` 为非空字符串时，将其按 LF 切分（去掉末尾空字符串）追加到 `lines`：`lines.push("", ...warningLines)`。不得改写既有 `hotfixDiff`/`hotfix`/`HOTFIX_REVIEW` 行与任何锚点行。
- `ts/packages/hub/src/engine.ts`（协调人路径）：在 `applyValidatedCoordinatorLetter` 的 `briefExtras` 声明之后、`writeBrief` 调用之前新增增量语句/辅助调用（不改写 `briefExtras` 对象字面量与既有调用行）：当 `stage === "4-audit-pre"`、非热修补、`ts.contract.fanout_audit_warnings` 为非空字符串、且 `brief` 为字符串时不含该警告正文的首行（`warningMd.split(LF)[0]`）时，把警告正文合入 `briefExtras.briefPrefix`：原 `briefPrefix` 为空（`null`/空串/未设）时取警告正文，否则为 `` `${warningMd}${LF}${LF}${existingPrefix}` ``；`brief` 不是字符串时同样注入。
- 热修补判定（两条路径统一）：`oracle.hotfix_diff` 为真值，或 `ts.hotfix` 是 Map 且其 `reason` 为真值，即视为热修补路径，不注入 `fanout_audit_warnings`；不要用 `hotfixReason(ts)` 代替该判定。
- 仅 `4-audit-pre` 注入：`7-audit-post`、`6-gate-post` 及其它阶段一律不注入。同一份 brief 中警告正文只出现一次（例行路径已注入时协调人路径按首行去重不重复追加）。

### B9 角色提示词（`scripts/hub/worker.md`）
- 只允许在两个角色块内追加新条目/段落，不改写、删除既有行与 T110/T111/T112 令牌：
  - `<!-- 角色:contract -->` 块追加一条，必须含令牌：`fanout_waivers`、`INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT`、`PRESERVE_MUTATION_SPEC_ANCHORS`、`SCHEMA_META_ONLY_NO_CONSUMER_CHANGE`、`target_path`、`reason`、`AUTO-MUT-`、`draft/contract-meta.json`；语义：合同交差时内核执行四类一阶扇出预检，1a 不可豁免，仅 1b/2/3 可在 `draft/contract-meta.json` 填 `fanout_waivers`（`rule_id`/`target_path`/`reason` 8..240 码点）；规则 2 豁免后内核自动生成 `AUTO-MUT-*` 导航，执行端严禁扰动这些活跃变异锚点。既有令牌（`## Repo navigation`、`omit_plan_nav_ids`、`extra_navigation`、`draft/contract-meta.json`、`1-plan`、`EX-1`、`surface_policy`、`public_surface`、`exact_signature` 等）逐字保留。
  - `<!-- 角色:audit -->` 块追加一条，必须含令牌：`fanout_audit_warnings`、`一阶反向引用扇出核查清单`、`变异清单修改提醒`、`4-audit-pre`；语义：一审读取 `4-audit-pre` brief 中的内核静态扫描警告，逐条核查范围外静态调用方的兼容性与变异清单修改是否弱化断言。既有令牌（`public_surface`、`bound_surface_ids`、`公开契约面`、`defect_rulings`、`candidate_defects` 等）逐字保留。
- 不得修改 `ts/packages/hub/src/constants.ts`（不在 Scope）。

### B10 测试要求（`ts/packages/hub/test/contract-fanout-probe.test.ts`）
新增测试必须使用真实实现与真实输入形状，至少覆盖：
- **Schema 与双端协议**：`schemaProblems(JSON.parse(readFileSync("scripts/hub/schemas/contract.json")))` 为 `[]`；合法 `fanout_waivers` 经 Broker 与 `readDraftDeliverable("contractor", ...)` 提取一致；非法 `rule_id`、`reason` 过短/过长、`target_path` 空/超长、缺字段/多余字段、`null`/非数组在 Broker 报错含 `draft/contract-meta.json`、在 Hub 对 `null`/非数组返回 `null`；`omit_plan_nav_ids`/`extra_navigation` 既有双路径零变化。
- **真实输入形状**：`surface` 用 `validateContractPublicSurface` 归一化后的 `{ policy, items: Map[] }`（至少一例由真实函数产出，不是手写数组）；`derived` 含 `scope` Map；`acceptContract` 真实写盘路径与 `Hub` 真实类；临时 git 仓（`git init` + commit）自带 `ts/packages/hub/package.json`、`ts/mutations/*.ts.json`、`ts/packages/contracts/test/mutation-specs.test.ts` 等夹具，不克隆整仓。
- **规则 1a/1b**：1a 声明 `EXPORT_SYMBOL`/`TYPE_SHAPE` 指向 `ts/packages/hub/src/newent.ts`（`allowed_new_files` 含之），基线 `package.json#exports` 无映射且未列 `package.json` → 阻断且含 `[1a]`、包路径；即使填 `fanout_waivers` 也不能放行；把 `ts/packages/hub/package.json` 列入 `allowed_modified_files` 或基线 exports 已映射（含对象值、通配 `./src/*.ts` 形态）→ 放行。1b：`allowed_new_files` 含 `ts/packages/hub/src/internalmod.ts` → 阻断 `[1b]`；豁免 `INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT`（`target_path` 分别为新文件与 `ts/packages/hub/package.json`、`reason` 恰 8 码点与 240 码点边界各一例）→ 放行；`reason` 7 码点或 241 码点、未知 `rule_id`、非数组/`null` `fanout_waivers` → 阻断（Hub 直调 `runContractFanoutProbe` 时）；`*.test.ts`/`*.spec.ts` 新文件不触发；对应 `package.json` 在 Scope 时放行。
- **规则 2**：夹具仓中 `ts/mutations/active.ts.json`（`old` 在基线源文件存在，含 CRLF 与 emoji 行）与 `ts/mutations/retired.ts.json`（列在 `mutation-specs.test.ts` 的 `RETIRED_PRE_CUTOVER_SPECS` 中）与不存在的 `old` 条目：改只被退役清单命中的文件 → 零误报放行；改被活跃清单命中的文件且未列 `.ts.json` → 阻断 `[2]` 含清单名与活跃锚点数；填 `PRESERVE_MUTATION_SPEC_ANCHORS`（`target_path` 分别用源文件与用 `.ts.json` 各一例）→ 放行，`autoNavItems` 恰一条、键顺序为 `nav_id`/`kind`/`file`/`start_line`/`end_line`/`anchor_preview`/`note`，`start_line`/`end_line` 为 `bigint` 且与含 CRLF/emoji 的基线文本精确匹配（非 BMP 字符不偏移），`anchor_preview` 为非空字符串且长度 ≤80 码点、无 `undefined`，`note` 4..240 码点；把 `ts/mutations/active.ts.json` 列入 `allowed_modified_files` → 无需豁免放行且 `auditPreWarningsMd` 含 `## 变异清单修改提醒（内核静态扫描，供一审复核）`。`old` 为空串或不存在的条目不计活跃锚点。
- **规则 3**：`allowed_modified_files` 含 `scripts/hub/schemas/audit.json` 且 `adjudicator.ts`/`turn.ts` 均不在 → 阻断 `[3]`；把任一消费端加入 Scope → 放行；填 `SCHEMA_META_ONLY_NO_CONSUMER_CHANGE`（`target_path` 为该 Schema）→ 放行。
- **规则 4**：夹具仓 `ts/packages/hub/src/a.ts` 被范围外 `ts/packages/hub/src/b.ts` 以静态 `import { thing } from "./a.ts"`、`export { other } from "./a.ts"` 与多行 import 导入，另有 `ts/packages/other/src/c.ts` 经 `@themis/hub/a` 导入（`other/package.json#exports` 映射 `./a` → `./src/a.ts`）：删除 `a.ts` → 阻断 `[4]` 含 `b.ts:L<line>` 与 `c.ts` 调用方；仅修改 `a.ts` → 无阻断，`auditPreWarningsMd` 含 `## 一阶反向引用扇出核查清单（内核静态扫描，供一审复核兼容性）` 与 `` `ts/packages/hub/src/b.ts`:L<line> → thing `` 形式条目；把 `b.ts`/`c.ts` 列入 Scope 时不出现对应调用方；注释、普通字符串中的伪 import、`import("./a.ts")` 动态导入与 `*.test.ts` 里的 import 不计入；超过 15 条时截断并含 `（其余 N 处省略）`。
- **接入、零副作用、继承与 brief 注入**：
  - 阻断时经真实 `acceptContract` 返回非空问题数组，且不创建 `.agent/plans` 目录、不写合同文件、不追加事件、不设置 `ts.contract`；通过时 `.agent/plans/<key>.v1.md` 的 `## Repo navigation` 含 `AUTO-MUT-*` 精确 `:L<a>-L<b>`，`ts.contract.fanout_audit_warnings` 与 probe 返回逐字相等；`bumpContractVersion` 后仍继承该字符串。
  - 例行路径：`renderRoutineBrief(repo, ts, move)`（`suffix: "4-audit-pre"`、`type: "开工"`、无 `oracle.hotfix_diff`、`ts.hotfix` 不存在、`ts.contract.fanout_audit_warnings` 非空）产出 brief 含警告正文且首行标题只出现一次；设置 `oracle.hotfix_diff` 为真值或 `ts.hotfix.reason` 时不含警告；`7-audit-post` 不含警告。
  - 协调人路径：真实 `Engine` 的 `validateCoordinatorLetter` + `applyValidatedCoordinatorLetter`（或 `deliverCoordinatorLetter`）投递 `4-audit-pre` 开工信（`brief` 正文不含警告）→ 写入的 `brief.md` 含警告正文且首行标题只出现一次；`brief` 已含警告首行时不重复；热修补与 `7-audit-post` 不注入。
  - 容量：`ts.verified_plan_nav` 29 条保留 + 1 个已豁免 AUTO-MUT 目标 → 自动条目 1 条且 `resolveContractRepoNavigation` 合并后 30 条通过；30 条保留 → 自动条目 0 条且合并 30 条通过；多个已豁免目标使候选超过容量时按排序只取前 `cap` 条；`extra_navigation` 含 1 条非法项时不因腾容量被丢弃（`acceptContract`/`resolveContractRepoNavigation` 仍返回该 extra 的问题）。
  - 无 Scope 与回归：`derived = new Map()` 时 probe 立即返回空结果（`ts` 无 `workspaces`、`hub.repo` 不存在也不报错）；无 Scope 极简合同经 `acceptContract` 零改动通过（V05 的 t112 基准也覆盖）。
- **性能**：在真实仓库基线（`REPO_ROOT`，`base = git rev-parse HEAD`，`ts.workspaces.base = { path: REPO_ROOT, commit: base }`、`ts.base_head = base`）上构造含 `allowed_modified_files: ["ts/packages/hub/src/accept.ts", "ts/packages/hub/src/taskstate.ts", "ts/packages/hub/src/engine.ts"]` 与这三份源文件对应的 `PRESERVE_MUTATION_SPEC_ANCHORS` 豁免的输入：先预热调用一次，再测量单次 `runContractFanoutProbe` 耗时并断言 `< 150` ms；同时断言本次结果确实非空命中（`autoNavItems.length > 0 || auditPreWarningsMd.length > 0`）且 `blockingProblems` 为空，证明不是短路空转。禁用逐文件 `git show` 风暴（测试通过在真实仓上的耗时与命中结果间接验证）。
- 不修改、不绕过任何既有测试断言；新测试不得只断言源码字符串而绕过真实调用。

## Steps
1. 只读预检：逐项核对 Repository facts 中的文件、符号、文案与行为（`accept.ts`、`navigation.ts`、`surface.ts`、`normative.ts`、`patterns.ts`、`turn.ts`、`adjudicator.ts`、`taskstate.ts`、`engine.ts`、`contract.json`、`hub/package.json`、`worker.md`、`mutation-specs.test.ts`、`repo-navigation.test.ts`）；发现不符立即停止并在报告里写清文件与行号。
2. 按 B1 修改 `scripts/hub/schemas/contract.json`（只加可选 `fanout_waivers`）、`ts/packages/broker/src/adjudicator.ts`（白名单/复制/归因三处）与 `ts/packages/hub/src/turn.ts`（contractor 分支数组校验与 fail-closed）。
3. 新建 `ts/packages/hub/src/fanout.ts` 实现 PS-1/PS-2 与 B0–B7：Scope 解析、基线访问（磁盘优先+缓存）、四类规则、豁免校验、AUTO-MUT 生成与容量、audit 警告生成；在 `ts/packages/hub/package.json` 的 `exports` 追加 `"./fanout": "./src/fanout.ts"`；在 `ts` 下执行 `bun install --frozen-lockfile` 刷新安装戳并确认 `git status` 只有预期变化。
4. 按 B8 接线 `accept.ts`（探针调用/零副作用/传入 `autoNavItems`/`fanout_audit_warnings` 存储与 `bumpContractVersion` 继承）、`taskstate.ts` 与 `engine.ts`（例行与协调人路径注入一次、热修补排除、终审不误注）；只做最小增量插入，逐字保护三个文件的全部活跃变异锚点。
5. 按 B9 追加 `scripts/hub/worker.md` 的 contract/audit 两个角色块条目，保留 T110/T111/T112 全部令牌。
6. 按 B10 新增 `ts/packages/hub/test/contract-fanout-probe.test.ts`，覆盖 Schema/双端协议、四规则正反例与豁免、退役隔离、七键 AUTO-MUT 与行号/预览/容量边界、零副作用、升版继承、brief 双路径/热修补/终审、真实基线 <150 ms 性能。
7. 运行 Validation commands（G01、V01–V05），记录每条命令、退出码与输出摘要；核对 `git diff` 只在 Scope 内、无依赖/锁文件/自动生成文件/`dist/`/`ts/mutations/**`/旧门禁改动、无不可见字符与未跟踪临时文件，且 `accept.ts`/`taskstate.ts`/`engine.ts` 既有锚点未被扰动（V03 的 `mutation-specs.test.ts` 必须全绿）。
8. 写执行报告与 state：逐项说明 D01–D07 的证据；没有内容的字段写空数组或“无”；遇到合同未定义且必须由站主或协调人拍板的行为，停止并在报告与信件中写明。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s

## Validation commands

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t113_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V04（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V05（必要）：`python -m pytest tests/test_gate_t110_baseline.py tests/test_gate_t111_baseline.py tests/test_gate_t112_baseline.py -q` · cwd：仓库根 · 超时：900s · 期望退出码：0 · 输出须匹配：`\d+ passed`

## Definition of done
- D01：`contract.json` 只新增可选 `fanout_waivers`（顶层 `required` 仍为 `["letter","report","state"]`、11 关键字、ASCII `pattern`、无 `oneOf`/`anyOf`/`minItems`/`maxItems`/`minimum`/`maximum`/`uniqueItems`）；Broker `adjudicator.ts` 三处同步（白名单九键、复制入 `extra`、`/fanout_waivers` 错误归因 `draft/contract-meta.json`）；Hub `turn.ts` 对 `null`/非数组 `fanout_waivers` 返回 `null`、合法数组原样传出；两路径语义一致；证据：G01、V03、V04；目的：新豁免协议在交差瞬间双端一致拒收非法形状，旧八键与旧行为零漂移。
- D02：`runContractFanoutProbe` 按 B2–B7 实现四类规则与豁免：无 Scope/空 Scope 不读盘短路；1a 不可豁免、1b/2/3 仅按规则编号与 `target_path` 逐字匹配生效且 Hub 侧再次校验 `reason` 8..240 码点与条目形状（非法条目阻断）；规则 2 跳过 `RETIRED_PRE_CUTOVER_SPECS` 且只把基线目标文本真实存在的 `old` 当活跃锚点；规则 4 只在 `baseDir` 可用时扫描、识别注释外静态 import/export-from、忽略动态导入/注释/字符串/测试文件，删除阻断、修改告警；基线读取磁盘优先并缓存、至多一次 `git rev-parse HEAD`、无逐文件 `git show`；证据：G01、V02；目的：5-exec 开工即暴露一阶扇出漏算，失败零副作用且不误伤退役清单与伪 import。
- D03：规则 2 豁免后按 B4 生成 `AUTO-MUT-*` 自动导航：恰七键且顺序固定、`start_line`/`end_line` 为 `BigInt` 且按 LF 规范化的 1-based 行区间精确（含 CRLF 与非 BMP 行不偏移）、`anchor_preview` 非空且 ≤80 码点、`note` 4..240 码点且含指定模板关键句；容量按「最终保留的 plan + 最终验证通过的 extra」计算（`Math.max(0, 30 - kept - validatedExtra)`），超容按排序裁前 `cap` 条且不阻断、不静默丢弃非法 extra；`.v1.md` 的 `## Repo navigation` 渲染出正确 `:L<a>-L<b>`；证据：G01、V02；目的：执行端直接得到不可扰动的锚点行地图且不挤爆 30 条导航上限。
- D04：`accept.ts` 在写盘前调用探针、阻断时零目录/文件/事件/状态副作用、通过时传 `autoNavItems` 并保存 `fanout_audit_warnings`、`bumpContractVersion` 继承该字段；`taskstate.ts` 与 `engine.ts` 只对非热修补的 `4-audit-pre` 各注入一次警告（`oracle.hotfix_diff` 或 `ts.hotfix.reason` 时不注入、`7-audit-post` 不注入、两路径不重复注入）；证据：G01、V02；目的：一审拿到静态扫描结果而热修补与终审不受干扰。
- D05：`ts/packages/hub/src/fanout.ts` 只导出冻结的 `FanoutProbeResult` 与 `runContractFanoutProbe`；`ts/packages/hub/package.json` 只追加 `./fanout`；`scripts/hub/worker.md` 只追加且含 B9 令牌且保留 T110/T111/T112 全部既有令牌；`scripts/hub/schemas/contract.json` 11 关键字子集不变；`accept.ts`/`taskstate.ts`/`engine.ts` 既有活跃变异锚点原文与次数零扰动；`source-hygiene.test.ts` 与 `mutation-specs.test.ts` 全绿；证据：G01、V01、V03、V05；目的：公开面冻结、锚点不变、旧门禁与旧提示词协议零回归。
- D06：新增 `ts/packages/hub/test/contract-fanout-probe.test.ts` 覆盖 B10 全部面（Schema/双端协议、四规则正反例与豁免、退役隔离、七键 AUTO-MUT 与容量边界、零副作用、升版继承、例行/协调人双路径与热修补/终审、无 Scope 短路、真实基线性能），且真实基线预热后单次扫描 `< 150` ms 并命中非空；证据：G01、V02；目的：新能力由真实调用与自然后果锁住，性能指标有真实测量而非宣称。
- D07：范围与回归：全部改动落在 Scope 允许集合内，无依赖/锁文件/`ts/mutations/**`/旧门禁/既有测试/`desktop/**`/`dist/**`/自动生成文件改动；无删除、跳过、放宽或弱化既有测试；G01 与 V01–V05 退出码全部为 0；证据：V01、V02、V03、V04、V05、scope、review；目的：扩展类任务零越界、零回归。

## Stop conditions
- 基线、接口、符号或行为与 Repository facts 不符（含 `accept.ts`/`navigation.ts`/`surface.ts`/`normative.ts`/`patterns.ts`/`turn.ts`/`adjudicator.ts`/`taskstate.ts`/`engine.ts`/两份 Schema/`worker.md`/`package.json`/`mutation-specs.test.ts` 现状）。
- 必须修改允许范围之外的文件（如 `ts/packages/hub/src/navigation.ts`、`constants.ts`、`ts/packages/dispatcher/src/patterns.ts`、`ts/mutations/*.ts.json`、`tests/**`、锁文件）才能继续。
- 真实 `derive-json` 或 `validate` 拒绝注入 `## Repo navigation` 后的合同，而修复只能落在禁止修改的文件内。
- 必须新增或升级依赖、访问凭据、远程写入或提升权限。
- 验收要求互相冲突，或出现合同没有定义的业务行为；达到单轮时限。

## Budget
- max_attempts_total: 10（按 task-id 汇总，包括返工版本；调度器跨版本累计，已用掉 0 次、0 秒）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：只读预检 5 分钟、`fanout.ts` 与 Schema/双端协议实现 16 分钟、三文件接线与提示词 6 分钟、测试 9 分钟、必要检查与最终报告 4 分钟；总计不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D07，列出自检命令（G01、V01–V05）与真实退出码/输出摘要、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；没有内容的字段写空数组或“无”。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有 `test_*.py`、`tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 既有用例断言或 `ts/tests/broker` 既有用例断言；不修改 `ts/mutations/*.ts.json`。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [TYPE_SHAPE] `ts/packages/hub/src/fanout.ts`：`export interface FanoutProbeResult { readonly blockingProblems: string[], readonly autoNavItems: PyDict[], readonly auditPreWarningsMd: string }`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/fanout.ts`：`export function runContractFanoutProbe(hub: Hub, ts: PyDict, derived: PyDict, surface: PyDict | null, output: PyValue): FanoutProbeResult`

## Repo navigation

> 以下代码定位由内核在基线 `894757e30e63` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。

- NAV-1 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/accept.ts`:L203-L208 — 合同接收的零副作用边界：扇出探针应置于公开面校验之后、首次目录创建之前，并把自动导航传入现有解析函数。（锚点：`const [surface, surfaceProblems] = validateContractPublicSurface(hub, ts, baseMa`）
- NAV-2 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/accept.ts`:L239-L242 — 合同状态 Map 在替换进 ts 之前的最后写入点；扇出警告须在此保存，重新核验才能读取。（锚点：`if (surface !== null) contractEntry.set("public_surface", surface);`）
- NAV-3 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/accept.ts`:L270-L274 — 升版函数逐字段复制合同元数据；新增扇出警告必须显式继承，不能依赖隐式展开。（锚点：`if (prevPublicSurface instanceof Map) bumpedContract.set("public_surface", prevP`）
- NAV-4 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/navigation.ts`:L260-L266 — T112 已预留的自动导航入口；本任务只消费该参数，不修改导航模块。（锚点：`export function resolveContractRepoNavigation(`）
- NAV-5 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/navigation.ts`:L331-L337 — 自动项与最终保留的规划项、已验证补充项合并；生成端须自行保证七键、编号唯一和总数十条上限。（锚点：`const allItems = [`）
- NAV-6 [REUSABLE_HELPER] `ts/packages/hub/src/navigation.ts`:L86-L92 — 可复用的基线文本读取快路径；测试夹具必须让基线工作树提交与 base_head 对齐，避免读到候选文本。（锚点：`// 快路径：workspaces.base 已就绪且 commit 与 base_head 一致时直接读本地文件`）
- NAV-7 [CALL_CHAIN_ENTRY] `ts/packages/hub/src/turn.ts`:L939-L941 — Hub 合同元数据提取 seam；豁免数组的 null 与非数组 fail-closed 检查应紧邻这些字段加入。（锚点：`// T112: 读取 omit_plan_nav_ids 和 extra_navigation`）
- NAV-8 [PITFALL_OR_INVARIANT] `ts/packages/broker/src/adjudicator.ts`:L4352-L4359 — Broker 元数据允许键拒绝面；新增豁免键必须同步加入集合，否则合法 meta 会被当未知属性拒收。（锚点：`'omit_plan_nav_ids',`）
- NAV-9 [PITFALL_OR_INVARIANT] `ts/packages/broker/src/adjudicator.ts`:L4495-L4499 — Schema 错误归因白名单；豁免字段错误必须映射到合同元数据文件，而不是笼统输出。（锚点：`|| err.includes('/omit_plan_nav_ids')`）
- NAV-10 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/taskstate.ts`:L613-L614 — 例行任务书生成的末尾且紧邻活跃变异锚点；非热修补一审警告只能在返回前增量追加，禁止改写现有语句。（锚点：`if (hotfix !== null) lines.push("", "## 这是门禁热修补之后的重做", "", ...HOTFIX_REVIEW);`）
- NAV-11 [PITFALL_OR_INVARIANT] `ts/packages/hub/src/engine.ts`:L761-L765 — 协调人派发写 brief 前的扩展点；条件前缀应在这里构造，保持既有 briefPrefix 组合行原文与出现次数。（锚点：`const brief = pyGet(item, "brief");`）
- NAV-12 [PITFALL_OR_INVARIANT] `ts/packages/contracts/test/mutation-specs.test.ts`:L15-L21 — 退役变异清单的权威集合入口；扇出扫描须解析完整集合，不能把退役文件当作活跃锚点来源。（锚点：`const RETIRED_PRE_CUTOVER_SPECS = new Set([`）
- NAV-13 [TYPE_OR_SCHEMA_DEF] `ts/packages/hub/src/surface.ts`:L538-L543 — 公开面校验的真实返回形状；fanout 接收的是含 policy 与 items 的 Map，不是原始 public_surface 数组。（锚点：`if (problems.length > 0) return [null, problems];`）
- NAV-14 [REUSABLE_HELPER] `ts/packages/hub/test/repo-navigation.test.ts`:L621-L624 — 真实 Broker attempt 测试入口模式；新增豁免双端闭环测试可复用相同设施，但不要修改该既有文件。（锚点：`async function callBrokerMailSend(ctx: ReturnType<typeof setupBrokerAttempt>) {`）

## Tombstone（负空间墓志铭，内核校验注入）

- 已切回干净基线：`3917f832dc83c0797e6648d9fe42d77945ba7735`（旧 `## Rework`/`## Retry`/旧 `## Tombstone` 已剥离，工作区从干净基线重新开始）
- 旧 `rework_chain` 已迁入 `rework_chain_superseded`；取证引用：`refs/themis/abandoned/t113-contract-fanout-probe-c2/attempt-002`
- 墓志铭取证路径：`.agent/mailbox/tasks/T113/evidence/tombstone-20261225T085428761321Z.json`

### 已证伪路径（禁止重走）

- attempt-001（V01）：初版扇出实现留下未定义 orDict 与多处可空值未收窄，类型检查失败。；证据原文：「packages/hub/src/engine.ts(768,27): error TS2552: Cannot find name 'orDict'. Did you mean 'dict'?」
- attempt-002（G01）：续修用非空断言和空串兜底压类型错误，但豁免判定与活跃锚点导航仍未通过。；证据原文：「E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n0 !== 1\n"}」

### 落笔前必读基线代码锚点

（无）

## Rework（返工第 1 轮，内核追加）

- 基线 `74de5ff8d76e98ac4365dcd0152c6bcdc3efdccb` 是 attempt-003 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

        
            entered = bool(envelope.get("entered", False))
            kind = str(envelope.get("kind", ""))
            err_name = str(envelope.get("errName", ""))
            err_code = str(envelope.get("errCode", ""))
        
            if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
                return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"
        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
    >           raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
    E           AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    E           
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   'fanout_waivers[0] 不合法（rule_id/target_path/reason 不符合豁免协议）',\n+   '[2] ts/packages/hub/src/a.ts 命中活跃变异清单 ts/mutations/active.ts.json（共 1 条活跃锚点），但对应 ts/mutations/<spec>.ts.json 不在 allowed_modified_files（可填 PRESERVE_MUTATION_SPEC_ANCHORS 豁免）'\n+ ]\n- []\n"}
    
    scripts\hub\gate_probe.py:630: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t113_baseline.py::test_static_waiver_schema_and_dual_endpoint_tokens - assert None
     +  where None = <function search at 0x000000000136FBA0>('Array\\.isArray\\([^\\n]*fanout_waivers', 'import { createHash, randomBytes, randomUUID } from "node:crypto";\nimport { chmodSync, closeSync, copyFileSync, exis...g): ReturnType<typeof statSync> | null {\n  try {\n    return statSync(path);\n  } catch {\n    return null;\n  }\n}\n')
     +    where <function search at 0x000000000136FBA0> = <module 're' from 'C:\\Users\\MrQzs\\miniconda3\\Lib\\re\\__init__.py'>.search
    FAILED tests/test_gate_t113_baseline.py::test_static_probe_wiring_and_role_audit_tokens - assert ('hotfix_diff' in '// 主任务状态与内核校验（迁移第 ⑤a 片，kit_hub.py 923–1306 行，加 stage_status_table 与 upstream_notes）：守卫、\n// “内核此刻允许的下一步”、例行流转的推导与任务书。...text !== "无。") {\n      notes.push(`- 出自 ${stage}（${STAGE_WORKER[stage]}）：${text}`);\n    }\n  }\n  return notes;\n}\n' and 'hotfix' in '// 主任务状态与内核校验（迁移第 ⑤a 片，kit_hub.py 923–1306 行，加 stage_status_table 与 upstream_notes）：守卫、\n// “内核此刻允许的下一步”、例行流转的推导与任务书。...text !== "无。") {\n      notes.push(`- 出自 ${stage}（${STAGE_WORKER[stage]}）：${text}`);\n    }\n  }\n  return notes;\n}\n' and 'reason' in '// 主任务状态与内核校验（迁移第 ⑤a 片，kit_hub.py 923–1306 行，加 stage_status_table 与 upstream_notes）：守卫、\n// “内核此刻允许的下一步”、例行流转的推导与任务书。...text !== "无。") {\n      notes.push(`- 出自 ${stage}（${STAGE_WORKER[stage]}）：${text}`);\n    }\n  }\n  return notes;\n}\n')
    FAILED tests/test_gate_t113_baseline.py::test_dynamic_empty_scope_short_circuit_and_waiver_validation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n    'fanout_waivers[0] 不合法（rule_id/target_path/reason 不符合豁免协议）',\n    'fanout_waivers[1] 不合法（rule_id/target_path/reason 不符合豁免协议）',\n    'fanout_waivers[2] 不合法（rule_id/target_path/reason 不符合豁免协议）',\n+   '[2] ts/packages/hub/src/a.ts 命中活跃变异清单 ts/mutations/active.ts.json（共 1 条活跃锚点），但对应 ts/mutations/<spec>.ts.json 不在 allowed_modified_files（可填 PRESERVE_MUTATION_SPEC_ANCHORS 豁免）'\n  ]\n"}
    FAILED tests/test_gate_t113_baseline.py::test_dynamic_package_export_and_internal_module_rules - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n+ actual - expected\n\n+ 'fanout_waivers[0] 不合法（rule_id/target_path/reason 不符合豁免协议）'\n- '[1a] public_surface PS-X 的入口 ts/packages/hub/src/newent.ts 未映射到 ts/packages/hub/package.json#exports，且 ts/packages/hub/package.json 不在 allowed_modified_files（规则 1a 不可豁免）'\n"}
    FAILED tests/test_gate_t113_baseline.py::test_dynamic_active_anchors_retirement_and_auto_navigation - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   'fanout_waivers[0] 不合法（rule_id/target_path/reason 不符合豁免协议）',\n+   '[2] ts/packages/hub/src/a.ts 命中活跃变异清单 ts/mutations/active.ts.json（共 1 条活跃锚点），但对应 ts/mutations/<spec>.ts.json 不在 allowed_modified_files（可填 PRESERVE_MUTATION_SPEC_ANCHORS 豁免）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t113_baseline.py::test_dynamic_schema_consumer_and_reverse_import_rules - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   'fanout_waivers[0] 不合法（rule_id/target_path/reason 不符合豁免协议）',\n+   '[3] 修改 scripts/hub/schemas/audit.json 但 ts/packages/broker/src/adjudicator.ts 与 ts/packages/hub/src/turn.ts 均不在 allowed_modified_files（可填 SCHEMA_META_ONLY_NO_CONSUMER_CHANGE 豁免）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t113_baseline.py::test_dynamic_routine_brief_hotfix_and_final_stage - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"false == true"}
    FAILED tests/test_gate_t113_baseline.py::test_dynamic_accept_zero_side_effects_and_warning_inheritance - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   'fanout_waivers[0] 不合法（rule_id/target_path/reason 不符合豁免协议）',\n+   '[2] ts/packages/hub/src/a.ts 命中活跃变异清单 ts/mutations/active.ts.json（共 1 条活跃锚点），但对应 ts/mutations/<spec>.ts.json 不在 allowed_modified_files（可填 PRESERVE_MUTATION_SPEC_ANCHORS 豁免）'\n+ ]\n- []\n"}
    8 failed, 1 passed in 4.13s
