// 「存完验证一次」的流程与视图：假 LiveClient + 假宿主，不读真凭据、不发网络请求。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { runSecretEntry, type SecretEntryOutcome } from '../src/pages/readonly2/secrets-entry';
import { SecretsView } from '../src/pages/readonly2/secrets-SecretsView';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { SecretsData } from '../src/api';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);
const NAME = 'TEST_ENTRY_NAME';
const LABEL = '下一次录入存完验证一次（会联网、会花一点钱，只对决策端的凭据有效）';
interface RawReply { status: number; body: unknown; }
type Script = RawReply | Error;
interface Scenario { create?: Script; cancel?: Script; polls?: Script[]; }
let scenario: Scenario = {};
const calls = {
  postRaw: [] as Array<{ path: string; body: unknown; timeout?: number }>,
  getRaw: [] as Array<{ path: string; query?: unknown; timeout?: number }>,
};
function take(step: Script | undefined): Promise<RawReply> {
  if (step instanceof Error) return Promise.reject(step);
  if (!step) return Promise.reject(new Error('测试脚本里没有这一步的回应'));
  return Promise.resolve(step);
}
const fakeClient = {
  get: () => Promise.reject(new Error('测试不应调用 client.get')),
  post: () => Promise.reject(new Error('测试不应调用 client.post')),
  postRaw(path: string, body: unknown, timeoutSeconds?: number): Promise<RawReply> {
    calls.postRaw.push({ path, body, timeout: timeoutSeconds });
    return take(path.indexOf('/cancel') >= 0 ? scenario.cancel : scenario.create);
  },
  getRaw(path: string, query?: unknown, timeoutSeconds?: number): Promise<RawReply> {
    calls.getRaw.push({ path, query, timeout: timeoutSeconds });
    const polls = scenario.polls ?? [];
    return take(polls.length > 0 ? polls.shift() : undefined);
  },
};
let openFn: ReturnType<typeof vi.fn> | null = null;
function installWindow(impl: (...args: unknown[]) => unknown) {
  const fn = vi.fn(impl);
  (window as unknown as { themisHost?: unknown }).themisHost = { openSecretWindow: fn };
  return fn;
}
function envelopeWith(set: unknown): Record<string, unknown> {
  return { ok: true, exit_code: 0, data: { set, check: null }, output: [], messages: [], command: [], elapsed_ms: 1 };
}
function envelopeOf(messages: string[]): Record<string, unknown> {
  return { ok: false, exit_code: null, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}
function jobOf(state: string, envelope: unknown): unknown {
  return { id: 'job-1', kind: 'secret_entry', state, reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope };
}
function created(): Script {
  return { status: 201, body: { job: jobOf('queued', null), url: FAKE_URL } };
}
function reset(step: Scenario): void {
  scenario = step;
  calls.postRaw.length = 0;
  calls.getRaw.length = 0;
}
async function drain(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}
async function tick(ms = 1000): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function settle(): Promise<void> {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function runWith(verify: boolean | undefined, state = 'succeeded', envelope: unknown = null): Promise<SecretEntryOutcome> {
  reset({ create: created(), polls: [{ status: 200, body: jobOf(state, envelope) }] });
  const pending = runSecretEntry(NAME, undefined, verify);
  await drain();
  await tick();
  return pending;
}
function twoKeys(outcome: SecretEntryOutcome): void {
  expect(Object.keys(outcome).sort()).toEqual(['kind', 'message']);
}

const DATA = {
  secrets: [
    { name: NAME, used_by: [{ kind: 'decisions' }], source: 'credential_store' },
    { name: 'OTHER_ENTRY_NAME', used_by: [], source: 'none' },
  ],
} as unknown as SecretsData;
const reload = vi.fn(async () => {});
function mount() { return render(<SecretsView data={DATA} reload={reload} />); }
function rowOf(name: string): HTMLElement {
  const rows = Array.from(document.querySelectorAll('table[aria-label="凭据变量"] tbody tr')) as HTMLElement[];
  const hit = rows.find((r) => ((r.querySelectorAll('td')[0] as HTMLElement).textContent || '').includes(name));
  expect(hit).toBeTruthy();
  return hit as HTMLElement;
}
function actionOf(name: string): HTMLElement { return rowOf(name).querySelectorAll('td')[3] as HTMLElement; }
function btnOf(name: string): HTMLButtonElement { return actionOf(name).querySelector('button') as HTMLButtonElement; }
function resultIn(name: string): HTMLElement | null {
  const spans = Array.from(actionOf(name).children).filter((c) => c.tagName === 'SPAN' && !c.querySelector('button')) as HTMLElement[];
  expect(spans.filter((s) => (s.textContent || '').length > 0).length).toBeLessThanOrEqual(1);
  return spans.find((s) => (s.textContent || '').length > 0) ?? null;
}
function verifyLineIn(name: string): HTMLElement | null {
  const divs = Array.from(actionOf(name).children).filter((c) => c.tagName === 'DIV' && !c.querySelector('button')) as HTMLElement[];
  expect(divs.filter((d) => (d.textContent || '').length > 0).length).toBeLessThanOrEqual(1);
  return divs.find((d) => (d.textContent || '').length > 0) ?? null;
}
function checkbox(): HTMLElement {
  const all = Array.from(document.querySelectorAll('[role="checkbox"]')) as HTMLElement[];
  expect(all.length).toBe(1);
  return all[0];
}
function startVerified(name = NAME): void {
  fireEvent.click(checkbox());
  expect(checkbox().getAttribute('aria-checked')).toBe('true');
  fireEvent.click(btnOf(name));
}
function textOf(el: Element | null): string { return ((el?.textContent) || '').replace(/\s+/g, ' ').trim(); }

beforeEach(() => {
  reset({});
  reload.mockClear();
  openFn = installWindow(async () => ({ ok: true }));
  setLiveClientForTests(fakeClient as unknown as LiveClient);
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  delete (window as unknown as { themisHost?: unknown }).themisHost;
  vi.useRealTimers();
});

describe('runSecretEntry 的 verify 请求与结论', () => {
  it('勾了才发 {verify:true}，不勾与 false 发 {}；带 verify 的成功才有 verifyLine', async () => {
    const passed = await runWith(true, 'succeeded', envelopeWith({ verified: true }));
    expect(calls.postRaw).toEqual([{ path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: { verify: true }, timeout: 30 }]);
    expect(openFn?.mock.calls).toEqual([[FAKE_URL, 'job-1']]);
    expect(passed).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '验证通过' });
    const plain = await runWith(undefined, 'succeeded', envelopeWith({ verified: true }));
    expect(Object.keys(calls.postRaw[0].body)).toEqual([]);
    expect(plain).toEqual({ kind: 'succeeded', message: '已保存' });
    twoKeys(plain);
    const noVerify = await runWith(false, 'succeeded', envelopeWith({ verified: true }));
    expect(calls.postRaw[0].body).toEqual({});
    twoKeys(noVerify);
  });

  it('三种结果与两种兜底逐字，说明不截断', async () => {
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: true }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '验证通过' });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: false, verify_error: 'R1' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '验证没过：R1' });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: false, verify_error: '' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '验证没过' });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: false }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '验证没过' });
    const note = '长'.repeat(120);
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: null, verify_note: note }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '没有验证：' + note });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: null }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '没有验证' });
  });

  it('data/set 不是对象按没有验证处理', async () => {
    for (const envelope of [null, { ...envelopeWith({ verified: true }), data: null }, envelopeWith(null), envelopeWith('text')]) {
      expect(await runWith(true, 'succeeded', envelope)).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: '没有验证' });
    }
  });

  it('带 verify 但失败、取消、超时或出错时 outcome 仍只有两键', async () => {
    const failed = await runWith(true, 'failed', { ...envelopeWith({ verified: true }), messages: ['失败原因'] });
    expect(failed).toEqual({ kind: 'failed', message: '失败原因' });
    twoKeys(failed);
    const cancelled = await runWith(true, 'cancelled', envelopeWith({ verified: true }));
    expect(cancelled).toEqual({ kind: 'cancelled', message: '已取消' });
    twoKeys(cancelled);
    const timedOut = await runWith(true, 'timed_out', { ...envelopeWith({ verified: true }), messages: ['超时'] });
    expect(timedOut).toEqual({ kind: 'timed_out', message: '超时' });
    twoKeys(timedOut);
    reset({ create: { status: 400, body: envelopeOf(['ERROR: 名字不合法']) } });
    const rejected = await runSecretEntry(NAME, undefined, true);
    expect(rejected).toEqual({ kind: 'error', message: 'ERROR: 名字不合法' });
    twoKeys(rejected);
    reset({ create: created(), polls: [{ status: 404, body: envelopeOf(['ERROR: 没有这个作业']) }] });
    const lostPending = runSecretEntry(NAME, undefined, true);
    await drain();
    await tick();
    const lost = await lostPending;
    expect(lost).toEqual({ kind: 'error', message: 'ERROR: 没有这个作业' });
    twoKeys(lost);
  });
});

