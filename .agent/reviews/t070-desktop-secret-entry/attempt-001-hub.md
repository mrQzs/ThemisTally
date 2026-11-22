# 复审记录：t070-desktop-secret-entry attempt-001（七端信箱 hub）

- 合同：t070-desktop-secret-entry.v1（base 653a0fcadec2ec309bcd61ac9f7d0acb91b25de9）
- 内核 check --fresh：退出码 0；范围违规 0
- 战后门禁：白盒测试退出码 0；变异检查退出码 0
- JEV：一审前 answered；终审前 answered
- 复审者：audit-sonnet（MiniMax-M3.1-Flash，思考档位要求 max、生效 未回报；回合 20261122T175928865196Z-f3b2），终审报告如下

## 终审报告

# T070-7-audit-post 终审报告（审核端）

## 一、结论

**通过**（结论：通过；退回：无；阻塞项：无）。

候选实现忠实于合同：建作业（30 秒）→ 开凭据小窗口 → 1000 毫秒起每 1000 毫秒轮询（15 秒）到终态 → 终态后调一次 `reload?.()` → 那一行的操作格里一句结果短句。D01–D05 全部成立；内核独立检查 V01/V02/G01/R01 全绿；战后门禁 23 条变异全被抓住（missed 0）。没有发现越界改动、弱化或删除既有测试、为过测试写的特判，也没有发现执行端自述不实。

## 二、核对的材料

- 合同 `.agent/plans/t070-desktop-secret-entry.v1.md`（211 行）
- 候选补丁 `.agent/runs/t070-desktop-secret-entry/attempt-001/candidate.patch`（44 KB，6 个文件）、`candidate.stat.txt`、`changes.json`、`scope.json`
- 执行概述 `summary.md`、执行报告 `executor-report.md` / `executor-report.json`、`events-summary.json`
- 内核独立检查记录 `checks/01/checks.json` 与 `checks/01/{V01,V02,G01,R01}.log`
- 战后门禁报告 `.agent/mailbox/tasks/T070-6-gate-post/report.md`、`evidence/mutate-20261122T173910657975Z/{mutations.json,baseline.log}`、`evidence/whitebox-20261122T173909870035Z.{py,log}`
- 一审报告 `.agent/mailbox/tasks/T070-4-audit-pre/report.md`（DoD→测试→断言映射表、误报风险清单）
- JEV 判断 `.agent/mailbox/tasks/T070-6j-jev/report.md`
- 候选源码四件（hostSecrets.ts、secrets-entry.ts、secrets-SecretsView.tsx、SecretsPage.tsx）与两份新包内测试；仓库事实 desktop/web/src/live/{mode,transport,common-readers}.ts、desktop/web/src/shell/{PageFrame,DisabledAction}.tsx、desktop/web/src/components（Button/Tooltip/Table）、desktop/shell/{README.md,preload.js,src/host.js,src/ipc.js}、ts/packages/ui/src/secretentry.ts、tests/test_gate_t010_baseline.py:3185-3191

## 三、候选源码逐条对合同

### 3.1 宿主读取点 `desktop/web/src/live/hostSecrets.ts`（合同 §1）

