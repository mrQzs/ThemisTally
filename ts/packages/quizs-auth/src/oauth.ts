import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { QuizsError } from '@themis/quizs-contracts';
import {
  SUBSCRIPTION_OAUTH_RISK_WARNING,
  getAccountProvider,
  isTier1AccountProvider,
  type AccountRecord,
  type Tier1AccountProviderId,
  type UsageSnapshot,
} from './account-registry.ts';
import {
  AccountStore,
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
  readonly provider: Tier1AccountProviderId;
  readonly account_id: string;
  readonly authorize_url: string;
  readonly redirect_uri: string;
  readonly state: string;
  readonly code_challenge: string;
  readonly code_verifier: string;
  waitForCallback(timeoutMs?: number): Promise<{ code: string; state: string }>;
  close(): Promise<void>;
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
}

export interface OAuthDriver {
  startPkceLoopback(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    no_browser?: boolean | undefined;
    port?: number | undefined;
  }): Promise<PkceLoopbackSession>;
  completePkceCode(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    code: string;
    code_verifier?: string | undefined;
    redirect_uri: string;
  }): Promise<OAuthTokenResult>;
  refreshToken(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    refresh_token: string;
  }): Promise<OAuthTokenResult>;
  fetchUsage(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    access_token: string;
  }): Promise<UsageSnapshot>;
  importSetupToken(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    token: string;
  }): Promise<OAuthTokenResult>;
}

interface ProviderOAuthConfig {
  readonly authorizeUrl: string;
  readonly tokenUrl: string;
  readonly usageUrl: string;
  readonly clientId: string;
  readonly scopes: readonly string[];
  readonly defaultPlanTier: string;
}

const PROVIDER_OAUTH_CONFIGS: Readonly<Record<Tier1AccountProviderId, ProviderOAuthConfig>> = {
  'claude-sub': {
    authorizeUrl: 'https://claude.ai/oauth/authorize',
    tokenUrl: 'https://console.anthropic.com/v1/oauth/token',
    usageUrl: 'https://api.anthropic.com/api/oauth/usage',
    clientId: '9d1c250a-e61b-44d9-88ed-5944d1962f5e',
    scopes: ['org:create_api_key', 'user:profile', 'user:inference'],
    defaultPlanTier: 'max',
  },
  'codex-sub': {
    authorizeUrl: 'https://auth.openai.com/oauth/authorize',
    tokenUrl: 'https://auth.openai.com/oauth/token',
    usageUrl: 'https://chatgpt.com/backend-api/wham/usage',
    clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
    scopes: ['openid', 'profile', 'email', 'offline_access'],
    defaultPlanTier: 'pro',
  },
};

export function computeCodeChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier, 'ascii').digest('base64url');
}

export function generatePkcePair(): PkcePair {
  const code_verifier = randomBytes(32).toString('base64url');
  const code_challenge = computeCodeChallenge(code_verifier);
  const state = randomBytes(16).toString('base64url');
  return { code_verifier, code_challenge, state };
}

