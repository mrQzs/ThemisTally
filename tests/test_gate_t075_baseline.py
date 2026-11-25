"""T075 战前门禁：attempt 详情补全证据（合同、范围、逐条检查、结论、提交与落地）的黑盒基准测试。

合同 t075-desktop-attempt-evidence（plan_version 1，基线 98aec63）。被测对象是 ``desktop/web/src/pages/tasks/``：
页签从六个扩到九个（摘要、合同、范围、补丁、检查、结论、执行报告、事件、全部文件），新增 6 个源码文件与 2 份执行端测试，
证据一律经现有的 ``readAttemptFile`` 只读。基线上这些都还没有，所以“失败”断言落在目标文件不存在、页签或内容不符上，
不是导入、收集或语法错误：模块级只导入标准库，用到被测文件的地方都在用例函数里读。

结构（编号对应合同 DoD 的 D01–D07）：

- 静态断言（不用流水线，全量 pytest 也跑）：合同 allowed_new_files 的 8 个文件都在位、tasks/ 下恰 23 个文件、
  ``tasks-route.ts`` 的 ``TASK_TABS`` 是九个且次序照合同、新模块只从 ``./tasks-data`` 引 ``readAttemptFile``、
  ``tasks-evidence.ts`` 不碰 DOM 也不引 api 的函数、新增与修改的源码过源码规则扫描、页签不折行的规则追加在两份样式表末尾
  （最后一条基线规则之后）。
- 流水线断言（全量 pytest 默认跳过，点名运行本文件才跑）：会话级夹具 ``pipeline`` 在 ``desktop/web`` 下按需 ``npm ci``，
  再把探针写成 ``gate-probe/probe-t075-<唯一标识>.test.ts``，用 ``npm test -- <文件> --reporter=json`` 跑，``finally`` 里删除。
  探针不写 JSX（``React.createElement``），经 ``vi.mock('../src/api')`` 按路径返回证据文件，挂载整个 App、读页面 DOM 与地址；
  合同没写死的内部名字（组件名、类名、导出名、按钮文字之外的标记）一律不碰，只认合同写定的 DOM 约定
  （页签文字、表格 aria-label 与列名、dl 的 dt/dd、role=radiogroup 的 aria-label、按钮的 aria-expanded 与 aria-label）。
- 门禁自检（``test_gate_selfcheck_*``，不依赖候选）：探针源码的分组、括号、禁用词与语法（``node --check``）。

合同没有写死、门禁端按最合理读法定下的地方（写在 ``ASSUMPTIONS``，交付信“下游须知”里同步给执行端）。
改动范围由调度器的范围门禁证明，这里不写相对基线的范围断言；合同 forbidden_paths 里的文件也不按字节冻结。
"""

import json
import os
import re
import shutil
import signal
import subprocess
import time
import uuid
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB_REL = "desktop/web"
WEB = REPO_ROOT / "desktop" / "web"
SRC_REL = f"{WEB_REL}/src"
TASKS_REL = f"{SRC_REL}/pages/tasks"
TASKS = REPO_ROOT / "desktop" / "web" / "src" / "pages" / "tasks"
TESTS_REL = f"{WEB_REL}/tests"

# 合同 Scope：新增的 6 个源码文件与 2 份执行端测试，修改的 5 个源码文件。
NEW_SOURCES = ("tasks-evidence.ts", "common-EvidenceReader.tsx", "tab-Contract.tsx", "tab-Scope.tsx",
               "tab-Verdict.tsx", "tasks-HeadCommits.tsx")
NEW_TESTS = ("tasks-evidence.test.ts", "tasks-evidence-tabs.test.tsx")
MODIFIED_SOURCES = ("AttemptDetailView.tsx", "tab-Checks.tsx", "tasks-route.ts", "tasks-tabs.css", "tasks-detail.css")
TASKS_FILE_COUNT = 23
TAB_IDS = ("summary", "contract", "scope", "patch", "checks", "verdict", "report", "events", "files")
TAB_LABELS = ("摘要", "合同", "范围", "补丁", "检查", "结论", "执行报告", "事件", "全部文件")
# 基线（98aec63）两份样式表的最后一条规则：本片的新规则只能追加在它们之后（tasks-css.test.ts 按首次出现取规则）。
LAST_BASELINE_RULE = {
    "tasks-detail.css": ".tasks-detail__tabs .tt-tabs__list",
    "tasks-tabs.css": ".tasks-tab__read-msg",
}
NEW_TABS = {"contract": "合同", "scope": "范围", "verdict": "结论"}

# 源码规则（合同“界面与源码规则”）：扫本片新增与修改的源码全文，含注释与字符串。
NET_WORDS = ("fetch", "XMLHttpRequest", "EventSource", "WebSocket")
SINK_WORDS = ("dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML", "eval(", "new Function",
              "document.write", "srcdoc", "createContextualFragment", "DOMParser")
FORBIDDEN_CALLS = ("matchMedia", "scrollIntoView", "ResizeObserver", "IntersectionObserver")
ROLE_STATUS = re.compile(r"role\s*=\s*['\"]status['\"]")
INLINE_STYLE = re.compile(r"\bstyle\s*=\s*\{")
HEX_COLOR = re.compile(r"#[0-9a-fA-F]{3,8}\b")
COLOR_FN = re.compile(r"\b(?:rgb|rgba|hsl|hsla|lab|lch|oklab|oklch|color|color-mix)\(")

ASSUMPTIONS = (
    "「判不出来」的结论：covers_all_required 与 all_required_passed 都不是布尔、results 为空时写「必要检查的结论未知」",
    "检查次数的选项文字写编号（checks/<NN>/ 里的 NN），门禁按数值比：01 与 1 都算 1",
    "页头两项按 dl.tasks-detail__meta 里的 dt 文字（提交、落地）找，值取同一项的 dd；完整提交号写在 dd 或它里面元素的 title",
    "结论页签的三个键值按文字找（失败分类、决定者、记录时间各带自己的值）；recorded_at 可以是原值，也可以放进 title",
    "门禁 G0–G6 各自的那一块：取面板里同时含门禁名与该门禁独有文字的最小元素",
    "复审记录的按钮文字合同没写死：门禁点面板里文字是「展开」「查看全文」且 aria-label 不含门禁名的按钮",
)

# ---------------------------------------------------------------------------
# 通用小工具
# ---------------------------------------------------------------------------


def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在，返回路径。基线上到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return path


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def strip_comments(css):
    return re.sub(r"/\*.*?\*/", "", css, flags=re.S)


def split_top(text, sep=","):
    """按顶层 sep 切（圆括号、方括号、引号里的不算）。"""
    parts, buf, depth, quote = [], [], 0, None
    for ch in text:
        if quote:
            buf.append(ch)
            if ch == quote:
                quote = None
            continue
        if ch in "\"'":
            quote = ch
            buf.append(ch)
            continue
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth = max(0, depth - 1)
        if ch == sep and depth == 0:
            parts.append("".join(buf))
            buf = []
            continue
        buf.append(ch)
    parts.append("".join(buf))
    return [p.strip() for p in parts]


def parse_rules(css):
    """返回 [(选择器, [(名, 值)…])]；@media、@container 等包裹块里的规则展平。"""
    css = strip_comments(css)
    out = []

    def walk(text):
        i, n = 0, len(text)
        while i < n:
            j = text.find("{", i)
            if j < 0:
                break
            prelude = text[i:j].strip()
            depth, k = 1, j + 1
            while k < n and depth:
                if text[k] == "{":
                    depth += 1
                elif text[k] == "}":
                    depth -= 1
                k += 1
            body = text[j + 1:k - 1]
            if prelude.startswith("@"):
                walk(body)
            else:
                decls = []
                for part in split_top(body, ";"):
                    if part:
                        name, _sep, value = part.partition(":")
                        decls.append((name.strip().lower(), re.sub(r"\s+", "", value.strip()).lower()))
                out.append((re.sub(r"\s+", " ", prelude), decls))
            i = k

    walk(css)
    return out


def declared(rules, selector_part, prop):
    """有没有一条规则：选择器含 selector_part，且声明了取值为 value 之一的 prop。"""
    for selector, decls in rules:
        if selector_part not in selector.lower():
            continue
        for name, value in decls:
            if name == prop and value in ("none", "nowrap"):
                return True
    return False


