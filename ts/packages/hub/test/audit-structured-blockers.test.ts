import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  formatVerifiedStructuredBlockers,
  verifyAuditPostForensics,
  verifyAuditPreForensics,
  verifyStructuredBlockers,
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

const NORMATIVE_QUOTE = "D01：候选必须对空输入返回明确错误，不得抛出未捕获异常。";
const TARGET_CODE = "const uniqueTarget = compute(input);\n  return uniqueTarget.value;";

function setupFixtureRepo(): {
  root: string;
  hub: Hub;
  ts: PyDict;
  gateDir: string;
  postDir: string;
  cleanup: () => void;
} {
  const root = mkdtempSync(join(tmpdir(), "themis-t116-unit-"));
  const hub = new Hub(root);
  hub.ensure();
  const gateDir = join(root, "gate");
  const baseDir = join(root, "base");
  const postDir = join(root, "post-attempt-001");
  const runDir = join(root, ".agent", "runs", "t116-unit", "attempt-001");
  mkdirSync(join(gateDir, "tests"), { recursive: true });
  mkdirSync(join(baseDir, "tests"), { recursive: true });
  mkdirSync(join(postDir, "src"), { recursive: true });
  mkdirSync(runDir, { recursive: true });

  const fileContent = [
    "// header line",
    "const uniqueTarget = compute(input);",
    "  return uniqueTarget.value;",
    "// duplicate line below",
    "const dupAnchor = 1;",
    "const dupAnchor = 1;",
  ].join("\n");
  writeFileSync(join(gateDir, "tests", "test_gate.py"), fileContent, "utf8");
  writeFileSync(join(postDir, "src", "target.ts"), fileContent, "utf8");
  writeFileSync(
    join(postDir, "mutation-spec.json"),
    JSON.stringify({
      mutations: [
        { name: "EQ-MUT-1", equivalent: "defensive unreachable branch" },
        { name: "NON-EQ-1" },
      ],
    }),
    "utf8",
  );

  const ts = py({
    task: "T116",
    contract_task: "t116-unit",
    contract: {
      key: "t116-unit",
      sha256: "a".repeat(64),
      public_surface: { items: [{ surface_id: "PS-1" }] },
    },
    oracle: { sha: "b".repeat(40) },
    workspaces: {
      gate: { path: gateDir },
      base: { path: baseDir },
      "post-attempt-001": { path: postDir },
    },
    exec: { run_dir: runDir },
    gate_post: {},
    audit_pre: {},
    audit_post: {},
    audit_history: [],
    decisions: [],
  }) as PyDict;

  const [mdPath, jsPath] = contractPaths(hub, ts);
  mkdirSync(dirname(mdPath), { recursive: true });
  writeFileSync(
    mdPath,
    [
      "## Goal",
      "确保审核退单具备真实反例输入与状态推演。",
      "",
      "## Definition of done",
      `- ${NORMATIVE_QUOTE}`,
      "- D02：范围与元数据审查项。",
      "",
      "## Repo navigation",
      "禁止当成规范合同引用的代码地图文字。",
      "",
      "## Rework",
      "禁止当成规范合同引用的历史返工文字。",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    jsPath,
    JSON.stringify({
      definition_of_done: [
        { id: "D01", evidence: ["V02"] },
        { id: "D02", evidence: ["scope"] },
      ],
      checks: [{ id: "G01" }, { id: "V02" }],
    }),
    "utf8",
  );
  mkdirSync(hub.taskDir("T116-1-plan"), { recursive: true });
  writeFileSync(join(hub.taskDir("T116-1-plan"), "report.md"), "规划报告独有需求段落，供 PLAN_GOAL 对照。\n", "utf8");

  return {
    root,
    hub,
    ts,
    gateDir,
    postDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function makeBlocker(overrides: Record<string, unknown> = {}): PyDict {
  return py({
    blocker_id: "B1",
    return_target: "执行端",
    blocker_kind: "COUNTEREXAMPLE_TRACE",
    clause_or_mutant_id: "D01",
    normative_quote: NORMATIVE_QUOTE,
    target_file: "src/target.ts",
    target_quote: TARGET_CODE,
    counterexample_input: "传入 null 空输入调用 compute(null)",
    corrupted_state: "未返回明确错误对象而是直接抛出 TypeError 异常",
    ...overrides,
  }) as PyDict;
}

describe("T116 A2 01 - Schema 11-keyword subset & nine-field contract", () => {
  test("audit.json obeys 11-keyword subset and defines structured_blockers nine fields", () => {
    const schema = roleSchema("audit");
    expect(schemaProblems(schema)).toEqual([]);
    expect(schema.get("required")).toEqual(["letter", "report", "state"]);
    const props = schema.get("properties") as PyDict;
    const sb = props.get("structured_blockers") as PyDict;
    expect(sb.get("type")).toBe("array");
    const items = sb.get("items") as PyDict;
    expect(items.get("additionalProperties")).toBe(false);
    const req = items.get("required") as string[];
    expect(req.length).toBe(9);
    const itemProps = items.get("properties") as PyDict;
    expect((itemProps.get("blocker_id") as PyDict).get("pattern")).toBe("^B[1-9][0-9]*$");
    expect(Number((itemProps.get("target_quote") as PyDict).get("maxLength"))).toBe(300);
  });
});

describe("T116 A2 02 - Broker first-stage adjudication (PS-12..PS-30)", () => {
  test("Broker accepts valid structured_blockers and attributes invalid fields to draft/review.json", async () => {
    const root = mkdtempSync(join(tmpdir(), "themis-t116-broker-"));
    const schemasDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../scripts/hub/schemas");
    try {
      const sendReview = async (reviewObj: unknown) => {
        const dir = join(root, randomUUID());
        for (const sub of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, sub), { recursive: true });
        writeFileSync(join(dir, "draft", "report.md"), "D01 D02", "utf8");
        writeFileSync(join(dir, "draft", "state.md"), "state", "utf8");
        writeFileSync(join(dir, "draft", "review.json"), JSON.stringify(reviewObj), "utf8");
        const db = ControlDb.open(join(dir, "control.db"));
        try {
          const attemptId = `att_${randomUUID()}`;
          const sessionId = `sess_${randomUUID()}`;
          const taskId = "T116-7-audit-post";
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
            phase: "AUDIT_POST",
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
              "INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', 'AUDIT_POST', 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)",
            )
            .run(taskId, manifest.policy_sha256, now, now);
          db.db
            .prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, 'auditor', ?)")
            .run(sessionId, taskId, now);
          db.db
            .prepare(
              "INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w_audit', 'auditor', 'AUDIT_POST', 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)",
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
            roots: { src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft: join(dir, "draft") },
            turnDeadlineMonoMs: Math.floor(performance.now()) + 60000,
            requireRoleSchemaValidation: true,
          });
          const peer = { clientPid: process.pid, processStartId: "t116-unit" };
          const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch: "epoch", grantManifestSha256: sha });
          await adj.handleRpc(
            "worker.bootstrap",
            { ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t116-unit", launch_manifest_sha256: sha },
            peer,
          );
          const rpcRes = await adj.handleRpc(
            "worker.tool",
            {
              attempt_id: attemptId,
              kernel_epoch: "epoch",
              fence: 1,
              call_id: "c1",
              accepted_response_id: "r1",
              call_index: 0,
              operation_key: `op_${randomUUID()}`,
              tool: "mail_send",
              arguments: {
                to: "womovie-c8",
                kind: "DELIVERY",
                disposition: "DELIVERED",
                summary: "rework",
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
          const rowStatus = (db.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId) as { status: string }).status;
          const outbox = db.getTerminalOutboxMessage(attemptId);
          return { rpcRes, rowStatus, outboxBody: outbox?.body_json ?? null, draftDir: join(dir, "draft"), dir };
        } finally {
          db.close();
        }
      };

      const validRow = {
        blocker_id: "B1",
        return_target: "执行端",
        blocker_kind: "UNMET_CONTRACT_CLAUSE",
        clause_or_mutant_id: "D01",
        normative_quote: NORMATIVE_QUOTE,
        target_file: "MISSING_FILE",
        target_quote: "MISSING_TARGET",
        counterexample_input: "传入 null 调用 compute",
        corrupted_state: "抛出未捕获的 TypeError 异常",
      };
      const baseReview = { conclusion: "返工", return_to: "执行端", blockers: "D01 未实现" };
      const good = await sendReview({ ...baseReview, structured_blockers: [validRow] });
      const goodEnv = (good.rpcRes as { result: { ok: boolean; code: string } }).result;
      expect(goodEnv.ok).toBe(true);
      expect(goodEnv.code).toBe("OK");
      expect(good.rowStatus).toBe("FINALIZED");

      const badCases = [
        { ...baseReview, structured_blockers: null },
        { ...baseReview, structured_blockers: [{ ...validRow, blocker_id: "B0" }] },
        { ...baseReview, structured_blockers: [{ ...validRow, blocker_kind: "INVALID" }] },
        { ...baseReview, structured_blockers: [{ ...validRow, return_target: "无效端" }] },
        { ...baseReview, structured_blockers: [{ ...validRow, extra_prop: 1 }] },
        { ...baseReview, review_schema_v2: true },
      ];
      for (const badObj of badCases) {
        const res = await sendReview(badObj);
        const env = (res.rpcRes as { result: { ok: boolean; code: string; retryable: boolean; error: { message: string } } }).result;
        expect(env.ok).toBe(false);
        expect(env.code).toBe("VALIDATION_REJECTED");
        expect(env.retryable).toBe(true);
        expect(env.error.message.startsWith("draft/review.json: ")).toBe(true);
        expect(res.rowStatus).toBe("RUNNING");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("T116 A2 03 - Hub second-stage readDraftDeliverable & deliveredOutput", () => {
  test("readDraftDeliverable preserves structured_blockers as PyDict array and passes deliveredOutput", () => {
    const root = mkdtempSync(join(tmpdir(), "themis-t116-hubdraft-"));
    try {
      const draft = join(root, "draft");
      mkdirSync(draft, { recursive: true });
      writeFileSync(join(draft, "report.md"), "D01 D02", "utf8");
      writeFileSync(join(draft, "state.md"), "state", "utf8");
      const mail = JSON.stringify({ kind: "DELIVERY", summary: "rework" });
      const valid = {
        conclusion: "返工",
        return_to: "合同端",
        blockers: "D01",
        structured_blockers: [
          {
            blocker_id: "B1",
            return_target: "合同端",
            blocker_kind: "UNMET_CONTRACT_CLAUSE",
            clause_or_mutant_id: "D01",
            normative_quote: NORMATIVE_QUOTE,
            target_file: "MISSING_FILE",
            target_quote: "MISSING_TARGET",
            counterexample_input: "传入 null 空对象参数",
            corrupted_state: "抛出未捕获异常导致崩溃",
          },
        ],
      };
      writeFileSync(join(draft, "review.json"), JSON.stringify(valid), "utf8");
      const out = readDraftDeliverable("auditor", draft, mail, root) as PyDict;
      expect(out).toBeInstanceOf(Map);
      expect(out.get("review_schema_v2")).toBe(true);
      expect(deliveredOutput("audit", out)).toEqual([out, null]);

      for (const badVal of [null, "str", {}]) {
        writeFileSync(join(draft, "review.json"), JSON.stringify({ ...valid, structured_blockers: badVal }), "utf8");
        expect(readDraftDeliverable("auditor", draft, mail, root)).toBeNull();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("T116 A2 04 - Trigger, mutual exclusion, 1..20 limit & legacy exemption", () => {
  test("enforces pass/rework mutual exclusion, 1..20 count, unique blocker_id, and legacy non-v2 exemption", () => {
    const f = setupFixtureRepo();
    try {
      const passFields = py({ 结论: "通过", 退回: "无", 阻塞项: "无" }) as PyDict;
      const reworkFields = py({ 结论: "返工", 退回: "执行端", 阻塞项: "D01" }) as PyDict;
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "7-audit-post",
          "通过",
          passFields,
          py({ review_schema_v2: true, structured_blockers: [makeBlocker()] }),
        ).join("\n"),
      ).toContain("结论为通过时");
      expect(
        verifyStructuredBlockers(f.hub, f.ts, "7-audit-post", "通过", passFields, py({ review_schema_v2: true, structured_blockers: [] })),
      ).toEqual([]);
      expect(
        verifyStructuredBlockers(f.hub, f.ts, "7-audit-post", "返工", reworkFields, py({ review_schema_v2: true })).join("\n"),
      ).toContain("非空的 structured_blockers");
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "7-audit-post",
          "返工",
          reworkFields,
          py({ review_schema_v2: true, structured_blockers: Array.from({ length: 21 }, (_, i) => makeBlocker({ blocker_id: `B${i + 1}` })) }),
        ).join("\n"),
      ).toContain("至多 20 条");
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "7-audit-post",
          "返工",
          reworkFields,
          py({ review_schema_v2: true, structured_blockers: [makeBlocker(), makeBlocker()] }),
        ).join("\n"),
      ).toContain("重复的 blocker_id");
      // Legacy non-v2 without structured_blockers key is exempt
      expect(verifyStructuredBlockers(f.hub, f.ts, "7-audit-post", "返工", reworkFields, py({ report: "legacy" }))).toEqual([]);
    } finally {
      f.cleanup();
    }
  });
});

describe("T116 A2 05 - Return target reconciliation & A1 hollow matrix bidirectional check", () => {
  test("reconciles mixed-delimiter return_to sets, restricts 4-audit-pre targets, and enforces hollow dod_id pairing", () => {
    const f = setupFixtureRepo();
    try {
      const b1 = makeBlocker({ blocker_id: "B1", return_target: "执行端" });
      const b2 = makeBlocker({
        blocker_id: "B2",
        return_target: "战后门禁",
        blocker_kind: "EQUIVALENT_MUTANT_FALLACY",
        clause_or_mutant_id: "EQ-MUT-1",
        normative_quote: "MUTATION_EQUIVALENCE_CHALLENGE",
        target_file: "MISSING_FILE",
        target_quote: "MISSING_TARGET",
      });
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "7-audit-post",
          "返工",
          py({ 结论: "返工", 退回: "执行端, 战后门禁", 阻塞项: "B1 B2" }) as PyDict,
          py({ review_schema_v2: true, structured_blockers: [b1, b2] }),
        ),
      ).toEqual([]);
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "7-audit-post",
          "返工",
          py({ 结论: "返工", 退回: "执行端", 阻塞项: "B1 B2" }) as PyDict,
          py({ review_schema_v2: true, structured_blockers: [b1, b2] }),
        ).join("\n"),
      ).toContain("return_target 集合与信件 退回 栏不一致");
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "4-audit-pre",
          "返工",
          py({ 结论: "返工", 退回: "执行端", 阻塞项: "B1" }) as PyDict,
          py({ review_schema_v2: true, structured_blockers: [b1] }),
        ).join("\n"),
      ).toContain("一审（4-audit-pre）");

      const hollowMatrixRow = py({
        dod_id: "D01",
        normative_dod_quote: NORMATIVE_QUOTE,
        minimal_stub_hypothesis: "returns fixed sentinel value",
        killing_test_file: "HOLLOW_OR_MISSING_ASSERTION",
        killing_test_line_or_case: "HOLLOW_OR_MISSING_ASSERTION",
        killing_assertion_quote: "HOLLOW_OR_MISSING_ASSERTION",
      });
      const wrongIdBlocker = makeBlocker({
        return_target: "门禁端",
        clause_or_mutant_id: "D02",
        target_file: "HOLLOW_OR_MISSING_ASSERTION",
        target_quote: "HOLLOW_OR_MISSING_ASSERTION",
      });
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "4-audit-pre",
          "返工",
          py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01 空心" }) as PyDict,
          py({ review_schema_v2: true, stub_penetration_matrix: [hollowMatrixRow], structured_blockers: [wrongIdBlocker] }),
        ).join("\n"),
      ).toContain('clause_or_mutant_id="D01"');

      const matchingBlocker = makeBlocker({
        return_target: "门禁端",
        clause_or_mutant_id: "D01",
        target_file: "HOLLOW_OR_MISSING_ASSERTION",
        target_quote: "HOLLOW_OR_MISSING_ASSERTION",
      });
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "4-audit-pre",
          "返工",
          py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01 空心" }) as PyDict,
          py({ review_schema_v2: true, stub_penetration_matrix: [hollowMatrixRow], structured_blockers: [matchingBlocker] }),
        ),
      ).toEqual([]);
    } finally {
      f.cleanup();
    }
  });
});

