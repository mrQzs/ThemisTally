import { useState } from 'react';
import { cleanup, render, act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../src/components/Dialog';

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
      <Dialog open={open} onClose={() => { onClose(); setOpen(false); }} title="确认操作"
        footer={shape === 'close-only' ? undefined : FOOTER}>
        <p>正文</p>
        {shape === 'input' && <input aria-label="名称" />}
      </Dialog>
    </div>
  );
}
const closeOf = (root: Element) => root.querySelector('[data-overlay-close]') as HTMLElement;
function openDialog(shape: Shape = 'input') {
  const onClose = vi.fn();
  const r = render(<Harness onClose={onClose} shape={shape} />);
  const trigger = r.container.querySelector('#t') as HTMLButtonElement;
  act(() => { trigger.focus(); });
  fireEvent.click(trigger);
  const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
  return { ...r, trigger, onClose, dialog };
}

describe('Dialog', () => {
  it('open 为 false 时不渲染', () => {
    render(<Dialog open={false} onClose={() => {}} title="标题">内容</Dialog>);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector('.tt-dialog-scrim')).toBeNull();
  });

  it('role=dialog、aria-modal=true、aria-labelledby 指向 h2，带 tt-dialog/tt-enter/tt-fc，遮罩含它', () => {
    const { dialog } = openDialog();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const labelId = dialog.getAttribute('aria-labelledby')!;
    const title = document.getElementById(labelId)!;
    expect(title.tagName).toBe('H2');
    expect((title.textContent || '').trim()).toBe('确认操作');
    expect(dialog.classList.contains('tt-dialog')).toBe(true);
    expect(dialog.classList.contains('tt-enter')).toBe(true);
    expect(dialog.classList.contains('tt-fc')).toBe(true);
    const scrim = document.querySelector('.tt-dialog-scrim') as HTMLElement;
    expect(scrim.contains(dialog)).toBe(true);
  });

  it('打开时焦点在正文第一个输入框（不是页头关闭钮，也不是框的根）', () => {
    const { dialog } = openDialog('input');
    const input = dialog.querySelector('input') as HTMLElement;
    expect(document.activeElement).toBe(input);
    expect(document.activeElement).not.toBe(closeOf(dialog));
    expect(document.activeElement).not.toBe(dialog);
  });

  it('落点：框内没有正文可聚焦元素、只有底栏按钮时，打开后焦点在底栏第一个按钮「取消」上', () => {
    const { dialog } = openDialog('footer');
    expect(dialog.querySelector('input')).toBeNull();
    const cancel = focusables(dialog)[1];
    expect((cancel.textContent || '').trim()).toBe('取消');
    expect(document.activeElement).toBe(cancel);
  });

  it('落点：框内除关闭钮外没有可聚焦元素时，打开后焦点在框的根上', () => {
    const { dialog } = openDialog('close-only');
    const list = focusables(dialog);
    expect(list).toHaveLength(1);
    expect(list[0]).toBe(closeOf(dialog));
    expect(document.activeElement).toBe(dialog);
  });

  it('打开后推进 1 秒，在当前焦点元素上按一下 Esc 就关：框消失、onClose 恰好一次、焦点回触发按钮', () => {
    vi.useFakeTimers();
    const { trigger, onClose } = openDialog('input');
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it('关闭钮仍可经 Tab 到达：末元素 Tab 回到带 data-overlay-close 的页头关闭钮；提示浮出后第一下 Esc 只收提示、第二下才关', () => {
    vi.useFakeTimers();
    const { trigger, onClose, dialog } = openDialog('input');
    const list = focusables(dialog);
    const close = closeOf(dialog);
    expect(list[0]).toBe(close);
    expect(close.getAttribute('data-overlay-close')).toBe('');
    expect(close.getAttribute('aria-label')).toBe('关闭（Esc）');
    const last = list[list.length - 1];
    act(() => { last.focus(); });
    expect(key('Tab')).toBe(false);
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

  it('关闭后焦点回到打开前的触发按钮：框内只有关闭钮时从框根上按 Esc 关，也一样还焦点', () => {
    const { trigger, onClose, dialog } = openDialog('close-only');
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('焦点陷阱：末元素 Tab 回首、首元素 Shift+Tab 到末，均 preventDefault', () => {
    const { dialog } = openDialog();
    const list = focusables(dialog);
    const first = list[0];
    const last = list[list.length - 1];
    expect((last.textContent || '').trim()).toBe('确定');
    act(() => { last.focus(); });
    expect(key('Tab')).toBe(false);
    expect(document.activeElement).toBe(first);
    expect(key('Tab', { shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(last);
  });

  it('Esc 调一次 onClose、消失、焦点回触发按钮', () => {
    const { dialog, trigger, onClose } = openDialog();
    act(() => { (dialog.querySelector('input') as HTMLElement).focus(); });
    key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('关闭钮关闭并还焦点；点遮罩不关闭', () => {
    const { dialog, trigger, onClose } = openDialog();
    const scrim = document.querySelector('.tt-dialog-scrim') as HTMLElement;
    expect(fireEvent.mouseDown(scrim)).toBe(false);
    fireEvent.click(scrim);
    expect(onClose).not.toHaveBeenCalled();
    const close = dialog.querySelector('[aria-label="关闭（Esc）"]') as HTMLElement;
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('卸载时也把焦点还给打开前的元素', () => {
    function Toggle() {
      const [mounted, setMounted] = useState(false);
      return (
        <div>
          <button type="button" id="t" onClick={() => setMounted(true)}>开</button>
          <button type="button" id="r" onClick={() => setMounted(false)}>拆</button>
          {mounted && (<Dialog open onClose={() => {}} title="T"><input aria-label="名称" /></Dialog>)}
        </div>
      );
    }
    const r = render(<Toggle />);
    const trigger = r.container.querySelector('#t') as HTMLButtonElement;
    act(() => { trigger.focus(); });
    fireEvent.click(trigger);
    expect((document.querySelector('[role="dialog"]') as HTMLElement).contains(document.activeElement)).toBe(true);
    fireEvent.click(r.container.querySelector('#r') as Element);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
