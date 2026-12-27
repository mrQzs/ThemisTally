"""T111 黑盒基准：动态配额、deselect 真实矩阵协议与终审逐条裁决。

新模块只在用例内部导入；基线上的失败是缺少目标的探针短路，
正例哨兵补丁上则必须死于真实业务断言。Schema 与包导出用静态断言。
"""

import json
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
GATE_SCHEMA = "scripts/hub/schemas/gate.json"
AUDIT_SCHEMA = "scripts/hub/schemas/audit.json"
PACKAGE = "ts/packages/hub/package.json"
ALLOWED_SCHEMA_KEYS = {
    "type", "properties", "required", "additionalProperties", "enum", "const",
    "items", "minLength", "maxLength", "pattern", "description",
}


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def check_schema_keywords(node):
    assert isinstance(node, dict) and set(node) <= ALLOWED_SCHEMA_KEYS
    for value in node.get("properties", {}).values():
        check_schema_keywords(value)
    if "items" in node:
        check_schema_keywords(node["items"])


def probe(body, timeout=60):
    header = (
        'import assert from "node:assert/strict";\n'
        'import * as q from "./packages/hub/src/mutation-quota.ts";\n'
    )
    return run_bun_probe(header + body, cwd=str(TS), timeout=timeout)


def test_static_gate_and_audit_schemas_extend_without_changing_required():
    """B9/D09：新增旁路字段、枚举与三锚点，保留 11 关键字和原必填。"""
    gate = json.loads(read_rel(GATE_SCHEMA))
    audit = json.loads(read_rel(AUDIT_SCHEMA))
    for schema in (gate, audit):
        assert schema["required"] == ["letter", "report", "state"]
        assert schema["additionalProperties"] is False
        check_schema_keywords(schema)
    props = gate["properties"]
    mutation_meta = props["mutation_meta"]
    assert mutation_meta["type"] == "array"
    assert set(mutation_meta["items"]["required"]) == {
        "name", "category", "equivalent_kind", "equivalent_guard_file", "equivalent_guard_quote",
    }
    assert mutation_meta["items"]["additionalProperties"] is False
    mp = mutation_meta["items"]["properties"]
    assert mp["category"]["enum"] == [
        "WIRING_OR_REGISTRATION", "BRANCH_OR_BOUNDARY", "STATE_OR_DATAFLOW", "LITERAL_OR_CONST",
    ]
    assert mp["equivalent_kind"]["enum"] == [
        "NONE", "DEAD_DEFENSIVE_BRANCH", "OBSERVATIONALLY_IDENTICAL_MATH", "NON_CONTRACTUAL_LOG_OR_METRIC", "EXHAUSTIVE_NEVER_BRANCH", "IDEMPOTENT_FAST_PATH", "DEFENSIVE_UPSTREAM_GUARD",
    ]
    defects = props["candidate_defects"]["items"]
    assert defects["required"] == ["test", "contract", "where"]
    assert defects["additionalProperties"] is False
    assert {"dod_id", "normative_quote", "candidate_quote"} <= set(defects["properties"])
    rulings = audit["properties"]["defect_rulings"]["items"]
    assert set(rulings["required"]) == {"test", "ruling", "normative_evidence_quote", "note"}
    assert rulings["properties"]["ruling"]["enum"] == [
        "CONFIRMED_CONTRACT_BUG", "DISMISSED_UNDEFINED_BOUNDARY", "DISMISSED_GATE_TEST_DEFECT",
    ]


def test_static_mutation_quota_package_export():
    """B1：@themis/hub 公开子路径接入新模块。"""
    package = json.loads(read_rel(PACKAGE))
    assert package["exports"].get("./mutation-quota") == "./src/mutation-quota.ts"


FIXTURE = r'''
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { contractPaths } from "./packages/hub/src/contract.ts";

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "themis-t111-"));
  roots.push(root);
  return { root, workspace: join(root, "workspace") };
}
function makeWorkspace(f, files) {
  mkdirSync(f.workspace, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(f.workspace, name)), { recursive: true });
    writeFileSync(join(f.workspace, name), text);
  }
}
function mutation(name, file, old, extra = {}) {
  return new Map([["name", name], ["file", file], ["old", old], ["new", "__BAD__"], ...Object.entries(extra)]);
}
function meta(name, category = {}, equivalentKind = "NONE") {
  return new Map([["name", name], ["category", "BRANCH_OR_BOUNDARY"], ["equivalent_kind", equivalentKind],
    ["equivalent_guard_file", ""], ["equivalent_guard_quote", ""], ...Object.entries(category)]);
}
function problem(input) {
  const result = q.mutationQuotaProblems(input);
  assert.ok(Array.isArray(result), "mutationQuotaProblems 返回问题数组");
  return result;
}
function includesProblem(problems, text) {
  assert.ok(problems.some((p) => p.includes(text)), `缺少问题 ${text}：${problems.join(" | ")}`);
}
try {
'''

