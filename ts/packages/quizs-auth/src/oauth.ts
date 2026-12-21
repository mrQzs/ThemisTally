import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { QuizsError } from '@themis/quizs-contracts';
import {
  SUBSCRIPTION_OAUTH_RISK_WARNING,
  getAccountProvider,
  isApiKeyAccountProvider,
  isOAuthAccountProvider,
  resolveAccountProviderId,
  type AccountProviderId,
  type AccountRecord,
  type ApiWireFormat,
  type AuthMode,
  type UsageSnapshot,
} from './account-registry.ts';
import {
  AccountStore,
  normalizeAccountModels,
  normalizeAccountNotes,
  normalizeApiWireFormat,
  normalizeDefaultModel,
  normalizeProviderBaseUrl,
  normalizeWebsiteUrl,
  validateAccountId,
  type AccountSecretPayload,
  type AccountSummary,
} from './accounts.ts';
import { SecretGuard, validateSecret } from './secrets.ts';

export interface PkcePair {
  readonly code_verifier: string;
  readonly code_challenge: string;
  readonly state: string;
}

export interface PkceLoopbackSession {
  readonly provider: AccountProviderId;
  readonly account_id: string;
  readonly authorize_url: string;
  readonly redirect_uri: string;
  readonly state: string;
  readonly code_challenge: string;
  readonly code_verifier: string;
  waitForCallback(timeoutMs?: number): Promise<{ code: string; state: string }>;
  close(): Promise<void>;
}

export interface DeviceCodeSession {
  readonly provider: AccountProviderId;
  readonly account_id: string;
  readonly device_code: string;
  readonly user_code: string;
  readonly verification_uri: string;
  readonly verification_uri_complete?: string | undefined;
  readonly expires_in: number;
  readonly interval: number;
  readonly code_verifier?: string | undefined;
  pollForToken(signal?: AbortSignal): Promise<OAuthTokenResult>;
  cancel(): void;
}

export interface OAuthTokenResult {
  access_token: string;
  refresh_token?: string | undefined;
  token_type: string;
  expires_at?: string | undefined;
  scopes?: string[] | undefined;
  email?: string | undefined;
  plan_tier?: string | undefined;
  label?: string | undefined;
  resource_url?: string | undefined;
}

export interface OAuthDriver {
  startPkceLoopback(input: {
    provider: AccountProviderId;
    account_id: string;
    no_browser?: boolean | undefined;
    port?: number | undefined;
  }): Promise<PkceLoopbackSession>;
  completePkceCode(input: {
    provider: AccountProviderId;
    account_id: string;
    code: string;
    code_verifier?: string | undefined;
    redirect_uri: string;
  }): Promise<OAuthTokenResult>;
  startDeviceCode(input: {
    provider: AccountProviderId;
    account_id: string;
  }): Promise<DeviceCodeSession>;
  refreshToken(input: {
    provider: AccountProviderId;
    account_id: string;
    refresh_token: string;
  }): Promise<OAuthTokenResult>;
  fetchUsage(input: {
    provider: AccountProviderId;
    account_id: string;
    access_token: string;
  }): Promise<UsageSnapshot>;
  importSetupToken(input: {
    provider: AccountProviderId;
    account_id: string;
    token: string;
  }): Promise<OAuthTokenResult>;
  importApiKey(input: {
    provider: AccountProviderId;
    account_id: string;
    apiKey: string;
  }): Promise<OAuthTokenResult>;
}

export type OAuthAccountProviderId =
  | 'claude-sub'
  | 'codex-sub'
  | 'gemini-oauth'
  | 'copilot-oauth'
  | 'qwen-oauth'
  | 'cursor-sub'
  | 'windsurf-sub'
  | 'antigravity-oauth';

export interface ProviderOAuthConfig {
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly deviceCodeUrl?: string | undefined;
  readonly pollUrl?: string | undefined;
  readonly usageUrl: string | null;
  readonly clientId: string;
  readonly clientSecret?: string | undefined;
  readonly clientIdEnv?: string | undefined;
  readonly clientSecretEnv?: string | undefined;
  readonly scopes: readonly string[];
  readonly extraAuthParams?: Readonly<Record<string, string>> | undefined;
  readonly deviceCodePkce?: boolean | undefined;
  readonly defaultPlanTier: string;
}

export const PROVIDER_OAUTH_CONFIGS: Readonly<Record<OAuthAccountProviderId, ProviderOAuthConfig>> = {
  'claude-sub': {
    authorizeUrl: 'https://claude.ai/oauth/authorize',
    tokenUrl: 'https://console.anthropic.com/v1/oauth/token',
    usageUrl: 'https://api.anthropic.com/api/oauth/usage',
    clientId: process.env['THEMIS_CLAUDE_OAUTH_CLIENT_ID'] || '9d1c250a-e61b-44d9-88ed-5944d1962f5e',
    clientIdEnv: 'THEMIS_CLAUDE_OAUTH_CLIENT_ID',
    scopes: ['org:create_api_key', 'user:profile', 'user:inference'],
    defaultPlanTier: 'max',
  },
  'codex-sub': {
    authorizeUrl: 'https://auth.openai.com/oauth/authorize',
    tokenUrl: 'https://auth.openai.com/oauth/token',
    usageUrl: 'https://chatgpt.com/backend-api/wham/usage',
    clientId: process.env['THEMIS_CODEX_OAUTH_CLIENT_ID'] || 'app_EMoamEEZ73f0CkXaXp7hrann',
    clientIdEnv: 'THEMIS_CODEX_OAUTH_CLIENT_ID',
    scopes: ['openid', 'profile', 'email', 'offline_access'],
    defaultPlanTier: 'pro',
  },
  'gemini-oauth': {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    deviceCodeUrl: 'https://oauth2.googleapis.com/device/code',
    usageUrl: 'https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota',
    clientId:
      process.env['THEMIS_GEMINI_OAUTH_CLIENT_ID'] ||
      '681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com',
    clientSecret: process.env['THEMIS_GEMINI_OAUTH_CLIENT_SECRET'],
    clientIdEnv: 'THEMIS_GEMINI_OAUTH_CLIENT_ID',
    clientSecretEnv: 'THEMIS_GEMINI_OAUTH_CLIENT_SECRET',
    scopes: [
      'https://www.googleapis.com/auth/cloud-platform',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
    ],
    extraAuthParams: { access_type: 'offline', prompt: 'consent' },
    defaultPlanTier: 'code_assist',
  },
  'copilot-oauth': {
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    deviceCodeUrl: 'https://github.com/login/device/code',
    usageUrl: 'https://api.github.com/copilot_internal/user',
    clientId: process.env['THEMIS_COPILOT_OAUTH_CLIENT_ID'] || 'Iv1.b507a08c87ecfe98',
    clientIdEnv: 'THEMIS_COPILOT_OAUTH_CLIENT_ID',
    scopes: ['read:user'],
    defaultPlanTier: 'copilot',
  },
  'qwen-oauth': {
    authorizeUrl: 'https://chat.qwen.ai/api/v1/oauth2/authorize',
    tokenUrl: 'https://chat.qwen.ai/api/v1/oauth2/token',
    deviceCodeUrl: 'https://chat.qwen.ai/api/v1/oauth2/device/code',
    usageUrl: null,
    clientId: process.env['THEMIS_QWEN_OAUTH_CLIENT_ID'] || 'f0304373b74a44d2b584a3fb70ca9e56',
    clientIdEnv: 'THEMIS_QWEN_OAUTH_CLIENT_ID',
    scopes: ['openid', 'profile', 'email', 'model.completion'],
    deviceCodePkce: true,
    defaultPlanTier: 'qwen_oauth',
  },
  'cursor-sub': {
    authorizeUrl: 'https://cursor.com/loginDeepControl',
    tokenUrl: 'https://api2.cursor.sh/auth/exchange_user_api_key',
    pollUrl: 'https://api2.cursor.sh/auth/poll',
    usageUrl: null,
    clientId: process.env['THEMIS_CURSOR_OAUTH_CLIENT_ID'] || 'cursor-cli',
    clientIdEnv: 'THEMIS_CURSOR_OAUTH_CLIENT_ID',
    scopes: ['openid', 'profile'],
    defaultPlanTier: 'pro',
  },
  'windsurf-sub': {
    authorizeUrl: 'https://www.codeium.com/profile',
    tokenUrl: 'https://api.codeium.com/register_user/',
    usageUrl: null,
    clientId: process.env['THEMIS_WINDSURF_OAUTH_CLIENT_ID'] || 'windsurf-cli',
    clientIdEnv: 'THEMIS_WINDSURF_OAUTH_CLIENT_ID',
    scopes: ['openid', 'profile', 'email'],
    defaultPlanTier: 'pro',
  },
  'antigravity-oauth': {
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    usageUrl: 'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:retrieveUserQuota',
    clientId:
      process.env['THEMIS_ANTIGRAVITY_OAUTH_CLIENT_ID'] ||
      '681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com',
    clientSecret: process.env['THEMIS_ANTIGRAVITY_OAUTH_CLIENT_SECRET'],
    clientIdEnv: 'THEMIS_ANTIGRAVITY_OAUTH_CLIENT_ID',
    clientSecretEnv: 'THEMIS_ANTIGRAVITY_OAUTH_CLIENT_SECRET',
    scopes: [
      'https://www.googleapis.com/auth/cloud-platform',
      'https://www.googleapis.com/auth/userinfo.email',
      'https://www.googleapis.com/auth/userinfo.profile',
    ],
    extraAuthParams: { access_type: 'offline', prompt: 'consent' },
    defaultPlanTier: 'antigravity',
  },
};

