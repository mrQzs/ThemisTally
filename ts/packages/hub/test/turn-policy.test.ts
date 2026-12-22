import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initFileAttributes } from "@themis/base/native";
import { BrokerKernel, type BrokerWorkerTelemetry, type LaunchWorkerOutcome, type LaunchWorkerRequest } from "@themis/broker/launcher";
import { HUB_TURN_LIMITS } from "@themis/config/roles-check";
import { ROSTER, STAGE_ORDER } from "../src/constants.ts";
import { stageOf } from "../src/letters.ts";
import { Hub } from "../src/mailbox.ts";
import { turnPrompt } from "../src/prompt.ts";
import { TurnRunner } from "../src/turn.ts";

initFileAttributes();

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../..", import.meta.url)));
const CLI_ENTRY = fileURLToPath(import.meta.resolve("@themis/quizs-cli/main"));
const BROKER_PIPE_EXE = join(REPO_ROOT, "dist", "native", "broker-pipe.exe");
const WORKTREE_FS_EXE = join(REPO_ROOT, "dist", "native", "worktree-fs.exe");
const WORKTREE_RUNNER_EXE = join(REPO_ROOT, "dist", "native", "worktree-runner.exe");

function hasNativeExecutables(): boolean {
  if (process.platform !== "win32") return true;
  return existsSync(BROKER_PIPE_EXE) && existsSync(WORKTREE_FS_EXE) && existsSync(WORKTREE_RUNNER_EXE);
}

function seedLiveFiles(hub: Hub, provider: string): void {
  const dir = join(hub.root, "quizs-live", provider);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "plan.json"),
    JSON.stringify({ plan_id: `plan-${provider}-1`, turn_timeout_ms: 120_000, final_response_reserve_ms: 10_000 }),
    "utf8",
  );
  writeFileSync(join(dir, "profile.json"), JSON.stringify({ id: provider }), "utf8");
  writeFileSync(join(dir, "qualification.json"), JSON.stringify({ schema_version: "1.0" }), "utf8");
}

function makeOutcome(
  req: LaunchWorkerRequest,
  overrides: Partial<LaunchWorkerOutcome> = {},
): LaunchWorkerOutcome {
  return {
    attemptId: "att_mock_1",
    launchId: "lch_mock_1",
    fence: 1,
    rawExitCode: 0,
    rawSignal: null,
    normalizedCode: 0,
    exitReason: "NORMAL",
    subReason: null,
    leaseExpired: false,
    logicalDisposition: "DELIVERED",
    finalized: true,
    cleanupStatus: "COMPLETE",
    stdoutLog: "",
    stderrLog: "",
    telemetry: null,
    ...overrides,
  };
}

function makeTelemetry(overrides: Partial<BrokerWorkerTelemetry> = {}): BrokerWorkerTelemetry {
  return {
    schema_version: "2.0",
    provider: "stepfun",
    requested_model: "step-5",
    actual_models: [{ provider: "stepfun", model: "step-5" }],
    response_models: ["step-5"],
    model_match: true,
    model_verification_status: "verified",
    thinking: {
      requested: "high",
      mapped: "high",
      effective: null,
      verification_status: "mapped_only",
      mapping_rule_ref: "provider-profile-rule",
      degradation: null,
    },
    usage: {
      total_input: 150,
      cache_read: 20,
      cache_write: 0,
      output: 40,
      reasoning: 10,
      cost_microusd: "1200",
      cost_source: "simulated",
      currency: "USD",
      unknown_attempts: 0,
    },
    physical_attempts: 1,
    tool_calls: 2,
    exit_code: 0,
    stop_reason: "stop",
    error_class: null,
    ...overrides,
  };
}

