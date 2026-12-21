import { randomBytes } from "node:crypto";
import { loads, type PyValue } from "@themis/base/pyjson";
import { allowId, redactSecrets } from "@themis/base/secrets";
import {
  getAccountProvider,
  isApiKeyAccountProvider,
  isApiWireFormat,
  isImplementedAccountProvider,
  isOAuthAccountProvider,
  listAccountProviders,
  listProviderPresets,
  resolveAccountProviderId,
  type AccountProviderId,
  type AccountRecord,
  type ApiWireFormat,
  type AuthMode,
} from "@themis/quizs-auth/account-registry";
import {
  AccountStore,
  normalizeAccountModels,
  normalizeAccountNotes,
  normalizeDefaultModel,
  normalizeProviderBaseUrl,
  normalizeWebsiteUrl,
  validateAccountId,
  type AccountSecretPayload,
  type AccountSummary,
} from "@themis/quizs-auth/accounts";
import {
  createOAuthDriver,
  fetchAccountUsage,
  isOAuthStubEnabled,
  loginAccount,
  logoutAccount,
  refreshAccount,
  updateAccount,
  type DeviceCodeSession,
  type OAuthDriver,
  type OAuthTokenResult,
  type PkceLoopbackSession,
} from "@themis/quizs-auth/oauth";
import { SecretGuard } from "@themis/quizs-auth/secrets";
import { probeProviderEndpoint } from "@themis/quizs-providers/subscription-routes";
import { errorResponse } from "./envelope.ts";
import type { RunKernel } from "./kernel.ts";
import { completedResponse } from "./kernelenvelope.ts";
import {
  ACCOUNT_PROVIDERS_ALLOW,
  ACCOUNT_TEST_ALLOW,
  ACCOUNTS_ALLOW,
  PKCE_LOGIN_ALLOW,
  allowAccountId,
} from "./redaction.ts";
import type { Route, RouteInput } from "./routes.ts";
import { executeConfirmedWrite, WRITE_TIMEOUT, type WriteRoutesState } from "./writeroutes.ts";

export const PKCE_SESSION_ID_RE = /^[A-Za-z0-9_-]{43}$/u;
export const PKCE_SESSION_TTL_MS = 180_000;
export const MAX_PKCE_SESSIONS = 16;

export type PkceSessionState = "pending" | "completed" | "failed" | "cancelled" | "expired";
export type PkceSessionFlow = "pkce" | "device_code";
export type EnrichedAccount = AccountSummary & { has_secret: boolean; has_refresh_token: boolean };

