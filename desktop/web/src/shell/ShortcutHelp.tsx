// 快捷键说明框（合同「快捷键说明框」）：? 打开，Esc 或头部关闭钮关掉。焦点进出由 Dialog 自带的
// useOverlayFocus 管，这里只负责内容：十行 Tab 快捷键（由 TABS 生成，标题与 Tab 栏一致）加五个新键。
import { Dialog, KeyValueList, type KeyValueItem } from '../components';
import { TABS } from './routes';

export interface ShortcutHelpProps {
  open: boolean;
  onClose: () => void;
}

export function ShortcutHelp({ open, onClose }: ShortcutHelpProps) {
  const items: KeyValueItem[] = TABS.map((tab) => ({ label: `Ctrl+${tab.shortcut}`, value: tab.title }));
  items.push(
    { label: 'Ctrl+R', value: '刷新当前页' },
    { label: 'Ctrl+F', value: '在当前页查找' },
    { label: 'Alt+←', value: '返回上一页' },
    { label: '?', value: '显示快捷键说明' },
    { label: 'Ctrl+加号 / Ctrl+减号 / Ctrl+0', value: '缩放（只在桌面外壳里有效）' },
  );
  return (
    <Dialog open={open} onClose={onClose} title="快捷键">
      <KeyValueList items={items} />
    </Dialog>
  );
}
