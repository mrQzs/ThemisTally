// 站主回信数据层自测（合同第 13 步 / D06）：只经 setLiveClientForTests 注入假服务，打交道的是真实的 api.ts。
// 核对预览与确认两个请求的路径、正文与时限逐字（含带 / 不带 decision 与 rework 的两种形态），
// 以及回执的解析（output 拼起来 JSON.parse，取 delivered 与 audit；解析不出给 null）。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHubReplyReceipt, previewHubReply, sendHubReply, type HubReplyArgs } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const MSG = '20261127T120000123456Z-owner-9b48f1';

// 服务预览信封的 data：内核那一层在 data.preview 里，六项内容在 data.preview.preview 里。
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

interface Call {
  path: string;
  body: unknown;
  timeout: number | null;
}

function envelope<T>(data: T): Record<string, unknown> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 3 };
}

let calls: Call[] = [];
let previewEnvelope: Record<string, unknown> = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };

function recordingClient(): LiveClient {
  const client = {
    post<T>(path: string, body: unknown, timeoutSeconds?: number): Promise<{ status: number; body: unknown }> {
      calls.push({ path, body, timeout: timeoutSeconds ?? null });
      if (path === '/api/v1/preview') {
        return Promise.resolve({ status: 200, body: envelope(previewEnvelope) });
      }
      const output = JSON.stringify({ delivered: 'd-1', decision: true, audit: 'a-1', notes: [] }, null, 2).split('\n');
      return Promise.resolve({ status: 200, body: { ok: true, exit_code: 0, data: null, output, messages: [], command: [], elapsed_ms: 5 } });
    },
  };
  return client as unknown as LiveClient;
}

function lastCall(): Call {
  const call = calls[calls.length - 1];
  expect(call, '应发过一次请求').toBeDefined();
  return call as Call;
}

beforeEach(() => {
  calls = [];
  previewEnvelope = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };
  setLiveClientForTests(recordingClient());
});

afterEach(() => {
  setLiveClientForTests(undefined);
});

describe('previewHubReply 的 live 分支', () => {
  it('POST /api/v1/preview，正文只有 action 与 args 两个键，时限 30 秒', async () => {
    const reply = await previewHubReply({ task: 'T085', reply_to: MSG, text: '请补充验收口径' });
    const call = lastCall();
    expect(call.path).toBe('/api/v1/preview');
    expect(call.body).toEqual({
      action: 'hub.reply',
      args: { task: 'T085', reply_to: MSG, text: '请补充验收口径' },
    });
    expect(call.timeout).toBe(30);
    expect(reply.status).toBe(200);
    expect(reply.body.data?.confirmation).toBe('cf-1');
    expect(reply.body.data?.preview.task_id).toBe('T085');
    expect(reply.body.data?.preview.chars).toBe(7);
  });

  it('选了决定与返工阶段时 args 里才带 decision 与 rework', async () => {
    await previewHubReply({ task: 'T085', reply_to: MSG, text: '按第五阶段返工', decision: false, rework: '5-exec' });
    const call = lastCall();
    expect(call.path).toBe('/api/v1/preview');
    expect(call.body).toEqual({
      action: 'hub.reply',
      args: { task: 'T085', reply_to: MSG, text: '按第五阶段返工', decision: false, rework: '5-exec' },
    });
    expect(call.timeout).toBe(30);
  });

  it('data 映射不出时 data 给 null，信封其余字段原样', async () => {
    previewEnvelope = { confirmation: 'cf-1' };
    const reply = await previewHubReply({ task: 'T085', reply_to: MSG, text: 'x' });
    expect(reply.status).toBe(200);
    expect(reply.body.data).toBeNull();
    expect(reply.body.ok).toBe(true);
  });
});

describe('sendHubReply 的 live 分支', () => {
  it('POST /api/v1/hub/inbox/<信件编号>/reply，正文只有 task、text 与确认号，时限 90 秒', async () => {
    await sendHubReply({ task: 'T085', reply_to: MSG, text: '请补充验收口径' }, 'cf-1');
    const call = lastCall();
    expect(call.path).toBe('/api/v1/hub/inbox/' + encodeURIComponent(MSG) + '/reply');
    expect(call.body).toEqual({ task: 'T085', text: '请补充验收口径', confirmation: 'cf-1' });
    expect(call.timeout).toBe(90);
  });

  it('带了决定与返工阶段时正文里才有这两个键', async () => {
    await sendHubReply({ task: 'T085', reply_to: MSG, text: '按第五阶段返工', decision: true, rework: '5-exec' }, 'cf-2');
    const call = lastCall();
    expect(call.body).toEqual({
      task: 'T085',
      text: '按第五阶段返工',
      decision: true,
      rework: '5-exec',
      confirmation: 'cf-2',
    });
    expect(call.timeout).toBe(90);
  });
});

describe('parseHubReplyReceipt 回执解析', () => {
  it('多行 JSON 拼起来取出 delivered 与 audit', () => {
    const output = JSON.stringify(
      { delivered: '20261127T120000000000Z-owner-a1b2c3', decision: true, audit: 'aud-0123456789abcdef0123456789abcdef', notes: ['n'] },
      null,
      2,
    ).split('\n');
    expect(parseHubReplyReceipt(output)).toEqual({
      delivered: '20261127T120000000000Z-owner-a1b2c3',
      audit: 'aud-0123456789abcdef0123456789abcdef',
    });
  });

  it('解析不出或字段不是字符串时两项都是 null', () => {
    expect(parseHubReplyReceipt([])).toEqual({ delivered: null, audit: null });
    expect(parseHubReplyReceipt(['不是 JSON'])).toEqual({ delivered: null, audit: null });
    expect(parseHubReplyReceipt([JSON.stringify({ delivered: 1, audit: 2 })])).toEqual({ delivered: null, audit: null });
    expect(parseHubReplyReceipt([JSON.stringify({ notes: [] })])).toEqual({ delivered: null, audit: null });
  });
});

describe('桩分支（不注入假客户端）', () => {
  beforeEach(() => {
    setLiveClientForTests(undefined);
  });

  it('预览给固定的一份数据，确认号是一个 43 位的串', async () => {
    const args: HubReplyArgs = { task: 'T085', reply_to: MSG, text: '站主的口径' };
    const reply = await previewHubReply(args);
    expect(reply.status).toBe(200);
    expect(reply.body.data?.preview.from).toBe('站主');
    expect(reply.body.data?.preview.to).toBe('womovie-c8');
    expect(reply.body.data?.preview.type).toBe('回复');
    expect(reply.body.data?.preview.task_id).toBe('T085');
    expect(reply.body.data?.preview.in_reply_to).toBe(MSG);
    expect(reply.body.data?.preview.chars).toBe(5);
    expect(reply.body.data?.confirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  });

  it('确认给一份回执：delivered 与 audit 都取得到', async () => {
    const reply = await sendHubReply({ task: 'T085', reply_to: MSG, text: '站主的口径' }, 'cf-any');
    expect(reply.status).toBe(200);
    expect(reply.body.ok).toBe(true);
    expect(parseHubReplyReceipt(reply.body.output)).toEqual({
      delivered: '20261127T120000000000Z-owner-a1b2c3',
      audit: 'aud-0123456789abcdef0123456789abcdef',
    });
  });
});
