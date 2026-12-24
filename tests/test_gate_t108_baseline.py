"""T108 黑盒基准：仓库自证拦截、闭卷选票与锁内单跳恢复。

模块级只用标准库；新模块全部在各用例内部的 Bun 探针里导入，缺失实现
表现为运行时断言失败而不是 pytest 收集失败。静态协议由 positive.patch 证明。
"""

import json
import re
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
SCHEMA_REL = "scripts/hub/schemas/coordinator.json"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def run_bun_probe(tmp_path, source):
    source = source.replace(
        'import { afterEach, describe, expect, test } from "bun:test";',
        'import { expect } from "bun:test";\n'
        'const cases: Array<[string, () => void | Promise<void>]> = [];\n'
        'const cleanups: Array<() => void> = [];\n'
        'function test(name: string, fn: () => void | Promise<void>) { cases.push([name, fn]); }\n'
        'function describe(_name: string, fn: () => void) { fn(); }\n'
        'function afterEach(fn: () => void) { ((globalThis as any).__t108Cleanups ??= []).push(fn); }',
    )
    source += '''
let failed = false;
(globalThis as any).__t108Cleanups ??= [];
for (const [name, fn] of cases) {
  try { await fn(); console.log("PASS", name); }
  catch (error) { failed = true; console.error("FAIL", name, error); }
  finally { for (const cleanup of ((globalThis as any).__t108Cleanups ?? []).splice(0)) cleanup(); }
}
if (failed || cases.length === 0) process.exit(1);
'''
    result = subprocess.run(
        ["bun", "--eval", source], cwd=TS, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=240,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_static_coordinator_schema_closed_shapes():
    """B1：两个可选对象、封闭字段、版本与合同写死的枚举。"""
    schema = json.loads(read_rel(SCHEMA_REL))
    assert schema["required"] == ["letters", "state"]
    assert schema["additionalProperties"] is False
    props = schema["properties"]
    assert "repo_bounce" in props, "T108 尚未新增可选 repo_bounce"
    assert "ballot" in props, "T108 尚未新增可选 ballot"
    bounce, ballot = props["repo_bounce"], props["ballot"]
    assert bounce["type"] == ballot["type"] == "object"
    assert bounce["additionalProperties"] is ballot["additionalProperties"] is False
    assert set(bounce["required"]) == {"schema_version", "task_id", "citations", "grounding_note"}
    assert set(bounce["properties"]) == set(bounce["required"])
    assert bounce["properties"]["schema_version"]["const"] == "themis.repo-bounce.v1"
    citation = bounce["properties"]["citations"]["items"]
    assert citation["additionalProperties"] is False
    assert set(citation["required"]) == {"source_kind", "locator", "verbatim_quote"}
    assert citation["properties"]["source_kind"]["enum"] == ["CODEBASE", "NORMATIVE_CONTRACT", "PLAN_REPORT"]
    assert set(ballot["required"]) == {
        "schema_version", "ballot_id", "task_id", "question_summary", "verified_context",
        "options", "recommended_key",
    }
    assert set(ballot["properties"]) == set(ballot["required"])
    fields = ballot["properties"]
    assert fields["schema_version"]["const"] == "themis.ballot.v1"
    assert fields["question_summary"]["maxLength"] == 120
    assert fields["recommended_key"]["enum"] == ["A", "B", "C"]
    context = fields["verified_context"]["items"]
    assert context["additionalProperties"] is False
    assert set(context["required"]) == {"file_path", "verbatim_quote", "fact_note"}
    option = fields["options"]["items"]
    expected_option = {"key", "label", "impact", "action_kind", "target_stage", "mark_facts_checked", "extra_attempts", "exec_mode", "action_note"}
    assert set(option["required"]) == expected_option
    assert set(option["properties"]) == expected_option
    assert option["additionalProperties"] is False
    enums = option["properties"]
    assert enums["key"]["enum"] == ["A", "B", "C"]
    assert enums["action_kind"]["enum"] == ["CHECK_FACTS_AND_START", "OWNER_REWORK_STAGE", "GRANT_BUDGET_AND_EXEC", "STOP_TASK"]
    assert enums["target_stage"]["enum"] == ["1-plan", "2-contract", "3-gate-pre", "5-exec", "6-gate-post", "none"]
    assert enums["extra_attempts"]["enum"] == ["0", "1", "2"]
    assert enums["exec_mode"]["enum"] == ["NONE", "CARRY", "ORACLE_RESET"]
    assert enums["mark_facts_checked"]["type"] == "boolean"
    allowed = {"type", "properties", "required", "additionalProperties", "enum", "const", "items", "minLength", "maxLength", "pattern", "description"}

    def check_keywords(node):
        assert isinstance(node, dict)
        assert set(node) <= allowed, set(node) - allowed
        for value in node.get("properties", {}).values():
            check_keywords(value)
        if "items" in node:
            check_keywords(node["items"])

    check_keywords(bounce)
    check_keywords(ballot)


def test_static_coordinator_output_spec_reaches_runtime_prompt(tmp_path):
    """B8：导出的字符串本体与运行时提示词均含两种旁路、四动作和追加语义。"""
    source = read_rel("ts/packages/hub/src/constants.ts")
    match = re.search(r'\bcoordinator:\s*("(?:[^"\\]|\\.)*")', source)
    assert match, "OUTPUT_SPECS.coordinator 缺少字符串值"
    spec = json.loads(match.group(1))
    for token in ["draft/repo-bounce.json", "draft/ballot.json", "themis.repo-bounce.v1", "themis.ballot.v1",
                  "CHECK_FACTS_AND_START", "OWNER_REWORK_STAGE", "GRANT_BUDGET_AND_EXEC", "STOP_TASK",
                  "extra_attempts", "--choice", "选 <key>", "fs_search", "fs_read"]:
        assert token in spec, f"OUTPUT_SPECS.coordinator 缺少 {token}"
    prompt = read_rel("scripts/hub/coordinator.md")
    for token in ["draft/repo-bounce.json", "draft/ballot.json", "CHECK_FACTS_AND_START", "OWNER_REWORK_STAGE",
                  "GRANT_BUDGET_AND_EXEC", "STOP_TASK", "--choice", "extra_attempts"]:
        assert token in prompt, f"coordinator.md 缺少 {token}"


def test_runtime_coordinator_prompt_carries_protocol(tmp_path):
    """B8：运行时导出的提示词包含新旁路，而非孤立常量。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { outputSpec } from "@themis/hub/prompt";

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
describe("runtime coordinator prompt", () => {
  test("actual outputSpec carries the station ballot protocol", () => {
    const root = mkdtempSync(join(tmpdir(), "t108-prompt-")); roots.push(root);
    const hub = new Hub(root); hub.ensure();
    const runtime = outputSpec("coordinator");
    for (const token of ["draft/repo-bounce.json", "draft/ballot.json", "CHECK_FACTS_AND_START", "OWNER_REWORK_STAGE", "GRANT_BUDGET_AND_EXEC", "STOP_TASK", "--choice", "extra_attempts"])
      expect(runtime).toContain(token);
  });
});
''')


def test_optional_draft_extraction_and_recoverable_rejection(tmp_path):
    """B1：缺文件无键、合法对象挂键；空白/坏 JSON/非对象/错版本都可恢复拒绝。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { readDraftDeliverable } from "@themis/hub/turn";
import { schemaErrors } from "@themis/hub/schema";
import { loads } from "@themis/base/pyjson";
const REPO_ROOT = join(process.cwd(), "..");
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function fixture(raw?: string, name = "ballot.json") {
  const root = mkdtempSync(join(tmpdir(), "t108-draft-")); roots.push(root);
  writeFileSync(join(root, "coordinator-letters.json"), "[]"); writeFileSync(join(root, "state.md"), "state");
  if (raw !== undefined) writeFileSync(join(root, name), raw); return root;
}
const bounce = { schema_version: "themis.repo-bounce.v1", task_id: "T108-3-gate-pre", citations: [{ source_kind: "CODEBASE", locator: "anchor.ts", verbatim_quote: "const anchor = 108;" }], grounding_note: "已核实仓库锚点" };
const option = { key: "A", label: "继续核实", impact: "推进当前阶段", action_kind: "CHECK_FACTS_AND_START", target_stage: "3-gate-pre", mark_facts_checked: false, extra_attempts: "0", exec_mode: "NONE", action_note: "按仓库原文继续" };
const ballot = { schema_version: "themis.ballot.v1", ballot_id: "B108", task_id: "T108", question_summary: "选择恢复动作", verified_context: [], options: [option, { ...option, key: "B" }], recommended_key: "A" };
function rawValue(name: string): any { return name === "ballot.json" ? ballot : bounce; }

describe("optional station inputs", () => {
  test("missing keeps old keys and valid objects carry extracted payload", () => {
    for (const [name, key] of [["ballot.json", "ballot"], ["repo-bounce.json", "repo_bounce"]] as const) {
      const absent = readDraftDeliverable("dispatcher", fixture(undefined, name), "{}", "") as Map<string, PyValue>;
      expect(absent.get("letters")).toEqual([]); expect(absent.get("state")).toBe("state"); expect(absent.has(key)).toBe(false);
      const out = readDraftDeliverable("dispatcher", fixture(JSON.stringify(rawValue(name)), name), "{}", "") as Map<string, PyValue>;
      expect(out.has(key)).toBe(true); expect((out.get(key) as Map<string, PyValue>).get("schema_version")).toBe(rawValue(name).schema_version);
    }
  });
  test("bad variants reject recoverably and schema rejects closed shapes", async () => {
    const schema = loads(await Bun.file(join(REPO_ROOT, "scripts", "hub", "schemas", "coordinator.json")).text()) as Map<string, PyValue>;
    for (const [name, key] of [["ballot.json", "ballot"], ["repo-bounce.json", "repo_bounce"]] as const) {
      for (const raw of ["  ", "{bad", "[]", "null", "42", '"text"', JSON.stringify({ ...rawValue(name), extra: true }), JSON.stringify({ ...rawValue(name), schema_version: "wrong.v2" })])
        expect(readDraftDeliverable("dispatcher", fixture(raw, name), "{}", "")).toBeNull();
      const field = (schema.get("properties") as Map<string, PyValue>).get(key) as Map<string, PyValue>;
      const bad = loads(JSON.stringify({ ...rawValue(name), extra: true })) as Map<string, PyValue>;
      expect(schemaErrors(field, bad, `$.${key}`).length).toBeGreaterThan(0);
    }
  });
});
''')


def test_owner_ballot_choice_parser_is_conservative(tmp_path):
    """B5：显式值优先、保守首行语法、非法 key 与自由文本的边界。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { initFileAttributes } from "@themis/base/native";
import { HubError } from "@themis/hub/errors";
import { EXIT_USAGE } from "@themis/hub/constants";
await initFileAttributes();

describe("owner ballot choice parser", () => {
  test("explicit choice trims uppercases and ignores body", async () => {
    const mod = await import("./packages/hub/src/ballot.ts");
    expect(typeof mod.parseOwnerBallotChoice).toBe("function");
    const parse = mod.parseOwnerBallotChoice;
    expect(parse(" a ", "自由长文", ["A", "B"])).toBe("A");
    expect(parse("B", "选 A", ["A", "B"])).toBe("B");
    for (const value of ["C", "", "AB"]) {
      let error: any; try { parse(value, "选 A", ["A", "B"]); } catch (caught) { error = caught; }
      expect(error).toBeInstanceOf(HubError); expect(error.code).toBe(EXIT_USAGE);
    }
  });
  test("first nonempty line or whole trimmed letter only; never guesses prose", async () => {
    const mod = await import("./packages/hub/src/ballot.ts"); const parse = mod.parseOwnerBallotChoice;
    for (const [text, key] of [["选 A", "A"], ["选择：B", "B"], ["选项 C", "C"], ["choice a", "A"], ["[x] B", "B"], ["[X] A", "A"], ["\n\n 选 b \n补充", "B"], [" A ", "A"], ["b\n", "B"], ["选 A 并解释原因", "A"]] as const)
      expect(parse(null, text, ["A", "B", "C"])).toBe(key);
    for (const text of ["", "\n \n", "回复：选 A", "我认为应该选 A", "AB", "选项 D", "choice D", "[x] D"]) expect(parse(null, text, ["A", "B", "C"])).toBeNull();
    let error: any; try { parse(null, "选 C", ["A", "B"]); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(HubError); expect(error.code).toBe(EXIT_USAGE);
    expect(error.message).toContain("选票"); expect(error.message).toContain("A"); expect(error.message).toContain("B");
  });
});
''')


