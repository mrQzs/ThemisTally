"""T082 战前门禁：对话框与抽屉的初始焦点不落在页头关闭钮上（合同 t082-desktop-overlay-initial-focus.v2，基线 b839eeae——
useOverlayFocus.ts 仍取 getFocusable(root) 的第一个元素，也就是页头的「关闭（Esc）」IconButton；Dialog.tsx 与 Drawer.tsx 的关闭钮
没有 data-overlay-close，Drawer 的根没有 tabIndex，四份前端用例还是旧口径）。

被测对象（合同「Behavior contract」）：

- 标记：Dialog.tsx 与 Drawer.tsx 的页头关闭钮 ``<IconButton …>`` 上直接写 ``data-overlay-close=""``，经 IconButton 的 rest 落到
  真实 button 上；关闭钮的 aria-label 仍是「关闭（Esc）」。
- 初始焦点（useOverlayFocus）：getFocusable(root) 里第一个不带标记的元素；一个都不剩时落根。同步聚焦、记 opener、还焦点、
  依赖 ``[open, rootRef]`` 照旧。
- Drawer 的根补 ``tabIndex={-1}``：框内只有关闭钮时焦点落在根上；根不进可聚焦列表。
- 关闭钮仍可经 Tab 到达（Dialog 走焦点陷阱、Drawer 仍在可聚焦列表里）；提示浮出后第一下 Esc 只收提示、第二下才关；
  关闭后焦点回打开前的元素。
- 四份前端用例（dialog.test.tsx、drawer.test.tsx、readonly2-plugins.test.tsx、readonly2-history.test.tsx）五处旧口径改写，既有用例保留：
  插件抽屉那条断言的是打开那一下的具体元素（底栏「重新核对」），不写「去掉关闭钮后的可聚焦列表第一个」；
  历史抽屉「焦点与 Esc 同 D05」那条只在等提示之前插一行 closeBtn().focus()，其余不动。

基线上这些都不成立，所以失败落在「记号不在／旧说法还在／流水线没跑」这类断言上，不是收集失败：
模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数和夹具里。
前端流水线（npm 依赖、Vitest、探针）放在 ``pipeline`` 会话级夹具里：全量 pytest 默认跳过用到它的用例
（点名运行本文件才跑）；候选里还没有本片的标记时夹具不调 npm（照 T074、T078 门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：S01 useOverlayFocus.ts；S02 Dialog.tsx；S03 Drawer.tsx；
  S04 dialog.test.tsx；S05 drawer.test.tsx；S06 readonly2-plugins.test.tsx；S07 readonly2-history.test.tsx。
- 流水线断言（``test_q*``／``test_d*``）：npm test 全绿、依赖文件不动、探针目录不留；两份 Vitest 探针——
  ``dialog``（标记、三种落点、推进 1 秒一下 Esc、焦点陷阱与逐层 Esc、还焦点）、``drawer``（同上，另钉根的 tabindex=-1）。

只钉合同写明的部分：合同没钉死的新注释文案不逐字比对（只查注释里不再把「第一个可聚焦元素」单独当成落点）；
focusable.ts、IconButton.tsx、Tooltip.tsx 等禁改文件由调度器的范围检查管，这里不按字节冻结。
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

FOCUS_HOOK_REL = "desktop/web/src/components/overlay/useOverlayFocus.ts"
DIALOG_REL = "desktop/web/src/components/Dialog.tsx"
DRAWER_REL = "desktop/web/src/components/Drawer.tsx"
DIALOG_TEST_REL = "desktop/web/tests/dialog.test.tsx"
DRAWER_TEST_REL = "desktop/web/tests/drawer.test.tsx"
PLUGINS_TEST_REL = "desktop/web/tests/readonly2-plugins.test.tsx"
HISTORY_TEST_REL = "desktop/web/tests/readonly2-history.test.tsx"

# 合同逐字定名：属性 data-overlay-close、值空字符串；关闭钮的名称不变
MARKER = "data-overlay-close"
CLOSE_LABEL = "关闭（Esc）"
# 代码里「按标记判断一个元素」的写法：hasAttribute('data-overlay-close')、dataset.overlayClose、[data-overlay-close]（可带取值）选择器
MARKER_TESTS = (r"hasAttribute\(\s*['\"]data-overlay-close['\"]\s*\)", r"dataset\.overlayClose",
                r"\[\s*data-overlay-close(?:[~|^$*]?=[^\]\n]*)?\]")
# 注释里再单独写「第一个可聚焦元素」就是旧规则；新说法至少提到跳过关闭钮（或标记）之一
OLD_RULE = "第一个可聚焦元素"
NEW_RULE_HINTS = ("关闭钮", "关闭", MARKER, "跳过")

# 基线 b839eeae 上四份前端用例里 it( 的条数（dialog 7、drawer 4、readonly2-plugins 11、readonly2-history 11）：既有用例一条不许删
DIALOG_IT_BASE = 7
DRAWER_IT_BASE = 4
PLUGINS_IT_BASE = 11
HISTORY_IT_BASE = 11
# 合同第六节点名的两条用例（按标题找正文）
PLUGINS_OPEN_TITLE = "Enter 打开"
PLUGINS_TIP_TITLE = "关闭钮的提示出现后"
HISTORY_FOCUS_TITLE = "焦点与 Esc 同 D05：提示出现后第一次 Esc 只关提示；焦点在抽屉外 Esc 不关、点抽屉外不关"
# 下面几组正则只认语句的形状（空白、单双引号、expect 的说明文字都不钉）
# expect(document.activeElement …) 到断言方法之前
ACTIVE = r"expect\(\s*document\.activeElement\s*(?:,[^()\n]*)?\)\s*"
# 「打开抽屉」那条用例里依次出现的断言（合同第六节：断言打开那一下的具体元素）
PLUGINS_OPEN_STEPS = (
    ("焦点在抽屉元素内", r"\.contains\(\s*document\.activeElement\s*\)"),
    ("不是页头关闭钮", ACTIVE + r"\.not\.toBe\(\s*closeBtn\(\)\s*\)"),
    ("等于底栏「重新核对」（buttonByText(…, '重新核对')）",
     ACTIVE + r"\.toBe\(\s*buttonByText\(\s*[\w$]+\s*,\s*[\"']重新核对[\"']\s*\)\s*\)"),
    ("那一发 Esc 发在 document.activeElement 上", r"fireEvent\.keyDown\(\s*document\.activeElement"),
    ("关闭后焦点回触发行", ACTIVE + r"\.toBe\(\s*rs\[0\]\s*\)"),
)
PLUGINS_OPEN_FORBIDDEN = (
    ("焦点在页头关闭钮上", ACTIVE + r"\.toBe\(\s*closeBtn\(\)\s*\)"),
    ("「去掉关闭钮后的可聚焦列表第一个」（打开之后正文渲染出来，列表第一个已不是焦点所在的那个）",
     ACTIVE + r"\.toBe\(\s*(?!rs\[\s*0\s*\]\s*\))[^;\n]*\[\s*0\s*\]\s*\)"),
)
# 「提示浮出后逐层 Esc」的两条用例（readonly2-plugins 与 readonly2-history）共有的语句
FOCUS_CLOSE_FIRST = r"act\(\(\)\s*=>\s*\{\s*closeBtn\(\)\.focus\(\)\s*;\s*\}\s*\)\s*;"
WAIT_TIP = r"act\(\(\)\s*=>\s*\{\s*vi\.advanceTimersByTime\(400\)\s*;\s*\}\s*\)\s*;"
TIP_QUERY = r"querySelector\(\s*[\"']?\[\s*role\s*=\s*[\"']?tooltip[\"']?\s*\]\s*[\"']?\s*\)"
ESC_ON_CLOSE = r"fireEvent\.keyDown\(\s*closeBtn\(\)\s*,\s*\{\s*key:\s*[\"']Escape[\"']\s*,?\s*\}\s*\)"
# 提示「已消失」那一行里不许夹着 .not（否则 .not.toBeNull() 也会被当成 toBeNull）
TIP_GONE = TIP_QUERY + r"(?:(?!\.not\b)[^;\n])*\.toBeNull\(\)"
LAYERED_ESC_STEPS = (
    ("提示浮出（role=tooltip 的元素 not.toBeNull）", TIP_QUERY + r"[^;\n]*\.not\.toBeNull\(\)"),
    ("第一下 Esc 发在关闭钮上", ESC_ON_CLOSE),
    ("第一下 Esc 后提示消失", TIP_GONE),
    ("第一下 Esc 不关抽屉", r"expect\(\s*dialog\(\)\s*(?:,[^()\n]*)?\)\s*\.not\.toBeNull\(\)"),
    ("第二下 Esc 发在关闭钮上", ESC_ON_CLOSE),
    ("第二下 Esc 才关抽屉", r"expect\(\s*dialog\(\)\s*(?:,[^()\n]*)?\)\s*\.toBeNull\(\)"),
)
# 合同第五节要补的用例：(A) 三种落点各一条、(B) 推进 1 秒后一下 Esc、(C) 关闭钮仍可经 Tab 到达与逐层 Esc
NEW_CASES = 5
# 既有用例的标题片段：一条不许删、不许改口径
DIALOG_KEPT = ("焦点陷阱", "Esc 调一次 onClose、消失、焦点回触发按钮", "关闭钮关闭并还焦点；点遮罩不关闭",
               "卸载时也把焦点还给打开前的元素")
DRAWER_KEPT = ("不困焦点", "Esc 关闭并还焦点；点抽屉外不关闭")
# 用例文件里不许出现的：跳过、独占、待办、预期失败
TEST_FILE_FORBIDDEN = (r"\.skip\s*\(", r"\.only\s*\(", r"\.todo\s*\(", r"\bxit\s*\(", r"\bxdescribe\s*\(")


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在。基线上到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return rel


def code_and_comments(text):
    """按行分成代码与整行注释（// 开头）；每行去掉首尾空白。"""
    code, comments = [], []
    for line in text.splitlines():
        stripped = line.strip()
        (comments if stripped.startswith("//") else code).append(stripped)
    return "\n".join(code), "\n".join(comments)


def flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return re.sub(r"\s+", "", text.replace("'", '"'))


def jsx_open_tag(text, at):
    """text[at:] 以 ``<Name`` 开头：返回这个 JSX 开标签（到花括号深度为 0 的 ``>`` 或 ``/>`` 为止，跳过字符串）；找不到给空串。"""
    depth, i, n = 0, at, len(text)
    while i < n:
        c = text[i]
        if c in "'\"":
            end = text.find(c, i + 1)
            i = n if end < 0 else end + 1
            continue
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
        elif c == ">" and depth == 0:
            return text[at:i + 1]
        i += 1
    return ""


def tag_with(text, piece, before):
    """含 piece（如 role="dialog"）的那个 JSX 开标签：从 piece 之前最近的 before 起算。找不到给空串。"""
    at = text.find(piece)
    if at < 0:
        return ""
    start = text.rfind(before, 0, at)
    return jsx_open_tag(text, start) if start >= 0 else ""


def has_marker(tag):
    """合同钉死的写法 data-overlay-close=""（单引号同样认，属性之间可有空白）。"""
    return MARKER + '=""' in flat(tag)


def stale_rule_comments(text):
    """注释里仍把「第一个可聚焦元素」单独当成落点的行（没提跳过关闭钮）：旧规则的说法。"""
    _, comments = code_and_comments(text)
    return [line for line in comments.splitlines()
            if OLD_RULE in line and not any(hint in line for hint in NEW_RULE_HINTS)]


