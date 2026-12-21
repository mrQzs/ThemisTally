// 新手快速配置工作台（角色与模型页顶部）：凭证添加后直接在本页按角色选择「凭据 + 凭据提供的模型」
// （自动读取接口模型，读不到时支持参考 CC Switch 手动新增可选模型），改动经统一的 useWriteFlow 安全预览确认。
// 视图只收数据与回调，不直接调 api。
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AccountProviderDescriptor,
  AccountSummary,
  Envelope,
  HubRolesData,
  ProfilesData,
  ProviderPreset,
  WriteArgs,
} from '../../api';
import { Banner, Button, Checkbox, SegmentedControl, Select, Tag } from '../../components';
import { useWriteFlow } from '../../writes/useWriteFlow';
import { WriteFlow } from '../../writes/WriteConfirmDialog';
import {
  accountDisplayName,
  allowedModes,
  allowedProfiles,
  hubPostName,
  hubPostSummary,
  matchAccountModelOption,
  normalizeHubPost,
  profileDisplayLabel,
  profileHasCredential,
  resolveAccountModels,
  resolvedProfile,
  roleName,
  roleSummary,
  thinkingLabel,
  type HubPostInfo,
  type RoleInfo,
} from './roles-logic';

export interface EnsureAccountModelResult {
  ok: boolean;
  profileId?: string;
  error?: string;
}

export interface FetchAccountModelsResult {
  ok: boolean;
  models: string[];
  note?: string;
  error?: string;
}

export interface AddCustomModelsResult {
  ok: boolean;
  models: string[];
  added: string[];
  error?: string;
}

export interface RolesQuickSetupProps {
  roles: readonly RoleInfo[];
  profiles: ProfilesData['profiles'];
  hub: Envelope<HubRolesData>;
  accounts?: readonly AccountSummary[];
  accountProviders?: readonly AccountProviderDescriptor[];
  providerPresets?: readonly ProviderPreset[];
  onEnsureAccountModelProfile?: (account: AccountSummary, model: string) => Promise<EnsureAccountModelResult>;
  onFetchAccountModels?: (account: AccountSummary) => Promise<FetchAccountModelsResult>;
  onAddCustomAccountModels?: (account: AccountSummary, rawInput: string) => Promise<AddCustomModelsResult>;
  autoProbeEmpty?: boolean;
  reload?: () => Promise<void>;
  onOpenMatcher?: () => void;
}

type LooseProfile = ProfilesData['profiles'][number] & {
  id: string;
  adapter?: string | null;
  provider?: string | null;
  model?: string | null;
  account?: string | null;
  credential_env?: readonly string[] | null;
  options?: { thinking?: string | null } | null;
};

interface SelectionDraft {
  source: string;
  model: string;
}

const CADENCE_ROLE = 'scheduler_agent';

function currentRoleSelection(
  role: RoleInfo,
  profileMap: ReadonlyMap<string, LooseProfile>,
  accountMap: ReadonlyMap<string, AccountSummary>,
  modelsFor: (acct: AccountSummary | undefined) => { models: string[] },
): SelectionDraft {
  if (role.mode === 'headless') {
    const pid = resolvedProfile(role);
    if (!pid) return { source: '', model: '' };
    const prof = profileMap.get(pid);
    const acctId = prof?.account?.trim() ?? '';
    const acct = acctId ? accountMap.get(acctId) : undefined;
    if (acct) {
      const rawModel = (prof?.model ?? role.model ?? '').trim();
      const matched = matchAccountModelOption(acct.provider, rawModel, modelsFor(acct).models);
      return { source: `account:${acctId}`, model: matched };
    }
    return { source: `profile:${pid}`, model: '' };
  }
  return { source: role.mode ? `mode:${role.mode}` : '', model: '' };
}

function currentHubSelection(
  post: HubPostInfo,
  profileMap: ReadonlyMap<string, LooseProfile>,
  accountMap: ReadonlyMap<string, AccountSummary>,
  modelsFor: (acct: AccountSummary | undefined) => { models: string[] },
): SelectionDraft {
  if (post.source !== 'config' || !post.profile) {
    return { source: '', model: '' };
  }
  const prof = profileMap.get(post.profile);
  const acctId = prof?.account?.trim() ?? '';
  const acct = acctId ? accountMap.get(acctId) : undefined;
  if (acct) {
    const rawModel = (prof?.model ?? post.model ?? '').trim();
    const matched = matchAccountModelOption(acct.provider, rawModel, modelsFor(acct).models);
    return { source: `account:${acctId}`, model: matched };
  }
  return { source: `profile:${post.profile}`, model: '' };
}

function roleCurrentSummary(
  role: RoleInfo,
  profileMap: ReadonlyMap<string, LooseProfile>,
  accountMap: ReadonlyMap<string, AccountSummary>,
): string {
  if (role.mode === 'headless') {
    const pid = resolvedProfile(role);
    const prof = pid ? profileMap.get(pid) : undefined;
    const acct = prof?.account ? accountMap.get(prof.account.trim()) : undefined;
    const modelText = role.model ?? prof?.model ?? pid ?? '未配置';
    const acctSuffix = acct ? ` · ${acct.label?.trim() || acct.account_id}` : '';
    return `${modelText}${acctSuffix} · ${thinkingLabel(role.thinking)}`;
  }
  if (role.mode === 'interactive_host') {
    return role.host ? `跟随当前对话宿主（${role.host}）` : '跟随当前对话宿主';
  }
  if (role.mode === 'manual') return '人工手动编写合同';
  if (role.mode === 'disabled') return '暂不启用';
  return '暂未配置';
}

