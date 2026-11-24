# REVIEW：qr-t047-desktop-web-hub-turns v1 · attempt-001

Verdict: PASS

> 执行端迁 Quizs 阶段 F 的第三份**回放**（最长的一份）：合同逐字照搬已由 pi 完成并集成的 `t047-desktop-web-hub-turns.v4`（同一基线、同一范围与 9 条检查），执行模型行换成 `role:execution`（quizs-step-high：quizs / stepfun / step-5-preview / high，binding-v1）。Quizs 已含 M17（未知工具名与路径形式退回而不结束回合）。结论评的是候选是否满足合同，**不集成**：原合同的改动早已由 pi 的 attempt-003 集成为 `5e40c54c`。

<!-- review-draft 生成（2026-11-24T10:56:45Z，调度工具 2.12.0）：事实取自 .agent/runs/qr-t047-desktop-web-hub-turns/attempt-001；标着“待填”的地方是复审判断，全部填完 verdict 才收。
     Verdict 行只能写一个结论，并与 verdict 命令的 --verdict 一致。 -->

## 基本信息
- 基线：`be9a03e2af3d3349641724559d5fcf57baba922f`
- 候选树：`63612a76ebb569a9ddb6b019875fb8ae1f8c07ec`（补丁往返校验通过；11 files changed, 1085 insertions(+), 24 deletions(-)）
- 要求的执行模型：stepfun/step-5-preview · thinking high
- 实际模型：stepfun/step-5-preview；providerThinkingLevel：未回报
- 运行（quizs）：退出码 0 · 用时 3702.664 s / 上限 5400 s · 正常结束 · 工具错误 8
- quizs：退出码 0 · stop_reason COMPLETED · 错误 无 · 取消来源 无 · 到了截止：否（截止 1795517813861 毫秒）
- quizs 的思考档位：要求 high · 映射 high · 生效 未回报 · 物理请求 113 次 · 用量不明的请求 113 次
- quizs 的退回：被拒的调用 BATCH_REJECTED 1、INVALID_ARGUMENT_JSON 1、ARGUMENT_SCHEMA 1、COMMAND_DENIED 1 · 执行报告 schema 退回 无 · 格式退回 0 次
- 工作区隔离：restored（来源 result）· 结束时请求在途：否
- token：输入 276488 · 输出 77651 · 缓存读 18041856 · 缓存写 0；费用 unknown（unknown）
- 复审者：规划/验收会话（Claude Code，claude-opus-5-5）。回放不集成，没有另做独立复审与变异：验收标准就是原合同的检查（G01 是门禁端当时写的 oracle），与 qr-t062、qr-t071 的做法一致

## 门禁

| 门禁 | 结果 | 说明 |
|---|---|---|
| G0 输入一致 | passed | 工具：通过 |
| G1 执行完整 | passed | 工具：通过；提供商未回报思考级别：只能确认请求的级别（high） |
| G2 范围合规 | passed | 工具：通过 |
| G3 行为正确 | passed | 工具：通过；G01（门禁端 oracle：静态 S01–S10 与 unit/page/ts 三份探针）、V01–V07 与 R01 在干净副本上 9/9 全过。合同矛盾 1 处已裁定（见“执行器自述与证据是否一致”）：以 12.4 为准，执行器的改法正确 |
| G4 回归检查 | passed | 工具：通过；检查记录：checks/01（fresh，9/9 通过）；检查在干净副本（基线 + 候选补丁 + setup）上运行 |
| G5 质量复审 | passed | 工具：通过；删掉的 5 行含断言代码都是合同点名要改的：page-hub.test.tsx 的七列表头改十列、思考档位逐行断言改成逐行期望（`EFFORT_STATES`/`EFFORTS`：四行三值格、audit 与 exec 仍是 `unknown`），门禁 t045 page 探针的列头按 12.2 逐字替换；没有弱化，另补了三个新列的逐格用例 |
| G6 可集成 | passed | 工具：通过 |

## DoD 映射

