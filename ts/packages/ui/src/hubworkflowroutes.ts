// Hub 工作台写与长作业路由（IT-08）：新建主任务（hub task new）与启动 Hub 调度（hub run）。
// 全局配置模式（repo === null）拒绝执行（409）；brief 正文落私有临时目录并在 finally 清理；
// hub run 单例占位（jobs.findActive("hub-run")），以可取消的长作业运行。
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loads, type PyValue } from "@themis/base/pyjson";
import { redactSecrets } from "@themis/base/secrets";
import { errorResponse } from "./envelope.ts";
import {
  displayArgv,
  elapsedMsOf,
  envelopeBody,
  envelopeStatusResponse,
  messagesOf,
  runResponse,
  timeoutEnvelope,
  type KernelEnvelope,
} from "./kernelenvelope.ts";
import type { KernelRunner } from "./kernel.ts";
import { JobConflictError, jobView, markRunning, settle, type JobRecord, type JobTable } from "./jobs.ts";
import type { Route, RouteInput } from "./routes.ts";

export const HUB_TASK_CREATE_TIMEOUT_SECONDS = 30;
export const HUB_RUN_JOB_SECONDS = 10800;

const HUB_TASK_RE = /^T[0-9]{3,6}$/u;
const HUB_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,40}$/u;
const HUB_TIERS = ["L1", "L2"] as const;
const HUB_JEV_MODES = ["off", "advisory", "gating"] as const;
const TASK_CREATE_KEYS = new Set([
  "task",
  "slug",
  "title",
  "brief",
  "tier",
  "after",
  "jev",
  "no_jev",
  "cap_usd",
  "cap_tokens",
]);
const HUB_RUN_KEYS = new Set(["task", "parallel", "max_steps", "idle_exit", "no_restart"]);

export interface HubWorkflowRoutesState {
  readonly repo: string | null;
  readonly runner: KernelRunner;
  readonly jobs: JobTable;
}

