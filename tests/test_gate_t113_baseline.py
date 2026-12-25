r"""T113 黑盒基准：C2 四类一阶扇出、豁免闭环与活跃锚点导航。

新入口只在用例内导入；基线允许缺模块而红，不得收集失败。
静态用例检查合同钉死的协议与接线；动态用例走真实 Bun/Hub 实现。
"""

import json
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
SCHEMA = REPO_ROOT / "scripts/hub/schemas/contract.json"
PACKAGE = REPO_ROOT / "ts/packages/hub/package.json"
WORKER = REPO_ROOT / "scripts/hub/worker.md"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def check_schema_keywords(node):
    allowed = {
        "type", "properties", "required", "additionalProperties", "enum",
        "const", "items", "minLength", "maxLength", "pattern", "description",
    }
    assert isinstance(node, dict) and set(node) <= allowed
    for value in node.get("properties", {}).values():
        check_schema_keywords(value)
    if "items" in node:
        check_schema_keywords(node["items"])


def bun_probe(body, timeout=120):
    return run_bun_probe(body, cwd=str(TS), timeout=timeout)


FANOUT_IMPORT = r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
const { runContractFanoutProbe } = await import("./packages/hub/src/fanout.ts");
const roots: string[] = [];
function put(root: string, rel: string, text: string) {
  const path = join(root, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "themis-t113-")); roots.push(root);
  for (const args of [["init", "-q"], ["config", "user.email", "t113@example.invalid"], ["config", "user.name", "t113"]])
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  put(root, "ts/packages/hub/package.json", JSON.stringify({name: "@themis/hub", exports: {"./a": "./src/a.ts", "./wild/*": "./src/wild/*.ts", "./cond": {types: "./src/a.ts"}}}));
  put(root, "ts/packages/other/package.json", JSON.stringify({name: "@themis/other", exports: {"./a": "./src/a.ts"}}));
  put(root, "ts/packages/hub/src/a.ts", "// 😀 header\r\nexport const thing = 1;\r\nexport const other = 2;\r\n");
  put(root, "ts/packages/hub/src/b.ts", 'import { thing } from "./a.ts";\r\nexport { other } from "./a.ts";\r\n');
  put(root, "ts/packages/other/src/c.ts", 'import def, { thing as t } from "@themis/hub/a";\r\n');
  put(root, "ts/packages/hub/src/ignored.test.ts", 'import "./a.ts";\n');
  put(root, "ts/mutations/active.ts.json", JSON.stringify({mutations: [
    {name: "live", file: "ts/packages/hub/src/a.ts", old: "export const thing = 1;\r\nexport const other = 2;"},
    {name: "absent", file: "ts/packages/hub/src/a.ts", old: "NO_SUCH_ANCHOR"},
    {name: "empty", file: "ts/packages/hub/src/a.ts", old: ""},
  ]}));
  put(root, "ts/mutations/retired.ts.json", JSON.stringify({mutations: [{name: "gone", file: "ts/packages/hub/src/b.ts", old: "import { thing }"}]}));
  put(root, "ts/packages/contracts/test/mutation-specs.test.ts", 'const RETIRED_PRE_CUTOVER_SPECS = new Set([\n  "retired.ts.json",\n]);\n');
  put(root, "scripts/hub/schemas/audit.json", "{}");
  execFileSync("git", ["add", "-A"], { cwd: root, stdio: "pipe" });
  execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: root, stdio: "pipe" });
  const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  return {root, base, hub: {repo: root}, ts: new Map([["base_head", base], ["workspaces", new Map([["base", new Map([["path", root], ["commit", base]])]])]])};
}
function scope(modified: string[] = [], added: string[] = [], deleted: string[] = []) {
  return new Map([["scope", new Map([["allowed_modified_files", modified], ["allowed_new_files", added], ["allowed_deleted_files", deleted]])]]);
}
function surface(item: any) { return new Map([["policy", "FROZEN_PUBLIC_SURFACE"], ["items", [new Map(Object.entries(item))]]]); }
function waiver(rule_id: string, target_path: string, reason = "确认范围完整无需扩围") { return new Map([["rule_id", rule_id], ["target_path", target_path], ["reason", reason]]); }
function output(waivers: any[] = [], extra: any = {}) { return new Map([["fanout_waivers", waivers], ...Object.entries(extra)]); }
function run(f: any, derived: any, surf: any = null, out: any = new Map(), ts = f.ts) {
  return runContractFanoutProbe(f.hub, ts, derived, surf, out);
}
'''

def test_static_waiver_schema_and_dual_endpoint_tokens():
    """D01/B1：Schema 精确形状、11 关键字与双端同步点。"""
    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    assert schema["required"] == ["letter", "report", "state"]
    assert schema["additionalProperties"] is False
    check_schema_keywords(schema)
    assert "fanout_waivers" in schema["properties"]
    waiver = schema["properties"]["fanout_waivers"]
    assert waiver["type"] == "array"
    assert waiver["items"]["required"] == ["rule_id", "target_path", "reason"]
    assert waiver["items"]["additionalProperties"] is False
    props = waiver["items"]["properties"]
    assert props["rule_id"]["enum"] == [
        "INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT",
        "PRESERVE_MUTATION_SPEC_ANCHORS",
        "SCHEMA_META_ONLY_NO_CONSUMER_CHANGE",
    ]
    assert (props["target_path"]["minLength"], props["target_path"]["maxLength"]) == (1, 260)
    assert (props["reason"]["minLength"], props["reason"]["maxLength"]) == (8, 240)
    broker = read_rel("ts/packages/broker/src/adjudicator.ts")
    import re
    assert re.search(r"[\"']fanout_waivers[\"']", broker)
    assert re.search(r"err\.includes\([\"']/fanout_waivers[\"']\)", broker)
    turn = read_rel("ts/packages/hub/src/turn.ts")
    import re
    assert re.search(r"meta\.has\([\"']fanout_waivers[\"']\)", turn)
    assert re.search(r"Array\.isArray\([^\n]*fanout_waivers", turn)
    assert json.loads(PACKAGE.read_text(encoding="utf-8"))["exports"]["./fanout"] == "./src/fanout.ts"
    contract_block = WORKER.read_text(encoding="utf-8").split("<!-- 角色:contract -->", 1)[1].split("<!-- /角色 -->", 1)[0]
    for token in ("fanout_waivers", "INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", "PRESERVE_MUTATION_SPEC_ANCHORS", "SCHEMA_META_ONLY_NO_CONSUMER_CHANGE", "target_path", "reason", "AUTO-MUT-", "draft/contract-meta.json"):
        assert token in contract_block


def test_static_probe_wiring_and_role_audit_tokens():
    """D04/D05/B8–B9：真实接线调用点与一审提示词。"""
    accept = read_rel("ts/packages/hub/src/accept.ts")
    import re
    assert re.search(r"runContractFanoutProbe\(hub,\s*ts,\s*derived,\s*surface,\s*output\)", accept)
    assert re.search(r"return\s+fanout\.blockingProblems", accept)
    assert re.search(r"resolveContractRepoNavigation\(hub,\s*ts,\s*baseMarkup,\s*output,\s*fanout\.autoNavItems\)", accept)
    assert re.search(r"contractEntry\.set\(\s*[\"']fanout_audit_warnings[\"'],\s*fanout\.auditPreWarningsMd\s*\)", accept)
    assert re.search(r"bumpedContract\.set\(\s*[\"']fanout_audit_warnings[\"']", accept)
    for rel in ("ts/packages/hub/src/taskstate.ts", "ts/packages/hub/src/engine.ts"):
        text = read_rel(rel)
        assert "fanout_audit_warnings" in text and "4-audit-pre" in text
        assert "hotfix_diff" in text and "hotfix" in text and "reason" in text
    worker = WORKER.read_text(encoding="utf-8")
    audit_block = worker.split("<!-- 角色:audit -->", 1)[1].split("<!-- /角色 -->", 1)[0]
    for token in ("fanout_audit_warnings", "一阶反向引用扇出核查清单", "变异清单修改提醒", "4-audit-pre"):
        assert token in audit_block


def test_dynamic_empty_scope_short_circuit_and_waiver_validation():
    """D02/B0/B5：无 Scope 立即空结果；非法豁免逐项阻断。"""
    bun_probe(FANOUT_IMPORT + r'''
