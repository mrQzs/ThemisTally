import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import HubStatusPage from '../src/pages/HubStatusPage';
import { HUB_STATUS_DATA } from '../src/mock/hub-status';
import type { HubSweepPreview } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const PREVIEW: HubSweepPreview = {
  head: '1111111111111111111111111111111111111111',
  last: { head: '2222222222222222222222222222222222222222', at: '2026-12-05T02:00:00Z', exit: 0, passed: true, flaky: [], gates: 102 },
  running: false, pending: false,
};
const DONE = '已标好站主回归（末端 111111111111）：supervisor 下一轮起回归，审计 aud-0123456789abcdef0123456789abcdef';
const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
function opener(container: HTMLElement): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('.tt-page__actions button')).find((item) => text(item) === '跑站主回归…');
  expect(found, '页头 actions 里应有跑站主回归按钮').toBeTruthy();
  return found as HTMLButtonElement;
}
function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((item) => text(item) === label);
  expect(found, `应有按钮「${label}」`).toBeTruthy();
  return found as HTMLButtonElement;
}
async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await act(async () => { await Promise.resolve(); });
}

beforeEach(() => { location.hash = '#/overview?mock=data'; });
afterEach(() => { cleanup(); setLiveClientForTests(undefined); });

describe('七端与信箱页头站主回归入口', () => {
  it.each(['loading', 'data', 'empty', 'error'])('%s 态的页头 actions 里都有可点的「跑站主回归…」', async (mode) => {
    location.hash = `#/overview?mock=${mode}`;
    const { container } = render(<HubStatusPage />);
    const found = opener(container);
    expect(found.disabled).toBe(false);
    expect(found.getAttribute('aria-label')).toBeNull();
    if (mode === 'loading') {
      expect(container.querySelector('[data-page="hub"]')).toBeNull();
      return;
    }
    await flush();
    expect(opener(container)).toBe(found);
    if (mode === 'data') expect(container.querySelector('[data-page="hub"]')).not.toBeNull();
    if (mode === 'empty') expect(text(container.querySelector('.tt-empty__title'))).toBe('这个仓库还没有 hub 的主任务');
    if (mode === 'error') expect(text(container.querySelector('.tt-page__error-title'))).toBe('没能读到数据');
  });

  it('从页头走通自动预览、确认与已标好，关框焦点回按钮且不重读页面', async () => {
    let reads = 0;
    const posts: unknown[] = [];
    const fake = {
      get(): Promise<unknown> { reads += 1; return Promise.resolve({ ok: true, exit_code: 0, data: HUB_STATUS_DATA, output: [], messages: [], command: [], elapsed_ms: 0 }); },
      post(path: string, body: unknown): Promise<unknown> {
        posts.push({ path, body });
        if (path === '/api/v1/preview') return Promise.resolve({ status: 200, body: {
          ok: true, exit_code: 0, data: { preview: { preview: PREVIEW, notes: [] }, confirmation: 'cf-1' }, output: [], messages: [], command: [], elapsed_ms: 1,
        } });
        return Promise.resolve({ status: 200, body: {
          ok: true, exit_code: 0, data: null,
          output: JSON.stringify({ pending: PREVIEW.head, since: 's', audit: 'aud-0123456789abcdef0123456789abcdef' }, null, 2).split('\n'),
          messages: [], command: [], elapsed_ms: 1,
        } });
      },
    } as unknown as LiveClient;
    setLiveClientForTests(fake);
    const { container } = render(<HubStatusPage />);
    await flush();
    expect(reads).toBe(1);
    const found = opener(container);
    found.focus();
    fireEvent.click(found);
    await flush();
    const d = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(text(d.querySelector('.tt-dialog__title'))).toBe('跑站主回归');
    expect(Array.from(d.querySelectorAll('.hsp-row')).map((row) => text(row.querySelector('dt')))).toEqual([
      '当前末端', '上次回归', '结论', '上次末端', '门禁份数', '在跑或待跑',
    ]);
    fireEvent.click(button(d, '确认标记'));
    await flush();
    expect(text(d.querySelector('.hsp-done'))).toBe(DONE);
    expect(posts).toEqual([
      { path: '/api/v1/preview', body: { action: 'hub.sweep', args: {} } },
      { path: '/api/v1/hub/sweep', body: { confirmation: 'cf-1' } },
    ]);
    expect(reads).toBe(1);
    fireEvent.click(button(d, '关闭'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(found);
  });

  it('页面标题与空态标题保持原样，页头按钮可访问名就是可见文字', async () => {
    const { container } = render(<HubStatusPage />);
    await flush();
    expect(text(container.querySelector('h1'))).toBe('七端与信箱');
    expect(text(opener(container))).toBe('跑站主回归…');
    expect(opener(container).textContent).toBe('跑站主回归…');
  });

  it('夹具模式 preview-fail 时页头入口仍可打开并重新预览', async () => {
    location.hash = '#/overview?mock=data&write=preview-fail';
    const { container } = render(<HubStatusPage />);
    await flush();
    fireEvent.click(opener(container));
    await flush();
    const d = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(text(d.querySelector('.hsp-error'))).toBe('ERROR: 预览不合格');
    expect(button(d, '重新预览').disabled).toBe(false);
  });
});
