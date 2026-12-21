// JEV 决策端配置对话框（t104）：并行环境检测、doctor 作业轮询/取消、模式选择与 useWriteFlow 保存。
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelJob,
  getConfig,
  getJob,
  listSecrets,
  startJob,
  type ConfigData,
  type Envelope,
  type JobView,
  type SecretsData,
} from '../api';
import { Button, Dialog, Select, Tag } from '../components';
import {
  decisionsConfiguredModeText,
  decisionsCredentialMatch,
  decisionsCredentialReadStatus,
  decisionsCredentialText,
  decisionsEndpointText,
  decisionsEnvNameText,
  decisionsErrorText,
  decisionsFailureText,
  decisionsHasBlockingReason,
  decisionsModeText,
  decisionsModelText,
  decisionsPointsText,
  decisionsReasonText,
} from '../pages/readonly1/roles-decisions-logic';
import { useWriteFlow } from './useWriteFlow';
import { WriteFlow } from './WriteConfirmDialog';
import './jev-config-dialog.css';

type ReadState<T> = { kind: 'loading' } | { kind: 'error'; env: Envelope<T> } | { kind: 'ok'; data: T };
type DecisionsMode = 'off' | 'shadow' | 'on';

const MODE_OPTIONS: { value: DecisionsMode; label: string }[] = [
  { value: 'off', label: 'off · 关闭（不调用决策模型）' },
  { value: 'shadow', label: 'shadow · 影子（调用并记录，不改输出与退出码）' },
  { value: 'on', label: 'on · 生效（答案进入提示位置）' },
];

function validMode(value: string | null | undefined): DecisionsMode {
  return value === 'on' || value === 'shadow' || value === 'off' ? value : 'off';
}

function isTerminalState(state: string): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled' || state === 'timed_out';
}

export function JevConfigAction({ reload }: { reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="md" onClick={() => setOpen(true)}>
        JEV 决策端配置…
      </Button>
      {open && <JevConfigDialog onClose={() => setOpen(false)} reload={reload} />}
    </>
  );
}

