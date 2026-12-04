"""T081 战前门禁：外壳放行剪贴板写入（合同 t081-desktop-shell-clipboard-write.v1，基线 c981e3b2——
desktop/shell/src/permissions.js 与 desktop/shell/tests/permissions.test.js 都不存在，main.js 的两个权限处理函数
还是一律拒绝，package.json 的 scripts.test 与 README 的「安全设置」都还是旧样子）。

被测对象（合同「Behavior contract」）：

- 判定模块：desktop/shell/src/permissions.js 的 allowPermission(permission, requestingUrl, allowNavigation) 五条规则。
- main.js 接线：顶层 require；guardedWindow 体内的请求处理函数与检查处理函数接同一条判定；计数与字面量不变。
- 外壳单元测试：desktop/shell/tests/permissions.test.js 在位、干净、用真的 isServiceUrl 与 isShellPageUrl；
  scripts.test 把它列进去。
- README：「## 安全设置」里那一句不再说「一律拒绝」。

基线上这些都不存在，所以失败落在「文件不存在／记号不在」与「没有东西可跑」这类断言上，不是收集失败：
模块级只导入标准库，仓库文件的读取、node 探针与变异演练都发生在夹具和用例函数里。

结构：

- 静态断言（``test_s*``）：S01 判定模块；S02 main.js 接线与计数；S03 package.json 与 permissions.test.js；S04 README 那一句。
- node 断言（``test_q*``，会话级夹具 ``shell``）：Q1 node 探针打在 permissions.js 上（五条规则、真的 isServiceUrl 与
  isShellPageUrl）；Q2 执行端的新测试在没改动的副本上全绿；Q3–Q6 把合同点名的变异与各条规则的改坏写法放进副本，
  执行端的新测试必须变红。这些检查只要 node（外壳的测试只用内置模块），不调 npm、不起 Vitest，所以不放 ``pipeline`` 夹具。
"""

import json
import re
import shutil
import subprocess
import time
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
SHELL = REPO_ROOT / "desktop" / "shell"

PERM_REL = "desktop/shell/src/permissions.js"
PERM_TEST_REL = "desktop/shell/tests/permissions.test.js"
PKG_REL = "desktop/shell/package.json"
MAIN_REL = "desktop/shell/main.js"
README_REL = "desktop/shell/README.md"

# 合同逐字写死的片段（比对时去空白、单引号当双引号，所以 main.js 现有的双引号风格同样过）
PERM_EXPORT = "module.exports = { allowPermission };"
PERM_REQUIRE = "const { allowPermission } = require('./src/permissions.js');"
REQ_TOKEN = "setPermissionRequestHandler("
CHECK_TOKEN = "setPermissionCheckHandler("
REQ_SHAPE = "callback(allowPermission(permission,details?.requestingUrl,allowNavigation))"
CHECK_SHAPE = "=>allowPermission(permission,details?.requestingUrl??requestingOrigin,allowNavigation)"
PKG_KEEP = {"name": "themistally-desktop-shell", "private": True, "version": "1.0.0", "type": "commonjs",
            "main": "main.js", "scripts.start": "electron .", "devDependencies": {"electron": "44.9.0"}}

# permissions.js 连注释都不许出现的词：t025 S03 的七条、t026／t030 的「只许在 main.js」、全外壳禁的两个通道字面量，
# 外加 require electron 与相对路径 require（合同第一节：不 require electron、不 require 任何相对路径）
PERM_FORBIDDEN = (
    (r"persist\s*:", "persist:"),
    (r"shell\s*:\s*true", "shell: true"),
    (r"\b(?:writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|"
     r"rename|renameSync|createWriteStream)\s*\(", "fs 写函数"),
    (r"\bfetch\s*\(", "fetch("),
    (r"net\s*\.\s*request", "net.request"),
    (r"autoUpdater", "autoUpdater"),
    (r"crashReporter", "crashReporter"),
    (r"\bdialog\b", "dialog"),
    (r"\bNotification\b", "Notification"),
    (r"\bshowItemInFolder\b", "showItemInFolder"),
    (r"\bshell\s*\.\s*openExternal\b", "shell.openExternal"),
    (r"\bhttp\s*\.\s*request\b", "http.request"),
    (r"\bipcMain\s*\.\s*on\b", "ipcMain.on"),
    (r"\bipcRenderer\s*\.\s*send\b", "ipcRenderer.send"),
    (r"require\s*\(\s*['\"]electron", "require electron"),
    (r"require\s*\(\s*['\"]\.{1,2}/", "相对路径 require"),
)

