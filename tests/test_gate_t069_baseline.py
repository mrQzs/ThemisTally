# -*- coding: utf-8 -*-
"""T069 战前门禁：标题栏主题触发钮显示**实际生效**的暗/亮（跟随系统按 ``(prefers-color-scheme: light)``
解析并订阅变化）；日志检索轮询（pollJob）收到 HTTP 200 但正文不是作业对象时按固定失败信封收尾
（合同 t069-desktop-titlebar-theme-poll.v1，基线 bafb0a8e6——TitleBar 仍是「跟随系统 → MonitorIcon +
主题：跟随系统」，pollJob 对 200 正文直接 ``String(job.state)``）。

被测对象（合同「Behavior contract」，不按规划报告的占位名）：

- ``desktop/web/src/shell/useResolvedTheme.ts``（新文件，路径合同钉死）：判定「有没有可用的 matchMedia''
  必须写成 ``typeof window.matchMedia === 'function'``；媒体查询是 ``(prefers-color-scheme: light)``；
  偏好是跟随系统才订阅（``addEventListener('change', …)``），偏好改成暗/亮或卸载时退订；文件里不许出现
  ``data-theme``（连注释也不许）与 matchMedia 之外的三个禁用接口。
- ``desktop/web/src/shell/TitleBar.tsx``：``MonitorIcon`` 从引入里去掉、文件里不再引用；标签按实际生效
  （暗 → 「主题：暗」+ MoonIcon，亮 → 「主题：亮」+ SunIcon）；菜单三项与单选勾仍按偏好；不许出现
  ``matchMedia``（解析在钩子里）与 ``data-theme``。
- ``desktop/web/src/pages/readonly2/common-readers.ts``：200 的正文先按 ``typeof body === 'object' &&
  body !== null && typeof body.state === 'string'`` 判是不是作业对象；不是 → 立即交回固定失败信封
  「ERROR: 检索作业的查询回应不合法」（模块内常量、不导出）并 return；``state`` 直接用字符串（不再
  ``String(...)``）；四句旧文案逐字保留；未知 state 仍 1000 毫秒后再查。
- 「兼容性」一节写死的旧断言改到位：T006 门禁的 D05 期望行（跟随系统 → 「主题：暗」）、S3 图标行
  （跟随系统 → 'moon'）、D14 对 ``src/shell/useResolvedTheme.ts`` 恰好一条 matchMedia 豁免（docstring 注明
  站主 2026-11-20 为 T069 放开）与两条 docstring 措辞；T012 门禁 :3088 的期望值；包内测试
  ``shell-titlebar.test.tsx`` 的期望与 it 标题。
- 执行端的新包内测试在位：``shell-resolved-theme.test.tsx``（文件内装假 matchMedia）与
  ``live-readers.test.ts`` 里两条 pollJob 新用例（含新文案）。

基线上这些记号与行为都不存在，所以失败落在「文件/记号不在」与「流水线没跑」这类断言上，不是收集失败：
模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。前端流水线（npm 依赖、Vitest、探针）
放在 ``pipeline`` 会话级夹具里：全量 pytest 默认跳过用到它的用例（点名运行本文件才跑）；候选里还没有
本片的标记时夹具不调 npm（照 T057/T060/T063 门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：钩子文件的形状与禁字（S01）；TitleBar 的接线（MonitorIcon 退场、
  引入钩子、菜单仍按偏好）（S02）；pollJob 的判据与新文案、四句旧文案（S03）；T006 门禁的兼容改动（S04）；
  T012 门禁与包内 shell-titlebar 测试的兼容改动（S05）；执行端新包内测试的标记（S06）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：npm 依赖（已在就跳过重装）、``npm test``
  全绿、两份 Vitest 探针逐条核对合同行为：
  - probe:titlebar / D01、D02——跟随系统+系统亮/暗的名称与图标、菜单带勾仍是「跟随系统」；系统亮暗切换
    时名称图标跟着变；偏好改成暗/亮退订（监听归零）且显示按偏好；一开始就是暗/亮全程不订阅；卸载退订；
    切到跟随系统的第一帧就读到当时的 matches；同一偏好 rerender 不重复订阅；没有 matchMedia / matchMedia
    抛错 / 老式媒体查询对象（没有 addEventListener）都按暗、不订阅、不抛错。
  - probe:poll / D04——200 正文为 null / 没有 state 的对象 / state 不是字符串 → 固定失败信封
    「ERROR: 检索作业的查询回应不合法」、不再查、计时器归零；未知 state 照旧 1000 毫秒后再查；非 200
    照旧立即停。

门禁端按最合理读法定下的地方（交付信「下游须知」里列出，终审可改）：

- S03 把合同钉死的判据三个片段（``typeof body === 'object'``、``body !== null``、
  ``typeof body.state === 'string'``）按逐字出现在 ``pollJob`` 函数体里来查（合同 Step 7 写明这一段
  判在 pollJob 里、非 200 分支之后、state 取值之前）；新文案允许写成模块内常量，所以只要求全文恰好一次、
  所在行不是 export 行。
- S04 只查兼容改动的记号（新期望行在、旧期望行不在、豁免文件名与「为 T069」的 docstring 注记在），
  不逐字钉 T006 门禁改后的整段——改后的 T006 门禁自己会在 V03/R01 里跑。
"""

