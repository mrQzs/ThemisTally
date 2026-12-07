// 追加主任务预算数据层：经真实 api.ts 与假客户端核对两条路由、正文、时限、映射、回执与三种夹具情景。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHubBudgetReceipt, previewHubBudget, sendHubBudget } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const PREVIEW_ROW = {
  task_id: 'T072',
  version: [3, 4],
  attempts_used: 3,
  max_attempts_total: [5, 8],
  max_wall_seconds_total: [21600, 32400],
  chars: 6,
  sha256_12: '0a1b2c3d4e5f',
};

interface Call {
  path: string;
  body: unknown;
  timeout: number | null;
}

let calls: Call[] = [];
let previewData: Record<string, unknown> | null = {
  preview: { preview: PREVIEW_ROW, notes: ['预览提示'] },
  confirmation: 'cf-budget-1',
};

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
          output: JSON.stringify({ contract: 'K', attempts: 8, audit: 'Y', notes: [] }, null, 2).split('\n'),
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
  location.hash = '#/overview?mock=data';
  calls = [];
  previewData = { preview: { preview: PREVIEW_ROW, notes: ['预览提示'] }, confirmation: 'cf-budget-1' };
  setLiveClientForTests(client());
});

afterEach(() => setLiveClientForTests(undefined));

describe('previewHubBudget', () => {
  it('POST /api/v1/preview，正文只有 action 与 args，时限 30 秒', async () => {
    const reply = await previewHubBudget({ task: 'T072', attempts: 8, reason: '需要更多回合' });
    expect(lastCall().path).toBe('/api/v1/preview');
    expect(lastCall().body).toEqual({
      action: 'hub.budget',
      args: { task: 'T072', attempts: 8, reason: '需要更多回合' },
    });
    expect(lastCall().timeout).toBe(30);
    expect(reply.body.data).toEqual({ preview: PREVIEW_ROW, notes: ['预览提示'], confirmation: 'cf-budget-1' });
    expect(Object.keys(reply.body.data!.preview)).toEqual([
      'task_id', 'version', 'attempts_used', 'max_attempts_total',
      'max_wall_seconds_total', 'chars', 'sha256_12',
    ]);
  });

  it('notes 缺失或不是数组时给 []', async () => {
    previewData = { preview: { preview: PREVIEW_ROW }, confirmation: 'cf-budget-1' };
    expect((await previewHubBudget({ task: 'T072', attempts: 8, reason: '理由' })).body.data?.notes).toEqual([]);
    previewData = { preview: { preview: PREVIEW_ROW, notes: '不是数组' }, confirmation: 'cf-budget-1' };
    expect((await previewHubBudget({ task: 'T072', attempts: 8, reason: '理由' })).body.data?.notes).toEqual([]);
  });

  it('缺 preview 层、确认号不是字符串或 preview 字段形状不对时 data 为 null', async () => {
    previewData = { confirmation: 'cf-budget-1' };
    expect((await previewHubBudget({ task: 'T072', attempts: 8, reason: '理由' })).body.data).toBeNull();
    previewData = { preview: { preview: PREVIEW_ROW }, confirmation: 1 };
    expect((await previewHubBudget({ task: 'T072', attempts: 8, reason: '理由' })).body.data).toBeNull();
    previewData = { preview: { preview: { ...PREVIEW_ROW, version: [3] } }, confirmation: 'cf-budget-1' };
    expect((await previewHubBudget({ task: 'T072', attempts: 8, reason: '理由' })).body.data).toBeNull();
  });
});

