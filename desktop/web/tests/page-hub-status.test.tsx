// 七端与信箱页面与视图测试（合同第 13 步 / D06、D07）：未读行、两张表、已结项展开、状态格的无障碍名称、
// 空态（未读全 0 与空但有未读）、页面的出错与空态，任务号按钮打开信件抽屉与焦点归还，页首「站主收件箱」按钮打开
// 收件箱抽屉与焦点归还、两个抽屉互斥，以及导航里 hub 在 roles 之后、Ctrl+4 切到它。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import HubStatusPage from '../src/pages/HubStatusPage';
import { HubStatusView } from '../src/pages/readonly1/hub-StatusView';
import { TABS } from '../src/shell/routes';
import { shortcutTabId } from '../src/shell/shortcuts';
import { EMPTY_HUB_STATUS, HUB_STATUS_DATA } from '../src/mock/hub-status';
import { HUB_LETTERS_DATA } from '../src/mock/hub-letters';
import { HUB_INBOX_DATA } from '../src/mock/hub-inbox';
import type { Envelope, HubInboxData, HubLettersData, HubStatusData } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const STOP_PREVIEW = {
  from: '站主', to: 'womovie-c8', task_id: 'T072', type: '停止', chars: 3, sha256_12: '0a1b2c3d4e5f',
};

const stopClient = {
  post(path: string, _body: unknown): Promise<{ status: number; body: unknown }> {
    if (path === '/api/v1/preview') {
      return Promise.resolve({
        status: 200,
        body: { ok: true, exit_code: 0, data: { preview: { preview: STOP_PREVIEW }, confirmation: 'cf-1' }, output: [], messages: [], command: [], elapsed_ms: 1 },
      });
    }
    return Promise.resolve({
      status: 200,
      body: {
        ok: true, exit_code: 0, data: null,
        output: JSON.stringify({ delivered: 'd-stop-1', audit: 'a-stop-1', notes: [] }, null, 2).split('\n'),
        messages: [], command: [], elapsed_ms: 1,
      },
    });
  },
} as unknown as LiveClient;

const BUDGET_PREVIEW = {
  task_id: 'T072',
  version: [3, 4],
  attempts_used: 3,
  max_attempts_total: [5, 8],
  max_wall_seconds_total: [21600, 32400],
  chars: 2,
  sha256_12: '0a1b2c3d4e5f',
};

const budgetClient = {
  post(path: string, _body: unknown): Promise<{ status: number; body: unknown }> {
    if (path === '/api/v1/preview') {
      return Promise.resolve({
        status: 200,
        body: {
          ok: true, exit_code: 0,
          data: { preview: { preview: BUDGET_PREVIEW, notes: [] }, confirmation: 'cf-budget-1' },
          output: [], messages: [], command: [], elapsed_ms: 1,
        },
      });
    }
    return Promise.resolve({
      status: 200,
      body: {
        ok: true, exit_code: 0, data: null,
        output: JSON.stringify({ contract: 'K-budget', attempts: 8, audit: 'Y-budget', notes: [] }, null, 2).split('\n'),
        messages: [], command: [], elapsed_ms: 1,
      },
    });
  },
} as unknown as LiveClient;

beforeEach(() => {
  location.hash = '#/overview?mock=data';
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
});

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await act(async () => { await Promise.resolve(); });
}

/** 空样例改一改：主任务为空、未读给几个正数（空但有未读）。 */
function onlyUnread(unread: Record<string, number>): HubStatusData {
  return { ...EMPTY_HUB_STATUS, unread };
}

/** 信件读取的替身：抽屉打开时给它，回一份样例信封。 */
function lettersReader(): Promise<Envelope<HubLettersData>> {
  return Promise.resolve({
    ok: true,
    exit_code: 0,
    data: HUB_LETTERS_DATA,
    output: [],
    messages: [],
    command: ['config', 'hub', 'letters', '--task=T072', '--json'],
    elapsed_ms: 0,
  });
}

