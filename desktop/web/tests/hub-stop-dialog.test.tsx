// 停止主任务对话框：经真实 api.ts 与假服务核对正文、预览、确认、三类失败与连接中断。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import type { HubReplyReceipt } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { HubStopDialog } from '../src/writes/HubStopDialog';

const PREVIEW_ROW = {
  from: '站主',
  to: 'womovie-c8',
  task_id: 'T072',
  type: '停止',
  chars: 4,
  sha256_12: '0a1b2c3d4e5f',
};

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function dialog(): HTMLElement {
  const found = document.querySelector('[role="dialog"][aria-modal="true"]');
  expect(found).toBeTruthy();
  return found as HTMLElement;
}

function area(): HTMLTextAreaElement {
  return dialog().querySelector('textarea') as HTMLTextAreaElement;
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((item) => text(item) === label);
  expect(found, `应有按钮 ${label}`).toBeTruthy();
  return found as HTMLButtonElement;
}

function hasConfirm(root: HTMLElement): boolean {
  return Array.from(root.querySelectorAll('button')).some((item) => text(item) === '确认停止');
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await act(async () => { await Promise.resolve(); });
}

function Harness() {
  const [open, setOpen] = useState(true);
  const [receipt, setReceipt] = useState<HubReplyReceipt | null>(null);
  return (
    <>
      {open && <HubStopDialog task="T072" onClose={() => setOpen(false)} onSent={(got) => { setReceipt(got); setOpen(false); }} />}
      {receipt !== null && <p data-testid="receipt">{`${receipt.delivered}|${receipt.audit}`}</p>}
    </>
  );
}

function mount(): HTMLElement {
  render(<Harness />);
  return dialog();
}

let previewStatus = 200;
let previewOk = true;
let previewData: Record<string, unknown> | null = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };
let previewMessages: string[] = [];
let sendStatus = 200;
let sendOk = true;
let sendExitCode: number | null = 0;
let sendMessages: string[] = [];
let sendReject = false;

const fake = {
  post(path: string, _body: unknown): Promise<{ status: number; body: unknown }> {
    if (path === '/api/v1/preview') {
      return Promise.resolve({
        status: previewStatus,
        body: { ok: previewOk, exit_code: previewOk ? 0 : 2, data: previewData, output: [], messages: previewMessages, command: [], elapsed_ms: 1 },
      });
    }
    if (sendReject) return Promise.reject(new Error('连接中断'));
    const output = JSON.stringify({ delivered: 'd-1', audit: 'a-1', notes: [] }, null, 2).split('\n');
    return Promise.resolve({
      status: sendStatus,
      body: { ok: sendOk, exit_code: sendExitCode, data: null, output: sendOk ? output : [], messages: sendMessages, command: [], elapsed_ms: 1 },
    });
  },
} as unknown as LiveClient;

