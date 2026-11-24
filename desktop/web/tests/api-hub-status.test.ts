// 七端与信箱数据层测试（合同第 13 步 / D04）：live 分支逐字打 /api/v1/hub/status（30 秒）并原样透传信封；
// 桩分支按 ?mock= 五态给样例与空样例，command 是 config hub status --json；每次返回新深拷贝。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getHubStatus } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_HUB_STATUS, HUB_STATUS_DATA } from '../src/mock/hub-status';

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
        data: HUB_STATUS_DATA,
        output: [],
        messages: [],
        command: ['config', 'hub', 'status', '--json'],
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

describe('getHubStatus 的 live 分支', () => {
  it('逐字 GET /api/v1/hub/status（不带查询、30 秒），信封原样透传', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    const env = await getHubStatus();
    expect(calls).toEqual([['/api/v1/hub/status', null, 30]]);
    expect(env.ok).toBe(true);
    expect(env.data?.schema_version).toBe('hub-status.v1');
    expect(env.command).toEqual(['config', 'hub', 'status', '--json']);
  });
});

describe('getHubStatus 的桩分支', () => {
  it('data 模式给样例：四个主任务、九个阶段、协调人 1 与站主 2', async () => {
    const env = await getHubStatus();
    expect(env.ok).toBe(true);
    expect(env.exit_code).toBe(0);
    expect(env.command).toEqual(['config', 'hub', 'status', '--json']);
    const data = env.data;
    expect(data).not.toBeNull();
    expect(data?.tasks.map((row) => row.task)).toEqual(['T072', 'T071', 'T069', 'T068']);
    expect(data?.tasks[0]?.stages).toHaveLength(9);
    expect(data?.unread['womovie-c8']).toBe(1);
    expect(data?.unread['站主']).toBe(2);
    // 深拷贝：改返回值不动夹具
    if (data) data.tasks[0]!.task = 'T999';
    expect(HUB_STATUS_DATA.tasks[0]?.task).toBe('T072');
  });

  it('empty 模式给空样例：tasks 空、八个未读全 0', async () => {
    setMock('empty');
    const env = await getHubStatus();
    expect(env.ok).toBe(true);
    expect(env.data).toEqual(EMPTY_HUB_STATUS);
    expect(env.data?.tasks).toEqual([]);
    expect(Object.values(env.data?.unread ?? {}).every((count) => count === 0)).toBe(true);
  });

  it('error 模式：ok 为假、data 为 null、messages 是内核报错原文', async () => {
    setMock('error');
    const env = await getHubStatus();
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });

  it('loading 模式：永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    const raced = await Promise.race([getHubStatus().then(() => 'done'), Promise.resolve(pending)]);
    expect(raced).toBe(pending);
  });
});
