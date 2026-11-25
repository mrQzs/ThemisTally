// 新增三个页签与页头两项的渲染自测（合同 Steps 4–9、D01–D06）：合同、范围、检查、结论与提交/落地。
import { cleanup, fireEvent, render, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AttemptData, Envelope, StatusRow } from '../src/api';

const hoisted = vi.hoisted(() => ({ overrides: {} as Record<string, (...args: unknown[]) => Promise<unknown>> }));

vi.mock('../src/api', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...actual };
  for (const [name, fn] of Object.entries(actual)) {
    if (typeof fn === 'function') {
      out[name] = (...args: unknown[]) =>
        hoisted.overrides[name] ? hoisted.overrides[name](...args) : (fn as (...a: unknown[]) => unknown)(...args);
    }
  }
  return out;
});

const { TabContract } = await import('../src/pages/tasks/tab-Contract');
const { TabScope } = await import('../src/pages/tasks/tab-Scope');
const { TabVerdict } = await import('../src/pages/tasks/tab-Verdict');
const { HeadCommits } = await import('../src/pages/tasks/tasks-HeadCommits');
const { TabChecks } = await import('../src/pages/tasks/tab-Checks');

afterEach(cleanup);

const text = (el: Element | null) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const qa = (root: Element | null, sel: string) => Array.from((root ?? document).querySelectorAll(sel));
const panel = () => qa(document, 'body')[0];

function env(data: unknown, command: string[] = ['gate']): Envelope<never> {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 } as unknown as Envelope<never>;
}
function bad(command: string[], code: number, messages: string[]): Envelope<never> {
  return { ok: false, exit_code: code, data: null, output: [], messages, command, elapsed_ms: 0 } as unknown as Envelope<never>;
}
function set(name: string, value: unknown) {
  hoisted.overrides[name] = typeof value === 'function'
    ? (value as (...args: unknown[]) => Promise<unknown>)
    : () => Promise.resolve(value);
}

const T = 'ev';
const A = 'attempt-001';
const ev = (...paths: string[]) => paths.map((path) => ({ path, bytes: 100 }));

function pageOf(path: string, value: unknown, done = true, next: string | null = null): Envelope<never> {
  return env({
    path, mode: 'text', done, next_cursor: next,
    text: typeof value === 'string' ? value : JSON.stringify(value),
  }, ['logs', 'cat', `${T}/${A}`, path]);
}
/** readFile 被调用的路径（按调用次序）。 */
const calls: string[] = [];

