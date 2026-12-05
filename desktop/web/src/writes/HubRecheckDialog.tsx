import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog } from '../components';
import type { HubRecheckPreviewData, HubRecheckResult, JobView } from '../api';
import { parseHubRecheckResult, previewHubRecheck } from '../api';
import { JobCard } from '../jobs/JobCard';
import { clearRecheckJob, startRecheckJob, useRecheckJob } from '../jobs/hubRecheckStore';
import {
  HUB_RECHECK_TIMEOUT_SECONDS,
  hubRecheckConclusionRows,
  hubRecheckPreviewRows,
  hubRecheckVerdictText,
} from '../pages/readonly1/hub-logic';
import './hub-recheck-dialog.css';

const UNKNOWN_MESSAGE = '结果未知，请重读七端与信箱核对';
const NO_REASON_MESSAGE = '预览没有成功，内核没有给出原因，请重读七端与信箱核对';

function terminal(job: JobView | null): boolean {
  return job !== null && (job.state === 'succeeded' || job.state === 'failed' || job.state === 'cancelled' || job.state === 'timed_out');
}

function rows(values: { label: string; value: string }[]): React.ReactNode {
  return <dl className="hr-rows">{values.map((row) => <div className="hr-row" key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}</dl>;
}

export function HubRecheckDialog({ task, onClose }: { task: string; onClose: (finished: boolean) => void }) {
  const { job, elapsedSeconds, createError, creating, cancel } = useRecheckJob(task);
  const [preview, setPreview] = useState<HubRecheckPreviewData | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const previewNow = useCallback(() => {
    setBusy(true);
    setErrors([]);
    setPreview(null);
    previewHubRecheck(task).then((reply) => {
      setBusy(false);
      if (reply.status === 200 && reply.body.ok && reply.body.data !== null) setPreview(reply.body.data);
      else setErrors(reply.body.messages.length > 0 ? [...reply.body.messages] : [NO_REASON_MESSAGE]);
    }, () => {
      setBusy(false);
      setErrors([UNKNOWN_MESSAGE]);
    });
  }, [task]);

  useEffect(() => {
    if (job === null && !creating) previewNow();
  }, [task]);

  useEffect(() => {
    if (createError !== null) setErrors(createError.messages.length > 0 ? [...createError.messages] : [UNKNOWN_MESSAGE]);
  }, [createError]);

  const restart = (): void => {
    clearRecheckJob(task);
    previewNow();
  };

  const confirm = (): void => {
    if (preview === null || busy || creating) return;
    setBusy(true);
    setErrors([]);
    void startRecheckJob(task, preview.confirmation).then((created) => {
      setBusy(false);
      if (created === null) setErrors([]);
    }, () => {
      setBusy(false);
      setErrors([UNKNOWN_MESSAGE]);
    });
  };

  const done = terminal(job);
  const result = job?.envelope?.data === null || job?.envelope?.data === undefined ? null : parseHubRecheckResult(job.envelope.data);
  const hint = job?.envelope?.exit_code ?? null;
  const exit3 = job?.state === 'failed' && hint === 3;
  const exit4 = job?.state === 'failed' && hint === 4;
  const ownFailure = done && (job?.state === 'failed' && (job.envelope?.exit_code === 1 || exit3 || exit4));
  const failureText = errors.length > 0 || createError !== null;
  const canRestart = !creating && (preview === null || done || failureText);
  const attempt = result?.attempt ?? preview?.preview.attempt ?? '';

  return (
    <Dialog
      open
      onClose={() => onClose(done)}
      title={`重新核验：${task}`}
      footer={<>
        {!done && !failureText && preview !== null && <Button variant="primary" onClick={confirm} disabled={busy || creating}>确认重新核验</Button>}
        {canRestart && <Button variant="secondary" onClick={restart} disabled={busy || creating}>{done && !exit4 ? '再核验一次' : '重新预览'}</Button>}
      </>}
    >
      <div className="hr-dialog">
        {busy && <p>预览中…</p>}
        {!done && preview !== null && <>
          {rows(hubRecheckPreviewRows(preview.preview))}
          {preview.notes.length > 0 && <ul>{preview.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
        </>}
        {!done && (errors.length > 0 || createError !== null) && <pre className="hr-error">{(errors.length > 0 ? errors : createError?.messages ?? []).join('\n') || UNKNOWN_MESSAGE}</pre>}
        {(job !== null || createError !== null) && <JobCard
          title={`重新核验 ${task}/${attempt}`}
          job={job}
          elapsedSeconds={elapsedSeconds}
          createError={createError}
          onCancel={cancel}
          kind="hub-recheck"
          timeoutSeconds={HUB_RECHECK_TIMEOUT_SECONDS}
          suppressFailure={ownFailure}
        >
          {result !== null && <>
            <p>{hubRecheckVerdictText(result)}</p>
            {rows(hubRecheckConclusionRows(result))}
            {result.notes.length > 0 && <ul>{result.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
          </>}
        </JobCard>}
        {exit3 && <>
          <pre className="hr-error">{(job?.envelope?.messages ?? []).join('\n')}</pre>
          <p>稍后再试</p>
        </>}
        {exit4 && <>
          <p>预览之后 attempt 或主任务变了，请重新预览</p>
          <Button variant="secondary" onClick={restart} disabled={busy || creating}>重新预览</Button>
        </>}
      </div>
    </Dialog>
  );
}
