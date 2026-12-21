import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

      const globalBtn = findButton(document, '暂不选择仓库，先配置账号与模型');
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
    expect(textOf(banner)).toContain('当前为全局配置模式（暂未选择项目仓库）');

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

  it('SecretsPage / AccountsSection supports non-blocking 2-phase PKCE, OAuth risk warning, setup_token, threshold alerts, and all implemented providers without stale Tier 2 gate', async () => {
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
        riskTier: 'subscription_oauth_unofficial',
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
        riskTier: 'subscription_oauth_unofficial',
        oauthRiskWarning: '风险提示：Codex 订阅 OAuth 仅限本人使用',
      },
      {
        id: 'gemini-oauth',
        displayName: 'Gemini Code Assist / Google OAuth',
        category: 'subscription',
        authModes: ['oauth_pkce', 'device_code', 'setup_token'],
        defaultModels: ['gemini-2.5-pro'],
        supportsUsage: true,
        tier1Implemented: true,
        riskTier: 'subscription_oauth_unofficial',
        oauthRiskWarning: '风险提示：订阅 OAuth 可能受服务商风控策略限制',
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

    // Count tag shows implemented providers and stale "后续接入" section does not appear
    expect(textOf(document.body)).toContain('账号与凭据管理（订阅 OAuth / API Key）');
    expect(textOf(document.body)).toContain('已支持 3 家提供方');
    expect(textOf(document.body)).not.toContain('后续接入');

    // Collapsible catalog lists all implemented providers
    fireEvent.click(findButton(document, '已支持提供方一览（3）'));
    await settle();
    const catalogList = document.querySelector('.tt-accounts__tier2-list') as HTMLElement;
    expect(catalogList).not.toBeNull();
    expect(textOf(catalogList)).toContain('gemini-oauth');
    expect(textOf(catalogList)).not.toContain('后续接入');

    // Open login dialog & verify OAuth risk warning banner
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(textOf(dialog)).toContain('风险提示：订阅 OAuth 可能受服务商风控策略限制');

    // All implemented providers are directly selectable
    const provSelect = controlByLabel(dialog, '服务提供商') as HTMLSelectElement;
    expect(Array.from(provSelect.options).map((o) => o.value)).toEqual(['claude-sub', 'codex-sub', 'gemini-oauth']);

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
    fireEvent.change(controlByLabel(dialog2, '服务提供商'), { target: { value: 'codex-sub' } });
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

    fireEvent.click(findButton(codexRow, '删除'));
    await settle();
    const deleteDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(deleteDlg).not.toBeNull();
    expect(textOf(deleteDlg)).toContain('删除凭据 codex-sub-default？');
    fireEvent.click(findButton(deleteDlg, '确认删除'));
    await settle();
    expect(hoisted.spies['logoutAccount']).toHaveBeenCalledWith('codex-sub-default');
    expect(document.querySelector('[data-account-id="codex-sub-default"]')).toBeNull();
  });

  it('AccountsSection enables all 14 providers with API Key flow (openai-api / deepseek-api) and Device Code flow (copilot-oauth / qwen-oauth)', async () => {
    vi.useFakeTimers();
    const openExternalSpy = vi.fn(async () => ({ ok: true }));
    (window as unknown as { themisHost?: unknown }).themisHost = {
      openExternal: openExternalSpy,
    };

    let store: AccountSummary[] = [];
    let devicePollDone = false;
    hoisted.overrides['listSecrets'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { secrets: [] },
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
      const args = raw as { provider: string; account_id: string; mode?: string; label?: string };
      const next: AccountSummary = {
        account_id: args.account_id,
        provider: args.provider,
        auth_mode: args.mode === 'api_key' ? 'api_key' : args.mode === 'token' ? 'setup_token' : 'oauth_pkce',
        status: 'active',
        label: args.label ?? null,
        has_secret: true,
        has_refresh_token: false,
        expires_at: null,
      };
      store = [...store.filter((a) => a.account_id !== args.account_id), next];
      return { status: 200, body: { ok: true, exit_code: 0, data: { account: next }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['getPkceLoginStatus'] = async (sid: unknown) => {
      const sessionId = String(sid);
      if (devicePollDone) {
        const next: AccountSummary = {
          account_id: 'copilot-oauth-default',
          provider: 'copilot-oauth',
          auth_mode: 'device_code',
          status: 'active',
          has_secret: true,
          has_refresh_token: true,
        };
        store = [...store.filter((a) => a.account_id !== next.account_id), next];
        return {
          status: 200,
          body: {
            ok: true,
            exit_code: 0,
            data: {
              session_id: sessionId,
              state: 'completed',
              authorize_url: 'https://oauth.example.test/device?provider=copilot-oauth&user_code=MOCK-4821',
              flow: 'device_code',
              user_code: 'MOCK-4821',
              verification_uri: 'https://oauth.example.test/device?provider=copilot-oauth',
              account: next,
            },
            output: [],
            messages: [],
            command: [],
            elapsed_ms: 1,
          },
        };
      }
      return {
        status: 200,
        body: {
          ok: true,
          exit_code: 0,
          data: {
            session_id: sessionId,
            state: 'pending',
            authorize_url: 'https://oauth.example.test/device?provider=copilot-oauth&user_code=MOCK-4821',
            flow: 'device_code',
            user_code: 'MOCK-4821',
            verification_uri: 'https://oauth.example.test/device?provider=copilot-oauth',
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 1,
        },
      };
    };

    render(<SecretsPage />);
    await settle();

    // Default MOCK_PROVIDERS enables all 15 providers (incl. custom-api) with no "后续接入" section
    expect(textOf(document.body)).toContain('已支持 15 家提供方');
    expect(textOf(document.body)).not.toContain('后续接入');

    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog.querySelector('[data-wizard-step="1"]')).not.toBeNull();
    fireEvent.click(findButton(dialog, '手动自定义供应商 →'));
    expect(dialog.querySelector('[data-wizard-step="2"]')).not.toBeNull();
    const adv1 = dialog.querySelector('details.tt-accounts__advanced') as HTMLDetailsElement;
    expect(adv1).not.toBeNull();
    expect(adv1.open).toBe(true);
    const provSelect = controlByLabel(dialog, '服务提供商') as HTMLSelectElement;
    expect(Array.from(provSelect.options).map((o) => o.value)).toEqual([
      'claude-sub',
      'codex-sub',
      'gemini-oauth',
      'copilot-oauth',
      'openai-api',
      'anthropic-api',
      'deepseek-api',
      'stepfun-api',
      'minimax-api',
      'glm-api',
      'qwen-oauth',
      'cursor-sub',
      'windsurf-sub',
      'antigravity-oauth',
      'custom-api',
    ]);

    // 1. Official API Key login flow (openai-api) hides OAuth risk warning & saves with API Key tag
    fireEvent.change(provSelect, { target: { value: 'openai-api' } });
    expect(textOf(dialog)).toContain('密钥仅保存在本机加密保险库');
    expect(textOf(dialog)).not.toContain('风控策略');
    const apiKeyInput = controlByLabel(dialog, 'API Key') as HTMLInputElement;
    expect(apiKeyInput.type).toBe('password');
    fireEvent.change(apiKeyInput, { target: { value: 'sk-openai-live-test-key-9876543210' } });
    fireEvent.click(findButton(dialog, '保存 API Key'));
    await settle();

    expect(hoisted.spies['loginAccount']).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'openai-api',
        account_id: 'openai-api-default',
        mode: 'api_key',
        token: 'sk-openai-live-test-key-9876543210',
      }),
    );
    const openaiRow = document.querySelector('[data-account-id="openai-api-default"]') as HTMLElement;
    expect(openaiRow).not.toBeNull();
    expect(textOf(openaiRow)).toContain('API Key');
    expect(textOf(openaiRow)).not.toContain('查询用量');
    expect(textOf(openaiRow)).not.toContain('刷新令牌');

    // Also verify deepseek-api uses the same official API Key flow (Step 1 preset -> Step 2 key)
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dsDialog = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(dsDialog.querySelector('[data-preset-id="deepseek-api"]') as HTMLButtonElement);
    expect(dsDialog.querySelector('[data-wizard-step="2"]')).not.toBeNull();
    expect(textOf(dsDialog)).toContain('密钥仅保存在本机加密保险库');
    fireEvent.change(controlByLabel(dsDialog, 'API Key'), { target: { value: 'sk-deepseek-test-key-123456' } });
    fireEvent.click(findButton(dsDialog, '保存 API Key'));
    await settle();
    const dsRow = document.querySelector('[data-account-id="deepseek-api-default"]') as HTMLElement;
    expect(dsRow).not.toBeNull();
    expect(textOf(dsRow)).toContain('API Key');

    // 2. Device Code flow for copilot-oauth (defaults to device_code)
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const devDialog = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(findButton(devDialog, '手动自定义供应商 →'));
    fireEvent.change(controlByLabel(devDialog, '服务提供商'), { target: { value: 'copilot-oauth' } });
    expect(textOf(devDialog)).toContain('风控策略');
    const copilotModeSelect = controlByLabel(devDialog, '认证方式') as HTMLSelectElement;
    expect(copilotModeSelect.value).toBe('device_code');
    fireEvent.click(findButton(devDialog, '获取设备码'));
    await settle();

    expect(hoisted.spies['startPkceLogin']).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'copilot-oauth',
        account_id: 'copilot-oauth-default',
        mode: 'device_code',
      }),
    );
    expect(openExternalSpy).toHaveBeenCalledWith(
      'https://oauth.example.test/device?provider=copilot-oauth&user_code=MOCK-4821',
    );
    expect(textOf(devDialog.querySelector('.tt-accounts__device-code-value'))).toBe('MOCK-4821');
    expect(findButton(devDialog, '复制设备码')).toBeTruthy();
    expect(findButton(devDialog, '在浏览器中打开')).toBeTruthy();
    expect(findButton(devDialog, '复制链接')).toBeTruthy();
    expect(textOf(devDialog)).toContain('https://oauth.example.test/device?provider=copilot-oauth');
    expect(textOf(devDialog)).toContain('正在等待浏览器完成设备授权…');

    // Complete via polling and confirm Device Code tag
    devicePollDone = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    await settle();
    const copilotRow = document.querySelector('[data-account-id="copilot-oauth-default"]') as HTMLElement;
    expect(copilotRow).not.toBeNull();
    expect(textOf(copilotRow)).toContain('Device Code');

    // 3. Device Code flow for qwen-oauth (defaults to pkce, switches to device_code)
    devicePollDone = false;
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const qwenDialog = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(findButton(qwenDialog, '手动自定义供应商 →'));
    fireEvent.change(controlByLabel(qwenDialog, '服务提供商'), { target: { value: 'qwen-oauth' } });
    const qwenModeSelect = controlByLabel(qwenDialog, '认证方式') as HTMLSelectElement;
    expect(qwenModeSelect.value).toBe('pkce');
    fireEvent.change(qwenModeSelect, { target: { value: 'device_code' } });
    fireEvent.click(findButton(qwenDialog, '获取设备码'));
    await settle();
    expect(hoisted.spies['startPkceLogin']).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'qwen-oauth',
        account_id: 'qwen-oauth-default',
        mode: 'device_code',
      }),
    );
    expect(textOf(qwenDialog.querySelector('.tt-accounts__device-code-value'))).toBe('MOCK-4821');
    fireEvent.click(findButton(qwenDialog, '取消授权'));
    await settle();
  });

  it('CC Switch alignment & role-model visibility: hides uncredentialed legacy profiles, manages selectable models without default_model, edits in-place, and displays Role -> Model after configuration', async () => {
    let store: AccountSummary[] = [];
    let configuredProfileBound = false;
    let probeModelsToReturn: string[] = ['anthropic/claude-sonnet-4', 'openai/gpt-5-pro'];
    hoisted.overrides['listSecrets'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { secrets: [] },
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
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        profiles: [
          {
            id: 'quizs-deepseek-high',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'deepseek',
            model: 'deepseek-flash',
            options: { thinking: 'high' },
            credential_env: [],
          },
          ...(configuredProfileBound
            ? [
                {
                  id: 'openrouter-gpt5',
                  runtime: 'quizs',
                  adapter: 'quizs',
                  provider: 'custom-api',
                  model: 'openai/gpt-5-pro',
                  options: { thinking: 'high' },
                  credential_env: [],
                  account: 'openrouter-default',
                },
              ]
            : []),
        ],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        roles: configuredProfileBound
          ? [{ role: 'execution', binding: { mode: 'headless', profile: 'openrouter-gpt5' }, profile: 'openrouter-gpt5' }]
          : [],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getHubRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        posts: configuredProfileBound
          ? [{ post: 'coordinator', profile: 'openrouter-gpt5', source: 'config' }]
          : [{ post: 'coordinator', profile: 'quizs-deepseek-high', source: 'config' }],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getQuizsLive'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { live: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['loginAccount'] = async (raw: unknown) => {
      const args = raw as {
        provider: string;
        account_id: string;
        label?: string;
        base_url?: string;
        api_format?: AccountSummary['api_format'];
        models?: string[] | null;
        notes?: string;
      };
      const next: AccountSummary = {
        account_id: args.account_id,
        provider: args.provider,
        auth_mode: 'api_key',
        status: 'active',
        label: args.label ?? null,
        base_url: args.base_url ?? null,
        api_format: args.api_format ?? null,
        models: args.models ?? null,
        notes: args.notes ?? null,
        has_secret: true,
        has_refresh_token: false,
      };
      store = [...store.filter((a) => a.account_id !== args.account_id), next];
      return { status: 200, body: { ok: true, exit_code: 0, data: { account: next }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['updateAccount'] = async (raw: unknown) => {
      const args = raw as {
        account_id: string;
        label?: string | null;
        base_url?: string | null;
        api_format?: AccountSummary['api_format'];
        models?: string[] | null;
        notes?: string | null;
      };
      store = store.map((a) =>
        a.account_id === args.account_id
          ? {
              ...a,
              label: args.label === undefined ? a.label : args.label,
              base_url: args.base_url === undefined ? a.base_url : args.base_url,
              api_format: args.api_format ?? a.api_format,
              models: args.models === undefined ? a.models : args.models,
              notes: args.notes === undefined ? a.notes : args.notes,
            }
          : a,
      );
      const updated = store.find((a) => a.account_id === args.account_id)!;
      return { status: 200, body: { ok: true, exit_code: 0, data: { account: updated }, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['testAccountConnection'] = async () => ({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          reachable: true,
          auth_ok: true,
          http_status: 200,
          latency_ms: 73,
          endpoint: 'https://openrouter.ai/api/v1/chat/completions',
          models_endpoint: 'https://openrouter.ai/api/v1/models',
          models: [...probeModelsToReturn],
          error: null,
          note: probeModelsToReturn.length > 0 ? `连接正常，已获取 ${probeModelsToReturn.length} 个可用模型` : '未开放 /v1/models',
          checked_at: '2026-12-16T10:00:00Z',
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 73,
      },
    });

    render(<SecretsPage />);
    await settle();

    // 1. Uncredentialed legacy profiles (like quizs-deepseek-high) are NOT shown on Credentials page
    expect(textOf(document.body)).not.toContain('quizs-deepseek-high');
    expect(textOf(document.body)).not.toContain('已有模型与凭据状态');

    // 2. CC Switch preset click (OpenRouter) auto-fills custom-api + base_url WITHOUT a forced default_model field
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
    const orPreset = dlg.querySelector('[data-preset-id="openrouter"]') as HTMLButtonElement;
    expect(orPreset).not.toBeNull();
    fireEvent.click(orPreset);
    const orDetails = dlg.querySelector('details.tt-accounts__advanced') as HTMLDetailsElement;
    expect(orDetails.open).toBe(false);
    fireEvent.click(orDetails.querySelector('summary')!);
    expect((controlByLabel(dlg, '服务提供商') as HTMLSelectElement).value).toBe('custom-api');
    expect((controlByLabel(dlg, 'API 请求地址（Base URL）') as HTMLInputElement).value).toBe('https://openrouter.ai/api/v1');
    expect(textOf(dlg)).not.toContain('默认模型（可选）');

    // 3. Connectivity test fetches models -> populates removable selectable-model chips; user can also add/remove models
    fireEvent.change(controlByLabel(dlg, 'API Key'), { target: { value: 'sk-or-v1-test-key-9876543210' } });
    fireEvent.click(findButton(dlg, '测试连接'));
    await settle();
    expect(hoisted.spies['testAccountConnection']).toHaveBeenCalled();
    expect(textOf(dlg)).toContain('73 ms');
    expect(dlg.querySelector('[data-custom-model="anthropic/claude-sonnet-4"]')).not.toBeNull();
    expect(dlg.querySelector('[data-custom-model="openai/gpt-5-pro"]')).not.toBeNull();

    // Remove one fetched model and manually add another custom model (CC Switch style)
    fireEvent.click(dlg.querySelector('button[aria-label="移除模型 anthropic/claude-sonnet-4"]') as HTMLButtonElement);
    expect(dlg.querySelector('[data-custom-model="anthropic/claude-sonnet-4"]')).toBeNull();
    const customModelInput = controlByLabel(dlg, '新增可选模型（读取不到接口模型时手动添加）') as HTMLInputElement;
    fireEvent.change(customModelInput, { target: { value: 'deepseek/deepseek-r1' } });
    fireEvent.click(findButton(dlg, '新增模型'));
    expect(dlg.querySelector('[data-custom-model="deepseek/deepseek-r1"]')).not.toBeNull();

    fireEvent.click(findButton(dlg, '保存 API Key'));
    await settle();

    expect(hoisted.spies['loginAccount']).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'custom-api',
        account_id: 'openrouter-default',
        base_url: 'https://openrouter.ai/api/v1',
        api_format: 'openai.chat.v1',
        models: ['openai/gpt-5-pro', 'deepseek/deepseek-r1'],
      }),
    );

    // 4. Saved custom relay card shows Base URL & selectable models, and supports Edit (removing a model really removes it)
    const orRow = document.querySelector('[data-account-id="openrouter-default"]') as HTMLElement;
    expect(orRow).not.toBeNull();
    expect(textOf(orRow)).toContain('https://openrouter.ai/api/v1');
    expect(textOf(orRow)).toContain('openai/gpt-5-pro');
    expect(textOf(orRow)).toContain('deepseek/deepseek-r1');

    fireEvent.click(findButton(orRow, '编辑'));
    await settle();
    const editDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(editDlg)).toContain('编辑供应商凭据');
    fireEvent.change(controlByLabel(editDlg, '显示名称（可选）'), { target: { value: '团队 OpenRouter' } });
    fireEvent.click(editDlg.querySelector('button[aria-label="移除模型 deepseek/deepseek-r1"]') as HTMLButtonElement);
    fireEvent.click(findButton(editDlg, '保存修改'));
    await settle();

    expect(hoisted.spies['updateAccount']).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 'openrouter-default',
        label: '团队 OpenRouter',
        models: ['openai/gpt-5-pro'],
      }),
    );
    expect(textOf(document.querySelector('[data-account-id="openrouter-default"]'))).toContain('团队 OpenRouter');

    // 5. When endpoint cannot list models (/v1/models returns []), dialog prompts CC Switch manual model entry & validates input
    probeModelsToReturn = [];
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dlgEmpty = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(dlgEmpty.querySelector('[data-preset-id="custom-openai"]') as HTMLButtonElement);
    fireEvent.change(controlByLabel(dlgEmpty, 'API 请求地址（Base URL）'), { target: { value: 'https://relay.example.test/v1' } });
    fireEvent.change(controlByLabel(dlgEmpty, 'API Key'), { target: { value: 'sk-relay-123456' } });
    fireEvent.click(findButton(dlgEmpty, '测试连接'));
    await settle();
    expect(textOf(dlgEmpty)).toContain('未能从接口自动读取到可用模型列表');
    const customInput2 = controlByLabel(dlgEmpty, '新增可选模型（读取不到接口模型时手动添加）') as HTMLInputElement;
    fireEvent.change(customInput2, { target: { value: 'bad model!' } });
    fireEvent.click(findButton(dlgEmpty, '新增模型'));
    expect(textOf(dlgEmpty)).toContain('模型 ID 格式不正确');
    fireEvent.change(customInput2, { target: { value: 'my-model-a, my-model-b' } });
    fireEvent.click(findButton(dlgEmpty, '新增模型'));
    fireEvent.click(findButton(dlgEmpty, '保存 API Key'));
    await settle();
    expect(hoisted.spies['loginAccount']).toHaveBeenLastCalledWith(
      expect.objectContaining({
        provider: 'custom-api',
        models: ['my-model-a', 'my-model-b'],
      }),
    );

    // 6. Once roles are configured with the credentialed profile, Credentials page displays "Role -> Model"
    configuredProfileBound = true;
    fireEvent.click(findButton(document, '刷新账号'));
    await settle();
    expect(textOf(document.body)).toContain('角色与已配置模型（2 项）');
    const execRow = document.querySelector('[data-role-binding="role:execution"]') as HTMLElement;
    const coordRow = document.querySelector('[data-role-binding="hub:coordinator"]') as HTMLElement;
    expect(textOf(execRow)).toContain('执行');
    expect(textOf(execRow)).toContain('custom-api/openai/gpt-5-pro');
    expect(textOf(coordRow)).toContain('协调人');
    expect(textOf(coordRow)).toContain('custom-api/openai/gpt-5-pro');

    // 7. Regression: Credential cards distinguish preset models vs probed/configured models vs empty custom relay;
    // Card test -> Edit dialog must NOT show contradictory empty-models warning;
    // adding a 2nd account for same provider generates unique account_id; editing official provider keeps base_url null.
    probeModelsToReturn = ['deepseek-chat', 'deepseek-reasoner'];
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dsAdd1 = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(dsAdd1.querySelector('[data-preset-id="deepseek-api"]') as HTMLButtonElement);
    fireEvent.change(controlByLabel(dsAdd1, 'API Key'), { target: { value: 'sk-ds-first-123456' } });
    fireEvent.click(findButton(dsAdd1, '保存 API Key'));
    await settle();

    // Official preset saved with API Key only -> shows preset models hint instead of misleading empty hint
    const dsRowBeforeTest = document.querySelector('[data-account-id="deepseek-api-default"]') as HTMLElement;
    expect(dsRowBeforeTest).not.toBeNull();
    expect(textOf(dsRowBeforeTest)).toContain('可用模型（预设）：');
    expect(textOf(dsRowBeforeTest)).toContain('（点「测试连接」可拉取最新）');
    expect(textOf(dsRowBeforeTest)).not.toContain('可点击「测试连接」读取可用模型，或在「编辑」中手动新增');

    // CN preset (通义千问 / aliyun-bailian, provider=custom-api with known preset base_url) saved with API Key only -> also shows preset models
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const qwenAdd = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(qwenAdd.querySelector('[data-preset-id="aliyun-bailian"]') as HTMLButtonElement);
    fireEvent.change(controlByLabel(qwenAdd, 'API Key'), { target: { value: 'sk-qwen-key-only-123456' } });
    fireEvent.click(findButton(qwenAdd, '保存 API Key'));
    await settle();
    const qwenRow = document.querySelector('[data-account-id="aliyun-bailian-default"]') as HTMLElement;
    expect(qwenRow).not.toBeNull();
    expect(textOf(qwenRow)).toContain('可用模型（预设）：');
    expect(textOf(qwenRow)).toContain('qwen3-coder-plus');
    expect(textOf(qwenRow)).toContain('（点「测试连接」可拉取最新）');
    expect(textOf(qwenRow)).not.toContain('可点击「测试连接」读取可用模型，或在「编辑」中手动新增');

    // Unknown custom relay saved with API Key only (no models) -> shows empty fetch/manual-add prompt
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const unknownAdd = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(unknownAdd.querySelector('[data-preset-id="custom-openai"]') as HTMLButtonElement);
    fireEvent.change(controlByLabel(unknownAdd, 'API 请求地址（Base URL）'), { target: { value: 'https://unknown.relay.test/v1' } });
    fireEvent.change(controlByLabel(unknownAdd, 'API Key'), { target: { value: 'sk-unknown-relay-123456' } });
    fireEvent.click(findButton(unknownAdd, '保存 API Key'));
    await settle();
    const unknownRow = document.querySelector('[data-account-id="custom-openai-2"]') as HTMLElement;
    expect(unknownRow).not.toBeNull();
    expect(textOf(unknownRow)).toContain('可点击「测试连接」读取可用模型，或在「编辑」中手动新增');
    expect(textOf(unknownRow)).not.toContain('可用模型（预设）：');
    expect(textOf(unknownRow)).not.toContain('可选模型：');

    // Search box finds preset-backed credential by its preset model name
    const searchInput = document.querySelector('input[aria-label="筛选已保存凭据"]') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'qwen3-coder-plus' } });
    expect(document.querySelector('[data-account-id="aliyun-bailian-default"]')).not.toBeNull();
    expect(document.querySelector('[data-account-id="custom-openai-2"]')).toBeNull();
    fireEvent.change(searchInput, { target: { value: '' } });

    const dsRow = document.querySelector('[data-account-id="deepseek-api-default"]') as HTMLElement;
    expect(dsRow).not.toBeNull();
    fireEvent.click(findButton(dsRow, '测试连接'));
    await settle();
    // After probing, card transitions from 「可用模型（预设）」 to 「可选模型：...」
    expect(textOf(dsRow)).toContain('可选模型：deepseek-chat、deepseek-reasoner');
    expect(textOf(dsRow)).not.toContain('可用模型（预设）：');
    fireEvent.click(findButton(dsRow, '编辑'));
    await settle();
    const dsEditDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(dsEditDlg)).toContain('读取到 2 个可用模型');
    expect(textOf(dsEditDlg)).not.toContain('未能从接口自动读取到可用模型列表');
    fireEvent.change(controlByLabel(dsEditDlg, '显示名称（可选）'), { target: { value: '我的 DeepSeek' } });
    // Remove deepseek-reasoner in Edit -> card & search MUST reflect only remaining saved model (no stale cardProbes resurrection)
    fireEvent.click(dsEditDlg.querySelector('button[aria-label="移除模型 deepseek-reasoner"]') as HTMLButtonElement);
    fireEvent.click(findButton(dsEditDlg, '保存修改'));
    await settle();
    expect(hoisted.spies['updateAccount']).toHaveBeenLastCalledWith(
      expect.objectContaining({
        account_id: 'deepseek-api-default',
        label: '我的 DeepSeek',
        base_url: null,
        models: ['deepseek-chat'],
      }),
    );
    const dsRowAfterEdit = document.querySelector('[data-account-id="deepseek-api-default"]') as HTMLElement;
    expect(textOf(dsRowAfterEdit)).toContain('可选模型：deepseek-chat');
    expect(textOf(dsRowAfterEdit)).not.toContain('deepseek-reasoner');

    // Removing ALL models in Edit reverts official preset card back to preset models hint
    fireEvent.click(findButton(dsRowAfterEdit, '编辑'));
    await settle();
    const dsClearDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(dsClearDlg.querySelector('button[aria-label="移除模型 deepseek-chat"]') as HTMLButtonElement);
    fireEvent.click(findButton(dsClearDlg, '保存修改'));
    await settle();
    const dsRowCleared = document.querySelector('[data-account-id="deepseek-api-default"]') as HTMLElement;
    expect(textOf(dsRowCleared)).toContain('可用模型（预设）：');
    expect(textOf(dsRowCleared)).not.toContain('可选模型：');

    // Testing inside Edit dialog on an empty custom relay and then clicking 「取消」 MUST NOT pollute the card with unsaved models
    probeModelsToReturn = ['phantom-unsaved-model'];
    const unknownRowBeforeEdit = document.querySelector('[data-account-id="custom-openai-2"]') as HTMLElement;
    fireEvent.click(findButton(unknownRowBeforeEdit, '编辑'));
    await settle();
    const unknownEditDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(findButton(unknownEditDlg, '测试连接'));
    await settle();
    expect(unknownEditDlg.querySelector('[data-custom-model="phantom-unsaved-model"]')).not.toBeNull();
    fireEvent.click(findButton(unknownEditDlg, '取消'));
    await settle();
    const unknownRowAfterCancel = document.querySelector('[data-account-id="custom-openai-2"]') as HTMLElement;
    expect(textOf(unknownRowAfterCancel)).toContain('可点击「测试连接」读取可用模型，或在「编辑」中手动新增');
    expect(textOf(unknownRowAfterCancel)).not.toContain('phantom-unsaved-model');

    // Editing CN preset saved under custom-api (aliyun-bailian) shows its own preset quick-add chips instead of generic custom-api defaults
    const qwenRowForEdit = document.querySelector('[data-account-id="aliyun-bailian-default"]') as HTMLElement;
    fireEvent.click(findButton(qwenRowForEdit, '编辑'));
    await settle();
    const qwenEditDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(qwenEditDlg)).toContain('+ qwen3-coder-plus');
    expect(textOf(qwenEditDlg)).not.toContain('+ gpt-5');
    fireEvent.click(findButton(qwenEditDlg, '取消'));
    await settle();

    // Selecting deepseek-api manually in Advanced when deepseek-api-default already exists must generate deepseek-api-2
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dsAdd2 = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(findButton(dsAdd2, '手动自定义供应商 →'));
    fireEvent.change(controlByLabel(dsAdd2, '服务提供商'), { target: { value: 'deepseek-api' } });
    expect((controlByLabel(dsAdd2, '账号 ID') as HTMLInputElement).value).toBe('deepseek-api-2');
    fireEvent.click(findButton(dsAdd2, '取消'));
    await settle();
  });

  it('Windows typography fix: base.css avoids antialiased grayscale smoothing and tokens.css separates crisp UI sans from monospace', () => {
    const baseCss = readFileSync(resolve(process.cwd(), 'src/styles/base.css'), 'utf8');
    const tokensCss = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    const showcaseCss = readFileSync(resolve(process.cwd(), 'src/showcase/showcase.css'), 'utf8');

    expect(baseCss).not.toContain('-webkit-font-smoothing: antialiased');
    expect(baseCss).toContain('-webkit-font-smoothing: auto');

    const sansMatch = tokensCss.match(/--tt-font-sans:\s*([^;]+);/);
    const monoMatch = tokensCss.match(/--tt-font-mono:\s*([^;]+);/);
    expect(sansMatch).not.toBeNull();
    expect(monoMatch).not.toBeNull();
    expect(sansMatch![1]).toContain('Microsoft YaHei UI');
    expect(sansMatch![1]).toContain('Segoe UI');
    expect(monoMatch![1]).toContain('TT Sarasa Mono SC');
    expect(monoMatch![1]).not.toContain('var(--tt-font-sans)');

    for (const weight of ['400', '500', '600']) {
      expect(showcaseCss).toMatch(
        new RegExp(`\\[data-font-weight="${weight}"\\]\\s*\\.showcase__specimen-row\\s*\\{[^}]*font-family:\\s*var\\(--tt-font-mono\\)`),
      );
    }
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

  it('RolesPage drives "一键全部复用" (role.apply_all) and RoleMatcherModal (role.match) directly without secondary confirmation modal when safe', async () => {
    // 验证顶栏存在「JEV 决策端配置…」按钮
    const checkJevButton = () => {
      const actions = document.querySelector('.tt-page__actions');
      expect(actions).toBeTruthy();
      const jevButton = Array.from(actions!.querySelectorAll('button')).find((b) => b.textContent?.includes('JEV 决策端配置…'));
      expect(jevButton).toBeTruthy();
    };
    render(<RolesPage />);
    await settle();

    // 1. 一键全部复用 -> direct preview + applyAllRoles (no redundant 2nd confirm dialog)
    fireEvent.click(findButton(document, '一键全部复用'));
    await settle();
    const applyAllDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(applyAllDlg)).toContain('一键复用单个模型到全部角色');
    fireEvent.click(findButton(applyAllDlg, '确认全部复用'));
    await settle();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalledTimes(1);
    expect(typeof hoisted.spies['applyAllRoles'].mock.calls[0]?.[1]).toBe('string');

    // 2. RoleMatcherModal 8-question wizard -> direct preview + applyMatch (no redundant 2nd confirm dialog)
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
    expect(document.querySelector('[role="dialog"]')).toBeNull();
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

  it('RolesPage includes JEV button in top bar and apply-all defaults to include_all_dispatcher: true', async () => {
    render(<RolesPage />);
    await settle();

    // Verify JEV button exists in .tt-page__actions
    const actions = document.querySelector('.tt-page__actions');
    expect(actions).toBeTruthy();
    const jevButton = Array.from(actions!.querySelectorAll('button')).find((b) => b.textContent?.includes('JEV 决策端配置…'));
    expect(jevButton).toBeTruthy();

    // Click "一键全部复用" button
    fireEvent.click(findButton(document, '一键全部复用'));
    await settle();

    // Click "确认全部复用" in the dialog
    const applyAllDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.click(findButton(applyAllDlg, '确认全部复用'));
    await settle();

    // Verify applyAllRoles was called with include_all_dispatcher: true by default
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalled();
    const lastCall = hoisted.spies['applyAllRoles'].mock.calls[hoisted.spies['applyAllRoles'].mock.calls.length - 1];
    expect(lastCall[0]).toEqual(expect.objectContaining({ include_all_dispatcher: true }));

    // 取消勾选后再次应用，断言 applyAllRoles 第一个参数不含 include_all_dispatcher
    fireEvent.click(findButton(document, '一键全部复用'));
    await settle();
    const applyAllDlg2 = document.querySelector('[role="dialog"]') as HTMLElement;
    const cbx = screen.getByRole('checkbox', { name: /同时覆盖交互式/ });
    expect(cbx.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(cbx);
    expect(cbx.getAttribute('aria-checked')).toBe('false');
    hoisted.spies['applyAllRoles'].mockClear();
    fireEvent.click(findButton(applyAllDlg2, '确认全部复用'));
    await settle();
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalled();
    const uncheckedArgs = hoisted.spies['applyAllRoles'].mock.calls[0]?.[0];
    expect(uncheckedArgs).toBeTruthy();
    expect(uncheckedArgs.include_all_dispatcher).toBeUndefined();
  });
});
