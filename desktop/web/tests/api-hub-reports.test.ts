import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getHubReports } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_HUB_REPORTS, HUB_REPORTS_DATA } from '../src/mock/hub-reports';

function setMock(mode: string) { location.hash = `#/overview?mock=${mode}`; }
function recordingClient() {
  const calls: [string, unknown, unknown][] = [];
  const envelope = { ok: true, exit_code: 0, data: HUB_REPORTS_DATA, output: [], messages: [], command: [], elapsed_ms: 0 };
  const client = {
    get<T>(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<never> {
      calls.push([path, query ?? null, timeoutSeconds ?? null]);
      return Promise.resolve(envelope) as unknown as Promise<never>;
    },
  } as LiveClient;
  return { client, calls, envelope };
}
beforeEach(() => setMock('data'));
afterEach(() => setLiveClientForTests(undefined));

describe('getHubReports live', () => {
  it('路径、查询与 30 秒时限准确，信封透传', async () => {
    const { client, calls, envelope } = recordingClient();
    setLiveClientForTests(client);
    expect(await getHubReports('T072')).toBe(envelope);
    expect(calls[0]).toEqual(['/api/v1/hub/reports', { task: 'T072', stage: undefined }, 30]);
    await getHubReports('T072', 'T072-6-gate-post');
    expect(calls[1]).toEqual(['/api/v1/hub/reports', { task: 'T072', stage: 'T072-6-gate-post' }, 30]);
  });
});

describe('getHubReports 桩分支五态', () => {
  it('data 给全量、stage 命令正确且深拷贝', async () => {
    const env = await getHubReports('T072', 'T072-6-gate-post');
    expect(env.command).toEqual(['config', 'hub', 'reports', '--task=T072', '--stage=T072-6-gate-post', '--json']);
    expect(env.data).toEqual(HUB_REPORTS_DATA);
    env.data!.stages[0]!.worker = 'changed';
    expect(HUB_REPORTS_DATA.stages[0]?.worker).toBe('planner-opus');
  });
  it('empty 给空样例', async () => {
    setMock('empty');
    expect((await getHubReports('T072')).data).toEqual(EMPTY_HUB_REPORTS);
  });
  it('error 给错误信封', async () => {
    setMock('error');
    const env = await getHubReports('T072');
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });
  it('loading 永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    expect(await Promise.race([getHubReports('T072').then(() => 'done'), Promise.resolve(pending)])).toBe(pending);
  });
  it('live 模式无 liveClient 时仍给桩数据', async () => {
    setMock('live');
    expect((await getHubReports('T072')).data).toEqual(HUB_REPORTS_DATA);
  });
});