# ---------------------------------------------------------------------------
# 探针（Vitest + jsdom）：每份若干 describe，名字以 D 编号开头，Python 用例按名字分组核对。
# 不写 JSX（React.createElement），探针源码是纯 TS，门禁自检用 node --check 查语法。
# ---------------------------------------------------------------------------

PRELUDE = r"""
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

const h: any = React.createElement;

// 循环里多次挂载 App 的用例慢于 Vitest 默认的 5 秒
vi.setConfig({ testTimeout: 120000 });

// 排空 jsdom 里待决的导航与 hashchange（它们在宏任务里触发），使用例之间不互相泄漏
async function drainNav() {
  for (let i = 0; i < 2; i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}
beforeEach(async () => {
  window.location.hash = '';
  await drainNav();
});
afterEach(async () => {
  cleanup();
  window.location.hash = '';
  await drainNav();
});
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
    }
  });
}
function textOf(el: any): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}
function qa(rootEl: any, sel: string): any[] {
  return Array.from((rootEl || document).querySelectorAll(sel));
}
function tabs(): any[] {
  return qa(document, '[role="tab"]');
}
function tabByLabel(label: string): any {
  return tabs().filter((t) => textOf(t) === label)[0] || null;
}
function selectedTabLabel(): string {
  const t = tabs().filter((x) => x.getAttribute('aria-selected') === 'true')[0];
  return t ? textOf(t) : '';
}
function panel(): any {
  return document.querySelector('[role="tabpanel"]');
}
async function mountApp(hash: string) {
  window.location.hash = hash;
  const App: any = (await import('../src/App')).default;
  const r = render(h(App));
  await settle();
  return r;
}
// 属性选择器匹配不了含 <、> 的取值（jsdom 的局限）：表格按 aria-label 的值遍历比较
function tableByLabel(rootEl: any, label: string): any {
  return qa(rootEl, 'table').filter((t) => t.getAttribute('aria-label') === label)[0] || null;
}
function headersOf(table: any): string[] {
  return qa(table, 'thead th').map(textOf);
}
function rowsOf(table: any): any[][] {
  return qa(table, 'tbody tr').map((r) => qa(r, 'td'));
}
// 表里「某列的值等于 value」的那一行：{列名: 单元格文字}
function rowBy(table: any, header: string, value: string): Record<string, string> {
  const heads = headersOf(table);
  const at = heads.indexOf(header);
  expect(at, '表头里没有「' + header + '」：' + heads.join('、')).toBeGreaterThanOrEqual(0);
  const row = rowsOf(table).filter((cells) => textOf(cells[at]) === value)[0];
  expect(row, '表里没有 ' + header + '＝' + value + ' 的行').toBeTruthy();
  const out: Record<string, string> = {};
  heads.forEach((hd, i) => {
    out[hd] = textOf(row[i]);
  });
  return out;
}
// 页头的 dl：每项的 dt 文字与 dd 元素
function metaDd(label: string): any {
  const hit = qa(document, '.tasks-detail__meta-item').filter((item) => textOf(qa(item, 'dt')[0]) === label)[0];
  return hit ? qa(hit, 'dd')[0] : null;
}
// 元素自己或它里面元素的 title
function titleIn(el: any): string {
  if (!el) return '';
  const own = el.getAttribute('title') || '';
  return own || qa(el, '[title]').map((x) => x.getAttribute('title') || '').join(' ');
}
// 同时含全部 needles 的最小元素（一块内容的范围）
function blockOf(rootEl: any, ...needles: string[]): any {
  let best: any = null;
  for (const el of qa(rootEl, '*')) {
    const t = textOf(el);
    if (needles.every((n) => t.includes(n)) && (!best || t.length < textOf(best).length)) best = el;
  }
  return best;
}
"""

# 替换 api.ts 读函数的替身：默认转调原函数，用例用 set() 换成任意信封
API_MOCK = r"""
const hoisted = vi.hoisted(() => ({ spies: {} as Record<string, any>, overrides: {} as Record<string, any> }));
vi.mock('../src/api', async (importOriginal) => {
  const actual: any = await importOriginal();
  const out: any = { ...actual };
  for (const [name, fn] of Object.entries(actual)) {
    if (typeof fn === 'function') {
      const spy = vi.fn((...args: any[]) => (hoisted.overrides[name] ? hoisted.overrides[name](...args) : (fn as any)(...args)));
      hoisted.spies[name] = spy;
      out[name] = spy;
    }
  }
  return out;
});
beforeEach(() => {
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
  Object.values(hoisted.spies).forEach((s: any) => s.mockClear());
});
function env(data: any, command: string[] = ['gate']): any {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 };
}
function bad(command: string[], code: number, messages: string[]): any {
  return { ok: false, exit_code: code, data: null, output: [], messages, command, elapsed_ms: 0 };
}
function set(name: string, value: any) {
  hoisted.overrides[name] = typeof value === 'function' ? value : () => Promise.resolve(value);
}
// readFile 被调用的路径（按调用次序）
function readPaths(): string[] {
  return hoisted.spies.readFile.mock.calls.map((c: any[]) => String(c[2]));
}
"""

# 证据夹具：一个 attempt（ev/attempt-001），证据清单与各文件的内容都由用例给
EVIDENCE = r"""
const T = 'ev';
const A = 'attempt-001';
function statusRow(): any {
  return { attempt: T + '/' + A, task_id: T, plan_version: 1, attempt_no: 1, state: 'NEEDS_REVIEW', started: true,
    exit_code: 0, wall_seconds: 100, events_ok: true, violations: 0, checks: '8/8', check_mode: 'fresh',
    verdict: 'REVISE', failure_class: 'EXECUTION_ERROR', human_minutes: 3, tokens: 1, cost: null, cost_status: 'unknown' };
}
function attemptOf(paths: string[]): any {
  return env(Object.assign({ task: T, attempt: A, state: 'NEEDS_REVIEW', state_at: '2026-10-18T06:21:40Z', summary: null,
    evidence: paths.map((path) => ({ path, bytes: 100 })), skipped_links: 0 }), ['logs', 'show', T + '/' + A]);
}
// 一页文本；value 是对象时写成 JSON
function pageOf(path: string, value: any, done = true, next: string | null = null): any {
  return env({ path, mode: 'text', done, next_cursor: next, text: typeof value === 'string' ? value : JSON.stringify(value) },
    ['logs', 'cat', T + '/' + A, path]);
}
// 按路径给 readFile 答案：值是一页信封，或 (cursor) => 信封（多页）；清单外的一律读失败
function serve(files: Record<string, any>) {
  set('readFile', (task: string, attempt: string, path: string, cursor?: string) => {
    const page = files[path];
    if (!page) return Promise.resolve(bad(['logs', 'cat', task + '/' + attempt, path], 1, ['没有这个文件：' + path]));
    return Promise.resolve(typeof page === 'function' ? page(cursor) : page);
  });
}
async function mountWith(tab: string, paths: string[], files: Record<string, any>) {
  set('getStatus', env([statusRow()], ['status']));
  set('getAttempt', attemptOf(paths));
  serve(files);
  await mountApp('#/tasks/' + T + '/' + A + '?tab=' + tab + '&mock=data');
}
const LOG_NOTE = '每条检查的结果要等 logs show 给出';
function resultOf(id: string, over: any): any {
  return Object.assign({ id, required: true, expected_exit_code: 0, status: 'passed', passed: true, exit_code: 0,
    wall_seconds: 1.5, reason: '' }, over);
}
function checksOf(over: any): any {
  return Object.assign({ mode: 'fresh', covers_all_required: true, all_required_passed: true,
    results: [resultOf('V01', { reason: undefined })] }, over);
}
// 七种结果各一条：通过、失败、超时、被打断、没起来（两种）、未知
const SEVEN = [
  resultOf('V01', { wall_seconds: 12.34, reason: undefined }),
  resultOf('V02', { status: 'failed', passed: false, exit_code: 1, wall_seconds: 3, reason: '输出不符' }),
  resultOf('V03', { required: false, status: 'failed', passed: false, timed_out: true, exit_code: null, wall_seconds: 60 }),
  resultOf('V04', { status: 'failed', passed: false, interrupted: true, wall_seconds: undefined }),
  resultOf('V05', { status: 'blocked', passed: false, spawn_error: 'spawn ENOENT' }),
  resultOf('V06', { status: 'blocked', passed: false }),
  resultOf('V07', { status: undefined, passed: undefined, reason: undefined }),
];
function checksTable(): any {
  return tableByLabel(panel(), '逐条检查');
}
"""

