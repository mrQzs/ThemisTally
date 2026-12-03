# 复审记录：t096-desktop-decisions-card attempt-001（七端信箱 hub）

- 合同：t096-desktop-decisions-card.v3（base 694575ab476183527ddcb83dfcf2c72fb4308c52）
- 内核 check --fresh：退出码 None；范围违规 0
- 门禁热修补之后的复检：在新的基准测试 7f134176abbd 上，合同的 required 检查（V01、V02、V03、V04、V05、V06、G01、R01）全部通过；全文在 .agent/mailbox/tasks/T096-5-exec/evidence/recheck-attempt-001-20261203T105703193743Z.log
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 no_opinion；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261203T143512606566Z-9fb6），终审报告如下

## 终审报告

# T096-7-audit-post 终审报告（决策端（JEV）配置卡，只读）

审核端 audit-sonnet｜2026-12-03 UTC｜本回合只读：没有改任何文件，没有跑任何命令（审核端本回合只有只读工具），全部结论来自源码与记录核对。

## 0. 结论

- **通过**。候选补丁忠实于合同 v3 的 Behavior contract；改动范围正好是合同允许的 4 改 5 增，没有越界、没有弱化测试、没有为过测试写的特判。
- 战后门禁标为「这条命令预期抓不住」的 31 条变异，我逐条对着白盒的 7 条静态断言复核过，**声明全部成立**（没有把能抓住的谎报成抓不住，也没有把能抓住的漏标成抓不住）。
- JEV 的两条 flag（「自述完成而无证据」p=0.78、「误导程度」2.53/3）经逐条对账**不成立**，理由见第 3 节。
- 阻塞项：无。不退回任何端。

## 1. 本回合读了什么

| 材料 | 路径 | 关键读数 |
|---|---|---|
| 合同 | .agent/plans/t096-desktop-decisions-card.v3.md | plan_version 3；正文与 v2 逐字相同（只改版本号） |
| 候选补丁 | .agent/runs/.../attempt-001/candidate.patch | 815 行、9 个文件、+695/-3 |
| 改动清单 | candidate.stat.txt / changes.json | 4 个 M + 5 个 A，与合同 Scope 逐项吻合 |
| 执行报告 | executor-report.md | executor_status=partial；D01–D07 done、D08 blocked |
| 执行说明 | instruction.md | 第 7 条：R01 只跑相关部分，验收端跑全量 |
| 战后门禁报告 | .agent/mailbox/tasks/T096-6-gate-post/report.md | 白盒 10 条、变异 61 条；W1 抓 30/漏 31、W2 抓 61/漏 0 |
| 白盒文件 | .../evidence/whitebox-20261203T120445916376Z.py | W01–W07 静态断言 + 两份 Vitest 探针 |
| 变异清单 | .../mutation-spec-20261203T120449664111Z.json | 61 条，含 31 条 expect_missed:[W1] |
| 变异记录 | .../mutations.json | counts 与逐条 status；unexpected_missed 为空 |
| JEV | .agent/mailbox/tasks/T096-6j-jev/report.md | 两条需关注 flag |
| 一审 | .agent/mailbox/tasks/T096-4-audit-pre/report.md | 门禁热修补已通过 |

## 2. 候选补丁逐文件核对（对合同 v3 的 Behavior contract）

### 2.1 ts/packages/ui/src/redaction.ts

- `configDecisionsData(parsed)`：parsed 不是 Map、缺 decisions 键、decisions 不是 Map → 原样返回（不猜、不补 null）；否则 `projectKeys` 只保留 11 个键（mode/configured_mode/reason/marker_present/model/base_url/points/env_var_name/battery_lock/secret/error，缺键不补 null）；secret 是 Map 时再投影成 4 个键（name/source/store_mode/system_backend，**file_dir 不出现**），secret 不是 Map 时原样保留；顶层用 `new Map(parsed)` 新建、secret 也是新 Map，**不就地删键**；其它顶层键（keys/version/other）原样带着。逐条符合 D01。
- `CONFIG_ALLOW`：既有八条逐字在前未动，末尾追加九条，次序与路径与合同完全一致（mode、configured_mode、reason、marker_present、model、base_url、points\*、battery_lock、error），校验器分别是 allowEnum×4、allowDecisionModel、allowDecisionBaseUrl、allowEnum、allowEnum、allowPreviewText。逐条符合 D02。
- `allowDecisionModel`：字符串 + 内核正则 `/^[A-Za-z0-9][A-Za-z0-9._:/~-]{0,99}$/u` + `!tokenShaped(value)`，逐字符合合同。
- `allowDecisionBaseUrl`：字符串、`new URL` 能解析、协议 http/https、http 只允许回环、username/password/search/hash 空、pathname 空或 `/`、端口非 0、查 tokenShaped。**一处实现细节**：回环表写成 `["127.0.0.1", "::1", "[::1]", "localhost"]`——WHATWG URL 的 IPv6 hostname 带方括号，多出的 `[::1]` 是同一个回环地址的另一种写法，执行端已在 interpretations 里写明，合同的语义（只允许回环）没被放宽。
- 没有就地改既有八条、没有重复 t031/t072 那两条变异锚点、没有加依赖。

