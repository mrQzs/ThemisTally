import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initFileAttributes } from "@themis/base/native";
import { pyGet } from "@themis/base/pyfmt";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { issueLaunchTicket } from "@themis/broker/ticket";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import type { V2LaunchManifest } from "@themis/contracts/quizs/v2-launch-manifest";
import { collect } from "../src/collect.ts";
import { hydrateExecutorReportWithScope } from "../src/collect.ts";
import { extractReport, salvageUnclosedJsonFenceBlock } from "../src/events.ts";
import { writeText } from "../src/evidence.ts";
import { TEMPLATE, renderInstruction } from "../src/instruction.ts";
import { QUIZS_INSTRUCTION_EDITS, renderQuizsInstruction } from "../src/instruction-quizs.ts";
import { Repo, readJsonOr } from "../src/repo.ts";
import { appendDirectExecutorReportBlock } from "../src/run-quizs.ts";
import type { DecisionSession } from "../src/run-health.ts";

const REPORT_PREFIXES = [
  "## 最后一条消息必须是执行报告", "只输出一份报告：", "然后给出一个 JSON 代码块",
  "`interpretations` 列出", '  "executor_status": ',
];
const SLIM = {
  executor_status: "completed",
  dod_evidence_map: { D01: { status: "done", impl_location: "ts/a.ts:1-2#f", test_name: "t.ts::x", check_ids: ["V01"], local_result: "exit=0" } },
};
const py = (value: unknown): PyValue => {
  if (value instanceof Map || Array.isArray(value)) return value as PyValue;
  if (value && typeof value === "object") return new Map(Object.entries(value).map(([k, v]) => [k, py(v)]));
  return value as PyValue;
};
const plain = (value: PyValue): unknown => {
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [String(k), plain(v)]));
  if (Array.isArray(value)) return value.map(plain);
  return typeof value === "bigint" ? Number(value) : value;
};
let root = "";

beforeAll(async () => { await initFileAttributes(); });
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "themis-t121-e1-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function writeReport(report: PyValue): string {
  const dir = join(root, basename(root) + "-report");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "executor-report.json"), JSON.stringify(plain(report)), "utf8");
  return dir;
}
function reportOf(dir: string): PyDict { return readJsonOr(join(dir, "executor-report.json"), new Map()) as PyDict; }
function hydrate(report: PyValue, overrides: PyValue = new Map<string, PyValue>()): PyDict {
  const dir = writeReport(report);
  const meta = new Map<string, PyValue>([["task_id", "T121"], ["plan_version", 7n], ["attempt_id", null]]);
  hydrateExecutorReportWithScope(dir, meta, new Map<string, PyValue>([["files", [new Map<string, PyValue>([["path", "a.ts"]]), new Map<string, PyValue>([["path", "b.ts"]])]]]), new Map());
  if (overrides instanceof Map && overrides.size) {
    const merged = reportOf(dir); for (const [k, v] of overrides) merged.set(k, v);
    hydrateExecutorReportWithScope(dir, meta, new Map(), new Map());
  }
  return reportOf(dir);
}

