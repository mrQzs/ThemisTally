"""T106 黑盒基准：墓志铭原文反查、断链重置与首轮直退。

模块级只用标准库；目标模块均在各用例内部的 Bun 探针里导入。基线没有
tombstone.ts，故新能力应在运行时断言失败，而不是在 pytest 收集阶段失败。
静态协议用例由 positive.patch 单独证明其正向可达。
"""

import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
SCHEMA_REL = "scripts/hub/schemas/coordinator.json"
HUB_PACKAGE_REL = "ts/packages/hub/package.json"
DEADLOCK = "最近两轮 attempt 产出了完全相同的补丁且失败检查毫无变化，模型已陷入确定性死锁：请给 contract-glm 返工细化步骤，或给站主发提问"
KEEP_GATE = "失败检查未严格单调递减或出现了回归震荡，禁止继续沿用污染的 rework_chain，请改用 ORACLE_RESET_WITH_TOMBSTONE 断链重置，或给站主发提问止损"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def coordinator_output_spec():
    """读取实际导出的 coordinator 字符串，不扫描文件末尾的孤立注释。"""
    source = read_rel("ts/packages/hub/src/constants.ts")
    match = re.search(r'\bcoordinator:\s*("(?:[^"\\]|\\.)*")', source)
    assert match, "OUTPUT_SPECS.coordinator 缺少字符串值"
    return json.loads(match.group(1))


def run_bun_probe(tmp_path, source):
    """执行 bun:test 风格探针；让缺失新模块表现为断言失败而非 pytest 收集失败。"""
    source = source.replace(
        'import { afterEach, describe, expect, test } from "bun:test";',
        'import { expect } from "bun:test";\n'
        'const cases: Array<[string, () => void | Promise<void>]> = [];\n'
        'const cleanups: Array<() => void> = [];\n'
        'function test(name: string, fn: () => void | Promise<void>) { cases.push([name, fn]); }\n'
        'function describe(_name: string, fn: () => void) { fn(); }\n'
        'function afterEach(fn: () => void) { ((globalThis as any).__t106Cleanups ??= []).push(fn); }',
    )
    source += '''
let failed = false;
(globalThis as any).__t106Cleanups ??= [];
for (const [name, fn] of cases) {
  try { await fn(); console.log("PASS", name); }
  catch (error) { failed = true; console.error("FAIL", name, error); }
  finally { for (const cleanup of ((globalThis as any).__t106Cleanups ?? []).splice(0)) cleanup(); }
}
if (failed || cases.length === 0) process.exit(1);
'''
    import subprocess
    result = subprocess.run(
        ["bun", "--eval", source], cwd=TS, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=240,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_static_protocol_contract(tmp_path):
    """D03/D06：协议子集、导出与协调端说明；positive.patch 实现合同写死片段。"""
    schema = json.loads(read_rel(SCHEMA_REL))
    assert schema["required"] == ["letters", "state"]
    assert schema["additionalProperties"] is False
    assert "tombstone" in schema["properties"], "T106 协议尚未新增可选 tombstone"
    tombstone = schema["properties"]["tombstone"]
    assert tombstone["type"] == "object"
    assert tombstone["additionalProperties"] is False
    assert tombstone["required"] == [
        "schema_version", "task_id", "strategy", "falsified_approaches", "overlooked_repo_anchors",
    ]
    props = tombstone["properties"]
    assert props["schema_version"]["const"] == "themis.tombstone.v1"
    assert props["strategy"]["enum"] == ["ORACLE_RESET_WITH_TOMBSTONE", "KEEP_REWORK_CHAIN"]
    assert props["falsified_approaches"]["items"]["required"] == [
        "attempt", "what_was_tried", "failed_check_id", "evidence_quote",
    ]
    assert props["overlooked_repo_anchors"]["items"]["required"] == [
        "file_path", "anchor_quote", "relevance_hint",
    ]
    keywords = {
        "type", "properties", "required", "additionalProperties", "enum", "const",
        "items", "minLength", "maxLength", "pattern", "description",
    }
    def check_keywords(node):
        assert isinstance(node, dict)
        assert set(node) <= keywords, set(node) - keywords
        for name, value in node.get("properties", {}).items():
            check_keywords(value)
        if "items" in node:
            check_keywords(node["items"])
    check_keywords(tombstone)
    exports = json.loads(read_rel(HUB_PACKAGE_REL))["exports"]
    assert exports["./tombstone"] == "./src/tombstone.ts"
    assert "draft/tombstone.json" in read_rel("scripts/hub/coordinator.md")


def test_static_coordinator_output_spec_carries_protocol():
    """D06：导出的协调端字符串本体含协议，而不是仅在文件中追加说明。"""
    spec = coordinator_output_spec()
    assert "draft/tombstone.json" in spec
    assert "ORACLE_RESET_WITH_TOMBSTONE" in spec
    assert "KEEP_REWORK_CHAIN" in spec


def test_coordinator_output_spec_reaches_runtime_prompt(tmp_path):
    """D06：协调端运行时输出说明必须包含墓志铭协议，而非孤立文件注释。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { outputSpec } from "@themis/hub/prompt";

describe("coordinator runtime protocol", () => {
  test("actual coordinator output specification includes tombstone input", () => {
    const root = mkdtempSync(join(tmpdir(), "t106-output-spec-"));
    try {
      const hub = new Hub(root); hub.ensure();
      const ts = new Map([["task", "T106"], ["contract_task", "t106"], ["stages", new Map()]]);
      const runtime = outputSpec("coordinator");
      expect(runtime).toContain("draft/tombstone.json");
      expect(runtime).toContain("ORACLE_RESET_WITH_TOMBSTONE");
      expect(runtime).toContain("KEEP_REWORK_CHAIN");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
''')


def test_transitional_tombstone_module_exists():
    """后续 T106 执行端创建 tombstone.ts 后本过渡断言应退役。"""
    assert (REPO_ROOT / "ts/packages/hub/src/tombstone.ts").is_file(), "T106 尚未实现墓志铭模块"


def test_patch_snapshot_and_convergence(tmp_path):
    """D01/D07：真实历史快照的归一化、版本过滤、回归和失败权重。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "t106-converge-")); roots.push(root);
  const runs = join(root, ".agent", "runs", "t106");
  const contract = new Map<string, PyValue>([["version", 2n], ["written_version", 2n]]);
  const ts = new Map<string, PyValue>([["task", "T106"], ["contract_task", "t106"], ["contract", contract], ["audit_post", new Map()]]);
  return { root, runs, ts };
}
function putAttempt(runs: string, name: string, results: any[], options: { version?: number; scope?: number; patch?: string; state?: string } = {}) {
  const dir = join(runs, name); mkdirSync(join(dir, "checks", "01"), { recursive: true });
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ plan_version: options.version ?? 2 }));
  writeFileSync(join(dir, "state.json"), JSON.stringify({ state: options.state ?? "REVISE" }));
  writeFileSync(join(dir, "checks", "01", "checks.json"), JSON.stringify({ results }));
  writeFileSync(join(dir, "scope.json"), JSON.stringify({ violations: Array(options.scope ?? 0).fill({ path: "x" }) }));
  writeFileSync(join(dir, "candidate.patch"), options.patch ?? "same patch\n");
  return dir;
}
const item = (id: string, status?: string) => ({ id, argv: ["pytest", "tests/test_gate_t106_baseline.py", "-q"], ...(status === undefined ? {} : { status }) });

