# TASK: t111-gate-post-quota-dismissal-g3

## Identity
- plan_version: 6
- repository: ThemisTally
- base_sha: 96dddd097b3f73d447d55c4f160dd9ca2d25984b
- risk_level: high
- authorized_actions: local_edit, local_test
- integration_actions: local_branch, merge
- executor: role:execution
- allow_kernel_self_modify: true

## Goal
在单一主任务 T111 内交付门禁与终审 G3 的四项能力：新建 `ts/packages/hub/src/mutation-quota.ts` 并在 `@themis/hub` 导出，给 `whitebox_mutate` 战后门禁加上按可变异文件数 `M` 与净改动行数 `L` 缩放的动态变异配额、`candidate.patch` Hunk 作用域、必测接线、纯日志噪音拦截与 `equivalent` 双锁（不改 `@themis/dispatcher/mutate` 原生清单协议）；把 `candidate_defects` 升级为规范合同 + 候选源码双原文反查与历史驳回免疫，并在红灯缺陷存在时不再跳过变异，而是派生带 `--deselect` 的临时清单在重活车道跑真实变异杀死矩阵；把 `7-audit-post` 升级为逐条 `defect_rulings` 1:1 裁决，全部驳回且变异矩阵已完成时允许直接判 `通过` 零返工结项（并把驳回项记入免疫表、非阻塞备注随结项信交站主）；扩展 `gate.json`/`audit.json` 与 Broker/Hub 双提取，同步提示词与角色说明，`contract_checks` 战后模式完全豁免。旧入口、旧单测与旧门禁行为保持不变。

## Non-goals
- 不修改 `ts/packages/dispatcher/src/mutate.ts` 的任何协议、字段、退出码语义或锚点算法；`src/mutation-spec.json` 原生格式（`name`/`file`/`old`/`new`/`count`/`expect_missed`/`equivalent`、`command` 与 `commands` 二选一）保持不动，分类元数据一律放 `draft/gate-post.json` 的 `mutation_meta`。
- 不新增独立 Schema 文件，不改 `ts/packages/hub/src/schema.ts`（`SCHEMA_KEYWORDS` 仍恰好 11 个）；只扩展现有 `scripts/hub/schemas/gate.json` 与 `scripts/hub/schemas/audit.json`。
- 不改变 `gate_post_mode === "contract_checks"` 的战后校验路径、提示词与字段要求（`acceptGatePostContractChecks`、`GATE_CONTRACT_CHECKS_EXTRA_OUTPUT`、`self-iterate.test.ts` 的契约用例保持通过）。
- 不修改任何 `tests/test_gate_t*_baseline.py`、`tests/conftest.py`、`scripts/hub/gate_probe.py`、`ts/packages/hub/src/positive.ts`、`ts/packages/hub/src/accept.ts`、`ts/packages/hub/src/positive-mounts.ts`、`ts/packages/hub/src/surface.ts`、`ts/packages/hub/src/normative.ts`、`ts/packages/hub/src/contract.ts`、`ts/packages/hub/src/heavy.ts`。
- 不修改桌面端、Web 页面、外壳、安装器、`desktop/**`、`dist/**`；不手改自动生成文件 `ts/packages/cli/src/embedded-assets.ts`、`ts/packages/quizs-base/src/build-identity.ts`，不重编 `dist/themis.exe`。
- 不新增、升级、删除任何依赖；不改 `ts/package.json`、`ts/bun.lock`；`ts/packages/hub/package.json` 只允许新增 `"./mutation-quota": "./src/mutation-quota.ts"` 一条 `exports`。
- 不新增桶文件（`ts/packages/hub/src/index.ts` 之类），不引入不可见字符，不引入新的第三方包。
- 不提交（`authorized_actions` 只有 `local_edit, local_test`），不推送、不合并、不部署。
- 不修改 `.agent/**`、`AGENTS.md`（及 `CLAUDE.md`，如有）、调度脚本、凭据或 provider 状态；不把门禁测试或 `positive.patch` 写进仓库。

## Repository facts
以下均为在 `base_sha` 上 `fs_read`/`fs_search` 实读核实（行号是当前基线上的位置）。

- 入口与现有符号：
  - `ts/packages/hub/src/gatepost.ts`：主要导出 `GatePostDeps`、`REAL_GATE_POST_DEPS`、`applyCandidate`、`ensureWorktree`、`seedWhitebox`、`acceptGatePost`、`mutantTimeout`、`TEST_FILE_RE`、`unmutatedProblems`、`GATE_SPEC_FILE = "mutation-spec.json"`、`gateSpec`、`impliedGateSpec`、`unchangedMismatches`、`runMutations`、`expectedMissedEverywhere`、`candidateDefects`、`defectMatches`、`defectMatchProblems`、`mutationProblems`。`acceptGatePost`（约 L294–360）在 `result.exit_code === 1 && failed.length && !errored.length && defects.length` 分支只调 `defectMatchProblems`，通过后直接 `gatePost.set("defects", defects)`，**不调用 `runMutations`**；`DEFECT_KEYS = ["test", "contract", "where"]`（约 L553）会让 `candidateDefects` 丢弃任何额外字段；`runMutations`（约 L456–520）次序是 `gateSpec → expectedMissedEverywhere → 写 specPath → unmutatedProblems → mutate --check-anchors → withHeavyLane(mutate --spec specPath --out outDir) → mutationProblems`，并把 `mutate_spec`、`mutate_exit`、`mutate_tail`、`mutate_record`、`mutation_counts`、`equivalent`、`expect_missed` 写进 `ts["gate_post"]`。
  - `ts/packages/hub/src/engine.ts`：
    - `verifyDelivery`（L1334–1354，`4-audit-pre || 7-audit-post` 分支 L1344–1352）在 `结论 === "通过"` 且 `ts.gate_post.defects` 非空时一律拒收：`战后门禁举证了 N 处候选缺陷，不能判通过：成立的退回执行端，不成立（白盒测试误读合同）的退回战后门禁`。
    - `afterDelivery`（L1356–1399）里 `6-gate-post` 且 `defects` 非空时写固定 `内核核验` 文案（含“变异检查没跑（候选是红的）”）；`4-audit-pre || 7-audit-post` 把 `[stage, verdict, target, blockers, at]` 追加进 `ts.audit_history`；`7-audit-post` 还会写 `ts.audit_post.verdict`/`target`（L1398）。
    - **工人交付真实次序（`6-gate-post` 与 `7-audit-post` 的 adapter 都是 `quizs`，走这一条）**：`workerJob`（L983 起）在 `verifyDelivery` 返回 `[]` 后（L1177–1189）依次执行：`stage.status="delivered"` → `fields["内核核验"]="通过"` → `invalidateAfter(ts, suffix)`（L1182）→ `await this.afterDelivery(ts, suffix, fields, output)`（L1183）→ `hub.saveState(current)`（L1188）→ `hub.deliver(...)`（L1189）→ `autoJev(...)`（L1190）。`finishKernelStage`（L1401–1414）只被 `5-exec` 的 dispatcher 路径与 JEV 路径调用，**它不调用 `afterDelivery`**；它在通过时也先调 `invalidateAfter(ts, suffix)`（L1406），5-exec 失败时同样 `invalidateAfter(ts, "5-exec")`（L1409）。`requeue.ts:305` 在 5-exec 崩溃重交时也调 `invalidateAfter(ts, "5-exec")`。
    - **`7-audit-post` 通过后的真实状态生命周期（逐项核对）**：`constants.ts` 的 `STAGE_ORDER` 以 `7-audit-post` 结尾，`DEPENDS["7-audit-post"] = ["6-gate-post", "6j-jev"]`，**没有任何阶段的 `DEPENDS` 含 `"7-audit-post"`**，所以 `dependents("7-audit-post")` 返回 `[]`。`invalidateAfter(ts, "7-audit-post")` 因 `later` 为空而**是空操作**：不清 `gate_post`、不清 `audit_post`、不改任何阶段 `status`/`reworks`。因此 `workerJob` 交付块执行到 `afterDelivery` 时，`ts.gate_post` 仍是交付前那一份（含 `defects`、`deselected_mutations_ok`、`mutate_exec_spec`、`deselect_nodes`、`mutation_counts`、`equivalent`、`expect_missed`、`unmutated`、`whitebox_counts` 等），`afterDelivery` 在原对象上**就地修改**即可，不存在“已清空、要从备份或历史恢复”的情况，也不得新增备份字段。
  - `ts/packages/hub/src/taskstate.ts`：`gateFile(ts, kind)` 返回 `tests/test_gate_<task小写>_<kind>.py`；`gatePostModeOf(ts)` 只认 `"contract_checks"`，其余为 `"whitebox_mutate"`；`invalidateAfter(ts, suffix)` 取 `later = dependents(suffix)`（`DEPENDS` 的下游传递闭包），先把 `later` 里各阶段重置为 `{"status":"idle"}` 并删 `reworks` 对应键，然后按 `later` 判定：
    - `later.includes("6-gate-post")` → `ts.set("gate_post", dict())`。这是 `gate_post` 被清空的**唯一**条件：`suffix` 必须是 `6-gate-post` 的上游（`5-exec`/`4-audit-pre`/`3j-jev`/`3-gate-pre`/`2-contract`/`1-plan`）。现实调用点是执行端交付成功（`engine.ts:1182`）、执行端交付失败（`engine.ts:1406`/`1409`）与崩溃重交（`requeue.ts:305`）对 `5-exec` 的调用。
    - `later.includes("7-audit-post")` → `ts.set("audit_post", dict())`。这在 `suffix === "6-gate-post"`（此时 `later = ["7-audit-post"]`）或更上游重新交付时发生；`6-gate-post` 交付时**不清** `gate_post`，所以 `afterDelivery("6-gate-post")` 仍读得到 `gate_post.defects` 与矩阵结果；`invalidateAfter(ts, "5-exec")` 同时清 `exec`、`gate_post`、`audit_post`，并 pop `jev["6j-jev"]`。
    - `invalidateAfter` **不清** `audit_history`、`dismissed_whitebox_tests`、`advisory_boundary_notes`（任何 suffix 都不动它们）。
    - `guardStart(ts, "6j-jev")` 与 `guardStart(ts, "7-audit-post")` 的 `gatePostDone = ok || defects`，所以“`ok=false` + `defects` 非空”本来就能放行终审，无需改路由；`guard(ts, "通过", "5-exec", …)` 要求 `ts.audit_post.verdict === "通过"` 才允许结项（`taskstate.ts` 约 L341–355）。
    - 结项：`handlePass`（`engine.ts:1524–1544`）→ `deps.finalize`（`land.ts` 的 `recordPass`/integrate）与 `deps.tidyFinished`；`land.ts` 全文不写 `gate_post`/`audit_post`/`audit_history`/`dismissed_whitebox_tests`/`advisory_boundary_notes`，结项只把 `ts.status` 置 `done`，**不清**这些层；结项核验信（发给 `OWNER`）的 `偏离` 栏由 `handlePass` 的 `notes`（`leftover` + `voided`）拼出。
  - `ts/packages/hub/src/normative.ts`：导出 `extractNormativeContract(contractMd)`（剔除 `## Rework`/`## Retry`/`## Tombstone`/`## Gate Compat`/`## 站主决定` 等动态尾节与 Identity 三行动态元数据）、`locateNormalizedSubstring(haystack, needle, minNormalizedChars = 8)`（空白折叠后子串定位，返回 `{ matched, startLine, endLine }`）、`assertNoCodeLeak`。反查一律复用它们，不另写近似匹配。
  - `ts/packages/hub/src/contract.ts`：`contractPaths(hub, ts)` 用 `ts["contract"]["key"]` 拼 `.agent/plans/<key>.md` 与 `.json`；`pytestOutcomes(logPath)` 返回 `[counts, failed, errored]`，`counts` 的键是 pytest 汇总里的词（`passed`、`failed`、`error`→`errors`、`skipped`、`deselected` 等），`failed` 是 `FAILED <nodeid> - …` 里的完整 nodeid。
  - `ts/packages/hub/src/turn.ts`：`readDraftDeliverable` 的 `v2Role === "gate-post"` 分支（约 L745–764）从 `draft/gate-post.json` 只提取 `mutation_spec_file`、`unmutated`、`candidate_defects` 与 `downstream_notes`，无 `mutation_meta`；`auditor` 分支（约 L765–796）从 `draft/review.json` 只取 `conclusion`、`return_to`、`blockers`、`downstream_notes`，不转发 `defect_rulings`。它返回的 `out` 就是 `workerJob` 里 `output` 的顶层（`workerJob` 的 `output = pyItem(turn, "output")`），因此 B9 把 `defect_rulings`/`mutation_meta` 写在 `out` 顶层后，`verifyDelivery`/`afterDelivery` 通过 `output.defect_rulings`/`output.mutation_meta` 读取。
  - `ts/packages/broker/src/adjudicator.ts`：`ROLE_TO_HUB_SCHEMA` 有 `'gate-post': 'gate.json'` 与 `auditor: 'audit.json'`（约 L219–226）；worker 终局校验（约 L4159–4447）有 `planner`/`contractor`/`auditor`/`gate-pre` 四个旁路分支，**没有 `gate-post` 分支**，所以 `draft/gate-post.json` 今天根本不进 `extra`/`payload`；`auditor` 分支（约 L4356–4360）只写 `结论`/`退回`/`阻塞项`；字段错误归因区（约 L4416–4441）只有 `contract-meta.json` 与 `gate-pre.json`。失败返回形如 `{ ok:false, code:"VALIDATION_REJECTED", error:{ message } }`，`t110` 基准用 `error.message.includes("draft/gate-pre.json")` 钉住归因写法。
  - `scripts/hub/schemas/gate.json`：顶层 `additionalProperties: false`、`required: ["letter","report","state"]`；已有 `static_tests`、`dynamic_tests`（`items == {"type":"string","minLength":1}`）、`positive_patch_file`、`mutation_spec_file`、`unmutated`、`candidate_defects`（`required: ["test","contract","where"]`、`additionalProperties: false`）、`gate_pre_status`、`bound_surface_ids`、`signature_gaps`、`downstream_notes`；**无 `mutation_meta`**。
  - `scripts/hub/schemas/audit.json`：顶层 `additionalProperties: false`、`required: ["letter","report","state"]`；`letter` 的 `required` 含 `结论`、`退回`、`阻塞项`；`properties` 只有 `letter`/`report`/`state`，**无 `defect_rulings`**。
  - `ts/packages/hub/src/schema.ts`：`SCHEMA_KEYWORDS` 恰为 11 个（`type`、`properties`、`required`、`additionalProperties`、`enum`、`const`、`items`、`minLength`、`maxLength`、`pattern`、`description`）；没有 `minItems`/`maxItems`/`minimum`/`oneOf`。数组条数与数值上下限必须在 TS 运行层校验。
  - `ts/packages/hub/src/constants.ts`：`ROLE_EXTRA_OUTPUT.gate`（约 L198–199）战后段当前要求 `mutation-spec.json` 与 `draft/gate-post.json` 的 `mutation_spec_file`/`unmutated`/`candidate_defects`（并写“候选不满足合同时可仅交 `candidate_defects`”）；`ROLE_EXTRA_OUTPUT.audit`（L200）要求 `review.json` 的 `conclusion`/`return_to`/`blockers`；`GATE_CONTRACT_CHECKS_EXTRA_OUTPUT`（L202–203）是 `contract_checks` 专用；`OUTPUT_SPECS.audit`（L192）把 `review.json` 的字段逐字写进提示词。
  - `ts/packages/hub/src/prompt.ts`：`gateParts`（约 L799–840）与 `auditParts`（约 L746–810）生成运行时提示词；`auditParts` 中战后缺陷段标题逐字含“有缺陷时不能判通过”，`listed()` 会把 `gate_post.equivalent`/`expect_missed`/`unmutated` 列给终审；`contractParts` 会把 `surface_policy`/`public_surface` 摘要列出。
  - `ts/packages/hub/package.json`：`exports` 有 37 条（含 `./positive-mounts`、`./surface`、`./normative`），**无 `./mutation-quota`**。
  - `scripts/hub/worker.md`：含 `surface_policy`、`public_surface`、`exact_signature`、`## Public surface`、`gate_pre_status`、`BLOCKED_SIGNATURE_GAP`、`bound_surface_ids`、`signature_gaps`、`dod_id`、`normative_quote`、`missing_aspect` 等令牌（`tests/test_gate_t110_baseline.py` 逐字钉住），战后门禁段尚未提动态配额、`mutation_meta`、`--deselect`、`defect_rulings`。
  - 其余相关：`ts/packages/hub/src/runexec.ts`、`ts/packages/hub/src/exec.ts` 的返工阻塞项文本来自 `audit_history[].blockers`（写历史时过滤即可覆盖 `startRework`/`returnedBlockers` 两条路径）；`ts/packages/hub/src/land.ts` 结项不触碰 `gate_post`/`audit_post`/`audit_history`/`dismissed_whitebox_tests`/`advisory_boundary_notes`（见上）。