# 合同点名的变异与各条规则的改坏写法：old 是参考实现里的一行，new 是改坏后的那一行
REFERENCE_PERMISSION = '''"use strict";

const NAME = "clipboard-sanitized-write";

function allowPermission(permission, requestingUrl, allowNavigation) {
  if (permission !== NAME) return false;
  if (typeof requestingUrl !== "string") return false;
  if (typeof allowNavigation !== "function") return false;
  try {
    return allowNavigation(requestingUrl) === true;
  } catch {
    return false;
  }
}

module.exports = { allowPermission };
'''
GUARDED = "return allowNavigation(requestingUrl) === true;"
NAME_LINE = "  if (permission !== NAME) return false;"
PERM_MUTANTS = {
    "name-includes": (NAME_LINE, '  if (typeof permission !== "string" || !permission.includes(NAME)) return false;'),
    "name-prefix": (NAME_LINE, '  if (typeof permission !== "string" || !permission.startsWith(NAME)) return false;'),
    "name-reverse-includes": (NAME_LINE,
                              '  if (typeof permission !== "string" || !NAME.includes(permission)) return false;'),
    "name-case-fold": (NAME_LINE, '  if (typeof permission !== "string" || permission.toLowerCase() !== NAME) return false;'),
    "url-no-typeof": ('  if (typeof requestingUrl !== "string") return false;\n', ""),
    "truthy": (GUARDED, "return Boolean(allowNavigation(requestingUrl));"),
    "no-try": ("  try {\n    " + GUARDED + "\n  } catch {\n    return false;\n  }\n", "  " + GUARDED + "\n"),
    "no-origin": (GUARDED, "return true;"),
}
# main.js 的两处注册退回基线的一律拒绝：只改了另一边的写法
DENY_REQUEST = "setPermissionRequestHandler((_contents, _permission, callback) => callback(false));"
DENY_CHECK = "setPermissionCheckHandler(() => false);"
MAIN_MUTANTS = {
    "request-denies": (REQ_TOKEN, DENY_REQUEST),
    "check-denies": (CHECK_TOKEN, DENY_CHECK),
}
NAMED_NAME_MUTANTS = ("name-includes", "name-prefix", "name-reverse-includes")
RULE_MUTANTS = ("name-case-fold", "url-no-typeof", "truthy", "no-try")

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


def _flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return re.sub(r"\s+", "", text.replace("'", '"'))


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
    """token 形如 "setPermissionRequestHandler("：返回第一次调用（含括号）的 (起始下标, 文本)；找不到给 (-1, "")。"""
    at = text.find(token)
    if at < 0:
        return -1, ""
    end = _match_bracket(text, at + len(token) - 1)
    return (at, text[at:end + 1]) if end >= 0 else (at, "")


def _function_body(text, header):
    """header 形如 "function guardedWindow("：返回整个函数（参数表与函数体）的文本；找不到给空串。"""
    at = text.find(header)
    if at < 0:
        return ""
    params_end = _match_bracket(text, at + len(header) - 1)
    brace = text.find("{", params_end + 1) if params_end >= 0 else -1
    end = _match_bracket(text, brace) if brace >= 0 else -1
    return text[at:end + 1] if end >= 0 else ""


def _calls_outside_definitions(text, token, definition):
    """token 形如 "guardedWindow("：返回每一处调用的文本，紧跟在 definition（如 "function "）后面的那一处不算。"""
    found = []
    at = text.find(token)
    while at >= 0:
        if not definition or not text[max(0, at - len(definition)):at].endswith(definition):
            found.append(_call_span(text[at:], token)[1])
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


