// T080 的真内核端到端（桌面端 §5.3、D03、U6b）：起真的服务（Bun）与真内核（scripts/pi_dispatch.py），在带信箱夹具的
// git 仓库上核对 GET /api/v1/hub/metrics 与 config hub metrics --json 逐字段一致。夹具写在系统临时目录里，不写进仓库。
// 两种真实形态都覆盖：claude 式回合（第 229 轮之前的记录，usage 只有 input_tokens 一类的 claude 键）→ 三项 token 是数字、不是 null（第 230 轮之前的内核合计为 0，第 230 轮起照 claude_usage 换算，具体值以内核为准）；pi 式回合不回报
// 花费 → cost_usd 是 null、cost_turns 是 0。执行端的 attempt 由 ledger/events.jsonl 里一对 exec.started/exec.finished 记。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");

let dir = "";
let repo = "";
let assets = "";
let service: RunningService | null = null;
let cookie = "";

/** 经 CLI 直接跑内核（夹具的预备与逐字段比对用）。 */
function cli(...args: string[]): SpawnSyncReturns<string> {
  return spawnSync(PYTHON, [KERNEL, "--repo", repo, ...args], { encoding: "utf8", timeout: 120_000 });
}

/** 建一个 git 夹具仓库（.agent/ 忽略，信箱由各用例自己摆）。 */
function makeRepo(): void {
  for (const args of [["init", "-q", repo], ["-C", repo, "config", "user.email", "ui@example.invalid"], ["-C", repo, "config", "user.name", "ui"]]) {
    const done = spawnSync("git", args, { encoding: "utf8" });
    if (done.status !== 0) throw new Error(`git ${args.join(" ")} 失败：${done.stderr}`);
  }
  writeFileSync(join(repo, "README.md"), "# 夹具仓库\n");
  writeFileSync(join(repo, ".gitignore"), ".agent/\n");
  spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8" });
  spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8" });
}

/** 放一个回合记录：.agent/mailbox/turns/<工人>/<回合>/result.json（turn_metrics 的 glob 匹配两层目录下的 result.json）。 */
function writeTurn(worker: string, turn: string, record: Record<string, unknown>): void {
  const folder = join(repo, ".agent", "mailbox", "turns", worker, turn);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "result.json"), `${JSON.stringify(record, null, 2)}\n`, "utf8");
}

/** 账本里放一对 exec.started / exec.finished：attempt 一次、墙钟 100 秒（exec_metrics 读它们）。 */
function writeLedger(): void {
  const folder = join(repo, ".agent", "mailbox", "ledger");
  mkdirSync(folder, { recursive: true });
  const events = [
    { event: "exec.started", run_dir: ".agent/runs/T001/attempt-001", task: "T001", at: "2026-11-25T03:00:00Z" },
    { event: "exec.finished", run_dir: ".agent/runs/T001/attempt-001", task: "T001", at: "2026-11-25T03:01:40Z" },
  ];
  writeFileSync(join(folder, "events.jsonl"), `${events.map((event) => JSON.stringify(event)).join("\n")}\n`, "utf8");
}

/** 两个回合：planner-opus 是 claude 式（回报花费、usage 只有 claude 键 → token 是数字、不是 null），contract-glm 是 pi 式
 * （cost_usd 为 null、usage 带 pi 键）。session_cost_usd 都写上：turn_metrics 据此判定不是旧记录、不做会话累计换算。 */
function writeMailbox(): void {
  writeTurn("planner-opus", "20261125T010000000000Z-planner-opus", {
    turn_id: "20261125T010000000000Z-planner-opus",
    agent: "planner-opus",
    session_key: "T001-1-plan",
    wall_seconds: 12.5,
    cost_usd: 0.5,
    session_cost_usd: 0.5,
    usage: { input_tokens: 4242, output_tokens: 99 },
    deliver_refusals: 0,
  });
  writeTurn("contract-glm", "20261125T020000000000Z-contract-glm", {
    turn_id: "20261125T020000000000Z-contract-glm",
    agent: "contract-glm",
    session_key: "T001-2-contract",
    wall_seconds: 8.0,
    cost_usd: null,
    session_cost_usd: null,
    usage: { input: 1000, cacheRead: 200, output: 300 },
    deliver_refusals: null,
  });
  writeLedger();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-metrics-real-"));
  repo = join(dir, "repo");
  assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>hub-metrics-real</title>\n");
  makeRepo();
});