FOOTER = r'''
} finally {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
}
'''


def test_dynamic_quota_formula_and_patch_parsing():
    """PS-1/PS-2/PS-7/PS-8：定值公式、CRLF、注释过滤与候选侧区间。"""
    probe(FIXTURE + r'''
  assert.deepEqual(q.computeMutationQuota(0, 999), { minTotal: 0, maxTotal: 4 });
  assert.deepEqual(q.computeMutationQuota(1, 30), { minTotal: 1, maxTotal: 7 });
  assert.deepEqual(q.computeMutationQuota(4, 200), { minTotal: 4, maxTotal: 16 });
  assert.deepEqual(q.computeMutationQuota(30, 150), { minTotal: 30, maxTotal: 34 });
  const patch = [
    "diff --git a/pkg/a.ts b/pkg/a.ts", "--- a/pkg/a.ts", "+++ b/pkg/a.ts",
    "@@ -1,2 +1,7 @@", " context", "-oldDeleted", "+import { x } from './x.ts';",
    "+const a = 1;", "+", "+// comment", "+/* block", "+ * continuation",
    "@@ -20 +25,2 @@", "+const b = 2;", "+const c = 3;",
    "diff --git a/ignored.ts b/ignored.ts", "--- a/ignored.ts", "+++ b/ignored.ts", "@@ -1 +1 @@", "+ignored();",
  ].join("\r\n");
  const stats = q.parseCandidatePatchForQuota(patch, ["pkg/a.ts"]);
  assert.equal(stats.executableLines, 4);
  assert.deepEqual([...stats.executableLinesByFile], [["pkg/a.ts", 4]]);
  assert.deepEqual([...stats.modifiedRanges], [["pkg/a.ts", [[1, 7], [25, 26]]]]);
  assert.equal(stats.hasNewFileOrCrossFileWiring, true);
  const fresh = q.parseCandidatePatchForQuota(
    "diff --git a/pkg/new.ts b/pkg/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/pkg/new.ts\n@@ -0,0 +1,2 @@\n+export const n = 1;\n+// note\n",
    ["pkg/new.ts"]);
  assert.equal(fresh.executableLines, 1);
  assert.equal(fresh.hasNewFileOrCrossFileWiring, true);
  const bareHunk = q.parseCandidatePatchForQuota("--- a/pkg/a.ts\n+++ b/pkg/a.ts\n@@ -4 +4,0 @@\n-old\n", ["pkg/a.ts"]);
  assert.deepEqual([...bareHunk.modifiedRanges], [["pkg/a.ts", [[4, 4]]]], "裸 Hunk 合法，删除区间按 d=max(d,1)");
  for (const text of ["", "not a diff"]) {
    const empty = q.parseCandidatePatchForQuota(text, ["pkg/a.ts"]);
    assert.equal(empty.executableLines, 0);
    assert.equal(empty.modifiedRanges.size, 0);
    assert.equal(empty.executableLinesByFile.size, 0);
    assert.equal(empty.hasNewFileOrCrossFileWiring, false);
  }
''' + FOOTER)


