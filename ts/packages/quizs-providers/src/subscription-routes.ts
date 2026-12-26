import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createParser } from 'eventsource-parser';
import {
  getAccountProvider,
  isAccountProviderId,
  isApiKeyAccountProvider,
  isApiWireFormat,
  resolveAccountProviderId,
  type AccountProviderId,
} from '@themis/quizs-auth/account-registry';
import {
  AccountStore,
  accountCredentialRef,
  isLoopbackHostname,
  normalizeProviderBaseUrl,
  type AccountSecretPayload,
} from '@themis/quizs-auth/accounts';
import { CredentialVault } from '@themis/quizs-auth/credentials';
import { createOAuthDriver, isOAuthStubEnabled, type OAuthDriver } from '@themis/quizs-auth/oauth';
import { SecretGuard, containsOAuthOrBearerToken, validateSecret } from '@themis/quizs-auth/secrets';
import { byteDigest, canonicalJson, digest, parseJson } from '@themis/quizs-base/encoding';
import {
  DEFAULT_SUBSCRIPTION_CONCURRENCY,
  DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  resolveSubscriptionCapacity,
} from '@themis/quizs-base/permits';
import { QuizsError, type JsonObject, type Thinking, type ToolCall, type UsageObservation } from '@themis/quizs-contracts';
import {
  ProviderFailure,
  type PreparedRequest,
  type ProviderAdapter,
  type ProviderAttemptContext,
  type ProviderInput,
  type ProviderProfile,
  type ProviderResponse,
  type TransportEvidence,
} from '@themis/quizs-contracts/provider';
import { retryAt } from './http-transport.ts';
import type { LivePlan } from './live-plan.ts';
import { freezeJson, validatePrepared } from './prepared.ts';

export type SubscriptionProviderId = AccountProviderId;

export type SubscriptionProtocol =
  | 'anthropic.messages.v1'
  | 'codex.responses.v1'
  | 'openai.chat.v1'
  | 'gemini.codeassist.v1';

export interface SubscriptionRouteSpec {
  readonly provider: SubscriptionProviderId;
  readonly profileId: SubscriptionProviderId;
  readonly endpoint: string;
  readonly protocol: SubscriptionProtocol;
  readonly concurrencyScope: string;
  readonly defaultModels: readonly string[];
  readonly thinking: readonly Thinking[];
  readonly contextLimitTokens: number;
  readonly outputLimitTokens: number;
  readonly defaultConcurrencyLimit: number;
  readonly defaultQueueTimeoutMs: number;
}

function stripEndpointQuery(raw: string | undefined): string | undefined {
  if (!raw || raw.trim().length === 0) return undefined;
  try {
    const parsed = new URL(raw.trim());
    parsed.search = '';
    parsed.hash = '';
    return parsed.href;
  } catch {
    return raw.trim();
  }
}