def it_region(text, title):
    """标题含 title 的第一条 it( 的正文：从 it( 那一行起，到下一条用例（其后第一条缩进不大于它、非空的行）之前。找不到给空串。"""
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if re.match(r"^\s*it\(", line) and title in line:
            indent = len(line) - len(line.lstrip())
            end = len(lines)
            for j in range(i + 1, len(lines)):
                nxt = lines[j]
                if nxt.strip() and len(nxt) - len(nxt.lstrip()) <= indent:
                    end = j
                    break
            return "\n".join(lines[i:end])
    return ""


def in_order(text, steps):
    """steps 是 (说明, 正则) 的序列：按先后次序逐个在 text 里出现（每个都从前一个匹配的结尾之后找起）。
    返回第一处对不上的说明；全对上给空串。"""
    pos = 0
    for what, pattern in steps:
        found = re.compile(pattern, re.S).search(text, pos)
        if not found:
            return what
        pos = found.end()
    return ""


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_use_overlay_focus():
    """S01 / D01、D05（合同第二节「初始焦点规则」）：useOverlayFocus 仍用 getFocusable(root)，代码里按 data-overlay-close 判断并跳过页头关闭钮
    （hasAttribute／dataset／属性选择器都认；先 filter 还是取到后再判不钉写法，落点由探针在真实组件上证明）；
    不靠 aria-label 或可见文字认关闭钮；同步聚焦（没有 rAF／setTimeout）、记 opener、清理时还焦点、依赖 [open, rootRef] 一个字不动；
    注释里不再把「第一个可聚焦元素」单独当成落点。"""
    text = read_rel(need_file(FOCUS_HOOK_REL))
    code, _ = code_and_comments(text)
    squeezed = flat(code)
    problems = []
    if not any(re.search(pattern, code) for pattern in MARKER_TESTS):
        problems.append("useOverlayFocus 的代码里应按 data-overlay-close 判断并跳过页头关闭钮"
                        "（hasAttribute('data-overlay-close')、dataset.overlayClose 或 [data-overlay-close] 选择器；不只是注释里提到）")
    for word in ("aria-label", CLOSE_LABEL):
        if word in code:
            problems.append(f"识别不靠可见文字或 aria-label：useOverlayFocus 的代码里不该出现 {word}")
    for piece, what in (("getFocusable(root)", "仍用 getFocusable(root) 取可聚焦列表"),
                        ("[open,rootRef]", "effect 的依赖仍是 [open, rootRef]"),
                        ("openerRef.current=document.activeElement", "打开时仍记下打开前的焦点"),
                        ("opener.focus()", "清理时仍把焦点还给打开前的元素")):
        if flat(piece) not in squeezed:
            problems.append(what)
    for word in ("requestAnimationFrame", "setTimeout", "setInterval"):
        if re.search(r"\b" + word + r"\b", code):
            problems.append(f"同步聚焦照旧：useOverlayFocus 的代码里不该有 {word}")
    stale = stale_rule_comments(text)
    if stale:
        problems.append("注释里仍把「第一个可聚焦元素」单独当成落点：" + "；".join(stale[:3]))
    fail_if(problems, "初始焦点规则（S01）")


def test_s02_dialog_marker():
    """S02 / D01、D05（合同第一节「标记属性」）：Dialog.tsx 的页头关闭钮 <IconButton …> 上直接写 data-overlay-close=""（值是空字符串，
    不另包一层元素），label 仍是「关闭（Esc）」；根 div（role="dialog"）仍带 tabIndex={-1}；注释里不再把「第一个可聚焦元素」单独当成落点。"""
    text = read_rel(need_file(DIALOG_REL))
    code, _ = code_and_comments(text)
    problems = []
    count = code.count("<IconButton")
    if count != 1:
        problems.append(f"Dialog.tsx 里应只有页头这一枚 <IconButton …>（现在是 {count} 处）")
    else:
        tag = jsx_open_tag(code, code.find("<IconButton"))
        if not has_marker(tag):
            problems.append('Dialog 的页头关闭钮 <IconButton …> 上应直接写 data-overlay-close=""')
        if f'label="{CLOSE_LABEL}"' not in tag and f"label='{CLOSE_LABEL}'" not in tag:
            problems.append("关闭钮的 label 应仍是「关闭（Esc）」（识别不靠 aria-label，名称不变）")
    root = tag_with(code, 'role="dialog"', "<div")
    if "tabIndex={-1}" not in flat(root):
        problems.append('Dialog 的根 div（role="dialog"）应仍带 tabIndex={-1}')
    stale = stale_rule_comments(text)
    if stale:
        problems.append("注释里仍把「第一个可聚焦元素」单独当成落点：" + "；".join(stale[:3]))
    fail_if(problems, "Dialog 的标记（S02）")


def test_s03_drawer_root_and_marker():
    """S03 / D05、D06（合同第一节与第三节）：Drawer.tsx 的页头关闭钮 <IconButton …> 上直接写 data-overlay-close=""，label 不变；
    根 div（role="dialog"）补了 tabIndex={-1}（与 Dialog 的根一致：框内只有关闭钮时焦点才落得了根）；
    注释里不再把「第一个可聚焦元素」单独当成落点。"""
    text = read_rel(need_file(DRAWER_REL))
    code, _ = code_and_comments(text)
    problems = []
    count = code.count("<IconButton")
    if count != 1:
        problems.append(f"Drawer.tsx 里应只有页头这一枚 <IconButton …>（现在是 {count} 处）")
    else:
        tag = jsx_open_tag(code, code.find("<IconButton"))
        if not has_marker(tag):
            problems.append('Drawer 的页头关闭钮 <IconButton …> 上应直接写 data-overlay-close=""')
        if f'label="{CLOSE_LABEL}"' not in tag and f"label='{CLOSE_LABEL}'" not in tag:
            problems.append("关闭钮的 label 应仍是「关闭（Esc）」（识别不靠 aria-label，名称不变）")
    root = tag_with(code, 'role="dialog"', "<div")
    if "tabIndex={-1}" not in flat(root):
        problems.append('Drawer 的根 div（role="dialog"）应补 tabIndex={-1}')
    stale = stale_rule_comments(text)
    if stale:
        problems.append("注释里仍把「第一个可聚焦元素」单独当成落点：" + "；".join(stale[:3]))
    fail_if(problems, "Drawer 的标记与根（S03）")


