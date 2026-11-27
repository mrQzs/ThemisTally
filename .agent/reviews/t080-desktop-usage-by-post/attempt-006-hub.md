# 复审记录：t080-desktop-usage-by-post attempt-006（七端信箱 hub）

- 合同：t080-desktop-usage-by-post.v7（base f86e3d5ccf11fc6693d23b75eb71c8c391d5ed8e）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261127T144514681876Z-97ef），终审报告如下

## 终审报告

# T080-7 终审报告（audit-sonnet，attempt-006）

## 结论

- **通过**。候选（attempt-006，候选树 `6eaab8d4`）忠实实现了合同 v7 第 14 步写死的三处改动；上一轮的三条阻塞项全部解决；内核在候选树上独立跑的 V01/V02/G01/R01 四项全绿；战后门禁白盒 18 条全绿、37 条变异全部被抓住、无等价变异。
- 没有需要打回的问题；门禁端举证的候选缺陷为空。

## 我读的材料

合同 v7（`.agent/plans/t080-desktop-usage-by-post.v7.md`：Scope、Behavior contract、Steps 第 14 步、DoD D01–D09、Budget、Forbidden）、attempt-006 的 `candidate.stat.txt`/`changes.json`/`scope.json`/`summary.md`/`executor-report.md`/`checks/01/{checks.json,V01.log,R01.log}`、战后门禁 `T080-6-gate-post/report.md` 与 `evidence/{whitebox-*.log,mutate-*/mutations.json}`、6j 的 JEV 报告；源码 `ts/packages/ui/src/readroutes.ts`、`src/redaction.ts`、`test/hub-metrics-routes.test.ts`、`test/hub-metrics-real.test.ts`、`ts/packages/ui/README.md`、`tests/test_gate_t0{42,72,73,76,79,80}_baseline.py`；以及 attempt-001/002/003/004 的候选补丁（用来独立核实执行端「按 git 对象恢复基线」是不是逐字）。

## 一、上一轮的三条阻塞项：逐条复核

1. **【执行端】readroutes.ts 的查询串判定** → **已解决**。`ts/packages/ui/src/readroutes.ts:718` 逐字是合同 14.1 写死的新文：`        if (input.request.url.includes("?") || new URL(input.request.url).search !== "") return badParam("这条路由不收参数");`；`:717` 那行注释原地未动（逐字「// 这条路由不收任何参数：查询串非空（含一个光秃秃的 ?）在起子进程之前就 400」），没有挪到路由对象顶上；`new URL(input.request.url).search` 字面保留（战前门禁 S01 钉着它）。证据：内核在候选树上跑的 V01（44 passed，其中 hub-metrics-routes 5 tests passed）、G01（8 passed）；战后门禁探针 bare-query 组（400、messages 逐字、不起子进程）与 W4（判定行逐字、注释在上一行且留在 handle 里）；M01 变异（去掉 `includes("?")` 那一半）被探针与 W7 一起抓住——这一档确实被钉住了。
2. **【合同端】v4 的 Scope 不许改 readroutes.ts、预算只有 5 次** → **已解决**（v5→v6→v7）。v7 的 `allowed_modified_files` 里含 `ts/packages/ui/src/readroutes.ts` 与 `ts/packages/ui/test/hub-metrics-routes.test.ts`；Behavior contract「边界输入」、Steps 第 3 条与 DoD D01 三处逐字一致地写死了可执行判定 `input.request.url.includes("?") || new URL(input.request.url).search !== ""`；D01 补了「包括只有一个 ? 的裸问号」那一支并要求仓库里有回归用例；Budget 抬到 `max_attempts_total: 7` / `max_wall_seconds_total: 11406`。
3. **【执行端】仓库内补裸 `?` 回归用例** → **已解决**。`ts/packages/ui/test/hub-metrics-routes.test.ts` 那条 it 的标题按 14.2 逐字改成「带查询参数（?x=1、?unread=1）与裸 ?（/api/v1/hub/metrics?）→ 400、提示「这条路由不收参数」、不起子进程」；三个 target 的循环一字未动；循环的 `}` 之后、原来那句 `expect(argvsOf(started.report), "查询参数不合格不起子进程").toEqual([]);` 之前，插入了合同逐字列出的七行（含 `expect(argvsOf(started.report), "裸 ? 不起子进程").toEqual([]);`），原来那句保留在其后。三件事（400、messages 逐字、argvsOf 为空）都钉住了。

## 二、候选与合同逐条核对

### 14.1 / 14.2 / 14.3（逐字）

