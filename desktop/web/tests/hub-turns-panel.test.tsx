// 回合面板与切换：注入读取函数，覆盖缓存、复位、四态、最后请求、八列与组件库单选语义。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { HubTurnsPanel, HubTurnsSwitch, type HubTurnsReader } from '../src/pages/readonly1/hub-TurnsPanel';
import type { Envelope, HubTurn, HubTurnsData } from '../src/api';

afterEach(cleanup);

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function turn(over: Partial<HubTurn> = {}): HubTurn {
  return {
    turn_id: 'turn-1', session_key: 'T072-5-exec', agent: 'exec-step', started_at: null, finished_at: null,
    seconds: 738, exit_code: 0, output_ok: true, timed_out: false, violations: 0, deliver_refusals: 0,
    cost_usd: 0.42, prompt_tokens: 1000, cache_read_tokens: 2000, output_tokens: 300,
    adapter: 'pi', model_requested: 'step-5-preview', models: null, binding_profile: null,
    effort_requested: null, effort_mapped: null, effort_effective: 'high', quizs_fallback: null,
    ...over,
  };
}

function data(over: Partial<HubTurnsData> = {}): HubTurnsData {
  return {
    schema_version: 'hub-turns.v1', task: 'T072', turns: [turn()], truncated: false,
    totals: { turns: 5, seconds: 96, cost_usd: 0.5, cost_turns: 5, exec_attempts: 1, exec_seconds: 100 },
    ...over,
  };
}

function envelope(value: HubTurnsData): Envelope<HubTurnsData> {
  return { ok: true, exit_code: 0, data: value, output: [], messages: [], command: [], elapsed_ms: 0 };
}

