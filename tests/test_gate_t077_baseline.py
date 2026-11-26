"""T077 战前门禁：任务页的复制、外部链接与「在资源管理器中显示」接通；思考档位多值拆开显示（合同 t077-desktop-host-actions.v2）。

被测对象：``desktop/web/src/live/hostOpen.ts``（新）、七个页签组件与 ``common-EvidenceReader.tsx`` 的八处复制钮、``tab-Summary.tsx``
的外部链接、``tab-Files.tsx`` 的两个「在资源管理器中显示」、``components/EffortPair.tsx`` 的拆值，以及合同「兼容性」一节点名的旧断言。

结构（编号对应合同 DoD 的 D01–D06）：

- 静态断言（S 系列，不用流水线，全量 pytest 也跑）：新文件在位；hostOpen.ts 的导出与读法；八处复制接线的记号（不再有空 onCopy、
  copyText 与 CopyNote 的引入与渲染）；合同「兼容性」点名的旧断言已按写死的改法改过（T011 的十一处、tasks-tabs 的四处、
  tasks-app 的一处、evidence-effort 的追加用例）；静态记号的正则先拿合同逐字的那一行自检一遍。
- 流水线断言（P 系列，全量 pytest 默认跳过，点名运行本文件才跑）：会话级夹具 ``pipeline`` 在 ``desktop/web`` 下按需 ``npm ci``，
  再把三份探针写成 ``gate-probe/probe-t077-<唯一标识>-<key>.test.ts``，用 ``npm test -- <文件> --reporter=json`` 跑，``finally`` 里删除。
  探针不写 JSX（``React.createElement``），挂载整个 App、读页面 DOM；假宿主挂在 ``window.themisHost`` 上，用例结束后删掉。

基线上这些目标都还没做：失败落在断言上（目标文件不存在、记号不在、形状不对），不是导入或收集错误。
合同 forbidden_paths 里的文件不按字节冻结；改动范围由调度器的范围门禁证明。模块级只导入标准库。

下游须知（门禁端按最合理读法定下的地方，写在 ``ASSUMPTIONS``）：见文末。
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
LIVE_REL = f"{SRC_REL}/live"
COMPONENTS_REL = f"{SRC_REL}/components"
TESTS_REL = f"{WEB_REL}/tests"
T011_REL = "tests/test_gate_t011_baseline.py"
TABS_TEST_REL = f"{TESTS_REL}/tasks-tabs.test.tsx"
APP_TEST_REL = f"{TESTS_REL}/tasks-app.test.tsx"
EFFORT_TEST_REL = f"{TESTS_REL}/evidence-effort.test.tsx"
HOST_OPEN_REL = f"{LIVE_REL}/hostOpen.ts"
HOST_OPEN_TEST_REL = f"{TESTS_REL}/live-host-open.test.ts"
ACTIONS_TEST_REL = f"{TESTS_REL}/tasks-host-actions.test.tsx"

#: 合同 Scope：新增的源码文件与两份用例
NEW_SOURCES = (HOST_OPEN_REL,)
NEW_TESTS = (HOST_OPEN_TEST_REL, ACTIONS_TEST_REL)
#: 八处空 onCopy 所在的页签组件（合同 B2）
COPY_SITES = (
    f"{TASKS_REL}/tab-Summary.tsx",
    f"{TASKS_REL}/tab-Files.tsx",
    f"{TASKS_REL}/tab-Events.tsx",
    f"{TASKS_REL}/tab-Checks.tsx",
    f"{TASKS_REL}/tab-Contract.tsx",
    f"{TASKS_REL}/tab-Verdict.tsx",
    f"{TASKS_REL}/common-EvidenceReader.tsx",
)
#: 合同「兼容性」点名的三份旧用例
COMPAT_TESTS = (TABS_TEST_REL, APP_TEST_REL, f"{TESTS_REL}/evidence-effort.test.tsx")

#: 空 onCopy 的写法（空白不敏感）
EMPTY_ONCOPY = re.compile(r"onCopy\s*=\s*\{\s*\(\s*\)\s*=>\s*undefined\s*\}")
#: 合同 B2 钉死的写法：onCopy={(text) => { void copyText(text).then(setCopy); }}（setter 的名字不钉，去空白后比对）
WIRED_ONCOPY = re.compile(r"onCopy=\{\(text\)\s*=>\s*\{\s*void\s+copyText\(text\)\.then\(\w+\);\s*\}\}")
#: 能力判断不许写 window.themisShell（T066 的 S01）：按正则写，不用裸子串
SHELL_READ = re.compile(r"window\s*\.\s*themisShell")
#: tab-Files.tsx 里「操作」列表头与每行一个按钮的旧写法
OLD_ACTION_COLUMN = re.compile(r"header:\s*['\"]操作['\"]")

# 合同「兼容性」一节写死的改法：只核对这些记号（含这几项），不逐字钉整行
T011_NEW = (
    "两列与大小格式、表上方与查看器上方各一个禁用的「在资源管理器中显示」、整行打开文本查看器、caption 写跳过的链接数",
    "详情：页头与 attempt 表外的夹具值；全部文件页签表上方一个禁用入口",
    "「在资源管理器中显示」都 disabled；两页上没有别的写入口按钮",
    "expect(headersOf(table[0]).length).toBe(2);",
    "const sizeAt = headersOf(table[0]).length - 1;",
    "expect(reveals.length, '表里没有按钮').toBe(0);",
    "expect(panelReveals.length, '表上方一个禁用入口').toBe(1);",
    "expect(openedReveals.length, '表上方与查看器上方各一个').toBe(2);",
    "expect(qa(table, 'button').filter((b) => textOf(b) === '在资源管理器中显示').length, '表里没有按钮').toBe(0);",
    "expect(qa(panel(), 'button').filter((b) => textOf(b) === '在资源管理器中显示').length, '表上方一个禁用入口').toBe(1);",
    "证据文件表两列与大小格式、表上方与查看器上方各一个禁用的「在资源管理器中显示」",
    "详情页头与全部文件页签表上方一个禁用入口",
)
T011_OLD = (
    "5 个禁用入口",
    "三列与大小格式、每行「在资源管理器中显示」禁用",
    "expect(headersOf(table[0]).length).toBe(3);",
    "headersOf(table[0]).length - 2;",
    "expect(reveals.length, '每行一个禁用入口').toBe(5);",
    "expect(reveals.length).toBe(5);",
    "'在资源管理器中显示').length).toBe(5);",
    "每个「在资源管理器中显示」都 disabled；两页上没有别的写入口按钮",
    "证据文件表三列与大小格式、每行「在资源管理器中显示」禁用",
)
TABS_NEW = (
    "两列与大小格式、禁用入口、整行打开与 caption",
    "expect(qa(table, 'thead th').length).toBe(2);",
    "const sizeAt = qa(table, 'thead th').length - 1;",
    "expect(reveals.length, '表里没有按钮').toBe(0);",
    "expect(panelReveals.length, '表上方一个禁用入口').toBe(1);",
)
TABS_OLD = ("三列与大小格式、禁用入口", "qa(table, 'thead th').length).toBe(3);", "qa(table, 'thead th').length - 2;",
            "expect(reveals.length, '每行一个禁用入口').toBe(5);")
APP_NEW = ("'表里没有按钮').toBe(0);", "'表上方一个禁用入口').toBe(1);")
APP_OLD = ("'在资源管理器中显示').length).toBe(5);",)
EFFORT_NEW = ("'high,xhigh'", "' , '", "'high,high'")

NET_WORDS = ("fetch", "XMLHttpRequest", "EventSource", "WebSocket")
SINK_WORDS = ("dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML", "eval(", "new Function",
              "document.write", "srcdoc")

ASSUMPTIONS = (
    "表上方那个按钮的 aria-label 合同写死为「在资源管理器中显示 attempt 目录」；查看器上方那个是「在资源管理器中显示 <证据相对路径>」，门禁按 aria-label 找按钮，"
    "「表上方 / 查看器上方」按文档次序核对（表上方那个在表格之前，查看器上方那个在表格之后、查看器之前）",
    "复制钮按 TextViewer 既有的 aria-label「复制已显示的文字」找；三种剪贴板情形（有 writeText、没有 writeText、writeText 抛错）在「全部文件」页签上各验一次，"
    "其余七处只验「有 writeText」时交给复制函数的文字与结果行「已复制」",
    "common-EvidenceReader.tsx 那一处（JSON 读不出来时按纯文本显示的查看器）从「范围」页签的 scope.json 不是 JSON 进去",
    "合同没写死的：点表上方按钮与点查看器上方按钮谁先谁后时失败行怎么清——门禁只验「换文件自动清掉上一条失败行」与「ok 不写任何东西」",
)


# ---------------------------------------------------------------------------
# 通用小工具
# ---------------------------------------------------------------------------


def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def read_rel(rel):
    return _read(REPO_ROOT / rel)


def need_file(rel):
    """断言仓库里的文件存在，返回相对路径。基线上到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return rel


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def _flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return re.sub(r"\s+", "", text.replace("'", '"'))


