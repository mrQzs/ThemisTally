// 角色与模型页的决策端卡：配置与凭据各自读取，慢的一条不阻塞另一条；支持通过两步写确认更改模式。
import { useCallback, useEffect, useState } from 'react';
import { getConfig, listSecrets, type ConfigData, type Envelope, type SecretsData } from '../../api';
import { Button, Dialog, Select } from '../../components';
import { KeyValueList, type KeyValueItem } from '../../components/KeyValueList';
import { useWriteFlow } from '../../writes/useWriteFlow';
import { WriteFlow } from '../../writes/WriteConfirmDialog';
import { Section } from './common-Section';
import {
  decisionsConfigValue,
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
  decisionsSecondsText,
} from './roles-decisions-logic';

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

export function DecisionsCard() {
  const [config, setConfig] = useState<ReadState<ConfigData>>({ kind: 'loading' });
  const [credentials, setCredentials] = useState<ReadState<SecretsData> | { kind: 'error' }>({ kind: 'loading' });
  const [editOpen, setEditOpen] = useState(false);
  const [selectedMode, setSelectedMode] = useState<DecisionsMode>('off');

  const reloadConfig = useCallback(async () => {
    try {
      const env = await getConfig();
      if (env.ok && env.data) setConfig({ kind: 'ok', data: env.data });
      else setConfig({ kind: 'error', env });
    } catch {
      setConfig({
        kind: 'error',
        env: { ok: false, exit_code: null, data: null, output: [], messages: [], command: ['config', 'show', '--json'], elapsed_ms: 0 },
      });
    }
  }, []);

  const { start, flow } = useWriteFlow(reloadConfig);

  useEffect(() => {
    let alive = true;
    getConfig().then((env) => {
      if (!alive) return;
      if (env.ok && env.data) setConfig({ kind: 'ok', data: env.data });
      else setConfig({ kind: 'error', env });
    }).catch(() => {
      if (alive) setConfig({ kind: 'error', env: { ok: false, exit_code: null, data: null, output: [], messages: [], command: ['config', 'show', '--json'], elapsed_ms: 0 } });
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    listSecrets().then((env) => {
      if (!alive) return;
      if (env.ok && env.data) setCredentials({ kind: 'ok', data: env.data });
      else setCredentials({ kind: 'error' });
    }).catch(() => {
      if (alive) setCredentials({ kind: 'error' });
    });
    return () => { alive = false; };
  }, []);

  if (config.kind === 'error') {
    return <Section title="决策端（JEV）"><p>{decisionsFailureText(config.env.exit_code, config.env.messages)}</p></Section>;
  }
  if (config.kind === 'loading') {
    return <Section title="决策端（JEV）"><p>读取中…</p></Section>;
  }

  const data = config.data;
  const error = decisionsErrorText(data);
  if (error !== null) return <Section title="决策端（JEV）"><p>{error}</p></Section>;

  const decisions = data.decisions;
  const currentConfigured = validMode(decisions?.configured_mode ?? decisions?.mode);
  const secretData = credentials.kind === 'ok' ? credentials.data : null;
  const found = decisionsCredentialMatch(secretData, decisions?.env_var_name);
  const credentialStatus = decisionsCredentialReadStatus(credentials.kind, secretData, decisions?.env_var_name);
  const items: KeyValueItem[] = [
    { label: '模式', value: decisionsModeText(decisions?.mode) },
    { label: '配置的模式', value: decisionsConfiguredModeText(decisions?.configured_mode) },
    ...(decisionsHasBlockingReason(decisions?.reason) ? [{ label: '未生效的原因', value: decisionsReasonText(decisions?.reason) }] : []),
    { label: '模型', value: decisionsModelText(decisions?.model) },
    { label: '端点', value: decisionsEndpointText(decisions?.base_url) },
    { label: '凭据变量', value: decisionsEnvNameText(decisions?.env_var_name) },
    { label: '凭据状态', value: decisionsCredentialText(credentialStatus, found?.source) },
    { label: '时限', value: decisionsSecondsText(decisionsConfigValue(data, 'timeout_seconds')) },
    { label: '预算', value: decisionsSecondsText(decisionsConfigValue(data, 'budget_seconds')) },
    { label: '决策点', value: decisionsPointsText(decisions?.points) },
  ];

  const onOpenEdit = () => {
    setSelectedMode(currentConfigured);
    setEditOpen(true);
  };

  const onSubmitMode = () => {
    setEditOpen(false);
    start({ action: 'config.decisions', args: { mode: selectedMode } });
  };

  return (
    <>
      <Section
        title="决策端（JEV）"
        action={
          <Button variant="ghost" size="sm" onClick={onOpenEdit}>
            更改…
          </Button>
        }
      >
        <KeyValueList items={items} />
      </Section>
      <Dialog
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="更改决策端（JEV）模式"
        footer={
          <>
            <Button variant="ghost" size="md" onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button variant="primary" size="md" onClick={onSubmitMode}>
              确认…
            </Button>
          </>
        }
      >
        <div className="tt-decisions-modal">
          <Select
            label="决策端模式"
            value={selectedMode}
            options={MODE_OPTIONS}
            onChange={(e) => setSelectedMode(validMode(e.target.value))}
          />
        </div>
      </Dialog>
      <WriteFlow flow={flow} />
    </>
  );
}
