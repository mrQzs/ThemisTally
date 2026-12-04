import { useState } from 'react';
import { Button, Dialog } from '../components';
import type { IntegrationPreview, IntegrationPreviewCheck } from '../api';
import { JobCard } from '../jobs/JobCard';
import { startIntegratePreviewJob } from '../api';
import { startPreviewJob, useIntegratePreviewJob } from '../jobs/integrateStore';
import './integrate-preview.css';

const TOP_KEYS = ['schema_version', 'attempt', 'run_dir', 'contract', 'target', 'base', 'head', 'merge_base', 'landing', 'candidate_tree', 'merged_tree', 'conflicts', 'checks_reused', 'checks', 'modified_by_checks', 'unexpected_files_by_checks', 'ok', 'reasons', 'record'];
const CHECK_KEYS = ['id', 'required', 'status', 'passed', 'seconds', 'log', 'reused_from'];
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function previewOf(value: unknown): IntegrationPreview | null {
  if (!record(value) || value.schema_version !== 'integration-preview.v1' || typeof value.ok !== 'boolean') return null;
  if (!TOP_KEYS.every((key) => key in value) || !Array.isArray(value.checks) || !Array.isArray(value.reasons) || !Array.isArray(value.conflicts)) return null;
  if (!value.checks.every((item) => record(item) && CHECK_KEYS.every((key) => key in item))) return null;
  return value as unknown as IntegrationPreview;
}
const LANDING = { ff: '快进', merge: '合并', 'cherry-pick': '挑' } as const;
function Results({ data }: { data: IntegrationPreview }) {
  return (
    <section className="integrate-result" aria-label="集成预演结果">
      <p className="integrate-result__verdict">{data.ok ? '能落地' : '不能落地'}</p>
      <p>方式：<span>{LANDING[data.landing]}</span></p>
      {!data.ok && <div className="integrate-result__reasons"><h3>没过的原因</h3>{data.reasons.map((reason, index) => <pre key={index}>{reason}</pre>)}</div>}
      {data.conflicts.length > 0 && <div><h3>冲突文件</h3><ul>{data.conflicts.map((path) => <li key={path}>{path}</li>)}</ul></div>}
      <table className="integrate-result__checks" aria-label="预演检查">
        <thead><tr>{['编号', '必需', '结论', '用时', '沿用'].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{data.checks.map((check: IntegrationPreviewCheck) => (
          <tr key={check.id}>
            <td>{check.id}</td><td>{check.required ? '是' : '否'}</td><td>{check.status}</td>
            <td>{check.seconds === null ? '—' : `${check.seconds} 秒`}</td>
            <td title={check.reused_from ?? undefined}>{check.reused_from === null ? '否' : '是'}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}

export function IntegratePreviewAction({ task, attempt }: { task: string; attempt: string }) {
  const { job, elapsedSeconds, createError, creating, cancel } = useIntegratePreviewJob(task, attempt);
  const [open, setOpen] = useState(false);
  const active = creating || (job != null && (job.state === 'queued' || job.state === 'running'));
  const terminal = job != null && (job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out');
  const result = terminal ? previewOf(job?.envelope?.data) : null;
  const confirm = (): void => { void startPreviewJob(task, attempt, () => startIntegratePreviewJob(task, attempt)); };
  return (
    <>
      {!active && <Button variant="ghost" size="sm" aria-label="集成预演" onClick={() => setOpen(true)}>集成预演…</Button>}
      <Dialog open={open} onClose={() => setOpen(false)} title="集成预演" footer={<><Button variant="secondary" onClick={() => setOpen(false)}>取消</Button><Button onClick={confirm}>确认</Button></>}>
        {!active && result === null && job == null && createError == null && <div className="integrate-confirm"><p>只预演，不建分支、不落地。</p><p>可能要排队跑检查，可能要二十分钟以上。</p></div>}
        {(active || (terminal && result === null) || createError != null) && (
          <JobCard title={`集成预演 ${task}/${attempt}`} kind="integrate-preview" timeoutSeconds={10800} job={job} elapsedSeconds={elapsedSeconds} createError={createError} onCancel={cancel} suppressFailure={result !== null}>
            {result !== null && <Results data={result} />}
          </JobCard>
        )}
        {result !== null && <Results data={result} />}
      </Dialog>
    </>
  );
}