/** 站主收件箱读取的替身：按未读与否回样例信封（unreadOnly 由抽屉的范围切换给）。 */
function inboxReader(unreadOnly: boolean): Promise<Envelope<HubInboxData>> {
  return Promise.resolve({
    ok: true,
    exit_code: 0,
    data: { ...HUB_INBOX_DATA, unread_only: unreadOnly, letters: unreadOnly ? HUB_INBOX_DATA.letters.filter((row) => row.unread) : HUB_INBOX_DATA.letters },
    output: [],
    messages: [],
    command: ['config', 'hub', 'letters', '--to=站主', '--last=200', '--json'],
    elapsed_ms: 0,
  });
}

describe('七端与信箱视图', () => {
  it('页首一行未读、两张表四列、每行九个阶段格', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    expect(container.querySelector('[data-page="hub"]')).not.toBeNull();
    expect(text(container.querySelector('[data-hub-unread]'))).toBe('协调人 1 · 站主 2');
    const tables = Array.from(container.querySelectorAll('table'));
    expect(tables).toHaveLength(1);
    expect(tables[0]?.getAttribute('aria-label')).toBe('没结项的主任务');
    expect(Array.from(tables[0]!.querySelectorAll('thead th')).map((th) => text(th))).toEqual(['任务', '标题', '状态', '阶段']);
    const rows = Array.from(tables[0]!.querySelectorAll('tbody tr'));
    expect(rows.map((tr) => tr.getAttribute('data-task'))).toEqual(['T072', 'T071', 'T068']);
    expect(rows[0]?.querySelectorAll('.hub-cell')).toHaveLength(9);
  });

  it('「已结项 N 个」缺省收起，点开展开第二张表', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const button = Array.from(container.querySelectorAll('button')).find((b) => text(b).startsWith('已结项'));
    expect(button).toBeDefined();
    expect(text(button)).toBe('已结项 1 个');
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelectorAll('table')).toHaveLength(1);
    fireEvent.click(button as HTMLButtonElement);
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    const tables = Array.from(container.querySelectorAll('table'));
    expect(tables).toHaveLength(2);
    expect(tables[1]?.getAttribute('aria-label')).toBe('已结项的主任务');
    expect(Array.from(tables[1]!.querySelectorAll('tbody tr')).map((tr) => tr.getAttribute('data-task'))).toEqual(['T069']);
  });

  it('状态格没有文字，aria-label 与 title 逐字相同', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const cell = container.querySelector('.hub-cell') as HTMLElement;
    expect(text(cell)).toBe('');
    expect(cell.getAttribute('role')).toBe('img');
    expect(cell.getAttribute('data-stage')).toBe('1-plan');
    expect(cell.getAttribute('data-status')).toBe('delivered');
    expect(cell.getAttribute('aria-label')).toBe(cell.getAttribute('title'));
    expect(cell.getAttribute('aria-label')).toMatch(/^规划：已交付（planner-opus），开工 \d{2}-\d{2} \d{2}:\d{2}，交付 \d{2}-\d{2} \d{2}:\d{2}$/u);
  });

  it('阶段状态是 null 的格 data-status 是 none', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const row = container.querySelector('tbody tr[data-task="T071"]') as HTMLElement;
    const cell = row.querySelector('.hub-cell[data-stage="3j-jev"]') as HTMLElement;
    expect(cell.getAttribute('data-status')).toBe('none');
    expect(cell.getAttribute('aria-label')).toBe('JEV（战前）：没有记录（jev-judge）');
  });

  it('主任务为空且未读全 0：只有空态，没有表', () => {
    const { container } = render(<HubStatusView data={EMPTY_HUB_STATUS} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    expect(text(container.querySelector('[data-hub-unread]'))).toBe('没有未读的信');
    expect(container.querySelectorAll('table')).toHaveLength(0);
    expect(text(container.querySelector('.tt-empty__title'))).toBe('这个仓库还没有 hub 的主任务');
  });

  it('主任务为空但有未读：未读行照常，下面放同一个空态', () => {
    const { container } = render(<HubStatusView data={onlyUnread({ ...EMPTY_HUB_STATUS.unread, 'jev-judge': 4, '站主': 1 })} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    expect(text(container.querySelector('[data-hub-unread]'))).toBe('JEV 4 · 站主 1');
    expect(container.querySelectorAll('table')).toHaveLength(0);
    expect(text(container.querySelector('.tt-empty__title'))).toBe('这个仓库还没有 hub 的主任务');
  });

  it('任务号是按钮：点开右侧抽屉看这个主任务的信，关掉后焦点回到那枚按钮', async () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const button = container.querySelector('button[aria-label="查看 T072 的信件"]') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(text(button)).toBe('T072');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    fireEvent.click(button);
    await flush();
    const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(drawer).not.toBeNull();
    expect(text(drawer.querySelector('.tt-drawer__title'))).toBe('T072 七端与信箱只读页');
    const items = Array.from(drawer.querySelectorAll('li'));
    expect(items).toHaveLength(4);
    // 最新的在上：最后一封（阻塞）在最上
    expect(text(items[0]?.querySelector('.hub-letter__who'))).toBe('门禁端 → JEV');
    fireEvent.click(drawer.querySelector('button[aria-label="关闭（Esc）"]') as HTMLButtonElement);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement, '关抽屉后焦点还给那枚按钮').toBe(button);
  });

  it('任务号抽屉切到回合：截断表格、合计与焦点归还', async () => {
    const { container } = render(<HubStatusPage />);
    await flush();
    const button = container.querySelector('button[aria-label="查看 T072 的信件"]') as HTMLButtonElement;
    fireEvent.click(button);
    await flush();
    const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
    const group = drawer.querySelector('[role="radiogroup"]') as HTMLElement;
    expect(group.getAttribute('aria-label')).toBe('信件、回合与材料');
    expect(document.activeElement).toBe(Array.from(group.querySelectorAll('button')).find((item) => text(item) === '信件'));
    expect(drawer.querySelector('table[aria-label="T072 的回合"]')).toBeNull();
    fireEvent.click(Array.from(group.querySelectorAll('button')).find((item) => text(item) === '回合') as HTMLButtonElement);
    await flush();
    const table = drawer.querySelector('table[aria-label="T072 的回合"]') as HTMLTableElement;
    expect(table).not.toBeNull();
    expect(table.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(text(drawer.querySelector('.hub-turns__summary'))).toBe('5 个回合 · 1.6 分钟 · $0.50（2 个回合回报了花费） · 执行端 1 个 attempt');
    expect(text(drawer.querySelector('.hub-turns__note'))).toBe('只显示最后 200 个回合');
    fireEvent.click(drawer.querySelector('button[aria-label="关闭（Esc）"]') as HTMLButtonElement);
    expect(document.activeElement).toBe(button);
  });

  it('任务号按钮上的 Enter 不被行吃掉', async () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const row = container.querySelector('tbody tr[data-task="T072"]') as HTMLElement;
    const button = row.querySelector('button') as HTMLButtonElement;
    button.focus();
    // 行的 keydown 会 preventDefault：按钮的 Enter 一旦冒泡到行就会被吃掉
    expect(fireEvent.keyDown(button, { key: 'Enter' }), '按钮的 Enter 不许被行 preventDefault').toBe(true);
    await flush();
  });

  it('rows 换新数组不抢焦点：展开已结项之后焦点还在那一行', async () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const row = container.querySelector('tbody tr[data-task="T072"]') as HTMLElement;
    row.focus();
    const toggle = Array.from(container.querySelectorAll('button')).find((b) => text(b).startsWith('已结项')) as HTMLButtonElement;
    fireEvent.click(toggle);
    await flush();
    expect(document.activeElement).toBe(row);
  });

  it('行上的 data-task 仍是字符串；任务号是 null 或不合形状时保持纯文本', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    expect(Array.from(container.querySelectorAll('tbody tr')).map((tr) => tr.getAttribute('data-task'))).toEqual(['T072', 'T071', 'T068']);
    const blank = { ...HUB_STATUS_DATA, tasks: HUB_STATUS_DATA.tasks.map((task) => ({ ...task, task: null })) };
    const second = render(<HubStatusView data={blank} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    // 已结项的那个缺省收起，没结项的三行任务号都写「—」
    expect(Array.from(second.container.querySelectorAll('tbody tr')).map((tr) => tr.getAttribute('data-task'))).toEqual(['—', '—', '—']);
    expect(second.container.querySelectorAll('button[aria-label^="查看 "]')).toHaveLength(0);
  });

  it('页首「站主收件箱」按钮：文案逐字，无障碍名称带未读数，是未读段的兄弟元素', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const unread = container.querySelector('[data-hub-unread]') as HTMLElement;
    const button = container.querySelector('[data-hub-inbox-button]') as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(text(button)).toBe('站主收件箱');
    expect(button.getAttribute('aria-label')).toBe('站主收件箱，2 封未读');
    expect(button.getAttribute('data-variant')).toBe('secondary');
    expect(button.getAttribute('data-size')).toBe('sm');
    // 未读那一段的文本没被按钮改掉，按钮也不在那一段里面
    expect(text(unread)).toBe('协调人 1 · 站主 2');
    expect(unread.contains(button)).toBe(false);
    expect(button.parentElement).toBe(unread.parentElement);
    expect(button.previousElementSibling).toBe(unread);
  });

  it('站主未读为 0 时按钮的无障碍名称不带数字', () => {
    const { container } = render(<HubStatusView data={EMPTY_HUB_STATUS} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const button = container.querySelector('[data-hub-inbox-button]') as HTMLButtonElement;
    expect(text(button)).toBe('站主收件箱');
    expect(button.getAttribute('aria-label')).toBe('站主收件箱');
  });

  it('点开站主收件箱抽屉：四封信、最新的在上，关掉后焦点回到那枚按钮', async () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const button = container.querySelector('[data-hub-inbox-button]') as HTMLButtonElement;
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    fireEvent.click(button);
    await flush();
    const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(drawer).not.toBeNull();
    expect(text(drawer.querySelector('.tt-drawer__title'))).toBe('站主收件箱');
    const items = Array.from(drawer.querySelectorAll('li'));
    expect(items).toHaveLength(4);
    // 最新的在上：最后一封（任务）在最上
    expect(text(items[0]?.querySelector('.hub-letter__who'))).toBe('站主 → 协调人');
    expect(text(drawer.querySelector('.hub-inbox__summary'))).toBe('共 4 封，未读 2 封');
    fireEvent.click(drawer.querySelector('button[aria-label="关闭（Esc）"]') as HTMLButtonElement);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement, '关抽屉后焦点还给页首那枚按钮').toBe(button);
  });

  it('两个抽屉互斥：开收件箱时关掉任务号抽屉，反之亦然', async () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const title = () => text((document.querySelector('[role="dialog"]') as HTMLElement).querySelector('.tt-drawer__title'));
    fireEvent.click(container.querySelector('[data-hub-inbox-button]') as HTMLButtonElement);
    await flush();
    expect(title()).toBe('站主收件箱');
    // 点任务号：收件箱抽屉让位给信件抽屉
    fireEvent.click(container.querySelector('button[aria-label="查看 T072 的信件"]') as HTMLButtonElement);
    await flush();
    expect(title()).toBe('T072 七端与信箱只读页');
    // 再点收件箱：信件抽屉让位给收件箱抽屉
    fireEvent.click(container.querySelector('[data-hub-inbox-button]') as HTMLButtonElement);
    await flush();
    expect(title()).toBe('站主收件箱');
  });
});

