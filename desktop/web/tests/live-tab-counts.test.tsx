// Tab 栏计数随推送更新（合同 B6）：推来新状态两个计数跟着变、旧 getStatus 响应不覆盖新计数、
// 相同计数不换引用、夹具模式一条流都不建。真实模式开关用 vi.mock 置真，假流经
// setEventStreamFactoryForTests 注入（jsdom 没有 EventSource）。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { setConnectionState } from '../src/live/connection';
import { setEventStreamFactoryForTests, type LiveStreamEvent, type LiveStreamHandle } from '../src/live/events';

const hoisted = vi.hoisted(() => ({ real: true, client: null as any }));
vi.mock('../src/live/mode', () => ({
  liveModeIsReal: () => hoisted.real,
  liveClient: () => hoisted.client,
  setLiveClientForTests: () => {},
}));

class FakeStream {
  listeners = new Map<string, Set<(event: LiveStreamEvent) => void>>();
  closed = false;
  addEventListener(type: string, listener: (event: LiveStreamEvent) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: LiveStreamEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  close(): void {
    this.closed = true;
  }
  emit(type: string, lastEventId: string, data: string): void {
    const event = { type, lastEventId, data } as unknown as LiveStreamEvent;
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

const env = (rows: unknown) => ({ ok: true, exit_code: 0, data: rows, output: [], messages: [], command: ['status'], elapsed_ms: 0 });
const FAILED = { ok: false, exit_code: 2, data: null, output: [], messages: ['ERROR: 夹具里没有这份数据'], command: [], elapsed_ms: 0 };
const rowsOf = (...states: string[]) => states.map((state, i) => ({ task_id: 'x', attempt: `x/a${i}`, state }));

let stream: FakeStream | null = null;
let created = 0;
let seq = 400;
function install() {
  stream = null;
  created = 0;
  setEventStreamFactoryForTests(() => {
    created += 1;
    stream = new FakeStream();
    return stream as unknown as LiveStreamHandle;
  });
}
async function pushNow(type: 'snapshot' | 'update', rows: unknown[]) {
  await act(async () => {
    seq += 1;
    stream?.emit(type, String(seq), JSON.stringify(env(rows)));
  });
}
const nums = () => Array.from(document.querySelectorAll('.tt-tabbar__status .tt-num')).map((el) => el.textContent);
const DIGIT = /^\d+$/;
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function mountApp() {
  window.location.hash = '#/overview';
  const out = render(<App />);
  await settle();
  return out;
}

beforeEach(() => {
  hoisted.real = true;
  hoisted.client = null;
  setConnectionState('connected');
  window.location.hash = '';
  install();
});

afterEach(async () => {
  cleanup();
  setEventStreamFactoryForTests(undefined);
  hoisted.client = null;
  hoisted.real = false;
  setConnectionState('connected');
  window.location.hash = '';
  for (let i = 0; i < 2; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

describe('Tab 栏计数随推送更新', () => {
  it('推来新状态：两个计数跟着变（快照与增量都算）', async () => {
    const r = await mountApp();
    expect(nums().length).toBe(2);
    expect(nums().every((n) => DIGIT.test(n ?? '')), `挂载后两个计数都读到：${nums().join(',')}`).toBe(true);
    await pushNow('snapshot', rowsOf('RUNNING', 'COLLECTING', 'BLOCKED'));
    expect(nums()).toEqual(['2', '1']);
    await pushNow('update', rowsOf('PREPARING', 'ESCALATE', 'NEEDS_REVIEW', 'TIMEOUT'));
    expect(nums()).toEqual(['1', '3']);
    await pushNow('snapshot', []);
    expect(nums()).toEqual(['0', '0']);
    r.unmount();
  });

  it('getStatus 的旧响应回来之前到过推送：旧响应丢掉，不覆盖推送得到的计数', async () => {
    let release = (_v: unknown) => {};
    const hanging = new Promise((resolve) => {
      release = resolve;
    });
    hoisted.client = {
      get: vi.fn((path: string) => (path === '/api/v1/status' ? hanging : Promise.resolve(FAILED))),
      getRaw: vi.fn(),
      post: vi.fn(),
      postRaw: vi.fn(),
    } as any;
    const r = await mountApp();
    expect(nums(), 'getStatus 还没回：显示 —').toEqual(['—', '—']);
    await pushNow('snapshot', rowsOf('RUNNING', 'RUNNING', 'ESCALATE'));
    expect(nums()).toEqual(['2', '1']);
    await act(async () => {
      release({ ok: true, exit_code: 0, data: rowsOf('BLOCKED', 'BLOCKED'), output: [], messages: [], command: ['status'], elapsed_ms: 0 });
    });
    expect(nums(), '旧响应不覆盖推送得到的计数').toEqual(['2', '1']);
    await pushNow('update', rowsOf('RUNNING'));
    expect(nums()).toEqual(['1', '0']);
    r.unmount();
  });

  it('相同计数不换引用：推送一遍同样的状态，Tab 栏的计数节点不重建', async () => {
    const r = await mountApp();
    const before = document.querySelectorAll('.tt-tabbar__status .tt-num');
    const first = before[0];
    await pushNow('snapshot', rowsOf('RUNNING'));
    await pushNow('snapshot', rowsOf('RUNNING'));
    const after = document.querySelectorAll('.tt-tabbar__status .tt-num');
    expect(after.length).toBe(2);
    expect(after[0]).toBe(first);
    expect(nums()).toEqual(['1', '0']);
    r.unmount();
  });

  it('夹具模式：一条流都不建', async () => {
    hoisted.real = false;
    const r = await mountApp();
    expect(created).toBe(0);
    expect(nums().every((n) => DIGIT.test(n ?? ''))).toBe(true);
    r.unmount();
  });
});
