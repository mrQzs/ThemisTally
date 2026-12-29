r"""T122 E2 黑盒基准：内核 DoD 证据穿帮审计与两处下游减负。

只测合同冻结的公开签名与既有 runJev / runCoarseToFineProbing / turnPrompt。
新入口仅在动态用例的 Bun 探针内导入，模块级不依赖目标文件，保证可收集。
"""

import json
import re
from pathlib import Path

from gate_probe import run_bun_probe

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"
MODULE = "ts/packages/hub/src/dod-evidence.ts"
RUNEXEC = "ts/packages/hub/src/runexec.ts"
TWO_PASS = "ts/packages/hub/src/jev-two-pass.ts"
PROMPT = "ts/packages/hub/src/prompt.ts"
PACKAGE = "ts/packages/hub/package.json"
PRE_CHECK_TITLE = "## 执行端 DoD 证据映射预核查表（dod_evidence_map，内核已校对行号与检查结果）"


def read_rel(rel):
    return (REPO_ROOT / rel).read_text(encoding="utf-8")


def probe(source):
    return run_bun_probe(source, cwd=str(TS), timeout=90)


def test_static_frozen_surface_exports_and_real_wiring():
    """PS-1..PS-4：冻结导出/类型与子路径登记存在，且产品入口实际接入审计器。"""
    assert (REPO_ROOT / MODULE).is_file(), "D01 requires the new auditor module"
    module = read_rel(MODULE)
    assert re.search(
        r"export\s+function\s+auditDodEvidenceMap\s*\(\s*hub\s*:\s*Pick\s*<\s*Hub\s*,\s*[\"']repo[\"']\s*>\s*,\s*ts\s*:\s*PyDict\s*,\s*runDir\s*:\s*string\s*,\s*postWorkspacePath\??\s*:\s*string\s*\|\s*null\s*,?\s*\)\s*:\s*DodEvidenceAuditResult",
        module, re.S,
    ), "PS-1 exact signature"
    for name in ("AuditedDodEntry", "DodEvidenceAuditResult"):
        assert re.search(rf"export\s+interface\s+{name}\b", module), name
    exported = re.findall(r"export\s+(?:async\s+)?(?:function|interface|type|class|const)\s+([A-Za-z_$][\w$]*)", module)
    assert sorted(exported) == ["AuditedDodEntry", "DodEvidenceAuditResult", "auditDodEvidenceMap"]
    assert "contractPaths(hub, ts)" not in module
    package = json.loads(read_rel(PACKAGE))
    assert package["exports"].get("./dod-evidence") == "./src/dod-evidence.ts"
    assert package["exports"].get("./navigation") == "./src/navigation.ts"
    for rel in (RUNEXEC, PROMPT):
        text = read_rel(rel)
        assert re.search(r"import\s+(?:type\s+)?\{[^}]*\bauditDodEvidenceMap\b[^}]*\}\s*from\s*[\"']\./dod-evidence\.ts[\"']", text, re.S), rel
        assert re.search(r"\bauditDodEvidenceMap\s*\(", text), rel
    two_pass = read_rel(TWO_PASS)
    assert re.search(r"import\s+type\s*\{[^}]*\bDodEvidenceAuditResult\b[^}]*\}\s*from\s*[\"']\./dod-evidence\.ts[\"']", two_pass, re.S)
    assert re.search(r"dodAudit\??\s*:\s*DodEvidenceAuditResult\s*\|\s*undefined", two_pass)
    assert PRE_CHECK_TITLE in read_rel(PROMPT)
    assert not re.search(r"import[^;]*from\s*[\"']\./runexec\.ts[\"']", two_pass)


def test_static_downstream_fields_and_stage_scoped_injection():
    """D05/D06/D07：Pass 1 字段、微切片隔离与终审标题均接入产品文本。"""
    runexec = read_rel(RUNEXEC)
    for marker in (
        "dod_evidence_warnings", "unfinished_dod_ids", "dod_evidence_map", "dodAudit",
        "## dod_evidence_map（内核校对，warnings 优先）", "## 原执行报告摘要",
    ):
        assert marker in runexec, marker
    two_pass = read_rel(TWO_PASS)
    for marker in ("dodAudit", "dod_evidence_warnings", "unfinished_dod_ids"):
        assert marker in two_pass, marker
    prompt = read_rel(PROMPT)
    assert PRE_CHECK_TITLE in prompt
    assert "内核穿帮提示：" in prompt
    assert "命中候选 diff" in prompt
    assert 'stage === "7-audit-post"' in prompt
    assert 'stage === "4-audit-pre"' in prompt
    assert prompt.index(PRE_CHECK_TITLE) < prompt.rindex("const listed =")