export function getProviderOAuthConfig(
  provider: OAuthAccountProviderId,
  env: NodeJS.ProcessEnv = process.env,
): ProviderOAuthConfig {
  const base = PROVIDER_OAUTH_CONFIGS[provider];
  const envClientId = base.clientIdEnv ? env[base.clientIdEnv]?.trim() : undefined;
  const envClientSecret = base.clientSecretEnv ? env[base.clientSecretEnv]?.trim() : undefined;
  return {
    ...base,
    clientId: envClientId || base.clientId,
    ...(envClientSecret || base.clientSecret ? { clientSecret: envClientSecret || base.clientSecret } : {}),
  };
}

export function computeCodeChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

export function generatePkcePair(): PkcePair {
  const code_verifier = randomBytes(32).toString('base64url');
  const code_challenge = computeCodeChallenge(code_verifier);
  const state = randomBytes(16).toString('base64url');
  return { code_verifier, code_challenge, state };
}

function assertAccountProvider(provider: string): AccountProviderId {
  const resolved = resolveAccountProviderId(provider);
  if (!resolved) {
    throw new QuizsError(
      'UNSUPPORTED_PROVIDER',
      `Unsupported account provider: "${provider}"`,
      2,
    );
  }
  return resolved;
}

function assertOAuthProvider(provider: string): OAuthAccountProviderId {
  const resolved = assertAccountProvider(provider);
  if (!isOAuthAccountProvider(resolved)) {
    throw new QuizsError(
      'USAGE',
      `Provider "${resolved}" uses API key authentication and does not support OAuth flows`,
      2,
    );
  }
  return resolved as OAuthAccountProviderId;
}

function extractCodeFromInput(rawCode: string, expectedState?: string): string {
  const trimmed = rawCode.trim();
  if (!trimmed) {
    throw new QuizsError('USAGE', 'Authorization code cannot be empty', 2);
  }
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new QuizsError('USAGE', 'Invalid callback URL', 2);
    }
    const err = parsed.searchParams.get('error');
    if (err) {
      throw new QuizsError('AUTH', `OAuth authorization error: ${err}`, 2);
    }
    const cbState = parsed.searchParams.get('state');
    if (expectedState && cbState !== expectedState) {
      throw new QuizsError('AUTH', 'OAuth callback state mismatch', 2);
    }
    const code = parsed.searchParams.get('code')?.trim();
    if (!code) {
      throw new QuizsError('USAGE', 'Callback URL does not contain a code parameter', 2);
    }
    return code;
  }
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) {
    const code = trimmed.slice(0, hashIdx).trim();
    const hashState = trimmed.slice(hashIdx + 1).trim();
    if (expectedState && hashState && hashState !== expectedState) {
      throw new QuizsError('AUTH', 'OAuth callback state mismatch', 2);
    }
    if (!code) {
      throw new QuizsError('USAGE', 'Authorization code must not be empty', 2);
    }
    return code;
  }
  return trimmed;
}

function parseJwtExpiry(token: string): string | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof payload['exp'] === 'number' && Number.isFinite(payload['exp'])) {
      return new Date(payload['exp'] * 1000).toISOString();
    }
  } catch {
    // Opaque token
  }
  return undefined;
}

async function createLoopbackListener(options: {
  provider: AccountProviderId;
  accountId: string;
  pkce: PkcePair;
  port: number;
  stubAuthorize: boolean;
  buildAuthorizeUrl: (redirectUri: string) => string;
}): Promise<PkceLoopbackSession> {
  const { provider, accountId, pkce, port, stubAuthorize } = options;
  let resolveCallback!: (value: { code: string; state: string }) => void;
  let rejectCallback!: (err: Error) => void;
  let callbackSettled = false;

  const callbackPromise = new Promise<{ code: string; state: string }>((res, rej) => {
    resolveCallback = res;
    rejectCallback = rej;
  });

  const server: Server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (stubAuthorize && reqUrl.pathname === '/stub-authorize') {
      const reqState = reqUrl.searchParams.get('state');
      const reqChallenge = reqUrl.searchParams.get('code_challenge');
      const reqMethod = reqUrl.searchParams.get('code_challenge_method');
      const reqRedirect = reqUrl.searchParams.get('redirect_uri');
      if (
        reqState !== pkce.state ||
        reqChallenge !== pkce.code_challenge ||
        reqMethod !== 'S256' ||
        !reqRedirect
      ) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid PKCE authorization request');
        return;
      }
      const target = new URL(reqRedirect);
      target.searchParams.set('code', `stub_code_${provider}_${accountId}`);
      target.searchParams.set('state', pkce.state);
      res.writeHead(302, { Location: target.toString() });
      res.end();
      return;
    }

    if (reqUrl.pathname === '/callback') {
      const errorParam = reqUrl.searchParams.get('error');
      const stateParam = reqUrl.searchParams.get('state');
      const codeParam = reqUrl.searchParams.get('code');

      if (errorParam) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body><h1>Authorization denied</h1></body></html>');
        if (!callbackSettled) {
          callbackSettled = true;
          rejectCallback(new QuizsError('AUTH', `OAuth authorization failed: ${errorParam}`, 2));
        }
        return;
      }
      if (stateParam !== pkce.state || !codeParam) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body><h1>Invalid OAuth state or missing code</h1></body></html>');
        if (!callbackSettled) {
          callbackSettled = true;
          rejectCallback(new QuizsError('AUTH', 'OAuth PKCE state verification failed', 2));
        }
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><h1>Authorization complete</h1><p>You may close this window.</p></body></html>');
      if (!callbackSettled) {
        callbackSettled = true;
        resolveCallback({ code: codeParam, state: stateParam });
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new QuizsError('INTERNAL', 'Failed to bind loopback OAuth callback server', 7);
  }
  const redirect_uri = `http://127.0.0.1:${addr.port}/callback`;
  const authorize_url = options.buildAuthorizeUrl(redirect_uri);

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await new Promise<void>((done) => {
      server.close(() => done());
    });
  };

  return {
    provider,
    account_id: accountId,
    authorize_url,
    redirect_uri,
    state: pkce.state,
    code_challenge: pkce.code_challenge,
    code_verifier: pkce.code_verifier,
    async waitForCallback(timeoutMs = 120_000) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          callbackPromise,
          new Promise<never>((_res, rej) => {
            timer = setTimeout(() => {
              if (!callbackSettled) {
                callbackSettled = true;
                rej(new QuizsError('TIMEOUT', 'Timed out waiting for OAuth loopback callback', 4));
              }
            }, timeoutMs);
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },
    close,
  };
}

export class StubOAuthDriver implements OAuthDriver {
  readonly #pending = new Map<string, { code_verifier: string; code_challenge: string; state: string }>();

