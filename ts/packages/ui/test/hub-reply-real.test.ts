// T083 片一的真内核端到端（桌面端 §5.3、D09）：起真的服务（Bun）与真内核（scripts/pi_dispatch.py），在带信箱夹具的 git
// 仓库上核对 hub.reply 的「预览 → 确认 → 落信」：预览字段、协调人收件箱多出这封回复、.agent/audit/hub.jsonl（运行时才生成的
// 文件）多一行、预览后改主任务状态再确认 → 409 且收件箱与审计逐字节不变、形状对但组合规则错由内核判（退出 2 → 200 ok 假）。
// 夹具写在系统临时目录里，不写进仓库；正文只写普通文字，不放 JSON 也不放像凭据的文字。
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");
const OWNER = "站主";
const MSG = "20261127T120000000000Z-planner-opus-abcdef";
const BODY = "可以开工，范围别越界，细节写进仓库文件。";
const CHARS = [...BODY].length;

let dir = "";
let repo = "";
let assets = "";
let service: RunningService | null = null;
let cookie = "";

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

/** 往信箱里放一封信（文件名就是信件编号；头部照 kit_hub.render_letter 的六行，正文只写普通文字）。 */
function writeLetter(who: string, box: string, msgId: string, meta: Record<string, string>, body: string): void {
  const folder = join(repo, ".agent", "mailbox", "inbox", who, box);
  mkdirSync(folder, { recursive: true });
  const lines = ["---", `msg-id: ${msgId}`];
  for (const [key, value] of Object.entries(meta)) lines.push(`${key}: ${value}`);
  lines.push("---", ...body.split("\n"));
  writeFileSync(join(folder, `${msgId}.md`), `${lines.join("\n")}\n`, "utf8");
}

/** 手搭一份信箱状态（ledger/state.json）：把主任务登记进去，供令牌的 task 一段非 absent（并发保护一例用）。 */
function writeState(status: string): void {
  const folder = join(repo, ".agent", "mailbox", "ledger");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "state.json"), `${JSON.stringify({ tasks: { T083: { status, stages: {} } } })}\n`, "utf8");
}

function auditLines(): Record<string, unknown>[] {
  try {
    return readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  } catch {
    return [];
  }
}

function coordinatorLetters(): string[] {
  try {
    return readdirSync(join(repo, ".agent", "mailbox", "inbox", "womovie-c8", "new"))
      .filter((name) => name.endsWith(".md"))
      .sort()
      .map((name) => readFileSync(join(repo, ".agent", "mailbox", "inbox", "womovie-c8", "new", name), "utf8"));
  } catch {
    return [];
  }
}

