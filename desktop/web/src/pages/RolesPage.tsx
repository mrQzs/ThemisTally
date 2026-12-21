// 角色与模型页（合同第 2、5 条）：并行读 getRoles/getProfiles/getPresets，任一失败按 roles→profiles→presets 顺序返回第一个失败信封；
// 额外并行读取凭据、提供方预设与运行时列表，供新手快速配置台直接按「凭据 + 模型」为角色选型（视图不调 api）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { PageFrame } from '../shell/PageFrame';
import {
  addProfile,
  addRuntime,
  diffPresets,
  getHubRoles,
  getPresets,
  getProfiles,
  getQuizsLive,
  getRoles,
  getRuntimes,
  listAccountProviders,
  listAccounts,
  preview,
  testAccountConnection,
  updateAccount,
  type AccountProviderDescriptor,
  type AccountSummary,
  type Envelope,
  type PresetsData,
  type ProfilesData,
  type ProviderPreset,
  type QuizsLiveData,
  type RolesData,
  type WriteArgs,
} from '../api';
import { Banner, Button, Checkbox, Dialog, Select } from '../components';
import { RolesView, type RolesViewData } from './readonly1/roles-RolesView';
import type {
  AddCustomModelsResult,
  EnsureAccountModelResult,
  FetchAccountModelsResult,
} from './readonly1/roles-QuickSetup';
import {
  accountDisplayName,
  findMatchingQuizsProfile,
  fullModelForAccount,
  isValidAccountModelId,
  makeAutoProfileId,
  parseModelListInput,
  profileDisplayLabel,
  profileHasCredential,
  resolveAccountModels,
  roleName,
} from './readonly1/roles-logic';
import { NewProfileAction } from '../writes/ProfileForm';
import { PresetSaveAction } from '../writes/PresetSaveForm';
import { JevConfigAction } from '../writes/JevConfigDialog';
import { useWriteFlow } from '../writes/useWriteFlow';
import { WriteFlow } from '../writes/WriteConfirmDialog';
import { liveClient } from '../live/mode';
import { RoleMatcherModal } from './RoleMatcherModal';

// 并行读前三个（roles/profiles/presets）里第一个坏的按顺序整页返回失败信封；
// hub、accounts、providers 不参与整页失败判定。
const loadRoles = (): Promise<Envelope<RolesViewData>> =>
  Promise.all([
    getRoles(),
    getProfiles(),
    getPresets(),
    getHubRoles(),
    listAccounts().catch(() => null),
    listAccountProviders().catch(() => null),
  ]).then(([roles, profiles, presets, hub, accountsRes, providersRes]) => {
    const firstBad = [roles, profiles, presets].find((e) => !e.ok || e.data == null);
    if (firstBad) return firstBad as unknown as Envelope<RolesViewData>;
    const accounts =
      accountsRes && accountsRes.ok && accountsRes.data && Array.isArray(accountsRes.data.accounts)
        ? accountsRes.data.accounts
        : [];
    const accountProviders =
      providersRes && providersRes.ok && providersRes.data && Array.isArray(providersRes.data.providers)
        ? providersRes.data.providers
        : [];
    const providerPresets =
      providersRes && providersRes.ok && providersRes.data && Array.isArray(providersRes.data.presets)
        ? providersRes.data.presets
        : [];
    return {
      ok: true,
      exit_code: 0,
      data: {
        roles: roles.data as RolesData,
        profiles: profiles.data as ProfilesData,
        presets: presets.data as PresetsData,
        hub,
        accounts,
        accountProviders,
        providerPresets,
      },
      output: [],
      messages: [],
      command: roles.command,
      elapsed_ms: 0,
    };
  });

/**
 * 为「凭据 + 模型」自动复用或创建对应的 Quizs Profile（若尚未登记 quizs 运行时则先补齐）。
 * 保持在页面层执行 api 调用，确保 readonly1 视图纯展示。
 */
