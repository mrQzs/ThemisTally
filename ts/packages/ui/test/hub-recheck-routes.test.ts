// config hub recheck 的进程内替身用例：预览、确认号、作业 argv、七种终态与并发保护。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type App } from "../src/app.ts";
import { KernelRunner } from "../src/kernel.ts";
import { writeRoutes } from "../src/writeroutes.ts";
import { hubRecheckRoutes, HUB_RECHECK_JOB_SECONDS } from "../src/hubrecheckroutes.ts";
import { jobRoutes } from "../src/jobroutes.ts";
import { JobTable, type JobRecord } from "../src/jobs.ts";
import { ConfirmationTable } from "../src/confirmations.ts";
import { OperationTable } from "../src/operations.ts";
import { argvsOf, readReport } from "./support.ts";
import { TS_ROOT } from "./harness.ts";

const FAKE = join(TS_ROOT, "packages", "ui", "test", "fixtures", "fake-write-kernel.mjs");
const VARS = ["FAKE_WRITE_PREVIEW", "FAKE_WRITE_PLAN", "FAKE_WRITE_GATE", "FAKE_KERNEL_EXIT"];
const CONFIRM_409 = "ERROR: 确认号无效、已过期或已用过：请重新预览";
const ARGV_409 = "ERROR: 确认号与这次请求的参数不符：请重新预览";
const BUSY_LINE = "ERROR: T097 的执行端正在办：等它交付再重新核验（这时确认会被拒绝，稍后再试）";
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

interface Started {
  app: App; runner: KernelRunner; confirmations: ConfirmationTable; jobs: JobTable; report: string;
  advance(ms: number): void;
  post(path: string, body: unknown): Promise<Response>;
  get(path: string): Promise<Response>;
  dispose(): Promise<void>;
}

async function start(timeouts: Readonly<Record<string, number>> = {}, maxConcurrent = 4, maxQueue = 16): Promise<Started> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-hub-recheck-"));
  const report = join(dir, "report.jsonl");
  process.env["FAKE_KERNEL_REPORT"] = report;
  const runner = new KernelRunner({ repo: TS_ROOT, commandPrefix: [process.execPath, FAKE], maxConcurrent, maxQueue });
  let now = 1000;
  const confirmations = new ConfirmationTable({ now: () => now });
  const jobs = new JobTable();
  const operations = new OperationTable();
  const state = { runner, confirmations, jobs };
  const app = createApp({ port: 1, assets: dir, controlToken: "t".repeat(43), extraRoutes: [...writeRoutes({ ...state, operations }), ...hubRecheckRoutes(state, timeouts), ...jobRoutes(runner, jobs, timeouts)] });
  const nonce = app.issueBootstrap();
  const boot = await app.fetch(new Request(`http://127.0.0.1:1/bootstrap/${nonce}`, { headers: { host: "127.0.0.1:1" } }));
  const cookie = boot.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    app, runner, confirmations, jobs, report,
    advance: (ms) => { now += ms; },
    post: (path, body) => app.fetch(new Request(`http://127.0.0.1:1${path}`, { method: "POST", headers: { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" }, body: JSON.stringify(body) })),
    get: (path) => app.fetch(new Request(`http://127.0.0.1:1${path}`, { headers: { host: "127.0.0.1:1", cookie } })),
    dispose: async () => { delete process.env["FAKE_KERNEL_REPORT"]; await runner.shutdown(); rmSync(dir, { recursive: true, force: true }); },
  };
}

async function preview(s: Started, task = "T097", attempt: string | undefined = "attempt-001"): Promise<{ confirmation: string; token: string; body: Record<string, unknown> }> {
  const args: Record<string, unknown> = { task };
  if (attempt !== undefined) args["attempt"] = attempt;
  const res = await s.post("/api/v1/preview", { action: "hub.recheck", args });
  expect(res.status).toBe(200);
  const body = (await res.json()) as Record<string, unknown>;
  const data = body["data"] as Record<string, unknown>;
  const confirmation = data["confirmation"] as string;
  return { confirmation, token: s.confirmations.get(confirmation)?.state ?? "", body };
}

async function createJob(s: Started, task = "T097", attempt: string | undefined = "attempt-001", confirmation?: string): Promise<Record<string, unknown>> {
  const token = confirmation ?? (await preview(s, task, attempt)).confirmation;
  const body: Record<string, unknown> = { confirmation: token };
  if (attempt !== undefined) body["attempt"] = attempt;
  const res = await s.post(`/api/v1/hub/tasks/${task}/recheck`, body);
  expect(res.status).toBe(201);
  return (await res.json()) as Record<string, unknown>;
}

async function terminal(s: Started, id: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 400; i += 1) {
    const res = await s.get(`/api/v1/jobs/${id}`);
    const job = (await res.json()) as Record<string, unknown>;
    if (["succeeded", "failed", "cancelled", "timed_out"].includes(String(job["state"]))) return job;
    await sleep(25);
  }
  throw new Error(`作业 ${id} 没有到终态`);
}

async function waitForBegin(s: Started): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (readReport(s.report).some((line) => line.event === "begin" && line.argv.includes("recheck"))) return;
    await sleep(25);
  }
  throw new Error("替身没有开始核验");
}

