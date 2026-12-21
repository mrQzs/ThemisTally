// 追加主任务预算对话框：先预览内核给出的前后对照与确认号，确认之后才交回执给页面。
import { useState } from 'react';
import { Button, Dialog, TextField } from '../components';
import type { HubBudgetArgs, HubBudgetPreviewData, HubBudgetReceipt } from '../api';
import { parseHubBudgetReceipt, previewHubBudget, sendHubBudget } from '../api';
import {
  HUB_BUDGET_MAX_CHARS,
  hubBudgetAttempts,
  hubBudgetBusy,
  hubBudgetPair,
  hubReplyChars,
  hubWallText,
} from '../pages/readonly1/hub-logic';
import './hub-budget-dialog.css';

const UNKNOWN_MESSAGE = '结果未知，请重读七端与信箱核对';
const STALE_MESSAGE = '预览之后主任务或合同变了，请重新预览';
const NO_REASON_MESSAGE = '预览没有成功，内核没有给出原因，请重读七端与信箱核对';

function failureMessages(messages: readonly string[]): string[] {
  return messages.length > 0 ? [...messages] : [NO_REASON_MESSAGE];
}

function previewRows(data: HubBudgetPreviewData): { label: string; value: string }[] {
  const preview = data.preview;
  return [
    { label: '合同版本', value: hubBudgetPair(preview.version) },
    { label: '已用 attempt', value: `${preview.attempts_used} 次` },
    { label: 'attempt 上限', value: hubBudgetPair(preview.max_attempts_total) },
    {
      label: '累计墙钟',
      value: hubWallText(preview.max_wall_seconds_total[0]) + ' → ' + hubWallText(preview.max_wall_seconds_total[1]),
    },
    { label: '理由字数', value: `${preview.chars} 字` },
  ];
}

export function HubBudgetDialog({ task, onClose, onDone }: { task: string; onClose: () => void; onDone: (receipt: HubBudgetReceipt) => void }) {
  const [attempts, setAttempts] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<HubBudgetPreviewData | null>(null);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState<'none' | 'preview' | 'send'>('none');

  const attemptLimit = hubBudgetAttempts(attempts);
  const chars = hubReplyChars(reason);
  const canPreview = attemptLimit !== null && chars > 0 && chars <= HUB_BUDGET_MAX_CHARS && busy === 'none';

  const runPreview = (): void => {
    if (!canPreview || attemptLimit === null) return;
    setBusy('preview');
    setErrors([]);
    const args: HubBudgetArgs = { task, attempts: attemptLimit, reason };
    previewHubBudget(args).then(
      (reply) => {
        setBusy('none');
        if (reply.status === 200 && reply.body.ok && reply.body.data !== null) {
          setPreview(reply.body.data);
          return;
        }
        setPreview(null);
        setErrors(failureMessages(reply.body.messages));
      },
      () => {
        setBusy('none');
        setPreview(null);
        setErrors([UNKNOWN_MESSAGE]);
      },
    );
  };

  const runConfirm = (): void => {
    if (preview === null || busy !== 'none' || attemptLimit === null) return;
    setBusy('send');
    setErrors([]);
    sendHubBudget({ task, attempts: attemptLimit, reason }, preview.confirmation).then(
      (reply) => {
        setBusy('none');
        if (reply.status === 409 && reply.body.exit_code === 4) {
          setPreview(null);
          setErrors([STALE_MESSAGE]);
          return;
        }
        if (reply.status === 409 && reply.body.exit_code === 3) {
          setPreview(null);
          const messages = failureMessages(reply.body.messages);
          setErrors(hubBudgetBusy(reply.body.messages) ? [...messages, '稍后再试'] : messages);
          return;
        }
        if (reply.status !== 200 || !reply.body.ok) {
          setPreview(null);
          setErrors(failureMessages(reply.body.messages));
          return;
        }
        onDone(parseHubBudgetReceipt(reply.body.output));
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
      title={`追加预算：${task}`}
      dismissible={busy === 'none'}
      footer={
        <>
          <Button variant="secondary" onClick={runPreview} disabled={!canPreview}>预览</Button>
          {preview !== null && (
            <Button variant="primary" onClick={runConfirm} disabled={busy !== 'none'}>确认追加</Button>
          )}
        </>
      }
    >
      <div className="hb-dialog">
        <TextField
          label="新的 attempt 上限"
          inputMode="numeric"
          placeholder="例如：8（范围 1–20）"
          help="允许执行端重试的最大次数（范围 1–20，需大于当前上限）"
          value={attempts}
          onChange={(event) => {
            setAttempts(event.target.value);
            setPreview(null);
          }}
        />
        <textarea
          className="hb-dialog__reason"
          aria-label="追加理由"
          placeholder="简单说明追加执行次数的原因（如任务改动较大、需要多轮修复测试）…"
          rows={6}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            setPreview(null);
          }}
        />
        <p className="hb-dialog__count tt-num">{chars}/{HUB_BUDGET_MAX_CHARS}</p>
        {preview !== null && (
          <>
            <dl className="hb-dialog__preview">
              {previewRows(preview).map((row) => (
                <div className="hb-dialog__row" key={row.label}>
                  <dt className="hb-dialog__label">{row.label}</dt>
                  <dd className="hb-dialog__value">{row.value}</dd>
                </div>
              ))}
            </dl>
            {preview.notes.length > 0 && (
              <ul className="hb-dialog__notes">
                {preview.notes.map((note, index) => <li key={index}>{note}</li>)}
              </ul>
            )}
          </>
        )}
        {errors.length > 0 && <pre className="hb-dialog__error">{errors.join('\n')}</pre>}
      </div>
    </Dialog>
  );
}
