// 七端与信箱页：页首未读、主任务列表、站主回归、新建主任务与启动 Hub 调度。
// 读取中与出错由 PageFrame 管（出错时显示内核报错原文）；一个主任务都没有且未读全 0 时走空态。
import { useCallback, useEffect, useRef, useState } from 'react';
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
  type HubStatusTask,
  type HubTaskCreateArgs,
  type JobView,
} from '../api';
import { Banner, Button, Dialog, Select, Tag, TextField } from '../components';
import { SelfIteratePanel } from '../components/SelfIteratePanel';
import { HubBeginnerGuide, HubStatusView } from './readonly1/hub-StatusView';
import { hubUnreadAllZero } from './readonly1/hub-logic';
import { HubSweepAction } from '../writes/HubSweepDialog';

// 空态判定：主任务为空且八个收件人全 0（没有信箱时的内核输出）；有未读但没主任务时不算空，未读行照常显示。
const isHubStatusEmpty = (data: HubStatusData): boolean => data.tasks.length === 0 && hubUnreadAllZero(data.unread);

const HUB_RUN_POLL_MS = 1000;
const HUB_TASK_ID_RE = /^T[0-9]{3,6}$/u;
const HUB_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,40}$/u;

function suggestNextTaskId(tasks: readonly HubStatusTask[]): string {
  let maxNo = 0;
  for (const item of tasks) {
    if (!item.task) continue;
    const match = /^T(\d+)$/u.exec(item.task);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNo) maxNo = n;
    }
  }
  const next = maxNo > 0 ? maxNo + 1 : 1;
  return `T${String(next).padStart(3, '0')}`;
}

function deriveSlug(titleText: string, taskNo: string): string {
  const ascii = titleText
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  if (ascii.length >= 2 && HUB_SLUG_RE.test(ascii)) return ascii;
  const normTask = taskNo.trim().toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 35);
  return normTask ? `task-${normTask}` : 'task-main';
}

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

function HubTaskCreateAction({
  reload,
  getSuggestedTaskId,
}: {
  reload: () => Promise<void>;
  getSuggestedTaskId: () => string;
}) {
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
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
    setSlugTouched(false);
    setTitle('');
    setBrief('');
    setTier('');
    setAfterText('');
    setJevMode('');
    setCapUsd('');
    setCapTokens('');
    setError(null);
  };

  const onOpen = () => {
    reset();
    const suggested = getSuggestedTaskId();
    setTask(suggested);
    setSlug(deriveSlug('', suggested));
    setOpen(true);
  };

  const onTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    if (!slugTouched) {
      setSlug(deriveSlug(nextTitle, task));
    }
  };

  const onTaskChange = (nextTask: string) => {
    setTask(nextTask);
    if (!slugTouched) {
      setSlug(deriveSlug(title, nextTask));
    }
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
      const badAfter = afterList.find((item) => !HUB_TASK_ID_RE.test(item));
      if (badAfter) {
        setError(`前置依赖任务编号「${badAfter}」格式不正确（应为 T 加 3~6 位数字，如 T101）`);
        setSubmitting(false);
        return;
      }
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

  const trimmedTask = task.trim();
  const trimmedSlug = slug.trim();
  const taskInvalid = trimmedTask !== '' && !HUB_TASK_ID_RE.test(trimmedTask);
  const slugInvalid = trimmedSlug !== '' && !HUB_SLUG_RE.test(trimmedSlug);
  const canSubmit =
    !submitting &&
    trimmedTask !== '' &&
    !taskInvalid &&
    trimmedSlug !== '' &&
    !slugInvalid &&
    title.trim() !== '' &&
    brief.trim() !== '';

  return (
    <>
      <Button variant="secondary" size="md" onClick={onOpen}>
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
          <p className="tt-hub-wf__intro">
            只需填好「任务标题」与「任务说明」就能派给 AI 团队自动完成；编号与标识已自动填好，高级选项保持默认即可。
          </p>
          {error && <Banner tone="danger">{error}</Banner>}
          <TextField
            label="任务标题"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            placeholder="例如：为登录页增加记住密码功能"
          />
          <label className="tt-hub-wf__field">
            <span className="tt-hub-wf__label">任务说明（Brief）</span>
            <textarea
              className="tt-hub-wf__brief"
              rows={5}
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              placeholder="写清楚背景、希望修改的模块和怎么算验收通过（支持 Markdown）"
            />
          </label>
          <div className="tt-hub-wf__grid">
            <TextField
              label="任务编号"
              mono
              value={task}
              onChange={(e) => onTaskChange(e.target.value)}
              placeholder="例如：T120"
              help="已按现有任务自动顺延编号，可按需修改"
              error={taskInvalid ? '编号格式需为大写 T 加 3~6 位数字（例如 T001、T073）' : undefined}
            />
            <TextField
              label="任务标识（slug）"
              mono
              value={slug}
              onChange={(e) => {
                setSlug(e.target.value);
                setSlugTouched(true);
              }}
              placeholder="例如：feat-auth-flow"
              help="用于分支与目录名的简短英文标识，已自动生成"
              error={slugInvalid ? '只能用小写字母、数字和短横线，且以字母或数字开头（最多 41 字符）' : undefined}
            />
          </div>
          <details className="tt-hub-wf__advanced">
            <summary className="tt-hub-wf__advanced-summary">
              <span>高级参数（可选，新手保持默认即可）</span>
              <span className="tt-hub-wf__advanced-hint">规模档位 · JEV 决策 · 前置依赖 · 费用/Token 上限</span>
            </summary>
            <div className="tt-hub-wf__advanced-body">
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
          </details>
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
  const latestTasksRef = useRef<HubStatusTask[]>([]);
  const loadHub = useCallback(
    () =>
      getHubStatus().then((env) => {
        if (env.ok && env.data) latestTasksRef.current = env.data.tasks;
        return env;
      }),
    [],
  );
  const getSuggestedTaskId = useCallback(() => suggestNextTaskId(latestTasksRef.current), []);

  return (
    <PageFrame<HubStatusData>
      title="七端与信箱"
      description="多 AI 岗位流水线协作台：把一个开发需求交给 7 个分工明确的 AI 岗位接力完成，你只需在需要拍板时打开「站主收件箱」回复"
      load={loadHub}
      isEmpty={isHubStatusEmpty}
      empty={{
        title: '这个仓库还没有 hub 的主任务',
        description:
          '什么是「七端与信箱」？7 个分工明确的 AI 岗位通过交接信箱协作完成规划、写合同、编码、测试与审核。点击右上角「新建主任务…」写下你的第一个需求，再点「启动 Hub 调度」即可自动推进；也可以直接用下方「多轮自动闭环自我迭代」自动发现并执行改进任务。',
        extra: <HubBeginnerGuide />,
        after: (reload) => <SelfIteratePanel autoLoad={false} onActivity={reload} />,
      }}
      actions={(reload) => (
        <>
          <HubTaskCreateAction reload={reload} getSuggestedTaskId={getSuggestedTaskId} />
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
