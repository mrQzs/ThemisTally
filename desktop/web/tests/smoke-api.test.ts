import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import * as api from '../src/api';
import { mockPreviewSmoke, mockStartSmokeJob } from '../src/mock/smoke';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { resetJobStoreForTests, startSmokeJob, useSmokeJob } from '../src/jobs/jobStore';

const params = { provider: 'demo-provider', model: 'demo-model', thinking: 'high', timeout: 300 };
const empty: api.Envelope<unknown> = { ok: true, exit_code: 0, data: null, output: [], messages: [], command: [], elapsed_ms: 0 };
const job = (state: api.JobState): api.JobView => ({ id: 'smoke-1', kind: 'smoke', state, reason: null, created_ms: 1, started_ms: 2, finished_ms: state === 'succeeded' ? 3 : null, envelope: state === 'succeeded' ? { ...empty, data: { steps: [] } } : null });
let posts: { path: string; body: unknown; timeout: number | undefined }[] = [];
let raws: { path: string; body: unknown; timeout: number | undefined }[] = [];
let nextRaw: { status: number; body: unknown } = { status: 201, body: job('queued') };
let queries: api.JobState[] = [];
const client: LiveClient = {
  get: async <T>() => empty as api.Envelope<T>,
  post: async <T>(path: string, body: unknown, timeoutSeconds?: number) => {
    posts.push({ path, body, timeout: timeoutSeconds });
    return { status: 200, body: { ...empty, data: { schema_version: 'smoke.v1', dry_run: true, ...params, steps: ['no_tools', 'tools'], credential_env: [], max_seconds: 600, notice: '会联网、会花钱，最长 600 秒' } } as api.Envelope<T> };
  },
  getRaw: async <T>(path: string, _query?: Record<string, string | undefined>, timeoutSeconds?: number) => {
    raws.push({ path, body: undefined, timeout: timeoutSeconds });
    const state = queries.shift() ?? 'succeeded';
    return { status: 200, body: job(state) as T };
  },
  postRaw: async <T>(path: string, body: unknown, timeoutSeconds?: number) => {
    raws.push({ path, body, timeout: timeoutSeconds });
    return { status: nextRaw.status, body: nextRaw.body as T };
  },
};

beforeEach(() => {
  posts = []; raws = []; queries = []; nextRaw = { status: 201, body: job('queued') };
  window.location.hash = '';
  setLiveClientForTests(client);
});
afterEach(() => {
  cleanup(); resetJobStoreForTests(); setLiveClientForTests(undefined); vi.useRealTimers(); window.location.hash = '';
});

describe('冒烟 API 与状态槽', () => {
  it('真实分支：路径、四键正文、30/15 秒时限，201 包作业', async () => {
    const preview = await api.previewSmoke(params);
    expect(posts).toEqual([{ path: '/api/v1/smoke/preview', body: params, timeout: 30 }]);
    expect(Object.keys(posts[0].body as object)).toEqual(['provider', 'model', 'thinking', 'timeout']);
    expect(preview.body.data?.notice).toContain('会联网、会花钱');
    const started = await api.startSmokeJob(params);
    expect(raws[0]).toEqual({ path: '/api/v1/smoke/jobs', body: params, timeout: 15 });
    expect(started.status).toBe(201);
    expect(started.body.data).toEqual(job('queued'));
  });

  it('409 错误原文透传', async () => {
    const error = { ...empty, ok: false, messages: ['ERROR: 已经有一个冒烟在跑'] };
    nextRaw = { status: 409, body: error };
    const reply = await api.startSmokeJob(params);
    expect(reply.status).toBe(409);
    expect(reply.body.messages).toEqual(error.messages);
  });

  it('桩分支返回完整预览与八键作业', async () => {
    setLiveClientForTests(undefined);
    const preview = await api.previewSmoke(params);
    expect(Object.keys(preview.body.data as object)).toEqual(['schema_version', 'dry_run', 'provider', 'model', 'thinking', 'timeout', 'steps', 'credential_env', 'max_seconds', 'notice']);
    expect(preview.body.data).toEqual((await mockPreviewSmoke(params)).body.data);
    const started = await api.startSmokeJob(params);
    expect(Object.keys(started.body.data as object).sort()).toEqual(['created_ms', 'envelope', 'finished_ms', 'id', 'kind', 'reason', 'started_ms', 'state']);
    expect(started.body.data?.state).toBe('succeeded');
    const expected = (await mockStartSmokeJob(params)).body.data;
    expect(started.body.data).toMatchObject({ id: expected?.id, kind: 'smoke', state: 'succeeded', reason: null, envelope: expected?.envelope });
  });

  it('状态槽：建成、轮询到终态、取消、复位', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100000);
    let latest: ReturnType<typeof useSmokeJob> | null = null;
    function Probe() { latest = useSmokeJob(); return null; }
    render(createElement(Probe));
    await act(async () => { await startSmokeJob(params); });
    expect(latest).toMatchObject({ creating: false, elapsedSeconds: 0, createError: null });
    expect(latest?.job?.state).toBe('queued');
    queries = ['running', 'succeeded'];
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(raws.some((call) => call.path === '/api/v1/jobs/smoke-1')).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(latest?.job?.state).toBe('succeeded');
    expect(latest?.elapsedSeconds).toBe(1);

    queries = ['running'];
    await act(async () => { await startSmokeJob(params); });
    await act(async () => { latest?.cancel(); await Promise.resolve(); });
    expect(raws.some((call) => call.path === '/api/v1/jobs/smoke-1/cancel' && call.timeout === 30)).toBe(true);
    cleanup();
    resetJobStoreForTests();
    expect(vi.getTimerCount()).toBe(0);
    function Again() { latest = useSmokeJob(); return null; }
    render(createElement(Again));
    expect(latest).toMatchObject({ job: null, creating: false, createError: null, elapsedSeconds: 0 });
  });
});
