import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  SUBSCRIPTION_OAUTH_RISK_WARNING,
  cancelPkceLogin,
  completePkceLogin,
  getHubRoles,
  getPkceLoginStatus,
  getProfiles,
  getQuizsLive,
  listAccountProviders,
  listAccounts,
  loginAccount,
  logoutAccount,
  refreshAccount,
  refreshAccountUsage,
  startPkceLogin,
  testAccountConnection,
  updateAccount,
  type AccountProviderDescriptor,
  type AccountSummary,
  type AccountTestResult,
  type ApiWireFormat,
  type HubPostRow,
  type PkceLoginStartData,
  type ProfilesData,
  type ProviderPreset,
  type ProviderPresetGroup,
  type QuizsLiveRow,
} from '../api';
import { Banner, Button, COPY_RESULT_TEXT, Card, Dialog, Select, Tag, TextField, copyText } from '../components';
import { hostHasOpenExternal, hostOpenExternal } from '../live/hostOpen';
import { liveClient } from '../live/mode';
import { useWriteFlow } from '../writes/useWriteFlow';
import { WriteFlow } from '../writes/WriteConfirmDialog';

const PKCE_POLL_INTERVAL_MS = 2000;
const QUOTA_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const QUOTA_WARNING_REMAINING_PCT = 20;
const QUOTA_DANGER_REMAINING_PCT = 10;
const EXPIRING_SOON_HOURS = 24;

type LoginAuthMode = 'pkce' | 'device_code' | 'token' | 'api_key';
type DialogMode = 'add' | 'edit';
type PresetTab = 'all' | ProviderPresetGroup;
type ListFilter = 'all' | 'api_key' | 'subscription';

const PRESET_TABS: readonly { value: PresetTab; label: string }[] = [
  { value: 'all', label: '全部预设' },
  { value: 'custom_relay', label: '中转 / 自定义' },
  { value: 'official_api', label: '官方 API' },
  { value: 'cn_coding_plan', label: '国内 Coding Plan' },
  { value: 'subscription_oauth', label: '订阅 OAuth' },
];

const API_FORMAT_OPTIONS: readonly { value: ApiWireFormat; label: string }[] = [
  { value: 'openai.chat.v1', label: 'OpenAI Chat Completions（openai.chat.v1）' },
  { value: 'anthropic.messages.v1', label: 'Anthropic Messages（anthropic.messages.v1）' },
  { value: 'codex.responses.v1', label: 'OpenAI Codex Responses（codex.responses.v1）' },
  { value: 'gemini.codeassist.v1', label: 'Gemini Code Assist（gemini.codeassist.v1）' },
];

function statusTone(status: AccountSummary['status']): 'success' | 'attention' | 'danger' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'expiring') return 'attention';
  if (status === 'expired' || status === 'missing_secret') return 'danger';
  return 'neutral';
}

function statusLabel(status: AccountSummary['status']): string {
  if (status === 'active') return '正常';
  if (status === 'expiring') return '即将过期';
  if (status === 'expired') return '已过期';
  if (status === 'missing_secret') return '缺少凭据';
  return '未知';
}

function providerCategoryLabel(category: AccountProviderDescriptor['category']): string {
  if (category === 'api_key') return '官方 API Key';
  if (category === 'local') return '本地';
  return '订阅 / OAuth';
}

function presetGroupBadge(group: ProviderPresetGroup): string {
  if (group === 'custom_relay') return '中转 / 自定义';
  if (group === 'cn_coding_plan') return 'Coding Plan';
  if (group === 'official_api') return '官方 API';
  return '订阅 OAuth';
}

function apiFormatShortLabel(format: ApiWireFormat | null | undefined): string | null {
  if (format === 'openai.chat.v1') return 'OpenAI 协议';
  if (format === 'anthropic.messages.v1') return 'Anthropic 协议';
  if (format === 'codex.responses.v1') return 'Codex 协议';
  if (format === 'gemini.codeassist.v1') return 'Gemini 协议';
  return null;
}

function presetHostHint(baseUrl: string): string {
  if (!baseUrl) return '自定义端点';
  try {
    const parsed = new URL(baseUrl);
    return parsed.host;
  } catch {
    return baseUrl;
  }
}

function providerAuthModes(prov: AccountProviderDescriptor | null): LoginAuthMode[] {
  if (!prov) return ['pkce'];
  if (prov.category === 'api_key') return ['api_key'];
  const modes: LoginAuthMode[] = [];
  for (const mode of prov.authModes) {
    if (mode === 'oauth_pkce' && !modes.includes('pkce')) modes.push('pkce');
    else if (mode === 'device_code' && !modes.includes('device_code')) modes.push('device_code');
    else if (mode === 'setup_token' && !modes.includes('token')) modes.push('token');
    else if (mode === 'api_key' && !modes.includes('api_key')) modes.push('api_key');
  }
  return modes.length > 0 ? modes : ['pkce'];
}

function defaultAuthModeFor(prov: AccountProviderDescriptor | null): LoginAuthMode {
  if (!prov) return 'pkce';
  if (prov.category === 'api_key') return 'api_key';
  const first = prov.authModes[0];
  if (first === 'device_code') return 'device_code';
  if (first === 'setup_token') return 'token';
  if (first === 'api_key') return 'api_key';
  return 'pkce';
}

function presetAuthToLoginMode(mode: ProviderPreset['authMode']): LoginAuthMode {
  if (mode === 'api_key') return 'api_key';
  if (mode === 'device_code') return 'device_code';
  if (mode === 'setup_token') return 'token';
  return 'pkce';
}

function authModeOptionLabel(mode: LoginAuthMode): string {
  if (mode === 'pkce') return 'OAuth 浏览器登录（PKCE）';
  if (mode === 'device_code') return '设备码登录（Device Code）';
  if (mode === 'token') return '粘贴 Setup Token / 访问令牌';
  return 'API Key';
}

function accountAuthModeLabel(mode: AccountSummary['auth_mode']): string {
  if (mode === 'api_key') return 'API Key';
  if (mode === 'device_code') return 'Device Code';
  if (mode === 'setup_token') return 'Setup Token';
  if (mode === 'local') return '本地凭据';
  return 'OAuth PKCE';
}

function submitButtonLabel(mode: LoginAuthMode, dialogMode: DialogMode): string {
  if (dialogMode === 'edit') return '保存修改';
  if (mode === 'api_key') return '保存 API Key';
  if (mode === 'token') return '保存 Setup Token';
  if (mode === 'device_code') return '获取设备码';
  return '打开浏览器授权';
}

function isLoginAuthMode(value: string): value is LoginAuthMode {
  return value === 'pkce' || value === 'device_code' || value === 'token' || value === 'api_key';
}

function isApiWireFormatValue(value: string): value is ApiWireFormat {
  return (
    value === 'openai.chat.v1' ||
    value === 'anthropic.messages.v1' ||
    value === 'codex.responses.v1' ||
    value === 'gemini.codeassist.v1'
  );
}

function uniqueAccountSlug(base: string, existing: readonly AccountSummary[]): string {
  const cleanBase = base
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'provider';
  const taken = new Set(existing.map((a) => a.account_id));
  const candidate = `${cleanBase}-default`;
  if (!taken.has(candidate)) return candidate;
  for (let i = 2; i <= 99; i += 1) {
    const next = `${cleanBase}-${i}`;
    if (!taken.has(next)) return next;
  }
  return `${cleanBase}-${Date.now() % 10000}`;
}

interface ThresholdAlert {
  key: string;
  tone: 'attention' | 'danger';
  label: string;
}

export function accountThresholdAlerts(acct: AccountSummary, nowMs: number = Date.now()): ThresholdAlert[] {
  const alerts: ThresholdAlert[] = [];
  const usage = acct.last_usage;
  if (usage) {
    const rem5h = usage.window_5h_remaining_pct;
    if (typeof rem5h === 'number' && rem5h <= QUOTA_WARNING_REMAINING_PCT) {
      const usedPct = Math.max(0, Math.min(100, Math.round(100 - rem5h)));
      alerts.push({
        key: 'quota-5h',
        tone: rem5h <= QUOTA_DANGER_REMAINING_PCT ? 'danger' : 'attention',
        label: `5h 配额告警（已用 ${usedPct}%）`,
      });
    }
    const rem7d = usage.window_7d_remaining_pct;
    if (typeof rem7d === 'number' && rem7d <= QUOTA_WARNING_REMAINING_PCT) {
      const usedPct = Math.max(0, Math.min(100, Math.round(100 - rem7d)));
      alerts.push({
        key: 'quota-7d',
        tone: rem7d <= QUOTA_DANGER_REMAINING_PCT ? 'danger' : 'attention',
        label: `7d 配额告警（已用 ${usedPct}%）`,
      });
    }
  }
  if (acct.expires_at) {
    const expMs = Date.parse(acct.expires_at);
    if (Number.isFinite(expMs)) {
      const hoursLeft = (expMs - nowMs) / (60 * 60 * 1000);
      if (hoursLeft > 0 && hoursLeft <= EXPIRING_SOON_HOURS) {
        alerts.push({
          key: 'token-expiring-24h',
          tone: 'attention',
          label: '令牌 24h 内过期',
        });
      }
    }
  }
  return alerts;
}

