"""T110 黑盒基准：public_surface 冻结、防脑补扫描与签名缺口校验。

新模块只在用例内部导入。基线上的失败来自业务断言或缺少目标模块，
不得在模块级导入 surface.ts，避免 --collect-only 收集失败。
"""

import json
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
SURFACE = "packages/hub/src/surface.ts"
CONTRACT_SCHEMA = "scripts/hub/schemas/contract.json"
GATE_SCHEMA = "scripts/hub/schemas/gate.json"
PACKAGE = "ts/packages/hub/package.json"
WORKER = "scripts/hub/worker.md"
CONSTANTS = "ts/packages/hub/src/constants.ts"
COORDINATOR = "scripts/hub/coordinator.md"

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


FIXTURE = r'''
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { contractPaths } from "./packages/hub/src/contract.ts";

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "themis-t110-"));
  roots.push(root);
  for (const args of [["init", "-q"], ["config", "user.email", "t110@example.invalid"], ["config", "user.name", "t110"]])
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  mkdirSync(join(root, "pkg"), { recursive: true });
  writeFileSync(join(root, "pkg", "base.ts"), "export function parseConfig(value: string): string { return value; }\n");
  writeFileSync(join(root, "README.md"), "# fixture\n");
  writeFileSync(join(root, ".gitignore"), ".agent/\n");
  execFileSync("git", ["add", "-A"], { cwd: root, stdio: "pipe" });
  execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: root, stdio: "pipe" });
  const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const hub = new Hub(root);
  const ts = new Map([["base_head", base], ["contract", new Map([["key", "t110"], ["version", 0n]])]]);
  return { root, hub, ts };
}
function contractJson() {
  return new Map([["scope", new Map([["allowed_modified_files", ["pkg/mod.ts"]], ["allowed_new_files", ["pkg/new.ts"]]])]]);
}
function writeContract(hub, ts, md, json = {}) {
  const [mdPath, jsonPath] = contractPaths(hub, ts);
  mkdirSync(dirname(mdPath), { recursive: true });
  writeFileSync(mdPath, md);
  writeFileSync(jsonPath, JSON.stringify({ definition_of_done: [{ id: "D01", text: "冻结 parseConfig 的公开签名" }], ...json }));
}
function item(overrides = {}) {
  const value = new Map([["surface_id", "PS-1"], ["kind", "EXPORT_SYMBOL"], ["entry_path", "pkg/base.ts"], ["exact_signature", "export function parseConfig(value: string): string"]]);
  if (overrides instanceof Map) for (const [key, val] of overrides) value.set(key, val);
  else for (const key of Object.keys(overrides)) value.set(key, overrides[key]);
  return value;
}
try {
'''

FOOTER = r'''
} finally {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
}
'''


def surface_probe(body, timeout=60):
    prefix = '' if 'import * as surface' in body else ('import assert from "node:assert/strict";\n' + 'import * as surface from "./' + SURFACE + '";\n')
    return run_bun_probe(prefix + body, cwd=str(TS), timeout=timeout)


def test_static_public_surface_schemas_and_export():
    """B1/D09：可选字段、11 关键字子集与 ./surface 导出。"""
    contract = json.loads(read_rel(CONTRACT_SCHEMA))
    gate = json.loads(read_rel(GATE_SCHEMA))
    for schema in (contract, gate):
        assert schema["required"] == ["letter", "report", "state"]
        assert schema["additionalProperties"] is False
    props = contract["properties"]
    assert "surface_policy" in props, "contract schema 缺少 surface_policy"
    assert "public_surface" in props, "contract schema 缺少 public_surface"
    assert props["surface_policy"]["enum"] == [
        "FROZEN_PUBLIC_SURFACE", "EXISTING_ENTRYPOINTS_ONLY", "CLI_OR_HTTP_SURFACE",
    ]
    fields = props["public_surface"]["items"]
    assert fields["additionalProperties"] is False
    assert set(fields["required"]) == {"surface_id", "kind", "entry_path", "exact_signature"}
    gate_props = gate["properties"]
    assert {"gate_pre_status", "bound_surface_ids", "signature_gaps"} <= set(gate_props)
    assert gate_props["gate_pre_status"]["enum"] == ["READY", "BLOCKED_SIGNATURE_GAP"]
    for node in (props["surface_policy"], props["public_surface"], gate_props["gate_pre_status"],
                 gate_props["bound_surface_ids"], gate_props["signature_gaps"]):
        check_schema_keywords(node)
    package = json.loads(read_rel(PACKAGE))
    assert package["exports"].get("./surface") == "./src/surface.ts"


def test_static_g2_protocol_reaches_role_documents():
    """B7：角色模板与协调模板明确签名冻结、阻塞和自动直退协议。"""
    worker = read_rel(WORKER)
    for token in ("surface_policy", "public_surface", "exact_signature", "## Public surface",
                  "gate_pre_status", "BLOCKED_SIGNATURE_GAP", "bound_surface_ids", "signature_gaps",
                  "dod_id", "normative_quote", "missing_aspect"):
        assert token in worker, token
    coordinator = read_rel(COORDINATOR)
    for token in ("signature_gaps", "auto_signature_rewinds", "第 2 次", "2-contract", "3-gate-pre"):
        assert token in coordinator, token
    import re
    constants = read_rel(CONSTANTS)
    for token in ("surface_policy", "public_surface", "gate_pre_status", "BLOCKED_SIGNATURE_GAP",
                  "bound_surface_ids", "signature_gaps", "auto_signature_rewinds", "第 2 次"):
        assert token in json.loads(re.search(r'\bcoordinator:\s*("(?:[^"\\]|\\.)*")', constants).group(1)), token


