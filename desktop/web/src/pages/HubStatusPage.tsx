// 七端与信箱页：页首未读、主任务列表、站主回归、新建主任务与启动 Hub 调度。
// 读取中与出错由 PageFrame 管（出错时显示内核报错原文）；一个主任务都没有且未读全 0 时走空态。
import { useEffect, useState } from 'react';
import { PageFrame } from '../shell/PageFrame';
import {
  cancelJob,
  createHubTask,
  getHubInbox,
  getHubLetters,
  getHubStatus,
  getJob,
  startHubRun,
  type HubStatusData,
  type HubTaskCreateArgs,
  type JobView,
} from '../api';
import { Banner, Button, Dialog, Select, Tag, TextField } from '../components';
import { SelfIteratePanel } from '../components/SelfIteratePanel';
import { HubStatusView } from './readonly1/hub-StatusView';
import { hubUnreadAllZero } from './readonly1/hub-logic';
import { HubSweepAction } from '../writes/HubSweepDialog';

// 空态判定：主任务为空且八个收件人全 0（没有信箱时的内核输出）；有未读但没主任务时不算空，未读行照常显示。
const isHubStatusEmpty = (data: HubStatusData): boolean => data.tasks.length === 0 && hubUnreadAllZero(data.unread);

const HUB_RUN_POLL_MS = 1000;

function isJobActive(job: JobView | null): boolean {
  return job !== null && (job.state === 'queued' || job.state === 'running');
}

function jobStateLabel(state: JobView['state']): string {
  if (state === 'queued') return '排队中';
  if (state === 'running') return '调度运行中';
  if (state === 'succeeded') return '调度完成';
  if (state === 'cancelled') return '调度已取消';
  if (state === 'timed_out') return '调度超时';
  return '调度失败';
}

function jobStateTone(state: JobView['state']): 'neutral' | 'success' | 'attention' | 'danger' {
  if (state === 'succeeded') return 'success';
  if (state === 'running' || state === 'queued') return 'attention';
  if (state === 'failed' || state === 'timed_out') return 'danger';
  return 'neutral';
}

function HubTaskCreateAction({ reload }: { reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState('');
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [brief, setBrief] = useState('');
  const [tier, setTier] = useState<'' | 'L1' | 'L2'>('');
  const [afterText, setAfterText] = useState('');
  const [jevMode, setJevMode] = useState<'' | 'off' | 'advisory' | 'gating' | 'no_jev'>('');
  const [capUsd, setCapUsd] = useState('');
  const [capTokens, setCapTokens] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setTask('');
    setSlug('');
    setTitle('');
    setBrief('');
    setTier('');
    setAfterText('');
    setJevMode('');
    setCapUsd('');
    setCapTokens('');
    setError(null);
  };

  const onSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const payload: HubTaskCreateArgs = {
        task: task.trim(),
        slug: slug.trim(),
        title: title.trim(),
        brief,
      };
      if (tier !== '') payload.tier = tier;
      const afterList = afterText
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (afterList.length > 0) payload.after = afterList;
      if (jevMode === 'no_jev') payload.no_jev = true;
      else if (jevMode !== '') payload.jev = jevMode;
      if (capUsd.trim() !== '') {
        const parsed = Number(capUsd.trim());
        if (!Number.isFinite(parsed) || parsed <= 0) {
          setError('预算上限（USD）必须是正数');
          setSubmitting(false);
          return;
        }
        payload.cap_usd = parsed;
      }
      if (capTokens.trim() !== '') {
        const parsed = Number(capTokens.trim());
        if (!Number.isInteger(parsed) || parsed <= 0) {
          setError('Token 上限必须是正整数');
          setSubmitting(false);
          return;
        }
        payload.cap_tokens = parsed;
      }
      const res = await createHubTask(payload);
      if (res.status === 200 && res.body.ok) {
        reset();
        setOpen(false);
        await reload();
      } else {
        setError(res.body.messages[0] ?? (res.body.output.join('\n') || '创建主任务失败'));
      }
    } catch {
      setError('创建主任务失败：服务没有回应');
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit = !submitting && task.trim() !== '' && slug.trim() !== '' && title.trim() !== '' && brief.trim() !== '';

  return (
    <>
      <Button
        variant="secondary"
        size="md"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        新建主任务…
      </Button>
      <Dialog
        open={open}
        onClose={() => !submitting && setOpen(false)}
        dismissible={!submitting}
        title="新建主任务"
        footer={
          <>
            <Button variant="ghost" size="md" disabled={submitting} onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button variant="primary" size="md" disabled={!canSubmit} onClick={() => void onSubmit()}>
              {submitting ? '正在创建…' : '创建主任务'}
            </Button>
          </>
        }
      >
        <div className="tt-hub-wf">
          {error && <Banner tone="danger">{error}</Banner>}
          <div className="tt-hub-wf__grid">
            <TextField
              label="任务编号"
              mono
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="例如：T120"
            />
            <TextField
              label="任务标识（slug）"
              mono
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="例如：feat-auth-flow"
            />
          </div>
          <TextField
            label="任务标题"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="简明描述主任务目标"
          />
          <label className="tt-hub-wf__field">
            <span className="tt-hub-wf__label">任务说明（Brief）</span>
            <textarea
              className="tt-hub-wf__brief"
              rows={5}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="输入任务背景、范围与验收标准（Markdown）"
            />
          </label>
          <div className="tt-hub-wf__grid">
            <Select
              label="规模档位（可选）"
              value={tier}
              options={[
                { value: '', label: '默认（L2）' },
                { value: 'L1', label: 'L1（轻量）' },
                { value: 'L2', label: 'L2（标准）' },
              ]}
              onChange={(e) => {
                const v = e.target.value;
                setTier(v === 'L1' || v === 'L2' ? v : '');
              }}
            />
            <Select
              label="JEV 决策（可选）"
              value={jevMode}
              options={[
                { value: '', label: '遵循仓库配置' },
                { value: 'advisory', label: 'advisory（建议）' },
                { value: 'gating', label: 'gating（门禁）' },
                { value: 'off', label: 'off（关闭）' },
                { value: 'no_jev', label: '禁用 JEV（--no-jev）' },
              ]}
              onChange={(e) => {
                const v = e.target.value;
                setJevMode(v === 'off' || v === 'advisory' || v === 'gating' || v === 'no_jev' ? v : '');
              }}
            />
          </div>
          <div className="tt-hub-wf__grid">
            <TextField
              label="前置依赖任务（可选）"
              mono
              value={afterText}
              onChange={(e) => setAfterText(e.target.value)}
              placeholder="逗号分隔，如 T101, T102"
            />
            <TextField
              label="费用上限 USD（可选）"
              mono
              value={capUsd}
              onChange={(e) => setCapUsd(e.target.value)}
              placeholder="例如：15"
            />
          </div>
          <TextField
            label="Token 上限（可选）"
            mono
            value={capTokens}
            onChange={(e) => setCapTokens(e.target.value)}
            placeholder="例如：500000"
          />
        </div>
      </Dialog>
    </>
  );
}

