# -*- coding: utf-8 -*-
"""T103 战前门禁：七端页页头的「跑站主回归…」与它的对话框（路线图 D2c 片 B 之二）。

合同 t103-desktop-hub-sweep-ui.v1（基线 4067f0e）。页头的 actions 槽里一枚全局按钮，loading、data、empty、error 四态都看得到、都可点；
点开自动预览（POST /api/v1/preview、正文只有 action 与 args、args 是空对象、时限 30 秒），六行逐字与 notes；预览说正在跑或待跑时
[确认标记] 禁用（以预览为准）；确认打 POST /api/v1/hub/sweep、正文逐字只有 {confirmation}、时限 90 秒；成功后显示已标好那一行（审计号从
内核多行 JSON 回执里解析）、不重读页面；409 的四档各有说法，五种失败都清掉预览；关框后焦点回到页头按钮，按钮回到未打开态。

基线上 api.ts 没有 previewHubSweep 等三个函数、hub-logic.ts 没有四个纯函数、mock/hub-sweep.ts、writes/HubSweepDialog.tsx、
writes/hub-sweep-dialog.css 与四份包内测试都不存在，HubStatusPage.tsx 没有 actions，所以失败落在「文件不存在 / 记号不在」这类断言上，
不是收集失败：模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里；被测的新模块只在 Vitest 探针源码里（运行时才落地）import。

结构：
- 静态断言（``test_s*``，不用流水线）：api.ts 数据层（S01）；hub-logic.ts 纯函数（S02）；HubStatusPage.tsx 接线（S03）；
  新文件：夹具、对话框与样式（S04）；执行端的四份测试（S05）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：前端探针落在 ``desktop/web/gate-probe/`` 下跑。
  候选里没有本片的标记时不调 npm、不起 vitest。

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

API_REL = "desktop/web/src/api.ts"
LOGIC_REL = "desktop/web/src/pages/readonly1/hub-logic.ts"
PAGE_REL = "desktop/web/src/pages/HubStatusPage.tsx"
MOCK_REL = "desktop/web/src/mock/hub-sweep.ts"
DIALOG_REL = "desktop/web/src/writes/HubSweepDialog.tsx"
CSS_REL = "desktop/web/src/writes/hub-sweep-dialog.css"

EXECUTOR_TESTS = (
    "desktop/web/tests/hub-sweep-api.test.ts",
    "desktop/web/tests/hub-sweep-logic.test.ts",
    "desktop/web/tests/hub-sweep-dialog.test.tsx",
    "desktop/web/tests/page-hub-sweep.test.tsx",
)
#: 真实模式（注入假 live client）必须有的一份：D07「夹具模式与真实模式都有用例」
REAL_MODE_TESTS = (
    "desktop/web/tests/hub-sweep-api.test.ts",
    "desktop/web/tests/hub-sweep-dialog.test.tsx",
)

# 合同钉死的界面文案（「…」是 U+2026）
ENTRY = "跑站主回归…"
TITLE = "跑站主回归"
LOADING = "预览中…"
PREVIEW_LABELS = ("当前末端", "上次回归", "结论", "上次末端", "门禁份数", "在跑或待跑")
NEVER = "还没跑过"
CONFIRM = "确认标记"
REPREVIEW = "重新预览"
CLOSE = "关闭"
DASH = "—"
STALE = "预览之后站主回归的标记或末端变了，请重新预览"
NO_REASON = "预览没有成功，内核没有给出原因，请重新预览"
UNKNOWN = "结果未知，请重新预览核对"
DONE_HEAD = "已标好站主回归"
LOGIC_WORDS = ("正在跑", "待跑", "没有", "通过（一过性", "条）", "没过（退出", "supervisor 下一轮起回归", "审计")

# 夹具的原文（合同第 3 节；12 位末端从 40 位上取，不手写）
HEAD40 = "1111111111111111111111111111111111111111"
LAST_HEAD40 = "2222222222222222222222222222222222222222"
HEAD12 = HEAD40[:12]
LAST_AT = "2026-12-05T02:00:00Z"
AUDIT = "aud-0123456789abcdef0123456789abcdef"
MOCK_CONFIRMATION = "cf-hub-sweep-0123456789abcdefghijklmnopqrst"
NOTE_PENDING = "已有一份站主回归待跑（末端 111111111111）：supervisor 会起它，不用再标（这时确认会被拒绝）"
NOTE_RUNNING = "站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起（这时确认会被拒绝）"
E_EXIT3 = "ERROR: 站主回归正在跑：等它跑完（结果记进 owner-sweep.json）再起"
E_STALE = "ERROR: 站主回归的标记、末端或在跑的回归 在预览之后变了：什么也没写，重新预览"
E_EXPIRED = "ERROR: 确认号无效、已过期或已用过：请重新预览"
E_PREVIEW_FAIL = "ERROR: 预览不合格"
E503_BUSY = "ERROR: 服务繁忙，请稍后重试"
MOCK_SCENARIOS = ("preview-busy", "hub-running", "exit3", "stale", "expired", "preview-fail", "busy")

PREVIEW_PATH = "/api/v1/preview"
SEND_PATH = "/api/v1/hub/sweep"
STATUS_PATH = "/api/v1/hub/status"
CSS_CLASSES = ("hsp-dialog", "hsp-rows", "hsp-row", "hsp-label", "hsp-value", "hsp-notes", "hsp-error", "hsp-done")
PAGE_CHILDREN = "{(data, reload) => <HubStatusView data={data} getLetters={getHubLetters} getInbox={getHubInbox} reload={reload} />}"
PAGE_TOKENS = ("PageFrame", 'title="七端与信箱"', "load={getHubStatus}", '"这个仓库还没有 hub 的主任务"', "hub-StatusView", PAGE_CHILDREN)
T101_MOCK_IMPORT = ("import { mockPreviewHubRecheck, mockStartHubRecheckJob, mockGetHubRecheckJob, mockCancelHubRecheckJob } "
                    "from './mock/hub-recheck';")
SWEEP_MOCK_IMPORT = "import { mockPreviewHubSweep, mockSendHubSweep } from './mock/hub-sweep';"
ACTION_IMPORT = "import { HubSweepAction } from '../writes/HubSweepDialog';"
ACTION_PROP = "actions={<HubSweepAction />}"

ASSUMPTIONS = (
    "HubStatusPage「只多一个 import 与一个 actions 属性」：门禁钉 children 逐字、title / load / isEmpty / 空态 title 记号、去注释后无 description、"
    "actions 恰好一处且是 actions={<HubSweepAction />}；此外有没有多改别处由评审看 diff",
    "时限按 D03 钉死：预览 30 秒、确认 90 秒（api.ts 既有的 PREVIEW_TIMEOUT_SECONDS 与 WRITE_TIMEOUT_SECONDS）",
    "样式表的八个类名（hsp-dialog、hsp-rows、hsp-row、hsp-label、hsp-value、hsp-notes、hsp-error、hsp-done）按合同括号里的清单钉："
    "样式表里都有规则、对话框里都用上；对话框里别的类名只许 tt-num",
    "预览请求在跑时 footer 给不给 [重新预览] 合同没写：探针只断言这时没有 [确认标记]、Esc 不关、点 footer 里的按钮不发第二个请求",
    "关框后的焦点：探针先让页头按钮获得焦点再点它（浏览器里点按钮本来就会聚焦），Dialog 的 useOverlayFocus 把焦点还给打开前的元素",
    "「上次回归」的时刻是本地时间 MM-DD HH:mm，随机器时区变：探针把显示出来的月日时分按本地时间拼回日期，与夹具时刻的瞬时相等",
    "夹具各档的 exit_code（expired 档是 null、exit3 是 3、stale 是 4）在界面上分不出来，探针在夹具模式下经 sendHubSweep 直接核回执",
    "流水线只跑本门禁的一份前端探针；G01 的 600 秒里预算压在 570 秒以内",
)

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)
_CSS_COMMENT = re.compile(r"/\*.*?\*/", re.S)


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
    return "\n".join(lines)[-max_chars:]


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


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


def _squash(text):
    return re.sub(r"\s+", "", text)


def _one_quote(text):
    return text.replace("'", '"')


def _flat(text):
    """逐字片段的比对形：去空白、单引号当双引号。"""
    return _squash(_one_quote(text))


def _braced_body(text, head):
    """text 里 head 之后第一对花括号里的正文（空表给空串；找不到给 None）。"""
    start = text.find(head)
    if start < 0:
        return None
    open_at = text.find("{", start)
    if open_at < 0:
        return None
    depth = 0
    for index in range(open_at, len(text)):
        if text[index] == "{":
            depth += 1
        elif text[index] == "}":
            depth -= 1
            if depth == 0:
                return text[open_at + 1:index]
    return None


def _ordered(text, pieces):
    """pieces 按先后次序都出现在 text 里。"""
    at = -1
    for piece in pieces:
        at = text.find(piece, at + 1)
        if at < 0:
            return False
    return True


def _jsx_tag(flat, start):
    """flat 里从 start（某个 <名字 处）起到这个标签收尾的 > 之前的一段；花括号里的 > 不算。"""
    if start < 0:
        return ""
    depth = 0
    for index in range(start, len(flat)):
        char = flat[index]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
        elif char == ">" and depth <= 0:
            return flat[start:index + 1]
    return flat[start:]


def _fn_region(code, head):
    """去注释后的 code 里，从 head 那个声明起、到下一个顶层声明之前的一段；找不到给空串。"""
    start = code.find(head)
    if start < 0:
        return ""
    ends = [at for at in (code.find("\nexport ", start + 1), code.find("\nfunction ", start + 1),
                          code.find("\nconst ", start + 1), code.find("\ninterface ", start + 1),
                          code.find("\nimport ", start + 1)) if at >= 0]
    return code[start:min(ends) if ends else len(code)]


def _swap_null(kind):
    """「number | null」换成「null | number」（没有 | 的原样）。"""
    left, _, right = kind.partition(" | ")
    return f"{right} | {left}" if right else kind


def _field_in(body_flat, field, kind):
    """类型字面量里有一行 field: kind;（可带 ?；单引号当双引号、空白不敏感；A | null 与 null | A 两种先后都认）。"""
    closed = body_flat + "}"
    return any(_flat(f"{field}{opt}{written}{end}") in closed
               for written in (kind, _swap_null(kind)) for opt in (": ", "?: ") for end in (";", "}"))


def _type_decl(code, name):
    return re.search(r"export\s+(?:interface|type)\s+" + name + r"\b[^{]*\{", code)


def _value_imports(code, module):
    """code 里从 module 的运行时（值）导入：import { … } from '<module>'，花括号里的名字不全是 `type X`（`import type {` 不算）。"""
    found = []
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module) + r"['\"]", code):
        names = [part.strip() for part in m.group(1).split(",") if part.strip()]
        if names and not all(re.match(r"type\b", name) for name in names):
            found.append(m.group(0))
    return found


def _imports_name(code, module, name):
    """code 从 module 的运行时导入里带着 name（写成 import type 或 `type name` 的不算）。"""
    return any(re.search(r"(?<!type\s)" + re.escape(name) + r"\b", imp) for imp in _value_imports(code, module))


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


NETWORK_RE = re.compile(r"\b(?:fetch|XMLHttpRequest|EventSource|WebSocket)\b")
HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F])")
COLOR_FUNC_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)[ \t]*\(", re.I)


def scan_forbidden(text, label):
    """网络整词、井号十六进制、颜色函数按全文原文扫（注释与字符串都算）。"""
    problems = []
    for m in NETWORK_RE.finditer(text):
        problems.append(f"{label} 出现网络整词 {m.group(0)}")
    for m in HEX_RE.finditer(text):
        problems.append(f"{label} 出现井号十六进制 {m.group(0)}（注释里写也不行）")
    for m in COLOR_FUNC_RE.finditer(text):
        problems.append(f"{label} 出现颜色函数名加括号 {m.group(0)}")
    return problems


def css_problems(css_text, label):
    """新样式表的通用规矩（照 hub-budget-dialog.css）：类名统一 hsp- 前缀、只用 --tt-* 令牌、不写十六进制与颜色函数、
    不出现 transparent / none / inherit / currentcolor、除 0 与 1px 外的 px 字面量所在行带出处注释。"""
    css = strip_css_comments(css_text)
    problems = []
    stray = sorted({name for name in re.findall(r"\.([A-Za-z_][\w-]*)", css) if not name.startswith("hsp-")})
    if stray:
        problems.append(f"{label} 的类名统一 hsp- 前缀，出现了别的类名：{stray[:10]}")
    if "var(--tt-" not in css:
        problems.append(f"{label} 只用 --tt-* 令牌")
    other = re.search(r"var\(\s*--(?!tt-)[\w-]+", css)
    if other is not None:
        problems.append(f"{label} 只用 --tt-* 令牌，出现了别的变量：{other.group(0)}")
    keyword = re.search(r"\b(?:transparent|none|inherit|currentcolor)\b", css, re.I)
    if keyword is not None:
        problems.append(f"{label} 不出现 {keyword.group(0)} 一类关键字")
    for line in css_text.splitlines():
        for m in re.finditer(r"(?<![\w.])(\d+(?:\.\d+)?)px", line):
            if m.group(1) not in ("0", "1") and "/*" not in line:
                problems.append(f"{label} 的 {m.group(0)} 字面量所在行应带 /* 出处注释 */：{line.strip()[:60]}")
    return problems

# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_api_data_layer():
    """S01 / D03、D08（数据层，源码层）：api.ts 文件头「14 个读函数」不动、不写 export async function、export type WriteAction 不加 hub.sweep；
    T101 末尾那一行 mock/hub-recheck 的 import 原样在；sweep 段追加在它之后、文件末尾再加一行 mock/hub-sweep 的 import；
    四个接口（字段照合同）与三个 export function（签名照合同）；预览打 /api/v1/preview、正文 { action: 'hub.sweep', args: {} }、
    时限 PREVIEW_TIMEOUT_SECONDS，夹具分支转 mockPreviewHubSweep()；确认打 /api/v1/hub/sweep、正文逐字 { confirmation }、
    时限 WRITE_TIMEOUT_SECONDS，夹具分支转 mockSendHubSweep(confirmation)；parseHubSweepReceipt 用换行拼起来 JSON.parse、点到三个键；
    不出现联网词。请求与守卫的行为由前端探针核对。"""
    text = read_rel(API_REL)
    api = strip_ts_comments(text)
    api_flat = _flat(api)
    problems = []
    if "14个读函数" not in _flat(text.split("\n", 1)[0]):
        problems.append("api.ts 文件头的「14 个读函数」不动")
    if re.search(r"export\s+async\s+function", api) is not None:
        problems.append("api.ts 不许 export async function（t088 钉着；新段落一律 export function）")
    union = re.search(r"export\s+type\s+WriteAction\s*=\s*([^;]*);", api)
    if union is not None and "hub.sweep" in union.group(1):
        problems.append("export type WriteAction 不加 hub.sweep（sweep 的两个函数不进联合）")
    if _flat(T101_MOCK_IMPORT) not in api_flat:
        problems.append("api.ts 里 T101 末尾那一行 import { mockPreviewHubRecheck, … } from './mock/hub-recheck'; 应原样在（本片只在它之后追加）")
    if _flat(SWEEP_MOCK_IMPORT) not in api_flat:
        problems.append("api.ts 末尾应再加一行 import { mockPreviewHubSweep, mockSendHubSweep } from './mock/hub-sweep';")
    if not _ordered(api_flat, [_flat(T101_MOCK_IMPORT), "exportinterfaceHubSweepLast", _flat(SWEEP_MOCK_IMPORT)]):
        problems.append("sweep 段应追加在 T101 那一节之后：接口在 T101 的 import 之后，mock/hub-sweep 的 import 在最后")
    for name, fields in (
        ("HubSweepLast", (("head", "string | null"), ("at", "string | null"), ("exit", "number | null"), ("passed", "boolean | null"),
                          ("flaky", "string[]"), ("gates", "number | null"))),
        ("HubSweepPreview", (("head", "string | null"), ("last", "HubSweepLast | null"), ("running", "boolean"), ("pending", "boolean"))),
        ("HubSweepPreviewData", (("preview", "HubSweepPreview"), ("notes", "string[]"), ("confirmation", "string"))),
        ("HubSweepReceipt", (("pending", "string | null"), ("since", "string | null"), ("audit", "string | null"))),
    ):
        decl = _type_decl(api, name)
        if not decl:
            problems.append(f"api.ts 应导出类型 export interface {name}")
            continue
        body = _flat(_braced_body(api, decl.group(0)) or "")
        for field, kind in fields:
            if not _field_in(body, field, kind):
                problems.append(f"{name} 里应有字段 {field}: {kind}")
    for sig in ("exportfunctionpreviewHubSweep():Promise<HttpReply<HubSweepPreviewData>>",
                "exportfunctionsendHubSweep(confirmation:string):Promise<HttpReply<null>>",
                "exportfunctionparseHubSweepReceipt(output:readonlystring[]):HubSweepReceipt"):
        if sig not in api_flat:
            problems.append(f"api.ts 应导出 {sig}")
    body = _flat(_fn_region(api, "function previewHubSweep("))
    for piece in ('"/api/v1/preview"', ',{action:"hub.sweep",args:{}}', ",PREVIEW_TIMEOUT_SECONDS)", "mockPreviewHubSweep()"):
        if piece not in body:
            problems.append(f"previewHubSweep 里看不到 {piece}（真实分支 client.post<unknown>('/api/v1/preview', "
                            "{ action: 'hub.sweep', args: {} }, PREVIEW_TIMEOUT_SECONDS)；夹具分支 mockPreviewHubSweep()）")
    body = _flat(_fn_region(api, "function sendHubSweep("))
    for piece in ('"/api/v1/hub/sweep"', ",{confirmation},", "WRITE_TIMEOUT_SECONDS)", "mockSendHubSweep(confirmation)"):
        if piece not in body:
            problems.append(f"sendHubSweep 里看不到 {piece}（真实分支 client.post<null>('/api/v1/hub/sweep', {{ confirmation }}, "
                            "WRITE_TIMEOUT_SECONDS)；夹具分支 mockSendHubSweep(confirmation)）")
    body = _flat(_fn_region(api, "function parseHubSweepReceipt("))
    for key in ("pending", "since", "audit"):
        if not re.search(r"['\"]" + key + r"['\"]|\." + key + r"\b", body):
            problems.append(f"parseHubSweepReceipt 里应点到键 {key}（各行用换行拼起来再 JSON.parse，取 pending、since、audit）")
    for piece in ("JSON.parse(", _flat("join('\\n')")):
        if piece not in body:
            problems.append(f"parseHubSweepReceipt 里看不到 {piece}（各行用换行拼起来再 JSON.parse）")
    problems += scan_forbidden(text, "api.ts")
    fail_if(problems, "api.ts 数据层（D03、D08）")


def test_s02_hub_logic_pure_functions():
    """S02 / D05、D08（纯函数，源码层）：hub-logic.ts 末尾那一行 import type 加上 HubSweepPreview 与 HubSweepReceipt（T101 的两个仍在）；
    四个 export function（签名照合同）追加在那一行之后；对 ../../api 只 import type；新函数不碰 DOM、不引计时器；
    「上次回归」的时刻用既有的 hubClock（不另导出）；全文不出现「重新读取」与联网词；第 4 节的文案逐字在文件里。逐值由前端探针核对。"""
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    typed = re.search(r"import\s+type\s+\{([^}]*)\}\s*from\s+['\"]\.\./\.\./api['\"]", code)
    names = [part.strip() for part in typed.group(1).split(",")] if typed else []
    for name in ("HubRecheckPreview", "HubRecheckResult", "HubSweepPreview", "HubSweepReceipt"):
        if name not in names:
            problems.append(f"hub-logic.ts 末尾那一行应是 import type {{ HubRecheckPreview, HubRecheckResult, HubSweepPreview, HubSweepReceipt }} "
                            f"from '../../api'; 缺 {name}")
    for sig in ("exportfunctionhubSweepHead12(head:string|null):string",
                "exportfunctionhubSweepPreviewRows(preview:HubSweepPreview):{label:string;value:string}[]",
                "exportfunctionhubSweepDisabled(preview:HubSweepPreview):boolean",
                "exportfunctionhubSweepDoneLine(receipt:HubSweepReceipt):string"):
        if sig not in flat:
            problems.append(f"hub-logic.ts 应导出 {sig}")
    heads = ("export function hubSweepHead12(", "export function hubSweepPreviewRows(", "export function hubSweepDisabled(",
             "export function hubSweepDoneLine(")
    for head in heads:
        region = _fn_region(code, head)
        if region and re.search(r"\b(?:document|window|setTimeout|setInterval)\b", region) is not None:
            problems.append(f"{head[:-1]} 是纯函数：不碰 DOM、不引计时器")
    if typed and not _ordered(code, [typed.group(0), heads[0]]):
        problems.append("sweep 的四个纯函数应追加在那一行 import type 之后")
    if _value_imports(code, "../../api"):
        problems.append("hub-logic.ts 对 ../../api 只做类型导入（import type）")
    if _flat("export function hubClock(") in flat:
        problems.append("hubClock 仍是模块内私有：不另导出")
    if "hubClock(" not in _fn_region(code, "export function hubSweepPreviewRows("):
        problems.append("「上次回归」的时刻应用既有的 hubClock（不另写格式化函数）")
    if "重新读取" in text:
        problems.append("hub-logic.ts 不出现「重新读取」（一律写「重读」）")
    for word in PREVIEW_LABELS + (NEVER, DONE_HEAD) + LOGIC_WORDS + ("已标好站主回归（末端", "）：supervisor", "，审计"):
        if _flat(word) not in flat:
            problems.append(f"合同钉死的文案要逐字出现在 hub-logic.ts 里：{word}")
    problems += scan_forbidden(text, "hub-logic.ts")
    fail_if(problems, "hub-logic.ts 纯函数（D05、D08）")


def test_s03_page_wiring():
    """S03 / D01、D09（页面接线，源码层）：HubStatusPage.tsx 加一行 import { HubSweepAction } from '../writes/HubSweepDialog' 与恰好一处
    actions={<HubSweepAction />}；children 逐字、title、load、isEmpty 是模块级标识符、空态 title、仍从 ./readonly1/hub-StatusView 引视图；
    去掉注释后不出现 description（t072 S08）。四态看得见、可点由前端探针核对。"""
    page_text = read_rel(PAGE_REL)
    page = strip_ts_comments(page_text)
    flat = _flat(page)
    problems = []
    for token in PAGE_TOKENS:
        if _flat(token) not in flat:
            problems.append(f"页面应含逐字片段「{token}」")
    if not re.search(r"isEmpty=\{[A-Za-z_$][\w$]*\}", page):
        problems.append("isEmpty 应仍是模块级函数标识符（不是内联箭头函数）")
    if not re.search(r"import\s*\{\s*HubStatusView\s*\}\s*from\s*['\"]\./readonly1/hub-StatusView['\"]", page):
        problems.append("页面仍应从 './readonly1/hub-StatusView' 引入视图（t085）")
    if "description" in page:
        problems.append("页面不写 description（t072 S08）")
    if _flat(ACTION_IMPORT) not in flat:
        problems.append(f"页面应加一行 {ACTION_IMPORT}")
    if _flat(ACTION_PROP) not in flat:
        problems.append(f"PageFrame 应加一个 {ACTION_PROP} 属性")
    if len(re.findall(r"actions=\{", flat)) != 1:
        problems.append("页面的 actions 属性恰好一处")
    problems += scan_forbidden(page_text, "HubStatusPage.tsx")
    fail_if(problems, "HubStatusPage.tsx 接线（D01、D09）")

def test_s04_new_files_mock_dialog_css():
    """S04 / D02、D04–D06、D11（新文件，源码层）：mock/hub-sweep.ts 导出两个桩函数、对 ../api 只 import type、不用计时器、不引 JSON 模块、
    情景从 ./writes 的 writeScenario 读；五档预览与四档确认的原文逐字在；成功回执用 JSON.stringify(…, null, 2).split('\\n') 造多行 output；
    writes/HubSweepDialog.tsx 导出 HubSweepDialog({ onClose }) 与 HubSweepAction()、自己 import ./hub-sweep-dialog.css、运行时引 api 的三个函数、
    hub-logic 的四个纯函数、components 的 Button 与 Dialog；逐字文案在；页头按钮 secondary、sm、不带 aria-label；[确认标记] primary、
    [重新预览] 与 [关闭] secondary；dismissible={busy === 'none'}；样式表类名 hsp- 前缀、只用 --tt-* 令牌。行为由前端探针核对。"""
    problems = []
    mock_text = need_file(MOCK_REL)
    mock_code = strip_ts_comments(mock_text)
    mock_flat = _flat(mock_code)
    for sig in ("exportfunctionmockPreviewHubSweep():Promise<HttpReply<HubSweepPreviewData>>",
                "exportfunctionmockSendHubSweep("):
        if sig not in mock_flat:
            problems.append(f"src/mock/hub-sweep.ts 应导出 {sig}…")
    if not re.search(r"exportfunctionmockSendHubSweep\(_?confirmation:string\):Promise<HttpReply<null>>", mock_flat):
        problems.append("src/mock/hub-sweep.ts 应导出 export function mockSendHubSweep(confirmation: string): Promise<HttpReply<null>>")
    if re.search(r"import\s+['\"]\.\./api['\"]", mock_code) is not None or _value_imports(mock_code, "../api"):
        problems.append("src/mock/hub-sweep.ts 对 ../api 只做类型导入（import type），不做运行时导入")
    if re.search(r"\b(?:setTimeout|setInterval)\b", mock_code) is not None:
        problems.append("src/mock/hub-sweep.ts 不用计时器")
    if re.search(r"import\s+\w+\s+from\s+['\"][^'\"]*\.json['\"]", mock_text) is not None:
        problems.append("src/mock/hub-sweep.ts 不引 JSON 模块")
    if not _imports_name(mock_code, "./writes", "writeScenario"):
        problems.append("src/mock/hub-sweep.ts 应从 './writes' 运行时引 writeScenario（情景按 ?write= 分档，不改 SCENARIOS）")
    for word in (MOCK_CONFIRMATION, HEAD40, LAST_HEAD40, LAST_AT, AUDIT, NOTE_PENDING, NOTE_RUNNING,
                 E_EXIT3, E_STALE, E_EXPIRED, E_PREVIEW_FAIL, E503_BUSY):
        if _flat(word) not in mock_flat:
            problems.append(f"src/mock/hub-sweep.ts 里应逐字出现：{word}")
    for token in MOCK_SCENARIOS + ("JSON.stringify(", _flat("null, 2).split('\\n')")):
        if _flat('"' + token + '"') not in mock_flat and _flat(token) not in mock_flat:
            problems.append(f"src/mock/hub-sweep.ts 里看不到 {token}")
    problems += scan_forbidden(mock_text, "hub-sweep.ts")

    dialog_text = need_file(DIALOG_REL)
    dialog_code = strip_ts_comments(dialog_text)
    dialog_flat = _flat(dialog_code)
    for sig in ("exportfunctionHubSweepDialog({onClose}:{onClose:()=>void})", "exportfunctionHubSweepAction()"):
        if sig not in dialog_flat:
            problems.append(f"writes/HubSweepDialog.tsx 应导出 {sig}")
    if re.search(r"import\s*['\"]\./hub-sweep-dialog\.css['\"]\s*;", dialog_code) is None:
        problems.append("HubSweepDialog.tsx 应自己 import './hub-sweep-dialog.css'")
    for module, names in (("../api", ("previewHubSweep", "sendHubSweep", "parseHubSweepReceipt")),
                          ("../pages/readonly1/hub-logic", ("hubSweepHead12", "hubSweepPreviewRows", "hubSweepDisabled", "hubSweepDoneLine")),
                          ("../components", ("Button", "Dialog"))):
        for name in names:
            if not _imports_name(dialog_code, module, name):
                problems.append(f"HubSweepDialog.tsx 应从 '{module}' 运行时引 {name}（写成 import type 或 `type {name}` 的不算）")
    for word in (ENTRY, TITLE, LOADING, CONFIRM, REPREVIEW, CLOSE, STALE, NO_REASON, UNKNOWN):
        if _flat(word) not in dialog_flat:
            problems.append(f"合同钉死的记号要逐字出现在 HubSweepDialog.tsx 里：{word}")
    if _flat("dismissible={busy === 'none'}") not in dialog_flat:
        problems.append("HubSweepDialog.tsx 的 Dialog 应 dismissible={busy === 'none'}（busy 不为 none 时不可关）")
    if _flat('title="跑站主回归"') not in dialog_flat:
        problems.append('对话框标题应逐字是「跑站主回归」（<Dialog title="跑站主回归"…）')
    for label, variant, size in ((ENTRY, "secondary", "sm"), (CONFIRM, "primary", None), (REPREVIEW, "secondary", None), (CLOSE, "secondary", None)):
        at = dialog_flat.find(">" + _flat(label) + "</Button>")
        if at < 0:
            problems.append(f"HubSweepDialog.tsx 里应有可见文字「{label}」的 <Button>")
            continue
        tag = _jsx_tag(dialog_flat, dialog_flat.rfind("<Button", 0, at))
        if f'variant="{variant}"' not in tag:
            problems.append(f"「{label}」按钮应 variant=\"{variant}\"")
        if size is not None and f'size="{size}"' not in tag:
            problems.append(f"「{label}」按钮应 size=\"{size}\"")
        if label == ENTRY and "aria-label" in tag:
            problems.append("页头按钮不设 aria-label（可访问名就是可见文字）")
    used = set()
    for listing in re.findall(r'className="([^"]*)"', dialog_code):
        used.update(part for part in listing.split() if part)
    used.update(re.findall(r"\bhsp-[a-z0-9]+", dialog_code))
    stray = sorted(name for name in used if not name.startswith("hsp-") and name != "tt-num")
    if stray:
        problems.append(f"HubSweepDialog.tsx 的类名只用 hsp- 前缀（等宽字体类 tt-num 除外），出现了别的：{stray[:10]}")
    for name in CSS_CLASSES:
        if name not in used:
            problems.append(f"HubSweepDialog.tsx 应用到样式表的类 {name}")
    problems += scan_forbidden(dialog_text, "HubSweepDialog.tsx")

    css_text = need_file(CSS_REL)
    css = strip_css_comments(css_text)
    for name in CSS_CLASSES:
        if not re.search(r"\." + re.escape(name) + r"(?![\w-])", css):
            problems.append(f"hub-sweep-dialog.css 应有 .{name} 的规则")
    problems += css_problems(css_text, "hub-sweep-dialog.css")
    problems += scan_forbidden(css_text, "hub-sweep-dialog.css")
    fail_if(problems, "新文件：夹具、对话框与样式（D02、D04–D06、D11）")


def test_s05_executor_tests():
    """S05 / D07、D14（合同 Steps 7）：执行端的四份用例在位、每份不少于 3 条 it(、不用 skip / only / todo；数据层与对话框两份注入假 live client
    （真实模式）。逐项断言由 V01、V04 背书。"""
    problems = []
    for rel in EXECUTOR_TESTS:
        text = need_file(rel)
        code = strip_ts_comments(text)
        count = len(re.findall(r"^\s*it\(", code, re.M))
        if count < 3:
            problems.append(f"{rel} 不少于 3 条 it(，实际 {count}")
        problems += [f"{rel}：{p}" for p in _no_skip_marks(text)]
        if rel in REAL_MODE_TESTS and "setLiveClientForTests" not in code:
            problems.append(f"{rel} 应有用 setLiveClientForTests 注入假客户端的真实模式用例（D07）")
    fail_if(problems, "执行端的四份用例（Steps 7）")

# ---------------------------------------------------------------------------
# Vitest 探针（前端）：直接渲染 HubStatusPage（夹具模式四态走 ?mock=；真实模式经 setLiveClientForTests 注入按路径回话的假客户端，
# 预览与确认的回执照内核 kit_roles.py:2199–2202 的真实输出写）。本片没有作业、没有轮询、没有计时器，不用假计时器。
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_WEB = {
    "@ENTRY@": _js(ENTRY),
    "@TITLE@": _js(TITLE),
    "@LOADING@": _js(LOADING),
    "@PREVIEW_LABELS@": _js(list(PREVIEW_LABELS)),
    "@NEVER@": _js(NEVER),
    "@CONFIRM@": _js(CONFIRM),
    "@REPREVIEW@": _js(REPREVIEW),
    "@CLOSE@": _js(CLOSE),
    "@STALE@": _js(STALE),
    "@NO_REASON@": _js(NO_REASON),
    "@UNKNOWN@": _js(UNKNOWN),
    "@HEAD40@": _js(HEAD40),
    "@LAST_HEAD40@": _js(LAST_HEAD40),
    "@LAST_AT@": _js(LAST_AT),
    "@AUDIT@": _js(AUDIT),
    "@MOCK_CONFIRMATION@": _js(MOCK_CONFIRMATION),
    "@NOTE_PENDING@": _js(NOTE_PENDING),
    "@NOTE_RUNNING@": _js(NOTE_RUNNING),
    "@E_EXIT3@": _js(E_EXIT3),
    "@E_STALE@": _js(E_STALE),
    "@E_EXPIRED@": _js(E_EXPIRED),
    "@E_PREVIEW_FAIL@": _js(E_PREVIEW_FAIL),
    "@E503_BUSY@": _js(E503_BUSY),
    "@PREVIEW_PATH@": _js(PREVIEW_PATH),
    "@SEND_PATH@": _js(SEND_PATH),
    "@STATUS_PATH@": _js(STATUS_PATH),
}

VITEST_PROBE_WEB = r'''// T103 门禁探针（前端）：页头「跑站主回归…」在 loading / data / empty / error 四态的 .tt-page__actions 里都有、可点、secondary、sm、没有 aria-label；
// 挂载不发预览；点开自动预览（POST /api/v1/preview、正文只有 action 与 args、args 是空对象、时限 30）、标题、六行逐字与 notes、
// footer 是 primary [确认标记] 与 secondary [重新预览]；预览说待跑或正在跑时 [确认标记] 禁用；确认 POST /api/v1/hub/sweep、正文逐字只有 { confirmation }、
// 时限 90；已标好那一行、footer 只剩 [关闭]、不重读页面；关框后焦点回到页头按钮、再点回到第一步；409 退出 4 / 退出 3 / 确认号失效、200 ok 假、
// 没有 messages、Promise 被拒各有说法并清掉预览；[重新预览] 清掉错误后重新预览；预览与确认在跑时 Esc 不关、不发第二个请求；预览被拒与 503；
// 回执解析不出时的三种写法与 parseHubSweepReceipt；<redacted> 按未知与数据层守卫；纯函数取值；夹具模式五档预览与四档确认。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import HubStatusPage from '../src/pages/HubStatusPage';
import { parseHubSweepReceipt, previewHubSweep, sendHubSweep } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { hubSweepDisabled, hubSweepDoneLine, hubSweepHead12, hubSweepPreviewRows } from '../src/pages/readonly1/hub-logic';
import { HUB_STATUS_DATA } from '../src/mock/hub-status';
import type { HubSweepPreview, HubSweepReceipt } from '../src/api';

interface Raw { status: number; body: unknown }
interface Call { via: string; path: string; body: unknown; timeout: number | undefined }
const PREVIEW_PATH = @PREVIEW_PATH@;
const SEND_PATH = @SEND_PATH@;
const STATUS_PATH = @STATUS_PATH@;
const HEAD40 = @HEAD40@;
const LAST_AT = @LAST_AT@;
const AUDIT = @AUDIT@;
const CONFIRMATION = 'cf-hub-sweep-1';

// 信封照服务的写路由：成功是 200、退出 0；失败时状态码、退出码与 messages 原样
const envOf = (data: unknown, exit: number | null, messages: string[] = [], output: string[] = []) =>
  ({ ok: exit === 0, exit_code: exit, data, output, messages, command: ['config', 'hub', 'sweep', '--json'], elapsed_ms: 0 });
const LAST = { head: @LAST_HEAD40@, at: @LAST_AT@, exit: 0, passed: true, flaky: [], gates: 102 };
const previewOf = (patch: Record<string, unknown> = {}) => ({ head: HEAD40, last: LAST, running: false, pending: false, ...patch });
// 预览回执照服务：内核 dry-run 的 JSON 拿掉顶层 state 整份放进 data.preview（内核那层的 preview 在 data.preview.preview、notes 在 data.preview.notes），
// 确认号在 data.confirmation（与 hub.budget、hub.recheck 同一形状）。成功的预览要带退出码 0（ok 才为真）：ok 为假时客户端照合同把 data 置 null
const previewReply = (inner: unknown, notes: string[] = []): Raw =>
  ({ status: 200, body: { ...envOf({ preview: { dry_run: true, action: 'hub.sweep', preview: inner, needs_yes: false, notes }, confirmation: CONFIRMATION }, 0) } });
// 确认回执照内核 _print_json（indent=2）的多行 stdout：pending、since、audit、notes
const receiptLines = (receipt: Record<string, unknown>) => JSON.stringify(receipt, null, 2).split('\n');
const FULL_RECEIPT = { pending: HEAD40, since: LAST_AT, audit: AUDIT, notes: [] };

// 假客户端照真实传输层（live/transport.ts）回话：读只有 /api/v1/hub/status 一条（回夹具数据），写按路径分预览与确认；别的读拿到永不兑现的 Promise。
// hold 让某一种请求挂起（看 busy 期间的表现），rejectNext 让下一种请求被拒（看「结果未知」）。
const log: Call[] = [];
let previewReplyNow: () => Raw = () => previewReply(previewOf());
let sendReplyNow: () => Raw = () => ({ status: 200, body: envOf(null, 0, [], receiptLines(FULL_RECEIPT)) });
let rejectNext: 'none' | 'preview' | 'send' = 'none';
let hold: 'none' | 'preview' | 'send' = 'none';
let release: (() => void) | null = null;
function attempt(kind: 'preview' | 'send', reply: () => Raw): Promise<Raw> {
  if (hold === kind) return new Promise<Raw>((resolve) => { release = () => { hold = 'none'; resolve(reply()); }; });
  if (rejectNext === kind) { rejectNext = 'none'; return Promise.reject(new Error('断线')); }
  try { return Promise.resolve(reply()); } catch (error) { return Promise.reject(error); }
}
const statusEnvelope = { ok: true, exit_code: 0, data: HUB_STATUS_DATA, output: [], messages: [], command: ['config', 'hub', 'status', '--json'], elapsed_ms: 0 };
const fakeClient = {
  get: (path: string): Promise<unknown> => {
    log.push({ via: 'get', path, body: undefined, timeout: undefined });
    if (path === STATUS_PATH) return Promise.resolve(statusEnvelope);
    return new Promise(() => {});
  },
  post: (path: string, body: unknown, timeout?: number): Promise<Raw> => {
    log.push({ via: 'post', path, body, timeout });
    if (path === PREVIEW_PATH) return attempt('preview', previewReplyNow);
    if (path === SEND_PATH) return attempt('send', sendReplyNow);
    return Promise.reject(new Error('意外的写路径 ' + path));
  },
} as unknown as LiveClient;

const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const buttons = (el: Element | Document | null) => Array.from((el ?? document).querySelectorAll('button'));
const btn = (el: Element | Document | null, label: string) => buttons(el).find((b) => text(b) === label);
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const shown = () => text(dialog());
const footer = () => buttons(dialog()?.querySelector('.tt-dialog__footer') ?? null).map(text);
const footerBtn = (label: string) => btn(dialog()?.querySelector('.tt-dialog__footer') ?? null, label);
const pairs = () => Array.from(dialog()?.querySelectorAll('dt') ?? []).map((dt) => [text(dt), text(dt.nextElementSibling)] as [string, string]);
const values = () => Array.from(dialog()?.querySelectorAll('dd') ?? []);
const notesOf = () => Array.from(dialog()?.querySelectorAll('li') ?? []).map(text);
const entry = () => btn(document.querySelector('.tt-page__actions'), @ENTRY@) as HTMLButtonElement | null;
const previewCalls = () => log.filter((c) => c.via === 'post' && c.path === PREVIEW_PATH);
const sendCalls = () => log.filter((c) => c.via === 'post' && c.path === SEND_PATH);
const statusReads = () => log.filter((c) => c.via === 'get' && c.path === STATUS_PATH);
const sorted = (labels: string[]) => [...labels].sort();
const DONE_FULL = '已标好站主回归（末端 ' + HEAD40.slice(0, 12) + '）：supervisor 下一轮起回归，审计 ' + AUDIT;

/** 「上次回归」显示的是本地时间 MM-DD HH:mm：按本地时间拼回日期，应与夹具时刻同一瞬时（不照抄格式化函数）。 */
function clockMatches(shownClock: string, instant: string): boolean {
  const found = /^(\d{2})-(\d{2}) (\d{2}):(\d{2})$/u.exec(shownClock);
  if (found === null) return false;
  const [month, day, hour, minute] = found.slice(1).map(Number);
  const at = new Date(instant);
  return new Date(at.getFullYear(), month - 1, day, hour, minute).getTime() === at.getTime();
}

async function settle() {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function mount() {
  const view = render(<HubStatusPage />);
  await settle();
  return view;
}
/** 像真人那样先让页头按钮获得焦点再点它（浏览器里点按钮本来就会聚焦），关框后才能核对焦点回到它。 */
async function open() {
  const button = entry();
  expect(button, '页头有「跑站主回归…」').not.toBeNull();
  button!.focus();
  fireEvent.click(button!);
  await settle();
  expect(dialog(), '点「跑站主回归…」开对话框').not.toBeNull();
}
async function confirm() {
  fireEvent.click(footerBtn(@CONFIRM@)!);
  await settle();
}
async function escape() {
  fireEvent.keyDown(dialog()!, { key: 'Escape' });
  await settle();
}

beforeEach(() => {
  log.length = 0;
  previewReplyNow = () => previewReply(previewOf());
  sendReplyNow = () => ({ status: 200, body: envOf(null, 0, [], receiptLines(FULL_RECEIPT)) });
  rejectNext = 'none';
  hold = 'none';
  release = null;
  window.location.hash = '#/overview';
  setLiveClientForTests(fakeClient);
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
});

describe('T103 七端页页头的「跑站主回归…」', () => {
  it('loading、data、empty、error 四态的 .tt-page__actions 里都有这枚按钮：可点、secondary、sm、没有 aria-label；挂载不发预览；点开自动预览一次，Esc 关框后焦点回到按钮', async () => {
    setLiveClientForTests(undefined);
    const states: Array<[string, string]> = [['loading', '#/overview?mock=loading'], ['data', '#/overview?mock=data'], ['empty', '#/overview?mock=empty'], ['error', '#/overview?mock=error']];
    for (const [state, hash] of states) {
      cleanup();
      log.length = 0;
      window.location.hash = hash;
      const view = await mount();
      expect(view.container.querySelector('.tt-page')?.getAttribute('data-page-state'), state + ' 态').toBe(state);
      const button = entry();
      expect(button, state + ' 态页头有「跑站主回归…」').not.toBeNull();
      expect(button!.disabled, state + ' 态可点').toBe(false);
      expect(button!.getAttribute('data-variant')).toBe('secondary');
      expect(button!.getAttribute('data-size')).toBe('sm');
      expect(button!.getAttribute('aria-label'), '不设 aria-label（可访问名就是可见文字）').toBeNull();
      expect(text(button!)).toBe(@ENTRY@);
      button!.focus();
      fireEvent.click(button!);
      await settle();
      expect(dialog(), state + ' 态点开对话框').not.toBeNull();
      expect(pairs().map((pair) => pair[0]), state + ' 态点开自动预览：六行出来').toEqual(@PREVIEW_LABELS@);
      await escape();
      expect(dialog(), 'Esc 关框').toBeNull();
      expect(document.activeElement, '关框后焦点回到页头按钮').toBe(button);
    }
  });

  it('点开自动预览：标题「跑站主回归」；POST /api/v1/preview、正文只有 action 与 args、args 是空对象、时限 30；六行逐字与 notes；footer 是 primary [确认标记] 与 secondary [重新预览]', async () => {
    previewReplyNow = () => previewReply(previewOf(), ['先看一眼', '第二条']);
    await mount();
    await open();
    expect(text(dialog()!.querySelector('h2'))).toBe(@TITLE@);
    expect(previewCalls().map((c) => ({ path: c.path, body: c.body, timeout: c.timeout }))).toEqual([{ path: PREVIEW_PATH, body: { action: 'hub.sweep', args: {} }, timeout: 30 }]);
    expect(pairs().map((pair) => pair[0]), '六行的标签与次序').toEqual(@PREVIEW_LABELS@);
    const clock = pairs()[1][1];
    expect(clockMatches(clock, LAST_AT), '上次回归是本地时间 MM-DD HH:mm：' + clock).toBe(true);
    expect(pairs().map((pair) => pair[1])).toEqual([HEAD40.slice(0, 12), clock, '通过', @LAST_HEAD40@.slice(0, 12), '102 份', '没有']);
    expect(values()[0].classList.contains('tt-num'), '当前末端的值用等宽字体类 tt-num').toBe(true);
    expect(notesOf(), 'notes 逐条原样').toEqual(['先看一眼', '第二条']);
    expect(sorted(footer())).toEqual(sorted([@CONFIRM@, @REPREVIEW@]));
    expect(footerBtn(@CONFIRM@)!.disabled).toBe(false);
    expect(footerBtn(@CONFIRM@)!.getAttribute('data-variant')).toBe('primary');
    expect(footerBtn(@REPREVIEW@)!.getAttribute('data-variant')).toBe('secondary');
    expect(sendCalls().length, '预览成功还没确认').toBe(0);
  });

  it('确认：POST /api/v1/hub/sweep、正文逐字只有 { confirmation }、时限 90；已标好那一行带末端与审计；footer 只剩 [关闭]；不重读页面；关框后焦点回到页头按钮，再点回到第一步重新预览', async () => {
    await mount();
    await open();
    const readsBefore = statusReads().length;
    const previewsBefore = previewCalls().length;
    await confirm();
    expect(sendCalls().map((c) => ({ path: c.path, body: c.body, timeout: c.timeout }))).toEqual([{ path: SEND_PATH, body: { confirmation: CONFIRMATION }, timeout: 90 }]);
    expect(shown()).toContain(DONE_FULL);
    expect(pairs(), '标好之后预览六行不再显示').toEqual([]);
    expect(footer()).toEqual([@CLOSE@]);
    expect(footerBtn(@CLOSE@)!.getAttribute('data-variant')).toBe('secondary');
    expect(statusReads().length, '不重读页面').toBe(readsBefore);
    expect(previewCalls().length, '确认之后不再预览').toBe(previewsBefore);
    const callsBefore = log.length;
    fireEvent.click(footerBtn(@CLOSE@)!);
    await settle();
    expect(dialog(), '关框').toBeNull();
    expect(document.activeElement, '焦点回到页头按钮').toBe(entry());
    expect(log.length, '关框不触发任何请求').toBe(callsBefore);
    await open();
    expect(pairs().map((pair) => pair[0]), '重开回到第一步：重新预览').toEqual(@PREVIEW_LABELS@);
    expect(previewCalls().length, '重开再预览一次').toBe(previewsBefore + 1);
    expect(sorted(footer())).toEqual(sorted([@CONFIRM@, @REPREVIEW@]));
  });

  it('预览说待跑或正在跑：[确认标记] 禁用、内核 notes 原文照列、最后一行写「待跑」/「正在跑」；[重新预览] 可点', async () => {
    const cases: Array<[Record<string, unknown>, string, string]> = [[{ pending: true }, '待跑', @NOTE_PENDING@], [{ running: true }, '正在跑', @NOTE_RUNNING@]];
    for (const [patch, word, note] of cases) {
      cleanup();
      log.length = 0;
      previewReplyNow = () => previewReply(previewOf(patch), [note]);
      await mount();
      await open();
      expect(pairs()[5], word).toEqual([@PREVIEW_LABELS@[5], word]);
      expect(notesOf(), word + '：notes 原文').toEqual([note]);
      expect(footerBtn(@CONFIRM@)!.disabled, word + ' 时 [确认标记] 禁用').toBe(true);
      expect(footerBtn(@REPREVIEW@)!.disabled, '[重新预览] 可点').toBe(false);
      expect(sendCalls().length, '没点确认不发请求').toBe(0);
    }
  });

  it('409 退出 4：「预览之后站主回归的标记或末端变了，请重新预览」并清掉预览，footer 只剩 [重新预览]；点它清掉错误、重新预览一次，确认回来', async () => {
    sendReplyNow = () => ({ status: 409, body: envOf(null, 4, [@E_STALE@]) });
    await mount();
    await open();
    await confirm();
    expect(shown()).toContain(@STALE@);
    expect(pairs(), '清掉预览').toEqual([]);
    expect(footer()).toEqual([@REPREVIEW@]);
    const previewsBefore = previewCalls().length;
    fireEvent.click(footerBtn(@REPREVIEW@)!);
    await settle();
    expect(previewCalls().length, '重新预览一次').toBe(previewsBefore + 1);
    expect(shown(), '旧错误清掉').not.toContain(@STALE@);
    expect(pairs().map((pair) => pair[0]), '六行回来').toEqual(@PREVIEW_LABELS@);
    expect(sorted(footer())).toEqual(sorted([@CONFIRM@, @REPREVIEW@]));
    sendReplyNow = () => ({ status: 200, body: envOf(null, 0, [], receiptLines(FULL_RECEIPT)) });
    await confirm();
    expect(sendCalls().length, '随后可以确认').toBe(2);
    expect(footer()).toEqual([@CLOSE@]);
  });

  it('409 退出 3：内核原文、不追加任何后缀、清掉预览；409 确认号失效（exit_code 不是数字）：内核原文、清掉预览', async () => {
    const cases: Array<[number | null, string]> = [[3, @E_EXIT3@], [null, @E_EXPIRED@]];
    for (const [exit, line] of cases) {
      cleanup();
      log.length = 0;
      sendReplyNow = () => ({ status: 409, body: envOf(null, exit, [line]) });
      await mount();
      await open();
      await confirm();
      expect(shown(), line).toContain(line);
      expect(shown(), '不追加后缀').not.toContain('稍后再试');
      expect(shown(), '不是退出 4 的说法').not.toContain(@STALE@);
      expect(pairs(), line + '：清掉预览').toEqual([]);
      expect(footer(), line).toEqual([@REPREVIEW@]);
    }
  });

  it('200 但 ok 假：内核原文并清掉预览；messages 为空写「预览没有成功…」；Promise 被拒写「结果未知…」并清掉预览', async () => {
    const cases: Array<[() => Raw, 'none' | 'send', string]> = [
      [() => ({ status: 200, body: envOf(null, 2, ['ERROR: 这个仓库现在不能标站主回归']) }), 'none', 'ERROR: 这个仓库现在不能标站主回归'],
      [() => ({ status: 200, body: envOf(null, 2, []) }), 'none', @NO_REASON@],
      [() => ({ status: 200, body: envOf(null, 0, [], receiptLines(FULL_RECEIPT)) }), 'send', @UNKNOWN@],
    ];
    for (const [reply, reject, line] of cases) {
      cleanup();
      log.length = 0;
      sendReplyNow = reply;
      rejectNext = reject;
      await mount();
      await open();
      await confirm();
      expect(shown(), line).toContain(line);
      expect(shown(), line + '：不是别的说法').not.toContain(@STALE@);
      expect(pairs(), line + '：清掉预览').toEqual([]);
      expect(footer(), line).toEqual([@REPREVIEW@]);
    }
  });

  it('预览被拒（200、ok 假）与 503：原文显示，footer 只有 [重新预览]、不给确认；点 [重新预览] 再预览一次，确认回来', async () => {
    const cases: Array<[() => Raw, string]> = [
      [() => ({ status: 200, body: envOf(null, 2, [@E_PREVIEW_FAIL@]) }), @E_PREVIEW_FAIL@],
      [() => ({ status: 503, body: envOf(null, null, [@E503_BUSY@]) }), @E503_BUSY@],
    ];
    for (const [reply, line] of cases) {
      cleanup();
      log.length = 0;
      previewReplyNow = reply;
      await mount();
      await open();
      expect(shown()).toContain(line);
      expect(pairs()).toEqual([]);
      expect(footer()).toEqual([@REPREVIEW@]);
      previewReplyNow = () => previewReply(previewOf());
      const previewsBefore = previewCalls().length;
      fireEvent.click(footerBtn(@REPREVIEW@)!);
      await settle();
      expect(previewCalls().length, '再预览一次').toBe(previewsBefore + 1);
      expect(shown(), '旧错误清掉').not.toContain(line);
      expect(pairs().map((pair) => pair[0]), '六行回来').toEqual(@PREVIEW_LABELS@);
      expect(sorted(footer())).toEqual(sorted([@CONFIRM@, @REPREVIEW@]));
    }
  });

  it('预览在跑时显示「预览中…」、Esc 不关、不发第二个请求；确认在跑时 Esc 不关、不发第二个请求', async () => {
    hold = 'preview';
    await mount();
    entry()!.focus();
    fireEvent.click(entry()!);
    await settle();
    expect(dialog(), '对话框已打开').not.toBeNull();
    expect(shown()).toContain(@LOADING@);
    expect(footerBtn(@CONFIRM@), '预览没回来不给确认').toBeUndefined();
    await escape();
    expect(dialog(), '预览在跑时 Esc 不关').not.toBeNull();
    const again = footerBtn(@REPREVIEW@);
    if (again !== undefined) fireEvent.click(again);
    await settle();
    expect(previewCalls().length, '不发第二个预览').toBe(1);
    await act(async () => { release!(); });
    await settle();
    expect(pairs().map((pair) => pair[0])).toEqual(@PREVIEW_LABELS@);
    hold = 'send';
    await confirm();
    expect(sendCalls().length).toBe(1);
    await escape();
    expect(dialog(), '确认在跑时 Esc 不关').not.toBeNull();
    const confirmButton = footerBtn(@CONFIRM@);
    if (confirmButton !== undefined) fireEvent.click(confirmButton);
    await settle();
    expect(sendCalls().length, '不发第二个确认').toBe(1);
    await act(async () => { release!(); });
    await settle();
    expect(shown()).toContain(DONE_FULL);
    expect(footer()).toEqual([@CLOSE@]);
  });

  it('回执解析不出：已标好只写到「supervisor 下一轮起回归」为止；只有审计、只有末端的写法；parseHubSweepReceipt 逐值', async () => {
    const cases: Array<[Record<string, unknown> | null, string]> = [
      [null, '已标好站主回归：supervisor 下一轮起回归'],
      [{ audit: AUDIT }, '已标好站主回归：supervisor 下一轮起回归，审计 ' + AUDIT],
      [{ pending: HEAD40 }, '已标好站主回归（末端 ' + HEAD40.slice(0, 12) + '）：supervisor 下一轮起回归'],
    ];
    for (const [receipt, line] of cases) {
      cleanup();
      sendReplyNow = () => ({ status: 200, body: envOf(null, 0, [], receipt === null ? ['不是 JSON'] : receiptLines(receipt)) });
      await mount();
      await open();
      await confirm();
      expect(shown(), line).toContain(line);
      expect(footer(), line).toEqual([@CLOSE@]);
    }
    expect(parseHubSweepReceipt(receiptLines(FULL_RECEIPT))).toEqual({ pending: HEAD40, since: LAST_AT, audit: AUDIT });
    expect(parseHubSweepReceipt(['不是', 'JSON'])).toEqual({ pending: null, since: null, audit: null });
    expect(parseHubSweepReceipt([])).toEqual({ pending: null, since: null, audit: null });
    expect(parseHubSweepReceipt(['{"pending":7,"since":"s","audit":false}'])).toEqual({ pending: null, since: 's', audit: null });
    expect(parseHubSweepReceipt(['[1,2]']), '不是对象').toEqual({ pending: null, since: null, audit: null });
  });

  it('<redacted> 按未知：六行未知显示成「—」、仍可确认；previewHubSweep 的守卫与映射（running / pending 不是布尔整份不合格、flaky 与 notes 不是数组给空数组、非字符串的丢掉）', async () => {
    previewReplyNow = () => previewReply({ head: '<redacted>', last: { head: '<redacted>', at: '<redacted>', exit: '<redacted>', passed: '<redacted>', flaky: ['<redacted>', 3], gates: '<redacted>' }, running: false, pending: false }, ['一条', 7]);
    await mount();
    await open();
    expect(pairs(), '脱敏不是数据坏了：六行都在，未知的显示成「—」，既没在跑也没待跑的第六行写「没有」')
      .toEqual([...@PREVIEW_LABELS@.slice(0, 5).map((label) => [label, '—']), [@PREVIEW_LABELS@[5], '没有']]);
    expect(notesOf(), 'notes 里非字符串的丢掉').toEqual(['一条']);
    expect(sorted(footer())).toEqual(sorted([@CONFIRM@, @REPREVIEW@]));
    expect(footerBtn(@CONFIRM@)!.disabled).toBe(false);
    cleanup();
    previewReplyNow = () => previewReply({ ...previewOf(), running: 'yes' });
    let reply = await previewHubSweep();
    expect([reply.status, reply.body.data], 'running 不是布尔：整份不合格').toEqual([200, null]);
    previewReplyNow = () => previewReply(previewOf({ last: null, pending: undefined }));
    reply = await previewHubSweep();
    expect(reply.body.data, 'pending 缺失：不合格').toBeNull();
    previewReplyNow = () => previewReply({ ...previewOf(), last: { ...LAST, flaky: 'x' } });
    reply = await previewHubSweep();
    expect(reply.body.data?.preview.last?.flaky, 'flaky 不是数组给空数组').toEqual([]);
    previewReplyNow = () => previewReply({ ...previewOf(), last: { ...LAST, flaky: ['a', 1, 'b'] } });
    reply = await previewHubSweep();
    expect(reply.body.data?.preview.last?.flaky, 'flaky 里非字符串的丢掉').toEqual(['a', 'b']);
    previewReplyNow = () => ({ status: 200, body: { ...envOf({ preview: { preview: previewOf(), notes: ['a', 2] }, confirmation: 7 }, 0) } });
    reply = await previewHubSweep();
    expect(reply.body.data, '确认号不是字符串：不合格').toBeNull();
    previewReplyNow = () => ({ status: 200, body: { ...envOf({ preview: { preview: previewOf(), notes: 'x' }, confirmation: CONFIRMATION }, 0) } });
    reply = await previewHubSweep();
    expect(reply.body.data?.notes, 'notes 不是数组给空数组').toEqual([]);
    previewReplyNow = () => ({ status: 503, body: envOf(null, null, [@E503_BUSY@]) });
    reply = await previewHubSweep();
    expect([reply.status, reply.body.data, reply.body.messages], '503 原样透传').toEqual([503, null, [@E503_BUSY@]]);
    previewReplyNow = () => ({ status: 200, body: { ...envOf(null, 2, [@E_PREVIEW_FAIL@]) } });
    reply = await previewHubSweep();
    expect([reply.status, reply.body.ok, reply.body.data, reply.body.messages], '200 ok 假原样透传').toEqual([200, false, null, [@E_PREVIEW_FAIL@]]);
    rejectNext = 'preview';
    await expect(previewHubSweep(), '断线原样被拒').rejects.toThrow();
  });

  it('纯函数取值：hubSweepHead12、hubSweepDisabled、hubSweepPreviewRows（没跑过、一过性、没过、passed 未知、门禁份数与时刻未知、正在跑优先于待跑）、hubSweepDoneLine', () => {
    expect(hubSweepHead12(null)).toBe('—');
    expect(hubSweepHead12(HEAD40)).toBe(HEAD40.slice(0, 12));
    const clean: HubSweepPreview = previewOf();
    expect(hubSweepDisabled(clean)).toBe(false);
    expect(hubSweepDisabled({ ...clean, running: true })).toBe(true);
    expect(hubSweepDisabled({ ...clean, pending: true })).toBe(true);
    const rows = (preview: HubSweepPreview) => hubSweepPreviewRows(preview).map((row) => [row.label, row.value]);
    expect(rows({ ...clean, last: null })).toEqual([
      [@PREVIEW_LABELS@[0], HEAD40.slice(0, 12)], [@PREVIEW_LABELS@[1], @NEVER@], [@PREVIEW_LABELS@[2], '—'], [@PREVIEW_LABELS@[3], '—'], [@PREVIEW_LABELS@[4], '—'], [@PREVIEW_LABELS@[5], '没有'],
    ]);
    expect(rows({ ...clean, last: { ...LAST, flaky: ['a', 'b'] } })[2]).toEqual([@PREVIEW_LABELS@[2], '通过（一过性 2 条）']);
    expect(rows({ ...clean, last: { ...LAST, passed: false, exit: 1 } })[2]).toEqual([@PREVIEW_LABELS@[2], '没过（退出 1）']);
    expect(rows({ ...clean, last: { ...LAST, passed: false, exit: null } })[2]).toEqual([@PREVIEW_LABELS@[2], '没过（退出 —）']);
    expect(rows({ ...clean, last: { ...LAST, passed: null, flaky: ['a'] } })[2]).toEqual([@PREVIEW_LABELS@[2], '—']);
    expect(rows({ ...clean, last: { ...LAST, gates: null } })[4]).toEqual([@PREVIEW_LABELS@[4], '—']);
    expect(rows({ ...clean, last: { ...LAST, at: null } })[1]).toEqual([@PREVIEW_LABELS@[1], '—']);
    expect(rows({ ...clean, last: { ...LAST, head: null } })[3]).toEqual([@PREVIEW_LABELS@[3], '—']);
    expect(rows({ ...clean, running: true })[5]).toEqual([@PREVIEW_LABELS@[5], '正在跑']);
    expect(rows({ ...clean, pending: true })[5]).toEqual([@PREVIEW_LABELS@[5], '待跑']);
    expect(rows({ ...clean, running: true, pending: true })[5]).toEqual([@PREVIEW_LABELS@[5], '正在跑']);
    const receipt: HubSweepReceipt = { pending: HEAD40, since: LAST_AT, audit: AUDIT };
    expect(hubSweepDoneLine(receipt)).toBe(DONE_FULL);
    expect(hubSweepDoneLine({ ...receipt, audit: null })).toBe('已标好站主回归（末端 ' + HEAD40.slice(0, 12) + '）：supervisor 下一轮起回归');
    expect(hubSweepDoneLine({ ...receipt, pending: null })).toBe('已标好站主回归：supervisor 下一轮起回归，审计 ' + AUDIT);
    expect(hubSweepDoneLine({ pending: null, since: null, audit: null })).toBe('已标好站主回归：supervisor 下一轮起回归');
  });

  it('夹具模式（?mock=data）：五档预览与四档确认经 api 函数核对；页头走通预览 → 确认 → 已标好；待跑档 [确认标记] 禁用、notes 原文', async () => {
    setLiveClientForTests(undefined);
    const withWrite = (write: string) => { window.location.hash = '#/overview?mock=data' + (write === '' ? '' : '&write=' + write); };
    const sweep = async (write: string) => {
      withWrite(write);
      return { preview: await previewHubSweep(), send: await sendHubSweep('cf-x') };
    };
    let { preview, send } = await sweep('');
    expect(preview.body.data?.preview).toEqual({ head: HEAD40, last: LAST, running: false, pending: false });
    expect(preview.body.data?.notes).toEqual([]);
    expect(preview.body.data?.confirmation).toBe(@MOCK_CONFIRMATION@);
    expect([send.status, send.body.ok, send.body.data]).toEqual([200, true, null]);
    expect(JSON.parse(send.body.output.join('\n'))).toEqual({ pending: HEAD40, since: LAST_AT, audit: AUDIT, notes: [] });
    ({ preview } = await sweep('preview-busy'));
    expect([preview.body.data?.preview.pending, preview.body.data?.notes]).toEqual([true, [@NOTE_PENDING@]]);
    ({ preview } = await sweep('hub-running'));
    expect([preview.body.data?.preview.running, preview.body.data?.notes]).toEqual([true, [@NOTE_RUNNING@]]);
    ({ send } = await sweep('exit3'));
    expect([send.status, send.body.exit_code, send.body.messages]).toEqual([409, 3, [@E_EXIT3@]]);
    ({ send } = await sweep('stale'));
    expect([send.status, send.body.exit_code, send.body.messages]).toEqual([409, 4, [@E_STALE@]]);
    ({ send } = await sweep('expired'));
    expect([send.status, send.body.exit_code, send.body.messages]).toEqual([409, null, [@E_EXPIRED@]]);
    ({ preview } = await sweep('preview-fail'));
    expect([preview.status, preview.body.ok, preview.body.data, preview.body.messages]).toEqual([200, false, null, [@E_PREVIEW_FAIL@]]);
    ({ preview } = await sweep('busy'));
    expect([preview.status, preview.body.data, preview.body.messages]).toEqual([503, null, [@E503_BUSY@]]);
    withWrite('');
    await mount();
    await open();
    expect(pairs().map((pair) => pair[0])).toEqual(@PREVIEW_LABELS@);
    await confirm();
    expect(log.length, '夹具模式不打假客户端').toBe(0);
    expect(shown()).toContain('审计 ' + AUDIT);
    expect(footer()).toEqual([@CLOSE@]);
    cleanup();
    withWrite('preview-busy');
    await mount();
    await open();
    expect(pairs()[5]).toEqual([@PREVIEW_LABELS@[5], '待跑']);
    expect(notesOf()).toEqual([@NOTE_PENDING@]);
    expect(footerBtn(@CONFIRM@)!.disabled).toBe(true);
  });
});
'''

# ---------------------------------------------------------------------------
# 会话级夹具：Vitest 探针（照 t100 / t101 门禁的写法；候选里还没有本片的标记时不调 npm、不起 vitest）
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
    (API_REL, "previewHubSweep"),
    (DIALOG_REL, "export function HubSweepDialog("),
    (PAGE_REL, "HubSweepAction"),
)


def t103_marker_present():
    marks = {}
    for rel, token in MARKS:
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and token in strip_ts_comments(_read(path))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对仓库根；依赖一个字节都不许动）
WATCHED = ("desktop/web/package.json", "desktop/web/package-lock.json")

# G01 的超时是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "npm ci --offline": 200, "probe": 180}

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀）
PROBES = {
    "web": ("VITEST_PROBE_WEB", PROBE_FILL_WEB, ".test.tsx"),
}


def probe_source(key):
    """探针源码（合同文案占位已换成 JSON 字面量）。"""
    source_name, fill, _ = PROBES[key]
    source = globals()[source_name]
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


def _run_web_probe(pipe, node, env, deadline):
    """前端探针落在 desktop/web/gate-probe/ 下（合 vite.config.ts 的 test.include），cwd 是 desktop/web；
    依赖不在才跑 npm ci（含 --offline 兜底）。vitest 带 --maxWorkers=4 --minWorkers=1（T083 的教训）。"""
    npm = shutil.which("npm")
    if npm is None:
        pipe.skipped["web"] = "PATH 上找不到 npm"
        return
    if (WEB / "node_modules" / "vitest").is_dir():
        pipe.steps["npm ci"] = Step("npm ci", [], 0, False, "node_modules 已在，未重装依赖", 0.0)
    else:
        for label, argv in (("npm ci", [npm, "ci"]), ("npm ci --offline", [npm, "ci", "--offline"])):
            remaining = deadline - time.monotonic()
            if remaining <= 5:
                pipe.skipped["web"] = f"整体预算 {PIPELINE_BUDGET}s 已用完，{label} 未运行"
                return
            code, timed_out, out, seconds = run_capture(argv, WEB, min(STEP_CAPS[label], remaining), env)
            pipe.steps[label] = Step(label, argv, code, timed_out, out, seconds)
            if code == 0:
                break
    if not any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0 for k in ("npm ci", "npm ci --offline")):
        pipe.skipped["web"] = "npm ci（含 --offline 兜底）失败，探针未运行"
        return
    probe_dir = WEB / "gate-probe"
    name = f"probe-{uuid.uuid4().hex[:12]}-t103-web.test.tsx"
    _write_and_run(pipe, "web", [npm, "test", "--", "--maxWorkers=4", "--minWorkers=1", f"gate-probe/{name}"], WEB, env, deadline,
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
    present, marks = t103_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T103 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 api.ts 的 previewHubSweep、writes/HubSweepDialog.tsx 的 HubSweepDialog 与 HubStatusPage.tsx 的 HubSweepAction "
                       "都放进去之后，流水线才会运行前端探针")
        return pipe
    node = shutil.which("node")
    if node is None:
        pipe.reason = "PATH 上找不到 node（vitest 用 node 起）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.status_before = git_status_set()
    pipe.watched_before = {name: file_digest(REPO_ROOT / name) for name in WATCHED}
    try:
        _run_web_probe(pipe, node, env, deadline)
    finally:
        pipe.status_after = git_status_set()
        pipe.watched_after = {name: file_digest(REPO_ROOT / name) for name in WATCHED}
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
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"
    return step


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与 Vitest 探针
# ---------------------------------------------------------------------------

def test_q1_pipeline_ran_and_clean(pipeline):
    """Q1 / V01、V03 的机械判据：依赖在位（web 不在就 npm ci，含 --offline 兜底）之后探针跑了；
    依赖清单与锁文件一个字节没动；探针文件没有留下。"""
    assert pipeline.ran, pipeline.reason
    for label, step in pipeline.steps.items():
        if label.startswith("npm ci"):
            assert step.code == 0, f"{label} 退出码 {step.code}：{step.tail}"
    assert pipeline.watched_before == pipeline.watched_after, "流水线不许改动 desktop/web 的 package.json、锁文件"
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


def test_d01_web_probe(pipeline):
    """D01–D07 / 合同第 4、5、6、7、8 节：前端探针——页头「跑站主回归…」四态都有、可点、secondary、sm、没有 aria-label、挂载不发预览；
    点开自动预览（路径、正文只有 action 与 args、args 是空对象、时限 30）、标题、六行逐字与 notes、footer 是 [确认标记] 与 [重新预览]；
    待跑与正在跑时 [确认标记] 禁用；确认正文逐字只有 { confirmation }、时限 90；已标好那一行、footer 只剩 [关闭]、不重读页面；
    关框后焦点回到页头按钮、再点回到第一步；409 退出 4 / 退出 3 / 确认号失效、200 ok 假、无 messages、Promise 被拒各有说法并清掉预览；
    [重新预览] 清掉错误后重新预览；预览与确认在跑时 Esc 不关、不发第二个请求；预览被拒与 503；回执解析不出的三种写法与 parseHubSweepReceipt；
    <redacted> 按未知与数据层守卫；纯函数取值；夹具模式五档预览与四档确认。"""
    assert_probe_ok(pipeline, "web")

