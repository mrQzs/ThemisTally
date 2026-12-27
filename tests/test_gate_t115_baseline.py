"""T115 黑盒基准：一审最小作弊穿透表与全文件可执行断言硬反查。

静态用例绑定合同冻结的公开面、实际提示节点与 Engine 接线；动态用例只在
函数内部导入目标模块。基线应红在业务断言/目标缺失，不由收集失败代替。
"""

import json
import re
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
AUDIT_SCHEMA = "scripts/hub/schemas/audit.json"
PACKAGE = "ts/packages/hub/package.json"
ALLOWED_SCHEMA_KEYS = {
    "type", "properties", "required", "additionalProperties", "enum", "const",
    "items", "minLength", "maxLength", "pattern", "description",
}
MATRIX_FIELDS = {
    "dod_id", "normative_dod_quote", "minimal_stub_hypothesis",
    "killing_test_file", "killing_test_line_or_case", "killing_assertion_quote",
}
SIGNATURES = {
    "stripRepoNavigationIfPresent": "export function stripRepoNavigationIfPresent(normativeText: string): string",
    "blankCommentsPreservingLines": "export function blankCommentsPreservingLines(fullText: string): string",
    "locateAllNormalizedOccurrences": "export function locateAllNormalizedOccurrences(haystack: string, needle: string, minNormalizedChars?: number): Array<{ startLine: number, endLine: number }>",
    "containsExecutableAssertion": "export function containsExecutableAssertion(fullTestText: string, startLine: number, endLine: number): boolean",
    "verifyStubPenetrationMatrix": "export function verifyStubPenetrationMatrix(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[]",
    "verifyAuditPreForensics": "export function verifyAuditPreForensics(hub: Hub, ts: PyDict, verdict: PyValue, fields: PyDict, output: PyValue): string[]",
    "resolveStubPenetrationRows": "export function resolveStubPenetrationRows(hub: Hub, ts: PyDict, output: PyValue): PyDict[]",
    "archiveStubPenetrationEvidence": "export function archiveStubPenetrationEvidence(hub: Hub, ts: PyDict, fields: PyDict, output: PyValue): Promise<string | null>",
}


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def check_schema_keywords(node):
    assert isinstance(node, dict) and set(node) <= ALLOWED_SCHEMA_KEYS
    for value in node.get("properties", {}).values():
        check_schema_keywords(value)
    if "items" in node:
        check_schema_keywords(node["items"])


def forensics_probe(body, timeout=90):
    header = (
        'import assert from "node:assert/strict";\n'
        'import * as f from "./packages/hub/src/audit-forensics.ts";\n'
    )
    return run_bun_probe(header + body, cwd=str(TS), timeout=timeout)


def without_ts_comments(text):
    """静态扫描用的小状态机：保留字符串，去掉注释且保留换行。"""
    out, i, quote = [], 0, None
    while i < len(text):
        ch = text[i]
        if quote:
            out.append(ch)
            if ch == "\\" and i + 1 < len(text):
                i += 1
                out.append(text[i])
            elif ch == quote:
                quote = None
        elif text.startswith("//", i):
            while i < len(text) and text[i] != "\n":
                out.append(" ")
                i += 1
            continue
        elif text.startswith("/*", i):
            out.extend("  ")
            i += 2
            while i < len(text) and not text.startswith("*/", i):
                out.append("\n" if text[i] == "\n" else " ")
                i += 1
            if i < len(text):
                out.extend("  ")
                i += 2
            continue
        elif ch in "\"'`":
            quote = ch
            out.append(ch)
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def export_declarations(source):
    """返回去注释源码里的顶层 export 头部；忽略对象内部的 export 字样。"""
    clean = without_ts_comments(source)
    result = []
    for match in re.finditer(r"(?m)^[ \t]*export\b", clean):
        start = match.start()
        # 跳过参数表与返回类型中的对象/数组花括号，函数体是首个 angle=0 的 `{`。
        open_paren = clean.find("(", start)
        paren_depth, cursor, brace = 0, open_paren, -1
        while cursor < len(clean):
            ch = clean[cursor]
            if ch == "(":
                paren_depth += 1
            elif ch == ")":
                paren_depth -= 1
                if paren_depth == 0:
                    cursor += 1
                    break
            cursor += 1
        angle_depth = 0
        while cursor < len(clean):
            ch = clean[cursor]
            if ch == "<":
                angle_depth += 1
            elif ch == ">":
                angle_depth -= 1
            elif ch == "{" and angle_depth == 0:
                brace = cursor
                break
            elif ch == ";" and angle_depth == 0:
                break
            cursor += 1
        semi = clean.find(";", start)
        if brace < 0 or (0 <= semi < brace):
            result.append(clean[start:semi if semi >= 0 else start + 300].strip())
            continue
        depth, i = 0, brace
        quote = None
        while i < len(clean):
            ch = clean[i]
            if quote:
                if ch == "\\":
                    i += 2
                    continue
                if ch == quote:
                    quote = None
            elif ch in "\"'`":
                quote = ch
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    break
            i += 1
        result.append(re.sub(r"\s+", " ", clean[start:brace].strip()))
    return result


def audit_function_slice(source, name):
    clean = without_ts_comments(source)
    start = clean.index(f"function {name}(")
    following = re.search(r"(?m)^(?:export )?function \w+\(", clean[start + 1:])
    end = start + 1 + following.start() if following else len(clean)
    return clean[start:end]


def test_static_audit_schema_v2_fields_and_keyword_subset():
    """D01：三数组/布尔旁路、六键矩阵与既有必填约束。"""
    schema = json.loads(read_rel(AUDIT_SCHEMA))
    assert schema["required"] == ["letter", "report", "state"]
    assert schema["additionalProperties"] is False
    check_schema_keywords(schema)
    props = schema["properties"]
    assert set(props) >= {"letter", "report", "state", "defect_rulings",
                          "stub_penetration_matrix", "fanout_review_checks", "review_schema_v2"}
    assert props["review_schema_v2"]["type"] == "boolean"
    assert props["review_schema_v2"]["const"] is True
    assert props["review_schema_v2"].get("description")
    row = props["stub_penetration_matrix"]["items"]
    assert row["additionalProperties"] is False
    assert set(row["required"]) == MATRIX_FIELDS
    assert set(row["properties"]) == MATRIX_FIELDS
    expected_limits = {
        "dod_id": (1, 64), "normative_dod_quote": (6, 300),
        "minimal_stub_hypothesis": (8, 240), "killing_test_file": (3, 260),
        "killing_test_line_or_case": (2, 160), "killing_assertion_quote": (6, 360),
    }
    for key, (minimum, maximum) in expected_limits.items():
        assert row["properties"][key]["type"] == "string"
        assert row["properties"][key]["minLength"] == minimum
        assert row["properties"][key]["maxLength"] == maximum
        assert row["properties"][key].get("description")
    fanout = props["fanout_review_checks"]["items"]
    assert fanout["additionalProperties"] is False
    assert set(fanout["required"]) == {"warning_target", "disposition", "evidence_note"}
    assert fanout["properties"]["disposition"]["enum"] == [
        "COMPATIBLE_AS_IS", "REQUIRES_CONTRACT_REWIND",
    ]


