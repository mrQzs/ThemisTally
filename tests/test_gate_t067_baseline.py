"""T067 战前门禁（外壳侧）：系统托盘——用户关掉服务窗口只隐藏（服务继续跑、设置窗口与外壳页
状态都不变）、托盘菜单 [显示窗口] [退出]、[退出] 与主进程调 ``app.quit()`` 走同一条挂在
``before-quit`` 上的收尾（先关设置窗口、再收服务，服务以 0 退出外壳才以 0 退出），托盘随退出
销毁（合同 t067-desktop-tray.v1，基线 cd5e13de——没有托盘、没有关窗拦截、没有 before-quit）。

被测对象（只钉本片带来的行为；旧门禁 T025/T026/T030/T035/T039/T060/T061/T064/T065 的形状与
计数由 R01 照旧管，这里不重复冻结）：

- ``desktop/shell/src/tray.js``（新纯模块，不 require electron）：``trayTooltip(name)`` →
  ``"Themis Tally \\u2014 " + name``（U+2014 两侧各一个半角空格），空串 / null / undefined /
  非字符串退回 ``"Themis Tally"``；``closeAction({quitting, current, gone})`` → 只有
  ``quitting`` 不是严格 true、``current === true``、``gone !== true`` 时回 ``"hide"``，其余
  一律 ``"allow"``（三个标志只有严格等于 true 才算真，缺字段等价于假）。
- ``desktop/shell/tests/tray.test.js`` 与 ``package.json`` 的 ``scripts.test``：新测试文件点名
  进清单（``--test-reporter=tap`` 仍在清单之前），既有测试文件一个不删。
- ``main.js``：electron 解构加 ``Tray`` / ``nativeImage``，另 require ``./src/tray.js``；
  ``runShellPage`` 在 second-instance 注册之后、``const root`` 之前加 ``let tray = null;`` 与
  ``let quitting = false;`` 并紧挨着定义 ``showMainWindow()``（先活 ``serviceWindow`` 其次活
  ``shellWin``，``isMinimized()`` 先 ``restore()`` 再 ``show()`` 再 ``focus()``）；second-instance
  处理函数改成调 ``showMainWindow()``；``onRunning`` 里 ``trackWindow`` 成功之后给 ``opened``
  挂唯一一个 ``close`` 监听（判定经 ``closeAction``，不是 ``"hide"`` 就 return 放行，是才
  ``preventDefault()`` + ``hide()``），服务窗口就位后调 ``ensureTray(仓库名)``（设置条目的
  ``name``，取不到用仓库 id）；``ensureTray`` 只在 ``tray === null`` 时建一个 Tray（图标
  ``assets/icon-32.png``、菜单 [显示窗口] [退出]、单击图标等同 [显示窗口]、[退出] 调
  ``app.quit()``），``before-quit`` 只在这一处注册一次，每次调用都
  ``setToolTip(trayTooltip(仓库名))``；``before-quit`` 每次先 ``preventDefault()``、
  ``if (quitting) return;``、置 ``quitting = true``、销毁托盘、关活着的服务窗口（走既有
  ``tracked.closed`` 收尾），否则关活着的 ``shellWin``；意外退出的兜底与切换失败两处
  ``app.exit(1)`` 之前各销毁一次托盘；设置窗口 ``closed`` 里 ``serviceWindow.focus()`` 前加
  ``isVisible()`` 判断。
- ``desktop/shell/README.md``：首段改「关掉服务窗口只是缩到托盘」；「仍没有」那句删掉
  「托盘仍没有」；新增「## 托盘」一节（在「## 外壳页」与「## 外观」之间）；退出码表 0 那行改
  成从托盘点 [退出]；冒烟第 4 条的尾巴改成隐藏到托盘并加第 8 条托盘冒烟；宿主接口设置窗口
  那句与「从外壳页起服务」那条都按托盘语义改。

基线（cd5e13de）上这些记号与行为都不存在，所以失败落在「记号不在」「探针子进程退出码非 0」这类
断言上，不是收集失败：模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。外壳
探针是自包含的 ``node --test`` 文件（Node 自带；``desktop/shell`` 的纯逻辑模块不需要 Electron
本体，不需要 npm ci），Python 把探针源码写进系统临时目录、以仓库根为 cwd 运行、用完即删。本片
不碰 ``desktop/web``，没有 npm 流水线用例。

结构：

- 静态断言（``test_s*``，不用流水线）：tray.js 的导出与禁词（S01）；tray.test.js 与
  scripts.test（S02）；main.js 的 require（S03）；状态变量与 showMainWindow（S04）；关窗拦截
  （S05）；建托盘（S06）；before-quit 的收尾次序（S07）；两处报错退出前销毁托盘（S08）；
  设置窗口 focus 的 isVisible 判断（S09）；README（S10）。
- 外壳探针断言（``test_p01`` / ``test_p02``，跑 node --test，不需要依赖）：
  - P01 / D01：``trayTooltip`` 的逐字输出（U+2014 转义写法断言）与空名 / 非字符串兜底。
  - P02 / D01：``closeAction`` 的 8 种布尔组合、缺字段、非对象入参与「只有严格 true 才算真」。
"""

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
SHELL = REPO_ROOT / "desktop" / "shell"