function HubRunAction({ reload }: { reload: () => Promise<void> }) {
  const [job, setJob] = useState<JobView | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = isJobActive(job);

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
                const msg = next.envelope?.messages[0] ?? next.reason ?? 'Hub 调度执行失败';
                setError(msg);
              }
              await reload();
            }
          }
        },
        () => {
          // 等待下一次轮询
        },
      );
    }, HUB_RUN_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [job, reload]);

  const onStart = async () => {
    setStarting(true);
    setError(null);
    try {
      const res = await startHubRun();
      if (res.status === 201 && res.body.ok && res.body.data) {
        setJob(res.body.data);
      } else {
        setError(res.body.messages[0] ?? (res.body.output.join('\n') || '启动 Hub 调度失败'));
      }
    } catch {
      setError('启动 Hub 调度失败：服务没有回应');
    } finally {
      setStarting(false);
    }
  };

  const onCancel = async () => {
    if (!job) return;
    setCancelling(true);
    try {
      const res = await cancelJob(job.id);
      if (res.status === 200 && res.body.ok && res.body.data) {
        setJob(res.body.data);
      } else {
        setError(res.body.messages[0] ?? '取消 Hub 调度失败');
      }
    } catch {
      setError('取消 Hub 调度失败：服务没有回应');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <span className="tt-hub-run">
      <Button variant="primary" size="md" disabled={starting || active} onClick={() => void onStart()}>
        {starting ? '正在启动…' : active ? '调度运行中…' : '启动 Hub 调度'}
      </Button>
      {job && <Tag tone={jobStateTone(job.state)}>{jobStateLabel(job.state)}</Tag>}
      {active && (
        <Button variant="ghost" size="sm" disabled={cancelling} onClick={() => void onCancel()}>
          {cancelling ? '正在取消…' : '取消调度'}
        </Button>
      )}
      {error && <span className="tt-hub-run__error">{error}</span>}
    </span>
  );
}

export default function HubStatusPage() {
  return (
    <PageFrame<HubStatusData>
      title="七端与信箱"
      load={getHubStatus}
      isEmpty={isHubStatusEmpty}
      empty={{ title: '这个仓库还没有 hub 的主任务' }}
      actions={(reload) => (
        <>
          <HubTaskCreateAction reload={reload} />
          <HubRunAction reload={reload} />
          <HubSweepAction />
        </>
      )}
    >
      {(data, reload) => (
        <>
          <HubStatusView data={data} getLetters={getHubLetters} getInbox={getHubInbox} reload={reload} />
          <SelfIteratePanel autoLoad={false} onActivity={reload} />
        </>
      )}
    </PageFrame>
  );
}