def test_static_public_exports_and_double_stage_draft_allowlists():
    """D01/D02：去注释后精确 8 导出、PS-1..PS-8 签名、两阶白名单与自动打标。"""
    package = json.loads(read_rel(PACKAGE))
    assert package["exports"].get("./audit-forensics") == "./src/audit-forensics.ts"
    assert package["exports"].get("./navigation") == "./src/navigation.ts"
    declarations = export_declarations(read_rel("ts/packages/hub/src/audit-forensics.ts"))
    names = []
    for declaration in declarations:
        match = re.match(r"export function (\w+)\(", declaration)
        names.append(match.group(1) if match else declaration)
    assert len(declarations) >= 8, names
    assert set(names) >= set(SIGNATURES)
    for declaration in declarations:
        match = re.match(r"export function (\w+)\(", declaration)
        if match and match.group(1) in SIGNATURES:
            assert declaration == SIGNATURES[match.group(1)]
    for rel in ("ts/packages/broker/src/adjudicator.ts", "ts/packages/hub/src/turn.ts"):
        text = without_ts_comments(read_rel(rel))
        assert "AUDITOR_REVIEW_ARRAY_KEYS" in text
        assert "ALLOWED_AUDITOR_REVIEW_KEYS" in text
        definitions = re.findall(r"const ALLOWED_AUDITOR_REVIEW_KEYS\b[^;]*;", text)
        assert definitions, f"{rel} 未定义 auditor review 白名单"
        assert all("review_schema_v2" not in definition for definition in definitions)
    turn = without_ts_comments(read_rel("ts/packages/hub/src/turn.ts"))
    assert re.search(r'out\.set\(\s*["\']review_schema_v2["\']\s*,\s*true\s*\)', turn)


def test_static_engine_forensics_wiring_and_archive_contract():
    """D05：现役核验链式 concat、终审拒绝与通过后归档。"""
    engine = without_ts_comments(read_rel("ts/packages/hub/src/engine.ts"))
    assert 'from "./audit-forensics.ts"' in engine
    assert ".concat(verifyAuditPreForensics(this.hub, ts, verdict, fields, output))" in engine
    assert 'stub_penetration_matrix 仅用于一审（4-audit-pre），终审请勿填写' in engine
    assert re.search(r"archiveStubPenetrationEvidence\(this\.hub,\s*ts,\s*fields,\s*output\)", engine)
    assert "stub_matrix_verified_count" in engine
    for anchor in (
        'if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];',
        'if (pyEq(verdict, "通过") && pyTruthy(defects())) {',
        'const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects");',
        'auditPre.set("verdict", pyGet(fields, "结论")).set("target", pyGet(fields, "退回"))',
    ):
        assert anchor in engine


def test_static_audit_guidance_preserves_old_tokens_and_declares_sentinels():
    """D06：auditParts 一审段、audit 清单与 worker audit 块绑定提示面。"""
    prompt = read_rel("ts/packages/hub/src/prompt.ts")
    audit_parts = audit_function_slice(prompt, "auditParts")
    pre_branch = audit_parts.split('if (stage === "4-audit-pre")', 1)
    assert len(pre_branch) == 2
    # 节点按下面的 const listed 截止；终审分支、历史与公共面说明不属于一审节点。
    pre_node = pre_branch[1].split("  const listed =", 1)[0]
    for token in ("stub_penetration_matrix", "fanout_review_checks", "1-based",
                  "KERNEL_SCOPE_OR_REVIEW", "KERNEL_MECHANICAL_GATE",
                  "HOLLOW_OR_MISSING_ASSERTION", "review_schema_v2", "run_bun_probe"):
        assert token in pre_node, f"auditParts 一审段节点缺 {token}"
    constants = without_ts_comments(read_rel("ts/packages/hub/src/constants.ts"))
    draft_branch = re.search(r"(?m)^  audit:.*$", constants).group(0)
    for token in ("stub_penetration_matrix", "fanout_review_checks", "review_schema_v2"):
        assert token in draft_branch, f"OUTPUT_SPECS.audit 节点缺 {token}"
    worker = read_rel("scripts/hub/worker.md")
    audit_block = worker.split("<!-- 角色:audit -->", 1)[1].split("<!-- /角色 -->", 1)[0]
    for token in ("stub_penetration_matrix", "fanout_review_checks", "review_schema_v2",
                  "1-based", "KERNEL_SCOPE_OR_REVIEW", "KERNEL_MECHANICAL_GATE",
                  "HOLLOW_OR_MISSING_ASSERTION", "fanout_audit_warnings",
                  "一阶反向引用扇出核查清单", "变异清单修改提醒", "4-audit-pre"):
        assert token in audit_block, f"worker audit 块缺 {token}"


