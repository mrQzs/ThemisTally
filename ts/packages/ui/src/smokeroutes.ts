// 桌面冒烟：预览只跑 dry-run；真跑另建一批路由，不并进四张 JOB_* 表与 readRoutes。
import { type PyValue } from "@themis/base/pyjson";
import { redactJson } from "@themis/base/secrets";
import { errorResponse } from "./envelope.ts";
import { displayArgv, elapsedMsOf, envelopeBody, messagesOf, parseJsonData, timeoutEnvelope, type KernelEnvelope } from "./kernelenvelope.ts";
import { KernelRunner } from "./kernel.ts";
import { JobTable, jobView, markRunning, settle, type JobRecord } from "./jobs.ts";
import { SMOKE_PREVIEW_ALLOW, SMOKE_RESULT_ALLOW, smokePreviewData, smokeResultData } from "./redaction.ts";
import type { Route } from "./routes.ts";

export const SMOKE_PREVIEW_SECONDS = 30;
export const SMOKE_STEP_COUNT = 2;
export const SMOKE_MARGIN_SECONDS = 120;
export const SMOKE_PREVIEW_ARGV: readonly string[] = ["smoke", "--provider=demo-provider", "--model=demo-model", "--thinking=high", "--timeout=300", "--dry-run", "--json"];
export const SMOKE_RUN_ARGV: readonly string[] = ["smoke", "--provider=demo-provider", "--model=demo-model", "--thinking=high", "--timeout=300", "--json"];

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/u;
const THINKING = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const KEYS = ["provider", "model", "thinking", "timeout"] as const;
interface SmokeParams { provider: string; model: string; thinking: string; timeout: number }

type Verdict = { readonly ok: true; readonly params: SmokeParams } | { readonly ok: false; readonly message: string };
function validate(body: unknown): Verdict {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, message: "请求体必须是 JSON 对象" };
  const obj = body as Record<string, unknown>;
  if (Object.keys(obj).some((key) => !KEYS.includes(key as typeof KEYS[number]))) return { ok: false, message: "请求体含有未知键" };
  if (KEYS.some((key) => !(key in obj))) return { ok: false, message: "请求体缺少必填键" };
  if (typeof obj["provider"] !== "string" || !NAME_RE.test(obj["provider"])) return { ok: false, message: "provider 不合法" };
  if (typeof obj["model"] !== "string" || !NAME_RE.test(obj["model"])) return { ok: false, message: "model 不合法" };
  if (typeof obj["thinking"] !== "string" || !THINKING.has(obj["thinking"])) return { ok: false, message: "thinking 不合法" };
  const timeout = obj["timeout"];
  if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1 || timeout > 3600) return { ok: false, message: "timeout 不合法" };
  return { ok: true, params: { provider: obj["provider"], model: obj["model"], thinking: obj["thinking"], timeout } };
}

function argvOf(params: SmokeParams, dryRun: boolean): readonly string[] {
  const argv = ["smoke", `--provider=${params.provider}`, `--model=${params.model}`, `--thinking=${params.thinking}`, `--timeout=${params.timeout}`];
  return dryRun ? [...argv, "--dry-run", "--json"] : [...argv, "--json"];
}
function bad(message: string): Response { return errorResponse(400, message); }
function busy(message: string): Response {
  const response = errorResponse(503, message);
  response.headers.set("retry-after", "2");
  return response;
}
function jsonEnvelope(envelope: KernelEnvelope): Record<string, unknown> {
  return JSON.parse(envelopeBody(envelope)) as Record<string, unknown>;
}
function serviceEnvelope(argv: readonly string[], message: string): Record<string, unknown> {
  return { ok: false, exit_code: null, data: null, output: [], messages: [`ERROR: ${message}`], command: displayArgv(argv), elapsed_ms: 0 };
}
function resultEnvelope(argv: readonly string[], exitCode: number | null, wallSeconds: number, stdout: string, stderr: string): Record<string, unknown> {
  const parsed = parseJsonData(stdout);
  const data = parsed === undefined ? null : redactJson(smokeResultData(parsed), SMOKE_RESULT_ALLOW);
  return jsonEnvelope({ ok: exitCode === 0, exitCode, data, messages: messagesOf(stderr), command: displayArgv(argv), elapsedMs: elapsedMsOf(wallSeconds) });
}
function jobResponse(record: JobRecord, status: number): Response {
  return new Response(`${JSON.stringify(jobView(record))}\n`, { status, headers: { "content-type": "application/json; charset=utf-8" } });
}

