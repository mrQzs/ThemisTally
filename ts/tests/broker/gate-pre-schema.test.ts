// T109 B5：BrokerAdjudicator 对 gate-pre 角色的 draft/gate-pre.json 当场角色 Schema 校验测试。
import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import type { V2LaunchManifest } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS, type V2ToolResultEnvelope } from "@themis/contracts/quizs/v2-tools";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import type { PeerIdentity } from "@themis/broker/ipc";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { issueLaunchTicket } from "@themis/broker/ticket";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");
const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

async function runGatePreMailSend(gatePreJsonContent: string | null, summary = "gate pre delivered") {
  const dir = mkdtempSync(join(tmpdir(), "themis-broker-gatepre-"));
  cleanupDirs.push(dir);
  const srcDir = join(dir, "src");
  const buildDir = join(dir, "build");
  const tmpDir = join(dir, "tmp");
  const draftDir = join(dir, "draft");
  for (const d of [srcDir, buildDir, tmpDir, draftDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(draftDir, "report.md"), "# Gate Pre Report\n", "utf8");
  writeFileSync(join(draftDir, "state.md"), "# Gate Pre State\n", "utf8");
  if (gatePreJsonContent !== null) {
    writeFileSync(join(draftDir, "gate-pre.json"), gatePreJsonContent, "utf8");
  }

  const controlDb = ControlDb.open(join(dir, ".agent", "control.db"));
  try {
    const attemptId = `att_${randomUUID()}`;
    const taskId = "T109-3-gate-pre";
    const kernelEpoch = "epoch_gate_pre_1";
    const seedMsgId = "msg_gate_pre_in_1";
    const manifest: V2LaunchManifest = {
      schema_version: "2.0",
      launch_id: `lch_${randomUUID()}`,
      project_id: "proj_t109",
      task_id: taskId,
      attempt_id: attemptId,
      worker_name: "gate-sonnet",
      role: "gate-pre",
      attempt_purpose: "STAGE",
      session_id: `sess_${taskId}`,
      phase: "GATE_PRE",
      stage_revision: 1,
      state_version: 2,
      kernel_epoch: kernelEpoch,
      fence: 1,
      config_revision: 1,
      policy_sha256: sha256Prefixed("policy"),
      prompt_artifact_id: "art_prompt",
      context_artifact_ids: [],
      source_manifest_sha256: sha256Prefixed("sources"),
      role_tools: [...V2_TOOLS],
      read_roots: ["src", "build", "tmp", "draft"],
      write_rules: [
        { root: "draft", pattern: "**", actions: ["create", "modify", "delete"] },
      ],
      deny_rules: [],
      backend_profile: "TOOLS_ONLY",
      provider_ref: "loopback-sse",
      model_id: "loopback-v1",
      requested_thinking_level: "off",
      degradation_policy: "reject",
      limits: {
        timeout_ms: 60_000,
        command_timeout_ms: 10_000,
        memory_limit_bytes: 512 * 1024 * 1024,
        pids_limit: 32,
        max_tool_calls: 64,
        max_inference_calls: 16,
        log_limit_bytes: 1024 * 1024,
        total_log_limit_bytes: 4 * 1024 * 1024,
        context_budget_tokens: 32_000,
        output_budget_tokens: 4_096,
      },
      inbox_msg_ids: [seedMsgId],
      carry_source: null,
      runner_profiles: {},
    };
    const manifestSha = sha256Prefixed(canonicalJson(manifest));
    const now = utcNow();

    controlDb.db
      .prepare(
        `INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at)
         VALUES(?, ?, 'GATE_PRE', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
      )
      .run(taskId, manifest.project_id, manifest.policy_sha256, now, now);
    controlDb.db
      .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'gate-pre', ?)")
      .run(manifest.session_id, taskId, now);
    controlDb.db
      .prepare(
        `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
         VALUES(?, ?, ?, 'w_gate', 'gate-pre', 'GATE_PRE', 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
      )
      .run(attemptId, taskId, manifest.session_id, kernelEpoch, Math.floor(performance.now() + 60_000), manifestSha, sha256Prefixed("ws0"), now);
    controlDb.db
      .prepare(
        `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
         VALUES(?, ?, NULL, 'womovie-c8', 'gate-sonnet', 'kernel', 'STARTED', 0, NULL, '{}', ?, 'DELIVERED', ?)`,
      )
      .run(seedMsgId, taskId, sha256Prefixed("{}"), now);
    controlDb.db
      .prepare(
        `INSERT INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at)
         VALUES('gate-sonnet', ?, ?, 'LEASED', ?, 1, NULL)`,
      )
      .run(seedMsgId, taskId, attemptId);

    const adjudicator = new BrokerAdjudicator({
      controlDb,
      repoRoot: dir,
      kernelEpoch,
      hubSchemasDir: HUB_SCHEMAS_DIR,
    });
    adjudicator.registerAttempt({
      manifest,
      launchManifestSha256: manifestSha,
      roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
      turnDeadlineMonoMs: Math.floor(performance.now() + 60_000),
      requireRoleSchemaValidation: true,
    });

    const ticket = issueLaunchTicket(controlDb, { attemptId, kernelEpoch, grantManifestSha256: manifestSha });
    const peer: PeerIdentity = { clientPid: process.pid, processStartId: "t109-gate-pre-test" };
    const bootRes = await adjudicator.handleRpc(
      "worker.bootstrap",
      {
        ticket: ticket.plaintextToken,
        pid: process.pid,
        process_start_id: "t109-gate-pre-test",
        launch_manifest_sha256: manifestSha,
      },
      peer,
    );
    expect("error" in bootRes).toBe(false);

    const mailRes = await adjudicator.handleRpc(
      "worker.tool",
      {
        attempt_id: attemptId,
        kernel_epoch: kernelEpoch,
        fence: 1,
        call_id: "call_mail_1",
        accepted_response_id: "resp_1",
        call_index: 0,
        operation_key: `op_${randomUUID()}`,
        tool: "mail_send",
        arguments: {
          to: "womovie-c8",
          kind: "DELIVERY",
          disposition: "DELIVERED",
          summary,
          verification: "pytest ok",
          deviation: "无",
          decision_needed: "无",
          evidence_ids: [],
          in_reply_to: seedMsgId,
          candidate_manifest_sha256: null,
          commit_oid: null,
        },
      },
      peer,
    );
    const attemptRow = controlDb.db
      .prepare("SELECT status FROM attempts WHERE attempt_id = ?")
      .get(attemptId) as { status: string } | undefined;
    return { mailRes, attemptStatus: attemptRow?.status ?? null };
  } finally {
    controlDb.close();
  }
}

describe("BrokerAdjudicator gate-pre draft/gate-pre.json schema validation", () => {
  test("accepts valid static_tests, dynamic_tests, and positive_patch_file", async () => {
    const { mailRes, attemptStatus } = await runGatePreMailSend(
      JSON.stringify({
        static_tests: ["tests/test_gate_t109_baseline.py::test_s"],
        dynamic_tests: ["tests/test_gate_t109_baseline.py::test_d"],
        positive_patch_file: "positive.patch",
      }),
    );
    expect("result" in mailRes).toBe(true);
    const envelope = (mailRes as { result: V2ToolResultEnvelope }).result;
    expect(envelope.ok).toBe(true);
    expect(attemptStatus).toBe("FINALIZED");
  });

  test("rejects malformed JSON, empty file, non-object, wrong field types, invalid positive_patch_file, reserved keys, and unknown keys recoverably", async () => {
    const badPayloads = [
      "   \n",
      "{not-json",
      "[]",
      JSON.stringify({ static_tests: "not-an-array" }),
      JSON.stringify({ static_tests: [], dynamic_tests: [123] }),
      JSON.stringify({ static_tests: [], dynamic_tests: ["tests/test_gate_t109_baseline.py::test_d"], positive_patch_file: "other.patch" }),
      JSON.stringify({ static_tests: [], unexpected_field: true }),
      JSON.stringify({ static_tests: [], report: "attempt-overwrite" }),
      JSON.stringify({ static_tests: [], downstream_notes: 123 }),
    ];
    for (const raw of badPayloads) {
      const { mailRes, attemptStatus } = await runGatePreMailSend(raw);
      expect("result" in mailRes).toBe(true);
      const envelope = (mailRes as { result: V2ToolResultEnvelope }).result;
      expect(envelope.ok).toBe(false);
      expect(envelope.code).toBe("VALIDATION_REJECTED");
      expect(envelope.retryable).toBe(true);
      expect(envelope.error?.message ?? "").toContain("draft/gate-pre.json");
      expect(attemptStatus).toBe("RUNNING");
    }
  });

  test("remains backward compatible when draft/gate-pre.json is absent", async () => {
    const { mailRes, attemptStatus } = await runGatePreMailSend(null);
    expect("result" in mailRes).toBe(true);
    const envelope = (mailRes as { result: V2ToolResultEnvelope }).result;
    expect(envelope.ok).toBe(true);
    expect(attemptStatus).toBe("FINALIZED");
  });

  test("does not attribute unrelated letter schema failures to draft/gate-pre.json when gate-pre.json is valid", async () => {
    const { mailRes, attemptStatus } = await runGatePreMailSend(
      JSON.stringify({ static_tests: [], dynamic_tests: ["tests/test_gate_t109_baseline.py::test_d"] }),
      "",
    );
    expect("result" in mailRes).toBe(true);
    const envelope = (mailRes as { result: V2ToolResultEnvelope }).result;
    expect(envelope.ok).toBe(false);
    expect(envelope.error?.message ?? "").not.toContain("draft/gate-pre.json");
    expect(attemptStatus).toBe("RUNNING");
  });
});