describe("tombstone evidence", () => {
  test("normalized hashes ignore only temporary headers and empty variants", async () => {
    const mod = await import("@themis/hub/tombstone");
    expect(typeof mod.normalizedPatchSha256).toBe("function");
    const a = "diff --git a/x b/x\r\nindex 111..222 100644\r\n--- a/x\r\n+++ b/x\r\n@@ -1 +1 @@\r\n-old\r\n+new\r\n";
    const b = "diff --git a/x b/x\nindex aaa..bbb 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new";
    expect(mod.normalizedPatchSha256(a)).toBe(mod.normalizedPatchSha256(b));
    expect(mod.normalizedPatchSha256(a)).toBe(createHash("sha256").update("--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new").digest("hex"));
    expect(mod.normalizedPatchSha256(a.replace("+new", "+other"))).not.toBe(mod.normalizedPatchSha256(a));
    for (const empty of ["", "  \r\n\t", "diff --git a/x b/x\nindex 1..2 100644\n"]) expect(mod.normalizedPatchSha256(empty)).toBe("EMPTY");
  });
  test("attempt snapshot records logs, missing status and pure scope violations", async () => {
    const mod = await import("@themis/hub/tombstone");
    const f = fixture();
    const dir = putAttempt(f.runs, "attempt-001", [item("G01", "passed"), item("V01", "failed"), item("V02")], { scope: 2 });
    writeFileSync(join(dir, "checks", "01", "item.log"), "real failure text\n");
    const snap = mod.attemptCheckSnapshot(dir);
    expect([...snap.passedIds]).toEqual(["G01"]);
    expect([...snap.failedIds].sort()).toEqual(["V01", "V02"]);
    expect(snap.scopeViolationCount).toBe(2);
    expect(snap.failedChecks).toHaveLength(2);
    for (const check of snap.failedChecks) {
      expect(check.argv).toEqual(["pytest", "tests/test_gate_t106_baseline.py", "-q"]);
      expect(check.logPath.endsWith(join("checks", "01", "item.log"))).toBe(true);
      expect(check.logText).toBe("real failure text\n");
    }
    expect(mod.attemptCheckSnapshot(join(f.runs, "attempt-404")).failedIds.size).toBe(0);
  });
  test("version and verified-attempt filtering, deadlock, regression and audit origin", async () => {
    const mod = await import("@themis/hub/tombstone");
    const f = fixture();
    putAttempt(f.runs, "attempt-001", [item("G01", "passed"), item("V01", "failed")], { version: 1 });
    putAttempt(f.runs, "attempt-002", [item("G01", "passed"), item("V01", "failed")]);
    putAttempt(f.runs, "attempt-003", []);
    putAttempt(f.runs, "attempt-004", [item("G01", "failed"), item("V01", "passed")]);
    putAttempt(f.runs, "attempt-005", [item("G01", "failed"), item("V01", "failed")], { scope: 1 });
    putAttempt(f.runs, "attempt-006", [], { state: "IN_PROGRESS" });
    putAttempt(f.runs, "attempt-007", [], { state: "ABANDONED" });
    const result = mod.analyzeExecConvergence({ repo: f.root }, f.ts);
    expect(result.failedCheckAttempts).toBe(3);
    expect(result.identicalToPrevious).toBe(false);
    expect(result.hasRegression).toBe(true);
    expect(result.regressedCheckIds).toEqual(["V01"]);
    expect(result.strictlyDecreasingFailures).toBe(false);
    expect(result.lastFailureOrigin).toBe("check");
    const deadlock = fixture();
    putAttempt(deadlock.runs, "attempt-001", [item("G01", "failed")], { patch: "diff --git a/x b/x\nindex 1..2 100644\n+same\n" });
    putAttempt(deadlock.runs, "attempt-002", [item("G01", "failed")], { patch: "diff --git a/x b/x\nindex 3..4 100644\n+same\n" });
    const same = mod.analyzeExecConvergence({ repo: deadlock.root }, deadlock.ts);
    expect(same.failedCheckAttempts).toBe(2);
    expect(same.identicalToPrevious).toBe(true);
    expect(same.hasRegression).toBe(false);
    expect(same.strictlyDecreasingFailures).toBe(false);
    const decreasing = fixture();
    putAttempt(decreasing.runs, "attempt-001", [item("G01", "failed"), item("V01", "failed")], { scope: 1 });
    putAttempt(decreasing.runs, "attempt-002", [item("G01", "passed"), item("V01", "failed")]);
    const better = mod.analyzeExecConvergence({ repo: decreasing.root }, decreasing.ts);
    expect(better.hasRegression).toBe(false);
    expect(better.strictlyDecreasingFailures).toBe(true);
    const audit = fixture();
    putAttempt(audit.runs, "attempt-001", [item("G01", "passed")]);
    (audit.ts.get("audit_post") as Map<string, PyValue>).set("verdict", "返工");
    (audit.ts.get("audit_post") as Map<string, PyValue>).set("target", ["5-exec"]);
    expect(mod.analyzeExecConvergence({ repo: audit.root }, audit.ts).lastFailureOrigin).toBe("audit_post");
    expect(mod.analyzeExecConvergence({ repo: join(f.root, "missing") }, f.ts)).toEqual({ failedCheckAttempts: 0, identicalToPrevious: false, hasRegression: false, regressedCheckIds: [], strictlyDecreasingFailures: false, lastFailureOrigin: "none" });
  });
});
''')


def test_tombstone_validation_and_guard(tmp_path):
    """D02/D04/D06：反查真实日志与干净基线、结构门槛及零进展/强制墓志铭。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { validateTombstone, analyzeExecConvergence } from "@themis/hub/tombstone";
import { guard, routineMoves } from "@themis/hub/taskstate";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function git(root: string, ...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "t106-validate-")); roots.push(root);
  mkdirSync(join(root, "tests"), { recursive: true });
  writeFileSync(join(root, "tests", "test_gate_t106_baseline.py"), "# lock\nassert True\n");
  writeFileSync(join(root, "anchor.ts"), "line one\nconst usefulAnchor = 42;\nline three\n");
  git(root, "init", "-q"); git(root, "add", ".");
  git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  const sha = git(root, "rev-parse", "HEAD");
  const run = join(root, ".agent", "runs", "t106", "attempt-001");
  mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "failed", argv: ["bun", "run", "typecheck"] }] }));
  writeFileSync(join(run, "checks", "01", "item.log"), "compile failed: usefulAnchor has no declared type\n");
  writeFileSync(join(run, "candidate.patch"), "same\n");
  writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
  writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: [] }));
  mkdirSync(join(root, ".agent", "mailbox", "tasks", "T106-2-contract"), { recursive: true });
  writeFileSync(join(root, ".agent", "mailbox", "tasks", "T106-2-contract", "report.md"), "## 结果\n合同结构校验失败：锚点未核实\n");
  const stage = (status: string) => new Map<string, PyValue>([["status", status]]);
  const ts = new Map<string, PyValue>([
    ["task", "T106"], ["contract_task", "t106"], ["status", "active"], ["tier", "L2"], ["base_head", sha],
    ["contract", new Map([["version", 1n], ["written_version", 1n]])],
    ["oracle", new Map([["sha", sha], ["files", ["tests/test_gate_t106_baseline.py"]]])],
    ["exec", new Map([["run_dir", run], ["check_ok", false], ["attempts_left", 3n], ["status", "FAILED"]])],
    ["stages", new Map([["1-plan", stage("delivered")], ["2-contract", stage("failed")], ["5-exec", stage("failed")]])],
    ["audit_post", new Map()], ["notes", []],
  ]);
  const raw = () => new Map<string, PyValue>([
    ["schema_version", "themis.tombstone.v1"], ["task_id", "T106"], ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
    ["falsified_approaches", [new Map([["attempt", "attempt-001"], ["what_was_tried", "先假定类型可从调用处推断"], ["failed_check_id", "V01"], ["evidence_quote", "usefulAnchor has no declared type"]])]],
    ["overlooked_repo_anchors", [new Map([["file_path", "anchor.ts"], ["anchor_quote", "const usefulAnchor = 42;"], ["relevance_hint", "类型必须沿此锚点保留"]])]],
  ]);
  return { root, run, ts, raw, sha };
}
const meta = () => new Map<string, PyValue>([["type", "返工"], ["to", "exec-step"], ["task-id", "T106-5-exec"]]);

describe("validation and guard", () => {
  test("real failure log and clean blob anchor yield exact original line numbers", async () => {
    const f = fixture();
    const [record, reason] = validateTombstone({ repo: f.root }, f.ts, "5-exec", f.raw());
    expect(reason).toBeNull();
    expect(record).not.toBeNull();
    expect(record!.get("task_id")).toBe("T106");
    const anchors = record!.get("overlooked_repo_anchors") as Map<string, PyValue>[];
    expect(anchors[0]!.get("start_line")).toBe(2);
    expect(anchors[0]!.get("end_line")).toBe(2);
    const badLog = f.raw();
    ((badLog.get("falsified_approaches") as Map<string, PyValue>[])[0]!).set("evidence_quote", "status says failed but no original quote");
    const [, why] = validateTombstone({ repo: f.root }, f.ts, "5-exec", badLog);
    expect(why).toContain("evidence_quote");
    const badAnchor = f.raw();
    ((badAnchor.get("overlooked_repo_anchors") as Map<string, PyValue>[])[0]!).set("anchor_quote", "symbol invented by coordinator");
    expect(validateTombstone({ repo: f.root }, f.ts, "5-exec", badAnchor)[1]).toContain("anchor_quote");
    const wrongBase = new Map(f.ts); wrongBase.set("oracle", new Map([["sha", "0".repeat(40)], ["files", []]]));
    expect(validateTombstone({ repo: f.root }, wrongBase, "5-exec", f.raw())[1]).toContain("file_path");
  });
  test("structure, code fences, track A corpus and KEEP hard gate reject without throwing", async () => {
    const f = fixture();
    const bads: Array<(r: Map<string, PyValue>) => void> = [
      r => r.set("schema_version", "themis.tombstone.v2"), r => r.set("task_id", "T106-5-exec"),
      r => r.set("extra", "not allowed"),
      r => r.set("falsified_approaches", Array(5).fill((r.get("falsified_approaches") as PyValue[])[0])),
      r => ((r.get("falsified_approaches") as Map<string, PyValue>[])[0]!).set("start_line", 2),
      r => ((r.get("falsified_approaches") as Map<string, PyValue>[])[0]!).set("what_was_tried", "```ts\nconst x = 1;\n```"),
      r => ((r.get("falsified_approaches") as Map<string, PyValue>[])[0]!).set("failed_check_id", "UNKNOWN"),
    ];
    for (const mutate of bads) { const raw = f.raw(); mutate(raw); const [record, reason] = validateTombstone({ repo: f.root }, f.ts, "5-exec", raw); expect(record).toBeNull(); expect(typeof reason).toBe("string"); expect(reason!.length).toBeGreaterThan(0); }
    const trackA = f.raw();
    ((trackA.get("falsified_approaches") as Map<string, PyValue>[])[0]!).set("evidence_quote", "合同结构校验失败：锚点未核实");
    expect(validateTombstone({ repo: f.root }, f.ts, "2-contract", trackA)[0]).not.toBeNull();
    const executionOnly = f.raw();
    expect(validateTombstone({ repo: f.root }, f.ts, "2-contract", executionOnly)[1]).toContain("evidence_quote");
    const keep = f.raw(); keep.set("strategy", "KEEP_REWORK_CHAIN"); keep.set("keep_chain_reason", "失败数严格下降");
    const [, gate] = validateTombstone({ repo: f.root }, f.ts, "5-exec", keep);
    expect(gate).toContain("失败检查未严格单调递减或出现了回归震荡，禁止继续沿用污染的 rework_chain，请改用 ORACLE_RESET_WITH_TOMBSTONE 断链重置，或给站主发提问止损");
    const [, trackGate] = validateTombstone({ repo: f.root }, f.ts, "2-contract", keep);
    expect(trackGate).toContain("KEEP_REWORK_CHAIN"); expect(trackGate).toContain("ORACLE_RESET_WITH_TOMBSTONE");
    const scope = f.raw(); writeFileSync(join(f.run, "scope.json"), JSON.stringify({ violations: [{ path: "forbidden.txt", reason: "越界写入" }] }));
    const fa = (scope.get("falsified_approaches") as Map<string, PyValue>[])[0]!; fa.set("failed_check_id", "SCOPE"); fa.set("evidence_quote", "forbidden.txt");
    expect(validateTombstone({ repo: f.root }, f.ts, "5-exec", scope)[0]).not.toBeNull();
    const audit = f.raw(); f.ts.set("audit_history", [new Map([["blockers", "审核原文锚点未核实"]])]);
    const af = (audit.get("falsified_approaches") as Map<string, PyValue>[])[0]!; af.set("failed_check_id", "AUDIT"); af.set("evidence_quote", "审核原文锚点未核实");
    expect(validateTombstone({ repo: f.root }, f.ts, "5-exec", audit)[0]).not.toBeNull();
  });
  test("guard deadlock and required tombstone are opt-in and repo aware", async () => {
    const f = fixture();
    expect(guard(f.ts, meta())).toBeNull(); // 首次失败无回归不强制
    const dir = join(f.run, "..", "attempt-002"); mkdirSync(join(dir, "checks", "01"), { recursive: true });
    for (const run of [f.run, dir]) {
      writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "failed", argv: ["bun", "run", "typecheck"] }] }));
      writeFileSync(join(run, "checks", "01", "item.log"), "compile failed: usefulAnchor has no declared type\n");
      writeFileSync(join(run, "candidate.patch"), "same\n");
      writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
    }
    const withoutRepo = guard(f.ts, meta()); expect(withoutRepo).toBeNull();
    const missing = guard(f.ts, meta(), { repo: f.root });
    expect(missing).toContain("draft/tombstone.json");
    expect(missing).toContain("ORACLE_RESET_WITH_TOMBSTONE"); expect(missing).toContain("KEEP_REWORK_CHAIN");
    expect(guard(f.ts, meta(), { repo: f.root, tombstone: f.raw() })).toContain("最近两轮 attempt 产出了完全相同的补丁且失败检查毫无变化，模型已陷入确定性死锁：请给 contract-glm 返工细化步骤，或给站主发提问");
    (f.ts.get("exec") as Map<string, PyValue>).set("run_dir", join(f.root, "unparseable"));
    expect(guard(f.ts, meta(), { repo: f.root })).toContain("draft/tombstone.json");
    (f.ts.get("exec") as Map<string, PyValue>).set("run_dir", f.run);
    f.ts.set("owner_rework", new Map([["suffix", "5-exec"]]));
    expect(guard(f.ts, meta(), { repo: f.root })).toBeNull();
  });
});
''')


