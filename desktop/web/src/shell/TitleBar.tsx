// 标题栏（合同第 2 条，照 Main 画布 :19–37 与 UI 文档 5.2）：高 40、titlebar 底、下边框 1px border；
// 左内边距 space-3、元素间距 space-2、右内边距 140（留给 Electron 原生窗口控件，本片不渲染拖动区与窗口钮）。
// 不设 overflow:hidden、不建低于内容区的层叠上下文，胶囊浮层与两个菜单要盖在内容之上。
import { useEffect, useState } from 'react';
import { Button, IconButton, ConnectionPill, Dialog, Banner, formatLocalUtc } from '../components';
import { ChevronDownIcon } from '../icons';
import { FolderOpenIcon, FolderPlusIcon, MoonIcon, SunIcon } from '../icons/frame';
import { Logo } from './Logo';
import { ShellMenu, type ShellMenuItem } from './ShellMenu';
import { SHELL_PID, SHELL_STARTED_AT, SHELL_RECENT_REPOS, shellStreamText } from '../mock/shell';
import { useShellConnection } from './useShellConnection';
import { getMeta, type MetaData } from '../api';
import { hostAddRepo, hostListRepos, hostSwitchRepo, type HostRepo } from '../live/hostRepos';
import type { ThemePref } from './theme';
import { useResolvedTheme } from './useResolvedTheme';
import './TitleBar.css';

export interface TitleBarProps {
  theme: ThemePref;
  onThemeChange: (pref: ThemePref) => void;
  repoName: string;
}