describe("T116 A2 06 - Three blocker_kind positive flows", () => {
  test("validates UNMET_CONTRACT_CLAUSE, COUNTEREXAMPLE_TRACE, and EQUIVALENT_MUTANT_FALLACY", () => {
    const f = setupFixtureRepo();
    try {
      const unmet = makeBlocker({
        blocker_id: "B1",
        blocker_kind: "UNMET_CONTRACT_CLAUSE",
        clause_or_mutant_id: "PS-1",
        target_file: "MISSING_FILE",
        target_quote: "MISSING_TARGET",
      });
      const trace = makeBlocker({
        blocker_id: "B2",
        blocker_kind: "COUNTEREXAMPLE_TRACE",
        clause_or_mutant_id: "D01",
      });
      const eqGate = makeBlocker({
        blocker_id: "B3",
        return_target: "战后门禁",
        blocker_kind: "EQUIVALENT_MUTANT_FALLACY",
        clause_or_mutant_id: "EQ-MUT-1",
        normative_quote: "MUTATION_EQUIVALENCE_CHALLENGE",
        target_file: "MISSING_FILE",
        target_quote: "MISSING_TARGET",
      });
      expect(
        verifyAuditPostForensics(
          f.hub,
          f.ts,
          "7-audit-post",
          "返工",
          py({ 结论: "返工", 退回: "执行端、战后门禁", 阻塞项: "B1 B2 B3" }) as PyDict,
          py({ review_schema_v2: true, structured_blockers: [unmet, trace, eqGate] }),
        ),
      ).toEqual([]);
    } finally {
      f.cleanup();
    }
  });
});