def test_dynamic_quota_problems_enforce_totals_hunks_wiring_and_noise():
    """PS-3/PS-9：总配额、单文件上限、必测接线、噪音与 ±3 行 Hunk。"""
    probe(FIXTURE + r'''
  const f = fixture();
  const lines = Array.from({ length: 15 }, (_, i) => `const line${i + 1} = ${i + 1};`);
  makeWorkspace(f, { "pkg/a.ts": lines.join("\n") + "\n" });
  const patch = "diff --git a/pkg/a.ts b/pkg/a.ts\n--- a/pkg/a.ts\n+++ b/pkg/a.ts\n@@ -5 +5 @@\n-old\n+const line5 = 5;\n";
  const input = { workspace: f.workspace, changedNonTestFiles: ["pkg/a.ts"], patchText: patch, unmutatedCount: 0 };
  assert.deepEqual(problem({ ...input, unmutatedCount: 1, spec: new Map([["mutations", []]]), output: new Map() }), [], "M=0 本身不拒收");
  includesProblem(problem({ ...input, spec: new Map([["mutations", []]]), output: new Map(), changedNonTestFiles: ["pkg/a.ts", "pkg/b.ts"] }), "少于可变异文件数");
  const many = new Map([["mutations", Array.from({ length: 6 }, (_, i) => mutation(`n${i}`, "pkg/a.ts", `const line${i + 1} = ${i + 1};`))]]);
  includesProblem(problem({ ...input, spec: many, output: new Map() }), "超过单文件上限 5");
  includesProblem(problem({ ...input, spec: new Map([["mutations", Array.from({ length: 8 }, (_, i) => mutation(`n${i}`, "pkg/a.ts", `const line${i + 1} = ${i + 1};`))]]), output: new Map() }), "超过本次动态配额上限 6");
  const noisy = new Map([["mutations", [mutation("noise", "pkg/a.ts", "console.info('old');")]]]);
  includesProblem(problem({ ...input, spec: noisy, output: new Map() }), "纯日志输出");
  const wiringPatch = patch + "diff --git a/pkg/new.ts b/pkg/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/pkg/new.ts\n@@ -0,0 +1 @@\n+export const n = 1;\n";
  const wiringInput = { ...input, patchText: wiringPatch, changedNonTestFiles: ["pkg/a.ts", "pkg/new.ts"] };
  includesProblem(problem({ ...wiringInput, spec: many, output: new Map() }), "至少要有 1 条 WIRING_OR_REGISTRATION");
  const wire = mutation("wire", "pkg/new.ts", "export const n = 1;");
  const fakeWire = new Map([["mutations", [wire, mutation("branch", "pkg/a.ts", "const line5 = 5;")]]]);
  assert.ok(!problem({ ...wiringInput, spec: fakeWire, output: new Map() }).some((p) => p.includes("至少要有 1 条")), "无 meta 时 old 接线可满足必测");
  includesProblem(problem({ ...wiringInput, spec: fakeWire, output: new Map([["mutation_meta", [meta("wire", { category: "BRANCH_OR_BOUNDARY" }), meta("branch")]]]) }), "至少要有 1 条 WIRING_OR_REGISTRATION");
  includesProblem(problem({ ...input, spec: fakeWire, output: new Map([["mutation_meta", [meta("wire", { category: "WIRING_OR_REGISTRATION" }), meta("branch", { category: "WIRING_OR_REGISTRATION" })]]]) }), "category 虚标");
  assert.deepEqual(problem({ ...input, spec: fakeWire, output: new Map([["mutation_meta", [meta("wire"), meta("branch")]]]) }), []);
  const outside = new Map([["mutations", [mutation("outside", "pkg/a.ts", "const line1 = 1;")]]]);
  includesProblem(problem({ ...input, spec: outside, output: new Map() }), "未落在本次 candidate.patch 修改区间内");
  const atBoundary = new Map([["mutations", [mutation("edge", "pkg/a.ts", "const line8 = 8;")]]]);
  assert.deepEqual(problem({ ...input, spec: atBoundary, output: new Map() }), [], "Hunk 下 3 行应命中");
  const justOutside = new Map([["mutations", [mutation("far", "pkg/a.ts", "const line9 = 9;")]]]);
  includesProblem(problem({ ...input, spec: justOutside, output: new Map() }), "未落在本次 candidate.patch 修改区间内");
  assert.deepEqual(problem({ ...input, patchText: "", spec: outside, output: new Map() }), [], "无 hunk 时降级");
  assert.deepEqual(problem({ ...input, changedNonTestFiles: [], spec: new Map([["mutations", [mutation("none", "pkg/a.ts", "const line5 = 5;")]]]), output: new Map() }), [], "无跟踪文件时配额为 0..4");
''' + FOOTER)


def test_dynamic_equivalent_and_meta_guards():
    """PS-3：等价双锁、guard 原文反查与 meta/spec 一致性。"""
    probe(FIXTURE + r'''
  const f = fixture();
  makeWorkspace(f, { "pkg/a.ts": "const value = 1;\n", "pkg/guard.ts": "if (alreadyValidated(input)) return;\n" });
  const input = { workspace: f.workspace, changedNonTestFiles: ["pkg/a.ts", "pkg/guard.ts"], patchText: "", unmutatedCount: 0 };
  const normal = mutation("normal", "pkg/a.ts", "const value = 1;");
  const equiv = mutation("equiv", "pkg/a.ts", "const value = 1;", { equivalent: "unreachable in tests" });
  includesProblem(problem({ ...input, spec: new Map([["mutations", [normal, equiv]]]), output: new Map() }), "已有非等价变异");
  includesProblem(problem({ ...input, spec: new Map([["mutations", [equiv, mutation("e2", "pkg/a.ts", "const value = 1;", { equivalent: "same" })]]]), output: new Map() }), "同一文件最多 1 条");
  const twoFiles = [equiv, mutation("e2", "pkg/guard.ts", "if (alreadyValidated(input)) return;", { equivalent: "same" })];
  includesProblem(problem({ ...input, spec: new Map([["mutations", twoFiles]]), output: new Map() }), "全清单 equivalent 变异 2 条，超过上限 1");
  const metaPair = new Map([["mutation_meta", [meta("equiv", {}, "EXHAUSTIVE_NEVER_BRANCH"), meta("e2")]]]);
  includesProblem(problem({ ...input, spec: new Map([["mutations", [equiv]]]), output: metaPair }), "name 集合不一致");
  includesProblem(problem({ ...input, spec: new Map([["mutations", [equiv]]]), output: new Map([["mutation_meta", [meta("equiv")]]]) }), "mutation_meta 标的是 equivalent_kind=NONE");
  includesProblem(problem({ ...input, spec: new Map([["mutations", [normal]]]), output: new Map([["mutation_meta", [meta("normal", {}, "IDEMPOTENT_FAST_PATH")]]]) }), "没有 equivalent 字段");
  const guardMeta = [meta("equiv", { equivalent_kind: "DEFENSIVE_UPSTREAM_GUARD", equivalent_guard_file: "pkg/guard.ts", equivalent_guard_quote: "alreadyValidated(input)" })];
  assert.deepEqual(problem({ ...input, unmutatedCount: 1, spec: new Map([["mutations", [equiv]]]), output: new Map([["mutation_meta", guardMeta]]) }), []);
  const forged = [meta("equiv", { equivalent_kind: "DEFENSIVE_UPSTREAM_GUARD", equivalent_guard_file: "pkg/guard.ts", equivalent_guard_quote: "neverPresentAnywhere" })];
  includesProblem(problem({ ...input, spec: new Map([["mutations", [equiv]]]), output: new Map([["mutation_meta", forged]]) }), "equivalent_guard_quote 在 pkg/guard.ts 里找不到");
  const literalSpec = new Map([["mutations", Array.from({ length: 9 }, (_, i) => mutation(`l${i}`, "pkg/a.ts", "const value = 1;"))]]);
  const literalMeta = new Map([["mutation_meta", Array.from({ length: 9 }, (_, i) => meta(`l${i}`, { category: "LITERAL_OR_CONST" }))]]);
  includesProblem(problem({ ...input, spec: literalSpec, output: literalMeta }), "LITERAL_OR_CONST 类别 9 条，超过上限 2");
''' + FOOTER)


