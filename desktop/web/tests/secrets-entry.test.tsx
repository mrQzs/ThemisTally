// 录入流程与凭据视图自测（合同第二、三、六节）：流程层用假 LiveClient 直接调 runSecretEntry；
// 视图层用 setLiveClientForTests 注入假客户端、给 window.themisHost 挂假宿主，核对四种按钮形态、结果短句、重取清单与卸载停止。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { canStartSecretEntry, runSecretEntry } from '../src/pages/readonly2/secrets-entry';
import { SecretsView } from '../src/pages/readonly2/secrets-SecretsView';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { SecretsData } from '../src/api';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);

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

function installWindow(impl: (...args: unknown[]) => unknown) {
  const fn = vi.fn(impl);
  (window as unknown as { themisHost?: unknown }).themisHost = { openSecretWindow: fn };
  return fn;
}
function envelopeOf(messages: string[]): unknown {
  return { ok: false, exit_code: null, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}
function jobOf(state: string, envelope: unknown, id = 'job-1'): unknown {
  return { id, kind: 'secret_entry', state, reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope };
}
function created(job: unknown = jobOf('queued', null), url: unknown = FAKE_URL): Script {
  return { status: 201, body: { job, url } };
}
function reset(step: Scenario): void {
  scenario = step;
  calls.postRaw.length = 0;
  calls.getRaw.length = 0;
}
async function drain(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

const reload = vi.fn(async () => {});
let openFn: ReturnType<typeof installWindow> | null = null;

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

describe('runSecretEntry：建作业 → 开窗 → 轮询', () => {
  it('保存成功：建作业（{}、30 秒）→ 开窗（url、jobId）→ 1000 毫秒后第一次查询（15 秒）→ succeeded → 已保存', async () => {
    reset({
      create: created(),
      polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }],
    });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    expect(calls.postRaw).toEqual([{ path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: {}, timeout: 30 }]);
    expect(openFn?.mock.calls).toEqual([[FAKE_URL, 'job-1']]);
    expect(calls.getRaw.length).toBe(0);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls.getRaw.length, '999 毫秒时还没查').toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.getRaw.length).toBe(1);
    expect(calls.getRaw[0].path).toBe('/api/v1/jobs/job-1');
    expect(calls.getRaw[0].timeout).toBe(15);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'succeeded', message: '已保存' });
    expect(vi.getTimerCount(), '终态后没有挂着的计时器').toBe(0);
  });

  it('名字要 encodeURIComponent 后拼路径', async () => {
    reset({ create: { status: 400, body: envelopeOf(['ERROR: 名字不合法']) } });
    expect(await runSecretEntry('A B/C&D')).toEqual({ kind: 'error', message: 'ERROR: 名字不合法' });
    expect(calls.postRaw[0].path).toBe('/api/v1/secrets/A%20B%2FC%26D/entry');
  });

  it('四个终态的文案：cancelled 已取消；failed 取 messages 第一条、信封不合法 → 录入作业失败；timed_out 同理', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('cancelled', null) }] });
    const a = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await a).toEqual({ kind: 'cancelled', message: '已取消' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('failed', envelopeOf(['第一条失败原因', '第二条'])) }] });
    const b = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await b).toEqual({ kind: 'failed', message: '第一条失败原因' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('failed', null) }] });
    const c = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await c).toEqual({ kind: 'failed', message: '录入作业失败' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('timed_out', envelopeOf(['等太久了'])) }] });
    const d = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await d).toEqual({ kind: 'timed_out', message: '等太久了' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('timed_out', {}) }] });
    const e = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await e).toEqual({ kind: 'timed_out', message: '录入作业超时' });
  });
});

describe('runSecretEntry：非 201 与拿不到回应（取消息规则）', () => {
  it('400 的信封 messages 第一条；不开窗、不取消、不查询', async () => {
    reset({ create: { status: 400, body: envelopeOf(['ERROR: 名字不合法']) } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: 'ERROR: 名字不合法' });
    expect(openFn?.mock.calls.length).toBe(0);
    expect(calls.getRaw.length).toBe(0);
    expect(calls.postRaw.length).toBe(1);
  });

  it('503 信封 messages 为空 → ERROR: 服务返回 HTTP 503', async () => {
    reset({ create: { status: 503, body: envelopeOf([]) } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: 'ERROR: 服务返回 HTTP 503' });
  });

  it('504 的 {job:{envelope}} 正文 → envelope.messages 第一条（握手前结束的真实原因）', async () => {
    const job = jobOf('failed', envelopeOf(['用户没来得及确认']));
    reset({ create: { status: 504, body: { job, url: null } } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '用户没来得及确认' });
  });

  it('正文既不是信封也不是 {job} → ERROR: 服务返回 HTTP 502', async () => {
    reset({ create: { status: 502, body: 'gateway busy' } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: 'ERROR: 服务返回 HTTP 502' });
  });

  it('建作业拿不到回应 → 错误对象的 message 原文', async () => {
    reset({ create: new Error('连接断了') });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '连接断了' });
  });

  it('liveClient() 为 null → 没有可用的服务连接', async () => {
    setLiveClientForTests(undefined);
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没有可用的服务连接' });
    expect(calls.postRaw.length).toBe(0);
  });
});

