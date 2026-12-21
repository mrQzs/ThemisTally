import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const { default: SettingsPage } = await import('../src/pages/SettingsPage');
const { default: RolesPage } = await import('../src/pages/RolesPage');
const { default: HubStatusPage } = await import('../src/pages/HubStatusPage');
const { NewProfileAction } = await import('../src/writes/ProfileForm');
const { resetShellBridge } = await import('../src/shellpages/shellBridge');
const { resetShellStubs } = await import('../src/shellpages/shellContext');
const { setLiveClientForTests } = await import('../src/live/mode');

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 16; i += 1) await Promise.resolve();
  });
}

function textOf(el: Element | null | undefined): string {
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

function makeFakeShell() {
  const state = {
    app: { version: '1.0.0', homepage: 'https://github.com/mrQzs/ThemisTally' },
    settings: {
      repos: [{ id: 'r1', name: 'demo-repo', path: 'D:/demo', lastOpened: '2026-12-17T00:00:00Z' }],
      currentRepo: 'r1',
      transcriptDirs: [],
      theme: 'dark' as const,
      density: 'standard' as const,
    },
    currentRepoCheck: 'ok' as const,
    python: { status: 'ok' as const, source: 'auto' as const, path: 'C:/quizs.exe', version: '1.0.0' },
    kit: { status: 'ok' as const, source: 'repo' as const, path: 'D:/demo/.agent', version: '2.12.0' },
    service: { kind: 'running' as const, repo: 'r1', pid: 99, startedAt: '2026-12-17T00:00:00Z' },
  };
  return {
    getState: vi.fn(async () => structuredClone(state)),
    pickRepo: vi.fn(async () => ({ kind: 'cancelled' })),
    pickPython: vi.fn(async () => ({ kind: 'cancelled' })),
    pickKit: vi.fn(async () => ({ kind: 'cancelled' })),
    pickTranscriptDir: vi.fn(async () => ({ kind: 'cancelled' })),
    saveSettings: vi.fn(async (patch: Record<string, unknown>) => {
      if (patch.density === 'compact' || patch.density === 'standard') {
        state.settings.density = patch.density;
      }
      if (patch.theme === 'dark' || patch.theme === 'light' || patch.theme === 'system') {
        state.settings.theme = patch.theme;
      }
      return structuredClone(state);
    }),
    startService: vi.fn(async () => undefined),
    restartService: vi.fn(async () => undefined),
    openExternal: vi.fn(async () => undefined),
    on: vi.fn(() => () => {}),
  };
}

beforeEach(() => {
  window.location.hash = '';
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
  Object.values(hoisted.spies).forEach((s) => s.mockClear());
});

afterEach(() => {
  cleanup();
  delete (window as unknown as { themisHost?: unknown }).themisHost;
  delete (window as unknown as { themisShell?: unknown }).themisShell;
  resetShellBridge();
  resetShellStubs();
  setLiveClientForTests(null);
  window.location.hash = '';
});

describe('Beginner UX Overhaul: Inline Settings, Simplified Roles, Understandable Hub', () => {
  it('SettingsPage renders inline SettingsView in main window, handles picker rejection gracefully, and labels Global Mode repos accurately', async () => {
    const openSettings = vi.fn(async () => ({ ok: true }));
    const fakeShell = makeFakeShell();
    fakeShell.pickRepo.mockRejectedValueOnce(new Error('write-failed'));
    (window as unknown as { themisHost?: unknown }).themisHost = { openSettings };
    (window as unknown as { themisShell?: unknown }).themisShell = fakeShell;

    const { container } = render(<SettingsPage />);
    await settle();

    expect(openSettings).not.toHaveBeenCalled();
    expect(fakeShell.getState).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-page="settings"]')).not.toBeNull();
    expect(container.querySelector('.tt-host-settings')).toBeNull();
    const groups = Array.from(container.querySelectorAll('[data-settings-group]')).map((el) =>
      el.getAttribute('data-settings-group'),
    );
    expect(groups).toEqual(['repos', 'runtime', 'usage', 'appearance', 'about']);

    // Picker rejection shows danger banner inside repos group instead of unhandled rejection
    fireEvent.click(findButton(container, '添加仓库…'));
    await settle();
    const repoAlert = container.querySelector('[data-settings-group="repos"] [role="alert"]');
    expect(repoAlert).not.toBeNull();
    expect(textOf(repoAlert)).toContain('没能保存：write-failed');

    // Inline density switch persists directly via themisShell.saveSettings
    const densityGroup = container.querySelector('[role="radiogroup"][aria-label="密度"]') as HTMLElement;
    fireEvent.click(within(densityGroup).getByRole('radio', { name: '紧凑' }));
    await settle();
    expect(fakeShell.saveSettings).toHaveBeenCalledWith({ density: 'compact' });
    expect(openSettings).not.toHaveBeenCalled();

    // Global Mode running state shows 「下次启动默认」 instead of misleadingly tagging a repo as 「当前」
    cleanup();
    const globalShell = makeFakeShell();
    globalShell.getState.mockImplementation(async () => ({
      app: { version: '1.0.0', homepage: 'https://github.com/mrQzs/ThemisTally' },
      settings: {
        repos: [{ id: 'r1', name: 'demo-repo', path: 'D:/demo', lastOpened: '2026-12-17T00:00:00Z' }],
        currentRepo: 'r1',
        transcriptDirs: [],
        theme: 'dark' as const,
        density: 'standard' as const,
      },
      currentRepoCheck: 'ok' as const,
      python: { status: 'ok' as const, source: 'auto' as const, path: 'C:/quizs.exe', version: '1.0.0' },
      kit: { status: 'ok' as const, source: 'repo' as const, path: 'D:/demo/.agent', version: '2.12.0' },
      service: { kind: 'running' as const, repo: '__global__', pid: 99, startedAt: '2026-12-17T00:00:00Z' },
    }));
    (window as unknown as { themisShell?: unknown }).themisShell = globalShell;
    const gView = render(<SettingsPage />);
    await settle();
    const repoRow = gView.container.querySelector('[data-repo-id="r1"]') as HTMLElement;
    expect(textOf(repoRow)).toContain('下次启动默认');
    expect(textOf(repoRow)).not.toContain('现在');
  });

  it('RolesPage QuickSetup legacy profile-only fallback (when 0 accounts exist) filters apply-all to quizs profiles, prioritizes credential-bound profiles, and preserves drafts across parent re-renders', async () => {
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: [] },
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
            id: 'cc-external',
            runtime: 'claude-code',
            adapter: 'claude-code',
            provider: 'anthropic',
            model: 'claude-sonnet-4-20250514',
            options: { thinking: 'high' },
            credential_env: [],
            account: null,
          },
          {
            id: 'quizs-template',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'deepseek',
            model: 'deepseek-chat',
            options: { thinking: 'high' },
            credential_env: [],
            account: null,
          },
          {
            id: 'quizs-ready',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'qwen',
            model: 'qwen3-coder-plus',
            options: { thinking: 'high' },
            credential_env: [],
            account: 'aliyun-bailian-default',
          },
        ],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });

    const { container } = render(<RolesPage />);
    await settle();

    const quick = container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    expect(quick).not.toBeNull();
    expect(textOf(quick)).toContain('最省心方式：一个模型管全部');
    expect(textOf(quick)).toContain('已有 3 个模型配置');

    // Advanced details collapsed by default for beginners
    const adv = container.querySelector('details.rl-advanced') as HTMLDetailsElement;
    expect(adv).not.toBeNull();
    expect(adv.open).toBe(false);

    // 1. Apply-all selector ONLY lists quizs-compatible profiles, with credential-bound quizs-ready first
    const allSelect = quick.querySelector('.rl-quick__all select') as HTMLSelectElement;
    const allOptionValues = Array.from(allSelect.options).map((o) => o.value);
    expect(allOptionValues).toEqual(['profile:quizs-ready', 'profile:quizs-template']);
    expect(allSelect.value).toBe('profile:quizs-ready');
    expect(allOptionValues).not.toContain('profile:cc-external');

    fireEvent.click(findButton(quick, '一键应用到全部'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    // 验证复选框默认勾选（include_all_dispatcher 初始值为 true）
    const checkbox = screen.getByRole('checkbox', { name: /同时应用到规划审核/ });
    expect(checkbox).toBeTruthy();
    expect(checkbox.getAttribute('aria-checked')).toBe('true');

    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalledWith(
      expect.objectContaining({ profile: 'quizs-ready', include_all_dispatcher: true }),
      expect.any(String),
    );

    // 1.1 取消勾选后再次应用，断言 applyAllRoles 第一个参数不含 include_all_dispatcher
    fireEvent.click(checkbox);
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
    hoisted.spies['applyAllRoles'].mockClear();
    fireEvent.click(findButton(quick, '一键应用到全部'));
    await settle();
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalled();
    const uncheckedArgs = hoisted.spies['applyAllRoles'].mock.calls[0]?.[0];
    expect(uncheckedArgs).toBeTruthy();
    expect(uncheckedArgs.include_all_dispatcher).toBeUndefined();

    // 2. Inline role change survives parent re-render (e.g. opening & closing RoleMatcherModal)
    const execRow = quick.querySelector('[data-quick-role="execution"]') as HTMLElement;
    const execSelect = execRow.querySelector('select') as HTMLSelectElement;
    fireEvent.change(execSelect, { target: { value: 'profile:quizs-ready' } });
    expect(findButton(execRow, '应用更改')).toBeTruthy();

    fireEvent.click(findButton(quick, '按场景智能推荐'));
    await settle();
    const matcherDlg = screen.getByRole('dialog');
    fireEvent.click(findButton(matcherDlg, '取消'));
    await settle();
    // Draft MUST NOT be wiped by modal open/close re-render
    expect(execSelect.value).toBe('profile:quizs-ready');
    expect(within(execRow).getByRole('button', { name: '应用更改' })).toBeTruthy();

    fireEvent.click(findButton(execRow, '取消'));
    expect(within(execRow).queryByRole('button', { name: '应用更改' })).toBeNull();

    fireEvent.change(execSelect, { target: { value: 'profile:quizs-ready' } });
    fireEvent.click(findButton(execRow, '应用更改'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hoisted.spies['setRoleBinding']).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'execution', target: 'quizs-ready' }),
      expect.any(String),
    );

    // 3. Switch to multi-endpoint collaborative posts tab -> change coordinator & unset contract
    const scopeGroup = quick.querySelector('[role="radiogroup"][aria-label="快速配置范围"]') as HTMLElement;
    fireEvent.click(within(scopeGroup).getByRole('radio', { name: /多端协作岗位/ }));
    const coordRow = quick.querySelector('[data-quick-post="coordinator"]') as HTMLElement;
    expect(textOf(coordRow)).toContain('总协调员');
    const coordSelect = coordRow.querySelector('select') as HTMLSelectElement;
    expect(coordSelect.value).toBe('');
    expect(within(coordRow).queryByRole('button', { name: '应用更改' })).toBeNull();
    fireEvent.change(coordSelect, { target: { value: 'profile:quizs-ready' } });
    fireEvent.click(findButton(coordRow, '应用更改'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hoisted.spies['setHubRole']).toHaveBeenCalledWith(
      expect.objectContaining({ post: 'coordinator', profile: 'quizs-ready' }),
      expect.any(String),
    );

    // contract (source=config) supports resetting back to system default via dropdown
    const contractRow = quick.querySelector('[data-quick-post="contract"]') as HTMLElement;
    const contractSelect = contractRow.querySelector('select') as HTMLSelectElement;
    fireEvent.change(contractSelect, { target: { value: '__unset__' } });
    fireEvent.click(findButton(contractRow, '应用更改'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hoisted.spies['unsetHubRole']).toHaveBeenCalledWith(
      'contract',
      expect.any(String),
    );
  });

  it('RolesPage QuickSetup falls back to WriteConfirmDialog when preview reports running attempts or warnings', async () => {
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        config_home: '/mock',
        accounts: [
          {
            account_id: 'aliyun-bailian-default',
            provider: 'custom-api',
            auth_mode: 'api_key',
            status: 'active',
            label: '通义千问',
            models: ['qwen3-coder-plus'],
            has_secret: true,
            has_refresh_token: false,
          },
        ],
      },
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
            id: 'quizs-ready',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'custom-api',
            model: 'qwen3-coder-plus',
            options: { thinking: 'high' },
            credential_env: [],
            account: 'aliyun-bailian-default',
          },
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
          confirmation: 'confirm-running-attempt',
          command: ['config', 'role', 'apply-all', 'quizs-ready'],
          warnings: ['当前有正在运行的执行尝试'],
          binding_changes: [],
          hub_changes: [],
          running_turns: [],
          running_attempts: ['T010/attempt-001'],
          notes: [],
          needs_yes: true,
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 1,
      },
    });

    const { container } = render(<RolesPage />);
    await settle();

    const quick = container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    fireEvent.click(findButton(quick, '一键应用到全部'));
    await settle();

    // Risky preview must still surface confirmation dialog instead of silently applying
    const riskDlg = screen.getByRole('dialog');
    expect(textOf(riskDlg)).toContain('T010/attempt-001');
    expect(hoisted.spies['applyAllRoles']).not.toHaveBeenCalled();

    fireEvent.click(findButton(riskDlg, '确认…'));
    await settle();
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalledWith(
      expect.objectContaining({ profile: 'quizs-ready' }),
      'confirm-running-attempt',
    );
  });

  it('RolesPage QuickSetup shows friendly quizs note when only non-quizs profiles exist and guides beginners when 0 accounts & 0 profiles exist', async () => {
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    // Default mock profiles.json has only adapter="pi" profiles
    const { container } = render(<RolesPage />);
    await settle();
    const quickPi = container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    expect(textOf(quickPi)).toContain('需要已添加的凭据或内置 Quizs 运行时的模型配置');
    expect(within(quickPi).queryByRole('button', { name: '一键应用到全部' })).toBeNull();
    cleanup();

    // 0 accounts & 0 profiles -> 2-step empty guide
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { profiles: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    const emptyRes = render(<RolesPage />);
    await settle();

    const quick = emptyRes.container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    expect(textOf(quick)).toContain('还没有可用凭据');
    expect(findButton(quick, '前往「凭据」添加凭据')).toBeTruthy();
  });

  it('RolesPage QuickSetup credential-first workflow: picks credential + model with 0 profiles, auto-creates quizs runtime & profile, and adds CC Switch custom models when endpoint returns empty', async () => {
    const accountsStore: Array<{
      account_id: string;
      provider: string;
      auth_mode: 'api_key';
      status: 'active';
      label?: string;
      base_url?: string;
      models?: string[];
      has_secret: boolean;
      has_refresh_token: boolean;
    }> = [
      {
        account_id: 'aliyun-qwen',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '通义千问',
        base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        models: ['qwen3-coder-plus', 'qwen3-max'],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'private-relay',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '自建中转站',
        base_url: 'https://relay.internal.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
    ];
    let profilesStore: Array<Record<string, unknown>> = [];
    let runtimesStore: Array<{ id: string; adapter: string }> = [];

    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: structuredClone(accountsStore) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { profiles: structuredClone(profilesStore) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getRuntimes'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { runtimes: structuredClone(runtimesStore) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['addRuntime'] = async (args: unknown) => {
      const a = args as { runtime: string; adapter: string };
      runtimesStore = [...runtimesStore, { id: a.runtime, adapter: a.adapter }];
      return { status: 200, body: { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 1 } };
    };
    hoisted.overrides['addProfile'] = async (args: unknown) => {
      const a = args as { profile: string; runtime: string; model: string; account?: string; thinking?: string };
      const slash = a.model.indexOf('/');
      profilesStore = [
        ...profilesStore,
        {
          id: a.profile,
          runtime: a.runtime,
          adapter: 'quizs',
          provider: slash > 0 ? a.model.slice(0, slash) : 'custom-api',
          model: slash > 0 ? a.model.slice(slash + 1) : a.model,
          options: { thinking: a.thinking ?? 'high' },
          credential_env: [],
          account: a.account ?? null,
        },
      ];
      return { status: 200, body: { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 1 } };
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
          latency_ms: 55,
          endpoint: 'https://relay.internal.example/v1/chat/completions',
          models_endpoint: 'https://relay.internal.example/v1/models',
          models: [],
          error: null,
          note: '该中转站未开放 /v1/models 接口',
          checked_at: '2026-12-21T06:00:00Z',
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 55,
      },
    });
    hoisted.overrides['updateAccount'] = async (raw: unknown) => {
      const args = raw as { account_id: string; models?: string[] | null };
      const target = accountsStore.find((a) => a.account_id === args.account_id);
      if (target && Array.isArray(args.models)) target.models = [...args.models];
      return {
        status: 200,
        body: { ok: true, exit_code: 0, data: { account: target }, output: [], messages: [], command: [], elapsed_ms: 1 },
      };
    };

    const { container } = render(<RolesPage />);
    await settle();

    const quick = container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    expect(textOf(quick)).toContain('已有 2 个凭据');
    expect(textOf(quick)).not.toContain('还没有可用凭据');

    // 1. Apply-all directly from credential + model (even with 0 pre-existing profiles & 0 runtimes, without redundant confirmation dialog)
    fireEvent.click(findButton(quick, '一键应用到全部'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hoisted.spies['addRuntime']).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: 'quizs', adapter: 'quizs' }),
      expect.any(String),
    );
    expect(hoisted.spies['addProfile']).toHaveBeenCalledWith(
      expect.objectContaining({
        runtime: 'quizs',
        model: 'custom-api/qwen3-coder-plus',
        account: 'aliyun-qwen',
      }),
      expect.any(String),
    );
    expect(hoisted.spies['applyAllRoles']).toHaveBeenCalledWith(
      expect.objectContaining({ profile: expect.stringMatching(/^aliyun-qwen-/) }),
      expect.any(String),
    );

    // 2. Per-role selection with unknown custom relay (0 models) -> fetch returns empty -> CC Switch manual add
    const execRow = quick.querySelector('[data-quick-role="execution"]') as HTMLElement;
    const execSourceSelect = execRow.querySelector('select[aria-label="为执行端选择凭据或模式"]') as HTMLSelectElement;
    fireEvent.change(execSourceSelect, { target: { value: 'account:private-relay' } });
    expect(within(execRow).getByRole('button', { name: '读取可用模型' })).toBeTruthy();
    expect(within(execRow).getByRole('button', { name: '+ 手动新增模型' })).toBeTruthy();

    fireEvent.click(within(execRow).getByRole('button', { name: '读取可用模型' }));
    await settle();
    expect(hoisted.spies['testAccountConnection']).toHaveBeenCalledWith(
      expect.objectContaining({ account_id: 'private-relay', fetch_models: true }),
    );
    const customInput = quick.querySelector('input[aria-label="手动新增可选模型"]') as HTMLInputElement;
    expect(customInput).not.toBeNull();

    // Invalid model ID shows danger banner and does NOT call updateAccount
    fireEvent.change(customInput, { target: { value: 'invalid model!' } });
    fireEvent.click(findButton(quick, '新增模型'));
    await settle();
    expect(textOf(quick)).toContain('模型 ID 格式不合法');
    expect(hoisted.spies['updateAccount']).not.toHaveBeenCalled();

    // Valid comma-separated models (including slash-namespaced ID) persist and unlock execution role
    fireEvent.change(customInput, { target: { value: 'anthropic/claude-sonnet-4, deepseek-r1' } });
    fireEvent.click(findButton(quick, '新增模型'));
    await settle();
    expect(hoisted.spies['updateAccount']).toHaveBeenCalledWith({
      account_id: 'private-relay',
      models: ['anthropic/claude-sonnet-4', 'deepseek-r1'],
    });

    const execModelSelect = execRow.querySelector('select[aria-label="为执行端选择模型"]') as HTMLSelectElement;
    expect(Array.from(execModelSelect.options).map((o) => o.value)).toEqual([
      'anthropic/claude-sonnet-4',
      'deepseek-r1',
    ]);
    fireEvent.change(execModelSelect, { target: { value: 'deepseek-r1' } });
    fireEvent.click(findButton(execRow, '应用更改'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hoisted.spies['addProfile']).toHaveBeenCalledWith(
      expect.objectContaining({
        runtime: 'quizs',
        model: 'custom-api/deepseek-r1',
        account: 'private-relay',
      }),
      expect.any(String),
    );
    expect(hoisted.spies['setRoleBinding']).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'execution', target: expect.stringMatching(/^private-relay-/) }),
      expect.any(String),
    );
  });

  it('RolesPage QuickSetup preserves bound model without stuck dirty state, matches provider-prefixed models, appends custom models on presets, supports 0-model ApplyAll modal & live auto-probe', async () => {
    const accountsStore: Array<{
      account_id: string;
      provider: string;
      auth_mode: 'api_key';
      status: 'active';
      label?: string;
      base_url?: string;
      models?: string[];
      has_secret: boolean;
      has_refresh_token: boolean;
    }> = [
      {
        account_id: 'ds-main',
        provider: 'deepseek-api',
        auth_mode: 'api_key',
        status: 'active',
        label: 'DeepSeek 主力',
        models: ['deepseek/deepseek-chat', 'deepseek-reasoner'],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'edited-acct',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '已改模型列表凭据',
        base_url: 'https://relay.edited.example/v1',
        models: ['m-new'],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'preset-qwen',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '通义预设',
        base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'empty-relay',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '空模型中转站',
        base_url: 'https://relay.empty.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
    ];
    const profilesStore = [
      {
        id: 'ds-main-chat',
        runtime: 'quizs',
        adapter: 'quizs',
        provider: 'deepseek',
        model: 'deepseek-chat',
        options: { thinking: 'high' },
        credential_env: [],
        account: 'ds-main',
      },
      {
        id: 'edited-old',
        runtime: 'quizs',
        adapter: 'quizs',
        provider: 'custom-api',
        model: 'm-old',
        options: { thinking: 'high' },
        credential_env: [],
        account: 'edited-acct',
      },
    ];

    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: structuredClone(accountsStore) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { profiles: structuredClone(profilesStore) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        active_preset: null,
        roles: [
          {
            role: 'execution',
            explicit: true,
            binding: { mode: 'headless', profile: 'edited-old' },
            differs_from_preset: false,
            profile: 'edited-old',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'custom-api',
            model: 'm-old',
            thinking: 'high',
            connected: true,
            effort_effective: null,
          },
          {
            role: 'contract',
            explicit: true,
            binding: { mode: 'headless', profile: 'ds-main-chat' },
            differs_from_preset: false,
            profile: 'ds-main-chat',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'deepseek',
            model: 'deepseek-chat',
            thinking: 'high',
            connected: true,
            effort_effective: null,
          },
        ],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['updateAccount'] = async (raw: unknown) => {
      const args = raw as { account_id: string; models?: string[] | null };
      const target = accountsStore.find((a) => a.account_id === args.account_id);
      if (target && Array.isArray(args.models)) target.models = [...args.models];
      return {
        status: 200,
        body: { ok: true, exit_code: 0, data: { account: target }, output: [], messages: [], command: [], elapsed_ms: 1 },
      };
    };

    const { container } = render(<RolesPage />);
    await settle();

    const quick = container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;

    // 1. Bound role whose model ('m-old') was removed from account.models is NOT stuck dirty, and shows 'm-old（当前绑定）'
    const execRow = quick.querySelector('[data-quick-role="execution"]') as HTMLElement;
    expect(within(execRow).queryByRole('button', { name: '应用更改' })).toBeNull();
    const execModelSelect = execRow.querySelector('select[aria-label="为执行端选择模型"]') as HTMLSelectElement;
    expect(execModelSelect.value).toBe('m-old');
    expect(Array.from(execModelSelect.options).map((o) => o.value)).toEqual(['m-old', 'm-new']);
    // Changing to m-new makes it dirty, and clicking 取消 cleanly reverts to m-old
    fireEvent.change(execModelSelect, { target: { value: 'm-new' } });
    expect(within(execRow).getByRole('button', { name: '应用更改' })).toBeTruthy();
    fireEvent.click(findButton(execRow, '取消'));
    expect(within(execRow).queryByRole('button', { name: '应用更改' })).toBeNull();
    expect(execModelSelect.value).toBe('m-old');

    // 2. Provider-prefixed model ('deepseek/deepseek-chat' vs stored 'deepseek-chat') matches cleanly with dirty=false
    const contractRow = quick.querySelector('[data-quick-role="contract"]') as HTMLElement;
    expect(within(contractRow).queryByRole('button', { name: '应用更改' })).toBeNull();
    const contractModelSelect = contractRow.querySelector('select[aria-label="为合同端选择模型"]') as HTMLSelectElement;
    expect(contractModelSelect.value).toBe('deepseek/deepseek-chat');

    // 3. Adding a custom model on a preset provider preserves existing preset models instead of wiping them
    const allSelect = quick.querySelector('.rl-quick__all select') as HTMLSelectElement;
    fireEvent.change(allSelect, { target: { value: 'account:preset-qwen' } });
    fireEvent.click(findButton(quick, '+ 手动新增可选模型'));
    const customInput = quick.querySelector('input[aria-label="手动新增可选模型"]') as HTMLInputElement;
    fireEvent.change(customInput, { target: { value: 'qwen3.5-plus' } });
    fireEvent.click(findButton(quick, '新增模型'));
    await settle();
    expect(hoisted.spies['updateAccount']).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 'preset-qwen',
        models: expect.arrayContaining(['qwen3-coder-plus', 'qwen3-max', 'qwen3.5-plus']),
      }),
    );

    // 4. ApplyAllRolesAction modal supports inline custom model creation for 0-model custom relay
    fireEvent.click(findButton(container, '一键全部复用'));
    await settle();
    const applyDlg = screen.getByRole('dialog');
    fireEvent.change(controlByLabel(applyDlg, '选择凭据或已有配置'), { target: { value: 'account:empty-relay' } });
    const modalCustomInput = applyDlg.querySelector('input[aria-label="弹窗内手动新增可选模型"]') as HTMLInputElement;
    expect(modalCustomInput).not.toBeNull();
    fireEvent.change(modalCustomInput, { target: { value: 'relay-model-x' } });
    fireEvent.click(findButton(applyDlg, '新增模型'));
    await settle();
    expect((controlByLabel(applyDlg, '选择该凭据提供的模型') as HTMLSelectElement).value).toBe('relay-model-x');
    fireEvent.click(findButton(applyDlg, '取消'));
    await settle();
    cleanup();

    // 5. Live mode auto-probes ONCE for an empty custom-api account and populates fetched models automatically
    const emptyOnly = [
      {
        account_id: 'live-relay',
        provider: 'custom-api',
        auth_mode: 'api_key' as const,
        status: 'active' as const,
        label: '实时中转站',
        base_url: 'https://live.relay.example/v1',
        has_secret: true,
        has_refresh_token: false,
      },
    ];
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: structuredClone(emptyOnly) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['testAccountConnection'] = async () => ({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          reachable: true,
          auth_ok: true,
          http_status: 200,
          latency_ms: 22,
          endpoint: 'https://live.relay.example/v1/chat/completions',
          models_endpoint: 'https://live.relay.example/v1/models',
          models: ['auto-fetched-model-1', 'auto-fetched-model-2'],
          error: null,
          note: '连接正常',
          checked_at: '2026-12-21T06:00:00Z',
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 22,
      },
    });
    hoisted.overrides['updateAccount'] = async (raw: unknown) => {
      const args = raw as { account_id: string; models?: string[] | null };
      if (Array.isArray(args.models)) (emptyOnly[0] as { models?: string[] }).models = [...args.models];
      return {
        status: 200,
        body: { ok: true, exit_code: 0, data: { account: emptyOnly[0] }, output: [], messages: [], command: [], elapsed_ms: 1 },
      };
    };
    hoisted.overrides['getPresets'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { active_preset: '', presets: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getHubRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { posts: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['listAccountProviders'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { providers: [], presets: [], stub_enabled: false },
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
    hoisted.spies['testAccountConnection']?.mockClear();
    setLiveClientForTests({
      get: async () => ({ ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 }),
      post: async () => ({ status: 200, body: { ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 } }),
      getRaw: async () => ({ status: 200, body: {} }),
      postRaw: async () => ({ status: 200, body: {} }),
    });
    const liveView = render(<RolesPage />);
    await settle();
    expect(hoisted.spies['testAccountConnection']).toHaveBeenCalledTimes(1);
    expect(hoisted.spies['testAccountConnection']).toHaveBeenCalledWith({ account_id: 'live-relay', fetch_models: true });
    const liveModelSelect = liveView.container.querySelector('.rl-quick__all select[aria-label="选择模型"], .rl-quick__all .rl-quick__all-select:nth-child(2) select') as HTMLSelectElement;
    expect(Array.from(liveModelSelect.options).map((o) => o.value)).toEqual(['auto-fetched-model-1', 'auto-fetched-model-2']);
  });

  it('RolesPage QuickSetup toggles custom model editor reliably when models.length === 0 and auto-probes empty accounts on inline role/hub selection once via autoProbedRef', async () => {
    // Part A: When selected top account has 0 models, 「收起手动新增」 MUST collapse the editor and toggle cleanly
    const accountsOffline = [
      {
        account_id: 'empty-top',
        provider: 'custom-api',
        auth_mode: 'api_key' as const,
        status: 'active' as const,
        label: '空模型中转站',
        base_url: 'https://relay.zero.example/v1',
        models: [] as string[],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'preset-ds',
        provider: 'deepseek-api',
        auth_mode: 'api_key' as const,
        status: 'active' as const,
        label: 'DeepSeek 官方',
        has_secret: true,
        has_refresh_token: false,
      },
    ];
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: structuredClone(accountsOffline) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { profiles: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });

    const offlineView = render(<RolesPage />);
    await settle();

    const quickOffline = offlineView.container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    // Default expanded for 0-model account
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).not.toBeNull();
    const collapseBtn = findButton(quickOffline, '收起手动新增');
    fireEvent.click(collapseBtn);
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).toBeNull();
    const expandBtn = findButton(quickOffline, '+ 手动新增可选模型');
    fireEvent.click(expandBtn);
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).not.toBeNull();

    // Collapse again, then click inline "+ 手动新增模型" on execution row -> must re-open editor for empty-top
    fireEvent.click(findButton(quickOffline, '收起手动新增'));
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).toBeNull();
    const offlineExecRow = quickOffline.querySelector('[data-quick-role="execution"]') as HTMLElement;
    fireEvent.change(offlineExecRow.querySelector('select[aria-label="为执行端选择凭据或模式"]') as HTMLSelectElement, {
      target: { value: 'account:empty-top' },
    });
    fireEvent.click(within(offlineExecRow).getByRole('button', { name: '+ 手动新增模型' }));
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).not.toBeNull();

    // Switch top select to preset-ds (has preset models) -> collapsed by default, toggles cleanly
    const topSelect = quickOffline.querySelector('.rl-quick__all select') as HTMLSelectElement;
    fireEvent.change(topSelect, { target: { value: 'account:preset-ds' } });
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).toBeNull();
    fireEvent.click(findButton(quickOffline, '+ 手动新增可选模型'));
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).not.toBeNull();
    fireEvent.click(findButton(quickOffline, '收起手动新增'));
    expect(quickOffline.querySelector('input[aria-label="手动新增可选模型"]')).toBeNull();
    cleanup();

    // Part B: Live mode with preset account #1 and empty relays #2/#3/#4 -> inline role & hub selection auto-probes once
    const liveAccounts: Array<{
      account_id: string;
      provider: string;
      auth_mode: 'api_key';
      status: 'active';
      label: string;
      base_url?: string;
      models?: string[];
      has_secret: boolean;
      has_refresh_token: boolean;
    }> = [
      {
        account_id: 'official-ds',
        provider: 'deepseek-api',
        auth_mode: 'api_key',
        status: 'active',
        label: 'DeepSeek 官方',
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'relay-inline-ok',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '中转站 A',
        base_url: 'https://relay-a.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'relay-inline-empty',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '无列表站 B',
        base_url: 'https://relay-b.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'relay-hub-ok',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '岗位中转站 C',
        base_url: 'https://relay-c.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
    ];
    const probeCalls: string[] = [];
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: structuredClone(liveAccounts) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { profiles: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        active_preset: null,
        roles: [
          { role: 'planning_review', explicit: false, binding: { mode: 'interactive_host' }, differs_from_preset: false },
          { role: 'contract', explicit: false, binding: { mode: 'manual' }, differs_from_preset: false },
          { role: 'execution', explicit: false, binding: null, differs_from_preset: false },
          { role: 'scheduler_agent', explicit: false, binding: { mode: 'disabled' }, differs_from_preset: false },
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
          { post: 'coordinator', source: 'default', allowed_adapters: ['quizs'], adapter: 'quizs', provider: 'deepseek', model: 'deepseek-flash', thinking: 'high', profile: null, runtime: null, fallback: null },
          { post: 'planner', source: 'default', allowed_adapters: ['quizs'], adapter: 'quizs', provider: 'deepseek', model: 'deepseek-flash', thinking: 'high', profile: null, runtime: null, fallback: null },
        ],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getPresets'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { active_preset: '', presets: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['listAccountProviders'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        providers: [
          {
            id: 'deepseek-api',
            displayName: 'DeepSeek API Key',
            category: 'api_key',
            authModes: ['api_key'],
            defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
            supportsUsage: false,
            tier1Implemented: true,
          },
          {
            id: 'custom-api',
            displayName: 'Custom Relay',
            category: 'api_key',
            authModes: ['api_key'],
            defaultModels: [],
            supportsUsage: false,
            tier1Implemented: true,
          },
        ],
        presets: [],
        stub_enabled: false,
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
    hoisted.overrides['testAccountConnection'] = async (raw: unknown) => {
      const args = raw as { account_id: string };
      probeCalls.push(args.account_id);
      if (args.account_id === 'relay-inline-ok') {
        return {
          status: 200,
          body: {
            ok: true,
            exit_code: 0,
            data: {
              reachable: true,
              auth_ok: true,
              http_status: 200,
              latency_ms: 18,
              endpoint: 'https://relay-a.example/v1/chat/completions',
              models_endpoint: 'https://relay-a.example/v1/models',
              models: ['relay-a-m1', 'relay-a-m2'],
              error: null,
              note: 'ok',
              checked_at: '2026-12-21T07:00:00Z',
            },
            output: [],
            messages: [],
            command: [],
            elapsed_ms: 18,
          },
        };
      }
      if (args.account_id === 'relay-hub-ok') {
        return {
          status: 200,
          body: {
            ok: true,
            exit_code: 0,
            data: {
              reachable: true,
              auth_ok: true,
              http_status: 200,
              latency_ms: 21,
              endpoint: 'https://relay-c.example/v1/chat/completions',
              models_endpoint: 'https://relay-c.example/v1/models',
              models: ['relay-c-hub-1'],
              error: null,
              note: 'ok',
              checked_at: '2026-12-21T07:00:00Z',
            },
            output: [],
            messages: [],
            command: [],
            elapsed_ms: 21,
          },
        };
      }
      return {
        status: 200,
        body: {
          ok: true,
          exit_code: 0,
          data: {
            reachable: true,
            auth_ok: true,
            http_status: 200,
            latency_ms: 25,
            endpoint: 'https://relay-b.example/v1/chat/completions',
            models_endpoint: 'https://relay-b.example/v1/models',
            models: [],
            error: null,
            note: '中转站未开放 /v1/models',
            checked_at: '2026-12-21T07:00:00Z',
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 25,
        },
      };
    };
    hoisted.overrides['updateAccount'] = async (raw: unknown) => {
      const args = raw as { account_id: string; models?: string[] | null };
      const target = liveAccounts.find((a) => a.account_id === args.account_id);
      if (target && Array.isArray(args.models)) target.models = [...args.models];
      return {
        status: 200,
        body: { ok: true, exit_code: 0, data: { account: target }, output: [], messages: [], command: [], elapsed_ms: 1 },
      };
    };
    setLiveClientForTests({
      get: async () => ({ ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 }),
      post: async () => ({ status: 200, body: { ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 } }),
      getRaw: async () => ({ status: 200, body: {} }),
      postRaw: async () => ({ status: 200, body: {} }),
    });

    const liveView2 = render(<RolesPage />);
    await settle();
    const quickLive = liveView2.container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    // Account #1 (official-ds) has preset models, so no auto-probe on initial mount
    expect(probeCalls).toEqual([]);

    // 1. Selecting empty relay-inline-ok in execution role row auto-probes & populates models automatically
    const execRow = quickLive.querySelector('[data-quick-role="execution"]') as HTMLElement;
    fireEvent.change(execRow.querySelector('select[aria-label="为执行端选择凭据或模式"]') as HTMLSelectElement, {
      target: { value: 'account:relay-inline-ok' },
    });
    await settle();
    expect(probeCalls).toEqual(['relay-inline-ok']);
    const execModelSelect = execRow.querySelector('select[aria-label="为执行端选择模型"]') as HTMLSelectElement;
    expect(Array.from(execModelSelect.options).map((o) => o.value)).toEqual(['relay-a-m1', 'relay-a-m2']);
    expect(execModelSelect.value).toBe('relay-a-m1');
    expect(within(execRow).getByRole('button', { name: '应用更改' })).toBeTruthy();

    // 2. Selecting relay-inline-empty in contract role row auto-probes once and shows clear empty notice
    const contractRow = quickLive.querySelector('[data-quick-role="contract"]') as HTMLElement;
    fireEvent.change(contractRow.querySelector('select[aria-label="为合同端选择凭据或模式"]') as HTMLSelectElement, {
      target: { value: 'account:relay-inline-empty' },
    });
    await settle();
    expect(probeCalls).toEqual(['relay-inline-ok', 'relay-inline-empty']);
    expect(textOf(quickLive)).toContain('无列表站 B（relay-inline-empty）');
    expect(textOf(quickLive)).toContain('中转站未开放 /v1/models');
    expect(textOf(quickLive)).toContain('+ 手动新增模型');

    // Re-selecting relay-inline-empty in another role row must NOT re-probe (deduped by autoProbedRef)
    fireEvent.change(execRow.querySelector('select[aria-label="为执行端选择凭据或模式"]') as HTMLSelectElement, {
      target: { value: 'account:relay-inline-empty' },
    });
    await settle();
    expect(probeCalls).toEqual(['relay-inline-ok', 'relay-inline-empty']);

    // 3. Switch to multi-endpoint hub tab -> selecting empty relay-hub-ok auto-probes & fills coordinator model select
    const scopeGroup = quickLive.querySelector('[role="radiogroup"][aria-label="快速配置范围"]') as HTMLElement;
    fireEvent.click(within(scopeGroup).getByRole('radio', { name: /多端协作岗位/ }));
    const coordRow = quickLive.querySelector('[data-quick-post="coordinator"]') as HTMLElement;
    fireEvent.change(coordRow.querySelector('select[aria-label="为协调人选择凭据"]') as HTMLSelectElement, {
      target: { value: 'account:relay-hub-ok' },
    });
    await settle();
    expect(probeCalls).toEqual(['relay-inline-ok', 'relay-inline-empty', 'relay-hub-ok']);
    const coordModelSelect = coordRow.querySelector('select[aria-label="为协调人选择模型"]') as HTMLSelectElement;
    expect(Array.from(coordModelSelect.options).map((o) => o.value)).toEqual(['relay-c-hub-1']);
    expect(coordModelSelect.value).toBe('relay-c-hub-1');
    expect(within(coordRow).getByRole('button', { name: '应用更改' })).toBeTruthy();

    // Selecting already-probed relay-inline-empty in planner hub row must NOT re-probe
    const plannerRow = quickLive.querySelector('[data-quick-post="planner"]') as HTMLElement;
    fireEvent.change(plannerRow.querySelector('select[aria-label="为规划端选择凭据"]') as HTMLSelectElement, {
      target: { value: 'account:relay-inline-empty' },
    });
    await settle();
    expect(probeCalls).toEqual(['relay-inline-ok', 'relay-inline-empty', 'relay-hub-ok']);
  });

  it('RolesQuickSetup regression: preserves collapsed editor across other-account probes, keeps drafts when probe normalizes bound model, handles concurrent probe rejection + success, and auto-probes in ApplyAll modal', async () => {
    const accountsStore: Array<{
      account_id: string;
      provider: string;
      auth_mode: 'api_key';
      status: 'active';
      label: string;
      base_url: string;
      models?: string[];
      has_secret: boolean;
      has_refresh_token: boolean;
    }> = [
      {
        account_id: 'empty-top',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '顶部空站',
        base_url: 'https://empty-top.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'empty-other',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '另一个空站',
        base_url: 'https://empty-other.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'relay-prefixed',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '带前缀中转站',
        base_url: 'https://prefixed.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'relay-fail',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '超时站',
        base_url: 'https://fail.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'relay-slow-ok',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '慢速成功站',
        base_url: 'https://slow-ok.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
      {
        account_id: 'relay-modal-auto',
        provider: 'custom-api',
        auth_mode: 'api_key',
        status: 'active',
        label: '弹窗自动探测站',
        base_url: 'https://modal-auto.example/v1',
        models: [],
        has_secret: true,
        has_refresh_token: false,
      },
    ];

    const profilesStore = [
      {
        id: 'relay-prefixed-m1',
        runtime: 'quizs',
        adapter: 'quizs',
        provider: 'custom-api',
        model: 'm1',
        options: { thinking: 'high' },
        credential_env: [],
        account: 'relay-prefixed',
      },
    ];

    let rejectFailProbe!: (err: Error) => void;
    let resolveSlowOkProbe!: (value: unknown) => void;
    const probeCalls: string[] = [];

    hoisted.overrides['listAccounts'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { config_home: '/mock', accounts: structuredClone(accountsStore) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { profiles: structuredClone(profilesStore) },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getRoles'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        active_preset: null,
        roles: [
          {
            role: 'planning_review',
            explicit: true,
            binding: { mode: 'headless', profile: 'relay-prefixed-m1' },
            differs_from_preset: false,
            profile: 'relay-prefixed-m1',
            runtime: 'quizs',
            adapter: 'quizs',
            provider: 'custom-api',
            model: 'm1',
            thinking: 'high',
            connected: true,
            effort_effective: null,
          },
          { role: 'contract', explicit: false, binding: { mode: 'manual' }, differs_from_preset: false },
          { role: 'execution', explicit: false, binding: null, differs_from_preset: false },
          { role: 'scheduler_agent', explicit: false, binding: { mode: 'disabled' }, differs_from_preset: false },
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
      data: { posts: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['getPresets'] = async () => ({
      ok: true,
      exit_code: 0,
      data: { active_preset: '', presets: [] },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });
    hoisted.overrides['listAccountProviders'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        providers: [
          {
            id: 'custom-api',
            displayName: 'Custom Relay',
            category: 'api_key',
            authModes: ['api_key'],
            defaultModels: [],
            supportsUsage: false,
            tier1Implemented: true,
          },
        ],
        presets: [],
        stub_enabled: false,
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
    hoisted.overrides['updateAccount'] = async (raw: unknown) => {
      const args = raw as { account_id: string; models?: string[] | null };
      const target = accountsStore.find((a) => a.account_id === args.account_id);
      if (target && Array.isArray(args.models)) target.models = [...args.models];
      return {
        status: 200,
        body: { ok: true, exit_code: 0, data: { account: target }, output: [], messages: [], command: [], elapsed_ms: 1 },
      };
    };
    hoisted.overrides['testAccountConnection'] = async (raw: unknown) => {
      const args = raw as { account_id: string };
      probeCalls.push(args.account_id);
      if (args.account_id === 'relay-fail') {
        return await new Promise((_resolve, reject) => {
          rejectFailProbe = reject;
        });
      }
      if (args.account_id === 'relay-slow-ok') {
        return await new Promise((resolve) => {
          resolveSlowOkProbe = resolve;
        });
      }
      if (args.account_id === 'relay-prefixed') {
        return {
          status: 200,
          body: {
            ok: true,
            exit_code: 0,
            data: {
              reachable: true,
              auth_ok: true,
              http_status: 200,
              latency_ms: 15,
              endpoint: 'https://prefixed.example/v1/chat/completions',
              models_endpoint: 'https://prefixed.example/v1/models',
              models: ['custom-api/m1', 'm2'],
              error: null,
              note: 'ok',
              checked_at: '2026-12-21T07:20:00Z',
            },
            output: [],
            messages: [],
            command: [],
            elapsed_ms: 15,
          },
        };
      }
      if (args.account_id === 'relay-modal-auto') {
        return {
          status: 200,
          body: {
            ok: true,
            exit_code: 0,
            data: {
              reachable: true,
              auth_ok: true,
              http_status: 200,
              latency_ms: 12,
              endpoint: 'https://modal-auto.example/v1/chat/completions',
              models_endpoint: 'https://modal-auto.example/v1/models',
              models: ['modal-auto-m1', 'modal-auto-m2'],
              error: null,
              note: 'ok',
              checked_at: '2026-12-21T07:20:00Z',
            },
            output: [],
            messages: [],
            command: [],
            elapsed_ms: 12,
          },
        };
      }
      return {
        status: 200,
        body: {
          ok: true,
          exit_code: 0,
          data: {
            reachable: true,
            auth_ok: true,
            http_status: 200,
            latency_ms: 20,
            endpoint: 'https://empty.example/v1/chat/completions',
            models_endpoint: 'https://empty.example/v1/models',
            models: [],
            error: null,
            note: '未开放 /v1/models',
            checked_at: '2026-12-21T07:20:00Z',
          },
          output: [],
          messages: [],
          command: [],
          elapsed_ms: 20,
        },
      };
    };

    setLiveClientForTests({
      get: async () => ({ ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 }),
      post: async () => ({ status: 200, body: { ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 } }),
      getRaw: async () => ({ status: 200, body: {} }),
      postRaw: async () => ({ status: 200, body: {} }),
    });

    const { container } = render(<RolesPage />);
    await settle();

    const quick = container.querySelector('section[aria-label="新手快速配置"]') as HTMLElement;
    expect(probeCalls).toEqual(['empty-top']);

    // 1. User explicitly collapses top 0-model editor; probing ANOTHER empty account in a row MUST NOT re-open it
    expect(quick.querySelector('input[aria-label="手动新增可选模型"]')).not.toBeNull();
    fireEvent.click(findButton(quick, '收起手动新增'));
    expect(quick.querySelector('input[aria-label="手动新增可选模型"]')).toBeNull();

    const contractRow = quick.querySelector('[data-quick-role="contract"]') as HTMLElement;
    fireEvent.change(contractRow.querySelector('select[aria-label="为合同端选择凭据或模式"]') as HTMLSelectElement, {
      target: { value: 'account:empty-other' },
    });
    await settle();
    expect(probeCalls).toEqual(['empty-top', 'empty-other']);
    expect(quick.querySelector('input[aria-label="手动新增可选模型"]')).toBeNull();

    // 2. Probing relay-prefixed normalizes bound planning_review model ('m1' -> 'custom-api/m1'),
    //    yet MUST NOT wipe the unsaved execution row draft!
    const execRow = quick.querySelector('[data-quick-role="execution"]') as HTMLElement;
    const execSource = execRow.querySelector('select[aria-label="为执行端选择凭据或模式"]') as HTMLSelectElement;
    fireEvent.change(execSource, { target: { value: 'account:relay-prefixed' } });
    await settle();
    expect(execSource.value).toBe('account:relay-prefixed');
    const execModel = execRow.querySelector('select[aria-label="为执行端选择模型"]') as HTMLSelectElement;
    expect(Array.from(execModel.options).map((o) => o.value)).toEqual(['custom-api/m1', 'm2']);
    expect(execModel.value).toBe('custom-api/m1');
    expect(within(execRow).getByRole('button', { name: '应用更改' })).toBeTruthy();

    // 3. Concurrent inline auto-probes: relay-fail rejects while relay-slow-ok succeeds -> neither draft nor spinner gets stuck
    fireEvent.change(execSource, { target: { value: 'account:relay-fail' } });
    fireEvent.change(contractRow.querySelector('select[aria-label="为合同端选择凭据或模式"]') as HTMLSelectElement, {
      target: { value: 'account:relay-slow-ok' },
    });
    await settle();
    expect(textOf(execRow)).toContain('正在读取可用模型…');
    expect(textOf(contractRow)).toContain('正在读取可用模型…');

    rejectFailProbe(new Error('ECONNREFUSED'));
    await settle();
    expect(textOf(execRow)).toContain('暂无可选模型（请先读取或新增）');
    expect(textOf(quick)).toContain('ECONNREFUSED');
    expect(textOf(contractRow)).toContain('正在读取可用模型…');

    resolveSlowOkProbe({
      status: 200,
      body: {
        ok: true,
        exit_code: 0,
        data: {
          reachable: true,
          auth_ok: true,
          http_status: 200,
          latency_ms: 40,
          endpoint: 'https://slow-ok.example/v1/chat/completions',
          models_endpoint: 'https://slow-ok.example/v1/models',
          models: ['slow-m1'],
          error: null,
          note: 'ok',
          checked_at: '2026-12-21T07:20:00Z',
        },
        output: [],
        messages: [],
        command: [],
        elapsed_ms: 40,
      },
    });
    await settle();
    expect(execSource.value).toBe('account:relay-fail');
    const contractModel = contractRow.querySelector('select[aria-label="为合同端选择模型"]') as HTMLSelectElement;
    expect(Array.from(contractModel.options).map((o) => o.value)).toEqual(['slow-m1']);
    expect(contractModel.value).toBe('slow-m1');
    expect(within(contractRow).getByRole('button', { name: '应用更改' })).toBeTruthy();

    // 4. Secondary ApplyAllRolesAction modal auto-probes unprobed empty account in live mode
    fireEvent.click(findButton(container, '一键全部复用'));
    await settle();
    const applyDlg = screen.getByRole('dialog');
    fireEvent.change(controlByLabel(applyDlg, '选择凭据或已有配置'), { target: { value: 'account:relay-modal-auto' } });
    await settle();
    expect(probeCalls).toContain('relay-modal-auto');
    expect((controlByLabel(applyDlg, '选择该凭据提供的模型') as HTMLSelectElement).value).toBe('modal-auto-m1');
    fireEvent.click(findButton(applyDlg, '取消'));
    await settle();
  });

  it('ProfileForm normalizes account provider alias, matches quizs archive, and updates auto-filled ID until manually edited', async () => {
    hoisted.overrides['getRuntimes'] = async () => ({
      ok: true,
      exit_code: 0,
      data: {
        runtimes: [
          { id: 'pi', adapter: 'pi' },
          { id: 'quizs-cli', adapter: 'quizs' },
        ],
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
        config_home: '/mock',
        accounts: [
          {
            account_id: 'DeepSeek_Main_01',
            provider: 'deepseek-api',
            auth_mode: 'api_key',
            status: 'active',
            default_model: 'deepseek-chat',
            has_secret: true,
            has_refresh_token: false,
          },
          {
            account_id: 'Step_Backup_02',
            provider: 'stepfun-api',
            auth_mode: 'api_key',
            status: 'active',
            default_model: 'step-5-preview',
            has_secret: true,
            has_refresh_token: false,
          },
        ],
      },
      output: [],
      messages: [],
      command: [],
      elapsed_ms: 1,
    });

    window.location.hash = '#/roles?quizs=ok';
    render(<NewProfileAction />);
    fireEvent.click(findButton(document, '新建 profile'));
    await settle();

    const dlg = screen.getByRole('dialog');
    // 1. Non-quizs runtime normalizes deepseek-api -> deepseek/deepseek-chat
    fireEvent.change(controlByLabel(dlg, '订阅账号（可选）'), { target: { value: 'DeepSeek_Main_01' } });
    expect((controlByLabel(dlg, 'ID') as HTMLInputElement).value).toBe('deepseek-main-01');
    expect((controlByLabel(dlg, '模型') as HTMLInputElement).value).toBe('deepseek/deepseek-chat');

    // Switching account before manual edit updates auto-suggested ID & model
    fireEvent.change(controlByLabel(dlg, '订阅账号（可选）'), { target: { value: 'Step_Backup_02' } });
    expect((controlByLabel(dlg, 'ID') as HTMLInputElement).value).toBe('step-backup-02');
    expect((controlByLabel(dlg, '模型') as HTMLInputElement).value).toBe('stepfun/step-5-preview');

    // 2. On quizs runtime with archive, selecting DeepSeek_Main_01 matches archive option deepseek/deepseek-chat
    fireEvent.change(controlByLabel(dlg, 'runtime'), { target: { value: 'quizs-cli' } });
    await settle();
    fireEvent.change(controlByLabel(dlg, '订阅账号（可选）'), { target: { value: 'DeepSeek_Main_01' } });
    expect((controlByLabel(dlg, '模型') as HTMLSelectElement).value).toBe('deepseek/deepseek-chat');
  });

  it('HubStatusPage explains seven endpoints/mailbox/owner, validates task/slug inline, and resets cleanly on cancel/reopen', async () => {
    const { container } = render(<HubStatusPage />);
    await settle();

    // Beginner guide open with plain-Chinese explanations & 9-step pipeline
    const guide = container.querySelector('details.hub-guide') as HTMLDetailsElement;
    expect(guide).not.toBeNull();
    expect(guide.open).toBe(true);
    expect(textOf(guide)).toContain('什么是「七端」？');
    expect(textOf(guide)).toContain('什么是「信箱」？');
    expect(textOf(guide)).toContain('什么是「站主」？');
    expect(textOf(guide)).toContain('独立复核裁判 JEV');
    expect(guide.querySelectorAll('.hub-pipeline__step')).toHaveLength(9);

    // Summary KPI strip + stage color legend (distinct from table .hub-cell)
    const summary = container.querySelector('.hub-summary') as HTMLElement;
    expect(summary).not.toBeNull();
    expect(textOf(summary)).toContain('发给你（站主）的未读信');
    const legend = container.querySelector('.hub-legend') as HTMLElement;
    expect(legend).not.toBeNull();
    expect(legend.querySelectorAll('.hub-legend__dot')).toHaveLength(6);
    expect(legend.querySelectorAll('.hub-cell')).toHaveLength(0);

    // Simplified 新建主任务… modal auto-suggests T073, validates task/slug, and resets cleanly on cancel + reopen
    fireEvent.click(findButton(container, '新建主任务…'));
    await settle();
    let dlg = screen.getByRole('dialog');
    let taskInput = controlByLabel(dlg, '任务编号') as HTMLInputElement;
    let slugInput = controlByLabel(dlg, '任务标识（slug）') as HTMLInputElement;
    let titleInput = controlByLabel(dlg, '任务标题') as HTMLInputElement;
    const advDetails = dlg.querySelector('details.tt-hub-wf__advanced') as HTMLDetailsElement;

    expect(taskInput.value).toBe('T073');
    expect(slugInput.value).toBe('task-t073');
    expect(advDetails).not.toBeNull();
    expect(advDetails.open).toBe(false);

    // Cancel after editing title, then reopen -> stale title must NOT linger with mismatched slug
    fireEvent.change(titleInput, { target: { value: 'Fix Auth Flow' } });
    expect(slugInput.value).toBe('fix-auth-flow');
    fireEvent.click(findButton(dlg, '取消'));
    await settle();

    fireEvent.click(findButton(container, '新建主任务…'));
    await settle();
    dlg = screen.getByRole('dialog');
    taskInput = controlByLabel(dlg, '任务编号') as HTMLInputElement;
    slugInput = controlByLabel(dlg, '任务标识（slug）') as HTMLInputElement;
    titleInput = controlByLabel(dlg, '任务标题') as HTMLInputElement;
    expect(titleInput.value).toBe('');
    expect(taskInput.value).toBe('T073');
    expect(slugInput.value).toBe('task-t073');

    // Client-side validation rejects invalid task/slug inline
    fireEvent.change(taskInput, { target: { value: 't073' } });
    fireEvent.change(dlg.querySelector('textarea') as HTMLTextAreaElement, { target: { value: '修复登录流程并补充测试' } });
    fireEvent.change(titleInput, { target: { value: '优化登录页面' } });
    expect(textOf(dlg)).toContain('编号格式需为大写 T 加 3~6 位数字');
    expect(findButton(dlg, '创建主任务').disabled).toBe(true);

    fireEvent.change(taskInput, { target: { value: 'T073' } });
    fireEvent.change(slugInput, { target: { value: '中文非法' } });
    expect(textOf(dlg)).toContain('只能用小写字母、数字和短横线');
    expect(findButton(dlg, '创建主任务').disabled).toBe(true);

    // Fix slug & submit
    fireEvent.change(slugInput, { target: { value: 'fix-auth-flow' } });
    expect(findButton(dlg, '创建主任务').disabled).toBe(false);
    fireEvent.click(findButton(dlg, '创建主任务'));
    await settle();
    expect(hoisted.spies['createHubTask']).toHaveBeenCalledWith(
      expect.objectContaining({
        task: 'T073',
        slug: 'fix-auth-flow',
        title: '优化登录页面',
        brief: '修复登录流程并补充测试',
      }),
    );
  });

  it('HubStatusPage empty state (0 tasks, 0 unread) still shows the visual 9-step beginner guide and SelfIteratePanel while preserving empty contract', async () => {
    window.location.hash = '#/hub?mock=empty';
    const { container } = render(<HubStatusPage />);
    await settle();

    expect(container.querySelector('[data-page-state="empty"]')).not.toBeNull();
    expect(container.querySelector('[data-page="hub"]')).toBeNull();
    expect(textOf(container.querySelector('.tt-empty__title'))).toBe('这个仓库还没有 hub 的主任务');
    const guide = container.querySelector('details.hub-guide') as HTMLDetailsElement;
    expect(guide).not.toBeNull();
    expect(guide.open).toBe(true);
    expect(guide.querySelectorAll('.hub-pipeline__step')).toHaveLength(9);

    // Self-iteration panel must remain accessible even before the first manual hub task is created
    const selfIterate = container.querySelector('section[aria-label="多轮自动闭环自我迭代"]') as HTMLElement;
    expect(selfIterate).not.toBeNull();
    expect(findButton(selfIterate, '启动自我迭代')).toBeTruthy();
    expect(findButton(selfIterate, '检查就绪状态')).toBeTruthy();
  });
});
