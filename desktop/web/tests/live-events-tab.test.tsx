// 事件页签（合同 B4、B5）：真实模式自己跟随服务长出行，桩模式逐字保留原行为。
// 真实模式开关用 vi.mock 置真，假的 liveClient 只接 getRaw；假流经 setEventStreamFactoryForTests 注入
// （jsdom 没有 EventSource）。桩模式一段把开关置假，走 PagedEvents 的 useFilePages 与 tasks-live 模拟。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabEvents } from '../src/pages/tasks/tab-Events';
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

const env = (data: unknown, ok = true, messages: string[] = []) =>
  ({ ok, exit_code: ok ? 0 : null, data, output: [], messages, command: [], elapsed_ms: 0 });
const followPage = (lines: Array<[number, string]>, next_cursor: string | null, poll_after_ms = 2000) => ({
  path: 'events.jsonl',
  mode: 'jsonl',
  lines: lines.map(([n, text]) => ({ n, text })),
  next_cursor,
  done: false,
  poll_after_ms,
});
// 不带 follow 的普通页：没有 poll_after_ms（末行没换行的那一行只有它能补上）。
const plainPage = (lines: Array<[number, string]>, next_cursor: string | null) => ({
  path: 'events.jsonl',
  mode: 'jsonl',
  lines: lines.map(([n, text]) => ({ n, text })),
  next_cursor,
  done: next_cursor === null,
});
const busy = env(null, false, ['ERROR: 服务忙']);
const FILE = '/api/v1/attempts/t1/a1/file';

function client(answers: Array<() => unknown>) {
  return {
    getRaw: vi.fn(() => {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      return Promise.resolve().then(answer);
    }),
    get: vi.fn(() => Promise.resolve({ ...busy, exit_code: 2 })),
    post: vi.fn(),
    postRaw: vi.fn(),
  } as any;
}

let stream: FakeStream | null = null;
let seq = 300;
function push(type: 'snapshot' | 'update', rows: unknown[]) {
  seq += 1;
  stream?.emit(type, String(seq), JSON.stringify(env(rows)));
}

