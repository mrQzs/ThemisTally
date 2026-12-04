import { currentMock } from './scenario';
import type { Envelope, HttpReply, IntegrationPreview, JobView } from '../api';

function preview(task: string, attempt: string): IntegrationPreview {
  const sha = 'a'.repeat(40);
  return {
    schema_version: 'integration-preview.v1',
    attempt: `${task}/${attempt}`,
    run_dir: `.agent/runs/${task}/attempt-001`,
    contract: `.agent/plans/${task}.v1.md`,
    target: 'main',
    base: sha,
    head: 'b'.repeat(40),
    merge_base: sha,
    landing: 'ff',
    candidate_tree: 'c'.repeat(40),
    merged_tree: 'd'.repeat(40),
    conflicts: [],
    checks_reused: null,
    checks: [
      { id: 'gate', required: true, status: 'passed', passed: true, seconds: 12, log: `.agent/runs/${task}/attempt-001/gate.log`, reused_from: null },
      { id: 'scope', required: false, status: 'passed', passed: true, seconds: null, log: null, reused_from: '.agent/runs/older/attempt-001/scope.log' },
    ],
    modified_by_checks: [],
    unexpected_files_by_checks: [],
    ok: true,
    reasons: [],
    record: `.agent/runs/${task}/attempt-001/executor-report.md`,
  };
}

function envelope<T>(data: T | null, ok = true): Envelope<T> {
  return { ok, exit_code: ok ? 0 : 1, data, output: [], messages: data === null ? ['ERROR: 内核拒绝集成预演'] : [], command: ['integrate', '--dry-run', '--json'], elapsed_ms: 0 };
}

interface MockPreviewJob { view: JobView; queries: number; task: string; attempt: string }
const jobs = new Map<string, MockPreviewJob>();
let seq = 0;

export function mockStartIntegratePreviewJob(task: string, attempt: string): Promise<HttpReply<JobView>> {
  seq += 1;
  const now = Date.now();
  const view: JobView = {
    id: `mock-integrate-${seq}`, kind: 'integrate-preview', state: 'queued', reason: null,
    created_ms: now, started_ms: null, finished_ms: null, envelope: null,
  };
  jobs.set(view.id, { view, queries: 0, task, attempt });
  return Promise.resolve({ status: 201, body: { ...envelope(view), data: view } });
}

export function mockGetIntegratePreviewJob(id: string): Promise<HttpReply<JobView>> {
  const job = jobs.get(id);
  if (job == null) return Promise.resolve({ status: 404, body: envelope<JobView>(null, false) });
  job.queries += 1;
  if (job.view.state === 'cancelled') return Promise.resolve({ status: 200, body: { ...envelope(job.view), data: job.view } });
  const mode = currentMock();
  if (mode === 'loading') {
    job.view = { ...job.view, state: 'running', started_ms: job.view.started_ms ?? Date.now() };
  } else if (mode === 'error' || mode === 'empty') {
    const data = mode === 'error' ? null : preview('demo-task', 'attempt-001');
    const env = envelope(data, data !== null);
    job.view = { ...job.view, state: env.ok ? 'succeeded' : 'failed', reason: env.ok ? null : 'exit', finished_ms: Date.now(), envelope: env };
  } else if (job.queries >= 2) {
    const env = envelope(preview(job.task, job.attempt));
    job.view = { ...job.view, state: 'succeeded', reason: null, finished_ms: Date.now(), envelope: env };
  } else {
    job.view = { ...job.view, state: 'running', started_ms: job.view.started_ms ?? Date.now() };
  }
  return Promise.resolve({ status: 200, body: { ...envelope(job.view), data: job.view } });
}

export function mockCancelIntegratePreviewJob(id: string): Promise<HttpReply<JobView>> {
  const job = jobs.get(id);
  if (job == null) return Promise.resolve({ status: 404, body: envelope<JobView>(null, false) });
  if (job.view.state === 'succeeded' || job.view.state === 'failed' || job.view.state === 'cancelled' || job.view.state === 'timed_out') {
    return Promise.resolve({ status: 409, body: envelope<JobView>(null, false) });
  }
  job.view = { ...job.view, state: 'cancelled', finished_ms: Date.now(), envelope: null };
  return Promise.resolve({ status: 200, body: { ...envelope(job.view), data: job.view } });
}