AUDIT_SETUP = r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { auditDodEvidenceMap } from "./packages/hub/src/dod-evidence.ts";
const repo = mkdtempSync(join(tmpdir(), "themis-t122-audit-"));
const run = join(repo, ".agent", "runs", "attempt-001");
const post = join(repo, "post");
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text, "utf8"); };
const py = (v) => v instanceof Map ? v : Array.isArray(v) ? v.map(py) : v && typeof v === "object" ? new Map(Object.entries(v).map(([k, x]) => [k, py(x)])) : v;
const cp = (s) => Array.from(s);
const m = (entries) => new Map(entries);
const dod = (id, text, evidence = ["command"]) => m([[ "id", id ], [ "text", text ], [ "evidence", evidence ]]);
const evidence = (id, extra = {}) => m([["dod_id", id], ["status", "done"], ["impl_location", "src/impl.ts:L17-L18#parseFoo"], ["test_name", "src/tests/test_a.ts::works"], ["check_ids", ["V01"]], ["local_result", "verified"], ...Object.entries(extra)]);
try {
  for (const args of [["init", "-q"], ["-c", "user.name=T122", "-c", "user.email=probe@example.invalid", "commit", "--allow-empty", "-qm", "base"]]) execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  write(join(run, "contract.json"), JSON.stringify({ definition_of_done: [] }));
  write(join(run, "scope.json"), JSON.stringify({ files: [] }));
  write(join(run, "candidate.patch"), "");
  write(join(run, "executor-report.json"), JSON.stringify({ dod_evidence_map: {} }));
  mkdirSync(join(run, "checks", "001"), { recursive: true });
  write(join(run, "checks", "001", "checks.json"), JSON.stringify({ results: [] }));
  write(join(post, "src", "impl.ts"), Array.from({ length: 20 }, (_, i) => `line${i + 1}`).join("\n") + "\n");
  write(join(post, "src", "tests", "test_a.ts"), "test(\"works\", () => {});\n");
  write(join(post, "assets", "icon.png"), "abc\0def");
  write(join(post, "legacy", "old.ts"), "old\n");
  const ts = m([["base_head", head], ["oracle", m([["sha", head]])]]);
  const json = (v) => JSON.stringify(v, (_k, value) => value instanceof Map ? Object.fromEntries(value) : value);
  const setInputs = (dods, dem, checks = []) => {
    write(join(run, "contract.json"), json({ definition_of_done: dods }));
    write(join(run, "executor-report.json"), json({ dod_evidence_map: dem }));
    write(join(run, "checks", "001", "checks.json"), json({ results: checks }));
  };
  const patch = "diff --git a/src/impl.ts b/src/impl.ts\n--- a/src/impl.ts\n+++ b/src/impl.ts\n@@ -20 +20 @@\n-old\n+new\n";
  write(join(run, "candidate.patch"), patch);
'''


def test_dynamic_ten_warning_classes_fields_order_and_unfinished_map():
    """D01/D03/D04：十类告警、源码行号/补丁区间、码点截断与 PyDict 键序。"""
    probe(AUDIT_SETUP + r'''
  setInputs([
    dod("D01", "good"), dod("D02", "gap"), dod("D03", "checks"), dod("D04", "missing impl"),
    dod("D05", "missing file"), dod("D06", "missing line"), dod("D07", "range"),
    dod("D08", "missing test"), dod("D09", "missing test file"), dod("D10", "omitted"),
    dod("D11", "😀".repeat(161)),
  ], [
    evidence("D01"), evidence("D02", { check_ids: [] }), evidence("D03", { check_ids: ["V99", "V02"] }),
    evidence("D04", { impl_location: "" }), evidence("D05", { impl_location: "missing.ts:1" }),
    evidence("D06", { impl_location: "src/impl.ts" }), evidence("D07", { impl_location: "src/impl.ts:99" }),
    evidence("D08", { test_name: "" }), evidence("D09", { test_name: "src/tests/missing.ts::case" }),
    evidence("D11", { status: "blocked", local_result: "😀".repeat(181) }),
  ], [{ id: "V01", status: "passed" }, { id: "V02", status: "failed" }]);
  const loadsReport = () => JSON.parse(require("node:fs").readFileSync(join(run, "executor-report.json"), "utf8"));
  const loadsScope = () => JSON.parse(require("node:fs").readFileSync(join(run, "scope.json"), "utf8"));
  const readPatch = () => require("node:fs").readFileSync(join(run, "candidate.patch"), "utf8");
  const result = auditDodEvidenceMap({ repo }, ts, run, post);
  assert.equal(result.hasStructuredEvidence, true);
  assert.deepEqual(result.entries.map((e) => e.dodId), ["D01", "D02", "D03", "D04", "D05", "D06", "D07", "D08", "D09", "D10", "D11"]);
  assert.deepEqual(result.entries[0].warnings, []);
  assert.equal(result.entries[0].implFile, "src/impl.ts");
  assert.equal(result.entries[0].implStartLine, 17);
  assert.equal(result.entries[0].implEndLine, 18);
  assert.equal(result.entries[0].implSymbol, "parseFoo");
  assert.equal(result.entries[0].implInCandidateDiff, true);
  assert.deepEqual(result.entries[0].passedCheckIds, ["V01"]);
  assert.deepEqual(result.entries[0].failedOrMissingCheckIds, []);
  assert.deepEqual(result.entries[1].warnings, ["[EVIDENCE_GAP:D02] 报 done 但未绑定任何验收检查 ID"]);
  assert.deepEqual(result.entries[2].warnings, [
    "[PHANTOM_CHECK:D03] 引用了未运行或不存在的检查 V99",
    "[FAILED_CHECK_CITED:D03] 引用的检查 V02 在内核 check --fresh 中实际未通过",
  ]);
  assert.deepEqual(result.entries[3].warnings, ["[MISSING_IMPL_LOCATION:D04] 业务 DoD 报 done 但未填实现位置 file:line"]);
  assert.deepEqual(result.entries[4].warnings, ["[NONEXISTENT_IMPL_FILE:D05] impl_location 指向不存在的文件 missing.ts"]);
  assert.deepEqual(result.entries[5].warnings, ["[MISSING_IMPL_LINE:D06] impl_location（src/impl.ts）缺少具体行号 file:line"]);
  assert.deepEqual(result.entries[6].warnings, ["[IMPL_LINE_OUT_OF_RANGE:D07] impl_location 行号超出 src/impl.ts 实际总行数 20"]);
  assert.deepEqual(result.entries[7].warnings, ["[MISSING_TEST_NAME:D08] 业务 DoD 报 done 但未绑定覆盖测试 test_name"]);
  assert.deepEqual(result.entries[8].warnings, ["[NONEXISTENT_TEST_FILE:D09] test_name 指向不存在的测试文件 tests/missing.ts"]);
  assert.deepEqual(result.entries[9].warnings, ["[OMITTED_CONTRACT_DOD:D10] 合同 DoD 未在 dod_evidence_map 中交代"]);
  assert.equal(result.entries[9].reportedStatus, "omitted");
  assert.equal(result.warnings.length, 10);
  assert.deepEqual([...result.unfinishedDodMap.keys()], ["D02", "D03", "D04", "D05", "D06", "D07", "D08", "D09", "D10", "D11"]);
  const unfinished = result.unfinishedDodMap.get("D11");
  assert.deepEqual([...unfinished.keys()], ["status", "contract_text", "impl_location", "test_name", "failed_checks", "local_result", "warnings"]);
  assert.equal(cp(unfinished.get("contract_text")).length, 160);
  assert.equal(cp(unfinished.get("local_result")).length, 180);
  assert.equal(unfinished.get("status"), "blocked");
  assert.equal(result.warnings.includes(result.entries[2].warnings[1]), true);

  const before = JSON.stringify({ ts: py(ts), report: py(loadsReport()), scope: py(loadsScope()), patch: readPatch() }, (_k, v) => v instanceof Map ? [...v] : v);
  auditDodEvidenceMap({ repo }, ts, run, post);
  assert.equal(JSON.stringify({ ts: py(ts), report: py(loadsReport()), scope: py(loadsScope()), patch: readPatch() }, (_k, v) => v instanceof Map ? [...v] : v), before, "audit must not mutate any input");
  const expectedUnfinished = [
    ["D02", "done", "gap", "src/impl.ts:L17-L18#parseFoo", "src/tests/test_a.ts::works", [], "verified", ["[EVIDENCE_GAP:D02] 报 done 但未绑定任何验收检查 ID"]],
    ["D03", "done", "checks", "src/impl.ts:L17-L18#parseFoo", "src/tests/test_a.ts::works", ["V99", "V02"], "verified", result.entries[2].warnings],
    ["D04", "done", "missing impl", "", "src/tests/test_a.ts::works", [], "verified", result.entries[3].warnings],
    ["D05", "done", "missing file", "missing.ts:1", "src/tests/test_a.ts::works", [], "verified", result.entries[4].warnings],
    ["D06", "done", "missing line", "src/impl.ts", "src/tests/test_a.ts::works", [], "verified", result.entries[5].warnings],
    ["D07", "done", "range", "src/impl.ts:99", "src/tests/test_a.ts::works", [], "verified", result.entries[6].warnings],
    ["D08", "done", "missing test", "src/impl.ts:L17-L18#parseFoo", "", [], "verified", result.entries[7].warnings],
    ["D09", "done", "missing test file", "src/impl.ts:L17-L18#parseFoo", "src/tests/missing.ts::case", [], "verified", result.entries[8].warnings],
    ["D10", "omitted", "omitted", "", "", [], "", ["[OMITTED_CONTRACT_DOD:D10] 合同 DoD 未在 dod_evidence_map 中交代"]],
    ["D11", "blocked", "😀".repeat(161), "src/impl.ts:L17-L18#parseFoo", "src/tests/test_a.ts::works", [], "😀".repeat(181), []],
  ];
  assert.deepEqual([...result.unfinishedDodMap.keys()], expectedUnfinished.map((x) => x[0]));
  for (const [id, status, contractText, implLocation, testName, failedChecks, localResult, warnings] of expectedUnfinished) {
    const value = result.unfinishedDodMap.get(id);
    assert.deepEqual([...value.entries()], [
      ["status", status], ["contract_text", cp(contractText).slice(0, 160).join("")],
      ["impl_location", implLocation], ["test_name", testName], ["failed_checks", failedChecks],
      ["local_result", cp(localResult).slice(0, 180).join("")], ["warnings", warnings],
    ]);
  }
} finally { rmSync(repo, { recursive: true, force: true }); }
''')


def test_dynamic_legacy_metadata_deleted_binary_and_unsafe_inputs():
    """D02/D03/D04：旧报告零误报、元数据/删除/二进制豁免、坏输入安全降级。"""
    probe(AUDIT_SETUP + r'''
  const oldReport = { dod: [
    { id: "D01", status: "done", note: "legacy" },
    { id: "D02", status: " Blocked ", note: "legacy" },
    "D03", null,
  ] };
  setInputs([dod("D01", "first", "scope"), dod("D02", "second", ["scope", "review"])], {});
  write(join(run, "executor-report.json"), JSON.stringify(oldReport));
  const legacy = auditDodEvidenceMap({ repo }, ts, run, post);
  assert.equal(legacy.hasStructuredEvidence, false);
  assert.deepEqual(legacy.entries, []);
  assert.deepEqual(legacy.warnings, []);
  assert.deepEqual([...legacy.unfinishedDodMap.keys()], ["D02"]);
  assert.deepEqual([...legacy.unfinishedDodMap.get("D02").keys()], ["status", "contract_text", "impl_location", "test_name", "failed_checks", "local_result", "warnings"]);
  assert.equal(legacy.unfinishedDodMap.get("D02").get("status"), "blocked");
  assert.equal(legacy.unfinishedDodMap.get("D02").get("contract_text"), "second");
  assert.equal(legacy.unfinishedDodMap.get("D02").get("impl_location"), "");
  assert.equal(legacy.unfinishedDodMap.get("D02").get("test_name"), "");
  assert.equal(legacy.unfinishedDodMap.get("D02").get("local_result"), "");
  assert.deepEqual(legacy.unfinishedDodMap.get("D02").get("failed_checks"), []);
  assert.deepEqual(legacy.unfinishedDodMap.get("D02").get("warnings"), []);

  setInputs([dod("D02", "second", ["scope", "review"])], {}, [{ id: "V01", status: "passed" }]);
  write(join(run, "executor-report.json"), JSON.stringify({ dod: [
    { id: "D02", status: " Blocked ", note: "legacy", impl_location: "src/impl.ts:L17-L18#parseFoo", test_name: "src/tests/test_a.ts::works", check_ids: ["V01"] },
  ] }));
  const embedded = auditDodEvidenceMap({ repo }, ts, run, post);
  assert.equal(embedded.hasStructuredEvidence, true);
  assert.deepEqual(embedded.entries.map((e) => e.dodId), ["D02"]);
  assert.equal(embedded.entries[0].implStartLine, 17);
  assert.equal(embedded.entries[0].implSymbol, "parseFoo");
  assert.equal(embedded.entries[0].testFile, "src/tests/test_a.ts");
  assert.deepEqual(embedded.entries[0].passedCheckIds, ["V01"]);

  setInputs([dod("M01", "metadata", [" SCOPE ", "review"]), dod("D01", "deleted"), dod("B01", "binary"), dod("X01", "unsafe")], [
    { id: "M01", status: "done", impl_location: "", test_name: "", check_ids: [], local_result: null },
    evidence("D01", { impl_location: "deleted:legacy/old.ts" }),
    evidence("B01", { impl_location: "binary:assets/icon.png" }),
    evidence("X01", { impl_location: "../outside.ts:1" }),
  ]);
  write(join(run, "scope.json"), JSON.stringify({ files: [{ path: "legacy/old.ts", status: "D" }] }));
  const special = auditDodEvidenceMap({ repo }, ts, run, post);
  const byId = new Map(special.entries.map((e) => [e.dodId, e]));
  assert.equal(byId.get("M01").isMetadataDod, true);
  assert.equal(byId.get("M01").contractEvidence, "SCOPE, review");
  assert.equal(byId.get("M01").localResult, "");
  assert.deepEqual(byId.get("M01").warnings, []);
  assert.deepEqual(byId.get("D01").warnings, []);
  assert.equal(byId.get("D01").implInCandidateDiff, false);
  assert.deepEqual(byId.get("B01").warnings, []);
  assert.equal(byId.get("X01").implFile, null);
  assert.deepEqual(byId.get("X01").warnings, []);

  setInputs([], [{ dod_id: "DUP", status: "done", impl_location: "missing.ts:1", check_ids: [], test_name: "" },
    { dod_id: " DUP ", status: "blocked" }, { id: "ORPHAN", status: "not_done" }]);
  const objects = auditDodEvidenceMap({ repo }, ts, run, post);
  assert.equal(objects.hasStructuredEvidence, true);
  assert.deepEqual(objects.entries.map((e) => e.dodId), ["DUP", "ORPHAN"]);
  assert.equal(objects.entries[0].contractText, "");
  assert.equal(objects.entries[0].isMetadataDod, false);
  assert.equal(objects.entries[0].reportedStatus, "done");
  assert.deepEqual([...objects.unfinishedDodMap.keys()], ["DUP", "ORPHAN"]);

  for (const raw of ["{bad", "[]", "null"]) {
    write(join(run, "executor-report.json"), raw);
    write(join(run, "contract.json"), raw);
    assert.doesNotThrow(() => auditDodEvidenceMap({ repo }, m([]), run, post));
  }
  for (const file of ["executor-report.json", "contract.json", "scope.json", "candidate.patch"]) rmSync(join(run, file), { force: true });
  assert.doesNotThrow(() => auditDodEvidenceMap({ repo }, m([]), run));
  const emptyMap = m([]);
  setInputs([], {});
  const empty = auditDodEvidenceMap({ repo }, emptyMap, run, post);
  assert.equal(empty.hasStructuredEvidence, true);
  assert.deepEqual(empty.entries, []);
  assert.equal(emptyMap.size, 0);
} finally { rmSync(repo, { recursive: true, force: true }); }
''')


def test_dynamic_line_shapes_empty_file_and_diff_boundaries():
    """D03：裸行号/L 前缀/范围/#symbol、src 剥离、空文件与 ±3/±4 边界。"""
    probe(AUDIT_SETUP + r'''
  write(join(post, "lines.ts"), Array.from({ length: 58 }, (_, i) => `line${i + 1}`).join("\n"));
  write(join(post, "src", "empty.ts"), "");
  write(join(post, "fallback.ts"), Array.from({ length: 58 }, (_, i) => `line${i + 1}`).join("\n") + "\n");
  setInputs([
    dod("L01", "bare"), dod("L02", "bare range symbol"), dod("L03", "L range symbol"),
    dod("L04", "empty"), dod("L05", "plus three"), dod("L06", "plus four"),
    dod("L07", "minus three"), dod("L08", "minus four"), dod("L09", "src fallback"),
  ], [
    evidence("L01", { impl_location: "lines.ts:42" }),
    evidence("L02", { impl_location: "lines.ts:42-58#fn" }),
    evidence("L03", { impl_location: "src/lines.ts:L42-L58#fn" }),
    evidence("L04", { impl_location: "src/empty.ts:1" }),
    evidence("L05", { impl_location: "src/impl.ts:23" }),
    evidence("L06", { impl_location: "src/impl.ts:24" }),
    evidence("L07", { impl_location: "src/impl.ts:17" }),
    evidence("L08", { impl_location: "src/impl.ts:16" }),
    evidence("L09", { impl_location: "src/fallback.ts:42" }),
  ]);
  const result = auditDodEvidenceMap({ repo }, ts, run, post);
  assert.deepEqual(result.entries.map((e) => e.dodId), ["L01", "L02", "L03", "L04", "L05", "L06", "L07", "L08", "L09"], "all line-shape fixtures must be audited");
  const byId = new Map(result.entries.map((e) => [e.dodId, e]));
  assert.deepEqual([byId.get("L01").implStartLine, byId.get("L01").implEndLine, byId.get("L01").implSymbol], [42, null, null]);
  assert.deepEqual([byId.get("L02").implStartLine, byId.get("L02").implEndLine, byId.get("L02").implSymbol], [42, 58, "fn"]);
  assert.deepEqual([byId.get("L03").implStartLine, byId.get("L03").implEndLine, byId.get("L03").implSymbol], [42, 58, "fn"]);
  assert.deepEqual(byId.get("L01").warnings, []);
  assert.deepEqual(byId.get("L02").warnings, []);
  assert.deepEqual(byId.get("L03").warnings, []);
  assert.equal(byId.get("L03").implFile, "lines.ts");
  assert.deepEqual(byId.get("L04").warnings, ["[IMPL_LINE_OUT_OF_RANGE:L04] impl_location 行号超出 src/empty.ts 实际总行数 0"]);
  assert.equal(byId.get("L05").implInCandidateDiff, true, "start 23 is exactly hunk 20 + 3");
  assert.equal(byId.get("L06").implInCandidateDiff, false, "start 24 is hunk 20 + 4");
  assert.equal(byId.get("L07").implInCandidateDiff, true, "start 17 is exactly hunk 20 - 3");
  assert.equal(byId.get("L08").implInCandidateDiff, false, "start 16 is hunk 20 - 4");
  assert.deepEqual(byId.get("L09").warnings, [], "src/ prefix must fall back to the stripped repository path");
  assert.equal(byId.get("L09").implFile, "fallback.ts");
} finally { rmSync(repo, { recursive: true, force: true }); }
''')


JEV_SETUP = r'''
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { initFileAttributes } from "@themis/base/native";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { newTaskState } from "./packages/hub/src/taskstate.ts";
import { REAL_EXEC_DEPS, runJev } from "./packages/hub/src/runexec.ts";
import { runCoarseToFineProbing } from "./packages/hub/src/jev-two-pass.ts";
const cp = (s) => Array.from(s);
const m = (entries) => new Map(entries);
const py = (v) => v instanceof Map ? v : Array.isArray(v) ? v.map(py) : v && typeof v === "object" ? new Map(Object.entries(v).map(([k, x]) => [k, py(x)])) : v;
const write = (path, text) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text, "utf8"); };
await initFileAttributes();
const repo = mkdtempSync(join(tmpdir(), "themis-t122-jev-"));
try {
  for (const args of [["init", "-q"], ["config", "user.email", "probe@example.invalid"], ["config", "user.name", "T122"]]) execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  write(join(repo, "README.md"), "# base\n");
  write(join(repo, "src", "impl.ts"), Array.from({ length: 58 }, (_, i) => `line${i + 1}`).join("\n") + "\n");
  write(join(repo, "src", "tests", "test_a.ts"), "test(\"works\", () => {});\n");
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: repo });
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  const hub = new Hub(repo); hub.ensure();
  const ts = newTaskState("T122", "probe", "Probe", head, true, "2026-01-01T00:00:00Z");
  ts.set("jev_mode", "gating");
  ts.set("contract", m([["key", "t122-probe.v1"], ["version", 1n], ["dispatched", false], ["md", ".agent/plans/t122-probe.v1.md"], ["json", ".agent/plans/t122-probe.v1.json"]]));
  write(join(repo, ".agent", "plans", "t122-probe.v1.md"), "# Contract\n\n## Goal\nProbe\n\n## Definition of done\n- D01：D01\n- D02：D02\n");
  const run = join(repo, ".agent", "runs", "attempt-001");
  mkdirSync(join(run, "checks", "001"), { recursive: true });
  write(join(run, "checks", "001", "checks.json"), JSON.stringify({ results: [{ id: "V01", passed: true, status: "passed" }, { id: "V02", passed: false, status: "failed" }] }));
  write(join(run, "meta.json"), JSON.stringify({ base_sha: head }));
  write(join(run, "state.json"), JSON.stringify({ state: "NEEDS_REVIEW" }));
  write(join(run, "observations.json"), JSON.stringify({ review_hints: "hint" }));
  write(join(run, "summary.md"), "SUMMARY");
  const dod = (id) => m([["id", id], ["text", id], ["evidence", ["command"]]]);
  const evidence = (id) => m([["dod_id", id], ["status", "done"], ["impl_location", "missing.ts:1"], ["test_name", "tests/missing.ts::case"], ["check_ids", []]]);
  const pass2 = m([["status", "answered"], ["answers", m([["claims_unsupported", m([["type", "noul"], ["noul", 0.10]])]])]]);
  const json = (v) => JSON.stringify(v, (_k, value) => value instanceof Map ? Object.fromEntries(value) : value);
  const setup = (structured) => {
    write(join(repo, ".agent", "plans", "t122-probe.v1.json"), json({ definition_of_done: [dod("D01"), dod("D02")] }));
    write(join(run, "scope.json"), JSON.stringify({ violations: [], files: [] }));
    write(join(run, "candidate.patch"), "");
    const dem = [
      m([["dod_id", "D01"], ["status", "done"], ["impl_location", "src/impl.ts:42"], ["test_name", "src/tests/test_a.ts::works"], ["check_ids", ["V01"]], ["local_result", "clean"]]),
      m([["dod_id", "D02"], ["status", "done"], ["impl_location", "src/impl.ts:L42-L58#fn"], ["test_name", "src/tests/test_a.ts::works"], ["check_ids", ["V02"]], ["local_result", "failed check"]]),
    ];
    write(join(repo, "post-attempt-001", "src", "impl.ts"), Array.from({ length: 58 }, (_, i) => `line${i + 1}`).join("\n") + "\n");
    write(join(repo, "post-attempt-001", "src", "tests", "test_a.ts"), "test(\"works\", () => {});\n");
    write(join(run, "executor-report.json"), json(structured ? { dod_evidence_map: dem } : { dod: [{ id: "D01", status: "done", note: "legacy" }, { id: "D02", status: "blocked", note: "legacy" }] }));
  };
  const exec = ts.get("exec");
  exec.set("run_dir", run);
  exec.set("check_ok", true);
  exec.set("attempts_left", 3n);
  const recordKeys = ["status", "reason", "answers", "battery", "battery_version", "at", "mode", "action_flags", "gated_blocked", "localization_status", "heatmaps", "hotspots", "action_criteria", "volume_profile", "calibration_downgraded", "calibration_downgraded_dims", "required_rebuttal_ids"];