describe("T116 A2 07 - Non-normative section & invalid clause/mutant rejections", () => {
  test("rejects Repo navigation/Rework quotes, unknown clause IDs, and non-equivalent mutants", () => {
    const f = setupFixtureRepo();
    try {
      const fields = py({ 结论: "返工", 退回: "执行端", 阻塞项: "D01" }) as PyDict;
      for (const badPatch of [
        { normative_quote: "禁止当成规范合同引用的代码地图文字。" },
        { normative_quote: "禁止当成规范合同引用的历史返工文字。" },
        { clause_or_mutant_id: "D99" },
        { blocker_kind: "EQUIVALENT_MUTANT_FALLACY", clause_or_mutant_id: "EQ-MUT-1", normative_quote: "MUTATION_EQUIVALENCE_CHALLENGE" },
        { blocker_kind: "EQUIVALENT_MUTANT_FALLACY", clause_or_mutant_id: "NON-EQ-1" },
      ]) {
        const errs = verifyStructuredBlockers(
          f.hub,
          f.ts,
          "7-audit-post",
          "返工",
          fields,
          py({ review_schema_v2: true, structured_blockers: [makeBlocker(badPatch)] }),
        );
        expect(errs.length).toBeGreaterThan(0);
      }
    } finally {
      f.cleanup();
    }
  });
});

