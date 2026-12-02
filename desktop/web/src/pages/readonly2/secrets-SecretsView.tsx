// 凭据页视图（合同 D01）：四列表格（没有「值」列）、表后一条不可关的 info 说明与「“来源”标签」小节。
// 只显示每个环境变量在哪一层找到，从不显示值；遮蔽占位用 MaskedValue。
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Checkbox, MaskedValue, isMaskedPlaceholder, Tag, Table, type TableColumn } from '../../components';
import { CircleXIcon } from '../../icons';
import { SecretsIcon } from '../../icons/frame';
import { DisabledAction } from '../../shell/DisabledAction';
import type { SecretsData } from '../../api';
import { liveClient } from '../../live/mode';
import { canStartSecretEntry, runSecretEntry } from './secrets-entry';
import { InfoNote } from './common-InfoNote';
import { ExternalLinkIcon } from '../../icons';
import { SOURCE_LEGEND, sourceTag, usedBySegments, type UsedByItem } from './secrets-logic';
import './secrets-styles.css';

interface SecretRowView {
  key: string;
  name: ReactNode;
  usedBy: ReactNode;
  source: ReactNode;
  action: ReactNode;
}

const COLUMNS: readonly TableColumn<SecretRowView>[] = [
  { key: 'name', header: '变量名', mono: true },
  { key: 'usedBy', header: '用在哪里' },
  { key: 'source', header: '来源' },
  { key: 'action', header: '操作' },
];

/** id：遮蔽占位用 MaskedValue，否则等宽原样。 */
function IdText({ id }: { id: string }) {
  return isMaskedPlaceholder(id) ? <MaskedValue>{id}</MaskedValue> : <span className="r2-mono">{id}</span>;
}

/** 用在哪里：按出现顺序渲染各段，段间用「、」连接。 */
function UsedByCell({ used }: { used: readonly UsedByItem[] }) {
  const segments = usedBySegments(used);
  return (
    <>
      {segments.map((seg, i) => (
        <span key={`${seg.kind}-${seg.label}-${i}`}>
          {i > 0 ? '、' : null}
          {seg.kind === 'profiles' ? (
            <>
              {'profile '}
              {seg.ids.map((id, k) => (
                <span key={`${id}-${k}`}>
                  {k > 0 ? '、' : null}
                  <IdText id={id} />
                </span>
              ))}
            </>
          ) : (
            <>
              {seg.label}
              {seg.ids.map((id, k) => (
                <span key={`${id}-${k}`}>
                  {' '}
                  <IdText id={id} />
                </span>
              ))}
            </>
          )}
        </span>
      ))}
    </>
  );
}

function SourceCell({ source }: { source: string }) {
  const tag = sourceTag(source);
  const Icon = tag.icon === 'store' ? SecretsIcon : tag.icon === 'missing' ? CircleXIcon : null;
  return (
    <Tag tone={tag.tone} className={tag.icon ? 'r2-tag-icon' : undefined} data-source={source}>
      {Icon ? <Icon width={14} height={14} /> : null}
      {tag.label}
    </Tag>
  );
}

/** 结果短句超过 40 个字符就在代码里截断成前 40 字加「…」（不靠 CSS 省略号）。 */
function shortResult(message: string): string {
  return message.length > 40 ? message.slice(0, 40) + '…' : message;
}

export function SecretsView({ data, reload }: { data: SecretsData; reload?: () => Promise<void> }) {
  const legendId = useId();
  const [enteringName, setEnteringName] = useState<string | null>(null);
  const [verifyNext, setVerifyNext] = useState(false);
  const [result, setResult] = useState<{ name: string; message: string; verifyLine?: string } | null>(null);
  const ctrlRef = useRef<AbortController | null>(null);

  // 卸载时给进行中的录入发停止信号：之后 runSecretEntry 不再发请求，本组件也不再 setState。
  useEffect(() => () => { ctrlRef.current?.abort(); }, []);

  const startEntry = (name: string): void => {
    if (enteringName !== null) return;
    setResult(null);
    const verify = verifyNext;
    setVerifyNext(false);
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    setEnteringName(name);
    void runSecretEntry(name, ctrl.signal, verify).then((outcome) => {
      setEnteringName(null);
      ctrlRef.current = null;
      setResult({ name, message: outcome.message, verifyLine: outcome.verifyLine });
      // 只在轮询到终态后重取清单（让「来源」列反映新状态）；error 不开窗/非 201 等不重取。
      if (outcome.kind !== 'error') void reload?.();
    });
  };

  // 禁用入口的提示三选一：夹具模式（没有服务连接）缺省「第二阶段接入」，其次遮蔽占位，最后是真实模式没有凭据窗口能力。
  const disabledReason = (name: string): string => {
    if (liveClient() === null) return '第二阶段接入';
    if (isMaskedPlaceholder(name)) return '名字是遮蔽占位，不能录入';
    return '当前环境没有凭据窗口能力';
  };

  const renderAction = (name: string): ReactNode => {
    const icon = <ExternalLinkIcon width={14} height={14} />;
    if (!canStartSecretEntry() || isMaskedPlaceholder(name)) {
      return <DisabledAction label="录入…" variant="secondary" size="sm" icon={icon} reason={disabledReason(name)} />;
    }
    if (enteringName === name) {
      return (
        <Button variant="secondary" size="sm" loading loadingText="录入中…">
          {icon}
          录入…
        </Button>
      );
    }
    if (enteringName !== null) {
      return (
        <Button variant="secondary" size="sm" disabled>
          {icon}
          录入…
        </Button>
      );
    }
    return (
      <Button variant="secondary" size="sm" onClick={() => startEntry(name)}>
        {icon}
        录入…
      </Button>
    );
  };

  const rows: SecretRowView[] = data.secrets.map((s) => ({
    key: s.name,
    name: isMaskedPlaceholder(s.name) ? <MaskedValue>{s.name}</MaskedValue> : <span className="r2-mono">{s.name}</span>,
    usedBy: <UsedByCell used={s.used_by ?? []} />,
    source: <SourceCell source={s.source} />,
    action: (
      <>
        {renderAction(s.name)}
        {result !== null && result.name === s.name ? <span>{shortResult(result.message)}</span> : null}
        {result !== null && result.name === s.name && result.verifyLine !== undefined ? <div>{result.verifyLine}</div> : null}
      </>
    ),
  }));

  return (
    <div className="r2-stack r2-secrets" data-page="secrets">
      <Table
        className="r2-secrets__table"
        columns={COLUMNS}
        rows={rows}
        rowKey={(r) => r.key}
        rowHeight={44}
        aria-label="凭据变量"
      />
      {canStartSecretEntry() ? (
        <div>
          <Checkbox
            checked={verifyNext}
            onChange={setVerifyNext}
            disabled={enteringName !== null}
            label="下一次录入存完验证一次（会联网、会花一点钱，只对决策端的凭据有效）"
          />
        </div>
      ) : null}
      <InfoNote>录入只在单独的一次性页面里进行，值直接存进系统凭据库；这个界面拿不到值。</InfoNote>
      <section className="r2-card" aria-labelledby={legendId}>
        <h2 id={legendId}>“来源”标签</h2>
        <ul className="r2-sources">
          {SOURCE_LEGEND.map((item) => (
            <li key={item.tag.label}>
              <Tag tone={item.tag.tone}>{item.tag.label}</Tag>
              <span>{item.note}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
