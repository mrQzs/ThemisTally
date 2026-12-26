"""T114 黑盒基准：Validation commands 静态防呆与测试计数单调性。

新模块只在 Bun 探针内导入；基线缺少模块时动态用例允许短路，
静态用例核对合同冻结的公开面、接线与提示词；集成用例调用真实
contractRequirements / acceptGatePre / finishExec / startRetry / startRework。
"""

import json
import re
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
PACKAGE = TS / "packages/hub/package.json"
WORKER = REPO_ROOT / "scripts/hub/worker.md"
GUARDS = TS / "packages/hub/src/check-guards.ts"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def bun_probe(body, timeout=180):
    return run_bun_probe(body, cwd=str(TS), timeout=timeout)


MODULE_IMPORT = r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { PyDict, PyValue } from "@themis/base/pyjson";
const {
  staticCheckCommandProblems,
  parseTestRunnerCounts,
  collectBaselinePassCounts,
  verifyFreshCheckTestCounts,
} = await import("./packages/hub/src/check-guards.ts");
const roots: string[] = [];
function temp() { const p = mkdtempSync(join(tmpdir(), "t114-")); roots.push(p); return p; }
function put(root: string, rel: string, text: string) {
  const p = join(root, ...rel.split("/")); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text);
}
function py(v: any): any {
  if (v instanceof Map) return v;
  if (Array.isArray(v)) return v.map(py);
  if (v !== null && typeof v === "object") return new Map(Object.entries(v).map(([k, x]) => [k, py(x)]));
  return v;
}
function plain(v: any): any {
  if (v instanceof Map) return Object.fromEntries([...v.entries()].map(([k, x]) => [k, plain(x)]));
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === "bigint") return Number(v);
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}
function check(id: string, extra: any = {}) { return py({ id, argv: ["python", "-m", "pytest", "tests/test_x.py", "-q"], required: true, ...extra }); }
function writeRound(root: string, n: string, results: any[], logs: Record<string, string>, prefix = "checks") {
  const dir = join(root, prefix, n); mkdirSync(dir, { recursive: true });
  for (const [id, text] of Object.entries(logs)) writeFileSync(join(dir, `${id}.log`), text);
  writeFileSync(join(dir, "checks.json"), JSON.stringify({ results }));
}
'''

INTEGRATION_IMPORT = r'''
const { Hub } = await import("./packages/hub/src/mailbox.ts");
const { contractRequirements } = await import("./packages/hub/src/contract.ts");
const { acceptGatePre, REAL_DEPS } = await import("./packages/hub/src/accept.ts");
const { finishExec, startRetry, startRework, REAL_EXEC_DEPS } = await import("./packages/hub/src/runexec.ts");
function fixture() {
  const root = temp();
  for (const args of [["init", "-q"], ["config", "user.email", "t114@example.invalid"], ["config", "user.name", "t114"]])
    execFileSync("git", args, {cwd: root, stdio: "pipe"});
  put(root, "pkg/existing.py", "MARKER = 1\n");
  put(root, "tests/conftest.py", "import sys\nsys.path.insert(0, " + JSON.stringify(join(root, "scripts/hub")) + ")\n");
  execFileSync("git", ["add", "pkg/existing.py", "tests/conftest.py"], {cwd: root, stdio: "pipe"});
  execFileSync("git", ["commit", "-q", "-m", "base"], {cwd: root, stdio: "pipe"});
  const base = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
  const hub = new Hub(root); hub.ensure();
  const gate = join(root, "gate-ws");
  execFileSync("git", ["worktree", "add", "-q", "--detach", gate, base], {cwd: root, stdio: "pipe"});
  const contract = new Map([
    ["version", 1n], ["key", "t114.v1"], ["dispatched", false],
  ]);
  const ts = new Map<string, any>([
    ["task", "T114"], ["contract_task", "t114"], ["base_head", base], ["contract", contract],
    ["workspaces", new Map([["gate", new Map([["path", gate]])]])],
  ]);
  put(root, ".agent/plans/t114.v1.md", `# TASK: t114\n\n## Identity\n- plan_version: 1\n- base_sha: ${base}\n`);
  put(root, "scripts/hub/gate_probe.py", readFileSync(process.cwd() + "/../scripts/hub/gate_probe.py", "utf8"));
  return {root, hub, gate, ts, base};
}
function contractJson(f: any, checks: any[]) {
  return {task_id: "t114", plan_version: 1, base_sha: f.base,
    scope: {allowed_new_files: [], forbidden_paths: ["tests/test_gate_t114_baseline.py"]}, checks};
}
function putContract(f: any, data: any) { put(f.root, ".agent/plans/t114.v1.json", JSON.stringify(plain(data))); }
function baselineDeps(f: any) {
  const dir = join(f.root, ".agent/runs/t114/baseline/01");
  mkdirSync(dir, {recursive: true});
  writeFileSync(join(dir, "G01.log"), "FAILED tests/test_gate_t114_baseline.py::test_dynamic_x - AssertionError: target missing\n1 failed in 0.01s\n");
  writeFileSync(join(dir, "checks.json"), JSON.stringify({results: [{id: "G01", argv: ["python", "-m", "pytest", "tests/test_gate_t114_baseline.py", "-q"], status: "failed", exit_code: 1, log: "01/G01.log"}]}));
  return {...REAL_DEPS, revalidateContract: async () => [], runPd: async (_hub: Hub, args: string[]) => args[0] === "baseline" ? [0, `基线检查记录：${join(dir, "checks.json")}\n`] : [0, ""]};
}
function putGateFixture(f: any) {
  put(f.gate, "tests/test_gate_t114_baseline.py", "def test_dynamic_x():\n    assert False\n");
}
async function accepts(f: any, data: any, deps = baselineDeps(f)) {
  putContract(f, data);
  return await acceptGatePre(f.hub, f.ts, f.gate, deps, null);
}
'''


def test_static_public_surface_export_and_guard_import():
    """D01/D05：冻结五个公开符号、包导出与 contractRequirements 接线。"""
    assert GUARDS.is_file(), "C3 check-guards 模块尚未实现"
    text = GUARDS.read_text(encoding="utf-8")
    assert 'export interface TestRunCounts' in text
    for runner in ('"pytest"', '"bun"', '"vitest"', '"node"'):
        assert runner in text
    signatures = (
        r'export\s+function\s+staticCheckCommandProblems\(contractJson:\s*PyValue\):\s*string\[\]',
        r'export\s+function\s+parseTestRunnerCounts\(argv:\s*readonly\s+string\[\],\s*logText:\s*string\):\s*TestRunCounts\s*\|\s*null',
        r'export\s+function\s+collectBaselinePassCounts\(contractJson:\s*PyValue,\s*baselineChecksJsonPath:\s*string\):\s*PyDict',
        r'export\s+function\s+verifyFreshCheckTestCounts\(runDir:\s*string,\s*contractJson:\s*PyValue,\s*baselineCounts:\s*PyValue\):\s*string\[\]',
    )
    for pattern in signatures:
        assert re.search(pattern, text), pattern
    exports = json.loads(PACKAGE.read_text(encoding="utf-8"))["exports"]
    assert exports.get("./check-guards") == "./src/check-guards.ts"
    for name in ("./fanout", "./navigation", "./contract", "./accept", "./runexec"):
        assert name in exports
    contract = read_rel("ts/packages/hub/src/contract.ts")
    assert re.search(r'import\s*\{\s*staticCheckCommandProblems\s*\}\s*from\s*["\'][^"\']*check-guards\.ts["\']', contract)
    assert re.search(r'problems\.push\(\s*\.\.\.staticCheckCommandProblems\(\s*data\s*\)\s*\)', contract)
    assert "child_process" not in text


def test_static_worker_c3_reminder_and_legacy_tokens():
    """D05/B7：contract 角色块含 C3 九令牌并保留旧协议令牌。"""
    block = WORKER.read_text(encoding="utf-8").split("<!-- 角色:contract -->", 1)[1].split("<!-- /角色 -->", 1)[0]
    for token in ("Validation commands", "output_must_match", r"[1-9]\d* pass", r"[1-9]\d* passed", "0 用例空跑", "check-guards", "baseline_test_counts", "count_monotonicity_problems", "skip"):
        assert token in block, token
    for token in ("public_surface", "exact_signature", "draft/contract-meta.json", "## Repo navigation", "fanout_waivers", "PRESERVE_MUTATION_SPEC_ANCHORS", "AUTO-MUT-"):
        assert token in block, token


def test_dynamic_static_command_problems():
    """D01/B2：路径设备名、空跑匹配与孤儿测试由真实公开函数判定。"""
    bun_probe(MODULE_IMPORT + r'''
