import { useEffect, useState } from 'react';
import { getHubReports } from '../../api';
import type { Envelope, HubReportsData, HubReportsMutation, HubReportsMutationResult, HubReportsOracle, HubReportsStage } from '../../api';
import { Button, Table, type TableColumn } from '../../components';
import {
  hubReportsCount,
  hubReportsHistoryNote,
  hubReportsMoment,
  hubReportsMutationStatus,
  hubReportsOracleLabel,
  hubReportsSectionTitle,
  hubReportsShortCommit,
  hubReportsStageSuffixes,
  hubReportsStageTitle,
  hubReportsTruncatedNote,
  type HubReportsSection,
} from './hub-reports-logic';
import './hub-reports.css';

export type HubReportsReader = (task: string) => Promise<Envelope<HubReportsData>>;

type State =
  | { kind: 'loading' }
  | { kind: 'error'; messages: string[] }
  | { kind: 'ok'; data: HubReportsData };

interface OracleRow {
  key: string;
  版本: string;
  提交: string;
  时刻: string;
  门禁文件: string;
}

interface MutationRow {
  key: string;
  编号: string;
  名字: string;
  结果: string;
}

const ORACLE_COLUMNS: readonly TableColumn<OracleRow>[] = [
  { key: '版本', header: '版本' },
  { key: '提交', header: '提交', mono: true },
  { key: '时刻', header: '时刻' },
  { key: '门禁文件', header: '门禁文件' },
];

const MUTATION_COLUMNS: readonly TableColumn<MutationRow>[] = [
  { key: '编号', header: '编号' },
  { key: '名字', header: '名字' },
  { key: '结果', header: '结果' },
];

function OracleTable({ task, oracles }: { task: string; oracles: HubReportsOracle[] }) {
  if (oracles.length === 0) return <p className="hub-reports__hint">这个主任务还没有基准测试</p>;
  const rows = oracles.map((oracle) => ({
    key: `${oracle.ref}:${oracle.version}`,
    版本: hubReportsOracleLabel(oracle.ref, oracle.version),
    提交: hubReportsShortCommit(oracle.commit),
    时刻: hubReportsMoment(oracle.committed_at),
    门禁文件: oracle.gate_file,
  }));
  return <Table aria-label={`${task} 的基准测试`} columns={ORACLE_COLUMNS} rows={rows} rowKey={(row) => row.key} rowHeight={40} />;
}

function MutationTable({ task, mutation }: { task: string; mutation: HubReportsMutation | null }) {
  if (mutation === null || mutation.results.length === 0) return <p className="hub-reports__hint">没有变异记录</p>;
  const rows: MutationRow[] = mutation.results.map((result: HubReportsMutationResult, index) => ({
    key: `${result.id ?? '—'}:${index}`,
    编号: result.id ?? '—',
    名字: result.name ?? '—',
    结果: hubReportsMutationStatus(result.status),
  }));
  return (
    <div className="hub-reports__mutations">
      <p className="hub-reports__note">
        抓住 {hubReportsCount(mutation.caught)} · 漏掉 {hubReportsCount(mutation.missed)} · 跳过 {hubReportsCount(mutation.skipped)} · 出错 {hubReportsCount(mutation.error)}
      </p>
      <Table aria-label={`${task} 的变异记录`} columns={MUTATION_COLUMNS} rows={rows} rowKey={(row) => row.key} rowHeight={40} />
    </div>
  );
}

function ReportText({ report }: { report: NonNullable<HubReportsStage['report']> }) {
  return (
    <>
      <pre className="hub-reports__report">{report.text}</pre>
      {report.truncated && <p className="hub-reports__note">{hubReportsTruncatedNote(report.bytes)}</p>}
    </>
  );
}

function ReportsStage({ stage, task, postGate = false }: { stage: HubReportsStage; task: string; postGate?: boolean }) {
  if (!stage.exists) return (
    <section className="hub-reports__stage">
      <h3 className="hub-reports__stage-title">{hubReportsStageTitle(stage)}</h3>
      <p className="hub-reports__hint">这个阶段没有材料</p>
    </section>
  );
  return (
    <section className="hub-reports__stage">
      <h3 className="hub-reports__stage-title">{hubReportsStageTitle(stage)}</h3>
      {stage.report === null ? <p className="hub-reports__hint">这个阶段没有报告</p> : <ReportText report={stage.report} />}
      {stage.report_history > 0 && <p className="hub-reports__note">{hubReportsHistoryNote(stage.report_history)}</p>}
      {(stage.files.length > 0 || stage.evidence.length > 0) && (
        <div className="hub-reports__files">
          {stage.files.length > 0 && (
            <div>
              <h4>文件</h4>
              <ul>{stage.files.map((file) => <li key={file.name}>{file.name}（{file.bytes} 字节）</li>)}</ul>
            </div>
          )}
          {stage.evidence.length > 0 && (
            <div>
              <h4>证据</h4>
              <ul>{stage.evidence.map((item) => <li key={item.path}>{item.path}（{item.bytes} 字节）</li>)}</ul>
            </div>
          )}
        </div>
      )}
      {postGate && <MutationTable task={task} mutation={stage.mutation} />}
    </section>
  );
}

function ReportsBody({ task, section, data }: { task: string; section: HubReportsSection; data: HubReportsData }) {
  if (section === 'oracles') return <div className="hub-reports__section"><h3 className="hub-reports__stage-title">{hubReportsSectionTitle(section)}</h3><OracleTable task={task} oracles={data.oracles} /></div>;
  if (section === 'rest') {
    const stages = hubReportsStageSuffixes(section).map((suffix) => data.stages.find((stage) => stage.stage === `${task}-${suffix}`)).filter((stage): stage is HubReportsStage => stage !== undefined);
    return (
      <div className="hub-reports__section">
        {stages.map((stage) => <ReportsStage key={stage.stage} stage={stage} task={task} />)}
        <ReportsStage task={task} stage={data.coordinator ?? {
          stage: task, worker: 'womovie-c8', exists: false, report: null, state: null, report_history: 0, files: [], evidence: [], mutation: null,
        }} />
      </div>
    );
  }
  const suffixes = hubReportsStageSuffixes(section);
  return (
    <div className="hub-reports__section">
      {suffixes.map((suffix, index) => {
        const stage = data.stages.find((item) => item.stage === `${task}-${suffix}`);
        if (stage === undefined) return null;
        return <ReportsStage key={stage.stage} stage={stage} task={task} postGate={section === 'gates' && index === 1} />;
      })}
    </div>
  );
}

export function HubReportsPanel({ task, section, load = getHubReports }: { task: string; section: HubReportsSection; load?: HubReportsReader }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [round, setRound] = useState(0);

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
    return () => { alive = false; };
  }, [task, load, round]);

  return (
    <div className="hub-reports" data-drawer="hub-reports">
      {state.kind === 'loading' && <p className="hub-reports__hint">正在读取…</p>}
      {state.kind === 'error' && (
        <div className="hub-reports__error">
          <p className="hub-reports__error-title">没能读到材料</p>
          <pre className="hub-reports__error-msg">{state.messages.join('\n')}</pre>
          <Button variant="secondary" size="sm" onClick={() => setRound((value) => value + 1)}>重试</Button>
        </div>
      )}
      {state.kind === 'ok' && <ReportsBody task={task} section={section} data={state.data} />}
    </div>
  );
}
