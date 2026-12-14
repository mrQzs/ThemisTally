// 决策端只读卡：夹具模式与真实模式都测真实读函数；假客户端只承接 GET。
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { getConfig, type ConfigData, type Envelope } from '../src/api';
import { CONFIG_MOCK } from '../src/mock/config';
import { DecisionsCard } from '../src/pages/readonly1/roles-DecisionsCard';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

interface Call { path: string; query: unknown; timeout: number | undefined; }
interface Deferred<T> { promise: Promise<T>; resolve: (value: T) => void; }
function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}
const calls: Call[] = [];
const waiting = new Map<string, Deferred<Envelope<any>>>();
const client: LiveClient = {
  get<T>(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<Envelope<T>> {
    calls.push({ path, query, timeout: timeoutSeconds });
    const slot = defer<Envelope<any>>();
    waiting.set(path, slot);
    return slot.promise as Promise<Envelope<T>>;
  },
  post: () => Promise.reject(new Error('只读卡不许写')),
  getRaw: () => Promise.reject(new Error('只读卡不许读原始路由')),
  postRaw: () => Promise.reject(new Error('只读卡不许写')),
};

const ok = <T,>(data: T): Envelope<T> => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: [], elapsed_ms: 0 });
const fail = (exitCode: number | null, messages: string[] = []): Envelope<never> => ({ ok: false, exit_code: exitCode, data: null, output: [], messages, command: [], elapsed_ms: 0 });
const FULL: ConfigData = {
  decisions: {
    mode: 'off', configured_mode: 'on', reason: 'marker', marker_present: true,
    model: 'jev-1.13.0', base_url: 'https://api.typesafe.ai:8443/v1?x=1#f',
    points: ['report-screen', 'mutation-equivalence', 'run-health'], env_var_name: 'TYPESAFE_API_KEY', battery_lock: 'ok',
  },
  keys: [{ key: 'decisions', value: { timeout_seconds: 4, budget_seconds: 20 } }],
};
const READY: ConfigData = { ...FULL, decisions: { ...FULL.decisions, reason: 'configured' } };
const secretRows = (name: string, source: string, usedBy: unknown[] = [{ kind: 'decisions' }]) => ({
  secrets: [{ name, source, used_by: usedBy }],
});
const text = (el: Element | null | undefined) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const rows = (root: Element) => Array.from(root.querySelectorAll('dt')).map((dt) => ({ label: text(dt), value: text(dt.nextElementSibling) }));
const valueOf = (root: Element, label: string) => rows(root).find((row) => row.label === label)?.value;
async function settle() {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function answer(path: string, value: Envelope<any>) {
  await act(async () => { waiting.get(path)!.resolve(value); });
  await settle();
}
function fresh() {
  cleanup();
  calls.length = 0;
  waiting.clear();
  window.location.hash = '';
}

beforeEach(() => {
  window.location.hash = '';
  setLiveClientForTests(client);
});
afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  window.location.hash = '';
});

