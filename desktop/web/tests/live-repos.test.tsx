// 执行端测试（T062）：hostRepos 的取数契约，以及标题栏真实模式的仓库菜单、「切换仓库」确认框与添加交互。
// 真实模式照 T034/T062 门禁口径：setLiveClientForTests(fakeClient) + window.themisHost；夹具模式不注入。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { TitleBar } from '../src/shell/TitleBar';
import { SHELL_RECENT_REPOS } from '../src/mock/shell';
import { setConnectionState } from '../src/live/connection';
import { setLiveClientForTests } from '../src/live/mode';
import { hostAddRepo, hostHasRepoOps, hostListRepos, hostSwitchRepo } from '../src/live/hostRepos';

const fakeClient: any = {
  get: () => Promise.resolve({ ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 }),
};

function installHost(list: any, sw: any, add: any) {
  const host: any = { listRepos: vi.fn(list), switchRepo: vi.fn(sw), addRepo: vi.fn(add) };
  (window as any).themisHost = host;
  return host;
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
function radios(): HTMLElement[] {
  return Array.from(document.querySelectorAll('[role="menuitemradio"]')) as HTMLElement[];
}
function addItem(): HTMLElement | null {
  return document.querySelector('[data-id="add-repo"]');
}
function separators(): HTMLElement[] {
  return Array.from(document.querySelectorAll('[role="separator"]')) as HTMLElement[];
}
function dialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"]');
}
function dlgTitle(): string {
  const h = dialog()?.querySelector('.tt-dialog__title');
  return (h && h.textContent) || '';
}
function dlgButton(part: string): HTMLButtonElement | null {
  const buttons = Array.from((dialog()?.querySelectorAll('button') || [])) as HTMLButtonElement[];
  return buttons.filter((b) => (b.textContent || '').replace(/\s+/g, '').indexOf(part) !== -1)[0] || null;
}
function alertText(): string | null {
  const el = document.querySelector('[role="alert"]');
  return el ? (el.textContent || '') : null;
}
function openRepoMenu(container: HTMLElement) {
  fireEvent.click(container.querySelector('button[title="切换仓库"]') as HTMLElement);
}
function mount(repoName: string) {
  return render(<TitleBar theme="dark" onThemeChange={() => undefined} repoName={repoName} />);
}
const LIST_TWO = [
  { id: 'live-repo', name: 'live-repo', current: true },
  { id: 'other', name: 'other-repo', current: false },
];
const OK_LIST_TWO = async () => ({ ok: true, repos: LIST_TWO.map((r) => ({ ...r })) });
const OK_SWITCH = async () => ({ ok: true });
const CANCELLED_ADD = async () => ({ ok: false, reason: 'cancelled' });

beforeEach(() => {
  setConnectionState('connected');
  setLiveClientForTests(undefined);
  window.location.hash = '';
  delete (window as any).themisHost;
});
afterEach(() => {
  cleanup();
  setConnectionState('connected');
  setLiveClientForTests(undefined);
  window.location.hash = '';
  delete (window as any).themisHost;
});

describe('hostRepos：能力判据与 hostListRepos', () => {
  it('没有 window.themisHost 时 hostHasRepoOps() 为 false、hostListRepos() 回 null', async () => {
    delete (window as any).themisHost;
    expect(hostHasRepoOps()).toBe(false);
    expect(await hostListRepos()).toBeNull();
  });

  it('只给一部分函数时 hostHasRepoOps() 仍为 false（三个都齐才 true）', () => {
    (window as any).themisHost = { listRepos: async () => ({ ok: true, repos: [] }) };
    expect(hostHasRepoOps(), '只有 listRepos').toBe(false);
    (window as any).themisHost = { listRepos: async () => ({}), switchRepo: async () => ({}) };
    expect(hostHasRepoOps(), '缺 addRepo').toBe(false);
    (window as any).themisHost = { listRepos: async () => ({}), switchRepo: async () => ({}), addRepo: async () => ({}) };
    expect(hostHasRepoOps(), '三个都齐').toBe(true);
    delete (window as any).themisHost;
  });

  it('listRepos 过滤：只留 {id,name,current}、丢非空字符串 id、current 非 true 记 false、name 非字符串用 id', async () => {
    (window as any).themisHost = {
      listRepos: async () => ({
        ok: true,
        repos: [
          { id: 'a', name: '甲', current: true, path: 'C:/a/.git' },
          { id: 'b', current: 'yes' },
          { id: '', name: '空 id' },
          { id: 5, name: '数字 id' },
          { name: '没 id' },
          { id: 'c', name: '', current: false },
        ],
      }),
    };
    expect(await hostListRepos()).toEqual([
      { id: 'a', name: '甲', current: true },
      { id: 'b', name: 'b', current: false },
      { id: 'c', name: '', current: false },
    ]);
    delete (window as any).themisHost;
  });

  it('listRepos 回空数组照原样回 []（不是 null）', async () => {
    (window as any).themisHost = { listRepos: async () => ({ ok: true, repos: [] }) };
    const out = await hostListRepos();
    expect(Array.isArray(out)).toBe(true);
    expect(out).toEqual([]);
    delete (window as any).themisHost;
  });
});

