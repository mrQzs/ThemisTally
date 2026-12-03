import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Dialog } from '../components';
import { DisabledAction } from '../shell/DisabledAction';
import { previewSmoke, type Envelope, type SmokeParams, type SmokePreview } from '../api';
import { startSmokeJob, useBusyRuntime, useSmokeJob } from '../jobs/jobStore';
import { JobCard } from '../jobs/JobCard';
import './smoke-action.css';

type Stage = 'loading' | 'confirm' | 'job';
interface ResultStep {
  name: string;
  ok: boolean;
  reasons: string[];
  wall_seconds: number | null;
  cost_usd: number | null;
}
interface ResultData {
  steps: ResultStep[];
  wall_seconds: number | null;
  cost_usd: number | null;
  workspace: string | null;
}

function messages(env: Envelope<unknown> | null): string {
  const list = env?.messages ?? [];
  return list.length > 0 ? list.join('\n') : '内核报错';
}
function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
function resultOf(data: unknown): ResultData | null {
  if (typeof data !== 'object' || data === null) return null;
  const row = data as Record<string, unknown>;
  if (!Array.isArray(row.steps)) return null;
  const steps = row.steps.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const step = item as Record<string, unknown>;
    return [{
      name: typeof step.name === 'string' ? step.name : '',
      ok: step.ok === true,
      reasons: Array.isArray(step.reasons) ? step.reasons.filter((reason): reason is string => typeof reason === 'string') : [],
      wall_seconds: numberOrNull(step.wall_seconds),
      cost_usd: numberOrNull(step.cost_usd),
    }];
  });
  return { steps, wall_seconds: numberOrNull(row.wall_seconds), cost_usd: numberOrNull(row.cost_usd), workspace: typeof row.workspace === 'string' ? row.workspace : null };
}
function money(value: number | null): string {
  return value === null ? '未回报' : `花费 ${value} 美元`;
}
function ResultRows({ data }: { data: ResultData }) {
  return (
    <div className="smoke-result">
      {data.steps.map((step, index) => (
        <section className="smoke-step" key={`${step.name}-${index}`}>
          <h3>{step.name} · {step.ok ? '通过' : '没过'}</h3>
          {step.reasons.map((reason, i) => <pre className="smoke-reason" key={i}>{reason}</pre>)}
          <p>{step.wall_seconds === null ? '用时未回报' : `用时 ${step.wall_seconds} 秒`}</p>
          <p>{money(step.cost_usd)}</p>
        </section>
      ))}
      <section className="smoke-step">
        <h3>合计</h3>
        <p>{data.wall_seconds === null ? '用时未回报' : `用时 ${data.wall_seconds} 秒`}</p>
        <p>{money(data.cost_usd)}</p>
      </section>
      {data.workspace !== null && <p>临时目录已保留</p>}
    </div>
  );
}

interface SmokeActionProps {
  provider: string;
  model: string;
  thinking?: string | null;
}

export function SmokeAction({ provider, model, thinking }: SmokeActionProps) {
  const { job, elapsedSeconds, createError, creating, cancel } = useSmokeJob();
  const busyRuntime = useBusyRuntime('smoke');
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>('loading');
  const [timeout, setTimeout] = useState('300');
  const [preview, setPreview] = useState<SmokePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const subject = `${provider}/${model}`;
  const active = busyRuntime === subject;

  const loadPreview = useCallback(async (seconds: string) => {
    const id = ++requestId.current;
    setStage('loading');
    setError(null);
    const value = Number(seconds);
    if (seconds.trim() === '' || !Number.isInteger(value) || value < 1) return;
    const reply = await previewSmoke({ provider, model, thinking: thinking ?? 'high', timeout: value });
    if (id !== requestId.current) return;
    if (reply.status === 200 && reply.body.ok && reply.body.data != null) {
      setPreview(reply.body.data);
      setStage('confirm');
    } else {
      setError(messages(reply.body));
    }
  }, [provider, model, thinking]);

  useEffect(() => () => { requestId.current += 1; }, []);
  const openDialog = (): void => {
    setOpen(true);
    setPreview(null);
    setError(null);
    setStage('loading');
    void loadPreview('300');
  };
  const changeTimeout = (value: string): void => {
    setTimeout(value);
    const seconds = Number(value);
    if (value.trim() !== '' && Number.isInteger(seconds) && seconds >= 1) void loadPreview(value);
  };
  const invalidTimeout = timeout.trim() === '' || Number(timeout) < 1 || !Number.isInteger(Number(timeout));
  const confirm = (): void => {
    if (invalidTimeout || preview === null || stage !== 'confirm') return;
    setStage('job');
    void startSmokeJob({ provider, model, thinking: preview.thinking, timeout: preview.timeout });
  };
  const data = job?.envelope?.data;
  const result = resultOf(data);
  const terminal = job != null && (job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out');
  const footer = stage === 'confirm' ? (
    <>
      <Button variant="secondary" onClick={() => { requestId.current += 1; setOpen(false); }}>取消</Button>
      <Button disabled={invalidTimeout || preview === null} onClick={confirm}>确认</Button>
    </>
  ) : stage === 'job' ? <Button variant="secondary" onClick={() => setOpen(false)}>关闭</Button> : undefined;

  return (
    <>
      {active ? (
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>取消</Button>
      ) : busyRuntime !== null ? (
        <DisabledAction label={`正在冒烟 ${busyRuntime}`} variant="ghost" size="sm" />
      ) : (
        <Button variant="ghost" size="sm" aria-label={`冒烟 ${subject}`} onClick={openDialog}>冒烟…</Button>
      )}
      <Dialog open={open} onClose={() => { requestId.current += 1; setOpen(false); }} title="冒烟" footer={footer}>
        {stage === 'loading' && <p>{error ?? '正在取预览…'}</p>}
        {stage === 'confirm' && preview != null && (
          <div className="smoke-confirm">
            <p>{`提供方：${preview.provider}`}</p>
            <p>{`模型：${preview.model}`}</p>
            <p>{`思考档位：${preview.thinking}`}</p>
            <p>{`每步时限：${preview.timeout} 秒`}</p>
            <p>{preview.notice}</p>
            <label>每步时限（秒）<input aria-label="每步时限（秒）" type="number" min="1" max="3600" value={timeout} onChange={(event) => changeTimeout(event.target.value)} /></label>
            {invalidTimeout && <p>请给一个时限</p>}
          </div>
        )}
        {stage === 'job' && (
          <>
            <JobCard title="冒烟" kind="smoke" timeoutSeconds={preview === null ? 720 : preview.timeout * 2 + 120} job={job} elapsedSeconds={elapsedSeconds} createError={createError} onCancel={cancel} />
            {creating && <p>正在起作业…</p>}
            {terminal && result !== null && <ResultRows data={result} />}
          </>
        )}
      </Dialog>
    </>
  );
}
