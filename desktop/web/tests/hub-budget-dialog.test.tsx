// 追加主任务预算对话框：经真实 api.ts 与假服务核对输入校验、预览五行与 notes、确认、失败与连接中断。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import type { HubBudgetReceipt } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { HubBudgetDialog } from '../src/writes/HubBudgetDialog';

const PREVIEW_ROW = {
  task_id: 'T072',
  version: [3, 4],
  attempts_used: 3,
  max_attempts_total: [5, 8],
  max_wall_seconds_total: [21600, 32400],
  chars: 2,
  sha256_12: '0a1b2c3d4e5f',
};
const NOTE = 'T072 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）';
const NO_REASON = '预览没有成功，内核没有给出原因，请重读七端与信箱核对';
const UNKNOWN = '结果未知，请重读七端与信箱核对';

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function dialog(): HTMLElement {
  const found = document.querySelector('[role="dialog"][aria-modal="true"]');
  expect(found, '对话框应开着').toBeTruthy();
  return found as HTMLElement;
}

function attempts(): HTMLInputElement {
  return dialog().querySelector('input') as HTMLInputElement;
}

function reason(): HTMLTextAreaElement {
  return dialog().querySelector('textarea') as HTMLTextAreaElement;
}

function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((item) => text(item) === label);
  expect(found, `应有按钮「${label}」`).toBeTruthy();
  return found as HTMLButtonElement;
}

function hasConfirm(root: HTMLElement): boolean {
  return Array.from(root.querySelectorAll('button')).some((item) => text(item) === '确认追加');
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await act(async () => { await Promise.resolve(); });
}

function Harness() {
  const [open, setOpen] = useState(true);
  const [receipt, setReceipt] = useState<HubBudgetReceipt | null>(null);
  return (
    <>
      {open && <HubBudgetDialog task="T072" onClose={() => setOpen(false)} onDone={(got) => { setReceipt(got); setOpen(false); }} />}
      {receipt !== null && <p data-testid="receipt">{`${receipt.contract}|${receipt.attempts}|${receipt.audit}`}</p>}
    </>
  );
}

function mount(): HTMLElement {
  render(<Harness />);
  return dialog();
}

function fill(d: HTMLElement, limit = '8', why = '理由'): void {
  fireEvent.change(attempts(), { target: { value: limit } });
  fireEvent.change(reason(), { target: { value: why } });
}

let previewStatus = 200;
let previewOk = true;
let previewData: Record<string, unknown> | null = {
  preview: { preview: PREVIEW_ROW, notes: [NOTE] },
  confirmation: 'cf-budget-1',
};
let previewMessages: string[] = [];
let previewReject = false;
let sendStatus = 200;
let sendOk = true;
let sendExitCode: number | null = 0;
let sendMessages: string[] = [];
let sendReject = false;

const fake = {
  post(path: string, _body: unknown): Promise<{ status: number; body: unknown }> {
    if (path === '/api/v1/preview') {
      if (previewReject) return Promise.reject(new Error('连接中断'));
      return Promise.resolve({
        status: previewStatus,
        body: { ok: previewOk, exit_code: previewOk ? 0 : 2, data: previewData, output: [], messages: previewMessages, command: [], elapsed_ms: 1 },
      });
    }
    if (sendReject) return Promise.reject(new Error('连接中断'));
    const output = JSON.stringify({ contract: 'K', attempts: 8, audit: 'Y', notes: [] }, null, 2).split('\n');
    return Promise.resolve({
      status: sendStatus,
      body: { ok: sendOk, exit_code: sendExitCode, data: null, output: sendOk ? output : [], messages: sendMessages, command: [], elapsed_ms: 1 },
    });
  },
} as unknown as LiveClient;