describe("templates and salvage pure function", () => {
  it("keeps exact template prefixes and renders slim Pi/Quizs guidance", () => {
    for (const prefix of [...REPORT_PREFIXES, "11. plan.md 末尾有内核追加的 Rework 一节（"]) {
      expect(TEMPLATE.split("\n").filter((line) => line.startsWith(prefix)), prefix).toHaveLength(1);
    }
    expect(QUIZS_INSTRUCTION_EDITS.get('  "executor_status": ')).toEqual([null]);
    const meta = new Map<string, PyValue>([["task_id", "T121"], ["plan_version", 7n], ["attempt_id", "a007"], ["base_sha", "0".repeat(40)], ["worktree", root]]);
    const contract = new Map<string, PyValue>([["authorization", new Map<string, PyValue>([["executor", []]])], ["definition_of_done", [new Map<string, PyValue>([["id", "D01"], ["text", "done"], ["evidence", []]])]], ["scope", new Map<string, PyValue>([["allowed_modified_files", []], ["allowed_new_files", []], ["allowed_deleted_files", []], ["forbidden_paths", []], ["dependency_changes", "forbidden"]])], ["checks", []]]);
    const executor = new Map<string, PyValue>([["tools", ["read"]]]);
    const piText = renderInstruction(meta, contract, executor, 120n);
    const quizText = renderQuizsInstruction(meta, contract, executor, 120n, 60_000n);
    expect(piText).toContain("dod_evidence_map");
    expect(quizText).toContain("dod_evidence_map");
    expect(quizText).toContain("draft/executor-report.json");
    expect(quizText.split("\n").some((line) => line.includes('"summary":'))).toBe(false);
  });

  it("salvages only balanced original objects and tolerates at most two trailing backticks", () => {
    const object = '{"executor_status":"completed","dod_evidence_map":{"D01":{"text":"}\\\\\\\""}},"dod":[]}';
    for (const suffix of ["", " ", "`", "``\n\t"]) expect(salvageUnclosedJsonFenceBlock("```json\n" + object + suffix)).toBe(object);
    for (const text of [
      "```json\n{\"x\":1", "```json\n{\"x\":1}\n正文", "```json\n{\"x\":1}```", "```json x\n{\"x\":1}",
      "```json\n[]", "```json",  "```json\n{\"x\":1}\r正文",
    ]) expect(salvageUnclosedJsonFenceBlock(text)).toBeNull();
  });
});

describe("extractReport and direct report blocks", () => {
  it("salvages slim reports, fills interpretations, and leaves normal/legacy behavior intact", () => {
    const dir = join(root, "extract"); mkdirSync(dir);
    const text = "```json\n" + JSON.stringify(SLIM);
    const status = extractReport(text, dir);
    expect(status.get("status")).toBe("json_ok");
    expect(status.get("fence_salvaged")).toBe(true);
    expect(status.has("interpretations_missing")).toBe(false);
    expect(reportOf(dir).get("interpretations")).toEqual([]);
    const normal = join(root, "normal"); mkdirSync(normal);
    const normalStatus = extractReport("```json\n" + JSON.stringify(SLIM) + "\n```", normal);
    expect(normalStatus.has("fence_salvaged")).toBe(false);
    expect(reportOf(normal).get("interpretations")).toEqual([]);
    const legacy = join(root, "legacy"); mkdirSync(legacy);
    const legacyStatus = extractReport('```json\n{"executor_status":"completed","dod":[{"id":"D01","status":"done","note":"x"}]}\n```', legacy);
    expect(legacyStatus.get("interpretations_missing")).toBe(true);
    expect(reportOf(legacy).has("interpretations")).toBe(false);
    for (const [i, bad] of ['{"executor_status":"completed","dod_evidence_map":{}', '{"executor_status":"completed","dod_evidence_map":{}}\n正文', '{"executor_status":"completed","dod_evidence_map":{,}}', '{"dod_evidence_map":{}}', '{"executor_status":"completed"}'].entries()) {
      const d = join(root, "bad" + i); mkdirSync(d);
      expect(extractReport("```json\n" + bad, d).get("status")).toBe("no_json");
      expect(() => readFileSync(join(d, "executor-report.json"))).toThrow();
    }
    const earlier = join(root, "earlier"); mkdirSync(earlier);
    expect(extractReport('```json\n{"executor_status":"completed","dod":[]}\n```\n```json\n{"executor_status":"completed","dod":{}', earlier).has("fence_salvaged")).toBe(false);
  });

  it("appends only valid object JSON as the last block, which extractReport prefers", () => {
    const direct = JSON.stringify(SLIM);
    for (const text of ["", "  \n"]) {
      const combined = appendDirectExecutorReportBlock(text, direct);
      expect(combined.startsWith("```json\n")).toBe(true);
      const dir = join(root, "direct"); mkdirSync(dir, { recursive: true });
      expect(extractReport(combined, dir).get("status")).toBe("json_ok");
      expect(reportOf(dir).get("executor_status")).toBe("completed");
    }
    const old = '```json\n{"executor_status":"blocked","dod":[]}\n```';
    const combined = appendDirectExecutorReportBlock(old, direct);
    expect(combined.indexOf(direct)).toBeGreaterThan(combined.indexOf(old));
    const dir = join(root, "prefer"); mkdirSync(dir);
    extractReport(combined, dir); expect(reportOf(dir).get("executor_status")).toBe("completed");
    for (const bad of [null, "", " ", "{", "[]", "null", "42", '"x"']) expect(appendDirectExecutorReportBlock(old, bad)).toBe(old);
  });
});

