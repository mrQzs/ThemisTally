// JEV 决策端配置对话框测试（t104）：并行环境检测、doctor 作业轮询/取消、模式选择与 useWriteFlow 保存。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { JevConfigDialog, JevConfigAction } from '../src/writes/JevConfigDialog';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { Envelope } from '../src/api';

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

const { default: RolesPage } = await import('../src/pages/RolesPage');

const ok = <T,>(data: T): Envelope<T> => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 0 });

interface Call { path: string; body?: unknown; timeout?: number; }
const calls: { get: Call[]; post: Call[]; getRaw: Call[]; postRaw: Call[] } = { get: [], post: [], getRaw: [], postRaw: [] };

function resetCalls() {
  calls.get = []; calls.post = []; calls.getRaw = []; calls.postRaw = [];
}

async function settle() {
  await act(async () => { for (let i = 0; i < 16; i += 1) await Promise.resolve(); });
}

const CONFIG_DATA = {
  decisions: {
    mode: 'off',
    configured_mode: 'off',
    reason: 'marker',
    marker_present: true,
    model: null,
    base_url: null,
    points: [],
    env_var_name: 'TYPESAFE_API_KEY',
    battery_lock: 'ok',
    error: null,
  },
  keys: [],
};

const CONFIG_DATA_MISSING_CRED = {
  decisions: {
    mode: 'shadow',
    configured_mode: 'shadow',
    reason: 'configured',
    marker_present: false,
    model: 'jev-1.13.0',
    base_url: 'https://api.typesafe.ai:8443/v1',
    points: ['report-screen'],
    env_var_name: 'TYPESAFE_API_KEY',
    battery_lock: 'drift',
    error: null,
  },
  keys: [],
};

const SECRETS_DATA = {
  secrets: [
    { name: 'OTHER_KEY', source: 'env', used_by: [{ kind: 'runtime' }] },
  ],
};

const SECRETS_DATA_MATCH = {
  secrets: [
    { name: 'TYPESAFE_API_KEY', source: 'credential_store', used_by: [{ kind: 'decisions' }] },
  ],
};

function makeClient(overrides?: Partial<LiveClient>): LiveClient {
  return {
    get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
      calls.get.push({ path, timeout });
      return Promise.resolve(ok({}));
    }),
    post: vi.fn((path: string, body: unknown, timeout?: number) => {
      calls.post.push({ path, body, timeout });
      return Promise.resolve({ status: 200, body: ok(null) });
    }),
    getRaw: vi.fn((path: string, _q?: unknown, timeout?: number) => {
      calls.getRaw.push({ path, timeout });
      return Promise.resolve({ status: 200, body: {} });
    }),
    postRaw: vi.fn((path: string, body: unknown, timeout?: number) => {
      calls.postRaw.push({ path, body, timeout });
      return Promise.resolve({ status: 200, body: {} });
    }),
    ...overrides,
  };
}

beforeEach(() => {
  resetCalls();
  window.location.hash = '';
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
  Object.values(hoisted.spies).forEach((s) => s.mockClear());
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  window.location.hash = '';
  vi.restoreAllMocks();
});

