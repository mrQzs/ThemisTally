// 插件页视图（合同 D04、D05）：宽表加两个小节；点行或 Enter 打开非模态抽屉，只换内容不关抽屉。
// 核对入口两个：页首的 [核对全部] 由页面传进来的 verifyState 跑全部，抽屉底栏的 [重新核对] 只跑当前这一项；
// 没有 verifyState（直接被渲染）时按钮仍可点，但不发起请求、不报错。
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, CircleXIcon, TriangleAlertIcon } from '../../icons';
import { PluginsIcon } from '../../icons/frame';
import { Button, Drawer, Tag, Table, type TableColumn } from '../../components';
import type { PluginsData, PluginsVerifyRow } from '../../api';
import {
  enabledView,
  lockView,
  pluginAction,
  statusTone,
  verifyNotPassedWords,
  verifyPassed,
  verifyRowMatches,
  type PluginRow,
} from './plugins-logic';
import { PluginDrawer, type PluginReader } from './plugins-PluginDrawer';
import { useWriteFlow, type WriteSpec } from '../../writes/useWriteFlow';
import { WriteFlow } from '../../writes/WriteConfirmDialog';
import type { PluginVerifyState } from './plugins-verify';
import './plugins-styles.css';

interface PluginRowView {
  key: string;
  id: ReactNode;
  version: ReactNode;
  enabled: ReactNode;
  lock: ReactNode;
  resource: ReactNode;
  missing: ReactNode;
  status: ReactNode;
  action: ReactNode;
}

const COLUMNS: readonly TableColumn<PluginRowView>[] = [
  { key: 'id', header: 'ID', mono: true },
  { key: 'version', header: '版本', mono: true, numeric: true },
  { key: 'enabled', header: '启用' },
  { key: 'lock', header: '锁' },
  { key: 'resource', header: '资源' },
  { key: 'missing', header: '缺的权限' },
  { key: 'status', header: '状态' },
  { key: 'action', header: '操作' },
];

const LOCK_ICONS = {
  ok: <CheckIcon width={12} height={12} />,
  warn: <TriangleAlertIcon width={12} height={12} />,
  bad: <CircleXIcon width={12} height={12} />,
};

const noReload = (): Promise<void> => Promise.resolve();

// 核对失败的一行文字：有命令与退出码写「没能核对：命令（...）返回退出码 N。」，没有收到回应时只写那一句。
function verifyFailureText(failure: { command: readonly string[]; exit_code: number | null }): string {
  if (failure.command.length === 0 || failure.exit_code === null) return '没有收到服务的回应';
  return `没能核对：命令（${failure.command.join(' ')}）返回退出码 ${failure.exit_code}。`;
}

function LockCell({ value, reason }: { value: string; reason: string }) {
  const view = lockView(value, reason);
  if (view.text === '—') return <span className="r2-dim">—</span>;
  return (
    <Tag tone={view.tone} className={view.icon ? 'r2-tag-icon' : undefined} title={view.title ?? undefined}>
      {view.icon ? LOCK_ICONS[view.icon] : null}
      {view.text}
    </Tag>
  );
}

function EnabledCell({ value }: { value: string }) {
  const view = enabledView(value);
  if (view.tone === null) {
    return (
      <span className="r2-plugins__outline" title="没有配置启用名单">
        {view.text}
      </span>
    );
  }
  return <Tag tone={view.tone}>{view.text}</Tag>;
}

function MissingCell({ missing }: { missing: readonly string[] }) {
  if (!missing || missing.length === 0) return <span className="r2-dim">—</span>;
  return (
    <>
      {missing.map((m) => (
        <Tag key={m} tone="danger" mono>
          {m}
        </Tag>
      ))}
    </>
  );
}

function ActionCell({ enabled, id, start }: { enabled: string; id: string; start: (spec: WriteSpec) => void }) {
  const action = pluginAction(enabled);
  if (action.kind === 'detail') return <span className="r2-dim">详情</span>;
  const writeAction = action.kind === 'disable' ? 'plugin.disable' : 'plugin.enable';
  const title = action.kind === 'disable' ? `停用插件 ${id}？` : `启用插件 ${id}？`;
  return (
    <span
      className="r2-act"
      onClick={(e) => {
        e.stopPropagation();
      }}
    >
      <Button variant="ghost" size="sm" onClick={() => start({ action: writeAction, args: { id }, title })}>
        {action.label}
      </Button>
    </span>
  );
}

// 核对结论的一段文字：通过写「核对通过」，不过写「核对未过」加不过的项，有 problems 再接「：<问题用；连接>」。
function VerifyCell({ result }: { result: PluginsVerifyRow }) {
  if (verifyPassed(result)) return <Tag tone="success">核对通过</Tag>;
  const problems = result.problems.length > 0 ? `：${result.problems.join('；')}` : '';
  return (
    <>
      <Tag tone="danger">核对未过</Tag>
      <span className="r2-plugins__reason">
        {verifyNotPassedWords(result)}
        {problems}
      </span>
    </>
  );
}

function drawerTitle(row: PluginRow): ReactNode {
  return (
    <>
      <PluginsIcon width={20} height={20} className="r2-drawer__icon" />
      <span className="r2-mono">{row.id}</span>
      <Tag tone={statusTone(row.status)} mono>
        {row.status}
      </Tag>
    </>
  );
}

