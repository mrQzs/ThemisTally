import { useEffect, useState } from 'react';
import { Banner, Button, Checkbox, Dialog, Tag, TextField } from '../components';
import {
  cancelJob,
  getJob,
  startIntegrate,
  startIntegratePreviewJob,
  type IntegrationPreview,
  type IntegrationPreviewCheck,
  type JobView,
} from '../api';
import { JobCard } from '../jobs/JobCard';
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

function formalJobActive(job: JobView | null): boolean {
  return job !== null && (job.state === 'queued' || job.state === 'running');
}

function formalStateLabel(state: JobView['state']): string {
  if (state === 'queued') return '排队中';
  if (state === 'running') return '集成执行中';
  if (state === 'succeeded') return '已集成落地';
  if (state === 'cancelled') return '已取消';
  if (state === 'timed_out') return '执行超时';
  return '集成失败';
}

function formalStateTone(state: JobView['state']): 'neutral' | 'success' | 'attention' | 'danger' {
  if (state === 'succeeded') return 'success';
  if (state === 'queued' || state === 'running') return 'attention';
  if (state === 'failed' || state === 'timed_out') return 'danger';
  return 'neutral';
}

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

  const [formalOpen, setFormalOpen] = useState(false);
  const [formalConfirmed, setFormalConfirmed] = useState(false);
  const [formalName, setFormalName] = useState('');
  const [formalRecheck, setFormalRecheck] = useState(false);
  const [formalStarting, setFormalStarting] = useState(false);
  const [formalJob, setFormalJob] = useState<JobView | null>(null);
  const [formalError, setFormalError] = useState<string | null>(null);

  const active = creating || (job != null && (job.state === 'queued' || job.state === 'running'));
  const terminal = job != null && (job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out');
  const result = terminal ? previewOf(job?.envelope?.data) : null;
  const formalActive = formalStarting || formalJobActive(formalJob);
  const targetRef = `${task}/${attempt}`;

  useEffect(() => {
    if (!formalJob || !formalJobActive(formalJob)) return;
    let alive = true;
    const jobId = formalJob.id;
    const timer = setInterval(() => {
      void getJob(jobId).then(
        (res) => {
          if (!alive) return;
          if (res.status === 200 && res.body.ok && res.body.data) {
            const next = res.body.data;
            setFormalJob(next);
            if (!formalJobActive(next) && (next.state === 'failed' || next.state === 'timed_out')) {
              setFormalError(next.envelope?.messages[0] ?? next.reason ?? '正式集成执行失败');
            }
          }
        },
        () => {
          // 瞬时轮询错误等待下一次
        },
      );
    }, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [formalJob]);

  const confirm = (): void => { void startPreviewJob(task, attempt, () => startIntegratePreviewJob(task, attempt)); };

  const openFormalDialog = () => {
    setFormalConfirmed(false);
    setFormalError(null);
    setOpen(false);
    setFormalOpen(true);
  };

  const onConfirmFormal = async () => {
    setFormalStarting(true);
    setFormalError(null);
    try {
      const res = await startIntegrate(task, attempt, {
        confirm_target: targetRef,
        ...(formalName.trim() !== '' ? { name: formalName.trim() } : {}),
        ...(formalRecheck ? { recheck: true } : {}),
      });
      if (res.status === 201 && res.body.ok && res.body.data) {
        setFormalJob(res.body.data);
      } else {
        setFormalError(res.body.messages[0] ?? (res.body.output.join('\n') || '启动正式集成失败'));
      }
    } catch {
      setFormalError('启动正式集成失败：服务没有回应');
    } finally {
      setFormalStarting(false);
    }
  };

  const onCancelFormal = async () => {
    if (!formalJob) return;
    try {
      const res = await cancelJob(formalJob.id);
      if (res.status === 200 && res.body.ok && res.body.data) {
        setFormalJob(res.body.data);
      }
    } catch {
      setFormalError('取消集成作业失败');
    }
  };

  return (
    <>
      {!active && <Button variant="ghost" size="sm" aria-label="集成预演" onClick={() => setOpen(true)}>集成预演…</Button>}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="集成预演"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>取消</Button>
            {result?.ok === true && (
              <Button variant="danger" onClick={openFormalDialog}>
                正式集成落地…
              </Button>
            )}
            <Button disabled={active} onClick={confirm}>{terminal ? '重新预演' : '确认'}</Button>
          </>
        }
      >
        {!active && result === null && job == null && createError == null && <div className="integrate-confirm"><p>只预演，不建分支、不落地。</p><p>可能要排队跑检查，可能要二十分钟以上。</p></div>}
        {(active || (terminal && result === null) || createError != null) && (
          <JobCard title={`集成预演 ${task}/${attempt}`} kind="integrate-preview" timeoutSeconds={10800} job={job} elapsedSeconds={elapsedSeconds} createError={createError} onCancel={cancel} suppressFailure={result !== null}>
            {result !== null && <Results data={result} />}
          </JobCard>
        )}
        {result !== null && <Results data={result} />}
      </Dialog>

      <Dialog
        open={formalOpen}
        onClose={() => !formalActive && setFormalOpen(false)}
        dismissible={!formalActive}
        title="确认集成落地"
        footer={
          <>
            <Button variant="secondary" disabled={formalActive} onClick={() => setFormalOpen(false)}>
              关闭
            </Button>
            {formalJobActive(formalJob) ? (
              <Button variant="danger" onClick={() => void onCancelFormal()}>
                取消集成
              </Button>
            ) : (
              <Button
                variant="danger"
                disabled={formalActive || !formalConfirmed}
                onClick={() => void onConfirmFormal()}
              >
                {formalStarting ? '正在启动…' : '确认集成落地'}
              </Button>
            )}
          </>
        }
      >
        <div className="integrate-formal">
          <Banner tone="warning">
            高风险操作：将把 {targetRef} 正式集成到目标分支（{result?.target ?? '主分支'}）。请确认预演结果无误。
          </Banner>
          {formalError && <Banner tone="danger">{formalError}</Banner>}
          <TextField
            label="集成分支名称（可选，--name）"
            mono
            value={formalName}
            disabled={formalActive}
            onChange={(e) => setFormalName(e.target.value)}
            placeholder="留空则使用默认分支名"
          />
          <Checkbox
            label="落地前重新运行完整核验（--recheck）"
            checked={formalRecheck}
            disabled={formalActive}
            onChange={(checked) => setFormalRecheck(checked)}
          />
          <Checkbox
            label={`我已确认目标为 ${targetRef}，执行正式集成落地`}
            checked={formalConfirmed}
            disabled={formalActive}
            onChange={(checked) => setFormalConfirmed(checked)}
          />
          {formalJob && (
            <div className="integrate-formal__status">
              <Tag tone={formalStateTone(formalJob.state)}>{formalStateLabel(formalJob.state)}</Tag>
              {formalJob.envelope?.output && formalJob.envelope.output.length > 0 && (
                <pre className="integrate-formal__output">{formalJob.envelope.output.join('\n')}</pre>
              )}
            </div>
          )}
        </div>
      </Dialog>
    </>
  );
}