export function TitleBar({ theme, onThemeChange, repoName }: TitleBarProps) {
  const { live, state } = useShellConnection();

  // 真实模式的 pid 与启动时刻：服务侧 meta 路由给的（服务进程的 pid 与启动时刻）。挂载时读一次 meta；
  // 读不到、服务没给这两个键或还没兑现时都显示「—」，不猜、也不回退夹具值。
  const [liveMeta, setLiveMeta] = useState<MetaData | null>(null);
  useEffect(() => {
    if (!live) return;
    let current = true;
    getMeta().then(
      (env) => {
        if (!current || !env.ok || !env.data) return;
        setLiveMeta(env.data);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [live]);

  const livePid = liveMeta?.pid != null ? String(liveMeta.pid) : '—';
  const liveStartedAt =
    liveMeta?.started_at != null ? (formatLocalUtc(liveMeta.started_at) ?? liveMeta.started_at) : '—';
  // 事件流那一行：已连接写「已订阅 /api/v1/events」、断开写「已断开」、重连中另写一句（订阅还没恢复）。
  const liveStream = state === 'reconnecting' ? '重连中，事件流未恢复' : shellStreamText(state);

  // 真实模式的宿主清单：打开菜单时才异步读一次（见触发钮的 onClick），到达前是 null（走退回形状）。
  const [repos, setRepos] = useState<HostRepo[] | null>(null);
  // 「切换仓库」确认框：switchTarget 是要切过去的仓库 id；switching 是切换中；switchError 是失败原因原文。
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  // 「添加仓库」失败框：addError 是要原样显示的原因。
  const [addError, setAddError] = useState<string | null>(null);

  // 夹具模式的 [添加仓库…] 字面量：禁用、带「第二阶段接入」，逐字不动，只服务夹具分支。
  const addRepoItem: ShellMenuItem = {
    kind: 'item',
    id: 'add-repo',
    label: '添加仓库…',
    icon: <FolderPlusIcon width={14} height={14} />,
    trailing: '第二阶段接入',
    disabled: true,
  };
  // 真实模式的 [添加仓库…]：可点，不带 trailing（拿不到清单时拷贝一份再禁用）。
  const addRepoEntry: ShellMenuItem = {
    kind: 'item',
    id: 'add-repo',
    label: '添加仓库…',
    icon: <FolderPlusIcon width={14} height={14} />,
  };
  const switchGlobalEntry: ShellMenuItem = {
    kind: 'item',
    id: 'switch-global',
    label: '切换到全局配置模式',
  };
  const extraLiveEntries: ShellMenuItem[] =
    repoName === '全局配置模式' ? [addRepoEntry] : [addRepoEntry, switchGlobalEntry];
  const repoItems: ShellMenuItem[] = live
    ? repos === null
      ? [
          { kind: 'radio', id: repoName, label: <span className="tt-titlebar__repo">{repoName}</span>, checked: true },
          { kind: 'separator' },
          { ...addRepoEntry, disabled: true },
        ]
      : repos.length === 0
        ? extraLiveEntries
        : [
            ...repos.map((r) => ({
              kind: 'radio' as const,
              id: `repo:${r.id}`,
              label: <span className="tt-titlebar__repo">{r.name}</span>,
              checked: r.current,
            })),
            { kind: 'separator' },
            ...extraLiveEntries,
          ]
    : [
        { kind: 'group', label: '最近的仓库' },
        ...SHELL_RECENT_REPOS.map((name) => ({
          kind: 'radio' as const,
          id: name,
          label: <span className="tt-titlebar__repo">{name}</span>,
          checked: name === repoName,
        })),
        { kind: 'separator' },
        addRepoItem,
      ];

  const themeItems: ShellMenuItem[] = [
    { kind: 'radio', id: 'system', label: '跟随系统', checked: theme === 'system' },
    { kind: 'radio', id: 'light', label: '亮', checked: theme === 'light' },
    { kind: 'radio', id: 'dark', label: '暗', checked: theme === 'dark' },
  ];

  // 触发钮的名称、提示与图标显示**实际生效**的主题：偏好是跟随系统时按系统的亮暗解析（设计交接
  // handoff.md:217 的口径）；菜单三项与单选勾仍按**偏好**（themeItems 不改）。
  const resolvedTheme = useResolvedTheme(theme);
  const themeLabel = resolvedTheme === 'dark' ? '暗' : '亮';
  const themeIcon =
    resolvedTheme === 'dark' ? <MoonIcon width={16} height={16} /> : <SunIcon width={16} height={16} />;

  const closeSwitchDialog = () => {
    setSwitchTarget(null);
    setSwitchError(null);
  };

  // 切换：恰好调一次 switchRepo(id)；进行中禁用取消与关闭、Esc 不关；成功关框，失败框内显示 reason 原文、可重试。
  const doSwitch = (target: string) => {
    setSwitching(true);
    setSwitchError(null);
    hostSwitchRepo(target).then((result) => {
      setSwitching(false);
      if (result.ok) {
        closeSwitchDialog();
      } else {
        setSwitchError(result.reason);
      }
    });
  };

  // 添加：恰好调一次 addRepo；成功重读清单刷新菜单，新仓库不是当前时再问一次要不要切过去；
  // 用户取消（cancelled）静默；别的拒绝在「添加仓库」框里显示 reason 原文。
  const doAdd = () => {
    hostAddRepo().then((result) => {
      if (!result.ok) {
        if (result.reason !== 'cancelled') setAddError(result.reason);
        return;
      }
      hostListRepos().then((list) => {
        setRepos(list);
        const added = list?.find((r) => r.id === result.id);
        if (!added || !added.current) {
          setSwitchError(null);
          setSwitchTarget(result.id);
        }
      });
    });
  };

  const onSelect = (id: string) => {
    if (!live) return; // 夹具模式点菜单项不做动作（照旧）
    if (id === 'add-repo') {
      doAdd();
    } else if (id === 'switch-global') {
      setSwitchError(null);
      setSwitchTarget('__global__');
    } else if (id.startsWith('repo:')) {
      setSwitchError(null);
      setSwitchTarget(id.slice('repo:'.length));
    }
  };

  return (
    <header className="tt-titlebar">
      <Logo />
      <span className="tt-titlebar__product">Themis Tally</span>
      <span className="tt-titlebar__divider" aria-hidden="true" />
      <ShellMenu label="仓库" items={repoItems} onSelect={onSelect}>
        {(trigger) => (
          <Button
            variant="ghost"
            size="sm"
            title="切换仓库"
            {...trigger}
            onClick={() => {
              // 正要打开菜单（aria-expanded 为 false）时才读一次清单，且只真实模式读；再照原样切换开合。
              if (live && trigger['aria-expanded'] === false) {
                hostListRepos().then(setRepos);
              }
              trigger.onClick();
            }}
          >
            <FolderOpenIcon width={16} height={16} />
            <span className="tt-titlebar__repo">{repoName}</span>
            <ChevronDownIcon width={14} height={14} className="tt-titlebar__chev" />
          </Button>
        )}
      </ShellMenu>
      <div className="tt-titlebar__spacer" />
      <ConnectionPill
        state={state}
        pid={live ? livePid : SHELL_PID}
        startedAt={live ? liveStartedAt : SHELL_STARTED_AT}
        stream={live ? liveStream : shellStreamText(state)}
      />
      <ShellMenu label="主题" align="right" items={themeItems} onSelect={(id) => onThemeChange(id as ThemePref)}>
        {(trigger) => (
          <IconButton size="sm" label={`主题：${themeLabel}`} icon={themeIcon} {...trigger} />
        )}
      </ShellMenu>
      <Dialog
        open={switchTarget !== null}
        onClose={closeSwitchDialog}
        title="切换仓库"
        dismissible={!switching}
        footer={
          <>
            <Button variant="secondary" disabled={switching} onClick={closeSwitchDialog}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={switching}
              loadingText="正在切换…"
              onClick={() => {
                if (switchTarget !== null) doSwitch(switchTarget);
              }}
            >
              切换
            </Button>
          </>
        }
      >
        <p>当前仓库的服务会停止，进行中的作业会被取消</p>
        {switchError !== null && <Banner tone="danger">{switchError}</Banner>}
      </Dialog>
      <Dialog
        open={addError !== null}
        onClose={() => setAddError(null)}
        title="添加仓库"
        footer={
          <Button variant="secondary" onClick={() => setAddError(null)}>
            关闭
          </Button>
        }
      >
        {addError !== null && <Banner tone="danger">{addError}</Banner>}
      </Dialog>
    </header>
  );
}