PROBE_EVIDENCE = PRELUDE + API_MOCK + EVIDENCE + r"""
async function hashTab(): Promise<string> {
  await drainNav();
  return new URLSearchParams(window.location.hash.split('?')[1] || '').get('tab') || '';
}

describe('D01 页签与地址', () => {
  it('九个页签依次是摘要、合同、范围、补丁、检查、结论、执行报告、事件、全部文件；缺省选中摘要', async () => {
    await mountWith('summary', ['plan.md'], { 'plan.md': pageOf('plan.md', '# 合同\n') });
    const list = qa(document, '[role="tablist"]');
    expect(list.length).toBe(1);
    expect(list[0].getAttribute('aria-label')).toBe('证据');
    expect(tabs().map(textOf)).toEqual(['摘要', '合同', '范围', '补丁', '检查', '结论', '执行报告', '事件', '全部文件']);
    expect(selectedTabLabel()).toBe('摘要');
  });

  it('?tab=contract、scope、verdict 各自生效；认不出时回落摘要', async () => {
    const cases: Array<[string, string]> = [['contract', '合同'], ['scope', '范围'], ['verdict', '结论'], ['nope', '摘要']];
    for (const [tab, label] of cases) {
      await mountWith(tab, ['plan.md'], { 'plan.md': pageOf('plan.md', '# 合同\n') });
      expect(selectedTabLabel(), '?tab=' + tab).toBe(label);
      cleanup();
      await drainNav();
    }
  });

  it('从摘要按右方向键选中「合同」：地址 tab=contract，焦点在「合同」上；点「结论」写 tab=verdict', async () => {
    await mountWith('summary', ['plan.md'], { 'plan.md': pageOf('plan.md', '# 合同\n') });
    tabByLabel('摘要').focus();
    fireEvent.keyDown(tabByLabel('摘要'), { key: 'ArrowRight' });
    await settle();
    expect(selectedTabLabel()).toBe('合同');
    expect(await hashTab()).toBe('contract');
    expect(document.activeElement, '焦点在页签上').toBe(tabByLabel('合同'));
    fireEvent.click(tabByLabel('结论'));
    await settle();
    expect(selectedTabLabel()).toBe('结论');
    expect(await hashTab()).toBe('verdict');
  });
});

describe('D02 合同页签', () => {
  it('plan.md 按纯文本显示：<b>x</b> 与链接写法原样是文字，面板里没有 b、a、img 元素；嵌套目录里的同名文件不读', async () => {
    await mountWith('contract', ['plan.md', 'nested/plan.md'], {
      'plan.md': pageOf('plan.md', '# 合同 v1\n\n<b>x</b> 是文字，[链接](https://example.com/a) 也是文字\n'),
    });
    const t = textOf(panel());
    expect(qa(panel(), '.tt-viewer').length, '合同用文本查看器').toBeGreaterThan(0);
    expect(t).toContain('# 合同 v1');
    expect(t).toContain('<b>x</b> 是文字');
    expect(t).toContain('[链接](https://example.com/a)');
    expect(qa(panel(), 'b, a, img').length, '不可信内容只作文本节点').toBe(0);
    expect(readPaths().filter((p) => p.includes('plan.md')), '只读清单根上的 plan.md').toEqual(['plan.md']);
  });

  it('清单里没有 plan.md：写「这个 attempt 没有合同副本」，不为它读文件', async () => {
    await mountWith('contract', ['summary.md'], {});
    expect(textOf(panel())).toContain('这个 attempt 没有合同副本');
    expect(readPaths().filter((p) => p.includes('plan.md')).length).toBe(0);
  });

  it('读失败：行内出错块写 task/attempt、命令、退出码与 messages', async () => {
    await mountWith('contract', ['plan.md'], {
      'plan.md': bad(['logs', 'cat', T + '/' + A, 'plan.md'], 2, ['计划文件读不了']),
    });
    const t = textOf(panel());
    expect(t).toContain('没能读到 ' + T + '/' + A);
    expect(t).toContain('logs cat ' + T + '/' + A + ' plan.md');
    expect(t).toContain('返回退出码 2');
    expect(t).toContain('计划文件读不了');
    expect(t).not.toContain('这个 attempt 没有合同副本');
  });
});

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
function rowTexts(table: any): string[] {
  return rowsOf(table).map((cells) => cells.map(textOf).join(' '));
}

describe('D03 范围页签', () => {
  it('表「改动的文件」三列：路径、状态、范围；A/M/D/T 与 in_scope/violation 译成中文，其余原样', async () => {
    await mountWith('scope', ['scope.json'], { 'scope.json': pageOf('scope.json', SCOPE) });
    const table = tableByLabel(panel(), '改动的文件');
    expect(table, '改动的文件表').toBeTruthy();
    expect(headersOf(table)).toEqual(['路径', '状态', '范围']);
    expect(rowBy(table, '路径', 'src/a.ts')).toEqual({ 路径: 'src/a.ts', 状态: '新增', 范围: '在范围内' });
    expect(rowBy(table, '路径', 'src/b.ts')['状态']).toBe('修改');
    expect(rowBy(table, '路径', 'src/c.ts')['状态']).toBe('删除');
    expect(rowBy(table, '路径', 'src/c.ts')['范围']).toBe('越界');
    expect(rowBy(table, '路径', 'src/d.ts')['状态']).toBe('类型变更');
    expect(rowBy(table, '路径', 'src/e.ts')).toEqual({ 路径: 'src/e.ts', 状态: 'R', 范围: 'other' });
    expect(rowsOf(table).length).toBe(5);
  });

  it('「越界」「提醒」各一张表（路径、种类、说明）：越界的在前、提醒的在后', async () => {
    await mountWith('scope', ['scope.json'], { 'scope.json': pageOf('scope.json', SCOPE) });
    const notes = qa(panel(), 'table').filter((x) => headersOf(x).join(',') === '路径,种类,说明');
    expect(notes.length, '两张 路径/种类/说明 表').toBe(2);
    expect(rowTexts(notes[0])).toEqual(['src/c.ts forbidden 不许删这个文件']);
    expect(rowTexts(notes[1])).toEqual(['src/e.ts untracked 不在合同里']);
  });

  it('越界与提醒都是空数组时那两节不渲染；没有改动的文件时写「没有改动的文件」', async () => {
    await mountWith('scope', ['scope.json'], {
      'scope.json': pageOf('scope.json', Object.assign({}, SCOPE, { violations: [], warnings: [] })),
    });
    expect(qa(panel(), 'table').length, '只剩改动的文件一张表').toBe(1);
    const t = textOf(panel());
    expect(t).not.toContain('不许删这个文件');
    expect(t).not.toContain('不在合同里');
    expect(t).not.toContain('提醒');
    cleanup();
    await drainNav();
    await mountWith('scope', ['scope.json'], { 'scope.json': pageOf('scope.json', Object.assign({}, SCOPE, { files: [] })) });
    expect(textOf(panel())).toContain('没有改动的文件');
  });

  it('清单里没有 scope.json：写「这个 attempt 没有范围记录」；坏 JSON 写「这份文件不是可读的 JSON」并按纯文本显示原文', async () => {
    await mountWith('scope', ['summary.md'], {});
    expect(textOf(panel())).toContain('这个 attempt 没有范围记录');
    expect(readPaths().some((p) => p.includes('scope.json'))).toBe(false);
    cleanup();
    await drainNav();
    await mountWith('scope', ['scope.json'], { 'scope.json': pageOf('scope.json', '{不是 JSON <b>x</b>') });
    const t = textOf(panel());
    expect(t).toContain('这份文件不是可读的 JSON');
    expect(t).toContain('{不是 JSON <b>x</b>');
    expect(qa(panel(), 'b').length, '原文只作文本节点').toBe(0);
  });
});

const BRANCH_MAIN = {
  branch: 'refs/heads/pi/ev', commit: '0123456789abcdef', tree: 't', verdict: 'REVISE', rework: false,
  created_at: '2026-10-18T05:00:00Z', reused: false,
};
const BRANCH_REWORK = { branch: 'pi/ev-rework', commit: 'fedcba9876543210', created_at: '2026-10-18T06:00:00Z' };
const LANDED = {
  run: 'r1', target: 'refs/heads/main', head: 'h', branch: 'main', candidate_commit: 'c', merge_authorized: true,
  dry_run: false, landed: true, outcome: 'landed', commit: 'abcdef0123456789',
};

describe('D06 页头的提交与落地', () => {
  it('有多份 branch-*.json 时取 created_at 最大的，相同取路径靠后的：dl 加「提交」= 分支@前 8 位，title 是完整提交号', async () => {
    await mountWith('summary', ['branch-main.json', 'branch-rework.json', 'branch-message.txt'], {
      'branch-main.json': pageOf('branch-main.json', BRANCH_MAIN),
      'branch-rework.json': pageOf('branch-rework.json', BRANCH_REWORK),
    });
    expect(textOf(metaDd('提交'))).toBe('pi/ev-rework@fedcba98');
    expect(titleIn(metaDd('提交'))).toContain('fedcba9876543210');
    expect(readPaths().filter((p) => p.includes('branch')).slice().sort(), '两份 JSON 都读，branch-message.txt 不读')
      .toEqual(['branch-main.json', 'branch-rework.json']);
    cleanup();
    await drainNav();
    await mountWith('summary', ['branch-a.json', 'branch-b.json'], {
      'branch-a.json': pageOf('branch-a.json', { branch: 'pi/a', commit: '1111111111111111', created_at: '2026-10-18T05:00:00Z' }),
      'branch-b.json': pageOf('branch-b.json', { branch: 'pi/b', commit: '2222222222222222', created_at: '2026-10-18T05:00:00Z' }),
    });
    expect(textOf(metaDd('提交')), 'created_at 相同取路径字典序最大的').toBe('pi/b@22222222');
  });

  it('landed 为 true：dl 再加「落地」= 目标分支（去掉 refs/heads/）@落地提交前 8 位', async () => {
    await mountWith('summary', ['branch-main.json', 'integrations/01/integration.json'], {
      'branch-main.json': pageOf('branch-main.json', BRANCH_MAIN),
      'integrations/01/integration.json': pageOf('integrations/01/integration.json', LANDED),
    });
    expect(textOf(metaDd('提交'))).toBe('pi/ev@01234567');
    const landed = metaDd('落地');
    expect(landed, 'dl 里有「落地」').toBeTruthy();
    expect(textOf(landed)).toBe('main@abcdef01');
  });

  it('landed 不是 true 时不显示「落地」；两样都没有时这两项都不渲染，也不为它们读文件', async () => {
    await mountWith('summary', ['integrations/01/integration.json'], {
      'integrations/01/integration.json': pageOf('integrations/01/integration.json',
        Object.assign({}, LANDED, { landed: false, outcome: 'conflict', commit: 'deadbeef00000000' })),
    });
    expect(metaDd('提交')).toBe(null);
    expect(metaDd('落地'), 'landed 为假时不显示').toBe(null);
    cleanup();
    await drainNav();
    hoisted.spies.readFile.mockClear(); // 调用记录跨挂载累计：清掉第一次挂载按合同必读的那一次，下面只数第二次挂载起的
    await mountWith('summary', ['summary.md'], {});
    expect(metaDd('提交'), '没有 branch 文件时不渲染「提交」').toBe(null);
    expect(metaDd('落地'), '没有落地记录时不渲染「落地」').toBe(null);
    expect(readPaths().filter((p) => /branch-|integrations\//.test(p)).length, '不为这两项读文件').toBe(0);
  });

  it('读失败：「提交」写「—」，title 里写明是哪一份没读到', async () => {
    await mountWith('summary', ['branch-main.json'], {
      'branch-main.json': bad(['logs', 'cat', T + '/' + A, 'branch-main.json'], 1, ['读不到分支记录']),
    });
    const dd = metaDd('提交');
    expect(dd, '读失败时仍有「提交」一项').toBeTruthy();
    expect(textOf(dd)).toBe('—');
    expect(titleIn(dd)).toContain('branch-main.json');
  });
});

const RUN2 = checksOf({
  modified_by_checks: true, unexpected_files_by_checks: ['x.txt'], all_required_passed: false, results: SEVEN,
});
const RUN1 = checksOf({ results: [resultOf('V01', { reason: '第一遍' })] });
const CONCLUSIONS = ['必要检查全过', '跑到的必要检查全过，还有没跑的', '有没过的必要检查', '必要检查的结论未知'];

function segOptions(): any[] {
  const group = qa(panel(), '[role="radiogroup"]').filter((g) => g.getAttribute('aria-label') === '检查次数')[0];
  expect(group, '有多次检查时有 aria-label「检查次数」的分段控件').toBeTruthy();
  return qa(group, '[role="radio"]');
}
function rowElOf(table: any, id: string): any {
  const at = headersOf(table).indexOf('检查 ID');
  const row = rowsOf(table).filter((cells) => textOf(cells[at]) === id)[0];
  expect(row, '表里没有 ' + id).toBeTruthy();
  return row[0].parentElement;
}
function checkedRuns(): number[] {
  return segOptions().filter((o) => o.getAttribute('aria-checked') === 'true').map((o) => Number(textOf(o)));
}

describe('D04 检查页签', () => {
  it('多次检查：默认显示编号最大的那一次，顶部分段控件切换；换一次就收起已打开的日志', async () => {
    await mountWith('checks', ['checks/01/checks.json', 'checks/02/checks.json', 'checks/02/V02.log'], {
      'checks/01/checks.json': pageOf('checks/01/checks.json', RUN1),
      'checks/02/checks.json': pageOf('checks/02/checks.json', RUN2),
      'checks/02/V02.log': pageOf('checks/02/V02.log', 'V02 的日志\n'),
    });
    expect(tableByLabel(panel(), '检查日志'), '有 checks.json 时不画「检查日志」表').toBe(null);
    const opts = segOptions();
    expect(opts.map((o) => Number(textOf(o))), '选项是编号').toEqual([1, 2]);
    expect(checkedRuns(), '缺省选编号最大的').toEqual([2]);
    expect(rowBy(checksTable(), '检查 ID', 'V02')['原因']).toBe('输出不符');
    expect(textOf(panel())).not.toContain('第一遍');
    fireEvent.click(rowElOf(checksTable(), 'V02'));
    await settle();
    expect(qa(panel(), '.tt-viewer').length, '点一行打开日志').toBeGreaterThan(0);
    fireEvent.click(opts[0]);
    await settle();
    expect(checkedRuns()).toEqual([1]);
    expect(textOf(panel())).toContain('第一遍');
    expect(qa(panel(), '.tt-viewer').length, '切换后已打开的日志收起').toBe(0);
  });

  it('表「逐条检查」七列：六种结果、必要与可选、用时一位小数、缺的写「—」；顶部一行是 mode · 结论', async () => {
    await mountWith('checks', ['checks/02/checks.json'], { 'checks/02/checks.json': pageOf('checks/02/checks.json', RUN2) });
    expect(qa(panel(), '[role="radiogroup"]').length, '只有一次检查时没有分段控件').toBe(0);
    const t = textOf(panel());
    expect(t).toMatch(/fresh\s*·\s*有没过的必要检查/);
    expect(t).toContain('检查改动了候选文件');
    expect(t).toContain('检查产生了候选之外的新文件');
    expect(t).not.toContain(LOG_NOTE);
    const table = checksTable();
    expect(table, '逐条检查表').toBeTruthy();
    expect(headersOf(table)).toEqual(['检查 ID', '必要', '结果', '退出码', '期望退出码', '用时', '原因']);
    const want: Array<[string, string, string, string]> = [
      ['V01', '必要', '通过', '12.3'], ['V02', '必要', '失败', '3.0'], ['V03', '可选', '超时', '60.0'],
      ['V04', '必要', '被打断', '—'], ['V05', '必要', '没起来', '1.5'], ['V06', '必要', '没起来', '1.5'],
      ['V07', '必要', '未知', '1.5'],
    ];
    for (const [id, required, result, wall] of want) {
      const row = rowBy(table, '检查 ID', id);
      expect(row['必要'], id + ' 必要').toBe(required);
      expect(row['结果'], id + ' 结果').toBe(result);
      expect(row['用时'], id + ' 用时').toMatch(new RegExp('^' + wall.replace('.', '\\.') + '(\\s*秒)?$'));
      expect(row['期望退出码'], id + ' 期望退出码').toBe('0');
    }
    expect(rowBy(table, '检查 ID', 'V01')['原因'], '没有原因写「—」').toBe('—');
    expect(rowBy(table, '检查 ID', 'V02')['原因']).toBe('输出不符');
    expect(rowBy(table, '检查 ID', 'V02')['退出码']).toBe('1');
    expect(rowsOf(table).length).toBe(7);
  });

  it('结论四种：必要检查全过；跑到的全过但没覆盖全部；有没过的；判不出来', async () => {
    const cases: Array<[any, string]> = [
      [checksOf({ results: [resultOf('V01', {})] }), CONCLUSIONS[0]],
      [checksOf({ mode: 'in_place', covers_all_required: false, results: [resultOf('V01', {})] }), CONCLUSIONS[1]],
      [checksOf({ results: [resultOf('V01', {}), resultOf('V02', { status: 'failed', passed: false, exit_code: 1 })] }), CONCLUSIONS[2]],
      [checksOf({ covers_all_required: undefined, all_required_passed: undefined, results: [] }), CONCLUSIONS[3]],
    ];
    for (const [run, conclusion] of cases) {
      await mountWith('checks', ['checks/01/checks.json'], { 'checks/01/checks.json': pageOf('checks/01/checks.json', run) });
      const t = textOf(panel());
      expect(t, conclusion).toContain(conclusion);
      for (const other of CONCLUSIONS) {
        if (!conclusion.includes(other)) expect(t, conclusion + ' 时不该写 ' + other).not.toContain(other);
      }
      expect(t, 'mode 写原码').toContain(run.mode);
      expect(t).not.toContain(LOG_NOTE);
      cleanup();
      await drainNav();
    }
  });

  it('清单里没有任何 checks.json：保持汇总行与「检查日志」表，不再有「要等 logs show」', async () => {
    await mountWith('checks', ['checks/01/V01.log'], {});
    const t = textOf(panel());
    expect(t).toContain('检查 8/8（fresh）');
    expect(t).not.toContain(LOG_NOTE);
    const table = tableByLabel(panel(), '检查日志');
    expect(table, '检查日志表').toBeTruthy();
    expect(textOf(rowsOf(table)[0][0])).toBe('checks/01/V01.log');
    expect(textOf(rowsOf(table)[0][1])).toBe('V01');
    expect(checksTable(), '没有 checks.json 时不画逐条检查表').toBe(null);
    cleanup();
    await drainNav();
    await mountWith('checks', ['summary.md'], {});
    expect(textOf(panel())).toContain('这个 attempt 没有检查日志');
    expect(textOf(panel())).not.toContain(LOG_NOTE);
  });

  it('中止形状：写「这次检查中止了」加中止码，error 放进 pre，不画表', async () => {
    await mountWith('checks', ['checks/03/checks.json'], {
      'checks/03/checks.json': pageOf('checks/03/checks.json',
        { aborted: 'fresh_workspace_failed', mode: 'fresh', at: '2026-10-18T06:00:00Z', error: '工作区建不起来 <b>x</b>' }),
    });
    const t = textOf(panel());
    expect(t).toContain('这次检查中止了');
    expect(t).toContain('fresh_workspace_failed');
    expect(qa(panel(), 'pre').map(textOf).join(' | ')).toContain('工作区建不起来 <b>x</b>');
    expect(qa(panel(), 'table').length).toBe(0);
  });

  it('点一行或按 Enter 打开 checks/<NN>/<ID>.log；清单里没有这份日志时写「这条检查没有日志」，不去读它', async () => {
    await mountWith('checks', ['checks/02/checks.json', 'checks/02/V02.log'], {
      'checks/02/checks.json': pageOf('checks/02/checks.json', RUN2),
      'checks/02/V02.log': pageOf('checks/02/V02.log', 'V02 的日志\n'),
    });
    fireEvent.click(rowElOf(checksTable(), 'V02'));
    await settle();
    const viewer = qa(panel(), '.tt-viewer');
    expect(viewer.length, '点一行用文本查看器打开').toBeGreaterThan(0);
    expect(textOf(qa(viewer[0], '.tt-viewer__title')[0])).toBe('checks/02/V02.log');
    expect(textOf(viewer[0])).toContain('V02 的日志');
    fireEvent.click(rowElOf(checksTable(), 'V01'));
    await settle();
    expect(textOf(panel())).toContain('这条检查没有日志');
    expect(readPaths().filter((p) => p.endsWith('.log')), '清单里没有的日志不去读').toEqual(['checks/02/V02.log']);
    const row = rowElOf(checksTable(), 'V02');
    row.focus();
    fireEvent.keyDown(row, { key: 'Enter' });
    await settle();
    const titles = qa(panel(), '.tt-viewer__title').map(textOf);
    expect(titles, '按 Enter 也打开').toContain('checks/02/V02.log');
  });

  it('JSON 超过一页：带游标把各页接起来再解析', async () => {
    const text = JSON.stringify(checksOf({ results: [resultOf('V01', { reason: '分页接起来' })] }));
    const cut = Math.floor(text.length / 2);
    await mountWith('checks', ['checks/01/checks.json'], {
      'checks/01/checks.json': (cursor?: string) => pageOf('checks/01/checks.json',
        cursor === 'c1' ? text.slice(cut) : text.slice(0, cut), cursor === 'c1', cursor === 'c1' ? null : 'c1'),
    });
    expect(textOf(panel())).toMatch(/fresh\s*·\s*必要检查全过/);
    expect(rowBy(checksTable(), '检查 ID', 'V01')['原因']).toBe('分页接起来');
  });

  it('logs show 读不到：只显示行内出错块，不显示别的内容', async () => {
    set('getStatus', env([statusRow()], ['status']));
    set('getAttempt', bad(['logs', 'show', T + '/' + A], 1, ['show 读不到']));
    await mountApp('#/tasks/' + T + '/' + A + '?tab=checks&mock=data');
    const t = textOf(panel());
    expect(t).toContain('没能读到 ' + T + '/' + A);
    expect(t).toContain('show 读不到');
    expect(qa(panel(), 'table').length).toBe(0);
    expect(t).not.toContain('这个 attempt 没有检查日志');
    expect(t).not.toContain(LOG_NOTE);
  });
});

const ISO = '2026-10-18T06:00:00Z';
const VERDICT = {
  number: 2, verdict: 'REVISE', failure_class: 'EXECUTION_ERROR', decided_by: 'gate', recorded_at: ISO, note: '两次没过',
  waivers: { G3: '站主同意先过' }, review_source: 'x', candidate_tree: 't',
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
const GATES = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
// 某个门禁的那一块：面板里同时含门禁名、extra 与 通过/没过/未知 的最小元素
function gateBlock(gate: string, ...extra: string[]): any {
  const need = [gate].concat(extra);
  let best: any = null;
  for (const el of qa(panel(), '*')) {
    const t = textOf(el);
    if (need.every((n) => t.includes(n)) && /通过|没过|未知/.test(t) && (!best || t.length < textOf(best).length)) best = el;
  }
  return best;
}
function notesButton(gate: string): any {
  return qa(panel(), 'button').filter((b) => (b.getAttribute('aria-label') || '').includes(gate))[0] || null;
}
// 复审记录的按钮：合同只许新增 展开/折叠/查看全文 文字的按钮；notes 的按钮 aria-label 带门禁名
function reviewButtons(): any[] {
  return qa(panel(), 'button').filter((b) => ['展开', '查看全文'].includes(textOf(b))
    && !/G[0-6]/.test(b.getAttribute('aria-label') || ''));
}

describe('D05 结论页签', () => {
  it('结论是 StatusTag（verdict 原值），另有失败分类、决定者、记录时间与 note；只读编号最大的那份', async () => {
    await mountWith('verdict', ['verdicts/02.json', 'verdicts/01.json'], { 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    const tag = qa(panel(), '.tt-status');
    expect(tag.length, '结论是状态标签').toBeGreaterThan(0);
    expect(tag.map((x) => x.getAttribute('title'))).toContain('REVISE');
    const t = textOf(panel());
    expect(t).toContain('失败分类');
    expect(t).toContain('EXECUTION_ERROR');
    expect(t).toContain('决定者');
    expect(t).toContain('记录时间');
    expect(t.includes(ISO) || qa(panel(), '[title]').some((x) => x.getAttribute('title') === ISO), '记录时间').toBe(true);
    expect(t).toContain('两次没过');
    expect(readPaths().filter((p) => p.startsWith('verdicts/')), '只读编号最大的那份').toEqual(['verdicts/02.json']);
  });

  it('门禁 G0–G6 逐个：通过、没过、未知；没过的列 problems；waivers 里有就写「豁免：原因」', async () => {
    await mountWith('verdict', ['verdicts/02.json'], { 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    const t = textOf(panel());
    for (const g of GATES) expect(t, g).toContain(g);
    expect(gateBlock('G0'), 'G0 那一块').toBeTruthy();
    expect(textOf(gateBlock('G0'))).toContain('通过');
    expect(textOf(gateBlock('G0'))).not.toContain('豁免');
    const g1 = gateBlock('G1', '问题甲');
    expect(g1, 'G1 那一块').toBeTruthy();
    expect(textOf(g1)).toContain('没过');
    expect(textOf(g1)).toContain('问题甲');
    expect(textOf(g1)).toContain('问题乙');
    expect(textOf(g1)).not.toContain('豁免');
    const g3 = gateBlock('G3', '问题丙');
    expect(g3, 'G3 那一块').toBeTruthy();
    expect(textOf(g3)).toContain('豁免：站主同意先过');
    expect(textOf(gateBlock('G4'))).toContain('未知');
  });

  it('notes 缺省收起：按钮带 aria-expanded 与含门禁名的 aria-label，点了才显示；没有 notes 的门禁不给按钮', async () => {
    await mountWith('verdict', ['verdicts/02.json'], { 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    expect(textOf(panel())).not.toContain('备注二');
    expect(textOf(panel())).not.toContain('备注一');
    const b = notesButton('G2');
    expect(b, 'G2 的 notes 按钮').toBeTruthy();
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(notesButton('G1'), 'G1 的 notes 按钮').toBeTruthy();
    fireEvent.click(b);
    await settle();
    expect(notesButton('G2').getAttribute('aria-expanded')).toBe('true');
    expect(textOf(panel())).toContain('备注二');
    expect(textOf(panel())).not.toContain('备注一');
    expect(notesButton('G0'), 'G0 没有 notes').toBe(null);
    expect(notesButton('G3'), 'G3 没有 notes').toBe(null);
  });

  it('复审记录：清单里有同名 .md 才给按钮，点了才读，读到后按纯文本显示', async () => {
    await mountWith('verdict', ['verdicts/02.json', 'verdicts/02.md'], {
      'verdicts/02.json': pageOf('verdicts/02.json', VERDICT),
      'verdicts/02.md': pageOf('verdicts/02.md', '# 复审记录\n\n<i>y</i> 与 [链接](https://example.com/b) 都是文字\n'),
    });
    const buttons = reviewButtons();
    expect(buttons.length, '复审记录的按钮').toBeGreaterThan(0);
    expect(readPaths().some((p) => p === 'verdicts/02.md'), '展开前不读').toBe(false);
    for (const b of buttons) fireEvent.click(b);
    await settle();
    expect(readPaths()).toContain('verdicts/02.md');
    const t = textOf(panel());
    expect(t).toContain('<i>y</i>');
    expect(t).toContain('[链接](https://example.com/b)');
    expect(qa(panel(), 'i, a, img').length, '复审记录只作文本节点').toBe(0);
  });

  it('清单里没有结论：写「还没有结论」；清单里没有同名 .md 时没有复审记录的按钮，也不读它', async () => {
    await mountWith('verdict', ['summary.md'], {});
    expect(textOf(panel())).toContain('还没有结论');
    expect(readPaths().some((p) => p.startsWith('verdicts/'))).toBe(false);
    cleanup();
    await drainNav();
    await mountWith('verdict', ['verdicts/02.json'], { 'verdicts/02.json': pageOf('verdicts/02.json', VERDICT) });
    expect(reviewButtons().length, '没有 .md 时没有复审记录的按钮').toBe(0);
    for (const b of qa(panel(), 'button').filter((x) => ['展开', '查看全文'].includes(textOf(x)))) fireEvent.click(b);
    await settle();
    expect(readPaths().some((p) => p.endsWith('.md'))).toBe(false);
  });

  it('失败分类、决定者、记录时间缺一个写「—」', async () => {
    const loose = Object.assign({}, VERDICT, { failure_class: undefined, decided_by: undefined, recorded_at: undefined, note: undefined });
    await mountWith('verdict', ['verdicts/02.json'], { 'verdicts/02.json': pageOf('verdicts/02.json', loose) });
    const t = textOf(panel());
    expect((t.match(/—/g) || []).length, '三项各写一个「—」').toBeGreaterThanOrEqual(3);
    expect(t).not.toContain('两次没过');
  });
});

// __T075_PROBE_END__
"""

