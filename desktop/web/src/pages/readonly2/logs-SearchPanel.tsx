// 检索页签（合同 D02）：一个表单（检索词、任务、最多条数）加 [检索]；两条校验不通过时不调读取函数；
// 只认最后一次请求，卸载后不写状态。
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Select, TextField } from '../../components';
import type { Envelope, UsageData } from '../../api';
import type { SearchData } from '../../mock/readonly2-search';
import { liveClient } from '../../live/mode';
import { taskOptions } from './logs-logic';
import { SearchResults, type SearchState } from './logs-SearchResults';
import './logs-styles.css';

export type SearchJob = { cancel: () => Promise<boolean> };
export type SearchLogsReader = (q: string, task: string | null, max: number, onJob?: (job: SearchJob) => void) => Promise<Envelope<SearchData>>;

const EMPTY_Q = '先输入要检索的内容';
const BAD_MAX = '最多条数必须是不小于 1 的整数';

function parseMax(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

export function SearchPanel({ usage, searchLogs }: { usage: UsageData; searchLogs: SearchLogsReader }) {
  const [q, setQ] = useState('');
  const [task, setTask] = useState('');
  const [max, setMax] = useState('50');
  const [qError, setQError] = useState<string | undefined>(undefined);
  const [maxError, setMaxError] = useState<string | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [state, setState] = useState<SearchState>({ kind: 'idle' });
  const reqRef = useRef(0);
  const mountedRef = useRef(true);
  const [job, setJob] = useState<SearchJob | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function stopTimer(): void {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  // 卸载后不再写状态、不再涨秒数。挂载时要复位：开发版 StrictMode 把挂载效应跑两遍（setup → cleanup → setup），
  // 只在清理时置 false 的话，检索的回应到了也不写状态（写法同 PageFrame.tsx、useWriteFlow.ts）。
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTimer();
    };
  }, []);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = q.trim();
    const maxValue = parseMax(max);
    const qBad = !trimmed;
    const maxBad = maxValue === null;
    setQError(qBad ? EMPTY_Q : undefined);
    setMaxError(maxBad ? BAD_MAX : undefined);
    if (qBad || maxBad || maxValue === null) return;
    const my = (reqRef.current += 1);
    stopTimer();
    setJob(null);
    setCancelling(false);
    setElapsed(0);
    setPending(true);
    const t0 = Date.now();
    timerRef.current = setInterval(() => {
      if (mountedRef.current) setElapsed(Math.floor((Date.now() - t0) / 1000));
    }, 1000);
    const onJob = (job: SearchJob): void => {
      if (!mountedRef.current || my !== reqRef.current) return;
      setJob(job);
    };
    const request = liveClient() !== null
      ? searchLogs(trimmed, task || null, maxValue, onJob)
      : searchLogs(trimmed, task || null, maxValue);
    request
      .then((env) => {
        if (!mountedRef.current || my !== reqRef.current) return;
        stopTimer();
        setJob(null);
        setPending(false);
        if (env.ok && env.data) {
          setState({ kind: 'ok', q: trimmed, max: maxValue, data: env.data });
        } else {
          setState({ kind: 'error', command: env.command, exit_code: env.exit_code, messages: env.messages });
        }
      })
      .catch(() => {
        if (!mountedRef.current || my !== reqRef.current) return;
        stopTimer();
        setJob(null);
        setPending(false);
        setState({ kind: 'error', command: [], exit_code: 2, messages: [] });
      });
  };

  const onCancel = (): void => {
    const activeJob = job;
    if (!activeJob || !pending || cancelling) return;
    const my = reqRef.current;
    setCancelling(true);
    activeJob.cancel().then((cancelled) => {
      if (!mountedRef.current || my !== reqRef.current) return;
      if (!cancelled) {
        setCancelling(false);
        return;
      }
      reqRef.current += 1;
      stopTimer();
      setJob(null);
      setCancelling(false);
      setPending(false);
      setElapsed(0);
      setState({ kind: 'cancelled' });
    }, () => {
      if (!mountedRef.current || my !== reqRef.current) return;
      setCancelling(false);
    });
  };

  return (
    <div className="r2-search">
      <form className="r2-search__form" onSubmit={onSubmit}>
        <TextField
          className="r2-search__q"
          label="检索"
          aria-keyshortcuts="Control+F"
          help="Python 正则表达式"
          mono
          type="search"
          placeholder="例如 logs[_ ]cat"
          value={q}
          error={qError}
          onChange={(e) => {
            setQ(e.target.value);
            if (qError !== undefined) setQError(undefined);
          }}
        />
        <Select
          className="r2-search__task"
          label="任务"
          options={taskOptions(usage)}
          value={task}
          onChange={(e) => setTask(e.target.value)}
        />
        <TextField
          className="r2-search__max"
          label="最多条数"
          type="number"
          min={1}
          value={max}
          error={maxError}
          onChange={(e) => {
            setMax(e.target.value);
            if (maxError !== undefined) setMaxError(undefined);
          }}
        />
        <Button type="submit" variant="primary" loading={pending} loadingText="正在检索…">
          检索
        </Button>
      </form>
      {pending && (
        <div className="r2-search__progress">
          <span className="r2-search__progress-text">检索中…</span>
          <span className="r2-search__progress-time">已用 {elapsed} 秒</span>
          {job !== null && (
            <Button type="button" variant="secondary" size="sm" loading={cancelling} loadingText="正在取消…" onClick={onCancel}>
              取消
            </Button>
          )}
        </div>
      )}
      <SearchResults state={state} />
    </div>
  );
}
