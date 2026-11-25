// 插件核对数据层测试（T076 第 8 步 / D01）：live 分支逐字打 /api/v1/plugins-verify（不带查询、30 秒），
// 带 id 时查询是 { id }；桩分支按 ?mock= 五态给样例与空样例，按 id 过滤，command 是 plugins verify [id] --json。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { verifyPlugins } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_PLUGINS_VERIFY, PLUGINS_VERIFY_DATA } from '../src/mock/plugins-verify';

function setMock(mode: string) {
  location.hash = `#/plugins?mock=${mode}`;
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
        data: PLUGINS_VERIFY_DATA,
        output: [],
        messages: [],
        command: ['plugins', 'verify', '--json'],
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

describe('verifyPlugins 的 live 分支', () => {
  it('逐字 GET /api/v1/plugins-verify（不带查询、30 秒），信封原样透传', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    const env = await verifyPlugins();
    expect(calls).toEqual([['/api/v1/plugins-verify', null, 30]]);
    expect(env.ok).toBe(true);
    expect(env.data?.plugins.map((row) => row.id)).toEqual(['decisions', 'code-change', 'docs-checks']);
    expect(env.command).toEqual(['plugins', 'verify', '--json']);
  });

  it('带 id 时查询是 { id }，时限仍是 30 秒', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    await verifyPlugins('docs-checks');
    expect(calls).toEqual([['/api/v1/plugins-verify', { id: 'docs-checks' }, 30]]);
  });
});

describe('verifyPlugins 的桩分支', () => {
  it('data 模式给样例：三行、docs-checks 漂移且资源不一致', async () => {
    const env = await verifyPlugins();
    expect(env.ok).toBe(true);
    expect(env.exit_code).toBe(0);
    expect(env.command).toEqual(['plugins', 'verify', '--json']);
    const data = env.data;
    expect(data).not.toBeNull();
    expect(data?.plugins_root_link).toBe(false);
    expect(data?.plugins.map((row) => row.id)).toEqual(['decisions', 'code-change', 'docs-checks']);
    expect(data?.plugins[0]).toEqual({ id: 'decisions', lock: '一致', resource: '一致', problems: [] });
    expect(data?.plugins[2]?.lock).toBe('漂移');
    expect(data?.plugins[2]?.resource).toBe('不一致');
    expect(data?.plugins[2]?.problems).toEqual(['lock.json：锁与内容不一致']);
    // 深拷贝：改返回值不动夹具
    if (data) data.plugins[0]!.id = 'other';
    expect(PLUGINS_VERIFY_DATA.plugins[0]?.id).toBe('decisions');
  });

  it('带 id 且 id 在表里：只给那一行，命令带上 id', async () => {
    const env = await verifyPlugins('docs-checks');
    expect(env.command).toEqual(['plugins', 'verify', 'docs-checks', '--json']);
    expect(env.data?.plugins.map((row) => row.id)).toEqual(['docs-checks']);
  });

  it('带 id 但不在表里：报缺信封，data 为 null', async () => {
    const env = await verifyPlugins('ghost-plugin');
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.command).toEqual(['plugins', 'verify', 'ghost-plugin', '--json']);
    expect(env.messages.length).toBeGreaterThan(0);
  });

  it('empty 模式给空样例：plugins 是空数组', async () => {
    setMock('empty');
    const env = await verifyPlugins();
    expect(env.ok).toBe(true);
    expect(env.data).toEqual(EMPTY_PLUGINS_VERIFY);
    expect(env.data?.plugins).toEqual([]);
  });

  it('error 模式：ok 为假、data 为 null、messages 是内核报错原文', async () => {
    setMock('error');
    const env = await verifyPlugins();
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });

  it('loading 模式：永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    const raced = await Promise.race([verifyPlugins().then(() => 'done'), Promise.resolve(pending)]);
    expect(raced).toBe(pending);
  });
});
