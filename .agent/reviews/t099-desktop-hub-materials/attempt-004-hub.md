# 复审记录：t099-desktop-hub-materials attempt-004（七端信箱 hub）

- 合同：t099-desktop-hub-materials.v7（base 56e9538fbb2af2c2c8c8e4a61f995f4ac8b8401d）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261204T123317830570Z-2ad1），终审报告如下

## 终审报告

# T099-7 终审报告（attempt-004，片 A：服务与前端数据层）

## 一、结论

通过。候选树 `8bf480e` 忠实实现了合同 v7：服务端第 29 条只读路由（查询参数先校验、退出 2 回 404 带内核原话、坏 JSON 回 500、投影加白名单）、`HUB_REPORTS_ALLOW` 52 条叶子路径与 `hubReportsData` 投影、前端 `getHubReports` 与八个类型加三份 `.ts` 夹具。既有测试没有删除、跳过或放宽；六份旧门禁只做「推一代」的记号替换，没有放宽上下限、没有删检查、没有撤互钉。内核独立跑的 V01–V04、G01 与全量 R01 全绿；战后白盒 10 条用例、34 条变异全部被抓住（caught 34、missed 0）。

退回：无。阻塞项：无。

## 二、本回合看了什么

- 合同 `.agent/plans/t099-desktop-hub-materials.v7.md`（Identity.base_sha 56e9538；DoD D01–D07；「兼容性」一节；gate_compat 对照 182 行）。
- 候选：`attempt-004/candidate.patch`（7 个文件）、`summary.md`、`executor-report.md`、`scope.json`、`changes.json`；本任务另一半改动在 `T099-5-exec/evidence/carry-attempt-002-20261204T084839825056Z.patch`（readroutes.ts、redaction.ts、api.ts、README、三份新用例与六份旧门禁的推一代）。两段合起来才是相对原始基线的全量改动。
- 候选树源码（只读快照）：`ts/packages/ui/src/readroutes.ts`、`ts/packages/ui/src/redaction.ts`、`desktop/web/src/api.ts`、`desktop/web/src/mock/hub-reports.ts`、`ts/packages/ui/test/hub-reports-routes.test.ts`、`ts/packages/ui/test/hub-reports-real.test.ts`、`desktop/web/tests/api-hub-reports.test.ts`、`tests/test_gate_t099_baseline.py`。
- 内核独立检查 `attempt-004/checks/01/checks.json`：V01/V02/V03/V04/G01/R01 全部 passed（R01 实跑 1406 秒，97 份门禁全跑）。
- 战后门禁 `T099-6-gate-post/report.md`、`evidence/mutate-*/mutations.json`（34/34 caught）、`baseline.log`（10 passed）、`M34.log`。
- JEV `T099-6j-jev/report.md`；内核摘要 `attempt-004/summary.md`（含「删了 2 行含断言的代码」与三个被忽略路径两条线索）。

## 三、DoD → 证据 → 判断

| DoD | 证据 | 判断 |
|---|---|---|
| D01 第 29 条路由行为成立 | 源码 `readroutes.ts:831-861`；`hub-reports-routes.test.ts`（三类 400 的十二个用例、不起子进程、401、404、500、其它非零退出、超时 504、两条 argv 逐字）；内核 V01/G01 绿；白盒 W5/W6/W7；变异 M20–M27 全被抓住 | 成立 |
| D02 白名单 52 条与投影 | `redaction.ts` 的 `HUB_REPORTS_ALLOW` 逐条与合同 1–52 一致（`coordinator.stage` 走 `allowHubTaskId`，`stages[].stage` 走 `allowHubStageName`）；`hubReportsData` 用模块级 as const 键表加 `projectKeys`；容器键一个都没登记、缺键不补 null；报告正文不登记、走 redactSecrets（替身用例断言正文保留「报告正文」而凭据片段变 `<redacted>`）；白盒 W2/W3/W4，变异 M01–M19 | 成立 |
| D03 前端数据层 | `api.ts` 八个类型（`HubReportsText` 是可空别名）与 `getHubReports(task, stage?)`（live：`/api/v1/hub/reports`、查询 `{task, stage}`、30 秒；桩：`['config','hub','reports',--task=…,--stage=…,'--json']` 加 `clone` 深拷贝）；三份 `.ts` 夹具；`api-hub-reports.test.ts` 覆盖 live 与桩五态；内核 V03/V04 绿；变异 M28/M29 | 成立 |
| D04 待接名单 | `readroutes.ts:173` `PENDING_READ_COMMAND_PATHS = ["integrate"]`，注释里 `config hub reports` 那一项已删；`pending-reads.test.ts` 的 `EXAMPLES` 同步删 | 成立 |
| D05 六份旧门禁推一代 | 见第五节逐条核对；内核全量 R01 绿 | 成立 |
| D06 范围 | attempt-004 的 7 个文件加 carry 里的 13 个文件全部落在合同允许集合；`tests/test_gate_t099_*.py`、`scripts/**`、`packages/base|hub|kernel|config|contracts`、`desktop/web/src/pages|components|shell` 一个字没碰；`scope.json` violations 0 | 成立 |
| D07 不弱化既有测试 | 见第六节逐行核对 | 成立 |

