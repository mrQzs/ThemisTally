// T111 B9/D09：BrokerAdjudicator 对 gate-post（draft/gate-post.json）与 auditor（draft/review.json defect_rulings）
// 的当场角色 Schema 校验与错误归因，以及与 Hub readDraftDeliverable 的双端提取一致性。
import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { V2_NORMALIZED_EXIT_CODES, type V2LaunchManifest, type V2Phase, type V2Role } from "@themis/contracts/quizs/v2-launch-manifest";
import { V2_TOOLS, type V2ToolResultEnvelope, type V2WorkerName } from "@themis/contracts/quizs/v2-tools";
import { BrokerAdjudicator } from "@themis/broker/adjudicator";
import type { PeerIdentity } from "@themis/broker/ipc";
import { ControlDb, sha256Prefixed } from "@themis/broker/control-db";
import { BrokerKernel } from "@themis/broker/launcher";
import { issueLaunchTicket } from "@themis/broker/ticket";
import { QUIZS_BEHAVIOR_ERRORS } from "@themis/hub/constants";
import { classifyWorkerOutcomeFailure, readDraftDeliverable } from "@themis/hub/turn";
import { ProviderPermitStore } from "@themis/quizs-base/permits";
import { end, event, serve, sseHeaders, start } from "../quizs/helpers/http-server.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const HUB_SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");
const BROKER_PIPE_EXE = join(REPO_ROOT, "dist", "native", "broker-pipe.exe");
const WORKTREE_FS_EXE = join(REPO_ROOT, "dist", "native", "worktree-fs.exe");
const CLI_ENTRY = fileURLToPath(import.meta.resolve("@themis/quizs-cli/main"));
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

