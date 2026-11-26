// 事件页签（合同第 4 节）：LogFollow 带过滤框与跟随开关。真实模式自己跟随服务长出行（follow=1 串行轮询），
// 已结束时跟随禁用、只读已有的一屏；夹具模式由 tasks-live 按 1000ms 模拟追加，陈列页行为不变。
import { useCallback, useEffect, useRef, useState } from 'react';
import { LogFollow, copyText, type CopyResult } from '../../components';
import { CopyNote } from '../../components/CopyNote';
import type { ViewerPage } from '../../components/evidence/viewerLines';
import { followFile } from '../../api';
import type { StatusData } from '../../api';
import { FileReadNote, ReadErrorNote, toViewerPage, useFilePages, type ReadFailure } from './common-FileReader';
import { readAttemptFile } from './tasks-data';
import { subscribeMockEvents } from '../../mock/tasks-live';
import { groupOfState } from '../../shell/attemptGroups';
import { attemptSeg } from './tasks-model';
import { liveClient } from '../../live/mode';
import { useLiveStatus } from '../../live/useLiveStatus';
import { keepRecent, startFileFollow, type FileFollowHandle } from '../../live/fileFollow';
import './tasks-tabs.css';

/** 跟随禁用的原因：attempt 已结束，没有新事件。 */
const ENDED_REASON = 'attempt 已结束，没有新事件';
/** 跟随最终失败（连续 5 次没读到）时写在上方的原因。 */
const STOPPED_REASON = '跟随已停止：连续 5 次没能读到 events.jsonl';
/** 按整页丢最旧之后标题上的说明。 */
const TRIMMED_TITLE = 'events.jsonl（只留最近约 2 MB）';
/** 跟随累积的字符上限：约 2 MB。 */
const MAX_KEEP_CHARS = 2000000;
/** 没有推送时的稳定空行表：useLiveStatus 的 initial 每次渲染都得是同一个引用，基线比较才成立。 */
const NO_PUSH_ROWS: StatusData = [];

export interface TabEventsProps {
  task: string;
  attempt: string;
  /** attempt 的状态（status 行优先，取不到用 logs show 的）。 */
  state: string;
}

/** 四态（运行中）：前三个走分组，PREPARED 不在任何组，另写单值比较。 */
function inFourStates(state: string): boolean {
  return groupOfState(state) === 'running' || state === 'PREPARED';
}

export function TabEvents({ task, attempt, state }: TabEventsProps) {
  const live = liveClient() !== null;
  // 分支挂载时定一次，之后不变：真实模式跟随服务，夹具模式分页加模拟追加。
  const [follow] = useState(live);
  if (!follow) return <PagedEvents task={task} attempt={attempt} state={state} />;
  return <FollowEvents task={task} attempt={attempt} state={state} />;
}

/** 夹具模式的页签：首屏读一页，运行中由 tasks-live 模拟追加（行为逐字保留）。 */
function PagedEvents({ task, attempt, state }: TabEventsProps) {
  // read 的身份要稳定：useFilePages 的读取 effect 拿它当依赖，每次渲染都换新引用会一环接一环地重读。
  const read = useCallback(
    (cursor?: string) => readAttemptFile(task, attempt, 'events.jsonl', cursor),
    [task, attempt],
  );
  const file = useFilePages(read);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  const running = groupOfState(state) === 'running';
  const pagesRef = useRef<readonly ViewerPage[]>(file.pages);
  pagesRef.current = file.pages;
  const appendRef = useRef(file.append);
  appendRef.current = file.append;
  const nextNRef = useRef(0);

  // 运行中的 attempt：由 tasks-live 按 1000ms 的节奏往后追加；切走页签或卸载时取消，不留下挂起的计时器。
  // 行号在本回调里自己往下数（不依赖渲染时的 pages）：一次 advance 里可能连 ticks 好几次，
  // 渲染还没发生，靠 pagesRef 会算出重复的行号、行数不涨。
  useEffect(() => {
    if (!running) return undefined;
    return subscribeMockEvents(task, attempt, (lines) => {
      if (nextNRef.current === 0) {
        let max = 0;
        for (const page of pagesRef.current) {
          if (page.mode !== 'jsonl') continue;
          for (const line of page.lines) if (line.n > max) max = line.n;
        }
        nextNRef.current = max + 1;
      }
      const start = nextNRef.current;
      nextNRef.current = start + lines.length;
      appendRef.current({ mode: 'jsonl', lines: lines.map((line, i) => ({ n: start + i, text: line.text })) });
    });
  }, [task, attempt, running]);

  if (file.status === 'error') return <FileReadNote path="events.jsonl" read={file} />;
  return (
    <div className="tasks-tab">
      <LogFollow
        title="events.jsonl"
        pages={file.pages}
        hasMore={file.hasMore}
        onLoadMore={file.loadMore}
        loadingMore={file.loadingMore}
        onCopy={(text) => {
          void copyText(text).then(setCopy);
        }}
        followDisabledReason={running ? undefined : ENDED_REASON}
      />
      <CopyNote result={copy} />
    </div>
  );
}

