import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../src/api';
import { setLiveClientForTests } from '../src/live/mode';
import { firstRunModel } from '../src/shellpages/firstRunModel';
import { FirstRunView } from '../src/shellpages/FirstRunView';
import { ServiceStatusView } from '../src/shellpages/ServiceStatusView';
import { isStandaloneShellSettings } from '../src/shellpages/shellWindowRoute';
import type { ShellState, ThemisShell } from '../src/shellpages/themisShell';

vi.mock('../src/api', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(actual)) {
    out[k] = typeof actual[k] === 'function' ? vi.fn(actual[k] as (...args: unknown[]) => unknown) : actual[k];
  }
  return out;
});

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

function textOf(el: Element | null): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}

function makeBaseState(over: Partial<ShellState> = {}): ShellState {
  return {
    app: { version: '0.0.0', homepage: 'https://github.com/mrQzs/ThemisTally' },
    settings: {
      repos: [
        { id: 'demo-repo', name: 'demo-repo', path: 'C:/Projects/demo-repo', lastOpened: '2026-10-18T09:41:07' },
        { id: 'picked-repo', name: 'picked-repo', path: 'C:/Projects/picked-repo', lastOpened: null },
      ],
      currentRepo: 'demo-repo',
      transcriptDirs: [],
      theme: 'dark',
      density: 'standard',
    },
    currentRepoCheck: 'ok',
    python: { status: 'ok', source: 'auto', path: 'C:/Python313/python.exe', version: '3.13.1' },
    kit: { status: 'ok', source: 'repo', path: '.agent/kit', version: '2.12.0' },
    service: { kind: 'idle' },
    ...over,
  };
}

beforeEach(() => {
  window.location.hash = '';
  for (const k of Object.keys(api)) {
    const fn = (api as Record<string, unknown>)[k];
    if (vi.isMockFunction(fn)) fn.mockClear();
  }
});

afterEach(async () => {
  cleanup();
  setLiveClientForTests(undefined);
  delete (window as unknown as { themisHost?: unknown }).themisHost;
  delete (window as unknown as { themisShell?: unknown }).themisShell;
  const sc = await import('../src/shellpages/shellContext');
  sc.resetShellStubs();
  const sb = await import('../src/shellpages/shellBridge');
  sb.resetShellBridge();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.location.hash = '';
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-density');
});

describe('R1#2 独立外壳设置窗口识别与渲染', () => {
  it('isStandaloneShellSettings 只在 protocol === "themis-shell:" && pageId === "settings" 返回 true', () => {
    expect(isStandaloneShellSettings('themis-shell:', 'settings')).toBe(true);
    expect(isStandaloneShellSettings('http:', 'settings')).toBe(false);
    expect(isStandaloneShellSettings('https:', 'settings')).toBe(false);
    expect(isStandaloneShellSettings('file:', 'settings')).toBe(false);
    expect(isStandaloneShellSettings('themis-shell:', 'overview')).toBe(false);
    expect(isStandaloneShellSettings('themis-shell:', 'first-run')).toBe(false);
    expect(isStandaloneShellSettings('themis-shell:', '')).toBe(false);
  });

  it('themis-shell: 协议下的 #/settings 渲染独立设置外壳：无 TabBar、无 ConnectionPill、无 API 请求', async () => {
    const jsdomEnv = (globalThis as unknown as { jsdom?: { reconfigure: (opts: { url: string }) => void } }).jsdom;
    const origUrl = window.location.href;
    let restoredByJsdom = false;
    if (jsdomEnv && typeof jsdomEnv.reconfigure === 'function') {
      jsdomEnv.reconfigure({ url: 'themis-shell://app/index.html#/settings?shell=ready' });
      restoredByJsdom = true;
    } else {
      const realLoc = window.location;
      const fakeLoc = {
        protocol: 'themis-shell:',
        hash: '#/settings?shell=ready',
        href: 'themis-shell://app/index.html#/settings?shell=ready',
        search: '',
        pathname: '/index.html',
        host: 'app',
        hostname: 'app',
        origin: 'themis-shell://app',
      };
      vi.spyOn(window, 'location', 'get').mockReturnValue(fakeLoc as unknown as Location);
      expect(window.location.protocol).toBe('themis-shell:');
      expect(realLoc).toBeTruthy();
    }

    try {
      setLiveClientForTests({
        get: vi.fn(() => Promise.reject(new Error('should not call api'))),
        post: vi.fn(() => Promise.reject(new Error('should not call api'))),
        getRaw: vi.fn(() => Promise.reject(new Error('should not call api'))),
        postRaw: vi.fn(() => Promise.reject(new Error('should not call api'))),
      });
      const App = (await import('../src/App')).default;
      const { container } = render(<App />);
      await settle();

      const shellWin = container.querySelector('[data-shell-window="settings"]');
      expect(shellWin).not.toBeNull();
      expect(container.querySelector('.tt-shell-bar')?.textContent).toContain('Themis Tally · 设置');
      expect(container.querySelector('.tt-shell-main--settings.tt-content')).not.toBeNull();
      expect(container.querySelector('nav[aria-label="主导航"]')).toBeNull();
      expect(container.querySelector('[data-tab]')).toBeNull();
      expect(container.querySelector('.tt-pill')).toBeNull();
      expect(container.querySelector('button[title="切换仓库"]')).toBeNull();
      expect(textOf(container.querySelector('h1'))).toBe('设置');
      expect(container.querySelector('[data-page="settings"]')).not.toBeNull();

      const apiCalled = Object.keys(api).filter((k) => {
        const fn = (api as Record<string, unknown>)[k];
        return vi.isMockFunction(fn) && fn.mock.calls.length > 0;
      });
      expect(apiCalled).toEqual([]);
    } finally {
      if (restoredByJsdom && jsdomEnv) {
        jsdomEnv.reconfigure({ url: origUrl });
      }
    }
  });
});