def _test_file_problems(rel, kept, base, extra):
    """前端用例文件共用的检查，返回 (原文, 去空白的代码, 问题清单)：既有用例还在、it( 不少于「基线条数 base + 本片新补 extra」、
    没有 skip／only／todo／预期失败。"""
    text = read_rel(need_file(rel))
    code, _ = code_and_comments(text)
    squeezed = flat(code)
    problems = []
    for title in kept:
        if title not in text:
            problems.append(f"既有用例应保留：{title}")
    got = len(re.findall(r"^\s*it\(", code, re.M))
    if got < base + extra:
        problems.append(f"it( 应不少于 {base + extra} 条（基线 {base} 条，另补 {extra} 条）；现在是 {got} 条")
    for pattern in TEST_FILE_FORBIDDEN:
        if re.search(pattern, code):
            problems.append(f"用例文件里不许出现 {pattern}")
    return text, squeezed, problems


def _has_tooltip_query(text):
    return '[role="tooltip"]' in text or "[role='tooltip']" in text


def test_s04_dialog_tests():
    """S04 / D01–D04、D07（合同第五节与第六节）：dialog.test.tsx 里旧口径「打开时焦点进框内第一个可聚焦元素」已改写；
    既有四条用例（焦点陷阱、Esc 还焦点、关闭钮关闭、卸载还焦点）还在；补齐 (A)(B)(C) 至少五条新用例，代码里有
    推进 1000ms（B）、推进 400ms 等关闭钮的提示与 role="tooltip"（C）、Tab 回到的关闭钮带 data-overlay-close（C）。"""
    text, squeezed, problems = _test_file_problems(DIALOG_TEST_REL, DIALOG_KEPT, DIALOG_IT_BASE, NEW_CASES)
    if "打开时焦点进框内第一个可聚焦元素" in text:
        problems.append("旧口径「打开时焦点进框内第一个可聚焦元素」应改写成落在正文第一个输入框（不是页头关闭钮）")
    for token, what in (("advanceTimersByTime(1000)", "(B)：打开后推进 1 秒再发 Esc"),
                        ("advanceTimersByTime(400)", "(C)：推进 400ms 等关闭钮的提示"),
                        (MARKER, "(C)：Tab 回到的页头关闭钮带 data-overlay-close")):
        if token not in squeezed:
            problems.append(f"dialog.test.tsx 的代码里应有 {what}（找不到 {token}）")
    if not _has_tooltip_query(squeezed):
        problems.append("(C)：应按 role=\"tooltip\" 认关闭钮浮出的提示")
    fail_if(problems, "dialog.test.tsx（S04）")


def test_s05_drawer_tests():
    """S05 / D01–D04、D06、D07（合同第五节与第六节）：drawer.test.tsx 里旧口径「打开时焦点进抽屉第一个可聚焦元素」已改写；
    既有两条用例（不困焦点、Esc 还焦点）还在；补齐 (A)(B)(C) 至少五条新用例，代码里有推进 1000ms（B）、
    推进 400ms 与 role=\"tooltip\"（C）。"""
    text, squeezed, problems = _test_file_problems(DRAWER_TEST_REL, DRAWER_KEPT, DRAWER_IT_BASE, NEW_CASES)
    if "打开时焦点进抽屉第一个可聚焦元素" in text:
        problems.append("旧口径「打开时焦点进抽屉第一个可聚焦元素」应改写成落在正文第一个输入框（不是页头关闭钮）")
    for token, what in (("advanceTimersByTime(1000)", "(B)：打开后推进 1 秒再发 Esc"),
                        ("advanceTimersByTime(400)", "(C)：推进 400ms 等关闭钮的提示")):
        if token not in squeezed:
            problems.append(f"drawer.test.tsx 的代码里应有 {what}（找不到 {token}）")
    if not _has_tooltip_query(squeezed):
        problems.append('(C)：应按 role="tooltip" 认关闭钮浮出的提示')
    fail_if(problems, "drawer.test.tsx（S05）")


def test_s06_plugins_tests():
    """S06 / D07（合同第六节）：readonly2-plugins.test.tsx 里「打开后焦点在关闭钮」的标题与断言已改写——打开抽屉那条断言的是打开那一下的
    具体元素：焦点在抽屉元素内、不是关闭钮、等于底栏「重新核对」（buttonByText(d, '重新核对')），不写「去掉关闭钮后的可聚焦列表第一个」；
    那一发 Esc 发在 document.activeElement 上，焦点回触发行照旧。「关闭钮的提示出现后…」那条先显式 closeBtn().focus() 再等提示，
    逐层 Esc 的断言照旧；既有用例一条不删，没有 skip／only／todo。"""
    text, _, problems = _test_file_problems(PLUGINS_TEST_REL, (), PLUGINS_IT_BASE, 0)
    if "打开后焦点在关闭钮" in text:
        problems.append("用例标题里的「打开后焦点在关闭钮」应改写成「打开后焦点在抽屉内且不是关闭钮」")
    opened = it_region(text, PLUGINS_OPEN_TITLE)
    if not opened:
        problems.append(f"找不到「{PLUGINS_OPEN_TITLE}」那条用例（既有用例不许删）")
    else:
        missing = in_order(opened, PLUGINS_OPEN_STEPS)
        if missing:
            problems.append(f"「Enter 打开」那条用例里应有：{missing}")
        for what, pattern in PLUGINS_OPEN_FORBIDDEN:
            if re.search(pattern, opened):
                problems.append(f"「Enter 打开」那条用例里不该再断言：{what}")
    tip = it_region(text, PLUGINS_TIP_TITLE)
    if not tip:
        problems.append(f"找不到「{PLUGINS_TIP_TITLE}」那条用例（既有用例不许删）")
    else:
        missing = in_order(tip, (("等提示之前先显式把焦点移到关闭钮（不再依赖初始焦点）", FOCUS_CLOSE_FIRST),
                                 ("推进 400ms 等提示", WAIT_TIP))
                           + LAYERED_ESC_STEPS + (("关闭后焦点回触发行", ACTIVE + r"\.toBe\(\s*rs\[0\]\s*\)"),))
        if missing:
            problems.append(f"「关闭钮的提示出现后…」那条用例里应有：{missing}")
    fail_if(problems, "readonly2-plugins.test.tsx（S06）")


