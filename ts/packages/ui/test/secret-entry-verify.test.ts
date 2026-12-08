// 「存完验证一次」的请求体、argv 与白名单投影：自建 app，子进程走既有内核替身，不联网。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type App } from "../src/app.ts";
import { jobView, JobTable } from "../src/jobs.ts";
import { KernelRunner } from "../src/kernel.ts";
import { SECRET_ENTRY_ARGV, SECRET_ENTRY_VERIFY_ARGV, SECRET_ENTRY_VERIFY_TEXT_MAX, secretEntryRoutes } from "../src/secretentry.ts";
import { TS_ROOT } from "./harness.ts";
import { type ReportLine, readReport } from "./support.ts";

const FAKE = join(TS_ROOT, "packages", "ui", "test", "fixtures", "fake-secret-kernel.mjs");
const NAME = "THEMIS_UI_TEST_VERIFY";
const SIX = ["config", "secret", "set", NAME, "--no-browser", "--timeout=600"];
const SEVEN = [...SIX, "--verify"];
const TERMINAL = new Set(["succeeded", "failed", "cancelled", "timed_out"]);
const FAKE_VARS = ["FAKE_SECRET_URL", "FAKE_SECRET_GATE", "FAKE_SECRET_CHECK_GATE", "FAKE_SECRET_SILENT", "FAKE_SECRET_STDOUT", "FAKE_KERNEL_EXIT", "FAKE_KERNEL_PIDFILE"];

interface SecretApp {
  readonly app: App;
  readonly runner: KernelRunner;
  readonly jobs: JobTable;
  readonly report: string;
  readonly dir: string;
  post(body: string, name?: string): Promise<Response>;
  dispose(): Promise<void>;
}

