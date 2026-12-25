r"""T112 黑盒基准：代码地图反查、合同直通与 runJev 规范切片净化。

目标模块只在各用例的 Bun 探针内导入，模块级仅使用标准库与官方只读探针库。
基线应红在业务断言或新入口缺失，不得出现 Python 收集失败。
"""

import json
import re
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
NAV = "ts/packages/hub/src/navigation.ts"
NORMATIVE = "ts/packages/hub/src/normative.ts"
RUNEXEC = "ts/packages/hub/src/runexec.ts"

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


def bun_probe(body, timeout=90):
    return run_bun_probe(body, cwd=str(TS), timeout=timeout)


FIXTURE = r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "themis-t112-"));
  roots.push(root);
  for (const args of [["init", "-q"], ["config", "user.email", "t112@example.invalid"], ["config", "user.name", "t112"]])
    execFileSync("git", args, { cwd: root, stdio: "pipe" });
  mkdirSync(join(root, "pkg"), { recursive: true });
  writeFileSync(join(root, "pkg", "base.ts"), [
    "export function alpha(): string { return 'ALPHA_SENTINEL'; }",
    "export function repeated(): string { return 'REPEATED_SENTINEL'; }",
    "export function repeatedTwice(): string { return 'REPEATED_SENTINEL'; }",
    "// emoji 😀 remains on this source line",
    "export function omega(): string { return 'OMEGA_SENTINEL'; }",
  ].join("\r\n") + "\r\n");
  writeFileSync(join(root, "README.md"), "# fixture\n");
  execFileSync("git", ["add", "-A"], { cwd: root, stdio: "pipe" });
  execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: root, stdio: "pipe" });
  const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  return { root, base };
}
function navItem(overrides = {}) {
  return new Map(Object.entries({nav_id: "NAV-1", kind: "CALL_CHAIN_ENTRY", file: "pkg/base.ts",
    verbatim_anchor: "export function alpha(): string { return 'ALPHA_SENTINEL'; }",
    note: "调用链入口说明", ...overrides}));
}
const repeatedAnchor = "return 'REPEATED_SENTINEL';";
function cleanup() { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); }
function checkNavigationLengthBoundaries(nav: any, hub: any, root: string, base: string, mode: "plan" | "extra") {
  const longFile = Array.from({length: 10}, (_, i) => "d".repeat(i === 0 ? 24 : 23)).join("/");
  const shortAnchor = "😀".repeat(10);
  const longAnchor = "x" + "😎".repeat(799);
  const shortNote = "😀".repeat(4);
  const longNote = "n" + "😀".repeat(239);
  const worktree = join(root, "boundary-worktree");
  mkdirSync(join(worktree, ...longFile.split("/").slice(0, -1)), {recursive: true});
  for (const file of ["x", longFile])
    writeFileSync(join(worktree, file), shortAnchor + "\n" + longAnchor + "\n");
  const ts = new Map([["base_head", base], ["workspaces", new Map([["base", new Map([["path", worktree], ["commit", base]])]])]]);
  const label = mode === "plan" ? "repo_navigation" : "extra_navigation";
  const prefix = mode === "plan" ? "repo_navigation[0]" : "extra_navigation[0]";
  const run = (item: Map<string, unknown>) => mode === "plan"
    ? nav.validatePlanRepoNavigation(hub, ts, new Map([["repo_navigation", [item]]]))
    : nav.resolveContractRepoNavigation(hub, ts, "## Goal\nkeep", new Map([["extra_navigation", [item]]]));
  const limits = [
    ["file", 1, 240, "x", longFile],
    ["verbatim_anchor", 10, 800, shortAnchor, longAnchor],
    ["note", 4, 240, shortNote, longNote],
  ] as const;
  for (const [field, min, max, minValue, maxValue] of limits) {
    const baseItem = navItem({file: "x", verbatim_anchor: shortAnchor, note: shortNote});
    for (const length of [min - 1, max + 1]) {
      const value = field === "file" ? "f".repeat(length) : (field === "verbatim_anchor" ? "a" : "n").repeat(length);
      const [records, problems] = run(navItem({...Object.fromEntries(baseItem), [field]: value}));
      assert.equal(records === null ? 0 : records.length, 0, `${label}.${field} ${length}`);
      assert.deepEqual(problems, [`${prefix}.${field} 长度须为 ${min}..${max} 个 Unicode 码点（实际 ${length} 个）`]);
    }
    for (const value of [minValue, maxValue]) {
      const [records, problems] = run(navItem({...Object.fromEntries(baseItem), [field]: value}));
      assert.deepEqual(problems, [], `${label}.${field} accepted ${[...value].length}`);
      assert.equal(records === null ? 0 : records.length, 1, `${label}.${field} accepted ${[...value].length}`);
    }
  }
}
try {
'''

FOOTER = r'''
} finally { cleanup(); }
'''


def test_dynamic_prepare_contract_for_jev():
    """PS-8/B4.5：先净化动态节，再按优先级压缩且保护高权威章节。"""
    bun_probe(r'''
