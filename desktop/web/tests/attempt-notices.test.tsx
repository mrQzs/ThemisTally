// attempt 状态变化经宿主弹系统通知（合同 t066 第 5 步）：模块层用例 + App 接线用例。
// 真实模式照 live-events-hook.test.tsx 用 vi.mock 把 liveModeIsReal 置真/置假；假流照 live-pages-live.test.tsx
// 用 setEventStreamFactoryForTests 注入；宿主用 window.themisHost = { notify }；jsdom 里 document.hasFocus()
// 默认 false，用 vi.spyOn 明确设定。
import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import statusJson from '../src/mock/status.json';
import { setConnectionState } from '../src/live/connection';
import {
  liveEvents,
  setEventStreamFactoryForTests,
  type LiveStreamEvent,
  type LiveStreamHandle,
} from '../src/live/events';
import { hostHasNotify, hostNotify } from '../src/live/hostSettings';
import { startAttemptNotices } from '../src/live/attemptNotices';

const RUNNING = 'ui-readonly-api/attempt-001';
const mode = { real: false };

vi.mock('../src/live/mode', () => ({
  liveModeIsReal: () => mode.real,
  liveClient: () => null,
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

function envelope(rows: unknown, ok = true): string {
  return JSON.stringify({
    ok,
    exit_code: ok ? 0 : null,
    data: ok ? rows : null,
    output: [],
    messages: ok ? [] : ['ERROR: 读 status 超时'],
    command: ['status'],
    elapsed_ms: 3,
  });
}

function row(attempt: string, state: string): any {
  return { attempt, state };
}

function rowsWith(state: string): any[] {
  return (statusJson as any[]).map((r) => (r.attempt === RUNNING ? { ...r, state } : r));
}

let stream: FakeStream | null = null;
let created = 0;
let seq = 100;

function install() {
  stream = null;
  created = 0;
  setEventStreamFactoryForTests(() => {
    created += 1;
    stream = new FakeStream();
    return stream as unknown as LiveStreamHandle;
  });
}

function push(type: 'snapshot' | 'update', rows: unknown, ok = true) {
  seq += 1;
  stream?.emit(type, String(seq), envelope(rows, ok));
}

let notify: any;
function hostWithNotify(impl?: (kind: string) => any) {
  notify = vi.fn(impl ?? ((kind: string) => Promise.resolve({ ok: true })));
  (window as any).themisHost = { notify };
  return notify;
}

const focus = { value: false };

async function drain() {
  for (let i = 0; i < 6; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  focus.value = false;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focus.value);
  setConnectionState('connected');
  window.location.hash = '';
  install();
  mode.real = false;
  hostWithNotify();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  setEventStreamFactoryForTests(undefined);
  delete (window as any).themisHost;
  mode.real = false;
  setConnectionState('connected');
  window.location.hash = '';
  for (let i = 0; i < 2; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
});

describe('hostSettings 的通知入口', () => {
  it('hostHasNotify：notify 是函数回 true、宿主不在或没有 notify 回 false；只判断、不调用', () => {
    hostWithNotify();
    expect(hostHasNotify()).toBe(true);
    (window as any).themisHost = {};
    expect(hostHasNotify()).toBe(false);
    delete (window as any).themisHost;
    expect(hostHasNotify()).toBe(false);
    expect(notify.mock.calls.length).toBe(0);
  });

  it('hostNotify：只转交 kind 一个实参、信封原样；没有能力回 null；同步抛错回 null；拒绝原样交回（不吞）', async () => {
    const marker = { ok: true, reason: 'kept', value: { theme: 'dark', density: 'standard' } };
    hostWithNotify(() => marker);
    const out = hostNotify('awaiting-review');
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    expect(await Promise.resolve(out)).toBe(marker);
    hostWithNotify(() => Promise.resolve(marker));
    expect(await Promise.resolve(hostNotify('attempt-finished'))).toBe(marker);
    (window as any).themisHost = {};
    expect(hostNotify('awaiting-review')).toBe(null);
    delete (window as any).themisHost;
    expect(hostNotify('awaiting-review')).toBe(null);
    hostWithNotify(() => {
      throw new Error('sync boom');
    });
    expect(hostNotify('awaiting-review')).toBe(null);
    const boom = new Error('async boom');
    hostWithNotify(() => Promise.reject(boom));
    await expect(hostNotify('attempt-finished')).rejects.toBe(boom);
    await drain();
  });
});

describe('startAttemptNotices：启动门槛', () => {
  it('夹具模式：一个订阅都不建（不建流）、不调宿主；停止函数可重复调', () => {
    mode.real = false;
    const stop = startAttemptNotices();
    expect(typeof stop).toBe('function');
    stop();
    stop();
    expect(created).toBe(0);
    expect(notify.mock.calls.length).toBe(0);
  });

  it('真实模式但宿主没有 notify（或宿主不在）：不建流、不订阅、不调宿主', () => {
    mode.real = true;
    (window as any).themisHost = {};
    startAttemptNotices()();
    expect(created).toBe(0);
    delete (window as any).themisHost;
    startAttemptNotices()();
    expect(created).toBe(0);
    expect(notify.mock.calls.length).toBe(0);
  });
});

describe('startAttemptNotices：判定表', () => {
  it('第一份只记不发；变成 NEEDS_REVIEW 弹 awaiting-review，恰好一次', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a-1', 'RUNNING')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a-1', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('启动时 status 已在：只记不发；之后的变化照常比', () => {
    mode.real = true;
    const warm = liveEvents.subscribe(() => {});
    push('snapshot', [row('t/a-2', 'RUNNING')]);
    warm();
    const before = created;
    const stop = startAttemptNotices();
    expect(created).toBe(before + 1);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a-2', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('四个进行中状态各离开到集合外终态：各弹一次 attempt-finished（多个 attempt 各调各的）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/p', 'PREPARING'), row('t/q', 'PREPARED'), row('t/r', 'RUNNING'), row('t/c', 'COLLECTING')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/p', 'INTEGRATED'), row('t/q', 'ABANDONED'), row('t/r', 'SUPERSEDED'), row('t/c', 'FAILED')]);
    expect(notify.mock.calls.length).toBe(4);
    expect(notify.mock.calls.every((call: any[]) => call.length === 1 && call[0] === 'attempt-finished')).toBe(true);
    stop();
  });

  it('进行中四态互变不发；NEEDS_REVIEW 出发的变化也不发', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING'), row('t/b', 'NEEDS_REVIEW')]);
    push('update', [row('t/a', 'PREPARING'), row('t/b', 'INTEGRATED')]);
    push('update', [row('t/a', 'COLLECTING'), row('t/b', 'ABANDONED')]);
    expect(notify.mock.calls.length).toBe(0);
    stop();
  });

  it('推送里状态没变不算变化：同一新状态只发一次（含重连后的同状态 snapshot）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    push('snapshot', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    stop();
  });

  it('断线重连后的 snapshot 照常与记录比：断线期间变了的发一次', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    expect(notify.mock.calls.length).toBe(0);
    push('snapshot', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('中途第一次出现的 attempt 只记不发（含直接以 NEEDS_REVIEW 出现的）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/old', 'RUNNING')]);
    push('update', [row('t/new', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/new', 'INTEGRATED')]);
    expect(notify.mock.calls.length).toBe(0);
    stop();
  });

  it('同一份 status 同一 attempt 两行：按行依次比（[RUNNING, NEEDS_REVIEW] 恰好一次）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [row('t/a', 'RUNNING'), row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('缺 attempt 或 state 的行、非字符串的行：跳过，不影响别的行', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [
      { state: 'NEEDS_REVIEW' },
      { attempt: 't/x' },
      { attempt: 1, state: 'NEEDS_REVIEW' },
      row('t/a', 'NEEDS_REVIEW'),
    ]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });
});