class Step:
    def __init__(self, argv, code, timed_out, out, seconds):
        self.argv = argv
        self.code = code
        self.timed_out = timed_out
        self.out = _ANSI.sub("", out)
        self.seconds = seconds

    @property
    def tail(self):
        return "\n".join(self.out.splitlines()[-40:])[-3000:]


def run_capture(argv, cwd, timeout):
    start = time.monotonic()
    try:
        proc = subprocess.run(argv, cwd=str(cwd), capture_output=True, timeout=timeout)
        code, timed_out, out = proc.returncode, False, proc.stdout + proc.stderr
    except subprocess.TimeoutExpired as exc:
        code, timed_out, out = None, True, (exc.stdout or b"") + (exc.stderr or b"")
    return Step(argv, code, timed_out, out.decode("utf-8", "replace"), time.monotonic() - start)


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用 node）
# ---------------------------------------------------------------------------

def test_s01_permission_module():
    """S01 / D01（合同「判定模块」）：src/permissions.js 在位，use strict，导出逐字，参数序逐字，纯函数、
    不 require electron、不 require 相对路径，连注释都不出现门禁扫的那串词。"""
    need_file(PERM_REL)
    text = read_rel(PERM_REL)
    code = strip_js_comments(text)
    flat = _flat(code)
    problems = []
    if not re.search(r"['\"]use strict['\"]", text):
        problems.append("permissions.js 应有 use strict")
    if _flat(PERM_EXPORT) not in flat:
        problems.append("permissions.js 应逐字导出 module.exports = { allowPermission };")
    signatures = ("allowPermission(permission, requestingUrl, allowNavigation)",
                  "allowPermission = (permission, requestingUrl, allowNavigation) =>")
    if not any(_flat(sig) in flat for sig in signatures):
        problems.append("allowPermission 的参数序应逐字是 (permission, requestingUrl, allowNavigation)")
    for pattern, what in PERM_FORBIDDEN:
        if re.search(pattern, text):
            problems.append(f"permissions.js 连注释都不许出现「{what}」：{pattern}")
    fail_if(problems, "判定模块（S01）")


