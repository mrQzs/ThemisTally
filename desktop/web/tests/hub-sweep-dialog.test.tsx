import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { HubSweepPreview } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { HubSweepAction } from '../src/writes/HubSweepDialog';

const PREVIEW: HubSweepPreview = {
  head: '1111111111111111111111111111111111111111',
  last: { head: '2222222222222222222222222222222222222222', at: '2026-12-05T02:00:00Z', exit: 0, passed: true, flaky: [], gates: 102 },
  running: false,
  pending: false,
};
const NOTE = '内核预览提示';
const STALE = '预览之后站主回归的标记或末端变了，请重新预览';
const UNKNOWN = '结果未知，请重新预览核对';
const NO_REASON = '预览没有成功，内核没有给出原因，请重新预览';
const DONE = '已标好站主回归（末端 111111111111）：supervisor 下一轮起回归，审计 aud-0123456789abcdef0123456789abcdef';
const EXIT3 = 'ERROR: 站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起';
const EXPIRED = 'ERROR: 确认号无效、已过期或已用过：请重新预览';

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
function dialog(): HTMLElement {
  const found = document.querySelector('[role="dialog"][aria-modal="true"]');
  expect(found).toBeTruthy();
  return found as HTMLElement;
}
function button(root: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((item) => text(item) === label);
  expect(found, `应有按钮「${label}」`).toBeTruthy();
  return found as HTMLButtonElement;
}
function hasButton(root: HTMLElement, label: string): boolean {
  return Array.from(root.querySelectorAll('button')).some((item) => text(item) === label);
}
async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await act(async () => { await Promise.resolve(); });
}
let previewValue: HubSweepPreview;
let notes: string[];
let previewReject: boolean;
let previewMessages: string[];
let previewOk: boolean;
let sendStatus: number;
let sendOk: boolean;
let sendExit: number | null;
let sendMessages: string[];
let sendReject: boolean;
let sendOutput: string[];
let calls: { path: string; body: unknown }[];
let holdSend: Promise<void> | null;

function fake(): LiveClient {
  return {
    post(path: string, body: unknown): Promise<{ status: number; body: unknown }> {
      calls.push({ path, body });
      if (path === '/api/v1/preview') {
        if (previewReject) return Promise.reject(new Error('连接中断'));
        return Promise.resolve({ status: 200, body: {
          ok: previewOk, exit_code: previewOk ? 0 : 2,
          data: previewOk ? { preview: { preview: previewValue, notes }, confirmation: 'cf-1' } : null,
          output: [], messages: previewMessages, command: [], elapsed_ms: 1,
        } });
      }
      if (sendReject) return Promise.reject(new Error('连接中断'));
      const reply = { status: sendStatus, body: {
        ok: sendOk, exit_code: sendExit, data: null, output: sendOutput, messages: sendMessages, command: [], elapsed_ms: 1,
      } };
      return holdSend === null ? Promise.resolve(reply) : holdSend.then(() => reply);
    },
  } as unknown as LiveClient;
}

beforeEach(() => {
  previewValue = structuredClone(PREVIEW);
  notes = [NOTE];
  previewReject = false;
  previewMessages = [];
  previewOk = true;
  sendStatus = 200;
  sendOk = true;
  sendExit = 0;
  sendMessages = [];
  sendReject = false;
  sendOutput = JSON.stringify({ pending: PREVIEW.head, since: 's', audit: 'aud-0123456789abcdef0123456789abcdef' }, null, 2).split('\n');
  calls = [];
  holdSend = null;
  setLiveClientForTests(fake());
});
afterEach(() => { cleanup(); setLiveClientForTests(undefined); });

async function mount(): Promise<HTMLElement> {
  const { container } = render(<HubSweepAction />);
  const opener = button(container, '跑站主回归…');
  opener.focus();
  fireEvent.click(opener);
  await flush();
  return dialog();
}
async function confirm(d: HTMLElement): Promise<void> {
  fireEvent.click(button(d, '确认标记'));
  await flush();
}

