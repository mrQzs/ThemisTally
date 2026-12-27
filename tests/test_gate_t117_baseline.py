"""T117 A3 黑盒基准：双阶协议、固定枚举行区间声明与终审核销闭环。

目标函数/模块只在用例内导入；基线上的失败不得是收集错误。
静态用例检查真实 schema 与公开签名，动态用例走仓库官方 Bun 探针。
"""

import json
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
KINDS = [
    "NONE", "DEAD_DEFENSIVE_BRANCH", "OBSERVATIONALLY_IDENTICAL_MATH",
    "NON_CONTRACTUAL_LOG_OR_METRIC", "EXHAUSTIVE_NEVER_BRANCH",
    "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD",
]
RULING_FIELDS = {
    "mutation_name", "ruling", "proof_file", "non_self_proof_quote",
    "counterexample_or_guard_note",
}
ALLOWED_SCHEMA_KEYS = {
    "type", "properties", "required", "additionalProperties", "enum", "const",
    "items", "minLength", "maxLength", "pattern", "description",
}
CARD_TITLE = "## 等价变异固定分类与非自指守卫行区间卡片（equivalence_rulings 1:1 核销，内核）"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def check_schema_keywords(node):
    assert isinstance(node, dict) and set(node) <= ALLOWED_SCHEMA_KEYS
    for value in node.get("properties", {}).values():
        check_schema_keywords(value)
    if "items" in node:
        check_schema_keywords(node["items"])


def probe(body, timeout=120):
    return run_bun_probe(
        'import assert from "node:assert/strict";\n' + body,
        cwd=str(TS), timeout=timeout,
    )


# 每个探针自包含夹具：临时 workspace、PyDict 转换与安全清理。
FIXTURE = r'''
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { dirname, join } = await import("node:path");
const py = (v) => v instanceof Map ? v : Array.isArray(v) ? v.map(py)
  : v && typeof v === "object" ? new Map(Object.entries(v).map(([k, x]) => [k, py(x)])) : v;
const root = mkdtempSync(join(tmpdir(), "themis-t117-"));
const workspace = join(root, "workspace");
const files = {
  "pkg/a.ts": "// header\nconst value = 1;\nconst value = 1;\nif (alreadyValidated(input)) return;\n",
  "pkg/guard.ts": "// guard header\nexport function upstream(input: Input) {\n  if (alreadyValidated(input)) return input;\n}\n",
};
for (const [file, text] of Object.entries(files)) {
  mkdirSync(dirname(join(workspace, file)), { recursive: true });
  writeFileSync(join(workspace, file), text, "utf8");
}
const mutation = (name = "equiv", extra = {}) => py({
  name, file: "pkg/a.ts", old: "const value = 1;", new: "const value = 2;",
  equivalent: "same observable result", ...extra,
});
const meta = (name = "equiv", extra = {}) => py({
  name, category: "BRANCH_OR_BOUNDARY", equivalent_kind: "EXHAUSTIVE_NEVER_BRANCH",
  equivalent_guard_file: "pkg/guard.ts", equivalent_guard_quote: "alreadyValidated(input)", ...extra,
});
const output = (kind = "EXHAUSTIVE_NEVER_BRANCH", extra = {}) => py({
  gate_post_schema_v2: true, mutation_meta: [meta("equiv", { equivalent_kind: kind, ...extra })],
});
const quotaInput = (spec = py({ mutations: [mutation()] }), out = output()) => ({
  spec: py({ mutations: [mutation()] }), output: out, workspace,
  changedNonTestFiles: spec && spec.get("mutations") instanceof Array
    ? spec.get("mutations").map((m) => m.get("file")) : ["pkg/a.ts"],
  patchText: "", unmutatedCount: 0,
  patchText: "", unmutatedCount: 0,
});
let ts;
try {
'''

FOOTER = "\n} finally { rmSync(root, { recursive: true, force: true }); }\n"


def test_static_gate_and_audit_v2_schemas_are_exact():
    """D01：七枚举、v2 标记与五字段 rulings 的长度/枚举/必填精确。"""
    gate = json.loads(read_rel("scripts/hub/schemas/gate.json"))
    audit = json.loads(read_rel("scripts/hub/schemas/audit.json"))
    for schema in (gate, audit):
        assert schema["required"] == ["letter", "report", "state"]
        assert schema["additionalProperties"] is False
        check_schema_keywords(schema)
    props = gate["properties"]
    assert props["mutation_meta"]["items"]["properties"]["equivalent_kind"]["enum"] == KINDS
    assert props["gate_post_schema_v2"]["type"] == "boolean"
    assert props["gate_post_schema_v2"]["const"] is True
    assert props["gate_post_schema_v2"].get("description")
    item = audit["properties"]["equivalence_rulings"]["items"]
    assert audit["properties"]["equivalence_rulings"]["type"] == "array"
    assert item["additionalProperties"] is False
    assert item["required"] == [
        "mutation_name", "ruling", "proof_file", "non_self_proof_quote",
        "counterexample_or_guard_note",
    ]
    rp = item["properties"]
    assert set(rp) == RULING_FIELDS
    assert rp["ruling"]["enum"] == ["UPHOLD_EQUIVALENT", "OVERTURN_NOT_EQUIVALENT"]
    limits = {"mutation_name": (1, 200), "proof_file": (1, 260),
              "non_self_proof_quote": (6, 300), "counterexample_or_guard_note": (10, 260)}
    for key, bounds in limits.items():
        assert (rp[key]["minLength"], rp[key]["maxLength"]) == bounds
        assert rp[key].get("description")
    assert rp["ruling"].get("description")


def test_static_protocol_and_prompt_contract_tokens():
    """D01/D04：Schema 白名单原样保留；协议与提示由动态用例验真实行为。"""
    broker = read_rel("ts/packages/broker/src/adjudicator.ts")
    turn = read_rel("ts/packages/hub/src/turn.ts")
    assert broker.count("'equivalence_rulings'") >= 1
    assert '\"equivalence_rulings\"' in turn
    assert '\"gate_post_schema_v2\"' in turn
    assert "out.set(\"gate_post_schema_v2\", true)" in turn
    prompt = read_rel("ts/packages/hub/src/prompt.ts")


