"""T078 战前门禁：键盘快捷键与窗口缩放（合同 t078-desktop-shortcuts-zoom.v1，基线 c7a5616858——
desktop/shell/src/zoom.js、pageReload.ts、ShortcutHelp.tsx、shell-keyboard.test.tsx 都不存在，
shortcuts.ts 只认 Ctrl+数字与逗号，PageFrame 没有登记，App.tsx 没有说明框，两个搜索框没有 aria-keyshortcuts）。

被测对象（合同「Behavior contract」）：

- 外壳缩放：desktop/shell/src/zoom.js 的 ZOOM_STEPS 与 nextZoomFactor 八条规则；main.js 在 guardedWindow 体内接 before-input-event。
- 前端快捷键：shortcuts.ts 的 Ctrl+R、Alt+←、Ctrl+F、? 四组；pageReload.ts 登记处；PageFrame 登记 reload。
- 说明框：ShortcutHelp.tsx 的 15 行；App.tsx 的 helpOpen 接线。
- 查找框标记：TaskListView.tsx 与 logs-SearchPanel.tsx 各加 aria-keyshortcuts="Control+F"。

基线上这些都不存在，所以失败落在「文件不存在／记号不在」与「流水线没跑」这类断言上，不是收集失败：
模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。
前端流水线（npm 依赖、Vitest、探针）放在 ``pipeline`` 会话级夹具里：全量 pytest 默认跳过用到它的用例
（点名运行本文件才跑）；候选里还没有本片的标记时夹具不调 npm（照 T074 门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：S01 zoom.js；S02 main.js 接线；S03 package.json 与 zoom.test.js；
  S04 pageReload.ts；S05 PageFrame.tsx；S06 shortcuts.ts；S07 App.tsx；S08 ShortcutHelp.tsx；S09 两个搜索框；
  S10 执行端两份新测试在位且干净。
- 流水线断言（``test_q*``／``test_d*``）：npm test 全绿、依赖文件不动；node 探针打在 zoom.js 上；
  两份 Vitest 探针——``keyboard``（登记处与四组快捷键、说明框组件）、``app``（App 接线、两个页面的查找框）。

行为面的断言只钉合同写明的部分；合同没写清的（登记的 reload 抛错时的返回值、说明框各行 value 的逐字文案）
不写断言，列在交付信「下游须知」里。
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
SHELL = REPO_ROOT / "desktop" / "shell"

ZOOM_REL = "desktop/shell/src/zoom.js"
ZOOM_TEST_REL = "desktop/shell/tests/zoom.test.js"
PKG_REL = "desktop/shell/package.json"
MAIN_REL = "desktop/shell/main.js"
RELOAD_REL = "desktop/web/src/shell/pageReload.ts"
SHORTCUTS_REL = "desktop/web/src/shell/shortcuts.ts"
FRAME_REL = "desktop/web/src/shell/PageFrame.tsx"
HELP_REL = "desktop/web/src/shell/ShortcutHelp.tsx"
APP_REL = "desktop/web/src/App.tsx"
TASKS_REL = "desktop/web/src/pages/tasks/TaskListView.tsx"
SEARCH_REL = "desktop/web/src/pages/readonly2/logs-SearchPanel.tsx"
KEYBOARD_TEST_REL = "desktop/web/tests/shell-keyboard.test.tsx"

# 合同逐字写死的片段
ZOOM_EXPORT = "module.exports = { ZOOM_STEPS, nextZoomFactor }"
ZOOM_STEPS = [0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0]
RELOAD_EXPORTS = ("export function registerPageReload(fn: () => void | Promise<void>): () => void",
                  "export function reloadCurrentPage(): boolean")
HELP_ROWS = (("Ctrl+R", "刷新当前页"), ("Ctrl+F", "在当前页查找"), ("Alt+←", "返回上一页"),
             ("?", "显示快捷键说明"), ("Ctrl+加号 / Ctrl+减号 / Ctrl+0", "缩放"))
PKG_KEEP = {"name": "themistally-desktop-shell", "private": True, "version": "1.0.0", "type": "commonjs",
            "main": "main.js", "scripts.start": "electron .", "devDependencies": {"electron": "44.9.0"}}

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_TS_COMMENT = re.compile(r"(?<![:'\"]`)//[^\n]*|/\*.*?\*/", re.S)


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
    return rel


def strip_js_comments(text):
    return _TS_COMMENT.sub("", text)


def _squash(text):
    return re.sub(r"\s+", "", text)


def _flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return _squash(text.replace("'", '"'))


def _match_bracket(text, open_at):
    """open_at 处是 '(' 或 '{'：返回与之配平的闭括号下标；配不上回 -1。跳过注释与字符串。"""
    close_for = {"(": ")", "{": "}"}
    stack = []
    i = open_at
    n = len(text)
    while i < n:
        c = text[i]
        if c == "/" and text[i + 1:i + 2] == "/":
            i = text.find("\n", i)
            i = n if i < 0 else i + 1
            continue
        if c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            continue
        if c in "({":
            stack.append(close_for[c])
        elif c in ")}":
            if not stack or stack[-1] != c:
                return -1
            stack.pop()
            if not stack:
                return i
        i += 1
    return -1


def _call_span(text, token):
    """token 形如 "contents.on("：返回第一次调用（含括号）的文本；找不到给空串。"""
    at = text.find(token)
    if at < 0:
        return ""
    end = _match_bracket(text, at + len(token) - 1)
    return text[at:end + 1] if end >= 0 else ""


def _function_body(text, header):
    """header 形如 "function guardedWindow("：返回整个函数（参数表与函数体）的文本；找不到给空串。
    函数头那一对括号只是参数表，函数体要从它后面那对花括号算（照 t061 S09 的分法）。"""
    at = text.find(header)
    if at < 0:
        return ""
    params_end = _match_bracket(text, at + len(header) - 1)
    brace = text.find("{", params_end + 1) if params_end >= 0 else -1
    end = _match_bracket(text, brace) if brace >= 0 else -1
    return text[at:end + 1] if end >= 0 else ""


def _find_calls(text, token, first_arg=None):
    """token 形如 "contents.on("：返回每一处调用 (起始下标, 调用文本) 的列表；first_arg 给了就只认第一个实参
    是这个字符串的调用（单双引号都认：合同的钉死写法用单引号，main.js 现有风格是双引号）。"""
    found = []
    at = text.find(token)
    while at >= 0:
        end = _match_bracket(text, at + len(token) - 1)
        span = text[at:end + 1] if end >= 0 else ""
        if first_arg is None or _flat(span).startswith(_flat(token) + '"' + first_arg):
            found.append((at, span))
        at = text.find(token, at + 1)
    return found


def _pkg_get(pkg, dotted):
    """按点路径取 package.json 里的值（如 scripts.start），取不到给 None。"""
    value = pkg
    for part in dotted.split("."):
        if not isinstance(value, dict):
            return None
        value = value.get(part)
    return value


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def t078_marker_present():
    """候选里是否已有本片的标记（新模块与五处接线）：没有就不起 npm（T042 的教训）。"""
    marks = {}
    for rel, needle in ((ZOOM_REL, "nextZoomFactor"), (MAIN_REL, "nextZoomFactor"), (RELOAD_REL, "registerPageReload"),
                        (SHORTCUTS_REL, "ArrowLeft"), (APP_REL, "setHelpOpen"), (HELP_REL, "ShortcutHelp"),
                        (FRAME_REL, "registerPageReload")):
        path = REPO_ROOT / rel
        marks[rel] = bool(path.is_file() and needle in _read(path))
    return all(marks.values()), marks


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_zoom_module():
    """S01 / D01、D02（合同「外壳缩放」）：src/zoom.js 在位，导出逐字，ZOOM_STEPS 八档，纯函数、不 require electron，
    连注释都不出现 t025 S03 扫的那串词。"""
    need_file(ZOOM_REL)
    text = read_rel(ZOOM_REL)
    code = strip_js_comments(text)
    problems = []
    if _flat(ZOOM_EXPORT) not in _flat(code):
        problems.append("zoom.js 应逐字导出 module.exports = { ZOOM_STEPS, nextZoomFactor }")
    if _flat("[0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0]") not in _flat(code):
        problems.append("ZOOM_STEPS 应逐字为 [0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0]")
    if re.search(r"require\s*\(\s*['\"]electron['\"]", text):
        problems.append("zoom.js 不许 require electron")
    for pattern in (r"persist\s*:", r"shell\s*:\s*true", r"\bfetch\s*\(", r"net\s*\.\s*request", r"autoUpdater",
                    r"crashReporter",
                    r"\b(?:writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|unlink|unlinkSync|rename|"
                    r"renameSync|createWriteStream|rmSync|rmdirSync)\s*\("):
        if re.search(pattern, text):
            problems.append(f"zoom.js 连注释都不许出现 {pattern}")
    fail_if(problems, "缩放纯函数模块（S01）")


def test_s02_main_wiring():
    """S02 / D03（合同「main.js 接线」）：顶层 require、guardedWindow 体内的监听、先判 null 再 preventDefault、
    getZoomFactor／setZoomFactor；guardedWindow( 仍恰好五处、new BrowserWindow 仍一处、空菜单保留、不接 zoom-changed。"""
    need_file(MAIN_REL)
    text = read_rel(MAIN_REL)
    code = strip_js_comments(text)
    problems = []
    if _flat("const { nextZoomFactor } = require('./src/zoom.js');") not in _flat(code):
        problems.append("main.js 顶层应有 const { nextZoomFactor } = require('./src/zoom.js');")
    # 函数头那一对括号只是参数表：要的是整个函数（函数体在里面），不然监听永远找不到
    body = _function_body(code, "function guardedWindow(")
    if not body:
        problems.append("main.js 应有 function guardedWindow(…) {…}")
    else:
        hits = _find_calls(body, "contents.on(", "before-input-event")
        if not hits:
            problems.append("guardedWindow 函数体内应有 contents.on('before-input-event', (event, input) => {…})")
        else:
            listener_at, listener = hits[0]
            flat = _flat(listener)
            for piece in ("nextZoomFactor(input,contents.getZoomFactor())", "if(next===null)return;", "event.preventDefault()",
                          "contents.setZoomFactor(next)"):
                if piece not in flat:
                    problems.append(f"监听里应含片段「{piece}」")
            order = [flat.find(p) for p in ("nextZoomFactor(input,contents.getZoomFactor())", "if(next===null)return;",
                                            "event.preventDefault()", "contents.setZoomFactor(next)")]
            if order != sorted(order) or min(order) < 0:
                problems.append("监听里应是：算新值 → 为 null 就 return → preventDefault → setZoomFactor")
            contents_at = body.find("const contents = win.webContents;")
            if not (0 <= contents_at < listener_at):
                problems.append("监听应写在 const contents = win.webContents; 之后")
    # 调用恰好五处（函数定义不算；t061 S09 的数法）
    calls = len(re.findall(r"guardedWindow\s*\(", code)) - len(re.findall(r"function\s+guardedWindow\s*\(", code))
    if calls != 5:
        problems.append(f"guardedWindow( 的调用应仍恰好五处（现在是 {calls} 处，不计函数定义）")
    if len(re.findall(r"new\s+BrowserWindow\s*\(", code)) != 1:
        problems.append("new BrowserWindow 应仍一处")
    if "Menu.setApplicationMenu(null)" not in code:
        problems.append("Menu.setApplicationMenu(null) 应保留")
    if "zoom-changed" in text:
        problems.append("main.js 不接 zoom-changed（连注释都不写）")
    fail_if(problems, "main.js 接线（S02）")


def test_s03_package_and_zoom_test():
    """S03 / D01、D02、D08：scripts.test 把 tests/zoom.test.js 加进清单（tap 开关仍在清单之前、每个 tests/*.test.js 都列出），
    依赖字段与其余键一字不动；zoom.test.js 用 node:test 与 node:assert/strict、不 require electron、有真用例、不许 skip/only/todo。"""
    need_file(ZOOM_TEST_REL)
    pkg = json.loads(read_rel(PKG_REL))
    script = pkg["scripts"]["test"]
    problems = []
    # 点路径（scripts.start）要逐级取；取不到给 None
    if PKG_KEEP != {k: _pkg_get(pkg, k) for k in PKG_KEEP}:
        problems.append(f"package.json 除 scripts.test 外应一字不动：{PKG_KEEP}")
    tap_at = script.find("--test-reporter=tap")
    zoom_at = script.find("tests/zoom.test.js")
    if not (0 <= tap_at < zoom_at):
        problems.append("scripts.test 里 --test-reporter=tap 应在 tests/zoom.test.js 之前，且清单里有 tests/zoom.test.js")
    listed = set(re.findall(r"tests/[\w.]+\.test\.js", script))
    actual = {f"tests/{p.name}" for p in (SHELL / "tests").glob("*.test.js")}
    if listed != actual:
        problems.append(f"scripts.test 的清单应与 tests/ 下的 *.test.js 一一对应：多出 {sorted(listed - actual)}，缺少 {sorted(actual - listed)}")
    text = read_rel(ZOOM_TEST_REL)
    for pattern in (r"require\s*\(\s*['\"]electron", r"\.skip\s*\(", r"\.only\s*\(", r"\.todo\s*\(", r"\bxit\s*\(", r"\bfit\s*\("):
        if re.search(pattern, text):
            problems.append(f"zoom.test.js 里不许出现 {pattern}")
    for piece in ("node:test", "node:assert/strict"):
        if piece not in text:
            problems.append(f"zoom.test.js 应使用 {piece}")
    if not re.search(r"\b(?:it|test)\s*\(", text):
        problems.append("zoom.test.js 里要有 it( 或 test( 的用例")
    fail_if(problems, "外壳用例与 package.json（S03）")


def test_s04_page_reload_module():
    """S04 / D04（合同「当前页刷新登记处」）：pageReload.ts 在位，导出两个函数（签名逐字），是叶子模块：不引 routes、shortcuts、api、页面与组件。"""
    need_file(RELOAD_REL)
    code = strip_js_comments(read_rel(RELOAD_REL))
    flat = _flat(code)
    problems = [f"pageReload.ts 应导出（签名逐字）：{sig}" for sig in RELOAD_EXPORTS if _flat(sig) not in flat]
    for pattern in (r"from\s*['\"][^'\"]*(?:routes|shortcuts|api|pages|components)[^'\"]*['\"]",):
        if re.search(pattern, code):
            problems.append(f"pageReload.ts 是叶子模块，不许引 routes／shortcuts／api／页面与组件：{pattern}")
    fail_if(problems, "当前页刷新登记处（S04）")


def test_s05_page_frame_registers_reload():
    """S05 / D04（合同「PageFrame 接线」）：从 ./pageReload 引 registerPageReload，挂载时登记 reload、卸载时撤销；t074 的七项既有写法一字不改。"""
    need_file(FRAME_REL)
    code = strip_js_comments(read_rel(FRAME_REL))
    flat = _flat(code)
    problems = []
    if not re.search(r"import\s*\{[^}]*\bregisterPageReload\b[^}]*\}\s*from\s*['\"]\./pageReload['\"]", code):
        problems.append("PageFrame 应从 './pageReload' 引 registerPageReload")
    if "registerPageReload(reload)" not in flat:
        problems.append("PageFrame 应有 registerPageReload(reload)（登记的正是 [刷新] 那条路的 reload）")
    keeps = ("keepStale", "data-stale", "可能已过期", "重新连接", "接入本机服务后可用", "返回退出码",
             "typeof actions === 'function' ? actions(reload) : actions", "request(true)")
    problems += [f"PageFrame 的既有写法应保留「{piece}」" for piece in keeps if _flat(piece) not in flat]
    fail_if(problems, "PageFrame 登记 reload（S05）")


def test_s06_shortcuts_markers():
    """S06 / D04–D07（合同「前端快捷键」）：installShortcuts 多了可选第二参 onShowHelp；四组新键的记号都在。"""
    need_file(SHORTCUTS_REL)
    text = read_rel(SHORTCUTS_REL)
    code = strip_js_comments(text)
    flat = _flat(code)
    problems = []
    if not re.search(r"onShowHelp\?\s*:\s*\(\)\s*=>\s*void", code):
        problems.append("installShortcuts 应有可选第二参 onShowHelp?: () => void")
    for piece in ("history.back()", ".toLowerCase()", "ArrowLeft", '[aria-keyshortcuts="Control+F"]',
                  'contenteditable="false"'):
        if _flat(piece) not in flat:
            problems.append(f"shortcuts.ts 应含片段「{piece}」")
    # 照 t072 S05 的判据：「10 个 Tab」与「Ctrl+1…9」保留一个即可（现头注释只有前者）；
    # 「依次切前 9 个 Tab」是改对之后的写法，只查没被「前」带出来的那一种「9 个 Tab」。
    if "10 个 Tab" not in text and "Ctrl+1…9" not in text:
        problems.append("shortcuts.ts 的头注释应仍写「10 个 Tab」或「Ctrl+1…9」（t072 S05）")
    if re.search(r"Ctrl\+1…8|(?<!前 )9 个 Tab", text):
        problems.append("shortcuts.ts 的头注释不许写「Ctrl+1…8」或没被「前」带出来的「9 个 Tab」")
    fail_if(problems, "前端快捷键（S06）")


def test_s07_app_wiring():
    """S07 / D07（合同「App.tsx 接线」）：helpOpen state、installShortcuts 的第二参、ShortcutHelp 作为 tt-app 的兄弟节点、既有写法照旧。"""
    need_file(APP_REL)
    text = read_rel(APP_REL)
    code = strip_js_comments(text)
    flat = _flat(code)
    problems = []
    if _flat("const [helpOpen, setHelpOpen] = useState(false);") not in flat:
        problems.append("App.tsx 应有 const [helpOpen, setHelpOpen] = useState(false);")
    # installShortcuts 的调用（含括号）与它所在的 useEffect 各查各的：依赖数组 [navigate] 是 useEffect 的第二个实参，
    # 在 installShortcuts 的右括号之外，不是它的第三个实参（一审 B1）。函数体写成表达式或大括号块都认。
    effect = next((span for span in _iter_spans(code, "useEffect(") if "installShortcuts(" in span), "")
    call = _call_span(effect, "installShortcuts(")
    # 依赖数组是 useEffect 的第二个实参、在 installShortcuts 的右括号之外（一审 B1）。基线的排版带尾逗号
    # （…, [navigate],\n  );），两种写法都认。
    effect = next((span for span in _iter_spans(code, "useEffect(") if "installShortcuts(" in span), "")
    call = _call_span(effect, "installShortcuts(")
    if not re.sub(r",\)$", ")", _flat(effect)).endswith(",[navigate])"):
        problems.append("装快捷键的那个 useEffect 的依赖数组照旧是 [navigate]")
    if not re.sub(r",\)$", ")", _flat(call)).endswith(",()=>setHelpOpen(true))"):
        problems.append("installShortcuts 应改成 installShortcuts((tabId) => {…}, () => setHelpOpen(true))：第二参是打开说明框的回调")
    if _flat("<ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />") not in flat:
        problems.append("App.tsx 应渲染 <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />")
    app_at = code.find("<ShortcutHelp")
    main_at = code.find('<main className="tt-shell__content tt-content" key={routeKey}>')
    if not (0 <= main_at < app_at):
        problems.append("<ShortcutHelp …/> 应放在 <div className=\"tt-app tt-shell\">…</div> 之后、作为兄弟节点")
    for piece in ("useShellConnection()", "getMetaNow()", "getMeta()", "startAttemptNotices()", "liveEvents.subscribe(",
                  '<main className="tt-shell__content tt-content" key={routeKey}>'):
        if _flat(piece) not in flat:
            problems.append(f"App.tsx 的既有写法应保留「{piece}」")
    # 头注释里的两句只在原文里（去注释后的代码里没有，一审 B2）
    for piece in ("10 个 Tab", "Ctrl+1…9"):
        if piece not in text:
            problems.append(f"App.tsx 的头注释应照旧保留「{piece}」（t072 S05）")
    if re.search(r"Ctrl\+1…8|(?<!前 )9 个 Tab", text):
        problems.append("App.tsx 的头注释不许出现「Ctrl+1…8」或没被「前」带出来的「9 个 Tab」")
    fail_if(problems, "App.tsx 接线（S07）")


def _iter_spans(text, token):
    at = text.find(token)
    while at >= 0:
        end = _match_bracket(text, at + len(token) - 1)
        yield text[at:end + 1] if end >= 0 else ""
        at = text.find(token, at + 1)


def test_s08_shortcut_help_component():
    """S08 / D07（合同「快捷键说明框」）：命名导出 ShortcutHelp；Dialog 标题「快捷键」、不传 footer；KeyValueList；不加 CSS；新源码守卫。"""
    need_file(HELP_REL)
    text = read_rel(HELP_REL)
    code = strip_js_comments(text)
    flat = _flat(code)
    problems = []
    if not re.search(r"export\s+(?:function|const)\s+ShortcutHelp\b", code):
        problems.append("ShortcutHelp.tsx 应命名导出 ShortcutHelp")
    if _flat('<Dialog open={open} onClose={onClose} title="快捷键">') not in flat:
        problems.append('ShortcutHelp.tsx 应含 <Dialog open={open} onClose={onClose} title="快捷键">')
    # 合同里的 <KeyValueList items={…} /> 是占位写法（… 是 U+2026，写进 TSX 不合法）：只查 KeyValueList 的标签带 items={…} 表达式
    tag_at = code.find("<KeyValueList")
    tag = code[tag_at:code.find("/>", tag_at) + 2] if tag_at >= 0 else ""
    if not re.search(r"\bitems\s*=\s*\{", tag):
        problems.append("ShortcutHelp.tsx 应在 Dialog 里渲染 <KeyValueList items={…} />")
    if "footer" in code:
        problems.append("说明框不加底栏按钮（不传 footer）")
    if re.search(r"import\s*['\"][^'\"]*\.css['\"]", code):
        problems.append("说明框不加 CSS")
    for pattern in (r'role="status"', r"\bmatchMedia\s*\(", r"\bscrollIntoView\s*\(", r"\bResizeObserver\b",
                    r"\bIntersectionObserver\b", r"#[0-9a-fA-F]{3,8}\b", r"\b(?:rgb|hsl)a?\(", r"data-theme",
                    r"innerHTML", r"outerHTML", r"insertAdjacentHTML", r"document\.write"):
        if re.search(pattern, text):
            problems.append(f"新源码不许出现 {pattern}（t006 D14）")
    fail_if(problems, "快捷键说明框（S08）")


def test_s09_search_boxes_marked():
    """S09 / D06（合同「查找框标记」）：两个搜索框各加 aria-keyshortcuts="Control+F"，合同点名的其余属性不动，每份文件只加这一个属性。"""
    problems = []
    tasks = read_rel(need_file(TASKS_REL))
    at = tasks.find('type="search"')
    start = tasks.rfind("<input", 0, at) if at >= 0 else -1
    box = tasks[start:tasks.find("/>", at)] if start >= 0 else ""
    for piece in ('aria-keyshortcuts="Control+F"', 'type="search"', 'placeholder="搜索任务…"', 'aria-label="搜索任务"',
                  "value={query}", "onChange={(e) => setQuery(e.target.value)}", "className=\"tasks-list__search-input\""):
        if piece not in box:
            problems.append(f"TaskListView.tsx 的搜索框应含「{piece}」")
    if tasks.count("aria-keyshortcuts=") != 1:
        problems.append("TaskListView.tsx 应只加一个 aria-keyshortcuts 属性")
    search = read_rel(need_file(SEARCH_REL))
    label_at = search.find('label="检索"')
    start = search.rfind("<TextField", 0, label_at) if label_at >= 0 else -1
    field = search[start:search.find("/>", label_at)] if start >= 0 else ""
    for piece in ('aria-keyshortcuts="Control+F"', 'label="检索"', 'type="search"', 'placeholder="例如 logs[_ ]cat"'):
        if piece not in field:
            problems.append(f"logs-SearchPanel.tsx 的检索框应含「{piece}」")
    if search.count("aria-keyshortcuts=") != 1:
        problems.append("logs-SearchPanel.tsx 应只加一个 aria-keyshortcuts 属性")
    fail_if(problems, "查找框标记（S09）")


def test_s10_executor_tests_present():
    """S10 / D08：执行端的两份新测试在位、有真用例，不许 skip/only/todo。"""
    problems = []
    for rel in (KEYBOARD_TEST_REL, ZOOM_TEST_REL):
        path = REPO_ROOT / rel
        if not path.is_file():
            problems.append(f"合同 allowed_new_files 点名的 {rel} 不存在")
            continue
        text = _read(path)
        if not re.search(r"\b(?:it|test)\s*\(", text):
            problems.append(f"{rel} 里要有 it( 或 test( 的用例")
        for bad in (r"\.skip\s*\(", r"\.only\s*\(", r"\.todo\s*\(", r"\bxit\s*\(", r"\bfit\s*\("):
            if re.search(bad, text):
                problems.append(f"{rel} 里不许出现 {bad}")
    fail_if(problems, "执行端的新测试（S10）")


# ---------------------------------------------------------------------------
# node 探针：zoom.js 的 ZOOM_STEPS 与 nextZoomFactor（合同八条规则与「返回 null 的情形」逐条）
# ---------------------------------------------------------------------------

# 探针里的检查条数（eq 调用的次数）：条数由探针源码决定、与实现无关——语句级的 eq( 20 条（15 条规则 + 5 条非法入参），
# 加 nulls 数组的 15 个成员（循环里逐个 eq）。探针末尾输出「zoom ok <条数>」，条数要与它相等
NODE_CHECKS = 35

NODE_PROBE_ZOOM = r'''
const { ZOOM_STEPS, nextZoomFactor } = require('./src/zoom.js');
const checks = [];
const eq = (name, got, want) => checks.push([name, JSON.stringify(got) === JSON.stringify(want), got, want]);
const k = (key, extra) => Object.assign({ type: 'keyDown', key, control: true }, extra || {});
eq('ZOOM_STEPS', ZOOM_STEPS, [0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0]);
eq('=', nextZoomFactor(k('='), 1.0), 1.1);
eq('+ shift', nextZoomFactor(k('+', { shift: true }), 1.0), 1.1);
eq('+ numpad', nextZoomFactor(k('+', { code: 'NumpadAdd' }), 1.0), 1.1);
eq('-', nextZoomFactor(k('-'), 1.0), 0.9);
eq('- numpad', nextZoomFactor(k('-', { code: 'NumpadSubtract' }), 1.0), 0.9);
eq('0', nextZoomFactor(k('0'), 1.5), 1.0);
eq('0 numpad', nextZoomFactor(k('0', { code: 'Numpad0' }), 2.0), 1.0);
eq('2.0 in', nextZoomFactor(k('='), 2.0), 2.0);
eq('0.8 out', nextZoomFactor(k('-'), 0.8), 0.8);
eq('1.05 in', nextZoomFactor(k('='), 1.05), 1.1);
eq('1.05 out', nextZoomFactor(k('-'), 1.05), 1.0);
eq('float 1.0999999999999999', nextZoomFactor(k('='), 1.0999999999999999), 1.25);
eq('float 1.7499999999999998', nextZoomFactor(k('='), 1.7499999999999998), 2.0);
eq('float 0.9999999999999999', nextZoomFactor(k('-'), 0.9999999999999999), 0.9);
const nulls = [
  ['keyUp', Object.assign(k('='), { type: 'keyUp' })], ['no ctrl =', { type: 'keyDown', key: '=' }],
  ['no ctrl +', { type: 'keyDown', key: '+', shift: true }], ['no ctrl -', { type: 'keyDown', key: '-' }],
  ['no ctrl 0', { type: 'keyDown', key: '0' }], ['alt', k('=', { alt: true })], ['meta', k('=', { meta: true })],
  ['shift =', k('=', { shift: true })], ['shift -', k('-', { shift: true })], ['shift 0', k('0', { shift: true })],
  ['Ctrl+1', k('1')], ['Insert', k('Insert')], ['Escape', k('Escape')], ['a', k('a')], ['ArrowRight', k('ArrowRight')],
];
for (const [name, input] of nulls) eq(name, nextZoomFactor(input, 1.0), null);
eq('NaN current', nextZoomFactor(k('='), NaN), null);
eq('string current', nextZoomFactor(k('='), 'abc'), null);
eq('no current', nextZoomFactor(k('=')), null);
eq('null input', nextZoomFactor(null, 1.0), null);
eq('undefined input', nextZoomFactor(undefined, 1.0), null);
const bad = checks.filter((c) => !c[1]);
for (const c of bad) console.log('zoom fail ' + c[0] + ' got=' + c[2] + ' want=' + c[3]);
console.log('zoom ' + (bad.length === 0 ? 'ok' : 'fail') + ' ' + checks.length);
process.exit(bad.length === 0 ? 0 : 1);
'''

# ---------------------------------------------------------------------------
# Vitest 探针一：登记处、四组快捷键、说明框组件
# ---------------------------------------------------------------------------

VITEST_PROBE_KEYBOARD = r'''// T078 门禁探针一：登记处 pageReload、四组快捷键（shortcuts.ts + PageFrame.tsx）与说明框组件（ShortcutHelp.tsx）。
import * as React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageFrame } from '../src/shell/PageFrame';
import { ShellStatusProvider } from '../src/shell/ShellStatusContext';
import { setConnectionState } from '../src/live/connection';
import { installShortcuts } from '../src/shell/shortcuts';
import { registerPageReload, reloadCurrentPage } from '../src/shell/pageReload';
import { ShortcutHelp } from '../src/shell/ShortcutHelp';
import { TABS } from '../src/shell/routes';

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = window) {
  const e = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
  target.dispatchEvent(e);
  return e;
}
const free = (e: Event) => !e.defaultPrevented;
async function settle() { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); }
const ok = (name: string) => ({ ok: true, exit_code: 0, data: { name }, output: [], messages: [], command: ['status'], elapsed_ms: 0 });
function Frame({ load }: { load: () => Promise<any> }) {
  return (
    <ShellStatusProvider value={() => {}}>
      <PageFrame title="示例页" load={load}>{(data: any) => <p data-testid="row">{data.name}</p>}</PageFrame>
    </ShellStatusProvider>
  );
}
function openModal() {
  const el = document.createElement('div');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  document.body.appendChild(el);
  return el;
}
const FIXED: Array<[string, string]> = [['Ctrl+R', '刷新当前页'], ['Ctrl+F', '在当前页查找'], ['Alt+←', '返回上一页'],
  ['?', '显示快捷键说明'], ['Ctrl+加号 / Ctrl+减号 / Ctrl+0', '缩放']];

beforeEach(() => { window.location.hash = ''; setConnectionState('connected'); });
afterEach(() => {
  cleanup();
  // 用例中途断言失败时，openModal() 直接挂在 body 上的节点 cleanup() 带不走，会挡住后面的用例：
  // 统一清掉 body 上剩下的节点，后面的用例不依赖前面的用例自己清过
  for (const el of Array.from(document.body.children)) el.remove();
  vi.restoreAllMocks();
  setConnectionState('connected');
  window.location.hash = '';
});

describe('登记处 pageReload', () => {
  it('没有登记：reloadCurrentPage() 为 false', () => {
    expect(reloadCurrentPage()).toBe(false);
  });

  it('最后登记的优先；撤销函数只撤自己那一次，撤销后回到上一个', () => {
    const a = vi.fn();
    const b = vi.fn();
    const offA = registerPageReload(a);
    const offB = registerPageReload(b);
    expect(reloadCurrentPage()).toBe(true);
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledTimes(0);
    offB();
    offB();
    expect(reloadCurrentPage()).toBe(true);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    offA();
    expect(reloadCurrentPage()).toBe(false);
  });
});

describe('Ctrl+R', () => {
  it('有登记：load 恰好多一次；长按只拦不再触发；CapsLock 的大写 R 也触发', async () => {
    const load = vi.fn(() => Promise.resolve(ok('a')));
    const off = installShortcuts(() => {});
    const r = render(<Frame load={load} />);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(free(press('r', { ctrlKey: true }))).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
    expect(free(press('r', { ctrlKey: true, repeat: true }))).toBe(false);
    expect(load).toHaveBeenCalledTimes(2);
    expect(free(press('R', { ctrlKey: true }))).toBe(false);
    expect(load).toHaveBeenCalledTimes(3);
    r.unmount();
    off();
  });

  it('带 Alt／Shift／Meta 不拦；卸载后不拦、load 不再增加', async () => {
    const load = vi.fn(() => Promise.resolve(ok('a')));
    const off = installShortcuts(() => {});
    const r = render(<Frame load={load} />);
    await settle();
    for (const mod of ['altKey', 'shiftKey', 'metaKey']) {
      expect(free(press('r', { ctrlKey: true, [mod]: true })), mod).toBe(true);
    }
    expect(load).toHaveBeenCalledTimes(1);
    r.unmount();
    expect(free(press('r', { ctrlKey: true }))).toBe(true);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    off();
  });

  it('两个页面同时挂着：只重读最后挂载的那个；它卸载后回到另一个', async () => {
    const a = vi.fn(() => Promise.resolve(ok('a')));
    const b = vi.fn(() => Promise.resolve(ok('b')));
    const off = installShortcuts(() => {});
    const ra = render(<Frame load={a} />);
    await settle();
    const rb = render(<Frame load={b} />);
    await settle();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    press('r', { ctrlKey: true });
    await settle();
    expect(b).toHaveBeenCalledTimes(2);
    expect(a).toHaveBeenCalledTimes(1);
    rb.unmount();
    press('r', { ctrlKey: true });
    await settle();
    expect(a).toHaveBeenCalledTimes(2);
    ra.unmount();
    off();
  });
});

describe('Alt+←', () => {
  it('history.back() 恰好一次并拦下；带 Ctrl／Shift／Meta 不拦；Alt+→ 不做', () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const off = installShortcuts(() => {});
    expect(free(press('ArrowLeft', { altKey: true }))).toBe(false);
    expect(back).toHaveBeenCalledTimes(1);
    for (const mod of ['ctrlKey', 'shiftKey', 'metaKey']) {
      expect(free(press('ArrowLeft', { altKey: true, [mod]: true })), mod).toBe(true);
    }
    expect(free(press('ArrowRight', { altKey: true }))).toBe(true);
    expect(back).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('Ctrl+F', () => {
  it('焦点进第一个可用的查找框并全选；后面那个不动', () => {
    const off = installShortcuts(() => {});
    render(
      <>
        <input aria-keyshortcuts="Control+F" data-testid="first" defaultValue="abc" />
        <textarea aria-keyshortcuts="Control+F" data-testid="second" defaultValue="xy" />
      </>,
    );
    const first = document.querySelector('[data-testid="first"]') as HTMLInputElement;
    const second = document.querySelector('[data-testid="second"]') as HTMLTextAreaElement;
    expect(free(press('f', { ctrlKey: true }))).toBe(false);
    expect(document.activeElement).toBe(first);
    expect([first.selectionStart, first.selectionEnd]).toEqual([0, 3]);
    expect(document.activeElement).not.toBe(second);
    off();
  });

  it('自身或祖先带 hidden、自身 disabled 的跳过，取下一个可用的', () => {
    const off = installShortcuts(() => {});
    render(
      <>
        <span hidden><input aria-keyshortcuts="Control+F" data-testid="in-hidden" /></span>
        <input aria-keyshortcuts="Control+F" data-testid="disabled-one" disabled />
        <textarea aria-keyshortcuts="Control+F" data-testid="third" defaultValue="hello" />
      </>,
    );
    expect(free(press('f', { ctrlKey: true }))).toBe(false);
    const third = document.activeElement as HTMLTextAreaElement;
    expect(third).toBe(document.querySelector('[data-testid="third"]'));
    expect([third.selectionStart, third.selectionEnd]).toEqual([0, 5]);
    off();
  });

  it('一个都没有：不 preventDefault，焦点不动', () => {
    const off = installShortcuts(() => {});
    render(<input data-testid="plain" />);
    const plain = document.querySelector('[data-testid="plain"]') as HTMLInputElement;
    plain.focus();
    expect(free(press('f', { ctrlKey: true }))).toBe(true);
    expect(document.activeElement).toBe(plain);
    off();
  });
});

describe('?', () => {
  it('触发：onShowHelp 恰好一次并拦下；允许 Shift；只给首参时不触发、也不 preventDefault', () => {
    const onHelp = vi.fn();
    const off = installShortcuts(() => {}, onHelp);
    expect(free(press('?'))).toBe(false);
    expect(onHelp).toHaveBeenCalledTimes(1);
    expect(free(press('?', { shiftKey: true }))).toBe(false);
    expect(onHelp).toHaveBeenCalledTimes(2);
    off();
    const only = installShortcuts(() => {});
    expect(free(press('?'))).toBe(true);
    only();
  });

  it('带 Ctrl／Alt／Meta、输入法组合中、已被 preventDefault、模态框打开时不触发', () => {
    const onHelp = vi.fn();
    const off = installShortcuts(() => {}, onHelp);
    for (const mod of ['ctrlKey', 'altKey', 'metaKey']) {
      expect(free(press('?', { [mod]: true })), mod).toBe(true);
    }
    expect(free(press('?', { isComposing: true }))).toBe(true);
    const early = (e: Event) => e.preventDefault();
    window.addEventListener('keydown', early, true);
    try {
      press('?');
    } finally {
      window.removeEventListener('keydown', early, true);
    }
    const m = openModal();
    try {
      expect(free(press('?'))).toBe(true);
    } finally {
      m.remove();
    }
    expect(onHelp).toHaveBeenCalledTimes(0);
    off();
  });

  it('焦点在 input／textarea／select 里不触发；contenteditable="false" 的算不可编辑；事件目标是元素时按它判', () => {
    const onHelp = vi.fn();
    const off = installShortcuts(() => {}, onHelp);
    render(
      <>
        <input data-testid="i" /><textarea data-testid="t" /><select data-testid="s"><option>1</option></select>
        <div data-testid="ce" contenteditable="true" role="textbox" tabIndex={0}>可编辑</div>
        <div data-testid="nce" contenteditable="false">不可编辑</div>
      </>,
    );
    for (const id of ['i', 't', 's']) {
      (document.querySelector(`[data-testid="${id}"]`) as HTMLElement).focus();
      expect(free(press('?')), id).toBe(true);
    }
    expect(free(press('?', {}, document.querySelector('[data-testid="ce"]')))).toBe(true);
    expect(free(press('?', {}, document.querySelector('[data-testid="nce"]')))).toBe(false);
    expect(onHelp).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('四个键共同的拦截条件', () => {
  it('组合中／已被 preventDefault／模态框打开时都不拦，也不产生任何动作', async () => {
    const load = vi.fn(() => Promise.resolve(ok('a')));
    const onHelp = vi.fn();
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const off = installShortcuts(() => {}, onHelp);
    const r = render(
      <>
        <Frame load={load} />
        <input aria-keyshortcuts="Control+F" data-testid="find" />
      </>,
    );
    await settle();
    const keys: Array<[string, KeyboardEventInit]> = [['r', { ctrlKey: true }], ['f', { ctrlKey: true }],
      ['ArrowLeft', { altKey: true }], ['?', {}]];
    const find = document.querySelector('[data-testid="find"]');
    // 四个键各自的动作都没有发生：load 不多、back 不调、onHelp 不调、焦点没进查找框
    const quiet = (when: string) => {
      expect(load, when).toHaveBeenCalledTimes(1);
      expect(back, when).toHaveBeenCalledTimes(0);
      expect(onHelp, when).toHaveBeenCalledTimes(0);
      expect(document.activeElement, when).not.toBe(find);
    };
    // 三个条件各站各的：按下时另外两个都不成立，才查得出实现漏了哪一个
    for (const [key, init] of keys) {
      const e = press(key, { ...init, isComposing: true });
      expect(e.isComposing, `${key} 组合中（夹具自检）`).toBe(true);
      expect(free(e), `${key} 组合中`).toBe(true);
    }
    await settle();
    quiet('组合中');
    // 事件直接派发在 window 上，capture 监听先于快捷键的监听执行，defaultPrevented 恒为真：这一条不看 free()，
    // 只看没有产生动作（照 t006 D04「已被 preventDefault 的事件不该再切页」的写法）
    let earlyCalls = 0;
    const early = (ev: Event) => { earlyCalls += 1; ev.preventDefault(); };
    window.addEventListener('keydown', early, true);
    try {
      for (const [key, init] of keys) press(key, init);
      await settle();
      quiet('已被 preventDefault');
    } finally {
      window.removeEventListener('keydown', early, true);
    }
    expect(earlyCalls, 'early 监听应先拦下这四个事件（夹具自检）').toBe(keys.length);
    const m = openModal();
    try {
      for (const [key, init] of keys) {
        expect(free(press(key, init)), `${key} 模态框打开`).toBe(true);
      }
      await settle();
      quiet('模态框打开');
    } finally {
      m.remove();
    }
    r.unmount();
    off();
  });
});

describe('既有 Tab 组照旧', () => {
  it('Ctrl+2 切页、Ctrl+, 切设置；Ctrl+0、带 Shift 的 Ctrl+2、Ctrl+ArrowRight 不拦；卸载后不再拦', () => {
    const seen: string[] = [];
    const off = installShortcuts((id) => seen.push(id));
    expect(free(press('2', { ctrlKey: true }))).toBe(false);
    expect(seen).toEqual(['tasks']);
    expect(free(press(',', { ctrlKey: true }))).toBe(false);
    expect(seen).toEqual(['tasks', 'settings']);
    for (const [key, init] of [['0', { ctrlKey: true }], ['2', { ctrlKey: true, shiftKey: true }],
      ['ArrowRight', { ctrlKey: true }]] as Array<[string, KeyboardEventInit]>) {
      expect(free(press(key, init)), key).toBe(true);
    }
    expect(seen).toEqual(['tasks', 'settings']);
    off();
    expect(free(press('2', { ctrlKey: true }))).toBe(true);
  });
});

describe('说明框 ShortcutHelp', () => {
  it('open 为假时什么都不渲染', () => {
    const r = render(<ShortcutHelp open={false} onClose={() => {}} />);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    r.unmount();
  });

  it('打开：模态对话框、标题「快捷键」；前 TABS.length 行由 TABS 生成、次序如此；再加五行，缩放那行注明只在桌面外壳里有效', () => {
    const onClose = vi.fn();
    const r = render(<ShortcutHelp open onClose={onClose} />);
    const dlg = document.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(dlg).not.toBeNull();
    expect(dlg.querySelector('.tt-dialog__title')?.textContent).toBe('快捷键');
    const rows = Array.from(dlg.querySelectorAll('.tt-kv dt')).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
    expect(rows.slice(0, TABS.length)).toEqual(TABS.map((t) => [`Ctrl+${t.shortcut}`, t.title]));
    expect(rows).toHaveLength(TABS.length + 5);
    const fixed = rows.slice(TABS.length);
    expect(fixed.map(([label]) => label)).toEqual(FIXED.map(([label]) => label));
    expect(fixed.slice(0, 4).map(([, value]) => value)).toEqual(FIXED.slice(0, 4).map(([, value]) => value));
    expect(fixed[4][1]).toContain('缩放');
    expect(fixed[4][1]).toContain('桌面外壳');
    expect(dlg.querySelector('.tt-dialog__footer')).toBeNull();
    expect(Array.from(dlg.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'))).toEqual(['关闭（Esc）']);
    fireEvent.keyDown(dlg, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(dlg.querySelector('button') as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(2);
    r.unmount();
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二：App 接线（? 打开说明框、两个页面的查找框、陈列页上 Ctrl+R）
# ---------------------------------------------------------------------------

VITEST_PROBE_APP = r'''// T078 门禁探针二：App 接线——? 打开说明框、Esc 关掉；说明框是模态框，打开期间 Ctrl+2 不拦也不切页；两个页面的查找框；陈列页上 Ctrl+R 不拦。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from '../src/App';

function press(key: string, init: KeyboardEventInit = {}) {
  const e = new KeyboardEvent('keydown', { key, cancelable: true, bubbles: true, ...init });
  window.dispatchEvent(e);
  return e;
}
const free = (e: Event) => !e.defaultPrevented;
async function settle() { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); }
const dialog = () => document.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement | null;
const search = () => document.querySelector('input[type="search"]') as HTMLInputElement | null;
async function mountApp(hash: string) {
  window.location.hash = hash;
  const out = render(<App />);
  await settle();
  return out;
}

beforeEach(() => { window.location.hash = ''; });
afterEach(async () => {
  cleanup();
  window.location.hash = '';
  for (let i = 0; i < 2; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

describe('App 接线', () => {
  it('? 打开说明框（模态、标题「快捷键」）；说明框开着时 Ctrl+2 不拦、也不切页；Esc 关掉', async () => {
    const r = await mountApp('#/overview');
    expect(dialog()).toBeNull();
    expect(free(press('?'))).toBe(false);
    // 裸 dispatchEvent 之后的重渲染不会落在同一个同步块里：等一拍再查 DOM（一审 B7）
    await settle();
    const dlg = dialog();
    expect(dlg).not.toBeNull();
    expect(dlg!.querySelector('.tt-dialog__title')?.textContent).toBe('快捷键');
    // 说明框是 [role="dialog"][aria-modal="true"]：合同写明模态框打开时快捷键处理函数不拦，hash 也就不变（t006 D04 同一口径）
    expect(free(press('2', { ctrlKey: true })), '说明框开着时 Ctrl+2 不该被拦').toBe(true);
    expect(window.location.hash).toBe('#/overview');
    fireEvent.keyDown(dlg!, { key: 'Escape' });
    expect(dialog()).toBeNull();
    r.unmount();
  });

  it('带 Shift 的 ? 也打开', async () => {
    const r = await mountApp('#/overview');
    expect(free(press('?', { shiftKey: true }))).toBe(false);
    await settle();
    expect(dialog()).not.toBeNull();
    r.unmount();
  });

  it('任务页：搜索框带 aria-keyshortcuts，其余属性照旧；Ctrl+F 焦点进去并全选', async () => {
    const r = await mountApp('#/tasks');
    const box = search();
    expect(box).not.toBeNull();
    expect(box!.getAttribute('aria-keyshortcuts')).toBe('Control+F');
    expect(box!.type).toBe('search');
    expect(box!.getAttribute('aria-label')).toBe('搜索任务');
    expect(box!.getAttribute('placeholder')).toBe('搜索任务…');
    fireEvent.change(box!, { target: { value: 'abc' } });
    expect(free(press('f', { ctrlKey: true }))).toBe(false);
    expect(document.activeElement).toBe(box);
    expect([box!.selectionStart, box!.selectionEnd]).toEqual([0, 3]);
    r.unmount();
  });

  it('日志页：检索框带 aria-keyshortcuts；Ctrl+F 焦点进去并全选', async () => {
    const r = await mountApp('#/logs');
    const box = search();
    expect(box).not.toBeNull();
    expect(box!.getAttribute('aria-keyshortcuts')).toBe('Control+F');
    expect(box!.getAttribute('placeholder')).toBe('例如 logs[_ ]cat');
    expect(box!.labels[0]?.textContent).toBe('检索');
    fireEvent.change(box!, { target: { value: 'logs cat' } });
    expect(free(press('f', { ctrlKey: true }))).toBe(false);
    expect(document.activeElement).toBe(box);
    expect([box!.selectionStart, box!.selectionEnd]).toEqual([0, 8]);
    r.unmount();
  });

  it('总览页没有查找框：Ctrl+F 不拦', async () => {
    const r = await mountApp('#/overview');
    expect(document.querySelector('[aria-keyshortcuts="Control+F"]')).toBeNull();
    expect(free(press('f', { ctrlKey: true }))).toBe(true);
    r.unmount();
  });

  it('陈列页不挂 PageFrame：Ctrl+R 不拦', async () => {
    const r = await mountApp('#/showcase');
    expect(free(press('r', { ctrlKey: true }))).toBe(true);
    r.unmount();
  });
});
'''

#: 探针 key → （探针源码，落地文件名的后缀，要用的仓库文件）
PROBES = {
    "keyboard": ("VITEST_PROBE_KEYBOARD", ".test.tsx", (RELOAD_REL, SHORTCUTS_REL, FRAME_REL, HELP_REL)),
    "app": ("VITEST_PROBE_APP", ".test.tsx", (APP_REL, RELOAD_REL, SHORTCUTS_REL, HELP_REL)),
}

# ---------------------------------------------------------------------------
# 会话级夹具：npm 流水线 + node 探针 + Vitest 探针（照 T074 门禁的写法；候选里还没有本片标记时不调 npm）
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
        text = self.out
        lines = text.splitlines()[-45:]
        return "\n".join(lines)[-3500:]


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
    env.update({"CI": "true", "NO_COLOR": "1", "npm_config_fund": "false", "npm_config_audit": "false",
                "npm_config_update_notifier": "false"})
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


# G01 的超时是 600s：夹具总预算压在 580s 以内（照 T074 门禁）
PIPELINE_BUDGET = 580
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 150, "shell test": 120, "node:zoom": 60}
WATCHED = ("package.json", "package-lock.json")


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t078_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T078 的标记（" + "、".join(missing)
                       + "），没有东西可测，未调用 npm；候选把缩放模块、登记处、四组新键与说明框都放进去之后，"
                       "流水线才会运行 npm ci、Vitest、探针与外壳的 npm test")
        return pipe
    npm = shutil.which("npm")
    node = shutil.which("node")
    if not npm or not node:
        pipe.reason = f"找不到 npm 或 node（shutil.which：npm={npm}，node={node}）"
        return pipe
    if not (SHELL / "src" / "zoom.js").is_file():
        pipe.reason = "desktop/shell/src/zoom.js 不存在，未运行"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.status_before = git_status_set()
    pipe.digests_before = {name: file_digest(WEB / name) for name in WATCHED}

    def run_step(name, argv, cwd, label=None):
        remaining = deadline - time.monotonic()
        if remaining <= 5:
            pipe.stopped_reason = f"{label or name} 之前整体预算 {PIPELINE_BUDGET}s 已用完，未运行"
            return None
        timeout = min(STEP_CAPS[name], remaining)
        code, timed_out, out, seconds = run_capture(argv, cwd, timeout, env)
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
            ci = run_step("npm ci", [npm, "ci"], WEB)
            if ci is not None and ci.code != 0:
                run_step("npm ci --offline", [npm, "ci", "--offline"], WEB)
        ci_ok = any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0
                    for k in ("npm ci", "npm ci --offline"))
        if ci_ok:
            test = run_step("npm test", [npm, "test"], WEB)
            if test is not None and test.code == 0:
                for key, (source_name, suffix, needed) in PROBES.items():
                    missing = [rel for rel in needed if not (REPO_ROOT / rel).is_file()]
                    if missing:
                        pipe.probe_skipped[key] = f"探针 {key} 要用的文件不存在，未运行：{missing}"
                        continue
                    uid = uuid.uuid4().hex[:12]
                    name = f"probe-{uid}-t078-{key}{suffix}"
                    probe_dir.mkdir(exist_ok=True)
                    path = probe_dir / name
                    written.append(path)
                    path.write_text(globals()[source_name], encoding="utf-8", newline="\n")
                    pipe.probe_files[key] = name
                    run_step("probe", [npm, "test", "--", f"gate-probe/{name}"], WEB, label=f"probe:{key}")
        else:
            pipe.stopped_reason = "npm ci（含 --offline 兜底）失败，前端后续步骤未运行"
        shell = run_step("shell test", [npm, "test"], SHELL)
        if shell is not None and shell.code == 0:
            run_step("node:zoom", [node, "-e", NODE_PROBE_ZOOM], SHELL)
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


def assert_probe_ok(pipe, key):
    """探针 key 在候选上全部通过：退出码 0、输出里有探针文件名、通过数不少于 it( 行数、没有失败跳过待办。"""
    assert pipe.ran, pipe.reason
    assert key not in pipe.probe_skipped, pipe.probe_skipped[key]
    step = assert_step_ok(pipe, f"probe:{key}")
    name = pipe.probe_files.get(key)
    assert name and name in step.out.replace("\\", "/"), \
        f"探针输出里没有探针文件名，可能没被 Vitest 选中：\n{step.tail}"
    want = len(re.findall(r"^\s*it\(", globals()[PROBES[key][0]], re.M))
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与探针
# ---------------------------------------------------------------------------

def test_q1_pipeline_steps_pass(pipeline):
    """Q1 / V01、V02：npm 依赖（已在就跳过重装）、npm test 全绿（含执行端的新测试与全部既有测试）都退出 0；
    依赖文件一个字节没动；gate-probe/ 没有留下。"""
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


def test_q2_worktree_unchanged_by_pipeline(pipeline):
    """Q2（守卫）：流水线与探针前后 git status 相同；gate-probe/ 没有留下。"""
    assert pipeline.ran, pipeline.reason
    assert pipeline.status_before is not None and pipeline.status_after is not None
    appeared = sorted(pipeline.status_after - pipeline.status_before)
    gone = sorted(pipeline.status_before - pipeline.status_after)
    assert not appeared and not gone, f"git status 前后不同：新增 {appeared[:20]}，消失 {gone[:20]}"


def test_d01_zoom_node_probe(pipeline):
    """D01、D02（合同「外壳缩放」规则 1–8）：node 直接 require zoom.js——七种键各走一档或复原、两端停住、不在档位上的值、
    0.001 容差、keyUp／不带 Ctrl／Alt／Meta／Shift／Ctrl+1／Insert／Escape／a／ArrowRight 与不合法入参都回 null。"""
    step = assert_step_ok(pipeline, "node:zoom")
    m = re.search(r"^zoom ok (\d+)$", step.out, re.M)
    assert m, f"node 探针应打印「zoom ok <条数>」：\n{step.tail}"
    assert int(m.group(1)) == NODE_CHECKS, f"node 探针应跑满 {NODE_CHECKS} 条，实际 {m.group(1)}"


def test_d02_keyboard_probe(pipeline):
    """D04–D07：探针一——登记处（最后登记的优先、撤销回上一个）、Ctrl+R（恰好多一次、长按只拦、卸载后不拦、带修饰键不拦、
    两个页面时只重读最后挂载的）、Alt+←（back 恰好一次）、Ctrl+F（第一个可用的、全选、hidden／disabled 跳过、没有时不拦）、
    ?（触发、Shift、可编辑元素里不触发、三种拦截）、四个键共同的拦截条件、既有 Tab 组、说明框组件。"""
    assert_probe_ok(pipeline, "keyboard")


def test_d03_app_probe(pipeline):
    """D06、D07：探针二——? 在 App 里打开说明框、打开期间 Ctrl+2 不切页、Esc 关掉；任务页与日志页的查找框带标记且 Ctrl+F 进得去；
    总览页没有查找框不拦；陈列页上 Ctrl+R 不拦。"""
    assert_probe_ok(pipeline, "app")


def test_d04_shell_tests_pass(pipeline):
    """D01、D02 / V05：desktop/shell 的 npm test（含执行端的 zoom.test.js）退出 0，tap 输出里有「# pass」、没有「# fail」。"""
    step = assert_step_ok(pipeline, "shell test")
    assert re.search(r"^# pass \d+", step.out, re.M), f"外壳 npm test 的输出里没有「# pass」：\n{step.tail}"
    assert not re.search(r"^# fail [1-9]", step.out, re.M), f"外壳 npm test 有失败：\n{step.tail}"