export function PluginsView({
  data,
  getPlugin,
  reload,
  verifyState,
}: {
  data: PluginsData;
  getPlugin: PluginReader;
  reload?: () => Promise<void>;
  verifyState?: PluginVerifyState;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const notInstalledId = useId();
  const problemsId = useId();
  const { start, flow } = useWriteFlow(reload);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows: PluginRow[] = data.plugins ?? [];
  const openRow = rows.find((r) => r.id === openId) ?? null;
  // 核对结果只在锁与资源仍等于列表行时显示：对不上就当没有旧结果。
  const verifyOf = (row: PluginRow): PluginsVerifyRow | null => {
    const found = verifyState?.results.get(row.id);
    if (found === undefined || !verifyRowMatches(row, found)) return null;
    return found;
  };

  const onRowOpen = (key: string) => {
    setSelectedKey(key);
    setOpenId(key);
  };

  // 关闭后把焦点移到最后打开的那一行（Drawer 清理里的还焦点早于本 effect）。
  const prevOpen = useRef<string | null>(null);
  useEffect(() => {
    const wasOpen = prevOpen.current !== null;
    prevOpen.current = openId;
    if (!wasOpen || openId !== null || selectedKey === null) return;
    const row = rootRef.current?.querySelector('tbody tr[data-selected]') as HTMLElement | null;
    row?.focus();
  }, [openId, selectedKey]);

  const views: PluginRowView[] = rows.map((r) => {
    const verify = verifyOf(r);
    return {
      key: r.id,
      id: <span className="r2-mono">{r.id}</span>,
      version: <span className="r2-mono tt-num">{r.version}</span>,
      enabled: <EnabledCell value={r.enabled} />,
      lock: <LockCell value={r.lock} reason={r.reason} />,
      resource: <LockCell value={r.resource} reason={r.reason} />,
      missing: <MissingCell missing={r.missing ?? []} />,
      status: (
        <>
          <Tag tone={statusTone(r.status)} mono>
            {r.status}
          </Tag>
          {r.reason ? <span className="r2-plugins__reason">{r.reason}</span> : null}
          {verify === null ? null : <VerifyCell result={verify} />}
        </>
      ),
      action: <ActionCell enabled={r.enabled} id={r.id} start={start} />,
    };
  });

  // 页面级的核对失败（[核对全部]）：写在视图顶部，附 [重试]；抽屉级（failedId 非空）写在抽屉里。
  const pageFailure = verifyState !== undefined && verifyState.failure !== null && verifyState.failedId === null
    ? verifyState.failure
    : null;
  const drawerFailure =
    openRow !== null && verifyState?.failedId === openRow.id && verifyState.failure !== null
      ? { text: verifyFailureText(verifyState.failure), messages: verifyState.failure.messages }
      : undefined;
  const reverify = () => {
    if (verifyState === undefined || openRow === null) return;
    void verifyState.run(openRow.id, reload ?? noReload);
  };

  return (
    <div className="r2-stack r2-plugins" data-page="plugins" ref={rootRef}>
      <p className="r2-dim">
        使用提示：点击表格任意一行可在右侧查看插件详情、权限清单与文件校验结果；启用或停用前会先预览权限变化。
      </p>
      {pageFailure === null ? null : (
        <div className="r2-plugins__verify" data-tone="danger">
          <p className="r2-plugins__verify-cmd">{verifyFailureText(pageFailure)}</p>
          {pageFailure.messages.length > 0 ? (
            <pre className="r2-plugins__verify-msg">{pageFailure.messages.join('\n')}</pre>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            loading={verifyState?.running ?? false}
            loadingText="重试中…"
            onClick={() => {
              if (verifyState === undefined) return;
              void verifyState.run(null, reload ?? noReload);
            }}
          >
            重试
          </Button>
        </div>
      )}
      <Table
        className="r2-plugins__table"
        columns={COLUMNS}
        rows={views}
        rowKey={(r) => r.key}
        rowHeight={40}
        onRowOpen={onRowOpen}
        selectedKey={selectedKey ?? undefined}
        aria-label="插件"
      />
      <div className="r2-plugins__notes">
        <section className="r2-card" aria-labelledby={notInstalledId}>
          <h2 id={notInstalledId}>列入但未安装</h2>
          {data.not_installed && data.not_installed.length > 0 ? (
            <ul className="r2-plugins__list">
              {data.not_installed.map((p) => (
                <li key={p} className="r2-mono">
                  {p}
                </li>
              ))}
            </ul>
          ) : (
            <p className="r2-dim">没有</p>
          )}
        </section>
        <section className="r2-card" aria-labelledby={problemsId}>
          <h2 id={problemsId}>问题</h2>
          {data.problems && data.problems.length > 0 ? (
            <ul className="r2-plugins__list">
              {data.problems.map((p) => (
                <li key={p} className="r2-mono">
                  {p}
                </li>
              ))}
            </ul>
          ) : (
            <p className="r2-dim">没有</p>
          )}
        </section>
      </div>
      <Drawer
        open={openRow !== null}
        onClose={() => setOpenId(null)}
        title={openRow ? drawerTitle(openRow) : ''}
        footer={
          <Button
            variant="secondary"
            size="md"
            loading={verifyState?.running ?? false}
            loadingText="正在核对…"
            onClick={reverify}
          >
            重新核对
          </Button>
        }
      >
        {openRow ? (
          <PluginDrawer
            row={openRow}
            load={getPlugin}
            verifyResult={verifyOf(openRow)}
            verifyFailure={drawerFailure}
            onReverify={reverify}
            reverifying={verifyState?.running ?? false}
          />
        ) : null}
      </Drawer>
      <WriteFlow flow={flow} />
    </div>
  );
}