describe("Live BrokerKernel + quizs worker run E2E for Fix #3 (BUDGET_EXHAUSTED & stderr) and Fix #4 (concurrent dead permits)", () => {
  test("real quizs worker run hitting max_tool_calls exits 15 with BUDGET_EXHAUSTED, logs stderr, and classifies as retryable behaviorError", async () => {
    const dir = mkdtempSync(join(tmpdir(), "themis-e2e-budget-"));
    cleanupDirs.push(dir);
    const srcDir = join(dir, "src");
    const buildDir = join(dir, "build");
    const tmpDir = join(dir, "tmp");
    const draftDir = join(dir, "draft");
    const providerStateDir = join(dir, "provider-state");
    for (const d of [srcDir, buildDir, tmpDir, draftDir, providerStateDir]) mkdirSync(d, { recursive: true });
    writeFileSync(join(srcDir, "a.txt"), "alpha\n", "utf8");

    const server = await serve((_req, res) => {
      sseHeaders(res);
      res.end(
        start()
          + event("tool_call_delta", {
            index: 0,
            id: `call_${randomUUID().slice(0, 8)}`,
            name: "fs_read",
            arguments: JSON.stringify({ path: "src/a.txt" }),
          })
          + event("tool_call_delta", {
            index: 1,
            id: `call_${randomUUID().slice(0, 8)}`,
            name: "fs_read",
            arguments: JSON.stringify({ path: "src/a.txt" }),
          })
          + end("tool_calls"),
      );
    });

    try {
      const kernel = await BrokerKernel.open({
        repoRoot: dir,
        ...(process.platform === "win32" ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
        quizsCommand: [process.execPath, CLI_ENTRY],
        hubSchemasDir: HUB_SCHEMAS_DIR,
        importLegacy: false,
      });
      try {
        const outcome = await kernel.launchWorker({
          taskId: "task_e2e_budget_exhausted",
          projectId: "proj_t111",
          workerName: "gate-sonnet",
          role: "gate-post",
          attemptPurpose: "STAGE",
          phase: "GATE_POST",
          promptText: "Trigger tool call budget exhaustion.",
          roleTools: [...V2_TOOLS],
          readRoots: ["src", "build", "tmp", "draft"],
          writeRules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
          providerRef: "loopback-sse",
          modelId: "loopback-v1",
          requestedThinkingLevel: "off",
          limits: { max_tool_calls: 1, max_inference_calls: 4 },
          providerBundle: {
            mode: "loopback-sse",
            provider_state_dir: providerStateDir,
            loopback_endpoint: server.endpoint,
            test_mode: true,
          },
          roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
          requireRoleSchemaValidation: false,
        });

        expect(outcome.normalizedCode).toBe(V2_NORMALIZED_EXIT_CODES.TIMEOUT_OR_RESOURCE_LIMIT);
        expect(outcome.finalized).toBe(false);
        expect(outcome.telemetry?.error_class).toBe("BUDGET_EXHAUSTED");

        const logDir = join(kernel.stateDir, "logs", outcome.attemptId);
        const stderrText = existsSync(join(logDir, "stderr.log")) ? readFileSync(join(logDir, "stderr.log"), "utf8") : "";
        const stdoutText = existsSync(join(logDir, "stdout.log")) ? readFileSync(join(logDir, "stdout.log"), "utf8") : "";
        expect(stderrText).toContain("worker run stopped: BUDGET_EXHAUSTED");

        const classified = classifyWorkerOutcomeFailure(outcome.normalizedCode, outcome.telemetry, stdoutText, stderrText);
        expect(classified.timedOut).toBe(false);
        expect(classified.apiErr).toBeNull();
        expect(classified.behaviorError).toBe(QUIZS_BEHAVIOR_ERRORS["BUDGET_EXHAUSTED"]!);

        // Even if telemetry were null, stderr fallback classifies identically
        const classifiedFallback = classifyWorkerOutcomeFailure(outcome.normalizedCode, null, stdoutText, stderrText);
        expect(classifiedFallback.timedOut).toBe(false);
        expect(classifiedFallback.apiErr).toBeNull();
        expect(classifiedFallback.behaviorError).toBe(QUIZS_BEHAVIOR_ERRORS["BUDGET_EXHAUSTED"]!);
      } finally {
        await kernel.close();
      }
    } finally {
      await server.close();
    }
  }, 30_000);

  test("real quizs worker run failure writes error summary to stderr.log and classifyWorkerOutcomeFailure surfaces real error (not stack frames)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "themis-e2e-errlog-"));
    cleanupDirs.push(dir);
    const srcDir = join(dir, "src");
    const buildDir = join(dir, "build");
    const tmpDir = join(dir, "tmp");
    const draftDir = join(dir, "draft");
    const providerStateDir = join(dir, "provider-state");
    for (const d of [srcDir, buildDir, tmpDir, draftDir, providerStateDir]) mkdirSync(d, { recursive: true });

    const kernel = await BrokerKernel.open({
      repoRoot: dir,
      ...(process.platform === "win32" ? { brokerPipeExe: BROKER_PIPE_EXE, worktreeFsExe: WORKTREE_FS_EXE } : {}),
      quizsCommand: [process.execPath, CLI_ENTRY],
      hubSchemasDir: HUB_SCHEMAS_DIR,
      importLegacy: false,
    });
    try {
      const outcome = await kernel.launchWorker({
        taskId: "task_e2e_crash_stderr",
        projectId: "proj_t111",
        workerName: "gate-sonnet",
        role: "gate-post",
        attemptPurpose: "STAGE",
        phase: "GATE_POST",
        promptText: "Trigger provider error to verify stderr logging.",
        roleTools: [...V2_TOOLS],
        readRoots: ["src", "build", "tmp", "draft"],
        writeRules: [{ root: "draft", pattern: "**", actions: ["create", "modify", "delete"] }],
        providerRef: "loopback-sse",
        modelId: "loopback-v1",
        requestedThinkingLevel: "off",
        providerBundle: {
          mode: "loopback-sse",
          provider_state_dir: providerStateDir,
          loopback_endpoint: "http://127.0.0.1:1/unreachable-endpoint",
          test_mode: true,
        },
        roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
        requireRoleSchemaValidation: false,
      });

      expect(outcome.finalized).toBe(false);
      const logDir = join(kernel.stateDir, "logs", outcome.attemptId);
      const stderrText = existsSync(join(logDir, "stderr.log")) ? readFileSync(join(logDir, "stderr.log"), "utf8") : "";
      expect(stderrText).toContain("worker run failed (exit_code=");

      const classified = classifyWorkerOutcomeFailure(19, outcome.telemetry, "", stderrText);
      expect(classified.apiErr).toContain("worker run failed (exit_code=");
      expect(classified.apiErr).not.toMatch(/退出码 19：at\s+/u);
    } finally {
      await kernel.close();
    }
  }, 30_000);

  test("concurrent reclaimDeadUnknownRemote across two stores reclaims dead permits exactly once without SQLITE_BUSY", async () => {
    const stateDir = mkdtempSync(join(tmpdir(), "themis-permits-concurrent-"));
    cleanupDirs.push(stateDir);
    const permitsModuleUrl = new URL("../../packages/quizs-base/src/permits.ts", import.meta.url).href;

    for (const attId of ["preq_dead_c1", "preq_dead_c2"]) {
      const child = spawnSync(
        process.execPath,
        [
          "--eval",
          `import { ProviderPermitStore } from ${JSON.stringify(permitsModuleUrl)};
           const s = new ProviderPermitStore(${JSON.stringify(stateDir)});
           const p = await s.acquire({ scope: "scope-concurrent", capacity: 3, attemptId: ${JSON.stringify(attId)}, signal: new AbortController().signal });
           p.dispatch();
           s.close();`,
        ],
        { encoding: "utf8", timeout: 15_000, windowsHide: true },
      );
      expect(child.status).toBe(0);
    }

    const storeA = new ProviderPermitStore(stateDir);
    const storeB = new ProviderPermitStore(stateDir);
    try {
      const live = await storeA.acquire({
        scope: "scope-concurrent",
        capacity: 3,
        attemptId: "preq_live_c1",
        signal: new AbortController().signal,
      });
      live.dispatch();
      live.finish("unknown_remote");

      const [resA, resB] = await Promise.all([
        Promise.resolve().then(() => storeA.reclaimDeadUnknownRemote("scope-concurrent")),
        Promise.resolve().then(() => storeB.reclaimDeadUnknownRemote("scope-concurrent")),
      ]);
      const combined = [...resA, ...resB].map((r) => r.attempt_id).sort();
      expect(combined).toEqual(["preq_dead_c1", "preq_dead_c2"]);
      expect(storeA.inspect("scope-concurrent").occupied).toBe(1);
      expect(storeA.listOpen().map((p) => [p.attempt_id, p.owner_alive])).toEqual([["preq_live_c1", true]]);
      live.close();
    } finally {
      storeA.close();
      storeB.close();
    }
  });
});