def test_dynamic_hub_double_stage_protocol_and_prompt_rendering():
    """D01/D04：Hub 拒收手写、自动打标、rulings 透传、deliveredOutput 与真实卡片。"""
    probe(FIXTURE + r'''
const CARD_TITLE = "## 等价变异固定分类与非自指守卫行区间卡片（equivalence_rulings 1:1 核销，内核）";
const { readDraftDeliverable } = await import("./packages/hub/src/turn.ts");
const { deliveredOutput } = await import("./packages/hub/src/delivery.ts");
const { OUTPUT_SPECS, ROLE_EXTRA_OUTPUT } = await import("./packages/hub/src/constants.ts");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { newTaskState } = await import("./packages/hub/src/taskstate.ts");
const { turnPrompt } = await import("./packages/hub/src/prompt.ts");
const draft = join(root, "draft"); mkdirSync(draft);
writeFileSync(join(draft, "report.md"), "# T117 report\n", "utf8");
writeFileSync(join(draft, "state.md"), "# T117 state\n", "utf8");
const mail = (kind) => JSON.stringify({ kind, summary: "T117", evidence_ids: [] });
const gate = (kind, payload) => {
  if (payload === undefined) rmSync(join(draft, "gate-post.json"), { force: true });
  else writeFileSync(join(draft, "gate-post.json"), JSON.stringify(payload), "utf8");
  return readDraftDeliverable("gate-post", draft, mail(kind), workspace);
};
assert.equal(gate("DELIVERY", { gate_post_schema_v2: true }), null, "Hub 拒收工人手写 v2");
for (const kind of ["DELIVERY", "REWORK_DONE"]) {
  for (const payload of [undefined, { mutation_spec_file: "mutation-spec.json", mutation_meta: [] }]) {
    const out = gate(kind, payload); assert.ok(out instanceof Map);
    assert.equal(out.get("gate_post_schema_v2"), true, "交付/返工无条件自动打标");
    assert.equal(deliveredOutput("gate", out)[1], null, "gate deliveredOutput 零报错");
  }
}
for (const kind of ["QUESTION", "BLOCKED", "HANDOFF"]) {
  assert.equal(gate(kind, {}).has("gate_post_schema_v2"), false, "非交付不打标");
}
const review = {
  conclusion: "返工", return_to: "执行端", blockers: "counterexample",
  equivalence_rulings: [{ mutation_name: "equiv", ruling: "OVERTURN_NOT_EQUIVALENT",
    proof_file: "pkg/guard.ts", non_self_proof_quote: "alreadyValidated(input)",
    counterexample_or_guard_note: "A reachable input changes observable behavior." }],
};
writeFileSync(join(draft, "review.json"), JSON.stringify(review), "utf8");
const audit = readDraftDeliverable("auditor", draft, mail("REWORK_DONE"), workspace);
assert.ok(audit instanceof Map); assert.equal(audit.get("review_schema_v2"), true);
assert.deepEqual(audit.get("equivalence_rulings"), py(review.equivalence_rulings), "rulings 原样透传");
assert.equal(deliveredOutput("audit", audit)[1], null, "audit deliveredOutput 零报错");
for (const bad of ["not-array", {}, 42]) {
  writeFileSync(join(draft, "review.json"), JSON.stringify({ ...review, equivalence_rulings: bad }), "utf8");
  assert.equal(readDraftDeliverable("auditor", draft, mail("REWORK_DONE"), workspace), null);
}
writeFileSync(join(draft, "review.json"), JSON.stringify(review), "utf8");
const hub = new Hub(root); hub.ensure();
const ts = newTaskState("T117", "a3", "A3", "0".repeat(40), false, "2026-12-27T00:00:00Z");
const declaration = py({ name: "equiv", file: "pkg/a.ts", mutant_start_line: 2n, mutant_end_line: 2n,
  declared_reason: "same observable result", equivalent_kind: "EXHAUSTIVE_NEVER_BRANCH",
  guard_file: "pkg/guard.ts", guard_start_line: 3n, guard_end_line: 3n,
  guard_quote: "alreadyValidated(input)", old_snippet: "const value = 1;" });
ts.get("gate_post").set("equivalent_declarations", [declaration]);
const post = turnPrompt(hub, ts, "audit-sonnet", "T117-7-audit-post", [], workspace);
const card = "- equiv [EXHAUSTIVE_NEVER_BRANCH] 变异位置: src/pkg/a.ts:L2-L2 | 声明守卫: src/pkg/guard.ts:L3-L3（「alreadyValidated(input)」）| 声明理由: same observable result";
assert.ok(post.includes(CARD_TITLE)); assert.ok(post.includes(card), "精确行区间卡片且无 bigint n 后缀");
assert.ok(post.indexOf(CARD_TITLE) > post.indexOf("## 门禁端声明的等价变异"), "卡片紧随旧列表");
const emptyTs = newTaskState("T117", "a3", "A3", "0".repeat(40), false, "2026-12-27T00:00:00Z");
assert.equal(turnPrompt(hub, emptyTs, "audit-sonnet", "T117-7-audit-post", [], workspace).includes(CARD_TITLE), false);
for (const text of [post, OUTPUT_SPECS.audit, ROLE_EXTRA_OUTPUT.audit, ROLE_EXTRA_OUTPUT.gate]) {
  for (const token of ["equivalence_rulings", "UPHOLD_EQUIVALENT", "OVERTURN_NOT_EQUIVALENT", "gate_post_schema_v2", "NON_CONTRACTUAL_LOG_OR_METRIC"])
    assert.ok(text.includes(token), token);
}
''' + FOOTER)