import assert from "node:assert/strict";
import { prepareContractForJev } from "./packages/hub/src/navigation.ts";
import { extractNormativeContract } from "./packages/hub/src/normative.ts";
const short = "# TASK: t112\n\n## Identity\n- plan_version: 1\n- base_sha: `abc`\n- repository: ThemisTally\n\n## Goal\nGOAL_END\n";
assert.equal(prepareContractForJev(short), extractNormativeContract(short));
const long = short + "\n## Repository facts\n" + "F".repeat(9000) + "\n\n## Validation commands\nV01_COMMAND_SENTINEL\n\n## Definition of done\nDOD_SENTINEL\n\n## Forbidden\nFORBIDDEN_SENTINEL\n\n## Repo navigation\nNAV_SENTINEL\n\n## Rework\nREWORK_SENTINEL\n";
const prepared = prepareContractForJev(long, 8000);
assert.ok([...prepared].length <= 8000);
assert.ok(!prepared.includes("NAV_SENTINEL") && !prepared.includes("REWORK_SENTINEL"));
for (const token of ["GOAL_END", "## Validation commands", "V01_COMMAND_SENTINEL", "## Definition of done", "DOD_SENTINEL", "## Forbidden", "FORBIDDEN_SENTINEL", "...[truncated low-priority section for JEV]..."])
  assert.ok(prepared.includes(token), token);
