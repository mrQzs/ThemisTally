// T079 的真内核端到端（桌面端 §5.3、D03）：起真的服务（Bun）与真内核（scripts/pi_dispatch.py），在带信箱夹具的
// git 仓库上核对 GET /api/v1/hub/inbox[?unread=1] 与 config hub letters --to=站主 --last=200 [--unread] --json
// 逐字段一致；只给站主的信出现，别的收件人的信不出现；total 与 unread 和信对得上；没有信箱时为空。夹具写在系统临时
// 目录里，不写进仓库；正文只写普通文字，不放 JSON 也不放像凭据的文字（redactSecrets 会重写它们，逐字相等就不成立了）。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");

/** 收件人（scripts/kit_roles.py 的 HUB_RECIPIENTS 里有站主）。 */
const OWNER = "站主";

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

/**
 * 往信箱里放一封信：文件名就是信件编号（内核拿它当 msg_id，并从开头读出 at），头部照 kit_hub.render_letter 的六行。
 * 正文只写普通文字：不放 JSON、不放像凭据的文字（默认脱敏会重写它们，逐字相等就不成立）。
 */
function writeLetter(who: string, box: string, msgId: string, meta: Record<string, string>, body: string): void {
  const folder = join(repo, ".agent", "mailbox", "inbox", who, box);
  mkdirSync(folder, { recursive: true });
  const lines = ["---", `msg-id: ${msgId}`];
  for (const [key, value] of Object.entries(meta)) lines.push(`${key}: ${value}`);
  lines.push("---", ...body.split("\n"));
  writeFileSync(join(folder, `${msgId}.md`), `${lines.join("\n")}\n`, "utf8");
}

/** 站主五封信：new/ 两封未读、cur/ 两封已读，另有一封给执行端（不该出现在站主收件箱里）。 */
function writeMailbox(): void {
  writeLetter(
    OWNER,
    "new",
    "20261123T003000123456Z-planner-opus-abcdef",
    { from: "planner-opus", to: OWNER, "task-id": "T078-1-plan", "in-reply-to": "none", type: "提问" },
    "规划报告写完了",
  );
  writeLetter(
    OWNER,
    "new",
    "20261123T010500000000Z-exec-step-0a1b2c",
    { from: "exec-step", to: OWNER, "task-id": "T078-5-exec", "in-reply-to": "20261123T003000123456Z-planner-opus-abcdef", type: "交付" },
    "第一行：摘要\n第二行：提交",
  );
  writeLetter(
    OWNER,
    "cur",
    "20261123T020000000000Z-womovie-c8-ff00ff",
    { from: "womovie-c8", to: OWNER, "task-id": "T078", "in-reply-to": "none", type: "汇报" },
    "执行阶段跑完了",
  );
  writeLetter(
    OWNER,
    "cur",
    "20261123T033000000000Z-gate-sonnet-c3d4e5",
    { from: "gate-sonnet", to: OWNER, "task-id": "T079-2-contract", "in-reply-to": "none", type: "阻塞" },
    "战前门禁发现一个越界的枚举",
  );
  writeLetter(
    "exec-step",
    "new",
    "20261123T040000000000Z-womovie-c8-123456",
    { from: "womovie-c8", to: "exec-step", "task-id": "T078", "in-reply-to": "none", type: "任务" },
    "这封是给执行端的",
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-inbox-real-"));
  repo = join(dir, "repo");
  assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>hub-inbox-real</title>\n");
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

async function getJson(target: string): Promise<Record<string, unknown>> {
  const res = await request((service as RunningService).port, "GET", target, [["Cookie", cookie]]);
  expect(res.status).toBe(200);
  return JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
}

describe("U9：GET /api/v1/hub/inbox 与 config hub letters --to=站主 --last=200 --json 逐字段相等", () => {
  it("带信箱：整份 data 与内核输出一致，别人的信不出现，total 与 unread 对得上", async () => {
    await open();
    writeMailbox();
    const shown = await getJson("/api/v1/hub/inbox");
    const direct = cli("config", "hub", "letters", "--to=站主", "--last=200", "--json");
    expect(direct.status, direct.stderr).toBe(0);
    // 逐字段相等（白名单对合法值不作改动）
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["schema_version"]).toBe("hub-inbox.v1");
    expect(data["to"]).toBe("站主");
    expect(data["task"]).toBeNull();
    expect(data["unread_only"]).toBe(false);
    expect(data["last"]).toBe(200);
    const letters = data["letters"] as Record<string, unknown>[];
    expect(data["total"]).toBe(4);
    expect(data["unread"]).toBe(2);
    expect(letters).toHaveLength(4);
    // 只给站主的信：执行端那一封（收信人是 exec-step）不出现
    expect(letters.every((row) => row["to"] === "站主")).toBe(true);
    expect(letters.some((row) => String(row["msg_id"]).includes("womovie-c8-123456"))).toBe(false);
    expect(letters.map((row) => row["unread"])).toEqual([true, true, false, false]);
    expect(letters.map((row) => row["msg_id"])).toEqual([
      "20261123T003000123456Z-planner-opus-abcdef",
      "20261123T010500000000Z-exec-step-0a1b2c",
      "20261123T020000000000Z-womovie-c8-ff00ff",
      "20261123T033000000000Z-gate-sonnet-c3d4e5",
    ]);
    expect(letters[1]?.["body"]).toBe("第一行：摘要\n第二行：提交");
  });

  it("?unread=1：与内核 --unread 的输出一致，只要未读的那些，total 仍是全部", async () => {
    await open();
    writeMailbox();
    const shown = await getJson("/api/v1/hub/inbox?unread=1");
    const direct = cli("config", "hub", "letters", "--to=站主", "--last=200", "--unread", "--json");
    expect(direct.status, direct.stderr).toBe(0);
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["unread_only"]).toBe(true);
    expect(data["total"]).toBe(4);
    expect(data["unread"]).toBe(2);
    const letters = data["letters"] as Record<string, unknown>[];
    expect(letters).toHaveLength(2);
    expect(letters.every((row) => row["unread"] === true)).toBe(true);
  });

  it("没有信箱：letters 空、total 为 0、信封 ok 为真", async () => {
    await open();
    const shown = await getJson("/api/v1/hub/inbox");
    expect(shown["ok"]).toBe(true);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["schema_version"]).toBe("hub-inbox.v1");
    expect(data["letters"]).toEqual([]);
    expect(data["total"]).toBe(0);
    expect(data["unread"]).toBe(0);
  });
});
