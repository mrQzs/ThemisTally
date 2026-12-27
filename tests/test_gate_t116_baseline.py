"""T116 A2 黑盒基准：结构化退单三要素、反品味挑刺与 Engine 接线。

动态用例只在函数内部加载被测模块；基线应死于业务断言而非收集错误。
静态片段与动态哨兵正例由 positive.patch 提供。
"""

import json
import re
from pathlib import Path

from gate_probe import run_bun_probe, run_capture

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
ALLOWED_SCHEMA_KEYS = {
    "type", "properties", "required", "additionalProperties", "enum", "const",
    "items", "minLength", "maxLength", "pattern", "description",
}
FIELDS = (
    "blocker_id", "return_target", "blocker_kind", "clause_or_mutant_id",
    "normative_quote", "target_file", "target_quote", "counterexample_input",
    "corrupted_state",
)
A2_TOKENS = (
    "structured_blockers", "blocker_id", "return_target", "blocker_kind",
    "UNMET_CONTRACT_CLAUSE", "COUNTEREXAMPLE_TRACE", "EQUIVALENT_MUTANT_FALLACY",
    "clause_or_mutant_id", "normative_quote", "target_file", "target_quote",
    "counterexample_input", "corrupted_state", "MISSING_FILE", "MISSING_TARGET",
    "HOLLOW_OR_MISSING_ASSERTION",
)


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def check_schema_keywords(node):
    assert isinstance(node, dict) and set(node) <= ALLOWED_SCHEMA_KEYS
    for value in node.get("properties", {}).values():
        check_schema_keywords(value)
    if "items" in node:
        check_schema_keywords(node["items"])


def export_declarations(source):
    clean = re.sub(r"/\*.*?\*/|//[^\n]*", "", source, flags=re.S)
    result = []
    for match in re.finditer(r"(?m)^[ \t]*export\b", clean):
        start = match.start()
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
        result.append(re.sub(r"\s+", " ", clean[start:brace].strip()))
    return result


FIXTURE = r'''
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { dirname, join } = await import("node:path");
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { contractPaths } = await import("./packages/hub/src/contract.ts");
const f = await import("./packages/hub/src/audit-forensics.ts");
const root = mkdtempSync(join(tmpdir(), "themis-t116-a2-"));
const hub = new Hub(root);
const py = (v) => { if (v instanceof Map) return v; if (Array.isArray(v)) return v.map(py); if (v && typeof v === "object") return new Map(Object.entries(v).map(([k, x]) => [k, py(x)])); return v; };
const quote = "D01：候选必须对空输入返回明确错误，不得抛出未捕获异常。";
const crossQuote = "const uniqueTarget = compute(input);\n  return uniqueTarget.value;";
const mdText = "## Goal\n规划目标原文。\n\n## Definition of done\n- " + quote + "\n- D02：元数据审查项。\n\n## Repo navigation\n不可引用的导航文字。\n\n## Rework\n不可引用的返工文字。\n";
const planText = "规划报告独有原文，允许 PLAN_GOAL 反查。\n";
const sourceText = ["// filler", "const uniqueTarget = compute(input);", "  return uniqueTarget.value;", "// filler", "assert.equal(actual, expected); // repeated needle", "assert.equal(actual, expected); // repeated needle"].join("\n");
const row = (changes = {}) => py({ blocker_id: "B1", return_target: "合同端", blocker_kind: "UNMET_CONTRACT_CLAUSE",
  clause_or_mutant_id: "D01", normative_quote: quote, target_file: "MISSING_FILE", target_quote: "MISSING_TARGET",
  counterexample_input: "调用 compute(input) 且 input 为空对象", corrupted_state: "函数抛出 TypeError 且返回 undefined",
  ...changes });
const out = (rows, extra = {}) => py({ review_schema_v2: true, structured_blockers: rows, ...extra });
const fields = (target = "合同端", extra = {}) => py({ 结论: "返工", 退回: target, 阻塞项: "D01 违约", ...extra });
const verify = (rows, extra = {}, flds = fields(), suffix = "4-audit-pre") => f.verifyStructuredBlockers(hub, ts, suffix, flds.get("结论"), flds, out(rows, extra));
let ts;
try {
  ts = py({ task: "T116", contract_task: "t116-fixture", contract: { key: "t116-fixture", sha256: "a".repeat(64) },
    oracle: { sha: "b".repeat(40) },
    audit_pre: {}, audit_post: {}, gate_post: {}, audit_history: [], exec: {},
    workspaces: { gate: { path: join(root, "gate") }, base: { path: join(root, "base") } } });
  const [md, js] = contractPaths(hub, ts);
  mkdirSync(dirname(md), { recursive: true });
  writeFileSync(md, mdText, "utf8");
  writeFileSync(js, JSON.stringify({ definition_of_done: [{ id: "D01", evidence: ["V02"] }, { id: "D02", evidence: ["scope"] }],
    public_surface: [{ surface_id: "PS-9" }], checks: [{ id: "V02" }] }), "utf8");
  mkdirSync(hub.taskDir("T116-1-plan"), { recursive: true });
  writeFileSync(join(hub.taskDir("T116-1-plan"), "report.md"), planText, "utf8");
  mkdirSync(join(root, "gate", "tests"), { recursive: true });
  mkdirSync(join(root, "base", "tests"), { recursive: true });
  writeFileSync(join(root, "gate", "tests", "test_target.py"), sourceText, "utf8");
'''


def probe(body, timeout=120):
    run_bun_probe('import assert from "node:assert/strict";\n' + FIXTURE + body + '\n} finally { rmSync(root, { recursive: true, force: true }); }\n', cwd=str(TS), timeout=timeout)


def test_static_schema_nine_fields_and_frozen_exports():
    """D01/D02：九字段 Schema、精确 PS-9..PS-11 与 11+ 导出。"""
    schema = json.loads(read_rel("scripts/hub/schemas/audit.json"))
    assert schema["required"] == ["letter", "report", "state"]
    check_schema_keywords(schema)
    blockers = schema["properties"]["structured_blockers"]
    assert blockers["type"] == "array" and blockers.get("description")
    item = blockers["items"]
    assert item["additionalProperties"] is False
    assert set(item["required"]) == set(FIELDS) == set(item["properties"])
    props = item["properties"]
    assert props["blocker_id"]["pattern"] == "^B[1-9][0-9]*$"
    assert props["return_target"]["enum"] == ["规划端", "合同端", "门禁端", "战后门禁", "执行端"]
    assert props["blocker_kind"]["enum"] == ["UNMET_CONTRACT_CLAUSE", "COUNTEREXAMPLE_TRACE", "EQUIVALENT_MUTANT_FALLACY"]
    limits = {"clause_or_mutant_id": (1, 200), "normative_quote": (8, 300),
              "target_file": (1, 260), "target_quote": (6, 300),
              "counterexample_input": (6, 240), "corrupted_state": (8, 260)}
    for key, (lo, hi) in limits.items():
        assert (props[key]["minLength"], props[key]["maxLength"]) == (lo, hi)
    for key in FIELDS:
        assert props[key].get("description")
    declarations = export_declarations(read_rel("ts/packages/hub/src/audit-forensics.ts"))
    assert len(declarations) >= 11, declarations
    assert "export function verifyStructuredBlockers(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[]" in declarations
    assert "export function verifyAuditPostForensics(hub: Hub, ts: PyDict, suffix: string, verdict: PyValue, fields: PyDict, output: PyValue): string[]" in declarations
    assert "export function formatVerifiedStructuredBlockers(hub: Hub, ts: PyDict, suffix: string, output: PyValue): string | null" in declarations


