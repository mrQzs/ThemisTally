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
  | 'antigravity-oauth'
  | 'custom-api';

export type Tier1AccountProviderId = 'claude-sub' | 'codex-sub';

export type AuthMode = 'oauth_pkce' | 'device_code' | 'setup_token' | 'api_key';

export type AccountProviderCategory = 'subscription' | 'api_key';

export type AccountProviderRiskTier = 'official_api' | 'subscription_oauth_unofficial';

export type ApiWireFormat =
  | 'openai.chat.v1'
  | 'anthropic.messages.v1'
  | 'codex.responses.v1'
  | 'gemini.codeassist.v1';

export const API_WIRE_FORMATS: readonly ApiWireFormat[] = Object.freeze([
  'openai.chat.v1',
  'anthropic.messages.v1',
  'codex.responses.v1',
  'gemini.codeassist.v1',
] as const);

export function isApiWireFormat(value: string): value is ApiWireFormat {
  return (API_WIRE_FORMATS as readonly string[]).includes(value);
}

export type ProviderPresetGroup =
  | 'official_api'
  | 'cn_coding_plan'
  | 'subscription_oauth'
  | 'custom_relay';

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
  readonly defaultBaseUrl?: string | undefined;
  readonly defaultApiFormat?: ApiWireFormat | undefined;
  readonly websiteUrl?: string | undefined;
  readonly apiKeyUrl?: string | undefined;
  readonly presetGroup?: ProviderPresetGroup | undefined;
}

export interface ProviderPreset {
  readonly id: string;
  readonly provider: AccountProviderId;
  readonly name: string;
  readonly group: ProviderPresetGroup;
  readonly authMode: AuthMode;
  readonly baseUrl: string;
  readonly apiFormat: ApiWireFormat;
  readonly defaultModel: string;
  readonly models: readonly string[];
  readonly websiteUrl?: string | undefined;
  readonly apiKeyUrl?: string | undefined;
  readonly description: string;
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
  base_url?: string | undefined;
  api_format?: ApiWireFormat | undefined;
  default_model?: string | undefined;
  models?: string[] | undefined;
  notes?: string | undefined;
  website_url?: string | undefined;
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
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultApiFormat: 'anthropic.messages.v1',
    websiteUrl: 'https://claude.ai',
    presetGroup: 'subscription_oauth',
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
    defaultBaseUrl: 'https://chatgpt.com/backend-api/codex',
    defaultApiFormat: 'codex.responses.v1',
    websiteUrl: 'https://chatgpt.com',
    presetGroup: 'subscription_oauth',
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
    defaultBaseUrl: 'https://cloudcode-pa.googleapis.com',
    defaultApiFormat: 'gemini.codeassist.v1',
    websiteUrl: 'https://codeassist.google',
    presetGroup: 'subscription_oauth',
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
    defaultBaseUrl: 'https://api.githubcopilot.com',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://github.com/features/copilot',
    presetGroup: 'subscription_oauth',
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
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.openai.com',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    presetGroup: 'official_api',
  }),
  Object.freeze({
    id: 'anthropic-api',
    displayName: 'Anthropic Console API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultApiFormat: 'anthropic.messages.v1',
    websiteUrl: 'https://console.anthropic.com',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
    presetGroup: 'official_api',
  }),
  Object.freeze({
    id: 'deepseek-api',
    displayName: 'DeepSeek API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['deepseek-flash', 'deepseek-reasoner', 'deepseek-chat'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://api.deepseek.com',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.deepseek.com',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    presetGroup: 'official_api',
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
    defaultBaseUrl: 'https://api.stepfun.com/step_plan/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.stepfun.com',
    apiKeyUrl: 'https://platform.stepfun.com/interface-key',
    presetGroup: 'cn_coding_plan',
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
    defaultBaseUrl: 'https://api.minimax.cn/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://platform.minimaxi.com',
    apiKeyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    presetGroup: 'cn_coding_plan',
  }),
  Object.freeze({
    id: 'glm-api',
    displayName: 'Zhipu GLM Coding Plan API Key',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['glm-5.4', 'glm-4.7'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    presetGroup: 'cn_coding_plan',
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
    defaultBaseUrl: 'https://portal.qwen.ai/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://chat.qwen.ai',
    presetGroup: 'subscription_oauth',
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
    defaultBaseUrl: 'https://api2.cursor.sh/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://cursor.com',
    presetGroup: 'subscription_oauth',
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
    defaultBaseUrl: 'https://server.codeium.com/v1',
    defaultApiFormat: 'openai.chat.v1',
    websiteUrl: 'https://windsurf.com',
    presetGroup: 'subscription_oauth',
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
    defaultBaseUrl: 'https://daily-cloudcode-pa.sandbox.googleapis.com',
    defaultApiFormat: 'gemini.codeassist.v1',
    websiteUrl: 'https://antigravity.google',
    presetGroup: 'subscription_oauth',
  }),
  Object.freeze({
    id: 'custom-api',
    displayName: 'Custom Relay / Compatible API',
    category: 'api_key',
    authModes: Object.freeze(['api_key'] as const),
    defaultModels: Object.freeze(['gpt-5', 'claude-sonnet-4-20250514', 'deepseek-chat'] as const),
    supportsUsage: false,
    tier1Implemented: true,
    riskTier: 'official_api',
    defaultBaseUrl: '',
    defaultApiFormat: 'openai.chat.v1',
    presetGroup: 'custom_relay',
  }),
]);