def test_dynamic_validate_contract_public_surface():
    """PS-1/B3.1：真实临时 Git 基线、Scope 与完整拒绝面。"""
    surface_probe(FIXTURE + r'''
  const { hub, ts } = fixture();
  const md = "## Behavior contract\n- 冻结 parseConfig。\n";
  const cj = contractJson();
  const output = new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item()]]]);
  const validated = surface.validateContractPublicSurface(hub, ts, md, cj, output);
  assert.ok(Array.isArray(validated), "validateContractPublicSurface 必须返回元组");
  const [normalized, problems] = validated;
  assert.deepEqual(problems, []);
  assert.equal(normalized.get("policy"), "FROZEN_PUBLIC_SURFACE");
  assert.deepEqual([...normalized.get("items")[0].keys()], ["surface_id", "kind", "entry_path", "exact_signature"]);
  assert.equal(normalized.get("items")[0].get("exact_signature"), item().get("exact_signature"));
  assert.deepEqual(surface.validateContractPublicSurface(hub, ts, md, cj, new Map()), [null, []]);
  for (const partial of [new Map([["surface_policy", "CLI_OR_HTTP_SURFACE"]]), new Map([["public_surface", []]])]) {
    const [value, why] = surface.validateContractPublicSurface(hub, ts, md, cj, partial);
    assert.equal(value, null); assert.equal(why.length, 1);
    assert.ok(why[0].includes("必须同时提供"));
  }
  const invalid = [
    new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", []]]),
    new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item(), item()]]]),
    new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item({entry_path: "outside/mod.ts"})]]]),
    new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item({exact_signature: "export function f(): void { return 1; }"})]]]),
    new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item({exact_signature: "export function f(): void\n{ return 1; }\n\n\n"})]]]),
    new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item({surface_id: "PS-0"})]]]),
    new Map([["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item({kind: "UNKNOWN"})]]]),
  ];
  for (const out of invalid) {
    const [value, why] = surface.validateContractPublicSurface(hub, ts, md, cj, out);
    assert.equal(value, null); assert.ok(why.length > 0);
  }
  const unknownPath = surface.validateContractPublicSurface(hub, ts, md, cj,
    new Map([["surface_policy", "CLI_OR_HTTP_SURFACE"], ["public_surface", [item({entry_path: "outside/mod.ts"})]]]));
  assert.ok(Array.isArray(unknownPath[1]), "路径拒绝必须返回问题数组");
  assert.ok(unknownPath[1].join("\n").includes("outside/mod.ts"));
  for (const policy of ["CLI_OR_HTTP_SURFACE", "EXISTING_ENTRYPOINTS_ONLY"]) {
    assert.deepEqual(surface.validateContractPublicSurface(hub, ts, md, cj,
      new Map([["surface_policy", policy], ["public_surface", []]])), [new Map([["policy", policy], ["items", []]]), []]);
  }
  assert.deepEqual(surface.validateContractPublicSurface(hub, ts, md, cj,
    new Map([["surface_policy", "CLI_OR_HTTP_SURFACE"], ["public_surface", [item({entry_path: "pkg/new.ts"})]]]))[1], []);
''' + FOOTER)