def test_static_engine_and_prompt_a2_wiring():
    """D03/D04：双终审路径、历史合并与审核提示 A2 令牌。"""
    engine = read_rel("ts/packages/hub/src/engine.ts")
    assert "return verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output);" in engine
    assert ".concat(verifyAuditPostForensics(this.hub, ts, suffix, verdict, fields, output))" in engine
    assert "formatVerifiedStructuredBlockers(this.hub, ts, suffix, output)" in engine
    for anchor in (
        'if (!(VERDICTS as readonly PyValue[]).some((item) => pyEq(item, verdict))) return ["审核结论缺失"];',
        'if (pyEq(verdict, "通过") && pyTruthy(defects())) {',
        'const defects = (): PyValue => pyGet(pyItem(ts, "gate_post"), "defects"); // 照 Python 短路：结论不是“通过”就不读',
        'appendTo(ts.get("audit_history") as PyValue, histEntry);',
        '["blockers", pyGet(fields, "阻塞项", "")]',
    ):
        assert anchor in engine
    for rel in ("ts/packages/hub/src/constants.ts", "ts/packages/hub/src/prompt.ts", "scripts/hub/worker.md"):
        text = read_rel(rel)
        for token in A2_TOKENS:
            assert token in text, f"{rel} 缺 {token}"
    prompt = read_rel("ts/packages/hub/src/prompt.ts")
    assert "MUTATION_EQUIVALENCE_CHALLENGE" in prompt


def test_dynamic_trigger_boundaries_and_return_target_reconciliation():
    """D02：通过禁非空、返工必填、旧夹具豁免与目标集合精确对账。"""
    probe(r'''
assert.deepEqual(verify([row()]), []);
assert.deepEqual(f.verifyStructuredBlockers(hub, ts, "4-audit-pre", "通过", py({结论:"通过",退回:"无"}), out([])), []);
assert.ok(f.verifyStructuredBlockers(hub, ts, "4-audit-pre", "通过", py({结论:"通过",退回:"无"}), out([row()])).join("\n").includes("结论为通过时"));
assert.ok(f.verifyStructuredBlockers(hub, ts, "4-audit-pre", "返工", fields(), out([])).join("\n").includes("非空的 structured_blockers"));
assert.ok(f.verifyStructuredBlockers(hub, ts, "4-audit-pre", "返工", fields(), out(null)).join("\n").includes("必须是数组"));
assert.ok(verify(Array.from({length:21}, (_, i) => row({blocker_id:`B${i+1}`}))).join("\n").includes("至多 20 条"));
assert.ok(verify([row(), row()]).join("\n").includes("重复的 blocker_id"));
assert.ok(verify([row()], {}, fields("规划端")).join("\n").includes("return_target 集合"));
assert.ok(verify([row({return_target:"执行端"})], {}, fields("执行端")).join("\n").includes("一审"));
assert.ok(verify([row()], {}, fields("无")).join("\n").includes("return_target 集合"));
assert.deepEqual(f.verifyStructuredBlockers(hub, ts, "4-audit-pre", "返工", fields("合同端"), py({})), [], "无 v2 且无键的旧夹具必须豁免");
const mixed = [row({blocker_id:"B1", return_target:"规划端"}), row({blocker_id:"B2", return_target:"合同端"})];
assert.deepEqual(verify(mixed, {}, fields("规划端, 合同端")), []);
''')


def test_dynamic_field_codepoints_ids_and_text_rules():
    """D02：逐字段码点/格式边界、ID 兼容与反品味逐类规则。"""
    probe(r'''
const err = (r) => verify([r]).join("\n");
assert.ok(f.verifyStructuredBlockers(hub, ts, "4-audit-pre", "返工", fields(), out(["not a map"])).join("\n").includes("必须是对象"));
for (const [key, min] of [["clause_or_mutant_id",1],["normative_quote",8],["target_file",1],["target_quote",6],["counterexample_input",6],["corrupted_state",8]]) {
  const values = key === "normative_quote" ? ["x".repeat(7)] : key === "target_quote" || key === "counterexample_input" ? ["x".repeat(5)] : key === "corrupted_state" ? ["x".repeat(7)] : ["", "   "];
  for (const value of values) assert.ok(err(row({[key]:value})).includes(key), `下界 ${key}`);
}
for (const key of ["blocker_kind", "return_target", "blocker_id", "clause_or_mutant_id", "normative_quote", "target_file", "target_quote", "counterexample_input", "corrupted_state"]) {
  assert.ok(err(row({[key]:123})).includes(key), `非字符串 ${key}`);
  assert.ok(err(row({[key]:"   "})).includes(key), `纯空白 ${key}`);
}
for (const value of ["B0", "b1", "B-1", "B01", " B1"]) assert.ok(err(row({blocker_id:value})).includes("blocker_id"));
assert.deepEqual(verify([row({blocker_id:"B999999999999999999999"})]), []);
for (const key of ["clause_or_mutant_id", "normative_quote", "target_file", "target_quote", "counterexample_input", "corrupted_state"]) {
    const max = {clause_or_mutant_id:200,normative_quote:300,target_file:260,target_quote:300,counterexample_input:240,corrupted_state:260}[key];
  assert.ok(err(row({[key]:"x".repeat(max+1)})).includes(key), `上界 ${key}`);
}
assert.deepEqual(verify([row({counterexample_input:"😀".repeat(6), corrupted_state:"😀".repeat(8)})]), []);
assert.deepEqual(verify([row({counterexample_input:"😀".repeat(240), corrupted_state:"😀".repeat(260)})]), [], "码点而非 UTF-16 单元上限");
assert.ok(err(row({counterexample_input:"x".repeat(241), corrupted_state:"x".repeat(261)})).includes("counterexample_input"));
for (const kind of ["BAD", "unmet_contract_clause"]) assert.ok(err(row({blocker_kind:kind})).includes("blocker_kind 取值非法"));
for (const target of ["规划端", "合同端", "门禁端"]) assert.deepEqual(verify([row({return_target:target})], {}, fields(target)), []);
assert.ok(err(row({return_target:"BAD"})).includes("return_target"));
const contractFile = (() => { const [md, js] = contractPaths(hub, ts); return js; })();
const originalContract = JSON.parse(readFileSync(contractFile, "utf8"));
const saveContract = (v) => writeFileSync(contractFile, JSON.stringify(v), "utf8");
saveContract({...originalContract, public_surface:{items:[{surface_id:"PS-9"},{surface_id:"PS-OBJ"}]}, checks:[{id:"CHK-X"}]});
ts.get("contract").set("public_surface", py({items:[{surface_id:"PS-LIVE"}]}));
for (const id of ["D01", "D02", "PS-9", "PS-OBJ", "PS-LIVE", "CHK-X", "BEHAVIOR_CONTRACT", "FORBIDDEN", "SCOPE", "STOP_CONDITIONS", "VALIDATION_COMMANDS", "PLAN_GOAL"]) {
  assert.deepEqual(verify([row({clause_or_mutant_id:id, normative_quote:id === "PLAN_GOAL" ? quote : quote})]), [], id);
}
assert.ok(err(row({clause_or_mutant_id:"PS-MISSING"})).includes("不在生效合同的合法条款 ID 集合中"));
saveContract({}); ts.get("contract").delete("public_surface");
assert.deepEqual(verify([row({clause_or_mutant_id:"D42"})]), []); assert.deepEqual(verify([row({clause_or_mutant_id:"V42"})]), []);
assert.ok(err(row({clause_or_mutant_id:"PS-9"})).includes("不在生效合同的合法条款 ID 集合中"));
saveContract(originalContract);
for (const field of ["counterexample_input", "corrupted_state"]) {
  for (const text of ["无", "略", " NONE ", "NONE", "n/a", "null", "tbd", "待定", "见报告", "代码审查", "静态审查", "代码风格", "可读性", "任意输入", "正常输入"]) assert.ok(err(row({[field]:text})).includes("不得填无、略、代码审查、代码风格、可读性等空泛套话"), `${field}:${text}`);
  for (const text of ["+added", "-removed", "  +added", "  -removed"]) assert.ok(err(row({[field]:text})).includes("严禁以 - 或 + 开头"), `${field}:${text}`);
  for (const text of ["```ts\nconst x = 1;\n```", "@@ -1 +1 @@", "+ added", "- removed"]) assert.ok(err(row({[field]:text})).includes("违反禁代码泄漏约束"), `${field}:${text}`);
  const limit = field === "counterexample_input" ? 240 : 260;
  assert.deepEqual(verify([row({[field]:"x".repeat(limit)})]), [], `${field} 码点上限放行`);
  assert.ok(err(row({[field]:"x".repeat(limit+1)})).includes("违反禁代码泄漏约束"));
  assert.deepEqual(verify([row({[field]:["line one","line two","line three"].join("\n")})]), [], `${field} 三非空行放行`);
  assert.ok(err(row({[field]:["line one","line two","line three","line four"].join("\n")})).includes("违反禁代码泄漏约束"));
}
''')


