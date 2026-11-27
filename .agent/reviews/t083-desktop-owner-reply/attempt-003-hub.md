# 复审记录：t083-desktop-owner-reply attempt-003（七端信箱 hub）

- 合同：t083-desktop-owner-reply.v3（base 1c4a805578daefd3a58b448177c98422da4bb862）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261127T215728253705Z-3aa0），终审报告如下

## 终审报告

# T083-7-audit-post 终审报告

2026-11-27（UTC）。这一回合只读：没有改任何文件、没有跑任何命令、没有碰主工作区。

## 结论

**通过。** 候选（attempt-001 的 8 个文件 + attempt-003 的一处修改，固定候选树 `a4a789c1`）逐条忠实于合同 v3；内核对固定候选树的五条检查全绿；战后门禁的 38 条变异全被抓住。战后门禁提的 1 条「候选偏离」与 5 条观察项，我逐条裁定为**不挡**（理由见第五、六节）。**无阻塞项，无退回对象。**

---

## 一、我核了什么

- 合同：`.agent/plans/t083-desktop-owner-reply.v3.md`（397 行，全文）。
- 候选：attempt-001 的 `candidate.patch`（68 KB，8 个文件）+ attempt-003 的 `candidate.patch`（1 个文件）、两份 `candidate.stat.txt`、`scope.json`、`observations.json`、`summary.md`、`executor-report.md/.json`。
- 内核的独立检查：`.agent/runs/t083-desktop-owner-reply/attempt-003/checks/01/checks.json` 与 V01/V02/V03/G01/R01 五份日志（固定候选树 `a4a789c1`，`tree_before == tree_after == candidate_tree`，`modified_by_checks: false`，`candidate_files_modified: []`，`unexpected_files_by_checks: []`）。
- 战后门禁：`T083-6-gate-post/report.md`、`evidence/whitebox-*.log`、`evidence/mutate-*/mutations.json`（38 条逐条结果）。
- 一审与更早：`.agent/mailbox/tasks/T083-4-audit-pre/report.md`（门禁热修补后的重做）、`T083-6j-jev/report.md`。
- 候选源码（快照即候选树，我逐字读了 8 个文件）：`ts/packages/ui/src/writeroutes.ts`（692 行）、`src/redaction.ts`、`README.md`、`test/fixtures/fake-write-kernel.mjs`（169 行）、`test/hub-reply-routes.test.ts`（307 行）、`test/hub-reply-real.test.ts`（232 行）、`test/write-argv.test.ts`、`test/redaction.test.ts`；另读战前门禁 `tests/test_gate_t083_baseline.py`（S01–S10）。

快照核对：`fake-write-kernel.mjs` 里是 attempt-003 的那一行（对象字面量 `hub: { set, unset }` + 顶格 `SUBACTIONS.hub.reply = "hub.reply";`），`writeroutes.ts`/`redaction.ts`/`README.md` 是 attempt-001 的版本——与「attempt-001 + attempt-003」这份候选一致。

---

## 二、DoD → 实现位置 → 证据