function exact(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`);
}

function toPyValue(value: unknown): PyValue {
  return loads(JSON.stringify(value));
}

function cleanLine(value: unknown, lo: number, hi: number): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const points = [...trimmed];
  if (points.length < lo || points.length > hi) return false;
  for (const point of [...value]) {
    const code = point.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) return false;
    if (code >= 0xd800 && code <= 0xdfff) return false;
  }
  return true;
}

function cleanBrief(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  const points = [...trimmed];
  if (points.length < 1 || points.length > 50_000) return false;
  for (const point of [...value]) {
    const code = point.codePointAt(0) ?? 0;
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code <= 0x1f || code === 0x7f) return false;
    if (code >= 0xd800 && code <= 0xdfff) return false;
  }
  return true;
}

function parseAfter(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return "";
    const parts = trimmed.split(",").map((part) => part.trim());
    if (parts.some((part) => !HUB_TASK_RE.test(part))) return null;
    return parts.join(",");
  }
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      if (typeof item !== "string" || !HUB_TASK_RE.test(item)) return null;
      parts.push(item);
    }
    return parts.join(",");
  }
  return null;
}

async function readJsonBody(input: RouteInput): Promise<Record<string, unknown> | null> {
  let raw = input.body;
  if (raw === undefined && !input.request.bodyUsed) {
    try {
      raw = await input.request.json();
    } catch {
      return null;
    }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function outputLines(stdout: string): string[] {
  return stdout
    .split(/\r?\n/u)
    .filter((line) => line.length > 0)
    .map((line) => redactSecrets(line));
}

function sanitizeBriefCommand(argv: readonly string[]): string[] {
  return displayArgv(argv.map((arg) => (arg.startsWith("--brief=") ? "--brief=<brief>" : arg)));
}

function jsonEnvelope(envelope: KernelEnvelope): Record<string, unknown> {
  return JSON.parse(envelopeBody(envelope)) as Record<string, unknown>;
}

function serviceEnvelope(argv: readonly string[], message: string): Record<string, unknown> {
  return {
    ok: false,
    exit_code: null,
    data: null,
    output: [],
    messages: [`ERROR: ${message}`],
    command: displayArgv(argv),
    elapsed_ms: 0,
  };
}

function busy(message: string): Response {
  const response = errorResponse(503, message);
  response.headers.set("retry-after", "2");
  return response;
}

function jobResponse(record: JobRecord): Response {
  return new Response(`${JSON.stringify(jobView(record))}\n`, {
    status: 201,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function runHubJob(runner: KernelRunner, record: JobRecord, argv: readonly string[]): Promise<void> {
  const outcome = await runner.run(argv, record.timeoutSeconds, record.controller.signal, {
    onStart: () => markRunning(record, Date.now()),
  });
  const now = Date.now();
  if (outcome.kind === "completed") {
    const exitCode = outcome.result.exit_code ?? 0;
    const envelope: KernelEnvelope = {
      ok: exitCode === 0,
      exitCode,
      data: null,
      output: outputLines(outcome.stdout),
      messages: messagesOf(outcome.stderr),
      command: displayArgv(argv),
      elapsedMs: elapsedMsOf(outcome.result.wall_seconds),
    };
    settle(record, exitCode === 0 ? "succeeded" : "failed", exitCode === 0 ? null : "exit", jsonEnvelope(envelope), now);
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

export function hubWorkflowRoutes(
  state: HubWorkflowRoutesState,
  timeouts: Readonly<Record<string, number>> = {},
): readonly Route[] {
  const taskTimeout = timeouts["api.hub.tasks.create"] ?? HUB_TASK_CREATE_TIMEOUT_SECONDS;
  const runTimeout = timeouts["job.hub-run"] ?? HUB_RUN_JOB_SECONDS;

  return [
    {
      name: "api.hub.tasks.create",
      method: "POST",
      pattern: exact("/api/v1/hub/tasks"),
      handle: async (_state, _params, input) => {
        if (state.repo === null) {
          return errorResponse(409, "全局配置模式未绑定仓库，无法新建主任务");
        }
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        for (const key of Object.keys(body)) {
          if (!TASK_CREATE_KEYS.has(key)) return errorResponse(400, "请求体含有未知键");
        }
        const task = body["task"];
        const slug = body["slug"];
        const title = body["title"];
        const brief = body["brief"];
        if (typeof task !== "string" || !HUB_TASK_RE.test(task)) return errorResponse(400, "task 不合法");
        if (typeof slug !== "string" || !HUB_SLUG_RE.test(slug)) return errorResponse(400, "slug 不合法");
        if (!cleanLine(title, 1, 200)) return errorResponse(400, "title 不合法");
        if (!cleanBrief(brief)) return errorResponse(400, "brief 不合法");

        const tierRaw = body["tier"];
        if (tierRaw !== undefined && (typeof tierRaw !== "string" || !(HUB_TIERS as readonly string[]).includes(tierRaw))) {
          return errorResponse(400, "tier 不合法");
        }
        const afterParsed = parseAfter(body["after"]);
        if (afterParsed === null) return errorResponse(400, "after 不合法");
        const jevRaw = body["jev"];
        if (jevRaw !== undefined && (typeof jevRaw !== "string" || !(HUB_JEV_MODES as readonly string[]).includes(jevRaw))) {
          return errorResponse(400, "jev 不合法");
        }
        const noJevRaw = body["no_jev"];
        if (noJevRaw !== undefined && typeof noJevRaw !== "boolean") {
          return errorResponse(400, "no_jev 不合法");
        }
        if (noJevRaw === true && jevRaw !== undefined && jevRaw !== "off") {
          return errorResponse(400, "no_jev 与 jev 不能同时启用");
        }
        const capUsdRaw = body["cap_usd"];
        if (capUsdRaw !== undefined && (typeof capUsdRaw !== "number" || !Number.isFinite(capUsdRaw) || capUsdRaw <= 0)) {
          return errorResponse(400, "cap_usd 不合法");
        }
        const capTokensRaw = body["cap_tokens"];
        if (capTokensRaw !== undefined && (typeof capTokensRaw !== "number" || !Number.isInteger(capTokensRaw) || capTokensRaw <= 0)) {
          return errorResponse(400, "cap_tokens 不合法");
        }

        const tempDir = mkdtempSync(join(tmpdir(), "themis-ui-brief-"));
        try {
          try {
            chmodSync(tempDir, 0o700);
          } catch {
            // Best-effort on Windows
          }
          const briefPath = join(tempDir, "brief.md");
          writeFileSync(briefPath, brief, { encoding: "utf8", mode: 0o600 });
          const argv = [
            "hub",
            "task",
            "new",
            task,
            `--slug=${slug}`,
            `--title=${title.trim()}`,
            `--brief=${briefPath}`,
            ...(tierRaw !== undefined ? [`--tier=${tierRaw}`] : []),
            ...(afterParsed !== undefined && afterParsed.length > 0 ? [`--after=${afterParsed}`] : []),
            ...(jevRaw !== undefined ? [`--jev=${jevRaw}`] : []),
            ...(noJevRaw === true ? ["--no-jev"] : []),
            ...(capUsdRaw !== undefined ? [`--cap-usd=${String(capUsdRaw)}`] : []),
            ...(capTokensRaw !== undefined ? [`--cap-tokens=${String(capTokensRaw)}`] : []),
          ];
          const outcome = await state.runner.run(argv, taskTimeout, input.request.signal);
          if (outcome.kind !== "completed") return runResponse(sanitizeBriefCommand(argv), outcome, taskTimeout);
          const lines = outputLines(outcome.stdout);
          const exitCode = outcome.result.exit_code;
          const ok = exitCode === 0;
          return envelopeStatusResponse(
            {
              ok,
              exitCode,
              data: ok ? toPyValue({ task, output: lines }) : null,
              output: lines,
              messages: messagesOf(outcome.stderr),
              command: sanitizeBriefCommand(argv),
              elapsedMs: elapsedMsOf(outcome.result.wall_seconds),
            },
            200,
          );
        } finally {
          rmSync(tempDir, { recursive: true, force: true });
        }
      },
    },
    {
      name: "api.hub.run",
      method: "POST",
      pattern: exact("/api/v1/hub/run"),
      handle: async (_state, _params, input) => {
        if (state.repo === null) {
          return errorResponse(409, "全局配置模式未绑定仓库，无法启动 Hub 调度");
        }
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        for (const key of Object.keys(body)) {
          if (!HUB_RUN_KEYS.has(key)) return errorResponse(400, "请求体含有未知键");
        }
        const taskRaw = body["task"];
        if (taskRaw !== undefined && (typeof taskRaw !== "string" || !HUB_TASK_RE.test(taskRaw))) {
          return errorResponse(400, "task 不合法");
        }
        const parallelRaw = body["parallel"];
        if (parallelRaw !== undefined && (typeof parallelRaw !== "number" || !Number.isInteger(parallelRaw) || parallelRaw < 1 || parallelRaw > 16)) {
          return errorResponse(400, "parallel 不合法");
        }
        const maxStepsRaw = body["max_steps"];
        if (maxStepsRaw !== undefined && (typeof maxStepsRaw !== "number" || !Number.isInteger(maxStepsRaw) || maxStepsRaw < 1 || maxStepsRaw > 10_000)) {
          return errorResponse(400, "max_steps 不合法");
        }
        const idleExitRaw = body["idle_exit"];
        if (idleExitRaw !== undefined && (typeof idleExitRaw !== "number" || !Number.isFinite(idleExitRaw) || idleExitRaw < 0)) {
          return errorResponse(400, "idle_exit 不合法");
        }
        const noRestartRaw = body["no_restart"];
        if (noRestartRaw !== undefined && typeof noRestartRaw !== "boolean") {
          return errorResponse(400, "no_restart 不合法");
        }
        if (state.jobs.findActive("hub-run") !== null) {
          return errorResponse(409, "已经有一个 Hub 调度在运行");
        }
        if (state.jobs.findActive("self-iterate") !== null) {
          return errorResponse(409, "当前有自我迭代任务在运行，无法同时启动 Hub 调度");
        }
        if (!state.runner.canAccept()) return busy("服务繁忙，请稍后重试");
        const argv = [
          "hub",
          "run",
          ...(taskRaw !== undefined ? [`--task=${taskRaw}`] : []),
          ...(parallelRaw !== undefined ? [`--parallel=${String(parallelRaw)}`] : []),
          ...(maxStepsRaw !== undefined ? [`--max-steps=${String(maxStepsRaw)}`] : []),
          ...(idleExitRaw !== undefined ? [`--idle-exit=${String(idleExitRaw)}`] : []),
          ...(noRestartRaw === true ? ["--no-restart"] : []),
        ];
        let job: JobRecord | null;
        try {
          job = state.jobs.create("hub-run", argv, runTimeout, Date.now());
        } catch (error) {
          if (error instanceof JobConflictError) return errorResponse(409, error.message);
          throw error;
        }
        if (job === null) return busy("作业表已满，请稍后重试");
        job.exited = runHubJob(state.runner, job, argv);
        job.run = job.exited;
        return jobResponse(job);
      },
    },
  ];
}