def test_dynamic_blanking_cross_slice_escapes_and_crlf_boundaries():
    """PS-1/PS-2/PS-4：跨切片注释、转义引号、docstring、内嵌探针与 CRLF。"""
    forensics_probe(r'''
const crossSlice = [
  "/* starts before slice",
  "assert(fake); expect(fake).toBe(1);",
  "ends after slice */ assert.equal(real, 1);",
  "/* expect(covered) */",
].join("\n");
assert.equal(f.containsExecutableAssertion(crossSlice, 1, 2), false);
assert.equal(f.containsExecutableAssertion(crossSlice, 1, 3), true);
assert.equal(f.containsExecutableAssertion(crossSlice, 4, 4), false);
assert.equal(f.containsExecutableAssertion('const s = "a\\\"b"; assert.equal(x, 1);', 1, 1), true);
assert.equal(f.containsExecutableAssertion('const s = "a\\\" assert(x) \\\"";', 1, 1), false);
assert.equal(f.containsExecutableAssertion("def test_x():\n    \"\"\"TODO assert fake == 1\"\"\"\n    pass", 2, 2), false);
const probeText = ["run_bun_probe(r\"\"\"", 'console.log("expect(x).toBe(1)");', 'const url = "http://127.0.0.1/#hash";', "assert.equal(a, b);", "\"\"\")"].join("\n");
assert.equal(f.containsExecutableAssertion(probeText, 2, 3), false);
assert.equal(f.containsExecutableAssertion(probeText, 4, 4), true);
const crlf = "// comment assert(fake)\r\nconst s = \"a\\\"b\"; assert.equal(real, 1);\r\n/* block\r\nexpect(fake) */ expect(real).toBe(1);\r\n";
const blanked = f.blankCommentsPreservingLines(crlf);
assert.equal(blanked.length, crlf.length);
assert.equal([...blanked].filter((c) => c === "\r").length, [...crlf].filter((c) => c === "\r").length);
assert.deepEqual([...blanked].map((c, i) => c === "\n" ? i : -1).filter((i) => i >= 0), [...crlf].map((c, i) => c === "\n" ? i : -1).filter((i) => i >= 0));
assert.ok(!blanked.includes("comment assert"));
assert.ok(blanked.includes("assert.equal(real, 1)"));
assert.equal(f.containsExecutableAssertion(crlf, 3, 3), false);
assert.equal(f.containsExecutableAssertion(crlf, 4, 4), true);
assert.deepEqual(f.locateAllNormalizedOccurrences("first line\r\nsecond needle here\r\n", "needle here"), [{startLine: 2, endLine: 2}]);
const nav = "## Repo navigation\n```md\n## not-a-heading\n```\n## Definition of done\n- D01：保留规范。\n";
const stripped = f.stripRepoNavigationIfPresent(nav);
assert.equal(stripped, "## Definition of done\n- D01：保留规范。\n");
assert.equal(f.stripRepoNavigationIfPresent(stripped), stripped);
''')


def test_dynamic_matrix_verification_coverage_sentinels_and_fanout():
    """PS-5/PS-6：1:1 DoD、规范节反查、路径/行号、哨兵与豁免顺序。"""
    forensics_probe(r'''
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { dirname, join } = await import("node:path");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { contractPaths } = await import("./packages/hub/src/contract.ts");
const root = mkdtempSync(join(tmpdir(), "themis-t115-matrix-"));
const hub = new Hub(root);
const py = (v) => { if (v instanceof Map) return v; if (Array.isArray(v)) return v.map(py); if (v && typeof v === "object") return new Map(Object.entries(v).map(([k, x]) => [k, py(x)])); return v; };
const plain = (v) => JSON.parse(JSON.stringify(v, (_k, x) => x instanceof Map ? Object.fromEntries(x) : x));
const quote = "D01：真实断言行必须可执行。";
const testText = ["// same assertion quote", "// same assertion quote", "assert.equal(actual, expected); // same assertion quote", "// same assertion quote", "assert.equal(actual, expected); // same assertion quote"].join("\n");
try {
  const ts = py({ task: "T115", contract_task: "t115-fixture", contract: { key: "t115-fixture", sha256: "a".repeat(64) },
    oracle: { sha: "b".repeat(40) }, workspaces: { gate: { path: join(root, "gate") } } });
  const [md, js] = contractPaths(hub, ts);
  mkdirSync(dirname(md), { recursive: true });
  writeFileSync(md, "## Goal\nD01：真实断言行必须可执行。\n\n## Definition of done\n- D01：真实断言行必须可执行。\n- D02：元数据审查项。\n", "utf8");
  writeFileSync(js, JSON.stringify({ definition_of_done: [
    { id: "D01", evidence: ["V02"] }, { id: "D02", evidence: "scope、review" },
  ] }), "utf8");
  mkdirSync(join(root, "gate", "tests"), { recursive: true });
  writeFileSync(join(root, "gate", "tests", "test_fixture.py"), testText, "utf8");
  const row = py({ dod_id: "D01", normative_dod_quote: quote, minimal_stub_hypothesis: "stub returns wrong fixed sentinel",
    killing_test_file: "tests/test_fixture.py", killing_test_line_or_case: "test_fixture:L3", killing_assertion_quote: "same assertion quote" });
  const metadata = py({ dod_id: "D02", normative_dod_quote: "D02：元数据审查项。", minimal_stub_hypothesis: "mechanical review evidence",
    killing_test_file: "KERNEL_SCOPE_OR_REVIEW", killing_test_line_or_case: "KERNEL_MECHANICAL_GATE", killing_assertion_quote: "KERNEL_MECHANICAL_GATE" });
  const output = py({ stub_penetration_matrix: [row, metadata] });
  const fields = py({ 结论: "通过", 退回: "无", 阻塞项: "无" });
  assert.deepEqual(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output), []);
  assert.deepEqual(f.verifyAuditPreForensics(hub, ts, "通过", fields, output), []);
  const rows = f.resolveStubPenetrationRows(hub, ts, output);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].get("resolved_start_line"), 3);
  assert.equal(rows[0].get("resolved_end_line"), 3);
  assert.equal(rows[1].get("resolved_start_line"), 0);
  assert.equal(rows[1].get("resolved_end_line"), 0);
  assert.deepEqual(f.resolveStubPenetrationRows(hub, ts, py({ stub_penetration_matrix: [] })), []);
  const one = (r) => py({ stub_penetration_matrix: [r] });
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, one(row)).length > 0, "漏 D02 必须拒收");
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, py({ stub_penetration_matrix: [row, row, metadata] })).length > 0, "重复 D01 必须拒收");
  for (const changed of [
    { dod_id: "D99" }, { minimal_stub_hypothesis: "+ return -999" },
    { killing_test_line_or_case: "test_fixture" }, { killing_test_line_or_case: "L4-L2" },
    { killing_test_line_or_case: "L90" }, { killing_test_file: "ts/packages/hub/src/engine.ts" },
    { killing_test_file: "../tests/test_fixture.py" }, { killing_test_file: "C:/tests/test_fixture.py" },
    { killing_test_file: "tests\\test_fixture.py" }, { killing_assertion_quote: "absent assertion quote" },
  ]) assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, one(py({ ...plain(row), ...changed }))).length > 0, JSON.stringify(changed));
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, one(py({
    ...plain(row), killing_test_file: "KERNEL_SCOPE_OR_REVIEW", killing_test_line_or_case: "KERNEL_MECHANICAL_GATE", killing_assertion_quote: "KERNEL_MECHANICAL_GATE"
  }))).length > 0, "业务 DoD 不得使用元数据哨兵");
  const hollow = py({ ...plain(row), killing_test_file: "HOLLOW_OR_MISSING_ASSERTION", killing_test_line_or_case: "HOLLOW_OR_MISSING_ASSERTION", killing_assertion_quote: "HOLLOW_OR_MISSING_ASSERTION" });
  const reworkFields = py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01 缺真实断言" });
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, one(hollow)).length > 0, "通过不得使用空心哨兵");
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "返工", py({ 结论: "返工", 退回: "门禁端", 阻塞项: "未点名" }), one(hollow)).length > 0);
  assert.deepEqual(f.verifyStubPenetrationMatrix(hub, ts, "返工", reworkFields, one(hollow)), []);
  const half = py({ ...plain(hollow), killing_assertion_quote: "assert.equal(actual, expected)" });
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "返工", reworkFields, one(half)).length > 0, "空心哨兵必须成对");
  const d02Hollow = py({ ...plain(hollow), dod_id: "D02" });
  assert.deepEqual(f.verifyStubPenetrationMatrix(hub, ts, "返工", py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D02 缺真实断言" }), one(d02Hollow)), [], "成对空心哨兵指向的 DoD 必须存在");
  const structured = py({ stub_penetration_matrix: [hollow], structured_blockers: [{ nested: ["D01 的断言只指到启动行"] }] });
  assert.deepEqual(f.verifyStubPenetrationMatrix(hub, ts, "返工", py({ 结论: "返工", 退回: "门禁端", 阻塞项: "未点名" }), structured), []);
  assert.deepEqual(f.verifyAuditPreForensics(hub, ts, "返工", py({ 结论: "返工", 退回: "规划端", 阻塞项: "D01" }), py({})), []);
  assert.ok(f.verifyAuditPreForensics(hub, ts, "通过", fields, py({})).length > 0, "通过必须携带非空矩阵");
  const historyTs = py(plain(ts)); historyTs.set("oracle", py({ sha: "b".repeat(40), hotfix_diff: "diff --git a/a b/a" }));
  assert.deepEqual(f.verifyAuditPreForensics(hub, historyTs, "通过", fields, py({})), []);
  assert.deepEqual(f.verifyAuditPreForensics(hub, ts, "返工", py({ 结论: "返工", 退回: "合同端", 阻塞项: "无" }), py({})), []);
  const fanoutTs = py(plain(ts)); fanoutTs.set("contract", py({ key: "t115-fixture", sha256: "a".repeat(64), fanout_audit_warnings: "C2 warning" }));
  assert.ok(f.verifyAuditPreForensics(hub, fanoutTs, "通过", fields, output).length > 0, "扇出预警必须核销");
  const checks = [py({ warning_target: "C2 warning", disposition: "REQUIRES_CONTRACT_REWIND", evidence_note: "requires contract change" })];
  assert.ok(f.verifyAuditPreForensics(hub, fanoutTs, "通过", fields, py({ stub_penetration_matrix: [row, metadata], fanout_review_checks: checks })).length > 0);
  checks[0].set("disposition", "COMPATIBLE_AS_IS");
  assert.deepEqual(f.verifyAuditPreForensics(hub, fanoutTs, "通过", fields, py({ stub_penetration_matrix: [row, metadata], fanout_review_checks: checks })), []);
  assert.ok(f.verifyAuditPreForensics(hub, fanoutTs, "通过", fields, py({ stub_penetration_matrix: [row, metadata], fanout_review_checks: null })).length > 0);
  writeFileSync(js, JSON.stringify({ definition_of_done: [] }), "utf8");
  assert.deepEqual(f.verifyAuditPreForensics(hub, ts, "通过", fields, py({ stub_penetration_matrix: [] })), []);
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output).length > 0, "空 DoD 不得携带非空矩阵");
  const missingTs = py(plain(ts)); missingTs.set("contract", py({ sha256: "a".repeat(64) }));
  assert.ok(f.verifyStubPenetrationMatrix(hub, missingTs, "通过", fields, output).length > 0, "缺合同键须显式报错");
  writeFileSync(js, "{broken", "utf8");
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output).length > 0);
  writeFileSync(js, JSON.stringify({ definition_of_done: [{ id: "D01", evidence: ["V02"] }, { id: "D02", evidence: ["scope"] }] }), "utf8");
  for (const partial of [
    { ...plain(metadata), killing_test_line_or_case: "L2" },
    { ...plain(metadata), killing_assertion_quote: "assert.equal(actual, expected)" },
    { ...plain(metadata), killing_test_file: "tests/test_fixture.py" },
  ]) assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, one(py(partial))).length > 0, "元数据哨兵缺一/混填必须拒收");
  const outsideOnly = py({ ...plain(metadata), normative_dod_quote: "Goal：只在节外出现的规范引文。" });
  writeFileSync(md, "## Goal\nGoal：只在节外出现的规范引文。\n\n## Definition of done\n- D01：真实断言行必须可执行。\n- D02：元数据审查项。\n", "utf8");
  const outsideProblems = f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, one(outsideOnly));
  assert.ok(outsideProblems.length > 0 && outsideProblems.join("\n").includes("Definition of done"), "节外命中必须拒收并说明节边界");
  writeFileSync(md, "## Goal\n- D01：真实断言行必须可执行。\n", "utf8");
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output).length > 0, "缺 Definition of done 节必须拒收");
} finally {
  rmSync(root, { recursive: true, force: true });
}
''', timeout=120)


