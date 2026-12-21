import { useCallback, useEffect, useState } from 'react';
import { Button, Dialog } from '../components';
import type { HubSweepPreviewData, HubSweepReceipt, HttpReply } from '../api';
import { parseHubSweepReceipt, previewHubSweep, sendHubSweep } from '../api';
import {
  hubSweepDisabled,
  hubSweepDoneLine,
  hubSweepHead12,
  hubSweepPreviewRows,
} from '../pages/readonly1/hub-logic';
import './hub-sweep-dialog.css';

const UNKNOWN_MESSAGE = '结果未知，请重新预览核对';
const STALE_MESSAGE = '预览之后站主回归的标记或末端变了，请重新预览';
const NO_REASON_MESSAGE = '预览没有成功，内核没有给出原因，请重新预览';

function messages(reply: HttpReply<unknown>): string[] {
  return reply.body.messages.length > 0 ? [...reply.body.messages] : [NO_REASON_MESSAGE];
}

export function HubSweepDialog({ onClose }: { onClose: () => void }) {
  const [preview, setPreview] = useState<HubSweepPreviewData | null>(null);
  const [receipt, setReceipt] = useState<HubSweepReceipt | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<'none' | 'preview' | 'send'>('none');

  const runPreview = useCallback((): void => {
    if (busy !== 'none') return;
    setBusy('preview');
    setErrors([]);
    setPreview(null);
    setReceipt(null);
    previewHubSweep().then((reply) => {
      setBusy('none');
      if (reply.status === 200 && reply.body.ok && reply.body.data !== null) setPreview(reply.body.data);
      else setErrors(messages(reply));
    }, () => {
      setBusy('none');
      setErrors([UNKNOWN_MESSAGE]);
    });
  }, []);

  useEffect(() => {
    runPreview();
  }, [runPreview]);

  const runConfirm = (): void => {
    if (preview === null || busy !== 'none' || hubSweepDisabled(preview.preview)) return;
    setBusy('send');
    setErrors([]);
    sendHubSweep(preview.confirmation).then((reply) => {
      setBusy('none');
      if (reply.status === 409 && reply.body.exit_code === 4) {
        setPreview(null);
        setErrors([STALE_MESSAGE]);
        return;
      }
      if ((reply.status === 409 && reply.body.exit_code === 3) || (reply.status === 409 && typeof reply.body.exit_code !== 'number')) {
        setPreview(null);
        setErrors(messages(reply));
        return;
      }
      if (reply.status !== 200 || !reply.body.ok) {
        setPreview(null);
        setErrors(messages(reply));
        return;
      }
      setPreview(null);
      setReceipt(parseHubSweepReceipt(reply.body.output));
    }, () => {
      setBusy('none');
      setPreview(null);
      setErrors([UNKNOWN_MESSAGE]);
    });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="跑站主回归"
      dismissible={busy === 'none'}
      footer={<>
        {receipt !== null
          ? <Button variant="secondary" onClick={onClose}>关闭</Button>
          : <>
            {preview !== null && <Button variant="primary" onClick={runConfirm} disabled={busy !== 'none' || hubSweepDisabled(preview.preview)}>确认标记</Button>}
            <Button variant="secondary" onClick={runPreview} disabled={busy !== 'none'}>重新预览</Button>
          </>}
      </>}
    >
      <div className="hsp-dialog">
        <p className="hsp-intro">
          「站主回归」是指由你发起一次全套门禁测试：确认标记后，后台调度器会在下一轮对当前最新代码自动跑完整回归检查。
        </p>
        {busy === 'preview' && <p>预览中…</p>}
        {preview !== null && <>
          <dl className="hsp-rows">
            {hubSweepPreviewRows(preview.preview).map((row, index) => (
              <div className="hsp-row" key={row.label}>
                <dt className="hsp-label">{row.label}</dt>
                <dd className={index === 0 ? 'hsp-value tt-num' : 'hsp-value'}>{index === 0 ? hubSweepHead12(preview.preview.head) : row.value}</dd>
              </div>
            ))}
          </dl>
          {preview.notes.length > 0 && <ul className="hsp-notes">{preview.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
        </>}
        {receipt !== null && <p className="hsp-done">{hubSweepDoneLine(receipt)}</p>}
        {errors.length > 0 && <pre className="hsp-error">{errors.join('\n')}</pre>}
      </div>
    </Dialog>
  );
}

export function HubSweepAction() {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>跑站主回归…</Button>
    {open && <HubSweepDialog onClose={() => setOpen(false)} />}
  </>;
}