def test_dynamic_candidate_defect_grounding_and_immunity():
    """PS-4：合同/候选双原文、DoD、路径安全、免疫与旧三字段透传。"""
    probe(FIXTURE + r'''
  const f = fixture();
  makeWorkspace(f, { "pkg/a.ts": "export const value = 1;\n" });
  const hub = new Hub(f.root);
  const ts = new Map([["contract", new Map([["key", "t111-grounding"]])]]);
  const [mdPath] = contractPaths(hub, ts);
  mkdirSync(dirname(mdPath), { recursive: true });
  writeFileSync(mdPath, "## Behavior contract\n- 候选必须保留真实业务逻辑。\n\n## Definition of done\n- D01：保留真实业务逻辑。\n\n## Rework\n- 伪造动态依据。\n");
  const test = "tests/test_gate_t111_whitebox.py::test_value";
  const defect = (extra = {}) => new Map([["test", test], ["contract", "候选必须保留真实业务逻辑。"], ["where", "pkg/a.ts:1"], ...Object.entries(extra)]);
  const anchored = defect({ dod_id: "D01", normative_quote: "候选必须保留真实业务逻辑。", candidate_quote: "export const value = 1;" });
  assert.deepEqual(q.validateCandidateDefectsGrounding(hub, ts, f.workspace, [anchored]), []);
  assert.deepEqual(q.validateCandidateDefectsGrounding(hub, ts, f.workspace, [defect()]), [], "历史三字段仍可 grounding");
  assert.deepEqual(q.validateCandidateDefectsGrounding(hub, new Map(), f.workspace, []), [], "空缺陷无需合同");
  const check = (defects, text, state = ts) => includesProblem(q.validateCandidateDefectsGrounding(hub, state, f.workspace, defects), text);
  check([defect({ normative_quote: "完全不在合同里的伪造依据" })], "不是规范合同正文的原文子串");
  check([defect({ dod_id: "D99" })], "dod_id=D99 不在合同 definition_of_done 里");
  check([defect({ where: "../outside.ts:1" })], "不是候选工作区里的相对路径");
  check([defect({ where: "pkg/missing.ts:1" })], "候选文件读不到");
  check([defect({ candidate_quote: "totallyAbsentSymbol()" })], "candidate_quote 在 pkg/a.ts 里找不到");
  check([defect()], "读不到生效合同", new Map([["contract", new Map([["key", "missing"]])]]));
  check([defect()], "此前已被终审裁定", new Map([["contract", ts.get("contract")], ["dismissed_whitebox_tests", ["test_value"]]]));
''' + FOOTER)


