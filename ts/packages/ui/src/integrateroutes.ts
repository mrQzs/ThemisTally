// 集成路由：索引 0 为集成预演（--dry-run --json），索引 1 为正式集成落地（需显式 confirm_target === <task>/<attempt>）。
import { redactJson, redactSecrets, TASK_ID_RE } from "@themis/base/secrets";
import { errorResponse } from "./envelope.ts";
import { displayArgv, elapsedMsOf, envelopeBody, messagesOf, parseJsonData, timeoutEnvelope, type KernelEnvelope } from "./kernelenvelope.ts";
import type { KernelRunner } from "./kernel.ts";
import { jobView, markRunning, settle, type JobRecord, type JobTable } from "./jobs.ts";
import { INTEGRATE_PREVIEW_ALLOW, integratePreviewData } from "./redaction.ts";
import type { Route } from "./routes.ts";

export const INTEGRATE_PREVIEW_JOB_SECONDS = 10800;
export const INTEGRATE_JOB_SECONDS = 10800;
export const INTEGRATE_PREVIEW_ARGV: readonly string[] = ["integrate", "demo-task/attempt-001", "--dry-run", "--json"];
const ATTEMPT_RE = /^attempt-[0-9]{3,}$/u;
const BRANCH_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/u;
const INTEGRATE_BODY_KEYS = new Set(["confirm_target", "name", "recheck"]);

function jsonEnvelope(envelope: KernelEnvelope): Record<string, unknown> {
  return JSON.parse(envelopeBody(envelope)) as Record<string, unknown>;
}
function serviceEnvelope(argv: readonly string[], message: string): Record<string, unknown> {
  return { ok: false, exit_code: null, data: null, output: [], messages: [message], command: displayArgv(argv), elapsed_ms: 0 };
}
function resultEnvelope(argv: readonly string[], exitCode: number, wallSeconds: number, stdout: string, stderr: string): Record<string, unknown> {
  const parsed = parseJsonData(stdout);
  const data = parsed === undefined ? null : redactJson(integratePreviewData(parsed), INTEGRATE_PREVIEW_ALLOW);
  return jsonEnvelope({ ok: exitCode === 0, exitCode, data, messages: messagesOf(stderr), command: displayArgv(argv), elapsedMs: elapsedMsOf(wallSeconds) });
}
function formalResultEnvelope(argv: readonly string[], exitCode: number, wallSeconds: number, stdout: string, stderr: string): Record<string, unknown> {
  const parsed = parseJsonData(stdout);
  const data = parsed === undefined ? null : redactJson(parsed, undefined);
  const output = parsed === undefined
    ? stdout.split(/\r?\n/u).filter((line) => line.length > 0).map((line) => redactSecrets(line))
    : [];
  return jsonEnvelope({
    ok: exitCode === 0,
    exitCode,
    data,
    output,
    messages: messagesOf(stderr),
    command: displayArgv(argv),
    elapsedMs: elapsedMsOf(wallSeconds),
  });
}
function busy(message: string): Response {
  const response = errorResponse(503, message);
  response.headers.set("retry-after", "2");
  return response;
}
function jobResponse(record: JobRecord): Response {
  return new Response(`${JSON.stringify(jobView(record))}\n`, { status: 201, headers: { "content-type": "application/json; charset=utf-8" } });
}

function validBranchName(value: unknown): value is string {
  if (typeof value !== "string" || !BRANCH_NAME_RE.test(value)) return false;
  if (value.includes("..") || value.includes("//") || value.endsWith("/") || value.endsWith(".")) return false;
  return true;
}

async function runPreview(runner: KernelRunner, record: JobRecord, argv: readonly string[]): Promise<void> {
  const outcome = await runner.run(argv, record.timeoutSeconds, record.controller.signal, { onStart: () => markRunning(record, Date.now()) });
  const now = Date.now();
  if (outcome.kind === "completed") {
    if (outcome.result.exit_code === 0 && parseJsonData(outcome.stdout) === undefined) {
      settle(record, "failed", "invalid-json", serviceEnvelope(argv, "ERROR: 内核输出不是合法的 JSON"), now);
    } else {
      settle(record, outcome.result.exit_code === 0 ? "succeeded" : "failed", outcome.result.exit_code === 0 ? null : "exit", resultEnvelope(argv, outcome.result.exit_code ?? 0, outcome.result.wall_seconds, outcome.stdout, outcome.stderr), now);
    }
  } else if (outcome.kind === "timeout") {
    settle(record, "timed_out", null, jsonEnvelope(timeoutEnvelope(argv, record.timeoutSeconds, outcome.result.wall_seconds)), now);
  } else if (outcome.kind === "interrupted") {
    settle(record, "cancelled", null, null, now);
  } else if (outcome.kind === "spawn-error") {
    settle(record, "failed", "spawn-error", serviceEnvelope(argv, "ERROR: 起不了内核子进程"), now);
  } else if (outcome.kind === "output-too-large") {
    settle(record, "failed", "output-too-large", serviceEnvelope(argv, "ERROR: 内核输出超过上限"), now);
  } else {
    settle(record, "failed", "closing", serviceEnvelope(argv, "ERROR: 服务正在关闭"), now);
  }
}

