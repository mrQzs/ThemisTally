// 跟随链（合同 B3 规则 1–10）：计时器与 read 全部由测试注入——什么时候排、排多久、还排没排都看得见。
// 覆盖首读与游标续读、空页不追加、间隔取 poll_after_ms（含夹值与缺省）、串行与只认最后一次、
// 退避序列与上限、成功清零、409 从头与上限、离开运行中补读一次、卸载即停。
import { describe, expect, it } from 'vitest';
import type { FileData, HttpReply } from '../src/api';
import { keepRecent, pollDelayMs, retryDelayMs, startFileFollow } from '../src/live/fileFollow';
import type { ViewerJsonlLine, ViewerPage } from '../src/components/evidence/viewerLines';

function envelope(data: unknown, ok = true, messages: string[] = []) {
  return { ok, exit_code: ok ? 0 : null, data, output: [], messages, command: [], elapsed_ms: 0 };
}

// 回复按未知形状造：FileData 是从夹具 JSON 推出来的联合类型，跟随页的键不在它上面。
function replyOf(body: unknown, status = 200): HttpReply<FileData> {
  return { status, body } as HttpReply<FileData>;
}

const ok = (data: unknown): HttpReply<FileData> => replyOf(envelope(data));
const fail = (status: number, messages: string[] = ['ERROR: 读不到']): HttpReply<FileData> =>
  replyOf(envelope(null, false, messages), status);
const conflict = (): HttpReply<FileData> => fail(409, ['ERROR: 游标无效或文件已变化，请从头读取']);
const line = (n: number, text: string): ViewerJsonlLine => ({ n, text });

// 跟随页：键名照服务端 data（FileData 上没有 poll_after_ms，这里按未知形状给）。
function followPage(lines: ViewerJsonlLine[], next_cursor: string | null, extra: Record<string, unknown> = {}) {
  return { path: 'events.jsonl', mode: 'jsonl', lines, next_cursor, done: false, poll_after_ms: 2000, ...extra };
}

// 不带 follow 的普通页（没有 poll_after_ms）。
function plainPage(lines: ViewerJsonlLine[], next_cursor: string | null, done: boolean) {
  return replyOf(envelope({ path: 'events.jsonl', mode: 'jsonl', lines, next_cursor, done }));
}

async function flush() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function timers() {
  const pending = new Map<number, { fn: () => void; delay: number }>();
  let seq = 0;
  return {
    pending,
    setTimer: (fn: () => void, delayMs: number): unknown => {
      seq += 1;
      pending.set(seq, { fn, delay: delayMs });
      return seq;
    },
    clearTimer: (handle: unknown) => {
      pending.delete(handle as number);
    },
    fire(): number {
      const next = pending.entries().next().value as [number, { fn: () => void; delay: number }] | undefined;
      if (next === undefined) throw new Error('没有挂起的计时器');
      pending.delete(next[0]);
      next[1].fn();
      return next[1].delay;
    },
  };
}

function harness(reply: () => unknown) {
  const reads: Array<[string | null, boolean]> = [];
  const pages: ViewerPage[] = [];
  const tails: boolean[] = [];
  const resets: number[] = [];
  const failures: Array<{ reason: string; status: number; messages: string[] }> = [];
  const t = timers();
  const follow = startFileFollow({
    read: (cursor, followFlag) => {
      reads.push([cursor, followFlag]);
      return Promise.resolve().then(reply) as Promise<HttpReply<FileData>>;
    },
    onPage: (page, info) => {
      pages.push(page);
      tails.push(info.atTail);
    },
    onReset: () => {
      resets.push(1);
    },
    onFailure: (f) => {
      failures.push(f);
    },
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
  });
  return { follow, reads, pages, tails, resets, failures, t };
}

const withLines = (pages: ViewerPage[]) => pages.filter((p) => p.mode !== 'jsonl' || p.lines.length > 0);