def test_dynamic_deselect_spec_derivation_is_immutable_and_targeted():
    """PS-6：只改含白盒路径的命令，成对追加，0 绿灯补 baseline，不改入参。"""
    probe(FIXTURE + r'''
  const whitebox = "tests/test_gate_t111_whitebox.py";
  const baseline = "tests/test_gate_t111_baseline.py";
  const wbCmd = new Map([["argv", ["python", "-m", "pytest", whitebox, "-q"]]]);
  const otherCmd = new Map([["argv", ["python", "-m", "pytest", "tests/other_test.py", "-q"]]]);
  const spec = new Map([["commands", [wbCmd, otherCmd]], ["mutations", []]]);
  const before = structuredClone(spec);
  const nodes = ["tests/test_gate_t111_whitebox.py::test_param[a b]", "tests/test_gate_t111_whitebox.py::test_param[a b]"];
  const zero = q.deriveDeselectedSpec(spec, whitebox, nodes, 0, baseline);
  assert.ok(zero instanceof Map, "派生清单必须是 PyDict/Map");
  assert.deepEqual(zero.get("commands")[0].get("argv"), ["python", "-m", "pytest", whitebox, "-q", "--deselect", nodes[0], baseline]);
  assert.deepEqual(zero.get("commands")[1].get("argv"), otherCmd.get("argv"));
  assert.deepEqual(spec, before, "deriveDeselectedSpec 不得修改入参");
  const positive = q.deriveDeselectedSpec(spec, whitebox, nodes, 2, baseline);
  assert.ok(!positive.get("commands")[0].get("argv").includes(baseline), "有绿灯不得补 baseline");
  const single = q.deriveDeselectedSpec(new Map([["command", wbCmd.get("argv")]]), whitebox, nodes, 1, baseline);
  assert.deepEqual(single.get("command"), ["python", "-m", "pytest", whitebox, "-q", "--deselect", nodes[0]]);
  assert.ok(!single.has("commands"));
  const untouched = q.deriveDeselectedSpec(new Map([["command", otherCmd.get("argv")]]), whitebox, nodes, 0, baseline);
  assert.deepEqual(untouched.get("command"), otherCmd.get("argv"));
''' + FOOTER)


def test_dynamic_defect_rulings_are_one_to_one_and_grounded():
    """PS-5：裁决多重集合 1:1、四字段、三枚举、note 与规范原文。"""
    probe(FIXTURE + r'''
  const body = "## Behavior contract\n- 真实缺陷必须依据合同原文。\n";
  const quote = "真实缺陷必须依据合同原文。";
  const defects = [new Map([["test", "test_a"]]), new Map([["test", "test_b"]])];
  const ruling = (test, value = "DISMISSED_UNDEFINED_BOUNDARY", evidence = "ABSENT_IN_NORMATIVE_CONTRACT") =>
    new Map([["test", test], ["ruling", value], ["normative_evidence_quote", evidence], ["note", "合同没有规定该边界"]]);
  assert.deepEqual(q.defectRulingProblems(body, [], null), []);
  assert.deepEqual(q.defectRulingProblems(body, [], []), []);
  includesProblem(q.defectRulingProblems(body, [], [ruling("x")]), "没有候选缺陷时");
  includesProblem(q.defectRulingProblems(body, defects, null), "defect_rulings 必须是数组");
  includesProblem(q.defectRulingProblems(body, defects, [ruling("test_a")]), "要求 2 条，实际 1 条");
  assert.deepEqual(q.defectRulingProblems(body, defects, [ruling("test_b"), ruling("test_a")]), [], "顺序无关");
  includesProblem(q.defectRulingProblems(body, defects, [ruling("test_a"), ruling("test_a")]), "不一一对应");
  const missingNote = ruling("test_a"); missingNote.delete("note");
  includesProblem(q.defectRulingProblems(body, defects, [missingNote, ruling("test_b")]), "第 1 条缺 note");
  const extra = ruling("test_a"); extra.set("extra", true);
  includesProblem(q.defectRulingProblems(body, defects, [extra, ruling("test_b")]), "第 1 条含多余字段");
  includesProblem(q.defectRulingProblems(body, defects, [ruling("test_a", "UNKNOWN"), ruling("test_b")]), "ruling 只能是");
  const short = ruling("test_a"); short.set("note", "短");
  includesProblem(q.defectRulingProblems(body, defects, [short, ruling("test_b")]), "note 少于 6 个字符");
  includesProblem(q.defectRulingProblems(body, defects, [ruling("test_a", "CONFIRMED_CONTRACT_BUG"), ruling("test_b")]), "确认缺陷必须拿出合同原文依据");
  includesProblem(q.defectRulingProblems(body, defects, [ruling("test_a", "DISMISSED_UNDEFINED_BOUNDARY", "伪造原文依据"), ruling("test_b")]), "不是规范合同正文的原文子串");
  assert.deepEqual(q.defectRulingProblems(body, defects, [ruling("test_a", "CONFIRMED_CONTRACT_BUG", quote), ruling("test_b", "DISMISSED_GATE_TEST_DEFECT", quote)]), []);
''' + FOOTER)