def test_dynamic_proximity_symlink_fence_and_oracle_blob_fallback():
    """PS-3/PS-5：L3/L119 就近、±5 边界、重解析点拒绝与 oracle 回退。"""
    forensics_probe(r'''
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { dirname, join } = await import("node:path");
const { execFileSync } = await import("node:child_process");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { contractPaths } = await import("./packages/hub/src/contract.ts");
const root = mkdtempSync(join(tmpdir(), "themis-t115-paths-"));
const hub = new Hub(root);
const py = (v) => { if (v instanceof Map) return v; if (Array.isArray(v)) return v.map(py); if (v && typeof v === "object") return new Map(Object.entries(v).map(([k, x]) => [k, py(x)])); return v; };
const quote = "D01：真实断言行必须可执行。";
const gate = join(root, "gate"), outside = join(root, "outside");
try {
  execFileSync("git", ["init", "-q"], { cwd: root });
  mkdirSync(join(root, "tests"), { recursive: true });
  const oracleText = ["// filler", "// filler", "assert.equal(actual, expected); // same assertion quote"].join("\n");
  writeFileSync(join(root, "tests", "test_oracle.py"), oracleText);
  execFileSync("git", ["add", "tests/test_oracle.py"], { cwd: root });
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture"], { cwd: root });
  const oracleSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const ts = py({ task: "T115", contract_task: "t115-fixture", contract: { key: "t115-fixture", sha256: "a".repeat(64) },
    oracle: { sha: oracleSha }, workspaces: { gate: { path: gate } } });
  const [md, js] = contractPaths(hub, ts);
  mkdirSync(dirname(md), { recursive: true });
  writeFileSync(md, `## Definition of done\n- ${quote}\n- D02：元数据审查项。\n`);
  writeFileSync(js, JSON.stringify({ definition_of_done: [{ id: "D01", evidence: ["V02"] }, { id: "D02", evidence: ["scope"] }] }));
  const metadata = py({ dod_id: "D02", normative_dod_quote: "D02：元数据审查项。", minimal_stub_hypothesis: "mechanical review evidence", killing_test_file: "KERNEL_SCOPE_OR_REVIEW", killing_test_line_or_case: "KERNEL_MECHANICAL_GATE", killing_assertion_quote: "KERNEL_MECHANICAL_GATE" });
  const row = (file, line, assertion = "same assertion quote") => py({ dod_id: "D01", normative_dod_quote: quote, minimal_stub_hypothesis: "stub returns wrong fixed sentinel", killing_test_file: file, killing_test_line_or_case: line, killing_assertion_quote: assertion });
  const output = (r) => py({ stub_penetration_matrix: [r, metadata] });
  const fields = py({ 结论: "通过", 退回: "无", 阻塞项: "无" });
  const oracleRow = row("src/tests/test_oracle.py", "L3");
  assert.deepEqual(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output(oracleRow)), [], "gate 缺失时须从 oracle blob 读取并支持 src/ 前缀回退");
  const resolvedOracleRows = f.resolveStubPenetrationRows(hub, ts, output(oracleRow));
  assert.equal(resolvedOracleRows.length, 2, "oracle blob 回退必须解析出两行");
  assert.equal(resolvedOracleRows[0].get("resolved_start_line"), 3);
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output(row("tests/test_oracle.py", "L3", "missing assertion quote"))).length > 0, "oracle 无引文须显式报错");
  assert.ok(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output(row("tests/not_in_git.py", "L3"))).length > 0, "gate 与 oracle 都缺失须报错");
  mkdirSync(join(gate, "tests"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "test_link.py"), oracleText);
  symlinkSync(outside, join(gate, "linked"), process.platform === "win32" ? "junction" : "dir");
  const linkProblems = f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output(row("linked/test_link.py", "L3")));
  assert.ok(linkProblems.length > 0 && /符号链接|重解析|link|reparse/i.test(linkProblems.join("\n")), "目录联接/重解析点必须拒收");
  const many = Array.from({length: 119}, (_, i) => i + 1 === 3 || i + 1 === 119 ? "assert.equal(actual, expected); // same assertion quote" : "// filler").join("\n");
  writeFileSync(join(gate, "tests", "test_fixture.py"), many);
  const l119 = output(row("tests/test_fixture.py", "test_fixture:L119"));
  assert.deepEqual(f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, l119), [], "同文 L3/L119 应选就近 L119");
  assert.equal(f.resolveStubPenetrationRows(hub, ts, l119)[0].get("resolved_start_line"), 119);
  const proximity = (a) => Array.from({length: 12}, (_, i) => i + 1 === a ? "assert.equal(actual, expected); // same assertion quote" : "// filler").join("\n");
  for (const [a, b, line, ok] of [[5, 10, "L10", true], [4, 10, "L10", false], [11, 5, "L5", false]]) {
    writeFileSync(join(gate, "tests", "test_fixture.py"), proximity(a));
    const problems = f.verifyStubPenetrationMatrix(hub, ts, "通过", fields, output(row("tests/test_fixture.py", line)));
    assert.equal(problems.length === 0, ok, `行距 ${a}/${b} 给 ${line}`);
    if (!ok) assert.ok(problems.join("\n").includes(`L${a}`), "超距错误须列出真实出现行号");
  }
} finally { rmSync(root, { recursive: true, force: true }); }
''', timeout=120)


