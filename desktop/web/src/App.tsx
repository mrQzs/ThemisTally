// 根组件：应用框架（合同第 1、6、9 条与 Steps 9）：标题栏 + 内容区（按路由 key 重挂载以滚回顶部）+ 底部 Tab 栏（10 个 Tab）。
// 快捷键 Ctrl+1…9 与 Ctrl+, 切页；Ctrl+R 刷新当前页、Alt+← 返回上一页、Ctrl+F 在当前页查找、? 打开快捷键说明框；
// document.title 随页面变；外壳级 getStatus 供 Tab 栏计数；
// 页面框架经 ShellStatusContext 向 Tab 栏上报加载状态。陈列页（#/showcase）不是 Tab，由 ShowcasePage 渲染。
// #/first-run、#/service-status 由根上的外壳窗口整窗渲染，不挂服务窗口；外观（主题与密度）在根上，
// 经 ThemePrefProvider 交给设置页。外观由桌面外壳保存：服务窗口经宿主、外壳页经桥；启动时同步读一次当前值，
// 之后跟着外观广播变；标题栏的主题菜单按宿主 → 桥 → 内存三档保存。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getAppContext, getMeta, getMetaNow, getStatus, type AppContextData, type MetaData } from './api';
import { Button } from './components';
import { Logo } from './shell/Logo';
import { TABS } from './shell/routes';
import SettingsPage from './pages/SettingsPage';
import { useHashRoute } from './shell/router';
import { installShortcuts } from './shell/shortcuts';
import { ShortcutHelp } from './shell/ShortcutHelp';
import { applyDensity, applyTheme, type DensityPref, type ThemePref } from './shell/theme';
import { TitleBar } from './shell/TitleBar';
import { TabBar } from './shell/TabBar';
import { useShellConnection } from './shell/useShellConnection';
import { ShellStatusProvider, type PageReport } from './shell/ShellStatusContext';
import { countByGroup, type StatusCounts } from './shell/attemptGroups';
import ShowcasePage from './showcase/ShowcasePage';
import './App.css';
import { ShellWindow, useShellWindowRoute } from './shellpages/ShellWindow';
import { ThemePrefProvider } from './shellpages/themePref';
import { shellAppearanceNow, shellBridgeInstance, shellOnAppearance } from './shellpages/shellBridge';
import { hostGetAppearance, hostOnAppearance, hostSaveTheme } from './live/hostSettings';
import { hostAddRepo, hostHasRepoOps } from './live/hostRepos';
import { startAttemptNotices } from './live/attemptNotices';
import { liveEvents } from './live/events';

// 外观的当前取值与它的来源：宿主（服务窗口）优先，其次外壳桥（设置、首启、服务状态窗口）；
// 同步读与订阅按同一个来源走，免得两种桥同时在时收到重复广播。
interface Appearance {
  theme: ThemePref;
  density: DensityPref;
  source: 'host' | 'shell' | null;
}

// 外观广播的形状与来源无关，在本地写一份（根组件不许出现外壳接口文件的路径字样）。
interface AppearanceEvent {
  theme: 'dark' | 'light' | 'system';
  density: 'standard' | 'compact';
}

// 懒初值：宿主 → 桥 → 缺省暗 + 标准。读外观只在这里做一次。
function initialAppearance(): Appearance {
  const fromHost = hostGetAppearance();
  const appearance = fromHost ?? shellAppearanceNow();
  const source = fromHost !== null ? 'host' : appearance !== null ? 'shell' : null;
  return {
    theme: appearance?.theme ?? 'dark',
    density: appearance?.density ?? 'standard',
    source,
  };
}