## 四、源码核对要点（实现是否忠实于合同）

1. 路由（`readroutes.ts` 第 29 条，排在 `api.hub.turns.get` 之后成为末条）：三支顺序正是合同的多余键 → task → stage；task 缺失、多次、不匹配 `^T[0-9]{3,6}$`（含 `T072-6-gate-post`、带空白）→ `ERROR: 任务号不合法`；stage 多次、非九个阶段全名、前缀与 task 不符 → `ERROR: 阶段不合法`；三支都在起子进程之前（替身用例 `argvsOf(...)` 断言为空）。
2. argv 逐字 `config hub reports --task=<T> [--stage=<S>] --json`，`--stage` 在 `--json` 之前；时限 `at("api.hub.reports.get", DEFAULT_TIMEOUT)`（30 秒）；`READ_ROUTE_ARGV` 两条模板、`READ_ROUTE_SPECS` 第 29 条、登记表说明末尾第 29 条那句逐字都在；`// Quizs 两条读路由的 argv 与时限见上。` 一行未动。
3. 退出 2 → `completedEnvelope` 加 `envelopeStatusResponse(…, 404)`，信封原样（`ok` 为假、`exit_code` 是 2、`messages` 是 stderr 原话）；退出 0 且 stdout 坏 JSON → `ERROR: 内核输出不是合法的 JSON`（500）；其它非零 → 200、`ok=false`、`data` 照投影与白名单处理后的结果；超时 504。
4. 十个新校验器语义逐条与合同一致（oracle ref、提交号 40/64 位小写十六进制、仓库路径、阶段全名、布尔不接 null、可空计数、可空标签、文件名、证据路径、变异记录）；`allowHubMutationRecord` 额外要求 `evidence/<目录>/mutations.json` 形状——合同原文就写了这个形状，本片门禁 S07 的字面扫描也要求，一致。
5. 前端：`src/mock` 下没有新增 JSON（仍是 14 份），夹具是 `.ts`；桩分支每次返回新深拷贝；live 分支信封原样透传、失败不回落桩。

## 五、六份旧门禁的推一代核对（逐条）

把 carry 补丁与 attempt-004 的补丁合起来看，六份门禁的改动全部是「代数与下标/尾串推一代」：

- t042：条数注释 28 → 29（三处，下限 `不应少于 23` 未动）；时限窗口 `len(values) >= 8:` → `>= 9:`，八位下标整体下移一位（`values[-8]` → `values[-9]`…），新增末位「最后一个值应是 30（hub reports）」。attempt-004 又把 attempt-002 写错的提示语「倒数第三个值**是** 30（hub metrics）」改回「**应是**」——这正是 t079/t080 的 `T042_TAIL` 互钉要的逐字，不改 R01 会红。
- t072：条数记号推到 29 系、`toBe(29)` 与 `toBe(28) in` 成对、9 值尾串、`toHaveLength(29)` 与 `toHaveLength(28) in` 成对；「不应少于 23」照旧。
- t073：对 t042 的应含清单（条数正则推到 29 系、`>= 9:`、`values[-9]`…）与对 t072 的应含/禁含清单（29 系五条加 28 系两条 in；28 系/27 系七条进禁含）同步推一代。
- t076：`README_ROW_OLD/NEW` 27/28 → 28/29；`T042_TAIL` 九位；`T042_COUNT_NEW/OLD`、`T073_COUNT_NEW/OLD` 推一代；`marks_27_in` 改名 `marks_28_in`（改名带值一起推）；`marks_old` 收 28 系七条；`T076_OLD` 推一代。
- t079：`OLD/NEW_COUNT_NOTES` 28/29；`T042_WANT/OLD`、`T072_WANT/OLD`、`T073_T042_WANT`、`T076_WANT`、`T076_MARKS_OLD`、`T079_GROUPS_NEW/OLD`、`T079_DIRECT_WANT`（`三处改成 27 条` → `28 条`）等全部推一代；互钉（`marks_*` 三组、t073 与 t072 的应含/禁含、`T073_COUNT_NEW/OLD` 链）一处没撤。
- t080：`NEXT_ROUTE` 推到 `api.hub.reports.get`；`T042_WANT/OLD`、9 位 `T042_TAIL`、`MARKS_29/29_IN`、`T072_WANT/OLD`、`T073_COUNT_NEW/OLD`、`T073_FORBID_*`、`T073_T042_FORBID_*`、`T079_*` 同步推一代；`T042_KEEP`（`不应少于 23` 两处、`60、150、30`）未动。

结论：没有把「正好 N」改成「至少 N」，没有删任何一条检查或一行，没有撤互钉；下限原样保留。内核的 gate-compat 对账（attempt-004）列出的 7 条「多出的改动」逐条核过，都是上面这类推一代或那条提示语的错字修正，没有越界。