| DoD | 实现位置（快照现状） | 证据 |
| --- | --- | --- |
| D01 登记 `hub.reply` | `writeroutes.ts` 的 `WRITE_ACTIONS` 末条：`required: ["task","reply_to","text"]`、`optional: ["decision","rework"]`；`carry`/`facts_checked` 不在表里 | write-argv.test.ts 的 W4 新用例（carry/facts_checked → 400「参数含有未知键」）；战前门禁 S01/S08；内核 V01（94 passed） |
| D02 五个键的形状 | `validValue`：`task`→`HUB_TASK_RE=/^T[0-9]{3,6}$/`；`reply_to`→另抄一份的 `LETTER_MSG_ID_RE`（注释注明出处）；`text`→`validReplyText`（trim 后 1–2000 码点、C0 只许 `\t\n\r`、无 DEL、无孤立代理项）；`decision` 只认布尔；`rework`→`REWORK_STAGES` 七个阶段（JEV 两阶段不给） | W4 的 22 例取值用例（含 1999 BMP+1 非 BMP=2000 码点合法、2001 不合法）；替身八类 400 + carry/facts_checked/缺必填，且每例断言报告里没有 begin 行；S08 探针 32 条 |
| D03 argv 逐项与次序 | `buildWriteArgv` 的 `case "hub.reply"`：`config hub reply --task= --reply-to= --body-b64=`（标准 base64）→ `--decision`/`--no-decision` → `--rework=`；基础 argv 不含四个开关 | W1（`hub.reply` 归入「不该接受 --yes」那一支）、W3（四个禁用开关）、write-argv.test.ts 的 argv 逐项用例（硬编码 base64 期望 + 解码回原文）、替身用例的 argv 逐项断言 |
| D04 开放集合 | `OPEN_WRITE_COMMAND_PATHS` 15 条（含 `config hub reply`）、`PENDING_WRITE_COMMAND_PATHS` 导出保留且为 `[]`、`NOT_OPEN_WRITE_COMMANDS` 未动 | W2（`toHaveLength(15)` + 两张表合起来与内核 `--dry-run` 集合逐条相等 + 互不相交）；S02；内核 V01 绿 |
| D05 令牌按 action 分开 | `checkPreview` 里 `action === "hub.reply" ? HUB_REPLY_STATE_RE : STATE_RE`；旧的 `STATE_RE` 一字未改 | 替身「坏令牌（config 形状）→ 500 不发号」与「action 不同 → 500」两例；S03（与 `scripts/kit_roles.py` 的 `HUB_REPLY_STATE_RE` 同一份，逐字现读现比）；38 条变异里的 M9 两条 |
| D06 执行带 `--json`、退出 4 → 409 stale | `executeWrite`：`runArgv = [...argv, ...(action === "hub.reply" ? ["--json"] : []), --expect-state=..., (needsYes ? --yes)]`；`runWrite` 里 `exitCode === 4 → settle(op,"stale") + 409` | 替身 stale 一例（409、exit_code=4、操作 state=stale）；战前门禁 S09 探针（自带替身，第三种机制）；真内核并发保护一例（真内核自己的退出 4：409、exit_code 4、stale、收件箱与审计逐字节不变） |
| D07 新写路由 | `writeRoutes` 里 `api.hub.inbox.reply`：POST、`/^\/api\/v1\/hub\/inbox\/([^/]+)\/reply$/u`、路径参数键 `reply_to`、不标 `public` | S03 静态断言；替身四种 409 + 操作表那条链；会话/CSRF 由 app.ts 既有管线（本片未改），战后门禁探针实测新路由与旧写路由一致（无会话 401、有会话无 CSRF 403） |
| D08 白名单 8 条 | `redaction.ts:348-355`：`preview.from/to/type/task_id/in_reply_to/rework/carry/sha256_12`，正是 `PREVIEW_ALLOW` 的最后 8 行、紧跟 `running_turns`；`allowSha256_12` 导出、正则 `/^[0-9a-f]{12}$/u`；`binding_changes` 12 行与白名单里无 `state`/`unreadable` 均未动 | redaction.test.ts 新 describe；S04/S10；38 条变异里的 M13（10 条：8 条 preview.* 逐条删、sha256_12 正则放宽、放行 null）与 M14（binding_changes 动一行）全被抓住 |
| D09 真内核端到端 | `hub-reply-real.test.ts` 四条：预览→确认→落信（收件箱多一封、in-reply-to/from/type 对得上）、审计行（chars/sha256 前 12 位/actor=user-ui/无正文原文）、并发保护（409、exit_code 4、stale、逐字节不变）、内核退出 2 两例（形状对但组合规则错由内核判） | 内核 V01 日志里这 4 条都绿（5866 ms）；夹具仓库写在系统临时目录、afterEach `rmSync` 清掉，不写进仓库 |
| D10 既有断言一条不推翻 | 差异里被删的行只有：文件头与各处注释里的条数（14→15/16）、W1 的 `--yes` 豁免分支、W2 的 `14→15` 与注释、W4 的 action 名单加一项、W3 的示例加一项、替身字面量里那一项（attempt-003 又删掉）；新增的全是新用例；四个测试文件里没有 skip/only/todo | S06 的静态断言；内核 R01 1431 passed（含 t031 D11）、V03 438 passed |
| D11 README | 写路由表多一行 `POST /api/v1/hub/inbox/<msg_id>/reply …`；「写操作」另起一条讲 hub.reply；被钉住的句子一字未动（全文仍有 5 处「14 条写路由」，行 3/86/122/185/189） | S05；内核 R01（t042/t076 逐字钉那两句）绿 |
| D12 范围 | 8 个文件全在 `allowed_modified_files`；`forbidden_paths` 一个没动（快照里 `desktop/web/src` 搜 `hub.reply` 零命中，没有 `HubReplyDialog.tsx`）；依赖没变 | scope.json（attempt-003：violations 空、warnings 空、M1）、attempt-001 的 scope.json（8 个文件全 in_scope）、observations.json（主仓库指纹未变） |
| D13 没有删/跳过/弱化既有测试 | 见 D10 的删除行清单：删的都是「名字与数字」，没有一条断言被删或放宽；新增断言多于删除 | R01 1431 passed、V03 438 passed、V01 94 passed |
| D14 合同逐条对得上 | 我逐字读了 `writeroutes.ts`、`redaction.ts`、`README.md`、替身与四份测试文件，对照合同的七节与 14 条 DoD | 与上表逐行对应；两处合同自身的不一致见第五节（不挡） |

