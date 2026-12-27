import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { utcNow } from "@themis/base/clock";
import { canonicalJson } from "@themis/base/jcs";
import { type PyDict, type PyValue, loads } from "@themis/base/pyjson";
import { V2_TOOLS } from "@themis/contracts/quizs/v2-tools";
import { BrokerAdjudicator } from "../../broker/src/adjudicator.ts";
import { ControlDb, sha256Prefixed } from "../../broker/src/control-db.ts";
import { issueLaunchTicket } from "../../broker/src/ticket.ts";
import { verifyAuditPostForensics, verifyEquivalenceRulings } from "../src/audit-forensics.ts";
import { OUTPUT_SPECS, ROLE_EXTRA_OUTPUT } from "../src/constants.ts";
import { deliveredOutput } from "../src/delivery.ts";
import { Engine } from "../src/engine.ts";
import { REAL_GATE_POST_DEPS, runMutations } from "../src/gatepost.ts";
import { Hub } from "../src/mailbox.ts";
import { extractEquivalentDeclarations, mutationQuotaProblems } from "../src/mutation-quota.ts";
import { turnPrompt } from "../src/prompt.ts";
import { SCHEMA_KEYWORDS, schemaProblems } from "../src/schema.ts";
import { newTaskState } from "../src/taskstate.ts";
import { readDraftDeliverable } from "../src/turn.ts";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const SCHEMAS_DIR = join(REPO_ROOT, "scripts", "hub", "schemas");
const CARD_TITLE = "## 等价变异固定分类与非自指守卫行区间卡片（equivalence_rulings 1:1 核销，内核）";
const EXPECTED_KINDS = [
  "NONE",
  "DEAD_DEFENSIVE_BRANCH",
  "OBSERVATIONALLY_IDENTICAL_MATH",
  "NON_CONTRACTUAL_LOG_OR_METRIC",
  "EXHAUSTIVE_NEVER_BRANCH",
  "IDEMPOTENT_FAST_PATH",
  "DEFENSIVE_UPSTREAM_GUARD",
];

function py(value: unknown): PyValue {
  if (value instanceof Map) return value as PyDict;
  if (Array.isArray(value)) return value.map((item) => py(item));
  if (value !== null && typeof value === "object") {
    return new Map(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, py(v)]));
  }
  return value as PyValue;
}

function makeTempRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeWorkspaceFiles(workspace: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(workspace, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

describe("T117 A3 01 - Dual-stage schemas (gate_post_schema_v2 & equivalence_rulings) and Broker/Hub symmetry", () => {
  test("gate.json and audit.json obey 11-keyword subset, preserve required, and define 7 enums and equivalence_rulings", () => {
    const gateRaw = readFileSync(join(SCHEMAS_DIR, "gate.json"), "utf8");
    const auditRaw = readFileSync(join(SCHEMAS_DIR, "audit.json"), "utf8");
    expect(schemaProblems(loads(gateRaw))).toEqual([]);
    expect(schemaProblems(loads(auditRaw))).toEqual([]);

    const gateJson = JSON.parse(gateRaw);
    const auditJson = JSON.parse(auditRaw);
    const checkKeywords = (node: Record<string, unknown>): void => {
      for (const k of Object.keys(node)) {
        expect(SCHEMA_KEYWORDS.has(k)).toBe(true);
      }
      const props = node["properties"] as Record<string, Record<string, unknown>> | undefined;
      if (props) {
        for (const sub of Object.values(props)) checkKeywords(sub);
      }
      const items = node["items"] as Record<string, unknown> | undefined;
      if (items) checkKeywords(items);
    };
    checkKeywords(gateJson);
    checkKeywords(auditJson);

    expect(gateJson.required).toEqual(["letter", "report", "state"]);
    expect(auditJson.required).toEqual(["letter", "report", "state"]);
    expect(gateJson.properties.mutation_meta.items.properties.equivalent_kind.enum).toEqual(EXPECTED_KINDS);
    expect(gateJson.properties.gate_post_schema_v2).toMatchObject({ type: "boolean", const: true });

    const eqItems = auditJson.properties.equivalence_rulings.items;
    expect(eqItems.additionalProperties).toBe(false);
    expect(eqItems.required).toEqual([
      "mutation_name",
      "ruling",
      "proof_file",
      "non_self_proof_quote",
      "counterexample_or_guard_note",
    ]);
    expect(eqItems.properties.ruling.enum).toEqual(["UPHOLD_EQUIVALENT", "OVERTURN_NOT_EQUIVALENT"]);
  });

  test("Hub and Broker reject hand-written gate_post_schema_v2, auto-stamp deliveries, and round-trip equivalence_rulings", async () => {
    const root = makeTempRoot("themis-t117-g1-");
    try {
      const workspace = join(root, "workspace");
      const draft = join(root, "draft");
      mkdirSync(workspace, { recursive: true });
      mkdirSync(draft, { recursive: true });
      writeFileSync(join(draft, "report.md"), "# report\n", "utf8");
      writeFileSync(join(draft, "state.md"), "# state\n", "utf8");
      const mail = (kind: string): string => JSON.stringify({ kind, summary: "T117", evidence_ids: [] });

      writeFileSync(join(draft, "gate-post.json"), JSON.stringify({ gate_post_schema_v2: true }), "utf8");
      expect(readDraftDeliverable("gate-post", draft, mail("DELIVERY"), workspace)).toBeNull();

      rmSync(join(draft, "gate-post.json"), { force: true });
      const autoNoMeta = readDraftDeliverable("gate-post", draft, mail("DELIVERY"), workspace) as PyDict;
      expect(autoNoMeta instanceof Map).toBe(true);
      expect(autoNoMeta.get("gate_post_schema_v2")).toBe(true);
      expect(deliveredOutput("gate", autoNoMeta)).toEqual([autoNoMeta, null]);

      writeFileSync(join(draft, "gate-post.json"), JSON.stringify({ mutation_meta: [] }), "utf8");
      const autoRework = readDraftDeliverable("gate-post", draft, mail("REWORK_DONE"), workspace) as PyDict;
      expect(autoRework.get("gate_post_schema_v2")).toBe(true);
      expect(deliveredOutput("gate", autoRework)).toEqual([autoRework, null]);

      const nonDelivery = readDraftDeliverable("gate-post", draft, mail("QUESTION"), workspace) as PyDict;
      expect(nonDelivery.has("gate_post_schema_v2")).toBe(false);

      const validReview = {
        conclusion: "通过",
        return_to: "无",
        blockers: "无",
        equivalence_rulings: [
          {
            mutation_name: "equiv_1",
            ruling: "UPHOLD_EQUIVALENT",
            proof_file: "pkg/guard.ts",
            non_self_proof_quote: "alreadyValidated(input)",
            counterexample_or_guard_note: "Upstream guard validates input before reaching branch.",
          },
        ],
      };
      writeFileSync(join(draft, "review.json"), JSON.stringify(validReview), "utf8");
      const auditOut = readDraftDeliverable("auditor", draft, mail("DELIVERY"), workspace) as PyDict;
      expect(auditOut instanceof Map).toBe(true);
      expect(auditOut.get("review_schema_v2")).toBe(true);
      expect(deliveredOutput("audit", auditOut)).toEqual([auditOut, null]);

      writeFileSync(join(draft, "review.json"), JSON.stringify({ ...validReview, equivalence_rulings: "bad" }), "utf8");
      expect(readDraftDeliverable("auditor", draft, mail("DELIVERY"), workspace)).toBeNull();

      const sendBroker = async (
        role: "gate-post" | "auditor",
        phase: "GATE_POST" | "AUDIT_POST",
        taskId: string,
        workerName: "gate-sonnet" | "audit-sonnet",
        file: string,
        payload: unknown,
      ) => {
        const dir = join(root, `b-${randomUUID()}`);
        const dDir = join(dir, "draft");
        for (const sub of ["src", "build", "tmp", "draft"]) mkdirSync(join(dir, sub), { recursive: true });
        writeFileSync(join(dDir, "report.md"), "# report\n", "utf8");
        writeFileSync(join(dDir, "state.md"), "# state\n", "utf8");
        writeFileSync(join(dDir, file), JSON.stringify(payload), "utf8");
        const db = ControlDb.open(join(dir, "control.db"));
        try {
          const attemptId = `att_${randomUUID()}`;
          const sessionId = `sess_${randomUUID()}`;
          const now = utcNow();
          const manifest: Parameters<BrokerAdjudicator["registerAttempt"]>[0]["manifest"] = {
            schema_version: "2.0",
            launch_id: `lch_${randomUUID()}`,
            project_id: "p",
            task_id: taskId,
            attempt_id: attemptId,
            worker_name: workerName,
            role,
            attempt_purpose: "STAGE",
            session_id: sessionId,
            phase,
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
              "INSERT INTO tasks(task_id, project_id, phase, status, stage_revision, state_version, fence, rework_count, policy_sha256, current_binding_json, created_at, updated_at) VALUES(?, 'p', ?, 'ACTIVE', 1, 2, 1, 0, ?, '{}', ?, ?)",
            )
            .run(taskId, phase, manifest.policy_sha256, now, now);
          db.db.prepare("INSERT INTO sessions(session_id, task_id, role, created_at) VALUES(?, ?, ?, ?)").run(sessionId, taskId, role, now);
          db.db
            .prepare(
              "INSERT INTO attempts(attempt_id, task_id, session_id, worker_id, role, phase, stage_revision, fence, kernel_epoch, lease_deadline_mono_ms, grant_manifest_sha256, workspace_generation, workspace_sha256, status, slot_released, created_at) VALUES(?, ?, ?, 'w', ?, ?, 1, 1, 'epoch', ?, ?, 0, ?, 'ALLOCATED', 0, ?)",
            )
            .run(attemptId, taskId, sessionId, role, phase, Math.floor(performance.now()) + 60000, sha, sha256Prefixed("ws"), now);

          const adj = new BrokerAdjudicator({ controlDb: db, repoRoot: dir, kernelEpoch: "epoch", hubSchemasDir: SCHEMAS_DIR });
          adj.registerAttempt({
            manifest,
            launchManifestSha256: sha,
            roots: { src: join(dir, "src"), build: join(dir, "build"), tmp: join(dir, "tmp"), draft: dDir },
            turnDeadlineMonoMs: Math.floor(performance.now()) + 60000,
            requireRoleSchemaValidation: true,
          });
          const peer = { clientPid: process.pid, processStartId: "t117" };
          const ticket = issueLaunchTicket(db, { attemptId, kernelEpoch: "epoch", grantManifestSha256: sha });
          const boot = await adj.handleRpc(
            "worker.bootstrap",
            { ticket: ticket.plaintextToken, pid: process.pid, process_start_id: "t117", launch_manifest_sha256: sha },
            peer,
          );
          expect("error" in boot).toBe(false);
          const res = await adj.handleRpc(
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
                summary: "T117",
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
          const row = db.db.prepare("SELECT status FROM attempts WHERE attempt_id = ?").get(attemptId) as { status: string };
          return { env: res.result as Record<string, unknown>, status: row.status };
        } finally {
          db.close();
        }
      };

      const rejectedGate = await sendBroker("gate-post", "GATE_POST", "T117-6-gate-post", "gate-sonnet", "gate-post.json", {
        gate_post_schema_v2: true,
      });
      expect(rejectedGate.env["ok"]).toBe(false);
      expect(rejectedGate.env["code"]).toBe("VALIDATION_REJECTED");
      expect(String((rejectedGate.env["error"] as Record<string, unknown>)["message"])).toContain("draft/gate-post.json");
      expect(rejectedGate.status).toBe("RUNNING");

      const acceptedAudit = await sendBroker("auditor", "AUDIT_POST", "T117-7-audit-post", "audit-sonnet", "review.json", validReview);
      expect(acceptedAudit.env["ok"]).toBe(true);

      const rejectedAudit = await sendBroker("auditor", "AUDIT_POST", "T117-7-audit-post", "audit-sonnet", "review.json", {
        ...validReview,
        equivalence_rulings: [{ ...validReview.equivalence_rulings[0], ruling: "INVALID_ENUM" }],
      });
      expect(rejectedAudit.env["ok"]).toBe(false);
      expect(String((rejectedAudit.env["error"] as Record<string, unknown>)["message"])).toContain("draft/review.json:");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("T117 A3 02 - Declaration-side v2 mutationQuotaProblems 7-enum guards and non-self-reference lock", () => {
  test("enforces v2 meta, non-NONE enum, src/ fallback, symlink rejection, self-reference lock, and legacy T111 compat", () => {
    const root = makeTempRoot("themis-t117-g2-");
    try {
      const workspace = join(root, "ws");
      writeWorkspaceFiles(workspace, {
        "pkg/a.ts": "// header\nconst value = 1;\nif (alreadyValidated(input)) return;\n",
        "pkg/guard.ts": "// guard\nexport function upstream(input: unknown) {\n  if (alreadyValidated(input)) return input;\n}\n",
        "src/pkg/real-src.ts": "// real src\nexport const realSrcGuard = true;\n",
      });

      const mut = (extra: Record<string, unknown> = {}) =>
        py({
          name: "equiv",
          file: "pkg/a.ts",
          old: "const value = 1;",
          new: "const value = 2;",
          equivalent: "same result",
          ...extra,
        });
      const meta = (kind: string, extra: Record<string, unknown> = {}) =>
        py({
          name: "equiv",
          category: "BRANCH_OR_BOUNDARY",
          equivalent_kind: kind,
          equivalent_guard_file: "pkg/guard.ts",
          equivalent_guard_quote: "alreadyValidated(input)",
          ...extra,
        });
      const check = (out: PyValue, spec = py({ mutations: [mut()] })) =>
        mutationQuotaProblems({
          spec,
          output: out,
          workspace,
          changedNonTestFiles: ["pkg/a.ts"],
          patchText: "",
          unmutatedCount: 0,
        });

      for (const kind of ["DEAD_DEFENSIVE_BRANCH", "OBSERVATIONALLY_IDENTICAL_MATH", "NON_CONTRACTUAL_LOG_OR_METRIC"]) {
        expect(check(py({ gate_post_schema_v2: true, mutation_meta: [meta(kind)] }))).toEqual([]);
      }
      expect(
        check(
          py({
            gate_post_schema_v2: true,
            mutation_meta: [meta("IDEMPOTENT_FAST_PATH", { equivalent_guard_file: "src/pkg/guard.ts" })],
          }),
        ),
      ).toEqual([]);
      expect(
        check(
          py({
            gate_post_schema_v2: true,
            mutation_meta: [
              meta("IDEMPOTENT_FAST_PATH", {
                equivalent_guard_file: "src/pkg/real-src.ts",
                equivalent_guard_quote: "export const realSrcGuard = true;",
              }),
            ],
          }),
        ),
      ).toEqual([]);

      const noMetaErr = check(py({ gate_post_schema_v2: true })).join("\n");
      expect(noMetaErr).toContain("gate_post_schema_v2");
      expect(noMetaErr).toContain("mutation_meta");
      expect(check(py({ gate_post_schema_v2: true, mutation_meta: [meta("NONE")] })).join("\n")).toContain("equivalent_kind=NONE");
      expect(
        check(py({ gate_post_schema_v2: true, mutation_meta: [meta("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_file: "" })] })).join("\n"),
      ).toContain("equivalent_guard_file 不能为空");
      expect(
        check(py({ gate_post_schema_v2: true, mutation_meta: [meta("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_quote: "" })] })).join("\n"),
      ).toContain("equivalent_guard_quote 不能为空");
      expect(
        check(
          py({
            gate_post_schema_v2: true,
            mutation_meta: [meta("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_quote: "missingQuoteAnywhere" })],
          }),
        ).join("\n"),
      ).toContain("equivalent_guard_quote 在 pkg/guard.ts 里找不到");
      expect(
        check(
          py({
            gate_post_schema_v2: true,
            mutation_meta: [meta("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_file: "pkg/a.ts", equivalent_guard_quote: "const value = 1;" })],
          }),
        ).join("\n"),
      ).toContain("equivalent_guard_quote 不能仅复读该变异自身的 old");

      expect(
        check(
          py({
            gate_post_schema_v2: true,
            mutation_meta: [
              meta("NON_CONTRACTUAL_LOG_OR_METRIC", { equivalent_guard_file: "pkg/a.ts", equivalent_guard_quote: "const value = 1;" }),
            ],
          }),
        ),
      ).toEqual([]);

      const outside = join(root, "outside.ts");
      writeFileSync(outside, "alreadyValidated(input)\n", "utf8");
      let linked = true;
      try {
        symlinkSync(outside, join(workspace, "pkg", "link.ts"), "file");
      } catch {
        linked = false;
      }
      if (linked) {
        expect(
          check(py({ gate_post_schema_v2: true, mutation_meta: [meta("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_file: "pkg/link.ts" })] })).join(
            "\n",
          ),
        ).toContain("不存在或不是普通文件");
      }

      // Legacy T111 non-v2 empty guard compatibility
      expect(
        check(
          py({
            mutation_meta: [meta("EXHAUSTIVE_NEVER_BRANCH", { equivalent_guard_file: "", equivalent_guard_quote: "" })],
          }),
        ),
      ).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("T117 A3 03 - extractEquivalentDeclarations pure 11-key 1-based bigint extraction", () => {
  test("returns exact 11 keys, 1-based bigint ranges, first-hit semantics, UNCLASSIFIED fallback, and src/ resolution", () => {
    const root = makeTempRoot("themis-t117-g3-");
    try {
      const workspace = join(root, "ws");
      writeWorkspaceFiles(workspace, {
        "pkg/a.ts": "// line1\nconst value = 1;\nconst value = 1;\nif (guard(x)) {\n  return x;\n}\n",
        "pkg/guard.ts": "// g1\nexport function guard(x: number) {\n  return x > 0;\n}\n",
      });

      const nonEquiv = py({ name: "m0", file: "pkg/a.ts", old: "const value = 1;", new: "const value = 2;", equivalent: "" });
      expect(extractEquivalentDeclarations(py({ mutations: [nonEquiv] }), new Map(), workspace)).toEqual([]);

      const eqMut = py({
        name: "eq1",
        file: "src/pkg/a.ts",
        old: "const value = 1;",
        new: "const value = 2;",
        equivalent: "duplicate constant check",
      });
      const out = py({
        mutation_meta: [
          {
            name: "eq1",
            category: "BRANCH_OR_BOUNDARY",
            equivalent_kind: "IDEMPOTENT_FAST_PATH",
            equivalent_guard_file: "src/pkg/guard.ts",
            equivalent_guard_quote: "export function guard(x: number) {\n  return x > 0;",
          },
        ],
      });
      const spec = py({ mutations: [nonEquiv, eqMut] });
      const rows = extractEquivalentDeclarations(spec, out, workspace);
      expect(rows.length).toBe(1);
      expect([...rows[0]!.keys()]).toEqual([
        "name",
        "file",
        "mutant_start_line",
        "mutant_end_line",
        "declared_reason",
        "equivalent_kind",
        "guard_file",
        "guard_start_line",
        "guard_end_line",
        "guard_quote",
        "old_snippet",
      ]);
      expect(rows[0]!.get("file")).toBe("pkg/a.ts");
      expect(rows[0]!.get("mutant_start_line")).toBe(2n);
      expect(rows[0]!.get("mutant_end_line")).toBe(2n);
      expect(rows[0]!.get("guard_file")).toBe("pkg/guard.ts");
      expect(rows[0]!.get("guard_start_line")).toBe(2n);
      expect(rows[0]!.get("guard_end_line")).toBe(3n);

      const unclassified = extractEquivalentDeclarations(
        py({ mutations: [py({ name: "eq2", file: "pkg/missing.ts", old: "const value = 1;", new: "x", equivalent: "reason" })] }),
        new Map(),
        workspace,
      );
      expect(unclassified[0]!.get("equivalent_kind")).toBe("UNCLASSIFIED");
      expect(unclassified[0]!.get("mutant_start_line")).toBe(0n);
      expect(unclassified[0]!.get("guard_start_line")).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("T117 A3 04 - runMutations declaration lifecycle and turnPrompt / constants / worker.md cards", () => {
  test("runMutations cleans stale declarations, writes new cards after anchor check, and turnPrompt renders exact card", async () => {
    const root = makeTempRoot("themis-t117-g4-");
    try {
      const workspace = join(root, "ws");
      writeWorkspaceFiles(workspace, {
        "pkg/a.ts": "// header\nconst value = 1;\n",
        "pkg/guard.ts": "// guard\nif (alreadyValidated(input)) return;\n",
      });
      execFileSync("git", ["init", "-q"], { cwd: workspace });
      execFileSync("git", ["config", "user.name", "T117"], { cwd: workspace });
      execFileSync("git", ["config", "user.email", "t117@example.invalid"], { cwd: workspace });
      execFileSync("git", ["add", "."], { cwd: workspace });
      execFileSync("git", ["commit", "-qm", "base"], { cwd: workspace });

      const hub = new Hub(root);
      hub.ensure();
      const runDir = join(root, "run");
      const stageDir = join(root, "stage");
      mkdirSync(runDir, { recursive: true });
      mkdirSync(stageDir, { recursive: true });
      writeFileSync(join(runDir, "scope.json"), JSON.stringify({ files: [{ path: "pkg/a.ts", status: "M" }] }), "utf8");
      writeFileSync(
        join(runDir, "candidate.patch"),
        "diff --git a/pkg/a.ts b/pkg/a.ts\n--- a/pkg/a.ts\n+++ b/pkg/a.ts\n@@ -1,2 +1,2 @@\n // header\n-const value = 0;\n+const value = 1;\n",
        "utf8",
      );

      let anchorCode = 0;
      const deps = {
        ...REAL_GATE_POST_DEPS,
        runPd: async (_hub: Hub, args: readonly string[]): Promise<[number, string]> => {
          if (args.includes("--check-anchors")) return [anchorCode, anchorCode === 0 ? "OK" : "MISMATCH M1 const value = 1;"];
          const outIdx = args.indexOf("--out");
          mkdirSync(args[outIdx + 1]!, { recursive: true });
          writeFileSync(
            join(args[outIdx + 1]!, "mutations.json"),
            JSON.stringify({ counts: { caught: 1 }, results: [{ id: "equiv", status: "caught" }] }),
            "utf8",
          );
          return [0, "caught equiv"];
        },
      };

      const makeState = () => {
        const ts = newTaskState("T117", "a3", "A3", "0".repeat(40), false, "2026-12-27T00:00:00Z");
        (ts.get("exec") as PyDict).set("run_dir", runDir);
        (ts.get("gate_post") as PyDict).set("equivalent_declarations", [py({ name: "stale" })]);
        return ts;
      };

      writeFileSync(
        join(workspace, "mutation-spec.json"),
        JSON.stringify({
          commands: [{ id: "W1", argv: ["python", "-c", "assert True"] }],
          mutations: [{ name: "equiv", file: "pkg/a.ts", old: "const value = 1;", new: "const value = 2;", equivalent: "same observable" }],
        }),
        "utf8",
      );
      const out = py({
        mutation_spec_file: "mutation-spec.json",
        mutation_meta: [
          {
            name: "equiv",
            category: "BRANCH_OR_BOUNDARY",
            equivalent_kind: "DEAD_DEFENSIVE_BRANCH",
            equivalent_guard_file: "pkg/guard.ts",
            equivalent_guard_quote: "alreadyValidated(input)",
          },
        ],
        unmutated: [{ file: "pkg/guard.ts", reason: "guard fixture" }],
      });

      const tsOk = makeState();
      expect(await runMutations(hub, tsOk, workspace, stageDir, out, deps)).toEqual([]);
      const decls = (tsOk.get("gate_post") as PyDict).get("equivalent_declarations") as PyDict[];
      expect(decls.length).toBe(1);
      expect(decls[0]!.get("mutant_start_line")).toBe(2n);

      const postPrompt = turnPrompt(hub, tsOk, "audit-sonnet", "T117-7-audit-post", [], workspace);
      expect(postPrompt).toContain(CARD_TITLE);
      expect(postPrompt).toContain(
        "- equiv [DEAD_DEFENSIVE_BRANCH] 变异位置: src/pkg/a.ts:L2-L2 | 声明守卫: src/pkg/guard.ts:L2-L2（「alreadyValidated(input)」）| 声明理由: same observable",
      );

      anchorCode = 1;
      const tsAnchorFail = makeState();
      expect((await runMutations(hub, tsAnchorFail, workspace, stageDir, out, deps)).length).toBeGreaterThan(0);
      expect((tsAnchorFail.get("gate_post") as PyDict).has("equivalent_declarations")).toBe(false);

      const workerMd = readFileSync(join(REPO_ROOT, "scripts", "hub", "worker.md"), "utf8");
      for (const text of [postPrompt, OUTPUT_SPECS.audit!, ROLE_EXTRA_OUTPUT.audit!, ROLE_EXTRA_OUTPUT.gate!, workerMd]) {
        for (const tok of ["equivalence_rulings", "UPHOLD_EQUIVALENT", "OVERTURN_NOT_EQUIVALENT", "gate_post_schema_v2", "NON_CONTRACTUAL_LOG_OR_METRIC"]) {
          expect(text).toContain(tok);
        }
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("T117 A3 05 - verifyEquivalenceRulings 1:1 coverage, non-self-reference lock, and OVERTURN lock", () => {
  test("verifies historical gate, contract_checks, 1:1 match, src/ fallback, UPHOLD self-ref lock, and OVERTURN pass lock", () => {
    const root = makeTempRoot("themis-t117-g5-");
    try {
      const hub = new Hub(root);
      const post = join(root, "post-attempt-001");
      writeWorkspaceFiles(post, {
        "pkg/a.ts": "const value = 1;\n",
        "pkg/guard.ts": "// guard\nif (alreadyValidated(input)) return;\n",
      });
      const decl = (kind = "EXHAUSTIVE_NEVER_BRANCH") =>
        py({
          name: "equiv",
          file: "pkg/a.ts",
          equivalent_kind: kind,
          old_snippet: "const value = 1;",
        });
      const makeTs = (kind = "EXHAUSTIVE_NEVER_BRANCH", extra: Record<string, unknown> = {}) =>
        py({
          exec: { run_dir: join(root, "attempt-001") },
          workspaces: { "post-attempt-001": { path: post } },
          gate_post: { equivalent_declarations: [decl(kind)] },
          ...extra,
        }) as PyDict;
      const fields = (v = "通过") => py({ 结论: v, 退回: v === "通过" ? "无" : "战后门禁", 阻塞项: v === "通过" ? "无" : "bad" }) as PyDict;
      const ruling = (extra: Record<string, unknown> = {}) =>
        py({
          mutation_name: "equiv",
          ruling: "UPHOLD_EQUIVALENT",
          proof_file: "src/pkg/guard.ts",
          non_self_proof_quote: "alreadyValidated(input)",
          counterexample_or_guard_note: "Upstream validation prevents invalid input.",
          ...extra,
        });

      expect(verifyEquivalenceRulings(hub, py({ gate_post: {} }) as PyDict, "7-audit-post", "通过", fields(), new Map())).toEqual([]);
      expect(verifyEquivalenceRulings(hub, makeTs(), "7-audit-post", "通过", fields(), py({ equivalence_rulings: [ruling()] }))).toEqual([]);
      expect(verifyEquivalenceRulings(hub, makeTs(), "7-audit-post", "返工", fields("返工"), new Map())).toEqual([]);
      expect(
        verifyEquivalenceRulings(
          hub,
          makeTs("NON_CONTRACTUAL_LOG_OR_METRIC"),
          "7-audit-post",
          "通过",
          fields(),
          py({ equivalence_rulings: [ruling({ proof_file: "pkg/a.ts", non_self_proof_quote: "const value = 1;" })] }),
        ),
      ).toEqual([]);

      expect(
        verifyEquivalenceRulings(
          hub,
          makeTs(),
          "7-audit-post",
          "通过",
          fields(),
          py({ equivalence_rulings: [ruling({ proof_file: "pkg/a.ts", non_self_proof_quote: "const value = 1;" })] }),
        ).join("\n"),
      ).toContain("non_self_proof_quote 不能仅复读该变异自身的 old 原文");

      expect(
        verifyEquivalenceRulings(
          hub,
          makeTs(),
          "7-audit-post",
          "通过",
          fields(),
          py({ equivalence_rulings: [ruling({ ruling: "OVERTURN_NOT_EQUIVALENT" })] }),
        ).join("\n"),
      ).toContain("OVERTURN_NOT_EQUIVALENT");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("T117 A3 06 - Engine.verifyDelivery dual-mode wiring and A2 + A3 error concatenation", () => {
  test("Engine.verifyDelivery enforces equivalence_rulings in both post modes and verifyAuditPostForensics concatenates A2 + A3", async () => {
    const root = makeTempRoot("themis-t117-g6-");
    try {
      const hub = new Hub(root);
      hub.ensure();
      const engine = new Engine(hub);
      const post = join(root, "post-attempt-001");
      writeWorkspaceFiles(post, {
        "pkg/a.ts": "const value = 1;\n",
        "pkg/guard.ts": "// guard\nif (alreadyValidated(input)) return;\n",
      });
      writeFileSync(
        join(post, "mutation-spec.json"),
        JSON.stringify({ mutations: [{ name: "equiv", file: "pkg/a.ts", old: "const value = 1;", new: "const value = 2;", equivalent: "eq" }] }),
        "utf8",
      );

      const makeEngineTs = (mode: "whitebox_mutate" | "contract_checks") => {
        const ts = newTaskState("T117", "a3", "A3", "0".repeat(40), false, "2026-12-27T00:00:00Z");
        ts.set("gate_post_mode", mode);
        (ts.get("exec") as PyDict).set("run_dir", join(root, "attempt-001"));
        ts.set("workspaces", py({ "post-attempt-001": { path: post } }));
        (ts.get("gate_post") as PyDict).set("equivalent_declarations", [
          py({ name: "equiv", file: "pkg/a.ts", equivalent_kind: "EXHAUSTIVE_NEVER_BRANCH", old_snippet: "const value = 1;" }),
        ]);
        return ts;
      };

      const passFields = py({ 结论: "通过", 退回: "无", 阻塞项: "无" }) as PyDict;
      expect(await engine.verifyDelivery(makeEngineTs("contract_checks"), "audit-sonnet", "7-audit-post", py({ review_schema_v2: true }), passFields)).toEqual([]);

      const wbMissing = await engine.verifyDelivery(
        makeEngineTs("whitebox_mutate"),
        "audit-sonnet",
        "7-audit-post",
        py({ review_schema_v2: true }),
        passFields,
      );
      expect(wbMissing.join("\n")).toContain("equivalence_rulings 缺少 mutation_name=equiv");

      const validRuling = py({
        mutation_name: "equiv",
        ruling: "UPHOLD_EQUIVALENT",
        proof_file: "pkg/guard.ts",
        non_self_proof_quote: "alreadyValidated(input)",
        counterexample_or_guard_note: "Upstream validation prevents invalid input.",
      });
      const wbTs = makeEngineTs("whitebox_mutate");
      expect(
        verifyAuditPostForensics(hub, wbTs, "7-audit-post", "通过", passFields, py({ review_schema_v2: true, equivalence_rulings: [validRuling] })),
      ).toEqual([]);

      const badBlocker = py({
        blocker_id: "B1",
        return_target: "执行端",
        blocker_kind: "EQUIVALENT_MUTANT_FALLACY",
        clause_or_mutant_id: "equiv",
        normative_quote: "MUTATION_EQUIVALENCE_CHALLENGE",
        target_file: "pkg/a.ts",
        target_quote: "const value = 1;",
        counterexample_input: "Concrete input reaches branch",
        corrupted_state: "Throws unexpected error state",
      });
      const combined = verifyAuditPostForensics(
        hub,
        wbTs,
        "7-audit-post",
        "返工",
        py({ 结论: "返工", 退回: "执行端", 阻塞项: "bad" }) as PyDict,
        py({
          review_schema_v2: true,
          structured_blockers: [badBlocker],
          equivalence_rulings: [
            py({
              mutation_name: "equiv",
              ruling: "UPHOLD_EQUIVALENT",
              proof_file: "pkg/a.ts",
              non_self_proof_quote: "const value = 1;",
              counterexample_or_guard_note: "Self-referential repeat of old snippet.",
            }),
          ],
        }),
      );
      expect(combined.some((p) => p.includes("structured_blockers"))).toBe(true);
      expect(combined.some((p) => p.includes("equivalence_rulings[equiv]"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