/** 按路径给 readFile 答案：清单外的一律读失败。 */
function serve(files: Record<string, unknown>) {
  calls.length = 0;
  set('readFile', (task: unknown, attempt: unknown, path: unknown, cursor?: unknown) => {
    calls.push(String(path));
    const page = (files as Record<string, unknown>)[String(path)];
    if (!page) {
      return Promise.resolve(bad(['logs', 'cat', `${String(task)}/${String(attempt)}`, String(path)], 1, ['没有这个文件']));
    }
    return Promise.resolve(typeof page === 'function'
      ? (page as (c?: unknown) => Envelope<never>)(cursor)
      : (page as Envelope<never>));
  });
}
function readPaths(): string[] {
  return calls;
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

const row = (over: Record<string, unknown> = {}): StatusRow => ({
  attempt: `${T}/${A}`, task_id: T, plan_version: 1, attempt_no: 1, state: 'NEEDS_REVIEW', started: true,
  exit_code: 0, wall_seconds: 100, events_ok: true, violations: 0, checks: '8/8', check_mode: 'fresh',
  verdict: null, failure_class: null, human_minutes: 0, tokens: 1, cost: null, cost_status: 'unknown',
  ...over,
} as unknown as StatusRow);

const SCOPE = {
  files: [
    { path: 'src/a.ts', status: 'A', scope: 'in_scope' },
    { path: 'src/b.ts', status: 'M', scope: 'in_scope' },
    { path: 'src/c.ts', status: 'D', scope: 'violation' },
    { path: 'src/d.ts', status: 'T', scope: 'in_scope' },
    { path: 'src/e.ts', status: 'R', scope: 'other' },
  ],
  counts: { A: 1, M: 1, D: 1, T: 1 },
  violations: [{ path: 'src/c.ts', kind: 'forbidden', detail: '不许删这个文件' }],
  warnings: [{ path: 'src/e.ts', kind: 'untracked', detail: '不在合同里' }],
  ok: false,
  head_after: 'abc',
};

const VERDICT = {
  number: 2, verdict: 'REVISE', failure_class: 'EXECUTION_ERROR', decided_by: 'gate',
  recorded_at: '2026-10-18T06:00:00Z', note: '两次没过', waivers: { G3: '站主同意先过' },
  gates: {
    G0: { passed: true, problems: [], notes: [] },
    G1: { passed: false, problems: ['问题甲', '问题乙'], notes: ['备注一'] },
    G2: { passed: true, notes: ['备注二'] },
    G3: { passed: false, problems: ['问题丙'], notes: [] },
    G4: {},
    G5: { passed: true },
    G6: { passed: true },
  },
};

const BRANCH_MAIN = {
  branch: 'refs/heads/pi/ev', commit: '0123456789abcdef', tree: 't', verdict: 'REVISE', rework: false,
  created_at: '2026-10-18T05:00:00Z', reused: false,
};
const LANDED = {
  run: 'r1', target: 'refs/heads/main', head: 'h', branch: 'main', candidate_commit: 'c', merge_authorized: true,
  dry_run: false, landed: true, outcome: 'landed', commit: 'abcdef0123456789',
};

const resultOf = (id: string, over: Record<string, unknown> = {}) => ({
  id, required: true, expected_exit_code: 0, status: 'passed', passed: true, exit_code: 0,
  wall_seconds: 1.5, reason: '', ...over,
});
const checksOf = (over: Record<string, unknown> = {}) => ({
  mode: 'fresh', covers_all_required: true, all_required_passed: true,
  results: [resultOf('V01', { reason: undefined })], ...over,
});

describe('合同页签', () => {
  it('plan.md 按纯文本显示，正文写法原样是文字', async () => {
    serve({ 'plan.md': pageOf('plan.md', '# 合同 v1\n\n<b>x</b> 是文字，[链接](https://example.com/a) 也是文字\n') });
    render(<TabContract task={T} attempt={A} evidence={ev('plan.md', 'nested/plan.md')} />);
    await settle();
    const t = text(panel());
    expect(qa(panel(), '.tt-viewer').length, '合同用文本查看器').toBeGreaterThan(0);
    expect(t).toContain('# 合同 v1');
    expect(t).toContain('<b>x</b> 是文字');
    expect(t).toContain('[链接](https://example.com/a)');
    expect(qa(panel(), 'b, a, img').length, '不可信内容只作文本节点').toBe(0);
    expect(readPaths().filter((p) => p.includes('plan.md'))).toEqual(['plan.md']);
  });

  it('清单里没有 plan.md：写「这个 attempt 没有合同副本」，不为它读文件', async () => {
    serve({});
    render(<TabContract task={T} attempt={A} evidence={ev('summary.md')} />);
    await settle();
    expect(text(panel())).toContain('这个 attempt 没有合同副本');
    expect(readPaths().filter((p) => p.includes('plan.md')).length).toBe(0);
  });

  it('读失败：行内出错块写 task/attempt、命令、退出码与 messages', async () => {
    serve({ 'plan.md': bad(['logs', 'cat', `${T}/${A}`, 'plan.md'], 2, ['计划文件读不了']) });
    render(<TabContract task={T} attempt={A} evidence={ev('plan.md')} />);
    await settle();
    const t = text(panel());
    expect(t).toContain(`没能读到 ${T}/${A}`);
    expect(t).toContain('返回退出码 2');
    expect(t).toContain('计划文件读不了');
    expect(t).not.toContain('这个 attempt 没有合同副本');
  });
});

describe('范围页签', () => {
  const tableByLabel = (label: string) => qa(panel(), 'table').filter((t) => t.getAttribute('aria-label') === label)[0];
  const headersOf = (table: Element) => qa(table, 'thead th').map(text);
  const rowsOf = (table: Element) => qa(table, 'tbody tr').map((r) => qa(r, 'td').map(text).join(' '));

  it('表「改动的文件」三列：A/M/D/T 与 in_scope/violation 译成中文，其余原样', async () => {
    serve({ 'scope.json': pageOf('scope.json', SCOPE) });
    render(<TabScope task={T} attempt={A} evidence={ev('scope.json')} />);
    await settle();
    const table = tableByLabel('改动的文件');
    expect(table, '改动的文件表').toBeTruthy();
    expect(headersOf(table)).toEqual(['路径', '状态', '范围']);
    expect(rowsOf(table)).toEqual([
      'src/a.ts 新增 在范围内', 'src/b.ts 修改 在范围内', 'src/c.ts 删除 越界',
      'src/d.ts 类型变更 在范围内', 'src/e.ts R other',
    ]);
  });

  it('「越界」「提醒」各一张表（路径、种类、说明）：越界的在前、提醒的在后', async () => {
    serve({ 'scope.json': pageOf('scope.json', SCOPE) });
    render(<TabScope task={T} attempt={A} evidence={ev('scope.json')} />);
    await settle();
    const notes = qa(panel(), 'table').filter((x) => headersOf(x).join(',') === '路径,种类,说明');
    expect(notes.length, '两张 路径/种类/说明 表').toBe(2);
    expect(rowsOf(notes[0])).toEqual(['src/c.ts forbidden 不许删这个文件']);
    expect(rowsOf(notes[1])).toEqual(['src/e.ts untracked 不在合同里']);
  });

  it('越界与提醒都是空数组时那两节不渲染；没有改动的文件时写「没有改动的文件」', async () => {
    serve({ 'scope.json': pageOf('scope.json', { ...SCOPE, violations: [], warnings: [] }) });
    render(<TabScope task={T} attempt={A} evidence={ev('scope.json')} />);
    await settle();
    expect(qa(panel(), 'table').length, '只剩改动的文件一张表').toBe(1);
    const t = text(panel());
    expect(t).not.toContain('不许删这个文件');
    expect(t).not.toContain('不在合同里');
    expect(t).not.toContain('提醒');
    cleanup();
    serve({ 'scope.json': pageOf('scope.json', { ...SCOPE, files: [] }) });
    render(<TabScope task={T} attempt={A} evidence={ev('scope.json')} />);
    await settle();
    expect(text(panel())).toContain('没有改动的文件');
  });

  it('清单里没有 scope.json：写「这个 attempt 没有范围记录」；坏 JSON 按纯文本显示原文', async () => {
    serve({});
    render(<TabScope task={T} attempt={A} evidence={ev('summary.md')} />);
    await settle();
    expect(text(panel())).toContain('这个 attempt 没有范围记录');
    expect(readPaths().some((p) => p.includes('scope.json'))).toBe(false);
    cleanup();
    serve({ 'scope.json': pageOf('scope.json', '{不是 JSON <b>x</b>') });
    render(<TabScope task={T} attempt={A} evidence={ev('scope.json')} />);
    await settle();
    const t = text(panel());
    expect(t).toContain('这份文件不是可读的 JSON');
    expect(t).toContain('{不是 JSON <b>x</b>');
    expect(qa(panel(), 'b').length, '原文只作文本节点').toBe(0);
  });
});

describe('检查页签', () => {
  const tableByLabel = (label: string) => qa(panel(), 'table').filter((t) => t.getAttribute('aria-label') === label)[0] ?? null;
  const headersOf = (table: Element) => qa(table, 'thead th').map(text);
  const rowsOf = (table: Element) => qa(table, 'tbody tr');
  const cellText = (row: Element, at: number) => text(qa(row, 'td')[at]);

  it('多次检查：默认显示编号最大的那一次，顶部分段控件切换；换一次就收起已打开的日志', async () => {
    const run1 = checksOf({ results: [resultOf('V01', { reason: '第一遍' })] });
    const run2 = checksOf({
      modified_by_checks: true, unexpected_files_by_checks: ['x.txt'], all_required_passed: false,
      results: [
        resultOf('V01', { wall_seconds: 12.34, reason: undefined }),
        resultOf('V02', { status: 'failed', passed: false, exit_code: 1, wall_seconds: 3, reason: '输出不符' }),
        resultOf('V03', { required: false, status: 'failed', passed: false, timed_out: true, exit_code: null, wall_seconds: 60 }),
        resultOf('V04', { status: 'failed', passed: false, interrupted: true, wall_seconds: undefined }),
        resultOf('V05', { status: 'blocked', passed: false, spawn_error: 'spawn ENOENT' }),
        resultOf('V06', { status: 'blocked', passed: false }),
        resultOf('V07', { status: undefined, passed: undefined, reason: undefined }),
      ],
    });
    serve({
      'checks/01/checks.json': pageOf('checks/01/checks.json', run1),
      'checks/02/checks.json': pageOf('checks/02/checks.json', run2),
      'checks/02/V02.log': pageOf('checks/02/V02.log', 'V02 的日志\n'),
    });
    render(<TabChecks task={T} attempt={A} row={row()} evidence={ev('checks/01/checks.json', 'checks/02/checks.json', 'checks/02/V02.log')} />);
    await settle();
    expect(tableByLabel('检查日志'), '有 checks.json 时不画「检查日志」表').toBeNull();
    const group = qa(panel(), '[role="radiogroup"]').filter((g) => g.getAttribute('aria-label') === '检查次数')[0];
    expect(group, '有多次检查时有 aria-label「检查次数」的分段控件').toBeTruthy();
    const opts = qa(group, '[role="radio"]');
    expect(opts.map((o) => Number(text(o)))).toEqual([1, 2]);
    const checked = () => opts.filter((o) => o.getAttribute('aria-checked') === 'true').map((o) => Number(text(o)));
    expect(checked(), '缺省选编号最大的').toEqual([2]);
    const table = tableByLabel('逐条检查');
    expect(headersOf(table)).toEqual(['检查 ID', '必要', '结果', '退出码', '期望退出码', '用时', '原因']);
    const at = headersOf(table).indexOf('检查 ID');
    const rowById = (id: string) => rowsOf(table).filter((r) => cellText(r, at) === id)[0];
    const want: Array<[string, string, string, string]> = [
      ['V01', '必要', '通过', '12.3'], ['V02', '必要', '失败', '3.0'], ['V03', '可选', '超时', '60.0'],
      ['V04', '必要', '被打断', '—'], ['V05', '必要', '没起来', '1.5'], ['V06', '必要', '没起来', '1.5'],
      ['V07', '必要', '未知', '1.5'],
    ];
    for (const [id, required, result, wall] of want) {
      const r = rowById(id);
      expect(cellText(r, 1), `${id} 必要`).toBe(required);
      expect(cellText(r, 2), `${id} 结果`).toBe(result);
      expect(cellText(r, 5), `${id} 用时`).toMatch(new RegExp(`^${wall.replace('.', '\\.')}(\\s*秒)?$`));
      expect(cellText(r, 4), `${id} 期望退出码`).toBe('0');
    }
    expect(cellText(rowById('V01'), 6), '没有原因写「—」').toBe('—');
    expect(cellText(rowById('V02'), 6)).toBe('输出不符');
    expect(cellText(rowById('V02'), 3)).toBe('1');
    expect(rowsOf(table).length).toBe(7);
    const t = text(panel());
    expect(t).toMatch(/fresh\s*·\s*有没过的必要检查/);
    expect(t).toContain('检查改动了候选文件');
    expect(t).toContain('检查产生了候选之外的新文件');
    expect(t).not.toContain('第一遍');
    expect(t).not.toContain('每条检查的结果要等 logs show 给出');
    fireEvent.click(rowById('V02'));
    await settle();
    expect(qa(panel(), '.tt-viewer').length, '点一行打开日志').toBeGreaterThan(0);
    fireEvent.click(opts[0]);
    await settle();
    expect(checked()).toEqual([1]);
    expect(text(panel())).toContain('第一遍');
    expect(qa(panel(), '.tt-viewer').length, '切换后已打开的日志收起').toBe(0);
  });

  it('结论四种：必要检查全过；跑到的全过但没覆盖全部；有没过的；判不出来', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [checksOf({ results: [resultOf('V01')] }), '必要检查全过'],
      [checksOf({ mode: 'in_place', covers_all_required: false, results: [resultOf('V01')] }), '跑到的必要检查全过，还有没跑的'],
      [checksOf({ results: [resultOf('V01'), resultOf('V02', { status: 'failed', passed: false, exit_code: 1 })] }), '有没过的必要检查'],
      [checksOf({ covers_all_required: undefined, all_required_passed: undefined, results: [] }), '必要检查的结论未知'],
    ];
    for (const [run, conclusion] of cases) {
      serve({ 'checks/01/checks.json': pageOf('checks/01/checks.json', run) });
      render(<TabChecks task={T} attempt={A} row={row()} evidence={ev('checks/01/checks.json')} />);
      await settle();
      const t = text(panel());
      expect(t, conclusion).toContain(conclusion);
      expect(t, 'mode 写原码').toContain(String(run.mode));
      expect(t).not.toContain('每条检查的结果要等 logs show 给出');
      cleanup();
    }
  });

  it('点一行打开对应的日志；清单里没有这份日志时不读它', async () => {
    serve({
      'checks/02/checks.json': pageOf('checks/02/checks.json', checksOf({
        results: [resultOf('V01'), resultOf('V02', { reason: '输出不符' })],
      })),
      'checks/02/V02.log': pageOf('checks/02/V02.log', 'V02 的日志\n'),
    });
    render(<TabChecks task={T} attempt={A} row={row()} evidence={ev('checks/02/checks.json', 'checks/02/V02.log')} />);
    await settle();
    const table = tableByLabel('逐条检查');
    const at = headersOf(table).indexOf('检查 ID');
    const rowById = (id: string) => rowsOf(table).filter((r) => cellText(r, at) === id)[0];
    fireEvent.click(rowById('V02'));
    await settle();
    const viewer = qa(panel(), '.tt-viewer');
    expect(viewer.length, '点一行用文本查看器打开').toBeGreaterThan(0);
    expect(text(qa(viewer[0], '.tt-viewer__title')[0])).toBe('checks/02/V02.log');
    expect(text(viewer[0])).toContain('V02 的日志');
    fireEvent.click(rowById('V01'));
    await settle();
    expect(text(panel())).toContain('这条检查没有日志');
    expect(readPaths().filter((p) => p.endsWith('.log')), '清单里没有的日志不去读').toEqual(['checks/02/V02.log']);
    const rowEl = rowById('V02');
    rowEl.focus();
    fireEvent.keyDown(rowEl, { key: 'Enter' });
    await settle();
    expect(qa(panel(), '.tt-viewer__title').map(text), '按 Enter 也打开').toContain('checks/02/V02.log');
  });

  it('JSON 超过一页：带游标把各页接起来再解析', async () => {
    const body = JSON.stringify(checksOf({ results: [resultOf('V01', { reason: '分页接起来' })] }));
    const cut = Math.floor(body.length / 2);
    serve({
      'checks/01/checks.json': (cursor?: unknown) => pageOf('checks/01/checks.json',
        cursor === 'c1' ? body.slice(cut) : body.slice(0, cut), cursor === 'c1', cursor === 'c1' ? null : 'c1'),
    });
    render(<TabChecks task={T} attempt={A} row={row()} evidence={ev('checks/01/checks.json')} />);
    await settle();
    const t = text(panel());
    expect(t).toMatch(/fresh\s*·\s*必要检查全过/);
    const table = tableByLabel('逐条检查');
    const at = headersOf(table).indexOf('原因');
    expect(cellText(rowsOf(table)[0], at)).toBe('分页接起来');
  });

  it('中止形状：写「这次检查中止了」加中止码，error 放进 pre，不画表', async () => {
    serve({
      'checks/03/checks.json': pageOf('checks/03/checks.json',
        { aborted: 'fresh_workspace_failed', mode: 'fresh', at: '2026-10-18T06:00:00Z', error: '工作区建不起来 <b>x</b>' }),
    });
    render(<TabChecks task={T} attempt={A} row={row()} evidence={ev('checks/03/checks.json')} />);
    await settle();
    const t = text(panel());
    expect(t).toContain('这次检查中止了');
    expect(t).toContain('fresh_workspace_failed');
    expect(qa(panel(), 'pre').map(text).join(' | ')).toContain('工作区建不起来 <b>x</b>');
    expect(qa(panel(), 'table').length).toBe(0);
  });

  it('清单里没有任何 checks.json：保持汇总行与「检查日志」表，不再有「要等 logs show」', async () => {
    serve({});
    render(<TabChecks task={T} attempt={A} row={row()} evidence={ev('checks/01/V01.log')} />);
    await settle();
    const t = text(panel());
    expect(t).toContain('检查 8/8（fresh）');
    expect(t).not.toContain('每条检查的结果要等 logs show 给出');
    const table = tableByLabel('检查日志');
    expect(table, '检查日志表').toBeTruthy();
    expect(cellText(rowsOf(table)[0], 0)).toBe('checks/01/V01.log');
    expect(cellText(rowsOf(table)[0], 1)).toBe('V01');
    expect(tableByLabel('逐条检查'), '没有 checks.json 时不画逐条检查表').toBeNull();
    cleanup();
    render(<TabChecks task={T} attempt={A} row={row()} evidence={ev('summary.md')} attemptFailure={null} />);
    await settle();
    expect(text(panel())).toContain('这个 attempt 没有检查日志');
    expect(text(panel())).not.toContain('每条检查的结果要等 logs show 给出');
  });

  it('logs show 读不到：只显示行内出错块，不显示别的内容', async () => {
    serve({});
    const failure = { command: ['logs', 'show', `${T}/${A}`], exit_code: 2, messages: ['show 读不到'] };
    render(<TabChecks task={T} attempt={A} row={row()} evidence={[]} attemptFailure={failure} />);
    await settle();
    const t = text(panel());
    expect(t).toContain(`没能读到 ${T}/${A}`);
    expect(t).toContain('show 读不到');
    expect(qa(panel(), 'table').length).toBe(0);
    expect(t).not.toContain('这个 attempt 没有检查日志');
  });
});