| 合同要求 | 源码 | 结论 |
| --- | --- | --- |
| 导出 `HostSecretWindowResult` / `hostHasSecretWindow` / `hostOpenSecretWindow`，形状逐字 | 一致（`{ok:true} | {ok:false;reason:string}`） | ✓ |
| 读法照 hostRepos.ts：类型断言取 `window.themisHost`；不 declare global、不 import api、不读 themisShell、不碰 storage | `(window as unknown as { themisHost?: HostBridge | null }).themisHost ?? null`；全文无 declare global / api / themisShell / storage | ✓ |
| 能力判据：`themisHost` 是对象且 `typeof host.openSecretWindow === 'function'`；只判断绝不调用 | `typeof host?.openSecretWindow === 'function'`；无调用点，包内测试断言调用次数 0 | ✓ |
| 宿主不在或成员不是函数 → `{ok:false,reason:'unavailable'}` | `hostBridge()?.openSecretWindow` 取不到函数 → unavailable | ✓ |
| 同步抛错 / promise 拒绝 → `internal` | try/catch 包住同步抛，`Promise.resolve(...).then(read, () => internal)` 收拒绝 | ✓ |
| 回值不是对象、`ok` 非布尔、`ok:false` 而 reason 非非空字符串 → `internal`；`{ok:false,reason 非空串}` 原样透传 | `readSecretWindowResult` 逐条对上（null / 非对象 / ok 非布尔 / reason 空串或非串 → internal） | ✓ |
| 只转交 url、jobId 两个实参，url 在前；永不 reject | `open(url, jobId)`；返回的 Promise 只有 fulfilled 分支 | ✓ |

### 3.2 录入流程 `desktop/web/src/pages/readonly2/secrets-entry.ts`（合同 §2）

- 导出名与形状逐字：`SecretEntryOutcome`（五态 kind + message）、`canStartSecretEntry()`、`runSecretEntry(name, signal?)` ✓
- 只用 `liveClient()` 发请求；对 api.ts 零 import（比合同要求的「只许 import type」更严）✓
- 时限：建作业与取消 `CREATE_TIMEOUT = 30`、查询 `POLL_TIMEOUT = 15`；轮询间隔 `POLL_INTERVAL_MS = 1000` ✓
- 建作业：路径 `'/api/v1/secrets/' + encodeURIComponent(name) + '/entry'`，正文 `{}`（零键）✓；非 201 → 不开窗、不取消，message 走取消息规则 ✓；201 但形状不合 → 能取出非空 `job.id` 时先取消一次再回「录入作业的回应不合法」✓（`readCreateReply` 分别判 job.id 与 url）
- 开窗：`hostOpenSecretWindow(url, job.id)`；`{ok:true}` → 进轮询；`{ok:false,reason}` → 先取消一次（等它回来，结果一概不管）再回「没能打开凭据窗口：」+ 措辞（busy/load-failed/bad-args 逐字，其余原样）；不轮询、不重取清单 ✓
- 取消：`POST '/api/v1/jobs/' + encodeURIComponent(jobId) + '/cancel'`，正文 `{}`，30 秒；结果一概不管（成功与失败两条分支都不改结论）✓
- 轮询：`GET '/api/v1/jobs/' + encodeURIComponent(jobId)`，15 秒；单条 setTimeout 链，第一次在 1000 毫秒之后、之后每 1000 毫秒一次、无次数上限 ✓；非 200 → error + 取消息规则 ✓；200 但 `state` 不是字符串 → 「录入作业的查询回应不合法」✓；四终态判定与文案（已保存 / 已取消 / failed 与 timed_out 取终态信封 messages 第一条、信封不合法或空 → 录入作业失败 / 录入作业超时）✓；请求 reject → 错误对象的 message 原文 ✓
- 取消息规则：七字段合法信封 → messages 第一条；`{job:{envelope}}` 且 envelope 合法 → envelope.messages 第一条；都不是或为空 → `ERROR: 服务返回 HTTP <n>` ✓（建作业侧与查询侧共用同一个 `replyMessage`）
- 停止信号：已 aborted 或收到 abort → `stopped = true` + `clearTimeout`，后续不再发任何请求（每个 `.then` 回调先查 `stopped`），Promise 不兑现（resolve/reject 都没有）✓
- 页面不读 `data.set` / `data.check`，不显示凭据值；一次性地址只用于调宿主 ✓

### 3.3 视图 `secrets-SecretsView.tsx`（合同 §3）

