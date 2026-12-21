import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ENVELOPE_KEYS } from "../src/envelope.ts";
import {
  BUNFIG,
  CLI_ENTRY,
  type RunningService,
  bunPath,
  header,
  openSse,
  request,
  startServiceProcess,
} from "./harness.ts";

const tempDirs: string[] = [];
const runningServices: RunningService[] = [];

afterEach(async () => {
  while (runningServices.length > 0) {
    const svc = runningServices.pop()!;
    try {
      await svc.stop(4000);
    } catch {
      svc.kill();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeAssets(dir: string): string {
  const assets = join(dir, "assets");
  mkdirSync(assets, { recursive: true });
  writeFileSync(join(assets, "index.html"), "<!doctype html><title>M3 Acceptance</title>\n", "utf8");
  return assets;
}

function runCli(args: readonly string[], env: Record<string, string>, cwd?: string) {
  return spawnSync(bunPath(), ["--no-env-file", `--config=${BUNFIG}`, CLI_ENTRY, ...args], {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 60_000,
  });
}

function assertEnvelopeShape(body: Record<string, unknown>, label: string): void {
  expect(Object.keys(body), `${label}: 7-field Envelope keys`).toEqual([...ENVELOPE_KEYS]);
  expect(typeof body["ok"], `${label}: ok boolean`).toBe("boolean");
  expect(body["exit_code"] === null || typeof body["exit_code"] === "number", `${label}: exit_code`).toBe(true);
  expect(Array.isArray(body["output"]), `${label}: output array`).toBe(true);
  expect(Array.isArray(body["messages"]), `${label}: messages array`).toBe(true);
  expect(Array.isArray(body["command"]), `${label}: command array`).toBe(true);
  expect(typeof body["elapsed_ms"], `${label}: elapsed_ms number`).toBe("number");
}

function assertNoSecrets(text: string, forbidden: readonly string[], label: string): void {
  for (const secret of forbidden) {
    expect(text, `${label} leaked secret fragment`).not.toContain(secret);
  }
  expect(text, `${label} leaked stub_access`).not.toContain("stub_access");
  expect(text, `${label} leaked stub_refresh`).not.toContain("stub_refresh");
  expect(text, `${label} leaked themis_stub_atok`).not.toContain("themis_stub_atok");
  expect(text, `${label} leaked themis_stub_rtok`).not.toContain("themis_stub_rtok");
  expect(text, `${label} leaked stub_dcode_`).not.toContain("stub_dcode_");
  expect(text, `${label} leaked Bearer token`).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{8,}/u);
}

async function authenticate(port: number, bootstrapUrl: string): Promise<string> {
  const nonce = bootstrapUrl.split("/").pop() ?? "";
  const booted = await request(port, "GET", `/bootstrap/${nonce}`);
  expect(booted.status).toBe(302);
  const cookie = (header(booted, "set-cookie") ?? "").split(";")[0] ?? "";
  expect(cookie).toMatch(/^themis_session=/u);
  return cookie;
}

async function getJson(port: number, cookie: string, path: string): Promise<{ status: number; raw: string; body: Record<string, unknown> }> {
  const res = await request(port, "GET", path, [["Cookie", cookie]]);
  const raw = res.body.toString("utf8");
  return { status: res.status, raw, body: JSON.parse(raw) as Record<string, unknown> };
}

async function postJson(
  port: number,
  cookie: string,
  path: string,
  payload: unknown,
): Promise<{ status: number; raw: string; body: Record<string, unknown> }> {
  const res = await request(
    port,
    "POST",
    path,
    [
      ["Cookie", cookie],
      ["Origin", `http://127.0.0.1:${port}`],
      ["X-Themis-UI", "1"],
      ["Content-Type", "application/json"],
    ],
    Buffer.from(JSON.stringify(payload), "utf8"),
  );
  const raw = res.body.toString("utf8");
  return { status: res.status, raw, body: JSON.parse(raw) as Record<string, unknown> };
}

async function previewConfirm(
  port: number,
  cookie: string,
  action: string,
  args: Record<string, unknown>,
): Promise<string> {
  const pv = await postJson(port, cookie, "/api/v1/preview", { action, args });
  expect(pv.status, `preview ${action}: ${pv.raw}`).toBe(200);
  expect(pv.body["ok"], `preview ${action} ok: ${pv.raw}`).toBe(true);
  const data = pv.body["data"] as { confirmation?: string } | null;
  expect(typeof data?.confirmation, `preview ${action} confirmation`).toBe("string");
  return data!.confirmation!;
}

describe("M3 Acceptance: UI Server R1-R4 Routes (--global & --repo)", () => {
  it("runs --global UI server with OAuth login/usage/refresh/logout, bind-profile, matcher, apply-all, secret redaction, and safe empty task/hub/SSE routes", async () => {
    const tmp = makeTempDir("tt-ui-r1r4-global-");
    const assets = makeAssets(tmp);
    const configHome = join(tmp, "config-home");
    mkdirSync(configHome, { recursive: true });
    const setupSecret = "sk-ant-oat01-ui-acceptance-setup-token-9876543210";
    const openaiApiSecret = "sk-proj-ui-acceptance-openai-key-1234567890abcdef";
    const deepseekApiSecret = "sk-ui-acceptance-deepseek-key-fedcba0987654321";
    const allSecrets = [setupSecret, openaiApiSecret, deepseekApiSecret];

    const env: Record<string, string> = {
      THEMIS_CONFIG_HOME: configHome,
      THEMIS_OAUTH_STUB: "1",
      THEMIS_VAULT_BACKEND: "file",
    };

    const svc = await startServiceProcess(
      [bunPath(), "--no-env-file", `--config=${BUNFIG}`, CLI_ENTRY, "ui", "--global", "--desktop", "--assets", assets],
      tmp,
      45_000,
      env,
    );
    runningServices.push(svc);

    const cookie = await authenticate(svc.port, svc.handshake.bootstrap);

    // 1. /api/v1/context in initial empty global mode
    const ctx1 = await getJson(svc.port, cookie, "/api/v1/context");
    expect(ctx1.status).toBe(200);
    assertEnvelopeShape(ctx1.body, "context initial");
    expect(ctx1.body["ok"]).toBe(true);
    expect(ctx1.body["data"]).toEqual({
      mode: "global",
      repo_root: null,
      config_home: configHome,
      bound: false,
      global_has_customizations: false,
    });

    // 2. /api/v1/accounts/providers: all 15 providers (7 API key incl. custom-api + 8 OAuth/subscription) + CC Switch presets
    const provRes = await getJson(svc.port, cookie, "/api/v1/accounts/providers");
    expect(provRes.status).toBe(200);
    assertEnvelopeShape(provRes.body, "accounts providers");
    const provData = provRes.body["data"] as {
      stub_enabled: boolean;
      providers: Array<{ id: string; tier1Implemented: boolean; defaultBaseUrl?: string }>;
      presets: Array<{ id: string; provider: string; baseUrl: string; apiFormat: string; apiKeyUrl?: string }>;
    };
    expect(provData.stub_enabled).toBe(true);
    expect(provData.providers).toHaveLength(15);
    expect(provData.providers.every((p) => p.tier1Implemented === true)).toBe(true);
    expect(provData.providers.find((p) => p.id === "custom-api")?.tier1Implemented).toBe(true);
    expect(Array.isArray(provData.presets)).toBe(true);
    expect(provData.presets.find((p) => p.id === "openrouter")?.baseUrl).toBe("https://openrouter.ai/api/v1");
    expect(provData.presets.find((p) => p.id === "openai-api")?.apiKeyUrl).toBe("https://platform.openai.com/api-keys");
    expect(provData.providers.find((p) => p.id === "claude-sub")?.tier1Implemented).toBe(true);
    expect(provData.providers.find((p) => p.id === "codex-sub")?.tier1Implemented).toBe(true);
    expect(provData.providers.find((p) => p.id === "gemini-oauth")?.tier1Implemented).toBe(true);
    expect(provData.providers.find((p) => p.id === "copilot-oauth")?.tier1Implemented).toBe(true);
    expect(provData.providers.find((p) => p.id === "qwen-oauth")?.tier1Implemented).toBe(true);
    expect(provData.providers.find((p) => p.id === "antigravity-oauth")?.tier1Implemented).toBe(true);
    expect(provData.providers.find((p) => p.id === "openai-api")?.tier1Implemented).toBe(true);
    expect(provData.providers.find((p) => p.id === "deepseek-api")?.tier1Implemented).toBe(true);

    // 3. /api/v1/accounts initially empty
    const list0 = await getJson(svc.port, cookie, "/api/v1/accounts");
    expect(list0.status).toBe(200);
    assertEnvelopeShape(list0.body, "accounts list initial");
    expect((list0.body["data"] as { accounts: unknown[] }).accounts).toEqual([]);

    // 4. /api/v1/accounts/login (claude-sub PKCE, claude-sub setup_token, codex-sub PKCE)
    const loginClaude = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
      provider: "claude-sub",
      account_id: "ui-claude-pkce",
      mode: "pkce",
      label: "UI Claude PKCE",
    });
    expect(loginClaude.status).toBe(200);
    assertEnvelopeShape(loginClaude.body, "login claude-sub pkce");
    assertNoSecrets(loginClaude.raw, [setupSecret], "login claude-sub pkce");
    const claudeAcct = (loginClaude.body["data"] as { account: Record<string, unknown> }).account;
    expect(claudeAcct["account_id"]).toBe("ui-claude-pkce");
    expect(claudeAcct["provider"]).toBe("claude-sub");
    expect(claudeAcct["has_secret"]).toBe(true);
    expect(claudeAcct["has_refresh_token"]).toBe(true);

    const loginSetup = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
      provider: "claude-sub",
      account_id: "ui-claude-setup",
      mode: "token",
      token: setupSecret,
      label: "UI Claude Setup",
    });
    expect(loginSetup.status).toBe(200);
    assertEnvelopeShape(loginSetup.body, "login claude-sub setup-token");
    assertNoSecrets(loginSetup.raw, [setupSecret], "login claude-sub setup-token");
    const setupAcct = (loginSetup.body["data"] as { account: Record<string, unknown> }).account;
    expect(setupAcct["auth_mode"]).toBe("setup_token");
    expect(setupAcct["has_secret"]).toBe(true);

    const loginCodex = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
      provider: "codex-sub",
      account_id: "ui-codex-pkce",
      mode: "pkce",
    });
    expect(loginCodex.status).toBe(200);
    assertEnvelopeShape(loginCodex.body, "login codex-sub pkce");
    assertNoSecrets(loginCodex.raw, [setupSecret], "login codex-sub pkce");

    // 4b. Non-blocking 2-phase PKCE: /login/start -> GET /login/:id -> /login/:id/complete (callback URL) & /cancel
    const pkceStart = await postJson(svc.port, cookie, "/api/v1/accounts/login/start", {
      provider: "claude-sub",
      account_id: "ui-pkce-2phase",
      label: "Two Phase PKCE",
    });
    expect(pkceStart.status).toBe(200);
    assertEnvelopeShape(pkceStart.body, "pkce login start");
    assertNoSecrets(pkceStart.raw, [setupSecret], "pkce login start");
    expect(pkceStart.raw).not.toContain("code_verifier");
    const startData = pkceStart.body["data"] as {
      session_id: string;
      authorize_url: string;
      redirect_uri: string;
      provider: string;
      account_id: string;
      state: string;
    };
    expect(startData.session_id).toHaveLength(43);
    expect(startData.state).toBe("pending");
    expect(startData.provider).toBe("claude-sub");
    expect(startData.account_id).toBe("ui-pkce-2phase");
    expect(startData.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/u);
    const authUrl = new URL(startData.authorize_url);
    const expectedState = authUrl.searchParams.get("state") ?? "";
    expect(expectedState.length).toBeGreaterThan(0);

    const pkceStatusPending = await getJson(svc.port, cookie, `/api/v1/accounts/login/${startData.session_id}`);
    expect(pkceStatusPending.status).toBe(200);
    expect((pkceStatusPending.body["data"] as { state: string }).state).toBe("pending");
    expect(pkceStatusPending.raw).not.toContain("code_verifier");

    const pkceComplete = await postJson(svc.port, cookie, `/api/v1/accounts/login/${startData.session_id}/complete`, {
      code: `${startData.redirect_uri}?code=stub_manual_code_123&state=${encodeURIComponent(expectedState)}`,
    });
    expect(pkceComplete.status).toBe(200);
    assertEnvelopeShape(pkceComplete.body, "pkce login complete");
    assertNoSecrets(pkceComplete.raw, [setupSecret], "pkce login complete");
    expect(pkceComplete.raw).not.toContain("code_verifier");
    const completeData = pkceComplete.body["data"] as { state: string; account: { account_id: string; has_secret: boolean } };
    expect(completeData.state).toBe("completed");
    expect(completeData.account.account_id).toBe("ui-pkce-2phase");
    expect(completeData.account.has_secret).toBe(true);

    const pkceStartCancel = await postJson(svc.port, cookie, "/api/v1/accounts/login/start", {
      provider: "codex-sub",
      account_id: "ui-pkce-cancel",
    });
    expect(pkceStartCancel.status).toBe(200);
    const cancelSid = (pkceStartCancel.body["data"] as { session_id: string }).session_id;
    const pkceCancel = await postJson(svc.port, cookie, `/api/v1/accounts/login/${cancelSid}/cancel`, {});
    expect(pkceCancel.status).toBe(200);
    expect((pkceCancel.body["data"] as { state: string }).state).toBe("cancelled");

    // 4c. API key login (openai-api explicit mode + deepseek-api smart default mode) & rejection on /login/start
    const apiStartReject = await postJson(svc.port, cookie, "/api/v1/accounts/login/start", {
      provider: "openai-api",
      account_id: "ui-openai-bad",
    });
    expect(apiStartReject.status).toBe(400);
    expect(JSON.stringify(apiStartReject.body["messages"])).toContain("该提供方仅支持 API Key");

    const loginOpenAi = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
      provider: "openai-api",
      account_id: "ui-openai-key",
      mode: "api_key",
      api_key: openaiApiSecret,
      label: "UI OpenAI Key",
    });
    expect(loginOpenAi.status).toBe(200);
    assertEnvelopeShape(loginOpenAi.body, "login openai-api api_key");
    assertNoSecrets(loginOpenAi.raw, allSecrets, "login openai-api api_key");
    const openAiAcct = (loginOpenAi.body["data"] as { account: Record<string, unknown> }).account;
    expect(openAiAcct["account_id"]).toBe("ui-openai-key");
    expect(openAiAcct["provider"]).toBe("openai-api");
    expect(openAiAcct["auth_mode"]).toBe("api_key");
    expect(openAiAcct["has_secret"]).toBe(true);
    expect(openAiAcct["has_refresh_token"]).toBe(false);

    const loginDeepSeek = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
      provider: "deepseek-api",
      account_id: "ui-deepseek-key",
      api_key: deepseekApiSecret,
      label: "UI DeepSeek Key",
    });
    expect(loginDeepSeek.status).toBe(200);
    assertEnvelopeShape(loginDeepSeek.body, "login deepseek-api api_key default mode");
    assertNoSecrets(loginDeepSeek.raw, allSecrets, "login deepseek-api api_key default mode");
    const deepSeekAcct = (loginDeepSeek.body["data"] as { account: Record<string, unknown> }).account;
    expect(deepSeekAcct["account_id"]).toBe("ui-deepseek-key");
    expect(deepSeekAcct["provider"]).toBe("deepseek-api");
    expect(deepSeekAcct["auth_mode"]).toBe("api_key");
    expect(deepSeekAcct["has_secret"]).toBe(true);
    expect(deepSeekAcct["has_refresh_token"]).toBe(false);

    // 4c-2. CC Switch alignment: custom-api with base_url/api_format/default_model + /accounts/update + /accounts/test against local loopback
    const mockRelaySecret = "sk-custom-ui-relay-secret-abcdef1234567890";
    const mockRelayServer = createServer((req, res) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "relay-model-alpha" }, { id: "relay-model-beta" }] }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((done) => mockRelayServer.listen(0, "127.0.0.1", () => done()));
    const relayPort = (mockRelayServer.address() as AddressInfo).port;
    try {
      const loginCustom = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
        provider: "custom-api",
        account_id: "ui-custom-relay",
        mode: "api_key",
        api_key: mockRelaySecret,
        label: "Custom Relay",
        base_url: `http://127.0.0.1:${relayPort}/v1`,
        api_format: "openai.chat.v1",
        models: ["relay-model-alpha", "anthropic/claude-sonnet-4"],
        notes: "Local relay test",
      });
      expect(loginCustom.status).toBe(200);
      assertEnvelopeShape(loginCustom.body, "login custom-api");
      assertNoSecrets(loginCustom.raw, [...allSecrets, mockRelaySecret], "login custom-api");
      const customAcct = (loginCustom.body["data"] as { account: Record<string, unknown> }).account;
      expect(customAcct["provider"]).toBe("custom-api");
      expect(customAcct["base_url"]).toBe(`http://127.0.0.1:${relayPort}/v1`);
      expect(customAcct["api_format"]).toBe("openai.chat.v1");
      expect(customAcct["models"]).toEqual(["relay-model-alpha", "anthropic/claude-sonnet-4"]);
      expect(customAcct["notes"]).toBe("Local relay test");

      const badModelsUpdate = await postJson(svc.port, cookie, "/api/v1/accounts/update", {
        account_id: "ui-custom-relay",
        models: ["bad model!"],
      });
      expect(badModelsUpdate.status).toBe(400);

      const updateCustom = await postJson(svc.port, cookie, "/api/v1/accounts/update", {
        account_id: "ui-custom-relay",
        label: "Updated Relay",
        models: ["relay-model-beta", "relay-model-gamma"],
        notes: "Rotated note",
      });
      expect(updateCustom.status).toBe(200);
      assertEnvelopeShape(updateCustom.body, "update custom-api");
      assertNoSecrets(updateCustom.raw, [...allSecrets, mockRelaySecret], "update custom-api");
      const updatedAcct = (updateCustom.body["data"] as { account: Record<string, unknown> }).account;
      expect(updatedAcct["label"]).toBe("Updated Relay");
      expect(updatedAcct["models"]).toEqual(["relay-model-beta", "relay-model-gamma"]);
      expect(updatedAcct["notes"]).toBe("Rotated note");

      const testCustom = await postJson(svc.port, cookie, "/api/v1/accounts/test", {
        account_id: "ui-custom-relay",
        fetch_models: true,
      });
      expect(testCustom.status).toBe(200);
      assertEnvelopeShape(testCustom.body, "test custom-api");
      assertNoSecrets(testCustom.raw, [...allSecrets, mockRelaySecret], "test custom-api");
      const testData = testCustom.body["data"] as {
        reachable: boolean;
        auth_ok: boolean | null;
        http_status: number | null;
        latency_ms: number;
        models: string[];
      };
      expect(testData.reachable).toBe(true);
      expect(testData.auth_ok).toBe(true);
      expect(testData.http_status).toBe(200);
      expect(testData.latency_ms).toBeGreaterThanOrEqual(1);
      expect(testData.models).toEqual(["relay-model-alpha", "relay-model-beta"]);
    } finally {
      await new Promise<void>((done) => {
        mockRelayServer.closeAllConnections?.();
        mockRelayServer.close(() => done());
      });
    }

    // 4d. Non-blocking 2-phase Device Code login: copilot-oauth (default device_code) & qwen-oauth (explicit device_code)
    const pollUntilCompleted = async (sessionId: string, label: string): Promise<Record<string, unknown>> => {
      const deadline = Date.now() + 5000;
      let last: Record<string, unknown> = {};
      while (Date.now() < deadline) {
        const st = await getJson(svc.port, cookie, `/api/v1/accounts/login/${sessionId}`);
        expect(st.status, `${label} poll status`).toBe(200);
        assertEnvelopeShape(st.body, `${label} poll`);
        assertNoSecrets(st.raw, allSecrets, `${label} poll`);
        expect(st.raw).not.toContain("code_verifier");
        last = st.body["data"] as Record<string, unknown>;
        if (last["state"] === "completed") return last;
        if (last["state"] === "failed" || last["state"] === "expired" || last["state"] === "cancelled") {
          throw new Error(`${label} ended in state=${String(last["state"])}: ${String(last["error"] ?? "")}`);
        }
        await new Promise((r) => setTimeout(r, 30));
      }
      throw new Error(`${label} did not complete in time; last=${JSON.stringify(last)}`);
    };

    for (const { provider, accountId, explicitMode } of [
      { provider: "copilot-oauth", accountId: "ui-copilot-dev", explicitMode: false },
      { provider: "qwen-oauth", accountId: "ui-qwen-dev", explicitMode: true },
    ]) {
      const devStart = await postJson(svc.port, cookie, "/api/v1/accounts/login/start", {
        provider,
        account_id: accountId,
        ...(explicitMode ? { mode: "device_code" } : {}),
        label: `UI ${provider} Device`,
      });
      expect(devStart.status, `${provider} device start`).toBe(200);
      assertEnvelopeShape(devStart.body, `${provider} device start`);
      assertNoSecrets(devStart.raw, allSecrets, `${provider} device start`);
      expect(devStart.raw).not.toContain("code_verifier");
      const devData = devStart.body["data"] as {
        session_id: string;
        flow: string;
        authorize_url: string;
        redirect_uri: string | null;
        verification_uri: string;
        verification_uri_complete: string | null;
        user_code: string;
        interval: number;
        expires_in: number;
        provider: string;
        account_id: string;
        state: string;
      };
      expect(devData.session_id).toHaveLength(43);
      expect(devData.flow).toBe("device_code");
      expect(devData.state).toBe("pending");
      expect(devData.provider).toBe(provider);
      expect(devData.account_id).toBe(accountId);
      expect(devData.redirect_uri).toBeNull();
      expect(devData.user_code).toBe("STUB-1234");
      expect(devData.verification_uri).toMatch(/^https:\/\//u);
      expect(devData.verification_uri_complete).toMatch(/^https:\/\//u);
      expect(devData.authorize_url).toBe(devData.verification_uri_complete);
      expect(typeof devData.interval).toBe("number");
      expect(typeof devData.expires_in).toBe("number");

      // /complete is rejected with 409 for device_code sessions
      const devCompleteReject = await postJson(svc.port, cookie, `/api/v1/accounts/login/${devData.session_id}/complete`, {
        code: "unused",
      });
      expect(devCompleteReject.status).toBe(409);

      const devDone = await pollUntilCompleted(devData.session_id, `${provider} device`);
      expect(devDone["flow"]).toBe("device_code");
      expect(devDone["user_code"]).toBe("STUB-1234");
      const devAcct = devDone["account"] as Record<string, unknown>;
      expect(devAcct["account_id"]).toBe(accountId);
      expect(devAcct["provider"]).toBe(provider);
      expect(devAcct["auth_mode"]).toBe("device_code");
      expect(devAcct["has_secret"]).toBe(true);
      expect(devAcct["has_refresh_token"]).toBe(true);
    }

    // 4e. Non-blocking 2-phase PKCE login with gemini-oauth & antigravity-oauth
    for (const { provider, accountId } of [
      { provider: "gemini-oauth", accountId: "ui-gemini-pkce" },
      { provider: "antigravity-oauth", accountId: "ui-antigravity-pkce" },
    ]) {
      const pStart = await postJson(svc.port, cookie, "/api/v1/accounts/login/start", {
        provider,
        account_id: accountId,
        mode: "pkce",
        label: `UI ${provider} PKCE`,
      });
      expect(pStart.status, `${provider} pkce start`).toBe(200);
      assertEnvelopeShape(pStart.body, `${provider} pkce start`);
      assertNoSecrets(pStart.raw, allSecrets, `${provider} pkce start`);
      expect(pStart.raw).not.toContain("code_verifier");
      const pStartData = pStart.body["data"] as {
        session_id: string;
        flow: string;
        authorize_url: string;
        redirect_uri: string;
        provider: string;
        account_id: string;
        state: string;
      };
      expect(pStartData.flow).toBe("pkce");
      expect(pStartData.state).toBe("pending");
      expect(pStartData.provider).toBe(provider);
      expect(pStartData.redirect_uri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/u);
      const pState = new URL(pStartData.authorize_url).searchParams.get("state") ?? "";
      expect(pState.length).toBeGreaterThan(0);

      const pComplete = await postJson(svc.port, cookie, `/api/v1/accounts/login/${pStartData.session_id}/complete`, {
        code: `${pStartData.redirect_uri}?code=stub_code_${provider}&state=${encodeURIComponent(pState)}`,
      });
      expect(pComplete.status, `${provider} pkce complete`).toBe(200);
      assertEnvelopeShape(pComplete.body, `${provider} pkce complete`);
      assertNoSecrets(pComplete.raw, allSecrets, `${provider} pkce complete`);
      expect(pComplete.raw).not.toContain("code_verifier");
      const pCompleteData = pComplete.body["data"] as { state: string; flow: string; account: Record<string, unknown> };
      expect(pCompleteData.state).toBe("completed");
      expect(pCompleteData.flow).toBe("pkce");
      expect(pCompleteData.account["account_id"]).toBe(accountId);
      expect(pCompleteData.account["provider"]).toBe(provider);
      expect(pCompleteData.account["auth_mode"]).toBe("oauth_pkce");
      expect(pCompleteData.account["has_secret"]).toBe(true);
    }

    // Verify GET /api/v1/accounts lists API key, Device Code, and PKCE accounts cleanly without leaking secrets
    const listAll = await getJson(svc.port, cookie, "/api/v1/accounts");
    expect(listAll.status).toBe(200);
    assertNoSecrets(listAll.raw, allSecrets, "accounts list all");
    const listedAccounts = (listAll.body["data"] as { accounts: Array<Record<string, unknown>> }).accounts;
    expect(listedAccounts.find((a) => a["account_id"] === "ui-openai-key")?.["auth_mode"]).toBe("api_key");
    expect(listedAccounts.find((a) => a["account_id"] === "ui-deepseek-key")?.["auth_mode"]).toBe("api_key");
    expect(listedAccounts.find((a) => a["account_id"] === "ui-copilot-dev")?.["auth_mode"]).toBe("device_code");
    expect(listedAccounts.find((a) => a["account_id"] === "ui-qwen-dev")?.["auth_mode"]).toBe("device_code");
    expect(listedAccounts.find((a) => a["account_id"] === "ui-gemini-pkce")?.["auth_mode"]).toBe("oauth_pkce");
    expect(listedAccounts.find((a) => a["account_id"] === "ui-antigravity-pkce")?.["auth_mode"]).toBe("oauth_pkce");

    // Verify accounts/index.json has zero secrets
    const indexRaw = readFileSync(join(configHome, "accounts", "index.json"), "utf8");
    assertNoSecrets(indexRaw, allSecrets, "accounts/index.json");

    // 5. /api/v1/accounts/usage & /api/v1/accounts/refresh
    const usageRes = await postJson(svc.port, cookie, "/api/v1/accounts/usage", { account_id: "ui-claude-pkce" });
    expect(usageRes.status).toBe(200);
    assertEnvelopeShape(usageRes.body, "accounts usage");
    assertNoSecrets(usageRes.raw, [setupSecret], "accounts usage");
    const usageAcct = (usageRes.body["data"] as { account: { last_usage?: { status: string; window_5h_remaining_pct?: number; window_7d_remaining_pct?: number } } }).account;
    expect(["ok", "stub"]).toContain(usageAcct.last_usage?.status ?? "");
    expect(typeof usageAcct.last_usage?.window_5h_remaining_pct).toBe("number");
    expect(typeof usageAcct.last_usage?.window_7d_remaining_pct).toBe("number");

    const refreshRes = await postJson(svc.port, cookie, "/api/v1/accounts/refresh", { account_id: "ui-codex-pkce" });
    expect(refreshRes.status).toBe(200);
    assertEnvelopeShape(refreshRes.body, "accounts refresh");
    assertNoSecrets(refreshRes.raw, [setupSecret], "accounts refresh");
    expect(refreshRes.body["ok"]).toBe(true);

    // 6. Seed global runtime & profile, then test bind-profile, match/*, apply-all in Global Mode
    const rtCmd = JSON.stringify([bunPath(), join(tmp, "fake-quizs.js")]);
    expect(runCli(["config", "runtime", "add", "global-quizs", "--adapter", "quizs", "--command", rtCmd, "--global"], env).status).toBe(0);
    expect(
      runCli(
        [
          "config",
          "profile",
          "add",
          "global-claude",
          "--runtime",
          "global-quizs",
          "--model",
          "claude-sub/claude-sonnet-4-20250514",
          "--thinking",
          "high",
          "--global",
        ],
        env,
      ).status,
    ).toBe(0);

    // Missing confirmation -> 409
    const bindNoConf = await postJson(svc.port, cookie, "/api/v1/accounts/bind-profile", {
      profile: "global-claude",
      account: "ui-claude-pkce",
    });
    expect(bindNoConf.status).toBe(409);

    const bindConf = await previewConfirm(svc.port, cookie, "profile.edit", {
      profile: "global-claude",
      account: "ui-claude-pkce",
    });
    const bindRes = await postJson(svc.port, cookie, "/api/v1/accounts/bind-profile", {
      profile: "global-claude",
      account: "ui-claude-pkce",
      confirmation: bindConf,
    });
    expect(bindRes.status).toBe(200);
    assertEnvelopeShape(bindRes.body, "accounts bind-profile");
    expect(bindRes.body["ok"]).toBe(true);

    // /api/v1/context now reflects global_has_customizations: true
    const ctx2 = await getJson(svc.port, cookie, "/api/v1/context");
    expect((ctx2.body["data"] as { global_has_customizations: boolean }).global_has_customizations).toBe(true);

    // 7. /api/v1/match/questionnaire, /recommend, /apply, /roles/apply-all
    const qRes = await getJson(svc.port, cookie, "/api/v1/match/questionnaire");
    expect(qRes.status).toBe(200);
    assertEnvelopeShape(qRes.body, "match questionnaire");
    const questions = (qRes.body["data"] as { questions: Array<{ code: string }> }).questions;
    expect(questions).toHaveLength(8);
    expect(questions.map((q) => q.code)).toEqual(["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"]);

    const recRes = await postJson(svc.port, cookie, "/api/v1/match/recommend", {
      answers: {
        project_focus: "greenfield_arch",
        codebase_scale: "large_monorepo",
        verification_strictness: "strict_contract_audit",
        quota_sensitivity: "quality_first",
        reuse_preference: "allow_single_model",
        pool_filter: "subscription_only",
      },
      scope: "all",
      include_all_dispatcher: false,
    });
    expect(recRes.status).toBe(200);
    assertEnvelopeShape(recRes.body, "match recommend");
    expect(recRes.body["ok"]).toBe(true);
    const recData = recRes.body["data"] as { recommendations: Array<{ target: string; recommendedProfile: string | null }> };
    expect(recData.recommendations.find((r) => r.target === "hub.exec")?.recommendedProfile).toBe("global-claude");

    // Missing confirmation -> 409
    const applyMatchNoConf = await postJson(svc.port, cookie, "/api/v1/match/apply", {
      answers: { reuse_preference: "allow_single_model" },
      scope: "all",
      include_all_dispatcher: false,
    });
    expect(applyMatchNoConf.status).toBe(409);

    const matchConf = await previewConfirm(svc.port, cookie, "role.match", {
      answers: { reuse_preference: "allow_single_model" },
      scope: "all",
      include_all_dispatcher: false,
    });
    const applyMatchRes = await postJson(svc.port, cookie, "/api/v1/match/apply", {
      answers: { reuse_preference: "allow_single_model" },
      scope: "all",
      include_all_dispatcher: false,
      confirmation: matchConf,
    });
    expect(applyMatchRes.status).toBe(200);
    assertEnvelopeShape(applyMatchRes.body, "match apply");
    expect(applyMatchRes.body["ok"]).toBe(true);

    // Missing confirmation -> 409
    const applyAllNoConf = await postJson(svc.port, cookie, "/api/v1/roles/apply-all", {
      profile: "global-claude",
      include_all_dispatcher: false,
    });
    expect(applyAllNoConf.status).toBe(409);

    const applyAllConf = await previewConfirm(svc.port, cookie, "role.apply_all", {
      profile: "global-claude",
      include_all_dispatcher: false,
    });
    const applyAllRes = await postJson(svc.port, cookie, "/api/v1/roles/apply-all", {
      profile: "global-claude",
      include_all_dispatcher: false,
      confirmation: applyAllConf,
    });
    expect(applyAllRes.status).toBe(200);
    assertEnvelopeShape(applyAllRes.body, "roles apply-all");
    expect(applyAllRes.body["ok"]).toBe(true);

    // 8. Logout removes account & secret
    const logoutRes = await postJson(svc.port, cookie, "/api/v1/accounts/logout", { account_id: "ui-claude-setup" });
    expect(logoutRes.status).toBe(200);
    assertEnvelopeShape(logoutRes.body, "accounts logout");
    expect(logoutRes.body["data"]).toEqual({
      account_id: "ui-claude-setup",
      removed_record: true,
      removed_secret: true,
    });

    // 9. Safe non-crashing Global Mode responses for task/status/hub & SSE /api/v1/events
    for (const path of [
      "/api/v1/status",
      "/api/v1/attempts",
      "/api/v1/usage",
      "/api/v1/hub/status",
      "/api/v1/hub/roles",
      "/api/v1/hub/inbox",
      "/api/v1/hub/metrics",
      "/api/v1/hub/letters/T072",
      "/api/v1/hub/turns?task=T072",
      "/api/v1/hub/reports?task=T072",
    ]) {
      const res = await getJson(svc.port, cookie, path);
      expect(res.status, `global safe route ${path}`).toBe(200);
      assertEnvelopeShape(res.body, `global ${path}`);
      expect(res.body["ok"], `global ${path} ok`).toBe(true);
    }

    const sse = await openSse(svc.port, cookie);
    try {
      expect(sse.status).toBe(200);
      await sse.waitFor("event: snapshot", 5000);
      expect(sse.buffer()).toContain("event: snapshot");
    } finally {
      sse.close();
    }
  }, 60_000);

  it("runs --repo UI server with repo context, account login/bind-profile, matcher apply, apply-all, and secret redaction", async () => {
    const tmp = makeTempDir("tt-ui-r1r4-repo-");
    const assets = makeAssets(tmp);
    const configHome = join(tmp, "config-home");
    const repo = join(tmp, "repo");
    mkdirSync(configHome, { recursive: true });
    mkdirSync(repo, { recursive: true });

    for (const gitArgs of [
      ["init", "-q", repo],
      ["-C", repo, "config", "user.email", "ui-r1r4@example.invalid"],
      ["-C", repo, "config", "user.name", "UI R1R4"],
    ]) {
      expect(spawnSync("git", gitArgs, { encoding: "utf8" }).status).toBe(0);
    }
    writeFileSync(join(repo, ".gitignore"), ".agent/\n", "utf8");
    writeFileSync(join(repo, "README.md"), "# UI R1-R4 Repo\n", "utf8");
    expect(spawnSync("git", ["-C", repo, "add", "-A"], { encoding: "utf8" }).status).toBe(0);
    expect(spawnSync("git", ["-C", repo, "commit", "-q", "-m", "init"], { encoding: "utf8" }).status).toBe(0);

    const env: Record<string, string> = {
      THEMIS_CONFIG_HOME: configHome,
      THEMIS_OAUTH_STUB: "1",
      THEMIS_VAULT_BACKEND: "file",
    };

    const rtCmd = JSON.stringify([bunPath(), join(tmp, "fake-quizs.js")]);
    expect(runCli(["--repo", repo, "config", "runtime", "add", "quizs-rt", "--adapter", "quizs", "--command", rtCmd], env).status).toBe(0);
    expect(
      runCli(
        [
          "--repo",
          repo,
          "config",
          "profile",
          "add",
          "repo-codex",
          "--runtime",
          "quizs-rt",
          "--model",
          "codex-sub/gpt-5-codex",
          "--thinking",
          "high",
        ],
        env,
      ).status,
    ).toBe(0);

    const svc = await startServiceProcess(
      [bunPath(), "--no-env-file", `--config=${BUNFIG}`, CLI_ENTRY, "--repo", repo, "ui", "--desktop", "--assets", assets],
      repo,
      45_000,
      env,
    );
    runningServices.push(svc);

    const cookie = await authenticate(svc.port, svc.handshake.bootstrap);

    const ctx = await getJson(svc.port, cookie, "/api/v1/context");
    expect(ctx.status).toBe(200);
    assertEnvelopeShape(ctx.body, "repo context");
    expect(ctx.body["data"]).toEqual({
      mode: "repo",
      repo_root: realpathSync(repo),
      config_home: configHome,
      bound: true,
      global_has_customizations: false,
    });

    const login = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
      provider: "codex-sub",
      account_id: "repo-codex-acct",
      mode: "pkce",
    });
    expect(login.status).toBe(200);
    assertEnvelopeShape(login.body, "repo login");
    assertNoSecrets(login.raw, [], "repo login");

    const bindNoConfRepo = await postJson(svc.port, cookie, "/api/v1/accounts/bind-profile", {
      profile: "repo-codex",
      account: "repo-codex-acct",
    });
    expect(bindNoConfRepo.status).toBe(409);
    const bindRepoConf = await previewConfirm(svc.port, cookie, "profile.edit", {
      profile: "repo-codex",
      account: "repo-codex-acct",
    });
    const bind = await postJson(svc.port, cookie, "/api/v1/accounts/bind-profile", {
      profile: "repo-codex",
      account: "repo-codex-acct",
      confirmation: bindRepoConf,
    });
    expect(bind.status).toBe(200);
    assertEnvelopeShape(bind.body, "repo bind-profile");
    expect(bind.body["ok"]).toBe(true);

    // Account ID with '.' and '_' passes /accounts/login, /accounts/bind-profile, and config validate
    const loginDot = await postJson(svc.port, cookie, "/api/v1/accounts/login", {
      provider: "claude-sub",
      account_id: "work.prod_1",
      mode: "pkce",
    });
    expect(loginDot.status).toBe(200);
    assertEnvelopeShape(loginDot.body, "repo login dotted/underscored account");
    expect(
      runCli(
        [
          "--repo",
          repo,
          "config",
          "profile",
          "add",
          "repo-claude-dot",
          "--runtime",
          "quizs-rt",
          "--model",
          "claude-sub/claude-sonnet-4-20250514",
          "--thinking",
          "high",
        ],
        env,
      ).status,
    ).toBe(0);
    const bindDotConf = await previewConfirm(svc.port, cookie, "profile.edit", {
      profile: "repo-claude-dot",
      account: "work.prod_1",
    });
    const bindDot = await postJson(svc.port, cookie, "/api/v1/accounts/bind-profile", {
      profile: "repo-claude-dot",
      account: "work.prod_1",
      confirmation: bindDotConf,
    });
    expect(bindDot.status).toBe(200);
    assertEnvelopeShape(bindDot.body, "repo bind-profile dotted/underscored account");
    expect(bindDot.body["ok"]).toBe(true);
    const valDot = runCli(["--repo", repo, "config", "validate", "--json"], env);
    expect(valDot.status, valDot.stderr).toBe(0);
    const valDotJson = JSON.parse(valDot.stdout) as { valid: boolean; errors: unknown[] };
    expect(valDotJson.valid).toBe(true);
    expect(valDotJson.errors).toEqual([]);

    const repoMatchConf = await previewConfirm(svc.port, cookie, "role.match", {
      answers: { project_focus: "feature_delivery", reuse_preference: "allow_single_model" },
      scope: "all",
      include_all_dispatcher: false,
    });
    const applyMatch = await postJson(svc.port, cookie, "/api/v1/match/apply", {
      answers: { project_focus: "feature_delivery", reuse_preference: "allow_single_model" },
      scope: "all",
      include_all_dispatcher: false,
      confirmation: repoMatchConf,
    });
    expect(applyMatch.status).toBe(200);
    assertEnvelopeShape(applyMatch.body, "repo match apply");
    expect(applyMatch.body["ok"]).toBe(true);

    const repoApplyAllConf = await previewConfirm(svc.port, cookie, "role.apply_all", {
      profile: "repo-codex",
      include_all_dispatcher: true,
    });
    const applyAll = await postJson(svc.port, cookie, "/api/v1/roles/apply-all", {
      profile: "repo-codex",
      include_all_dispatcher: true,
      confirmation: repoApplyAllConf,
    });
    expect(applyAll.status).toBe(200);
    assertEnvelopeShape(applyAll.body, "repo apply-all");
    expect(applyAll.body["ok"]).toBe(true);

    const cfgJson = JSON.parse(readFileSync(join(repo, ".agent", "dispatch.config.json"), "utf8")) as {
      profiles: Record<string, { account?: string }>;
      roles: Record<string, { mode: string; profile?: string }>;
      hub_roles: Record<string, { profile?: string }>;
    };
    expect(cfgJson.profiles["repo-codex"]?.account).toBe("repo-codex-acct");
    expect(cfgJson.profiles["repo-claude-dot"]?.account).toBe("work.prod_1");
    expect(cfgJson.roles["execution"]?.profile).toBe("repo-codex");
    expect(cfgJson.roles["scheduler_agent"]?.profile).toBe("repo-codex");
    expect(cfgJson.hub_roles["exec"]?.profile).toBe("repo-codex");
  }, 60_000);
});