def test_dynamic_runtime_protocol_tokens_reach_role_documents():
    """B10/D10：真实 turnPrompt 与输出常量生效，而非源码注释裸子串。"""
    probe(FIXTURE + r'''
  const { Hub } = await import("./packages/hub/src/mailbox.ts");
  const { turnPrompt } = await import("./packages/hub/src/prompt.ts");
  const { OUTPUT_SPECS, ROLE_EXTRA_OUTPUT } = await import("./packages/hub/src/constants.ts");
  const f = fixture();
  mkdirSync(f.root, { recursive: true });
  const hub = new Hub(f.root);
  hub.ensure();
  for (const id of ["T111", "T111-6-gate-post", "T111-7-audit-post"]) mkdirSync(hub.taskDir(id), { recursive: true });
  writeFileSync(join(hub.taskDir("T111"), "brief.md"), "# Brief\n", "utf8");
  const gp = new Map([
    ["defects", [new Map([["test", "test_value"], ["where", "pkg/a.ts:1"], ["contract", "quote"]])]],
    ["deselected_mutations_ok", true], ["mutate_exec_spec", "stage/mutation-spec-deselected.json"],
  ]);
  const ts = new Map([["task", "T111"], ["title", "Gate Protocol"], ["base_head", "HEAD"],
    ["contract_task", "T111"], ["contract", new Map([["version", 0n]])], ["stages", new Map()],
    ["oracle", new Map()], ["gate_post", gp], ["notes", []], ["audit_pre", new Map()],
    ["workspaces", new Map()], ["audit_post", new Map()], ["exec", new Map()],
    ["reworks", new Map()], ["audit_history", []],
    ["dismissed_whitebox_tests", ["test_dismissed"]], ["advisory_boundary_notes", ["advisory"]]]);
  const gate = turnPrompt(hub, ts, "gate-sonnet", "T111-6-gate-post", [], f.root);
  const audit = turnPrompt(hub, ts, "audit-sonnet", "T111-7-audit-post", [], f.root);
  for (const token of ["mutation_meta", "WIRING_OR_REGISTRATION", "LITERAL_OR_CONST", "--deselect",
    "candidate_quote", "normative_quote", "equivalent", "dod_id", "max(M+4", "ceil(L/25)",
    "run_bun_probe", "run_node_test_probe", "make_vitest_pipeline", "dynamic_tests", "positive.patch",
    "__STUB__", "-999", "assert_case"]) assert.ok(gate.includes(token), `gate 运行时缺 ${token}`);
  for (const token of ["defect_rulings", "CONFIRMED_CONTRACT_BUG", "DISMISSED_UNDEFINED_BOUNDARY",
    "DISMISSED_GATE_TEST_DEFECT", "ABSENT_IN_NORMATIVE_CONTRACT", "deselected_mutations_ok",
    "mutate_exec_spec", "dismissed_whitebox_tests", "advisory_boundary_notes", "equivalent",
    "expect_missed", "unmutated", "public_surface", "bound_surface_ids", "内部实现细节", "公开契约面"])
    assert.ok(audit.includes(token), `audit 运行时缺 ${token}`);
  assert.ok(!audit.includes("有缺陷时不能判通过"), "旧禁通过句不得进入终审提示");
  for (const token of ["mutation_meta", "--deselect", "candidate_quote", "WIRING_OR_REGISTRATION"])
    assert.ok(ROLE_EXTRA_OUTPUT.gate.includes(token), `ROLE_EXTRA_OUTPUT.gate 缺 ${token}`);
  for (const token of ["defect_rulings", "CONFIRMED_CONTRACT_BUG", "deselected_mutations_ok"])
    assert.ok(ROLE_EXTRA_OUTPUT.audit.includes(token), `ROLE_EXTRA_OUTPUT.audit 缺 ${token}`);
  assert.ok(OUTPUT_SPECS.audit.includes("defect_rulings"), "OUTPUT_SPECS.audit 未接入新字段");
''' + FOOTER, timeout=120)