  async startPkceLoopback(input: {
    provider: AccountProviderId;
    account_id: string;
    no_browser?: boolean | undefined;
    port?: number | undefined;
  }): Promise<PkceLoopbackSession> {
    const provider = assertOAuthProvider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const pkce = generatePkcePair();
    const cfg = getProviderOAuthConfig(provider);
    const session = await createLoopbackListener({
      provider,
      accountId,
      pkce,
      port: input.port ?? 0,
      stubAuthorize: true,
      buildAuthorizeUrl: (redirectUri) => {
        const origin = new URL(redirectUri).origin;
        const url = new URL(`${origin}/stub-authorize`);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('client_id', cfg.clientId);
        url.searchParams.set('redirect_uri', redirectUri);
        url.searchParams.set('state', pkce.state);
        url.searchParams.set('code_challenge', pkce.code_challenge);
        url.searchParams.set('code_challenge_method', 'S256');
        return url.toString();
      },
    });
    this.#pending.set(`${provider}:${accountId}:${session.redirect_uri}`, {
      code_verifier: pkce.code_verifier,
      code_challenge: pkce.code_challenge,
      state: pkce.state,
    });
    return session;
  }

  async completePkceCode(input: {
    provider: AccountProviderId;
    account_id: string;
    code: string;
    code_verifier?: string | undefined;
    redirect_uri: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertOAuthProvider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const key = `${provider}:${accountId}:${input.redirect_uri}`;
    const pending = this.#pending.get(key);
    this.#pending.delete(key);

    const code = extractCodeFromInput(input.code, pending?.state);
    if (!code) {
      throw new QuizsError('USAGE', 'Authorization code is required', 2);
    }
    const verifier = input.code_verifier ?? pending?.code_verifier;
    if (pending && verifier !== undefined && computeCodeChallenge(verifier) !== pending.code_challenge) {
      throw new QuizsError('AUTH', 'PKCE code_verifier does not match code_challenge', 2);
    }
    const cfg = getProviderOAuthConfig(provider);
    return {
      access_token: `themis_stub_atok_${provider}_${accountId}_v1`,
      refresh_token: `themis_stub_rtok_${provider}_${accountId}_v1`,
      token_type: 'Bearer',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scopes: [...cfg.scopes],
      email: `${accountId}@stub.themis.local`,
      plan_tier: cfg.defaultPlanTier,
      ...(provider === 'qwen-oauth' ? { resource_url: 'https://portal.qwen.ai/v1' } : {}),
    };
  }

  async startDeviceCode(input: {
    provider: AccountProviderId;
    account_id: string;
  }): Promise<DeviceCodeSession> {
    const provider = assertOAuthProvider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const cfg = getProviderOAuthConfig(provider);
    if (!cfg.deviceCodeUrl) {
      throw new QuizsError('USAGE', `Provider "${provider}" does not support OAuth device_code flow`, 2);
    }
    const pkce = cfg.deviceCodePkce ? generatePkcePair() : undefined;
    let cancelled = false;
    const userCode = 'STUB-1234';
    const verificationUri = `https://stub.themis.local/device/${provider}`;
    return {
      provider,
      account_id: accountId,
      device_code: `stub_dcode_${provider}_${accountId}`,
      user_code: userCode,
      verification_uri: verificationUri,
      verification_uri_complete: `${verificationUri}?user_code=${encodeURIComponent(userCode)}`,
      expires_in: 900,
      interval: 1,
      ...(pkce ? { code_verifier: pkce.code_verifier } : {}),
      async pollForToken(signal?: AbortSignal): Promise<OAuthTokenResult> {
        if (cancelled || signal?.aborted) {
          throw new QuizsError('CANCELLED', 'OAuth device code flow cancelled', 5);
        }
        return {
          access_token: `themis_stub_atok_${provider}_${accountId}_device_v1`,
          refresh_token: `themis_stub_rtok_${provider}_${accountId}_device_v1`,
          token_type: 'Bearer',
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          scopes: [...cfg.scopes],
          email: `${accountId}@stub.themis.local`,
          plan_tier: cfg.defaultPlanTier,
          ...(provider === 'qwen-oauth' ? { resource_url: 'https://portal.qwen.ai/v1' } : {}),
        };
      },
      cancel(): void {
        cancelled = true;
      },
    };
  }

  async refreshToken(input: {
    provider: AccountProviderId;
    account_id: string;
    refresh_token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertAccountProvider(input.provider);
    if (isApiKeyAccountProvider(provider)) {
      throw new QuizsError('AUTH', 'API key accounts do not use OAuth refresh tokens', 2);
    }
    const oauthProvider = provider as OAuthAccountProviderId;
    const accountId = validateAccountId(input.account_id);
    validateSecret(input.refresh_token);
    const cfg = getProviderOAuthConfig(oauthProvider);
    return {
      access_token: `themis_stub_atok_${oauthProvider}_${accountId}_refreshed`,
      refresh_token: input.refresh_token,
      token_type: 'Bearer',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scopes: [...cfg.scopes],
      email: `${accountId}@stub.themis.local`,
      plan_tier: cfg.defaultPlanTier,
      ...(oauthProvider === 'qwen-oauth' ? { resource_url: 'https://portal.qwen.ai/v1' } : {}),
    };
  }

  async fetchUsage(input: {
    provider: AccountProviderId;
    account_id: string;
    access_token: string;
  }): Promise<UsageSnapshot> {
    const provider = assertAccountProvider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.access_token);
    const descriptor = getAccountProvider(provider);
    if (!descriptor?.supportsUsage || descriptor.category === 'api_key') {
      return {
        checked_at: new Date().toISOString(),
        status: 'unsupported',
        note: `Usage quota lookup is not supported for ${provider}`,
      };
    }
    return {
      checked_at: new Date().toISOString(),
      window_5h_remaining_pct: 92,
      window_7d_remaining_pct: 84,
      reset_at: new Date(Date.now() + 5 * 3600_000).toISOString(),
      status: 'stub',
      note: 'Deterministic OAuth stub usage snapshot',
    };
  }

  async importSetupToken(input: {
    provider: AccountProviderId;
    account_id: string;
    token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertOAuthProvider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.token);
    const cfg = getProviderOAuthConfig(provider);
    const exp = parseJwtExpiry(input.token);
    return {
      access_token: input.token,
      token_type: 'Bearer',
      ...(exp ? { expires_at: exp } : {}),
      scopes: ['setup_token'],
      plan_tier: cfg.defaultPlanTier,
    };
  }

  async importApiKey(input: {
    provider: AccountProviderId;
    account_id: string;
    apiKey: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertAccountProvider(input.provider);
    if (!isApiKeyAccountProvider(provider)) {
      throw new QuizsError(
        'USAGE',
        `Provider "${provider}" does not accept API key login; use OAuth or setup token mode`,
        2,
      );
    }
    validateAccountId(input.account_id);
    validateSecret(input.apiKey);
    return {
      access_token: input.apiKey,
      token_type: 'Bearer',
      scopes: ['api_key'],
      plan_tier: 'api',
    };
  }
}

export interface FetchBackoffOptions {
  readonly maxRetries?: number | undefined;
  readonly baseDelayMs?: number | undefined;
  readonly maxDelayMs?: number | undefined;
  readonly retryStatuses?: readonly number[] | undefined;
  readonly sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
}

const DEFAULT_OAUTH_RETRY_STATUSES: readonly number[] = [429, 529, 502, 503, 504];

function defaultBackoffSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new Error('Aborted'));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function parseRetryAfterMs(
  header: string | null | undefined,
  nowMs: number = Date.now(),
  maxDelayMs = 15_000,
): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(maxDelayMs, Math.round(seconds * 1000));
    }
    return null;
  }
  const targetMs = Date.parse(trimmed);
  if (Number.isFinite(targetMs)) {
    return Math.min(maxDelayMs, Math.max(0, targetMs - nowMs));
  }
  return null;
}

export async function fetchWithBackoff(
  url: string | URL,
  init?: RequestInit,
  opts: FetchBackoffOptions = {},
): Promise<Response> {
  const maxRetries = Math.max(0, opts.maxRetries ?? 3);
  const baseDelayMs = Math.max(0, opts.baseDelayMs ?? 500);
  const maxDelayMs = Math.max(baseDelayMs, opts.maxDelayMs ?? 15_000);
  const retrySet = new Set(opts.retryStatuses ?? DEFAULT_OAUTH_RETRY_STATUSES);
  const sleepFn = opts.sleep ?? defaultBackoffSleep;
  const fetchFn = opts.fetchImpl ?? fetch;
  const nowFn = opts.now ?? Date.now;

  let attempt = 0;
  while (true) {
    const response = await fetchFn(url, init);
    if (!retrySet.has(response.status) || attempt >= maxRetries) {
      return response;
    }
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), nowFn(), maxDelayMs);
    const delayMs = retryAfterMs ?? Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));
    if (init?.signal?.aborted) {
      return response;
    }
    try {
      await response.body?.cancel();
    } catch {
      // Ignore body cancellation failures
    }
    await sleepFn(delayMs, init?.signal ?? undefined);
    attempt += 1;
  }
}