def test_s07_history_tests():
    """S07 / D07（合同第六节第五处）：readonly2-history.test.tsx 的「焦点与 Esc 同 D05…」那条标题不改，只在 const d = await open(5) 之后、
    推进 400ms 之前插一行 act(() => { closeBtn().focus(); })（提示仍靠关闭钮获得焦点才浮出）；之后的断言照旧（提示出现、第一下 Esc 只收提示、
    第一下不关抽屉、第二下才关）。用例条数不减，没有 skip／only／todo。"""
    text, _, problems = _test_file_problems(HISTORY_TEST_REL, (HISTORY_FOCUS_TITLE,), HISTORY_IT_BASE, 0)
    focus = it_region(text, "焦点与 Esc 同 D05")
    if focus:
        missing = in_order(focus, (("打开 #5 的差异抽屉", r"const\s+d\s*=\s*await\s+open\(5\)\s*;"),
                                   ("等提示之前先显式把焦点移到关闭钮", FOCUS_CLOSE_FIRST),
                                   ("推进 400ms 等提示", WAIT_TIP)) + LAYERED_ESC_STEPS)
        if missing:
            problems.append(f"「焦点与 Esc 同 D05…」那条用例里应有：{missing}")
    fail_if(problems, "readonly2-history.test.tsx（S07）")


# ---------------------------------------------------------------------------
# Vitest 探针：由夹具写进 desktop/web/gate-probe/（Vitest 的 include 覆盖它），跑完即删。
# 只测 Dialog / Drawer 组件本身（不挂页面），后面的片改页面不影响它；每个探针文件自带它用到的辅助函数。
# ---------------------------------------------------------------------------