# ---------------------------------------------------------------------------
# 会话级夹具：按需 npm ci + 探针
# ---------------------------------------------------------------------------

PAGE_FILE = f"{SRC_REL}/pages/TasksPage.tsx"
PROBE_ORDER = ("evidence",)
PROBE_SPECS = {
    "evidence": (PROBE_EVIDENCE, [PAGE_FILE] + [f"{TASKS_REL}/{n}" for n in MODIFIED_SOURCES + NEW_SOURCES]),
}
# 合同检查项 G01 的 timeout 是 600s：夹具总预算压在 570s 以内，用完就停下并在断言里写明，不等调度器来杀。
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "probe": 300}


def probe_groups(source):
    """{describe 名: 用例数}：描述块写在行首 ``describe('名字'``，用例写成行首缩进的 ``it(``。"""
    groups, current = {}, None
    for line in source.splitlines():
        m = re.match(r"describe\('([^']+)'", line)
        if m:
            current = m.group(1)
            groups[current] = 0
        elif current and re.match(r"\s+it\(", line):
            groups[current] += 1
    return groups


def build_probe_source(key):
    return PROBE_SPECS[key][0]


def parse_vitest_json(text):
    """从 ``npm test -- … --reporter=json`` 的输出里取出 JSON（前面有 npm 的横幅行）。"""
    m = re.search(r"\{\s*\"numTotalTestSuites\"", text)
    if not m:
        return None
    try:
        data, _end = json.JSONDecoder().raw_decode(text[m.start():])
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def summarize_vitest(data):
    """{分组名: {\"passed\": n, \"bad\": [(标题, 状态, 失败信息)]}}；另返回收集阶段的错误信息。"""
    groups, collect_errors = {}, []
    for result in data.get("testResults", []):
        items = result.get("assertionResults") or []
        if not items and result.get("status") == "failed":
            collect_errors.append((result.get("message") or "")[:1500])
        for item in items:
            ancestors = item.get("ancestorTitles") or []
            group = groups.setdefault(ancestors[0] if ancestors else "", {"passed": 0, "bad": []})
            if item.get("status") == "passed":
                group["passed"] += 1
            else:
                group["bad"].append((item.get("title"), item.get("status"), "\n".join(item.get("failureMessages") or [])[:700]))
    return groups, collect_errors


