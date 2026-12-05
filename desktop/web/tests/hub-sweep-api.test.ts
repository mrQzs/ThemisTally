import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHubSweepReceipt, previewHubSweep, sendHubSweep } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const PREVIEW = {
  head: '1111111111111111111111111111111111111111',
  last: {
    head: '2222222222222222222222222222222222222222',
    at: '2026-12-05T02:00:00Z', exit: 0, passed: true, flaky: [], gates: 102,
  },
  running: false,
  pending: false,
};
const CONFIRMATION = 'cf-hub-sweep-0123456789abcdefghijklmnopqrst';
const RECEIPT = { pending: PREVIEW.head, since: '2026-12-05T02:00:00Z', audit: 'aud-0123456789abcdef0123456789abcdef', notes: [] };
const NOTE = '预览提示';
interface Call { path: string; body: unknown; timeout: number | null }
let calls: Call[] = [];
let data: unknown;
let status = 200;
let ok = true;
let messages: string[] = [];
let sendStatus = 200;
let sendOk = true;
let sendExit: number | null = 0;
let output: string[] = [];

function client(): LiveClient {
  return {
    post<T>(path: string, body: unknown, timeoutSeconds?: number): Promise<{ status: number; body: unknown }> {
      calls.push({ path, body, timeout: timeoutSeconds ?? null });
      if (path === '/api/v1/preview') return Promise.resolve({
        status, body: { ok, exit_code: ok ? 0 : 2, data, output: [], messages, command: [], elapsed_ms: 1 },
      });
      return Promise.resolve({
        status: sendStatus,
        body: { ok: sendOk, exit_code: sendExit, data: null, output, messages, command: [], elapsed_ms: 1 },
      });
    },
  } as unknown as LiveClient;
}

beforeEach(() => {
  location.hash = '#/overview?mock=data';
  calls = [];
  data = { preview: { preview: structuredClone(PREVIEW), notes: [NOTE, 7] }, confirmation: CONFIRMATION };
  status = 200;
  ok = true;
  messages = [];
  sendStatus = 200;
  sendOk = true;
  sendExit = 0;
  output = JSON.stringify(RECEIPT, null, 2).split('\n');
  setLiveClientForTests(client());
});
afterEach(() => setLiveClientForTests(undefined));

async function mappedPreview(): Promise<unknown> {
  const reply = await previewHubSweep();
  expect(reply.status).toBe(status);
  expect(reply.body.messages).toEqual(messages);
  return reply.body.data;
}

describe('previewHubSweep 真实分支', () => {
  it('POST /api/v1/preview，正文只有 action 与空 args，时限 30 秒，并映射嵌套预览', async () => {
    expect(await mappedPreview()).toEqual({ preview: PREVIEW, notes: [NOTE], confirmation: CONFIRMATION });
    expect(calls[0]).toEqual({ path: '/api/v1/preview', body: { action: 'hub.sweep', args: {} }, timeout: 30 });
  });

  it('notes 不是数组时给空数组，数组只保留字符串', async () => {
    data = { preview: { preview: structuredClone(PREVIEW), notes: '不是数组' }, confirmation: CONFIRMATION };
    expect((await mappedPreview() as { notes: string[] }).notes).toEqual([]);
    data = { preview: { preview: structuredClone(PREVIEW), notes: ['一', null, '二'] }, confirmation: CONFIRMATION };
    expect((await mappedPreview() as { notes: string[] }).notes).toEqual(['一', '二']);
  });

  it('缺 data 层、缺 preview、确认号非字符串时 data 为 null', async () => {
    data = null;
    expect(await mappedPreview()).toBeNull();
    data = { confirmation: CONFIRMATION };
    expect(await mappedPreview()).toBeNull();
    data = { preview: { preview: PREVIEW, notes: [] }, confirmation: 1 };
    expect(await mappedPreview()).toBeNull();
  });

  it('200 但 ok 假、非 200 时 data 为 null，messages 原样透出', async () => {
    ok = false;
    messages = ['ERROR: 预览不合格'];
    expect(await mappedPreview()).toBeNull();
    status = 503;
    expect(await mappedPreview()).toBeNull();
  });

  it.each([
    ['head', 1], ['running', 'false'], ['pending', 0], ['last', '不是对象'],
  ])('preview.%s 类型不对时整份不合格：%s', async (field, value) => {
    expect(await mappedPreview()).not.toBeNull();
    const inner = (data as { preview: { preview: Record<string, unknown> } }).preview.preview;
    inner[field] = value;
    expect(await mappedPreview()).toBeNull();
  });

  it.each([
    ['head', 1], ['at', 1], ['exit', '0'], ['passed', 'true'], ['gates', '102'],
  ])('last.%s 类型不对时整份不合格：%s', async (field, value) => {
    expect(await mappedPreview()).not.toBeNull();
    const last = (data as { preview: { preview: { last: Record<string, unknown> } } }).preview.preview.last;
    last[field] = value;
    expect(await mappedPreview()).toBeNull();
  });

  it('被遮字段按 null，flaky 非数组给空数组且非字符串丢掉', async () => {
    const inner = (data as { preview: { preview: Record<string, unknown> } }).preview.preview;
    inner.head = '<redacted>';
    inner.last = { head: '<redacted>', at: '<redacted>', exit: '<redacted>', passed: '<redacted>', flaky: ['一', 2], gates: '<redacted>' };
    expect(await mappedPreview()).toEqual({
      preview: { head: null, last: { head: null, at: null, exit: null, passed: null, flaky: ['一'], gates: null }, running: false, pending: false },
      notes: [NOTE], confirmation: CONFIRMATION,
    });
    (inner.last as Record<string, unknown>).flaky = '不是数组';
    expect((await mappedPreview() as { preview: { last: { flaky: string[] } } }).preview.last.flaky).toEqual([]);
  });

  it('last 为 null 是合法预览', async () => {
    const inner = (data as { preview: { preview: Record<string, unknown> } }).preview.preview;
    inner.last = null;
    expect(await mappedPreview()).toEqual({ preview: { ...PREVIEW, last: null }, notes: [NOTE], confirmation: CONFIRMATION });
  });
});

