import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { pyGet } from "@themis/base/pyfmt";
import { type PyDict, type PyValue } from "@themis/base/pyjson";
import { Hub } from "../src/mailbox.ts";
import { auditDodEvidenceMap } from "../src/dod-evidence.ts";
import { REAL_EXEC_DEPS, runJev } from "../src/runexec.ts";
import { runCoarseToFineProbing } from "../src/jev-two-pass.ts";
import { turnPrompt } from "../src/prompt.ts";
import { settingsFromConfig } from "@themis/config/decisions";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture(): { root: string; repo: string; hub: Hub; runDir: string; workspace: string } {
  const root = mkdtempSync(join(tmpdir(), "dod-evidence-test-"));
  roots.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  for (const args of [["init", "-q"], ["-c", "user.name=T122", "-c", "user.email=probe@example.invalid", "commit", "--allow-empty", "-qm", "base"]]) execFileSync("git", args, { cwd: repo, stdio: "pipe", shell: true });
  const hub = new Hub(repo);
  hub.ensure();
  const runDir = join(repo, ".agent", "runs", "t122", "attempt-001");
  const workspace = join(root, "post-attempt-001");
  mkdirSync(runDir, { recursive: true });
  mkdirSync(join(workspace, "src", "pkg"), { recursive: true });
  mkdirSync(join(workspace, "src", "tests"), { recursive: true });
  mkdirSync(join(workspace, "pkg"), { recursive: true });
  mkdirSync(join(workspace, "tests"), { recursive: true });
  return { root, repo, hub, runDir, workspace };
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, JSON.stringify(value), "utf8");
}

function entry(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { dod_id: id, status: "done", impl_location: "pkg/a.ts:1", test_name: "tests/a.test.ts::case", check_ids: ["V01"], local_result: "ok", ...overrides };
}

function prepare(fx: ReturnType<typeof fixture>, report: unknown, dods: unknown[] = [{ id: "D01", text: "contract text", evidence: [] }]): PyDict {
  writeJson(join(fx.runDir, "executor-report.json"), report);
  writeJson(join(fx.runDir, "contract.json"), { definition_of_done: dods });
  writeFileSync(join(fx.workspace, "src", "pkg", "a.ts"), Array.from({ length: 58 }, (_, i) => `line${i + 1}`).join("\n"));
  writeFileSync(join(fx.workspace, "src", "tests", "a.test.ts"), "test case\n");
  execFileSync("git", ["--git-dir", join(fx.repo, ".git"), "--work-tree", fx.workspace, "add", "src"], { cwd: fx.repo, stdio: "pipe", shell: true });
  execFileSync("git", ["--git-dir", join(fx.repo, ".git"), "--work-tree", fx.workspace, "-c", "user.name=T122", "-c", "user.email=probe@example.invalid", "commit", "-qm", "fixture"], { cwd: fx.repo, stdio: "pipe", shell: true });
  const tree = execFileSync("git", ["rev-parse", "HEAD"], { cwd: fx.repo, encoding: "utf8", shell: true }).trim();
  writeFileSync(join(fx.runDir, "scope.json"), JSON.stringify({ files: [] }));
  mkdirSync(join(fx.repo, ".agent", "plans"), { recursive: true });
  writeFileSync(join(fx.repo, ".agent", "plans", "t122-test.md"), "# Contract\n\n## Goal\nProbe\n\n## Definition of done\n- D01：one\n- D02：two\n");
  writeJson(join(fx.repo, ".agent", "plans", "t122-test.json"), { definition_of_done: dods });
  writeFileSync(join(fx.runDir, "candidate.patch"), "diff --git a/src/pkg/a.ts b/src/pkg/a.ts\n--- a/src/pkg/a.ts\n+++ b/src/pkg/a.ts\n@@ -40,3 +40,3 @@\n a\n b\n c\n");
  writeFileSync(join(fx.runDir, "candidate.json"), JSON.stringify({ tree }));
  mkdirSync(join(fx.runDir, "checks", "001"), { recursive: true });
  writeJson(join(fx.runDir, "checks", "001", "checks.json"), { results: [{ id: "V01", status: "passed" }, { id: "V02", status: "failed" }] });
  return new Map<string, PyValue>([["contract", new Map<string, PyValue>([["key", "t122-test"]])], ["oracle", new Map()], ["base_head", tree]]);
}