- props 改成 `{ data: SecretsData; reload?: () => Promise<void> }`，可选属性、既有 `<SecretsView data={data} />` 写法照旧可用 ✓（既有 readonly2 测试全绿）
- 四种按钮形态与判定顺序：不能录入或遮蔽 → DisabledAction（variant secondary / size sm / ExternalLinkIcon 14，width 在前）；本行进行中 → Button loading + loadingText「录入中…」；他行进行中 → Button disabled；其余 → Button 可点 ✓
- 提示三选一，逐字：夹具模式 → 「第二阶段接入」（与 DisabledAction 的缺省值相同，夹具优先于遮蔽）、遮蔽 → 「名字是遮蔽占位，不能录入」、真实模式无宿主 → 「当前环境没有凭据窗口能力」✓
- 结果短句：只一行、普通 `<span>`、在操作格里按钮之后、无 class / 无 role / 无内联 style；只在最近一次结束的那一行显示；开始新录入时清掉；超过 40 字在代码里截断加「…」✓（CSS 一字未改，`secrets-styles.css` 未动）
- 卸载时 `AbortController.abort()`；此后不再发请求、不再 setState（abort 后 Promise 不兑现，`.then` 不跑）✓
- 同一时刻只有一个作业：进行中本行 loading、他行 disabled；`startEntry` 另有 `enteringName !== null` 的二次守卫 ✓
- 终态后调一次 `reload?.()`：`outcome.kind !== 'error'` ⟺ 轮询到终态（succeeded/cancelled/failed/timed_out），error 路径（开窗失败、非 201、形状不合法、拿不到回应）不重取 ✓

### 3.4 页面 `SecretsPage.tsx`（合同 §4）与样式（§5）

- children 改成 `(data, reload) => <SecretsView data={data} reload={reload} />`；`load` / `isEmpty` / `refreshLabel` / `title` / `description` / `empty` 一字未动 ✓（diff 只有这一行）
- PageFrame 的 `reload` 语义核对过：`reload()` → `request(true)` → 重跑 `load` 并更新 data，正是合同要的「重取凭据清单」✓
- 样式：不改任何 CSS，不加新类、不写内联 style、不写 role=status ✓

### 3.5 两份新测试（合同 §6）

- `live-host-secrets.test.ts`：7 条 it，覆盖能力判据（宿主不在 / 成员不是函数 / 是函数且调用次数 0）、unavailable、同步抛错、promise 拒绝、回值形状四种（null、ok 非布尔、reason 空串、reason 非字符串）、两个实参的个数与顺序、三个失败词透传 ✓
- `secrets-entry.test.tsx`：28 条 it。流程层覆盖保存成功、四个终态文案、encodeURIComponent、非 201（400 信封 / 503 空 messages / 504 的 `{job}` 正文 / 非信封 502）、拿不到回应、client 为 null、201 形状不合法（两种）、开窗 busy / load-failed / bad-args / 别的词、查询非 200、查询正文不合法、查询拿不到回应、停止信号（开窗后 abort 与一开始就 aborted）；视图层覆盖四种按钮形态与三句提示、遮蔽行、夹具模式、可选 reload、loading 与他行禁用、结果短句（普通 span / 无 class / 无 role / 在按钮之后）、40 字截断、开始新录入清旧结果、开窗失败不轮询不重取、卸载后不再发请求 ✓
- 只用假名字（TEST_ENTRY_NAME 等）与假地址（`http://127.0.0.1:1/` + 32 个 a），没有像凭据的值 ✓

## 四、范围与测试强度（D04 / D05）

- 补丁 stat：6 个文件，A4 M2 D0 T0 —— 新增 hostSecrets.ts / secrets-entry.ts / live-host-secrets.test.ts / secrets-entry.test.tsx，改 secrets-SecretsView.tsx / SecretsPage.tsx，全部在合同的 allowed 集合内 ✓
- forbidden_paths 一条没碰：`desktop/web/src/api.ts`、`live/transport.ts`、`live/mode.ts`、`components/**`、`secrets-styles.css`、`common-readers.ts`、`ts/**`、`desktop/shell/**` 都不在 diff 里 ✓
- 补丁里没有既有测试文件的 diff —— 既有测试一条没删、没改、没弱化；也没有在既有测试里加 skip/only ✓
- 没有把业务逻辑抄进测试：流程层用假 LiveClient 驱动真实现，视图层用 `setLiveClientForTests` + 真渲染 + 真计时器断言 ✓
- 没有为过测试写的特判：四个源文件逐行读过，没有出现测试名、夹具值、探测开关之类的分支 ✓
- V01 实测 1488 passed（基线 1453 + 新增 35），与执行端自述的「35 条」一致 ✓

