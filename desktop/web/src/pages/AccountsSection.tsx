import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SUBSCRIPTION_OAUTH_RISK_WARNING,
  cancelPkceLogin,
  completePkceLogin,
  getPkceLoginStatus,
  listAccountProviders,
  listAccounts,
  loginAccount,
  logoutAccount,
  refreshAccount,
  refreshAccountUsage,
  startPkceLogin,
  type AccountProviderDescriptor,
  type AccountSummary,
  type PkceLoginStartData,
} from '../api';
import { Banner, Button, COPY_RESULT_TEXT, Card, Dialog, Select, Tag, TextField, copyText } from '../components';
import { hostHasOpenExternal, hostOpenExternal } from '../live/hostOpen';
import { liveClient } from '../live/mode';

const PKCE_POLL_INTERVAL_MS = 2000;
const QUOTA_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const QUOTA_WARNING_REMAINING_PCT = 20;
const QUOTA_DANGER_REMAINING_PCT = 10;
const EXPIRING_SOON_HOURS = 24;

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

export function AccountsSection() {
  const [providers, setProviders] = useState<AccountProviderDescriptor[]>([]);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  const [loginOpen, setLoginOpen] = useState(false);
  const [providerId, setProviderId] = useState('claude-sub');
  const [accountId, setAccountId] = useState('claude-sub-default');
  const [label, setLabel] = useState('');
  const [authMode, setAuthMode] = useState<'pkce' | 'token'>('pkce');
  const [setupToken, setSetupToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [tier2Open, setTier2Open] = useState(false);

  const [pkceSession, setPkceSession] = useState<PkceLoginStartData | null>(null);
  const [pkceError, setPkceError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const accountsRef = useRef<AccountSummary[]>([]);
  const providersRef = useRef<AccountProviderDescriptor[]>([]);
  const quotaRefreshRunningRef = useRef(false);
  accountsRef.current = accounts;
  providersRef.current = providers;

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [provRes, acctRes] = await Promise.all([listAccountProviders(), listAccounts()]);
      if (provRes.ok && provRes.data && Array.isArray(provRes.data.providers)) {
        const list = provRes.data.providers;
        setProviders(list);
        if (list.length > 0 && !list.some((p) => p.id === providerId)) {
          setProviderId(list[0].id);
          setAccountId(`${list[0].id}-default`);
        }
      }
      if (acctRes.ok && acctRes.data && Array.isArray(acctRes.data.accounts)) {
        setAccounts(acctRes.data.accounts);
      }
    } finally {
      setLoading(false);
    }
  }, [providerId]);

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

  // IT-02: PKCE 授权会话存在且处于 pending 时轮询状态；收到终态或卸载时立刻清理。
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

  const tier1Providers = providers.filter((p) => p.tier1Implemented);
  const tier2Providers = providers.filter((p) => !p.tier1Implemented);
  const selectedProvider = tier1Providers.find((p) => p.id === providerId) ?? tier1Providers[0] ?? null;
  const supportsSetupToken = selectedProvider?.authModes.includes('setup_token') ?? false;
  const effectiveAuthMode: 'pkce' | 'token' = supportsSetupToken ? authMode : 'pkce';
  const riskWarningText = selectedProvider?.oauthRiskWarning ?? SUBSCRIPTION_OAUTH_RISK_WARNING;

  const onSelectProvider = (nextProvider: string) => {
    setProviderId(nextProvider);
    setAccountId(`${nextProvider}-default`);
    const found = tier1Providers.find((p) => p.id === nextProvider);
    if (!found?.authModes.includes('setup_token')) setAuthMode('pkce');
  };

  const openBrowserUrl = (url: string) => {
    if (hostHasOpenExternal()) {
      void hostOpenExternal(url);
      return;
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const onCopyAuthUrl = async (url: string) => {
    const res = await copyText(url);
    setCopyFeedback(COPY_RESULT_TEXT[res]);
  };

  const onLoginSubmit = async () => {
    setSubmitting(true);
    setNotice(null);
    setPkceError(null);
    setCopyFeedback(null);
    try {
      if (effectiveAuthMode === 'token') {
        const res = await loginAccount({
          provider: providerId,
          account_id: accountId.trim(),
          mode: 'token',
          token: setupToken,
          ...(label.trim() ? { label: label.trim() } : {}),
        });
        if (res.status === 200 && res.body.ok && res.body.data?.account) {
          setSetupToken('');
          setLoginOpen(false);
          setNotice({ tone: 'info', text: `已登录订阅账号 ${res.body.data.account.account_id}` });
          await reload();
        } else {
          setPkceError(res.body.messages[0] ?? (res.body.output.join('\n') || '登录失败'));
        }
        return;
      }

      const res = await startPkceLogin({
        provider: providerId,
        account_id: accountId.trim(),
        ...(label.trim() ? { label: label.trim() } : {}),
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
    if (submitting) return;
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
        setNotice({ tone: 'info', text: `已注销账号 ${id}` });
        await reload();
      } else {
        setNotice({ tone: 'danger', text: res.body.messages[0] ?? (res.body.output.join('\n') || '注销失败') });
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="tt-accounts" aria-label="订阅账号管理">
      <Card
        title="订阅账号（OAuth / Setup Token）"
        actions={
          <div className="tt-accounts__head-actions">
            <Button variant="ghost" size="sm" disabled={loading} onClick={() => void reload()}>
              刷新账号
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setSetupToken('');
                setPkceSession(null);
                setPkceError(null);
                setManualCode('');
                setCopyFeedback(null);
                setLoginOpen(true);
              }}
            >
              添加 / 登录账号
            </Button>
          </div>
        }
      >
        <p className="tt-accounts__hint">
          账号凭据保存在用户本机全局保险库中，跨仓库共享；可在「角色与模型」→ 新建/编辑 Profile 时按账号 ID 引用。
        </p>
        {notice && (
          <div className="tt-accounts__notice">
            <Banner tone={notice.tone}>{notice.text}</Banner>
          </div>
        )}
        {loading && accounts.length === 0 ? (
          <p className="tt-accounts__empty">正在读取已登录账号…</p>
        ) : accounts.length === 0 ? (
          <p className="tt-accounts__empty">
            还没有已登录的订阅账号。点击右上角「添加 / 登录账号」接入 Claude 或 Codex/ChatGPT 订阅。
          </p>
        ) : (
          <div className="tt-accounts__list">
            {accounts.map((acct) => {
              const prov = providers.find((p) => p.id === acct.provider);
              const busy = busyId === acct.account_id;
              const usage = acct.last_usage;
              const alerts = accountThresholdAlerts(acct);
              return (
                <div key={acct.account_id} className="tt-accounts__row" data-account-id={acct.account_id}>
                  <div className="tt-accounts__meta">
                    <div className="tt-accounts__title">
                      <strong>{acct.account_id}</strong>
                      <Tag tone={statusTone(acct.status)}>{statusLabel(acct.status)}</Tag>
                      <Tag tone="neutral">{acct.provider}</Tag>
                      <Tag tone="neutral">{acct.auth_mode === 'setup_token' ? 'Setup Token' : 'OAuth PKCE'}</Tag>
                      {alerts.map((alert) => (
                        <Tag key={alert.key} tone={alert.tone}>
                          {alert.label}
                        </Tag>
                      ))}
                      {acct.label && <span className="tt-accounts__label">{acct.label}</span>}
                    </div>
                    <div className="tt-accounts__sub">
                      <span className="tt-accounts__sub-item">{prov?.displayName ?? acct.provider}</span>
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
                    </div>
                  </div>
                  <div className="tt-accounts__actions">
                    {acct.has_refresh_token && (
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void onRefresh(acct.account_id)}>
                        刷新令牌
                      </Button>
                    )}
                    {(prov?.supportsUsage ?? true) && (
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

      <Dialog
        open={loginOpen}
        onClose={onCloseDialog}
        dismissible={!submitting}
        title="登录订阅账号"
        footer={
          pkceSession ? (
            <>
              <Button variant="ghost" size="md" disabled={submitting} onClick={() => void onCancelPkce()}>
                取消授权
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={submitting || !manualCode.trim()}
                onClick={() => void onCompleteManualCode()}
              >
                {submitting ? '正在校验…' : '提交授权码'}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="md" disabled={submitting} onClick={onCloseDialog}>
                取消
              </Button>
              <Button
                variant="primary"
                size="md"
                disabled={submitting || !accountId.trim() || (effectiveAuthMode === 'token' && !setupToken.trim())}
                onClick={() => void onLoginSubmit()}
              >
                {submitting ? '正在处理…' : effectiveAuthMode === 'token' ? '保存 Setup Token' : '打开浏览器授权'}
              </Button>
            </>
          )
        }
      >
        <div className="tt-accounts__form">
          <Banner tone="warning">{riskWarningText}</Banner>
          {pkceError && <Banner tone="danger">{pkceError}</Banner>}
          {pkceSession ? (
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
                  <Button variant="ghost" size="sm" onClick={() => void onCopyAuthUrl(pkceSession.authorize_url)}>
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
          ) : (
            <>
              <Select
                label="订阅提供商"
                value={providerId}
                options={tier1Providers.map((p) => ({ value: p.id, label: `${p.id} — ${p.displayName}` }))}
                onChange={(e) => onSelectProvider(e.target.value)}
              />
              <TextField
                label="账号 ID"
                mono
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                help="仅允许小写字母、数字及 . _ -"
              />
              <TextField
                label="备注名称（可选）"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="例如：主力 Pro 账号"
              />
              {supportsSetupToken && (
                <Select
                  label="认证方式"
                  value={authMode}
                  options={[
                    { value: 'pkce', label: 'OAuth 浏览器登录（PKCE）' },
                    { value: 'token', label: '粘贴 Setup Token' },
                  ]}
                  onChange={(e) => setAuthMode(e.target.value === 'token' ? 'token' : 'pkce')}
                />
              )}
              {effectiveAuthMode === 'token' && (
                <TextField
                  label="Setup Token"
                  type="password"
                  mono
                  value={setupToken}
                  onChange={(e) => setSetupToken(e.target.value)}
                  help="仅写入本地加密存储，不会回显或写入仓库配置"
                />
              )}
            </>
          )}
        </div>
      </Dialog>
    </section>
  );
}
