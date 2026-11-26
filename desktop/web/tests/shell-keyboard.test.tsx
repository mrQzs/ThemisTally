// 键盘快捷键与查找框（合同「前端快捷键」/ D04–D07）：Ctrl+R 让当前页照 [刷新] 的路重读一次、Alt+← 调
// history.back()、Ctrl+F 把焦点放进当前页第一个可用的查找框并全选、? 打开快捷键说明框。每条都有正向断言
// 与对应的反向断言；缩放（Ctrl+加号／减号／0）归桌面外壳，前端不拦 Ctrl+0。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installShortcuts } from '../src/shell/shortcuts';
import { PageFrame } from '../src/shell/PageFrame';
import { registerPageReload, reloadCurrentPage } from '../src/shell/pageReload';
import { ShortcutHelp } from '../src/shell/ShortcutHelp';
import { TABS } from '../src/shell/routes';
import type { Envelope } from '../src/api';

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window) {
  const e = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
  target.dispatchEvent(e);
  return e;
}

// 快捷键会触发 React 状态更新（刷新中…）：包一层 act，免得更新落在测试外面。
async function tap(key: string, init: KeyboardEventInit = {}, target: EventTarget = window) {
  let event!: KeyboardEvent;
  await act(async () => {
    event = press(key, init, target);
  });
  return event;
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

function env<T>(data: T): Envelope<T> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command: ['status'], elapsed_ms: 0 };
}

function Frame({ load }: { load: () => Promise<Envelope<string>> }) {
  return (
    <PageFrame title="示例页" load={load}>
      {(data) => <p data-testid="row">{data}</p>}
    </PageFrame>
  );
}