try {
  assert.deepEqual(staticCheckCommandProblems(null), []);
  const bad = staticCheckCommandProblems(py({setup: [{id: "S", argv: ["pytest", "$HOME/x"], cwd: "C:\\Users\\a"}], checks: [
    check("R", {argv: ["python", "-m", "pytest", "data/nul", "-q"], output_must_match: ["\\d+ pass"]}),
    check("B", {output_must_match: ["(", "["]}),
  ]}));
  assert.ok(bad.some((x: string) => x.includes("S") && x.includes("宿主机")));
  assert.ok(bad.some((x: string) => x.includes("R") && x.includes("保留设备名")));
  assert.ok(bad.some((x: string) => x.includes("R") && x.includes("过于宽泛")));
  assert.ok(bad.some((x: string) => x.includes("B") && x.includes("无法编译")));
  for (const token of ["nul", "aux", "com1", "lpt9", "nul.txt", "data/nul", "C:\\tmp\\con"]) {
    assert.ok(staticCheckCommandProblems(py({checks: [check("D", {argv: ["pytest", token]})]})).some((x: string) => x.includes("保留设备名")), token);
  }
  for (const token of ["/home/bob", "/Users/alice/project", "$HOME/x", "%USERPROFILE%\\x", "%APPDATA%\\x", "%LOCALAPPDATA%\\x"]) {
    assert.ok(staticCheckCommandProblems(py({checks: [check("H", {argv: ["pytest", token]})]})).some((x: string) => x.includes("宿主机")), token);
  }
  for (const token of ["/dev/null", "console.test.ts", "null", "config", "tsconfig.json", "com10", "lpt10"]) {
    assert.deepEqual(staticCheckCommandProblems(py({checks: [check("D", {argv: ["pytest", token]})]})), [], token);
  }
  const patterns = ["[1-9]\\d* passed", "[1-9]\\d* pass", "(?s)(?=.*[1-9]\\d* pass)(?=.*\\b0 fail\\b)"];
  for (const p of patterns) assert.deepEqual(staticCheckCommandProblems(py({checks: [check("P", {output_must_match: [p]})]})), [], p);
  const orphan = "ts/packages/hub/test/orphan.test.ts";
  const scope = {allowed_new_files: [orphan]};
  assert.ok(staticCheckCommandProblems(py({scope, checks: [check("O", {argv: ["bun", "run", "typecheck"]})]})).some((x: string) => x.includes(orphan)));
  assert.deepEqual(staticCheckCommandProblems(py({scope, checks: [check("O", {cwd: "ts", argv: ["bun", "test", "--max-concurrency", "4", "--timeout", "30000", "packages/hub/test"]})]})), []);
  assert.ok(staticCheckCommandProblems(py({scope, checks: [check("O", {argv: ["bun", "test"], required: false})]})).some((x: string) => x.includes(orphan)));
  assert.deepEqual(staticCheckCommandProblems(py({scope, checks: [check("O", {cwd: "ts", argv: ["bun", "run", "test"]})]})), []);
  const pyOrphan = "tests/test_guard_x.py";
  const pyScope = {allowed_new_files: [pyOrphan]};
  assert.equal(staticCheckCommandProblems(py({scope: pyScope, checks: [check("P", {cwd: "tests", argv: ["python", "-m", "pytest", "-q"]})]})).length, 0);
  assert.equal(staticCheckCommandProblems(py({scope: pyScope, checks: [check("P", {argv: ["python", "-m", "pytest", "tests/test_guard_x.py::test_a", "-q"]})]})).length, 0);
  assert.ok(staticCheckCommandProblems(py({scope: pyScope, checks: [check("P", {argv: ["python", "-m", "pytest", "-k", "tests/test_guard_x.py", "-q"]})]})).some((x: string) => x.includes(pyOrphan)));
} finally { for (const p of roots.splice(0)) rmSync(p, {recursive: true, force: true}); }
''')


def test_dynamic_baseline_and_fresh_count_locks():
    """D03/D04/B4–B5：双日志路径、数值最新轮次、L1/L2 与安全跳过。"""
    bun_probe(MODULE_IMPORT + r'''