export class DefaultOAuthDriver implements OAuthDriver {
  readonly #pending = new Map<string, { code_verifier: string; code_challenge: string; state: string }>();
  readonly #backoff: FetchBackoffOptions;

  constructor(backoff: FetchBackoffOptions = {}) {
    this.#backoff = backoff;
  }

  async startPkceLoopback(input: {
    provider: AccountProviderId;
    account_id: string;
    no_browser?: boolean | undefined;
    port?: number | undefined;
  }): Promise<PkceLoopbackSession> {
    const provider = assertOAuthProvider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const pkce = generatePkcePair();
    const cfg = getProviderOAuthConfig(provider);
    const session = await createLoopbackListener({
      provider,
      accountId,
      pkce,
      port: input.port ?? 0,
      stubAuthorize: false,
      buildAuthorizeUrl: (redirectUri) => {
        const url = new URL(cfg.authorizeUrl);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('client_id', cfg.clientId);
        url.searchParams.set('redirect_uri', redirectUri);
        url.searchParams.set('scope', cfg.scopes.join(' '));
        url.searchParams.set('state', pkce.state);
        url.searchParams.set('code_challenge', pkce.code_challenge);
        url.searchParams.set('code_challenge_method', 'S256');
        if (cfg.extraAuthParams) {
          for (const [k, v] of Object.entries(cfg.extraAuthParams)) {
            url.searchParams.set(k, v);
          }
        }
        return url.toString();
      },
    });
    this.#pending.set(`${provider}:${accountId}:${session.redirect_uri}`, {
      code_verifier: pkce.code_verifier,
      code_challenge: pkce.code_challenge,
      state: pkce.state,
    });
    return session;
  }

  async completePkceCode(input: {
    provider: AccountProviderId;
    account_id: string;
    code: string;
    code_verifier?: string | undefined;
    redirect_uri: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertOAuthProvider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const cfg = getProviderOAuthConfig(provider);
    const key = `${provider}:${accountId}:${input.redirect_uri}`;
    const pending = this.#pending.get(key);

    const code = extractCodeFromInput(input.code, pending?.state);
    const codeVerifier = input.code_verifier ?? pending?.code_verifier;
    if (!codeVerifier) {
      throw new QuizsError('USAGE', 'PKCE code_verifier is required to exchange authorization code', 2);
    }
    this.#pending.delete(key);

    const formParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: cfg.clientId,
      redirect_uri: input.redirect_uri,
      code_verifier: codeVerifier,
    });
    if (cfg.clientSecret) {
      formParams.set('client_secret', cfg.clientSecret);
    }

    const body =
      provider === 'claude-sub'
        ? JSON.stringify({
            grant_type: 'authorization_code',
            code,
            state: pending?.state,
            client_id: cfg.clientId,
            redirect_uri: input.redirect_uri,
            code_verifier: codeVerifier,
          })
        : formParams.toString();

    const response = await fetchWithBackoff(
      cfg.tokenUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type':
            provider === 'claude-sub' ? 'application/json' : 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
      },
      this.#backoff,
    );
    if (!response.ok) {
      throw new QuizsError('AUTH', `OAuth token exchange failed (HTTP ${response.status})`, 2);
    }
    const json = (await response.json()) as Record<string, unknown>;
    const accessToken = typeof json['access_token'] === 'string' ? json['access_token'] : '';
    if (!accessToken) {
      throw new QuizsError('AUTH', 'OAuth token response missing access_token', 2);
    }
    const expiresIn = typeof json['expires_in'] === 'number' ? json['expires_in'] : undefined;
    const expiresAt = expiresIn
      ? new Date(Date.now() + expiresIn * 1000).toISOString()
      : parseJwtExpiry(accessToken);
    const resourceUrl =
      typeof json['resource_url'] === 'string' && json['resource_url'].trim().length > 0
        ? json['resource_url'].trim()
        : undefined;
    return {
      access_token: accessToken,
      ...(typeof json['refresh_token'] === 'string' && json['refresh_token'].length > 0
        ? { refresh_token: json['refresh_token'] }
        : {}),
      token_type: typeof json['token_type'] === 'string' ? json['token_type'] : 'Bearer',
      ...(expiresAt ? { expires_at: expiresAt } : {}),
      scopes:
        typeof json['scope'] === 'string'
          ? json['scope'].split(/[\s,]+/).filter(Boolean)
          : [...cfg.scopes],
      plan_tier: cfg.defaultPlanTier,
      ...(resourceUrl ? { resource_url: resourceUrl } : {}),
    };
  }

  async startDeviceCode(input: {
    provider: AccountProviderId;
    account_id: string;
  }): Promise<DeviceCodeSession> {
    const provider = assertOAuthProvider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const cfg = getProviderOAuthConfig(provider);
    if (!cfg.deviceCodeUrl) {
      throw new QuizsError('USAGE', `Provider "${provider}" does not support OAuth device_code flow`, 2);
    }

    const pkce = cfg.deviceCodePkce ? generatePkcePair() : undefined;
    const reqParams = new URLSearchParams({
      client_id: cfg.clientId,
      scope: cfg.scopes.join(' '),
    });
    if (pkce) {
      reqParams.set('code_challenge', pkce.code_challenge);
      reqParams.set('code_challenge_method', 'S256');
    }

    const initResponse = await fetchWithBackoff(
      cfg.deviceCodeUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: reqParams.toString(),
      },
      this.#backoff,
    );
    if (!initResponse.ok) {
      throw new QuizsError('AUTH', `OAuth device code request failed (HTTP ${initResponse.status})`, 2);
    }
    const initJson = (await initResponse.json()) as Record<string, unknown>;
    const deviceCode = typeof initJson['device_code'] === 'string' ? initJson['device_code'].trim() : '';
    const userCode = typeof initJson['user_code'] === 'string' ? initJson['user_code'].trim() : '';
    const verificationUri =
      typeof initJson['verification_uri'] === 'string' && initJson['verification_uri'].trim().length > 0
        ? initJson['verification_uri'].trim()
        : typeof initJson['verification_url'] === 'string' && initJson['verification_url'].trim().length > 0
          ? initJson['verification_url'].trim()
          : '';
    if (!deviceCode || !userCode || !verificationUri) {
      throw new QuizsError('AUTH', 'OAuth device code response missing required fields', 2);
    }
    const verificationUriComplete =
      typeof initJson['verification_uri_complete'] === 'string' &&
      initJson['verification_uri_complete'].trim().length > 0
        ? initJson['verification_uri_complete'].trim()
        : undefined;
    const expiresIn =
      typeof initJson['expires_in'] === 'number' && Number.isFinite(initJson['expires_in']) && initJson['expires_in'] > 0
        ? initJson['expires_in']
        : 900;
    const initialInterval =
      typeof initJson['interval'] === 'number' && Number.isFinite(initJson['interval']) && initJson['interval'] >= 0
        ? initJson['interval']
        : 5;

    const backoffOpts = this.#backoff;
    const sleepFn = backoffOpts.sleep ?? defaultBackoffSleep;
    const nowFn = backoffOpts.now ?? Date.now;
    const cancelController = new AbortController();
    const createdAtMs = nowFn();
    const deadlineMs = createdAtMs + expiresIn * 1000;

    return {
      provider,
      account_id: accountId,
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: verificationUri,
      ...(verificationUriComplete ? { verification_uri_complete: verificationUriComplete } : {}),
      expires_in: expiresIn,
      interval: initialInterval,
      ...(pkce ? { code_verifier: pkce.code_verifier } : {}),
      async pollForToken(signal?: AbortSignal): Promise<OAuthTokenResult> {
        const combinedSignal = signal
          ? AbortSignal.any([cancelController.signal, signal])
          : cancelController.signal;
        let currentIntervalSec = initialInterval;

        while (true) {
          if (combinedSignal.aborted) {
            throw new QuizsError('CANCELLED', 'OAuth device code flow cancelled', 5);
          }
          if (nowFn() >= deadlineMs) {
            throw new QuizsError('TIMEOUT', 'OAuth device code expired before authorization completed', 4);
          }

          const pollParams = new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            device_code: deviceCode,
            client_id: cfg.clientId,
          });
          if (cfg.clientSecret) {
            pollParams.set('client_secret', cfg.clientSecret);
          }
          if (pkce) {
            pollParams.set('code_verifier', pkce.code_verifier);
          }

          let pollRes: Response;
          try {
            pollRes = await fetchWithBackoff(
              cfg.tokenUrl,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/x-www-form-urlencoded',
                  Accept: 'application/json',
                },
                body: pollParams.toString(),
                signal: combinedSignal,
              },
              backoffOpts,
            );
          } catch (err) {
            if (combinedSignal.aborted) {
              throw new QuizsError('CANCELLED', 'OAuth device code flow cancelled', 5);
            }
            throw err;
          }

          let json: Record<string, unknown> = {};
          try {
            json = (await pollRes.json()) as Record<string, unknown>;
          } catch {
            if (!pollRes.ok) {
              throw new QuizsError('AUTH', `OAuth device token polling failed (HTTP ${pollRes.status})`, 2);
            }
          }

          const oauthError = typeof json['error'] === 'string' ? json['error'] : null;
          if (oauthError === 'authorization_pending') {
            try {
              await sleepFn(currentIntervalSec * 1000, combinedSignal);
            } catch {
              if (combinedSignal.aborted) {
                throw new QuizsError('CANCELLED', 'OAuth device code flow cancelled', 5);
              }
              throw new QuizsError('CANCELLED', 'OAuth device code polling interrupted', 5);
            }
            continue;
          }
          if (oauthError === 'slow_down') {
            const serverInterval =
              typeof json['interval'] === 'number' && Number.isFinite(json['interval'])
                ? json['interval']
                : 0;
            currentIntervalSec = Math.max(currentIntervalSec + 5, serverInterval);
            try {
              await sleepFn(currentIntervalSec * 1000, combinedSignal);
            } catch {
              if (combinedSignal.aborted) {
                throw new QuizsError('CANCELLED', 'OAuth device code flow cancelled', 5);
              }
              throw new QuizsError('CANCELLED', 'OAuth device code polling interrupted', 5);
            }
            continue;
          }
          if (oauthError === 'expired_token') {
            throw new QuizsError('TIMEOUT', 'OAuth device code expired', 4);
          }
          if (oauthError === 'access_denied') {
            throw new QuizsError('AUTH', 'OAuth device authorization denied by user', 2);
          }
          if (oauthError !== null) {
            throw new QuizsError('AUTH', `OAuth device token polling failed: ${oauthError}`, 2);
          }

          if (!pollRes.ok) {
            throw new QuizsError('AUTH', `OAuth device token polling failed (HTTP ${pollRes.status})`, 2);
          }

          const accessToken = typeof json['access_token'] === 'string' ? json['access_token'] : '';
          if (!accessToken) {
            throw new QuizsError('AUTH', 'OAuth device token response missing access_token', 2);
          }
          const expiresSec = typeof json['expires_in'] === 'number' ? json['expires_in'] : undefined;
          const expiresAt = expiresSec
            ? new Date(nowFn() + expiresSec * 1000).toISOString()
            : parseJwtExpiry(accessToken);
          const resourceUrl =
            typeof json['resource_url'] === 'string' && json['resource_url'].trim().length > 0
              ? json['resource_url'].trim()
              : undefined;
          return {
            access_token: accessToken,
            ...(typeof json['refresh_token'] === 'string' && json['refresh_token'].length > 0
              ? { refresh_token: json['refresh_token'] }
              : {}),
            token_type: typeof json['token_type'] === 'string' ? json['token_type'] : 'Bearer',
            ...(expiresAt ? { expires_at: expiresAt } : {}),
            scopes:
              typeof json['scope'] === 'string'
                ? json['scope'].split(/[\s,]+/).filter(Boolean)
                : [...cfg.scopes],
            plan_tier: cfg.defaultPlanTier,
            ...(resourceUrl ? { resource_url: resourceUrl } : {}),
          };
        }
      },
      cancel(): void {
        if (!cancelController.signal.aborted) {
          cancelController.abort();
        }
      },
    };
  }

  async refreshToken(input: {
    provider: AccountProviderId;
    account_id: string;
    refresh_token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertAccountProvider(input.provider);
    if (isApiKeyAccountProvider(provider)) {
      throw new QuizsError('AUTH', 'API key accounts do not use OAuth refresh tokens', 2);
    }
    const oauthProvider = provider as OAuthAccountProviderId;
    validateAccountId(input.account_id);
    validateSecret(input.refresh_token);
    const cfg = getProviderOAuthConfig(oauthProvider);

    const refreshParams = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: input.refresh_token,
      client_id: cfg.clientId,
    });
    if (cfg.clientSecret) {
      refreshParams.set('client_secret', cfg.clientSecret);
    }

    const body =
      oauthProvider === 'claude-sub'
        ? JSON.stringify({
            grant_type: 'refresh_token',
            refresh_token: input.refresh_token,
            client_id: cfg.clientId,
          })
        : refreshParams.toString();

    const response = await fetchWithBackoff(
      cfg.tokenUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type':
            oauthProvider === 'claude-sub' ? 'application/json' : 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
      },
      this.#backoff,
    );
    if (!response.ok) {
      throw new QuizsError('AUTH', `OAuth token refresh failed (HTTP ${response.status})`, 2);
    }
    const json = (await response.json()) as Record<string, unknown>;
    const accessToken = typeof json['access_token'] === 'string' ? json['access_token'] : '';
    if (!accessToken) {
      throw new QuizsError('AUTH', 'OAuth refresh response missing access_token', 2);
    }
    const expiresIn = typeof json['expires_in'] === 'number' ? json['expires_in'] : undefined;
    const expiresAt = expiresIn
      ? new Date(Date.now() + expiresIn * 1000).toISOString()
      : parseJwtExpiry(accessToken);
    const resourceUrl =
      typeof json['resource_url'] === 'string' && json['resource_url'].trim().length > 0
        ? json['resource_url'].trim()
        : undefined;
    return {
      access_token: accessToken,
      refresh_token:
        typeof json['refresh_token'] === 'string' && json['refresh_token'].length > 0
          ? json['refresh_token']
          : input.refresh_token,
      token_type: typeof json['token_type'] === 'string' ? json['token_type'] : 'Bearer',
      ...(expiresAt ? { expires_at: expiresAt } : {}),
      plan_tier: cfg.defaultPlanTier,
      ...(resourceUrl ? { resource_url: resourceUrl } : {}),
    };
  }

  async fetchUsage(input: {
    provider: AccountProviderId;
    account_id: string;
    access_token: string;
  }): Promise<UsageSnapshot> {
    const provider = assertAccountProvider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.access_token);
    const nowIso = new Date().toISOString();
    const descriptor = getAccountProvider(provider);
    if (!descriptor?.supportsUsage || descriptor.category === 'api_key') {
      return {
        checked_at: nowIso,
        status: 'unsupported',
        note: `Usage quota lookup is not supported for ${provider}`,
      };
    }
    const oauthProvider = provider as OAuthAccountProviderId;
    const cfg = getProviderOAuthConfig(oauthProvider);
    if (!cfg.usageUrl) {
      return {
        checked_at: nowIso,
        status: 'unsupported',
        note: `Usage quota endpoint is not available for ${provider}`,
      };
    }

    const isGoogleQuota = oauthProvider === 'gemini-oauth' || oauthProvider === 'antigravity-oauth';
    const headers: Record<string, string> = {
      Authorization: `Bearer ${input.access_token}`,
      Accept: 'application/json',
      ...(oauthProvider === 'claude-sub' ? { 'anthropic-beta': 'oauth-2025-04-20' } : {}),
      ...(oauthProvider === 'copilot-oauth'
        ? {
            'Editor-Version': 'vscode/1.99.0',
            'Editor-Plugin-Version': 'copilot-chat/0.26.0',
            'User-Agent': 'GitHubCopilotChat/0.26.0',
          }
        : {}),
      ...(isGoogleQuota ? { 'Content-Type': 'application/json' } : {}),
    };
    const response = await fetchWithBackoff(
      cfg.usageUrl,
      isGoogleQuota ? { method: 'POST', headers, body: '{}' } : { method: 'GET', headers },
      this.#backoff,
    );
    if (response.status === 401 || response.status === 403) {
      return { checked_at: nowIso, status: 'expired', note: `HTTP ${response.status}` };
    }
    if (response.status === 429) {
      return { checked_at: nowIso, status: 'rate_limited', note: 'HTTP 429' };
    }
    if (!response.ok) {
      return { checked_at: nowIso, status: 'unsupported', note: `HTTP ${response.status}` };
    }
    const json = (await response.json()) as Record<string, unknown>;
    if (oauthProvider === 'claude-sub') {
      const fiveHour = json['five_hour'] as Record<string, unknown> | undefined;
      const sevenDay = json['seven_day'] as Record<string, unknown> | undefined;
      const util5h = typeof fiveHour?.['utilization'] === 'number' ? fiveHour['utilization'] : undefined;
      const util7d = typeof sevenDay?.['utilization'] === 'number' ? sevenDay['utilization'] : undefined;
      const resetAt = typeof fiveHour?.['resets_at'] === 'string' ? fiveHour['resets_at'] : undefined;
      return {
        checked_at: nowIso,
        ...(util5h !== undefined ? { window_5h_remaining_pct: Math.max(0, Math.min(100, 100 - util5h)) } : {}),
        ...(util7d !== undefined ? { window_7d_remaining_pct: Math.max(0, Math.min(100, 100 - util7d)) } : {}),
        ...(resetAt ? { reset_at: resetAt } : {}),
        status: 'ok',
      };
    }
    if (oauthProvider === 'copilot-oauth') {
      const snapshots = json['quota_snapshots'] as Record<string, unknown> | undefined;
      const premium = snapshots?.['premium_interactions'] as Record<string, unknown> | undefined;
      const chat = snapshots?.['chat'] as Record<string, unknown> | undefined;
      const pct =
        typeof premium?.['percent_remaining'] === 'number'
          ? premium['percent_remaining']
          : typeof chat?.['percent_remaining'] === 'number'
            ? chat['percent_remaining']
            : undefined;
      const resetAt =
        typeof json['quota_reset_date_utc'] === 'string' ? json['quota_reset_date_utc'] : undefined;
      return {
        checked_at: nowIso,
        ...(pct !== undefined ? { window_7d_remaining_pct: Math.max(0, Math.min(100, pct)) } : {}),
        ...(resetAt ? { reset_at: resetAt } : {}),
        status: 'ok',
      };
    }
    if (isGoogleQuota) {
      const buckets = Array.isArray(json['buckets']) ? json['buckets'] : [];
      let minRemainingPct: number | undefined;
      let earliestReset: string | undefined;
      for (const b of buckets) {
        if (!b || typeof b !== 'object') continue;
        const rec = b as Record<string, unknown>;
        if (typeof rec['remainingFraction'] === 'number') {
          const pct = Math.max(0, Math.min(100, Math.round(rec['remainingFraction'] * 100)));
          minRemainingPct = minRemainingPct === undefined ? pct : Math.min(minRemainingPct, pct);
        }
        if (typeof rec['resetTime'] === 'string' && (!earliestReset || rec['resetTime'] < earliestReset)) {
          earliestReset = rec['resetTime'];
        }
      }
      return {
        checked_at: nowIso,
        ...(minRemainingPct !== undefined ? { window_5h_remaining_pct: minRemainingPct } : {}),
        ...(earliestReset ? { reset_at: earliestReset } : {}),
        status: 'ok',
      };
    }
    const rateLimit = json['rate_limit'] as Record<string, unknown> | undefined;
    const primary = rateLimit?.['primary_window'] as Record<string, unknown> | undefined;
    const secondary = rateLimit?.['secondary_window'] as Record<string, unknown> | undefined;
    const used5h = typeof primary?.['used_percent'] === 'number' ? primary['used_percent'] : undefined;
    const used7d = typeof secondary?.['used_percent'] === 'number' ? secondary['used_percent'] : undefined;
    const resetSec = typeof primary?.['reset_after_seconds'] === 'number' ? primary['reset_after_seconds'] : undefined;
    return {
      checked_at: nowIso,
      ...(used5h !== undefined ? { window_5h_remaining_pct: Math.max(0, Math.min(100, 100 - used5h)) } : {}),
      ...(used7d !== undefined ? { window_7d_remaining_pct: Math.max(0, Math.min(100, 100 - used7d)) } : {}),
      ...(resetSec !== undefined ? { reset_at: new Date(Date.now() + resetSec * 1000).toISOString() } : {}),
      status: 'ok',
    };
  }

  async importSetupToken(input: {
    provider: AccountProviderId;
    account_id: string;
    token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertOAuthProvider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.token);
    const cfg = getProviderOAuthConfig(provider);
    const exp = parseJwtExpiry(input.token);
    return {
      access_token: input.token,
      token_type: 'Bearer',
      ...(exp ? { expires_at: exp } : {}),
      scopes: ['setup_token'],
      plan_tier: cfg.defaultPlanTier,
    };
  }

  async importApiKey(input: {
    provider: AccountProviderId;
    account_id: string;
    apiKey: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertAccountProvider(input.provider);
    if (!isApiKeyAccountProvider(provider)) {
      throw new QuizsError(
        'USAGE',
        `Provider "${provider}" does not accept API key login; use OAuth or setup token mode`,
        2,
      );
    }
    validateAccountId(input.account_id);
    validateSecret(input.apiKey);
    return {
      access_token: input.apiKey,
      token_type: 'Bearer',
      scopes: ['api_key'],
      plan_tier: 'api',
    };
  }
}

