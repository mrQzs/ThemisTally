// 停止主任务对话框：正文先预览，拿到内核的六项内容与确认号之后才允许确认停止。
import { useState } from 'react';
import { Button, Dialog } from '../components';
import type { HubReplyReceipt, HubStopArgs, HubStopPreviewData } from '../api';
import { parseHubReplyReceipt, previewHubStop, sendHubStop } from '../api';
import {
  HUB_STOP_MAX_CHARS,
  hubLetterName,
  hubReplyChars,
  hubTaskBusy,
} from '../pages/readonly1/hub-logic';
import './hub-stop-dialog.css';

const UNKNOWN_MESSAGE = '结果未知，请重读七端与信箱核对';
const STALE_MESSAGE = '预览之后这封信或任务的状态变了，请重新预览';
const NO_REASON_MESSAGE = '预览没有成功，内核没有给出原因，请重读七端与信箱核对';

function previewRows(data: HubStopPreviewData): { label: string; value: string }[] {
  const preview = data.preview;
  return [
    { label: '收信人', value: hubLetterName(preview.to) },
    { label: '任务', value: preview.task_id },
    { label: '类型', value: preview.type },
    { label: '字数', value: `${preview.chars} 字` },
  ];
}

export function HubStopDialog({ task, onClose, onSent }: { task: string; onClose: () => void; onSent: (receipt: HubReplyReceipt) => void }) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<HubStopPreviewData | null>(null);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState<'none' | 'preview' | 'send'>('none');

  const chars = hubReplyChars(text);
  const canPreview = chars > 0 && chars <= HUB_STOP_MAX_CHARS && busy === 'none';

  const runPreview = (): void => {
    if (!canPreview) return;
    setBusy('preview');
    setErrors([]);
    const args: HubStopArgs = { task, text };
    previewHubStop(args).then(
      (reply) => {
        setBusy('none');
        if (reply.status === 200 && reply.body.ok && reply.body.data !== null) {
          setPreview(reply.body.data);
          return;
        }
        setPreview(null);
        setErrors(reply.body.messages.length > 0 ? reply.body.messages : [NO_REASON_MESSAGE]);
      },
      () => {
        setBusy('none');
        setPreview(null);
        setErrors([UNKNOWN_MESSAGE]);
      },
    );
  };

  const runConfirm = (): void => {
    if (preview === null || busy !== 'none') return;
    setBusy('send');
    setErrors([]);
    sendHubStop({ task, text }, preview.confirmation).then(
      (reply) => {
        setBusy('none');
        if (reply.status === 409 && reply.body.exit_code === 4) {
          setPreview(null);
          setErrors([STALE_MESSAGE]);
          return;
        }
        if (reply.status === 409 && reply.body.exit_code === 3) {
          setPreview(null);
          setErrors(hubTaskBusy(reply.body.messages));
          return;
        }
        if (reply.status !== 200 || !reply.body.ok) {
          setPreview(null);
          setErrors(reply.body.messages);
          return;
        }
        onSent(parseHubReplyReceipt(reply.body.output));
      },
      () => {
        setBusy('none');
        setPreview(null);
        setErrors([UNKNOWN_MESSAGE]);
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`停止：${task}`}
      dismissible={busy === 'none'}
      footer={
        <>
          <Button variant="secondary" onClick={runPreview} disabled={!canPreview}>
            预览
          </Button>
          {preview !== null && (
            <Button variant="primary" onClick={runConfirm} disabled={busy !== 'none'}>
              确认停止
            </Button>
          )}
        </>
      }
    >
      <div className="hs-dialog">
        <textarea
          className="hs-dialog__text"
          aria-label="停止信正文"
          placeholder="说明为什么要停止这项主任务（如需求变更或拆分重做），系统会发信通知协调人安全中止…"
          rows={8}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setPreview(null);
          }}
        />
        <p className="hs-dialog__count tt-num">{chars}/{HUB_STOP_MAX_CHARS}</p>
        {preview !== null && (
          <dl className="hs-dialog__preview">
            {previewRows(preview).map((row) => (
              <div className="hs-dialog__row" key={row.label}>
                <dt className="hs-dialog__label">{row.label}</dt>
                <dd className="hs-dialog__value">{row.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {errors.length > 0 && <pre className="hs-dialog__error">{errors.join('\n')}</pre>}
      </div>
    </Dialog>
  );
}
