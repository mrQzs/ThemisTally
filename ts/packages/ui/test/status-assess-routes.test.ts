import { describe, expect, it } from "vitest";
import { CursorTable } from "../src/cursors.ts";
import type { RunKernel, RunOutcome } from "../src/kernel.ts";
import { readRoutes } from "../src/readroutes.ts";
import type { RouteState } from "../src/routes.ts";

function result(exitCode: number | null, wallSeconds = 0.5) {
  return { exit_code: exitCode, timed_out: false, interrupted: false, spawn_error: null, wall_seconds: wallSeconds, stray_processes: null, kill_method: null, pid: null, ctrl_break: null, ctrl_break_winerror: null };
}
function completed(stdout: string, exitCode = 0, stderr = ""): RunOutcome {
  return { kind: "completed", result: result(exitCode), stdout, stderr };
}
async function hit(target: string, outcome: RunOutcome, timeouts: Readonly<Record<string, number>> = {}) {
  const calls: { argv: readonly string[]; timeout: number }[] = [];
  const runner: RunKernel = { isClosing: false, run: async (argv, timeout) => { calls.push({ argv, timeout }); return outcome; } };
  const route = readRoutes({ repo: ".", runner, cursors: new CursorTable(), transcript: [] }, timeouts).find((item) => item.name === "api.status.get")!;
  const response = await route.handle({} as RouteState, [], { request: new Request(`http://127.0.0.1${target}`), body: undefined });
  return { response, body: await response.json() as Record<string, any>, calls };
}
const assessment = {
  mode: "on", seconds_since_new_event: 12, output_is_repeating: false,
  status: "answered", reason: null, readings: { progressing: 1, blocked: 0, looping: 0, done: 0 },
  action: "keep_waiting", confidence: 0.71, overridden: false, alert: false,
};

describe("status 运行健康判断入口", () => {
  it("缺省仍是 status --json 与 api.status.get", async () => {
    const { body, calls } = await hit("/api/v1/status", completed("[]"));
    expect(calls).toEqual([{ argv: ["status", "--json"], timeout: 30 }]);
    expect(body.ok).toBe(true);
  });

  it("合法任务基线：带 assess 走新 argv、新时限键，默认 120 秒", async () => {
    const target = "/api/v1/status?assess=t072/attempt-001";
    const first = await hit(target, completed("[]"));
    expect(first.calls).toEqual([{ argv: ["status", "t072/attempt-001", "--json", "--assess"], timeout: 120 }]);
    const second = await hit(target, completed("[]"), { "api.status.assess": 7, "api.status.get": 9 });
    expect(second.calls).toEqual([{ argv: ["status", "t072/attempt-001", "--json", "--assess"], timeout: 7 }]);
  });

  it("合同示例 T072 应可读取（与现有 TASK_ID_RE 冲突，保留失败）", async () => {
    const { response, body, calls } = await hit("/api/v1/status?assess=T072/attempt-001", completed("[]"));
    expect(body.messages).not.toContain("ERROR: 任务 ID 不合法");
    expect(response.status).toBe(200);
    expect(calls).toEqual([{ argv: ["status", "T072/attempt-001", "--json", "--assess"], timeout: 120 }]);
  });

  it("坏值七种在起子进程之前回 400", async () => {
    const cases: Array<[string, string]> = [
      ["?assess=", "判断参数不合格（只接受 task/attempt 一个）"],
      ["?assess=t072", "判断参数不合格（只接受 task/attempt 一个）"],
      ["?assess=t072/attempt-001/extra", "判断参数不合格（只接受 task/attempt 一个）"],
      ["?assess=bad/attempt-001", "任务 ID 不合法"],
      ["?assess=t072/attempt-01", "attempt 编号不合法"],
      ["?assess=t072/attempt-001&assess=t072/attempt-002", "判断参数不合格（只接受 task/attempt 一个）"],
      ["?assess=-t072/attempt-001", "任务 ID 不合法"],
    ];
    for (const [query, message] of cases) {
      const { response, body, calls } = await hit(`/api/v1/status${query}`, completed("[]"));
      expect(response.status, query).toBe(400);
      expect(body.messages).toEqual([`ERROR: ${message}`]);
      expect(calls).toHaveLength(0);
    }
  });

  it("先投影再白名单：三层多余键消失、坏值脱敏、null 与缺键保留", async () => {
    const stdout = JSON.stringify([
      { attempt: "t072/attempt-001", state: "RUNNING", extra: "x", assessment: { ...assessment, extra: "x", mode: "bad", action: "bad", status: "bad", seconds_since_new_event: -1, output_is_repeating: "no", readings: { ...assessment.readings, extra: 1 } } },
      { attempt: "t072/attempt-002", state: "RUNNING", assessment: null },
      { attempt: "t072/attempt-003", state: "RUNNING" },
      "not a row",
    ]);
    const { body } = await hit("/api/v1/status?assess=t072/attempt-001", completed(stdout));
    expect(body.data).toEqual([
      { attempt: "t072/attempt-001", state: "RUNNING", assessment: { mode: "<redacted>", seconds_since_new_event: "<redacted>", output_is_repeating: "<redacted>", status: "<redacted>", reason: null, readings: { progressing: 1, blocked: 0, looping: 0, done: 0 }, action: "<redacted>", confidence: 0.71, overridden: false, alert: false } },
      { attempt: "t072/attempt-002", state: "RUNNING", assessment: null },
      { attempt: "t072/attempt-003", state: "RUNNING" },
    ]);
  });

  it("退出非 0 是 ok 为假的 200，messages 保留 ERROR", async () => {
    const { response, body } = await hit("/api/v1/status?assess=t072/attempt-001", completed("", 2, "noise\nERROR: 判断失败\nWARN: 留意\n"));
    expect(response.status).toBe(200);
    expect(body.ok).toBe(false);
    expect(body.exit_code).toBe(2);
    expect(body.messages).toEqual(["ERROR: 判断失败", "WARN: 留意"]);
  });

  it("超时回 504，command 是 assess argv", async () => {
    const { response, body, calls } = await hit("/api/v1/status?assess=t072/attempt-001", { kind: "timeout", result: result(null, 3) });
    expect(response.status).toBe(504);
    expect(body.command).toEqual(["status", "t072/attempt-001", "--json", "--assess"]);
    expect(calls[0]?.timeout).toBe(120);
  });

  it("退出 0 但 stdout 不是 JSON 回 500", async () => {
    const { response, body } = await hit("/api/v1/status?assess=t072/attempt-001", completed("not json"));
    expect(response.status).toBe(500);
    expect(body.messages).toEqual(["ERROR: 内核输出不是合法的 JSON"]);
  });
});