def strip_ts_comments(text):
    return re.sub(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", "", text, flags=re.S)


def _importing(text, module_spec, names):
    """去注释后的 text 里，从 module_spec 的某一条 import 的大括号里含 names 里的每一项。"""
    found = [False] * len(names)
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module_spec) + r"['\"]", strip_ts_comments(text)):
        for index, name in enumerate(names):
            if re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)):
                found[index] = True
    return found


# ---------------------------------------------------------------------------
# 探针（Vitest + jsdom）：不写 JSX（React.createElement），探针源码是纯 TS，门禁自检用 node --check 查语法。
# 每份探针自带它用到的辅助函数（探针之间不共享作用域）。
# ---------------------------------------------------------------------------

PRELUDE = r"""
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

const h: any = React.createElement;
const WIN: any = window;

// 循环里多次挂载的用例慢于 Vitest 默认的 5 秒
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
  delete WIN.themisHost;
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
function panel(): any {
  return document.querySelector('[role="tabpanel"]');
}
function tableByLabel(rootEl: any, label: string): any {
  return qa(rootEl, 'table').filter((t) => t.getAttribute('aria-label') === label)[0] || null;
}
function headersOf(table: any): string[] {
  return qa(table, 'thead th').map(textOf);
}
function rowsOf(table: any): any[][] {
  return qa(table, 'tbody tr').map((r) => qa(r, 'td'));
}
// 元素在面板里的文档次序（querySelectorAll 按文档次序返回）
function orderIn(el: any): number {
  return qa(panel(), '*').indexOf(el);
}
// 临时把 navigator.clipboard 换成给定值，跑完还原（jsdom 里默认没有剪贴板接口；照 cleanup2-render.test.tsx 的写法）
async function withClip(clip: unknown, run: () => Promise<void>): Promise<void> {
  const desc = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { value: clip, configurable: true, writable: true });
  try {
    await run();
  } finally {
    if (desc) Object.defineProperty(navigator, 'clipboard', desc);
    else delete (navigator as { clipboard?: unknown }).clipboard;
  }
}
"""

API_MOCK = r"""
// 替换 api.ts 读函数的替身：默认转调原函数，用例用 set() 换成任意信封
const hoisted = vi.hoisted(() => ({ overrides: {} as Record<string, any> }));
vi.mock('../src/api', async (importOriginal) => {
  const actual: any = await importOriginal();
  const out: any = { ...actual };
  for (const [name, fn] of Object.entries(actual)) {
    if (typeof fn === 'function') {
      const spy = vi.fn((...args: any[]) => (hoisted.overrides[name] ? hoisted.overrides[name](...args) : (fn as any)(...args)));
      out[name] = spy;
    }
  }
  return out;
});
beforeEach(() => {
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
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
"""