function probeSummaryText(probe: AccountTestResult): string {
  if (!probe.reachable) {
    return `不可达（${probe.latency_ms} ms）：${probe.error ?? '网络错误'}`;
  }
  if (probe.auth_ok === false) {
    return `${probe.error ?? '鉴权失败'}（${probe.latency_ms} ms）`;
  }
  const parts: string[] = [`${probe.latency_ms} ms`];
  if (probe.http_status !== null) parts.push(`HTTP ${probe.http_status}`);
  if (probe.models.length > 0) parts.push(`发现 ${probe.models.length} 个模型`);
  else if (probe.note) parts.push(probe.note);
  return parts.join(' · ');
}

function probeTone(probe: AccountTestResult): 'success' | 'attention' | 'danger' {
  if (!probe.reachable || probe.auth_ok === false) return 'danger';
  if (probe.auth_ok === true) return 'success';
  return 'attention';
}

const PROFILE_PROVIDER_ALIASES: Readonly<Record<string, string>> = {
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
};

function resolveAccountProviderForProfile(
  rawProvider: string,
  knownProviders: readonly AccountProviderDescriptor[],
): string {
  const normalized = rawProvider.trim().toLowerCase();
  if (knownProviders.some((p) => p.id === normalized)) return normalized;
  const mapped = PROFILE_PROVIDER_ALIASES[normalized];
  if (mapped && knownProviders.some((p) => p.id === mapped)) return mapped;
  if (knownProviders.some((p) => p.id === 'custom-api')) return 'custom-api';
  return mapped ?? knownProviders[0]?.id ?? 'openai-api';
}

function accountsMatchProvider(acctProvider: string, profileProvider: string): boolean {
  const a = acctProvider.trim().toLowerCase();
  const p = profileProvider.trim().toLowerCase();
  if (a === p) return true;
  if (PROFILE_PROVIDER_ALIASES[p] === a) return true;
  if (PROFILE_PROVIDER_ALIASES[a] === p) return true;
  return false;
}

type AccountProfileItem = ProfilesData['profiles'][number] & { account?: string | null };

const HUB_POST_LABELS: Readonly<Record<string, string>> = {
  coordinator: '协调人',
  planner: '规划端',
  contract: '合同端',
  gate: '门禁端',
  audit: '审核端',
  exec: '执行端',
};