def test_dynamic_broker_double_stage_rejection_and_attribution():
    """D01：Broker 双端拒收手写 v2、合法 rulings 透传、非法归因且 attempt RUNNING。"""
    probe(FIXTURE + r'''
const { randomUUID } = await import("node:crypto");
const { BrokerAdjudicator } = await import("./packages/broker/src/adjudicator.ts");
const { ControlDb, sha256Prefixed } = await import("./packages/broker/src/control-db.ts");
const { issueLaunchTicket } = await import("./packages/broker/src/ticket.ts");
const { canonicalJson } = await import("./packages/base/src/jcs.ts");
const { utcNow } = await import("./packages/base/src/clock.ts");
const { V2_TOOLS } = await import("./packages/contracts/src/quizs/v2-tools.ts");
const schemasDir = join(process.cwd(), "..", "scripts", "hub", "schemas");
const send = async (role, phase, taskId, workerName, file, payload) => {
  const dir = join(root, `broker-${randomUUID()}`), draftDir = join(dir, "draft");
  for (const d of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(draftDir, "report.md"), "# report\n", "utf8");
  writeFileSync(join(draftDir, "state.md"), "# state\n", "utf8");
  writeFileSync(join(draftDir, file), JSON.stringify(payload), "utf8");
  const db = ControlDb.open(join(dir, "control.db"));
  try {
    const attemptId = `att_${randomUUID()}`, sessionId = `sess_${randomUUID()}`, now = utcNow();
    const manifest = { schema_version: "2.0", launch_id: `lch_${randomUUID()}`, project_id: "p",
      task_id: taskId, attempt_id: attemptId, worker_name: workerName, role, attempt_purpose: "STAGE",
      session_id: sessionId, phase, stage_revision: 1, state_version: 2, kernel_epoch: "epoch", fence: 1,
      config_revision: 1, policy_sha256: sha256Prefixed("p"), prompt_artifact_id: "a", context_artifact_ids: [],
      source_manifest_sha256: sha256Prefixed("s"), role_tools: [...V2_TOOLS], read_roots: ["src", "build", "tmp", "draft"],
      write_rules: [{ root: "draft", pattern: "**", actions: ["create"] }], deny_rules: [], backend_profile: "TOOLS_ONLY",
      provider_ref: "loopback-sse", model_id: "v", requested_thinking_level: "off", degradation_policy: "reject",
      limits: { timeout_ms: 60000, command_timeout_ms: 10000, memory_limit_bytes: 536870912, pids_limit: 32,
        max_tool_calls: 64, max_inference_calls: 16, log_limit_bytes: 1048576, total_log_limit_bytes: 4194304,
        context_budget_tokens: 32000, output_budget_tokens: 4096 }, inbox_msg_ids: [], carry_source: null, runner_profiles: {} };
    const sha = sha256Prefixed(canonicalJson(manifest));
    db.db.prepare("INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)").run(taskId, phase, manifest.policy_sha256, now, now);
    db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)").run(sessionId, taskId, role, now);
    db.db.prepare("INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w', ?, ?, 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)").run(attemptId, taskId, sessionId, role, phase, Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);
    const adj = new BrokerAdjudicator({ controlDb: db, repoRoot: dir, kernelEpoch: "epoch", hubSchemasDir: schemasDir });
    adj.registerAttempt({ manifest, launchManifestSha256: sha, roots: { src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft: draftDir }, turnDeadlineMonoMs: Math.floor(performance.now()) + 60000, requireRoleSchemaValidation: true });
    const peer = { clientPid: process.pid, processStartId: "t117" };
    const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch: "epoch", grantManifestSha256: sha });
    const boot = await adj.handleRpc("worker.bootstrap", { ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t117", launch_manifest_sha256: sha }, peer);
    assert.equal("error" in boot, false, JSON.stringify(boot));
    const res = await adj.handleRpc("worker.tool", { attempt_id: attemptId, kernel_epoch: "epoch", fence: 1,
      call_id: "c", accepted_response_id: "r", call_index: 0, operation_key: `op_${randomUUID()}`, tool: "mail_send",
      arguments: { to: "womovie-c8", kind: "DELIVERY", disposition: "DELIVERED", summary: "T117", verification: "T117",
        deviation: "无", decision_needed: "无", evidence_ids: [], in_reply_to: null, candidate_manifest_sha256: null, commit_oid: null } }, peer);
    const env = res.result;
    const status = db.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId).status;
    const outbox = db.getTerminalOutboxMessage(attemptId);
    return { env, status, body: outbox?.body_json ?? null, draftDir, dir };
  } finally { db.close(); }
};
const { readDraftDeliverable } = await import("./packages/hub/src/turn.ts");
const hand = await send("gate-post", "GATE_POST", "T117-6-gate-post", "gate-sonnet", "gate-post.json", { gate_post_schema_v2: true });
assert.equal(hand.env.ok, false); assert.equal(hand.env.code, "VALIDATION_REJECTED");
assert.ok(hand.env.error.message.includes('unexpected property "gate_post_schema_v2"'));
assert.ok(hand.env.error.message.includes("draft/gate-post.json")); assert.equal(hand.status, "RUNNING");
const validReview = { conclusion: "返工", return_to: "执行端", blockers: "counterexample", equivalence_rulings: [
  { mutation_name: "equiv", ruling: "OVERTURN_NOT_EQUIVALENT", proof_file: "pkg/guard.ts",
    non_self_proof_quote: "alreadyValidated(input)", counterexample_or_guard_note: "A reachable input changes observable behavior." }] };
const accepted = await send("auditor", "AUDIT_POST", "T117-7-audit-post", "audit-sonnet", "review.json", validReview);
assert.equal(accepted.env.ok, true, JSON.stringify(accepted.env));
const hubDelivered = readDraftDeliverable("auditor", accepted.draftDir, accepted.body, accepted.dir);
assert.deepEqual(hubDelivered.get("equivalence_rulings"), py(validReview.equivalence_rulings), "Broker->Hub 数组透传");
const rejected = await send("auditor", "AUDIT_POST", "T117-7-audit-post", "audit-sonnet", "review.json",
  { ...validReview, equivalence_rulings: [{ ...validReview.equivalence_rulings[0], ruling: "BAD" }] });
assert.equal(rejected.env.ok, false); assert.equal(rejected.env.code, "VALIDATION_REJECTED");
assert.ok(rejected.env.error.message.includes("draft/review.json:")); assert.equal(rejected.status, "RUNNING");
''' + FOOTER)


def test_dynamic_declarations_have_exact_order_types_and_line_ranges():
    """D03：11 键顺序、bigint 原始 1-based 行区间、首次命中与 UNCLASSIFIED。"""
    probe(FIXTURE + r'''
const q = await import("./packages/hub/src/mutation-quota.ts");
assert.equal(typeof q.extractEquivalentDeclarations, "function");
const keys = ["name", "file", "mutant_start_line", "mutant_end_line", "declared_reason",
  "equivalent_kind", "guard_file", "guard_start_line", "guard_end_line", "guard_quote", "old_snippet"];
const normal = mutation("normal", { equivalent: "" });
const spec = py({ mutations: [normal, mutation()] });
const before = structuredClone(spec), beforeOut = structuredClone(output());
const rows = q.extractEquivalentDeclarations(spec, beforeOut, workspace);
assert.equal(rows.length, 1);
assert.deepEqual([...rows[0].keys()], keys);
assert.equal(rows[0].get("name"), "equiv");
assert.equal(rows[0].get("file"), "pkg/a.ts");
assert.equal(rows[0].get("mutant_start_line"), 2n);
assert.equal(rows[0].get("mutant_end_line"), 2n, "重复文本取首次命中");
assert.equal(rows[0].get("declared_reason"), "same observable result");
assert.equal(rows[0].get("equivalent_kind"), "EXHAUSTIVE_NEVER_BRANCH");
assert.equal(rows[0].get("guard_file"), "pkg/guard.ts");
assert.equal(rows[0].get("guard_start_line"), 3n);
assert.equal(rows[0].get("guard_end_line"), 3n);
assert.equal(rows[0].get("guard_quote"), "alreadyValidated(input)");
assert.equal(rows[0].get("old_snippet"), "const value = 1;");
assert.deepEqual(spec, before); assert.deepEqual(output(), beforeOut);
assert.deepEqual(q.extractEquivalentDeclarations(py({ mutations: [normal] }), new Map(), workspace), []);
const unclassified = q.extractEquivalentDeclarations(spec, new Map(), workspace)[0];
assert.equal(unclassified.get("equivalent_kind"), "UNCLASSIFIED");
assert.equal(unclassified.get("guard_start_line"), null);
assert.equal(unclassified.get("guard_end_line"), null);
const multiline = q.extractEquivalentDeclarations(py({ mutations: [mutation("missing", {
  old: "if (alreadyValidated(input)) return;\n", file: "pkg/missing.ts" })] }), new Map(), workspace)[0];
assert.equal(multiline.get("mutant_start_line"), 0n);
assert.equal(multiline.get("mutant_end_line"), 0n);
const range = q.extractEquivalentDeclarations(py({ mutations: [mutation("multi", {
  old: "const value = 1;\nif (alreadyValidated(input)) return;" })] }), output("DEFENSIVE_UPSTREAM_GUARD", {
  name: "multi",
  equivalent_guard_quote: "upstream(input: Input) {\n  if (alreadyValidated(input)) return input;\n}" }), workspace)[0];
assert.equal(range.get("mutant_start_line"), 3n);
assert.equal(range.get("mutant_end_line"), 4n);
assert.equal(range.get("guard_start_line"), 2n);
assert.equal(range.get("guard_end_line"), 4n);
mkdirSync(join(workspace, "pkg"), { recursive: true });
writeFileSync(join(workspace, "pkg", "fallback.ts"), "// first\nconst fallbackGuard = true;\n");
const fallback = q.extractEquivalentDeclarations(py({ mutations: [mutation("fb", { file: "src/pkg/fallback.ts" })] }),
  output("DEFENSIVE_UPSTREAM_GUARD", { name: "fb", equivalent_guard_file: "src/pkg/fallback.ts",
    equivalent_guard_quote: "const fallbackGuard = true;" }), workspace)[0];
assert.equal(fallback.get("file"), "pkg/fallback.ts");
assert.equal(fallback.get("guard_file"), "pkg/fallback.ts");
assert.equal(fallback.get("guard_start_line"), 2n);
assert.equal(fallback.get("guard_end_line"), 2n);
''' + FOOTER)