describe('决策端（JEV）只读卡', () => {
  it('真实模式并行读 config 与 secrets，路径与时限正确；凭据慢不阻塞配置行', async () => {
    const { container } = render(<DecisionsCard />);
    expect(calls.map((call) => call.path).sort()).toEqual(['/api/v1/config', '/api/v1/secrets']);
    expect(calls.find((call) => call.path === '/api/v1/config')).toEqual({ path: '/api/v1/config', query: undefined, timeout: 30 });
    expect(calls.find((call) => call.path === '/api/v1/secrets')).toEqual({ path: '/api/v1/secrets', query: undefined, timeout: 120 });
    await answer('/api/v1/config', ok(FULL));
    expect(text(container.querySelector('h2'))).toBe('决策端（JEV）');
    expect(rows(container)).toEqual([
      { label: '模式', value: 'off · 关闭：不调用决策模型。' },
      { label: '配置的模式', value: 'on' },
      { label: '未生效的原因', value: '存在标记文件 .agent/DECISIONS_OFF，等同关闭。' },
      { label: '模型', value: 'jev-1.13.0' },
      { label: '端点', value: 'https://api.typesafe.ai:8443' },
      { label: '凭据变量', value: 'TYPESAFE_API_KEY' },
      { label: '凭据状态', value: '读取中' },
      { label: '时限', value: '4 秒' },
      { label: '预算', value: '20 秒' },
      { label: '决策点', value: 'report-screen、mutation-equivalence、run-health' },
    ]);
    await answer('/api/v1/secrets', ok(secretRows('TYPESAFE_API_KEY', 'credential_store')));
    expect(valueOf(container, '凭据状态')).toBe('已录入（系统凭据库）');
    expect(calls).toHaveLength(2);
  });

  it('三种模式说明逐字，其它值与缺失显示占位符', async () => {
    for (const [mode, want] of [
      ['off', 'off · 关闭：不调用决策模型。'],
      ['shadow', 'shadow · 影子：调用并记录，不改输出与退出码。'],
      ['on', 'on · 生效：答案进入提示位置。'],
      ['<redacted>', '—'],
    ]) {
      fresh();
      const { container } = render(<DecisionsCard />);
      await answer('/api/v1/config', ok({ decisions: { mode } }));
      expect(valueOf(container, '模式'), mode).toBe(want);
    }
  });

  it('四个阻断原因出说明行，其它原因不出', async () => {
    for (const [reason, want] of [
      ['marker', '存在标记文件 .agent/DECISIONS_OFF，等同关闭。'],
      ['plugin_disabled', '插件没启用（plugins.enabled 里没有 decisions），等同关闭。'],
      ['permission_missing', '权限里没有 network-decisions，等同关闭。'],
      ['plugin_missing', '插件目录不存在，等同关闭。'],
    ]) {
      fresh();
      const { container } = render(<DecisionsCard />);
      await answer('/api/v1/config', ok({ decisions: { reason } }));
      expect(valueOf(container, '未生效的原因')).toBe(want);
    }
    for (const reason of ['not_configured', 'configured_off', 'configured']) {
      fresh();
      const { container } = render(<DecisionsCard />);
      await answer('/api/v1/config', ok({ decisions: { reason } }));
      expect(valueOf(container, '未生效的原因')).toBeUndefined();
    }
  });

  it('凭据优先找 used_by=decisions，再按名字找；none 与找不到是未录入', async () => {
    const cases: Array<[unknown, string]> = [
      [secretRows('OTHER_KEY', 'env'), '已录入（环境变量）'],
      [secretRows('TYPESAFE_API_KEY', 'file', [{ kind: 'profile', id: 'p' }]), '已录入（0600 文件）'],
      [secretRows('TYPESAFE_API_KEY', 'none'), '未录入'],
      [{ secrets: [{ name: 'TYPESAFE_API_KEY', source: 'none', used_by: [] }] }, '未录入'],
      [{ secrets: [{ name: 'OTHER_KEY', source: 'env', used_by: [{ kind: 'profile' }] }] }, '未录入'],
    ];
    for (const [secrets, want] of cases) {
      fresh();
      const { container } = render(<DecisionsCard />);
      await answer('/api/v1/config', ok(READY));
      await answer('/api/v1/secrets', ok(secrets));
      expect(valueOf(container, '凭据状态')).toBe(want);
    }
  });

  it('凭据读失败只影响凭据状态，配置报错只显示内核原文', async () => {
    const first = render(<DecisionsCard />);
    await answer('/api/v1/config', ok(READY));
    await answer('/api/v1/secrets', fail(2, ['ERROR: 读不到凭据']));
    expect(valueOf(first.container, '凭据状态')).toBe('读不出');
    expect(valueOf(first.container, '模型')).toBe('jev-1.13.0');

    fresh();
    const error = 'decisions.model 里有疑似凭据（model）：配置里只写环境变量名，凭据的值用 config secret set 存';
    const second = render(<DecisionsCard />);
    await answer('/api/v1/config', ok({ decisions: { error, mode: 'on' }, keys: FULL.keys }));
    expect(text(second.container).replace('决策端（JEV）', '').trim()).toBe(error);
    expect(second.container.querySelector('dl')).toBeNull();
    expect(second.container.querySelectorAll('p')).toHaveLength(1);
  });

  it('配置读失败只显示一行，messages 用；连接，超时 exit_code=null 照写', async () => {
    const first = render(<DecisionsCard />);
    await answer('/api/v1/config', fail(3, ['ERROR: 配置写错了', 'WARN: 第二行']));
    expect(text(first.container.querySelector('p'))).toBe('没能读到决策端配置：命令 config show --json 返回退出码 3。ERROR: 配置写错了；WARN: 第二行');
    expect(first.container.querySelector('dl')).toBeNull();
    fresh();
    const second = render(<DecisionsCard />);
    await answer('/api/v1/config', fail(null));
    expect(text(second.container.querySelector('p'))).toBe('没能读到决策端配置：命令 config show --json 返回退出码 null。');
  });

  it('边界：缺 decisions、缺 keys、value 非对象、空 points 与坏端点不崩', async () => {
    const first = render(<DecisionsCard />);
    await answer('/api/v1/config', ok({ decisions: { mode: '<redacted>', base_url: 'not a url', points: [] }, keys: [{ key: 'decisions', value: 'bad' }] }));
    expect(valueOf(first.container, '模式')).toBe('—');
    expect(valueOf(first.container, '端点')).toBe('—');
    expect(valueOf(first.container, '决策点')).toBe('无');
    expect(valueOf(first.container, '时限')).toBe('缺省');
    expect(valueOf(first.container, '预算')).toBe('缺省');
    fresh();
    const second = render(<DecisionsCard />);
    await answer('/api/v1/config', ok({ decisions: null, keys: [{ key: 'other', value: { timeout_seconds: 9 } }] }));
    expect(valueOf(second.container, '配置的模式')).toBe('—');
    expect(valueOf(second.container, '模型')).toBe('—');
    expect(valueOf(second.container, '时限')).toBe('缺省');
  });

  it('初始只读不写、仅含「更改…」按钮、卸载后回应不写状态，StrictMode 正常', async () => {
    const out = render(<DecisionsCard />);
    await answer('/api/v1/config', ok(READY));
    await answer('/api/v1/secrets', ok(secretRows('TYPESAFE_API_KEY', 'env')));
    expect(Array.from(out.container.querySelectorAll('button')).map((b) => text(b))).toEqual(['更改…']);
    for (const selector of ['a', 'input', 'select', 'textarea', 'pre']) expect(out.container.querySelector(selector)).toBeNull();
    out.unmount();
    await answer('/api/v1/secrets', ok(secretRows('TYPESAFE_API_KEY', 'env')));
    expect(out.container.childElementCount).toBe(0);
    fresh();
    const strict = render(<StrictMode><DecisionsCard /></StrictMode>);
    await answer('/api/v1/config', ok(READY));
    expect(valueOf(strict.container, '模式')).toBe('off · 关闭：不调用决策模型。');
  });

  it('点击「更改…」通过两步确认写流程（config.decisions）更改决策端模式', async () => {
    setLiveClientForTests(null);
    const { container } = render(<DecisionsCard />);
    await settle();
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) => text(b) === '更改…') as HTMLButtonElement;
    expect(editBtn).toBeTruthy();
    fireEvent.click(editBtn);
    await settle();
    const modal = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(text(modal.querySelector('.tt-dialog__title'))).toBe('更改决策端（JEV）模式');
    const select = modal.querySelector('select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'on' } });
    const nextBtn = Array.from(modal.querySelectorAll('button')).find((b) => text(b) === '确认…') as HTMLButtonElement;
    fireEvent.click(nextBtn);
    await settle();
    const confirmDlg = document.querySelector('[role="dialog"]') as HTMLElement;
    expect(text(confirmDlg.querySelector('.tt-dialog__title'))).toContain('更改决策端（JEV）模式为 on');
    const finalConfirm = Array.from(confirmDlg.querySelectorAll('button')).find((b) => text(b) === '确认…') as HTMLButtonElement;
    fireEvent.click(finalConfirm);
    await settle();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('夹具模式用 CONFIG_MOCK；getConfig 的 empty/error 分支与 command 正确', async () => {
    setLiveClientForTests(null);
    calls.length = 0;
    const { container } = render(<DecisionsCard />);
    await settle();
    expect(valueOf(container, '模式')).toBe('shadow · 影子：调用并记录，不改输出与退出码。');
    expect(valueOf(container, '凭据状态')).toBe('未录入');
    expect(calls).toHaveLength(0);
    const env = await getConfig();
    expect(env.data).toEqual(CONFIG_MOCK);
    expect(env.command).toEqual(['config', 'show', '--json']);
    window.location.hash = '#/roles?mock=empty';
    expect((await getConfig()).data).toEqual({ decisions: null, keys: [] });
    window.location.hash = '#/roles?mock=error';
    const failed = await getConfig();
    expect(failed.ok).toBe(false);
    expect(failed.command).toEqual(['config', 'show', '--json']);
  });
});