def test_s02_main_wiring():
    """S02 / D02、D03、D04（合同「main.js 接线」）：顶层 require；guardedWindow 体内两处注册都接判定——
    请求处 callback( 包着判定结果并取 details.requestingUrl，检查处直接返回判定结果并回退 requestingOrigin；
    两个处理函数各只在这一处注册；五处 guardedWindow 调用仍都传 allowNavigation；计数与字面量一个没变。"""
    need_file(PERM_REL)
    text = read_rel(need_file(MAIN_REL))
    code = strip_js_comments(text)
    problems = []
    if _flat(PERM_REQUIRE) not in _flat(code):
        problems.append("main.js 顶层应有 const { allowPermission } = require('./src/permissions.js');")
    body = _function_body(code, "function guardedWindow(")
    if not body:
        problems.append("main.js 应有 function guardedWindow(…) {…}")
    else:
        request = _call_span(body, REQ_TOKEN)[1]
        if not request:
            problems.append("guardedWindow 体内应有 setPermissionRequestHandler(…) 的注册")
        else:
            flat = _flat(request)
            if REQ_SHAPE not in flat:
                problems.append("请求处理函数应是 callback(allowPermission(permission, details?.requestingUrl, "
                                f"allowNavigation))，现在是：{request.strip()}")
            if "callback(false)" in flat:
                problems.append("请求处理函数不再一律拒绝：不该还有 callback(false)")
        check = _call_span(body, CHECK_TOKEN)[1]
        if not check:
            problems.append("guardedWindow 体内应有 setPermissionCheckHandler(…) 的注册")
        else:
            flat = _flat(check)
            if CHECK_SHAPE not in flat:
                problems.append("检查处理函数应是 allowPermission(permission, details?.requestingUrl ?? requestingOrigin, "
                                f"allowNavigation)，现在是：{check.strip()}")
            if "=>false)" in flat:
                problems.append("检查处理函数不再一律拒绝：不该还有只回 false 的箭头函数")
    # 两个处理函数各只注册这一处：五个窗口都经同一个工厂拿自己的会话，别处再注册就绕开了判定
    for token, what in ((REQ_TOKEN, "setPermissionRequestHandler"), (CHECK_TOKEN, "setPermissionCheckHandler")):
        if code.count(token) != 1:
            problems.append(f"main.js 里 {what}( 应只注册一处（现在是 {code.count(token)} 处）")
    windows = [span for span in _calls_outside_definitions(code, "guardedWindow(", "function ") if span]
    if len(windows) != 5:
        problems.append(f"guardedWindow( 的调用应仍恰好五处（现在是 {len(windows)} 处，不计函数定义）")
    for index, span in enumerate(windows, 1):
        if "allowNavigation:" not in _flat(span):
            problems.append(f"第 {index} 处 guardedWindow 调用应仍传 allowNavigation")
    # 计数与字面量：前四项连注释一起数（合同「计数按原文数」），ipcMain.on 剥掉注释数
    for pattern, want in ((r"new\s+BrowserWindow\s*\(", 1), (r"\brunShell\s*\(", 1),
                          (r"\.protocol\.handle\s*\(", 1), (r"\bcreateHost\s*\(", 2)):
        got = len(re.findall(pattern, text))
        if got != want:
            problems.append(f"main.js 原文里 {pattern} 应恰好 {want} 处（现在是 {got} 处）")
    got = len(re.findall(r"\bipcMain\s*\.\s*on\s*\(", code))
    if got != 3:
        problems.append(f"main.js 里 ipcMain.on( 应仍恰好三处（现在是 {got} 处）")
    if "Menu.setApplicationMenu(null)" not in code:
        problems.append("Menu.setApplicationMenu(null) 应保留")
    if "zoom-changed" in text:
        problems.append("main.js 不接 zoom-changed（连注释都不写）")
    fail_if(problems, "main.js 接线（S02）")


def test_s03_package_and_executor_test():
    """S03 / D05、D06（合同「外壳单元测试」）：scripts.test 把 tests/permissions.test.js 列进去（tap 开关仍在清单之前、
    清单与 tests/ 下的 *.test.js 一一对应），package.json 其余键一字不动；permissions.test.js 用 node:test 与
    node:assert/strict、有真用例、用真的 isServiceUrl 与 isShellPageUrl、不加载 main.js、不许 skip/only/todo 与被禁的字面量。"""
    need_file(PERM_TEST_REL)
    pkg = json.loads(read_rel(PKG_REL))
    script = pkg["scripts"]["test"]
    problems = []
    if PKG_KEEP != {k: _pkg_get(pkg, k) for k in PKG_KEEP}:
        problems.append(f"package.json 除 scripts.test 外应一字不动：{PKG_KEEP}")
    tap_at = script.find("--test-reporter=tap")
    if not (0 <= tap_at < script.find("tests/permissions.test.js")):
        problems.append("scripts.test 里 --test-reporter=tap 应在清单之前，且清单里有 tests/permissions.test.js")
    listed = set(re.findall(r"tests/[\w.]+\.test\.js", script))
    actual = {f"tests/{p.name}" for p in (SHELL / "tests").glob("*.test.js")}
    if listed != actual:
        problems.append(f"scripts.test 的清单应与 tests/ 下的 *.test.js 一一对应：多出 {sorted(listed - actual)}，"
                        f"缺少 {sorted(actual - listed)}")
    text = read_rel(PERM_TEST_REL)
    code = strip_js_comments(text)
    for pattern, what in ((r"require\s*\(\s*['\"]electron", "require electron"),
                          (r"\bipcMain\s*\.\s*on\b", "ipcMain.on"), (r"\bipcRenderer\s*\.\s*send\b", "ipcRenderer.send"),
                          (r"\.skip\s*\(", ".skip("), (r"\.only\s*\(", ".only("), (r"\.todo\s*\(", ".todo(")):
        if re.search(pattern, text):
            problems.append(f"permissions.test.js 里不许出现 {what}")
    for piece in ("node:test", "node:assert/strict"):
        if piece not in text:
            problems.append(f"permissions.test.js 应使用 {piece}")
    if not re.search(r"\b(?:it|test)\s*\(", text):
        problems.append("permissions.test.js 里要有 it( 或 test( 的用例")
    # 用真的来源判定：从 src 引 window.js 与 shellprotocol.js，代码里用到两个判定
    for module, name in (("window.js", "isServiceUrl"), ("shellprotocol.js", "isShellPageUrl")):
        if not re.search(re.escape(module) + r"['\"]", text) or not re.search(r"\b" + name + r"\b", code):
            problems.append(f"permissions.test.js 应用真的 {name}（从 src/{module} 引），不用替身")
    # 核对 main.js 接线的那条用例只读 main.js 的文本，不加载它
    if re.search(r"require\s*\(\s*['\"][^'\"]*\bmain(?:\.js)?['\"]\s*\)", code):
        problems.append("permissions.test.js 只读 main.js 的文本，不许 require 它（main.js 一加载就要 electron）")
    fail_if(problems, "外壳用例与 package.json（S03）")