describe("T116 A2 08 - Anti-taste nitpick fence & code-leak/vague-text guards", () => {
  test("blocks subjective style/null-check nitpicks without concrete failure and allows real crash traces", () => {
    const f = setupFixtureRepo();
    try {
      const fields = py({ 结论: "返工", 退回: "执行端", 阻塞项: "建议优化" }) as PyDict;
      const tasteBlocker = makeBlocker({
        counterexample_input: "建议增加防御性判空，尽管类型签名已保证非空",
        corrupted_state: "函数行数偏长建议拆分，变量命名不够优雅",
      });
      const errs = verifyStructuredBlockers(
        f.hub,
        f.ts,
        "7-audit-post",
        "返工",
        fields,
        py({ review_schema_v2: true, structured_blockers: [tasteBlocker] }),
      );
      expect(errs.join("\n")).toContain(
        "退回执行端的 Blocker 必须给出 counterexample_input 触发的具体错误状态或违约结果，纯重构/命名/函数拆分/类型已非空的防御性建议请写入 report.md，不得作为返工阻塞项",
      );

      const concreteBlocker = makeBlocker({
        counterexample_input: "建议改为处理空数组输入 []",
        corrupted_state: "传入 [] 时索引越界返回 undefined 并抛出 TypeError",
      });
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "7-audit-post",
          "返工",
          fields,
          py({ review_schema_v2: true, structured_blockers: [concreteBlocker] }),
        ),
      ).toEqual([]);

      for (const badInput of ["无", "代码审查", "+addedLine", "-removedLine", "```ts\nconst a = 1;\n```"]) {
        expect(
          verifyStructuredBlockers(
            f.hub,
            f.ts,
            "7-audit-post",
            "返工",
            fields,
            py({ review_schema_v2: true, structured_blockers: [makeBlocker({ counterexample_input: badInput })] }),
          ).length,
        ).toBeGreaterThan(0);
      }
    } finally {
      f.cleanup();
    }
  });
});