try {
  const root = temp();
  const contract = py({checks: [check("R", {expect_on_base: "pass"})]});
  writeRound(root, "01", [{id: "R", argv: ["pytest"], status: "passed", log: "01/R.log"}], {"R": "42 passed, 1 skipped in 1s"}, "baseline");
  writeFileSync(join(root, "baseline", "01", "R.log"), "42 passed, 1 skipped in 1s");
  const basePath = join(root, "baseline", "01", "checks.json");
  const base = collectBaselinePassCounts(contract, basePath);
  assert.ok(base instanceof Map, "collectBaselinePassCounts 必须返回 Map");
  const baseEntry = base.get("R");
  assert.ok(baseEntry instanceof Map, "R01 基线条目必须是 Map");
  assert.equal(baseEntry.get("passed"), 42n);
  assert.equal(baseEntry.get("skipped"), 1n);
  assert.equal(collectBaselinePassCounts(contract, join(root, "missing.json")).size, 0);
  const baseline42 = new Map([["R", new Map([["passed", 42n], ["skipped", 0n]])]]);
  const round = () => [{id: "R", argv: ["pytest"], status: "passed", log: "01/R.log"}];
  const logs = (passed: number, skipped: number) => ({R: `${passed} passed, ${skipped} skipped in 1s`});
  for (const [n, passed, skipped] of [["01", 41, 0], ["02", 42, 1]] as const) {
    writeRound(root, n, round(), logs(passed, skipped));
    const problems = verifyFreshCheckTestCounts(root, contract, baseline42);
    assert.ok(problems.some((x: string) => x.includes("回归检查 R") && x.includes("基线 passed=42, skipped=0") && x.includes(`当前候选 passed=${passed}, skipped=${skipped}`)));
  }
  writeRound(root, "03", round(), logs(45, 0));
  assert.deepEqual(verifyFreshCheckTestCounts(root, contract, baseline42), []);
  writeRound(root, "09", round(), logs(45, 0));
  writeRound(root, "10", round(), {R: "collected 0 items"});
  const zero = verifyFreshCheckTestCounts(root, contract, baseline42);
  assert.ok(zero.some((x: string) => x.includes("检查 R") && x.includes("实际通过用例数为 0")));
  assert.ok(zero.some((x: string) => x.includes("回归检查 R")));
  rmSync(join(root, "checks", "10", "R.log"));
  assert.deepEqual(verifyFreshCheckTestCounts(root, contract, baseline42), []);
  assert.deepEqual(verifyFreshCheckTestCounts(join(root, "missing"), contract, baseline42), []);
  const twin = temp();
  put(twin, "baseline/01/checks.json", JSON.stringify({results: [{id: "R", argv: ["pytest"], status: "passed", log: "R.log"}]}));
  put(twin, "baseline/01/R.log", "42 passed in 1s");
  const twinEntry = collectBaselinePassCounts(contract, join(twin, "baseline/01/checks.json")).get("R");
  assert.ok(twinEntry instanceof Map, "同级日志回退必须返回 Map 条目");
  assert.equal(twinEntry.get("passed"), 42n);
  const safe = temp();
  put(safe, "baseline/01/checks.json", "{not json");
  assert.equal(collectBaselinePassCounts(contract, join(safe, "baseline/01/checks.json")).size, 0);
  writeFileSync(join(safe, "baseline/01/checks.json"), JSON.stringify([]));
  assert.equal(collectBaselinePassCounts(contract, join(safe, "baseline/01/checks.json")).size, 0);
  assert.equal(collectBaselinePassCounts(contract, join(safe, "baseline/01/checks.json")).size, 0);
  assert.equal(collectBaselinePassCounts(null, join(safe, "baseline/01/checks.json")).size, 0);
  const fallbackRoot = temp();
  const fallbackContract = py({checks: [check("R", {expect_on_base: "pass"})]});
  function fallbackChecks(status: string, log: string, text: string | null, baseContract = fallbackContract) {
    const dir = join(fallbackRoot, "baseline/01"); mkdirSync(dir, {recursive: true});
    const logPath = join(dir, "R.log");
    if (existsSync(logPath)) rmSync(logPath, {force: true});
    writeFileSync(join(dir, "checks.json"), JSON.stringify({results: [{id: "R", argv: ["pytest"], status, log}]}));
    if (text !== null) writeFileSync(logPath, text);
    return collectBaselinePassCounts(baseContract, join(dir, "checks.json"));
  }
  assert.equal(fallbackChecks("passed", "R.log", "").size, 0);
  assert.equal(fallbackChecks("passed", "R.log", null).size, 0);
  assert.equal(fallbackChecks("failed", "R.log", "42 passed").size, 0);
  assert.equal(fallbackChecks("passed", "R.log", "42 passed", py({checks: [check("R", {expect_on_base: "fail"})]})).size, 0);
  const zeroBase = fallbackChecks("passed", "R.log", "collected 0 items").get("R");
  assert.ok(zeroBase instanceof Map);
  assert.equal(zeroBase.get("passed"), 0n);
} finally { for (const p of roots.splice(0)) rmSync(p, {recursive: true, force: true}); }
''')


def test_dynamic_contract_requirements_static_guard_wiring():
    """D01/B6.1：真实 contractRequirements 必须带回 C3 静态问题。"""
    bun_probe(MODULE_IMPORT + INTEGRATION_IMPORT + r'''