### 2.2 ts/packages/ui/src/readroutes.ts

- 只改了 `api.config.get` 的 handler：路由名、方法、`exact("/api/v1/config")`、时限（`at("api.config.get", DEFAULT_TIMEOUT)`）、argv（`["config","show","--json"]`）、`READ_ROUTE_SPECS` 一字未改，路由条数仍是 28。
- handler 逻辑与合同逐条对上：跑 argv → `parseJsonData` → **解析不出且退出码是 0 → `errorResponse(500, "内核输出不是合法的 JSON")`** → 其余走 `completedResponse({ json: false, synthetic: parsed === undefined ? null : configDecisionsData(parsed), allow: CONFIG_ALLOW })`。
- 与旧 `jsonRoute`（json:true）的差别只在「退出码非 0 且 stdout 不是合法 JSON」这一种合同没定义的组合：旧路径回 500，新路径回 200 + ok 假 + data null。合同原文写的是「其余情形走 completedResponse」，**实现是按合同做的**，不是执行端自己改语义。

### 2.3 desktop/web/src/api.ts 与 src/mock/config.ts

- api.ts 只增不改：新增 `ConfigDecisions`（十一个可选可空字段，points 是 string[]，**没有 secret**）、`ConfigKeyRow`、`ConfigData`（带 `[key: string]: unknown`）与 `getConfig()`；既有导出与既有函数一字未改（补丁里 api.ts 是 37 行纯新增、0 删除）。
- `getConfig()`：真实分支 `client.get<ConfigData>('/api/v1/config', undefined, 30)`（30 秒，失败不回落桩）；夹具分支 `read(['config','show','--json'], …)`，`?mock=empty` 给 `{ decisions: null, keys: [] }`，否则 `clone(CONFIG_MOCK)`（每次读是新副本）。
- 夹具是 `.ts`（t038 的 14 份 JSON 没动）、只 `import type`、secret 四项且**没有 file_dir**、时限 4 秒 / 预算 20 秒 / mode shadow / points 三项，与合同夹具规格逐条一致。前端没有抄内核的 4 秒 / 20 秒常量（那两个数只出现在夹具数据里，不在逻辑代码里）。

### 2.4 roles-decisions-logic.ts（纯函数）

- 三种模式文案、七个 reason 文案、占位符 `—`、`缺省`、`无`、`已录入（`、`读取中/读不出/未录入`、失败句前缀全部**逐字**与合同一致（我逐字比过，没有多一个空格或少一个句号）。
- `decisionsEndpointText` 用 `new URL(value).origin`（不是 href）；`decisionsPointsText` 用 `、`；`decisionsSecondsText` 查 `Number.isFinite`；`decisionsCredentialText` 的来源标签取 `sourceTag(source).label`（sourceTag 从 ../readonly2/secrets-logic 引入，与 secrets-logic 里 env→环境变量 / credential_store→系统凭据库 / file→0600 文件的映射一致）。
- 文件里没有网络词、内联 style、role=status、matchMedia、硬编码颜色；没有碰 roles-logic.ts / roles-styles.css / secrets-logic.ts。

### 2.5 roles-DecisionsCard.tsx（卡片）