describe('hostRepos：hostSwitchRepo 与 hostAddRepo', () => {
  it('switchRepo 抛错 → internal；回 unknown-repo 原样；只把 id 一个实参转交出去', async () => {
    const calls: any[] = [];
    (window as any).themisHost = { switchRepo: (...args: any[]) => { calls.push(args); return Promise.resolve({ ok: true }); } };
    expect(await hostSwitchRepo('repo-a')).toEqual({ ok: true });
    expect(calls).toEqual([['repo-a']]);
    (window as any).themisHost = { switchRepo: () => { throw new Error('boom'); } };
    expect(await hostSwitchRepo('a')).toEqual({ ok: false, reason: 'internal' });
    (window as any).themisHost = { switchRepo: async () => ({ ok: false, reason: 'unknown-repo' }) };
    expect(await hostSwitchRepo('a')).toEqual({ ok: false, reason: 'unknown-repo' });
    delete (window as any).themisHost;
  });

  it('addRepo 回 {ok:true,id:r2} 原样；回 {ok:false,reason:not-git} 原样', async () => {
    (window as any).themisHost = { addRepo: async () => ({ ok: true, id: 'r2' }) };
    expect(await hostAddRepo()).toEqual({ ok: true, id: 'r2' });
    (window as any).themisHost = { addRepo: async () => ({ ok: false, reason: 'not-git' }) };
    expect(await hostAddRepo()).toEqual({ ok: false, reason: 'not-git' });
    delete (window as any).themisHost;
  });
});