try {
  const f = fixture();
  putContract(f, contractJson(f, [check("BAD", {argv: ["pytest", "data/nul"]})]));
  const problems = contractRequirements(f.hub, f.ts);
  assert.ok(problems.some((x: string) => x.includes("BAD") && x.includes("保留设备名")), problems.join("\n"));
  putContract(f, contractJson(f, [check("G01", {argv: ["python", "-m", "pytest", "tests/test_gate_t114_baseline.py", "-q"], expect_on_base: "fail"})]));
  assert.ok(!contractRequirements(f.hub, f.ts).some((x: string) => x.includes("保留设备名") || x.includes("宿主机") || x.includes("过于宽泛")));
} finally { for (const p of roots.splice(0)) rmSync(p, {recursive: true, force: true}); }
''')


def test_dynamic_accept_gate_pre_baseline_count_wiring():
    """D03/B6.2：真实 acceptGatePre 锁定后写 bigint 嵌套 Map，无日志不写。"""
    bun_probe(MODULE_IMPORT + INTEGRATION_IMPORT + r'''
try {
  const f = fixture();
  const gateChecks = [{id: "G01", argv: ["python", "-m", "pytest", "tests/test_gate_t114_baseline.py", "-q"], required: true, expect_on_base: "fail"}];
  const data = contractJson(f, [...gateChecks, {id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], expect_on_base: "pass"}]);
  putGateFixture(f);
  putContract(f, data);
  const deps = baselineDeps(f);
  const baseline = join(f.root, ".agent/runs/t114/baseline/01");
  writeFileSync(join(baseline, "R01.log"), "42 passed in 0.1s\n");
  writeFileSync(join(baseline, "checks.json"), JSON.stringify({results: [
    {id: "G01", argv: gateChecks[0].argv, status: "failed", exit_code: 1, log: "01/G01.log"},
    {id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], status: "passed", log: "01/R01.log"},
  ]}));
  const problems = await acceptGatePre(f.hub, f.ts, f.gate, deps, null);
  assert.deepEqual(problems, []);
  const oracle = f.ts.get("oracle");
  assert.equal(oracle.get("locked"), true);
  const counts = oracle.get("baseline_test_counts");
  assert.ok(counts instanceof Map, "baseline_test_counts 必须是 Map");
  const entry = counts.get("R01");
  assert.ok(entry instanceof Map, "R01 基线条目必须是 Map");
  assert.equal(entry.get("passed"), 42n);
  assert.equal(entry.get("skipped"), 0n);
  const emptyLog = fixture(); putGateFixture(emptyLog);
  const emptyData = contractJson(emptyLog, [...gateChecks, {id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], expect_on_base: "pass"}]);
  const emptyDir = join(emptyLog.root, ".agent/runs/t114/baseline/01");
  mkdirSync(emptyDir, {recursive: true});
  writeFileSync(join(emptyDir, "G01.log"), "1 failed in 0.01s\n");
  writeFileSync(join(emptyDir, "R01.log"), "   \n");
  writeFileSync(join(emptyDir, "checks.json"), JSON.stringify({results: [
    {id: "G01", argv: gateChecks[0].argv, status: "failed", exit_code: 1, log: "01/G01.log"},
    {id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], status: "passed", log: "01/R01.log"},
  ]}));
  assert.deepEqual(await accepts(emptyLog, emptyData), []);
  assert.equal(emptyLog.ts.get("oracle").get("locked"), true);
  assert.equal(emptyLog.ts.get("oracle").has("baseline_test_counts"), false);
  const failed = fixture(); putGateFixture(failed);
  const failedDir = join(failed.root, ".agent/runs/t114/baseline/01");
  mkdirSync(failedDir, {recursive: true});
  writeFileSync(join(failedDir, "G01.log"), "1 failed in 0.01s\n");
  writeFileSync(join(failedDir, "R01.log"), "42 passed in 0.1s\n");
  writeFileSync(join(failedDir, "checks.json"), JSON.stringify({results: [
    {id: "G01", argv: gateChecks[0].argv, status: "failed", exit_code: 1, log: "01/G01.log"},
    {id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], status: "failed", log: "01/R01.log"},
  ]}));
  assert.deepEqual(await accepts(failed, contractJson(failed, emptyData.checks)), []);
  assert.equal(failed.ts.get("oracle").get("locked"), true);
  assert.equal(failed.ts.get("oracle").has("baseline_test_counts"), false);
  const badJson = fixture(); putGateFixture(badJson);
  put(badJson.root, ".agent/plans/t114.v1.json", "{not json");
  assert.deepEqual(await acceptGatePre(badJson.hub, badJson.ts, badJson.gate, baselineDeps(badJson), null), []);
  assert.equal(badJson.ts.get("oracle").get("locked"), true);
  assert.equal(badJson.ts.get("oracle").has("baseline_test_counts"), false);
  const noLog = fixture(); putGateFixture(noLog);
  assert.deepEqual(await accepts(noLog, contractJson(noLog, gateChecks)), []);
  assert.equal(noLog.ts.get("oracle").get("locked"), true);
  assert.equal(noLog.ts.get("oracle").has("baseline_test_counts"), false);
  const baseFailed = fixture(); putGateFixture(baseFailed); putContract(baseFailed, contractJson(baseFailed, emptyData.checks));
  const failedDeps = {...baselineDeps(baseFailed), runPd: async (_hub: Hub, args: string[]) => args[0] === "baseline" ? [1, "baseline failed"] : [0, ""]};
  const failedProblems = await accepts(baseFailed, contractJson(baseFailed, emptyData.checks), failedDeps);
  assert.ok(failedProblems.length > 0 && failedProblems.some((x: string) => x.includes("baseline 不符合预期")));
  assert.equal(baseFailed.ts.get("oracle").get("locked"), false);
  assert.equal(baseFailed.ts.get("oracle").has("baseline_test_counts"), false);
  const deferred = fixture(); putGateFixture(deferred); putContract(deferred, contractJson(deferred, emptyData.checks));
  deferred.ts.set("owner_rework", new Map([["suffix", "1-plan"]]));
  assert.deepEqual(await accepts(deferred, contractJson(deferred, emptyData.checks)), []);
  assert.equal(deferred.ts.get("oracle").get("locked"), false);
  assert.equal(deferred.ts.get("oracle").has("baseline_test_counts"), false);
} finally { for (const p of roots.splice(0)) rmSync(p, {recursive: true, force: true}); }
''')


def test_dynamic_finish_exec_and_rework_retry_count_visibility():
    """D04/B6.3：真实 finishExec 写问题，Retry/Rework 下一版合同可见。"""
    bun_probe(MODULE_IMPORT + INTEGRATION_IMPORT + r'''