def test_s04_readme_security_sentence():
    """S04 / D06（合同「README」）：「## 安全设置」里那一句不再写「权限请求与权限检查一律拒绝」，
    改成写着 clipboard-sanitized-write 的说法；同一行的其余几处（new BrowserWindow、persist:、
    setWindowOpenHandler、will-navigate）照旧。"""
    text = read_rel(README_REL)
    problems = []
    if "权限请求与权限检查一律拒绝" in text:
        problems.append("README 里「权限请求与权限检查一律拒绝」应改成反映新规则的说法")
    at = text.find("## 安全设置")
    section = text[at:].split("\n## ", 1)[0] if at >= 0 else ""
    lines = [line for line in section.splitlines() if "权限请求与权限检查" in line]
    if not lines:
        problems.append("README「## 安全设置」里应有讲权限请求与权限检查的那一句")
    for line in lines:
        if "clipboard-sanitized-write" not in line:
            problems.append("那一句应写明只放行本窗口自己页面的剪贴板写入（clipboard-sanitized-write）")
        for piece in ("new BrowserWindow", "persist:", "setWindowOpenHandler", "will-navigate"):
            if piece not in line:
                problems.append(f"那一行应保留「{piece}」")
    fail_if(problems, "README 的那一句（S04）")


# ---------------------------------------------------------------------------
# node 探针：permissions.js 的五条规则（合同第一节）与真的 isServiceUrl／isShellPageUrl（D01、D03）。
# 每条检查是一次 eq( 调用，条数从探针源码数出来（PROBE_CHECKS），不手数；探针末尾打印「perm ok <条数>」。
# ---------------------------------------------------------------------------