/** 真实模式的页签：跟随服务的事件流；离开运行中补读一次末尾，之后不再有自动请求。 */
function FollowEvents({ task, attempt, state }: TabEventsProps) {
  // 推送里这个 attempt 的最新状态（推送内容要自己取，订阅的监听器没有参数）。
  // 事件流是壳级单例，getStatus 里可能驻留着别的页签、上一回流的旧 status，所以只认挂载之后
  // 变过的值：拿挂载那一刻的值当基线，之后变了才算这一处，挂载前的残留不判这一处。
  const pushedNow = useLiveStatus(NO_PUSH_ROWS);
  const [pushed, setPushed] = useState<StatusData>(NO_PUSH_ROWS);
  const [copy, setCopy] = useState<CopyResult | null>(null);
  const pushedBaseline = useRef(pushedNow);
  useEffect(() => {
    if (pushedNow !== pushedBaseline.current) setPushed(pushedNow);
  }, [pushedNow]);
  const [pages, setPages] = useState<ViewerPage[]>([]);
  const [atTail, setAtTail] = useState(true);
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  const [final, setFinal] = useState(false);
  const [trimmed, setTrimmed] = useState(false);
  const pagesRef = useRef<ViewerPage[]>([]);
  const followRef = useRef<FileFollowHandle | null>(null);
  const finishedRef = useRef(false);
  // 挂载时在不在四态，定一次：不在就只读一屏，不启动跟随（要重新跟随得重挂载页签）。
  const [followAtMount] = useState(inFourStates(state));

  const pushedRow = pushed.find((row) => row.task_id === task && attemptSeg(row.attempt) === attempt);
  // 两处都要在四态里才算活动：任一处已知且不在四态就不活动；推送里没有这一行就不看这一处。
  const active = inFourStates(state) && (pushedRow === undefined || inFourStates(pushedRow.state));
  const following = followAtMount && active && !final;
  const followingRef = useRef(following);
  followingRef.current = following;

  const read = (cursor: string | null, follow: boolean) =>
    followFile(task, attempt, 'events.jsonl', cursor ?? undefined, follow).then((reply) => {
      // 失败分类照跟随链：ok 为假或没有 data 都算这一次没读到；还没读到过任何一页时才打扰。
      if ((!reply.body.ok || reply.body.data == null) && pagesRef.current.length === 0) {
        setFailure({ command: reply.body.command, exit_code: reply.body.exit_code, messages: reply.body.messages });
      }
      return reply;
    });

  // 挂载时在四态：启动跟随链（立即读第一页，之后按 poll_after_ms 串行轮询）。
  useEffect(() => {
    if (!followAtMount) return undefined;
    const handle = startFileFollow({
      read,
      onPage: (page, info) => {
        // 空页没有行可显示，不追加；只把「到尾了吗」记下来（hasMore 照它算）。
        if (page.mode === 'jsonl' && page.lines.length > 0) {
          const next = keepRecent([...pagesRef.current, page], MAX_KEEP_CHARS);
          if (next.length < pagesRef.current.length + 1) setTrimmed(true);
          pagesRef.current = next;
          setPages(next);
        }
        setAtTail(info.atTail);
        setFailure(null);
      },
      onReset: () => {
        pagesRef.current = [];
        setPages([]);
        setAtTail(true);
      },
      onFailure: (f) => {
        setFinal(true);
        setFailure({ command: [], exit_code: null, messages: f.messages });
      },
    });
    followRef.current = handle;
    return () => {
      handle.stop();
      followRef.current = null;
    };
  }, [task, attempt, followAtMount]);

  // 活动中变成不在四态（props 或推送）：补读一次不带 follow 的末尾，之后没有任何自动请求。
  useEffect(() => {
    if (!followAtMount || active || finishedRef.current) return undefined;
    finishedRef.current = true;
    followRef.current?.finish();
    return undefined;
  }, [active, followAtMount]);

  // 挂载时已结束：恰好一次不带 follow 的读，之后不再有任何请求（与桩模式的首屏一致）。
  useEffect(() => {
    if (followAtMount) return undefined;
    let alive = true;
    followFile(task, attempt, 'events.jsonl', undefined, false).then((reply) => {
      if (!alive) return;
      if (reply.body.ok && reply.body.data != null) {
        pagesRef.current = [toViewerPage(reply.body.data)];
        setPages(pagesRef.current);
        setAtTail(true);
        setFailure(null);
      } else {
        setFailure({ command: reply.body.command, exit_code: reply.body.exit_code, messages: reply.body.messages });
      }
    });
    return () => {
      alive = false;
    };
  }, [task, attempt, followAtMount]);

  const title = trimmed ? TRIMMED_TITLE : 'events.jsonl';
  const disabledReason = !active ? ENDED_REASON : final ? STOPPED_REASON : undefined;
  const note = <ReadErrorNote path="events.jsonl" failure={failure as ReadFailure} />;

  return (
    <div className="tasks-tab">
      {failure !== null ? note : null}
      <LogFollow
        title={title}
        pages={pages}
        hasMore={!atTail}
        onLoadMore={() => {
          const handle = followRef.current;
          if (handle === null) return;
          // 活动中等于立即读下一页（带 follow），离开运行中之后一次一页、不带 follow。
          if (followingRef.current) handle.readNow();
          else handle.loadMore();
        }}
        loadingMore={false}
        onCopy={(text) => {
          void copyText(text).then(setCopy);
        }}
        followDisabledReason={disabledReason}
      />
      <CopyNote result={copy} />
    </div>
  );
}