def test_dynamic_normative_sources_taste_fence_and_text_rejections():
    """D02：规范引文反查、目标唯一性、哨兵与反品味硬约束。"""
    probe(r'''
const base = row();
for (const key of ["blocker_id", "return_target", "blocker_kind", "clause_or_mutant_id", "normative_quote", "target_file", "target_quote", "counterexample_input", "corrupted_state"]) {
  const missing = new Map(base); missing.delete(key);
  assert.ok(verify([missing]).join("\n").includes(key), key);
}
for (const changed of [
  {clause_or_mutant_id:"D99"}, {normative_quote:"不可引用的导航文字。"},
  {normative_quote:"不可引用的返工文字。"}, {target_file:"MISSING_FILE", target_quote:"错误哨兵"},
  {target_file:"HOLLOW_OR_MISSING_ASSERTION", target_quote:"HOLLOW_OR_MISSING_ASSERTION"},
  {counterexample_input:"无"}, {counterexample_input:"+added"}, {corrupted_state:"-removed"},
  {counterexample_input:"```ts\nconst x = 1;\n```"}, {corrupted_state:"代码审查"},
  {target_file:"../escape.py"}, {target_file:"/absolute.py"}, {target_file:"C:/absolute.py"},
  {target_file:"tests\\bad.py"}, {target_file:"tests/missing.py"},
]) assert.ok(verify([row(changed)]).length > 0, JSON.stringify(changed));
const target = {target_file:"tests/test_target.py", target_quote:crossQuote};
assert.deepEqual(verify([row(target)]), []);
assert.ok(verify([row({...target, target_quote:"repeated needle"})]).join("\n").includes("命中多处"));
assert.ok(verify([row({...target, target_quote:"absent target quote"})]).join("\n").includes("找不到 target_quote"));
assert.ok(verify([row({...target,target_file:"MISSING_FILE",target_quote:"HOLLOW_OR_MISSING_ASSERTION"})]).join("\n").includes("MISSING_FILE 时 target_quote 必须为 MISSING_TARGET"));
assert.ok(verify([row({...target,target_file:"HOLLOW_OR_MISSING_ASSERTION"})]).join("\n").includes("HOLLOW_OR_MISSING_ASSERTION 哨兵必须成对填写"));
assert.deepEqual(verify([row({target_file:"NORMATIVE_CONTRACT", target_quote:quote})]), []);
assert.deepEqual(verify([row({target_file:"PLAN_REPORT", target_quote:"规划报告独有原文", return_target:"规划端"})], {}, fields("规划端")), []);
assert.deepEqual(verify([row({target_file:"PLAN_REPORT", target_quote:"规划报告独有原文", clause_or_mutant_id:"PLAN_GOAL"})], {}, fields("合同端")), []);
assert.ok(verify([row({target_file:"PLAN_REPORT", target_quote:"规划报告独有原文", clause_or_mutant_id:"D01"})], {}, fields("合同端")).join("\n").includes("未在规范合同正文"));
assert.ok(f.verifyStructuredBlockers(hub, ts, "7-audit-post", "返工", fields("执行端"), out([row({return_target:"执行端",target_file:"PLAN_REPORT",target_quote:"规划报告独有原文"})])).join("\n").includes("未在规范合同正文"));
const hollow = row({return_target:"门禁端", target_file:"HOLLOW_OR_MISSING_ASSERTION", target_quote:"HOLLOW_OR_MISSING_ASSERTION"});
const hollowRow = py({dod_id:"D01", normative_dod_quote:quote, minimal_stub_hypothesis:"stub returns sentinel", killing_test_file:"HOLLOW_OR_MISSING_ASSERTION", killing_test_line_or_case:"HOLLOW_OR_MISSING_ASSERTION", killing_assertion_quote:"HOLLOW_OR_MISSING_ASSERTION"});
assert.deepEqual(verify([hollow], {stub_penetration_matrix:[hollowRow]}, fields("门禁端")), []);
assert.ok(verify([row({clause_or_mutant_id:"D02"})], {stub_penetration_matrix:[hollowRow]}, fields("门禁端")).join("\n").includes("clause_or_mutant_id=\"D01\""));
const postFields = fields("执行端", {阻塞项:"命名不够优雅"});
const taste = row({return_target:"执行端", target_file:"MISSING_FILE", target_quote:"MISSING_TARGET", counterexample_input:"建议增加防御性判空，尽管类型签名已保证非空", corrupted_state:"函数行数偏长建议拆分，变量命名不够优雅"});
const tasteError = f.verifyStructuredBlockers(hub, ts, "7-audit-post", "返工", postFields, out([taste])).join("\n");
assert.ok(tasteError.includes("纯重构/命名/函数拆分/类型已非空"));
assert.ok(tasteError.includes("counterexample_input 触发的具体错误状态或违约结果"));
for (const text of ["建议改为防御性判空", "推荐重命名局部变量", "最好优化循环逻辑", "可以考虑拆分模块", "变量命名不够清晰", "这个函数行数偏长", "这段代码风格欠佳", "类型系统已保证非空"]) {
  const e = f.verifyStructuredBlockers(hub, ts, "7-audit-post", "返工", fields("执行端"), out([row({return_target:"执行端",counterexample_input:"合法输入调用接口",corrupted_state:text})])).join("\n");
  assert.ok(e.includes("不得作为返工阻塞项"), text);
}
assert.deepEqual(f.verifyStructuredBlockers(hub, ts, "7-audit-post", "返工", postFields, out([row({...Object.fromEntries(taste), corrupted_state:"空输入触发返回 undefined，调用方随后抛出 TypeError"})])), []);
''')


