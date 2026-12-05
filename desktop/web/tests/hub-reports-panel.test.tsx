import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { getHubReports, type Envelope, type HubReportsData, type HubReportsStage } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_HUB_REPORTS, HUB_REPORTS_DATA } from '../src/mock/hub-reports';
import { HubReportsPanel, type HubReportsReader } from '../src/pages/readonly1/hub-ReportsPanel';
import { HubTurnsSwitch } from '../src/pages/readonly1/hub-TurnsPanel';

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>();
  return { ...actual, getHubReports: vi.fn(actual.getHubReports) };
});

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const radio = (container: HTMLElement, label: string): HTMLButtonElement =>
  Array.from(container.querySelectorAll('button[role="radio"]')).find((item) => text(item) === label) as HTMLButtonElement;
const envelope = (data: HubReportsData): Envelope<HubReportsData> => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 0 });
const bad = (messages: string[]): Envelope<HubReportsData> => ({ ok: false, exit_code: 1, data: null, output: [], messages, command: [], elapsed_ms: 0 });
const stageTitles = (container: HTMLElement): string[] => Array.from(container.querySelectorAll('.hub-reports__stage-title')).map((el) => text(el));
const deferred = (): { promise: Promise<Envelope<HubReportsData>>; resolve: (env: Envelope<HubReportsData>) => void } => {
  let resolve!: (env: Envelope<HubReportsData>) => void;
  const promise = new Promise<Envelope<HubReportsData>>((done) => { resolve = done; });
  return { promise, resolve };
};
async function settle(): Promise<void> {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
function forTask(task: string): HubReportsData {
  const rename = (value: string): string => value.replaceAll('T072', task);
  return {
    ...HUB_REPORTS_DATA, task,
    stages: HUB_REPORTS_DATA.stages.map((stage) => ({ ...stage, stage: rename(stage.stage) })),
    coordinator: HUB_REPORTS_DATA.coordinator === null ? null : { ...HUB_REPORTS_DATA.coordinator, stage: task },
  };
}

beforeEach(async () => {
  location.hash = '#/overview?mock=data';
  const actual = await vi.importActual<typeof import('../src/api')>('../src/api');
  vi.mocked(getHubReports).mockReset().mockImplementation(actual.getHubReports);
});
afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  location.hash = '#/overview?mock=data';
});