export default function App() {
  const [appearance, setAppearance] = useState<Appearance>(initialAppearance);
  const { theme, density, source } = appearance;
  const { shellWindow, navigateShell, standaloneSettings } = useShellWindowRoute();
  const lastShellPageRef = useRef<'first-run' | 'service-status' | null>(null);
  if (shellWindow) lastShellPageRef.current = shellWindow.page;

  const setTheme = (pref: ThemePref): void => {
    setAppearance((cur) => (cur.theme === pref ? cur : { ...cur, theme: pref }));
  };

  const changeTheme = (pref: ThemePref): void => {
    // 宿主档：保存成功（信封 ok:true）才切；失败或被拒都保持原主题、不重试、不弹提示。
    const hostSave = hostSaveTheme(pref);
    if (hostSave !== null) {
      hostSave.then(
        (envelope) => {
          if (envelope.ok === true) setTheme(pref);
        },
        () => {},
      );
      return;
    }
    // 桥档：外壳的保存兑现后才切。
    const shell = shellBridgeInstance();
    if (shell !== null) {
      shell.saveSettings({ theme: pref }).then(
        () => setTheme(pref),
        () => {},
      );
      return;
    }
    // 内存档：两档都没有，只改当前值。
    setTheme(pref);
  };

  // 外观广播逐字段校验：合法才覆盖，非法字段忽略（不写缺省、不报错）；实参不是对象整个忽略。
  const onAppearance = useCallback((event: AppearanceEvent) => {
    const value: unknown = event;
    if (value === null || typeof value !== 'object') return;
    const raw = value as { theme?: unknown; density?: unknown };
    const nextTheme = raw.theme === 'light' || raw.theme === 'system' || raw.theme === 'dark' ? raw.theme : null;
    const nextDensity = raw.density === 'standard' || raw.density === 'compact' ? raw.density : null;
    if (nextTheme === null && nextDensity === null) return;
    setAppearance((cur) => ({ ...cur, theme: nextTheme ?? cur.theme, density: nextDensity ?? cur.density }));
  }, []);

  useEffect(() => {
    if (source === 'host') return hostOnAppearance(onAppearance);
    if (source === 'shell') return shellOnAppearance(onAppearance);
    return undefined;
  }, [source, onAppearance]);

  // 首帧之前就把主题与密度写好，别用 useEffect（会先渲染一帧旧外观）。
  useLayoutEffect(() => {
    applyTheme(theme);
    applyDensity(density);
  }, [theme, density]);

  return (
    <ThemePrefProvider theme={theme} onThemeChange={setTheme}>
      {shellWindow ? (
        <ShellWindow route={shellWindow} navigate={navigateShell} />
      ) : standaloneSettings ? (
        <StandaloneShellSettings
          returnPath={lastShellPageRef.current ? `/${lastShellPageRef.current}` : null}
          onBack={lastShellPageRef.current ? () => navigateShell(`/${lastShellPageRef.current}`) : undefined}
        />
      ) : (
        <ServiceApp theme={theme} changeTheme={changeTheme} />
      )}
    </ThemePrefProvider>
  );
}

function StandaloneShellSettings({ returnPath, onBack }: { returnPath: string | null; onBack?: () => void }) {
  useEffect(() => {
    document.title = '设置 · Themis Tally';
  }, []);

  return (
    <div className="tt-app tt-shellwin" data-shell-window="settings">
      <header className="tt-shell-bar">
        <Logo />
        <span className="tt-shell-product">Themis Tally · 设置</span>
        {returnPath && onBack && (
          <Button variant="ghost" size="sm" onClick={onBack}>
            返回
          </Button>
        )}
      </header>
      <main className="tt-shell-main tt-shell-main--settings tt-content">
        <SettingsPage />
      </main>
    </div>
  );
}

interface ServiceAppProps {
  theme: ThemePref;
  changeTheme: (pref: ThemePref) => void;
}

// 真实模式下 meta 未兑现时的占位：首屏不闪夹具里的 demo-repo 与 kit 2.12.0。
const PLACEHOLDER_META: MetaData = { kit_version: '—', repo_name: '—' };

// 两个计数与当前值相同就不换引用：Tab 栏的计数胶囊与状态段按引用变化才重渲染。
function sameCounts(cur: StatusCounts | null, next: StatusCounts): boolean {
  return cur !== null && cur.running === next.running && cur.needJudge === next.needJudge;
}