describe('sendHubBudget', () => {
  it('POST /api/v1/hub/tasks/T072/budget，正文四个键，时限 90 秒', async () => {
    const reply = await sendHubBudget({ task: 'T072', attempts: 8, reason: '需要更多回合' }, 'cf-budget-1');
    expect(lastCall().path).toBe('/api/v1/hub/tasks/T072/budget');
    expect(lastCall().body).toEqual({ task: 'T072', attempts: 8, reason: '需要更多回合', confirmation: 'cf-budget-1' });
    expect(lastCall().timeout).toBe(90);
    expect(parseHubBudgetReceipt(reply.body.output)).toEqual({ contract: 'K', attempts: 8, audit: 'Y', queued: false, notes: [] });
  });

  it('路径里的任务号经过 encodeURIComponent', async () => {
    await sendHubBudget({ task: 'T 072/阶段', attempts: 8, reason: '理由' }, 'cf-budget-2');
    expect(lastCall().path).toBe('/api/v1/hub/tasks/' + encodeURIComponent('T 072/阶段') + '/budget');
    expect(lastCall().body).toEqual({ task: 'T 072/阶段', attempts: 8, reason: '理由', confirmation: 'cf-budget-2' });
  });
});

describe('parseHubBudgetReceipt', () => {
  it('正常解析 contract、attempts、audit', () => {
    expect(parseHubBudgetReceipt(JSON.stringify({ contract: 'K', attempts: 8, audit: 'Y' }, null, 2).split('\n')))
      .toEqual({ contract: 'K', attempts: 8, audit: 'Y', queued: false, notes: [] });
  });

  it('解析不出时三项都是 null', () => {
    expect(parseHubBudgetReceipt(['不是 JSON'])).toEqual({ contract: null, attempts: null, audit: null, queued: false, notes: [] });
    expect(parseHubBudgetReceipt(['null'])).toEqual({ contract: null, attempts: null, audit: null, queued: false, notes: [] });
  });

  it('字段类型不对时对应项为 null', () => {
    expect(parseHubBudgetReceipt([JSON.stringify({ contract: 1, attempts: 2.5, audit: false })]))
      .toEqual({ contract: null, attempts: null, audit: null, queued: false, notes: [] });
  });
});

describe('夹具分支', () => {
  beforeEach(() => setLiveClientForTests(undefined));

  it('预览给固定数据与 notes', async () => {
    location.hash = '#/overview?write=exit3';
    const reply = await previewHubBudget({ task: 'T072', attempts: 8, reason: '  理由  ' });
    expect(reply.body.data?.preview).toEqual({ ...PREVIEW_ROW, chars: 2 });
    expect(reply.body.data?.notes).toEqual(['T072 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）']);
    expect(reply.body.data?.confirmation).toBe('cf-hub-budget-0123456789abcdefghijklmnopqrst');
  });

  it('stale 回 409、exit_code 4 与内核原文', async () => {
    location.hash = '#/overview?write=stale';
    const reply = await sendHubBudget({ task: 'T072', attempts: 8, reason: '理由' }, 'cf-budget-1');
    expect(reply.status).toBe(409);
    expect(reply.body.exit_code).toBe(4);
    expect(reply.body.messages).toEqual(['ERROR: 主任务 T072 的状态在预览之后变了：什么也没写，重新预览']);
  });

  it('exit3 回 409、exit_code 3 与正在办原文', async () => {
    location.hash = '#/overview?write=exit3';
    const reply = await sendHubBudget({ task: 'T072', attempts: 8, reason: '理由' }, 'cf-budget-1');
    expect(reply.status).toBe(409);
    expect(reply.body.exit_code).toBe(3);
    expect(reply.body.messages).toEqual(['ERROR: T072 的执行端正在办：等它交付再追加']);
  });

  it('成功回执可解析出 contract、attempts、audit', async () => {
    location.hash = '#/overview?write=ok';
    const reply = await sendHubBudget({ task: 'T072', attempts: 8, reason: '理由' }, 'cf-budget-1');
    expect(reply.status).toBe(200);
    expect(parseHubBudgetReceipt(reply.body.output)).toEqual({
      contract: '20261201T120000000000Z-owner-a1b2c3',
      attempts: 8,
      audit: 'aud-0123456789abcdef0123456789abcdef',
      queued: false,
      notes: [],
    });
  });
});