EVIDENCE = r"""
// 证据夹具：一个已结束的 attempt（ev/attempt-001），清单与各文件的内容都由用例给
const T = 'ev';
const A = 'attempt-001';
const ISO = '2026-10-18T06:21:40Z';
const RUN = 'runs/' + T + '/' + A;
function statusRow(): any {
  return { attempt: T + '/' + A, task_id: T, plan_version: 1, attempt_no: 1, state: 'NEEDS_REVIEW', started: true,
    exit_code: 0, wall_seconds: 100, events_ok: true, violations: 0, checks: '8/8', check_mode: 'fresh',
    verdict: 'REVISE', failure_class: 'EXECUTION_ERROR', human_minutes: 3, tokens: 1, cost: null, cost_status: 'unknown' };
}
function attemptOf(paths: string[], over: any = {}): any {
  return env(Object.assign({ task: T, attempt: A, state: 'NEEDS_REVIEW', state_at: ISO, summary: null,
    evidence: paths.map((path) => ({ path, bytes: 100 })), skipped_links: 0 }, over), ['logs', 'show', T + '/' + A]);
}
// 一页文本（value 是对象时写成 JSON）
function pageOf(path: string, value: any, done = true, next: string | null = null): any {
  return env({ path, mode: 'text', done, next_cursor: next, text: typeof value === 'string' ? value : JSON.stringify(value) },
    ['logs', 'cat', T + '/' + A, path]);
}
// 一页 jsonl
function linesOf(path: string, lines: any[]): any {
  return env({ path, mode: 'jsonl', done: true, next_cursor: null, lines }, ['logs', 'cat', T + '/' + A, path]);
}
// 按路径给 readFile 答案：值是一页信封，或 (cursor) => 信封；清单外的一律读失败
function serve(files: Record<string, any>) {
  set('readFile', (task: string, attempt: string, path: string, cursor?: string) => {
    const page = files[path];
    if (!page) return Promise.resolve(bad(['logs', 'cat', task + '/' + attempt, path], 1, ['没有这个文件：' + path]));
    return Promise.resolve(typeof page === 'function' ? page(cursor) : page);
  });
}
async function mountApp(hash: string) {
  cleanup();
  window.location.hash = hash;
  const App: any = (await import('../src/App')).default;
  const r = render(h(App));
  await settle();
  return r;
}
async function mountWith(tab: string, paths: string[], files: Record<string, any>, over: any = {}) {
  set('getStatus', env([statusRow()], ['status']));
  set('getAttempt', attemptOf(paths, over));
  serve(files);
  await mountApp('#/tasks/' + T + '/' + A + '?tab=' + tab + '&mock=data');
}
// 表里「路径」这一列的文字等于 path 的那一行（tr）
function fileRow(table: any, path: string): any {
  const row = rowsOf(table).filter((cells) => textOf(cells[0]) === path)[0];
  expect(row, '证据文件表里没有 ' + path).toBeTruthy();
  return row[0].parentElement;
}
// 逐条检查表里「检查 ID」这一列等于 id 的那一行（tr）
function checkRow(table: any, id: string): any {
  const at = headersOf(table).indexOf('检查 ID');
  const row = rowsOf(table).filter((cells) => textOf(cells[at]) === id)[0];
  expect(row, '逐条检查表里没有 ' + id).toBeTruthy();
  return row[0].parentElement;
}
function resultOf(id: string, over: any): any {
  return Object.assign({ id, required: true, expected_exit_code: 0, status: 'passed', passed: true, exit_code: 0,
    wall_seconds: 1.5, reason: '' }, over);
}
function checksOf(over: any): any {
  return Object.assign({ mode: 'fresh', covers_all_required: true, all_required_passed: true,
    results: [resultOf('V01', { reason: undefined })] }, over);
}
const VERDICT = {
  number: 2, verdict: 'REVISE', failure_class: 'EXECUTION_ERROR', decided_by: 'gate', recorded_at: ISO, note: '两次没过',
  waivers: {}, review_source: 'x', candidate_tree: 't',
  gates: { G0: { passed: true, problems: [], notes: [] }, G1: { passed: false, problems: ['问题甲'], notes: [] },
    G2: { passed: true }, G3: { passed: false, problems: ['问题丙'], notes: [] }, G4: {}, G5: { passed: true }, G6: { passed: true } },
};
"""

PROBE_HOST = r"""
import * as ho from '../src/live/hostOpen';

// 会记账的假宿主；over 里的成员替换掉默认的函数
function fakeHost(over: any = {}): any {
  WIN.themisHost = Object.assign({
    openExternal: vi.fn(async () => ({ ok: true })),
    reveal: vi.fn(async () => ({ ok: true })),
  }, over);
  return WIN.themisHost;
}

describe('D01 宿主读取点', () => {
  it('能力判断只看成员是不是函数，不调用宿主', async () => {
    delete WIN.themisHost;
    expect(ho.hostHasOpenExternal()).toBe(false);
    expect(ho.hostHasReveal()).toBe(false);
    const host = fakeHost({ openExternal: 'not a function' });
    expect(ho.hostHasOpenExternal()).toBe(false);
    expect(ho.hostHasReveal()).toBe(true);
    expect(host.reveal.mock.calls.length).toBe(0);
  });
  it('没有能力回 unavailable', async () => {
    delete WIN.themisHost;
    expect(await ho.hostOpenExternal('https://example.com/a')).toEqual({ ok: false, reason: 'unavailable' });
    expect(await ho.hostReveal('runs/a/b')).toEqual({ ok: false, reason: 'unavailable' });
  });
  it('只转交一个实参；ok 与带原因的失败原样', async () => {
    const host = fakeHost();
    expect(await ho.hostOpenExternal('https://example.com/a')).toEqual({ ok: true });
    expect(await ho.hostReveal('runs/t/a')).toEqual({ ok: true });
    expect(host.openExternal.mock.calls).toEqual([['https://example.com/a']]);
    expect(host.reveal.mock.calls).toEqual([['runs/t/a']]);
    host.openExternal.mockResolvedValue({ ok: false, reason: 'cancelled' });
    expect(await ho.hostOpenExternal('u')).toEqual({ ok: false, reason: 'cancelled' });
    host.reveal.mockResolvedValue({ ok: false, reason: 'bad-path' });
    expect(await ho.hostReveal('runs/t/a')).toEqual({ ok: false, reason: 'bad-path' });
  });
  it('同步抛错、promise 拒绝、形状不对都收敛成 internal，永不 reject', async () => {
    const host = fakeHost();
    host.openExternal.mockImplementation(() => { throw new Error('boom'); });
    expect(await ho.hostOpenExternal('u')).toEqual({ ok: false, reason: 'internal' });
    host.openExternal.mockRejectedValue(new Error('nope'));
    expect(await ho.hostOpenExternal('u')).toEqual({ ok: false, reason: 'internal' });
    for (const value of [null, 'x', { ok: 'x' }, { ok: false, reason: '' }, 42]) {
      host.reveal.mockResolvedValue(value);
      expect(await ho.hostReveal('runs/t/a')).toEqual({ ok: false, reason: 'internal' });
    }
  });
});
"""

