export type AccountProviderId =
  | 'claude-sub'
  | 'codex-sub'
  | 'gemini-oauth'
  | 'copilot-oauth'
  | 'openai-api'
  | 'anthropic-api'
  | 'deepseek-api'
  | 'stepfun-api'
  | 'minimax-api'
  | 'glm-api'
  | 'qwen-oauth'
  | 'cursor-sub'
  | 'windsurf-sub'
  | 'antigravity-oauth';

export type Tier1AccountProviderId = 'claude-sub' | 'codex-sub';

export type AuthMode = 'oauth_pkce' | 'device_code' | 'setup_token' | 'api_key';

export type AccountProviderCategory = 'subscription' | 'api_key';

export type AccountProviderRiskTier = 'official_api' | 'subscription_oauth_unofficial';

export const SUBSCRIPTION_OAUTH_RISK_WARNING =
  'WARNING: Direct subscription OAuth routing uses unofficial subscription endpoints and may be subject to upstream rate limits, session invalidation, or account Terms of Service restrictions. Use official API keys for high-compliance workloads.';

export interface AccountProviderDescriptor {
  readonly id: AccountProviderId;
  readonly displayName: string;
  readonly category: AccountProviderCategory;
  readonly authModes: readonly AuthMode[];
  readonly defaultModels: readonly string[];
  readonly supportsUsage: boolean;
  readonly tier1Implemented: boolean;
  readonly riskTier: AccountProviderRiskTier;
  readonly oauthRiskWarning?: string | undefined;
}

export interface UsageSnapshot {
  checked_at: string;
  window_5h_remaining_pct?: number | undefined;
  window_7d_remaining_pct?: number | undefined;
  reset_at?: string | undefined;
  status: 'ok' | 'rate_limited' | 'expired' | 'unsupported' | 'stub';
  note?: string | undefined;
}

export interface AccountRecord {
  account_id: string;
  provider: AccountProviderId;
  auth_mode: AuthMode;
  label?: string | undefined;
  email?: string | undefined;
  plan_tier?: string | undefined;
  scopes?: string[] | undefined;
  created_at: string;
  updated_at: string;
  expires_at?: string | undefined;
  last_usage?: UsageSnapshot | undefined;
}

export const TIER1_ACCOUNT_PROVIDERS: readonly Tier1AccountProviderId[] = ['claude-sub', 'codex-sub'];

