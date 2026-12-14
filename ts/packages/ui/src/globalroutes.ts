import { loads, type PyValue } from "@themis/base/pyjson";
import { hasGlobalCustomizations } from "@themis/config/global-store";
import { completedResponse } from "./kernelenvelope.ts";
import { CONTEXT_ALLOW } from "./redaction.ts";
import type { Route } from "./routes.ts";

export interface GlobalRoutesState {
  readonly repo: string | null;
  readonly configHome: string;
}

function exact(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`);
}

function toPyValue(value: unknown): PyValue {
  return loads(JSON.stringify(value));
}

export function globalRoutes(state: GlobalRoutesState): readonly Route[] {
  return [
    {
      name: "api.context.get",
      method: "GET",
      pattern: exact("/api/v1/context"),
      handle: async () => {
        const started = Date.now();
        const payload = toPyValue({
          mode: state.repo === null ? "global" : "repo",
          repo_root: state.repo,
          config_home: state.configHome,
          bound: state.repo !== null,
          global_has_customizations: hasGlobalCustomizations(state.configHome),
        });
        return completedResponse({
          argv: ["context"],
          exitCode: 0,
          wallSeconds: Math.max(0, (Date.now() - started) / 1000),
          stdout: "",
          stderr: "",
          json: false,
          synthetic: payload,
          allow: CONTEXT_ALLOW,
        });
      },
    },
  ];
}
