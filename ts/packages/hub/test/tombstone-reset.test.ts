// T106 P2: 墓志铭断链重置、轨道 A 排雷注入与首轮直退真实模块测试
import { describe, expect, test, afterEach } from "bun:test";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { initFileAttributes } from "@themis/base/native";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import {
  normalizedPatchSha256,
  attemptCheckSnapshot,
  analyzeExecConvergence,
  validateTombstone,
} from "@themis/hub/tombstone";
import { guard, routineMoves } from "@themis/hub/taskstate";
import { readDraftDeliverable } from "@themis/hub/turn";
import { renderLetter } from "@themis/hub/letters";
import { Hub } from "@themis/hub/mailbox";
import { Engine } from "@themis/hub/engine";
import { REAL_EXEC_DEPS, startRework, startTombstoneReset, type ExecDeps } from "@themis/hub/runexec";
import { normativeContractSha256 } from "@themis/hub/normative";
import { turnPrompt, outputSpec } from "@themis/hub/prompt";
import { STAGE_ORDER } from "@themis/hub/constants";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { canonicalJson } from "@themis/base/jcs";
import type { V2LaunchManifest } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import type { PeerIdentity } from "@themis/broker/ipc";
import { issueLaunchTicket } from "@themis/broker/ticket";
import { utcNow } from "@themis/base/clock";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");

initFileAttributes();

function git(root: string, ...args: string[]): string {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
  return result.stdout.trim();
}

function initGitRepo(dir: string): void {
  spawnSync("git", ["init", "-q"], { cwd: dir, stdio: "pipe" });
  spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "pipe" });
  spawnSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "pipe" });
}

// ============================================================================
// D01: 收敛/回归/死锁分析
// ============================================================================