describe('R1#1 HostSettingsPage 使用设计系统组件', () => {
  it('渲染 Card、primary Button，失败时用 danger Banner 展示 reason', async () => {
    let answer: { ok: boolean; reason?: string } = { ok: true };
    const openSettings = vi.fn(async () => answer);
    (window as unknown as { themisHost?: unknown }).themisHost = { openSettings };
    window.location.hash = '#/settings';
    const SettingsPage = (await import('../src/pages/SettingsPage')).default;
    const { container } = render(<SettingsPage />);
    await settle();

    const card = container.querySelector('.tt-card.tt-host-settings');
    expect(card).not.toBeNull();
    const btn = card!.querySelector('button.tt-btn.tt-btn--primary.tt-btn--md') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(textOf(btn)).toBe('打开设置');
    expect(container.querySelector('.tt-banner')).toBeNull();

    answer = { ok: false, reason: 'unavailable' };
    fireEvent.click(btn!);
    await settle();

    const banner = card!.querySelector('.tt-banner.tt-banner--danger[role="alert"]');
    expect(banner).not.toBeNull();
    expect(textOf(banner)).toContain('打开设置失败：unavailable');
  });
});

describe('R3#3 ServiceStatusView 返回选择仓库', () => {
  it('渲染 [返回选择仓库] ghost 按钮并在点击时跳往 /first-run', async () => {
    const shell: ThemisShell = {
      getState: vi.fn(async () => makeBaseState({ service: { kind: 'exited', repo: 'demo-repo', exitCode: 3, at: Date.now() } })),
      pickRepo: vi.fn(async () => ({ kind: 'cancelled' })),
      pickPython: vi.fn(async () => ({ kind: 'cancelled' })),
      pickKit: vi.fn(async () => ({ kind: 'cancelled' })),
      pickTranscriptDir: vi.fn(async () => ({ kind: 'cancelled' })),
      saveSettings: vi.fn(async () => makeBaseState()),
      startService: vi.fn(async () => undefined),
      restartService: vi.fn(async () => undefined),
      openExternal: vi.fn(async () => undefined),
      on: vi.fn(() => () => {}),
    };
    const navigate = vi.fn();
    const { container } = render(<ServiceStatusView shell={shell} navigate={navigate} />);
    await settle();

    const backBtn = Array.from(container.querySelectorAll('button')).find((b) => textOf(b) === '返回选择仓库');
    expect(backBtn).toBeTruthy();
    expect(backBtn!.classList.contains('tt-btn--ghost')).toBe(true);
    fireEvent.click(backBtn!);
    expect(navigate).toHaveBeenCalledWith('/first-run');
  });
});

