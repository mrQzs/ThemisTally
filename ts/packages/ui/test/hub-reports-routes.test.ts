import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { argvsOf, envelopeOf, readReport, startApp, type StartedApp } from "./support.ts";

let started: StartedApp | null = null;
beforeEach(() => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_STDERR"];
  delete process.env["FAKE_KERNEL_SLEEP_MS"];
});
afterEach(async () => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_STDERR"];
  delete process.env["FAKE_KERNEL_SLEEP_MS"];
  await started?.dispose();
  started = null;
});
function valid(): Record<string, unknown> {
  const stage = {
    stage: "T072-6-gate-post", worker: "gate-sonnet", exists: true,
    report: { text: "报告正文 token=abcdefghijklmnopqrstuvwxyz", bytes: 40, truncated: false },
    report_history: 2, state: { text: "done", bytes: 4, truncated: false },
    files: [{ name: "result.json", bytes: 42, modified_at: "2026-12-01T03:00:00Z" }],
    evidence: [{ path: "gate/result.json", bytes: 42, modified_at: "2026-12-01T03:00:00Z" }],
    mutation: { record: "evidence/T072-6-gate-post/mutations.json", caught: 1, missed: null, skipped: 0, error: 0, results: [{ id: "m1", name: "基线", status: "caught" }] },
  };
  return {
    schema_version: "hub-reports.v1", task: "T072", slug: "materials", extra: "drop",
    oracles: [{ ref: "refs/themis/oracle/base/v1", version: 1, commit: "a".repeat(40), committed_at: null, gate_file: "tests/test_gate_base.py", extra: 1 }],
    coordinator: { ...stage, stage: "T072", extra: 2 }, stages: [{ ...stage, extra: 3 }],
  };
}