describe("D01: 收敛/回归/死锁分析", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function fixture() {
    const root = mkdtempSync(join(tmpdir(), "t106-d01-")); roots.push(root);
    const runs = join(root, ".agent", "runs", "t106");
    const contract = new Map<string, PyValue>([["version", 2n], ["written_version", 2n]]);
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T106"], ["contract_task", "t106"], ["contract", contract], ["audit_post", new Map<string, PyValue>()],
    ]);
    return { root, runs, ts };
  }

  function putAttempt(
    runs: string,
    name: string,
    results: Array<Record<string, unknown>>,
    options: { version?: number; scope?: number; patch?: string; state?: string } = {},
  ) {
    const dir = join(runs, name); mkdirSync(join(dir, "checks", "01"), { recursive: true });
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ plan_version: options.version ?? 2 }));
    writeFileSync(join(dir, "state.json"), JSON.stringify({ state: options.state ?? "REVISE" }));
    writeFileSync(join(dir, "checks", "01", "checks.json"), JSON.stringify({ results }));
    writeFileSync(join(dir, "scope.json"), JSON.stringify({ violations: Array(options.scope ?? 0).fill({ path: "x" }) }));
    writeFileSync(join(dir, "candidate.patch"), options.patch ?? "same patch\n");
    return dir;
  }

  const item = (id: string, status?: string): Record<string, unknown> => ({
    id,
    argv: ["pytest", "tests/test_gate_t106_baseline.py", "-q"],
    ...(status === undefined ? {} : { status }),
  });

  test("normalizedPatchSha256: CRLF 与临时 index 头不影响哈希", () => {
    const a = "diff --git a/x b/x\r\nindex 111..222 100644\r\n--- a/x\r\n+++ b/x\r\n@@ -1 +1 @@\r\n-old\r\n+new\r\n";
    const b = "diff --git a/x b/x\nindex aaa..bbb 100644\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new";
    expect(normalizedPatchSha256(a)).toBe(normalizedPatchSha256(b));
    expect(normalizedPatchSha256("")).toBe("EMPTY");
    expect(normalizedPatchSha256("  \r\n\t")).toBe("EMPTY");
    expect(normalizedPatchSha256("diff --git a/x b/x\nindex 1..2 100644\n")).toBe("EMPTY");
  });

  test("attemptCheckSnapshot: 记录日志与范围违规（兼容显式 log 字段与默认 item.log）", () => {
    const f = fixture();
    const dir = putAttempt(f.runs, "attempt-001", [
      item("G01", "passed"),
      { id: "V01", status: "failed", argv: ["bun", "run", "typecheck"], log: "01/V01.log" },
      item("V02"),
    ], { scope: 2 });
    writeFileSync(join(dir, "checks", "01", "V01.log"), "real V01 failure\n");
    writeFileSync(join(dir, "checks", "01", "item.log"), "real V02 failure\n");
    const snap = attemptCheckSnapshot(dir);
    expect([...snap.passedIds]).toEqual(["G01"]);
    expect([...snap.failedIds].sort()).toEqual(["V01", "V02"]);
    expect(snap.scopeViolationCount).toBe(2);
    expect(snap.failedChecks).toHaveLength(2);
    expect(snap.failedChecks.find((c) => c.id === "V01")?.logText).toBe("real V01 failure\n");
    expect(snap.failedChecks.find((c) => c.id === "V02")?.logText).toBe("real V02 failure\n");
  });

  test("analyzeExecConvergence: 版本过滤、回归、死锁、严格递减与 IN_PROGRESS/ABANDONED 过滤", () => {
    const f = fixture();
    putAttempt(f.runs, "attempt-001", [item("G01", "passed"), item("V01", "failed")], { version: 1 });
    putAttempt(f.runs, "attempt-002", [item("G01", "passed"), item("V01", "failed")]);
    putAttempt(f.runs, "attempt-003", []);
    putAttempt(f.runs, "attempt-004", [item("G01", "failed"), item("V01", "passed")]);
    putAttempt(f.runs, "attempt-005", [item("G01", "failed"), item("V01", "failed")], { scope: 1 });
    putAttempt(f.runs, "attempt-006", [item("G01", "passed")], { state: "RUNNING" });
    putAttempt(f.runs, "attempt-007", [item("G01", "passed")], { state: "ABANDONED" });
    const result = analyzeExecConvergence({ repo: f.root }, f.ts);
    expect(result.failedCheckAttempts).toBe(3);
    expect(result.hasRegression).toBe(true);
    expect(result.regressedCheckIds).toEqual(["V01"]);
    expect(result.strictlyDecreasingFailures).toBe(false);
    expect(result.lastFailureOrigin).toBe("check");

    // 死锁
    const deadlock = fixture();
    putAttempt(deadlock.runs, "attempt-001", [item("G01", "failed")], { patch: "diff --git a/x b/x\nindex 1..2 100644\n+same\n" });
    putAttempt(deadlock.runs, "attempt-002", [item("G01", "failed")], { patch: "diff --git a/x b/x\nindex 3..4 100644\n+same\n" });
    const same = analyzeExecConvergence({ repo: deadlock.root }, deadlock.ts);
    expect(same.identicalToPrevious).toBe(true);

    // 严格递减
    const decreasing = fixture();
    putAttempt(decreasing.runs, "attempt-001", [item("G01", "failed"), item("V01", "failed")], { scope: 1 });
    putAttempt(decreasing.runs, "attempt-002", [item("G01", "passed"), item("V01", "failed")]);
    const better = analyzeExecConvergence({ repo: decreasing.root }, decreasing.ts);
    expect(better.hasRegression).toBe(false);
    expect(better.strictlyDecreasingFailures).toBe(true);
  });

  test("analyzeExecConvergence: audit_post 来源（兼容中文角色名与阶段数组）", () => {
    const audit = fixture();
    putAttempt(audit.runs, "attempt-001", [item("G01", "passed")]);
    (audit.ts.get("audit_post") as Map<string, PyValue>).set("verdict", "返工");
    (audit.ts.get("audit_post") as Map<string, PyValue>).set("target", ["5-exec"]);
    expect(analyzeExecConvergence({ repo: audit.root }, audit.ts).lastFailureOrigin).toBe("audit_post");
    (audit.ts.get("audit_post") as Map<string, PyValue>).set("target", "执行端");
    expect(analyzeExecConvergence({ repo: audit.root }, audit.ts).lastFailureOrigin).toBe("audit_post");
  });
});

// ============================================================================
// D02: 墓志铭校验与反查
// ============================================================================

