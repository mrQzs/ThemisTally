// 自我迭代闭环路由：status / discover / start / stop。
// 全局配置模式（repo === null）拒绝执行（409）；start 以扩展作业 kind="self-iterate" 占位并受 JobTable 与 hub-run 互斥锁保护。
import { redactJson, redactSecrets } from "@themis/base/secrets";
import { errorResponse } from "./envelope.ts";
import type { KernelRunner } from "./kernel.ts";
import {
  displayArgv,
  elapsedMsOf,
  envelopeBody,
  messagesOf,
  parseJsonData,
  runResponse,
  timeoutEnvelope,
  type KernelEnvelope,
} from "./kernelenvelope.ts";
import { JobConflictError, jobView, markRunning, settle, type JobRecord, type JobTable } from "./jobs.ts";
import type { Route, RouteInput } from "./routes.ts";

export const SELF_ITERATE_JOB_SECONDS = 10_800;
export const SELF_ITERATE_TIMEOUT_SECONDS = {
  status: 30,
  discover: 120,
  stop: 30,
} as const;

const DISCOVER_KEYS = new Set(["limit"]);
const START_KEYS = new Set([
  "max_rounds",
  "tier",
  "max_failures",
  "cap_usd",
  "cap_tokens",
  "max_wall_seconds",
  "allow_kernel_modify",
  "allow_dirty_repo",
  "allow_dirty_kernel",
  "resume",
  "dry_run",
]);
const SELF_ITERATE_TIERS = ["L1", "L2"] as const;

export interface SelfIterateRoutesState {
  readonly repo: string | null;
  readonly runner: KernelRunner;
  readonly jobs: JobTable;
}