def test_ballot_prevalidation_matrix_and_protected_paths(tmp_path):
    """B3：2/3 键序、四动作矩阵、L1、受保护路径与上下文失配均在签发前拒收。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { validateBallotBeforeSend } from "./packages/hub/src/ballot.ts";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function git(root: string, ...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
function fixture(tier = "L2", factsPending: unknown[] = []) {
  const root = mkdtempSync(join(tmpdir(), "t108-prevalidate-")); roots.push(root);
  writeFileSync(join(root, "anchor.ts"), "header\nconst verifiedAnchor = 108;\nfooter\n");
  git(root, "init", "-q"); git(root, "add", "."); git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  const sha = git(root, "rev-parse", "HEAD");
  mkdirSync(join(root, ".agent", "plans"), { recursive: true });
  writeFileSync(join(root, ".agent", "plans", "t108.md"), "# TASK: t108\n\n## Identity\n- base_sha: `" + sha + "`\n\n## Goal\n恢复选票。\n\n## Scope\n- allowed_modified_files:\n  - anchor.ts\n\n## Budget\n- max_attempts_total: 5\n- max_wall_seconds_total: 12000\n");
  const stage = (status: string) => new Map<string, PyValue>([["status", status]]);
  const ts = new Map<string, PyValue>([
    ["task", "T108"], ["contract_task", "t108"], ["status", "active"], ["tier", tier], ["base_head", sha],
    ["contract", new Map([["key", "t108"], ["version", 1n], ["written_version", 1n], ["validated", true]])],
    ["oracle", new Map([["sha", sha], ["files", []]])],
    ["stages", new Map([["1-plan", stage("delivered")], ["2-contract", stage("delivered")], ["3-gate-pre", stage("failed")], ["5-exec", stage("failed")], ["6-gate-post", stage("failed")]])],
    ["exec", new Map([["attempts_left", 3n], ["check_ok", true], ["run_dir", join(root, ".agent", "runs", "t108", "attempt-001")]])],
    ["external_facts", new Map([["pending", factsPending], ["checked", []]])],
    ["audit_pre", new Map()], ["audit_post", new Map()], ["notes", []],
  ]);
  const state = new Map<string, PyValue>([["tasks", new Map([["T108", ts]])]]);
  const question = new Map<string, PyValue>([["to", "站主"], ["type", "提问"], ["task_id", "T108"], ["摘要", "请选择"], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"]]);
  return { root, ts, state, question };
}
function option(key: string, action = "CHECK_FACTS_AND_START", target = "3-gate-pre", extra: Record<string, unknown> = {}) {
  return { key, label: "核实事实", impact: "恢复当前阶段", action_kind: action, target_stage: target, mark_facts_checked: false, extra_attempts: "0", exec_mode: "NONE", action_note: "按原文恢复", ...extra };
}
function raw(options = [option("A"), option("B")], extra: Record<string, unknown> = {}) {
  return { schema_version: "themis.ballot.v1", ballot_id: "B108", task_id: "T108", question_summary: "选择恢复动作", verified_context: [{ file_path: "anchor.ts", verbatim_quote: "const verifiedAnchor = 108;", fact_note: "已核实锚点" }], options, recommended_key: "A", ...extra };
}
function check(f: any, value: any, letters = [f.question]) { return validateBallotBeforeSend({ repo: f.root }, f.ts, letters, value); }

describe("ballot prevalidation", () => {
  test("valid two and three options return verified original line numbers", async () => {
    for (const options of [[option("A"), option("B")], [option("A"), option("B"), option("C")]]) {
      const f = fixture(); const [record, reason] = check(f, raw(options));
      expect(reason).toBeNull(); expect(record).not.toBeNull();
      const contexts = record!.get("verified_context") as Map<string, PyValue>[];
      expect(contexts[0]!.get("start_line")).toBe(2); expect(contexts[0]!.get("end_line")).toBe(2);
    }
  });
  test("wrong cardinality key order recommendation task and duplicate owner questions reject", () => {
    const f = fixture();
    for (const value of [raw([option("A")]), raw([option("A"), option("B"), option("C"), option("D")]), raw([option("B"), option("A")]), raw([option("A"), option("C")]), raw(undefined, { recommended_key: "C" }), raw(undefined, { task_id: "T109" }), raw(undefined, { question_summary: "😀".repeat(121) })])
      expect(check(f, value)[1]).not.toBeNull();
    expect(check(f, raw(), [])[1]).not.toBeNull();
    expect(check(f, raw(), [f.question, f.question])[1]).not.toBeNull();
    expect(check(f, raw(undefined, { verified_context: [{ file_path: "anchor.ts", verbatim_quote: "虚构的仓库事实内容", fact_note: "猜测" }] }))[1]).not.toBeNull();
  });
  test("all four action cross matrix rules and L1 illegal stages reject", () => {
    const f = fixture();
    const valid = [option("A", "OWNER_REWORK_STAGE", "3-gate-pre"), option("B", "GRANT_BUDGET_AND_EXEC", "5-exec", { extra_attempts: "1", exec_mode: "CARRY" })];
    expect(check(f, raw(valid))[0]).not.toBeNull();
    const pending = [{ fact: "部署目标", source: "站主", verified: "待核实" }];
    expect(check(fixture("L2", pending), raw([option("A", "CHECK_FACTS_AND_START", "3-gate-pre", { mark_facts_checked: true }), option("B")]))[0]).not.toBeNull();
    expect(check(fixture("L2", pending), raw([option("A", "CHECK_FACTS_AND_START", "2-contract"), option("B")]))[1]).not.toBeNull();
    const stop = raw([option("A", "STOP_TASK", "none"), option("B", "STOP_TASK", "none")]); expect(check(f, stop)[0]).not.toBeNull();
    const bads = [
      option("A", "CHECK_FACTS_AND_START", "5-exec", { extra_attempts: "1" }),
      option("A", "CHECK_FACTS_AND_START", "5-exec", { exec_mode: "CARRY" }),
      option("A", "CHECK_FACTS_AND_START", "5-exec", { mark_facts_checked: true }),
      option("A", "OWNER_REWORK_STAGE", "5-exec", { extra_attempts: "1" }),
      option("A", "OWNER_REWORK_STAGE", "none"),
      option("A", "GRANT_BUDGET_AND_EXEC", "3-gate-pre", { extra_attempts: "1", exec_mode: "CARRY" }),
      option("A", "GRANT_BUDGET_AND_EXEC", "5-exec", { extra_attempts: "0", exec_mode: "CARRY" }),
      option("A", "GRANT_BUDGET_AND_EXEC", "5-exec", { extra_attempts: "1", exec_mode: "NONE" }),
      option("A", "STOP_TASK", "5-exec"),
    ];
    for (const bad of bads) expect(check(f, raw([bad, option("B")]))[1]).not.toBeNull();
    const l1 = fixture("L1");
    for (const suffix of ["1-plan", "3-gate-pre"]) expect(check(l1, raw([option("A", "CHECK_FACTS_AND_START", suffix), option("B")]))[1]).not.toBeNull();
    const done = fixture(); done.ts.set("status", "done"); expect(check(done, raw([option("A", "STOP_TASK", "none"), option("B", "STOP_TASK", "none")]))[1]).not.toBeNull();
  });
  test("protected path tokens are rejected while ordinary prose passes", () => {
    const f = fixture();
    for (const note of ["不要改 .agent/x", "不要改 AGENTS.md", "不要改 .gitmodules", "不要改 `ts/packages/hub/src/ballot.ts`"])
      expect(check(f, raw([option("A", "OWNER_REWORK_STAGE", "3-gate-pre", { action_note: note }), option("B")]))[1]).not.toBeNull();
    for (const note of ["按现有状态机恢复并核对原文", "保留已有接口与兼容行为"])
      expect(check(f, raw([option("A", "OWNER_REWORK_STAGE", "3-gate-pre", { action_note: note }), option("B")]))[0]).not.toBeNull();
  });
});
''')


def test_repo_bounce_grounding_brief_injection_and_rejection(tmp_path):
    """B2：三类真实引用注入 brief 顶部并归档；伪造/泄漏/普通派遣拒收。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { Engine } from "@themis/hub/engine";