try {
  async function scenario(passed: number, skipped: number, baseline = false, withLog = true) {
    const f = fixture();
    const checkItem = {id: "R01", argv: ["python", "-m", "pytest", "tests/test_reg.py", "-q"], expect_on_base: "pass"};
    putContract(f, contractJson(f, [checkItem]));
    const run = join(f.root, ".agent/runs/t114/attempt-001");
    mkdirSync(join(run, "checks/01"), {recursive: true});
    writeFileSync(join(run, "state.json"), JSON.stringify({state: "NEEDS_REVIEW"}));
    writeFileSync(join(run, "scope.json"), JSON.stringify({violations: [], files: []}));
    writeFileSync(join(run, "executor-report.json"), JSON.stringify({executor_status: "completed", dod: []}));
    writeFileSync(join(run, "meta.json"), JSON.stringify({base_sha: f.base}));
    putContract(f, contractJson(f, [checkItem]));
    put(run, "contract.json", JSON.stringify(contractJson(f, [checkItem])));
    writeFileSync(join(run, "checks/01/checks.json"), JSON.stringify({results: [{id: "R01", argv: checkItem.argv, status: "passed", log: "01/R01.log"}]}));
    if (withLog) put(run, "checks/01/R01.log", `${passed} passed, ${skipped} skipped in 0.1s\n`);
    if (baseline) f.ts.set("oracle", new Map([["sha", f.base], ["baseline_test_counts", new Map([["R01", new Map([["passed", 42n], ["skipped", 0n]])]])]]));
    const deps = {...REAL_EXEC_DEPS, runPd: async (_hub: Hub, args: string[]) => args[0] === "check" ? [0, "fresh ok"] : args[0] === "branch" ? [0, `commit=${f.base}`] : [0, ""], revalidateContract: async () => []};
    const fields = await finishExec(f.hub, f.ts, run, 0n, deps);
    return {f, run, fields, deps};
  }
  for (const [passed, skipped] of [[41, 0], [42, 1]] as const) {
    const {f, fields, deps} = await scenario(passed, skipped, true);
    const exec = f.ts.get("exec");
    assert.equal(exec.get("check_ok"), false);
    const problems = exec.get("count_monotonicity_problems");
    assert.ok(Array.isArray(problems) && problems.length === 1);
    const text = problems[0];
    assert.ok(text.includes("回归检查 R01") && text.includes("基线 passed=42, skipped=0") && text.includes(`当前候选 passed=${passed}, skipped=${skipped}`));
    assert.ok(fields.get("验证").includes(text));
    assert.ok(exec.get("check_tail").includes(text));
    const key = f.ts.get("contract").get("key");
    f.ts.get("contract").set("dispatched", true);
    assert.deepEqual(await startRetry(f.hub, f.ts, join(f.root, ".agent/runs/t114/attempt-001"), deps), []);
    const retryKey = f.ts.get("contract").get("key");
    assert.notEqual(retryKey, key);
    assert.ok(readFileSync(join(f.root, ".agent/plans", `${retryKey}.md`), "utf8").includes("### 用例计数核验失败（内核）"));
    assert.ok(readFileSync(join(f.root, ".agent/plans", `${retryKey}.md`), "utf8").includes(text));
    f.ts.get("contract").set("dispatched", true);
    writeFileSync(join(f.root, ".agent/runs/t114/attempt-001/state.json"), JSON.stringify({state: "REVISE"}));
    assert.equal(await startRework(f.hub, f.ts, join(f.root, ".agent/runs/t114/attempt-001"), "failed", deps), null);
    const nextReworkKey = f.ts.get("contract").get("key");
    assert.ok(readFileSync(join(f.root, ".agent/plans", `${nextReworkKey}.md`), "utf8").includes("### 用例计数核验失败（内核）"));
    assert.ok(readFileSync(join(f.root, ".agent/plans", `${nextReworkKey}.md`), "utf8").includes(text));
  }
  const zero = await scenario(0, 0);
  assert.equal(zero.f.ts.get("exec").get("check_ok"), false);
  const zeroProblems = zero.f.ts.get("exec").get("count_monotonicity_problems");
  assert.ok(Array.isArray(zeroProblems) && zeroProblems.length === 1, "空跑必须写问题数组");
  assert.ok(zeroProblems[0].includes("实际通过用例数为 0"));
  const ok = await scenario(45, 0, true);
  assert.equal(ok.f.ts.get("exec").get("check_ok"), true);
  assert.equal(ok.f.ts.get("exec").has("count_monotonicity_problems"), false);
  const mock = await scenario(45, 0, false, false);
  assert.equal(mock.f.ts.get("exec").get("check_ok"), true);
  assert.equal(mock.f.ts.get("exec").has("count_monotonicity_problems"), false);
} finally { for (const p of roots.splice(0)) rmSync(p, {recursive: true, force: true}); }
''')


def test_dynamic_runner_counts():
    """D02/B3：四框架摘要、空跑、ANSI 与未知日志。"""
    bun_probe(MODULE_IMPORT + r'''
