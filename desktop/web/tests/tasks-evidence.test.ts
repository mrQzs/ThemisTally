// 证据文件的纯逻辑自测（合同 Steps 3、D07）：挑文件、挑字段、结果分类、最新一次、分支与落地。
import { describe, expect, it } from 'vitest';
import {
  branchPaths,
  branchRecordOf,
  checkConclusionOf,
  checkRunOf,
  checkRunPaths,
  checkRunNumberOf,
  classifyCheckResult,
  integrationPath,
  integrationRecordOf,
  isAbortedRun,
  latestBranchIndex,
  latestVerdictPaths,
  parseJsonObject,
  SCOPE_SCOPE_LABELS,
  SCOPE_STATUS_LABELS,
  scopeOf,
  shortBranch,
  shortCommit,
  verdictOf,
  type EvidenceItem,
} from '../src/pages/tasks/tasks-evidence';

const ev = (...paths: string[]): EvidenceItem[] => paths.map((path) => ({ path, bytes: 100 }));

const result = (id: string, over: Record<string, unknown> = {}) => ({
  id, required: true, expected_exit_code: 0, status: 'passed', passed: true, exit_code: 0,
  wall_seconds: 1.5, reason: '', ...over,
});

const checks = (over: Record<string, unknown> = {}) => ({
  mode: 'fresh', covers_all_required: true, all_required_passed: true,
  results: [result('V01', { reason: undefined })], ...over,
});

describe('从清单挑路径', () => {
  it('各次检查按编号数值升序，99 在 100 前面', () => {
    expect(checkRunPaths(ev('checks/100/checks.json', 'checks/99/checks.json', 'checks/02/checks.json')))
      .toEqual(['checks/02/checks.json', 'checks/99/checks.json', 'checks/100/checks.json']);
    expect(checkRunNumberOf('checks/07/checks.json')).toBe('07');
  });

  it('嵌套目录里的同名文件不算', () => {
    expect(checkRunPaths(ev('nested/checks/01/checks.json'))).toEqual([]);
    expect(branchPaths(ev('nested/branch-a.json'))).toEqual([]);
    expect(integrationPath(ev('nested/integrations/01/integration.json'))).toBeNull();
    expect(latestVerdictPaths(ev('nested/verdicts/02.json'))).toBeNull();
  });

  it('清单里没有这些文件时给空', () => {
    expect(checkRunPaths(ev('summary.md'))).toEqual([]);
    expect(branchPaths(ev('summary.md'))).toEqual([]);
    expect(integrationPath(ev('summary.md'))).toBeNull();
    expect(latestVerdictPaths(ev('summary.md'))).toBeNull();
  });

  it('最新结论取编号最大的那份，并说出同名 .md 在不在', () => {
    expect(latestVerdictPaths(ev('verdicts/02.json', 'verdicts/01.json'))).toEqual({ json: 'verdicts/02.json', md: null });
    expect(latestVerdictPaths(ev('verdicts/02.json', 'verdicts/02.md')))
      .toEqual({ json: 'verdicts/02.json', md: 'verdicts/02.md' });
    expect(latestVerdictPaths(ev('verdicts/99.json', 'verdicts/100.json'))?.json).toBe('verdicts/100.json');
  });

  it('分支只认根目录的 branch-*.json，落地取编号最大的 integration.json', () => {
    expect(branchPaths(ev('branch-message.txt', 'branch-rework.json', 'branch-main.json')))
      .toEqual(['branch-main.json', 'branch-rework.json']);
    expect(integrationPath(ev('integrations/01/integration.json', 'integrations/07/integration.json')))
      .toBe('integrations/07/integration.json');
  });
});

describe('JSON 的宽容读取', () => {
  it('顶层不是对象、坏 JSON、空数组都当没有', () => {
    expect(parseJsonObject('{不是 JSON')).toBeNull();
    expect(parseJsonObject('[1,2]')).toBeNull();
    expect(parseJsonObject('null')).toBeNull();
    expect(parseJsonObject('"x"')).toBeNull();
    expect(parseJsonObject('{"a":1}')).toEqual({ a: 1 });
  });
});