describe('sendHubSweep 与回执', () => {
  it('POST /api/v1/hub/sweep，正文只有 confirmation，时限 90 秒', async () => {
    const reply = await sendHubSweep(CONFIRMATION);
    expect(calls[0]).toEqual({ path: '/api/v1/hub/sweep', body: { confirmation: CONFIRMATION }, timeout: 90 });
    expect(parseHubSweepReceipt(reply.body.output)).toEqual({ pending: RECEIPT.pending, since: RECEIPT.since, audit: RECEIPT.audit });
  });

  it.each([3, 4, null])('确认 409 exit_code %s 与 messages 原样透出', async (exitCode) => {
    sendStatus = 409;
    sendOk = false;
    sendExit = exitCode;
    messages = ['ERROR: 内核原文'];
    const reply = await sendHubSweep(CONFIRMATION);
    expect(reply.status).toBe(409);
    expect(reply.body.exit_code).toBe(exitCode);
    expect(reply.body.messages).toEqual(messages);
    expect(reply.body.data).toBeNull();
  });

  it('200 ok 假原样透出', async () => {
    sendOk = false;
    messages = ['ERROR: 没有写进去'];
    const reply = await sendHubSweep(CONFIRMATION);
    expect(reply.status).toBe(200);
    expect(reply.body.ok).toBe(false);
    expect(reply.body.messages).toEqual(messages);
  });

  it('回执解析失败、非对象、字段类型不对时对应项为 null', () => {
    expect(parseHubSweepReceipt(['不是 JSON'])).toEqual({ pending: null, since: null, audit: null });
    expect(parseHubSweepReceipt(['null'])).toEqual({ pending: null, since: null, audit: null });
    expect(parseHubSweepReceipt(['[]'])).toEqual({ pending: null, since: null, audit: null });
    expect(parseHubSweepReceipt([JSON.stringify({ pending: 1, since: false })])).toEqual({ pending: null, since: null, audit: null });
    expect(parseHubSweepReceipt([JSON.stringify({ pending: 'p', since: 's' })])).toEqual({ pending: 'p', since: 's', audit: null });
  });
});

describe('夹具分支', () => {
  beforeEach(() => setLiveClientForTests(undefined));

  it.each([
    ['ok', false, false, []],
    ['preview-busy', false, true, ['已有一份站主回归待跑（末端 111111111111）：supervisor 会起它，不用再标（这时确认会被拒绝）']],
    ['hub-running', true, false, ['站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起（这时确认会被拒绝）']],
  ])('预览 %s 档', async (scenario, running, pending, notes) => {
    location.hash = `#/overview?write=${scenario}`;
    const reply = await previewHubSweep();
    expect(reply.body.data).toEqual({ preview: { ...PREVIEW, running, pending }, notes, confirmation: CONFIRMATION });
  });

  it.each([
    ['preview-fail', 200, 2, 'ERROR: 预览不合格'],
    ['busy', 503, null, 'ERROR: 服务繁忙，请稍后重试'],
  ])('预览失败 %s 档', async (scenario, expectedStatus, exitCode, message) => {
    location.hash = `#/overview?write=${scenario}`;
    const reply = await previewHubSweep();
    expect(reply.status).toBe(expectedStatus);
    expect(reply.body.ok).toBe(false);
    expect(reply.body.data).toBeNull();
    expect(reply.body.exit_code).toBe(exitCode);
    expect(reply.body.messages).toEqual([message]);
  });

  it.each([
    ['ok', 200, 0],
    ['exit3', 409, 3],
    ['stale', 409, 4],
    ['expired', 409, null],
  ])('确认 %s 档', async (scenario, expectedStatus, exitCode) => {
    location.hash = `#/overview?write=${scenario}`;
    const reply = await sendHubSweep(CONFIRMATION);
    expect(reply.status).toBe(expectedStatus);
    expect(reply.body.exit_code).toBe(exitCode);
    if (scenario === 'ok') expect(parseHubSweepReceipt(reply.body.output)).toEqual({ pending: RECEIPT.pending, since: RECEIPT.since, audit: RECEIPT.audit });
    else expect(reply.body.messages).toHaveLength(1);
  });
});
