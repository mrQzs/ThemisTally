// 七端与信箱信件数据层测试（合同第 13 步 / D04）：live 分支逐字打 /api/v1/hub/letters/<任务号>（30 秒）并原样透传信封；
// 桩分支按 ?mock= 给样例与空样例，command 是 config hub letters --task=<任务号> --json；每次返回新深拷贝。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getHubLetters } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { EMPTY_HUB_LETTERS, HUB_LETTERS_DATA } from '../src/mock/hub-letters';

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
        data: HUB_LETTERS_DATA,
        output: [],
        messages: [],
        command: ['config', 'hub', 'letters', '--task=T072', '--json'],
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

describe('getHubLetters 的 live 分支', () => {
  it('逐字 GET /api/v1/hub/letters/<任务号>（不带查询、30 秒），信封原样透传', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    const env = await getHubLetters('T072');
    expect(calls).toEqual([['/api/v1/hub/letters/T072', null, 30]]);
    expect(env.ok).toBe(true);
    expect(env.data?.schema_version).toBe('hub-letters.v1');
    expect(env.command).toEqual(['config', 'hub', 'letters', '--task=T072', '--json']);
  });

  it('任务号经 encodeURIComponent 拼进路径', async () => {
    const { client, calls } = recordingClient();
    setLiveClientForTests(client);
    await getHubLetters('T 072/1');
    expect(calls).toEqual([['/api/v1/hub/letters/T%20072%2F1', null, 30]]);
  });
});

describe('getHubLetters 的桩分支', () => {
  it('data 模式给样例：四封信、从旧到新、未读与截断标记都在', async () => {
    const env = await getHubLetters('T072');
    expect(env.ok).toBe(true);
    expect(env.exit_code).toBe(0);
    expect(env.command).toEqual(['config', 'hub', 'letters', '--task=T072', '--json']);
    const data = env.data;
    expect(data).not.toBeNull();
    expect(data?.task).toBe('T072');
    expect(data?.letters.map((row) => row.msg_id)).toEqual(HUB_LETTERS_DATA.letters.map((row) => row.msg_id));
    expect(data?.letters.map((row) => row.type)).toEqual(['任务', '交付', '提问', '阻塞']);
    expect(data?.letters.filter((row) => row.unread).map((row) => row.msg_id)).toEqual([
      '20261123T003000123456Z-owner-abcdef',
      'letter-without-time',
    ]);
    expect(data?.letters.some((row) => row.body_truncated)).toBe(true);
    expect(data?.letters.some((row) => row.at === null)).toBe(true);
    // 深拷贝：改返回值不动夹具
    if (data) data.letters[0]!.msg_id = 'changed';
    expect(HUB_LETTERS_DATA.letters[0]?.msg_id).toBe('20261123T003000123456Z-owner-abcdef');
  });

  it('empty 模式给空样例：letters 是空数组', async () => {
    setMock('empty');
    const env = await getHubLetters('T072');
    expect(env.ok).toBe(true);
    expect(env.data).toEqual(EMPTY_HUB_LETTERS);
    expect(env.data?.letters).toEqual([]);
  });

  it('error 模式：ok 为假、data 为 null、messages 是内核报错原文', async () => {
    setMock('error');
    const env = await getHubLetters('T072');
    expect(env.ok).toBe(false);
    expect(env.data).toBeNull();
    expect(env.messages.length).toBeGreaterThan(0);
  });

  it('loading 模式：永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    const raced = await Promise.race([getHubLetters('T072').then(() => 'done'), Promise.resolve(pending)]);
    expect(raced).toBe(pending);
  });
});
