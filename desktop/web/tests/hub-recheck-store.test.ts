import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { Envelope, HttpReply, JobView } from '../src/api';
import { clearRecheckJob, resetRecheckStoreForTests, startRecheckJob, useRecheckJob } from '../src/jobs/hubRecheckStore';

function view(id: string): JobView {
  return { id, kind: 'hub-recheck', state: 'queued', reason: null, created_ms: Date.now(), started_ms: null, finished_ms: null, envelope: null };
}
function reply(job: JobView, status = 201): HttpReply<JobView> {
  return { status, body: { ok: status === 201, exit_code: status === 201 ? 0 : null, data: job, output: [], messages: [], command: [], elapsed_ms: 0 } };
}
beforeEach(() => { vi.useFakeTimers(); location.hash = '#/hub?write=ok'; resetRecheckStoreForTests(); });
afterEach(() => { cleanup(); resetRecheckStoreForTests(); vi.useRealTimers(); });

describe('重新核验作业槽', () => {
  it('同一任务 inflight 去重，不同任务互不影响', async () => {
    let resolve!: (value: HttpReply<JobView>) => void;
    const request = vi.fn(() => new Promise<HttpReply<JobView>>((done) => { resolve = done; }));
    const first = startRecheckJob('T071', 'cf', request);
    const second = startRecheckJob('T071', 'cf', request);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(reply(view('a'))); await first; });
    expect(await second).toMatchObject({ id: 'a' });
    await startRecheckJob('T072', 'cf', async () => reply(view('b')));
    expect(await startRecheckJob('T071', 'cf', request)).toMatchObject({ id: 'a' });
  });

  it('重开继续轮询，到终态停止；关框不取消', async () => {
    const hook = renderHook(() => useRecheckJob('T071'));
    await act(async () => { await startRecheckJob('T071', 'cf'); });
    expect(hook.result.current.job?.state).toBe('queued');
    hook.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    const reopened = renderHook(() => useRecheckJob('T071'));
    expect(reopened.result.current.job?.state).toBe('queued');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(reopened.result.current.job?.state).toBe('running');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(reopened.result.current.job?.state).toBe('succeeded');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('建作业失败保留信封，断线落 createError', async () => {
    const body: Envelope<unknown> = { ok: false, exit_code: null, data: null, output: [], messages: ['ERROR: 这个主任务已经有一个重新核验在跑'], command: [], elapsed_ms: 0 };
    const hook = renderHook(() => useRecheckJob('T071'));
    await act(async () => { await startRecheckJob('T071', 'cf', async () => ({ status: 409, body })); });
    expect(hook.result.current.createError?.messages).toEqual(body.messages);
    await act(async () => { await startRecheckJob('T071', 'cf', async () => { throw new Error('offline'); }); });
    expect(hook.result.current.createError?.ok).toBe(false);
  });

  it('取消作业进入 cancelled 并停止轮询', async () => {
    const hook = renderHook(() => useRecheckJob('T071'));
    await act(async () => { await startRecheckJob('T071', 'cf'); });
    act(() => hook.result.current.cancel());
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(hook.result.current.job?.state).toBe('cancelled');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('清槽后再确认仍能在原订阅者下轮询到终态', async () => {
    const hook = renderHook(() => useRecheckJob('T071'));
    await act(async () => { await startRecheckJob('T071', 'cf'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(hook.result.current.job?.state).toBe('succeeded');
    act(() => clearRecheckJob('T071'));
    expect(hook.result.current.job).toBeNull();
    await act(async () => { await startRecheckJob('T071', 'cf'); });
    expect(hook.result.current.job?.state).toBe('queued');
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(hook.result.current.job?.state).toBe('succeeded');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('clearRecheckJob 只清指定槽，不影响别的任务计时器', async () => {
    const a = renderHook(() => useRecheckJob('T071'));
    const b = renderHook(() => useRecheckJob('T072'));
    await act(async () => { await startRecheckJob('T071', 'cf'); await startRecheckJob('T072', 'cf'); });
    const other = b.result.current.job;
    act(() => clearRecheckJob('T071'));
    expect(a.result.current.job).toBeNull();
    expect(a.result.current.elapsedSeconds).toBe(0);
    expect(a.result.current.createError).toBeNull();
    expect(b.result.current.job).toEqual(other);
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(b.result.current.job?.state).toBe('running');
  });
});