const factsBody = "F".repeat(9000) + "\n\n";
const expectedFacts = Array.from(factsBody).slice(0, 300).join("");
const facts = prepared.split("## Repository facts\n")[1].split("\n...[truncated low-priority section for JEV]...")[0];
assert.equal(facts, expectedFacts);
assert.ok(prepared.includes("## Repository facts\n" + expectedFacts + "\n...[truncated low-priority section for JEV]...\n"));
const capped = prepareContractForJev("## Goal\n" + "G".repeat(100), 20);
assert.equal([...capped].length, 20);
''' )


def test_dynamic_read_draft_deliverable_navigation():
    """D02/B2：Hub 提取新草稿字段并对坏 JSON fail-closed。"""
    bun_probe(r'''
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDraftDeliverable } from "./packages/hub/src/turn.ts";
const root = mkdtempSync(join(tmpdir(), "t112-turn-"));
const draft = join(root, "draft"); mkdirSync(draft);
try {
  writeFileSync(join(draft, "report.md"), "report");
  assert.ok(!readDraftDeliverable("planner", draft, null, root).has("repo_navigation"));
  const nav = [{nav_id: "NAV-1", kind: "CALL_CHAIN_ENTRY", file: "pkg/base.ts", verbatim_anchor: "unique anchor here", note: "note text"}];
  writeFileSync(join(draft, "repo-navigation.json"), JSON.stringify(nav));
  assert.deepEqual(readDraftDeliverable("planner", draft, null, root).get("repo_navigation"), [new Map(Object.entries(nav[0]))]);
  writeFileSync(join(draft, "repo-navigation.json"), "   ");
  assert.equal(readDraftDeliverable("planner", draft, null, root), null);
  writeFileSync(join(draft, "repo-navigation.json"), "{bad");
  assert.equal(readDraftDeliverable("planner", draft, null, root), null);
  writeFileSync(join(draft, "contract.md"), "# TASK: t112\n");
  const meta = {omit_plan_nav_ids: ["NAV-2"], extra_navigation: []};
  writeFileSync(join(draft, "contract-meta.json"), JSON.stringify(meta));
  const out = readDraftDeliverable("contractor", draft, null, root);
  assert.deepEqual(out.get("omit_plan_nav_ids"), ["NAV-2"]);
  assert.deepEqual(out.get("extra_navigation"), []);
  writeFileSync(join(draft, "contract-meta.json"), "{bad");
  assert.equal(readDraftDeliverable("contractor", draft, null, root), null);
} finally { rmSync(root, {recursive: true, force: true}); }
''' )
def test_dynamic_accept_contract_and_dual_view_preservation():
    """D05/D06：真实 acceptContract 落盘、规范哈希剥离与升版继承。"""
    bun_probe(FIXTURE + r'''
  const { root, base } = fixture();
  const { Hub } = await import("./packages/hub/src/mailbox.ts");
  const { acceptContract, bumpContractVersion } = await import("./packages/hub/src/accept.ts");
  const { extractNormativeContract, normativeContractSha256, locateNormalizedSubstring } = await import("./packages/hub/src/normative.ts");
  const { readFileSync, existsSync } = await import("node:fs");
  const hub = new Hub(root); hub.ensure();
  const contract = "# TASK: t112\n\n## Identity\n- plan_version: 1\n- base_sha: `abc`\n- repository: ThemisTally\n\n## Goal\nGOAL_SENTINEL\n\n## Forbidden\n- forbidden item\n";
  const ts = new Map([["base_head", base], ["task", "T112"], ["contract_task", "t112"],
    ["contract", new Map([["version", 0n], ["key", "t112"]])],
    ["verified_plan_nav", [new Map([["nav_id", "NAV-1"], ["kind", "CALL_CHAIN_ENTRY"], ["file", "pkg/base.ts"], ["start_line", 1n], ["end_line", 1n], ["anchor_preview", "alpha preview"], ["note", "first note"]])]]]);
  const deps = { runPd: async () => [0, ""], contractRequirements: async () => [], budgetProblems: async () => [], revalidateContract: async () => [] };
  assert.deepEqual(await acceptContract(hub, ts, new Map([["contract_md", contract]]), deps), []);
  const path = join(root, ".agent", "plans", "t112.v1.md");
  const md = readFileSync(path, "utf8");
  assert.ok(md.includes("## Repo navigation"));
  assert.ok(md.includes("`pkg/base.ts`:L1-L1"));
  assert.ok(md.indexOf("## Forbidden") < md.indexOf("## Repo navigation"));
  assert.ok(ts.get("contract").has("repo_navigation"));
  assert.equal(extractNormativeContract(md), extractNormativeContract(contract));
  assert.equal(normativeContractSha256(md), normativeContractSha256(contract));
  const navText = "alpha preview first note";
  assert.deepEqual(locateNormalizedSubstring(extractNormativeContract(md), navText), {matched: false, startLine: null, endLine: null});
  assert.deepEqual(await bumpContractVersion(hub, ts), []);
  const bumped = readFileSync(join(root, ".agent", "plans", "t112.v2.md"), "utf8");
  assert.ok(bumped.includes("## Repo navigation") && bumped.includes("`pkg/base.ts`:L1-L1"));
  assert.ok(ts.get("contract").has("repo_navigation"));
  assert.equal(normativeContractSha256(bumped), normativeContractSha256(md));
  const old = new Map([["base_head", base], ["task", "T112-old"], ["contract_task", "t112-old"], ["contract", new Map([["version", 0n], ["key", "t112-old"]])]]);
  assert.deepEqual(await acceptContract(hub, old, new Map([["contract_md", contract.replace("t112", "t112-old")]]), deps), []);
  assert.equal(existsSync(join(root, ".agent", "plans", "t112-old.v1.md")), true);
  assert.ok(!readFileSync(join(root, ".agent", "plans", "t112-old.v1.md"), "utf8").includes("## Repo navigation"));
  assert.ok(!old.get("contract").has("repo_navigation"));