def test_dynamic_mutation_spec_fallback_bad_inputs_and_repeated_references():
    """D02：post 优先、mutate_spec 回退与坏 JSON/形状/引用核验。"""
    probe(r'''
const post = join(root, "post-run"); mkdirSync(post, {recursive:true});
ts.set("exec", py({run_dir:post})); ts.set("workspaces", py({gate:{path:join(root,"gate")}, ["post-run"]:{path:post}}));
const eq = row({blocker_kind:"EQUIVALENT_MUTANT_FALLACY", clause_or_mutant_id:"EQ-1", return_target:"战后门禁", normative_quote:"MUTATION_EQUIVALENCE_CHALLENGE"});
const spec = join(post, "mutation-spec.json");
writeFileSync(spec, JSON.stringify({mutations:[{name:"EQ-1",equivalent:" "},{name:"EQ-2",equivalent:"unreachable"}]}));
assert.ok(verify([eq], {}, fields("战后门禁"), "7-audit-post").join("\n").includes("含非空 equivalent"));
writeFileSync(spec, JSON.stringify({mutations:[{name:"EQ-1",equivalent:"unreachable"},{name:"EQ-2",equivalent:"exhaustive"}]}));
assert.deepEqual(verify([eq, row({...Object.fromEntries(eq),blocker_id:"B2",clause_or_mutant_id:"EQ-2"})], {}, fields("战后门禁"), "7-audit-post"), []);
assert.deepEqual(verify([eq, row({...Object.fromEntries(eq),blocker_id:"B2",clause_or_mutant_id:"EQ-2"}), row({...Object.fromEntries(eq),blocker_id:"B3",clause_or_mutant_id:"EQ-1"})], {}, fields("战后门禁"), "7-audit-post"), [], "同一 equivalent 变异可重复引用");
assert.ok(verify([row({...Object.fromEntries(eq),clause_or_mutant_id:" EQ-1 "})], {}, fields("战后门禁"), "7-audit-post").join("\n").includes("未在 mutation-spec.json"), "ID 精确匹配不做包含");
rmSync(spec);
const fallback = join(root, "fallback-spec.json");
writeFileSync(fallback, JSON.stringify({mutations:[{name:"EQ-1",equivalent:"fallback"}]}));
ts.set("gate_post", py({mutate_spec:fallback}));
assert.deepEqual(verify([eq], {}, fields("战后门禁"), "7-audit-post"), []);
for (const text of ["{bad", "null", "[]", "{}", '{"mutations":{}}']) {
  writeFileSync(fallback, text);
  assert.ok(verify([eq], {}, fields("战后门禁"), "7-audit-post").join("\n").includes("mutation-spec.json 格式非法"), text);
}
ts.set("gate_post", py({mutate_spec:42}));
assert.ok(verify([eq], {}, fields("战后门禁"), "7-audit-post").join("\n").includes("读不到 mutation-spec.json"));
writeFileSync(spec, JSON.stringify({mutations:[{name:"EQ-1",equivalent:"post wins"}]}));
assert.deepEqual(verify([eq], {}, fields("战后门禁"), "7-audit-post"), [], "post 优先于回退");
''')