describe('焦点与宿主失败', () => {
  it('有焦点不发，但记录照更：焦点离开后不补发，之后的变化按已更新的记录比', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    focus.value = true;
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    focus.value = false;
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a', 'INTEGRATED')]);
    expect(notify.mock.calls.length, '记录已更新到 NEEDS_REVIEW：不该再弹 attempt-finished').toBe(0);
    stop();
  });

  it('宿主同步抛错、Promise 被拒、回 ok:false：都照样调、不抛到页面、不留未处理的 rejection', async () => {
    const leaks: unknown[] = [];
    const onLeak = (reason: unknown) => leaks.push(reason);
    process.on('unhandledRejection', onLeak);
    try {
      mode.real = true;
      let calls = 0;
      hostWithNotify(() => {
        calls += 1;
        if (calls === 1) throw new Error('sync boom');
        if (calls === 2) return Promise.reject(new Error('async boom'));
        return { ok: false, reason: 'bad-kind' };
      });
      const stop = startAttemptNotices();
      push('snapshot', [row('t/a', 'RUNNING'), row('t/b', 'RUNNING'), row('t/c', 'RUNNING')]);
      push('update', [row('t/a', 'NEEDS_REVIEW'), row('t/b', 'INTEGRATED'), row('t/c', 'ABANDONED')]);
      expect(notify.mock.calls.length).toBe(3);
      await drain();
      expect(leaks.length, '不许留下未处理的 rejection').toBe(0);
      stop();
      stop();
    } finally {
      process.off('unhandledRejection', onLeak);
    }
  });
});