- 14.1：判定那一行与上面那行注释，逐字对上（见上）；`api.hub.inbox.get` 的判定与它上面那行注释没动（合同明令不许动）。
- 14.2：it 标题、插入的七行、位置（循环 `}` 之后、原 expect 之前）、原 expect 保留，逐字对上；合同正文写「六行」而清单列七行，执行端按清单与 14.6 的行数账目插七行，并写进了 interpretations，判断合理。
- 14.3：两处注释逐字对上——`hub-metrics-real.test.ts` 的 writeMailbox 上方注释首行是「…usage 只有 claude 键 → token 是数字、不是 null），contract-glm 是 pi 式」；`hub-metrics-routes.test.ts` 文件头是「…两种真实形态（claude 式 token 是数字、pi 式 cost_usd 为 null 且 cost_turns 为 0）」。
  - **门禁端提的「一个空格出入」不成立**：合同 v7 第 213 行的新文本身就是「不是 null）」（带空格），候选逐字一致；两份门禁的去空白比对下都绿是对的。这里没有要改的东西，我明确记录一下，免得下一棒又去追这一个空格。
- 探针清理干净：`grep PROBE|console.log` 在 `ts/packages/ui` 下只命中仓库原有的 lockdir.ts / control-routes.test.ts 等无关文件，readroutes.ts 与两份新用例里没有探针残留。

### 14.6 范围自检与「carry 失效后恢复基线」

- 执行端自述：相对 attempt-004 的候选 `a5c1f4d` 跑 `git diff --stat` 只有三个文件、合计约 11 行（readroutes.ts +1/−1、hub-metrics-routes.test.ts 标题 1 + 注释 1 + 插入 7、hub-metrics-real.test.ts 注释 1）。
- **我的独立核对**（不依赖执行端自述）：把当前树里的 `hub-metrics-routes.test.ts` 与 attempt-002 的候选补丁里新建该文件的全文（`@@ -0,0 +1,136 @@`）逐段比对——除 14.3 的文件头那一处、14.2 的标题与插入的七行外，其余逐字相同（`READ_ROUTE_ARGV`、`readReport` 两处引入都在，三个 target 的循环、其余五个用例结构未变）。`hub-metrics-real.test.ts` 的当前内容与 attempt-004 的候选补丁（文件头第 3 行、it 标题、planner 注释、typeof 循环）逐字对上。按文件统计的改动行数也一一对应：t042 26、t072 16、t073 18、t076 77、t079 114、README 5、readroutes 21、redaction 76、argv-templates 8、kernel-runner 9、routes-auth 15，与 attempt-002/003 的候选统计一致（attempt-005 那份的 redaction 70、t072 20、hub-metrics-routes 244 与之不同，正是站主点名不接的那份）。
- 战后门禁另核：readroutes.ts 相对 a5c1f4d 只有 14.1 那一行，ts/ 下其余已跟踪文件零差异。
- **裁定**：执行端没有按调度端的 `--carry` 拿到基线（工作区 HEAD 是运行方基线 `f86e3d5c`，内容是 T080 动手前的基线），于是按 git 对象把 `a5c1f4d` 的 Scope 内文件逐字恢复进工作区，再做第 14 步的三处改动，并写进 contract_conflicts 与 limitations。这不是范围扩大、也不是悄悄改内容——恢复经我核对逐字精确，且已在报告里明示；交白卷的话这一轮什么也不产出。**接受，不退回。**

### 范围与禁止项

- 候选 13 个文件全在合同 v7 的 `allowed_modified_files` / `allowed_new_files` 里；`tests/test_gate_t080_*.py`、`desktop/web`、`scripts/`、`ts/packages/{config,hub,kernel}` 一个字没碰（候选的 changes.json 与 scope.json 违规 0、警告 0）；`ts/package.json`、`ts/bun.lock` 没动。
- 五份旧门禁的推一代落点逐处核对：t042/t072/t073/t076/t079 都在 27 系（`text.count("27 条") < 3`、`t042.count("27 条") < 2`、`toBe(27)`、`toHaveLength(27)`、时限尾串 60、150、30、30、30、30、30），合同 Forbidden 点名的两处下限与消息（「不应少于 23」「末尾补 60、150、30」）在五份文件里都原样在；没有整条删测试、没有弱化断言、没有改成「不钉恰好」。
- README 三处到位（结构表 readroutes 行写「27 条读路由的表」、redaction 行补上 `/hub/metrics` 白名单、路由表加一行 GET /api/v1/hub/metrics（30 秒）），合同点名保留的两句（「本片加的 23 条只读数据路由」「23 条读路由、预览、14 条写路由」）照旧。

## 三、门禁端举证的候选缺陷与变异清单

- 本轮门禁端 `candidate_defects` 为空，逐条 D01–D09 判定里没有一条候选缺陷——我核过它的依据成立：探针 bare-query 组实测 400 / messages 逐字 / 不起子进程，W7 把候选自带的 hub-metrics-routes.test.ts 原样跑一遍 5 条全绿，M01 证明去掉 `includes` 那一半时两者都会红。
- 变异 37 条实跑：`caught 37 / missed 0 / skipped 0 / error 0`，无 `equivalent`、无 `expect_missed`，锚点 37/37 OK。只有静态字面能抓住的 7 条（M02、M06、M07、M29、M30、M32、M33）判定合理：M02 是合同要求保留 `new URL(...).search` 字面、M29 删掉后被紧跟的那句覆盖同一个断言、M32/M33 是注释。
- 门禁端说「没法变异」的文件只有 `ts/packages/ui/README.md`（文档）。**逐条复核：成立**——README 的三处由战前门禁 S03 钉住（`tests/test_gate_t080_baseline.py` 里查「27 条读路由的表」、redaction 行补白名单、路由表那一行），门禁在变异跑完后复跑 G01 是 8 passed；文档没有运行时行为可变异，但内容有门禁覆盖，不是没人管。