NODE_PROBE = r'''
const { allowPermission } = require('./src/permissions.js');
const { isServiceUrl } = require('./src/window.js');
const { isShellPageUrl } = require('./src/shellprotocol.js');
const NAME = 'clipboard-sanitized-write';
const ORIGIN = 'http://127.0.0.1:8123';
const OWN = ORIGIN + '/';
const service = (url) => isServiceUrl(url, ORIGIN);
const yes = () => true;
// 抛异常也算不合格：记成 'THROWN …'，与期望值永不相等
const call = (permission, url, nav) => { try { return allowPermission(permission, url, nav); } catch (e) { return 'THROWN ' + e; } };
const checks = [];
const eq = (name, got, want) => checks.push([name, got === want, got, want]);
eq('导出的是函数', typeof allowPermission, 'function');
eq('规则 1 放行：权限名逐字相等', call(NAME, OWN, yes), true);
eq('规则 1 拒绝：超串 clipboard-sanitized-write2', call('clipboard-sanitized-write2', OWN, yes), false);
eq('规则 1 拒绝：子串 clipboard', call('clipboard', OWN, yes), false);
eq('规则 1 拒绝：大小写不同', call('Clipboard-Sanitized-Write', OWN, yes), false);
eq('规则 1 拒绝：空串', call('', OWN, yes), false);
eq('规则 1 拒绝：clipboard-read', call('clipboard-read', OWN, yes), false);
eq('规则 1 拒绝：notifications', call('notifications', OWN, yes), false);
eq('规则 1 拒绝：media', call('media', OWN, yes), false);
eq('规则 1 拒绝：geolocation', call('geolocation', OWN, yes), false);
eq('规则 2 拒绝：地址缺省', call(NAME, undefined, yes), false);
eq('规则 2 拒绝：地址是 null', call(NAME, null, yes), false);
eq('规则 2 拒绝：地址是数字', call(NAME, 7, yes), false);
eq('规则 2 拒绝：地址是对象', call(NAME, { origin: ORIGIN }, yes), false);
eq('规则 2 拒绝：地址是布尔', call(NAME, true, yes), false);
eq('规则 3 拒绝：allowNavigation 缺省', call(NAME, OWN, undefined), false);
eq('规则 3 拒绝：allowNavigation 是 null', call(NAME, OWN, null), false);
eq('规则 3 拒绝：allowNavigation 是字符串', call(NAME, OWN, 'yes'), false);
eq('规则 3 拒绝：allowNavigation 是数字', call(NAME, OWN, 1), false);
eq('规则 3 拒绝：allowNavigation 是对象', call(NAME, OWN, { call: () => true }), false);
eq('规则 3 拒绝：allowNavigation 是布尔', call(NAME, OWN, true), false);
eq('规则 4 拒绝：allowNavigation 回 false', call(NAME, OWN, () => false), false);
eq('规则 4 拒绝：allowNavigation 回 1', call(NAME, OWN, () => 1), false);
eq('规则 4 拒绝：allowNavigation 回 true 这个字符串', call(NAME, OWN, () => 'true'), false);
eq('规则 4 拒绝：allowNavigation 回对象', call(NAME, OWN, () => ({})), false);
eq('规则 4 拒绝：allowNavigation 回 null', call(NAME, OWN, () => null), false);
eq('规则 4 拒绝：allowNavigation 回 undefined', call(NAME, OWN, () => undefined), false);
eq('规则 4 拒绝：allowNavigation 抛错（自己不抛）', call(NAME, OWN, () => { throw new Error('boom'); }), false);
eq('规则 5 放行：三条都过', call(NAME, OWN, yes), true);
let seen;
call(NAME, OWN + 'attempt/x', (...args) => { seen = args; return true; });
eq('allowNavigation 收到的是 requestingUrl', seen === undefined ? '没有被调用' : String(seen[0]), OWN + 'attempt/x');
const svc = (url) => call(NAME, url, service);
eq('服务窗口放行：带尾斜杠的 origin', svc(OWN), true);
eq('服务窗口放行：带路径、查询串与 hash', svc(OWN + 'attempt/abc?tab=report#top'), true);
eq('服务窗口放行：不带尾斜杠的 origin 字符串', svc(ORIGIN), true);
eq('服务窗口拒绝：另一个端口', svc('http://127.0.0.1:9999/'), false);
eq('服务窗口拒绝：另一个主机 localhost', svc('http://localhost:8123/'), false);
eq('服务窗口拒绝：themis-shell://app/', svc('themis-shell://app/'), false);
eq('服务窗口拒绝：解析不了的地址', svc('not a url'), false);
eq('服务窗口拒绝：clipboard-read（凭据窗口同一条规则，只放写入）', call('clipboard-read', OWN, service), false);
const page = (url) => call(NAME, url, isShellPageUrl);
eq('外壳页窗口放行：themis-shell://app/', page('themis-shell://app/'), true);
eq('外壳页窗口放行：themis-shell://app/index.html#/first-run', page('themis-shell://app/index.html#/first-run'), true);
eq('外壳页窗口拒绝：http://127.0.0.1:8123/', page(OWN), false);
const bad = checks.filter((c) => !c[1]);
for (const c of bad) console.log('perm fail ' + c[0] + ' got=' + String(c[2]).slice(0, 200) + ' want=' + String(c[3]).slice(0, 200));
console.log('perm ' + (bad.length === 0 ? 'ok' : 'fail') + ' ' + checks.length);
process.exit(bad.length === 0 ? 0 : 1);
'''
PROBE_CHECKS = len(re.findall(r"(?<![\w.$])eq\(", NODE_PROBE))