class Pipeline:
    def __init__(self):
        self.ran = False
        self.reason = ""
        self.steps = {}
        self.stopped_reason = ""
        self.probe_skipped = {}
        self.probe_errors = {}
        self.probe_unparsed = {}
        self.probe_groups = {}


def _kill_tree(proc):
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=60)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        proc.kill()


def run_capture(argv, cwd, timeout, env):
    """跑一条命令，合并 stdout/stderr；超时时连子进程一起杀掉。不用 shell。"""
    kwargs = {}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    proc = subprocess.Popen(argv, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **kwargs)
    try:
        out, _ = proc.communicate(timeout=timeout)
        return proc.returncode, False, out.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        _kill_tree(proc)
        try:
            out, _ = proc.communicate(timeout=30)
        except Exception:
            out = b""
        return None, True, out.decode("utf-8", "replace")


def _make_env():
    env = dict(os.environ)
    env.update({"CI": "true", "NO_COLOR": "1", "npm_config_fund": "false", "npm_config_audit": "false",
                "npm_config_update_notifier": "false"})
    env.pop("FORCE_COLOR", None)
    return env


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = f"{WEB_REL}/package.json 不存在，未调用 npm"
        return pipe
    if not any((REPO_ROOT / f"{TASKS_REL}/{n}").is_file() for n in NEW_SOURCES):
        pipe.reason = "候选里还没有本片的新源码文件（基线），没有东西可测，未调用 npm；候选写出新文件后，流水线才会装依赖、跑探针"
        return pipe
    npm = shutil.which("npm")
    node = shutil.which("node")
    if not npm or not node:
        pipe.reason = f"找不到 npm 或 node（shutil.which：npm={npm}，node={node}）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET

    def run_step(name, argv, label=None):
        remaining = deadline - time.monotonic()
        if remaining <= 5:
            pipe.stopped_reason = f"{label or name} 之前整体预算 {PIPELINE_BUDGET}s 已用完，未运行"
            return None
        code, timed_out, out = run_capture(argv, WEB, min(STEP_CAPS[name], remaining), env)
        step = Step(code, timed_out, out)
        pipe.steps[label or name] = step
        return step

    probe_dir = WEB / "gate-probe"
    written = []
    try:
        if not (WEB / "node_modules").is_dir():
            ci = run_step("npm ci", [npm, "ci"])
            if ci is None or ci.code != 0:
                pipe.stopped_reason = "npm ci 失败，后续步骤未运行"
    except OSError as exc:
        pipe.stopped_reason = f"npm ci 没能启动：{exc}"
    if not pipe.stopped_reason:
        for key in PROBE_ORDER:
            missing = [rel for rel in PROBE_SPECS[key][1] if not (REPO_ROOT / rel).is_file()]
            if missing:
                pipe.probe_skipped[key] = f"探针 {key} 要用的文件不存在，未运行：{missing}"
                continue
            uid = uuid.uuid4().hex[:12]
            name = f"probe-t075-{uid}-{key}.test.ts"
            result_name = f"result-t075-{uid}-{key}.json"
            try:
                probe_dir.mkdir(exist_ok=True)
                path = probe_dir / name
                result_path = probe_dir / result_name
                written += [path, result_path]
                path.write_text(build_probe_source(key), encoding="utf-8", newline="\n")
                step = run_step("probe", [npm, "test", "--", f"gate-probe/{name}", "--reporter=json",
                                          f"--outputFile=gate-probe/{result_name}"], label=f"probe:{key}")
                data = None
                if step is not None and result_path.is_file():
                    try:
                        data = json.loads(result_path.read_text(encoding="utf-8"))
                    except ValueError:
                        data = None
                if step is not None and data is None:
                    data = parse_vitest_json(step.out)
                if step is None:
                    continue
                if data is None:
                    pipe.probe_unparsed[key] = step.tail
                    continue
                pipe.probe_groups[key], pipe.probe_errors[key] = summarize_vitest(data)
            finally:
                for left in written:
                    try:
                        left.unlink()
                    except FileNotFoundError:
                        pass
                written = []
                try:
                    probe_dir.rmdir()
                except OSError:
                    pass
    return pipe