describe("hydrate and map/dod synchronization", () => {
  it("hydrates objective fields, preserves types, and derives ordered dod entries", () => {
    const dir = writeReport(py(SLIM));
    hydrateExecutorReportWithScope(dir, new Map<string, PyValue>([["task_id", "T121"], ["plan_version", 7n], ["attempt_id", null]]), new Map([["files", [new Map([["path", "a.ts"]]), new Map([["path", "b.ts"]])]]]), new Map<string, PyValue>([["shell_commands", Array.from({ length: 12 }, (_, i) => `c${i}`)]]));
    const report = reportOf(dir);
    expect(report.get("task_id")).toBe("T121"); expect(report.get("plan_version")).toBe(7n);
    expect(report.get("attempt_id")).toBe(basename(dir)); expect(report.get("changed_files")).toEqual(["a.ts", "b.ts"]);
    expect(report.get("self_checks")).toEqual(["c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c11"]);
    for (const key of ["contract_conflicts", "interpretations", "unresolved_questions", "limitations"]) expect(report.get(key)).toEqual([]);
    const dod = report.get("dod") as PyValue[];
    expect([...(dod[0] as PyDict).keys()]).toEqual(["id", "status", "impl_location", "test_name", "check_ids", "local_result", "note"]);
    expect((dod[0] as PyDict).get("note")).toBe("[checks:V01] impl=ts/a.ts:1-2#f | test=t.ts::x | exit=0");
    const second = reportOf(dir); hydrateExecutorReportWithScope(dir, new Map(), new Map(), new Map());
    expect(plain(reportOf(dir))).toEqual(plain(second));
  });

  it("normalizes missing map fields and single-line notes without changing conflicting dod", () => {
    const dir = writeReport(new Map<string, PyValue>([
      ["executor_status", "completed"],
      ["dod_evidence_map", new Map<string, PyValue>([
        ["D01", new Map<string, PyValue>([["status", "  "], ["impl_location", "a\r\nb"], ["test_name", 4], ["local_result", null], ["check_ids", null], ["files", ["a.ts"]]])],
        ["D02", "not-an-object"],
      ])],
    ]));
    hydrateExecutorReportWithScope(dir, new Map(), new Map(), new Map());
    const report = reportOf(dir);
    const map = report.get("dod_evidence_map") as PyDict;
    const entry = map.get("D01") as PyDict;
    expect(entry.get("status")).toBe("not_done");
    expect(entry.get("impl_location")).toBe("a\r\nb");
    expect(entry.get("test_name")).toBe(4n);
    expect(entry.get("local_result")).toBe("");
    expect(entry.get("check_ids")).toEqual([]);
    expect(entry.get("files")).toEqual(["a.ts"]);
    expect(map.get("D02")).toBe("not-an-object");
    const dod = report.get("dod") as PyValue[];
    expect(dod).toHaveLength(1);
    expect((dod[0] as PyDict).get("note")).toBe("[checks:-] impl=a  b | test=- | -");
    const nullDodDir = writeReport(new Map<string, PyValue>([["dod_evidence_map", new Map()], ["dod", null]]));
    hydrateExecutorReportWithScope(nullDodDir, new Map(), new Map(), new Map());
    expect(reportOf(nullDodDir).get("dod")).toEqual([]);
    const noMap = hydrate(new Map<string, PyValue>([["executor_status", "completed"], ["dod", [new Map([["id", " "], ["impl_location", "x"]]), new Map([["id", "D01"], ["note", "legacy"]])]]]));
    expect(noMap.has("dod_evidence_map")).toBe(false);
  });

  it("replaces CR/LF with spaces in check_ids when deriving dod[].note", () => {
    const dir = writeReport(new Map<string, PyValue>([
      ["executor_status", "completed"],
      ["dod_evidence_map", new Map<string, PyValue>([
        ["D01", new Map<string, PyValue>([["status", "done"], ["impl_location", "a.ts:1#f"], ["test_name", "t.ts::x"], ["check_ids", ["V01\nV02"]], ["local_result", "ok"]])],
      ])],
    ]));
    hydrateExecutorReportWithScope(dir, new Map(), new Map(), new Map());
    const report = reportOf(dir);
    const map = report.get("dod_evidence_map") as PyDict;
    const entry = map.get("D01") as PyDict;
    // map field preserves original value with newline
    expect(entry.get("check_ids")).toEqual(["V01\nV02"]);
    // but derived dod[].note replaces CR/LF with spaces
    const dod = report.get("dod") as PyValue[];
    expect(dod).toHaveLength(1);
    const note = (dod[0] as PyDict).get("note") as string;
    expect(note).not.toContain("\n");
    expect(note).not.toContain("\r");
    expect(note).toBe("[checks:V01 V02] impl=a.ts:1#f | test=t.ts::x | ok");

    // null meta/scope, safe integer plan_version normalization, and empty-string check_ids fallback to "-"
    const edgeDir = writeReport(new Map<string, PyValue>([
      ["executor_status", "completed"],
      ["dod_evidence_map", new Map<string, PyValue>([
        ["D01", new Map<string, PyValue>([["status", "done"], ["check_ids", [""]]])],
      ])],
    ]));
    hydrateExecutorReportWithScope(edgeDir, null, null, new Map());
    const edgeNull = reportOf(edgeDir);
    expect(edgeNull.get("attempt_id")).toBe(basename(edgeDir));
    expect(edgeNull.get("changed_files")).toEqual([]);
    expect(((edgeNull.get("dod") as PyValue[])[0] as PyDict).get("note")).toBe("[checks:-] impl=- | test=- | -");

    const numVerDir = writeReport(new Map<string, PyValue>([["executor_status", "completed"]]));
    hydrateExecutorReportWithScope(numVerDir, new Map<string, PyValue>([["plan_version", 9 as unknown as PyValue]]), null, new Map());
    expect(reportOf(numVerDir).get("plan_version")).toBe(9n);
  });

  it("preserves explicit objective values and does not create missing reports", () => {
    const oldSelfChecks = [new Map<string, PyValue>([["id", "V01"], ["reported_exit_code", 0n]])];
    const explicitDod = [new Map<string, PyValue>([["id", "D01"], ["status", "done"], ["note", "keep"]])];
    const report = hydrate(new Map<string, PyValue>([
      ["executor_status", "completed"], ["task_id", "TASK"], ["plan_version", 3n], ["attempt_id", "attempt-x"],
      ["changed_files", ["keep.ts"]], ["self_checks", oldSelfChecks], ["interpretations", [new Map([["quote", "x"]])]], ["dod", explicitDod],
    ]));
    expect(report.get("task_id")).toBe("TASK"); expect(report.get("plan_version")).toBe(3n);
    expect(report.get("attempt_id")).toBe("attempt-x"); expect(report.get("changed_files")).toEqual(["keep.ts"]);
    expect(report.get("self_checks")).toEqual(oldSelfChecks); expect(report.get("interpretations")).toHaveLength(1);
    expect(report.get("dod")).toEqual(explicitDod); expect(report.has("dod_evidence_map")).toBe(false);
    const dir = join(root, "never-created"); mkdirSync(dir);
    hydrateExecutorReportWithScope(dir, new Map(), new Map(), new Map());
    expect(() => readFileSync(join(dir, "executor-report.json"))).toThrow();
  });

  it("preserves explicit valid and invalid types and absent reports", () => {
    const report = hydrate(new Map<string, PyValue>([
      ["executor_status", "completed"], ["task_id", 42], ["plan_version", "bad"], ["attempt_id", 1], ["changed_files", "bad"], ["self_checks", "bad"],
      ["interpretations", "bad"], ["unresolved_questions", null], ["limitations", []],
    ]));
    expect(report.get("task_id")).toBe(42n); expect(report.get("plan_version")).toBe("bad");
    expect(report.get("attempt_id")).toBe(1n); expect(report.get("changed_files")).toBe("bad");
    expect(report.get("self_checks")).toBe("bad"); expect(report.get("interpretations")).toBe("bad");
    expect(report.get("unresolved_questions")).toEqual([]);
    for (const raw of ["{", "[]", "null", "1"]) {
      const dir = join(root, "missing"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "executor-report.json"), raw);
      hydrateExecutorReportWithScope(dir, new Map<string, PyValue>(), new Map<string, PyValue>(), new Map<string, PyValue>());
      expect(readFileSync(join(dir, "executor-report.json"), "utf8")).toBe(raw);
    }
  });

  it("converts unique array evidence, preserves extras, and keeps conflicts and legacy dod unchanged", () => {
    const item = { dod_id: " D01 ", status: "done", files: ["a.ts"], check_ids: ["V01", 2] };
    const converted = hydrate(new Map<string, PyValue>([["executor_status", "completed"], ["dod_evidence_map", [py(item), py(item), py({ dod_id: " " }), py({}), 1]]]));
    const map = converted.get("dod_evidence_map") as PyDict;
    expect([...map.keys()]).toEqual(["D01"]); expect((map.get("D01") as PyDict).get("files")).toEqual(["a.ts"]);
    expect((map.get("D01") as PyDict).get("check_ids")).toEqual(["V01"]);
    expect(((converted.get("dod") as PyValue[])[0] as PyDict).get("note")).toBe("[checks:V01] impl=- | test=- | -");
    const invalid = hydrate(new Map<string, PyValue>([["executor_status", "completed"], ["dod_evidence_map", [py({ dod_id: "" })]]]));
    expect(invalid.get("dod_evidence_map")).toEqual([py({ dod_id: "" })]); expect(invalid.has("dod")).toBe(false);
    const conflictDod = [new Map<string, PyValue>([["id", "D01"], ["status", "blocked"], ["note", "old"]])];
    const conflict = hydrate(new Map<string, PyValue>([["executor_status", "completed"], ["dod_evidence_map", new Map<string, PyValue>([["D01", py({ status: "done" })]])], ["dod", conflictDod]]));
    expect(plain(conflict.get("dod") ?? null)).toEqual(plain(conflictDod)); expect((conflict.get("dod_evidence_map") as PyDict).has("D01")).toBe(true);
    const legacyItem = new Map<string, PyValue>([["id", "D01"], ["status", "done"], ["impl_location", "a.ts:1#f"]]);
    const legacy = hydrate(new Map<string, PyValue>([["executor_status", "completed"], ["dod", [legacyItem, py({ id: " D01 ", impl_location: "later" })]]]));
    expect(legacy.get("dod")).toEqual([legacyItem, py({ id: " D01 ", impl_location: "later" })]);
    expect([...(legacy.get("dod_evidence_map") as PyDict).keys()]).toEqual(["D01"]);
    const traditional = hydrate(new Map<string, PyValue>([["executor_status", "completed"], ["dod", [new Map<string, PyValue>([["id", "D01"], ["status", "done"], ["note", "old"]])]]]));
    expect(traditional.has("dod_evidence_map")).toBe(false);
  });
});

