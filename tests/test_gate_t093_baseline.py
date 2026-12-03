# -*- coding: utf-8 -*-
"""T093 战前门禁：日志检索的命中可以点开并跳到那一行（路线图 A6 的后一半，接 T092）

（合同 t093-desktop-log-search-jump.v1，基线 d778257f——``tasks-route.ts`` 没有 file / line 两个参数、
``TextViewer`` 没有 ``targetLine``、``tab-Files`` 不读地址、检索结果里的 path:line 还是 ``span``。）

被测对象（合同「Behavior contract」，类名、属性与写法照合同逐字）：

- 地址 ``desktop/web/src/pages/tasks/tasks-route.ts``：``fileLineOfQuery(query)``（file 非空才认；line 只认十进制正整数，
  其余当没有；读取走 decodeSafe）与 ``fileLinePath(task, attempt, file, line)``（产出
  ``/tasks/<enc task>/<enc attempt>?tab=files&file=<enc file>&line=<n>``）；``crossViewPath`` 只在当前地址确有 file / line 时
  追加 ``file=&line=`` 清掉它们；不带新参数时 listPath / detailPath / crossViewPath 一字不变。
- 查看器 ``desktop/web/src/components/TextViewer.tsx`` 与 ``TextViewer.css``：可选 ``targetLine?: number``；n 等于它的那一行加
  类名 ``tt-viewer__row--target`` 与 ``aria-current="true"``；不传时 DOM 里没有这两样；滚动只用 scrollTop +
  getBoundingClientRect，禁用 scrollIntoView；CSS 的高亮规则用令牌 ``--tt-surface-selected``。
- 页签 ``desktop/web/src/pages/tasks/tab-Files.tsx``：挂载时从地址读 file / line 并打开该文件；只有打开的文件等于地址里的 file
  时才把 line 交给 TextViewer；目标行没读到且 hasMore 时自动续读，读到、读完或这次续读没有多出页就停；读不到照 FileReadNote。
- 结果区 ``desktop/web/src/pages/readonly2/logs-SearchResults.tsx``：每条命中的 path:line 是 ``<a class="r2-item__loc">``，
  可见文字恰为 path:line，不带 tabindex、不带 role；href 是「#」加 fileLinePath 的产出，当前地址带 mock 时再接 ``&mock=``；
  无修饰键左键先 preventDefault 再 navigate。
- 执行端的包内测试（合同第六、七步）与旧门禁 t010 的三处改写（gate_compat）。

基线上这些记号都不在，所以失败落在「记号不在」「流水线没跑」这类断言上，不是收集失败：模块级只导入标准库，仓库文件的读取与
探针的运行都发生在用例函数里。

结构：

- 静态断言（``test_s*``，不用流水线）：地址函数（S01）；查看器的属性、类名、滚动写法与样式接线（S02）；页签读地址（S03）；
  结果区的链接（S04）；包内测试与 gate_compat（S05）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：三份 Vitest 探针落在 ``desktop/web/gate-probe/`` 下跑
  （地址探针只调纯函数；查看器与页签探针直接渲染组件，页签的读取函数经 vi.mock 注入；应用级探针挂整个 App，
  读取函数经 t010 同一套 vi.mock 注入）。依赖不在才跑 ``npm ci``；候选里没有本片的标记时不调 npm、不起 vitest。

门禁端按最合理读法定下的地方（交付信「下游须知」里列出，终审可改）：见 ``ASSUMPTIONS``。
"""

import hashlib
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
WEB = REPO_ROOT / "desktop" / "web"

ROUTE_REL = "desktop/web/src/pages/tasks/tasks-route.ts"
TAB_FILES_REL = "desktop/web/src/pages/tasks/tab-Files.tsx"
VIEWER_REL = "desktop/web/src/components/TextViewer.tsx"
VIEWER_CSS_REL = "desktop/web/src/components/TextViewer.css"
RESULTS_REL = "desktop/web/src/pages/readonly2/logs-SearchResults.tsx"
JUMP_TEST_REL = "desktop/web/tests/logs-search-jump.test.tsx"
LOGS_TEST_REL = "desktop/web/tests/readonly2-logs.test.tsx"
T010_REL = "tests/test_gate_t010_baseline.py"

# 合同：类名与令牌（逐字）
ROW_TARGET = "tt-viewer__row--target"
LOC_CLASS = "r2-item__loc"
ARIA_CURRENT = "aria-current"
SURFACE_SELECTED = "--tt-surface-selected"
# 合同：路径函数产出的三段（逐字）
TAB_FILES_Q = "tab=files"
FILE_Q = "file="
LINE_Q = "line="

ASSUMPTIONS = (
    "fileLineOfQuery 的返回形状合同没钉：探针只认「没有 file 时返回 null / undefined，有时返回带 file 与 line 两个键的对象」，"
    "line 不合格时是 null / undefined；file 非空但 line 缺省与 file 为空两种情形由返回值区分",
    "「不带新参数时 listPath / detailPath / crossViewPath 一字不变」在基线取值上判：地址里没有 group、tab、file、line 时三个函数返回"
    "传入的路径本身，detailPath 带 ?tab=summary",
    "「crossViewPath 追加 file=&line= 清掉它们」按查询参数判（file 与 line 两个键都在且值为空），不钉参数次序",
    "页签探针经 vi.mock('../src/pages/tasks/tasks-data') 注入 readAttemptFile（合同 Repository facts 点名的读取函数）；"
    "应用级探针沿用 t010 的 vi.mock('../src/api') 覆盖 readFile",
    "「不加新文案」按同一条数据下带越界 line 与不带 line 两次渲染的文字完全相同判",
    "「不带 file/line 时行为与现状一字不变」按「没有对具体文件（路径非空）的读取」判：现状是页签挂载时对空路径读一次，照合同做的实现照旧有这一次",
    "滚动距离不断言（jsdom 不做布局）；源码只查 scrollTop 与 getBoundingClientRect 在、scrollIntoView 不在（剥掉注释后查）",
    "流水线不跑整套测试（合同 V01、V02 由执行端跑并记录）：只跑本门禁的三份探针；G01 的 600 秒里预算压在 570 秒以内",
)

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def read_rel(rel):
    return _read(REPO_ROOT / rel)