function assertTier1Provider(provider: string): Tier1AccountProviderId {
  if (!isTier1AccountProvider(provider)) {
    throw new QuizsError(
      'UNSUPPORTED_PROVIDER',
      `Subscription OAuth supports only Tier 1 providers (claude-sub, codex-sub); got "${provider}"`,
      2,
    );
  }
  return provider;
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
  provider: Tier1AccountProviderId;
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
    provider: Tier1AccountProviderId;
    account_id: string;
    no_browser?: boolean | undefined;
    port?: number | undefined;
  }): Promise<PkceLoopbackSession> {
    const provider = assertTier1Provider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const pkce = generatePkcePair();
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
        url.searchParams.set('client_id', PROVIDER_OAUTH_CONFIGS[provider].clientId);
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
    provider: Tier1AccountProviderId;
    account_id: string;
    code: string;
    code_verifier?: string | undefined;
    redirect_uri: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertTier1Provider(input.provider);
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
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];
    return {
      access_token: `themis_stub_atok_${provider}_${accountId}_v1`,
      refresh_token: `themis_stub_rtok_${provider}_${accountId}_v1`,
      token_type: 'Bearer',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scopes: [...cfg.scopes],
      email: `${accountId}@stub.themis.local`,
      plan_tier: cfg.defaultPlanTier,
    };
  }

  async refreshToken(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    refresh_token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertTier1Provider(input.provider);
    const accountId = validateAccountId(input.account_id);
    validateSecret(input.refresh_token);
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];
    return {
      access_token: `themis_stub_atok_${provider}_${accountId}_refreshed`,
      refresh_token: input.refresh_token,
      token_type: 'Bearer',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scopes: [...cfg.scopes],
      email: `${accountId}@stub.themis.local`,
      plan_tier: cfg.defaultPlanTier,
    };
  }

  async fetchUsage(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    access_token: string;
  }): Promise<UsageSnapshot> {
    assertTier1Provider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.access_token);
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
    provider: Tier1AccountProviderId;
    account_id: string;
    token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertTier1Provider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.token);
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];
    const exp = parseJwtExpiry(input.token);
    return {
      access_token: input.token,
      token_type: 'Bearer',
      ...(exp ? { expires_at: exp } : {}),
      scopes: ['setup_token'],
      plan_tier: cfg.defaultPlanTier,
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
    provider: Tier1AccountProviderId;
    account_id: string;
    no_browser?: boolean | undefined;
    port?: number | undefined;
  }): Promise<PkceLoopbackSession> {
    const provider = assertTier1Provider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const pkce = generatePkcePair();
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];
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
    provider: Tier1AccountProviderId;
    account_id: string;
    code: string;
    code_verifier?: string | undefined;
    redirect_uri: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertTier1Provider(input.provider);
    const accountId = validateAccountId(input.account_id);
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];
    const key = `${provider}:${accountId}:${input.redirect_uri}`;
    const pending = this.#pending.get(key);

    const code = extractCodeFromInput(input.code, pending?.state);
    const codeVerifier = input.code_verifier ?? pending?.code_verifier;
    if (!codeVerifier) {
      throw new QuizsError('USAGE', 'PKCE code_verifier is required to exchange authorization code', 2);
    }
    this.#pending.delete(key);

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
        : new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            client_id: cfg.clientId,
            redirect_uri: input.redirect_uri,
            code_verifier: codeVerifier,
          }).toString();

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
    return {
      access_token: accessToken,
      ...(typeof json['refresh_token'] === 'string' && json['refresh_token'].length > 0
        ? { refresh_token: json['refresh_token'] }
        : {}),
      token_type: typeof json['token_type'] === 'string' ? json['token_type'] : 'Bearer',
      ...(expiresAt ? { expires_at: expiresAt } : {}),
      scopes:
        typeof json['scope'] === 'string'
          ? json['scope'].split(/\s+/).filter(Boolean)
          : [...cfg.scopes],
      plan_tier: cfg.defaultPlanTier,
    };
  }

  async refreshToken(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    refresh_token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertTier1Provider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.refresh_token);
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];

    const body =
      provider === 'claude-sub'
        ? JSON.stringify({
            grant_type: 'refresh_token',
            refresh_token: input.refresh_token,
            client_id: cfg.clientId,
          })
        : new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: input.refresh_token,
            client_id: cfg.clientId,
          }).toString();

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
    return {
      access_token: accessToken,
      refresh_token:
        typeof json['refresh_token'] === 'string' && json['refresh_token'].length > 0
          ? json['refresh_token']
          : input.refresh_token,
      token_type: typeof json['token_type'] === 'string' ? json['token_type'] : 'Bearer',
      ...(expiresAt ? { expires_at: expiresAt } : {}),
      plan_tier: cfg.defaultPlanTier,
    };
  }

  async fetchUsage(input: {
    provider: Tier1AccountProviderId;
    account_id: string;
    access_token: string;
  }): Promise<UsageSnapshot> {
    const provider = assertTier1Provider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.access_token);
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];
    const headers: Record<string, string> = {
      Authorization: `Bearer ${input.access_token}`,
      Accept: 'application/json',
      ...(provider === 'claude-sub' ? { 'anthropic-beta': 'oauth-2025-04-20' } : {}),
    };
    const nowIso = new Date().toISOString();
    const response = await fetchWithBackoff(
      cfg.usageUrl,
      { method: 'GET', headers },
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
    if (provider === 'claude-sub') {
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
    provider: Tier1AccountProviderId;
    account_id: string;
    token: string;
  }): Promise<OAuthTokenResult> {
    const provider = assertTier1Provider(input.provider);
    validateAccountId(input.account_id);
    validateSecret(input.token);
    const cfg = PROVIDER_OAUTH_CONFIGS[provider];
    const exp = parseJwtExpiry(input.token);
    return {
      access_token: input.token,
      token_type: 'Bearer',
      ...(exp ? { expires_at: exp } : {}),
      scopes: ['setup_token'],
      plan_tier: cfg.defaultPlanTier,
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
  mode?: 'pkce' | 'token' | undefined;
  token?: string | undefined;
  code?: string | undefined;
  label?: string | undefined;
  noBrowser?: boolean | undefined;
  port?: number | undefined;
  store?: AccountStore | undefined;
  driver?: OAuthDriver | undefined;
  guard?: SecretGuard | undefined;
  onAuthorizeUrl?: ((url: string) => void | Promise<void>) | undefined;
  onRiskWarning?: ((warning: string) => void | Promise<void>) | undefined;
}): Promise<AccountSummary> {
  const provider = assertTier1Provider(input.provider);
  const accountId = validateAccountId(input.accountId);
  const descriptor = getAccountProvider(provider);
  if (descriptor?.riskTier === 'subscription_oauth_unofficial' && input.onRiskWarning) {
    await input.onRiskWarning(descriptor.oauthRiskWarning ?? SUBSCRIPTION_OAUTH_RISK_WARNING);
  }
  const store = input.store ?? new AccountStore();
  const driver = input.driver ?? createOAuthDriver();
  const guard = input.guard ?? new SecretGuard();
  const mode = input.mode ?? (input.token ? 'token' : 'pkce');

  let tokenResult: OAuthTokenResult;
  if (mode === 'token') {
    if (!input.token) {
      throw new QuizsError('USAGE', 'Setup token mode requires a token value', 2);
    }
    guard.register(input.token);
    tokenResult = await driver.importSetupToken({
      provider,
      account_id: accountId,
      token: input.token,
    });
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

  const nowIso = new Date().toISOString();
  const existing = await store.get(accountId);
  const record: AccountRecord = {
    account_id: accountId,
    provider,
    auth_mode: mode === 'token' ? 'setup_token' : 'oauth_pkce',
    ...(input.label ?? tokenResult.label ?? existing?.label
      ? { label: input.label ?? tokenResult.label ?? existing?.label }
      : {}),
    ...(tokenResult.email ?? existing?.email ? { email: tokenResult.email ?? existing?.email } : {}),
    ...(tokenResult.plan_tier ?? existing?.plan_tier
      ? { plan_tier: tokenResult.plan_tier ?? existing?.plan_tier }
      : {}),
    ...(tokenResult.scopes ? { scopes: tokenResult.scopes } : {}),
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
  const provider = assertTier1Provider(existing.provider);

  let refreshed: OAuthTokenResult | undefined;
  let missingRefresh = false;
  await store.useSecret(accountId, guard, async (secret) => {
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
  const nextSecret: AccountSecretPayload = {
    access_token: refreshed.access_token,
    ...(refreshed.refresh_token ? { refresh_token: refreshed.refresh_token } : {}),
    token_type: refreshed.token_type,
    ...(refreshed.expires_at ? { expires_at: refreshed.expires_at } : {}),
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
  const provider = assertTier1Provider(existing.provider);

  let snapshot: UsageSnapshot | undefined;
  await store.useSecret(accountId, guard, async (secret) => {
    snapshot = await driver.fetchUsage({
      provider,
      account_id: accountId,
      access_token: secret.access_token,
    });
  });

  if (snapshot) {
    await store.updateUsage(accountId, snapshot);
  }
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