const rows = () => document.querySelectorAll('.tt-log .tt-viewer__row').length;
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ');
const logText = () => clean(document.querySelector('.tt-log')?.textContent);
const bodyText = () => clean(document.body.textContent);
const disabled = () => {
  const sw = document.querySelector('.tt-log [role="switch"]') as HTMLElement | null;
  return sw !== null && (sw.getAttribute('aria-disabled') === 'true' || sw.hasAttribute('disabled'));
};
const queries = (c: any) => c.getRaw.mock.calls.map((call: any[]) => [call[0], call[1], call[2]]);
async function tick(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.location.hash = '';
  hoisted.real = true;
  hoisted.client = null;
  setConnectionState('connected');
  // 事件流模块的 status 是壳级单例、跨用例驻留：先用上一条流把它复位成空行表，
  // 免得上一个用例推送的行算进本用例挂载时的判定（组件只认挂载之后到的推送，这里再兜一层）。
  if (stream !== null) {
    stream.emit('snapshot', String((seq += 1)), JSON.stringify(env([])));
    stream = null;
  }
  setEventStreamFactoryForTests(() => {
    stream = new FakeStream();
    return stream as unknown as LiveStreamHandle;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setEventStreamFactoryForTests(undefined);
  hoisted.client = null;
  hoisted.real = false;
  setConnectionState('connected');
  window.location.hash = '';
});

describe('事件页签（真实模式）', () => {
  it('运行中：挂载即读第一页（follow=1），行自己长；间隔取 poll_after_ms、带句柄续读；空页不追加；卸载后没有挂起的计时器', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-one'], [2, 'ev-two']], 'h1')) }),
      () => ({ status: 200, body: env(followPage([[3, 'ev-three']], 'h2')) }),
      () => ({ status: 200, body: env(followPage([], 'h2')) }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(queries(c)).toEqual([[FILE, { path: 'events.jsonl', follow: '1' }, 60]]);
    expect(rows()).toBe(2);
    expect(logText()).toContain('ev-one');
    expect(logText()).toContain('ev-two');
    expect(disabled()).toBe(false);
    expect(logText()).toContain('正在跟随最新内容');
    await tick(1999);
    expect(c.getRaw.mock.calls.length, '间隔没到不读').toBe(1);
    await tick(1);
    expect(queries(c)[1]).toEqual([FILE, { path: 'events.jsonl', cursor: 'h1', follow: '1' }, 60]);
    expect(rows()).toBe(3);
    expect(logText()).toContain('ev-three');
    await tick(2000);
    expect(c.getRaw.mock.calls.length).toBe(3);
    expect(rows(), '空页不追加').toBe(3);
    cleanup();
    expect(vi.getTimerCount(), '卸载后没有挂起的计时器').toBe(0);
    await tick(120000);
    expect(c.getRaw.mock.calls.length, '卸载后不再读').toBe(3);
  });

  it('离开运行中（props.state 变了）：补读一次不带 follow 的、补上末尾那行，之后没有自动请求；跟随禁用，原因逐字', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-one']], 'h1')) }),
      () => ({ status: 200, body: env(plainPage([[2, 'ev-last-没换行的那一行']], null)) }),
    ]);
    hoisted.client = c;
    const r = render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(rows()).toBe(1);
    r.rerender(<TabEvents task="t1" attempt="a1" state="NEEDS_REVIEW" />);
    await tick(0);
    expect(c.getRaw.mock.calls.length).toBe(2);
    expect(c.getRaw.mock.calls[1][1]).toEqual({ path: 'events.jsonl', cursor: 'h1' });
    expect(rows()).toBe(2);
    expect(logText()).toContain('ev-last-没换行的那一行');
    expect(disabled()).toBe(true);
    expect(logText()).toContain('attempt 已结束，没有新事件');
    expect(vi.getTimerCount(), '离开运行中之后没有挂起的计时器').toBe(0);
    await tick(120000);
    expect(c.getRaw.mock.calls.length).toBe(2);
  });

  it('推送里这个 attempt 离开四态（props.state 没变）：照样离开运行中——补读一次、跟随禁用', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-one']], 'h1')) }),
      () => ({ status: 200, body: env(plainPage([[2, 'ev-last']], null)) }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(c.getRaw.mock.calls.length).toBe(1);
    await act(async () => {
      push('snapshot', [{ task_id: 't1', attempt: 't1/a1', state: 'NEEDS_REVIEW' }]);
    });
    await tick(0);
    expect(c.getRaw.mock.calls.length).toBe(2);
    expect(c.getRaw.mock.calls[1][1]).toEqual({ path: 'events.jsonl', cursor: 'h1' });
    expect(disabled()).toBe(true);
    expect(logText()).toContain('attempt 已结束，没有新事件');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('推送里别的 attempt 离开四态：本页签不动，继续跟随', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-one']], 'h1')) }),
      () => ({ status: 200, body: env(followPage([[2, 'ev-two']], 'h2')) }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    await act(async () => {
      push('snapshot', [{ task_id: 'other', attempt: 'other/a9', state: 'PASS' }]);
    });
    await tick(2000);
    expect(c.getRaw.mock.calls.length, '别人的状态不影响本页签').toBe(2);
    expect(disabled()).toBe(false);
  });

  it('PREPARED 也算运行中；已结束的 attempt 挂载时不发 follow=1 的轮询请求（至多一次不带 follow 的读，之后没有请求）', async () => {
    const prepared = client([() => ({ status: 200, body: env(followPage([[1, 'ev-prepared']], 'h1')) })]);
    hoisted.client = prepared;
    const r = render(<TabEvents task="t1" attempt="a1" state="PREPARED" />);
    await tick(0);
    expect(prepared.getRaw.mock.calls.length).toBe(1);
    expect(prepared.getRaw.mock.calls[0][1]).toEqual({ path: 'events.jsonl', follow: '1' });
    expect(rows()).toBe(1);
    r.unmount();
    const ended = client([() => ({ status: 200, body: env(plainPage([[1, 'ev-ended']], null)) })]);
    hoisted.client = ended;
    render(<TabEvents task="t1" attempt="a1" state="NEEDS_REVIEW" />);
    await tick(0);
    const first = ended.getRaw.mock.calls.length;
    expect(first, '挂载时已结束：至多一次不带 follow 的读').toBeLessThanOrEqual(1);
    for (const call of ended.getRaw.mock.calls) {
      expect(call[0]).toBe(FILE);
      expect(call[1], '不带 follow 键、不带 cursor').toEqual({ path: 'events.jsonl' });
    }
    if (first > 0) {
      expect(rows(), '读了的那一页照普通页显示').toBe(1);
      expect(logText()).toContain('ev-ended');
    }
    expect(disabled()).toBe(true);
    expect(logText()).toContain('attempt 已结束，没有新事件');
    await tick(120000);
    expect(ended.getRaw.mock.calls.length, '之后没有任何请求').toBe(first);
  });

  it('一直读不到：先显示行内出错块（不写「返回退出码」），后台按 2/4/8/16/30 秒重试；第 5 次重试仍失败后停止、原因逐字', async () => {
    const c = client([() => ({ status: 503, body: busy })]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(bodyText()).toContain('没能读到 events.jsonl');
    expect(bodyText()).toContain('内核报错如下（纯文本，已脱敏）：');
    expect(bodyText()).toContain('ERROR: 服务忙');
    expect(bodyText()).not.toContain('返回退出码');
    expect(disabled(), '非最终失败：跟随开关不禁用').toBe(false);
    for (const ms of [2000, 4000, 8000, 16000, 30000]) await tick(ms);
    expect(c.getRaw.mock.calls.length).toBe(6);
    expect(logText()).toContain('跟随已停止：连续 5 次没能读到 events.jsonl');
    expect(disabled()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await tick(120000);
    expect(c.getRaw.mock.calls.length).toBe(6);
  });

  it('读到过数据之后：非最终失败不打扰；最终失败在日志上方加出错块，已显示的行保留', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-kept']], 'h1')) }),
      () => ({ status: 500, body: busy }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    await tick(2000);
    expect(c.getRaw.mock.calls.length).toBe(2);
    expect(bodyText(), '读到过数据：非最终失败不打扰').not.toContain('没能读到');
    expect(rows()).toBe(1);
    for (const ms of [2000, 4000, 8000, 16000, 30000]) await tick(ms);
    expect(c.getRaw.mock.calls.length).toBe(7);
    expect(bodyText()).toContain('没能读到 events.jsonl');
    expect(rows(), '已显示的行保留').toBe(1);
    expect(logText()).toContain('ev-kept');
    expect(logText()).toContain('跟随已停止：连续 5 次没能读到 events.jsonl');
  });

  it('跟随累积超过约 2 MB：按整页丢最旧，标题写「只留最近约 2 MB」', async () => {
    // 两页各 1.1 MB：第二页到后总量 2.2 MB 超上限，按整页丢掉最旧的一页，只留最近一页。
    const big = 'x'.repeat(1100000);
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, big]], 'h1', 1000)) }),
      () => ({ status: 200, body: env(followPage([[2, big]], 'h2', 1000)) }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    await tick(1000);
    expect(rows()).toBe(1);
    expect(logText()).toContain('events.jsonl（只留最近约 2 MB）');
  });
});