PROBE_EFFORT = r"""
import { EffortPair } from '../src/components/EffortPair';

function levels(): string[] {
  return qa(document.body, '.tt-effort__level').map(textOf);
}
function mountEffort(requested: any, effective: any): any {
  return render(h(EffortPair, { requested, effective }));
}

describe('D05 思考档位拆值', () => {
  it("'high,xhigh' 对 'high'：拆成两个值、differs、带「与要求不同」", () => {
    const r = mountEffort('high', 'high,xhigh');
    expect(qa(r.container, '.tt-effort').map((e) => e.getAttribute('data-state'))).toEqual(['differs']);
    expect(levels()).toEqual(['high', 'high', 'xhigh']);
    expect(textOf(r.container)).toContain('与要求不同');
    expect(textOf(r.container)).toContain('生效 high、xhigh');
  });
  it("'high' 对 'high'：same，不带标签；每段去首尾空白", () => {
    const r = mountEffort('high', 'high');
    expect(qa(r.container, '.tt-effort').map((e) => e.getAttribute('data-state'))).toEqual(['same']);
    expect(levels()).toEqual(['high', 'high']);
    expect(textOf(r.container)).not.toContain('与要求不同');
    cleanup();
    const spaced = mountEffort('high', ' high , xhigh ');
    expect(levels()).toEqual(['high', 'high', 'xhigh']);
  });
  it("''、' , '、缺失都是未知", () => {
    for (const effective of ['', ' , ', undefined, null]) {
      cleanup();
      const r = mountEffort('high', effective);
      expect(qa(r.container, '.tt-effort').map((e) => e.getAttribute('data-state'))).toEqual(['unknown']);
      expect(levels()).toEqual(['high']);
      expect(textOf(r.container)).toContain('生效 未知');
    }
  });
  it("'high,high' 不去重；数组照旧不拆；没有要求仍是「—」", () => {
    cleanup();
    const twice = mountEffort('high', 'high,high');
    expect(levels()).toEqual(['high', 'high', 'high']);
    expect(textOf(twice.container)).toContain('high、high');
    cleanup();
    const arr = mountEffort('high', ['high,low', 'max']);
    expect(levels()).toEqual(['high', 'high,low', 'max']);
    expect(qa(arr.container, '.tt-effort').map((e) => e.getAttribute('data-state'))).toEqual(['differs']);
    cleanup();
    const none = mountEffort(undefined, 'high,xhigh');
    expect(qa(none.container, '.tt-effort').map((e) => e.getAttribute('data-state'))).toEqual(['none']);
    expect(textOf(none.container)).toBe('—');
  });
});
"""

