import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTempDir } from "@themis/base/fsutil";
import { EXE_SEARCH_GUARD } from "@themis/base/harden";
import type { PyDict } from "@themis/base/pyjson";
import { cmpCodePoints } from "@themis/base/pyre";
import { runSupervised } from "@themis/base/supervise";
import { GIT_REDIRECT_VARS } from "./repo.ts";

const WIN = process.platform === "win32";

export const FALLBACK_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
/** Credentials and git redirects that are not forwarded to worker or check subprocesses by default. */
export const DEFAULT_ENV_REMOVE = [
  "THEMIS_DECISIONS_API_KEY",
  "TYPESAFE_API_KEY",
  "GITHUB_TOKEN", "GH_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GITLAB_TOKEN",
  "GL_TOKEN", "CI_JOB_TOKEN", "BITBUCKET_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN",
  "YARN_NPM_AUTH_TOKEN", "PYPI_TOKEN", "TWINE_USERNAME", "TWINE_PASSWORD", "CARGO_REGISTRY_TOKEN",
  "GEM_HOST_API_KEY", "NUGET_API_KEY", "SSH_AUTH_SOCK", "SSH_AGENT_PID", "VAULT_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
];

function names(config: PyDict, key: string): string[] {
  const value = config.get(key);
  return Array.isArray(value) ? value.map((name) => String(name).toUpperCase()) : [];
}

/** Snapshot process.env with Windows uppercase normalization. */
export function pyEnviron(): Map<string, string> {
  const environ = new Map<string, string>();
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) environ.set(WIN ? name.toUpperCase() : name, value);
  }
  return environ;
}

/** Build sanitized child environment and return [env, removedNamesSorted]. */
export function childEnv(config: PyDict, extra: ReadonlyMap<string, string> | null = null): [Map<string, string>, string[]] {
  const keep = new Set(names(config, "env_keep"));
  const remove = new Set([...DEFAULT_ENV_REMOVE, ...names(config, "env_remove")]);
  const env = new Map<string, string>();
  const removed: string[] = [];
  for (const [name, value] of pyEnviron()) {
    const upper = name.toUpperCase();
    if (upper === "TYPESAFE_API_KEY" || upper === "THEMIS_DECISIONS_API_KEY" || GIT_REDIRECT_VARS.has(upper) || (remove.has(upper) && !keep.has(upper))) {
      removed.push(name);
      continue;
    }
    env.set(name, value);
  }
  env.set("GIT_TERMINAL_PROMPT", "0");
  env.set("GCM_INTERACTIVE", "never");
  if (!env.has("PYTHONDONTWRITEBYTECODE")) env.set("PYTHONDONTWRITEBYTECODE", "1");
  if (!env.has("PYTHONUTF8")) env.set("PYTHONUTF8", "1");
  for (const [name, value] of extra ?? []) {
    if (name.toUpperCase() === "TYPESAFE_API_KEY" || name.toUpperCase() === "THEMIS_DECISIONS_API_KEY") continue;
    env.set(name, value);
  }
  if (WIN) env.set(EXE_SEARCH_GUARD, "1");
  return [env, removed.sort(cmpCodePoints)];
}

export interface CaptureOptions {
  readonly cwd?: string | null;
  readonly env?: ReadonlyMap<string, string> | null;
  readonly timeout?: number;
}

const decodeReplace = (path: string): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(readFileSync(path));

function spawnFailure(text: string): [number, string, string] {
  const match = /^([A-Za-z]+Error): /u.exec(text);
  if (match === null) return [126, "", text];
  return [match[1] === "FileNotFoundError" ? 127 : 126, "", text.slice(match[0].length)];
}

/** Run a short command and capture stdout/stderr without forwarding stdin. */
export async function runCapture(cmd: readonly string[], options: CaptureOptions = {}): Promise<[number, string, string]> {
  const timeout = options.timeout ?? 60;
  const dir = mkdtempSync(join(tmpdir(), "themis-capture-"));
  try {
    const env = options.env
      ? [...options.env]
      : Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined);
    const result = await runSupervised(cmd, {
      cwd: options.cwd ?? process.cwd(),
      env,
      stdout: { path: join(dir, "stdout"), how: "create-new" },
      stderr: { path: join(dir, "stderr"), how: "create-new" },
      timeout,
      grace: 0,
      handleSignals: false,
    });
    if (result.spawn_error !== null) return spawnFailure(result.spawn_error);
    if (result.timed_out) return [124, "", `timeout after ${timeout}s`];
    return [result.exit_code as number, decodeReplace(join(dir, "stdout")), decodeReplace(join(dir, "stderr"))];
  } finally {
    await removeTempDir(dir);
  }
}
