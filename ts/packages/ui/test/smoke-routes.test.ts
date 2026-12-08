// 冒烟路由的进程内端到端：真服务路由 + 真执行器 + fake-smoke-kernel，不联网、不调模型。
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type App } from "../src/app.ts";
import { EventHub, eventRoutes } from "../src/events.ts";
import { jobRoutes } from "../src/jobroutes.ts";
import { JobTable } from "../src/jobs.ts";
import { KernelRunner } from "../src/kernel.ts";
import { SMOKE_PREVIEW_ARGV, SMOKE_RUN_ARGV, smokeRoutes } from "../src/smokeroutes.ts";
import { TS_ROOT } from "./harness.ts";
import { type ReportLine, readReport } from "./support.ts";

const FAKE = join(TS_ROOT, "packages", "ui", "test", "fake-smoke-kernel.mjs");
const VARS = ["FAKE_KERNEL_REPORT", "FAKE_SMOKE_GATE", "FAKE_SMOKE_SILENT", "FAKE_SMOKE_EXIT", "FAKE_SMOKE_STDOUT", "FAKE_SMOKE_STDERR"];
const PARAMS = { provider: "demo-provider", model: "demo-model", thinking: "high", timeout: 300 };
const JOB_KEYS = ["id", "kind", "state", "reason", "created_ms", "started_ms", "finished_ms", "envelope"];
const ENVELOPE_KEYS = ["ok", "exit_code", "data", "output", "messages", "command", "elapsed_ms"];
const PREVIEW_KEYS = ["schema_version", "dry_run", "provider", "model", "thinking", "timeout", "steps", "credential_env", "max_seconds", "notice"];
const RESULT_KEYS = ["schema_version", "dry_run", "provider", "model", "thinking", "timeout", "pi_version", "ok", "exit_code", "wall_seconds", "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "steps", "workspace"];
const terminalStates = new Set(["succeeded", "failed", "cancelled", "timed_out"]);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Started { app: App; runner: KernelRunner; hub: EventHub; jobs: JobTable; dir: string; report: string; cookie: string; post(path: string, body: unknown): Promise<Response>; get(path: string): Promise<Response>; postRaw(path: string, body: string): Promise<Response> }
async function start(overrides: { timeouts?: Readonly<Record<string, number>>; maxConcurrent?: number; maxQueue?: number } = {}): Promise<Started> {
  const dir = mkdtempSync(join(tmpdir(), "themis-smoke-"));
  const report = join(dir, "report.jsonl");
  writeFileSync(report, "");
  process.env["FAKE_KERNEL_REPORT"] = report;
  const runner = new KernelRunner({ repo: TS_ROOT, commandPrefix: [process.execPath, FAKE], ...(overrides.maxConcurrent === undefined ? {} : { maxConcurrent: overrides.maxConcurrent }), ...(overrides.maxQueue === undefined ? {} : { maxQueue: overrides.maxQueue }) });
  const hub = new EventHub({ repo: TS_ROOT, runner });
  const jobs = new JobTable();
  const timeouts = overrides.timeouts ?? {};
  const app = createApp({ port: 1, assets: dir, controlToken: "t".repeat(43), extraRoutes: [...eventRoutes(hub), ...jobRoutes(runner, jobs, timeouts), ...smokeRoutes(runner, jobs, timeouts)] });
  const boot = await app.fetch(new Request("http://127.0.0.1:1/bootstrap/" + (app.issueBootstrap()), { headers: { host: "127.0.0.1:1" } }));
  const cookie = boot.headers.get("set-cookie")?.split(";")[0] ?? "";
  const headers = { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" };
  return {
    app, runner, hub, jobs, dir, report, cookie,
    post: (path, body) => app.fetch(new Request(`http://127.0.0.1:1${path}`, { method: "POST", headers, body: JSON.stringify(body) })),
    postRaw: (path, body) => app.fetch(new Request(`http://127.0.0.1:1${path}`, { method: "POST", headers, body })),
    get: (path) => app.fetch(new Request(`http://127.0.0.1:1${path}`, { headers: { host: "127.0.0.1:1", cookie } })),
  };
}
let started: Started | null = null;
beforeEach(() => { for (const name of VARS) delete process.env[name]; });
afterEach(async () => {
  for (const name of VARS) delete process.env[name];
  await started?.runner.shutdown();
  started?.hub.close();
  if (started !== null) rmSync(started.dir, { recursive: true, force: true });
  started = null;
});
function begins(): ReportLine[] { return readReport((started as Started).report).filter((line) => line.event === "begin"); }
async function body(response: Response): Promise<Record<string, unknown>> { return await response.json() as Record<string, unknown>; }
async function waitTerminal(id: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 15000;
  for (;;) {
    const response = await (started as Started).get(`/api/v1/jobs/${id}`);
    expect(response.status).toBe(200);
    const job = await body(response);
    if (terminalStates.has(String(job.state))) return job;
    if (Date.now() > deadline) throw new Error("作业未到终态");
    await sleep(25);
  }
}

describe("smoke 路由", () => {
  it("预览与真跑 argv 逐字等于登记表，真跑不带 dry-run", async () => {
    started = await start();
    expect(SMOKE_PREVIEW_ARGV).toEqual(["smoke", "--provider=demo-provider", "--model=demo-model", "--thinking=high", "--timeout=300", "--dry-run", "--json"]);
    expect(SMOKE_RUN_ARGV).toEqual(["smoke", "--provider=demo-provider", "--model=demo-model", "--thinking=high", "--timeout=300", "--json"]);
    const preview = await started.post("/api/v1/smoke/preview", PARAMS);
    expect(preview.status).toBe(200);
    const created = await body(await started.post("/api/v1/smoke/jobs", PARAMS));
    await waitTerminal(String(created.id));
    expect(begins().map((line) => line.argv)).toEqual([SMOKE_PREVIEW_ARGV, SMOKE_RUN_ARGV]);
    expect(begins()[1]?.argv).not.toContain("--dry-run");
  });

  it("七类 400 固定提示、不回显、不起子进程不建作业（两条路由）", async () => {
    started = await start();
    const invalid: [unknown, string][] = [
      [[], "请求体必须是 JSON 对象"], ["text", "请求体必须是 JSON 对象"], [5, "请求体必须是 JSON 对象"], [null, "请求体必须是 JSON 对象"],
      [{ ...PARAMS, extra: "秘密值" }, "请求体含有未知键"],
      [{ provider: "p", model: "m", thinking: "high" }, "请求体缺少必填键"],
      [{ ...PARAMS, provider: " bad" }, "provider 不合法"],
      [{ ...PARAMS, model: " bad" }, "model 不合法"],
      [{ ...PARAMS, thinking: "extreme" }, "thinking 不合法"],
      ...[0, -1, 1.5, "300", true, null].map((timeout): [unknown, string] => [{ ...PARAMS, timeout }, "timeout 不合法"]),
    ];
    for (const path of ["/api/v1/smoke/preview", "/api/v1/smoke/jobs"]) {
      for (const [input, message] of invalid) {
        const response = await started.post(path, input);
        expect(response.status, `${path} ${JSON.stringify(input)}`).toBe(400);
        const text = JSON.stringify(await body(response));
        expect(text).toContain(message);
        expect(text).not.toContain("秘密值");
      }
    }
    expect(begins()).toEqual([]);
    expect(started.jobs.size).toBe(0);
    expect((await started.post("/api/v1/smoke/preview", PARAMS)).status).toBe(200);
    expect(begins()).toHaveLength(1);
  });

  it("预览十字段与键序、credential_env 与 notice，多出的键被投影拦下", async () => {
    started = await start();
    const response = await started.post("/api/v1/smoke/preview", PARAMS);
    const envelope = await body(response);
    expect(Object.keys(envelope)).toEqual(ENVELOPE_KEYS);
    expect(envelope.ok).toBe(true);
    const data = envelope.data as Record<string, unknown>;
    expect(Object.keys(data)).toEqual(PREVIEW_KEYS);
    expect(data.credential_env).toEqual(["DEMO_API_KEY"]);
    expect(data.notice).toBe("会联网、会花钱，最长 600 秒");
    expect(data).not.toHaveProperty("extra");
  });

  it("预览内核退出非 0 时即使有 JSON 也回 ok=false、data=null，并保留 ERROR/WARN 原文", async () => {
    started = await start();
    process.env["FAKE_SMOKE_EXIT"] = "1";
    process.env["FAKE_SMOKE_STDERR"] = "WARN: 预览警告原文\nERROR: 预览失败原文\n普通行不透出";
    const response = await started.post("/api/v1/smoke/preview", PARAMS);
    expect(response.status).toBe(200);
    const envelope = await body(response);
    expect(envelope.ok).toBe(false);
    expect(envelope.exit_code).toBe(1);
    expect(envelope.data).toBeNull();
    expect(envelope.messages).toEqual(["WARN: 预览警告原文", "ERROR: 预览失败原文"]);
  });

  it("真跑 201 八键；退出 1 时 failed/exit，data 仍是十六键 smoke.v1", async () => {
    started = await start();
    process.env["FAKE_SMOKE_EXIT"] = "1";
    const created = await body(await started.post("/api/v1/smoke/jobs", PARAMS));
    expect(Object.keys(created)).toEqual(JOB_KEYS);
    expect(created.kind).toBe("smoke");
    const job = await waitTerminal(String(created.id));
    expect(job.state).toBe("failed");
    expect(job.reason).toBe("exit");
    const envelope = job.envelope as Record<string, unknown>;
    expect(Object.keys(envelope)).toEqual(ENVELOPE_KEYS);
    expect(Object.keys(envelope.data as object)).toEqual(RESULT_KEYS);
    expect(envelope.data).not.toHaveProperty("extra");
  });

  it("workspace 遮掉、大整数 token 放行、exit_code 只收 0/1、reasons 原文保留", async () => {
    started = await start();
    const created = await body(await started.post("/api/v1/smoke/jobs", PARAMS));
    let data = (await waitTerminal(String(created.id))).envelope as Record<string, unknown>;
    let result = data.data as Record<string, unknown>;
    expect(result.workspace).toBe("<redacted>");
    expect(result.prompt_tokens).toBe(12345678901234567000);
    expect(result.cache_read_tokens).toBe(0);
    expect(result.output_tokens).toBe(7);
    expect(result.exit_code).toBe(0);
    expect((result.steps as Record<string, unknown>[])[1]?.reasons).toEqual(["认证失败：原始原因，不翻译", "第二行原因"]);
    process.env["FAKE_SMOKE_STDOUT"] = JSON.stringify({ ...result, exit_code: 2 });
    const second = await body(await started.post("/api/v1/smoke/jobs", PARAMS));
    data = (await waitTerminal(String(second.id))).envelope as Record<string, unknown>;
    result = data.data as Record<string, unknown>;
    expect(result.exit_code).toBe("<redacted>");
  });

  it("第二个 smoke 409；取消 cancelled；服务侧时限 timed_out", async () => {
    started = await start({ timeouts: { "job.smoke": 0.2 } });
    process.env["FAKE_SMOKE_GATE"] = join(started.dir, "gate");
    const created = await body(await started.post("/api/v1/smoke/jobs", PARAMS));
    const conflict = await started.post("/api/v1/smoke/jobs", PARAMS);
    expect(conflict.status).toBe(409);
    expect(JSON.stringify(await body(conflict))).toContain("已经有一个冒烟在跑");
    const cancelled = await body(await started.post(`/api/v1/jobs/${String(created.id)}/cancel`, {}));
    expect(cancelled.state).toBe("cancelled");
    expect((await waitTerminal(String(created.id))).state).toBe("cancelled");
    const second = await body(await started.post("/api/v1/smoke/jobs", PARAMS));
    expect((await waitTerminal(String(second.id))).state).toBe("timed_out");
  });

  it("执行器收不了与表满都 503 + Retry-After: 2，不建作业", async () => {
    started = await start({ maxConcurrent: 1, maxQueue: 0 });
    process.env["FAKE_SMOKE_GATE"] = join(started.dir, "gate");
    const first = await body(await started.post("/api/v1/smoke/jobs", PARAMS));
    const deadline = Date.now() + 5000;
    while (begins().length === 0 && Date.now() < deadline) await sleep(20);
    expect(started.runner.canAccept()).toBe(false);
    const busy = await started.post("/api/v1/smoke/preview", PARAMS);
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("2");
    await started.post(`/api/v1/jobs/${String(first.id)}/cancel`, {});
    writeFileSync(join(started.dir, "gate"), "");
    for (let i = 0; i < 100; i += 1) started.jobs.create("doctor", ["config", "doctor"], 1, Date.now());
    const full = await started.post("/api/v1/smoke/jobs", PARAMS);
    expect(full.status).toBe(503);
    expect(full.headers.get("retry-after")).toBe("2");
    expect(JSON.stringify(await body(full))).toContain("作业表已满，请稍后重试");
  });
});