describe('材料面板四段与阶段', () => {
  it('读取中逐字提示，不画表', () => {
    const load: HubReportsReader = () => new Promise(() => {});
    const { container } = render(<HubReportsPanel task="T072" section="oracles" load={load} />);
    expect(text(container.querySelector('.hub-reports__hint'))).toBe('正在读取…');
    expect(container.querySelector('table')).toBeNull();
  });

  it('基准测试四列、短提交、时刻与空值', async () => {
    const { container } = render(<HubReportsPanel task="T072" section="oracles" load={() => Promise.resolve(envelope(HUB_REPORTS_DATA))} />);
    await settle();
    const table = container.querySelector('table') as HTMLTableElement;
    expect(table.getAttribute('aria-label')).toBe('T072 的基准测试');
    expect(Array.from(table.querySelectorAll('thead th')).map((el) => text(el))).toEqual(['版本', '提交', '时刻', '门禁文件']);
    expect(Array.from(table.querySelectorAll('tbody tr')).map((row) => Array.from(row.querySelectorAll('td')).map((el) => text(el)))).toEqual([
      ['base v1', 'aaaaaaaa', '2026-11-30T01:00:00Z', 'tests/test_gate_base.py'],
      ['base v2', 'bbbbbbbb', '—', 'tests/test_gate_base.py'],
      ['ui v1', 'cccccccc', '2026-11-30T02:00:00Z', 'ts/packages/ui/test/routes-auth.test.ts'],
    ]);
  });

  it('基准测试空数组只给空态', async () => {
    const { container } = render(<HubReportsPanel task="T072" section="oracles" load={() => Promise.resolve(envelope(EMPTY_HUB_REPORTS))} />);
    await settle();
    expect(text(container.querySelector('.hub-reports__hint'))).toBe('这个主任务还没有基准测试');
    expect(container.querySelector('table')).toBeNull();
  });

  it('门禁两块按次序，战后带计数与变异表', async () => {
    const { container } = render(<HubReportsPanel task="T072" section="gates" load={() => Promise.resolve(envelope(HUB_REPORTS_DATA))} />);
    await settle();
    expect(stageTitles(container)).toEqual(['门禁（战前） · 门禁端', '门禁（战后） · 门禁端']);
    expect(text(container.querySelector('.hub-reports__mutations .hub-reports__note'))).toBe('抓住 3 · 漏掉 1 · 跳过 — · 出错 0');
    const table = container.querySelector('table[aria-label="T072 的变异记录"]') as HTMLTableElement;
    expect(Array.from(table.querySelectorAll('thead th')).map((el) => text(el))).toEqual(['编号', '名字', '结果']);
    expect(Array.from(table.querySelectorAll('tbody td')).map((el) => text(el))).toEqual(['m1', '基线', '抓住']);
  });

  it('审核与其余阶段标题、次序和工人中文名', async () => {
    const audit = render(<HubReportsPanel task="T072" section="audits" load={() => Promise.resolve(envelope(HUB_REPORTS_DATA))} />);
    await settle();
    expect(stageTitles(audit.container)).toEqual(['一审 · 审核端', '终审 · 审核端']);
    audit.unmount();
    const rest = render(<HubReportsPanel task="T072" section="rest" load={() => Promise.resolve(envelope(HUB_REPORTS_DATA))} />);
    await settle();
    expect(stageTitles(rest.container)).toEqual(['规划 · 规划端', '合同 · 合同端', '执行 · 执行端', 'JEV（战前） · JEV', 'JEV（战后） · JEV', '协调 · 协调人']);
  });

  it('阶段不存在与无报告分别给空态', async () => {
    const data = structuredClone(HUB_REPORTS_DATA);
    data.stages[0]!.exists = false;
    data.stages[1]!.report = null;
    const { container } = render(<HubReportsPanel task="T072" section="rest" load={() => Promise.resolve(envelope(data))} />);
    await settle();
    const stages = container.querySelectorAll('.hub-reports__stage');
    expect(text(stages[0]?.querySelector('.hub-reports__hint'))).toBe('这个阶段没有材料');
    expect(stages[0]?.querySelector('.hub-reports__report')).toBeNull();
    expect(text(stages[1]?.querySelector('.hub-reports__hint'))).toBe('这个阶段没有报告');
    expect(stages[1]?.querySelector('.hub-reports__report')).toBeNull();
  });

  it('报告纯文本、截断、历史、文件与证据，不显示 state', async () => {
    const data = structuredClone(HUB_REPORTS_DATA);
    data.stages[6]!.report = { text: '# 标题\n<b>不是元素</b>', bytes: 300000, truncated: true };
    const { container } = render(<HubReportsPanel task="T072" section="gates" load={() => Promise.resolve(envelope(data))} />);
    await settle();
    const postGate = container.querySelectorAll('.hub-reports__stage')[1] as HTMLElement;
    const report = postGate.querySelector('.hub-reports__report') as HTMLElement;
    expect(report.textContent).toBe('# 标题\n<b>不是元素</b>');
    expect(report.querySelector('b')).toBeNull();
    expect(text(postGate.querySelector('.hub-reports__note'))).toBe('报告过长，原文 300000 字节，只显示了前 204800 字节');
    expect(text(postGate.querySelectorAll('.hub-reports__note')[1])).toBe('历史报告 2 份');
    expect(Array.from(postGate.querySelectorAll('.hub-reports__files h4')).map((el) => text(el))).toEqual(['文件', '证据']);
    expect(Array.from(postGate.querySelectorAll('.hub-reports__files li')).map((el) => text(el))).toEqual(['result.json（42 字节）', 'gate/result.json（42 字节）']);
    expect(container.textContent).not.toContain('{"step":"done"}');
    expect(container.textContent).not.toContain('state.json');
  });

  it('空文件与证据不画两组，历史为零不画历史行', async () => {
    const data = structuredClone(EMPTY_HUB_REPORTS);
    data.stages[0]!.exists = true;
    data.stages[0]!.report = { text: '', bytes: 0, truncated: false };
    const { container } = render(<HubReportsPanel task="T072" section="rest" load={() => Promise.resolve(envelope(data))} />);
    await settle();
    expect(container.querySelector('.hub-reports__files')).toBeNull();
    expect(text(container.querySelector('.hub-reports__note'))).toBe('');
  });
});