def test_dynamic_audit_post_worker_job_preserves_dismissal_evidence_and_matrix():
    """B8/D07：真实 workerJob 交付时序下就地驳回缺陷并保存矩阵举证。"""
    probe(FIXTURE + r'''
  const { Engine, REAL_ENGINE_DEPS } = await import("./packages/hub/src/engine.ts");
  const { ledgerEvents } = await import("./packages/hub/src/mailbox.ts");
  const { dependents } = await import("./packages/hub/src/taskstate.ts");
  const { STAGE_ORDER } = await import("./packages/hub/src/constants.ts");
  const { initFileAttributes } = await import("@themis/base/native");
  await initFileAttributes();
  const f = fixture();
  mkdirSync(f.root, { recursive: true });
  const hub = new Hub(f.root);
  hub.ensure();
  mkdirSync(hub.taskDir("T111"), { recursive: true });
  mkdirSync(hub.taskDir("T111-7-audit-post"), { recursive: true });
  const [mdPath] = contractPaths(hub, new Map([["contract", new Map([["key", "t111"]])]]));
  mkdirSync(dirname(mdPath), { recursive: true });
  writeFileSync(mdPath, "## Behavior contract\n- 合同未定义该边界，允许驳回越界白盒苛求。\n\n## Definition of done\n- D07：保存真实状态。\n", "utf8");
  const test = "tests/test_gate_t111_whitebox.py::test_boundary";
  const gp = new Map([
    ["ok", false], ["defects", [new Map([["test", test], ["contract", "越界苛求"], ["where", "pkg/a.ts:1"]])]],
    ["deselected_mutations_ok", true], ["mutate_exec_spec", "stage/mutation-spec-deselected.json"],
    ["deselect_nodes", [test]], ["mutation_counts", new Map([["caught", 3]])],
    ["equivalent", ["equiv"]], ["expect_missed", ["missed"]], ["unmutated", ["binary"]],
    ["whitebox_counts", new Map([["passed", 2]])], ["mutate_spec", "stage/mutation-spec.json"],
    ["mutate_record", "stage/mutations.json"], ["whitebox_file", "tests/test_gate_t111_whitebox.py"],
  ]);
  const originalEvidence = [...gp].filter(([key]) => key !== "defects" && key !== "ok");
  const stages = new Map(STAGE_ORDER.map((name) => [name, new Map([["status", name === "7-audit-post" ? "assigned" : "delivered"]])]));
  const ts = new Map([["task", "T111"], ["title", "Audit Lifecycle"], ["status", "active"], ["tier", "L2"],
    ["base_head", "0".repeat(40)], ["contract_task", "t111"],
    ["contract", new Map([["key", "t111"], ["version", 0n], ["validated", true], ["sha256", "a".repeat(64)]])],
    ["stages", stages], ["reworks", new Map()], ["gate_post", gp], ["audit_post", new Map()],
    ["audit_history", []], ["exec", new Map([["run_dir", join(f.root, ".agent/runs/t111/attempt-001")]])],
    ["workspaces", new Map([["post-attempt-001", new Map([
      ["path", f.root], ["commit", "0".repeat(40)], ["patched", true], ["baseline_status", []]])]])], ["notes", []], ["oracle", new Map([["sha", "0".repeat(40)]])]]);
  const state = new Map([["tasks", new Map([["T111", ts]])]]);
  await hub.saveState(state);
  const inbox = hub.inbox("audit-sonnet");
  mkdirSync(inbox, { recursive: true });
  const letterPath = join(inbox, "audit.md");
  writeFileSync(letterPath, ["---", "msg-id: audit-1", "from: womovie-c8", "to: audit-sonnet", "task-id: T111-7-audit-post",
    "in-reply-to: none", "type: 开工", "---", "", "摘要: 终审"].join("\n"), "utf8");
  const ruling = new Map([["test", test], ["ruling", "DISMISSED_UNDEFINED_BOUNDARY"],
    ["normative_evidence_quote", "ABSENT_IN_NORMATIVE_CONTRACT"], ["note", "合同没有规定该边界"]]);
  const output = new Map([["defect_rulings", [ruling]], ["report", "audit report"], ["state", "audit state"],
    ["letter", new Map([["type", "交付"], ["in_reply_to", "audit-1"], ["摘要", "终审通过"], ["提交", "无"],
      ["验证", "通过"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"], ["结论", "通过"], ["退回", "无"], ["阻塞项", "无"]])]]);
  const runner = { turnLimit: null, async run() {
    return new Map([["turn_id", "audit-turn"], ["turn_dir", join(f.root, "turn")], ["violations", []], ["output", output]]);
  } };
  const deps = { ...REAL_ENGINE_DEPS, rolePrompt: () => "role", worktreeRoot: () => f.root,
    ensureWorktree: async () => f.root, applyCandidate: async () => f.root };
  const engine = new Engine(hub, runner, "T111", deps);
  assert.deepEqual(dependents("7-audit-post"), [], "终审没有下游，invalidateAfter 必须为空操作");
  await engine.workerJob(hub.loadState(), "audit-sonnet", [letterPath]);
  const saved = hub.loadState().tasks().get("T111");
  const savedGp = saved.get("gate_post");
  assert.equal(savedGp.get("ok"), true, "真实交付后 gate_post.ok 必须为 true");
  assert.ok(!savedGp.has("defects"), "全部驳回后删 defects");
  assert.deepEqual(savedGp.get("dismissed_defects"), ["[DISMISSED_UNDEFINED_BOUNDARY] " + test + "：合同没有规定该边界"]);
  for (const [key, value] of originalEvidence) assert.deepEqual(savedGp.get(key), value, `矩阵/举证字段被清：${key}`);
  assert.equal(saved.get("audit_post").get("verdict"), "通过");
  assert.deepEqual(saved.get("dismissed_whitebox_tests"), [test]);
  assert.deepEqual(saved.get("advisory_boundary_notes"), ["[DISMISSED_UNDEFINED_BOUNDARY] " + test + "：合同没有规定该边界"]);
  assert.equal(saved.get("audit_history").length, 1);
  assert.equal(saved.get("stages").get("7-audit-post").get("status"), "delivered");
  const events = ledgerEvents(hub).filter((event) => event.get("event") === "audit_post.defects_dismissed");
  assert.equal(events.length, 1, "必须记录驳回事件");
''' + FOOTER, timeout=120)


