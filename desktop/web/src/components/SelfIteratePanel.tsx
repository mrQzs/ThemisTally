// 多轮自动闭环自我迭代控制面板（M3）：展示 6 端就绪状态、候选发现清单、多轮进度与启停控制。
import { useCallback, useEffect, useState } from 'react';
import {
  cancelJob,
  discoverSelfIterate,
  getJob,
  getSelfIterateStatus,
  startSelfIterate,
  stopSelfIterate,
  type JobView,
  type SelfIterateCandidate,
  type SelfIterateReadiness,
  type SelfIterateState,
  type SelfIterateStatusData,
} from '../api';
import { Banner, Button, Card, Checkbox, Select, Tag, TextField, type TagTone } from './index';

export interface SelfIteratePanelProps {
  /** 是否在挂载时自动拉取 /api/v1/self-iterate/status（独立挂载默认 true；嵌入 HubStatusPage 时传 false 以保持页面首屏单次读契约）。 */
  autoLoad?: boolean;
  /** 当自我迭代作业结束或触发状态变化时回调（用于刷新外层 Hub 主任务表）。 */
  onActivity?: () => Promise<void> | void;
}

const POLL_INTERVAL_MS = 1000;

const POST_LABELS: Readonly<Record<string, string>> = {
  coordinator: '协调人',
  planner: '规划端',
  contract: '合同端',
  gate: '门禁端',
  audit: '审核端',
  exec: '执行端',
};

function postDisplayPrefix(post: string): string {
  const cn = POST_LABELS[post];
  return cn ? `${cn} · ${post}` : post;
}

function isJobActive(job: JobView | null): boolean {
  return job !== null && (job.state === 'queued' || job.state === 'running');
}

function readinessLabel(readiness: SelfIterateReadiness): { text: string; tone: TagTone } {
  if (readiness.mode === 'live' && readiness.ready) return { text: '就绪 (live)', tone: 'success' };
  if (readiness.mode === 'offline_stub' && readiness.ready) return { text: '离线替身 (offline_stub)', tone: 'info' };
  return { text: '未配置模型 (unconfigured)', tone: 'warning' };
}

function sessionStatusLabel(status: SelfIterateState['status']): { text: string; tone: TagTone } {
  switch (status) {
    case 'running':
      return { text: '运行中', tone: 'attention' };
    case 'completed':
      return { text: '已完成', tone: 'success' };
    case 'stopped':
      return { text: '已停止', tone: 'neutral' };
    case 'failed':
      return { text: '失败', tone: 'danger' };
    case 'blocked':
      return { text: '阻塞', tone: 'warning' };
    default:
      return { text: '空闲', tone: 'neutral' };
  }
}

function jobTagTone(state: JobView['state']): TagTone {
  if (state === 'succeeded') return 'success';
  if (state === 'running' || state === 'queued') return 'attention';
  if (state === 'failed' || state === 'timed_out') return 'danger';
  return 'neutral';
}

function jobStateText(state: JobView['state']): string {
  if (state === 'queued') return '作业排队中';
  if (state === 'running') return '迭代运行中';
  if (state === 'succeeded') return '作业已完成';
  if (state === 'cancelled') return '作业已取消';
  if (state === 'timed_out') return '作业超时';
  return '作业失败';
}