describe('七端与信箱的停止入口', () => {
  it('active 与 blocked 的行有停止，stopped 与展开后的 done 没有', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const stop = (taskNo: string) => container.querySelector(`tbody tr[data-task="${taskNo}"] button[aria-label="停止 ${taskNo}"]`);
    expect(text(stop('T072'))).toBe('停止…');
    expect(text(stop('T071'))).toBe('停止…');
    expect(stop('T068')).toBeNull();
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((item) => text(item).startsWith('已结项')) as HTMLButtonElement);
    expect(stop('T069')).toBeNull();
  });

  it('点停止打开标题逐字「停止：T072」的对话框', async () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    fireEvent.click(container.querySelector('button[aria-label="停止 T072"]') as HTMLButtonElement);
    await flush();
    expect(text(document.querySelector('.tt-dialog__title'))).toBe('停止：T072');
    expect(document.activeElement).toBe(document.querySelector('textarea'));
  });

  it('完整链路成功后 reload 一次、页首显示已停止、焦点落在任务号按钮', async () => {
    setLiveClientForTests(stopClient);
    const reload = vi.fn(async () => {});
    const { container, rerender } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={reload} />);
    fireEvent.click(container.querySelector('button[aria-label="停止 T072"]') as HTMLButtonElement);
    await flush();
    const d = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.change(d.querySelector('textarea') as HTMLTextAreaElement, { target: { value: '请停止' } });
    fireEvent.click(Array.from(d.querySelectorAll('button')).find((item) => text(item) === '预览') as HTMLButtonElement);
    await flush();
    fireEvent.click(Array.from(d.querySelectorAll('button')).find((item) => text(item) === '确认停止') as HTMLButtonElement);
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(text(container.querySelector('.hub-task-done'))).toBe('已停止 T072（信件 d-stop-1，审计 a-stop-1）');
    const next = { ...HUB_STATUS_DATA, unread: { ...HUB_STATUS_DATA.unread } };
    rerender(<HubStatusView data={next} getLetters={lettersReader} getInbox={inboxReader} reload={reload} />);
    await flush();
    const taskButton = container.querySelector('tbody tr[data-task="T072"] button.hub-task-button');
    expect(document.activeElement).toBe(taskButton);
  });

  it('行内第一枚 button 仍是任务号按钮，查看按钮个数不变', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const row = container.querySelector('tbody tr[data-task="T072"]') as HTMLElement;
    expect(row.querySelector('button')).toBe(row.querySelector('button.hub-task-button'));
    expect(row.querySelector('button')?.getAttribute('aria-label')).toBe('查看 T072 的信件');
    expect(container.querySelectorAll('button[aria-label^="查看 "]')).toHaveLength(3);
  });

  it('停止按钮的 Enter 不被行吃掉', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const button = container.querySelector('button[aria-label="停止 T072"]') as HTMLButtonElement;
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
  });
});