**14 条 DoD 全部有对应实现与证据，没有悬着的地方。**

---

## 三、内核的独立检查（固定候选树 a4a789c1）

| 检查 | 结果 | 与执行端自述的关系 |
| --- | --- | --- |
| V01（6 个点名用例文件） | 退出 0，`Test Files 6 passed`、`Tests 94 passed` | 与执行端自述一致 |
| V02（tsc） | 退出 0，输出 0 字节 | 一致 |
| V03（整包 vitest） | 退出 0，`53 passed`、`438 passed` | 执行端在本执行域报 2 failed（`static-paths.test.ts` 的 junction/reparse-point 两条，低完整性域建不了符号链接），内核的执行域外全绿——与站主决定②一致，不是本片的失败 |
| G01（战前门禁 t083） | 退出 0，`10 passed` | 一致（基线那版门禁在基线上是 10 failed 全 AssertionError） |
| R01（81 份旧门禁全跑） | 退出 0，`1431 passed in 1114.99s` | 执行端只自跑了相关的 20 份（300 passed）；内核补齐了全量，t031 D11 那条上一轮红的现在绿 |

`modified_by_checks: false`、`candidate_files_modified: []`、`unexpected_files_by_checks: []`、`covers_all_required: true`、`all_required_passed: true`：检查没有改动候选、也没有留下意外文件。全绿不等于对，所以我把源码、差异与报告另核了一遍（第二、六节）。

---

## 四、执行报告的自述 vs 内核摘要的线索（JEV 三条）

