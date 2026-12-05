import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loads } from "@themis/base/pyjson";
import { INTEGRATE_PREVIEW_ARGV, INTEGRATE_PREVIEW_JOB_SECONDS, integrateRoutes } from "../src/integrateroutes.ts";
import { integratePreviewData } from "../src/redaction.ts";
import { JobTable, MAX_JOBS, settle, type JobRecord } from "../src/jobs.ts";
import type { KernelRunner, RunOutcome } from "../src/kernel.ts";
import { REPO_ROOT } from "./harness.ts";

const SHA = "a".repeat(40);
function preview(ok = true): Record<string, unknown> {
  return {
    schema_version: "integration-preview.v1", attempt: "demo-task/attempt-001", run_dir: ".agent/runs/demo-task/attempt-001",
    contract: ".agent/plans/demo-task.v1.md", target: "main", base: SHA, head: SHA, merge_base: SHA,
    landing: "ff", candidate_tree: SHA, merged_tree: SHA, conflicts: ok ? [] : ["src/a.ts"],
    checks_reused: { record: ".agent/runs/old/attempt-001/executor-report.md", ended_at: null },
    checks: [{ id: "gate", required: true, status: "passed", passed: true, seconds: 1.5, log: ".agent/runs/demo-task/attempt-001/gate.log", reused_from: null }],
    modified_by_checks: [], unexpected_files_by_checks: [], ok, reasons: ok ? [] : ["检查没过"], record: ".agent/runs/demo-task/attempt-001/executor-report.md",
  };
}
function completed(exitCode: number, data: Record<string, unknown> | null = preview(), stderr = ""): RunOutcome {
  return { kind: "completed", result: { exit_code: exitCode, wall_seconds: 2 }, stdout: data === null ? "" : JSON.stringify(data), stderr } as RunOutcome;
}
function fixture(outcomes: RunOutcome[] = [], accept = true) {
  const calls: { argv: readonly string[]; seconds: number }[] = [];
  const jobs = new JobTable();
  const runner = {
    canAccept: () => accept,
    run: (argv: readonly string[], seconds: number) => {
      calls.push({ argv, seconds });
      const outcome = outcomes.shift() ?? completed(0);
      if (outcome.kind === "completed") (outcome as { hooks?: { onStart?: () => void } }).hooks?.onStart?.();
      return Promise.resolve(outcome);
    },
  } as unknown as KernelRunner;
  const route = integrateRoutes(runner, jobs)[0]!;
  const post = (task = "demo-task", attempt = "attempt-001", body: unknown = {}) => route.handle({} as never, [task, attempt], { body } as never);
  return { calls, jobs, runner, route, post };
}
async function create(f: ReturnType<typeof fixture>, task?: string, attempt?: string) {
  const response = await f.post(task, attempt);
  expect(response.status).toBe(201);
  const view = await response.json() as JobRecord;
  await f.jobs.get(String(view.id))!.run;
  return f.jobs.get(String(view.id))!;
}