export function AccountsSection() {
  const [providers, setProviders] = useState<AccountProviderDescriptor[]>([]);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [profiles, setProfiles] = useState<AccountProfileItem[]>([]);
  const [hubPosts, setHubPosts] = useState<HubPostRow[]>([]);
  const [quizsLive, setQuizsLive] = useState<QuizsLiveRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: 'info' | 'danger';
    text: string;
    bindAction?: { profileId: string; accountId: string };
  } | null>(null);

  // Model-to-Credential binding modal
  const [bindTarget, setBindTarget] = useState<AccountProfileItem | null>(null);
  const [bindAccountId, setBindAccountId] = useState('');
  const [pendingBindProfile, setPendingBindProfile] = useState<AccountProfileItem | null>(null);

  // Account list search & filter
  const [listQuery, setListQuery] = useState('');
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [cardProbes, setCardProbes] = useState<Record<string, AccountTestResult>>({});

  // Add / Edit Provider Dialog state
  const [loginOpen, setLoginOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<DialogMode>('add');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [presetTab, setPresetTab] = useState<PresetTab>('all');
  const [presetQuery, setPresetQuery] = useState('');

  const [providerId, setProviderId] = useState('claude-sub');
  const [accountId, setAccountId] = useState('claude-sub-default');
  const [label, setLabel] = useState('');
  const [authMode, setAuthMode] = useState<LoginAuthMode>('pkce');
  const [setupToken, setSetupToken] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiFormat, setApiFormat] = useState<ApiWireFormat>('anthropic.messages.v1');
  const [defaultModel, setDefaultModel] = useState('');
  const [notes, setNotes] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [testingDialog, setTestingDialog] = useState(false);
  const [dialogProbe, setDialogProbe] = useState<AccountTestResult | null>(null);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);

  const [catalogOpen, setCatalogOpen] = useState(false);
  const [tier2Open, setTier2Open] = useState(false);

  const [pkceSession, setPkceSession] = useState<PkceLoginStartData | null>(null);
  const [pkceError, setPkceError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const accountsRef = useRef<AccountSummary[]>([]);
  const providersRef = useRef<AccountProviderDescriptor[]>([]);
  const providerIdRef = useRef<string>(providerId);
  const quotaRefreshRunningRef = useRef(false);
  accountsRef.current = accounts;
  providersRef.current = providers;
  providerIdRef.current = providerId;

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [provRes, acctRes, profRes, liveRes, hubRes] = await Promise.all([
        listAccountProviders(),
        listAccounts(),
        getProfiles().catch(() => null),
        getQuizsLive().catch(() => null),
        getHubRoles().catch(() => null),
      ]);
      if (provRes.ok && provRes.data && Array.isArray(provRes.data.providers)) {
        const list = provRes.data.providers;
        setProviders(list);
        setPresets(Array.isArray(provRes.data.presets) ? provRes.data.presets : []);
        const implemented = list.filter((p) => p.tier1Implemented);
        if (implemented.length > 0 && !implemented.some((p) => p.id === providerIdRef.current)) {
          const first = implemented[0];
          setProviderId(first.id);
          setAccountId(`${first.id}-default`);
          setAuthMode(defaultAuthModeFor(first));
          setBaseUrl(first.defaultBaseUrl ?? '');
          setApiFormat(first.defaultApiFormat ?? 'openai.chat.v1');
          setDefaultModel(first.defaultModels[0] ?? '');
        }
      }
      if (acctRes.ok && acctRes.data && Array.isArray(acctRes.data.accounts)) {
        setAccounts(acctRes.data.accounts);
      }
      if (profRes && profRes.ok && profRes.data && Array.isArray(profRes.data.profiles)) {
        setProfiles(profRes.data.profiles);
      }
      if (liveRes && liveRes.ok && liveRes.data && Array.isArray(liveRes.data.live)) {
        setQuizsLive(liveRes.data.live);
      }
      if (hubRes && hubRes.ok && hubRes.data && Array.isArray(hubRes.data.posts)) {
        setHubPosts(hubRes.data.posts);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const { start: startWrite, flow: writeFlow } = useWriteFlow(reload);

  useEffect(() => {
    void reload();
  }, [reload]);

  // IT-07: live 模式下按 5 分钟周期静默刷新支持用量查询的订阅账号配额；卸载时清理计时器。
  useEffect(() => {
    if (liveClient() === null) return;
    let alive = true;
    const timer = setInterval(() => {
      if (!alive || quotaRefreshRunningRef.current) return;
      const targets = accountsRef.current.filter((acct) => {
        const prov = providersRef.current.find((p) => p.id === acct.provider);
        return prov ? prov.supportsUsage && prov.tier1Implemented : false;
      });
      if (targets.length === 0) return;
      quotaRefreshRunningRef.current = true;
      void Promise.allSettled(targets.map((acct) => refreshAccountUsage(acct.account_id)))
        .then(async (results) => {
          if (!alive) return;
          const updated = new Map<string, AccountSummary>();
          for (const item of results) {
            if (item.status === 'fulfilled' && item.value.status === 200 && item.value.body.ok && item.value.body.data?.account) {
              updated.set(item.value.body.data.account.account_id, item.value.body.data.account);
            }
          }
          if (updated.size > 0) {
            setAccounts((prev) => prev.map((a) => updated.get(a.account_id) ?? a));
          }
        })
        .finally(() => {
          quotaRefreshRunningRef.current = false;
        });
    }, QUOTA_REFRESH_INTERVAL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  // IT-02: PKCE / Device Code 授权会话存在且处于 pending 时轮询状态；收到终态或卸载时立刻清理。
  useEffect(() => {
    if (!pkceSession || pkceSession.state !== 'pending') return;
    let alive = true;
    const sessionId = pkceSession.session_id;
    const timer = setInterval(() => {
      void getPkceLoginStatus(sessionId).then(
        async (res) => {
          if (!alive) return;
          if (res.status === 404) {
            setPkceSession(null);
            setPkceError('授权会话已过期，请重新发起浏览器授权');
            return;
          }
          if (res.status !== 200 || !res.body.ok || !res.body.data) return;
          const st = res.body.data;
          if (st.state === 'completed') {
            setPkceSession(null);
            setManualCode('');
            setPkceError(null);
            setLoginOpen(false);
            setNotice({
              tone: 'info',
              text: `已登录订阅账号 ${st.account?.account_id ?? pkceSession.account_id}`,
            });
            await reload();
          } else if (st.state === 'failed' || st.state === 'expired' || st.state === 'cancelled') {
            setPkceSession(null);
            setPkceError(st.error ?? (st.state === 'cancelled' ? '已取消授权' : '授权失败或已过期，请重试'));
          }
        },
        () => {
          // 瞬时轮询网络失败不立刻终止会话，等待下一次轮询或用户手动粘贴授权码
        },
      );
    }, PKCE_POLL_INTERVAL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [pkceSession, reload]);

  const tier1Providers = useMemo(() => providers.filter((p) => p.tier1Implemented), [providers]);
  const tier2Providers = useMemo(() => providers.filter((p) => !p.tier1Implemented), [providers]);
  const selectedProvider = tier1Providers.find((p) => p.id === providerId) ?? tier1Providers[0] ?? null;
  const selectedPreset = presets.find((p) => p.id === selectedPresetId) ?? null;
  const isApiKeyProvider = selectedProvider?.category === 'api_key';
  const isCustomProvider = selectedProvider?.id === 'custom-api';
  const availableAuthModes = providerAuthModes(selectedProvider);
  const effectiveAuthMode: LoginAuthMode = availableAuthModes.includes(authMode)
    ? authMode
    : defaultAuthModeFor(selectedProvider);
  const riskWarningText = selectedProvider?.oauthRiskWarning ?? SUBSCRIPTION_OAUTH_RISK_WARNING;
  const isDeviceCodeSession =
    pkceSession !== null && (pkceSession.flow === 'device_code' || Boolean(pkceSession.user_code));
  const deviceVerificationUri =
    pkceSession?.verification_uri || pkceSession?.verification_uri_complete || pkceSession?.authorize_url || '';
  const deviceOpenUrl =
    pkceSession?.verification_uri_complete || pkceSession?.verification_uri || pkceSession?.authorize_url || '';

  const filteredPresets = useMemo(() => {
    const q = presetQuery.trim().toLowerCase();
    return presets.filter((preset) => {
      if (presetTab !== 'all' && preset.group !== presetTab) return false;
      if (!q) return true;
      return (
        preset.name.toLowerCase().includes(q) ||
        preset.id.toLowerCase().includes(q) ||
        preset.provider.toLowerCase().includes(q) ||
        preset.baseUrl.toLowerCase().includes(q) ||
        preset.description.toLowerCase().includes(q)
      );
    });
  }, [presets, presetTab, presetQuery]);

  const filteredAccounts = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return accounts.filter((acct) => {
      const isApi = acct.auth_mode === 'api_key';
      if (listFilter === 'api_key' && !isApi) return false;
      if (listFilter === 'subscription' && isApi) return false;
      if (!q) return true;
      return (
        acct.account_id.toLowerCase().includes(q) ||
        acct.provider.toLowerCase().includes(q) ||
        (acct.label ?? '').toLowerCase().includes(q) ||
        (acct.base_url ?? '').toLowerCase().includes(q) ||
        (acct.default_model ?? '').toLowerCase().includes(q) ||
        (acct.notes ?? '').toLowerCase().includes(q)
      );
    });
  }, [accounts, listQuery, listFilter]);

  const modelSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const m of fetchedModels) {
      if (!seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
    for (const m of selectedPreset?.models ?? []) {
      if (!seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
    for (const m of selectedProvider?.defaultModels ?? []) {
      if (!seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
    return out.slice(0, 18);
  }, [fetchedModels, selectedPreset, selectedProvider]);

  const activeApiKeyUrl = selectedPreset?.apiKeyUrl || selectedProvider?.apiKeyUrl || null;
  const activeWebsiteUrl = websiteUrl || selectedPreset?.websiteUrl || selectedProvider?.websiteUrl || null;
  const defaultBaseUrlForSelected = selectedPreset?.baseUrl || selectedProvider?.defaultBaseUrl || '';

  const openAddDialog = (initialPreset?: ProviderPreset, forProfile?: AccountProfileItem) => {
    setDialogMode('add');
    setPendingBindProfile(forProfile ?? null);
    setSetupToken('');
    setShowSecret(false);
    setPkceSession(null);
    setPkceError(null);
    setManualCode('');
    setCopyFeedback(null);
    setDialogProbe(null);
    setFetchedModels([]);
    setPresetTab('all');
    setPresetQuery('');

    if (forProfile) {
      const targetProvId = resolveAccountProviderForProfile(forProfile.provider, tier1Providers);
      const matchedPreset =
        presets.find((p) => p.provider === targetProvId && p.id === targetProvId) ??
        presets.find((p) => p.provider === targetProvId) ??
        null;
      const prov = tier1Providers.find((p) => p.id === targetProvId) ?? selectedProvider ?? null;
      setSelectedPresetId(matchedPreset?.id ?? null);
      setProviderId(targetProvId);
      setAccountId(uniqueAccountSlug(targetProvId, accounts));
      setLabel(forProfile.id);
      setAuthMode(matchedPreset ? presetAuthToLoginMode(matchedPreset.authMode) : defaultAuthModeFor(prov));
      setBaseUrl(matchedPreset?.baseUrl ?? prov?.defaultBaseUrl ?? '');
      setApiFormat(matchedPreset?.apiFormat ?? prov?.defaultApiFormat ?? 'openai.chat.v1');
      setDefaultModel(forProfile.model || matchedPreset?.defaultModel || prov?.defaultModels[0] || '');
      setNotes(`用于模型 ${forProfile.id}`);
      setWebsiteUrl(matchedPreset?.websiteUrl ?? prov?.websiteUrl ?? '');
    } else if (initialPreset) {
      setSelectedPresetId(initialPreset.id);
      setProviderId(initialPreset.provider);
      setAccountId(uniqueAccountSlug(initialPreset.id, accounts));
      setLabel(initialPreset.name);
      setAuthMode(presetAuthToLoginMode(initialPreset.authMode));
      setBaseUrl(initialPreset.baseUrl);
      setApiFormat(initialPreset.apiFormat);
      setDefaultModel(initialPreset.defaultModel);
      setNotes('');
      setWebsiteUrl(initialPreset.websiteUrl ?? '');
    } else {
      const prov = selectedProvider ?? tier1Providers[0] ?? null;
      const pid = prov?.id ?? 'claude-sub';
      setSelectedPresetId(null);
      setProviderId(pid);
      setAccountId(`${pid}-default`);
      setLabel('');
      setAuthMode(defaultAuthModeFor(prov));
      setBaseUrl(prov?.defaultBaseUrl ?? '');
      setApiFormat(prov?.defaultApiFormat ?? 'openai.chat.v1');
      setDefaultModel(prov?.defaultModels[0] ?? '');
      setNotes('');
      setWebsiteUrl(prov?.websiteUrl ?? '');
    }
    setLoginOpen(true);
  };

  const openBindDialog = (prof: AccountProfileItem, suggestedAccountId?: string) => {
    setBindTarget(prof);
    const currentAcct = prof.account ?? '';
    const fallback =
      suggestedAccountId ??
      accounts.find((a) => accountsMatchProvider(a.provider, prof.provider))?.account_id ??
      accounts[0]?.account_id ??
      '';
    setBindAccountId(currentAcct || fallback);
  };

  const triggerBindProfileAccount = (profileId: string, nextAccountId: string) => {
    setBindTarget(null);
    startWrite({
      action: 'profile.edit',
      args: {
        profile: profileId,
        account: nextAccountId,
      },
    });
  };

  const openEditDialog = (acct: AccountSummary) => {
    const prov = providers.find((p) => p.id === acct.provider) ?? null;
    setDialogMode('edit');
    setSelectedPresetId(null);
    setProviderId(acct.provider);
    setAccountId(acct.account_id);
    setLabel(acct.label ?? '');
    setAuthMode(
      acct.auth_mode === 'api_key'
        ? 'api_key'
        : acct.auth_mode === 'device_code'
          ? 'device_code'
          : acct.auth_mode === 'setup_token'
            ? 'token'
            : 'pkce',
    );
    setSetupToken('');
    setShowSecret(false);
    setBaseUrl(acct.base_url ?? prov?.defaultBaseUrl ?? '');
    setApiFormat(acct.api_format ?? prov?.defaultApiFormat ?? 'openai.chat.v1');
    setDefaultModel(acct.default_model ?? '');
    setNotes(acct.notes ?? '');
    setWebsiteUrl(acct.website_url ?? prov?.websiteUrl ?? '');
    setPkceSession(null);
    setPkceError(null);
    setManualCode('');
    setCopyFeedback(null);
    setDialogProbe(cardProbes[acct.account_id] ?? null);
    setFetchedModels(cardProbes[acct.account_id]?.models ?? []);
    setLoginOpen(true);
  };

  const openDuplicateDialog = (acct: AccountSummary) => {
    const prov = providers.find((p) => p.id === acct.provider) ?? null;
    setDialogMode('add');
    setSelectedPresetId(null);
    setProviderId(acct.provider);
    setAccountId(uniqueAccountSlug(`${acct.account_id}-copy`, accounts));
    setLabel(acct.label ? `${acct.label} (副本)` : `${acct.account_id} (副本)`);
    setAuthMode(
      acct.auth_mode === 'api_key'
        ? 'api_key'
        : acct.auth_mode === 'device_code'
          ? 'device_code'
          : acct.auth_mode === 'setup_token'
            ? 'token'
            : defaultAuthModeFor(prov),
    );
    setSetupToken('');
    setShowSecret(false);
    setBaseUrl(acct.base_url ?? prov?.defaultBaseUrl ?? '');
    setApiFormat(acct.api_format ?? prov?.defaultApiFormat ?? 'openai.chat.v1');
    setDefaultModel(acct.default_model ?? '');
    setNotes(acct.notes ?? '');
    setWebsiteUrl(acct.website_url ?? prov?.websiteUrl ?? '');
    setPkceSession(null);
    setPkceError(null);
    setManualCode('');
    setCopyFeedback(null);
    setDialogProbe(null);
    setFetchedModels([]);
    setLoginOpen(true);
  };

  const onSelectPreset = (preset: ProviderPreset) => {
    setSelectedPresetId(preset.id);
    setProviderId(preset.provider);
    setAccountId(uniqueAccountSlug(preset.id, accounts));
    setLabel(preset.name);
    setAuthMode(presetAuthToLoginMode(preset.authMode));
    setBaseUrl(preset.baseUrl);
    setApiFormat(preset.apiFormat);
    setDefaultModel(preset.defaultModel);
    setWebsiteUrl(preset.websiteUrl ?? '');
    setPkceError(null);
    setDialogProbe(null);
    setFetchedModels([]);
  };

  const onSelectProvider = (nextProvider: string) => {
    setSelectedPresetId(null);
    setProviderId(nextProvider);
    setAccountId(`${nextProvider}-default`);
    setSetupToken('');
    setPkceError(null);
    setDialogProbe(null);
    setFetchedModels([]);
    const found = tier1Providers.find((p) => p.id === nextProvider) ?? null;
    setAuthMode(defaultAuthModeFor(found));
    setBaseUrl(found?.defaultBaseUrl ?? '');
    setApiFormat(found?.defaultApiFormat ?? 'openai.chat.v1');
    setDefaultModel(found?.defaultModels[0] ?? '');
    setWebsiteUrl(found?.websiteUrl ?? '');
  };

  const openBrowserUrl = (url: string) => {
    if (!url) return;
    if (hostHasOpenExternal()) {
      void hostOpenExternal(url);
      return;
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const onCopyValue = async (value: string, prefix?: string) => {
    const res = await copyText(value);
    setCopyFeedback(res === 'copied' && prefix ? `${prefix}${COPY_RESULT_TEXT[res]}` : COPY_RESULT_TEXT[res]);
  };

  const onDialogTest = async (fetchModels = true) => {
    setTestingDialog(true);
    setPkceError(null);
    try {
      const trimmedBase = baseUrl.trim();
      const trimmedSecret = setupToken.trim();
      const res = await testAccountConnection({
        ...(dialogMode === 'edit' ? { account_id: accountId.trim() } : {}),
        provider: providerId,
        ...(trimmedBase ? { base_url: trimmedBase } : {}),
        api_format: apiFormat,
        ...(trimmedSecret
          ? effectiveAuthMode === 'api_key'
            ? { api_key: trimmedSecret }
            : { token: trimmedSecret }
          : {}),
        ...(defaultModel.trim() ? { model: defaultModel.trim() } : {}),
        fetch_models: fetchModels,
      });
      if (res.status === 200 && res.body.ok && res.body.data) {
        setDialogProbe(res.body.data);
        if (res.body.data.models.length > 0) {
          setFetchedModels(res.body.data.models);
          if (!defaultModel.trim()) {
            setDefaultModel(res.body.data.models[0]);
          }
        }
        if (dialogMode === 'edit') {
          setCardProbes((prev) => ({ ...prev, [accountId.trim()]: res.body.data! }));
        }
      } else {
        setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '测试连接失败'));
      }
    } finally {
      setTestingDialog(false);
    }
  };

  const onCardTest = async (acct: AccountSummary) => {
    setBusyId(acct.account_id);
    setNotice(null);
    try {
      const res = await testAccountConnection({ account_id: acct.account_id, fetch_models: true });
      if (res.status === 200 && res.body.ok && res.body.data) {
        const probe = res.body.data;
        setCardProbes((prev) => ({ ...prev, [acct.account_id]: probe }));
        setNotice({
          tone: probe.reachable && probe.auth_ok !== false ? 'info' : 'danger',
          text: `${acct.account_id} 测试结果：${probeSummaryText(probe)}`,
        });
      } else {
        setNotice({ tone: 'danger', text: res.body.messages[0] ?? (res.body.output.join('\n') || '测试连接失败') });
      }
    } finally {
      setBusyId(null);
    }
  };

  const onLoginSubmit = async () => {
    setSubmitting(true);
    setNotice(null);
    setPkceError(null);
    setCopyFeedback(null);
    try {
      const trimmedBase = baseUrl.trim();
      const trimmedModel = defaultModel.trim();
      const trimmedLabel = label.trim();
      const trimmedNotes = notes.trim();
      const trimmedWebsite = websiteUrl.trim();
      const optionalMeta = {
        ...(trimmedLabel ? { label: trimmedLabel } : {}),
        ...(trimmedBase && trimmedBase !== (selectedProvider?.defaultBaseUrl ?? '')
          ? { base_url: trimmedBase }
          : isCustomProvider && trimmedBase
            ? { base_url: trimmedBase }
            : {}),
        ...(apiFormat && (isCustomProvider || apiFormat !== (selectedProvider?.defaultApiFormat ?? apiFormat))
          ? { api_format: apiFormat }
          : {}),
        ...(trimmedModel ? { default_model: trimmedModel } : {}),
        ...(trimmedNotes ? { notes: trimmedNotes } : {}),
        ...(trimmedWebsite && trimmedWebsite !== (selectedProvider?.websiteUrl ?? '')
          ? { website_url: trimmedWebsite }
          : {}),
      };

      if (dialogMode === 'edit') {
        const res = await updateAccount({
          account_id: accountId.trim(),
          label: trimmedLabel || null,
          base_url: trimmedBase || null,
          api_format: apiFormat,
          default_model: trimmedModel || null,
          notes: trimmedNotes || null,
          website_url: trimmedWebsite || null,
          ...(setupToken.trim()
            ? isApiKeyProvider || effectiveAuthMode === 'api_key'
              ? { api_key: setupToken.trim() }
              : { token: setupToken.trim() }
            : {}),
        });
        if (res.status === 200 && res.body.ok && res.body.data?.account) {
          setSetupToken('');
          setLoginOpen(false);
          setNotice({ tone: 'info', text: `已更新供应商凭据 ${res.body.data.account.account_id}` });
          await reload();
        } else {
          setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '保存修改失败'));
        }
        return;
      }

      if (effectiveAuthMode === 'api_key') {
        const res = await loginAccount({
          provider: providerId,
          account_id: accountId.trim(),
          mode: 'api_key',
          token: setupToken,
          ...optionalMeta,
        });
        if (res.status === 200 && res.body.ok && res.body.data?.account) {
          const savedAcctId = res.body.data.account.account_id;
          const targetProf = pendingBindProfile;
          setSetupToken('');
          setPendingBindProfile(null);
          setLoginOpen(false);
          setNotice({
            tone: 'info',
            text: targetProf
              ? `已保存 API Key 账号 ${savedAcctId}，可立即绑定到模型 ${targetProf.id}`
              : `已保存 API Key 账号 ${savedAcctId}`,
            ...(targetProf ? { bindAction: { profileId: targetProf.id, accountId: savedAcctId } } : {}),
          });
          await reload();
        } else {
          setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '保存 API Key 失败'));
        }
        return;
      }

      if (effectiveAuthMode === 'token') {
        const res = await loginAccount({
          provider: providerId,
          account_id: accountId.trim(),
          mode: 'token',
          token: setupToken,
          ...optionalMeta,
        });
        if (res.status === 200 && res.body.ok && res.body.data?.account) {
          const savedAcctId = res.body.data.account.account_id;
          const targetProf = pendingBindProfile;
          setSetupToken('');
          setPendingBindProfile(null);
          setLoginOpen(false);
          setNotice({
            tone: 'info',
            text: targetProf
              ? `已登录订阅账号 ${savedAcctId}，可立即绑定到模型 ${targetProf.id}`
              : `已登录订阅账号 ${savedAcctId}`,
            ...(targetProf ? { bindAction: { profileId: targetProf.id, accountId: savedAcctId } } : {}),
          });
          await reload();
        } else {
          setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '登录失败'));
        }
        return;
      }

      if (effectiveAuthMode === 'device_code') {
        const res = await startPkceLogin({
          provider: providerId,
          account_id: accountId.trim(),
          mode: 'device_code',
          ...optionalMeta,
        });
        if (res.status === 200 && res.body.ok && res.body.data) {
          const session = res.body.data;
          setPkceSession(session);
          setManualCode('');
          const openUrl = session.verification_uri_complete || session.verification_uri || session.authorize_url;
          if (openUrl && hostHasOpenExternal()) {
            void hostOpenExternal(openUrl);
          }
        } else {
          setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '获取设备码失败'));
        }
        return;
      }

      const res = await startPkceLogin({
        provider: providerId,
        account_id: accountId.trim(),
        ...optionalMeta,
      });
      if (res.status === 200 && res.body.ok && res.body.data) {
        const session = res.body.data;
        setPkceSession(session);
        setManualCode('');
        if (hostHasOpenExternal()) {
          void hostOpenExternal(session.authorize_url);
        }
      } else {
        setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '发起浏览器授权失败'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onCompleteManualCode = async () => {
    if (!pkceSession || !manualCode.trim()) return;
    setSubmitting(true);
    setPkceError(null);
    try {
      const res = await completePkceLogin(pkceSession.session_id, manualCode.trim());
      if (res.status === 200 && res.body.ok && res.body.data?.state === 'completed') {
        const acctId = res.body.data.account?.account_id ?? pkceSession.account_id;
        setPkceSession(null);
        setManualCode('');
        setLoginOpen(false);
        setNotice({ tone: 'info', text: `已登录订阅账号 ${acctId}` });
        await reload();
      } else {
        setPkceError(res.body.messages[0] ?? (res.body.data?.error || '提交授权码失败'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const onCancelPkce = async () => {
    const active = pkceSession;
    setPkceSession(null);
    setManualCode('');
    setPkceError(null);
    setCopyFeedback(null);
    if (active) {
      try {
        await cancelPkceLogin(active.session_id);
      } catch {
        // 忽略取消时的连接错误
      }
    }
  };

  const onCloseDialog = () => {
    if (submitting || testingDialog) return;
    if (pkceSession) {
      void onCancelPkce();
    }
    setLoginOpen(false);
  };

  const onRefresh = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await refreshAccount(id);
      if (res.status === 200 && res.body.ok) {
        setNotice({ tone: 'info', text: `已刷新账号 ${id}` });
        await reload();
      } else {
        setNotice({ tone: 'danger', text: res.body.messages[0] ?? (res.body.output.join('\n') || '刷新失败') });
      }
    } finally {
      setBusyId(null);
    }
  };

  const onUsage = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await refreshAccountUsage(id);
      if (res.status === 200 && res.body.ok) {
        setNotice({ tone: 'info', text: `已更新账号 ${id} 用量快照` });
        await reload();
      } else {
        setNotice({ tone: 'danger', text: res.body.messages[0] ?? (res.body.output.join('\n') || '查询用量失败') });
      }
    } finally {
      setBusyId(null);
    }
  };

  const onLogout = async (id: string) => {
    setBusyId(id);
    setNotice(null);
    try {
      const res = await logoutAccount(id);
      if (res.status === 200 && res.body.ok) {
        setCardProbes((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setNotice({ tone: 'info', text: `已注销账号 ${id}` });
        await reload();
      } else {
        setNotice({ tone: 'danger', text: res.body.messages[0] ?? (res.body.output.join('\n') || '注销失败') });
      }
    } finally {
      setBusyId(null);
    }
  };

  const submitDisabled =
    submitting ||
    testingDialog ||
    !accountId.trim() ||
    (isCustomProvider && !baseUrl.trim()) ||
    (dialogMode === 'add' && (effectiveAuthMode === 'token' || effectiveAuthMode === 'api_key') && !setupToken.trim());

  const apiKeyCount = accounts.filter((a) => a.auth_mode === 'api_key').length;
  const subCount = accounts.length - apiKeyCount;
  const profilesByAccount = useMemo(() => {
    const map = new Map<string, AccountProfileItem[]>();
    for (const prof of profiles) {
      const acctId = prof.account?.trim();
      if (!acctId) continue;
      const list = map.get(acctId) ?? [];
      list.push(prof);
      map.set(acctId, list);
    }
    return map;
  }, [profiles]);

  const postsByProfile = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of hubPosts) {
      const profId = row.profile?.trim();
      if (!profId) continue;
      const list = map.get(profId) ?? [];
      const postName = HUB_POST_LABELS[row.post] ?? row.post;
      if (!list.includes(postName)) list.push(postName);
      map.set(profId, list);
    }
    return map;
  }, [hubPosts]);

  return (
    <section className="tt-accounts" aria-label="账号与凭据管理">
      <Card
        title="账号与凭据管理（订阅 OAuth / API Key）"
        actions={
          <div className="tt-accounts__head-actions">
            {tier1Providers.length > 0 && (
              <Tag tone="neutral">{`已支持 ${tier1Providers.length} 家提供方`}</Tag>
            )}
            <Button variant="ghost" size="sm" disabled={loading} onClick={() => void reload()}>
              刷新账号
            </Button>
            <Button variant="primary" size="sm" onClick={() => openAddDialog()}>
              添加 / 登录账号
            </Button>
          </div>
        }
      >
        <p className="tt-accounts__hint">
          支持官方 API、国内 Coding Plan、订阅 OAuth 与 OpenAI / Anthropic 兼容中转站；凭据保存在本机全局加密保险库，跨仓库共享，支持一键预设填充、自定义 Base URL、拉取模型与连通性测速。
        </p>

        {notice && (
          <div className="tt-accounts__notice">
            <Banner tone={notice.tone}>
              <div className="tt-accounts__notice-inner">
                <span>{notice.text}</span>
                {notice.bindAction && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      const action = notice.bindAction!;
                      setNotice(null);
                      triggerBindProfileAccount(action.profileId, action.accountId);
                    }}
                  >
                    {`立即绑定到 ${notice.bindAction.profileId}`}
                  </Button>
                )}
              </div>
            </Banner>
          </div>
        )}

        {accounts.length > 0 && (
          <div className="tt-accounts__toolbar">
            <div className="tt-accounts__filter-tabs" role="tablist" aria-label="按类型筛选凭据">
              <Button
                variant={listFilter === 'all' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setListFilter('all')}
              >
                {`全部（${accounts.length}）`}
              </Button>
              <Button
                variant={listFilter === 'api_key' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setListFilter('api_key')}
              >
                {`API / 中转（${apiKeyCount}）`}
              </Button>
              <Button
                variant={listFilter === 'subscription' ? 'secondary' : 'ghost'}
                size="sm"
                onClick={() => setListFilter('subscription')}
              >
                {`订阅 OAuth（${subCount}）`}
              </Button>
            </div>
            <div className="tt-accounts__search-wrap">
              <TextField
                label="筛选已保存凭据"
                value={listQuery}
                onChange={(e) => setListQuery(e.target.value)}
                placeholder="按账号 ID、备注、提供方、地址或模型搜索…"
              />
            </div>
          </div>
        )}

        {loading && accounts.length === 0 ? (
          <p className="tt-accounts__empty">正在读取已登录账号…</p>
        ) : accounts.length === 0 ? (
          <div className="tt-accounts__empty-box">
            <p className="tt-accounts__empty">
              还没有已保存的供应商或账号凭据。点击右上角「添加 / 登录账号」或下方常用预设快速接入。
            </p>
            {presets.length > 0 && (
              <div className="tt-accounts__quick-presets">
                {presets.slice(0, 6).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="tt-accounts__quick-preset"
                    onClick={() => openAddDialog(preset)}
                  >
                    <span className="tt-accounts__quick-preset-name">{preset.name}</span>
                    <span className="tt-accounts__quick-preset-host">{presetHostHint(preset.baseUrl)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : filteredAccounts.length === 0 ? (
          <p className="tt-accounts__empty">没有匹配当前筛选条件的凭据。</p>
        ) : (
          <div className="tt-accounts__list">
            {filteredAccounts.map((acct) => {
              const prov = providers.find((p) => p.id === acct.provider);
              const busy = busyId === acct.account_id;
              const usage = acct.last_usage;
              const alerts = accountThresholdAlerts(acct);
              const canCheckUsage = prov ? prov.supportsUsage : acct.auth_mode !== 'api_key';
              const formatLabel = apiFormatShortLabel(acct.api_format);
              const probe = cardProbes[acct.account_id];
              const boundProfiles = profilesByAccount.get(acct.account_id) ?? [];
              return (
                <div key={acct.account_id} className="tt-accounts__row" data-account-id={acct.account_id}>
                  <div className="tt-accounts__meta">
                    <div className="tt-accounts__title">
                      <strong>{acct.account_id}</strong>
                      <Tag tone={statusTone(acct.status)}>{statusLabel(acct.status)}</Tag>
                      <Tag tone="neutral">{acct.provider}</Tag>
                      <Tag tone="neutral">{accountAuthModeLabel(acct.auth_mode)}</Tag>
                      {formatLabel && <Tag tone="info">{formatLabel}</Tag>}
                      {alerts.map((alert) => (
                        <Tag key={alert.key} tone={alert.tone}>
                          {alert.label}
                        </Tag>
                      ))}
                      {acct.label && <span className="tt-accounts__label">{acct.label}</span>}
                    </div>
                    <div className="tt-accounts__sub">
                      <span className="tt-accounts__sub-item">{prov?.displayName ?? acct.provider}</span>
                      {acct.base_url && (
                        <span className="tt-accounts__sub-item tt-accounts__mono-pill" title={acct.base_url}>
                          地址 {acct.base_url}
                        </span>
                      )}
                      {acct.default_model && (
                        <span className="tt-accounts__sub-item tt-accounts__mono-pill">
                          默认模型 {acct.default_model}
                        </span>
                      )}
                      {boundProfiles.length > 0 && (
                        <span className="tt-accounts__sub-item">
                          用于模型 {boundProfiles.map((p) => p.id).join('、')}
                        </span>
                      )}
                      {acct.plan_tier && <span className="tt-accounts__sub-item">档位 {acct.plan_tier}</span>}
                      {acct.expires_at && <span className="tt-accounts__sub-item">过期 {acct.expires_at}</span>}
                      {usage && (
                        <span className="tt-accounts__sub-item">
                          用量（{usage.status}
                          {typeof usage.window_5h_remaining_pct === 'number' ? ` · 5h 剩 ${usage.window_5h_remaining_pct}%` : ''}
                          {typeof usage.window_7d_remaining_pct === 'number' ? ` · 7d 剩 ${usage.window_7d_remaining_pct}%` : ''}
                          ）
                        </span>
                      )}
                      {acct.notes && <span className="tt-accounts__sub-item">备注 {acct.notes}</span>}
                    </div>
                    {probe && (
                      <div className="tt-accounts__probe">
                        <Tag tone={probeTone(probe)}>{probeSummaryText(probe)}</Tag>
                      </div>
                    )}
                  </div>
                  <div className="tt-accounts__actions">
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void onCardTest(acct)}>
                      测试连接
                    </Button>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => openEditDialog(acct)}>
                      编辑
                    </Button>
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => openDuplicateDialog(acct)}>
                      复制配置
                    </Button>
                    {acct.has_refresh_token && (
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void onRefresh(acct.account_id)}>
                        刷新令牌
                      </Button>
                    )}
                    {canCheckUsage && (
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void onUsage(acct.account_id)}>
                        查询用量
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void onLogout(acct.account_id)}>
                      注销
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {tier1Providers.length > 0 && (
          <div className="tt-accounts__tier2">
            <Button variant="ghost" size="sm" onClick={() => setCatalogOpen((open) => !open)}>
              {catalogOpen
                ? `收起已支持提供方一览（${tier1Providers.length}）`
                : `已支持提供方一览（${tier1Providers.length}）`}
            </Button>
            {catalogOpen && (
              <div className="tt-accounts__tier2-list">
                {tier1Providers.map((prov) => (
                  <div key={prov.id} className="tt-accounts__tier2-item">
                    <span className="tt-accounts__tier2-id">{prov.id}</span>
                    <span className="tt-accounts__tier2-name">{prov.displayName}</span>
                    <Tag tone="neutral">{providerCategoryLabel(prov.category)}</Tag>
                    <Tag tone="neutral">{prov.authModes.join(' / ')}</Tag>
                    {prov.defaultBaseUrl && (
                      <span className="tt-accounts__tier2-url">{prov.defaultBaseUrl}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tier2Providers.length > 0 && (
          <div className="tt-accounts__tier2">
            <Button variant="ghost" size="sm" onClick={() => setTier2Open((open) => !open)}>
              {tier2Open ? `收起后续可扩展类型（${tier2Providers.length}）` : `后续可扩展类型（${tier2Providers.length}）`}
            </Button>
            {tier2Open && (
              <div className="tt-accounts__tier2-list">
                {tier2Providers.map((prov) => (
                  <div key={prov.id} className="tt-accounts__tier2-item">
                    <span className="tt-accounts__tier2-id">{prov.id}</span>
                    <span className="tt-accounts__tier2-name">{prov.displayName}</span>
                    <Tag tone="neutral">{prov.authModes.join(' / ')}</Tag>
                    <Tag tone="neutral">后续接入</Tag>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {profiles.length > 0 && (
        <div className="tt-accounts__models-card">
          <Card
            title={`已有模型与凭据状态（${profiles.length} 个 Profile）`}
            actions={
              <Tag tone="neutral">
                {`已绑定 ${profiles.filter((p) => Boolean(p.account)).length} / ${profiles.length}`}
              </Tag>
            }
          >
            <p className="tt-accounts__hint">
              显示当前配置中全部已登记的模型 Profile 及其凭据来源；可一键为已有模型配置供应商 API Key / OAuth 凭据，或关联到已保存的供应商账号。
            </p>
            <div className="tt-accounts__list">
              {profiles.map((prof) => {
                const boundAcct = prof.account
                  ? accounts.find((a) => a.account_id === prof.account) ?? null
                  : null;
                const matchedAcct = !prof.account
                  ? accounts.find((a) => accountsMatchProvider(a.provider, prof.provider)) ?? null
                  : null;
                const liveEntry = quizsLive.find(
                  (item) =>
                    item.provider &&
                    accountsMatchProvider(item.provider, prof.provider) &&
                    item.status?.state === 'ready',
                );
                const credEnvs = Array.isArray(prof.credential_env) ? prof.credential_env : [];
                let bindingTag: { tone: 'success' | 'attention' | 'danger' | 'info' | 'neutral'; label: string };
                if (prof.account) {
                  if (boundAcct && boundAcct.status === 'active') {
                    bindingTag = { tone: 'success', label: `已绑定账号 ${prof.account}` };
                  } else if (boundAcct) {
                    bindingTag = {
                      tone: boundAcct.status === 'expiring' ? 'attention' : 'danger',
                      label: `绑定账号 ${prof.account}（${statusLabel(boundAcct.status)}）`,
                    };
                  } else {
                    bindingTag = { tone: 'danger', label: `绑定账号 ${prof.account}（未找到）` };
                  }
                } else if (liveEntry) {
                  bindingTag = { tone: 'success', label: `Quizs 证书就绪（${liveEntry.provider}）` };
                } else if (credEnvs.length > 0) {
                  bindingTag = { tone: 'info', label: `环境变量 ${credEnvs.join('、')}` };
                } else if (matchedAcct) {
                  bindingTag = {
                    tone: 'attention',
                    label: `未绑定（已有同提供方凭据 ${matchedAcct.account_id}）`,
                  };
                } else {
                  bindingTag = { tone: 'attention', label: '未配置供应商凭据' };
                }
                return (
                  <div key={prof.id} className="tt-accounts__row" data-profile-id={prof.id}>
                    <div className="tt-accounts__meta">
                      <div className="tt-accounts__title">
                        <strong>{prof.id}</strong>
                        <Tag tone={bindingTag.tone}>{bindingTag.label}</Tag>
                        <Tag tone="neutral">{`${prof.provider}/${prof.model}`}</Tag>
                        {prof.options?.thinking && <Tag tone="neutral">{`thinking ${prof.options.thinking}`}</Tag>}
                      </div>
                      <div className="tt-accounts__sub">
                        <span className="tt-accounts__sub-item">{`runtime ${prof.runtime}`}</span>
                        {(postsByProfile.get(prof.id)?.length ?? 0) > 0 && (
                          <span className="tt-accounts__sub-item">
                            {`用于岗位 ${postsByProfile.get(prof.id)!.join('、')}`}
                          </span>
                        )}
                        {boundAcct?.base_url && (
                          <span className="tt-accounts__sub-item tt-accounts__mono-pill">
                            地址 {boundAcct.base_url}
                          </span>
                        )}
                        {boundAcct?.label && (
                          <span className="tt-accounts__sub-item">{`凭据备注 ${boundAcct.label}`}</span>
                        )}
                      </div>
                    </div>
                    <div className="tt-accounts__actions">
                      {boundAcct && (
                        <Button variant="ghost" size="sm" onClick={() => openEditDialog(boundAcct)}>
                          编辑凭据
                        </Button>
                      )}
                      {accounts.length > 0 && (
                        <Button
                          variant={matchedAcct && !prof.account ? 'secondary' : 'ghost'}
                          size="sm"
                          onClick={() => openBindDialog(prof, matchedAcct?.account_id)}
                        >
                          {prof.account ? '更换凭据' : matchedAcct ? '关联已有凭据' : '绑定凭据'}
                        </Button>
                      )}
                      <Button
                        variant={!prof.account && !matchedAcct && !liveEntry && credEnvs.length === 0 ? 'secondary' : 'ghost'}
                        size="sm"
                        onClick={() => openAddDialog(undefined, prof)}
                      >
                        {prof.account ? '新建凭据' : '配置凭据'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      )}

      <Dialog
        open={bindTarget !== null}
        onClose={() => setBindTarget(null)}
        title={bindTarget ? `为模型 ${bindTarget.id} 绑定供应商凭据` : '绑定供应商凭据'}
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setBindTarget(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={!bindTarget}
              onClick={() => {
                if (bindTarget) triggerBindProfileAccount(bindTarget.id, bindAccountId);
              }}
            >
              下一步（确认写入）
            </Button>
          </>
        }
      >
        {bindTarget && (
          <div className="tt-accounts__form">
            <p className="tt-accounts__hint">
              {`模型 ${bindTarget.id}（${bindTarget.provider}/${bindTarget.model}）：选择要关联的全局供应商凭据，或留空解除绑定。`}
            </p>
            <Select
              label="选择供应商凭据"
              value={bindAccountId}
              options={[
                { value: '', label: '不绑定账号（改用环境变量或默认证书）' },
                ...accounts.map((a) => ({
                  value: a.account_id,
                  label: `${a.label ? `${a.label} · ` : ''}${a.account_id}（${a.provider} · ${statusLabel(a.status)}${a.default_model ? ` · ${a.default_model}` : ''}）`,
                })),
              ]}
              onChange={(e) => setBindAccountId(e.target.value)}
            />
          </div>
        )}
      </Dialog>

      <WriteFlow flow={writeFlow} />

      <Dialog
        open={loginOpen}
        onClose={onCloseDialog}
        dismissible={!submitting && !testingDialog}
        size="lg"
        title={dialogMode === 'edit' ? `编辑供应商凭据 · ${accountId}` : '添加 / 登录账号'}
        footer={
          pkceSession ? (
            <>
              <Button variant="ghost" size="md" disabled={submitting} onClick={() => void onCancelPkce()}>
                取消授权
              </Button>
              {!isDeviceCodeSession && (
                <Button
                  variant="primary"
                  size="md"
                  disabled={submitting || !manualCode.trim()}
                  onClick={() => void onCompleteManualCode()}
                >
                  {submitting ? '正在校验…' : '提交授权码'}
                </Button>
              )}
            </>
          ) : (
            <div className="tt-accounts__footer-split">
              <Button
                variant="secondary"
                size="md"
                disabled={testingDialog || submitting || (isCustomProvider && !baseUrl.trim())}
                onClick={() => void onDialogTest(true)}
              >
                {testingDialog ? '正在测速…' : '测试连接'}
              </Button>
              <div className="tt-accounts__footer-right">
                <Button variant="ghost" size="md" disabled={submitting || testingDialog} onClick={onCloseDialog}>
                  取消
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  disabled={submitDisabled}
                  onClick={() => void onLoginSubmit()}
                >
                  {submitting ? '正在处理…' : submitButtonLabel(effectiveAuthMode, dialogMode)}
                </Button>
              </div>
            </div>
          )
        }
      >
        <div className="tt-accounts__form">
          {!pkceSession && dialogMode === 'add' && presets.length > 0 && (
            <div className="tt-accounts__presets" aria-label="供应商预设">
              <div className="tt-accounts__presets-head">
                <div className="tt-accounts__preset-tabs" role="tablist" aria-label="预设分类">
                  {PRESET_TABS.map((tab) => (
                    <Button
                      key={tab.value}
                      variant={presetTab === tab.value ? 'secondary' : 'ghost'}
                      size="sm"
                      onClick={() => setPresetTab(tab.value)}
                    >
                      {tab.label}
                    </Button>
                  ))}
                </div>
                <input
                  type="search"
                  className="tt-accounts__preset-search"
                  aria-label="搜索供应商预设"
                  value={presetQuery}
                  onChange={(e) => setPresetQuery(e.target.value)}
                  placeholder="搜索预设（如 OpenRouter、DeepSeek、Ollama…）"
                />
              </div>
              <div className="tt-accounts__preset-grid">
                {filteredPresets.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-preset-id={preset.id}
                      className={active ? 'tt-accounts__preset tt-accounts__preset--active' : 'tt-accounts__preset'}
                      onClick={() => onSelectPreset(preset)}
                    >
                      <div className="tt-accounts__preset-top">
                        <span className="tt-accounts__preset-name">{preset.name}</span>
                        <Tag tone={active ? 'brand' : 'neutral'}>{presetGroupBadge(preset.group)}</Tag>
                      </div>
                      <span className="tt-accounts__preset-host">{presetHostHint(preset.baseUrl)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {isApiKeyProvider ? (
            <Banner tone="info">
              {isCustomProvider
                ? '官方 API Key 路由（自定义中转 / 兼容网关）：密钥仅保存在本机加密保险库（quizs:account:<id>），支持自定义 Base URL 与协议格式。'
                : '官方 API Key 路由：密钥仅保存在本机加密保险库（quizs:account:<id>），不写入仓库或日志。'}
            </Banner>
          ) : (
            <Banner tone="warning">{riskWarningText}</Banner>
          )}

          {pkceError && <Banner tone="danger">{pkceError}</Banner>}

          {dialogProbe && !pkceSession && (
            <Banner tone={dialogProbe.reachable && dialogProbe.auth_ok !== false ? 'info' : 'danger'}>
              {`连接测试：${probeSummaryText(dialogProbe)}`}
            </Banner>
          )}

          {pkceSession ? (
            isDeviceCodeSession ? (
              <div className="tt-accounts__pkce">
                <p className="tt-accounts__pkce-status">
                  正在等待浏览器完成设备授权…（{pkceSession.provider} / {pkceSession.account_id}）
                </p>
                {pkceSession.user_code && (
                  <div className="tt-accounts__device-code">
                    <code className="tt-accounts__device-code-value">{pkceSession.user_code}</code>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void onCopyValue(pkceSession.user_code!, '设备码')}
                    >
                      复制设备码
                    </Button>
                  </div>
                )}
                <div className="tt-accounts__pkce-url">
                  <code className="tt-accounts__pkce-code">{deviceVerificationUri}</code>
                  <div className="tt-accounts__pkce-actions">
                    <Button variant="secondary" size="sm" onClick={() => openBrowserUrl(deviceOpenUrl)}>
                      在浏览器中打开
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void onCopyValue(deviceVerificationUri, '链接')}>
                      复制链接
                    </Button>
                    {copyFeedback && <span className="tt-accounts__pkce-copy">{copyFeedback}</span>}
                  </div>
                </div>
              </div>
            ) : (
              <div className="tt-accounts__pkce">
                <p className="tt-accounts__pkce-status">
                  正在等待浏览器回调完成授权（{pkceSession.provider} / {pkceSession.account_id}）…
                </p>
                <div className="tt-accounts__pkce-url">
                  <code className="tt-accounts__pkce-code">{pkceSession.authorize_url}</code>
                  <div className="tt-accounts__pkce-actions">
                    <Button variant="secondary" size="sm" onClick={() => openBrowserUrl(pkceSession.authorize_url)}>
                      在浏览器中打开
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => void onCopyValue(pkceSession.authorize_url)}>
                      复制链接
                    </Button>
                    {copyFeedback && <span className="tt-accounts__pkce-copy">{copyFeedback}</span>}
                  </div>
                </div>
                <TextField
                  label="粘贴回调链接或授权码"
                  mono
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="若浏览器未能自动回调，请粘贴完整回调 URL 或 code"
                  help="支持完整 callback URL（含 code 与 state）或纯授权码"
                />
              </div>
            )
          ) : (
            <>
              <div className="tt-accounts__provider-row">
                <Select
                  label="服务提供商"
                  value={providerId}
                  disabled={dialogMode === 'edit'}
                  options={tier1Providers.map((p) => ({
                    value: p.id,
                    label: `[${providerCategoryLabel(p.category)}] ${p.id} — ${p.displayName}`,
                  }))}
                  onChange={(e) => onSelectProvider(e.target.value)}
                />
                {(activeApiKeyUrl || activeWebsiteUrl) && (
                  <div className="tt-accounts__provider-links">
                    {activeApiKeyUrl && (
                      <Button variant="ghost" size="sm" onClick={() => openBrowserUrl(activeApiKeyUrl)}>
                        获取 API Key
                      </Button>
                    )}
                    {activeWebsiteUrl && activeWebsiteUrl !== activeApiKeyUrl && (
                      <Button variant="ghost" size="sm" onClick={() => openBrowserUrl(activeWebsiteUrl)}>
                        打开官网
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="tt-accounts__grid-2">
                <TextField
                  label="账号 ID"
                  mono
                  readOnly={dialogMode === 'edit'}
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  help={dialogMode === 'edit' ? '账号 ID 创建后不可修改' : '仅允许小写字母、数字及 . _ -'}
                />
                <TextField
                  label="备注名称（可选）"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={isApiKeyProvider ? '例如：主力 API Key / OpenRouter 中转' : '例如：主力 Pro 账号'}
                />
              </div>

              {!isApiKeyProvider && dialogMode === 'add' && availableAuthModes.length > 0 && (
                <Select
                  label="认证方式"
                  value={effectiveAuthMode}
                  options={availableAuthModes.map((m) => ({
                    value: m,
                    label: authModeOptionLabel(m),
                  }))}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (isLoginAuthMode(next)) setAuthMode(next);
                  }}
                />
              )}

              {(effectiveAuthMode === 'api_key' || (dialogMode === 'edit' && isApiKeyProvider)) && (
                <div className="tt-accounts__secret-row">
                  <div className="tt-accounts__secret-input">
                    <TextField
                      label="API Key"
                      type={showSecret ? 'text' : 'password'}
                      mono
                      value={setupToken}
                      onChange={(e) => setSetupToken(e.target.value)}
                      placeholder={
                        dialogMode === 'edit'
                          ? '留空保持当前密钥不变；输入新值则轮换密钥'
                          : 'sk-... 或对应平台 API Key'
                      }
                      help="仅写入本地加密存储，不会回显或写入仓库配置"
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="tt-accounts__secret-toggle"
                    onClick={() => setShowSecret((prev) => !prev)}
                  >
                    {showSecret ? '隐藏' : '显示'}
                  </Button>
                </div>
              )}

              {(effectiveAuthMode === 'token' || (dialogMode === 'edit' && !isApiKeyProvider)) && (
                <div className="tt-accounts__secret-row">
                  <div className="tt-accounts__secret-input">
                    <TextField
                      label="Setup Token"
                      type={showSecret ? 'text' : 'password'}
                      mono
                      value={setupToken}
                      onChange={(e) => setSetupToken(e.target.value)}
                      placeholder={
                        dialogMode === 'edit'
                          ? '留空保持当前令牌不变；输入新值则替换令牌'
                          : '粘贴来自官方 CLI 导出的访问令牌 / Setup Token'
                      }
                      help="仅写入本地加密存储，不会回显或写入仓库配置"
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="tt-accounts__secret-toggle"
                    onClick={() => setShowSecret((prev) => !prev)}
                  >
                    {showSecret ? '隐藏' : '显示'}
                  </Button>
                </div>
              )}

              <div className="tt-accounts__endpoint-row">
                <div className="tt-accounts__endpoint-input">
                  <TextField
                    label="API 请求地址（Base URL）"
                    mono
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder={defaultBaseUrlForSelected || 'https://api.example.com/v1'}
                    help={
                      isCustomProvider
                        ? '必填：支持 HTTPS 中转站或本地回环 http://127.0.0.1:端口/v1（系统自动补全接口路径）'
                        : '可修改为自建代理 / 中转地址；留空则使用官方默认端点'
                    }
                  />
                </div>
                {defaultBaseUrlForSelected && baseUrl !== defaultBaseUrlForSelected && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="tt-accounts__endpoint-reset"
                    onClick={() => setBaseUrl(defaultBaseUrlForSelected)}
                  >
                    恢复默认
                  </Button>
                )}
              </div>

              <div className="tt-accounts__grid-2">
                <Select
                  label="上游协议格式"
                  value={apiFormat}
                  options={API_FORMAT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                  onChange={(e) => {
                    if (isApiWireFormatValue(e.target.value)) setApiFormat(e.target.value);
                  }}
                />
                <div className="tt-accounts__model-col">
                  <TextField
                    label="默认模型（可选）"
                    mono
                    value={defaultModel}
                    onChange={(e) => setDefaultModel(e.target.value)}
                    placeholder="例如 gpt-5 / claude-sonnet-4-20250514"
                  />
                </div>
              </div>

              <div className="tt-accounts__models-bar">
                <div className="tt-accounts__models-head">
                  <span className="tt-accounts__models-label">
                    {fetchedModels.length > 0 ? `已拉取模型（${fetchedModels.length}）` : '推荐模型快捷选择'}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={testingDialog || submitting || (isCustomProvider && !baseUrl.trim())}
                    onClick={() => void onDialogTest(true)}
                  >
                    {testingDialog ? '拉取中…' : '拉取模型'}
                  </Button>
                </div>
                {modelSuggestions.length > 0 && (
                  <div className="tt-accounts__model-chips">
                    {modelSuggestions.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={defaultModel === m ? 'tt-accounts__chip tt-accounts__chip--active' : 'tt-accounts__chip'}
                        onClick={() => setDefaultModel(m)}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <TextField
                label="备注说明（可选）"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="例如：团队共享额度 / 仅用于执行端 / 月底到期"
              />
            </>
          )}
        </div>
      </Dialog>
    </section>
  );
}