try {
  const cases: Array<[string[], string, any]> = [
    [["python", "-m", "pytest", "-q"], "=== 7 passed, 1 skipped in 0.12s ===", ["pytest", 7, 0, 1, false]],
    [["pytest", "-q"], "3 failed, 5 passed, 1 skipped in 5.41s", ["pytest", 5, 3, 1, false]],
    [["pytest"], "collected 0 items", ["pytest", 0, 0, 0, true]],
    [["bun", "test"], "3 pass\n1 fail\n2 skip\n1 todo", ["bun", 3, 1, 3, false]],
    [["bun", "test"], "matched 0 tests", ["bun", 0, 0, 0, true]],
    [["bun", "test"], "0 test files", ["bun", 0, 0, 0, true]],
    [["bun", "test"], "Ran 0 tests", ["bun", 0, 0, 0, true]],
    [["npx", "vitest", "run"], "Tests  1 failed | 5 passed | 1 skipped (7)", ["vitest", 5, 1, 1, false]],
    [["vitest", "run"], "No test files found, exiting with code 0", ["vitest", 0, 0, 0, true]],
    [["node", "--test"], "ℹ tests 3\nℹ pass 2\nℹ fail 1\nℹ skipped 0", ["node", 2, 1, 0, false]],
    [["node", "--test"], "# tests 0", ["node", 0, 0, 0, true]],
    [["node", "--test"], "# pass 7\n# fail 0\n# skipped 2", ["node", 7, 0, 2, false]],
    [["node", "--test"], "ℹ tests 0", ["node", 0, 0, 0, true]],
    [["pytest"], "\u001b[32m5 passed\u001b[0m", ["pytest", 5, 0, 0, false]],
  ];
  for (const [argv, log, expected] of cases) {
    const got = parseTestRunnerCounts(argv, log);
    assert.ok(got, `${argv} ${log}`);
    assert.deepEqual([got.runner, got.passed, got.failed, got.skipped, got.zeroCollected], expected);
  }
  for (const argv of [["bun", "run", "typecheck"], ["tsc", "--noEmit"]]) assert.equal(parseTestRunnerCounts(argv, "5 passed"), null);
  assert.equal(parseTestRunnerCounts(["pytest"], "garbage output"), null);
  assert.equal(parseTestRunnerCounts(["pytest"], "   "), null);
} finally { for (const p of roots.splice(0)) rmSync(p, {recursive: true, force: true}); }
''')