describe("T116 A2 09 - Target file resolution, uniqueness, symlinks & oracle fallback", () => {
  test("resolves NORMATIVE_CONTRACT, PLAN_REPORT, VFS src/ prefix, oracle git blob, and blocks symlinks/traversal", () => {
    const f = setupFixtureRepo();
    try {
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "4-audit-pre",
          "返工",
          py({ 结论: "返工", 退回: "合同端", 阻塞项: "PLAN_GOAL" }) as PyDict,
          py({
            review_schema_v2: true,
            structured_blockers: [
              makeBlocker({
                return_target: "合同端",
                clause_or_mutant_id: "PLAN_GOAL",
                normative_quote: "规划报告独有需求段落，供 PLAN_GOAL 对照。",
                target_file: "PLAN_REPORT",
                target_quote: "规划报告独有需求段落",
              }),
            ],
          }),
        ),
      ).toEqual([]);

      // Duplicate quote rejected
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "4-audit-pre",
          "返工",
          py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01" }) as PyDict,
          py({
            review_schema_v2: true,
            structured_blockers: [
              makeBlocker({ return_target: "门禁端", target_file: "src/tests/test_gate.py", target_quote: "const dupAnchor = 1;" }),
            ],
          }),
        ).join("\n"),
      ).toContain("命中多处");

      // Symlink / junction escape rejected
      const outside = join(f.root, "outside");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "escape.py"), TARGET_CODE, "utf8");
      symlinkSync(outside, join(f.gateDir, "linked"), process.platform === "win32" ? "junction" : "dir");
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "4-audit-pre",
          "返工",
          py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01" }) as PyDict,
          py({
            review_schema_v2: true,
            structured_blockers: [
              makeBlocker({ return_target: "门禁端", target_file: "linked/escape.py", target_quote: TARGET_CODE }),
            ],
          }),
        ).join("\n"),
      ).toContain("符号链接或重解析点");

      // Oracle git blob fallback when absent from gate worktree
      execFileSync("git", ["init", "-q"], { cwd: f.root });
      mkdirSync(join(f.root, "tests"), { recursive: true });
      writeFileSync(join(f.root, "tests", "oracle_only.py"), TARGET_CODE, "utf8");
      execFileSync("git", ["add", "tests/oracle_only.py"], { cwd: f.root });
      execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@e.invalid", "commit", "-qm", "oracle"], { cwd: f.root });
      const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: f.root, encoding: "utf8" }).trim();
      (f.ts.get("oracle") as PyDict).set("sha", sha);
      expect(
        verifyStructuredBlockers(
          f.hub,
          f.ts,
          "4-audit-pre",
          "返工",
          py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01" }) as PyDict,
          py({
            review_schema_v2: true,
            structured_blockers: [
              makeBlocker({ return_target: "门禁端", target_file: "src/tests/oracle_only.py", target_quote: TARGET_CODE }),
            ],
          }),
        ),
      ).toEqual([]);
    } finally {
      f.cleanup();
    }
  });
});