describe('变异边界与空态', () => {
  it('null、空结果都不画计数和表', async () => {
    for (const mutation of [null, { record: 'x', caught: null, missed: null, skipped: null, error: null, results: [] }]) {
      const data = structuredClone(HUB_REPORTS_DATA);
      data.stages[6]!.mutation = mutation;
      const view = render(<HubReportsPanel task="T072" section="gates" load={() => Promise.resolve(envelope(data))} />);
      await settle();
      expect(text(view.container.querySelectorAll('.hub-reports__stage')[1]?.querySelector('.hub-reports__hint'))).toBe('没有变异记录');
      expect(view.container.querySelector('table[aria-label="T072 的变异记录"]')).toBeNull();
      expect(text(view.container.querySelector('.hub-reports__mutations .hub-reports__note'))).toBe('');
      view.unmount();
    }
  });

  it('四个计数与三列 null 写破折号，未知状态原样', async () => {
    const data = structuredClone(HUB_REPORTS_DATA);
    data.stages[6]!.mutation = {
      record: 'x', caught: null, missed: null, skipped: null, error: null,
      results: [{ id: null, name: null, status: null }, { id: 'm2', name: '第二项', status: 'timeout' }],
    };
    const { container } = render(<HubReportsPanel task="T072" section="gates" load={() => Promise.resolve(envelope(data))} />);
    await settle();
    expect(text(container.querySelector('.hub-reports__mutations .hub-reports__note'))).toBe('抓住 — · 漏掉 — · 跳过 — · 出错 —');
    expect(Array.from(container.querySelectorAll('table[aria-label="T072 的变异记录"] tbody tr')).map((row) => Array.from(row.querySelectorAll('td')).map((el) => text(el)))).toEqual([
      ['—', '—', '—'], ['m2', '第二项', 'timeout'],
    ]);
  });
});

describe('错误重试与请求生命周期', () => {
  it('内核错误原文换行显示，重试重新读取', async () => {
    const load = vi.fn<HubReportsReader>().mockResolvedValueOnce(bad(['ERROR: 第一行', '第二行'])).mockResolvedValueOnce(envelope(HUB_REPORTS_DATA));
    const { container } = render(<HubReportsPanel task="T072" section="oracles" load={load} />);
    await settle();
    expect(text(container.querySelector('.hub-reports__error-title'))).toBe('没能读到材料');
    expect(text(container.querySelector('.hub-reports__error-msg'))).toBe('ERROR: 第一行 第二行');
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((el) => text(el) === '重试') as HTMLButtonElement);
    await settle();
    expect(load).toHaveBeenCalledTimes(2);
    expect(container.querySelector('table')).not.toBeNull();
  });

  it('连接中断正文为空，仍有标题与重试', async () => {
    const load = vi.fn<HubReportsReader>(() => Promise.reject(new Error('offline')));
    const { container } = render(<HubReportsPanel task="T072" section="oracles" load={load} />);
    await settle();
    expect(text(container.querySelector('.hub-reports__error-title'))).toBe('没能读到材料');
    expect(text(container.querySelector('.hub-reports__error-msg'))).toBe('');
    expect(text(Array.from(container.querySelectorAll('button')).find((el) => text(el) === '重试'))).toBe('重试');
  });

  it('换任务只认最后一次请求', async () => {
    const first = deferred();
    const second = deferred();
    const load = vi.fn<HubReportsReader>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { container, rerender } = render(<HubReportsPanel task="T072" section="oracles" load={load} />);
    rerender(<HubReportsPanel task="T073" section="oracles" load={load} />);
    await act(async () => { second.resolve(envelope(forTask('T073'))); });
    await act(async () => { first.resolve(envelope(HUB_REPORTS_DATA)); });
    await settle();
    expect(container.querySelector('table')?.getAttribute('aria-label')).toBe('T073 的基准测试');
  });

  it('卸载后晚到响应不写状态', async () => {
    const pending = deferred();
    const { container, unmount } = render(<HubReportsPanel task="T072" section="oracles" load={() => pending.promise} />);
    unmount();
    await act(async () => { pending.resolve(envelope(HUB_REPORTS_DATA)); });
    await settle();
    expect(container.textContent).toBe('');
    expect(container.querySelector('table')).toBeNull();
  });
});

