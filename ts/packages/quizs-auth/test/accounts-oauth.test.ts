import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { redactSecrets, secretLikePaths, tokenShaped } from '@themis/base/secrets';
import { sha256Prefixed } from '@themis/broker/control-db';
import { BrokerKernel } from '@themis/broker/launcher';
import { V2_NORMALIZED_EXIT_CODES } from '@themis/contracts/quizs/v2-launch-manifest';
import { V2_TOOLS } from '@themis/contracts/quizs/v2-tools';
import {
  ACCOUNT_PROVIDERS,
  ALL_ACCOUNT_PROVIDER_IDS,
  PROVIDER_ID_ALIASES,
  PROVIDER_PRESETS,
  SUBSCRIPTION_OAUTH_RISK_WARNING,
  TIER1_ACCOUNT_PROVIDERS,
  canonicalRuntimeProviderId,
  getAccountProvider,
  getProviderPreset,
  isAccountProviderId,
  isApiKeyAccountProvider,
  isImplementedAccountProvider,
  isOAuthAccountProvider,
  isTier1AccountProvider,
  listAccountProviders,
  listProviderPresets,
  resolveAccountProvider,
  resolveAccountProviderId,
} from '@themis/quizs-auth/account-registry';
import {
  AccountStore,
  accountCredentialRef,
  computeAccountStatus,
  normalizeAccountModels,
  normalizeProviderBaseUrl,
} from '@themis/quizs-auth/accounts';
import {
  CredentialVault,
  type CredentialEntry,
  type EntryFactory,
} from '@themis/quizs-auth/credentials';
import {
  DefaultOAuthDriver,
  StubOAuthDriver,
  computeCodeChallenge,
  createOAuthDriver,
  fetchAccountUsage,
  fetchWithBackoff,
  loginAccount,
  logoutAccount,
  parseRetryAfterMs,
  refreshAccount,
  updateAccount,
} from '@themis/quizs-auth/oauth';
import { SecretGuard, containsOAuthOrBearerToken } from '@themis/quizs-auth/secrets';
import { digest } from '@themis/quizs-base/encoding';
import { QuizsError } from '@themis/quizs-contracts';
import type { ProviderInput } from '@themis/quizs-contracts/provider';
import { assertLivePlan, freezeLivePlan } from '@themis/quizs-providers/live-plan';
import {
  SubscriptionProvider,
  isKnownSubscriptionModel,
  makeSubscriptionProfile,
} from '@themis/quizs-providers/subscription-routes';

const QUIZS_CLI_ENTRY = fileURLToPath(import.meta.resolve('@themis/quizs-cli/main'));

function makeIsolatedEnv(configHome: string, extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    THEMIS_OAUTH_STUB: '1',
    THEMIS_CONFIG_HOME: configHome,
    THEMIS_VAULT_BACKEND: 'file',
  };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