def test_dynamic_run_mutations_uses_deselected_exec_spec_and_archives_result():
    """PS-10：7 参可选、只改执行清单、重活车道实跑与成功后置标记。"""
    probe(FIXTURE + r'''
  const { runMutations, REAL_GATE_POST_DEPS } = await import("./packages/hub/src/gatepost.ts");
  const f = fixture();
  makeWorkspace(f, { "pkg/a.ts": "const value = 1;\n" });
  const calls = [];
  const stageDir = join(f.root, "stage");
  mkdirSync(stageDir, { recursive: true });
  mkdirSync(join(f.root, "run"), { recursive: true });
  writeFileSync(join(f.root, "run", "scope.json"), JSON.stringify({ files: [{ path: "pkg/a.ts", status: "M" }] }));
  writeFileSync(join(f.root, "run", "candidate.patch"), "diff --git a/pkg/a.ts b/pkg/a.ts\n--- a/pkg/a.ts\n+++ b/pkg/a.ts\n@@ -1 +1 @@\n-const value = 0;\n+const value = 1;\n");
  const hub = new Hub(f.root);
  const gp = new Map();
  gp.set("whitebox_counts", new Map([["passed", 0]]));
  const ts = new Map([["task", "T111"], ["gate_post", gp], ["exec", new Map([["run_dir", join(f.root, "run")]])], ["base_head", "0".repeat(40)], ["contract", new Map([["key", "t111"]])]]);
  const whitebox = "tests/test_gate_t111_whitebox.py";
  const baseline = "tests/test_gate_t111_baseline.py";
  gp.set("whitebox_counts", new Map([["passed", 0]]));
  const spec = new Map([
    ["commands", [new Map([["argv", ["python", "-m", "pytest", whitebox, "-q"]]])]],
    ["mutations", [mutation("value", "pkg/a.ts", "const value = 1;")]],
  ]);
  const output = new Map([["mutation_spec_file", "mutation-spec.json"]]);
  const plain = (value) => JSON.parse(JSON.stringify(value, (_key, item) => item instanceof Map ? Object.fromEntries(item) : item));
  writeFileSync(join(f.workspace, "mutation-spec.json"), JSON.stringify(plain(spec)));
  const record = { code: 0, results: [{ name: "value", status: "caught" }] };
  const deps = {
    ...REAL_GATE_POST_DEPS,
    runPd: async (_hub, args) => {
      calls.push(args);
      if (args.includes("--check-anchors")) return [0, "OK"];
      const specArg = args[args.indexOf("--spec") + 1];
      const execSpec = JSON.parse((await import("node:fs")).readFileSync(specArg, "utf8"));
      if (calls.length === 2) {
        assert.ok(specArg.endsWith("-deselected.json"), "变异必须执行派生清单");
        assert.deepEqual(execSpec.commands[0].argv, ["python", "-m", "pytest", whitebox, "-q", "--deselect", "test_value", baseline]);
        const original = JSON.parse((await import("node:fs")).readFileSync(gp.get("mutate_spec"), "utf8"));
        assert.deepEqual(original.commands[0].argv, ["python", "-m", "pytest", whitebox, "-q"], "原始清单不得写入 deselect");
      } else {
        assert.deepEqual(execSpec, plain(spec), "空 deselect 必须执行原始 mutate_spec");
      }
      mkdirSync(join(args[args.indexOf("--out") + 1]), { recursive: true });
      writeFileSync(join(args[args.indexOf("--out") + 1], "mutations.json"), JSON.stringify(plain(record)));
      return [0, "caught"];
    },
  };
  assert.deepEqual(await runMutations(hub, ts, f.workspace, stageDir, output, deps, ["test_value"]), []);
  assert.equal(gp.get("deselected_mutations_ok"), true);
  assert.deepEqual(gp.get("deselect_nodes"), ["test_value"]);
  assert.ok(gp.get("mutate_exec_spec").endsWith("-deselected.json"));
  assert.ok(calls.some((args) => args.includes("--check-anchors") && args.includes(gp.get("mutate_spec"))));
  assert.equal(calls.length, 2);
  const gp2 = new Map();
  gp2.set("whitebox_counts", new Map([["passed", 1]]));
  const ts2 = new Map([["task", "T111"], ["gate_post", gp2], ["exec", new Map([["run_dir", join(f.root, "run")]])], ["base_head", "0".repeat(40)], ["contract", new Map([["key", "t111"]])]]);
  assert.deepEqual(await runMutations(hub, ts2, f.workspace, stageDir, output, deps, []), [], "空 deselect 兼容旧调用");
  assert.ok(!calls[2].includes("--check-anchors") || calls[2].includes(gp2.get("mutate_spec")));
''' + FOOTER)