function bad(messages: string[]): Envelope<HubTurnsData> {
  return { ok: false, exit_code: 1, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}

function deferred(): { promise: Promise<Envelope<HubTurnsData>>; resolve: (env: Envelope<HubTurnsData>) => void } {
  let resolve!: (env: Envelope<HubTurnsData>) => void;
  const promise = new Promise<Envelope<HubTurnsData>>((done) => { resolve = done; });
  return { promise, resolve };
}

async function settle(): Promise<void> {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}

const radio = (container: HTMLElement, label: string): HTMLButtonElement =>
  Array.from(container.querySelectorAll('button[role="radio"]')).find((item) => text(item) === label) as HTMLButtonElement;

const letters = <div>信件内容</div>;

describe('信件与回合切换', () => {
  it('默认信件不读取；切回合读一次 (T072, 200)，切回切来不重读', async () => {
    const load = vi.fn<HubTurnsReader>(() => Promise.resolve(envelope(data())));
    const { container } = render(<HubTurnsSwitch task="T072" load={load}>{letters}</HubTurnsSwitch>);
    expect(text(radio(container, '信件'))).toBe('信件');
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(radio(container, '回合'));
    expect(text(container.querySelector('.hub-turns__hint'))).toBe('正在读取…');
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith('T072', 200);
    const panel = container.querySelector('.hub-turns');
    fireEvent.click(radio(container, '信件'));
    expect((container.querySelector('.hub-turns') as HTMLElement).parentElement?.hidden).toBe(true);
    fireEvent.click(radio(container, '回合'));
    expect(container.querySelector('.hub-turns')).toBe(panel);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('容器 key 变化复位信件，不自动读取', async () => {
    const load = vi.fn<HubTurnsReader>(() => Promise.resolve(envelope(data())));
    const { container, rerender } = render(<HubTurnsSwitch key="T072" task="T072" load={load}>{letters}</HubTurnsSwitch>);
    fireEvent.click(radio(container, '回合'));
    await settle();
    rerender(<HubTurnsSwitch key="T073" task="T073" load={load}>{letters}</HubTurnsSwitch>);
    expect(radio(container, '信件').getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('.hub-turns')).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('组件库语义：radiogroup 与 radio 的 aria-checked 逐字 true/false', () => {
    const load: HubTurnsReader = () => Promise.resolve(envelope(data()));
    const { container } = render(<HubTurnsSwitch task="T072" load={load}>{letters}</HubTurnsSwitch>);
    const group = container.querySelector('[role="radiogroup"]') as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('信件、回合与材料');
    expect(group.querySelectorAll('[role="radio"]')).toHaveLength(6);
    expect(radio(container, '信件').getAttribute('aria-checked')).toBe('true');
    expect(radio(container, '回合').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(radio(container, '回合'));
    expect(radio(container, '信件').getAttribute('aria-checked')).toBe('false');
    expect(radio(container, '回合').getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[aria-pressed]')).toBeNull();
  });
});

describe('回合面板四态与请求生命周期', () => {
  it('读取中逐字「正在读取…」', () => {
    const load: HubTurnsReader = () => new Promise<Envelope<HubTurnsData>>(() => {});
    const { container } = render(<HubTurnsPanel task="T072" load={load} />);
    expect(text(container.querySelector('.hub-turns__hint'))).toBe('正在读取…');
    expect(container.querySelector('table')).toBeNull();
  });

  it('出错带内核原文与重试；重试再读一次', async () => {
    const load = vi.fn<HubTurnsReader>(() => Promise.resolve(bad(['ERROR: 读不出回合', '第二行原文'])));
    const { container } = render(<HubTurnsPanel task="T072" load={load} />);
    await settle();
    expect(text(container.querySelector('.hub-turns__error-title'))).toBe('没能读到回合');
    expect(text(container.querySelector('.hub-turns__error-msg'))).toBe('ERROR: 读不出回合 第二行原文');
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((item) => text(item) === '重试') as HTMLButtonElement);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('连接中断时错误正文为空，仍可重试', async () => {
    const load = vi.fn<HubTurnsReader>(() => Promise.reject(new Error('offline')));
    const { container } = render(<HubTurnsPanel task="T072" load={load} />);
    await settle();
    expect(text(container.querySelector('.hub-turns__error-msg'))).toBe('');
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((item) => text(item) === '重试') as HTMLButtonElement);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('空数组写「这个主任务还没有回合」，没有合计或表格', async () => {
    const load: HubTurnsReader = () => Promise.resolve(envelope(data({ turns: [] })));
    const { container } = render(<HubTurnsPanel task="T072" load={load} />);
    await settle();
    expect(text(container.querySelector('.hub-turns__hint'))).toBe('这个主任务还没有回合');
    expect(container.querySelector('.hub-turns__summary')).toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });

  it('只认最后一次请求：慢的旧响应不能盖掉新结果', async () => {
    const first = deferred();
    const second = deferred();
    const load = vi.fn<HubTurnsReader>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { container, rerender } = render(<HubTurnsPanel task="T072" load={load} />);
    rerender(<HubTurnsPanel task="T073" load={load} />);
    await act(async () => { second.resolve(envelope(data({ task: 'T073', turns: [turn({ session_key: 'T073', agent: 'new-worker' })] }))); });
    await settle();
    await act(async () => { first.resolve(envelope(data({ turns: [turn({ agent: 'old-worker' })] }))); });
    await settle();
    expect(container.querySelector('table')?.getAttribute('aria-label')).toBe('T073 的回合');
    expect(text(container.querySelector('tbody'))).toContain('new-worker');
    expect(text(container.querySelector('tbody'))).not.toContain('old-worker');
  });

  it('挂载后立刻卸载，晚到的响应不写状态', async () => {
    const pending = deferred();
    const load: HubTurnsReader = () => pending.promise;
    const { container, unmount } = render(<HubTurnsPanel task="T072" load={load} />);
    unmount();
    await act(async () => { pending.resolve(envelope(data())); });
    await settle();
    expect(container.textContent).toBe('');
    expect(container.querySelector('table')).toBeNull();
  });
});

describe('回合的合计、提示与八列表格', () => {
  it('合计按 totals 五行，truncated 提示在下一行', async () => {
    const load: HubTurnsReader = () => Promise.resolve(envelope(data({ truncated: true })));
    const { container } = render(<HubTurnsPanel task="T072" load={load} />);
    await settle();
    expect(text(container.querySelector('.hub-turns__summary'))).toBe('5 个回合 · 1.6 分钟 · $0.50 · 执行端 1 个 attempt');
    expect(container.querySelector('.hub-turns__summary')?.nextElementSibling?.className).toBe('hub-turns__note');
    expect(text(container.querySelector('.hub-turns__note'))).toBe('只显示最后 200 个回合');
    expect(Array.from(container.querySelectorAll('.hub-turns__summary .tt-num')).map((el) => text(el))).toEqual(['5', '1.6', '$0.50', '1']);
  });

  it('八列表头、scope、逐列取值、行序与数字 tt-num', async () => {
    const load: HubTurnsReader = () => Promise.resolve(envelope(data({ turns: [
      turn({ turn_id: 'a', session_key: null, agent: 'outside-worker', started_at: '坏时刻', output_ok: null, cost_usd: null, prompt_tokens: null, cache_read_tokens: null, output_tokens: null, adapter: null, model_requested: null, effort_effective: null }),
      turn({ turn_id: 'b', session_key: 'T072-3-gate-pre', agent: 'gate-sonnet', output_ok: false, exit_code: 3, violations: 1 }),
      turn({ turn_id: 'c', session_key: 'T072', agent: 'womovie-c8', timed_out: true, output_ok: false, exit_code: null, seconds: 60 }),
    ] })));
    const { container } = render(<HubTurnsPanel task="T072" load={load} />);
    await settle();
    const table = container.querySelector('table') as HTMLTableElement;
    expect(table.getAttribute('aria-label')).toBe('T072 的回合');
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual(['阶段', '岗位', '开始', '用时（分钟）', '结局', '花费', 'token', '载体']);
    expect(Array.from(table.querySelectorAll('thead th')).every((th) => th.getAttribute('scope') === 'col')).toBe(true);
    const rows = Array.from(table.querySelectorAll('tbody tr'));
    const cells = rows.map((row) => Array.from(row.querySelectorAll('td')).map((cell) => text(cell)));
    expect(cells).toEqual([
      ['—', 'outside-worker', '坏时刻', '12.3', '未记', '未回报', '未回报', '—'],
      ['门禁（战前）', '门禁端', '—', '12.3', '没交上（退出 3） · 越权 1', '$0.42', '读 1,000 · 缓存 2,000 · 出 300', 'pi · step-5-preview · 档位 high'],
      ['协调', '协调人', '—', '1.0', '超时', '$0.42', '读 1,000 · 缓存 2,000 · 出 300', 'pi · step-5-preview · 档位 high'],
    ]);
    expect(rows.map((row) => row.querySelectorAll('td')[3]?.classList.contains('tt-num'))).toEqual([true, true, true]);
    expect(rows.every((row) => row.querySelectorAll('td')[5]?.classList.contains('tt-num'))).toBe(true);
    expect(Array.from(table.querySelectorAll('thead th')).filter((th) => th.classList.contains('tt-num')).map((th) => text(th))).toEqual(['用时（分钟）', '花费']);
    expect(rows[1]?.querySelectorAll('td')[6]?.querySelectorAll('.tt-num')).toHaveLength(3);
  });
});
