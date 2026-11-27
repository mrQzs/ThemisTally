// 七端各岗位一节自测（合同第 12 步 / D02–D06、D12）：合计行三种花费、两张表的列与格式、tt-num、名册外的工人、
// 「按主任务」默认收起与展开、读取中／出错（[重试]）／空态、出错不牵连上面的执行端卡与两张旧表、StrictMode 下读回。
import { cleanup, fireEvent, render, act } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubMetricsSection } from '../src/pages/readonly2/logs-HubMetrics';
import { LogsView } from '../src/pages/readonly2/logs-LogsView';
import type { UsageData } from '../src/api';
import { EMPTY_HUB_METRICS, HUB_METRICS_DATA } from '../src/mock/hub-metrics';

afterEach(cleanup);

const CMD = ['config', 'hub', 'metrics', '--json'];
const ok = (data: unknown) => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: CMD, elapsed_ms: 0 });
const bad = (code: number, messages: string[]) => ({ ok: false, exit_code: code, data: null, output: [], messages, command: CMD, elapsed_ms: 0 });
const text = (el: Element | null) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function mount(reader: () => Promise<unknown>) {
  render(<HubMetricsSection reader={reader as never} />);
  await settle();
  return document.querySelector('section.r2-card') as HTMLElement;
}
function tableByHeaders(root: ParentNode, headers: string[]) {
  return Array.from(root.querySelectorAll('table')).find(
    (t) => JSON.stringify(Array.from(t.querySelectorAll('thead th')).map((th) => text(th))) === JSON.stringify(headers),
  ) as HTMLTableElement | undefined;
}
const rows = (table: Element) => Array.from(table.querySelectorAll('tbody tr'));
const cells = (row: Element) => Array.from(row.querySelectorAll('td'));
const cellsText = (row: Element) => cells(row).map((c) => text(c));
const toggleOf = (section: Element) => Array.from(section.querySelectorAll('button')).find((b) => text(b).startsWith('按主任务'));
const retryOf = (section: Element) => Array.from(section.querySelectorAll('button')).find((b) => text(b) === '重试');

const POST_HEADERS = ['岗位', '回合', '分钟', '花费', '读上下文 token', '其中缓存读', '输出 token', '交差退回'];
const TASK_HEADERS = ['主任务', '回合', '分钟', '花费', '执行端 attempt', '执行端分钟'];
const POST_ROWS = [
  ['协调人', '18', '21.1', '$0.84', '1,820,000', '1,510,000', '41,200', '0'],
  ['规划端', '3', '68.7', '$9.37', '0', '0', '0', '1'],
  ['合同端', '4', '36.8', '未回报', '2,450,000', '1,980,000', '63,100', '2'],
  ['门禁端', '2', '16.3', '未回报', '未回报', '未回报', '未回报', '未回报'],
  ['helper-x', '1', '0.8', '$0.02', '12,000', '0', '800', '0'],
];
const TASK_ROWS = [
  ['T079', '20', '106.7', '$8.10', '2', '52.0'],
  ['T080', '8', '37.0', '$2.13', '0', '0.0'],
];

// 除首列外每一格都带 tt-num（花费格写「未回报」时同样带：类按列位置加）。
function expectNumeric(row: Element) {
  for (const td of cells(row).slice(1)) expect(td.classList.contains('tt-num'), text(td)).toBe(true);
}

