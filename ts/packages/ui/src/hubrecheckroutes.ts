// 主任务重新核验：预览仍走写路由，预览不合格的 500「内核的预览不合格」由 writeroutes.ts 负责；确认后另建作业，不并进四张 JOB_* 表与 readRoutes。
import { redactJson } from "@themis/base/secrets";
import { errorResponse } from "./envelope.ts";
import { argvMatches, CONFIRMATION_ID_RE, type ConfirmationTable } from "./confirmations.ts";
import { displayArgv, elapsedMsOf, envelopeBody, messagesOf, parseJsonData, timeoutEnvelope, type KernelEnvelope } from "./kernelenvelope.ts";
import type { KernelRunner } from "./kernel.ts";
import { jobView, markRunning, settle, type JobRecord, type JobTable } from "./jobs.ts";
import { HUB_RECHECK_RESULT_ALLOW, hubRecheckResultData } from "./redaction.ts";
import type { Route } from "./routes.ts";

export const HUB_RECHECK_JOB_SECONDS = 10800;
const TASK_RE = /^T[0-9]{3,6}$/u;
const ATTEMPT_RE = /^attempt-[0-9]{3}$/u;
const CONFIRM_409_MESSAGE = "确认号无效、已过期或已用过：请重新预览";
const ARGV_409_MESSAGE = "确认号与这次请求的参数不符：请重新预览";

interface RecheckState {
  readonly runner: KernelRunner;
  readonly confirmations: ConfirmationTable;
  readonly jobs: JobTable;
}

function jsonEnvelope(envelope: KernelEnvelope): Record<string, unknown> {
  return JSON.parse(envelopeBody(envelope)) as Record<string, unknown>;
}

function serviceEnvelope(argv: readonly string[], message: string): Record<string, unknown> {
  return { ok: false, exit_code: null, data: null, output: [], messages: [`ERROR: ${message}`], command: displayArgv(argv), elapsed_ms: 0 };
}

function resultEnvelope(argv: readonly string[], exitCode: number, wallSeconds: number, stdout: string, stderr: string): Record<string, unknown> {
  const parsed = parseJsonData(stdout);
  const data = parsed === undefined ? null : redactJson(hubRecheckResultData(parsed), HUB_RECHECK_RESULT_ALLOW);
  return jsonEnvelope({ ok: exitCode === 0, exitCode, data, messages: messagesOf(stderr), command: displayArgv(argv), elapsedMs: elapsedMsOf(wallSeconds) });
}

function busy(message: string): Response {
  const response = errorResponse(503, message);
  response.headers.set("retry-after", "2");
  return response;
}

function jobResponse(record: JobRecord): Response {
  return new Response(`${JSON.stringify(jobView(record))}\n`, { status: 201, headers: { "content-type": "application/json; charset=utf-8" } });
}

async function runRecheck(runner: KernelRunner, record: JobRecord, argv: readonly string[]): Promise<void> {
  const outcome = await runner.run(argv, record.timeoutSeconds, record.controller.signal, { onStart: () => markRunning(record, Date.now()) });
  const now = Date.now();
  if (outcome.kind === "completed") {
    if (outcome.result.exit_code === 0 && parseJsonData(outcome.stdout) === undefined) {
      settle(record, "failed", "invalid-json", serviceEnvelope(argv, "内核输出不是合法的 JSON"), now);
    } else {
      settle(record, outcome.result.exit_code === 0 ? "succeeded" : "failed", outcome.result.exit_code === 0 ? null : "exit", resultEnvelope(argv, outcome.result.exit_code ?? 0, outcome.result.wall_seconds, outcome.stdout, outcome.stderr), now);
    }
  } else if (outcome.kind === "timeout") {
    settle(record, "timed_out", null, jsonEnvelope(timeoutEnvelope(argv, record.timeoutSeconds, outcome.result.wall_seconds)), now);
  } else if (outcome.kind === "interrupted") {
    settle(record, "cancelled", null, null, now);
  } else if (outcome.kind === "spawn-error") {
    settle(record, "failed", "spawn-error", serviceEnvelope(argv, "起不了内核子进程"), now);
  } else if (outcome.kind === "output-too-large") {
    settle(record, "failed", "output-too-large", serviceEnvelope(argv, "内核输出超过上限"), now);
  } else {
    settle(record, "failed", "closing", serviceEnvelope(argv, "服务正在关闭"), now);
  }
}

export function hubRecheckRoutes(state: RecheckState, timeouts: Readonly<Record<string, number>> = {}): readonly Route[] {
  return [
    {
      name: "api.hub.tasks.recheck",
      method: 'POST',
      pattern: /^\/api\/v1\/hub\/tasks\/([^/]+)\/recheck$/u,
      handle: async (_state, params, input) => {
        const body = input.body;
        if (typeof body !== "object" || body === null || Array.isArray(body)) return errorResponse(400, "请求体必须是 JSON 对象");
        const obj = body as Record<string, unknown>;
        if (Object.keys(obj).some((key) => key !== "attempt" && key !== "confirmation")) return errorResponse(400, "请求体含有未知键");
        const task = params[0] ?? "";
        if (!TASK_RE.test(task)) return errorResponse(400, "task 不合法");
        if (obj["attempt"] !== undefined && (typeof obj["attempt"] !== "string" || !ATTEMPT_RE.test(obj["attempt"]))) return errorResponse(400, "attempt 不合法");
        const confirmation = obj["confirmation"];
        if (typeof confirmation !== "string" || !CONFIRMATION_ID_RE.test(confirmation)) return errorResponse(409, CONFIRM_409_MESSAGE);
        const record = state.confirmations.get(confirmation);
        if (record === null) return errorResponse(409, CONFIRM_409_MESSAGE);
        const argv = ["config", "hub", "recheck", `--task=${task}`];
        if (obj["attempt"] !== undefined) argv.push(`--attempt=${String(obj["attempt"])}`);
        if (record.action !== "hub.recheck" || !argvMatches(record.argv, argv)) return errorResponse(409, ARGV_409_MESSAGE);
        if (state.jobs.findActiveTask("hub-recheck", task) !== null) return errorResponse(409, "这个主任务已经有一个重新核验在跑");
        if (!state.runner.canAccept()) return busy("服务繁忙，请稍后重试");
        const seconds = timeouts["job.hub-recheck"] ?? HUB_RECHECK_JOB_SECONDS;
        const runArgv = [...argv, "--json", "--expect-state=" + record.state];
        const job = state.jobs.create("hub-recheck", runArgv, seconds, Date.now());
        if (job === null) return busy("作业表已满，请稍后重试");
        state.confirmations.consume(confirmation);
        job.exited = runRecheck(state.runner, job, runArgv);
        job.run = job.exited;
        return jobResponse(job);
      },
    },
  ];
}