export function isOAuthStubEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env['THEMIS_OAUTH_STUB'] === '1';
}

export function createOAuthDriver(env: NodeJS.ProcessEnv = process.env): OAuthDriver {
  return isOAuthStubEnabled(env) ? new StubOAuthDriver() : new DefaultOAuthDriver();
}

export async function loginAccount(input: {
  provider: string;
  accountId: string;
  mode?: 'pkce' | 'device_code' | 'token' | 'api_key' | undefined;
  token?: string | undefined;
  apiKey?: string | undefined;
  code?: string | undefined;
  label?: string | undefined;
  baseUrl?: string | undefined;
  apiFormat?: ApiWireFormat | undefined;
  defaultModel?: string | undefined;
  models?: readonly string[] | undefined;
  notes?: string | undefined;
  websiteUrl?: string | undefined;
  noBrowser?: boolean | undefined;
  port?: number | undefined;
  signal?: AbortSignal | undefined;
  store?: AccountStore | undefined;
  driver?: OAuthDriver | undefined;
  guard?: SecretGuard | undefined;
  onAuthorizeUrl?: ((url: string) => void | Promise<void>) | undefined;
  onDeviceCode?:
    | ((info: {
        user_code: string;
        verification_uri: string;
        verification_uri_complete?: string | undefined;
        expires_in: number;
        interval: number;
      }) => void | Promise<void>)
    | undefined;
  onRiskWarning?: ((warning: string) => void | Promise<void>) | undefined;
}): Promise<AccountSummary> {
  const provider = assertAccountProvider(input.provider);
  const accountId = validateAccountId(input.accountId);
  const descriptor = getAccountProvider(provider);
  if (descriptor?.riskTier === 'subscription_oauth_unofficial' && input.onRiskWarning) {
    await input.onRiskWarning(descriptor.oauthRiskWarning ?? SUBSCRIPTION_OAUTH_RISK_WARNING);
  }
  const normalizedBaseUrl =
    input.baseUrl !== undefined && input.baseUrl.trim().length > 0
      ? normalizeProviderBaseUrl(input.baseUrl)
      : undefined;
  if (provider === 'custom-api' && !normalizedBaseUrl) {
    throw new QuizsError('USAGE', 'Custom API provider requires a valid base_url (e.g. https://api.example.com/v1)', 2);
  }
  const normalizedApiFormat =
    input.apiFormat !== undefined && String(input.apiFormat).trim().length > 0
      ? normalizeApiWireFormat(String(input.apiFormat))
      : undefined;
  const normalizedDefaultModel =
    input.defaultModel !== undefined && input.defaultModel.trim().length > 0
      ? normalizeDefaultModel(input.defaultModel)
      : undefined;
  const normalizedModels =
    input.models !== undefined
      ? (() => {
          const list = normalizeAccountModels(input.models);
          return list.length > 0 ? list : undefined;
        })()
      : undefined;
  const normalizedNotes =
    input.notes !== undefined && input.notes.trim().length > 0
      ? normalizeAccountNotes(input.notes)
      : undefined;
  const normalizedWebsiteUrl =
    input.websiteUrl !== undefined && input.websiteUrl.trim().length > 0
      ? normalizeWebsiteUrl(input.websiteUrl)
      : undefined;
  const store = input.store ?? new AccountStore();
  const driver = input.driver ?? createOAuthDriver();
  const guard = input.guard ?? new SecretGuard();

  let mode: 'pkce' | 'device_code' | 'token' | 'api_key';
  if (descriptor?.category === 'api_key') {
    if (input.mode === 'pkce' || input.mode === 'device_code') {
      throw new QuizsError(
        'USAGE',
        `Provider "${provider}" is an API key provider and does not support "${input.mode}" mode`,
        2,
      );
    }
    mode = 'api_key';
  } else {
    if (input.mode === 'api_key') {
      throw new QuizsError(
        'USAGE',
        `Provider "${provider}" is a subscription OAuth provider and does not support "api_key" mode`,
        2,
      );
    }
    if (input.mode) {
      mode = input.mode;
    } else if (input.token) {
      mode = 'token';
    } else if (descriptor?.authModes[0] === 'device_code') {
      mode = 'device_code';
    } else {
      mode = 'pkce';
    }
  }

  let tokenResult: OAuthTokenResult;
  if (mode === 'api_key') {
    const rawApiKey = input.apiKey ?? input.token;
    if (!rawApiKey) {
      throw new QuizsError('USAGE', 'API key mode requires an apiKey value', 2);
    }
    guard.register(rawApiKey);
    tokenResult = await driver.importApiKey({
      provider,
      account_id: accountId,
      apiKey: rawApiKey,
    });
  } else if (mode === 'token') {
    if (!input.token) {
      throw new QuizsError('USAGE', 'Setup token mode requires a token value', 2);
    }
    guard.register(input.token);
    tokenResult = await driver.importSetupToken({
      provider,
      account_id: accountId,
      token: input.token,
    });
  } else if (mode === 'device_code') {
    const session = await driver.startDeviceCode({
      provider,
      account_id: accountId,
    });
    try {
      if (input.onDeviceCode) {
        await input.onDeviceCode({
          user_code: session.user_code,
          verification_uri: session.verification_uri,
          ...(session.verification_uri_complete
            ? { verification_uri_complete: session.verification_uri_complete }
            : {}),
          expires_in: session.expires_in,
          interval: session.interval,
        });
      }
      tokenResult = await session.pollForToken(input.signal);
    } finally {
      session.cancel();
    }
  } else {
    const session = await driver.startPkceLoopback({
      provider,
      account_id: accountId,
      no_browser: input.noBrowser,
      port: input.port,
    });
    try {
      if (input.onAuthorizeUrl) {
        await input.onAuthorizeUrl(session.authorize_url);
      }
      let code: string;
      if (input.code) {
        code = input.code;
      } else if (isOAuthStubEnabled() && !input.noBrowser) {
        // Exercise the real localhost PKCE loopback server end-to-end when stubbing without manual browser interaction.
        const callbackPromise = session.waitForCallback(10_000);
        await fetch(session.authorize_url, { redirect: 'follow' });
        const cb = await callbackPromise;
        code = cb.code;
      } else {
        const cb = await session.waitForCallback();
        code = cb.code;
      }
      tokenResult = await driver.completePkceCode({
        provider,
        account_id: accountId,
        code,
        code_verifier: session.code_verifier,
        redirect_uri: session.redirect_uri,
      });
    } finally {
      await session.close();
    }
  }

  guard.register(tokenResult.access_token);
  if (tokenResult.refresh_token) guard.register(tokenResult.refresh_token);

  const authMode: AuthMode =
    mode === 'api_key'
      ? 'api_key'
      : mode === 'token'
        ? 'setup_token'
        : mode === 'device_code'
          ? 'device_code'
          : 'oauth_pkce';

  const nowIso = new Date().toISOString();
  const existing = await store.get(accountId);
  const resolvedBaseUrl = normalizedBaseUrl ?? existing?.base_url;
  const resolvedApiFormat = normalizedApiFormat ?? existing?.api_format;
  const resolvedDefaultModel = normalizedDefaultModel ?? existing?.default_model;
  const resolvedModels = input.models !== undefined ? normalizedModels : existing?.models;
  const resolvedNotes = normalizedNotes ?? existing?.notes;
  const resolvedWebsiteUrl = normalizedWebsiteUrl ?? existing?.website_url;
  const record: AccountRecord = {
    account_id: accountId,
    provider,
    auth_mode: authMode,
    ...(input.label ?? tokenResult.label ?? existing?.label
      ? { label: input.label ?? tokenResult.label ?? existing?.label }
      : {}),
    ...(tokenResult.email ?? existing?.email ? { email: tokenResult.email ?? existing?.email } : {}),
    ...(tokenResult.plan_tier ?? existing?.plan_tier
      ? { plan_tier: tokenResult.plan_tier ?? existing?.plan_tier }
      : {}),
    ...(tokenResult.scopes ? { scopes: tokenResult.scopes } : {}),
    ...(resolvedBaseUrl ? { base_url: resolvedBaseUrl } : {}),
    ...(resolvedApiFormat ? { api_format: resolvedApiFormat } : {}),
    ...(resolvedDefaultModel ? { default_model: resolvedDefaultModel } : {}),
    ...(resolvedModels && resolvedModels.length > 0 ? { models: resolvedModels } : {}),
    ...(resolvedNotes ? { notes: resolvedNotes } : {}),
    ...(resolvedWebsiteUrl ? { website_url: resolvedWebsiteUrl } : {}),
    created_at: existing?.created_at ?? nowIso,
    updated_at: nowIso,
    ...(tokenResult.expires_at ? { expires_at: tokenResult.expires_at } : {}),
    ...(existing?.last_usage ? { last_usage: existing.last_usage } : {}),
  };

  const secretPayload: AccountSecretPayload = {
    access_token: tokenResult.access_token,
    ...(tokenResult.refresh_token ? { refresh_token: tokenResult.refresh_token } : {}),
    token_type: tokenResult.token_type,
    ...(tokenResult.expires_at ? { expires_at: tokenResult.expires_at } : {}),
    ...(mode === 'token' ? { setup_token: tokenResult.access_token } : {}),
    ...(mode === 'api_key' ? { api_key: tokenResult.access_token } : {}),
    ...(tokenResult.resource_url ? { resource_url: tokenResult.resource_url } : {}),
  };

  await store.upsert(record, secretPayload);
  const summary = await store.getWithStatus(accountId);
  return summary!;
}