describe('事件页签（桩模式）', () => {
  it('运行中的 attempt：跟随可用，假计时器每 1000ms 多一行、到上限停；卸载后没有挂起的计时器', async () => {
    hoisted.real = false;
    hoisted.client = null;
    const r = render(<TabEvents task="ui-readonly-api" attempt="attempt-001" state="RUNNING" />);
    await tick(0);
    const base = rows();
    expect(base, '夹具第一页有行').toBeGreaterThan(0);
    await tick(1000);
    expect(rows()).toBe(base + 1);
    await tick(1000);
    expect(rows()).toBe(base + 2);
    expect(disabled()).toBe(false);
    expect(logText()).toContain('正在跟随最新内容');
    r.unmount();
    expect(vi.getTimerCount(), '卸载后没有挂起的计时器').toBe(0);
    await tick(5000);
    expect(document.querySelector('.tt-log'), '卸载后不再追加').toBe(null);
  });

  it('已结束的 attempt：跟随开关禁用与原因文字', async () => {
    hoisted.real = false;
    hoisted.client = null;
    render(<TabEvents task="logs-cat" attempt="attempt-002" state="NEEDS_REVIEW" />);
    await tick(0);
    expect(disabled()).toBe(true);
    expect(logText()).toContain('attempt 已结束，没有新事件');
    expect(document.querySelector('.tt-log input[aria-label="过滤事件"]') !== null).toBe(true);
  });
});