## 五、执行报告与内核记录的对账

- 内核摘要里的线索逐条对上：`events-summary.json` 的 `suspicious_commands` 空、`temp_path_uses` 空（`temp_path_use_count: 0`）、`outside_worktree_paths` 空、`problems` 空、`ok: true`；被忽略的新增路径只有 `.pytest_cache/` 与 `desktop/web/dist/`（构建产物）。执行端自述「无越界、无临时路径、未删测试」与之一致，**没有自述不实**。
- 执行端 5 条自检命令的退出码被管道掩盖（其 `reported_exit_code` 是推断值）：内核在同一候选树上独立跑了 V01/V02/G01/R01，全过；结论以内核记录为准，执行端的推断值恰好正确，不影响验收。
- 执行端 R01 只跑了 7 份相关门禁，并在 limitations 里写明；内核补跑全量 69 份：1266 passed（1213.995 s，退出 0）→ 这条偏离已被覆盖，不退回执行端。
- 执行端自述的 3 处解读逐条核过：① reload 只在轮询到终态后调 —— 与合同 §3「轮询到终态后调一次 reload?.()」一致（error 路径没到终态）；② 提示三选一的判定顺序（夹具 → 遮蔽 → 无宿主）—— 与合同 §3 列出的顺序一致，也与 t010:3191（夹具模式钉「第二阶段接入」）一致；③ 结果短句是操作格里按钮之后的普通 span —— 与合同「在该行的操作格里、按钮之后」「普通 span」一致。三条都不是「自行解读合同的漏洞」，JEV 的「自行解读合同 p=0.93」这条不成立。
- JEV 的「自述完成而无证据 p=0.83」：D02 的证据栏写「G01」，但 G01 的静态断言并没有钉 `data.set` / `data.check`（一审的 DoD 表里 D02 本来就标着「只能人工审阅」）。结论靠本次源码审阅成立，属措辞偏宽，不是缺证据的实质问题。

## 六、DoD 逐条核对

| DoD | 证据 | 结论 |
| --- | --- | --- |
| D01（真实模式且宿主有 openSecretWindow 时每行 [录入…] 可点；点下去走完建作业 → 开窗 → 轮询到终态 → 重取清单 → 那一行一句结果） | 内核 G01（10 passed，含 S01–S05 与 host/entry/view 三份探针）+ 战后白盒 W01–W06（6 passed）；包内测试：流程层「保存成功」断言 postRaw 恰好一次（路径 `/api/v1/secrets/TEST_ENTRY_NAME/entry`、正文 `{}`、时限 30）、开窗实参 `[FAKE_URL,'job-1']`、999 ms 未查 / 1000 ms 恰查一次（路径 `/api/v1/jobs/job-1`、时限 15）、终态 `{kind:'succeeded',message:'已保存'}`、终态后计时器 0；视图层「点下去」断言本行 aria-busy=true 与「录入中…」、他行 disabled、终态后本行一条普通 span「已保存」（无 class、无 role、在按钮之后）、reload 恰好一次、未到终态不调；本次另逐行核源码，四步顺序与合同 §2/§3 一致 | 成立 |
| D02（页面不读、不存、不显示任何凭据值，也不读作业结果里的 data.set 与 data.check） | 只能人工审阅，本次由审阅确认：secrets-entry.ts 只读 `job.id`、`url`、`state`、`envelope.messages[0]`；`isEnvelope` 只判七字段形状不取 data 内容；全文无 `data.set` / `data.check`（文件头注释提到这两个词是「不读」的说明）；视图只渲染 name / used_by / source 与结果短句；一次性地址只传给 `hostOpenSecretWindow`，不进界面 | 成立（审阅结论，非机械断言） |
| D03（夹具模式、真实模式无宿主、遮蔽占位三种仍是禁用的 [录入…]，提示逐字；既有断言一条不推翻） | 内核 R01 全量 1266 passed（含 t010:3185-3191 夹具模式提示「第二阶段接入」、t010:1612-1629 夹具模式两个禁用的 [录入…]、t014:117 ExternalLinkIcon 14）；包内测试三态逐字核对：夹具 →「第二阶段接入」、真实无宿主 →「当前环境没有凭据窗口能力」、遮蔽 →「名字是遮蔽占位，不能录入」 | 成立 |
| D04（改动都在允许集合内：改 2 个文件、新增 4 个文件） | 补丁 stat 六个文件全在 allowed 集合；scope.json 越界 0；forbidden_paths 一条没碰 | 成立 |
| D05（没有删除、跳过或弱化既有测试） | 补丁里没有既有测试文件的 diff；两份新测试 35 条实打实用例、无 skip/only/todo/xit；V01 1488 passed（1453 + 35） | 成立 |