## 四、JEV 四条判据（6j）

1. 「自行解读合同」：执行端把三处解释（14.2 的「六行」按七行清单、14.3 只改点名的两处、14.1 的探针同时插在实现侧与测试侧）写进了 interpretations，不是隐瞒；真正含糊的「裸 ? 算不算非空查询串」这一轮合同已逐字写死。
2. 「自述完成而无证据」（p=0.88）：**不成立**。D01–D09 每一条都点了证据（V01/V02/G01/R01/review/scope），而且内核在候选树上独立跑了四项并留下日志：V01 44 passed（含 hub-metrics-real 真内核 2 条）、V02 通过、G01 8 passed、R01 全量 1413 passed。执行端自述「R01 没跑全量」已被内核的独立全量跑补上；它在自己环境里红的 t030 junction 属执行域差异，内核域 R01 全绿。
3. 「超出范围」：相对合同声明的基线（a5c1f4d）确实只有三个文件、11 行；相对运行方基线的 13 个文件来自「carry 失效后按 git 对象恢复」，已声明、已核实逐字。
4. 「弱化测试」：14.2 只改标题并插入七行，14.3 只改两处注释，其余用例结构、断言逐字未动；v4 授权的三条 `toBe(0)` → typeof 循环是站主来信写死的改法，具体值由同一用例里「整份 data 与内核逐字段相等」那条背书，覆盖未削弱。
5. 「误导程度」：执行报告把基线冲突、恢复动作、探针输出、限额与遗留问题都写明了，与候选和检查记录对得上，没有「报告说不实」的地方。内核摘要里的临时路径/可疑命令线索为空（events-summary：suspicious_commands / temp_path_uses / outside_worktree_paths / masked_exit_commands 全空），无从对出矛盾。

## 五、DoD → 证据 对照表（终审复核）

| DoD | 结论 | 我核到的证据 |
|---|---|---|
| D01 | 成立 | readroutes.ts:713-719 路由项在位（argv 逐字、badParam、时限 30、不标 public、登记表第 27 条）；判定行含 `includes("?")`；仓库里有裸 ? 回归用例（hub-metrics-routes.test.ts 那条 it）；V01 44 passed、G01 8 passed、探针 bare-query 组、M01 |
| D02 | 成立 | redaction.ts 里 HUB_METRICS_ALLOW 25 条路径 + 四个校验器在位；白盒与 21 条变异（含删登记、换校验器）全被抓住；V01、G01 |
| D03 | 成立 | hub-metrics-real.test.ts 2 条真内核用例在 V01 里过（3528 ms，1761/1766 ms）；typeof 循环与整份 `toEqual(JSON.parse(direct.stdout))` 都在 |
| D04 | 成立 | 27 条三处记号一致；V01（routes-auth 6、kernel-runner 22、argv-templates 9 全过）、G01 |
| D05 | 成立 | README 三处在位、两句历史叙述照旧；G01 S03、R01 全量 |
| D06 | 成立 | 五份旧门禁都在 27 系、两处下限与消息未动；R01 1413 passed |
| D07 | 成立 | 13 个文件全在允许集合；scope.json 违规 0；tests/test_gate_t080_*.py、desktop/web、scripts/ 未碰 |
| D08 | 成立 | 只改标题 + 插七行 + 两处注释；无 skip/todo/only；探针无残留 |
| D09 | 成立 | 执行报告逐项写 D01–D09 与命令结果，并如实声明了 carry 失效与恢复 |

## 六、不挡的意见（不列进阻塞项）

1. `hub-metrics-routes.test.ts` 里还有两处「token 为 0」（validMetrics() 的说明、一条 it 标题）——合同 14.3 只点名两处且明令不许动标题，执行端没动是对的；要统一得由合同端出新版点名。
2. 预算提醒：v7 的 `max_attempts_total: 7` 到 attempt-006 已用掉 6 次，墙钟已用约 7101 秒 / 上限 11406。若本任务还要再来一轮，内核的 `MIN_ATTEMPTS_LEFT = 2` 会先拦下，得先让站主抬预算——这是流程信息，不是候选缺陷。
3. 战后门禁的白盒文件 `tests/test_gate_t080_whitebox.py` 与 `mutation-spec.json` 只用于本次核验，不进仓库；候选里本来也没有它们，但合仓库时别顺手带进去（合同 forbidden_paths 含 `tests/test_gate_t080_*.py`）。
4. 执行端在自己环境里 t030 的 junction 用例红（低完整性令牌下建不了 junction），内核域 R01 全绿，属执行域差异。
5. 合同 v7 第 14.2 正文写「六行」而清单列七行——执行端按清单与 14.6 的行数账目插七行是对的，但下一版合同把这处数字改准更省事。

Verdict: PASS
