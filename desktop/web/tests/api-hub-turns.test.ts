import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getHubTurns } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_HUB_TURNS, HUB_TURNS_DATA, HUB_TURNS_TRUNCATED } from '../src/mock/hub-turns';

function setMock(mode: string) { location.hash = `#/overview?mock=${mode}`; }
function recordingClient() {
  const calls: [string, unknown, unknown][] = [];
  const client = {
    get<T>(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<never> {
      calls.push([path, query ?? null, timeoutSeconds ?? null]);
      return Promise.resolve({ ok: true, exit_code: 0, data: HUB_TURNS_DATA, output: [], messages: [], command: ['config', 'hub', 'turns', '--task=T072', '--json'], elapsed_ms: 0 }) as unknown as Promise<never>;
    },
  } as LiveClient;
  return { client, calls };
}
beforeEach(() => setMock('data'));
afterEach(() => setLiveClientForTests(undefined));

describe('getHubTurns live', () => {
  it('路径、查询与 30 秒时限准确，信封透传', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    const env = await getHubTurns('T072');
    expect(calls).toEqual([['/api/v1/hub/turns', { task: 'T072', last: undefined }, 30]]);
    expect(env.data).toBe(HUB_TURNS_DATA);
    expect((await getHubTurns('T072', 20)).ok).toBe(true);
    expect(calls[1]).toEqual(['/api/v1/hub/turns', { task: 'T072', last: '20' }, 30]);
  });
});

describe('getHubTurns 桩分支五态', () => {
  it('data 给全量且深拷贝', async () => {
    const env = await getHubTurns('T072');
    expect(env.command).toEqual(['config', 'hub', 'turns', '--task=T072', '--json']);
    expect(env.data).toEqual(HUB_TURNS_DATA);
    expect(env.data?.truncated).toBe(false);
    if (env.data) env.data.turns[0]!.agent = 'changed';
    expect(HUB_TURNS_DATA.turns[0]?.agent).toBe('planner-opus');
  });
  it('给了 last 给截断样例，totals 不变', async () => {
    const env = await getHubTurns('T072', 2);
    expect(env.command).toEqual(['config', 'hub', 'turns', '--task=T072', '--last=2', '--json']);
    expect(env.data).toEqual(HUB_TURNS_TRUNCATED);
    expect(env.data?.totals).toEqual(HUB_TURNS_DATA.totals);
  });
  it('empty 给空样例', async () => {
    setMock('empty');
    const env = await getHubTurns('T072');
    expect(env.data).toEqual(EMPTY_HUB_TURNS);
  });
  it('error 给错误信封', async () => {
    setMock('error');
    const env = await getHubTurns('T072');
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });
  it('loading 永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    expect(await Promise.race([getHubTurns('T072').then(() => 'done'), Promise.resolve(pending)])).toBe(pending);
  });
});