describe("D02: 墓志铭校验与反查", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function fixture() {
    const root = mkdtempSync(join(tmpdir(), "t106-d02-")); roots.push(root);
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "tests", "test_gate_t106_baseline.py"), "# lock\nassert True\n");
    writeFileSync(join(root, "anchor.ts"), "line one\nconst usefulAnchor = 42;\nline three\n");
    initGitRepo(root);
    git(root, "add", ".");
    git(root, "commit", "-qm", "base");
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
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T106"], ["contract_task", "t106"], ["status", "active"], ["tier", "L2"], ["base_head", sha],
      ["contract", new Map<string, PyValue>([["version", 1n], ["written_version", 1n]])],
      ["oracle", new Map<string, PyValue>([["sha", sha], ["files", ["tests/test_gate_t106_baseline.py"]]])],
      ["exec", new Map<string, PyValue>([["run_dir", run], ["check_ok", false], ["attempts_left", 3n], ["status", "FAILED"]])],
      ["stages", new Map<string, PyValue>([["1-plan", stage("delivered")], ["2-contract", stage("failed")], ["5-exec", stage("failed")]])],
      ["audit_post", new Map<string, PyValue>()], ["notes", []],
    ]);
    const raw = () => new Map<string, PyValue>([
      ["schema_version", "themis.tombstone.v1"], ["task_id", "T106"], ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
      ["falsified_approaches", [new Map<string, PyValue>([["attempt", "attempt-001"], ["what_was_tried", "先假定类型可从调用处推断"], ["failed_check_id", "V01"], ["evidence_quote", "usefulAnchor has no declared type"]])]],
      ["overlooked_repo_anchors", [new Map<string, PyValue>([["file_path", "anchor.ts"], ["anchor_quote", "const usefulAnchor = 42;"], ["relevance_hint", "类型必须沿此锚点保留"]])]],
    ]);
    return { root, run, ts, raw, sha };
  }

  test("validateTombstone: 真实日志与干净基线锚点自动定位行号", () => {
    const f = fixture();
    const [record, reason] = validateTombstone({ repo: f.root }, f.ts, "5-exec", f.raw());
    expect(reason).toBeNull();
    expect(record).not.toBeNull();
    const anchors = record!.get("overlooked_repo_anchors") as Array<Map<string, PyValue>>;
    expect(anchors[0]!.get("start_line")).toBe(2);
    expect(anchors[0]!.get("end_line")).toBe(2);
  });

  test("validateTombstone: 伪造日志与伪造锚点拒收", () => {
    const f = fixture();
    const badLog = f.raw();
    ((badLog.get("falsified_approaches") as Array<Map<string, PyValue>>)[0]!).set("evidence_quote", "status says failed but no original quote");
    const [, why] = validateTombstone({ repo: f.root }, f.ts, "5-exec", badLog);
    expect(why).toContain("evidence_quote");

    const badAnchor = f.raw();
    ((badAnchor.get("overlooked_repo_anchors") as Array<Map<string, PyValue>>)[0]!).set("anchor_quote", "symbol invented by coordinator");
    expect(validateTombstone({ repo: f.root }, f.ts, "5-exec", badAnchor)[1]).toContain("anchor_quote");
  });

  test("validateTombstone: 结构/多余字段/代码围栏/轨道 A 语料隔离", () => {
    const f = fixture();
    const bads: Array<(r: Map<string, PyValue>) => void> = [
      (r) => r.set("schema_version", "themis.tombstone.v2"),
      (r) => r.set("task_id", "T106-5-exec"),
      (r) => r.set("extra", "not allowed"),
      (r) => r.set("falsified_approaches", Array(5).fill((r.get("falsified_approaches") as PyValue[])[0])),
      (r) => ((r.get("falsified_approaches") as Array<Map<string, PyValue>>)[0]!).set("what_was_tried", "```ts\nconst x = 1;\n```"),
    ];
    for (const mutate of bads) {
      const raw = f.raw();
      mutate(raw);
      const [record, reason] = validateTombstone({ repo: f.root }, f.ts, "5-exec", raw);
      expect(record).toBeNull();
      expect(typeof reason).toBe("string");
    }

    const trackA = f.raw();
    ((trackA.get("falsified_approaches") as Array<Map<string, PyValue>>)[0]!).set("evidence_quote", "合同结构校验失败：锚点未核实");
    expect(validateTombstone({ repo: f.root }, f.ts, "2-contract", trackA)[0]).not.toBeNull();
    expect(validateTombstone({ repo: f.root }, f.ts, "2-contract", f.raw())[1]).toContain("evidence_quote");
  });

  test("validateTombstone: KEEP_REWORK_CHAIN 硬门槛与轨道 A 限制", () => {
    const f = fixture();
    const keep = f.raw(); keep.set("strategy", "KEEP_REWORK_CHAIN"); keep.set("keep_chain_reason", "失败数严格下降");
    const [, gate] = validateTombstone({ repo: f.root }, f.ts, "5-exec", keep);
    expect(gate).toContain("失败检查未严格单调递减或出现了回归震荡");
    const [, trackGate] = validateTombstone({ repo: f.root }, f.ts, "2-contract", keep);
    expect(trackGate).toContain("KEEP_REWORK_CHAIN"); expect(trackGate).toContain("ORACLE_RESET_WITH_TOMBSTONE");
  });
});