async function ensureQuizsProfileForAccountModel(
  account: AccountSummary,
  modelId: string,
): Promise<EnsureAccountModelResult> {
  const trimmedModel = modelId.trim();
  if (!trimmedModel) {
    return { ok: false, error: '请先选择或添加一个模型' };
  }
  const [profRes, rtRes] = await Promise.all([
    getProfiles().catch(() => null),
    getRuntimes().catch(() => null),
  ]);
  const latestProfiles =
    profRes && profRes.ok && profRes.data && Array.isArray(profRes.data.profiles) ? profRes.data.profiles : [];
  const existingMatch = findMatchingQuizsProfile(latestProfiles, account.account_id, trimmedModel);
  if (existingMatch) {
    return { ok: true, profileId: existingMatch };
  }

  const latestRuntimes =
    rtRes && rtRes.ok && rtRes.data && Array.isArray(rtRes.data.runtimes) ? rtRes.data.runtimes : [];
  let quizsRuntimeId = latestRuntimes.find((r) => r.adapter === 'quizs')?.id ?? '';
  if (!quizsRuntimeId) {
    const rtPreview = await preview('runtime.add', { runtime: 'quizs', adapter: 'quizs' });
    if (rtPreview.status !== 200 || !rtPreview.body.ok || !rtPreview.body.data?.confirmation) {
      return {
        ok: false,
        error: rtPreview.body.messages[0] ?? '未能自动登记内置 Quizs 运行时，请先到「CLI 运行时」检查',
      };
    }
    const rtAdded = await addRuntime({ runtime: 'quizs', adapter: 'quizs' }, rtPreview.body.data.confirmation);
    if (rtAdded.status !== 200 || !rtAdded.body.ok) {
      return {
        ok: false,
        error: rtAdded.body.messages[0] ?? '自动登记内置 Quizs 运行时失败',
      };
    }
    quizsRuntimeId = 'quizs';
  }

  const existingIds = new Set(latestProfiles.map((p) => p.id));
  const profileId = makeAutoProfileId(account.account_id, trimmedModel, existingIds);
  const fullModel = fullModelForAccount(account, trimmedModel);
  const addArgs = {
    profile: profileId,
    runtime: quizsRuntimeId,
    model: fullModel,
    thinking: 'high',
    account: account.account_id,
  };
  const prevRes = await preview('profile.add', addArgs);
  if (prevRes.status !== 200 || !prevRes.body.ok || !prevRes.body.data?.confirmation) {
    return {
      ok: false,
      error: prevRes.body.messages[0] ?? `无法为 ${trimmedModel} 预建模型配置`,
    };
  }
  const addRes = await addProfile(addArgs, prevRes.body.data.confirmation);
  if (addRes.status !== 200 || !addRes.body.ok) {
    return {
      ok: false,
      error: addRes.body.messages[0] ?? `为 ${trimmedModel} 创建模型配置失败`,
    };
  }
  return { ok: true, profileId };
}

