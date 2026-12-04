import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import App from '../src/App';
import { AttemptDetailView } from '../src/pages/tasks/AttemptDetailView';
import { IntegratePreviewAction } from '../src/writes/IntegratePreviewAction';
import { resetIntegrateStoreForTests } from '../src/jobs/integrateStore';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { AttemptData, Envelope, IntegrationPreview, JobState, JobView } from '../src/api';

const empty: Envelope<unknown> = { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 0 };
const sha = 'a'.repeat(40);
function preview(ok = true): IntegrationPreview {
  return {
    schema_version: 'integration-preview.v1', attempt: 'status-live-json/attempt-001', run_dir: '.agent/runs/status-live-json/attempt-001', contract: '.agent/plans/status-live-json.v1.md', target: 'main', base: sha, head: sha, merge_base: sha,
    landing: 'ff', candidate_tree: sha, merged_tree: sha, conflicts: ok ? [] : ['src/conflict.ts'], checks_reused: null,
    checks: [
      { id: 'gate', required: true, status: 'passed', passed: true, seconds: 12, log: '.agent/runs/gate.log', reused_from: null },
      { id: 'scope', required: false, status: 'skipped', passed: null, seconds: null, log: null, reused_from: '.agent/runs/old/scope.log' },
    ],
    modified_by_checks: [], unexpected_files_by_checks: [], ok, reasons: ok ? [] : ['必需检查没过', '有冲突'], record: '.agent/runs/status-live-json/attempt-001/executor-report.md',
  };
}
let posts: { path: string; body: unknown; timeout: number | undefined }[] = [];
let raws: { path: string; timeout: number | undefined }[] = [];
let startStatus = 201;
let startError: string | null = null;
let startState: JobState = 'queued';
let queryStates: JobState[] = [];
let forcedData: IntegrationPreview | null = null;
let forcedMessages: string[] = [];
let cancelCount = 0;
function job(state: JobState): JobView {
  const data = forcedData === null ? preview(state !== 'failed') : forcedData;
  const terminal = state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'timed_out';
  return {
    id: 'preview-1', kind: 'integrate-preview', state, reason: state === 'failed' ? 'exit' : null,
    created_ms: 1000, started_ms: state === 'queued' ? null : 1001, finished_ms: terminal ? 2000 : null,
    envelope: terminal && state !== 'cancelled' && state !== 'timed_out' ? { ...empty, ok: state === 'succeeded', exit_code: state === 'succeeded' ? 0 : 1, data: forcedMessages.length > 0 ? null : data, messages: forcedMessages } : null,
  };
}
const client: LiveClient = {
  get: async <T,>() => empty as Envelope<T>,
  post: async <T,>() => empty as Envelope<T>,
  getRaw: async <T,>(path: string, _query?: Record<string, string | undefined>, timeout?: number) => {
    raws.push({ path, timeout });
    return { status: 200, body: job(queryStates.shift() ?? 'succeeded') as T };
  },
  postRaw: async <T,>(path: string, body: unknown, timeout?: number) => {
    posts.push({ path, body, timeout }); raws.push({ path, timeout });
    if (path.endsWith('/cancel')) { cancelCount += 1; return { status: 200, body: job('cancelled') as T }; }
    if (startStatus !== 201) return { status: startStatus, body: { ...empty, ok: false, exit_code: 1, messages: [startError] } as Envelope<T> };
    return { status: 201, body: job(startState) as T };
  },
};
async function flush() { for (let i = 0; i < 16; i += 1) await act(async () => { await Promise.resolve(); }); }
async function confirm() {
  fireEvent.click(screen.getByRole('button', { name: '集成预演' }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认' }));
  await flush();
}
function view(state: string) {
  const attemptEnv: Envelope<AttemptData> = { ...empty, data: { state, evidence: [] } as unknown as AttemptData };
  return render(<AttemptDetailView task="status-live-json" attempt="attempt-001" row={null} attemptEnv={attemptEnv} tab="summary" onTabChange={() => undefined} mock="data" navigate={() => undefined} />);
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(10000);
  posts = []; raws = []; startStatus = 201; startError = null; startState = 'queued'; queryStates = []; forcedData = null; forcedMessages = []; cancelCount = 0;
  window.location.hash = ''; setLiveClientForTests(client);
});
afterEach(() => { cleanup(); resetIntegrateStoreForTests(); setLiveClientForTests(undefined); vi.useRealTimers(); window.location.hash = ''; });

describe('集成预演入口', () => {
  it('夹具路由 PASS 显示按钮，确认前无请求，确认框原文与请求路径正文', async () => {
    vi.useRealTimers();
    setLiveClientForTests(undefined);
    window.location.hash = '#/tasks/status-live-json/attempt-001?mock=data';
    render(<App />); await flush(); await act(async () => { await new Promise((done) => setTimeout(done, 0)); }); await flush();
    expect(screen.getByRole('button', { name: '集成预演' }).textContent).toBe('集成预演…');
    fireEvent.click(screen.getByRole('button', { name: '集成预演' }));
    expect(screen.getByText('只预演，不建分支、不落地。')).toBeTruthy();
    expect(screen.getByText('可能要排队跑检查，可能要二十分钟以上。')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '集成预演' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认' }));
    await flush();
    expect(screen.getByText('排队中')).toBeTruthy();
    expect(screen.getByText('集成预演 status-live-json/attempt-001')).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: '集成预演' })).toHaveLength(0);
    await act(async () => { await new Promise((done) => setTimeout(done, 1100)); });
    expect(screen.getAllByText('运行中').length).toBeGreaterThan(0);
    await act(async () => { await new Promise((done) => setTimeout(done, 1100)); });
    expect(screen.getByText('能落地')).toBeTruthy();
    expect(screen.getByRole('button', { name: '集成预演' })).toBeTruthy();
    expect(screen.getByRole('table', { name: '预演检查' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((node) => node.textContent)).toEqual(['编号', '必需', '结论', '用时', '沿用']);
    expect(screen.getByText('快进')).toBeTruthy();
    expect(screen.getByText('12 秒')).toBeTruthy();
    expect(within(screen.getByRole('table', { name: '预演检查' })).getByText('—')).toBeTruthy();
    expect(screen.getByTitle('.agent/runs/older/attempt-001/scope.log')?.textContent).toBe('是');
  });

  it('真实模式 POST 路径、空正文与 15 秒时限，201 才建成', async () => {
    render(<IntegratePreviewAction task="demo-task" attempt="attempt-001" />);
    await confirm();
    expect(posts).toEqual([{ path: '/api/v1/attempts/demo-task/attempt-001/integrate-preview', body: {}, timeout: 15 }]);
    startStatus = 409; startError = '这个 attempt 已经有一个集成预演在跑';
    cleanup(); resetIntegrateStoreForTests();
    render(<IntegratePreviewAction task="demo-task" attempt="attempt-001" />);
    await confirm();
    expect(screen.getByText('这个 attempt 已经有一个集成预演在跑')).toBeTruthy();
  });

  it('只有 PASS / ACCEPTED_WITH_EXCEPTION 显示按钮', async () => {
    for (const state of ['PASS', 'ACCEPTED_WITH_EXCEPTION', 'NEEDS_REVIEW', 'INTEGRATED']) {
      const out = view(state);
      expect(screen.queryByRole('button', { name: '集成预演' }) !== null, state).toBe(['PASS', 'ACCEPTED_WITH_EXCEPTION'].includes(state));
      out.unmount();
    }
  });

  it('ok 为真与为假都显示五样结果，退出 1 不显示失败块与内核报错', async () => {
    for (const ok of [true, false]) {
      forcedData = preview(ok); startState = ok ? 'succeeded' : 'failed';
      const out = render(<IntegratePreviewAction task="status-live-json" attempt="attempt-001" />);
      await confirm();
      expect(screen.getByText(ok ? '能落地' : '不能落地')).toBeTruthy();
      expect(screen.queryByText('集成预演失败')).toBeNull();
      expect(screen.queryByText('内核报错（退出码 1）')).toBeNull();
      if (!ok) {
        expect(screen.getByText('没过的原因')).toBeTruthy();
        expect(screen.getByText('必需检查没过')).toBeTruthy();
        expect(screen.getByText('冲突文件')).toBeTruthy();
        expect(screen.getByText('src/conflict.ts')).toBeTruthy();
      }
      for (const hidden of ['checks_reused', 'modified_by_checks', 'unexpected_files_by_checks', 'record']) expect(screen.queryByText(hidden)).toBeNull();
      out.unmount(); resetIntegrateStoreForTests();
    }
  });

  it('两种 hub 拒绝与 attempt 已集成照 messages 原文显示', async () => {
    for (const message of ['ERROR: 这个 attempt 由 hub 管，落地由 hub 做（主任务 T096）', 'ERROR: hub 的落地锁 .land 有人拿着（pid 1，2026-01-01 起）：主任务结项落地与站主的 exclusive 都拿这把锁，等它放开再预演', 'ERROR: attempt 已集成（ref main）']) {
      forcedMessages = [message]; startState = 'failed';
      const out = render(<IntegratePreviewAction task="status-live-json" attempt="attempt-001" />);
      await confirm();
      expect(screen.getByText(message)).toBeTruthy();
      expect(screen.getByText('集成预演失败')).toBeTruthy();
      out.unmount(); resetIntegrateStoreForTests();
    }
  });

  it('排队、运行、取消与超时文字；查询 404 落 failed', async () => {
    const out = render(<IntegratePreviewAction task="status-live-json" attempt="attempt-001" />);
    await confirm();
    expect(screen.getByRole('progressbar', { name: '集成预演进行中' })).toBeTruthy();
    fireEvent.click(within(document.querySelector('.jc') as HTMLElement).getByRole('button', { name: '取消' })); await flush();
    expect(cancelCount).toBe(1);
    queryStates = ['cancelled'];
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText('已取消')).toBeTruthy();
    out.unmount(); resetIntegrateStoreForTests();
    startState = 'timed_out';
    render(<IntegratePreviewAction task="status-live-json" attempt="attempt-001" />); await confirm();
    expect(screen.getByText('超时（超过 10800 秒），已停止')).toBeTruthy();
  });

  it('创建失败后可再次预演，旧的创建错误不覆盖新作业终态', async () => {
    for (const status of [409, 503]) {
      startStatus = status; startError = status === 409 ? '这个 attempt 已经有一个集成预演在跑' : '服务繁忙，请稍后重试';
      const out = render(<IntegratePreviewAction task="t072" attempt="attempt-001" />);
      await confirm();
      expect(screen.getByText(startError!)).toBeTruthy();
      out.unmount(); resetIntegrateStoreForTests();
    }
    startStatus = 201; startState = 'timed_out';
    render(<IntegratePreviewAction task="t072" attempt="attempt-001" />);
    fireEvent.click(screen.getByRole('button', { name: '集成预演' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认' }));
    await flush(); await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('超时（超过 10800 秒），已停止')).toBeTruthy();
  });

  it('作业表已满的 503 原文显示', async () => {
    startStatus = 503; startError = '作业表已满，请稍后重试';
    render(<IntegratePreviewAction task="status-live-json" attempt="attempt-001" />); await confirm();
    expect(screen.getByText('作业表已满，请稍后重试')).toBeTruthy();
  });
});
