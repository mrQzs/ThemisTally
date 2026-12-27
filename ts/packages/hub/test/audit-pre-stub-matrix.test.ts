import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { issueLaunchTicket } from "@themis/broker/ticket";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import {
  archiveStubPenetrationEvidence,
  blankCommentsPreservingLines,
  containsExecutableAssertion,
  locateAllNormalizedOccurrences,
  resolveStubPenetrationRows,
  stripRepoNavigationIfPresent,
  verifyAuditPreForensics,
  verifyStubPenetrationMatrix,
} from "../src/audit-forensics.ts";
import { OUTPUT_SPECS, ROLE_EXTRA_OUTPUT } from "../src/constants.ts";
import { contractPaths } from "../src/contract.ts";
import { deliveredOutput, roleSchema } from "../src/delivery.ts";
import { Engine, REAL_ENGINE_DEPS } from "../src/engine.ts";
import { Hub } from "../src/mailbox.ts";
import { turnPrompt } from "../src/prompt.ts";
import { schemaProblems } from "../src/schema.ts";
import { readDraftDeliverable } from "../src/turn.ts";

function py(v: unknown): PyValue {
  if (v instanceof Map) return v as PyDict;
  if (Array.isArray(v)) return v.map((item) => py(item));
  if (v !== null && typeof v === "object") {
    return new Map<string, PyValue>(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, py(x)]));
  }
  return v as PyValue;
}