def test_dynamic_render_and_upsert_public_surface():
    """PS-2/PS-3/B3.2：逐字节渲染、尾节顺序与重复 upsert 幂等。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import * as surface from "./packages/hub/src/surface.ts";
const items = [
  new Map([["surface_id", "PS-1"], ["kind", "EXPORT_SYMBOL"], ["entry_path", "pkg/a.ts"], ["exact_signature", "export function a(): void"]]),
  new Map([["surface_id", "PS-2"], ["kind", "TYPE_SHAPE"], ["entry_path", "pkg/b.ts"], ["exact_signature", "export interface B { value: string }"]]),
];
const section = surface.renderPublicSurfaceSection("FROZEN_PUBLIC_SURFACE", items);
assert.equal(section, "## Public surface\n\n- surface_policy: FROZEN_PUBLIC_SURFACE\n- PS-1 [EXPORT_SYMBOL] `pkg/a.ts`：`export function a(): void`\n- PS-2 [TYPE_SHAPE] `pkg/b.ts`：`export interface B { value: string }`\n");
assert.equal(surface.renderPublicSurfaceSection("CLI_OR_HTTP_SURFACE", []), "## Public surface\n\n- surface_policy: CLI_OR_HTTP_SURFACE\n");
const md = "# Task\n\n## Behavior contract\n- a\n\n## Public surface   \nold\n\n## Gate Compat\n- x\n\n## Public surface\nolder\n\n## 站主决定\n- y\n";
const once = surface.upsertPublicSurfaceSection(md, section);
assert.equal(surface.upsertPublicSurfaceSection(once, section), once);
assert.equal((once.match(/^## Public surface/gm) || []).length, 1);
assert.ok(!once.includes("\nold\n"));
assert.ok(once.endsWith("\n") && !once.endsWith("\n\n"));
assert.equal(surface.upsertPublicSurfaceSection("", section), section);
''')


def test_dynamic_stub_patch_rejects_invented_exports():
    """PS-4/B3.3：只扫新增行，按整词区分冻结符号与私有辅助。"""
    surface_probe(FIXTURE + r'''
  const { hub, ts } = fixture();
  const md = "## Behavior contract\n- 冻结 parseConfig。\n";
  writeContract(hub, ts, md);
  (ts.get("contract")).set("public_surface", new Map([["policy", "FROZEN_PUBLIC_SURFACE"], ["items", [item()]]]));
  const patch = [
    "diff --git a/pkg/new.ts b/pkg/new.ts", "--- /dev/null", "+++ b/pkg/new.ts", "@@ -0,0 +1,5 @@",
    "+export function parseConfig(value: string): string { return value; }",
    "+export function parseConfigInternalHelper(value: string): string { return value; }",
    "+function localHelper(value: string): string { return value; }",
  ].join("\n");
  const problems = surface.checkStubPatchInventedExports(hub, ts, patch);
  assert.equal(problems.length, 1);
  assert.ok(problems[0].includes("pkg/new.ts"));
  assert.ok(problems[0].includes("parseConfigInternalHelper"));
  assert.ok(problems[0].includes("BLOCKED_SIGNATURE_GAP"));
  assert.ok(!problems[0].includes("符号 parseConfig："));
  assert.deepEqual(surface.checkStubPatchInventedExports(hub, ts,
    patch.replace("+export function parseConfigInternalHelper(value: string): string { return value; }\n", "+function local(value: string): string { return value; }\n")), []);
  const baselinePatch = "diff --git a/pkg/base.ts b/pkg/base.ts\n--- a/pkg/base.ts\n+++ b/pkg/base.ts\n@@ -1 +1,2 @@\n export function parseConfig(value: string): string { return value; }\n+export const another = 1;\n";
  assert.equal(surface.checkStubPatchInventedExports(hub, ts, baselinePatch).length, 1);
  const testPatch = "diff --git a/tests/new.test.ts b/tests/new.test.ts\n--- /dev/null\n+++ b/tests/new.test.ts\n@@ -0,0 +1 @@\n+export function inventedTestHelper(): void {}\n";
  assert.deepEqual(surface.checkStubPatchInventedExports(hub, ts, testPatch), []);
  const pythonPatch = "diff --git a/pkg/new.py b/pkg/new.py\n--- /dev/null\n+++ b/pkg/new.py\n@@ -0,0 +1,3 @@\n+def pythonPublic(): pass\n+def _private(): pass\n+    def indented(): pass\n";
  assert.equal(surface.checkStubPatchInventedExports(hub, ts, pythonPatch).length, 1);
  const exportList = "diff --git a/pkg/new.ts b/pkg/new.ts\n--- /dev/null\n+++ b/pkg/new.ts\n@@ -0,0 +1 @@\n+export { local as inventedAlias, type Shape };\n";
  assert.ok(surface.checkStubPatchInventedExports(hub, ts, exportList)[0].includes("inventedAlias"));
  const cli = new Map(ts); cli.set("contract", new Map([["public_surface", new Map([["policy", "CLI_OR_HTTP_SURFACE"], ["items", []]])]]));
  assert.deepEqual(surface.checkStubPatchInventedExports(hub, cli, patch), []);
  const legacy = new Map(ts); legacy.set("contract", new Map());
  assert.deepEqual(surface.checkStubPatchInventedExports(hub, legacy, patch), []);
''' + FOOTER)


def test_dynamic_signature_gap_validation():
    """PS-5/B3.4：DoD、规范正文反查与五字段规范化，动态节不得冒充。"""
    surface_probe(FIXTURE + r'''
  const { hub, ts } = fixture();
  const quote = "冻结 parseConfig 的公开签名";
  const md = "## Definition of done\n- D01：" + quote + "\n\n## Rework\n只出现在动态尾节的文字\n";
  writeContract(hub, ts, md);
  const gap = new Map([["dod_id", "D01"], ["normative_quote", quote], ["missing_aspect", "EXPORT_NAME"], ["target_path_hint", "pkg/base.ts"], ["gap_detail", "合同尚未给出可测函数的完整公开签名"]]);
  const output = new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [gap]]]);
  assert.deepEqual(surface.validateSignatureGaps(hub, ts, output), [[gap], []]);
  assert.deepEqual(surface.validateSignatureGaps(hub, ts, new Map([["gate_pre_status", "READY"]])), [null, []]);
  const invalid = [
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", []]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", Array.from({length: 7}, () => gap)]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [new Map([...gap, ["dod_id", "D99"]])]]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [new Map([...gap, ["normative_quote", "只出现在动态尾节的文字"]])]]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [new Map([...gap, ["gap_detail", "```ts\nexport function x() { return 1; }\n```"]])]]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [new Map([...gap, ["missing_aspect", "UNKNOWN"]])]]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [new Map([...gap, ["target_path_hint", "../outside.ts"]])]]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [new Map([...gap, ["extra", "x"]])]]]),
  ];
  for (const out of invalid) {
    const [value, why] = surface.validateSignatureGaps(hub, ts, out);
    assert.equal(value, null); assert.ok(why.length > 0);
    assert.ok(why.join("\n").includes("signature_gaps"));
  }
''' + FOOTER)


def test_dynamic_gate_pre_surface_problems():
    """PS-6/B3.5：历史缺省、READY 约束与 Public surface 编号反查。"""
    surface_probe(FIXTURE + r'''
  const { hub, ts } = fixture();
  writeContract(hub, ts, "## Public surface\n- PS-1 [EXPORT_SYMBOL] `pkg/base.ts`：`export function parseConfig(): void`\n");
  assert.deepEqual(surface.gatePreSurfaceProblems(hub, ts, new Map()), []);
  assert.deepEqual(surface.gatePreSurfaceProblems(hub, ts, null), []);
  assert.deepEqual(surface.gatePreSurfaceProblems(hub, ts, new Map([["bound_surface_ids", ["PS-1"]]])), []);
  assert.deepEqual(surface.gatePreSurfaceProblems(hub, ts, new Map([["gate_pre_status", "READY"], ["signature_gaps", []]])), []);
  const invalid = [
    new Map([["gate_pre_status", "UNKNOWN"]]),
    new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"]]),
    new Map([["gate_pre_status", "READY"], ["signature_gaps", [new Map()]]]),
    new Map([["gate_pre_status", "READY"], ["signature_gaps", null]]),
    new Map([["bound_surface_ids", ["PS-99"]]]),
    new Map([["bound_surface_ids", ["PS-0"]]]),
  ];
  for (const out of invalid) assert.ok(surface.gatePreSurfaceProblems(hub, ts, out).length > 0);
  assert.ok(surface.gatePreSurfaceProblems(hub, ts, new Map([["bound_surface_ids", ["PS-99"]]]))[0].includes("PS-99"));
  const structured = new Map(ts);
  structured.set("contract", new Map([["public_surface", new Map([["policy", "FROZEN_PUBLIC_SURFACE"], ["items", [item({surface_id: "PS-7"})]]])]]));
  assert.deepEqual(surface.gatePreSurfaceProblems(hub, structured, new Map([["bound_surface_ids", ["PS-7"]]])), []);
''' + FOOTER)


def test_dynamic_signature_gap_routine_moves_are_pure():
    """B6：首次自动直退不写状态，第二次逐字原因停止代办。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import { invalidateAfter, routineMoves } from "./packages/hub/src/taskstate.ts";
import { renderLetter } from "./packages/hub/src/letters.ts";
const letter = (type: string, id = "m1") => renderLetter(
  new Map([["msg-id", id], ["from", "gate-sonnet"], ["to", "womovie-c8"], ["task-id", "T110-3-gate-pre"], ["in-reply-to", "none"], ["type", type]]),
  new Map([["摘要", "签名缺口"], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "无"], ["下游须知", "无"], ["证据", "无"]]),
);
for (const type of ["阻塞", "交付"]) {
  const ts = new Map([["signature_gaps", [new Map()]], ["reworks", new Map()], ["stages", new Map()]]);
  const [moves, reason] = routineMoves([letter(type)], ts);
  assert.equal(reason, null);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].get("type"), "返工");
  assert.equal(moves[0].get("suffix"), "2-contract");
  assert.equal(moves[0].get("signature_gap_auto"), true);
  assert.equal(moves[0].get("reply_to"), "m1");
  assert.equal(ts.has("auto_signature_rewinds"), false);
}
const second = new Map([["signature_gaps", [new Map()]], ["auto_signature_rewinds", 1n]]);
assert.deepEqual(routineMoves([letter("阻塞")], second), [[], "战前门禁在同一版规划下第 2 次上报合同签名缺口，交协调人分诊（防 2-contract ↔ 3-gate-pre 乒乓循环）"]);
assert.equal(second.get("auto_signature_rewinds"), 1n);
const reset = new Map([["signature_gaps", [new Map()]], ["auto_signature_rewinds", 1n], ["stages", new Map()], ["reworks", new Map()], ["oracle", new Map()]]);
invalidateAfter(reset, "1-plan");
assert.equal(reset.has("signature_gaps"), false);
assert.equal(reset.has("auto_signature_rewinds"), false);
''')


def test_dynamic_public_package_export_is_callable():
    """B1/D09：真实 Bun 包入口可解析，冻结入口可调用。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import * as publicSurface from "@themis/hub/surface";
const expected = ["validateContractPublicSurface", "renderPublicSurfaceSection", "upsertPublicSurfaceSection", "checkStubPatchInventedExports", "validateSignatureGaps", "gatePreSurfaceProblems"];
for (const name of expected) assert.equal(typeof publicSurface[name], "function", `@themis/hub/surface 缺少 ${name}`);
assert.deepEqual(publicSurface.validateSignatureGaps(null, new Map(), new Map([["gate_pre_status", "READY"]])), [null, []]);
''')