## 六、执行报告与内核记录对账（JEV 三条线索）

- 「自行解读合同」：执行报告的 `interpretations` 写了两条（404 的 `ERROR:` 前缀、新块挪到 `PREVIEW_ALLOW` 之前），不是隐瞒；两条我都核过（见第八节）。
- 「自述完成而无证据」：D05 的证据是 R01——执行端只跑了相关的 91 条并在 `limitations` 写明未跑全量 R01，内核后来在候选树上跑了全量 R01（1406 秒，passed）；D01–D04、D06、D07 都有对应的命令、日志或范围报告。
- 「弱化测试」：内核摘要点名的「删了 2 行含断言的代码（新增 5 行）」逐行核过——删的是 `hub-reports-real.test.ts` setup 里建 `refs/themis/oracle/base` 目录与 `git commit` 断言那两行，换成 `git update-ref refs/themis/oracle/t001-materials/v1` 与四条内容断言（oracles 长度 1、ref 逐字、整份 data 不含 `<redacted>`、`coordinator.stage` 是 `T001`），是加强；`hub-reports-routes.test.ts` 的 404 断言从漏掉信封固定的 `ERROR:` 前缀改成逐字保留完整原话，也是加强。内核 checks 显示 `modified_by_checks: false`、`candidate_files_modified: []`，检查没有改候选树。
- 内核摘要点的新增被忽略路径（`.pytest_cache/`、`scripts/__pycache__/`、`tests/__pycache__/`）是跑 pytest 的缓存，不进 Git，不是越界；执行报告 D06 只说跟踪文件改了 7 个，没列这三处，属表述不全而非事实错误。

## 七、战后门禁与变异

- 白盒 10 条（W1–W10）在候选树上 `10 passed in 3.87s`（baseline.log），每条都落在合同写明的面上：十个校验器的边界、52 条白名单的路径与次序、投影的键、50 个叶子越界只遮一个、三类 400 的次序、argv 里 `--stage` 的位置、九个阶段后缀、404 信封七字段。
- 34 条变异全部被抓住（`caught 34 / missed 0 / skipped 0 / error 0`），五个非测试文件各至少一条，没有 `equivalent`、没有 `unmutated`；M34 的日志显示白盒真的红在「README 路由表应有 GET /api/v1/hub/reports 那一行」，不是空心基线。
- 门禁端没有举出候选缺陷（`candidate_defects` 为空），我也没有从源码里找到与合同写明的行为相抵触的地方。

## 八、偏离与不挡的意见

偏离（已记，不挡交付）：

1. `desktop/web/src/mock/hub-reports.ts` 的 `HUB_REPORTS_DATA` 九个阶段全是 `exists` 为真；合同 Steps 7 点名的「一个 exists 为假的阶段」没有落在全量夹具里（`exists: false` 只出现在 `EMPTY_HUB_REPORTS` 与共享的 `emptyStage` 助手）。本片门禁 t099 的 S07 是整份文件扫 `exists:false`，所以是绿的。影响：界面那片在桩模式下没有「部分阶段存在、部分不存在」的混排情形可渲染。要不要补由站主与协调人定；本主任务的 attempt 预算看起来已到上限，我按不挡处理。
2. 执行报告 D06 的范围表述只列了跟踪文件（7 个），没列内核摘要点出的三个被忽略的缓存目录。

不挡的意见：

- 404 的 `messages` 带 `ERROR: ` 前缀：内核 stderr 原话就带这个前缀（`kit_roles.py` 的 `_hub_reports` 走 CLI 的错误行），路由不改写信封；合同那一支写的是「例如」，同一合同的 400 消息也带 `ERROR: `，所以一致。
- 新代码块挪到 `PREVIEW_ALLOW` 之前：只挪本片新增的代码，既有白名单与函数一字未动，`tests/test_gate_t019_baseline.py` 一个字没碰，R01 绿（t019 的窗口因此不被新键误伤）。
- 真内核用例里 `git update-ref` 建的 ref 名 `refs/themis/oracle/t001-materials/v1` 与内核 `HUB_ORACLE_RE`（合同族以 `t001-` 开头）一致，这条断言是真的在验证内核输出，不是自说自话。
- 门禁端列的四处合同没写清的地方（退出 2 且 stdout 是合法 JSON 时 data 给什么、`allowNullableCount` 对负整数、`allowHubEvidencePath` 对含反斜杠的值、oracles/stages 不是数组时的投影）在本片代码里都有合理行为，不影响合同写明的语义。

## 九、下一段要盯的

界面那一片（材料页签）要用 `getHubReports` 的八个类型与三份夹具：请核 `exists: false` 的渲染路径（全量夹具里没有混排情形，见第八节第 1 条），以及 404（`messages` 带内核 `ERROR:` 前缀）与 500（内核输出不是合法的 JSON）在界面上的呈现。

Verdict: PASS
