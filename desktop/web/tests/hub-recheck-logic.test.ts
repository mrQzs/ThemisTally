import { describe, expect, it } from 'vitest';
import type { HubRecheckPreview, HubRecheckResult } from '../src/api';
import { HUB_RECHECK_TIMEOUT_SECONDS, hubRecheckConclusionRows, hubRecheckExitHint, hubRecheckPreviewRows, hubRecheckVerdictText } from '../src/pages/readonly1/hub-logic';

const preview: HubRecheckPreview = {
  task_id: 'T071', attempt: 'attempt-002', stage: '5-exec', interrupted: false,
  attempt_state: 'failed', run_exit: 1,
  last_check: { check_ok: false, check_exit: 1, status: 'failed', scope_violations: 0 },
  heavy_lane: true, lane_holder: null,
};
const result: HubRecheckResult = { task_id: 'T071', attempt: 'attempt-002', check_ok: true, status: 'passed', check_exit: 0, scope_violations: 0, audit: 'aud-1', notes: [] };

describe('重新核验纯函数', () => {
  it('预览七行逐字、顺序与值', () => {
    expect(HUB_RECHECK_TIMEOUT_SECONDS).toBe(10800);
    expect(hubRecheckPreviewRows(preview)).toEqual([
      { label: '要核验的 attempt', value: 'attempt-002' },
      { label: '执行阶段', value: '5-exec' },
      { label: 'attempt 状态', value: 'failed' },
      { label: '执行端退出码', value: '1' },
      { label: '接着被打断的那一次', value: '否' },
      { label: '上次核验', value: '没过 · 退出码 1 · 范围违规 0' },
      { label: '车道', value: '要进重活车道' },
    ]);
  });

  it('未知、没核验过与重活车道占用分别显示', () => {
    expect(hubRecheckPreviewRows({ ...preview, stage: null, interrupted: null, last_check: null, heavy_lane: true, lane_holder: 'T072' }).map((row) => row.value)).toEqual([
      'attempt-002', '—', 'failed', '1', '—', '没核验过', '要进重活车道（现在由 T072 占着）',
    ]);
    expect(hubRecheckPreviewRows({ ...preview, heavy_lane: false })[6]?.value).toBe('不进重活车道');
    expect(hubRecheckPreviewRows({ ...preview, heavy_lane: null })[6]?.value).toBe('—');
    expect(hubRecheckPreviewRows({ ...preview, last_check: { check_ok: null, check_exit: null, status: null, scope_violations: null } })[5]?.value).toBe('— · 退出码 — · 范围违规 —');
  });

  it('结论四行与三种判定', () => {
    expect(hubRecheckConclusionRows(result)).toEqual([
      { label: '核验退出码', value: '0' }, { label: '范围违规', value: '0' },
      { label: '审计编号', value: 'aud-1' }, { label: '状态', value: 'passed' },
    ]);
    expect(hubRecheckVerdictText(result)).toBe('核验通过');
    expect(hubRecheckVerdictText({ ...result, check_ok: false })).toBe('核验没过');
    expect(hubRecheckVerdictText(null)).toBe('—');
    expect(hubRecheckVerdictText({ ...result, check_ok: null })).toBe('—');
  });

  it('退出 3 与 4 的下一步文案', () => {
    expect(hubRecheckExitHint(3)).toBe('稍后再试');
    expect(hubRecheckExitHint(4)).toBe('预览之后 attempt 或主任务变了，请重新预览');
    expect(hubRecheckExitHint(1)).toBeNull();
    expect(hubRecheckExitHint(null)).toBeNull();
  });
});