describe('JEV 决策端配置对话框（t104）', () => {
  it('渲染 RolesPage 时，.tt-page__actions 中存在「JEV 决策端配置…」按钮，且 details.rl-advanced 默认折叠', async () => {
    hoisted.overrides['getRoles'] = async () => ({
      ok: true, exit_code: 0, data: { roles: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getProfiles'] = async () => ({
      ok: true, exit_code: 0, data: { profiles: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getPresets'] = async () => ({
      ok: true, exit_code: 0, data: { presets: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getHubRoles'] = async () => ({
      ok: true, exit_code: 0, data: { posts: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['listAccounts'] = async () => ({
      ok: true, exit_code: 0, data: { config_home: '/mock', accounts: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['listAccountProviders'] = async () => ({
      ok: true, exit_code: 0, data: { providers: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });
    hoisted.overrides['getQuizsLive'] = async () => ({
      ok: true, exit_code: 0, data: { live: [] }, output: [], messages: [], command: [], elapsed_ms: 1,
    });

    const { container } = render(<RolesPage />);
    await settle();

    const actions = container.querySelector('.tt-page__actions');
    expect(actions).toBeTruthy();
    const jevButton = Array.from(actions!.querySelectorAll('button')).find((b) => b.textContent?.includes('JEV 决策端配置…'));
    expect(jevButton).toBeTruthy();

    const adv = container.querySelector('details.rl-advanced') as HTMLDetailsElement;
    expect(adv).toBeTruthy();
    expect(adv.open).toBe(false);
  });

  it('打开弹窗自动并行发 GET /api/v1/config（时限 30）与 GET /api/v1/secrets（时限 120），渲染四组清单与徽章', async () => {
    const client = makeClient({
      get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.get.push({ path, timeout });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await settle();

    expect(calls.get.map((c) => c.path).sort()).toEqual(['/api/v1/config', '/api/v1/secrets']);
    expect(calls.get.find((c) => c.path === '/api/v1/config')?.timeout).toBe(30);
    expect(calls.get.find((c) => c.path === '/api/v1/secrets')?.timeout).toBe(120);

    expect(screen.getByText('当前生效模式')).toBeTruthy();
    expect(screen.getByText('配置的模式')).toBeTruthy();
    expect(screen.getByText('未生效原因')).toBeTruthy();
    expect(screen.getByText('凭据变量')).toBeTruthy();
    expect(screen.getByText('凭据状态')).toBeTruthy();
    expect(screen.getByText('停用标记')).toBeTruthy();
    expect(screen.getByText('电池锁')).toBeTruthy();
    expect(screen.getByText('模型')).toBeTruthy();
    expect(screen.getByText('端点')).toBeTruthy();
    expect(screen.getByText('决策点')).toBeTruthy();

    expect(screen.getByText('已拦截')).toBeTruthy();
    expect(screen.getByText('存在 .agent/DECISIONS_OFF 标记')).toBeTruthy();
    expect(screen.getByText('已停用')).toBeTruthy();
    const normalElements = screen.getAllByText('正常');
    expect(normalElements.length).toBeGreaterThanOrEqual(1);
    const weiluruElements = screen.getAllByText('未录入');
    expect(weiluruElements.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: '前往凭据页配置' })).toBeTruthy();
  });

  it('点「前往凭据页配置」后 hash 变为 #/secrets 且弹窗关闭；电池锁 drift 显示「告警」；marker_present false 显示「没有停用标记」', async () => {
    const client = makeClient({
      get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.get.push({ path, timeout });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA_MISSING_CRED));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await settle();

    expect(screen.getByText('没有停用标记')).toBeTruthy();
    expect(screen.getByText('告警')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '前往凭据页配置' }));
    expect(window.location.hash).toBe('#/secrets');
    expect(onClose).toHaveBeenCalled();
  });

  it('点「重新检测」后再各发一次 GET /api/v1/config 与 GET /api/v1/secrets（总数各 2 次）', async () => {
    const client = makeClient({
      get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.get.push({ path, timeout });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA_MATCH));
        return Promise.resolve(ok({}));
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await waitFor(() => {
      expect(calls.get.filter((c) => c.path === '/api/v1/config').length).toBe(1);
    });
    await settle();
    expect(calls.get.filter((c) => c.path === '/api/v1/secrets').length).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: '重新检测' }));
    await waitFor(() => {
      expect(screen.queryByText('正在检测环境…')).toBeTruthy();
    });
    await settle();

    expect(calls.get.filter((c) => c.path === '/api/v1/config').length).toBe(2);
    expect(calls.get.filter((c) => c.path === '/api/v1/secrets').length).toBe(2);
  });

  it('点「运行环境诊断」发 POST /api/v1/jobs 正文恰 { kind: "doctor" }，500ms 轮询到终态显示「通过」与输出摘要', async () => {
    vi.useFakeTimers();
    try {
    let getRawCallCount = 0;
    const client = makeClient({
      get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.get.push({ path, timeout });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
      postRaw: vi.fn((path: string, body: unknown, timeout?: number) => {
        calls.postRaw.push({ path, body, timeout });
        if (path === '/api/v1/jobs') {
          return Promise.resolve({
            status: 201,
            body: {
              id: 'job-doc-1',
              kind: 'doctor',
              state: 'queued',
              reason: null,
              created_ms: 1000,
              started_ms: null,
              finished_ms: null,
              envelope: null,
            },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
      getRaw: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.getRaw.push({ path, timeout });
        if (path.startsWith('/api/v1/jobs/')) {
          getRawCallCount++;
          const state = getRawCallCount === 1 ? 'running' : 'succeeded';
          return Promise.resolve({
            status: 200,
            body: {
              id: 'job-doc-1',
              kind: 'doctor',
              state,
              reason: null,
              created_ms: 1000,
              started_ms: state === 'running' ? null : 1100,
              finished_ms: state === 'succeeded' ? 1500 : null,
              envelope: state === 'succeeded' ? {
                ok: true,
                exit_code: 0,
                data: { ready: true, roles: ['execution'] },
                output: ['诊断完成，所有检查通过'],
                messages: [],
                command: ['config', 'doctor', '--json'],
                elapsed_ms: 400,
              } : null,
            },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: '运行环境诊断' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();
    
    // 推进 500ms 后检查轮询次数
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await settle();
    const getRawCallsAt500ms = calls.getRaw.filter((c) => c.path.startsWith('/api/v1/jobs/')).length;
    expect(getRawCallsAt500ms).toBeGreaterThanOrEqual(1);
    
    // 再推进 500ms（总计 1000ms）后检查轮询次数
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await settle();
    const getRawCallsAt1000ms = calls.getRaw.filter((c) => c.path.startsWith('/api/v1/jobs/')).length;
    expect(getRawCallsAt1000ms).toBeGreaterThanOrEqual(2);

    const jobPost = calls.postRaw.find((c) => c.path === '/api/v1/jobs');
    expect(jobPost).toBeTruthy();
    expect(jobPost?.body).toEqual({ kind: 'doctor' });

    expect(calls.getRaw.some((c) => c.path.startsWith('/api/v1/jobs/'))).toBeTruthy();
    expect(screen.getByText('通过')).toBeTruthy();
    expect(screen.getByText('诊断完成，所有检查通过')).toBeTruthy();

    } finally { vi.useRealTimers(); }
  });

  it('运行中可「取消诊断」调 POST /api/v1/jobs/<id>/cancel 正文 {} 并显示「已取消」', async () => {
    vi.useFakeTimers();
    try {
    const client = makeClient({
      get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.get.push({ path, timeout });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
      postRaw: vi.fn((path: string, body: unknown, timeout?: number) => {
        calls.postRaw.push({ path, body, timeout });
        if (path === '/api/v1/jobs') {
          return Promise.resolve({
            status: 201,
            body: { id: 'job-doc-2', kind: 'doctor', state: 'running', reason: null, created_ms: 1000, started_ms: 1100, finished_ms: null, envelope: null },
          });
        }
        if (path === '/api/v1/jobs/job-doc-2/cancel') {
          return Promise.resolve({
            status: 200,
            body: { id: 'job-doc-2', kind: 'doctor', state: 'cancelled', reason: null, created_ms: 1000, started_ms: 1100, finished_ms: 2000, envelope: null },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
      getRaw: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.getRaw.push({ path, timeout });
        if (path.startsWith('/api/v1/jobs/')) {
          return Promise.resolve({
            status: 200,
            body: { id: 'job-doc-2', kind: 'doctor', state: 'running', reason: null, created_ms: 1000, started_ms: 1100, finished_ms: null, envelope: null },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: '运行环境诊断' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    expect(screen.getByText('检测中')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '取消诊断' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    const cancelCall = calls.postRaw.find((c) => c.path === '/api/v1/jobs/job-doc-2/cancel');
    expect(cancelCall).toBeTruthy();
    expect(cancelCall?.body).toEqual({});
    expect(screen.getByText('已取消')).toBeTruthy();

    } finally { vi.useRealTimers(); }
  });

  it('关框/卸载后 getRaw 轮询次数不再增加', async () => {
    vi.useFakeTimers();
    const client = makeClient({
      get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.get.push({ path, timeout });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
      postRaw: vi.fn((path: string, body: unknown, timeout?: number) => {
        calls.postRaw.push({ path, body, timeout });
        if (path === '/api/v1/jobs') {
          return Promise.resolve({
            status: 201,
            body: { id: 'job-doc-3', kind: 'doctor', state: 'running', reason: null, created_ms: 1000, started_ms: 1100, finished_ms: null, envelope: null },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
      getRaw: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.getRaw.push({ path, timeout });
        return Promise.resolve({
          status: 200,
          body: { id: 'job-doc-3', kind: 'doctor', state: 'running', reason: null, created_ms: 1000, started_ms: 1100, finished_ms: null, envelope: null },
        });
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: '运行环境诊断' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await settle();

    const before = calls.getRaw.filter((c) => c.path.startsWith('/api/v1/jobs/')).length;
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    const after = calls.getRaw.filter((c) => c.path.startsWith('/api/v1/jobs/')).length;
    expect(after).toBe(before);

    vi.useRealTimers();
  });

  it('选 shadow 模式后点「保存配置」经 useWriteFlow 发 preview + setDecisionsMode，成功后刷新环境检测并调 reload 一次', async () => {
    let configRefreshCount = 0;
    const client = makeClient({
      get: vi.fn((path: string, _q?: unknown, timeout?: number) => {
        calls.get.push({ path, timeout });
        if (path === '/api/v1/config') {
          configRefreshCount++;
          return Promise.resolve(ok({ ...CONFIG_DATA, decisions: { ...CONFIG_DATA.decisions, mode: 'shadow', configured_mode: 'shadow', reason: 'configured', marker_present: false } }));
        }
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
      post: vi.fn((path: string, body: unknown, timeout?: number) => {
        calls.post.push({ path, body, timeout });
        if (path === '/api/v1/preview') {
          const b = body as { action: string; args: { mode: string } };
          expect(b.action).toBe('config.decisions');
          expect(b.args.mode).toBe('shadow');
          return Promise.resolve({
            status: 200,
            body: ok({
              confirmation: 'confirm-shadow-1',
              needs_yes: false,
              warnings: [],
              running_attempts: [],
              binding_changes: [],
              resources: [],
              notes: [],
              command: ['config', 'decisions', '--mode', 'shadow', '--dry-run', '--json'],
              hub_changes: [],
              running_turns: [],
            }),
          });
        }
        if (path === '/api/v1/config/decisions') {
          const b = body as { mode: string; confirmation: string };
          expect(b.mode).toBe('shadow');
          expect(b.confirmation).toBe('confirm-shadow-1');
          return Promise.resolve({ status: 200, body: ok(null) });
        }
        return Promise.resolve({ status: 200, body: ok(null) });
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await settle();

    expect(configRefreshCount).toBe(1);

    const selectEl = screen.getByLabelText('决策端模式');
    fireEvent.change(selectEl, { target: { value: 'shadow' } });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await settle();

    await waitFor(() => {
      expect(calls.post.some((c) => c.path === '/api/v1/config/decisions')).toBeTruthy();
    });
    await settle();

    expect(configRefreshCount).toBeGreaterThanOrEqual(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('诊断成功时 output+messages 逐行显示', async () => {
    vi.useFakeTimers();
    try {
    let getRawCallCount = 0;
    const client = makeClient({
      get: vi.fn((path: string) => {
        calls.get.push({ path });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
      postRaw: vi.fn((path: string, body: unknown) => {
        calls.postRaw.push({ path, body });
        if (path === '/api/v1/jobs') {
          return Promise.resolve({
            status: 201,
            body: { id: 'job-lines', kind: 'doctor', state: 'queued', reason: null, created_ms: 1000, started_ms: null, finished_ms: null, envelope: null },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
      getRaw: vi.fn((path: string) => {
        calls.getRaw.push({ path });
        if (path.startsWith('/api/v1/jobs/')) {
          getRawCallCount++;
          const state = getRawCallCount === 1 ? 'running' : 'succeeded';
          return Promise.resolve({
            status: 200,
            body: {
              id: 'job-lines',
              kind: 'doctor',
              state,
              reason: null,
              created_ms: 1000,
              started_ms: state === 'running' ? null : 1100,
              finished_ms: state === 'succeeded' ? 1500 : null,
              envelope: state === 'succeeded' ? {
                ok: true,
                exit_code: 0,
                data: { ready: true },
                output: ['line-alpha', 'line-beta'],
                messages: ['msg-gamma'],
                command: ['config', 'doctor', '--json'],
                elapsed_ms: 400,
              } : null,
            },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: '运行环境诊断' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await settle();

    expect(screen.getByText('通过')).toBeTruthy();
    const outputEl = document.querySelector('.jev-diag__output');
    expect(outputEl).toBeTruthy();
    const text = outputEl!.textContent || '';
    expect(text).toContain('line-alpha');
    expect(text).toContain('line-beta');
    expect(text).toContain('msg-gamma');

    } finally { vi.useRealTimers(); }
  });

  it('诊断成功时 output+messages 都空但 data 非空，显示 JSON', async () => {
    vi.useFakeTimers();
    try {
    let getRawCallCount = 0;
    const client = makeClient({
      get: vi.fn((path: string) => {
        calls.get.push({ path });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
      postRaw: vi.fn((path: string, body: unknown) => {
        calls.postRaw.push({ path, body });
        if (path === '/api/v1/jobs') {
          return Promise.resolve({
            status: 201,
            body: { id: 'job-json', kind: 'doctor', state: 'queued', reason: null, created_ms: 1000, started_ms: null, finished_ms: null, envelope: null },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
      getRaw: vi.fn((path: string) => {
        calls.getRaw.push({ path });
        if (path.startsWith('/api/v1/jobs/')) {
          getRawCallCount++;
          const state = getRawCallCount === 1 ? 'running' : 'succeeded';
          return Promise.resolve({
            status: 200,
            body: {
              id: 'job-json',
              kind: 'doctor',
              state,
              reason: null,
              created_ms: 1000,
              started_ms: state === 'running' ? null : 1100,
              finished_ms: state === 'succeeded' ? 1500 : null,
              envelope: state === 'succeeded' ? {
                ok: true,
                exit_code: 0,
                data: { ready: true, roles: ['execution'] },
                output: [],
                messages: [],
                command: ['config', 'doctor', '--json'],
                elapsed_ms: 400,
              } : null,
            },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: '运行环境诊断' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await settle();

    expect(screen.getByText('通过')).toBeTruthy();
    const outputEl = document.querySelector('.jev-diag__output');
    expect(outputEl).toBeTruthy();
    const text = outputEl!.textContent || '';
    expect(text).toContain('"ready"');
    expect(text).toContain('"roles"');

    } finally { vi.useRealTimers(); }
  });

  it('诊断成功时 output+messages+data 全空，显示「（诊断没有输出）」', async () => {
    vi.useFakeTimers();
    try {
    let getRawCallCount = 0;
    const client = makeClient({
      get: vi.fn((path: string) => {
        calls.get.push({ path });
        if (path === '/api/v1/config') return Promise.resolve(ok(CONFIG_DATA));
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
      postRaw: vi.fn((path: string, body: unknown) => {
        calls.postRaw.push({ path, body });
        if (path === '/api/v1/jobs') {
          return Promise.resolve({
            status: 201,
            body: { id: 'job-empty', kind: 'doctor', state: 'queued', reason: null, created_ms: 1000, started_ms: null, finished_ms: null, envelope: null },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
      getRaw: vi.fn((path: string) => {
        calls.getRaw.push({ path });
        if (path.startsWith('/api/v1/jobs/')) {
          getRawCallCount++;
          const state = getRawCallCount === 1 ? 'running' : 'succeeded';
          return Promise.resolve({
            status: 200,
            body: {
              id: 'job-empty',
              kind: 'doctor',
              state,
              reason: null,
              created_ms: 1000,
              started_ms: state === 'running' ? null : 1100,
              finished_ms: state === 'succeeded' ? 1500 : null,
              envelope: state === 'succeeded' ? {
                ok: true,
                exit_code: 0,
                data: null,
                output: [],
                messages: [],
                command: ['config', 'doctor', '--json'],
                elapsed_ms: 400,
              } : null,
            },
          });
        }
        return Promise.resolve({ status: 200, body: {} });
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();

    fireEvent.click(screen.getByRole('button', { name: '运行环境诊断' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await settle();

    expect(screen.getByText('通过')).toBeTruthy();
    expect(screen.getByText('（诊断没有输出）')).toBeTruthy();

    } finally { vi.useRealTimers(); }
  });

  it('重新检测后第二次响应提供可区分的清单值并断言回应后更新', async () => {
    let configCallCount = 0;
    const client = makeClient({
      get: vi.fn((path: string) => {
        calls.get.push({ path });
        if (path === '/api/v1/config') {
          configCallCount++;
          if (configCallCount === 1) {
            return Promise.resolve(ok(CONFIG_DATA));
          }
          return Promise.resolve(ok({
            decisions: {
              mode: 'on',
              configured_mode: 'on',
              reason: 'configured',
              marker_present: false,
              model: 'jev-model-v2',
              base_url: 'https://api.typesafe.ai:8443/v2',
              points: ['report-screen', 'code-review'],
              env_var_name: 'TYPESAFE_API_KEY',
              battery_lock: 'ok',
              error: null,
            },
            keys: [],
          }));
        }
        if (path === '/api/v1/secrets') return Promise.resolve(ok(SECRETS_DATA));
        return Promise.resolve(ok({}));
      }),
    });
    setLiveClientForTests(client);

    const onClose = vi.fn();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(<JevConfigDialog onClose={onClose} reload={reload} />);
    await settle();

    expect(screen.getByText('存在 .agent/DECISIONS_OFF 标记')).toBeTruthy();
    expect(screen.getByText('已停用')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重新检测' }));
    await waitFor(() => {
      expect(screen.queryByText('正在检测环境…')).toBeTruthy();
    });
    await settle();

    const markerRow = screen.getByText('停用标记').closest('.jev-row') as HTMLElement;
    expect(markerRow).toBeTruthy();
    expect(within(markerRow).getByText('没有停用标记')).toBeTruthy();
    expect(within(markerRow).getByText('正常')).toBeTruthy();
    expect(screen.getByText('jev-model-v2')).toBeTruthy();
  });
});