describe("Hub turn policy, role matrix, and prompt surface (P0-2, P1-3, P1-6, P2-19, P2-22)", () => {
  let tmpDir = "";
  let prevQuizsCmd: string | undefined;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "themis-hub-policy-"));
    prevQuizsCmd = process.env["QUIZS_CMD"];
    process.env["QUIZS_CMD"] = JSON.stringify([process.execPath, CLI_ENTRY]);
  });

  afterEach(() => {
    if (prevQuizsCmd === undefined) delete process.env["QUIZS_CMD"];
    else process.env["QUIZS_CMD"] = prevQuizsCmd;
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("P2-19: ROSTER enforces strict v2 tool matrix (with fs_search) without fs_patch/bash_exec on read-only roles", () => {
    expect(ROSTER["womovie-c8"]?.tools).toEqual(["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"]);
    expect(ROSTER["planner-opus"]?.tools).toEqual(["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"]);
    expect(ROSTER["planner-opus"]?.allowed_rules).toBeUndefined();
    expect(ROSTER["audit-sonnet"]?.tools).toEqual(["fs_read", "fs_list", "fs_search", "fs_write", "state_record", "mail_send"]);
    expect(ROSTER["contract-glm"]?.tools).toEqual([
      "fs_read",
      "fs_list",
      "fs_search",
      "fs_write",
      "fs_patch",
      "state_record",
      "mail_send",
    ]);
    expect(ROSTER["gate-sonnet"]?.tools).toEqual([
      "fs_read",
      "fs_list",
      "fs_search",
      "fs_write",
      "fs_patch",
      "bash_exec",
      "state_record",
      "mail_send",
    ]);
    for (const post of ["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet"] as const) {
      const spec = ROSTER[post]!;
      expect(spec.tools).toContain("fs_search");
      expect(spec.tools).toEqual([...HUB_TURN_LIMITS[spec.role]![1]]);
    }
  });

  it("P2-22: turnPrompt renders exact v2 Broker tool surface for every role without legacy v1 tree/pi fallbacks", () => {
    const repo = join(tmpDir, "repo-prompt");
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd: repo });
    const hub = new Hub(repo);
    hub.ensure();
    mkdirSync(hub.taskDir("T001"), { recursive: true });
    mkdirSync(hub.taskDir("T001-1-plan"), { recursive: true });
    mkdirSync(hub.taskDir("T001-2-contract"), { recursive: true });
    mkdirSync(hub.taskDir("T001-3-gate-pre"), { recursive: true });
    mkdirSync(hub.taskDir("T001-4-audit-pre"), { recursive: true });
    writeFileSync(join(hub.taskDir("T001"), "brief.md"), "# Brief\n", "utf8");
    writeFileSync(join(hub.taskDir("T001-1-plan"), "brief.md"), "# Plan Brief\n", "utf8");
    writeFileSync(join(hub.taskDir("T001-2-contract"), "brief.md"), "# Contract Brief\n", "utf8");
    writeFileSync(join(hub.taskDir("T001-3-gate-pre"), "brief.md"), "# Gate Brief\n", "utf8");
    writeFileSync(join(hub.taskDir("T001-4-audit-pre"), "brief.md"), "# Audit Brief\n", "utf8");

    const tsMap = new Map<string, unknown>([
      ["task", "T001"],
      ["title", "Audit Test"],
      ["base_head", "HEAD"],
      ["contract_task", "T001"],
      ["contract", new Map<string, unknown>([["version", 0n]])],
      ["stages", new Map(STAGE_ORDER.map((s) => [s, new Map<string, unknown>([["status", "pending"]])]))],
      ["oracle", new Map<string, unknown>()],
      ["exec", new Map<string, unknown>()],
      ["audit_pre", new Map<string, unknown>()],
      ["audit_post", new Map<string, unknown>()],
      ["gate_post", new Map<string, unknown>()],
      ["audit_history", []],
    ]) as unknown as Parameters<typeof turnPrompt>[1];

    const plannerPrompt = turnPrompt(hub, tsMap, "planner-opus", "T001-1-plan", [], repo);
    expect(plannerPrompt).toContain("fs_read");
    expect(plannerPrompt).toContain("fs_list");
    expect(plannerPrompt).toContain("fs_search");
    expect(plannerPrompt).toContain("fs_write");
    expect(plannerPrompt).toContain("state_record");
    expect(plannerPrompt).toContain("mail_send");
    expect(plannerPrompt).toContain("无 `fs_patch`，无 `bash_exec`");

    const auditPrompt = turnPrompt(hub, tsMap, "audit-sonnet", "T001-4-audit-pre", [], repo);
    expect(auditPrompt).toContain("fs_search");
    expect(auditPrompt).toContain("无 `fs_patch`，无 `bash_exec`");
    expect(auditPrompt).toContain("draft/review.json");

    const coordPrompt = turnPrompt(hub, tsMap, "womovie-c8", "T001", [], repo);
    expect(coordPrompt).toContain("fs_search");
    expect(coordPrompt).toContain("无 `fs_patch`，无 `bash_exec`");
    expect(coordPrompt).toContain("draft/coordinator-letters.json");

    const gatePrompt = turnPrompt(hub, tsMap, "gate-sonnet", "T001-3-gate-pre", [], repo);
    expect(gatePrompt).toContain("fs_search");
    expect(gatePrompt).toContain("mail_send");
    expect(gatePrompt).toContain("draft/gate-pre.json");
  });

  it("P0-2: stageOf distinguishes gate-pre vs gate-post and TurnRunner enforces narrow writeRules & denyRules", async () => {
    expect(stageOf("T001-3-gate-pre")).toEqual(["T001", "3-gate-pre"]);
    expect(stageOf("T001-6-gate-post")).toEqual(["T001", "6-gate-post"]);
    expect(stageOf("T001-post-anything")).toEqual([null, null]);

    if (!hasNativeExecutables()) return;

    const repo = join(tmpDir, "repo-p02");
    mkdirSync(repo, { recursive: true });
    const hub = new Hub(repo);
    hub.ensure();
    seedLiveFiles(hub, "stepfun");
    seedLiveFiles(hub, "minimax");
    seedLiveFiles(hub, "deepseek");
    seedLiveFiles(hub, "glm");
    mkdirSync(join(repo, ".agent", "plans"), { recursive: true });
    writeFileSync(
      hub.statePath(),
      JSON.stringify({ tasks: { T001: { contract: { key: "t001-v1" } } } }),
      "utf8",
    );
    writeFileSync(
      join(repo, ".agent", "plans", "t001-v1.json"),
      JSON.stringify({
        scope: {
          forbidden_paths: ["src/core.ts", "tests/test_gate_t001_baseline.py"],
          allowed_new_files: ["tests/test_gate_t001_baseline.py"],
        },
      }),
      "utf8",
    );

    const captured: LaunchWorkerRequest[] = [];
    const spy = spyOn(BrokerKernel.prototype, "launchWorker").mockImplementation(async (req: LaunchWorkerRequest) => {
      captured.push(req);
      return makeOutcome(req, { telemetry: makeTelemetry() });
    });

    try {
      const runner = new TurnRunner(hub);
      await runner.run("gate-sonnet", "T001-3-gate-pre", repo, "role", "prompt");
      await runner.run("gate-sonnet", "T001-6-gate-post", repo, "role", "prompt");
      await runner.run("womovie-c8", "T001", repo, "role", "prompt");
    } finally {
      spy.mockRestore();
    }

    expect(captured.length).toBe(3);
    const preReq = captured[0]!;
    const postReq = captured[1]!;
    const coordReq = captured[2]!;

    expect(preReq.role).toBe("gate-pre");
    expect(preReq.phase).toBe("GATE_PRE");
    expect(preReq.writeRules?.some((r) => r.root === "src" && r.pattern === "**")).toBe(false);
    expect(preReq.writeRules?.some((r) => r.root === "src" && r.pattern === "tests/test_gate_t001_*")).toBe(true);
    expect(preReq.writeRules?.some((r) => r.root === "src" && r.pattern === "positive.patch")).toBe(true);
    // Write-protection rules go to writeDenyRules so gate/coordinator can still read baseline tests & forbidden files
    expect(preReq.denyRules).toEqual([]);
    expect(preReq.writeDenyRules).toContain("src/core.ts");
    expect(preReq.writeDenyRules).toContain("tests/test_gate_*_whitebox*");
    expect(preReq.limits?.max_denials).toBe(12);
    expect(preReq.promptText).toContain("cwd 必须设为 build/ 或 tmp/");

    expect(postReq.role).toBe("gate-post");
    expect(postReq.phase).toBe("GATE_POST");
    expect(postReq.writeRules?.some((r) => r.root === "src" && r.pattern === "**")).toBe(false);
    const postSrcTestRules = (postReq.writeRules ?? []).filter((r) => r.root === "src" && r.pattern.startsWith("tests/"));
    expect(postSrcTestRules.length).toBeGreaterThan(0);
    for (const rule of postSrcTestRules) {
      expect(rule.actions).toEqual(["create"]);
    }
    expect(postReq.denyRules).toEqual([]);
    expect(postReq.writeDenyRules).toContain("tests/test_gate_*_baseline*");
    expect(postReq.writeDenyRules).toContain("tests/test_gate_t001_baseline*");
    expect(postReq.writeDenyRules).toContain("src/core.ts");
    expect(postReq.limits?.max_denials).toBe(12);
    expect(postReq.promptText).toContain("argv[0]");

    expect(coordReq.role).toBe("dispatcher");
    expect(coordReq.denyRules).toEqual([]);
    expect(coordReq.writeDenyRules).toContain("tests/test_gate_*_baseline*");
    expect(coordReq.writeDenyRules).toContain("src/core.ts");
  });

  it("P1-3 & P1-6: TurnRunner never spoofs effort_effective, rejects missing/mismatched model, and fails closed on missing auditor review.json", async () => {
    if (!hasNativeExecutables()) return;

    const repo = join(tmpDir, "repo-p13-p16");
    mkdirSync(repo, { recursive: true });
    const hub = new Hub(repo);
    hub.ensure();
    seedLiveFiles(hub, "stepfun");
    seedLiveFiles(hub, "minimax");
    seedLiveFiles(hub, "deepseek");
    seedLiveFiles(hub, "glm");
    seedLiveFiles(hub, "minimax");

    const runner = new TurnRunner(hub);

    // 1. P1-3: thinking.effective === null must NOT be spoofed to mapped level
    const spyUnreportedThink = spyOn(BrokerKernel.prototype, "launchWorker").mockImplementation(async (req: LaunchWorkerRequest) => {
      return makeOutcome(req, {
        telemetry: makeTelemetry({
          thinking: {
            requested: "high",
            mapped: "high",
            effective: null,
            verification_status: "mapped_only",
            mapping_rule_ref: "rule",
            degradation: null,
          },
        }),
      });
    });
    try {
      const summary = await runner.run("gate-sonnet", "T001-3-gate-pre", repo, "role", "prompt");
      expect(summary.get("effort_mapped")).toBe("high");
      expect(summary.get("effort_effective")).toBeNull();
      expect(summary.get("model_match")).toBe(true);
    } finally {
      spyUnreportedThink.mockRestore();
    }

    // 2. P1-3: missing telemetry or mismatched model fails closed (model_match=false, violations non-empty, terminal=false)
    const spyBadModel = spyOn(BrokerKernel.prototype, "launchWorker").mockImplementation(async (req: LaunchWorkerRequest) => {
      return makeOutcome(req, {
        telemetry: makeTelemetry({
          actual_models: [{ provider: "stepfun", model: "wrong-model" }],
          response_models: ["wrong-model"],
          model_match: false,
          model_verification_status: "mismatch",
        }),
      });
    });
    try {
      const summary = await runner.run("gate-sonnet", "T001-3-gate-pre", repo, "role", "prompt");
      expect(summary.get("model_match")).toBe(false);
      expect(summary.get("terminal")).toBe(false);
      expect(summary.get("output")).toBeNull();
      expect((summary.get("violations") as string[]).length).toBeGreaterThan(0);
    } finally {
      spyBadModel.mockRestore();
    }

    // 3. P1-6: auditor finalized without draft/review.json must NOT default conclusion to "通过"
    const spyMissingReview = spyOn(BrokerKernel.prototype, "launchWorker").mockImplementation(async (req: LaunchWorkerRequest) => {
      if (req.roots.draft) {
        writeFileSync(join(req.roots.draft, "report.md"), "# Audit\nDone.\n", "utf8");
        writeFileSync(join(req.roots.draft, "state.md"), "# State\nDone.\n", "utf8");
      }
      return makeOutcome(req, {
        telemetry: makeTelemetry({
          provider: "minimax",
          requested_model: "MiniMax-M3.1-Flash",
          actual_models: [{ provider: "minimax", model: "MiniMax-M3.1-Flash" }],
          response_models: ["MiniMax-M3.1-Flash"],
        }),
      });
    });
    try {
      const summary = await runner.run("audit-sonnet", "T001-4-audit-pre", repo, "role", "prompt");
      expect(summary.get("terminal")).toBe(false);
      expect(summary.get("output")).toBeNull();
      const violations = summary.get("violations") as string[];
      expect(violations.some((v) => v.includes("review.json"))).toBe(true);
    } finally {
      spyMissingReview.mockRestore();
    }
  });
});