describe("T115 A1 audit-pre stub penetration matrix & review_schema_v2", () => {
  test("audit.json obeys 11-keyword subset and Broker/Hub double-stage review_schema_v2 allowlist", async () => {
    const schema = roleSchema("audit");
    expect(schemaProblems(schema)).toEqual([]);

    const root = mkdtempSync(join(tmpdir(), "themis-a1-draft-"));
    try {
      const draft = join(root, "draft");
      mkdirSync(draft, { recursive: true });
      writeFileSync(join(draft, "report.md"), "# Audit Report\nD01 checked\n", "utf8");
      writeFileSync(join(draft, "state.md"), "done\n", "utf8");
      const mail = JSON.stringify({ kind: "DELIVERY", summary: "ok" });

      const validReview = {
        conclusion: "通过",
        return_to: "无",
        blockers: "无",
        downstream_notes: "check downstream",
        defect_rulings: [],
        stub_penetration_matrix: [
          {
            dod_id: "D01",
            normative_dod_quote: "D01：真实断言行必须可执行。",
            minimal_stub_hypothesis: "stub returns fixed constant -999 without checking input",
            killing_test_file: "tests/test_x.py",
            killing_test_line_or_case: "test_x:L12",
            killing_assertion_quote: "assert actual == expected",
          },
        ],
        fanout_review_checks: [
          {
            warning_target: "ts/packages/hub/src/engine.ts",
            disposition: "COMPATIBLE_AS_IS",
            evidence_note: "verified all callers keep backward compatibility",
          },
        ],
      };

      writeFileSync(join(draft, "review.json"), JSON.stringify(validReview), "utf8");
      const out = readDraftDeliverable("auditor", draft, mail, root);
      expect(out).toBeInstanceOf(Map);
      const outMap = out as PyDict;
      expect(outMap.get("review_schema_v2")).toBe(true);
      expect((outMap.get("letter") as PyDict).get("下游须知")).toBe("check downstream");
      expect(deliveredOutput("audit", outMap)).toEqual([outMap, null]);

      // Legacy 3-field review compatibility
      writeFileSync(join(draft, "review.json"), JSON.stringify({ conclusion: "通过", return_to: "无", blockers: "无" }), "utf8");
      const legacyOut = readDraftDeliverable("auditor", draft, mail, root);
      expect(legacyOut).toBeInstanceOf(Map);
      const legacyMap = legacyOut as PyDict;
      expect(legacyMap.get("review_schema_v2")).toBe(true);
      expect(deliveredOutput("audit", legacyMap)).toEqual([legacyMap, null]);

      // Fail-closed attacks on Hub second stage
      for (const badRaw of [
        "",
        "  \n",
        "{broken",
        "[]",
        "null",
        JSON.stringify({ ...validReview, bogus_key: 1 }),
        JSON.stringify({ ...validReview, review_schema_v2: true }),
        JSON.stringify({ ...validReview, downstream_notes: 123 }),
        JSON.stringify({ ...validReview, stub_penetration_matrix: null }),
        JSON.stringify({ ...validReview, stub_penetration_matrix: "not-array" }),
        JSON.stringify({ ...validReview, fanout_review_checks: null }),
        JSON.stringify({ ...validReview, defect_rulings: {} }),
      ]) {
        writeFileSync(join(draft, "review.json"), badRaw, "utf8");
        expect(readDraftDeliverable("auditor", draft, mail, root)).toBeNull();
      }

      // Broker first-stage adjudication
      const schemasDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../scripts/hub/schemas");
      const sendBroker = async (reviewContent: unknown) => {
        const dir = join(root, randomUUID());
        for (const p of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, p), { recursive: true });
        writeFileSync(join(dir, "draft", "report.md"), "report", "utf8");
        writeFileSync(join(dir, "draft", "state.md"), "state", "utf8");
        writeFileSync(join(dir, "draft", "review.json"), JSON.stringify(reviewContent), "utf8");
        const db = ControlDb.open(join(dir, "control.db"));
        try {
          const attemptId = `att_${randomUUID()}`;
          const sessionId = `sess_${randomUUID()}`;
          const taskId = "T115-4-audit-pre";
          const now = utcNow();
          const manifest: Parameters<BrokerAdjudicator["registerAttempt"]>[0]["manifest"] = {
            schema_version: "2.0",
            launch_id: `lch_${randomUUID()}`,
            project_id: "p",
            task_id: taskId,
            attempt_id: attemptId,
            worker_name: "audit-sonnet",
            role: "auditor",
            attempt_purpose: "STAGE",
            session_id: sessionId,
            phase: "AUDIT_PRE",
            stage_revision: 1,
            state_version: 2,
            kernel_epoch: "epoch",
            fence: 1,
            config_revision: 1,
            policy_sha256: sha256Prefixed("p"),
            prompt_artifact_id: "a",
            context_artifact_ids: [],
            source_manifest_sha256: sha256Prefixed("s"),
            role_tools: [...V2_TOOLS],
            read_roots: ["src", "build", "tmp", "draft"],
            write_rules: [{ root: "draft", pattern: "**", actions: ["create"] }],
            deny_rules: [],
            backend_profile: "TOOLS_ONLY",
            provider_ref: "loopback-sse",
            model_id: "v",
            requested_thinking_level: "off",
            degradation_policy: "reject",
            limits: {
              timeout_ms: 60000,
              command_timeout_ms: 10000,
              memory_limit_bytes: 536870912,
              pids_limit: 32,
              max_tool_calls: 64,
              max_inference_calls: 16,
              log_limit_bytes: 1048576,
              total_log_limit_bytes: 4194304,
              context_budget_tokens: 32000,
              output_budget_tokens: 4096,
            },
            inbox_msg_ids: [],
            carry_source: null,
            runner_profiles: {},
          };
          const sha = sha256Prefixed(canonicalJson(manifest));
          db.db
            .prepare(
              "INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', 'AUDIT_PRE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)",
            )
            .run(taskId, manifest.policy_sha256, now, now);
          db.db
            .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'auditor', ?)")
            .run(sessionId, taskId, now);
          db.db
            .prepare(
              "INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_audit', 'auditor', 'AUDIT_PRE', 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)",
            )
            .run(attemptId, taskId, sessionId, Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);
          const adj = new BrokerAdjudicator({
            controlDb: db,
            repoRoot: dir,
            kernelEpoch: "epoch",
            hubSchemasDir: schemasDir,
          });
          adj.registerAttempt({
            manifest,
            launchManifestSha256: sha,
            roots: {
              src: join(dir, "src"),
              build: join(dir, "build"),
              tmp: join(dir, "tmp"),
              draft: join(dir, "draft"),
            },
            turnDeadlineMonoMs: Math.floor(performance.now()) + 60000,
            requireRoleSchemaValidation: true,
          });
          const peer = { clientPid: process.pid, processStartId: "a1" };
          const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch: "epoch", grantManifestSha256: sha });
          await adj.handleRpc(
            "worker.bootstrap",
            { ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "a1", launch_manifest_sha256: sha },
            peer,
          );
          return await adj.handleRpc(
            "worker.tool",
            {
              attempt_id: attemptId,
              kernel_epoch: "epoch",
              fence: 1,
              call_id: "c",
              accepted_response_id: "r",
              call_index: 0,
              operation_key: `op_${randomUUID()}`,
              tool: "mail_send",
              arguments: {
                to: "womovie-c8",
                kind: "DELIVERY",
                disposition: "DELIVERED",
                summary: "ok",
                verification: "ok",
                deviation: "无",
                decision_needed: "无",
                evidence_ids: [],
                in_reply_to: null,
                candidate_manifest_sha256: null,
                commit_oid: null,
              },
            },
            peer,
          );
        } finally {
          db.close();
        }
      };

      const okRes = await sendBroker(validReview);
      expect("result" in okRes && (okRes.result as { ok: boolean }).ok).toBe(true);

      for (const [badObj, expectedKey] of [
        [{ conclusion: "通过", return_to: "无", blockers: "无", bogus_key: true }, "bogus_key"],
        [{ conclusion: "通过", return_to: "无", blockers: "无", review_schema_v2: true }, "review_schema_v2"],
        [{ conclusion: "通过", return_to: "无", blockers: "无", stub_penetration_matrix: null }, "stub_penetration_matrix"],
        [{ conclusion: "通过", return_to: "无", blockers: "无", fanout_review_checks: "bad" }, "fanout_review_checks"],
        [{ conclusion: "通过", return_to: "无", blockers: "无", downstream_notes: 99 }, "downstream_notes"],
      ] as const) {
        const res = await sendBroker(badObj);
        const toolRes = (res as { result: { ok: boolean; error: { message: string } } }).result;
        expect(toolRes.ok).toBe(false);
        expect(toolRes.error.message).toContain("draft/review.json");
        expect(toolRes.error.message).toContain(expectedKey);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("comment blanking, embedded triple-quote probes, CRLF preservation, and assertion detection", () => {
    const crlf = "// assert(fake)\r\nconst s = \"a\\\"b\"; assert.equal(real, 1);\r\n/* multi\r\nexpect(fake) */ expect(real).toBe(1);\r\n";
    const blanked = blankCommentsPreservingLines(crlf);
    expect(blanked.length).toBe(crlf.length);
    expect([...blanked].filter((c) => c === "\r").length).toBe([...crlf].filter((c) => c === "\r").length);
    expect(containsExecutableAssertion(crlf, 1, 1)).toBe(false);
    expect(containsExecutableAssertion(crlf, 2, 2)).toBe(true);
    expect(containsExecutableAssertion(crlf, 3, 3)).toBe(false);
    expect(containsExecutableAssertion(crlf, 4, 4)).toBe(true);

    const embedded = [
      'run_bun_probe(r"""',
      'console.log("expect(fake).toBe(1)");',
      'const u = "http://127.0.0.1/#not-a-comment";',
      "assert.equal(actual, 42);",
      '""")',
    ].join("\n");
    expect(containsExecutableAssertion(embedded, 1, 3)).toBe(false);
    expect(containsExecutableAssertion(embedded, 4, 4)).toBe(true);

    const docstring = 'def test_a():\n    """assert fake == 1"""\n    assert 1 == 2\n';
    expect(containsExecutableAssertion(docstring, 2, 2)).toBe(false);
    expect(containsExecutableAssertion(docstring, 3, 3)).toBe(true);

    expect(containsExecutableAssertion("assert True", 1, 1)).toBe(false);
    expect(containsExecutableAssertion("assert 1", 1, 1)).toBe(false);
    expect(containsExecutableAssertion("assert(true)", 1, 1)).toBe(false);
    expect(containsExecutableAssertion("import assert from 'node:assert/strict';", 1, 1)).toBe(false);
    expect(containsExecutableAssertion("pipeline.assert_case('renders dialog')", 1, 1)).toBe(true);

    const navDoc = "## Goal\nkeep\n## Repo navigation\n```md\n## Fake heading\n```\n- NAV-1\n## Definition of done\n- D01\n";
    expect(stripRepoNavigationIfPresent(navDoc)).toBe("## Goal\nkeep\n## Definition of done\n- D01\n");
    expect(locateAllNormalizedOccurrences("a  b\r\nc   a b\r\n", "a b", 3)).toEqual([
      { startLine: 1, endLine: 1 },
      { startLine: 2, endLine: 2 },
    ]);
  });

  test("matrix verification, proximity ±5, symlink fence, oracle fallback, sentinels, and Engine archiving", async () => {
    const root = mkdtempSync(join(tmpdir(), "themis-a1-engine-"));
    try {
      execFileSync("git", ["init", "-q"], { cwd: root });
      mkdirSync(join(root, "tests"), { recursive: true });
      writeFileSync(
        join(root, "tests", "test_oracle_only.py"),
        "# header\nassert oracle_val == 42  # unique oracle check\n",
        "utf8",
      );
      execFileSync("git", ["add", "tests/test_oracle_only.py"], { cwd: root });
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "commit", "-qm", "init"], { cwd: root });
      const oracleSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();

      const hub = new Hub(root);
      hub.ensure();
      const gateDir = join(root, "gate");
      mkdirSync(join(gateDir, "tests"), { recursive: true });
      const lines = Array.from({ length: 120 }, (_, i) =>
        i + 1 === 3 || i + 1 === 119 ? "assert.equal(actual, expected); // repeated needle quote" : "// filler",
      ).join("\n");
      writeFileSync(join(gateDir, "tests", "test_gate.py"), lines, "utf8");

      const ts = py({
        task: "T115",
        contract_task: "t115-unit",
        contract: { key: "t115-unit", sha256: "c".repeat(64) },
        oracle: { sha: oracleSha },
        workspaces: { gate: { path: gateDir } },
        audit_pre: {},
      }) as PyDict;

      const [mdPath, jsPath] = contractPaths(hub, ts);
      mkdirSync(dirname(mdPath), { recursive: true });
      writeFileSync(
        mdPath,
        "## Goal\nGoal outside quote.\n\n## Definition of done\n- D01：行为断言必须真实可执行。\n- D02：范围与复核元数据。\n",
        "utf8",
      );
      writeFileSync(
        jsPath,
        JSON.stringify({
          definition_of_done: [
            { id: "D01", evidence: ["G01"] },
            { id: "D02", evidence: "scope,review" },
          ],
        }),
        "utf8",
      );

      const d01L119 = py({
        dod_id: "D01",
        normative_dod_quote: "D01：行为断言必须真实可执行。",
        minimal_stub_hypothesis: "returns constant -1 instead of computing real output",
        killing_test_file: "src/tests/test_gate.py",
        killing_test_line_or_case: "test_case:L119",
        killing_assertion_quote: "repeated needle quote",
      });
      const d02Meta = py({
        dod_id: "D02",
        normative_dod_quote: "D02：范围与复核元数据。",
        minimal_stub_hypothesis: "touches forbidden files outside contract scope",
        killing_test_file: "KERNEL_SCOPE_OR_REVIEW",
        killing_test_line_or_case: "KERNEL_MECHANICAL_GATE",
        killing_assertion_quote: "KERNEL_MECHANICAL_GATE",
      });
      const passFields = py({ 结论: "通过", 退回: "无", 阻塞项: "无" }) as PyDict;
      const passOutput = py({ report: "D01 D02", stub_penetration_matrix: [d01L119, d02Meta] });

      expect(verifyAuditPreForensics(hub, ts, "通过", passFields, passOutput)).toEqual([]);
      const resolved = resolveStubPenetrationRows(hub, ts, passOutput);
      expect(resolved[0]!.get("resolved_start_line")).toBe(119);
      expect(resolved[1]!.get("resolved_start_line")).toBe(0);

      // Oracle blob fallback when file absent from gate worktree
      const d01Oracle = py({
        dod_id: "D01",
        normative_dod_quote: "D01：行为断言必须真实可执行。",
        minimal_stub_hypothesis: "returns constant -1 instead of computing real output",
        killing_test_file: "src/tests/test_oracle_only.py",
        killing_test_line_or_case: "L2",
        killing_assertion_quote: "assert oracle_val == 42",
      });
      expect(
        verifyStubPenetrationMatrix(hub, ts, "通过", passFields, py({ stub_penetration_matrix: [d01Oracle, d02Meta] })),
      ).toEqual([]);

      // Symlink / junction escape rejection
      const outside = join(root, "outside");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "test_escape.py"), "assert x == 1\n", "utf8");
      symlinkSync(outside, join(gateDir, "linked"), process.platform === "win32" ? "junction" : "dir");
      const linkErrs = verifyStubPenetrationMatrix(
        hub,
        ts,
        "通过",
        passFields,
        py({
          stub_penetration_matrix: [
            py({
              dod_id: "D01",
              normative_dod_quote: "D01：行为断言必须真实可执行。",
              minimal_stub_hypothesis: "returns constant -1 instead of computing real output",
              killing_test_file: "linked/test_escape.py",
              killing_test_line_or_case: "L1",
              killing_assertion_quote: "assert x == 1",
            }),
            d02Meta,
          ],
        }),
      );
      expect(linkErrs.join("\n")).toMatch(/符号链接|重解析|symlink|reparse/iu);

      // A2 forward-compatible rework checks (explicit Map without review_schema_v2)
      const hollowRow = py({
        dod_id: "D01",
        normative_dod_quote: "D01：行为断言必须真实可执行。",
        minimal_stub_hypothesis: "returns constant -1 instead of computing real output",
        killing_test_file: "HOLLOW_OR_MISSING_ASSERTION",
        killing_test_line_or_case: "HOLLOW_OR_MISSING_ASSERTION",
        killing_assertion_quote: "HOLLOW_OR_MISSING_ASSERTION",
      });
      expect(
        verifyAuditPreForensics(
          hub,
          ts,
          "返工",
          py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01 探针无真实断言" }) as PyDict,
          py({ stub_penetration_matrix: [hollowRow, d02Meta] }),
        ),
      ).toEqual([]);

      // Engine verifyDelivery + afterDelivery archiving & post-audit rejection
      const dummyRunner = { run: async () => new Map<string, PyValue>() };
      const engine = new Engine(hub, dummyRunner, "T115", REAL_ENGINE_DEPS);
      expect(await engine.verifyDelivery(ts, "audit-sonnet", "4-audit-pre", passOutput, passFields)).toEqual([]);
      const postErrs = await engine.verifyDelivery(ts, "audit-sonnet", "7-audit-post", passOutput, passFields);
      expect(postErrs.join("\n")).toContain("仅用于一审");

      await engine.afterDelivery(ts, "4-audit-pre", passFields, passOutput);
      const evDir = join(hub.taskDir("t115-unit-4-audit-pre"), "evidence");
      const files = readdirSync(evDir).filter((f) => f.endsWith(".json"));
      expect(files.length).toBe(1);
      expect((ts.get("audit_pre") as PyDict).get("stub_matrix_verified_count")).toBe(2n);
      const doc = JSON.parse(readFileSync(join(evDir, files[0]!), "utf8")) as Record<string, unknown>;
      expect(doc["schema_version"]).toBe("themis.audit_pre_stub_matrix.v1");
      expect(doc["verdict"]).toBe("通过");

      const firstPath = await archiveStubPenetrationEvidence(hub, ts, passFields, passOutput);
      const secondPath = await archiveStubPenetrationEvidence(hub, ts, passFields, passOutput);
      expect(firstPath).not.toBeNull();
      expect(secondPath).not.toBe(firstPath);

      // Runtime prompt reachability
      for (const id of ["T115", "T115-4-audit-pre", "T115-7-audit-post"]) {
        mkdirSync(hub.taskDir(id), { recursive: true });
      }
      writeFileSync(join(hub.taskDir("T115"), "brief.md"), "# Brief\n", "utf8");
      const promptTs = py({
        task: "T115",
        title: "A1",
        base_head: "HEAD",
        contract_task: "T115",
        contract: { version: 0n },
        stages: {},
        oracle: {},
        gate_post: {},
        notes: [],
        audit_pre: {},
        workspaces: {},
        audit_post: {},
        exec: {},
        reworks: {},
        audit_history: [],
      }) as PyDict;
      const prePrompt = turnPrompt(hub, promptTs, "audit-sonnet", "T115-4-audit-pre", [], root);
      expect(prePrompt).toContain("stub_penetration_matrix");
      expect(prePrompt).toContain("HOLLOW_OR_MISSING_ASSERTION");
      expect(OUTPUT_SPECS["audit"]).toContain("review_schema_v2");
      expect(ROLE_EXTRA_OUTPUT["audit"]).toContain("KERNEL_SCOPE_OR_REVIEW");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