describe('七端与信箱的追加预算入口', () => {
  it('active 与 blocked 的行有追加预算，stopped 与展开后的 done 没有', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const budget = (taskNo: string) => container.querySelector(`tbody tr[data-task="${taskNo}"] button[aria-label="给 ${taskNo} 追加预算"]`);
    expect(text(budget('T072'))).toBe('追加预算…');
    expect(text(budget('T071'))).toBe('追加预算…');
    expect(budget('T068')).toBeNull();
    fireEvent.click(Array.from(container.querySelectorAll('button')).find((item) => text(item).startsWith('已结项')) as HTMLButtonElement);
    expect(budget('T069')).toBeNull();
  });

  it('点追加预算打开标题逐字「追加预算：T072」的对话框，焦点在数字框', async () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    fireEvent.click(container.querySelector('button[aria-label="给 T072 追加预算"]') as HTMLButtonElement);
    await flush();
    expect(text(document.querySelector('.tt-dialog__title'))).toBe('追加预算：T072');
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] input'));
  });

  it('完整链路成功后 reload 一次、页首显示已追加、焦点落在任务号按钮', async () => {
    setLiveClientForTests(budgetClient);
    const reload = vi.fn(async () => {});
    const { container, rerender } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={reload} />);
    fireEvent.click(container.querySelector('button[aria-label="给 T072 追加预算"]') as HTMLButtonElement);
    await flush();
    const d = document.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.change(d.querySelector('input') as HTMLInputElement, { target: { value: '8' } });
    fireEvent.change(d.querySelector('textarea') as HTMLTextAreaElement, { target: { value: '理由' } });
    fireEvent.click(Array.from(d.querySelectorAll('button')).find((item) => text(item) === '预览') as HTMLButtonElement);
    await flush();
    fireEvent.click(Array.from(d.querySelectorAll('button')).find((item) => text(item) === '确认追加') as HTMLButtonElement);
    await flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(text(container.querySelector('.hub-task-done'))).toBe('已追加 T072 的预算（合同 K-budget，上限 8 次，审计 Y-budget）');
    const next = { ...HUB_STATUS_DATA, unread: { ...HUB_STATUS_DATA.unread } };
    rerender(<HubStatusView data={next} getLetters={lettersReader} getInbox={inboxReader} reload={reload} />);
    await flush();
    const taskButton = container.querySelector('tbody tr[data-task="T072"] button.hub-task-button');
    expect(document.activeElement).toBe(taskButton);
  });

  it('行内第一枚 button 仍是任务号按钮，查看按钮个数不变', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const row = container.querySelector('tbody tr[data-task="T072"]') as HTMLElement;
    expect(row.querySelector('button')).toBe(row.querySelector('button.hub-task-button'));
    expect(row.querySelector('button')?.getAttribute('aria-label')).toBe('查看 T072 的信件');
    expect(container.querySelectorAll('button[aria-label^="查看 "]')).toHaveLength(3);
  });

  it('追加预算按钮的 Enter 不被行吃掉', () => {
    const { container } = render(<HubStatusView data={HUB_STATUS_DATA} getLetters={lettersReader} getInbox={inboxReader} reload={async () => {}} />);
    const button = container.querySelector('button[aria-label="给 T072 追加预算"]') as HTMLButtonElement;
    expect(fireEvent.keyDown(button, { key: 'Enter' })).toBe(true);
  });
});

