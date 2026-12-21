// 页面框架（合同第 8 条，照 Main 画布 :63–84、:205–241 与 UI 文档 5.5、6、8.1、8.2）：五态 loading/data/empty/error。
// 挂载时调 load；ok 且 isEmpty 真时渲染 EmptyState，否则 children(data)；ok 假时渲染出错块；Promise 被拒时只写
// 「没有收到服务的回应」。刷新保留数据、按钮进入加载态。只认最近一次请求，卸载后不再写状态，并向 Tab 栏状态段上报。
// 断线时页面头下方一条 danger Banner 与[重新连接]（夹具模式是禁用入口，真实模式可点并重跑本页 load），有数据时标题旁加「可能已过期」Tag，根元素带 data-stale。
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Banner, EmptyState, Skeleton, Tag } from '../components';
import { CircleXIcon } from '../icons';
import { RefreshCwIcon } from '../icons/frame';
import { DisabledAction } from './DisabledAction';
import { registerPageReload } from './pageReload';
import { useShellConnection } from './useShellConnection';
import { useReportPage } from './ShellStatusContext';
import type { Envelope } from '../api';
import './PageFrame.css';

type Phase = 'loading' | 'data' | 'empty' | 'error';

// 窗口回到前台重读的冷却：距本页上一次读开始不足这么久就不读（挂载、手动刷新、写后重读都算起点）。
const FOREGROUND_REFRESH_MS = 5000;

interface ErrorInfo {
  command: string[];
  exit_code: number | null;
  messages: string[];
}

export interface PageFrameProps<T> {
  title: string;
  description?: string;
  // 页头操作区：既可以是 ReactNode（老用法），也可以是 (reload) => ReactNode（T024：入口要拿 reload 接写流程）。
  actions?: ReactNode | ((reload: () => Promise<void>) => ReactNode);
  /** 刷新钮文字，缺省「刷新」。 */
  refreshLabel?: string;
  load: () => Promise<Envelope<T>>;
  isEmpty?: (data: T) => boolean;
  empty?: { title: string; description?: string; extra?: ReactNode; after?: ReactNode | ((reload: () => Promise<void>) => ReactNode) };
  children: (data: T, reload: () => Promise<void>) => ReactNode;
}