PROBE_ACTIONS = r"""
// 假宿主：会记账的 openExternal 与 reveal
function fakeHost(over: any = {}): any {
  WIN.themisHost = Object.assign({
    openExternal: vi.fn(async () => ({ ok: true })),
    reveal: vi.fn(async () => ({ ok: true })),
  }, over);
  return WIN.themisHost;
}
const DIR_LABEL = '在资源管理器中显示 attempt 目录';
const PATHS = ['summary.md', 'checks/01/V01.log', 'notes/没有.txt'];
const FILES: Record<string, any> = {
  'summary.md': pageOf('summary.md', '摘要正文\n第二行'),
  'checks/01/V01.log': pageOf('checks/01/V01.log', '日志正文'),
};
// 查看器里的复制钮（TextViewer 的 aria-label 逐字「复制已显示的文字」）
function copyButtons(): any[] {
  return qa(panel(), 'button').filter((b) => b.getAttribute('aria-label') === '复制已显示的文字');
}
// 面板里文字含 needle 的 .tasks-tab__note
function notesWith(needle: string): string[] {
  return qa(panel(), '.tasks-tab__note').map(textOf).filter((t) => t.includes(needle));
}
function copyNotes(): string[] {
  return qa(panel(), '.tt-copy-note').map(textOf);
}
// 点查看器的复制钮，返回交给剪贴板的文字（written 只在这次调用里有效）
async function copyShown(clip: any): Promise<string> {
  const written: string[] = [];
  const writeText = clip && typeof clip === 'object' ? clip.writeText : undefined;
  const spy = vi.fn(async (t: string) => {
    written.push(t);
    if (writeText) await writeText(t);
  });
  await withClip(clip === undefined ? undefined : { writeText: spy }, async () => {
    fireEvent.click(copyButtons()[0]);
    await settle();
  });
  return written[written.length - 1];
}
function filesTable(): any {
  return tableByLabel(panel(), '证据文件');
}
function revealButtons(): any[] {
  return qa(panel(), 'button').filter((b) => (b.getAttribute('aria-label') || '').indexOf('在资源管理器中显示') === 0);
}
function revealNotes(): string[] {
  return qa(panel(), '.tasks-tab__note').map(textOf).filter((t) => t.indexOf('没能在资源管理器中显示') === 0);
}
function labelOf(el: any): string {
  return (el && el.getAttribute('aria-label')) || '';
}

describe('D02 复制接通', () => {
  it('全部文件页签：三种剪贴板情形各显示对应文案；换文件清掉上一次的结果；读失败时没有结果行', async () => {
    delete WIN.themisHost;
    await mountWith('files', PATHS, FILES);
    fireEvent.click(fileRow(filesTable(), 'summary.md'));
    await settle();
    expect(copyButtons().length, '查看器里应有一个复制钮').toBe(1);
    expect(await copyShown({ writeText: async () => undefined })).toBe('摘要正文\n第二行');
    expect(copyNotes()).toEqual(['已复制']);
    fireEvent.click(fileRow(filesTable(), 'checks/01/V01.log'));
    await settle();
    expect(copyNotes().length, '换文件后不应留着上一次的复制结果').toBe(0);
    // 没有剪贴板接口时 copyText 一次也不写（没有「已显示的文字」可读），只验结果文案
    await copyShown(undefined);
    expect(copyNotes()).toEqual(['这个环境没有剪贴板接口']);
    await copyShown({ writeText: () => Promise.reject(new Error('没有权限')) });
    expect(copyNotes()).toEqual(['复制失败']);
    fireEvent.click(fileRow(filesTable(), 'notes/没有.txt'));
    await settle();
    expect(copyButtons().length, '读失败时不渲染查看器').toBe(0);
    expect(copyNotes().length, '读失败时不显示复制结果行').toBe(0);
  });
  it('合同、结论的复审记录、检查日志、范围里不是 JSON 的文件：复制钮都交出已显示的文字', async () => {
    delete WIN.themisHost;
    const ok = { writeText: async () => undefined };
    await mountWith('contract', ['plan.md'], { 'plan.md': pageOf('plan.md', '合同正文\n第二行') });
    expect(await copyShown(ok)).toBe('合同正文\n第二行');
    expect(copyNotes()).toEqual(['已复制']);
    await mountWith('verdict', ['verdicts/02.json', 'verdicts/02.md'], {
      'verdicts/02.json': pageOf('verdicts/02.json', VERDICT), 'verdicts/02.md': pageOf('verdicts/02.md', '复审记录正文') });
    fireEvent.click(qa(panel(), 'button').filter((b) => labelOf(b) === '展开复审记录')[0]);
    await settle();
    expect(await copyShown(ok)).toBe('复审记录正文');
    await mountWith('checks', ['checks/01/checks.json', 'checks/01/V01.log'], {
      'checks/01/checks.json': pageOf('checks/01/checks.json', checksOf({})), 'checks/01/V01.log': pageOf('checks/01/V01.log', '检查日志一行') });
    fireEvent.click(checkRow(tableByLabel(panel(), '逐条检查'), 'V01'));
    await settle();
    expect(await copyShown(ok)).toBe('检查日志一行');
    await mountWith('scope', ['scope.json'], { 'scope.json': pageOf('scope.json', '{ 不是 JSON') });
    expect(await copyShown(ok)).toBe('{ 不是 JSON');
  });
  it('摘要看全文与事件页签：复制的是已显示的文字，事件过滤之后只复制匹配的行', async () => {
    delete WIN.themisHost;
    await mountWith('summary', ['summary.md'], { 'summary.md': pageOf('summary.md', '摘要正文') },
      { summary: { text: '摘要正文', bytes: 40, truncated: true } });
    fireEvent.click(qa(panel(), 'button').filter((b) => textOf(b) === '查看全文')[0]);
    await settle();
    expect(copyButtons().length, '摘要看全文后应有查看器').toBe(1);
    expect(await copyShown({ writeText: async () => undefined })).toBe('摘要正文');
    await mountWith('events', ['events.jsonl'], {
      'events.jsonl': linesOf('events.jsonl', [{ n: 1, text: 'alpha 一' }, { n: 2, text: 'beta 二' }, { n: 3, text: 'alpha 三' }]),
    });
    const box = qa(panel(), 'input').filter((i) => i.getAttribute('aria-label') === '过滤事件')[0];
    expect(box, '事件页签应有过滤框').toBeTruthy();
    fireEvent.change(box, { target: { value: 'alpha' } });
    await settle();
    expect(await copyShown({ writeText: async () => undefined })).toBe('alpha 一\nalpha 三');
  });
});

describe('D03 摘要里的外部链接', () => {
  const LINK = 'https://example.com/a?b=1';
  function summaryLink(): any {
    return qa(panel(), '.tt-md__link')[0] || null;
  }
  async function mountSummary(): Promise<any> {
    await mountWith('summary', ['summary.md'], { 'summary.md': pageOf('summary.md', '摘要正文') },
      { summary: { text: '[甲](' + LINK + ')', bytes: 30, truncated: false } });
    return summaryLink();
  }
  it('没有宿主：那一行逐字不变，不设 role="status"', async () => {
    delete WIN.themisHost;
    const link = await mountSummary();
    expect(link, '摘要里应有链接按钮').toBeTruthy();
    expect(linkNotes(), '点之前没有说明行').toEqual([]);
    fireEvent.click(link);
    await settle();
    expect(linkNotes()).toEqual(['打开外部链接在第二阶段接入：' + LINK]);
    expect(qa(panel(), '.tasks-tab__note').filter((el) => textOf(el).indexOf('打开外部链接') === 0)[0].getAttribute('role')).toBe(null);
  });
  function linkNotes(): string[] {
    return qa(panel(), '.tasks-tab__note').map(textOf).filter((t) => t.indexOf('外部链接') >= 0);
  }
  it('有宿主：点一次调一次，只转交网址；ok 与 cancelled 不写字；其余失败各写一行', async () => {
    const host = fakeHost();
    const link = await mountSummary();
    expect(host.openExternal.mock.calls.length, '渲染期不调宿主').toBe(0);
    expect(linkNotes(), '有宿主时没有「第二阶段接入」那一行').toEqual([]);
    host.openExternal.mockResolvedValue({ ok: true });
    fireEvent.click(link);
    await settle();
    expect(host.openExternal.mock.calls).toEqual([[LINK]]);
    expect(linkNotes()).toEqual([]);
    host.openExternal.mockResolvedValue({ ok: false, reason: 'cancelled' });
    fireEvent.click(link);
    await settle();
    expect(linkNotes()).toEqual([]);
    for (const reason of ['bad-url', 'open-failed', 'internal', 'forbidden', 'unavailable']) {
      host.openExternal.mockResolvedValue({ ok: false, reason });
      fireEvent.click(link);
      await settle();
      expect(linkNotes(), reason).toEqual(['没能打开外部链接：' + LINK + '（' + reason + '）']);
      expect(qa(panel(), '[role="status"], [role="alert"]').filter((el) => textOf(el).indexOf('外部链接') >= 0).length).toBe(0);
    }
    // 新的点击先清掉上一行
    host.openExternal.mockResolvedValue({ ok: false, reason: 'cancelled' });
    fireEvent.click(link);
    await settle();
    expect(linkNotes()).toEqual([]);
  });
});

describe('D04 全部文件页签', () => {
  it('表头只剩两列、表里没有可聚焦元素、caption 照旧；点开前只有一个禁用的按钮在表格上方', async () => {
    delete WIN.themisHost;
    await mountWith('files', PATHS, FILES, { skipped_links: 3 });
    const table = filesTable();
    expect(table, '应有证据文件表').toBeTruthy();
    expect(headersOf(table)).toEqual(['路径', '大小']);
    // 只查单元格里面：行（tr）上的 roving tabindex 是 Table.tsx 的既有行为（键盘按行打开），照旧保留
    expect(qa(table, 'tbody td button, tbody td a, tbody td input, tbody td select, tbody td textarea, tbody td [tabindex]').length,
      '表格单元格里不放可聚焦元素').toBe(0);
    expect(rowsOf(table).map((cells) => textOf(cells[0]))).toEqual(PATHS);
    expect(notesWith('跳过的链接')).toEqual(['点一行按段打开 · 来自 logs show · 跳过的链接 3 个']);
    const before = revealButtons();
    expect(before.length, '点开前应只有一个「在资源管理器中显示」').toBe(1);
    expect(before[0].disabled, '没有宿主时禁用').toBe(true);
    expect(textOf(before[0])).toBe('在资源管理器中显示');
    expect(labelOf(before[0])).toBe(DIR_LABEL);
    // 禁用态：按钮的父元素是 Tooltip 的包裹 span（悬停提示靠它），包裹 span 在 .tasks-tab__file-row 里
    expect(before[0].parentElement.className, '禁用态由 Tooltip 包住').toContain('tt-tooltip-wrap');
    expect(before[0].parentElement.parentElement.className, '按钮行复用 .tasks-tab__file-row').toContain('tasks-tab__file-row');
    expect(orderIn(table)).toBeGreaterThan(orderIn(before[0]));
    fireEvent.click(fileRow(table, 'summary.md'));
    await settle();
    expect(copyButtons().length, '点开后应有查看器').toBe(1);
    const opened = revealButtons();
    expect(opened.length, '点开后应有表上方与查看器上方两个').toBe(2);
    opened.forEach((b) => expect(b.disabled, '没有宿主时两个都禁用').toBe(true));
    expect(opened.map(labelOf)).toEqual([DIR_LABEL, '在资源管理器中显示 summary.md']);
    expect(orderIn(opened[0])).toBeLessThan(orderIn(table));
    expect(orderIn(opened[1])).toBeGreaterThan(orderIn(table));
    expect(orderIn(opened[1])).toBeLessThan(orderIn(copyButtons()[0]));
  });
  it('有宿主：实参逐字、点一次调一次；ok 不写字；bad-path 写一行；换文件清掉上一条', async () => {
    const host = fakeHost();
    await mountWith('files', PATHS, FILES);
    const top = revealButtons();
    expect(top.length, '点开前只有表上方一个').toBe(1);
    expect(top[0].disabled).toBe(false);
    expect(textOf(top[0])).toBe('在资源管理器中显示');
    expect(top[0].parentElement.className, '表上方的按钮行复用 .tasks-tab__file-row').toContain('tasks-tab__file-row');
    fireEvent.click(top[0]);
    await settle();
    expect(host.reveal.mock.calls).toEqual([[RUN]]);
    expect(revealNotes(), 'ok 不写任何东西').toEqual([]);
    fireEvent.click(fileRow(filesTable(), 'checks/01/V01.log'));
    await settle();
    const fileBtn = revealButtons().filter((b) => labelOf(b) === '在资源管理器中显示 checks/01/V01.log')[0];
    expect(fileBtn, '点开后查看器上方应有按钮').toBeTruthy();
    expect(fileBtn.disabled).toBe(false);
    expect(fileBtn.parentElement.className, '查看器上方的按钮行复用 .tasks-tab__file-row').toContain('tasks-tab__file-row');
    fireEvent.click(fileBtn);
    await settle();
    expect(host.reveal.mock.calls.length).toBe(2);
    expect(host.reveal.mock.calls[1]).toEqual([RUN + '/checks/01/V01.log']);
    expect(revealNotes()).toEqual([]);
    host.reveal.mockResolvedValue({ ok: false, reason: 'bad-path' });
    fireEvent.click(fileBtn);
    await settle();
    expect(revealNotes()).toEqual(['没能在资源管理器中显示 checks/01/V01.log：bad-path']);
    // 换文件自动清掉上一条失败行；读失败时查看器上方的按钮仍在
    fireEvent.click(fileRow(filesTable(), 'notes/没有.txt'));
    await settle();
    expect(revealNotes()).toEqual([]);
    const kept = revealButtons().filter((b) => labelOf(b) === '在资源管理器中显示 notes/没有.txt');
    expect(kept.length, '读失败时查看器上方的按钮仍在').toBe(1);
    fireEvent.click(kept[0]);
    await settle();
    expect(host.reveal.mock.calls[3]).toEqual([RUN + '/notes/没有.txt']);
    expect(revealNotes()).toEqual(['没能在资源管理器中显示 notes/没有.txt：bad-path']);
    expect(copyNotes().length).toBe(0);
  });
  it('整个 attempt 读不到：两个按钮都不出现', async () => {
    delete WIN.themisHost;
    set('getAttempt', bad(['logs', 'show', T + '/' + A], 1, ['读不到 attempt']));
    set('getStatus', env([statusRow()], ['status']));
    await mountApp('#/tasks/' + T + '/' + A + '?tab=files&mock=data');
    expect(revealButtons().length, '整个 attempt 读不到时不出现「在资源管理器中显示」').toBe(0);
    // panel() 自己就是那个 tabpanel（qa 是后代查询，不含自己），在 document 上数
    expect(qa(document, '[role="tabpanel"]').length, '页签面板照常渲染，里面只有出错块').toBe(1);
  });
});
"""

