// 任务页宿主动作自测（B3、B4、B7、D03、D04、D07）：摘要外部链接经 openExternal、全部文件页签两个
// 「在资源管理器中显示」经 reveal；假宿主挂 window.themisHost，用例结束后删掉。
import { cleanup, fireEvent, render, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttemptData, Envelope } from '../src/api';

const hoisted = vi.hoisted(() => ({ overrides: {} as Record<string, (...args: unknown[]) => Promise<unknown>> }));

vi.mock('../src/api', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...actual };
  for (const [name, fn] of Object.entries(actual)) {
    if (typeof fn === 'function') {
      out[name] = (...args: unknown[]) =>
        hoisted.overrides[name] ? hoisted.overrides[name](...args) : (fn as (...a: unknown[]) => unknown)(...args);
    }
  }
  return out;
});

const { TabSummary } = await import('../src/pages/tasks/tab-Summary');
const { TabFiles } = await import('../src/pages/tasks/tab-Files');

interface FakeHost {
  openExternal?: (...args: unknown[]) => unknown;
  reveal?: (...args: unknown[]) => unknown;
}
function setHost(openExternal?: FakeHost['openExternal'], reveal?: FakeHost['reveal']) {
  (window as unknown as { themisHost?: FakeHost }).themisHost = { openExternal, reveal };
}

beforeEach(() => {
  window.location.hash = '#/tasks?mock=data';
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { themisHost?: FakeHost }).themisHost;
});

const text = (el: Element | null) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const qa = (root: Element | null, sel: string) => Array.from((root ?? document).querySelectorAll(sel));
const panel = () => qa(document, '[role="tabpanel"]')[0] ?? document.body;

function env(data: unknown, command: string[] = ['gate']): Envelope<never> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 } as unknown as Envelope<never>;
}
function set(name: string, value: unknown) {
  hoisted.overrides[name] = typeof value === 'function'
    ? (value as (...args: unknown[]) => Promise<unknown>)
    : () => Promise.resolve(value);
}
function readFileOk() {
  set('readFile', (_t: unknown, _a: unknown, path: unknown) => Promise.resolve(env({
    path, mode: 'text', done: true, next_cursor: null, text: '第一行\n第二行\n',
  }, ['logs', 'cat', 'logs-cat/attempt-002', String(path)])));
}
function attemptEnv(over: Record<string, unknown> = {}): Envelope<AttemptData> {
  return env({
    task: 'logs-cat', attempt: 'attempt-002', state: 'NEEDS_REVIEW', state_at: '2026-10-18T06:21:40Z',
    summary: { bytes: 30, truncated: false, text: '看 [官网](https://example.com/a?b=1)' },
    evidence: [], skipped_links: 0,
    ...over,
  }) as unknown as Envelope<AttemptData>;
}
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

const FILES_EVIDENCE = [
  { path: 'summary.md', bytes: 512 }, { path: 'candidate.patch', bytes: 18342 },
  { path: 'events.jsonl', bytes: 2841107 }, { path: 'executor-report.md', bytes: 3920 },
  { path: 'checks/01/V01.log', bytes: 1844 },
];