export const PROVIDER_PRESETS: readonly ProviderPreset[] = Object.freeze([
  // Custom & Relay presets (CC Switch style)
  Object.freeze({
    id: 'custom-openai',
    provider: 'custom-api',
    name: '自定义 OpenAI 兼容',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: '',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'gpt-5',
    models: Object.freeze(['gpt-5', 'gpt-4o', 'deepseek-chat'] as const),
    description: '任意 OpenAI Chat Completions 兼容中转站 / NewAPI / OneAPI / 网关',
  }),
  Object.freeze({
    id: 'custom-anthropic',
    provider: 'custom-api',
    name: '自定义 Anthropic 兼容',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: '',
    apiFormat: 'anthropic.messages.v1',
    defaultModel: 'claude-sonnet-4-20250514',
    models: Object.freeze(['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'] as const),
    description: '任意 Anthropic Messages 协议兼容代理 / 中转站',
  }),
  Object.freeze({
    id: 'openrouter',
    provider: 'custom-api',
    name: 'OpenRouter',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'anthropic/claude-sonnet-4',
    models: Object.freeze(['anthropic/claude-sonnet-4', 'openai/gpt-5', 'deepseek/deepseek-r1', 'google/gemini-2.5-pro'] as const),
    websiteUrl: 'https://openrouter.ai',
    apiKeyUrl: 'https://openrouter.ai/keys',
    description: '聚合多家主流大模型的统一 OpenAI 兼容网关',
  }),
  Object.freeze({
    id: 'siliconflow',
    provider: 'custom-api',
    name: '硅基流动 SiliconFlow',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    models: Object.freeze(['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-Coder-480B-A35B-Instruct'] as const),
    websiteUrl: 'https://siliconflow.cn',
    apiKeyUrl: 'https://cloud.siliconflow.cn/account/ak',
    description: '国内高速 DeepSeek / Qwen 托管推理平台',
  }),
  Object.freeze({
    id: 'ollama-local',
    provider: 'custom-api',
    name: '本地 Ollama / vLLM',
    group: 'custom_relay',
    authMode: 'api_key',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen2.5-coder:32b',
    models: Object.freeze(['qwen2.5-coder:32b', 'deepseek-r1:32b', 'llama3.3:70b'] as const),
    websiteUrl: 'https://ollama.com',
    description: '连接本机回环 Ollama / LM Studio / vLLM 兼容服务（Key 可填 ollama）',
  }),
  // Official API presets
  Object.freeze({
    id: 'openai-api',
    provider: 'openai-api',
    name: 'OpenAI 官方',
    group: 'official_api',
    authMode: 'api_key',
    baseUrl: 'https://api.openai.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'gpt-5',
    models: Object.freeze(['gpt-5', 'o3', 'gpt-4o', 'gpt-4.1'] as const),
    websiteUrl: 'https://platform.openai.com',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    description: 'OpenAI Platform 官方 API Key 通道',
  }),
  Object.freeze({
    id: 'anthropic-api',
    provider: 'anthropic-api',
    name: 'Anthropic 官方',
    group: 'official_api',
    authMode: 'api_key',
    baseUrl: 'https://api.anthropic.com',
    apiFormat: 'anthropic.messages.v1',
    defaultModel: 'claude-sonnet-4-20250514',
    models: Object.freeze(['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'] as const),
    websiteUrl: 'https://console.anthropic.com',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
    description: 'Anthropic Console 官方 Messages API',
  }),
  Object.freeze({
    id: 'deepseek-api',
    provider: 'deepseek-api',
    name: 'DeepSeek 官方',
    group: 'official_api',
    authMode: 'api_key',
    baseUrl: 'https://api.deepseek.com',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'deepseek-flash',
    models: Object.freeze(['deepseek-flash', 'deepseek-reasoner', 'deepseek-chat'] as const),
    websiteUrl: 'https://platform.deepseek.com',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    description: 'DeepSeek 官方开放平台 API',
  }),
  // Domestic Coding Plans
  Object.freeze({
    id: 'stepfun-api',
    provider: 'stepfun-api',
    name: '阶跃星辰 Step Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.stepfun.com/step_plan/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'step-5',
    models: Object.freeze(['step-5'] as const),
    websiteUrl: 'https://platform.stepfun.com',
    apiKeyUrl: 'https://platform.stepfun.com/interface-key',
    description: 'StepFun Step Plan 编码套餐 API',
  }),
  Object.freeze({
    id: 'minimax-api',
    provider: 'minimax-api',
    name: 'MiniMax M-Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.minimax.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'MiniMax-M3.1-Flash',
    models: Object.freeze(['MiniMax-M3.1-Flash'] as const),
    websiteUrl: 'https://platform.minimaxi.com',
    apiKeyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    description: 'MiniMax 开放平台 M-Plan API',
  }),
  Object.freeze({
    id: 'glm-api',
    provider: 'glm-api',
    name: '智谱 GLM Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'glm-5.4',
    models: Object.freeze(['glm-5.4', 'glm-4.7'] as const),
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    description: '智谱 BigModel Coding Plan 编码专属端点',
  }),
  Object.freeze({
    id: 'zhipu-open',
    provider: 'custom-api',
    name: '智谱开放平台 GLM',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'glm-4.7',
    models: Object.freeze(['glm-4.7', 'glm-4-plus', 'glm-4.5-air', 'glm-z1-air'] as const),
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    description: '智谱 AI 开放平台通用对话与推理 API（GLM 系列）',
  }),
  Object.freeze({
    id: 'aliyun-bailian',
    provider: 'custom-api',
    name: '通义千问 / 阿里云百炼 DashScope (Qwen)',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen3-coder-plus',
    models: Object.freeze(['qwen3-coder-plus', 'qwen3-max', 'qwen-plus', 'qwen-max', 'qwq-plus', 'deepseek-r1'] as const),
    websiteUrl: 'https://bailian.console.aliyun.com',
    apiKeyUrl: 'https://bailian.console.aliyun.com',
    description: '阿里云百炼通义千问 Qwen OpenAI 兼容模式端点',
  }),
  Object.freeze({
    id: 'aliyun-bailian-coding',
    provider: 'custom-api',
    name: '通义千问 / 阿里云百炼 Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://coding.dashscope.aliyuncs.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen3-coder-plus',
    models: Object.freeze(['qwen3-coder-plus', 'qwen3-max', 'qwq-plus'] as const),
    websiteUrl: 'https://bailian.console.aliyun.com',
    apiKeyUrl: 'https://bailian.console.aliyun.com',
    description: '阿里云百炼 Coding Plan 编码专属端点（通义千问 Qwen）',
  }),
  Object.freeze({
    id: 'volcengine-ark',
    provider: 'custom-api',
    name: '豆包 · 火山方舟 Ark',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'doubao-seed-1-6',
    models: Object.freeze(['doubao-seed-1-6', 'doubao-seed-1-6-thinking', 'doubao-1-5-pro-32k', 'deepseek-v3-250324'] as const),
    websiteUrl: 'https://console.volcengine.com/ark',
    apiKeyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    description: '字节跳动豆包大模型 / 火山方舟 Ark 推理接入点',
  }),
  Object.freeze({
    id: 'volcengine-ark-coding',
    provider: 'custom-api',
    name: '豆包 · 火山方舟 Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'doubao-seed-1-6',
    models: Object.freeze(['doubao-seed-1-6', 'doubao-seed-1-6-thinking', 'deepseek-v3-250324'] as const),
    websiteUrl: 'https://console.volcengine.com/ark',
    apiKeyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    description: '字节跳动火山方舟 Coding Plan 编码专属端点（豆包 / DeepSeek）',
  }),
  Object.freeze({
    id: 'moonshot-kimi',
    provider: 'custom-api',
    name: 'Moonshot Kimi',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'kimi-k2.5',
    models: Object.freeze(['kimi-k2.5', 'kimi-k2-0905-preview', 'kimi-k2-thinking', 'moonshot-v1-128k'] as const),
    websiteUrl: 'https://platform.moonshot.cn',
    apiKeyUrl: 'https://platform.moonshot.cn/console/api-keys',
    description: '月之暗面 Kimi 开放平台 API',
  }),
  Object.freeze({
    id: 'moonshot-kimi-coding',
    provider: 'custom-api',
    name: 'Kimi Coding Plan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.kimi.com/coding/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'kimi-k2.5',
    models: Object.freeze(['kimi-k2.5', 'kimi-k2-0905-preview', 'kimi-k2-thinking'] as const),
    websiteUrl: 'https://www.kimi.com',
    apiKeyUrl: 'https://platform.moonshot.cn/console/api-keys',
    description: '月之暗面 Kimi Coding Plan 编码专属端点',
  }),
  Object.freeze({
    id: 'tencent-hunyuan',
    provider: 'custom-api',
    name: '腾讯混元 Tencent Hunyuan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'hunyuan-turbos-latest',
    models: Object.freeze(['hunyuan-turbos-latest', 'hunyuan-t1-latest', 'hunyuan-code', 'hunyuan-large'] as const),
    websiteUrl: 'https://cloud.tencent.com/product/hunyuan',
    apiKeyUrl: 'https://console.cloud.tencent.com/hunyuan/api-key',
    description: '腾讯云混元大模型 OpenAI 兼容 API',
  }),
  Object.freeze({
    id: 'iflytek-spark',
    provider: 'custom-api',
    name: '讯飞星火 iFlytek Spark',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://spark-api-open.xf-yun.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: '4.0Ultra',
    models: Object.freeze(['4.0Ultra', 'generalv3.5', 'pro-128k'] as const),
    websiteUrl: 'https://xinghuo.xfyun.cn',
    apiKeyUrl: 'https://console.xfyun.cn/services/bm35',
    description: '科大讯飞星火大模型开放平台 OpenAI 兼容 API',
  }),
  Object.freeze({
    id: 'baidu-qianfan',
    provider: 'custom-api',
    name: '百度千帆 · 文心一言 Baidu Qianfan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://qianfan.baidubce.com/v2',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'ernie-4.5-turbo-128k',
    models: Object.freeze(['ernie-4.5-turbo-128k', 'ernie-x1-turbo-32k', 'deepseek-v3'] as const),
    websiteUrl: 'https://cloud.baidu.com/product/wenxinworkshop',
    apiKeyUrl: 'https://console.bce.baidu.com/iam',
    description: '百度智能云千帆大模型平台 V2 API（文心一言 ERNIE / DeepSeek）',
  }),
  Object.freeze({
    id: 'baichuan',
    provider: 'custom-api',
    name: '百川智能 Baichuan',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.baichuan-ai.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'Baichuan4-Turbo',
    models: Object.freeze(['Baichuan4-Turbo', 'Baichuan4-Air', 'Baichuan4'] as const),
    websiteUrl: 'https://platform.baichuan-ai.com',
    apiKeyUrl: 'https://platform.baichuan-ai.com/console/apikey',
    description: '百川智能开放平台 OpenAI 兼容 API',
  }),
  Object.freeze({
    id: 'lingyi-yi',
    provider: 'custom-api',
    name: '零一万物 01.AI / Yi',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api.lingyiwanwu.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'yi-lightning',
    models: Object.freeze(['yi-lightning', 'yi-large', 'yi-large-turbo'] as const),
    websiteUrl: 'https://platform.lingyiwanwu.com',
    apiKeyUrl: 'https://platform.lingyiwanwu.com/apikeys',
    description: '零一万物 Yi 系列大模型开放平台 API',
  }),
  Object.freeze({
    id: 'modelscope',
    provider: 'custom-api',
    name: '魔搭社区 ModelScope',
    group: 'cn_coding_plan',
    authMode: 'api_key',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'Qwen/Qwen3-Coder-480B-A35B-Instruct',
    models: Object.freeze(['Qwen/Qwen3-Coder-480B-A35B-Instruct', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-235B-A22B'] as const),
    websiteUrl: 'https://modelscope.cn',
    apiKeyUrl: 'https://modelscope.cn/my/myaccesstoken',
    description: '魔搭社区 ModelScope 推理与开源模型 API 网关',
  }),
  // Subscription OAuth / Device Code presets
  Object.freeze({
    id: 'claude-sub',
    provider: 'claude-sub',
    name: 'Claude Pro / Max 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://api.anthropic.com',
    apiFormat: 'anthropic.messages.v1',
    defaultModel: 'claude-sonnet-4-20250514',
    models: Object.freeze(['claude-sonnet-4-20250514', 'claude-opus-4-20250514', 'claude-haiku-4-5-20251001'] as const),
    websiteUrl: 'https://claude.ai',
    description: 'Claude 订阅账号（PKCE 浏览器登录或 Setup Token）',
  }),
  Object.freeze({
    id: 'codex-sub',
    provider: 'codex-sub',
    name: 'Codex / ChatGPT 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://chatgpt.com/backend-api/codex',
    apiFormat: 'codex.responses.v1',
    defaultModel: 'gpt-5.3-codex',
    models: Object.freeze(['gpt-5.3-codex', 'gpt-5-codex', 'gpt-5', 'o3'] as const),
    websiteUrl: 'https://chatgpt.com',
    description: 'ChatGPT Plus / Pro Codex 订阅账号',
  }),
  Object.freeze({
    id: 'gemini-oauth',
    provider: 'gemini-oauth',
    name: 'Gemini Code Assist',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://cloudcode-pa.googleapis.com',
    apiFormat: 'gemini.codeassist.v1',
    defaultModel: 'gemini-2.5-pro',
    models: Object.freeze(['gemini-2.5-pro', 'gemini-2.5-flash'] as const),
    websiteUrl: 'https://codeassist.google',
    description: 'Google OAuth / Device Code 订阅接入',
  }),
  Object.freeze({
    id: 'copilot-oauth',
    provider: 'copilot-oauth',
    name: 'GitHub Copilot 订阅',
    group: 'subscription_oauth',
    authMode: 'device_code',
    baseUrl: 'https://api.githubcopilot.com',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'gpt-4o',
    models: Object.freeze(['gpt-4o', 'claude-sonnet-4', 'gpt-5'] as const),
    websiteUrl: 'https://github.com/features/copilot',
    description: 'GitHub 设备码登录 Copilot 订阅',
  }),
  Object.freeze({
    id: 'qwen-oauth',
    provider: 'qwen-oauth',
    name: 'Qwen Code OAuth',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://portal.qwen.ai/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'qwen3-coder-plus',
    models: Object.freeze(['qwen3-coder-plus', 'qwen3-max'] as const),
    websiteUrl: 'https://chat.qwen.ai',
    description: '通义千问 Qwen Code 浏览器或设备码授权',
  }),
  Object.freeze({
    id: 'cursor-sub',
    provider: 'cursor-sub',
    name: 'Cursor 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://api2.cursor.sh/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'claude-sonnet-4',
    models: Object.freeze(['claude-sonnet-4', 'gpt-5'] as const),
    websiteUrl: 'https://cursor.com',
    description: 'Cursor 订阅账号登录',
  }),
  Object.freeze({
    id: 'windsurf-sub',
    provider: 'windsurf-sub',
    name: 'Windsurf 订阅',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://server.codeium.com/v1',
    apiFormat: 'openai.chat.v1',
    defaultModel: 'claude-sonnet-4',
    models: Object.freeze(['claude-sonnet-4', 'gpt-5'] as const),
    websiteUrl: 'https://windsurf.com',
    description: 'Windsurf / Codeium 订阅账号登录',
  }),
  Object.freeze({
    id: 'antigravity-oauth',
    provider: 'antigravity-oauth',
    name: 'Antigravity OAuth',
    group: 'subscription_oauth',
    authMode: 'oauth_pkce',
    baseUrl: 'https://daily-cloudcode-pa.sandbox.googleapis.com',
    apiFormat: 'gemini.codeassist.v1',
    defaultModel: 'gemini-2.5-pro',
    models: Object.freeze(['gemini-2.5-pro', 'gemini-2.5-flash', 'claude-sonnet-4'] as const),
    websiteUrl: 'https://antigravity.google',
    description: 'Antigravity OAuth 订阅接入',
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
  custom: 'custom-api',
  'openai-compatible': 'custom-api',
  'anthropic-compatible': 'custom-api',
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
  'custom-api': 'custom-api',
});

const PROVIDER_BY_ID = new Map<string, AccountProviderDescriptor>(
  ACCOUNT_PROVIDERS.map((entry) => [entry.id, entry]),
);

const PRESET_BY_ID = new Map<string, ProviderPreset>(
  PROVIDER_PRESETS.map((entry) => [entry.id, entry]),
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

export function listProviderPresets(): readonly ProviderPreset[] {
  return PROVIDER_PRESETS;
}

export function getProviderPreset(id: string): ProviderPreset | undefined {
  return PRESET_BY_ID.get(id);
}