export function PageFrame<T>({
  title,
  description,
  actions,
  refreshLabel = '刷新',
  load,
  isEmpty,
  empty,
  children,
}: PageFrameProps<T>) {
  const { live, state } = useShellConnection();
  const offline = state === 'disconnected';
  const [phase, setPhase] = useState<Phase>('loading');
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<ErrorInfo | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const reqRef = useRef(0);
  const mountedRef = useRef(true);
  // 上一次读开始的时刻与在途标记：窗口回前台时按它们决定要不要重读。
  const lastReadAtRef = useRef(0);
  const inFlightRef = useRef(false);
  const phaseRef = useRef<Phase>('loading');
  phaseRef.current = phase;
  // 断线与刷新失败要在 Promise 兑现时读，那时闭包里的 offline/live 可能是旧值；连接状态是模块级单例，
  // 变化会重渲染，所以每次渲染把最新值写进 ref，异步回调从 ref 读。
  const connRef = useRef({ live, offline });
  connRef.current = { live, offline };
  const reportPage = useReportPage();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 断线且已有数据：保留旧数据与原 phase，不切 error，也不向 Tab 栏报 error（UI 文档 8.5）。
  const keepStale = () =>
    connRef.current.live &&
    connRef.current.offline &&
    (phaseRef.current === 'data' || phaseRef.current === 'empty');

  const request = useCallback(
    (isRefresh: boolean, fromForeground = false) => {
      const my = (reqRef.current += 1);
      lastReadAtRef.current = Date.now();
      inFlightRef.current = true;
      if (isRefresh) setRefreshing(true);
      load()
        .then((env) => {
          if (!mountedRef.current || my !== reqRef.current) return;
          inFlightRef.current = false;
          const now = Date.now();
          if (env.ok && env.data != null) {
            const emptyNow = isEmpty ? isEmpty(env.data) : false;
            if (emptyNow) {
              setData(env.data);
              setErr(null);
              setPhase('empty');
            } else {
              setData(env.data);
              setErr(null);
              setPhase('data');
            }
            reportPage({ phase: 'data', at: now });
          } else {
            // 窗口回前台触发的那一次失败：保留旧数据与原 phase，不向 Tab 栏报 error。
            if (fromForeground && (phaseRef.current === 'data' || phaseRef.current === 'empty')) {
              if (isRefresh) setRefreshing(false);
              return;
            }
            if (keepStale()) {
              if (isRefresh) setRefreshing(false);
              return;
            }
            setErr({ command: env.command, exit_code: env.exit_code, messages: env.messages });
            setPhase('error');
            reportPage({ phase: 'error', at: now });
          }
          if (isRefresh) setRefreshing(false);
        })
        .catch(() => {
          if (!mountedRef.current || my !== reqRef.current) return;
          inFlightRef.current = false;
          if (fromForeground && (phaseRef.current === 'data' || phaseRef.current === 'empty')) {
            if (isRefresh) setRefreshing(false);
            return;
          }
          if (keepStale()) {
            if (isRefresh) setRefreshing(false);
            return;
          }
          const now = Date.now();
          setErr(null);
          setPhase('error');
          reportPage({ phase: 'error', at: now });
          if (isRefresh) setRefreshing(false);
        });
    },
    [load, isEmpty, reportPage],
  );

  // 挂载时首次加载，并向状态段上报「正在读取」。
  useEffect(() => {
    reportPage({ phase: 'loading', at: null });
    request(false);
    // request 依赖稳定的 load/isEmpty/reportPage，挂载跑一次。
  }, [request]);

  // 窗口回到前台（focus 或可见性变化）：可见、没有在途请求、没有模态框、过了冷却，才重读一次。
  // 走同一条 request(true)：按钮进「刷新中…」、旧数据保留；这一次失败不打断当前这一屏。
  useEffect(() => {
    const onForeground = () => {
      if (document.visibilityState === 'hidden') return;
      if (inFlightRef.current) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
      if (Date.now() - lastReadAtRef.current < FOREGROUND_REFRESH_MS) return;
      request(true, true);
    };
    window.addEventListener('focus', onForeground);
    document.addEventListener('visibilitychange', onForeground);
    return () => {
      window.removeEventListener('focus', onForeground);
      document.removeEventListener('visibilitychange', onForeground);
    };
  }, [request]);

  const hasData = phase === 'data' || phase === 'empty';

  // 刷新页面显示（写操作成功后调）：触发一次刷新，返回已兑现的 Promise（重读判定不靠它）。
  const reload = useCallback((): Promise<void> => {
    request(true);
    return Promise.resolve();
  }, [request]);

  // Ctrl+R 重读当前页：挂载时登记这个 reload（与 [刷新] 按钮同一条路），卸载时撤销。
  // 同一时刻可以有多个页面挂着（页签切换的间隙）：登记处保证最后挂载的那个优先。
  useEffect(() => registerPageReload(reload), [reload]);

  const renderBody = () => {
    if (phase === 'loading') return <Skeleton />;
    if (phase === 'error') {
      return (
        <div className="tt-page__error">
          <div className="tt-page__error-head">
            <CircleXIcon width={20} height={20} className="tt-page__error-icon" />
            <span className="tt-page__error-title">没能读到数据</span>
          </div>
          {err ? (
            <>
              {err.command.length > 0 && err.exit_code !== null ? (
                <p className="tt-page__error-cmd">
                  命令（{err.command.join(' ')}）返回退出码 {err.exit_code}。内核报错如下（纯文本，已脱敏）：
                </p>
              ) : (
                <p className="tt-page__error-cmd">内核报错如下（纯文本，已脱敏）：</p>
              )}
              <pre className="tt-page__error-msg">{err.messages.join('\n')}</pre>
            </>
          ) : (
            <p className="tt-page__error-cmd">没有收到服务的回应</p>
          )}
          <Button variant="primary" loading={refreshing} loadingText="重试中…" onClick={() => request(true)}>
            <RefreshCwIcon width={16} height={16} />
            重试
          </Button>
        </div>
      );
    }
    if (phase === 'empty' && empty) {
      return (
        <>
          {empty.extra}
          <EmptyState title={empty.title} description={empty.description} />
          {typeof empty.after === 'function' ? empty.after(reload) : empty.after}
        </>
      );
    }
    return <>{data != null ? children(data, reload) : null}</>;
  };

  return (
    <div className="tt-pad tt-page" data-page-state={phase} data-stale={offline || undefined}>
      <div className="tt-page__head">
        <div className="tt-page__heading">
          <div className="tt-page__title-row">
            <h1 className="tt-page__title">{title}</h1>
            {offline && phase === 'data' && <Tag tone="neutral">可能已过期</Tag>}
          </div>
          {description && <p className="tt-page__desc">{description}</p>}
        </div>
        <div className="tt-page__actions">
          {typeof actions === 'function' ? actions(reload) : actions}
          <Button variant="secondary" loading={refreshing} loadingText="刷新中…" onClick={() => request(true)}>
            <RefreshCwIcon width={16} height={16} />
            {refreshLabel}
          </Button>
        </div>
      </div>
      {offline && (
        <Banner tone="danger">
          与本机服务的连接断开。下面是断开前的数据，可能已过期。{' '}
          {live ? (
            <Button variant="secondary" size="sm" onClick={() => request(true)}>
              重新连接
            </Button>
          ) : (
            <DisabledAction label="重新连接" reason="接入本机服务后可用" variant="secondary" size="sm" />
          )}
        </Banner>
      )}
      {renderBody()}
    </div>
  );
}
