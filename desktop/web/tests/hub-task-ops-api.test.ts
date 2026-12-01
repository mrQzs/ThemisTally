// 停止主任务数据层：经 setLiveClientForTests 注入假客户端，核对真实 api.ts 的路径、正文、时限与映射。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHubReplyReceipt, previewHubStop, sendHubStop } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const PREVIEW_ROW = {
  from: '站主',
  to: 'womovie-c8',
  task_id: 'T072',
  type: '停止',
  chars: 4,
  sha256_12: '0a1b2c3d4e5f',
};

interface Call {
  path: string;
  body: unknown;
  timeout: number | null;
}

let calls: Call[] = [];
let previewData: Record<string, unknown> = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };

function client(): LiveClient {
  return {
    post<T>(path: string, body: unknown, timeoutSeconds?: number): Promise<{ status: number; body: unknown }> {
      calls.push({ path, body, timeout: timeoutSeconds ?? null });
      if (path === '/api/v1/preview') {
        return Promise.resolve({
          status: 200,
          body: { ok: true, exit_code: 0, data: previewData, output: [], messages: [], command: [], elapsed_ms: 1 },
        });
      }
      return Promise.resolve({
        status: 200,
        body: {
          ok: true,
          exit_code: 0,
          data: null,
          output: JSON.stringify({ delivered: 'd-1', audit: 'a-1', notes: [] }, null, 2).split('\n'),
          messages: [],
          command: [],
          elapsed_ms: 1,
        },
      });
    },
  } as unknown as LiveClient;
}

function lastCall(): Call {
  const call = calls[calls.length - 1];
  expect(call).toBeDefined();
  return call!;
}

beforeEach(() => {
  calls = [];
  previewData = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-1' };
  setLiveClientForTests(client());
});

afterEach(() => setLiveClientForTests(undefined));

describe('previewHubStop', () => {
  it('POST /api/v1/preview，正文只有 action 与 args，时限 30 秒', async () => {
    const reply = await previewHubStop({ task: 'T072', text: '请停止' });
    expect(lastCall().path).toBe('/api/v1/preview');
    expect(lastCall().body).toEqual({ action: 'hub.stop', args: { task: 'T072', text: '请停止' } });
    expect(lastCall().timeout).toBe(30);
    expect(reply.body.data).toEqual({ preview: PREVIEW_ROW, confirmation: 'cf-1' });
    expect(Object.keys(reply.body.data!.preview)).toEqual(['from', 'to', 'task_id', 'type', 'chars', 'sha256_12']);
  });

  it('data 缺 preview 或 confirmation 时映射成 null，其余字段保留', async () => {
    previewData = { confirmation: 'cf-1' };
    const missingPreview = await previewHubStop({ task: 'T072', text: 'x' });
    expect(missingPreview.status).toBe(200);
    expect(missingPreview.body.ok).toBe(true);
    expect(missingPreview.body.data).toBeNull();
    previewData = { preview: { preview: PREVIEW_ROW } };
    const missingConfirmation = await previewHubStop({ task: 'T072', text: 'x' });
    expect(missingConfirmation.body.data).toBeNull();
  });
});

describe('sendHubStop', () => {
  it('POST /api/v1/hub/tasks/T072/stop，正文只有 task、text、confirmation，时限 90 秒', async () => {
    const reply = await sendHubStop({ task: 'T072', text: '请停止' }, 'cf-1');
    expect(lastCall().path).toBe('/api/v1/hub/tasks/T072/stop');
    expect(lastCall().body).toEqual({ task: 'T072', text: '请停止', confirmation: 'cf-1' });
    expect(lastCall().timeout).toBe(90);
    expect(parseHubReplyReceipt(reply.body.output)).toEqual({ delivered: 'd-1', audit: 'a-1' });
  });

  it('路径里的任务号经过 encodeURIComponent', async () => {
    await sendHubStop({ task: 'T 072/阶段', text: 'x' }, 'cf-2');
    expect(lastCall().path).toBe('/api/v1/hub/tasks/' + encodeURIComponent('T 072/阶段') + '/stop');
    expect(lastCall().body).toEqual({ task: 'T 072/阶段', text: 'x', confirmation: 'cf-2' });
  });
});

describe('夹具分支', () => {
  beforeEach(() => setLiveClientForTests(undefined));

  it('预览给固定数据与 43 位确认号', async () => {
    const reply = await previewHubStop({ task: 'T072', text: '  请停止  ' });
    expect(reply.body.data?.preview).toEqual({ ...PREVIEW_ROW, chars: 3 });
    expect(reply.body.data?.confirmation).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  });

  it('stale 回 409、exit_code 4 与内核原文', async () => {
    location.hash = '#/overview?write=stale';
    const reply = await sendHubStop({ task: 'T072', text: '请停止' }, 'cf-1');
    expect(reply.status).toBe(409);
    expect(reply.body.exit_code).toBe(4);
    expect(reply.body.messages).toEqual(['ERROR: 主任务 T072 的状态在预览之后变了：什么也没写，重新预览']);
  });

  it('exit3 回 409、exit_code 3 与正在办原文', async () => {
    location.hash = '#/overview?write=exit3';
    const reply = await sendHubStop({ task: 'T072', text: '请停止' }, 'cf-1');
    expect(reply.status).toBe(409);
    expect(reply.body.exit_code).toBe(3);
    expect(reply.body.messages).toEqual(['ERROR: T072 的执行端正在办：等它交付再追加']);
  });

  it('成功回执可解析出 delivered 与 audit', async () => {
    location.hash = '#/overview?write=ok';
    const reply = await sendHubStop({ task: 'T072', text: '请停止' }, 'cf-1');
    expect(reply.status).toBe(200);
    expect(parseHubReplyReceipt(reply.body.output)).toEqual({
      delivered: '20261128T120000000000Z-owner-a1b2c3',
      audit: 'aud-0123456789abcdef0123456789abcdef',
    });
  });
});