describe('三个纯函数', () => {
  it('pollDelayMs：缺省、NaN、≤0 与非有限值取 2000；有限正数夹到 [1000, 30000]', () => {
    for (const value of [undefined, NaN, 0, -5, Infinity]) expect(pollDelayMs(value as number)).toBe(2000);
    expect(pollDelayMs(500)).toBe(1000);
    expect(pollDelayMs(1000)).toBe(1000);
    expect(pollDelayMs(2500)).toBe(2500);
    expect(pollDelayMs(30000)).toBe(30000);
    expect(pollDelayMs(99999)).toBe(30000);
  });

  it('retryDelayMs：2、4、8、16、30 秒，之后封顶 30 秒', () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => retryDelayMs(n))).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it('keepRecent：按整页丢最旧，至少留一页', () => {
    const page = (c: string, size: number): ViewerPage => ({ mode: 'jsonl', lines: [line(1, c.repeat(size))] });
    const text = (c: string, size: number): ViewerPage => ({ mode: 'text', text: c.repeat(size) });
    expect(keepRecent([], 100)).toEqual([]);
    expect(keepRecent([page('a', 100), page('b', 100), page('c', 100)], 100).map((x) => x.lines[0].text[0])).toEqual([
      'c',
    ]);
    expect(keepRecent([page('a', 100), page('b', 100), page('c', 100)], 1e9).length).toBe(3);
    expect(keepRecent([page('x', 5000)], 100).length).toBe(1);
    expect(keepRecent([text('a', 100), text('b', 100), text('c', 100)], 100).length).toBe(1);
  });
});