export async function refreshAccount(input: {
  accountId: string;
  store?: AccountStore | undefined;
  driver?: OAuthDriver | undefined;
  guard?: SecretGuard | undefined;
}): Promise<AccountSummary> {
  const accountId = validateAccountId(input.accountId);
  const store = input.store ?? new AccountStore();
  const driver = input.driver ?? createOAuthDriver();
  const guard = input.guard ?? new SecretGuard();

  const existing = await store.get(accountId);
  if (!existing) {
    throw new QuizsError('CREDENTIAL_MISSING', `Account "${accountId}" not found`, 2);
  }
  const provider = assertAccountProvider(existing.provider);
  if (isApiKeyAccountProvider(provider) || existing.auth_mode === 'api_key') {
    throw new QuizsError('AUTH', 'API key accounts do not use OAuth refresh tokens', 2);
  }

  let refreshed: OAuthTokenResult | undefined;
  let missingRefresh = false;
  let existingResourceUrl: string | undefined;
  await store.useSecret(accountId, guard, async (secret) => {
    existingResourceUrl = secret.resource_url;
    if (!secret.refresh_token) {
      missingRefresh = true;
      return;
    }
    refreshed = await driver.refreshToken({
      provider,
      account_id: accountId,
      refresh_token: secret.refresh_token,
    });
  });

  if (missingRefresh || !refreshed) {
    throw new QuizsError(
      'AUTH',
      `Account "${accountId}" does not have a refresh_token (re-login required)`,
      2,
    );
  }

  guard.register(refreshed.access_token);
  if (refreshed.refresh_token) guard.register(refreshed.refresh_token);

  const nowIso = new Date().toISOString();
  const updatedRecord: AccountRecord = {
    ...existing,
    updated_at: nowIso,
    ...(refreshed.expires_at ? { expires_at: refreshed.expires_at } : {}),
    ...(refreshed.scopes ? { scopes: refreshed.scopes } : {}),
  };
  const resourceUrl = refreshed.resource_url ?? existingResourceUrl;
  const nextSecret: AccountSecretPayload = {
    access_token: refreshed.access_token,
    ...(refreshed.refresh_token ? { refresh_token: refreshed.refresh_token } : {}),
    token_type: refreshed.token_type,
    ...(refreshed.expires_at ? { expires_at: refreshed.expires_at } : {}),
    ...(resourceUrl ? { resource_url: resourceUrl } : {}),
  };
  await store.upsert(updatedRecord, nextSecret);
  return (await store.getWithStatus(accountId))!;
}