describe('七端各岗位：合计行', () => {
  it('部分回报：回合 · 分钟 · $X.XX（N 个回合回报了花费）· 执行端 attempt，独占一个元素', async () => {
    const s = await mount(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const want = '28 个回合 · 143.7 分钟 · $10.23（10 个回合回报了花费） · 执行端 2 个 attempt';
    const line = Array.from(s.querySelectorAll('*')).find((el) => text(el) === want) as HTMLElement | undefined;
    expect(line, '应有一个元素的整段文字逐字等于合计行').toBeTruthy();
    const nums = Array.from(line!.querySelectorAll('span.tt-num')).map((el) => text(el));
    expect(nums.length).toBeGreaterThanOrEqual(4);
    for (const n of nums) expect(want.includes(n), n).toBe(true);
    expect(nums.some((n) => n === '28')).toBe(true);
    expect(nums.some((n) => n === '143.7')).toBe(true);
    expect(nums.some((n) => n.includes('$10.23'))).toBe(true);
    expect(nums.some((n) => n === '2')).toBe(true);
  });

  it('全回报：只写 $X.XX，不带尾巴', async () => {
    const data = { ...HUB_METRICS_DATA, totals: { ...HUB_METRICS_DATA.totals, cost_turns: 28 } };
    const s = await mount(() => Promise.resolve(ok(data)));
    expect(text(s)).toContain('28 个回合 · 143.7 分钟 · $10.23 · 执行端 2 个 attempt');
    expect(text(s)).not.toContain('个回合回报了花费');
  });

  it('花费未回报：合计行写「花费未回报」，不接尾巴', async () => {
    const data = { ...HUB_METRICS_DATA, totals: { ...HUB_METRICS_DATA.totals, cost_usd: null, cost_turns: 0 } };
    const s = await mount(() => Promise.resolve(ok(data)));
    expect(text(s)).toContain('28 个回合 · 143.7 分钟 · 花费未回报 · 执行端 2 个 attempt');
  });
});

describe('七端各岗位：按岗位表', () => {
  it('八列与五行照夹具：岗位中文名、helper-x 原样、null 写「未回报」、0 写 0', async () => {
    const s = await mount(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const table = tableByHeaders(s, POST_HEADERS) as HTMLTableElement;
    expect(table, '应有八列的「按岗位」表').toBeTruthy();
    expect(rows(table).map(cellsText)).toEqual(POST_ROWS);
    for (const row of rows(table)) expectNumeric(row);
  });

  it('节的结构：section.r2-card 的 aria-labelledby 指向 h2.r2-usage__heading「七端各岗位」，没有内联 style 与 .tt-empty', async () => {
    const s = await mount(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const h2 = s.querySelector('h2') as HTMLElement;
    expect(text(h2)).toBe('七端各岗位');
    expect(h2.classList.contains('r2-usage__heading')).toBe(true);
    expect(document.getElementById(s.getAttribute('aria-labelledby') as string)).toBe(h2);
    expect(s.querySelectorAll('[style]').length).toBe(0);
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
  });
});

describe('七端各岗位：按主任务', () => {
  it('默认收起：按钮逐字「按主任务 2 个」、不带 aria-label、表不在文档里；展开出六列表，再点收起', async () => {
    const s = await mount(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const btn = toggleOf(s) as HTMLButtonElement;
    expect(btn, '应有「按主任务」按钮').toBeTruthy();
    expect(text(btn)).toBe('按主任务 2 个');
    expect(btn.getAttribute('aria-label')).toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(tableByHeaders(s, TASK_HEADERS), '收起时表不在文档里').toBeUndefined();
    fireEvent.click(btn);
    await settle();
    const table = tableByHeaders(s, TASK_HEADERS) as HTMLTableElement;
    expect(table, '展开后出表').toBeTruthy();
    expect(rows(table).map(cellsText)).toEqual(TASK_ROWS);
    for (const row of rows(table)) expectNumeric(row);
    expect(text(btn)).toBe('按主任务 2 个');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(btn);
    await settle();
    expect(tableByHeaders(s, TASK_HEADERS), '再点收起').toBeUndefined();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('七端各岗位：读取中、出错与空态', () => {
  it('读取中：写「正在读取…」，没有表、没有 .tt-empty', async () => {
    const s = await mount(() => new Promise(() => undefined));
    expect(text(s)).toContain('正在读取…');
    expect(Array.from(s.querySelectorAll('p.r2-dim')).some((p) => text(p).includes('正在读取…'))).toBe(true);
    expect(s.querySelectorAll('table').length).toBe(0);
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
  });

  it('出错：命令、退出码与原文（pre 里按行连）、[重试] 再读一次换成数据', async () => {
    let calls = 0;
    const s = await mount(() => {
      calls += 1;
      return calls === 1 ? Promise.resolve(bad(3, ['Permission denied', '第二行'])) : Promise.resolve(ok(HUB_METRICS_DATA));
    });
    expect(text(s)).toContain('没能读到七端各岗位：命令（config hub metrics --json）返回退出码 3。');
    const pre = s.querySelector('pre') as HTMLElement;
    expect(pre, 'messages 原文放在 pre 里').toBeTruthy();
    expect((pre.textContent ?? '').replace(/\s+$/, '')).toBe('Permission denied\n第二行');
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
    const before = calls;
    fireEvent.click(retryOf(s) as HTMLButtonElement);
    await settle();
    expect(calls).toBeGreaterThan(before);
    expect(text(document.querySelector('section.r2-card') as HTMLElement)).not.toContain('没能读到七端各岗位');
    expect(text(document.querySelector('section.r2-card') as HTMLElement))
      .toContain('28 个回合 · 143.7 分钟 · $10.23（10 个回合回报了花费） · 执行端 2 个 attempt');
  });

  it('读取函数 reject：按退出码 2、空原文处理，仍有 [重试]', async () => {
    const s = await mount(() => Promise.reject(new Error('boom')));
    expect(text(s)).toContain('没能读到七端各岗位：命令（config hub metrics --json）返回退出码 2。');
    expect(text(s)).not.toContain('boom');
    expect(retryOf(s)).toBeTruthy();
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
  });

  it('空态：写「这个仓库还没有七端的回合」，不渲染两张表与「按主任务 N 个」按钮', async () => {
    const s = await mount(() => Promise.resolve(ok(EMPTY_HUB_METRICS)));
    expect(Array.from(s.querySelectorAll('p.r2-dim')).some((p) => text(p).includes('这个仓库还没有七端的回合'))).toBe(true);
    expect(s.querySelectorAll('table').length).toBe(0);
    expect(toggleOf(s)).toBeUndefined();
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
    cleanup();
    const zero = { ...HUB_METRICS_DATA, totals: { ...HUB_METRICS_DATA.totals, turns: 0 } };
    const s2 = await mount(() => Promise.resolve(ok(zero)));
    expect(Array.from(s2.querySelectorAll('p.r2-dim')).some((p) => text(p).includes('这个仓库还没有七端的回合'))).toBe(true);
    expect(s2.querySelectorAll('table').length).toBe(0);
    expect(toggleOf(s2)).toBeUndefined();
  });

  it('这一节出错时上面的执行端卡与两张旧表照常显示', async () => {
    const usage = {
      executor: {
        attempts: [{ task: 't-one', attempt: 'attempt-001', requested_model: 'm/one', status: 'known', usage: { input: 1234567, output: 7, cacheRead: 1000, cacheWrite: 0, totalTokens: 1235574 } }],
        counts: { known: 1, partial: 0, unknown: 0 },
        skipped_links: 0,
        totals: { input: 1234567, output: 7, cacheRead: 1000, cacheWrite: 0, totalTokens: 1235574 },
        by_model: [{ requested_model: 'm/one', known: 1, partial: 0, unknown: 0, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 250000 } }],
      },
      planner: {},
    } as unknown as UsageData;
    render(<LogsView data={usage} searchLogs={vi.fn() as never} getHubMetrics={vi.fn(() => Promise.resolve(bad(3, ['x']))) as never} />);
    await settle();
    const tab = Array.from(document.querySelectorAll('[role="tab"]')).find((t) => text(t) === '用量') as HTMLElement;
    fireEvent.click(tab);
    await settle();
    const panel = document.querySelector('[role="tabpanel"]') as HTMLElement;
    expect(text(panel)).toContain('执行端（Pi）');
    expect(text(panel)).toContain('规划端');
    expect(tableByHeaders(panel, ['任务', 'attempt', '模型', '状态', 'input', 'output', 'cacheRead', 'cacheWrite', '合计']), '按 attempt 表照常').toBeTruthy();
    expect(tableByHeaders(panel, ['模型', '回报情况', '占比', 'input', 'output', '合计']), '按模型表照常').toBeTruthy();
    expect(text(panel)).toContain('没能读到七端各岗位');
  });
});

describe('七端各岗位：StrictMode', () => {
  it('开发模式把效应跑两遍：读回后合计行在文档里，不停在「正在读取…」', async () => {
    const reader = vi.fn(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    render(
      <StrictMode>
        <HubMetricsSection reader={reader as never} />
      </StrictMode>,
    );
    await settle();
    expect(reader.mock.calls.length, '读取函数被调用过（次数不钉死）').toBeGreaterThanOrEqual(1);
    const s = document.querySelector('section.r2-card') as HTMLElement;
    expect(text(s)).not.toContain('正在读取…');
    expect(text(s)).toContain('28 个回合 · 143.7 分钟 · $10.23（10 个回合回报了花费） · 执行端 2 个 attempt');
    expect(tableByHeaders(s, POST_HEADERS), '读回后「按岗位」表在文档里').toBeTruthy();
    expect((toggleOf(s) as HTMLButtonElement).getAttribute('aria-expanded'), '按主任务默认收起').toBe('false');
  });
});