# ---------------------------------------------------------------------------
# 会话级夹具：node 探针 + 变异演练（候选里还没有本片的文件时不跑 node）
# ---------------------------------------------------------------------------

class ShellRun:
    def __init__(self):
        self.reason = ""
        self.ran = False
        self.probe = None
        self.control = None
        self.mutants = {}    # 变异名 → 跑 tests/permissions.test.js 的那一步
        self.unapplied = {}  # 变异名 → 没能改上去的说明（夹具自检）


def _write(path, text):
    path.write_bytes(text.encode("utf-8"))


def _killed(step):
    return step.code not in (0, None) and not step.timed_out and bool(re.search(r"^# fail [1-9]", step.out, re.M))


@pytest.fixture(scope="session")
def shell(tmp_path_factory):
    run = ShellRun()
    missing = [rel for rel in (PERM_REL, PERM_TEST_REL, MAIN_REL) if not (REPO_ROOT / rel).is_file()]
    if missing:
        run.reason = "候选里还没有 T081 的文件（" + "、".join(missing) + "），没有东西可跑（基线上还没有实现）"
        return run
    node = shutil.which("node")
    if not node:
        run.reason = "找不到 node（shutil.which）"
        return run
    run.ran = True
    run.probe = run_capture([node, "-e", NODE_PROBE], SHELL, 120)
    # 副本只要跑 permissions.test.js 用得到的东西：main.js、package.json、src/ 与这份测试；变异只写进副本，仓库一个字不动
    copy = tmp_path_factory.mktemp("t081-shell") / "shell"
    copy.mkdir()
    for name in ("main.js", "package.json"):
        shutil.copy2(SHELL / name, copy / name)
    shutil.copytree(SHELL / "src", copy / "src")
    (copy / "tests").mkdir()
    shutil.copy2(SHELL / "tests" / "permissions.test.js", copy / "tests" / "permissions.test.js")
    originals = {"perm": (copy / "src" / "permissions.js", (REPO_ROOT / PERM_REL).read_text(encoding="utf-8")),
                 "main": (copy / "main.js", (SHELL / "main.js").read_text(encoding="utf-8"))}
    argv = [node, "--test", "--test-reporter=tap", "tests/permissions.test.js"]
    run.control = run_capture(argv, copy, 180)
    if run.control.code != 0:
        return run

    def restore():
        for path, text in originals.values():
            _write(path, text)

    for name, (old, new) in PERM_MUTANTS.items():
        if REFERENCE_PERMISSION.count(old) != 1:
            run.unapplied[name] = "参考实现里要改的那一行找不到或不唯一（夹具自检）"
            continue
        restore()
        _write(originals["perm"][0], REFERENCE_PERMISSION.replace(old, new))
        run.mutants[name] = run_capture(argv, copy, 180)
    # main.js 的两处注册各自退回基线的一律拒绝：改 guardedWindow 体内那一处调用，接收者与缩进照候选的原样
    for name, (token, deny) in MAIN_MUTANTS.items():
        main_text = originals["main"][1]
        body = _function_body(main_text, "function guardedWindow(")
        body_at = main_text.find(body) if body else -1
        at, span = _call_span(body, token)
        if body_at < 0 or not span:
            run.unapplied[name] = "main.js 的 guardedWindow 体内找不到要改回的那一处注册（夹具自检）"
            continue
        restore()
        _write(originals["main"][0], main_text[:body_at + at] + deny + main_text[body_at + at + len(span):])
        run.mutants[name] = run_capture(argv, copy, 180)
    restore()
    return run