describe('桩与真实读取', () => {
  it('empty 桩画基准测试空态', async () => {
    location.hash = '#/overview?mock=empty';
    const { container } = render(<HubReportsPanel task="T072" section="oracles" />);
    await settle();
    expect(text(container.querySelector('.hub-reports__hint'))).toBe('这个主任务还没有基准测试');
  });

  it('error 桩画错误态与重试', async () => {
    location.hash = '#/overview?mock=error';
    const { container } = render(<HubReportsPanel task="T072" section="oracles" />);
    await settle();
    expect(text(container.querySelector('.hub-reports__error-title'))).toBe('没能读到材料');
    expect(text(container.querySelector('.hub-reports__error-msg'))).not.toBe('');
    expect(text(Array.from(container.querySelectorAll('button')).find((el) => text(el) === '重试'))).toBe('重试');
  });

  it('loading 桩保持读取中', async () => {
    location.hash = '#/overview?mock=loading';
    const { container } = render(<HubReportsPanel task="T072" section="oracles" />);
    await settle();
    expect(text(container.querySelector('.hub-reports__hint'))).toBe('正在读取…');
  });

  it('真实请求路径、查询、时限与 T094 变异表', async () => {
    const calls: [string, unknown, unknown][] = [];
    const client = {
      get<T>(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<never> {
        calls.push([path, query ?? null, timeoutSeconds ?? null]);
        return Promise.resolve(envelope(forTask('T094'))) as unknown as Promise<never>;
      },
    } as LiveClient;
    setLiveClientForTests(client);
    const { container } = render(<HubReportsPanel task="T094" section="gates" />);
    await settle();
    expect(calls).toEqual([['/api/v1/hub/reports', { task: 'T094', stage: undefined }, 30]]);
    const table = container.querySelector('table[aria-label="T094 的变异记录"]') as HTMLTableElement;
    expect(Array.from(table.querySelectorAll('tbody td')).map((el) => text(el))).toEqual(['m1', '基线', '抓住']);
    expect(text(container.querySelector('.hub-reports__mutations .hub-reports__note'))).toBe('抓住 3 · 漏掉 1 · 跳过 — · 出错 0');
  });
});

describe('抽屉材料切换', () => {
  it('默认信件不读，材料段共用一次请求，换 key 复位', async () => {
    const load = vi.fn<HubReportsReader>(() => Promise.resolve(envelope(HUB_REPORTS_DATA)));
    vi.mocked(getHubReports).mockImplementation(load);
    const { container, rerender } = render(<HubTurnsSwitch key="T072" task="T072"><div>信件内容</div></HubTurnsSwitch>);
    expect(radio(container, '信件').getAttribute('aria-checked')).toBe('true');
    expect(getHubReports).not.toHaveBeenCalled();
    for (const label of ['基准测试', '门禁', '审核', '其余']) {
      fireEvent.click(radio(container, label));
      await settle();
      expect(radio(container, label).getAttribute('aria-checked')).toBe('true');
    }
    expect(getHubReports).toHaveBeenCalledTimes(1);
    expect(getHubReports).toHaveBeenCalledWith('T072');
    const panel = container.querySelector('.hub-reports');
    fireEvent.click(radio(container, '信件'));
    fireEvent.click(radio(container, '门禁'));
    expect(container.querySelector('.hub-reports')).toBe(panel);
    expect(getHubReports).toHaveBeenCalledTimes(1);
    rerender(<HubTurnsSwitch key="T073" task="T073"><div>信件内容</div></HubTurnsSwitch>);
    expect(radio(container, '信件').getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('.hub-reports')).toBeNull();
    expect(getHubReports).toHaveBeenCalledTimes(1);
  });
});