import hashlib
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

HOOK_REL = "desktop/web/src/shell/useResolvedTheme.ts"
TITLEBAR_REL = "desktop/web/src/shell/TitleBar.tsx"
READERS_REL = "desktop/web/src/pages/readonly2/common-readers.ts"
GATE006_REL = "tests/test_gate_t006_baseline.py"
GATE012_REL = "tests/test_gate_t012_baseline.py"
PKG_TITLEBAR_TEST_REL = "desktop/web/tests/shell-titlebar.test.tsx"
PKG_THEME_TEST_REL = "desktop/web/tests/shell-resolved-theme.test.tsx"
PKG_READERS_TEST_REL = "desktop/web/tests/live-readers.test.ts"

INVALID_BODY_MESSAGE = "ERROR: 检索作业的查询回应不合法"

#: pollJob 终态兜底的四句旧文案（合同 Non-goals / D05：逐字保留）。
OLD_TERMINAL_MESSAGES = (
    "ERROR: 检索作业失败",
    "ERROR: 检索作业已取消",
    "ERROR: 检索作业超时",
    "ERROR: 检索作业没有交回结果",
)

#: TitleBar 的主题菜单三项（合同：本片不改，仍按**偏好**带勾）。
THEME_RADIO_ROWS = (
    "{ kind: 'radio', id: 'system', label: '跟随系统', checked: theme === 'system' },",
    "{ kind: 'radio', id: 'light', label: '亮', checked: theme === 'light' },",
    "{ kind: 'radio', id: 'dark', label: '暗', checked: theme === 'dark' },",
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
    """断言仓库里的文件存在。基线上到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return path


def tail_text(text, max_chars=3500, max_lines=45):
    text = _ANSI.sub("", text)
    lines = text.splitlines()[-max_lines:]
    joined = "\n".join(lines)
    return joined[-max_chars:]


#: TS 注释剥离（与 t005–t063 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _match_bracket(text: str, open_at: int) -> int:
    """open_at 处是 '(' 或 '{'：返回与之配平的闭括号下标；配不上回 -1。跳过 // 与 /* */ 注释和字符串。"""
    opener = text[open_at]
    closer = {"(": ")", "{": "}"}[opener]
    depth = 0
    i = open_at
    n = len(text)
    while i < n:
        c = text[i]
        if c == "/" and text[i + 1:i + 2] == "/":
            j = text.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if c == "/" and text[i + 1:i + 2] == "*":
            j = text.find("*/", i + 2)
            i = n if j < 0 else i + 2
            continue
        if c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            continue
        if c == opener:
            depth += 1
        elif c == closer:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _block_span(text: str, token: str):
    """token 形如 "function pollJob("：返回那个函数（含函数体）的文本；找不到回 None。"""
    at = text.find(token)
    if at < 0:
        return None
    open_at = text.find("{", at)
    end = _match_bracket(text, open_at)
    return None if end < 0 else text[at:end + 1]


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_hook_shape():
    """S01 / D02、D03：useResolvedTheme.ts 在位——可用性判定用 typeof window.matchMedia === 'function'，
    媒体查询是 (prefers-color-scheme: light)，订阅经 addEventListener/removeEventListener；
    文件里没有 data-theme（连注释也没有）与另外三个禁用接口。"""
    need_file(HOOK_REL)
    text = read_rel(HOOK_REL)
    code = strip_ts_comments(text)
    assert "typeof window.matchMedia === 'function'" in code, \
        "可用性判定必须写成 typeof window.matchMedia === 'function'" \
        "（vitest 的 jsdom 给 window 定义了值为 undefined 的 getter，'matchMedia' in window 会误判成有）"
    assert "'matchMedia' in window" not in code, "不许用 'matchMedia' in window 判可用（会误判）"
    assert "'(prefers-color-scheme: light)'" in code, \
        "媒体查询串要逐字是 '(prefers-color-scheme: light)'（与 tokens.css 的判据一致）"
    assert "addEventListener" in code and "removeEventListener" in code, \
        "订阅/退订要经媒体查询对象的 addEventListener / removeEventListener"
    assert "'change'" in code, "订阅的事件是 'change'"
    assert "'system'" in code, "钩子要按偏好分支（'system' 时才查媒体查询）"
    assert re.search(r"^export ", text, re.M), "钩子文件要有导出（TitleBar 要用）"
    # 文件级禁字（合同 Behavior contract：data-theme 连注释里也不许）
    assert "data-theme" not in text, "useResolvedTheme.ts 里不许出现 data-theme（连注释也不许）"
    for bad in ("scrollIntoView", "ResizeObserver", "IntersectionObserver", 'role="status"'):
        assert bad not in code, f"useResolvedTheme.ts 里不许出现 {bad}"


def test_s02_titlebar_wiring():
    """S02 / D01、D03：TitleBar 接线——引入解析钩子；MonitorIcon 退场（引入与其余四个图标照旧）；
    菜单三项与单选勾仍按偏好；文件里不出现 matchMedia 与 data-theme。"""
    need_file(TITLEBAR_REL)
    text = read_rel(TITLEBAR_REL)
    assert "MonitorIcon" not in text, "TitleBar 不再引用 MonitorIcon（图标按实际生效的暗/亮取）"
    assert re.search(r"from\s+'\./useResolvedTheme'", text), \
        "TitleBar 要从 './useResolvedTheme' 引入解析钩子（显示实际生效的主题）"
    frame_import = [line for line in text.splitlines() if "from '../icons/frame'" in line]
    assert frame_import, "TitleBar 应保留对 '../icons/frame' 的引入"
    joined = "\n".join(frame_import)
    for name in ("FolderOpenIcon", "FolderPlusIcon", "MoonIcon", "SunIcon"):
        assert name in joined, f"frame 图标引入里应仍有 {name}"
    assert "MonitorIcon" not in joined
    for row in THEME_RADIO_ROWS:
        assert row in text, f"主题菜单三项仍按偏好带勾，这一行一个字不改：{row}"
    assert "matchMedia" not in text, "TitleBar 里不许出现 matchMedia（解析在钩子里）"
    assert "data-theme" not in text, "TitleBar 里不许出现 data-theme（applyTheme 仍是唯一写入口）"


def test_s03_polljob_invalid_body():
    """S03 / D04、D05：pollJob 在非 200 分支之后、state 取值之前判正文是不是作业对象
    （typeof body === 'object' && body !== null && typeof body.state === 'string'）；
    state 直接用字符串（不再 String(...)）；新文案在文件里恰好一次且不在 export 行；四句旧文案逐字保留。"""
    need_file(READERS_REL)
    text = read_rel(READERS_REL)
    span = _block_span(text, "function pollJob(")
    assert span, "common-readers.ts 里找不到 pollJob 的函数体"
    for marker in ("typeof body === 'object'", "body !== null", "typeof body.state === 'string'"):
        assert marker in span, f"pollJob 里要有合同钉死的判据片段：{marker}"
    assert "String(job.state)" not in span, \
        "state 直接用作业对象里的那个字符串，不再 String(job.state)"
    judge_at = span.find("typeof body === 'object'")
    terminal_at = span.find("'succeeded'")
    assert terminal_at >= 0, "pollJob 里仍应有终态判断（四个终态字面量）"
    assert 0 <= judge_at < terminal_at, "判正文是不是作业对象要在终态判断之前（拿到 200 就先判）"
    lines = text.splitlines()
    hits = [line for line in lines if INVALID_BODY_MESSAGE in line]
    assert hits, f"common-readers.ts 里要有新文案 {INVALID_BODY_MESSAGE}"
    assert len(hits) == 1, "新文案在文件里恰好一次（写成模块内常量）"
    assert not hits[0].lstrip().startswith("export"), "新文案的常量不导出（export 语句仍恰好两个）"
    for message in OLD_TERMINAL_MESSAGES:
        assert message in text, f"pollJob 终态兜底的旧文案要逐字保留：{message}"


def test_s04_gate006_compat():
    """S04 / D03、D07：T006 门禁按「兼容性」改到位——D05 期望行（跟随系统 → 主题：暗）、
    S3 图标行（跟随系统 → 'moon'）、D14 对 src/shell/useResolvedTheme.ts 的 matchMedia 豁免
    （docstring 注明站主 2026-11-20 为 T069 放开）、两条 docstring 的口径。"""
    need_file(GATE006_REL)
    text = read_rel(GATE006_REL)
    assert "{ pick: '跟随系统', theme: 'system', label: '主题：暗', checked: 0 }," in text, \
        "T006 D05 的期望行要改成：跟随系统 → 触发钮名称「主题：暗」（jsdom 没有 matchMedia，按暗解析）"
    assert "label: '主题：跟随系统'" not in text, "旧的「主题：跟随系统」期望行要退场"
    assert "['跟随系统', 'moon']" in text, "T006 S3 的图标行要改成：跟随系统 → 'moon'"
    assert "['跟随系统', 'monitor']" not in text, "旧的 'monitor' 形状名要从 S3 图标行退场"
    assert "useResolvedTheme.ts" in text, "T006 D14 要对 src/shell/useResolvedTheme.ts 豁免「不能用 matchMedia」"
    assert "为 T069" in text, "D14 的 docstring 要注明这是站主 2026-11-20 为 T069 放开的"
    assert "触发钮名称随偏好变" not in text, "T006 的 D05 docstring 口径要改成随实际生效的主题变"
    assert "随实际生效的主题变" in text, "T006 的 D05 docstring 要用新口径（随实际生效的主题变）"
    assert "主题三态图标" not in text, "T006 的 S3 docstring 不再是「主题三态图标」"
    assert "暗亮两态" in text, "T006 的 S3 docstring 要写明主题图标暗亮两态"


def test_s05_gate012_and_pkg_titlebar_compat():
    """S05 / D07、D08：T012 门禁 :3088 的期望值与包内 shell-titlebar 测试的期望/标题按「兼容性」改到位；
    过渡用例本身不退役。"""
    need_file(GATE012_REL)
    text12 = read_rel(GATE012_REL)
    assert "toBe('主题：暗')" in text12, "T012 的过渡用例里跟随系统的期望要改成「主题：暗」"
    assert "toBe('主题：跟随系统')" not in text12, "T012 的旧期望「主题：跟随系统」要退场"
    need_file(PKG_TITLEBAR_TEST_REL)
    pkg = read_rel(PKG_TITLEBAR_TEST_REL)
    assert "getByLabelText('主题：暗')" in pkg, "shell-titlebar 测试里跟随系统的期望要改成「主题：暗」"
    assert "getByLabelText('主题：跟随系统')" not in pkg, "shell-titlebar 测试的旧期望要退场"
    assert "触发钮名称随实际生效的主题变" in pkg, "shell-titlebar 测试的 it 标题要改成随实际生效的主题变"


def test_s06_new_pkg_tests():
    """S06 / D09：执行端的新包内测试在位——shell-resolved-theme.test.tsx（文件内装假 matchMedia、
    有用例）与 live-readers.test.ts 里带新文案的 pollJob 用例。"""
    need_file(PKG_THEME_TEST_REL)
    hook_test = read_rel(PKG_THEME_TEST_REL)
    assert re.search(r"^\s*it\(", hook_test, re.M), "shell-resolved-theme.test.tsx 里至少要有一个用例"
    assert "matchMedia" in hook_test, "shell-resolved-theme.test.tsx 要在文件内装假 matchMedia"
    need_file(PKG_READERS_TEST_REL)
    readers_test = read_rel(PKG_READERS_TEST_REL)
    assert INVALID_BODY_MESSAGE in readers_test, \
        "live-readers.test.ts 的 pollJob 新用例要钉住新文案"


# ---------------------------------------------------------------------------
# Vitest 探针一：标题栏主题触发钮按实际生效的暗/亮显示（渲染级，照 T063 门禁探针的写法）
# ---------------------------------------------------------------------------

VITEST_PROBE_TITLEBAR = r'''// T069 门禁探针一：标题栏主题触发钮显示实际生效的暗/亮；跟随系统按 (prefers-color-scheme: light)
// 解析并订阅其变化（合同 t069-desktop-titlebar-theme-poll.v1 的 Behavior contract）。
// 假 matchMedia 只装在本文件里（vi.stubGlobal），afterEach 里还原。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { TitleBar } from '../src/shell/TitleBar';
import { MoonIcon, SunIcon } from '../src/icons/frame';

function mountBar(theme: 'dark' | 'light' | 'system') {
  return render(<TitleBar theme={theme} onThemeChange={() => {}} repoName="demo-repo" />);
}

function rerenderBar(out: { rerender: (node: any) => void }, theme: 'dark' | 'light' | 'system') {
  out.rerender(<TitleBar theme={theme} onThemeChange={() => {}} repoName="demo-repo" />);
}

function themeTrigger(): HTMLButtonElement {
  const hit = (Array.from(document.querySelectorAll('button')) as HTMLButtonElement[])
    .filter((b) => (b.getAttribute('aria-label') || '').indexOf('主题：') === 0)[0];
  expect(hit, '找不到主题触发钮').toBeTruthy();
  return hit as HTMLButtonElement;
}

function iconHtmlOf(node: ParentNode): string {
  const svg = node.querySelector('svg');
  expect(svg, '触发钮里应有图标').toBeTruthy();
  return (svg as SVGElement).outerHTML;
}

function refIconHtml(Icon: any): string {
  const out = render(<Icon width={16} height={16} />);
  const html = iconHtmlOf(out.container);
  out.unmount();
  return html;
}

// 打开主题菜单，取带勾那一项的文字（菜单仍按**偏好**带勾，不按实际生效）。
function checkedMenuLabel(): string {
  const menu = document.querySelector('[role="menu"]');
  expect(menu, '主题菜单应开着').toBeTruthy();
  const checked = (menu as HTMLElement).querySelector('[aria-checked="true"]');
  expect(checked, '菜单里应有一项带勾').toBeTruthy();
  return ((checked as HTMLElement).textContent || '').replace(/\s+/g, '');
}

// 假 matchMedia：按 query 缓存同一个媒体查询对象（订阅退订要成对），matches 可改，
// change 监听记账；legacy 时只有老式 addListener（合同：没有 addEventListener 就按不可用）。
function installMedia(initial: boolean, opts?: { legacy?: boolean; throwOnCall?: boolean }) {
  const state = { matches: initial, calls: 0, queries: [] as string[] };
  const listeners = new Set<() => void>();
  const legacy = new Set<() => void>();
  const cache = new Map<string, any>();
  const media: any = (query: string) => {
    if (opts && opts.throwOnCall) throw new Error('matchMedia 抛错');
    state.calls += 1;
    state.queries.push(query);
    if (!cache.has(query)) {
      const mql: any = {
        media: query,
        get matches() { return state.matches; },
      };
      if (opts && opts.legacy) {
        mql.addListener = (fn: () => void) => { legacy.add(fn); };
        mql.removeListener = (fn: () => void) => { legacy.delete(fn); };
      } else {
        mql.addEventListener = (type: string, fn: () => void) => { if (type === 'change') listeners.add(fn); };
        mql.removeEventListener = (type: string, fn: () => void) => { if (type === 'change') listeners.delete(fn); };
      }
      cache.set(query, mql);
    }
    return cache.get(query);
  };
  return {
    state,
    media,
    listenerCount: () => listeners.size + legacy.size,
    setMatches(next: boolean) {
      state.matches = next;
      act(() => {
        for (const fn of Array.from(listeners)) fn({ matches: next });
      });
    },
  };
}

beforeEach(() => { window.location.hash = ''; });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('标题栏主题触发钮：实际生效的暗/亮', () => {
  it('跟随系统 + 系统亮：名称「主题：亮」、图标是 SunIcon；菜单里带勾的仍是「跟随系统」', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('system');
    expect(m.state.queries.length, '跟随系统要查媒体查询').toBeGreaterThan(0);
    expect(m.state.queries.every((q) => q === '(prefers-color-scheme: light)'), '查的媒体查询串').toBe(true);
    const trigger = themeTrigger();
    expect(trigger.getAttribute('aria-label')).toBe('主题：亮');
    expect(iconHtmlOf(trigger)).toBe(refIconHtml(SunIcon));
    fireEvent.click(trigger);
    expect(checkedMenuLabel()).toBe('跟随系统');
    r.unmount();
  });

  it('跟随系统 + 系统暗：名称「主题：暗」、图标是 MoonIcon', () => {
    const m = installMedia(false);
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('system');
    const trigger = themeTrigger();
    expect(trigger.getAttribute('aria-label')).toBe('主题：暗');
    expect(iconHtmlOf(trigger)).toBe(refIconHtml(MoonIcon));
    fireEvent.click(trigger);
    expect(checkedMenuLabel()).toBe('跟随系统');
    r.unmount();
  });

  it('跟随系统时系统亮→暗→亮：名称与图标跟着变；菜单里带勾的仍是「跟随系统」', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('system');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：亮');
    m.setMatches(false);
    expect(themeTrigger().getAttribute('aria-label'), '系统切到暗后').toBe('主题：暗');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(MoonIcon));
    m.setMatches(true);
    expect(themeTrigger().getAttribute('aria-label'), '系统切回亮后').toBe('主题：亮');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(SunIcon));
    fireEvent.click(themeTrigger());
    expect(checkedMenuLabel()).toBe('跟随系统');
    r.unmount();
  });

  it('偏好从跟随系统改成暗/亮：退订（监听归零），显示按偏好、与系统当前亮暗无关', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('system');
    expect(m.listenerCount(), '跟随系统时应有一条 change 监听').toBe(1);
    rerenderBar(r, 'dark');
    expect(m.listenerCount(), '偏好改成暗要退订').toBe(0);
    expect(themeTrigger().getAttribute('aria-label'), '系统仍是亮，但偏好是暗').toBe('主题：暗');
    rerenderBar(r, 'light');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：亮');
    expect(m.listenerCount()).toBe(0);
    r.unmount();
  });

  it('偏好一开始就是暗或亮：全程不订阅媒体查询', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('dark');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    rerenderBar(r, 'light');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：亮');
    expect(m.listenerCount(), '偏好是暗/亮时不 add').toBe(0);
    r.unmount();
  });

  it('卸载时退订，之后系统再变不再更新', () => {
    const m = installMedia(false);
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('system');
    expect(m.listenerCount()).toBe(1);
    r.unmount();
    expect(m.listenerCount(), '卸载后监听应归零').toBe(0);
    m.setMatches(true);
  });

  it('切到跟随系统的那一帧就读到当时的 matches；同一偏好 rerender 不重新订阅', () => {
    const m = installMedia(true);
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('dark');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    rerenderBar(r, 'system');
    expect(themeTrigger().getAttribute('aria-label'), '切到跟随系统的第一帧就是亮（matches=true）').toBe('主题：亮');
    expect(m.listenerCount()).toBe(1);
    rerenderBar(r, 'system');
    expect(m.listenerCount(), '同一偏好重复渲染不重复订阅').toBe(1);
    r.unmount();
  });

  it('没有可调用的 matchMedia：跟随系统按暗，不抛错', () => {
    vi.stubGlobal('matchMedia', undefined);
    const r = mountBar('system');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    expect(iconHtmlOf(themeTrigger())).toBe(refIconHtml(MoonIcon));
    r.unmount();
  });

  it('matchMedia 调用抛错：跟随系统按暗，不把异常抛给调用方', () => {
    const m = installMedia(true, { throwOnCall: true });
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('system');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    r.unmount();
  });

  it('媒体查询对象没有 addEventListener（老式 API）：按不可用——跟随系统按暗、不订阅、不抛错', () => {
    const m = installMedia(true, { legacy: true });
    vi.stubGlobal('matchMedia', m.media);
    const r = mountBar('system');
    expect(themeTrigger().getAttribute('aria-label')).toBe('主题：暗');
    expect(m.listenerCount(), '没有 addEventListener 就不该经 addListener 订阅').toBe(0);
    r.unmount();
  });
});
'''


# ---------------------------------------------------------------------------
# Vitest 探针二：pollJob 的 200 正文不是作业对象 → 固定失败信封收尾（照 live-readers.test.ts 的写法）
# ---------------------------------------------------------------------------

VITEST_PROBE_POLL = r'''// T069 门禁探针二：pollJob 收到 HTTP 200 但正文不是作业对象（null / 没有 state 的对象 /
// state 不是字符串）时立即交回固定失败信封并停止；state 是未知字符串照旧 1000 毫秒后再查；
// 非 200 照旧立即停（合同 t069-desktop-titlebar-theme-poll.v1 的 Behavior contract）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchLogs } from '../src/pages/readonly2/common-readers';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

interface RawReply { status: number; body: unknown; }
interface Scenario { create?: RawReply | Error; polls?: Array<RawReply | Error>; }

const log = { getRaw: [] as Array<{ path: string; query?: unknown; timeout?: number }> };
let scenario: Scenario = {};

const fakeClient = {
  get(): Promise<never> { return Promise.reject(new Error('探针不应调用 client.get')); },
  post(): Promise<never> { return Promise.reject(new Error('探针不应调用 client.post')); },
  postRaw(): Promise<RawReply> { return next(scenario.create); },
  getRaw(path: string, query?: unknown, timeoutSeconds?: number): Promise<RawReply> {
    log.getRaw.push({ path, query, timeout: timeoutSeconds });
    const polls = scenario.polls ?? [];
    return next(polls.length > 0 ? polls.shift() : undefined);
  },
};

function next(reply: RawReply | Error | undefined): Promise<RawReply> {
  if (reply instanceof Error) return Promise.reject(reply);
  if (!reply) return Promise.reject(new Error('脚本里没有更多的回应'));
  return Promise.resolve(reply);
}

function envelopeOf(messages: string[]): unknown {
  return { ok: false, exit_code: null, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}

function jobOf(state: unknown, envelope: unknown, id = 'j1'): unknown {
  return { id, kind: 'search', state, reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope };
}

async function drain(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

function inject(step: Scenario): void { scenario = step; }

beforeEach(() => {
  log.getRaw.length = 0;
  window.location.hash = '';
  setLiveClientForTests(fakeClient as unknown as LiveClient);
  vi.useFakeTimers();
});

afterEach(() => {
  setLiveClientForTests(undefined);
  vi.useRealTimers();
  window.location.hash = '';
});

const FAILED_ENVELOPE = {
  ok: false,
  exit_code: null,
  data: null,
  output: [],
  messages: ['ERROR: 检索作业的查询回应不合法'],
  command: ['logs', 'search', 'q1', '--max', '3'],
  elapsed_ms: 0,
};

describe('pollJob：200 的正文不是作业对象 → 固定失败信封收尾', () => {
  it('正文是 null：交回「ERROR: 检索作业的查询回应不合法」，不再查、计时器归零', async () => {
    inject({ create: { status: 201, body: jobOf('queued', null) }, polls: [{ status: 200, body: null }] });
    const pending = searchLogs('q1', null, 3);
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual(FAILED_ENVELOPE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(log.getRaw.length, '不合法收尾后不再发查询').toBe(1);
    expect(vi.getTimerCount(), '不合法收尾后没有挂着的计时器').toBe(0);
  });

  it('正文是没有 state 键的对象（合成信封）：同样收尾', async () => {
    inject({
      create: { status: 201, body: jobOf('queued', null) },
      polls: [{ status: 200, body: envelopeOf(['ERROR: 服务返回 HTTP 200']) }],
    });
    const pending = searchLogs('q1', null, 3);
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual(FAILED_ENVELOPE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(log.getRaw.length).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('正文的 state 不是字符串（数字 5）：同样收尾', async () => {
    inject({ create: { status: 201, body: jobOf('queued', null) }, polls: [{ status: 200, body: jobOf(5, null) }] });
    const pending = searchLogs('q1', null, 3);
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual(FAILED_ENVELOPE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(log.getRaw.length).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('state 是未知字符串（running）照旧 1000 毫秒后再查；下一次正文不合法照样立即收尾', async () => {
    inject({
      create: { status: 201, body: jobOf('queued', null) },
      polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: [] }],
    });
    const pending = searchLogs('q1', null, 3);
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(log.getRaw.length, '未知 state 之后应照旧再查').toBe(1);
    expect(vi.getTimerCount(), '再查仍排 1000 毫秒').toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual(FAILED_ENVELOPE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(log.getRaw.length, '不合法收尾后不再发查询').toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('非 200 照旧立即停：404 的 messages 仍取回应信封那一句', async () => {
    inject({
      create: { status: 201, body: jobOf('queued', null) },
      polls: [{ status: 404, body: envelopeOf(['ERROR: 没有这个作业']) }],
    });
    const pending = searchLogs('q1', null, 3);
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({
      ok: false,
      exit_code: null,
      data: null,
      output: [],
      messages: ['ERROR: 没有这个作业'],
      command: ['logs', 'search', 'q1', '--max', '3'],
      elapsed_ms: 0,
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(log.getRaw.length).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
'''


# ---------------------------------------------------------------------------
# 会话级夹具：npm 流水线 + Vitest 探针（照 T057/T060/T063 门禁的写法；候选里还没有本片标记时不调 npm）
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
        self.status_before = None
        self.status_after = None
        self.digests_before = {}
        self.digests_after = {}
        self.stopped_reason = ""
        self.probe_files = {}
        self.probe_skipped = {}
        self.gate_probe_left = None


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


def t069_marker_present():
    """候选里是否已有 T069 的标记（新钩子文件、TitleBar 引钩子、pollJob 新文案）：没有就不起 npm（T042 的教训）。"""
    marks = {}
    hook = REPO_ROOT / HOOK_REL
    marks[HOOK_REL] = hook.is_file() and "export" in _read(hook)
    marks[TITLEBAR_REL] = (REPO_ROOT / TITLEBAR_REL).is_file() and "useResolvedTheme" in read_rel(TITLEBAR_REL)
    marks[READERS_REL] = (REPO_ROOT / READERS_REL).is_file() and INVALID_BODY_MESSAGE in read_rel(READERS_REL)
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")

# G01 的超时是 600s：夹具总预算压在 580s 以内（照 T057/T060/T063 门禁）
PIPELINE_BUDGET = 580
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 150}