describe("GET /api/v1/hub/reports 替身用例", () => {
  it("两类 argv、command 与 begin 事件逐字相等", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(valid());
    for (const [query, argv] of [
      ["task=T072", ["config", "hub", "reports", "--task=T072", "--json"]],
      ["task=T072&stage=T072-6-gate-post", ["config", "hub", "reports", "--task=T072", "--stage=T072-6-gate-post", "--json"]],
    ] as const) {
      const body = await envelopeOf(await started.get(`/api/v1/hub/reports?${query}`));
      expect(body["command"]).toEqual(argv);
      expect(readReport(started.report).filter((line) => line.event === "begin").at(-1)?.argv).toEqual(argv);
    }
  });

  it("三类 400 在起子进程之前返回固定消息", async () => {
    started = await startApp();
    const cases: [string, string][] = [
      ["/api/v1/hub/reports", "ERROR: 任务号不合法"],
      ["/api/v1/hub/reports?", "ERROR: 任务号不合法"],
      ["/api/v1/hub/reports?task=", "ERROR: 任务号不合法"],
      ["/api/v1/hub/reports?task=T72", "ERROR: 任务号不合法"],
      ["/api/v1/hub/reports?task=T072-6-gate-post", "ERROR: 任务号不合法"],
      ["/api/v1/hub/reports?task=T072%20", "ERROR: 任务号不合法"],
      ["/api/v1/hub/reports?task=T072&task=T073", "ERROR: 任务号不合法"],
      ["/api/v1/hub/reports?task=T072&stage=T072-6-gate-post&stage=T072-6-gate-post", "ERROR: 阶段不合法"],
      ["/api/v1/hub/reports?task=T072&stage=T073-6-gate-post", "ERROR: 阶段不合法"],
      ["/api/v1/hub/reports?task=T072&stage=T072-8-unknown", "ERROR: 阶段不合法"],
      ["/api/v1/hub/reports?task=T072&stage=", "ERROR: 阶段不合法"],
      ["/api/v1/hub/reports?task=T072&x=1", "ERROR: 参数不合格（只接受 task 与 stage）"],
    ];
    for (const [path, message] of cases) {
      const response = await started.get(path);
      expect(response.status, path).toBe(400);
      expect((await envelopeOf(response))["messages"], path).toEqual([message]);
    }
    expect(argvsOf(started.report)).toEqual([]);
  });

  it("没有会话回 401", async () => {
    started = await startApp();
    expect((await started.getAnon("/api/v1/hub/reports?task=T072")).status).toBe(401);
  });

  it("投影拦下额外键、缺键不补；报告正文只遮像凭据的片段", async () => {
    started = await startApp();
    const data = valid();
    delete ((data["stages"] as Record<string, unknown>[])[0]!["state"] as Record<string, unknown>)["text"];
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(data);
    const shown = (await envelopeOf(await started.get("/api/v1/hub/reports?task=T072")))["data"] as Record<string, unknown>;
    expect(shown["extra"]).toBeUndefined();
    expect((shown["oracles"] as Record<string, unknown>[])[0]!["extra"]).toBeUndefined();
    expect((shown["stages"] as Record<string, unknown>[])[0]!["extra"]).toBeUndefined();
    expect((shown["stages"] as Record<string, unknown>[])[0]!["state"]).toEqual({ bytes: 4, truncated: false });
    const report = (shown["stages"] as Record<string, unknown>[])[0]!["report"] as Record<string, unknown>;
    expect(report["text"]).toContain("报告正文");
    expect(report["text"]).toContain("<redacted>");
  });

  it("越界值只遮对应叶子", async () => {
    started = await startApp();
    const data = valid();
    const stage = (data["stages"] as Record<string, unknown>[])[0]!;
    Object.assign(stage, { exists: "yes", report_history: -1 });
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(data);
    const shown = ((await envelopeOf(await started.get("/api/v1/hub/reports?task=T072")))["data"] as Record<string, unknown>)["stages"] as Record<string, unknown>[];
    expect(shown[0]!["exists"]).toBe("<redacted>");
    expect(shown[0]!["report_history"]).toBe("<redacted>");
    expect(shown[0]!["worker"]).toBe("gate-sonnet");
  });

  it("退出 2 回 404 且保留内核消息；坏 JSON 零退出回 500", async () => {
    started = await startApp();
    const message = "信箱里没有主任务 T094 的目录（tasks/T094 与它的九个阶段都不在）";
    process.env["FAKE_KERNEL_EXIT"] = "2";
    process.env["FAKE_KERNEL_STDERR"] = `ERROR: ${message}\n`;
    const missing = await started.get("/api/v1/hub/reports?task=T094");
    expect(missing.status).toBe(404);
    const body = await envelopeOf(missing);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(2);
    expect(body["messages"]).toEqual([`ERROR: ${message}`]);
    process.env["FAKE_KERNEL_EXIT"] = "0";
    process.env["FAKE_KERNEL_JSON"] = "not-json";
    const bad = await started.get("/api/v1/hub/reports?task=T072");
    expect(bad.status).toBe(500);
    expect((await envelopeOf(bad))["messages"]).toEqual(["ERROR: 内核输出不是合法的 JSON"]);
  });

  it("其它非零退出照既有映射，超时回 504", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_EXIT"] = "3";
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(valid());
    let response = await started.get("/api/v1/hub/reports?task=T072");
    expect(response.status).toBe(200);
    let body = await envelopeOf(response);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBe(3);
    expect(body["data"]).not.toBeNull();
    process.env["FAKE_KERNEL_JSON"] = "not-json";
    body = await envelopeOf(await started.get("/api/v1/hub/reports?task=T072"));
    expect(body["data"]).toBeNull();
    await started.dispose();
    started = await startApp({ timeouts: { "api.hub.reports.get": 1 } });
    process.env["FAKE_KERNEL_SLEEP_MS"] = "8000";
    response = await started.get("/api/v1/hub/reports?task=T072");
    expect(response.status).toBe(504);
  });
});