async function runSmoke(runner: KernelRunner, record: JobRecord, argv: readonly string[]): Promise<void> {
  const outcome = await runner.run(argv, record.timeoutSeconds, record.controller.signal, { onStart: () => markRunning(record, Date.now()) });
  const now = Date.now();
  if (outcome.kind === "completed") {
    if (outcome.result.exit_code === 0 && parseJsonData(outcome.stdout) === undefined) {
      settle(record, "failed", "invalid-json", serviceEnvelope(argv, "内核输出不是合法的 JSON"), now);
    } else {
      settle(record, outcome.result.exit_code === 0 ? "succeeded" : "failed", outcome.result.exit_code === 0 ? null : "exit", resultEnvelope(argv, outcome.result.exit_code, outcome.result.wall_seconds, outcome.stdout, outcome.stderr), now);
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

async function preview(runner: KernelRunner, argv: readonly string[], seconds: number): Promise<Response> {
  const outcome = await runner.run(argv, seconds, new AbortController().signal);
  if (outcome.kind === "completed") {
    const parsed = parseJsonData(outcome.stdout);
    const data = outcome.result.exit_code !== 0 || parsed === undefined ? null : redactJson(smokePreviewData(parsed), SMOKE_PREVIEW_ALLOW);
    const envelope = jsonEnvelope({
      ok: outcome.result.exit_code === 0,
      exitCode: outcome.result.exit_code,
      data,
      messages: messagesOf(outcome.stderr),
      command: displayArgv(argv),
      elapsedMs: elapsedMsOf(outcome.result.wall_seconds),
    });
    return new Response(`${JSON.stringify(envelope)}\n`, { status: 200, headers: { "content-type": "application/json; charset=utf-8" } });
  }
  if (outcome.kind === "timeout") return new Response(`${JSON.stringify(jsonEnvelope(timeoutEnvelope(argv, seconds, outcome.result.wall_seconds)))}\n`, { status: 504, headers: { "content-type": "application/json; charset=utf-8" } });
  if (outcome.kind === "spawn-error") return bad("起不了内核子进程");
  if (outcome.kind === "output-too-large") return bad("内核输出超过上限");
  if (outcome.kind === "queue-full" || outcome.kind === "closing") return busy("服务繁忙，请稍后重试");
  return bad("请求已取消");
}

export function smokeRoutes(runner: KernelRunner, table: JobTable, timeouts: Readonly<Record<string, number>> = {}): readonly Route[] {
  const previewSeconds = timeouts["smoke.preview"] ?? SMOKE_PREVIEW_SECONDS;
  return [
    {
      name: "api.smoke.preview", method: "POST", pattern: /^\/api\/v1\/smoke\/preview$/u,
      handle: async (_state, _params, input) => {
        const verdict = validate(input.body);
        if (!verdict.ok) return bad(verdict.message);
        return preview(runner, argvOf(verdict.params, true), previewSeconds);
      },
    },
    {
      name: "api.smoke.jobs", method: "POST", pattern: /^\/api\/v1\/smoke\/jobs$/u,
      handle: async (_state, _params, input) => {
        const verdict = validate(input.body);
        if (!verdict.ok) return bad(verdict.message);
        if (table.findActive("smoke") !== null) return errorResponse(409, "已经有一个冒烟在跑");
        if (!runner.canAccept()) return busy("服务繁忙，请稍后重试");
        const argv = argvOf(verdict.params, false);
        const seconds = timeouts["job.smoke"] ?? SMOKE_STEP_COUNT * verdict.params.timeout + SMOKE_MARGIN_SECONDS;
        const record = table.create("smoke", argv, seconds, Date.now());
        if (record === null) return busy("作业表已满，请稍后重试");
        record.exited = runSmoke(runner, record, argv);
        record.run = record.exited;
        return jobResponse(record, 201);
      },
    },
  ];
}