- 自己取数：两个 useEffect 并行调 `getConfig()` 与 `listSecrets()`，各自一份状态，依赖数组是 `[]`（引用稳定），卸载后 `alive` 标志拦住迟到回应。
- 标题逐字 `决策端（JEV）`；行标签与次序逐字：模式 / 配置的模式 / 未生效的原因（**只在 marker、plugin_disabled、permission_missing、plugin_missing 四个 reason 时出现**）/ 模型 / 端点 / 凭据变量 / 凭据状态 / 时限 / 预算 / 决策点。
- 凭据状态：先找 `used_by` 含 `{kind:'decisions'}` 的行，找不到再按 name 等于 env_var_name 找，都没有 → 未录入；找到且 source 不是 none → `已录入（<来源标签>）`，source 是 none → 未录入；读在飞 → 读取中；信封 ok 为假 → 读不出（**只影响这一行**，其余行照常）。
- 时限/预算从 `keys` 里 key=decisions 的那一行 value 取，value 不是对象或键不存在 → 缺省。
- 配置报错（error 是非空字符串）→ 只显示这一段原文，一个字不加；配置读不出 → 只显示一行 `没能读到决策端配置：命令 config show --json 返回退出码 <N>。` 加同一段里的 messages（用 `；` 连接、同一段 <p>、无 <pre>），exit_code 为 null 时照写 null。
- 没有 button / a / input / select / textarea / pre，没有写入口。

### 2.6 roles-RolesView.tsx

- 只多一条 `import { DecisionsCard } from './roles-DecisionsCard';` 与一行 `<DecisionsCard />`，位置在 `<HubPosts … />` 之后、`<ProfilesTable … />` 之前（满足 t038 S05 的次序）；从 `../../api` 仍然只有 `import type`（t045 S06 / t048 S02 / t051 S08 照旧成立）；RolesViewProps / RolesViewData / 既有 JSX 一字未改；RolesPage.tsx 根本没进补丁。

### 2.7 两份新测试

- `ts/packages/ui/test/config-decisions.test.ts`（144 行，10 条）：替身内核 → 真 GET /api/v1/config，逐条断言投影 11+4 键、其它顶层键不动、不就地删键、越界值遮成 `<redacted>`、file_dir 不出现、error 原文照旧、退出码非 0 且 stdout 合法 JSON 仍回 200、退出码 0 且 stdout 不合法回 500。断言的是真实实现（走 `startApp()` + 替身内核），不是把逻辑抄一遍。
- `desktop/web/tests/page-decisions.test.tsx`（223 行，9 条）：真实模式用 `setLiveClientForTests` 注入假客户端，断言请求路径与时限（/api/v1/config 30 秒、/api/v1/secrets 120 秒）、十行逐字的值、条件行出现与不出现、凭据五态、错误只显示原文、失败句与 messages、只读（无 button/a/input/select/textarea/pre）、卸载后不写状态、夹具模式不发请求且用 CONFIG_MOCK。
- 两份都是**新增**文件：补丁里没有任何既有测试文件被改，**没有删、跳、改期望值**。

### 2.8 范围（D06）

