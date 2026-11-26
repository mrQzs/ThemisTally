// 快捷键（合同第 5 条）：在 window 上监听 keydown。同时满足 ctrlKey 真、alt/shift/meta 都假、
// isComposing 假、未被 preventDefault 才处理；key 为 1–9 依次切前 9 个 Tab（路由表共 10 个 Tab），逗号切设置；处理了就 preventDefault。
// 文档里有 role=dialog 且 aria-modal=true 的元素时不处理；Esc 不处理，各浮层自己关。
// 另四个键（合同「前端快捷键」）：Ctrl+R 让当前页照 [刷新] 的路重读一次、Alt+← 调 history.back()、
// Ctrl+F 把焦点放进当前页第一个可用的查找框并全选、? 打开快捷键说明框。缩放（Ctrl+加号／减号／0）
// 归桌面外壳，前端一律不拦 Ctrl+0。
import { TABS } from './routes';
import { reloadCurrentPage } from './pageReload';

// 查找框由页面自己声明（读屏也认这个提示）：第一个自身与祖先都不带 hidden、自身不带 disabled 的才算可用。
// 不按布局判（jsdom 里布局全为 0），照 overlay/focusable.ts 的做法。
const FIND_SELECTOR = '[aria-keyshortcuts="Control+F"]';
// 可编辑元素：不读 isContentEditable（jsdom 没实现），用 closest 判属性。
const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

export function shortcutTabId(key: string): string | null {
  const tab = TABS.find((t) => t.shortcut === key);
  return tab ? tab.id : null;
}

function firstFindBox(): HTMLElement | null {
  const boxes = document.querySelectorAll<HTMLElement>(FIND_SELECTOR);
  for (const box of boxes) {
    if (box.closest('[hidden]') !== null) continue;
    if (box.hasAttribute('disabled')) continue;
    return box;
  }
  return null;
}

// ? 的落点：事件打在元素上就看它，否则看当前焦点；焦点在可编辑元素里就留给输入框。
function focusInEditable(e: KeyboardEvent): boolean {
  const target = e.target instanceof Element ? e.target : document.activeElement;
  if (target === null) return false;
  return target.closest(EDITABLE_SELECTOR) !== null;
}

export function installShortcuts(onActivate: (tabId: string) => void, onShowHelp?: () => void): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    // 四组键共用同一套前置条件：输入法组合中、已被 preventDefault、模态框开着，一律不处理。
    if (e.isComposing || e.defaultPrevented) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    // Ctrl 组：Tab 切换先判（key 是 1–9 或逗号才走），其余 key 才进 Ctrl+R 与 Ctrl+F。
    if (e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.shiftKey) return; // Ctrl+Shift+R 与 Ctrl+Shift+= 都不归前端
      const tabId = shortcutTabId(e.key);
      if (tabId) {
        e.preventDefault();
        onActivate(tabId);
        return;
      }
      const key = e.key.toLowerCase(); // CapsLock 打开时 key 是大写而 shiftKey 为假
      if (key === 'r') {
        // 长按只拦不重复触发：[刷新] 按钮在刷新中是禁用的，连发键不能绕过它。
        if (e.repeat) {
          e.preventDefault();
          return;
        }
        // 没有登记（如陈列页不挂 PageFrame）：什么都不做，也不拦。
        if (!reloadCurrentPage()) return;
        e.preventDefault();
        return;
      }
      if (key === 'f') {
        const box = firstFindBox();
        if (box === null) return; // 一个都没有：不拦，照旧用浏览器自带的页内查找
        e.preventDefault();
        box.focus();
        if (box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) box.select();
        return;
      }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      history.back();
      return;
    }
    // ? 组：不带 Ctrl/Alt/Meta，允许带 Shift（问号本来就是 Shift 键打出来的）。
    if (!e.ctrlKey && !e.altKey && !e.metaKey && e.key === '?') {
      if (onShowHelp === undefined) return;
      if (focusInEditable(e)) return;
      e.preventDefault();
      onShowHelp();
    }
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
