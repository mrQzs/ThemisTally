import { useState } from 'react';
import { getRunAssessment, type Envelope, type RunAssessment, type RunAssessmentRow } from '../api';
import { Button } from './Button';
import './RunAssessmentPanel.css';

interface RunAssessmentPanelProps { task: string; attempt: string }

const ACTIONS: Record<string, string> = {
  keep_waiting: '继续等', prepare_next_contract: '准备下一版合同', collect: '收集证据',
};
type Result = { kind: 'row'; row: RunAssessmentRow } | { kind: 'message'; text: string } | { kind: 'error'; text: string };

function failureOf(env: Envelope<RunAssessmentRow[]> | null): string {
  return env?.messages.join('\n') ?? '';
}
function resultOf(rows: RunAssessmentRow[], attempt: string): Result {
  const segment = attempt.split('/').pop() ?? attempt;
  const row = rows.find((item) => (item.attempt.split('/').pop() ?? item.attempt) === segment);
  if (!row) return { kind: 'error', text: '' };
  if (!Object.prototype.hasOwnProperty.call(row, 'assessment')) return { kind: 'message', text: '这个 attempt 已经不在运行' };
  return { kind: 'row', row };
}

function AssessmentResult({ assessment }: { assessment: RunAssessment }) {
  const action = ACTIONS[assessment.action] ?? assessment.action;
  return (
    <div className="run-assessment__result">
      <p>{assessment.seconds_since_new_event} 秒没有新事件</p>
      <p>{assessment.output_is_repeating ? '尾部在重复' : '尾部没有重复'}</p>
      {assessment.status === 'answered' ? (
        <>
          <p>建议 {action}</p>
          {assessment.confidence !== null && <p>置信度 {assessment.confidence.toFixed(2)}</p>}
        </>
      ) : (
        <>
          <p>{assessment.reason ? `模型没有意见：${assessment.reason}` : '模型没有意见'}</p>
          <p>建议 {action}</p>
        </>
      )}
      {assessment.overridden && <p className="run-assessment__warning">事实压过了模型</p>}
      {assessment.alert && <p className="run-assessment__warning">决策模型建议注意</p>}
    </div>
  );
}

export function RunAssessmentPanel({ task, attempt }: RunAssessmentPanelProps) {
  const [phase, setPhase] = useState<'idle' | 'confirm' | 'loading' | 'done'>('idle');
  const [result, setResult] = useState<Result | null>(null);

  const confirm = async () => {
    setPhase('loading');
    try {
      const env = await getRunAssessment(task, attempt);
      setResult(!env.ok || env.data === null ? { kind: 'error', text: failureOf(env) } : resultOf(env.data, attempt));
    } catch {
      setResult({ kind: 'error', text: '' });
    }
    setPhase('done');
  };

  return (
    <div className="run-assessment">
      {phase === 'idle' && <Button variant="secondary" size="sm" onClick={() => setPhase('confirm')}>判断一下</Button>}
      {phase === 'confirm' && (
        <div className="run-assessment__confirm" role="group" aria-label="运行健康判断">
          <span>会调用决策模型、花一点钱</span>
          <Button variant="secondary" size="sm" onClick={() => void confirm()}>确认</Button>
          <Button variant="ghost" size="sm" onClick={() => setPhase('idle')}>取消</Button>
        </div>
      )}
      {phase === 'loading' && <p>正在判断…</p>}
      {phase === 'done' && (
        <>
          <Button variant="secondary" size="sm" onClick={() => setPhase('confirm')}>判断一下</Button>
          {result?.kind === 'row' && result.row.assessment === null && <p>决策没开或读不到事件</p>}
          {result?.kind === 'row' && result.row.assessment !== null && <AssessmentResult assessment={result.row.assessment} />}
          {result?.kind === 'message' && <p>{result.text}</p>}
          {result?.kind === 'error' && (
            <div className="run-assessment__error">
              <p>没能取到判断</p>
              <pre>{result.text}</pre>
            </div>
          )}
        </>
      )}
    </div>
  );
}