def test_dynamic_v2_quota_guards_classification_and_non_self_proof():
    """D02：v2 强制分类/守卫/反查/非自指，旧夹具兼容且日志类仅豁免自指。"""
    probe(FIXTURE + r'''
const q = await import("./packages/hub/src/mutation-quota.ts");
const has = (problems, text) => assert.ok(problems.some((p) => p.includes(text)), `${text}: ${problems.join(" | ")}`);
const check = (spec, out) => q.mutationQuotaProblems(quotaInput(spec, out));
assert.deepEqual(check(py({ mutations: [mutation()] }), output()), []);
for (const kind of ["DEAD_DEFENSIVE_BRANCH", "OBSERVATIONALLY_IDENTICAL_MATH", "NON_CONTRACTUAL_LOG_OR_METRIC"]) {
  assert.deepEqual(check(py({ mutations: [mutation()] }), output(kind)), [], kind);
}
const missingMeta = check(py({ mutations: [mutation()] }), py({ gate_post_schema_v2: true }));
has(missingMeta, "gate_post_schema_v2"); has(missingMeta, "mutation_meta"); has(missingMeta, "equivalent");
has(check(py({ mutations: [mutation()] }), output("NONE")), "equivalent_kind=NONE");
has(check(py({ mutations: [mutation()] }), output("BAD_KIND")), "equivalent_kind 非法");
has(check(py({ mutations: [mutation()] }), output("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_file: "  " })), "equivalent_guard_file 不能为空");
has(check(py({ mutations: [mutation()] }), output("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_quote: " " })), "equivalent_guard_quote 不能为空");
has(check(py({ mutations: [mutation()] }), output("EXHAUSTIVE_NEVER_BRANCH", {
  equivalent_guard_file: "pkg/missing.ts" })), "pkg/missing.ts");
has(check(py({ mutations: [mutation()] }), output("EXHAUSTIVE_NEVER_BRANCH", {
  equivalent_guard_quote: "neverPresentAnywhere" })), "equivalent_guard_quote 在 pkg/guard.ts 里找不到");
const self = output("EXHAUSTIVE_NEVER_BRANCH", {
  equivalent_guard_file: "pkg/a.ts", equivalent_guard_quote: "const value = 1;" });
has(check(py({ mutations: [mutation()] }), self), "equivalent_guard_quote 不能仅复读该变异自身的 old");
const logSelf = output("NON_CONTRACTUAL_LOG_OR_METRIC", {
  equivalent_guard_file: "pkg/a.ts", equivalent_guard_quote: "const value = 1;" });
assert.deepEqual(check(py({ mutations: [mutation()] }), logSelf), []);
has(check(py({ mutations: [mutation()] }), output("NON_CONTRACTUAL_LOG_OR_METRIC", {
  equivalent_guard_file: "pkg/a.ts", equivalent_guard_quote: "absentEvidence" })), "equivalent_guard_quote 在 pkg/a.ts 里找不到");
const legacyMeta = py({ mutation_meta: [meta("equiv", { equivalent_kind: "EXHAUSTIVE_NEVER_BRANCH",
  equivalent_guard_file: "", equivalent_guard_quote: "" })] });
assert.deepEqual(check(py({ mutations: [mutation()] }), legacyMeta), [], "无 v2 空守卫保持基线放行");
const defensiveLegacy = py({ mutation_meta: [meta("equiv", { equivalent_kind: "DEFENSIVE_UPSTREAM_GUARD",
  equivalent_guard_file: "pkg/guard.ts", equivalent_guard_quote: "alreadyValidated(input)" })] });
assert.deepEqual(check(py({ mutations: [mutation()] }), defensiveLegacy), []);
''' + FOOTER)


