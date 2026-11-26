// 站主收件箱数据层测试（合同第 13 步 / D04）：live 分支逐字打 /api/v1/hub/inbox（30 秒），未读那次带查询 unread=1；
// 桩分支按 ?mock= 给样例、未读样例与空样例，command 与参数一致；每次返回新深拷贝。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getHubInbox } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_HUB_INBOX, HUB_INBOX_DATA, HUB_INBOX_UNREAD } from '../src/mock/hub-inbox';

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
        data: HUB_INBOX_DATA,
        output: [],
        messages: [],
        command: ['config', 'hub', 'letters', '--to=站主', '--last=200', '--json'],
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

describe('getHubInbox 的 live 分支', () => {
  it('逐字 GET /api/v1/hub/inbox（不带查询、30 秒），信封原样透传', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    const env = await getHubInbox(false);
    expect(calls).toEqual([['/api/v1/hub/inbox', null, 30]]);
    expect(env.ok).toBe(true);
    expect(env.data?.to).toBe('站主');
    expect(env.data?.total).toBe(HUB_INBOX_DATA.total);
  });

  it('未读那次带查询 unread=1', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    await getHubInbox(true);
    expect(calls).toEqual([['/api/v1/hub/inbox', { unread: '1' }, 30]]);
  });
});

describe('getHubInbox 的桩分支', () => {
  it('data 模式给样例：四封信、两封未读、last 是 200', async () => {
    const env = await getHubInbox(false);
    expect(env.ok).toBe(true);
    expect(env.exit_code).toBe(0);
    expect(env.command).toEqual(['config', 'hub', 'letters', '--to=站主', '--last=200', '--json']);
    const data = env.data;
    expect(data).not.toBeNull();
    expect(data?.schema_version).toBe('hub-inbox.v1');
    expect(data?.to).toBe('站主');
    expect(data?.task).toBeNull();
    expect(data?.unread_only).toBe(false);
    expect(data?.last).toBe(200);
    expect(data?.total).toBe(4);
    expect(data?.unread).toBe(2);
    expect(data?.letters.map((row) => row.msg_id)).toEqual(HUB_INBOX_DATA.letters.map((row) => row.msg_id));
    expect(data?.letters.filter((row) => row.unread)).toHaveLength(2);
    // 深拷贝：改返回值不动夹具
    if (data) data.letters[0]!.msg_id = 'changed';
    expect(HUB_INBOX_DATA.letters[0]?.msg_id).toBe('20261123T003000123456Z-exec-step-0a1b2c');
  });

  it('未读那一份：unread_only 为真、letters 空、total 与 unread 都是 0，command 带 --unread', async () => {
    const env = await getHubInbox(true);
    expect(env.ok).toBe(true);
    expect(env.command).toEqual(['config', 'hub', 'letters', '--to=站主', '--last=200', '--unread', '--json']);
    const data = env.data;
    expect(data).not.toBeNull();
    expect(data?.unread_only).toBe(true);
    expect(data?.letters).toEqual([]);
    expect(data?.total).toBe(0);
    expect(data?.unread).toBe(0);
    expect(data).toEqual(HUB_INBOX_UNREAD);
  });

  it('empty 模式给空样例：letters 是空数组、total 与 unread 都是 0', async () => {
    setMock('empty');
    const env = await getHubInbox(false);
    expect(env.ok).toBe(true);
    expect(env.data).toEqual(EMPTY_HUB_INBOX);
    expect(env.data?.letters).toEqual([]);
  });

  it('error 模式：ok 为假、data 为 null、messages 是内核报错原文', async () => {
    setMock('error');
    const env = await getHubInbox(false);
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });

  it('loading 模式：永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    const raced = await Promise.race([getHubInbox(false).then(() => 'done'), Promise.resolve(pending)]);
    expect(raced).toBe(pending);
  });
});