PROBE_DIALOG = r'''
// T082 门禁探针（Dialog）：由 tests/test_gate_t082_baseline.py 写进 gate-probe/，跑完即删。
import { useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog } from '../src/components/Dialog';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

// 与 src/components/overlay/focusable.ts 同一套选择器：关闭钮必须仍在这个列表里
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), '
  + 'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const focusables = (root: Element) => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
  .filter((el) => !el.hasAttribute('hidden') && !el.hasAttribute('disabled'));
const box = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const active = () => document.activeElement as HTMLElement | null;
const marked = (root: Element) => Array.from(root.querySelectorAll('[data-overlay-close]'));
const byText = (root: Element, label: string) => Array.from(root.querySelectorAll('button'))
  .find((b) => (b.textContent || '').trim() === label) as HTMLButtonElement | undefined;

type Shape = 'input' | 'footer' | 'close-only';
const FOOTER = (<><button type="button">取消</button><button type="button">确定</button></>);
function Harness({ onClose, shape }: { onClose: () => void; shape: Shape }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" id="t" onClick={() => setOpen(true)}>打开</button>
      <Dialog open={open} onClose={() => { onClose(); setOpen(false); }} title="确认操作"
        footer={shape === 'close-only' ? undefined : FOOTER}>
        <p>正文</p>
        {shape === 'input' && <input aria-label="名称" />}
      </Dialog>
    </div>
  );
}
function openBox(shape: Shape) {
  const onClose = vi.fn();
  const r = render(<Harness onClose={onClose} shape={shape} />);
  const trigger = r.container.querySelector('#t') as HTMLButtonElement;
  act(() => { trigger.focus(); });
  fireEvent.click(trigger);
  const root = box();
  expect(root, '对话框应已打开').not.toBeNull();
  return { trigger, onClose, root: root as HTMLElement };
}

describe('T082 门禁探针：Dialog', () => {
  it('标记：框内带 data-overlay-close 的元素只有页头关闭钮这一枚 button，值是空字符串，名称仍是「关闭（Esc）」', () => {
    const { root } = openBox('input');
    const marks = marked(root);
    expect(marks.length, '框内带标记的元素应恰好一个').toBe(1);
    const close = marks[0];
    expect(close.tagName, '标记落在真实的 button 上（IconButton 的 rest 透传）').toBe('BUTTON');
    expect(close.getAttribute('data-overlay-close'), '标记的值应是空字符串').toBe('');
    expect(close.getAttribute('aria-label'), '识别不靠 aria-label：名称照旧').toBe('关闭（Esc）');
    const byLabel = Array.from(root.querySelectorAll('[aria-label="关闭（Esc）"]'));
    expect(byLabel.length, '框内只有这一枚关闭钮').toBe(1);
    expect(byLabel[0]).toBe(close);
    expect(focusables(root)[0], '关闭钮在 DOM 次序上仍排第一（焦点陷阱的首元素不变）').toBe(close);
  });

  it('落点一：正文有输入框时，打开后焦点在该输入框上（不是页头关闭钮，也不是框的根）', () => {
    const { root } = openBox('input');
    const input = root.querySelector('input[aria-label="名称"]') as HTMLInputElement;
    expect(input, '夹具：框内应有正文输入框').toBeTruthy();
    expect(active()).toBe(input);
  });

  it('落点二：框内没有正文可聚焦元素、只有底栏按钮时，打开后焦点在底栏第一个按钮「取消」上', () => {
    const { root } = openBox('footer');
    expect(root.querySelector('input'), '夹具：正文没有输入框').toBeNull();
    const cancel = byText(root, '取消');
    expect(cancel, '夹具：底栏应有「取消」').toBeTruthy();
    expect(active()).toBe(cancel);
  });

  it('落点三：框内除关闭钮外没有可聚焦元素时，打开后焦点在框的根上', () => {
    const { root } = openBox('close-only');
    const list = focusables(root);
    expect(list.length, '夹具：框内只有关闭钮这一个可聚焦元素').toBe(1);
    expect(list[0].getAttribute('aria-label')).toBe('关闭（Esc）');
    expect(active()).toBe(root);
  });

  it('推进 1 秒后在当前焦点元素上发一次 Esc 就关：框消失、onClose 恰好一次、焦点回触发按钮', () => {
    const { trigger, onClose } = openBox('input');
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(document.querySelector('[role="dialog"]'), '提示延迟（400ms）过后一下 Esc 就该关').toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(active()).toBe(trigger);
  });

  it('焦点陷阱照旧：末元素 Tab 回到页头关闭钮；提示浮出后第一下 Esc 只收提示、第二下才关框，焦点回触发按钮', () => {
    const { trigger, onClose, root } = openBox('input');
    const list = focusables(root);
    const close = list[0];
    expect(list.map((el) => el.tagName), '可聚焦列表：关闭钮、正文输入框、取消、确定')
      .toEqual(['BUTTON', 'INPUT', 'BUTTON', 'BUTTON']);
    expect(close.hasAttribute('data-overlay-close'), '列表第一个是带标记的页头关闭钮').toBe(true);
    const last = list[list.length - 1];
    act(() => { last.focus(); });
    expect(fireEvent.keyDown(last, { key: 'Tab' }), '末元素 Tab 被焦点陷阱拦下').toBe(false);
    expect(active()).toBe(close);
    act(() => { vi.advanceTimersByTime(400); });
    const tip = document.querySelector('[role="tooltip"]');
    expect(tip, '400ms 后关闭钮的提示浮出').not.toBeNull();
    const tipId = close.getAttribute('aria-describedby');
    expect(tipId, '关闭钮的提示挂在它自己的 aria-describedby 上').toBeTruthy();
    expect(document.getElementById(tipId as string)).toBe(tip);
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(document.querySelector('[role="tooltip"]'), '第一下 Esc 只收提示').toBeNull();
    expect(box(), '第一下 Esc 不关框').not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(box(), '第二下 Esc 才关框').toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(active()).toBe(trigger);
  });

  it('点关闭钮照旧关闭，并把焦点还给打开前的触发按钮', () => {
    const { trigger, onClose, root } = openBox('close-only');
    const close = root.querySelector('[aria-label="关闭（Esc）"]') as HTMLButtonElement;
    act(() => { close.focus(); });
    fireEvent.click(close);
    expect(box()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(active()).toBe(trigger);
  });
});
'''

