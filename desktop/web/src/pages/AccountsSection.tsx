import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  SUBSCRIPTION_OAUTH_RISK_WARNING,
  bindProfileAccount,
  cancelPkceLogin,
  completePkceLogin,
  getHubRoles,
  getPkceLoginStatus,
  getProfiles,
  getQuizsLive,
  getRoles,
  listAccountProviders,
  listAccounts,
  loginAccount,
  logoutAccount,
  preview,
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
  type RolesData,
} from '../api';
import { Banner, Button, COPY_RESULT_TEXT, Card, Checkbox, Dialog, Select, Tag, TextField, copyText } from '../components';
import { hostHasOpenExternal, hostOpenExternal } from '../live/hostOpen';
import { liveClient } from '../live/mode';
import { isValidAccountModelId, parseModelListInput, resolveAccountModels, roleName } from './readonly1/roles-logic';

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
  { value: 'cn_coding_plan', label: '国产模型 / Coding Plan' },
  { value: 'official_api', label: '官方 API' },
  { value: 'custom_relay', label: '中转 / 自定义' },
  { value: 'subscription_oauth', label: '订阅 OAuth' },
];

const QUICK_PRESET_PRIORITY: readonly string[] = [
  'aliyun-bailian',
  'deepseek-api',
  'zhipu-open',
  'glm-api',
  'moonshot-kimi',
  'volcengine-ark',
  'siliconflow',
  'custom-openai',
];

const API_FORMAT_OPTIONS: readonly { value: ApiWireFormat; label: string }[] = [
  { value: 'openai.chat.v1', label: 'OpenAI Chat Completions（openai.chat.v1）' },
  { value: 'anthropic.messages.v1', label: 'Anthropic Messages（anthropic.messages.v1）' },
  { value: 'codex.responses.v1', label: 'OpenAI Codex Responses（codex.responses.v1）' },
  { value: 'gemini.codeassist.v1', label: 'Gemini Code Assist（gemini.codeassist.v1）' },
];

const HUB_POST_LABELS: Readonly<Record<string, string>> = {
  coordinator: '协调人',
  planner: '规划端',
  contract: '合同端',
  gate: '门禁端',
  audit: '审核端',
  exec: '执行端',
};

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

function accountsMatchProvider(acctProvider: string, profileProvider: string): boolean {
  const a = acctProvider.trim().toLowerCase();
  const p = profileProvider.trim().toLowerCase();
  if (a === p) return true;
  if (PROFILE_PROVIDER_ALIASES[p] === a) return true;
  if (PROFILE_PROVIDER_ALIASES[a] === p) return true;
  return false;
}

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
  const cleanBase =
    base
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