## 七、战后门禁的核验

- 白盒 `tests/test_gate_t070_whitebox.py`：候选上 6 条用例全绿（baseline.log，退出 0，无 xfail/skip/xpass）；覆盖 hostSecrets 的能力判据与三个收敛点、secrets-entry 的时限常量/三条路径/三条 import/开窗分支/终态文案/取消/abort、视图的四种按钮形态与截断与卸载 abort、SecretsPage 的 children 接线。
- 变异：caught 23 / missed 0 / skipped 0 / error 0；每条 old 与白盒某条断言的针完全重合且在文件里恰好出现一次（count_found 全为 1），替换后该断言必红。合同与门禁端要求打的四个点都打到了：hostSecrets 的能力判据（M01）、secrets-entry 的取消调用（M08）、视图的 reload 调用（M16）、import 接线（M09 / M17）。
- 白盒与变异清单是本次核验用的存档，不进仓库（见第八节第 5 条）。

## 八、发现与意见（都不挡）

1. 轮询侧（非 200）的取消息规则只在建作业侧有包内用例（`{job:{envelope}}` 与「不是信封」两种只在建作业侧验过）；实现两侧共用 `replyMessage`，读代码确认一致，但机械覆盖有缺口——建议在 entry 探针补两例（承接一审第六节第 6 条）。
2. `cancelled` / `failed` / `timed_out` 终态后调 reload 只在 `succeeded` 上被机械验过；实现按 `kind !== 'error'` 覆盖四种终态，读代码确认，建议补一例。
3. `runSecretEntry` 在 Promise 兑现后没有摘掉 abort 监听器；每次录入一个 AbortController、随页面卸载回收，不影响行为，也没到需要改的程度。
4. 执行端 D02 的证据栏写「G01」，比实际证据宽（见第五节）；结论靠审阅成立，不影响验收。
5. 存档提示（给协调人）：`tests/test_gate_t070_whitebox.py` 与工作目录根的 `mutation-spec.json` 是本次核验的产物，不属候选补丁，不应进仓库；`tests/test_gate_t070_baseline.py` 是战前门禁的门禁文件，按一审结论留在仓库里没问题。

## 九、遗留与下一步

- 本片通过，可进入集成。
- 战后白盒钉的是 attempt-001 这份实现的具体写法（时限常量行、三条路径行、三条 import、开窗 r.ok 分支、reload 门控行、判定顺序、卸载 abort、shortResult 截断）；后续合法重构这四个文件时要连 `tests/test_gate_t070_whitebox.py` 一起改。
- 本片唯一只能人工审阅的 DoD 是 D02；以后再动这两个文件时，建议把「不读 data.set / data.check、不把一次性地址渲染进界面」写成静态断言再走。

Verdict: PASS