# 词面禁令（合同 Repository facts 第 6 条：T026 LOCATION_RULES / T035 SRC_FORBIDDEN，连注释
# 一起扫）。新模块与新测试文件里一个都不许出现；正则带词边界，避免误伤 transform( 这类标识符。
FORBIDDEN_PATTERNS = (
    (re.compile(r"require\(\s*['\"]electron['\"]\s*\)"), "require(electron)"),
    (re.compile(r"\bipcMain\s*\.\s*on\s*\("), "ipcMain.on"),
    (re.compile(r"\bipcRenderer\s*\.\s*send\s*\("), "ipcRenderer.send"),
    (re.compile(r"\bdialog\b"), "dialog"),
    (re.compile(r"\bNotification\b"), "Notification"),
    (re.compile(r"\bshowItemInFolder\b"), "showItemInFolder"),
    (re.compile(r"shell\s*\.\s*openExternal"), "shell.openExternal"),
    (re.compile(r"\bfetch\s*\("), "fetch("),
    (re.compile(r"\bnet\s*\.\s*request\b"), "net.request"),
    (re.compile(r"\bautoUpdater\b"), "autoUpdater"),
    (re.compile(r"\bcrashReporter\b"), "crashReporter"),
    (re.compile(r"\bwriteFile\s*\("), "writeFile("),
    (re.compile(r"\bwriteFileSync\s*\("), "writeFileSync("),
    (re.compile(r"\bappendFile\s*\("), "appendFile("),
    (re.compile(r"\bmkdir\s*\("), "mkdir("),
    (re.compile(r"\brm\s*\("), "rm("),
    (re.compile(r"\bunlink\s*\("), "unlink("),
    (re.compile(r"\brename\s*\("), "rename("),
    (re.compile(r"persist:"), "persist:"),
    (re.compile(r"shell\s*:\s*true"), "shell: true"),
)


# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def _shell_read(rel: str) -> str:
    p = SHELL / rel
    assert p.is_file(), f"desktop/shell/{rel} 不存在"
    return _norm(p.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# JS 源码的区域提取：配平扫描（跳过字符串与注释），不按行号
# ---------------------------------------------------------------------------

def _match_bracket(text: str, open_at: int) -> int:
    """open_at 处是 '('、'{' 或 '['：返回与之配平的闭括号下标；配不上回 -1。跳过 // 与 /* */ 注释和字符串。"""
    opener = text[open_at]
    closer = {"(": ")", "{": "}", "[": "]"}[opener]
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
            i = n if j < 0 else j + 2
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


def _call_span(text: str, token: str):
    """token 形如 "createHost("：返回那次调用（含括号）的文本；找不到回 None。"""
    at = text.find(token)
    if at < 0:
        return None
    open_at = text.find("(", at)
    end = _match_bracket(text, open_at)
    return None if end < 0 else text[at:end + 1]


def _block_span(text: str, token: str):
    """token 形如 "module.exports = {"：返回那个块（含花括号）的文本；找不到回 None。"""
    at = text.find(token)
    if at < 0:
        return None
    open_at = text.find("{", at)
    end = _match_bracket(text, open_at)
    return None if end < 0 else text[at:end + 1]


def _prop_body(text: str, prop: str):
    """对象属性 prop 形如 "onRunning:"：值是箭头函数时返回它的函数体文本；找不到回 None。"""
    at = text.find(prop)
    if at < 0:
        return None
    arrow = text.find("=>", at)
    if arrow < 0:
        return None
    open_at = text.find("{", arrow)
    end = _match_bracket(text, open_at)
    return None if end < 0 else text[open_at:end + 1]


def _strip_js_comments(text: str) -> str:
    """删掉 // 与 /* */ 注释，字符串照抄；每个被删字符换成空格，长度不变（下标仍可用）。"""
    out = list(text)
    i = 0
    n = len(text)
    while i < n:
        c = text[i]
        if c == "/" and text[i + 1:i + 2] == "/":
            j = text.find("\n", i)
            j = n if j < 0 else j
            for k in range(i, j):
                out[k] = " "
            i = j
            continue
        if c == "/" and text[i + 1:i + 2] == "*":
            j = text.find("*/", i + 2)
            j = n if j < 0 else j + 2
            for k in range(i, j):
                if out[k] != "\n":
                    out[k] = " "
            i = j
            continue
        if c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            continue
        i += 1
    return "".join(out)


def _main_code() -> str:
    """main.js 剥注释之后的文本（形状扫描用它）。"""
    return _strip_js_comments(_shell_read("main.js"))


def _run_shell_page_body(code: str) -> str:
    """runShellPage 的函数体文本（含函数头；code 是剥过注释的 main.js）。"""
    at = code.find("async function runShellPage(")
    assert at >= 0, "main.js 缺 runShellPage"
    open_at = code.find("{", at)
    end = _match_bracket(code, open_at)
    assert end > 0, "runShellPage 的括号配不平"
    return code[at:end + 1]


def _func_body(code: str, name: str):
    """name 形如 "showMainWindow"：函数声明或 const/let 赋值的函数体（含花括号）；找不到回 None。"""
    m = re.search(rf"(function\s+{name}\s*\(|(?:const|let)\s+{name}\s*=)", code)
    if m is None:
        return None
    open_at = code.find("{", m.end())
    end = _match_bracket(code, open_at)
    return None if end < 0 else code[open_at:end + 1]


def _app_on_span(code: str, event: str):
    """event 形如 '"before-quit"'：返回 app.on(event, …) 整次调用（含括号）的文本；找不到回 None。"""
    at = code.find(event)
    if at < 0:
        return None
    reg = code.rfind("app.on", 0, at)
    if reg < 0:
        return None
    open_at = code.find("(", reg)
    end = _match_bracket(code, open_at)
    return None if end < 0 else code[reg:end + 1]


# ---------------------------------------------------------------------------
# 外壳探针：node --test（Node 自带，desktop/shell 的纯逻辑模块不需要依赖，不需要 npm ci）
# ---------------------------------------------------------------------------

def _run_probe(name: str, source: str, timeout: float = 300.0) -> subprocess.CompletedProcess:
    node = shutil.which("node")
    assert node, "本机没有 node，无法运行门禁探针"
    with tempfile.TemporaryDirectory(prefix="t067-gate-") as td:
        probe = Path(td) / f"{name}.test.js"
        probe.write_text(source, encoding="utf-8")
        return subprocess.run(
            [node, "--test", str(probe)],
            cwd=str(REPO_ROOT), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=timeout,
        )


def _expect_probe_pass(name: str, template: str) -> None:
    source = template.replace("@SHELL@", json.dumps(str(SHELL))[1:-1])
    proc = _run_probe(name, source)
    assert proc.returncode == 0, (
        f"探针 {name} 没有全绿（退出码 {proc.returncode}）：\n"
        f"--- stdout 末尾 ---\n{proc.stdout[-6000:]}\n--- stderr 末尾 ---\n{proc.stderr[-2000:]}"
    )


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_tray_module_static():
    """S01 / D01：src/tray.js 在位——module.exports 里有 trayTooltip 与 closeAction；
    不 require electron、没有 ipcMain.on / ipcRenderer.send、没有任何禁词（连注释一起扫）。"""
    text = _shell_read("src/tray.js")
    exports = _block_span(text, "module.exports = {")
    assert exports, "src/tray.js 要有 module.exports = { … }"
    for name in ("trayTooltip", "closeAction"):
        assert name in exports, f"module.exports 里要有 {name}"
    for pattern, label in FORBIDDEN_PATTERNS:
        assert not pattern.search(text), f"src/tray.js 连注释里都不许出现禁词 {label}"


def test_s02_tray_test_and_package():
    """S02 / D02：tests/tray.test.js 在位并写进 scripts.test（--test-reporter=tap 仍在文件清单
    之前、tests/ 下每一个 *.test.js 都在清单里）；新测试文件里没有 require(electron)、
    ipcMain.on、ipcRenderer.send 与任何禁词。"""
    probe = SHELL / "tests" / "tray.test.js"
    assert probe.is_file(), "desktop/shell/tests/tray.test.js 不存在"
    text = _norm(probe.read_text(encoding="utf-8"))
    for pattern, label in FORBIDDEN_PATTERNS:
        assert not pattern.search(text), f"tests/tray.test.js 连注释里都不许出现禁词 {label}"
    pkg = json.loads(_shell_read("package.json"))
    script = pkg["scripts"]["test"]
    assert "tests/tray.test.js" in script, "scripts.test 要把 tests/tray.test.js 加进文件清单"
    assert script.index("--test-reporter=tap") < script.index("tests/tray.test.js"), \
        "--test-reporter=tap 必须在文件清单之前（T035 S02 / T026 S02）"
    listed = [f"tests/{p.name}" for p in sorted((SHELL / "tests").glob("*.test.js"))]
    assert listed, "desktop/shell/tests 下要有测试文件"
    for entry in listed:
        assert entry in script, f"scripts.test 必须显式列出 {entry}（T026 S02 / T035 S02）"


def test_s03_main_requires():
    """S03 / D01：main.js 的 electron 解构里加 Tray 与 nativeImage；另加一行
    const { trayTooltip, closeAction } = require("./src/tray.js");。"""
    text = _shell_read("main.js")
    at = text.find('require("electron")')
    assert at >= 0, "main.js 要 require electron"
    decl = text[text.rfind("const", 0, at):at]
    assert re.search(r"\bTray\b", decl), "electron 的解构里要加 Tray"
    assert re.search(r"\bnativeImage\b", decl), "electron 的解构里要加 nativeImage"
    assert re.search(
        r'const\s*\{\s*trayTooltip\s*,\s*closeAction\s*\}\s*=\s*require\(\s*["\']\./src/tray\.js["\']\s*\)',
        text,
    ), 'main.js 要加 const { trayTooltip, closeAction } = require("./src/tray.js");'


def test_s04_state_and_show_main_window():
    """S04 / D05：runShellPage 里 second-instance 注册之后、const root 之前加 let tray = null;
    与 let quitting = false;，并紧挨着定义 showMainWindow()（先活 serviceWindow 其次活 shellWin，
    isMinimized() 先 restore() 再 show() 再 focus()）；second-instance 的处理函数改成调
    showMainWindow()；T064 S07 的形状窗口（second-instance 之后 1800 字）照旧满足。"""
    code = _main_code()
    rsp = _run_shell_page_body(code)
    si = rsp.find('"second-instance"')
    assert si >= 0, "runShellPage 里仍要注册 second-instance（T064）"
    root_at = rsp.find("const root")
    assert root_at > si, "const root 仍在 second-instance 注册之后"
    between = rsp[si:root_at]
    assert re.search(r"let\s+tray\s*=\s*null", between), \
        "second-instance 注册之后、const root 之前要加 let tray = null;"
    assert re.search(r"let\s+quitting\s*=\s*false", between), \
        "second-instance 注册之后、const root 之前要加 let quitting = false;"
    assert re.search(r"function\s+showMainWindow\s*\(|(?:const|let)\s+showMainWindow\s*=", between), \
        "showMainWindow 要定义在 second-instance 注册之后、const root 之前（T064 S07 的 1800 字窗口内）"
    body = _func_body(rsp, "showMainWindow")
    assert body, "showMainWindow 的函数体取不出来"
    for token in ("serviceWindow", "isDestroyed", "shellWin", "isMinimized"):
        assert token in body, f"showMainWindow 里要用 {token}"
    assert body.find("serviceWindow") < body.find("shellWin"), "先取活着的 serviceWindow，其次才是 shellWin"
    restore = re.search(r"\.\s*restore\s*\(", body)
    show = re.search(r"\.\s*show\s*\(", body)
    focus = re.search(r"\.\s*focus\s*\(", body)
    assert restore and show and focus, "showMainWindow 里要有 restore() / show() / focus()"
    assert body.find("isMinimized") < restore.start(), "isMinimized() 的判断在 restore() 之前"
    assert restore.start() < show.start() < focus.start(), "次序是 restore → show → focus"
    for early in ("createSettingsStore", "createHostRelay", "registerHostIpc", "openShellWindow", "new BrowserWindow"):
        assert early not in body, \
            f"showMainWindow 的定义里不许出现 {early}（它在锁与 const root 之间，T064 S07 查这一段）"
    handler = _app_on_span(rsp, '"second-instance"')
    assert handler, "second-instance 的注册取不出来"
    assert "showMainWindow" in handler, "second-instance 的处理函数要改成调 showMainWindow()"
    assert "isMinimized" not in handler, "取窗与聚焦的逻辑收进 showMainWindow，处理函数里不再写一份"
    seg = code[code.find('"second-instance"'):code.find('"second-instance"') + 1800]
    assert "restore" in seg and "focus" in seg, "T064 S07：second-instance 之后 1800 字里要能看到 restore 与 focus"
    assert seg.index("restore") < seg.index("focus"), "T064 S07：restore 在 focus 之前"
    assert "serviceWindow" in seg and "shellWin" in seg, "T064 S07：这一段里要提到 serviceWindow 与 shellWin"


def test_s05_close_interception():
    """S05 / D03：关服务窗口 = 隐藏——onRunning 里 trackWindow 成功之后（closedByShell = true
    那一段之前）给 opened 挂唯一一个 close 监听；判定经纯模块
    closeAction({ quitting, current: serviceWindow === opened, gone: serviceGone })，
    不是 "hide" 就 return 放行，是 "hide" 才 preventDefault() 再 opened.hide()。"""
    code = _main_code()
    rsp = _run_shell_page_body(code)
    onr = _prop_body(rsp, "onRunning:")
    assert onr, "runShellPage 里要能取到 onRunning 的函数体"
    idx_close = onr.find('on("close"')
    assert idx_close >= 0, "onRunning 里要给服务窗口挂 close 监听（用户关窗只隐藏）"
    assert onr.count('on("close"') == 1, "onRunning 里恰好一个 close 监听"
    assert "opened." in onr[max(0, idx_close - 12):idx_close], "close 监听要挂在 opened（本 run 的服务窗口）上"
    track_at = onr.find("trackWindow(")
    assert track_at >= 0 and track_at < idx_close, \
        "close 监听要挂在 trackWindow 成功之后（加载失败那次 opened.close() 在挂监听之前，天然放行）"
    assert onr.find("closedByShell = true") > idx_close, "close 监听要在 closedByShell = true 那一段之前挂上"
    open_at = onr.find("(", idx_close + 2)
    end = _match_bracket(onr, open_at)
    assert end > 0, "close 监听的括号配不平"
    span = onr[idx_close:end + 1]
    assert "closeAction" in span, "关窗判定要经纯模块 closeAction(…)"
    assert re.search(r"serviceWindow\s*===\s*opened", span), "current 实参照合同写 serviceWindow === opened"
    assert "serviceGone" in span, "gone 实参要读 serviceGone（意外退出那三条路先置真，天然放行）"
    assert '"hide"' in span, '判成 "hide" 才拦'
    prevent = re.search(r"preventDefault\s*\(", span)
    hide = re.search(r"opened\s*\.\s*hide\s*\(", span)
    assert prevent and hide, "拦下这次关闭要 preventDefault() 再 opened.hide()"
    assert span.find('"hide"') < prevent.start() < hide.start(), "次序：判定 → preventDefault() → hide()"
    assert 0 <= span.find("return") < prevent.start(), "结果不是 hide 就直接 return 放行（return 在 preventDefault 之前）"


def test_s06_tray_creation():
    """S06 / D04：ensureTray 在 runShellPage 的 helper 区定义；onRunning 里服务窗口就位之后调用
    （仓库名取设置条目的 name，取不到用仓库 id）；只有 tray === null 时建——全程一个 Tray，
    图标 assets/icon-32.png，菜单 [显示窗口] [退出]，单击图标与 [显示窗口] 都调 showMainWindow()，
    [退出] 调 app.quit()；before-quit 只在这一处注册一次；每次调用都 setToolTip(trayTooltip(仓库名))。"""
    code = _main_code()
    rsp = _run_shell_page_body(code)
    onr = _prop_body(rsp, "onRunning:")
    assert onr, "取不到 onRunning 的函数体"
    ready_at = onr.find("serviceWindow = opened")
    assert ready_at >= 0, "onRunning 里要先建服务窗口（基线行为）"
    assert onr.find("ensureTray(") > ready_at, "服务窗口就位之后才建托盘（onRunning 里调 ensureTray）"
    entry_at = onr.find("settings.repos.find")
    assert entry_at >= 0, "onRunning 开头要按仓库 id 从设置里查条目（基线行为）"
    assert ".name" in onr[entry_at:], "仓库名取设置条目的 name（trayTooltip 的实参从 entry.name 来）"
    body = _func_body(rsp, "ensureTray")
    assert body, "runShellPage 里要定义 ensureTray(仓库名)"
    assert re.search(r"tray\s*===\s*null|tray\s*!==\s*null", body), "只有 tray === null 时才建（全程一个 Tray）"
    assert rsp.count("new Tray(") == 1, "整个 runShellPage 只建一个 Tray（切换仓库不重建）"
    assert re.search(r"new\s+Tray\s*\(", body), "建托盘用 new Tray(…)"
    assert re.search(r"nativeImage\s*\.\s*createFromPath\s*\(", body), "图标用 nativeImage.createFromPath(…)"
    assert '"assets"' in body and '"icon-32.png"' in body, \
        '图标路径照合同写 path.join(__dirname, "assets", "icon-32.png")'
    assert re.search(r"Menu\s*\.\s*buildFromTemplate\s*\(", body), "菜单用 Menu.buildFromTemplate(…)"
    assert '"显示窗口"' in body, "菜单一项标签逐字 [显示窗口]"
    assert '"退出"' in body, "菜单另一项标签逐字 [退出]"
    click_at = body.find('on("click"')
    assert click_at >= 0, 'tray.on("click", …)：单击图标等同 [显示窗口]'
    click_open = body.find("(", click_at + 2)
    click_end = _match_bracket(body, click_open)
    assert click_end > 0 and "showMainWindow" in body[click_at:click_end + 1], \
        "单击图标要调 showMainWindow()"
    show_at = body.find('"显示窗口"')
    assert "showMainWindow" in body[show_at:show_at + 200], "[显示窗口] 的 click 要调 showMainWindow()"
    assert re.search(r"app\s*\.\s*quit\s*\(", body), "[退出] 的 click 调 app.quit()（走 before-quit 那条路）"
    assert code.count("app.quit(") == 1, "剥注释后全文件只有托盘 [退出] 这一处调 app.quit()"
    assert '"before-quit"' in body, "before-quit 只在建托盘的那一处注册（ensureTray 的 tray === null 分支里）"
    assert code.count('"before-quit"') == 1, "剥注释后 before-quit 全文件只注册一次（带参数分支不注册）"
    assert "setToolTip" in body and "trayTooltip" in body, "每次调用都 setToolTip(trayTooltip(仓库名))"


def test_s07_before_quit_handler():
    """S07 / D06：before-quit 的收尾——每次先 preventDefault()（Electron 默认退出会抢在
    flow.stop() 之前结束进程），再 if (quitting) return; 防重入，置 quitting = true，销毁托盘，
    然后关活着的服务窗口（放行，走既有 tracked.closed 收尾），否则关活着的外壳页窗口；
    app.exit(0) / app.exit(1) 的字面量照留（不包 helper）。"""
    code = _main_code()
    rsp = _run_shell_page_body(code)
    span = _app_on_span(rsp, '"before-quit"')
    assert span, "runShellPage 里要注册 before-quit（建托盘那一处）"
    prevent = re.search(r"preventDefault\s*\(", span)
    assert prevent, "before-quit 每次都先 preventDefault()"
    guard = re.search(r"if\s*\(\s*quitting\b", span)
    assert guard, "第二次及以后的 before-quit 要被 if (quitting) return; 挡住"
    assert "return" in span[guard.end():guard.end() + 80], "quitting 已置真就直接 return（防收尾重入）"
    assert prevent.start() < guard.start(), "preventDefault() 在 quitting 判定之前（每次都拦）"
    set_at = span.find("quitting = true")
    assert set_at > guard.start(), "过了重入检查才置 quitting = true"
    destroy = re.search(r"tray\s*\.\s*destroy\s*\(", span)
    assert destroy and destroy.start() > set_at, "置 quitting = true 之后销毁托盘"
    service = re.search(r"serviceWindow\s*\.\s*close\s*\(", span)
    shell = re.search(r"shellWin\s*\.\s*close\s*\(", span)
    assert service and shell, "服务窗口活着就关它（走既有收尾），否则关活着的 shellWin"
    assert destroy.start() < service.start() < shell.start(), \
        "次序：销毁托盘 → 关服务窗口 →（没有服务窗口才）关外壳页窗口"
    assert "isDestroyed" in span, "关窗前要判窗口还活着（isDestroyed）"


def test_s08_tray_destroy_on_error_exits():
    """S08 / D07：意外退出的兜底与切换失败这两处 app.exit(1) 之前各销毁一次托盘
    （不留孤儿图标）；两处 ERROR 行与 app.exit(1) 本身照留。"""
    code = _main_code()
    rsp = _run_shell_page_body(code)
    for marker in ("服务意外退出", "切换仓库后首次启动页开不出来"):
        at = rsp.find(marker)
        assert at >= 0, f"main.js 里要仍有写「{marker}」那行 ERROR 的收尾（基线行为）"
        exit_at = rsp.find("app.exit(1)", at)
        assert exit_at > at, f"「{marker}」之后要以 1 退出（基线行为）"
        assert re.search(r"tray\s*\.\s*destroy\s*\(", rsp[at:exit_at]), \
            f"「{marker}」那次 app.exit(1) 之前要销毁托盘（if (tray !== null) tray.destroy();）"


def test_s09_settings_focus_visible():
    """S09 / D08：设置窗口 closed 里只有服务窗口可见时才 focus()（服务窗口隐藏到托盘时不把它
    弹出来）；serviceWindow.focus( 的形状仍匹配（T060 S03）。"""
    code = _main_code()
    rsp = _run_shell_page_body(code)
    body = _func_body(rsp, "createSettingsWindow")
    assert body, "runShellPage 里要仍有 createSettingsWindow"
    visible = re.search(r"serviceWindow\s*\.\s*isVisible\s*\(", body)
    focus = re.search(r"serviceWindow\s*\.\s*focus\s*\(", body)
    assert visible, "关掉设置窗口回焦点前先判 serviceWindow.isVisible()"
    assert focus, "serviceWindow.focus( 的形状要留着（T060 S03）"
    assert visible.start() < focus.start(), "isVisible() 的判断在 focus() 之前"


def test_s10_readme():
    """S10 / D10：README——新增「## 托盘」一节（在「## 外壳页」与「## 外观」之间，讲清图标、
    提示文字、菜单、隐藏语义、second-instance 共用显示、before-quit 同一条退出、托盘随退出销毁、
    切换仓库换提示）；首段改成关掉服务窗口只是缩到托盘；「仍没有」那句删掉「托盘仍没有」；
    退出码表 0 那行改成从托盘点 [退出]（「第二份」留着）；冒烟第 4 条的尾巴改成隐藏到托盘并加
    第 8 条托盘冒烟；宿主接口设置窗口那句与「从外壳页起服务」那条都按托盘语义改。"""
    text = _shell_read("README.md")
    lines = text.split("\n")
    tray_head = text.find("\n## 托盘")
    assert tray_head >= 0, "README 要新增「## 托盘」一节"
    shell_head = text.find("\n## 外壳页")
    look_head = text.find("\n## 外观")
    assert shell_head >= 0 and look_head >= 0, "「## 外壳页」与「## 外观」两节要还在"
    assert shell_head < tray_head < look_head, "「## 托盘」要放在「## 外壳页」之后、「## 外观」之前"
    next_head = text.find("\n## ", tray_head + 5)
    section = text[tray_head:next_head if next_head > 0 else len(text)]
    for needle in ("icon-32", "显示窗口", "退出", "隐藏", "second-instance", "before-quit", "app.quit", "切换仓库"):
        assert needle in section, f"「## 托盘」一节要写清 {needle}"
    assert "Themis Tally \u2014" in section, "「## 托盘」一节要写出提示文字 Themis Tally — <仓库名>（U+2014，两侧各一空格）"
    assert "外壳页在本片就位" not in section, "「## 托盘」一节不许出现「外壳页在本片就位」（全文件只在一行）"
    frame = [line for line in lines if "外壳页在本片就位" in line]
    assert len(frame) == 1, "「外壳页在本片就位」全文件只在一行（T064 S10）"
    frame_line = frame[0]
    assert "托盘" in frame_line, "那句仍要提到托盘（本片做了，改成已就位的说法）"
    assert "单实例" not in frame_line and "多仓库切换" not in frame_line, "不许把单实例与多仓库切换又列回去"
    assert "托盘仍没有" not in text, "本片做了托盘，全文件不许再出现「托盘仍没有」"
    intro = text[:text.find("## 安装")]
    assert "缩到托盘" in intro or "隐藏到托盘" in intro, "首段要改成：关掉服务窗口只是缩到托盘、服务继续跑"
    assert "stdin" in intro, "首段仍要写从托盘点 [退出] 才以 stdin 的 EOF 结束服务"
    zero = None
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("| **0**"):
            zero = stripped
    assert zero, "退出码表要仍有 0 那行"
    assert "第二份" in zero, "退出码表 0 那行的「第二份」必须留着"
    assert "从托盘点" in zero and "托盘" in zero, "退出码表 0 那行要改成「从托盘点 [退出]（或主进程调 app.quit()）且服务以 0 退出」"
    smoke_at = text.find("## 手工冒烟")
    assert smoke_at >= 0, "「手工冒烟」一节要还在"
    smoke_end = text.find("\n## ", smoke_at)
    smoke = text[smoke_at:smoke_end if smoke_end > 0 else len(text)]
    smoke_lines = smoke.split("\n")
    item4 = next((line for line in smoke_lines if line.strip().startswith("4.")), None)
    assert item4, "冒烟第 4 条要还在"
    for needle in ("并显示退出码", "本机服务意外退出", "themis-shell://app/index.html#/service-status", "重启服务", "T032 已落地，页面点得动"):
        assert needle in item4, f"冒烟第 4 条前面一个字都不许动（缺 {needle}；T039 S06）"
    assert "隐藏到托盘" in item4 or "缩到托盘" in item4, "冒烟第 4 条的尾巴要改成窗口隐藏到托盘、服务继续跑"
    assert "服务继续跑" in item4 and "从托盘点" in item4, "冒烟第 4 条的尾巴要从托盘点 [退出] 才收服务"
    item8 = next((line for line in smoke_lines if line.strip().startswith("8.")), None)
    assert item8, "冒烟要加第 8 条（托盘冒烟）"
    for needle in ("托盘", "隐藏", "显示窗口", "退出"):
        assert needle in item8, f"冒烟第 8 条要写到 {needle}"
    settings_line = next((line for line in lines if "设置窗口只此一个" in line), None)
    assert settings_line, "宿主接口一节设置窗口那一条要还在"
    assert "托盘" in settings_line and "留着" in settings_line, \
        "设置窗口那条要改成：从托盘点 [退出]、服务窗口真被关掉时它跟着关（隐藏到托盘时设置窗口留着）"
    run_at = text.find("### 从外壳页起服务")
    assert run_at >= 0, "「从外壳页起服务」小节要还在"
    run_end = text.find("\n## ", run_at)
    run_section = text[run_at:run_end if run_end > 0 else len(text)]
    assert "隐藏到托盘" in run_section or "缩到托盘" in run_section, \
        "「从外壳页起服务」要改成：用户关掉服务窗口只是隐藏到托盘、服务继续跑"
    assert "从托盘点" in run_section, "「从外壳页起服务」要写从托盘点 [退出]（或主进程调 app.quit()）才收服务"
    assert "服务没有以 0 正常退出" in run_section, "那一行 ERROR 与以 1 退出的规则照旧"


# ---------------------------------------------------------------------------
# P 系列：外壳探针（node --test，被测模块只在探针里 require；行为断言都在探针里）
# ---------------------------------------------------------------------------

PROBE_TOOLTIP = r'''
const test = require("node:test");
const assert = require("node:assert/strict");
const tray = require("@SHELL@/src/tray.js");

test("导出形状：恰好 trayTooltip 与 closeAction 两个函数（D01）", () => {
  assert.deepEqual(Object.keys(tray).sort(), ["closeAction", "trayTooltip"]);
  assert.equal(typeof tray.trayTooltip, "function", "trayTooltip 必须是函数");
  assert.equal(typeof tray.closeAction, "function", "closeAction 必须是函数");
});

test("trayTooltip(名字)：逐字 \"Themis Tally \\u2014 名字\"（U+2014，两侧各一个半角空格）（D01）", () => {
  assert.equal(tray.trayTooltip("demo"), "Themis Tally \u2014 demo");
  assert.equal(tray.trayTooltip("仓库 甲"), "Themis Tally \u2014 仓库 甲");
});

test("有名字的结果没有尾随空白（D01）", () => {
  const got = tray.trayTooltip("demo");
  assert.ok(!/\s$/.test(got), "不许有尾随空白");
  assert.ok(got.startsWith("Themis Tally \u2014 "), "前缀逐字是 \"Themis Tally \\u2014 \"");
});

test("空名 / null / undefined / 非字符串 → 逐字 \"Themis Tally\"（没有破折号、没有尾随空格）（D01）", () => {
  for (const bad of ["", null, undefined, 0, 123, true, {}, []]) {
    assert.equal(tray.trayTooltip(bad), "Themis Tally", "入参 " + JSON.stringify(bad));
  }
  assert.equal(tray.trayTooltip("").length, "Themis Tally".length);
});
'''


def test_p01_tray_tooltip_probe():
    """P01 / D01：trayTooltip 真跑——有名字逐字 `Themis Tally \u2014 名字`（U+2014 转义写法断言），
    空名 / null / undefined / 非字符串退回 `Themis Tally`；模块只导出这两个函数。"""
    _expect_probe_pass("t067-tray-tooltip", PROBE_TOOLTIP)


PROBE_CLOSE_ACTION = r'''
const test = require("node:test");
const assert = require("node:assert/strict");
const tray = require("@SHELL@/src/tray.js");

test("8 种布尔组合：只有 {quitting:false,current:true,gone:false} 回 \"hide\"，其余 7 种回 \"allow\"（D01）", () => {
  for (const q of [false, true]) {
    for (const c of [false, true]) {
      for (const g of [false, true]) {
        const want = (!q && c && !g) ? "hide" : "allow";
        assert.equal(tray.closeAction({ quitting: q, current: c, gone: g }), want,
          JSON.stringify({ q, c, g }));
      }
    }
  }
});

test("缺 current 或整个空对象 → \"allow\"（缺字段等价于假，current 不为严格 true 就放行）（D01）", () => {
  assert.equal(tray.closeAction({}), "allow");
  assert.equal(tray.closeAction({ quitting: false, gone: false }), "allow", "current 缺等价于假");
});

test("入参不是对象 → \"allow\"，不抛错（D01）", () => {
  for (const bad of [null, undefined, 0, 123, "x"]) {
    assert.equal(tray.closeAction(bad), "allow", "入参 " + JSON.stringify(bad));
  }
});

test("三个标志只有严格等于 true 才算真：0 / null / undefined 一律算假（D01）", () => {
  assert.equal(tray.closeAction({ quitting: 0, current: true, gone: false }), "hide", "quitting:0 算假");
  assert.equal(tray.closeAction({ quitting: null, current: true, gone: undefined }), "hide");
  assert.equal(tray.closeAction({ quitting: false, current: 1, gone: false }), "allow", "current:1 不算真");
  assert.equal(tray.closeAction({ quitting: false, current: "yes", gone: false }), "allow");
  assert.equal(tray.closeAction({ quitting: false, current: true, gone: 0 }), "hide", "gone:0 算假");
  assert.equal(tray.closeAction({ quitting: false, current: true, gone: null }), "hide");
});
'''


def test_p02_close_action_probe():
    """P02 / D01：closeAction 真跑——8 种布尔组合、缺字段、非对象入参、「只有严格 true 才算真」
    的边界（0 / null / undefined 算假；current 的真值但非严格 true 算假）。"""
    _expect_probe_pass("t067-close-action", PROBE_CLOSE_ACTION)