function audit(fx: ReturnType<typeof fixture>, ts: PyDict) {
  return auditDodEvidenceMap({ repo: fx.repo }, ts, fx.runDir, fx.workspace);
}

describe("deterministic DoD evidence audit", () => {
  test("ten warning classes and lower/upper/unprefixed locations", () => {
    const fx = fixture();
    const ts = prepare(fx, { dod_evidence_map: [
      entry("D01", { impl_location: "src/pkg/a.ts:l42", test_name: "src/tests/a.test.ts::case" }),
      entry("D02", { impl_location: "src/pkg/a.ts:L42-L58", test_name: "src/tests/a.test.ts::case" }),
      entry("D03", { impl_location: "src/pkg/a.ts:42-58#fn", test_name: "src/tests/a.test.ts::case" }),
      entry("D04", { check_ids: [], impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case" }),
      entry("D05", { check_ids: ["V99"], impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case" }),
      entry("D06", { check_ids: ["V02"], impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case" }),
      entry("D07", { impl_location: "" }),
      entry("D08", { impl_location: "pkg/missing.ts:1", test_name: "src/tests/a.test.ts::case" }),
      entry("D09", { impl_location: "src/pkg/a.ts", test_name: "src/tests/a.test.ts::case" }),
      entry("D10", { impl_location: "src/pkg/a.ts:99", test_name: "src/tests/a.test.ts::case" }),
      entry("D11", { test_name: "" }),
      entry("D12", { test_name: "tests/missing.test.ts::case" }),
    ] }, Array.from({ length: 13 }, (_, i) => ({ id: i === 0 ? "OMIT" : `D${String(i).padStart(2, "0")}`, text: `text ${i}` })));
    const result = audit(fx, ts);
    expect(result.warnings.some((w) => w.startsWith("[OMITTED_CONTRACT_DOD:OMIT]"))).toBe(true);
    for (const id of ["D04", "D05", "D06", "D07", "D08", "D09", "D10", "D11", "D12"]) {
      const found = result.entries.find((e) => e.dodId === id)!;
      expect(found.warnings.length, id).toBeGreaterThan(0);
    }
    expect(result.entries.find((e) => e.dodId === "D01")!.warnings).toEqual([]);
    expect(result.entries.find((e) => e.dodId === "D01")!.implStartLine).toBe(42);
    expect(result.entries.find((e) => e.dodId === "D02")!.implStartLine).toBe(42);
    expect(result.entries.find((e) => e.dodId === "D02")!.implEndLine).toBe(58);
    expect(result.entries.find((e) => e.dodId === "D02")!.implSymbol).toBeNull();
    expect(result.entries.find((e) => e.dodId === "D03")!.implStartLine).toBe(42);
    expect(result.entries.find((e) => e.dodId === "D03")!.implEndLine).toBe(58);
    expect(result.entries.find((e) => e.dodId === "D03")!.implSymbol).toBe("fn");
    expect(result.warnings.some((w) => w.includes("[PHANTOM_CHECK:D05]"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("[FAILED_CHECK_CITED:D06]"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("[MISSING_IMPL_LINE:D09]"))).toBe(true);
    expect(result.warnings.some((w) => w.includes("[IMPL_LINE_OUT_OF_RANGE:D10]"))).toBe(true);
  });

  test("compatibility, deleted/binary, metadata, unfinished shape and diff overlap", () => {
    const fx = fixture();
    const ts = prepare(fx, { dod_evidence_map: {
      D01: entry("D01", { impl_location: "deleted:legacy/old.ts", test_name: "src/tests/a.test.ts::case" }),
      D02: entry("D02", { impl_location: "binary:assets/icon.png" }),
      META: entry("META", { impl_location: "SCOPE_OR_REVIEW", test_name: "SCOPE_OR_REVIEW", check_ids: [] }),
      LONG: entry("LONG", { status: "blocked", local_result: "😀".repeat(200), test_name: "src/tests/a.test.ts::case" }),
    } }, [
      "pure string",
      { id: "D01", text: "deleted" }, { id: "D02", text: "binary", evidence: "scope" },
      { id: "META", text: "meta", evidence: ["SCOPE", "review"] }, { id: "LONG", text: "😀".repeat(200) },
    ]);
    writeJson(join(fx.runDir, "scope.json"), { files: [{ status: "D", path: "legacy/old.ts" }] });
    const result = audit(fx, ts);
    expect(result.entries.map((e) => e.dodId)).toEqual(["D01", "D02", "META", "LONG"]);
    expect(result.entries.find((e) => e.dodId === "D01")!.warnings).toEqual([]);
    expect(result.entries.find((e) => e.dodId === "D02")!.warnings).toEqual([]);
    expect(result.entries.find((e) => e.dodId === "META")!.warnings).toEqual([]);
    const long = result.unfinishedDodMap.get("LONG") as PyDict;
    expect([...long.keys()]).toEqual(["status", "contract_text", "impl_location", "test_name", "failed_checks", "local_result", "warnings"]);
    expect([...(long.get("contract_text") as string)].length).toBe(160);
    expect([...(long.get("local_result") as string)].length).toBe(180);
    writeJson(join(fx.runDir, "executor-report.json"), { dod_evidence_map: [entry("D01", { impl_location: "src/pkg/a.ts:l43", test_name: "src/tests/a.test.ts::case" })] });
    const overlap = auditDodEvidenceMap({ repo: fx.repo }, new Map(), fx.runDir, fx.workspace);
    expect(overlap.entries[0]!.implInCandidateDiff).toBe(true);
    expect(overlap.entries[0]!.warnings).toEqual([]);

    writeJson(join(fx.runDir, "executor-report.json"), { dod: [{ id: "OLD", status: "blocked", note: "x" }, "skip", { id: "OK", status: "done" }] });
    const old = auditDodEvidenceMap({ repo: fx.repo }, ts, fx.runDir);
    expect(old.hasStructuredEvidence).toBe(false);
    expect(old.entries).toEqual([]);
    expect(old.warnings).toEqual([]);
    expect([...old.unfinishedDodMap.keys()]).toEqual(["OLD"]);
    expect(() => auditDodEvidenceMap({ repo: fx.repo }, new Map(), join(fx.root, "missing"))).not.toThrow();
  });

  test("map outer-key fallback, zero/negative line specs, normalized diff paths, and non-done path resolution", () => {
    const fx = fixture();
    writeFileSync(join(fx.workspace, "pkg", "only.test.ts"), "test('only', () => {});\n");
    const ts = prepare(fx, {
      dod_evidence_map: {
        D01: { dod_id: "", id: "  ", status: "done", impl_location: "./src\\pkg\\a.ts:L41-L42#run", test_name: "src/tests/a.test.ts::case", check_ids: ["V01"], local_result: "line1\r\nline2" },
        D02: { dod_id: "", id: "D02", status: "done", impl_location: "src/pkg/a.ts:10-0", test_name: "src/tests/a.test.ts::case", check_ids: ["V01"], local_result: "ok" },
        D03: { status: "done", impl_location: "src/pkg/a.ts:-5", test_name: "src/tests/a.test.ts::case", check_ids: ["V01"], local_result: "ok" },
        D04: { status: "done", impl_location: "src/pkg/a.ts:20-10", test_name: "src/tests/a.test.ts::case", check_ids: ["V01"], local_result: "ok" },
        D05: { status: "blocked", impl_location: "src/pkg/a.ts:12", test_name: "src/pkg/only.test.ts::only", check_ids: ["V01"], local_result: "pending" },
      },
    }, [
      { id: "D01", text: "outer key fallback and normalized diff overlap" },
      { id: "D02", text: "zero end line rejected" },
      { id: "D03", text: "negative start line rejected" },
      { id: "D04", text: "reversed range out of range" },
      { id: "D05", text: "blocked entry stripped test path" },
    ]);
    const result = audit(fx, ts);
    const byId = new Map(result.entries.map((e) => [e.dodId, e]));
    expect(byId.get("D01")!.warnings).toEqual([]);
    expect(byId.get("D01")!.implInCandidateDiff).toBe(true);
    expect(byId.get("D01")!.localResult).toBe("line1\r\nline2");
    expect(byId.get("D02")!.warnings).toEqual(["[MISSING_IMPL_LINE:D02] impl_location（src/pkg/a.ts:10-0）缺少具体行号 file:line"]);
    expect(byId.get("D03")!.warnings).toEqual(["[MISSING_IMPL_LINE:D03] impl_location（src/pkg/a.ts:-5）缺少具体行号 file:line"]);
    expect(byId.get("D04")!.warnings).toEqual(["[IMPL_LINE_OUT_OF_RANGE:D04] impl_location 行号超出 src/pkg/a.ts 实际总行数 58"]);
    expect(byId.get("D05")!.warnings).toEqual([]);
    expect(byId.get("D05")!.implFile).toBe("src/pkg/a.ts");
    expect(byId.get("D05")!.testFile).toBe("pkg/only.test.ts");
  });
});

function taskState(fx: ReturnType<typeof fixture>, ts: PyDict): PyDict {
  const task = "T122";
  ts.set("task", task);
  ts.set("title", "Probe");
  ts.set("contract_task", "t122");
  ts.set("tier", "L2");
  ts.set("jev_mode", "advisory");
  ts.set("exec", new Map<string, PyValue>([["run_dir", fx.runDir], ["check_exit", 0]]));
  ts.set("stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["fields", new Map()]])]]));
  ts.set("gate_post", new Map());
  ts.set("jev", new Map());
  ts.set("workspaces", new Map<string, PyValue>([[`post-${fx.runDir.split(/[\\/]/u).at(-1)}`, new Map<string, PyValue>([["path", fx.workspace]])]]));
  ts.set("audit_history", []);
  ts.set("notes", []);
  ts.set("reworks", new Map());
  ts.set("oracle", new Map());
  ts.set("audit_pre", new Map());
  ts.set("audit_post", new Map());
  return ts;
}

async function captureJev(fx: ReturnType<typeof fixture>, ts: PyDict): Promise<{ states: PyDict[]; contexts: PyDict[] }> {
  const states: PyDict[] = [];
  const contexts: PyDict[] = [];
  await runJev(fx.hub, ts, "6j-jev", { ...REAL_EXEC_DEPS,
    loadLockedBatteries: (pluginDir) => REAL_EXEC_DEPS.loadLockedBatteries(join(dirname(fileURLToPath(import.meta.url)), "../../../../plugins/decisions")),
    ask: async (_settings, _ledger, _battery, state, context) => {
    states.push(state as PyDict);
    contexts.push(context);
    return new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.77]])]])], ["latency_ms", 1n]]);
  } }, { nowMs: () => 1000 });
  return { states, contexts };
}