export const SUBSCRIPTION_ROUTES: Readonly<Record<SubscriptionProviderId, SubscriptionRouteSpec>> = Object.freeze({
  'claude-sub': Object.freeze({
    provider: 'claude-sub',
    profileId: 'claude-sub',
    endpoint: 'https://api.anthropic.com/v1/messages',
    protocol: 'anthropic.messages.v1',
    concurrencyScope: 'claude-sub:account-authority',
    defaultModels: Object.freeze([
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-haiku-4-5-20251001',
      'claude-sonnet-4',
      'claude-opus-4',
      'claude-haiku-4',
    ]),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'codex-sub': Object.freeze({
    provider: 'codex-sub',
    profileId: 'codex-sub',
    endpoint: 'https://chatgpt.com/backend-api/codex/responses',
    protocol: 'codex.responses.v1',
    concurrencyScope: 'codex-sub:account-authority',
    defaultModels: Object.freeze(['gpt-5.3-codex', 'gpt-5-codex', 'gpt-5', 'o3']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'gemini-oauth': Object.freeze({
    provider: 'gemini-oauth',
    profileId: 'gemini-oauth',
    endpoint:
      stripEndpointQuery(process.env['THEMIS_GEMINI_ENDPOINT']) ||
      'https://cloudcode-pa.googleapis.com/v1internal:streamGenerateContent',
    protocol: 'gemini.codeassist.v1',
    concurrencyScope: 'gemini-oauth:account-authority',
    defaultModels: Object.freeze(['gemini-2.5-pro', 'gemini-2.5-flash']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 1_000_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'copilot-oauth': Object.freeze({
    provider: 'copilot-oauth',
    profileId: 'copilot-oauth',
    endpoint: 'https://api.githubcopilot.com/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'copilot-oauth:account-authority',
    defaultModels: Object.freeze(['gpt-4o', 'claude-sonnet-4', 'gpt-5']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high'] as const),
    contextLimitTokens: 128_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'openai-api': Object.freeze({
    provider: 'openai-api',
    profileId: 'openai-api',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'openai-api:account-authority',
    defaultModels: Object.freeze(['gpt-5', 'o3', 'gpt-4o', 'gpt-4.1']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'anthropic-api': Object.freeze({
    provider: 'anthropic-api',
    profileId: 'anthropic-api',
    endpoint: 'https://api.anthropic.com/v1/messages',
    protocol: 'anthropic.messages.v1',
    concurrencyScope: 'anthropic-api:account-authority',
    defaultModels: Object.freeze([
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-haiku-4-5-20251001',
      'claude-sonnet-4',
      'claude-opus-4',
      'claude-haiku-4',
    ]),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'deepseek-api': Object.freeze({
    provider: 'deepseek-api',
    profileId: 'deepseek-api',
    endpoint: 'https://api.deepseek.com/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'deepseek-api:account-authority',
    defaultModels: Object.freeze(['deepseek-flash', 'deepseek-reasoner', 'deepseek-chat']),
    thinking: Object.freeze(['off', 'low', 'high'] as const),
    contextLimitTokens: 128_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'stepfun-api': Object.freeze({
    provider: 'stepfun-api',
    profileId: 'stepfun-api',
    endpoint: 'https://api.stepfun.com/step_plan/v1/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'stepfun-api:account-authority',
    defaultModels: Object.freeze(['step-5']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high'] as const),
    contextLimitTokens: 1_000_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'minimax-api': Object.freeze({
    provider: 'minimax-api',
    profileId: 'minimax-api',
    endpoint: 'https://api.minimax.cn/v1/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'minimax-api:account-authority',
    defaultModels: Object.freeze(['MiniMax-M3.1-Flash']),
    thinking: Object.freeze(['off', 'high', 'max'] as const),
    contextLimitTokens: 1_000_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'glm-api': Object.freeze({
    provider: 'glm-api',
    profileId: 'glm-api',
    endpoint: 'https://open.bigmodel.cn/api/coding/paas/v4/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'glm-api:account-authority',
    defaultModels: Object.freeze(['glm-5.4', 'glm-4.7']),
    thinking: Object.freeze(['off', 'high'] as const),
    contextLimitTokens: 128_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'qwen-oauth': Object.freeze({
    provider: 'qwen-oauth',
    profileId: 'qwen-oauth',
    endpoint: 'https://portal.qwen.ai/v1/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'qwen-oauth:account-authority',
    defaultModels: Object.freeze(['qwen3-coder-plus', 'qwen3-max']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high'] as const),
    contextLimitTokens: 128_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'cursor-sub': Object.freeze({
    provider: 'cursor-sub',
    profileId: 'cursor-sub',
    endpoint: process.env['THEMIS_CURSOR_ENDPOINT'] || 'https://api2.cursor.sh/v1/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'cursor-sub:account-authority',
    defaultModels: Object.freeze(['claude-sonnet-4', 'gpt-5']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'windsurf-sub': Object.freeze({
    provider: 'windsurf-sub',
    profileId: 'windsurf-sub',
    endpoint: process.env['THEMIS_WINDSURF_ENDPOINT'] || 'https://server.codeium.com/v1/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'windsurf-sub:account-authority',
    defaultModels: Object.freeze(['claude-sonnet-4', 'gpt-5']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'antigravity-oauth': Object.freeze({
    provider: 'antigravity-oauth',
    profileId: 'antigravity-oauth',
    endpoint:
      stripEndpointQuery(process.env['THEMIS_ANTIGRAVITY_ENDPOINT']) ||
      'https://daily-cloudcode-pa.sandbox.googleapis.com/v1internal:streamGenerateContent',
    protocol: 'gemini.codeassist.v1',
    concurrencyScope: 'antigravity-oauth:account-authority',
    defaultModels: Object.freeze(['gemini-2.5-pro', 'gemini-2.5-flash', 'claude-sonnet-4']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 1_000_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
  'custom-api': Object.freeze({
    provider: 'custom-api',
    profileId: 'custom-api',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    protocol: 'openai.chat.v1',
    concurrencyScope: 'custom-api:account-authority',
    defaultModels: Object.freeze(['gpt-5', 'claude-sonnet-4-20250514', 'deepseek-chat']),
    thinking: Object.freeze(['off', 'low', 'medium', 'high', 'max'] as const),
    contextLimitTokens: 200_000,
    outputLimitTokens: 64_000,
    defaultConcurrencyLimit: DEFAULT_SUBSCRIPTION_CONCURRENCY,
    defaultQueueTimeoutMs: DEFAULT_SUBSCRIPTION_QUEUE_TIMEOUT_MS,
  }),
});

const NO_V1_PREFIX_HOSTS = new Set(['api.deepseek.com', 'api.githubcopilot.com']);

export function isLoopbackHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function resolveEndpointForProtocol(baseUrl: string, protocol: SubscriptionProtocol): string {
  const normalized = normalizeProviderBaseUrl(baseUrl);
  const parsed = new URL(normalized);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const host = parsed.hostname.toLowerCase();

  switch (protocol) {
    case 'anthropic.messages.v1': {
      if (cleanPath.endsWith('/messages')) {
        parsed.pathname = cleanPath;
      } else if (/\/v\d+$/i.test(cleanPath)) {
        parsed.pathname = `${cleanPath}/messages`;
      } else {
        parsed.pathname = `${cleanPath}/v1/messages`;
      }
      return parsed.href;
    }
    case 'codex.responses.v1': {
      parsed.pathname = cleanPath.endsWith('/responses') ? cleanPath : `${cleanPath}/responses`;
      return parsed.href;
    }
    case 'gemini.codeassist.v1': {
      parsed.pathname = cleanPath.includes(':streamGenerateContent')
        ? cleanPath
        : `${cleanPath}/v1internal:streamGenerateContent`;
      return parsed.href;
    }
    case 'openai.chat.v1':
    default: {
      if (cleanPath.endsWith('/chat/completions')) {
        parsed.pathname = cleanPath;
      } else if (/\/v\d+$/i.test(cleanPath) || NO_V1_PREFIX_HOSTS.has(host)) {
        parsed.pathname = `${cleanPath}/chat/completions`;
      } else {
        parsed.pathname = `${cleanPath}/v1/chat/completions`;
      }
      return parsed.href;
    }
  }
}

export function resolveModelsEndpointForProtocol(baseUrl: string, protocol: SubscriptionProtocol): string | null {
  if (protocol === 'codex.responses.v1' || protocol === 'gemini.codeassist.v1') {
    return null;
  }
  const normalized = normalizeProviderBaseUrl(baseUrl);
  const parsed = new URL(normalized);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const host = parsed.hostname.toLowerCase();

  if (protocol === 'anthropic.messages.v1') {
    const base = cleanPath.endsWith('/messages') ? cleanPath.slice(0, -'/messages'.length) : cleanPath;
    parsed.pathname = /\/v\d+$/i.test(base) ? `${base}/models` : `${base}/v1/models`;
    return parsed.href;
  }

  const base = cleanPath.endsWith('/chat/completions')
    ? cleanPath.slice(0, -'/chat/completions'.length)
    : cleanPath;
  if (/\/v\d+$/i.test(base) || NO_V1_PREFIX_HOSTS.has(host)) {
    parsed.pathname = `${base}/models`;
  } else {
    parsed.pathname = `${base}/v1/models`;
  }
  return parsed.href;
}

export function isSubscriptionProviderId(id: string): id is SubscriptionProviderId {
  return isAccountProviderId(id);
}

export function getSubscriptionRoute(id: string): SubscriptionRouteSpec | undefined {
  return isSubscriptionProviderId(id) ? SUBSCRIPTION_ROUTES[id] : undefined;
}

export function subscriptionRouteByEndpoint(endpoint: string): SubscriptionRouteSpec | undefined {
  const normalized = stripEndpointQuery(endpoint) ?? endpoint;
  for (const route of Object.values(SUBSCRIPTION_ROUTES)) {
    if (route.endpoint === endpoint || route.endpoint === normalized) return route;
  }
  return undefined;
}

const KNOWN_MODEL_PREFIX_RE =
  /^(?:claude-|gpt-|codex|o[134]|gemini-|qwen|qwq-|deepseek-|step-|minimax-|glm-|doubao-|kimi-|moonshot-|hunyuan-|ernie-|baichuan|yi-|spark|generalv|4\.0ultra|pro-128k)/i;

const KNOWN_CATALOG_PREFIX_RE = /^(?:qwen|deepseek-ai|deepseek|anthropic|openai|google)\/\S+$/i;

export function isKnownSubscriptionModel(model: string): boolean {
  const trimmed = model.trim();
  if (!trimmed) return false;
  for (const route of Object.values(SUBSCRIPTION_ROUTES)) {
    if (route.defaultModels.includes(trimmed)) return true;
  }
  if (KNOWN_MODEL_PREFIX_RE.test(trimmed)) return true;
  if (KNOWN_CATALOG_PREFIX_RE.test(trimmed)) return true;
  const slashIdx = trimmed.indexOf('/');
  if (slashIdx > 0) {
    const leaf = trimmed.slice(slashIdx + 1).trim();
    if (leaf.length > 0 && KNOWN_MODEL_PREFIX_RE.test(leaf)) return true;
  }
  return false;
}

export function normalizeQwenResourceEndpoint(resourceUrl: string): string {
  const trimmed = resourceUrl.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  const path = parsed.pathname.replace(/\/+$/, '');
  if (path.endsWith('/chat/completions')) {
    parsed.pathname = path;
  } else if (path.endsWith('/v1')) {
    parsed.pathname = `${path}/chat/completions`;
  } else {
    parsed.pathname = `${path}/v1/chat/completions`;
  }
  return parsed.href;
}

function normalizeCopilotApiEndpoint(apiBase: string): string {
  const trimmed = apiBase.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withScheme);
  const path = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = path.endsWith('/chat/completions') ? path : `${path}/chat/completions`;
  return parsed.href;
}

export interface CopilotSessionResult {
  readonly token: string;
  readonly endpoint: string;
  readonly expires_at?: number | undefined;
}

export async function copilotSessionExchange(options: {
  githubToken: string;
  tokenExchangeUrl?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
}): Promise<CopilotSessionResult> {
  validateSecret(options.githubToken);
  const exchangeUrl = options.tokenExchangeUrl ?? 'https://api.github.com/copilot_internal/v2/token';
  const fetchFn = options.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(exchangeUrl, {
      method: 'GET',
      headers: {
        Authorization: `token ${options.githubToken}`,
        Accept: 'application/json',
        'Editor-Version': 'vscode/1.99.0',
        'Editor-Plugin-Version': 'copilot-chat/0.26.0',
        'User-Agent': 'GitHubCopilotChat/0.26.0',
      },
      ...(options.signal ? { signal: options.signal } : {}),
    });
  } catch (err) {
    if (options.signal?.aborted) {
      throw new ProviderFailure('CANCELLED', 'Copilot session exchange cancelled', 5, 'not_sent');
    }
    throw new ProviderFailure(
      'UPSTREAM_CONNECTION',
      err instanceof Error ? err.message : 'Copilot session exchange connection failed',
      4,
      'not_sent',
    );
  }
  if (!res.ok) {
    throw new ProviderFailure(
      res.status === 401 || res.status === 403 ? 'AUTH' : 'UPSTREAM',
      `Copilot session token exchange failed (HTTP ${res.status})`,
      res.status === 401 || res.status === 403 ? 2 : 4,
      'not_sent',
    );
  }
  const json = (await res.json()) as Record<string, unknown>;
  const token = typeof json['token'] === 'string' ? json['token'].trim() : '';
  if (!token) {
    throw new ProviderFailure('AUTH', 'Copilot session exchange response missing token', 2, 'not_sent');
  }
  const endpoints = json['endpoints'] as Record<string, unknown> | undefined;
  const rawApi = typeof endpoints?.['api'] === 'string' ? endpoints['api'].trim() : '';
  const endpoint = rawApi
    ? normalizeCopilotApiEndpoint(rawApi)
    : SUBSCRIPTION_ROUTES['copilot-oauth'].endpoint;
  const expiresAt = typeof json['expires_at'] === 'number' ? json['expires_at'] : undefined;
  return {
    token,
    endpoint,
    ...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
  };
}

export function makeSubscriptionProfile(options: {
  provider: SubscriptionProviderId;
  accountId: string;
  model: string;
  endpoint?: string | undefined;
  protocol?: SubscriptionProtocol | undefined;
  verifiedAt?: string | undefined;
  validUntil?: string | null | undefined;
  concurrencyLimit?: number | undefined;
}): ProviderProfile {
  const route = SUBSCRIPTION_ROUTES[options.provider];
  if (!options.model || options.model.trim().length === 0) {
    throw new QuizsError('PROFILE_SCHEMA', 'Subscription profile requires a non-empty model', 2);
  }
  const capacity = resolveSubscriptionCapacity(options.concurrencyLimit);
  const effectiveEndpoint = options.endpoint?.trim() || route.endpoint;
  const effectiveProtocol = options.protocol ?? route.protocol;
  return freezeJson({
    id: route.profileId,
    revision: `${route.provider}-v1`,
    model: options.model,
    endpoint: effectiveEndpoint,
    test_only: false,
    transport: 'https_sse',
    protocol: effectiveProtocol,
    policy_status: 'official_api',
    thinking: [...route.thinking],
    counting: 'exact_http_body_bytes_tokens_unverified',
    cache: 'automatic_prefix_best_effort',
    pricing: 'subscription_quota',
    concurrency_scope: route.concurrencyScope,
    concurrency_limit: capacity,
    usage_scope: 'attempt_with_zero_baseline',
    registry_version: 'quizs.provider-registry.v3',
    verified_at: options.verifiedAt ?? new Date().toISOString(),
    valid_until: options.validUntil ?? null,
    context_limit_tokens: route.contextLimitTokens,
    output_limit_tokens: route.outputLimitTokens,
    image_input: false,
    thinking_confirmation: 'unreported',
    capabilities: {
      text: true,
      tool_calls: true,
      streaming: 'complete_response_only',
      host_filesystem: false,
      shell: false,
      remote_cache: true,
      compaction: false,
      strict_window: false,
    },
    usage_mapping: {
      total_input: 'includes_cache',
      cache_read: 'input_subset',
      cache_write: 'input_subset',
      reasoning: 'output_subset',
      source: 'provider_reported',
    },
    billing: 'subscription_quota' as unknown as ProviderProfile['billing'],
    risk_acceptance: { accepted: false, source: null },
    evidence_refs: [
      effectiveEndpoint,
      `quizs:account:${options.accountId}`,
    ],
  });
}

export interface SubscriptionTransportInput {
  readonly provider: SubscriptionProviderId;
  readonly account_id: string;
  readonly endpoint: string;
  readonly protocol?: SubscriptionProtocol | undefined;
  readonly prepared: PreparedRequest;
  readonly access_token: string;
  readonly guard: SecretGuard;
  readonly signal: AbortSignal;
  readonly model: string;
  readonly idle_timeout_ms?: number | undefined;
}

export const SUBSCRIPTION_SSE_WIRE_MULTIPLIER = 8;
export const SUBSCRIPTION_SSE_MAX_WIRE_BYTES = 64 * 1024 * 1024;
export const DEFAULT_SUBSCRIPTION_SSE_IDLE_TIMEOUT_MS = 180_000;

export type SubscriptionTransport = (
  input: SubscriptionTransportInput,
) => Promise<ProviderResponse>;

const THINKING_BUDGETS: Readonly<Record<Thinking, number>> = {
  off: 0,
  low: 2048,
  medium: 4096,
  high: 8192,
  xhigh: 16384,
  max: 16384,
};

function prepareClaudeBody(input: ProviderInput, maxOutputTokens: number): JsonObject {
  const messages: JsonObject[] = [];
  for (const msg of input.messages) {
    if (msg.role === 'user') {
      messages.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'tool') {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: msg.call_id ?? '',
            content: msg.content,
          },
        ],
      });
    } else if (msg.role === 'assistant') {
      const blocks: JsonObject[] = [];
      if (msg.content) blocks.push({ type: 'text', text: msg.content });
      for (const tc of msg.tool_calls ?? []) {
        let parsedInput: unknown = {};
        try {
          parsedInput = parseJson(tc.arguments || '{}');
        } catch {
          parsedInput = { raw: tc.arguments };
        }
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: parsedInput,
        });
      }
      messages.push({ role: 'assistant', content: blocks.length > 0 ? blocks : '' });
    }
  }
  const budget = THINKING_BUDGETS[input.thinking] ?? 0;
  return {
    model: input.model,
    max_tokens: maxOutputTokens,
    system: input.system,
    messages,
    stream: true,
    ...(budget > 0 ? { thinking: { type: 'enabled', budget_tokens: Math.min(budget, maxOutputTokens - 1) } } : {}),
    ...(input.tools.length > 0
      ? {
          tools: input.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.schema,
          })),
        }
      : {}),
  };
}

function prepareCodexBody(input: ProviderInput): JsonObject {
  const items: JsonObject[] = [];
  for (const msg of input.messages) {
    if (msg.role === 'user') {
      items.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'tool') {
      items.push({
        type: 'function_call_output',
        call_id: msg.call_id ?? '',
        output: msg.content,
      });
    } else if (msg.role === 'assistant') {
      if (msg.content) {
        items.push({ role: 'assistant', content: msg.content });
      }
      for (const tc of msg.tool_calls ?? []) {
        items.push({
          type: 'function_call',
          call_id: tc.id,
          name: tc.name,
          arguments: tc.arguments,
        });
      }
    }
  }
  const effort =
    input.thinking === 'off'
      ? undefined
      : input.thinking === 'max' || input.thinking === 'xhigh'
        ? 'high'
        : input.thinking;
  return {
    model: input.model,
    instructions: input.system,
    input: items,
    store: false,
    stream: true,
    ...(effort ? { reasoning: { effort } } : {}),
    ...(input.tools.length > 0
      ? {
          tools: input.tools.map((t) => ({
            type: 'function',
            name: t.name,
            description: t.description,
            parameters: t.schema,
          })),
        }
      : {}),
  };
}

export function prepareOpenAiChatBody(input: ProviderInput, maxOutputTokens = 16384): JsonObject {
  const messages: JsonObject[] = [{ role: 'system', content: input.system }];
  for (const msg of input.messages) {
    if (msg.role === 'user') {
      messages.push({ role: 'user', content: msg.content });
    } else if (msg.role === 'tool') {
      messages.push({
        role: 'tool',
        tool_call_id: msg.call_id ?? '',
        content: msg.content,
      });
    } else if (msg.role === 'assistant') {
      const toolCalls = (msg.tool_calls ?? []).map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments },
      }));
      messages.push({
        role: 'assistant',
        content: msg.content || (toolCalls.length > 0 ? null : ''),
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
    }
  }
  const effort =
    input.thinking === 'off'
      ? undefined
      : input.thinking === 'max' || input.thinking === 'xhigh'
        ? 'high'
        : input.thinking;
  return {
    model: input.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: maxOutputTokens,
    ...(effort ? { reasoning_effort: effort } : {}),
    ...(input.tools.length > 0
      ? {
          tools: input.tools.map((t) => ({
            type: 'function',
            function: {
              name: t.name,
              description: t.description,
              parameters: t.schema,
            },
          })),
        }
      : {}),
  };
}

export function prepareGeminiCodeAssistBody(input: ProviderInput, maxOutputTokens = 16384): JsonObject {
  const callNamesById = new Map<string, string>();
  const contents: JsonObject[] = [];
  for (const msg of input.messages) {
    if (msg.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: msg.content }] });
    } else if (msg.role === 'assistant') {
      const parts: JsonObject[] = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const tc of msg.tool_calls ?? []) {
        callNamesById.set(tc.id, tc.name);
        let parsedArgs: unknown = {};
        try {
          parsedArgs = parseJson(tc.arguments || '{}');
        } catch {
          parsedArgs = { raw: tc.arguments };
        }
        parts.push({
          functionCall: {
            ...(tc.id ? { id: tc.id } : {}),
            name: tc.name,
            args: parsedArgs,
          },
        });
      }
      contents.push({ role: 'model', parts: parts.length > 0 ? parts : [{ text: '' }] });
    } else if (msg.role === 'tool') {
      const fnName = (msg.call_id ? callNamesById.get(msg.call_id) : undefined) ?? msg.call_id ?? 'tool';
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              ...(msg.call_id ? { id: msg.call_id } : {}),
              name: fnName,
              response: { output: msg.content },
            },
          },
        ],
      });
    }
  }
  const budget = THINKING_BUDGETS[input.thinking] ?? 0;
  return {
    model: input.model,
    request: {
      systemInstruction: { role: 'user', parts: [{ text: input.system }] },
      contents,
      generationConfig: {
        maxOutputTokens,
        ...(budget > 0 ? { thinkingConfig: { thinkingBudget: Math.min(budget, maxOutputTokens - 1) } } : {}),
      },
      ...(input.tools.length > 0
        ? {
            tools: [
              {
                functionDeclarations: input.tools.map((t) => ({
                  name: t.name,
                  description: t.description,
                  parameters: t.schema,
                })),
              },
            ],
          }
        : {}),
    },
  };
}

export function prepareSubscriptionRequest(
  provider: SubscriptionProviderId,
  input: ProviderInput,
  profile: ProviderProfile,
  maxOutputTokens = 16384,
): PreparedRequest {
  if (!Number.isSafeInteger(input.output_limit_bytes) || input.output_limit_bytes < 1) {
    throw new QuizsError('USAGE', 'Response byte limit must be a positive integer', 2);
  }
  const route = SUBSCRIPTION_ROUTES[provider];
  const effectiveProtocol: SubscriptionProtocol =
    typeof profile.protocol === 'string' && isApiWireFormat(profile.protocol)
      ? profile.protocol
      : route.protocol;
  let native: JsonObject;
  switch (effectiveProtocol) {
    case 'anthropic.messages.v1':
      native = prepareClaudeBody(input, maxOutputTokens);
      break;
    case 'codex.responses.v1':
      native = prepareCodexBody(input);
      break;
    case 'gemini.codeassist.v1':
      native = prepareGeminiCodeAssistBody(input, maxOutputTokens);
      break;
    case 'openai.chat.v1':
    default:
      native = prepareOpenAiChatBody(input, maxOutputTokens);
      break;
  }
  const body = canonicalJson(native);
  const bytes = Buffer.from(body, 'utf8');
  const hash = byteDigest(bytes);
  return freezeJson({
    body,
    body_digest: hash,
    ir_digest: digest('semantic-ir', input),
    native_digest: digest('native-payload', native),
    profile_digest: digest('profile', profile),
    stable_prefix_digest: input.stable_prefix_digest,
    count: { kind: 'exact', unit: 'http_body_bytes', value: bytes.length, input_digest: hash },
    response_byte_limit: input.output_limit_bytes,
    enforced_output_limit: maxOutputTokens,
    output_limit_unit: 'tokens',
    wire_observability: 'captured',
  });
}

export function parseClaudeMessagesSse(rawText: string, defaultModel: string): ProviderResponse {
  let model: string | null = defaultModel;
  let responseId = 'msg_sub';
  const texts: string[] = [];
  const blocks = new Map<number, { type: string; id?: string; name?: string; jsonParts: string[] }>();
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let stopReason: string | null = null;
  let streamError: string | null = null;

  const parser = createParser({
    onEvent(ev) {
      if (!ev.data || ev.data === '[DONE]') return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = (ev.event || (typeof parsed['type'] === 'string' ? parsed['type'] : '')) as string;
      if (type === 'error') {
        const err = parsed['error'] as Record<string, unknown> | undefined;
        streamError = typeof err?.['message'] === 'string' ? err['message'] : 'Stream error';
        return;
      }
      if (type === 'message_start') {
        const msg = parsed['message'] as Record<string, unknown> | undefined;
        if (typeof msg?.['id'] === 'string') responseId = msg['id'];
        if (typeof msg?.['model'] === 'string' && msg['model'].length > 0) model = msg['model'];
        const u = msg?.['usage'] as Record<string, unknown> | undefined;
        if (typeof u?.['input_tokens'] === 'number') inputTokens = u['input_tokens'];
        if (typeof u?.['cache_read_input_tokens'] === 'number') cacheRead = u['cache_read_input_tokens'];
        if (typeof u?.['cache_creation_input_tokens'] === 'number') cacheWrite = u['cache_creation_input_tokens'];
        if (typeof u?.['output_tokens'] === 'number') outputTokens = u['output_tokens'];
      } else if (type === 'content_block_start') {
        const idx = typeof parsed['index'] === 'number' ? parsed['index'] : blocks.size;
        const cb = parsed['content_block'] as Record<string, unknown> | undefined;
        const cbType = typeof cb?.['type'] === 'string' ? cb['type'] : 'text';
        if (cbType === 'tool_use') {
          blocks.set(idx, {
            type: 'tool_use',
            id: typeof cb?.['id'] === 'string' ? cb['id'] : `tool_${idx}`,
            name: typeof cb?.['name'] === 'string' ? cb['name'] : '',
            jsonParts: [],
          });
        } else {
          blocks.set(idx, { type: cbType, jsonParts: [] });
          if (typeof cb?.['text'] === 'string' && cb['text'].length > 0) {
            texts.push(cb['text']);
          }
        }
      } else if (type === 'content_block_delta') {
        const idx = typeof parsed['index'] === 'number' ? parsed['index'] : 0;
        const delta = parsed['delta'] as Record<string, unknown> | undefined;
        const dType = typeof delta?.['type'] === 'string' ? delta['type'] : '';
        if (dType === 'text_delta' && typeof delta?.['text'] === 'string') {
          texts.push(delta['text']);
        } else if (dType === 'input_json_delta' && typeof delta?.['partial_json'] === 'string') {
          const blk = blocks.get(idx);
          if (blk) blk.jsonParts.push(delta['partial_json']);
        }
      } else if (type === 'message_delta') {
        const delta = parsed['delta'] as Record<string, unknown> | undefined;
        if (typeof delta?.['stop_reason'] === 'string') stopReason = delta['stop_reason'];
        const u = parsed['usage'] as Record<string, unknown> | undefined;
        if (typeof u?.['output_tokens'] === 'number') outputTokens = u['output_tokens'];
      }
    },
  });
  parser.feed(rawText);

  if (streamError !== null) {
    throw new ProviderFailure('UPSTREAM', streamError, 4, 'unknown');
  }

  const toolCalls: ToolCall[] = [];
  for (const [, blk] of [...blocks.entries()].sort((a, b) => a[0] - b[0])) {
    if (blk.type === 'tool_use' && blk.id && blk.name) {
      toolCalls.push({
        id: blk.id,
        name: blk.name,
        arguments: blk.jsonParts.join('') || '{}',
      });
    }
  }

  const complete = stopReason !== 'max_tokens';
  const totalInput = inputTokens + cacheRead + cacheWrite;
  const usage: UsageObservation[] = [
    {
      observation_id: digest('claude-sub-usage', { responseId, totalInput, outputTokens, cacheRead, cacheWrite }),
      counter_epoch: responseId,
      mode: 'final',
      total_input: totalInput,
      cache_read: cacheRead,
      cache_write: cacheWrite,
      output: outputTokens,
      reasoning: null,
      cost_microusd: null,
    },
  ];

  return {
    model,
    thinking: null,
    text: texts.join(''),
    tool_calls: toolCalls,
    usage,
    complete,
  };
}

export function parseCodexResponsesSse(rawText: string, defaultModel: string): ProviderResponse {
  let model: string | null = defaultModel;
  let responseId = 'resp_codex';
  const texts: string[] = [];
  const fnCalls = new Map<string, { id: string; name: string; args: string[] }>();
  const fnOrder: string[] = [];
  const chatCalls = new Map<number, { id: string; name: string; args: string[] }>();
  let totalInput: number | null = null;
  let outputTokens: number | null = null;
  let cacheRead: number | null = null;
  let reasoningTokens: number | null = null;
  let complete = false;
  let explicitIncomplete = false;
  let streamError: string | null = null;

  const ensureFn = (key: string, id?: string, name?: string) => {
    let entry = fnCalls.get(key);
    if (!entry) {
      entry = { id: id || key, name: name || '', args: [] };
      fnCalls.set(key, entry);
      fnOrder.push(key);
    } else {
      if (id) entry.id = id;
      if (name) entry.name = name;
    }
    return entry;
  };

  const parser = createParser({
    onEvent(ev) {
      if (!ev.data) return;
      if (ev.data === '[DONE]') {
        complete = true;
        return;
      }
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = (ev.event || (typeof parsed['type'] === 'string' ? parsed['type'] : '')) as string;
      if (type === 'error' || type === 'response.failed') {
        const err = parsed['error'] as Record<string, unknown> | undefined;
        streamError = typeof err?.['message'] === 'string' ? err['message'] : 'Codex stream error';
        return;
      }
      if (type === 'response.created' || type === 'response.completed') {
        const resp = (parsed['response'] as Record<string, unknown> | undefined) ?? parsed;
        if (typeof resp['id'] === 'string') responseId = resp['id'];
        if (typeof resp['model'] === 'string' && resp['model'].length > 0) model = resp['model'];
        if (type === 'response.completed') {
          if (resp['status'] === 'incomplete') {
            explicitIncomplete = true;
            complete = false;
          } else {
            complete = true;
          }
          const output = Array.isArray(resp['output']) ? resp['output'] : [];
          for (const item of output) {
            if (!item || typeof item !== 'object') continue;
            const rec = item as Record<string, unknown>;
            if (rec['type'] === 'function_call') {
              const callId = typeof rec['call_id'] === 'string' ? rec['call_id'] : typeof rec['id'] === 'string' ? rec['id'] : '';
              const name = typeof rec['name'] === 'string' ? rec['name'] : '';
              const args = typeof rec['arguments'] === 'string' ? rec['arguments'] : '';
              if (callId) {
                const entry = ensureFn(callId, callId, name);
                if (entry.args.length === 0 && args) entry.args.push(args);
              }
            }
          }
          const u = resp['usage'] as Record<string, unknown> | undefined;
          if (u) {
            if (typeof u['input_tokens'] === 'number') totalInput = u['input_tokens'];
            if (typeof u['output_tokens'] === 'number') outputTokens = u['output_tokens'];
            const inDetails = u['input_tokens_details'] as Record<string, unknown> | undefined;
            if (typeof inDetails?.['cached_tokens'] === 'number') cacheRead = inDetails['cached_tokens'];
            const outDetails = u['output_tokens_details'] as Record<string, unknown> | undefined;
            if (typeof outDetails?.['reasoning_tokens'] === 'number') reasoningTokens = outDetails['reasoning_tokens'];
          }
        }
        return;
      }
      if (type === 'response.output_text.delta' && typeof parsed['delta'] === 'string') {
        texts.push(parsed['delta']);
        return;
      }
      if (type === 'response.output_item.added' || type === 'response.output_item.done') {
        const item = parsed['item'] as Record<string, unknown> | undefined;
        if (item?.['type'] === 'function_call') {
          const itemId = typeof item['id'] === 'string' ? item['id'] : '';
          const callId = typeof item['call_id'] === 'string' ? item['call_id'] : itemId;
          const name = typeof item['name'] === 'string' ? item['name'] : '';
          if (callId || itemId) {
            const entry = ensureFn(itemId || callId, callId, name);
            if (type === 'response.output_item.done' && typeof item['arguments'] === 'string' && entry.args.length === 0) {
              entry.args.push(item['arguments']);
            }
          }
        }
        return;
      }
      if (type === 'response.function_call_arguments.delta') {
        const key =
          typeof parsed['item_id'] === 'string'
            ? parsed['item_id']
            : typeof parsed['call_id'] === 'string'
              ? parsed['call_id']
              : '';
        if (key && typeof parsed['delta'] === 'string') {
          ensureFn(key).args.push(parsed['delta']);
        }
        return;
      }
      // Fallback: OpenAI Chat Completions SSE chunks (if a loopback test emits chat.completion.chunk)
      if (Array.isArray(parsed['choices']) && parsed['choices'].length > 0) {
        if (typeof parsed['id'] === 'string') responseId = parsed['id'];
        if (typeof parsed['model'] === 'string' && parsed['model'].length > 0) model = parsed['model'];
        const choice = parsed['choices'][0] as Record<string, unknown>;
        const delta = choice['delta'] as Record<string, unknown> | undefined;
        if (typeof delta?.['content'] === 'string') texts.push(delta['content']);
        if (Array.isArray(delta?.['tool_calls'])) {
          for (const tc of delta['tool_calls']) {
            if (!tc || typeof tc !== 'object') continue;
            const rec = tc as Record<string, unknown>;
            const idx = typeof rec['index'] === 'number' ? rec['index'] : 0;
            let entry = chatCalls.get(idx);
            if (!entry) {
              entry = { id: typeof rec['id'] === 'string' ? rec['id'] : `call_${idx}`, name: '', args: [] };
              chatCalls.set(idx, entry);
            }
            const fn = rec['function'] as Record<string, unknown> | undefined;
            if (typeof fn?.['name'] === 'string') entry.name += fn['name'];
            if (typeof fn?.['arguments'] === 'string') entry.args.push(fn['arguments']);
          }
        }
        if (typeof choice['finish_reason'] === 'string') {
          if (choice['finish_reason'] === 'length') {
            explicitIncomplete = true;
            complete = false;
          } else {
            complete = true;
          }
        }
        const u = parsed['usage'] as Record<string, unknown> | undefined;
        if (u) {
          if (typeof u['prompt_tokens'] === 'number') totalInput = u['prompt_tokens'];
          if (typeof u['completion_tokens'] === 'number') outputTokens = u['completion_tokens'];
        }
      }
    },
  });
  parser.feed(rawText);

  if (streamError !== null) {
    throw new ProviderFailure('UPSTREAM', streamError, 4, 'unknown');
  }

  const toolCalls: ToolCall[] = [];
  for (const key of fnOrder) {
    const entry = fnCalls.get(key)!;
    if (entry.name) {
      toolCalls.push({ id: entry.id, name: entry.name, arguments: entry.args.join('') || '{}' });
    }
  }
  for (const [, entry] of [...chatCalls.entries()].sort((a, b) => a[0] - b[0])) {
    if (entry.name) {
      toolCalls.push({ id: entry.id, name: entry.name, arguments: entry.args.join('') || '{}' });
    }
  }

  const usage: UsageObservation[] =
    totalInput !== null || outputTokens !== null
      ? [
          {
            observation_id: digest('codex-sub-usage', { responseId, totalInput, outputTokens, cacheRead, reasoningTokens }),
            counter_epoch: responseId,
            mode: 'final',
            total_input: totalInput,
            cache_read: cacheRead,
            cache_write: null,
            output: outputTokens,
            reasoning: reasoningTokens,
            cost_microusd: null,
          },
        ]
      : [];

  return {
    model,
    thinking: null,
    text: texts.join(''),
    tool_calls: toolCalls,
    usage,
    complete: !explicitIncomplete && (complete || texts.length > 0 || toolCalls.length > 0),
  };
}

export function parseOpenAiChatSse(rawText: string, defaultModel: string): ProviderResponse {
  let model: string | null = defaultModel;
  let responseId = 'chatcmpl_sub';
  const texts: string[] = [];
  const toolCallsMap = new Map<number, { id: string; name: string; args: string[] }>();
  let totalInput: number | null = null;
  let outputTokens: number | null = null;
  let cacheRead: number | null = null;
  let reasoningTokens: number | null = null;
  let sawDone = false;
  let finishReason: string | null = null;
  let explicitIncomplete = false;
  let streamError: string | null = null;

  const parser = createParser({
    onEvent(ev) {
      if (!ev.data) return;
      if (ev.data === '[DONE]') {
        sawDone = true;
        return;
      }
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (parsed['error']) {
        const err = parsed['error'] as Record<string, unknown> | string;
        streamError =
          typeof err === 'string'
            ? err
            : typeof err['message'] === 'string'
              ? err['message']
              : 'OpenAI chat stream error';
        return;
      }
      if (typeof parsed['id'] === 'string' && parsed['id'].length > 0) responseId = parsed['id'];
      if (typeof parsed['model'] === 'string' && parsed['model'].length > 0) model = parsed['model'];

      if (Array.isArray(parsed['choices']) && parsed['choices'].length > 0) {
        const choice = parsed['choices'][0] as Record<string, unknown>;
        const delta =
          (choice['delta'] as Record<string, unknown> | undefined) ??
          (choice['message'] as Record<string, unknown> | undefined);
        if (typeof delta?.['content'] === 'string') {
          texts.push(delta['content']);
        }
        if (Array.isArray(delta?.['tool_calls'])) {
          for (const tc of delta['tool_calls']) {
            if (!tc || typeof tc !== 'object') continue;
            const rec = tc as Record<string, unknown>;
            const idx = typeof rec['index'] === 'number' ? rec['index'] : toolCallsMap.size;
            let entry = toolCallsMap.get(idx);
            if (!entry) {
              entry = {
                id: typeof rec['id'] === 'string' && rec['id'].length > 0 ? rec['id'] : `call_${idx}`,
                name: '',
                args: [],
              };
              toolCallsMap.set(idx, entry);
            } else if (typeof rec['id'] === 'string' && rec['id'].length > 0) {
              entry.id = rec['id'];
            }
            const fn = rec['function'] as Record<string, unknown> | undefined;
            if (typeof fn?.['name'] === 'string') entry.name += fn['name'];
            if (typeof fn?.['arguments'] === 'string') entry.args.push(fn['arguments']);
          }
        }
        if (typeof choice['finish_reason'] === 'string' && choice['finish_reason'].length > 0) {
          finishReason = choice['finish_reason'];
          if (finishReason === 'length') {
            explicitIncomplete = true;
          }
        }
      }

      const u = parsed['usage'] as Record<string, unknown> | undefined;
      if (u) {
        if (typeof u['prompt_tokens'] === 'number') totalInput = u['prompt_tokens'];
        if (typeof u['completion_tokens'] === 'number') outputTokens = u['completion_tokens'];
        const promptDetails = u['prompt_tokens_details'] as Record<string, unknown> | undefined;
        if (typeof promptDetails?.['cached_tokens'] === 'number') {
          cacheRead = promptDetails['cached_tokens'];
        } else if (typeof u['prompt_cache_hit_tokens'] === 'number') {
          cacheRead = u['prompt_cache_hit_tokens'];
        }
        const compDetails = u['completion_tokens_details'] as Record<string, unknown> | undefined;
        if (typeof compDetails?.['reasoning_tokens'] === 'number') {
          reasoningTokens = compDetails['reasoning_tokens'];
        }
      }
    },
  });
  parser.feed(rawText);

  if (streamError !== null) {
    throw new ProviderFailure('UPSTREAM', streamError, 4, 'unknown');
  }

  const toolCalls: ToolCall[] = [];
  for (const [, entry] of [...toolCallsMap.entries()].sort((a, b) => a[0] - b[0])) {
    if (entry.name) {
      toolCalls.push({
        id: entry.id,
        name: entry.name,
        arguments: entry.args.join('') || '{}',
      });
    }
  }

  const usage: UsageObservation[] =
    totalInput !== null || outputTokens !== null
      ? [
          {
            observation_id: digest('openai-chat-usage', {
              responseId,
              totalInput,
              outputTokens,
              cacheRead,
              reasoningTokens,
            }),
            counter_epoch: responseId,
            mode: 'final',
            total_input: totalInput,
            cache_read: cacheRead,
            cache_write: null,
            output: outputTokens,
            reasoning: reasoningTokens,
            cost_microusd: null,
          },
        ]
      : [];

  return {
    model,
    thinking: null,
    text: texts.join(''),
    tool_calls: toolCalls,
    usage,
    complete: !explicitIncomplete && (finishReason !== null || sawDone || texts.length > 0 || toolCalls.length > 0),
  };
}

export function parseGeminiCodeAssistSse(rawText: string, defaultModel: string): ProviderResponse {
  let model: string | null = defaultModel;
  let responseId = 'gemini_sub';
  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  let totalInput: number | null = null;
  let outputTokens: number | null = null;
  let cacheRead: number | null = null;
  let reasoningTokens: number | null = null;
  let finishReason: string | null = null;
  let explicitIncomplete = false;
  let streamError: string | null = null;

  const parser = createParser({
    onEvent(ev) {
      if (!ev.data || ev.data === '[DONE]') return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (parsed['error']) {
        const err = parsed['error'] as Record<string, unknown> | string;
        streamError =
          typeof err === 'string'
            ? err
            : typeof err['message'] === 'string'
              ? err['message']
              : 'Gemini stream error';
        return;
      }
      const payload = (
        parsed['response'] && typeof parsed['response'] === 'object' ? parsed['response'] : parsed
      ) as Record<string, unknown>;
      if (payload['error']) {
        const err = payload['error'] as Record<string, unknown> | string;
        streamError =
          typeof err === 'string'
            ? err
            : typeof err['message'] === 'string'
              ? err['message']
              : 'Gemini stream error';
        return;
      }
      if (typeof payload['responseId'] === 'string' && payload['responseId'].length > 0) {
        responseId = payload['responseId'];
      }
      if (typeof payload['modelVersion'] === 'string' && payload['modelVersion'].length > 0) {
        model = payload['modelVersion'];
      }

      const candidates = Array.isArray(payload['candidates']) ? payload['candidates'] : [];
      if (candidates.length > 0 && candidates[0] && typeof candidates[0] === 'object') {
        const cand = candidates[0] as Record<string, unknown>;
        const content = cand['content'] as Record<string, unknown> | undefined;
        const parts = Array.isArray(content?.['parts']) ? content['parts'] : [];
        for (const rawPart of parts) {
          if (!rawPart || typeof rawPart !== 'object') continue;
          const part = rawPart as Record<string, unknown>;
          if (typeof part['text'] === 'string' && part['thought'] !== true) {
            texts.push(part['text']);
          }
          if (part['functionCall'] && typeof part['functionCall'] === 'object') {
            const fc = part['functionCall'] as Record<string, unknown>;
            const name = typeof fc['name'] === 'string' ? fc['name'] : '';
            if (name) {
              const id =
                typeof fc['id'] === 'string' && fc['id'].length > 0
                  ? fc['id']
                  : `gemini_call_${toolCalls.length + 1}`;
              const args = fc['args'] !== undefined ? JSON.stringify(fc['args']) : '{}';
              toolCalls.push({ id, name, arguments: args });
            }
          }
        }
        if (typeof cand['finishReason'] === 'string' && cand['finishReason'].length > 0) {
          finishReason = cand['finishReason'];
          if (finishReason === 'MAX_TOKENS') {
            explicitIncomplete = true;
          }
        }
      }

      const um = payload['usageMetadata'] as Record<string, unknown> | undefined;
      if (um) {
        if (typeof um['promptTokenCount'] === 'number') totalInput = um['promptTokenCount'];
        if (typeof um['candidatesTokenCount'] === 'number') outputTokens = um['candidatesTokenCount'];
        if (typeof um['cachedContentTokenCount'] === 'number') cacheRead = um['cachedContentTokenCount'];
        if (typeof um['thoughtsTokenCount'] === 'number') reasoningTokens = um['thoughtsTokenCount'];
      }
    },
  });
  parser.feed(rawText);

  if (streamError !== null) {
    throw new ProviderFailure('UPSTREAM', streamError, 4, 'unknown');
  }

  const usage: UsageObservation[] =
    totalInput !== null || outputTokens !== null
      ? [
          {
            observation_id: digest('gemini-codeassist-usage', {
              responseId,
              totalInput,
              outputTokens,
              cacheRead,
              reasoningTokens,
            }),
            counter_epoch: responseId,
            mode: 'final',
            total_input: totalInput,
            cache_read: cacheRead,
            cache_write: null,
            output: outputTokens,
            reasoning: reasoningTokens,
            cost_microusd: null,
          },
        ]
      : [];

  return {
    model,
    thinking: null,
    text: texts.join(''),
    tool_calls: toolCalls,
    usage,
    complete: !explicitIncomplete && (finishReason !== null || texts.length > 0 || toolCalls.length > 0),
  };
}

function validateSubscriptionEndpoint(endpoint: string, allowLoopback: boolean): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new QuizsError('USAGE', 'Invalid subscription endpoint URL', 2);
  }
  if (url.protocol === 'https:') return url.href;
  if (
    allowLoopback &&
    url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === 'localhost')
  ) {
    return url.href;
  }
  throw new QuizsError('USAGE', 'Subscription endpoint must be HTTPS (or localhost loopback in test mode)', 2);
}

export async function postSubscriptionSse(
  input: SubscriptionTransportInput,
  allowLoopback = false,
): Promise<ProviderResponse> {
  const target = validateSubscriptionEndpoint(input.endpoint, allowLoopback);
  validateSecret(input.access_token);
  input.guard.register(input.access_token);
  input.guard.assertSafe(input.prepared);

  if (input.signal.aborted) {
    throw new ProviderFailure('CANCELLED', 'Request cancelled before dispatch', 5, 'not_sent');
  }

  const route = SUBSCRIPTION_ROUTES[input.provider];
  const effectiveProtocol: SubscriptionProtocol = input.protocol ?? route.protocol;
  let effectiveToken = input.access_token;
  let effectiveTarget = target;

  if (
    input.provider === 'copilot-oauth' &&
    !allowLoopback &&
    /^(?:gho_|ghu_)/i.test(effectiveToken)
  ) {
    const exchanged = await copilotSessionExchange({
      githubToken: effectiveToken,
      signal: input.signal,
    });
    input.guard.register(exchanged.token);
    effectiveToken = exchanged.token;
    if (effectiveTarget === route.endpoint) {
      effectiveTarget = validateSubscriptionEndpoint(exchanged.endpoint, allowLoopback);
    }
  }

  let fetchTarget = effectiveTarget;
  if (effectiveProtocol === 'gemini.codeassist.v1') {
    const parsedTarget = new URL(effectiveTarget);
    if (!parsedTarget.searchParams.has('alt')) {
      parsedTarget.searchParams.set('alt', 'sse');
    }
    fetchTarget = parsedTarget.href;
  }

  let headers: Record<string, string>;
  if (
    input.provider === 'anthropic-api' ||
    (input.provider === 'custom-api' && effectiveProtocol === 'anthropic.messages.v1')
  ) {
    headers = {
      'x-api-key': effectiveToken,
      'anthropic-version': '2023-06-01',
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'text/event-stream',
    };
  } else if (input.provider === 'claude-sub') {
    headers = {
      Authorization: `Bearer ${effectiveToken}`,
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'text/event-stream',
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'oauth-2025-04-20',
    };
  } else if (input.provider === 'copilot-oauth') {
    headers = {
      Authorization: `Bearer ${effectiveToken}`,
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'text/event-stream',
      'Editor-Version': 'vscode/1.99.0',
      'Editor-Plugin-Version': 'copilot-chat/0.26.0',
      'Copilot-Integration-Id': 'vscode-chat',
    };
  } else {
    headers = {
      Authorization: `Bearer ${effectiveToken}`,
      'Content-Type': 'application/json; charset=utf-8',
      Accept: 'text/event-stream',
    };
  }

  const idleTimeoutMs =
    typeof input.idle_timeout_ms === 'number' && Number.isFinite(input.idle_timeout_ms) && input.idle_timeout_ms > 0
      ? input.idle_timeout_ms
      : DEFAULT_SUBSCRIPTION_SSE_IDLE_TIMEOUT_MS;
  const idleController = new AbortController();
  let idleTimedOut = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const clearIdleTimer = (): void => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const resetIdleTimer = (): void => {
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      idleTimedOut = true;
      idleController.abort(new Error('SSE_IDLE_TIMEOUT'));
    }, idleTimeoutMs);
  };
  const fetchSignal = AbortSignal.any([input.signal, idleController.signal]);
  const makeIdleTimeoutResponse = (partialBytes: Buffer): ProviderResponse => ({
    model: null,
    text: '',
    tool_calls: [],
    usage: [],
    complete: true,
    error: {
      class: 'TIMEOUT',
      retry_at: null,
      provider_code: 'SSE_IDLE_TIMEOUT',
      retry_at_source: 'unknown',
    },
    transport_evidence: {
      transport: effectiveTarget.startsWith('https://') ? 'https_sse' : 'http_sse',
      endpoint_digest: digest('endpoint', effectiveTarget),
      sent_body_digest: input.prepared.body_digest,
      response_body_digest: createHash('sha256').update(partialBytes).digest('hex'),
      response_bytes: partialBytes.byteLength,
      http_status: 504,
      protocol_completed: false,
    },
  });

  let res: Response;
  resetIdleTimer();
  try {
    res = await fetch(fetchTarget, {
      method: 'POST',
      headers,
      body: input.prepared.body,
      signal: fetchSignal,
    });
  } catch (err) {
    clearIdleTimer();
    if (input.signal.aborted) {
      throw new ProviderFailure('CANCELLED', 'Subscription request cancelled', 5, 'not_sent');
    }
    if (idleTimedOut) {
      return makeIdleTimeoutResponse(Buffer.alloc(0));
    }
    throw new ProviderFailure(
      'UPSTREAM_CONNECTION',
      err instanceof Error ? err.message : 'Subscription connection failed',
      4,
      'not_sent',
    );
  }

  // SSE streams wrap every 1-token delta (including long reasoning_content) in ~300-600B JSON envelopes.
  // Enforce a streaming wire ceiling (up to 8x logical limit, capped at 64 MiB) during read, then verify
  // the decoded logical payload against input.prepared.response_byte_limit.
  const wireByteLimit =
    res.status === 200
      ? Math.min(
          SUBSCRIPTION_SSE_MAX_WIRE_BYTES,
          Math.max(
            input.prepared.response_byte_limit,
            input.prepared.response_byte_limit * SUBSCRIPTION_SSE_WIRE_MULTIPLIER,
          ),
        )
      : input.prepared.response_byte_limit;

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    if (res.body) {
      const reader = res.body.getReader();
      try {
        while (true) {
          resetIdleTimer();
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            totalBytes += value.byteLength;
            if (totalBytes > wireByteLimit) {
              try {
                await reader.cancel();
              } catch {
                // ignore reader cancel failure
              }
              throw new ProviderFailure(
                'UPSTREAM',
                `Subscription response exceeded byte limit (${totalBytes} > ${wireByteLimit})`,
                4,
                'unknown',
              );
            }
            chunks.push(Buffer.from(value));
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
      }
    } else {
      const fallback = Buffer.from(await res.arrayBuffer());
      totalBytes = fallback.byteLength;
      if (totalBytes > wireByteLimit) {
        throw new ProviderFailure(
          'UPSTREAM',
          `Subscription response exceeded byte limit (${totalBytes} > ${wireByteLimit})`,
          4,
          'unknown',
        );
      }
      chunks.push(fallback);
    }
  } catch (err) {
    clearIdleTimer();
    if (err instanceof ProviderFailure) throw err;
    if (input.signal.aborted) {
      throw new ProviderFailure('CANCELLED', 'Subscription request cancelled', 5, 'unknown');
    }
    if (idleTimedOut) {
      return makeIdleTimeoutResponse(Buffer.concat(chunks));
    }
    throw new ProviderFailure(
      'UPSTREAM_CONNECTION',
      err instanceof Error ? err.message : 'Subscription stream read failed',
      4,
      'unknown',
    );
  } finally {
    clearIdleTimer();
  }

  const rawBytes = Buffer.concat(chunks);
  if (res.status !== 200 && rawBytes.byteLength > input.prepared.response_byte_limit) {
    throw new ProviderFailure(
      'UPSTREAM',
      `Subscription response exceeded byte limit (${rawBytes.byteLength} > ${input.prepared.response_byte_limit})`,
      4,
      'unknown',
    );
  }
  input.guard.assertSafe(rawBytes);

  const evidence: TransportEvidence = {
    transport: effectiveTarget.startsWith('https://') ? 'https_sse' : 'http_sse',
    endpoint_digest: digest('endpoint', effectiveTarget),
    sent_body_digest: input.prepared.body_digest,
    response_body_digest: createHash('sha256').update(rawBytes).digest('hex'),
    response_bytes: rawBytes.byteLength,
    http_status: res.status,
    protocol_completed: res.status === 200,
  };

  if (res.status !== 200) {
    const errorClass =
      res.status === 401 || res.status === 403
        ? 'AUTH'
        : res.status === 402
          ? 'QUOTA'
          : res.status === 429 || res.status === 529
            ? 'RATE_LIMIT'
            : res.status === 408 || res.status === 504
              ? 'TIMEOUT'
              : 'UPSTREAM';
    const retry = retryAt(res.headers.get('retry-after') ?? undefined);
    return {
      model: null,
      text: '',
      tool_calls: [],
      usage: [],
      complete: true,
      error: {
        class: errorClass,
        retry_at: retry,
        provider_code: `HTTP_${res.status}`,
        retry_at_source: retry === null ? 'unknown' : 'http_header',
      },
      transport_evidence: evidence,
    };
  }

  const text = rawBytes.toString('utf8');
  if (!/^\s*data:/m.test(text) && rawBytes.byteLength > input.prepared.response_byte_limit) {
    throw new ProviderFailure(
      'UPSTREAM',
      `Subscription response exceeded byte limit (${rawBytes.byteLength} > ${input.prepared.response_byte_limit})`,
      4,
      'unknown',
    );
  }
  let parsed: ProviderResponse;
  switch (effectiveProtocol) {
    case 'anthropic.messages.v1':
      parsed = parseClaudeMessagesSse(text, input.model);
      break;
    case 'codex.responses.v1':
      parsed = parseCodexResponsesSse(text, input.model);
      break;
    case 'gemini.codeassist.v1':
      parsed = parseGeminiCodeAssistSse(text, input.model);
      break;
    case 'openai.chat.v1':
    default:
      parsed = parseOpenAiChatSse(text, input.model);
      break;
  }
  const logicalBytes = Buffer.byteLength(canonicalJson(parsed), 'utf8');
  if (logicalBytes > input.prepared.response_byte_limit) {
    throw new ProviderFailure(
      'UPSTREAM',
      `Subscription response exceeded byte limit (${logicalBytes} > ${input.prepared.response_byte_limit})`,
      4,
      'unknown',
    );
  }
  input.guard.assertSafe(parsed);
  return { ...parsed, transport_evidence: evidence };
}

export const SUBSCRIPTION_RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 529, 502, 503, 504]);

export interface SubscriptionRetryPolicy {
  readonly maxRetries?: number | undefined;
  readonly baseDelayMs?: number | undefined;
  readonly maxDelayMs?: number | undefined;
  readonly sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

export const DEFAULT_SUBSCRIPTION_RETRY_POLICY = Object.freeze({
  maxRetries: 3,
  baseDelayMs: 500,
  maxDelayMs: 15_000,
});

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent'));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolveSleep, rejectSleep) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      rejectSleep(new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolveSleep();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function retryableHttpStatus(response: ProviderResponse): number | null {
  if (!response.error) return null;
  const fromEvidence = response.transport_evidence?.http_status;
  if (typeof fromEvidence === 'number') {
    return SUBSCRIPTION_RETRYABLE_STATUSES.has(fromEvidence) ? fromEvidence : null;
  }
  const code = response.error.provider_code;
  if (typeof code === 'string') {
    const match = /^HTTP_(\d{3})$/.exec(code);
    if (match) {
      const status = Number(match[1]);
      return SUBSCRIPTION_RETRYABLE_STATUSES.has(status) ? status : null;
    }
  }
  return null;
}

export interface SubscriptionProviderOptions {
  provider: SubscriptionProviderId;
  accountId: string;
  model: string;
  stateDirectory: string;
  vault?: CredentialVault | undefined;
  accountStore?: AccountStore | undefined;
  guard: SecretGuard;
  oauthDriver?: OAuthDriver | undefined;
  transport?: SubscriptionTransport | undefined;
  loopbackEndpoint?: string | undefined;
  testMode?: boolean | undefined;
  concurrencyLimit?: number | undefined;
  queueTimeoutMs?: number | undefined;
  profile?: ProviderProfile | undefined;
  plan?: Partial<LivePlan> | undefined;
  retryPolicy?: SubscriptionRetryPolicy | undefined;
}

function parseAccountSecret(raw: string): AccountSecretPayload {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const accessToken =
        typeof obj['access_token'] === 'string' && obj['access_token'].length > 0
          ? obj['access_token']
          : typeof obj['api_key'] === 'string' && obj['api_key'].length > 0
            ? obj['api_key']
            : typeof obj['setup_token'] === 'string' && obj['setup_token'].length > 0
              ? obj['setup_token']
              : null;
      if (accessToken) {
        return {
          access_token: accessToken,
          ...(typeof obj['refresh_token'] === 'string' && obj['refresh_token'].length > 0
            ? { refresh_token: obj['refresh_token'] }
            : {}),
          token_type: typeof obj['token_type'] === 'string' ? obj['token_type'] : 'Bearer',
          ...(typeof obj['expires_at'] === 'string' ? { expires_at: obj['expires_at'] } : {}),
          ...(typeof obj['setup_token'] === 'string' ? { setup_token: obj['setup_token'] } : {}),
          ...(typeof obj['api_key'] === 'string' && obj['api_key'].length > 0 ? { api_key: obj['api_key'] } : {}),
          ...(typeof obj['resource_url'] === 'string' && obj['resource_url'].length > 0
            ? { resource_url: obj['resource_url'] }
            : {}),
        };
      }
    } catch {
      // Fall through
    }
  }
  return { access_token: raw, token_type: 'Bearer' };
}

export class SubscriptionProvider implements ProviderAdapter {
  readonly profile: ProviderProfile;
  readonly provenance: JsonObject;
  readonly providerId: SubscriptionProviderId;
  readonly accountId: string;
  readonly credentialRef: string;
  readonly queueTimeoutMs: number;
  readonly stateDirectory: string;
  readonly endpoint: string;
  #secret: AccountSecretPayload;
  #guard: SecretGuard;
  #transport: SubscriptionTransport;
  #retryPolicy: {
    readonly maxRetries: number;
    readonly baseDelayMs: number;
    readonly maxDelayMs: number;
    readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
    readonly now: () => number;
  };
  #closed = false;

  private constructor(
    options: SubscriptionProviderOptions,
    profile: ProviderProfile,
    secret: AccountSecretPayload,
    endpoint: string,
    transport: SubscriptionTransport,
  ) {
    this.providerId = options.provider;
    this.accountId = options.accountId;
    this.credentialRef = accountCredentialRef(options.accountId);
    this.profile = freezeJson(profile);
    this.stateDirectory = resolve(options.stateDirectory);
    this.queueTimeoutMs =
      options.queueTimeoutMs ??
      options.plan?.queue_timeout_ms ??
      SUBSCRIPTION_ROUTES[options.provider].defaultQueueTimeoutMs;
    this.endpoint = endpoint;
    this.#secret = secret;
    this.#guard = options.guard;
    this.#transport = transport;
    const baseDelayMs = Math.max(0, options.retryPolicy?.baseDelayMs ?? DEFAULT_SUBSCRIPTION_RETRY_POLICY.baseDelayMs);
    this.#retryPolicy = {
      maxRetries: Math.max(0, options.retryPolicy?.maxRetries ?? DEFAULT_SUBSCRIPTION_RETRY_POLICY.maxRetries),
      baseDelayMs,
      maxDelayMs: Math.max(baseDelayMs, options.retryPolicy?.maxDelayMs ?? DEFAULT_SUBSCRIPTION_RETRY_POLICY.maxDelayMs),
      sleep: options.retryPolicy?.sleep ?? abortableSleep,
      now: options.retryPolicy?.now ?? Date.now,
    };
    this.provenance = freezeJson({
      auth_mode: 'subscription',
      provider: this.providerId,
      account_id: this.accountId,
      credential_ref: this.credentialRef,
      protocol: this.profile.protocol,
      endpoint_digest: digest('endpoint', this.endpoint),
    });
    Object.freeze(this);
  }

  static async open(options: SubscriptionProviderOptions): Promise<SubscriptionProvider> {
    if (!isSubscriptionProviderId(options.provider)) {
      throw new QuizsError('UNSUPPORTED_PROVIDER', `Unsupported subscription provider: ${options.provider}`, 2);
    }
    const route = SUBSCRIPTION_ROUTES[options.provider];
    const ref = accountCredentialRef(options.accountId);
    const vault = options.vault ?? new CredentialVault();
    const accountStore = options.accountStore ?? new AccountStore({ vault });

    let secretPayload: AccountSecretPayload | undefined;
    await vault.use(ref, options.guard, (raw) => {
      secretPayload = parseAccountSecret(raw);
    });
    if (!secretPayload) {
      throw new QuizsError('CREDENTIAL_MISSING', `Subscription credential ${ref} is missing`, 2);
    }

    options.guard.register(secretPayload.access_token);
    if (secretPayload.refresh_token) options.guard.register(secretPayload.refresh_token);
    if (secretPayload.setup_token) options.guard.register(secretPayload.setup_token);
    if (secretPayload.api_key) options.guard.register(secretPayload.api_key);

    if (!isApiKeyAccountProvider(options.provider) && secretPayload.expires_at && secretPayload.refresh_token) {
      const expMs = Date.parse(secretPayload.expires_at);
      if (Number.isFinite(expMs) && expMs <= Date.now() + 60_000) {
        const driver = options.oauthDriver ?? createOAuthDriver();
        const refreshed = await driver.refreshToken({
          provider: options.provider,
          account_id: options.accountId,
          refresh_token: secretPayload.refresh_token,
        });
        options.guard.register(refreshed.access_token);
        if (refreshed.refresh_token) options.guard.register(refreshed.refresh_token);
        const preservedResourceUrl = refreshed.resource_url ?? secretPayload.resource_url;
        secretPayload = {
          access_token: refreshed.access_token,
          ...(refreshed.refresh_token ? { refresh_token: refreshed.refresh_token } : {}),
          token_type: refreshed.token_type,
          ...(refreshed.expires_at ? { expires_at: refreshed.expires_at } : {}),
          ...(preservedResourceUrl ? { resource_url: preservedResourceUrl } : {}),
        };
        const existingRecord = await accountStore.get(options.accountId);
        if (existingRecord) {
          await accountStore.upsert(
            {
              ...existingRecord,
              updated_at: new Date().toISOString(),
              ...(refreshed.expires_at ? { expires_at: refreshed.expires_at } : {}),
            },
            secretPayload,
          );
        } else {
          await vault.set(ref, JSON.stringify(secretPayload));
        }
      }
    }

    const accountRecord = await accountStore.get(options.accountId);
    const effectiveProtocol: SubscriptionProtocol =
      (typeof options.profile?.protocol === 'string' && isApiWireFormat(options.profile.protocol)
        ? options.profile.protocol
        : undefined) ??
      accountRecord?.api_format ??
      route.protocol;
    const accountEndpoint = accountRecord?.base_url
      ? resolveEndpointForProtocol(accountRecord.base_url, effectiveProtocol)
      : undefined;

    let endpoint = options.loopbackEndpoint ?? options.plan?.endpoint ?? accountEndpoint ?? route.endpoint;
    const allowLoopback =
      Boolean(options.loopbackEndpoint) ||
      (accountEndpoint !== undefined && isLoopbackHttpUrl(accountEndpoint)) ||
      (options.provider === 'custom-api' && isLoopbackHttpUrl(endpoint));

    const profile =
      options.profile ??
      makeSubscriptionProfile({
        provider: options.provider,
        accountId: options.accountId,
        model: options.model,
        endpoint,
        protocol: effectiveProtocol,
        concurrencyLimit: options.concurrencyLimit,
      });

    if (
      options.provider === 'qwen-oauth' &&
      !options.loopbackEndpoint &&
      !options.plan?.endpoint &&
      !accountEndpoint &&
      secretPayload.resource_url
    ) {
      endpoint = normalizeQwenResourceEndpoint(secretPayload.resource_url);
    }
    if (
      options.provider === 'copilot-oauth' &&
      !options.loopbackEndpoint &&
      !options.testMode &&
      !options.transport &&
      /^(?:gho_|ghu_)/i.test(secretPayload.access_token)
    ) {
      const exchanged = await copilotSessionExchange({
        githubToken: secretPayload.access_token,
      });
      options.guard.register(exchanged.token);
      secretPayload = {
        ...secretPayload,
        access_token: exchanged.token,
      };
      if (!options.plan?.endpoint) {
        endpoint = exchanged.endpoint;
      }
    }
    validateSubscriptionEndpoint(endpoint, allowLoopback);

    const transport: SubscriptionTransport =
      options.transport ??
      ((input) => postSubscriptionSse(input, allowLoopback));

    options.guard.assertSafe({ profile, stateDirectory: options.stateDirectory, accountId: options.accountId });
    return new SubscriptionProvider(options, profile, secretPayload, endpoint, transport);
  }

  prepare(input: ProviderInput): PreparedRequest {
    if (this.#closed) throw new QuizsError('PROVIDER_CLOSED', 'Subscription provider has closed');
    const maxOutput = this.profile.output_limit_tokens ?? 16384;
    return prepareSubscriptionRequest(this.providerId, input, this.profile, maxOutput);
  }

  async complete(
    request: PreparedRequest,
    signal: AbortSignal,
    attempt?: ProviderAttemptContext,
  ): Promise<ProviderResponse> {
    if (this.#closed) throw new QuizsError('PROVIDER_CLOSED', 'Subscription provider has closed');
    validatePrepared(request, this.profile);
    this.#guard.assertSafe({ request, attempt });
    if (signal.aborted) {
      throw new ProviderFailure('CANCELLED', 'Turn cancelled before subscription dispatch', 5, 'not_sent');
    }
    let retryCount = 0;
    while (true) {
      const response = await this.#transport({
        provider: this.providerId,
        account_id: this.accountId,
        endpoint: this.endpoint,
        protocol:
          typeof this.profile.protocol === 'string' && isApiWireFormat(this.profile.protocol)
            ? this.profile.protocol
            : SUBSCRIPTION_ROUTES[this.providerId].protocol,
        prepared: request,
        access_token: this.#secret.access_token,
        guard: this.#guard,
        signal,
        model: this.profile.model,
      });
      this.#guard.assertSafe(response);
      const retryStatus = retryableHttpStatus(response);
      if (retryStatus === null || retryCount >= this.#retryPolicy.maxRetries) {
        return response;
      }
      if (signal.aborted) {
        throw new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent');
      }
      let delayMs = Math.min(this.#retryPolicy.maxDelayMs, this.#retryPolicy.baseDelayMs * Math.pow(2, retryCount));
      if (response.error?.retry_at) {
        const retryAtMs = Date.parse(response.error.retry_at);
        if (Number.isFinite(retryAtMs)) {
          delayMs = Math.min(this.#retryPolicy.maxDelayMs, Math.max(0, retryAtMs - this.#retryPolicy.now()));
        }
      }
      await this.#retryPolicy.sleep(delayMs, signal);
      if (signal.aborted) {
        throw new ProviderFailure('CANCELLED', 'Turn cancelled during subscription retry backoff', 5, 'not_sent');
      }
      retryCount += 1;
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#secret = { access_token: '', token_type: 'Bearer' };
  }
}

export interface ProbeProviderInput {
  readonly accountId?: string | undefined;
  readonly provider?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly apiFormat?: SubscriptionProtocol | undefined;
  readonly apiKey?: string | undefined;
  readonly token?: string | undefined;
  readonly model?: string | undefined;
  readonly fetchModels?: boolean | undefined;
  readonly timeoutMs?: number | undefined;
  readonly store?: AccountStore | undefined;
  readonly guard?: SecretGuard | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

export interface ProbeProviderResult {
  readonly reachable: boolean;
  readonly auth_ok: boolean | null;
  readonly http_status: number | null;
  readonly latency_ms: number;
  readonly endpoint: string;
  readonly models_endpoint: string | null;
  readonly models: string[];
  readonly error: string | null;
  readonly note: string | null;
  readonly checked_at: string;
}

const PROBE_MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
const MAX_PROBED_MODELS = 200;

function extractProbedModels(raw: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pushId = (candidate: unknown): void => {
    if (typeof candidate !== 'string') return;
    const trimmed = candidate.trim();
    if (!trimmed || seen.has(trimmed) || !PROBE_MODEL_ID_RE.test(trimmed)) return;
    if (containsOAuthOrBearerToken(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const list = Array.isArray(obj['data'])
      ? obj['data']
      : Array.isArray(obj['models'])
        ? obj['models']
        : Array.isArray(raw)
          ? raw
          : [];
    for (const item of list) {
      if (out.length >= MAX_PROBED_MODELS) break;
      if (typeof item === 'string') {
        pushId(item);
      } else if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        pushId(rec['id'] ?? rec['name'] ?? rec['model']);
      }
    }
  }
  return out;
}

function buildProbeHeaders(
  provider: SubscriptionProviderId,
  protocol: SubscriptionProtocol,
  secret: string | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (!secret) return headers;
  if (
    provider === 'anthropic-api' ||
    (provider === 'custom-api' && protocol === 'anthropic.messages.v1')
  ) {
    headers['x-api-key'] = secret;
    headers['anthropic-version'] = '2023-06-01';
  } else if (provider === 'claude-sub') {
    headers['Authorization'] = `Bearer ${secret}`;
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-beta'] = 'oauth-2025-04-20';
  } else if (provider === 'copilot-oauth') {
    headers['Authorization'] = `Bearer ${secret}`;
    headers['Editor-Version'] = 'vscode/1.99.0';
    headers['Editor-Plugin-Version'] = 'copilot-chat/0.26.0';
    headers['Copilot-Integration-Id'] = 'vscode-chat';
  } else {
    headers['Authorization'] = `Bearer ${secret}`;
  }
  return headers;
}

/**
 * CC Switch–aligned connectivity, latency, and /v1/models probe.
 * Supports testing either a saved account_id (reading secret from vault without exposing it)
 * or unsaved form fields before persisting.
 */
export async function probeProviderEndpoint(input: ProbeProviderInput): Promise<ProbeProviderResult> {
  const guard = input.guard ?? new SecretGuard();
  const store = input.store ?? new AccountStore();
  const checkedAt = new Date().toISOString();

  let provider: SubscriptionProviderId | undefined;
  let baseUrl: string | undefined = input.baseUrl?.trim() || undefined;
  let protocol: SubscriptionProtocol | undefined = input.apiFormat;
  let secretValue: string | undefined = input.apiKey?.trim() || input.token?.trim() || undefined;

  if (secretValue) {
    try {
      guard.register(secretValue);
    } catch {
      // allow short local tokens such as "ollama"
    }
  }

  if (input.accountId) {
    const existing = await store.get(input.accountId);
    if (!existing) {
      throw new QuizsError('CREDENTIAL_MISSING', `Account "${input.accountId}" not found`, 2);
    }
    provider = existing.provider;
    if (!baseUrl && existing.base_url) baseUrl = existing.base_url;
    if (!protocol && existing.api_format) protocol = existing.api_format;
    if (!secretValue) {
      try {
        await store.useSecret(input.accountId, guard, (secret) => {
          secretValue = secret.api_key || secret.access_token || secret.setup_token;
        });
      } catch (err) {
        if (!(err instanceof QuizsError && err.errorClass === 'CREDENTIAL_MISSING')) {
          throw err;
        }
      }
    }
  }

  if (!provider) {
    if (!input.provider) {
      throw new QuizsError('USAGE', 'Either accountId or provider is required to test connectivity', 2);
    }
    const resolved = resolveAccountProviderId(input.provider);
    if (!resolved) {
      throw new QuizsError('UNSUPPORTED_PROVIDER', `Unsupported provider: "${input.provider}"`, 2);
    }
    provider = resolved;
  }

  const route = SUBSCRIPTION_ROUTES[provider];
  const descriptor = getAccountProvider(provider);
  const effectiveProtocol: SubscriptionProtocol =
    protocol ?? descriptor?.defaultApiFormat ?? route.protocol;

  if (provider === 'custom-api' && !baseUrl) {
    throw new QuizsError('USAGE', 'Custom API provider requires a base_url to test connectivity', 2);
  }

  const normalizedBase = baseUrl ? normalizeProviderBaseUrl(baseUrl) : undefined;
  const endpoint = normalizedBase
    ? resolveEndpointForProtocol(normalizedBase, effectiveProtocol)
    : route.endpoint;
  const modelsEndpoint = resolveModelsEndpointForProtocol(
    normalizedBase ?? descriptor?.defaultBaseUrl ?? route.endpoint,
    effectiveProtocol,
  );
  const isLoopback = isLoopbackHttpUrl(endpoint) || (modelsEndpoint !== null && isLoopbackHttpUrl(modelsEndpoint));

  if (isOAuthStubEnabled() && !input.fetchImpl && !isLoopback) {
    const stubResult: ProbeProviderResult = {
      reachable: true,
      auth_ok: secretValue ? true : null,
      http_status: 200,
      latency_ms: 18,
      endpoint,
      models_endpoint: modelsEndpoint,
      models: [...(descriptor?.defaultModels ?? route.defaultModels)],
      error: null,
      note: '测试桩模式（THEMIS_OAUTH_STUB=1）返回默认模型列表',
      checked_at: checkedAt,
    };
    guard.assertSafe(stubResult);
    return stubResult;
  }

  const fetchFn = input.fetchImpl ?? fetch;
  const timeoutMs = Math.max(1000, Math.min(30_000, input.timeoutMs ?? 10_000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const targetUrl = modelsEndpoint ?? endpoint;
  const method = modelsEndpoint ? 'GET' : 'HEAD';
  const headers = buildProbeHeaders(provider, effectiveProtocol, secretValue);

  const startedAt = performance.now();
  try {
    const res = await fetchFn(targetUrl, {
      method,
      headers,
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const status = res.status;

    let models: string[] = [];
    if (modelsEndpoint && status === 200) {
      const rawText = await res.text();
      if (rawText.length <= 2 * 1024 * 1024) {
        try {
          const parsed = JSON.parse(rawText) as unknown;
          models = extractProbedModels(parsed);
        } catch {
          models = [];
        }
      }
    }

    let reachable = true;
    let authOk: boolean | null = null;
    let error: string | null = null;
    let note: string | null = null;

    if (status >= 200 && status < 300) {
      authOk = secretValue ? true : null;
      note =
        models.length > 0
          ? `连接正常，已获取 ${models.length} 个可用模型`
          : modelsEndpoint
            ? '连接正常（接口未返回模型列表）'
            : '端点可达';
    } else if (status === 401 || status === 403) {
      authOk = false;
      error = `鉴权失败（HTTP ${status}），请检查 API Key 或令牌`;
    } else if (status === 404 || status === 405) {
      authOk = null;
      note = modelsEndpoint
        ? `端点可达（HTTP ${status}），但该供应商未开放 /models 列表接口，可手动填写模型名`
        : `端点可达（HTTP ${status}）`;
    } else if (status === 429 || status === 529) {
      authOk = secretValue ? true : null;
      note = `端点可达，但上游当前限流或过载（HTTP ${status}）`;
    } else {
      reachable = status < 500;
      error = `上游返回异常状态 HTTP ${status}`;
    }

    const result: ProbeProviderResult = {
      reachable,
      auth_ok: authOk,
      http_status: status,
      latency_ms: latencyMs,
      endpoint,
      models_endpoint: modelsEndpoint,
      models,
      error,
      note,
      checked_at: checkedAt,
    };
    guard.assertSafe(result);
    return result;
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
    const isAbort = controller.signal.aborted;
    const rawMsg = isAbort
      ? `连接超时（>${Math.round(timeoutMs / 1000)}s）`
      : err instanceof Error
        ? err.message
        : String(err);
    const safeMsg =
      secretValue && rawMsg.includes(secretValue)
        ? '连接失败（详情已脱敏）'
        : rawMsg.slice(0, 240);
    const result: ProbeProviderResult = {
      reachable: false,
      auth_ok: false,
      http_status: null,
      latency_ms: latencyMs,
      endpoint,
      models_endpoint: modelsEndpoint,
      models: [],
      error: safeMsg,
      note: null,
      checked_at: checkedAt,
    };
    guard.assertSafe(result);
    return result;
  } finally {
    clearTimeout(timer);
  }
}
