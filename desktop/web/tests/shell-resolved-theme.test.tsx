// 标题栏主题触发钮显示**实际生效**的暗/亮（T069）：偏好是跟随系统时按 (prefers-color-scheme: light) 解析并订阅
// 其变化；偏好改成暗/亮或组件卸载时退订；偏好不是跟随系统时一次都不订阅；没有可调用的 matchMedia 时按暗、不抛错。
// 假 matchMedia 只装在本文件里（vi.stubGlobal），afterEach 里还原；菜单三项与单选勾仍按偏好。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { TitleBar } from '../src/shell/TitleBar';
import { MoonIcon, SunIcon } from '../src/icons/frame';

interface FakeMedia {
  media: string;
  readonly matches: boolean;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

// 假 matchMedia：按查询串缓存同一个媒体查询对象（订阅与退订要落在同一个对象上），matches 可改，change 监听记账。
function installMedia(initial: boolean) {
  const state = { matches: initial, queries: [] as string[] };
  const listeners = new Set<() => void>();
  const cache = new Map<string, FakeMedia>();
  const media = (query: string): FakeMedia => {
    state.queries.push(query);
    const hit = cache.get(query);
    if (hit) return hit;
    const mql: FakeMedia = {
      media: query,
      get matches() {
        return state.matches;
      },
      addEventListener(type, listener) {
        if (type === 'change') listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type === 'change') listeners.delete(listener);
      },
    };
    cache.set(query, mql);
    return mql;
  };
  return {
    state,
    media,
    listenerCount: () => listeners.size,
    setMatches(next: boolean) {
      state.matches = next;
      act(() => {
        for (const listener of Array.from(listeners)) listener();
      });
    },
  };
}

function themeTrigger(): HTMLButtonElement {
  const hit = (Array.from(document.querySelectorAll('button')) as HTMLButtonElement[]).find(
    (b) => (b.getAttribute('aria-label') || '').indexOf('主题：') === 0,
  );
  expect(hit, '找不到主题触发钮').toBeTruthy();
  return hit as HTMLButtonElement;
}

function iconHtmlOf(node: ParentNode): string {
  const svg = node.querySelector('svg');
  expect(svg, '触发钮里应有图标').toBeTruthy();
  return (svg as SVGElement).outerHTML;
}

function refIconHtml(Icon: (props: { width: number; height: number }) => JSX.Element): string {
  const out = render(<Icon width={16} height={16} />);
  const html = iconHtmlOf(out.container);
  out.unmount();
  return html;
}

// 打开主题菜单，取带勾那一项的文字（菜单仍按偏好带勾，不按实际生效）。
function checkedMenuLabel(): string {
  fireEvent.click(themeTrigger());
  const menu = document.querySelector('[role="menu"]');
  expect(menu, '主题菜单应开着').toBeTruthy();
  const checked = (menu as HTMLElement).querySelector('[aria-checked="true"]');
  expect(checked, '菜单里应有一项带勾').toBeTruthy();
  return ((checked as HTMLElement).textContent || '').replace(/\s+/g, '');
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('标题栏主题触发钮：实际生效的暗/亮', () => {
  it('跟随系统 + 系统亮：名称「主题：亮」、图标是 SunIcon；菜单里带勾的仍是「跟随系统」', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(m.state.queries.length, '跟随系统要查媒体查询').toBeGreaterThan(0);
    expect(m.state.queries.every((q) => q === '(prefers-color-scheme: light)')).toBe(true);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：亮');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(SunIcon));
    expect(checkedMenuLabel()).toBe('跟随系统');
    r.unmount();
  });

  it('跟随系统 + 系统暗：名称「主题：暗」、图标是 MoonIcon；菜单里带勾的仍是「跟随系统」', () => {
    const m = installMedia(false);
    vi.stubGlobal('matchMedia', m.media);
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(MoonIcon));
    expect(checkedMenuLabel()).toBe('跟随系统');
    r.unmount();
  });

  it('跟随系统时系统在亮暗之间切换：名称与图标跟着变', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：亮');
    m.setMatches(false);
    expect(themeTrigger().getAttribute('aria-label'), '系统切到暗后').toBe('主题：暗');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(MoonIcon));
    m.setMatches(true);
    expect(themeTrigger().getAttribute('aria-label'), '系统切回亮后').toBe('主题：亮');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(SunIcon));
    r.unmount();
  });

  it('偏好从跟随系统改成暗/亮：退订（监听归零），显示按偏好、与系统当前亮暗无关', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(m.listenerCount(), '跟随系统时应有一条 change 监听').toBe(1);
    r.rerender(<TitleBar theme="dark" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(m.listenerCount(), '偏好改成暗要退订').toBe(0);
    expect(themeTrigger().getAttribute('aria-label'), '系统仍是亮，但偏好是暗').toBe('主题：暗');
    r.rerender(<TitleBar theme="light" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：亮');
    expect(m.listenerCount()).toBe(0);
    r.unmount();
  });

  it('偏好一开始就是暗或亮：全程不订阅媒体查询', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = render(<TitleBar theme="dark" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    r.rerender(<TitleBar theme="light" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：亮');
    expect(m.listenerCount(), '偏好是暗/亮时不订阅').toBe(0);
    r.unmount();
  });

  it('卸载时退订，之后系统再变不再更新', () => {
    const m = installMedia(false);
    vi.stubGlobal('matchMedia', m.media);
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(m.listenerCount()).toBe(1);
    r.unmount();
    expect(m.listenerCount(), '卸载后监听应归零').toBe(0);
    m.setMatches(true);
  });

  it('切到跟随系统的那一帧就读到当时的 matches；同一偏好 rerender 不重复订阅', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = render(<TitleBar theme="dark" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    r.rerender(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label'), '切到跟随系统的第一帧就是亮').toBe('主题：亮');
    expect(m.listenerCount()).toBe(1);
    r.rerender(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(m.listenerCount(), '同一偏好重复渲染不重复订阅').toBe(1);
    r.unmount();
  });

  it('没有可调用的 matchMedia：跟随系统按暗，不抛错', () => {
    vi.stubGlobal('matchMedia', undefined);
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(MoonIcon));
    r.unmount();
  });

  it('matchMedia 调用抛错：跟随系统按暗，不把异常抛给调用方', () => {
    vi.stubGlobal('matchMedia', () => {
      throw new Error('matchMedia 抛错');
    });
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    r.unmount();
  });

  it('媒体查询对象没有 addEventListener（老式 API）：按不可用——按暗、不订阅、不抛错', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      media: query,
      matches: true,
      addListener: () => {},
      removeListener: () => {},
    }));
    const r = render(<TitleBar theme="system" onThemeChange={() => {}} repoName="demo-repo" />);
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    r.unmount();
  });
});