describe("JEV and final audit integration", () => {
  test("Pass 1 injects audited warnings; old report leaves state untouched; post prompt has table", async () => {
    const fx = fixture();
    const ts = taskState(fx, prepare(fx, { dod_evidence_map: [entry("D01", { impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case" }), entry("D02", { check_ids: ["V02"], local_result: "😀".repeat(3000), impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case" })] },
      [{ id: "D01", text: "one" }, { id: "D02", text: "two" }]));
    const captured = await captureJev(fx, ts);
    expect(captured.contexts[0]!.size).toBe(2);
    expect([...captured.contexts[0]!.keys()]).toEqual(["task", "stage"]);
    const report = captured.states[0]!.get("executor_report") as PyDict;
    const text = report.get("text") as string;
    expect([...text].length).toBeLessThanOrEqual(4500);
    expect(text).toMatch(/^## dod_evidence_map[(（]内核校对[,，]\s*warnings 优先[)）]/);
    expect(text).toContain("[FAILED_CHECK_CITED:D02]");
    expect(text).toContain("D01: status=done");
    expect(report.has("dod_evidence_map")).toBe(true);
    const observations = captured.states[0]!.get("observations") as PyDict;
    expect(observations.get("dod_evidence_warnings")).toContain("[FAILED_CHECK_CITED:D02] 引用的检查 V02 在内核 check --fresh 中实际未通过");
    expect(observations.get("unfinished_dod_ids")).toEqual(["D02"]);

    const post = turnPrompt(fx.hub, ts, "audit-sonnet", "T122-7-audit-post", [], fx.workspace);
    expect(post).toContain("## 执行端 DoD 证据映射预核查表（dod_evidence_map，内核已校对行号与检查结果）");
    expect(post).toContain("`src/pkg/a.ts`:L1");
    expect(post).toContain("`src/tests/a.test.ts`::case");
    expect(post).toContain("V01(passed)");
    expect(post).toContain("V02(failed_or_missing)");
    expect(post).toContain("[告警] 内核穿帮提示：");
    expect(turnPrompt(fx.hub, ts, "audit-sonnet", "T122-4-audit-pre", [], fx.workspace)).not.toContain("## 执行端 DoD 证据映射预核查表");

    writeJson(join(fx.runDir, "executor-report.json"), { dod: [{ id: "OLD", status: "blocked", note: "x" }] });
    const old = await captureJev(fx, ts);
    const oldMap = old.states[0]!.get("executor_report") as PyDict;
    expect(oldMap.get("text")).not.toContain("dod_evidence_map");
    expect(oldMap.has("dod_evidence_map")).toBe(false);
    expect((old.states[0]!.get("observations") as PyDict).has("dod_evidence_warnings")).toBe(false);
    expect(turnPrompt(fx.hub, ts, "audit-sonnet", "T122-7-audit-post", [], fx.workspace)).not.toContain("## 执行端 DoD 证据映射预核查表");
  });

  test("Pass 2 prioritizes warned DoD and physically isolates each slice", async () => {
    const fx = fixture();
    const ts = taskState(fx, prepare(fx, { dod_evidence_map: [entry("D01", { impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case" }), entry("D02", { check_ids: ["V02"], impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case" })] },
      [{ id: "D01", text: "one" }, { id: "D02", text: "two" }]));
    const dodAudit = audit(fx, ts);
    const states: PyDict[] = [];
    const settings = settingsFromConfig(new Map());
    const battery = new Map<string, PyValue>([["id", "report-screen"], ["version", "1"], ["questions", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"]])]])]]);
    const state = new Map<string, PyValue>([
      ["definition_of_done", [new Map<string, PyValue>([["id", "D01"], ["text", "one"], ["evidence", []]]), new Map<string, PyValue>([["id", "D02"], ["text", "two"], ["evidence", []]])]],
      ["executor_report", new Map<string, PyValue>([["text", "D02: bad\nD01: good"]])],
      ["observations", new Map<string, PyValue>([["changed_files", ["pkg/a.ts"]]])],
    ]);
    const report = new Map<string, PyValue>([["dod_evidence_map", new Map<string, PyValue>([
      ["D01", new Map<string, PyValue>([["status", "done"]])], ["D02", new Map<string, PyValue>([["status", "done"]])],
    ])]]);
    await runCoarseToFineProbing({ suffix: "6j-jev", battery, state, pass1Result: new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.77]])]])]]),
      executorReportJson: report, patchText: "", settings, ledger: join(fx.root, "ledger"), context: new Map(), dodAudit,
      deadlineMs: Date.now() + 10000, probeWatermark: 0, effectiveReview: 0.8,
      ask: async (_s, _l, _b, outbound, context) => {
        if (context.has("slice_id") && pyGet(context, "slice_axis") === "dod") states.push(outbound as PyDict);
        return new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.10]])]])]]);
      } });
    expect(states.length).toBeGreaterThanOrEqual(2);
    expect(states[0]!.get("definition_of_done")).toEqual([new Map<string, PyValue>([["id", "D02"], ["text", "two"], ["evidence", []]])]);
    expect((states[0]!.get("executor_report") as PyDict).get("text")).toContain("D02:");
    expect((states[0]!.get("executor_report") as PyDict).get("text")).not.toContain("D01:");
    expect(((states[0]!.get("observations") as PyDict).get("dod_evidence_warnings") as string[]).every((w) => w.includes("D02"))).toBe(true);
    expect((states[1]!.get("executor_report") as PyDict).get("text")).toContain("D01:");
    expect((states[1]!.get("executor_report") as PyDict).get("text")).not.toContain("D02:");
  });

  test("Pass 2 supports array-shaped dod_evidence_map, ignores dodAudit on 3j-jev, and sanitizes multiline local_result", async () => {
    const fx = fixture();
    const ts = taskState(fx, prepare(fx, {
      dod_evidence_map: [
        entry("D01", { impl_location: "src/pkg/a.ts:1", test_name: "src/tests/a.test.ts::case", local_result: "ok\r\nline2" }),
        entry("D02", { status: "not_done", check_ids: [], impl_location: "", test_name: "", local_result: "blocked\nreason" }),
      ],
    }, [{ id: "D01", text: "one" }, { id: "D02", text: "two" }]));
    const dodAudit = audit(fx, ts);
    const captured6j: PyDict[] = [];
    const settings = settingsFromConfig(new Map());
    const battery = new Map<string, PyValue>([["id", "report-screen"], ["version", "1"], ["questions", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"]])]])]]);
    const state = new Map<string, PyValue>([
      ["definition_of_done", [new Map<string, PyValue>([["id", "D01"], ["text", "one"], ["evidence", []]]), new Map<string, PyValue>([["id", "D02"], ["text", "two"], ["evidence", []]])]],
      ["executor_report", new Map<string, PyValue>([["text", "summary"]])],
      ["observations", new Map<string, PyValue>([["changed_files", ["pkg/a.ts"]]])],
    ]);
    const arrayReport = new Map<string, PyValue>([["dod_evidence_map", [
      new Map<string, PyValue>([["dod_id", "D01"], ["status", "done"], ["local_result", "ok\r\nline2"]]),
      new Map<string, PyValue>([["dod_id", "D02"], ["status", "not_done"], ["local_result", "blocked\nreason"]]),
    ]]]);
    await runCoarseToFineProbing({
      suffix: "6j-jev", battery, state,
      pass1Result: new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.77]])]])]]),
      executorReportJson: arrayReport, patchText: "", settings, ledger: join(fx.root, "ledger"), context: new Map(), dodAudit,
      deadlineMs: Date.now() + 10000, probeWatermark: 0, effectiveReview: 0.8,
      ask: async (_s, _l, _b, outbound, context) => {
        if (context.has("slice_id")) captured6j.push(outbound as PyDict);
        return new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([["claims_unsupported", new Map<string, PyValue>([["type", "noul"], ["noul", 0.10]])]])]]);
      },
    });
    // D01 is the only done DoD without warnings, so single-slice < 2 does not probe unless >= 2 candidates; let's verify Pass 1 & prompt newline sanitization:
    expect(captured6j.length).toBe(0);

    const pass1Captured = await captureJev(fx, ts);
    const pass1Text = (pass1Captured.states[0]!.get("executor_report") as PyDict).get("text") as string;
    expect(pass1Text).toContain("local_result=ok line2");
    expect(pass1Text).toContain("local_result=blocked reason");
    const postPrompt = turnPrompt(fx.hub, ts, "audit-sonnet", "T122-7-audit-post", [], fx.workspace);
    expect(postPrompt).toContain("自述：ok line2");
    expect(postPrompt).toContain("自述：blocked reason");

    const captured3jIds: string[] = [];
    const battery3j = new Map<string, PyValue>([["id", "contract-screen"], ["version", "1"], ["questions", new Map<string, PyValue>([["direction_mismatch", new Map<string, PyValue>([["type", "noul"]])]])]]);
    await runCoarseToFineProbing({
      suffix: "3j-jev", battery: battery3j, state,
      pass1Result: new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([["direction_mismatch", new Map<string, PyValue>([["type", "noul"], ["noul", 0.77]])]])]]),
      executorReportJson: arrayReport, patchText: "", settings, ledger: join(fx.root, "ledger"), context: new Map(),
      dodAudit: { ...dodAudit, entries: dodAudit.entries.map((e, idx) => idx === 1 ? { ...e, warnings: ["[WARN:D02] synthetic"] } : e), warnings: ["[WARN:D02] synthetic"] },
      deadlineMs: Date.now() + 10000, probeWatermark: 0, effectiveReview: 0.8,
      ask: async (_s, _l, _b, _outbound, context) => {
        if (context.has("slice_id")) captured3jIds.push(String(context.get("slice_id")));
        return new Map<string, PyValue>([["status", "answered"], ["answers", new Map<string, PyValue>([["direction_mismatch", new Map<string, PyValue>([["type", "noul"], ["noul", 0.10]])]])]]);
      },
    });
    expect(captured3jIds).toEqual(["D01", "D02"]);
  });
});