// ============================================================================
// D03: 协议层与 Broker RPC
// ============================================================================

describe("D03: 协议层与 Broker RPC", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function fixture(raw?: string) {
    const root = mkdtempSync(join(tmpdir(), "t106-d03-")); roots.push(root);
    writeFileSync(join(root, "coordinator-letters.json"), "[]");
    writeFileSync(join(root, "state.md"), "state");
    if (raw !== undefined) writeFileSync(join(root, "tombstone.json"), raw);
    return root;
  }

  function record(strategy = "ORACLE_RESET_WITH_TOMBSTONE") {
    return {
      schema_version: "themis.tombstone.v1",
      task_id: "T106",
      strategy,
      falsified_approaches: [{ attempt: "attempt-001", what_was_tried: "尝试一条路径", failed_check_id: "V01", evidence_quote: "真实失败原文" }],
      overlooked_repo_anchors: [],
    };
  }

  async function deliverBroker(raw?: string) {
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
      return await adjudicator.handleRpc("worker.tool", {
        attempt_id: attemptId, kernel_epoch: kernelEpoch, fence: 1, call_id: "call_mail_1", accepted_response_id: "resp_1", call_index: 0,
        operation_key: `op_${randomUUID()}`, tool: "mail_send",
        arguments: { to: "exec-step", in_reply_to: null, kind: "HANDOFF", disposition: "HANDOFF", summary: "T106 protocol", verification: "无", deviation: "无", decision_needed: "无", evidence_ids: [], candidate_manifest_sha256: null, commit_oid: null },
      }, peer);
    } finally { controlDb.close(); }
  }

  test("readDraftDeliverable: 缺文件、合法对象、空白/非法/非对象", () => {
    const missing = readDraftDeliverable("dispatcher", fixture(undefined), "{}", "") as Map<string, PyValue>;
    expect(missing.get("letters")).toEqual([]);
    expect(missing.has("tombstone")).toBe(false);

    const valid = readDraftDeliverable("dispatcher", fixture(JSON.stringify(record())), "{}", "") as Map<string, PyValue>;
    expect(valid.has("tombstone")).toBe(true);

    for (const raw of ["  ", "{bad", "[]", "null", "42", '"text"']) {
      expect(readDraftDeliverable("dispatcher", fixture(raw), "{}", "")).toBeNull();
    }
  });

  test("Broker RPC: 真实两段式接受合法/缺文件，拒收畸形与违约 Schema 并带路径提示", async () => {
    for (const raw of [undefined, JSON.stringify(record())]) {
      const response = await deliverBroker(raw);
      const toolResult = response.result as Record<string, unknown>;
      expect(toolResult["ok"]).toBe(true);
      expect(toolResult["error"]).toBeNull();
    }
    const variants = [
      "  ", "{bad", "[]", "null", "42",
      JSON.stringify({ ...record(), extra: true }),
      JSON.stringify(record("KEEP_EVERYTHING")),
      JSON.stringify({ ...record(), schema_version: "themis.tombstone.v2" }),
    ];
    for (const raw of variants) {
      const response = await deliverBroker(raw);
      const toolResult = response.result as Record<string, unknown>;
      expect(toolResult["error"]).toBeTruthy();
      expect(JSON.stringify(response)).toContain("draft/tombstone.json");
    }
  });
});

// ============================================================================
// D04: guard/guardRework 与 Engine.deliverCoordinatorLetter 零副作用
// ============================================================================