#: 探针 key → （探针源码，落地文件名的后缀，要用的仓库文件）
PROBES = {
    "titlebar": ("VITEST_PROBE_TITLEBAR", ".test.tsx", (HOOK_REL, TITLEBAR_REL)),
    "poll": ("VITEST_PROBE_POLL", ".test.ts", (READERS_REL,)),
}


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t069_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T069 的标记（" + "、".join(missing) +
                       "），没有东西可测，未调用 npm；候选把钩子、TitleBar 接线与 pollJob 收尾都放进去之后，"
                       "流水线才会运行 npm ci、Vitest 与探针")
        return pipe
    npm = shutil.which("npm")
    node = shutil.which("node")
    if not npm or not node:
        pipe.reason = f"找不到 npm 或 node（shutil.which：npm={npm}，node={node}）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.status_before = git_status_set()
    pipe.digests_before = {name: file_digest(WEB / name) for name in WATCHED}

    def run_step(name, argv, label=None):
        remaining = deadline - time.monotonic()
        if remaining <= 5:
            pipe.stopped_reason = f"{label or name} 之前整体预算 {PIPELINE_BUDGET}s 已用完，未运行"
            return None
        timeout = min(STEP_CAPS[name], remaining)
        code, timed_out, out, seconds = run_capture(argv, WEB, timeout, env)
        step = Step(label or name, argv, code, timed_out, out, seconds)
        pipe.steps[label or name] = step
        return step

    probe_dir = WEB / "gate-probe"
    written = []
    try:
        # 依赖已在（执行端 Setup 装过）就不重装：省下的时间留给 Vitest 与探针。
        if (WEB / "node_modules" / "vitest").is_dir():
            pipe.steps["npm ci"] = Step("npm ci", [], 0, False, "node_modules 已在，未重装依赖", 0.0)
        else:
            ci = run_step("npm ci", [npm, "ci"])
            if ci is not None and ci.code != 0:
                run_step("npm ci --offline", [npm, "ci", "--offline"])
        ci_ok = any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0
                    for k in ("npm ci", "npm ci --offline"))
        if ci_ok:
            run_step("npm test", [npm, "test"])
            if pipe.steps.get("npm test") is not None and pipe.steps["npm test"].code == 0:
                for key, (source_name, suffix, needed) in PROBES.items():
                    missing = [rel for rel in needed if not (REPO_ROOT / rel).is_file()]
                    if missing:
                        pipe.probe_skipped[key] = f"探针 {key} 要用的文件不存在，未运行：{missing}"
                        continue
                    uid = uuid.uuid4().hex[:12]
                    name = f"probe-{uid}-t069-{key}{suffix}"
                    probe_dir.mkdir(exist_ok=True)
                    path = probe_dir / name
                    written.append(path)
                    path.write_text(globals()[source_name], encoding="utf-8", newline="\n")
                    pipe.probe_files[key] = name
                    run_step("probe", [npm, "test", "--", f"gate-probe/{name}"], label=f"probe:{key}")
        else:
            pipe.stopped_reason = "npm ci（含 --offline 兑底）失败，后续步骤未运行"
    finally:
        for path in written:
            try:
                path.unlink()
            except FileNotFoundError:
                pass
        try:
            probe_dir.rmdir()
        except OSError:
            pass
        pipe.gate_probe_left = probe_dir.exists()
        pipe.status_after = git_status_set()
        pipe.digests_after = {name: file_digest(WEB / name) for name in WATCHED}
    return pipe


