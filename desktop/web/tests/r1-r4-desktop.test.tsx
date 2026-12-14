import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { AccountProviderDescriptor, AccountSummary } from '../src/api';

const hoisted = vi.hoisted(() => ({
  spies: {} as Record<string, ReturnType<typeof vi.fn>>,
  overrides: {} as Record<string, (...args: unknown[]) => unknown>,
}));

vi.mock('../src/api', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...actual };
  for (const [name, fn] of Object.entries(actual)) {
    if (typeof fn === 'function') {
      const spy = vi.fn((...args: unknown[]) =>
        hoisted.overrides[name] ? hoisted.overrides[name](...args) : (fn as (...a: unknown[]) => unknown)(...args),
      );
      hoisted.spies[name] = spy;
      out[name] = spy;
    }
  }
  return out;
});

const { default: App } = await import('../src/App');
const { default: SecretsPage } = await import('../src/pages/SecretsPage');
const { default: RolesPage } = await import('../src/pages/RolesPage');
const { default: HubStatusPage } = await import('../src/pages/HubStatusPage');
const { NewProfileAction } = await import('../src/writes/ProfileForm');
const { IntegratePreviewAction } = await import('../src/writes/IntegratePreviewAction');
const { resetIntegrateStoreForTests } = await import('../src/jobs/integrateStore');
const { setLiveClientForTests } = await import('../src/live/mode');
const shellCtx = await import('../src/shellpages/shellContext');

async function settle() {
  await act(async () => {
    for (let i = 0; i < 16; i += 1) await Promise.resolve();
  });
}

function textOf(el: Element | null): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}

function findButton(root: ParentNode, label: string): HTMLButtonElement {
  const hit = (Array.from(root.querySelectorAll('button')) as HTMLButtonElement[]).find((b) => textOf(b) === label);
  expect(hit, `找不到按钮「${label}」`).toBeTruthy();
  return hit!;
}

function controlByLabel(root: ParentNode, labelText: string): HTMLInputElement | HTMLSelectElement {
  const label = (Array.from(root.querySelectorAll('label')) as HTMLLabelElement[]).find((l) => textOf(l) === labelText);
  expect(label, `找不到 label「${labelText}」`).toBeTruthy();
  const forId = label!.getAttribute('for');
  const ctrl = (Array.from(root.querySelectorAll('input, select')) as Array<HTMLInputElement | HTMLSelectElement>).find(
    (el) => el.id === forId,
  );
  expect(ctrl, `找不到控件「${labelText}」`).toBeTruthy();
  return ctrl!;
}

beforeEach(() => {
  window.location.hash = '';
  setLiveClientForTests(undefined);
  resetIntegrateStoreForTests();
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
  Object.values(hoisted.spies).forEach((s) => s.mockClear());
});

afterEach(() => {
  cleanup();
  shellCtx.resetShellStubs();
  setLiveClientForTests(undefined);
  resetIntegrateStoreForTests();
  delete (window as unknown as { themisHost?: unknown }).themisHost;
  window.location.hash = '';
  vi.useRealTimers();
});