class Step:
    def __init__(self, code, timed_out, out):
        self.code = code
        self.timed_out = timed_out
        self.out = re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]", "", out)

    @property
    def tail(self):
        return "\n".join(self.out.splitlines()[-45:])[-3500:]


def assert_probe_group(pipe, key, group):
    """探针 key 里 describe 名为 group 的一组在候选上全部通过：个数等于源码里的用例数，没有失败、跳过、待办。"""
    assert pipe.ran, pipe.reason
    assert key not in pipe.probe_skipped, pipe.probe_skipped[key]
    assert not pipe.stopped_reason, pipe.stopped_reason
    step = pipe.steps.get(f"probe:{key}")
    assert step is not None, f"探针 {key} 未运行"
    assert not step.timed_out, f"探针 {key} 超时被杀\n{step.tail}"
    assert key not in pipe.probe_unparsed, f"探针 {key} 的输出里找不到 Vitest 的 JSON：\n{pipe.probe_unparsed.get(key)}"
    assert not pipe.probe_errors.get(key), f"探针 {key} 收集失败（导入或语法错误）：\n" + "\n".join(pipe.probe_errors[key])
    want = probe_groups(PROBE_SPECS[key][0])[group]
    got = pipe.probe_groups.get(key, {}).get(group)
    assert got is not None, f"探针 {key} 的输出里没有分组「{group}」"
    assert not got["bad"], f"探针 {key}「{group}」有 {len(got['bad'])} 条没通过：\n" + "\n".join(
        f"- [{status}] {title}\n{msg}" for title, status, msg in got["bad"][:6])
    assert got["passed"] == want, f"探针 {key}「{group}」应有 {want} 条通过，实际 {got['passed']}"