def test_dynamic_broker_first_stage_rejects_unknown_v2_and_non_arrays():
    """D01：真实 Broker 第一阶拒收未知键、手写 v2、null/非数组并归因 review.json。"""
    run_bun_probe(r'''
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { issueLaunchTicket } from "@themis/broker/ticket";
const schemas = resolve("../scripts/hub/schemas");
const root = mkdtempSync(join(tmpdir(), "themis-t115-broker-"));
let db;
async function send(raw) {
  const attemptId = `att_${randomUUID()}`, taskId = "T115-4-audit-pre", sessionId = `sess_${randomUUID()}`, now = utcNow();
  const dir = join(root, randomUUID());
  for (const part of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, part), {recursive: true});
  const draft = join(dir, "draft");
  writeFileSync(join(draft, "report.md"), "report"); writeFileSync(join(draft, "state.md"), "state");
  if (raw !== null) writeFileSync(join(draft, "review.json"), raw);
  db = ControlDb.open(join(dir, "control.db"));
  const manifest = {schema_version: "2.0", launch_id: `lch_${randomUUID()}`, project_id: "p", task_id: taskId, attempt_id: attemptId, worker_name: "audit-sonnet", role: "auditor", attempt_purpose: "STAGE", session_id: sessionId, phase: "AUDIT_PRE", stage_revision: 1, state_version: 2, kernel_epoch: "epoch", fence: 1, config_revision: 1, policy_sha256: sha256Prefixed("p"), prompt_artifact_id: "a", context_artifact_ids: [], source_manifest_sha256: sha256Prefixed("s"), role_tools: [...V2_TOOLS], read_roots: ["src", "build", "tmp", "draft"], write_rules: [{root: "draft", pattern: "**", actions: ["create"]}], deny_rules: [], backend_profile: "TOOLS_ONLY", provider_ref: "loopback-sse", model_id: "v", requested_thinking_level: "off", degradation_policy: "reject", limits: {timeout_ms: 60000, command_timeout_ms: 10000, memory_limit_bytes: 536870912, pids_limit: 32, max_tool_calls: 64, max_inference_calls: 16, log_limit_bytes: 1048576, total_log_limit_bytes: 4194304, context_budget_tokens: 32000, output_budget_tokens: 4096}, inbox_msg_ids: [], carry_source: null, runner_profiles: {}};
  const sha = sha256Prefixed(canonicalJson(manifest));
  db.db.prepare("INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', 'AUDIT_PRE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)").run(taskId, manifest.policy_sha256, now, now);
  db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'auditor', ?)").run(sessionId, taskId, now);
  db.db.prepare("INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_audit', 'auditor', 'AUDIT_PRE', 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)").run(attemptId, taskId, sessionId, Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);
  const adj = new BrokerAdjudicator({controlDb: db, repoRoot: dir, kernelEpoch: "epoch", hubSchemasDir: schemas});
  adj.registerAttempt({manifest, launchManifestSha256: sha, roots: {src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft}, turnDeadlineMonoMs: Math.floor(performance.now()) + 60000, requireRoleSchemaValidation: true});
  const peer = {clientPid: process.pid, processStartId: "t115"};
  const ticket = issueLaunchTicket(db, {attemptId, kernelEpoch: "epoch", grantManifestSha256: sha});
  const boot = await adj.handleRpc("worker.bootstrap", {ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t115", launch_manifest_sha256: sha}, peer);
  assert.equal("error" in boot, false);
  const result = await adj.handleRpc("worker.tool", {attempt_id: attemptId, kernel_epoch: "epoch", fence: 1, call_id: "c", accepted_response_id: "r", call_index: 0, operation_key: `op_${randomUUID()}`, tool: "mail_send", arguments: {to: "womovie-c8", kind: "DELIVERY", disposition: "DELIVERED", summary: "ok", verification: "ok", deviation: "无", decision_needed: "无", evidence_ids: [], in_reply_to: null, candidate_manifest_sha256: null, commit_oid: null}}, peer);
  const status = db.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId).status;
  db.close(); db = null;
  return {result, status};
}
try {
  const legacy = {conclusion: "通过", return_to: "无", blockers: "无"};
  const valid = await send(JSON.stringify({...legacy, downstream_notes: " checked ", defect_rulings: [], stub_penetration_matrix: [], fanout_review_checks: []}));
  assert.equal(valid.result.result.ok, true); assert.equal(valid.status, "FINALIZED");
  const historical = await send(JSON.stringify(legacy));
  assert.equal(historical.result.result.ok, true);
  for (const [review, key] of [
    [{...legacy, bogus_key: true}, "bogus_key"],
    [{...legacy, review_schema_v2: true}, "review_schema_v2"],
    [{...legacy, stub_penetration_matrix: null}, "stub_penetration_matrix"],
    [{...legacy, stub_penetration_matrix: "x"}, "stub_penetration_matrix"],
    [{...legacy, fanout_review_checks: null}, "fanout_review_checks"],
    [{...legacy, defect_rulings: null}, "defect_rulings"],
    [{...legacy, downstream_notes: 42}, "downstream_notes"],
  ]) {
    const bad = await send(JSON.stringify(review));
    assert.equal(bad.result.result.ok, false, JSON.stringify(review));
    assert.equal(bad.result.result.code, "VALIDATION_REJECTED");
    assert.ok(bad.result.result.error.message.includes("draft/review.json"));
    assert.ok(bad.result.result.error.message.includes(key));
    assert.equal(bad.status, "RUNNING");
  }
} finally { if (db) db.close(); rmSync(root, {recursive: true, force: true}); }
''', cwd=str(TS), timeout=180)


