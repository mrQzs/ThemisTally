// 站主回信对话框自测（合同第 13 步 / D02、D03、D05）：打开后的标题、焦点与计数；三档决定与返工下拉的入参映射；
// 预览成功后的六行与 [确认回信]；改任一栏清掉预览；确认成功回调回执并关框；409 且退出码 4、其它失败与连接中断三条分支。
// 只经 setLiveClientForTests 注入假服务，打交道的是真实的 api.ts 与真实的 HubReplyDialog。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import type { HubLetter, HubReplyReceipt } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { HubReplyDialog } from '../src/writes/HubReplyDialog';

const MSG = '20261127T120000123456Z-owner-9b48f1';

const PREVIEW_ROW = {
  from: '站主',
  to: 'womovie-c8',
  type: '回复',
  task_id: 'T085',
  in_reply_to: MSG,
  decision: true,
  rework: null,
  carry: null,
  facts_checked: false,
  chars: 7,
  sha256_12: '0a1b2c3d4e5f',
};

function letter(over: Partial<HubLetter> = {}): HubLetter {
  return {
    msg_id: MSG,
    at: '2026-11-27T12:00:00Z',
    from: 'planner-opus',
    to: '站主',
    task_id: 'T085-1-plan',
    in_reply_to: 'none',
    type: '提问',
    unread: true,
    body: '第一行：请把验收口径写清楚\n第二行：其余',
    body_truncated: false,
    ...over,
  };
}

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function dialog(): HTMLElement {
  const found = document.querySelector('[role="dialog"][aria-modal="true"]');
  expect(found, '对话框应开着').toBeTruthy();
  return found as HTMLElement;
}

function buttonIn(root: HTMLElement, label: string): HTMLButtonElement {
  const hit = Array.from(root.querySelectorAll('button')).find((b) => text(b) === label);
  expect(hit, `应有按钮「${label}」`).toBeTruthy();
  return hit as HTMLButtonElement;
}

function area(): HTMLTextAreaElement {
  const found = document.querySelector('textarea');
  expect(found, '应有正文文本框').toBeTruthy();
  return found as HTMLTextAreaElement;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await act(async () => { await Promise.resolve(); });
}

interface Post {
  path: string;
  body: Record<string, unknown>;
}

let posts: Post[] = [];
let previewStatus = 200;
let previewOk = true;
let previewData: Record<string, unknown> | null = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };
let sendStatus = 200;
let sendOk = true;
let sendExitCode: number | null = 0;
let sendMessages: string[] = [];
let sendReject = false;

function previewReply(): { status: number; body: unknown } {
  return {
    status: previewStatus,
    body: { ok: previewOk, exit_code: previewOk ? 0 : 2, data: previewData, output: [], messages: previewOk ? [] : ['ERROR: 预览不合格：正文超过上限'], command: [], elapsed_ms: 1 },
  };
}

function sendReply(): { status: number; body: unknown } {
  const output = JSON.stringify({ delivered: 'd-1', decision: true, audit: 'a-1', notes: [] }, null, 2).split('\n');
  return {
    status: sendStatus,
    body: { ok: sendOk, exit_code: sendExitCode, data: null, output: sendOk ? output : [], messages: sendMessages, command: [], elapsed_ms: 1 },
  };
}

const fake: LiveClient = {
  post(path: string, body: unknown): Promise<{ status: number; body: unknown }> {
    posts.push({ path, body: body as Record<string, unknown> });
    if (sendReject && path !== '/api/v1/preview') return Promise.reject(new Error('连接中断'));
    return Promise.resolve(path === '/api/v1/preview' ? previewReply() : sendReply());
  },
} as unknown as LiveClient;

function lastPost(): Post {
  const post = posts[posts.length - 1];
  expect(post, '应发过一次请求').toBeDefined();
  return post as Post;
}

function Harness({ letter: item, task }: { letter: HubLetter; task: string }) {
  const [open, setOpen] = useState(true);
  const [receipt, setReceipt] = useState<HubReplyReceipt | null>(null);
  return (
    <>
      {open && (
        <HubReplyDialog
          letter={item}
          task={task}
          onClose={() => setOpen(false)}
          onSent={(got) => {
            setReceipt(got);
            setOpen(false);
          }}
        />
      )}
      {receipt !== null && <p data-testid="receipt">{`${receipt.delivered}|${receipt.audit}`}</p>}
    </>
  );
}

function mount(item: HubLetter = letter()): HTMLElement {
  render(<Harness letter={item} task="T085" />);
  return dialog();
}

beforeEach(() => {
  posts = [];
  previewStatus = 200;
  previewOk = true;
  previewData = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };
  sendStatus = 200;
  sendOk = true;
  sendExitCode = 0;
  sendMessages = [];
  sendReject = false;
  setLiveClientForTests(fake);
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
});

describe('打开后的标题、焦点与计数', () => {
  it('标题逐字「回信：T085」，焦点在正文框，计数 0/2000，[预览] 禁用', () => {
    const d = mount();
    expect(text(d.querySelector('.tt-dialog__title'))).toBe('回信：T085');
    expect(document.activeElement).toBe(area());
    expect(text(d.querySelector('.hr-dialog__count'))).toBe('0/2000');
    expect(buttonIn(d, '预览').disabled).toBe(true);
    expect(text(d.querySelector('.hr-dialog__original'))).toBe('原信：第一行：请把验收口径写清楚');
  });

  it('正文为空时原信那一行写「（无正文）」', () => {
    const d = mount(letter({ body: '' }));
    expect(text(d.querySelector('.hr-dialog__original'))).toBe('原信：（无正文）');
  });

  it('写一个字后计数 1/2000，[预览] 可用', () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: 'x' } });
    expect(text(d.querySelector('.hr-dialog__count'))).toBe('1/2000');
    expect(buttonIn(d, '预览').disabled).toBe(false);
  });

  it('写 2001 个字后 [预览] 禁用、计数 2001/2000', () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '字'.repeat(2001) } });
    expect(text(d.querySelector('.hr-dialog__count'))).toBe('2001/2000');
    expect(buttonIn(d, '预览').disabled).toBe(true);
  });
});