function dedupeModelList(items: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function formatModelsPreview(models: readonly string[]): string {
  if (models.length === 0) return '';
  const shown = models.slice(0, 3).join('、');
  return models.length > 3 ? `${shown} 等 ${models.length} 个` : shown;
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

function validProbeModels(probe: AccountTestResult | undefined): string[] | undefined {
  if (!probe || !probe.reachable || probe.auth_ok === false) return undefined;
  const valid = probe.models.filter(isValidAccountModelId);
  return valid.length > 0 ? valid : undefined;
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
  if (probe.models.length > 0) parts.push(`读取到 ${probe.models.length} 个可用模型`);
  else if (probe.note) parts.push(probe.note);
  return parts.join(' · ');
}

function probeTone(probe: AccountTestResult): 'success' | 'attention' | 'danger' {
  if (!probe.reachable || probe.auth_ok === false) return 'danger';
  if (probe.auth_ok === true) return 'success';
  return 'attention';
}

type AccountProfileItem = ProfilesData['profiles'][number] & { account?: string | null };
type LooseRoleRow = RolesData['roles'][number] & {
  binding?: { mode?: string; profile?: string } | null;
  profile?: string | null;
};

interface ConfiguredRoleModelRow {
  key: string;
  roleLabel: string;
  kindLabel: '核心角色' | '协作岗位';
  profile: AccountProfileItem;
  fullModel: string;
  thinking: string | null;
  boundAcct: AccountSummary | null;
  credEnvs: string[];
  liveEntry: QuizsLiveRow | null;
}

type AccountNotice = {
  tone: 'info' | 'danger';
  text: string;
  showGoRoles?: boolean;
};

export function AccountsSection() {
  const secretInputId = useId();
  const secretHelpId = useId();
  const endpointInputId = useId();
  const endpointHelpId = useId();
  const customModelInputId = useId();
  const customModelHelpId = useId();

  const [providers, setProviders] = useState<AccountProviderDescriptor[]>([]);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [profiles, setProfiles] = useState<AccountProfileItem[]>([]);
  const [roles, setRoles] = useState<LooseRoleRow[]>([]);
  const [hubPosts, setHubPosts] = useState<HubPostRow[]>([]);
  const [quizsLive, setQuizsLive] = useState<QuizsLiveRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<AccountNotice | null>(null);

  // Credential deletion confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<{
    account: AccountSummary;
    boundProfiles: AccountProfileItem[];
  } | null>(null);
  const [unbindBeforeDelete, setUnbindBeforeDelete] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Account list search & filter
  const [listQuery, setListQuery] = useState('');
  const [listFilter, setListFilter] = useState<ListFilter>('all');
  const [cardProbes, setCardProbes] = useState<Record<string, AccountTestResult>>({});

  // Add / Edit Provider Dialog state
  const [loginOpen, setLoginOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<DialogMode>('add');
  const [addStep, setAddStep] = useState<1 | 2>(1);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [presetTab, setPresetTab] = useState<PresetTab>('all');
  const [presetQuery, setPresetQuery] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [providerId, setProviderId] = useState('claude-sub');
  const [accountId, setAccountId] = useState('claude-sub-default');
  const [label, setLabel] = useState('');
  const [authMode, setAuthMode] = useState<LoginAuthMode>('pkce');
  const [setupToken, setSetupToken] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiFormat, setApiFormat] = useState<ApiWireFormat>('anthropic.messages.v1');
  const [customModels, setCustomModels] = useState<string[]>([]);
  const [modelDraftInput, setModelDraftInput] = useState('');
  const [modelDraftError, setModelDraftError] = useState<string | null>(null);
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
      const [provRes, acctRes, profRes, rolesRes, liveRes, hubRes] = await Promise.all([
        listAccountProviders(),
        listAccounts(),
        getProfiles().catch(() => null),
        getRoles().catch(() => null),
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
        }
      }
      if (acctRes.ok && acctRes.data && Array.isArray(acctRes.data.accounts)) {
        setAccounts(acctRes.data.accounts);
      }
      if (profRes && profRes.ok && profRes.data && Array.isArray(profRes.data.profiles)) {
        setProfiles(profRes.data.profiles);
      }
      if (rolesRes && rolesRes.ok && rolesRes.data && Array.isArray(rolesRes.data.roles)) {
        setRoles(rolesRes.data.roles as LooseRoleRow[]);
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
            if (
              item.status === 'fulfilled' &&
              item.value.status === 200 &&
              item.value.body.ok &&
              item.value.body.data?.account
            ) {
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
            const savedAcctId = st.account?.account_id ?? pkceSession.account_id;
            setPkceSession(null);
            setManualCode('');
            setPkceError(null);
            setLoginOpen(false);
            setNotice({
              tone: 'info',
              text: `已添加订阅凭据 ${savedAcctId}，可前往「角色与模型」按角色选择该凭据提供的模型`,
              showGoRoles: true,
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
        preset.description.toLowerCase().includes(q) ||
        preset.models.some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [presets, presetTab, presetQuery]);

  const quickPresets = useMemo(() => {
    const picked: ProviderPreset[] = [];
    const seen = new Set<string>();
    for (const id of QUICK_PRESET_PRIORITY) {
      const hit = presets.find((p) => p.id === id);
      if (hit && !seen.has(hit.id)) {
        seen.add(hit.id);
        picked.push(hit);
      }
    }
    for (const preset of presets) {
      if (picked.length >= 8) break;
      if (!seen.has(preset.id)) {
        seen.add(preset.id);
        picked.push(preset);
      }
    }
    return picked.slice(0, 8);
  }, [presets]);

  const filteredAccounts = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return accounts.filter((acct) => {
      const isApi = acct.auth_mode === 'api_key';
      if (listFilter === 'api_key' && !isApi) return false;
      if (listFilter === 'subscription' && isApi) return false;
      if (!q) return true;
      const resolved = resolveAccountModels(acct, providers, presets, validProbeModels(cardProbes[acct.account_id]));
      return (
        acct.account_id.toLowerCase().includes(q) ||
        acct.provider.toLowerCase().includes(q) ||
        (acct.label ?? '').toLowerCase().includes(q) ||
        (acct.base_url ?? '').toLowerCase().includes(q) ||
        resolved.models.some((m) => m.toLowerCase().includes(q)) ||
        (acct.notes ?? '').toLowerCase().includes(q)
      );
    });
  }, [accounts, providers, presets, cardProbes, listQuery, listFilter]);

  const matchedPresetByUrl = useMemo(() => {
    if (selectedPreset) return selectedPreset;
    const norm = baseUrl.trim().toLowerCase().replace(/\/+$/, '');
    if (!norm) return null;
    return presets.find((p) => p.baseUrl.trim().toLowerCase().replace(/\/+$/, '') === norm) ?? null;
  }, [selectedPreset, baseUrl, presets]);

  const quickAddPresetModels = useMemo(() => {
    const base = matchedPresetByUrl?.models ?? selectedProvider?.defaultModels ?? [];
    return dedupeModelList(base).slice(0, 12);
  }, [matchedPresetByUrl, selectedProvider]);

  const activeApiKeyUrl = selectedPreset?.apiKeyUrl || selectedProvider?.apiKeyUrl || null;
  const activeWebsiteUrl = websiteUrl || selectedPreset?.websiteUrl || selectedProvider?.websiteUrl || null;
  const defaultBaseUrlForSelected = selectedPreset?.baseUrl || selectedProvider?.defaultBaseUrl || '';

  const goRoles = () => {
    window.location.hash = '#/roles';
  };

  const openAddDialog = (initialPreset?: ProviderPreset) => {
    setDialogMode('add');
    setSetupToken('');
    setShowSecret(false);
    setPkceSession(null);
    setPkceError(null);
    setManualCode('');
    setCopyFeedback(null);
    setDialogProbe(null);
    setFetchedModels([]);
    setCustomModels([]);
    setModelDraftInput('');
    setModelDraftError(null);
    setPresetTab('all');
    setPresetQuery('');

    if (initialPreset) {
      setSelectedPresetId(initialPreset.id);
      setProviderId(initialPreset.provider);
      setAccountId(uniqueAccountSlug(initialPreset.id, accounts));
      setLabel(initialPreset.name);
      setAuthMode(presetAuthToLoginMode(initialPreset.authMode));
      setBaseUrl(initialPreset.baseUrl);
      setApiFormat(initialPreset.apiFormat);
      setNotes('');
      setWebsiteUrl(initialPreset.websiteUrl ?? '');
      setAdvancedOpen(initialPreset.provider === 'custom-api' && !initialPreset.baseUrl);
      setAddStep(2);
    } else {
      const prov = selectedProvider ?? tier1Providers[0] ?? null;
      const pid = prov?.id ?? 'claude-sub';
      setSelectedPresetId(null);
      setProviderId(pid);
      setAccountId(uniqueAccountSlug(pid, accounts));
      setLabel('');
      setAuthMode(defaultAuthModeFor(prov));
      setBaseUrl(prov?.defaultBaseUrl ?? '');
      setApiFormat(prov?.defaultApiFormat ?? 'openai.chat.v1');
      setNotes('');
      setWebsiteUrl(prov?.websiteUrl ?? '');
      setAdvancedOpen(pid === 'custom-api');
      setAddStep(presets.length > 0 ? 1 : 2);
    }
    setLoginOpen(true);
  };

  const openEditDialog = (acct: AccountSummary) => {
    const prov = providers.find((p) => p.id === acct.provider) ?? null;
    setDialogMode('edit');
    setAddStep(2);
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
    const existingModels = dedupeModelList([
      ...(Array.isArray(acct.models) ? acct.models : []),
      ...(acct.default_model ? [acct.default_model] : []),
    ]);
    setCustomModels(existingModels);
    setModelDraftInput('');
    setModelDraftError(null);
    setNotes(acct.notes ?? '');
    setWebsiteUrl(acct.website_url ?? prov?.websiteUrl ?? '');
    setPkceSession(null);
    setPkceError(null);
    setManualCode('');
    setCopyFeedback(null);
    const cachedProbe = cardProbes[acct.account_id] ?? null;
    setDialogProbe(cachedProbe);
    setFetchedModels(cachedProbe ? cachedProbe.models.filter(isValidAccountModelId) : []);
    setAdvancedOpen(true);
    setLoginOpen(true);
  };

  const openDuplicateDialog = (acct: AccountSummary) => {
    const prov = providers.find((p) => p.id === acct.provider) ?? null;
    setDialogMode('add');
    setAddStep(2);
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
    const existingModels = dedupeModelList([
      ...(Array.isArray(acct.models) ? acct.models : []),
      ...(acct.default_model ? [acct.default_model] : []),
    ]);
    setCustomModels(existingModels);
    setModelDraftInput('');
    setModelDraftError(null);
    setNotes(acct.notes ?? '');
    setWebsiteUrl(acct.website_url ?? prov?.websiteUrl ?? '');
    setPkceSession(null);
    setPkceError(null);
    setManualCode('');
    setCopyFeedback(null);
    setDialogProbe(null);
    setFetchedModels([]);
    setAdvancedOpen(true);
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
    setWebsiteUrl(preset.websiteUrl ?? '');
    setPkceError(null);
    setDialogProbe(null);
    setFetchedModels([]);
    setCustomModels([]);
    setModelDraftInput('');
    setModelDraftError(null);
    setAdvancedOpen(preset.provider === 'custom-api' && !preset.baseUrl);
    if (dialogMode === 'add') setAddStep(2);
  };

  const onEnterCustomProviderStep = () => {
    const customPreset = presets.find((p) => p.id === 'custom-openai') ?? presets.find((p) => p.provider === 'custom-api' && !p.baseUrl);
    if (customPreset) {
      onSelectPreset(customPreset);
      return;
    }
    onSelectProvider('custom-api');
    setAdvancedOpen(true);
    setAddStep(2);
  };

  const onSelectProvider = (nextProvider: string) => {
    setSelectedPresetId(null);
    setProviderId(nextProvider);
    setAccountId(uniqueAccountSlug(nextProvider, accounts));
    setSetupToken('');
    setPkceError(null);
    setDialogProbe(null);
    setFetchedModels([]);
    setCustomModels([]);
    setModelDraftInput('');
    setModelDraftError(null);
    const found = tier1Providers.find((p) => p.id === nextProvider) ?? null;
    setAuthMode(defaultAuthModeFor(found));
    setBaseUrl(found?.defaultBaseUrl ?? '');
    setApiFormat(found?.defaultApiFormat ?? 'openai.chat.v1');
    setWebsiteUrl(found?.websiteUrl ?? '');
    if (nextProvider === 'custom-api') setAdvancedOpen(true);
  };

  const onAddCustomModels = () => {
    const { valid, invalid } = parseModelListInput(modelDraftInput);
    if (invalid.length > 0) {
      setModelDraftError(`模型 ID 格式不正确（仅允许字母、数字与 . _ : / @ + -）：${invalid.join('、')}`);
      return;
    }
    if (valid.length === 0) {
      setModelDraftError('请输入模型 ID');
      return;
    }
    setCustomModels((prev) => dedupeModelList([...prev, ...valid]));
    setModelDraftInput('');
    setModelDraftError(null);
  };

  const onTogglePresetModel = (modelId: string) => {
    setCustomModels((prev) =>
      prev.includes(modelId) ? prev.filter((item) => item !== modelId) : [...prev, modelId],
    );
    setModelDraftError(null);
  };

  const onRemoveCustomModel = (modelId: string) => {
    setCustomModels((prev) => prev.filter((item) => item !== modelId));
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
        fetch_models: fetchModels,
      });
      if (res.status === 200 && res.body.ok && res.body.data) {
        const validFetched = res.body.data.models.filter(isValidAccountModelId);
        setDialogProbe(res.body.data);
        setFetchedModels(validFetched);
        if (validFetched.length > 0) {
          setCustomModels((prev) => dedupeModelList([...prev, ...validFetched]).slice(0, 200));
        }
      } else {
        setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '测试连接失败'));
      }
    } catch (err) {
      setPkceError(err instanceof Error ? err.message : '测试连接请求失败');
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
        if (probe.reachable && probe.auth_ok !== false) {
          const validFetched = probe.models.filter(isValidAccountModelId);
          if (validFetched.length > 0) {
            const existing = Array.isArray(acct.models) ? acct.models : [];
            const merged = dedupeModelList([...existing, ...validFetched]).slice(0, 200);
            if (merged.length > existing.length) {
              const updated = await updateAccount({ account_id: acct.account_id, models: merged }).catch(() => null);
              if (updated && updated.status === 200 && updated.body.ok && updated.body.data?.account) {
                setAccounts((prev) =>
                  prev.map((a) => (a.account_id === acct.account_id ? updated.body.data!.account : a)),
                );
              }
            }
          }
          setNotice({
            tone: 'info',
            text:
              validFetched.length > 0
                ? `${acct.account_id} 测试结果：${probeSummaryText(probe)}，已可在「角色与模型」中直接选用`
                : `${acct.account_id} 测试结果：${probeSummaryText(probe)}`,
            showGoRoles: validFetched.length > 0,
          });
        } else {
          setNotice({
            tone: 'danger',
            text: `${acct.account_id} 测试结果：${probeSummaryText(probe)}`,
          });
        }
      } else {
        setNotice({ tone: 'danger', text: res.body.messages[0] ?? (res.body.output.join('\n') || '测试连接失败') });
      }
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : '测试连接请求失败' });
    } finally {
      setBusyId(null);
    }
  };

  const onLoginSubmit = async () => {
    if (!accountId.trim() || (isCustomProvider && !baseUrl.trim())) {
      setAdvancedOpen(true);
      return;
    }
    // 如果用户在「手动新增可选模型」框里填了值但还没点「新增模型」，提交时自动校验并合并，避免白输。
    let pendingValidModels: string[] = [];
    if (modelDraftInput.trim()) {
      const parsed = parseModelListInput(modelDraftInput);
      if (parsed.invalid.length > 0) {
        setModelDraftError(`模型 ID 格式不正确：${parsed.invalid.join('、')}`);
        return;
      }
      pendingValidModels = parsed.valid;
    }

    setSubmitting(true);
    setNotice(null);
    setPkceError(null);
    setCopyFeedback(null);
    try {
      const trimmedBase = baseUrl.trim();
      const trimmedLabel = label.trim();
      const trimmedNotes = notes.trim();
      const trimmedWebsite = websiteUrl.trim();
      const combinedModels = dedupeModelList([...customModels, ...pendingValidModels]).slice(0, 200);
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
        ...(combinedModels.length > 0 ? { models: combinedModels } : {}),
        ...(trimmedNotes ? { notes: trimmedNotes } : {}),
        ...(trimmedWebsite && trimmedWebsite !== (selectedProvider?.websiteUrl ?? '')
          ? { website_url: trimmedWebsite }
          : {}),
      };

      if (dialogMode === 'edit') {
        const effectiveEditBaseUrl =
          !isCustomProvider && trimmedBase && trimmedBase === (selectedProvider?.defaultBaseUrl ?? '')
            ? null
            : trimmedBase || null;
        const res = await updateAccount({
          account_id: accountId.trim(),
          label: trimmedLabel || null,
          base_url: effectiveEditBaseUrl,
          api_format: apiFormat,
          default_model: null,
          models: combinedModels.length > 0 ? combinedModels : null,
          notes: trimmedNotes || null,
          website_url: trimmedWebsite || null,
          ...(setupToken.trim()
            ? isApiKeyProvider || effectiveAuthMode === 'api_key'
              ? { api_key: setupToken.trim() }
              : { token: setupToken.trim() }
            : {}),
        });
        if (res.status === 200 && res.body.ok && res.body.data?.account) {
          const updatedAcct = res.body.data.account;
          setCardProbes((prev) => {
            if (!Object.prototype.hasOwnProperty.call(prev, updatedAcct.account_id)) return prev;
            const next = { ...prev };
            delete next[updatedAcct.account_id];
            return next;
          });
          setSetupToken('');
          setModelDraftInput('');
          setLoginOpen(false);
          setNotice({
            tone: 'info',
            text: `已更新凭据 ${updatedAcct.account_id}，可在「角色与模型」中按角色选择模型`,
            showGoRoles: true,
          });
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
          const savedAcct = res.body.data.account;
          setSetupToken('');
          setModelDraftInput('');
          setLoginOpen(false);
          setNotice({
            tone: 'info',
            text: `已保存 API Key 凭据 ${savedAcct.account_id}，现在可前往「角色与模型」为角色选择该凭据提供的模型`,
            showGoRoles: true,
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
          const savedAcct = res.body.data.account;
          setSetupToken('');
          setModelDraftInput('');
          setLoginOpen(false);
          setNotice({
            tone: 'info',
            text: `已保存订阅凭据 ${savedAcct.account_id}，现在可前往「角色与模型」为角色选择该凭据提供的模型`,
            showGoRoles: true,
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
    } catch (err) {
      setPkceError(err instanceof Error ? err.message : '保存凭据请求失败');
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
        const savedAcctId = res.body.data.account?.account_id ?? pkceSession.account_id;
        setPkceSession(null);
        setManualCode('');
        setLoginOpen(false);
        setNotice({
          tone: 'info',
          text: `已添加订阅凭据 ${savedAcctId}，现在可前往「角色与模型」为角色选择该凭据提供的模型`,
          showGoRoles: true,
        });
        await reload();
      } else {
        setPkceError(res.body.messages[0] ?? (res.body.data?.error || '提交授权码失败'));
      }
    } catch (err) {
      setPkceError(err instanceof Error ? err.message : '提交授权码请求失败');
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
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : '刷新请求失败' });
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
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : '查询用量请求失败' });
    } finally {
      setBusyId(null);
    }
  };

  const openDeleteDialog = (acct: AccountSummary, boundProfiles: AccountProfileItem[]) => {
    setDeleteTarget({ account: acct, boundProfiles });
    setUnbindBeforeDelete(true);
    setDeleteError(null);
  };

  const onConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const { account: acct, boundProfiles } = deleteTarget;
    setDeleting(true);
    setDeleteError(null);
    setNotice(null);
    let unboundCount = 0;
    try {
      if (boundProfiles.length > 0 && unbindBeforeDelete) {
        for (const prof of boundProfiles) {
          const prevRes = await preview('profile.edit', { profile: prof.id, account: '' });
          if (prevRes.status !== 200 || !prevRes.body.ok || !prevRes.body.data?.confirmation) {
            setDeleteError(prevRes.body.messages[0] ?? `无法解除模型 ${prof.id} 的凭据关联，已中止删除`);
            return;
          }
          if (prevRes.body.data.needs_yes) {
            setDeleteError(`模型 ${prof.id} 当前存在运行中任务，已中止自动解绑与删除`);
            return;
          }
          const bindRes = await bindProfileAccount(prof.id, '', prevRes.body.data.confirmation);
          if (bindRes.status !== 200 || !bindRes.body.ok) {
            setDeleteError(bindRes.body.messages[0] ?? `解除模型 ${prof.id} 绑定失败，已中止删除`);
            return;
          }
          unboundCount += 1;
        }
      }
      const res = await logoutAccount(acct.account_id);
      if (res.status === 200 && res.body.ok) {
        setCardProbes((prev) => {
          const next = { ...prev };
          delete next[acct.account_id];
          return next;
        });
        setDeleteTarget(null);
        const removedRecord = res.body.data?.removed_record;
        const removedSecret = res.body.data?.removed_secret;
        if (removedRecord === false && removedSecret === false) {
          setNotice({ tone: 'info', text: `凭据 ${acct.account_id} 已不存在，已刷新列表` });
        } else {
          setNotice({
            tone: 'info',
            text:
              unboundCount > 0
                ? `已删除凭据 ${acct.account_id}（已从本机凭据库移除，并解除 ${unboundCount} 个模型配置的关联）`
                : `已删除凭据 ${acct.account_id}（已从本机凭据库移除）`,
          });
        }
        await reload();
      } else {
        setDeleteError(res.body.messages[0] ?? (res.body.output.join('\n') || '删除凭据失败'));
      }
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '操作请求失败，已中止删除');
    } finally {
      setDeleting(false);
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

  const profileMap = useMemo(() => {
    const map = new Map<string, AccountProfileItem>();
    for (const p of profiles) map.set(p.id, p);
    return map;
  }, [profiles]);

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

  // 角色 -> 对应模型（只在用户配置好凭据并在「角色与模型」配置好对应模型后展示）
  const configuredRoleRows = useMemo(() => {
    const rows: ConfiguredRoleModelRow[] = [];
    const buildRow = (
      key: string,
      roleLabel: string,
      kindLabel: '核心角色' | '协作岗位',
      prof: AccountProfileItem,
      overrideThinking?: string | null,
    ): ConfiguredRoleModelRow | null => {
      const acctId = prof.account?.trim() ?? '';
      const boundAcct = acctId ? accounts.find((a) => a.account_id === acctId) ?? null : null;
      const credEnvs = Array.isArray(prof.credential_env) ? prof.credential_env : [];
      const liveEntry =
        quizsLive.find(
          (item) =>
            item.provider &&
            accountsMatchProvider(item.provider, prof.provider) &&
            item.status?.state === 'ready',
        ) ?? null;
      const hasConfiguredCredential = Boolean(acctId) || credEnvs.length > 0 || liveEntry !== null;
      if (!hasConfiguredCredential) return null;
      return {
        key,
        roleLabel,
        kindLabel,
        profile: prof,
        fullModel: prof.provider && prof.model ? `${prof.provider}/${prof.model}` : prof.model || prof.id,
        thinking: overrideThinking ?? prof.options?.thinking ?? null,
        boundAcct,
        credEnvs,
        liveEntry,
      };
    };

    for (const r of roles) {
      const mode = r.binding?.mode;
      if (mode !== 'headless') continue;
      const profId = (typeof r.profile === 'string' && r.profile) || r.binding?.profile || '';
      if (!profId) continue;
      const prof = profileMap.get(profId);
      if (!prof) continue;
      const row = buildRow(`role:${r.role}`, roleName(r.role), '核心角色', prof);
      if (row) rows.push(row);
    }

    for (const post of hubPosts) {
      if (post.source === 'default') continue;
      const profId = post.profile?.trim() ?? '';
      if (!profId) continue;
      const prof = profileMap.get(profId);
      if (!prof) continue;
      const labelText = HUB_POST_LABELS[post.post] ?? post.post;
      const row = buildRow(`hub:${post.post}`, labelText, '协作岗位', prof, post.thinking);
      if (row) rows.push(row);
    }

    return rows;
  }, [roles, hubPosts, profileMap, accounts, quizsLive]);

  const roleLabelsByAccount = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const row of configuredRoleRows) {
      const acctId = row.profile.account?.trim();
      if (!acctId) continue;
      const list = map.get(acctId) ?? [];
      if (!list.includes(row.roleLabel)) list.push(row.roleLabel);
      map.set(acctId, list);
    }
    return map;
  }, [configuredRoleRows]);

  const probeFetchedEmpty =
    dialogProbe !== null && dialogProbe.reachable && dialogProbe.auth_ok !== false && fetchedModels.length === 0;
  const isAddWizard = dialogMode === 'add' && !pkceSession && presets.length > 0;
  const showProviderStep = isAddWizard && addStep === 1;
  const showConfigStep = !pkceSession && (!isAddWizard || addStep === 2);
  const dialogTitle =
    dialogMode === 'edit'
      ? `编辑供应商凭据 · ${accountId}`
      : pkceSession
        ? '添加 / 登录账号'
        : isAddWizard
          ? addStep === 1
            ? '添加凭据 · 第 1 步：选择供应商'
            : '添加凭据 · 第 2 步：配置密钥'
          : '添加 / 登录账号';

  return (
    <section className="tt-accounts" aria-label="账号与凭据管理">
      <Card
        title="账号与凭据管理（订阅 OAuth / API Key）"
        actions={
          <div className="tt-accounts__head-actions">
            {tier1Providers.length > 0 && (
              <Tag tone="neutral">{`已支持 ${tier1Providers.length} 家提供方`}</Tag>
            )}
            {accounts.length > 0 && (
              <Button variant="secondary" size="sm" onClick={goRoles}>
                前往「角色与模型」
              </Button>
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
          在这里添加常用的大模型平台 API Key 或订阅账号（密钥仅保存在本机加密保险库）。凭据添加完成即可，随后到「角色与模型」按角色选择该凭据提供的模型。
        </p>

        {notice && (
          <div className="tt-accounts__notice">
            <Banner tone={notice.tone}>
              <div className="tt-accounts__notice-inner">
                <span>{notice.text}</span>
                {notice.showGoRoles && (
                  <Button variant="secondary" size="sm" onClick={goRoles}>
                    去「角色与模型」配置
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
              <input
                type="search"
                className="tt-field__input"
                aria-label="筛选已保存凭据"
                value={listQuery}
                onChange={(e) => setListQuery(e.target.value)}
                placeholder="按账号 ID、显示名称、平台、地址或模型搜索…"
              />
            </div>
          </div>
        )}

        {loading && accounts.length === 0 ? (
          <p className="tt-accounts__empty">正在读取已保存凭据…</p>
        ) : accounts.length === 0 ? (
          <div className="tt-accounts__empty-box">
            <p className="tt-accounts__empty">
              还没有已保存的平台账号或密钥。点击右上角「添加 / 登录账号」或下方常用平台预设即可一步添加。
            </p>
            {quickPresets.length > 0 && (
              <div className="tt-accounts__quick-presets">
                {quickPresets.map((preset) => (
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
              const usedByRoles = roleLabelsByAccount.get(acct.account_id) ?? [];
              const resolvedModels = resolveAccountModels(acct, providers, presets, validProbeModels(probe));
              return (
                <div key={acct.account_id} className="tt-accounts__row" data-account-id={acct.account_id}>
                  <div className="tt-accounts__meta">
                    <div className="tt-accounts__title">
                      <strong>{acct.account_id}</strong>
                      <Tag tone={statusTone(acct.status)}>{statusLabel(acct.status)}</Tag>
                      {usedByRoles.length > 0 && (
                        <Tag tone="success">{`已用于 ${usedByRoles.join('、')}`}</Tag>
                      )}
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
                      {resolvedModels.source === 'probed' || resolvedModels.source === 'configured' ? (
                        <span className="tt-accounts__sub-item tt-accounts__mono-pill">
                          {`可选模型：${formatModelsPreview(resolvedModels.models)}`}
                        </span>
                      ) : resolvedModels.source === 'preset' ? (
                        <span className="tt-accounts__sub-item tt-accounts__mono-pill">
                          {`可用模型（预设）：${formatModelsPreview(resolvedModels.models)}（点「测试连接」可拉取最新）`}
                        </span>
                      ) : (
                        <span className="tt-accounts__sub-item">
                          可点击「测试连接」读取可用模型，或在「编辑」中手动新增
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
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => openDeleteDialog(acct, boundProfiles)}>
                      删除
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

      {(configuredRoleRows.length > 0 || accounts.length > 0) && (
        <div className="tt-accounts__models-card">
          <Card
            title={
              configuredRoleRows.length > 0
                ? `角色与已配置模型（${configuredRoleRows.length} 项）`
                : '角色与已配置模型'
            }
            actions={
              <Button variant="secondary" size="sm" onClick={goRoles}>
                前往「角色与模型」配置
              </Button>
            }
          >
            {configuredRoleRows.length === 0 ? (
              <p className="tt-accounts__empty">
                当前还没有为角色分配模型。前往「角色与模型」按角色选择上述凭据提供的模型后，这里会显示每个角色对应的模型。
              </p>
            ) : (
              <>
                <p className="tt-accounts__hint">
                  显示当前已配置好的「角色 → 对应模型」及其凭据状态；如需更换或新增角色模型，请前往「角色与模型」。
                </p>
                <div className="tt-accounts__list">
                  {configuredRoleRows.map((row) => {
                    const prof = row.profile;
                    let credTag: { tone: 'success' | 'attention' | 'danger' | 'info' | 'neutral'; label: string };
                    if (prof.account) {
                      if (row.boundAcct && row.boundAcct.status === 'active') {
                        const acctName = row.boundAcct.label?.trim() || row.boundAcct.account_id;
                        credTag = { tone: 'success', label: `凭据 ${acctName} · 正常` };
                      } else if (row.boundAcct) {
                        const acctName = row.boundAcct.label?.trim() || row.boundAcct.account_id;
                        credTag = {
                          tone: row.boundAcct.status === 'expiring' ? 'attention' : 'danger',
                          label: `凭据 ${acctName}（${statusLabel(row.boundAcct.status)}）`,
                        };
                      } else {
                        credTag = { tone: 'danger', label: `关联凭据 ${prof.account} 已缺失` };
                      }
                    } else if (row.liveEntry) {
                      credTag = { tone: 'success', label: `Quizs 内置凭据就绪（${row.liveEntry.provider}）` };
                    } else {
                      credTag = { tone: 'info', label: `环境变量 ${row.credEnvs.join('、')}` };
                    }
                    return (
                      <div key={row.key} className="tt-accounts__row" data-role-binding={row.key}>
                        <div className="tt-accounts__meta">
                          <div className="tt-accounts__title">
                            <strong>{row.roleLabel}</strong>
                            <Tag tone="neutral">{row.kindLabel}</Tag>
                            <span className="tt-accounts__arrow" aria-hidden="true">→</span>
                            <Tag tone="brand" mono>{row.fullModel}</Tag>
                            {row.thinking && <Tag tone="neutral">{`thinking ${row.thinking}`}</Tag>}
                            <Tag tone={credTag.tone}>{credTag.label}</Tag>
                          </div>
                          {row.boundAcct?.base_url && (
                            <div className="tt-accounts__sub">
                              <span className="tt-accounts__sub-item tt-accounts__mono-pill">
                                地址 {row.boundAcct.base_url}
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="tt-accounts__actions">
                          {row.boundAcct && (
                            <Button variant="ghost" size="sm" onClick={() => openEditDialog(row.boundAcct!)}>
                              编辑凭据
                            </Button>
                          )}
                          <Button variant="ghost" size="sm" onClick={goRoles}>
                            去调整模型
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      <Dialog
        open={deleteTarget !== null}
        onClose={() => { if (!deleting) setDeleteTarget(null); }}
        dismissible={!deleting}
        title={deleteTarget ? `删除凭据 ${deleteTarget.account.account_id}？` : '删除凭据？'}
        footer={
          <>
            <Button variant="ghost" size="md" disabled={deleting} onClick={() => setDeleteTarget(null)}>
              取消
            </Button>
            <Button variant="danger" size="md" loading={deleting} loadingText="正在删除…" onClick={() => void onConfirmDelete()}>
              确认删除
            </Button>
          </>
        }
      >
        {deleteTarget && (
          <div className="tt-accounts__form">
            <p className="tt-accounts__hint">
              确定要删除凭据 <strong>{deleteTarget.account.account_id}</strong>（{deleteTarget.account.provider}）吗？
              删除后将从本机加密凭据库移除密钥与记录，操作不可撤销。
            </p>
            {deleteTarget.boundProfiles.length > 0 && (
              <div className="tt-accounts__section">
                <p className="tt-accounts__hint">以下模型配置当前正在使用该凭据：</p>
                <ul className="tt-accounts__delete-list">
                  {deleteTarget.boundProfiles.map((prof) => (
                    <li key={prof.id}>{`${prof.id}（${prof.provider}/${prof.model}）`}</li>
                  ))}
                </ul>
                <Checkbox
                  checked={unbindBeforeDelete}
                  onChange={setUnbindBeforeDelete}
                  disabled={deleting}
                  label="同时解除以上模型的凭据绑定（推荐，避免模型出现无效引用）"
                />
              </div>
            )}
            {deleteError && <Banner tone="danger">{deleteError}</Banner>}
          </div>
        )}
      </Dialog>

      <Dialog
        open={loginOpen}
        onClose={onCloseDialog}
        dismissible={!submitting && !testingDialog}
        size="lg"
        title={dialogTitle}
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
          ) : showProviderStep ? (
            <div className="tt-accounts__footer-split">
              <span className="tt-accounts__step-hint">点击上方供应商卡片，即可进入下一步配置密钥</span>
              <div className="tt-accounts__footer-right">
                <Button variant="ghost" size="md" disabled={submitting || testingDialog} onClick={onCloseDialog}>
                  取消
                </Button>
                {selectedPresetId !== null && (
                  <Button variant="primary" size="md" onClick={() => setAddStep(2)}>
                    下一步：配置密钥
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="tt-accounts__footer-split">
              <div className="tt-accounts__footer-left">
                {isAddWizard && (
                  <Button
                    variant="ghost"
                    size="md"
                    disabled={submitting || testingDialog}
                    onClick={() => {
                      setPkceError(null);
                      setAddStep(1);
                    }}
                  >
                    上一步
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="md"
                  disabled={testingDialog || submitting || (isCustomProvider && !baseUrl.trim())}
                  onClick={() => void onDialogTest(true)}
                >
                  {testingDialog ? '正在测速…' : '测试连接'}
                </Button>
              </div>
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
          {isAddWizard && (
            <ol className="tt-accounts__stepper" aria-label="添加凭据步骤" data-wizard-step={addStep}>
              <li className={`tt-accounts__step${addStep === 1 ? ' is-active' : ' is-done'}`}>
                <button
                  type="button"
                  className="tt-accounts__step-btn"
                  aria-current={addStep === 1 ? 'step' : undefined}
                  onClick={() => setAddStep(1)}
                >
                  <span className="tt-accounts__step-num">1</span>
                  <span>选择供应商</span>
                </button>
              </li>
              <li className="tt-accounts__step-sep" aria-hidden="true">
                →
              </li>
              <li className={`tt-accounts__step${addStep === 2 ? ' is-active' : ''}`}>
                {selectedPresetId !== null || addStep === 2 ? (
                  <button
                    type="button"
                    className="tt-accounts__step-btn"
                    aria-current={addStep === 2 ? 'step' : undefined}
                    onClick={() => setAddStep(2)}
                  >
                    <span className="tt-accounts__step-num">2</span>
                    <span>配置密钥</span>
                  </button>
                ) : (
                  <span className="tt-accounts__step-btn tt-accounts__step-btn--static">
                    <span className="tt-accounts__step-num">2</span>
                    <span>配置密钥</span>
                  </span>
                )}
              </li>
            </ol>
          )}

          {showProviderStep && (
            <section className="tt-accounts__section" aria-label="供应商预设">
              <div className="tt-accounts__section-head">
                <h3 className="tt-accounts__section-title">第 1 步：选择模型供应商</h3>
                <span className="tt-accounts__section-step">点选平台后自动进入下一步配置 API Key 或登录</span>
              </div>
              <div className="tt-accounts__presets">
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
                    placeholder="搜索平台或模型（如 通义千问、DeepSeek、qwen3…）"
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
                        </div>
                        <span className="tt-accounts__preset-host">{presetHostHint(preset.baseUrl)}</span>
                        <span className="tt-accounts__preset-desc">{preset.description}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="tt-accounts__step1-custom">
                  <span>没有找到你的服务商或使用自建中转站？</span>
                  <Button variant="ghost" size="sm" onClick={onEnterCustomProviderStep}>
                    手动自定义供应商 →
                  </Button>
                </div>
              </div>
            </section>
          )}

          {pkceError && <Banner tone="danger">{pkceError}</Banner>}

          {dialogProbe && showConfigStep && (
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
          ) : showConfigStep ? (
            <>
              {isAddWizard && (
                <div className="tt-accounts__selected-bar" data-selected-supplier={selectedPreset?.id ?? providerId}>
                  <div className="tt-accounts__selected-info">
                    <span className="tt-accounts__selected-label">已选供应商</span>
                    <strong>{selectedPreset?.name ?? selectedProvider?.displayName ?? providerId}</strong>
                    {baseUrl && <span className="tt-accounts__selected-host">{presetHostHint(baseUrl)}</span>}
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={submitting || testingDialog}
                    onClick={() => setAddStep(1)}
                  >
                    更换供应商
                  </Button>
                </div>
              )}
              {selectedPreset && isAddWizard && (
                <p className="tt-accounts__preset-guide">
                  {selectedPreset.authMode === 'api_key'
                    ? `已自动填入「${selectedPreset.name}」的接口地址，填写下方 API Key 保存后即可在「角色与模型」里选用模型。`
                    : `已自动填入「${selectedPreset.name}」的配置，完成下方授权即可在「角色与模型」里选用模型。`}
                </p>
              )}
              <section className="tt-accounts__section" aria-label="基础必填与可选模型">
                <div className="tt-accounts__section-head">
                  <h3 className="tt-accounts__section-title">
                    {isAddWizard ? '第 2 步：填写密钥（可选配置模型列表）' : '基础配置'}
                  </h3>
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

                {isApiKeyProvider ? (
                  <Banner tone="info">
                    {isCustomProvider
                      ? '密钥仅保存在本机加密保险库，不会写入仓库或日志，支持自定义中转站地址与协议格式。'
                      : '密钥仅保存在本机加密保险库，不会写入仓库或日志。'}
                  </Banner>
                ) : (
                  <Banner tone="warning">{riskWarningText}</Banner>
                )}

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
                  <div className="tt-accounts__field-group">
                    <div className="tt-accounts__label-row">
                      <label className="tt-field__label" htmlFor={secretInputId}>
                        API Key
                      </label>
                      {dialogMode === 'add' && <Tag tone="attention">必填</Tag>}
                    </div>
                    <div className="tt-accounts__input-line">
                      <input
                        id={secretInputId}
                        type={showSecret ? 'text' : 'password'}
                        className="tt-field__input tt-field__input--mono"
                        value={setupToken}
                        onChange={(e) => setSetupToken(e.target.value)}
                        aria-describedby={secretHelpId}
                        placeholder={
                          dialogMode === 'edit'
                            ? '留空保持当前密钥不变；输入新值则替换密钥'
                            : 'sk-... 或平台控制台生成的密钥'
                        }
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="tt-accounts__secret-toggle"
                        onClick={() => setShowSecret((prev) => !prev)}
                      >
                        {showSecret ? '隐藏' : '显示'}
                      </Button>
                    </div>
                    <p className="tt-field__help" id={secretHelpId}>
                      仅写入本地加密存储，不会回显或写入仓库配置
                    </p>
                  </div>
                )}

                {(effectiveAuthMode === 'token' || (dialogMode === 'edit' && !isApiKeyProvider)) && (
                  <div className="tt-accounts__field-group">
                    <div className="tt-accounts__label-row">
                      <label className="tt-field__label" htmlFor={secretInputId}>
                        Setup Token
                      </label>
                      {dialogMode === 'add' && <Tag tone="attention">必填</Tag>}
                    </div>
                    <div className="tt-accounts__input-line">
                      <input
                        id={secretInputId}
                        type={showSecret ? 'text' : 'password'}
                        className="tt-field__input tt-field__input--mono"
                        value={setupToken}
                        onChange={(e) => setSetupToken(e.target.value)}
                        aria-describedby={secretHelpId}
                        placeholder={
                          dialogMode === 'edit'
                            ? '留空保持当前令牌不变；输入新值则替换令牌'
                            : '粘贴来自官方 CLI 导出的访问令牌 / Setup Token'
                        }
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        className="tt-accounts__secret-toggle"
                        onClick={() => setShowSecret((prev) => !prev)}
                      >
                        {showSecret ? '隐藏' : '显示'}
                      </Button>
                    </div>
                    <p className="tt-field__help" id={secretHelpId}>
                      仅写入本地加密存储，不会回显或写入仓库配置
                    </p>
                  </div>
                )}

                <TextField
                  label="显示名称（可选）"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder={isApiKeyProvider ? '方便自己辨认，例如：我的阿里云千问' : '例如：主力 Pro 账号'}
                />

                <div className="tt-accounts__models-bar">
                  <div className="tt-accounts__models-head">
                    <span className="tt-accounts__models-label">
                      可选模型列表（供「角色与模型」页面选用）
                    </span>
                    {fetchedModels.length > 0 && (
                      <Tag tone="success">{`已自动读取 ${fetchedModels.length} 个模型`}</Tag>
                    )}
                  </div>

                  {probeFetchedEmpty ? (
                    <p className="tt-accounts__models-tip tt-accounts__models-tip--warn">
                      未能从接口自动读取到可用模型列表；可参考 CC Switch 在下方手动新增几个可选模型，保存后即可在「角色与模型」里按角色选用。
                    </p>
                  ) : fetchedModels.length > 0 ? (
                    <p className="tt-accounts__models-tip">
                      已自动读取接口可用模型（保存时会自动一并存入）；如需额外补充模型，也可在下方手动新增。
                    </p>
                  ) : (
                    <p className="tt-accounts__models-tip">
                      无需指定单一默认模型：点击左下角「测试连接」可自动读取接口可用模型；若平台无法读取模型，可在下方手动新增几个可选模型。
                    </p>
                  )}

                  <div className="tt-accounts__field-group">
                    <label className="tt-field__label" htmlFor={customModelInputId}>
                      新增可选模型（读取不到接口模型时手动添加）
                    </label>
                    <div className="tt-accounts__input-line">
                      <input
                        id={customModelInputId}
                        type="text"
                        className="tt-field__input tt-field__input--mono"
                        value={modelDraftInput}
                        onChange={(e) => {
                          setModelDraftInput(e.target.value);
                          if (modelDraftError) setModelDraftError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            onAddCustomModels();
                          }
                        }}
                        aria-describedby={customModelHelpId}
                        placeholder="例如 qwen3-coder-plus, qwen3-max（回车或点击添加）"
                      />
                      <Button variant="secondary" size="sm" onClick={onAddCustomModels}>
                        新增模型
                      </Button>
                    </div>
                    {modelDraftError ? (
                      <p className="tt-field__error" role="alert">
                        {modelDraftError}
                      </p>
                    ) : (
                      <p className="tt-field__help" id={customModelHelpId}>
                        支持一次输入多个模型 ID（用英文逗号或中文逗号分隔）
                      </p>
                    )}
                  </div>

                  {customModels.length > 0 && (
                    <div className="tt-accounts__custom-models-wrap">
                      <span className="tt-accounts__models-label">{`当前可选模型（${customModels.length}）`}</span>
                      <div className="tt-accounts__model-chips">
                        {customModels.slice(0, 24).map((m) => (
                          <span key={m} className="tt-accounts__custom-chip" data-custom-model={m}>
                            <span>{m}</span>
                            <button
                              type="button"
                              className="tt-accounts__custom-chip-remove"
                              aria-label={`移除模型 ${m}`}
                              onClick={() => onRemoveCustomModel(m)}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                        {customModels.length > 24 && (
                          <span className="tt-accounts__models-tip">{`…其余 ${customModels.length - 24} 个将一并保存`}</span>
                        )}
                      </div>
                    </div>
                  )}

                  {quickAddPresetModels.length > 0 && fetchedModels.length === 0 && (
                    <div className="tt-accounts__custom-models-wrap">
                      <span className="tt-accounts__models-label">常用模型快捷添加（点选加入 / 取消）</span>
                      <div className="tt-accounts__model-chips">
                        {quickAddPresetModels.map((m) => {
                          const active = customModels.includes(m);
                          return (
                            <button
                              key={m}
                              type="button"
                              className={active ? 'tt-accounts__chip tt-accounts__chip--active' : 'tt-accounts__chip'}
                              onClick={() => onTogglePresetModel(m)}
                            >
                              {active ? `✓ ${m}` : `+ ${m}`}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </section>

              <details
                className="tt-accounts__advanced"
                open={advancedOpen}
                onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}
              >
                <summary className="tt-accounts__advanced-summary">
                  <span>
                    高级与可选配置（接口地址、协议格式、账号 ID 与底层通道）
                  </span>
                  <span className="tt-accounts__advanced-hint">{advancedOpen ? '收起' : '展开'}</span>
                </summary>
                <div className="tt-accounts__advanced-body">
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
                  </div>

                  <TextField
                    label="账号 ID"
                    mono
                    readOnly={dialogMode === 'edit'}
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    help={dialogMode === 'edit' ? '账号 ID 创建后不可修改' : '内部标识，自动生成；仅允许小写字母、数字及 . _ -'}
                  />

                  <div className="tt-accounts__field-group">
                    <div className="tt-accounts__label-row">
                      <label className="tt-field__label" htmlFor={endpointInputId}>
                        API 请求地址（Base URL）
                      </label>
                      {isCustomProvider && !selectedPreset?.baseUrl && <Tag tone="attention">必填</Tag>}
                    </div>
                    <div className="tt-accounts__input-line">
                      <input
                        id={endpointInputId}
                        type="text"
                        className="tt-field__input tt-field__input--mono"
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        aria-describedby={endpointHelpId}
                        placeholder={defaultBaseUrlForSelected || 'https://api.example.com/v1'}
                      />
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
                    <p className="tt-field__help" id={endpointHelpId}>
                      {isCustomProvider
                        ? '必填：支持 HTTPS 中转站或本地回环 http://127.0.0.1:端口/v1（系统自动补全接口路径）'
                        : '可修改为自建代理 / 中转地址；留空则使用官方默认端点'}
                    </p>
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
                    <div className="tt-accounts__field-group">
                      <span className="tt-field__label">连通性与可用模型</span>
                      <div className="tt-accounts__input-line">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={testingDialog || submitting || (isCustomProvider && !baseUrl.trim())}
                          onClick={() => void onDialogTest(true)}
                        >
                          {testingDialog ? '拉取中…' : '测试并拉取模型'}
                        </Button>
                      </div>
                    </div>
                  </div>

                  <TextField
                    label="备注说明（可选）"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="例如：团队共享额度 / 仅用于执行端 / 月底到期"
                  />
                </div>
              </details>
            </>
          ) : null}
        </div>
      </Dialog>
    </section>
  );
}