def test_dynamic_hub_review_v2_allowlist_and_schema_round_trip():
    """D01：真实 readDraftDeliverable → deliveredOutput 双阶闭环与攻击输入。"""
    run_bun_probe(r'''
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDraftDeliverable } from "./packages/hub/src/turn.ts";
import { deliveredOutput } from "./packages/hub/src/delivery.ts";
const root = mkdtempSync(join(tmpdir(), "themis-t115-draft-"));
const draft = join(root, "draft");
mkdirSync(draft);
writeFileSync(join(draft, "report.md"), "report", "utf8");
writeFileSync(join(draft, "state.md"), "state", "utf8");
const mail = JSON.stringify({ kind: "DELIVERY", summary: "audit" });
const read = (text) => { writeFileSync(join(draft, "review.json"), text, "utf8"); return readDraftDeliverable("auditor", draft, mail, root); };
try {
  const row = { dod_id: "D01", normative_dod_quote: "assert real behavior", minimal_stub_hypothesis: "stub returns sentinel", killing_test_file: "tests/test_x.py", killing_test_line_or_case: "L2", killing_assertion_quote: "assert x == 1" };
  const fanoutItem = { warning_target: "C2-warn", disposition: "COMPATIBLE_AS_IS", evidence_note: "checked evidence" };
  const valid = { conclusion: "通过", return_to: "无", blockers: "无", downstream_notes: "下游说明", defect_rulings: [], stub_penetration_matrix: [row], fanout_review_checks: [fanoutItem] };
  const out = read(JSON.stringify(valid));
  assert.ok(out instanceof Map);
  assert.equal(out.get("review_schema_v2"), true);
  assert.equal(out.get("letter").get("下游须知"), "下游说明");
  assert.deepEqual(out.get("stub_penetration_matrix"), [new Map(Object.entries(row))]);
  assert.deepEqual(out.get("fanout_review_checks"), [new Map(Object.entries(fanoutItem))]);
  assert.deepEqual(deliveredOutput("audit", out), [out, null]);
  const legacy = read(JSON.stringify({ conclusion: "通过", return_to: "无", blockers: "无" }));
  assert.ok(legacy instanceof Map);
  assert.equal(legacy.get("review_schema_v2"), true);
  assert.deepEqual(deliveredOutput("audit", legacy), [legacy, null]);
  for (const text of ["", "   \n", "{bad", "[]", "null", "42", JSON.stringify({ ...valid, unexpected: true }), JSON.stringify({ ...valid, review_schema_v2: true }), JSON.stringify({ ...valid, downstream_notes: 42 }), JSON.stringify({ ...valid, defect_rulings: null }), JSON.stringify({ ...valid, stub_penetration_matrix: {} }), JSON.stringify({ ...valid, stub_penetration_matrix: null }), JSON.stringify({ ...valid, fanout_review_checks: "x" }), JSON.stringify({ ...valid, fanout_review_checks: null })])
    assert.equal(read(text), null, text);
  writeFileSync(join(draft, "review.json"), JSON.stringify({ conclusion: "无", return_to: "无", blockers: "无" }), "utf8");
  const question = readDraftDeliverable("auditor", draft, JSON.stringify({ kind: "QUESTION" }), root);
  assert.equal(question.get("letter").get("结论"), "无");
} finally { rmSync(root, { recursive: true, force: true }); }
''', cwd=str(TS), timeout=120)


