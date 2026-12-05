import type { Envelope, HttpReply, HubRecheckPreviewData, JobView } from '../api';
import { writeScenario } from './writes';

function envelope<T>(data: T | null, ok = true, messages: string[] = []): Envelope<T> {
  return { ok, exit_code: ok ? 0 : 1, data, output: [], messages, command: [], elapsed_ms: 0 };
}

const CONFIRMATION = 'cf-hub-recheck-0123456789abcdefghijklmnopqrs';
const preview: HubRecheckPreviewData = {
  preview: {
    task_id: 'T071', attempt: 'attempt-002', stage: '5-exec', interrupted: false,
    attempt_state: 'failed', run_exit: 1,
    last_check: { check_ok: false, check_exit: 1, status: 'failed', scope_violations: 0 },
    heavy_lane: true, lane_holder: null,
  },
  notes: [],
  confirmation: CONFIRMATION,
};

export function mockPreviewHubRecheck(task: string): Promise<HttpReply<HubRecheckPreviewData>> {
  if (task === 'T072') {
    return Promise.resolve({ status: 200, body: envelope<HubRecheckPreviewData>(null, false, ['ERROR: 只有执行阶段判为失败、attempt 目录还在时，或者执行被打断、停在 assigned 时，才能重新核验']) });
  }
  return Promise.resolve({ status: 200, body: envelope({ ...preview, preview: { ...preview.preview, task_id: task } }) });
}

interface MockJob { view: JobView; queries: number }
const jobs = new Map<string, MockJob>();
let seq = 0;

export function mockStartHubRecheckJob(task: string, confirmation: string): Promise<HttpReply<JobView>> {
  void confirmation;
  const scenario = writeScenario();
  switch (scenario) {
    case 'expired': return Promise.resolve({ status: 409, body: envelope<JobView>(null, false, ['ERROR: 确认号无效、已过期或已用过：请重新预览']) });
    case 'stale': return Promise.resolve({ status: 409, body: envelope<JobView>(null, false, ['ERROR: 确认号与这次请求的参数不符：请重新预览']) });
    case 'hub-running': return Promise.resolve({ status: 409, body: envelope<JobView>(null, false, ['ERROR: 这个主任务已经有一个重新核验在跑']) });
    case 'busy': return Promise.resolve({ status: 503, body: envelope<JobView>(null, false, ['ERROR: 服务繁忙，请稍后重试']) });
  }
  seq += 1;
  const view: JobView = {
    id: `mock-hub-recheck-${seq}`, kind: 'hub-recheck', state: 'queued', reason: null,
    created_ms: Date.now(), started_ms: null, finished_ms: null, envelope: null,
  };
  jobs.set(view.id, { view, queries: 0 });
  void task;
  return Promise.resolve({ status: 201, body: envelope(view) });
}

export function mockGetHubRecheckJob(id: string): Promise<HttpReply<JobView>> {
  const job = jobs.get(id);
  if (job === undefined) return Promise.resolve({ status: 404, body: envelope<JobView>(null, false, ['ERROR: 没有这个作业']) });
  job.queries += 1;
  if (job.view.state === 'cancelled') return Promise.resolve({ status: 200, body: envelope(job.view) });
  if (job.queries < 2) {
    job.view = { ...job.view, state: 'running', started_ms: job.view.started_ms ?? Date.now() };
  } else {
    const scenario = writeScenario();
    const base = {
      task_id: 'T071', attempt: 'attempt-002', check_ok: true, status: 'passed',
      check_exit: 0, scope_violations: 0, audit: 'aud-hub-recheck-0123456789abcdef0123456789abcdef', notes: [],
    };
    let env: Envelope<unknown>;
    if (scenario === 'exit1') {
      env = envelope({ ...base, check_ok: false, check_exit: 1, status: 'failed', scope_violations: 2 }, false, []);
      env.exit_code = 1;
      job.view = { ...job.view, state: 'failed', reason: 'exit', finished_ms: Date.now(), envelope: env };
    } else if (scenario === 'exit3' || scenario === 'exit2') {
      const message = scenario === 'exit3'
        ? 'ERROR: T071 的执行端正在办：等它交付再重新核验（这时确认会被拒绝，稍后再试）'
        : 'ERROR: 这个主任务现在不能重新核验';
      env = envelope(null, false, [message]);
      env.exit_code = scenario === 'exit3' ? 3 : 2;
      job.view = { ...job.view, state: 'failed', reason: 'exit', finished_ms: Date.now(), envelope: env };
    } else if (scenario === 'timeout') {
      job.view = { ...job.view, state: 'timed_out', finished_ms: Date.now(), envelope: null };
    } else {
      job.view = { ...job.view, state: 'succeeded', finished_ms: Date.now(), envelope: envelope(base) };
    }
  }
  return Promise.resolve({ status: 200, body: envelope(job.view, job.view.state !== 'failed') });
}

export function mockCancelHubRecheckJob(id: string): Promise<HttpReply<JobView>> {
  const job = jobs.get(id);
  if (job === undefined) return Promise.resolve({ status: 404, body: envelope<JobView>(null, false, ['ERROR: 没有这个作业']) });
  if (job.view.state === 'succeeded' || job.view.state === 'failed' || job.view.state === 'cancelled' || job.view.state === 'timed_out') {
    return Promise.resolve({ status: 409, body: envelope<JobView>(null, false, ['ERROR: 作业已经结束']) });
  }
  job.view = { ...job.view, state: 'cancelled', finished_ms: Date.now(), envelope: null };
  return Promise.resolve({ status: 200, body: envelope(job.view) });
}
