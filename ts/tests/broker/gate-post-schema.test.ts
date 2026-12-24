// T111 B9/D09：BrokerAdjudicator 对 gate-post（draft/gate-post.json）与 auditor（draft/review.json defect_rulings）
// 的当场角色 Schema 校验与错误归因，以及与 Hub readDraftDeliverable 的双端提取一致性。
import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import type { V2LaunchManifest, V2Phase, V2Role } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS, type V2ToolResultEnvelope, type V2WorkerName } from "@themis/contracts/quizs/v2-tools";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import type { PeerIdentity } from "@themis/broker/ipc";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { issueLaunchTicket } from "@themis/broker/ticket";
import { readDraftDeliverable } from "@themis/hub/turn";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");
const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

async function runRoleMailSend(params: {
  role: V2Role;
  workerName: V2WorkerName;
  phase: V2Phase;
  taskId: string;
  draftFiles: Record<string, string>;
  summary?: string;
}) {
  const dir = mkdtempSync(join(tmpdir(), `themis-broker-${params.role}-`));
  cleanupDirs.push(dir);
  const srcDir = join(dir, "src");
  const buildDir = join(dir, "build");
  const tmpDir = join(dir, "tmp");
  const draftDir = join(dir, "draft");
  for (const d of [srcDir, buildDir, tmpDir, draftDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(draftDir, "report.md"), `# ${params.role} Report\n`, "utf8");
  writeFileSync(join(draftDir, "state.md"), `# ${params.role} State\n`, "utf8");
  for (const [name, content] of Object.entries(params.draftFiles)) {
    writeFileSync(join(draftDir, name), content, "utf8");
  }

  const controlDb = ControlDb.open(join(dir, ".agent", "control.db"));
  try {
    const attemptId = `att_${randomUUID()}`;
    const kernelEpoch = `epoch_${params.role}_1`;
    const seedMsgId = `msg_${params.role}_in_1`;
    const manifest: V2LaunchManifest = {
      schema_version: "2.0",
      launch_id: `lch_${randomUUID()}`,
      project_id: "proj_t111",
      task_id: params.taskId,
      attempt_id: attemptId,
      worker_name: params.workerName,
      role: params.role,
      attempt_purpose: "STAGE",
      session_id: `sess_${params.taskId}`,
      phase: params.phase,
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
      write_rules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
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
         VALUES(?, ?, ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)`,
      )
      .run(params.taskId, manifest.project_id, params.phase, manifest.policy_sha256, now, now);
    controlDb.db
      .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)")
      .run(manifest.session_id, params.taskId, params.role, now);
    controlDb.db
      .prepare(
        `INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at)
         VALUES(?, ?, ?, 'w_worker', ?, ?, 1, 1, ?, ?, ?, 0, ?, 'ALLOCATED', 0, ?)`,
      )
      .run(attemptId, params.taskId, manifest.session_id, params.role, params.phase, kernelEpoch, Math.floor(performance.now() + 60_000), manifestSha, sha256Prefixed("ws0"), now);
    controlDb.db
      .prepare(
        `INSERT INTO outbox(msg_id, task_id, attempt_id, sender_id, consumer_id, source_kind, message_type, is_terminal, disposition, body_json, body_sha256, delivery_status, created_at)
         VALUES(?, ?, NULL, 'womovie-c8', ?, 'kernel', 'STARTED', 0, NULL, '{}', ?, 'DELIVERED', ?)`,
      )
      .run(seedMsgId, params.taskId, params.workerName, sha256Prefixed("{}"), now);
    controlDb.db
      .prepare(
        `INSERT INTO inbox(consumer_id, msg_id, task_id, status, claim_attempt_id, claim_fence, acked_at)
         VALUES(?, ?, ?, 'LEASED', ?, 1, NULL)`,
      )
      .run(params.workerName, seedMsgId, params.taskId, attemptId);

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
    const peer: PeerIdentity = { clientPid: process.pid, processStartId: `t111-${params.role}-test` };
    const bootRes = await adjudicator.handleRpc(
      "worker.bootstrap",
      {
        ticket: ticket.plaintextToken,
        pid: process.pid,
        process_start_id: `t111-${params.role}-test`,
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
          summary: params.summary ?? `${params.role} delivered`,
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
    const outboxRow = controlDb.getTerminalOutboxMessage(attemptId);
    return {
      mailRes,
      attemptStatus: attemptRow?.status ?? null,
      draftDir,
      srcDir,
      outboxBodyJson: outboxRow?.body_json ?? null,
    };
  } finally {
    controlDb.close();
  }
}

describe("BrokerAdjudicator gate-post draft/gate-post.json & auditor defect_rulings schema validation", () => {
  test("gate-post accepts valid mutation_meta, three-anchor candidate_defects, unmutated, and downstream_notes; Hub extracts identically", async () => {
    const payload = {
      mutation_spec_file: "mutation-spec.json",
      unmutated: [{ file: "assets/logo.png", reason: "二进制图片资产无法文本变异" }],
      mutation_meta: [
        {
          name: "M01_wiring",
          category: "WIRING_OR_REGISTRATION",
          equivalent_kind: "NONE",
          equivalent_guard_file: "",
          equivalent_guard_quote: "",
        },
      ],
      candidate_defects: [
        {
          test: "tests/test_gate_t111_whitebox.py::test_edge",
          contract: "候选必须保留真实业务逻辑。",
          where: "ts/packages/hub/src/mutation-quota.ts:12",
          dod_id: "D01",
          normative_quote: "候选必须保留真实业务逻辑。",
          candidate_quote: "export function computeMutationQuota",
        },
      ],
      downstream_notes: "终审请复核 D01 的越界争议",
    };
    const res = await runRoleMailSend({
      role: "gate-post",
      workerName: "gate-sonnet",
      phase: "GATE_POST",
      taskId: "T111-6-gate-post",
      draftFiles: { "gate-post.json": JSON.stringify(payload) },
    });
    const env = (res.mailRes as { result: V2ToolResultEnvelope }).result;
    expect(env.ok).toBe(true);
    expect(res.attemptStatus).toBe("FINALIZED");

    const extracted = readDraftDeliverable("gate-post", res.draftDir, res.outboxBodyJson, res.srcDir) as PyDict;
    expect(extracted).toBeInstanceOf(Map);
    expect(extracted.get("mutation_spec_file")).toBe("mutation-spec.json");
    const metaArr = extracted.get("mutation_meta") as PyDict[];
    expect(Array.isArray(metaArr)).toBe(true);
    expect(metaArr.length).toBe(1);
    expect(metaArr[0]!.get("category")).toBe("WIRING_OR_REGISTRATION");
    const defectsArr = extracted.get("candidate_defects") as PyDict[];
    expect(defectsArr.length).toBe(1);
    expect(defectsArr[0]!.get("dod_id")).toBe("D01");
    expect(defectsArr[0]!.get("normative_quote")).toBe("候选必须保留真实业务逻辑。");
    expect(defectsArr[0]!.get("candidate_quote")).toBe("export function computeMutationQuota");
    expect((extracted.get("letter") as PyDict).get("下游须知")).toBe("终审请复核 D01 的越界争议");
  });

  test("gate-post rejects empty, invalid JSON, array, unknown key, bad downstream_notes, and invalid schema fields attributed to draft/gate-post.json", async () => {
    const badPayloads = [
      "   \n",
      "{bad-json",
      "[]",
      JSON.stringify({ unexpected_key: 1 }),
      JSON.stringify({ report: "hijack" }),
      JSON.stringify({ downstream_notes: 123 }),
      JSON.stringify({ mutation_spec_file: "other.json" }),
      JSON.stringify({
        mutation_meta: [
          {
            name: "m1",
            category: "INVALID_CATEGORY",
            equivalent_kind: "NONE",
            equivalent_guard_file: "",
            equivalent_guard_quote: "",
          },
        ],
      }),
      JSON.stringify({
        candidate_defects: [
          {
            test: "t1",
            contract: "quote",
            where: "a.ts:1",
            normative_quote: "short",
          },
        ],
      }),
    ];
    for (const raw of badPayloads) {
      const res = await runRoleMailSend({
        role: "gate-post",
        workerName: "gate-sonnet",
        phase: "GATE_POST",
        taskId: "T111-6-gate-post",
        draftFiles: { "gate-post.json": raw },
      });
      const env = (res.mailRes as { result: V2ToolResultEnvelope }).result;
      expect(env.ok).toBe(false);
      expect(env.code).toBe("VALIDATION_REJECTED");
      expect(env.error?.message ?? "").toContain("draft/gate-post.json");
      expect(res.attemptStatus).toBe("RUNNING");
    }
  });

  test("auditor forwards valid defect_rulings and rejects invalid defect_rulings attributed to draft/review.json", async () => {
    const validReview = {
      conclusion: "通过",
      return_to: "无",
      blockers: "无",
      defect_rulings: [
        {
          test: "tests/test_gate_t111_whitebox.py::test_undefined",
          ruling: "DISMISSED_UNDEFINED_BOUNDARY",
          normative_evidence_quote: "ABSENT_IN_NORMATIVE_CONTRACT",
          note: "合同未定义该边界，按非阻塞备注结项",
        },
      ],
    };
    const okRes = await runRoleMailSend({
      role: "auditor",
      workerName: "audit-sonnet",
      phase: "AUDIT_POST",
      taskId: "T111-7-audit-post",
      draftFiles: { "review.json": JSON.stringify(validReview) },
    });
    const okEnv = (okRes.mailRes as { result: V2ToolResultEnvelope }).result;
    expect(okEnv.ok).toBe(true);
    expect(okRes.attemptStatus).toBe("FINALIZED");

    const extracted = readDraftDeliverable("auditor", okRes.draftDir, okRes.outboxBodyJson, okRes.srcDir) as PyDict;
    const rulings = extracted.get("defect_rulings") as PyDict[];
    expect(Array.isArray(rulings)).toBe(true);
    expect(rulings.length).toBe(1);
    expect(rulings[0]!.get("ruling")).toBe("DISMISSED_UNDEFINED_BOUNDARY");

    const badReviews = [
      {
        conclusion: "通过",
        return_to: "无",
        blockers: "无",
        defect_rulings: [
          {
            test: "t1",
            ruling: "NOT_AN_ENUM",
            normative_evidence_quote: "ABSENT_IN_NORMATIVE_CONTRACT",
            note: "足够长的说明文字",
          },
        ],
      },
      {
        conclusion: "通过",
        return_to: "无",
        blockers: "无",
        defect_rulings: [
          {
            test: "t1",
            ruling: "DISMISSED_UNDEFINED_BOUNDARY",
            normative_evidence_quote: "ABSENT_IN_NORMATIVE_CONTRACT",
          },
        ],
      },
      {
        conclusion: "通过",
        return_to: "无",
        blockers: "无",
        defect_rulings: [
          {
            test: "t1",
            ruling: "DISMISSED_UNDEFINED_BOUNDARY",
            normative_evidence_quote: "ABSENT_IN_NORMATIVE_CONTRACT",
            note: "太短",
          },
        ],
      },
    ];
    for (const review of badReviews) {
      const badRes = await runRoleMailSend({
        role: "auditor",
        workerName: "audit-sonnet",
        phase: "AUDIT_POST",
        taskId: "T111-7-audit-post",
        draftFiles: { "review.json": JSON.stringify(review) },
      });
      const badEnv = (badRes.mailRes as { result: V2ToolResultEnvelope }).result;
      expect(badEnv.ok).toBe(false);
      expect(badEnv.code).toBe("VALIDATION_REJECTED");
      expect(badEnv.error?.message ?? "").toContain("draft/review.json");
      expect(badRes.attemptStatus).toBe("RUNNING");
    }
  });
});
