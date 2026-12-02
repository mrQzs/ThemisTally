// 检索进度卡：客户端秒数、计时器清理与 StrictMode 下的作业句柄。
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchPanel, type SearchJob } from '../src/pages/readonly2/logs-SearchPanel';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { UsageData } from '../src/api';

const USAGE = {
  executor: {
    attempts: [], counts: { known: 0, partial: 0, unknown: 0 }, skipped_links: 0,
    totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }, by_model: [],
  },
  planner: null,
} as unknown as UsageData;

const RESULT = { matches: [], truncated: false, skipped_links: 0, skipped_large: 0 };
const ok = () => ({ ok: true, exit_code: 0, data: RESULT, output: [], messages: [], command: ['demo'], elapsed_ms: 0 });
const form = () => document.querySelector('form') as HTMLFormElement;
const qBox = () => form().querySelector('input:not([type="number"])') as HTMLInputElement;
const submit = () => fireEvent.submit(form());
const progress = () => document.querySelector('.r2-search__progress') as HTMLElement;
const timeText = () => progress().querySelector('.r2-search__progress-time')?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  setLiveClientForTests({} as LiveClient);
});
afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  vi.useRealTimers();
});

function deferredSearch() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: unknown) => void;
  const result = new Promise((r, j) => { resolve = r; reject = j; });
  const onJob = vi.fn();
  const reader = vi.fn((_q: string, _task: string | null, _max: number, callback?: (job: SearchJob) => void) => {
    onJob.mockImplementation(callback as never);
    return result;
  });
  return { reader, resolve, reject, onJob };
}

describe('检索进度：客户端计时与清理', () => {
  it('从提交起逐字递增：已用 0 秒、已用 1 秒', async () => {
    const { reader } = deferredSearch();
    render(<SearchPanel usage={USAGE} searchLogs={reader} />);
    fireEvent.change(qBox(), { target: { value: 'q1' } });
    submit();
    expect(timeText()).toBe('已用 0 秒');
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(timeText()).toBe('已用 1 秒');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(timeText()).toBe('已用 2 秒');
  });

  it('检索结束后进度卡消失、计时器归零', async () => {
    const { reader, resolve } = deferredSearch();
    render(<SearchPanel usage={USAGE} searchLogs={reader} />);
    fireEvent.change(qBox(), { target: { value: 'q1' } });
    submit();
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { resolve(ok()); });
    expect(progress()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(document.body.textContent).toContain('没有匹配的行');
  });

  it('读取失败也清掉计时器', async () => {
    const { reader, reject } = deferredSearch();
    render(<SearchPanel usage={USAGE} searchLogs={reader} />);
    fireEvent.change(qBox(), { target: { value: 'q1' } });
    submit();
    await act(async () => { reject(new Error('断线')); });
    expect(progress()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('卸载后计时器归零，迟到回应到达不抛错', async () => {
    const { reader, resolve } = deferredSearch();
    const view = render(<SearchPanel usage={USAGE} searchLogs={reader} />);
    fireEvent.change(qBox(), { target: { value: 'q1' } });
    submit();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(timeText()).toBe('已用 2 秒');
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { resolve(ok()); });
    expect(vi.getTimerCount()).toBe(0);
    expect(document.body.textContent).toBe('');
  });
});

describe('检索进度：StrictMode', () => {
  it('计时与句柄回调照旧，取消后不再显示迟到结果', async () => {
    const cancel = vi.fn(() => Promise.resolve(true));
    let onJob!: (job: SearchJob) => void;
    let resolve!: (value: unknown) => void;
    const result = new Promise((r) => { resolve = r; });
    const reader = vi.fn((_q: string, _task: string | null, _max: number, callback?: (job: SearchJob) => void) => {
      if (callback) {
        onJob = callback;
        callback({ cancel });
      }
      return result;
    });
    render(<StrictMode><SearchPanel usage={USAGE} searchLogs={reader} /></StrictMode>);
    fireEvent.change(qBox(), { target: { value: 'q1' } });
    submit();
    expect(reader).toHaveBeenCalledTimes(1);
    expect(onJob).toBeTypeOf('function');
    expect(timeText()).toBe('已用 0 秒');
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '取消') as HTMLButtonElement;
    expect(btn).not.toBeUndefined();
    fireEvent.click(btn);
    await act(async () => {});
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已取消');
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { resolve({ ok: false, exit_code: null, data: null, output: [], messages: ['ERROR: 检索作业已取消'], command: [], elapsed_ms: 0 }); });
    expect(document.body.textContent).not.toContain('ERROR: 检索作业已取消');
    expect(document.querySelector('pre')).toBeNull();
  });
});
