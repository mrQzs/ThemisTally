// 一个主任务的信件抽屉（合同第 12 步 / B6）：最新的在上，正文缺省只显示第一行、可展开。读取函数作参数，只认最后一次
// 请求，卸载后不写状态（照 plugins-PluginDrawer.tsx 的写法）。信件正文是不可信内容：只当纯文本渲染，不解析链接、
// Markdown 或 HTML；纯函数都从 ./hub-logic 引，逻辑不在这里抄一份。一封信的那一段 <li> 抽成同文件导出的
// HubLetterRow：站主收件箱抽屉（./hub-InboxDrawer）复用同一段，展开状态（Set）仍由各自的父组件持有。
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Tag, type TagTone } from '../../components';
import type { Envelope, HubLetter, HubLettersData } from '../../api';
import {
  hubLetterBodyParts,
  hubLetterName,
  hubLetterStage,
  hubLetterTime,
  hubLetterTruncatedNote,
  hubLetterTypeTone,
  hubLettersNewestFirst,
  type HubTone,
} from './hub-logic';
import './hub-styles.css';

export type HubLettersReader = (task: string) => Promise<Envelope<HubLettersData>>;

type State =
  | { kind: 'loading' }
  | { kind: 'error'; messages: string[] }
  | { kind: 'ok'; data: HubLettersData };

/** 纯函数给的色调到组件库 Tag 的色调：none 归 neutral（Tag 没有这一档）。 */
function tagTone(tone: HubTone): TagTone {
  return tone === 'none' ? 'neutral' : tone;
}

/**
 * 一封信：头一行（时刻、发信人 → 收信人、类型标签、事由标签与未读标签）加正文（缺省只第一行，可展开）。展开状态由
 * 父组件持有；taskLabel 给了就在事由标签后面再挂一枚主任务号（站主收件箱用），没给就不挂——两个抽屉的 DOM 只差这一枚。
 * action 给了就挂在 <li> 的最后一个子节点（站主收件箱的 [回信…] 与「已回信」用），没给时这一行逐字不变。
 */
export function HubLetterRow({ letter, expanded, onToggle, taskLabel, action }: { letter: HubLetter; expanded: boolean; onToggle: () => void; taskLabel?: string | null; action?: ReactNode }) {
  const parts = hubLetterBodyParts(letter.body);
  return (
    <li className="hub-letter">
      <p className="hub-letter__head">
        <span className="hub-letter__at tt-num">{hubLetterTime(letter.at, letter.msg_id)}</span>
        <span className="hub-letter__who">
          {hubLetterName(letter.from)} → {hubLetterName(letter.to)}
        </span>
        {letter.type !== null && <Tag tone={tagTone(hubLetterTypeTone(letter.type))}>{letter.type}</Tag>}
        <Tag tone="neutral">{hubLetterStage(letter.task_id)}</Tag>
        {taskLabel !== undefined && taskLabel !== null && <Tag tone="neutral">{taskLabel}</Tag>}
        {letter.unread && <Tag tone="info">未读</Tag>}
      </p>
      <p className="hub-letter__first">{parts.first}</p>
      {parts.rest !== '' && (
        <>
          {expanded && <p className="hub-letter__rest">{parts.rest}</p>}
          <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={onToggle}>
            {expanded ? '收起' : '展开'}
          </Button>
        </>
      )}
      {letter.body_truncated && <p className="hub-letters__hint">{hubLetterTruncatedNote(letter.body_truncated)}</p>}
      {action}
    </li>
  );
}

export function HubLettersDrawer({ task, title, load }: { task: string; title: string | null; load: HubLettersReader }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [round, setRound] = useState(0);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set<string>());

  // 打开、换任务或点「重试」时重新读取；只认最后一次请求，卸载后不写状态。
  useEffect(() => {
    let alive = true;
    setState({ kind: 'loading' });
    load(task)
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
  }, [task, load, round]);

  const toggle = (msgId: string): void => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  const listLabel = title === null ? `${task} 的信件` : `${task} ${title} 的信件`;

  return (
    <div className="hub-letters" data-drawer="hub-letters">
      <p className="hub-letters__guide">
        这里按时间从新到旧记录各 AI 岗位之间的工作交接信件；每封默认显示第一行摘要，点「展开」可阅读全文。
      </p>
      {state.kind === 'loading' && <p className="hub-letters__hint">正在读取…</p>}
      {state.kind === 'error' && (
        <div className="hub-letters__error">
          <p className="hub-letters__error-title">没能读到信件</p>
          <pre className="hub-letters__error-msg">{state.messages.join('\n')}</pre>
          <Button variant="secondary" size="sm" onClick={() => setRound((value) => value + 1)}>
            重试
          </Button>
        </div>
      )}
      {state.kind === 'ok' && state.data.letters.length === 0 && <p className="hub-letters__hint">这个主任务还没有信</p>}
      {state.kind === 'ok' && state.data.letters.length > 0 && (
        <ul className="hub-letters__list" aria-label={listLabel}>
          {hubLettersNewestFirst(state.data.letters).map((letter) => (
            <HubLetterRow
              key={letter.msg_id}
              letter={letter}
              expanded={expanded.has(letter.msg_id)}
              onToggle={() => toggle(letter.msg_id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