export async function fetchAccountUsage(input: {
  accountId: string;
  store?: AccountStore | undefined;
  driver?: OAuthDriver | undefined;
  guard?: SecretGuard | undefined;
}): Promise<AccountSummary> {
  const accountId = validateAccountId(input.accountId);
  const store = input.store ?? new AccountStore();
  const driver = input.driver ?? createOAuthDriver();
  const guard = input.guard ?? new SecretGuard();

  const existing = await store.get(accountId);
  if (!existing) {
    throw new QuizsError('CREDENTIAL_MISSING', `Account "${accountId}" not found`, 2);
  }
  const provider = assertAccountProvider(existing.provider);
  const descriptor = getAccountProvider(provider);

  let snapshot: UsageSnapshot | undefined;
  if (!descriptor?.supportsUsage || descriptor.category === 'api_key') {
    snapshot = {
      checked_at: new Date().toISOString(),
      status: 'unsupported',
      note: `Usage quota lookup is not supported for ${provider}`,
    };
  } else {
    await store.useSecret(accountId, guard, async (secret) => {
      snapshot = await driver.fetchUsage({
        provider,
        account_id: accountId,
        access_token: secret.access_token,
      });
    });
  }

  if (snapshot) {
    await store.updateUsage(accountId, snapshot);
  }
  return (await store.getWithStatus(accountId))!;
}