def test_dynamic_g2_runtime_prompts_cover_four_roles():
    """B2/D08：turnPrompt 四角色实际渲染 B7 必需令牌。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { turnPrompt } from "./packages/hub/src/prompt.ts";
import { STAGE_ORDER } from "./packages/hub/src/constants.ts";
await initFileAttributes();
const root = mkdtempSync(join(tmpdir(), "themis-t110-prompt-"));
try {
  const hub = new Hub(root); hub.ensure();
  for (const id of ["T110-2-contract", "T110-3-gate-pre", "T110-4-audit-pre", "T110"]) mkdirSync(hub.taskDir(id), {recursive: true});
  writeFileSync(join(hub.taskDir("T110-2-contract"), "brief.md"), "brief");
  writeFileSync(join(hub.taskDir("T110-3-gate-pre"), "brief.md"), "brief");
  writeFileSync(join(hub.taskDir("T110-4-audit-pre"), "brief.md"), "brief");
  writeFileSync(join(hub.taskDir("T110"), "brief.md"), "brief");
  const stages = new Map(STAGE_ORDER.map((s) => [s, new Map([["status", "idle"]])]));
  const ts = new Map([["task", "T110"], ["title", "surface"], ["tier", "L2"], ["contract_task", "t110"],
    ["contract", new Map([["version", 1n]])], ["base_head", "0".repeat(40)], ["oracle", new Map()],
    ["audit_pre", new Map()], ["audit_post", new Map()], ["gate_post", new Map()], ["exec", new Map()],
    ["reworks", new Map()], ["notes", []], ["stages", stages]]);
  const roles = [
    ["contract-glm", "T110-2-contract", ["surface_policy", "public_surface", "FROZEN_PUBLIC_SURFACE", "EXISTING_ENTRYPOINTS_ONLY", "CLI_OR_HTTP_SURFACE", "exact_signature", "PS-1", "## Public surface", "contract-meta.json"]],
    ["gate-sonnet", "T110-3-gate-pre", ["gate_pre_status", "BLOCKED_SIGNATURE_GAP", "signature_gaps", "bound_surface_ids", "dod_id", "normative_quote", "missing_aspect", "EXPORT_NAME", "PARAM_OR_OPTION_SHAPE", "RETURN_PAYLOAD_SHAPE", "ERROR_CLASS_OR_CODE", "ENTRY_MODULE_PATH", "public_surface", "合同未冻结的公开导出符号"]],
    ["audit-sonnet", "T110-4-audit-pre", ["public_surface", "bound_surface_ids", "内部实现细节", "公开契约面"]],
    ["womovie-c8", "T110", ["signature_gaps", "BLOCKED_SIGNATURE_GAP", "auto_signature_rewinds", "第 2 次", "公开契约面签名缺口（内核）"]],
  ];
  for (const [agent, taskId, tokens] of roles) {
    const prompt = turnPrompt(hub, ts, agent, taskId, [], root);
    for (const token of tokens) assert.ok(prompt.includes(token), `${agent} 运行时提示词缺少 ${token}`);
  }
} finally { rmSync(root, {recursive: true, force: true}); }
''')


def test_dynamic_accept_contract_real_derive_and_validate():
    """B3/D03/D10：acceptContract 注入后经真实 runPd derive-json/validate。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import { acceptContract, REAL_DEPS } from "./packages/hub/src/accept.ts";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { normativeContractSha256 } from "./packages/hub/src/normative.ts";
