import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { argvsOf, envelopeOf, readReport, startApp, type StartedApp } from "./support.ts";

let started: StartedApp | null = null;
beforeEach(() => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_SLEEP_MS"];
});
afterEach(async () => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_SLEEP_MS"];
  await started?.dispose();
  started = null;
});

function valid(): Record<string, unknown> {
  return {
    schema_version: "hub-turns.v1", task: "T072", truncated: false,
    turns: [{
      turn_id: "20261201T032917400634Z-8cb2", session_key: "T072-1-plan", agent: "planner-opus",
      started_at: "2026-12-01T03:29:17Z", finished_at: "2026-12-01T03:29:30Z", seconds: 12.5,
      exit_code: 0, output_ok: true, timed_out: false, violations: 0, deliver_refusals: null,
      cost_usd: 0.5, prompt_tokens: 1000, cache_read_tokens: 200, output_tokens: 300,
      adapter: "claude", model_requested: "claude-opus-5-5", models: ["claude-opus-5-5"],
      binding_profile: "quizs-minimax-high", effort_requested: "high", effort_mapped: "max",
      effort_effective: null, quizs_fallback: null,
    }],
    totals: { turns: 1, seconds: 12.5, cost_usd: 0.5, cost_turns: 1, exec_attempts: 1, exec_seconds: 100 },
  };
}

describe("GET /api/v1/hub/turns 替身用例", () => {
  it("两种 argv 与 command、begin 事件逐字相等", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(valid());
    for (const [query, argv] of [
      ["task=T072", ["config", "hub", "turns", "--task=T072", "--json"]],
      ["task=T072&last=20", ["config", "hub", "turns", "--task=T072", "--last=20", "--json"]],
    ] as const) {
      const body = await envelopeOf(await started.get(`/api/v1/hub/turns?${query}`));
      expect(body["command"]).toEqual(argv);
      expect(readReport(started.report).filter((line) => line.event === "begin").at(-1)?.argv).toEqual(argv);
    }
  });

  it("参数错误九类均 400、消息固定且不起子进程", async () => {
    started = await startApp();
    const cases: [string, string][] = [
      ["/api/v1/hub/turns", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?task=", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?task=T72", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?task=t072", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?task=T072-1-plan", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?task=T072%20", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?task=T072&task=T073", "ERROR: 任务号不合法"],
      ["/api/v1/hub/turns?task=T072&last=0", "ERROR: last 参数不合格（1 到 1000 的整数）"],
      ["/api/v1/hub/turns?task=T072&last=1001", "ERROR: last 参数不合格（1 到 1000 的整数）"],
      ["/api/v1/hub/turns?task=T072&last=abc", "ERROR: last 参数不合格（1 到 1000 的整数）"],
      ["/api/v1/hub/turns?task=T072&last=1.5", "ERROR: last 参数不合格（1 到 1000 的整数）"],
      ["/api/v1/hub/turns?task=T072&last=007", "ERROR: last 参数不合格（1 到 1000 的整数）"],
      ["/api/v1/hub/turns?task=T072&last=", "ERROR: last 参数不合格（1 到 1000 的整数）"],
      ["/api/v1/hub/turns?task=T072&last=1&last=2", "ERROR: last 参数不合格（1 到 1000 的整数）"],
      ["/api/v1/hub/turns?x=1", "ERROR: 参数不合格（只接受 task 与 last）"],
      ["/api/v1/hub/turns?task=T072&x=1", "ERROR: 参数不合格（只接受 task 与 last）"],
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
    expect((await started.getAnon("/api/v1/hub/turns?task=T072")).status).toBe(401);
  });

  it("投影拦下顶层、行内与 totals 的额外键，缺键不补", async () => {
    started = await startApp();
    const data = valid();
    data["extra"] = 1;
    (data["turns"] as Record<string, unknown>[])[0]!["extra"] = 2;
    (data["totals"] as Record<string, unknown>)["extra"] = 3;
    delete (data["turns"] as Record<string, unknown>[])[0]!["finished_at"];
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(data);
    const body = await envelopeOf(await started.get("/api/v1/hub/turns?task=T072"));
    const shown = body["data"] as Record<string, unknown>;
    expect(shown["extra"]).toBeUndefined();
    expect((shown["turns"] as Record<string, unknown>[])[0]!["extra"]).toBeUndefined();
    expect((shown["totals"] as Record<string, unknown>)["extra"]).toBeUndefined();
    expect((shown["turns"] as Record<string, unknown>[])[0]!["finished_at"]).toBeUndefined();
  });

  it("越界值逐叶遮，合法数字保留；怪名只遮 agent", async () => {
    started = await startApp();
    const data = valid();
    const row = (data["turns"] as Record<string, unknown>[])[0]!;
    Object.assign(row, { seconds: -1, exit_code: 1.5, output_ok: "yes", adapter: "codex", session_key: "sk-abcdefghijklmnopqrst", agent: "Bad_Agent" });
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(data);
    const body = await envelopeOf(await started.get("/api/v1/hub/turns?task=T072"));
    const shown = (body["data"] as Record<string, unknown>)["turns"] as Record<string, unknown>[];
    for (const key of ["seconds", "exit_code", "output_ok", "adapter", "session_key", "agent"]) expect(shown[0]?.[key], key).toBe("<redacted>");
    expect(shown[0]?.["cost_usd"]).toBe(0.5);
    expect(shown[0]?.["prompt_tokens"]).toBe(1000);
  });

  it("内核非零退出：合法 JSON 仍投影，非法 JSON 给 null；零退出非法 JSON 回 500", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_EXIT"] = "3";
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(valid());
    let body = await envelopeOf(await started.get("/api/v1/hub/turns?task=T072"));
    expect(body["exit_code"]).toBe(3);
    expect(body["ok"]).toBe(false);
    expect(body["data"]).toEqual(valid());
    process.env["FAKE_KERNEL_JSON"] = "not-json";
    body = await envelopeOf(await started.get("/api/v1/hub/turns?task=T072"));
    expect(body["data"]).toBeNull();
    process.env["FAKE_KERNEL_EXIT"] = "0";
    const response = await started.get("/api/v1/hub/turns?task=T072");
    expect(response.status).toBe(500);
    expect((await envelopeOf(response))["messages"]).toEqual(["ERROR: 内核输出不是合法的 JSON"]);
  });

  it("超时 504，ok=false、exit_code=null、messages 一行", async () => {
    started = await startApp({ timeouts: { "api.hub.turns.get": 1 } });
    process.env["FAKE_KERNEL_SLEEP_MS"] = "8000";
    const response = await started.get("/api/v1/hub/turns?task=T072");
    expect(response.status).toBe(504);
    const body = await envelopeOf(response);
    expect(body["ok"]).toBe(false);
    expect(body["exit_code"]).toBeNull();
    expect(body["messages"]).toHaveLength(1);
  });
});
