import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Envelope, FileData } from '../src/api';
import App from '../src/App';
import { TextViewer } from '../src/components/TextViewer';
import { useHashRoute } from '../src/shell/router';
import { TabFiles } from '../src/pages/tasks/tab-Files';
import { fileLineOfQuery, fileLinePath, listPath, detailPath, crossViewPath } from '../src/pages/tasks/tasks-route';
import { SearchResults } from '../src/pages/readonly2/logs-SearchResults';
import { SEARCH_FIXTURE } from '../src/mock/readonly2-search';

const hoisted = vi.hoisted(() => ({ read: vi.fn(), original: undefined as undefined | ((...args: unknown[]) => Promise<unknown>) }));
vi.mock('../src/pages/tasks/tasks-data', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  hoisted.original = actual.readAttemptFile as (...args: unknown[]) => Promise<unknown>;
  return {
    ...actual,
    readAttemptFile: (...args: unknown[]) => hoisted.read(...args),
  };
});

beforeEach(() => {
  window.location.hash = '#/logs?mock=data';
  hoisted.read.mockReset();
  hoisted.read.mockImplementation((...args: unknown[]) => hoisted.original!(...args));
});
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const text = (el: Element | null) => ((el?.textContent) || '').replace(/\s+/g, ' ').trim();
async function settle() {
  await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
}
function env(data: FileData): Envelope<FileData> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command: ['logs', 'cat'], elapsed_ms: 0 };
}
function fail(): Envelope<FileData> {
  return { ok: false, exit_code: 2, data: null, output: [], messages: ['ERROR 读取失败'], command: ['logs', 'cat'], elapsed_ms: 0 };
}
function file(textValue: string, done = true, cursor: string | null = null) {
  return env({ path: 'x', mode: 'text', text: textValue, done, next_cursor: cursor });
}
function Harness() {
  useHashRoute();
  return <SearchResults state={{ kind: 'ok', q: 'logs', max: 50, data: SEARCH_FIXTURE }} />;
}
const evidence = [{ path: 'x.md', bytes: 10 }, { path: 'other.md', bytes: 10 }];
async function mountFiles(query = 'tab=files&file=x.md&line=2') {
  window.location.hash = `#/tasks/task/attempt-001?${query}`;
  render(<TabFiles task="task" attempt="attempt-001" evidence={evidence} skippedLinks={0} attemptFailure={null} />);
  await settle();
}
const targets = () => Array.from(document.querySelectorAll('.tt-viewer__row--target'));
const sameHash = (a: string, b: string) => {
  const split = (hash: string) => {
    const raw = hash.replace(/^#/, '');
    const at = raw.indexOf('?');
    return { path: at < 0 ? raw : raw.slice(0, at), query: new URLSearchParams(at < 0 ? '' : raw.slice(at + 1)) };
  };
  const left = split(a);
  const right = split(b);
  expect(left.path).toBe(right.path);
  expect(Object.fromEntries(left.query)).toEqual(Object.fromEntries(right.query));
};

describe('file/line 地址', () => {
  it('特殊字符往返逐字相同；无参数时既有路径函数不变，跨视图清掉参数', () => {
    const task = '任务 +a/b';
    const attempt = 'attempt 中文+1';
    const path = 'dir 空+格/文件.md';
    const out = fileLinePath(task, attempt, path, 12);
    expect(out).toBe('/tasks/%E4%BB%BB%E5%8A%A1%20%2Ba%2Fb/attempt%20%E4%B8%AD%E6%96%87%2B1?tab=files&file=dir%20%E7%A9%BA%2B%E6%A0%BC%2F%E6%96%87%E4%BB%B6.md&line=12');
    expect(fileLineOfQuery(out.slice(out.indexOf('?') + 1))).toEqual({ file: path, line: 12 });
    expect(fileLineOfQuery('tab=files&line=3')).toBeNull();
    expect(fileLineOfQuery('file=&line=3')).toBeNull();
    expect(fileLineOfQuery('file=x.md')).toEqual({ file: 'x.md', line: null });
    for (const line of ['0', '-1', '1.2', 'abc', '']) expect(fileLineOfQuery(`file=x.md&line=${line}`)?.line).toBeNull();
    window.location.hash = '#/logs';
    expect(listPath('x')).toBe('/tasks/x');
    expect(detailPath('x', 'y')).toBe('/tasks/x/y?tab=summary');
    expect(crossViewPath('/settings')).toBe('/settings');
    window.location.hash = '#/logs?tab=files&file=x.md&line=2&mock=data';
    expect(crossViewPath('/tasks')).toBe('/tasks?tab=&file=&line=');
  });
});

describe('TextViewer 目标行', () => {
  it('不传时没有高亮；传了恰好一行带类名与 aria-current；越界与过滤掉时没有', () => {
    const pages = [{ mode: 'text' as const, text: '一\n二\n三' }];
    const view = render(<TextViewer pages={pages} hasMore={false} onCopy={vi.fn()} />);
    expect(targets()).toHaveLength(0);
    expect(document.querySelector('.tt-viewer [aria-current]')).toBeNull();
    view.rerender(<TextViewer pages={pages} hasMore={false} onCopy={vi.fn()} targetLine={2} />);
    expect(targets()).toHaveLength(1);
    expect(text(targets()[0])).toBe('2二');
    expect(targets()[0].getAttribute('aria-current')).toBe('true');
    view.rerender(<TextViewer pages={pages} hasMore={false} onCopy={vi.fn()} targetLine={9} />);
    expect(targets()).toHaveLength(0);
    view.rerender(<TextViewer pages={pages} hasMore={false} onCopy={vi.fn()} targetLine={2} filter="三" />);
    expect(targets()).toHaveLength(0);
    expect(document.querySelector('.tt-viewer [aria-current]')).toBeNull();
  });

  it('text 跨页仍按整份文件行号', () => {
    render(<TextViewer pages={[{ mode: 'text', text: '一\n' }, { mode: 'text', text: '二\n三' }]} hasMore={false} onCopy={vi.fn()} targetLine={3} />);
    expect(text(targets()[0])).toBe('3三');
  });
});

describe('全部文件跳行', () => {
  it('从地址打开并高亮；点别的文件取消，点回目标文件恢复', async () => {
    hoisted.read.mockImplementation((_t: string, _a: string, path: string) => Promise.resolve(file(`${path} 一\n${path} 二`)));
    await mountFiles();
    expect(text(document.querySelector('.tt-viewer__title'))).toBe('x.md');
    expect(targets()).toHaveLength(1);
    const rows = document.querySelectorAll('tbody tr');
    fireEvent.click(rows[1]);
    await settle();
    expect(targets()).toHaveLength(0);
    fireEvent.click(rows[0]);
    await settle();
    expect(targets()).toHaveLength(1);
  });

  it('目标在第二页时自动续读一次，跨页行号正确', async () => {
    hoisted.read.mockImplementation((_t: string, _a: string, _p: string, cursor?: string) =>
      Promise.resolve(cursor == null ? file('一\n', false, 'next') : file('二\n三')));
    await mountFiles();
    expect(hoisted.read).toHaveBeenCalledTimes(2);
    expect(text(targets()[0])).toBe('2二');
  });

  it('目标在第三页时继续续读到目标行并高亮', async () => {
    hoisted.read.mockImplementation((_t: string, _a: string, _p: string, cursor?: string) =>
      Promise.resolve(cursor == null ? file('一\n', false, 'c1') : cursor === 'c1' ? file('二\n', false, 'c2') : file('三')));
    await mountFiles('tab=files&file=x.md&line=3');
    expect(hoisted.read.mock.calls.map((call) => call[3])).toEqual([undefined, 'c1', 'c2']);
    expect(text(targets()[0])).toBe('3三');
  });

  it('点别的多页文件再点回，会等新第一页到达并再次续读高亮', async () => {
    hoisted.read.mockImplementation((_t: string, _a: string, path: string, cursor?: string) =>
      Promise.resolve(cursor == null ? file(`${path} 一\n`, false, 'next') : file(`${path} 二`)));
    await mountFiles();
    expect(text(targets()[0])).toBe('2x.md 二');
    const rows = document.querySelectorAll('tbody tr');
    fireEvent.click(rows[1]);
    await settle();
    expect(text(document.querySelector('.tt-viewer__title'))).toBe('other.md');
    expect(targets()).toHaveLength(0);
    fireEvent.click(rows[0]);
    await settle();
    expect(hoisted.read.mock.calls.map((call) => [call[2], call[3]])).toEqual([
      ['x.md', undefined], ['x.md', 'next'], ['other.md', undefined], ['x.md', undefined], ['x.md', 'next'],
    ]);
    expect(text(targets()[0])).toBe('2x.md 二');
  });

  it('越界与首读失败不高亮，续读失败后不再自动重试', async () => {
    hoisted.read.mockResolvedValue(file('一'));
    await mountFiles('tab=files&file=x.md&line=9');
    expect(targets()).toHaveLength(0);
    cleanup();
    hoisted.read.mockReset().mockResolvedValue(fail());
    await mountFiles();
    expect(text(document.querySelector('.tasks-tab__read--bad'))).toContain('没能读到 x.md');
    cleanup();
    hoisted.read.mockReset().mockImplementation((_t: string, _a: string, _p: string, cursor?: string) =>
      Promise.resolve(cursor == null ? file('一\n', false, 'next') : fail()));
    await mountFiles();
    await settle();
    expect(hoisted.read).toHaveBeenCalledTimes(2);
    expect(targets()).toHaveLength(0);
  });

  it('不带参数不打开文件；只有 line 或空 file 也不打开', async () => {
    for (const query of ['tab=files', 'tab=files&line=2', 'tab=files&file=&line=2']) {
      await mountFiles(query);
      expect(document.querySelector('.tt-viewer')).toBeNull();
      cleanup();
    }
  });
});

describe('检索命中链接', () => {
  it('可见文字与 href 正确，无 tabindex/role；左键先 preventDefault 再 navigate 并保留 mock', async () => {
    const { container } = render(<Harness />);
    const links = Array.from(container.querySelectorAll('a.r2-item__loc'));
    expect(links).toHaveLength(5);
    expect(text(links[0])).toBe('exec-summary.md:3');
    expect(links[0].getAttribute('href')).toBe('#/tasks/logs-cat/attempt-002?tab=files&file=exec-summary.md&line=3&mock=data');
    for (const a of links) {
      expect(a.hasAttribute('tabindex')).toBe(false);
      expect(a.hasAttribute('role')).toBe(false);
    }
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    const prevented = !fireEvent(links[0], event);
    expect(prevented).toBe(true);
    await settle();
    sameHash(window.location.hash, links[0].getAttribute('href') ?? '');
    for (const patch of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      const before = window.location.hash;
      let intercepted = true;
      const stop = (e: Event) => { intercepted = e.defaultPrevented; e.preventDefault(); };
      document.addEventListener('click', stop, { once: true });
      const e = new MouseEvent('click', { bubbles: true, cancelable: true, ...patch });
      fireEvent(links[1], e);
      expect(intercepted).toBe(false);
      expect(window.location.hash).toBe(before);
    }
  });
});

describe('App 检索跳转', () => {
  it('检索一次并点击命中后进入任务详情全部文件，保留 mock', async () => {
    await act(async () => {
      window.location.hash = '#/logs?mock=data';
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    render(<App />);
    await settle();
    const form = document.querySelector('form') as HTMLFormElement;
    expect(form, text(document.body)).not.toBeNull();
    fireEvent.change(form.querySelector('input:not([type="number"])') as Element, { target: { value: 'logs[_ ]cat' } });
    fireEvent.submit(form);
    await settle();
    const link = Array.from(document.querySelectorAll('a.r2-item__loc'))[0] as HTMLAnchorElement;
    expect(text(link)).toBe('exec-summary.md:3');
    fireEvent.click(link);
    await settle();
    sameHash(window.location.hash, link.getAttribute('href') ?? '');
    expect(document.querySelector('[data-page="detail"]')).not.toBeNull();
    expect(text(document.querySelector('[role="tab"][aria-selected="true"]'))).toBe('全部文件');
  }, 60000);
});
