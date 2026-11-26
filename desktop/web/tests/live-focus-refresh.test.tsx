// 窗口回到前台刷新（合同 B7）：focus 与 visibilitychange 各读一次、5 秒冷却、在读不读、
// 模态框不读、隐藏不读、卸载后不读、失败保留旧数据与原 phase。vi.useFakeTimers() 缺省伪造 Date，
// 5 秒冷却用推进时间来过；隐藏态给 document.visibilityState 的取值打桩。
import * as React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageFrame } from '../src/shell/PageFrame';
import { ShellStatusProvider, type PageReport } from '../src/shell/ShellStatusContext';
import { setLiveClientForTests } from '../src/live/mode';
import { setConnectionState } from '../src/live/connection';

function Harness({ load }: { load: () => Promise<any> }) {
  const [reports, setReports] = React.useState<string[]>([]);
  const report = React.useCallback((r: PageReport) => setReports((xs) => [...xs, r.phase]), []);
  return (
    <ShellStatusProvider value={report}>
      <PageFrame title="示例页" load={load}>
        {(data: any) => <p data-testid="row">{data.name}</p>}
      </PageFrame>
      <p data-testid="reports">{reports.join(',')}</p>
    </ShellStatusProvider>
  );
}

const ok = (name: string) => ({ ok: true, exit_code: 0, data: { name }, output: [], messages: [], command: ['status'], elapsed_ms: 0 });
const bad = () => ({ ok: false, exit_code: null, data: null, output: [], messages: ['ERROR: 内核没回应'], command: [], elapsed_ms: 0 });
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ');
const row = () => document.querySelector('[data-testid="row"]')?.textContent ?? null;
const pageState = () => document.querySelector('.tt-page')?.getAttribute('data-page-state') ?? null;
const frameText = () => clean(document.querySelector('.tt-page')?.textContent);
const reportsText = () => document.querySelector('[data-testid="reports"]')?.textContent ?? '';
const actionsText = () => clean(document.querySelector('.tt-page__actions')?.textContent);
async function tick(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function focusWindow() {
  await act(async () => {
    fireEvent(window, new FocusEvent('focus'));
  });
}
async function visibility() {
  await act(async () => {
    fireEvent(document, new Event('visibilitychange'));
  });
}
function overlay(ariaModal: string) {
  const el = document.createElement('div');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', ariaModal);
  document.body.appendChild(el);
  return el;
}

beforeEach(() => {
  vi.useFakeTimers();
  setConnectionState('connected');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setLiveClientForTests(undefined);
  setConnectionState('connected');
});

describe('回到前台刷新', () => {
  it('挂载 5 秒内的 focus 与 visibilitychange 不多读；过了 5 秒各读一次', async () => {
    const load = vi.fn(() => Promise.resolve(ok('a')));
    const r = render(<Harness load={load} />);
    await tick(0);
    expect(load.mock.calls.length).toBe(1);
    expect(row()).toBe('a');
    await tick(1000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '距上一次读开始不足 5 秒：不读').toBe(1);
    await tick(5000);
    await focusWindow();
    expect(load.mock.calls.length).toBe(2);
    await tick(6000);
    await visibility();
    expect(load.mock.calls.length).toBe(3);
    r.unmount();
  });

  it('在读时不读（按钮进「刷新中…」、旧数据保留）；隐藏不读；模态框打开不读、抽屉不算；卸载后不读', async () => {
    let slow = false;
    let release = (_v: unknown) => {};
    const load = vi.fn(() => (slow ? new Promise((resolve) => {
      release = resolve;
    }) : Promise.resolve(ok('a'))));
    const r = render(<Harness load={load} />);
    await tick(0);
    await tick(6000);
    slow = true;
    await focusWindow();
    expect(load.mock.calls.length).toBe(2);
    expect(actionsText()).toContain('刷新中…');
    expect(row(), '刷新时旧数据保留').toBe('a');
    await tick(6000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '正在读：不重复发').toBe(2);
    slow = false;
    await act(async () => {
      release(ok('b'));
    });
    expect(row()).toBe('b');
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await tick(6000);
    await visibility();
    await focusWindow();
    expect(load.mock.calls.length, '隐藏：不读').toBe(2);
    hidden.mockReturnValue('visible');
    const modal = overlay('true');
    await tick(6000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '模态框打开：不读').toBe(2);
    modal.setAttribute('aria-modal', 'false');
    await focusWindow();
    expect(load.mock.calls.length, '抽屉（aria-modal=false）不算模态框').toBe(3);
    modal.remove();
    r.unmount();
    await tick(6000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '卸载后不读').toBe(3);
  });

  it('焦点触发的那一次失败（信封 ok 为假、或 Promise 被拒）：保留旧数据与原 phase、不上报 error', async () => {
    let reply = () => ok('a');
    const load = vi.fn(() => Promise.resolve().then(reply));
    const r = render(<Harness load={load} />);
    await tick(0);
    expect(pageState()).toBe('data');
    await tick(6000);
    reply = bad;
    await focusWindow();
    expect(pageState()).toBe('data');
    expect(row()).toBe('a');
    expect(frameText()).not.toContain('没能读到数据');
    await tick(6000);
    reply = () => {
      throw new Error('断线');
    };
    await visibility();
    expect(pageState()).toBe('data');
    expect(row()).toBe('a');
    expect(frameText()).not.toContain('没能读到数据');
    expect(reportsText()).not.toContain('error');
    r.unmount();
  });

  it('没有旧数据时照常进 error（挂载那一次就失败）', async () => {
    const load = vi.fn(() => Promise.resolve(bad()));
    const r = render(<Harness load={load} />);
    await tick(0);
    expect(pageState()).toBe('error');
    expect(frameText()).toContain('没能读到数据');
    r.unmount();
  });

  it('真实模式（接了 liveClient）也一样刷新', async () => {
    setLiveClientForTests({ get: vi.fn(), getRaw: vi.fn(), post: vi.fn(), postRaw: vi.fn() } as any);
    const load = vi.fn(() => Promise.resolve(ok('a')));
    const r = render(<Harness load={load} />);
    await tick(0);
    await tick(6000);
    await visibility();
    expect(load.mock.calls.length).toBe(2);
    r.unmount();
  });
});