describe('runSecretEntry：201 形状不合法与开窗失败', () => {
  it('201 但 url 是空串（job.id 取得到）：先取消一次（/cancel、{}、30 秒）再回「录入作业的回应不合法」；不开窗、不查询', async () => {
    reset({ create: created(jobOf('queued', null), '') });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '录入作业的回应不合法' });
    expect(openFn?.mock.calls.length).toBe(0);
    expect(calls.getRaw.length).toBe(0);
    expect(calls.postRaw).toEqual([
      { path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: {}, timeout: 30 },
      { path: '/api/v1/jobs/job-1/cancel', body: {}, timeout: 30 },
    ]);
  });

  it('201 但 job.id 取不到：不取消，直接回「录入作业的回应不合法」', async () => {
    reset({ create: created({ state: 'queued' }, FAKE_URL) });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '录入作业的回应不合法' });
    expect(calls.postRaw.length).toBe(1);
    expect(openFn?.mock.calls.length).toBe(0);
  });

  it('开窗回 busy：先取消恰好一次、作业号对、不轮询；文案「没能打开凭据窗口：已经开着另一个凭据窗口」', async () => {
    reset({ create: created(), cancel: { status: 200, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'busy' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({
      kind: 'error', message: '没能打开凭据窗口：已经开着另一个凭据窗口',
    });
    expect(openFn.mock.calls).toEqual([[FAKE_URL, 'job-1']]);
    expect(calls.getRaw.length, '开窗失败不轮询').toBe(0);
    expect(calls.postRaw.map((c) => c.path)).toEqual(['/api/v1/secrets/TEST_ENTRY_NAME/entry', '/api/v1/jobs/job-1/cancel']);
  });

  it('load-failed → 凭据窗口加载失败；bad-args → 参数不对；别的词原样；取消的结果一概不管', async () => {
    reset({ create: created(), cancel: { status: 404, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'load-failed' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没能打开凭据窗口：凭据窗口加载失败' });
    reset({ create: created(), cancel: new Error('取消也断了') });
    openFn = installWindow(async () => ({ ok: false, reason: 'bad-args' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没能打开凭据窗口：参数不对' });
    reset({ create: created(), cancel: { status: 409, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'weird' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没能打开凭据窗口：weird' });
    expect(calls.postRaw.length, '每个分支只取消一次').toBe(2);
  });
});

describe('runSecretEntry：查询失败与停止信号', () => {
  it('查询非 200：信封 messages 第一条并停，不再查', async () => {
    reset({ create: created(), polls: [{ status: 404, body: envelopeOf(['ERROR: 没有这个作业']) }] });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'error', message: 'ERROR: 没有这个作业' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls.getRaw.length, '停了就不再查').toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('查询 200 但正文不是作业对象 → 录入作业的查询回应不合法', async () => {
    reset({ create: created(), polls: [{ status: 200, body: null }] });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'error', message: '录入作业的查询回应不合法' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('查询拿不到回应 → 错误对象的 message 原文', async () => {
    reset({ create: created(), polls: [new Error('查询断了')] });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'error', message: '查询断了' });
  });

  it('停止信号：开窗后 abort → 不再发任何请求、Promise 不兑现、计时器清掉', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('running', null) }] });
    const ctrl = new AbortController();
    let settled = false;
    void runSecretEntry('TEST_ENTRY_NAME', ctrl.signal).then((v) => { settled = true; return v; });
    await drain();
    expect(calls.getRaw.length, 'abort 之前也还没到第一次查询').toBe(0);
    ctrl.abort();
    await vi.advanceTimersByTimeAsync(10000);
    expect(calls.getRaw.length, 'abort 后一次查询也不发').toBe(0);
    expect(calls.postRaw.length, 'abort 后不发取消').toBe(1);
    expect(settled, '该 Promise 不兑现').toBe(false);
    expect(vi.getTimerCount(), '计时器清掉').toBe(0);
  });

  it('一开始就 aborted：连建作业都不发，Promise 也不兑现', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    reset({});
    let settled = false;
    void runSecretEntry('TEST_ENTRY_NAME', ctrl.signal).then((v) => { settled = true; return v; });
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.postRaw.length).toBe(0);
    expect(settled).toBe(false);
  });
});

describe('canStartSecretEntry', () => {
  it('真实客户端 + 宿主函数才 true；缺一即 false', () => {
    expect(canStartSecretEntry(), '有客户端有宿主').toBe(true);
    delete (window as unknown as { themisHost?: unknown }).themisHost;
    expect(canStartSecretEntry(), '没有宿主').toBe(false);
    setLiveClientForTests(undefined);
    expect(canStartSecretEntry(), '没有客户端（夹具模式）').toBe(false);
  });
});

// ---- 视图层 ----

const DATA: SecretsData = {
  secrets: [
    { name: 'TEST_ENTRY_NAME', used_by: [{ kind: 'decisions' }], source: 'credential_store' },
    { name: 'OTHER_ENTRY_NAME', used_by: [], source: 'none' },
    { name: '（值不显示）', used_by: [{ kind: 'profile', id: 'p1' }], source: 'env' },
  ],
} as unknown as SecretsData;

function mount() {
  return render(<SecretsView data={DATA} reload={reload} />);
}
function rowOf(name: string): HTMLElement {
  const rows = Array.from(document.querySelectorAll('table[aria-label="凭据变量"] tbody tr')) as HTMLElement[];
  const hit = rows.find((r) => ((r.querySelectorAll('td')[0] as HTMLElement).textContent || '').indexOf(name) >= 0);
  expect(hit, '找不到行 ' + name).toBeTruthy();
  return hit as HTMLElement;
}
function actionOf(name: string): HTMLElement {
  return rowOf(name).querySelectorAll('td')[3] as HTMLElement;
}
function btnOf(name: string): HTMLButtonElement {
  return actionOf(name).querySelector('button') as HTMLButtonElement;
}
function resultIn(name: string): HTMLElement | null {
  const cell = actionOf(name);
  const spans = Array.from(cell.children).filter((c) => c.tagName === 'SPAN' && !c.querySelector('button')) as HTMLElement[];
  const hit = spans.filter((s) => (s.textContent || '').length > 0);
  expect(hit.length, name + ' 的结果短句至多一条').toBeLessThanOrEqual(1);
  return hit[0] || null;
}
function textOf(el: Element | null): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}
function advance(ms: number): void {
  act(() => { vi.advanceTimersByTime(ms); });
}
function tipOf(btn: HTMLElement): string {
  const wrap = btn.closest('.tt-tooltip-wrap') as HTMLElement;
  expect(wrap, '禁用入口应被 Tooltip 的包裹元素包着').not.toBeNull();
  fireEvent.mouseEnter(wrap);
  advance(400);
  const trigger = wrap.firstElementChild as HTMLElement;
  const tipId = trigger.getAttribute('aria-describedby');
  expect(tipId, '悬停 400ms 后触发元素应带 aria-describedby').toBeTruthy();
  const tip = document.getElementById(tipId as string);
  expect(tip, 'aria-describedby 指向的提示应在文档里').not.toBeNull();
  const out = textOf(tip);
  fireEvent.mouseLeave(wrap);
  return out;
}
async function settle(): Promise<void> {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function tick(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

describe('凭据视图：四种按钮形态', () => {
  it('真实模式 + 宿主有能力：普通行可点（secondary、sm、ExternalLinkIcon 14、「录入…」）；遮蔽行禁用、提示「名字是遮蔽占位，不能录入」', () => {
    mount();
    const btn = btnOf('TEST_ENTRY_NAME');
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('data-variant')).toBe('secondary');
    expect(btn.getAttribute('data-size')).toBe('sm');
    expect(btn.querySelector('svg')?.getAttribute('width')).toBe('14');
    expect(btn.querySelector('svg')?.getAttribute('height')).toBe('14');
    expect(textOf(btn)).toBe('录入…');
    const masked = btnOf('（值不显示）');
    expect(masked.disabled).toBe(true);
    expect(tipOf(masked)).toBe('名字是遮蔽占位，不能录入');
  });

  it('真实模式但没有宿主：普通行禁用、提示「当前环境没有凭据窗口能力」；遮蔽行仍是「名字是遮蔽占位，不能录入」', () => {
    delete (window as unknown as { themisHost?: unknown }).themisHost;
    mount();
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(true);
    expect(tipOf(btnOf('TEST_ENTRY_NAME'))).toBe('当前环境没有凭据窗口能力');
    expect(tipOf(btnOf('（值不显示）'))).toBe('名字是遮蔽占位，不能录入');
  });

  it('夹具模式（没有真实客户端，宿主在）：照旧禁用、缺省提示「第二阶段接入」；宿主函数一次都没被调', () => {
    setLiveClientForTests(undefined);
    mount();
    const btn = btnOf('TEST_ENTRY_NAME');
    expect(btn.disabled).toBe(true);
    expect(tipOf(btn)).toBe('第二阶段接入');
    expect(openFn?.mock.calls.length, '夹具模式一次也不调宿主').toBe(0);
  });

  it('不传 reload 照旧可用（可选属性，向后兼容）', () => {
    const out = render(<SecretsView data={DATA} />);
    expect(btnOf('TEST_ENTRY_NAME')).toBeTruthy();
    out.unmount();
  });
});

describe('凭据视图：录入进行中与结果', () => {
  it('点下去：本行 loading「录入中…」、aria-busy；别的行禁用仍是「录入…」；终态 succeeded → 本行一条「已保存」、reload 恰好一次、按钮恢复可点', async () => {
    reset({
      create: created(),
      polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }],
    });
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    const busy = btnOf('TEST_ENTRY_NAME');
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(textOf(busy)).toBe('录入中…');
    const other = btnOf('OTHER_ENTRY_NAME');
    expect(other.disabled).toBe(true);
    expect(textOf(other)).toBe('录入…');
    expect(resultIn('TEST_ENTRY_NAME'), '终态之前没有结果短句').toBeNull();
    await tick(1000);
    expect(reload.mock.calls.length, '未到终态不重取清单').toBe(0);
    await tick(1000);
    const span = resultIn('TEST_ENTRY_NAME') as HTMLElement;
    expect(textOf(span)).toBe('已保存');
    expect(span.tagName).toBe('SPAN');
    expect(span.getAttribute('class'), '结果短句不加 CSS 类').toBeNull();
    expect(span.getAttribute('role'), '结果短句不写 role').toBeNull();
    expect(span.compareDocumentPosition(btnOf('TEST_ENTRY_NAME')) & Node.DOCUMENT_POSITION_PRECEDING, '结果短句在按钮之后').toBeTruthy();
    expect(reload.mock.calls.length, '终态后重取一次清单').toBe(1);
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(false);
    expect(resultIn('OTHER_ENTRY_NAME')).toBeNull();
  });

  it('结果短句超过 40 字：代码里截断成前 40 字加「…」', async () => {
    const long = '保存失败：' + '甲'.repeat(60);
    reset({ create: created(), polls: [{ status: 200, body: jobOf('failed', envelopeOf([long])) }] });
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    await tick(1000);
    expect(textOf(resultIn('TEST_ENTRY_NAME'))).toBe(long.slice(0, 40) + '…');
  });

  it('开始新的录入时清掉旧结果；终态后只剩新一行的', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }] });
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    await tick(1000);
    expect(textOf(resultIn('TEST_ENTRY_NAME'))).toBe('已保存');
    reset({ create: created(), polls: [{ status: 200, body: jobOf('cancelled', null) }] });
    fireEvent.click(btnOf('OTHER_ENTRY_NAME'));
    await settle();
    expect(resultIn('TEST_ENTRY_NAME'), '新的录入开始时清掉旧结果').toBeNull();
    await tick(1000);
    expect(textOf(resultIn('OTHER_ENTRY_NAME'))).toBe('已取消');
    expect(resultIn('TEST_ENTRY_NAME')).toBeNull();
  });

  it('开窗回 busy：显示「没能打开凭据窗口：已经开着另一个凭据窗口」，不轮询、不重取清单', async () => {
    reset({ create: created(), cancel: { status: 200, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'busy' }));
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    expect(textOf(resultIn('TEST_ENTRY_NAME'))).toBe('没能打开凭据窗口：已经开着另一个凭据窗口');
    expect(calls.getRaw.length, '开窗失败不轮询').toBe(0);
    expect(reload.mock.calls.length, '开窗失败不重取清单').toBe(0);
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(false);
  });

  it('卸载发停止信号：卸载后轮询不再发请求，也不重取清单', async () => {
    reset({
      create: created(),
      polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }],
    });
    const out = mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    await tick(1000);
    expect(calls.getRaw.length).toBe(1);
    out.unmount();
    await tick(5000);
    expect(calls.getRaw.length, '卸载后不再查').toBe(1);
    expect(reload.mock.calls.length).toBe(0);
  });
});