describe('标题栏：真实模式的仓库菜单', () => {
  it('菜单按回值序列出仓库、current 项 aria-checked=true、[添加仓库…] 可点且不带「第二阶段接入」', async () => {
    installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    const rs = radios();
    expect(rs.map((el) => el.getAttribute('data-id'))).toEqual(['repo:live-repo', 'repo:other']);
    expect(rs.map((el) => (el.textContent || '').trim())).toEqual(['live-repo', 'other-repo']);
    expect(rs[0].getAttribute('aria-checked')).toBe('true');
    expect(rs[1].getAttribute('aria-checked')).toBe('false');
    expect(separators().length).toBe(1);
    const add = addItem()!;
    expect(add.hasAttribute('aria-disabled')).toBe(false);
    expect((add.textContent || '')).toContain('添加仓库');
    expect((add.textContent || '')).not.toContain('第二阶段接入');
  });

  it('宿主不可用：只列 repoName 一项（选中）+ 禁用的 [添加仓库…]（不带「第二阶段接入」）', async () => {
    delete (window as any).themisHost;
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    const rs = radios();
    expect(rs.length).toBe(1);
    expect(rs[0].getAttribute('data-id')).toBe('live-repo');
    expect(rs[0].getAttribute('aria-checked')).toBe('true');
    const add = addItem()!;
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect((add.textContent || '')).not.toContain('第二阶段接入');
  });

  it('listRepos 回 ok:false 或抛错：退回同「宿主不可用」的形状', async () => {
    setLiveClientForTests(fakeClient);
    installHost(async () => ({ ok: false, reason: 'unavailable' }), OK_SWITCH, CANCELLED_ADD);
    let r = mount('live-repo');
    openRepoMenu(r.container);
    await settle();
    expect(radios().length).toBe(1);
    expect(addItem()!.getAttribute('aria-disabled')).toBe('true');
    r.unmount();
    installHost(() => { throw new Error('boom'); }, OK_SWITCH, CANCELLED_ADD);
    r = mount('live-repo');
    openRepoMenu(r.container);
    await settle();
    expect(radios().length).toBe(1);
    expect(addItem()!.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('标题栏：「切换仓库」确认框与切换', () => {
  it('点别的仓库项弹确认框（标题、正文、[取消]/[切换]）；点 [取消] 框关、switchRepo 没被调', async () => {
    const host = installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    expect(document.querySelector('[role="menu"]'), '确认框开着时菜单已关').toBeNull();
    expect(dlgTitle()).toBe('切换仓库');
    expect((dialog()!.textContent || '').replace(/\s+/g, '')).toContain('当前仓库的服务会停止，进行中的作业会被取消');
    expect(dlgButton('取消')).toBeTruthy();
    expect(dlgButton('切换')).toBeTruthy();
    fireEvent.click(dlgButton('取消')!);
    await settle();
    expect(dialog()).toBeNull();
    expect(host.switchRepo.mock.calls.length, '点 [取消] 不调 switchRepo').toBe(0);
  });

  it('点 [切换] → switchRepo 恰好一次、实参是仓库 id（不带 repo: 前缀）；回 {ok:true} 框关', async () => {
    const host = installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    expect(host.switchRepo.mock.calls).toEqual([['other']]);
    expect(dialog()).toBeNull();
  });

  it('切换失败：回 {ok:false,reason:unknown-repo} → 框里 role=alert 逐字显示 unknown-repo、框不关', async () => {
    installHost(OK_LIST_TWO, async () => ({ ok: false, reason: 'unknown-repo' }), CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    expect(dialog(), '失败框不关').toBeTruthy();
    expect(alertText()).toBe('unknown-repo');
  });

  it('切换进行中：[切换] 显示「正在切换…」、[取消] 禁用；回 {ok:true} 后框关', async () => {
    let release: ((v: any) => void) | null = null;
    installHost(OK_LIST_TWO, () => new Promise((res) => { release = res; }), CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    const confirm = dlgButton('切换')!;
    const cancel = dlgButton('取消')!;
    expect((confirm.textContent || '').replace(/\s+/g, '')).toContain('正在切换…');
    expect(cancel.disabled, '切换中 [取消] 禁用').toBe(true);
    release!({ ok: true });
    await settle();
    expect(dialog(), '成功后框关').toBeNull();
  });

  it('点当前仓库那一项：照样弹框；宿主回 current-repo 时框内逐字显示', async () => {
    installHost(OK_LIST_TWO, async () => ({ ok: false, reason: 'current-repo' }), CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    fireEvent.click(radios()[0]);
    await settle();
    expect(dialog(), '点当前项也弹框').toBeTruthy();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    expect(alertText()).toBe('current-repo');
  });
});

describe('标题栏：添加仓库', () => {
  it('点 [添加仓库…] → addRepo 恰好一次；回 {ok:true,id:r2} → 重读清单、菜单出现 r2、再弹「切换仓库」', async () => {
    let repos: any[] = [{ id: 'live-repo', name: 'live-repo', current: true }];
    const host = installHost(
      async () => ({ ok: true, repos: repos.map((x) => ({ ...x })) }),
      OK_SWITCH,
      async () => { repos = [...repos, { id: 'r2', name: 'r2', current: false }]; return { ok: true, id: 'r2' }; },
    );
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    expect(radios().length).toBe(1);
    fireEvent.click(addItem()!);
    await settle();
    expect(host.addRepo.mock.calls, 'addRepo 恰好一次、不带实参').toEqual([[]]);
    expect(host.listRepos.mock.calls.length, '成功后重读一次清单').toBe(2);
    expect(dlgTitle(), '新仓库不是当前 → 再问一次').toBe('切换仓库');
    fireEvent.click(dlgButton('取消')!);
    await settle();
    openRepoMenu(container);
    await settle();
    expect(radios().map((el) => el.getAttribute('data-id')), '菜单按新清单刷新').toEqual(['repo:live-repo', 'repo:r2']);
  });

  it('添加被拒：回 {ok:false,reason:not-git} → 框开着、role=alert 逐字显示 not-git', async () => {
    installHost(OK_LIST_TWO, OK_SWITCH, async () => ({ ok: false, reason: 'not-git' }));
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    fireEvent.click(addItem()!);
    await settle();
    expect(dialog(), '被拒框开着').toBeTruthy();
    expect(alertText()).toBe('not-git');
  });

  it('用户取消（cancelled）：静默，无框、无 alert', async () => {
    installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    fireEvent.click(addItem()!);
    await settle();
    expect(dialog()).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('标题栏：夹具模式照旧', () => {
  it('列 SHELL_RECENT_REPOS、当前项选中、[添加仓库…] 禁用带「第二阶段接入」；宿主函数一次都没被调', async () => {
    window.location.hash = '#/overview';
    const host = installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    const { container } = mount(SHELL_RECENT_REPOS[0] as string);
    openRepoMenu(container);
    await settle();
    expect(radios().map((el) => (el.textContent || '').trim())).toEqual([...SHELL_RECENT_REPOS]);
    const checked = radios().find((el) => el.getAttribute('aria-checked') === 'true');
    expect((checked && checked.textContent) || '').toContain(SHELL_RECENT_REPOS[0]);
    const add = addItem()!;
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect((add.textContent || '')).toContain('第二阶段接入');
    expect(host.listRepos.mock.calls.length, '夹具模式一次也不调宿主').toBe(0);
    expect(host.switchRepo.mock.calls.length).toBe(0);
    expect(host.addRepo.mock.calls.length).toBe(0);
  });
});

describe('标题栏：切换到全局配置模式入口（IT-02）', () => {
  it('真实仓库模式下菜单含「切换到全局配置模式」且不增加额外分割线，确认后调 switchRepo("__global__")', async () => {
    const host = installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('live-repo');
    openRepoMenu(container);
    await settle();
    expect(separators().length).toBe(1);
    const switchGlobal = document.querySelector('[data-id="switch-global"]') as HTMLElement | null;
    expect(switchGlobal).not.toBeNull();
    expect((switchGlobal!.textContent || '').trim()).toBe('切换到全局配置模式');
    fireEvent.click(switchGlobal!);
    await settle();
    expect(dlgTitle()).toBe('切换仓库');
    fireEvent.click(dlgButton('切换')!);
    await settle();
    expect(host.switchRepo.mock.calls).toEqual([['__global__']]);
    expect(dialog()).toBeNull();
  });

  it('当前已在全局配置模式时不显示「切换到全局配置模式」', async () => {
    installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = mount('全局配置模式');
    openRepoMenu(container);
    await settle();
    expect(document.querySelector('[data-id="switch-global"]')).toBeNull();
  });
});