def test_dynamic_run_mutations_four_states():
    """D04：成功写入、空声明删除、缺清单与锚点失败均不残留陈旧卡片。"""
    probe(FIXTURE + r'''
const { execFileSync } = await import("node:child_process");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { newTaskState } = await import("./packages/hub/src/taskstate.ts");
const { REAL_GATE_POST_DEPS, runMutations } = await import("./packages/hub/src/gatepost.ts");
const hub = new Hub(root); hub.ensure();
execFileSync("git", ["init", "-q"], { cwd: workspace });
execFileSync("git", ["config", "user.name", "T117"], { cwd: workspace });
execFileSync("git", ["config", "user.email", "t117@example.invalid"], { cwd: workspace });
execFileSync("git", ["add", "."], { cwd: workspace });
execFileSync("git", ["commit", "-qm", "base"], { cwd: workspace });
const runDir = join(root, "run"); mkdirSync(runDir);
writeFileSync(join(runDir, "scope.json"), JSON.stringify({ files: [{ path: "pkg/a.ts", status: "M" }] }), "utf8");
writeFileSync(join(runDir, "candidate.patch"), "diff --git a/pkg/a.ts b/pkg/a.ts\n--- a/pkg/a.ts\n+++ b/pkg/a.ts\n@@ -1,3 +1,3 @@\n // header\n-const value = 1;\n+const value = 2;\n", "utf8");
const stageDir = join(root, "stage"); mkdirSync(stageDir);
const makeTs = () => {
  const ts = newTaskState("T117", "a3", "A3", "0".repeat(40), false, "2026-12-27T00:00:00Z");
  ts.get("exec").set("run_dir", runDir);
  ts.get("gate_post").set("equivalent_declarations", [py({ name: "stale" })]);
  return ts;
};
const spec = (extra = {}) => ({ commands: [{ id: "W1", argv: ["python", "-c", "assert True"] }],
  mutations: [{ name: "equiv", file: "pkg/a.ts", old: "const value = 1;", new: "const value = 2;",
    equivalent: "same observable result", ...extra }] });
const out = () => py({ mutation_spec_file: "mutation-spec.json", mutation_meta: [meta()],
  unmutated: [{ file: "pkg/guard.ts", reason: "no executable mutation here" }] });
let anchorCode = 0;
const deps = { ...REAL_GATE_POST_DEPS, runPd: async (_hub, args) => {
  if (args.includes("--check-anchors")) return [anchorCode, anchorCode === 0 ? "OK" : "MISMATCH M1 const value = 1;"];
  const specIdx = args.indexOf("--spec"), outIdx = args.indexOf("--out");
  mkdirSync(args[outIdx + 1], { recursive: true });
  writeFileSync(join(args[outIdx + 1], "mutations.json"), JSON.stringify({ counts: { caught: 1 },
    results: [{ id: "equiv", status: "caught" }] }), "utf8");
  void specIdx; return [0, "caught equiv"];
} };
writeFileSync(join(workspace, "mutation-spec.json"), JSON.stringify(spec()), "utf8");
const successTs = makeTs();
assert.deepEqual(await runMutations(hub, successTs, workspace, stageDir, out(), deps), []);
let rows = successTs.get("gate_post").get("equivalent_declarations");
assert.equal(rows.length, 1); assert.equal(rows[0].get("name"), "equiv");
assert.equal(rows[0].get("mutant_start_line"), 2n);
writeFileSync(join(workspace, "mutation-spec.json"), JSON.stringify(spec({ equivalent: "" })), "utf8");
const emptyTs = makeTs();
const nonEquivOut = py({ mutation_spec_file: "mutation-spec.json", mutation_meta: [meta("equiv", { equivalent_kind: "NONE", equivalent_guard_file: "", equivalent_guard_quote: "" })], unmutated: [{ file: "pkg/guard.ts", reason: "no executable mutation here" }] });
assert.deepEqual(await runMutations(hub, emptyTs, workspace, stageDir, nonEquivOut, deps), []);
assert.equal(emptyTs.get("gate_post").has("equivalent_declarations"), false, "空声明删除旧键");
const missingTs = makeTs(); rmSync(join(workspace, "mutation-spec.json"));
assert.ok((await runMutations(hub, missingTs, workspace, stageDir, py({ mutation_spec_file: "mutation-spec.json" }), deps)).length > 0);
assert.equal(missingTs.get("gate_post").has("equivalent_declarations"), false, "早期失败清理陈旧键");
writeFileSync(join(workspace, "mutation-spec.json"), JSON.stringify(spec()), "utf8");
anchorCode = 1;
const anchorTs = makeTs();
assert.ok((await runMutations(hub, anchorTs, workspace, stageDir, out(), deps)).length > 0);
assert.equal(anchorTs.get("gate_post").has("equivalent_declarations"), false, "锚点失败不得写卡片");
''' + FOOTER)