describe("D04: guard 守卫与 Engine 投信零副作用", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function fixture() {
    const root = mkdtempSync(join(tmpdir(), "t106-d04-")); roots.push(root);
    const hub = new Hub(root); hub.ensure();
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "tests", "test_gate_t106_baseline.py"), "assert True\n");
    writeFileSync(join(root, "anchor.ts"), "first\nconst mustRead = 7;\nthird\n");
    initGitRepo(root);
    git(root, "add", ".");
    git(root, "commit", "-qm", "base");
    const sha = git(root, "rev-parse", "HEAD");
    mkdirSync(join(root, ".agent", "mailbox", "tasks", "T106-2-contract"), { recursive: true });
    writeFileSync(join(root, ".agent", "mailbox", "tasks", "T106-2-contract", "report.md"), "真实报告：合同引用缺失\n");
    const run = join(root, ".agent", "runs", "t106", "attempt-001");
    mkdirSync(join(run, "checks", "01"), { recursive: true });
    writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "failed", argv: ["bun", "run", "typecheck"] }] }));
    writeFileSync(join(run, "checks", "01", "item.log"), "真实编译错误：mustRead 未定义\n");
    writeFileSync(join(run, "candidate.patch"), "same\n");
    writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
    writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: [] }));
    const stage = (status: string) => new Map<string, PyValue>([["status", status]]);
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T106"], ["contract_task", "t106"], ["status", "active"], ["tier", "L2"], ["base_head", sha],
      ["contract", new Map<string, PyValue>([["key", "t106"], ["version", 1n], ["written_version", 1n]])],
      ["oracle", new Map<string, PyValue>([["sha", sha], ["files", ["tests/test_gate_t106_baseline.py"]]])],
      ["exec", new Map<string, PyValue>([["run_dir", run], ["check_ok", false], ["attempts_left", 3n], ["status", "FAILED"]])],
      ["stages", new Map<string, PyValue>([["1-plan", stage("delivered")], ["2-contract", stage("failed")], ["5-exec", stage("failed")]])],
      ["audit_post", new Map<string, PyValue>()], ["notes", []],
    ]);
    const state: PyDict = new Map<string, PyValue>([["tasks", new Map<string, PyValue>([["T106", ts]])]]);
    const meta = () => new Map<string, string>([["type", "返工"], ["to", "exec-step"], ["task-id", "T106-5-exec"]]);
    const letter = (suffix: string, to: string) => new Map<string, PyValue>([
      ["to", to], ["type", "返工"], ["task_id", `T106-${suffix}`], ["in_reply_to", "none"],
      ["摘要", "按真实证据返工"], ["提交", "无"], ["验证", "已核对"], ["偏离", "无"], ["需协调人决定", "无"], ["证据", "无"],
      ["brief", "请按墓志铭避开已证伪路径。"],
    ]);
    const raw = (quote = "mustRead 未定义") => new Map<string, PyValue>([
      ["schema_version", "themis.tombstone.v1"], ["task_id", "T106"], ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
      ["falsified_approaches", [new Map<string, PyValue>([["attempt", "attempt-001"], ["what_was_tried", "猜测符号位置"], ["failed_check_id", "V01"], ["evidence_quote", quote]])]],
      ["overlooked_repo_anchors", [new Map<string, PyValue>([["file_path", "anchor.ts"], ["anchor_quote", "const mustRead = 7;"], ["relevance_hint", "先读此定义"]])]],
    ]);
    return { root, hub, run, ts, state, meta, letter, raw };
  }

  test("guard: 首次失败不强制、缺墓志铭先拒收、附墓志铭仍触发零进展死锁熔断", () => {
    const f = fixture();
    expect(guard(f.ts, f.meta())).toBeNull();
    const dir = join(f.run, "..", "attempt-002"); mkdirSync(join(dir, "checks", "01"), { recursive: true });
    writeFileSync(join(dir, "checks", "01", "checks.json"), JSON.stringify({ results: [{ id: "V01", status: "failed", argv: ["bun", "run", "typecheck"] }] }));
    writeFileSync(join(dir, "checks", "01", "item.log"), "真实编译错误：mustRead 未定义\n");
    writeFileSync(join(dir, "candidate.patch"), "same\n");
    writeFileSync(join(dir, "meta.json"), JSON.stringify({ plan_version: 1 }));

    const missing = guard(f.ts, f.meta(), { repo: f.root });
    expect(missing).toContain("draft/tombstone.json");
    expect(missing).toContain("ORACLE_RESET_WITH_TOMBSTONE");
    const deadlock = guard(f.ts, f.meta(), { repo: f.root, tombstone: f.raw() });
    expect(deadlock).toContain("最近两轮 attempt 产出了完全相同的补丁且失败检查毫无变化");
  });

  test("Engine.deliverCoordinatorLetter: 拒收零副作用；合法分别归档暂存至 pending_tombstone 与轨道 A stage", async () => {
    const f = fixture();
    const engine = new Engine(f.hub);
    await f.hub.saveState(f.state);
    const badLetter = f.letter("5-exec", "exec-step");
    badLetter.set("tombstone", f.raw("完全虚构的失败"));
    const rejectReason = await engine.deliverCoordinatorLetter(f.state, badLetter);
    expect(rejectReason).toContain("墓志铭核验失败");
    expect(f.ts.has("pending_tombstone")).toBe(false);
    expect(existsSync(join(f.hub.taskDir("T106"), "evidence"))).toBe(false);

    const okExec = f.letter("5-exec", "exec-step");
    okExec.set("tombstone", f.raw("mustRead 未定义"));
    expect(await engine.deliverCoordinatorLetter(f.state, okExec)).toBeNull();
    expect(f.ts.get("pending_tombstone")).toBeInstanceOf(Map);

    const f2 = fixture();
    const engine2 = new Engine(f2.hub);
    const okTrackA = f2.letter("2-contract", "contract-glm");
    okTrackA.set("tombstone", f2.raw("真实报告：合同引用缺失"));
    expect(await engine2.deliverCoordinatorLetter(f2.state, okTrackA)).toBeNull();
    const stageRec = (f2.ts.get("stages") as Map<string, PyValue>).get("2-contract") as Map<string, PyValue>;
    expect(stageRec.get("tombstone")).toBeInstanceOf(Map);
  });
});

