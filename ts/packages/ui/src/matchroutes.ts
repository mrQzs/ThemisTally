import { loads, type PyValue } from "@themis/base/pyjson";
import {
  CAPABILITY_DIMENSIONS,
  DEFAULT_MATCH_ANSWERS,
  MATCH_QUESTIONNAIRE,
  parseMatchAnswers,
} from "@themis/config/matcher";
import { errorResponse } from "./envelope.ts";
import type { RunKernel } from "./kernel.ts";
import { completedResponse, runResponse } from "./kernelenvelope.ts";
import { MATCH_QUESTIONNAIRE_ALLOW, MATCH_RECOMMEND_ALLOW } from "./redaction.ts";
import type { Route, RouteInput } from "./routes.ts";
import { executeConfirmedWrite, WRITE_TIMEOUT, type WriteRoutesState } from "./writeroutes.ts";

export interface MatchRoutesState {
  readonly runner: RunKernel;
  readonly writeState?: WriteRoutesState | undefined;
  readonly writeTimeout?: number | undefined;
}

export const MATCH_KERNEL_ROUTE_NAMES = [
  "api.match.recommend",
  "api.match.apply",
  "api.roles.apply_all",
] as const;

const MATCH_TIMEOUT = 30;
const SCOPES = new Set(["all", "hub", "dispatcher"]);

function exact(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`);
}

function toPyValue(value: unknown): PyValue {
  return loads(JSON.stringify(value));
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

function stripConfirmation(body: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "confirmation") continue;
    args[key] = value;
  }
  return args;
}

export function matchRoutes(state: MatchRoutesState): readonly Route[] {
  const writeTimeout = state.writeTimeout ?? WRITE_TIMEOUT;
  return [
    {
      name: "api.match.questionnaire",
      method: "GET",
      pattern: exact("/api/v1/match/questionnaire"),
      handle: async () => {
        const started = Date.now();
        const payload = toPyValue({
          questions: MATCH_QUESTIONNAIRE,
          defaults: DEFAULT_MATCH_ANSWERS,
          dimensions: CAPABILITY_DIMENSIONS,
        });
        return completedResponse({
          argv: ["config", "role", "match", "--questionnaire"],
          exitCode: 0,
          wallSeconds: Math.max(0, (Date.now() - started) / 1000),
          stdout: "",
          stderr: "",
          json: false,
          synthetic: payload,
          allow: MATCH_QUESTIONNAIRE_ALLOW,
        });
      },
    },
    {
      name: "api.match.recommend",
      method: "POST",
      pattern: exact("/api/v1/match/recommend"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        let answers;
        try {
          answers = parseMatchAnswers(body["answers"] ?? DEFAULT_MATCH_ANSWERS);
        } catch {
          return errorResponse(400, "answers 参数不合格");
        }
        const scopeRaw = body["scope"] ?? "all";
        if (typeof scopeRaw !== "string" || !SCOPES.has(scopeRaw)) {
          return errorResponse(400, "scope 只接受 all、hub 或 dispatcher");
        }
        const includeAllRaw = body["include_all_dispatcher"] ?? false;
        if (typeof includeAllRaw !== "boolean") {
          return errorResponse(400, "include_all_dispatcher 必须是布尔值");
        }
        const argv = [
          "config",
          "role",
          "match",
          `--answers=${JSON.stringify(answers)}`,
          `--scope=${scopeRaw}`,
          ...(includeAllRaw ? ["--include-all-dispatcher"] : []),
          "--json",
        ];
        const outcome = await state.runner.run(argv, MATCH_TIMEOUT, input.request.signal);
        if (outcome.kind !== "completed") return runResponse(argv, outcome, MATCH_TIMEOUT);
        return completedResponse({
          argv,
          exitCode: outcome.result.exit_code,
          wallSeconds: outcome.result.wall_seconds,
          stdout: outcome.stdout,
          stderr: outcome.stderr,
          json: true,
          allow: MATCH_RECOMMEND_ALLOW,
        });
      },
    },
    {
      name: "api.match.apply",
      method: "POST",
      pattern: exact("/api/v1/match/apply"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        if (state.writeState === undefined) {
          return errorResponse(500, "写确认状态未初始化");
        }
        return await executeConfirmedWrite(
          state.writeState,
          "role.match",
          stripConfirmation(body),
          body["confirmation"],
          writeTimeout,
        );
      },
    },
    {
      name: "api.roles.apply_all",
      method: "POST",
      pattern: exact("/api/v1/roles/apply-all"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        if (state.writeState === undefined) {
          return errorResponse(500, "写确认状态未初始化");
        }
        return await executeConfirmedWrite(
          state.writeState,
          "role.apply_all",
          stripConfirmation(body),
          body["confirmation"],
          writeTimeout,
        );
      },
    },
  ];
}