describe('凭据视图的验证选项与结果行', () => {
  it('缺省不勾、文字逐字；表格之后说明之前，父 div 无 class、不在 section 里', () => {
    mount();
    const box = checkbox();
    expect(box.getAttribute('aria-checked')).toBe('false');
    expect(textOf(box)).toBe(LABEL);
    expect(box.getAttribute('tabindex')).toBe('0');
    const wrap = box.parentElement as HTMLElement;
    expect(wrap.tagName).toBe('DIV');
    expect(wrap.getAttribute('class')).toBeNull();
    expect(box.closest('section')).toBeNull();
    const root = document.querySelector('[data-page="secrets"]') as HTMLElement;
    const table = root.querySelector('table') as HTMLElement;
    const info = root.querySelector('.r2-note') as HTMLElement;
    expect(table.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(info.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('夹具模式与没有宿主时不渲染复选框', () => {
    setLiveClientForTests(undefined);
    const first = mount();
    expect(document.querySelectorAll('[role="checkbox"]').length).toBe(0);
    first.unmount();
    setLiveClientForTests(fakeClient as unknown as LiveClient);
    delete (window as unknown as { themisHost?: unknown }).themisHost;
    mount();
    expect(document.querySelectorAll('[role="checkbox"]').length).toBe(0);
  });

  it('勾选请求一次就复位、进行中禁用；成功后已保存之后显示验证 div，终态恢复且不勾', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: jobOf('succeeded', envelopeWith({ verified: true })) }] });
    mount();
    startVerified();
    expect(calls.postRaw[0].body).toEqual({ verify: true });
    await settle();
    const box = checkbox();
    expect(box.getAttribute('aria-checked')).toBe('false');
    expect(box.getAttribute('aria-disabled')).toBe('true');
    expect(box.getAttribute('tabindex')).toBeNull();
    fireEvent.click(box);
    expect(checkbox().getAttribute('aria-checked')).toBe('false');
    expect(calls.postRaw.length).toBe(1);
    await tick(1000);
    expect(verifyLineIn(NAME)).toBeNull();
    await tick(1000);
    const saved = resultIn(NAME) as HTMLElement;
    const line = verifyLineIn(NAME) as HTMLElement;
    expect(textOf(saved)).toBe('已保存');
    expect(saved.tagName).toBe('SPAN');
    expect(textOf(line)).toBe('验证通过');
    expect(line.tagName).toBe('DIV');
    expect(line.getAttribute('class')).toBeNull();
    expect(line.getAttribute('role')).toBeNull();
    expect(line.getAttribute('style')).toBeNull();
    expect(saved.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(checkbox().getAttribute('aria-disabled')).not.toBe('true');
    expect(checkbox().getAttribute('aria-checked')).toBe('false');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('不勾请求 {} 且成功也没有验证行；勾了但失败也不显示', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeWith({ verified: true })) }] });
    const plain = mount();
    fireEvent.click(btnOf(NAME));
    await settle();
    expect(calls.postRaw[0].body).toEqual({});
    await tick();
    expect(textOf(resultIn(NAME))).toBe('已保存');
    expect(verifyLineIn(NAME)).toBeNull();
    plain.unmount();
    reset({ create: created(), polls: [{ status: 200, body: jobOf('failed', { ...envelopeWith({ verified: true }), messages: ['失败'] }) }] });
    mount();
    startVerified();
    await settle();
    await tick();
    expect(resultIn(NAME)).not.toBeNull();
    expect(verifyLineIn(NAME)).toBeNull();
  });

  it('成功时五种文案与长说明都原样显示', async () => {
    const rows: Array<[unknown, string]> = [
      [{ verified: true }, '验证通过'],
      [{ verified: false, verify_error: 'R1' }, '验证没过：R1'],
      [{ verified: false }, '验证没过'],
      [{ verified: null, verify_note: 'N1' }, '没有验证：N1'],
      [{}, '没有验证'],
      [{ verified: null, verify_note: '长'.repeat(120) }, '没有验证：' + '长'.repeat(120)],
    ];
    for (const [set, want] of rows) {
      reset({ create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeWith(set)) }] });
      const out = mount();
      startVerified();
      await settle();
      await tick();
      expect(textOf(verifyLineIn(NAME))).toBe(want);
      out.unmount();
    }
  });

  it('勾选后不录入就卸载，重新挂载仍不勾；换一行录入发 {}', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeWith({ verified: true })) }] });
    const first = mount();
    fireEvent.click(checkbox());
    expect(checkbox().getAttribute('aria-checked')).toBe('true');
    first.unmount();
    mount();
    expect(checkbox().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(btnOf('OTHER_ENTRY_NAME'));
    await settle();
    expect(calls.postRaw[0].body).toEqual({});
    await tick();
    expect(verifyLineIn('OTHER_ENTRY_NAME')).toBeNull();
  });
});
