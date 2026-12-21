// 主任务回合面板与信件/回合切换：切换只隐藏已挂载的区，回合第一次选中时才读取。
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getHubTurns } from '../../api';
import type { Envelope, HubTurn, HubTurnsData } from '../../api';
import { Button, SegmentedControl, Table, type TableColumn } from '../../components';
import {
  HUB_TURNS_LAST,
  hubTurnCarrier,
  hubTurnCost,
  hubTurnOutcome,
  hubTurnStage,
  hubTurnTime,
  hubTurnTokens,
  hubTurnsSummary,
  hubTurnsTruncatedNote,
} from './hub-turns-logic';
import { hubLetterName } from './hub-logic';
import { minutesText } from '../readonly2/logs-hub-metrics-logic';
import { HubReportsPanel } from './hub-ReportsPanel';
import type { HubReportsSection } from './hub-reports-logic';

export type HubTurnsReader = (task: string, last?: number) => Promise<Envelope<HubTurnsData>>;

type State =
  | { kind: 'loading' }
  | { kind: 'error'; messages: string[] }
  | { kind: 'ok'; data: HubTurnsData };

interface TurnRow {
  key: string;
  阶段: string;
  岗位: string;
  开始: string;
  用时: string;
  结局: string;
  花费: string;
  token: ReactNode;
  载体: string;
}

const COLUMNS: readonly TableColumn<TurnRow>[] = [
  { key: '阶段', header: '阶段' },
  { key: '岗位', header: '岗位' },
  { key: '开始', header: '开始' },
  { key: '用时', header: '用时（分钟）', numeric: true },
  { key: '结局', header: '结局' },
  { key: '花费', header: '花费', numeric: true },
  { key: 'token', header: 'token' },
  { key: '载体', header: '载体' },
];

const OPTIONS = [
  { value: 'letters', label: '信件' },
  { value: 'turns', label: '回合' },
  { value: 'oracles', label: '基准测试' },
  { value: 'gates', label: '门禁' },
  { value: 'audits', label: '审核' },
  { value: 'rest', label: '其余' },
];

const MATERIAL_SECTIONS: readonly HubReportsSection[] = ['oracles', 'gates', 'audits', 'rest'];

function tokenCell(turn: HubTurn): ReactNode {
  const tokens = hubTurnTokens(turn);
  if (tokens === null) return '未回报';
  return tokens.map((token, index) => (
    <span key={token.label}>
      {index > 0 && ' · '}
      {token.label} <span className="tt-num">{token.value}</span>
    </span>
  ));
}

function toRows(turns: readonly HubTurn[], minutes: (seconds: number) => string): TurnRow[] {
  return turns.map((turn) => ({
    key: turn.turn_id,
    阶段: hubTurnStage(turn.session_key),
    岗位: hubLetterName(turn.agent),
    开始: hubTurnTime(turn.started_at),
    用时: minutes(turn.seconds),
    结局: hubTurnOutcome(turn),
    花费: hubTurnCost(turn.cost_usd),
    token: tokenCell(turn),
    载体: hubTurnCarrier(turn),
  }));
}

export function HubTurnsPanel({ task, load = getHubTurns }: { task: string; load?: HubTurnsReader }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [round, setRound] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ kind: 'loading' });
    load(task, HUB_TURNS_LAST)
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

  const rows = useMemo(() => state.kind === 'ok' ? toRows(state.data.turns, minutesText) : [], [state]);
  const summary = state.kind === 'ok' ? hubTurnsSummary(state.data.totals) : null;

  return (
    <div className="hub-turns" data-drawer="hub-turns">
      <p className="hub-turns__guide">
        每一次 AI 岗位调用模型执行任务记为一个「回合」，可在此查看各阶段的耗时、Token 用量与费用明细。
      </p>
      {state.kind === 'loading' && <p className="hub-turns__hint">正在读取…</p>}
      {state.kind === 'error' && (
        <div className="hub-turns__error">
          <p className="hub-turns__error-title">没能读到回合</p>
          <pre className="hub-turns__error-msg">{state.messages.join('\n')}</pre>
          <Button variant="secondary" size="sm" onClick={() => setRound((value) => value + 1)}>
            重试
          </Button>
        </div>
      )}
      {state.kind === 'ok' && state.data.turns.length === 0 && <p className="hub-turns__hint">这个主任务还没有回合</p>}
      {state.kind === 'ok' && state.data.turns.length > 0 && (
        <>
          <p className="hub-turns__summary">
            <span className="tt-num">{summary?.turns}</span> 个回合{' · '}
            <span className="tt-num">{summary?.minutes}</span> 分钟{' · '}
            <span className="tt-num">{summary?.cost}</span>{' · '}
            执行端 <span className="tt-num">{summary?.attempts}</span> 个 attempt
          </p>
          {state.data.truncated && <p className="hub-turns__note">{hubTurnsTruncatedNote(state.data.truncated)}</p>}
          <Table aria-label={`${task} 的回合`} columns={COLUMNS} rows={rows} rowKey={(row) => row.key} rowHeight={40} />
        </>
      )}
    </div>
  );
}

export function HubTurnsSwitch({ task, load, children }: { task: string; load?: HubTurnsReader; children: ReactNode }) {
  const [view, setView] = useState<'letters' | 'turns' | 'materials'>('letters');
  const [section, setSection] = useState<HubReportsSection>('oracles');
  const [turnsOpened, setTurnsOpened] = useState(false);
  const [materialsOpened, setMaterialsOpened] = useState(false);
  const changeView = (value: string): void => {
    if (value === 'letters' || value === 'turns') {
      setView(value);
      if (value === 'turns') setTurnsOpened(true);
      return;
    }
    const next = MATERIAL_SECTIONS.find((item) => item === value);
    if (next === undefined) return;
    setView('materials');
    setSection(next);
    setMaterialsOpened(true);
  };
  return (
    <div className="hub-turns-switch">
      <SegmentedControl options={OPTIONS} value={view === 'materials' ? section : view} onChange={changeView} aria-label="信件、回合与材料" />
      <div hidden={view !== 'letters'}>{children}</div>
      <div hidden={view !== 'turns'}>{turnsOpened && <HubTurnsPanel task={task} load={load} />}</div>
      <div hidden={view !== 'materials'}>{materialsOpened && <HubReportsPanel task={task} section={section} />}</div>
    </div>
  );
}