| DoD | 结果 | 证据 | 说明 |
|---|---|---|---|
| D01 | done | V05 passed、V06 passed、R01 passed、G01 passed | 服务白名单登记 15 条新路径（逐条见 Behavior contract 第 1 节），四个新校验器（`allowNonNegativeInt`、`allowToolName`、`allowIsoSecondUtc`、`allowEffortLevels`）行为逐字照抄；原有 15 条路径一条不少、语义不变；`posts.*.turn`、`posts.*.last_turn`、`posts.*.turn.budgets`、`posts.*.last_turn.thinking` 四层对象不登记；目的：不合格的值不能原样流到界面上，而 T031 的新判法要求这四层不登记，登记了任何合规实现都过不了 R01 |
| D02 | done | V05 passed、V06 passed | `ts/packages/ui/test/redaction.test.ts` 追加的用例逐项覆盖：15 条新路径的合格值原样放行（多个档位的 `high,medium`、秒级 `Z` 与 `+00:00` 两种时刻、带本机路径的 fallback 文字、`Bash(npm view:*)` 工具名），不合格值（负数、小数、带毫秒、`high,bogus`、像凭据的工具名）变 `<redacted>`；原有 15 条一条不少；目的：过了检查不是目标，界面上不能出现内核没给过的形状 |
| D03 | done | V05 passed、V06 passed、R01 passed | 真内核夹具（`hub-routes-real` 追加的那条）里有一回合带 `effort_mapped`、`effective` 写 `high,medium`、带 `quizs_fallback`；读路由与 `config hub show --json` 逐字段一致，且这些值没被遮成 `<redacted>`；目的：白名单放行了什么要由真内核的输出作证，不是由单元测试里的假数据作证 |
| D04 | done | V02 passed、V03 passed、V07 passed、scope（越界 0） | `desktop/web/src/api.ts` 加了四个接口与 `HubPostRow` 的两个**可选**键（旧服务缺键也能编译）；既有字段与类型一字不改 |
| D05 | done | V01 passed、R01 passed、G01 passed | 桩的六行加了 `turn` 与 `last_turn`（逐字段照 Behavior contract 第 3 节的表），十个绑定字段一个都没改；目的：T038 的 PROBE_LIB 只比十个绑定字段，桩的绑定值不能为了新列而改动 |
| D06 | done | V01 passed、V02 passed、V06 passed、复审 | `roles-logic.ts` 的九个纯函数（`hubTimeoutText`、`hubBudgetText`、`hubMib`、`hubEffortTriple`、`hubEffortDiffers`、`hubEffortState`、`hubLastTurnText`、`hubLastTurnMark`、`hubFallbackExcerpt`）与 `normalizeHubPost` 的 `turn`/`lastTurn` 归一行为逐字照合同；三个既有导出不变、该文件仍只 `import type`；目的：显示逻辑要能脱离 DOM 单测，界面上算出来的每一格都要有一个能断言的纯函数 |
| D07 | done | V01 passed、G01 passed、R01 passed | 「七端岗位」一组是十列（岗位、运行时、模型、思考档位、来源、替补、时限与工具、预算、最近一回合、操作）；前六列与「操作」列一个字不改；有最近一回合的四行显示三值（要求 · 映射 · 生效），没有最近一回合的 audit、exec 两行照旧经 EffortPair（`data-state="unknown"`、文字 `要求 X · 生效 未知`）；目的：T038 P2 只核 audit、exec 两行，前六格是既有承诺，不能借加列之机改动 |
| D08 | done | V01 passed、V03 passed、V04 passed、复审 | 三个新格的口径逐条照合同：时限（能被 60 整除写「N 分钟」，否则「N 秒」）与工具（「、」连接）；预算（`请求 N · 工具调用 N · X / Y / Z MiB`，MiB 按 `Math.round(字节/1048576)`，那一段带 `aria-label="单次输入 2 MiB、单次回应 8 MiB、单个对象 8 MiB"`）；最近一回合（`时刻 · 实际载体 · 模型`，时刻原样显示内核给的秒级 UTC 原文，退回替补是 warning Tag、带原因文字截断显示且 `title` 给全文，载体与当前绑定不同是 neutral Tag「与当前绑定不同」）；目的：这三个格是用户判断「这个岗位这一回合拿到了什么」的唯一入口，数字与文字的口径不许各写各的 |
| D09 | done | V03 passed、V04 passed、R01 passed、scope（越界 0） | 新样式文件 `roles-hub-turns.css` 只用已定义的 `--tt-*` 令牌、不写死颜色、不声明令牌；放宽表宽的规则是 `.rl-hub table.tt-table { min-width: 1120px; }`（比 `roles-styles.css:69` 的 `.rl-hub .tt-table` 特异性更高，才不会被它盖掉）；`roles-styles.css` 一个字节都没改；目的：T038 S08 给 roles-styles.css 钉了基线前缀 sha256，且新样式比旧样式先载入，规则写不对就等于没写 |
| D10 | done | V01 passed、复审 | `desktop/web/tests/page-hub.test.tsx` 只改了两处断言（列头、思考档位逐行）与它们的 `it()` 标题，并新增一个新列逐格文字的用例；`describe('七端岗位（桩模式渲染 #/roles）')` 的标题不动；既有断言没被删、跳过或弱化；新文件 `desktop/web/tests/roles-hub-turns.test.ts` 覆盖 D06–D08 的每一项（含真实模式不出现桩的值）；目的：验收看的是行为有没有被测住，不是测试文件在不在 |
| D11 | done | V01 passed、V03 passed、V04 passed、R01 passed、复审 | 新代码守既有源码规矩：`roles-HubPosts.tsx` 从 `../../api` 只 `import type`、不出现网络词与 T007 禁用词、`role="status"`、内联 style、`data-role`；表格新格里没有可聚焦元素；页面文字里不出现 `step-low`；目的：不破 T006/T009/T013/T038 的长期门禁 |
| D12 | done | R01 passed、G01 passed、scope（越界 0） | `RolesPage` 的并行四读一字不改（`getQuizsLive` 没有被加进 `Promise.all([getRoles(),getProfiles(),getPresets(),getHubRoles()])`）；本片不读 live、不加证书列、不改 `RolesView`；目的：证书列是片二（T048）的事，这一版不许顺手做 |
| D13 | done | scope（越界 0）、复审 | 所有修改都在允许集合内（可改 9 个文件、可新增 2 个文件），没有碰 forbidden_paths（`tests/test_gate_t047_*.py`、`scripts/**`、`ts/packages/base/**`、`desktop/web/src/components/**`、`desktop/web/src/writes/**`、`desktop/web/src/live/**`、`desktop/web/src/shell/**`、`desktop/web/src/shellpages/**`、`roles-styles.css`、`roles-RolesView.tsx`、`RolesPage.tsx`、`roles-hub-logic.test.ts`、`page-app.test.tsx` 等）；`tests/` 下除 `tests/test_gate_t045… |

## 范围与质量
- 越界与警告：越界 0、警告 0
- 测试可信度：验收靠门禁端的 G01（S01–S10 与三份探针）与 R01 的 52 份门禁；执行端新增 `roles-hub-turns.test.ts` 七组用例（含真实模式不出现桩的值）、redaction 一组、真内核 U10 一条，覆盖合同第 6 节列的情形，没有 skip。删掉的断言只有合同点名的几处，且都换成了更细的逐行期望
- 变异检查：回放不集成，省略
- 兼容性与残余风险：不集成，无残余风险。与 pi 的候选（`5e40c54c`）改的是同一组 11 个文件，补丁量相近（+1085/−24 对 +1047/−23）；门禁 `tests/test_gate_t045_baseline.py` 两边逐字节相同
- 执行器自述与证据是否一致：一致。
  - **合同矛盾的裁定**：成立，是规划端的错。12.3(b) 的插入块写 `read_rel(f"{TESTS_REL}/test_gate_t038_baseline.py")`，而 t045 里 `TESTS_REL` 是 `desktop/web/tests`，逐字照抄 S09 会 FileNotFoundError，与 12.4 的“14 passed”冲突。以 12.4 为准；执行器只把路径改成 `read_rel("tests/test_gate_t038_baseline.py")`，块内断言与结构钉住逻辑一字未动，裁定与它的做法一致。pi 的 attempt-003 报了同一处矛盾、做了同样的改动。这处错写在 t047 第 4 版里，已经集成，不再出新版本
  - 五条自定解读都在合同允许的范围内：共用函数 `hubEffortLevels` 确实用在两处（`hubEffortTriple` 与视图的「生效」格，roles-logic.ts 约 364 行、roles-HubPosts.tsx 约 97 行），不是只用一次的提前抽取；`.ts` 测试文件用 `createElement` 是文件名决定的；签名格式跟门禁 S06 的正则走；数组里过滤非字符串与既有 `allowed_adapters` 的归一同一口径（roles-logic.ts 约 283、306 行）；预算格按整串切片，整格文字恒等于 `hubBudgetText`
  - **junction 用例在执行端自检里红、在验收端过**：执行端自检里 V06 的 `static-paths.test.ts` 两条、R01 的 t030 探针都是“期望 403/404 实得 200”，fresh 检查里 V06 与 R01 都过。与 qr-t071 a002 同一原因：Quizs 执行域的低完整性令牌建不了、也解析不了链接。这一次执行端自己判断为沙箱差异、请验收端在沙箱外复跑，没有去改 `static.ts` 与 `shellprotocol.js`，处理正确
- Quizs 上的过程（与 pi 的 t047 a003 对照，`ui/compare_attempts.py`、`ui/quizs_timeline.py`）：用时 3703 秒对 5222 秒；工具调用 130 次对 176 次（bash 53 对 123、edit 48 对 24）；工具出错 8 次对 30 次；请求 113 次（pi 148 条 assistant 消息）；input/output/cacheRead 276k/78k/18.04M 对 305k/113k/24.04M，按价目约 9.8 元对 12.8 元。等模型 1671 秒、工具与命令 2030 秒，其中一条 bash 1432 秒是执行端自己把 R01 的 52 份门禁一批跑完。被拒的 4 次（BATCH_REJECTED、INVALID_ARGUMENT_JSON、ARGUMENT_SCHEMA、COMMAND_DENIED 各一）都在回合内恢复
  - 执行报告：json_ok（executor_status completed）
  - 合同矛盾（1，原文）：
    - {"quotes": ["合同 12.3(b) 插入块原文：def _six_rows_ts(): … text = read_rel(f\"{TESTS_REL}/test_gate_t038_baseline.py\")", "合同 12.4：R01（python -m pytest … -q）里 tests/test_gate_t045_baseline.py 应当 14 passed；若仍红这三条（S07、S09、page 探针），说明第 12 节没原样落地。", "基线事实：tests/test_gate_t045_baseline.py 里 TESTS_REL = f\"{WEB_REL}/tests\"（即 desktop/web/tests），而 SIX_ROWS_TS 在仓库根的 tests/test_gate_t038_baseline.py"], "adopted": "把这一处路径改成 read_rel(\"tests/test_gate_t038_baseline.py\")，插入块其余部分逐字照合同；改后 tests/test_gate_t045_baseline.py 单独跑 14 passed。", "reason": "逐字插入会让 S09 抛 FileNotFoundError（desktop/web/tests/test_gate_t038_baseline.py 不存在），与 12.4 的 14 passed 直接冲突；只改路径字符串，不动块内任何断言与结构钉住逻辑。"}
  - 自定解读（5，原文）：
    - {"quote": "Behavior contract 第 4 节「新增九个纯函数（名字逐字照抄）」与第 5 节「三个值分别来自 hubEffortTriple 的三段」", "adopted": "在 roles-logic.ts 额外导出一个共用的纯函数 hubEffortLevels(lastTurn)，hubEffortTriple 与视图的「生效」level span 都走它。", "reason": "合同钉死九个函数必须存在，但没有禁止追加helper；不抽的话视图要把「按逗号拆开、trim、滤空段、用、连」在组件里再抄一遍，两份口径有漂移风险。"}
    - {"quote": "Behavior contract 第 6 节「新文件 desktop/web/tests/roles-hub-turns.test.ts … 7. 真实模式不出现桩的值：用 setLiveClientForTests 注入一个只回 posts 的假客户端，渲染 #/roles」", "adopted": "该文件按合同用 .ts 后缀，渲染 App 用 createElement(App)（import { createElement } from 'react'）而不是 JSX。", "reason": "合同点名文件名是 roles-hub-turns.test.ts（G01 的 need_file 也按这个名字断言），而 .ts 里不能写 JSX；createElement 是等价写法。"}
    - {"quote": "Behavior contract 11.4 hubLastTurnMark / hubFallbackExcerpt 的签名", "adopted": "hubLastTurnMark 写成单行且形参列表不带尾逗号；hubFallbackExcerpt 的返回类型写成 { shown: string; full: string; }（第二个成员后带分号）。", "reason": "G01 的 S06 用逐字正则匹配签名（hubLastTurnMark 的 \\s*\\) 前不容逗号、hubFallbackExcerpt 要求 full:\\s*string;\\s*\\}），多行+尾逗号/无尾分号都匹配不上。"}
    - {"quote": "Behavior contract 第 4 节「turn.tools 不是数组 → []；last_turn.models 不是数组 → []」", "adopted": "是数组时再过滤掉非字符串元素（与既有 allowed_adapters 的归一一致）。", "reason": "合同只钉了「不是数组」这一种；数组里混进非字符串时按同一口径过滤，界面上不会出现 [object Object]。"}
    - {"quote": "Behavior contract 第 5 节「预算格：文字是 hubBudgetText(p.turn?.budgets ?? null)；其中 入 / 出 / 对象 MiB 这一段要单独包在一个 <span> 里」", "adopted": "budgetCell 先取 hubBudgetText 的整串，再按 MiB 段长度切片，前段是文字、后段是带 aria-label 的 span。", "reason": "这样整格 textContent 恒等于 hubBudgetText 的输出（探针与 page-hub 用例都按整格文字断言），不会出现两处口径。"}
  - 限制与取舍（2，原文）：
    - V06 与 R01 各有一处既有环境失败，均与本片无关：V06 的 packages/ui/test/static-paths.test.ts 两条 junction 用例、R01 的 tests/test_gate_t030_baseline.py 探针「目录链接（junction）指向 root 外 → 404」，都是期望 403/404 实得 200。这两处只测 src/static.ts 与 src/shellprotocol.js 的静态资源目录边界（重解析点/junction 识别），本片 diff 未触碰其中任何文件；同一环境行为在两份互不相关的门禁上以同一根因出现，判断为沙箱内 junction 行为差异，建议验收端在基线副本上复跑 t030 与 static-paths 以确认。
    - 未做突变反测（合同说明由验收端在固定候选上用 mutate 做）；未提交、未推送（git 只读）。
  - 未决问题：无
  - 事件流里的解读线索：无
- 摘要里的“复审需要关注”（原文）：
  - 新增被 Git 忽略的路径：`.pytest_cache/`
  - 新增被 Git 忽略的路径：`.pytest_cache/.gitignore`
  - 新增被 Git 忽略的路径：`.pytest_cache/CACHEDIR.TAG`
  - 新增被 Git 忽略的路径：`.pytest_cache/README.md`
  - 新增被 Git 忽略的路径：`.pytest_cache/v/`
  - 新增被 Git 忽略的路径：`desktop/web/dist/`
  - 删除了 5 行含断言的代码（新增 125 行）
  - 执行器报告了 1 处合同矛盾或含义不明（executor-report.json 的 contract_conflicts）：逐条裁定后再下结论；相关实现是执行器的临时选择
- 关注项的处理：`.pytest_cache/`、`desktop/web/dist/` 都是被忽略的产物，不进候选；删掉的断言与合同矛盾见上

## 结论理由
fresh 检查 9/9（G01、R01、V01–V07）通过，范围 0 越界，删掉的断言都是合同点名改写的且换成了更细的期望，唯一的合同矛盾是规划端的路径笔误、执行器按 12.4 的意图改对了（与 pi 的改法相同），执行报告与证据一致：候选满足合同，PASS。最长的这份合同在 Quizs（M17）上第一次就完成，用时、工具出错与按价目估的费用都比 pi 那次少。

## 后续动作
- 需要修正的具体差异（REVISE）：无
- 待决的业务或环境问题（BLOCKED / ESCALATE）：无
- 回放不集成：verdict 之后 `mark ABANDONED --ref 5e40c54c… --reason "验收 PASS 但有意不集成"`（调度器的 SUPERSEDED 不收 PASS），再 cleanup worktree
- 人工介入：20 分钟（裁定合同矛盾并与 pi 的报告与集成版本对照、读删掉的断言、核对两条自定解读的代码位置、过程对照）
