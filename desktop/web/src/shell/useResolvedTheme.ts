// 标题栏主题触发钮显示**实际生效**的暗/亮（设计交接 handoff.md:217 的口径）：偏好是跟随系统时按
// (prefers-color-scheme: light) 解析，与 tokens.css 的判据一致；偏好是暗/亮时直接用偏好。解析只用于显示，
// 不碰 html 属性（applyTheme 仍是唯一写入口），也不写存储。
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { ThemePref } from './theme';

export type ResolvedTheme = 'dark' | 'light';

const LIGHT_QUERY = '(prefers-color-scheme: light)';

type MediaQuery = {
  matches: boolean;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
};

// 可用性按「能不能调用」判：jsdom 的 window 上定义了值为 undefined 的取值器，按「属性在不在」会误判成有。
function lightMatchMedia(): ((query: string) => unknown) | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia : null;
}

function lightMediaQuery(): MediaQuery | null {
  const matchMedia = lightMatchMedia();
  if (matchMedia === null) return null;
  let found: unknown;
  try {
    found = matchMedia(LIGHT_QUERY);
  } catch {
    return null;
  }
  if (typeof found !== 'object' || found === null) return null;
  const query = found as Partial<MediaQuery>;
  // 老式媒体查询对象只有 addListener/removeListener：按不可用处理，不订阅、不抛错。
  if (typeof query.addEventListener !== 'function' || typeof query.removeEventListener !== 'function') return null;
  return query as MediaQuery;
}

export function useResolvedTheme(pref: ThemePref): ResolvedTheme {
  // 偏好不是跟随系统时一次都不查媒体查询；同一偏好的重渲染复用同一个查询对象，不重复订阅。
  const query = useMemo(() => (pref === 'system' ? lightMediaQuery() : null), [pref]);
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (query === null) return () => {};
      const listener = () => onChange();
      query.addEventListener('change', listener);
      return () => {
        query.removeEventListener('change', listener);
      };
    },
    [query],
  );
  const getSnapshot = useCallback(
    (): ResolvedTheme => {
      if (pref === 'dark') return 'dark';
      if (pref === 'light') return 'light';
      return query !== null && query.matches ? 'light' : 'dark';
    },
    [pref, query],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