def test_dynamic_target_resolution_sources_boundaries_and_format_failures():
    """D02/D03：来源顺序、src 回退、35 行/坏路径与格式失败降级。"""
    probe(r'''
const { spawnSync } = await import("node:child_process");
const post = join(root, "post-run"); mkdirSync(post, {recursive:true});
ts.set("exec", py({run_dir:post}));
ts.set("workspaces", py({gate:{path:join(root,"gate")}, base:{path:join(root,"base")}, ["post-run"]:{path:post}}));
mkdirSync(join(root, "base", "tests"), {recursive:true});
writeFileSync(join(root, "base", "tests", "test_target.py"), sourceText, "utf8");
const target = {target_file:"tests/test_target.py", target_quote:crossQuote};
const check = (r, suffix="4-audit-pre", flds=fields()) => f.verifyStructuredBlockers(hub, ts, suffix, "返工", flds, out([r]));
assert.deepEqual(check(row(target)), []);
assert.deepEqual(check(row({...target,target_file:"./inputs/./src/tests/test_target.py"})), []);
writeFileSync(join(root, "gate", "src-only.py"), crossQuote);
assert.deepEqual(check(row({target_file:"src-only.py",target_quote:crossQuote})), [], "src/ 前缀回退");
assert.deepEqual(check(row({target_file:"src/src-only.py",target_quote:crossQuote})), [], "带 src/ 前缀的 VFS 路径回退");
const exact35 = Array.from({length:35}, (_,i) => `b${i}`).join("\n");
writeFileSync(join(root, "gate", "tests", "exact35.py"), exact35);
assert.deepEqual(check(row({...target,target_file:"tests/exact35.py",target_quote:exact35})), [], "35 行闭区间放行");
for (const path of ["", ".", "../x", "a//b", "a/./b", "/x", "C:/x", "a\\b", "a\u0000b"]) assert.ok(check(row({...target,target_file:path})).join("\n").includes("必须是仓库内相对 POSIX 路径"), path);
assert.ok(check(row({...target,target_quote:"uniqueTarget"})).join("\n").includes("target_quote 命中多处"));
assert.ok(check(row({...target,target_quote:"assert.equal(actual, expected); // repeated needle"})).join("\n").includes("请补充上下文使其唯一"));
assert.ok(check(row({...target,target_quote:"ab"})).join("\n").includes("target_quote"));
assert.ok(check(row({...target,target_quote:"not present anywhere"})).join("\n").includes("找不到 target_quote"));
const { symlinkSync } = await import("node:fs");
const outside = join(root, "outside.py"); writeFileSync(outside, crossQuote);
let linkError = null;
try { symlinkSync(outside, join(root, "gate", "tests", "link.py"), "file"); } catch (error) { linkError = error; }
if (linkError === null) assert.ok(check(row({...target,target_file:"tests/link.py"})).join("\n").includes("符号链接或重解析点"), "链接不得读取目标内容");
assert.ok(check(row({...target,target_file:"tests/absent.py"})).join("\n").includes("找不到目标文件"));
mkdirSync(join(root, "gate", "tests", "directory.py"));
assert.ok(check(row({...target,target_file:"tests/directory.py",target_quote:"const uniqueTarget = compute(input);"})).join("\n").includes("不是普通文件"));
const longText = Array.from({length:36}, (_,i) => `line${i}`).join("\n");
writeFileSync(join(root, "gate", "tests", "long.py"), longText);
assert.ok(check(row({...target,target_file:"tests/long.py",target_quote:longText})).join("\n").includes("超过 35 行"));
const repoGit = spawnSync("git", ["init", "-q"], {cwd:hub.repo});
assert.equal(repoGit.status, 0, "fixture git init");
spawnSync("git", ["config", "user.email", "fixture@example.invalid"], {cwd:hub.repo});
spawnSync("git", ["config", "user.name", "fixture"], {cwd:hub.repo});
writeFileSync(join(hub.repo, "blob.py"), crossQuote);
writeFileSync(join(hub.repo, "invalid-oracle.py"), Buffer.concat([Buffer.from(crossQuote + "\n", "utf8"), Buffer.from([0xff])]));
spawnSync("git", ["add", "blob.py", "invalid-oracle.py"], {cwd:hub.repo}); spawnSync("git", ["commit", "-qm", "fixture"], {cwd:hub.repo});
const blobSha = spawnSync("git", ["rev-parse", "HEAD"], {cwd:hub.repo,encoding:"utf8"}).stdout.trim();
ts.set("oracle", py({sha:blobSha}));
assert.deepEqual(check(row({target_file:"blob.py",target_quote:crossQuote})), [], "gate→oracle 来源顺序");
writeFileSync(join(root, "gate", "blob.py"), "gate override without quote\n", "utf8");
assert.ok(check(row({target_file:"blob.py",target_quote:crossQuote})).join("\n").includes("找不到 target_quote"), "gate 内容优先");
rmSync(join(root, "gate"), {recursive:true, force:true});
assert.deepEqual(check(row({target_file:"blob.py",target_quote:crossQuote})), [], "gate 缺失回退 oracle blob");
const invalidUtf8 = Buffer.concat([Buffer.from(crossQuote + "\n", "utf8"), Buffer.from([0xff, 0xfe])]);
assert.ok(Buffer.from(crossQuote + "\n", "utf8").equals(invalidUtf8.subarray(0, -2)), "非 UTF-8 夹具保留完整 target_quote");
const utf8Failure = (r, label) => {
  const result = check(r);
  assert.notDeepEqual(result, [], label + "：读取失败必须报错，不得静默回退");
};
mkdirSync(join(root, "gate", "tests"), {recursive:true});
writeFileSync(join(root, "gate", "tests", "invalid-utf8.py"), invalidUtf8);
writeFileSync(join(root, "base", "tests", "invalid-utf8.py"), crossQuote, "utf8");
writeFileSync(join(root, "base", "invalid-oracle.py"), crossQuote, "utf8");
utf8Failure(row({...target,target_file:"tests/invalid-utf8.py"}), "gate 非 UTF-8 不得回退到有效 oracle blob");
utf8Failure(row({...target,target_file:"invalid-oracle.py"}), "oracle 非 UTF-8 不得回退到有效 base");
ts.set("oracle", py({sha:"b".repeat(40)}));
rmSync(join(root, "gate"), {recursive:true, force:true});
rmSync(join(root, "base", "tests", "invalid-utf8.py"));
writeFileSync(join(root, "base", "tests", "invalid-base.py"), invalidUtf8);
utf8Failure(row({...target,target_file:"tests/invalid-base.py"}), "base 非 UTF-8 必须报错");
assert.deepEqual(check(row(target)), [], "gate→oracle→base 的最后回退");
rmSync(post, {recursive:true, force:true});
assert.ok(check(row({...target,target_file:"tests/test_target.py"}), "7-audit-post").join("\n").includes("终审找不到候选工作树"));
const fmt = (value) => f.formatVerifiedStructuredBlockers(hub, ts, "7-audit-post", value);
const changed = f.formatVerifiedStructuredBlockers(hub, ts, "4-audit-pre", out([row({...target,target_file:"tests/test_target.py"})]));
assert.equal(changed, fmt(out([row({...target,target_file:"tests/test_target.py"})])), "suffix 不改变格式化输出");
assert.equal(fmt(null), null); assert.equal(fmt(py({})), null); assert.equal(fmt(out([])), null);
const missingField = row({blocker_id:"B2"}); missingField.delete("corrupted_state");
const fallbackText = fmt(out([row({...target,target_file:"tests/absent.py"}), missingField]));
assert.ok(fallbackText.includes("target=tests/absent.py |") && fallbackText.endsWith("异常状态: "));
assert.ok(fallbackText.indexOf("B1") < fallbackText.indexOf("B2"));
assert.ok(!fallbackText.includes("\r"));
assert.equal(fmt(out([row()])), fmt(out([row()])));
const noSuffix = fmt(out([row({...target,target_file:"tests/absent.py"})]));
assert.ok(noSuffix.includes("target=tests/absent.py |"), "解析失败只写文件名，不伪造行号");
''')


def test_dynamic_equivalence_branch_and_formatting_sentinels():
    """D02/D03：等价变异反查、阶段/目标限制与精确行号格式化。"""
    probe(r'''
const post = join(root, "post-run");
mkdirSync(post, {recursive:true});
writeFileSync(join(post, "mutation-spec.json"), JSON.stringify({mutations:[
  {name:"EQ-1", equivalent:"穷举不可达分支"}, {name:"NOT-EQ"}
]}), "utf8");
ts.set("exec", py({run_dir:post}));
ts.set("workspaces", py({gate:{path:join(root,"gate")}, ["post-run"]:{path:post}}));
const eq = row({blocker_kind:"EQUIVALENT_MUTANT_FALLACY", clause_or_mutant_id:"EQ-1", return_target:"战后门禁", normative_quote:"MUTATION_EQUIVALENCE_CHALLENGE"});
assert.deepEqual(verify([eq], {}, fields("战后门禁"), "7-audit-post"), []);
assert.deepEqual(f.verifyAuditPostForensics(hub, ts, "7-audit-post", "返工", fields("战后门禁"), out([eq])), []);
assert.ok(verify([eq], {}, fields("战后门禁"), "4-audit-pre").join("\n").includes("仅允许终审"));
assert.ok(verify([row({...Object.fromEntries(eq), return_target:"门禁端"})], {}, fields("门禁端"), "7-audit-post").join("\n").includes("仅允许终审"));
assert.ok(verify([row({...Object.fromEntries(eq), return_target:"执行端"})], {}, fields("执行端"), "7-audit-post").join("\n").includes("未在规范合同正文"));
assert.deepEqual(verify([row({...Object.fromEntries(eq), return_target:"执行端", normative_quote:quote})], {}, fields("执行端"), "7-audit-post"), []);
assert.ok(verify([row({...Object.fromEntries(eq), clause_or_mutant_id:"NOT-EQ"})], {}, fields("战后门禁"), "7-audit-post").join("\n").includes("未在 mutation-spec.json"));
const target = row({target_file:"tests/test_target.py", target_quote:crossQuote});
assert.deepEqual(verify([target], {}, fields("合同端"), "7-audit-post"), []);
const formatted = f.formatVerifiedStructuredBlockers(hub, ts, "7-audit-post", out([target, eq]));
assert.ok(formatted.includes("- [B1][UNMET_CONTRACT_CLAUSE][D01 -> 合同端] target=tests/test_target.py:L2-L3 | 反例输入: 调用 compute(input) 且 input 为空对象 -> 异常状态: 函数抛出 TypeError 且返回 undefined"));
assert.ok(formatted.includes("target=MISSING_FILE |"));
assert.ok(!formatted.includes("MISSING_FILE:L"));
assert.equal(f.formatVerifiedStructuredBlockers(hub, ts, "7-audit-post", null), null);
assert.equal(f.formatVerifiedStructuredBlockers(hub, ts, "7-audit-post", py({})), null);
assert.equal(f.formatVerifiedStructuredBlockers(hub, ts, "7-audit-post", out([])), null);
''')


