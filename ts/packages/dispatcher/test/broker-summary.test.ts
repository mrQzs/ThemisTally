import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initFileAttributes } from "@themis/base/native";
import { PyCrash, PyOut } from "@themis/base/pyfmt";
import type { PyDict, PyValue } from "@themis/base/pyjson";
import { writeText } from "../src/evidence.ts";
import { collect } from "../src/collect.ts";
import { Repo } from "../src/repo.ts";
import { quizsReadiness } from "../src/run-quizs.ts";
import { cmdStatus } from "../src/status.ts";
import { writeSummary } from "../src/summary.ts";

let root = "";
let repoDir = "";
let workDir = "";
let runDir = "";
let baseSha = "";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "NUL" },
  }).trim();
}

function buildBrokerSummary(actualModels: PyValue): PyDict {
  const quizsBlock: PyDict = new Map<string, PyValue>([
    ["exit_code", 0n],
    ["normalized_code", 0n],
    ["stop_reason", "stop"],
    ["error_class", null],
    ["reason", null],
    ["cancel_source", null],
    ["deadline_reached", false],
    ["deadline_ms", 60_000n],
    ["thinking", new Map<string, PyValue>([["requested", "high"], ["mapped", "high"], ["effective", null]])],
    ["physical_attempts", 1n],
    ["usage_unknown_attempts", 0n],
    ["rejected_calls", new Map()],
    ["schema_rejections", new Map()],
    ["format_rejections", 0n],
    ["isolation", new Map<string, PyValue>([["state", "restored"], ["source", "broker"]])],
    ["request_in_flight_at_end", false],
    ["warnings", []],
  ]);
  return new Map<string, PyValue>([
    ["ok", true],
    ["problems", []],
    ["warnings", []],
    ["complete", true],
    ["terminal_event", "mail_send"],
    ["lines", 0n],
    ["final_stop_reason", "stop"],
    ["auto_retries", []],
    ["compactions", 0n],
    ["assistant_messages", 1n],
    ["tool_calls", new Map<string, PyValue>([["fs_write", 1n], ["mail_send", 1n]])],
    ["tool_errors", 0n],
    ["requested_model", new Map<string, PyValue>([["provider", "stepfun"], ["model", "step-5"], ["thinking", "high"]])],
    ["actual_models", actualModels],
    ["model_match", true],
    ["provider_thinking_levels", []],
    ["thinking_evidence", ""],
    ["usage", new Map<string, PyValue>([["input", 100n], ["output", 50n], ["cacheRead", 0n], ["cacheWrite", 0n], ["totalTokens", 150n]])],
    ["cost", new Map<string, PyValue>([["total", null], ["status", "unknown"], ["known", false]])],
    ["command_evidence", "broker_ipc"],
    ["carrier", "quizs"],
    ["quizs", quizsBlock],
  ]);
}