def assert_step_ok(pipe, name):
    assert pipe.ran, pipe.reason
    step = pipe.steps.get(name)
    assert step is not None, f"{name} 未运行：{pipe.stopped_reason or '前置步骤失败'}"
    assert step.code == 0, (
        f"{name} 退出码 {step.code}{'（超时被杀）' if step.timed_out else ''}，用时 {step.seconds:.0f}s"
        f"\n--- 输出尾部 ---\n{step.tail}")
    return step


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


def assert_probe_ok(pipe, key):
    """探针 key 在候选上全部通过：退出码 0、输出里有探针文件名、通过数不少于 it( 行数、没有失败跳过待办。"""
    assert pipe.ran, pipe.reason
    assert key not in pipe.probe_skipped, pipe.probe_skipped[key]
    step = assert_step_ok(pipe, f"probe:{key}")
    name = pipe.probe_files.get(key)
    assert name and name in step.out.replace("\\", "/"), \
        f"探针输出里没有探针文件名，可能没被 Vitest 选中：\n{step.tail}"
    want = probe_count(globals()[PROBES[key][0]])
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与 Vitest 探针
# ---------------------------------------------------------------------------

def test_q1_pipeline_steps_pass(pipeline):
    """Q1 / V01：npm 依赖（已在就跳过重装）、npm test 全绿（含执行端两份新测试与全部既有测试）
    都退出 0；依赖文件一个字节没动；gate-probe/ 没有留下。"""
    assert any(pipeline.steps.get(k) is not None and pipeline.steps[k].code == 0
               for k in ("npm ci", "npm ci --offline")), \
        f"npm ci（含 --offline 兑底）未成功：{pipeline.stopped_reason or pipeline.reason}"
    step = assert_step_ok(pipeline, "npm test")
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m, f"npm test 输出里没有通过计数：\n{step.tail}"
    assert int(m.group(1)) > 0
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), \
        f"npm test 有失败、跳过或待办的用例：\n{step.tail}"
    assert pipeline.digests_before == pipeline.digests_after, \
        "npm 流水线不许改动 desktop/web/package.json 与 package-lock.json"
    assert not pipeline.gate_probe_left, "gate-probe/ 目录在探针后应清掉"