/** 收件箱目录与审计文件的快照（执行前后各读一次比字节；不存在记 "absent"）。 */
function snapshot(): string {
  const audit = ((): string => {
    try {
      return readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8");
    } catch {
      return "absent";
    }
  })();
  return `coordinator=${JSON.stringify(coordinatorLetters())}\naudit=${JSON.stringify(audit)}`;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-reply-real-"));
  repo = join(dir, "repo");
  assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>hub-reply-real</title>\n");
  makeRepo();
  // 被回的信：站主收件箱 new/ 里的一封 planner-opus 提问，task-id 以 T083- 开头（满足内核「这封信是这个主任务的信」的判定）
  writeLetter(OWNER, "new", MSG, { from: "planner-opus", to: OWNER, "task-id": "T083-1-plan", "in-reply-to": "none", type: "提问" }, "规划报告写完了，请站主过目");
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

async function post(target: string, body: unknown): Promise<{ status: number; body: Record<string, unknown>; text: string }> {
  const res = await request((service as RunningService).port, "POST", target, [
    ["Cookie", cookie],
    ["Origin", `http://127.0.0.1:${(service as RunningService).port}`],
    ["X-Themis-UI", "1"],
    ["Content-Type", "application/json"],
  ], Buffer.from(JSON.stringify(body), "utf8"));
  const text = res.body.toString("utf8");
  return { status: res.status, body: JSON.parse(text) as Record<string, unknown>, text };
}

async function get(target: string): Promise<Record<string, unknown>> {
  const res = await request((service as RunningService).port, "GET", target, [["Cookie", cookie]]);
  expect(res.status).toBe(200);
  return JSON.parse(res.body.toString("utf8")) as Record<string, unknown>;
}

/** 预览一次 hub.reply，取回信封正文。 */
async function preview(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { body } = await post("/api/v1/preview", { action: "hub.reply", args });
  return body;
}

describe("hub.reply 真内核：预览 → 确认 → 落信与审计（D09）", () => {
  it("预览字段、协调人收件箱多出这封回复、审计多一行（有 chars/sha256、actor=user-ui、无正文原文）", async () => {
    await open();
    const previewBody = await preview({ task: "T083", reply_to: MSG, text: BODY });
    expect(previewBody["ok"]).toBe(true);
    const previewData = previewBody["data"] as Record<string, unknown>;
    const confirmation = previewData["confirmation"] as string;
    expect(confirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const pv = (previewData["preview"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    expect(pv["from"]).toBe("站主");
    expect(pv["to"]).toBe("womovie-c8");
    expect(pv["type"]).toBe("回复");
    expect(pv["task_id"]).toBe("T083");
    expect(pv["in_reply_to"]).toBe(MSG);
    expect(pv["rework"]).toBeNull();
    expect(pv["carry"]).toBeNull();
    expect(pv["chars"]).toBe(CHARS);
    expect(pv["sha256_12"]).toMatch(/^[0-9a-f]{12}$/u);
    const previewText = JSON.stringify(previewBody);
    expect(previewText, "预览正文里搜不到正文原文").not.toContain(BODY);

    const execBody = await (await post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: BODY, confirmation })).body;
    expect(execBody["ok"]).toBe(true);
    expect(execBody["data"], "写命令的 data 恒为 null").toBeNull();
    const output = execBody["output"] as string[];
    const kernelJson = JSON.parse(output.join("\n")) as Record<string, unknown>;
    expect(typeof kernelJson["delivered"]).toBe("string");
    expect(typeof kernelJson["audit"]).toBe("string");

    // 协调人收件箱多出一封信：in-reply-to 是被回的那封、from 是站主、type 是回复
    const letters = coordinatorLetters();
    expect(letters).toHaveLength(1);
    expect(letters[0]).toContain(`in-reply-to: ${MSG}`);
    expect(letters[0]).toContain("from: 站主");
    expect(letters[0]).toContain("type: 回复");

    // 审计多一行：有 chars 与 sha256（前 12 位与预览的 sha256_12 相同）、actor 是 user-ui、不含正文原文
    const audit = auditLines();
    expect(audit).toHaveLength(1);
    const row = audit[0] as Record<string, unknown>;
    expect(row["chars"]).toBe(CHARS);
    expect(row["actor"]).toBe("user-ui");
    expect(String(row["sha256"])).toMatch(/^[0-9a-f]{64}$/u);
    expect(String(row["sha256"]).slice(0, 12)).toBe(pv["sha256_12"]);
    const auditText = readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8");
    expect(auditText, "审计里不含正文原文").not.toContain(BODY);
  });
});

describe("hub.reply 真内核：并发保护（D09）", () => {
  it("预览后改主任务状态再确认 → 409、exit_code 4、操作记 stale；收件箱与审计逐字节不变", async () => {
    await open();
    writeState("active");
    const previewBody = await preview({ task: "T083", reply_to: MSG, text: BODY });
    expect(previewBody["ok"]).toBe(true);
    const confirmation = (previewBody["data"] as Record<string, unknown>)["confirmation"] as string;
    const before = snapshot();
    writeState("blocked"); // 改主任务状态：令牌的 task 一段随之改变
    const exec = await post(`/api/v1/hub/inbox/${MSG}/reply`, { task: "T083", text: BODY, confirmation });
    expect(exec.status).toBe(409);
    expect(exec.body["exit_code"]).toBe(4);
    const op = await get(`/api/v1/operations/${confirmation}`);
    expect(op["state"]).toBe("stale");
    expect(snapshot(), "收件箱目录与审计逐字节不变").toBe(before);
    expect(coordinatorLetters()).toHaveLength(0);
    expect(auditLines()).toHaveLength(0);
  });
});

describe("hub.reply 真内核：形状对但组合规则错由内核判（D09）", () => {
  it("正文按 JS trim 合格、按 Python strip 超 2000 字 → 内核退出 2 → 200 ok 假、messages 是内核原文、收件箱与审计不变", async () => {
    await open();
    const before = snapshot();
    // \ufeff 被 JS trim() 去掉（服务数成 2000 码点、放行），Python strip() 不去掉（内核数成 2001 字、拒收）
    const body = await preview({ task: "T083", reply_to: MSG, text: `\ufeff${"x".repeat(2000)}` });
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(2);
    const messages = body["messages"] as string[];
    expect(messages.length).toBeGreaterThan(0);
    expect(messages[0], "是内核原文，不是服务的「text 不合法」").not.toBe("ERROR: text 不合法");
    expect((body["data"] as Record<string, unknown> | null), "不发确认号").toBeNull();
    expect(snapshot()).toBe(before);
  });

  it("带 --decision 而主任务没登记 → 内核退出 2 → 200 ok 假、messages 是内核原文、收件箱与审计不变", async () => {
    await open();
    const before = snapshot();
    const body = await preview({ task: "T083", reply_to: MSG, text: BODY, decision: true });
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(2);
    const messages = body["messages"] as string[];
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.join("\n")).toContain("没有登记主任务");
    expect((body["data"] as Record<string, unknown> | null), "不发确认号").toBeNull();
    expect(snapshot()).toBe(before);
  });
});
