// 站主回信对话框（本片）：写正文、三档决定与返工下拉，先 [预览] 拿内核预览与确认号，再 [确认回信] 带确认号提交。
// 原信正文与内核报错都是不可信内容：只当纯文本显示，不解析链接、Markdown 或 HTML；发送中对话框不能关闭
// （命令已发出，不能假装取消），焦点与已填内容都不动。
import { useState } from 'react';
import { Button, Dialog, SegmentedControl, Select } from '../components';
import type { HubLetter, HubReplyArgs, HubReplyPreviewData, HubReplyReceipt } from '../api';
import { parseHubReplyReceipt, previewHubReply, sendHubReply } from '../api';
import {
  HUB_REPLY_MAX_CHARS,
  HUB_REPLY_REWORK_STAGES,
  hubLetterBodyParts,
  hubLetterName,
  hubReplyChars,
  hubReplyDecisionText,
  hubReplyReworkText,
} from '../pages/readonly1/hub-logic';
import './hub-reply-dialog.css';

// 三档决定：default 是「照内核默认」（请求里不传 decision 键），yes 与 no 分别传 true 与 false。
type Decision = 'default' | 'yes' | 'no';

const DECISIONS: { value: Decision; label: string }[] = [
  { value: 'default', label: '照内核默认' },
  { value: 'yes', label: '记为决定' },
  { value: 'no', label: '不记' },
];

// 返工下拉：第一项「不要」（请求里不传 rework 键），其余是内核认的七个阶段。
const REWORK_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: '不要' },
  ...HUB_REPLY_REWORK_STAGES,
];

// 连接中断：结果可能已经写进去了，只说未知，让站主去收件箱里核对（不查操作表）。
const UNKNOWN_MESSAGE = '结果未知，请重读收件箱核对';

// 内核退出 4（--expect-state 对不上）：这封信或任务在预览之后变了，重新预览，已填的三栏都留着。
const STALE_MESSAGE = '预览之后这封信或任务的状态变了，请重新预览';

/** 这一版的入参：task 取主任务号，reply_to 取被回的信件编号；decision 与 rework 只在选了具体档位时才传。 */
function replyArgs(
  letter: HubLetter,
  task: string,
  text: string,
  decision: Decision,
  rework: string,
): HubReplyArgs {
  const args: HubReplyArgs = { task, reply_to: letter.msg_id, text };
  if (decision === 'yes') args.decision = true;
  if (decision === 'no') args.decision = false;
  if (rework !== '') args.rework = rework;
  return args;
}

/** 预览区的六行：收信人、任务、回的是哪封、生效的决定、返工阶段与字数（值是内核预览里那一份）。 */
function previewRows(data: HubReplyPreviewData): { label: string; value: string }[] {
  const preview = data.preview;
  return [
    { label: '收信人', value: hubLetterName(preview.to) },
    { label: '任务', value: preview.task_id },
    { label: '回的是哪封', value: preview.in_reply_to },
    { label: '生效的决定', value: hubReplyDecisionText(preview.decision) },
    { label: '返工阶段', value: hubReplyReworkText(preview.rework ?? undefined) },
    { label: '字数', value: `${preview.chars} 字` },
  ];
}

export function HubReplyDialog({ letter, task, onClose, onSent }: { letter: HubLetter; task: string; onClose: () => void; onSent: (receipt: HubReplyReceipt) => void }) {
  const [text, setText] = useState('');
  const [decision, setDecision] = useState<Decision>('default');
  const [rework, setRework] = useState('');
  const [preview, setPreview] = useState<HubReplyPreviewData | null>(null);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState<'none' | 'preview' | 'send'>('none');

  const chars = hubReplyChars(text);
  const first = hubLetterBodyParts(letter.body).first;
  const canPreview = chars > 0 && chars <= HUB_REPLY_MAX_CHARS && busy === 'none';

  // 预览：拿到内核预览与确认号；失败时照原文显示，预览区不出现，正文留着可以再点 [预览]。
  const runPreview = (): void => {
    if (!canPreview) return;
    setBusy('preview');
    setErrors([]);
    previewHubReply(replyArgs(letter, task, text, decision, rework)).then(
      (reply) => {
        setBusy('none');
        if (reply.status === 200 && reply.body.ok && reply.body.data !== null) {
          setPreview(reply.body.data);
          return;
        }
        setPreview(null);
        setErrors(reply.body.messages);
      },
      () => {
        setBusy('none');
        setPreview(null);
        setErrors([UNKNOWN_MESSAGE]);
      },
    );
  };

  // 确认：带确认号提交。成功交回执给父组件（关框与重读由父组件做）；409 且退出码 4 只提示重新预览并留住三栏。
  const runConfirm = (): void => {
    if (preview === null || busy === 'send') return;
    setBusy('send');
    setErrors([]);
    sendHubReply(replyArgs(letter, task, text, decision, rework), preview.confirmation).then(
      (reply) => {
        setBusy('none');
        if (reply.status === 409 && reply.body.exit_code === 4) {
          setPreview(null);
          setErrors([STALE_MESSAGE]);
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
      title={`回信：${task}`}
      dismissible={busy === 'none'}
      footer={
        <>
          <Button variant="secondary" onClick={runPreview} disabled={!canPreview}>
            预览
          </Button>
          {preview !== null && (
            <Button variant="primary" onClick={runConfirm} disabled={busy === 'send'}>
              确认回信
            </Button>
          )}
        </>
      }
    >
      <div className="hr-dialog">
        <p className="hr-dialog__original">原信：{first === '' ? '（无正文）' : first}</p>
        <textarea
          className="hr-dialog__text"
          aria-label="回信正文"
          placeholder="写下你的明确指示或答复，点击「预览」核对无误后再发送给 AI 团队…"
          rows={8}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setPreview(null);
          }}
        />
        <p className="hr-dialog__count tt-num">{chars}/2000</p>
        <SegmentedControl
          options={DECISIONS}
          value={decision}
          onChange={(value) => {
            setDecision(value === 'yes' || value === 'no' ? value : 'default');
            setPreview(null);
          }}
          aria-label="要不要记为站主的决定"
        />
        <Select
          label="要某阶段返工"
          options={REWORK_OPTIONS}
          value={rework}
          onChange={(event) => {
            setRework(event.target.value);
            setPreview(null);
          }}
        />
        {preview !== null && (
          <dl className="hr-dialog__preview">
            {previewRows(preview).map((row) => (
              <div className="hr-dialog__row" key={row.label}>
                <dt className="hr-dialog__label">{row.label}</dt>
                <dd className="hr-dialog__value">{row.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {errors.length > 0 && <pre className="hr-dialog__error">{errors.join('\n')}</pre>}
      </div>
    </Dialog>
  );
}
