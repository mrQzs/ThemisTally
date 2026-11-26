import { useState } from 'react';
import { cleanup, render, act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Drawer } from '../src/components/Drawer';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const FOOTER = (<><button type="button">取消</button><button type="button">确定</button></>);
function key(k: string, init: Record<string, unknown> = {}) {
  return fireEvent.keyDown(document.activeElement as Element, { key: k, ...init });
}
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), '
  + 'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
function focusables(root: Element) {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('hidden'));
}

type Shape = 'input' | 'footer' | 'close-only';
function Harness({ onClose, shape }: { onClose: () => void; shape: Shape }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" id="t" onClick={() => setOpen(true)}>打开</button>
      <Drawer open={open} onClose={() => { onClose(); setOpen(false); }} title="详情"
        footer={shape === 'close-only' ? undefined : FOOTER}>
        <p>说明</p>
        {shape === 'input' && <input aria-label="备注" />}
      </Drawer>
    </div>
  );
}
const closeOf = (root: Element) => root.querySelector('[data-overlay-close]') as HTMLElement;
function openDrawer(shape: Shape = 'input') {
  const onClose = vi.fn();
  const r = render(<Harness onClose={onClose} shape={shape} />);
  const trigger = r.container.querySelector('#t') as HTMLButtonElement;
  act(() => { trigger.focus(); });
  fireEvent.click(trigger);
  const drawer = document.querySelector('[role="dialog"]') as HTMLElement;
  return { ...r, trigger, onClose, drawer };
}

describe('Drawer', () => {
  it('role=dialog、aria-modal=false、aria-labelledby 指向标题，带 tt-drawer/tt-drawer-in/tt-fc，没有遮罩', () => {
    const { drawer } = openDrawer();
    expect(drawer.getAttribute('aria-modal')).toBe('false');
    const title = document.getElementById(drawer.getAttribute('aria-labelledby')!)!;
    expect((title.textContent || '').trim()).toBe('详情');
    expect(drawer.classList.contains('tt-drawer')).toBe(true);
    expect(drawer.classList.contains('tt-drawer-in')).toBe(true);
    expect(drawer.classList.contains('tt-fc')).toBe(true);
    expect(document.querySelector('[class*="scrim"]')).toBeNull();
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
  });

  it('打开时焦点在正文第一个输入框（不是页头关闭钮，也不是抽屉的根）', () => {
    const { drawer } = openDrawer('input');
    const input = drawer.querySelector('input') as HTMLElement;
    expect(document.activeElement).toBe(input);
    expect(document.activeElement).not.toBe(closeOf(drawer));
    expect(document.activeElement).not.toBe(drawer);
  });

  it('落点：框内没有正文可聚焦元素、只有底栏按钮时，打开后焦点在底栏第一个按钮「取消」上', () => {
    const { drawer } = openDrawer('footer');
    expect(drawer.querySelector('input')).toBeNull();
    const cancel = focusables(drawer)[1];
    expect((cancel.textContent || '').trim()).toBe('取消');
    expect(document.activeElement).toBe(cancel);
  });

  it('落点：框内除关闭钮外没有可聚焦元素时，打开后焦点在抽屉的根上；根带 tabindex=-1 且不进可聚焦列表', () => {
    const { drawer } = openDrawer('close-only');
    const list = focusables(drawer);
    expect(list).toHaveLength(1);
    expect(list[0]).toBe(closeOf(drawer));
    expect(list.includes(drawer)).toBe(false);
    expect(drawer.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(drawer);
  });

  it('打开后推进 1 秒，在当前焦点元素上按一下 Esc 就关：抽屉消失、onClose 恰好一次、焦点回触发按钮', () => {
    vi.useFakeTimers();
    const { trigger, onClose } = openDrawer('input');
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it('关闭钮仍在可聚焦列表里：代码聚焦它，提示浮出后第一下 Esc 只收提示、第二下才关抽屉', () => {
    vi.useFakeTimers();
    const { trigger, onClose, drawer } = openDrawer('input');
    const list = focusables(drawer);
    const close = closeOf(drawer);
    expect(list).toContain(close);
    expect(list[0]).toBe(close);
    act(() => { close.focus(); });
    expect(document.activeElement).toBe(close);
    act(() => { vi.advanceTimersByTime(400); });
    expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it('关闭后焦点回到打开前的触发按钮：框内只有关闭钮时从抽屉根上按 Esc 关，也一样还焦点', () => {
    const { trigger, onClose, drawer } = openDrawer('close-only');
    expect(document.activeElement).toBe(drawer);
    fireEvent.keyDown(drawer, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('不困焦点：末元素 Tab、首元素 Shift+Tab 都不被拦', () => {
    const { drawer } = openDrawer();
    const list = focusables(drawer);
    act(() => { list[list.length - 1].focus(); });
    expect(key('Tab')).toBe(true);
    expect(document.activeElement).toBe(list[list.length - 1]);
    act(() => { list[0].focus(); });
    expect(key('Tab', { shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(list[0]);
  });

  it('Esc 关闭并还焦点；点抽屉外不关闭', () => {
    const { drawer, trigger, onClose } = openDrawer();
    fireEvent.mouseDown(document.body);
    fireEvent.click(document.body);
    expect(onClose).not.toHaveBeenCalled();
    act(() => { (drawer.querySelector('input') as HTMLElement).focus(); });
    key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
