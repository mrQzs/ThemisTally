// 七端各岗位数据层测试（合同第 11 步 / D01）：live 分支逐字打 /api/v1/hub/metrics（不带查询、30 秒）并原样透传信封；
// 桩分支按 ?mock= 五态给夹具与空样例，command 是 config hub metrics --json；每次返回新深拷贝。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getHubMetrics } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_HUB_METRICS, HUB_METRICS_DATA } from '../src/mock/hub-metrics';

function setMock(mode: string) {
  location.hash = `#/overview?mock=${mode}`;
}

/** 记下 live 分支拿到的路径、查询与时限，回一份原样信封。 */
function recordingClient(): { client: LiveClient; calls: [string, unknown, unknown][] } {
  const calls: [string, unknown, unknown][] = [];
  const client: LiveClient = {
    get<T>(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<never> {
      calls.push([path, query ?? null, timeoutSeconds ?? null]);
      return Promise.resolve({
        ok: true,
        exit_code: 0,
        data: HUB_METRICS_DATA,
        output: [],
        messages: [],
        command: ['config', 'hub', 'metrics', '--json'],
        elapsed_ms: 0,
      }) as unknown as Promise<never>;
    },
  } as LiveClient;
  return { client, calls };
}

beforeEach(() => {
  setMock('data');
});

afterEach(() => {
  setLiveClientForTests(undefined);
});

describe('getHubMetrics 的 live 分支', () => {
  it('逐字 GET /api/v1/hub/metrics（不带查询、30 秒），信封原样透传', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    const env = await getHubMetrics();
    expect(calls).toEqual([['/api/v1/hub/metrics', null, 30]]);
    expect(env.ok).toBe(true);
    expect(env.data?.schema_version).toBe('hub-metrics.v1');
    expect(env.command).toEqual(['config', 'hub', 'metrics', '--json']);
  });
});

describe('getHubMetrics 的桩分支', () => {
  it('data 模式给夹具：五个工人、两个主任务与合计', async () => {
    const env = await getHubMetrics();
    expect(env.ok).toBe(true);
    expect(env.exit_code).toBe(0);
    expect(env.command).toEqual(['config', 'hub', 'metrics', '--json']);
    const data = env.data;
    expect(data).not.toBeNull();
    expect(data?.agents.map((row) => row.agent)).toEqual(['womovie-c8', 'planner-opus', 'contract-glm', 'gate-sonnet', 'helper-x']);
    expect(data?.tasks.map((row) => row.task)).toEqual(['T079', 'T080']);
    expect(data?.totals.turns).toBe(28);
    // 深拷贝：改返回值不动夹具
    if (data) data.agents[0]!.agent = 'other';
    expect(HUB_METRICS_DATA.agents[0]?.agent).toBe('womovie-c8');
  });

  it('empty 模式给空样例：agents 与 tasks 是空数组、合计回合为 0', async () => {
    setMock('empty');
    const env = await getHubMetrics();
    expect(env.ok).toBe(true);
    expect(env.data).toEqual(EMPTY_HUB_METRICS);
    expect(env.data?.agents).toEqual([]);
    expect(env.data?.tasks).toEqual([]);
    expect(env.data?.totals.turns).toBe(0);
    expect(env.data?.totals.cost_usd).toBeNull();
  });

  it('error 模式：ok 为假、data 为 null、messages 是内核报错原文', async () => {
    setMock('error');
    const env = await getHubMetrics();
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });

  it('loading 模式：永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    const raced = await Promise.race([getHubMetrics().then(() => 'done'), Promise.resolve(pending)]);
    expect(raced).toBe(pending);
  });
});