describe('摘要外部链接（B3）', () => {
  it('没有宿主：那一行逐字是「打开外部链接在第二阶段接入：<网址>」', async () => {
    readFileOk();
    set('getAttempt', attemptEnv());
    render(<TabSummary task="logs-cat" attempt="attempt-002" attemptEnv={attemptEnv()} />);
    await settle();
    const link = qa(panel(), '.tt-md__link')[0];
    expect(link, '摘要里的放行链接').toBeTruthy();
    fireEvent.click(link);
    await settle();
    expect(text(panel())).toContain('打开外部链接在第二阶段接入：https://example.com/a?b=1');
    expect(text(panel())).not.toContain('没能打开外部链接');
  });

  it('有宿主：点链接调 openExternal 恰一次；ok 不写任何行', async () => {
    const openExternal = vi.fn(() => Promise.resolve({ ok: true }));
    setHost(openExternal, vi.fn(() => Promise.resolve({ ok: true })));
    readFileOk();
    set('getAttempt', attemptEnv());
    render(<TabSummary task="logs-cat" attempt="attempt-002" attemptEnv={attemptEnv()} />);
    await settle();
    fireEvent.click(qa(panel(), '.tt-md__link')[0]);
    await settle();
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/a?b=1');
    expect(text(panel())).not.toContain('没能打开外部链接');
    expect(text(panel())).not.toContain('第二阶段接入');
  });

  it('有宿主：cancelled 不写任何行', async () => {
    const openExternal = vi.fn(() => Promise.resolve({ ok: false, reason: 'cancelled' }));
    setHost(openExternal, vi.fn());
    readFileOk();
    set('getAttempt', attemptEnv());
    render(<TabSummary task="logs-cat" attempt="attempt-002" attemptEnv={attemptEnv()} />);
    await settle();
    fireEvent.click(qa(panel(), '.tt-md__link')[0]);
    await settle();
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(text(panel())).not.toContain('没能打开外部链接');
    expect(text(panel())).not.toContain('第二阶段接入');
  });

  for (const reason of ['bad-url', 'open-failed', 'internal', 'forbidden']) {
    it(`有宿主：失败 reason=${reason} 写一行带网址与原因码`, async () => {
      setHost(vi.fn(() => Promise.resolve({ ok: false, reason })), vi.fn());
      readFileOk();
      set('getAttempt', attemptEnv());
      render(<TabSummary task="logs-cat" attempt="attempt-002" attemptEnv={attemptEnv()} />);
      await settle();
      fireEvent.click(qa(panel(), '.tt-md__link')[0]);
      await settle();
      expect(text(panel())).toContain(`没能打开外部链接：https://example.com/a?b=1（${reason}）`);
    });
  }

  it('有宿主：新的点击先清掉上一行的失败说明', async () => {
    let reply: unknown = { ok: false, reason: 'bad-url' };
    const openExternal = vi.fn(() => Promise.resolve(reply));
    setHost(openExternal, vi.fn());
    readFileOk();
    set('getAttempt', attemptEnv());
    render(<TabSummary task="logs-cat" attempt="attempt-002" attemptEnv={attemptEnv()} />);
    await settle();
    fireEvent.click(qa(panel(), '.tt-md__link')[0]);
    await settle();
    expect(text(panel())).toContain('没能打开外部链接：https://example.com/a?b=1（bad-url）');
    reply = { ok: true };
    fireEvent.click(qa(panel(), '.tt-md__link')[0]);
    await settle();
    expect(text(panel())).not.toContain('没能打开外部链接');
  });
});

