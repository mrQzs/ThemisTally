// GET /api/v1/hub/metrics 的包内替身用例（桌面端 §5.3、D01/D02、T080 服务片）：不起真内核，用 fake-kernel.mjs 与
// FAKE_KERNEL_JSON 喂一份 hub-metrics.v1 的 JSON，核对 argv 逐字、查询参数 400 且不起子进程、没有会话 401，以及白名单
// HUB_METRICS_ALLOW 的口径——合格值原样通过、越界值（负数、NaN、±Infinity、字符串）与怪名（null/像凭据的 agent、task 的
// 「?」）遮成 <redacted>、没登记的键不丢。两种真实形态（claude 式 token 是数字、pi 式 cost_usd 为 null 且 cost_turns 为 0）
// 照实通过。真内核那条在 hub-metrics-real.test.ts。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { READ_ROUTE_ARGV } from "../src/readroutes.ts";
import { argvsOf, envelopeOf, readReport, startApp, type StartedApp } from "./support.ts";

let started: StartedApp | null = null;

beforeEach(() => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
});

afterEach(async () => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  await started?.dispose();
  started = null;
});

/** 一份合格的 hub-metrics.v1：planner-opus 是 claude 式（回报花费、三项 token 为 0），contract-glm 是 pi 式（cost_usd 为
 * null、cost_turns 为 0、三项 token 照报），temp-worker 是名册外的短名（走 /^[a-z0-9-]{1,32}$/ 那条）。 */
function validMetrics(): Record<string, unknown> {
  return {
    schema_version: "hub-metrics.v1",
    agents: [
      { agent: "planner-opus", turns: 1, seconds: 12.5, cost_usd: 0.5, cost_turns: 1, deliver_refusals: 0, prompt_tokens: 0, cache_read_tokens: 0, output_tokens: 0 },
      { agent: "contract-glm", turns: 2, seconds: 8, cost_usd: null, cost_turns: 0, deliver_refusals: null, prompt_tokens: 1000, cache_read_tokens: 200, output_tokens: 300 },
      { agent: "temp-worker", turns: 1, seconds: 3.25, cost_usd: 0, cost_turns: 1, deliver_refusals: 1, prompt_tokens: 10, cache_read_tokens: 5, output_tokens: 7 },
    ],
    tasks: [{ task: "T001", turns: 4, seconds: 23.75, cost_usd: 0.5, cost_turns: 1, exec_attempts: 2, exec_seconds: 120.5 }],
    totals: { turns: 4, seconds: 23.75, cost_usd: 0.5, cost_turns: 1, prompt_tokens: 1010, output_tokens: 307, exec_attempts: 2, exec_seconds: 120.5 },
  };
}

/** 越界与怪名混在一起的一份（NaN、±Infinity 只能写字面量：JSON.stringify 会把它们变成 null）。 */
const INVALID_JSON = `{
  "schema_version": "hub-metrics.v1",
  "agents": [
    {"agent": "planner-opus", "turns": 1, "seconds": 1.5, "cost_usd": 0.25, "cost_turns": 1, "deliver_refusals": 0, "prompt_tokens": 5, "cache_read_tokens": 2, "output_tokens": 3, "note": "keep-me"},
    {"agent": null, "turns": -1, "seconds": Infinity, "cost_usd": -0.5, "cost_turns": 1.5, "deliver_refusals": 0, "prompt_tokens": 0, "cache_read_tokens": 0, "output_tokens": 0},
    {"agent": "sk-abcdefghijklmnopqrst", "turns": 1, "seconds": NaN, "cost_usd": 0, "cost_turns": 1, "deliver_refusals": 0, "prompt_tokens": 0, "cache_read_tokens": 0, "output_tokens": 0},
    {"agent": "Bad_Agent", "turns": 1, "seconds": 1, "cost_usd": 0, "cost_turns": 1, "deliver_refusals": 0, "prompt_tokens": 0, "cache_read_tokens": 0, "output_tokens": 0}
  ],
  "tasks": [
    {"task": "?", "turns": 1, "seconds": 1, "cost_usd": 0, "cost_turns": 1, "exec_attempts": 1, "exec_seconds": 1},
    {"task": "T042", "turns": "3", "seconds": 1, "cost_usd": 0, "cost_turns": 1, "exec_attempts": 1, "exec_seconds": 1}
  ],
  "totals": {"turns": 2, "seconds": 2.5, "cost_usd": 0.25, "cost_turns": 1, "prompt_tokens": 5, "output_tokens": 3, "exec_attempts": 2, "exec_seconds": 2},
  "extra_top": {"deep": "kept-too"}
}`;

const REDACTED = "<redacted>";

