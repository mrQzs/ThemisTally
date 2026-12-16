import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

    fireEvent.click(findButton(codexRow, '注销'));
    await settle();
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
    expect(textOf(dialog)).toContain('官方 API Key 路由');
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

    // Also verify deepseek-api uses the same official API Key flow
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dsDialog = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.change(controlByLabel(dsDialog, '服务提供商'), { target: { value: 'deepseek-api' } });
    expect(textOf(dsDialog)).toContain('官方 API Key 路由');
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

  it('CC Switch alignment & existing models visibility: presets auto-fill custom relay, connectivity test fetches models, edit updates in-place, and configured models appear in Credentials page', async () => {
    let store: AccountSummary[] = [];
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
          {
            id: 'quizs-step-high',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'stepfun',
            model: 'step-5',
            options: { thinking: 'high' },
            credential_env: [],
          },
        ],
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
        posts: [
          { post: 'coordinator', profile: 'quizs-deepseek-high' },
          { post: 'exec', profile: 'quizs-step-high' },
        ],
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
        default_model?: string;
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
        default_model: args.default_model ?? null,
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
        default_model?: string | null;
        notes?: string | null;
      };
      store = store.map((a) =>
        a.account_id === args.account_id
          ? {
              ...a,
              label: args.label ?? a.label,
              base_url: args.base_url ?? a.base_url,
              api_format: args.api_format ?? a.api_format,
              default_model: args.default_model ?? a.default_model,
              notes: args.notes ?? a.notes,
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
          models: ['anthropic/claude-sonnet-4', 'openai/gpt-5-pro'],
          error: null,
          note: '连接正常，已获取 2 个可用模型',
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

    // 1. Existing configured models are visible directly on Credentials page with role labels
    expect(textOf(document.body)).toContain('已有模型与凭据状态（2 个 Profile）');
    const dsProfileRow = document.querySelector('[data-profile-id="quizs-deepseek-high"]') as HTMLElement;
    expect(dsProfileRow).not.toBeNull();
    expect(textOf(dsProfileRow)).toContain('deepseek/deepseek-flash');
    expect(textOf(dsProfileRow)).toContain('用于岗位 协调人');
    expect(textOf(dsProfileRow)).toContain('未配置供应商凭据');

    // 2. Clicking "配置凭据" on existing DeepSeek model pre-fills deepseek-api + deepseek-flash
    fireEvent.click(findButton(dsProfileRow, '配置凭据'));
    await settle();
    const profDialog = document.querySelector('[role="dialog"]') as HTMLElement;
    expect((controlByLabel(profDialog, '服务提供商') as HTMLSelectElement).value).toBe('deepseek-api');
    expect((controlByLabel(profDialog, '默认模型（可选）') as HTMLInputElement).value).toBe('deepseek-flash');
    expect((controlByLabel(profDialog, 'API 请求地址（Base URL）') as HTMLInputElement).value).toBe('https://api.deepseek.com');
    fireEvent.click(findButton(profDialog, '取消'));
    await settle();

    // 3. CC Switch preset click (OpenRouter) auto-fills custom-api + base_url + default_model + fetches models via testAccountConnection
    fireEvent.click(findButton(document, '添加 / 登录账号'));
    await settle();
    const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
    const orPreset = dlg.querySelector('[data-preset-id="openrouter"]') as HTMLButtonElement;
    expect(orPreset).not.toBeNull();
    fireEvent.click(orPreset);
    expect((controlByLabel(dlg, '服务提供商') as HTMLSelectElement).value).toBe('custom-api');
    expect((controlByLabel(dlg, 'API 请求地址（Base URL）') as HTMLInputElement).value).toBe('https://openrouter.ai/api/v1');
    expect((controlByLabel(dlg, '默认模型（可选）') as HTMLInputElement).value).toBe('anthropic/claude-sonnet-4');

    fireEvent.change(controlByLabel(dlg, 'API Key'), { target: { value: 'sk-or-v1-test-key-9876543210' } });
    fireEvent.click(findButton(dlg, '测试连接'));
    await settle();
    expect(hoisted.spies['testAccountConnection']).toHaveBeenCalled();
    expect(textOf(dlg)).toContain('73 ms');
    expect(textOf(dlg)).toContain('openai/gpt-5-pro');

    // Pick fetched model chip and save
    fireEvent.click(findButton(dlg, 'openai/gpt-5-pro'));
    expect((controlByLabel(dlg, '默认模型（可选）') as HTMLInputElement).value).toBe('openai/gpt-5-pro');
    fireEvent.click(findButton(dlg, '保存 API Key'));
    await settle();

    expect(hoisted.spies['loginAccount']).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'custom-api',
        account_id: 'openrouter-default',
        base_url: 'https://openrouter.ai/api/v1',
        api_format: 'openai.chat.v1',
        default_model: 'openai/gpt-5-pro',
      }),
    );

    // 4. Saved custom relay card shows Base URL, default model, and supports Edit + Card Test
    const orRow = document.querySelector('[data-account-id="openrouter-default"]') as HTMLElement;
    expect(orRow).not.toBeNull();
    expect(textOf(orRow)).toContain('https://openrouter.ai/api/v1');
    expect(textOf(orRow)).toContain('openai/gpt-5-pro');

    fireEvent.click(findButton(orRow, '编辑'));
    await settle();
    const editDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(textOf(editDlg)).toContain('编辑供应商凭据');
    fireEvent.change(controlByLabel(editDlg, '备注名称（可选）'), { target: { value: '团队 OpenRouter' } });
    fireEvent.click(findButton(editDlg, '保存修改'));
    await settle();

    expect(hoisted.spies['updateAccount']).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 'openrouter-default',
        label: '团队 OpenRouter',
      }),
    );
    expect(textOf(document.querySelector('[data-account-id="openrouter-default"]'))).toContain('团队 OpenRouter');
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