def test_dynamic_engine_post_history_confirmed_dismissed_and_stray_rulings():
    """D03：终审四类历史合并、stray rulings 出口与无 postDefects。"""
    probe(r'''
const { Engine, REAL_ENGINE_DEPS } = await import("./packages/hub/src/engine.ts");
const engine = new Engine(hub, {}, "T116", REAL_ENGINE_DEPS);
const post = join(root, "post-run"); mkdirSync(post, {recursive:true}); mkdirSync(join(post, "tests"));
writeFileSync(join(post, "tests", "test_target.py"), sourceText);
const state = py(JSON.parse(JSON.stringify(ts, (_k,v) => v instanceof Map ? Object.fromEntries(v) : v)));
state.set("exec", py({run_dir:post})); state.set("workspaces", py({gate:{path:join(root,"gate")}, ["post-run"]:{path:post}}));
state.set("gate_post_mode", "whitebox_mutate"); state.set("gate_post", py({defects:[]}));
const postFields = fields("执行端", {阻塞项:"原阻塞项原文必须保留"});
const target = row({return_target:"执行端", target_file:"tests/test_target.py", target_quote:crossQuote});
const ruling = (test, kind, note) => py({test, ruling:kind, normative_evidence_quote:quote, note});
const review = out([target], {defect_rulings:[
  ruling("tests/test_confirmed.py::test_bug", "CONFIRMED_CONTRACT_BUG", "修复该缺陷"),
  ruling("tests/test_dismissed.py::test_boundary", "DISMISSED_UNDEFINED_BOUNDARY", "合同未定义")
]});
await engine.afterDelivery(state, "7-audit-post", postFields, review);
const history = state.get("audit_history").at(-1).get("blockers");
assert.ok(history.includes("原阻塞项原文必须保留"));
assert.ok(history.includes("[CONFIRMED_CONTRACT_BUG] tests/test_confirmed.py::test_bug：修复该缺陷"));
assert.ok(history.includes("终审已驳回、免改的越界白盒用例（返工时不要照它们改）：tests/test_dismissed.py::test_boundary"));
assert.ok(history.includes("- [B1][UNMET_CONTRACT_CLAUSE][D01 -> 执行端] target=tests/test_target.py:L2-L3 |"));
assert.ok(history.indexOf("原阻塞项原文") < history.indexOf("[CONFIRMED_CONTRACT_BUG]"));
assert.ok(history.indexOf("[CONFIRMED_CONTRACT_BUG]") < history.indexOf("终审已驳回"));
assert.ok(history.indexOf("终审已驳回") < history.indexOf("- [B1]"));
assert.deepEqual(state.get("dismissed_whitebox_tests"), ["tests/test_dismissed.py::test_boundary"]);
assert.ok(history.includes("- [B1][UNMET_CONTRACT_CLAUSE][D01 -> 执行端] target=tests/test_target.py:L2-L3 | 反例输入: 调用 compute(input) 且 input 为空对象 -> 异常状态: 函数抛出 TypeError 且返回 undefined"), "终审结构化行保留精确行号与完整三要素");
const stray = await engine.verifyDelivery(state, "audit-sonnet", "7-audit-post", out([], {defect_rulings:[ruling("x", "CONFIRMED_CONTRACT_BUG", "修复该缺陷")]}), postFields);
assert.ok(stray.join("\n").includes("defect_rulings"), "无 postDefects 的 stray rulings 必须被拒");
const strayWithA2 = await engine.verifyDelivery(state, "audit-sonnet", "7-audit-post", py({review_schema_v2:true, defect_rulings:[ruling("x", "CONFIRMED_CONTRACT_BUG", "修复该缺陷")]}), postFields);
assert.ok(strayWithA2.join("\n").includes("defect_rulings"), "无 postDefects 的 stray rulings 出口保持原错误");
assert.ok(strayWithA2.join("\n").includes("非空的 structured_blockers"), "stray rulings 不得提前 return 吞掉 A2");
const passState = py(JSON.parse(JSON.stringify(state, (_k,v) => v instanceof Map ? Object.fromEntries(v) : v)));
await engine.afterDelivery(passState, "7-audit-post", py({结论:"通过",退回:"无",阻塞项:"无"}), out([target]));
assert.equal(passState.get("audit_history").at(-1).get("blockers"), "无", "通过时不得注入结构化行");
''')


def test_dynamic_engine_hotfix_dual_paths_and_history_injection():
    """D03：A2 先于豁免、终审双模式、错误拼接与历史行注入。"""
    probe(r'''
const { Engine, REAL_ENGINE_DEPS } = await import("./packages/hub/src/engine.ts");
const engine = new Engine(hub, {}, "T116", REAL_ENGINE_DEPS);
const hotTs = py(JSON.parse(JSON.stringify(ts, (_k,v) => v instanceof Map ? Object.fromEntries(v) : v)));
hotTs.set("oracle", py({sha:"b".repeat(40), hotfix_diff:"diff --git a/a b/a"}));
const missing = py({review_schema_v2:true, report:"D01 D02"});
const hotErrors = await engine.verifyDelivery(hotTs, "audit-sonnet", "4-audit-pre", missing, fields());
assert.ok(hotErrors.join("\n").includes("非空的 structured_blockers"), "热修补不得豁免 A2");
assert.deepEqual(f.verifyAuditPreForensics(hub, hotTs, "返工", fields("合同端"), py({report:"旧夹具"})), [], "无 v2 无键旧夹具仍豁免");
const cleanPre = await engine.verifyDelivery(hotTs, "audit-sonnet", "4-audit-pre", py({report:"D01 D02"}), py({结论:"返工",退回:"规划端",阻塞项:"D01"}));
assert.ok(cleanPre.length === 0, cleanPre.join("\n"));
const post = join(root, "post-run"); mkdirSync(post, {recursive:true});
mkdirSync(join(post, "tests"), {recursive:true});
writeFileSync(join(post, "tests", "test_target.py"), sourceText, "utf8");
const postTs = py(JSON.parse(JSON.stringify(ts, (_k,v) => v instanceof Map ? Object.fromEntries(v) : v)));
postTs.set("gate_post_mode", "contract_checks");
postTs.set("exec", py({run_dir:post}));
postTs.set("workspaces", py({gate:{path:join(root,"gate")}, ["post-run"]:{path:post}}));
const postMissing = await engine.verifyDelivery(postTs, "audit-sonnet", "7-audit-post", py({review_schema_v2:true}), fields());
assert.ok(postMissing.join("\n").includes("非空的 structured_blockers"), "contract_checks 必须接 A2");
postTs.set("gate_post_mode", "whitebox_mutate");
const wbMissing = await engine.verifyDelivery(postTs, "audit-sonnet", "7-audit-post", py({review_schema_v2:true}), fields());
assert.ok(wbMissing.join("\n").includes("非空的 structured_blockers"), "whitebox_mutate 必须接 A2");
postTs.set("gate_post", py({deselected_mutations_ok:true, defects:[{test:"tests/test_x.py::test_bug", contract:quote, where:"tests/test_target.py:2"}]}));
const postFields = fields("执行端", {阻塞项:"执行端须修复"});
const badRuling = py({review_schema_v2:true, defect_rulings:[{test:"different-test", ruling:"CONFIRMED_CONTRACT_BUG", normative_evidence_quote:quote, note:"修复该缺陷"}]});
const combined = await engine.verifyDelivery(postTs, "audit-sonnet", "7-audit-post", badRuling, postFields);
assert.ok(combined.join("\n").includes("defect_rulings"));
assert.ok(combined.join("\n").includes("非空的 structured_blockers"), "不得提前 return 吞掉 A2");
const structured = row({target_file:"tests/test_target.py", target_quote:crossQuote});
await engine.afterDelivery(postTs, "4-audit-pre", fields(), out([structured]));
assert.ok(String(postTs.get("audit_history").at(-1).get("blockers")).includes("target=tests/test_target.py:L2-L3"));
''')


