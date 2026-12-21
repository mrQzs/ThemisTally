import { afterEach, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CLI_ENTRY = resolve(fileURLToPath(import.meta.url), "../../src/main.ts");
const QUIZS_ENTRY = resolve(fileURLToPath(import.meta.url), "../../../quizs-cli/src/main.ts");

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
  return {
    ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => typeof e[1] === "string")),
    THEMIS_CONFIG_HOME: configHome,
    THEMIS_OAUTH_STUB: "1",
    THEMIS_VAULT_BACKEND: "file",
  };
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
    ["-C", repo, "config", "user.email", "cli-r1r4@example.invalid"],
    ["-C", repo, "config", "user.name", "CLI R1R4"],
  ]) {
    expect(spawnSync("git", args, { encoding: "utf8", windowsHide: true }).status).toBe(0);
  }
  writeFileSync(join(repo, "README.md"), "# CLI R1-R4 Repo\n", "utf8");
  expect(spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8", windowsHide: true }).status).toBe(0);
  expect(spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8", windowsHide: true }).status).toBe(0);
}

describe("M5 Acceptance: End-to-End CLI R1-R4 Flows", () => {
  test("themis auth lifecycle (providers, PKCE + setup-token login, list, usage, refresh, logout) & secret-free outputs", () => {
    const tmp = makeTempDir("tt-cli-r1-");
    const configHome = join(tmp, "config-home");
    const env = makeEnv(configHome);
    const setupToken = "sk-ant-oat01-cli-acceptance-setup-token-1234567890";

    // 1. providers (all 15 account providers incl. custom-api implemented + presets)
    const prov = runCli(["auth", "providers", "--json"], env, tmp);
    expect(prov.status, prov.stderr).toBe(0);
    const provJson = JSON.parse(prov.stdout) as {
      ok: boolean;
      providers: Array<{ id: string; tier1Implemented: boolean }>;
      presets?: Array<{ id: string; provider: string }>;
    };
    expect(provJson.ok).toBe(true);
    expect(provJson.providers).toHaveLength(15);
    expect(provJson.providers.every((p) => p.tier1Implemented)).toBe(true);
    expect(Array.isArray(provJson.presets)).toBe(true);
    expect(provJson.presets?.some((p) => p.id === "openrouter")).toBe(true);
    for (const id of [
      "claude-sub",
      "codex-sub",
      "gemini-oauth",
      "copilot-oauth",
      "openai-api",
      "anthropic-api",
      "deepseek-api",
      "stepfun-api",
      "minimax-api",
      "glm-api",
      "qwen-oauth",
      "cursor-sub",
      "windsurf-sub",
      "antigravity-oauth",
      "custom-api",
    ]) {
      expect(provJson.providers.some((p) => p.id === id && p.tier1Implemented)).toBe(true);
    }

    const provText = runCli(["auth", "providers"], env, tmp);
    expect(provText.status, provText.stderr).toBe(0);
    expect(provText.stdout).toContain("已接入");
    expect(provText.stdout).toContain("gemini-oauth");
    expect(provText.stdout).toContain("openai-api");

    // 2. login (claude-sub PKCE, claude-sub setup-token, codex-sub PKCE, openai-api api_key, copilot-oauth device_code)
    const loginClaude = runCli(["auth", "login", "--provider", "claude-sub", "--account", "cli-claude", "--label", "CLI Claude", "--json"], env, tmp);
    expect(loginClaude.status, loginClaude.stderr).toBe(0);
    expect(loginClaude.stdout).not.toContain("stub_access");

    const loginSetup = runCli(
      ["auth", "login", "--provider", "claude-sub", "--account", "cli-setup", "--mode", "token", "--token", setupToken, "--json"],
      env,
      tmp,
    );
    expect(loginSetup.status, loginSetup.stderr).toBe(0);
    expect(loginSetup.stdout).not.toContain(setupToken);

    const loginCodex = runCli(["auth", "login", "--provider", "codex-sub", "--account", "cli-codex", "--json"], env, tmp);
    expect(loginCodex.status, loginCodex.stderr).toBe(0);

    const apiKeySecret = "sk-proj-cli-acceptance-openai-secret-9876543210";
    const loginOpenAi = runCli(
      ["auth", "login", "--provider", "openai-api", "--account", "cli-openai", "--mode", "api_key", "--token", apiKeySecret, "--json"],
      env,
      tmp,
    );
    expect(loginOpenAi.status, loginOpenAi.stderr).toBe(0);
    const openAiJson = JSON.parse(loginOpenAi.stdout) as { ok: boolean; account: { provider: string; auth_mode: string; status: string } };
    expect(openAiJson.ok).toBe(true);
    expect(openAiJson.account.provider).toBe("openai-api");
    expect(openAiJson.account.auth_mode).toBe("api_key");
    expect(openAiJson.account.status).toBe("active");
    expect(loginOpenAi.stdout).not.toContain(apiKeySecret);

    // Smart default mode for api_key provider + --api-key alias
    const dsKeySecret = "sk-ds-cli-acceptance-secret-1122334455";
    const loginDeepSeek = runCli(
      ["auth", "login", "--provider", "deepseek-api", "--account", "cli-deepseek", "--api-key", dsKeySecret, "--json"],
      env,
      tmp,
    );
    expect(loginDeepSeek.status, loginDeepSeek.stderr).toBe(0);
    expect(JSON.parse(loginDeepSeek.stdout).account.auth_mode).toBe("api_key");

    // CC Switch alignment: custom-api login with base-url/api-format/model + auth update + auth test
    const customSecret = "sk-or-cli-custom-relay-secret-9876543210";
    const loginCustom = runCli(
      [
        "auth",
        "login",
        "--provider",
        "custom-api",
        "--account",
        "cli-custom",
        "--api-key",
        customSecret,
        "--base-url",
        "https://openrouter.ai/api/v1",
        "--api-format",
        "openai.chat.v1",
        "--model",
        "anthropic/claude-sonnet-4",
        "--label",
        "CLI OpenRouter",
        "--json",
      ],
      env,
      tmp,
    );
    expect(loginCustom.status, loginCustom.stderr).toBe(0);
    expect(loginCustom.stdout).not.toContain(customSecret);
    expect(JSON.parse(loginCustom.stdout)).toMatchObject({
      ok: true,
      account: {
        account_id: "cli-custom",
        provider: "custom-api",
        base_url: "https://openrouter.ai/api/v1",
        api_format: "openai.chat.v1",
        default_model: "anthropic/claude-sonnet-4",
      },
    });

    const updateCustom = runCli(
      ["auth", "update", "--account", "cli-custom", "--model", "openai/gpt-5", "--models", "anthropic/claude-sonnet-4, openai/gpt-5", "--notes", "Updated via CLI", "--json"],
      env,
      tmp,
    );
    expect(updateCustom.status, updateCustom.stderr).toBe(0);
    expect(JSON.parse(updateCustom.stdout)).toMatchObject({
      ok: true,
      account: {
        account_id: "cli-custom",
        default_model: "openai/gpt-5",
        models: ["anthropic/claude-sonnet-4", "openai/gpt-5"],
        notes: "Updated via CLI",
      },
    });

    const testCustom = runCli(["auth", "test", "--account", "cli-custom", "--json"], env, tmp);
    expect(testCustom.status, testCustom.stderr).toBe(0);
    expect(testCustom.stdout).not.toContain(customSecret);
    expect(JSON.parse(testCustom.stdout)).toMatchObject({ ok: true, reachable: true });
    expect(loginDeepSeek.stdout).not.toContain(dsKeySecret);

    // Device code login (copilot-oauth explicit --mode device_code --json and default mode non-JSON stderr instructions)
    const loginCopilot = runCli(
      ["auth", "login", "--provider", "copilot-oauth", "--account", "cli-copilot", "--mode", "device_code", "--json"],
      env,
      tmp,
    );
    expect(loginCopilot.status, loginCopilot.stderr).toBe(0);
    const copilotJson = JSON.parse(loginCopilot.stdout) as { ok: boolean; account: { provider: string; auth_mode: string; status: string } };
    expect(copilotJson.ok).toBe(true);
    expect(copilotJson.account.provider).toBe("copilot-oauth");
    expect(copilotJson.account.auth_mode).toBe("device_code");
    expect(copilotJson.account.status).toBe("active");

    const loginCopilotText = runCli(
      ["auth", "login", "--provider", "copilot-oauth", "--account", "cli-copilot-text"],
      env,
      tmp,
    );
    expect(loginCopilotText.status, loginCopilotText.stderr).toBe(0);
    expect(loginCopilotText.stderr).toContain("STUB-1234");
    expect(loginCopilotText.stderr).toContain("https://stub.themis.local/device/copilot-oauth");

    // 3. list, usage, refresh
    const listRes = runCli(["auth", "list", "--json"], env, tmp);
    expect(listRes.status, listRes.stderr).toBe(0);
    const listJson = JSON.parse(listRes.stdout) as { ok: boolean; accounts: Array<{ account_id: string }> };
    expect(listJson.accounts.map((a) => a.account_id).sort()).toEqual([
      "cli-claude",
      "cli-codex",
      "cli-copilot",
      "cli-copilot-text",
      "cli-custom",
      "cli-deepseek",
      "cli-openai",
      "cli-setup",
    ]);
    expect(listRes.stdout).not.toContain(setupToken);
    expect(listRes.stdout).not.toContain(apiKeySecret);
    expect(listRes.stdout).not.toContain(dsKeySecret);

    const usageRes = runCli(["auth", "usage", "--account", "cli-claude", "--json"], env, tmp);
    expect(usageRes.status, usageRes.stderr).toBe(0);
    const usageJson = JSON.parse(usageRes.stdout) as { ok: boolean; account: { last_usage?: { status: string; window_5h_remaining_pct?: number; window_7d_remaining_pct?: number } } };
    expect(["ok", "stub"]).toContain(usageJson.account.last_usage?.status ?? "");
    expect(typeof usageJson.account.last_usage?.window_5h_remaining_pct).toBe("number");

    const refreshRes = runCli(["auth", "refresh", "--account", "cli-codex", "--json"], env, tmp);
    expect(refreshRes.status, refreshRes.stderr).toBe(0);
    expect(JSON.parse(refreshRes.stdout).ok).toBe(true);

    // index.json must contain zero secrets
    const indexRaw = readFileSync(join(configHome, "accounts", "index.json"), "utf8");
    expect(indexRaw).not.toContain(setupToken);
    expect(indexRaw).not.toContain(apiKeySecret);
    expect(indexRaw).not.toContain(dsKeySecret);
    expect(indexRaw).not.toContain("stub_access");
    expect(indexRaw).not.toContain("stub_refresh");

    // 4. logout
    const logoutRes = runCli(["auth", "logout", "--account", "cli-setup", "--json"], env, tmp);
    expect(logoutRes.status, logoutRes.stderr).toBe(0);
    expect(JSON.parse(logoutRes.stdout).removed_record).toBe(true);
  }, 45_000);

  test("themis ui --global starts handshake server and serves authenticated /api/v1/context cleanly", async () => {
    const tmp = makeTempDir("tt-cli-ui-global-");
    const configHome = join(tmp, "config-home");
    const assets = join(tmp, "assets");
    mkdirSync(configHome, { recursive: true });
    mkdirSync(assets, { recursive: true });
    writeFileSync(join(assets, "index.html"), "<!doctype html><title>CLI UI Global</title>\n", "utf8");

    const env = makeEnv(configHome);
    const child = spawn(
      process.execPath,
      [CLI_ENTRY, "ui", "--global", "--desktop", "--assets", assets],
      { cwd: tmp, env, stdio: "pipe", windowsHide: true },
    );

    let out = "";
    let err = "";
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      out += chunk;
    });
    child.stderr?.on("data", (chunk: string) => {
      err += chunk;
    });

    try {
      const deadline = Date.now() + 25_000;
      let handshake: { themis_ui: number; bootstrap: string; origin: string } | null = null;
      while (handshake === null) {
        const line = out.split("\n").find((l) => l.includes("themis_ui"));
        if (line) {
          handshake = JSON.parse(line.trim()) as { themis_ui: number; bootstrap: string; origin: string };
          break;
        }
        if (child.exitCode !== null || Date.now() > deadline) {
          throw new Error(`themis ui --global failed before handshake (code=${child.exitCode}): ${err}`);
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      expect(handshake.themis_ui).toBe(1);
      const boot = await fetch(handshake.bootstrap, { redirect: "manual" });
      expect(boot.status).toBe(302);
      const cookie = (boot.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      const ctx = await fetch(`${handshake.origin}/api/v1/context`, { headers: { Cookie: cookie } });
      expect(ctx.status).toBe(200);
      const ctxJson = (await ctx.json()) as { ok: boolean; data: { mode: string; bound: boolean } };
      expect(ctxJson.ok).toBe(true);
      expect(ctxJson.data.mode).toBe("global");
      expect(ctxJson.data.bound).toBe(false);
    } finally {
      child.stdin?.end();
      await new Promise<void>((done) => {
        const t = setTimeout(() => {
          child.kill();
          done();
        }, 5000);
        child.once("exit", () => {
          clearTimeout(t);
          done();
        });
      });
    }
  }, 45_000);

  test("Order-free Flow A (install -> configure) and Flow B (configure globally -> install --merge-global / --sync-global)", () => {
    const tmp = makeTempDir("tt-cli-flows-");
    const quizsCmd = JSON.stringify([process.execPath, QUIZS_ENTRY]);

    // Flow A: empty global config home -> install repo -> configure profile/apply-all/match
    const homeA = join(tmp, "home-a");
    const repoA = join(tmp, "repo-a");
    const envA = makeEnv(homeA);
    initGitRepo(repoA);

    expect(runCli(["install", repoA], envA, tmp).status).toBe(0);
    expect(runCli(["auth", "login", "--provider", "claude-sub", "--account", "acct-a", "--json"], envA, tmp).status).toBe(0);
    expect(runCli(["--repo", repoA, "config", "runtime", "add", "rt-a", "--adapter", "quizs", "--command", quizsCmd], envA).status).toBe(0);
    expect(
      runCli(
        [
          "--repo",
          repoA,
          "config",
          "profile",
          "add",
          "prof-a",
          "--runtime",
          "rt-a",
          "--model",
          "claude-sub/claude-sonnet-4-20250514",
          "--account",
          "acct-a",
        ],
        envA,
      ).status,
    ).toBe(0);
    const applyAllA = runCli(["--repo", repoA, "config", "role", "apply-all", "--profile", "prof-a", "--yes", "--json"], envA);
    expect(applyAllA.status, applyAllA.stderr).toBe(0);
    const valA = runCli(["--repo", repoA, "config", "validate", "--json"], envA);
    expect(valA.status, valA.stderr).toBe(0);
    expect(JSON.parse(valA.stdout).valid).toBe(true);

    // Flow B: configure globally first -> install/sync repo later
    const homeB = join(tmp, "home-b");
    const repoB = join(tmp, "repo-b");
    const envB = makeEnv(homeB);
    initGitRepo(repoB);

    expect(runCli(["auth", "login", "--provider", "codex-sub", "--account", "acct-b", "--json"], envB, tmp).status).toBe(0);
    expect(runCli(["config", "runtime", "add", "rt-b", "--adapter", "quizs", "--command", quizsCmd, "--global"], envB, tmp).status).toBe(0);
    expect(
      runCli(
        [
          "config",
          "profile",
          "add",
          "prof-b",
          "--runtime",
          "rt-b",
          "--model",
          "codex-sub/gpt-5-codex",
          "--account",
          "acct-b",
          "--global",
        ],
        envB,
        tmp,
      ).status,
    ).toBe(0);

    const answersFile = join(tmp, "answers.json");
    writeFileSync(
      answersFile,
      JSON.stringify({ project_focus: "feature_delivery", reuse_preference: "allow_single_model", pool_filter: "subscription_only" }),
      "utf8",
    );
    const matchGlobal = runCli(["config", "role", "match", "--answers", answersFile, "--apply", "--yes", "--global", "--json"], envB, tmp);
    expect(matchGlobal.status, matchGlobal.stderr).toBe(0);

    // Bind repoB via install --merge-global prefer-global
    const installB = runCli(["install", repoB, "--merge-global", "prefer-global"], envB, tmp);
    expect(installB.status, installB.stderr).toBe(0);

    const cfgB1 = JSON.parse(readFileSync(join(repoB, ".agent", "dispatch.config.json"), "utf8")) as {
      profiles: Record<string, { account?: string }>;
      hub_roles: Record<string, { profile?: string }>;
    };
    expect(cfgB1.profiles["prof-b"]?.account).toBe("acct-b");
    expect(cfgB1.hub_roles["exec"]?.profile).toBe("prof-b");
    expect(existsSync(join(repoB, ".agent", "dispatch.local.json"))).toBe(true);

    // Sync later global change into already-installed repoB via --sync-global
    expect(runCli(["config", "role", "apply-all", "--profile", "prof-b", "--include-all-dispatcher", "--global", "--yes", "--json"], envB, tmp).status).toBe(0);
    const syncB = runCli(["install", repoB, "--sync-global"], envB, tmp);
    expect(syncB.status, syncB.stderr).toBe(0);

    const cfgB2 = JSON.parse(readFileSync(join(repoB, ".agent", "dispatch.config.json"), "utf8")) as {
      roles: Record<string, { mode: string; profile?: string }>;
    };
    expect(cfgB2.roles["scheduler_agent"]?.mode).toBe("headless");
    expect(cfgB2.roles["scheduler_agent"]?.profile).toBe("prof-b");
  }, 60_000);
});