describe('七端与信箱页面', () => {
  it('data 模式：标题是「七端与信箱」，视图渲染出来', async () => {
    const { container } = render(<HubStatusPage />);
    await flush();
    expect(text(container.querySelector('h1'))).toBe('七端与信箱');
    expect(container.querySelector('[data-page="hub"]')).not.toBeNull();
    expect(text(container.querySelector('[data-hub-unread]'))).toBe('协调人 1 · 站主 2');
  });

  it('empty 模式：走空态，标题逐字', async () => {
    location.hash = '#/overview?mock=empty';
    const { container } = render(<HubStatusPage />);
    await flush();
    expect(text(container.querySelector('h1'))).toBe('七端与信箱');
    expect(container.querySelector('[data-page="hub"]')).toBeNull();
    expect(text(container.querySelector('.tt-empty__title'))).toBe('这个仓库还没有 hub 的主任务');
  });

  it('error 模式：出错块带内核报错原文与「重试」按钮', async () => {
    location.hash = '#/overview?mock=error';
    const { container } = render(<HubStatusPage />);
    await flush();
    expect(container.querySelector('[data-page="hub"]')).toBeNull();
    expect(text(container.querySelector('.tt-page__error-title'))).toBe('没能读到数据');
    expect(text(container.querySelector('.tt-page__error-msg'))).toContain('ERROR');
    const retry = Array.from(container.querySelectorAll('button')).find((b) => text(b) === '重试');
    expect(retry).toBeDefined();
  });
});

describe('七端与信箱导航', () => {
  it('hub 在 roles 之后，Ctrl+4 切到它，设置仍是 Ctrl+,', () => {
    const ids = TABS.map((tab) => tab.id);
    expect(ids.indexOf('hub')).toBe(ids.indexOf('roles') + 1);
    expect(ids).toHaveLength(10);
    expect(shortcutTabId('4')).toBe('hub');
    expect(shortcutTabId('9')).toBe('history');
    expect(shortcutTabId(',')).toBe('settings');
  });
});