describe('检查结果的分类', () => {
  it('七种形状各归各类，判定次序固定', () => {
    expect(classifyCheckResult(result('a'))).toBe('passed');
    expect(classifyCheckResult(result('b', { status: 'failed', passed: false }))).toBe('failed');
    expect(classifyCheckResult(result('c', { status: 'failed', passed: false, timed_out: true }))).toBe('timed_out');
    expect(classifyCheckResult(result('d', { status: 'failed', passed: false, interrupted: true }))).toBe('interrupted');
    expect(classifyCheckResult(result('e', { status: 'blocked', passed: false, spawn_error: 'spawn ENOENT' }))).toBe('not_started');
    expect(classifyCheckResult(result('f', { status: 'blocked', passed: false }))).toBe('not_started');
    expect(classifyCheckResult(result('g', { status: undefined, passed: undefined }))).toBe('unknown');
    // spawn_error 优先于 timed_out
    expect(classifyCheckResult({ spawn_error: 'x', timed_out: true, passed: false })).toBe('not_started');
    // 空串不算没起来
    expect(classifyCheckResult({ spawn_error: '', status: 'blocked', passed: false })).toBe('not_started');
    expect(classifyCheckResult({ spawn_error: '', passed: false })).toBe('failed');
  });

  it('缺字段与类型不对的项按「没有」排', () => {
    const run = checkRunOf(checks({ results: [
      { id: 'V01' },
      '不是对象',
      { id: 7, required: 'yes', exit_code: 'x', wall_seconds: 'y', reason: 3 },
    ] }));
    expect(run.rows.map((r) => r.id)).toEqual(['V01', '—']);
    expect(run.rows[1]).toEqual({
      id: '—', required: false, kind: 'unknown', exitCode: '—', expected: '—', wall: '—', reason: '—',
    });
    expect(run.rows[0].expected).toBe('—');
    expect(run.rows[0].reason).toBe('—');
  });

  it('用时取一位小数，退出码为 null 写「—」', () => {
    const run = checkRunOf(checks({ results: [
      result('V01', { wall_seconds: 12.34 }),
      result('V02', { exit_code: null }),
      result('V03', { wall_seconds: 60 }),
    ] }));
    expect(run.rows.map((r) => r.wall)).toEqual(['12.3 秒', '1.5 秒', '60.0 秒']);
    expect(run.rows[1].exitCode).toBe('—');
    expect(run.rows[1].expected).toBe('0');
  });
});

describe('检查结论', () => {
  it('结论四种：全过、跑到全过、有没过、判不出来', () => {
    expect(checkConclusionOf(checks({ results: [result('V01')] }))).toBe('all');
    expect(checkConclusionOf(checks({ mode: 'in_place', covers_all_required: false, results: [result('V01')] }))).toBe('ran');
    expect(checkConclusionOf(checks({ results: [result('V01'), result('V02', { status: 'failed', passed: false })] })))
      .toBe('failed');
    expect(checkConclusionOf(checks({ covers_all_required: undefined, all_required_passed: undefined, results: [] })))
      .toBe('unknown');
    expect(checkConclusionOf(checks({ all_required_passed: false }))).toBe('failed');
  });

  it('中止形状：有 aborted、没有 results', () => {
    expect(isAbortedRun({ aborted: 'fresh_workspace_failed', mode: 'fresh' })).toBe(true);
    expect(isAbortedRun({ aborted: 'fresh_workspace_failed', results: [] })).toBe(false);
    expect(isAbortedRun({ mode: 'fresh' })).toBe(false);
    const run = checkRunOf({ aborted: 'fresh_workspace_failed', mode: 'fresh', error: '工作区建不起来' });
    expect(run.aborted).toBe('fresh_workspace_failed');
    expect(run.error).toBe('工作区建不起来');
    expect(run.rows).toEqual([]);
  });

  it('检查改动候选文件与候选之外的新文件', () => {
    const run = checkRunOf(checks({ modified_by_checks: true, unexpected_files_by_checks: ['x.txt', 3] }));
    expect(run.modified).toBe(true);
    expect(run.unexpected).toEqual(['x.txt']);
    expect(checkRunOf(checks({})).modified).toBe(false);
    expect(checkRunOf(checks({})).unexpected).toEqual([]);
  });
});

