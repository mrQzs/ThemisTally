// T086 片一的真内核端到端（桌面端 §5.3、D09）：起真的服务（Bun）与真内核（scripts/pi_dispatch.py），在带信箱夹具的 git
// 仓库上核对 hub.stop 的「预览 → 确认 → 落信」：预览字段、协调人收件箱多出这封 停止 信、.agent/audit/hub.jsonl 多一行
// （actor 是 user-ui）、预览后改主任务状态再确认 → 409 且收件箱与审计逐字节不变、已结项由内核拒收（退出 2 → 200 ok 假）。
// 夹具写在系统临时目录里，不写进仓库；正文只写普通文字，不放 JSON 也不放像凭据的文字。budget 的真内核用例见第 2 版。
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type RunningService, REPO_ROOT, header, request, startService } from "./harness.ts";

const PYTHON = process.env["THEMIS_PYTHON"] ?? "python";
const KERNEL = join(REPO_ROOT, "scripts", "pi_dispatch.py");
const OWNER = "站主";
const COORDINATOR = "womovie-c8";
const TASK = "T086";
const BODY = "这个主任务先停下来：等站主核对方向再开工。";
const CHARS = [...BODY].length;
/** 主任务的九个阶段后缀（scripts/kit_hub.py 的 STAGE_ORDER）：令牌的 task 一项要它们齐。 */
const STAGES = ["1-plan", "2-contract", "3-gate-pre", "3j-jev", "4-audit-pre", "5-exec", "6-gate-post", "6j-jev", "7-audit-post"];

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

/** 手搭一份信箱状态（ledger/state.json）：把 T086 登记成进行中的主任务（形状照 scripts/kit_hub.py 的 new_task_state）。 */
function writeState(status: string): void {
  const folder = join(repo, ".agent", "mailbox", "ledger");
  mkdirSync(folder, { recursive: true });
  const stages: Record<string, { status: string }> = {};
  for (const suffix of STAGES) stages[suffix] = { status: "idle" };
  writeFileSync(
    join(folder, "state.json"),
    `${JSON.stringify({
      tasks: {
        T086: {
          task: TASK, slug: "t086-desktop-hub-stop-budget", title: "hub stop 与 hub budget 的写路由", status,
          created_at: "2026-11-28T13:00:00Z", base_head: "a".repeat(40), contract_task: "t086-t086-desktop-hub-stop-budget",
          jev_enabled: false, stages, contract: {}, oracle: {}, audit_pre: { fails: 0 }, exec: {}, gate_post: {},
          jev: {}, audit_post: {}, workspaces: {}, notes: [], coordinator_rejections: 0,
        },
      },
    })}\n`,
    "utf8",
  );
}

function auditText(): string {
  try {
    return readFileSync(join(repo, ".agent", "audit", "hub.jsonl"), "utf8");
  } catch {
    return "absent";
  }
}