describe('停止函数', () => {
  it('停止退订（最后一个订阅者离开关流）、可重复调；再启动从头开始（第一份照样只记）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    expect(created).toBe(1);
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    stop();
    stop();
    expect((stream as FakeStream).closed).toBe(true);
    const stop2 = startAttemptNotices();
    expect(created).toBe(2);
    push('snapshot', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length, '记录已清空：新会话的第一份只记不发').toBe(1);
    push('update', [row('t/a', 'INTEGRATED')]);
    expect(notify.mock.calls.length).toBe(1);
    stop2();
  });
});

describe('App 接线：服务窗口经宿主弹通知', () => {
  it('真实模式没焦点：打开时的状态只记不发；RUNNING → NEEDS_REVIEW 恰好调 1 次、实参是 awaiting-review', async () => {
    mode.real = true;
    window.location.hash = '#/overview';
    const r = render(<App />);
    await settle();
    expect(created).toBeGreaterThanOrEqual(1);
    push('snapshot', rowsWith('RUNNING'));
    expect(notify.mock.calls.length).toBe(0);
    push('update', rowsWith('NEEDS_REVIEW'));
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    r.unmount();
  });

  it('真实模式有焦点：一次都不调；卸载之后不再有通知', async () => {
    mode.real = true;
    focus.value = true;
    window.location.hash = '#/overview';
    const r = render(<App />);
    await settle();
    push('snapshot', rowsWith('RUNNING'));
    push('update', rowsWith('NEEDS_REVIEW'));
    expect(notify.mock.calls.length).toBe(0);
    push('update', rowsWith('RUNNING'));
    expect(notify.mock.calls.length).toBe(0);
    r.unmount();
    focus.value = false;
    push('update', rowsWith('INTEGRATED'));
    expect(notify.mock.calls.length, '卸载后退订：RUNNING → INTEGRATED 这种该发的变化也不再发').toBe(0);
  });

  it('夹具模式：一条流都不建、一次宿主都不调', async () => {
    mode.real = false;
    window.location.hash = '#/overview';
    const r = render(<App />);
    await settle();
    expect(created).toBe(0);
    expect(notify.mock.calls.length).toBe(0);
    r.unmount();
  });
});