describe('startFileFollow', () => {
  it('规则 1–3：挂载即读第一页（无 cursor、follow）；下一次间隔取 poll_after_ms；带句柄续读；空页不追加；拿不到游标就停（不算失败）', async () => {
    let reply = () => ok(followPage([line(1, 'l1')], 'h1', { poll_after_ms: 1500 }));
    const h = harness(() => reply());
    await flush();
    expect(h.reads).toEqual([[null, true]]);
    expect(h.pages.length).toBe(1);
    expect(h.tails).toEqual([false]);
    expect(h.t.pending.size).toBe(1);
    expect(h.t.fire()).toBe(1500);
    reply = () => ok(followPage([], 'h1'));
    await flush();
    expect(h.reads).toEqual([[null, true], ['h1', true]]);
    expect(h.t.pending.size, '空页带句柄：接着轮询').toBe(1);
    expect(withLines(h.pages).length, '空页不追加').toBe(1);
    expect(h.tails[h.tails.length - 1], '空页也算到尾（hasMore 为假）').toBe(true);
    expect(h.t.fire()).toBe(2000);
    reply = () => ok(followPage([line(2, 'l2')], null, { done: true }));
    await flush();
    expect(withLines(h.pages).length).toBe(2);
    expect(h.tails[h.tails.length - 1]).toBe(true);
    expect(h.t.pending.size, '拿不到可接续的游标：停轮询').toBe(0);
    expect(h.failures.length).toBe(0);
  });

  it('规则 3：poll_after_ms 缺省、NaN、≤0、极大值都按夹值或 2000 取', async () => {
    const cases: Array<[Record<string, unknown>, number]> = [
      [{}, 2000],
      [{ poll_after_ms: NaN }, 2000],
      [{ poll_after_ms: -1 }, 2000],
      [{ poll_after_ms: 500 }, 1000],
      [{ poll_after_ms: 99999 }, 30000],
    ];
    for (const [extra, want] of cases) {
      const h = harness(() => ok(followPage([line(1, 'l1')], 'h1', extra)));
      await flush();
      expect(h.t.fire()).toBe(want);
    }
  });

  it('规则 4：失败后按 2/4/8/16/30 秒退避、带同一个句柄重试；重试 5 次仍失败就停并报最终失败；失败的读不追加页', async () => {
    let reply = () => ok(followPage([line(1, 'l1')], 'h1'));
    const h = harness(() => reply());
    await flush();
    h.t.fire();
    reply = () => fail(503, ['ERROR: 服务忙']);
    const delays: number[] = [];
    for (let n = 0; n < 5; n += 1) {
      await flush();
      delays.push(h.t.fire());
    }
    await flush();
    expect(delays).toEqual([2000, 4000, 8000, 16000, 30000]);
    expect(h.reads.length).toBe(7);
    expect(h.reads.slice(1).every(([cursor, follow]) => cursor === 'h1' && follow === true)).toBe(true);
    expect(h.t.pending.size, '最终失败后不再排计时器').toBe(0);
    expect(h.failures.length).toBe(1);
    expect(h.failures[0].reason).toBe('read');
    expect(h.failures[0].status).toBe(503);
    expect(h.failures[0].messages).toEqual(['ERROR: 服务忙']);
    expect(h.pages.length, '失败的读不追加页').toBe(1);
  });

  it('规则 4：一次成功就清零失败计数（下一次失败又从 2 秒起）', async () => {
    let reply = () => fail(500, ['ERROR: 第一次']);
    const h = harness(() => reply());
    await flush();
    expect(h.t.fire()).toBe(2000);
    await flush();
    expect(h.t.fire()).toBe(4000);
    reply = () => ok(followPage([line(1, 'l1')], 'h1'));
    await flush();
    expect(h.t.fire()).toBe(2000);
    reply = () => fail(500, ['ERROR: 第二次']);
    await flush();
    expect(h.t.fire(), '成功之后失败计数清零').toBe(2000);
    expect(h.failures.length).toBe(0);
  });

  it('规则 4：正文不是信封、Promise 被拒、状态码 ≥400 且 ok 为假，都按失败退避', async () => {
    let reply = () => ({ status: 200, body: { hello: 1 } });
    const h = harness(() => reply());
    await flush();
    expect(h.pages.length).toBe(0);
    expect(h.t.pending.size).toBe(1);
    expect(h.t.fire()).toBe(2000);
    reply = () => {
      throw new Error('网络断了');
    };
    await flush();
    expect(h.t.fire()).toBe(4000);
    reply = () => fail(404, ['ERROR: 没有这个文件']);
    await flush();
    expect(h.t.fire()).toBe(8000);
    expect(h.pages.length).toBe(0);
    expect(h.failures.length).toBe(0);
  });

  it('规则 5：409 时丢游标、清掉已显示的页（onReset）、等 2000 毫秒从头读；最多 3 次，第 4 次按最终失败（conflict）', async () => {
    let n = 0;
    const h = harness(() => {
      n += 1;
      return n % 2 === 1 ? ok(followPage([line(1, 'l1')], 'h1')) : conflict();
    });
    await flush();
    for (let i = 0; i < 7; i += 1) {
      expect(h.t.fire()).toBe(2000);
      await flush();
    }
    expect(h.reads.map((r) => r[0])).toEqual([null, 'h1', null, 'h1', null, 'h1', null, 'h1']);
    expect(h.reads.every((r) => r[1] === true)).toBe(true);
    expect(h.resets.length).toBe(3);
    expect(h.t.pending.size).toBe(0);
    expect(h.failures.length).toBe(1);
    expect(h.failures[0].reason).toBe('conflict');
    expect(h.failures[0].status).toBe(409);
    expect(h.failures[0].messages).toEqual(['ERROR: 游标无效或文件已变化，请从头读取']);
  });

  it('规则 7：stop() 清计时器；在途的结果作废（不写状态、不排下一次）', async () => {
    const idle = harness(() => ok(followPage([line(1, 'l1')], 'h1')));
    await flush();
    expect(idle.t.pending.size).toBe(1);
    idle.follow.stop();
    expect(idle.t.pending.size).toBe(0);
    let slow = true;
    let release = (_v: unknown) => {};
    const busy = harness(() =>
      slow ? new Promise((resolve) => { release = resolve; }) : ok(followPage([line(1, 'l1')], 'h1')),
    );
    busy.follow.stop();
    expect(busy.t.pending.size).toBe(0);
    slow = false;
    release(ok(followPage([line(9, 'late')], 'h9')));
    await flush();
    expect(busy.pages.length, '停了之后在途的结果作废').toBe(0);
    expect(busy.t.pending.size).toBe(0);
  });

  it('规则 8：finish() 清计时器；有游标再读一次不带 follow 的，之后没有自动请求与计时器；之后 [继续加载] 一次一页、不带 follow', async () => {
    let reply = () => ok(followPage([line(1, 'l1')], 'h1'));
    const h = harness(() => reply());
    await flush();
    expect(h.t.pending.size).toBe(1);
    reply = () => plainPage([line(2, 'l2-末尾那行')], 'h2', false);
    h.follow.finish();
    expect(h.t.pending.size).toBe(0);
    await flush();
    expect(h.reads).toEqual([[null, true], ['h1', false]]);
    expect(h.pages.length).toBe(2);
    expect(h.tails[h.tails.length - 1]).toBe(false);
    expect(h.t.pending.size).toBe(0);
    reply = () => plainPage([line(3, 'l3')], null, true);
    h.follow.loadMore();
    await flush();
    expect(h.reads[2]).toEqual(['h2', false]);
    expect(h.pages.length).toBe(3);
    expect(h.tails[h.tails.length - 1]).toBe(true);
    h.follow.loadMore();
    await flush();
    expect(h.reads.length, '没有下一页就不读').toBe(3);
    expect(h.t.pending.size).toBe(0);
    const never = harness(() => fail(500, ['ERROR: 读不到']));
    await flush();
    never.follow.finish();
    await flush();
    expect(never.reads.length, '没有游标（从没读到过）不补读').toBe(1);
    expect(never.t.pending.size).toBe(0);
  });

  it('规则 9：活动中点 [继续加载] 等于 readNow()——没有在途就立即读下一页，有在途就忽略', async () => {
    let slow = false;
    let release = (_v: unknown) => {};
    const h = harness(() =>
      slow ? new Promise((resolve) => { release = resolve; }) : ok(followPage([line(1, 'l1')], 'h1')),
    );
    await flush();
    expect(h.reads).toEqual([[null, true]]);
    h.follow.readNow();
    await flush();
    expect(h.reads.map((r) => r[0])).toEqual([null, 'h1']);
    expect(withLines(h.pages).length).toBe(2);
    slow = true;
    h.follow.readNow();
    await flush();
    expect(h.reads.length).toBe(3);
    h.follow.readNow();
    h.follow.readNow();
    await flush();
    expect(h.reads.length, '有在途就忽略').toBe(3);
    slow = false;
    release(ok(followPage([line(2, 'l2')], null, { done: true })));
    await flush();
    expect(withLines(h.pages).length).toBe(3);
    expect(h.t.pending.size, '没有可接续的游标：不再排计时器').toBe(0);
  });

  it('规则 6：只认最后一次请求——序号不符的结果丢掉，不写状态、不排下一次', async () => {
    let releaseSecond = (_v: unknown) => {};
    let call = 0;
    const h = harness(() => {
      call += 1;
      if (call === 1) return ok(followPage([line(1, 'l1')], 'h1'));
      if (call === 2) return new Promise((resolve) => { releaseSecond = resolve; });
      return ok(followPage([line(2, 'l2')], 'h2'));
    });
    await flush();
    expect(h.reads).toEqual([[null, true]]);
    h.t.fire(); // 轮询那一次（read2）在途
    await flush();
    expect(h.reads.length).toBe(2);
    h.follow.finish(); // 作废 read2，带最后一个句柄补读 read3
    await flush();
    expect(h.reads).toEqual([[null, true], ['h1', true], ['h1', false]]);
    expect(withLines(h.pages).length).toBe(2);
    releaseSecond(ok(followPage([line(9, 'late')], 'h9')));
    await flush();
    expect(withLines(h.pages).length, '过期结果不追加页').toBe(2);
    expect(h.t.pending.size, '过期结果不排下一次').toBe(0);
  });
});