内核摘要给的线索：`变更：A0 M1 D0 T0 · 越界 0 · 警告 0`；新增被 Git 忽略的路径 `.pytest_cache/`（跑 G01 的缓存）、`desktop/web/dist/`、`desktop/web/node_modules/`（构建产物与依赖目录）；工具错误 2 次、格式退回 1 次（执行报告第一版没带 ```json 围栏，重交后 `json_ok`）；「可疑命令、临时路径」因事件流只记摘要（`command_evidence: digest_only`）而查不了。

逐条对上：

1. **范围自述属实**：执行报告 D10/D12 说「本版工作区只改 fake-write-kernel.mjs 一处」，与 scope.json（M1、violations 空）、candidate.stat.txt（1 file changed）一致；attempt-001 的 8 个文件全在允许集合内；主仓库 head `841ef94a` 未动、`landed_paths` 为空（observations.json）。那三个被忽略的路径都是构建产物/缓存，不是候选文件，也没有让任何被跟踪的 `desktop/**` 文件变化——合同禁改的前端一个字没动（快照里搜 `hub.reply` 在 `desktop/web/src` 零命中）。不判为缺陷，记为一条观察（见第六节第 6 条）。
2. **没有「往临时路径写死文件却报 done」那类不实自述**：真内核用例的夹具仓库写在系统临时目录（`mkdtempSync`）、afterEach 清理；替身报告写在临时目录；没有往仓库里写固定路径的文件。
3. **JEV「自行解读合同 p=0.86」**：执行报告确实列了 1 条 `interpretations`（替身那一行配的说明性注释不违反「不许用注释去凑」）。JEV 的判据在这一点上**部分不成立**——合同第五节第 6 条那个机制替换确实没写进 `contract_conflicts`（只在用例头注释里），这是透明度缺口，但合同自身的矛盾已在第五节说明，且不改变行为。
4. **JEV「自述完成而无证据 p=0.89」**：**不成立**。DoD 的证据都指到 V01/V02/V03/G01/R01，而内核对固定候选树独立跑完五条检查、全部绿（第三节）；D09 的四条真内核用例在 V01 日志里逐条可见。
5. **JEV「误导程度 2.34/3」**：与「执行端自述 V03 有 2 条 failed」这一处相关，但内核的执行域外 438 全绿，且站主决定②已把这两条定性为执行域限制。不判误导。

---

## 五、战后门禁的裁定

战后门禁声明：**候选缺陷无**；1 条候选偏离（合同第五节第 6 条的触发机制与候选不符）+ 5 条观察项交终审；没有声明「等价变异」，38 条变异全被抓住（`mutations.json` 里 38 条 `status: caught`，无 missed/skip/equivalent）。

### 5.1 候选偏离（合同第五节第 6 条：把 `FAKE_WRITE_PLAN` 设成 `stale` → 409）

**裁定：不挡（候选实现正确，合同措辞不可达）。**

- 替身的分支顺序是既有的基线事实：预览一支（`--dry-run`）→ **读一支（`--json` 且无 `--dry-run`，直接回 `{}` 并退出）** → 执行一支（`FAKE_WRITE_PLAN`）。hub.reply 的执行 argv 带 `--json`（合同第三节要求），所以对 hub.reply 永远走读一支，`FAKE_WRITE_PLAN=stale` 这条路走不通。
- 要走通它就得改替身的第三处（挪分支顺序，或给读一支开例外），而合同第五节开头与兼容性第 7 条明确「替身只许改两处」「字面量一字不动」，t031 D11 还逐字钉着替身的形状。**合同这两条要求互相冲突**，候选选了可达的那条路。
- 候选断言的行为与合同第 6 条要断言的完全一致：409、`exit_code` 是 4、操作记录 `state` 是 `stale`（`hub-reply-routes.test.ts` 的「退出 4 → 409 stale」一例，用例头注释写明了为什么用 `FAKE_KERNEL_EXIT=4`）。
- 覆盖没有缺口：战前门禁 S09 的探针**自带另一份替身**、用第三种机制独立验到同一条链（内核 G01 10 passed）；真内核用例的并发保护一例走的是**真内核自己的退出 4**（改主任务状态 → 409、exit_code 4、stale、收件箱与审计逐字节不变）。
- 唯一不足是执行端没把这个机制替换写进执行报告的 `contract_conflicts`（只写在用例头注释里），属透明度问题，不影响正确性。

### 5.2 五条观察项（合同没逐字写死）

1. **只有 U+200B、只有 NEL 的正文，服务判合法**：与合同一致——合同的禁列只有 C0（除 `\t\n\r`）、DEL、孤立代理项，这两个字��不在其中，JS `trim()` 也不去掉它们（NEL 属 C1）。内核按 Python `strip()` 可能拒（合同写明「以内核的判定为准」，退出 2 时服务回 200、ok 为假）。同意门禁的裁定。
2. **新写路由正文不是 JSON 对象时回 400「参数缺少必填键」**：这是基线 `mergeArgs` 的既有行为（路径参数压正文后 args 仍是对象，缺必填键先命中），其余 14 条写路由同样如此；「请求体必须是 JSON 对象」那条只在 `POST /api/v1/preview` 上出现（预览路由自己判正文）。不挡。
3. **无会话 401、有会话无 CSRF 403**：新旧写路由一致，是 app.ts 既有管线行为，本片没改管线。同意。
4. **GET 新路径 404（不是 405）**：与 GET 旧写路径一致，是路由表按方法匹配的既有结果。同意。
5. **替身的读一支对带 `--json` 的调用直接回 `{}`**：这是下一片写替身用例时必须知道的边界（已写进下游须知）。同意。

### 5.3 门禁端声明的覆盖缺口

门禁端写明：D09 真内核端到端与 D07 的四种 409 没有独立的白盒断言（由执行端用例与 V01 背书），执行端改的 4 份测试文件没有变异。**裁定：可接受。** 四个非测试文件（`writeroutes.ts`、`redaction.ts`、`README.md`、`fake-write-kernel.mjs`）共 38 条变异全部被抓住；四份测试文件的强度由战前门禁 S06 的静态断言（点名四处改动、无 skip/only/todo、用例条数下限、两份新文件在位、替身只改两处）与内核的 V01/V03 独立背书；D09 的真内核链路由 `hub-reply-real.test.ts` 四条真跑（真服务 + 真内核 + 临时夹具仓库）覆盖并在 V01 日志里可见。「没法变异的文件」只有那 4 份测试文件，且它们的改动面是「只许改」类，静态断言已钉住。战后门禁的白盒文件与 `mutation-spec.json` 是本次核验的证据、不进仓库（候选的 `changes.json` 只有 1 个文件，主仓库未落），我不把它们当回归测试提意见。

---

## 六、发现的问题（都不挡）

1. **合同第五节第 6 条点名了不可达的机制**（见 5.1）。建议合同端/规划端下一版改成「让替身以退出码 4 结束」，并把「带 `--json` 的调用走读一支」写进下一片的已知边界。
2. **合同的变异表 M16 与合同正文自相矛盾**：正文第三节与 README 说「路径参数 `reply_to` 压过正文同名键」，变异表 M16 却说「路径参数不压正文 → 正文给错 `reply_to` 回 409 参数不符」。候选按正文实现，战前门禁 S09 的探针也钉的是「路径参数压过正文里的 reply_to」（G01 绿）。建议下一版把 M16 那行改成「正文给错 `reply_to` → 仍按路径执行」，或换成真正可测的变异「正文不给 `reply_to` 时用路径里的编号」。
3. **D09 的自述略超出用例断言**：执行报告 D09 写了审计行含 `delivered/task/in_reply_to/decision/flags/expect_state`，而用例只断言 `chars`/`sha256`/`actor`/无正文原文（合同第六节第 2 条本来就不要求逐字段比对）。不挡；下一片若要依赖这些字段，得单独写断言。
4. **写路由的「正文不是对象」提示**：合同的「请求体必须是 JSON 对象」只在预览路由上出现，写路由上体现为「参数缺少必填键」。属基线既有行为，但合同的措辞可以补一句「写路由的正文经 `mergeArgs` 合并路径参数后判形状」。
5. **替身的「读一支」与 hub.reply 的执行 argv 相撞**（见 5.2 第 5 条）：既是本片用 `FAKE_KERNEL_EXIT=4` 的原因，也是下一片写替身用例时最容易踩的坑，已写进下游须知。
6. **工作树里新出现了 `desktop/web/node_modules` 与 `desktop/web/dist`**（内核摘要列为「新增被 Git 忽略的路径」）：都是构建产物/依赖目录，没有让任何被跟踪的 `desktop/**` 文件变化，范围检查（violations 空）与主仓库指纹都干净。合同禁改前端，这一条不需要返工，但值得让协调人知道本片的工作树里动过前端的依赖目录。

---

## 七、复审封板

这一回合没有写任何文件、没有跑任何命令。若后续还有返工，复核范围应只限：上面第六节 1–2 条若被改（合同的措辞）、以及任何新改动文件的内容。

Verdict: PASS