PROBE_SPECS = {
    "host": (PRELUDE + PROBE_HOST, [HOST_OPEN_REL]),
    "effort": (PRELUDE + PROBE_EFFORT, [f"{COMPONENTS_REL}/EffortPair.tsx"]),
    "actions": (PRELUDE + API_MOCK + EVIDENCE + PROBE_ACTIONS,
                [f"{SRC_REL}/App.tsx"] + [f"{TASKS_REL}/{n}" for n in (
                    "AttemptDetailView.tsx", "tab-Summary.tsx", "tab-Files.tsx", "tab-Events.tsx", "tab-Checks.tsx",
                    "tab-Contract.tsx", "tab-Verdict.tsx", "tab-Scope.tsx", "common-EvidenceReader.tsx")]),
}
PROBE_ORDER = tuple(PROBE_SPECS)
# 合同检查项 G01 的 timeout 是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "probe": 110}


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
    """会话级：候选里没有本片的新文件（基线）时直接返回，不调 npm；候选写出 hostOpen.ts 后才装依赖、跑三份探针。"""
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = f"{WEB_REL}/package.json 不存在，未调用 npm"
        return pipe
    if not (REPO_ROOT / HOST_OPEN_REL).is_file():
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
            name = f"probe-t077-{uid}-{key}.test.ts"
            result_name = f"result-t077-{uid}-{key}.json"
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

