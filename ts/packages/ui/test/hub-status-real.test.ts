// T072 的真内核端到端（桌面端 §5.3、D03、U6b/U9）：起真的服务（Bun）与真内核（scripts/pi_dispatch.py），在带信箱夹具的
// git 仓库上核对 GET /api/v1/hub/status 与 config hub status --json 逐字段一致；没有信箱时 tasks 空、unread 全 0；
// state.json 不是合法 JSON 时内核退出非 0、信封 ok 为假。夹具写在系统临时目录里，不写进仓库。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");

/** 九个阶段照 scripts/kit_roles.py 的 HUB_STAGES：阶段 → 工人。 */
const STAGES: readonly [string, string][] = [
  ["1-plan", "planner-opus"],
  ["2-contract", "contract-glm"],
  ["3-gate-pre", "gate-sonnet"],
  ["3j-jev", "jev-judge"],
  ["4-audit-pre", "audit-sonnet"],
  ["5-exec", "exec-step"],
  ["6-gate-post", "gate-sonnet"],
  ["6j-jev", "jev-judge"],
  ["7-audit-post", "audit-sonnet"],
];

/** 八个收件人照 scripts/kit_roles.py 的 HUB_RECIPIENTS。 */
const RECIPIENTS = ["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主"];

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

/** 往信箱里放一个主任务（state.json 的 tasks 键合 HUB_TASK_RE）与两封信。 */
function writeMailbox(): void {
  const stages: Record<string, unknown> = {};
  for (const [name, worker] of STAGES) {
    stages[name] = { status: name === "2-contract" ? "delivered" : "idle", last_letter: null, assigned_at: null, delivered_at: null, paused_at: null };
  }
  stages["2-contract"] = { status: "delivered", last_letter: "交付", assigned_at: "2026-11-23T00:38:00Z", delivered_at: "2026-11-23T01:05:00Z", paused_at: null };
  const state = {
    tasks: {
      T072: {
        task: "T072",
        slug: "desktop-hub-status",
        title: "七端与信箱只读页",
        status: "active",
        created_at: "2026-11-23T00:30:00Z",
        stages,
      },
    },
  };
  mkdirSync(join(repo, ".agent", "mailbox", "ledger"), { recursive: true });
  writeFileSync(join(repo, ".agent", "mailbox", "ledger", "state.json"), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  for (const [who, count] of [["womovie-c8", 1], ["站主", 2]] as const) {
    const box = join(repo, ".agent", "mailbox", "inbox", who, "new");
    mkdirSync(box, { recursive: true });
    for (let i = 0; i < count; i += 1) writeFileSync(join(box, `letter-${i}.md`), "# 信\n", "utf8");
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-status-real-"));
  repo = join(dir, "repo");
  assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>hub-status-real</title>\n");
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

describe("U9：GET /api/v1/hub/status 与 config hub status --json 逐字段相等", () => {
  it("带信箱：整份 data 与内核输出一致，任务号、slug、标题、状态、九个阶段与八个未读都在", async () => {
    await open();
    writeMailbox();
    const shown = await getJson("/api/v1/hub/status");
    const direct = cli("config", "hub", "status", "--json");
    expect(direct.status, direct.stderr).toBe(0);
    // 逐字段相等（白名单对合法值不作改动）
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["schema_version"]).toBe("hub-status.v1");
    const tasks = data["tasks"] as Record<string, unknown>[];
    expect(tasks).toHaveLength(1);
    const row = tasks[0] as Record<string, unknown>;
    expect(row["task"]).toBe("T072");
    expect(row["slug"]).toBe("desktop-hub-status");
    expect(row["title"]).toBe("七端与信箱只读页");
    expect(row["status"]).toBe("active");
    expect(row["created_at"]).toBe("2026-11-23T00:30:00Z");
    const stages = row["stages"] as Record<string, unknown>[];
    expect(stages.map((item) => item["stage"])).toEqual(STAGES.map(([name]) => name));
    expect(stages.map((item) => item["worker"])).toEqual(STAGES.map(([, worker]) => worker));
    const contract = stages[1] as Record<string, unknown>;
    expect(contract["status"]).toBe("delivered");
    expect(contract["last_letter"]).toBe("交付");
    expect(contract["assigned_at"]).toBe("2026-11-23T00:38:00Z");
    expect(contract["delivered_at"]).toBe("2026-11-23T01:05:00Z");
    const unread = data["unread"] as Record<string, unknown>;
    expect(Object.keys(unread)).toEqual(RECIPIENTS);
    expect(unread["womovie-c8"]).toBe(1);
    expect(unread["站主"]).toBe(2);
    for (const who of RECIPIENTS) {
      if (who === "womovie-c8" || who === "站主") continue;
      expect(unread[who], `${who} 没有未读`).toBe(0);
    }
  });

  it("没有信箱：tasks 空、unread 八个全 0、信封 ok 为真", async () => {
    await open();
    const shown = await getJson("/api/v1/hub/status");
    expect(shown["ok"]).toBe(true);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["tasks"]).toEqual([]);
    const unread = data["unread"] as Record<string, unknown>;
    expect(Object.keys(unread)).toEqual(RECIPIENTS);
    for (const who of RECIPIENTS) expect(unread[who], `${who} 的未读应是 0`).toBe(0);
  });

  it("state.json 不是合法 JSON：内核退出非 0，回 200 且信封 ok 为假", async () => {
    await open();
    mkdirSync(join(repo, ".agent", "mailbox", "ledger"), { recursive: true });
    writeFileSync(join(repo, ".agent", "mailbox", "ledger", "state.json"), "{ 不是合法的 JSON\n", "utf8");
    const res = await getJson("/api/v1/hub/status");
    expect(res["ok"]).toBe(false);
    expect(res["data"]).toBeNull();
    expect(typeof res["exit_code"]).toBe("number");
    expect((res["messages"] as unknown[]).length, "messages 应有内核报错原文").toBeGreaterThan(0);
    const direct = cli("config", "hub", "status", "--json");
    expect(direct.status, "内核自己也退出非 0").not.toBe(0);
  });
});
