import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Envelope, RunAssessment, RunAssessmentRow } from '../src/api';
import { getRunAssessment } from '../src/api';
import { RunAssessmentPanel } from '../src/components/RunAssessmentPanel';
import { AttemptDetailView } from '../src/pages/tasks/AttemptDetailView';

vi.mock('../src/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/api')>(),
  getRunAssessment: vi.fn(),
}));
const request = vi.mocked(getRunAssessment);

const base: RunAssessment = {
  mode: 'on', seconds_since_new_event: 37, output_is_repeating: false,
  status: 'answered', reason: null, readings: { progressing: 1, blocked: 0, looping: 0, done: 0 },
  action: 'keep_waiting', confidence: 0.71, overridden: false, alert: false,
};
function row(assessment: RunAssessment | null = { ...base }): RunAssessmentRow {
  return { attempt: 't072/attempt-001', state: 'RUNNING', assessment };
}
function envelope(rows: RunAssessmentRow[] | null): Envelope<RunAssessmentRow[]> {
  return { ok: true, exit_code: 0, data: rows, output: [], messages: [], command: [], elapsed_ms: 0 };
}
function mountPanel() {
  render(<RunAssessmentPanel task="t072" attempt="attempt-001" />);
}
function click(text: string) { fireEvent.click(screen.getByRole('button', { name: text })); }
async function confirm() {
  click('判断一下');
  await act(async () => { click('确认'); });
}
beforeEach(() => request.mockReset());
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('运行健康判断面板', () => {
  it('确认前与取消后都不发请求，确认块有读屏名称', () => {
    mountPanel();
    click('判断一下');
    expect(screen.getByText('会调用决策模型、花一点钱')).toBeTruthy();
    expect(screen.getByRole('group', { name: '运行健康判断' })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
    click('取消');
    expect(screen.getByRole('button', { name: '判断一下' })).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it('确认后只请求一次并显示读取中，再点要重新确认', async () => {
    let resolve!: (env: Envelope<RunAssessmentRow[]>) => void;
    request.mockReturnValue(new Promise((done) => { resolve = done; }));
    mountPanel();
    click('判断一下');
    await act(async () => { click('确认'); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('t072', 'attempt-001');
    expect(screen.getByText('正在判断…')).toBeTruthy();
    await act(async () => { resolve(envelope([row()])); });
    expect(screen.getByText('37 秒没有新事件')).toBeTruthy();
    click('判断一下');
    expect(screen.getByText('会调用决策模型、花一点钱')).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('answered 显示事实、建议、置信度与醒目的压过/提醒，不显示读数', async () => {
    request.mockResolvedValue(envelope([row({ ...base, overridden: true, alert: true })]));
    mountPanel();
    await confirm();
    expect(screen.getByText('37 秒没有新事件')).toBeTruthy();
    expect(screen.getByText('尾部没有重复')).toBeTruthy();
    expect(screen.getByText('建议 继续等')).toBeTruthy();
    expect(screen.getByText('置信度 0.71')).toBeTruthy();
    expect(screen.getByText('事实压过了模型')).toBeTruthy();
    expect(screen.getByText('决策模型建议注意')).toBeTruthy();
    expect(screen.queryByText(/progressing|blocked|looping/)).toBeNull();
    expect(document.querySelector('.run-assessment__warning')).toBeTruthy();
  });

  it('answered 的动作映射与无置信度、重复尾部', async () => {
    request.mockResolvedValue(envelope([row({ ...base, action: 'prepare_next_contract', confidence: null, output_is_repeating: true })]));
    mountPanel();
    await confirm();
    expect(screen.getByText('建议 准备下一版合同')).toBeTruthy();
    expect(screen.getByText('尾部在重复')).toBeTruthy();
    expect(screen.queryByText(/置信度/)).toBeNull();
  });

  it('no_opinion 显示原因原文与事实、建议', async () => {
    request.mockResolvedValue(envelope([row({ ...base, status: 'no_opinion', reason: 'http_500', action: 'collect' })]));
    mountPanel();
    await confirm();
    expect(screen.getByText('模型没有意见：http_500')).toBeTruthy();
    expect(screen.getByText('37 秒没有新事件')).toBeTruthy();
    expect(screen.getByText('尾部没有重复')).toBeTruthy();
    expect(screen.getByText('建议 收集证据')).toBeTruthy();
  });

  it('no_opinion 的空原因只显示模型没有意见', async () => {
    request.mockResolvedValue(envelope([row({ ...base, status: 'no_opinion', reason: '' })]));
    mountPanel();
    await confirm();
    expect(screen.getByText('模型没有意见')).toBeTruthy();
  });

  it('assessment 为 null 显示决策没开或读不到事件', async () => {
    request.mockResolvedValue(envelope([row(null)]));
    mountPanel();
    await confirm();
    expect(screen.getByText('决策没开或读不到事件')).toBeTruthy();
  });

  it('行里没有 assessment 键显示已经不在运行', async () => {
    request.mockResolvedValue(envelope([{ attempt: 't072/attempt-001', state: 'PASS' } as RunAssessmentRow]));
    mountPanel();
    await confirm();
    expect(screen.getByText('这个 attempt 已经不在运行')).toBeTruthy();
  });

  it('空数据显示标题与空报错，不自动重试', async () => {
    request.mockResolvedValue(envelope(null));
    mountPanel();
    await confirm();
    expect(screen.getByText('没能取到判断')).toBeTruthy();
    expect(document.querySelector('pre')?.textContent).toBe('');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('信封失败或没找到行显示标题与内核报错原文', async () => {
    request.mockResolvedValue({ ...envelope(null), ok: false, messages: ['ERROR: 一', 'ERROR: 二'] });
    mountPanel();
    await confirm();
    expect(screen.getByText('没能取到判断')).toBeTruthy();
    expect(document.querySelector('pre')?.textContent).toBe('ERROR: 一\nERROR: 二');
    request.mockResolvedValue(envelope([]));
    await confirm();
    expect(screen.getByText('没能取到判断')).toBeTruthy();
    expect(document.querySelector('pre')?.textContent).toBe('');
  });


  it('拿到结果后推进假计时器不轮询', async () => {
    vi.useFakeTimers();
    request.mockResolvedValue(envelope([row()]));
    mountPanel();
    await confirm();
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('详情页只在 RUNNING 接线', () => {
  function mountDetail(state: string) {
    render(<AttemptDetailView task="t072" attempt="attempt-001" row={null} attemptEnv={{
      ok: true, exit_code: 0, data: { task: 't072', attempt: 'attempt-001', state, state_at: '', summary: null, evidence: [], skipped_links: 0 } as never,
      output: [], messages: [], command: [], elapsed_ms: 0,
    }} tab="summary" onTabChange={() => {}} mock="offline" navigate={() => {}} />);
  }
  it('RUNNING 有按钮，位置在 head 后 meta 前，不在下一步', () => {
    mountDetail('RUNNING');
    const assess = document.querySelector('.tasks-detail__assess')!;
    expect(assess.previousElementSibling?.className).toBe('tasks-detail__head');
    expect(assess.nextElementSibling?.className).toBe('tasks-detail__meta');
    expect(assess.querySelector('.tt-next')).toBeNull();
    expect(screen.getByRole('button', { name: '判断一下' })).toBeTruthy();
  });
  it('NEEDS_REVIEW 没有按钮', () => {
    mountDetail('NEEDS_REVIEW');
    expect(screen.queryByRole('button', { name: '判断一下' })).toBeNull();
  });
});
