import type { Envelope, HttpReply, JobView, SmokeParams, SmokePreview } from '../api';

function command(params: SmokeParams): string[] {
  return ['smoke', `--provider=${params.provider}`, `--model=${params.model}`, `--thinking=${params.thinking}`, `--timeout=${params.timeout}`, '--json'];
}
function envelope<T>(data: T, argv: string[]): Envelope<T> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command: argv, elapsed_ms: 0 };
}
function result(params: SmokeParams): Record<string, unknown> {
  return {
    schema_version: 'smoke.v1', dry_run: false, provider: params.provider, model: params.model,
    thinking: params.thinking, timeout: params.timeout, pi_version: '0.0.0-mock', ok: true,
    exit_code: 0, wall_seconds: 1, cost_usd: 0.01, prompt_tokens: 10, cache_read_tokens: 0,
    output_tokens: 5, workspace: null,
    steps: ['no_tools', 'tools'].map((name) => ({ name, ok: true, wall_seconds: 0.5, exit_code: 0, timed_out: false, reasons: [], cost_usd: 0.005, prompt_tokens: 5, cache_read_tokens: 0, output_tokens: 2 })),
  };
}

export function mockPreviewSmoke(params: SmokeParams): Promise<HttpReply<SmokePreview>> {
  const data: SmokePreview = {
    schema_version: 'smoke.v1', dry_run: true, provider: params.provider, model: params.model,
    thinking: params.thinking, timeout: params.timeout, steps: ['no_tools', 'tools'],
    credential_env: [], max_seconds: params.timeout * 2, notice: `会联网、会花钱，最长 ${params.timeout * 2} 秒`,
  };
  return Promise.resolve({ status: 200, body: envelope(data, command(params)) });
}

export function mockStartSmokeJob(params: SmokeParams): Promise<HttpReply<JobView>> {
  const now = Date.now();
  const view: JobView = {
    id: 'mock-smoke-job', kind: 'smoke', state: 'succeeded', reason: null,
    created_ms: now, started_ms: now, finished_ms: now + 1000,
    envelope: envelope(result(params), command(params)),
  };
  return Promise.resolve({ status: 201, body: envelope(view, command(params)) });
}