describe('结论页签', () => {
  const notesButton = (gate: string) => qa(panel(), 'button').filter((b) => (b.getAttribute('aria-label') || '').includes(gate))[0] ?? null;
  const reviewButtons = () => qa(panel(), 'button').filter((b) => ['展开', '查看全文'].includes(text(b))
    && !/G[0-6]/.test(b.getAttribute('aria-label') || ''));

  it('结论是 StatusTag（verdict 原值），另有失败分类、决定者、记录时间与 note；只读编号最大的那份', async () => {
    serve({ 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    render(<TabVerdict task={T} attempt={A} evidence={ev('verdicts/02.json', 'verdicts/01.json')} />);
    await settle();
    const tag = qa(panel(), '.tt-status');
    expect(tag.length, '结论是状态标签').toBeGreaterThan(0);
    expect(tag.map((x) => x.getAttribute('title'))).toContain('REVISE');
    const t = text(panel());
    expect(t).toContain('失败分类');
    expect(t).toContain('EXECUTION_ERROR');
    expect(t).toContain('决定者');
    expect(t).toContain('记录时间');
    expect(t.includes('2026-10-18T06:00:00Z') || qa(panel(), '[title]').some((x) => x.getAttribute('title') === '2026-10-18T06:00:00Z')).toBe(true);
    expect(t).toContain('两次没过');
    expect(readPaths().filter((p) => p.startsWith('verdicts/'))).toEqual(['verdicts/02.json']);
  });

  it('门禁 G0–G6 逐个：通过、没过、未知；没过的列 problems；waivers 里有就写「豁免：原因」', async () => {
    serve({ 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    render(<TabVerdict task={T} attempt={A} evidence={ev('verdicts/02.json')} />);
    await settle();
    const t = text(panel());
    for (const g of ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6']) expect(t, g).toContain(g);
    const blockOf = (...needles: string[]) => {
      let best: Element | null = null;
      for (const el of qa(panel(), '*')) {
        const s = text(el);
        if (needles.every((n) => s.includes(n)) && /通过|没过|未知/.test(s) && (!best || s.length < text(best).length)) best = el;
      }
      return best;
    };
    expect(blockOf('G0'), 'G0 那一块').toBeTruthy();
    expect(text(blockOf('G0'))).toContain('通过');
    expect(text(blockOf('G0'))).not.toContain('豁免');
    const g1 = blockOf('G1', '问题甲');
    expect(text(g1)).toContain('没过');
    expect(text(g1)).toContain('问题甲');
    expect(text(g1)).toContain('问题乙');
    expect(text(g1)).not.toContain('豁免');
    expect(text(blockOf('G3', '问题丙'))).toContain('豁免：站主同意先过');
    expect(text(blockOf('G4'))).toContain('未知');
  });

  it('notes 缺省收起：按钮带 aria-expanded 与含门禁名的 aria-label，点了才显示', async () => {
    serve({ 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    render(<TabVerdict task={T} attempt={A} evidence={ev('verdicts/02.json')} />);
    await settle();
    expect(text(panel())).not.toContain('备注二');
    expect(text(panel())).not.toContain('备注一');
    const b = notesButton('G2');
    expect(b, 'G2 的 notes 按钮').toBeTruthy();
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(notesButton('G1'), 'G1 的 notes 按钮').toBeTruthy();
    fireEvent.click(b);
    await settle();
    expect(notesButton('G2').getAttribute('aria-expanded')).toBe('true');
    expect(text(panel())).toContain('备注二');
    expect(text(panel())).not.toContain('备注一');
    expect(notesButton('G0'), 'G0 没有 notes').toBeNull();
    expect(notesButton('G3'), 'G3 没有 notes').toBeNull();
  });

  it('复审记录：清单里有同名 .md 才给按钮，点了才读，读到后按纯文本显示', async () => {
    serve({
      'verdicts/02.json': pageOf('verdicts/02.json', VERDICT),
      'verdicts/02.md': pageOf('verdicts/02.md', '# 复审记录\n\n<i>y</i> 与 [链接](https://example.com/b) 都是文字\n'),
    });
    render(<TabVerdict task={T} attempt={A} evidence={ev('verdicts/02.json', 'verdicts/02.md')} />);
    await settle();
    const buttons = reviewButtons();
    expect(buttons.length, '复审记录的按钮').toBeGreaterThan(0);
    expect(readPaths().some((p) => p === 'verdicts/02.md'), '展开前不读').toBe(false);
    for (const b of buttons) fireEvent.click(b);
    await settle();
    expect(readPaths()).toContain('verdicts/02.md');
    const t = text(panel());
    expect(t).toContain('<i>y</i>');
    expect(t).toContain('[链接](https://example.com/b)');
    expect(qa(panel(), 'i, a, img').length, '复审记录只作文本节点').toBe(0);
  });

  it('清单里没有结论：写「还没有结论」；没有同名 .md 时没有复审记录的按钮，也不读它', async () => {
    serve({});
    render(<TabVerdict task={T} attempt={A} evidence={ev('summary.md')} />);
    await settle();
    expect(text(panel())).toContain('还没有结论');
    expect(readPaths().some((p) => p.startsWith('verdicts/'))).toBe(false);
    cleanup();
    serve({ 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    render(<TabVerdict task={T} attempt={A} evidence={ev('verdicts/02.json')} />);
    await settle();
    expect(reviewButtons().length, '没有 .md 时没有复审记录的按钮').toBe(0);
    for (const b of qa(panel(), 'button').filter((x) => ['展开', '查看全文'].includes(text(x)))) fireEvent.click(b);
    await settle();
    expect(readPaths().some((p) => p.endsWith('.md'))).toBe(false);
  });

  it('失败分类、决定者、记录时间缺一个写「—」', async () => {
    const loose = { ...VERDICT, failure_class: undefined, decided_by: undefined, recorded_at: undefined, note: undefined };
    serve({ 'verdicts/02.json': pageOf('verdicts/02.json', loose) });
    render(<TabVerdict task={T} attempt={A} evidence={ev('verdicts/02.json')} />);
    await settle();
    const t = text(panel());
    expect((t.match(/—/g) || []).length, '三项各写一个「—」').toBeGreaterThanOrEqual(3);
    expect(t).not.toContain('两次没过');
  });
});

describe('页头的提交与落地', () => {
  const metaDd = (label: string) => {
    const hit = qa(document, '.tasks-detail__meta-item').filter((item) => text(qa(item, 'dt')[0]) === label)[0];
    return hit ? qa(hit, 'dd')[0] : null;
  };
  const titleIn = (el: Element | null) => {
    if (!el) return '';
    const own = el.getAttribute('title') || '';
    return own || qa(el, '[title]').map((x) => x.getAttribute('title') || '').join(' ');
  };

  it('有多份 branch-*.json 时取 created_at 最大的，相同取路径靠后的', async () => {
    serve({
      'branch-main.json': pageOf('branch-main.json', BRANCH_MAIN),
      'branch-rework.json': pageOf('branch-rework.json', { branch: 'pi/ev-rework', commit: 'fedcba9876543210', created_at: '2026-10-18T06:00:00Z' }),
    });
    render(<HeadCommits task={T} attempt={A} evidence={ev('branch-main.json', 'branch-rework.json', 'branch-message.txt')} />);
    await settle();
    expect(text(metaDd('提交'))).toBe('pi/ev-rework@fedcba98');
    expect(titleIn(metaDd('提交'))).toContain('fedcba9876543210');
    expect(readPaths().filter((p) => p.includes('branch')).sort()).toEqual(['branch-main.json', 'branch-rework.json']);
    cleanup();
    serve({
      'branch-a.json': pageOf('branch-a.json', { branch: 'pi/a', commit: '1111111111111111', created_at: '2026-10-18T05:00:00Z' }),
      'branch-b.json': pageOf('branch-b.json', { branch: 'pi/b', commit: '2222222222222222', created_at: '2026-10-18T05:00:00Z' }),
    });
    render(<HeadCommits task={T} attempt={A} evidence={ev('branch-a.json', 'branch-b.json')} />);
    await settle();
    expect(text(metaDd('提交')), 'created_at 相同取路径字典序最大的').toBe('pi/b@22222222');
  });

  it('landed 为 true：dl 再加「落地」= 目标分支（去掉 refs/heads/）@落地提交前 8 位', async () => {
    serve({
      'branch-main.json': pageOf('branch-main.json', BRANCH_MAIN),
      'integrations/01/integration.json': pageOf('integrations/01/integration.json', LANDED),
    });
    render(<HeadCommits task={T} attempt={A} evidence={ev('branch-main.json', 'integrations/01/integration.json')} />);
    await settle();
    expect(text(metaDd('提交'))).toBe('pi/ev@01234567');
    const landed = metaDd('落地');
    expect(landed, 'dl 里有「落地」').toBeTruthy();
    expect(text(landed)).toBe('main@abcdef01');
  });

  it('landed 不是 true 时不显示「落地」；两样都没有时这两项都不渲染，也不为它们读文件', async () => {
    serve({
      'integrations/01/integration.json': pageOf('integrations/01/integration.json',
        { ...LANDED, landed: false, outcome: 'conflict', commit: 'deadbeef00000000' }),
    });
    render(<HeadCommits task={T} attempt={A} evidence={ev('integrations/01/integration.json')} />);
    await settle();
    expect(metaDd('提交')).toBeNull();
    expect(metaDd('落地'), 'landed 为假时不显示').toBeNull();
    cleanup();
    serve({});
    render(<HeadCommits task={T} attempt={A} evidence={ev('summary.md')} />);
    await settle();
    expect(metaDd('提交'), '没有 branch 文件时不渲染「提交」').toBeNull();
    expect(metaDd('落地'), '没有落地记录时不渲染「落地」').toBeNull();
    expect(readPaths().filter((p) => /branch-|integrations\//.test(p)).length, '不为这两项读文件').toBe(0);
  });

  it('读失败：「提交」写「—」，title 里写明是哪一份没读到', async () => {
    serve({ 'branch-main.json': bad(['logs', 'cat', `${T}/${A}`, 'branch-main.json'], 1, ['读不到分支记录']) });
    render(<HeadCommits task={T} attempt={A} evidence={ev('branch-main.json')} />);
    await settle();
    const dd = metaDd('提交');
    expect(dd, '读失败时仍有「提交」一项').toBeTruthy();
    expect(text(dd)).toBe('—');
    expect(titleIn(dd)).toContain('branch-main.json');
  });
});

// 供类型收窄用：避免未使用的导入被 tree-shaking 掉后类型报错
export type _Keep = AttemptData;