// ============================================================================
// D05/D06: startTombstoneReset、KEEP_REWORK_CHAIN 与提示词注入
// ============================================================================

describe("D05/D06: 断链重置、KEEP 消费与提示词渲染", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function resetFixture() {
    const root = mkdtempSync(join(tmpdir(), "t106-d05-")); roots.push(root);
    const hub = new Hub(root); hub.ensure();
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "tests", "test_gate_t106_baseline.py"), "assert True\n");
    mkdirSync(join(root, "source.ts"), { recursive: true });
    writeFileSync(join(root, "source.ts", "value.ts"), "export const value = 1;\n");
    initGitRepo(root);
    git(root, "add", "."); git(root, "commit", "-qm", "base");
    const sha = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, "source.ts", "value.ts"), "export const value = 2;\n");
    git(root, "add", "."); git(root, "commit", "-qm", "contaminated");
    const tip = git(root, "rev-parse", "HEAD");
    const original = "# TASK: t106\n\n## Identity\n- plan_version: 1\n- base_sha: `" + sha + "`\n- repository: ThemisTally\n\n## Goal\n实现断链重置。\n\n## Scope\n- allowed_modified_files:\n  - source.ts/value.ts\n- forbidden_paths:\n  - tests/**\n";
    mkdirSync(join(root, ".agent", "plans"), { recursive: true });
    const md = join(root, ".agent", "plans", "t106.md");
    const before = normativeContractSha256(original);
    const polluted = original + "\n## Rework（返工，内核追加）\n不要从头重写\n上一轮的改动已经在工作目录里\n\n## Retry（重派第 2 次，内核追加）\n旧重试\n\n## Gate Compat\n保留兼容\n";
    writeFileSync(md, polluted);
    const run = join(root, ".agent", "runs", "t106", "attempt-001");
    mkdirSync(run, { recursive: true });
    writeFileSync(join(run, "state.json"), "{\"state\":\"NEEDS_REVIEW\"}");
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T106"], ["contract_task", "t106"], ["title", "tombstone"], ["tier", "L2"], ["status", "active"], ["base_head", sha],
      ["contract", new Map<string, PyValue>([["key", "t106"], ["version", 1n], ["written_version", 1n], ["dispatched", false]])],
      ["oracle", new Map<string, PyValue>([["sha", sha], ["files", ["tests/test_gate_t106_baseline.py"]], ["locked", true]])],
      ["exec", new Map<string, PyValue>([["run_dir", run]])],
      ["stages", new Map<string, PyValue>([["5-exec", new Map<string, PyValue>([["status", "failed"]])]])],
      ["audit_post", new Map<string, PyValue>()], ["gate_post", new Map<string, PyValue>()], ["jev", new Map<string, PyValue>()],
      ["rework_chain", [new Map<string, PyValue>([["from", "attempt-000"], ["commit", tip]])]],
      ["pending_tombstone", new Map<string, PyValue>([["strategy", "ORACLE_RESET_WITH_TOMBSTONE"], ["falsified_approaches", []], ["overlooked_repo_anchors", []], ["evidence_path", ".agent/mailbox/tasks/T106/evidence/tombstone-example.json"]])],
    ]);
    return { root, hub, ts, md, run, sha, tip, before };
  }

  const fakeDeps = (revalidate: () => Promise<string[]> = async () => []): ExecDeps => ({
    ...REAL_EXEC_DEPS,
    runPd: async (hub: Hub, args: readonly string[]) => args[0] === "verdict" ? [0, ""] : [0, "commit=" + git(hub.repo, "rev-parse", "HEAD")],
    revalidateContract: async () => revalidate(),
  });

  test("startTombstoneReset: 留存 abandoned ref、还原 Scope、保持规范指纹并消费 pending；校验失败不消费", async () => {
    const f = resetFixture();
    expect(await startTombstoneReset(f.hub, f.ts, fakeDeps())).toBeNull();
    const text = readFileSync(f.md, "utf8");
    expect(text).toContain("## Tombstone（负空间墓志铭，内核校验注入）");
    expect(text).toContain(f.sha);
    expect(text).toContain("refs/themis/abandoned/t106/attempt-001");
    expect(text).not.toContain("不要从头重写");
    expect(text).toContain("## Gate Compat");
    expect(normativeContractSha256(text)).toBe(f.before);
    expect(f.ts.has("pending_tombstone")).toBe(false);
    expect(f.ts.has("rework_chain")).toBe(false);
    expect(git(f.root, "rev-parse", "refs/themis/abandoned/t106/attempt-001")).toBe(f.tip);

    const bad = resetFixture();
    const err = await startTombstoneReset(bad.hub, bad.ts, fakeDeps(async () => ["invalid contract"]));
    expect(err).toContain("invalid contract");
    expect(bad.ts.has("pending_tombstone")).toBe(true);
    expect(bad.ts.has("rework_chain")).toBe(true);
  });

  test("startRework: KEEP_REWORK_CHAIN 追加摘要并仅在校验成功后消费", async () => {
    const f = resetFixture();
    (f.ts.get("rework_chain") as Array<Map<string, PyValue>>)[0]!.set("commit", f.sha);
    f.ts.set("pending_tombstone", new Map<string, PyValue>([
      ["strategy", "KEEP_REWORK_CHAIN"],
      ["falsified_approaches", [new Map<string, PyValue>([["attempt", "attempt-001"], ["failed_check_id", "V01"], ["what_was_tried", "错误假设类型可推断"], ["evidence_quote", "真实失败"]])]],
      ["overlooked_repo_anchors", [new Map<string, PyValue>([["file_path", "source.ts/value.ts"], ["start_line", 1], ["end_line", 1], ["anchor_quote", "export const value = 1;"], ["relevance_hint", "保持导出"]])]],
    ]));
    expect(await startRework(f.hub, f.ts, f.run, "failed", fakeDeps())).toBeNull();
    const text = readFileSync(f.md, "utf8");
    expect(text).toContain("KEEP_REWORK_CHAIN");
    expect(text).toContain("source.ts/value.ts:L1-L1");
    expect(f.ts.has("pending_tombstone")).toBe(false);
  });

  test("prompt: Clean Reboot 注入轨道 A 墓志铭且 coordinator 输出规格含协议", () => {
    expect(outputSpec("coordinator")).toContain("draft/tombstone.json");
    const root = mkdtempSync(join(tmpdir(), "t106-d06-")); roots.push(root);
    const hub = new Hub(root); hub.ensure();
    const stages = new Map<string, PyValue>();
    for (const s of STAGE_ORDER) stages.set(s, new Map<string, PyValue>([["status", s === "2-contract" ? "failed" : "delivered"]]));
    (stages.get("2-contract") as Map<string, PyValue>).set("tombstone", new Map<string, PyValue>([
      ["strategy", "ORACLE_RESET_WITH_TOMBSTONE"],
      ["falsified_approaches", [new Map<string, PyValue>([["attempt", "attempt-001"], ["failed_check_id", "CONTRACT"], ["what_was_tried", "假设无需恢复原版范围"], ["evidence_quote", "真实报告范围缺失"]])]],
      ["overlooked_repo_anchors", [new Map<string, PyValue>([["file_path", "anchor.ts"], ["start_line", 9], ["end_line", 10], ["relevance_hint", "恢复前读基线锚点"], ["anchor_quote", "anchor text"]])]],
    ]));
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T106"], ["contract_task", "t106"], ["title", "prompt"], ["tier", "L2"],
      ["contract", new Map<string, PyValue>([["version", 1n], ["written_version", 1n]])], ["base_head", "0".repeat(40)],
      ["oracle", new Map<string, PyValue>([["files", []]])], ["audit_post", new Map<string, PyValue>()], ["notes", []],
      ["gate_post", new Map<string, PyValue>()], ["audit_pre", new Map<string, PyValue>()], ["reworks", new Map<string, PyValue>([["2-contract", 2n]])],
      ["exec", new Map<string, PyValue>()], ["stages", stages],
    ]);
    const reworkLetter = renderLetter(new Map<string, string>([["msg-id", "m1"], ["from", "womovie-c8"], ["to", "contract-glm"], ["task-id", "T106-2-contract"], ["type", "返工"]]), new Map<string, PyValue>([["摘要", "返工"]]));
    const clean = turnPrompt(hub, ts, "contract-glm", "T106-2-contract", [reworkLetter], root, null, null, null, null, null, true);
    expect(clean).toContain("## 干净重启（Clean Reboot，内核注入）");
    expect(clean).toContain("假设无需恢复原版范围");
    expect(clean).toContain("anchor.ts:L9-L10");
  });
});