describe('R3#3 FirstRunModel 与 FirstRunView 恢复路径', () => {
  it('firstRunModel：saved pick 带 action="change"，他仓 stale exited 视作等待启动，__global__ 服务不被 currentRepo 掩盖', () => {
    const crashedState = makeBaseState({
      service: { kind: 'exited', repo: 'demo-repo', exitCode: 3, at: 1000 },
    });
    const mPicked = firstRunModel(crashedState, {
      repo: { kind: 'saved', id: 'picked-repo', path: 'C:/Projects/picked-repo', state: crashedState },
    });
    expect(mPicked.steps[0].action).toBe('change');
    expect(mPicked.repoToStart).toBe('picked-repo');
    expect(mPicked.steps[3].status).toBe('wait');
    expect(mPicked.steps[3].value).toBe('等待启动');
    expect(mPicked.steps[3].error).toBeUndefined();

    const globalStarting = makeBaseState({
      service: { kind: 'starting', repo: '__global__' },
    });
    const mGlobal = firstRunModel(globalStarting, {});
    expect(mGlobal.steps[0].value).toBe('全局配置模式（暂不绑定仓库）');
    expect(mGlobal.repoToStart).toBe('__global__');
    expect(mGlobal.steps[3].status).toBe('starting');
  });

  it('FirstRunView：从 demo-repo exited 切到新仓库或 __global__ 时立即自动启动，且 shellError 支持重试与关闭', async () => {
    let listener: ((svc: ShellState['service']) => void) | null = null;
    const crashed = makeBaseState({
      service: { kind: 'exited', repo: 'demo-repo', exitCode: 3, at: Date.now() },
    });
    let failStart = true;
    const startCalls: string[] = [];

    const shell: ThemisShell = {
      getState: vi.fn(async () => crashed),
      pickRepo: vi.fn(async () => ({
        kind: 'saved' as const,
        id: 'picked-repo',
        path: 'C:/Projects/picked-repo',
        state: crashed,
      })),
      pickPython: vi.fn(async () => ({ kind: 'cancelled' })),
      pickKit: vi.fn(async () => ({ kind: 'cancelled' })),
      pickTranscriptDir: vi.fn(async () => ({ kind: 'cancelled' })),
      saveSettings: vi.fn(async () => crashed),
      startService: vi.fn(async (repo: string) => {
        startCalls.push(repo);
        if (failStart) throw new Error('启动超时');
        listener?.({ kind: 'running', repo, pid: 4242, startedAt: '2026-10-18T10:00:00Z' });
      }),
      restartService: vi.fn(async () => undefined),
      openExternal: vi.fn(async () => undefined),
      on: vi.fn((_ev, fn) => {
        listener = fn;
        return () => {
          listener = null;
        };
      }),
    };
    const navigate = vi.fn();

    const { container, unmount } = render(<FirstRunView shell={shell} navigate={navigate} />);
    await settle();

    // 停在 demo-repo 的 exited 状态时不自动重启 demo-repo
    expect(startCalls).toEqual([]);
    expect((container.querySelector('[data-step="4"]') as HTMLElement).getAttribute('data-status')).toBe('fail');

    // 换一个仓库：立即自动调用 startService('picked-repo')，先失败并显示带 [重试] / [关闭] 的 shellError
    const changeBtn = Array.from(container.querySelectorAll('button')).find((b) => textOf(b) === '更换…')!;
    fireEvent.click(changeBtn);
    await settle();
    expect(startCalls).toEqual(['picked-repo']);
    const errWrap = container.querySelector('.tt-fr__err-wrap') as HTMLElement;
    expect(errWrap).not.toBeNull();
    const shellErrAlert = errWrap.querySelector('.tt-fr__err[role="alert"]');
    expect(shellErrAlert).not.toBeNull();
    expect(textOf(shellErrAlert)).toBe('启动超时');

    // 点 [关闭] 清除错误框
    const dismissBtn = Array.from(errWrap.querySelectorAll('button')).find((b) => textOf(b) === '关闭')!;
    fireEvent.click(dismissBtn);
    await settle();
    expect(container.querySelector('.tt-fr__err-wrap')).toBeNull();

    // 切换到全局配置模式：触发 startService('__global__')，再次出错后点 [重试] 成功进入 running
    const globalBtn = Array.from(container.querySelectorAll('button')).find((b) => textOf(b) === '暂不选择仓库，先配置账号与模型')!;
    fireEvent.click(globalBtn);
    await settle();
    expect(startCalls).toEqual(['picked-repo', '__global__']);
    const errWrap2 = container.querySelector('.tt-fr__err-wrap') as HTMLElement;
    expect(errWrap2).not.toBeNull();
    const errAlert2 = errWrap2.querySelector('.tt-fr__err[role="alert"]');
    expect(textOf(errAlert2)).toBe('启动超时');

    failStart = false;
    const retryBtn = Array.from(errWrap2.querySelectorAll('button')).find((b) => textOf(b) === '重试')!;
    fireEvent.click(retryBtn);
    await settle();
    expect(startCalls).toEqual(['picked-repo', '__global__', '__global__']);
    expect((container.querySelector('[data-step="4"]') as HTMLElement).getAttribute('data-status')).toBe('pass');
    const enterBtn = Array.from(container.querySelectorAll('button')).find((b) => textOf(b) === '进入') as HTMLButtonElement;
    expect(enterBtn.disabled).toBe(false);
    unmount();
  });
});