function exact(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`);
}

async function readJsonBody(input: RouteInput): Promise<Record<string, unknown> | null> {
  let raw = input.body;
  if (raw === undefined && input.request !== undefined && !input.request.bodyUsed) {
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

function resultEnvelope(
  argv: readonly string[],
  exitCode: number,
  wallSeconds: number,
  stdout: string,
  stderr: string,
): Record<string, unknown> {
  const parsed = parseJsonData(stdout);
  const data = parsed === undefined ? null : redactJson(parsed, undefined);
  const output = parsed === undefined ? outputLines(stdout) : [];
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
  return new Response(`${JSON.stringify(jobView(record))}\n`, {
    status: 201,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function runSelfIterateJob(runner: KernelRunner, record: JobRecord, argv: readonly string[]): Promise<void> {
  const outcome = await runner.run(argv, record.timeoutSeconds, record.controller.signal, {
    onStart: () => markRunning(record, Date.now()),
  });
  const now = Date.now();
  if (outcome.kind === "completed") {
    const exitCode = outcome.result.exit_code ?? 0;
    settle(
      record,
      exitCode === 0 ? "succeeded" : "failed",
      exitCode === 0 ? null : "exit",
      resultEnvelope(argv, exitCode, outcome.result.wall_seconds, outcome.stdout, outcome.stderr),
      now,
    );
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

export function selfIterateRoutes(
  state: SelfIterateRoutesState,
  timeouts: Readonly<Record<string, number>> = {},
): readonly Route[] {
  const statusTimeout = timeouts["api.self-iterate.status"] ?? SELF_ITERATE_TIMEOUT_SECONDS.status;
  const discoverTimeout = timeouts["api.self-iterate.discover"] ?? SELF_ITERATE_TIMEOUT_SECONDS.discover;
  const stopTimeout = timeouts["api.self-iterate.stop"] ?? SELF_ITERATE_TIMEOUT_SECONDS.stop;
  const jobTimeout = timeouts["job.self-iterate"] ?? SELF_ITERATE_JOB_SECONDS;

  return [
    {
      name: "api.self-iterate.status",
      method: "GET",
      pattern: exact("/api/v1/self-iterate/status"),
      handle: async (_state, _params, input) => {
        if (state.repo === null) {
          return errorResponse(409, "全局配置模式未绑定仓库，无法查看自我迭代状态");
        }
        const argv = ["self-iterate", "status", "--json"];
        const signal = input?.request?.signal ?? new AbortController().signal;
        const outcome = await state.runner.run(argv, statusTimeout, signal);
        return runResponse(argv, outcome, statusTimeout);
      },
    },
    {
      name: "api.self-iterate.discover",
      method: "POST",
      pattern: exact("/api/v1/self-iterate/discover"),
      handle: async (_state, _params, input) => {
        if (state.repo === null) {
          return errorResponse(409, "全局配置模式未绑定仓库，无法发现自我迭代任务");
        }
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        for (const key of Object.keys(body)) {
          if (!DISCOVER_KEYS.has(key)) return errorResponse(400, "请求体含有未知键");
        }
        const limitRaw = body["limit"];
        if (limitRaw !== undefined && (typeof limitRaw !== "number" || !Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100)) {
          return errorResponse(400, "limit 不合法");
        }
        const argv = [
          "self-iterate",
          "discover",
          "--json",
          ...(limitRaw !== undefined ? ["--limit", String(limitRaw)] : []),
        ];
        const signal = input?.request?.signal ?? new AbortController().signal;
        const outcome = await state.runner.run(argv, discoverTimeout, signal);
        return runResponse(argv, outcome, discoverTimeout);
      },
    },
    {
      name: "api.self-iterate.start",
      method: "POST",
      pattern: exact("/api/v1/self-iterate/start"),
      handle: async (_state, _params, input) => {
        if (state.repo === null) {
          return errorResponse(409, "全局配置模式未绑定仓库，无法启动自我迭代");
        }
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        for (const key of Object.keys(body)) {
          if (!START_KEYS.has(key)) return errorResponse(400, "请求体含有未知键");
        }
        const maxRoundsRaw = body["max_rounds"];
        if (maxRoundsRaw !== undefined && (typeof maxRoundsRaw !== "number" || !Number.isInteger(maxRoundsRaw) || maxRoundsRaw < 1 || maxRoundsRaw > 50)) {
          return errorResponse(400, "max_rounds 不合法");
        }
        const tierRaw = body["tier"];
        if (tierRaw !== undefined && (typeof tierRaw !== "string" || !(SELF_ITERATE_TIERS as readonly string[]).includes(tierRaw))) {
          return errorResponse(400, "tier 不合法");
        }
        const maxFailuresRaw = body["max_failures"];
        if (maxFailuresRaw !== undefined && (typeof maxFailuresRaw !== "number" || !Number.isInteger(maxFailuresRaw) || maxFailuresRaw < 1 || maxFailuresRaw > 10)) {
          return errorResponse(400, "max_failures 不合法");
        }
        const capUsdRaw = body["cap_usd"];
        if (capUsdRaw !== undefined && (typeof capUsdRaw !== "number" || !Number.isFinite(capUsdRaw) || capUsdRaw <= 0)) {
          return errorResponse(400, "cap_usd 不合法");
        }
        const capTokensRaw = body["cap_tokens"];
        if (capTokensRaw !== undefined && (typeof capTokensRaw !== "number" || !Number.isInteger(capTokensRaw) || capTokensRaw <= 0)) {
          return errorResponse(400, "cap_tokens 不合法");
        }
        const maxWallSecondsRaw = body["max_wall_seconds"];
        if (
          maxWallSecondsRaw !== undefined
          && (typeof maxWallSecondsRaw !== "number" || !Number.isInteger(maxWallSecondsRaw) || maxWallSecondsRaw < 60 || maxWallSecondsRaw > 86_400)
        ) {
          return errorResponse(400, "max_wall_seconds 不合法");
        }
        for (const flagKey of ["allow_kernel_modify", "allow_dirty_repo", "allow_dirty_kernel", "resume", "dry_run"] as const) {
          const val = body[flagKey];
          if (val !== undefined && typeof val !== "boolean") {
            return errorResponse(400, `${flagKey} 不合法`);
          }
        }

        if (state.jobs.findActive("self-iterate") !== null) {
          return errorResponse(409, "已经有一个自我迭代任务在运行");
        }
        if (state.jobs.findActive("hub-run") !== null) {
          return errorResponse(409, "当前有 Hub 调度在运行，无法同时启动自我迭代");
        }
        if (!state.runner.canAccept()) return busy("服务繁忙，请稍后重试");

        const argv: string[] = ["self-iterate", "start", "--json"];
        if (maxRoundsRaw !== undefined) argv.push("--max-rounds", String(maxRoundsRaw));
        if (tierRaw !== undefined) argv.push("--tier", tierRaw);
        if (maxFailuresRaw !== undefined) argv.push("--max-failures", String(maxFailuresRaw));
        if (capUsdRaw !== undefined) argv.push("--cap-usd", String(capUsdRaw));
        if (capTokensRaw !== undefined) argv.push("--cap-tokens", String(capTokensRaw));
        if (maxWallSecondsRaw !== undefined) argv.push("--max-wall-seconds", String(maxWallSecondsRaw));
        if (body["allow_kernel_modify"] === true) argv.push("--allow-kernel-modify");
        if (body["allow_dirty_repo"] === true) argv.push("--allow-dirty-repo");
        if (body["allow_dirty_kernel"] === true) argv.push("--allow-dirty-kernel");
        if (body["resume"] === true) argv.push("--resume");
        if (body["dry_run"] === true) argv.push("--dry-run");

        let job: JobRecord | null;
        try {
          job = state.jobs.create("self-iterate", argv, jobTimeout, Date.now());
        } catch (error) {
          if (error instanceof JobConflictError) return errorResponse(409, error.message);
          throw error;
        }
        if (job === null) return busy("作业表已满，请稍后重试");
        job.exited = runSelfIterateJob(state.runner, job, argv);
        job.run = job.exited;
        return jobResponse(job);
      },
    },
    {
      name: "api.self-iterate.stop",
      method: "POST",
      pattern: exact("/api/v1/self-iterate/stop"),
      handle: async (_state, _params, input) => {
        if (state.repo === null) {
          return errorResponse(409, "全局配置模式未绑定仓库，无法停止自我迭代");
        }
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        if (Object.keys(body).length > 0) return errorResponse(400, "请求体含有未知键");
        const argv = ["self-iterate", "stop", "--json"];
        const signal = input?.request?.signal ?? new AbortController().signal;
        const outcome = await state.runner.run(argv, stopTimeout, signal);
        return runResponse(argv, outcome, stopTimeout);
      },
    },
  ];
}