export const ACCOUNT_PROVIDERS: readonly AccountProviderDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'claude-sub',
    displayName: 'Claude Subscription (Pro / Max)',
    category: 'subscription',
    authModes: Object.freeze(['oauth_pkce', 'setup_token'] as const),
    defaultModels: Object.freeze(['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'] as const),
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
  Object.freeze({
    id: 'codex-sub',
    displayName: 'Codex / ChatGPT Subscription (Plus / Pro)',
    category: 'subscription',
    authModes: Object.freeze(['oauth_pkce', 'setup_token'] as const),
    defaultModels: Object.freeze(['gpt-5.3-codex', 'gpt-5-codex', 'gpt-5', 'o3'] as const),
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
  Object.freeze({
    id: 'gemini-oauth',
    displayName: 'Gemini Code Assist / Google OAuth',
    category: 'subscription',
    authModes: Object.freeze(['oauth_pkce', 'device_code', 'setup_token'] as const),
    defaultModels: Object.freeze(['gemini-2.5-pro', 'gemini-2.5-flash'] as const),
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
  Object.freeze({
    id: 'copilot-oauth',
    displayName: 'GitHub Copilot Subscription',
    category: 'subscription',
    authModes: Object.freeze(['device_code', 'oauth_pkce', 'setup_token'] as const),
    defaultModels: Object.freeze(['gpt-4o', 'claude-sonnet-4', 'gpt-5'] as const),
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
  Object.freeze({
    id: 'openai-api',
    displayName: 'OpenAI Platform API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['gpt-5', 'o3', 'gpt-4o', 'gpt-4.1'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
  }),
  Object.freeze({
    id: 'anthropic-api',
    displayName: 'Anthropic Console API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['claude-sonnet-4-20250514', 'claude-opus-4-20250514'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
  }),
  Object.freeze({
    id: 'deepseek-api',
    displayName: 'DeepSeek API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['deepseek-flash', 'deepseek-reasoner'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
  }),
  Object.freeze({
    id: 'stepfun-api',
    displayName: 'StepFun Step Plan API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['step-5'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
  }),
  Object.freeze({
    id: 'minimax-api',
    displayName: 'MiniMax M-Plan API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['MiniMax-M3.1-Flash'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
  }),
  Object.freeze({
    id: 'glm-api',
    displayName: 'Zhipu GLM Coding Plan API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['glm-5.4'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
  }),
  Object.freeze({
    id: 'qwen-oauth',
    displayName: 'Qwen Code OAuth',
    category: 'subscription',
    authModes: Object.freeze(['oauth_pkce', 'device_code', 'setup_token'] as const),
    defaultModels: Object.freeze(['qwen3-coder-plus', 'qwen3-max'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
  Object.freeze({
    id: 'cursor-sub',
    displayName: 'Cursor Subscription',
    category: 'subscription',
    authModes: Object.freeze(['oauth_pkce', 'setup_token'] as const),
    defaultModels: Object.freeze(['claude-sonnet-4', 'gpt-5'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
  Object.freeze({
    id: 'windsurf-sub',
    displayName: 'Windsurf Subscription',
    category: 'subscription',
    authModes: Object.freeze(['oauth_pkce', 'setup_token'] as const),
    defaultModels: Object.freeze(['claude-sonnet-4', 'gpt-5'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
  Object.freeze({
    id: 'antigravity-oauth',
    displayName: 'Antigravity OAuth',
    category: 'subscription',
    authModes: Object.freeze(['oauth_pkce', 'setup_token'] as const),
    defaultModels: Object.freeze(['gemini-2.5-pro', 'gemini-2.5-flash', 'claude-sonnet-4'] as const),
    supportsUsage: true,
    tier1Implemented: true,
    riskTier: 'subscription_oauth_unofficial',
    oauthRiskWarning: SUBSCRIPTION_OAUTH_RISK_WARNING,
  }),
]);

export const ALL_ACCOUNT_PROVIDER_IDS: readonly AccountProviderId[] = Object.freeze(
  ACCOUNT_PROVIDERS.map((entry) => entry.id),
);

export const PROVIDER_ID_ALIASES: Readonly<Record<string, AccountProviderId>> = Object.freeze({
  openai: 'openai-api',
  anthropic: 'anthropic-api',
  deepseek: 'deepseek-api',
  stepfun: 'stepfun-api',
  'stepfun-cn-step-plan': 'stepfun-api',
  minimax: 'minimax-api',
  'minimax-m-plan': 'minimax-api',
  glm: 'glm-api',
  'glm-coding-plan': 'glm-api',
});

const RUNTIME_PROVIDER_BY_ALIAS: Readonly<Record<string, string>> = Object.freeze({
  'openai-api': 'openai',
  'anthropic-api': 'anthropic',
  'deepseek-api': 'deepseek',
  'stepfun-api': 'stepfun',
  'stepfun-cn-step-plan': 'stepfun',
  'minimax-api': 'minimax',
  'minimax-m-plan': 'minimax',
  'glm-api': 'glm',
  'glm-coding-plan': 'glm',
});

const PROVIDER_BY_ID = new Map<string, AccountProviderDescriptor>(
  ACCOUNT_PROVIDERS.map((entry) => [entry.id, entry]),
);

export function isAccountProviderId(id: string): id is AccountProviderId {
  return PROVIDER_BY_ID.has(id);
}

export function isTier1AccountProvider(id: string): id is Tier1AccountProviderId {
  return id === 'claude-sub' || id === 'codex-sub';
}

export function isImplementedAccountProvider(id: string): id is AccountProviderId {
  const desc = PROVIDER_BY_ID.get(id);
  return desc !== undefined && desc.tier1Implemented;
}

export function isApiKeyAccountProvider(id: string): boolean {
  return PROVIDER_BY_ID.get(id)?.category === 'api_key';
}

export function isOAuthAccountProvider(id: string): boolean {
  return PROVIDER_BY_ID.get(id)?.category === 'subscription';
}

export function resolveAccountProviderId(id: string): AccountProviderId | null {
  const normalized = id.trim().toLowerCase();
  if (PROVIDER_BY_ID.has(normalized)) return normalized as AccountProviderId;
  if (Object.hasOwn(PROVIDER_ID_ALIASES, normalized)) return PROVIDER_ID_ALIASES[normalized]!;
  return null;
}

export function canonicalRuntimeProviderId(id: string): string {
  const normalized = id.trim().toLowerCase();
  if (Object.hasOwn(RUNTIME_PROVIDER_BY_ALIAS, normalized)) {
    return RUNTIME_PROVIDER_BY_ALIAS[normalized]!;
  }
  return normalized;
}

export function getAccountProvider(id: string): AccountProviderDescriptor | undefined {
  return PROVIDER_BY_ID.get(id);
}

export function resolveAccountProvider(id: string): AccountProviderDescriptor | undefined {
  const resolved = resolveAccountProviderId(id);
  return resolved ? PROVIDER_BY_ID.get(resolved) : undefined;
}

export function listAccountProviders(): readonly AccountProviderDescriptor[] {
  return ACCOUNT_PROVIDERS;
}