def test_routine_first_failure_matrix(tmp_path):
    """D07：首轮六个条件同时满足才直退，门禁/预算/异常保守唤醒。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { routineMoves } from "@themis/hub/taskstate";
import { renderLetter } from "@themis/hub/letters";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function fixture(results: any[], scope = 0) {
  const root = mkdtempSync(join(tmpdir(), "t106-routine-")); roots.push(root);
  const run = join(root, ".agent", "runs", "t106", "attempt-001");
  mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
  writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results }));
  writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: Array(scope).fill({ path: "bad" }) }));
  writeFileSync(join(run, "candidate.patch"), "patch\n");
  const ts = new Map<string, PyValue>([
    ["task", "T106"], ["tier", "L2"], ["contract_task", "t106"],
    ["contract", new Map([["version", 1n], ["written_version", 1n]])], ["audit_post", new Map()],
    ["oracle", new Map([["files", ["tests/test_gate_t106_baseline.py"]]])],
    ["exec", new Map([["run_dir", run], ["attempts_left", 2n], ["status", "FAILED"], ["scope_violations", BigInt(scope)]])],
  ]);
  return { root, run, ts };
}
function letter() { return renderLetter(new Map([["msg-id", "m1"], ["from", "exec-step"], ["to", "womovie-c8"], ["task-id", "T106-5-exec"], ["type", "交付"]]), new Map([["需协调人决定", "无"], ["内核核验", "检查未通过"], ["摘要", "失败"]])); }
const check = (id: string, argv: string[]) => ({ id, argv, status: "failed" });
function wake(ts?: PyDict, text = letter()) { const [moves, reason] = routineMoves([text], ts); expect(reason).toBe("执行端的检查没过：原始失败还没人分诊，交协调人（错一次就是一个 attempt）"); expect(moves).toEqual([]); }

describe("first failed attempt routing", () => {
  test("pure scope and non-gate failed checks route directly", () => {
    const f = fixture([], 1); const [moves, reason] = routineMoves([letter()], f.ts);
    expect(reason).toBeNull(); expect(moves).toHaveLength(1); expect(moves[0]!.get("type")).toBe("返工"); expect(moves[0]!.get("suffix")).toBe("5-exec");
    const g = fixture([check("V01", ["bun", "run", "typecheck"])]);
    expect(routineMoves([letter()], g.ts)[0][0]!.get("type")).toBe("返工");
  });
  test("gate dispute, timeout, budget, flags, conflicts, second failure and missing history wake", () => {
    for (const argv of [["python", "-m", "pytest", "tests/test_gate_t106_baseline.py", "-q"], ["python", "-m", "pytest", "tests/test_gate_t106_whitebox.py"]]) { const f = fixture([check("G01", argv)]); wake(f.ts); }
    const second = fixture([check("V01", ["bun", "run", "typecheck"])]); const run2 = join(second.run, "..", "attempt-002"); mkdirSync(join(run2, "checks", "01"), { recursive: true }); writeFileSync(join(run2, "meta.json"), JSON.stringify({ plan_version: 1 })); writeFileSync(join(run2, "checks", "01", "checks.json"), JSON.stringify({ results: [check("V01", ["bun", "run", "typecheck"])] })); writeFileSync(join(run2, "scope.json"), "{\"violations\":[]}"); writeFileSync(join(run2, "candidate.patch"), "patch\n"); wake(second.ts);
    for (const [key, value] of [["status", "TIMEOUT"], ["attempts_left", 0n], ["attempts_left", undefined], ["gate_claim", true], ["stalled", true], ["collect_failed", true], ["conflicts", 1n]] as Array<[string, PyValue | undefined]>) { const f = fixture([], 1); const exec = f.ts.get("exec") as Map<string, PyValue>; if (value === undefined) exec.delete(key); else exec.set(key, value); wake(f.ts); }
    const empty = fixture([]); wake(empty.ts);
    const old = fixture([], 1); (old.ts.get("exec") as Map<string, PyValue>).delete("run_dir"); wake(old.ts);
    wake(undefined);
  });
});
''')


def test_draft_and_static_entry_protocol(tmp_path):
    """D03：readDraftDeliverable 与 Broker 对缺文件/合法/畸形输入的实际行为。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { readDraftDeliverable } from "@themis/hub/turn";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function fixture(raw?: string) { const root = mkdtempSync(join(tmpdir(), "t106-draft-")); roots.push(root); writeFileSync(join(root, "coordinator-letters.json"), "[]"); writeFileSync(join(root, "state.md"), "state"); if (raw !== undefined) writeFileSync(join(root, "tombstone.json"), raw); return root; }