describe('M5 Acceptance: Desktop Web R1-R4 Flows & IT-02/IT-07/IT-08', () => {
  it('FirstRunView lets user enter Global Mode in both first-launch and exited (crash) states -> startService("__global__")', async () => {
    for (const scenario of ['first-launch', 'crash']) {
      cleanup();
      shellCtx.resetShellStubs();
      window.location.hash = `#/first-run?shell=${scenario}`;
      let grabbedShell: { startService: (repo: string) => Promise<unknown> } | null = null;
      function Grab() {
        grabbedShell = shellCtx.useThemisShell(scenario);
        return null;
      }
      render(<Grab />).unmount();
      const startSpy = vi.spyOn(grabbedShell!, 'startService');

      render(<App />);
      await settle();

      const globalBtn = findButton(document, '不绑定仓库，先配置账号与模型');
      fireEvent.click(globalBtn);
      await settle();
      expect(startSpy, scenario).toHaveBeenCalledWith('__global__');
    }
  });

  it('Global Mode App renders Global Banner, triggers hostAddRepo() on "绑定仓库并应用当前配置", and guards Tasks/Hub safely', async () => {
    const addRepoSpy = vi.fn(async () => ({ ok: true, id: 'repo-1' }));
    (window as unknown as { themisHost?: unknown }).themisHost = {
      addRepo: addRepoSpy,
      listRepos: vi.fn(async () => ({ ok: true, repos: [] })),
      switchRepo: vi.fn(async () => ({ ok: true })),
    };

    window.location.hash = '#/roles?global=1&mock=data';
    render(<App />);
    await settle();

    const banner = document.querySelector('.tt-global-banner');
    expect(banner).not.toBeNull();
    expect(textOf(banner)).toContain('全局配置模式（未绑定仓库）');

    const bindBtn = findButton(banner!, '绑定仓库并应用当前配置');
    fireEvent.click(bindBtn);
    await settle();
    expect(addRepoSpy).toHaveBeenCalledTimes(1);

    // Navigating to #/tasks & #/hub in Global Mode shows repo-binding prompt instead of crashing
    window.location.hash = '#/tasks?global=1&mock=data';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await settle();
    expect(textOf(document.body)).toContain('当前处于全局配置模式');
    expect(findButton(document, '绑定仓库并应用当前配置')).toBeTruthy();

    window.location.hash = '#/hub?global=1&mock=data';
    fireEvent(window, new HashChangeEvent('hashchange'));
    await settle();
    expect(textOf(document.body)).toContain('当前处于全局配置模式');
  });

  it('SecretsPage / AccountsSection supports non-blocking 2-phase PKCE, OAuth risk warning, setup_token, threshold alerts, periodic refresh, and Tier 2 filtering', async () => {
    const openExternalSpy = vi.fn(async () => ({ ok: true }));
    (window as unknown as { themisHost?: unknown }).themisHost = {
      openExternal: openExternalSpy,
    };

    const providers: AccountProviderDescriptor[] = [
      {
        id: 'claude-sub',
        displayName: 'Claude Subscription',
        category: 'subscription',
        authModes: ['oauth_pkce', 'setup_token'],
        defaultModels: ['claude-sonnet-4-20250514'],
        supportsUsage: true,
        tier1Implemented: true,
        riskTier: 'subscription_oauth',
        oauthRiskWarning: '风险提示：订阅 OAuth 可能受服务商风控策略限制',
      },
      {
        id: 'codex-sub',
        displayName: 'ChatGPT / Codex Subscription',
        category: 'subscription',
        authModes: ['oauth_pkce'],
        defaultModels: ['gpt-5-codex'],
        supportsUsage: true,
        tier1Implemented: true,
        riskTier: 'subscription_oauth',
        oauthRiskWarning: '风险提示：Codex 订阅 OAuth 仅限本人使用',
      },
      {
        id: 'gemini-oauth',
        displayName: 'Gemini Code Assist (Tier 2 Extensible)',
        category: 'subscription',
        authModes: ['oauth_pkce'],
        defaultModels: ['gemini-2.5-pro'],
        supportsUsage: false,
        tier1Implemented: false,
      },
    ];

    const soonIso = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    let store: AccountSummary[] = [
      {
        account_id: 'expiring-acct',
        provider: 'claude-sub',
        auth_mode: 'oauth_pkce',
        status: 'expiring' as AccountSummary['status'],
        has_secret: true,
        has_refresh_token: true,
        plan_tier: 'pro',
        expires_at: soonIso,
        last_usage: {
          checked_at: '2026-12-14T10:00:00Z',
          status: 'ok',
          window_5h_remaining_pct: 15,
          window_7d_remaining_pct: 8,
        },
      },
    ];
    hoisted.overrides['listSecrets'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { secrets: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['listAccountProviders'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { providers, stub_enabled: true },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock/home', accounts: [...store] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['loginAccount'] = async (raw: unknown) => {
      const args = raw as { provider: string; account_id: string; mode?: string };
      const next: AccountSummary = {
        account_id: args.account_id,
        provider: args.provider,
        auth_mode: args.mode === 'token' ? 'setup_token' : 'oauth_pkce',
        status: 'active',
        has_secret: true,
        has_refresh_token: args.mode !== 'token',
        plan_tier: 'max',
      };
      store = [...store.filter((a) => a.account_id !== args.account_id), next];
      return { status: 200, body: { ok: true, exit_code: 0, data: { account: next }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['startPkceLogin'] = async (raw: unknown) => {
      const args = raw as { provider: string; account_id: string };
      return {
        status: 200,
        body: {
          ok: true,
          exit_code: 0,
          data: {
            session_id: 'pkce-session-1',
            authorize_url: 'https://auth.example.test/authorize?state=s1',
            redirect_uri: 'http://127.0.0.1:54545/callback',
            provider: args.provider,
            account_id: args.account_id,
            state: 'pending',
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 1,
        },
      };
    };
    hoisted.overrides['getPkceLoginStatus'] = async () => ({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          session_id: 'pkce-session-1',
          state: 'pending',
          authorize_url: 'https://auth.example.test/authorize?state=s1',
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 1,
      },
    });
    hoisted.overrides['completePkceLogin'] = async (_sid: unknown, _code: unknown) => {
      const next: AccountSummary = {
        account_id: 'codex-sub-default',
        provider: 'codex-sub',
        auth_mode: 'oauth_pkce',
        status: 'active',
        has_secret: true,
        has_refresh_token: true,
        plan_tier: 'plus',
      };
      store = [...store.filter((a) => a.account_id !== next.account_id), next];
      return {
        status: 200,
        body: {
          ok: true,
          exit_code: 0,
          data: {
            session_id: 'pkce-session-1',
            state: 'completed',
            authorize_url: 'https://auth.example.test/authorize?state=s1',
            account: next,
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 1,
        },
      };
    };
    hoisted.overrides['cancelPkceLogin'] = async () => ({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          session_id: 'pkce-session-1',
          state: 'cancelled',
          authorize_url: 'https://auth.example.test/authorize?state=s1',
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 1,
      },
    });
    hoisted.overrides['refreshAccountUsage'] = async (rawId: unknown) => {
      const id = String(rawId);
      store = store.map((a) =>
        a.account_id === id
          ? {
              ...a,
              last_usage: { checked_at: '2026-12-14T10:00:00Z', status: 'ok', window_5h_remaining_pct: 93, window_7d_remaining_pct: 81 },
            }
          : a,
      );
      return { status: 200, body: { ok: true, exit_code: 0, data: { account: store.find((a) => a.account_id === id) }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['refreshAccount'] = async (rawId: unknown) => {
      const id = String(rawId);
      return { status: 200, body: { ok: true, exit_code: 0, data: { account: store.find((a) => a.account_id === id) }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['logoutAccount'] = async (rawId: unknown) => {
      const id = String(rawId);
      store = store.filter((a) => a.account_id !== id);
      return { status: 200, body: { ok: true, exit_code: 0, data: { account_id: id, removed_record: true, removed_secret: true }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };

    render(<SecretsPage />);
    await settle();

    // Expiring account renders "即将过期" + IT-07 threshold warning tags (>=80% utilization & <24h expiry)
    const expiringRow = document.querySelector('[data-account-id="expiring-acct"]') as HTMLElement;
    expect(expiringRow).not.toBeNull();
    expect(textOf(expiringRow)).toContain('即将过期');
    expect(textOf(expiringRow)).toContain('5h 配额告警（已用 85%）');
    expect(textOf(expiringRow)).toContain('7d 配额告警（已用 92%）');
    expect(textOf(expiringRow)).toContain('令牌 24h 内过期');

    // Tier 2 extensible catalog section expands and lists non-Tier-1 providers
    fireEvent.click(findButton(document, '后续可扩展类型（1）'));
    await settle();
    const tier2List = document.querySelector('.tt-accounts__tier2-list') as HTMLElement;
    expect(tier2List).not.toBeNull();
    expect(textOf(tier2List)).toContain('gemini-oauth');
    expect(textOf(tier2List)).toContain('后续接入');

    // Open login dialog & verify OAuth risk warning banner
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(textOf(dialog)).toContain('风险提示：订阅 OAuth 可能受服务商风控策略限制');

    // Tier 1 providers present; Tier 2 excluded
    const provSelect = controlByLabel(dialog, '订阅提供商') as HTMLSelectElement;
    expect(Array.from(provSelect.options).map((o) => o.value)).toEqual(['claude-sub', 'codex-sub']);

    // Login claude-sub via Setup Token
    fireEvent.change(controlByLabel(dialog, '认证方式'), { target: { value: 'token' } });
    fireEvent.change(controlByLabel(dialog, 'Setup Token'), { target: { value: 'sk-ant-oat01-desktop-setup-token-1234567890' } });
    fireEvent.click(findButton(dialog, '保存 Setup Token'));
    await settle();
    expect(hoisted.spies['loginAccount']).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'claude-sub', account_id: 'claude-sub-default', mode: 'token' }),
    );
    expect(textOf(document.body)).toContain('claude-sub-default');

    // Login codex-sub via non-blocking 2-phase PKCE (start -> openExternal + cancel -> start again -> paste manual code -> complete)
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dialog2 = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.change(controlByLabel(dialog2, '订阅提供商'), { target: { value: 'codex-sub' } });
    expect(textOf(dialog2)).toContain('风险提示：Codex 订阅 OAuth 仅限本人使用');
    fireEvent.click(findButton(dialog2, '打开浏览器授权'));
    await settle();
    expect(hoisted.spies['startPkceLogin']).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'codex-sub', account_id: 'codex-sub-default' }),
    );
    expect(openExternalSpy).toHaveBeenCalledWith('https://auth.example.test/authorize?state=s1');
    expect(textOf(dialog2)).toContain('https://auth.example.test/authorize?state=s1');
    expect(findButton(dialog2, '在浏览器中打开')).toBeTruthy();

    // Cancel and restart to verify cancelPkceLogin
    fireEvent.click(findButton(dialog2, '取消授权'));
    await settle();
    expect(hoisted.spies['cancelPkceLogin']).toHaveBeenCalledWith('pkce-session-1');

    fireEvent.click(findButton(dialog2, '打开浏览器授权'));
    await settle();
    fireEvent.change(controlByLabel(dialog2, '粘贴回调链接或授权码'), {
      target: { value: 'http://127.0.0.1:54545/callback?code=manual-auth-code&state=s1' },
    });
    fireEvent.click(findButton(dialog2, '提交授权码'));
    await settle();
    expect(hoisted.spies['completePkceLogin']).toHaveBeenCalledWith(
      'pkce-session-1',
      'http://127.0.0.1:54545/callback?code=manual-auth-code&state=s1',
    );
    expect(textOf(document.body)).toContain('codex-sub-default');

    // Trigger usage + refresh + logout on codex-sub-default row
    const codexRow = document.querySelector('[data-account-id="codex-sub-default"]') as HTMLElement;
    fireEvent.click(findButton(codexRow, '查询用量'));
    await settle();
    expect(textOf(codexRow)).toContain('5h 剩 93%');
    expect(textOf(codexRow)).toContain('7d 剩 81%');

    fireEvent.click(findButton(codexRow, '刷新令牌'));
    await settle();
    expect(hoisted.spies['refreshAccount']).toHaveBeenCalledWith('codex-sub-default');

    fireEvent.click(findButton(codexRow, '注销'));
    await settle();
    expect(document.querySelector('[data-account-id="codex-sub-default"]')).toBeNull();
  });

  it('AccountsSection runs periodic quota refresh every 5 min in live mode and cleans up on unmount', async () => {
    vi.useFakeTimers();
    setLiveClientForTests({
      get: async () => ({ ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 }),
      post: async () => ({ status: 200, body: { ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 } }),
      getRaw: async () => ({ status: 200, body: {} }),
      postRaw: async () => ({ status: 200, body: {} }),
    });
    hoisted.overrides['listSecrets'] = async () => ({
      ok: true, exit_code: 0, data: { secrets: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['listAccountProviders'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        providers: [
          { id: 'claude-sub', displayName: 'Claude', category: 'subscription', authModes: ['oauth_pkce'], defaultModels: [], supportsUsage: true, tier1Implemented: true },
        ],
        stub_enabled: false,
      },
      output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        accounts: [
          { account_id: 'live-acct', provider: 'claude-sub', auth_mode: 'oauth_pkce', status: 'active', has_secret: true, has_refresh_token: true },
        ],
      },
      output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['refreshAccountUsage'] = async () => ({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          account: {
            account_id: 'live-acct',
            provider: 'claude-sub',
            auth_mode: 'oauth_pkce',
            status: 'active',
            has_secret: true,
            has_refresh_token: true,
            last_usage: { checked_at: '2026-12-14T10:05:00Z', status: 'ok', window_5h_remaining_pct: 12, window_7d_remaining_pct: 50 },
          },
        },
        output: [], messages: [], command: [], elapsed_ms: 1,
      },
    });

    const out = render(<SecretsPage />);
    await settle();
    expect(hoisted.spies['refreshAccountUsage']).toHaveBeenCalledTimes(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    });
    await settle();
    expect(hoisted.spies['refreshAccountUsage']).toHaveBeenCalledTimes(1);
    expect(hoisted.spies['refreshAccountUsage']).toHaveBeenCalledWith('live-acct');
    expect(textOf(document.body)).toContain('5h 配额告警（已用 88%）');

    out.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    });
    expect(hoisted.spies['refreshAccountUsage']).toHaveBeenCalledTimes(1);
  });

  it('ProfileForm passes selected account directly inside profile.add through useWriteFlow + WriteConfirmDialog (no bindProfileAccount bypass)', async () => {
    vi.useFakeTimers();
    let addedProfile = false;
    hoisted.overrides['getRuntimes'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { runtimes: [{ id: 'quizs-rt', adapter: 'quizs', command: ['quizs'] }] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getQuizsProviders'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { providers: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        profiles: addedProfile
          ? [
              {
                id: 'my-sub',
                runtime: 'quizs-rt',
                adapter: 'quizs',
                provider: 'claude-sub',
                model: 'claude-sonnet-4-20250514',
                options: { thinking: 'high' },
                credential_env: [],
                account: 'acct-claude',
              },
            ]
          : [],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        accounts: [
          { account_id: 'acct-claude', provider: 'claude-sub', auth_mode: 'oauth_pkce', status: 'active', has_secret: true, has_refresh_token: true },
        ],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['preview'] = async () => ({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          confirmation: 'confirm-prof-1',
          command: ['config', 'profile', 'add', 'my-sub', '--account=acct-claude'],
          warnings: [],
          binding_changes: [],
          hub_changes: [],
          running_turns: [],
          running_attempts: [],
          notes: [],
          needs_yes: false,
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 1,
      },
    });
    hoisted.overrides['addProfile'] = async () => {
      addedProfile = true;
      return {
        status: 200,
        body: { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 1 },
      };
    };

    const reload = vi.fn(async () => {});
    render(<NewProfileAction reload={reload} />);
    fireEvent.click(findButton(document, '新建 profile'));
    await settle();

    const formDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    const acctSelect = controlByLabel(formDlg, '订阅账号（可选）') as HTMLSelectElement;
    expect(Array.from(acctSelect.options).map((o) => o.value)).toEqual(['', 'acct-claude']);

    fireEvent.change(controlByLabel(formDlg, 'ID'), { target: { value: 'my-sub' } });
    fireEvent.change(controlByLabel(formDlg, '模型'), { target: { value: 'claude-sub/claude-sonnet-4-20250514' } });
    fireEvent.change(acctSelect, { target: { value: 'acct-claude' } });

    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    await settle();

    fireEvent.click(findButton(formDlg, '确认…'));
    await settle();

    const confirmDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(confirmDlg).not.toBeNull();
    fireEvent.click(findButton(confirmDlg, '确认…'));
    await settle();

    expect(hoisted.spies['addProfile']).toHaveBeenCalledWith(
      expect.objectContaining({ profile: 'my-sub', account: 'acct-claude' }),
      'confirm-prof-1',
    );
    expect(hoisted.spies['bindProfileAccount']).not.toHaveBeenCalled();
  });

  it('RolesPage drives "一键全部复用" (role.apply_all) and RoleMatcherModal (role.match) through two-step WriteConfirmDialog', async () => {
    render(<RolesPage />);
    await settle();

    // 1. 一键全部复用 -> WriteConfirmDialog -> applyAllRoles with confirmation
    fireEvent.click(findButton(document, '一键全部复用'));
    await settle();
    const applyAllDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(applyAllDlg)).toContain('一键复用单个模型到全部角色');
    fireEvent.click(findButton(applyAllDlg, '确认全部复用'));
    await settle();

    const applyAllConfirmDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(applyAllConfirmDlg).not.toBeNull();
    expect(textOf(applyAllConfirmDlg.querySelector('.tt-dialog__title'))).toContain('将所有岗位统一绑定到');
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalledTimes(0);
    fireEvent.click(findButton(applyAllConfirmDlg, '确认…'));
    await settle();
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalledTimes(1);
    expect(typeof hoisted.spies['applyAllRoles'].mock.calls[0]?.[1]).toBe('string');

    // 2. RoleMatcherModal 8-question wizard -> WriteConfirmDialog -> applyMatch with confirmation
    fireEvent.click(findButton(document, '自动匹配模型'));
    await settle();
    const matcherDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(matcherDlg)).toContain('自动匹配角色模型（8 题评估）');
    expect(textOf(matcherDlg)).toContain('Q1');
    expect(textOf(matcherDlg)).toContain('Q8');

    fireEvent.click(findButton(matcherDlg, '生成推荐预览'));
    await settle();
    expect(hoisted.spies['recommendMatch']).toHaveBeenCalledTimes(1);
    expect(textOf(matcherDlg)).toContain('推荐匹配清单');

    fireEvent.click(findButton(matcherDlg, '一键应用匹配结果'));
    await settle();
    const matchConfirmDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(matchConfirmDlg).not.toBeNull();
    expect(textOf(matchConfirmDlg.querySelector('.tt-dialog__title'))).toBe('应用角色智能匹配？');
    expect(hoisted.spies['applyMatch']).toHaveBeenCalledTimes(0);
    fireEvent.click(findButton(matchConfirmDlg, '确认…'));
    await settle();
    expect(hoisted.spies['applyMatch']).toHaveBeenCalledTimes(1);
    expect(typeof hoisted.spies['applyMatch'].mock.calls[0]?.[1]).toBe('string');
  });

  it('HubStatusPage supports "新建主任务…" modal and "启动 Hub 调度" job control + cancel (IT-08)', async () => {
    render(<HubStatusPage />);
    await settle();

    // 1. 新建主任务…
    fireEvent.click(findButton(document, '新建主任务…'));
    await settle();
    const taskDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(taskDlg.querySelector('.tt-dialog__title'))).toBe('新建主任务');
    fireEvent.change(controlByLabel(taskDlg, '任务编号'), { target: { value: 'T199' } });
    fireEvent.change(controlByLabel(taskDlg, '任务标识（slug）'), { target: { value: 'it08-test' } });
    fireEvent.change(controlByLabel(taskDlg, '任务标题'), { target: { value: 'IT-08 工作台任务' } });
    const briefArea = taskDlg.querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(briefArea, { target: { value: '# Brief\n验收标准' } });
    fireEvent.click(findButton(taskDlg, '创建主任务'));
    await settle();
    expect(hoisted.spies['createHubTask']).toHaveBeenCalledWith(
      expect.objectContaining({
        task: 'T199',
        slug: 'it08-test',
        title: 'IT-08 工作台任务',
        brief: '# Brief\n验收标准',
      }),
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // 2. 启动 Hub 调度 + 取消调度
    fireEvent.click(findButton(document, '启动 Hub 调度'));
    await settle();
    expect(hoisted.spies['startHubRun']).toHaveBeenCalledTimes(1);
    expect(textOf(document.body)).toContain('调度运行中');
    fireEvent.click(findButton(document, '取消调度'));
    await settle();
    expect(hoisted.spies['cancelJob']).toHaveBeenCalledTimes(1);
    expect(textOf(document.body)).toContain('调度已取消');
  });

  it('IntegratePreviewAction opens secondary "确认集成落地" confirmation dialog when preview passes and executes startIntegrate (IT-08)', async () => {
    vi.useFakeTimers();
    const sha = 'a'.repeat(40);
    hoisted.overrides['startIntegratePreviewJob'] = async () => ({
      status: 201,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          id: 'prev-ok-1',
          kind: 'integrate-preview',
          state: 'succeeded',
          reason: null,
          created_ms: 1,
          started_ms: 2,
          finished_ms: 3,
          envelope: {
            ok: true,
            exit_code: 0,
            data: {
              schema_version: 'integration-preview.v1',
              attempt: 'demo-task/attempt-001',
              run_dir: '.agent/runs/demo-task/attempt-001',
              contract: '.agent/plans/demo-task.v1.md',
              target: 'main',
              base: sha,
              head: sha,
              merge_base: sha,
              landing: 'ff',
              candidate_tree: sha,
              merged_tree: sha,
              conflicts: [],
              checks_reused: null,
              checks: [],
              modified_by_checks: [],
              unexpected_files_by_checks: [],
              ok: true,
              reasons: [],
              record: 'r',
            },
            output: [],
            messages: [],
            command: [],
            elapsed_ms: 1,
          },
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 1,
      },
    });

    render(<IntegratePreviewAction task="demo-task" attempt="attempt-001" />);
    fireEvent.click(findButton(document, '集成预演…'));
    await settle();
    fireEvent.click(findButton(document.querySelector('[role="dialog"]')!, '确认'));
    await settle();
    expect(textOf(document.body)).toContain('能落地');

    fireEvent.click(findButton(document.querySelector('[role="dialog"]')!, '正式集成落地…'));
    await settle();
    const formalDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(formalDlg.querySelector('.tt-dialog__title'))).toBe('确认集成落地');
    const confirmBtn = findButton(formalDlg, '确认集成落地');
    expect(confirmBtn.disabled).toBe(true);

    const checkboxes = Array.from(formalDlg.querySelectorAll('[role="checkbox"]')) as HTMLElement[];
    expect(checkboxes.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(checkboxes[checkboxes.length - 1]!);
    await settle();
    expect(confirmBtn.disabled).toBe(false);

    fireEvent.click(confirmBtn);
    await settle();
    expect(hoisted.spies['startIntegrate']).toHaveBeenCalledWith('demo-task', 'attempt-001', {
      confirm_target: 'demo-task/attempt-001',
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    await settle();
    expect(textOf(formalDlg)).toContain('已集成落地');
  });
});