function auditLines(): Record<string, unknown>[] {
  const text = auditText();
  if (text === "absent") return [];
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** 协调人收件箱里所有的信（new/ 与 cur/ 都算），按文件名排序。 */
function coordinatorLetters(): string[] {
  const root = join(repo, ".agent", "mailbox", "inbox", COORDINATOR);
  const out: string[] = [];
  const walk = (folder: string): void => {
    let entries: string[] = [];
    try {
      entries = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of entries.sort()) {
      const path = join(folder, name);
      if (name.endsWith(".md")) out.push(readFileSync(path, "utf8"));
      else walk(path);
    }
  };
  walk(root);
  return out;
}

/** 收件箱目录与审计文件的快照（执行前后各读一次比字节；不存在记 "absent"）。 */
function snapshot(): string {
  return `coordinator=${JSON.stringify(coordinatorLetters())}\naudit=${JSON.stringify(auditText())}`;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-stop-budget-real-"));
  repo = join(dir, "repo");
  assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>hub-stop-budget-real</title>\n");
  makeRepo();
  writeState("active");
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

/** 预览一次 hub.stop，取回信封正文。 */
async function preview(): Promise<Record<string, unknown>> {
  const { body } = await post("/api/v1/preview", { action: "hub.stop", args: { task: TASK, text: BODY } });
  return body;
}

describe("hub.stop 真内核：预览 → 确认 → 落信（D09）", () => {
  it("预览字段（from/to/type/task_id/chars/sha256_12）、带确认号执行回 200、协调人收件箱多出这封 停止 信", async () => {
    await open();
    const previewBody = await preview();
    expect(previewBody["ok"]).toBe(true);
    const previewData = previewBody["data"] as Record<string, unknown>;
    const confirmation = previewData["confirmation"] as string;
    expect(confirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const pv = (previewData["preview"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    expect(pv["from"]).toBe(OWNER);
    expect(pv["to"]).toBe(COORDINATOR);
    expect(pv["type"]).toBe("停止");
    expect(pv["task_id"]).toBe(TASK);
    expect(pv["chars"]).toBe(CHARS);
    expect(pv["sha256_12"]).toMatch(/^[0-9a-f]{12}$/u);
    const previewText = JSON.stringify(previewBody);
    expect(previewText, "预览正文里搜不到正文原文").not.toContain(BODY);

    const execBody = await (await post(`/api/v1/hub/tasks/${TASK}/stop`, { text: BODY, confirmation })).body;
    expect(execBody["ok"]).toBe(true);
    expect(execBody["data"], "写命令的 data 恒为 null").toBeNull();
    const output = execBody["output"] as string[];
    const kernelJson = JSON.parse(output.join("\n")) as Record<string, unknown>;
    expect(typeof kernelJson["delivered"]).toBe("string");
    expect(typeof kernelJson["audit"]).toBe("string");

    // 协调人收件箱多出一封信：from 是站主、type 是停止、task-id 是 T086
    const letters = coordinatorLetters();
    expect(letters).toHaveLength(1);
    expect(letters[0]).toContain(`from: ${OWNER}`);
    expect(letters[0]).toContain("type: 停止");
    expect(letters[0]).toContain(`task-id: ${TASK}`);
  });
});

describe("hub.stop 真内核：审计（D09）", () => {
  it("审计多一行：有 chars 与 sha256（前 12 位与预览的 sha256_12 相同）、actor 是 user-ui、不含正文原文", async () => {
    await open();
    const previewBody = await preview();
    expect(previewBody["ok"]).toBe(true);
    const previewData = previewBody["data"] as Record<string, unknown>;
    const confirmation = previewData["confirmation"] as string;
    const pv = (previewData["preview"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    const execBody = await (await post(`/api/v1/hub/tasks/${TASK}/stop`, { text: BODY, confirmation })).body;
    expect(execBody["ok"]).toBe(true);
    const audit = auditLines();
    expect(audit).toHaveLength(1);
    const row = audit[0] as Record<string, unknown>;
    expect(row["chars"]).toBe(CHARS);
    expect(row["actor"]).toBe("user-ui");
    expect(String(row["sha256"])).toMatch(/^[0-9a-f]{64}$/u);
    expect(String(row["sha256"]).slice(0, 12)).toBe(pv["sha256_12"]);
    expect(auditText(), "审计里不含正文原文").not.toContain(BODY);
  });
});

describe("hub.stop 真内核：并发保护（D09）", () => {
  it("预览后改主任务状态再确认 → 409、exit_code 4、操作记 stale；收件箱与审计逐字节不变", async () => {
    await open();
    const previewBody = await preview();
    expect(previewBody["ok"]).toBe(true);
    const confirmation = (previewBody["data"] as Record<string, unknown>)["confirmation"] as string;
    const before = snapshot();
    writeState("blocked"); // 改主任务状态：令牌的 task 一项随之改变
    const exec = await post(`/api/v1/hub/tasks/${TASK}/stop`, { text: BODY, confirmation });
    expect(exec.status).toBe(409);
    expect(exec.body["exit_code"]).toBe(4);
    const op = await get(`/api/v1/operations/${confirmation}`);
    expect(op["state"]).toBe("stale");
    expect(snapshot(), "收件箱目录与审计逐字节不变").toBe(before);
    expect(coordinatorLetters()).toHaveLength(0);
    expect(auditLines()).toHaveLength(0);
  });
});

describe("hub.stop 真内核：形状对但组合规则错由内核判（D09）", () => {
  it("已结项的主任务 → 预览 200、ok 为假、exit_code 是 2、messages 是内核原文（内含「已结项」），收件箱与审计不变", async () => {
    await open();
    writeState("done");
    const before = snapshot();
    const body = await preview();
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(2);
    const messages = body["messages"] as string[];
    expect(messages.length).toBeGreaterThan(0);
    expect(messages.join("\n")).toContain("已结项");
    expect((body["data"] as Record<string, unknown> | null), "不发确认号").toBeNull();
    expect(snapshot()).toBe(before);
  });
});