def test_dynamic_engine_and_contract_suite_execution_wiring():
    """D06：Engine 两条现役路径都触发核销；六组新测试真实执行且无 skip。"""
    probe(FIXTURE + r'''
const { execFileSync } = await import("node:child_process");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { Engine } = await import("./packages/hub/src/engine.ts");
const { newTaskState } = await import("./packages/hub/src/taskstate.ts");
const hub = new Hub(root); hub.ensure();
const engine = new Engine(hub);
const declaration = py({ name: "equiv", file: "pkg/a.ts", old_snippet: "const value = 1;",
  equivalent_kind: "EXHAUSTIVE_NEVER_BRANCH" });
for (const mode of ["whitebox_mutate", "contract_checks"]) {
  const ts = newTaskState("T117", "a3", "A3", "0".repeat(40), false, "2026-12-27T00:00:00Z");
  ts.set("gate_post_mode", mode);
  ts.get("gate_post").set("equivalent_declarations", [declaration]);
  const problems = await engine.verifyDelivery(ts, "audit-sonnet", "7-audit-post",
    py({ review_schema_v2: true }), py({ 结论: "通过", 退回: "无", 阻塞项: "无" }));
  if (mode === "contract_checks") {
    assert.deepEqual(problems, [], "contract_checks 省略 rulings 必须按合同第 6 节第 4 步放行");
    assert.equal(problems.some((p) => p.includes("equivalence_rulings 缺少 mutation_name=")), false,
      "省略 rulings 不得误报成普通 1:1 缺少项");
    const explicitEmpty = await engine.verifyDelivery(ts, "audit-sonnet", "7-audit-post",
      py({ review_schema_v2: true, equivalence_rulings: [] }), py({ 结论: "通过", 退回: "无", 阻塞项: "无" }));
    assert.deepEqual(explicitEmpty, [], "contract_checks 显式空 rulings 必须放行");
    const forbidden = await engine.verifyDelivery(ts, "audit-sonnet", "7-audit-post",
      py({ review_schema_v2: true, equivalence_rulings: [py({ mutation_name: "equiv", ruling: "UPHOLD_EQUIVALENT" })] }),
      py({ 结论: "通过", 退回: "无", 阻塞项: "无" }));
    assert.ok(forbidden.some((p) => p.includes("equivalence_rulings 必须省略或写 []")),
      `contract_checks 非空 rulings 精确模式归因: ${forbidden.join(" | ")}`);
    assert.equal(forbidden.some((p) => p.includes("equivalence_rulings 缺少 mutation_name=")), false,
      "不得把 contract_checks 模式错误误报成普通 1:1 缺少项");
  } else {
    assert.ok(problems.some((p) => p.includes("equivalence_rulings 缺少 mutation_name=equiv")), `${mode}: ${problems.join(" | ")}`);
  }
}
const suite = "packages/hub/test/audit-equivalence-rulings.test.ts";
const suitePath = join(process.cwd(), suite);
assert.ok((await import("node:fs")).existsSync(suitePath), "合同第 8 节六组新测试文件必须存在");
const source = (await import("node:fs")).readFileSync(suitePath, "utf8");
assert.equal(/\btest\.(skip|only|todo)\b|\.(skip|only|todo)\(/.test(source), false);
const runSuite = (preload) => {
  const args = ["test", "--max-concurrency", "4", "--timeout", "30000"];
  if (preload) args.push("--preload", preload);
  args.push(suite);
  const result = Bun.spawnSync(["bun", ...args], { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" });
  return { code: result.exitCode, output: Buffer.from(result.stdout).toString("utf8") + Buffer.from(result.stderr).toString("utf8") };
};
const baseline = runSuite();
assert.equal(baseline.code, 0, `候选六组测试必须先真实全绿\n${baseline.output}`);
assert.match(baseline.output, /[1-9]\d* pass/);
assert.equal(/^\((?:fail|skip|todo)\)|^\s*[1-9]\d* (?:fail|skip|todo)\b/m.test(baseline.output), false, baseline.output);
// B8：固定标题、注释和业务字符串不是覆盖。逐组把合同公开入口换成哨兵；
// 只有该组真实 Bun 用例死于观察哨兵结果的业务断言，才证明场景执行并观察结果。
const tsMod = await import("typescript");
const ts = tsMod.default ?? tsMod;
const parsed = ts.createSourceFile(suite, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
assert.equal((parsed.parseDiagnostics ?? []).length, 0, "六组测试必须是可解析的 TypeScript");
const describes = parsed.statements.filter((n) => ts.isExpressionStatement(n) && ts.isCallExpression(n.expression) &&
  n.expression.arguments.length >= 2 && n.expression.arguments[0] && ts.isStringLiteralLike(n.expression.arguments[0]));
assert.equal(describes.length, 6, "合同第 8 节恰好六个顶层 describe");
const targets = [
  { module: "packages/hub/src/schema.ts", name: "schemaProblems", kind: "array" },
  { module: "packages/hub/src/turn.ts", name: "readDraftDeliverable", kind: "map" },
  { module: "packages/hub/src/delivery.ts", name: "deliveredOutput", kind: "tuple" },
  { module: "packages/broker/src/adjudicator.ts", name: "BrokerAdjudicator", method: "handleRpc", kind: "rpc" },
  { module: "packages/hub/src/mutation-quota.ts", name: "mutationQuotaProblems", kind: "array" },
  { module: "packages/hub/src/mutation-quota.ts", name: "extractEquivalentDeclarations", kind: "declarations" },
  { module: "packages/hub/src/gatepost.ts", name: "runMutations", kind: "array" },
  { module: "packages/hub/src/prompt.ts", name: "turnPrompt", kind: "string" },
  { module: "packages/hub/src/audit-forensics.ts", name: "verifyEquivalenceRulings", kind: "array" },
  { module: "packages/hub/src/engine.ts", name: "Engine", method: "verifyDelivery", kind: "array" },
  { module: "packages/hub/src/audit-forensics.ts", name: "verifyAuditPostForensics", kind: "array" },
];
const sentinel = "__T117_UNOBSERVED_ENTRY__";
for (let group = 0; group < 6; group += 1) {
  const title = describes[group].expression.arguments[0].text;
  const groupTargets = targets.filter((_target, index) =>
    group === 0 ? index < 4 : group === 1 ? index === 4 : group === 2 ? index === 5 :
    group === 3 ? index >= 6 && index <= 7 : group === 4 ? index === 8 : index >= 9);
  for (const [targetIndex, target] of groupTargets.entries()) {
    const preload = join(root, `t117-stub-${group}-${targetIndex}.ts`);
    writeFileSync(preload, `
import { mock } from "bun:test";
import { pathToFileURL } from "node:url";
const modulePath = ${JSON.stringify(join(process.cwd(), target.module))};
const actual = await import(pathToFileURL(modulePath).href);
const sentinel = ${JSON.stringify(sentinel)};
const fixed = ${JSON.stringify(target.kind)} === "rpc"
  ? { result: { ok: sentinel, code: sentinel, error: { message: sentinel } }, state_version: 2, event_seq: 1 }
  : ${JSON.stringify(target.kind)} === "map" ? new Map([[sentinel, true]])
  : ${JSON.stringify(target.kind)} === "declarations" ? [new Map([[sentinel, sentinel]])]
  : ${JSON.stringify(target.kind)} === "tuple" ? [sentinel]
  : ${JSON.stringify(target.kind)} === "string" ? sentinel : [sentinel];
const entry = actual[${JSON.stringify(target.name)}];
const replacement = ${JSON.stringify(target.method ?? null)} !== null
  ? class extends entry { async [${JSON.stringify(target.method)}]() { return fixed; } }
  : (...args) => fixed;
const stubbed = { ...actual, [${JSON.stringify(target.name)}]: replacement };
await mock.module(modulePath, () => stubbed);
`, "utf8");
    const mutated = runSuite(preload);
    assert.notEqual(mutated.code, 0, `第 ${group + 1} 组 ${target.name} 哨兵未被观察：入口调用未影响业务断言`);
    assert.ok(mutated.output.includes(sentinel), `第 ${group + 1} 组 ${target.name} 失败须显示哨兵业务值\n${mutated.output}`);
    // Bun 1.x 把错误详情打印在 (fail) 标题之前；按上一条状态行到当前行归属。
    const markers = [...mutated.output.matchAll(/^\((pass|fail|skip|todo)\) (.*)$/gm)];
    const failures = [];
    for (let i = 0; i < markers.length; i += 1) {
      if (markers[i][1] !== "fail" || !markers[i][0].includes(title)) continue;
      const start = i === 0 ? 0 : markers[i - 1].index + markers[i - 1][0].length;
      failures.push(mutated.output.slice(start, markers[i].index + markers[i][0].length));
    }
    const sawExpectation = failures.some((text) =>
      /(?:error: (?:expect|AssertionError)|AssertionError|Expected values to be strictly equal)/.test(text));
    assert.ok(failures.some((text) => text.includes(sentinel)) && (sawExpectation || failures.some((text) =>
      /error:.*Expected|expect\(/.test(text))),
      `第 ${group + 1} 组 ${target.name} 必须死于真实业务断言而非夹具/语法错误\n${mutated.output}`);
  }
}
''' + FOOTER)