import { validateRepoBounceBeforeSend } from "./packages/hub/src/ballot.ts";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function git(root: string, ...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "t108-bounce-")); roots.push(root); const hub = new Hub(root); hub.ensure();
  writeFileSync(join(root, "anchor.ts"), "header\nconst repoAnchor = 108;\nfooter\n");
  const contract = "# TASK: t108\n\n## Identity\n- base_sha: `abc`\n\n## Goal\n仓库自证恢复原文。\n";
  mkdirSync(join(root, ".agent", "plans"), { recursive: true }); writeFileSync(join(root, ".agent", "plans", "t108.md"), contract);
  mkdirSync(join(root, ".agent", "mailbox", "tasks", "T108-1-plan"), { recursive: true }); writeFileSync(join(root, ".agent", "mailbox", "tasks", "T108-1-plan", "report.md"), "header\n规划已经核实仓库接口\nfooter\n");
  git(root, "init", "-q"); git(root, "add", "."); git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  const sha = git(root, "rev-parse", "HEAD");
  const stage = (status: string, last = "提问") => new Map<string, PyValue>([["status", status], ["last_letter", last]]);
  const ts = new Map<string, PyValue>([["task", "T108"], ["contract_task", "t108"], ["status", "active"], ["tier", "L2"], ["base_head", sha], ["contract", new Map([["key", "t108"], ["version", 1n], ["written_version", 1n], ["validated", true]])], ["oracle", new Map([["sha", sha]])], ["exec", new Map()], ["stages", new Map([["3-gate-pre", stage("paused")]])], ["audit_post", new Map()], ["notes", []]]);
  const state = new Map<string, PyValue>([["tasks", new Map([["T108", ts]])]]);
  const letter = new Map<string, PyValue>([["to", "gate-sonnet"], ["type", "返工"], ["task_id", "T108-3-gate-pre"], ["in_reply_to", "none"], ["摘要", "按原文返工"], ["提交", "无"], ["验证", "已核实"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"], ["brief", "原始任务书\n第二行\n"]]);
  return { root, hub, ts, state, letter, contract };
}
const citation = (source_kind: string, locator: string, verbatim_quote: string) => ({ source_kind, locator, verbatim_quote });
function raw(citations = [citation("CODEBASE", "anchor.ts", "const repoAnchor = 108;")], note = "原文已核实，照此恢复") { return { schema_version: "themis.repo-bounce.v1", task_id: "T108-3-gate-pre", citations, grounding_note: note }; }
function events(hub: Hub): any[] { return existsSync(hub.ledger()) ? readFileSync(hub.ledger(), "utf8").trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []; }

describe("repo bounce", () => {
  test("all three sources resolve original lines and inject only the target brief", async () => {
    const sources: Array<[ReturnType<typeof raw>, number]> = [
      [raw([citation("CODEBASE", "anchor.ts", "const repoAnchor = 108;")]), 2],
      [raw([citation("NORMATIVE_CONTRACT", ".agent/plans/t108.md", "仓库自证恢复原文。")]), 6],
      [raw([citation("PLAN_REPORT", ".agent/mailbox/tasks/T108-1-plan/report.md", "规划已经核实仓库接口")]), 2],
    ];
    for (const [value, expectedLine] of sources) {
      const f = fixture(); const engine = new Engine(f.hub); await f.hub.saveState(f.state);
      const letter = new Map(f.letter); letter.set("repo_bounce", value);
      expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();
      const brief = readFileSync(join(f.root, ".agent", "mailbox", "tasks", "T108-3-gate-pre", "brief.md"), "utf8");
      expect(brief.startsWith("## 内核已核实的仓库事实引用\n")).toBe(true);
      expect(brief).toContain(`:L${expectedLine}-L${expectedLine}`); expect(brief).toContain(value.citations[0]!.verbatim_quote); expect(brief).toContain(value.grounding_note); expect(brief).toContain("原始任务书");
      const dir = join(f.hub.taskDir("T108"), "evidence"); const files = readdirSync(dir).filter(name => name.startsWith("repo-bounce-"));
      expect(files).toHaveLength(1); const archived = JSON.parse(readFileSync(join(dir, files[0]!), "utf8"));
      expect(archived.task_id).toBe("T108-3-gate-pre"); expect(archived.citations[0].startLine ?? archived.citations[0].start_line).toBe(expectedLine);
      expect(events(f.hub).some(e => e.event === "repo_bounce.applied")).toBe(true);
    }
  });
  test("forged citations leak wrong paths and non-target letters reject without delivery", async () => {
    const f = fixture(); const engine = new Engine(f.hub); await f.hub.saveState(f.state);
    const before = readFileSync(f.hub.statePath(), "utf8");
    const bads = [
      raw([citation("CODEBASE", "anchor.ts", "完全虚构的仓库原文")]),
      raw([citation("CODEBASE", "../outside.ts", "const repoAnchor = 108;")]),
      raw([citation("PLAN_REPORT", ".agent/plans/t108.md", "仓库自证恢复。")]),
      raw(undefined, "```ts\nconst leak = 1;\n```"),
    ];
    for (const value of bads) { const letter = new Map(f.letter); letter.set("repo_bounce", value); expect(await engine.deliverCoordinatorLetter(f.state, letter)).not.toBeNull(); }
    const ordinaryStage = new Map<string, PyValue>([["status", "failed"], ["last_letter", "交付"]]);
    const ordinaryTs = new Map<string, PyValue>([...f.ts, ["stages", new Map([["3-gate-pre", ordinaryStage]])]]);
    const ordinaryState = new Map<string, PyValue>([["tasks", new Map([["T108", ordinaryTs]])]]);
    const ordinary = new Map(f.letter); ordinary.set("repo_bounce", raw());
    expect(await engine.deliverCoordinatorLetter(ordinaryState, ordinary)).not.toBeNull();
    expect(f.hub.unread("gate-sonnet")).toHaveLength(0); expect(readFileSync(f.hub.statePath(), "utf8")).toBe(before);
    expect(existsSync(join(f.hub.taskDir("T108"), "evidence"))).toBe(false);
    const [valid, reason] = validateRepoBounceBeforeSend({ repo: f.root }, f.ts, [ordinary], raw());
    expect(reason).toBeNull(); expect(valid).not.toBeNull();
  });
});
''')


def test_pending_ballot_issuance_replacement_and_state_token(tmp_path):
    """B4/B5：签发、同 id 幂等、换票、无票提问不清票与 taskFacts 令牌变化。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import { createHash } from "node:crypto";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub, canonicalJson } from "@themis/hub/mailbox";
import { Engine } from "@themis/hub/engine";
import { issueBallotForSend } from "./packages/hub/src/ballot.ts";
import { taskFacts } from "@themis/hub/commands";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function git(root: string, ...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "t108-issue-")); roots.push(root); const hub = new Hub(root); hub.ensure();
  writeFileSync(join(root, "anchor.ts"), "const issueAnchor = 108;\n"); git(root, "init", "-q"); git(root, "add", ".");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base"); const sha = git(root, "rev-parse", "HEAD");
  mkdirSync(join(root, ".agent", "plans"), { recursive: true }); writeFileSync(join(root, ".agent", "plans", "t108.md"), "# TASK: t108\n\n## Identity\n- base_sha: `" + sha + "`\n\n## Goal\n选票签发。\n");
  const stage = (status: string) => new Map<string, PyValue>([["status", status]]);
  const ts = new Map<string, PyValue>([["task", "T108"], ["contract_task", "t108"], ["status", "active"], ["tier", "L2"], ["base_head", sha], ["contract", new Map([["key", "t108"], ["version", 1n], ["written_version", 1n], ["validated", true]])], ["oracle", new Map([["sha", sha]])], ["stages", new Map([["1-plan", stage("delivered")], ["2-contract", stage("delivered")], ["3-gate-pre", stage("paused")], ["5-exec", stage("failed")], ["6-gate-post", stage("idle")]])], ["exec", new Map([["attempts_left", 3n], ["check_ok", true], ["run_dir", join(root, ".agent", "runs", "t108", "attempt-001")]])], ["notes", []]]);
  const state = new Map<string, PyValue>([["tasks", new Map([["T108", ts]])]]);
  const question = new Map<string, PyValue>([["to", "站主"], ["type", "提问"], ["task_id", "T108"], ["摘要", "请站主选择"], ["提交", "无"], ["验证", "已核实"], ["偏离", "无"], ["需协调人决定", "待决定"], ["证据", "仓库原文"]]);
  return { root, hub, ts, state, question };
}
const option = (key: string, action = "CHECK_FACTS_AND_START", target = "3-gate-pre", extra: Record<string, unknown> = {}) => ({ key, label: `选项 ${key}`, impact: "影响当前恢复", action_kind: action, target_stage: target, mark_facts_checked: false, extra_attempts: "0", exec_mode: "NONE", action_note: "按原文恢复", ...extra });
function raw(id = "B108", options = [option("A"), option("B")]) { return { schema_version: "themis.ballot.v1", ballot_id: id, task_id: "T108", question_summary: "选择恢复动作", verified_context: [{ file_path: "anchor.ts", verbatim_quote: "const issueAnchor = 108;", fact_note: "仓库锚点" }], options, recommended_key: "A" }; }
function events(hub: Hub): any[] { return existsSync(hub.ledger()) ? readFileSync(hub.ledger(), "utf8").trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []; }
const hash = (ts: PyValue) => createHash("sha256").update(canonicalJson(taskFacts(ts))).digest("hex");

describe("ballot issuance and lifecycle", () => {
  test("issue archives details augments owner letter and changes token only when ballot exists", async () => {
    const f = fixture(); const before = hash(f.ts); const value = raw();
    const [issued, reason] = await issueBallotForSend(f.hub, f.state, [f.question], value);
    expect(reason).toBeNull(); expect(issued).not.toBeNull();
    const pending = f.ts.get("pending_ballot") as Map<string, PyValue>;
    expect(pending.get("ballot_id")).toBe("B108"); expect(pending.get("schema_version")).toBe("themis.pending-ballot.v1");
    expect(issued!.get("摘要")).toContain("[选票 B108]"); expect(issued!.get("需协调人决定")).toContain("--choice A"); expect(issued!.get("证据")).toContain("ballot-B108.md");
    expect(hash(f.ts)).not.toBe(before);
    const detail = readFileSync(join(f.hub.taskDir("T108"), "ballot-B108.md"), "utf8");
    expect(detail).toContain("themis hub send T108 --type 回复 --choice A"); expect(detail).toContain("anchor.ts:L1-L1"); expect(detail).toContain(pending.get("question_msg_id"));
    expect(events(f.hub).some(e => e.event === "ballot.issued")).toBe(true);
    expect(hash(new Map([["status", "active"], ["stages", new Map()]]))).toBe(createHash("sha256").update(canonicalJson(taskFacts(new Map([["status", "active"], ["stages", new Map()]])))).digest("hex"));
  });
  test("same id rejects idempotently new id supersedes and ordinary owner question preserves ballot", async () => {
    const f = fixture(); await issueBallotForSend(f.hub, f.state, [f.question], raw());
    const old = f.ts.get("pending_ballot"); const detail = readFileSync(join(f.hub.taskDir("T108"), "ballot-B108.md"), "utf8");
    expect((await issueBallotForSend(f.hub, f.state, [f.question], raw()))[1]).not.toBeNull();
    expect(f.ts.get("pending_ballot")).toBe(old); expect(readFileSync(join(f.hub.taskDir("T108"), "ballot-B108.md"), "utf8")).toBe(detail);
    expect((await issueBallotForSend(f.hub, f.state, [f.question], raw("B109")))[0]).not.toBeNull();
    expect((f.ts.get("pending_ballot") as Map<string, PyValue>).get("ballot_id")).toBe("B109");
    expect(events(f.hub).some(e => e.event === "ballot.superseded")).toBe(true);
    expect(existsSync(join(f.hub.taskDir("T108"), "ballot-B108.md"))).toBe(true);
    const plain = new Map(f.question); plain.set("摘要", "开放式问题");
    expect((await issueBallotForSend(f.hub, f.state, [plain], null))[0]).toEqual(plain);
    expect((f.ts.get("pending_ballot") as Map<string, PyValue>).get("ballot_id")).toBe("B109");
  });
});
''')


def test_single_hop_actions_deliver_without_coordinator_unread(tmp_path):
    """B6：真实 ownerSend 四动作、两种入口、零协调端待办与 owner_text。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { loads } from "@themis/base/pyjson";
import { cmdSend, ownerLetter } from "@themis/hub/commands";
import { HubError } from "@themis/hub/errors";
import { EXIT_USAGE, KERNEL } from "@themis/hub/constants";
import { parseLetter } from "@themis/hub/letters";
import { validateTombstone } from "@themis/hub/tombstone";
import { startTombstoneReset, type ExecDeps } from "@themis/hub/runexec";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function git(root: string, ...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
async function fixture(action: string, mode = "CARRY") {
  const root = mkdtempSync(join(tmpdir(), "t108-hop-")); roots.push(root); const hub = new Hub(root); hub.ensure();
  writeFileSync(join(root, "anchor.ts"), "const hopAnchor = 108;\n");
  mkdirSync(join(root, "tests"), { recursive: true }); writeFileSync(join(root, "tests", "locked.py"), "assert True\n");
  mkdirSync(join(root, ".agent", "plans"), { recursive: true });
  const original = [
    "# TASK: t108",
    "",
    "## Identity",
    "- plan_version: 1",
    "- repository: ThemisTally",
    "- base_sha: BASE",
    "- risk_level: low",
    "- authorized_actions: local_edit, local_test",
    "- integration_actions: local_branch, merge",
    "- executor: role:execution",
    "",
    "## Goal",
    "单跳恢复。",
    "",
    "## Non-goals",
    "- 不触碰范围外文件。",
    "",
    "## Repository facts",
    "- anchor.ts 存在。",
    "",
    "## Scope",
    "- allowed_modified_files:",
    "  - anchor.ts",
    "- allowed_new_files: 无",
    "- allowed_deleted_files: 无",
    "- forbidden_paths:",
    "  - tests/test_gate_t108_*.py",
    "  - tests/locked.py",
    "- dependency_changes: forbidden",
    "",
    "## Behavior contract",
    "- 保持单跳恢复语义。",
    "",
    "## Steps",
    "1. 按选票单跳恢复。",
    "",
    "## Setup",
    "- 无",
    "",
    "## Validation commands",
    "- G01（必要，基线应失败）：`python -m pytest tests/test_gate_t108_baseline.py -q` · cwd：仓库根 · 超时：600s · 期望退出码：0 · 输出须匹配：`\\d+ passed`",
    "",
    "## Definition of done",
    "- D01：完成单跳恢复；证据：G01；目的：验收闭环。",
    "",
    "## Stop conditions",
    "- 范围冲突时停止。",
    "",
    "## Budget",
    "- max_attempts_total: 5",
    "- max_wall_seconds_per_attempt: 1800",
    "- max_wall_seconds_total: 12000",
    "- cost_budget: tracking-only",
    "",
    "## Report back",
    "- 提交执行报告。",
    "",
    "## Forbidden",
    "- 不修改禁改路径。",
    "",
  ].join("\n");
  const md = join(root, ".agent", "plans", "t108.v1.md"); writeFileSync(md, original.replace("BASE", "0".repeat(40)));
  const js = join(root, ".agent", "plans", "t108.v1.json");
  git(root, "init", "-q"); git(root, "add", "."); git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  const sha = git(root, "rev-parse", "HEAD"); writeFileSync(md, original.replace("BASE", sha));
  writeFileSync(js, JSON.stringify({ task_id: "t108", plan_version: 1, base_sha: sha, budget: { max_attempts_total: 5, max_wall_seconds_per_attempt: 1800, max_wall_seconds_total: 12000 } }, null, 2));
  git(root, "add", "."); git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "contract"); const tip = git(root, "rev-parse", "HEAD");
  const run = join(root, ".agent", "runs", "t108", "attempt-001"); mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
  writeFileSync(join(run, "state.json"), JSON.stringify({ state: "REVISE" }));
  writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "failed", argv: ["bun", "run", "typecheck"] }] }));
  writeFileSync(join(run, "checks", "01", "item.log"), "真实失败：hopAnchor 类型不匹配\n");
  writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: [] })); writeFileSync(join(run, "candidate.patch"), "p\n");
  const stage = (status: string) => new Map<string, PyValue>([["status", status]]);
  const ts = new Map<string, PyValue>([
    ["task", "T108"], ["contract_task", "t108"], ["title", "ballot"], ["status", "blocked"], ["tier", "L2"], ["gate_post_mode", "contract_checks"], ["coordinator_rejections", 2n], ["base_head", sha],
    ["contract", new Map([["key", "t108.v1"], ["version", 1n], ["written_version", 1n], ["dispatched", true], ["validated", true]])],
    ["oracle", new Map([["sha", sha], ["files", ["tests/locked.py"]], ["locked", true]])],
    ["stages", new Map([["1-plan", stage("delivered")], ["2-contract", stage("delivered")], ["3-gate-pre", stage("paused")], ["5-exec", stage("failed")], ["6-gate-post", stage("failed")]])],
    ["exec", new Map([["run_dir", run], ["attempts_left", 3n], ["check_ok", false], ["gate_claim", true]])],
    ["external_facts", new Map([["pending", []], ["checked", []]])],
    ["jev", new Map()],
    ["audit_pre", new Map()], ["audit_post", new Map()], ["gate_post", new Map()], ["notes", []],
    ["rework_chain", [new Map([["from", "attempt-001"], ["commit", tip]])]],
  ]);
  const state = new Map<string, PyValue>([["tasks", new Map([["T108", ts]])]]); await hub.saveState(state);
  const ask = async (): Promise<string> => hub.deliver(new Map([["from", "womovie-c8"], ["to", "站主"], ["task-id", "T108"], ["in-reply-to", "none"], ["type", "提问"]]), new Map([["摘要", "请选择恢复动作"], ["提交", "无"], ["验证", "无"], ["偏离", "无"], ["需协调人决定", "待决定"], ["证据", "无"]]));
  const questionMsg = await ask();
  const target = action === "GRANT_BUDGET_AND_EXEC" ? "5-exec" : action === "OWNER_REWORK_STAGE" ? "3-gate-pre" : action === "STOP_TASK" ? "none" : "3-gate-pre";
  const extra = action === "GRANT_BUDGET_AND_EXEC" ? { extra_attempts: "1", exec_mode: mode } : { extra_attempts: "0", exec_mode: "NONE" };
  const option = (key: string) => ({ key, label: `选项 ${key}`, impact: "确定性恢复", action_kind: action, target_stage: target, mark_facts_checked: false, ...extra, action_note: "按仓库事实恢复" });
  const ballot = { schema_version: "themis.ballot.v1", ballot_id: "BHOP", task_id: "T108", question_summary: "选择单跳动作", verified_context: [{ file_path: "anchor.ts", verbatim_quote: "const hopAnchor = 108;", fact_note: "已核实" }], options: [option("A"), option("B")], recommended_key: "A" };
  const pending = new Map<string, PyValue>([["schema_version", "themis.pending-ballot.v1"], ["ballot_id", "BHOP"], ["task_id", "T108"], ["question_msg_id", questionMsg], ["issued_at", "2026-12-23T00:00:00Z"], ["ballot", loads(JSON.stringify(ballot))]]);
  ts.set("pending_ballot", pending); await hub.saveState(state);
  const owner = { task: "T108", kind: "回复", replyTo: questionMsg, rework: null, carry: null, factsChecked: false, decision: false, noDecision: false, meta: new Map(), fields: new Map() };
  return { root, hub, ts, state, md, run, sha, tip, ballot, pending, questionMsg, owner, ask, original };
}
const lines: string[] = [];
const out = { print: (text = "") => lines.push(text), printErr: (text = "") => lines.push(text) };
const stageWorker: Record<string, string> = { "3-gate-pre": "gate-sonnet", "5-exec": "exec-step" };
function events(hub: Hub): any[] { return existsSync(hub.ledger()) ? readFileSync(hub.ledger(), "utf8").trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []; }

describe("single hop owner actions", () => {
  test("CLI choice with file and first-line reply perform all four actions", async () => {
    for (const [action, mode] of [["CHECK_FACTS_AND_START", "NONE"], ["OWNER_REWORK_STAGE", "NONE"], ["GRANT_BUDGET_AND_EXEC", "CARRY"], ["STOP_TASK", "NONE"]]) {
      const f = await fixture(action, mode); lines.length = 0;
      const body = join(f.root, "reply.txt"); writeFileSync(body, "选 A\n站主补充说明\n");
      expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", file: body, choice: " a " }, out)).toBe(0);
      const live = f.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
      expect(live.has("pending_ballot")).toBe(false); expect(live.get("status")).toBe(action === "STOP_TASK" ? "stopped" : "active");
      expect(f.hub.unread("womovie-c8")).toHaveLength(0);
      if (action === "STOP_TASK") { expect(f.hub.unread("gate-sonnet")).toHaveLength(0); expect(f.hub.unread("exec-step")).toHaveLength(0); }
      else {
        const worker = stageWorker[f.ballot.options[0]!.target_stage]!; const letters = f.hub.unread(worker); expect(letters).toHaveLength(1);
        const [meta] = parseLetter(readFileSync(letters[0]!, "utf8")); expect(meta.get("from")).toBe(KERNEL); expect(meta.get("in-reply-to")).toBe(f.questionMsg);
        expect(meta.get("type")).toBe(action === "CHECK_FACTS_AND_START" ? "开工" : "返工");
        expect(readFileSync(join(f.hub.taskDir(meta.get("task-id")!), "brief.md"), "utf8")).toContain("BHOP");
        if (action === "OWNER_REWORK_STAGE") expect((((live.get("stages") as Map<string, PyValue>).get("3-gate-pre") as Map<string, PyValue>).get("owner_text") as Map<string, PyValue>).get("text")).toContain("站主补充说明");
        if (action === "GRANT_BUDGET_AND_EXEC") expect((live.get("contract") as Map<string, PyValue>).get("version")).toBe(2n);
      }
      expect(lines.join("\n")).toContain("选票 BHOP");
      const archive = join(f.hub.taskDir("T108"), "evidence", "ballot-BHOP-resolved.json");
      expect(existsSync(archive)).toBe(true); expect(JSON.parse(readFileSync(archive, "utf8")).reply_text ?? JSON.parse(readFileSync(archive, "utf8")).reply).toContain("站主补充说明");
      expect(events(f.hub).some(e => e.event === "ballot.resolved")).toBe(true);
    }
  });
  test("invalid choice preserves ballot and manual rework supersedes it", async () => {
    const f = await fixture("OWNER_REWORK_STAGE"); const before = readFileSync(f.hub.statePath(), "utf8");
    writeFileSync(join(f.root, "reply.txt"), "选 C\n");
    let error: any; try { await cmdSend({ repo: f.root, task: "T108", type: "回复", file: join(f.root, "reply.txt") }, out); } catch (caught) { error = caught; }
    expect(error).toBeInstanceOf(HubError); expect(error.code).toBe(EXIT_USAGE); expect(error.message).toContain("BHOP");
    expect(readFileSync(f.hub.statePath(), "utf8")).toBe(before); expect(f.hub.unread("womovie-c8")).toHaveLength(0);
    expect((f.hub.loadState().tasks().get("T108") as Map<string, PyValue>).has("pending_ballot")).toBe(true);
    const body = join(f.root, "reply.txt"); writeFileSync(body, "站主手工返工\n");
    expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", file: body, rework: "3-gate-pre" }, out)).toBe(0);
    expect((f.hub.loadState().tasks().get("T108") as Map<string, PyValue>).has("pending_ballot")).toBe(false);
    expect(f.hub.unread("womovie-c8")).toHaveLength(1); expect(events(f.hub).some(e => e.event === "ballot.superseded_by_manual")).toBe(true);
  });
  test("dry run has zero writes and ORACLE_RESET prepares a valid pending tombstone", async () => {
    const f = await fixture("GRANT_BUDGET_AND_EXEC", "ORACLE_RESET"); const before = readFileSync(f.hub.statePath(), "utf8");
    const { ownerSend } = await import("@themis/hub/commands");
    const owner = ownerLetter({ repo: f.root, task: "T108", type: "回复", reply_to: f.questionMsg }, "选 A\n");
    const preview = await ownerSend(f.hub, owner, { dryRun: true });
    expect(preview.msg).toBeNull(); expect(readFileSync(f.hub.statePath(), "utf8")).toBe(before);
    expect(f.hub.unread("womovie-c8")).toHaveLength(0); expect(f.hub.unread("exec-step")).toHaveLength(0);
    const sent = await ownerSend(f.hub, owner);
    expect(sent.msg).toBeNull();
    const live = f.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
    const pending = live.get("pending_tombstone") as Map<string, PyValue>;
    expect(pending).toBeInstanceOf(Map); expect(pending.get("strategy")).toBe("ORACLE_RESET_WITH_TOMBSTONE");
    const [record, reason] = validateTombstone({ repo: f.root }, live, "5-exec", pending);
    expect(reason).toBeNull(); expect(record).not.toBeNull(); expect(events(f.hub).some(e => e.event === "exec.tombstone_reset")).toBe(false);
    const deps: ExecDeps = { ...(await import("@themis/hub/runexec")).REAL_EXEC_DEPS, revalidateContract: async () => [] };
    expect(await startTombstoneReset(f.hub, live, deps)).toBeNull();
    expect(live.has("pending_tombstone")).toBe(false); expect(events(f.hub).some(e => e.event === "exec.tombstone_reset")).toBe(true);
  });
  test("free reply and mismatched replyTo preserve old routing semantics", async () => {
    const free = await fixture("OWNER_REWORK_STAGE"); const body = join(free.root, "reply.txt"); writeFileSync(body, "回复：请协调人评估，暂不选择\n");
    expect(await cmdSend({ repo: free.root, task: "T108", type: "回复", file: body }, out)).toBe(0);
    const live = free.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
    expect(live.has("pending_ballot")).toBe(false); expect(free.hub.unread("womovie-c8")).toHaveLength(1);
    expect(events(free.hub).some(e => e.event === "ballot.superseded_by_free_reply")).toBe(true);
    const other = await fixture("OWNER_REWORK_STAGE"); const another = await other.ask(); writeFileSync(body, "选 A\n");
    expect(await cmdSend({ repo: other.root, task: "T108", type: "回复", file: body, reply_to: another }, out)).toBe(0);
    const kept = other.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
    expect((kept.get("pending_ballot") as Map<string, PyValue>).get("ballot_id")).toBe("BHOP");
    expect(other.hub.unread("womovie-c8")).toHaveLength(1);
  });
  test("choice without file auto-generates body and CLI keeps legacy usage errors", async () => {
    const f = await fixture("OWNER_REWORK_STAGE"); lines.length = 0;
    expect(await cmdSend({ repo: f.root, task: "T108", type: "回复", choice: "A" }, out)).toBe(0);
    const live = f.hub.loadState().tasks().get("T108") as Map<string, PyValue>;
    expect(live.has("pending_ballot")).toBe(false); expect(f.hub.unread("womovie-c8")).toHaveLength(0);
    const letter = parseLetter(readFileSync(f.hub.unread("gate-sonnet")[0]!, "utf8"));
    expect(letter[1].get("摘要")).toContain("BHOP");
    let missing: any; try { await cmdSend({ repo: f.root, task: "T108", type: "回复" }, out); } catch (caught) { missing = caught; }
    expect(missing).toBeInstanceOf(HubError);
    const stop = await fixture("STOP_TASK"); const stopBody = join(stop.root, "stop.txt"); writeFileSync(stopBody, "停止\n");
    let conflict: any; try { await cmdSend({ repo: stop.root, task: "T108", type: "回复", file: stopBody, choice: "A", rework: "5-exec" }, out); } catch (caught) { conflict = caught; }
    expect(conflict).toBeInstanceOf(HubError);
  });
});
''')

