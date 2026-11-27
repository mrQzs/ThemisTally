// 七端各岗位一节（合同步骤 5 / D02–D06）：接在「按模型」之后，自己读一次 GET /api/v1/hub/metrics，给出合计行、
// 「按岗位」表与默认收起的「按主任务」表；读取中、出错（带 [重试]）与空态都有，这一节出错时上面的执行端卡与两张旧表照常显示。
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Button, Table, type TableColumn } from '../../components';
import type { Envelope, HubMetricsAgent, HubMetricsData, HubMetricsTask } from '../../api';
import { hubLetterName } from '../readonly1/hub-logic';
import { costText, countText, minutesText, totalCostText } from './logs-hub-metrics-logic';
import './logs-styles.css';

export type HubMetricsReader = () => Promise<Envelope<HubMetricsData>>;

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; exitCode: number; messages: string[] }
  | { kind: 'ok'; data: HubMetricsData };

interface PostRow {
  key: string;
  post: string;
  turns: string;
  minutes: string;
  cost: string;
  prompt: string;
  cache: string;
  output: string;
  refusals: string;
}

// 「按岗位」表：首列「岗位」不是数字列，其余 7 列都是数字列（花费格写「未回报」时也带 tt-num，类按列位置加）。
const POST_COLUMNS: readonly TableColumn<PostRow>[] = [
  { key: 'post', header: '岗位' },
  { key: 'turns', header: '回合', numeric: true },
  { key: 'minutes', header: '分钟', numeric: true },
  { key: 'cost', header: '花费', numeric: true },
  { key: 'prompt', header: '读上下文 token', numeric: true },
  { key: 'cache', header: '其中缓存读', numeric: true },
  { key: 'output', header: '输出 token', numeric: true },
  { key: 'refusals', header: '交差退回', numeric: true },
];

interface TaskRow {
  key: string;
  task: string;
  turns: string;
  minutes: string;
  cost: string;
  attempts: string;
  execMinutes: string;
}

// 「按主任务」表：首列「主任务」不是数字列，其余 5 列都是数字列。
const TASK_COLUMNS: readonly TableColumn<TaskRow>[] = [
  { key: 'task', header: '主任务' },
  { key: 'turns', header: '回合', numeric: true },
  { key: 'minutes', header: '分钟', numeric: true },
  { key: 'cost', header: '花费', numeric: true },
  { key: 'attempts', header: '执行端 attempt', numeric: true },
  { key: 'execMinutes', header: '执行端分钟', numeric: true },
];

function postRows(data: HubMetricsData): PostRow[] {
  return data.agents.map((a: HubMetricsAgent, i: number) => ({
    key: `${a.agent}/${i}`,
    post: hubLetterName(a.agent),
    turns: countText(a.turns),
    minutes: minutesText(a.seconds),
    cost: costText(a.cost_usd),
    prompt: countText(a.prompt_tokens),
    cache: countText(a.cache_read_tokens),
    output: countText(a.output_tokens),
    refusals: countText(a.deliver_refusals),
  }));
}

function taskRows(data: HubMetricsData): TaskRow[] {
  return data.tasks.map((t: HubMetricsTask, i: number) => ({
    key: `${t.task}/${i}`,
    task: t.task,
    turns: countText(t.turns),
    minutes: minutesText(t.seconds),
    cost: costText(t.cost_usd),
    attempts: countText(t.exec_attempts),
    execMinutes: minutesText(t.exec_seconds),
  }));
}

/** 空态判定：一个工人都没有，或合计回合为 0。 */
function noTurns(data: HubMetricsData): boolean {
  return data.totals.turns === 0 || data.agents.length === 0;
}

export function HubMetricsSection({ reader }: { reader: HubMetricsReader }) {
  const titleId = useId();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [open, setOpen] = useState(false);
  const reqRef = useRef(0);
  const mountedRef = useRef(true);

  // 挂载时读一次；「重试」是新的一次请求，只认最后一次（序号递增，旧回包丢掉）。
  const load = useCallback(() => {
    const my = (reqRef.current += 1);
    setState({ kind: 'loading' });
    reader()
      .then((env) => {
        if (!mountedRef.current || my !== reqRef.current) return;
        setState(env.ok && env.data != null
          ? { kind: 'ok', data: env.data }
          : { kind: 'error', exitCode: env.exit_code ?? 2, messages: env.messages });
      })
      .catch(() => {
        if (!mountedRef.current || my !== reqRef.current) return;
        setState({ kind: 'error', exitCode: 2, messages: [] });
      });
  }, [reader]);

  // 卸载后不写状态。setup 里先把 mountedRef.current 复位成 true、cleanup 里再置成 false（照 shell/PageFrame.tsx:69-74）：
  // main.tsx 套着 StrictMode，React 18 开发版把效应跑两遍（setup → cleanup → setup），只在 cleanup 里置 false 的写法
  // 过了第一遍 cleanup 就复位不回来，挂载那次读的回包会被丢掉，这一节就永远停在「正在读取…」。
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const data = state.kind === 'ok' ? state.data : null;

  return (
    <section className="r2-card" aria-labelledby={titleId}>
      <h2 id={titleId} className="r2-usage__heading">七端各岗位</h2>
      {state.kind === 'loading' && <p className="r2-dim">正在读取…</p>}
      {state.kind === 'error' && (
        <div className="r2-usage__posts-error">
          <p className="r2-dim">没能读到七端各岗位：命令（config hub metrics --json）返回退出码 {state.exitCode}。</p>
          <pre className="r2-usage__posts-error-msg">{state.messages.join('\n')}</pre>
          <Button variant="secondary" size="sm" onClick={load}>重试</Button>
        </div>
      )}
      {data !== null && (noTurns(data) ? (
        <p className="r2-dim">这个仓库还没有七端的回合</p>
      ) : (
        <>
          <p className="r2-usage__posts-total">
            <span className="tt-num">{countText(data.totals.turns)}</span> 个回合{' · '}
            <span className="tt-num">{minutesText(data.totals.seconds)}</span> 分钟{' · '}
            <span className="tt-num">{totalCostText(data.totals.cost_usd, data.totals.cost_turns, data.totals.turns)}</span>{' · '}
            执行端 <span className="tt-num">{countText(data.totals.exec_attempts)}</span> 个 attempt
          </p>
          <Table
            className="r2-usage__posts"
            columns={POST_COLUMNS}
            rows={postRows(data)}
            rowKey={(r) => r.key}
            rowHeight={40}
            aria-label="七端各岗位的用量"
          />
          <Button className="r2-usage__posts-toggle" variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            按主任务 {data.tasks.length} 个
          </Button>
          {open && (
            <Table
              className="r2-usage__posts-tasks"
              columns={TASK_COLUMNS}
              rows={taskRows(data)}
              rowKey={(r) => r.key}
              rowHeight={40}
              aria-label="按主任务的七端用量"
            />
          )}
        </>
      ))}
    </section>
  );
}
