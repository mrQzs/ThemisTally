// 停止主任务的演示数据（本片）：不用计时器，按 ./writes 的 ?write= 情景演示状态变了、正在办与成功三种结果。
import type { HubStopArgs, HubStopPreviewData, HttpReply } from '../api';
import { writeScenario } from './writes';

// 43 位 base64url 固定串，照 mock/hub-reply.ts 的确认号形状。
const CONFIRMATION = 'cf-hub-stop-0123456789abcdefghijklmnopqrstu';

export function mockHubStopPreview(args: HubStopArgs): Promise<HttpReply<HubStopPreviewData>> {
  const data: HubStopPreviewData = {
    preview: {
      from: '站主',
      to: 'womovie-c8',
      task_id: args.task,
      type: '停止',
      chars: [...args.text.trim()].length,
      sha256_12: '0a1b2c3d4e5f',
    },
    confirmation: CONFIRMATION,
  };
  return Promise.resolve({
    status: 200,
    body: { ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 0 },
  });
}

export function mockHubStopSend(args: HubStopArgs, confirmation: string): Promise<HttpReply<null>> {
  if (writeScenario() === 'stale') {
    return Promise.resolve({
      status: 409,
      body: {
        ok: false,
        exit_code: 4,
        data: null,
        output: [],
        messages: ['ERROR: 主任务 ' + args.task + ' 的状态在预览之后变了：什么也没写，重新预览'],
        command: [],
        elapsed_ms: 12,
      },
    });
  }
  if (writeScenario() === 'exit3') {
    return Promise.resolve({
      status: 409,
      body: {
        ok: false,
        exit_code: 3,
        data: null,
        output: [],
        messages: ['ERROR: ' + args.task + ' 的执行端正在办：等它交付再追加'],
        command: [],
        elapsed_ms: 12,
      },
    });
  }
  const output = JSON.stringify({ delivered: '20261128T120000000000Z-owner-a1b2c3', audit: 'aud-0123456789abcdef0123456789abcdef', notes: [] }, null, 2).split('\n');
  return Promise.resolve({
    status: 200,
    body: { ok: true, exit_code: 0, data: null, output, messages: [], command: [], elapsed_ms: 20 },
  });
}