def test_q2_worktree_unchanged_by_pipeline(pipeline):
    """Q2（守卫）：流水线与探针前后 git status 相同；gate-probe/ 没有留下。"""
    assert pipeline.ran, pipeline.reason
    assert pipeline.status_before is not None and pipeline.status_after is not None
    appeared = sorted(pipeline.status_after - pipeline.status_before)
    gone = sorted(pipeline.status_before - pipeline.status_after)
    assert not appeared and not gone, f"git status 前后不同：新增 {appeared[:20]}，消失 {gone[:20]}"


def test_d01_titlebar_probe(pipeline):
    """D01、D02 / D10：探针一——跟随系统按 (prefers-color-scheme: light) 解析（亮暗两态、系统切换跟着变、
    首帧不过时、同偏好不重复订阅）、偏好改暗/亮或卸载退订、暗/亮全程不订阅、无 matchMedia / 抛错 /
    老式媒体查询对象都按暗不抛错；菜单带勾仍按偏好。"""
    assert_probe_ok(pipeline, "titlebar")


def test_d02_poll_probe(pipeline):
    """D04 / D10：探针二——200 正文为 null / 没有 state 的对象 / state 不是字符串时立即交回
    「ERROR: 检索作业的查询回应不合法」的固定失败信封并不再查；未知 state 照旧 1000 毫秒后再查；
    非 200 照旧立即停。"""
    assert_probe_ok(pipeline, "poll")