def test_dynamic_runtime_audit_guidance_reaches_real_turn_prompts():
    """D06：真实 turnPrompt 一审/终审提示，而非源码注释裸子串。"""
    run_bun_probe(r'''
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { turnPrompt } from "./packages/hub/src/prompt.ts";
import { OUTPUT_SPECS, ROLE_EXTRA_OUTPUT } from "./packages/hub/src/constants.ts";
const root = mkdtempSync(join(tmpdir(), "themis-t115-runtime-"));
try {
  mkdirSync(root, { recursive: true });
  const hub = new Hub(root); hub.ensure();
  for (const id of ["T115", "T115-4-audit-pre", "T115-7-audit-post"]) mkdirSync(hub.taskDir(id), { recursive: true });
  writeFileSync(join(hub.taskDir("T115"), "brief.md"), "# Brief\n", "utf8");
  const gp = new Map([
    ["defects", [new Map([["test", "test_value"], ["where", "pkg/a.ts:1"], ["contract", "quote"]])]],
    ["deselected_mutations_ok", true], ["mutate_exec_spec", "stage/mutation-spec-deselected.json"],
  ]);
  const ts = new Map([["task", "T115"], ["title", "Audit Protocol"], ["base_head", "HEAD"],
    ["contract_task", "T115"], ["contract", new Map([["version", 0n]])], ["stages", new Map()],
    ["oracle", new Map()], ["gate_post", gp], ["notes", []], ["audit_pre", new Map()],
    ["workspaces", new Map()], ["audit_post", new Map()], ["exec", new Map()],
    ["reworks", new Map()], ["audit_history", []],
    ["dismissed_whitebox_tests", ["test_dismissed"]], ["advisory_boundary_notes", ["advisory"]]]);
  const pre = turnPrompt(hub, ts, "audit-sonnet", "T115-4-audit-pre", [], root);
  const post = turnPrompt(hub, ts, "audit-sonnet", "T115-7-audit-post", [], root);
  for (const token of ["stub_penetration_matrix", "fanout_review_checks", "KERNEL_SCOPE_OR_REVIEW", "KERNEL_MECHANICAL_GATE", "HOLLOW_OR_MISSING_ASSERTION", "review_schema_v2", "1-based", "minimal_stub_hypothesis", "阻塞项", "fanout_audit_warnings", "REQUIRES_CONTRACT_REWIND", "run_bun_probe"])
    assert.ok(pre.includes(token), `一审运行时缺 ${token}`);
  for (const token of ["defect_rulings", "CONFIRMED_CONTRACT_BUG", "DISMISSED_UNDEFINED_BOUNDARY", "DISMISSED_GATE_TEST_DEFECT", "ABSENT_IN_NORMATIVE_CONTRACT", "deselected_mutations_ok", "mutate_exec_spec", "dismissed_whitebox_tests", "advisory_boundary_notes", "equivalent", "expect_missed", "unmutated", "public_surface", "bound_surface_ids", "内部实现细节", "公开契约面"])
    assert.ok(post.includes(token), `终审旧运行时缺 ${token}`);
  for (const text of [pre, post]) assert.ok(!text.includes("有缺陷时不能判通过"));
  for (const token of ["stub_penetration_matrix", "fanout_review_checks", "review_schema_v2", "KERNEL_SCOPE_OR_REVIEW", "KERNEL_MECHANICAL_GATE", "HOLLOW_OR_MISSING_ASSERTION", "defect_rulings"])
    assert.ok(OUTPUT_SPECS.audit.includes(token), `OUTPUT_SPECS.audit 缺 ${token}`);
  for (const token of ["stub_penetration_matrix", "fanout_review_checks", "review_schema_v2", "1-based", "KERNEL_SCOPE_OR_REVIEW", "KERNEL_MECHANICAL_GATE", "HOLLOW_OR_MISSING_ASSERTION", "minimal_stub_hypothesis", "- ", "+ ", "阻塞项", "fanout_audit_warnings", "REQUIRES_CONTRACT_REWIND", "defect_rulings", "CONFIRMED_CONTRACT_BUG", "deselected_mutations_ok"])
    assert.ok(ROLE_EXTRA_OUTPUT.audit.includes(token), `ROLE_EXTRA_OUTPUT.audit 缺 ${token}`);
} finally { rmSync(root, { recursive: true, force: true }); }
''', cwd=str(TS), timeout=120)