try {
  const f = fixture();
  const empty = run(f, new Map());
  assert.deepEqual(empty, {blockingProblems: [], autoNavItems: [], auditPreWarningsMd: ""});
  assert.deepEqual(run(f, scope()), empty);
  const bad = run(f, scope(["ts/packages/hub/src/a.ts"]), null, output([
    waiver("BAD_RULE", "x"), waiver("PRESERVE_MUTATION_SPEC_ANCHORS", ""),
    waiver("PRESERVE_MUTATION_SPEC_ANCHORS", "x", "1234567"),
  ]));
  assert.deepEqual(bad.blockingProblems, [0, 1, 2].map(i => `fanout_waivers[${i}] 不合法（rule_id/target_path/reason 不符合豁免协议）`));
  assert.equal(bad.autoNavItems.length, 0);
''' + FOOTER)


def test_dynamic_package_export_and_internal_module_rules():
    """D02/B2–B3：1a 不可豁免、exports 递归与 1b 豁免边界。"""
    bun_probe(FANOUT_IMPORT + r'''
try {
  const f = fixture();
  const entry = "ts/packages/hub/src/newent.ts";
  const surf = surface({surface_id: "PS-X", kind: "EXPORT_SYMBOL", entry_path: entry});
  const bad = run(f, scope([], [entry]), surf, output([waiver("PRESERVE_MUTATION_SPEC_ANCHORS", entry)]));
  assert.equal(bad.blockingProblems[0], `[1a] public_surface PS-X 的入口 ${entry} 未映射到 ts/packages/hub/package.json#exports，且 ts/packages/hub/package.json 不在 allowed_modified_files（规则 1a 不可豁免）`);
  assert.ok(bad.blockingProblems.some((p: string) => p.startsWith("[1b]")));
  assert.deepEqual(run(f, scope(["ts/packages/hub/package.json"], [entry]), surf).blockingProblems, []);
  assert.deepEqual(run(f, scope(["ts/packages/hub/package.json"]), surface({surface_id: "PS-W", kind: "TYPE_SHAPE", entry_path: "ts/packages/hub/src/a.ts"})).blockingProblems, []);
  assert.deepEqual(run(f, scope(), surface({surface_id: "PS-WILD", kind: "EXPORT_SYMBOL", entry_path: "ts/packages/hub/src/wild/sub.ts"})).blockingProblems, []);
  const internal = "ts/packages/hub/src/internalmod.ts";
  assert.ok(run(f, scope([], [internal])).blockingProblems[0].startsWith("[1b]"));
  for (const target of [internal, "ts/packages/hub/package.json"]) {
    for (const reason of ["😀".repeat(8), "x".repeat(240)]) {
      assert.deepEqual(run(f, scope([], [internal, "ts/packages/hub/src/x.test.ts"]), null, output([waiver("INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", target, reason)])).blockingProblems, []);
    }
  }
  for (const reason of ["x".repeat(7), "x".repeat(241)]) {
    assert.ok(run(f, scope([], [internal]), null, output([waiver("INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", internal, reason)])).blockingProblems.some((p: string) => p.includes("不合法")));
  }
''' + FOOTER)


def test_dynamic_active_anchors_retirement_and_auto_navigation():
    """D03/B4：活跃/退役隔离、精确行区间与七键导航。"""
    bun_probe(FANOUT_IMPORT + r'''
try {
  const f = fixture();
  const target = "ts/packages/hub/src/a.ts";
  const blocked = run(f, scope([target]));
  assert.equal(blocked.blockingProblems.length, 1);
  assert.ok(blocked.blockingProblems[0].startsWith(`[2] ${target} 命中活跃变异清单 ts/mutations/active.ts.json（共 1 条活跃锚点）`));
  assert.equal(blocked.autoNavItems.length, 0);
  assert.deepEqual(run(f, scope(["ts/packages/hub/src/b.ts"])).blockingProblems, []);
  for (const waiverTarget of [target, "ts/mutations/active.ts.json"]) {
    const ok = run(f, scope([target]), null, output([waiver("PRESERVE_MUTATION_SPEC_ANCHORS", waiverTarget)]));
    assert.deepEqual(ok.blockingProblems, []);
    assert.equal(ok.autoNavItems.length, 1);
    const item = ok.autoNavItems[0];
    assert.deepEqual([...item.keys()], ["nav_id", "kind", "file", "start_line", "end_line", "anchor_preview", "note"]);
    assert.equal(item.get("nav_id"), "AUTO-MUT-1");
    assert.equal(item.get("kind"), "PITFALL_OR_INVARIANT");
    assert.equal(item.get("file"), target);
    assert.equal(item.get("start_line"), 2n);
    assert.equal(item.get("end_line"), 3n);
    assert.equal(item.get("anchor_preview"), "export const thing = 1;");
    const note = item.get("note");
    assert.ok(note.includes("禁扰内核自测变异锚点（来自 ts/mutations/active.ts.json）：保持 L2-L3"));
    assert.ok([...note].length >= 4 && [...note].length <= 240);
    assert.ok(ok.auditPreWarningsMd.includes("`ts/packages/hub/src/b.ts`:L1 → thing"));
    assert.ok(ok.auditPreWarningsMd.includes("## 一阶反向引用扇出核查清单"));
  }
  const inScope = run(f, scope([target, "ts/mutations/active.ts.json"]));
  assert.deepEqual(inScope.blockingProblems, []);
  assert.equal(inScope.autoNavItems.length, 0);
  assert.ok(inScope.auditPreWarningsMd.includes("## 变异清单修改提醒（内核静态扫描，供一审复核）"));
  assert.ok(inScope.auditPreWarningsMd.includes("修改了 ts/mutations/active.ts.json"));
''' + FOOTER)


def test_dynamic_schema_consumer_and_reverse_import_rules():
    """D02/B6–B7：Schema 联动、删除阻断与修改警告。"""
    bun_probe(FANOUT_IMPORT + r'''
try {
  const f = fixture();
  const schemaPath = "scripts/hub/schemas/audit.json";
  const schemaBlock = run(f, scope([schemaPath]));
  assert.deepEqual(schemaBlock.blockingProblems, [`[3] 修改 ${schemaPath} 但 ts/packages/broker/src/adjudicator.ts 与 ts/packages/hub/src/turn.ts 均不在 allowed_modified_files（可填 SCHEMA_META_ONLY_NO_CONSUMER_CHANGE 豁免）`]);
  assert.deepEqual(run(f, scope([schemaPath, "ts/packages/hub/src/turn.ts"])).blockingProblems, []);
  assert.deepEqual(run(f, scope([schemaPath]), null, output([waiver("SCHEMA_META_ONLY_NO_CONSUMER_CHANGE", schemaPath)])).blockingProblems, []);
  const target = "ts/packages/hub/src/a.ts";
  const removed = run(f, scope([], [], [target]), null, output([waiver("PRESERVE_MUTATION_SPEC_ANCHORS", target)]));
  assert.equal(removed.blockingProblems.length, 1);
  assert.ok(removed.blockingProblems[0].startsWith(`[4] 删除 ${target} 但范围外静态调用方仍导入它：`));
  assert.ok(removed.blockingProblems[0].includes("ts/packages/hub/src/b.ts:L1 → thing"));
  assert.ok(removed.blockingProblems[0].includes("ts/packages/other/src/c.ts:L1 → default, thing"));
  assert.ok(!removed.blockingProblems[0].includes("ignored.test.ts"));
  const modified = run(f, scope([target]), null, output([waiver("PRESERVE_MUTATION_SPEC_ANCHORS", target)]));
  assert.ok(!modified.blockingProblems.some((p: string) => p.startsWith("[4]")));
  assert.ok(modified.auditPreWarningsMd.includes("- `ts/packages/other/src/c.ts`:L1 → default, thing"));
  assert.ok(!modified.auditPreWarningsMd.endsWith("\n"));
  const callersInScope = run(f, scope([target, "ts/packages/hub/src/b.ts", "ts/packages/other/src/c.ts"]), null, output([waiver("PRESERVE_MUTATION_SPEC_ANCHORS", target)]));
  assert.ok(!callersInScope.auditPreWarningsMd.includes("一阶反向引用扇出核查清单"));
''' + FOOTER)


def test_dynamic_routine_brief_hotfix_and_final_stage():
    """D04/B8：例行 brief 警告注入、热修补与终审排除。"""
    bun_probe(r'''
import assert from "node:assert/strict";
import { renderRoutineBrief } from "./packages/hub/src/taskstate.ts";
const warning = "## 一阶反向引用扇出核查清单（内核静态扫描，供一审复核兼容性）\n\n- `caller.ts`:L1 → thing";
const move = new Map([["suffix", "4-audit-pre"], ["type", "开工"]]);
const ts = new Map<string, any>([["task", "T113"], ["oracle", new Map()], ["stages", new Map([["4-audit-pre", new Map()], ["7-audit-post", new Map()]])], ["contract", new Map([["fanout_audit_warnings", warning]])]]);
const brief = renderRoutineBrief("/repo", ts, move);
assert.ok(brief.includes(warning));
assert.equal(brief.split(warning.split("\n")[0]).length - 1, 1);
const oracleHotfix = new Map(ts); oracleHotfix.set("oracle", new Map([["hotfix_diff", "patch"]]));
assert.ok(!renderRoutineBrief("/repo", oracleHotfix, move).includes("一阶反向引用扇出核查清单"));
const stateHotfix = new Map(ts); stateHotfix.set("hotfix", new Map([["reason", "门禁返工"]]));
assert.ok(!renderRoutineBrief("/repo", stateHotfix, move).includes("一阶反向引用扇出核查清单"));
assert.ok(!renderRoutineBrief("/repo", ts, new Map([["suffix", "7-audit-post"], ["type", "开工"]])).includes("一阶反向引用扇出核查清单"));
''')


def test_dynamic_hub_extracts_waiver_array_fail_closed():
    """D01/B1：Hub 合法数组原样提取，null/非数组 fail-closed。"""
    bun_probe(r'''
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDraftDeliverable } from "./packages/hub/src/turn.ts";
const root = mkdtempSync(join(tmpdir(), "t113-turn-")); const draft = join(root, "draft"); mkdirSync(draft);
try {
  writeFileSync(join(draft, "report.md"), "report");
  writeFileSync(join(draft, "contract.md"), "# TASK: t113\n");
  const waivers = [{rule_id: "INTERNAL_NEW_FILE_NO_PACKAGE_EXPORT", target_path: "ts/packages/hub/src/x.ts", reason: "内部模块无需导出"}];
  writeFileSync(join(draft, "contract-meta.json"), JSON.stringify({fanout_waivers: waivers, omit_plan_nav_ids: [], extra_navigation: []}));
  const out = readDraftDeliverable("contractor", draft, null, root);
  assert.deepEqual(out.get("fanout_waivers"), [new Map(Object.entries(waivers[0]))]);
  assert.deepEqual(out.get("omit_plan_nav_ids"), []);
  assert.deepEqual(out.get("extra_navigation"), []);
  for (const value of [null, {}, "bad", 3, true]) {
    writeFileSync(join(draft, "contract-meta.json"), JSON.stringify({fanout_waivers: value}));
    assert.equal(readDraftDeliverable("contractor", draft, null, root), null);
  }
  writeFileSync(join(draft, "contract-meta.json"), JSON.stringify({fanout_waivers: [{rule_id: "BAD"}]}));
  const invalidItem = readDraftDeliverable("contractor", draft, null, root);
  assert.equal(invalidItem.get("fanout_waivers")[0].get("rule_id"), "BAD");
} finally { rmSync(root, {recursive: true, force: true}); }
''')


def test_dynamic_accept_zero_side_effects_and_warning_inheritance():
    """D04/B8：真实 acceptContract 阻断零副作用，通过保存并继承警告。"""
    bun_probe(FANOUT_IMPORT + r'''
try {
  const f = fixture();
  const { Hub } = await import("./packages/hub/src/mailbox.ts");
  const { acceptContract, bumpContractVersion } = await import("./packages/hub/src/accept.ts");
  const realHub = new Hub(f.root); realHub.ensure();
  const contract = `# TASK: t113\n\n## Identity\n- plan_version: 1\n- base_sha: \`${f.base}\`\n- repository: fixture\n\n## Goal\nGATE_SENTINEL\n\n## Scope\n- allowed_modified_files: \`ts/packages/hub/src/a.ts\`\n- allowed_new_files: 无\n- allowed_deleted_files: 无\n- forbidden_paths: \`tests/**\`\n\n## Forbidden\n- forbidden\n`;
  const ts = new Map([["base_head", f.base], ["task", "T113"], ["contract_task", "t113"], ["contract", new Map([["version", 0n], ["key", "t113"]])], ["workspaces", f.ts.get("workspaces")]]);
  const deps = { runPd: async () => [0, ""], contractRequirements: async () => [], budgetProblems: async () => [], revalidateContract: async () => [] };
  const blockedInput = new Map<string, any>();
  blockedInput.set("contract_md", contract);
  blockedInput.set("fanout_waivers", []);
  const blocked = await acceptContract(realHub, ts, blockedInput, deps);
  assert.ok(blocked.length > 0 && blocked.some((p: string) => p.startsWith("[2]")));
  assert.equal(existsSync(join(f.root, ".agent/plans")), false);
  assert.equal(ts.get("contract").get("version"), 0n);
  assert.equal(ts.get("contract").has("fanout_audit_warnings"), false);
  const waiverFields = new Map<string, any>();
  waiverFields.set("rule_id", "PRESERVE_MUTATION_SPEC_ANCHORS");
  waiverFields.set("target_path", "ts/packages/hub/src/a.ts");
  waiverFields.set("reason", "确认保留锚点不修改原行");
  const waivers = [waiverFields];
  const okInput = new Map<string, any>();
  okInput.set("contract_md", contract);
  okInput.set("fanout_waivers", waivers);
  const ok = await acceptContract(realHub, ts, okInput, deps);
  assert.deepEqual(ok, []);
  const md = readFileSync(join(f.root, ".agent/plans/t113.v1.md"), "utf8");
  assert.ok(md.includes("AUTO-MUT-1") && md.includes("`ts/packages/hub/src/a.ts`:L2-L3"));
  const warnings = ts.get("contract").get("fanout_audit_warnings");
  assert.equal(typeof warnings, "string");
  assert.ok(warnings.includes("一阶反向引用扇出核查清单"));
  assert.deepEqual(await bumpContractVersion(realHub, ts), []);
  assert.equal(ts.get("contract").get("fanout_audit_warnings"), warnings);
''' + FOOTER)


FOOTER = "\n} finally { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); }\n"
