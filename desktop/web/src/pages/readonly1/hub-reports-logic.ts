import type { HubReportsStage } from '../../api';
import { hubLetterName, hubStageName } from './hub-logic';

export type HubReportsSection = 'oracles' | 'gates' | 'audits' | 'rest';

export const HUB_REPORTS_LIMIT = 204800;

const SECTION_TITLES: Readonly<Record<HubReportsSection, string>> = {
  oracles: '基准测试', gates: '门禁', audits: '审核', rest: '其余',
};

const SECTION_SUFFIXES: Readonly<Record<HubReportsSection, readonly string[]>> = {
  oracles: [],
  gates: ['3-gate-pre', '6-gate-post'],
  audits: ['4-audit-pre', '7-audit-post'],
  rest: ['1-plan', '2-contract', '5-exec', '3j-jev', '6j-jev'],
};

const MUTATION_STATUSES: Readonly<Record<string, string>> = {
  caught: '抓住', missed: '漏掉', skipped: '跳过', error: '出错',
};

export function hubReportsSectionTitle(section: HubReportsSection): string {
  return SECTION_TITLES[section];
}

export function hubReportsStageSuffixes(section: HubReportsSection): readonly string[] {
  return SECTION_SUFFIXES[section];
}

export function hubReportsOracleLabel(ref: string, _version: number): string {
  const found = /^refs\/themis\/oracle\/(.+)\/v([0-9]+)$/.exec(ref);
  if (found === null) return ref;
  return `${found[1]} v${found[2]}`;
}

export function hubReportsShortCommit(commit: string): string {
  return commit.slice(0, 8);
}

export function hubReportsMoment(committedAt: string | null): string {
  return committedAt ?? '—';
}

export function hubReportsCount(value: number | null): string {
  return value === null ? '—' : String(value);
}

export function hubReportsMutationStatus(status: string | null): string {
  if (status === null) return '—';
  return MUTATION_STATUSES[status] ?? status;
}

export function hubReportsTruncatedNote(bytes: number): string {
  return `报告过长，原文 ${bytes} 字节，只显示了前 ${HUB_REPORTS_LIMIT} 字节`;
}

export function hubReportsHistoryNote(count: number): string {
  return `历史报告 ${count} 份`;
}

export function hubReportsCoordinatorTitle(stage: string): string {
  return /^T[0-9]{3,6}$/.test(stage) ? '协调' : stage;
}

export function hubReportsStageTitle(stage: HubReportsStage): string {
  const suffix = stage.stage.slice(stage.stage.indexOf('-') + 1);
  const isCoordinator = !stage.stage.includes('-');
  const name = isCoordinator ? hubReportsCoordinatorTitle(stage.stage) : hubStageName(suffix);
  return `${name} · ${hubLetterName(stage.worker)}`;
}