describe("T116 A2 10 - Engine verifyDelivery dual paths & afterDelivery line-resolved audit_history", () => {
  test("wires A2 before hotfix exemption, concatenates postDefects errors, and merges file:Lstart-Lend into audit_history", async () => {
    const f = setupFixtureRepo();
    try {
      const dummyRunner = { run: async () => new Map<string, PyValue>() };
      const engine = new Engine(f.hub, dummyRunner, "T116", REAL_ENGINE_DEPS);

      // Hotfix + v2 + rework without structured_blockers must be rejected by A2
      (f.ts.get("oracle") as PyDict).set("hotfix_diff", "diff --git a/x b/x");
      const hotErrs = await engine.verifyDelivery(
        f.ts,
        "audit-sonnet",
        "4-audit-pre",
        py({ review_schema_v2: true, report: "D01 D02" }),
        py({ 结论: "返工", 退回: "门禁端", 阻塞项: "D01" }) as PyDict,
      );
      expect(hotErrs.join("\n")).toContain("非空的 structured_blockers");

      // Post-audit whitebox_mutate with postDefects concatenates defect_rulings errors AND A2 errors
      f.ts.set("gate_post_mode", "whitebox_mutate");
      f.ts.set(
        "gate_post",
        py({
          deselected_mutations_ok: true,
          defects: [{ test: "tests/wb.py::test_bug", contract: NORMATIVE_QUOTE, where: "src/target.ts:2" }],
        }),
      );
      const concatErrs = await engine.verifyDelivery(
        f.ts,
        "audit-sonnet",
        "7-audit-post",
        py({
          review_schema_v2: true,
          defect_rulings: [{ test: "wrong", ruling: "CONFIRMED_CONTRACT_BUG", normative_evidence_quote: NORMATIVE_QUOTE, note: "fix bug" }],
        }),
        py({ 结论: "返工", 退回: "执行端", 阻塞项: "fix" }) as PyDict,
      );
      expect(concatErrs.join("\n")).toContain("defect_rulings");
      expect(concatErrs.join("\n")).toContain("非空的 structured_blockers");

      // afterDelivery merges original blockers + CONFIRMED/DISMISSED + resolved file:L2-L3 structured line
      const validOut = py({
        review_schema_v2: true,
        defect_rulings: [
          { test: "tests/wb.py::test_bug", ruling: "CONFIRMED_CONTRACT_BUG", normative_evidence_quote: NORMATIVE_QUOTE, note: "修复空输入崩溃" },
        ],
        structured_blockers: [makeBlocker()],
      });
      await engine.afterDelivery(f.ts, "7-audit-post", py({ 结论: "返工", 退回: "执行端", 阻塞项: "原始阻塞说明" }) as PyDict, validOut);
      const hist = (f.ts.get("audit_history") as PyDict[]).at(-1)!;
      const blockersText = String(hist.get("blockers"));
      expect(blockersText).toContain("原始阻塞说明");
      expect(blockersText).toContain("[CONFIRMED_CONTRACT_BUG] tests/wb.py::test_bug：修复空输入崩溃");
      expect(blockersText).toContain("target=src/target.ts:L2-L3 |");
      expect(formatVerifiedStructuredBlockers(f.hub, f.ts, "7-audit-post", null)).toBeNull();
    } finally {
      f.cleanup();
    }
  });
});