def test_s1_new_files_in_place():
    """合同 Scope：新增的宿主读取点与两份执行端测试都在。"""
    need_file(HOST_OPEN_REL)
    for rel in NEW_TESTS:
        need_file(rel)


def test_s2_host_open_module_shape():
    """B1：hostOpen.ts 导出四个函数与 HostOpenResult；不读 window.themisShell、不写 declare global、不 import api 与组件。"""
    text = strip_ts_comments(_read(need_file(HOST_OPEN_REL)))
    problems = []
    for token in ("export type HostOpenResult", "export function hostHasOpenExternal", "export function hostOpenExternal",
                  "export function hostHasReveal", "export function hostReveal"):
        if token not in text:
            problems.append(f"缺 {token}")
    for label, regex in (("读 window.themisShell", SHELL_READ), ("declare global", re.compile(r"declare\s+global")),
                         ("引 api", re.compile(r"import\s+(type\s+)?[^;]*from\s+['\"][^'\"]*\bapi['\"]")),
                         ("引组件", re.compile(r"import\s+[^;]*from\s+['\"][^'\"]*components"))):
        hit = regex.search(text)
        if hit:
            problems.append(f"{label}「{hit.group(0)}」")
    fail_if(problems, "hostOpen.ts 的形状")


def test_s3_copy_wired_in_all_viewers():
    """B2：src/pages/tasks/ 下不再有空 onCopy；七份组件都引 copyText、CopyNote，写法与 tab-Report 相同，并渲染 CopyNote。"""
    problems = []
    for rel in COPY_SITES:
        text = _read(need_file(rel))
        if EMPTY_ONCOPY.search(text):
            problems.append(f"{rel}：还有空的 onCopy")
        for token, found in zip(("copyText 的引入", "CopyNote 的引入", "onCopy 的写法", "渲染 CopyNote"),
                                _importing(text, "../../components", ["copyText"])
                                + _importing(text, "../../components/CopyNote", ["CopyNote"])
                                + [bool(WIRED_ONCOPY.search(text)), "<CopyNote result=" in text]):
            if not found:
                problems.append(f"{rel}：缺 {token}")
    for path in sorted((REPO_ROOT / TASKS_REL).iterdir()):
        if path.suffix in (".ts", ".tsx") and EMPTY_ONCOPY.search(_read(path)):
            problems.append(f"{path.name}：还有空的 onCopy")
    fail_if(problems, "八处复制接线")


def test_s4_files_tab_static_shape():
    """B4、D07：tab-Files.tsx 去掉「操作」列；两个按钮的 aria-label、按钮行与失败行的类名、失败文案都在源码里。"""
    text = _read(need_file(f"{TASKS_REL}/tab-Files.tsx"))
    problems = []
    if OLD_ACTION_COLUMN.search(text):
        problems.append("还有「操作」列表头")
    for token in ("在资源管理器中显示 attempt 目录", "在资源管理器中显示 ${", "tasks-tab__file-row", "tasks-tab__note",
                  "没能在资源管理器中显示"):
        if token not in text:
            problems.append(f"缺 {token}")
    fail_if(problems, "tab-Files.tsx 的静态形状")


def test_s5_summary_link_static_shape():
    """B3：tab-Summary.tsx 保留没有宿主时那一行的文字，新写「没能打开外部链接：」一行，点链接时才调宿主。"""
    text = _read(need_file(f"{TASKS_REL}/tab-Summary.tsx"))
    problems = []
    for token in ("打开外部链接在第二阶段接入：", "没能打开外部链接：", "hostOpenExternal("):
        if token not in text:
            problems.append(f"缺 {token}")
    fail_if(problems, "tab-Summary.tsx 的静态形状")


def test_s6_effort_pair_splits_comma():
    """B5：EffortPair 的 effectiveList 对字符串按英文逗号拆（split(',')、去首尾空白、去空项）；数组照旧。"""
    text = _read(need_file(f"{COMPONENTS_REL}/EffortPair.tsx"))
    body = strip_ts_comments(text)
    problems = []
    for token in ("split(',')", ".trim()", "typeof effective === 'string'"):
        if token not in body:
            problems.append(f"缺 {token}")
    fail_if(problems, "EffortPair 的拆值")


def test_s7_compat_assertions_rewritten():
    """D06：合同「兼容性」点名的旧断言逐处照写死的改法改过（含这几项；旧写法不在）。"""
    t011 = _read(need_file(T011_REL))
    tabs = _read(need_file(TABS_TEST_REL))
    app = _read(need_file(APP_TEST_REL))
    effort = _read(need_file(EFFORT_TEST_REL))
    problems = []
    for token in T011_NEW:
        if token not in t011:
            problems.append(f"t011 缺 {token}")
    for token in T011_OLD:
        if token in t011:
            problems.append(f"t011 还有旧写法 {token}")
    for token in TABS_NEW:
        if token not in tabs:
            problems.append(f"tasks-tabs 缺 {token}")
    for token in TABS_OLD:
        if token in tabs:
            problems.append(f"tasks-tabs 还有旧写法 {token}")
    for token in APP_NEW:
        if token not in app:
            problems.append(f"tasks-app 缺 {token}")
    for token in APP_OLD:
        if token in app:
            problems.append(f"tasks-app 还有旧写法 {token}")
    for token in EFFORT_NEW:
        if token not in effort:
            problems.append(f"evidence-effort 缺 {token}")
    fail_if(problems, "旧断言的改写")