def need_file(rel):
    """断言仓库里的文件存在，返回去掉 CRLF 的文本。基线上新文件到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return _read(path)


def tail_text(text, max_chars=3500, max_lines=45):
    text = _ANSI.sub("", text)
    lines = text.splitlines()[-max_lines:]
    joined = "\n".join(lines)
    return joined[-max_chars:]


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


#: TS 注释剥离（与 t005–t092 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)
_CSS_COMMENT = re.compile(r"/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def strip_css_comments(text):
    return _CSS_COMMENT.sub("", text)


def _no_skip_marks(text):
    problems = []
    for bad in (r"\.skip\b", r"\.only\b", r"\.todo\b", r"\bxit\(", r"\bxtest\(", r"\bxdescribe\(", r"\.fails\b"):
        if re.search(bad, text):
            problems.append(f"出现 {bad}（不许 skip、only、todo）")
    return problems


def _js(value):
    """合同文案注入探针源码：JSON 字面量（非 ASCII 原样，单双引号都不冲突）。"""
    return json.dumps(value, ensure_ascii=False)


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F])")
COLOR_FUNC_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)[ \t]*\(", re.I)


def function_body(code, name):
    """顶层 ``export function name(…) { … }`` 的函数体（到行首的右花括号为止）；找不到给空串。"""
    m = re.search(r"export\s+function\s+" + re.escape(name) + r"\s*\([^)]*\)[^{]*\{(.*?)\n\}", code, re.S)
    return m.group(1) if m else ""


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_route_source():
    """S01 / D04（源码层）：tasks-route.ts 导出 fileLineOfQuery(query) 与四个参数的 fileLinePath；fileLinePath 的函数体里有
    tab=files、file=、line= 三段；crossViewPath 的函数体里只在当前地址确有 file / line 时追加空的 file= 与 line=。"""
    code = strip_ts_comments(need_file(ROUTE_REL))
    problems = []
    if re.search(r"export\s+function\s+fileLineOfQuery\s*\(", code) is None:
        problems.append("应导出 fileLineOfQuery(query)（file 非空才认；line 只认十进制正整数）")
    body = function_body(code, "fileLinePath")
    if body == "":
        problems.append("应导出 fileLinePath(task, attempt, file, line)（四个参数的顶层函数）")
    for token in (TAB_FILES_Q, FILE_Q, LINE_Q):
        if token not in body:
            problems.append(f"fileLinePath 的函数体里应有 {token}（产出 /tasks/<task>/<attempt>?tab=files&file=..&line=..）")
    cross = function_body(code, "crossViewPath")
    for token in (FILE_Q, LINE_Q):
        if token not in cross:
            problems.append(f"crossViewPath 只在当前地址确有 file / line 参数时追加空的 {token} 清掉它们：函数体里看不到")
    fail_if(problems, "tasks-route.ts（D04）")


def test_s02_viewer_source_and_css():
    """S02 / D02（源码层与样式）：TextViewer.tsx 的 props 加可选 targetLine?: number；类名 tt-viewer__row--target 与 aria-current 在；
    滚动只用 scrollTop 与 getBoundingClientRect（剥掉注释后没有 scrollIntoView）；TextViewer.css 被 TextViewer.tsx 引入，
    .tt-viewer__row--target 的规则用令牌 --tt-surface-selected、只用令牌。"""
    code = strip_ts_comments(need_file(VIEWER_REL))
    problems = []
    if re.search(r"targetLine\s*\?\s*:\s*number", code) is None:
        problems.append("TextViewerProps 应加可选的 targetLine?: number")
    for token in (ROW_TARGET, ARIA_CURRENT):
        if token not in code:
            problems.append(f"TextViewer.tsx 里看不到 {token}（目标行加类名与 aria-current）")
    if re.search(r"\bscrollIntoView\b", code):
        problems.append("TextViewer.tsx 不许用 scrollIntoView（t010、t011、t075 的禁用接口；合同写法钉死 scrollTop + getBoundingClientRect）")
    for token in ("scrollTop", "getBoundingClientRect("):
        if token not in code:
            problems.append(f"滚动应按 scrollTop 与 getBoundingClientRect 的差值做，TextViewer.tsx 里应有 {token}")
    if re.search(r"import\s*['\"]\./TextViewer\.css['\"]\s*;", code) is None:
        problems.append("TextViewer.css 应被 TextViewer.tsx 以 import './TextViewer.css' 引入")
    css = strip_css_comments(need_file(VIEWER_CSS_REL))
    m = re.search(r"\." + re.escape(ROW_TARGET) + r"\s*\{([^}]*)\}", css)
    if m is None:
        problems.append(f"TextViewer.css 应有 .{ROW_TARGET} {{ … }} 高亮规则")
    else:
        body = m.group(1)
        if SURFACE_SELECTED not in body:
            problems.append(f".{ROW_TARGET} 的规则应用令牌 {SURFACE_SELECTED}")
        if HEX_RE.search(body):
            problems.append(f".{ROW_TARGET} 的规则里出现井号十六进制（只用现有令牌）")
        if COLOR_FUNC_RE.search(body):
            problems.append(f".{ROW_TARGET} 的规则里出现颜色函数（只用现有令牌）")
    fail_if(problems, "TextViewer.tsx 与 TextViewer.css（D02）")


def test_s03_tab_files_source():
    """S03 / D01、D03（源码层）：tab-Files.tsx 从 './tasks-route' 引入 fileLineOfQuery 并调用（挂载时从地址读 file / line），
    查询串取自 parseHash 或 tasksViewFromHash；把 targetLine= 传给 TextViewer；不出现 scrollIntoView。"""
    code = strip_ts_comments(need_file(TAB_FILES_REL))
    problems = []
    if re.search(r"import\s*\{[^}]*\bfileLineOfQuery\b[^}]*\}\s*from\s*['\"]\./tasks-route['\"]", code) is None:
        problems.append("tab-Files.tsx 应从 './tasks-route' 引入 fileLineOfQuery")
    if not re.search(r"\bfileLineOfQuery\s*\(", code):
        problems.append("tab-Files.tsx 应调用 fileLineOfQuery(…)（挂载时从地址读 file / line）")
    if not re.search(r"\b(?:parseHash|tasksViewFromHash)\s*\(", code):
        problems.append("tab-Files.tsx 应经 parseHash / tasksViewFromHash 取当前地址的查询串")
    if not re.search(r"\btargetLine\s*=", code):
        problems.append("tab-Files.tsx 应把 targetLine= 传给 TextViewer（只有打开的文件等于地址里的 file 时才传）")
    if re.search(r"\bscrollIntoView\b", code):
        problems.append("tab-Files.tsx 不许用 scrollIntoView（t010、t011、t075 的禁用接口）")
    fail_if(problems, "tab-Files.tsx（D01、D03）")


def test_s04_results_source():
    """S04 / D01（源码层）：logs-SearchResults.tsx 里每条命中的 path:line 是 <a className="r2-item__loc">；href 经 fileLinePath；
    navigate 由结果区自己从 '../../shell/router' 引入 useAppNavigate（logs-SearchPanel.tsx 不改）；无修饰键左键先 preventDefault；
    链接不带 tabindex；logs-styles.css 仍被引入（链接样式接进应用）。"""
    code = strip_ts_comments(need_file(RESULTS_REL))
    problems = []
    if re.search(r"className\s*=\s*['\"]" + re.escape(LOC_CLASS) + "['\"]", code) is None:
        problems.append(f"每条命中的 path:line 应是 <a className=\"{LOC_CLASS}\">")
    if not re.search(r"\bfileLinePath\s*\(", code):
        problems.append("链接的 href 应经 fileLinePath(task, attempt, path, line) 产生")
    if re.search(r"import\s*\{[^}]*\buseAppNavigate\b[^}]*\}\s*from\s*['\"]\.\./\.\./shell/router['\"]", code) is None:
        problems.append("结果区应从 '../../shell/router' 引入 useAppNavigate（navigate 由结果区自己取）")
    if not re.search(r"\bpreventDefault\s*\(", code):
        problems.append("无修饰键左键应先 preventDefault 再 navigate")
    if re.search(r"\btabIndex\s*=", code):
        problems.append("命中链接不带 tabindex")
    if re.search(r"import\s*['\"]\./logs-styles\.css['\"]\s*;", code) is None:
        problems.append("logs-styles.css 仍应由 logs-SearchResults.tsx 引入")
    fail_if(problems, "logs-SearchResults.tsx（D01）")


def test_s05_package_tests_and_gate_compat():
    """S05 / D05：执行端的 logs-search-jump.test.tsx 在位、有用例、覆盖合同第六步的五块、不用 skip / only / todo；
    readonly2-logs.test.tsx 的既有用例「……；结果条目不可点」改为「结果条目可点」（合计 0 的断言不在了）；
    tests/test_gate_t010_baseline.py 按 gate_compat 改了四处、旧说法都不在（链接个数 0 → 4、PROBE_LOGS 的 it 标题、
    test_d02_d03_probe_logs 的文档串、过渡用例的链接白名单放行命中链接）。"""
    jump = strip_ts_comments(need_file(JUMP_TEST_REL))
    problems = []
    if re.search(r"^\s*it\(", jump, re.M) is None:
        problems.append(f"{JUMP_TEST_REL} 要有用例")
    for token in ("fileLinePath", "targetLine", "TabFiles", "SearchResults", "preventDefault"):
        if token not in jump:
            problems.append(f"logs-search-jump.test.tsx 里看不到「{token}」（合同第六步：地址编解码、TextViewer、tab-Files、SearchResults）")
    problems += _no_skip_marks(jump)
    logs_test = strip_ts_comments(read_rel(LOGS_TEST_REL))
    old_logs = "expect(panel().querySelectorAll('a, [role=\"button\"], [tabindex]').length).toBe(0);"
    if old_logs in logs_test:
        problems.append("readonly2-logs.test.tsx 既有用例的断言应由 a 与 [role=\"button\"]/[tabindex] 合计 0 改为 a=4、[role=\"button\"]/[tabindex]=0")
    if "结果条目可点" not in logs_test:
        problems.append("readonly2-logs.test.tsx 既有用例名应改为「……；结果条目可点」")
    t010 = read_rel(T010_REL)
    for want in (
        "expect(panel.querySelectorAll('a').length).toBe(4);",
        "结果条目可点：每条命中的 path:line 是一个链接",
        "path:line、条目可点、高亮",
        "a.closest('.r2-item') != null",
    ):
        if want not in t010:
            problems.append(f"tests/test_gate_t010_baseline.py 应照 gate_compat 改，看不到「{want}」")
    for old in (
        "expect(panel.querySelectorAll('a').length).toBe(0);",
        "结果条目不可点",
        "条目不可点",
    ):
        if old in t010:
            problems.append(f"tests/test_gate_t010_baseline.py 的旧说法还在：「{old}」")
    fail_if(problems, "包内测试与 gate_compat（D05）")


# ---------------------------------------------------------------------------
# Vitest 探针一（地址）：只调 tasks-route 的纯函数
# ---------------------------------------------------------------------------

VITEST_PROBE_ROUTE = r'''// T093 门禁探针一（地址）：fileLinePath 的产出、fileLineOfQuery 的解析、跨页路径函数一字不变。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as route from '../src/pages/tasks/tasks-route';

// fileLineOfQuery 的返回形状合同没钉：没有 file 时是 null / undefined，有时是带 file、line 的对象（line 不合格为 null / undefined）。
function parse(query: string): { file: string | null; line: number | null } {
  const r = (route as any).fileLineOfQuery(query);
  if (r == null) return { file: null, line: null };
  const file = r.file == null ? '' : String(r.file);
  return { file: file === '' ? null : file, line: typeof r.line === 'number' ? r.line : null };
}

const fileLinePath = () => (route as any).fileLinePath as (task: string, attempt: string, file: string, line: number) => string;

beforeEach(() => {
  window.location.hash = '';
});

afterEach(() => {
  window.location.hash = '';
});

describe('T093 地址：fileLinePath 与 fileLineOfQuery', () => {
  it('fileLinePath 产出 /tasks/<task>/<attempt>?tab=files&file=<enc file>&line=<n>（encodeURIComponent）', () => {
    expect(fileLinePath()('ta', 'attempt-001', 'a/x.md', 3)).toBe('/tasks/ta/attempt-001?tab=files&file=a%2Fx.md&line=3');
    const enc = (s: string) => encodeURIComponent(s);
    expect(fileLinePath()('my task', 'att+1', '目录/a+b c.md', 12))
      .toBe(`/tasks/${enc('my task')}/${enc('att+1')}?tab=files&file=${enc('目录/a+b c.md')}&line=12`);
  });

  it('fileLineOfQuery：file 与 line 都在时读回原值；读取走 decodeSafe（+ 是空格、%2B 是加号）', () => {
    expect(parse('tab=files&file=a%2Fx.md&line=3')).toEqual({ file: 'a/x.md', line: 3 });
    expect(parse('file=a+b.md&line=12')).toEqual({ file: 'a b.md', line: 12 });
    expect(parse('file=a%2Bb.md&line=12')).toEqual({ file: 'a+b.md', line: 12 });
    expect(parse('file=%E7%9B%AE%E5%BD%95%2Fa%20b%2Bc.md&line=7')).toEqual({ file: '目录/a b+c.md', line: 7 });
    // 参数次序无关、夹着别的参数也认
    expect(parse('mock=data&line=5&tab=files&file=notes.txt')).toEqual({ file: 'notes.txt', line: 5 });
  });

  it('往返：fileLinePath 写进地址后 tasksViewFromHash 的查询串经 fileLineOfQuery 读回逐字相同（空格、加号、斜杠、中文）', () => {
    const cases: Array<[string, string, string, number]> = [
      ['my task', 'attempt-001', 'a b.md', 1],
      ['ta', 'att+1', 'a+b.md', 2],
      ['ta', 'attempt-001', 'dir/sub/x.md', 30],
      ['任务 甲', 'attempt-002', '目录/文件+名 c.md', 12],
    ];
    for (const [task, attempt, file, line] of cases) {
      const path = fileLinePath()(task, attempt, file, line);
      window.location.hash = '#' + path;
      const view = route.tasksViewFromHash(window.location.hash);
      expect([view.kind, view.task, view.attempt, view.tab], file).toEqual(['detail', task, attempt, 'files']);
      expect(parse(view.query), file).toEqual({ file, line });
    }
  });

  it('file 缺省或为空 → 没有 file（地址只带 line 时忽略 line）', () => {
    expect(parse('')).toEqual({ file: null, line: null });
    expect(parse('tab=files')).toEqual({ file: null, line: null });
    expect(parse('tab=files&line=3')).toEqual({ file: null, line: null });
    expect(parse('tab=files&file=&line=3')).toEqual({ file: null, line: null });
  });

  it('line 缺省、不是十进制正整数、或为 0 → 没有 line（file 仍认）', () => {
    for (const bad of ['', '0', '-1', '1.5', 'abc', '12abc']) {
      expect(parse(`tab=files&file=a.md&line=${bad}`), `line=${bad}`).toEqual({ file: 'a.md', line: null });
    }
    expect(parse('tab=files&file=a.md')).toEqual({ file: 'a.md', line: null });
  });

  it('不带 file / line 时 listPath、detailPath、crossViewPath 一字不变；地址里没有 group、tab 时 crossViewPath 返回传入的路径', () => {
    window.location.hash = '#/logs?mock=data';
    expect(route.listPath()).toBe('/tasks');
    expect(route.listPath('ta')).toBe('/tasks/ta');
    expect(route.listPath('my task')).toBe('/tasks/my%20task');
    expect(route.detailPath('ta', 'attempt-001')).toBe('/tasks/ta/attempt-001?tab=summary');
    expect(route.crossViewPath('/secrets')).toBe('/secrets');
    expect(route.crossViewPath('/tasks/ta/attempt-001?tab=summary')).toBe('/tasks/ta/attempt-001?tab=summary');
    window.location.hash = '#/tasks/ta/attempt-001?tab=summary&mock=data';
    expect(route.crossViewPath('/secrets')).toBe('/secrets?tab=');
    expect(route.detailPath('ta', 'attempt-001')).toBe('/tasks/ta/attempt-001?tab=summary&tab=');
  });

  it('crossViewPath：当前地址确有 file / line 时追加空的 file= 与 line= 清掉它们（tab、group 照旧清）', () => {
    const paramsOf = (path: string) => new URLSearchParams(path.slice(path.indexOf('?') + 1));
    window.location.hash = '#/tasks/ta/attempt-001?tab=files&file=a%2Fx.md&line=3&mock=data';
    const out = route.crossViewPath('/secrets');
    expect(out.startsWith('/secrets?')).toBe(true);
    const p = paramsOf(out);
    expect(p.get('tab')).toBe('');
    expect(p.get('file')).toBe('');
    expect(p.get('line')).toBe('');
    // mock 不归 crossViewPath 搬：它只把受管参数写成缺省值，mock 是导航时由 router 合并当前查询串带上的（应用级探针在导航后查）
    expect(p.get('group')).toBeNull();
    expect(paramsOf(route.listPath('tb')).get('file')).toBe('');
    expect(paramsOf(route.detailPath('ta', 'attempt-001')).get('line')).toBe('');
    window.location.hash = '#/tasks/ta/attempt-001?tab=files&file=a.md';
    expect(paramsOf(route.crossViewPath('/secrets')).get('file')).toBe('');
    window.location.hash = '#/tasks/ta/attempt-001?line=3';
    expect(paramsOf(route.crossViewPath('/secrets')).get('line')).toBe('');
    window.location.hash = '#/tasks/ta/attempt-001?tab=files';
    expect(route.crossViewPath('/secrets')).toBe('/secrets?tab=');
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二（查看器与页签）：直接渲染 TextViewer 与 TabFiles；页签的读取函数经 vi.mock 注入
# ---------------------------------------------------------------------------

#: 探针里要用到的合同记号（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_VIEWER = {
    "@ROW_TARGET@": _js(ROW_TARGET),
}

VITEST_PROBE_VIEWER = r'''// T093 门禁探针二（查看器与页签）：TextViewer 的 targetLine；TabFiles 从地址打开并高亮、自动续读、越界、读失败、续读失败即停、
// 点别的文件不高亮。读取函数经 vi.mock 注入（合同点名的 tasks-data.ts readAttemptFile），不碰网络。jsdom 不做布局，不断言滚动。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextViewer } from '../src/components/TextViewer';
import { TabFiles } from '../src/pages/tasks/tab-Files';

const hoisted = vi.hoisted(() => ({ read: null as null | ((...args: unknown[]) => unknown) }));
vi.mock('../src/pages/tasks/tasks-data', async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, readAttemptFile: (...args: unknown[]) => (hoisted.read as any)(...args) };
});

const ROW = @ROW_TARGET@;
const okFile = (text: string, done: boolean, nextCursor: string | null = null) => ({
  ok: true, exit_code: 0, data: { path: 'x', mode: 'text', text, done, next_cursor: nextCursor },
  output: [], messages: [], command: ['logs', 'cat', 'ta/attempt-001', 'b.md'], elapsed_ms: 0,
});
const badFile = {
  ok: false, exit_code: 2, data: null, output: [], messages: ['ERROR [示意] 读不到'],
  command: ['logs', 'cat', 'ta/attempt-001', 'b.md'], elapsed_ms: 0,
};

const calls: Array<[string, string, string, string | null]> = [];
// 没打开文件时页签的读取回调对空路径读一次（open ?? ''，挂载时就发生）；合同要求不带 file / line 时行为一字不变，
// 所以「不读」只数具体文件（路径非空）的读取
const fileCalls = () => calls.filter((c) => c[2] !== '');
let script: (cursor: string | undefined) => unknown = () => okFile('l1\nl2\nl3', true);
const readAttemptFile = (task: string, attempt: string, path: string, cursor?: string) => {
  calls.push([task, attempt, path, cursor ?? null]);
  const out = script(cursor);
  return out instanceof Promise ? out : Promise.resolve(out);
};

const EVIDENCE = [{ path: 'a.md', bytes: 1 }, { path: 'b.md', bytes: 2 }];
const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const targets = (root: ParentNode = document) => Array.from(root.querySelectorAll('.' + ROW));
const numOf = (row: Element) => text(row.querySelector('.tt-viewer__num'));
const title = () => text(document.querySelector('.tt-viewer__title'));
const rowTexts = () => Array.from(document.querySelectorAll('.tt-viewer__text')).map(text);
const rowsOf = () => Array.from(document.querySelectorAll('table[aria-label="证据文件"] tbody tr')) as HTMLElement[];
const rowOf = (path: string) => rowsOf().find((r) => text(r.querySelector('td')) === path) as HTMLElement;
const TAB = <TabFiles task="ta" attempt="attempt-001" evidence={EVIDENCE} skippedLinks={0} attemptFailure={null} />;

async function settle() {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}
function mountTab(hash: string) {
  window.location.hash = hash;
  hoisted.read = readAttemptFile;
  return render(TAB);
}

beforeEach(() => {
  calls.length = 0;
  script = () => okFile('l1\nl2\nl3', true);
  window.location.hash = '';
});

afterEach(() => {
  cleanup();
  hoisted.read = null;
  window.location.hash = '';
});

describe('T093 TextViewer 的 targetLine', () => {
  it('不传 targetLine：没有高亮类名、没有 aria-current，行上只有 tt-viewer__row', () => {
    const out = render(<TextViewer pages={[{ mode: 'text', text: 'l1\nl2\nl3' }]} hasMore={false} onCopy={() => {}} />);
    expect(out.container.querySelectorAll('.tt-viewer__row').length).toBe(3);
    expect(targets(out.container).length).toBe(0);
    expect(out.container.querySelectorAll('[aria-current]').length).toBe(0);
    for (const row of Array.from(out.container.querySelectorAll('.tt-viewer__row'))) expect(row.className).toBe('tt-viewer__row');
  });

  it('传 targetLine：恰好一行带高亮类名与 aria-current="true"，就是行号等于它的那一行；其余行不加类名', () => {
    const out = render(<TextViewer pages={[{ mode: 'text', text: 'l1\nl2\nl3' }]} hasMore={false} onCopy={() => {}} targetLine={2} />);
    const hits = targets(out.container);
    expect(hits.length).toBe(1);
    expect(hits[0].getAttribute('aria-current')).toBe('true');
    expect(numOf(hits[0])).toBe('2');
    expect(text(hits[0].querySelector('.tt-viewer__text'))).toBe('l2');
    expect(out.container.querySelectorAll('[aria-current]').length).toBe(1);
    for (const row of Array.from(out.container.querySelectorAll('.tt-viewer__row'))) {
      if (row !== hits[0]) expect(row.className).toBe('tt-viewer__row');
    }
  });

  it('行不在（越界）、或目标行被 filter 滤掉时没有高亮；没被滤掉时照常高亮', () => {
    const out = render(<TextViewer pages={[{ mode: 'text', text: 'l1\nl2\nl3' }]} hasMore={false} onCopy={() => {}} targetLine={9} />);
    expect(targets(out.container).length).toBe(0);
    expect(out.container.querySelectorAll('[aria-current]').length).toBe(0);
    cleanup();
    const filtered = render(<TextViewer pages={[{ mode: 'text', text: 'l1\nl2\nl3' }]} hasMore={false} onCopy={() => {}} targetLine={2} filter="l1" />);
    expect(filtered.container.querySelectorAll('.tt-viewer__row').length).toBe(1);
    expect(targets(filtered.container).length).toBe(0);
    cleanup();
    const kept = render(<TextViewer pages={[{ mode: 'text', text: 'l1\nl2\nl3' }]} hasMore={false} onCopy={() => {}} targetLine={2} filter="l2" />);
    expect(targets(kept.container).length).toBe(1);
    expect(text(targets(kept.container)[0])).toBe('2l2');
  });

  it('text 模式目标行跨页：先拼页再切行，行号按整份文件从 1 数；jsonl 模式用服务给的 n', () => {
    const out = render(
      <TextViewer pages={[{ mode: 'text', text: 'l1\nl2\nl3\npar' }, { mode: 'text', text: 'tial-l4\nl5\nl6' }]} hasMore={false} onCopy={() => {}} targetLine={4} />,
    );
    expect(rowTexts()).toEqual(['l1', 'l2', 'l3', 'partial-l4', 'l5', 'l6']);
    expect(targets(out.container).length).toBe(1);
    expect(numOf(targets(out.container)[0])).toBe('4');
    expect(text(targets(out.container)[0].querySelector('.tt-viewer__text'))).toBe('partial-l4');
    cleanup();
    const jsonl = render(
      <TextViewer
        pages={[{ mode: 'jsonl', lines: [{ n: 1, text: 'a' }, { n: 5, text: 'b' }, { n: 6, text: 'c' }] }]}
        hasMore={false}
        onCopy={() => {}}
        targetLine={5}
      />,
    );
    expect(targets(jsonl.container).length).toBe(1);
    expect(numOf(targets(jsonl.container)[0])).toBe('5');
    expect(text(targets(jsonl.container)[0].querySelector('.tt-viewer__text'))).toBe('b');
  });
});

describe('T093 全部文件页签：从地址打开并跳到那一行', () => {
  it('地址带 file 与 line：挂载时打开该文件（读取参数是 task、attempt、file），目标行恰好一行高亮并带 aria-current', async () => {
    mountTab('#/tasks/ta/attempt-001?tab=files&file=b.md&line=2');
    await settle();
    expect(calls).toEqual([['ta', 'attempt-001', 'b.md', null]]);
    expect(title()).toBe('b.md');
    expect(targets().length).toBe(1);
    expect(targets()[0].getAttribute('aria-current')).toBe('true');
    expect(numOf(targets()[0])).toBe('2');
    expect(text(targets()[0].querySelector('.tt-viewer__text'))).toBe('l2');
  });

  it('地址里没有 file / line：不读具体文件、没有查看器（行为与现状一字不变）；点一行照旧打开，没有高亮', async () => {
    mountTab('#/tasks/ta/attempt-001?tab=files');
    await settle();
    expect(fileCalls(), '没有打开文件就不读具体文件').toEqual([]);
    expect(document.querySelector('.tt-viewer')).toBeNull();
    fireEvent.click(rowOf('a.md'));
    await settle();
    expect(fileCalls()).toEqual([['ta', 'attempt-001', 'a.md', null]]);
    expect(title()).toBe('a.md');
    expect(targets().length).toBe(0);
    fireEvent.click(rowOf('b.md'));
    await settle();
    expect(fileCalls()[1]).toEqual(['ta', 'attempt-001', 'b.md', null]);
    expect(targets().length).toBe(0);
  });

  it('只有 file：打开文件但不高亮；line 不是正整数（0、abc）时也打开、不高亮；地址只带 line 时不打开', async () => {
    const hashes = [
      '#/tasks/ta/attempt-001?tab=files&file=b.md',
      '#/tasks/ta/attempt-001?tab=files&file=b.md&line=0',
      '#/tasks/ta/attempt-001?tab=files&file=b.md&line=abc',
    ];
    for (const hash of hashes) {
      cleanup();
      calls.length = 0;
      mountTab(hash);
      await settle();
      expect(calls, hash).toEqual([['ta', 'attempt-001', 'b.md', null]]);
      expect(title(), hash).toBe('b.md');
      expect(targets().length, hash).toBe(0);
    }
    cleanup();
    calls.length = 0;
    mountTab('#/tasks/ta/attempt-001?tab=files&line=2');
    await settle();
    expect(fileCalls(), '只有 line：忽略').toEqual([]);
    expect(document.querySelector('.tt-viewer')).toBeNull();
  });

  it('目标行不在第一页且 hasMore：自动续读到目标行；读到就停（hasMore 仍为真也不再续读）', async () => {
    script = (cursor) => (cursor == null ? okFile('l1\nl2\nl3\npar', false, 'c1') : okFile('tial-l4\nl5\nl6', false, 'c2'));
    mountTab('#/tasks/ta/attempt-001?tab=files&file=b.md&line=5');
    await settle();
    await settle();
    expect(calls.length).toBe(2);
    expect(calls[1][3]).toBe('c1');
    expect(rowTexts()).toEqual(['l1', 'l2', 'l3', 'partial-l4', 'l5', 'l6']);
    expect(targets().length).toBe(1);
    expect(numOf(targets()[0])).toBe('5');
    expect(text(targets()[0].querySelector('.tt-viewer__text'))).toBe('l5');
  });

  it('越界：自动续读，读完仍无该行 → 不高亮、不加新文案', async () => {
    script = (cursor) => (cursor == null ? okFile('l1\nl2\nl3', false, 'c1') : okFile('\nl4\nl5', true));
    mountTab('#/tasks/ta/attempt-001?tab=files&file=b.md&line=50');
    await settle();
    await settle();
    expect(calls.length, '读完就停').toBe(2);
    expect(targets().length).toBe(0);
    expect(rowTexts()).toEqual(['l1', 'l2', 'l3', 'l4', 'l5']);
    const shown = text(document.querySelector('.tasks-tab'));
    for (const word of ['目标', '越界', '没找到', '找不到', '不存在', '高亮']) expect(shown).not.toContain(word);
  });

  it('文件读不到：照现有出错块（没能读到 … 命令（logs cat ta/attempt-001 b.md）返回退出码 2。加 messages）；没有查看器、不自动续读', async () => {
    script = () => badFile;
    mountTab('#/tasks/ta/attempt-001?tab=files&file=b.md&line=2');
    await settle();
    await settle();
    expect(calls.length).toBe(1);
    expect(document.querySelector('.tt-viewer')).toBeNull();
    const note = document.querySelector('.tasks-tab__read--bad');
    expect(note).not.toBeNull();
    expect(text(note)).toContain('没能读到 b.md：');
    expect(text(note)).toContain('命令（logs cat ta/attempt-001 b.md）返回退出码 2。');
    expect(text(note.querySelector('pre'))).toBe('ERROR [示意] 读不到');
  });

  it('续读失败即停：目标行没读到、hasMore 仍为真，也不再自动续读（不对服务无限重试）；已读到的页照常显示', async () => {
    script = (cursor) => (cursor == null ? okFile('l1\nl2\nl3', false, 'c1') : badFile);
    mountTab('#/tasks/ta/attempt-001?tab=files&file=b.md&line=5');
    await settle();
    await settle();
    await settle();
    expect(calls.length, '第一页加一次续读，失败后不再续读').toBe(2);
    expect(targets().length).toBe(0);
    expect(title()).toBe('b.md');
    expect(rowTexts()).toEqual(['l1', 'l2', 'l3']);
    expect(document.querySelector('.tasks-tab__read--bad')).toBeNull();
  });

  it('用户点别的文件：不高亮（不传目标行）；点回地址里的那个文件：再次高亮', async () => {
    mountTab('#/tasks/ta/attempt-001?tab=files&file=b.md&line=2');
    await settle();
    expect(targets().length).toBe(1);
    fireEvent.click(rowOf('a.md'));
    await settle();
    expect(title()).toBe('a.md');
    expect(calls[calls.length - 1]).toEqual(['ta', 'attempt-001', 'a.md', null]);
    expect(targets().length, '打开别的文件不高亮').toBe(0);
    expect(document.querySelector('[aria-current]')).toBeNull();
    fireEvent.click(rowOf('b.md'));
    await settle();
    expect(title()).toBe('b.md');
    expect(targets().length, '点回地址里的文件再次高亮').toBe(1);
    expect(numOf(targets()[0])).toBe('2');
  });

  it('StrictMode：从地址打开并高亮照旧（恰好一行高亮）', async () => {
    window.location.hash = '#/tasks/ta/attempt-001?tab=files&file=b.md&line=3';
    hoisted.read = readAttemptFile;
    render(<StrictMode>{TAB}</StrictMode>);
    await settle();
    expect(title()).toBe('b.md');
    expect(targets().length).toBe(1);
    expect(numOf(targets()[0])).toBe('3');
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针三（应用级）：挂整个 App；读取函数经 t010 同一套 vi.mock 注入
# ---------------------------------------------------------------------------

PROBE_FILL_APP = {
    "@ROW_TARGET@": _js(ROW_TARGET),
    "@LOC_CLASS@": _js(LOC_CLASS),
}

VITEST_PROBE_APP = r'''// T093 门禁探针三（应用级）：检索结果里每条命中的 path:line 是链接（文字、href、无 tabindex / role）；无修饰键左键先
// preventDefault 再 navigate，地址变到 /tasks/<task>/<attempt>?tab=files&file=..&line=..（保留 mock），视图是任务详情的
// 全部文件页签并打开该文件、高亮目标行；带修饰键或非左键不拦；页内切页签保留 file 与 line，切回时重新打开并高亮。
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { parseHash } from '../src/shell/router';
import { tasksViewFromHash } from '../src/pages/tasks/tasks-route';
import { attemptFixtureData, findAttemptFixture } from '../src/mock/tasks-attempts';

vi.setConfig({ testTimeout: 60000 });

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
vi.mock('../src/pages/readonly2/common-readers', async (importOriginal) => {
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
beforeEach(async () => {
  Object.keys(hoisted.overrides).forEach((k) => delete hoisted.overrides[k]);
  Object.values(hoisted.spies).forEach((s: any) => s.mockClear());
  window.location.hash = '';
  await drainNav();
});
afterEach(async () => {
  cleanup();
  window.location.hash = '';
  await drainNav();
});

const ROW = @ROW_TARGET@;
const LOC = @LOC_CLASS@;
const ok = (data: any, command: string[] = ['demo']) => ({ ok: true, exit_code: 0, data, output: [], messages: [], command, elapsed_ms: 0 });
function over(name: string, data: any, command: string[] = ['demo']) {
  hoisted.overrides[name] = () => Promise.resolve(ok(data, command));
}
function callsOf(name: string): any[][] {
  return hoisted.spies[name].mock.calls;
}

// 排空 jsdom 里待决的导航与 hashchange（它们在宏任务里触发），使用例之间不互相泄漏
async function drainNav() {
  for (let i = 0; i < 2; i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
    }
  });
}
// 页内切页签走 setTimeout(0) 的 replaceState，地址变化之后还要等一拍重渲染
async function settleNav() {
  await act(async () => {
    await drainNav();
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
    }
  });
  await settle();
}
function textOf(el: Element | null): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}
async function mountApp(hash: string) {
  window.location.hash = hash;
  const mod: any = await import('../src/App');
  const App = mod.default ?? mod.App;
  expect(App, 'src/App.tsx 应导出 App').toBeTruthy();
  const out = render(<App />);
  await settle();
  await settleNav();
  return out;
}
const panel = () => document.querySelector('[role="tabpanel"]') as HTMLElement;
const form = () => panel().querySelector('form') as HTMLFormElement;
const locs = () => Array.from(panel().querySelectorAll('a.' + LOC)) as HTMLAnchorElement[];
const targets = () => Array.from(document.querySelectorAll('.' + ROW));
const tabByText = (label: string) => Array.from(document.querySelectorAll('[role="tab"]')).find((t) => textOf(t) === label) as HTMLElement;
const queryNow = () => new URLSearchParams(parseHash(window.location.hash).query);

const USAGE = {
  executor: {
    attempts: [],
    counts: { known: 0, partial: 0, unknown: 0 },
    skipped_links: 0,
    totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    by_model: [],
  },
  planner: null,
};
// 分组按 (task, attempt) 首次出现的顺序：ta·001（a/x.md:3、c.txt:4）、tb·009（b.log:10）、ui-readonly-api·001（notes.txt:2）
const RESULT = {
  matches: [
    { task: 'ta', attempt: 'attempt-001', path: 'a/x.md', line: 3, text: 'first logs_cat here' },
    { task: 'tb', attempt: 'attempt-009', path: 'b.log', line: 10, text: 'logs cat second' },
    { task: 'ta', attempt: 'attempt-001', path: 'c.txt', line: 4, text: 'third logs_cat and logs cat' },
    { task: 'ui-readonly-api', attempt: 'attempt-001', path: 'notes.txt', line: 2, text: 'fourth logs cat' },
  ],
  truncated: false,
  skipped_links: 0,
  skipped_large: 0,
};
const ORDER = ['a/x.md:3', 'c.txt:4', 'b.log:10', 'notes.txt:2'];
const enc = (s: string) => encodeURIComponent(s);
const expectedHref = (loc: string) => {
  const [path, line] = [loc.slice(0, loc.lastIndexOf(':')), loc.slice(loc.lastIndexOf(':') + 1)];
  const m = RESULT.matches.find((x) => `${x.path}:${x.line}` === loc) as (typeof RESULT.matches)[number];
  return `#/tasks/${enc(m.task)}/${enc(m.attempt)}?tab=files&file=${enc(m.path)}&line=${m.line}`;
};
// 摘录高亮照旧：命中的文字里检索词命中几处，结果区就出几个 mark（excerptSegments 对每一处各出一个）。期望从夹具算出来，
// 不手数：第三条文字有 2 处（logs_cat 与 logs cat），第四条 'fourth logs cat' 也有 1 处。
const HIT = /logs[_ ]cat/g;
const marksOf = (loc: string) => {
  const m = RESULT.matches.find((x) => `${x.path}:${x.line}` === loc) as (typeof RESULT.matches)[number];
  return m.text.match(HIT) ?? [];
};

async function mountLogs(hash: string) {
  over('getUsage', USAGE, ['logs', 'usage']);
  await mountApp(hash);
  return panel();
}
async function searchWith() {
  hoisted.overrides.searchLogs = () => Promise.resolve(ok(RESULT, ['logs', 'search', 'logs[_ ]cat']));
  const f = form();
  fireEvent.change(f.querySelector('input:not([type="number"])'), { target: { value: 'logs[_ ]cat' } });
  fireEvent.submit(f);
  await settle();
  await settle();
}
// 详情页 ui-readonly-api/attempt-001（任务夹具）+ 任一文件都读成同一页（文件级行为由查看器与页签探针覆盖，这里只看接线）
function installDetail(fileText: string) {
  const entry = findAttemptFixture('ui-readonly-api', 'attempt-001');
  expect(entry, '夹具里应有 ui-readonly-api/attempt-001').not.toBeNull();
  over('getAttempt', attemptFixtureData(entry!), ['logs', 'show', 'ui-readonly-api', 'attempt-001']);
  over('getStatus', [], ['status']);
  hoisted.overrides.readFile = (task: string, attempt: string, path: string) =>
    Promise.resolve({
      ok: true, exit_code: 0, data: { path, mode: 'text', text: fileText, done: true, next_cursor: null },
      output: [], messages: [], command: ['logs', 'cat', `${task}/${attempt}`, path], elapsed_ms: 0,
    });
}

describe('T093 检索结果：命中可以点开', () => {
  it('每条命中的 path:line 是 a.r2-item__loc，可见文字恰为 path:line（叶子元素），没有 tabindex 与 role；页签里没有可聚焦元素、只有 [检索] 一个按钮；摘录高亮照旧', async () => {
    await mountLogs('#/logs?mock=data');
    await searchWith();
    const p = panel();
    const links = locs();
    expect(links.map((a) => textOf(a))).toEqual(ORDER);
    expect(p.querySelectorAll('a').length, '结果区的链接恰是这几条命中').toBe(RESULT.matches.length);
    for (const a of links) {
      expect(a.children.length, '链接是叶子元素').toBe(0);
      expect(a.hasAttribute('tabindex')).toBe(false);
      expect(a.getAttribute('role')).toBeNull();
      expect(a.closest('.r2-item'), '链接在条目里').not.toBeNull();
    }
    expect(p.querySelectorAll('[role="button"], [tabindex]').length).toBe(0);
    expect(p.querySelectorAll('button').length).toBe(1);
    expect(Array.from(p.querySelectorAll('mark')).map((m) => textOf(m))).toEqual(ORDER.flatMap(marksOf));
    expect(textOf(p)).toContain('摘录取自脱敏之后的文本');
  });

  it('href 是「#」加 fileLinePath 的产出（encodeURIComponent）；当前地址带 mock 时再接 &mock=<mock>，没有 mock 时不带', async () => {
    await mountLogs('#/logs?mock=data');
    await searchWith();
    expect(locs().map((a) => a.getAttribute('href'))).toEqual(ORDER.map((loc) => expectedHref(loc) + '&mock=data'));
    cleanup();
    await mountLogs('#/logs');
    await searchWith();
    expect(locs().map((a) => a.getAttribute('href'))).toEqual(ORDER.map(expectedHref));
  });

  it('无修饰键左键：先 preventDefault，再 navigate——地址变到 /tasks/<task>/<attempt>?tab=files&file=..&line=..（保留 mock），视图是任务详情的全部文件页签，打开该文件并高亮目标行', async () => {
    installDetail('l1\nl2\nl3\n');
    await mountLogs('#/logs?mock=data');
    await searchWith();
    const link = locs().find((a) => textOf(a) === 'notes.txt:2');
    expect(link, '应有 notes.txt:2 的链接').toBeTruthy();
    expect(fireEvent.click(link!), '点击先被拦下（preventDefault）').toBe(false);
    await settle();
    await settleNav();
    const route = parseHash(window.location.hash);
    const params = new URLSearchParams(route.query);
    // parseHash 把路径的第一段当 pageId，segments 是第一段之后的路径段（shell/router.ts 的 parseHash）
    expect(route.pageId).toBe('tasks');
    expect(route.segments).toEqual(['ui-readonly-api', 'attempt-001']);
    expect(params.get('tab')).toBe('files');
    expect(params.get('file')).toBe('notes.txt');
    expect(params.get('line')).toBe('2');
    expect(params.get('mock'), 'router 合并当前查询串时保留 mock').toBe('data');
    expect(document.querySelector('[data-page="detail"]'), '视图是任务详情').not.toBeNull();
    expect(textOf(tabByText('全部文件'))).toBe('全部文件');
    expect(tabByText('全部文件').getAttribute('aria-selected'), '全部文件页签选中').toBe('true');
    expect(callsOf('readFile').map((c) => c.slice(0, 3))).toEqual([['ui-readonly-api', 'attempt-001', 'notes.txt']]);
    expect(textOf(document.querySelector('.tt-viewer__title')), '打开该文件').toBe('notes.txt');
    const hits = targets();
    expect(hits.length).toBe(1);
    expect(hits[0].getAttribute('aria-current')).toBe('true');
    expect(textOf(hits[0].querySelector('.tt-viewer__num'))).toBe('2');
  });

  it('带修饰键（Ctrl/Cmd/Shift/Alt）或非左键：不拦（没有 preventDefault），走浏览器默认行为', async () => {
    await mountLogs('#/logs?mock=data');
    await searchWith();
    const link = locs()[0];
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { button: 2 }]) {
      expect(fireEvent.click(link, init), JSON.stringify(init)).toBe(true);
    }
    await settle();
    await settleNav();
  });

  it('页内切页签：replaceInPage 保留 file 与 line；切回全部文件页签时按地址重新打开并高亮', async () => {
    installDetail('l1\nl2\nl3\n');
    await mountApp('#/tasks/ui-readonly-api/attempt-001?tab=files&file=notes.txt&line=2&mock=data');
    expect(targets().length, '按地址打开并高亮').toBe(1);
    expect(textOf(targets()[0].querySelector('.tt-viewer__num'))).toBe('2');
    fireEvent.click(tabByText('摘要'));
    await settleNav();
    // 摘要是缺省页签：replaceInPage 在值等于缺省时删掉 tab 参数，所以按视图读（读出来是 summary），不钉地址里有没有 tab=
    expect(tabByText('摘要').getAttribute('aria-selected'), '切到了摘要页签').toBe('true');
    expect(tasksViewFromHash(window.location.hash).tab, '地址读出来是摘要页签').toBe('summary');
    expect(queryNow().get('file'), '切页签保留 file').toBe('notes.txt');
    expect(queryNow().get('line'), '切页签保留 line').toBe('2');
    expect(queryNow().get('mock')).toBe('data');
    expect(targets().length, '别的页签不高亮').toBe(0);
    expect(document.querySelector('.tt-viewer')).toBeNull();
    fireEvent.click(tabByText('全部文件'));
    await settleNav();
    expect(tabByText('全部文件').getAttribute('aria-selected'), '切回全部文件页签').toBe('true');
    expect(tasksViewFromHash(window.location.hash).tab).toBe('files');
    expect(queryNow().get('tab')).toBe('files');
    expect(queryNow().get('file')).toBe('notes.txt');
    expect(queryNow().get('line')).toBe('2');
    expect(targets().length, '切回时重新打开并高亮').toBe(1);
    expect(textOf(targets()[0].querySelector('.tt-viewer__num'))).toBe('2');
    expect(textOf(document.querySelector('.tt-viewer__title'))).toBe('notes.txt');
  });
});
'''

# ---------------------------------------------------------------------------
# 流水线：三份前端探针落在 desktop/web/gate-probe/ 下跑（合 vite.config.ts 的 test.include）
# ---------------------------------------------------------------------------

class Step:
    def __init__(self, name, argv, code, timed_out, out, seconds):
        self.name = name
        self.argv = argv
        self.code = code
        self.timed_out = timed_out
        self.out = _ANSI.sub("", out)
        self.seconds = seconds

    @property
    def tail(self):
        return tail_text(self.out)


class Pipeline:
    def __init__(self):
        self.ran = False
        self.reason = ""
        self.steps = {}
        self.skipped = {}
        self.probe_files = {}
        self.leftovers = []
        self.status_before = None
        self.status_after = None
        self.watched_before = {}
        self.watched_after = {}


def _kill_tree(proc):
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, timeout=60)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except Exception:
        proc.kill()


def run_capture(argv, cwd, timeout, env):
    kwargs = {}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True
    start = time.monotonic()
    proc = subprocess.Popen(argv, cwd=str(cwd), env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **kwargs)
    try:
        out, _ = proc.communicate(timeout=timeout)
        return proc.returncode, False, out.decode("utf-8", "replace"), time.monotonic() - start
    except subprocess.TimeoutExpired:
        _kill_tree(proc)
        try:
            out, _ = proc.communicate(timeout=30)
        except Exception:
            out = b""
        return None, True, out.decode("utf-8", "replace"), time.monotonic() - start


def _make_env():
    env = dict(os.environ)
    env.update({
        "CI": "true",
        "NO_COLOR": "1",
        "npm_config_fund": "false",
        "npm_config_audit": "false",
        "npm_config_update_notifier": "false",
    })
    env.pop("FORCE_COLOR", None)
    return env


def git_status_set():
    proc = subprocess.run(["git", "status", "--porcelain=v1", "--untracked-files=all", "-z"],
                          cwd=REPO_ROOT, capture_output=True, timeout=120)
    assert proc.returncode == 0, f"git status 失败：{proc.stderr.decode('utf-8', 'replace')}"
    return {entry for entry in proc.stdout.decode("utf-8", "replace").split("\0") if entry}


def file_digest(path):
    path = Path(path)
    if not path.is_file():
        return None
    data = path.read_bytes().replace(b"\r\n", b"\n")
    return len(data), hashlib.sha256(data).hexdigest()


#: 本片的标记（去注释后的源码里找）：三处都在才起流水线（T042 的教训：基线上不调 npm）
MARKS = (
    (ROUTE_REL, "fileLinePath"),
    (VIEWER_REL, ROW_TARGET),
    (RESULTS_REL, "fileLinePath"),
)

MARK_HINT = ("候选把 tasks-route.ts 的 fileLinePath、TextViewer.tsx 的 tt-viewer__row--target 与 logs-SearchResults.tsx 的 "
             "fileLinePath 调用都放进去之后，流水线才会运行地址探针、查看器与页签探针、应用级探针")


def t093_marker_present():
    marks = {}
    for rel, token in MARKS:
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and token in strip_ts_comments(_read(path))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")

# G01 的超时是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "npm ci --offline": 200, "probe": 170}

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀）
PROBES = {
    "route": ("VITEST_PROBE_ROUTE", {}, ".test.ts"),
    "viewer": ("VITEST_PROBE_VIEWER", "PROBE_FILL_VIEWER", ".test.tsx"),
    "app": ("VITEST_PROBE_APP", "PROBE_FILL_APP", ".test.tsx"),
}


def probe_source(key):
    """探针源码（合同文案占位已换成 JSON 字面量）。"""
    source_name, fill, _ = PROBES[key]
    source = globals()[source_name]
    if isinstance(fill, str):
        fill = globals()[fill]
    for mark, value in fill.items():
        source = source.replace(mark, value)
    assert not re.search(r"@[A-Z_0-9]+@", source), f"探针 {key} 里还有没替换的占位"
    return source


def _write_and_run(pipe, key, argv, cwd, env, deadline, *paths):
    """把探针落到 paths（写完就跑，finally 里删），结果记进 pipe.steps[f"probe:{key}"]。"""
    remaining = deadline - time.monotonic()
    if remaining <= 5:
        pipe.skipped[key] = f"整体预算 {PIPELINE_BUDGET}s 已用完，探针 {key} 未运行"
        return
    for path in paths:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(probe_source(key), encoding="utf-8", newline="\n")
    pipe.probe_files[key] = paths[0].name
    try:
        code, timed_out, out, seconds = run_capture(argv, cwd, min(STEP_CAPS["probe"], remaining), env)
        pipe.steps[f"probe:{key}"] = Step(f"probe:{key}", argv, code, timed_out, out, seconds)
    finally:
        for path in paths:
            try:
                path.unlink()
            except FileNotFoundError:
                pass
            if path.exists():
                pipe.leftovers.append(str(path))


def _run_web_probes(pipe, npm, env, deadline):
    """三份前端探针落在 desktop/web/gate-probe/ 下（合 vite.config.ts 的 test.include），cwd 是 desktop/web；
    依赖不在才跑 npm ci（含 --offline 兜底）。"""
    if (WEB / "node_modules" / "vitest").is_dir():
        pipe.steps["npm ci"] = Step("npm ci", [], 0, False, "node_modules 已在，未重装依赖", 0.0)
    else:
        for label, argv in (("npm ci", [npm, "ci"]), ("npm ci --offline", [npm, "ci", "--offline"])):
            remaining = deadline - time.monotonic()
            if remaining <= 5:
                pipe.skipped["route"] = pipe.skipped["viewer"] = pipe.skipped["app"] = f"整体预算 {PIPELINE_BUDGET}s 已用完，{label} 未运行"
                return
            code, timed_out, out, seconds = run_capture(argv, WEB, min(STEP_CAPS[label], remaining), env)
            pipe.steps[label] = Step(label, argv, code, timed_out, out, seconds)
            if code == 0:
                break
    if not any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0 for k in ("npm ci", "npm ci --offline")):
        for key in PROBES:
            pipe.skipped[key] = "npm ci（含 --offline 兜底）失败，探针未运行"
        return
    probe_dir = WEB / "gate-probe"
    for key in PROBES:
        suffix = PROBES[key][2]
        name = f"probe-{uuid.uuid4().hex[:12]}-t093-{key}{suffix}"
        _write_and_run(pipe, key, [npm, "test", "--", "--maxWorkers=2", "--minWorkers=1", f"gate-probe/{name}"], WEB, env, deadline,
                       probe_dir / name)
    try:
        probe_dir.rmdir()
    except OSError:
        pass
    if probe_dir.exists():
        pipe.leftovers.append(str(probe_dir))


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未起 vitest"
        return pipe
    present, marks = t093_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = "候选里还没有 T093 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；" + MARK_HINT
        return pipe
    npm = shutil.which("npm")
    node = shutil.which("node")
    if npm is None or node is None:
        pipe.reason = "PATH 上找不到 npm 或 node（vitest 用 node 起）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.status_before = git_status_set()
    pipe.watched_before = {name: file_digest(WEB / name) for name in WATCHED}
    try:
        _run_web_probes(pipe, npm, env, deadline)
    finally:
        pipe.status_after = git_status_set()
        pipe.watched_after = {name: file_digest(WEB / name) for name in WATCHED}
    return pipe


def assert_probe_ok(pipe, key):
    """探针 key 在候选上通过：退出码 0、输出里有探针文件名、通过数不少于 it( 行数、汇总行没有失败跳过待办。"""
    assert pipe.ran, pipe.reason
    assert key not in pipe.skipped, f"探针 {key} 未运行：{pipe.skipped[key]}"
    step = pipe.steps.get(f"probe:{key}")
    assert step is not None, f"探针 {key} 未运行：{pipe.reason}"
    assert step.code == 0, (
        f"探针 {key} 退出码 {step.code}{'（超时被杀）' if step.timed_out else ''}，用时 {step.seconds:.0f}s\n--- 输出尾部 ---\n{step.tail}")
    name = pipe.probe_files.get(key)
    assert name and name in step.out.replace("\\", "/"), f"探针输出里没有探针文件名，可能没被 Vitest 选中：\n{step.tail}"
    want = probe_count(probe_source(key))
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"
    return step


# ---------------------------------------------------------------------------
# Q 系列：流水线本身的判据
# ---------------------------------------------------------------------------

def test_q1_pipeline_ran_and_clean(pipeline):
    """Q1 / V01 的机械判据：依赖在位（不在就 npm ci，含 --offline 兜底）之后三份探针都跑了；
    依赖文件一个字节没动；探针文件与 gate-probe/ 没有留下。"""
    assert pipeline.ran, pipeline.reason
    for label, step in pipeline.steps.items():
        if label.startswith("npm ci"):
            assert step.code == 0, f"{label} 退出码 {step.code}：{step.tail}"
    assert pipeline.watched_before == pipeline.watched_after, "流水线不许改动 desktop/web/package.json 与 package-lock.json"
    assert not pipeline.leftovers, f"探针文件没清掉：{pipeline.leftovers}"
    for key in PROBES:
        assert key not in pipeline.skipped, f"探针 {key} 未运行：{pipeline.skipped.get(key)}"


def test_q2_worktree_unchanged_by_pipeline(pipeline):
    """Q2（守卫）：流水线与探针前后 git status 相同；探针文件没有留下。"""
    assert pipeline.ran, pipeline.reason
    assert pipeline.status_before is not None and pipeline.status_after is not None
    appeared = sorted(pipeline.status_after - pipeline.status_before)
    gone = sorted(pipeline.status_before - pipeline.status_after)
    assert not appeared and not gone, f"git status 前后不同：新增 {appeared[:20]}，消失 {gone[:20]}"


# ---------------------------------------------------------------------------
# D 系列：三份探针在候选上通过
# ---------------------------------------------------------------------------

def test_d01_route_probe(pipeline):
    """D04 / 合同「边界输入」：地址探针——fileLinePath 的产出（encodeURIComponent）；fileLineOfQuery 读回原值（decodeSafe：+ 是空格、%2B 是加号）；
    写进地址再读回逐字相同（空格、加号、斜杠、中文）；file 缺省或为空、line 缺省 / 非正整数 / 0 时不认；
    不带新参数时 listPath / detailPath / crossViewPath 一字不变；地址里确有 file / line 时 crossViewPath 追加空的 file= 与 line=。"""
    assert_probe_ok(pipeline, "route")


def test_d02_viewer_and_tab_probe(pipeline):
    """D02、D03 / 合同「正常输入」「边界输入」「错误与重试」：查看器与页签探针——不传 targetLine 没有高亮类名与 aria-current；
    传了且行在时恰好一行高亮（行号等于它）；越界、被 filter 滤掉时没有；text 模式跨页按整份文件数行号、jsonl 用 n；
    TabFiles 从地址打开该文件并高亮，不带参数时不读具体文件、不高亮，只有 file 或 line 不合格时打开不高亮，只有 line 时忽略；
    目标行不在第一页时自动续读到它；越界读完就停且不加新文案；读不到照现有出错块；续读失败即停；点别的文件不高亮、点回再高亮；
    StrictMode 照旧。"""
    assert_probe_ok(pipeline, "viewer")


def test_d03_app_probe(pipeline):
    """D01 / 合同「正常输入」2、3 与「边界输入」的修饰键：应用级探针——每条命中的 path:line 是 a.r2-item__loc、可见文字恰为 path:line、
    没有 tabindex 与 role，页签里没有可聚焦元素、只有 [检索] 一个按钮，摘录照旧；href 是「#」加 fileLinePath 的产出，
    当前地址带 mock 时接 &mock=、没有时不带；无修饰键左键先 preventDefault 再 navigate，地址变到 /tasks/<task>/<attempt>?tab=files&file=..&line=..
    且保留 mock，视图是任务详情的全部文件页签，打开该文件并高亮目标行；修饰键或非左键不拦；页内切页签保留 file 与 line、切回重新高亮。"""
    assert_probe_ok(pipeline, "app")