export function SelfIteratePanel({ autoLoad = true, onActivity }: SelfIteratePanelProps) {
  const [statusData, setStatusData] = useState<SelfIterateStatusData | null>(null);
  const [candidates, setCandidates] = useState<SelfIterateCandidate[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [maxRounds, setMaxRounds] = useState('3');
  const [tier, setTier] = useState<'L1' | 'L2'>('L1');
  const [allowKernelModify, setAllowKernelModify] = useState(false);
  const [dryRun, setDryRun] = useState(false);

  const loadStatus = useCallback(async (options?: { clearError?: boolean }) => {
    setLoading(true);
    if (options?.clearError !== false) {
      setError(null);
    }
    try {
      const env = await getSelfIterateStatus();
      if (env.ok && env.data != null) {
        setStatusData(env.data);
      } else {
        setError(env.messages[0] ?? (env.output.join('\n') || '读取自我迭代状态失败'));
      }
    } catch {
      setError('读取自我迭代状态失败：服务没有回应');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (autoLoad) {
      void loadStatus();
    }
  }, [autoLoad, loadStatus]);

  useEffect(() => {
    if (!job || !isJobActive(job)) return;
    let alive = true;
    const jobId = job.id;
    const timer = setInterval(() => {
      void getJob(jobId).then(
        async (res) => {
          if (!alive) return;
          if (res.status === 200 && res.body.ok && res.body.data) {
            const next = res.body.data;
            setJob(next);
            if (!isJobActive(next)) {
              if (next.state === 'failed' || next.state === 'timed_out') {
                setNotice(null);
                setError(next.envelope?.messages[0] ?? next.reason ?? '自我迭代执行失败');
                await loadStatus({ clearError: false });
              } else {
                if (next.state === 'succeeded') {
                  setNotice('自我迭代作业已结束');
                }
                await loadStatus();
              }
              await onActivity?.();
            }
          }
        },
        () => {
          // 等待下一次轮询
        },
      );
    }, POLL_INTERVAL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [job, loadStatus, onActivity]);

  const onDiscover = async () => {
    setDiscovering(true);
    setError(null);
    setNotice(null);
    try {
      const reply = await discoverSelfIterate(10);
      if (reply.status === 200 && reply.body.ok && reply.body.data) {
        setCandidates(reply.body.data.candidates);
        setNotice(`已发现 ${reply.body.data.count} 个候选改进任务`);
      } else {
        setError(reply.body.messages[0] ?? (reply.body.output.join('\n') || '发现候选任务失败'));
      }
    } catch {
      setError('发现候选任务失败：服务没有回应');
    } finally {
      setDiscovering(false);
    }
  };

  const onStart = async () => {
    const parsedRounds = Number(maxRounds.trim());
    if (!Number.isInteger(parsedRounds) || parsedRounds < 1 || parsedRounds > 50) {
      setError('最大轮次必须是 1 到 50 之间的整数');
      return;
    }
    setStarting(true);
    setError(null);
    setNotice(null);
    try {
      const reply = await startSelfIterate({
        max_rounds: parsedRounds,
        tier,
        allow_kernel_modify: allowKernelModify,
        dry_run: dryRun,
      });
      if (reply.status === 201 && reply.body.ok && reply.body.data) {
        setJob(reply.body.data);
        setNotice('已启动多轮自我迭代作业');
      } else {
        setError(reply.body.messages[0] ?? (reply.body.output.join('\n') || '启动自我迭代失败'));
      }
    } catch {
      setError('启动自我迭代失败：服务没有回应');
    } finally {
      setStarting(false);
    }
  };

  const onStop = async () => {
    setStopping(true);
    setError(null);
    try {
      const reply = await stopSelfIterate();
      if (reply.status === 200 && reply.body.ok) {
        setNotice('已发送停止自我迭代请求（当前轮安全结束后停止）');
        await loadStatus();
      } else {
        setError(reply.body.messages[0] ?? (reply.body.output.join('\n') || '请求停止自我迭代失败'));
      }
    } catch {
      setError('请求停止自我迭代失败：服务没有回应');
    } finally {
      setStopping(false);
    }
  };

  const onCancelJob = async () => {
    if (!job) return;
    setCancelling(true);
    try {
      const reply = await cancelJob(job.id);
      if (reply.status === 200 && reply.body.ok && reply.body.data) {
        setJob(reply.body.data);
        setNotice('已取消自我迭代作业');
      } else {
        setError(reply.body.messages[0] ?? '取消自我迭代作业失败');
      }
    } catch {
      setError('取消自我迭代作业失败：服务没有回应');
    } finally {
      setCancelling(false);
    }
  };

  const active = isJobActive(job);
  const readiness = statusData?.readiness ?? null;
  const loopState = statusData?.state ?? null;
  const badge = readiness ? readinessLabel(readiness) : null;
  const loopBadge = statusData ? sessionStatusLabel(loopState?.status ?? 'idle') : null;

  return (
    <section aria-label="多轮自动闭环自我迭代" style={{ marginTop: 'var(--tt-space-4)' }}>
      <Card
        title={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--tt-space-2)', flexWrap: 'wrap' }}>
            <span>多轮自动闭环自我迭代</span>
            {badge && <Tag tone={badge.tone}>{badge.text}</Tag>}
            {loopBadge && <Tag tone={loopBadge.tone}>{loopBadge.text}</Tag>}
            {job && <Tag tone={jobTagTone(job.state)}>{jobStateText(job.state)}</Tag>}
            {statusData?.stop_requested && <Tag tone="warning">已请求停止</Tag>}
          </span>
        }
        actions={
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--tt-space-2)', flexWrap: 'wrap' }}>
            <Button variant="secondary" size="sm" loading={loading} loadingText="检查中…" onClick={() => void loadStatus()}>
              {statusData ? '刷新状态' : '检查就绪状态'}
            </Button>
            <Button variant="secondary" size="sm" loading={discovering} loadingText="扫描中…" onClick={() => void onDiscover()}>
              发现改进任务
            </Button>
            <Button variant="primary" size="sm" disabled={starting || active} onClick={() => void onStart()}>
              {starting ? '启动中…' : active ? '迭代运行中…' : '启动自我迭代'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={stopping || (!active && loopState?.status !== 'running')}
              onClick={() => void onStop()}
            >
              {stopping ? '停止中…' : '请求停止'}
            </Button>
            {active && (
              <Button variant="danger" size="sm" disabled={cancelling} onClick={() => void onCancelJob()}>
                {cancelling ? '取消中…' : '取消作业'}
              </Button>
            )}
          </span>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--tt-space-3)' }}>
          <p style={{ margin: 0, font: 'var(--tt-text-caption)', color: 'var(--tt-text-2)' }}>
            进阶功能（自动连续改进）：让 AI 自动扫描仓库里待完善的测试或小缺陷，连续多轮自动立项、改代码并跑门禁验证。初次使用建议先用上方「新建主任务…」手动派发。
          </p>
          {error && <Banner tone="danger">{error}</Banner>}
          {notice && (
            <Banner tone="info" onClose={() => setNotice(null)}>
              {notice}
            </Banner>
          )}

          {readiness && (!readiness.ready || readiness.blockers.length > 0) && (
            <Banner tone="warning">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--tt-space-1)' }}>
                <strong>当前尚未完成实时模型配置，启动实时自我迭代会被拦截：</strong>
                {readiness.blockers.map((item, idx) => (
                  <span key={`blocker-${idx}`}>• {item}</span>
                ))}
                {readiness.next_steps.length > 0 && (
                  <span style={{ font: 'var(--tt-mono-sm)', color: 'var(--tt-text-2)' }}>
                    下一步：{readiness.next_steps.join('  |  ')}
                  </span>
                )}
              </div>
            </Banner>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--tt-space-3)', alignItems: 'flex-end' }}>
            <div style={{ width: '120px' }}>
              <TextField
                label="最大轮次"
                mono
                value={maxRounds}
                onChange={(e) => setMaxRounds(e.target.value)}
                placeholder="3"
              />
            </div>
            <div style={{ width: '160px' }}>
              <Select
                label="规模档位"
                value={tier}
                options={[
                  { value: 'L1', label: 'L1（TS 原生轻量）' },
                  { value: 'L2', label: 'L2（完整 9 阶段）' },
                ]}
                onChange={(e) => setTier(e.target.value === 'L2' ? 'L2' : 'L1')}
              />
            </div>
            <Checkbox
              checked={allowKernelModify}
              onChange={setAllowKernelModify}
              label="允许修改内核 (需双钥匙授权)"
            />
            <Checkbox
              checked={dryRun}
              onChange={setDryRun}
              label="演练模式 (--dry-run)"
            />
          </div>

          {!statusData && !loading && (
            <p style={{ margin: 0, font: 'var(--tt-text-sm)', color: 'var(--tt-text-2)' }}>
              点击「检查就绪状态」以核验 6 端模型凭据与多轮进度，或点击「发现改进任务」扫描当前仓库的候选改进项。
            </p>
          )}

          {readiness && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--tt-space-2)' }}>
              <div style={{ font: 'var(--tt-text-caption)', color: 'var(--tt-text-2)' }}>六端模型就绪概览</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--tt-space-2)' }}>
                {readiness.roles.map((role) => (
                  <Tag
                    key={role.post}
                    tone={role.ready ? 'success' : 'warning'}
                    title={role.problems.length > 0 ? role.problems.join('；') : `${role.provider}/${role.model}`}
                  >
                    {postDisplayPrefix(role.post)}: {role.ready ? `${role.provider}/${role.model}` : '未就绪'}
                  </Tag>
                ))}
              </div>
            </div>
          )}

          {statusData && !loopState && (
            <p style={{ margin: 0, font: 'var(--tt-text-sm)', color: 'var(--tt-text-2)' }}>
              当前仓库尚无自我迭代会话记录（状态：空闲）。
            </p>
          )}

          {loopState && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 'var(--tt-space-2)',
                padding: 'var(--tt-space-3)',
                background: 'var(--tt-surface-2)',
                borderRadius: 'var(--tt-radius-md)',
                border: '1px solid var(--tt-border)',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--tt-space-4)', font: 'var(--tt-text-sm)' }}>
                <span>
                  已完成轮次：<strong className="tt-num">{loopState.completed_rounds}</strong> / {loopState.config.max_rounds}
                </span>
                <span>
                  连续失败：<strong className="tt-num">{loopState.consecutive_failures}</strong> / {loopState.config.max_consecutive_failures}
                </span>
                <span>
                  任务统计：完成 <strong className="tt-num">{loopState.totals.tasks_done}</strong> / 创建 <strong className="tt-num">{loopState.totals.tasks_created}</strong>
                </span>
                <span>
                  累计花费：<strong className="tt-num">${loopState.totals.cost_usd.toFixed(2)}</strong>（<span className="tt-num">{loopState.totals.tokens}</span> tokens）
                </span>
                {loopState.stop_reason && <span>停止原因：{loopState.stop_reason}</span>}
              </div>
              {loopState.rounds.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 'var(--tt-space-4)', display: 'flex', flexDirection: 'column', gap: 'var(--tt-space-1)' }}>
                  {loopState.rounds.map((r) => (
                    <li key={`round-${r.round}`} style={{ font: 'var(--tt-text-sm)', color: 'var(--tt-text-1)' }}>
                      <span style={{ font: 'var(--tt-mono-sm)' }}>R{r.round}</span>
                      {r.task_id ? ` [${r.task_id}]` : ''} {r.title} — <strong>{r.status}</strong>
                      {r.post_verify_ok !== null ? (r.post_verify_ok ? ' · 轮后门禁通过' : ' · 轮后门禁失败') : ''}
                      {r.error ? `（${r.error}）` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {candidates !== null && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--tt-space-2)' }}>
              <div style={{ font: 'var(--tt-text-caption)', color: 'var(--tt-text-2)' }}>
                候选改进任务（共 {candidates.length} 项）
              </div>
              {candidates.length === 0 ? (
                <p style={{ margin: 0, font: 'var(--tt-text-sm)', color: 'var(--tt-text-3)' }}>
                  当前未扫描到新的候选改进任务（可能已收敛）。
                </p>
              ) : (
                <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 'var(--tt-space-2)' }}>
                  {candidates.map((cand) => (
                    <li
                      key={cand.id}
                      style={{
                        padding: 'var(--tt-space-2) var(--tt-space-3)',
                        background: 'var(--tt-surface-2)',
                        borderRadius: 'var(--tt-radius-md)',
                        border: '1px solid var(--tt-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 'var(--tt-space-1)',
                      }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--tt-space-2)' }}>
                        <Tag mono>{cand.tier}</Tag>
                        <Tag tone="info">{cand.category}</Tag>
                        <strong style={{ font: 'var(--tt-text-sm)' }}>{cand.title}</strong>
                        <span style={{ font: 'var(--tt-mono-sm)', color: 'var(--tt-text-3)', marginLeft: 'auto' }}>
                          P{cand.priority} · {cand.id}
                        </span>
                      </div>
                      <div style={{ font: 'var(--tt-text-caption)', color: 'var(--tt-text-2)' }}>{cand.rationale}</div>
                      {cand.target_files.length > 0 && (
                        <div style={{ font: 'var(--tt-mono-sm)', color: 'var(--tt-text-3)' }}>
                          目标文件：{cand.target_files.join(', ')}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Card>
    </section>
  );
}