function hubPostCurrentSummary(
  post: HubPostInfo,
  profileMap: ReadonlyMap<string, LooseProfile>,
  accountMap: ReadonlyMap<string, AccountSummary>,
): string {
  if (post.source !== 'config') return '暂未配置';
  const prof = post.profile ? profileMap.get(post.profile) : undefined;
  const acct = prof?.account ? accountMap.get(prof.account.trim()) : undefined;
  const modelText = post.model ?? prof?.model ?? post.profile ?? '已配置';
  return acct ? `${modelText} · ${acct.label?.trim() || acct.account_id}` : modelText;
}

export function RolesQuickSetup({
  roles,
  profiles,
  hub,
  accounts = [],
  accountProviders = [],
  providerPresets = [],
  onEnsureAccountModelProfile,
  onFetchAccountModels,
  onAddCustomAccountModels,
  autoProbeEmpty = false,
  reload,
  onOpenMatcher,
}: RolesQuickSetupProps) {
  const { start, flow, busy: writeBusy } = useWriteFlow(reload);

  const registered = useMemo(() => {
    const list = (profiles as readonly LooseProfile[]).filter((p) => typeof p.id === 'string' && !p.id.startsWith('_'));
    return [...list].sort((a, b) => Number(profileHasCredential(b)) - Number(profileHasCredential(a)));
  }, [profiles]);

  const applyAllProfiles = useMemo(() => registered.filter((p) => p.adapter === 'quizs'), [registered]);

  const profileMap = useMemo(() => {
    const map = new Map<string, LooseProfile>();
    for (const p of registered) map.set(p.id, p);
    return map;
  }, [registered]);

  const accountMap = useMemo(() => {
    const map = new Map<string, AccountSummary>();
    for (const a of accounts) map.set(a.account_id, a);
    return map;
  }, [accounts]);

  const legacyUnboundProfiles = useMemo(
    () => registered.filter((p) => !p.account || !accountMap.has(p.account.trim())),
    [registered, accountMap],
  );
  const legacyUnboundQuizsProfiles = useMemo(
    () => legacyUnboundProfiles.filter((p) => p.adapter === 'quizs'),
    [legacyUnboundProfiles],
  );

  const hasAccounts = accounts.length > 0;
  const hubPosts = useMemo(() => (hub.ok && hub.data ? hub.data.posts.map(normalizeHubPost) : []), [hub]);

  const configuredCount = useMemo(() => {
    const coreConfigured = roles.filter((r) => r.mode === 'headless' && resolvedProfile(r) !== null).length;
    const hubConfigured = hubPosts.filter((p) => p.source === 'config' && p.profile !== null).length;
    return coreConfigured + hubConfigured;
  }, [roles, hubPosts]);

  // 本地已探测到的凭据可用模型缓存
  const [probedByAccount, setProbedByAccount] = useState<Record<string, string[]>>({});
  const [fetchingAccounts, setFetchingAccounts] = useState<Record<string, boolean>>({});
  const [modelNotice, setModelNotice] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const [customEditorOpenByAccount, setCustomEditorOpenByAccount] = useState<Record<string, boolean>>({});
  const [customModelInput, setCustomModelInput] = useState('');
  const [savingCustom, setSavingCustom] = useState(false);
  const [ensuringTarget, setEnsuringTarget] = useState<string | null>(null);
  const [savingTarget, setSavingTarget] = useState<string | null>(null);
  const customModelInputRef = useRef<HTMLInputElement | null>(null);
  const autoProbedRef = useRef<Set<string>>(new Set());
  const inFlightProbesRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    if (!writeBusy) setSavingTarget(null);
  }, [writeBusy]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isFetchingAccount = (accountId: string) => Boolean(fetchingAccounts[accountId]);

  const modelsForAccount = (acct: AccountSummary | undefined) => {
    if (!acct) return { models: [] as string[], source: 'empty' as const };
    return resolveAccountModels(acct, accountProviders, providerPresets, probedByAccount[acct.account_id]);
  };

  // 只在后端持久化的角色/岗位绑定实际变化时清空草稿，避免父组件重渲染或探测/新增模型改变匹配写法时冲掉用户未保存选择。
  const rolesSignature = useMemo(
    () =>
      roles
        .map((r) => {
          const pid = resolvedProfile(r) ?? '';
          const prof = pid ? profileMap.get(pid) : undefined;
          const acctId = prof?.account?.trim() ?? '';
          const boundAcct = acctId && accountMap.has(acctId) ? acctId : '';
          const rawModel = (prof?.model ?? r.model ?? '').trim();
          return `${r.role}=${r.mode}|${pid}|${boundAcct}|${rawModel}|${r.host ?? ''}|${r.cadenceSeconds ?? ''}`;
        })
        .join(';'),
    [roles, profileMap, accountMap],
  );
  const hubSignature = useMemo(
    () =>
      hubPosts
        .map((p) => {
          const pid = p.profile ?? '';
          const prof = pid ? profileMap.get(pid) : undefined;
          const acctId = prof?.account?.trim() ?? '';
          const boundAcct = acctId && accountMap.has(acctId) ? acctId : '';
          const rawModel = (prof?.model ?? p.model ?? '').trim();
          return `${p.post}=${p.source}|${pid}|${boundAcct}|${rawModel}`;
        })
        .join(';'),
    [hubPosts, profileMap, accountMap],
  );
  const prevRolesSigRef = useRef(rolesSignature);
  const prevHubSigRef = useRef(hubSignature);

  const [scopeTab, setScopeTab] = useState<'roles' | 'hub'>('roles');
  const [allAccountSource, setAllAccountSource] = useState<string>(() =>
    accounts[0] ? `account:${accounts[0].account_id}` : applyAllProfiles[0] ? `profile:${applyAllProfiles[0].id}` : '',
  );
  const [allModel, setAllModel] = useState<string>(() =>
    accounts[0] ? resolveAccountModels(accounts[0], accountProviders, providerPresets).models[0] ?? '' : '',
  );
  const [includeAllDispatcher, setIncludeAllDispatcher] = useState(true);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, SelectionDraft>>({});
  const [hubDrafts, setHubDrafts] = useState<Record<string, SelectionDraft>>({});

  useEffect(() => {
    setAllAccountSource((cur) => {
      if (cur.startsWith('account:') && accountMap.has(cur.slice('account:'.length))) return cur;
      if (cur.startsWith('profile:') && applyAllProfiles.some((p) => p.id === cur.slice('profile:'.length))) return cur;
      if (accounts[0]) return `account:${accounts[0].account_id}`;
      if (applyAllProfiles[0]) return `profile:${applyAllProfiles[0].id}`;
      return '';
    });
  }, [accounts, accountMap, applyAllProfiles]);

  const selectedAllAccount = allAccountSource.startsWith('account:')
    ? accountMap.get(allAccountSource.slice('account:'.length))
    : undefined;
  const selectedAllModelsInfo = useMemo(
    () => modelsForAccount(selectedAllAccount),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedAllAccount, accountProviders, providerPresets, probedByAccount],
  );

  useEffect(() => {
    if (!selectedAllAccount) {
      setAllModel('');
      return;
    }
    setAllModel((cur) =>
      cur && selectedAllModelsInfo.models.includes(cur) ? cur : selectedAllModelsInfo.models[0] ?? '',
    );
  }, [selectedAllAccount, selectedAllModelsInfo.models]);

  useEffect(() => {
    if (prevRolesSigRef.current !== rolesSignature) {
      prevRolesSigRef.current = rolesSignature;
      setRoleDrafts({});
    }
  }, [rolesSignature]);

  useEffect(() => {
    if (prevHubSigRef.current !== hubSignature) {
      prevHubSigRef.current = hubSignature;
      setHubDrafts({});
    }
  }, [hubSignature]);

  const goSecrets = () => {
    window.location.hash = '#/secrets';
  };

  const openCustomModelEditorFor = (acctId: string) => {
    setAllAccountSource(`account:${acctId}`);
    setCustomEditorOpenByAccount((prev) => ({ ...prev, [acctId]: true }));
    const focusInput = () => {
      const el = customModelInputRef.current;
      if (!el) return;
      el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      el.focus();
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(focusInput));
    } else {
      focusInput();
    }
  };

  const handleFetchModels = async (acct: AccountSummary, options?: { isAuto?: boolean }) => {
    if (!onFetchAccountModels || inFlightProbesRef.current.has(acct.account_id)) return;
    inFlightProbesRef.current.add(acct.account_id);
    autoProbedRef.current.add(acct.account_id);
    setFetchingAccounts((prev) => ({ ...prev, [acct.account_id]: true }));
    if (!options?.isAuto) setModelNotice(null);
    try {
      const res = await onFetchAccountModels(acct);
      if (!mountedRef.current) return;
      const acctName = accountDisplayName(acct);
      if (res.ok && res.models.length > 0) {
        setProbedByAccount((prev) => ({ ...prev, [acct.account_id]: res.models }));
        setModelNotice({
          tone: 'info',
          text: `已为凭据「${acctName}」读取到 ${res.models.length} 个可用模型`,
        });
      } else if (res.ok) {
        setCustomEditorOpenByAccount((prev) => {
          if (options?.isAuto && Object.prototype.hasOwnProperty.call(prev, acct.account_id)) {
            return prev;
          }
          return { ...prev, [acct.account_id]: true };
        });
        setModelNotice({
          tone: 'info',
          text: res.note
            ? `凭据「${acctName}」未能读取到可用模型（${res.note}），可点击「+ 手动新增模型」手动添加可选模型`
            : `未从凭据「${acctName}」接口读取到可用模型，请点击「+ 手动新增模型」参考 CC Switch 手动新增几个可选模型`,
        });
      } else {
        setModelNotice({
          tone: 'danger',
          text: `凭据「${acctName}」读取可用模型失败：${res.error ?? '请检查网络或密钥后重试，或点击「+ 手动新增模型」手动添加'}`,
        });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setModelNotice({
        tone: 'danger',
        text: `凭据「${accountDisplayName(acct)}」读取可用模型失败：${err instanceof Error ? err.message : '请求异常'}`,
      });
    } finally {
      inFlightProbesRef.current.delete(acct.account_id);
      if (mountedRef.current) {
        setFetchingAccounts((prev) => {
          if (!prev[acct.account_id]) return prev;
          const next = { ...prev };
          delete next[acct.account_id];
          return next;
        });
      }
    }
  };

  const maybeAutoProbeAccount = (acct: AccountSummary | undefined) => {
    if (!autoProbeEmpty || !onFetchAccountModels || !acct) return;
    if (modelsForAccount(acct).source !== 'empty') return;
    if (autoProbedRef.current.has(acct.account_id)) return;
    autoProbedRef.current.add(acct.account_id);
    void handleFetchModels(acct, { isAuto: true });
  };

  useEffect(() => {
    maybeAutoProbeAccount(selectedAllAccount);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoProbeEmpty, onFetchAccountModels, selectedAllAccount, selectedAllModelsInfo.source]);

  const handleAddCustomModels = async (acct: AccountSummary) => {
    if (!onAddCustomAccountModels || !customModelInput.trim()) return;
    setSavingCustom(true);
    setModelNotice(null);
    try {
      const res = await onAddCustomAccountModels(acct, customModelInput);
      if (!mountedRef.current) return;
      if (res.ok) {
        setCustomModelInput('');
        if (res.models.length > 0) {
          setProbedByAccount((prev) => ({ ...prev, [acct.account_id]: res.models }));
          if (selectedAllAccount?.account_id === acct.account_id && res.added[0]) {
            setAllModel(res.added[0]);
          }
        }
        setModelNotice({
          tone: 'info',
          text:
            res.added.length > 0
              ? `已为凭据「${accountDisplayName(acct)}」新增 ${res.added.length} 个可选模型：${res.added.join('、')}`
              : '这些模型已在可选列表中',
        });
      } else {
        setModelNotice({ tone: 'danger', text: res.error ?? '新增可选模型失败' });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setModelNotice({
        tone: 'danger',
        text: `新增可选模型失败：${err instanceof Error ? err.message : '请求异常'}`,
      });
    } finally {
      if (mountedRef.current) setSavingCustom(false);
    }
  };

  const resolveProfileIdForAccountModel = async (
    targetKey: string,
    acct: AccountSummary,
    modelId: string,
  ): Promise<string | null> => {
    if (!onEnsureAccountModelProfile) {
      setModelNotice({ tone: 'danger', text: '当前环境不支持自动创建模型配置，请先在高级配置中新建 Profile' });
      return null;
    }
    setEnsuringTarget(targetKey);
    setModelNotice(null);
    try {
      const res = await onEnsureAccountModelProfile(acct, modelId);
      if (!mountedRef.current) return null;
      if (!res.ok || !res.profileId) {
        setModelNotice({ tone: 'danger', text: res.error ?? '创建模型配置失败' });
        return null;
      }
      return res.profileId;
    } catch (err) {
      if (mountedRef.current) {
        setModelNotice({
          tone: 'danger',
          text: `创建模型配置失败：${err instanceof Error ? err.message : '请求异常'}`,
        });
      }
      return null;
    } finally {
      if (mountedRef.current) setEnsuringTarget(null);
    }
  };

  const applyAll = async () => {
    if (!allAccountSource || writeBusy) return;
    if (allAccountSource.startsWith('account:')) {
      const acct = accountMap.get(allAccountSource.slice('account:'.length));
      if (!acct || !allModel.trim()) return;
      const profileId = await resolveProfileIdForAccountModel('apply_all', acct, allModel.trim());
      if (!profileId) return;
      const args: WriteArgs = {
        profile: profileId,
        ...(includeAllDispatcher ? { include_all_dispatcher: 'true' } : {}),
      };
      setSavingTarget('apply_all');
      start({ action: 'role.apply_all', args, direct: true });
      return;
    }
    if (allAccountSource.startsWith('profile:')) {
      const profileId = allAccountSource.slice('profile:'.length);
      const args: WriteArgs = {
        profile: profileId,
        ...(includeAllDispatcher ? { include_all_dispatcher: 'true' } : {}),
      };
      setSavingTarget('apply_all');
      start({ action: 'role.apply_all', args, direct: true });
    }
  };

  const applyRoleChange = async (role: RoleInfo, draft: SelectionDraft) => {
    if (!draft.source || writeBusy) return;
    const key = `role:${role.role}`;
    if (draft.source.startsWith('account:')) {
      const acct = accountMap.get(draft.source.slice('account:'.length));
      if (!acct || !draft.model.trim()) return;
      const profileId = await resolveProfileIdForAccountModel(key, acct, draft.model.trim());
      if (!profileId) return;
      const args: WriteArgs = { role: role.role, target: profileId };
      if (role.role === CADENCE_ROLE && role.mode === 'headless' && role.cadenceSeconds != null) {
        args.cadence_seconds = String(role.cadenceSeconds);
      }
      setSavingTarget(key);
      start({ action: 'role.set', args, direct: true });
      return;
    }
    if (draft.source.startsWith('profile:')) {
      const targetProfile = draft.source.slice('profile:'.length);
      const args: WriteArgs = { role: role.role, target: targetProfile };
      if (role.role === CADENCE_ROLE && role.mode === 'headless' && role.cadenceSeconds != null) {
        args.cadence_seconds = String(role.cadenceSeconds);
      }
      setSavingTarget(key);
      start({ action: 'role.set', args, direct: true });
      return;
    }
    if (draft.source.startsWith('mode:')) {
      const nextMode = draft.source.slice('mode:'.length);
      const args: WriteArgs = { role: role.role, target: nextMode };
      if (nextMode === 'interactive_host' && role.mode === 'interactive_host' && role.host != null) {
        args.host = role.host;
      }
      setSavingTarget(key);
      start({ action: 'role.set', args, direct: true });
    }
  };

  const applyHubChange = async (post: HubPostInfo, draft: SelectionDraft) => {
    if (writeBusy) return;
    const key = `hub:${post.post}`;
    if (draft.source === '__unset__') {
      setSavingTarget(key);
      start({ action: 'hub.unset', args: { post: post.post }, direct: true });
      return;
    }
    if (draft.source.startsWith('account:')) {
      const acct = accountMap.get(draft.source.slice('account:'.length));
      if (!acct || !draft.model.trim()) return;
      const profileId = await resolveProfileIdForAccountModel(key, acct, draft.model.trim());
      if (!profileId) return;
      setSavingTarget(key);
      start({ action: 'hub.set', args: { post: post.post, profile: profileId }, direct: true });
      return;
    }
    if (draft.source.startsWith('profile:')) {
      const nextProfile = draft.source.slice('profile:'.length);
      setSavingTarget(key);
      start({ action: 'hub.set', args: { post: post.post, profile: nextProfile }, direct: true });
    }
  };

  const allSourceOptions = useMemo(() => {
    const out: { value: string; label: string }[] = [];
    for (const acct of accounts) {
      out.push({
        value: `account:${acct.account_id}`,
        label: `凭据：${accountDisplayName(acct)}（${acct.provider}）`,
      });
    }
    for (const p of hasAccounts ? legacyUnboundQuizsProfiles : applyAllProfiles) {
      out.push({
        value: `profile:${p.id}`,
        label: hasAccounts ? `已有配置：${profileDisplayLabel(p)}` : profileDisplayLabel(p),
      });
    }
    return out;
  }, [accounts, hasAccounts, legacyUnboundQuizsProfiles, applyAllProfiles]);

  const showEmpty = !hasAccounts && registered.length === 0;
  const showCustomModelEditor =
    selectedAllAccount !== undefined &&
    (Object.prototype.hasOwnProperty.call(customEditorOpenByAccount, selectedAllAccount.account_id)
      ? Boolean(customEditorOpenByAccount[selectedAllAccount.account_id])
      : selectedAllModelsInfo.models.length === 0);

  return (
    <section className="rl-quick" aria-label="新手快速配置">
      <div className="rl-quick__head">
        <div className="rl-quick__title-wrap">
          <h2 className="rl-quick__title">快速配置角色模型</h2>
          {showEmpty ? (
            <Tag tone="attention">还没有可用凭据</Tag>
          ) : hasAccounts ? (
            <>
              <Tag tone="success">{`已有 ${accounts.length} 个凭据`}</Tag>
              {configuredCount > 0 && <Tag tone="brand">{`已配置 ${configuredCount} 项角色绑定`}</Tag>}
            </>
          ) : (
            <Tag tone="success">{`已有 ${registered.length} 个模型配置`}</Tag>
          )}
        </div>
        <div className="rl-quick__head-actions">
          <Button variant="ghost" size="sm" onClick={goSecrets}>
            管理凭据
          </Button>
          {onOpenMatcher && registered.length > 0 && (
            <Button variant="secondary" size="sm" onClick={onOpenMatcher}>
              按场景智能推荐
            </Button>
          )}
        </div>
      </div>

      <p className="rl-quick__desc">
        在「凭据」添加好账号或 API Key 后，直接在这里为全部角色或单个岗位挑选凭据和它提供的模型；如果某平台无法自动读取模型列表，可随时手动新增几个可选模型。
      </p>

      {modelNotice && (
        <Banner tone={modelNotice.tone} onClose={() => setModelNotice(null)}>
          {modelNotice.text}
        </Banner>
      )}

      {showEmpty ? (
        <div className="rl-quick__empty">
          <ol className="rl-quick__steps">
            <li>前往「凭据」页，选择常用模型平台（如通义千问、DeepSeek、OpenAI、Claude 等）填入 API Key 保存即可。</li>
            <li>回到「角色与模型」页，直接按角色选择凭据提供的模型即可开始使用。</li>
          </ol>
          <div className="rl-quick__empty-actions">
            <Button variant="primary" size="md" onClick={goSecrets}>
              前往「凭据」添加凭据
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="rl-quick__all">
            <div className="rl-quick__all-info">
              <strong className="rl-quick__all-title">最省心方式：一个模型管全部</strong>
              <span className="rl-quick__all-hint">
                选一个凭据和它提供的模型，默认同时应用到全部 6 个多端协作岗位与全部 4 个核心工作角色；如需保留规划审核给当前对话宿主或保持调度代理关闭，取消勾选下方选项即可。
              </span>
            </div>
            {allSourceOptions.length > 0 ? (
              <>
                <div className="rl-quick__all-ctrl">
                  <div className="rl-quick__all-select">
                    <Select
                      label={hasAccounts ? '选择凭据' : '主力模型'}
                      value={allAccountSource}
                      options={allSourceOptions}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setAllAccountSource(nextVal);
                        if (nextVal.startsWith('account:')) {
                          const nextId = nextVal.slice('account:'.length);
                          setCustomEditorOpenByAccount((prev) => {
                            if (!Object.prototype.hasOwnProperty.call(prev, nextId)) return prev;
                            const next = { ...prev };
                            delete next[nextId];
                            return next;
                          });
                        }
                        setModelNotice(null);
                      }}
                    />
                  </div>
                  {selectedAllAccount && (
                    <div className="rl-quick__all-select">
                      <Select
                        label="选择模型"
                        value={allModel}
                        disabled={selectedAllModelsInfo.models.length === 0}
                        options={
                          selectedAllModelsInfo.models.length > 0
                            ? selectedAllModelsInfo.models.map((m) => ({ value: m, label: m }))
                            : [
                                {
                                  value: '',
                                  label: isFetchingAccount(selectedAllAccount.account_id)
                                    ? '正在读取可用模型…'
                                    : '未读取到可用模型，请先读取或手动新增',
                                },
                              ]
                        }
                        onChange={(e) => setAllModel(e.target.value)}
                      />
                    </div>
                  )}
                  <Button
                    variant="primary"
                    size="md"
                    disabled={
                      ensuringTarget === 'apply_all' ||
                      writeBusy ||
                      !allAccountSource ||
                      (selectedAllAccount !== undefined && !allModel.trim())
                    }
                    onClick={() => void applyAll()}
                  >
                    {ensuringTarget === 'apply_all'
                      ? '准备中…'
                      : writeBusy && savingTarget === 'apply_all'
                        ? '应用中…'
                        : '一键应用到全部'}
                  </Button>
                </div>

                {selectedAllAccount && (
                  <div className="rl-quick__model-tools">
                    <span className="rl-quick__model-source">
                      {selectedAllModelsInfo.source === 'probed' || selectedAllModelsInfo.source === 'configured'
                        ? `当前凭据可选模型（${selectedAllModelsInfo.models.length} 个）`
                        : selectedAllModelsInfo.source === 'preset'
                          ? `当前展示平台推荐模型（${selectedAllModelsInfo.models.length} 个），可点击右侧拉取接口实际模型`
                          : '未能读取到该凭据的可用模型，请点击拉取或参考 CC Switch 手动新增几个可选模型'}
                    </span>
                    <div className="rl-quick__model-actions">
                      {onFetchAccountModels && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isFetchingAccount(selectedAllAccount.account_id)}
                          onClick={() => void handleFetchModels(selectedAllAccount)}
                        >
                          {isFetchingAccount(selectedAllAccount.account_id) ? '读取中…' : '读取可用模型'}
                        </Button>
                      )}
                      {onAddCustomAccountModels && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setCustomEditorOpenByAccount((prev) => ({
                              ...prev,
                              [selectedAllAccount.account_id]: !showCustomModelEditor,
                            }))
                          }
                        >
                          {showCustomModelEditor ? '收起手动新增' : '+ 手动新增可选模型'}
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {selectedAllAccount && onAddCustomAccountModels && showCustomModelEditor && (
                  <div className="rl-quick__custom-model">
                    <input
                      ref={customModelInputRef}
                      type="text"
                      className="tt-field__input tt-field__input--mono"
                      aria-label="手动新增可选模型"
                      value={customModelInput}
                      onChange={(e) => setCustomModelInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleAddCustomModels(selectedAllAccount);
                        }
                      }}
                      placeholder={`为「${accountDisplayName(selectedAllAccount)}」输入模型 ID（如 qwen3-coder-plus、deepseek-chat），支持逗号分隔`}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={savingCustom || !customModelInput.trim()}
                      onClick={() => void handleAddCustomModels(selectedAllAccount)}
                    >
                      {savingCustom ? '保存中…' : '新增模型'}
                    </Button>
                  </div>
                )}

                <Checkbox
                  label="同时应用到规划审核、合同与调度角色（默认已勾选；取消勾选则保留规划审核给当前对话宿主、调度代理保持关闭）"
                  checked={includeAllDispatcher}
                  onChange={setIncludeAllDispatcher}
                />
              </>
            ) : (
              <div className="rl-quick__all-note">
                <span>
                  「一键应用到全部」需要已添加的凭据或内置 Quizs 运行时的模型配置。可在下方按岗位单独选择，或前往「凭据」添加账号。
                </span>
                <Button variant="secondary" size="sm" onClick={goSecrets}>
                  前往「凭据」添加凭据
                </Button>
              </div>
            )}
          </div>

          <div className="rl-quick__assign">
            <div className="rl-quick__assign-head">
              <div className="rl-quick__assign-title-wrap">
                <h3 className="rl-quick__sub-title">按角色单独挑模型（可选）</h3>
                <span className="rl-quick__assign-hint">选择凭据和模型后点「应用更改」即可生效</span>
              </div>
              {hubPosts.length > 0 && (
                <SegmentedControl
                  aria-label="快速配置范围"
                  value={scopeTab}
                  onChange={(v) => setScopeTab(v === 'hub' ? 'hub' : 'roles')}
                  options={[
                    { value: 'roles', label: `核心工作角色（${roles.length}）` },
                    { value: 'hub', label: `多端协作岗位（${hubPosts.length}）` },
                  ]}
                />
              )}
            </div>

            {scopeTab === 'roles' ? (
              <div className="rl-quick__list">
                {roles.map((role) => {
                  const modes = allowedModes(role.role);
                  const cur = currentRoleSelection(role, profileMap, accountMap, modelsForAccount);
                  const hasDraft = Object.prototype.hasOwnProperty.call(roleDrafts, role.role);
                  const draft = hasDraft ? roleDrafts[role.role]! : cur;
                  const draftAcct = draft.source.startsWith('account:')
                    ? accountMap.get(draft.source.slice('account:'.length))
                    : undefined;
                  const draftAcctModels = modelsForAccount(draftAcct).models;
                  const effectiveModel =
                    draftAcct !== undefined
                      ? !hasDraft
                        ? draft.model
                        : draft.model &&
                            (draftAcctModels.length === 0 ||
                              draftAcctModels.includes(draft.model) ||
                              (draft.source === cur.source && draft.model === cur.model))
                          ? draft.model
                          : draftAcctModels[0] ?? ''
                      : '';
                  const effectiveDraft: SelectionDraft = { source: draft.source, model: effectiveModel };
                  const dirty =
                    effectiveDraft.source !== '' &&
                    (effectiveDraft.source !== cur.source || effectiveDraft.model !== cur.model) &&
                    (!effectiveDraft.source.startsWith('account:') || effectiveDraft.model !== '');

                  const sourceOptions: { value: string; label: string }[] = [];
                  if (cur.source === '') {
                    sourceOptions.push({ value: '', label: '请选择凭据或模式…' });
                  }
                  if (modes.includes('interactive_host')) {
                    sourceOptions.push({ value: 'mode:interactive_host', label: '跟随当前 IDE / 对话宿主（推荐）' });
                  }
                  if (modes.includes('manual')) {
                    sourceOptions.push({ value: 'mode:manual', label: '人工手动编写合同' });
                  }
                  if (modes.includes('disabled')) {
                    sourceOptions.push({ value: 'mode:disabled', label: '暂不启用（新手推荐）' });
                  }
                  if (modes.includes('headless')) {
                    for (const acct of accounts) {
                      sourceOptions.push({
                        value: `account:${acct.account_id}`,
                        label: `凭据：${accountDisplayName(acct)}`,
                      });
                    }
                    const extraProfiles = hasAccounts ? legacyUnboundProfiles : registered;
                    for (const p of extraProfiles) {
                      sourceOptions.push({
                        value: `profile:${p.id}`,
                        label: hasAccounts ? `已有配置：${profileDisplayLabel(p)}` : `AI 模型：${profileDisplayLabel(p)}`,
                      });
                    }
                  }
                  const hasSourceOption = sourceOptions.some((o) => o.value === effectiveDraft.source);
                  const finalSourceOptions =
                    hasSourceOption || !effectiveDraft.source
                      ? sourceOptions
                      : [{ value: effectiveDraft.source, label: effectiveDraft.source }, ...sourceOptions];

                  const modelOptions = (() => {
                    const base = draftAcctModels.map((m) => ({ value: m, label: m }));
                    if (effectiveModel && !draftAcctModels.includes(effectiveModel)) {
                      return [{ value: effectiveModel, label: `${effectiveModel}（当前绑定）` }, ...base];
                    }
                    if (base.length > 0) return base;
                    return [
                      {
                        value: '',
                        label:
                          draftAcct && isFetchingAccount(draftAcct.account_id)
                            ? '正在读取可用模型…'
                            : '暂无可选模型（请先读取或新增）',
                      },
                    ];
                  })();

                  const rowKey = `role:${role.role}`;
                  const rowBusy = ensuringTarget === rowKey;

                  return (
                    <div key={role.role} className="rl-quick__item" data-quick-role={role.role}>
                      <div className="rl-quick__item-meta">
                        <div className="rl-quick__item-top">
                          <span className="rl-quick__item-name">{roleName(role.role)}</span>
                          <Tag tone={role.mode === 'headless' ? 'brand' : role.mode === '' ? 'attention' : 'neutral'}>
                            {roleCurrentSummary(role, profileMap, accountMap)}
                          </Tag>
                        </div>
                        <p className="rl-quick__item-desc">{roleSummary(role.role)}</p>
                      </div>
                      <div className="rl-quick__item-ctrl">
                        <div className="rl-quick__item-select">
                          <Select
                            label={hasAccounts ? '凭据 / 模式' : '分配模型'}
                            aria-label={`为${roleName(role.role)}选择${hasAccounts ? '凭据或模式' : '模型'}`}
                            value={effectiveDraft.source}
                            options={finalSourceOptions}
                            onChange={(e) => {
                              const nextSource = e.target.value;
                              const nextAcct = nextSource.startsWith('account:')
                                ? accountMap.get(nextSource.slice('account:'.length))
                                : undefined;
                              const nextInfo = modelsForAccount(nextAcct);
                              const nextModel = nextInfo.models[0] ?? '';
                              setRoleDrafts((prev) => ({
                                ...prev,
                                [role.role]: { source: nextSource, model: nextModel },
                              }));
                              if (nextAcct && nextInfo.source === 'empty') {
                                maybeAutoProbeAccount(nextAcct);
                              }
                            }}
                          />
                        </div>
                        {draftAcct && (
                          <div className="rl-quick__item-select">
                            <Select
                              label="选择模型"
                              aria-label={`为${roleName(role.role)}选择模型`}
                              value={effectiveModel}
                              disabled={draftAcctModels.length === 0 && !effectiveModel}
                              options={modelOptions}
                              onChange={(e) =>
                                setRoleDrafts((prev) => ({
                                  ...prev,
                                  [role.role]: { source: effectiveDraft.source, model: e.target.value },
                                }))
                              }
                            />
                          </div>
                        )}
                        {draftAcct && draftAcctModels.length === 0 && (onFetchAccountModels || onAddCustomAccountModels) && (
                          <div className="rl-quick__item-btns">
                            {onFetchAccountModels && (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={isFetchingAccount(draftAcct.account_id)}
                                onClick={() => {
                                  setAllAccountSource(`account:${draftAcct.account_id}`);
                                  void handleFetchModels(draftAcct);
                                }}
                              >
                                {isFetchingAccount(draftAcct.account_id) ? '读取中…' : '读取可用模型'}
                              </Button>
                            )}
                            {onAddCustomAccountModels && (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => openCustomModelEditorFor(draftAcct.account_id)}
                              >
                                + 手动新增模型
                              </Button>
                            )}
                          </div>
                        )}
                        {dirty && (
                          <div className="rl-quick__item-btns">
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={rowBusy || writeBusy}
                              onClick={() => void applyRoleChange(role, effectiveDraft)}
                            >
                              {rowBusy ? '准备中…' : writeBusy && savingTarget === rowKey ? '保存中…' : '应用更改'}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={rowBusy || writeBusy}
                              onClick={() =>
                                setRoleDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[role.role];
                                  return next;
                                })
                              }
                            >
                              取消
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rl-quick__list">
                {hubPosts.map((post) => {
                  const compatibleLegacyIds = allowedProfiles(
                    hasAccounts ? legacyUnboundProfiles : profiles,
                    post.allowedAdapters,
                  ).sort((a, b) => {
                    const pa = profileMap.get(a);
                    const pb = profileMap.get(b);
                    return Number(pb ? profileHasCredential(pb) : false) - Number(pa ? profileHasCredential(pa) : false);
                  });
                  const canUseQuizs = post.allowedAdapters.includes('quizs');
                  const cur = currentHubSelection(post, profileMap, accountMap, modelsForAccount);
                  const hasDraft = Object.prototype.hasOwnProperty.call(hubDrafts, post.post);
                  const draft = hasDraft ? hubDrafts[post.post]! : cur;
                  const draftAcct = draft.source.startsWith('account:')
                    ? accountMap.get(draft.source.slice('account:'.length))
                    : undefined;
                  const draftAcctModels = modelsForAccount(draftAcct).models;
                  const effectiveModel =
                    draftAcct !== undefined
                      ? !hasDraft
                        ? draft.model
                        : draft.model &&
                            (draftAcctModels.length === 0 ||
                              draftAcctModels.includes(draft.model) ||
                              (draft.source === cur.source && draft.model === cur.model))
                          ? draft.model
                          : draftAcctModels[0] ?? ''
                      : '';
                  const effectiveDraft: SelectionDraft = { source: draft.source, model: effectiveModel };

                  const hasAnyOption = (canUseQuizs && accounts.length > 0) || compatibleLegacyIds.length > 0;
                  const dirty =
                    hasAnyOption &&
                    ((effectiveDraft.source === '__unset__' && post.source === 'config') ||
                      (effectiveDraft.source !== '' &&
                        effectiveDraft.source !== '__unset__' &&
                        (effectiveDraft.source !== cur.source || effectiveDraft.model !== cur.model) &&
                        (!effectiveDraft.source.startsWith('account:') || effectiveDraft.model !== '')));

                  const sourceOptions: { value: string; label: string }[] = [
                    ...(post.source === 'default'
                      ? [{ value: '', label: '暂未单独配置（请选择凭据…）' }]
                      : [{ value: '__unset__', label: '清除此岗位配置' }]),
                    ...(canUseQuizs
                      ? accounts.map((acct) => ({
                          value: `account:${acct.account_id}`,
                          label: `凭据：${accountDisplayName(acct)}`,
                        }))
                      : []),
                    ...compatibleLegacyIds.map((id) => {
                      const prof = profileMap.get(id);
                      return {
                        value: `profile:${id}`,
                        label: hasAccounts
                          ? `已有配置：${prof ? profileDisplayLabel(prof) : id}`
                          : `AI 模型：${prof ? profileDisplayLabel(prof) : id}`,
                      };
                    }),
                  ];
                  const hasSourceOption = sourceOptions.some((o) => o.value === effectiveDraft.source);
                  const finalSourceOptions = hasSourceOption
                    ? sourceOptions
                    : [{ value: effectiveDraft.source, label: effectiveDraft.source }, ...sourceOptions];

                  const modelOptions = (() => {
                    const base = draftAcctModels.map((m) => ({ value: m, label: m }));
                    if (effectiveModel && !draftAcctModels.includes(effectiveModel)) {
                      return [{ value: effectiveModel, label: `${effectiveModel}（当前绑定）` }, ...base];
                    }
                    if (base.length > 0) return base;
                    return [
                      {
                        value: '',
                        label:
                          draftAcct && isFetchingAccount(draftAcct.account_id)
                            ? '正在读取可用模型…'
                            : '暂无可选模型（请先读取或新增）',
                      },
                    ];
                  })();

                  const rowKey = `hub:${post.post}`;
                  const rowBusy = ensuringTarget === rowKey;

                  return (
                    <div key={post.post} className="rl-quick__item" data-quick-post={post.post}>
                      <div className="rl-quick__item-meta">
                        <div className="rl-quick__item-top">
                          <span className="rl-quick__item-name">{hubPostName(post.post)}</span>
                          <Tag tone={post.source === 'config' ? 'brand' : 'neutral'}>
                            {hubPostCurrentSummary(post, profileMap, accountMap)}
                          </Tag>
                        </div>
                        <p className="rl-quick__item-desc">{hubPostSummary(post.post)}</p>
                      </div>
                      <div className="rl-quick__item-ctrl">
                        {hasAnyOption ? (
                          <>
                            <div className="rl-quick__item-select">
                              <Select
                                label={hasAccounts ? '选择凭据' : '分配模型'}
                                aria-label={`为${hubPostName(post.post)}选择${hasAccounts ? '凭据' : '模型'}`}
                                value={effectiveDraft.source}
                                options={finalSourceOptions}
                                onChange={(e) => {
                                  const nextSource = e.target.value;
                                  const nextAcct = nextSource.startsWith('account:')
                                    ? accountMap.get(nextSource.slice('account:'.length))
                                    : undefined;
                                  const nextInfo = modelsForAccount(nextAcct);
                                  const nextModel = nextInfo.models[0] ?? '';
                                  setHubDrafts((prev) => ({
                                    ...prev,
                                    [post.post]: { source: nextSource, model: nextModel },
                                  }));
                                  if (nextAcct && nextInfo.source === 'empty') {
                                    maybeAutoProbeAccount(nextAcct);
                                  }
                                }}
                              />
                            </div>
                            {draftAcct && (
                              <div className="rl-quick__item-select">
                                <Select
                                  label="选择模型"
                                  aria-label={`为${hubPostName(post.post)}选择模型`}
                                  value={effectiveModel}
                                  disabled={draftAcctModels.length === 0 && !effectiveModel}
                                  options={modelOptions}
                                  onChange={(e) =>
                                    setHubDrafts((prev) => ({
                                      ...prev,
                                      [post.post]: { source: effectiveDraft.source, model: e.target.value },
                                    }))
                                  }
                                />
                              </div>
                            )}
                            {draftAcct && draftAcctModels.length === 0 && (onFetchAccountModels || onAddCustomAccountModels) && (
                              <div className="rl-quick__item-btns">
                                {onFetchAccountModels && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={isFetchingAccount(draftAcct.account_id)}
                                    onClick={() => {
                                      setAllAccountSource(`account:${draftAcct.account_id}`);
                                      void handleFetchModels(draftAcct);
                                    }}
                                  >
                                    {isFetchingAccount(draftAcct.account_id) ? '读取中…' : '读取可用模型'}
                                  </Button>
                                )}
                                {onAddCustomAccountModels && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => openCustomModelEditorFor(draftAcct.account_id)}
                                  >
                                    + 手动新增模型
                                  </Button>
                                )}
                              </div>
                            )}
                            {dirty && (
                              <div className="rl-quick__item-btns">
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={rowBusy || writeBusy}
                                  onClick={() => void applyHubChange(post, effectiveDraft)}
                                >
                                  {rowBusy ? '准备中…' : writeBusy && savingTarget === rowKey ? '保存中…' : '应用更改'}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={rowBusy || writeBusy}
                                  onClick={() =>
                                    setHubDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[post.post];
                                      return next;
                                    })
                                  }
                                >
                                  取消
                                </Button>
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="rl-quick__item-note">暂无可用凭据或兼容模型</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      <WriteFlow flow={flow} />
    </section>
  );
}