async function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const previous = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(overrides)) {
    previous.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of previous.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function runQuizsCli(args: string[], env: NodeJS.ProcessEnv, input?: string): { status: number | null; stdout: string; stderr: string } {
  const res = spawnSync(process.execPath, [QUIZS_CLI_ENTRY, ...args], {
    encoding: 'utf8',
    env,
    input,
    timeout: 15_000,
    windowsHide: true,
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

function createMemoryEntryFactory(): {
  factory: EntryFactory;
  calls: { get: string[]; set: string[]; del: string[] };
  backing: Map<string, string>;
} {
  const backing = new Map<string, string>();
  const calls = { get: [] as string[], set: [] as string[], del: [] as string[] };
  const factory: EntryFactory = (service: string, name: string): CredentialEntry => {
    const key = `${service}:${name}`;
    return {
      getPassword() {
        calls.get.push(key);
        return backing.get(key) ?? null;
      },
      setPassword(value: string) {
        calls.set.push(key);
        backing.set(key, value);
      },
      deleteCredential() {
        calls.del.push(key);
        return backing.delete(key);
      },
    };
  };
  return { factory, calls, backing };
}

function makeFakeJwtWithExp(expEpochSeconds: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8').toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'sub-user', exp: expEpochSeconds }), 'utf8').toString('base64url');
  return `${header}.${payload}.sig_${randomUUID().replaceAll('-', '')}`;
}

function makeSubProviderInput(model: string, promptText: string): ProviderInput {
  return {
    model,
    thinking: 'high',
    system: 'You are a helpful test worker.',
    tools: [
      {
        name: 'mail_send',
        effect: 'write',
        description: 'Deliver terminal mail',
        schema: { type: 'object', properties: { summary: { type: 'string' } }, required: ['summary'] },
      },
    ],
    messages: [{ role: 'user', content: promptText }],
    output_limit_bytes: 1024 * 1024,
    stable_prefix_digest: digest('stable-prefix', { model, promptText }),
  };
}

describe('M1 Subscription Accounts, PKCE OAuth, Vault & Redaction Acceptance', () => {
  test('1. ACCOUNT_PROVIDERS exposes Tier 1 (claude-sub, codex-sub) and Tier 2 extensible catalog descriptors', () => {
    expect(TIER1_ACCOUNT_PROVIDERS).toEqual(['claude-sub', 'codex-sub']);
    expect(listAccountProviders()).toBe(ACCOUNT_PROVIDERS);

    for (const id of TIER1_ACCOUNT_PROVIDERS) {
      expect(isAccountProviderId(id)).toBe(true);
      expect(isTier1AccountProvider(id)).toBe(true);
      const desc = getAccountProvider(id);
      expect(desc).toBeDefined();
      expect(desc!.tier1Implemented).toBe(true);
      expect(desc!.category).toBe('subscription');
      expect(desc!.supportsUsage).toBe(true);
      expect(desc!.authModes).toContain('oauth_pkce');
      expect(desc!.authModes).toContain('setup_token');
      expect(desc!.defaultModels.length).toBeGreaterThan(0);
    }

    const claudeDesc = getAccountProvider('claude-sub')!;
    expect(claudeDesc.defaultModels).toContain('claude-sonnet-4-20250514');
    const codexDesc = getAccountProvider('codex-sub')!;
    expect(codexDesc.defaultModels).toContain('gpt-5-codex');

    const expectedTier2: Array<{ id: string; category: 'subscription' | 'api_key' }> = [
      { id: 'gemini-oauth', category: 'subscription' },
      { id: 'copilot-oauth', category: 'subscription' },
      { id: 'openai-api', category: 'api_key' },
      { id: 'anthropic-api', category: 'api_key' },
      { id: 'deepseek-api', category: 'api_key' },
      { id: 'stepfun-api', category: 'api_key' },
      { id: 'minimax-api', category: 'api_key' },
      { id: 'glm-api', category: 'api_key' },
      { id: 'qwen-oauth', category: 'subscription' },
      { id: 'cursor-sub', category: 'subscription' },
      { id: 'windsurf-sub', category: 'subscription' },
      { id: 'antigravity-oauth', category: 'subscription' },
      { id: 'custom-api', category: 'api_key' },
    ];
    expect(ALL_ACCOUNT_PROVIDER_IDS).toHaveLength(15);
    expect(listProviderPresets()).toBe(PROVIDER_PRESETS);
    expect(getProviderPreset('openrouter')).toMatchObject({
      provider: 'custom-api',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiFormat: 'openai.chat.v1',
    });
    expect(getProviderPreset('custom-anthropic')).toMatchObject({
      provider: 'custom-api',
      apiFormat: 'anthropic.messages.v1',
    });
    for (const item of expectedTier2) {
      expect(isAccountProviderId(item.id)).toBe(true);
      expect(isTier1AccountProvider(item.id)).toBe(false);
      expect(isImplementedAccountProvider(item.id)).toBe(true);
      expect(isApiKeyAccountProvider(item.id)).toBe(item.category === 'api_key');
      expect(isOAuthAccountProvider(item.id)).toBe(item.category === 'subscription');
      const desc = getAccountProvider(item.id);
      expect(desc).toBeDefined();
      expect(desc!.tier1Implemented).toBe(true);
      expect(desc!.category).toBe(item.category);
      expect(desc!.authModes.length).toBeGreaterThan(0);
      expect(desc!.defaultModels.length).toBeGreaterThan(0);
    }

    expect(isAccountProviderId('nonexistent-provider')).toBe(false);
    expect(isImplementedAccountProvider('nonexistent-provider')).toBe(false);
    expect(getAccountProvider('nonexistent-provider')).toBeUndefined();

    // CLI auth providers --json matches catalog
    const tmp = mkdtempSync(join(tmpdir(), 'themis-m1-providers-'));
    try {
      const cliRes = runQuizsCli(['auth', 'providers', '--json'], makeIsolatedEnv(tmp));
      expect(cliRes.status).toBe(0);
      const body = JSON.parse(cliRes.stdout) as { ok: boolean; config_home: string; providers: typeof ACCOUNT_PROVIDERS };
      expect(body.ok).toBe(true);
      expect(body.config_home).toBe(tmp);
      expect(body.providers.map((p) => p.id)).toEqual(ACCOUNT_PROVIDERS.map((p) => p.id));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 15_000);

  test('2a. PKCE loopback validates state & code_challenge and rejects mismatches/non-Tier-1 providers', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-m1-pkce-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const driver = createOAuthDriver();
        expect(driver).toBeInstanceOf(StubOAuthDriver);

        // Unknown provider rejected
        await expect(
          loginAccount({ provider: 'nonexistent-provider', accountId: 'bad-1' }),
        ).rejects.toMatchObject({ errorClass: 'UNSUPPORTED_PROVIDER' });

        for (const provider of TIER1_ACCOUNT_PROVIDERS) {
          const session = await driver.startPkceLoopback({
            provider,
            account_id: `acct-${provider}`,
          });
          try {
            const authUrl = new URL(session.authorize_url);
            expect(authUrl.hostname).toBe('127.0.0.1');
            expect(authUrl.pathname).toBe('/stub-authorize');
            expect(authUrl.searchParams.get('state')).toBe(session.state);
            expect(authUrl.searchParams.get('code_challenge')).toBe(session.code_challenge);
            expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
            expect(computeCodeChallenge(session.code_verifier)).toBe(session.code_challenge);

            // Bad state on /stub-authorize -> 400
            const badStateUrl = new URL(session.authorize_url);
            badStateUrl.searchParams.set('state', 'wrong-state');
            const badStateRes = await fetch(badStateUrl, { redirect: 'manual' });
            expect(badStateRes.status).toBe(400);

            // Bad code_challenge on /stub-authorize -> 400
            const badChalUrl = new URL(session.authorize_url);
            badChalUrl.searchParams.set('code_challenge', 'wrong-challenge');
            const badChalRes = await fetch(badChalUrl, { redirect: 'manual' });
            expect(badChalRes.status).toBe(400);

            // Non-S256 method -> 400
            const badMethodUrl = new URL(session.authorize_url);
            badMethodUrl.searchParams.set('code_challenge_method', 'plain');
            const badMethodRes = await fetch(badMethodUrl, { redirect: 'manual' });
            expect(badMethodRes.status).toBe(400);

            // Wrong state on /callback -> 400 + callback rejects with AUTH
            const cbWait = session.waitForCallback(5_000).then(
              () => null,
              (err: unknown) => err,
            );
            const badCbUrl = new URL(session.redirect_uri);
            badCbUrl.searchParams.set('code', 'some-code');
            badCbUrl.searchParams.set('state', 'forged-state');
            const [badCbRes, cbErr] = await Promise.all([fetch(badCbUrl), cbWait]);
            expect(badCbRes.status).toBe(400);
            expect(cbErr).toMatchObject({ errorClass: 'AUTH' });
          } finally {
            await session.close();
          }

          // Wrong code_verifier during token exchange -> AUTH
          const session2 = await driver.startPkceLoopback({ provider, account_id: `acct-${provider}-v` });
          try {
            const cbPromise = session2.waitForCallback(5_000);
            const okAuth = await fetch(session2.authorize_url, { redirect: 'follow' });
            expect(okAuth.status).toBe(200);
            const cb = await cbPromise;
            await expect(
              driver.completePkceCode({
                provider,
                account_id: `acct-${provider}-v`,
                code: cb.code,
                code_verifier: 'tampered-verifier-value',
                redirect_uri: session2.redirect_uri,
              }),
            ).rejects.toMatchObject({ errorClass: 'AUTH' });
          } finally {
            await session2.close();
          }

          // Wrong state in pasted callback URL -> AUTH
          const session3 = await driver.startPkceLoopback({ provider, account_id: `acct-${provider}-u` });
          try {
            await expect(
              driver.completePkceCode({
                provider,
                account_id: `acct-${provider}-u`,
                code: `${session3.redirect_uri}?code=abc&state=bad-state`,
                code_verifier: session3.code_verifier,
                redirect_uri: session3.redirect_uri,
              }),
            ).rejects.toMatchObject({ errorClass: 'AUTH' });
          } finally {
            await session3.close();
          }
        }
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 15_000);

  test('2b. Full lifecycle (PKCE login, setup-token, refresh, usage, logout) via API + EntryFactory injection', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-m1-lifecycle-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const store = new AccountStore({ configHome: tmp });

        // 1. Both Tier 1 providers via real localhost PKCE loopback
        for (const provider of TIER1_ACCOUNT_PROVIDERS) {
          const accountId = `${provider}-main`;
          let seenAuthUrl = '';
          const loggedIn = await loginAccount({
            provider,
            accountId,
            label: `Primary ${provider}`,
            store,
            onAuthorizeUrl(url) {
              seenAuthUrl = url;
            },
          });
          expect(seenAuthUrl).toContain('http://127.0.0.1:');
          expect(seenAuthUrl).toContain('/stub-authorize');
          expect(loggedIn.account_id).toBe(accountId);
          expect(loggedIn.provider).toBe(provider);
          expect(loggedIn.auth_mode).toBe('oauth_pkce');
          expect(loggedIn.status).toBe('active');
          expect(loggedIn.credential_ref).toBe(`quizs:account:${accountId}`);

          // Token refresh rotates access_token
          let beforeToken = '';
          await store.useSecret(accountId, new SecretGuard(), (sec) => {
            beforeToken = sec.access_token;
          });
          const refreshed = await refreshAccount({ accountId, store });
          expect(refreshed.status).toBe('active');
          let afterToken = '';
          await store.useSecret(accountId, new SecretGuard(), (sec) => {
            afterToken = sec.access_token;
          });
          expect(afterToken).not.toBe(beforeToken);
          expect(afterToken).toContain('_refreshed');

          // Usage snapshot
          const withUsage = await fetchAccountUsage({ accountId, store });
          expect(withUsage.last_usage).toBeDefined();
          expect(withUsage.last_usage!.window_5h_remaining_pct).toBe(92);
          expect(withUsage.last_usage!.window_7d_remaining_pct).toBe(84);
          expect(withUsage.last_usage!.status).toBe('stub');
        }

        // 2. setup-token ingestion for claude-sub (with JWT expiry)
        const futureExp = Math.floor(Date.now() / 1000) + 7200;
        const setupJwt = makeFakeJwtWithExp(futureExp);
        const setupSummary = await loginAccount({
          provider: 'claude-sub',
          accountId: 'claude-setup',
          mode: 'token',
          token: setupJwt,
          store,
        });
        expect(setupSummary.auth_mode).toBe('setup_token');
        expect(setupSummary.status).toBe('active');
        expect(setupSummary.expires_at).toBe(new Date(futureExp * 1000).toISOString());
        await expect(refreshAccount({ accountId: 'claude-setup', store })).rejects.toMatchObject({
          errorClass: 'AUTH',
        });
        const setupUsage = await fetchAccountUsage({ accountId: 'claude-setup', store });
        expect(setupUsage.last_usage?.status).toBe('stub');

        // 3. AccountStore logout cleans record and vault secret
        for (const id of ['claude-sub-main', 'codex-sub-main', 'claude-setup']) {
          const out = await logoutAccount({ accountId: id, store });
          expect(out).toEqual({ account_id: id, removed_record: true, removed_secret: true });
          expect(await store.get(id)).toBeNull();
          expect(await store.hasSecret(id)).toBe(false);
        }

        // 4. EntryFactory injection into CredentialVault + AccountStore
        const mem = createMemoryEntryFactory();
        const injectedVault = new CredentialVault(mem.factory, tmp);
        const injectedStore = new AccountStore({ configHome: tmp, vault: injectedVault });
        await loginAccount({
          provider: 'codex-sub',
          accountId: 'codex-injected',
          store: injectedStore,
        });
        expect(mem.calls.set).toEqual(['Quizs.account.v1:codex-injected']);
        expect(mem.calls.get.length).toBeGreaterThan(0);
        const guard = new SecretGuard();
        await injectedStore.useSecret('codex-injected', guard, (sec) => {
          expect(sec.access_token).toContain('themis_stub_atok_codex-sub_codex-injected');
          expect(() => guard.assertSafe({ leaked: sec.access_token })).toThrow(QuizsError);
        });
        await logoutAccount({ accountId: 'codex-injected', store: injectedStore });
        expect(mem.calls.del).toEqual(['Quizs.account.v1:codex-injected']);
        expect(mem.backing.size).toBe(0);
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);

  test('2c. CLI end-to-end lifecycle (login PKCE/token, list, usage, refresh, logout) with zero leaked secrets', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-m1-cli-lifecycle-'));
    try {
      const cliHome = join(tmp, 'cli-home');
      const env = makeIsolatedEnv(cliHome);
      const setupSecret = `sk-ant-oat01-${randomUUID().replaceAll('-', '')}`;

      const loginClaude = runQuizsCli(
        ['auth', 'login', '--provider', 'claude-sub', '--account', 'cli-claude', '--label', 'Claude CLI', '--json'],
        env,
      );
      expect(loginClaude.status).toBe(0);
      expect(JSON.parse(loginClaude.stdout).account.status).toBe('active');

      const loginCodex = runQuizsCli(
        ['auth', 'login', '--provider', 'codex-sub', '--account', 'cli-codex', '--label', 'Codex CLI', '--json'],
        env,
      );
      expect(loginCodex.status).toBe(0);
      expect(JSON.parse(loginCodex.stdout).account.status).toBe('active');

      const loginSetup = runQuizsCli(
        ['auth', 'login', '--provider', 'claude-sub', '--account', 'cli-setup', '--mode', 'token', '--token', setupSecret, '--json'],
        env,
      );
      expect(loginSetup.status).toBe(0);
      expect(JSON.parse(loginSetup.stdout).account.auth_mode).toBe('setup_token');

      const listed = runQuizsCli(['auth', 'list', '--json'], env);
      expect(listed.status).toBe(0);
      const listedBody = JSON.parse(listed.stdout) as { ok: boolean; accounts: Array<{ account_id: string }> };
      expect(listedBody.accounts.map((a) => a.account_id)).toEqual(['cli-claude', 'cli-codex', 'cli-setup']);

      const usageAll = runQuizsCli(['auth', 'usage', '--json'], env);
      expect(usageAll.status).toBe(0);
      const usageBody = JSON.parse(usageAll.stdout) as {
        ok: boolean;
        accounts: Array<{ account_id: string; last_usage?: { window_5h_remaining_pct?: number; window_7d_remaining_pct?: number; status: string } }>;
      };
      expect(usageBody.accounts).toHaveLength(3);
      for (const acct of usageBody.accounts) {
        expect(acct.last_usage?.window_5h_remaining_pct).toBe(92);
        expect(acct.last_usage?.window_7d_remaining_pct).toBe(84);
        expect(acct.last_usage?.status).toBe('stub');
      }

      const refreshedCodex = runQuizsCli(['auth', 'refresh', '--account', 'cli-codex', '--json'], env);
      expect(refreshedCodex.status).toBe(0);
      expect(JSON.parse(refreshedCodex.stdout).account.status).toBe('active');

      // Zero raw secrets in accounts/index.json and all CLI outputs
      const indexText = readFileSync(join(cliHome, 'accounts', 'index.json'), 'utf8');
      for (const text of [
        indexText,
        loginClaude.stdout,
        loginClaude.stderr,
        loginCodex.stdout,
        loginCodex.stderr,
        loginSetup.stdout,
        loginSetup.stderr,
        listed.stdout,
        usageAll.stdout,
        refreshedCodex.stdout,
      ]) {
        expect(text).not.toContain('"access_token":');
        expect(text).not.toContain('"refresh_token":');
        expect(text).not.toContain('"setup_token":');
        expect(text).not.toContain('themis_stub_atok');
        expect(text).not.toContain('themis_stub_rtok');
        expect(text).not.toContain(setupSecret);
      }

      for (const id of ['cli-claude', 'cli-codex', 'cli-setup']) {
        const out = runQuizsCli(['auth', 'logout', '--account', id, '--json'], env);
        expect(out.status).toBe(0);
        expect(JSON.parse(out.stdout)).toMatchObject({ ok: true, account_id: id, removed_record: true, removed_secret: true });
      }
      const afterLogout = runQuizsCli(['auth', 'list', '--json'], env);
      expect(afterLogout.status).toBe(0);
      expect(JSON.parse(afterLogout.stdout).accounts).toEqual([]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 60_000);

  test('3a. Vault symlink/mode security boundaries and SecretGuard/redactSecrets scrubbing', async () => {
    // SecretGuard + @themis/base/secrets redaction of OAuth / Bearer tokens
    const sampleJwt = makeFakeJwtWithExp(Math.floor(Date.now() / 1000) + 3600);
    const sampleBearer = `Bearer sk-ant-oat01-${randomUUID().replaceAll('-', '')}`;
    const sampleStubAtok = `themis_stub_atok_claude_sub_${randomUUID().replaceAll('-', '')}`;
    const sampleStubRtok = `themis_stub_rtok_codex_sub_${randomUUID().replaceAll('-', '')}`;

    expect(containsOAuthOrBearerToken(sampleBearer)).toBe(true);
    expect(containsOAuthOrBearerToken(sampleJwt)).toBe(true);
    expect(containsOAuthOrBearerToken(sampleStubAtok)).toBe(true);
    expect(containsOAuthOrBearerToken(sampleStubRtok)).toBe(true);
    expect(tokenShaped(sampleBearer)).toBe(true);
    expect(tokenShaped(sampleJwt)).toBe(true);
    expect(tokenShaped(sampleStubAtok)).toBe(true);
    expect(tokenShaped(sampleStubRtok)).toBe(true);

    const guard = new SecretGuard();
    expect(() => guard.assertSafe({ authorization: sampleBearer })).toThrow(QuizsError);
    expect(() => guard.assertSafe({ token: sampleJwt })).toThrow(QuizsError);
    expect(() => guard.assertSafe({ access_token: 'arbitrary-token-value' })).toThrow(QuizsError);
    expect(() => guard.assertSafe({ refresh_token: 'arbitrary-refresh-value' })).toThrow(QuizsError);
    expect(() => guard.assertSafe({ setup_token: 'arbitrary-setup-value' })).toThrow(QuizsError);

    const rawLog = [
      `Authorization: ${sampleBearer}`,
      `jwt=${sampleJwt}`,
      `atok=${sampleStubAtok}`,
      `rtok=${sampleStubRtok}`,
      `{"access_token":"tok_abc12345678","refresh_token":"rtok_xyz12345678","setup_token":"stok_12345678"}`,
    ].join('\n');
    const redacted = redactSecrets(rawLog);
    expect(redacted).not.toContain(sampleJwt);
    expect(redacted).not.toContain(sampleStubAtok);
    expect(redacted).not.toContain(sampleStubRtok);
    expect(redacted).not.toContain('sk-ant-oat01-');
    expect(redacted).not.toContain('tok_abc12345678');
    expect(redacted).not.toContain('rtok_xyz12345678');
    expect(redacted).not.toContain('stok_12345678');
    expect(secretLikePaths(new Map([['access_token', 'abc']])).length).toBeGreaterThan(0);

    // File vault 0600 & symlink refusal boundaries
    const tmp = mkdtempSync(join(tmpdir(), 'themis-m1-vault-sec-'));
    try {
      await withEnv({ THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const vault = new CredentialVault(undefined, tmp);
        const ref = accountCredentialRef('vault-sec-acct');
        await vault.set(ref, 'themis_stub_atok_vault_sec_12345678');
        const secretFile = join(tmp, 'vault', 'Quizs.account.v1.vault-sec-acct.secret');
        expect(existsSync(secretFile)).toBe(true);

        if (process.platform !== 'win32') {
          expect(lstatSync(secretFile).mode & 0o777).toBe(0o600);
          chmodSync(secretFile, 0o644);
          await expect(vault.use(ref, new SecretGuard(), () => {})).rejects.toMatchObject({
            errorClass: 'CREDENTIAL_UNAVAILABLE',
          });
          chmodSync(secretFile, 0o600);
        }

        // Symlink file test (when OS privilege permits file symlinks)
        const symlinkRef = accountCredentialRef('symlink-file-acct');
        const targetFile = join(tmp, 'outside-secret.txt');
        writeFileSync(targetFile, 'outside-secret-value', 'utf8');
        const symlinkPath = join(tmp, 'vault', 'Quizs.account.v1.symlink-file-acct.secret');
        let fileSymlinkCreated = false;
        try {
          symlinkSync(targetFile, symlinkPath, 'file');
          fileSymlinkCreated = true;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EPERM') throw err;
        }
        if (fileSymlinkCreated) {
          await expect(vault.use(symlinkRef, new SecretGuard(), () => {})).rejects.toMatchObject({
            errorClass: 'CREDENTIAL_UNAVAILABLE',
          });
        }

        // Directory junction/symlink on vault directory itself (works unprivileged on Windows as 'junction')
        const junctionHome = join(tmp, 'junction-home');
        const realVaultTarget = join(tmp, 'real-vault-target');
        mkdirSync(junctionHome, { recursive: true });
        mkdirSync(realVaultTarget, { recursive: true });
        writeFileSync(
          join(realVaultTarget, 'Quizs.account.v1.junc-acct.secret'),
          'themis_stub_atok_junction_12345678',
          'utf8',
        );
        symlinkSync(
          realVaultTarget,
          join(junctionHome, 'vault'),
          process.platform === 'win32' ? 'junction' : 'dir',
        );
        const junctionVault = new CredentialVault(undefined, junctionHome);
        await expect(
          junctionVault.use(accountCredentialRef('junc-acct'), new SecretGuard(), () => {}),
        ).rejects.toMatchObject({ errorClass: 'CREDENTIAL_UNAVAILABLE' });

        // Compute status helper sanity check
        expect(computeAccountStatus({ expires_at: new Date(Date.now() - 1000).toISOString() }, true)).toBe('expired');
        expect(computeAccountStatus({ expires_at: new Date(Date.now() + 60_000).toISOString() }, true)).toBe('expiring');
        expect(computeAccountStatus({ expires_at: new Date(Date.now() + 3600_000).toISOString() }, true)).toBe('active');
        expect(computeAccountStatus({}, false)).toBe('missing_secret');
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 15_000);

  test('3b. live-plan.ts accepts quizs:account:<id> + subscription models and SubscriptionProvider works with injected SubscriptionTransport', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-m1-plan-sub-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        // live-plan.ts accepts quizs:account:<id> + subscription models
        expect(isKnownSubscriptionModel('claude-sonnet-4-20250514')).toBe(true);
        expect(isKnownSubscriptionModel('gpt-5-codex')).toBe(true);

        const claudePlan = freezeLivePlan({
          schema_version: 'quizs.live-plan.v1',
          plan_id: 'sub-plan-claude-1',
          purpose: 'qualified',
          endpoint: 'https://api.anthropic.com/v1/messages',
          model: 'claude-sonnet-4-20250514',
          credential_ref: 'quizs:account:claude-sub-main',
          account_partition: digest('acct', 'claude-sub-main'),
          authorization_digest: digest('auth', 'claude-sub-main'),
          expires_at_ms: Date.now() + 3600_000,
          max_requests: 10,
          max_attempts: 10,
          cost_policy: 'user_unbounded',
          max_cost_microusd: null,
          max_tool_calls: 64,
          max_input_bytes: 1024 * 1024,
          max_response_bytes: 2 * 1024 * 1024,
          max_object_bytes: 2 * 1024 * 1024,
          max_output_tokens: 16384,
          context_limit_tokens: 200_000,
          window_policy: 'accept_unverified_window',
          queue_timeout_ms: 10_000,
          turn_timeout_ms: 60_000,
          cache: { mode: 'automatic_prefix', max_ttl_seconds: null, max_storage_microusd: '0' },
        });
        expect(() => assertLivePlan(claudePlan)).not.toThrow();

        const codexPlan = freezeLivePlan({
          ...claudePlan,
          plan_id: 'sub-plan-codex-1',
          endpoint: 'https://chatgpt.com/backend-api/codex/responses',
          model: 'gpt-5-codex',
          credential_ref: 'quizs:account:codex-sub-main',
          account_partition: digest('acct', 'codex-sub-main'),
          authorization_digest: digest('auth', 'codex-sub-main'),
        });
        expect(() => assertLivePlan(codexPlan)).not.toThrow();

        // SubscriptionProvider with injected SubscriptionTransport (including auto-refresh of expiring secret)
        const store = new AccountStore({ configHome: tmp });
        await store.upsert(
          {
            account_id: 'claude-injected',
            provider: 'claude-sub',
            auth_mode: 'oauth_pkce',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 5_000).toISOString(), // within 60s refresh threshold
          },
          {
            access_token: 'themis_stub_atok_stale_token_1234',
            refresh_token: 'themis_stub_rtok_claude_injected_1234',
            token_type: 'Bearer',
            expires_at: new Date(Date.now() + 5_000).toISOString(),
          },
        );

        const guard = new SecretGuard();
        const seenTokens: string[] = [];
        const provider = await SubscriptionProvider.open({
          provider: 'claude-sub',
          accountId: 'claude-injected',
          model: 'claude-sonnet-4-20250514',
          stateDirectory: join(tmp, 'state'),
          accountStore: store,
          vault: store.vault,
          guard,
          profile: makeSubscriptionProfile({
            provider: 'claude-sub',
            accountId: 'claude-injected',
            model: 'claude-sonnet-4-20250514',
          }),
          transport: async (input) => {
            seenTokens.push(input.access_token);
            expect(input.provider).toBe('claude-sub');
            expect(input.endpoint).toBe('https://api.anthropic.com/v1/messages');
            return {
              model: input.model,
              thinking: null,
              text: 'Injected transport OK',
              tool_calls: [],
              usage: [],
              complete: true,
            };
          },
        });
        try {
          const prepared = provider.prepare(makeSubProviderInput('claude-sonnet-4-20250514', 'hello'));
          expect(() => guard.assertSafe(prepared)).not.toThrow();
          const resp = await provider.complete(prepared, new AbortController().signal);
          expect(resp.text).toBe('Injected transport OK');
          expect(seenTokens).toHaveLength(1);
          expect(seenTokens[0]).toContain('_refreshed');
        } finally {
          provider.close();
        }
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 15_000);

  test('3c. End-to-end BrokerKernel + worker-run.ts + SubscriptionProvider loopback SSE turn (no static qualification.json) & broker env stripping', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-m1-e2e-sub-'));
    const repoRoot = join(tmp, 'repo');
    const configHome = join(tmp, 'config');
    const srcDir = join(repoRoot, 'src');
    const buildDir = join(repoRoot, 'build');
    const tmpDir = join(repoRoot, 'tmp');
    const draftDir = join(repoRoot, 'draft');
    const providerStateDir = join(tmp, 'provider-state');
    for (const d of [srcDir, buildDir, tmpDir, draftDir, providerStateDir, join(repoRoot, '.agent')]) {
      mkdirSync(d, { recursive: true });
    }
    writeFileSync(join(srcDir, 'README.md'), 'subscription e2e\n', 'utf8');

    // Login both accounts into isolated file vault
    const envOverrides: Record<string, string | undefined> = {
      THEMIS_OAUTH_STUB: '1',
      THEMIS_CONFIG_HOME: configHome,
      THEMIS_VAULT_BACKEND: 'file',
      CLAUDE_SETUP_TOKEN: 'sk-ant-oat01-must-be-stripped-by-broker-123456',
      CODEX_OAUTH_TOKEN: 'oauth_tok_must_be_stripped_by_broker_123456',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth_tok_cc_stripped_123456',
      OPENAI_ACCESS_TOKEN: 'oauth_tok_openai_stripped_123456',
      ANTHROPIC_AUTH_TOKEN: 'oauth_tok_ant_stripped_123456',
      THEMIS_OAUTH_TOKEN: 'oauth_tok_themis_stripped_123456',
    };

    const capturedAuthHeaders: string[] = [];
    let turnStep = 0;

    // Loopback SSE server speaking Anthropic Messages SSE (turn 1: bash_exec env probe, turn 2: mail_send DELIVERED)
    const server = createServer(async (req, res) => {
      for await (const _chunk of req) {
        // drain
      }
      const authHeader = String(req.headers['authorization'] ?? '');
      capturedAuthHeaders.push(authHeader);

      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      turnStep += 1;

      if (req.url === '/claude/v1/messages') {
        if (turnStep === 1) {
          const envCheckScript =
            "console.log(JSON.stringify({stub:process.env.THEMIS_OAUTH_STUB??null,claude:process.env.CLAUDE_SETUP_TOKEN??null,codex:process.env.CODEX_OAUTH_TOKEN??null,cc:process.env.CLAUDE_CODE_OAUTH_TOKEN??null,oai:process.env.OPENAI_ACCESS_TOKEN??null,ant:process.env.ANTHROPIC_AUTH_TOKEN??null,thm:process.env.THEMIS_OAUTH_TOKEN??null}))";
          const argsJson = JSON.stringify({
            runner_profile: 'bun_ro',
            argv: ['-e', envCheckScript],
          });
          res.write(
            `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_1', model: 'claude-sonnet-4-20250514', usage: { input_tokens: 100, output_tokens: 10 } } })}\n\n`,
          );
          res.write(
            `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu_env_1', name: 'bash_exec' } })}\n\n`,
          );
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: argsJson } })}\n\n`,
          );
          res.write(
            `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 25 } })}\n\n`,
          );
          res.write('data: [DONE]\n\n');
          res.end();
          return;
        }
        const mailArgs = JSON.stringify({
          to: 'womovie-c8',
          in_reply_to: null,
          kind: 'DELIVERY',
          disposition: 'DELIVERED',
          summary: 'subscription turn finished',
          verification: 'checked',
          deviation: '无',
          decision_needed: '无',
          evidence_ids: [],
          candidate_manifest_sha256: sha256Prefixed('candidate'),
          commit_oid: null,
        });
        res.write(
          `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_2', model: 'claude-sonnet-4-20250514', usage: { input_tokens: 120, output_tokens: 15 } } })}\n\n`,
        );
        res.write(
          `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu_mail_1', name: 'mail_send' } })}\n\n`,
        );
        res.write(
          `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: mailArgs } })}\n\n`,
        );
        res.write(
          `event: message_delta\ndata: ${JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 30 } })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      // Codex Responses SSE
      const codexMailArgs = JSON.stringify({
        to: 'womovie-c8',
        in_reply_to: null,
        kind: 'DELIVERY',
        disposition: 'DELIVERED',
        summary: 'codex subscription turn finished',
        verification: 'checked',
        deviation: '无',
        decision_needed: '无',
        evidence_ids: [],
        candidate_manifest_sha256: null,
        commit_oid: null,
      });
      res.write(
        `event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'resp_codex_1', model: 'gpt-5-codex' } })}\n\n`,
      );
      res.write(
        `event: response.output_item.added\ndata: ${JSON.stringify({ type: 'response.output_item.added', item: { type: 'function_call', id: 'fc_1', call_id: 'call_codex_1', name: 'mail_send' } })}\n\n`,
      );
      res.write(
        `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({ type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: codexMailArgs })}\n\n`,
      );
      res.write(
        `event: response.completed\ndata: ${JSON.stringify({
          type: 'response.completed',
          response: {
            id: 'resp_codex_1',
            model: 'gpt-5-codex',
            status: 'completed',
            usage: { input_tokens: 90, output_tokens: 20, input_tokens_details: { cached_tokens: 10 } },
          },
        })}\n\n`,
      );
      res.write('data: [DONE]\n\n');
      res.end();
    });

    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', rejectListen);
        resolveListen();
      });
    });
    const port = (server.address() as AddressInfo).port;

    let kernel: BrokerKernel | undefined;
    try {
      await withEnv(envOverrides, async () => {
        const store = new AccountStore({ configHome });
        await loginAccount({ provider: 'claude-sub', accountId: 'e2e-claude', store });
        await loginAccount({ provider: 'codex-sub', accountId: 'e2e-codex', store });

        kernel = await BrokerKernel.open({
          repoRoot,
          quizsCommand: [process.execPath, QUIZS_CLI_ENTRY],
          importLegacy: false,
        });

        // Run claude-sub worker without static qualification.json; also verify bash_exec env stripping
        const claudeOutcome = await kernel.launchWorker({
          taskId: 'task_sub_claude',
          projectId: 'proj_sub_e2e',
          phase: 'EXECUTE',
          workerName: 'exec-step',
          role: 'executor',
          attemptPurpose: 'STAGE',
          promptText: 'Check env and finalize via mail_send.',
          roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
          sourceManifestSha256: sha256Prefixed('sub-src'),
          roleTools: [...V2_TOOLS],
          backendProfile: 'TOOLS_ONLY',
          providerRef: 'claude-sub',
          modelId: 'claude-sonnet-4-20250514',
          requestedThinkingLevel: 'high',
          degradationPolicy: 'allow_explicit',
          requireRoleSchemaValidation: false,
          limits: {
            timeout_ms: 15_000,
            command_timeout_ms: 8_000,
            max_inference_calls: 4,
            max_tool_calls: 8,
          },
          runnerProfiles: {
            bun_ro: {
              id: 'bun_ro',
              kind: 'bun',
              executable: process.execPath,
              allow_script: false,
              allowed_subcommands: ['-e'],
              env_allowlist: {
                THEMIS_OAUTH_STUB: '1',
                CLAUDE_SETUP_TOKEN: 'sk-ant-oat01-allowlist-must-be-stripped',
                CODEX_OAUTH_TOKEN: 'oauth_tok_allowlist_must_be_stripped',
              },
              max_timeout_ms: 8_000,
            },
          },
          providerBundle: {
            mode: 'subscription',
            subscription_mode: true,
            account_id: 'e2e-claude',
            provider_state_dir: providerStateDir,
            loopback_endpoint: `http://127.0.0.1:${port}/claude/v1/messages`,
            test_mode: true,
            // Explicitly NO qualification field
          },
        });

        const claudeLogs = [
          existsSync(claudeOutcome.stderrLog) ? readFileSync(claudeOutcome.stderrLog, 'utf8') : '',
          existsSync(claudeOutcome.stdoutLog) ? readFileSync(claudeOutcome.stdoutLog, 'utf8') : '',
          JSON.stringify(claudeOutcome.telemetry),
        ].join('\n---LOG---\n');
        expect(claudeOutcome.normalizedCode, claudeLogs).toBe(
          V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED,
        );
        expect(claudeOutcome.finalized).toBe(true);
        expect(claudeOutcome.logicalDisposition).toBe('DELIVERED');
        expect(capturedAuthHeaders[0]).toBe('Bearer themis_stub_atok_claude-sub_e2e-claude_v1');

        // Inspect bash_exec tool call output to prove broker stripped token envs and kept THEMIS_OAUTH_STUB=1
        const bashRow = kernel.controlDb.db
          .prepare(`SELECT result_json FROM tool_calls WHERE attempt_id = ? AND tool_name = 'bash_exec'`)
          .get(claudeOutcome.attemptId) as { result_json: string } | undefined;
        expect(bashRow).toBeDefined();
        const bashParsed = JSON.parse(bashRow!.result_json) as {
          ok: boolean;
          data?: { normalized_status?: string; stdout_summary?: string };
        };
        expect(bashParsed.ok, bashRow!.result_json).toBe(true);
        expect(bashParsed.data?.normalized_status).toBe('OK');
        const bashEnvProbe = JSON.parse(String(bashParsed.data?.stdout_summary ?? '{}')) as Record<string, string | null>;
        expect(bashEnvProbe).toEqual({
          stub: '1',
          claude: null,
          codex: null,
          cc: null,
          oai: null,
          ant: null,
          thm: null,
        });

        // Run codex-sub worker without static qualification.json
        const codexOutcome = await kernel.launchWorker({
          taskId: 'task_sub_codex',
          projectId: 'proj_sub_e2e',
          phase: 'PLAN',
          workerName: 'planner-opus',
          role: 'planner',
          attemptPurpose: 'STAGE',
          promptText: 'Finalize codex turn via mail_send.',
          roots: { src: srcDir, build: buildDir, tmp: tmpDir, draft: draftDir },
          sourceManifestSha256: sha256Prefixed('sub-src'),
          roleTools: [...V2_TOOLS],
          backendProfile: 'TOOLS_ONLY',
          providerRef: 'codex-sub',
          modelId: 'gpt-5-codex',
          requestedThinkingLevel: 'medium',
          degradationPolicy: 'allow_explicit',
          requireRoleSchemaValidation: false,
          limits: {
            timeout_ms: 15_000,
            command_timeout_ms: 8_000,
            max_inference_calls: 4,
            max_tool_calls: 8,
          },
          providerBundle: {
            mode: 'subscription',
            subscription_mode: true,
            account_id: 'e2e-codex',
            provider_state_dir: providerStateDir,
            loopback_endpoint: `http://127.0.0.1:${port}/codex/responses`,
            test_mode: true,
          },
        });

        const codexLogs = [
          existsSync(codexOutcome.stderrLog) ? readFileSync(codexOutcome.stderrLog, 'utf8') : '',
          existsSync(codexOutcome.stdoutLog) ? readFileSync(codexOutcome.stdoutLog, 'utf8') : '',
          JSON.stringify(codexOutcome.telemetry),
        ].join('\n---LOG---\n');
        expect(codexOutcome.normalizedCode, codexLogs).toBe(
          V2_NORMALIZED_EXIT_CODES.TURN_FINALIZED,
        );
        expect(codexOutcome.finalized).toBe(true);
        expect(codexOutcome.logicalDisposition).toBe('DELIVERED');
        expect(capturedAuthHeaders.at(-1)).toBe('Bearer themis_stub_atok_codex-sub_e2e-codex_v1');

        // Confirm neither subscription token nor stripped env leaked into control.db artifacts, events, or logs
        const artifactRows = kernel.controlDb.db
          .prepare('SELECT artifact_id FROM artifacts')
          .all() as Array<{ artifact_id: string }>;
        const eventRows = kernel.controlDb.db
          .prepare('SELECT payload_json FROM events')
          .all() as Array<{ payload_json: string }>;
        const textsToScan: string[] = [
          ...artifactRows.map((r) => kernel!.controlDb.readArtifactText(r.artifact_id).text),
          ...eventRows.map((r) => r.payload_json),
          existsSync(claudeOutcome.stdoutLog) ? readFileSync(claudeOutcome.stdoutLog, 'utf8') : '',
          existsSync(claudeOutcome.stderrLog) ? readFileSync(claudeOutcome.stderrLog, 'utf8') : '',
          existsSync(codexOutcome.stdoutLog) ? readFileSync(codexOutcome.stdoutLog, 'utf8') : '',
          existsSync(codexOutcome.stderrLog) ? readFileSync(codexOutcome.stderrLog, 'utf8') : '',
        ];
        for (const text of textsToScan) {
          expect(text).not.toContain('themis_stub_atok');
          expect(text).not.toContain('themis_stub_rtok');
          expect(text).not.toContain('sk-ant-oat01-must-be-stripped-by-broker-123456');
          expect(text).not.toContain('oauth_tok_must-be-stripped-by-broker-123456');
        }
      });
    } finally {
      await kernel?.close();
      await new Promise<void>((done) => {
        server.closeAllConnections?.();
        server.close(() => done());
      });
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 45_000);
});

