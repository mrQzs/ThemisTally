// 主任务材料夹具（示意数据）：形状照 HUB_REPORTS_ALLOW；报告与断点文本可空，计数与标签可空；纯类型导入（编译后擦除）。
import type { HubReportsData, HubReportsStage } from '../api';

const text = (value: string, truncated = false) => ({ text: value, bytes: value.length, truncated });
const emptyStage = (stage: string, worker: string): HubReportsStage => ({
  stage, worker, exists: false, report: null, state: null, report_history: 0, files: [], evidence: [], mutation: null,
});
const stage = (name: string, worker: string): HubReportsStage => ({
  ...emptyStage(name, worker), exists: true,
  report: text(`${name} 报告：门禁通过。`),
  state: text('{"step":"done"}'),
  report_history: 1,
  files: [{ name: 'result.json', bytes: 42, modified_at: '2026-12-01T03:00:00Z' }],
  evidence: [{ path: 'gate/result.json', bytes: 42, modified_at: '2026-12-01T03:00:00Z' }],
});
const names = [
  ['1-plan', 'planner-opus'], ['2-contract', 'contract-glm'], ['3-gate-pre', 'gate-sonnet'], ['3j-jev', 'jev-judge'],
  ['4-audit-pre', 'audit-sonnet'], ['5-exec', 'exec-step'], ['6-gate-post', 'gate-sonnet'], ['6j-jev', 'jev-judge'], ['7-audit-post', 'audit-sonnet'],
] as const;
const stages = names.map(([name, worker]) => stage(`T072-${name}`, worker));
stages[6] = {
  ...stages[6]!, report: { text: '很长的战后门禁报告'.repeat(100), bytes: 1200, truncated: true }, report_history: 2,
  mutation: { record: 'evidence/T072-6-gate-post/mutations.json', caught: 3, missed: 1, skipped: null, error: 0, results: [{ id: 'm1', name: '基线', status: 'caught' }] },
};

export const HUB_REPORTS_STAGE: HubReportsStage = stages[6]!;
export const HUB_REPORTS_DATA: HubReportsData = {
  schema_version: 'hub-reports.v1', task: 'T072', slug: 'materials', oracles: [
    { ref: 'refs/themis/oracle/base/v1', version: 1, commit: 'a'.repeat(40), committed_at: '2026-11-30T01:00:00Z', gate_file: 'tests/test_gate_base.py' },
    { ref: 'refs/themis/oracle/base/v2', version: 2, commit: 'b'.repeat(40), committed_at: null, gate_file: 'tests/test_gate_base.py' },
    { ref: 'refs/themis/oracle/ui/v1', version: 1, commit: 'c'.repeat(40), committed_at: '2026-11-30T02:00:00Z', gate_file: 'ts/packages/ui/test/routes-auth.test.ts' },
  ], coordinator: stage('T072', 'womovie-c8'), stages,
};
export const EMPTY_HUB_REPORTS: HubReportsData = {
  schema_version: 'hub-reports.v1', task: 'T072', slug: null, oracles: [], coordinator: null,
  stages: names.map(([name, worker]) => emptyStage(`T072-${name}`, worker)),
};
