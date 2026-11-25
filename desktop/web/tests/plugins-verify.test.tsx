// 插件页核对入口自测（T076 第 8 步 / D03、D04）：渲染真的插件页（经 setLiveClientForTests 注入假客户端，
// 不 mock 被测模块），断言 [核对全部] 与抽屉底栏的 [重新核对] 两枚按钮可用、跑时写「正在核对…」并禁用、
// 成功后按 data 显示结论并刷新列表、失败有失败块与 [重试]、退出 1 但有 data 照样显示、对不上的旧结果不显示、
// 空态时失败写进空态说明。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import PluginsPage from '../src/pages/PluginsPage';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { Envelope, PluginsData, PluginsVerifyData } from '../src/api';

const LIST = {
  plugins_root_link: false,
  plugins: [
    { id: 'alpha', version: '1.0.0', enabled: '启用', lock: '一致', resource: '一致', missing: [], status: 'READY', reason: '' },
    { id: 'beta', version: '1.0.0', enabled: '停用', lock: '漂移', resource: '不一致', missing: [], status: 'DRIFT', reason: '锁与内容不一致' },
  ],
  not_installed: [],
  problems: [],
} as unknown as PluginsData;

const EMPTY_LIST = { plugins_root_link: false, plugins: [], not_installed: [], problems: [] } as unknown as PluginsData;

const VERIFY_OK: PluginsVerifyData = {
  ok: true,
  plugins_root_link: false,
  plugins: [
    { id: 'alpha', lock: '一致', resource: '一致', problems: [] },
    { id: 'beta', lock: '漂移', resource: '不一致', problems: ['lock.json：锁与内容不一致'] },
  ],
  not_installed: [],
  problems: [],
};

const SHOW = {
  plugin_id: 'alpha',
  lock_status: '一致',
  resource_status: '一致',
  problems: [],
  version: '1.0.0',
  api_version: '1',
  capabilities: [],
  permissions: [],
  platforms: [],
  depends_on: [],
  conflicts: [],
  lock: { generation: 1, lock_sha256: 'a'.repeat(64) },
  resources: [],
  config: { enabled: null, allowed_permissions: [], missing_permissions: [] },
};

const text = (el: Element | null) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const table = () => document.querySelector('table[aria-label="插件"]') as HTMLTableElement;
const rows = () => Array.from(table().querySelectorAll('tbody tr'));
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const buttonByText = (root: ParentNode, label: string) =>
  Array.from(root.querySelectorAll('button')).find((b) => text(b) === label) as HTMLButtonElement | undefined;

let pluginsCalls = 0;
let verifyCalls: (string | null)[] = [];
let verifyResponder: () => unknown = () => okEnv(VERIFY_OK);
let list: PluginsData = LIST;

function okEnv(data: unknown, command: string[] = ['plugins', 'verify', '--json']): Envelope<unknown> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 };
}

function install(): void {
  pluginsCalls = 0;
  verifyCalls = [];
  const client = {
    get(path: string, query?: Record<string, string | undefined>) {
      if (path === '/api/v1/plugins') {
        pluginsCalls += 1;
        return Promise.resolve().then(() => okEnv(list, ['plugins', 'list']));
      }
      if (path.startsWith('/api/v1/plugins/')) return Promise.resolve().then(() => okEnv(SHOW, ['plugins', 'show']));
      if (path === '/api/v1/plugins-verify') {
        verifyCalls.push(query?.id ?? null);
        return Promise.resolve().then(() => verifyResponder() as Envelope<unknown>);
      }
      return Promise.resolve().then(() => okEnv(null));
    },
  } as unknown as LiveClient;
  setLiveClientForTests(client);
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 16; i += 1) await Promise.resolve();
  });
}

async function mount() {
  const out = render(<PluginsPage />);
  await settle();
  return out;
}

async function openDrawer() {
  const row = rows()[0] as HTMLElement;
  act(() => {
    row.focus();
  });
  fireEvent.keyDown(row, { key: 'Enter' });
  await settle();
}