beforeEach(() => {
  previewStatus = 200;
  previewOk = true;
  previewData = { preview: { preview: PREVIEW_ROW, notes: [NOTE] }, confirmation: 'cf-budget-1' };
  previewMessages = [];
  previewReject = false;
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
  fill(d);
  fireEvent.click(button(d, '预览'));
  await flush();
  return d;
}

describe('输入与预览', () => {
  it('打开后标题逐字「追加预算：T072」，焦点在数字框，计数 0/2000，预览禁用', () => {
    const d = mount();
    expect(text(d.querySelector('.tt-dialog__title'))).toBe('追加预算：T072');
    expect(document.activeElement).toBe(attempts());
    expect(text(d.querySelector('.tt-field__label'))).toBe('新的 attempt 上限');
    expect(reason().getAttribute('aria-label')).toBe('追加理由');
    expect(attempts().getAttribute('inputmode')).toBe('numeric');
    expect(attempts().getAttribute('type')).not.toBe('number');
    expect(text(d.querySelector('.hb-dialog__count'))).toBe('0/2000');
    expect(button(d, '预览').disabled).toBe(true);
    expect(hasConfirm(d)).toBe(false);
  });

  it('填合法上限与理由后预览可用', () => {
    const d = mount();
    fill(d);
    expect(button(d, '预览').disabled).toBe(false);
  });

  it('上限 21、0、2.5、空串都禁用预览', () => {
    const d = mount();
    for (const value of ['21', '0', '2.5', '']) {
      fill(d, value);
      expect(button(d, '预览').disabled, value).toBe(true);
    }
  });

  it('理由 2001 个字时预览禁用、计数 2001/2000', () => {
    const d = mount();
    fill(d, '8', '字'.repeat(2001));
    expect(text(d.querySelector('.hb-dialog__count'))).toBe('2001/2000');
    expect(button(d, '预览').disabled).toBe(true);
  });

  it('预览成功出现五行与 notes，确认追加出现', async () => {
    const d = await preview();
    const rows = Array.from(d.querySelectorAll('.hb-dialog__row')).map((row) => text(row));
    expect(rows).toEqual([
      '合同版本3 → 4',
      '已用 attempt3 次',
      'attempt 上限5 → 8',
      '累计墙钟6 小时 0 分 → 9 小时 0 分',
      '理由字数2 字',
    ]);
    expect(Array.from(d.querySelectorAll('.hb-dialog__notes li')).map((item) => text(item))).toEqual([NOTE]);
    expect(button(d, '确认追加').disabled).toBe(false);
  });

  it('预览之后改上限或理由，确认追加都消失', async () => {
    const d = await preview();
    expect(hasConfirm(d)).toBe(true);
    fireEvent.change(attempts(), { target: { value: '9' } });
    expect(hasConfirm(d)).toBe(false);
    fireEvent.click(button(d, '预览'));
    await flush();
    expect(hasConfirm(d)).toBe(true);
    fireEvent.change(reason(), { target: { value: '改理由' } });
    expect(hasConfirm(d)).toBe(false);
  });
});

describe('确认与失败', () => {
  it('确认成功后 onDone 收到 contract、attempts、audit，对话框关闭', async () => {
    const d = await preview();
    fireEvent.click(button(d, '确认追加'));
    await flush();
    expect(text(document.querySelector('[data-testid="receipt"]'))).toBe('K|8|Y');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('409 且 exit_code 4：提示重新预览，两栏保留，确认追加消失', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = 4;
    sendMessages = ['ERROR: 主任务 T072 的状态在预览之后变了：什么也没写，重新预览'];
    const d = await preview();
    fireEvent.click(button(d, '确认追加'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe('预览之后主任务或合同变了，请重新预览');
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(hasConfirm(d)).toBe(false);
  });

  it('409 且 exit_code 3：照原文并加稍后再试，两栏保留', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = 3;
    sendMessages = ['ERROR: T072 的执行端正在办：等它交付再追加'];
    const d = await preview();
    fireEvent.click(button(d, '确认追加'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe('ERROR: T072 的执行端正在办：等它交付再追加 稍后再试');
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(hasConfirm(d)).toBe(false);
  });

  it('runner 正在办原文自带稍后再试时不重复补', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = 3;
    sendMessages = ['ERROR: T072 的 runner 正在办手上这一步（不等它让出锁）：稍后再试'];
    const d = await preview();
    fireEvent.click(button(d, '确认追加'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe('ERROR: T072 的 runner 正在办手上这一步（不等它让出锁）：稍后再试');
    expect(hasConfirm(d)).toBe(false);
  });

  it('其它确认失败照内核 messages 原文，两栏保留', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExitCode = null;
    sendMessages = ['ERROR: 确认号无效、已过期或已用过：请重新预览'];
    const d = await preview();
    fireEvent.click(button(d, '确认追加'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe('ERROR: 确认号无效、已过期或已用过：请重新预览');
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(hasConfirm(d)).toBe(false);
  });

  it('其它确认失败且 messages 为空时显示固定原因，两栏保留', async () => {
    sendStatus = 200;
    sendOk = false;
    sendExitCode = 2;
    sendMessages = [];
    const d = await preview();
    fireEvent.click(button(d, '确认追加'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe(NO_REASON);
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(hasConfirm(d)).toBe(false);
  });

  it('预览失败照 messages 原文，两栏保留，可再次预览', async () => {
    previewOk = false;
    previewData = null;
    previewMessages = ['ERROR: T072 是 stopped、合同 K：没有可追加预算的执行阶段'];
    const d = mount();
    fill(d);
    fireEvent.click(button(d, '预览'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe('ERROR: T072 是 stopped、合同 K：没有可追加预算的执行阶段');
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(d.querySelector('.hb-dialog__preview')).toBeNull();
    expect(hasConfirm(d)).toBe(false);
    expect(button(d, '预览').disabled).toBe(false);
  });

  it('预览失败且 messages 为空时显示固定原因，两栏保留', async () => {
    previewOk = false;
    previewData = null;
    previewMessages = [];
    const d = mount();
    fill(d);
    fireEvent.click(button(d, '预览'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe(NO_REASON);
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(d.querySelector('.hb-dialog__preview')).toBeNull();
    expect(hasConfirm(d)).toBe(false);
  });

  it('预览连接中断显示结果未知，两栏保留', async () => {
    previewReject = true;
    const d = mount();
    fill(d);
    fireEvent.click(button(d, '预览'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe(UNKNOWN);
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(hasConfirm(d)).toBe(false);
  });

  it('确认连接中断显示结果未知，两栏保留，确认追加消失', async () => {
    sendReject = true;
    const d = await preview();
    fireEvent.click(button(d, '确认追加'));
    await flush();
    expect(text(d.querySelector('.hb-dialog__error'))).toBe(UNKNOWN);
    expect(attempts().value).toBe('8');
    expect(reason().value).toBe('理由');
    expect(hasConfirm(d)).toBe(false);
  });
});