def test_dynamic_runtime_prompt_and_worker_audit_block():
    """D04：真实 turnPrompt/常量与 worker audit 块，而非裸源码子串。"""
    probe(r'''
const { Hub: PromptHub } = await import("./packages/hub/src/mailbox.ts");
const { turnPrompt } = await import("./packages/hub/src/prompt.ts");
const { OUTPUT_SPECS, ROLE_EXTRA_OUTPUT } = await import("./packages/hub/src/constants.ts");
const promptHub = new PromptHub(root); promptHub.ensure();
for (const id of ["T116", "T116-4-audit-pre", "T116-7-audit-post"]) mkdirSync(promptHub.taskDir(id), {recursive:true});
writeFileSync(join(promptHub.taskDir("T116"), "brief.md"), "# Brief\n");
const ps = py(JSON.parse(JSON.stringify(ts, (_k,v) => v instanceof Map ? Object.fromEntries(v) : v)));
ps.set("title", "T116 fixture"); ps.set("stages", new Map()); ps.set("notes", []); ps.set("reworks", new Map()); ps.set("audit_pre", new Map()); ps.set("audit_post", new Map());
const runtimeTokens = ["structured_blockers","blocker_id","return_target","blocker_kind","UNMET_CONTRACT_CLAUSE","COUNTEREXAMPLE_TRACE","EQUIVALENT_MUTANT_FALLACY","clause_or_mutant_id","normative_quote","target_file","target_quote","counterexample_input","corrupted_state","MISSING_FILE","MISSING_TARGET","HOLLOW_OR_MISSING_ASSERTION","MUTATION_EQUIVALENCE_CHALLENGE"];
for (const suffix of ["4-audit-pre", "7-audit-post"]) {
  const text = turnPrompt(promptHub, ps, "audit-sonnet", `T116-${suffix}`, [], root);
  for (const token of runtimeTokens) assert.ok(text.includes(token), `${suffix} 运行时缺 ${token}`);
  for (const token of ["stub_penetration_matrix","fanout_review_checks","review_schema_v2","defect_rulings","CONFIRMED_CONTRACT_BUG","deselected_mutations_ok","1-based"]) assert.ok(text.includes(token), `${suffix} 旧令牌缺 ${token}`);
  assert.ok(text.includes("禁以 - 或 + 开头"));
  assert.ok(text.includes("禁止纯命名/函数拆分/风格/类型已非空的防御性判空阻塞项"));
  assert.ok(!text.includes("有缺陷时不能判通过"));
}
const postPrompt = turnPrompt(promptHub, ps, "audit-sonnet", "T116-7-audit-post", [], root);
assert.ok(postPrompt.includes("CONFIRMED_CONTRACT_BUG` 并判 `返工` 退回执行端，须同步填写 `structured_blockers`"), "CONFIRMED 与结构化退单双令牌必须同句");
for (const value of [OUTPUT_SPECS.audit, ROLE_EXTRA_OUTPUT.audit]) {
  for (const token of runtimeTokens.concat(["NORMATIVE_CONTRACT","PLAN_REPORT","1..20","return_to","纯命名","代码围栏"])) assert.ok(value.includes(token), `audit 常量缺 ${token}`);
}
assert.ok(!OUTPUT_SPECS.audit.includes("structured_blockers") || OUTPUT_SPECS.audit.includes("return_to"));
for (const role of ["planner", "contract", "gate"]) {
  assert.ok(!OUTPUT_SPECS[role]?.includes("structured_blockers"), `${role} 不得混入 A2`);
  assert.ok(!ROLE_EXTRA_OUTPUT[role]?.includes("structured_blockers"), `${role} extra 不得混入 A2`);
}
const worker = readFileSync(join(process.cwd(), "..", "scripts", "hub", "worker.md"), "utf8");
const block = worker.match(/<!-- 角色:audit -->([\s\S]*?)<!-- \/角色 -->/u);
assert.ok(block, "worker.md 缺 audit 角色块");
for (const token of runtimeTokens) assert.ok(block[1].includes(token), `worker audit 块缺 ${token}`);
''')


def test_dynamic_required_business_test_suite_executes_real_scenarios():
    """D05：V02 同路径真实执行合同第 14 节业务测试，空壳/缺失必须红。"""
    rc, timed_out, output, _ = run_capture(
        ["bun", "test", "--max-concurrency", "4", "--timeout", "30000",
         "packages/hub/test/audit-structured-blockers.test.ts"],
        cwd=str(TS), timeout=180,
    )
    assert not timed_out, output[-2000:]
    assert rc == 0 and re.search(r"[1-9]\d* pass", output), output[-3000:]
    passed = re.findall(r"^\s*(\d+) pass$", output, flags=re.M)
    assert passed and int(passed[-1]) >= 11, "合同第 14 节 11 组场景必须真实执行"
    for index in range(1, 12):
        assert f"T116 A2 {index:02d}" in output, f"缺第 {index} 组真实业务场景"


def test_dynamic_broker_and_hub_two_stage_round_trip():
    """D01：Broker 拒收归因与 Hub readDraftDeliverable→deliveredOutput 正例。"""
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
import { readDraftDeliverable } from "./packages/hub/src/turn.ts";
import { deliveredOutput } from "./packages/hub/src/delivery.ts";
const schemas = resolve("../scripts/hub/schemas");
const root = mkdtempSync(join(tmpdir(), "themis-t116-broker-"));
let db;
const row = { blocker_id:"B1", return_target:"合同端", blocker_kind:"UNMET_CONTRACT_CLAUSE", clause_or_mutant_id:"D01",
  normative_quote:"规范合同要求空输入必须返回明确错误。", target_file:"MISSING_FILE", target_quote:"MISSING_TARGET",
  counterexample_input:"空对象输入调用接口", corrupted_state:"接口返回 undefined 状态" };