function record(strategy = "ORACLE_RESET_WITH_TOMBSTONE") { return { schema_version: "themis.tombstone.v1", task_id: "T106", strategy, falsified_approaches: [{ attempt: "attempt-001", what_was_tried: "尝试一条路径", failed_check_id: "V01", evidence_quote: "真实失败原文" }], overlooked_repo_anchors: [] }; }

describe("optional draft input", () => {
  test("missing and valid object preserve old inputs", () => {
    for (const raw of [undefined, JSON.stringify(record())]) { const root = fixture(raw); const out = readDraftDeliverable("dispatcher", root, "{}", root) as Map<string, PyValue>; expect(out.get("letters")).toEqual([]); expect(out.get("state")).toBe("state"); expect(out.has("tombstone")).toBe(raw !== undefined); }
  });
  test("blank malformed arrays scalars and null return null", () => {
    for (const raw of ["  ", "{bad", "[]", "null", "42", '"text"']) expect(readDraftDeliverable("dispatcher", fixture(raw), "{}", "")).toBeNull();
  });
});
''')


def test_broker_rpc_tombstone_matrix(tmp_path):
    """D03：真实 Broker/ControlDb/ticket 两段式，不替换角色 Schema 或实现。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initFileAttributes } from "@themis/base/native";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { canonicalJson } from "@themis/base/jcs";
import type { V2LaunchManifest } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import type { PeerIdentity } from "@themis/broker/ipc";
import { issueLaunchTicket } from "@themis/broker/ticket";
import { utcNow } from "@themis/base/clock";
await initFileAttributes();
const REPO_ROOT = resolve(process.cwd(), "..");
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
async function deliver(raw?: string) {
  const dir = mkdtempSync(join(tmpdir(), "t106-rpc-")); roots.push(dir);
  for (const name of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, name), { recursive: true });
  writeFileSync(join(dir, "draft", "coordinator-letters.json"), "[]");
  writeFileSync(join(dir, "draft", "state.md"), "state");
  if (raw !== undefined) writeFileSync(join(dir, "draft", "tombstone.json"), raw);
  const controlDb = ControlDb.open(join(dir, ".agent", "control.db"));
  try {
    const attemptId = `att_${randomUUID()}`; const taskId = "task_t106_disp"; const kernelEpoch = "epoch_t106";
    const manifest: V2LaunchManifest = {
      schema_version: "2.0", launch_id: `lch_${randomUUID()}`, project_id: "proj_t106", task_id: taskId, attempt_id: attemptId,
      worker_name: "womovie-c8", role: "dispatcher", attempt_purpose: "COORDINATE", session_id: `sess_${taskId}`,
      phase: "EXECUTE", stage_revision: 1, state_version: 2, kernel_epoch: kernelEpoch, fence: 1, config_revision: 1,
      policy_sha256: sha256Prefixed("policy"), prompt_artifact_id: "art_prompt", context_artifact_ids: [], source_manifest_sha256: sha256Prefixed("sources"),
      role_tools: [...V2_TOOLS], read_roots: ["src", "build", "tmp", "draft"], write_rules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
      deny_rules: [], backend_profile: "TOOLS_ONLY", provider_ref: "loopback-sse", model_id: "loopback-v1", requested_thinking_level: "off",
      degradation_policy: "reject", limits: { timeout_ms: 60_000, command_timeout_ms: 10_000, memory_limit_bytes: 512 * 1024 * 1024, pids_limit: 32,
        max_tool_calls: 64, max_inference_calls: 16, log_limit_bytes: 1024 * 1024, total_log_limit_bytes: 4 * 1024 * 1024,
        context_budget_tokens: 32_000, output_budget_tokens: 4_096 }, inbox_msg_ids: [], carry_source: null, runner_profiles: {},
    };
    const manifestSha = sha256Prefixed(canonicalJson(manifest)); const now = utcNow();
    controlDb.db.prepare(`INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, ?, 'EXECUTE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`).run(taskId, manifest.project_id, manifest.policy_sha256, now, now);
    controlDb.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'dispatcher', ?)").run(manifest.session_id, taskId, now);
    controlDb.db.prepare(`INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_disp', 'dispatcher', 'EXECUTE', 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`).run(attemptId, taskId, manifest.session_id, kernelEpoch, Math.floor(performance.now() + 60_000), manifestSha, sha256Prefixed("ws0"), now);
    const ticket = issueLaunchTicket(controlDb, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });
    const adjudicator = new BrokerAdjudicator({ controlDb, repoRoot: dir, kernelEpoch, hubSchemasDir: HUB_SCHEMAS_DIR });
    adjudicator.registerAttempt({ manifest, launchManifestSha256: manifestSha, roots: { src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft: join(dir, "draft") }, turnDeadlineMonoMs: Math.floor(performance.now() + 60_000), requireRoleSchemaValidation: true });
    const peer: PeerIdentity = { clientPid: process.pid, processStartId: "t106-broker-test" };
    await adjudicator.handleRpc("worker.bootstrap", { ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t106-broker-test", launch_manifest_sha256: manifestSha }, peer);
    return await adjudicator.handleRpc("worker.tool", { attempt_id: attemptId, kernel_epoch: kernelEpoch, fence: 1, call_id: "call_mail_1", accepted_response_id: "resp_1", call_index: 0, operation_key: `op_${randomUUID()}`, tool: "mail_send", arguments: { to: "exec-step", in_reply_to: null, kind: "HANDOFF", disposition: "HANDOFF", summary: "T106 protocol", verification: "无", deviation: "无", decision_needed: "无", evidence_ids: [], candidate_manifest_sha256: null, commit_oid: null } }, peer);
  } finally { controlDb.close(); }
}
function record(strategy = "ORACLE_RESET_WITH_TOMBSTONE") { return { schema_version: "themis.tombstone.v1", task_id: "T106", strategy, falsified_approaches: [{ attempt: "attempt-001", what_was_tried: "尝试一条路径", failed_check_id: "V01", evidence_quote: "真实失败原文" }], overlooked_repo_anchors: [] }; }
function errorText(response: any): string { return JSON.stringify(response); }

describe("real broker optional tombstone", () => {
  test("missing and valid are accepted; malformed variants fail recoverably with path", async () => {
    for (const raw of [undefined, JSON.stringify(record())]) { const response = await deliver(raw); expect(response.result.error).toBeNull(); }
    const variants = ["  ", "{bad", "[]", "null", "42", JSON.stringify({ ...record(), extra: true }), JSON.stringify(record("KEEP_EVERYTHING")), JSON.stringify({ ...record(), schema_version: "themis.tombstone.v2" })];
    for (const raw of variants) { const response = await deliver(raw); const text = errorText(response); expect(text).toContain("draft/tombstone.json"); expect(response.result.error).toBeTruthy(); }
  });
});
''')


