// 决策端卡的纯函数：文案与取数规则集中在这里，组件只负责渲染。
import type { ConfigData, SecretsData } from '../../api';
import { sourceTag } from '../readonly2/secrets-logic';

const MODE_TEXT: Record<string, string> = {
  off: 'off · 关闭：不调用决策模型。',
  shadow: 'shadow · 影子：调用并记录，不改输出与退出码。',
  on: 'on · 生效：答案进入提示位置。',
};

const REASON_TEXT: Record<string, string> = {
  not_configured: '没有配置 decisions，默认关闭。',
  configured_off: '配置里写的是 off。',
  configured: '配置里写的就是这个模式。',
  marker: '存在标记文件 .agent/DECISIONS_OFF，等同关闭。',
  plugin_disabled: '插件没启用（plugins.enabled 里没有 decisions），等同关闭。',
  permission_missing: '权限里没有 network-decisions，等同关闭。',
  plugin_missing: '插件目录不存在，等同关闭。',
};

export function decisionsModeText(mode: string | null | undefined): string {
  return mode === undefined || mode === null ? '—' : MODE_TEXT[mode] ?? '—';
}

export function decisionsReasonText(reason: string | null | undefined): string {
  return reason === undefined || reason === null ? '—' : REASON_TEXT[reason] ?? '—';
}

export function decisionsEndpointText(baseUrl: string | null | undefined): string {
  if (!baseUrl) return '—';
  try {
    return new URL(baseUrl).origin;
  } catch {
    return '—';
  }
}

export function decisionsPointsText(points: string[] | null | undefined): string {
  return points && points.length > 0 ? points.join('、') : '无';
}

export function decisionsSecondsText(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value} 秒` : '缺省';
}

export function decisionsCredentialText(status: 'loading' | 'error' | 'missing' | 'found', source?: string): string {
  if (status === 'found') return `已录入（${sourceTag(source ?? '').label}）`;
  return { loading: '读取中', error: '读不出', missing: '未录入' }[status];
}

export function decisionsHasBlockingReason(reason: string | null | undefined): boolean {
  return reason === 'marker' || reason === 'plugin_disabled' || reason === 'permission_missing' || reason === 'plugin_missing';
}

export function decisionsConfiguredModeText(mode: string | null | undefined): string {
  return mode ?? '—';
}

export function decisionsModelText(model: string | null | undefined): string {
  return model ?? '—';
}

export function decisionsEnvNameText(name: string | null | undefined): string {
  return name ?? '—';
}

export function decisionsConfigValue(data: ConfigData | null, key: string): unknown {
  const row = data?.keys?.find((item) => item.key === 'decisions');
  const value = row?.value;
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

export type DecisionsCredentialStatus = 'loading' | 'error' | 'missing' | 'found';

export function decisionsCredentialMatch(secrets: SecretsData | null, envName: string | null | undefined) {
  const rows = secrets?.secrets ?? [];
  return rows.find((row) => row.used_by?.some((used) => used.kind === 'decisions'))
    ?? rows.find((row) => row.name === envName) ?? null;
}

export function decisionsCredentialStatus(secrets: SecretsData | null, envName: string | null | undefined): DecisionsCredentialStatus {
  const found = decisionsCredentialMatch(secrets, envName);
  return found && found.source !== 'none' ? 'found' : 'missing';
}

export function decisionsCredentialReadStatus(
  phase: 'loading' | 'error' | 'ok',
  secrets: SecretsData | null,
  envName: string | null | undefined,
): DecisionsCredentialStatus {
  if (phase === 'loading') return 'loading';
  if (phase === 'error') return 'error';
  return decisionsCredentialStatus(secrets, envName);
}

export function decisionsErrorText(data: ConfigData | null): string | null {
  const error = data?.decisions?.error;
  return typeof error === 'string' && error.length > 0 ? error : null;
}

export function decisionsFailureText(exitCode: number | null, messages: string[]): string {
  const head = `没能读到决策端配置：命令 config show --json 返回退出码 ${exitCode}。`;
  return messages.length > 0 ? `${head}${messages.join('；')}` : head;
}
