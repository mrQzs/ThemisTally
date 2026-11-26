// hostOpen 宿主读取点自测（B1、D01）：能力判断不调用宿主；unavailable / internal / 原样三类；
// 只转交一个实参；永不 reject。假宿主挂 window.themisHost，用例结束后删掉。
import { afterEach, describe, expect, it } from 'vitest';
import { hostHasOpenExternal, hostHasReveal, hostOpenExternal, hostReveal } from '../src/live/hostOpen';

interface FakeHost {
  openExternal?: (...args: unknown[]) => unknown;
  reveal?: (...args: unknown[]) => unknown;
}

function setHost(host: FakeHost) {
  (window as unknown as { themisHost?: FakeHost }).themisHost = host;
}

afterEach(() => {
  delete (window as unknown as { themisHost?: FakeHost }).themisHost;
});

describe('hostOpen 宿主读取点', () => {
  it('能力判断只查成员是不是函数，不调用宿主', () => {
    const calls: string[] = [];
    setHost({
      openExternal: (...args: unknown[]) => { calls.push(`openExternal:${args.length}`); return Promise.resolve({ ok: true }); },
      reveal: (...args: unknown[]) => { calls.push(`reveal:${args.length}`); return Promise.resolve({ ok: true }); },
    });
    expect(hostHasOpenExternal()).toBe(true);
    expect(hostHasReveal()).toBe(true);
    expect(calls, '只判断不调用').toEqual([]);
  });

  it('宿主缺失或成员不是函数 → 没有能力', () => {
    expect(hostHasOpenExternal(), '没有宿主').toBe(false);
    expect(hostHasReveal(), '没有宿主').toBe(false);
    setHost({ openExternal: 'x', reveal: 42 });
    expect(hostHasOpenExternal(), 'openExternal 不是函数').toBe(false);
    expect(hostHasReveal(), 'reveal 不是函数').toBe(false);
    setHost({ openExternal: () => ({ ok: true }) });
    expect(hostHasOpenExternal(), '只有 openExternal').toBe(true);
    expect(hostHasReveal(), '缺 reveal').toBe(false);
  });

  it('没有能力 → unavailable', async () => {
    await expect(hostOpenExternal('https://x')).resolves.toEqual({ ok: false, reason: 'unavailable' });
    await expect(hostReveal('runs/t/a')).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('只转交一个实参', async () => {
    let openArgs: unknown[] = [];
    let revealArgs: unknown[] = [];
    setHost({
      openExternal: (...args: unknown[]) => { openArgs = args; return Promise.resolve({ ok: true }); },
      reveal: (...args: unknown[]) => { revealArgs = args; return Promise.resolve({ ok: true }); },
    });
    await hostOpenExternal('https://example.com/a?b=1');
    await hostReveal('runs/logs-cat/attempt-002/checks/01/V01.log');
    expect(openArgs).toEqual(['https://example.com/a?b=1']);
    expect(revealArgs).toEqual(['runs/logs-cat/attempt-002/checks/01/V01.log']);
  });

  it('ok 真与 ok 假带 cancelled 原样', async () => {
    setHost({
      openExternal: () => Promise.resolve({ ok: true }),
      reveal: () => Promise.resolve({ ok: false, reason: 'cancelled' }),
    });
    await expect(hostOpenExternal('https://x')).resolves.toEqual({ ok: true });
    await expect(hostReveal('runs/t/a')).resolves.toEqual({ ok: false, reason: 'cancelled' });
  });

  it('ok 假带非空 reason（bad-url / bad-path）原样', async () => {
    setHost({
      openExternal: () => Promise.resolve({ ok: false, reason: 'bad-url' }),
      reveal: () => Promise.resolve({ ok: false, reason: 'bad-path' }),
    });
    await expect(hostOpenExternal('https://x')).resolves.toEqual({ ok: false, reason: 'bad-url' });
    await expect(hostReveal('runs/t/a')).resolves.toEqual({ ok: false, reason: 'bad-path' });
  });

  it('同步抛错 → internal，不 reject', async () => {
    setHost({
      openExternal: () => { throw new Error('boom'); },
      reveal: () => { throw new Error('boom'); },
    });
    await expect(hostOpenExternal('https://x')).resolves.toEqual({ ok: false, reason: 'internal' });
    await expect(hostReveal('runs/t/a')).resolves.toEqual({ ok: false, reason: 'internal' });
  });

  it('promise 拒绝 → internal，不 reject', async () => {
    setHost({
      openExternal: () => Promise.reject(new Error('boom')),
      reveal: () => Promise.reject(new Error('boom')),
    });
    await expect(hostOpenExternal('https://x')).resolves.toEqual({ ok: false, reason: 'internal' });
    await expect(hostReveal('runs/t/a')).resolves.toEqual({ ok: false, reason: 'internal' });
  });

  it('回值形状不对 → internal', async () => {
    const bad: unknown[] = [null, undefined, 42, 'x', {}, { ok: 'true' }, { ok: 1 },
      { ok: false }, { ok: false, reason: '' }, { ok: false, reason: 42 }, { ok: false, reason: null }];
    for (const value of bad) {
      setHost({ openExternal: () => Promise.resolve(value), reveal: () => Promise.resolve(value) });
      await expect(hostOpenExternal('https://x'), JSON.stringify(value)).resolves.toEqual({ ok: false, reason: 'internal' });
      await expect(hostReveal('runs/t/a'), JSON.stringify(value)).resolves.toEqual({ ok: false, reason: 'internal' });
    }
  });
});
