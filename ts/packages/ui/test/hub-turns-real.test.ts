// 真内核端到端：临时 git 仓库的回合记录与账本，GET /api/v1/hub/turns 和 CLI 逐字段相等。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");
let dir = "", repo = "", assets = "", cookie = "";
let service: RunningService | null = null;
function cli(...args: string[]): SpawnSyncReturns<string> {
  return spawnSync(PYTHON, [KERNEL, "--repo", repo, ...args], { encoding: "utf8", timeout: 120_000 });
}
function makeRepo(): void {
  mkdirSync(repo, { recursive: true });
  for (const args of [["init", "-q", repo], ["-C", repo, "config", "user.email", "ui@example.invalid"], ["-C", repo, "config", "user.name", "ui"]]) {
    expect(spawnSync("git", args, { encoding: "utf8" }).status, args.join(" ")).toBe(0);
  }
  writeFileSync(join(repo, "README.md"), "# fixture\n");
  writeFileSync(join(repo, ".gitignore"), ".agent/\n");
  spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8" });
  expect(spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8" }).status).toBe(0);
}
function writeTurn(worker: string, turn: string, record: Record<string, unknown>): void {
  const folder = join(repo, ".agent", "mailbox", "turns", worker, turn);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "result.json"), `${JSON.stringify(record, null, 2)}\n`, "utf8");
}
function writeMailbox(): void {
  const base = { agent: "planner-opus", started_at: "2026-11-25T01:00:00Z", finished_at: "2026-11-25T01:00:10Z", exit_code: 0, output_error: null, violations: [], deliver_refusals: 0, adapter: "claude", model_requested: "claude-opus-5-5", models: ["claude-opus-5-5"], binding_profile: null, effort_requested: "high", effort_mapped: "high", effort_effective: "high", quizs_fallback: null };
  writeTurn("planner-opus", "20261125T010000000000Z-abcd", { ...base, turn_id: "20261125T010000000000Z-abcd", session_key: "T001-1-plan", wall_seconds: 12.5, cost_usd: 0.5, session_cost_usd: 0.5, usage: { input_tokens: 1000, output_tokens: 300 } });
  writeTurn("contract-glm", "20261125T020000000000Z-abce", { ...base, turn_id: "20261125T020000000000Z-abce", agent: "contract-glm", session_key: "T001-2-contract", adapter: "quizs", model_requested: "glm-5.3", models: ["cc-switch-zhipu-glm/glm-5.3"], binding_profile: "quizs-glm", wall_seconds: 8, cost_usd: null, session_cost_usd: null, usage: { input: 2000, cacheRead: 200, output: 600 } });
  writeTurn("gate-sonnet", "20261125T030000000000Z-abcf", { ...base, turn_id: "20261125T030000000000Z-abcf", agent: "gate-sonnet", session_key: "T001-3-gate-pre", output_error: "没有交出", violations: ["越权"], wall_seconds: 3, cost_usd: null, session_cost_usd: null, usage: undefined });
  writeTurn("audit-sonnet", "20261125T040000000000Z-abd0", { ...base, turn_id: "20261125T040000000000Z-abd0", agent: "audit-sonnet", session_key: "T001-7-audit-post", timed_out: true, exit_code: null, wall_seconds: 60, cost_usd: null, session_cost_usd: null, usage: undefined });
  writeTurn("womovie-c8", "20261125T050000000000Z-abd1", { ...base, turn_id: "20261125T050000000000Z-abd1", agent: "womovie-c8", session_key: "T001", wall_seconds: 1, cost_usd: 0, session_cost_usd: 0, usage: { input: 1, output: 2 } });
  writeTurn("planner-opus", "20261125T060000000000Z-abd2", { ...base, turn_id: "20261125T060000000000Z-abd2", session_key: "T002-1-plan", wall_seconds: 99, cost_usd: 9, session_cost_usd: 9, usage: {} });
  const folder = join(repo, ".agent", "mailbox", "ledger");
  mkdirSync(folder, { recursive: true });
  const events = [
    { event: "exec.started", run_dir: ".agent/runs/T001/attempt-001", task: "T001", at: "2026-11-25T03:00:00Z" },
    { event: "exec.finished", run_dir: ".agent/runs/T001/attempt-001", task: "T001", at: "2026-11-25T03:01:40Z" },
  ];
  writeFileSync(join(folder, "events.jsonl"), `${events.map((event) => JSON.stringify(event)).join("\n")}\n`, "utf8");
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-turns-real-"));
  repo = join(dir, "repo"); assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>turns</title>\n");
  makeRepo();
});
afterEach(() => {
  service?.kill(); service = null;
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});
async function open(): Promise<void> {
  service = await startService({ repo, assets, python: PYTHON, kernel: KERNEL, entry: "overrides", overrides: {} });
  const nonce = service.handshake.bootstrap.split("/").pop() ?? "";
  const booted = await request(service.port, "GET", `/bootstrap/${nonce}`);
  expect(booted.status).toBe(302);
  cookie = (header(booted, "set-cookie") ?? "").split(";")[0] ?? "";
}
async function shown(task: string, last?: number): Promise<Record<string, unknown>> {
  const res = await request((service as RunningService).port, "GET", `/api/v1/hub/turns?task=${task}${last === undefined ? "" : `&last=${last}`}`, [["Cookie", cookie]]);
  expect(res.status).toBe(200);
  return JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
}

describe("T089 真内核回合", () => {
  it("全量逐字段相等；last=2 只截 turns、totals 仍全部；未登记任务为空", async () => {
    await open(); writeMailbox();
    for (const last of [undefined, 2]) {
      const direct = cli("config", "hub", "turns", "--task=T001", ...(last === undefined ? [] : [`--last=${last}`]), "--json");
      expect(direct.status, direct.stderr).toBe(0);
      const body = await shown("T001", last);
      expect(body["data"]).toEqual(JSON.parse(direct.stdout));
    }
    const full = (await shown("T001"))["data"] as Record<string, unknown>;
    const rows = full["turns"] as Record<string, unknown>[];
    expect(rows).toHaveLength(5);
    expect(Object.keys(rows[0] ?? {})).toEqual(["turn_id", "session_key", "agent", "started_at", "finished_at", "seconds", "exit_code", "output_ok", "timed_out", "violations", "deliver_refusals", "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "adapter", "model_requested", "models", "binding_profile", "effort_requested", "effort_mapped", "effort_effective", "quizs_fallback"]);
    expect(Object.keys(full["totals"] as object)).toEqual(["turns", "seconds", "cost_usd", "cost_turns", "exec_attempts", "exec_seconds"]);
    const truncated = (await shown("T001", 2))["data"] as Record<string, unknown>;
    expect(truncated["truncated"]).toBe(true);
    expect(truncated["turns"]).toEqual(rows.slice(-2));
    expect(truncated["totals"]).toEqual(full["totals"]);
    const empty = (await shown("T999"))["data"] as Record<string, unknown>;
    expect(empty["turns"]).toEqual([]);
    expect(empty["truncated"]).toBe(false);
    expect((empty["totals"] as Record<string, unknown>)["turns"]).toBe(0);
    expect((empty["totals"] as Record<string, unknown>)["cost_usd"]).toBeNull();
  });
});
