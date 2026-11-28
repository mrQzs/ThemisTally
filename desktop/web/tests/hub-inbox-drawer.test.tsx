// 站主收件箱抽屉自测（合同第 13 步 / D06）：读取中、出错与重试、两种空态、列表四态；范围切换时以 unread 参数重读；
// 只认最后一次请求，卸载后不写状态；最新的在上；概况行含超过 200 时的后半句；主任务号；正文里的尖括号与链接文字
// 原样显示成文字。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { HubInboxDrawer, type HubInboxReader } from '../src/pages/readonly1/hub-InboxDrawer';
import type { Envelope, HubInboxData } from '../src/api';

afterEach(cleanup);

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function ok(data: HubInboxData, command: string[]): Envelope<HubInboxData> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 };
}

function bad(messages: string[]): Envelope<HubInboxData> {
  return { ok: false, exit_code: 1, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}

function letter(over: Partial<HubInboxData['letters'][number]>): HubInboxData['letters'][number] {
  return {
    msg_id: '20261123T003000123456Z-exec-step-0a1b2c',
    at: '2026-11-23T00:30:00Z',
    from: 'exec-step',
    to: '站主',
    task_id: 'T078-5-exec',
    in_reply_to: 'none',
    type: '交付',
    unread: true,
    body: '第一行：摘要\n第二行：改动 <b>x</b> 已完成，详见 https://example.com/t079/plan',
    body_truncated: false,
    ...over,
  };
}

/** 一份收件箱数据：四封信（两封未读、两封已读），事由跨两个主任务。 */
function inbox(over: Partial<HubInboxData> = {}): HubInboxData {
  const letters = [
    letter({ msg_id: 'a-1', task_id: 'T078-5-exec' }),
    letter({ msg_id: 'a-2', task_id: 'T079-1-plan', type: '提问', unread: true }),
    letter({ msg_id: 'a-3', task_id: 'T078-2-contract', type: '进度', unread: false }),
    letter({ msg_id: 'a-4', task_id: 'T079', type: '任务', unread: false, at: null }),
  ];
  return {
    schema_version: 'hub-inbox.v1',
    to: '站主',
    task: null,
    unread_only: false,
    last: 200,
    total: letters.length,
    unread: letters.filter((row) => row.unread).length,
    letters,
    ...over,
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

async function mount(load: HubInboxReader): Promise<{ container: HTMLElement }> {
  const out = render(<HubInboxDrawer load={load} />);
  await settle();
  return out;
}

const rangeButton = (container: HTMLElement, label: string): HTMLButtonElement =>
  Array.from(container.querySelectorAll('button[role="radio"]')).find((b) => text(b) === label) as HTMLButtonElement;

describe('收件箱抽屉的四态', () => {
  it('读取中：只有一行「正在读取…」', async () => {
    const out = render(<HubInboxDrawer load={() => new Promise<Envelope<HubInboxData>>(() => {})} />);
    expect(text(out.container.querySelector('.hub-inbox__hint'))).toBe('正在读取…');
    expect(out.container.querySelectorAll('li')).toHaveLength(0);
    await settle();
  });

  it('出错：「没能读到收件箱」加内核报错原文，「重试」重新读一次同一个范围', async () => {
    const seen: boolean[] = [];
    const load: HubInboxReader = (unreadOnly) => {
      seen.push(unreadOnly);
      return Promise.resolve(bad(['ERROR: 读不出信箱']));
    };
    const { container } = await mount(load);
    expect(text(container.querySelector('.hub-inbox__error-title'))).toBe('没能读到收件箱');
    expect(text(container.querySelector('.hub-inbox__error-msg'))).toBe('ERROR: 读不出信箱');
    expect(container.querySelectorAll('li')).toHaveLength(0);
    const retry = Array.from(container.querySelectorAll('button')).find((b) => text(b) === '重试') as HTMLButtonElement;
    expect(retry).toBeDefined();
    fireEvent.click(retry);
    await settle();
    expect(seen).toEqual([false, false]);
  });

  it('全部那档为空：「没有发给站主的信」，不报错', async () => {
    const { container } = await mount(() => Promise.resolve(ok(inbox({ total: 0, unread: 0, letters: [] }), [])));
    expect(text(container.querySelector('.hub-inbox__hint'))).toBe('没有发给站主的信');
    expect(container.querySelectorAll('li')).toHaveLength(0);
  });

  it('未读那档为空：「没有未读的信」', async () => {
    const { container } = await mount(() => Promise.resolve(ok(inbox({ total: 0, unread: 0, letters: [] }), [])));
    fireEvent.click(rangeButton(container, '未读'));
    await settle();
    expect(text(container.querySelector('.hub-inbox__hint'))).toBe('没有未读的信');
    expect(container.querySelectorAll('li')).toHaveLength(0);
  });

  it('列表：先给概况行，最新的在上，一封一项', async () => {
    const { container } = await mount(() => Promise.resolve(ok(inbox(), [])));
    expect(text(container.querySelector('.hub-inbox__summary'))).toBe('共 4 封，未读 2 封');
    const items = Array.from(container.querySelectorAll('li'));
    expect(items).toHaveLength(4);
    // 内核从旧到新给，界面倒序：最后一封（任务）在最上
    expect(text(items[0]?.querySelector('.hub-letter__at'))).toBe('a-4');
    expect(text(items[3]?.querySelector('.hub-letter__at'))).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('概况行超过上限时接后半句', async () => {
    const data = inbox({ total: 512, unread: 7 });
    const { container } = await mount(() => Promise.resolve(ok(data, [])));
    expect(text(container.querySelector('.hub-inbox__summary'))).toBe('共 512 封，未读 7 封，显示最近 200 封');
  });

  it('每封带一枚主任务号标签（T078-5-exec → T078）', async () => {
    const { container } = await mount(() => Promise.resolve(ok(inbox(), [])));
    const first = container.querySelectorAll('li')[3] as HTMLElement;
    const tags = Array.from(first.querySelectorAll('.tt-tag')).map((tag) => text(tag));
    expect(tags).toEqual(['交付', '执行', 'T078', '未读']);
  });

  it('正文里的尖括号与链接文字原样显示成文字，不当标记解析', async () => {
    const { container } = await mount(() => Promise.resolve(ok(inbox(), [])));
    const item = container.querySelectorAll('li')[3] as HTMLElement;
    expect(text(item.querySelector('.hub-letter__first'))).toBe('第一行：摘要');
    fireEvent.click(Array.from(item.querySelectorAll('button')).find((b) => text(b) === '展开') as HTMLButtonElement);
    expect(text(item.querySelector('.hub-letter__rest'))).toBe('第二行：改动 <b>x</b> 已完成，详见 https://example.com/t079/plan');
    expect(item.querySelector('b')).toBeNull();
    expect(item.querySelector('a')).toBeNull();
    expect(item.innerHTML).not.toContain('<b>');
    expect(item.innerHTML).not.toContain('href=');
  });
});

describe('收件箱抽屉的范围切换', () => {
  it('默认「全部」；切到「未读」时以 unread=true 重读一次', async () => {
    const seen: boolean[] = [];
    const load: HubInboxReader = (unreadOnly) => {
      seen.push(unreadOnly);
      return Promise.resolve(ok(unreadOnly ? inbox({ unread_only: true, letters: [letter({})] }) : inbox(), []));
    };
    const { container } = await mount(load);
    expect(seen).toEqual([false]);
    expect(rangeButton(container, '全部').getAttribute('aria-checked')).toBe('true');
    expect(rangeButton(container, '未读').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(rangeButton(container, '未读'));
    await settle();
    expect(seen).toEqual([false, true]);
    expect(rangeButton(container, '未读').getAttribute('aria-checked')).toBe('true');
    expect(container.querySelectorAll('li')).toHaveLength(1);
    fireEvent.click(rangeButton(container, '全部'));
    await settle();
    expect(seen).toEqual([false, true, false]);
    expect(container.querySelectorAll('li')).toHaveLength(4);
  });
});

describe('收件箱抽屉的回信入口与回信之后', () => {
  /** 五封信：只有「提问」与「阻塞」且取得到主任务号的能回；提问但事由是 null 的也不能回。 */
  function replyInbox(): HubInboxData {
    const letters = [
      letter({ msg_id: 'r-1', task_id: 'T078-5-exec', type: '交付', unread: false }),
      letter({ msg_id: 'r-2', task_id: 'T079-1-plan', type: '提问', unread: true }),
      letter({ msg_id: 'r-3', task_id: 'T080-2-contract', type: '阻塞', unread: true, from: 'planner-opus' }),
      letter({ msg_id: 'r-4', task_id: 'T081', type: '任务', unread: false, at: null }),
      letter({ msg_id: 'r-5', task_id: null, type: '提问', unread: false }),
    ];
    return {
      schema_version: 'hub-inbox.v1',
      to: '站主',
      task: null,
      unread_only: false,
      last: 200,
      total: letters.length,
      unread: letters.filter((row) => row.unread).length,
      letters,
    };
  }

  const replyButtons = (root: HTMLElement): HTMLButtonElement[] =>
    Array.from(root.querySelectorAll('button')).filter((b) => text(b) === '回信…') as HTMLButtonElement[];

  /** 点某一封的 [回信…]，写正文、预览、确认回信，一路等到底。 */
  async function replyTo(root: HTMLElement, ariaLabel: string): Promise<void> {
    const btn = replyButtons(root).find((b) => b.getAttribute('aria-label') === ariaLabel);
    expect(btn, `应有 [回信…]（${ariaLabel}）`).toBeTruthy();
    fireEvent.click(btn as HTMLButtonElement);
    await settle();
    const d = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(d, '回信框应开着').toBeTruthy();
    fireEvent.change(d.querySelector('textarea') as HTMLTextAreaElement, { target: { value: '站主的口径' } });
    await settle();
    fireEvent.click(Array.from(d.querySelectorAll('button')).find((b) => text(b) === '预览') as HTMLButtonElement);
    await settle();
    const confirm = Array.from(d.querySelectorAll('button')).find((b) => text(b) === '确认回信');
    expect(confirm, '预览之后应出现 [确认回信]').toBeTruthy();
    fireEvent.click(confirm as HTMLButtonElement);
    await settle();
  }

  it('只有「提问」与「阻塞」的信有 [回信…]，文案与无障碍名称逐字，其余信没有', async () => {
    const { container } = await mount(() => Promise.resolve(ok(replyInbox(), [])));
    expect(replyButtons(container).map((b) => b.getAttribute('aria-label'))).toEqual([
      '回信给 规划端（T080）',
      '回信给 执行端（T079）',
    ]);
    for (const b of replyButtons(container)) expect(b.textContent).toBe('回信…');
    // 交付、任务与事由是 null 的提问：没有按钮
    const items = Array.from(container.querySelectorAll('li'));
    expect(items).toHaveLength(5);
    expect(text(items[4])).toContain('交付');
    expect(items[4].querySelector('button[aria-label^="回信给"]')).toBeNull();
    expect(text(items[1])).toContain('任务');
    expect(items[1].querySelector('button[aria-label^="回信给"]')).toBeNull();
    expect(text(items[0])).toContain('提问');
    expect(items[0].querySelector('button[aria-label^="回信给"]')).toBeNull();
  });

  it('回信成功后抽屉重读一次，顶部出现「已回信（信件 X，审计 Y）」，回过的那一行显示「已回信」', async () => {
    let reads = 0;
    const load: HubInboxReader = () => {
      reads += 1;
      return Promise.resolve(ok(replyInbox(), []));
    };
    const { container } = await mount(load);
    expect(reads).toBe(1);
    expect(container.querySelector('.hub-inbox__sent')).toBeNull();
    await replyTo(container, '回信给 执行端（T079）');
    expect(reads, '回信成功后重读一次收件箱').toBe(2);
    expect(text(container.querySelector('.hub-inbox__sent'))).toBe(
      '已回信（信件 20261127T120000000000Z-owner-a1b2c3，审计 aud-0123456789abcdef0123456789abcdef）',
    );
    expect(document.querySelector('[role="dialog"]'), '回信成功后关框').toBeNull();
    const replied = Array.from(container.querySelectorAll('li')).filter((li) => text(li).includes('已回信'));
    expect(replied, '回过的那一行显示「已回信」').toHaveLength(1);
    expect(text(replied[0]?.querySelector('.hub-letter__replied'))).toBe('已回信');
    // 重读之后那一行仍在，别的信仍带 [回信…]
    expect(text(container.querySelector('.hub-inbox__sent'))).toContain('已回信（信件');
    expect(replyButtons(container).map((b) => b.getAttribute('aria-label'))).toEqual(['回信给 规划端（T080）']);
  });
});

describe('收件箱抽屉的请求次序', () => {
  it('只认最后一次请求：后到的旧请求不覆盖新范围的结果', async () => {
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load: HubInboxReader = (unreadOnly) =>
      unreadOnly
        ? Promise.resolve(ok(inbox({ letters: [letter({ body: '新范围的信' })] }), []))
        : gate.then(() => ok(inbox({ letters: [letter({ body: '晚到的旧请求' })] }), []));
    const out = render(<HubInboxDrawer load={load} />);
    // 打开时读「全部」（挂起），随后切到「未读」：新范围的先回来
    fireEvent.click(rangeButton(out.container, '未读'));
    await settle();
    expect(text(out.container.querySelector('.hub-letter__first'))).toBe('新范围的信');
    release?.();
    await settle();
    expect(text(out.container.querySelector('.hub-letter__first'))).toBe('新范围的信');
  });

  it('卸载后不写状态：旧请求兑现时不报错', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load: HubInboxReader = () => gate.then(() => ok(inbox({ letters: [letter({ body: '晚到的信' })] }), []));
    const out = render(<HubInboxDrawer load={load} />);
    out.unmount();
    release?.();
    await settle();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