function brokerFixture() {
  const dir = join(root, "broker-" + Math.random().toString(36).slice(2)); const draftDir = join(dir, "draft");
  for (const d of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(draftDir, "report.md"), "# report\n"); writeFileSync(join(draftDir, "state.md"), "# state\n");
  const db = ControlDb.open(join(dir, "control.db")); const now = utcNow();
  const attemptId = "att_" + Math.random().toString(36).slice(2); const sessionId = "sess_" + attemptId;
  const manifest: V2LaunchManifest = {
    schema_version: "2.0", launch_id: "lch_" + attemptId, project_id: "p", task_id: "T121", attempt_id: attemptId, worker_name: "exec-step", role: "executor", attempt_purpose: "STAGE",
    session_id: sessionId, phase: "EXECUTE", stage_revision: 1, state_version: 2, kernel_epoch: "epoch", fence: 1, config_revision: 1, policy_sha256: sha256Prefixed("p"), prompt_artifact_id: "a", context_artifact_ids: [],
    source_manifest_sha256: sha256Prefixed("s"), role_tools: [...V2_TOOLS], read_roots: ["src", "build", "tmp", "draft"], write_rules: [{ root: "draft", pattern: "**", actions: ["create", "modify"] }], deny_rules: [], backend_profile: "TOOLS_ONLY",
    provider_ref: "loopback-sse", model_id: "v", requested_thinking_level: "off", degradation_policy: "reject", limits: { timeout_ms: 60000, command_timeout_ms: 10000, memory_limit_bytes: 536870912, pids_limit: 32, max_tool_calls: 64, max_inference_calls: 16, log_limit_bytes: 1048576, total_log_limit_bytes: 4194304, context_budget_tokens: 32000, output_budget_tokens: 4096 }, inbox_msg_ids: [], carry_source: null, runner_profiles: {},
  };
  const sha = sha256Prefixed(canonicalJson(manifest));
  db.db.prepare("INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES('T121','p','EXECUTE','ACTIVE',1,2,1,0,?,'{}',?,?)").run(manifest.policy_sha256, now, now);
  db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?,?,?,?)").run(sessionId, "T121", "executor", now);
  db.db.prepare("INSERT INTO attempts(attempt_id,task_id,session_id,worker_id,role,phase,stage_revision,fence,kernel_epoch,lease_deadline_mono_ms,grant_manifest_sha256,workspace_generation,workspace_sha256,status,slot_released,created_at) VALUES(?,?,?,'w','executor','EXECUTE',1,1,'epoch',?,?,0,?,'ALLOCATED',0,?)").run(attemptId, "T121", sessionId, Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);
  const adj = new BrokerAdjudicator({ controlDb: db, repoRoot: dir, kernelEpoch: "epoch", hubSchemasDir: join(process.cwd(), "..", "scripts", "hub", "schemas") });
  adj.registerAttempt({ manifest, launchManifestSha256: sha, roots: { src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft: draftDir }, turnDeadlineMonoMs: Math.floor(performance.now()) + 60000, requireRoleSchemaValidation: true });
  const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch: "epoch", grantManifestSha256: sha });
  return { dir, draftDir, db, adj, attemptId, ticket, peer: { clientPid: process.pid, processStartId: "t121" }, sha };
}

