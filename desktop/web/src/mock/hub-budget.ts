// 追加主任务预算的演示数据：不用计时器，按 ./writes 的 ?write= 情景演示状态变了、正在办与成功三种结果。
import type { HubBudgetArgs, HubBudgetPreviewData, HttpReply } from '../api';
import { writeScenario } from './writes';

const CONFIRMATION = 'cf-hub-budget-0123456789abcdefghijklmnopqrst';

export function mockHubBudgetPreview(args: HubBudgetArgs): Promise<HttpReply<HubBudgetPreviewData>> {
  const data: HubBudgetPreviewData = {
    preview: {
      task_id: args.task,
      version: [3, 4],
      attempts_used: 3,
      max_attempts_total: [5, args.attempts],
      max_wall_seconds_total: [21600, 32400],
      chars: [...args.reason.trim()].length,
      sha256_12: '0a1b2c3d4e5f',
    },
    notes: [],
    confirmation: CONFIRMATION,
  };
  if (writeScenario() === 'exit3') {
    data.notes.push(args.task + ' 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）');
  }
  return Promise.resolve({
    status: 200,
    body: { ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 0 },
  });
}

export function mockHubBudgetSend(args: HubBudgetArgs, confirmation: string): Promise<HttpReply<null>> {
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
  const output = JSON.stringify({ contract: '20261201T120000000000Z-owner-a1b2c3', attempts: args.attempts, audit: 'aud-0123456789abcdef0123456789abcdef', notes: [] }, null, 2).split('\n');
  return Promise.resolve({
    status: 200,
    body: { ok: true, exit_code: 0, data: null, output, messages: [], command: [], elapsed_ms: 20 },
  });
}