def test_dynamic_gate_compat_single_line_and_zero_totals():
    """D07：固定基线→候选仅 T111 第 63 行变化，真实兼容报告合法 0/0、非法非零。"""
    old = '"NONE", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD",'
    new = ', '.join(json.dumps(kind) for kind in KINDS) + ','
    probe(FIXTURE + r'''
const old = `"NONE", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD",`;
const next = `"NONE", "DEAD_DEFENSIVE_BRANCH", "OBSERVATIONALLY_IDENTICAL_MATH", "NON_CONTRACTUAL_LOG_OR_METRIC", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD",`;
const { readFileSync, writeFileSync } = await import("node:fs");
const { execFileSync } = await import("node:child_process");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { newTaskState } = await import("./packages/hub/src/taskstate.ts");
const { gateCompatReport, gateHunks } = await import("./packages/hub/src/exec.ts");
const fixedBase = "4454632bf9a7";
const repo = join(process.cwd(), "..");
const t111File = "tests/test_gate_t111_baseline.py";
const baselineT111 = execFileSync("git", ["show", `${fixedBase}:${t111File}`],
  { cwd: repo, encoding: "utf8", windowsHide: true });
const t111 = readFileSync(join(repo, t111File), "utf8");
assert.equal(baselineT111.split(old).length - 1, 1, "固定基线 T111 仅一处旧枚举行");
const baseLines = baselineT111.split(/\r?\n/), candidateLines = t111.split(/\r?\n/);
assert.equal(candidateLines.length, baseLines.length, "T111 单物理行替换不增删行");
const changed = candidateLines.flatMap((line, i) => line === baseLines[i] ? [] : [i + 1]);
assert.deepEqual(changed, [63], "固定基线到候选仅 T111 第 63 行变化");
assert.equal(baseLines[62], `        ${old}`);
assert.equal(candidateLines[62], `        ${next}`);
assert.equal(t111.includes("\r\n"), true, "T111 保留工作区原 CRLF 换行风格");
assert.equal(/^[^\r\n]*\n/.test(t111), false, "不得引入裸 LF 换行");
const gateSchema = JSON.parse(readFileSync(join(repo, "scripts", "hub", "schemas", "gate.json"), "utf8"));
assert.deepEqual(gateSchema.properties.mutation_meta.items.properties.equivalent_kind.enum,
  next.slice(0, -1).split(", ").map((v) => JSON.parse(v)), "T111 对账依赖的七枚举已落地");
const hub = new Hub(workspace); hub.ensure();
execFileSync("git", ["init", "-q"], { cwd: workspace });
execFileSync("git", ["config", "user.name", "T117"], { cwd: workspace });
execFileSync("git", ["config", "user.email", "t117@example.invalid"], { cwd: workspace });
mkdirSync(join(workspace, "tests"), { recursive: true });
const currentGate = "tests/test_gate_t117_baseline.py";
writeFileSync(join(workspace, t111File), baselineT111, "utf8");
writeFileSync(join(workspace, currentGate), "# current gate base\n", "utf8");
execFileSync("git", ["add", "."], { cwd: workspace });
execFileSync("git", ["commit", "-qm", "base"], { cwd: workspace });
const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, encoding: "utf8" }).trim();
writeFileSync(join(workspace, t111File), t111, "utf8");
writeFileSync(join(workspace, currentGate), "# current gate candidate\n", "utf8");
execFileSync("git", ["add", "."], { cwd: workspace });
execFileSync("git", ["commit", "-qm", "compat"], { cwd: workspace });
const tree = execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, encoding: "utf8" }).trim();
const ts = newTaskState("T117", "a3", "A3", base, false, "2026-12-27T00:00:00Z");
const hunks = gateHunks(hub, ts, base, tree);
assert.equal(hunks.length, 1, "真实非空旧门禁 diff 且当前 T117 门禁被排除");
assert.equal(hunks[0].file, t111File); assert.equal(hunks[0].line, 63);
assert.deepEqual(hunks[0].old, [`        ${old}`]);
assert.deepEqual(hunks[0].new, [`        ${next}`]);
const runDir = join(root, "run"); mkdirSync(runDir);
writeFileSync(join(runDir, "candidate.json"), JSON.stringify({ base, tree }), "utf8");
const compatRow = { file: t111File,
  test: "tests/test_gate_t111_baseline.py::test_static_gate_and_audit_schemas_extend_without_changing_required", old, new: next };
const writePlan = () => writeFileSync(join(runDir, "plan.md"),
  `## 门禁推代对照（内核附，合同端交的 gate_compat）\n\n\`\`\`json\n${JSON.stringify(compatRow)}\n\`\`\`\n`, "utf8");
writePlan();
const report = gateCompatReport(hub, ts, runDir); assert.ok(report);
assert.equal(report[1].get("unlisted_total"), 0n, "合法单行替换无未列出改动");
assert.equal(report[1].get("unchanged_total"), 0n, "合法单行替换无未执行声明");
writeFileSync(join(workspace, t111File), `${t111}\n# T117 unlisted illegal edit\n`, "utf8");
execFileSync("git", ["add", "."], { cwd: workspace });
execFileSync("git", ["commit", "-qm", "illegal"], { cwd: workspace });
const badTree = execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, encoding: "utf8" }).trim();
writeFileSync(join(runDir, "candidate.json"), JSON.stringify({ base, tree: badTree }), "utf8");
const badReport = gateCompatReport(hub, ts, runDir); assert.ok(badReport);
assert.ok(badReport[1].get("unlisted_total") > 0n, "额外非法改动必须产生非零 unlisted_total");
''' + FOOTER)


def test_dynamic_rulings_cover_one_to_one_and_return_verdict_lock():
    """D05：历史豁免、contract_checks/返工豁免、通过必填与漏重多 1:1。"""
    probe(FIXTURE + r'''
const f = await import("./packages/hub/src/audit-forensics.ts");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
assert.equal(typeof f.verifyEquivalenceRulings, "function");
const hub = new Hub(root);
const declaration = py({ name: "equiv", file: "pkg/a.ts", equivalent_kind: "EXHAUSTIVE_NEVER_BRANCH",
  old_snippet: "const value = 1;", guard_file: "pkg/guard.ts", guard_quote: "alreadyValidated(input)" });
const state = (extra = {}) => py({ gate_post: { equivalent_declarations: [declaration] }, ...extra });
const ruling = (extra = {}) => py({ mutation_name: "equiv", ruling: "UPHOLD_EQUIVALENT",
  proof_file: "pkg/guard.ts", non_self_proof_quote: "alreadyValidated(input)",
  counterexample_or_guard_note: "Input is validated upstream before this branch executes.", ...extra });
const fields = (verdict = "通过") => py({ 结论: verdict, 退回: "执行端", 阻塞项: "counterexample found" });
const run = (verdict = "通过", out = py({ equivalence_rulings: [ruling()] }), ts = state()) =>
  f.verifyEquivalenceRulings(hub, ts, "7-audit-post", verdict, fields(verdict), out);
const has = (problems, ...texts) => texts.forEach((text) => assert.ok(problems.some((p) => p.includes(text)), `${text}: ${problems.join(" | ")}`));
assert.deepEqual(f.verifyEquivalenceRulings(hub, new Map(), "4-audit-pre", "通过", fields(), new Map()), []);
assert.deepEqual(f.verifyEquivalenceRulings(hub, py({ gate_post: {} }), "7-audit-post", "通过", fields(), new Map()), []);
assert.deepEqual(run("返工", new Map()), [], "返工无显式 rulings 豁免");
assert.deepEqual(run("通过", new Map(), py({ gate_post: { equivalent_declarations: [] } })), []);
has(run("通过", py({ equivalence_rulings: [ruling()] }), py({ gate_post: { equivalent_declarations: [] } })),
  "当前没有待核销的 equivalent 存活变异声明", "equivalence_rulings 必须省略或写 []");
const cc = state({ gate_post_mode: "contract_checks" });
assert.deepEqual(run("通过", new Map(), cc), [], "contract_checks 省略 rulings 放行");
assert.deepEqual(run("通过", py({ equivalence_rulings: [] }), cc), [], "contract_checks 显式空 rulings 放行");
const ccProblems = run("通过", py({ equivalence_rulings: [ruling()] }), cc);
has(ccProblems, "equivalence_rulings 必须省略或写 []");
assert.equal(ccProblems.some((p) => p.includes("equivalence_rulings 缺少 mutation_name=")), false,
  "contract_checks 非空 rulings 不得落入普通 1:1 缺少项分支");
has(run("通过", "bad"), "equivalence_rulings 必须是数组");
for (const out of [new Map(), py({ equivalence_rulings: [] })]) {
  has(run("通过", out), "结论为通过时", "equivalence_rulings", "mutation_name", "精确 1:1");
}
has(run("通过", new Map()), "equivalence_rulings 缺少 mutation_name=equiv", "精确 1:1");
has(run("通过", py({ equivalence_rulings: [ruling(), ruling()] })), "重复的 mutation_name=equiv");
has(run("通过", py({ equivalence_rulings: [ruling({ mutation_name: "other" })] })), "多出未声明的 mutation_name=other");
has(run("通过", py({ equivalence_rulings: ["bad"] })), "必须是对象");
has(run("通过", py({ equivalence_rulings: [ruling({ ruling: "BAD" })] })), "ruling 非法");
has(run("通过", py({ equivalence_rulings: [ruling({ ruling: "OVERTURN_NOT_EQUIVALENT" })] })),
  "OVERTURN_NOT_EQUIVALENT", "禁止判", "通过", "返工", "战后门禁", "执行端");
''' + FOOTER)