describe("broker same-turn executor report validation", () => {
  it("rejects every invalid shape recoverably, then accepts repaired report and ignores QUESTION", async () => {
    const f = brokerFixture();
    try {
      const boot = await f.adj.handleRpc("worker.bootstrap", { ticket: f.ticket.plaintextToken, pid: process.pid, process_start_id: "t121", launch_manifest_sha256: f.sha }, f.peer);
      expect("error" in boot).toBe(false);
      const send = async (disposition: string) => {
        const result = await f.adj.handleRpc("worker.tool", { attempt_id: f.attemptId, kernel_epoch: "epoch", fence: 1, call_id: "c", accepted_response_id: "r", call_index: 0, operation_key: "op_" + Math.random(), tool: "mail_send", arguments: { to: "womovie-c8", kind: disposition === "DELIVERED" ? "DELIVERY" : "QUESTION", disposition, summary: "x", verification: "x", deviation: "无", decision_needed: "无", evidence_ids: [], candidate_manifest_sha256: "sha256:" + "0".repeat(64) } }, f.peer);
        return result.result as { ok: boolean; code?: string; error?: { message: string; retryable?: boolean }; retryable?: boolean };
      };
      const bad = ["{", "", "  ", "[]", "null", "42", '{"dod_evidence_map":[]}', '{"dod_evidence_map":null}', '{"dod_evidence_map":"x"}'];
      for (const raw of bad) {
        writeFileSync(join(f.draftDir, "executor-report.json"), raw);
        const res = await send("DELIVERED");
        expect(res.ok).toBe(false); expect(res.code).toBe("VALIDATION_REJECTED"); expect(res.retryable ?? res.error?.retryable).toBe(true);
        expect(res.error?.message).toBe("draft/executor-report.json must be a valid JSON object");
        expect((f.db.db.prepare("SELECT status FROM attempts WHERE attempt_id=?").get(f.attemptId) as { status: string }).status).toBe("RUNNING");
        expect(f.db.getTerminalOutboxMessage(f.attemptId) ?? null).toBeNull();
      }
      writeFileSync(join(f.draftDir, "executor-report.json"), JSON.stringify(SLIM));
      const ok = await send("DELIVERED"); expect(ok.ok).toBe(true); expect(f.db.getTerminalOutboxMessage(f.attemptId) ?? null).not.toBeNull();
    } finally { f.db.close(); }
    const q = brokerFixture();
    try {
      await q.adj.handleRpc("worker.bootstrap", { ticket: q.ticket.plaintextToken, pid: process.pid, process_start_id: "t121", launch_manifest_sha256: q.sha }, q.peer);
      writeFileSync(join(q.draftDir, "executor-report.json"), "{");
      const res = await q.adj.handleRpc("worker.tool", { attempt_id: q.attemptId, kernel_epoch: "epoch", fence: 1, call_id: "c", accepted_response_id: "r", call_index: 0, operation_key: "op_q", tool: "mail_send", arguments: { to: "womovie-c8", kind: "QUESTION", disposition: "QUESTION", summary: "x", verification: "x", deviation: "无", decision_needed: "无", evidence_ids: [], candidate_manifest_sha256: null } }, q.peer);
      expect((res.result as { ok: boolean }).ok).toBe(true);
    } finally { q.db.close(); }
  });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "NUL" } }).trim();
}