# ---------------------------------------------------------------------------
# 静态断言（S 系列）
# ---------------------------------------------------------------------------

_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)
NET_RE = re.compile(r"(?<![\w$])(?:fetch|XMLHttpRequest|EventSource|WebSocket)(?![\w$])")
SINK_RE = re.compile(r"(?<![\w$])(?:dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment"
                     r"|DOMParser|srcdoc)(?![\w$])|(?<![\w$])eval\s*\(|new\s+Function\b|document\s*\.\s*write")
CALL_RE = re.compile(r"(?<![\w$])(?:matchMedia|scrollIntoView|ResizeObserver|IntersectionObserver)(?![\w$])")
API_IMPORT = re.compile(r"import\s+(type\s+)?[^;]*?from\s+['\"][^'\"]*api['\"]")


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def test_s1_new_files_in_place():
    """合同 Scope：新增的 6 个源码文件与 2 份执行端测试都在；tasks/ 下至少 23 个文件（T074 之后可能更多）。"""
    for name in NEW_SOURCES:
        need_file(f"{TASKS_REL}/{name}")
    for name in NEW_TESTS:
        need_file(f"{TESTS_REL}/{name}")
    files = sorted(p.name for p in TASKS.iterdir() if p.is_file())
    assert len(files) >= TASKS_FILE_COUNT, f"src/pages/tasks/ 至少 {TASKS_FILE_COUNT} 个文件，实际 {len(files)}：{files}"


def test_s2_task_tabs_nine_in_order():
    """tasks-route.ts：TaskTabId 与 TASK_TABS 都是九个，次序照合同。"""
    text = _read(need_file(f"{TASKS_REL}/tasks-route.ts"))
    array = re.search(r"TASK_TABS[^=\n]*=\s*\[([^\]]*)\]", text)
    assert array, "tasks-route.ts 里找不到 TASK_TABS = [...]"
    got = re.findall(r"['\"]([a-z]+)['\"]", array.group(1))
    assert got == list(TAB_IDS), f"TASK_TABS 应为 {list(TAB_IDS)}，实际 {got}"
    union = re.search(r"export type TaskTabId\s*=\s*([^;]+);", text)
    assert union, "tasks-route.ts 里找不到 export type TaskTabId"
    members = re.findall(r"['\"]([a-z]+)['\"]", union.group(1))
    assert members == list(TAB_IDS), f"TaskTabId 应为 {list(TAB_IDS)}，实际 {members}"


def test_s3_new_modules_read_only_via_read_attempt_file():
    """新模块只从 ./tasks-data 引 readAttemptFile（cleanup2 的替身只有它）；tasks-evidence.ts 不碰 DOM、不引 api 的值。"""
    problems = []
    for name in NEW_SOURCES:
        text = _read(need_file(f"{TASKS_REL}/{name}"))
        for m in re.finditer(r"import\s+(type\s+)?([^;]*?)\s+from\s+['\"]\./tasks-data['\"]", text):
            clause = m.group(2).strip()
            braces = re.search(r"\{([^}]*)\}", clause)
            names = [] if braces is None else [re.sub(r"\s+as\s+[\w$]+$", "", p.strip()) for p in braces.group(1).split(",") if p.strip()]
            outside = re.sub(r"\{[^}]*\}", "", clause).strip().rstrip(",").strip()
            if m.group(1) or braces is None or names != ["readAttemptFile"] or outside:
                problems.append(f"{name}：从 ./tasks-data 只能引 {{ readAttemptFile }} 这一项，实际是 import {clause}")
    evidence = _read(need_file(f"{TASKS_REL}/tasks-evidence.ts"))
    for m in API_IMPORT.finditer(evidence):
        if not m.group(1):
            problems.append(f"tasks-evidence.ts 引了 api 的值：{m.group(0)}")
    if re.search(r"\b(?:document|window)\.", strip_ts_comments(evidence)):
        problems.append("tasks-evidence.ts 碰了 DOM（document./window.）")
    fail_if(problems, "新模块的读取通道")