beforeEach(() => {
  previewStatus = 200;
  previewOk = true;
  previewData = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };
  previewMessages = [];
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

async function preview(): Promise<HTMLElement> {
  const d = mount();
  fireEvent.change(area(), { target: { value: '请停止' } });
  fireEvent.click(button(d, '预览'));
  await flush();
  return d;
}

describe('正文、计数与预览', () => {
  it('打开后标题「停止：T072」，焦点在 textarea，0/2000，预览禁用', () => {
    const d = mount();
    expect(text(d.querySelector('.tt-dialog__title'))).toBe('停止：T072');
    expect(document.activeElement).toBe(area());
    expect(area().getAttribute('aria-label')).toBe('停止信正文');
    expect(text(d.querySelector('.hs-dialog__count'))).toBe('0/2000');
    expect(button(d, '预览').disabled).toBe(true);
    expect(hasConfirm(d)).toBe(false);
  });

  it('写一个字后 1/2000，预览可用', () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '字' } });
    expect(text(d.querySelector('.hs-dialog__count'))).toBe('1/2000');
    expect(button(d, '预览').disabled).toBe(false);
  });

  it('写 2001 个字后预览禁用、计数 2001/2000', () => {
    const d = mount();
    fireEvent.change(area(), { target: { value: '字'.repeat(2001) } });
    expect(text(d.querySelector('.hs-dialog__count'))).toBe('2001/2000');
    expect(button(d, '预览').disabled).toBe(true);
  });

  it('预览成功出现四行，确认停止出现', async () => {
    const d = await preview();
    const rows = Array.from(d.querySelectorAll('.hs-dialog__row')).map((row) => text(row));
    expect(rows).toEqual(['收信人协调人', '任务T072', '类型停止', '字数4 字']);
    expect(button(d, '确认停止').disabled).toBe(false);
  });

  it('预览之后改正文，确认停止消失', async () => {
    const d = await preview();
    expect(hasConfirm(d)).toBe(true);
    fireEvent.change(area(), { target: { value: '改一字' } });
    expect(hasConfirm(d)).toBe(false);
  });

  it('预览失败照 messages 原文，正文保留，可再次预览', async () => {
    previewOk = false;
    previewData = null;
    previewMessages = ['ERROR: 正文最多 35 行'];
    const d = await preview();
    expect(text(d.querySelector('.hs-dialog__error'))).toBe('ERROR: 正文最多 35 行');
    expect(area().value).toBe('请停止');
    expect(d.querySelector('.hs-dialog__preview')).toBeNull();
    expect(hasConfirm(d)).toBe(false);
  });

  it('预览失败且 messages 为空时显示固定原因，正文保留，可再次预览', async () => {
    previewOk = false;
    previewData = null;
    previewMessages = [];
    const d = await preview();
    expect(text(d.querySelector('.hs-dialog__error'))).toBe('预览没有成功，内核没有给出原因，请重读七端与信箱核对');
    expect(area().value).toBe('请停止');
    expect(d.querySelector('.hs-dialog__preview')).toBeNull();
    expect(hasConfirm(d)).toBe(false);
  });
});

describe('确认与失败', () => {
  it('确认成功后 onSent 收到 delivered 与 audit，对话框关闭', async () => {
    const d = await preview();
    fireEvent.click(button(d, '确认停止'));
    await flush();
    expect(text(document.querySelector('[data-testid="receipt"]'))).toBe('d-1|a-1');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('409 且 exit_code 4：提示重新预览，正文保留，确认停止消失', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = 4;
    const d = await preview();
    fireEvent.click(button(d, '确认停止'));
    await flush();
    expect(text(d.querySelector('.hs-dialog__error'))).toBe('预览之后这封信或任务的状态变了，请重新预览');
    expect(area().value).toBe('请停止');
    expect(hasConfirm(d)).toBe(false);
  });

  it('409 且 exit_code 3：照原文并加稍后再试，正文保留', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = 3;
    sendMessages = ['ERROR: T072 的执行端正在办：等它交付再追加'];
    const d = await preview();
    fireEvent.click(button(d, '确认停止'));
    await flush();
    expect(text(d.querySelector('.hs-dialog__error'))).toBe('ERROR: T072 的执行端正在办：等它交付再追加 稍后再试');
    expect(area().value).toBe('请停止');
    expect(hasConfirm(d)).toBe(false);
  });

  it('其它失败照内核 messages 原文，正文保留', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = null;
    sendMessages = ['ERROR: 确认号无效、已过期或已用过：请重新预览'];
    const d = await preview();
    fireEvent.click(button(d, '确认停止'));
    await flush();
    expect(text(d.querySelector('.hs-dialog__error'))).toBe('ERROR: 确认号无效、已过期或已用过：请重新预览');
    expect(area().value).toBe('请停止');
    expect(hasConfirm(d)).toBe(false);
  });

  it('连接中断显示结果未知，正文保留', async () => {
    sendReject = true;
    const d = await preview();
    fireEvent.click(button(d, '确认停止'));
    await flush();
    expect(text(d.querySelector('.hs-dialog__error'))).toBe('结果未知，请重读七端与信箱核对');
    expect(area().value).toBe('请停止');
    expect(hasConfirm(d)).toBe(false);
  });
});