export async function updateAccount(input: {
  accountId: string;
  label?: string | null | undefined;
  baseUrl?: string | null | undefined;
  apiFormat?: ApiWireFormat | null | undefined;
  defaultModel?: string | null | undefined;
  models?: readonly string[] | null | undefined;
  notes?: string | null | undefined;
  websiteUrl?: string | null | undefined;
  apiKey?: string | undefined;
  token?: string | undefined;
  store?: AccountStore | undefined;
  driver?: OAuthDriver | undefined;
  guard?: SecretGuard | undefined;
}): Promise<AccountSummary> {
  const accountId = validateAccountId(input.accountId);
  const store = input.store ?? new AccountStore();
  const driver = input.driver ?? createOAuthDriver();
  const guard = input.guard ?? new SecretGuard();

  const existing = await store.get(accountId);
  if (!existing) {
    throw new QuizsError('CREDENTIAL_MISSING', `Account "${accountId}" not found`, 2);
  }
  const provider = assertAccountProvider(existing.provider);
  const descriptor = getAccountProvider(provider);

  const nextLabel =
    input.label === undefined
      ? existing.label
      : input.label === null || input.label.trim().length === 0
        ? undefined
        : input.label.trim();

  const nextBaseUrl =
    input.baseUrl === undefined
      ? existing.base_url
      : input.baseUrl === null || input.baseUrl.trim().length === 0
        ? undefined
        : normalizeProviderBaseUrl(input.baseUrl);
  if (provider === 'custom-api' && !nextBaseUrl) {
    throw new QuizsError('USAGE', 'Custom API provider requires a valid base_url', 2);
  }

  const nextApiFormat =
    input.apiFormat === undefined
      ? existing.api_format
      : input.apiFormat === null || String(input.apiFormat).trim().length === 0
        ? undefined
        : normalizeApiWireFormat(String(input.apiFormat));

  const nextDefaultModel =
    input.defaultModel === undefined
      ? existing.default_model
      : input.defaultModel === null || input.defaultModel.trim().length === 0
        ? undefined
        : normalizeDefaultModel(input.defaultModel);

  const nextModels =
    input.models === undefined
      ? existing.models
      : input.models === null
        ? undefined
        : (() => {
            const list = normalizeAccountModels(input.models);
            return list.length > 0 ? list : undefined;
          })();

  const nextNotes =
    input.notes === undefined
      ? existing.notes
      : input.notes === null || input.notes.trim().length === 0
        ? undefined
        : normalizeAccountNotes(input.notes);

  const nextWebsiteUrl =
    input.websiteUrl === undefined
      ? existing.website_url
      : input.websiteUrl === null || input.websiteUrl.trim().length === 0
        ? undefined
        : normalizeWebsiteUrl(input.websiteUrl);

  let rotatedSecret: AccountSecretPayload | undefined;
  let updatedExpiresAt = existing.expires_at;
  const rawNewSecret =
    input.apiKey !== undefined && input.apiKey.trim().length > 0
      ? input.apiKey.trim()
      : input.token !== undefined && input.token.trim().length > 0
        ? input.token.trim()
        : undefined;

  if (rawNewSecret !== undefined) {
    guard.register(rawNewSecret);
    if (descriptor?.category === 'api_key' || existing.auth_mode === 'api_key') {
      const imported = await driver.importApiKey({
        provider,
        account_id: accountId,
        apiKey: rawNewSecret,
      });
      guard.register(imported.access_token);
      rotatedSecret = {
        access_token: imported.access_token,
        token_type: imported.token_type,
        api_key: imported.access_token,
      };
      updatedExpiresAt = undefined;
    } else {
      const imported = await driver.importSetupToken({
        provider,
        account_id: accountId,
        token: rawNewSecret,
      });
      guard.register(imported.access_token);
      rotatedSecret = {
        access_token: imported.access_token,
        token_type: imported.token_type,
        setup_token: imported.access_token,
        ...(imported.expires_at ? { expires_at: imported.expires_at } : {}),
      };
      updatedExpiresAt = imported.expires_at;
    }
  }

  const updatedRecord: AccountRecord = {
    account_id: existing.account_id,
    provider: existing.provider,
    auth_mode: existing.auth_mode,
    ...(nextLabel !== undefined ? { label: nextLabel } : {}),
    ...(existing.email !== undefined ? { email: existing.email } : {}),
    ...(existing.plan_tier !== undefined ? { plan_tier: existing.plan_tier } : {}),
    ...(existing.scopes !== undefined ? { scopes: existing.scopes } : {}),
    ...(nextBaseUrl !== undefined ? { base_url: nextBaseUrl } : {}),
    ...(nextApiFormat !== undefined ? { api_format: nextApiFormat } : {}),
    ...(nextDefaultModel !== undefined ? { default_model: nextDefaultModel } : {}),
    ...(nextModels !== undefined && nextModels.length > 0 ? { models: nextModels } : {}),
    ...(nextNotes !== undefined ? { notes: nextNotes } : {}),
    ...(nextWebsiteUrl !== undefined ? { website_url: nextWebsiteUrl } : {}),
    created_at: existing.created_at,
    updated_at: new Date().toISOString(),
    ...(updatedExpiresAt !== undefined ? { expires_at: updatedExpiresAt } : {}),
    ...(existing.last_usage !== undefined ? { last_usage: existing.last_usage } : {}),
  };

  await store.upsert(updatedRecord, rotatedSecret);
  return (await store.getWithStatus(accountId))!;
}

export async function logoutAccount(input: {
  accountId: string;
  store?: AccountStore | undefined;
}): Promise<{ account_id: string; removed_record: boolean; removed_secret: boolean }> {
  const accountId = validateAccountId(input.accountId);
  const store = input.store ?? new AccountStore();
  const result = await store.remove(accountId);
  return { account_id: accountId, ...result };
}
