import type { HubSweepPreview, HubSweepPreviewData, HttpReply } from '../api';
import { writeScenario } from './writes';

const CONFIRMATION = 'cf-hub-sweep-0123456789abcdefghijklmnopqrst';
const PENDING_NOTE = '已有一份站主回归待跑（末端 111111111111）：supervisor 会起它，不用再标（这时确认会被拒绝）';
const RUNNING_NOTE = '站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起（这时确认会被拒绝）';

function success(output: string[]): HttpReply<null> {
  return { status: 200, body: { ok: true, exit_code: 0, data: null, output, messages: [], command: [], elapsed_ms: 20 } };
}

function failure<T>(status: number, exitCode: number | null, message: string): HttpReply<T> {
  return { status, body: { ok: false, exit_code: exitCode, data: null, output: [], messages: [message], command: [], elapsed_ms: 12 } };
}

export function mockPreviewHubSweep(): Promise<HttpReply<HubSweepPreviewData>> {
  const scenario = writeScenario();
  if (scenario === 'preview-fail') {
    return Promise.resolve(failure(200, 2, 'ERROR: 预览不合格'));
  }
  if (scenario === 'busy') {
    return Promise.resolve(failure(503, null, 'ERROR: 服务繁忙，请稍后重试'));
  }
  const preview: HubSweepPreview = {
    head: '1111111111111111111111111111111111111111',
    last: {
      head: '2222222222222222222222222222222222222222',
      at: '2026-12-05T02:00:00Z',
      exit: 0,
      passed: true,
      flaky: [],
      gates: 102,
    },
    running: scenario === 'hub-running',
    pending: scenario === 'preview-busy',
  };
  const notes = scenario === 'hub-running' ? [RUNNING_NOTE] : scenario === 'preview-busy' ? [PENDING_NOTE] : [];
  const data: HubSweepPreviewData = { preview, notes, confirmation: CONFIRMATION };
  return Promise.resolve({ status: 200, body: { ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 1 } });
}

export function mockSendHubSweep(_confirmation: string): Promise<HttpReply<null>> {
  const scenario = writeScenario();
  if (scenario === 'exit3') {
    return Promise.resolve(failure(409, 3, 'ERROR: 站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起'));
  }
  if (scenario === 'stale') {
    return Promise.resolve(failure(409, 4, 'ERROR: 站主回归的标记、末端或在跑的回归 在预览之后变了：什么也没写，重新预览'));
  }
  if (scenario === 'expired') {
    return Promise.resolve(failure(409, null, 'ERROR: 确认号无效、已过期或已用过：请重新预览'));
  }
  return Promise.resolve(success(JSON.stringify({
    pending: '1111111111111111111111111111111111111111',
    since: '2026-12-05T02:00:00Z',
    audit: 'aud-0123456789abcdef0123456789abcdef',
    notes: [],
  }, null, 2).split('\n')));
}