function openModal() {
  const el = document.createElement('div');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('当前页刷新登记处', () => {
  it('没有登记：reloadCurrentPage() 为 false、什么都不做', () => {
    expect(reloadCurrentPage()).toBe(false);
  });

  it('最后登记的优先；撤销函数只撤自己那一次，撤销后回到上一个', () => {
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = registerPageReload(first);
    const offSecond = registerPageReload(second);
    expect(reloadCurrentPage()).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(0);
    offSecond();
    offSecond();
    expect(reloadCurrentPage()).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    offFirst();
    expect(reloadCurrentPage()).toBe(false);
  });
});

describe('Ctrl+R 重读当前页', () => {
  it('有登记：load 恰好多一次；长按只拦不重复触发；大写 R（CapsLock）也触发', async () => {
    const load = vi.fn(() => Promise.resolve(env('a')));
    const off = installShortcuts(() => {});
    const view = render(<Frame load={load} />);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect((await tap('r', { ctrlKey: true })).defaultPrevented).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
    expect((await tap('r', { ctrlKey: true, repeat: true })).defaultPrevented).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
    expect((await tap('R', { ctrlKey: true })).defaultPrevented).toBe(true);
    expect(load).toHaveBeenCalledTimes(3);
    view.unmount();
    off();
  });

  it('没有登记：不 preventDefault（陈列页不挂 PageFrame，正是这种情况）', async () => {
    const off = installShortcuts(() => {});
    expect((await tap('r', { ctrlKey: true })).defaultPrevented).toBe(false);
    off();
  });

  it('带 Alt／Shift／Meta 不拦；页面卸载后不再拦、load 不再增加', async () => {
    const load = vi.fn(() => Promise.resolve(env('a')));
    const off = installShortcuts(() => {});
    const view = render(<Frame load={load} />);
    await settle();
    for (const mod of ['altKey', 'shiftKey', 'metaKey']) {
      expect((await tap('r', { ctrlKey: true, [mod]: true })).defaultPrevented, mod).toBe(false);
    }
    expect(load).toHaveBeenCalledTimes(1);
    view.unmount();
    expect((await tap('r', { ctrlKey: true })).defaultPrevented).toBe(false);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    off();
  });

  it('两个页面同时挂着：只重读最后挂载的那个；它卸载后回到另一个', async () => {
    const first = vi.fn(() => Promise.resolve(env('a')));
    const second = vi.fn(() => Promise.resolve(env('b')));
    const off = installShortcuts(() => {});
    const viewA = render(<Frame load={first} />);
    await settle();
    const viewB = render(<Frame load={second} />);
    await settle();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    await tap('r', { ctrlKey: true });
    expect(second).toHaveBeenCalledTimes(2);
    expect(first).toHaveBeenCalledTimes(1);
    viewB.unmount();
    await tap('r', { ctrlKey: true });
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
    viewA.unmount();
    off();
  });
});

describe('Alt+← 返回上一页', () => {
  it('history.back() 恰好一次并拦下；带 Ctrl／Shift／Meta 与 Alt+→ 都不触发', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const off = installShortcuts(() => {});
    expect((await tap('ArrowLeft', { altKey: true })).defaultPrevented).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);
    for (const mod of ['ctrlKey', 'shiftKey', 'metaKey']) {
      expect((await tap('ArrowLeft', { altKey: true, [mod]: true })).defaultPrevented, mod).toBe(false);
    }
    expect((await tap('ArrowRight', { altKey: true })).defaultPrevented).toBe(false);
    expect(back).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('Ctrl+F 查找当前页', () => {
  it('焦点进第一个可用的查找框并全选里面的文字；后面那个不动', async () => {
    const off = installShortcuts(() => {});
    render(
      <>
        <input aria-keyshortcuts="Control+F" data-testid="first" defaultValue="abc" />
        <textarea aria-keyshortcuts="Control+F" data-testid="second" defaultValue="xy" />
      </>,
    );
    const first = document.querySelector('[data-testid="first"]') as HTMLInputElement;
    const second = document.querySelector('[data-testid="second"]') as HTMLTextAreaElement;
    expect((await tap('f', { ctrlKey: true })).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    expect([first.selectionStart, first.selectionEnd]).toEqual([0, 3]);
    expect(document.activeElement).not.toBe(second);
    off();
  });

  it('自身或祖先带 hidden、自身带 disabled 的跳过，取下一个可用的', async () => {
    const off = installShortcuts(() => {});
    render(
      <>
        <span hidden>
          <input aria-keyshortcuts="Control+F" data-testid="in-hidden" />
        </span>
        <input aria-keyshortcuts="Control+F" data-testid="disabled-one" disabled />
        <textarea aria-keyshortcuts="Control+F" data-testid="third" defaultValue="hello" />
      </>,
    );
    expect((await tap('f', { ctrlKey: true })).defaultPrevented).toBe(true);
    const third = document.activeElement as HTMLTextAreaElement;
    expect(third).toBe(document.querySelector('[data-testid="third"]'));
    expect([third.selectionStart, third.selectionEnd]).toEqual([0, 5]);
    off();
  });

  it('一个都没有：不 preventDefault、焦点不动（照旧用浏览器自带的页内查找）', async () => {
    const off = installShortcuts(() => {});
    render(<input data-testid="plain" />);
    const plain = document.querySelector('[data-testid="plain"]') as HTMLInputElement;
    plain.focus();
    expect((await tap('f', { ctrlKey: true })).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(plain);
    off();
  });
});

describe('? 打开快捷键说明框', () => {
  it('触发：回调被调且事件被 preventDefault；允许 Shift；只给首参时不触发也不拦', async () => {
    const onHelp = vi.fn();
    const off = installShortcuts(() => {}, onHelp);
    expect((await tap('?')).defaultPrevented).toBe(true);
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect((await tap('?', { shiftKey: true })).defaultPrevented).toBe(true);
    expect(onHelp).toHaveBeenCalledTimes(2);
    off();
    const only = installShortcuts(() => {});
    expect((await tap('?')).defaultPrevented).toBe(false);
    only();
  });

  it('带 Ctrl／Alt／Meta、输入法组合中、已被 preventDefault、模态框打开时不触发', async () => {
    const onHelp = vi.fn();
    const off = installShortcuts(() => {}, onHelp);
    for (const mod of ['ctrlKey', 'altKey', 'metaKey']) {
      expect((await tap('?', { [mod]: true })).defaultPrevented, mod).toBe(false);
    }
    expect((await tap('?', { isComposing: true })).defaultPrevented).toBe(false);
    const early = (e: Event) => e.preventDefault();
    window.addEventListener('keydown', early, true);
    let seen!: KeyboardEvent;
    await act(async () => {
      seen = press('?');
    });
    window.removeEventListener('keydown', early, true);
    expect(seen.defaultPrevented).toBe(true); // 早先那个监听拦的，不是快捷键拦的
    expect(onHelp).toHaveBeenCalledTimes(0);
    const modal = openModal();
    expect((await tap('?')).defaultPrevented).toBe(false);
    modal.remove();
    expect(onHelp).toHaveBeenCalledTimes(0);
    off();
  });

  it('焦点在 input／textarea／select 里不触发；contenteditable="false" 算不可编辑', async () => {
    const onHelp = vi.fn();
    const off = installShortcuts(() => {}, onHelp);
    render(
      <>
        <input data-testid="i" />
        <textarea data-testid="t" />
        <select data-testid="s">
          <option>1</option>
        </select>
        <div data-testid="ce" contentEditable role="textbox" tabIndex={0} />
        <div data-testid="nce" contentEditable={false}>
          不可编辑
        </div>
      </>,
    );
    for (const id of ['i', 't', 's']) {
      (document.querySelector(`[data-testid="${id}"]`) as HTMLElement).focus();
      expect((await tap('?')).defaultPrevented, id).toBe(false);
    }
    const editable = document.querySelector('[data-testid="ce"]') as HTMLElement;
    const notEditable = document.querySelector('[data-testid="nce"]') as HTMLElement;
    expect((await tap('?', {}, editable)).defaultPrevented).toBe(false);
    expect((await tap('?', {}, notEditable)).defaultPrevented).toBe(true);
    expect(onHelp).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('四个键共同的拦截条件', () => {
  it('输入法组合中／已被 preventDefault／模态框打开时都不拦，也不产生任何动作', async () => {
    const load = vi.fn(() => Promise.resolve(env('a')));
    const onHelp = vi.fn();
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const off = installShortcuts(() => {}, onHelp);
    const view = render(
      <>
        <Frame load={load} />
        <input aria-keyshortcuts="Control+F" data-testid="find" />
      </>,
    );
    await settle();
    const keys: Array<[string, KeyboardEventInit]> = [
      ['r', { ctrlKey: true }],
      ['f', { ctrlKey: true }],
      ['ArrowLeft', { altKey: true }],
      ['?', {}],
    ];
    const modal = openModal();
    for (const [key, init] of keys) {
      expect((await tap(key, { ...init, isComposing: true })).defaultPrevented, `${key} 组合中`).toBe(false);
      const early = (e: Event) => e.preventDefault();
      window.addEventListener('keydown', early, true);
      let seen!: KeyboardEvent;
      await act(async () => {
        seen = press(key, init);
      });
      window.removeEventListener('keydown', early, true);
      expect(seen.defaultPrevented, `${key} 已 preventDefault`).toBe(true);
      expect((await tap(key, init)).defaultPrevented, `${key} 模态框打开`).toBe(false);
    }
    modal.remove();
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(0);
    expect(onHelp).toHaveBeenCalledTimes(0);
    expect(document.activeElement).not.toBe(document.querySelector('[data-testid="find"]'));
    view.unmount();
    off();
  });
});

describe('快捷键说明框', () => {
  it('open 为假时什么都不渲染', () => {
    const view = render(<ShortcutHelp open={false} onClose={() => {}} />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    view.unmount();
  });

  it('打开：模态对话框、标题「快捷键」、15 行、无底栏按钮；Esc 与关闭钮都关掉', () => {
    const onClose = vi.fn();
    const view = render(<ShortcutHelp open onClose={onClose} />);
    const dialog = document.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector('.tt-dialog__title')?.textContent).toBe('快捷键');
    const rows = Array.from(dialog.querySelectorAll('.tt-kv dt')).map((dt) => [
      dt.textContent,
      dt.nextElementSibling?.textContent,
    ]);
    expect(rows.slice(0, TABS.length)).toEqual(TABS.map((t) => [`Ctrl+${t.shortcut}`, t.title]));
    expect(rows.slice(TABS.length)).toEqual([
      ['Ctrl+R', '刷新当前页'],
      ['Ctrl+F', '在当前页查找'],
      ['Alt+←', '返回上一页'],
      ['?', '显示快捷键说明'],
      ['Ctrl+加号 / Ctrl+减号 / Ctrl+0', '缩放（只在桌面外壳里有效）'],
    ]);
    expect(dialog.querySelector('.tt-dialog__footer')).toBeNull();
    expect(Array.from(dialog.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))).toEqual([
      '关闭（Esc）',
    ]);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog.querySelector('button') as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});

describe('缩放归外壳：前端不拦 Ctrl 加号／减号／0', () => {
  it('Ctrl+0、Ctrl+=、Ctrl+- 都不被前端 preventDefault', async () => {
    const seen: string[] = [];
    const off = installShortcuts((id) => seen.push(id));
    for (const key of ['0', '=', '-', '+']) {
      expect((await tap(key, { ctrlKey: true })).defaultPrevented, key).toBe(false);
    }
    expect(seen).toEqual([]);
    off();
  });
});
