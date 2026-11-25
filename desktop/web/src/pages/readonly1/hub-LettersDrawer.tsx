// 一个主任务的信件抽屉（合同第 12 步 / B6）：最新的在上，正文缺省只显示第一行、可展开。读取函数作参数，只认最后一次
// 请求，卸载后不写状态（照 plugins-PluginDrawer.tsx 的写法）。信件正文是不可信内容：只当纯文本渲染，不解析链接、
// Markdown 或 HTML；纯函数都从 ./hub-logic 引，逻辑不在这里抄一份。
import { useEffect, useState } from 'react';
import { Button, Tag, type TagTone } from '../../components';
import type { Envelope, HubLettersData } from '../../api';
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
          {hubLettersNewestFirst(state.data.letters).map((letter) => {
            const parts = hubLetterBodyParts(letter.body);
            const isOpen = expanded.has(letter.msg_id);
            return (
              <li key={letter.msg_id} className="hub-letter">
                <p className="hub-letter__head">
                  <span className="hub-letter__at tt-num">{hubLetterTime(letter.at, letter.msg_id)}</span>
                  <span className="hub-letter__who">
                    {hubLetterName(letter.from)} → {hubLetterName(letter.to)}
                  </span>
                  {letter.type !== null && <Tag tone={tagTone(hubLetterTypeTone(letter.type))}>{letter.type}</Tag>}
                  <Tag tone="neutral">{hubLetterStage(letter.task_id)}</Tag>
                  {letter.unread && <Tag tone="info">未读</Tag>}
                </p>
                <p className="hub-letter__first">{parts.first}</p>
                {parts.rest !== '' && (
                  <>
                    {isOpen && <p className="hub-letter__rest">{parts.rest}</p>}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={isOpen}
                      onClick={() => toggle(letter.msg_id)}
                    >
                      {isOpen ? '收起' : '展开'}
                    </Button>
                  </>
                )}
                {letter.body_truncated && <p className="hub-letters__hint">{hubLetterTruncatedNote(letter.body_truncated)}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