describe('全部文件页签的「在资源管理器中显示」（B4）', () => {
  it('有宿主：表上方按钮调 reveal 恰一次，实参逐字 runs/<task>/<attempt>', async () => {
    const reveal = vi.fn(() => Promise.resolve({ ok: true }));
    setHost(vi.fn(() => Promise.resolve({ ok: true })), reveal);
    readFileOk();
    render(<TabFiles task="logs-cat" attempt="attempt-002" evidence={FILES_EVIDENCE} skippedLinks={0} attemptFailure={null} />);
    await settle();
    const btn = qa(panel(), 'button[aria-label="在资源管理器中显示 attempt 目录"]')[0] as HTMLButtonElement;
    expect(btn, '表上方按钮').toBeTruthy();
    expect(btn.disabled, '有宿主时可点').toBe(false);
    expect(btn.parentElement?.classList.contains('tasks-tab__file-row'), '可点态按钮是 .tasks-tab__file-row 的直接子元素').toBe(true);
    fireEvent.click(btn);
    await settle();
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(reveal).toHaveBeenCalledWith('runs/logs-cat/attempt-002');
    expect(text(panel()), 'ok 不写失败行').not.toContain('没能在资源管理器中显示');
  });

  it('有宿主：点开文件后查看器上方按钮调 reveal 恰一次，实参逐字 runs/<task>/<attempt>/<证据路径>', async () => {
    const reveal = vi.fn(() => Promise.resolve({ ok: true }));
    setHost(vi.fn(() => Promise.resolve({ ok: true })), reveal);
    readFileOk();
    render(<TabFiles task="logs-cat" attempt="attempt-002" evidence={FILES_EVIDENCE} skippedLinks={0} attemptFailure={null} />);
    await settle();
    const rows = qa(qa(panel(), 'table[aria-label="证据文件"]')[0], 'tbody tr');
    fireEvent.click(rows[4]);
    await settle();
    const fileBtn = qa(panel(), 'button[aria-label="在资源管理器中显示 checks/01/V01.log"]')[0] as HTMLButtonElement;
    expect(fileBtn, '查看器上方按钮').toBeTruthy();
    expect(fileBtn.disabled).toBe(false);
    expect(fileBtn.parentElement?.classList.contains('tasks-tab__file-row')).toBe(true);
    fireEvent.click(fileBtn);
    await settle();
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(reveal).toHaveBeenCalledWith('runs/logs-cat/attempt-002/checks/01/V01.log');
  });

  it('有宿主：reveal 失败写一行「没能在资源管理器中显示 <路径>：<原因码>」', async () => {
    const reveal = vi.fn(() => Promise.resolve({ ok: false, reason: 'bad-path' }));
    setHost(vi.fn(() => Promise.resolve({ ok: true })), reveal);
    readFileOk();
    render(<TabFiles task="logs-cat" attempt="attempt-002" evidence={FILES_EVIDENCE} skippedLinks={0} attemptFailure={null} />);
    await settle();
    fireEvent.click(qa(panel(), 'button[aria-label="在资源管理器中显示 attempt 目录"]')[0]);
    await settle();
    expect(text(panel())).toContain('没能在资源管理器中显示 logs-cat/attempt-002：bad-path');
  });

  it('有宿主：换文件清掉上一条失败行', async () => {
    const reveal = vi.fn(() => Promise.resolve({ ok: false, reason: 'bad-path' }));
    setHost(vi.fn(() => Promise.resolve({ ok: true })), reveal);
    readFileOk();
    render(<TabFiles task="logs-cat" attempt="attempt-002" evidence={FILES_EVIDENCE} skippedLinks={0} attemptFailure={null} />);
    await settle();
    const rows = qa(qa(panel(), 'table[aria-label="证据文件"]')[0], 'tbody tr');
    fireEvent.click(rows[4]);
    await settle();
    fireEvent.click(qa(panel(), 'button[aria-label="在资源管理器中显示 checks/01/V01.log"]')[0]);
    await settle();
    expect(text(panel())).toContain('没能在资源管理器中显示 checks/01/V01.log：bad-path');
    fireEvent.click(rows[0]);
    await settle();
    expect(text(panel())).not.toContain('没能在资源管理器中显示');
  });

  it('有宿主：同一个按钮再点一次会重新调一次宿主（合同「错误与重试」：不新增重试机制，用户再点一次就重新调一次）', async () => {
    const reveal = vi.fn(() => Promise.resolve({ ok: false, reason: 'bad-path' }));
    setHost(vi.fn(() => Promise.resolve({ ok: true })), reveal);
    readFileOk();
    render(<TabFiles task="logs-cat" attempt="attempt-002" evidence={FILES_EVIDENCE} skippedLinks={0} attemptFailure={null} />);
    await settle();
    const dirBtn = qa(panel(), 'button[aria-label="在资源管理器中显示 attempt 目录"]')[0];
    fireEvent.click(dirBtn);
    await settle();
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(text(panel())).toContain('没能在资源管理器中显示 logs-cat/attempt-002：bad-path');
    fireEvent.click(dirBtn);
    await settle();
    expect(reveal).toHaveBeenCalledTimes(2);
    expect(reveal).toHaveBeenLastCalledWith('runs/logs-cat/attempt-002');
  });

  it('没有宿主：两个按钮都禁用，且各带 aria-label', async () => {
    readFileOk();
    render(<TabFiles task="logs-cat" attempt="attempt-002" evidence={FILES_EVIDENCE} skippedLinks={0} attemptFailure={null} />);
    await settle();
    const dirBtn = qa(panel(), 'button[aria-label="在资源管理器中显示 attempt 目录"]')[0] as HTMLButtonElement;
    expect(dirBtn, '表上方禁用按钮').toBeTruthy();
    expect(dirBtn.disabled).toBe(true);
    fireEvent.click(qa(qa(panel(), 'table[aria-label="证据文件"]')[0], 'tbody tr')[4]);
    await settle();
    const fileBtn = qa(panel(), 'button[aria-label="在资源管理器中显示 checks/01/V01.log"]')[0] as HTMLButtonElement;
    expect(fileBtn, '查看器上方禁用按钮').toBeTruthy();
    expect(fileBtn.disabled).toBe(true);
  });
});