const messages = async (res: Response): Promise<unknown> => ((await res.json()) as Record<string, unknown>)["messages"];
const envelope = (job: Record<string, unknown>): Record<string, unknown> => job["envelope"] as Record<string, unknown>;
let started: Started | null = null;
beforeEach(() => { for (const name of VARS) delete process.env[name]; });
afterEach(async () => { for (const name of VARS) delete process.env[name]; await started?.dispose(); started = null; });

describe("hub.recheck 预览与作业", () => {
  it("合法基线：令牌形状与全部预览叶子原样放行", async () => {
    started = await start();
    const { token, body } = await preview(started);
    expect(token).toMatch(/^v1;task=[0-9a-f]{64};attempt=[0-9a-f]{64}$/u);
    expect(JSON.stringify(body)).not.toContain(token);
    const p = ((body["data"] as Record<string, unknown>)["preview"] as Record<string, unknown>)["preview"] as Record<string, unknown>;
    expect(p).toMatchObject({ task_id: "T097", attempt: "attempt-001", stage: "5-exec", interrupted: false, attempt_state: "failed", run_exit: 1, heavy_lane: true, lane_holder: null });
    expect(p["last_check"]).toEqual({ check_ok: false, check_exit: 1, status: "failed", scope_violations: 0 });
  });

  it("确认后回 201 八键、kind 与缺省时限正确，执行 argv 逐项", async () => {
    started = await start();
    expect(HUB_RECHECK_JOB_SECONDS).toBe(10800);
    process.env["FAKE_WRITE_PLAN"] = "check-fail";
    process.env["FAKE_KERNEL_EXIT"] = "0";
    const { confirmation, token } = await preview(started);
    const res = await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001", confirmation });
    expect(res.status).toBe(201);
    const job = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(job)).toEqual(["id", "kind", "state", "reason", "created_ms", "started_ms", "finished_ms", "envelope"]);
    expect(job["kind"]).toBe("hub-recheck");
    expect(started.jobs.get(String(job["id"]))?.timeoutSeconds).toBe(10800);
    await terminal(started, String(job["id"]));
    const argv = readReport(started.report).find((line) => line.event === "begin" && line.argv.some((part) => part.startsWith("--expect-state=")))?.argv ?? [];
    expect(argv).toEqual(["config", "hub", "recheck", "--task=T097", "--attempt=attempt-001", "--json", `--expect-state=${token}`]);
  });

  it("退出 0 → succeeded，data 是内核 JSON 的八个键", async () => {
    started = await start();
    process.env["FAKE_WRITE_PLAN"] = "check-fail";
    process.env["FAKE_KERNEL_EXIT"] = "0";
    const job = await terminal(started, String((await createJob(started))["id"]));
    expect(job["state"]).toBe("succeeded");
    expect(job["reason"]).toBeNull();
    expect(Object.keys(envelope(job)["data"] as Record<string, unknown>)).toEqual(["task_id", "attempt", "check_ok", "status", "check_exit", "scope_violations", "audit", "notes"]);
    expect((envelope(job)["data"] as Record<string, unknown>)["check_ok"]).toBe(true);
  });

  it("退出 1 → failed/exit，data 里 check_ok 为假", async () => {
    started = await start();
    process.env["FAKE_WRITE_PLAN"] = "check-fail";
    const job = await terminal(started, String((await createJob(started))["id"]));
    expect(job["state"]).toBe("failed");
    expect(job["reason"]).toBe("exit");
    expect(envelope(job)["exit_code"]).toBe(1);
    expect((envelope(job)["data"] as Record<string, unknown>)["check_ok"]).toBe(false);
  });

  it("退出 3 → failed/exit、exit_code 3、messages 内核原文", async () => {
    started = await start();
    process.env["FAKE_WRITE_PLAN"] = "recheck-busy";
    const job = await terminal(started, String((await createJob(started))["id"]));
    expect(job["state"]).toBe("failed");
    expect(job["reason"]).toBe("exit");
    expect(envelope(job)["exit_code"]).toBe(3);
    expect(envelope(job)["messages"]).toEqual([BUSY_LINE]);
    expect(envelope(job)["data"]).toBeNull();
  });

  it("超时 → timed_out", async () => {
    started = await start({ "job.hub-recheck": 0.05 });
    process.env["FAKE_WRITE_PLAN"] = "pause";
    process.env["FAKE_WRITE_GATE"] = join(tmpdir(), `never-created-timeout-${Date.now()}`);
    const job = await terminal(started, String((await createJob(started))["id"]));
    expect(job["state"]).toBe("timed_out");
  });

  it("取消 → cancelled", async () => {
    started = await start();
    process.env["FAKE_WRITE_PLAN"] = "pause";
    process.env["FAKE_WRITE_GATE"] = join(tmpdir(), `never-created-${Date.now()}`);
    const created = await createJob(started);
    await waitForBegin(started);
    const res = await started.post(`/api/v1/jobs/${String(created["id"])}/cancel`, {});
    expect(res.status).toBe(200);
    expect((await terminal(started, String(created["id"])))["state"]).toBe("cancelled");
  });

  it("同一主任务已有在跑作业回 409；别的主任务不受影响", async () => {
    started = await start();
    process.env["FAKE_WRITE_PLAN"] = "pause";
    process.env["FAKE_WRITE_GATE"] = join(tmpdir(), `never-created-${Date.now()}`);
    const first = await createJob(started);
    await waitForBegin(started);
    const p = await preview(started);
    const res = await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001", confirmation: p.confirmation });
    expect(res.status).toBe(409);
    expect(await messages(res)).toEqual(["ERROR: 这个主任务已经有一个重新核验在跑"]);
    expect((await createJob(started, "T098"))["kind"]).toBe("hub-recheck");
    expect(first["id"]).toBeDefined();
  });

  it("确认号缺失、过期、复用、路径 task 或 attempt 改变都回 409", async () => {
    started = await start();
    expect(await messages(await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001" }))).toEqual([CONFIRM_409]);
    const expired = await preview(started);
    started.advance(60_001);
    expect(await messages(await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001", confirmation: expired.confirmation }))).toEqual([CONFIRM_409]);
    const p = await preview(started);
    expect(await messages(await started.post("/api/v1/hub/tasks/T098/recheck", { attempt: "attempt-001", confirmation: p.confirmation }))).toEqual([ARGV_409]);
    expect(await messages(await started.post("/api/v1/hub/tasks/T097/recheck", { confirmation: p.confirmation }))).toEqual([ARGV_409]);
    process.env["FAKE_WRITE_PLAN"] = "check-fail";
    process.env["FAKE_KERNEL_EXIT"] = "0";
    await createJob(started, "T097", "attempt-001", p.confirmation);
    await new Promise<void>((resolve) => { setTimeout(resolve, 100); });
    expect(await messages(await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001", confirmation: p.confirmation }))).toEqual([CONFIRM_409]);
  });

  it("四类 400 不起子进程、不建作业", async () => {
    started = await start();
    expect(await messages(await started.post("/api/v1/hub/tasks/T097/recheck", null))).toEqual(["ERROR: 请求体必须是 JSON 对象"]);
    expect(await messages(await started.post("/api/v1/hub/tasks/t097/recheck", { attempt: "attempt-001", confirmation: "x".repeat(43) }))).toEqual(["ERROR: task 不合法"]);
    const unknown = await preview(started);
    expect(await messages(await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001", confirmation: unknown.confirmation, extra: 1 }))).toEqual(["ERROR: 请求体含有未知键"]);
    const p = await preview(started);
    expect(await messages(await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-01", confirmation: p.confirmation }))).toEqual(["ERROR: attempt 不合法"]);
    expect(started.jobs.size).toBe(0);
    expect(argvsOf(started.report)).toHaveLength(1);
  });

  it("canAccept 假与作业表满各回 503 带 Retry-After", async () => {
    started = await start();
    started.runner.canAccept = () => false;
    const p = await preview(started);
    const busy = await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001", confirmation: p.confirmation });
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("2");
    expect(await messages(busy)).toEqual(["ERROR: 服务繁忙，请稍后重试"]);
    started.runner.canAccept = () => true;
    for (let i = 0; i < 100; i += 1) expect(started.jobs.create("hub-recheck", [`--task=T${String(900 + i)}`], 10, i)).not.toBeNull();
    const full = await started.post("/api/v1/hub/tasks/T097/recheck", { attempt: "attempt-001", confirmation: p.confirmation });
    expect(full.status).toBe(503);
    expect(full.headers.get("retry-after")).toBe("2");
    expect(await messages(full)).toEqual(["ERROR: 作业表已满，请稍后重试"]);
  });
});