beforeAll(async () => {
  await initFileAttributes();
});

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "themis-broker-summary-"));
  repoDir = join(root, "repo");
  workDir = join(root, "worktree");
  mkdirSync(repoDir, { recursive: true });
  git(repoDir, "init", "-q");
  git(repoDir, "config", "user.email", "test@example.invalid");
  git(repoDir, "config", "user.name", "Test");
  writeFileSync(join(repoDir, "README.md"), "# test\n", "utf8");
  git(repoDir, "add", "-A");
  git(repoDir, "commit", "-q", "-m", "init");
  baseSha = git(repoDir, "rev-parse", "HEAD");
  git(repoDir, "worktree", "add", "-q", "-b", "att-001", workDir, baseSha);

  runDir = join(repoDir, ".agent", "runs", "T001", "attempt-001");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(
    join(runDir, "meta.json"),
    JSON.stringify({
      task_id: "T001",
      plan_version: 1,
      attempt_id: "attempt-001",
      base_sha: baseSha,
      worktree: workDir,
      platform: process.platform,
      python: "bun",
      repository: repoDir,
    }, null, 2),
    "utf8",
  );
  writeFileSync(
    join(runDir, "contract.json"),
    JSON.stringify({
      task_id: "T001",
      plan_version: 1,
      scope: {
        allowed_modified_files: ["**"],
        allowed_new_files: ["**"],
        allowed_deleted_files: [],
        forbidden_paths: [],
      },
      checks: [],
      budget: { max_wall_seconds: 120 },
      authorization: { executor: [] },
      executor: {
        role: "execution",
        provider: "stepfun",
        model: "step-5",
        thinking: "high",
        tools: ["bash", "read", "edit", "write"],
        context_files: "project",
      },
    }, null, 2),
    "utf8",
  );
  writeFileSync(
    join(runDir, "executor.json"),
    JSON.stringify({
      provider: "stepfun",
      model: "step-5",
      thinking: "high",
      tools: ["bash", "read", "edit", "write"],
    }, null, 2),
    "utf8",
  );
  writeText(join(runDir, "plan.md"), "# T001\n");
  writeText(join(runDir, "state.txt"), "RUNNING\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("run-quizs brokerSummary -> collect / writeSummary / status regression", () => {
  it("renders summary.md and status --json cleanly with Map actual_models, totalTokens, requested_model, complete, and compactions", async () => {
    const repo = new Repo(repoDir);
    const meta = new Map<string, PyValue>([
      ["task_id", "T001"],
      ["plan_version", 1n],
      ["attempt_id", "attempt-001"],
      ["base_sha", baseSha],
      ["worktree", workDir],
      ["platform", process.platform],
      ["python", "bun"],
      ["repository", repoDir],
    ]);
    const contract = new Map<string, PyValue>([
      ["scope", new Map<string, PyValue>([
        ["allowed_modified_files", ["**"]],
        ["allowed_new_files", ["**"]],
        ["allowed_deleted_files", []],
        ["forbidden_paths", []],
      ])],
      ["checks", []],
      ["budget", new Map<string, PyValue>([["max_wall_seconds", 120n]])],
      ["authorization", new Map<string, PyValue>([["executor", []]])],
      ["executor", new Map<string, PyValue>([["role", "execution"], ["provider", "stepfun"], ["model", "step-5"], ["thinking", "high"], ["tools", ["bash", "read", "edit", "write"]]])],
    ]);
    const executor = new Map<string, PyValue>([
      ["provider", "stepfun"],
      ["model", "step-5"],
      ["thinking", "high"],
      ["tools", ["bash", "read", "edit", "write"]],
    ]);
    const brokerSummary = buildBrokerSummary([
      new Map<string, PyValue>([["provider", "stepfun"], ["model", "step-5"]]),
    ]);
    const runInfo = new Map<string, PyValue>([
      ["exit_code", 0n],
      ["timed_out", false],
      ["wall_seconds", 1.25],
      ["broker_summary", brokerSummary],
      ["broker_final_text", "# 执行报告\n\n## 状态\nDONE\n"],
    ]);
    writeFileSync(join(runDir, "run.json"), JSON.stringify({ exit_code: 0, timed_out: false, wall_seconds: 1.25 }, null, 2), "utf8");

    const finalState = await collect(
      repo,
      runDir,
      meta,
      contract,
      executor,
      runInfo,
      (() => null),
      { reportScreen: () => null },
    );
    expect(finalState).toBe("NEEDS_REVIEW");

    // Re-invoke writeSummary directly to verify idempotency and exact field rendering
    writeSummary(runDir, repo, { reportScreen: () => null });
    const summaryMd = readFileSync(join(runDir, "summary.md"), "utf8");
    expect(summaryMd).toContain("实际模型：stepfun/step-5（一致：是）");
    expect(summaryMd).toContain("事件流：完整=是（mail_send）· 行数 0 · 最终 stopReason=stop · 工具错误 0 · 自动重试 0 · 压缩 0");
    expect(summaryMd).toContain("用量：input 100 / output 50 / cacheRead 0 / cacheWrite 0");
    expect(summaryMd).toContain("- quizs：退出码 0 · stop_reason stop");
    expect(summaryMd).toContain("- 工作区隔离：restored（来源 broker）");

    const eventsJson = JSON.parse(readFileSync(join(runDir, "events-summary.json"), "utf8")) as Record<string, unknown>;
    expect(eventsJson.actual_models).toEqual([{ provider: "stepfun", model: "step-5" }]);
    expect(eventsJson.requested_model).toEqual({ provider: "stepfun", model: "step-5", thinking: "high" });
    expect(eventsJson.complete).toBe(true);
    expect(eventsJson.compactions).toBe(0);
    expect((eventsJson.usage as Record<string, unknown>).totalTokens).toBe(150);

    const outLines: string[] = [];
    class CaptureOut extends PyOut {
      override print(text = ""): void { outLines.push(text); }
      override write(text: string): void { outLines.push(text); }
    }
    const statusCode = await cmdStatus({ repo: repoDir, task_id: null, json: true }, new CaptureOut());
    expect(statusCode).toBe(0);
    const statusRows = JSON.parse(outLines.join("\n")) as Array<Record<string, unknown>>;
    const attempt = statusRows[0];
    expect(attempt?.tokens).toBe(150);
    expect(attempt?.effort_requested).toBe("high");
    expect(attempt?.carrier).toBe("quizs");
  });

  it("rejects pre-fix tuple actual_models in writeSummary", () => {
    writeFileSync(
      join(runDir, "events-summary.json"),
      JSON.stringify({
        ok: true,
        problems: [],
        complete: true,
        terminal_event: "mail_send",
        lines: 0,
        final_stop_reason: "stop",
        tool_errors: 0,
        auto_retries: [],
        compactions: 0,
        actual_models: [["stepfun", "step-5"]],
        model_match: true,
        provider_thinking_levels: [],
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
        cost: { total: null, status: "unknown" },
      }),
      "utf8",
    );
    writeFileSync(join(runDir, "run.json"), JSON.stringify({ exit_code: 0, wall_seconds: 1 }), "utf8");
    writeFileSync(join(runDir, "report-status.json"), JSON.stringify({ status: "missing", executor_status: "none" }), "utf8");
    writeFileSync(join(runDir, "candidate.json"), JSON.stringify({ tree: baseSha, patch_roundtrip_verified: true }), "utf8");
    writeFileSync(join(runDir, "scope.json"), JSON.stringify({ counts: {}, violations: [], warnings: [] }), "utf8");
    writeFileSync(join(runDir, "observations.json"), JSON.stringify({}), "utf8");

    expect(() => writeSummary(runDir, new Repo(repoDir), { reportScreen: () => null })).toThrow(PyCrash);
  });

  it("P2-13: quizsReadiness rejects QUIZS_FENCED_POLICY (fenced_json) and only accepts broker_v2 / v2_mail_send", async () => {
    const mailbox = join(repoDir, ".agent", "mailbox");
    const liveDir = join(mailbox, "quizs-live", "stepfun");
    mkdirSync(liveDir, { recursive: true });
    writeFileSync(join(liveDir, "plan.json"), JSON.stringify({ plan_id: "p1", turn_timeout_ms: 120_000, final_response_reserve_ms: 10_000 }), "utf8");
    writeFileSync(join(liveDir, "profile.json"), JSON.stringify({ id: "stepfun-cn-step-plan" }), "utf8");
    writeFileSync(join(liveDir, "qualification.json"), JSON.stringify({}), "utf8");

    const fakeQuizs = join(root, "fake-quizs-status.mjs");
    writeFileSync(
      fakeQuizs,
      `console.log(JSON.stringify({ state: "ready", profile: { model: "step-5", thinking: ["high"], valid_until: "2100-01-01T00:00:00Z" }, plan: { final_response_policy: "fenced_json", expires_at_ms: 4102444800000 }, certificate: { expires_at_ms: 4102444800000 } }));\n`,
      "utf8",
    );
    const executor = new Map<string, PyValue>([
      ["provider", "stepfun"],
      ["model", "step-5"],
      ["thinking", "high"],
    ]);
    const [problems] = await quizsReadiness([process.execPath, fakeQuizs], executor, mailbox, repoDir, new Map());
    expect(problems.some((p) => p.includes("fenced_json") && p.includes("broker_v2"))).toBe(true);
  });
});