def test_dynamic_ruling_proof_safety_non_self_guard_and_a2_concat():
    """D05：proof 原文/路径、note 码点、UPHOLD 自指锁及 A2 错误稳定并存。"""
    probe(FIXTURE + r'''
const f = await import("./packages/hub/src/audit-forensics.ts");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
assert.equal(typeof f.verifyEquivalenceRulings, "function", "PS-2 核销入口已导出");
const hub = new Hub(root);
const post = join(root, "post-attempt-001");
mkdirSync(join(post, "pkg"), { recursive: true });
writeFileSync(join(post, "pkg", "a.ts"), "const value = 1;\n");
writeFileSync(join(post, "pkg", "guard.ts"), "// guard\nif (alreadyValidated(input)) return;\n");
writeFileSync(join(post, "pkg", "proof.md"), "## Evidence\nThe upstream validator covers this branch before execution.\n");
const declaration = (extra = {}) => py({ name: "equiv", file: "pkg/a.ts",
  equivalent_kind: "EXHAUSTIVE_NEVER_BRANCH", old_snippet: "const value = 1;", ...extra });
const ts = (kind = "EXHAUSTIVE_NEVER_BRANCH") => py({ exec: { run_dir: join(root, "attempt-001") },
  workspaces: { "post-attempt-001": { path: post } },
  gate_post: { equivalent_declarations: [declaration({ equivalent_kind: kind })] } });
const note = "Upstream validation makes this guard unreachable.";
const ruling = (extra = {}) => py({ mutation_name: "equiv", ruling: "UPHOLD_EQUIVALENT",
  proof_file: "pkg/guard.ts", non_self_proof_quote: "alreadyValidated(input)",
  counterexample_or_guard_note: note, ...extra });
const fields = (verdict = "通过") => py({ 结论: verdict, 退回: "执行端", 阻塞项: "equivalent mutant survives" });
const run = (rows, verdict = "通过", state = ts(), suffix = "7-audit-post") =>
  f.verifyEquivalenceRulings(hub, state, suffix, verdict, fields(verdict), py({ equivalence_rulings: rows }));
const has = (problems, ...texts) => texts.forEach((text) => assert.ok(problems.some((p) => p.includes(text)), `${text}: ${problems.join(" | ")}`));
assert.deepEqual(run([ruling()]), []);
assert.deepEqual(run([ruling({ proof_file: "src/pkg/guard.ts" })]), [], "proof src/ 回退");
assert.deepEqual(run([ruling({ proof_file: "src/pkg/a.ts", non_self_proof_quote: "const value = 1;" })], "返工",
  ts("NON_CONTRACTUAL_LOG_OR_METRIC")), [], "日志分类仅豁免自指锁");
for (const proof of ["pkg/missing.ts", "../outside.ts", "pkg", ""]) {
  has(run([ruling({ proof_file: proof })]), "proof_file");
}
has(run([ruling({ proof_file: "pkg/guard.ts", non_self_proof_quote: "notInThisFile" })]),
  "non_self_proof_quote 未在 pkg/guard.ts 命中（归一化后至少 6 个非空白字符）");
has(run([ruling({ counterexample_or_guard_note: "short" })]), "counterexample_or_guard_note", "10");
has(run([ruling({ counterexample_or_guard_note: "x".repeat(261) })]), "counterexample_or_guard_note", "260");
has(run([ruling({ counterexample_or_guard_note: "```ts\nconst value = 1;\n```" })]), "counterexample_or_guard_note 违反禁代码泄漏约束：");
assert.deepEqual(run([ruling({ counterexample_or_guard_note: "😀".repeat(10) })]), [], "note 按码点计长");
for (const quote of ["const value = 1;", "value = 1;", "const value = 1; return;"]) {
  has(run([ruling({ proof_file: "pkg/a.ts", non_self_proof_quote: quote })]),
    "equivalence_rulings[equiv]", "non_self_proof_quote 不能仅复读该变异自身的 old");
}
assert.deepEqual(run([ruling({ proof_file: "pkg/proof.md",
  non_self_proof_quote: "upstream validator covers this branch" })]), [], "真实外部守卫");
const missingWorktree = py({ exec: { run_dir: join(root, "attempt-001") }, workspaces: {} });
has(run([ruling()], "通过", missingWorktree), "终审找不到候选工作树");
const row = py({ blocker_id: "B1", return_target: "执行端", blocker_kind: "EQUIVALENT_MUTANT_FALLACY",
  clause_or_mutant_id: "equiv", normative_quote: "MUTATION_EQUIVALENCE_CHALLENGE", target_file: "pkg/a.ts",
  target_quote: "const value = 1;", counterexample_input: "An input reaches this supposedly unreachable branch", corrupted_state: "Observable output changes and the mutation survives" });
const both = f.verifyAuditPostForensics(hub, ts(), "7-audit-post", "返工", fields("返工"),
  py({ structured_blockers: [row], equivalence_rulings: [ruling({ proof_file: "pkg/a.ts", non_self_proof_quote: "const value = 1;" })] }));
assert.ok(both.some((p) => p.includes("EQUIVALENT_MUTANT_FALLACY") || p.includes("structured_blockers")), both.join(" | "));
assert.ok(both.some((p) => p.includes("equivalence_rulings[equiv]")), both.join(" | "));
const errors = both.filter((p) => p.includes("equivalence_rulings[equiv]")).join("\n");
const a2Errors = both.filter((p) => !p.includes("equivalence_rulings[equiv]")).join("\n");
assert.ok(a2Errors.length > 0);
''' + FOOTER)
