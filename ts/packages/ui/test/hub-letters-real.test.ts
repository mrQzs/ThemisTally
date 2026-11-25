// T073 的真内核端到端（桌面端 §5.3、D03、U6b/U9）：起真的服务（Bun）与真内核（scripts/pi_dispatch.py），在带信箱夹具的
// git 仓库上核对 GET /api/v1/hub/letters/<T> 与 config hub letters --task=<T> --json 逐字段一致；没有信箱、或这个主任务
// 没有信时 letters 为空。夹具写在系统临时目录里，不写进仓库；正文只写普通文字，不放 JSON 也不放像凭据的文字
// （redactSecrets 会重写它们，逐字相等就不成立了）。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");

/** 八个收件人照 scripts/kit_roles.py 的 HUB_RECIPIENTS：new/ 在前的是协调人。 */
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

/** 三封信：最早的一封是站主的任务，中间是执行端的交付，最新的是协调人的汇报（事由带 5-exec 后缀）。 */
function writeMailbox(): void {
  writeLetter(
    OWNER,
    "new",
    "20261123T003000123456Z-owner-abcdef",
    { from: OWNER, to: "womovie-c8", "task-id": "T072", "in-reply-to": "none", type: "任务" },
    "把信件往来接进桌面端",
  );
  writeLetter(
    "exec-step",
    "new",
    "20261123T010500000000Z-exec-step-0a1b2c",
    { from: "exec-step", to: "womovie-c8", "task-id": "T072", "in-reply-to": "20261123T003000123456Z-owner-abcdef", type: "交付" },
    "第一行：摘要\n第二行：提交",
  );
  writeLetter(
    "womovie-c8",
    "cur",
    "20261123T020000000000Z-womovie-c8-ff00ff",
    { from: "womovie-c8", to: OWNER, "task-id": "T072-5-exec", "in-reply-to": "20261123T010500000000Z-exec-step-0a1b2c", type: "汇报" },
    "执行阶段跑完了",
  );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-letters-real-"));
  repo = join(dir, "repo");
  assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>hub-letters-real</title>\n");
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

describe("U9：GET /api/v1/hub/letters/<T> 与 config hub letters --task=<T> --json 逐字段相等", () => {
  it("带信箱：整份 data 与内核输出一致，十个键、三封、未读与阶段后缀都在", async () => {
    await open();
    writeMailbox();
    const shown = await getJson("/api/v1/hub/letters/T072");
    const direct = cli("config", "hub", "letters", "--task=T072", "--json");
    expect(direct.status, direct.stderr).toBe(0);
    // 逐字段相等（白名单对合法值不作改动）
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["schema_version"]).toBe("hub-letters.v1");
    expect(data["task"]).toBe("T072");
    const letters = data["letters"] as Record<string, unknown>[];
    expect(letters).toHaveLength(3);
    // 内核从旧到新给，界面自己倒序；这里照内核的次序核对
    expect(letters.map((row) => row["msg_id"])).toEqual([
      "20261123T003000123456Z-owner-abcdef",
      "20261123T010500000000Z-exec-step-0a1b2c",
      "20261123T020000000000Z-womovie-c8-ff00ff",
    ]);
    expect(letters.map((row) => row["at"])).toEqual(["2026-11-23T00:30:00Z", "2026-11-23T01:05:00Z", "2026-11-23T02:00:00Z"]);
    expect(letters.map((row) => row["unread"])).toEqual([true, true, false]);
    expect(letters[0]?.["from"]).toBe("站主");
    expect(letters[2]?.["task_id"]).toBe("T072-5-exec");
    expect(letters[1]?.["in_reply_to"]).toBe("20261123T003000123456Z-owner-abcdef");
    expect(letters[0]?.["body"]).toBe("把信件往来接进桌面端");
    expect(letters[1]?.["body"]).toBe("第一行：摘要\n第二行：提交");
    expect(letters.every((row) => row["body_truncated"] === false)).toBe(true);
  });

  it("这个主任务没有信：letters 空、信封 ok 为真", async () => {
    await open();
    writeMailbox();
    const shown = await getJson("/api/v1/hub/letters/T073");
    expect(shown["ok"]).toBe(true);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["task"]).toBe("T073");
    expect(data["letters"]).toEqual([]);
    const direct = cli("config", "hub", "letters", "--task=T073", "--json");
    expect(direct.status, direct.stderr).toBe(0);
    expect(shown["data"]).toEqual(JSON.parse(direct.stdout) as Record<string, unknown>);
  });

  it("没有信箱：letters 空、信封 ok 为真", async () => {
    await open();
    const shown = await getJson("/api/v1/hub/letters/T072");
    expect(shown["ok"]).toBe(true);
    const data = shown["data"] as Record<string, unknown>;
    expect(data["schema_version"]).toBe("hub-letters.v1");
    expect(data["letters"]).toEqual([]);
  });
});