def test_dynamic_engine_rejects_post_matrix_and_archives_only_pass():
    """D05：现役 Engine 拦截与归档 7 键外包装、8 键行、taskKey 双分支与计数。"""
    run_bun_probe(r'''
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { contractPaths } from "./packages/hub/src/contract.ts";
import { Engine, REAL_ENGINE_DEPS } from "./packages/hub/src/engine.ts";
import { resolveStubPenetrationRows, archiveStubPenetrationEvidence } from "./packages/hub/src/audit-forensics.ts";
const root = mkdtempSync(join(tmpdir(), "themis-t115-engine-"));
const hub = new Hub(root);
const py = (v) => { if (v instanceof Map) return v; if (Array.isArray(v)) return v.map(py); if (v && typeof v === "object") return new Map(Object.entries(v).map(([k, x]) => [k, py(x)])); return v; };
try {
  const ts = py({ task: "T115", contract_task: "t115-fixture", contract: { key: "t115-fixture", sha256: "a".repeat(64) },
    oracle: { sha: "b".repeat(40) }, workspaces: { gate: { path: join(root, "gate") } }, audit_pre: {} });
  const [md, js] = contractPaths(hub, ts);
  mkdirSync(dirname(md), { recursive: true });
  writeFileSync(md, "## Definition of done\n- D01：真实断言行必须可执行。\n", "utf8");
  writeFileSync(js, JSON.stringify({ definition_of_done: [{ id: "D01", evidence: ["V02"] }] }), "utf8");
  mkdirSync(join(root, "gate", "tests"), { recursive: true });
  writeFileSync(join(root, "gate", "tests", "test_fixture.py"), "// filler\nassert.equal(actual, expected); // same assertion quote\n", "utf8");
  const row = py({ dod_id: "D01", normative_dod_quote: "D01：真实断言行必须可执行。", minimal_stub_hypothesis: "stub returns sentinel", killing_test_file: "tests/test_fixture.py", killing_test_line_or_case: "L2", killing_assertion_quote: "same assertion quote" });
  const output = py({ report: "D01", stub_penetration_matrix: [row] });
  const fields = py({ 结论: "通过", 退回: "无", 阻塞项: "无" });
  const engine = new Engine(hub, {}, "T115", REAL_ENGINE_DEPS);
  assert.deepEqual(await engine.verifyDelivery(ts, "audit-sonnet", "4-audit-pre", output, fields), []);
  const postProblems = await engine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", output, fields);
  assert.ok(postProblems.some((p) => p.includes("仅用于一审")), "终审非空矩阵必须拒收");
  const firstArchive = await archiveStubPenetrationEvidence(hub, ts, fields, output);
  assert.equal(typeof firstArchive, "string", "直接归档应成功");
  const dir = join(hub.taskDir("t115-fixture-4-audit-pre"), "evidence");
  const before = readdirSync(dir).length;
  assert.equal(ts.get("audit_pre").has("stub_matrix_verified_count"), false);
  await engine.afterDelivery(ts, "4-audit-pre", fields, output);
  assert.equal(readdirSync(dir).length, before + 1, "通过后必须再归档一次");
  assert.equal(ts.get("audit_pre").get("stub_matrix_verified_count"), 1n);
  const firstDoc = JSON.parse(readFileSync(join(dir, readdirSync(dir).filter((x) => x.endsWith(".json")).sort().at(-1)), "utf8"));
  assert.deepEqual(Object.keys(firstDoc).sort(), ["contract_sha256", "created_at", "oracle_sha", "rows", "schema_version", "task_id", "verdict"].sort());
  assert.equal(firstDoc.schema_version, "themis.audit_pre_stub_matrix.v1");
  assert.equal(firstDoc.task_id, "t115-fixture-4-audit-pre");
  assert.equal(firstDoc.verdict, "通过");
  assert.equal(firstDoc.rows.length, 1);
  assert.deepEqual(Object.keys(firstDoc.rows[0]).sort(), ["dod_id", "killing_assertion_quote", "killing_test_file", "killing_test_line_or_case", "minimal_stub_hypothesis", "normative_dod_quote", "resolved_end_line", "resolved_start_line"].sort());
  assert.equal(firstDoc.rows[0].resolved_start_line, 2);
  const rework = py({ 结论: "返工", 退回: "规划端", 阻塞项: "D01" });
  await engine.afterDelivery(ts, "4-audit-pre", rework, output);
  assert.equal(readdirSync(dir).length, before + 1, "返工不得归档");
  assert.equal(ts.get("audit_pre").get("stub_matrix_verified_count"), 1n, "返工不得重置通过计数");
  await engine.afterDelivery(ts, "4-audit-pre", fields, py({ stub_penetration_matrix: [] }));
  assert.equal(readdirSync(dir).length, before + 1, "空矩阵不得归档");
  assert.equal(ts.get("audit_pre").get("stub_matrix_verified_count"), 1n);
  const emptyTs = py({ task: "T115", contract_task: "empty-fixture", contract: { key: "t115-fixture", sha256: "a".repeat(64) }, oracle: { sha: "b".repeat(40) }, workspaces: { gate: { path: join(root, "gate") } }, audit_pre: {} });
  const emptyEngine = new Engine(hub, {}, "T115", REAL_ENGINE_DEPS);
  const emptyDir = join(hub.taskDir("empty-fixture-4-audit-pre"), "evidence");
  mkdirSync(emptyDir, { recursive: true });
  await emptyEngine.afterDelivery(emptyTs, "4-audit-pre", fields, py({ stub_penetration_matrix: [] }));
  assert.equal(readdirSync(emptyDir).length, 0, "空矩阵不得归档");
  assert.equal(emptyTs.get("audit_pre").has("stub_matrix_verified_count"), false, "空矩阵不得写计数");
  const directBefore = readdirSync(dir).length;
  const archived = await archiveStubPenetrationEvidence(hub, ts, fields, output);
  assert.equal(typeof archived, "string");
  const archivedDoc = JSON.parse(readFileSync(join(root, archived), "utf8"));
  assert.equal(archivedDoc.verdict, "通过");
  const second = await archiveStubPenetrationEvidence(hub, ts, fields, output);
  assert.notEqual(second, archived);
  assert.equal(readdirSync(dir).length, directBefore + 2, "直接连续两次同秒不得覆盖");
  await engine.afterDelivery(ts, "4-audit-pre", fields, output);
  assert.equal(readdirSync(dir).length, directBefore + 3, "直接两次后再 afterDelivery 必须总数为 3");
  for (const bad of [py({ stub_penetration_matrix: [] }), py({ stub_penetration_matrix: {} }), {}, null])
    assert.equal(await archiveStubPenetrationEvidence(hub, ts, fields, bad), null);
  assert.equal(readdirSync(dir).length, directBefore + 3, "空/非数组/非 Map 不得写盘");
  const noVerdict = await archiveStubPenetrationEvidence(hub, ts, py({}), output);
  assert.equal(JSON.parse(readFileSync(join(root, noVerdict), "utf8")).verdict, "");
  const fallbackTs = py({ task: "T115", contract_task: "  ", contract: { key: "t115-fixture", sha256: "a".repeat(64) }, oracle: { sha: "b".repeat(40) }, workspaces: { gate: { path: join(root, "gate") } }, audit_pre: {} });
  const fallbackEngine = new Engine(hub, {}, "T115", REAL_ENGINE_DEPS);
  const fallbackFields = py({ 结论: "通过", 退回: "无", 阻塞项: "无" });
  const fallbackDir = join(hub.taskDir("T115-4-audit-pre"), "evidence");
  mkdirSync(fallbackDir, { recursive: true });
  const fallbackBefore = readdirSync(fallbackDir).length;
  await fallbackEngine.afterDelivery(fallbackTs, "4-audit-pre", fallbackFields, output);
  assert.equal(readdirSync(fallbackDir).length, fallbackBefore + 1);
  const fallbackDoc = JSON.parse(readFileSync(join(fallbackDir, readdirSync(fallbackDir).sort().at(-1)), "utf8"));
  assert.equal(fallbackDoc.task_id, "T115-4-audit-pre");
  assert.equal(fallbackDoc.verdict, "通过");
  assert.equal(fallbackTs.get("audit_pre").get("stub_matrix_verified_count"), 1n);
} finally { rmSync(root, { recursive: true, force: true }); }
''', cwd=str(TS), timeout=180)


def test_dynamic_normalized_all_occurrences_and_executable_assertion_filter():
    """PS-3/PS-4：全部命中、最小长度与伪断言/启动器过滤。"""
    forensics_probe(r'''
const text = "// same needle here\n\n\nconst same   needle = 1;\n" + " ".repeat(110) + "assert.equal(same needle, 2);\n";
const hits = f.locateAllNormalizedOccurrences(text, "same needle");
assert.deepEqual(hits, [{ startLine: 1, endLine: 1 }, { startLine: 4, endLine: 4 }, { startLine: 5, endLine: 5 }]);
assert.deepEqual(f.locateAllNormalizedOccurrences(text, "same", 6), []);
for (const fake of [
  ["import assert from 'node:assert/strict';", 1],
  ["const x = require('assert');", 1],
  ["assert True", 1], ["assert 1", 1], ["assert(true)", 1],
  ["console.log(\"expect(x).toBe(1)\")", 1], ["# assert x == 1", 1],
  ["run_bun_probe('assert.equal(x, 1)')", 1],
]) assert.equal(f.containsExecutableAssertion(fake[0], fake[1], fake[1]), false, fake[0]);
for (const real of ["assert x == 1", "self.assertEqual(a, b)", "expect(x).toBe(1)", "assert.equal(a, b)", "pipeline.assert_case('case')"])
  assert.equal(f.containsExecutableAssertion(real, 1, 1), true, real);
''')