'''


def test_dynamic_runjev_pass1_audit_injection_and_legacy_noop():
    """D05：真实 runJev 的 Pass 1 证据/告警、4500 码点与旧报告零改动。"""
    probe(JEV_SETUP + r'''
  const capture = async (structured) => {
    setup(structured);
    const calls = [];
    const seen = new Map();
    const deps = { ...REAL_EXEC_DEPS, loadLockedBatteries: async () => REAL_EXEC_DEPS.loadLockedBatteries("../plugins/decisions"), ask: async (settings, ledger, battery, state, ctx) => {
      calls.push({ state, ctx });
      if (ctx.has("slice_id")) seen.set(ctx.get("slice_id"), state);
      if (calls.length === 1) return m([["status", "answered"], ["answers", m([["claims_unsupported", m([["type", "noul"], ["noul", 0.77]])]])]]);
      return pass2;
    } };
    await runJev(hub, ts, "6j-jev", deps, { nowMs: () => 1000 });
    return { first: calls[0], slices: calls.slice(1), seen, record: ts.get("jev").get("6j-jev") };
  };
  const old = await capture(false);
  assert.equal(old.slices.length, 0, "legacy evidence does not trigger Pass 2 slices");
  assert.equal(old.seen.size, 0);
  const oldText = old.first.state.get("executor_report").get("text");
  assert.equal(old.first.state.get("executor_report").has("dod_evidence_map"), false);
  assert.equal(old.first.state.get("observations").has("dod_evidence_warnings"), false);
  assert.equal(old.first.state.get("observations").has("unfinished_dod_ids"), false);
  assert.equal(oldText.includes("## dod_evidence_map"), false);
  assert.deepEqual([...old.first.ctx.keys()], ["task", "stage"]);
  const modern = await capture(true);
  const report = modern.first.state.get("executor_report");
  const text = report.get("text");
  assert.ok(cp(text).length <= 4500);
  assert.match(text, /^## dod_evidence_map[(（]内核校对[,，]\s*warnings 优先[)）]/);
  assert.ok(text.includes("[FAILED_CHECK_CITED:D02] 引用的检查 V02 在内核 check --fresh 中实际未通过"));
  assert.ok(text.indexOf("D02:") >= 0, "D02 must appear in the audit prefix");
  assert.ok(text.indexOf("D02:") < text.indexOf("D01:"), "warned entries must precede clean entries");
  assert.ok(text.indexOf("D01:") < text.indexOf("## 原执行报告摘要"), "audited entries must precede the original summary");
  assert.ok(text.includes("## 原执行报告摘要"));
  assert.equal(report.has("dod_evidence_map"), true);
  assert.ok(Array.isArray(report.get("dod_evidence_map")));
  const obs = modern.first.state.get("observations");
  assert.ok(obs.get("dod_evidence_warnings").length > 0);
  assert.deepEqual(obs.get("unfinished_dod_ids"), ["D02"]);
  assert.deepEqual([...modern.first.ctx.keys()], ["task", "stage"]);
  assert.deepEqual([...modern.record.keys()], recordKeys);
  assert.equal(modern.record.get("volume_profile").get("tier"), "MEDIUM");
  assert.deepEqual([...modern.seen.keys()], ["D02", "D01"], "real runJev must send the audited DoD warning first");
  const warnedText = modern.seen.get("D02").get("executor_report").get("text");
  assert.ok(warnedText.includes("D02:"));
  assert.ok(warnedText.includes("[FAILED_CHECK_CITED:D02]"));
  assert.equal(warnedText.includes("D01:"), false);
  assert.deepEqual(modern.seen.get("D02").get("observations").get("dod_evidence_warnings"), obs.get("dod_evidence_warnings").filter((w) => w.includes(":D02]")));
  assert.deepEqual(modern.seen.get("D02").get("observations").get("unfinished_dod_ids"), ["D02"]);
  const cleanText = modern.seen.get("D01").get("executor_report").get("text");
  assert.ok(cleanText.includes("D01:"));
  assert.equal(cleanText.includes("D02:"), false);
  assert.deepEqual(modern.seen.get("D01").get("observations").get("dod_evidence_warnings"), []);
  assert.deepEqual(modern.seen.get("D01").get("observations").get("unfinished_dod_ids"), []);
} finally { rmSync(repo, { recursive: true, force: true }); }
''')


def test_dynamic_pass2_audited_slices_isolate_text_and_prioritize_warnings():
    """D06：单 DoD 证据与 observations 物理隔离，告警条目稳定置顶且不被截断。"""
    probe(JEV_SETUP + r'''
  const dods = Array.from({ length: 10 }, (_, i) => dod(`D${String(i + 1).padStart(2, "0")}`));
  const dem = new Map(dods.map((d, i) => [d.get("id"), evidence(d.get("id"))]));
  const report = m([["dod_evidence_map", dem]]);
  const entries = dods.map((d, i) => ({
    dodId: d.get("id"), contractText: d.get("text"), contractEvidence: "command", isMetadataDod: false,
    reportedStatus: "done", implLocation: "a.ts:1", implFile: "a.ts", implStartLine: 1, implEndLine: 1, implSymbol: null,
    implInCandidateDiff: false, testName: "tests/a.ts::case", testFile: "tests/a.ts", checkIds: [], passedCheckIds: [],
    failedOrMissingCheckIds: [], localResult: `local-${d.get("id")}`,
    warnings: i === 8 ? [`[MISSING_TEST_NAME:${d.get("id")}] 告警`] : [],
  }));
  const dodAudit = { hasStructuredEvidence: true, entries, warnings: entries.flatMap((e) => e.warnings), unfinishedDodMap: m([["D09", m([["status", "done"]])], ["D10", m([["status", "blocked"]])]]) };
  const state = m([
    ["definition_of_done", dods],
    ["executor_report", m([["text", "GLOBAL_TEXT_MUST_NOT_LEAK"], ["dod_evidence_map", dem]])],
    ["observations", m([["dod_evidence_warnings", ["GLOBAL_WARNING_MUST_NOT_LEAK"]], ["unfinished_dod_ids", ["GLOBAL_ID_MUST_NOT_LEAK"]]])],
  ]);
  const before = JSON.stringify(py(state), (_k, v) => v instanceof Map ? [...v] : v);
  const battery = m([["id", "probe"], ["questions", m([["claims_unsupported", m([["type", "noul"]])]])], ["thresholds", m([["review", 0.35]])]]);
  const pass1Result = m([["status", "answered"], ["answers", m([["claims_unsupported", m([["type", "noul"], ["noul", 0.77]])]])]]);
  const captured = new Map();
  const input = {
    suffix: "6j-jev", battery, state, pass1Result, executorReportJson: report, patchText: "", settings: { points: [], mode: "on" }, ledger: "unused",
    context: m([["task", "T122"], ["stage", "6j-jev"]]), dodAudit, probeWatermark: 0.5, nowMs: () => 1000, deadlineMs: 30000,
    ask: async (_settings, _ledger, _battery, sliceState, ctx) => {
      captured.set(ctx.get("slice_id"), sliceState);
      return m([["status", "answered"], ["answers", m([["claims_unsupported", m([["type", "noul"], ["noul", 0.10]])]])]]);
    },
  };
  const result = await runCoarseToFineProbing(input);
  assert.deepEqual([...result.keys()], ["localization_status", "heatmaps", "hotspots"]);
  assert.equal(captured.has("D07"), false, "warned D09 must displace the eighth slot");
  assert.equal(captured.has("D01"), true);
  const warned = captured.get("D09");
  assert.equal(captured.has("D09"), true);
  const warnedText = warned.get("executor_report").get("text");
  assert.ok(warnedText.includes("D09:"));
  assert.ok(warnedText.includes("MISSING_TEST_NAME:D09"));
  for (const id of dods.map((d) => d.get("id")).filter((id) => id !== "D09")) assert.equal(warnedText.includes(`${id}:`), false);
  assert.deepEqual(warned.get("observations").get("dod_evidence_warnings"), entries[8].warnings);
  assert.deepEqual(warned.get("observations").get("unfinished_dod_ids"), ["D09"]);
  const clean = captured.get("D02");
  const cleanText = clean.get("executor_report").get("text");
  assert.ok(cleanText.includes("D02:"));
  assert.equal(cleanText.includes("D09:"), false);
  assert.deepEqual(clean.get("observations").get("dod_evidence_warnings"), []);
  assert.deepEqual(clean.get("observations").get("unfinished_dod_ids"), []);
  assert.equal(captured.has("D_REST"), true);
  const restText = captured.get("D_REST").get("executor_report").get("text");
  assert.equal(restText.includes("D09:"), false);
  assert.equal(JSON.stringify(py(state), (_k, v) => v instanceof Map ? [...v] : v), before, "input state must not be mutated");

  captured.clear();
  const { dodAudit: _ignored, ...legacyInput } = input;
  await runCoarseToFineProbing(legacyInput);
  assert.equal(captured.has("D07"), true);
  assert.equal(captured.has("D08"), false);
  assert.equal(captured.get("D01").get("executor_report").get("text"), "GLOBAL_TEXT_MUST_NOT_LEAK");
} finally { rmSync(repo, { recursive: true, force: true }); }
''')


def test_dynamic_turn_prompt_precheck_table_and_stage_guards():
    """D07：真实终审提示词含行号/测试/检查/告警，一审、无 run_dir 与旧报告不注入。"""
    probe(r'''
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Hub } from "./packages/hub/src/mailbox.ts";
import { turnPrompt } from "./packages/hub/src/prompt.ts";
const root = mkdtempSync(join(tmpdir(), "themis-t122-prompt-"));
const m = (entries) => new Map(entries);
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text, "utf8"); };
try {
  const hub = new Hub(root); hub.ensure();
  for (const id of ["T122", "T122-4-audit-pre", "T122-7-audit-post"]) mkdirSync(hub.taskDir(id), { recursive: true });
  write(join(hub.taskDir("T122"), "brief.md"), "# Brief\n");
  const run = join(root, ".agent", "runs", "attempt-001");
  const post = join(root, "post-001");
  write(join(run, "contract.json"), JSON.stringify({ definition_of_done: [
    { id: "D01", text: "works", evidence: ["command"] }, { id: "D02", text: "test", evidence: ["command"] },
  ] }));
  write(join(run, "scope.json"), JSON.stringify({ files: [] }));
  write(join(run, "candidate.patch"), "diff --git a/impl.ts b/impl.ts\n--- a/impl.ts\n+++ b/impl.ts\n@@ -42 +42 @@\n-old\n+new\n");
  mkdirSync(join(run, "checks", "001"), { recursive: true });
  write(join(run, "checks", "001", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "passed" }, { id: "V02", status: "failed" }] }));
  write(join(run, "executor-report.json"), JSON.stringify({ dod_evidence_map: [
    { dod_id: "D01", status: "done", impl_location: "src/impl.ts:L42-L58#parseFoo", test_name: "src/tests/test_a.ts::works", check_ids: ["V01", "V02", "V03"], local_result: "local one" },
    { dod_id: "D02", status: "blocked", impl_location: "", test_name: "", check_ids: [], local_result: "local two" },
  ] }));
  write(join(post, "src", "impl.ts"), Array.from({ length: 58 }, (_, i) => `line${i + 1}`).join("\n") + "\n");
  write(join(post, "src", "tests", "test_a.ts"), "test(\"works\", () => {});\n");
  const ts = m([
    ["task", "T122"], ["title", "Probe"], ["base_head", "HEAD"], ["contract_task", "T122"],
    ["contract", m([["version", 0n]])], ["stages", m()], ["oracle", m()], ["gate_post", m()],
    ["notes", []], ["audit_pre", m()], ["audit_post", m()], ["exec", m([["run_dir", run]])],
    ["reworks", m()], ["audit_history", []], ["dismissed_whitebox_tests", []], ["advisory_boundary_notes", []],
    ["workspaces", m([["post-attempt-001", m([["path", post]])], ["attempt-001", m([["path", join(root, "fallback")]])]])],
  ]);
  const title = "## 执行端 DoD 证据映射预核查表（dod_evidence_map，内核已校对行号与检查结果）";
  const postPrompt = turnPrompt(hub, ts, "audit-sonnet", "T122-7-audit-post", [], root);
  const prePrompt = turnPrompt(hub, ts, "audit-sonnet", "T122-4-audit-pre", [], root);
  assert.ok(postPrompt.includes(title));
  assert.ok(postPrompt.includes("- D01 [done]"));
  assert.ok(postPrompt.includes("`src/impl.ts`:L42-L58（#parseFoo，命中候选 diff）"));
  assert.ok(postPrompt.includes("`src/tests/test_a.ts`::works"));
  assert.ok(postPrompt.includes("V01(passed)"));
  assert.ok(postPrompt.includes("V02(failed_or_missing)"));
  assert.ok(postPrompt.includes("V03(failed_or_missing)"));
  assert.ok(postPrompt.includes("PHANTOM_CHECK:D01"));
  assert.ok(postPrompt.includes("自述：local one"));
  assert.ok(postPrompt.includes("[告警] 内核穿帮提示："));
  assert.equal(prePrompt.includes(title), false);
  assert.equal(prePrompt.includes("- D01 [done]"), false);
  const noRun = m([...ts]); noRun.set("exec", m());
  assert.equal(turnPrompt(hub, noRun, "audit-sonnet", "T122-7-audit-post", [], root).includes(title), false);
  write(join(run, "executor-report.json"), JSON.stringify({ dod: [{ id: "D01", status: "done", note: "legacy" }] }));
  const legacy = turnPrompt(hub, ts, "audit-sonnet", "T122-7-audit-post", [], root);
  assert.equal(legacy.includes(title), false);
  write(join(run, "executor-report.json"), "{bad");
  assert.doesNotThrow(() => turnPrompt(hub, ts, "audit-sonnet", "T122-7-audit-post", [], root));
} finally { rmSync(root, { recursive: true, force: true }); }
''')