describe("集成预演作业路由", () => {
  it("四条 400 都先于作业表与子进程，合法空正文可创建", async () => {
    const f = fixture();
    for (const [task, attempt, body, message] of [
      ["bad/task", "attempt-001", {}, "任务 ID 不合法"],
      ["demo-task", "attempt-01", {}, "attempt 编号不合法"],
      ["demo-task", "attempt-001", [], "请求体必须是 JSON 对象"],
      ["demo-task", "attempt-001", { extra: 1 }, "请求体含有未知键"],
    ] as const) {
      const response = await f.post(task, attempt, body);
      expect(response.status).toBe(400);
      expect(JSON.stringify(await response.json())).toContain(message);
    }
    expect(f.calls).toEqual([]);
    expect(f.jobs.size).toBe(0);
    await create(f);
    expect(f.calls).toEqual([{ argv: ["integrate", "demo-task/attempt-001", "--dry-run", "--json"], seconds: INTEGRATE_PREVIEW_JOB_SECONDS }]);
    expect(INTEGRATE_PREVIEW_ARGV).toEqual(f.calls[0]!.argv.map((part) => part === "demo-task/attempt-001" ? part : part));
  });

  it("201 是八键作业；成功与 ok 为真投影只保留 schema 叶子", async () => {
    const f = fixture([completed(0, { ...preview(), extra: "去掉", checks: [{ ...(preview().checks as object[])[0], extra: "去掉" }], checks_reused: { record: "r", ended_at: null, extra: "去掉" } })]);
    const response = await f.post();
    const view = await response.json() as Record<string, unknown>;
    expect(Object.keys(view)).toEqual(["id", "kind", "state", "reason", "created_ms", "started_ms", "finished_ms", "envelope"]);
    expect(view.kind).toBe("integrate-preview");
    const job = f.jobs.get(String(view.id))!;
    await job.run;
    expect(job.state).toBe("succeeded");
    const data = (job.envelope!.data as Record<string, unknown>);
    const schema = JSON.parse(readFileSync(join(REPO_ROOT, "ts/packages/contracts/schemas/integration-preview-v1.schema.json"), "utf8")) as { required: string[]; properties: { checks: { items: { required: string[] } } } };
    expect(Object.keys(data)).toEqual(schema.required);
    expect(Object.keys((data.checks as object[])[0]!)).toEqual(schema.properties.checks.items.required);
    expect(Object.keys(data.checks_reused as object)).toEqual(["record", "ended_at"]);
  });

  it("退出 1 带 ok 为假预览仍 failed/exit 并保留 data", async () => {
    const f = fixture([completed(1, preview(false))]);
    const job = await create(f);
    expect(job).toMatchObject({ state: "failed", reason: "exit" });
    expect(job.envelope!.data).toMatchObject({ ok: false, conflicts: ["src/a.ts"], reasons: ["检查没过"] });
  });

  it("退出 3 两种 hub 拒绝与退出 2 都 failed/exit、data null、messages 原文", async () => {
    for (const [code, message] of [
      [3, "ERROR: 这个 attempt 由 hub 管，落地由 hub 做（主任务 T096）"],
      [3, "ERROR: hub 的落地锁 .land 有人拿着（pid 1，2026-01-01 起）：主任务结项落地与站主的 exclusive 都拿这把锁，等它放开再预演"],
      [2, "ERROR: attempt 已集成（ref main）"],
    ] as const) {
      const job = await create(fixture([completed(code, null, message)]));
      expect(job).toMatchObject({ state: "failed", reason: "exit" });
      expect(job.envelope).toMatchObject({ exit_code: code, ok: false, data: null, messages: [message] });
    }
  });

  it("409 只按同 attempt，终态后可再建；不同 attempt 不挡", async () => {
    const f = fixture();
    f.runner.run = (() => new Promise<RunOutcome>(() => undefined)) as KernelRunner["run"];
    const first = await f.post();
    expect(first.status).toBe(201);
    const id = String(((await first.json()) as Record<string, unknown>)["id"]);
    expect((await f.post()).status).toBe(409);
    expect((await f.post("demo-task", "attempt-002")).status).toBe(201);
    const record = f.jobs.get(id)!;
    settle(record, "failed", "closing", null, Date.now());
    expect((await f.post()).status).toBe(201);
  });

  it("执行器忙与作业表满各回 503 带 retry-after=2，不起子进程", async () => {
    const busy = fixture([], false);
    const response = await busy.post();
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(JSON.stringify(await response.json())).toContain("服务繁忙，请稍后重试");
    const full = fixture();
    for (let i = 0; i < MAX_JOBS; i += 1) full.jobs.create("doctor", ["doctor"], 1, i);
    const fullResponse = await full.post();
    expect(fullResponse.status).toBe(503);
    expect(fullResponse.headers.get("retry-after")).toBe("2");
    expect(JSON.stringify(await fullResponse.json())).toContain("作业表已满，请稍后重试");
    expect(full.calls).toEqual([]);
    expect(busy.calls).toEqual([]);
  });

  it("七种终态：invalid-json、超时、取消、spawn-error、output-too-large、closing", async () => {
    const invalid = await create(fixture([completed(0, null)]));
    expect(invalid).toMatchObject({ state: "failed", reason: "invalid-json" });
    expect(JSON.stringify(invalid.envelope)).toContain("ERROR: 内核输出不是合法的 JSON");
    for (const [outcome, state, reason, message] of [
      [{ kind: "timeout", result: { wall_seconds: 3 } }, "timed_out", null, "超时"],
      [{ kind: "interrupted", result: null }, "cancelled", null, null],
      [{ kind: "spawn-error", result: {} }, "failed", "spawn-error", "ERROR: 起不了内核子进程"],
      [{ kind: "output-too-large", result: {} }, "failed", "output-too-large", "ERROR: 内核输出超过上限"],
      [{ kind: "closing" }, "failed", "closing", "ERROR: 服务正在关闭"],
    ] as const) {
      const job = await create(fixture([outcome as unknown as RunOutcome]));
      expect(job).toMatchObject({ state, reason });
      if (message !== null) expect(JSON.stringify(job.envelope)).toContain(message);
    }
  });

  it("投影把 pyjson 的整数秒归一成 number，可序列化", () => {
    const out = integratePreviewData(loads(JSON.stringify({
      ...preview(),
      checks: [{ id: "gate", required: true, status: "passed", passed: true, seconds: 12, log: "gate.log", reused_from: null }],
    })) as never) as Map<string, unknown>;
    const checks = out.get("checks") as Array<Map<string, unknown>>;
    expect(checks[0]!.get("seconds")).toBe(12);
    expect(() => JSON.stringify({ seconds: checks[0]!.get("seconds") })).not.toThrow();
  });

  it("登记表过内核真解析器，json 与 dry_run 都为真", () => {
    const program = ["import json, sys", `sys.path.insert(0, ${JSON.stringify(join(REPO_ROOT, "scripts"))})`, "import pi_dispatch as pd", "argv = json.loads(sys.argv[1])", "args = pd.build_parser().parse_args(argv)", "sys.stdout.write(json.dumps({'json': bool(args.json), 'dry_run': bool(args.dry_run)}))"].join(String.fromCharCode(10));
    const done = spawnSync(process.env["THEMIS_PYTHON"] ?? "python", ["-c", program, JSON.stringify(INTEGRATE_PREVIEW_ARGV)], { encoding: "utf8", timeout: 120000 });
    expect(done.status, done.stderr).toBe(0);
    expect(JSON.parse(done.stdout)).toEqual({ json: true, dry_run: true });
  });
});