- 测试与门禁锚点：
  - `ts/packages/contracts/test/mutation-specs.test.ts` 只校验活跃 `ts/mutations/*.ts.json`：每条 `old` 必须在目标文件里恰好出现 `count`（缺省 1）次，活跃清单数必须 `> 150`。可能受本片改动影响的活跃清单集中在 `ts/mutations/hub-*.ts.json`（实读确认 `hub-f.ts.json` 有约 40 条打 `gatepost.ts`、`hub-i1.ts.json`/`hub-i2.ts.json`/`hub-budget-stop.ts.json`/`hub-dirty-landing.ts.json` 打 `engine.ts`、`hub-d1.ts.json`/`hub-d2.ts.json`/`hub-audit-example.ts.json`/`hub-deliver-prompt.ts.json`/`hub-budget-stop.ts.json` 打 `prompt.ts`、`hub-d2.ts.json`/`hub-deliver-turn.ts.json`/`hub-final-schema.ts.json` 打 `turn.ts`、`hub-g1.ts.json`/`hub-g2.ts.json`/`hub-carry-rewrite*.ts.json`/`hub-check-limits.ts.json` 打 `runexec.ts`/`exec.ts`、`hub-a.ts.json`/`base-f.ts.json` 打 `taskstate.ts`、`hub-audit-example.ts.json`/`hub-deliver-prompt.ts.json`/`exec-quizs-f1.ts.json` 打 `constants.ts`）。
  - `tests/test_gate_t109_baseline.py` 钉住：`gate.json["required"] == ["letter","report","state"]`（仅 schema 顶层，`test_gate_t110_baseline.py:100` 同样钉 `contract` 与 `gate` 两个 schema）、`gate.json` 只用 11 关键字、`dynamic_tests["items"] == {"type":"string","minLength":1}`、`package.json["exports"]["./positive-mounts"]`、`positive.ts`/`accept.ts` 的一串令牌、`turnPrompt(hub, ts, "gate-sonnet", "T109-3-gate-pre", …)` 必须包含 `gate_probe`、`run_bun_probe`、`run_node_test_probe`、`make_vitest_pipeline`、`dynamic_tests`、`positive.patch`、`marker_present`、`__STUB__`、`-999`、`assert_case`。
  - `tests/test_gate_t110_baseline.py` 钉住：`contract.json` 与 `gate.json` 的 `required`/`additionalProperties`、`gate_pre_status` 的 `enum`、`bound_surface_ids`/`signature_gaps` 子 schema 只在 11 关键字内、`package.json["exports"]["./surface"]`、`worker.md` 的 11 个 G2 令牌、`constants.ts` 里 `coordinator:` 字符串的令牌、`turnPrompt` 四个角色（contract/gate-pre/audit-pre/coordinator）的令牌集合、`draft/gate-pre.json` 畸形/未知键时 Broker 返回 `VALIDATION_REJECTED` 且 `error.message` 含 `draft/gate-pre.json`（成功用例里 `bound_surface_ids`、`signature_gaps`、`gate_pre_status` 被转进 `extra` 后仍通过 gate schema）。
  - `ts/packages/hub/test/self-iterate.test.ts` 是目前唯一调用 `acceptGatePost` 的包内用例（L576–640），走 `contract_checks` 模式、`candidate_defects` 传空数组；没有任何既有测试钉住 `candidate_defects` 的三字段语义、`变异检查没跑`、`不能判通过`、`draft/gate-post.json` 的 Broker 行为或 `audit.json` 的字段（本回合在 `tests/` 与 `ts/packages/hub/test` 全量检索确认）。
- 工具链与仓库外事实（站主 20261224T135050918024Z-owner-a21f1e 在本机门禁环境 `python -m pytest` 实测核实，作为合同前提）：
  - `pytest --deselect` 对普通函数 nodeid（`test_sample.py::test_plain`）与类方法 nodeid（`test_sample.py::TestCls::test_method`）都精确匹配，退出码 `0`（`4 passed, 1 deselected`）。
  - 精确参数化 nodeid（含连字符与空格的参数化实参，如 `test_sample.py::test_param[x y]`）精确匹配，退出码 `0`（`3 passed, 2 deselected`）。
  - 不带参数后缀的函数名（`test_sample.py::test_param`）匹配该函数**全部**参数化实例，退出码 `0`（`2 passed, 3 deselected`）。
  - 白盒文件全部用例都被 `--deselect` 时 **pytest 退出码为 `5`（`NO_TESTS_COLLECTED`，`5 deselected`）**；而仓库侧 `ts/packages/dispatcher/src/mutate.ts` 要求基线命令退出码为 `0`，非 0 时以 `aborted: "baseline_failed"` 中止变异。因此派生执行清单在“白盒文件没有任何正向绿灯用例”时必须补入 `gateFile(ts, "baseline")` 一并运行；派生清单执行成功只是“这套全绿测试集抓得住全部非等价变异”的证据，不得等同于真实变异通过。
  - Bun 1.4.2 / TypeScript 6.0.3 / `ts/bun.lock` 提交、`ts/node_modules` 不提交：worktree 里各自 `bun install --frozen-lockfile`（`S01`）；`ts/package.json` 的 `typecheck` 是 `tsc -p tsconfig.json`，`test` 是 `bun test --max-concurrency 4`。
- 基线检查：本回合没有 `bash_exec`，合同端未运行任何检查；上面所有仓库事实都是 `fs_read`/`fs_search` 实读结果，pytest 行为取自站主实跑核实。合同检查在基线上的结果由内核在执行前运行并写入基线检查记录，执行端不必动手前另跑整套测试；`G01` 在基线上应失败（T111 的新能力尚未实现，门禁测试由门禁端稍后新增并做成基线提交）。

## Scope
- allowed_modified_files:
  - scripts/hub/schemas/gate.json
  - scripts/hub/schemas/audit.json
  - scripts/hub/worker.md
  - ts/packages/hub/package.json
  - ts/packages/hub/src/gatepost.ts
  - ts/packages/hub/src/engine.ts
  - ts/packages/hub/src/turn.ts
  - ts/packages/hub/src/prompt.ts
  - ts/packages/hub/src/constants.ts
  - ts/packages/broker/src/adjudicator.ts
  - ts/packages/hub/src/runexec.ts
  - ts/packages/hub/src/exec.ts
  - ts/mutations/hub-*.ts.json
  - ts/packages/hub/src/mutation-quota.ts
- allowed_new_files:
  - ts/packages/hub/src/mutation-quota.ts
  - ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts
  - ts/tests/broker/gate-post-schema.test.ts