PROBE_DRAWER = r'''
// T082 门禁探针（Drawer）：由 tests/test_gate_t082_baseline.py 写进 gate-probe/，跑完即删。
import { useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Drawer } from '../src/components/Drawer';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

// 与 src/components/overlay/focusable.ts 同一套选择器：关闭钮必须仍在这个列表里
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), '
  + 'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const focusables = (root: Element) => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
  .filter((el) => !el.hasAttribute('hidden') && !el.hasAttribute('disabled'));
const box = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const active = () => document.activeElement as HTMLElement | null;
const marked = (root: Element) => Array.from(root.querySelectorAll('[data-overlay-close]'));
const byText = (root: Element, label: string) => Array.from(root.querySelectorAll('button'))
  .find((b) => (b.textContent || '').trim() === label) as HTMLButtonElement | undefined;
const closeOf = (root: Element) => root.querySelector('[aria-label="关闭（Esc）"]') as HTMLButtonElement;

type Shape = 'input' | 'footer' | 'close-only';
const FOOTER = (<><button type="button">取消</button><button type="button">确定</button></>);
function Harness({ onClose, shape }: { onClose: () => void; shape: Shape }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" id="t" onClick={() => setOpen(true)}>打开</button>
      <Drawer open={open} onClose={() => { onClose(); setOpen(false); }} title="详情"
        footer={shape === 'close-only' ? undefined : FOOTER}>
        <p>说明</p>
        {shape === 'input' && <input aria-label="备注" />}
      </Drawer>
    </div>
  );
}
function openBox(shape: Shape) {
  const onClose = vi.fn();
  const r = render(<Harness onClose={onClose} shape={shape} />);
  const trigger = r.container.querySelector('#t') as HTMLButtonElement;
  act(() => { trigger.focus(); });
  fireEvent.click(trigger);
  const root = box();
  expect(root, '抽屉应已打开').not.toBeNull();
  return { trigger, onClose, root: root as HTMLElement };
}

describe('T082 门禁探针：Drawer', () => {
  it('标记：框内带 data-overlay-close 的元素只有页头关闭钮这一枚 button，值是空字符串，名称仍是「关闭（Esc）」', () => {
    const { root } = openBox('input');
    const marks = marked(root);
    expect(marks.length, '框内带标记的元素应恰好一个').toBe(1);
    const close = marks[0];
    expect(close.tagName, '标记落在真实的 button 上（IconButton 的 rest 透传）').toBe('BUTTON');
    expect(close.getAttribute('data-overlay-close'), '标记的值应是空字符串').toBe('');
    expect(close.getAttribute('aria-label'), '识别不靠 aria-label：名称照旧').toBe('关闭（Esc）');
    const byLabel = Array.from(root.querySelectorAll('[aria-label="关闭（Esc）"]'));
    expect(byLabel.length, '框内只有这一枚关闭钮').toBe(1);
    expect(byLabel[0]).toBe(close);
    expect(focusables(root)[0], '关闭钮在 DOM 次序上仍排第一').toBe(close);
  });

  it('落点一：正文有输入框时，打开后焦点在该输入框上（不是页头关闭钮，也不是抽屉的根）', () => {
    const { root } = openBox('input');
    const input = root.querySelector('input[aria-label="备注"]') as HTMLInputElement;
    expect(input, '夹具：抽屉内应有正文输入框').toBeTruthy();
    expect(active()).toBe(input);
  });

  it('落点二：框内没有正文可聚焦元素、只有底栏按钮时，打开后焦点在底栏第一个按钮「取消」上', () => {
    const { root } = openBox('footer');
    expect(root.querySelector('input'), '夹具：正文没有输入框').toBeNull();
    const cancel = byText(root, '取消');
    expect(cancel, '夹具：底栏应有「取消」').toBeTruthy();
    expect(active()).toBe(cancel);
  });

  it('落点三：框内除关闭钮外没有可聚焦元素时，打开后焦点在抽屉的根上；根带 tabindex=-1 且不进可聚焦列表', () => {
    const { root } = openBox('close-only');
    const list = focusables(root);
    expect(list.length, '夹具：框内只有关闭钮这一个可聚焦元素').toBe(1);
    expect(list[0].getAttribute('aria-label')).toBe('关闭（Esc）');
    expect(root.getAttribute('tabindex'), '抽屉的根带 tabIndex=-1（没有它 focus() 是空操作）').toBe('-1');
    expect(active()).toBe(root);
  });

  it('推进 1 秒后在当前焦点元素上发一次 Esc 就关：抽屉消失、onClose 恰好一次、焦点回触发按钮', () => {
    const { trigger, onClose } = openBox('input');
    act(() => { vi.advanceTimersByTime(1000); });
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(document.querySelector('[role="dialog"]'), '提示延迟（400ms）过后一下 Esc 就该关').toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(active()).toBe(trigger);
  });

  it('抽屉不困焦点、关闭钮仍在可聚焦列表里：代码聚焦它，提示浮出后第一下 Esc 只收提示、第二下才关抽屉，焦点回触发按钮', () => {
    const { trigger, onClose, root } = openBox('input');
    const list = focusables(root);
    const close = closeOf(root);
    expect(list.map((el) => el.tagName), '可聚焦列表：关闭钮、正文输入框、取消、确定')
      .toEqual(['BUTTON', 'INPUT', 'BUTTON', 'BUTTON']);
    expect(list.includes(close), '关闭钮仍在可聚焦列表里（Tab 到得了）').toBe(true);
    expect(list[0], '关闭钮在 DOM 次序上仍排第一').toBe(close);
    const last = list[list.length - 1];
    act(() => { last.focus(); });
    expect(fireEvent.keyDown(last, { key: 'Tab' }), '抽屉不困焦点：末元素 Tab 不被拦').toBe(true);
    act(() => { close.focus(); });
    expect(active()).toBe(close);
    act(() => { vi.advanceTimersByTime(400); });
    const tip = document.querySelector('[role="tooltip"]');
    expect(tip, '400ms 后关闭钮的提示浮出').not.toBeNull();
    const tipId = close.getAttribute('aria-describedby');
    expect(tipId, '关闭钮的提示挂在它自己的 aria-describedby 上').toBeTruthy();
    expect(document.getElementById(tipId as string)).toBe(tip);
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(document.querySelector('[role="tooltip"]'), '第一下 Esc 只收提示').toBeNull();
    expect(box(), '第一下 Esc 不关抽屉').not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(box(), '第二下 Esc 才关抽屉').toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(active()).toBe(trigger);
  });

  it('点关闭钮照旧关闭，并把焦点还给打开前的触发按钮', () => {
    const { trigger, onClose, root } = openBox('close-only');
    const close = closeOf(root);
    act(() => { close.focus(); });
    fireEvent.click(close);
    expect(box()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(active()).toBe(trigger);
  });
});
'''

PROBES = {"dialog": "PROBE_DIALOG", "drawer": "PROBE_DRAWER"}

# ---------------------------------------------------------------------------
# 会话级夹具 pipeline：npm 依赖、npm test（V01）、两份 Vitest 探针
# G01 的超时是 600s：夹具总预算压在 580s 以内（照 T074、T078 门禁）
# ---------------------------------------------------------------------------

PIPELINE_BUDGET = 580
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 120}
WATCHED = ("package.json", "package-lock.json")
_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


class Pipeline:
    def __init__(self):
        self.ran = False
        self.reason = ""
        self.steps = {}
        self.digests_before = {}
        self.digests_after = {}
        self.stopped_reason = ""
        self.probe_files = {}
        self.gate_probe_left = None


class Step:
    def __init__(self, argv, code, timed_out, out, seconds):
        self.argv = argv
        self.code = code
        self.timed_out = timed_out
        self.out = _ANSI.sub("", out)
        self.seconds = seconds

    @property
    def tail(self):
        return "\n".join(self.out.splitlines()[-160:])[-16000:]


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
    env.update({"CI": "true", "NO_COLOR": "1", "npm_config_fund": "false", "npm_config_audit": "false",
                "npm_config_update_notifier": "false"})
    env.pop("FORCE_COLOR", None)
    return env


def file_digest(path):
    path = Path(path)
    if not path.is_file():
        return None
    return hashlib.sha256(path.read_bytes()).hexdigest()


