// 站主收件箱抽屉（合同第 10 步 / B7）：顶部两段切换（全部 / 未读），下面先一行概况，再是最新的在上的信件列表。
// 读取函数作参数，只认最后一次请求，卸载后不写状态（照 ./hub-LettersDrawer 的写法）；信件行复用同一个
// HubLetterRow，主任务号由 ./hub-logic 的纯函数从 task_id 里取。信件正文是不可信内容：只当纯文本渲染，不解析链接、
// Markdown 或 HTML；每次打开由视图重新挂载，所以这里只在挂载与切范围时各读一次，不做轮询。
// 「提问」与「阻塞」的信多一枚 [回信…]：点开是 ./writes/HubReplyDialog 的回信框，回完之后这一行显示「已回信」、
// 抽屉顶部显示最近一次回信的结果，并重读一次收件箱（本会话里记住回过哪些信）。
import { useEffect, useState, type ReactNode } from 'react';
import { Button, SegmentedControl } from '../../components';
import type { Envelope, HubInboxData, HubReplyReceipt } from '../../api';
import { HubLetterRow } from './hub-LettersDrawer';
import {
  hubInboxEmptyText,
  hubInboxSummary,
  hubInboxTaskLabel,
  hubLetterName,
  hubLettersNewestFirst,
  hubReplyAllowed,
  hubReplySentLine,
  hubReplyTaskId,
} from './hub-logic';
import { HubReplyDialog } from '../../writes/HubReplyDialog';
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

/** 正在回哪一封：信件加它的主任务号（内核 --task 只认主任务号）。 */
type Replying = { letter: HubInboxData['letters'][number]; task: string };

export function HubInboxDrawer({ load }: { load: HubInboxReader }) {
  const [range, setRange] = useState<Range>('all');
  const [round, setRound] = useState(0);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set<string>());
  // 本会话里已经回过的信（重读之后这一行仍显示「已回信」）与最近一次回信的结果（不随重读清空）。
  const [replied, setReplied] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [sent, setSent] = useState<HubReplyReceipt | null>(null);
  const [replying, setReplying] = useState<Replying | null>(null);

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

  // 回成功了：记住这封信已回、记下回执、关掉对话框并重读一次收件箱。
  const onSent = (receipt: HubReplyReceipt): void => {
    const current = replying;
    if (current === null) return;
    setReplied((prev) => {
      const next = new Set(prev);
      next.add(current.letter.msg_id);
      return next;
    });
    setSent(receipt);
    setReplying(null);
    setRound((value) => value + 1);
  };

  // 一枚信件行的动作：回过的写「已回信」；能回的给 [回信…]；其余不给。
  const letterAction = (letter: HubInboxData['letters'][number]): ReactNode => {
    if (replied.has(letter.msg_id)) return <span className="hub-letter__replied">已回信</span>;
    if (!hubReplyAllowed(letter)) return undefined;
    const task = hubReplyTaskId(letter.task_id);
    if (task === null) return undefined;
    return (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setReplying({ letter, task })}
        aria-label={`回信给 ${hubLetterName(letter.from)}（${task}）`}
      >
        回信…
      </Button>
    );
  };

  return (
    <div className="hub-inbox" data-drawer="hub-inbox">
      <p className="hub-inbox__guide">
        「站主」就是你自己（项目负责人）。当 AI 岗位遇到需要拍板的问题或卡住阻塞时会给你发信，点击下方「回信…」即可给出指示继续推进。
      </p>
      <SegmentedControl
        options={RANGES.map((item) => ({ value: item.value, label: item.label }))}
        value={range}
        onChange={(value) => setRange(value === 'unread' ? 'unread' : 'all')}
        aria-label="收件箱范围"
      />
      {sent !== null && <p className="hub-inbox__sent">{hubReplySentLine(sent.delivered, sent.audit)}</p>}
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
                action={letterAction(letter)}
              />
            ))}
          </ul>
        </>
      )}
      {replying !== null && (
        <HubReplyDialog letter={replying.letter} task={replying.task} onClose={() => setReplying(null)} onSent={onSent} />
      )}
    </div>
  );
}
