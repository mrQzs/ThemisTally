import { useEffect, useState } from 'react';
import {
  getMatchQuestionnaire,
  recommendMatch,
  type MatchQuestion,
  type MatchRecommendResult,
  type WriteArgs,
} from '../api';
import { Banner, Button, Checkbox, Dialog, Select, Tag } from '../components';
import { useWriteFlow } from '../writes/useWriteFlow';
import { WriteFlow } from '../writes/WriteConfirmDialog';

export interface RoleMatcherModalProps {
  open: boolean;
  onClose: () => void;
  onApplied: () => Promise<void> | void;
}

export function RoleMatcherModal({ open, onClose, onApplied }: RoleMatcherModalProps) {
  const { start, flow } = useWriteFlow(async () => {
    await onApplied();
  });
  const [questions, setQuestions] = useState<MatchQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [scope, setScope] = useState<'all' | 'hub' | 'dispatcher'>('all');
  const [includeAllDispatcher, setIncludeAllDispatcher] = useState(false);
  const [loading, setLoading] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [result, setResult] = useState<MatchRecommendResult | null>(null);
  const [previewDirty, setPreviewDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setResult(null);
    setPreviewDirty(false);
    getMatchQuestionnaire().then(
      (env) => {
        if (!alive) return;
        setLoading(false);
        if (env.ok && env.data) {
          setQuestions(env.data.questions);
          setAnswers({ ...env.data.defaults });
        } else {
          setError(env.messages[0] ?? '无法读取匹配问卷');
        }
      },
      () => {
        if (alive) {
          setLoading(false);
          setError('无法读取匹配问卷');
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [open]);

  const onRecommend = async () => {
    setRecommending(true);
    setError(null);
    try {
      const res = await recommendMatch({
        answers,
        scope,
        include_all_dispatcher: includeAllDispatcher,
      });
      if (res.status === 200 && res.body.ok && res.body.data) {
        setResult(res.body.data);
        setPreviewDirty(false);
      } else {
        setError(res.body.messages[0] ?? (res.body.output.join('\n') || '生成推荐失败'));
      }
    } finally {
      setRecommending(false);
    }
  };

  const onApply = () => {
    const args: WriteArgs = {
      answers: JSON.stringify(answers),
      scope,
      ...(includeAllDispatcher ? { include_all_dispatcher: 'true' } : {}),
    };
    onClose();
    start({ action: 'role.match', args });
  };

  const busy = loading || recommending;

  return (
    <>
      <Dialog
        open={open}
        onClose={() => !busy && onClose()}
        dismissible={!busy}
        title="自动匹配角色模型（8 题评估）"
        footer={
          <>
            <Button variant="ghost" size="md" disabled={busy} onClick={onClose}>
              取消
            </Button>
            <Button variant="secondary" size="md" disabled={busy || questions.length === 0} onClick={() => void onRecommend()}>
              {recommending ? '正在计算…' : '生成推荐预览'}
            </Button>
            <Button variant="primary" size="md" disabled={busy || questions.length === 0} onClick={onApply}>
              一键应用匹配结果
            </Button>
          </>
        }
      >
        <div className="tt-matcher">
          {error && <Banner tone="danger">{error}</Banner>}
          <div className="tt-matcher__controls">
            <Select
              label="匹配范围"
              value={scope}
              options={[
                { value: 'all', label: '全部角色与七端岗位' },
                { value: 'hub', label: '仅七端 Hub 岗位' },
                { value: 'dispatcher', label: '仅核心调度角色' },
              ]}
              onChange={(e) => {
                const v = e.target.value;
                setScope(v === 'hub' || v === 'dispatcher' ? v : 'all');
                if (result !== null) setPreviewDirty(true);
              }}
            />
            <Checkbox
              label="同时覆盖交互式/默认关闭的调度角色"
              checked={includeAllDispatcher}
              onChange={(checked) => {
                setIncludeAllDispatcher(checked);
                if (result !== null) setPreviewDirty(true);
              }}
            />
          </div>
          {loading ? (
            <p className="tt-matcher__empty">正在加载问卷…</p>
          ) : (
            <div className="tt-matcher__questions">
              {questions.map((q) => (
                <Select
                  key={q.id}
                  label={`${q.code} · ${q.title}`}
                  value={answers[q.id] ?? q.options[0]?.value ?? ''}
                  options={q.options.map((opt) => ({ value: opt.value, label: opt.label }))}
                  onChange={(e) => {
                    setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }));
                    if (result !== null) setPreviewDirty(true);
                  }}
                />
              ))}
            </div>
          )}
          {result && (
            <div className="tt-matcher__preview" aria-label="推荐结果预览">
              <h4>推荐匹配清单（共 {result.recommendations.length} 项）</h4>
              {previewDirty && (
                <Banner tone="info" onClose={() => setPreviewDirty(false)}>
                  问卷或范围已变更，可重新点击「生成推荐预览」
                </Banner>
              )}
              <div className="tt-matcher__rows">
                {result.recommendations.map((rec) => {
                  const top = rec.candidates[0];
                  return (
                    <div key={rec.target} className="tt-matcher__row">
                      <span className="tt-matcher__target">{rec.target}</span>
                      {rec.preserved ? (
                        <Tag tone="neutral">保留默认（{rec.preservedReason ?? 'preserved'}）</Tag>
                      ) : (
                        <span className="tt-matcher__rec">
                          <strong>{rec.recommendedProfile ?? '—'}</strong>
                          {top ? ` · ${top.provider ?? ''}/${top.model ?? ''} · 分数 ${top.score.toFixed(2)}` : ''}
                          {` · thinking ${rec.recommendedThinking}`}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </Dialog>
      <WriteFlow flow={flow} />
    </>
  );
}