describe("real collect integration", () => {
  it("salvages, hydrates before report screen, and preserves legacy direct reports", async () => {
    const repoDir = join(root, "repo"); const workDir = join(root, "worktree"); mkdirSync(repoDir);
    git(repoDir, "init", "-q"); git(repoDir, "config", "user.email", "test@example.invalid"); git(repoDir, "config", "user.name", "Test");
    writeFileSync(join(repoDir, "README.md"), "# test\n"); git(repoDir, "add", "-A"); git(repoDir, "commit", "-q", "-m", "init");
    const baseSha = git(repoDir, "rev-parse", "HEAD"); git(repoDir, "worktree", "add", "-q", "-b", "att-001", workDir, baseSha);
    const runDir = join(repoDir, ".agent", "runs", "T121", "attempt-001"); mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "meta.json"), JSON.stringify({ task_id: "T121", plan_version: 7, attempt_id: "attempt-001", base_sha: baseSha, worktree: workDir, repository: repoDir }));
    writeFileSync(join(runDir, "contract.json"), JSON.stringify({ scope: { allowed_modified_files: ["**"], allowed_new_files: ["**"], allowed_deleted_files: [], forbidden_paths: [] }, checks: [], budget: { max_wall_seconds: 120 }, authorization: { executor: [] }, executor: { role: "execution", provider: "stepfun", model: "step-5", thinking: "high", tools: [] } }));
    writeFileSync(join(runDir, "executor.json"), JSON.stringify({ provider: "stepfun", model: "step-5", thinking: "high", tools: [] }));
    writeText(join(runDir, "plan.md"), "# T121\n"); writeText(join(runDir, "state.txt"), "RUNNING\n");
    writeFileSync(join(workDir, "changed.ts"), "export const x = 1;\n");
    const meta = new Map<string, PyValue>([["task_id", "T121"], ["plan_version", 7n], ["attempt_id", "attempt-001"], ["base_sha", baseSha], ["worktree", workDir]]);
    const contract = new Map<string, PyValue>([["scope", new Map([["allowed_modified_files", ["**"]], ["allowed_new_files", ["**"]], ["allowed_deleted_files", []], ["forbidden_paths", []]])], ["definition_of_done", []], ["authorization", new Map([["executor", []]])]]);
    const runInfo = new Map<string, PyValue>([
      ["exit_code", 0n], ["timed_out", false], ["wall_seconds", 1.25],
      ["broker_summary", new Map<string, PyValue>([["shell_commands", Array.from({ length: 12 }, (_, i) => `c${i}`)], ["assistant_messages", 1n], ["ok", true]])],
      ["broker_final_text", "```json\n" + JSON.stringify(SLIM)],
    ]);
    let captured: PyValue = null;
    const session: DecisionSession = { mode: "test", batteries: new Map([["report-screen", { thresholds: new Map() }]]), records: [], settings: { model: "test" }, async ask(_battery, state) { captured = state; return new Map(); } };
    const repo = new Repo(repoDir);
    const finalState = await collect(repo, runDir, meta, contract, new Map(), runInfo, () => session, { reportScreen: () => null });
    expect(finalState, readFileSync(join(runDir, "summary.md"), "utf8")).toBe("NEEDS_REVIEW");
    const status = readJsonOr(join(runDir, "report-status.json"), new Map()) as PyDict;
    expect(status.get("status")).toBe("json_ok"); expect(status.get("fence_salvaged")).toBe(true); expect(status.has("interpretations_missing")).toBe(false);
    const report = reportOf(runDir); expect(report.get("plan_version")).toBe(7n); expect(report.get("changed_files")).toEqual((pyGet(readJsonOr(join(runDir, "scope.json"), new Map()), "files") as PyValue[]).map((x) => pyGet(x, "path")));
    expect(report.get("self_checks")).toEqual(["c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c11"]);
    const evidence = pyGet(pyGet(captured as unknown as PyDict, "executor_report"), "dod_evidence_map"); expect(evidence instanceof Map).toBe(true); expect((evidence as PyDict).has("D01")).toBe(true);
    rmSync(runDir, { recursive: true }); mkdirSync(runDir, { recursive: true });
    writeFileSync(join(runDir, "meta.json"), JSON.stringify({ task_id: "T121", plan_version: 7, attempt_id: "attempt-001", base_sha: baseSha, worktree: workDir, repository: repoDir }));
    writeFileSync(join(runDir, "contract.json"), JSON.stringify({ scope: { allowed_modified_files: ["**"], allowed_new_files: ["**"], allowed_deleted_files: [], forbidden_paths: [] }, checks: [], budget: { max_wall_seconds: 120 }, authorization: { executor: [] }, executor: { role: "execution", provider: "stepfun", model: "step-5", thinking: "high", tools: [] } }));
    writeFileSync(join(runDir, "executor.json"), JSON.stringify({ provider: "stepfun", model: "step-5", thinking: "high", tools: [] }));
    writeText(join(runDir, "plan.md"), "# T121\n"); writeText(join(runDir, "state.txt"), "RUNNING\n");
    const oldDod = [{ id: "D01", status: "done", note: "old" }]; writeFileSync(join(runDir, "executor-report.json"), JSON.stringify({ executor_status: "completed", dod: oldDod }));
    runInfo.set("broker_final_text", ""); captured = null;
    expect(await collect(repo, runDir, meta, contract, new Map(), runInfo, () => session, { reportScreen: () => null })).toBe("NEEDS_REVIEW");
    const legacy = reportOf(runDir); expect(legacy.has("dod_evidence_map")).toBe(false); expect(plain(legacy.get("dod") ?? null)).toEqual(oldDod); expect(legacy.get("task_id")).toBe("T121");
    expect((readJsonOr(join(runDir, "report-status.json"), new Map()) as PyDict).get("status")).toBe("missing");
  }, 15000);
});