export interface PkceSessionRecord {
  readonly session_id: string;
  readonly flow: PkceSessionFlow;
  readonly provider: AccountProviderId;
  readonly account_id: string;
  readonly label?: string | undefined;
  readonly base_url?: string | undefined;
  readonly api_format?: ApiWireFormat | undefined;
  readonly default_model?: string | undefined;
  readonly models?: string[] | undefined;
  readonly notes?: string | undefined;
  readonly website_url?: string | undefined;
  readonly authorize_url: string;
  readonly redirect_uri: string | null;
  readonly driver: OAuthDriver;
  readonly loopback?: PkceLoopbackSession | undefined;
  readonly device?: DeviceCodeSession | undefined;
  readonly abortController?: AbortController | undefined;
  readonly created_ms: number;
  readonly expires_ms: number;
  state: PkceSessionState;
  account?: EnrichedAccount | undefined;
  error?: string | undefined;
  completing?: Promise<void> | undefined;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

function closeSessionResources(record: PkceSessionRecord): Promise<void> {
  if (record.abortController && !record.abortController.signal.aborted) {
    record.abortController.abort();
  }
  if (record.device) {
    try {
      record.device.cancel();
    } catch {
      // ignore cancel errors
    }
  }
  if (record.loopback) {
    return record.loopback.close().catch(() => undefined);
  }
  return Promise.resolve();
}

export interface PkceSessionTableOptions {
  readonly ttlMs?: number | undefined;
  readonly maxSessions?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export class PkceSessionTable {
  private readonly records = new Map<string, PkceSessionRecord>();
  readonly ttlMs: number;
  readonly maxSessions: number;
  private readonly now: () => number;

  constructor(options: PkceSessionTableOptions = {}) {
    this.ttlMs = options.ttlMs ?? PKCE_SESSION_TTL_MS;
    this.maxSessions = options.maxSessions ?? MAX_PKCE_SESSIONS;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.records.size;
  }

  active(): number {
    let count = 0;
    for (const record of this.records.values()) {
      if (record.state === "pending") count += 1;
    }
    return count;
  }

  private expireIfDue(record: PkceSessionRecord): void {
    if (record.state === "pending" && this.now() >= record.expires_ms) {
      record.state = "expired";
      record.error = "OAuth 授权等待超时，请重新发起登录";
      if (record.timer !== undefined) {
        clearTimeout(record.timer);
        record.timer = undefined;
      }
      void closeSessionResources(record);
    }
  }

  private makeRoom(): boolean {
    for (const record of this.records.values()) this.expireIfDue(record);
    if (this.records.size < this.maxSessions) return true;
    for (const [id, record] of this.records) {
      if (record.state !== "pending") {
        if (record.timer !== undefined) {
          clearTimeout(record.timer);
          record.timer = undefined;
        }
        this.records.delete(id);
        if (this.records.size < this.maxSessions) return true;
      }
    }
    return this.records.size < this.maxSessions;
  }

  hasCapacity(): boolean {
    return this.makeRoom();
  }

  register(
    input:
      | {
          flow?: "pkce" | undefined;
          provider: AccountProviderId;
          account_id: string;
          label?: string | undefined;
          base_url?: string | undefined;
          api_format?: ApiWireFormat | undefined;
          default_model?: string | undefined;
          models?: string[] | undefined;
          notes?: string | undefined;
          website_url?: string | undefined;
          driver: OAuthDriver;
          loopback: PkceLoopbackSession;
        }
      | {
          flow: "device_code";
          provider: AccountProviderId;
          account_id: string;
          label?: string | undefined;
          base_url?: string | undefined;
          api_format?: ApiWireFormat | undefined;
          default_model?: string | undefined;
          models?: string[] | undefined;
          notes?: string | undefined;
          website_url?: string | undefined;
          driver: OAuthDriver;
          device: DeviceCodeSession;
          abortController: AbortController;
        },
  ): PkceSessionRecord | null {
    if (!this.makeRoom()) return null;
    const nowMs = this.now();
    const session_id = randomBytes(32).toString("base64url");
    const effectiveTtlMs =
      input.flow === "device_code" && Number.isFinite(input.device.expires_in) && input.device.expires_in > 0
        ? Math.min(this.ttlMs, Math.round(input.device.expires_in * 1000))
        : this.ttlMs;
    const record: PkceSessionRecord =
      input.flow === "device_code"
        ? {
            session_id,
            flow: "device_code",
            provider: input.provider,
            account_id: input.account_id,
            label: input.label,
            base_url: input.base_url,
            api_format: input.api_format,
            default_model: input.default_model,
            models: input.models,
            notes: input.notes,
            website_url: input.website_url,
            authorize_url: input.device.verification_uri_complete ?? input.device.verification_uri,
            redirect_uri: null,
            driver: input.driver,
            device: input.device,
            abortController: input.abortController,
            created_ms: nowMs,
            expires_ms: nowMs + effectiveTtlMs,
            state: "pending",
          }
        : {
            session_id,
            flow: "pkce",
            provider: input.provider,
            account_id: input.account_id,
            label: input.label,
            base_url: input.base_url,
            api_format: input.api_format,
            default_model: input.default_model,
            models: input.models,
            notes: input.notes,
            website_url: input.website_url,
            authorize_url: input.loopback.authorize_url,
            redirect_uri: input.loopback.redirect_uri,
            driver: input.driver,
            loopback: input.loopback,
            created_ms: nowMs,
            expires_ms: nowMs + effectiveTtlMs,
            state: "pending",
          };
    const timer = setTimeout(() => {
      if (record.state === "pending") {
        record.state = "expired";
        record.error = "OAuth 授权等待超时，请重新发起登录";
        record.timer = undefined;
        void closeSessionResources(record);
      }
    }, effectiveTtlMs);
    timer.unref();
    record.timer = timer;
    this.records.set(session_id, record);
    return record;
  }

  get(id: string): PkceSessionRecord | null {
    if (!PKCE_SESSION_ID_RE.test(id)) return null;
    const record = this.records.get(id);
    if (record === undefined) return null;
    this.expireIfDue(record);
    return record;
  }

  async closeAll(): Promise<void> {
    const closing: Promise<void>[] = [];
    for (const record of this.records.values()) {
      if (record.timer !== undefined) {
        clearTimeout(record.timer);
        record.timer = undefined;
      }
      if (record.state === "pending") {
        record.state = "cancelled";
        record.error = "服务正在关闭";
      }
      closing.push(closeSessionResources(record));
    }
    await Promise.all(closing);
    this.records.clear();
  }
}

export interface AccountRoutesState {
  readonly configHome: string;
  readonly runner: RunKernel;
  readonly writeState?: WriteRoutesState | undefined;
  readonly pkceSessions?: PkceSessionTable | undefined;
  readonly writeTimeout?: number | undefined;
}

export const ACCOUNT_KERNEL_ROUTE_NAMES = [
  "api.accounts.bind_profile",
  "api.accounts.login",
  "api.accounts.login.start",
  "api.accounts.login.complete",
  "api.accounts.update",
  "api.accounts.test",
] as const;

function exact(path: string): RegExp {
  return new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}$`);
}

function toPyValue(value: unknown): PyValue {
  return loads(JSON.stringify(value));
}

let accountQueue: Promise<void> = Promise.resolve();

async function withAccountLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = accountQueue;
  let release!: () => void;
  accountQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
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

function safeErrorText(error: unknown, guard?: SecretGuard): string {
  const raw = error instanceof Error ? error.message : String(error);
  const redacted = redactSecrets(raw);
  if (guard) {
    try {
      guard.assertSafe(redacted);
    } catch {
      return "操作失败（详情已脱敏）";
    }
  }
  return redacted;
}

function failureResponse(argv: readonly string[], startedMs: number, error: unknown, guard?: SecretGuard): Response {
  return completedResponse({
    argv,
    exitCode: 2,
    wallSeconds: Math.max(0, (Date.now() - startedMs) / 1000),
    stdout: "",
    stderr: `ERROR: ${safeErrorText(error, guard)}`,
    json: false,
    synthetic: null,
  });
}

export function extractCodeFromInput(rawCode: string, expectedState?: string): string {
  const trimmed = rawCode.trim();
  if (!trimmed) {
    throw new Error("授权码不能为空");
  }
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error("回调链接格式不正确");
    }
    const err = parsed.searchParams.get("error");
    if (err) {
      throw new Error(`OAuth 授权失败：${err}`);
    }
    const cbState = parsed.searchParams.get("state");
    if (expectedState && cbState !== expectedState) {
      throw new Error("OAuth 回调 state 校验失败");
    }
    const code = parsed.searchParams.get("code")?.trim();
    if (!code) {
      throw new Error("回调链接中缺少 code 参数");
    }
    return code;
  }
  const hashIdx = trimmed.indexOf("#");
  if (hashIdx >= 0) {
    const code = trimmed.slice(0, hashIdx).trim();
    const hashState = trimmed.slice(hashIdx + 1).trim();
    if (expectedState && hashState && hashState !== expectedState) {
      throw new Error("OAuth 回调 state 校验失败");
    }
    if (!code) {
      throw new Error("授权码不能为空");
    }
    return code;
  }
  if (!trimmed) {
    throw new Error("授权码不能为空");
  }
  return trimmed;
}

async function enrichAccount(
  store: AccountStore,
  summary: AccountSummary,
): Promise<EnrichedAccount> {
  const hasSecret = await store.hasSecret(summary.account_id);
  let hasRefreshToken = false;
  if (hasSecret) {
    try {
      await store.useSecret(summary.account_id, new SecretGuard(), (secret) => {
        hasRefreshToken = typeof secret.refresh_token === "string" && secret.refresh_token.length > 0;
      });
    } catch {
      hasRefreshToken = false;
    }
  }
  return {
    ...summary,
    has_secret: hasSecret,
    has_refresh_token: hasRefreshToken,
  };
}

async function persistOAuthResult(
  makeStore: () => AccountStore,
  input: {
    provider: AccountProviderId;
    accountId: string;
    authMode?: AuthMode | undefined;
    label?: string | undefined;
    baseUrl?: string | undefined;
    apiFormat?: ApiWireFormat | undefined;
    defaultModel?: string | undefined;
    models?: readonly string[] | undefined;
    notes?: string | undefined;
    websiteUrl?: string | undefined;
    tokenResult: OAuthTokenResult;
    guard: SecretGuard;
  },
): Promise<EnrichedAccount> {
  const {
    provider,
    accountId,
    authMode = "oauth_pkce",
    label,
    baseUrl,
    apiFormat,
    defaultModel,
    models,
    notes,
    websiteUrl,
    tokenResult,
    guard,
  } = input;
  guard.register(tokenResult.access_token);
  if (tokenResult.refresh_token) guard.register(tokenResult.refresh_token);

  return await withAccountLock(async () => {
    const store = makeStore();
    const nowIso = new Date().toISOString();
    const existing = await store.get(accountId);
    const resolvedBaseUrl = baseUrl ?? existing?.base_url;
    const resolvedApiFormat = apiFormat ?? existing?.api_format;
    const resolvedDefaultModel = defaultModel ?? existing?.default_model;
    const resolvedModels =
      models !== undefined
        ? (() => {
            const list = normalizeAccountModels(models);
            return list.length > 0 ? list : undefined;
          })()
        : existing?.models;
    const resolvedNotes = notes ?? existing?.notes;
    const resolvedWebsiteUrl = websiteUrl ?? existing?.website_url;
    const record: AccountRecord = {
      account_id: accountId,
      provider,
      auth_mode: authMode,
      ...(label ?? tokenResult.label ?? existing?.label
        ? { label: label ?? tokenResult.label ?? existing?.label }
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
      ...(tokenResult.resource_url ? { resource_url: tokenResult.resource_url } : {}),
    };
    await store.upsert(record, secretPayload);
    const summary = await store.getWithStatus(accountId);
    return enrichAccount(store, summary!);
  });
}

function sessionStatusPayload(record: PkceSessionRecord): Record<string, unknown> {
  return {
    session_id: record.session_id,
    flow: record.flow,
    state: record.state,
    authorize_url: record.authorize_url,
    redirect_uri: record.redirect_uri,
    ...(record.flow === "device_code" && record.device !== undefined
      ? {
          user_code: record.device.user_code,
          verification_uri: record.device.verification_uri,
          verification_uri_complete: record.device.verification_uri_complete ?? null,
          interval: record.device.interval,
          expires_in: record.device.expires_in,
        }
      : {}),
    provider: record.provider,
    account_id: record.account_id,
    ...(record.account !== undefined ? { account: record.account } : {}),
    ...(record.error !== undefined ? { error: record.error } : {}),
  };
}

export function accountRoutes(state: AccountRoutesState): readonly Route[] {
  const makeStore = (): AccountStore => new AccountStore({ configHome: state.configHome });
  const pkceSessions = state.pkceSessions ?? new PkceSessionTable();
  const writeTimeout = state.writeTimeout ?? WRITE_TIMEOUT;

  const finalizePkceSession = (record: PkceSessionRecord, code: string): Promise<void> => {
    if (record.completing !== undefined) return record.completing;
    const task = (async () => {
      if (record.state !== "pending") return;
      const loopback = record.loopback;
      if (!loopback || record.redirect_uri === null) return;
      const guard = new SecretGuard();
      try {
        guard.register(loopback.code_verifier);
      } catch {
        // ignore short verifier in tests
      }
      try {
        const tokenResult = await record.driver.completePkceCode({
          provider: record.provider,
          account_id: record.account_id,
          code,
          code_verifier: loopback.code_verifier,
          redirect_uri: record.redirect_uri,
        });
        const account = await persistOAuthResult(makeStore, {
          provider: record.provider,
          accountId: record.account_id,
          authMode: "oauth_pkce",
          label: record.label,
          baseUrl: record.base_url,
          apiFormat: record.api_format,
          defaultModel: record.default_model,
          models: record.models,
          notes: record.notes,
          websiteUrl: record.website_url,
          tokenResult,
          guard,
        });
        if (record.timer !== undefined) {
          clearTimeout(record.timer);
          record.timer = undefined;
        }
        await loopback.close().catch(() => undefined);
        if (record.state === "pending") {
          record.state = "completed";
          record.account = account;
          record.error = undefined;
        }
      } catch (error) {
        if (record.timer !== undefined) {
          clearTimeout(record.timer);
          record.timer = undefined;
        }
        await loopback.close().catch(() => undefined);
        if (record.state === "pending") {
          record.state = "failed";
          record.error = safeErrorText(error, guard);
        }
      }
    })();
    record.completing = task;
    return task;
  };

  return [
    {
      name: "api.accounts.providers",
      method: "GET",
      pattern: exact("/api/v1/accounts/providers"),
      handle: async () => {
        const started = Date.now();
        const providers = listAccountProviders();
        const presets = listProviderPresets();
        const payload = toPyValue({
          providers,
          presets,
          stub_enabled: isOAuthStubEnabled(),
        });
        return completedResponse({
          argv: ["auth", "providers", "--json"],
          exitCode: 0,
          wallSeconds: Math.max(0, (Date.now() - started) / 1000),
          stdout: "",
          stderr: "",
          json: false,
          synthetic: payload,
          allow: ACCOUNT_PROVIDERS_ALLOW,
        });
      },
    },
    {
      name: "api.accounts.list",
      method: "GET",
      pattern: exact("/api/v1/accounts"),
      handle: async () => {
        const started = Date.now();
        const accounts = await withAccountLock(async () => {
          const store = makeStore();
          const list = await store.list({ checkSecrets: true });
          return Promise.all(list.map((acct) => enrichAccount(store, acct)));
        });
        const payload = toPyValue({
          config_home: state.configHome,
          accounts,
        });
        return completedResponse({
          argv: ["auth", "list", "--json"],
          exitCode: 0,
          wallSeconds: Math.max(0, (Date.now() - started) / 1000),
          stdout: "",
          stderr: "",
          json: false,
          synthetic: payload,
          allow: ACCOUNTS_ALLOW,
        });
      },
    },
    {
      name: "api.accounts.login.start",
      method: "POST",
      pattern: exact("/api/v1/accounts/login/start"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        const rawProvider = body["provider"];
        const rawAccountId = body["account_id"];
        const modeRaw = body["mode"];
        const labelRaw = body["label"];
        const baseUrlRaw = body["base_url"];
        const apiFormatRaw = body["api_format"];
        const defaultModelRaw = body["default_model"];
        const modelsRaw = body["models"];
        const notesRaw = body["notes"];
        const websiteUrlRaw = body["website_url"];
        const noBrowserRaw = body["no_browser"];
        if (typeof rawProvider !== "string" || !allowAccountId(rawProvider)) {
          return errorResponse(400, "provider 参数不合格或不支持 OAuth 登录");
        }
        const provider = resolveAccountProviderId(rawProvider);
        if (provider === null || !isImplementedAccountProvider(provider)) {
          return errorResponse(400, "provider 参数不合格或不支持 OAuth 登录");
        }
        if (isApiKeyAccountProvider(provider) || !isOAuthAccountProvider(provider)) {
          return errorResponse(400, "该提供方仅支持 API Key，请直接提交 API Key");
        }
        let accountId: string;
        try {
          if (typeof rawAccountId !== "string") return errorResponse(400, "account_id 参数不合格");
          accountId = validateAccountId(rawAccountId);
        } catch {
          return errorResponse(400, "account_id 参数不合格");
        }
        if (modeRaw !== undefined && modeRaw !== "pkce" && modeRaw !== "device_code") {
          return errorResponse(400, "mode 只接受 pkce 或 device_code");
        }
        if (labelRaw !== undefined && typeof labelRaw !== "string") {
          return errorResponse(400, "label 必须是字符串");
        }
        if (baseUrlRaw !== undefined && baseUrlRaw !== null && typeof baseUrlRaw !== "string") {
          return errorResponse(400, "base_url 必须是字符串");
        }
        if (apiFormatRaw !== undefined && apiFormatRaw !== null && typeof apiFormatRaw !== "string") {
          return errorResponse(400, "api_format 必须是字符串");
        }
        if (defaultModelRaw !== undefined && defaultModelRaw !== null && typeof defaultModelRaw !== "string") {
          return errorResponse(400, "default_model 必须是字符串");
        }
        if (modelsRaw !== undefined && modelsRaw !== null && (!Array.isArray(modelsRaw) || modelsRaw.some((m) => typeof m !== "string"))) {
          return errorResponse(400, "models 必须是字符串数组");
        }
        if (notesRaw !== undefined && notesRaw !== null && typeof notesRaw !== "string") {
          return errorResponse(400, "notes 必须是字符串");
        }
        if (websiteUrlRaw !== undefined && websiteUrlRaw !== null && typeof websiteUrlRaw !== "string") {
          return errorResponse(400, "website_url 必须是字符串");
        }
        if (noBrowserRaw !== undefined && typeof noBrowserRaw !== "boolean") {
          return errorResponse(400, "no_browser 必须是布尔值");
        }
        let validatedBaseUrl: string | undefined;
        let validatedApiFormat: ApiWireFormat | undefined;
        let validatedDefaultModel: string | undefined;
        let validatedModels: string[] | undefined;
        let validatedNotes: string | undefined;
        let validatedWebsiteUrl: string | undefined;
        try {
          if (typeof baseUrlRaw === "string" && baseUrlRaw.trim().length > 0) {
            validatedBaseUrl = normalizeProviderBaseUrl(baseUrlRaw);
          }
          if (typeof apiFormatRaw === "string" && apiFormatRaw.trim().length > 0) {
            if (!isApiWireFormat(apiFormatRaw.trim())) {
              return errorResponse(400, "api_format 参数不合格");
            }
            validatedApiFormat = apiFormatRaw.trim() as ApiWireFormat;
          }
          if (typeof defaultModelRaw === "string" && defaultModelRaw.trim().length > 0) {
            validatedDefaultModel = normalizeDefaultModel(defaultModelRaw);
          }
          if (Array.isArray(modelsRaw)) {
            const list = normalizeAccountModels(modelsRaw as string[]);
            if (list.length > 0) validatedModels = list;
          }
          if (typeof notesRaw === "string" && notesRaw.trim().length > 0) {
            validatedNotes = normalizeAccountNotes(notesRaw);
          }
          if (typeof websiteUrlRaw === "string" && websiteUrlRaw.trim().length > 0) {
            validatedWebsiteUrl = normalizeWebsiteUrl(websiteUrlRaw);
          }
        } catch (err) {
          return errorResponse(400, safeErrorText(err));
        }
        const descriptor = getAccountProvider(provider);
        const resolvedFlow: PkceSessionFlow =
          modeRaw ?? (descriptor?.authModes[0] === "device_code" ? "device_code" : "pkce");
        const requiredAuthMode: AuthMode = resolvedFlow === "device_code" ? "device_code" : "oauth_pkce";
        if (!descriptor || !descriptor.authModes.includes(requiredAuthMode)) {
          return errorResponse(400, `提供方 ${provider} 不支持 ${resolvedFlow} 登录模式`);
        }
        if (!pkceSessions.hasCapacity()) {
          const response = errorResponse(503, "并发登录会话已达上限，请稍后再试");
          response.headers.set("retry-after", "2");
          return response;
        }
        const started = Date.now();
        const argv = [
          "auth",
          "login",
          `--provider=${provider}`,
          `--account=${accountId}`,
          resolvedFlow === "device_code" ? "--device-code-start" : "--pkce-start",
        ];
        const guard = new SecretGuard();
        const trimmedLabel = typeof labelRaw === "string" && labelRaw.trim().length > 0 ? labelRaw.trim() : undefined;
        try {
          const driver = createOAuthDriver();
          if (resolvedFlow === "device_code") {
            const device = await driver.startDeviceCode({
              provider,
              account_id: accountId,
            });
            try {
              guard.register(device.device_code);
              if (device.code_verifier) guard.register(device.code_verifier);
            } catch {
              // ignore
            }
            const abortController = new AbortController();
            const record = pkceSessions.register({
              flow: "device_code",
              provider,
              account_id: accountId,
              label: trimmedLabel,
              base_url: validatedBaseUrl,
              api_format: validatedApiFormat,
              default_model: validatedDefaultModel,
              models: validatedModels,
              notes: validatedNotes,
              website_url: validatedWebsiteUrl,
              driver,
              device,
              abortController,
            });
            if (record === null) {
              abortController.abort();
              device.cancel();
              const response = errorResponse(503, "并发登录会话已达上限，请稍后再试");
              response.headers.set("retry-after", "2");
              return response;
            }
            // Background device_code polling (operates outside withAccountLock; locking occurs only for store.upsert)
            void (async () => {
              const pollGuard = new SecretGuard();
              try {
                pollGuard.register(device.device_code);
                if (device.code_verifier) pollGuard.register(device.code_verifier);
              } catch {
                // ignore
              }
              try {
                const tokenResult = await device.pollForToken(abortController.signal);
                if (record.state !== "pending") return;
                const saved = await persistOAuthResult(makeStore, {
                  provider: record.provider,
                  accountId: record.account_id,
                  authMode: "device_code",
                  label: record.label,
                  baseUrl: record.base_url,
                  apiFormat: record.api_format,
                  defaultModel: record.default_model,
                  models: record.models,
                  notes: record.notes,
                  websiteUrl: record.website_url,
                  tokenResult,
                  guard: pollGuard,
                });
                if (record.timer !== undefined) {
                  clearTimeout(record.timer);
                  record.timer = undefined;
                }
                if (record.state === "pending") {
                  record.state = "completed";
                  record.account = saved;
                  record.error = undefined;
                }
              } catch (error) {
                if (record.timer !== undefined) {
                  clearTimeout(record.timer);
                  record.timer = undefined;
                }
                if (record.state !== "pending") return;
                const errClass =
                  typeof error === "object" && error !== null && "errorClass" in error
                    ? (error as { errorClass?: unknown }).errorClass
                    : undefined;
                const msg = error instanceof Error ? error.message : String(error);
                if (abortController.signal.aborted || errClass === "CANCELLED" || /cancel/i.test(msg)) {
                  record.state = "cancelled";
                  record.error = safeErrorText(error, pollGuard);
                } else if (errClass === "TIMEOUT" || /expired|timed out/i.test(msg)) {
                  record.state = "expired";
                  record.error = safeErrorText(error, pollGuard);
                } else {
                  record.state = "failed";
                  record.error = safeErrorText(error, pollGuard);
                }
              }
            })();
            const payload = toPyValue({
              session_id: record.session_id,
              flow: record.flow,
              authorize_url: record.authorize_url,
              redirect_uri: null,
              verification_uri: device.verification_uri,
              verification_uri_complete: device.verification_uri_complete ?? null,
              user_code: device.user_code,
              interval: device.interval,
              expires_in: device.expires_in,
              provider: record.provider,
              account_id: record.account_id,
              state: record.state,
            });
            guard.assertSafe(payload);
            return completedResponse({
              argv,
              exitCode: 0,
              wallSeconds: Math.max(0, (Date.now() - started) / 1000),
              stdout: "",
              stderr: "",
              json: false,
              synthetic: payload,
              allow: PKCE_LOGIN_ALLOW,
            });
          }

          const loopback = await driver.startPkceLoopback({
            provider,
            account_id: accountId,
            ...(noBrowserRaw !== undefined ? { no_browser: noBrowserRaw } : {}),
          });
          try {
            guard.register(loopback.code_verifier);
          } catch {
            // ignore
          }
          const record = pkceSessions.register({
            flow: "pkce",
            provider,
            account_id: accountId,
            label: trimmedLabel,
            base_url: validatedBaseUrl,
            api_format: validatedApiFormat,
            default_model: validatedDefaultModel,
            models: validatedModels,
            notes: validatedNotes,
            website_url: validatedWebsiteUrl,
            driver,
            loopback,
          });
          if (record === null) {
            await loopback.close().catch(() => undefined);
            const response = errorResponse(503, "并发登录会话已达上限，请稍后再试");
            response.headers.set("retry-after", "2");
            return response;
          }
          // Background loopback wait (operates outside withAccountLock; locking occurs only for store.upsert)
          void loopback.waitForCallback(pkceSessions.ttlMs).then(
            async (cb) => {
              if (record.state !== "pending") return;
              await finalizePkceSession(record, cb.code);
            },
            async (error) => {
              if (record.state !== "pending") return;
              if (record.timer !== undefined) {
                clearTimeout(record.timer);
                record.timer = undefined;
              }
              await loopback.close().catch(() => undefined);
              const isTimeout = error instanceof Error && /timed out/i.test(error.message);
              record.state = isTimeout ? "expired" : "failed";
              record.error = safeErrorText(error, guard);
            },
          );
          const payload = toPyValue({
            session_id: record.session_id,
            flow: record.flow,
            authorize_url: record.authorize_url,
            redirect_uri: record.redirect_uri,
            provider: record.provider,
            account_id: record.account_id,
            state: record.state,
          });
          guard.assertSafe(payload);
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: payload,
            allow: PKCE_LOGIN_ALLOW,
          });
        } catch (error) {
          return failureResponse(argv, started, error, guard);
        }
      },
    },
    {
      name: "api.accounts.login.status",
      method: "GET",
      pattern: /^\/api\/v1\/accounts\/login\/([^/]+)$/u,
      handle: async (_state, params) => {
        const started = Date.now();
        const id = params[0] ?? "";
        const record = pkceSessions.get(id);
        if (record === null) return errorResponse(404, "没有这个登录会话");
        const payload = toPyValue(sessionStatusPayload(record));
        return completedResponse({
          argv: ["auth", "login", "--session-status"],
          exitCode: 0,
          wallSeconds: Math.max(0, (Date.now() - started) / 1000),
          stdout: "",
          stderr: "",
          json: false,
          synthetic: payload,
          allow: PKCE_LOGIN_ALLOW,
        });
      },
    },
    {
      name: "api.accounts.login.complete",
      method: "POST",
      pattern: /^\/api\/v1\/accounts\/login\/([^/]+)\/complete$/u,
      handle: async (_state, params, input) => {
        const id = params[0] ?? "";
        const record = pkceSessions.get(id);
        if (record === null) return errorResponse(404, "没有这个登录会话");
        if (record.flow === "device_code") {
          return errorResponse(409, "设备码授权会自动轮询完成，无需手工提交回调码");
        }
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        const rawCode = body["code"];
        if (typeof rawCode !== "string" || rawCode.trim().length === 0) {
          return errorResponse(400, "code 参数不合格");
        }
        const started = Date.now();
        const argv = ["auth", "login", `--provider=${record.provider}`, `--account=${record.account_id}`, "--pkce-complete"];
        if (record.state === "completed") {
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: toPyValue(sessionStatusPayload(record)),
            allow: PKCE_LOGIN_ALLOW,
          });
        }
        if (record.state !== "pending") {
          return errorResponse(409, "登录会话已结束，请重新发起");
        }
        const loopback = record.loopback;
        if (!loopback) {
          return errorResponse(500, "PKCE 登录会话状态异常");
        }
        let code: string;
        try {
          code = extractCodeFromInput(rawCode, loopback.state);
        } catch (error) {
          return errorResponse(400, safeErrorText(error));
        }
        await finalizePkceSession(record, code);
        const finalState: PkceSessionState = (record as PkceSessionRecord).state;
        if (finalState === "completed") {
          const guard = new SecretGuard();
          try {
            guard.register(loopback.code_verifier);
          } catch {
            // ignore
          }
          const payload = toPyValue(sessionStatusPayload(record));
          guard.assertSafe(payload);
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: payload,
            allow: PKCE_LOGIN_ALLOW,
          });
        }
        return completedResponse({
          argv,
          exitCode: 2,
          wallSeconds: Math.max(0, (Date.now() - started) / 1000),
          stdout: "",
          stderr: `ERROR: ${record.error ?? "OAuth 登录失败"}`,
          json: false,
          synthetic: toPyValue(sessionStatusPayload(record)),
          allow: PKCE_LOGIN_ALLOW,
        });
      },
    },
    {
      name: "api.accounts.login.cancel",
      method: "POST",
      pattern: /^\/api\/v1\/accounts\/login\/([^/]+)\/cancel$/u,
      handle: async (_state, params) => {
        const started = Date.now();
        const id = params[0] ?? "";
        const record = pkceSessions.get(id);
        if (record === null) return errorResponse(404, "没有这个登录会话");
        if (record.state === "pending") {
          record.state = "cancelled";
          if (record.timer !== undefined) {
            clearTimeout(record.timer);
            record.timer = undefined;
          }
          await closeSessionResources(record);
        }
        return completedResponse({
          argv: ["auth", "login", record.flow === "device_code" ? "--device-code-cancel" : "--pkce-cancel"],
          exitCode: 0,
          wallSeconds: Math.max(0, (Date.now() - started) / 1000),
          stdout: "",
          stderr: "",
          json: false,
          synthetic: toPyValue(sessionStatusPayload(record)),
          allow: PKCE_LOGIN_ALLOW,
        });
      },
    },
    {
      name: "api.accounts.login",
      method: "POST",
      pattern: exact("/api/v1/accounts/login"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        const rawProvider = body["provider"];
        const rawAccountId = body["account_id"];
        const modeRaw = body["mode"];
        const tokenRaw = body["token"];
        const apiKeyRaw = body["api_key"];
        const codeRaw = body["code"];
        const labelRaw = body["label"];
        const baseUrlRaw = body["base_url"];
        const apiFormatRaw = body["api_format"];
        const defaultModelRaw = body["default_model"];
        const modelsRaw = body["models"];
        const notesRaw = body["notes"];
        const websiteUrlRaw = body["website_url"];
        const noBrowserRaw = body["no_browser"];
        if (typeof rawProvider !== "string" || !allowAccountId(rawProvider)) {
          return errorResponse(400, "provider 参数不合格");
        }
        const provider = resolveAccountProviderId(rawProvider);
        if (provider === null || !isImplementedAccountProvider(provider)) {
          return errorResponse(400, "provider 参数不合格或暂不支持");
        }
        let accountId: string;
        try {
          if (typeof rawAccountId !== "string") return errorResponse(400, "account_id 参数不合格");
          accountId = validateAccountId(rawAccountId);
        } catch {
          return errorResponse(400, "account_id 参数不合格");
        }
        if (
          modeRaw !== undefined &&
          modeRaw !== "pkce" &&
          modeRaw !== "device_code" &&
          modeRaw !== "token" &&
          modeRaw !== "api_key"
        ) {
          return errorResponse(400, "mode 只接受 pkce、device_code、token 或 api_key");
        }
        if (tokenRaw !== undefined && typeof tokenRaw !== "string") {
          return errorResponse(400, "token 必须是字符串");
        }
        if (apiKeyRaw !== undefined && typeof apiKeyRaw !== "string") {
          return errorResponse(400, "api_key 必须是字符串");
        }
        if (codeRaw !== undefined && typeof codeRaw !== "string") {
          return errorResponse(400, "code 必须是字符串");
        }
        if (labelRaw !== undefined && typeof labelRaw !== "string") {
          return errorResponse(400, "label 必须是字符串");
        }
        if (baseUrlRaw !== undefined && baseUrlRaw !== null && typeof baseUrlRaw !== "string") {
          return errorResponse(400, "base_url 必须是字符串");
        }
        if (apiFormatRaw !== undefined && apiFormatRaw !== null && typeof apiFormatRaw !== "string") {
          return errorResponse(400, "api_format 必须是字符串");
        }
        if (defaultModelRaw !== undefined && defaultModelRaw !== null && typeof defaultModelRaw !== "string") {
          return errorResponse(400, "default_model 必须是字符串");
        }
        if (modelsRaw !== undefined && modelsRaw !== null && (!Array.isArray(modelsRaw) || modelsRaw.some((m) => typeof m !== "string"))) {
          return errorResponse(400, "models 必须是字符串数组");
        }
        if (notesRaw !== undefined && notesRaw !== null && typeof notesRaw !== "string") {
          return errorResponse(400, "notes 必须是字符串");
        }
        if (websiteUrlRaw !== undefined && websiteUrlRaw !== null && typeof websiteUrlRaw !== "string") {
          return errorResponse(400, "website_url 必须是字符串");
        }
        if (noBrowserRaw !== undefined && typeof noBrowserRaw !== "boolean") {
          return errorResponse(400, "no_browser 必须是布尔值");
        }
        let validatedApiFormat: ApiWireFormat | undefined;
        let validatedModels: string[] | undefined;
        if (typeof apiFormatRaw === "string" && apiFormatRaw.trim().length > 0) {
          if (!isApiWireFormat(apiFormatRaw.trim())) {
            return errorResponse(400, "api_format 参数不合格");
          }
          validatedApiFormat = apiFormatRaw.trim() as ApiWireFormat;
        }
        if (Array.isArray(modelsRaw)) {
          try {
            const list = normalizeAccountModels(modelsRaw as string[]);
            if (list.length > 0) validatedModels = list;
          } catch (err) {
            return errorResponse(400, safeErrorText(err));
          }
        }
        const descriptor = getAccountProvider(provider);
        const isApiKeyProvider = isApiKeyAccountProvider(provider);
        let effectiveMode: "pkce" | "device_code" | "token" | "api_key";
        if (modeRaw !== undefined) {
          effectiveMode = modeRaw;
        } else if (isApiKeyProvider) {
          effectiveMode = "api_key";
        } else if (typeof tokenRaw === "string" && tokenRaw.length > 0) {
          effectiveMode = "token";
        } else if (descriptor?.authModes[0] === "device_code") {
          effectiveMode = "device_code";
        } else {
          effectiveMode = "pkce";
        }
        if (isApiKeyProvider) {
          if (effectiveMode === "pkce" || effectiveMode === "device_code") {
            return errorResponse(400, "该提供方仅支持 API Key，请直接提交 API Key");
          }
          effectiveMode = "api_key";
        } else {
          if (effectiveMode === "api_key") {
            return errorResponse(400, "该订阅提供方不支持 API Key 模式，请使用 OAuth 或 Setup Token");
          }
          if (effectiveMode === "device_code" && !descriptor?.authModes.includes("device_code")) {
            return errorResponse(400, `提供方 ${provider} 不支持 device_code 登录模式`);
          }
        }
        const started = Date.now();
        const guard = new SecretGuard();
        const registerSecret = (value: unknown): void => {
          if (typeof value === "string" && value.length > 0) {
            try {
              guard.register(value);
            } catch {
              // validateSecret inside loginAccount will return structured error
            }
          }
        };
        registerSecret(tokenRaw);
        registerSecret(apiKeyRaw);
        if (
          (effectiveMode === "pkce" || effectiveMode === "device_code") &&
          !codeRaw &&
          !isOAuthStubEnabled()
        ) {
          return errorResponse(409, "交互式 OAuth 登录请使用非阻塞两阶段端点 /api/v1/accounts/login/start");
        }
        const rawApiKey = effectiveMode === "api_key" ? (apiKeyRaw ?? tokenRaw) : undefined;
        const argv = ["auth", "login", `--provider=${provider}`, `--account=${accountId}`, "--json"];
        try {
          const runLogin = async (): Promise<EnrichedAccount> => {
            const store = makeStore();
            const summary = await loginAccount({
              provider,
              accountId,
              mode: effectiveMode,
              ...(effectiveMode === "api_key" && rawApiKey !== undefined ? { apiKey: rawApiKey } : {}),
              ...(effectiveMode === "token" && tokenRaw !== undefined ? { token: tokenRaw } : {}),
              ...(codeRaw !== undefined ? { code: codeRaw } : {}),
              ...(labelRaw !== undefined && labelRaw.trim().length > 0 ? { label: labelRaw.trim() } : {}),
              ...(typeof baseUrlRaw === "string" && baseUrlRaw.trim().length > 0 ? { baseUrl: baseUrlRaw.trim() } : {}),
              ...(validatedApiFormat !== undefined ? { apiFormat: validatedApiFormat } : {}),
              ...(typeof defaultModelRaw === "string" && defaultModelRaw.trim().length > 0
                ? { defaultModel: defaultModelRaw.trim() }
                : {}),
              ...(validatedModels !== undefined ? { models: validatedModels } : {}),
              ...(typeof notesRaw === "string" && notesRaw.trim().length > 0 ? { notes: notesRaw.trim() } : {}),
              ...(typeof websiteUrlRaw === "string" && websiteUrlRaw.trim().length > 0
                ? { websiteUrl: websiteUrlRaw.trim() }
                : {}),
              ...(noBrowserRaw !== undefined ? { noBrowser: noBrowserRaw } : {}),
              store,
              guard,
            });
            return enrichAccount(store, summary);
          };
          const account =
            effectiveMode === "api_key" || effectiveMode === "token"
              ? await withAccountLock(runLogin)
              : await runLogin();
          const payload = toPyValue({ account });
          guard.assertSafe(payload);
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: payload,
            allow: ACCOUNTS_ALLOW,
          });
        } catch (error) {
          return failureResponse(argv, started, error, guard);
        }
      },
    },
    {
      name: "api.accounts.update",
      method: "POST",
      pattern: exact("/api/v1/accounts/update"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        let accountId: string;
        try {
          if (typeof body["account_id"] !== "string") return errorResponse(400, "account_id 参数不合格");
          accountId = validateAccountId(body["account_id"]);
        } catch {
          return errorResponse(400, "account_id 参数不合格");
        }
        const labelRaw = body["label"];
        const baseUrlRaw = body["base_url"];
        const apiFormatRaw = body["api_format"];
        const defaultModelRaw = body["default_model"];
        const modelsRaw = body["models"];
        const notesRaw = body["notes"];
        const websiteUrlRaw = body["website_url"];
        const apiKeyRaw = body["api_key"];
        const tokenRaw = body["token"];
        if (labelRaw !== undefined && labelRaw !== null && typeof labelRaw !== "string") {
          return errorResponse(400, "label 必须是字符串或 null");
        }
        if (baseUrlRaw !== undefined && baseUrlRaw !== null && typeof baseUrlRaw !== "string") {
          return errorResponse(400, "base_url 必须是字符串或 null");
        }
        if (apiFormatRaw !== undefined && apiFormatRaw !== null && typeof apiFormatRaw !== "string") {
          return errorResponse(400, "api_format 必须是字符串或 null");
        }
        if (defaultModelRaw !== undefined && defaultModelRaw !== null && typeof defaultModelRaw !== "string") {
          return errorResponse(400, "default_model 必须是字符串或 null");
        }
        if (modelsRaw !== undefined && modelsRaw !== null && (!Array.isArray(modelsRaw) || modelsRaw.some((m) => typeof m !== "string"))) {
          return errorResponse(400, "models 必须是字符串数组或 null");
        }
        if (notesRaw !== undefined && notesRaw !== null && typeof notesRaw !== "string") {
          return errorResponse(400, "notes 必须是字符串或 null");
        }
        if (websiteUrlRaw !== undefined && websiteUrlRaw !== null && typeof websiteUrlRaw !== "string") {
          return errorResponse(400, "website_url 必须是字符串或 null");
        }
        if (apiKeyRaw !== undefined && typeof apiKeyRaw !== "string") {
          return errorResponse(400, "api_key 必须是字符串");
        }
        if (tokenRaw !== undefined && typeof tokenRaw !== "string") {
          return errorResponse(400, "token 必须是字符串");
        }
        let validatedApiFormat: ApiWireFormat | null | undefined;
        let validatedUpdateModels: string[] | null | undefined;
        if (apiFormatRaw === null || apiFormatRaw === "") {
          validatedApiFormat = null;
        } else if (typeof apiFormatRaw === "string") {
          const trimmed = apiFormatRaw.trim();
          if (!isApiWireFormat(trimmed)) {
            return errorResponse(400, "api_format 参数不合格");
          }
          validatedApiFormat = trimmed;
        }
        if (modelsRaw === null) {
          validatedUpdateModels = null;
        } else if (Array.isArray(modelsRaw)) {
          try {
            validatedUpdateModels = normalizeAccountModels(modelsRaw as string[]);
          } catch (err) {
            return errorResponse(400, safeErrorText(err));
          }
        }
        const started = Date.now();
        const guard = new SecretGuard();
        for (const secretVal of [apiKeyRaw, tokenRaw]) {
          if (typeof secretVal === "string" && secretVal.trim().length > 0) {
            try {
              guard.register(secretVal.trim());
            } catch {
              // handled by updateAccount validation
            }
          }
        }
        const argv = ["auth", "update", `--account=${accountId}`, "--json"];
        try {
          const account = await withAccountLock(async () => {
            const store = makeStore();
            const summary = await updateAccount({
              accountId,
              ...(labelRaw !== undefined ? { label: labelRaw } : {}),
              ...(baseUrlRaw !== undefined ? { baseUrl: baseUrlRaw } : {}),
              ...(validatedApiFormat !== undefined ? { apiFormat: validatedApiFormat } : {}),
              ...(defaultModelRaw !== undefined ? { defaultModel: defaultModelRaw } : {}),
              ...(validatedUpdateModels !== undefined ? { models: validatedUpdateModels } : {}),
              ...(notesRaw !== undefined ? { notes: notesRaw } : {}),
              ...(websiteUrlRaw !== undefined ? { websiteUrl: websiteUrlRaw } : {}),
              ...(typeof apiKeyRaw === "string" && apiKeyRaw.trim().length > 0 ? { apiKey: apiKeyRaw.trim() } : {}),
              ...(typeof tokenRaw === "string" && tokenRaw.trim().length > 0 ? { token: tokenRaw.trim() } : {}),
              store,
              guard,
            });
            return enrichAccount(store, summary);
          });
          const payload = toPyValue({ account });
          guard.assertSafe(payload);
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: payload,
            allow: ACCOUNTS_ALLOW,
          });
        } catch (error) {
          return failureResponse(argv, started, error, guard);
        }
      },
    },
    {
      name: "api.accounts.test",
      method: "POST",
      pattern: exact("/api/v1/accounts/test"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        const rawAccountId = body["account_id"];
        const rawProvider = body["provider"];
        const baseUrlRaw = body["base_url"];
        const apiFormatRaw = body["api_format"];
        const apiKeyRaw = body["api_key"];
        const tokenRaw = body["token"];
        const modelRaw = body["model"];
        const fetchModelsRaw = body["fetch_models"];

        let accountId: string | undefined;
        if (rawAccountId !== undefined && rawAccountId !== null && rawAccountId !== "") {
          if (typeof rawAccountId !== "string") return errorResponse(400, "account_id 参数不合格");
          try {
            accountId = validateAccountId(rawAccountId);
          } catch {
            return errorResponse(400, "account_id 参数不合格");
          }
        }
        let provider: AccountProviderId | undefined;
        if (rawProvider !== undefined && rawProvider !== null && rawProvider !== "") {
          if (typeof rawProvider !== "string" || !allowAccountId(rawProvider)) {
            return errorResponse(400, "provider 参数不合格");
          }
          const resolved = resolveAccountProviderId(rawProvider);
          if (resolved === null || !isImplementedAccountProvider(resolved)) {
            return errorResponse(400, "provider 参数不合格或暂不支持");
          }
          provider = resolved;
        }
        if (!accountId && !provider) {
          return errorResponse(400, "测试连接需要提供 account_id 或 provider");
        }
        if (baseUrlRaw !== undefined && baseUrlRaw !== null && typeof baseUrlRaw !== "string") {
          return errorResponse(400, "base_url 必须是字符串");
        }
        if (apiFormatRaw !== undefined && apiFormatRaw !== null && typeof apiFormatRaw !== "string") {
          return errorResponse(400, "api_format 必须是字符串");
        }
        if (apiKeyRaw !== undefined && apiKeyRaw !== null && typeof apiKeyRaw !== "string") {
          return errorResponse(400, "api_key 必须是字符串");
        }
        if (tokenRaw !== undefined && tokenRaw !== null && typeof tokenRaw !== "string") {
          return errorResponse(400, "token 必须是字符串");
        }
        if (modelRaw !== undefined && modelRaw !== null && typeof modelRaw !== "string") {
          return errorResponse(400, "model 必须是字符串");
        }
        if (fetchModelsRaw !== undefined && typeof fetchModelsRaw !== "boolean") {
          return errorResponse(400, "fetch_models 必须是布尔值");
        }
        let validatedApiFormat: ApiWireFormat | undefined;
        if (typeof apiFormatRaw === "string" && apiFormatRaw.trim().length > 0) {
          const trimmed = apiFormatRaw.trim();
          if (!isApiWireFormat(trimmed)) {
            return errorResponse(400, "api_format 参数不合格");
          }
          validatedApiFormat = trimmed;
        }

        const started = Date.now();
        const guard = new SecretGuard();
        for (const secretVal of [apiKeyRaw, tokenRaw]) {
          if (typeof secretVal === "string" && secretVal.trim().length > 0) {
            try {
              guard.register(secretVal.trim());
            } catch {
              // allow short local tokens
            }
          }
        }
        const argv = ["auth", "test", ...(accountId ? [`--account=${accountId}`] : [`--provider=${provider}`]), "--json"];
        try {
          const result = await probeProviderEndpoint({
            ...(accountId ? { accountId } : {}),
            ...(provider ? { provider } : {}),
            ...(typeof baseUrlRaw === "string" && baseUrlRaw.trim().length > 0 ? { baseUrl: baseUrlRaw.trim() } : {}),
            ...(validatedApiFormat ? { apiFormat: validatedApiFormat } : {}),
            ...(typeof apiKeyRaw === "string" && apiKeyRaw.trim().length > 0 ? { apiKey: apiKeyRaw.trim() } : {}),
            ...(typeof tokenRaw === "string" && tokenRaw.trim().length > 0 ? { token: tokenRaw.trim() } : {}),
            ...(typeof modelRaw === "string" && modelRaw.trim().length > 0 ? { model: modelRaw.trim() } : {}),
            ...(fetchModelsRaw !== undefined ? { fetchModels: fetchModelsRaw } : {}),
            store: makeStore(),
            guard,
          });
          const payload = toPyValue(result);
          guard.assertSafe(payload);
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: payload,
            allow: ACCOUNT_TEST_ALLOW,
          });
        } catch (error) {
          return failureResponse(argv, started, error, guard);
        }
      },
    },
    {
      name: "api.accounts.refresh",
      method: "POST",
      pattern: exact("/api/v1/accounts/refresh"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        let accountId: string;
        try {
          if (typeof body["account_id"] !== "string") return errorResponse(400, "account_id 参数不合格");
          accountId = validateAccountId(body["account_id"]);
        } catch {
          return errorResponse(400, "account_id 参数不合格");
        }
        const started = Date.now();
        const guard = new SecretGuard();
        const argv = ["auth", "refresh", `--account=${accountId}`, "--json"];
        try {
          const store = makeStore();
          const summary = await refreshAccount({
            accountId,
            store,
            guard,
          });
          const account = await enrichAccount(store, summary);
          const payload = toPyValue({ account });
          guard.assertSafe(payload);
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: payload,
            allow: ACCOUNTS_ALLOW,
          });
        } catch (error) {
          return failureResponse(argv, started, error, guard);
        }
      },
    },
    {
      name: "api.accounts.usage",
      method: "POST",
      pattern: exact("/api/v1/accounts/usage"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        let accountId: string;
        try {
          if (typeof body["account_id"] !== "string") return errorResponse(400, "account_id 参数不合格");
          accountId = validateAccountId(body["account_id"]);
        } catch {
          return errorResponse(400, "account_id 参数不合格");
        }
        const started = Date.now();
        const guard = new SecretGuard();
        const argv = ["auth", "usage", `--account=${accountId}`, "--json"];
        try {
          const store = makeStore();
          const summary = await fetchAccountUsage({
            accountId,
            store,
            guard,
          });
          const account = await enrichAccount(store, summary);
          const payload = toPyValue({ account });
          guard.assertSafe(payload);
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr: "",
            json: false,
            synthetic: payload,
            allow: ACCOUNTS_ALLOW,
          });
        } catch (error) {
          return failureResponse(argv, started, error, guard);
        }
      },
    },
    {
      name: "api.accounts.logout",
      method: "POST",
      pattern: exact("/api/v1/accounts/logout"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        let accountId: string;
        try {
          if (typeof body["account_id"] !== "string" || !allowAccountId(body["account_id"])) {
            return errorResponse(400, "account_id 参数不合格");
          }
          accountId = validateAccountId(body["account_id"]);
        } catch {
          return errorResponse(400, "account_id 参数不合格");
        }
        const started = Date.now();
        const argv = ["auth", "logout", `--account=${accountId}`, "--json"];
        try {
          const result = await withAccountLock(async () =>
            logoutAccount({
              accountId,
              store: makeStore(),
            }),
          );
          const stderr =
            !result.removed_record && !result.removed_secret
              ? "WARN: 该凭据记录与密钥均已不存在"
              : "";
          return completedResponse({
            argv,
            exitCode: 0,
            wallSeconds: Math.max(0, (Date.now() - started) / 1000),
            stdout: "",
            stderr,
            json: false,
            synthetic: toPyValue(result),
            allow: ACCOUNTS_ALLOW,
          });
        } catch (error) {
          return failureResponse(argv, started, error);
        }
      },
    },
    {
      name: "api.accounts.bind_profile",
      method: "POST",
      pattern: exact("/api/v1/accounts/bind-profile"),
      handle: async (_state, _params, input) => {
        const body = await readJsonBody(input);
        if (body === null) return errorResponse(400, "请求体必须是 JSON 对象");
        for (const key of Object.keys(body)) {
          if (key !== "profile" && key !== "account" && key !== "confirmation") {
            return errorResponse(400, "参数含有未知键");
          }
        }
        const profile = body["profile"];
        const account = body["account"];
        if (typeof profile !== "string" || !allowId(profile)) {
          return errorResponse(400, "profile 参数不合格");
        }
        if (account !== null && account !== "" && (typeof account !== "string" || !allowAccountId(account))) {
          return errorResponse(400, "account 参数不合格");
        }
        if (state.writeState === undefined) {
          return errorResponse(500, "写确认状态未初始化");
        }
        return await executeConfirmedWrite(
          state.writeState,
          "profile.edit",
          { profile, account: account === null ? "" : account },
          body["confirmation"],
          writeTimeout,
        );
      },
    },
  ];
}