describe("T116 A2 11 - Prompt tokens & legacy T111/A1 zero regression", () => {
  test("turnPrompt and constants include A2 tokens while preserving legacy T111/T115 behavior", async () => {
    const f = setupFixtureRepo();
    try {
      for (const id of ["T116", "T116-4-audit-pre", "T116-7-audit-post"]) {
        mkdirSync(f.hub.taskDir(id), { recursive: true });
      }
      writeFileSync(join(f.hub.taskDir("T116"), "brief.md"), "# Brief\n", "utf8");
      f.ts.set("title", "T116");
      f.ts.set("stages", new Map());
      f.ts.set("notes", []);
      f.ts.set("reworks", new Map());

      const pre = turnPrompt(f.hub, f.ts, "audit-sonnet", "T116-4-audit-pre", [], f.root);
      const post = turnPrompt(f.hub, f.ts, "audit-sonnet", "T116-7-audit-post", [], f.root);
      for (const txt of [pre, post, OUTPUT_SPECS["audit"]!, ROLE_EXTRA_OUTPUT["audit"]!]) {
        expect(txt).toContain("structured_blockers");
        expect(txt).toContain("MISSING_TARGET");
        expect(txt).toContain("MUTATION_EQUIVALENCE_CHALLENGE");
      }
      expect(verifyAuditPreForensics(f.hub, f.ts, "返工", py({ 结论: "返工", 退回: "合同端", 阻塞项: "无" }) as PyDict, py({ report: "D01 D02" }))).toEqual([]);
    } finally {
      f.cleanup();
    }
  });
});