// ============================================================================
// D07: routineMoves 六条件首轮直退
// ============================================================================

describe("D07: routineMoves 六条件首轮直退", () => {
  const roots: string[] = [];
  afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

  function fixture(results: Array<Record<string, unknown>>, scope = 0) {
    const root = mkdtempSync(join(tmpdir(), "t106-d07-")); roots.push(root);
    const run = join(root, ".agent", "runs", "t106", "attempt-001");
    mkdirSync(join(run, "checks", "01"), { recursive: true });
    writeFileSync(join(run, "meta.json"), JSON.stringify({ plan_version: 1 }));
    writeFileSync(join(run, "checks", "01", "checks.json"), JSON.stringify({ results }));
    writeFileSync(join(run, "scope.json"), JSON.stringify({ violations: Array(scope).fill({ path: "bad" }) }));
    writeFileSync(join(run, "candidate.patch"), "patch\n");
    const ts: PyDict = new Map<string, PyValue>([
      ["task", "T106"], ["tier", "L2"], ["contract_task", "t106"],
      ["contract", new Map<string, PyValue>([["version", 1n], ["written_version", 1n]])], ["audit_post", new Map<string, PyValue>()],
      ["oracle", new Map<string, PyValue>([["files", ["tests/test_gate_t106_baseline.py"]]])],
      ["exec", new Map<string, PyValue>([["run_dir", run], ["attempts_left", 2n], ["status", "FAILED"], ["scope_violations", BigInt(scope)]])],
    ]);
    return { root, run, ts };
  }

  function letter() {
    return renderLetter(
      new Map<string, string>([["msg-id", "m1"], ["from", "exec-step"], ["to", "womovie-c8"], ["task-id", "T106-5-exec"], ["type", "交付"]]),
      new Map<string, PyValue>([["需协调人决定", "无"], ["内核核验", "检查未通过"], ["摘要", "失败"]]),
    );
  }
  const check = (id: string, argv: string[]) => ({ id, argv, status: "failed" });

  test("纯范围越界直退", () => {
    const f = fixture([], 1);
    const [moves, reason] = routineMoves([letter()], f.ts);
    expect(reason).toBeNull();
    expect(moves).toHaveLength(1);
    expect(moves[0]!.get("type")).toBe("返工");
    expect(moves[0]!.get("suffix")).toBe("5-exec");
  });

  test("非门禁失败直退", () => {
    const g = fixture([check("V01", ["bun", "run", "typecheck"])]);
    const [moves, reason] = routineMoves([letter()], g.ts);
    expect(reason).toBeNull();
    expect(moves[0]!.get("type")).toBe("返工");
  });

  test("门禁争议唤醒", () => {
    const f = fixture([check("G01", ["python", "-m", "pytest", "tests/test_gate_t106_baseline.py", "-q"])]);
    const [, reason] = routineMoves([letter()], f.ts);
    expect(reason).toContain("交协调人");
  });

  test("末次预算唤醒", () => {
    const f = fixture([], 1);
    (f.ts.get("exec") as Map<string, PyValue>).set("attempts_left", 0n);
    const [, reason] = routineMoves([letter()], f.ts);
    expect(reason).toContain("交协调人");
  });
});