const legacy = {conclusion:"返工", return_to:"合同端", blockers:"D01 违约"};
async function send(raw) {
  const attemptId = `att_${randomUUID()}`, taskId = "T116-4-audit-pre", sessionId = `sess_${randomUUID()}`, now = utcNow();
  const dir = join(root, randomUUID());
  for (const part of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, part), {recursive:true});
  const draft = join(dir, "draft");
  writeFileSync(join(draft, "report.md"), "report"); writeFileSync(join(draft, "state.md"), "state");
  writeFileSync(join(draft, "review.json"), raw);
  db = ControlDb.open(join(dir, "control.db"));
  const manifest = {schema_version: "2.0", launch_id: `lch_${randomUUID()}`, project_id: "p", task_id: taskId, attempt_id: attemptId, worker_name: "audit-sonnet", role: "auditor", attempt_purpose: "STAGE", session_id: sessionId, phase: "AUDIT_PRE", stage_revision: 1, state_version: 2, kernel_epoch: "epoch", fence: 1, config_revision: 1, policy_sha256: sha256Prefixed("p"), prompt_artifact_id: "a", context_artifact_ids: [], source_manifest_sha256: sha256Prefixed("s"), role_tools: [...V2_TOOLS], read_roots: ["src", "build", "tmp", "draft"], write_rules: [{root: "draft", pattern: "**", actions: ["create"]}], deny_rules: [], backend_profile: "TOOLS_ONLY", provider_ref: "loopback-sse", model_id: "v", requested_thinking_level: "off", degradation_policy: "reject", limits: {timeout_ms: 60000, command_timeout_ms: 10000, memory_limit_bytes: 536870912, pids_limit: 32, max_tool_calls: 64, max_inference_calls: 16, log_limit_bytes: 1048576, total_log_limit_bytes: 4194304, context_budget_tokens: 32000, output_budget_tokens: 4096}, inbox_msg_ids: [], carry_source: null, runner_profiles: {}};
  const sha = sha256Prefixed(canonicalJson(manifest));
  db.db.prepare("INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', 'AUDIT_PRE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)").run(taskId, manifest.policy_sha256, now, now);
  db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'auditor', ?)").run(sessionId, taskId, now);
  db.db.prepare("INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_audit', 'auditor', 'AUDIT_PRE', 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)").run(attemptId, taskId, sessionId, Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);
  const adj = new BrokerAdjudicator({controlDb: db, repoRoot: dir, kernelEpoch: "epoch", hubSchemasDir: schemas});
  adj.registerAttempt({manifest, launchManifestSha256: sha, roots: {src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft}, turnDeadlineMonoMs: Math.floor(performance.now()) + 60000, requireRoleSchemaValidation: true});
  const peer = {clientPid: process.pid, processStartId: "t116"};
  const ticket = issueLaunchTicket(db, {attemptId, kernelEpoch: "epoch", grantManifestSha256: sha});
  const boot = await adj.handleRpc("worker.bootstrap", {ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t116", launch_manifest_sha256: sha}, peer);
  assert.equal("error" in boot, false);
  const result = await adj.handleRpc("worker.tool", {attempt_id: attemptId, kernel_epoch: "epoch", fence: 1, call_id: "c", accepted_response_id: "r", call_index: 0, operation_key: `op_${randomUUID()}`, tool: "mail_send", arguments: {to: "womovie-c8", kind: "DELIVERY", disposition: "DELIVERED", summary: "ok", verification: "ok", deviation: "无", decision_needed: "无", evidence_ids: [], in_reply_to: null, candidate_manifest_sha256: null, commit_oid: null}}, peer);
  const status = db.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId).status;
  const terminal = db.getTerminalOutboxMessage(attemptId);
  const terminalBody = terminal && typeof terminal.body_json === "string" ? terminal.body_json : null;
  db.close(); db = null;
  return {result, status, dir, draft, attemptId, terminalBody};
}
try {
  const valid = await send(JSON.stringify({...legacy, structured_blockers:[row]}));
  assert.equal(valid.result.result.ok, true, JSON.stringify(valid.result));
  assert.equal(valid.result.result.code, "OK"); assert.equal(valid.result.result.retryable, false);
  assert.deepEqual(Object.keys(valid.result.result.data).sort(), ["accepted", "terminal", "msg_id", "receipt_id", "event_seq"].sort());
  assert.equal(valid.result.result.data.accepted, true); assert.equal(valid.result.result.data.terminal, true);
  assert.equal(typeof valid.result.result.data.msg_id, "string");
  assert.equal(typeof valid.result.result.data.receipt_id, "string");
  assert.equal(typeof valid.result.result.data.event_seq, "number");
  assert.equal(valid.status, "FINALIZED");
  assert.ok(typeof valid.terminalBody === "string");
  const hubOut = readDraftDeliverable("auditor", valid.draft, valid.terminalBody, valid.dir);
  assert.equal(hubOut.get("review_schema_v2"), true);
  assert.deepEqual(hubOut.get("structured_blockers"), [new Map(Object.entries(row))]);
  assert.deepEqual(deliveredOutput("audit", hubOut), [hubOut, null]);
  const historical = await send(JSON.stringify(legacy));
  assert.equal(historical.result.result.ok, true);
  const missing = {...row}; delete missing.target_quote;
  for (const badReview of [
    {...legacy, structured_blockers:null}, {...legacy, structured_blockers:[missing]},
    {...legacy, structured_blockers:[{...row, blocker_kind:"BAD"}]},
    {...legacy, structured_blockers:[{...row, return_target:"BAD"}]},
    {...legacy, structured_blockers:[{...row, blocker_id:"B0"}]},
    {...legacy, structured_blockers:[{...row, extra:true}]}, {...legacy, review_schema_v2:true},
  ]) {
    const bad = await send(JSON.stringify(badReview));
    assert.equal(bad.result.result.ok, false, JSON.stringify(badReview));
    assert.equal(bad.result.result.code, "VALIDATION_REJECTED");
    assert.equal(bad.result.result.retryable, true);
    assert.ok(bad.result.result.error.message.startsWith("draft/review.json: "));
    assert.equal(bad.status, "RUNNING");
    if (Object.hasOwn(badReview, "review_schema_v2")) {
      assert.ok(bad.result.result.error.message.includes('unexpected property \"review_schema_v2\"'));
      assert.ok(!bad.result.result.error.message.includes("/structured_blockers"));
    } else {
      assert.ok(bad.result.result.error.message.includes("/structured_blockers"), "必须来自 Ajv 子路径而非顶层 unexpected property");
      assert.ok(!bad.result.result.error.message.includes("unexpected property"));
    }
  }
  for (const value of [null, "x", {}]) {
    const dir = join(root, randomUUID()); mkdirSync(dir);
    writeFileSync(join(dir, "review.json"), JSON.stringify({...legacy, structured_blockers:value}));
    assert.equal(readDraftDeliverable("auditor", dir, JSON.stringify({kind:"DELIVERY"}), root), null);
  }
} finally { if (db) db.close(); rmSync(root, {recursive:true, force:true}); }
''', cwd=str(TS), timeout=180)