afterEach(() => {
  service?.kill();
  service = null;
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

async function getJson(path: string): Promise<Record<string, unknown>> {
  const res = await request((service as RunningService).port, "GET", path, [["Cookie", cookie]]);
  expect(res.status).toBe(200);
  return JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
}

describe("U-t080：GET /api/v1/hub/metrics 与 config hub metrics --json 逐字段相等", () => {
  it("两种真实形态：整份 data 与内核一致（claude 式 token 是数字、pi 式 cost_usd 为 null 且 cost_turns 为 0）", async () => {
    await open();
    writeMailbox();
    const shown = await getJson("/api/v1/hub/metrics");
    const direct = cli("config", "hub", "metrics", "--json");
    expect(direct.status, direct.stderr).toBe(0);
    // 白名单对合法值不作改动：整份 data 与内核逐字段相等
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["schema_version"]).toBe("hub-metrics.v1");
    const agents = data["agents"] as Record<string, unknown>[];
    const byAgent = new Map(agents.map((row) => [row["agent"], row]));
    // claude 式（planner-opus）：回报花费、三项 token 是数字（不是 null）。本片基线在第 230 轮之前、末端在它之后，两边都要过，所以只断言类型，具体值由上面整份 data 与内核逐字段相等背书
    const planner = byAgent.get("planner-opus") as Record<string, unknown>;
    expect(planner["cost_usd"]).toBe(0.5);
    expect(planner["cost_turns"]).toBe(1);
    for (const key of ["prompt_tokens", "cache_read_tokens", "output_tokens"] as const) {
      expect(typeof planner[key], key).toBe("number");
    }
    // pi 式（contract-glm）：cost_usd 为 null、cost_turns 为 0、三项 token 照报
    const contract = byAgent.get("contract-glm") as Record<string, unknown>;
    expect(contract["cost_usd"]).toBe(null);
    expect(contract["cost_turns"]).toBe(0);
    expect(contract["prompt_tokens"]).toBe(1200);
    expect(contract["cache_read_tokens"]).toBe(200);
    expect(contract["output_tokens"]).toBe(300);
    // 执行端的 attempt 进了 tasks 与 totals（一对 started/finished = 1 个 attempt、100 秒）
    const tasks = data["tasks"] as Record<string, unknown>[];
    expect(tasks.map((row) => row["task"])).toEqual(["T001"]);
    expect(tasks[0]?.["exec_attempts"]).toBe(1);
    expect(tasks[0]?.["exec_seconds"]).toBe(100);
    const totals = data["totals"] as Record<string, unknown>;
    expect(totals["exec_attempts"]).toBe(1);
    expect(totals["exec_seconds"]).toBe(100);
  });

  it("没有信箱也没有账本：agents、tasks 空，totals 的 turns/exec 为 0、cost 与两项 token 为 null，与内核一致", async () => {
    await open();
    const shown = await getJson("/api/v1/hub/metrics");
    const direct = cli("config", "hub", "metrics", "--json");
    expect(direct.status, direct.stderr).toBe(0);
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["agents"]).toEqual([]);
    expect(data["tasks"]).toEqual([]);
    const totals = data["totals"] as Record<string, unknown>;
    expect(totals["turns"]).toBe(0);
    expect(totals["cost_usd"]).toBe(null);
    expect(totals["prompt_tokens"]).toBe(null);
    expect(totals["exec_attempts"]).toBe(0);
    expect(totals["exec_seconds"]).toBe(0);
  });
});