async function runIntegrate(runner: KernelRunner, record: JobRecord, argv: readonly string[]): Promise<void> {
  const outcome = await runner.run(argv, record.timeoutSeconds, record.controller.signal, { onStart: () => markRunning(record, Date.now()) });
  const now = Date.now();
  if (outcome.kind === "completed") {
    const exitCode = outcome.result.exit_code ?? 0;
    settle(
      record,
      exitCode === 0 ? "succeeded" : "failed",
      exitCode === 0 ? null : "exit",
      formalResultEnvelope(argv, exitCode, outcome.result.wall_seconds, outcome.stdout, outcome.stderr),
      now,
    );
  } else if (outcome.kind === "timeout") {
    settle(record, "timed_out", null, jsonEnvelope(timeoutEnvelope(argv, record.timeoutSeconds, outcome.result.wall_seconds)), now);
  } else if (outcome.kind === "interrupted") {
    settle(record, "cancelled", null, null, now);
  } else if (outcome.kind === "spawn-error") {
    settle(record, "failed", "spawn-error", serviceEnvelope(argv, "ERROR: 起不了内核子进程"), now);
  } else if (outcome.kind === "output-too-large") {
    settle(record, "failed", "output-too-large", serviceEnvelope(argv, "ERROR: 内核输出超过上限"), now);
  } else {
    settle(record, "failed", "closing", serviceEnvelope(argv, "ERROR: 服务正在关闭"), now);
  }
}

export function integrateRoutes(runner: KernelRunner, jobs: JobTable, timeouts: Readonly<Record<string, number>> = {}): readonly Route[] {
  return [
    {
      name: "api.attempts.integrate-preview",
      method: "POST",
      pattern: /^\/api\/v1\/attempts\/([^/]+)\/([^/]+)\/integrate-preview$/u,
      handle: async (_state, params, input) => {
        const body = input.body;
        if (typeof body !== "object" || body === null || Array.isArray(body)) return errorResponse(400, "请求体必须是 JSON 对象");
        if (Object.keys(body).length !== 0) return errorResponse(400, "请求体含有未知键");
        const task = params[0] ?? "";
        if (!TASK_ID_RE.test(task)) return errorResponse(400, "任务 ID 不合法");
        const attempt = params[1] ?? "";
        if (!ATTEMPT_RE.test(attempt)) return errorResponse(400, "attempt 编号不合法");
        const run = `${task}/${attempt}`;
        if (jobs.findActiveAttempt("integrate-preview", run) !== null) return errorResponse(409, "这个 attempt 已经有一个集成预演在跑");
        if (!runner.canAccept()) return busy("服务繁忙，请稍后重试");
        const argv = ["integrate", run, "--dry-run", "--json"];
        const seconds = timeouts["job.integrate-preview"] ?? INTEGRATE_PREVIEW_JOB_SECONDS;
        const job = jobs.create("integrate-preview", argv, seconds, Date.now());
        if (job === null) return busy("作业表已满，请稍后重试");
        job.exited = runPreview(runner, job, argv);
        job.run = job.exited;
        return jobResponse(job);
      },
    },
    {
      name: "api.attempts.integrate",
      method: "POST",
      pattern: /^\/api\/v1\/attempts\/([^/]+)\/([^/]+)\/integrate$/u,
      handle: async (_state, params, input) => {
        const body = input.body;
        if (typeof body !== "object" || body === null || Array.isArray(body)) return errorResponse(400, "请求体必须是 JSON 对象");
        const obj = body as Record<string, unknown>;
        for (const key of Object.keys(obj)) {
          if (!INTEGRATE_BODY_KEYS.has(key)) return errorResponse(400, "请求体含有未知键");
        }
        const task = params[0] ?? "";
        if (!TASK_ID_RE.test(task)) return errorResponse(400, "任务 ID 不合法");
        const attempt = params[1] ?? "";
        if (!ATTEMPT_RE.test(attempt)) return errorResponse(400, "attempt 编号不合法");
        const nameRaw = obj["name"];
        if (nameRaw !== undefined && !validBranchName(nameRaw)) return errorResponse(400, "分支名不合法");
        const recheckRaw = obj["recheck"];
        if (recheckRaw !== undefined && typeof recheckRaw !== "boolean") return errorResponse(400, "recheck 必须是布尔值");
        const run = `${task}/${attempt}`;
        if (obj["confirm_target"] !== run) {
          return errorResponse(409, "缺少或目标不匹配的集成确认：confirm_target 必须等于目标 <task>/<attempt>");
        }
        if (jobs.findActiveAttempt("integrate", run) !== null) return errorResponse(409, "这个 attempt 已经有一个正式集成在跑");
        if (!runner.canAccept()) return busy("服务繁忙，请稍后重试");
        const argv = [
          "integrate",
          run,
          ...(nameRaw !== undefined ? [`--name=${nameRaw}`] : []),
          ...(recheckRaw === true ? ["--recheck"] : []),
          "--json",
        ];
        const seconds = timeouts["job.integrate"] ?? INTEGRATE_JOB_SECONDS;
        const job = jobs.create("integrate", argv, seconds, Date.now());
        if (job === null) return busy("作业表已满，请稍后重试");
        job.exited = runIntegrate(runner, job, argv);
        job.run = job.exited;
        return jobResponse(job);
      },
    },
  ];
}