beforeEach(() => {
  install();
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  list = LIST;
  verifyResponder = () => okEnv(VERIFY_OK);
});

describe('插件页：[核对全部] 与 [重新核对]', () => {
  it('两枚按钮都可用（secondary、md），不带提示包裹', async () => {
    await mount();
    const all = buttonByText(document.body, '核对全部') as HTMLButtonElement;
    expect(all).toBeTruthy();
    expect(all.disabled).toBe(false);
    expect(all.getAttribute('data-variant')).toBe('secondary');
    expect(all.getAttribute('data-size')).toBe('md');
    expect(all.closest('.tt-tooltip-wrap')).toBeNull();
    await openDrawer();
    const again = buttonByText(dialog() as HTMLElement, '重新核对') as HTMLButtonElement;
    expect(again).toBeTruthy();
    expect(again.disabled).toBe(false);
    expect(again.getAttribute('data-variant')).toBe('secondary');
    expect(again.getAttribute('data-size')).toBe('md');
    expect(again.closest('.tt-tooltip-wrap')).toBeNull();
  });

  it('点 [核对全部]：按钮写「正在核对…」并禁用，成功后结论进「状态」格', async () => {
    let release!: (value: unknown) => void;
    verifyResponder = () => new Promise((resolve) => {
      release = resolve;
    });
    await mount();
    const all = buttonByText(document.body, '核对全部') as HTMLButtonElement;
    fireEvent.click(all);
    await act(async () => {
      await Promise.resolve();
    });
    expect(text(all)).toBe('正在核对…');
    expect(all.disabled).toBe(true);
    await act(async () => {
      release(okEnv(VERIFY_OK));
      await Promise.resolve();
    });
    await settle();
    expect(text(all)).toBe('核对全部');
    expect(all.disabled).toBe(false);
    const status = (id: string) => rows().find((r) => text(r.querySelectorAll('td')[0]) === id)!.querySelectorAll('td')[6];
    expect(text(status('alpha'))).toContain('核对通过');
    expect(text(status('beta'))).toContain('核对未过');
    expect(text(status('beta'))).toContain('锁漂移、资源不一致');
    expect(text(status('beta'))).toContain('lock.json：锁与内容不一致');
  });

  it('抽屉底栏的 [重新核对] 只跑当前那一项', async () => {
    await mount();
    await openDrawer();
    const again = buttonByText(dialog() as HTMLElement, '重新核对') as HTMLButtonElement;
    fireEvent.click(again);
    await settle();
    expect(verifyCalls).toEqual(['alpha']);
    expect(text(rows()[0].querySelectorAll('td')[6])).toContain('核对通过');
  });

  it('内核退出 1（ok=false）但 data 有 plugins：照样显示', async () => {
    verifyResponder = () => ({
      ok: false,
      exit_code: 1,
      data: VERIFY_OK,
      output: [],
      messages: ['ERROR: 有插件不一致'],
      command: ['plugins', 'verify', '--json'],
      elapsed_ms: 0,
    });
    await mount();
    fireEvent.click(buttonByText(document.body, '核对全部') as HTMLButtonElement);
    await settle();
    expect(text(rows()[0].querySelectorAll('td')[6])).toContain('核对通过');
    expect(document.body.textContent).not.toContain('没能核对');
  });

  it('data 为 null：失败块写命令与退出码、messages 在 pre 里，附 [重试]；重试成功后失败块消失', async () => {
    verifyResponder = () => ({
      ok: false,
      exit_code: 1,
      data: null,
      output: [],
      messages: ['ERROR: 读不出插件的锁'],
      command: ['plugins', 'verify', '--json'],
      elapsed_ms: 0,
    });
    await mount();
    fireEvent.click(buttonByText(document.body, '核对全部') as HTMLButtonElement);
    await settle();
    const block = document.querySelector('.r2-plugins__verify') as HTMLElement;
    expect(block).not.toBeNull();
    expect(text(block)).toContain('没能核对：命令（plugins verify --json）返回退出码 1。');
    const pre = block.querySelector('pre') as HTMLElement;
    expect(pre.textContent).toBe('ERROR: 读不出插件的锁');
    // 没有结论
    expect(text(rows()[0].querySelectorAll('td')[6])).not.toContain('核对通过');
    verifyResponder = () => okEnv(VERIFY_OK);
    fireEvent.click(buttonByText(block, '重试') as HTMLButtonElement);
    await settle();
    expect(document.querySelector('.r2-plugins__verify')).toBeNull();
    expect(text(rows()[0].querySelectorAll('td')[6])).toContain('核对通过');
  });

  it('请求被拒：写「没有收到服务的回应」', async () => {
    verifyResponder = () => Promise.reject(new Error('断线'));
    await mount();
    fireEvent.click(buttonByText(document.body, '核对全部') as HTMLButtonElement);
    await settle();
    const block = document.querySelector('.r2-plugins__verify') as HTMLElement;
    expect(text(block)).toContain('没有收到服务的回应');
  });

  it('抽屉里的 [重新核对] 失败：失败写在抽屉里，也带 [重试]', async () => {
    await mount();
    await openDrawer();
    verifyResponder = () => ({
      ok: false,
      exit_code: 2,
      data: null,
      output: [],
      messages: ['ERROR: 插件 ID 不合法'],
      command: ['plugins', 'verify', 'alpha', '--json'],
      elapsed_ms: 0,
    });
    fireEvent.click(buttonByText(dialog() as HTMLElement, '重新核对') as HTMLButtonElement);
    await settle();
    const d = dialog() as HTMLElement;
    expect(text(d)).toContain('没能核对：命令（plugins verify alpha --json）返回退出码 2。');
    expect(text(d.querySelector('pre') as HTMLElement)).toBe('ERROR: 插件 ID 不合法');
    verifyResponder = () => okEnv(VERIFY_OK);
    fireEvent.click(buttonByText(d, '重试') as HTMLButtonElement);
    await settle();
    expect(text(dialog() as HTMLElement)).not.toContain('没能核对');
  });

  it('成功后 getPlugins 再被读一次', async () => {
    await mount();
    expect(pluginsCalls).toBe(1);
    fireEvent.click(buttonByText(document.body, '核对全部') as HTMLButtonElement);
    await settle();
    expect(pluginsCalls).toBe(2);
  });

  it('对不上的旧结果不显示', async () => {
    verifyResponder = () => okEnv({
      ok: true,
      plugins_root_link: false,
      plugins: [{ id: 'alpha', lock: '漂移', resource: '不一致', problems: [] }],
      not_installed: [],
      problems: [],
    });
    await mount();
    fireEvent.click(buttonByText(document.body, '核对全部') as HTMLButtonElement);
    await settle();
    expect(text(rows()[0].querySelectorAll('td')[6])).not.toContain('核对未过');
    expect(text(rows()[0].querySelectorAll('td')[6])).not.toContain('核对通过');
  });

  it('空态时点 [核对全部] 失败：写进空态说明', async () => {
    list = EMPTY_LIST;
    verifyResponder = () => ({
      ok: false,
      exit_code: 1,
      data: null,
      output: [],
      messages: ['ERROR: 读不出插件的锁'],
      command: ['plugins', 'verify', '--json'],
      elapsed_ms: 0,
    });
    await mount();
    const empty = document.querySelector('[data-page-state="empty"]') as HTMLElement;
    expect(empty).not.toBeNull();
    expect(text(empty)).toContain('还没有插件');
    fireEvent.click(buttonByText(document.body, '核对全部') as HTMLButtonElement);
    await settle();
    expect(text(document.querySelector('[data-page-state="empty"]') as HTMLElement)).toContain(
      '没能核对：命令（plugins verify --json）返回退出码 1。',
    );
  });
});