describe("GET /api/v1/hub/metrics 的替身用例（T080 服务片）", () => {
  it("不带查询串：起一个内核子进程，argv 与 command 逐字是 config hub metrics --json", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(validMetrics());
    const response = await started.get("/api/v1/hub/metrics");
    expect(response.status).toBe(200);
    const body = await envelopeOf(response);
    expect(body["ok"]).toBe(true);
    expect(body["exit_code"]).toBe(0);
    expect(body["command"]).toEqual(["config", "hub", "metrics", "--json"]);
    expect(body["command"]).toEqual([...READ_ROUTE_ARGV["api.hub.metrics.get"] ?? []]);
    const begins = readReport(started.report).filter((line) => line.event === "begin");
    expect(begins).toHaveLength(1);
    expect(begins[0]?.argv).toEqual(["config", "hub", "metrics", "--json"]);
  });

  it("带查询参数（?x=1、?unread=1）与裸 ?（/api/v1/hub/metrics?）→ 400、提示「这条路由不收参数」、不起子进程", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(validMetrics());
    for (const target of ["/api/v1/hub/metrics?x=1", "/api/v1/hub/metrics?unread=1", "/api/v1/hub/metrics?a=1&b=2"]) {
      const response = await started.get(target);
      expect(response.status, target).toBe(400);
      const body = await envelopeOf(response);
      expect(body["ok"], target).toBe(false);
      expect(body["exit_code"], target).toBe(null);
      expect(body["messages"], target).toEqual(["ERROR: 这条路由不收参数"]);
    }
    const bare = await started.get("/api/v1/hub/metrics?");
    expect(bare.status).toBe(400);
    const bareBody = await envelopeOf(bare);
    expect(bareBody["ok"]).toBe(false);
    expect(bareBody["exit_code"]).toBe(null);
    expect(bareBody["messages"]).toEqual(["ERROR: 这条路由不收参数"]);
    expect(argvsOf(started.report), "裸 ? 不起子进程").toEqual([]);
    expect(argvsOf(started.report), "查询参数不合格不起子进程").toEqual([]);
  });

  it("没有会话 → 401（这条路由不标 public）", async () => {
    started = await startApp();
    const response = await started.getAnon("/api/v1/hub/metrics");
    expect(response.status).toBe(401);
    const body = await envelopeOf(response);
    expect(body["messages"]).toEqual(["ERROR: 未认证"]);
    expect(body["ok"]).toBe(false);
  });

  it("白名单：合格的两种真实形态照实通过（claude 式 token 为 0、pi 式 cost_usd 为 null 且 cost_turns 为 0）", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_JSON"] = JSON.stringify(validMetrics());
    const body = await envelopeOf(await started.get("/api/v1/hub/metrics"));
    expect(body["data"]).toEqual(validMetrics());
  });

  it("白名单：越界值与怪名遮成 <redacted>，没登记的键不丢，那一行的数字照常显示", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_JSON"] = INVALID_JSON;
    const body = await envelopeOf(await started.get("/api/v1/hub/metrics"));
    const data = body["data"] as Record<string, unknown>;
    const agents = data["agents"] as Record<string, unknown>[];
    const tasks = data["tasks"] as Record<string, unknown>[];
    // 名册里的 planner-opus 全合格，多出来的 note 不丢
    expect(agents[0]?.["agent"]).toBe("planner-opus");
    expect(agents[0]?.["note"]).toBe("keep-me");
    expect(agents[0]?.["turns"]).toBe(1);
    // null 的 agent、负的 turns、Infinity 的 seconds、负的 cost_usd、带小数的 cost_turns
    expect(agents[1]?.["agent"]).toBe(REDACTED);
    expect(agents[1]?.["turns"]).toBe(REDACTED);
    expect(agents[1]?.["seconds"]).toBe(REDACTED);
    expect(agents[1]?.["cost_usd"]).toBe(REDACTED);
    expect(agents[1]?.["cost_turns"]).toBe(REDACTED);
    // 像凭据的 agent、NaN 的 seconds
    expect(agents[2]?.["agent"]).toBe(REDACTED);
    expect(agents[2]?.["seconds"]).toBe(REDACTED);
    // 含大写与下划线的怪名
    expect(agents[3]?.["agent"]).toBe(REDACTED);
    // task 的「?」被遮，同一行的数字照常显示
    expect(tasks[0]?.["task"]).toBe(REDACTED);
    expect(tasks[0]?.["turns"]).toBe(1);
    // 字符串形状的 turns
    expect(tasks[1]?.["turns"]).toBe(REDACTED);
    // totals 全合格，原样通过
    expect(data["totals"]).toEqual({ turns: 2, seconds: 2.5, cost_usd: 0.25, cost_turns: 1, prompt_tokens: 5, output_tokens: 3, exec_attempts: 2, exec_seconds: 2 });
    // 顶层没登记的键不丢
    expect(data["extra_top"]).toEqual({ deep: "kept-too" });
  });
});