def test_s4_source_rules_on_new_and_modified_sources():
    """新增与修改的源码（含注释与字符串）：无网络词、注入词、role=status、四个禁用接口、内联 style、十六进制颜色与颜色函数。"""
    problems = []
    for name in NEW_SOURCES + MODIFIED_SOURCES:
        raw = _read(need_file(f"{TASKS_REL}/{name}"))
        for label, regex in (("网络词", NET_RE), ("注入词", SINK_RE), ("禁用接口", CALL_RE), ("role=status", ROLE_STATUS),
                             ("内联 style", INLINE_STYLE), ("十六进制颜色", HEX_COLOR), ("颜色函数", COLOR_FN)):
            hit = regex.search(raw)
            if hit:
                problems.append(f"{name}：{label}「{hit.group(0)}」")
    fail_if(problems, "源码规则")


def test_s5_tab_nowrap_rule_appended_and_css_wired():
    """页签不折行（flex: none 与 white-space: nowrap）的规则追加在 tasks-detail.css / tasks-tabs.css 的基线最后一条规则之后；
    两份样式表都被 tasks/ 下的模块 import（jsdom 不加载 CSS，没接进应用的样式表写了也不算）。"""
    problems = []
    found = set()
    sources = [_read(p) for p in TASKS.iterdir() if p.suffix in (".ts", ".tsx")]
    for name, last in LAST_BASELINE_RULE.items():
        rules = parse_rules(_read(need_file(f"{TASKS_REL}/{name}")))
        selectors = [sel for sel, _ in rules]
        if last not in selectors:
            problems.append(f"{name}：基线的最后一条规则 {last} 不见了")
            continue
        tail = selectors.index(last)
        for prop in ("flex", "white-space"):
            for at, (sel, decls) in enumerate(rules):
                if "tab" in sel.lower() and any(n == prop and v in ("none", "nowrap") for n, v in decls):
                    found.add(prop)
                    if at <= tail:
                        problems.append(f"{name}：页签的 {prop} 规则「{sel}」要追加在文件末尾（{last} 之后）")
        if not any(re.search(r"import\s+['\"]\./" + re.escape(name) + r"['\"]", text) for text in sources):
            problems.append(f"{name} 没有被 src/pages/tasks 下的模块 import，没接进应用")
    for prop in ("flex", "white-space"):
        if prop not in found:
            problems.append(f"两份样式表里没有页签的 {prop} 规则")
    fail_if(problems, "页签不折行与样式表接线")


# ---------------------------------------------------------------------------
# 流水线断言（P 系列；全量 pytest 默认跳过，点名运行本文件才跑）
# ---------------------------------------------------------------------------


def test_d01_probe_tabs_and_address(pipeline):
    """D01：九个页签的次序、?tab=contract/scope/verdict、认不出回落摘要、方向键走到合同。"""
    assert_probe_group(pipeline, "evidence", "D01 页签与地址")


def test_d02_probe_contract_tab(pipeline):
    """D02：合同页签的纯文本、空态与读失败。"""
    assert_probe_group(pipeline, "evidence", "D02 合同页签")


def test_d03_probe_scope_tab(pipeline):
    """D03：范围页签的三列、两节与空态。"""
    assert_probe_group(pipeline, "evidence", "D03 范围页签")


def test_d04_probe_checks_tab(pipeline):
    """D04：检查页签的逐条结果、四种结论、切换、日志、中止、旧样子。"""
    assert_probe_group(pipeline, "evidence", "D04 检查页签")


def test_d05_probe_verdict_tab(pipeline):
    """D05：结论页签的门禁明细、notes、豁免与复审记录。"""
    assert_probe_group(pipeline, "evidence", "D05 结论页签")


def test_d06_probe_head_commits(pipeline):
    """D06：页头的提交与落地。"""
    assert_probe_group(pipeline, "evidence", "D06 页头的提交与落地")


# ---------------------------------------------------------------------------
# 门禁自检（不依赖候选）
# ---------------------------------------------------------------------------


def js_bracket_problems(source):
    """粗查探针源码的括号：跳过字符串、注释与转义，圆括号、方括号、花括号必须按顺序配对。"""
    problems, stack, i, n = [], [], 0, len(source)
    pairs = {")": "(", "]": "[", "}": "{"}
    while i < n:
        ch = source[i]
        if ch in "'\"`":
            quote = ch
            i += 1
            while i < n and source[i] != quote:
                if source[i] == "\\":
                    i += 1
                i += 1
        elif ch == "\\":
            i += 2
            continue
        elif source.startswith("//", i):
            while i < n and source[i] != "\n":
                i += 1
            continue
        elif source.startswith("/*", i):
            end = source.find("*/", i + 2)
            if end < 0:
                problems.append("块注释没有结束")
                break
            i = end + 2
            continue
        elif ch in "([{":
            stack.append(ch)
        elif ch in ")]}":
            if not stack or stack[-1] != pairs[ch]:
                problems.append(f"第 {source.count(chr(10), 0, i) + 1} 行的 {ch} 配不上")
                break
            stack.pop()
        i += 1
    if stack and not problems:
        problems.append(f"括号没有闭合：{stack[-3:]}")
    return problems


def node_strips_types(node, tmp_path):
    """node --check 查 .mts 要靠 Node 的类型剥离；不可用就不做语法检查，不让自检误红。"""
    sample = tmp_path / "typed-sample.mts"
    sample.write_text("const x: number = 1;\nexport { x };\n", encoding="utf-8")
    try:
        proc = subprocess.run([node, "--check", str(sample)], capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return False
    return proc.returncode == 0


def test_gate_selfcheck_probe(tmp_path):
    """自检：探针的六个分组都有用例、都被 Python 用例点名；没有 skip、only、todo；括号配对；不含网络词与注入词；node --check 查语法。"""
    here = Path(__file__).read_text(encoding="utf-8")
    source = build_probe_source("evidence")
    groups = probe_groups(source)
    named = re.findall(r'assert_probe_group\(pipeline, "evidence", "([^"]+)"\)', here)
    assert sorted(named) == sorted(groups), f"点名的分组与探针里的分组不符：{named} vs {sorted(groups)}"
    for group, count in groups.items():
        assert count >= 1, f"分组「{group}」没有用例"
    assert source.count("describe('") == len(groups), "describe 的个数与分组数不符"
    assert not re.search(r"\.(skip|only|todo)\b|\bxit\(|\bxdescribe\(", source), "探针里不许 skip、only、todo"
    for word in NET_WORDS + SINK_WORDS:
        assert word not in source, f"探针自己不该含禁用词 {word}"
    assert not js_bracket_problems(source), f"探针括号配对有问题：{js_bracket_problems(source)[:3]}"
    node = shutil.which("node")
    if node and node_strips_types(node, tmp_path):
        path = tmp_path / "probe-evidence.mts"
        path.write_text(source, encoding="utf-8", newline="\n")
        proc = subprocess.run([node, "--check", str(path)], capture_output=True, timeout=60)
        assert proc.returncode == 0, f"探针语法有误：\n{proc.stderr.decode('utf-8', 'replace')[-1500:]}"


def test_gate_selfcheck_parsers(tmp_path):
    """自检：规则解析与括号检查喂给正确样本和改坏的样本，结论跟着变。"""
    sample = tmp_path / "a.css"
    sample.write_text(".x { color: red; }\n@container c { .y { white-space: nowrap; } }\n/* .z { flex: none; } */",
                      encoding="utf-8")
    rules = parse_rules(sample.read_text(encoding="utf-8"))
    assert [sel for sel, _ in rules] == [".x", ".y"]
    assert ("white-space", "nowrap") in rules[1][1]
    assert js_bracket_problems("const a = [{ b: '(' }];\n") == []
    assert js_bracket_problems("const a = [1;\n")
    assert NET_RE.search("await fetch(x)") and not NET_RE.search("prefetched")
    assert SINK_RE.search("el.innerHTML = x") and not SINK_RE.search("setInnerHTMLText()")
    assert HEX_COLOR.search("color: #abc;") and not HEX_COLOR.search("#/tasks/a1")

# __T075_TESTS_END__