describe('夹具模式', () => {
  beforeEach(() => setLiveClientForTests(undefined));

  it('从页头打开即预览，六行、notes、确认成功后显示已标好行，关闭后焦点回页头', async () => {
    location.hash = '#/overview?mock=data&write=ok';
    const { container } = render(<HubSweepAction />);
    const opener = button(container, '跑站主回归…');
    expect(opener.getAttribute('data-variant')).toBe('secondary');
    expect(opener.getAttribute('data-size')).toBe('sm');
    expect(opener.hasAttribute('aria-label')).toBe(false);
    opener.focus();
    fireEvent.click(opener);
    await flush();
    const d = dialog();
    expect(text(d.querySelector('.tt-dialog__title'))).toBe('跑站主回归');
    const rows = Array.from(d.querySelectorAll('.hsp-row')).map((row) => text(row));
    expect(rows.map((row) => row.replace(/\d{2}-\d{2} \d{2}:\d{2}$/u, '本地时刻'))).toEqual([
      '当前末端111111111111', '上次回归本地时刻', '结论通过', '上次末端222222222222', '门禁份数102 份', '在跑或待跑没有',
    ]);
    expect(rows[1]).toMatch(/^上次回归\d{2}-\d{2} \d{2}:\d{2}$/u);
    expect(d.querySelector('.hsp-value')?.classList.contains('tt-num')).toBe(true);
    expect(button(d, '确认标记').disabled).toBe(false);
    await confirm(d);
    expect(text(d.querySelector('.hsp-done'))).toBe(DONE);
    expect(hasButton(d, '确认标记')).toBe(false);
    expect(hasButton(d, '重新预览')).toBe(false);
    fireEvent.click(button(d, '关闭'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it.each([
    ['preview-busy', '待跑', '已有一份站主回归待跑（末端 111111111111）：supervisor 会起它，不用再标（这时确认会被拒绝）'],
    ['hub-running', '正在跑', '站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起（这时确认会被拒绝）'],
  ])('预览 %s 时确认标记禁用，notes 逐字显示', async (scenario, state, note) => {
    location.hash = `#/overview?mock=data&write=${scenario}`;
    const d = await mount();
    expect(text(Array.from(d.querySelectorAll('.hsp-row')).at(-1))).toBe(`在跑或待跑${state}`);
    expect(text(d.querySelector('.hsp-notes'))).toBe(note);
    expect(button(d, '确认标记').disabled).toBe(true);
    fireEvent.click(button(d, '确认标记'));
    await flush();
    expect(d.querySelector('.hsp-done')).toBeNull();
  });

  it('确认回执解析不出时仍显示 supervisor 下一轮起回归', async () => {
    location.hash = '#/overview?mock=data&write=ok';
    setLiveClientForTests({
      post(path: string): Promise<{ status: number; body: unknown }> {
        if (path === '/api/v1/preview') return Promise.resolve({ status: 200, body: {
          ok: true, exit_code: 0, data: { preview: { preview: PREVIEW, notes: [] }, confirmation: 'cf-1' }, output: [], messages: [], command: [], elapsed_ms: 1,
        } });
        return Promise.resolve({ status: 200, body: {
          ok: true, exit_code: 0, data: null, output: ['不是 JSON'], messages: [], command: [], elapsed_ms: 1,
        } });
      },
    } as unknown as LiveClient);
    const d = await mount();
    await confirm(d);
    expect(text(d.querySelector('.hsp-done'))).toBe('已标好站主回归：supervisor 下一轮起回归');
  });
});

describe('真实模式', () => {
  it('自动预览并确认成功，正文只有 confirmation，已标好后不重读页面', async () => {
    const d = await mount();
    expect(calls).toEqual([{ path: '/api/v1/preview', body: { action: 'hub.sweep', args: {} } }]);
    await confirm(d);
    expect(calls[1]).toEqual({ path: '/api/v1/hub/sweep', body: { confirmation: 'cf-1' } });
    expect(text(d.querySelector('.hsp-done'))).toBe(DONE);
    expect(d.querySelector('.hsp-rows')).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it.each([
    [409, false, 4, [EXIT3], STALE],
    [409, false, 3, [EXIT3], EXIT3],
    [409, false, null, [EXPIRED], EXPIRED],
    [200, false, 2, ['ERROR: 内核拒绝'], 'ERROR: 内核拒绝'],
    [200, false, 2, [], NO_REASON],
  ])('确认失败 %#：显示对应原文并清掉预览', async (status, ok, exitCode, message, expected) => {
    sendStatus = status as number;
    sendOk = ok as boolean;
    sendExit = exitCode as number | null;
    sendMessages = message as string[];
    const d = await mount();
    await confirm(d);
    expect(text(d.querySelector('.hsp-error'))).toBe(expected);
    expect(d.querySelector('.hsp-rows')).toBeNull();
    expect(hasButton(d, '确认标记')).toBe(false);
    expect(button(d, '重新预览').disabled).toBe(false);
  });

  it('确认 Promise 被拒显示结果未知并清掉预览', async () => {
    sendReject = true;
    const d = await mount();
    await confirm(d);
    expect(text(d.querySelector('.hsp-error'))).toBe(UNKNOWN);
    expect(d.querySelector('.hsp-rows')).toBeNull();
    expect(hasButton(d, '确认标记')).toBe(false);
  });

  it('重新预览清掉错误与已标好状态，拿到新确认号', async () => {
    sendStatus = 409;
    sendOk = false;
    sendExit = null;
    sendMessages = [EXPIRED];
    const d = await mount();
    await confirm(d);
    sendStatus = 200;
    sendOk = true;
    sendExit = 0;
    sendMessages = [];
    fireEvent.click(button(d, '重新预览'));
    await flush();
    expect(d.querySelector('.hsp-error')).toBeNull();
    expect(d.querySelector('.hsp-rows')).not.toBeNull();
    await confirm(d);
    expect(text(d.querySelector('.hsp-done'))).toBe(DONE);
    fireEvent.click(button(d, '关闭'));
    const second = await mount();
    expect(second.querySelector('.hsp-done')).toBeNull();
    expect(second.querySelector('.hsp-rows')).not.toBeNull();
  });

  it('预览中显示预览中，请求在跑时不可关闭且不能重复确认', async () => {
    const d = await mount();
    let release!: () => void;
    holdSend = new Promise<void>((resolve) => { release = resolve; });
    fireEvent.click(button(d, '确认标记'));
    expect(button(d, '确认标记').disabled).toBe(true);
    expect((d.querySelector('button[data-overlay-close]') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(d, { key: 'Escape' });
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    fireEvent.click(button(d, '确认标记'));
    expect(calls).toHaveLength(2);
    await act(async () => { release(); });
    await flush();
    expect(text(d.querySelector('.hsp-done'))).toBe(DONE);
  });

  it('预览失败显示内核原文，重新预览可恢复', async () => {
    previewOk = false;
    previewMessages = ['ERROR: 预览不合格'];
    const d = await mount();
    expect(text(d.querySelector('.hsp-error'))).toBe('ERROR: 预览不合格');
    expect(d.querySelector('.hsp-rows')).toBeNull();
    expect(hasButton(d, '确认标记')).toBe(false);
    previewOk = true;
    previewMessages = [];
    fireEvent.click(button(d, '重新预览'));
    await flush();
    expect(d.querySelector('.hsp-error')).toBeNull();
    expect(d.querySelector('.hsp-rows')).not.toBeNull();
  });
});
