import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HubRecheckDialog } from '../src/writes/HubRecheckDialog';
import { resetRecheckStoreForTests } from '../src/jobs/hubRecheckStore';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

async function flush(): Promise<void> { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); }
async function open(task = 'T071'): Promise<RenderResult> {
  const rendered = render(<HubRecheckDialog task={task} onClose={vi.fn()} />);
  await flush();
  return rendered;
}
async function confirm(): Promise<void> { fireEvent.click(screen.getByRole('button', { name: '确认重新核验' })); await flush(); }
async function poll(): Promise<void> { await act(async () => { await vi.advanceTimersByTimeAsync(1000); }); }
type RenderResult = ReturnType<typeof render>;
beforeEach(() => { vi.useFakeTimers(); location.hash = '#/hub?write=ok'; resetRecheckStoreForTests(); });
afterEach(() => { cleanup(); resetRecheckStoreForTests(); setLiveClientForTests(undefined); vi.useRealTimers(); });

describe('重新核验对话框', () => {
  it('打开自动预览七行，确认后显示进度，重开接着显示', async () => {
    const first = await open();
    expect(screen.getByRole('dialog').textContent).toContain('要核验的 attempt');
    expect(screen.getByRole('dialog').textContent).toContain('attempt-002');
    await confirm();
    expect(screen.getByRole('progressbar', { name: '重新核验进行中' })).toBeDefined();
    first.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await open();
    expect(screen.getByRole('progressbar', { name: '重新核验进行中' })).toBeDefined();
    expect(screen.queryByRole('button', { name: '确认重新核验' })).toBeNull();
  });

  it('预览被拒显示内核原文且不给确认', async () => {
    location.hash = '#/hub?write=ok';
    await open('T072');
    expect(screen.getByRole('dialog').textContent).toContain('ERROR: 只有执行阶段判为失败');
    expect(screen.queryByRole('button', { name: '确认重新核验' })).toBeNull();
    expect(screen.getByRole('button', { name: '重新预览' })).toBeDefined();
  });

  it.each([
    ['expired', 'ERROR: 确认号无效、已过期或已用过：请重新预览'],
    ['stale', 'ERROR: 确认号与这次请求的参数不符：请重新预览'],
    ['hub-running', 'ERROR: 这个主任务已经有一个重新核验在跑'],
    ['busy', 'ERROR: 服务繁忙，请稍后重试'],
  ])('建作业 %s 按服务原文显示并允许重新预览', async (scenario, message) => {
    location.hash = `#/hub?write=${scenario}`;
    await open();
    await confirm();
    expect(screen.getByRole('dialog').textContent).toContain(message);
    expect(screen.queryByRole('button', { name: '确认重新核验' })).toBeNull();
    expect(screen.getByRole('button', { name: '重新预览' })).toBeDefined();
  });

  it.each([
    ['ok', '核验通过'],
    ['exit1', '核验没过'],
  ])('%s 终态显示结论四行与再核验一次', async (scenario, verdict) => {
    location.hash = `#/hub?write=${scenario}`;
    await open();
    await confirm();
    await poll(); await poll();
    expect(screen.getByRole('dialog').textContent).toContain(verdict);
    expect(screen.getByRole('dialog').textContent).toContain('核验退出码');
    expect(screen.getByRole('dialog').textContent).toContain('审计编号');
    expect(screen.getByRole('button', { name: '再核验一次' })).toBeDefined();
  });

  it('退出 3 显示内核原文与稍后再试', async () => {
    location.hash = '#/hub?write=exit3';
    await open(); await confirm(); await poll(); await poll();
    expect(screen.getByRole('dialog').textContent).toContain('ERROR: T071 的执行端正在办');
    expect(screen.getByRole('dialog').textContent).toContain('稍后再试');
    expect(screen.queryByText('重新核验失败')).toBeNull();
  });

  it('退出 4 给重新预览，清槽后重新自动预览', async () => {
    const preview = { task_id: 'T071', attempt: 'attempt-002', stage: '5-exec', interrupted: false, attempt_state: 'failed', run_exit: 1, last_check: null, heavy_lane: false, lane_holder: null };
    const envelope = { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 0 };
    const job = { id: 'exit4', kind: 'hub-recheck', state: 'queued', reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope: null };
    let queries = 0;
    const client = {
      post: vi.fn().mockResolvedValue({ status: 200, body: { ...envelope, data: { preview: { preview, notes: [] }, confirmation: 'cf' } } }),
      postRaw: vi.fn().mockResolvedValue({ status: 201, body: job }),
      getRaw: vi.fn().mockImplementation(async () => {
        queries += 1;
        return { status: 200, body: queries === 1 ? { ...job, state: 'running' } : { ...job, state: 'failed', reason: 'exit', envelope: { ...envelope, ok: false, exit_code: 4, messages: ['ERROR: stale'] } } };
      }),
      get: vi.fn(),
    } as unknown as LiveClient;
    setLiveClientForTests(client);
    await open(); await confirm(); await poll(); await poll();
    expect(screen.getByRole('dialog').textContent).toContain('预览之后 attempt 或主任务变了，请重新预览');
    expect(screen.getAllByRole('button', { name: '重新预览' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '重新预览' }));
    await flush();
    expect(screen.getByRole('button', { name: '确认重新核验' })).toBeDefined();
  });

  it('再核验一次清槽后再次确认仍能轮询到终态', async () => {
    await open(); await confirm(); await poll(); await poll();
    expect(screen.getByText('核验通过')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: '再核验一次' }));
    await flush();
    await confirm();
    expect(screen.getByRole('progressbar', { name: '重新核验进行中' })).toBeDefined();
    await poll(); await poll();
    expect(screen.getByText('核验通过')).toBeDefined();
    expect(screen.getByRole('button', { name: '再核验一次' })).toBeDefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('取消后显示已取消，关框把终态交给视图', async () => {
    const onClose = vi.fn();
    render(<HubRecheckDialog task="T071" onClose={onClose} />);
    await flush(); await confirm();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await poll();
    expect(screen.getByText('已取消')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: '关闭（Esc）' }));
    expect(onClose).toHaveBeenCalledWith(true);
  });
});