# ---------------------------------------------------------------------------
# 流水线断言（D 系列；全量 pytest 默认跳过，点名运行本文件才跑）
# ---------------------------------------------------------------------------

def test_d01_probe_host_open(pipeline):
    """D01：能力判断不调用宿主；unavailable、internal、原样三类；只转交一个实参；永不 reject。"""
    assert_probe_group(pipeline, "host", "D01 宿主读取点")


def test_d02_probe_copy(pipeline):
    """D02：八处查看器的复制钮交出已显示的文字；三种剪贴板情形；换文件清掉；读失败不显示结果行；事件过滤。"""
    assert_probe_group(pipeline, "actions", "D02 复制接通")


def test_d03_probe_links(pipeline):
    """D03：没有宿主那一行逐字不变；有宿主点一次调一次；ok 与 cancelled 不写字；其余各写一行含网址与原因码。"""
    assert_probe_group(pipeline, "actions", "D03 摘要里的外部链接")


def test_d04_probe_files_tab(pipeline):
    """D04：两列、表里没有按钮；表上方与查看器上方各一个按钮与 aria-label；reveal 的实参；失败写一行；没有宿主禁用。"""
    assert_probe_group(pipeline, "actions", "D04 全部文件页签")


def test_d05_probe_effort_pair(pipeline):
    """D05：'high,xhigh' 拆成两个值并带「与要求不同」；不去重；数组照旧；''、' , '、缺失是「未知」。"""
    assert_probe_group(pipeline, "effort", "D05 思考档位拆值")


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
    """自检：三份探针的分组都被 Python 用例点名、都有用例；没有 skip、only、todo；括号配对；不含网络词与注入词；node --check 查语法；
    静态记号的正则拿合同逐字的写法自检一遍。"""
    here = Path(__file__).read_text(encoding="utf-8")
    named = re.findall(r'assert_probe_group\(pipeline, "(\w+)", "([^"]+)"\)', here)
    for key, (source, _files) in PROBE_SPECS.items():
        groups = probe_groups(source)
        assert sorted(name for k, name in named if k == key) == sorted(groups), f"探针 {key} 点名的分组与探针里的分组不符"
        for group, count in groups.items():
            assert count >= 1, f"分组「{group}」没有用例"
        assert source.count("describe('") == len(groups), "describe 的个数与分组数不符"
        assert not re.search(r"\.(skip|only|todo)\b|\bxit\(|\bxdescribe\(", source), "探针里不许 skip、only、todo"
        for word in NET_WORDS + SINK_WORDS:
            assert word not in source, f"探针 {key} 自己不该含禁用词 {word}"
        assert not js_bracket_problems(source), f"探针 {key} 括号配对有问题：{js_bracket_problems(source)[:3]}"
        node = shutil.which("node")
        if node and node_strips_types(node, tmp_path):
            path = tmp_path / f"probe-{key}.mts"
            path.write_text(source, encoding="utf-8", newline="\n")
            proc = subprocess.run([node, "--check", str(path)], capture_output=True, timeout=60)
            assert proc.returncode == 0, f"探针 {key} 语法有误：\n{proc.stderr.decode('utf-8', 'replace')[-1500:]}"
    # 静态记号：合同逐字的写法匹配得上，旧写法不匹配
    assert WIRED_ONCOPY.search("onCopy={(text) => {\n  void copyText(text).then(setCopy);\n}}"), "WIRED_ONCOPY 对不上合同写法"
    assert not WIRED_ONCOPY.search("onCopy={() => undefined}")
    assert EMPTY_ONCOPY.search("onCopy={() => undefined}") and EMPTY_ONCOPY.search("onCopy={ () => undefined }")
    assert SHELL_READ.search("window.themisShell") and not SHELL_READ.search("window.themisHost?.reveal")
    assert OLD_ACTION_COLUMN.search("{ key: 'action', header: '操作' }")
    assert WIRED_ONCOPY.search(_read(REPO_ROOT / "desktop/web/src/pages/tasks/tab-Report.tsx")), "范本 tab-Report.tsx 的写法应匹配得上"


def test_gate_selfcheck_compat_tokens():
    """自检 S7、S3 用的旧记号，基线与照合同改完的候选上都要过；两态同一个判据——本片的新源码文件在不在（与 pipeline 夹具相同）。
    基线（hostOpen.ts 还不存在）：旧写法都在、tab-Summary 里还有空 onCopy——S7、S3 在基线上红在这些断言上；
    候选（hostOpen.ts 已在）：同一批旧写法都不在、tab-Summary 里没有空 onCopy——与 S7、S3 对候选的要求是同一件事。"""
    texts = {rel: _read(REPO_ROOT / rel) for rel in (T011_REL, TABS_TEST_REL, APP_TEST_REL)}
    summary = _read(REPO_ROOT / f"{TASKS_REL}/tab-Summary.tsx")
    # tab-Report.tsx 是写法的范本，不在本片的改动范围里：两种状态下都该匹配得上
    assert WIRED_ONCOPY.search(_read(REPO_ROOT / f"{TASKS_REL}/tab-Report.tsx")), "范本 tab-Report.tsx 的写法应匹配得上"
    rewritten = (REPO_ROOT / HOST_OPEN_REL).is_file()
    problems = []
    for rel, tokens in ((T011_REL, T011_OLD), (TABS_TEST_REL, TABS_OLD), (APP_TEST_REL, APP_OLD)):
        for token in tokens:
            if rewritten and token in texts[rel]:
                problems.append(f"{rel} 还有旧写法 {token}")
            if not rewritten and token not in texts[rel]:
                problems.append(f"{rel} 缺旧写法 {token}")
    if bool(EMPTY_ONCOPY.search(summary)) == rewritten:
        problems.append("tab-Summary.tsx " + ("还有空的 onCopy" if rewritten else "里找不到空 onCopy"))
    fail_if(problems, "兼容性记号的自检")
# __T077_END__