''' + FOOTER, timeout=120)

def test_dynamic_resolve_render_and_upsert_navigation():
    """PS-5/PS-6/PS-7/B4.3–B4.4：合并顺序、拒绝面与围栏感知幂等。"""
    bun_probe(FIXTURE + r'''
  const { root, base } = fixture();
  const { Hub } = await import("./packages/hub/src/mailbox.ts");
  const nav = await import("./packages/hub/src/navigation.ts");
  const hub = new Hub(root);
  const plan = new Map([["base_head", base], ["verified_plan_nav", [
    new Map([["nav_id", "NAV-1"], ["kind", "CALL_CHAIN_ENTRY"], ["file", "pkg/base.ts"], ["start_line", 1n], ["end_line", 1n], ["anchor_preview", "alpha preview"], ["note", "first note"]]),
    new Map([["nav_id", "NAV-2"], ["kind", "REUSABLE_HELPER"], ["file", "pkg/base.ts"], ["start_line", 5n], ["end_line", 5n], ["anchor_preview", "omega preview"], ["note", "second note"]]),
  ]]]);
  const extra = navItem({nav_id: "EX-1", verbatim_anchor: "export function omega(): string { return 'OMEGA_SENTINEL'; }", note: "extra note"});
  const output = new Map([["omit_plan_nav_ids", ["NAV-2"]], ["extra_navigation", [extra]]]);
  const [items, problems] = nav.resolveContractRepoNavigation(hub, plan, "## Goal\nkeep", output);
  assert.deepEqual(problems, []);
  assert.deepEqual(items.map(item => item.get("nav_id")), ["NAV-1", "EX-1"]);
  assert.equal(items[1].get("start_line"), 5n);
  const unknown = nav.resolveContractRepoNavigation(hub, plan, "## Goal\nkeep", new Map([["omit_plan_nav_ids", ["NAV-99"]]]));
  assert.ok(unknown[1].join("\n").includes("NAV-99"));
  const conflictAnchor = "export function omega(): string { return 'OMEGA_SENTINEL'; }";
  const conflict = nav.resolveContractRepoNavigation(hub, plan, "## Goal\nkeep", new Map([["extra_navigation", [navItem({verbatim_anchor: conflictAnchor})]]]));
  assert.ok(conflict[1].join("\n").includes("Repo navigation 的 nav_id 重复：NAV-1"));
  const badOmit = nav.resolveContractRepoNavigation(hub, plan, "## Goal\nkeep", new Map([["omit_plan_nav_ids", null]]));
  assert.deepEqual(badOmit[1], ["omit_plan_nav_ids 必须是数组"]);
  const manual = "## Goal\nkeep\n\n## Repo navigation\nold\n";
  const rejected = nav.resolveContractRepoNavigation(hub, plan, manual, new Map());
  assert.equal(rejected[1][0], "合同正文不要手写 ## Repo navigation 节（手数行号易失真）：请在 draft/contract-meta.json 中用 extra_navigation / omit_plan_nav_ids 提交原文锚点，由内核反查行号后自动生成");
  const fenced = "## Goal\n```md\n## Repo navigation\nexample\n```\n";
  const [fencedItems, fencedProblems] = nav.resolveContractRepoNavigation(hub, plan, fenced, new Map());
  assert.deepEqual(fencedProblems, []);
  assert.deepEqual(fencedItems.map(item => item.get("nav_id")), ["NAV-1", "NAV-2"]);
  assert.deepEqual(nav.resolveContractRepoNavigation(hub, new Map(), fenced, new Map()), [[], []]);
  assert.deepEqual(nav.resolveContractRepoNavigation(hub, new Map(), "## Goal\nold", new Map()), [[], []]);
  const alphaAnchor = "export function alpha(): string { return 'ALPHA_SENTINEL'; }";
  const thirty = Array.from({length: 30}, (_, i) => navItem({nav_id: "EX-" + String(i + 1), verbatim_anchor: alphaAnchor}));
  assert.deepEqual(nav.resolveContractRepoNavigation(hub, plan, "## Goal\nkeep", new Map([["omit_plan_nav_ids", ["NAV-1", "NAV-2"]], ["extra_navigation", thirty]]))[1], []);
  const over = nav.resolveContractRepoNavigation(hub, plan, "## Goal\nkeep", new Map([["omit_plan_nav_ids", ["NAV-1", "NAV-2"]], ["extra_navigation", [...thirty, navItem({nav_id: "EX-31", verbatim_anchor: alphaAnchor})]]]));
  assert.ok(over[1].join("\n").includes("超过上限 30 条"));
  const section = nav.renderRepoNavigationSection(base.slice(0, 12), items);
  assert.equal(section, "## Repo navigation\n\n> 以下代码定位由内核在基线 `" + base.slice(0, 12) + "` 上经原文唯一性反查自动生成，仅供 `5-exec` 代码导航参考，不构成规范契约约束（JEV 与终审不以此判违约）。\n\n- NAV-1 [CALL_CHAIN_ENTRY] `pkg/base.ts`:L1-L1 — first note（锚点：`alpha preview`）\n- EX-1 [CALL_CHAIN_ENTRY] `pkg/base.ts`:L5-L5 — extra note（锚点：`export function omega(): string { return 'OMEGA_SENTINEL'; }`）\n");
  assert.equal(nav.renderRepoNavigationSection(base, []), "");
  const md = "# Task\n\n## Goal\nkeep\n\n## Repo navigation\nold\n\n## Forbidden\nno\n";
  const once = nav.upsertRepoNavigationSection(md, section);
  assert.equal(nav.upsertRepoNavigationSection(once, section), once);
  assert.equal((once.match(/^## Repo navigation$/gm) || []).length, 1);
  assert.ok(once.indexOf("## Forbidden") < once.indexOf("## Repo navigation"));
  assert.equal(nav.upsertRepoNavigationSection(md, " \n"), md);
  checkNavigationLengthBoundaries(nav, hub, root, base, "extra");
''' + FOOTER)

def test_dynamic_read_base_and_validate_plan_navigation():
    """PS-3/PS-4/B4.1–B4.2：基线快照、标准记录与拒绝面。"""
    bun_probe(FIXTURE + r'''
  const { root, base } = fixture();
  const { Hub } = await import("./packages/hub/src/mailbox.ts");
  const nav = await import("./packages/hub/src/navigation.ts");
  const hub = new Hub(root);
  const ts = new Map([["base_head", base]]);
  const source = nav.readBaseSnapshotText(hub, ts, "pkg/base.ts");
  assert.equal(typeof source, "string");
  assert.ok(source.includes("ALPHA_SENTINEL"));
  assert.equal(nav.readBaseSnapshotText(hub, ts, "pkg/missing.ts"), null);
  for (const bad of ["", "/pkg/base.ts", "pkg/base.ts/", "C:/pkg/base.ts", "pkg\n/base.ts", "pkg" + String.fromCharCode(92) + "base.ts", "pkg//base.ts", "pkg/../base.ts"])
    assert.equal(nav.readBaseSnapshotText(hub, ts, bad), null, bad);
  const worktree = join(root, "worktree");
  mkdirSync(join(worktree, "pkg"), { recursive: true });
  writeFileSync(join(worktree, "pkg", "base.ts"), "export function alpha(): string { return 'WORKTREE_VALUE'; }\n");
  ts.set("workspaces", new Map([["base", new Map([["path", worktree], ["commit", base]])]]));
  assert.ok(nav.readBaseSnapshotText(hub, ts, "pkg/base.ts").includes("WORKTREE_VALUE"));
  ts.delete("workspaces");
  const output = new Map([["repo_navigation", [navItem()]]]);
  const [records, problems] = nav.validatePlanRepoNavigation(hub, ts, output);
  assert.deepEqual(problems, []);
  assert.equal(records.length, 1);
  assert.equal(records[0].get("start_line"), 1n);
  assert.equal(records[0].get("end_line"), 1n);
  assert.deepEqual([...records[0].keys()], ["nav_id", "kind", "file", "start_line", "end_line", "anchor_preview", "note"]);
  assert.equal(records[0].get("anchor_preview"), navItem().get("verbatim_anchor"));
  assert.deepEqual(nav.validatePlanRepoNavigation(hub, new Map(), new Map()), [null, []]);
  const nonArray = nav.validatePlanRepoNavigation(hub, ts, new Map([["repo_navigation", new Map()]]));
  assert.equal(nonArray[0], null);
  assert.ok(nonArray[1].includes("repo_navigation 必须是数组"));
  const many = Array.from({length: 21}, (_, i) => navItem({nav_id: "NAV-" + String(i + 1)}));
  assert.ok(nav.validatePlanRepoNavigation(hub, ts, new Map([["repo_navigation", many]]))[1][0].includes("最多 20 条"));
  const dupAnchor = "export function omega(): string { return 'OMEGA_SENTINEL'; }";
  const dup = nav.validatePlanRepoNavigation(hub, ts, new Map([["repo_navigation", [navItem(), navItem({verbatim_anchor: dupAnchor})]]]));
  assert.ok(dup[1].join("\n").includes("nav_id 重复：NAV-1"));
  const missing = nav.validatePlanRepoNavigation(hub, ts, new Map([["repo_navigation", [navItem({file: "pkg/nope.ts"})]]]));
  assert.ok(missing[1].join("\n").includes("基线") && missing[1].join("\n").includes("pkg/nope.ts"));
  const ambiguous = nav.validatePlanRepoNavigation(hub, ts, new Map([["repo_navigation", [navItem({verbatim_anchor: repeatedAnchor})]]]));
  assert.ok(ambiguous[1].join("\n").includes("NAV-1") && ambiguous[1].join("\n").includes("AMBIGUOUS"));
  for (const note of ["```ts\nexample\n```", "+ added line", "one\ntwo\nthree"])
    assert.ok(nav.validatePlanRepoNavigation(hub, ts, new Map([["repo_navigation", [navItem({note})]]]))[1].length > 0);
  checkNavigationLengthBoundaries(nav, hub, root, base, "plan");
''' + FOOTER)

def test_dynamic_unique_normalized_span():
    """PS-1/PS-2/B3：码点过短、空白折叠、唯一性与非 BMP 行号。"""
    bun_probe(r'''
import assert from "node:assert/strict";
import { locateUniqueNormalizedSpan } from "./packages/hub/src/normative.ts";
const text = "head 😀\r\n  alpha   beta  \r\nomega 😀 tail\r\n";
const hit = locateUniqueNormalizedSpan(text, "\n\talpha beta\nomega 😀\n");
assert.equal(hit.ok, true);
assert.equal(hit.startLine, 2);
assert.equal(hit.endLine, 3);
const notFound = locateUniqueNormalizedSpan(text, "definitely absent anchor");
assert.equal(notFound.ok, false);
assert.equal(notFound.reason, "NOT_FOUND");
assert.ok(notFound.detail.includes("未找到"));
const tooShort = locateUniqueNormalizedSpan("😀😀\n", "😀😀");
assert.equal(tooShort.ok, false);
assert.equal(tooShort.reason, "TOO_SHORT");
assert.ok(tooShort.detail.includes("过短") && tooShort.detail.includes("10") && tooShort.detail.includes("2"));
const emoji = locateUniqueNormalizedSpan("x 😀😀😀 y\nnext line", "😀😀😀", 3);
assert.equal(emoji.ok, true);
assert.equal(emoji.startLine, 1);
assert.equal(emoji.endLine, 1);
const ambiguous = locateUniqueNormalizedSpan("same anchor here\nother\nsame anchor here", "same anchor here");
assert.equal(ambiguous.ok, false);
assert.equal(ambiguous.reason, "AMBIGUOUS");
assert.equal(ambiguous.detail, "在目标文件中命中多处，请补充上下 1..2 行上下文使其唯一");
const longText = Array.from({length: 40}, (_, i) => `unique_long_line_${i}`).join("\n");
const longAnchor = longText.split("\n").slice(0, 40).join("\n");
const tooLong = locateUniqueNormalizedSpan(longText, longAnchor);
assert.equal(tooLong.ok, false);
assert.equal(tooLong.reason, "SPAN_TOO_LONG");
assert.ok(tooLong.detail.includes("超过") && tooLong.detail.includes("行"));
''')

def test_static_role_schemas_extend_navigation_protocol():
    """D01/B1：两个角色 Schema 只扩导航字段且保持原 required 与 11 关键字。"""
    planner = json.loads(read_rel("scripts/hub/schemas/planner.json"))
    contract = json.loads(read_rel("scripts/hub/schemas/contract.json"))
    assert planner["required"] == ["letter", "report", "state", "external_facts"]
    assert contract["required"] == ["letter", "report", "state"]
    for schema in (planner, contract):
        assert schema["additionalProperties"] is False
        check_schema_keywords(schema)
        def walk(node):
            if isinstance(node, dict):
                assert not {"oneOf", "anyOf", "minItems", "maxItems", "minimum", "maximum", "uniqueItems"} & set(node)
                for value in node.values():
                    walk(value)
            elif isinstance(node, list):
                for value in node:
                    walk(value)
        walk(schema)
        for pattern in re.findall(r'"pattern"\s*:\s*"([^"]*)"', json.dumps(schema)):
            assert pattern.isascii() and "(?P" not in pattern
    nav = planner["properties"].get("repo_navigation")
    assert nav is not None, "planner schema 缺少 repo_navigation"
    assert nav["type"] == "array" and nav["items"]["additionalProperties"] is False
    fields = nav["items"]["properties"]
    assert set(nav["items"]["required"]) == {"nav_id", "kind", "file", "verbatim_anchor", "note"}
    assert fields["nav_id"]["pattern"] == "^NAV-[1-9][0-9]*$"
    assert fields["kind"]["enum"] == ["CALL_CHAIN_ENTRY", "REUSABLE_HELPER", "TYPE_OR_SCHEMA_DEF", "PITFALL_OR_INVARIANT"]
    assert fields["file"]["pattern"] == "^[A-Za-z0-9_./-]+$"
    assert (fields["verbatim_anchor"]["minLength"], fields["verbatim_anchor"]["maxLength"]) == (10, 800)
    assert (fields["note"]["minLength"], fields["note"]["maxLength"]) == (4, 240)
    props = contract["properties"]
    assert {"omit_plan_nav_ids", "extra_navigation"} <= set(props)
    assert props["omit_plan_nav_ids"]["type"] == "array"
    assert props["omit_plan_nav_ids"]["items"]["pattern"] == "^NAV-[1-9][0-9]*$"
    extra = props["extra_navigation"]
    assert extra["type"] == "array"
    extra_fields = extra["items"]["properties"]
    assert set(extra["items"]["required"]) == {"nav_id", "kind", "file", "verbatim_anchor", "note"}
    assert extra_fields["nav_id"]["pattern"] == "^(?:NAV|EX)-[1-9][0-9]*$"
    assert extra_fields["kind"]["enum"] == fields["kind"]["enum"]


def test_static_dual_views_and_role_protocol():
    """D03/D06/D07/D08：动态双视图、runJev 净化与角色提示词接线。"""
    normative = read_rel(NORMATIVE)
    dynamic = re.search(r"DYNAMIC_SECTION_STARTS\s*=\s*\[(.*?)\];", normative, re.S)
    assert dynamic, "normative.ts 缺少动态节注册"
    starts = re.findall(r'"([^"]+)"|\'([^\']+)\'', dynamic.group(1))
    values = [a or b for a, b in starts]
    assert values[:5] == ["Rework", "Retry", "Tombstone", "Gate Compat", "站主决定"]
    assert values[-1] == "Repo navigation"
    runexec = read_rel(RUNEXEC)
    match = re.search(r"DYNAMIC_SECTION_RE\s*=.*?Rework\|Retry\|Tombstone", runexec, re.S)
    assert match, "runexec 动态节正则必须继续只剥 Rework/Retry/Tombstone"
    assert "contractMd = prepareContractForJev(mdText, JEV_CONTEXT_CHARS)" in runexec
    package = json.loads(read_rel("ts/packages/hub/package.json"))
    assert package["exports"].get("./navigation") == "./src/navigation.ts"
    worker = read_rel("scripts/hub/worker.md")
    planner = worker.split("<!-- 角色:planner -->", 1)[1].split("<!-- /角色 -->", 1)[0]
    contractor = worker.split("<!-- 角色:contract -->", 1)[1].split("<!-- /角色 -->", 1)[0]
    for token in ("draft/repo-navigation.json", "1..15", "1..35", "verbatim_anchor", "NAV-1", "手数行号", "## Repo navigation", "5-exec"):
        assert token in planner, token
    for token in ("## Repo navigation", "omit_plan_nav_ids", "extra_navigation", "draft/contract-meta.json", "1-plan", "EX-1"):
        assert token in contractor, token
    constants = read_rel("ts/packages/hub/src/constants.ts")
    planner_text = re.search(r'\bplanner:\s*("(?:[^"\\]|\\.)*")\s*,\s*\n\s*contract:', constants)
    contract_text = re.search(r'\bcontract:\s*("(?:[^"\\]|\\.)*")\s*,\s*\n\s*gate:', constants)
    assert planner_text and contract_text, "ROLE_EXTRA_OUTPUT planner/contract 必须保留独立键"
    for token in ("draft/repo-navigation.json", "verbatim_anchor", "1..15", "1..35", "## Repo navigation", "手数行号"):
        assert token in json.loads(planner_text.group(1)), token
    for token in ("omit_plan_nav_ids", "extra_navigation", "## Repo navigation", "手数行号", "contract-meta.json"):
        assert token in json.loads(contract_text.group(1)), token