describe('三档决定与返工下拉的入参映射', () => {
  it('不选时 args 里没有 decision 键', async () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    const args = lastPost().body.args as Record<string, unknown>;
    expect(Object.keys(args).sort()).toEqual(['reply_to', 'task', 'text']);
  });

  it('选「记为决定」时 decision 是 true，选「不记」时是 false', async () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '记为决定'));
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    expect((lastPost().body.args as Record<string, unknown>).decision).toBe(true);
    fireEvent.change(area(), { target: { value: '改一个字' } });
    fireEvent.click(buttonIn(d, '不记'));
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    expect((lastPost().body.args as Record<string, unknown>).decision).toBe(false);
  });

  it('返工下拉缺省没有 rework 键，选「执行」时是 5-exec', async () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    expect((lastPost().body.args as Record<string, unknown>).rework).toBeUndefined();
    fireEvent.change(area(), { target: { value: '改一个字' } });
    const select = d.querySelector('select') as HTMLSelectElement;
    expect(text(d.querySelector('.tt-field__label'))).toBe('要某阶段返工');
    fireEvent.change(select, { target: { value: '5-exec' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    expect((lastPost().body.args as Record<string, unknown>).rework).toBe('5-exec');
  });
});

describe('预览与确认', () => {
  it('预览成功后六行逐字出现，[确认回信] 出现', async () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    const body = text(d);
    expect(body).toContain('收信人');
    expect(body).toContain('协调人');
    expect(body).toContain('任务');
    expect(body).toContain('T085');
    expect(body).toContain('回的是哪封');
    expect(body).toContain(MSG);
    expect(body).toContain('生效的决定');
    expect(body).toContain('记为决定');
    expect(body).toContain('返工阶段');
    expect(body).toContain('不要');
    expect(body).toContain('字数');
    expect(body).toContain('7 字');
    expect(buttonIn(d, '确认回信')).toBeTruthy();
  });

  it('改正文、决定或返工任一栏后 [确认回信] 消失', async () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    expect(buttonIn(d, '确认回信')).toBeTruthy();
    fireEvent.change(area(), { target: { value: '改一个字' } });
    expect(Array.from(d.querySelectorAll('button')).some((b) => text(b) === '确认回信')).toBe(false);
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    fireEvent.click(buttonIn(d, '不记'));
    expect(Array.from(d.querySelectorAll('button')).some((b) => text(b) === '确认回信')).toBe(false);
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    fireEvent.change(d.querySelector('select') as HTMLSelectElement, { target: { value: '7-audit-post' } });
    expect(Array.from(d.querySelectorAll('button')).some((b) => text(b) === '确认回信')).toBe(false);
  });

  it('确认成功后回调 onSent 带 delivered 与 audit，对话框关闭', async () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    fireEvent.click(buttonIn(d, '确认回信'));
    await flush();
    const receipt = document.querySelector('[data-testid="receipt"]');
    expect(text(receipt)).toBe('d-1|a-1');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const post = lastPost();
    expect(post.path).toBe('/api/v1/hub/inbox/' + encodeURIComponent(MSG) + '/reply');
    expect(post.body).toEqual({ task: 'T085', text: '站主的口径', confirmation: 'cf-1' });
  });
});

describe('确认失败的三条分支', () => {
  it('409 且退出码 4：提示重新预览，正文保留，[确认回信] 消失', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = 4;
    sendMessages = ['ERROR: 被回的信 ' + MSG + ' 在预览之后变了：什么也没写，重新预览'];
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    fireEvent.click(buttonIn(d, '确认回信'));
    await flush();
    expect(text(d)).toContain('预览之后这封信或任务的状态变了，请重新预览');
    expect((area().value)).toBe('站主的口径');
    expect(Array.from(d.querySelectorAll('button')).some((b) => text(b) === '确认回信')).toBe(false);
  });

  it('其它失败：照内核 messages 原文显示', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = null;
    sendMessages = ['ERROR: 确认号无效、已过期或已用过：请重新预览'];
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    fireEvent.click(buttonIn(d, '确认回信'));
    await flush();
    expect(text(d.querySelector('.hr-dialog__error'))).toBe('ERROR: 确认号无效、已过期或已用过：请重新预览');
    expect((area().value)).toBe('站主的口径');
  });

  it('连接中断：写「结果未知，请重读收件箱核对」', async () => {
    sendReject = true;
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    fireEvent.click(buttonIn(d, '确认回信'));
    await flush();
    expect(text(d)).toContain('结果未知，请重读收件箱核对');
    expect((area().value)).toBe('站主的口径');
  });
});

describe('预览失败', () => {
  it('照内核 messages 原文显示，预览区不出现，可以再点 [预览]', async () => {
    previewStatus = 400;
    previewOk = false;
    previewData = null;
    const d = mount();
    fireEvent.change(area(), { target: { value: '站主的口径' } });
    fireEvent.click(buttonIn(d, '预览'));
    await flush();
    expect(text(d)).toContain('ERROR: 预览不合格：正文超过上限');
    expect(d.querySelector('.hr-dialog__preview')).toBeNull();
    expect(buttonIn(d, '预览').disabled).toBe(false);
  });
});