async function startApp(): Promise<SecretApp> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-secret-verify-"));
  const report = join(dir, "report.jsonl");
  process.env["FAKE_KERNEL_REPORT"] = report;
  const runner = new KernelRunner({ repo: TS_ROOT, commandPrefix: [process.execPath, FAKE] });
  const jobs = new JobTable();
  const app = createApp({
    port: 1,
    assets: dir,
    controlToken: "t".repeat(43),
    extraRoutes: [...secretEntryRoutes(runner, jobs)],
  });
  const nonce = app.issueBootstrap();
  const booted = await app.fetch(new Request(`http://127.0.0.1:1/bootstrap/${nonce}`, { headers: { host: "127.0.0.1:1" } }));
  const cookie = booted.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    app, runner, jobs, report, dir,
    post: (body, name = NAME) => app.fetch(new Request(`http://127.0.0.1:1/api/v1/secrets/${name}/entry`, {
      method: "POST",
      headers: { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" },
      body,
    })),
    dispose: async () => {
      delete process.env["FAKE_KERNEL_REPORT"];
      await runner.shutdown();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

let started: SecretApp | null = null;
beforeEach(() => { for (const key of FAKE_VARS) delete process.env[key]; });
afterEach(async () => {
  for (const key of FAKE_VARS) delete process.env[key];
  await started?.dispose();
  started = null;
});

function begins(report: string): ReportLine[] {
  return readReport(report).filter((line) => line.event === "begin");
}

async function waitTerminal(jobs: JobTable, id: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const record = jobs.get(id);
    if (record !== null && TERMINAL.has(record.state)) return jobView(record) as Record<string, unknown>;
    if (Date.now() > deadline) throw new Error(`作业没到终态：${record?.state}`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

async function entry(body: string): Promise<{ status: number; argv: readonly string[]; job: Record<string, unknown> }> {
  const app = started as SecretApp;
  const before = begins(app.report).length;
  const response = await app.post(body);
  const reply = await response.json() as Record<string, unknown>;
  if (response.status !== 201) return { status: response.status, argv: [], job: reply };
  const jobId = String((reply["job"] as Record<string, unknown>)["id"]);
  return { status: response.status, argv: begins(app.report)[before]?.argv ?? [], job: await waitTerminal(app.jobs, jobId) };
}

function setOf(job: Record<string, unknown>): Record<string, unknown> {
  return ((job["envelope"] as Record<string, unknown>)["data"] as Record<string, unknown>)["set"] as Record<string, unknown>;
}

function commandOf(job: Record<string, unknown>): string[] {
  return (job["envelope"] as Record<string, unknown>)["command"] as string[];
}

async function rejectBody(body: string, message: string, name = NAME): Promise<void> {
  const app = started as SecretApp;
  const response = await app.post(body, name);
  expect(response.status).toBe(400);
  expect((await response.json() as Record<string, unknown>)["messages"]).toEqual([`ERROR: ${message}`]);
  expect(begins(app.report)).toEqual([]);
  expect(app.jobs.size).toBe(0);
}

describe("verify 请求体与 argv", () => {
  it("登记表逐字：六项不变、七项末尾 --verify、说明上限 500；实际 argv 分别对照", async () => {
    expect(SECRET_ENTRY_ARGV).toEqual(["config", "secret", "set", "EXAMPLE_KEY", "--no-browser", "--timeout=600"]);
    expect(SECRET_ENTRY_VERIFY_ARGV).toEqual([...SECRET_ENTRY_ARGV, "--verify"]);
    expect(SECRET_ENTRY_VERIFY_TEXT_MAX).toBe(500);
    started = await startApp();
    const plain = await entry("{}");
    expect(plain.status).toBe(201);
    expect(plain.argv).toEqual(SIX);
    expect(commandOf(plain.job)).toEqual(SIX);
    const verified = await entry('{"verify":true}');
    expect(verified.status).toBe(201);
    expect(verified.argv).toEqual(SEVEN);
    expect(verified.argv).toEqual([...SECRET_ENTRY_VERIFY_ARGV.slice(0, 3), NAME, ...SECRET_ENTRY_VERIFY_ARGV.slice(4)]);
    expect(commandOf(verified.job)).toEqual(SEVEN);
  });

  it("{verify:false} 与 {} 的 argv、command 和 data.set 完全相同", async () => {
    started = await startApp();
    const plain = await entry("{}");
    const noVerify = await entry('{"verify":false}');
    expect(noVerify.status).toBe(201);
    expect(noVerify.argv).toEqual(plain.argv);
    expect(commandOf(noVerify.job)).toEqual(commandOf(plain.job));
    expect(setOf(noVerify.job)).toEqual(setOf(plain.job));
  });

  it("verify 的非布尔值都回固定 400，且不起子进程、不建作业", async () => {
    started = await startApp();
    for (const value of ['"yes"', "1", "null", "{}", "[]"]) {
      await rejectBody(`{"verify":${value}}`, "verify 必须是布尔值");
    }
  });

  it("未知键优先于 verify 类型：name 与 verify 加 x 都回未知键，不起子进程", async () => {
    started = await startApp();
    await rejectBody('{"name":"X"}', "请求体含有未知键");
    await rejectBody('{"verify":true,"x":1}', "请求体含有未知键");
    await rejectBody('{"verify":"yes","x":1}', "请求体含有未知键");
  });
});

describe("验证作业的 data.set 投影", () => {
  it("四种 stdout 的键集合与键序逐字核对，多余键丢掉", async () => {
    started = await startApp();
    const cases: Array<[Record<string, unknown>, string[]]> = [
      [{ verified: true, extra: "never-show" }, ["name", "stored", "backend", "verified"]],
      [{ verified: false, verify_error: "probe failed" }, ["name", "stored", "backend", "verified", "verify_error"]],
      [{ verified: null, verify_note: "没有探测" }, ["name", "stored", "backend", "verified", "verify_note"]],
      [{ verify_error: "e", verified: false, backend: "file", error: "timeout", stored: false, verify_note: "n", name: NAME },
        ["name", "stored", "backend", "error", "verified", "verify_note", "verify_error"]],
    ];
    for (const [fields, keys] of cases) {
      process.env["FAKE_SECRET_STDOUT"] = JSON.stringify({ name: NAME, stored: true, backend: "file", ...fields });
      const out = await entry('{"verify":true}');
      expect(out.status).toBe(201);
      expect(Object.keys(setOf(out.job))).toEqual(keys);
      for (const [key, value] of Object.entries(fields)) {
        if (key !== "extra") expect(setOf(out.job)[key]).toBe(value);
      }
      expect(JSON.stringify(out.job)).not.toContain("never-show");
    }
  });

  it("说明长度 500 留、501 丢、空串与非字符串丢；verified 非布尔/null 丢；UTF-16 长度", async () => {
    started = await startApp();
    const cases: Array<[Record<string, unknown>, string[]]> = [
      [{ verified: null, verify_note: "n".repeat(500), verify_error: "e".repeat(501) }, ["name", "stored", "backend", "verified", "verify_note"]],
      [{ verified: null, verify_note: "", verify_error: 5 }, ["name", "stored", "backend", "verified"]],
      [{ verified: "true", verify_note: "n" }, ["name", "stored", "backend", "verify_note"]],
      [{ verified: null, verify_note: "😀".repeat(250) }, ["name", "stored", "backend", "verified", "verify_note"]],
      [{ verified: null, verify_note: "😀".repeat(251) }, ["name", "stored", "backend", "verified"]],
    ];
    for (const [fields, keys] of cases) {
      process.env["FAKE_SECRET_STDOUT"] = JSON.stringify({ name: NAME, stored: true, backend: "file", ...fields });
      const out = await entry('{"verify":true}');
      expect(Object.keys(setOf(out.job))).toEqual(keys);
    }
    expect(SECRET_ENTRY_VERIFY_TEXT_MAX).toBe(500);
  });

  it("非验证作业即使 stdout 有验证键也一个都不放行", async () => {
    started = await startApp();
    process.env["FAKE_SECRET_STDOUT"] = JSON.stringify({ name: NAME, stored: true, backend: "file", verified: true, verify_note: "n", verify_error: "e" });
    const out = await entry("{}");
    expect(Object.keys(setOf(out.job))).toEqual(["name", "stored", "backend"]);
    for (const key of ["verified", "verify_note", "verify_error"]) expect(key in setOf(out.job)).toBe(false);
  });
});