function ServiceApp({ theme, changeTheme }: ServiceAppProps) {
  const { route, navigate } = useHashRoute();
  const { live, state } = useShellConnection();
  const [meta, setMeta] = useState<MetaData>(() => (live ? PLACEHOLDER_META : getMetaNow()));
  const [appContext, setAppContext] = useState<AppContextData | null>(() => {
    if (!live && typeof window !== 'undefined' && (/[?&]global=1\b/.test(window.location.hash) || /[?&]global=1\b/.test(window.location.search))) {
      return { mode: 'global', repo_root: null, config_home: '/mock/.themistally', bound: false, global_has_customizations: true };
    }
    return null;
  });
  const [bindBusy, setBindBusy] = useState(false);
  const [bindNotice, setBindNotice] = useState<string | null>(null);
  const [counts, setCounts] = useState<StatusCounts | null>(null);
  const [page, setPage] = useState<PageReport>({ phase: 'loading', at: null });
  // 快捷键说明框（? 打开、Esc 或关闭钮关掉）：与 tt-app 并列的兄弟节点，模态框开着时快捷键一律不拦。
  const [helpOpen, setHelpOpen] = useState(false);
  // 推送代数：每次推送回调自增；本组件发起的 getStatus 请求发起时记下当时的代数。
  const pushGenRef = useRef(0);

  // 快捷键：Ctrl+1…9 切前 9 个 Tab，Ctrl+, 切设置；Ctrl+R 刷新当前页、Alt+← 返回上一页、Ctrl+F 查找、? 打开说明框。
  useEffect(
    () =>
      installShortcuts((tabId) => {
        const tab = TABS.find((t) => t.id === tabId);
        if (tab) navigate(tab.path);
      }, () => setHelpOpen(true)),
    [navigate],
  );

  // document.title：页面标题 · Themis Tally；陈列页写 组件陈列 · Themis Tally。
  useEffect(() => {
    const tab = TABS.find((t) => t.id === route.pageId);
    document.title =
      route.pageId === 'showcase' ? '组件陈列 · Themis Tally' : `${tab?.title ?? '总览'} · Themis Tally`;
  }, [route.pageId]);

  // 真实模式下 meta 异步取一次：成功才填，失败保持占位「—」，不报错、不清空。夹具模式一个 getMeta() 都不调。
  useEffect(() => {
    if (!live) return;
    let alive = true;
    getMeta().then((env) => {
      if (alive && env.ok && env.data) setMeta(env.data);
    });
    return () => {
      alive = false;
    };
  }, [live]);

  useEffect(() => {
    if (!live) return;
    let alive = true;
    getAppContext().then((env) => {
      if (alive && env.ok && env.data) setAppContext(env.data);
    });
    return () => {
      alive = false;
    };
  }, [live, route.query]);

  // 外壳级 getStatus 计数；随 ?mock= 变化重取，未读到显示 —。
  useEffect(() => {
    let alive = true;
    setCounts(null);
    // 请求发起时记下推送代数：回来时代数变了说明期间到过推送，这次旧响应丢掉。
    const gen = pushGenRef.current;
    getStatus().then((env) => {
      if (!alive) return;
      if (gen !== pushGenRef.current) return;
      if (env.ok && env.data) setCounts(countByGroup(env.data));
    });
    return () => {
      alive = false;
    };
  }, [route.query]);

  // 计数随推送更新：与下面的 attempt 通知同一条流（订阅引用计数，不另开流、不发额外请求）。
  // 夹具模式 subscribe 是空操作，不建流、不读 status。
  useEffect(() => {
    const unsubscribe = liveEvents.subscribe(() => {
      pushGenRef.current += 1;
      const rows = liveEvents.getStatus();
      if (rows === null) return;
      const next = countByGroup(rows);
      setCounts((cur) => (sameCounts(cur, next) ? cur : next));
    });
    return unsubscribe;
  }, []);

  // attempt 状态变化经宿主弹系统通知：真实模式且有宿主能力时才订阅事件流；卸载时退订并复位。
  useEffect(() => startAttemptNotices(), []);

  const offline = state === 'disconnected';
  const isGlobalMode = appContext?.mode === 'global';
  const displayRepoName = isGlobalMode ? '全局配置模式' : meta.repo_name;
  const routeKey = `${route.pageId}|${route.segments.join('/')}|${route.query}`;

  const onBindRepoFromGlobal = useCallback(async () => {
    if (!hostHasRepoOps()) {
      setBindNotice('当前处于浏览器或测试环境，请在桌面端窗口中绑定仓库');
      return;
    }
    setBindBusy(true);
    setBindNotice(null);
    try {
      const res = await hostAddRepo();
      if (!res.ok && res.reason !== 'cancelled') {
        setBindNotice(`绑定仓库未完成：${res.reason}`);
      }
    } finally {
      setBindBusy(false);
    }
  }, []);

  const renderPage = () => {
    if (route.pageId === 'showcase') return <ShowcasePage />;
    if (isGlobalMode && (route.pageId === 'tasks' || route.pageId === 'hub')) {
      return (
        <section className="tt-global-gate" aria-label="需要先选择项目仓库">
          <h2>当前处于全局配置模式</h2>
          <p className="tt-global-gate__desc">
            任务执行与多端协同需要先选择一个本地 Git 项目仓库。你可以先在「凭据」里添加 AI 平台密钥、在「角色与模型」里配好模型组合，或点击下方按钮立即接入仓库并套用当前本机设置。
          </p>
          <div className="tt-global-gate__actions">
            <Button variant="primary" size="md" disabled={bindBusy} onClick={onBindRepoFromGlobal}>
              {bindBusy ? '正在绑定…' : '绑定仓库并应用当前配置'}
            </Button>
            <Button variant="secondary" size="md" onClick={() => navigate('/roles')}>
              前往角色与模型
            </Button>
            <Button variant="ghost" size="md" onClick={() => navigate('/secrets')}>
              前往账号与凭据
            </Button>
          </div>
        </section>
      );
    }
    const tab = TABS.find((t) => t.id === route.pageId) ?? TABS[0];
    return <tab.Page />;
  };

  return (
    <ShellStatusProvider value={setPage}>
      <div className="tt-app tt-shell">
        <TitleBar theme={theme} onThemeChange={changeTheme} repoName={displayRepoName} />
        {isGlobalMode && (
          <div className="tt-global-banner" role="region" aria-label="全局配置模式提示">
            <span className="tt-global-banner__text">
              当前为全局配置模式（暂未选择项目仓库）：账号与模型设置会保存在本机，接入仓库后可一键套用
            </span>
            <div className="tt-global-banner__actions">
              {bindNotice && <span className="tt-global-banner__notice">{bindNotice}</span>}
              <Button variant="primary" size="sm" disabled={bindBusy} onClick={onBindRepoFromGlobal}>
                {bindBusy ? '正在绑定…' : '绑定仓库并应用当前配置'}
              </Button>
            </div>
          </div>
        )}
        <TabBar
          route={route}
          navigate={navigate}
          counts={counts}
          page={page}
          kitVersion={meta.kit_version}
          repoName={displayRepoName}
          offline={offline}
        />
        <main className="tt-shell__content tt-content" key={routeKey}>
          {renderPage()}
        </main>
      </div>
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </ShellStatusProvider>
  );
}
