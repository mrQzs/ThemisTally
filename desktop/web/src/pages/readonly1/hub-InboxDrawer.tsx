// 站主收件箱抽屉（合同第 10 步 / B7）：顶部两段切换（全部 / 未读），下面先一行概况，再是最新的在上的信件列表。
// 读取函数作参数，只认最后一次请求，卸载后不写状态（照 ./hub-LettersDrawer 的写法）；信件行复用同一个
// HubLetterRow，主任务号由 ./hub-logic 的纯函数从 task_id 里取。信件正文是不可信内容：只当纯文本渲染，不解析链接、
// Markdown 或 HTML；每次打开由视图重新挂载，所以这里只在挂载与切范围时各读一次，不做轮询。
import { useEffect, useState } from 'react';
import { Button, SegmentedControl } from '../../components';
import type { Envelope, HubInboxData } from '../../api';
import { HubLetterRow } from './hub-LettersDrawer';
import { hubInboxEmptyText, hubInboxSummary, hubInboxTaskLabel, hubLettersNewestFirst } from './hub-logic';
import './hub-styles.css';

export type HubInboxReader = (unreadOnly: boolean) => Promise<Envelope<HubInboxData>>;

/** 两段范围：全部（不给 --unread）与未读（给 --unread）。 */
type Range = 'all' | 'unread';

const RANGES: readonly { value: Range; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'unread', label: '未读' },
];

type State =
  | { kind: 'loading' }
  | { kind: 'error'; messages: string[] }
  | { kind: 'ok'; data: HubInboxData };

export function HubInboxDrawer({ load }: { load: HubInboxReader }) {
  const [range, setRange] = useState<Range>('all');
  const [round, setRound] = useState(0);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set<string>());

  // 打开、切范围或点「重试」时重新读取；只认最后一次请求，卸载后不写状态。
  useEffect(() => {
    let alive = true;
    setState({ kind: 'loading' });
    load(range === 'unread')
      .then((env) => {
        if (!alive) return;
        if (env.ok && env.data) setState({ kind: 'ok', data: env.data });
        else setState({ kind: 'error', messages: env.messages });
      })
      .catch(() => {
        if (!alive) return;
        setState({ kind: 'error', messages: [] });
      });
    return () => {
      alive = false;
    };
  }, [range, load, round]);

  const toggle = (msgId: string): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  return (
    <div className="hub-inbox" data-drawer="hub-inbox">
      <SegmentedControl
        options={RANGES.map((item) => ({ value: item.value, label: item.label }))}
        value={range}
        onChange={(value) => setRange(value === 'unread' ? 'unread' : 'all')}
        aria-label="收件箱范围"
      />
      {state.kind === 'loading' && <p className="hub-inbox__hint">正在读取…</p>}
      {state.kind === 'error' && (
        <div className="hub-inbox__error">
          <p className="hub-inbox__error-title">没能读到收件箱</p>
          <pre className="hub-inbox__error-msg">{state.messages.join('\n')}</pre>
          <Button variant="secondary" size="sm" onClick={() => setRound((value) => value + 1)}>
            重试
          </Button>
        </div>
      )}
      {state.kind === 'ok' && state.data.letters.length === 0 && (
        <p className="hub-inbox__hint">{hubInboxEmptyText(range === 'unread')}</p>
      )}
      {state.kind === 'ok' && state.data.letters.length > 0 && (
        <>
          <p className="hub-inbox__summary">{hubInboxSummary(state.data.total, state.data.unread)}</p>
          <ul className="hub-inbox__list" aria-label="站主收到的信">
            {hubLettersNewestFirst(state.data.letters).map((letter) => (
              <HubLetterRow
                key={letter.msg_id}
                letter={letter}
                expanded={expanded.has(letter.msg_id)}
                onToggle={() => toggle(letter.msg_id)}
                taskLabel={hubInboxTaskLabel(letter.task_id)}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
