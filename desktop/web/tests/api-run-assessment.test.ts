import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRunAssessment } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_RUN_ASSESSMENT, RUN_ASSESSMENT_FIXTURE } from '../src/mock/run-assessment';

function setMock(mode: string) { location.hash = `#/tasks?mock=${mode}`; }
beforeEach(() => setMock('data'));
afterEach(() => setLiveClientForTests(undefined));

describe('getRunAssessment live', () => {
  it('路径、查询与 120 秒时限准确，信封原样透传', async () => {
    const calls: unknown[][] = [];
    const envelope = { ok: true, exit_code: 0, data: RUN_ASSESSMENT_FIXTURE, output: [], messages: [], command: [], elapsed_ms: 3 };
    const client = {
      get<T>(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<never> {
        calls.push([path, query ?? null, timeoutSeconds ?? null]);
        return Promise.resolve(envelope) as unknown as Promise<never>;
      },
    } as LiveClient;
    setLiveClientForTests(client);
    expect(await getRunAssessment('t072', 'attempt-001')).toBe(envelope);
    expect(calls).toEqual([['/api/v1/status', { assess: 't072/attempt-001' }, 120]]);
  });
});

describe('getRunAssessment 桩分支五态', () => {
  it('data 给夹具与 assess 命令，返回深拷贝', async () => {
    const env = await getRunAssessment('t072', 'attempt-001');
    expect(env.command).toEqual(['status', 't072/attempt-001', '--json', '--assess']);
    expect(env.data).toEqual(RUN_ASSESSMENT_FIXTURE);
    expect(env.data).not.toBe(RUN_ASSESSMENT_FIXTURE);
    env.data![0]!.assessment!.seconds_since_new_event = 999;
    expect(RUN_ASSESSMENT_FIXTURE[0]!.assessment!.seconds_since_new_event).toBe(37);
  });
  it('empty 给空样例', async () => {
    setMock('empty');
    expect((await getRunAssessment('t072', 'attempt-001')).data).toEqual(EMPTY_RUN_ASSESSMENT);
  });
  it('error 给错误信封', async () => {
    setMock('error');
    const env = await getRunAssessment('t072', 'attempt-001');
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });
  it('loading 永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    expect(await Promise.race([getRunAssessment('t072', 'attempt-001').then(() => 'done'), Promise.resolve(pending)])).toBe(pending);
  });
});