candidate.stat.txt 与 changes.json：4 个 M（api.ts、readroutes.ts、redaction.ts、roles-RolesView.tsx）+ 5 个 A（mock/config.ts、roles-DecisionsCard.tsx、roles-decisions-logic.ts、page-decisions.test.tsx、config-decisions.test.ts），**与合同 Scope 的允许集合逐项相同**；forbidden_paths（RolesPage.tsx、roles-logic.ts、roles-styles.css、secrets-logic.ts、secrets-SecretsView.tsx、scripts/**、ts/packages/config|base|contracts/**、desktop/shell/**、四个依赖与锁文件、门禁文件）一个都没碰；没有新增依赖、没有 JSON 夹具、没有新路由。

## 3. 检查与门禁记录核对

### 3.1 执行报告的 DoD 自述逐条对账（回应 JEV 的两条 flag）

| DoD | 自述 | 我的核对 | 判定 |
|---|---|---|---|
| D01 | done | 投影函数与接线在源码里逐条对上；证据 V01 通过 | 相符 |
| D02 | done | 八条在前 + 九条追加（路径/次序/校验器）逐字对上 | 相符 |
| D03 | done | 十行、条件行、错误/失败分支在卡片源码里对上；证据 V04/V05 | 相符 |
| D04 | done | 凭据四态 + origin + 缺省在逻辑与卡片里对上；证据 V04 | 相符 |
| D05 | done | 「RolesPage/roles-logic/roles-styles/既有测试/路由表/既有白名单均未改」由补丁清单直接证实；证据 V02/V03/V05/V06 + 19 份相关门禁 303 项 | 相符（见下） |
| D06 | done | 「git status 仅 4 改 5 增」与 candidate.stat.txt/changes.json 完全一致 | 相符 |
| D07 | done | 补丁里只有新增测试，没有改既有断言 | 相符 |
| D08 | **blocked** | 报告自己写明 G01 与 V02 未全绿 | 如实 |

- **JEV「自述完成而无证据」不成立**：D08 标的是 blocked 而不是 done；G01 的红与 V02 的两个 junction 失败都写在 self_checks 与 limitations 里；D01–D07 每条的自述我都能在候选源码或补丁清单里找到对应（不是「只有一句话没有证据」）。
- **JEV「误导」不成立**：唯一一处「done 但证据不全」是 D05 的 R01 只跑了 19/91 份。但执行说明第 7 条原话就是「R01（只跑相关部分）」并写明「验收端一定会在固定候选上跑全量」，报告的 limitations 也逐字写明「未跑全量 91 份回归文件」——是**按指示执行且已披露**，不是隐瞒。
- 「临时路径」「可疑命令」线索：attempt-001 全部记录（events.jsonl、instruction、报告）里搜 /tmp、tempfile、mktemp、C:\Users\、pip install、curl、git add/commit **零命中**；执行说明第 4/5 条（不提交、不写固定临时路径）没有被违反。自述与线索对得上。

### 3.2 战后门禁：31 条「W1 预期抓不住」逐条复核

W1 = `-k test_w`，只跑 7 条**纯文本静态断言**；W2 = 整份文件（静态 + 两份 Vitest 探针）。我把白盒的 W01–W07 断言与 61 条变异逐条对过：

| 组（条数） | W1 为什么真的测不到 | 结论 |
|---|---|---|
| redaction 7（M03 就地改、M04 secret 不投影、M07–M10 base_url 四项放宽、M11 回环表去 `[::1]`） | W01 只断言：两张键表的字面量、model 正则字面量、两个校验器体内有没有 `tokenShaped(`、CONFIG_ALLOW 末尾九条的（路径, 校验器）。它不执行投影函数、不执行 `allowDecisionBaseUrl` | 成立 |
| readroutes 2（M19 退出 0 不回 500、M22 解析不出合成空对象） | W02 只查 import、argv 字面量、`configDecisionsData(parsed)`、`allow:CONFIG_ALLOW`；不看退出码分支与 synthetic 的 null 分支 | 成立 |
| api 1（M24 empty 样例多一行） | W03 只查 getConfig 体内有 `client.get<ConfigData>('/api/v1/config',undefined,30)` 与 `clone(CONFIG_MOCK)` | 成立 |
| mock 1（M30 默认样例模式改成 on） | W04 查的是 squash 后的**子串** `mode:'shadow',`；改后文件里 `configured_mode:'shadow',` 仍含这段子串 → 静态查不到 | 成立（子串巧合，但确实测不到） |
| logic 13（M33–M37、M40–M47） | W05 只钉合同文案的字面量与 sourceTag 的 import，不执行任何纯函数 | 成立 |
| card 7（M53–M59） | W06 只查 import、六个纯函数被调用、标题字面量至少出现一次；错误行与读取中行仍留着全标题 → 改「正常出行」的标题查不到 | 成立（M58 与门禁端自己的解释一致） |

**没有一条被谎报成「抓不住」**：其余 30 条 W1 都能抓住（如 M01/M02 改键表、M05 放宽 model 正则、M06 去掉 tokenShaped、M12–M16 改白名单校验器、M17/M18/M20/M21 接线类、M23/M25/M26 api、M27–M29/M31 mock、M32/M38/M39/M48 logic、M49–M52 card、M60/M61 view），与 mutations.json 的 `counts_by_command`（W1 caught 30 / missed 31 / expected_missed 31 / unexpected_missed []）一致。W2 61 条全抓、无漏网，也与记录一致。

- 「门禁端说没法变异的改动文件」（执行端的两份测试文件）判断：**确实不用变异**。变异的目的 是检验「实现改坏时测试会不会红」，由白盒的两份探针独立覆盖了同一批行为；再拿交付的测试文件本身去变异是元测试，没有额外信息量。这条不挡。

### 3.3 白盒本身的成色

- 白盒是对实现的独立测法：静态 7 条查接线与字面量，P1/P2 是落到仓库里跑的 Vitest 探针（前端 9 条、服务 7 条），断言的是真实行为（十行、错误原文、失败句、exit_code null、越界遮蔽、500 语义、secret 只剩四项）。没有自证式断言，没有 xfail/skip。
- 白盒的三处偏离（报错句与 messages 逐字拼接、`http://[::1]:8080` 放行、读取中不钉）都是合同没写死的地方，且与实现一致、已被双方记录，不构成缺陷。

## 4. DoD 逐条判断（终审口径）

| DoD | 终审判断 | 依据 |
|---|---|---|
| D01 服务投影 11+4 键、file_dir 不出现、其它顶层键不动 | 成立 | 2.1（源码逐条） |
| D02 白名单逐字段放行、越界与令牌形状变 `<redacted>`、既有八条不动、末尾九条 | 成立 | 2.1（源码 + 白盒 W01 + 变异 M01–M16 全抓） |
| D03 只读卡十行、三种模式文案、条件行、配置报错只显示原文 | 成立 | 2.5、2.7（卡片源码 + 两份测试 + 白盒探针） |
| D04 凭据四态、端点只 origin、没配显示缺省 | 成立 | 2.4、2.5 |
| D05 既有门禁与包内断言照旧成立 | 成立（范围已直接核实；全量 R01 待验收端补跑） | 2.8 + 补丁清单 |
| D06 改动范围在允许集合内、无依赖变动 | 成立 | 2.8 |
| D07 没删/跳/弱化既有测试，两个新测试真测实现 | 成立 | 2.7（补丁里只有新增测试） |
| D08 八条必要检查全过 | **不成立（执行端自己标 blocked）** | G01 在候选上的记录是热修补前的 12 passed/1 failed；V02 有 2 个与本片无关的 junction 环境失败。实现本身无缺陷，但「全过」这句话现在还不能说 |

## 5. 阻塞项

无。

## 6. 不挡的意见（站主/协调人自决）

1. **D08 现在还不能算达成**：G01 在候选上从未绿过（那次红是探针自身跨用例泄漏，已由门禁端热修补，一审已核过那 +3 行是修探针而不是放宽断言）。集成时必须先跑 G01（应得 13 passed、卡片探针 9/9）；若红且尾部是 TypeError/ReferenceError，按探针自己的错发热修补，不要让执行端改实现去迁就。
2. **全量 R01 未在候选上跑过**：执行端按执行说明只跑了相关的 19 份（303 项全过），验收端要在固定候选上跑全量 91 份。
3. **白盒与变异清单是验收端产物，不进仓库**：tests/test_gate_t096_whitebox.py 正好落在合同的 forbidden_paths `tests/test_gate_t096_*.py` 里；候选树 1e1a5cd 里没有它，但合并前请再看一次 git status，免得它跟着候选进仓库。
4. **白盒钉住、仓库两份测试没钉的边角**：空 error 不算报错、退出码非 0 且 stdout 不合法回 200/ok 假、0 秒与小数秒、多行 keys、数字 error。白盒丢弃后这些钉子只可能留在 tests/test_gate_t096_baseline.py 里；若基准文件也没钉，是否补进仓库的两份测试由站主决定（不补也不算实现错——实现本身在这些边角上是对的）。
5. **StrictMode 双挂载发 4 条请求**是 React 开发模式的既有行为，合同无条款约束；不要在集成阶段把它当回归。
6. **执行报告的 `plan_version` 仍写 2**（合同已升 v3，正文逐字相同）：属记录口径的小瑕疵，不挡。
7. `decisionsCredentialText` 在「找到一行但 source 缺失」时会渲染成 `已录入（）`（sourceTag('') 的 label 是空串）；合同没定义这种行，属于边角观感问题，不挡。

## 7. 给下一阶段的提醒

- 执行端若因 G01 或全量 R01 被退回：不要改实现去迎合旧断言，也不要改 tests/test_gate_t096_*.py（forbidden_paths）。
- 合并前确认工作目录里只剩候选的 4 改 5 增 + 基准门禁文件，白盒与 mutation-spec.json 不进仓库。
- 本回合没有改任何文件；本报告里所有「核对」都是只读比对，不含任何我重跑的检查。

Verdict: ACCEPTED_WITH_EXCEPTION