function ApplyAllRolesAction({ reload }: { reload: () => Promise<void> }) {
  const { start, flow } = useWriteFlow(reload);
  const [open, setOpen] = useState(false);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [providers, setProviders] = useState<AccountProviderDescriptor[]>([]);
  const [presets, setPresets] = useState<ProviderPreset[]>([]);
  const [profiles, setProfiles] = useState<{ id: string; label: string }[]>([]);
  const [noQuizsWarning, setNoQuizsWarning] = useState(false);
  const [selectedSource, setSelectedSource] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
  const [includeAll, setIncludeAll] = useState(true);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [modalNotice, setModalNotice] = useState<string | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [customModelDraft, setCustomModelDraft] = useState('');
  const [savingCustomModel, setSavingCustomModel] = useState(false);
  const modalAutoProbedRef = useRef<Set<string>>(new Set());
  const modalFetchingAccountRef = useRef<string | null>(null);
  const selectedSourceRef = useRef(selectedSource);
  selectedSourceRef.current = selectedSource;

  const onOpen = () => {
    setOpen(true);
    setApplyError(null);
    setModalNotice(null);
    setCustomModelDraft('');
    modalAutoProbedRef.current.clear();
    void Promise.all([
      listAccounts().catch(() => null),
      listAccountProviders().catch(() => null),
      getProfiles().catch(() => null),
    ]).then(([acctRes, provRes, profRes]) => {
      const acctList =
        acctRes && acctRes.ok && acctRes.data && Array.isArray(acctRes.data.accounts) ? acctRes.data.accounts : [];
      const provList =
        provRes && provRes.ok && provRes.data && Array.isArray(provRes.data.providers) ? provRes.data.providers : [];
      const presetList =
        provRes && provRes.ok && provRes.data && Array.isArray(provRes.data.presets) ? provRes.data.presets : [];
      setAccounts(acctList);
      setProviders(provList);
      setPresets(presetList);

      const rawProfiles =
        profRes && profRes.ok && profRes.data && Array.isArray(profRes.data.profiles) ? profRes.data.profiles : [];
      const registered = rawProfiles
        .filter((p) => typeof p.id === 'string' && !p.id.startsWith('_'))
        .sort((a, b) => Number(profileHasCredential(b)) - Number(profileHasCredential(a)));
      const quizsOnly = registered.filter((p) => (p as { adapter?: string | null }).adapter === 'quizs');
      const chosen = quizsOnly.length > 0 ? quizsOnly : registered;
      setNoQuizsWarning(acctList.length === 0 && registered.length > 0 && quizsOnly.length === 0);
      const list = chosen.map((p) => ({ id: p.id, label: profileDisplayLabel(p) }));
      setProfiles(list);

      if (acctList.length > 0) {
        const firstAcct = acctList[0];
        setSelectedSource(`account:${firstAcct.account_id}`);
        const models = resolveAccountModels(firstAcct, provList, presetList).models;
        setSelectedModel(models[0] ?? '');
      } else if (list.length > 0) {
        setSelectedSource(`profile:${list[0].id}`);
        setSelectedModel('');
      } else {
        setSelectedSource('');
        setSelectedModel('');
      }
    });
  };

  const activeAccount = selectedSource.startsWith('account:')
    ? accounts.find((a) => a.account_id === selectedSource.slice('account:'.length)) ?? null
    : null;
  const activeModelsInfo = activeAccount
    ? resolveAccountModels(activeAccount, providers, presets)
    : { models: [] as string[], source: 'empty' as const };
  const activeModels = activeModelsInfo.models;

  const fetchModalModelsFor = useCallback(
    async (target: AccountSummary) => {
      if (modalFetchingAccountRef.current === target.account_id) return;
      modalAutoProbedRef.current.add(target.account_id);
      modalFetchingAccountRef.current = target.account_id;
      setFetchingModels(true);
      setApplyError(null);
      setModalNotice(null);
      try {
        const res = await testAccountConnection({ account_id: target.account_id, fetch_models: true });
        if (res.status !== 200 || !res.body.ok || !res.body.data) {
          setApplyError(res.body.messages[0] ?? '读取可用模型失败');
          return;
        }
        const probe = res.body.data;
        if (!probe.reachable || probe.auth_ok === false) {
          setApplyError(probe.error ?? '接口不可达或鉴权失败');
          return;
        }
        const validFetched = probe.models.filter(isValidAccountModelId);
        if (validFetched.length > 0) {
          const merged = Array.from(
            new Set([
              ...(target.models ?? []),
              ...(target.default_model ? [target.default_model] : []),
              ...validFetched,
            ]),
          ).slice(0, 200);
          await updateAccount({ account_id: target.account_id, models: merged }).catch(() => null);
          setAccounts((prev) =>
            prev.map((a) => (a.account_id === target.account_id ? { ...a, models: merged } : a)),
          );
          if (selectedSourceRef.current === `account:${target.account_id}`) {
            setSelectedModel((cur) => (cur && merged.includes(cur) ? cur : merged[0] ?? ''));
          }
          setModalNotice(`已读取 ${merged.length} 个可用模型`);
          void reload();
        } else {
          setModalNotice(probe.note ?? '未能从接口读取到可用模型，请在下方手动新增可选模型');
        }
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : '读取可用模型请求失败');
      } finally {
        if (modalFetchingAccountRef.current === target.account_id) {
          modalFetchingAccountRef.current = null;
          setFetchingModels(false);
        }
      }
    },
    [reload],
  );

  useEffect(() => {
    if (!open || liveClient() === null || !activeAccount) return;
    if (activeModelsInfo.source !== 'empty') return;
    if (modalAutoProbedRef.current.has(activeAccount.account_id)) return;
    void fetchModalModelsFor(activeAccount);
  }, [open, activeAccount, activeModelsInfo.source, fetchModalModelsFor]);

  const onFetchModalModels = async () => {
    if (!activeAccount || fetchingModels) return;
    await fetchModalModelsFor(activeAccount);
  };

  const onAddModalCustomModels = async () => {
    if (!activeAccount || savingCustomModel || !customModelDraft.trim()) return;
    setApplyError(null);
    setModalNotice(null);
    const { valid, invalid } = parseModelListInput(customModelDraft);
    if (invalid.length > 0) {
      setApplyError(`模型 ID 格式不合法：${invalid.join('、')}`);
      return;
    }
    if (valid.length === 0) {
      setApplyError('请输入至少一个模型 ID');
      return;
    }
    setSavingCustomModel(true);
    try {
      const existing = resolveAccountModels(activeAccount, providers, presets).models;
      const merged = Array.from(new Set([...existing, ...valid])).slice(0, 200);
      const res = await updateAccount({ account_id: activeAccount.account_id, models: merged });
      if (res.status !== 200 || !res.body.ok) {
        setApplyError(res.body.messages[0] ?? '保存可选模型失败');
        return;
      }
      setAccounts((prev) =>
        prev.map((a) => (a.account_id === activeAccount.account_id ? { ...a, models: merged } : a)),
      );
      setSelectedModel(valid[0] ?? merged[0] ?? '');
      setCustomModelDraft('');
      setModalNotice(`已新增可选模型：${valid.join('、')}`);
      void reload();
    } catch (err) {
      setApplyError(err instanceof Error ? err.message : '保存可选模型请求失败');
    } finally {
      setSavingCustomModel(false);
    }
  };

  const onApply = async () => {
    if (!selectedSource || applying) return;
    setApplyError(null);
    if (selectedSource.startsWith('account:')) {
      if (!activeAccount || !selectedModel.trim()) return;
      setApplying(true);
      try {
        const ensured = await ensureQuizsProfileForAccountModel(activeAccount, selectedModel.trim());
        if (!ensured.ok || !ensured.profileId) {
          setApplyError(ensured.error ?? '创建模型配置失败');
          return;
        }
        const args: WriteArgs = {
          profile: ensured.profileId,
          ...(includeAll ? { include_all_dispatcher: 'true' } : {}),
        };
        setOpen(false);
        start({ action: 'role.apply_all', args, direct: true });
      } catch (err) {
        setApplyError(err instanceof Error ? err.message : '创建模型配置失败');
      } finally {
        setApplying(false);
      }
      return;
    }
    if (selectedSource.startsWith('profile:')) {
      const profileId = selectedSource.slice('profile:'.length);
      const args: WriteArgs = {
        profile: profileId,
        ...(includeAll ? { include_all_dispatcher: 'true' } : {}),
      };
      setOpen(false);
      start({ action: 'role.apply_all', args, direct: true });
    }
  };

  const sourceOptions = [
    ...accounts.map((a) => ({
      value: `account:${a.account_id}`,
      label: `凭据：${accountDisplayName(a)}（${a.provider}）`,
    })),
    ...profiles.map((p) => ({
      value: `profile:${p.id}`,
      label: accounts.length > 0 ? `已有配置：${p.label}` : p.label,
    })),
  ];

  const confirmDisabled =
    applying || !selectedSource || (activeAccount !== null && !selectedModel.trim());

  return (
    <>
      <Button variant="secondary" size="md" onClick={onOpen}>
        一键全部复用
      </Button>
      <Dialog
        open={open}
        onClose={() => !applying && setOpen(false)}
        title="一键复用单个模型到全部角色"
        footer={
          <>
            <Button variant="ghost" size="md" disabled={applying} onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button variant="primary" size="md" disabled={confirmDisabled} onClick={() => void onApply()}>
              {applying ? '准备中…' : '确认全部复用'}
            </Button>
          </>
        }
      >
        <div className="tt-apply-all">
          <p className="tt-apply-all__hint">
            可以把同一个凭据下的模型一键分配给所有工作角色与七端岗位，省去逐个配置的麻烦（无需担心并发冲突）。
          </p>
          {applyError && <Banner tone="danger">{applyError}</Banner>}
          {modalNotice && <Banner tone="info">{modalNotice}</Banner>}
          {noQuizsWarning && (
            <p className="tt-apply-all__empty">
              提示：当前列表里没有内置 Quizs 适配器的模型配置；应用外部 CLI 适配器时，真实内核可能会提示不兼容。
            </p>
          )}
          {sourceOptions.length === 0 ? (
            <p className="tt-apply-all__empty">还没有可用的凭据或模型配置，请先前往「凭据」添加账号或 API Key。</p>
          ) : (
            <>
              <Select
                label={accounts.length > 0 ? '选择凭据或已有配置' : '选择要复用的 Profile'}
                value={selectedSource}
                options={sourceOptions}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedSource(next);
                  setApplyError(null);
                  setModalNotice(null);
                  setCustomModelDraft('');
                  if (next.startsWith('account:')) {
                    const acct = accounts.find((a) => a.account_id === next.slice('account:'.length));
                    const list = acct ? resolveAccountModels(acct, providers, presets).models : [];
                    setSelectedModel(list[0] ?? '');
                  } else {
                    setSelectedModel('');
                  }
                }}
              />
              {activeAccount && (
                <>
                  <Select
                    label="选择该凭据提供的模型"
                    value={selectedModel}
                    disabled={activeModels.length === 0}
                    options={
                      activeModels.length > 0
                        ? activeModels.map((m) => ({ value: m, label: m }))
                        : [
                            {
                              value: '',
                              label: fetchingModels
                                ? '正在读取可用模型…'
                                : '未读取到可用模型，请点击下方读取或手动新增',
                            },
                          ]
                    }
                    onChange={(e) => setSelectedModel(e.target.value)}
                  />
                  {activeModels.length === 0 && (
                    <div className="rl-quick__custom-model">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={fetchingModels || applying}
                        onClick={() => void onFetchModalModels()}
                      >
                        {fetchingModels ? '读取中…' : '读取可用模型'}
                      </Button>
                      <input
                        type="text"
                        className="tt-field__input tt-field__input--mono"
                        aria-label="弹窗内手动新增可选模型"
                        value={customModelDraft}
                        onChange={(e) => setCustomModelDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void onAddModalCustomModels();
                          }
                        }}
                        placeholder="输入模型 ID（支持逗号分隔）"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={savingCustomModel || !customModelDraft.trim()}
                        onClick={() => void onAddModalCustomModels()}
                      >
                        {savingCustomModel ? '保存中…' : '新增模型'}
                      </Button>
                    </div>
                  )}
                </>
              )}
              <Checkbox
                label="同时覆盖交互式/默认关闭的调度角色"
                checked={includeAll}
                onChange={(checked) => setIncludeAll(checked)}
              />
            </>
          )}
        </div>
      </Dialog>
      <WriteFlow flow={flow} />
    </>
  );
}

