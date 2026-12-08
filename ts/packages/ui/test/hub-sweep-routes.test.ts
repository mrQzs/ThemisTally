// config hub sweep 的进程内替身用例：预览、确认号、执行 argv、退出码与操作终态。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type App } from "../src/app.ts";
import { KernelRunner } from "../src/kernel.ts";
import { writeRoutes } from "../src/writeroutes.ts";
import { ConfirmationTable } from "../src/confirmations.ts";
import { OperationTable } from "../src/operations.ts";
import { argvsOf, readReport } from "./support.ts";
import { TS_ROOT } from "./harness.ts";

const FAKE = join(TS_ROOT, "packages", "ui", "test", "fixtures", "fake-write-kernel.mjs");
const VARS = ["FAKE_WRITE_PREVIEW", "FAKE_WRITE_PLAN", "FAKE_KERNEL_EXIT"];
const CONFIRM_409 = "ERROR: 确认号无效、已过期或已用过：请重新预览";
const ARGV_409 = "ERROR: 确认号与这次请求的参数不符：请重新预览";

interface Started {
  app: App; runner: KernelRunner; confirmations: ConfirmationTable; operations: OperationTable; report: string;
  advance(ms: number): void;
  post(path: string, body: unknown): Promise<Response>;
  get(path: string): Promise<Response>;
  dispose(): Promise<void>;
}