describe('范围记录', () => {
  it('状态与范围的译名，其余原样；数组里不是对象的项跳过', () => {
    const scope = scopeOf({
      files: [
        { path: 'src/a.ts', status: 'A', scope: 'in_scope' },
        { path: 'src/b.ts', status: 'M', scope: 'in_scope' },
        { path: 'src/c.ts', status: 'D', scope: 'violation' },
        { path: 'src/d.ts', status: 'T', scope: 'in_scope' },
        { path: 'src/e.ts', status: 'R', scope: 'other' },
        '不是对象',
      ],
      violations: [{ path: 'src/c.ts', kind: 'forbidden', detail: '不许删这个文件' }],
      warnings: [{ path: 'src/e.ts', kind: 'untracked', detail: '不在合同里' }],
    });
    expect(scope.files.map((f) => f.path)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/e.ts']);
    expect(scope.files[0]).toEqual({ path: 'src/a.ts', status: 'A', scope: 'in_scope' });
    expect(scope.files[2].scope).toBe('violation');
    expect(scope.violations).toEqual([{ path: 'src/c.ts', kind: 'forbidden', detail: '不许删这个文件' }]);
    expect(scope.warnings).toEqual([{ path: 'src/e.ts', kind: 'untracked', detail: '不在合同里' }]);
    expect(SCOPE_STATUS_LABELS).toEqual({ A: '新增', M: '修改', D: '删除', T: '类型变更' });
    expect(SCOPE_SCOPE_LABELS).toEqual({ in_scope: '在范围内', violation: '越界' });
  });

  it('字段缺失或不是数组时当空', () => {
    expect(scopeOf({})).toEqual({ files: [], violations: [], warnings: [] });
    expect(scopeOf({ files: 'x', violations: 3, warnings: null })).toEqual({ files: [], violations: [], warnings: [] });
  });
});

describe('结论', () => {
  it('缺字段写「—」，门禁 G0–G6 逐个列出', () => {
    const data = verdictOf({
      verdict: 'REVISE', failure_class: 'EXECUTION_ERROR', decided_by: 'gate', recorded_at: '2026-10-18T06:00:00Z',
      note: '两次没过', waivers: { G3: '站主同意先过' },
      gates: {
        G0: { passed: true, problems: [], notes: [] },
        G1: { passed: false, problems: ['问题甲', '问题乙'], notes: ['备注一'] },
        G4: {},
      },
    });
    expect(data.verdict).toBe('REVISE');
    expect(data.note).toBe('两次没过');
    expect(data.gates.map((g) => g.name)).toEqual(['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6']);
    expect(data.gates[0].passed).toBe(true);
    expect(data.gates[1].passed).toBe(false);
    expect(data.gates[1].problems).toEqual(['问题甲', '问题乙']);
    expect(data.gates[1].notes).toEqual(['备注一']);
    expect(data.gates[3].waiver).toBe('站主同意先过');
    expect(data.gates[3].passed).toBeNull();
    expect(data.gates[2].problems).toEqual([]);
  });

  it('缺字段写「—」', () => {
    const data = verdictOf({ verdict: 'PASS' });
    expect(data.failureClass).toBe('—');
    expect(data.decidedBy).toBe('—');
    expect(data.recordedAt).toBe('');
    expect(data.note).toBeNull();
  });
});

describe('页头的提交与落地', () => {
  it('多份 branch 取 created_at 最大的，相同取路径字典序最大的', () => {
    expect(latestBranchIndex(['branch-a.json', 'branch-b.json'], ['2026-10-18T05:00:00Z', '2026-10-18T06:00:00Z']))
      .toBe(1);
    expect(latestBranchIndex(['branch-a.json', 'branch-b.json'], ['2026-10-18T05:00:00Z', '2026-10-18T05:00:00Z']))
      .toBe(1);
    expect(latestBranchIndex(['branch-a.json', 'branch-b.json'], [null, null])).toBe(1);
    expect(latestBranchIndex([], [])).toBe(-1);
  });

  it('分支名去掉 refs/heads/ 前缀，提交号取前 8 位', () => {
    expect(shortBranch('refs/heads/pi/ev')).toBe('pi/ev');
    expect(shortBranch('pi/ev')).toBe('pi/ev');
    expect(shortCommit('0123456789abcdef')).toBe('01234567');
    const record = branchRecordOf('branch-main.json', { branch: 'refs/heads/pi/ev', commit: '0123456789abcdef', created_at: 't' });
    expect(record.branch).toBe('refs/heads/pi/ev');
    expect(record.commit).toBe('0123456789abcdef');
    expect(branchRecordOf('x.json', {}).commit).toBeNull();
  });

  it('未落地的 integration：landed 不是 true', () => {
    expect(integrationRecordOf({ landed: true, commit: 'abcdef0123456789', target: 'refs/heads/main' }))
      .toEqual({ target: 'refs/heads/main', landed: true, commit: 'abcdef0123456789' });
    expect(integrationRecordOf({ landed: false }).landed).toBe(false);
    expect(integrationRecordOf({}).landed).toBe(false);
    expect(integrationRecordOf({ branch: 'main' }).target).toBe('main');
  });
});