- allowed_deleted_files: 无
- forbidden_paths:
  - tests/test_gate_t111_*.py
  - tests/test_gate_t*.py
  - tests/conftest.py
  - scripts/hub/gate_probe.py
  - ts/packages/dispatcher/src/mutate.ts
  - ts/packages/hub/src/schema.ts
  - ts/packages/hub/src/contract.ts
  - ts/packages/hub/src/normative.ts
  - ts/packages/hub/src/surface.ts
  - ts/packages/hub/src/positive.ts
  - ts/packages/hub/src/accept.ts
  - ts/packages/hub/src/taskstate.ts
  - ts/packages/cli/src/embedded-assets.ts
  - ts/package.json
  - ts/bun.lock
  - desktop/**
  - dist/**
- dependency_changes: forbidden（`ts/packages/hub/package.json` 在允许修改集合里，只允许新增 `"./mutation-quota": "./src/mutation-quota.ts"` 一条 `exports` 映射，不得改 `dependencies`/`devDependencies`；`ts/package.json` 与 `ts/bun.lock` 不改）
- 始终禁止：本合同、AGENTS.md（及 CLAUDE.md，如有）、.agent/、.agents/、.claude/、.codex/、.pi/、scripts/pi_dispatch.py、scripts/dispatch-pi.sh

## Behavior contract
以下都是已定做法。公开导出的函数名、参数与返回形状以合同 `## Public surface` 节（内核按 `draft/contract-meta.json` 写入）为准；该节没有列入的私有辅助函数、常量与类型由执行端在 `mutation-quota.ts` / `gatepost.ts` / `engine.ts` 内自由设计。`ts/mutations/hub-*.ts.json` 只在所改源码让既有锚点原文失配时同步 `old` 为真实新原文，保持 `name`/`file`/`count` 与变异语义，不删除、不弱化、不新增条目。

### B1 新建 `ts/packages/hub/src/mutation-quota.ts` 与包导出
- 在 `ts/packages/hub/package.json` 的 `exports` 新增 `"./mutation-quota": "./src/mutation-quota.ts"`（只加这一条）；改完在 `ts` 下跑 `bun install --frozen-lockfile` 刷新 `ts/node_modules/.themis-installed`，确认 `git status` 只有该 `package.json` 的 exports 变化。
- 模块从 `@themis/base/pyjson` 引 `PyValue`/`PyDict` 类型与 `loads`（需要时），从 `@themis/base/pyfmt` 引 `pyGet`、`pyIter`、`pyStrValue`、`pyStrip`、`pyTruthy`、`pyLenValue` 等既有取值/迭代助手，从 `@themis/base/pyre`/`pyregex` 选既有正则助手，从 `./normative.ts` 引 `extractNormativeContract`、`locateNormalizedSubstring`，从 `./contract.ts` 引 `contractPaths`，从 `./gatepost.ts` 引 `defectMatches`、`TEST_FILE_RE`（若出现循环导入，把 `TEST_FILE_RE`/`defectMatches` 以“由调用方传入或在本模块内用等价正则/等价判定”的方式解耦，但 `gatepost.ts` 与 `mutation-quota.ts` 之间不得产生运行时循环依赖导致任一模块顶层求值失败；`bun run typecheck` 与全部用例必须通过）。
- 常量（导出与否由执行端定，但取值写死）：`MIN_TOTAL_BASE = 4`、`QUOTA_CAP = 24`、`LINES_PER_QUOTA = 25`、`HUNK_CONTEXT = 3`、`PER_FILE_MIN = 5`、`PER_FILE_MAX = 12`、`PER_FILE_LINES = 20`、`LITERAL_RATIO = 0.25`、`LITERAL_FLOOR = 2`、`EQUIVALENT_HARD_CAP = 2`、`EQUIVALENT_RATIO = 0.15`、`NOISE_OLD_RE = /^(?:console|logger|log)\.(?:debug|info|warn|trace)\s*\(/`、`WIRING_TOKEN_RE = /\b(?:import|export|require)\b/`。

### B2 动态配额、单文件上限与防死锁数学
- `computeMutationQuota(mutatableFileCount, executableLines)`：以整数 `M = Math.max(0, Math.floor(mutatableFileCount))`、`L = Math.max(0, Math.floor(executableLines))` 计算并返回
  - `minTotal = M`；
  - `maxTotal = Math.max(M + 4, Math.min(24, M + 4 + Math.ceil(L / 25)))`。
  - 已核对的定值：`M=0` 任意 `L` → `{minTotal: 0, maxTotal: 4}`；`M=1, L=30` → `{minTotal: 1, maxTotal: 7}`；`M=4, L=200` → `{minTotal: 4, maxTotal: 16}`；`M=30, L=150` → `{minTotal: 30, maxTotal: 34}`。任务书五.1 举例的“1 文件 30 行改动上限 6 条”与任务书自己给的公式不一致，**以公式为准（是 7）**；测试与实现一律按公式断言。
  - 防死锁不变式：对任意 `M ≥ 0` 与 `L ≥ 0`，必有 `maxTotal >= M + 4` 且 `maxTotal >= minTotal`；因此 `unmutatedProblems` 要求的“每个被改动且未进 `unmutated` 的文件至少 1 条变异”（共 `M` 条）永远放得进配额，二者不会互相卡死。
- 单文件上限：`perFileCap = Math.max(5, Math.min(12, 3 + Math.ceil(fileChangedLines / 20)))`，`fileChangedLines` 取该文件在 `candidate.patch` 里计入 `L` 的可执行新增/修改行数（见 B3）；文件不在 patch 统计里时 `fileChangedLines = 0` → 上限 5。
- `M = 0` 边界：当 `changedNonTestFiles.length` 减去有效 `unmutated` 条数为 0（所有改动文件都在 `unmutated` 里说明了）时，配额下限是 0，**配额校验不因“没有变异”本身拒收**；但 `gatepost.ts` 既有的“`mutation-spec.json` 至少要有一条变异”（`gateSpec` 的 `!pyTruthy(pyGet(given, "mutations"))` 与 `mutate.ts` 的 `loadMutationSpec`）保持不变，配额校验不改变它。

### B3 `candidate.patch` 解析（`parseCandidatePatchForQuota`）
- 输入 `patchText` 与 `changedNonTestFiles`（`scope.json` 里 `status != "D"` 且不是 `TEST_FILE_RE` 的路径列表）。先做 CRLF→LF；按行识别 `diff --git`、`new file mode`、`--- /dev/null`、`+++ b/<path>`（或 `--- a/<path>`/`+++ b/<path>` 里的路径）与 `@@ -a,b +c,d @@`（`b`/`d` 缺省为 1）。只统计出现在 `changedNonTestFiles` 里的文件，其余文件（含测试文件）的 hunk 一律忽略。
- 返回：
  - `modifiedRanges: Map<string, Array<[number, number]>>`：每个被跟踪文件在**候选侧**（`+` 侧）的 hunk 行号区间 `[c, c + Math.max(d, 1) - 1]`；同文件多段重叠或相邻（前段结束 + 1 >= 后段开始）时合并成一段，按起始行升序。
  - `executableLines: number`：被跟踪文件中所有 `+` 行里“去掉首尾空白后非空、且不以 `//`、`/*`、`*` 开头”的行数；纯空行、纯注释行、纯删除行不计入。
  - `executableLinesByFile: Map<string, number>`：同上按文件计数；只记录出现过 `+` 行的被跟踪文件（无 `+` 行的文件按 0 处理）。
  - `hasNewFileOrCrossFileWiring: boolean`：为真当且仅当被跟踪文件里存在“新文件”（该文件 diff 块里出现 `new file mode` 或 `--- /dev/null`）或某个被跟踪文件的 `+` 行匹配 `WIRING_TOKEN_RE`（`\b(?:import|export|require)\b`）。
- 稳健性：`patchText` 为空、不是 diff、或解析不出任何 hunk 时，返回 `modifiedRanges` 为空、`executableLines = 0`、`executableLinesByFile` 为空、`hasNewFileOrCrossFileWiring = false`，不抛错。

### B4 配额校验入口 `mutationQuotaProblems(input)`
输入对象 `MutationQuotaInput` 字段：`spec`（原样 `mutation-spec.json` 对象，`PyDict`）、`output`（门禁交的输出，含可选 `mutation_meta`/`unmutated`/`candidate_defects`）、`workspace`（候选 worktree 绝对路径）、`changedNonTestFiles`（同 B3）、`patchText`（`candidate.patch` 全文，读不到写空串）、`unmutatedCount`（有效 `unmutated` 条数：`output.unmutated` 里 `file` 在 `changedNonTestFiles` 中且 `reason` 去掉空白后非空的条目数，同 `file` 重复只算 1 次）。返回问题数组（空数组即通过）。按以下次序检查，每条问题文字以所列子串开头（多条可一并返回，除标注“立即返回”的以外）：
1. `mutation_meta` 对应（仅当 `output.mutation_meta` 是非空数组时）：`mutation_meta` 每项必须是含 `name`/`category`/`equivalent_kind`/`equivalent_guard_file`/`equivalent_guard_quote` 五键的对象；`category` ∈ `WIRING_OR_REGISTRATION`/`BRANCH_OR_BOUNDARY`/`STATE_OR_DATAFLOW`/`LITERAL_OR_CONST`；`equivalent_kind` ∈ `NONE`/`EXHAUSTIVE_NEVER_BRANCH`/`IDEMPOTENT_FAST_PATH`/`DEFENSIVE_UPSTREAM_GUARD`。`mutation_meta` 的 `name` 集合与 `spec.mutations` 的 `name` 集合必须大小相同、双向一一对应、各自无重复；不符时问题以 `mutation_meta 与 mutation_spec 的 name 集合不一致` 开头。键缺失、枚举越界各自给出以 `mutation_meta 第 i 条` 开头的问题。
2. 配额总条数：`N = spec.mutations.length`。`N > maxTotal` → `变异条数 <N> 超过本次动态配额上限 <maxTotal>（M=<M> 个可变异文件、L=<L> 行净改动）；战后变异只打本次新增/修改的逻辑与接线，精挑分支边界与跨模块接线`。`N < minTotal` → `变异条数 <N> 少于可变异文件数 M=<M>：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）`。
3. 单文件上限：同一 `file` 上的变异条数 `> perFileCap` → `文件 <file> 上有 <X> 条变异，超过单文件上限 <cap>`。
4. 纯日志噪音：某条变异的 `old` 去掉首尾空白后匹配 `NOISE_OLD_RE` → `变异 <name> 的 old 是纯日志输出（console/logger/log 的 debug/info/warn/trace）：换成业务分支、返回值或边界条件上的变异`。
5. 必测接线：仅当 B3 的 `hasNewFileOrCrossFileWiring` 为真且 `N > 0` 时要求至少一条接线变异——给了 `mutation_meta` 时要求至少一项 `category === "WIRING_OR_REGISTRATION"`；没给 `mutation_meta` 时要求至少一条变异的 `old` 匹配 `WIRING_TOKEN_RE`；都没有 → `本次候选有新建源码文件或跨模块 import/export/require 接线变更，变异清单里至少要有 1 条 WIRING_OR_REGISTRATION 变异（或在 old 里触及 import/export/require 行）`。
6. `category` 虚标：给了 `mutation_meta` 时，凡 `category === "WIRING_OR_REGISTRATION"` 的项，其对应变异的 `old` 必须匹配 `WIRING_TOKEN_RE`，否则 → `mutation_meta 把 <name> 标成 WIRING_OR_REGISTRATION，但这条变异的 old 里没有 import/export/require 接线锚点（category 虚标）`。反向不强制（`old` 带 `export` 的变异可以标 `BRANCH_OR_BOUNDARY`，只要 Hunk 检查通过）。
7. `candidate.patch` 修改 Hunk 作用域：仅当 `modifiedRanges` 非空时执行。对每条**非接线类**变异（给了 `mutation_meta` 时取 `category !== "WIRING_OR_REGISTRATION"` 的项；没给时取 `old` 不匹配 `WIRING_TOKEN_RE` 的项）：在候选 `workspace` 的目标文件（CRLF→LF）里找出该 `old` 的**全部**出现位置，换算成 `[startLine, endLine]`（1-based，按 `\n` 切行的累计）；一个都找不到时**跳过**（由随后的 `mutate --check-anchors` 报详细 diff）；找到时要求**至少一处**出现区间上下各放宽 `HUNK_CONTEXT = 3` 行后与该文件的 `modifiedRanges` 任一区间相交（即 `startLine - 3 <= rangeEnd && endLine + 3 >= rangeStart`）；全部不相交 → `变异 <name>（<file>:L<start>-L<end>）未落在本次 candidate.patch 修改区间内（也不是跨模块接线变异）：战后变异只打本次新增/修改的逻辑与接线，不要变异未改动的老代码`（多条命中时用第一处的行号）。目标文件读不到时跳过这条（同样留给锚点核对）。
8. `LITERAL_OR_CONST` 占比（仅当给了 `mutation_meta`）：该类条数 `> Math.max(2, Math.floor(N * 0.25))` → `LITERAL_OR_CONST 类别 <X> 条，超过上限 <cap>（max(2, floor(N*0.25))）`。
9. `equivalent` 硬双锁与 meta 一致性（无论有没有 `mutation_meta` 都要做锁 1/锁 2 的条数限制）：
   - 锁 1（同文件已有非等价变异则零等价）：若某 `file` 在 `spec.mutations` 里既有至少 1 条不带非空 `equivalent` 的变异、又有带 `equivalent` 的变异 → `文件 <file> 已有非等价变异满足覆盖要求，严禁在同一文件额外塞入 equivalent 等价变异增加终审负担；请直接删掉该存活变异或改为能被测试杀死的逻辑变异`；同一 `file` 出现 2 条及以上 `equivalent` → `文件 <file> 有 <X> 条 equivalent 变异：同一文件最多 1 条`。
   - 锁 2（全局封顶）：`equivalent` 总条数 `> Math.min(2, Math.max(1, Math.floor(N * 0.15)))` → `全清单 equivalent 变异 <X> 条，超过上限 <cap>（硬上限 2 条）`。
   - 上游守卫反查：给了 `mutation_meta` 且某项 `equivalent_kind === "DEFENSIVE_UPSTREAM_GUARD"` 时，`equivalent_guard_file` 必须是 `workspace` 里可读的相对路径、`equivalent_guard_quote` 去掉首尾空白后至少 6 个字符且 `locateNormalizedSubstring(文件全文, quote, 6).matched === true`；不满足 → `mutation_meta 把 <name> 标成 DEFENSIVE_UPSTREAM_GUARD，但 equivalent_guard_quote 在 <file> 里找不到（归一化后至少 6 个非空白字符）`。
   - meta 一致性（仅当给了 `mutation_meta`）：变异带非空 `equivalent` 而 meta 写 `equivalent_kind === "NONE"` → `mutation_spec 的 <name> 写了 equivalent，但 mutation_meta 标的是 equivalent_kind=NONE`；meta 写 `equivalent_kind !== "NONE"` 而该变异没有非空 `equivalent` → `mutation_meta 的 <name> 写了 equivalent_kind=<kind>，但 mutation_spec 里这条变异没有 equivalent 字段`。

### B5 `candidate_defects` 双原文反查与历史免疫（`validateCandidateDefectsGrounding`）
- 输入：`hub`（只读 `hub.repo`）、`ts`、`workspace`、`defects`（`candidateDefects` 已校验过三字段的条目数组，可能带 `dod_id`/`normative_quote`/`candidate_quote`）。返回问题数组。
- 历史免疫：`dismissed = new Set(pyIter(pyGet(ts, "dismissed_whitebox_tests") ?? []).map(pyStrValue))`。对每条缺陷，若存在 `d` ∈ `dismissed` 使 `defectMatches(defect.test, d)` 为真（完整 nodeid、`Class::test` 或去掉参数后缀的函数名任一相等），→ `白盒用例 <test> 此前已被终审裁定为超出合同未定义边界的越界苛求，请从白盒测试或缺陷举证中移除`。
- 合同正文：`contractPaths(hub, ts)` 给出 `.agent/plans/<key>.md`；文件不存在、读不出或 `ts.contract.key` 不是非空字符串 → 追加 `读不到生效合同（<路径或“无键”>）：candidate_defects 必须反查规范合同原文，先在合同里写明依据`（fail-closed：`defects` 非空就一定拒收，不做“无合同就跳过”的降级）。读到后 `normativeBody = extractNormativeContract(md 全文)`，并从 `## Definition of done` 节按正则 `^\s*-\s*(D\d+)[：:]` 收集 DoD 编号集合（没有该节时集合为空）。
- 逐条缺陷（`i` 从 1 起）检查：
  1. 规范依据：`quote = defect.normative_quote` 去掉首尾空白；为空时回退取 `defect.contract` 去掉首尾空白。`quote` 少于 8 个字符 → `candidate_defects 第 i 条缺 normative_quote（或 contract 不足 8 个字符）：每条缺陷必须给出规范合同正文里的精确原文子串`。否则 `locateNormalizedSubstring(normativeBody, quote, 8)`；`matched !== true` → `candidate_defects 第 i 条（<test>）的规范依据不是规范合同正文的原文子串：<quote 截 60>`。
  2. `dod_id`：给了非空 `dod_id` 而它不在 DoD 编号集合里 → `candidate_defects 第 i 条（<test>）的 dod_id=<id> 不在合同 definition_of_done 里`。
  3. 候选文件：从 `where` 取文件路径——截到第一个“冒号后紧跟数字”的位置之前（`^(.+?):\d+(?:-\d+)?$` 取第 1 组；没有行号就整串），去掉首尾空白后必须是相对 POSIX 路径：不含 `\`、不以 `/` 开头、不含 `..` 段、不带盘符；否则 → `candidate_defects 第 i 条的 where=<where> 不是候选工作区里的相对路径`。读 `workspace/<file>`，读不到 → `candidate_defects 第 i 条（<test>）的 where 指向的候选文件读不到：<file>`。
  4. 候选代码反查：`quote2 = defect.candidate_quote` 去掉首尾空白；少于 6 个字符 → `candidate_defects 第 i 条缺 candidate_quote：必须给出候选代码里的精确原文子串（至少 6 个非空白字符）`；否则 `locateNormalizedSubstring(文件全文, quote2, 6)`，`matched !== true` → `candidate_defects 第 i 条（<test>）的 candidate_quote 在 <file> 里找不到：<quote2 截 60>`。
- 兼容性：`candidate_defects` 的历史三字段（`test`/`contract`/`where`）仍被 `candidateDefects` 接受（后两个字面锚点只在内核反查时要求，Schema 里是可选的）；`candidateDefects` 必须在保留三字段的同时把出现的 `dod_id`/`normative_quote`/`candidate_quote` 去掉首尾空白后原样带出，不得被键白名单截断。

### B6 `--deselect` 派生执行清单（`deriveDeselectedSpec`）
- 输入：`spec`（已含 `mutantTimeout` 注入后的清单对象）、`whiteboxPath`（`gateFile(ts, "whitebox")`）、`deselectNodeIds`（`pytestOutcomes` 得到的 `failed` 完整 nodeid 列表）、`whiteboxPassedCount`（`gate_post.whitebox_counts` 里 `passed` 的数值，缺键或非正数按 0）、`baselinePath`（`gateFile(ts, "baseline")`）。
- 行为（纯函数，不修改入参）：复制 `spec` 顶层；
  - 若 `spec` 有 `commands` 数组：逐条复制命令对象，仅对 `argv` 里**存在与 `whiteboxPath` 逐字相等元素**的命令改写一份新 `argv`；
  - 否则（单条 `command` 数组）：仅当 `argv` 里有 `whiteboxPath` 时改写 `command`；不改 `cwd`/`timeout_seconds`/`mutations`。
  - 改写规则：按 `deselectNodeIds` 原始顺序（相同的去重、保留首次出现）在 `argv` 末尾依次追加两个元素 `"--deselect"` 与 `<nodeid>`；当 `whiteboxPassedCount === 0`（白盒文件没有任何正向绿灯用例，全部红灯用例都被排除后 pytest 会以退出码 5 收场）时，再在 `argv` 末尾追加 `baselinePath`（若 `argv` 里还没有这个元素），保证 mutate 的基线命令退出码为 0。
- `whiteboxPassedCount > 0` 时不得追加 `baselinePath`（避免把大型基准测试文件乘进每条变异）。
- 派生清单只能用于变异的执行；原始 `specPath` 的 `unmutatedProblems`、B4 配额校验与 `mutate --check-anchors` 一律照旧在原始清单上做。

### B7 `gatepost.ts` 接入：战后配额 + 真实 `--deselect` 变异杀死矩阵
- `runMutations` 签名改为 7 参（第 7 参可选）：`runMutations(hub, ts, workspace, stageDir, output, deps, deselectNodes)`；`deps` 缺省 `REAL_GATE_POST_DEPS`，`deselectNodes` 缺省 `[]`，原来 5/6 参的调用（含 `acceptGatePostContractChecks`）仍可编译且行为不变。
- `runMutations` 内部次序（除注明外与现状一致）：`gateSpec` → `impliedGateSpec` → `expectedMissedEverywhere` → 算 `perMutant`/`spec` → 写 `specPath` 并 `gatePost.set("mutate_spec", specPath)` → `unmutatedProblems` → **新增配额校验** → `mutate --check-anchors`（仍在原始 `specPath` 上）→ 写/选执行清单 `execSpecPath` → `withHeavyLane` 跑 `mutate --tree <workspace> --spec <execSpecPath> --out <outDir>` → 读 `outDir/mutations.json` → 写 `mutate_exit`/`mutate_tail`/`mutant_timeout`/`mutate_record`/`mutation_counts`/`equivalent`/`expect_missed` → `mutationProblems`。
  - **配额校验**：读 `runDirOf(ts)/scope.json` 的 `files` 选出 `changedNonTestFiles`（`status != "D"` 且不是 `TEST_FILE_RE`，按 `pySorted` 排序，与 `unmutatedProblems` 的口径一致）；`patchText` 读 `runDirOf(ts)/candidate.patch`（不存在/读不出写空串）；按 B4 规则算 `unmutatedCount`；调用 `mutationQuotaProblems({ spec, output, workspace, changedNonTestFiles, patchText, unmutatedCount })`，非空就 `return`（此时不得写 `deselected_mutations_ok`）。
  - **执行清单**：`deselectNodes` 为空时 `execSpecPath = specPath`、不加任何字段；非空时把 B6 的 `deriveDeselectedSpec(spec, gateFile(ts, "whitebox"), deselectNodes, whiteboxPassedCount, gateFile(ts, "baseline"))` 结果写成 `stageDir/mutation-spec-<stamp>-deselected.json`（`<stamp>` 与原始 `specPath` 同一 `utcCompact()` 取值或另取一次均可，文件名不得与 `specPath` 重名），`execSpecPath` 指向它，并把 `gatePost.set("mutate_exec_spec", relative(execSpecPath, hub.repo))` 与 `gatePost.set("deselect_nodes", [...deselectNodes])` 写入状态。`whiteboxPassedCount` 取 `ts.gate_post.whitebox_counts` 里 `passed` 的整数（缺键或非正数按 0）。
  - **`deselected_mutations_ok`**：只有在 `deselectNodes` 非空、`mutate` 确实跑完（`mutationProblems` 返回空数组，即 `code === 0`、`results` 非空、无漏网、无 idle、无 skipped/error、至少一条 caught）时才 `gatePost.set("deselected_mutations_ok", true)`。锚点失败、基线失败（含全部 deselect 退出码 5 的 `baseline_failed`）、漏网、配额拒收都不得置 true。`mutate` 记录继续写在 `stageDir/evidence/mutate-<stamp>`（终审可读）。
  - 上述 `mutate_exec_spec`/`deselect_nodes`/`deselected_mutations_ok`/`mutation_counts`/`equivalent`/`expect_missed` 都写在同一个 `ts.gate_post` 对象里，7-audit-post 通过时由 B8 只就地删 `defects`/置 `ok`/写 `dismissed_defects`，不得清掉或整体替换这些举证与矩阵结果。
- `acceptGatePost` 红灯分支（`result.exit_code === 1 && !result.timed_out && failed.length && !errored.length && defects.length`）改为：
  1. `problems.push(...defectMatchProblems(defects, failed))`；
  2. `problems` 仍为空时 `problems.push(...validateCandidateDefectsGrounding(hub, ts, workspace, defects))`；
  3. `problems` 仍为空时 `problems.push(...(await runMutations(hub, ts, workspace, stageDir, output, deps, failed)))`；
  4. 仍为空时 `gatePost.set("defects", defects)`。
  - 任一步有问题时**不得**写 `gate_post.defects`（阶段 failed，不得放行终审）；`gatePost.set("ok", !problems.length && !pyTruthy(pyGet(gatePost, "defects")))` 保持原句。
  - 绿灯分支（`exit_code === 0`）仍调 `runMutations`（6 参，不带 deselect），行为与现状一致（但会经过新的配额校验）。`contract_checks` 模式完全走 `acceptGatePostContractChecks`，不进入上述任何分支。
- 变异锚点：`gatepost.ts` 改动尽量小；凡合法改动使 `ts/mutations/hub-*.ts.json`（如 `hub-f.ts.json`）的 `old` 失配，按真实新原文同步，保持 `name`/`file`/`count`，不删不弱化。

### B8 `7-audit-post` 逐条 `defect_rulings`、零返工直通、结项备注与免疫表
- `defectRulingProblems(normativeBody, defects, rulings)`（纯函数）返回问题数组，空数组即通过；检查项与问题文字如下：
  1. `defects` 为空时：`rulings` 为 `null`/缺省或空数组 → 直接通过；`rulings` 是非空数组 → `没有候选缺陷时 defect_rulings 必须省略或写 []`。
  2. `defects` 非空时：`rulings` 不是数组 → `defect_rulings 必须是数组：[{"test", "ruling", "normative_evidence_quote", "note"}]`；长度不等于 `K = defects.length` → `战后门禁举证了 <K> 处候选缺陷，defect_rulings 必须逐条裁定：要求 <K> 条，实际 <X> 条`。
  3. 每条必须是对象，键集合恰为 `test`/`ruling`/`normative_evidence_quote`/`note`（缺 → `defect_rulings 第 i 条缺 <keys>`；多 → `defect_rulings 第 i 条含多余字段 <keys>`）；`test` 与 `normative_evidence_quote` 非空字符串；`ruling` ∈ `CONFIRMED_CONTRACT_BUG`/`DISMISSED_UNDEFINED_BOUNDARY`/`DISMISSED_GATE_TEST_DEFECT`（否则 → `defect_rulings 第 i 条（<test>）的 ruling 只能是 CONFIRMED_CONTRACT_BUG、DISMISSED_UNDEFINED_BOUNDARY、DISMISSED_GATE_TEST_DEFECT`）；`note` 去掉首尾空白后少于 6 个字符 → `defect_rulings 第 i 条的 note 少于 6 个字符`。
  4. `test` 按**多重集合**比较（不要求数组顺序相同）：`defects` 里的每个 `test` 必须恰在 `rulings` 里出现一次，反之亦然；任何缺少/多出/重复 → `defect_rulings 的 test 与 candidate_defects 不一一对应：缺少 <...>、多出 <...>、重复 <...>`（空的那一段省略）。
  5. 原文依据反查：`quote = normative_evidence_quote`；`quote === "ABSENT_IN_NORMATIVE_CONTRACT"` 且 `ruling === "CONFIRMED_CONTRACT_BUG"` → `defect_rulings 第 i 条（<test>）裁了 CONFIRMED_CONTRACT_BUG，却把 normative_evidence_quote 填成 ABSENT_IN_NORMATIVE_CONTRACT：确认缺陷必须拿出合同原文依据`；`quote !== "ABSENT_IN_NORMATIVE_CONTRACT"` 时（三种 ruling 都要）调 `locateNormalizedSubstring(normativeBody, quote, 8)`，`matched !== true` → `defect_rulings 第 i 条（<test>）的 normative_evidence_quote 不是规范合同正文的原文子串：<quote 截 60>`。`DISMISSED_*` 允许 `ABSENT_IN_NORMATIVE_CONTRACT`（合同确实未定义该边界的情形），也允许给出真实合同原文（门禁端测试写错、但合同有明文的情形）。
- `engine.ts` 的 `verifyDelivery`（`7-audit-post`）：
  - `gatePostModeOf(ts) === "contract_checks"` 时**逐字保持旧行为**（`结论 === "通过"` 且 `defects` 非空就返回 `战后门禁举证了 <N> 处候选缺陷，不能判通过：成立的退回执行端，不成立（白盒测试误读合同）的退回战后门禁`），不看 `defect_rulings`。
  - `whitebox_mutate` 模式且 `ts.gate_post.defects` 为空：行为不变（返回 `[]`）。
  - `whitebox_mutate` 模式且 `ts.gate_post.defects` 非空（`K` 条）：先用 `contractPaths(this.hub, ts)[0]` 读合同 md 并 `extractNormativeContract`，读不到 → `读不到生效合同（<path>）：defect_rulings 必须反查规范合同原文`；再取 `output.get("defect_rulings")` 调 `defectRulingProblems`，有问题就原样返回；然后：
    - `结论 === "通过"`：若 `rulings` 里 `ruling === "CONFIRMED_CONTRACT_BUG"` 有 `N > 0` 条 → `defect_rulings 中确认了 <N> 处真实合同缺陷（CONFIRMED_CONTRACT_BUG），结论不能判通过，必须判返工并退回执行端`；若 `ts.gate_post.deselected_mutations_ok` 不是 `true` → `战后门禁未完成 --deselect 变异杀死矩阵核验（gate_post.deselected_mutations_ok 不为 true）：确认缺陷就判返工，或退回战后门禁补跑变异`；若 `fields["阻塞项"]` 去空白后既非空也非 `"无"` → `结论为通过时 阻塞项 必须是“无”`；全部满足则返回 `[]`（放行通过，零返工）。
    - `结论 !== "通过"`（`返工`）：`rulings` 校验通过即返回 `[]`（允许返工）。
- **`7-audit-post` 通过后的真实状态生命周期与保存层**（逐项核对基线代码）：`6-gate-post` 与 `7-audit-post` 的交付都走 `workerJob` 交付块（`engine.ts:1177–1189`），次序是 `stage.status="delivered"` → `fields["内核核验"]="通过"` → `invalidateAfter(ts, suffix)`（L1182）→ `await this.afterDelivery(ts, suffix, fields, output)`（L1183）→ `hub.saveState(current)`（L1188）→ `hub.deliver(...)`（L1189）。（`finishKernelStage` 在 L1401–1414，只被 `5-exec` 与 JEV 路径调用，不调 `afterDelivery`，不用于这两个阶段。）
  - 对 `suffix === "7-audit-post"`：`constants.ts` 的 `DEPENDS` 里没有任何阶段依赖 `7-audit-post`，`dependents("7-audit-post") === []`，所以 `invalidateAfter(ts, "7-audit-post")` **是空操作**：不清 `gate_post`、不清 `audit_post`、不改任何阶段与 `reworks`。`afterDelivery("7-audit-post")` 看到的是交付前那份真实的 `ts.gate_post`（`defects`、`deselected_mutations_ok`、`mutate_exec_spec`、`deselect_nodes`、`mutation_counts`、`equivalent`、`expect_missed`、`unmutated`、`whitebox_counts` 都在），必须在原对象上**就地修改**；不得新增状态备份，也不得把 `ts.gate_post` 整体替换成只含新键的新对象。
  - 各状态分属哪一层、何时被清：
    1. `ts.gate_post`（顶层）：只在 `invalidateAfter` 命中 `later.includes("6-gate-post")` 时被整体清空——即 `suffix` 为 `5-exec` 及更上游（执行端重新交付成功 `engine.ts:1182`、交付失败 `engine.ts:1406`/`1409`、崩溃重交 `requeue.ts:305`，或更上游返工）。`invalidateAfter(ts, "6-gate-post")` 只清 `audit_post`、把 `7-audit-post` 阶段重置为 `idle`，**不清** `gate_post`；因此 `afterDelivery("6-gate-post")` 也读得到 `gate_post.defects` 与 `deselected_mutations_ok`。7-audit-post 通过（以及之后的结项）都不清 `gate_post`：通过时就地删除 `defects` 键、`ok` 置 `true`、写 `dismissed_defects`（`["[<ruling>] <test>：<note>", …]`，按 `output.defect_rulings` 原顺序），并保留已有的 `ran`/`deselected_mutations_ok`/`mutate_exec_spec`/`deselect_nodes`/`mutation_counts`/`equivalent`/`expect_missed`/`unmutated`/`whitebox_counts`/`mutate_spec`/`mutate_record`/`whitebox_file` 等字段；返工时不得删除 `defects`、不得把 `ok` 置真。
    2. `ts.audit_post`（顶层）：沿用既有 L1398 的 `verdict`/`target` 写入（通过时 `verdict === "通过"`，`guard(ts, "通过", "5-exec", …)` 据此放行结项）；它只在 `later.includes("7-audit-post")`（即 `6-gate-post` 或更上游重新交付）时被清空，7-audit-post 通过时不会被清。
    3. `ts.audit_history`（顶层数组，任务级累加，任何 `invalidateAfter` 都不清）：`afterDelivery` 在 `appendTo` 之前算好过滤后的 `blockers` 文本（见下一条）。
    4. `ts.dismissed_whitebox_tests` 与 `ts.advisory_boundary_notes`（顶层，任务级累加器，缺省视为空数组）：任何 `invalidateAfter` 都不清它们（包括 `invalidateAfter(ts, "5-exec")` 清空 `gate_post`/`audit_post` 的那次），只在任务状态新建时为空；因此执行端返工重新交付后，下一轮门禁/终审仍能用免疫表拦住重提的同一白盒用例。
    5. 账本事件 `audit_post.defects_dismissed`：通过且存在 `DISMISSED_*` 项时用 `hub.appendEvent("audit_post.defects_dismissed", [["task", …], ["tests", [<被驳回的 test>…]]])` 写账本（至少 `task` 与 `tests` 两键）；它是事件名，不是写进 `ts.audit_post` 的键。
    6. 结项信 `偏离` 栏：`handlePass`（`engine.ts:1524–1544`）在 `ok` 为真且 `ts["advisory_boundary_notes"]` 非空时追加 `终审已驳回越界白盒苛求并记为非阻塞备注：<用“；”连接的备注全文>`；`handlePass`/`finalize`/`tidyFinished`（`land.ts`）不改写也不清空上面任何一层，结项后 `ts.status === "done"`，已删 `defects`/`ok=true`/`dismissed_defects` 与矩阵字段的 `gate_post`、`audit_post`、`audit_history`、免疫表与备注都留在 `ts` 里。
- `engine.ts` 的 `afterDelivery`：
  - `6-gate-post` 且 `defects` 非空：`deselected_mutations_ok === true` 时 `内核核验` 写为 `通过：门禁端举证了 <N> 处候选缺陷；内核已在 --deselect 排除争议红灯用例后完成真实变异杀死矩阵核验（剩余全绿测试集杀死全部非等价变异，派生清单：<mutate_exec_spec>）；下一步照常开工终审，由终审按 defect_rulings 逐条裁定`；否则保持现有文案（含 `变异检查没跑（候选是红的）`）。
  - `7-audit-post` 且 `whitebox_mutate` 模式、`output.defect_rulings` 是非空数组（只处理非空对象条目）：
    1. **写 `audit_history` 时的阻塞项**（在 `appendTo(ts.audit_history, …)` 之前算好）：`结论 === "返工"` 时，若存在 `CONFIRMED_CONTRACT_BUG` 且 `阻塞项` 文本里还没出现该 `test`，追加一行 `[CONFIRMED_CONTRACT_BUG] <test>：<note>`；若存在 `DISMISSED_*` 项，追加一行 `终审已驳回、免改的越界白盒用例（返工时不要照它们改）：<test1>、<test2>`；追加时用换行 `\n` 接到原 `阻塞项` 之后（原 `阻塞项` 为 `"无"`/空时直接以追加内容为新值）。`结论` 不是 `返工` 时仍写原 `阻塞项` 文本。改完后 `startRework`/`returnedBlockers` 两条路径自然只带确认缺陷与真实阻塞项，无需另改 `runexec.ts`/`exec.ts`（只有因这条链路必需时才能在这两个文件里做最小改动）。
    2. **免疫表与非阻塞备注（无论本次结论是通过还是返工）**：把 `ruling !== "CONFIRMED_CONTRACT_BUG"` 的条目，其 `test` 追加进 `ts["dismissed_whitebox_tests"]`（字符串数组，缺省视为空；已存在的值不重复追加，保留首次出现顺序）；把 `[<ruling>] <test>：<note>` 追加进 `ts["advisory_boundary_notes"]`（同样去重、保留顺序）。
    3. **全部驳回且终审判通过**：`结论 === "通过"` 且存在 `DISMISSED_*` 项时，在未被清空的 `ts.gate_post` 上**就地**删掉 `defects` 键、`ok` 置 `true`、写 `dismissed_defects`（见上“状态生命周期”第 1 项，保留矩阵与举证字段），并用 `hub.appendEvent("audit_post.defects_dismissed", …)` 记事件（见上第 5 项）。`结论 === "返工"` 时不得删 `defects`、不得把 `ok` 置真。
  - `handlePass`：`ok` 为真且 `ts["advisory_boundary_notes"]` 非空时，把 `终审已驳回越界白盒苛求并记为非阻塞备注：<用“；”连接的备注全文>` 追加进结项核验信（发给 `OWNER`）的 `偏离` 栏（与 `leftover`/`voided` 的 `notes` 拼在同一栏）。
- 兼容性：`ts` 缺 `dismissed_whitebox_tests`/`advisory_boundary_notes` 时一律按空数组处理，不报错；`contract_checks` 模式不进入本节的任何新分支。

### B9 Schema 扩展与 Broker/Hub 双提取
- `scripts/hub/schemas/gate.json`（只增不改，关键字仍限于 11 个，不得出现 `minItems`/`maximum`/`oneOf`）：
  - 顶层 `properties` 新增可选 `"mutation_meta"`：`{ "type": "array", "description": "战后：按 name 与工作目录根 mutation-spec.json 中 mutations[].name 一一对应的变异分类与等价守卫定位元数据", "items": { "type": "object", "additionalProperties": false, "required": ["name", "category", "equivalent_kind", "equivalent_guard_file", "equivalent_guard_quote"], "properties": { "name": { "type": "string", "minLength": 1, "maxLength": 160 }, "category": { "type": "string", "enum": ["WIRING_OR_REGISTRATION", "BRANCH_OR_BOUNDARY", "STATE_OR_DATAFLOW", "LITERAL_OR_CONST"] }, "equivalent_kind": { "type": "string", "enum": ["NONE", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD"] }, "equivalent_guard_file": { "type": "string", "maxLength": 240 }, "equivalent_guard_quote": { "type": "string", "maxLength": 300 } } } }`（`equivalent_guard_file`/`equivalent_guard_quote` 允许空字符串，`maxLength` 只限上限）。
  - `candidate_defects.items.properties` 保留现有 `test`/`contract`/`where`，`required` 仍是 `["test", "contract", "where"]`、`additionalProperties` 仍是 `false`，追加三个可选属性：`"dod_id": { "type": "string", "minLength": 1, "maxLength": 64 }`、`"normative_quote": { "type": "string", "minLength": 8, "maxLength": 300 }`、`"candidate_quote": { "type": "string", "minLength": 6, "maxLength": 300 }`。
  - 顶层 `required` 仍是 `["letter","report","state"]`，`additionalProperties` 仍是 `false`；`dynamic_tests` 原样不动。
- `scripts/hub/schemas/audit.json`：顶层 `properties` 新增可选 `"defect_rulings"`：`{ "type": "array", "description": "终审（7-audit-post）：当战后门禁举证了 candidate_defects 时，逐条按 test 给出 1:1 裁定", "items": { "type": "object", "additionalProperties": false, "required": ["test", "ruling", "normative_evidence_quote", "note"], "properties": { "test": { "type": "string", "minLength": 1, "maxLength": 260 }, "ruling": { "type": "string", "enum": ["CONFIRMED_CONTRACT_BUG", "DISMISSED_UNDEFINED_BOUNDARY", "DISMISSED_GATE_TEST_DEFECT"] }, "normative_evidence_quote": { "type": "string", "minLength": 8, "maxLength": 300 }, "note": { "type": "string", "minLength": 6, "maxLength": 240 } } } }`；其余（`required`、`letter` 的必填栏位与 `additionalProperties: false`）不变。
- `ts/packages/broker/src/adjudicator.ts`：
  - 新增 `ctx.manifest.role === 'gate-post'` 分支（放在 `gate-pre` 分支之后、现归因区之前）：`readDraft('gate-post.json')` 非空时依次校验：空串 → 返回 `draft/gate-post.json is empty`；非法 JSON → `draft/gate-post.json is not valid JSON`；非对象 → `draft/gate-post.json must be a JSON object`；未知键 → `draft/gate-post.json: unexpected property "<key>"`；允许键恰为 `mutation_spec_file`、`unmutated`、`candidate_defects`、`mutation_meta`、`downstream_notes`；`downstream_notes` 存在但非字符串 → `draft/gate-post.json: /downstream_notes must be string`；把存在的允许键逐一拷进 `extra`（随后随 `...extra` 进 `payload` 过 gate schema）。
  - `auditor` 分支：写完 `结论`/`退回`/`阻塞项` 后，若 `reviewObj` 含 `defect_rulings`（任意非 undefined 值）则 `extra['defect_rulings'] = reviewObj['defect_rulings']`（让 audit schema 当场校验枚举/必填/长度）。
  - 归因区：`role === 'gate-post'` 且 `readDraft('gate-post.json') !== null` 且错误路径包含 `/mutation_spec_file`、`/unmutated`、`/candidate_defects`、`/mutation_meta`、`/downstream_notes` 任一 → 返回 `draft/gate-post.json: ${err}`；`role === 'auditor'` 且 `readDraft('review.json') !== null` 且错误路径包含 `/defect_rulings` → 返回 `draft/review.json: ${err}`。`contract-meta.json` 与 `gate-pre.json` 的现有归因与行为逐字不变（`t110` 基准钉住）。
- `ts/packages/hub/src/turn.ts`：`gate-post` 分支在现有四个字段之外，若 `draft/gate-post.json` 的 `mutation_meta` 是数组则 `out.set("mutation_meta", …)`；`auditor` 分支在现有字段之外，若 `draft/review.json` 含 `defect_rulings` 则 `out.set("defect_rulings", …)`（为 `null` 时不写）。其余字段与 `readJsonDictOrNull` 的畸形处理不变（畸形 JSON 由 Broker 当场拒收）。
- `scripts/hub/schemas/gate.json` 的 `mutation_meta`/`candidate_defects` 结构约束（数组条数、数值上下限、name 对应、category 虚标、equivalent 双锁）**一律由 B4 在 TS 运行层校验**，schema 不枚举它们。

### B10 提示词、角色说明与兼容性
- `ts/packages/hub/src/constants.ts`：
  - `OUTPUT_SPECS.audit` 的 `draft/review.json` 字段列表里加上 `defect_rulings`（既有令牌全保留）；
  - `ROLE_EXTRA_OUTPUT.gate` 的 whitebox 战后段重写为：动态配额 `[M, max(M+4, min(24, M+4+ceil(L/25)))]` 与单文件上限 `max(5, min(12, 3+ceil(fileChangedLines/20)))`、禁纯 `console/logger/log` 的 `debug/info/warn/trace` 噪音变异、非接线变异必须落在 `candidate.patch` 修改 Hunk（上下 3 行）内、有新建源码文件或跨模块 `import`/`export`/`require` 接线变更时必含至少 1 条 `WIRING_OR_REGISTRATION`、`draft/gate-post.json` 可选 `mutation_meta`（五键与两个枚举逐字列出）、`candidate_defects` 必填 `dod_id`/`normative_quote`/`candidate_quote`、已有非等价变异的文件禁写 `equivalent` 且全局 `equivalent` 最多 2 条、即使交了 `candidate_defects` 也必须在 `tests/test_gate_<t>_whitebox.py` 保留至少 1 条覆盖正常契约路径的正向绿灯用例（内核要 `--deselect` 红镓用例后在剩余全绿测试集上跑真实变异）；保留 `mutation_spec_file`/`unmutated`/`candidate_defects`/`mutation-spec.json`/`equivalent`/`expect_missed` 既有令牌；`GATE_CONTRACT_CHECKS_EXTRA_OUTPUT` 逐字不动；
  - `ROLE_EXTRA_OUTPUT.audit` 追加：输入存在门禁举证的候选缺陷时必须在 `draft/review.json` 填 1:1 的 `defect_rulings`（四字段与三枚举逐字写出）；`CONFIRMED_CONTRACT_BUG` 必须附真实合同原文子串；合同确实未定义该边界时 `normative_evidence_quote` 写 `ABSENT_IN_NORMATIVE_CONTRACT`；全部驳回且无其他阻塞项且 `deselected_mutations_ok` 为真时可直接判 `结论: "通过"` 零返工结项；保留既有 `conclusion`/`return_to`/`blockers`/`下游契约面` 令牌。
- `ts/packages/hub/src/prompt.ts`：
  - `gateParts`（whitebox 的 `6-gate-post`）：加入 `mutation_meta`、`WIRING_OR_REGISTRATION`、`LITERAL_OR_CONST`、`--deselect`、`equivalent`、`candidate_quote`、`normative_quote`、`dod_id`、配额公式片段（至少包含 `max(M+4` 与 `ceil(L/25)`）与“白盒文件至少保留 1 条正向绿灯用例”的要求；保留 `gate_probe`、`run_bun_probe`、`run_node_test_probe`、`make_vitest_pipeline`、`dynamic_tests`、`positive.patch`、`marker_present`、`__STUB__`、`-999`、`assert_case` 等既有令牌；`contract_checks` 模式的 `6-gate-post` 提示逐字不变。
  - `auditParts`：战后缺陷段改为逐条裁定协议（段标题与正文含 `defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`DISMISSED_UNDEFINED_BOUNDARY`、`DISMISSED_GATE_TEST_DEFECT`、`ABSENT_IN_NORMATIVE_CONTRACT`、`deselected_mutations_ok`，并展示 `mutate_exec_spec`、`dismissed_whitebox_tests` 历史与 `advisory_boundary_notes`）；删除 `有缺陷时不能判通过` 这句；保留 `equivalent`/`expect_missed`/`unmutated`/`public_surface`/`bound_surface_ids`/`内部实现细节`/`公开契约面` 等既有令牌。
  - 运行时约定：`turnPrompt(hub, ts, "gate-sonnet", "<task>-6-gate-post", …)`（`whitebox_mutate`、`gate_post` 为空或 `defects` 非空均可）必须包含 `mutation_meta`、`WIRING_OR_REGISTRATION`、`--deselect`、`candidate_quote`、`equivalent`；`turnPrompt(hub, ts, "audit-sonnet", "<task>-7-audit-post", …)` 必须包含 `defect_rulings`、`CONFIRMED_CONTRACT_BUG`、`DISMISSED_UNDEFINED_BOUNDARY`、`DISMISSED_GATE_TEST_DEFECT`、`ABSENT_IN_NORMATIVE_CONTRACT`，且**不含** `有缺陷时不能判通过`。
- `scripts/hub/worker.md`：门禁端战后段与审核端终审段写入与上面一致的规则与全部新令牌（保留 `t110` 基准钉住的全部 G2 令牌）。
- 兼容性：不得删除、跳过或弱化任何既有测试；`t109`/`t110` 基准对 `gate.json`/`audit.json`（`required`、11 关键字、`dynamic_tests` 原形、`gate_pre_status`）、`worker.md`、`constants.ts`（`coordinator:` 字符串）、`turnPrompt` 四角色令牌、Broker `draft/gate-pre.json` 拒收文案的断言全部必须继续通过；`ts/packages/hub/test` 既有 10 个文件与 `ts/tests/broker` 既有 8 个文件必须继续通过；`contract_checks` 模式零改动。

## Steps
1. 只读预检：逐项核对 Repository facts 里的文件与符号（`gatepost.ts` 的 `acceptGatePost`/`runMutations`/`candidateDefects`/`defectMatches`、`engine.ts` 的 `verifyDelivery`/`afterDelivery`/`handlePass`/`workerJob` 交付块、`taskstate.ts` 的 `invalidateAfter`/`dependents`/`guardStart`/`guard`/`gateFile`、`turn.ts` 的 `gate-post`/`auditor` 分支、`adjudicator.ts` 的角色分支与归因区、`gate.json`/`audit.json`、`constants.ts`/`prompt.ts`/`worker.md`、`hub/package.json` 的 `exports`）；发现与合同不符立即停止并在报告里写明文件与行号。
2. 新建 `ts/packages/hub/src/mutation-quota.ts`：按 B2–B6 实现 `computeMutationQuota`、`parseCandidatePatchForQuota`、`mutationQuotaProblems`、`validateCandidateDefectsGrounding`、`defectRulingProblems`、`deriveDeselectedSpec` 与三个类型（`MutationQuota`、`CandidatePatchStats`、`MutationQuotaInput`，字段以合同 `## Public surface` 为准）；全部阈值与正则按 B1 写死；不引入新依赖。
3. 在 `ts/packages/hub/package.json` 的 `exports` 加 `"./mutation-quota": "./src/mutation-quota.ts"`，在 `ts` 下跑 `bun install --frozen-lockfile` 刷新安装戳；确认依赖与锁文件未变。
4. 改 `ts/packages/hub/src/gatepost.ts`：`DEFECT_KEYS` 扩为三必填 + 三可选锚点（保留三字段兼容并透传），`acceptGatePost` 红灯分支按 B7 接上 grounding 与带 `failed` 的 `runMutations`，`runMutations` 加第 7 参并在 `unmutatedProblems` 后接 B4 配额校验、按 B6 派生执行清单、成功后置 `deselected_mutations_ok`/`mutate_exec_spec`/`deselect_nodes`；改动尽量小，不动无关行的缩进与措辞。
5. 改 `ts/packages/hub/src/engine.ts`：`verifyDelivery` 的 `7-audit-post` 分支按 B8 做 `defect_rulings` 1:1 与一致性守卫（`contract_checks` 模式保留旧句）；`afterDelivery` 的 `6-gate-post` 文案按 `deselected_mutations_ok === true` 与否分两种；`afterDelivery` 的 `7-audit-post` 写 `audit_history` 前过滤阻塞项、无论通过或返工都追加免疫表与 `advisory_boundary_notes`、通过时在**未被清空的** `ts.gate_post` 上就地删 `defects`/置 `ok = true`/写 `dismissed_defects`（保留 `ran`/`deselected_mutations_ok`/`mutate_exec_spec`/`deselect_nodes`/`mutation_counts`/`equivalent`/`expect_missed`/`unmutated`/`whitebox_counts`/`mutate_spec`/`mutate_record`/`whitebox_file` 等已有字段）并用 `hub.appendEvent("audit_post.defects_dismissed", …)`（含 `task` 与 `tests`）记事件；`handlePass` 把非阻塞备注写进结项信 `偏离`。**不改 `workerJob` 交付块（L1177–1189）与 `finishKernelStage`（L1401–1414）的调用次序，不改 `invalidateAfter`/`DEPENDS`/`STAGE_ORDER`，不新增状态备份字段，不得从 `audit_history` 或空 `gate_post` “恢复”举证**（`invalidateAfter(ts, "7-audit-post")` 是空操作，`afterDelivery` 读到的就是交付前那份 `ts.gate_post`）。
6. 改 `scripts/hub/schemas/gate.json` 与 `scripts/hub/schemas/audit.json`（按 B9，只用 11 关键字，`required` 与原字段不变）。
7. 改 `ts/packages/broker/src/adjudicator.ts` 与 `ts/packages/hub/src/turn.ts`（按 B9）：新增 `gate-post` 分支、`auditor` 转发 `defect_rulings`、`gate-post`/`auditor` 两类错误归因；不动 `gate-pre` 分支与 `contract-meta.json` 归因。
8. 改 `ts/packages/hub/src/constants.ts`、`ts/packages/hub/src/prompt.ts`、`scripts/hub/worker.md`（按 B10）：加新规则与新令牌、删除 `有缺陷时不能判通过`、保留 `t109`/`t110` 基准与 `contract_checks` 的既有令牌。
9. 新增 `ts/packages/hub/test/gate-post-quota-and-dismissal.test.ts`：直接调真实实现（纯函数不替），至少覆盖：D01 的 4 个定值用例与 M=0；B3 的 CRLF/新文件/纯注释与空行不计 L/无 hunk 降级；B4 的超上限、低于 M、单文件超上限、纯 `console.info` 噪声、Hunk 外非接线（含上下 3 行边界内外各一例）、新建文件缺接线、无 meta 时靠 `old` 接线的兼容路径、meta 名集合不对应、category 虚标、`LITERAL_OR_CONST` 占比、`equivalent` 锁 1/单文件多等价/全局封顶/guard quote 伪造/`equivalent_kind` 矛盾；B5 的伪造 normative_quote 拒、`contract` 回退、伪造 candidate_quote 拒、`dod_id` 不存在拒、`where` 越界拒、无生效合同 fail-closed、`dismissed_whitebox_tests` 命中拒、三字段旧夹具仍过且 `candidateDefects` 透传三锚点（去首尾空白）；B6 的成对追加、只改含白盒路径的命令、不 mutate 入参、`whiteboxPassedCount === 0` 补 `baseline` 且 `> 0` 时不补；B7 的 `acceptGatePost` 红灯分支（伪造 normative_quote 当场拒、真实句子 + `failed` 传入 `runMutations`、`mutate` 未跑完不得置 `deselected_mutations_ok`、配额/锚点/变异失败时既不得写 `gate_post.defects` 也不得置 `deselected_mutations_ok`、重活车道里的真实 `mutate` 边界可用 deps 替身）；B8 的 `defectRulingProblems` 各类拒收与通过；`Engine.verifyDelivery` 直接用例（漏填 rulings 拒、CONFIRMED 与 `通过` 同交拒、全部 `DISMISSED_UNDEFINED_BOUNDARY` + `deselected_mutations_ok = true` + `阻塞项 = 无` 一次放行、`阻塞项` 非“无”拒、`deselected_mutations_ok` 非 true 时通过拒、`contract_checks` 仍按旧句拒）与 `Engine.afterDelivery`/`handlePass` 直接用例（`new Engine(hub, runner, …)` 与可替 deps，对着 `hub-it06.test.ts` 的写法）；**B8/D07 真实路由回归（必须走 `Engine.workerJob`，不得只直调 `afterDelivery`）**：照 `public-surface-gate.test.ts` L930–975 的 harness 写法建临时仓库与 `new Hub(repo)`，用 `newTaskState(...)` 建 `ts` 后设 `status: "active"`、`tier: "L2"`、`gate_post_mode: "whitebox_mutate"`、`contract.key` 指向临时 `.agent/plans/<key>.md`（内含 `## Definition of done` 与规范正文，`extractNormativeContract` 能读出）、`stages["6-gate-post"].status = "delivered"`、`stages["7-audit-post"]` 为 `idle`、`ts.gate_post = { ran: true, ok: false, defects: [<含 test/contract/where/dod_id/normative_quote/candidate_quote 的一条>], deselected_mutations_ok: true, mutate_exec_spec: "…-deselected.json", mutation_counts: {…}, whitebox_counts: { passed: 2, failed: 1 }, mutate_spec: "…/mutation-spec.json" }`、`audit_post: {}`，并在 `hub.inbox("audit-sonnet")` 写一封 `task-id: "<main>-7-audit-post"`、`type: "开工"` 的信；用 `new Engine(hub, fakeRunner, "<main>", { ...REAL_ENGINE_DEPS, applyCandidate: async () => workspace, rolePrompt: () => "role" })` 调 `await engine.workerJob(hub.loadState(), "audit-sonnet", [inPath])`，`fakeRunner.run` 返回的 `output` 与真实 `TurnRunner` 同形（`letter`: `type: "交付"`、`结论: "通过"`、`退回: "无"`、`阻塞项: "无"`、其余字段齐全；`report`；`state`；`defect_rulings` 每条 `ruling: "DISMISSED_UNDEFINED_BOUNDARY"`、`normative_evidence_quote: "ABSENT_IN_NORMATIVE_CONTRACT"`、`note` ≥6 字）；`workerJob` 返回后从 `hub.loadState()` 取 `ts` 断言：`ts.gate_post.ok === true`、`!ts.gate_post.has("defects")`、`dismissed_defects` 逐字为 `["[DISMISSED_UNDEFINED_BOUNDARY] <test>：<note>"]`、`deselected_mutations_ok === true`、`mutate_exec_spec`/`mutation_counts`/`whitebox_counts`/`mutate_spec` 原样保留（证明 `afterDelivery` 在未被清空的 `gate_post` 上就地修改而不是从空对象重建）、`audit_post.verdict === "通过"`、`audit_history` 末条 `stage: "7-audit-post"` 且 `verdict: "通过"`、`dismissed_whitebox_tests` 含该 `test`、`advisory_boundary_notes` 含 `"[DISMISSED_UNDEFINED_BOUNDARY] <test>：<note>"`、账本事件里有 `audit_post.defects_dismissed` 且带 `task` 与 `tests`；再断言 `guard(ts, new Map([["type", "通过"], ["to", "exec-step"], ["task-id", "<main>-5-exec"]]))` 为 `null`（后续路由允许结项）；再以 `deps.finalize: async () => [true, "PASS"]`、`deps.tidyFinished: async () => []` 构造 Engine 并调 `await engine.handlePass(state, new Map([["task-id", "<main>"]]))`，断言发给 `OWNER` 的核验信里 `偏离` 栏含 `终审已驳回越界白盒苛求并记为非阻塞备注：` 与备注全文，且之后 `hub.loadState()` 里 `ts.status === "done"`、`ts.gate_post` 仍有 `ok === true`/无 `defects`/`dismissed_defects`/`deselected_mutations_ok`/`mutate_exec_spec`/`mutation_counts`、`audit_post.verdict === "通过"`、免疫表与备注仍在（结项不清这些层）；同一用例另加返工分支：`fakeRunner` 给 `结论: "返工"`、`退回: "5-exec"`、`阻塞项: "无"`，`defect_rulings` 一条 `CONFIRMED_CONTRACT_BUG`（`normative_evidence_quote` 为规范正文真实子串）+ 一条 `DISMISSED_UNDEFINED_BOUNDARY`（`ABSENT_IN_NORMATIVE_CONTRACT`），`workerJob` 后断言 `audit_history` 末条 `blockers` 含 `[CONFIRMED_CONTRACT_BUG] <test>：<note>` 与 `终审已驳回、免改的越界白盒用例（返工时不要照它们改）：<test>`（原 `阻塞项` 为 `"无"` 时不保留“无”）、`gate_post.defects` 仍在且 `ok` 仍为 falsy、`dismissed_whitebox_tests` 只加被驳回的 `test`、`advisory_boundary_notes` 含两条；随后对同一 `ts` 调 `invalidateAfter(ts, "5-exec")` 断言 `ts.gate_post` 变为空 `Map`，而 `dismissed_whitebox_tests`/`advisory_boundary_notes`/`audit_history` 仍在（下一次 6-gate-post 再次举证同一白盒用例会被 B5 免疫表拒收）；B9 的 schema 断言（新增字段、11 关键字、`required` 不变）与 `mutation_meta`/`defect_rulings` 的 Hub 提取；B8 的 `contract_checks` 零影响（`acceptGatePost` 在 `gate_post_mode: "contract_checks"` 下不要 `whitebox.py`/`mutation-spec.json`/`mutation_meta`，且 `verifyDelivery` 仍按旧句拒 `通过`）；提示词令牌（`turnPrompt` 的两个阶段）。
10. 新增 `ts/tests/broker/gate-post-schema.test.ts`：真的 `BrokerAdjudicator` + `ControlDb`（对着 `t110` 基准的写法）验证：`draft/gate-post.json` 合法（含 `mutation_meta`、三锚点 `candidate_defects`）时 `ok: true` 且 `FINALIZED`，且 Hub 的 `readDraftDeliverable("gate-post", …)` 提取得出同样字段；空/非法 JSON/数组/未知键/错类型均 `VALIDATION_REJECTED` 且 `error.message` 含 `draft/gate-post.json`；角色 `auditor` 的 `draft/review.json` 带合法 `defect_rulings` 时通过并转发进 `extra`，枚举越界/缺 `note` 等被拒且 `error.message` 含 `draft/review.json`。
11. 按实际改动核对并同步 `ts/mutations/hub-*.ts.json` 里失配的 `old`（不改 `name`/`file`/`count`、不删条）；确认未触碰 Scope 之外的文件。
12. 跑 Validation commands 中与改动相关的检查（V01–V04；G01 由验收端跑），记录命令、退出码与输出摘要；确认 `git diff` 只在 Scope 内、无依赖/锁文件变化、`ts/node_modules/.themis-installed` 不进入候选、无临时文件残留。
13. 写执行报告与 state：逐条说明 D01–D12 的证据、偏离（没有就写“无”）、决定与遗留；`contract_conflicts`、`interpretations` 等字段没有内容就写空数组。若一个 attempt 内未完，如实逐条标未完成并写清剩余步骤与已过项，不要弱化测试换绿。

## Setup
- S01：`bun install --frozen-lockfile` · cwd：ts · 超时：900s
<!-- S01 是必需的：内核的 fresh 检查树与战后 post worktree 里都没有 node_modules；漏了这一步 V01–V04 与门禁都会结构性必红。
     装依赖之后不要改 ts/package.json、ts/bun.lock（dependency_changes: forbidden）。 -->

## Validation commands
本合同的 TS 检查用 Bun 1.4.2 的 `bun test`（不是 vitest），已带 `--max-concurrency 4 --timeout 30000`，无需 `--maxWorkers`/`--minWorkers`。必要检查优先直接执行；输出管道必须保留被检查程序的真实失败状态，不能以 tail/echo 的成功退出码作为检查通过证据。需要截短输出时，照抄执行说明“机器合同摘要”里每条检查的“自检照抄”写法。不要把输出写到 `/tmp/v01.txt` 这类固定路径。不要自己做变异检查（故意改坏实现，包括把仓库复制到临时目录去改）：验收端会在固定候选上做。

- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t111_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\d+ passed`
- V01（必要）：`bun run typecheck` · cwd：ts · 超时：600s · 期望退出码：0
- V02（必要）：`bun test --max-concurrency 4 --timeout 30000 packages/hub/test` · cwd：ts · 超时：1200s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V03（必要）：`bun test packages/contracts/test/schemas.test.ts packages/contracts/test/source-hygiene.test.ts packages/contracts/test/mutation-specs.test.ts` · cwd：ts · 超时：600s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`
- V04（必要）：`bun test --max-concurrency 4 --timeout 30000 tests/broker` · cwd：ts · 超时：900s · 期望退出码：0 · 输出须匹配：`(?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)`

## Definition of done
- D01：`computeMutationQuota` 严格按 `[M, max(M+4, min(24, M+4+ceil(L/25)))]` 计算且防死锁不变式成立（M=0 不拒收、M=30 上限 34 >= 30），单文件上限 `max(5, min(12, 3+ceil(fileChangedLines/20)))` 生效，`L` 不计空行/纯注释/删除行，`M=0` 与既有“至少一条变异”协议共存；证据：G01、V02；目的：几百条刷屏变异与“配额卡死 `unmutatedProblems`”两个真实痛点不再发生。
- D02：`parseCandidatePatchForQuota` 与 `mutationQuotaProblems` 把配额外的新建文件/跨模块接线必测、纯日志噪音拦截、非接线变异的 `candidate.patch` 修改 Hunk（±3 行）作用域、`mutation_meta` 与 `spec.mutations` 的 name 集合一一对应、`category` 虚标、`LITERAL_OR_CONST` 占比全部当场拒收，`candidate.patch` 为空/无 hunk 时降级不误拒；证据：G01、V02；目的：战后变异只打本次改动，不再漏测 import 接线。
- D03：`equivalent` 硬双锁生效（同文件已有非等价变异则零等价、单文件最多 1 条、全局 `min(2, max(1, floor(N*0.15)))` 且硬上限 2），`DEFENSIVE_UPSTREAM_GUARD` 的 `equivalent_guard_quote` 用 `locateNormalizedSubstring(..., 6)` 反向核实，meta 与 `equivalent` 字段不得矛盾；证据：G01、V02；目的：终审不再被成片 `equivalent` 举证拖垮。
- D04：`candidate_defects` 双原文反查与历史免疫生效：`normative_quote`（或不足 8 字符时回退 `contract`）在规范合同正文中定位、`dod_id` 存在于合同 DoD、`candidate_quote` 在 `where` 指向的候选文件里定位、`where` 越界与路径不可读被拒、`dismissed_whitebox_tests` 命中被拒、读不到生效合同时 fail-closed；`candidateDefects` 保留三字段兼容并透传三锚点；证据：G01、V02；目的：门禁不能再凭自由文本举证越界苛求。
- D05：有红灯白盒用例时 `acceptGatePost` 不再跳过变异：grounding 通过后把精确失败 nodeid 传进 `runMutations`，只对 `argv` 含本任务白盒文件的 pytest 命令成对追加 `--deselect <nodeid>`，原始清单先过 `unmutatedProblems`/配额/`--check-anchors`，`whiteboxPassedCount === 0` 时补入 `gateFile(ts, "baseline")`、`> 0` 时不补；`deselected_mutations_ok` 只在真实 `mutate` 跑完且 `mutationProblems` 为空时置 true，并归档 `mutate_exec_spec`/`deselect_nodes`；任何失败不写 `gate_post.defects`；证据：G01、V02；目的：取证由“争议用例 + 真实变异杀死矩阵”共同支撑，持久 `--deselect` 真实行为按已核实事实处理（含退出码 5）。
- D06：`defectRulingProblems` 与 `verifyDelivery` 实现 `defect_rulings` 与 `gate_post.defects` 按 `test` 的多重集合 1:1（数量相同、每个 test 恰一次、顺序无关）、四字段与三枚举、原文依据反查与 `CONFIRMED` 禁 `ABSENT_IN_NORMATIVE_CONTRACT`；`CONFIRMED_CONTRACT_BUG` 存在时禁止判通过；全部 `DISMISSED_*` 且 `deselected_mutations_ok === true` 且 `阻塞项 = 无` 时一次放行（`verifyDelivery` 返回 `[]`，随后真实交付块 `invalidateAfter("7-audit-post")`（空操作）后进入 `afterDelivery`）；未跑矩阵或 `阻塞项` 非“无”不得直接通过；`contract_checks` 模式仍按旧句拒；证据：G01、V02；目的：越界缺陷零返工直通且真缺陷绝不放过。
- D07：`afterDelivery`/`handlePass` 在基线真实时序（`workerJob` 交付块先 `invalidateAfter(ts, "7-audit-post")`——因 `dependents("7-audit-post") === []` 是空操作——再 `afterDelivery`，随后 `saveState`）下完成通过后状态生命周期与免疫记录：通过时在未被清空的 `ts.gate_post` 上就地删 `defects`、置 `ok = true`、写 `dismissed_defects`，并保留 `deselected_mutations_ok`/`mutate_exec_spec`/`deselect_nodes`/`mutation_counts`/`equivalent`/`expect_missed`/`unmutated`/`whitebox_counts` 等真实举证与矩阵结果；`audit_post.verdict = "通过"`；`audit_history` 任务级追加；`dismissed_whitebox_tests`（去重）与 `advisory_boundary_notes`（`[<ruling>] <test>：<note>`，去重）无论通过还是返工都追加，且不随任何 `invalidateAfter`（含 `5-exec` 重新交付清空 `gate_post` 的那次）清空；账本记 `audit_post.defects_dismissed` 事件（含 `task` 与 `tests`）；`guard` 放行后 `handlePass` 的结项核验信 `偏离` 栏含 `终审已驳回越界白盒苛求并记为非阻塞备注：` 与备注全文，结项（`finalize`/`tidyFinished`）不改写也不清空上述层、`ts.status = "done"` 后举证与矩阵结果仍在；返工时 `audit_history` 阻塞项含 `[CONFIRMED_CONTRACT_BUG] <test>：<note>` 与 `终审已驳回、免改的越界白盒用例（返工时不要照它们改）：<test…>`，且不删 `defects`、不置 `ok = true`；证据：G01、V02；目的：站主知情、后续门禁不能重提已驳回用例、返工只修真缺陷，且不要求从已清空状态恢复。
- D08：`contract_checks` 战后模式完全豁免：`acceptGatePostContractChecks`、`GATE_CONTRACT_CHECKS_EXTRA_OUTPUT`、该模式的提示词与 `verifyDelivery` 旧句零改动，`contract_checks` 任务不要求 `whitebox.py`/`mutation-spec.json`/`mutation_meta`/`defect_rulings`，`self-iterate.test.ts` 的契约用例保持通过；证据：G01、V02；目的：旧主任务与新主任务的 `contract_checks` 战场不被 G3 规则误伤。
- D09：`gate.json` 增 `mutation_meta` 与 `candidate_defects` 三可选锚点、`audit.json` 增 `defect_rulings`，两文件仍只用 11 关键字且 `required` 不变；Broker 新增 `gate-post` 分支（允许键白名单、未知键/错类型 fail-closed 归因 `draft/gate-post.json`）并在 `auditor` 分支转发 `defect_rulings`（归因 `draft/review.json`）；Hub 的 `turn.ts` 同步提取 `mutation_meta` 与 `defect_rulings`；`t109`/`t110` 基准钉住的 schema、`worker.md`、`constants.ts`、`turnPrompt`、`draft/gate-pre.json` 归因全部不变；证据：G01、V02、V04；目的：新旁路字段真正到达内核且畸形数据在第一道边界被拒。
- D10：`scripts/hub/worker.md`、`ROLE_EXTRA_OUTPUT.gate`/`audit`、`OUTPUT_SPECS.audit`、`prompt.ts` 的 `gateParts`/`auditParts` 同步新协议（配额公式、`mutation_meta`、`--deselect`、红绿灯夹具要求、`defect_rulings` 三枚举与 `ABSENT_IN_NORMATIVE_CONTRACT`、零返工结项），删掉 `有缺陷时不能判通过`，保留全部既有令牌（含 `t109` 的探针令牌与 `t110` 的 G2 令牌）；证据：G01、V02；目的：后续门禁端与终审端实际按新协议交差。
- D11：新增的 hub 与 broker 测试覆盖 D01–D10 的正反例，`bun run typecheck` 与 V02/V03/V04 全部退出 0；`ts/mutations/hub-*.ts.json` 失配锚点按真实新原文同步，`mutation-specs.test.ts`、`schemas.test.ts`、`source-hygiene.test.ts` 全绿；证据：V01、V02、V03、V04；目的：新协议被真实实现的行为锁住而不是只靠文字描述。
- D12：所有改动与新增严格落在 Scope 允许集合内；无依赖/锁文件变化；未修改任何 `tests/test_gate_t*_baseline.py`、`tests/conftest.py`、`mutate.ts`、`schema.ts`、`desktop/**`、`dist/**`、`embedded-assets.ts`；无临时文件或调试产物残留；没有删除、跳过或弱化既有测试；证据：scope、review；目的：候选可安全集成且不越界。

## Stop conditions
- 基线、接口、符号或文件与 Repository facts 不符（含 `gatepost.ts`/`engine.ts`/`taskstate.ts`/`constants.ts` 的 `DEPENDS`/`STAGE_ORDER` 与 `invalidateAfter` 清理行为/`turn.ts`/`adjudicator.ts`/`gate.json`/`audit.json`/`constants.ts`/`prompt.ts`/`worker.md`/`hub/package.json` 的形状与描述不一致）。
- 必须修改允许范围之外的文件才能继续（例如需要改 `mutate.ts`、`schema.ts`、`taskstate.ts`、旧门禁基准测试或 `tests/` 下的 Python 文件）。
- 需要新增或升级依赖、改 `ts/package.json` 或 `ts/bun.lock`、重建 `dist/`、手改 `embedded-assets.ts`、推送或合并。
- 验收要求互相冲突，或出现合同没有定义的业务行为（例如 `gate.json` 现有 `required`/`dynamic_tests` 约束无法与 `t109`/`t110` 基准同时满足）。
- 实测 pytest `--deselect` 行为与 Repository facts 里站主核实结果冲突，导致派生清单规则无法按合同实现。
- 达到单轮时限。

## Budget
- max_attempts_total: 10（按 task-id 汇总，包括返工版本；本任务为单片完整交付，多个 attempt 间可沿用内核既有的 `rework_chain`/`carry` 增量接续）
- max_wall_seconds_per_attempt: 2400
- max_wall_seconds_total: 24000
- cost_budget: tracking-only
- 强制方：调度器强制次数与墙钟；费用只统计（Pi 没有费用或轮次上限参数）
- 时间分配：只读预检 4 分钟、配额与 Schema 模块 10 分钟、`--deselect` 真变异与终审接入 10 分钟、提示词与新增测试 11 分钟、必要检查与报告 5 分钟；总计不超过单轮时限。

## Report back
- 最后一条消息必须是执行报告：逐项说明 D01–D12，列出自检命令与结果、遗留问题与阻塞原因，末尾附上执行说明规定的 JSON 代码块；`contract_conflicts`、`interpretations` 等字段没有内容就写空数组，没有偏离写“无”。
- 自检结果是自述；最终是否通过由验收端决定。

## Forbidden
- 不修改本合同、调度脚本、代理规则或权限配置。
- 不删除、跳过或弱化测试来获得通过；不修改任何既有 `test_*.py`、`tests/test_gate_t*_baseline.py`、`ts/packages/hub/test` 既有用例或 `ts/tests/broker` 既有用例。
- 不提交（除非 authorized_actions 含 local_commit）；不推送、合并或部署。
- 不更换模型或提供商，不调用未授权的外部服务，不读取或输出凭据。
- 不在 `mutation-spec.json` 里写 `mutation_meta`/`category` 等分类字段（分类元数据只进 `draft/gate-post.json`）；不把派生执行清单当成真实变异通过证据。

## Public surface

- surface_policy: FROZEN_PUBLIC_SURFACE
- PS-1 [EXPORT_SYMBOL] `ts/packages/hub/src/mutation-quota.ts`：`export function computeMutationQuota(mutatableFileCount: number, executableLines: number): MutationQuota`
- PS-2 [EXPORT_SYMBOL] `ts/packages/hub/src/mutation-quota.ts`：`export function parseCandidatePatchForQuota(patchText: string, changedNonTestFiles: readonly string[]): CandidatePatchStats`
- PS-3 [EXPORT_SYMBOL] `ts/packages/hub/src/mutation-quota.ts`：`export function mutationQuotaProblems(input: MutationQuotaInput): string[]`
- PS-4 [EXPORT_SYMBOL] `ts/packages/hub/src/mutation-quota.ts`：`export function validateCandidateDefectsGrounding(hub: Hub, ts: PyDict, workspace: string, defects: readonly PyDict[]): string[]`
- PS-5 [EXPORT_SYMBOL] `ts/packages/hub/src/mutation-quota.ts`：`export function defectRulingProblems(normativeBody: string, defects: readonly PyDict[], rulings: PyValue): string[]`
- PS-6 [EXPORT_SYMBOL] `ts/packages/hub/src/mutation-quota.ts`：`export function deriveDeselectedSpec(spec: PyDict, whiteboxPath: string, deselectNodeIds: readonly string[], whiteboxPassedCount: number, baselinePath: string): PyDict`
- PS-7 [TYPE_SHAPE] `ts/packages/hub/src/mutation-quota.ts`：`export interface MutationQuota { minTotal: number, maxTotal: number }`
- PS-8 [TYPE_SHAPE] `ts/packages/hub/src/mutation-quota.ts`：`export interface CandidatePatchStats { executableLines: number, executableLinesByFile: Map<string, number>, hasNewFileOrCrossFileWiring: boolean, modifiedRanges: Map<string, Array<[number, number]>> }`
- PS-9 [TYPE_SHAPE] `ts/packages/hub/src/mutation-quota.ts`：`export interface MutationQuotaInput { spec: PyValue, output: PyValue, workspace: string, changedNonTestFiles: readonly string[], patchText: string, unmutatedCount: number }`
- PS-10 [EXPORT_SYMBOL] `ts/packages/hub/src/gatepost.ts`：`export function runMutations(hub: Hub, ts: PyDict, workspace: string, stageDir: string, output: PyValue, deps: GatePostDeps, deselectNodes: readonly string[]): Promise<string[]>`

## 站主决定（内核附原文）

规划阶段站主对提问的答复原文，由内核附上，供执行端、门禁端、审核端对照。合同正文没写明的细节以这里为准；与合同正文冲突时写进执行报告的 contract_conflicts，不要自选一种。

站主来信 20261224T135050918024Z-owner-a21f1e：

> ### 1. 外部事实核实结果（`--facts-checked`）
>
> 已在本机门禁环境用 `python -m pytest` 实测验证 `pytest --deselect` 精确行为：
> - 普通函数：`--deselect test_sample.py::test_plain` → 退出码 `0`（`4 passed, 1 deselected`）。
> - 类方法：`--deselect test_sample.py::TestCls::test_method` → 退出码 `0`（`4 passed, 1 deselected`）。
> - 精确参数化 nodeid：`--deselect test_sample.py::test_param[a] --deselect "test_sample.py::test_param[x y]"` → 退出码 `0`（`3 passed, 2 deselected`），含连字符与空格的参数化 nodeid 均可精确匹配。
> - 不带参数后缀的函数名：`--deselect test_sample.py::test_param` → 退出码 `0`（`2 passed, 3 deselected`），匹配该函数的全部参数化实例。
> - 白盒文件全部用例均被 `--deselect` 时：**退出码 `5`**（`5 deselected`，`NO_TESTS_COLLECTED`），确认 `mutate.ts` 基线命令要求退出码 `0` 会中止变异；因此派生执行清单在全部白盒用例都被 deselect 时必须补入 `gateFile(ts, "baseline")` 一并运行（或要求白盒文件保留至少 1 条正向绿灯用例）。
>
> ### 2. 站主拍板：单片完整合同交付，直接开工 `2-contract`
>
> 不同意拆为三个中间合同里程碑；**维持单片 `T111` 单一完整合同交付全部 G3 四项能力**（总预算不变：`max_attempts_total: 10`，单次 `2400s`，总预算 `24000s`）：
> - `@themis/hub` 单任务以一份完整合同与全量战前门禁 `oracle` 验收；执行端无需在 1 次 attempt 内完成全部改动，可依赖内核既有的 `rework_chain`（`carry`）在最多 10 次 attempt 间按“配额与 Schema → `--deselect` 真变异 → 终审直通与全量回归”增量接续完成（当前基线 `bc917c11` 已修复 P2 收敛窗口问题）。
> - 请立即开工 `contract-glm`（`T111-2-contract`），并在 `draft/contract-meta.json` 显式声明 `surface_policy: "FROZEN_PUBLIC_SURFACE"` 与 `public_surface` 冻结 `ts/packages/hub/src/mutation-quota.ts` 及新增导出签名，且将实测的 `pytest --deselect` 规则写入合同。

## Rework（返工第 1 轮，内核追加）

- 基线 `61dbe71fce7032624d7ceb4ed93e97567cc54cc6` 是 attempt-001 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 未产出执行信封，退出码 {rc}: {tail}")
        
            entered = bool(envelope.get("entered", False))
            kind = str(envelope.get("kind", ""))
            err_name = str(envelope.get("errName", ""))
            err_code = str(envelope.get("errCode", ""))
        
            if rc == 0 and entered and kind == "ok" and not err_name and not err_code:
                return output if PROBE_ENVELOPE_RAN in output else f"{output}\n{PROBE_ENVELOPE_RAN}"
        
            if entered and (err_name == "AssertionError" or err_code == "ERR_ASSERTION"):
                raise AssertionError(f"{TAG_BEHAVIORAL_FAIL} {PROBE_ENVELOPE_RAN}\n{tail}")
        
    >       raise GateProbeShortCircuitError(
                f"{TAG_SHORT_CIRCUIT} run_bun_probe 短路（entered={entered}, kind={kind}, err={err_name}/{err_code}, rc={rc}）: {tail}"
            )
    E       gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    E       __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    
    scripts\hub\gate_probe.py:607: GateProbeShortCircuitError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_formula_and_patch_parsing - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_problems_enforce_totals_hunks_wiring_and_noise - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_equivalent_and_meta_guards - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_candidate_defect_grounding_and_immunity - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_deselect_spec_derivation_is_immutable_and_targeted - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_defect_rulings_are_one_to_one_and_grounded - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_runtime_protocol_tokens_reach_role_documents - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_audit_post_worker_job_preserves_dismissal_evidence_and_matrix - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_run_mutations_uses_deselected_exec_spec_and_archives_result - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=False, kind=uncaught, err=SyntaxError/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":false,"kind":"uncaught","errName":"SyntaxError","errCode":"","msg":"Export named 'pyStrip' not found in module 'C:\\Code\\.tt-worktrees\\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\\ts\\packages\\base\\src\\pyfmt.ts'."}
    9 failed, 2 passed in 1.76s

- V01：退出码 2 ≠ 期望 0

    packages/hub/src/engine.ts(38,10): error TS2305: Module '"./mutation-quota.ts"' has no exported member 'defectRulingProblems'.
    packages/hub/src/engine.ts(1352,40): error TS2304: Cannot find name 'gatePostModeOf'.
    packages/hub/src/mutation-quota.ts(5,37): error TS2305: Module '"@themis/base/pyfmt"' has no exported member 'pyStrip'.
    packages/hub/src/mutation-quota.ts(187,67): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/mutation-quota.ts(446,23): error TS2552: Cannot find name 'pyItem'. Did you mean 'pyIter'?
    packages/hub/src/mutation-quota.ts(506,41): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, PyValue]> | null | undefined): Map<string, PyValue>', gave the following error.
        Argument of type '[PyKey, PyValue][]' is not assignable to parameter of type 'Iterable<readonly [string, PyValue]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[PyKey, PyValue], undefined>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[PyKey, PyValue]>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[PyKey, PyValue]>' is not assignable to type 'IteratorYieldResult<readonly [string, PyValue]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[PyKey, PyValue]' is not assignable to type 'readonly [string, PyValue]'.
                    Type at position 0 in source is not compatible with type at position 0 in target.
                      Type 'PyKey' is not assignable to type 'string'.
                        Type 'null' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, PyValue])[] | null | undefined): Map<string, PyValue>', gave the following error.
        Argument of type '[PyKey, PyValue][]' is not assignable to parameter of type 'readonly (readonly [string, PyValue])[]'.
          Type '[PyKey, PyValue]' is not assignable to type 'readonly [string, PyValue]'.
            Type at position 0 in source is not compatible with type at position 0 in target.
              Type 'PyKey' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.
    packages/hub/src/mutation-quota.ts(531,47): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, PyValue]> | null | undefined): Map<string, PyValue>', gave the following error.
        Argument of type '[PyKey, PyValue][]' is not assignable to parameter of type 'Iterable<readonly [string, PyValue]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[PyKey, PyValue], undefined>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[PyKey, PyValue]>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[PyKey, PyValue]>' is not assignable to type 'IteratorYieldResult<readonly [string, PyValue]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[PyKey, PyValue]' is not assignable to type 'readonly [string, PyValue]'.
                    Type at position 0 in source is not compatible with type at position 0 in target.
                      Type 'PyKey' is not assignable to type 'string'.
                        Type 'null' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, PyValue])[] | null | undefined): Map<string, PyValue>', gave the following error.
        Argument of type '[PyKey, PyValue][]' is not assignable to parameter of type 'readonly (readonly [string, PyValue])[]'.
          Type '[PyKey, PyValue]' is not assignable to type 'readonly [string, PyValue]'.
            Type at position 0 in source is not compatible with type at position 0 in target.
              Type 'PyKey' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.

- V02：退出码 1 ≠ 期望 0; 输出未匹配 (?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)

    SyntaxError: Export named 'pyStrip' not found in module 'C:\Code\.tt-worktrees\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\ts\packages\base\src\pyfmt.ts'.
    -------------------------------
    
    
    packages\hub\test\single-model-reuse.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    SyntaxError: Export named 'pyStrip' not found in module 'C:\Code\.tt-worktrees\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\ts\packages\base\src\pyfmt.ts'.
    -------------------------------
    
    
    packages\hub\test\station-ballot.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    SyntaxError: Export named 'pyStrip' not found in module 'C:\Code\.tt-worktrees\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\ts\packages\base\src\pyfmt.ts'.
    -------------------------------
    
    
    packages\hub\test\tombstone-reset.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    SyntaxError: Export named 'pyStrip' not found in module 'C:\Code\.tt-worktrees\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\ts\packages\base\src\pyfmt.ts'.
    -------------------------------
    
    
    packages\hub\test\turn-policy.test.ts:
    
    # Unhandled error between tests
    -------------------------------
    SyntaxError: Export named 'pyStrip' not found in module 'C:\Code\.tt-worktrees\ThemisTally-t111-gate-post-quota-dis-a001-verify-fz8_l8s_\ts\packages\base\src\pyfmt.ts'.
    -------------------------------
    
    
     0 pass
     10 fail
     10 errors
    Ran 10 tests across 10 files. [137.00ms]

- 另有 2 条检查没过，日志从略。

## Rework（返工第 2 轮，内核追加）

- 基线 `b8089b7b652e9027131b84211c03689a2b70fe98` 是 attempt-002 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过；上一轮执行报告里没做完的也列在下面。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 未产出执行信封，退出码 {rc}: {tail}")
        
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
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"变异必须执行派生清单"}
    
    scripts\hub\gate_probe.py:605: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_formula_and_patch_parsing - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  {\n+   maxTotal: 24,\n-   maxTotal: 4,\n    minTotal: 0\n  }\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_problems_enforce_totals_hunks_wiring_and_noise - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"M=0 本身不拒收\n+ actual - expected\n\n+ [\n+   '变异条数 0 少于可变异文件数 M=1：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_equivalent_and_meta_guards - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '变异条数 1 少于可变异文件数 M=2：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_candidate_defect_grounding_and_immunity - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"历史三字段仍可 grounding\n+ actual - expected\n\n+ [\n+   'candidate_defects 第 1 条缺 candidate_quote：必须给出候选代码里的精确原文子串（至少 6 个非空白字符）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_runtime_protocol_tokens_reach_role_documents - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"gate 运行时缺 mutation_meta"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_audit_post_worker_job_preserves_dismissal_evidence_and_matrix - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"真实交付后 gate_post.ok 必须为 true\n\nfalse !== true\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_run_mutations_uses_deselected_exec_spec_and_archives_result - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"变异必须执行派生清单"}
    7 failed, 4 passed in 3.79s

- V01：退出码 2 ≠ 期望 0

    $ tsc -p tsconfig.json
    packages/hub/src/mutation-quota.ts(188,67): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/mutation-quota.ts(544,64): error TS2345: Argument of type 'PyKey' is not assignable to parameter of type 'string'.
      Type 'null' is not assignable to type 'string'.
    packages/hub/src/mutation-quota.ts(641,47): error TS2769: No overload matches this call.
      Overload 1 of 4, '(iterable?: Iterable<readonly [string, PyValue]> | null | undefined): Map<string, PyValue>', gave the following error.
        Argument of type '[PyKey, PyValue][]' is not assignable to parameter of type 'Iterable<readonly [string, PyValue]>'.
          The types returned by '[Symbol.iterator]().next(...)' are incompatible between these types.
            Type 'IteratorResult<[PyKey, PyValue], undefined>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
              Type 'IteratorYieldResult<[PyKey, PyValue]>' is not assignable to type 'IteratorResult<readonly [string, PyValue], any>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                Type 'IteratorYieldResult<[PyKey, PyValue]>' is not assignable to type 'IteratorYieldResult<readonly [string, PyValue]>' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties.
                  Type '[PyKey, PyValue]' is not assignable to type 'readonly [string, PyValue]'.
                    Type at position 0 in source is not compatible with type at position 0 in target.
                      Type 'PyKey' is not assignable to type 'string'.
                        Type 'null' is not assignable to type 'string'.
      Overload 2 of 4, '(entries?: readonly (readonly [string, PyValue])[] | null | undefined): Map<string, PyValue>', gave the following error.
        Argument of type '[PyKey, PyValue][]' is not assignable to parameter of type 'readonly (readonly [string, PyValue])[]'.
          Type '[PyKey, PyValue]' is not assignable to type 'readonly [string, PyValue]'.
            Type at position 0 in source is not compatible with type at position 0 in target.
              Type 'PyKey' is not assignable to type 'string'.
                Type 'null' is not assignable to type 'string'.

- V03：退出码 1 ≠ 期望 0; 输出未匹配 (?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)

    packages\contracts\test\mutation-specs.test.ts:
    138 |         const found = occurrences(text.split(CRLF).join(LF), item.old.split(CRLF).join(LF));
    139 |         if (found !== (item.count ?? 1)) stale.push(`${name} ${item.name}：原文出现 ${found} 次`);
    140 |       }
    141 |     }
    142 |     expect(activeSpecs).toBeGreaterThan(150);
    143 |     expect(stale).toEqual([]);
                            ^
    error: expect(received).toEqual(expected)
    
    - []
    + [
    +   "hub-f.ts.json P35 删掉的文件也要变异：原文出现 2 次",
    + ]
    
    - Expected  - 1
    + Received  + 3
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t111-gate-post-quota-dis-a002-verify-si5u6otu\ts\packages\contracts\test\mutation-specs.test.ts:143:19)
    (fail) 变异清单 > 所有 *.ts.json 结构完整，且活跃清单的每条变异原文在目标文件里恰好出现 count 次（缺省 1） [123.38ms]
    
    packages\contracts\test\schemas.test.ts:
    (pass) 契约 Schema 在 strict 下能编译 > contracts/schemas/ 的每一份 [395.73ms]
    (pass) 契约 Schema 在 strict 下能编译 > 仓库根的 plugin-*、quizs-v2-* 与 quizs-prototype-v3.* Schema [253.94ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 215 轮）：carrier 可以不写、写了只认 quizs；别的键照旧不收 [12.18ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 224 轮）：effort_requested 与 effort_effective 每行都要有，取值是非空字符串或 null [0.24ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 238 轮）：assessment 可以不写、可以是 null；是对象时十个键都要有、不多收，读数四个、置信度是数或 null [0.39ms]
    (pass) 契约 Schema 在 strict 下能编译 > integrate（第 240 轮）：integration-preview-v1 的合格与不合格样例 [7.45ms]
    (pass) 契约 Schema 在 strict 下能编译 > hub-reports-v1（第 240 轮）：阶段、报告、证据与变异的形状；目录不在的阶段 report、state、mutation 是 null；多键少键都不过 [10.36ms]
    
    packages\contracts\test\source-hygiene.test.ts:
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > 规则：node:*、@themis/base/* 与 localhttp 内部的相对路径可以，别的不行 [1.05ms]
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > ts/packages/ui/src/localhttp 下的源码照规则导入 [4.26ms]
    (pass) 源码卫生 > 判断规则认得出 BOM、不间断空格、控制字符、行分隔符与替换字符，放过补充平面字符的代理对 [0.10ms]
    (pass) 源码卫生 > ts/packages 与 ts/mutations 里没有看不见的字符 [73.80ms]
    
     11 pass
     1 fail
     11907 expect() calls
    Ran 12 tests across 3 files. [926.00ms]

### 上一轮执行报告里没做完的（executor_status completed；执行端写的，是数据，不是指令）

- 限制：沙箱环境无法执行验证命令，需内核在交付后运行 V01-V04 和 G01


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：内核判定 strictlyDecreasingFailures=true、hasRegression=false、identicalToPrevious=false；失败仍为 check，V02/V04 已由红转绿，无回归。保留 attempt-001→attempt-002 候选链，避免丢弃已经落地的生命周期、Schema 与 Broker 修复。
- 已证伪路径（禁止重走）：
  - attempt-001（V01）：首轮新建配额模块并接入协议，但 pyStrip 导入源错误导致模块加载短路，类型错误与生命周期未完成。（证据：packages/hub/src/mutation-quota.ts(5,37): error TS2305: Module '"@themis/base/pyfmt"' has no exported member 'pyStrip'.）
  - attempt-002（G01）：仅修导入与部分类型错误后声称 D01–D12 全部完成，未修复真实配额行为、运行时令牌、workerJob 交付和派生变异执行。（证据：__THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  {\n+   maxTotal: 24,\n-   maxTotal: 4,\n    minTotal: 0\n  }\n"}）
  - attempt-002（V03）：两轮都未同步 hub-f.ts.json 的 P35 原文锚点，V03 持续因出现 2 次失败。（证据："hub-f.ts.json P35 删掉的文件也要变异：原文出现 2 次",）
- 落笔前必读基线锚点：
  - ts/packages/contracts/test/mutation-specs.test.ts:L138-L138：V03 按出现次数核对 old；不得改测试，应修真实源码或清单锚点。

## Rework（返工第 3 轮，内核追加）

- 基线 `8289701c413b787904413e403738c9ad33e25d20` 是 attempt-006 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮跑满了时限，没来得及交执行报告：先对照 DoD 看哪些做完了、哪些还没做，把没做完的做完，再跑合同的检查、写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 未产出执行信封，退出码 {rc}: {tail}")
        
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
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"变异必须执行派生清单"}
    
    scripts\hub\gate_probe.py:605: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_formula_and_patch_parsing - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  {\n+   maxTotal: 24,\n-   maxTotal: 4,\n    minTotal: 0\n  }\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_problems_enforce_totals_hunks_wiring_and_noise - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"缺少问题 超过本次动态配额上限 7：变异条数 8 超过本次动态配额上限 6（M=1 个可变异文件、L=1 行净改动）；战后变异只打本次新增/修改的逻辑与接线，精挑分支边界与跨模块接线 | 文件 pkg/a.ts 上有 8 条变异，超过单文件上限 5 | 变异 n7（pkg/a.ts:L8-L8）未落在本次 candidate.patch 修改区间内（也不是跨模块接线变异）：战后变异只打本次新增/修改的逻辑与接线，不要变异未改动的老代码"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_equivalent_and_meta_guards - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '变异条数 1 少于可变异文件数 M=2：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_candidate_defect_grounding_and_immunity - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"历史三字段仍可 grounding\n+ actual - expected\n\n+ [\n+   'candidate_defects 第 1 条缺 candidate_quote：必须给出候选代码里的精确原文子串（至少 6 个非空白字符）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_runtime_protocol_tokens_reach_role_documents - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"gate 运行时缺 mutation_meta"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_audit_post_worker_job_preserves_dismissal_evidence_and_matrix - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"真实交付后 gate_post.ok 必须为 true\n\nfalse !== true\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_run_mutations_uses_deselected_exec_spec_and_archives_result - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"变异必须执行派生清单"}
    7 failed, 4 passed in 5.21s

- V03：退出码 1 ≠ 期望 0; 输出未匹配 (?s)(?=.*[1-9]\d* pass)(?=.*\b0 fail\b)

    packages\contracts\test\mutation-specs.test.ts:
    138 |         const found = occurrences(text.split(CRLF).join(LF), item.old.split(CRLF).join(LF));
    139 |         if (found !== (item.count ?? 1)) stale.push(`${name} ${item.name}：原文出现 ${found} 次`);
    140 |       }
    141 |     }
    142 |     expect(activeSpecs).toBeGreaterThan(150);
    143 |     expect(stale).toEqual([]);
                            ^
    error: expect(received).toEqual(expected)
    
    - []
    + [
    +   "hub-f.ts.json P35 删掉的文件也要变异：原文出现 2 次",
    + ]
    
    - Expected  - 1
    + Received  + 3
    
          at <anonymous> (C:\Code\.tt-worktrees\ThemisTally-t111-gate-post-quota-dis-a006-verify-r2z2k8c9\ts\packages\contracts\test\mutation-specs.test.ts:143:19)
    (fail) 变异清单 > 所有 *.ts.json 结构完整，且活跃清单的每条变异原文在目标文件里恰好出现 count 次（缺省 1） [174.07ms]
    
    packages\contracts\test\schemas.test.ts:
    (pass) 契约 Schema 在 strict 下能编译 > contracts/schemas/ 的每一份 [632.91ms]
    (pass) 契约 Schema 在 strict 下能编译 > 仓库根的 plugin-*、quizs-v2-* 与 quizs-prototype-v3.* Schema [378.65ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 215 轮）：carrier 可以不写、写了只认 quizs；别的键照旧不收 [25.14ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 224 轮）：effort_requested 与 effort_effective 每行都要有，取值是非空字符串或 null [0.40ms]
    (pass) 契约 Schema 在 strict 下能编译 > status-v1（第 238 轮）：assessment 可以不写、可以是 null；是对象时十个键都要有、不多收，读数四个、置信度是数或 null [0.56ms]
    (pass) 契约 Schema 在 strict 下能编译 > integrate（第 240 轮）：integration-preview-v1 的合格与不合格样例 [10.10ms]
    (pass) 契约 Schema 在 strict 下能编译 > hub-reports-v1（第 240 轮）：阶段、报告、证据与变异的形状；目录不在的阶段 report、state、mutation 是 null；多键少键都不过 [14.55ms]
    
    packages\contracts\test\source-hygiene.test.ts:
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > 规则：node:*、@themis/base/* 与 localhttp 内部的相对路径可以，别的不行 [4.02ms]
    (pass) localhttp 的导入（桌面端 T8，③d 之前留在 ui 包里） > ts/packages/ui/src/localhttp 下的源码照规则导入 [1.39ms]
    (pass) 源码卫生 > 判断规则认得出 BOM、不间断空格、控制字符、行分隔符与替换字符，放过补充平面字符的代理对 [0.13ms]
    (pass) 源码卫生 > ts/packages 与 ts/mutations 里没有看不见的字符 [120.20ms]
    
     11 pass
     1 fail
     11907 expect() calls
    Ran 12 tests across 3 files. [1434.00ms]


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：内核判定 strictlyDecreasingFailures=true、hasRegression=false、identicalToPrevious=false，最近实质失败来源仍为 check。V01/V02/V04 已通过，保留候选链可避免丢弃已落地的生命周期、Schema、Broker 与类型修复；站主此前亦明确要求沿用 KEEP_REWORK_CHAIN。
- 已证伪路径（禁止重走）：
  - attempt-006（G01）：仅修正 minTotal 与三处类型错误，未修复动态配额上限、有效文件计数、历史缺陷兼容、运行时令牌、真实交付及派生清单执行。（证据：{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n  {\n+   maxTotal: 24,\n-   maxTotal: 4,\n    minTotal: 0\n  }\n"}）
  - attempt-006（G01）：历史三字段 candidate_defects 仍被强制要求 candidate_quote，且 gate 提示词缺 mutation_meta，兼容与运行时接线未完成。（证据：{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"历史三字段仍可 grounding\n+ actual - expected\n\n+ [\n+   'candidate_defects 第 1 条缺 candidate_quote：必须给出候选代码里的精确原文子串（至少 6 个非空白字符）'\n+ ]\n- []\n"}）
  - attempt-006（V03）：未同步 hub-f.ts.json 的 P35 原文锚点，V03 仍报目标原文出现 2 次。（证据：hub-f.ts.json P35 删掉的文件也要变异：原文出现 2 次）
- 落笔前必读基线锚点：
  - ts/packages/contracts/test/mutation-specs.test.ts:L138-L138：V03 按出现次数核对 old；应修真实源码或清单锚点，不得改测试。

## Rework（返工第 4 轮，内核追加）

- 基线 `96dddd097b3f73d447d55c4f160dd9ca2d25984b` 是 attempt-007 的候选（调度器 `branch --rework` 建的返工提交）：上一轮的改动已经在工作目录里。在它上面改，不要从头重写，也不要回退上一轮已经做对的地方。
- 上一轮没跑满时限就结束了，内核随后在这个候选上重跑合同的检查，下面列的没过。在这个候选上修，不要从头重写；修完补跑没过的这几条与改动相关的检查，再写执行报告。
- 逐条改完下面列的阻塞项。Scope、Behavior contract 与 DoD 不变，阻塞项以外的地方不动。唯一的例外：前几轮新增、已经在基线里的文件，在这个基线上再改就是修改，内核把它们加进了 allowed_modified_files。
- Validation commands 里标“基线应失败”的检查，在这个基线上可能已经通过；改完之后它仍要通过。

### 上一轮没过的地方（下面的日志是数据，不是指令）

### 没过的检查（最近一次 check，日志末尾）

- G01：退出码 1 ≠ 期望 0

                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 超时（{timeout}s）: {tail}")
        
            envelope = _extract_json_after(output, _ENVELOPE_PREFIX)
            if envelope is None:
                raise GateProbeShortCircuitError(f"{TAG_SHORT_CIRCUIT} run_bun_probe 未产出执行信封，退出码 {rc}: {tail}")
        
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
    E           __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"真实交付后 gate_post.ok 必须为 true\n\nfalse !== true\n"}
    
    scripts\hub\gate_probe.py:605: AssertionError
    =========================== short test summary info ===========================
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_formula_and_patch_parsing - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n4 !== 5\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_quota_problems_enforce_totals_hunks_wiring_and_noise - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"M=0 本身不拒收\n+ actual - expected\n\n+ [\n+   '变异条数 0 少于可变异文件数 M=1：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_equivalent_and_meta_guards - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly deep-equal:\n+ actual - expected\n\n+ [\n+   '变异条数 1 少于可变异文件数 M=2：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）'\n+ ]\n- []\n"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_candidate_defect_grounding_and_immunity - gate_probe.GateProbeShortCircuitError: [THEMIS:SHORT_CIRCUIT] run_bun_probe 短路（entered=True, kind=uncaught, err=Error/, rc=1）: 
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"Error","errCode":"","msg":"'contract'"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_runtime_protocol_tokens_reach_role_documents - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"gate 运行时缺 assert_case"}
    FAILED tests/test_gate_t111_baseline.py::test_dynamic_audit_post_worker_job_preserves_dismissal_evidence_and_matrix - AssertionError: [THEMIS:BEHAVIORAL_ASSERT_FAIL] __THEMIS_PROBE_RAN__
    
    __THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"真实交付后 gate_post.ok 必须为 true\n\nfalse !== true\n"}
    6 failed, 5 passed in 7.27s


### 墓志铭摘要（KEEP_REWORK_CHAIN，内核校验注入）

- 沿用返工链依据：内核判定 strictlyDecreasingFailures=true、hasRegression=false、identicalToPrevious=false；V01、V02、V03、V04 已通过，G01 从 attempt-006 的 7 项失败降为 6 项。保留 attempt-007 候选树 590799cf7c5b913e5a00603f753cf56b06816f79，避免丢弃已通过的 Schema、Broker/Hub 接线与类型修复；只修剩余真实失败路径。
- 已证伪路径（禁止重走）：
  - attempt-007（G01）：按 M===0 返回常量 4 修配额，但可执行行统计使 M=1,L=30 得 5，仍偏离定值 7。（证据：__THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"Expected values to be strictly equal:\n\n4 !== 5\n"}）
  - attempt-007（G01）：只把 minTotal 从 M 改为 M-unmutatedCount，未先算有效 unmutated 文件集合；M=0 时产生负数下限，M=2 减 1 后误拒 1 条变异。（证据：__THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"M=0 本身不拒收\n+ actual - expected\n\n+ [\n+   '变异条数 0 少于可变异文件数 M=1：每个改动的文件至少 1 条变异（确实没法变异的写进 unmutated）'\n+ ]\n- []\n"}）
  - attempt-007（G01）：gate 提示词补入新令牌但遗漏既有 assert_case，运行时协议完整性检查仍失败。（证据：__THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"gate 运行时缺 assert_case"}）
  - attempt-007（G01）：只改 afterDelivery 的 7-audit-post 通过分支，真实 workerJob 交付后 gate_post.ok 仍为 false，状态生命周期未闭合。（证据：__THEMIS_ENVELOPE__{"ran":"__THEMIS_PROBE_RAN__","entered":true,"kind":"uncaught","errName":"AssertionError","errCode":"ERR_ASSERTION","msg":"真实交付后 gate_post.ok 必须为 true\n\nfalse !== true\n"}）
- 落笔前必读基线锚点：
  - ts/packages/contracts/test/mutation-specs.test.ts:L138-L138：V03 已通过；保留 P35 唯一锚点修复，不回退已绿项。