async function start(): Promise<Started> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-sweep-"));
  const report = join(dir, "report.jsonl");
  process.env["FAKE_KERNEL_REPORT"] = report;
  const runner = new KernelRunner({ repo: TS_ROOT, commandPrefix: [process.execPath, FAKE] });
  let now = 1000;
  const confirmations = new ConfirmationTable({ now: () => now });
  const operations = new OperationTable();
  const app = createApp({ port: 1, assets: dir, controlToken: "t".repeat(43), extraRoutes: writeRoutes({ runner, confirmations, operations }) });
  const nonce = app.issueBootstrap();
  const boot = await app.fetch(new Request(`http://127.0.0.1:1/bootstrap/${nonce}`, { headers: { host: "127.0.0.1:1" } }));
  const cookie = boot.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    app, runner, confirmations, operations, report,
    advance: (ms) => { now += ms; },
    post: (path, body) => app.fetch(new Request(`http://127.0.0.1:1${path}`, { method: "POST", headers: { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" }, body: JSON.stringify(body) })),
    get: (path) => app.fetch(new Request(`http://127.0.0.1:1${path}`, { headers: { host: "127.0.0.1:1", cookie } })),
    dispose: async () => { delete process.env["FAKE_KERNEL_REPORT"]; await runner.shutdown(); rmSync(dir, { recursive: true, force: true }); },
  };
}

async function preview(s: Started): Promise<{ confirmation: string; token: string; body: Record<string, unknown> }> {
  const res = await s.post("/api/v1/preview", { action: "hub.sweep", args: {} });
  expect(res.status).toBe(200);
  const text = await res.text();
  const body = JSON.parse(text) as Record<string, unknown>;
  const data = body["data"] as Record<string, unknown>;
  const confirmation = data["confirmation"] as string;
  return { confirmation, token: s.confirmations.get(confirmation)?.state ?? "", body };
}

const messages = async (res: Response): Promise<unknown> => ((await res.json()) as Record<string, unknown>)["messages"];
let started: Started | null = null;
beforeEach(() => { for (const name of VARS) delete process.env[name]; });
afterEach(async () => { for (const name of VARS) delete process.env[name]; await started?.dispose(); started = null; });

describe("hub.sweep 预览与执行", () => {
  it("合法基线：43 位确认号、令牌不外泄、预览叶子原样", async () => {
    started = await start();
    const { confirmation, token, body } = await preview(started);
    expect(confirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(token).toMatch(/^v1;sweep=[0-9a-f]{64}$/u);
    expect(JSON.stringify(body)).not.toContain(token);
    const data = body["data"] as Record<string, unknown>;
    const inner = (data["preview"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    expect(inner["head"]).toBe("a".repeat(40));
    expect((inner["last"] as Record<string, unknown>)["head"]).toBe("b".repeat(40));
    expect(inner["running"]).toBe(false);
    expect(inner["pending"]).toBe(false);
  });

  it("执行 argv 逐项、--json 在令牌前且无 --yes；成功 200、data null、操作 succeeded", async () => {
    started = await start();
    const { confirmation, token } = await preview(started);
    const res = await started.post("/api/v1/hub/sweep", { confirmation });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["ok"]).toBe(true);
    expect(body["data"]).toBeNull();
    expect(body["output"]).toEqual(["已写入 execution = manual"]);
    const argv = readReport(started.report).find((line) => line.event === "begin" && line.argv.some((part) => part.startsWith("--expect-state=")))?.argv ?? [];
    expect(argv).toEqual(["config", "hub", "sweep", "--json", `--expect-state=${token}`]);
    const op = (await (await started.get(`/api/v1/operations/${confirmation}`)).json()) as Record<string, unknown>;
    expect(op["action"]).toBe("hub.sweep");
    expect(op["state"]).toBe("succeeded");
  });

  it("退出 4 → 409 且操作 stale", async () => {
    started = await start();
    const { confirmation } = await preview(started);
    process.env["FAKE_WRITE_PLAN"] = "stale";
    const res = await started.post("/api/v1/hub/sweep", { confirmation });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, unknown>)["exit_code"]).toBe(4);
    const op = (await (await started.get(`/api/v1/operations/${confirmation}`)).json()) as Record<string, unknown>;
    expect(op["state"]).toBe("stale");
  });

  it("退出 3 → 409、messages 内核原文、操作 failed/exit", async () => {
    started = await start();
    const { confirmation } = await preview(started);
    process.env["FAKE_WRITE_PLAN"] = "busy";
    const res = await started.post("/api/v1/hub/sweep", { confirmation });
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body["exit_code"]).toBe(3);
    expect(body["messages"]).toEqual(["ERROR: T086 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）"]);
    const op = (await (await started.get(`/api/v1/operations/${confirmation}`)).json()) as Record<string, unknown>;
    expect(op["state"]).toBe("failed");
    expect(op["reason"]).toBe("exit");
  });

  it("坏令牌 → 500「内核的预览不合格」、不发确认号", async () => {
    started = await start();
    process.env["FAKE_WRITE_PREVIEW"] = JSON.stringify({ dry_run: true, action: "hub.sweep", needs_yes: false, state: "v1;task=" + "a".repeat(64) });
    const res = await started.post("/api/v1/preview", { action: "hub.sweep", args: {} });
    expect(res.status).toBe(500);
    expect(await messages(res)).toEqual(["ERROR: 内核的预览不合格"]);
  });

  it("确认号缺失、过期、用第二次、换成别的 action 都回 409", async () => {
    started = await start();
    expect(await messages(await started.post("/api/v1/hub/sweep", {}))).toEqual([CONFIRM_409]);
    const expired = await preview(started);
    started.advance(60_001);
    expect(await messages(await started.post("/api/v1/hub/sweep", { confirmation: expired.confirmation }))).toEqual([CONFIRM_409]);
    const used = await preview(started);
    expect((await started.post("/api/v1/hub/sweep", { confirmation: used.confirmation })).status).toBe(200);
    expect(await messages(await started.post("/api/v1/hub/sweep", { confirmation: used.confirmation }))).toEqual([CONFIRM_409]);
    const other = await started.post("/api/v1/preview", { action: "role.set", args: { role: "execution", target: "manual" } });
    const otherBody = (await other.json()) as { data: { confirmation: string } };
    expect(await messages(await started.post("/api/v1/hub/sweep", { confirmation: otherBody.data.confirmation }))).toEqual([ARGV_409]);
  });

  it("未知键在起子进程前回 400", async () => {
    started = await start();
    const res = await started.post("/api/v1/preview", { action: "hub.sweep", args: { extra: 1 } });
    expect(res.status).toBe(400);
    expect(await messages(res)).toEqual(["ERROR: 参数含有未知键"]);
    expect(argvsOf(started.report)).toEqual([]);
  });
});