export function JevConfigDialog({ onClose, reload }: { onClose: () => void; reload: () => Promise<void> }) {
  const [config, setConfig] = useState<ReadState<ConfigData>>({ kind: 'loading' });
  const [credentials, setCredentials] = useState<ReadState<SecretsData> | { kind: 'error' }>({ kind: 'loading' });
  const [job, setJob] = useState<JobView | null>(null);
  const [jobCreating, setJobCreating] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<DecisionsMode>('off');
  const [userTouchedMode, setUserTouchedMode] = useState(false);
  const [diagShown, setDiagShown] = useState(false);
  const fetchSeqRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const aliveRef = useRef(true);

  const recheck = useCallback(() => {
    const seq = fetchSeqRef.current + 1;
    fetchSeqRef.current = seq;
    setConfig({ kind: 'loading' });
    setCredentials({ kind: 'loading' });
    getConfig().then((env) => {
      if (!aliveRef.current || fetchSeqRef.current !== seq) return;
      if (env.ok && env.data) setConfig({ kind: 'ok', data: env.data });
      else setConfig({ kind: 'error', env });
    }).catch(() => {
      if (!aliveRef.current || fetchSeqRef.current !== seq) return;
      setConfig({
        kind: 'error',
        env: { ok: false, exit_code: null, data: null, output: [], messages: [], command: ['config', 'show', '--json'], elapsed_ms: 0 },
      });
    });
    listSecrets().then((env) => {
      if (!aliveRef.current || fetchSeqRef.current !== seq) return;
      if (env.ok && env.data) setCredentials({ kind: 'ok', data: env.data });
      else setCredentials({ kind: 'error' });
    }).catch(() => {
      if (!aliveRef.current || fetchSeqRef.current !== seq) return;
      setCredentials({ kind: 'error' });
    });
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    recheck();
    return () => {
      aliveRef.current = false;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [recheck]);

  const decisions = config.kind === 'ok' ? config.data.decisions : null;
  useEffect(() => {
    if (!userTouchedMode && decisions) {
      setSelectedMode(validMode(decisions.configured_mode ?? decisions.mode));
    }
  }, [decisions, userTouchedMode]);

  const pollJobId = job?.id ?? null;
  const pollJobActive = job != null && (job.state === 'queued' || job.state === 'running');

  useEffect(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (pollJobId && pollJobActive) {
      const id = pollJobId;
      pollTimerRef.current = setInterval(() => {
        if (!aliveRef.current) return;
        getJob(id).then((reply) => {
          if (!aliveRef.current) return;
          if (reply.status === 200 && reply.body.ok && reply.body.data) {
            setJob((prev) => {
              if (!prev || (prev.state !== 'queued' && prev.state !== 'running')) return prev;
              return reply.body.data as JobView;
            });
          } else if (reply.status === 404) {
            setJob((prev) => {
              if (!prev || (prev.state !== 'queued' && prev.state !== 'running')) return prev;
              return { ...prev, state: 'failed', envelope: reply.body };
            });
          }
        }).catch(() => {});
      }, 500);
    }
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [pollJobId, pollJobActive]);

  const { start, flow, busy: writeBusy } = useWriteFlow(async () => {
    recheck();
    await reload();
  });

  const handleRunDoctor = () => {
    if (jobCreating || (job && (job.state === 'queued' || job.state === 'running'))) return;
    setJobCreating(true);
    setDiagError(null);
    setDiagShown(true);
    startJob('doctor').then((reply) => {
      if (!aliveRef.current) return;
      setJobCreating(false);
      if (reply.status === 201 && reply.body.ok && reply.body.data) {
        setJob(reply.body.data);
      } else {
        const msgs = reply.body.messages.join('；');
        setDiagError(`诊断没能启动：${msgs || '内核没有给出原因'}`);
        setJob(null);
      }
    }).catch(() => {
      if (!aliveRef.current) return;
      setJobCreating(false);
      setDiagError('诊断没能启动：服务没有回应');
      setJob(null);
    });
  };

  const handleCancelDoctor = () => {
    if (!job) return;
    cancelJob(job.id).then((reply) => {
      if (!aliveRef.current) return;
      if (reply.status === 200 && reply.body.ok && reply.body.data) {
        setJob(reply.body.data);
      } else {
        const msgs = reply.body.messages.join('；');
        setDiagError(`取消诊断失败：${msgs || '服务没有回应'}`);
      }
    }).catch(() => {
      if (!aliveRef.current) return;
      setDiagError('取消诊断失败：服务没有回应');
    });
  };

  const handleSave = () => {
    start({ action: 'config.decisions', args: { mode: selectedMode }, direct: true });
  };

  const secretData = credentials.kind === 'ok' ? credentials.data : null;
  const found = decisionsCredentialMatch(secretData, decisions?.env_var_name);
  const credStatus = decisionsCredentialReadStatus(
    credentials.kind === 'error' ? 'error' : credentials.kind === 'loading' ? 'loading' : 'ok',
    secretData,
    decisions?.env_var_name,
  );

  const modeBadge = (): { tone: 'success' | 'info' | 'neutral'; text: string } => {
    const m = decisions?.mode;
    if (m === 'on') return { tone: 'success', text: '生效' };
    if (m === 'shadow') return { tone: 'info', text: '影子' };
    return { tone: 'neutral', text: '关闭' };
  };

  const configuredBadge = (): { tone: 'success' | 'warning' | 'neutral'; text: string } => {
    const m = decisions?.mode;
    const cm = decisions?.configured_mode;
    const validModes = ['off', 'shadow', 'on'];
    if (m && cm && validModes.includes(m) && validModes.includes(cm)) {
      return m === cm ? { tone: 'success', text: '一致' } : { tone: 'warning', text: '未一致' };
    }
    return { tone: 'neutral', text: '未知' };
  };

  const reasonBadge = (): { tone: 'warning' | 'neutral'; text: string } => {
    return decisionsHasBlockingReason(decisions?.reason)
      ? { tone: 'warning', text: '已拦截' }
      : { tone: 'neutral', text: '说明' };
  };

  const envVarBadge = (): { tone: 'info' | 'warning'; text: string } => {
    const name = decisions?.env_var_name;
    return typeof name === 'string' && name.trim().length > 0
      ? { tone: 'info', text: '已配置' }
      : { tone: 'warning', text: '未配置' };
  };

  const credBadge = (): { tone: 'success' | 'warning' | 'neutral' | 'danger'; text: string } => {
    if (credStatus === 'found') return { tone: 'success', text: '已录入' };
    if (credStatus === 'missing') return { tone: 'warning', text: '未录入' };
    if (credStatus === 'loading') return { tone: 'neutral', text: '读取中' };
    return { tone: 'danger', text: '读不出' };
  };

  const markerBadge = (): { tone: 'danger' | 'success' | 'neutral'; text: string } => {
    const m = decisions?.marker_present;
    if (m === true) return { tone: 'danger', text: '已停用' };
    if (m === false) return { tone: 'success', text: '正常' };
    return { tone: 'neutral', text: '未知' };
  };

  const markerValue = (): string => {
    const m = decisions?.marker_present;
    if (m === true) return '存在 .agent/DECISIONS_OFF 标记';
    if (m === false) return '没有停用标记';
    return '—';
  };

  const batteryBadge = (): { tone: 'success' | 'warning' | 'neutral'; text: string } => {
    const bl = decisions?.battery_lock;
    if (bl === 'ok') return { tone: 'success', text: '正常' };
    if (bl === 'drift' || bl === 'link') return { tone: 'warning', text: '告警' };
    return { tone: 'neutral', text: '未知' };
  };

  const batteryValue = (): string => {
    const bl = decisions?.battery_lock;
    return typeof bl === 'string' ? bl : '—';
  };

  const modelBadge = (): { tone: 'success' | 'warning'; text: string } => {
    const m = decisions?.model;
    return typeof m === 'string' && m.length > 0
      ? { tone: 'success', text: '已配置' }
      : { tone: 'warning', text: '未配置' };
  };

  const endpointBadge = (): { tone: 'success' | 'warning'; text: string } => {
    const val = decisionsEndpointText(decisions?.base_url);
    return val !== '—' ? { tone: 'success', text: '已配置' } : { tone: 'warning', text: '未配置' };
  };

  const pointsBadge = (): { tone: 'success' | 'neutral'; text: string } => {
    const p = decisions?.points;
    return Array.isArray(p) && p.length > 0
      ? { tone: 'success', text: '已配置' }
      : { tone: 'neutral', text: '无' };
  };

  const doctorStatusBadge = (): { tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; text: string } => {
    if (jobCreating) return { tone: 'info', text: '检测中' };
    if (!job) return { tone: 'neutral', text: '—' };
    switch (job.state) {
      case 'queued': return { tone: 'neutral', text: '排队' };
      case 'running': return { tone: 'info', text: '检测中' };
      case 'succeeded':
        return job.envelope?.ok === true
          ? { tone: 'success', text: '通过' }
          : { tone: 'warning', text: '发现问题' };
      case 'failed': return { tone: 'danger', text: '失败' };
      case 'cancelled': return { tone: 'neutral', text: '已取消' };
      case 'timed_out': return { tone: 'warning', text: '超时' };
      default: return { tone: 'neutral', text: '—' };
    }
  };

  const doctorOutput = (): string | null => {
    if (!job || !isTerminalState(job.state) || !job.envelope) return null;
    const env = job.envelope;
    const lines = [...(env.output ?? []), ...(env.messages ?? [])];
    if (lines.length > 0) return lines.join('\n');
    if (env.data !== null && env.data !== undefined) return JSON.stringify(env.data, null, 2);
    return '（诊断没有输出）';
  };

  const goSecrets = () => {
    window.location.hash = '#/secrets';
    onClose();
  };

  const renderContent = () => {
    if (config.kind === 'loading' && credentials.kind === 'loading') {
      return <p className="jev-loading">正在检测环境…</p>;
    }
    if (config.kind === 'error') {
      return <p className="jev-loading">{decisionsFailureText(config.env.exit_code, config.env.messages)}</p>;
    }
    if (config.kind === 'ok') {
      const data = config.data;
      const error = decisionsErrorText(data);
      if (error !== null) return <p className="jev-loading">{error}</p>;
    }

    const mb = modeBadge();
    const cb = configuredBadge();
    const rb = reasonBadge();
    const evb = envVarBadge();
    const crb = credBadge();
    const mrb = markerBadge();
    const blb = batteryBadge();
    const mob = modelBadge();
    const epb = endpointBadge();
    const ptb = pointsBadge();

    return (
      <div className="jev-rows">
        <div className="jev-group">
          <h3 className="jev-group__title">模式</h3>
          <dl>
            <div className="jev-row">
              <dt>当前生效模式</dt>
              <dd>{decisionsModeText(decisions?.mode)} <Tag tone={mb.tone}>{mb.text}</Tag></dd>
            </div>
            <div className="jev-row">
              <dt>配置的模式</dt>
              <dd>{decisionsConfiguredModeText(decisions?.configured_mode)} <Tag tone={cb.tone}>{cb.text}</Tag></dd>
            </div>
            <div className="jev-row">
              <dt>未生效原因</dt>
              <dd>{decisionsReasonText(decisions?.reason)} <Tag tone={rb.tone}>{rb.text}</Tag></dd>
            </div>
          </dl>
        </div>

        <div className="jev-group">
          <h3 className="jev-group__title">凭据</h3>
          <dl>
            <div className="jev-row">
              <dt>凭据变量</dt>
              <dd>{decisionsEnvNameText(decisions?.env_var_name)} <Tag tone={evb.tone}>{evb.text}</Tag></dd>
            </div>
            <div className="jev-row">
              <dt>凭据状态</dt>
              <dd>{decisionsCredentialText(credStatus, found?.source)} <Tag tone={crb.tone}>{crb.text}</Tag></dd>
            </div>
          </dl>
          {credStatus === 'missing' && (
            <div className="jev-actions">
              <Button variant="secondary" size="sm" onClick={goSecrets}>前往凭据页配置</Button>
            </div>
          )}
        </div>

        <div className="jev-group">
          <h3 className="jev-group__title">策略与安全锁</h3>
          <dl>
            <div className="jev-row">
              <dt>停用标记</dt>
              <dd>{markerValue()} <Tag tone={mrb.tone}>{mrb.text}</Tag></dd>
            </div>
            <div className="jev-row">
              <dt>电池锁</dt>
              <dd>{batteryValue()} <Tag tone={blb.tone}>{blb.text}</Tag></dd>
            </div>
          </dl>
        </div>

        <div className="jev-group">
          <h3 className="jev-group__title">模型、端点与决策点</h3>
          <dl>
            <div className="jev-row">
              <dt>模型</dt>
              <dd>{decisionsModelText(decisions?.model)} <Tag tone={mob.tone}>{mob.text}</Tag></dd>
            </div>
            <div className="jev-row">
              <dt>端点</dt>
              <dd>{decisionsEndpointText(decisions?.base_url)} <Tag tone={epb.tone}>{epb.text}</Tag></dd>
            </div>
            <div className="jev-row">
              <dt>决策点</dt>
              <dd>{decisionsPointsText(decisions?.points)} <Tag tone={ptb.tone}>{ptb.text}</Tag></dd>
            </div>
          </dl>
        </div>

        <div className="jev-actions">
          <Button variant="secondary" size="sm" onClick={recheck}>重新检测</Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleRunDoctor}
            disabled={jobCreating || (job !== null && (job.state === 'queued' || job.state === 'running'))}
          >
            运行环境诊断
          </Button>
          {job && (job.state === 'queued' || job.state === 'running') && (
            <Button variant="secondary" size="sm" onClick={handleCancelDoctor}>取消诊断</Button>
          )}
        </div>

        {diagShown && (
          <div className="jev-diag">
            <h3 className="jev-group__title">内核环境诊断</h3>
            <div className="jev-diag__status">
              <span className="jev-diag__status-label">诊断状态</span>
              {(() => {
                const dsb = doctorStatusBadge();
                return <Tag tone={dsb.tone}>{dsb.text}</Tag>;
              })()}
            </div>
            {doctorOutput() !== null && (
              <pre className="jev-diag__output">{doctorOutput()}</pre>
            )}
            {diagError && <pre className="jev-diag__error">{diagError}</pre>}
          </div>
        )}

        <div className="jev-config">
          <h3 className="jev-config__title">JEV 模式配置</h3>
          <Select
            label="决策端模式"
            value={selectedMode}
            options={MODE_OPTIONS}
            onChange={(e) => {
              setUserTouchedMode(true);
              setSelectedMode(validMode(e.target.value));
            }}
          />
        </div>
      </div>
    );
  };

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title="JEV 决策端配置"
        size="lg"
        footer={
          <div className="jev-footer">
            <Button variant="ghost" size="md" onClick={onClose}>关闭</Button>
            <Button variant="primary" size="md" onClick={handleSave} disabled={writeBusy}>保存配置</Button>
          </div>
        }
      >
        <div className="jev-dialog">
          {renderContent()}
        </div>
      </Dialog>
      <WriteFlow flow={flow} />
    </>
  );
}