def t082_marker_present():
    """Dialog.tsx 与 Drawer.tsx 里都有了 data-overlay-close 才算候选带着本片的东西。"""
    marks = {}
    for rel in (DIALOG_REL, DRAWER_REL):
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and MARKER in path.read_text(encoding="utf-8")
    return all(marks.values()), marks


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t082_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T082 的标记（" + "、".join(missing) + " 里没有 data-overlay-close），没有东西可测，未调用 npm；"
                       "候选把标记写到 Dialog 与 Drawer 的页头关闭钮上之后，流水线才会运行 npm ci、Vitest 与探针")
        return pipe
    npm = shutil.which("npm")
    if not npm:
        pipe.reason = "找不到 npm（shutil.which）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.digests_before = {name: file_digest(WEB / name) for name in WATCHED}

    def run_step(name, argv, cwd, label=None):
        remaining = deadline - time.monotonic()
        if remaining <= 5:
            pipe.stopped_reason = f"{label or name} 之前整体预算 {PIPELINE_BUDGET}s 已用完，未运行"
            return None
        code, timed_out, out, seconds = run_capture(argv, cwd, min(STEP_CAPS[name], remaining), env)
        step = Step(argv, code, timed_out, out, seconds)
        pipe.steps[label or name] = step
        return step

    probe_dir = WEB / "gate-probe"
    written = []
    try:
        # 依赖已在（执行端 Setup 装过）就不重装：省下的时间留给 Vitest 与探针。
        if (WEB / "node_modules" / "vitest").is_dir():
            pipe.steps["npm ci"] = Step([], 0, False, "node_modules 已在，未重装依赖", 0.0)
        else:
            ci = run_step("npm ci", [npm, "ci"], WEB)
            if ci is not None and ci.code != 0:
                run_step("npm ci --offline", [npm, "ci", "--offline"], WEB)
        ci_ok = any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0
                    for k in ("npm ci", "npm ci --offline"))
        if not ci_ok:
            pipe.stopped_reason = "npm ci（含 --offline 兜底）失败，前端后续步骤未运行"
        else:
            # npm test 没全绿时探针照跑：探针把落点、Esc、还焦点逐条摆出来，报告里好定位是哪一条不成立
            if run_step("npm test", [npm, "test"], WEB) is None:
                pipe.stopped_reason = pipe.stopped_reason or "npm test 未运行"
            for key, source_name in PROBES.items():
                name = f"probe-{uuid.uuid4().hex[:12]}-t082-{key}.test.tsx"
                probe_dir.mkdir(exist_ok=True)
                path = probe_dir / name
                written.append(path)
                path.write_text(globals()[source_name], encoding="utf-8", newline="\n")
                pipe.probe_files[key] = name
                run_step("probe", [npm, "test", "--", f"gate-probe/{name}"], WEB, label=f"probe:{key}")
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


def assert_probe_ok(pipe, key):
    """探针 key 在候选上全部通过：退出码 0、输出里有探针文件名、通过数不少于探针里的 it( 条数（从探针源码数出来）、没有失败跳过待办。"""
    assert pipe.ran, pipe.reason
    step = assert_step_ok(pipe, f"probe:{key}")
    name = pipe.probe_files.get(key)
    assert name and name in step.out.replace("\\", "/"), \
        f"探针输出里没有探针文件名，可能没被 Vitest 选中：\n{step.tail}"
    want = len(re.findall(r"^\s*it\(", globals()[PROBES[key]], re.M))
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与探针
# ---------------------------------------------------------------------------

def test_q1_npm_test_green(pipeline):
    """Q1 / V01（D01–D07 的证据）：npm 依赖（已在就不重装）、npm test 全绿（含执行端改写的四份用例与全部既有用例）都退出 0；
    没有失败、跳过、待办；package.json 与 package-lock.json 一个字节没动；gate-probe/ 没有留下。"""
    assert any(pipeline.steps.get(k) is not None and pipeline.steps[k].code == 0
               for k in ("npm ci", "npm ci --offline")), \
        f"npm ci（含 --offline 兜底）未成功：{pipeline.stopped_reason or pipeline.reason}"
    step = assert_step_ok(pipeline, "npm test")
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m, f"npm test 输出里没有通过计数：\n{step.tail}"
    assert int(m.group(1)) > 0
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"npm test 有失败、跳过或待办的用例：\n{step.tail}"
    assert pipeline.digests_before == pipeline.digests_after, "npm 流水线不许改动 desktop/web/package.json 与 package-lock.json"
    assert not pipeline.gate_probe_left, "gate-probe/ 目录在探针后应清掉"


def test_d01_dialog_probe(pipeline):
    """D01–D05：探针一——Dialog 的标记（只有页头关闭钮这一枚 button 带 data-overlay-close=""，名称不变，仍排可聚焦列表第一）、
    三种落点（正文输入框／底栏「取消」／框的根）、推进 1 秒后在当前焦点元素上一下 Esc 就关并还焦点、
    焦点陷阱把末元素的 Tab 送回关闭钮且提示浮出后第一下 Esc 只收提示、点关闭钮还焦点。
    基线上标记、三种落点、推进 1 秒一下 Esc 这五条都红。"""
    assert_probe_ok(pipeline, "dialog")


def test_d02_drawer_probe(pipeline):
    """D01–D06：探针二——Drawer 的同上各项，另钉根带 tabindex=-1、框内只有关闭钮时焦点落在根上，
    以及抽屉不困焦点、关闭钮仍在可聚焦列表里（代码聚焦后第一下 Esc 只收提示、第二下才关）。
    基线上标记、三种落点（根没有 tabindex，落不了根）、推进 1 秒一下 Esc 这五条都红。"""
    assert_probe_ok(pipeline, "drawer")
