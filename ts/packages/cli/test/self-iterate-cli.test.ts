import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CLI_ENTRY = resolve(fileURLToPath(import.meta.url), "../../src/main.ts");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeEnv(configHome: string): Record<string, string> {
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === "string"));
  delete env["THEMIS_LIVE_PLAN"];
  delete env["THEMIS_PROVIDER_PROFILE"];
  delete env["THEMIS_QUALIFICATION"];
  delete env["QUIZS_LIVE_PLAN"];
  delete env["QUIZS_PROVIDER_PROFILE"];
  delete env["QUIZS_QUALIFICATION"];
  env["THEMIS_CONFIG_HOME"] = configHome;
  return env;
}

function runCli(args: readonly string[], env: Record<string, string>, cwd?: string) {
  return spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 45_000,
    windowsHide: true,
  });
}

function initGitRepo(repo: string): void {
  mkdirSync(repo, { recursive: true });
  for (const args of [
    ["init", "-q", repo],
    ["-C", repo, "config", "user.email", "cli-self-iterate@example.invalid"],
    ["-C", repo, "config", "user.name", "CLI Self Iterate"],
  ]) {
    expect(spawnSync("git", args, { encoding: "utf8", windowsHide: true }).status).toBe(0);
  }
  writeFileSync(
    join(repo, ".gitignore"),
    ".agent/runs/\n.agent/mailbox/\n.agent/self-iterate/\n.agent/dispatch.local.json\n.agent/config-history/\n",
    "utf8",
  );
  writeFileSync(join(repo, "README.md"), "# CLI Self-Iterate Repo\n", "utf8");
  mkdirSync(join(repo, "src"), { recursive: true });
  writeFileSync(join(repo, "src", "feature.ts"), "// TODO: add validation\nexport const f = 1;\n", "utf8");
  mkdirSync(join(repo, ".agent"), { recursive: true });
  writeFileSync(join(repo, ".agent", "dispatch.config.json"), "{}\n", "utf8");
  expect(spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8", windowsHide: true }).status).toBe(0);
  expect(spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8", windowsHide: true }).status).toBe(0);
}

describe("M4: CLI self-iterate commands & config set self_iterate.* round-trip", () => {
  test("readiness, discover, start (blocked on unconfigured & missing Key 2), status, stop, and usage errors", () => {
    const tmp = makeTempDir("tt-cli-si-");
    const configHome = join(tmp, "config-home");
    const repo = join(tmp, "repo");
    const env = makeEnv(configHome);
    initGitRepo(repo);

    // 1. readiness --json on unconfigured repo -> exit 3 (EXIT_BLOCKED), strictly read-only
    const rUn = runCli(["self-iterate", "readiness", "--repo", repo, "--json"], env, tmp);
    expect(rUn.status, rUn.stderr).toBe(3);
    const rUnJson = JSON.parse(rUn.stdout) as {
      ready: boolean;
      mode: string;
      roles: Array<{ post: string }>;
      next_steps: string[];
    };
    expect(rUnJson.ready).toBe(false);
    expect(rUnJson.mode).toBe("unconfigured");
    expect(rUnJson.roles.length).toBe(6);
    expect(rUnJson.next_steps.length).toBeGreaterThan(0);
    expect(existsSync(join(repo, ".agent", "mailbox"))).toBe(false);

    // 2. discover --json -> exit 0 with deterministic committed candidates
    const disc = runCli(["self-iterate", "discover", "--repo", repo, "--limit", "5", "--json"], env, tmp);
    expect(disc.status, disc.stderr).toBe(0);
    const discJson = JSON.parse(disc.stdout) as {
      ok: boolean;
      count: number;
      candidates: Array<{ id: string; target_files: string[] }>;
    };
    expect(discJson.ok).toBe(true);
    expect(discJson.count).toBeGreaterThanOrEqual(1);
    expect(discJson.candidates.some((c) => c.target_files.includes("src/feature.ts"))).toBe(true);

    // 3. start --json on unconfigured repo -> exit 3 (EXIT_BLOCKED), persists state.json, leaves git status clean
    const startBlocked = runCli(["self-iterate", "start", "--repo", repo, "--max-rounds", "2", "--json"], env, tmp);
    expect(startBlocked.status, startBlocked.stderr).toBe(3);
    const startJson = JSON.parse(startBlocked.stdout) as { status: string; stop_reason: string };
    expect(startJson.status).toBe("blocked");
    expect(startJson.stop_reason).toBe("readiness_blocked");
    expect(existsSync(join(repo, ".agent", "self-iterate", "state.json"))).toBe(true);
    const porcelain = spawnSync("git", ["-C", repo, "status", "--porcelain"], { encoding: "utf8", windowsHide: true });
    expect(porcelain.stdout.trim()).toBe("");

    // 4. start --allow-kernel-modify without Key 2 -> exit 3 (missing_kernel_key2)
    const startKey2 = runCli(["self-iterate", "start", "--repo", repo, "--allow-kernel-modify", "--json"], env, tmp);
    expect(startKey2.status, startKey2.stderr).toBe(3);
    const startKey2Json = JSON.parse(startKey2.stdout) as { status: string; stop_reason: string };
    expect(startKey2Json.status).toBe("blocked");
    expect(startKey2Json.stop_reason).toBe("missing_kernel_key2");

    // 5. stop --json -> writes .stop marker & status --json reports stop_requested: true
    const stopRes = runCli(["self-iterate", "stop", "--repo", repo, "--json"], env, tmp);
    expect(stopRes.status, stopRes.stderr).toBe(0);
    const stopJson = JSON.parse(stopRes.stdout) as { ok: boolean; stop_requested: boolean; stop_file: string };
    expect(stopJson.ok).toBe(true);
    expect(stopJson.stop_requested).toBe(true);
    expect(existsSync(stopJson.stop_file)).toBe(true);

    const statusRes = runCli(["self-iterate", "status", "--repo", repo, "--json"], env, tmp);
    expect(statusRes.status, statusRes.stderr).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as {
      state: { stop_reason: string };
      readiness: { ready: boolean };
      stop_requested: boolean;
    };
    expect(statusJson.stop_requested).toBe(true);
    expect(statusJson.state.stop_reason).toBe("missing_kernel_key2");
    expect(statusJson.readiness.ready).toBe(false);

    // 6. Invalid CLI flags & unknown subcommand -> exit 2 (EXIT_USAGE)
    expect(runCli(["self-iterate", "start", "--repo", repo, "--max-rounds", "99"], env, tmp).status).toBe(2);
    expect(runCli(["self-iterate", "start", "--repo", repo, "--tier", "L9"], env, tmp).status).toBe(2);
    expect(runCli(["self-iterate", "unknown-cmd"], env, tmp).status).toBe(2);
  }, 60_000);

  test("config set self_iterate.* and config validate --json round-trip via CLI", () => {
    const tmp = makeTempDir("tt-cli-si-cfg-");
    const configHome = join(tmp, "config-home");
    const repo = join(tmp, "repo");
    const env = makeEnv(configHome);
    initGitRepo(repo);

    for (const [k, v] of [
      ["self_iterate.enabled", "true"],
      ["self_iterate.allow_kernel_modification", "true"],
      ["self_iterate.default_tier", "L1"],
      ["self_iterate.max_rounds", "4"],
      ["self_iterate.max_consecutive_failures", "2"],
      ["self_iterate.total_cap_usd", "8.5"],
      ["self_iterate.total_cap_tokens", "100000"],
      ["self_iterate.max_wall_seconds", "1800"],
    ] as const) {
      const res = runCli(["--repo", repo, "config", "set", k, v, "--yes"], env, tmp);
      expect(res.status, `${k}=${v}: ${res.stderr}`).toBe(0);
    }

    const val = runCli(["--repo", repo, "config", "validate", "--json"], env, tmp);
    expect(val.status, val.stderr).toBe(0);
    const valJson = JSON.parse(val.stdout) as { valid: boolean; errors: string[] };
    expect(valJson.valid).toBe(true);
    expect(valJson.errors).toEqual([]);

    const saved = JSON.parse(readFileSync(join(repo, ".agent", "dispatch.config.json"), "utf8")) as {
      self_iterate: Record<string, unknown>;
    };
    expect(saved.self_iterate["enabled"]).toBe(true);
    expect(saved.self_iterate["allow_kernel_modification"]).toBe(true);
    expect(saved.self_iterate["default_tier"]).toBe("L1");
    expect(saved.self_iterate["max_rounds"]).toBe(4);
  }, 45_000);
});