# ---------------------------------------------------------------------------
# Q 系列：探针、执行端的新测试、变异演练
# ---------------------------------------------------------------------------

def test_q1_permission_probe(shell):
    """Q1 / D01、D03（合同第一节五条规则）：node 直接 require permissions.js——权限名逐字相等（超串、子串、大小写、空串、
    别的权限名都拒）、地址不是字符串拒（用总回真的 allowNavigation）、allowNavigation 不是函数或回的不是 true 或抛错拒、
    返回值严格是布尔；服务窗口用真的 isServiceUrl、外壳页窗口用真的 isShellPageUrl，跨来源拒。"""
    assert shell.ran, shell.reason
    step = shell.probe
    m = re.search(r"^perm (ok|fail) (\d+)$", step.out, re.M)
    assert step.code in (0, 1) and m, f"node 探针没有正常跑完：退出码 {step.code}\n{step.tail}"
    assert int(m.group(2)) == PROBE_CHECKS, f"node 探针应跑满 {PROBE_CHECKS} 条，实际 {m.group(2)}"
    assert m.group(1) == "ok", "\n".join(line for line in step.out.splitlines() if line.startswith("perm fail "))


def test_q2_executor_test_passes(shell):
    """Q2 / D05（V01）：执行端的 tests/permissions.test.js 在没改动的副本上退出 0，tap 输出有「# pass」、没有失败、跳过、待办。"""
    assert shell.ran, shell.reason
    step = shell.control
    m = re.search(r"^# pass (\d+)", step.out, re.M)
    assert step.code == 0 and m and int(m.group(1)) > 0, (
        f"tests/permissions.test.js 应全绿：退出码 {step.code}，用时 {step.seconds:.0f}s\n{step.tail}")
    assert not re.search(r"^# (fail [1-9]|skipped [1-9]|todo [1-9]|cancelled [1-9])", step.out, re.M), step.tail


def assert_mutants_killed(shell, names):
    assert shell.ran, shell.reason
    assert not shell.unapplied, f"变异没能改上去（夹具自检）：{shell.unapplied}"
    control = shell.control
    assert control.code == 0, (
        f"tests/permissions.test.js 在没改动的副本上就没全绿（退出码 {control.code}），谈不上杀变异：\n{control.tail}")
    for name in names:
        step = shell.mutants[name]
        assert _killed(step), (
            f"变异 {name} 没被 tests/permissions.test.js 抓住（合同 D05）：退出码 {step.code}，tap 输出尾部\n{step.tail}")


def test_q3_name_comparison_mutants_killed(shell):
    """Q3 / D05（点名变异一：权限名比较改成包含或前缀匹配）：包含（超串放过）、反向包含（子串与空串放过）、
    前缀匹配三种改坏写法各至少让执行端的一条用例变红。"""
    assert_mutants_killed(shell, NAMED_NAME_MUTANTS)


def test_q4_origin_check_mutant_killed(shell):
    """Q4 / D05（点名变异二：去掉来源判定）：不看 allowNavigation 的结果、直接放行，跨来源的用例应让它变红。"""
    assert_mutants_killed(shell, ("no-origin",))


def test_q5_one_handler_untouched_mutants_killed(shell):
    """Q5 / D05（点名变异三：请求与检查只改一边）：请求处理函数或检查处理函数任一处退回一律拒绝，
    执行端核对 main.js 接线的静态用例应让它变红。"""
    assert_mutants_killed(shell, tuple(MAIN_MUTANTS))


def test_q6_rule_mutants_killed(shell):
    """Q6 / D05（每条规则至少一个用例在它被改坏时失败）：比较不分大小写、去掉地址的字符串判定、把真值当成放行、
    去掉 try/catch，四种改坏写法各至少让执行端的一条用例变红。"""
    assert_mutants_killed(shell, RULE_MUTANTS)