def test_start_tombstone_reset_and_keep_consumption(tmp_path):
    """D05/D06：断链取证、Scope 原样还原、校验成功才消费 pending。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { REAL_EXEC_DEPS, startRework, type ExecDeps } from "@themis/hub/runexec";
import { normativeContractSha256 } from "@themis/hub/normative";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function git(root: string, ...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "t106-reset-")); roots.push(root);
  const hub = new Hub(root); hub.ensure();
  mkdirSync(join(root, "tests"), { recursive: true }); writeFileSync(join(root, "tests", "test_gate_t106_baseline.py"), "assert True\n");
  mkdirSync(join(root, "source.ts"), { recursive: true }); writeFileSync(join(root, "source.ts", "value.ts"), "export const value = 1;\n");
  git(root, "init", "-q"); git(root, "add", "."); git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  const sha = git(root, "rev-parse", "HEAD");
  writeFileSync(join(root, "source.ts", "value.ts"), "export const value = 2;\n");
  git(root, "add", "."); git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "contaminated");
  const tip = git(root, "rev-parse", "HEAD");
  const original = "# TASK: t106\n\n## Identity\n- plan_version: 1\n- base_sha: `" + sha + "`\n- repository: ThemisTally\n\n## Goal\n实现断链重置。\n\n## Scope\n- allowed_modified_files:\n  - source.ts/value.ts\n- forbidden_paths:\n  - tests/**\n";
  mkdirSync(join(root, ".agent", "plans"), { recursive: true }); const md = join(root, ".agent", "plans", "t106.md"); writeFileSync(md, original);
  const before = normativeContractSha256(original);
  const polluted = original + "\n## Rework（返工，内核追加）\n不要从头重写\n上一轮的改动已经在工作目录里\n\n### 子节\n保留这里是不对的\n\n## Retry（重派第 2 次，内核追加）\n旧重试\n\n## Tombstone（旧）\n旧墓志铭\n\n## Gate Compat\n保留兼容\n";
  writeFileSync(md, polluted);
  const run = join(root, ".agent", "runs", "t106", "attempt-001"); mkdirSync(run, { recursive: true }); writeFileSync(join(run, "state.json"), "{\"state\":\"NEEDS_REVIEW\"}");
  const stage = new Map<string, PyValue>([["status", "failed"]]);
  const ts = new Map<string, PyValue>([
    ["task", "T106"], ["contract_task", "t106"], ["title", "tombstone"], ["tier", "L2"], ["status", "active"], ["base_head", sha],
    ["contract", new Map([["key", "t106"], ["version", 1n], ["written_version", 1n], ["dispatched", false]])],
    ["oracle", new Map([["sha", sha], ["files", ["tests/test_gate_t106_baseline.py"]], ["locked", true]])],
    ["exec", new Map([["run_dir", run]])], ["stages", new Map([["5-exec", stage]])], ["audit_post", new Map()], ["gate_post", new Map()], ["jev", new Map()],
    ["rework_chain", [new Map([["from", "attempt-000"], ["commit", tip]])]],
  ]);
  const tombstone = new Map<string, PyValue>([["strategy", "ORACLE_RESET_WITH_TOMBSTONE"], ["falsified_approaches", []], ["overlooked_repo_anchors", []], ["evidence_path", ".agent/mailbox/tasks/T106/evidence/tombstone-example.json"]]);
  ts.set("pending_tombstone", tombstone);
  return { root, hub, ts, md, run, sha, tip, original, before, tombstone };
}
const deps = (revalidate: () => Promise<string[]> = async () => []): ExecDeps => ({ ...REAL_EXEC_DEPS, runPd: async (hub: Hub, args: string[]) => args[0] === "verdict" ? [0, ""] : [0, "commit=" + execFileSync("git", ["rev-parse", "HEAD"], { cwd: hub.repo, encoding: "utf8" }).trim()], revalidateContract: async () => revalidate() });

describe("tombstone reset", () => {
  test("archives tip restores scope and fingerprint then consumes pending", async () => {
    const mod = await import("@themis/hub/runexec"); expect(typeof mod.startTombstoneReset).toBe("function"); const f = fixture();
    expect(await mod.startTombstoneReset(f.hub, f.ts, deps())).toBeNull();
    const text = readFileSync(f.md, "utf8");
    expect(text).toContain("## Tombstone（负空间墓志铭，内核校验注入）");
    expect(text).toContain(f.sha);
    expect(text).toContain("refs/themis/abandoned/t106/attempt-001");
    expect(text).not.toContain("不要从头重写"); expect(text).not.toContain("上一轮的改动已经在工作目录里");
    expect(text).toContain("## Gate Compat"); expect(text).toContain("  - tests/**");
    expect(normativeContractSha256(text)).toBe(f.before);
    expect(f.ts.has("pending_tombstone")).toBe(false); expect(f.ts.has("rework_chain")).toBe(false);
    expect((f.ts.get("rework_chain_superseded") as PyValue[])).toHaveLength(1);
    expect((f.ts.get("contract") as Map<string, PyValue>).get("base_sha")).toBe(f.sha);
    expect(git(f.root, "rev-parse", "refs/themis/abandoned/t106/attempt-001")).toBe(f.tip);
    const events = readFileSync(f.hub.ledger(), "utf8"); expect(events).toContain("exec.tombstone_reset");
  });
  test("missing original, update-ref failure and revalidate failure keep pending and old chain", async () => {
    const mod = await import("@themis/hub/runexec");
    const missing = fixture(); rmSync(missing.md);
    expect(await mod.startTombstoneReset(missing.hub, missing.ts, deps())).not.toBeNull();
    expect(missing.ts.has("pending_tombstone")).toBe(true); expect(missing.ts.has("rework_chain")).toBe(true);
    const badRef = fixture(); ((badRef.ts.get("rework_chain") as Map<string, PyValue>[])[0]!).set("commit", "0".repeat(40));
    expect(await mod.startTombstoneReset(badRef.hub, badRef.ts, deps())).not.toBeNull();
    expect(badRef.ts.has("pending_tombstone")).toBe(true); expect(badRef.ts.has("rework_chain")).toBe(true);
    const badContract = fixture(); badContract.ts.set("pending_gate_adjudication", new Map());
    const reason = await mod.startTombstoneReset(badContract.hub, badContract.ts, deps(async () => ["contract deliberately invalid"]));
    expect(reason).toContain("contract deliberately invalid");
    expect(badContract.ts.has("pending_tombstone")).toBe(true); expect(badContract.ts.has("pending_gate_adjudication")).toBe(true); expect(badContract.ts.has("rework_chain")).toBe(true);
  });
  test("KEEP summary is appended and consumed only after revalidate success", async () => {
    const f = fixture(); const chain = f.ts.get("rework_chain") as PyValue[]; chain[0]!.set("commit", f.sha);
    f.ts.set("pending_tombstone", new Map<string, PyValue>([["strategy", "KEEP_REWORK_CHAIN"], ["falsified_approaches", [new Map([["attempt", "attempt-001"], ["failed_check_id", "V01"], ["what_was_tried", "错误假设类型可推断"], ["evidence_quote", "真实失败"]])]], ["overlooked_repo_anchors", [new Map([["file_path", "source.ts/value.ts"], ["start_line", 1], ["end_line", 1], ["anchor_quote", "export const value = 1;"], ["relevance_hint", "保持导出"]])]]]));
    const good = deps();
    expect(await startRework(f.hub, f.ts, f.run, "failed", good)).toBeNull();
    const text = readFileSync(f.md, "utf8");
    expect(text).toContain("## Rework"); expect(text).toContain("KEEP_REWORK_CHAIN");
    expect(text).toContain("错误假设类型可推断"); expect(text).toContain("source.ts/value.ts:L1-L1");
    expect(f.ts.has("pending_tombstone")).toBe(false);
    const bad = fixture(); (bad.ts.get("rework_chain") as PyValue[])[0]!.set("commit", bad.sha); bad.ts.set("pending_tombstone", new Map([["strategy", "KEEP_REWORK_CHAIN"]]));
    expect(await startRework(bad.hub, bad.ts, bad.run, "failed", deps(async () => ["cannot validate"]))).toContain("cannot validate");
    expect(bad.ts.has("pending_tombstone")).toBe(true);
  });
});
''')


def test_engine_tombstone_delivery_zero_side_effects(tmp_path):
    """D04：投信前反查、归档暂存；任一拒收无业务副作用。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { Engine } from "@themis/hub/engine";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function git(root: string, ...args: string[]) { return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim(); }
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "t106-engine-")); roots.push(root);
  const hub = new Hub(root); hub.ensure();
  mkdirSync(join(root, "tests"), { recursive: true }); writeFileSync(join(root, "tests", "test_gate_t106_baseline.py"), "assert True\n");
  writeFileSync(join(root, "anchor.ts"), "first\nconst mustRead = 7;\nthird\n");
  git(root, "init", "-q"); git(root, "add", "."); git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "base");
  const sha = git(root, "rev-parse", "HEAD");
  mkdirSync(join(root, ".agent", "mailbox", "tasks", "T106-2-contract"), { recursive: true }); writeFileSync(join(root, ".agent", "mailbox", "tasks", "T106-2-contract", "report.md"), "真实报告：合同引用缺失\n");
  mkdirSync(join(root, ".agent", "plans"), { recursive: true }); writeFileSync(join(root, ".agent", "plans", "t106.md"), "# TASK: t106\n\n## Identity\n- plan_version: 1\n- base_sha: `" + sha + "`\n- repository: ThemisTally\n\n## Goal\nGoal text.\n\n## Scope\n- forbidden_paths:\n  - tests/**\n");
  const run = join(root, ".agent", "runs", "t106", "attempt-001"); mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
  writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", argv: ["bun", "run", "typecheck"], status: "failed" }] }));
  writeFileSync(join(run, "checks", "01", "item.log"), "真实编译错误：mustRead 未定义\n");
  writeFileSync(join(run, "scope.json"), "{\"violations\":[]}"); writeFileSync(join(run, "candidate.patch"), "p\n");
  const stages = new Map<string, PyValue>([["1-plan", new Map([["status", "delivered"]])], ["2-contract", new Map([["status", "failed"]])], ["5-exec", new Map([["status", "failed"]])]]);
  const ts = new Map<string, PyValue>([["task", "T106"], ["contract_task", "t106"], ["status", "active"], ["tier", "L2"], ["base_head", sha], ["contract", new Map([["key", "t106"], ["version", 1n], ["written_version", 1n]])], ["oracle", new Map([["sha", sha], ["files", ["tests/test_gate_t106_baseline.py"]]])], ["stages", stages], ["exec", new Map([["run_dir", run], ["attempts_left", 3n], ["check_ok", false]])], ["audit_post", new Map()], ["notes", []]]);
  const state = new Map<string, PyValue>([["tasks", new Map([["T106", ts]])]]);
  const letter = (suffix: string, to: string) => new Map<string, PyValue>([["to", to], ["type", "返工"], ["task_id", `T106-${suffix}`], ["in_reply_to", "none"], ["摘要", "按真实证据返工"], ["提交", "无"], ["验证", "已核对"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"], ["brief", "请按墓志铭避开已证伪路径。"]]);
  const raw = () => new Map<string, PyValue>([["schema_version", "themis.tombstone.v1"], ["task_id", "T106"], ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"], ["falsified_approaches", [new Map([["attempt", "attempt-001"], ["what_was_tried", "猜测符号位置"], ["failed_check_id", "V01"], ["evidence_quote", "mustRead 未定义"]])]], ["overlooked_repo_anchors", [new Map([["file_path", "anchor.ts"], ["anchor_quote", "const mustRead = 7;"], ["relevance_hint", "先读此定义"]])]]]);
  return { root, hub, ts, state, letter, raw };
}
function events(hub: Hub): any[] { return existsSync(hub.ledger()) ? readFileSync(hub.ledger(), "utf8").split(/\r?\n/).filter(Boolean).map(x => JSON.parse(x)) : []; }

describe("coordinator tombstone delivery", () => {
  test("invalid quote leaves state evidence stage reworks and mailbox untouched", async () => {
    const f = fixture(); const engine = new Engine(f.hub); await f.hub.saveState(f.state);
    const before = JSON.stringify([...f.ts]); const evidence = join(f.hub.taskDir("T106"), "evidence"); const stateBefore = readFileSync(f.hub.statePath(), "utf8");
    const letter = f.letter("5-exec", "exec-step"); const raw = f.raw(); ((raw.get("falsified_approaches") as Map<string, PyValue>[])[0]!).set("evidence_quote", "完全虚构的失败"); letter.set("tombstone", raw);
    const reason = await engine.deliverCoordinatorLetter(f.state, letter);
    expect(reason).not.toBeNull(); expect(reason).toContain("墓志铭核验失败"); expect(reason).toContain("evidence_quote");
    expect(JSON.stringify([...f.ts])).toBe(before); expect(existsSync(evidence)).toBe(false); expect(readFileSync(f.hub.statePath(), "utf8")).toBe(stateBefore);
    expect((f.ts.get("stages") as Map<string, PyValue>).get("5-exec")!.get("status")).toBe("failed");
    expect(events(f.hub).filter(e => e.event === "letter.rejected")).toHaveLength(1);
  });
  test("valid record archives once per target and schedules pending or stage tombstone", async () => {
    for (const [suffix, to] of [["5-exec", "exec-step"], ["2-contract", "contract-glm"], ["2-contract", "contract-glm"]]) {
      const f = fixture(); const engine = new Engine(f.hub); const letter = f.letter(suffix, to);
      const raw = f.raw();
      if (suffix !== "5-exec") ((raw.get("falsified_approaches") as Map<string, PyValue>[])[0]!).set("evidence_quote", "真实报告：合同引用缺失");
      letter.set("tombstone", raw);
      expect(await engine.deliverCoordinatorLetter(f.state, letter)).toBeNull();
      const target = suffix === "5-exec" ? f.ts.get("pending_tombstone") as Map<string, PyValue> : ((f.ts.get("stages") as Map<string, PyValue>).get(suffix)!.get("tombstone") as Map<string, PyValue>);
      expect(target).toBeInstanceOf(Map); const path = target.get("evidence_path") as string;
      expect(path).toMatch(/^\.agent\/mailbox\/tasks\/T106\/evidence\/tombstone-.*\.json$/);
      const archived = JSON.parse(readFileSync(join(f.root, path), "utf8")); expect(archived.task_id).toBe("T106"); expect(archived.overlooked_repo_anchors[0].start_line).toBe(2); expect(archived.overlooked_repo_anchors[0].end_line).toBe(2);
      expect(events(f.hub).some(e => e.event === "exec.tombstone_scheduled" && e.target === suffix)).toBe(true);
    }
  });
  test("owner or report letters ignore tombstone rather than rejecting or scheduling", async () => {
    const f = fixture(); const engine = new Engine(f.hub);
    const owner = f.letter("5-exec", "womovie-c8"); owner.set("to", "owner"); owner.set("type", "提问"); owner.set("tombstone", new Map([["invalid", true]]));
    expect(await engine.deliverCoordinatorLetter(f.state, owner)).toBeNull();
    expect(f.ts.has("pending_tombstone")).toBe(false);
    const report = f.letter("5-exec", "exec-step"); report.set("type", "汇报"); report.set("tombstone", new Map([["invalid", true]]));
    expect(await engine.deliverCoordinatorLetter(f.state, report)).not.toBeNull(); // 工人不能收汇报；但原因不是墓志铭核验
    expect(events(f.hub).some(e => String(e.reason).includes("墓志铭"))).toBe(false);
  });
});
''')


def test_clean_reboot_and_coordinator_analysis_prompts(tmp_path):
    """D06：Clean Reboot 才注入轨道 A 墓志铭；协调端只在检查失败时看客观摘要。"""
    run_bun_probe(tmp_path, r'''
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
await initFileAttributes();
import { Hub } from "@themis/hub/mailbox";
import { turnPrompt } from "@themis/hub/prompt";
import { STAGE_ORDER } from "@themis/hub/constants";
import { renderLetter } from "@themis/hub/letters";
const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "t106-prompt-")); roots.push(root); const hub = new Hub(root); hub.ensure();
  const run = join(root, ".agent", "runs", "t106", "attempt-001"); mkdirSync(join(run, "checks", "01"), { recursive: true });
  writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
  writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", argv: ["bun", "run", "typecheck"], status: "failed" }] }));
  writeFileSync(join(run, "checks", "01", "item.log"), "真实失败原文\n"); writeFileSync(join(run, "scope.json"), "{\"violations\":[]}"); writeFileSync(join(run, "candidate.patch"), "p\n");
  const stages = new Map<string, PyValue>(); for (const suffix of STAGE_ORDER) stages.set(suffix, new Map([["status", suffix === "2-contract" ? "failed" : "delivered"]]));
  const ts = new Map<string, PyValue>([["task", "T106"], ["contract_task", "t106"], ["title", "prompt"], ["tier", "L2"], ["contract", new Map([["version", 1n], ["written_version", 1n]])], ["base_head", "0".repeat(40)], ["oracle", new Map([["files", []]])], ["audit_post", new Map()], ["notes", []], ["gate_post", new Map()], ["audit_pre", new Map()], ["audit_post", new Map()], ["reworks", new Map([["2-contract", 2n]])], ["exec", new Map([["run_dir", run], ["check_ok", false]])], ["stages", stages]]);
  return { root, hub, ts, run };
}
const tombstone = () => new Map<string, PyValue>([["strategy", "ORACLE_RESET_WITH_TOMBSTONE"], ["falsified_approaches", [new Map([["attempt", "attempt-001"], ["failed_check_id", "CONTRACT"], ["what_was_tried", "假设无需恢复原版范围"], ["evidence_quote", "真实报告范围缺失"]])]], ["overlooked_repo_anchors", [new Map([["file_path", "anchor.ts"], ["start_line", 9], ["end_line", 10], ["relevance_hint", "恢复前读基线锚点"], ["anchor_quote", "anchor text"]])]]]);
const reworkLetter = renderLetter(new Map([["msg-id", "m1"], ["from", "womovie-c8"], ["to", "contract-glm"], ["task-id", "T106-2-contract"], ["type", "返工"]]), new Map([["摘要", "返工"]]));

describe("prompt injection", () => {
  test("clean reboot keeps old lines and adds record facts; normal turn does not", () => {
    const f = fixture(); (f.ts.get("stages") as Map<string, PyValue>).get("2-contract")!.set("tombstone", tombstone());
    const clean = turnPrompt(f.hub, f.ts, "contract-glm", "T106-2-contract", [reworkLetter], f.root, null, null, null, null, null, true);
    expect(clean).toContain("## 干净重启（Clean Reboot，内核注入）");
    expect(clean).toContain("请忽略先前失败尝试中的错误假设与局部修补路径");
    expect(clean).toContain("假设无需恢复原版范围"); expect(clean).toContain("anchor.ts:L9-L10"); expect(clean).toContain("恢复前读基线锚点");
    const normal = turnPrompt(f.hub, f.ts, "contract-glm", "T106-2-contract", [reworkLetter], f.root, null, null, null, null, null, false);
    expect(normal).not.toContain("假设无需恢复原版范围");
  });
  test("coordinator summary appears only for check_ok false with run_dir", () => {
    const f = fixture(); const prompt = turnPrompt(f.hub, f.ts, "womovie-c8", "T106", [], f.root);
    expect(prompt).toContain("执行端收敛分析");
    expect(prompt).toContain("failedCheckAttempts"); expect(prompt).toContain("identicalToPrevious"); expect(prompt).toContain("regressedCheckIds"); expect(prompt).toContain("strictlyDecreasingFailures"); expect(prompt).toContain("lastFailureOrigin"); expect(prompt).toContain("draft/tombstone.json");
    expect(prompt).toContain("KEEP_REWORK_CHAIN"); expect(prompt).toContain("ORACLE_RESET_WITH_TOMBSTONE");
    (f.ts.get("exec") as Map<string, PyValue>).set("check_ok", true);
    expect(turnPrompt(f.hub, f.ts, "womovie-c8", "T106", [], f.root)).not.toContain("执行端收敛分析");
  });
});
''')
