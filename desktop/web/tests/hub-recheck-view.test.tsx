import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HubStatusView } from '../src/pages/readonly1/hub-StatusView';
import { HUB_STATUS_DATA, EMPTY_HUB_STATUS } from '../src/mock/hub-status';
import type { Envelope, HubInboxData, HubLettersData, HubStatusData } from '../src/api';
import { resetRecheckStoreForTests } from '../src/jobs/hubRecheckStore';

const readers = {
  getLetters: async (): Promise<Envelope<HubLettersData>> => ({ ok: true, exit_code: 0, data: { task_id: null, letters: [] }, output: [], messages: [], command: [], elapsed_ms: 0 }),
  getInbox: async (): Promise<Envelope<HubInboxData>> => ({ ok: true, exit_code: 0, data: { unread_only: false, letters: [] }, output: [], messages: [], command: [], elapsed_ms: 0 }),
};
async function flush(): Promise<void> { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); }
beforeEach(() => { vi.useFakeTimers(); location.hash = '#/hub?write=ok'; resetRecheckStoreForTests(); });
afterEach(() => { cleanup(); resetRecheckStoreForTests(); vi.useRealTimers(); });

describe('七端重新核验入口', () => {
  it('第三枚按钮只在 active 与 blocked 行，排在追加预算之后', () => {
    const data: HubStatusData = { ...HUB_STATUS_DATA, tasks: [
      { ...HUB_STATUS_DATA.tasks[0]!, status: 'active' },
      { ...HUB_STATUS_DATA.tasks[0]!, task: 'T073', status: 'blocked' },
      { ...HUB_STATUS_DATA.tasks[0]!, task: 'T074', status: 'done' },
    ] };
    const { container } = render(<HubStatusView data={data} {...readers} reload={async () => {}} />);
    const buttons = Array.from(container.querySelectorAll('button[aria-label^="重新核验 "]'));
    expect(buttons.map((button) => button.getAttribute('aria-label')).sort()).toEqual(['重新核验 T072', '重新核验 T073']);
    expect(buttons.every((button) => button.textContent === '重新核验…')).toBe(true);
    expect(buttons[0]?.parentElement?.textContent).toContain('停止…追加预算…重新核验…');
  });

  it('Enter 不被默认吃掉，点击打开自动预览', async () => {
    render(<HubStatusView data={HUB_STATUS_DATA} {...readers} reload={async () => {}} />);
    const entry = screen.getByRole('button', { name: '重新核验 T071' });
    const row = entry.closest('tr')!;
    const rowKeydown = vi.fn();
    row.addEventListener('keydown', rowKeydown);
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    fireEvent(entry, event);
    row.removeEventListener('keydown', rowKeydown);
    expect(event.defaultPrevented).toBe(false);
    expect(rowKeydown).not.toHaveBeenCalled();
    fireEvent.click(entry);
    await flush();
    expect(screen.getByRole('dialog').textContent).toContain('重新核验：T071');
    expect(screen.getByRole('button', { name: '确认重新核验' })).toBeDefined();
  });

  it('作业未终态关框不重读；终态关框重读一次并聚焦任务号', async () => {
    const reload = vi.fn(async () => {});
    const rendered = render(<HubStatusView data={HUB_STATUS_DATA} {...readers} reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: '重新核验 T071' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '确认重新核验' }));
    await flush();
    fireEvent.click(screen.getByRole('button', { name: '关闭（Esc）' }));
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重新核验 T071' }));
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    fireEvent.click(screen.getByRole('button', { name: '关闭（Esc）' }));
    expect(reload).toHaveBeenCalledTimes(1);
    const next = { ...HUB_STATUS_DATA };
    rendered.rerender(<HubStatusView data={next} {...readers} reload={reload} />);
    await flush();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('查看 T071 的信件');
  });

  it('空数据仍保留原空态', () => {
    render(<HubStatusView data={EMPTY_HUB_STATUS} {...readers} reload={async () => {}} />);
    expect(screen.getByText('这个仓库还没有 hub 的主任务')).toBeDefined();
  });
});