export default function RolesPage() {
  // live 单独读一次（合同第 2 节）：null 表示还没回来，证书格写「读取中」；卸载之后不写状态。
  // 读不读得出都不参与整页失败判定，也不等 loadRoles 的读。
  const [live, setLive] = useState<Envelope<QuizsLiveData> | null>(null);
  const [matcherOpen, setMatcherOpen] = useState(false);
  useEffect(() => {
    let on = true;
    getQuizsLive().then((env) => {
      if (on) setLive(env);
    });
    return () => {
      on = false;
    };
  }, []);

  const handleFetchAccountModels = useCallback(
    async (account: AccountSummary, reload?: () => Promise<void>): Promise<FetchAccountModelsResult> => {
      const res = await testAccountConnection({ account_id: account.account_id, fetch_models: true });
      if (res.status !== 200 || !res.body.ok || !res.body.data) {
        return {
          ok: false,
          models: [],
          error: res.body.messages[0] ?? (res.body.output.join('\n') || '读取可用模型失败'),
        };
      }
      const probe = res.body.data;
      if (!probe.reachable || probe.auth_ok === false) {
        return {
          ok: false,
          models: [],
          error: probe.error ?? '接口不可达或鉴权失败',
        };
      }
      const validFetched = probe.models.filter(isValidAccountModelId);
      if (validFetched.length > 0) {
        const merged = Array.from(
          new Set([
            ...(account.models ?? []),
            ...(account.default_model ? [account.default_model] : []),
            ...validFetched,
          ]),
        ).slice(0, 200);
        await updateAccount({ account_id: account.account_id, models: merged }).catch(() => null);
        await reload?.();
        return { ok: true, models: merged, note: probe.note ?? undefined };
      }
      return {
        ok: true,
        models: [],
        note: probe.note ?? '该平台未返回可用模型列表，请参考 CC Switch 手动新增几个可选模型',
      };
    },
    [],
  );

  const handleAddCustomAccountModels = useCallback(
    async (
      account: AccountSummary,
      rawInput: string,
      reload?: () => Promise<void>,
      providersList: readonly AccountProviderDescriptor[] = [],
      presetsList: readonly ProviderPreset[] = [],
    ): Promise<AddCustomModelsResult> => {
      const { valid, invalid } = parseModelListInput(rawInput);
      if (invalid.length > 0) {
        return {
          ok: false,
          models: account.models ?? [],
          added: [],
          error: `模型 ID 格式不合法（仅允许字母、数字与 . _ : / @ + -）：${invalid.join('、')}`,
        };
      }
      if (valid.length === 0) {
        return {
          ok: false,
          models: account.models ?? [],
          added: [],
          error: '请输入至少一个模型 ID',
        };
      }
      const existing = Array.from(
        new Set([
          ...resolveAccountModels(account, providersList, presetsList).models,
          ...(Array.isArray(account.models) ? account.models : []),
          ...(account.default_model ? [account.default_model] : []),
        ]),
      );
      const existingSet = new Set(existing);
      const added = valid.filter((m) => !existingSet.has(m));
      const merged = [...existing, ...added].slice(0, 200);
      const res = await updateAccount({ account_id: account.account_id, models: merged });
      if (res.status !== 200 || !res.body.ok) {
        return {
          ok: false,
          models: existing,
          added: [],
          error: res.body.messages[0] ?? '保存可选模型失败',
        };
      }
      await reload?.();
      return { ok: true, models: merged, added };
    },
    [],
  );

  return (
    <PageFrame<RolesViewData>
      title="角色与模型"
      description="按角色直接选择已添加凭据提供的模型，或一键为全部岗位套用同一个模型"
      load={loadRoles}
      actions={(reload) => (
        <>
          <ApplyAllRolesAction reload={reload} />
          <JevConfigAction reload={reload} />
          <Button variant="secondary" size="md" onClick={() => setMatcherOpen(true)}>
            自动匹配模型
          </Button>
          <PresetSaveAction reload={reload} roleLabel={roleName} />
          <NewProfileAction reload={reload} />
          <RoleMatcherModal
            open={matcherOpen}
            onClose={() => setMatcherOpen(false)}
            onApplied={async () => {
              setMatcherOpen(false);
              await reload();
            }}
          />
        </>
      )}
    >
      {(data, reload) => (
        <RolesView
          data={data}
          onDiff={diffPresets}
          reload={reload}
          live={live}
          onOpenMatcher={() => setMatcherOpen(true)}
          onEnsureAccountModelProfile={ensureQuizsProfileForAccountModel}
          onFetchAccountModels={(acct) => handleFetchAccountModels(acct, reload)}
          onAddCustomAccountModels={(acct, raw) =>
            handleAddCustomAccountModels(acct, raw, reload, data.accountProviders ?? [], data.providerPresets ?? [])
          }
          autoProbeEmpty={liveClient() !== null}
        />
      )}
    </PageFrame>
  );
}