describe('IT-07: Provider Naming Unification, OAuth Risk Warning & Backoff', () => {
  test('PROVIDER_ID_ALIASES and bidirectional provider resolution preserve strict isAccountProviderId', () => {
    expect(PROVIDER_ID_ALIASES['openai']).toBe('openai-api');
    expect(PROVIDER_ID_ALIASES['anthropic']).toBe('anthropic-api');
    expect(PROVIDER_ID_ALIASES['deepseek']).toBe('deepseek-api');
    expect(PROVIDER_ID_ALIASES['stepfun']).toBe('stepfun-api');
    expect(PROVIDER_ID_ALIASES['stepfun-cn-step-plan']).toBe('stepfun-api');
    expect(PROVIDER_ID_ALIASES['minimax']).toBe('minimax-api');
    expect(PROVIDER_ID_ALIASES['minimax-m-plan']).toBe('minimax-api');
    expect(PROVIDER_ID_ALIASES['glm']).toBe('glm-api');
    expect(PROVIDER_ID_ALIASES['glm-coding-plan']).toBe('glm-api');

    // Strict canonical check rejects runtime/profile aliases
    expect(isAccountProviderId('openai-api')).toBe(true);
    expect(isAccountProviderId('openai')).toBe(false);
    expect(isAccountProviderId('anthropic-api')).toBe(true);
    expect(isAccountProviderId('anthropic')).toBe(false);
    expect(isAccountProviderId('deepseek-api')).toBe(true);
    expect(isAccountProviderId('deepseek')).toBe(false);
    expect(isAccountProviderId('stepfun-cn-step-plan')).toBe(false);
    expect(isAccountProviderId('minimax-m-plan')).toBe(false);
    expect(isAccountProviderId('glm-coding-plan')).toBe(false);

    // Alias resolution -> AccountProviderId
    expect(resolveAccountProviderId('openai')).toBe('openai-api');
    expect(resolveAccountProviderId('openai-api')).toBe('openai-api');
    expect(resolveAccountProviderId('anthropic')).toBe('anthropic-api');
    expect(resolveAccountProviderId('anthropic-api')).toBe('anthropic-api');
    expect(resolveAccountProviderId('deepseek')).toBe('deepseek-api');
    expect(resolveAccountProviderId('deepseek-api')).toBe('deepseek-api');
    expect(resolveAccountProviderId('stepfun')).toBe('stepfun-api');
    expect(resolveAccountProviderId('stepfun-cn-step-plan')).toBe('stepfun-api');
    expect(resolveAccountProviderId('minimax')).toBe('minimax-api');
    expect(resolveAccountProviderId('minimax-m-plan')).toBe('minimax-api');
    expect(resolveAccountProviderId('glm')).toBe('glm-api');
    expect(resolveAccountProviderId('glm-coding-plan')).toBe('glm-api');
    expect(resolveAccountProviderId('claude-sub')).toBe('claude-sub');
    expect(resolveAccountProviderId('nonexistent')).toBeNull();

    // Canonical runtime provider ID
    expect(canonicalRuntimeProviderId('openai-api')).toBe('openai');
    expect(canonicalRuntimeProviderId('openai')).toBe('openai');
    expect(canonicalRuntimeProviderId('anthropic-api')).toBe('anthropic');
    expect(canonicalRuntimeProviderId('anthropic')).toBe('anthropic');
    expect(canonicalRuntimeProviderId('deepseek-api')).toBe('deepseek');
    expect(canonicalRuntimeProviderId('deepseek')).toBe('deepseek');
    expect(canonicalRuntimeProviderId('stepfun-api')).toBe('stepfun');
    expect(canonicalRuntimeProviderId('stepfun-cn-step-plan')).toBe('stepfun');
    expect(canonicalRuntimeProviderId('minimax-api')).toBe('minimax');
    expect(canonicalRuntimeProviderId('minimax-m-plan')).toBe('minimax');
    expect(canonicalRuntimeProviderId('glm-api')).toBe('glm');
    expect(canonicalRuntimeProviderId('glm-coding-plan')).toBe('glm');
    expect(canonicalRuntimeProviderId('claude-sub')).toBe('claude-sub');

    expect(resolveAccountProvider('minimax-m-plan')?.id).toBe('minimax-api');
    expect(resolveAccountProvider('unknown-vendor')).toBeUndefined();
  });

  test('AccountProviderDescriptor exposes riskTier and oauthRiskWarning, and loginAccount emits onRiskWarning', async () => {
    for (const desc of ACCOUNT_PROVIDERS) {
      if (desc.category === 'subscription') {
        expect(desc.riskTier).toBe('subscription_oauth_unofficial');
        expect(desc.oauthRiskWarning).toBe(SUBSCRIPTION_OAUTH_RISK_WARNING);
      } else {
        expect(desc.riskTier).toBe('official_api');
        expect(desc.oauthRiskWarning).toBeUndefined();
      }
    }

    const tmp = mkdtempSync(join(tmpdir(), 'themis-it07-warn-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const store = new AccountStore({ configHome: tmp });
        const warnings: string[] = [];
        await loginAccount({
          provider: 'claude-sub',
          accountId: 'warn-claude',
          mode: 'token',
          token: `sk-ant-oat01-${randomUUID().replaceAll('-', '')}`,
          store,
          onRiskWarning(warning) {
            warnings.push(warning);
          },
        });
        expect(warnings).toEqual([SUBSCRIPTION_OAUTH_RISK_WARNING]);
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('fetchWithBackoff and DefaultOAuthDriver retry 429/502/503/504 with Retry-After and exponential backoff', async () => {
    const baseNow = Date.UTC(2026, 11, 14, 12, 0, 0);
    expect(parseRetryAfterMs('3', baseNow, 10_000)).toBe(3000);
    expect(parseRetryAfterMs('999', baseNow, 10_000)).toBe(10_000);
    expect(parseRetryAfterMs(new Date(baseNow + 4000).toUTCString(), baseNow, 10_000)).toBe(4000);
    expect(parseRetryAfterMs('not-a-date', baseNow, 10_000)).toBeNull();

    // Retry 429 (with Retry-After seconds) + 503 (exponential backoff) -> 200
    const delays: number[] = [];
    const responses = [
      new Response('rate limited', { status: 429, headers: { 'Retry-After': '2' } }),
      new Response('busy', { status: 503 }),
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    ];
    let calls = 0;
    const mockFetch = (async () => responses[calls++]!) as unknown as typeof fetch;

    const res = await fetchWithBackoff(
      'https://example.invalid/token',
      { method: 'POST' },
      {
        maxRetries: 3,
        baseDelayMs: 100,
        maxDelayMs: 5_000,
        fetchImpl: mockFetch,
        sleep: async (ms) => {
          delays.push(ms);
        },
        now: () => baseNow,
      },
    );
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
    expect(delays).toEqual([2000, 200]);

    // Non-retryable 401 returns immediately without sleep
    const noRetryDelays: number[] = [];
    let noRetryCalls = 0;
    const res401 = await fetchWithBackoff(
      'https://example.invalid/token',
      { method: 'POST' },
      {
        fetchImpl: (async () => {
          noRetryCalls += 1;
          return new Response('unauthorized', { status: 401 });
        }) as unknown as typeof fetch,
        sleep: async (ms) => {
          noRetryDelays.push(ms);
        },
      },
    );
    expect(res401.status).toBe(401);
    expect(noRetryCalls).toBe(1);
    expect(noRetryDelays).toEqual([]);

    // DefaultOAuthDriver uses fetchWithBackoff in completePkceCode, refreshToken, fetchUsage
    const driverDelays: number[] = [];
    const queue = [
      // completePkceCode: 502 then 200
      new Response('bad gateway', { status: 502 }),
      new Response(JSON.stringify({ access_token: 'atok_driver_123456', refresh_token: 'rtok_driver_123456', expires_in: 3600 }), {
        status: 200,
      }),
      // refreshToken: 504 then 200
      new Response('gateway timeout', { status: 504 }),
      new Response(JSON.stringify({ access_token: 'atok_driver_refreshed_123456', expires_in: 3600 }), {
        status: 200,
      }),
      // fetchUsage: 429 with Retry-After HTTP-date then 200
      new Response('slow down', { status: 429, headers: { 'Retry-After': new Date(baseNow + 2000).toUTCString() } }),
      new Response(JSON.stringify({ five_hour: { utilization: 25 }, seven_day: { utilization: 40 } }), {
        status: 200,
      }),
    ];
    let qIdx = 0;
    const driver = new DefaultOAuthDriver({
      maxRetries: 2,
      baseDelayMs: 50,
      maxDelayMs: 5000,
      now: () => baseNow,
      sleep: async (ms) => {
        driverDelays.push(ms);
      },
      fetchImpl: (async () => queue[qIdx++]!) as unknown as typeof fetch,
    });

    const tok = await driver.completePkceCode({
      provider: 'claude-sub',
      account_id: 'drv-acct',
      code: 'auth-code-1',
      code_verifier: 'verifier-123456',
      redirect_uri: 'http://127.0.0.1:9999/callback',
    });
    expect(tok.access_token).toBe('atok_driver_123456');

    const ref = await driver.refreshToken({
      provider: 'claude-sub',
      account_id: 'drv-acct',
      refresh_token: 'rtok_driver_123456',
    });
    expect(ref.access_token).toBe('atok_driver_refreshed_123456');

    const usage = await driver.fetchUsage({
      provider: 'claude-sub',
      account_id: 'drv-acct',
      access_token: ref.access_token,
    });
    expect(usage.status).toBe('ok');
    expect(usage.window_5h_remaining_pct).toBe(75);
    expect(usage.window_7d_remaining_pct).toBe(60);
    expect(driverDelays).toEqual([50, 50, 2000]);
  });

  test('11. Audit regressions: RFC 7636 S256 vector, SecretGuard Map/Set traversal, and code#state validation', async () => {
    // RFC 7636 Appendix B S256 test vector (catches R1-M04 hex vs base64url)
    expect(computeCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
    expect(computeCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toHaveLength(43);

    // SecretGuard.assertSafe traverses Map (pyjson.loads output) and Set
    const guard = new SecretGuard();
    const secretVal = 'sk-ant-oat01-map-boundary-secret-999888777';
    guard.register(secretVal);
    expect(() => guard.assertSafe(new Map<string, unknown>([['nested', new Map([['val', secretVal]])]]))).toThrow(
      QuizsError,
    );
    expect(() => guard.assertSafe(new Map<string, unknown>([['access_token', 'raw-token-value']]))).toThrow(QuizsError);
    expect(() => guard.assertSafe(new Set([secretVal]))).toThrow(QuizsError);
    expect(() => guard.assertSafe(new Map<string, unknown>([['account_id', 'claude-main']]))).not.toThrow();

    // DefaultOAuthDriver.completePkceCode verifies code#state and keeps #pending on bad paste
    const driver = new DefaultOAuthDriver({
      maxRetries: 0,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ access_token: 'atok_retry_ok_123456', expires_in: 3600 }), {
          status: 200,
        })) as unknown as typeof fetch,
    });
    const session = await driver.startPkceLoopback({
      provider: 'claude-sub',
      account_id: 'paste-check',
      no_browser: true,
    });
    try {
      await expect(
        driver.completePkceCode({
          provider: 'claude-sub',
          account_id: 'paste-check',
          code: 'good-code#wrong-state',
          redirect_uri: session.redirect_uri,
        }),
      ).rejects.toMatchObject({ errorClass: 'AUTH' });
      await expect(
        driver.completePkceCode({
          provider: 'claude-sub',
          account_id: 'paste-check',
          code: `#${session.state}`,
          redirect_uri: session.redirect_uri,
        }),
      ).rejects.toMatchObject({ errorClass: 'USAGE' });
      // Pending session must survive failed pastes so user can retry with matching code#state
      const ok = await driver.completePkceCode({
        provider: 'claude-sub',
        account_id: 'paste-check',
        code: `valid-auth-code#${session.state}`,
        redirect_uri: session.redirect_uri,
      });
      expect(ok.access_token).toBe('atok_retry_ok_123456');
    } finally {
      await session.close();
    }
  });
});

describe('All-14 Account Providers: API Key, Device Code (RFC 8628), and Extended PKCE Flows', () => {
  test('API key login works for all 6 API key providers, rejects OAuth modes, blocks refresh, and returns unsupported usage', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-all14-apikey-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const store = new AccountStore({ configHome: tmp });
        const apiProviders = [
          'openai-api',
          'anthropic-api',
          'deepseek-api',
          'stepfun-api',
          'minimax-api',
          'glm-api',
        ] as const;

        for (const provider of apiProviders) {
          const accountId = `${provider}-acct`;
          const secretKey = `sk_test_${provider.replace('-', '_')}_${randomUUID().replaceAll('-', '')}`;
          const warnings: string[] = [];

          // Smart default mode resolves to api_key; official_api emits no risk warning
          const summary = await loginAccount({
            provider,
            accountId,
            apiKey: secretKey,
            store,
            onRiskWarning(w) {
              warnings.push(w);
            },
          });
          expect(warnings).toEqual([]);
          expect(summary.provider).toBe(provider);
          expect(summary.auth_mode).toBe('api_key');
          expect(summary.plan_tier).toBe('api');
          expect(summary.status).toBe('active');

          // Stored secret preserves api_key and registers with SecretGuard
          const guard = new SecretGuard();
          await store.useSecret(accountId, guard, (sec) => {
            expect(sec.access_token).toBe(secretKey);
            expect(sec.api_key).toBe(secretKey);
            expect(() => guard.assertSafe({ leaked: secretKey })).toThrow(QuizsError);
          });

          // Refresh throws AUTH for API key accounts
          await expect(refreshAccount({ accountId, store })).rejects.toMatchObject({
            errorClass: 'AUTH',
            message: 'API key accounts do not use OAuth refresh tokens',
          });

          // Usage returns unsupported cleanly without crashing
          const usageSummary = await fetchAccountUsage({ accountId, store });
          expect(usageSummary.last_usage?.status).toBe('unsupported');
          expect(usageSummary.last_usage?.note).toContain(provider);

          // Reject PKCE and device_code modes on API key providers
          await expect(
            loginAccount({ provider, accountId, mode: 'pkce', store }),
          ).rejects.toMatchObject({ errorClass: 'USAGE' });
          await expect(
            loginAccount({ provider, accountId, mode: 'device_code', store }),
          ).rejects.toMatchObject({ errorClass: 'USAGE' });
        }

        // Subscription providers reject api_key mode
        await expect(
          loginAccount({
            provider: 'claude-sub',
            accountId: 'bad-apikey-sub',
            mode: 'api_key',
            apiKey: 'sk-invalid-for-sub-1234',
            store,
          }),
        ).rejects.toMatchObject({ errorClass: 'USAGE' });
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('Stub device_code login works for copilot-oauth (default), qwen-oauth (persists resource_url), and gemini-oauth', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-all14-device-stub-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const store = new AccountStore({ configHome: tmp });

        // copilot-oauth defaults to device_code because authModes[0] === 'device_code'
        const copilotCodes: Array<{ user_code: string; verification_uri: string }> = [];
        const copilot = await loginAccount({
          provider: 'copilot-oauth',
          accountId: 'copilot-main',
          store,
          onDeviceCode(info) {
            copilotCodes.push({ user_code: info.user_code, verification_uri: info.verification_uri });
          },
        });
        expect(copilot.auth_mode).toBe('device_code');
        expect(copilot.status).toBe('active');
        expect(copilotCodes).toEqual([
          { user_code: 'STUB-1234', verification_uri: 'https://stub.themis.local/device/copilot-oauth' },
        ]);
        const copilotUsage = await fetchAccountUsage({ accountId: 'copilot-main', store });
        expect(copilotUsage.last_usage?.status).toBe('stub');

        // qwen-oauth device_code persists resource_url and reports unsupported usage
        const qwen = await loginAccount({
          provider: 'qwen-oauth',
          accountId: 'qwen-dev',
          mode: 'device_code',
          store,
        });
        expect(qwen.auth_mode).toBe('device_code');
        await store.useSecret('qwen-dev', new SecretGuard(), (sec) => {
          expect(sec.access_token).toContain('themis_stub_atok_qwen-oauth_qwen-dev_device_v1');
          expect(sec.resource_url).toBe('https://portal.qwen.ai/v1');
        });
        const qwenUsage = await fetchAccountUsage({ accountId: 'qwen-dev', store });
        expect(qwenUsage.last_usage?.status).toBe('unsupported');

        // gemini-oauth supports explicit device_code mode as well
        const gemini = await loginAccount({
          provider: 'gemini-oauth',
          accountId: 'gemini-dev',
          mode: 'device_code',
          store,
        });
        expect(gemini.auth_mode).toBe('device_code');
        expect(gemini.status).toBe('active');
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('DefaultOAuthDriver RFC 8628 device_code handles authorization_pending -> slow_down (+5s) -> token + Qwen PKCE & resource_url', async () => {
    const baseNow = Date.UTC(2026, 11, 16, 12, 0, 0);
    const sleepCalls: number[] = [];
    const seenRequests: Array<{ url: string; body: string }> = [];
    const responses = [
      // 1. Device code initiation
      new Response(
        JSON.stringify({
          device_code: 'dev_code_qwen_1',
          user_code: 'QWEN-9999',
          verification_uri: 'https://chat.qwen.ai/activate',
          verification_uri_complete: 'https://chat.qwen.ai/activate?user_code=QWEN-9999',
          expires_in: 600,
          interval: 2,
        }),
        { status: 200 },
      ),
      // 2. Poll 1: authorization_pending
      new Response(JSON.stringify({ error: 'authorization_pending' }), { status: 400 }),
      // 3. Poll 2: slow_down (+5s => 7s)
      new Response(JSON.stringify({ error: 'slow_down' }), { status: 400 }),
      // 4. Poll 3: success with resource_url
      new Response(
        JSON.stringify({
          access_token: 'qwen_real_access_tok_123456',
          refresh_token: 'qwen_real_refresh_tok_123456',
          token_type: 'Bearer',
          expires_in: 3600,
          resource_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        }),
        { status: 200 },
      ),
    ];
    let idx = 0;
    const driver = new DefaultOAuthDriver({
      maxRetries: 0,
      now: () => baseNow,
      sleep: async (ms) => {
        sleepCalls.push(ms);
      },
      fetchImpl: (async (url: string | URL, init?: RequestInit) => {
        seenRequests.push({ url: String(url), body: String(init?.body ?? '') });
        return responses[idx++]!;
      }) as unknown as typeof fetch,
    });

    const session = await driver.startDeviceCode({ provider: 'qwen-oauth', account_id: 'qwen-real' });
    expect(session.user_code).toBe('QWEN-9999');
    expect(session.verification_uri).toBe('https://chat.qwen.ai/activate');
    expect(session.code_verifier).toBeTruthy();
    // Qwen device code init carries PKCE S256 code_challenge
    const initParams = new URLSearchParams(seenRequests[0]!.body);
    expect(initParams.get('code_challenge_method')).toBe('S256');
    expect(initParams.get('code_challenge')).toBe(computeCodeChallenge(session.code_verifier!));

    const tok = await session.pollForToken();
    expect(tok.access_token).toBe('qwen_real_access_tok_123456');
    expect(tok.refresh_token).toBe('qwen_real_refresh_tok_123456');
    expect(tok.resource_url).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1');
    // Interval 2s on pending, then +5s = 7s on slow_down
    expect(sleepCalls).toEqual([2000, 7000]);
    // Token poll includes code_verifier
    const pollParams = new URLSearchParams(seenRequests[1]!.body);
    expect(pollParams.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:device_code');
    expect(pollParams.get('code_verifier')).toBe(session.code_verifier!);

    // expired_token, access_denied, and AbortSignal handling
    const errDriver = new DefaultOAuthDriver({
      maxRetries: 0,
      now: () => baseNow,
      sleep: async (_ms, sig) => {
        if (sig?.aborted) throw new Error('aborted');
      },
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            device_code: 'dc_exp',
            user_code: 'EXP-1',
            verification_url: 'https://www.google.com/device',
            expires_in: 600,
            interval: 1,
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
    });
    const cancelSession = await errDriver.startDeviceCode({ provider: 'gemini-oauth', account_id: 'gem-cancel' });
    expect(cancelSession.verification_uri).toBe('https://www.google.com/device');
    cancelSession.cancel();
    await expect(cancelSession.pollForToken()).rejects.toMatchObject({ errorClass: 'CANCELLED' });

    for (const [oauthErr, expectedClass] of [
      ['expired_token', 'TIMEOUT'],
      ['access_denied', 'AUTH'],
    ] as const) {
      let step = 0;
      const d = new DefaultOAuthDriver({
        maxRetries: 0,
        now: () => baseNow,
        fetchImpl: (async () => {
          if (step++ === 0) {
            return new Response(
              JSON.stringify({
                device_code: 'dc_err',
                user_code: 'ERR-1',
                verification_uri: 'https://github.com/login/device',
                expires_in: 600,
                interval: 1,
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ error: oauthErr }), { status: 200 });
        }) as unknown as typeof fetch,
      });
      const s = await d.startDeviceCode({ provider: 'copilot-oauth', account_id: 'cop-err' });
      await expect(s.pollForToken()).rejects.toMatchObject({ errorClass: expectedClass });
    }
  });

  test('PKCE loopback works for gemini-oauth, cursor-sub, windsurf-sub, antigravity-oauth + Google authorize params & env clientId', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-all14-pkce-'));
    try {
      await withEnv(
        {
          THEMIS_OAUTH_STUB: '1',
          THEMIS_CONFIG_HOME: tmp,
          THEMIS_VAULT_BACKEND: 'file',
          THEMIS_GEMINI_OAUTH_CLIENT_ID: 'custom-gemini-client-id',
        },
        async () => {
          const store = new AccountStore({ configHome: tmp });
          for (const provider of ['gemini-oauth', 'cursor-sub', 'windsurf-sub', 'antigravity-oauth'] as const) {
            const summary = await loginAccount({
              provider,
              accountId: `${provider}-pkce`,
              store,
            });
            expect(summary.provider).toBe(provider);
            expect(summary.auth_mode).toBe('oauth_pkce');
            expect(summary.status).toBe('active');

            const usage = await fetchAccountUsage({ accountId: `${provider}-pkce`, store });
            if (provider === 'gemini-oauth' || provider === 'antigravity-oauth') {
              expect(usage.last_usage?.status).toBe('stub');
            } else {
              expect(usage.last_usage?.status).toBe('unsupported');
            }
          }

          // Verify DefaultOAuthDriver builds Google authorize URL with access_type=offline, prompt=consent, and env clientId
          const realDriver = new DefaultOAuthDriver({ maxRetries: 0 });
          const gemSession = await realDriver.startPkceLoopback({
            provider: 'gemini-oauth',
            account_id: 'gem-url-check',
            no_browser: true,
          });
          try {
            const url = new URL(gemSession.authorize_url);
            expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
            expect(url.searchParams.get('client_id')).toBe('custom-gemini-client-id');
            expect(url.searchParams.get('access_type')).toBe('offline');
            expect(url.searchParams.get('prompt')).toBe('consent');
            expect(url.searchParams.get('code_challenge_method')).toBe('S256');
          } finally {
            await gemSession.close();
          }
        },
      );
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('CC Switch alignment: custom-api requires base_url, persists base_url/api_format/default_model/notes, and updateAccount edits metadata & rotates key', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'themis-ccswitch-auth-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const store = new AccountStore({ configHome: tmp });

        // URL normalization accepts HTTPS and loopback HTTP, rejects embedded credentials / query / non-loopback HTTP
        expect(normalizeProviderBaseUrl('https://openrouter.ai/api/v1/')).toBe('https://openrouter.ai/api/v1');
        expect(normalizeProviderBaseUrl('http://127.0.0.1:11434/v1/')).toBe('http://127.0.0.1:11434/v1');
        expect(() => normalizeProviderBaseUrl('http://evil.example.com/v1')).toThrow();
        expect(() => normalizeProviderBaseUrl('https://user:pass@relay.example.com/v1')).toThrow();
        expect(() => normalizeProviderBaseUrl('https://relay.example.com/v1?key=secret')).toThrow();

        // custom-api rejects missing base_url
        await expect(
          loginAccount({
            provider: 'custom-api',
            accountId: 'bad-custom',
            mode: 'api_key',
            apiKey: 'sk-custom-key-1234567890',
            store,
          }),
        ).rejects.toMatchObject({ errorClass: 'USAGE' });

        const key1 = 'sk-or-v1-first-key-1234567890abcdef';
        const key2 = 'sk-or-v1-rotated-key-fedcba0987654321';
        const created = await loginAccount({
          provider: 'custom-api',
          accountId: 'or-relay',
          mode: 'api_key',
          apiKey: key1,
          label: 'OpenRouter Main',
          baseUrl: 'https://openrouter.ai/api/v1/',
          apiFormat: 'openai.chat.v1',
          defaultModel: 'anthropic/claude-sonnet-4',
          notes: 'Team relay',
          store,
        });
        expect(created.provider).toBe('custom-api');
        expect(created.base_url).toBe('https://openrouter.ai/api/v1');
        expect(created.api_format).toBe('openai.chat.v1');
        expect(created.default_model).toBe('anthropic/claude-sonnet-4');
        expect(created.notes).toBe('Team relay');

        // Index file on disk must never contain secrets
        const rawIndex = readFileSync(store.indexPath, 'utf8');
        expect(rawIndex).not.toContain(key1);
        expect(rawIndex).toContain('https://openrouter.ai/api/v1');

        // Update metadata only (preserves existing vault secret)
        const updatedMeta = await updateAccount({
          accountId: 'or-relay',
          label: 'Anthropic Relay',
          baseUrl: 'https://claude-proxy.example.com',
          apiFormat: 'anthropic.messages.v1',
          defaultModel: 'claude-sonnet-4-20250514',
          notes: 'Switched to Anthropic protocol',
          store,
        });
        expect(updatedMeta.label).toBe('Anthropic Relay');
        expect(updatedMeta.base_url).toBe('https://claude-proxy.example.com');
        expect(updatedMeta.api_format).toBe('anthropic.messages.v1');
        expect(updatedMeta.default_model).toBe('claude-sonnet-4-20250514');
        expect(updatedMeta.notes).toBe('Switched to Anthropic protocol');

        let storedSecret = '';
        await store.useSecret('or-relay', new SecretGuard(), (s) => {
          storedSecret = s.access_token;
        });
        expect(storedSecret).toBe(key1);

        // Rotate API key in-place
        const rotated = await updateAccount({
          accountId: 'or-relay',
          apiKey: key2,
          store,
        });
        expect(rotated.status).toBe('active');
        await store.useSecret('or-relay', new SecretGuard(), (s) => {
          storedSecret = s.access_token;
        });
        expect(storedSecret).toBe(key2);

        // Clearing base_url on custom-api is rejected
        await expect(
          updateAccount({
            accountId: 'or-relay',
            baseUrl: null,
            store,
          }),
        ).rejects.toMatchObject({ errorClass: 'USAGE' });
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('R3 Domestic Chinese presets pass redaction/binding invariants and isKnownSubscriptionModel matches domestic + catalog models', async () => {
    expect(ALL_ACCOUNT_PROVIDER_IDS).toHaveLength(15);

    const bailian = getProviderPreset('aliyun-bailian');
    expect(bailian).toBeDefined();
    expect(bailian!.name).toContain('通义千问');
    expect(bailian!.name).toContain('Qwen');
    for (const model of ['qwen3-coder-plus', 'qwen3-max', 'qwen-plus', 'qwen-max', 'qwq-plus']) {
      expect(bailian!.models).toContain(model);
    }

    const ark = getProviderPreset('volcengine-ark');
    expect(ark).toBeDefined();
    expect(ark!.name).toContain('豆包');

    const expectedCustomDomesticPresets: Array<{ id: string; baseUrl: string; sampleModel: string }> = [
      { id: 'aliyun-bailian', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', sampleModel: 'qwen3-coder-plus' },
      { id: 'aliyun-bailian-coding', baseUrl: 'https://coding.dashscope.aliyuncs.com/v1', sampleModel: 'qwen3-coder-plus' },
      { id: 'zhipu-open', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', sampleModel: 'glm-4.7' },
      { id: 'volcengine-ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', sampleModel: 'doubao-seed-1-6' },
      { id: 'volcengine-ark-coding', baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3', sampleModel: 'doubao-seed-1-6' },
      { id: 'moonshot-kimi', baseUrl: 'https://api.moonshot.cn/v1', sampleModel: 'kimi-k2.5' },
      { id: 'moonshot-kimi-coding', baseUrl: 'https://api.kimi.com/coding/v1', sampleModel: 'kimi-k2.5' },
      { id: 'tencent-hunyuan', baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1', sampleModel: 'hunyuan-turbos-latest' },
      { id: 'iflytek-spark', baseUrl: 'https://spark-api-open.xf-yun.com/v1', sampleModel: '4.0Ultra' },
      { id: 'baidu-qianfan', baseUrl: 'https://qianfan.baidubce.com/v2', sampleModel: 'ernie-4.5-turbo-128k' },
      { id: 'baichuan', baseUrl: 'https://api.baichuan-ai.com/v1', sampleModel: 'Baichuan4-Turbo' },
      { id: 'lingyi-yi', baseUrl: 'https://api.lingyiwanwu.com/v1', sampleModel: 'yi-lightning' },
      { id: 'modelscope', baseUrl: 'https://api-inference.modelscope.cn/v1', sampleModel: 'Qwen/Qwen3-Coder-480B-A35B-Instruct' },
    ];

    for (const item of expectedCustomDomesticPresets) {
      const preset = getProviderPreset(item.id);
      expect(preset, item.id).toBeDefined();
      expect(preset!.provider).toBe('custom-api');
      expect(preset!.apiFormat).toBe('openai.chat.v1');
      expect(preset!.baseUrl).toBe(item.baseUrl);
      expect(preset!.models).toContain(item.sampleModel);
    }

    // Every preset must pass redaction (allowPreviewText), allowAccountId, allowBindingName, and URL invariants
    for (const preset of PROVIDER_PRESETS) {
      expect(preset.id).toMatch(/^[a-z0-9][a-z0-9_.-]{0,95}$/u);
      expect(tokenShaped(preset.id)).toBe(false);
      expect(redactSecrets(preset.name), `preset.name ${preset.id}`).toBe(preset.name);
      expect(redactSecrets(preset.description), `preset.description ${preset.id}`).toBe(preset.description);
      expect(preset.defaultModel, `defaultModel ${preset.id}`).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/u);
      expect(tokenShaped(preset.defaultModel)).toBe(false);
      for (const m of preset.models) {
        expect(m, `model ${m} in ${preset.id}`).toMatch(/^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/u);
        expect(tokenShaped(m)).toBe(false);
        if (preset.id !== 'ollama-local') {
          expect(isKnownSubscriptionModel(m), `isKnownSubscriptionModel(${m})`).toBe(true);
        }
      }
      for (const urlField of [preset.baseUrl, preset.websiteUrl, preset.apiKeyUrl]) {
        if (!urlField) continue;
        const parsed = new URL(urlField);
        expect(parsed.username).toBe('');
        expect(parsed.password).toBe('');
        expect(parsed.search).toBe('');
        expect(parsed.hash).toBe('');
      }
    }

    // Domestic prefixes and slash-prefixed catalog models
    for (const model of [
      'doubao-seed-1-6',
      'kimi-k2.5',
      'moonshot-v1-128k',
      'hunyuan-turbos-latest',
      'ernie-4.5-turbo-128k',
      'Baichuan4-Turbo',
      'yi-lightning',
      'spark-lite',
      'generalv3.5',
      '4.0Ultra',
      'qwq-plus',
      'qwen/custom-model',
      'deepseek-ai/DeepSeek-R1',
      'Qwen/Qwen3-Coder-480B-A35B-Instruct',
    ]) {
      expect(isKnownSubscriptionModel(model), model).toBe(true);
    }
    expect(isKnownSubscriptionModel('totally-unknown-model-xyz')).toBe(false);
    expect(isKnownSubscriptionModel('unknown-org/totally-unknown')).toBe(false);

    // CC Switch style selectable models: normalizeAccountModels + loginAccount / updateAccount round-trip without default_model
    expect(
      normalizeAccountModels([' qwen3-coder-plus ', 'anthropic/claude-sonnet-4', 'qwen3-coder-plus', '']),
    ).toEqual(['qwen3-coder-plus', 'anthropic/claude-sonnet-4']);
    expect(() => normalizeAccountModels(['bad model!'])).toThrow(QuizsError);
    expect(normalizeAccountModels(Array.from({ length: 250 }, (_, i) => `m-${i}`))).toHaveLength(200);

    const modelsTmp = mkdtempSync(join(tmpdir(), 'themis-account-models-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: modelsTmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const store = new AccountStore({ configHome: modelsTmp });
        const created = await loginAccount({
          provider: 'custom-api',
          accountId: 'relay-models',
          mode: 'api_key',
          apiKey: 'sk-relay-custom-models-123456',
          baseUrl: 'https://relay.example.test/v1',
          models: ['anthropic/claude-sonnet-4', 'qwen3-coder-plus', 'qwen3-coder-plus'],
          store,
        });
        expect(created.default_model).toBeUndefined();
        expect(created.models).toEqual(['anthropic/claude-sonnet-4', 'qwen3-coder-plus']);

        const updated = await updateAccount({
          accountId: 'relay-models',
          models: ['deepseek-r1', 'gpt-5'],
          store,
        });
        expect(updated.models).toEqual(['deepseek-r1', 'gpt-5']);

        const cleared = await updateAccount({
          accountId: 'relay-models',
          models: null,
          store,
        });
        expect(cleared.models).toBeUndefined();
      });
    } finally {
      rmSync(modelsTmp, { recursive: true, force: true });
    }

    // logoutAccount edge cases: missing secret with existing record; missing both
    const tmp = mkdtempSync(join(tmpdir(), 'themis-logout-edge-'));
    try {
      await withEnv({ THEMIS_OAUTH_STUB: '1', THEMIS_CONFIG_HOME: tmp, THEMIS_VAULT_BACKEND: 'file' }, async () => {
        const store = new AccountStore({ configHome: tmp });
        await store.upsert({
          account_id: 'orphan-record',
          provider: 'deepseek-api',
          auth_mode: 'api_key',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        expect(await logoutAccount({ accountId: 'orphan-record', store })).toEqual({
          account_id: 'orphan-record',
          removed_record: true,
          removed_secret: false,
        });
        expect(await logoutAccount({ accountId: 'orphan-record', store })).toEqual({
          account_id: 'orphan-record',
          removed_record: false,
          removed_secret: false,
        });
      });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