import { runPd } from "./packages/hub/src/runpd.ts";
import { renderPublicSurfaceSection } from "./packages/hub/src/surface.ts";
await initFileAttributes();
const root = mkdtempSync(join(tmpdir(), "themis-t110-contract-"));
try {
  mkdirSync(join(root, "pkg"), {recursive: true});
  writeFileSync(join(root, "pkg", "base.ts"), "export function parseConfig(value: string): string { return value; }\n");
  writeFileSync(join(root, "README.md"), "# fixture\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t110@example.invalid"], ["config", "user.name", "t110"], ["add", "-A"], ["commit", "-q", "-m", "base"]]) execFileSync("git", args, {cwd: root, stdio: "pipe"});
  const base = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
  const hub = new Hub(root); hub.ensure();
  const ts = new Map([["task", "T110"], ["contract_task", "t110"], ["title", "T110"], ["base_head", base],
    ["contract", new Map()], ["auto_signature_rewinds", 1n], ["signature_gaps", [new Map([["dod_id", "D01"]])]]]);
  const item1 = new Map([["surface_id", "PS-1"], ["kind", "EXPORT_SYMBOL"], ["entry_path", "pkg/base.ts"], ["exact_signature", "export function parseConfig(value: string): string"]]);
  const item2 = new Map([["surface_id", "PS-2"], ["kind", "EXPORT_SYMBOL"], ["entry_path", "pkg/new.ts"], ["exact_signature", "export function nextValue(): number"]]);
  const md = ["# TASK: t110", "", "## Identity", "- plan_version: 1", "- repository: fixture", `- base_sha: ${base}`, "- risk_level: medium", "- authorized_actions: local_edit, local_test", "- integration_actions: local_branch, merge", "- executor: stepfun/step-5 · thinking high", "", "## Goal", "Freeze API.", "",
    "## Non-goals", "- None.", "", "## Repository facts", "- `pkg/base.ts` exists.", "",
    "## Scope", "- allowed_modified_files: `pkg/base.ts`", "- allowed_new_files: `pkg/new.ts`", "- allowed_deleted_files: 无", "- forbidden_paths: `tests/test_gate_t110_*.py`", "- dependency_changes: forbidden", "",
    "## Behavior contract", "- Freeze parseConfig.", "", "## Steps", "1. Freeze parseConfig.", "",
    "## Validation commands", "- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t110_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0", "",
    "## Definition of done", "- D01：冻结 parseConfig 的公开签名；证据：G01", "", "## Stop conditions", "- Stop on failure.", "",
    "## Budget", "- max_attempts_total: 4", "- max_wall_seconds_per_attempt: 600", "- max_wall_seconds_total: 2400", "",
    "## Forbidden", "- Do not edit gate tests.", "", "## Report back", "- report", ""].join("\n");
  const output = new Map([["contract_md", md], ["surface_policy", "FROZEN_PUBLIC_SURFACE"], ["public_surface", [item1, item2]]]);
  const problems = await acceptContract(hub, ts, output, REAL_DEPS);
  assert.deepEqual(problems, [], problems.join("\n"));
  const mdPath = join(root, ".agent", "plans", "t110.v1.md");
  const written = readFileSync(mdPath, "utf8");
  const section = renderPublicSurfaceSection("FROZEN_PUBLIC_SURFACE", [item1, item2]);
  assert.equal((written.match(/^## Public surface/gm) || []).length, 1);
  assert.ok(written.includes(section.trimEnd()));
  assert.ok(existsSync(join(root, ".agent", "plans", "t110.v1.json")));
  const surface = ts.get("contract").get("public_surface");
  assert.equal(surface.get("policy"), "FROZEN_PUBLIC_SURFACE");
  assert.deepEqual([...surface.get("items")[0].keys()], ["surface_id", "kind", "entry_path", "exact_signature"]);
  assert.equal(ts.has("signature_gaps"), false);
  assert.equal(ts.get("auto_signature_rewinds"), 1n);
  const [code] = await runPd(hub, ["validate", "t110.v1"]); assert.equal(code, 0);
  const hash = normativeContractSha256(written);
  assert.notEqual(normativeContractSha256(written.replace("export function parseConfig(value: string): string", "export function parseConfig(value: string, extra?: number): string")), hash);
  assert.equal(normativeContractSha256(written + "\n## Rework\nnot normative\n"), hash);
} finally { rmSync(root, {recursive: true, force: true}); }
''', timeout=180)


def test_dynamic_positive_and_gate_pre_reject_and_rollback():
    """B3/D04/D10：真实 positiveCheck 拒收与 acceptGatePre 提交后完整回滚。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import { acceptGatePre, REAL_DEPS } from "./packages/hub/src/accept.ts";
import { REAL_GATE_POST_DEPS } from "./packages/hub/src/gatepost.ts";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { positiveCheck } from "./packages/hub/src/positive.ts";
import { renderLetter } from "./packages/hub/src/letters.ts";
await initFileAttributes();
const root = mkdtempSync(join(tmpdir(), "themis-t110-accept-"));
const git = (cwd, args) => execFileSync("git", args, {cwd, encoding: "utf8", stdio: "pipe"}).trim();
function fixture() {
  mkdirSync(join(root, "pkg"), {recursive: true});
  writeFileSync(join(root, "pkg", "base.py"), "def parseConfig(value):\n    return value\n");
  writeFileSync(join(root, "README.md"), "# fixture\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t110@example.invalid"], ["config", "user.name", "t110"], ["add", "-A"], ["commit", "-q", "-m", "base"]]) git(root, args);
  const base = git(root, ["rev-parse", "HEAD"]);
  mkdirSync(join(root, ".agent", "plans"), {recursive: true});
  writeFileSync(join(root, ".agent", "plans", "t999.v1.md"), `# TASK: t999\n\n## Identity\n- plan_version: 1\n- base_sha: ${base}\n\n## Definition of done\n- D01：冻结 parseConfig 的公开签名\n`);
  writeFileSync(join(root, ".agent", "plans", "t999.v1.json"), JSON.stringify({task_id: "t999", plan_version: 1, base_sha: base, scope: {allowed_modified_files: ["pkg/base.py"], allowed_new_files: ["pkg/new.py"], forbidden_paths: []}}));
  const hub = new Hub(root); hub.ensure();
  const gateWs = join(root, "gate-ws"); git(root, ["worktree", "add", "-q", "--detach", gateWs, base]);
  mkdirSync(join(gateWs, "tests"), {recursive: true});
  writeFileSync(join(gateWs, "tests", "test_gate_t999_baseline.py"), "def test_a():\n    assert False\n");
  const patch = ["diff --git a/pkg/new.py b/pkg/new.py", "new file mode 100644", "--- /dev/null", "+++ b/pkg/new.py", "@@ -0,0 +1,4 @@", "+def parseConfig(value):", "+    return value", "+def parseConfigInternalHelper(value):", "+    return value", ""].join("\n");
  writeFileSync(join(gateWs, "positive.patch"), patch);
  const item = new Map([["surface_id", "PS-1"], ["kind", "EXPORT_SYMBOL"], ["entry_path", "pkg/base.py"], ["exact_signature", "def parseConfig(value)"]]);
  const ts = new Map([["task", "T999"], ["contract_task", "t999"], ["base_head", base],
    ["contract", new Map([["version", 1n], ["key", "t999.v1"], ["md", ".agent/plans/t999.v1.md"], ["json", ".agent/plans/t999.v1.json"], ["dispatched", true], ["public_surface", new Map([["policy", "FROZEN_PUBLIC_SURFACE"], ["items", [item]]])]])],
    ["workspaces", new Map([["gate", new Map([["path", gateWs], ["commit", "old-gate"]])]])], ["oracle", new Map([["old", true]])]]);
  git(root, ["update-ref", "refs/themis/oracle/t999/v1", base]);
  return {hub, ts, gateWs, base, patch, item};
}
try {
  const fx = fixture();
  const out = new Map([["static_tests", ["tests/test_gate_t999_baseline.py::test_a"]], ["positive_patch_file", "positive.patch"]]);
  const [problems, record] = await positiveCheck(fx.hub, fx.ts, fx.gateWs, out);
  assert.equal(record, null);
  assert.equal(problems.length, 1);
  assert.ok(problems[0].includes("parseConfigInternalHelper"));
  assert.ok(problems[0].includes("pkg/new.py"));
  assert.ok(problems[0].includes("BLOCKED_SIGNATURE_GAP"));
  assert.ok(!problems[0].includes("符号 parseConfig："));

  const bad = new Map([["static_tests", []], ["dynamic_tests", []], ["positive_patch_file", "positive.patch"], ["bound_surface_ids", ["PS-99"]]]);
  const before = JSON.stringify(readFileSync(join(root, ".agent", "plans", "t999.v1.md"), "utf8"));
  const early = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, REAL_DEPS, bad);
  assert.ok(early.length > 0 && early.join("\n").includes("PS-99"));
  assert.equal(existsSync(join(root, ".agent", "plans", "t999.v2.md")), false);

  const logDir = join(root, ".agent", "runs", "t999", "baseline", "01"); mkdirSync(logDir, {recursive: true});
  writeFileSync(join(logDir, "G01.log"), "FAILED tests/test_gate_t999_baseline.py::test_a - AssertionError: expected\n1 failed\n");
  writeFileSync(join(logDir, "checks.json"), JSON.stringify({results: [{id: "G01", argv: ["python", "-m", "pytest", "tests/test_gate_t999_baseline.py", "-q"], exit_code: 1, timed_out: false, interrupted: false, spawn_error: null, log: "01/G01.log"}]}));
  const deps = {...REAL_DEPS, revalidateContract: async () => [], runPd: async (_hub, args) => args[0] === "baseline" ? [0, "基线检查记录：.agent/runs/t999/baseline/01/checks.json\n"] : [0, ""]};
  const accepted = new Map([["static_tests", ["tests/test_gate_t999_baseline.py::test_a"]], ["positive_patch_file", "positive.patch"]]);
  const rejected = await acceptGatePre(fx.hub, fx.ts, fx.gateWs, deps, accepted);
  assert.ok(rejected.length > 0 && rejected.join("\n").includes("parseConfigInternalHelper"), rejected.join("\n"));
  assert.equal(fx.ts.get("oracle").get("old"), true);
  assert.equal(fx.ts.get("workspaces").get("gate").get("commit"), "old-gate");
  assert.equal(fx.ts.get("contract").get("version"), 1n);
  assert.equal(fx.ts.get("contract").get("key"), "t999.v1");
  assert.equal(JSON.stringify(readFileSync(join(root, ".agent", "plans", "t999.v1.md"), "utf8")), before);
  assert.equal(existsSync(join(root, ".agent", "plans", "t999.v2.md")), false);
  assert.equal(git(fx.gateWs, ["rev-parse", "HEAD"]), fx.base);
  assert.equal(spawnSync("git", ["rev-parse", "--verify", "--quiet", "refs/themis/oracle/t999/v1"], {cwd: root, encoding: "utf8"}).stdout.trim(), fx.base);
  assert.equal(git(fx.gateWs, ["status", "--porcelain"]).split(/\r?\n/).filter(Boolean).every((line) => line.startsWith("?? ")), true);
} finally { rmSync(root, {recursive: true, force: true}); }
''', timeout=180)


def test_dynamic_worker_job_signature_gap_branch():
    """B3/D06/D10：Engine.workerJob 真调用，无 acceptGatePre、无 oracle、证据与投递。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import { Engine, REAL_ENGINE_DEPS } from "./packages/hub/src/engine.ts";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { ledgerEvents } from "./packages/hub/src/mailbox.ts";
import { renderLetter } from "./packages/hub/src/letters.ts";
import { STAGE_ORDER } from "./packages/hub/src/constants.ts";
await initFileAttributes();
const root = mkdtempSync(join(tmpdir(), "themis-t110-worker-"));
try {
  writeFileSync(join(root, "README.md"), "# fixture\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t110@example.invalid"], ["config", "user.name", "t110"], ["add", "-A"], ["commit", "-q", "-m", "base"]]) execFileSync("git", args, {cwd: root, stdio: "pipe"});
  const base = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
  mkdirSync(join(root, ".agent", "plans"), {recursive: true});
  writeFileSync(join(root, ".agent", "plans", "t999.v1.md"), `# TASK: t999\n\n## Identity\n- plan_version: 1\n- base_sha: ${base}\n\n## Definition of done\n- D01：冻结 parseConfig 的公开签名\n`);
  const hub = new Hub(root); hub.ensure();
  const gateWs = join(root, "gate-ws"); execFileSync("git", ["worktree", "add", "-q", "--detach", gateWs, base], {cwd: root, stdio: "pipe"});
  const ts = new Map([["task", "T999"], ["status", "active"], ["tier", "L2"], ["contract_task", "t999"], ["title", "T999"], ["base_head", base],
    ["contract", new Map([["version", 1n], ["key", "t999.v1"], ["md", ".agent/plans/t999.v1.md"]])],
    ["workspaces", new Map([["gate", new Map([["path", gateWs]])]])], ["stages", new Map(STAGE_ORDER.map((s) => [s, new Map([["status", s === "3-gate-pre" ? "assigned" : "idle"]])]))],
    ["reworks", new Map()], ["notes", []], ["gate_pre", new Map()], ["oracle", new Map([["locked", true]])]]);
  const state = new Map([["tasks", new Map([["T999", ts]])]]);
  await hub.saveState(state);
  mkdirSync(hub.taskDir("T999-3-gate-pre"), {recursive: true});
  writeFileSync(join(hub.taskDir("T999-3-gate-pre"), "brief.md"), "brief");
  const gap = new Map([["dod_id", "D01"], ["normative_quote", "冻结 parseConfig 的公开签名"], ["missing_aspect", "EXPORT_NAME"], ["target_path_hint", "pkg/base.ts"], ["gap_detail", "合同尚未给出可测函数的完整公开签名"]]);
  const output = new Map([["gate_pre_status", "BLOCKED_SIGNATURE_GAP"], ["signature_gaps", [gap]]]);
  const fields = new Map([["摘要", "签名缺口"], ["提交", "无"], ["验证", "已核实"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"]]);
  const text = renderLetter(new Map([["msg-id", "gap-m1"], ["from", "gate-sonnet"], ["to", "womovie-c8"], ["task-id", "T999-3-gate-pre"], ["in-reply-to", "none"], ["type", "阻塞"]]), fields);
  const inbox = join(hub.inbox("gate-sonnet"), "gap-m1.md"); mkdirSync(hub.inbox("gate-sonnet"), {recursive: true}); writeFileSync(inbox, text);
  let accepted = false;
  const runner = {async run() { return new Map([["turn_id", "turn-1"], ["turn_dir", join(root, "turn-1")], ["violations", []], ["output", output]]); }};
  const engine = new Engine(hub, runner, "T999", {...REAL_ENGINE_DEPS, rolePrompt: () => "role"});
  engine.verifyDelivery = async () => { accepted = true; return ["must not call"]; };
  await engine.workerJob(state, "gate-sonnet", [inbox]);
  assert.equal(accepted, false, "BLOCKED_SIGNATURE_GAP 不得调用 verifyDelivery/acceptGatePre");
  const saved = hub.loadState().tasks().get("T999");
  assert.deepEqual(saved.get("signature_gaps"), [gap]);
  assert.equal(saved.has("oracle") && saved.get("oracle").has("locked"), false, "有效缺口不得锁 oracle");
  assert.equal(saved.get("base_head"), base);
  const stage = saved.get("stages").get("3-gate-pre");
  assert.equal(stage.get("status"), "paused"); assert.equal(stage.get("last_letter"), "阻塞");
  assert.ok(stage.get("fields").get("内核核验").includes("已核实 1 处公开契约面签名缺口（signature_gaps）"));
  const evidence = join(hub.taskDir("T999-3-gate-pre"), "evidence");
  const files = existsSync(evidence) ? readdirSync(evidence).filter((name) => name.startsWith("signature-gaps-")) : [];
  assert.equal(files.length, 1);
  assert.deepEqual(JSON.parse(readFileSync(join(evidence, files[0]), "utf8")), [Object.fromEntries(gap)]);
  const delivered = readdirSync(hub.inbox("womovie-c8")).filter((name) => name.endsWith(".md"));
  assert.equal(delivered.length, 1);
  assert.ok(readFileSync(join(hub.inbox("womovie-c8"), delivered[0]), "utf8").includes("BLOCKED_SIGNATURE_GAP"));
  assert.ok(ledgerEvents(hub).some((event) => event.get("type") === "gate_pre.signature_gap_reported"));
} finally { rmSync(root, {recursive: true, force: true}); }
''', timeout=180)


def test_dynamic_engine_route_counts_and_signature_gap_brief():
    """B3/D07/D10：真实 Engine.route 成功投递计数、失败不计数与 brief 专节。"""
    surface_probe(r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import { Engine, REAL_ENGINE_DEPS } from "./packages/hub/src/engine.ts";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { ledgerEvents } from "./packages/hub/src/mailbox.ts";
import { renderLetter } from "./packages/hub/src/letters.ts";
import { STAGE_ORDER, MAX_STAGE_REWORKS } from "./packages/hub/src/constants.ts";
await initFileAttributes();
const root = mkdtempSync(join(tmpdir(), "themis-t110-route-"));
try {
  writeFileSync(join(root, "README.md"), "# fixture\n");
  for (const args of [["init", "-q"], ["config", "user.email", "t110@example.invalid"], ["config", "user.name", "t110"], ["add", "-A"], ["commit", "-q", "-m", "base"]]) execFileSync("git", args, {cwd: root, stdio: "pipe"});
  const base = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
  const hub = new Hub(root); hub.ensure();
  const gap = new Map([["dod_id", "D01"], ["normative_quote", "冻结 parseConfig 的公开签名"], ["missing_aspect", "EXPORT_NAME"], ["target_path_hint", "pkg/base.ts"], ["gap_detail", "合同尚未给出可测函数的完整公开签名"]]);
  const ts = new Map([["task", "T999"], ["status", "active"], ["tier", "L2"], ["base_head", base], ["signature_gaps", [gap]],
    ["stages", new Map(STAGE_ORDER.map((s) => [s, new Map([["status", s === "3-gate-pre" ? "paused" : "idle"]])]))],
    ["reworks", new Map([["2-contract", BigInt(MAX_STAGE_REWORKS - 1)]])], ["notes", []], ["oracle", new Map()]]);
  const state = new Map([["tasks", new Map([["T999", ts]])]]);
  const text = renderLetter(new Map([["msg-id", "gap-m1"], ["from", "gate-sonnet"], ["to", "womovie-c8"], ["task-id", "T999-3-gate-pre"], ["in-reply-to", "none"], ["type", "阻塞"]]), new Map([["摘要", "签名缺口"]]));
  const engine = new Engine(hub, null, "T999", REAL_ENGINE_DEPS);
  const fail = new Engine(hub, null, "T999", REAL_ENGINE_DEPS);
  fail.deliverCoordinatorLetter = async () => "fixture delivery failure";
  assert.deepEqual(await fail.route(state, ts, ["gap-m1.md"], [text]), [false, "内核代办到一半，“返工 → contract-glm（T999-2-contract）”没有发：fixture delivery failure"]);
  assert.equal(ts.has("auto_signature_rewinds"), false);
  assert.equal(ledgerEvents(hub).some((event) => event.get("type") === "route.signature_gap_rewind"), false);
  const [ok, why] = await engine.route(state, ts, ["gap-m1.md"], [text]);
  assert.equal(ok, true); assert.equal(why, null);
  assert.equal(ts.get("auto_signature_rewinds"), 1n);
  assert.equal(ledgerEvents(hub).some((event) => event.get("type") === "route.signature_gap_rewind"), true);
  const inbox = hub.inbox("contract-glm");
  const files = readdirSync(inbox).filter((name) => name.endsWith(".md"));
  const delivered = readFileSync(join(inbox, files[0]), "utf8");
  for (const token of ["## 返工的原因：战前门禁核实发现公开契约面签名缺口", "D01", "EXPORT_NAME", "pkg/base.ts", "合同尚未给出可测函数的完整公开签名", "引用合同原文：冻结 parseConfig 的公开签名", "draft/contract-meta.json（surface_policy + public_surface）", "未列入 public_surface 的内部私有辅助函数留给执行端自由设计"]) assert.ok(delivered.includes(token), token);
} finally { rmSync(root, {recursive: true, force: true}); }
''', timeout=120)


def test_dynamic_broker_terminal_mail_matches_hub_extraction():
    """B3/D02/D10：真实 ControlDb/BrokerAdjudicator terminal mail 与 Hub 双路径。"""
    surface_probe(r'''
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
const schemas = resolve("../scripts/hub/schemas");
const root = mkdtempSync(join(tmpdir(), "themis-t110-broker-"));
let db;
async function send(raw) {
  const attemptId = `att_${randomUUID()}`, taskId = "T999-3-gate-pre", sessionId = `sess_${randomUUID()}`, now = utcNow();
  const dir = join(root, randomUUID());
  for (const part of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, part), {recursive: true});
  const draft = join(dir, "draft");
  writeFileSync(join(draft, "report.md"), "report"); writeFileSync(join(draft, "state.md"), "state");
  if (raw !== null) writeFileSync(join(draft, "gate-pre.json"), raw);
  const meta = JSON.stringify({static_tests: ["tests/test_gate_t999_baseline.py::test_static"], dynamic_tests: ["tests/test_gate_t999_baseline.py::test_dynamic"], gate_pre_status: "READY", bound_surface_ids: ["PS-1"], signature_gaps: []});
  const hubOut = readDraftDeliverable("gate-pre", draft, null, join(dir, "src"));
  db = ControlDb.open(join(dir, "control.db"));
  const manifest = {schema_version: "2.0", launch_id: `lch_${randomUUID()}`, project_id: "p", task_id: taskId, attempt_id: attemptId, worker_name: "gate-sonnet", role: "gate-pre", attempt_purpose: "STAGE", session_id: sessionId, phase: "GATE_PRE", stage_revision: 1, state_version: 2, kernel_epoch: "epoch", fence: 1, config_revision: 1, policy_sha256: sha256Prefixed("p"), prompt_artifact_id: "a", context_artifact_ids: [], source_manifest_sha256: sha256Prefixed("s"), role_tools: [...V2_TOOLS], read_roots: ["src", "build", "tmp", "draft"], write_rules: [{root: "draft", pattern: "**", actions: ["create"]}], deny_rules: [], backend_profile: "TOOLS_ONLY", provider_ref: "loopback-sse", model_id: "v", requested_thinking_level: "off", degradation_policy: "reject", limits: {timeout_ms: 60000, command_timeout_ms: 10000, memory_limit_bytes: 536870912, pids_limit: 32, max_tool_calls: 64, max_inference_calls: 16, log_limit_bytes: 1048576, total_log_limit_bytes: 4194304, context_budget_tokens: 32000, output_budget_tokens: 4096}, inbox_msg_ids: [], carry_source: null, runner_profiles: {}};
  const sha = sha256Prefixed(canonicalJson(manifest));
  db.db.prepare("INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', 'GATE_PRE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)").run(taskId, manifest.policy_sha256, now, now);
  db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'gate-pre', ?)").run(sessionId, taskId, now);
  db.db.prepare("INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_gate', 'gate-pre', 'GATE_PRE', 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)").run(attemptId, taskId, sessionId, Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);
  const adj = new BrokerAdjudicator({controlDb: db, repoRoot: dir, kernelEpoch: "epoch", hubSchemasDir: schemas});
  adj.registerAttempt({manifest, launchManifestSha256: sha, roots: {src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft}, turnDeadlineMonoMs: Math.floor(performance.now()) + 60000, requireRoleSchemaValidation: true});
  const peer = {clientPid: process.pid, processStartId: "t110"};
  const ticket = issueLaunchTicket(db, {attemptId, kernelEpoch: "epoch", grantManifestSha256: sha});
  const boot = await adj.handleRpc("worker.bootstrap", {ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t110", launch_manifest_sha256: sha}, peer);
  assert.equal("error" in boot, false);
  const result = await adj.handleRpc("worker.tool", {attempt_id: attemptId, kernel_epoch: "epoch", fence: 1, call_id: "c", accepted_response_id: "r", call_index: 0, operation_key: `op_${randomUUID()}`, tool: "mail_send", arguments: {to: "womovie-c8", kind: "DELIVERY", disposition: "DELIVERED", summary: "ok", verification: "ok", deviation: "无", decision_needed: "无", evidence_ids: [], in_reply_to: null, candidate_manifest_sha256: null, commit_oid: null}}, peer);
  const status = db.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId).status;
  db.close(); db = null;
  return {result, status, hubOut, meta};
}
try {
  const valid = await send(JSON.stringify({static_tests: ["tests/test_gate_t999_baseline.py::test_static"], dynamic_tests: ["tests/test_gate_t999_baseline.py::test_dynamic"], gate_pre_status: "READY", bound_surface_ids: ["PS-1"], signature_gaps: []}));
  assert.equal("result" in valid.result, true); assert.equal(valid.result.result.ok, true); assert.equal(valid.status, "FINALIZED");
  const parsed = JSON.parse(valid.meta);
  for (const key of ["gate_pre_status", "bound_surface_ids", "signature_gaps"]) assert.deepEqual(valid.hubOut.get(key), parsed[key]);
  for (const raw of ["   \n", "{bad", "[]", JSON.stringify({unexpected: true}), JSON.stringify({gate_pre_status: 123}), JSON.stringify({bound_surface_ids: "PS-1"})]) {
    const bad = await send(raw);
    assert.equal("result" in bad.result, true); assert.equal(bad.result.result.ok, false);
    assert.equal(bad.result.result.code, "VALIDATION_REJECTED"); assert.ok(bad.result.result.error.message.includes("draft/gate-pre.json"));
    assert.equal(bad.status, "RUNNING");
  }
} finally { if (db) db.close(); rmSync(root, {recursive: true, force: true}); }
''', timeout=180)


def test_dynamic_draft_extraction_preserves_g2_fields():
    """B2：Hub 提取新字段，畸形 contract-meta 不回退旧文件。"""
    surface_probe(r'''
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDraftDeliverable } from "./packages/hub/src/turn.ts";
const root = mkdtempSync(join(tmpdir(), "themis-t110-draft-"));
try {
  writeFileSync(join(root, "report.md"), "report");
  writeFileSync(join(root, "state.md"), "state");
  writeFileSync(join(root, "contract.json"), JSON.stringify({surface_policy: "LEGACY"}));
  writeFileSync(join(root, "contract-meta.json"), "{broken");
  assert.equal(readDraftDeliverable("contractor", root, null, root), null);
  writeFileSync(join(root, "contract-meta.json"), JSON.stringify({surface_policy: "CLI_OR_HTTP_SURFACE", public_surface: []}));
  const contract = readDraftDeliverable("contractor", root, null, root);
  assert.equal(contract.get("surface_policy"), "CLI_OR_HTTP_SURFACE");
  assert.deepEqual(contract.get("public_surface"), []);
  writeFileSync(join(root, "gate-pre.json"), JSON.stringify({gate_pre_status: null, bound_surface_ids: null, signature_gaps: null}));
  const gate = readDraftDeliverable("gate-pre", root, null, root);
  assert.equal(gate.has("gate_pre_status"), true);
  assert.equal(gate.get("gate_pre_status"), null);
  assert.equal(gate.has("bound_surface_ids"), true);
  assert.equal(gate.has("signature_gaps"), true);
} finally { rmSync(root, {recursive: true, force: true}); }
''')
