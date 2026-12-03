# -*- coding: utf-8 -*-
"""T095 战前门禁：运行健康判断上界面（路线图 D4 第 3 项）

（合同 t095-desktop-run-health.v3（Identity：plan_version 3、base_sha eac1903a；v2→v3 改了四处并补了两条硬约束——任务号示例一律小写 ``t072``（TASK_ID_RE 只接小写）、空串 ``assess`` 走缺省、``READ_ROUTE_ARGV`` 是 34 项（28 是读路由条数）、面板从 ``'../api'`` 引 ``getRunAssessment``；样式只用 tokens.css 里已定义的 ``--tt-*``、``redaction.ts`` 的新增代码放在 ``PREVIEW_ALLOW`` 之前。本文件照 v3 同步了 S04 的引入路径、S02 的放置位置、S05 的令牌定义、面板探针里预建的 ``Promise.reject`` 与探针的任务号示例。v1→v2 改的是 Validation 的匹配模式、\nRepository facts 的路径与第 25 行的说法），在工作目录的当前基线上——``/api/v1/status`` 只会跑 ``status --json``、不收 ``assess``；
``desktop/web/src/components/RunAssessmentPanel.tsx``、``RunAssessmentPanel.css``、``src/mock/run-assessment.ts`` 都不存在；
``api.ts`` 没有 ``getRunAssessment``；详情页没有「判断一下」。）

被测对象（合同「Behavior contract」，文案、类名与写法照合同逐字）：

- 服务 ``ts/packages/ui/src/readroutes.ts`` / ``redaction.ts``：``STATUS_ASSESS_ARGV`` 另立一张表、``STATUS_ASSESS_TIMEOUT = 120``、
  时限键 ``api.status.assess``、``getAll("assess")`` 与三条 400 提示；``statusAssessData`` 先投影、``STATUS_ASSESS_ALLOW`` 登记 13 条叶子路径。
- 取数 ``desktop/web/src/api.ts``：``getRunAssessment(task, attempt)``——真实模式 ``/api/v1/status``、查询 ``{ assess }``、120 秒；桩模式走 ``read()`` 与夹具。
- 面板 ``RunAssessmentPanel.tsx`` / ``.css``：确认提示逐字「会调用决策模型、花一点钱」，四种显示与出错块的逐字文案，不轮询。
- 接线 ``AttemptDetailView.tsx``：只在 ``state === 'RUNNING'`` 时渲染，``.tasks-detail__assess`` 在页头之后、元信息之前。

基线上这些记号都不在，所以失败落在「记号不在」「流水线没跑」这类断言上，不是收集失败：模块级只导入标准库，仓库文件的读取与
探针的运行都发生在用例函数里。

结构：

- 静态断言（``test_s*``，不用流水线）：服务（S01、S02）、取数（S03）、面板（S04）、样式（S05）、接线（S06）、执行端的包内测试（S07）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：三份 Vitest 探针落在 ``desktop/web/gate-probe/`` 下跑——
  取数探针（注入假客户端）、面板探针（直接渲染 RunAssessmentPanel）、接线探针（直接渲染 AttemptDetailView）。
  依赖不在才跑 ``npm ci``；候选里没有本片的标记时不调 npm、不起 vitest。

服务分支的结局映射（400 不起子进程、投影与白名单、500 / 504）由执行端的 ``status-assess-routes.test.ts``（V01）与战后白盒测试覆盖；
本门禁对服务只做源码层的记号检查（没有在 ``ts`` 下起 Bun 服务的探针）。门禁端按最合理读法定下的地方见 ``ASSUMPTIONS``。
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

READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
ARGV_TEST_REL = "ts/packages/ui/test/argv-templates.test.ts"
ROUTES_TEST_REL = "ts/packages/ui/test/status-assess-routes.test.ts"
API_REL = "desktop/web/src/api.ts"
PANEL_REL = "desktop/web/src/components/RunAssessmentPanel.tsx"
CSS_REL = "desktop/web/src/components/RunAssessmentPanel.css"
TOKENS_REL = "desktop/web/src/styles/tokens.css"
VIEW_REL = "desktop/web/src/pages/tasks/AttemptDetailView.tsx"
MOCK_REL = "desktop/web/src/mock/run-assessment.ts"
MOCK_JSON_REL = "desktop/web/src/mock/run-assessment.json"
PANEL_TEST_REL = "desktop/web/tests/tasks-run-assessment.test.tsx"
API_TEST_REL = "desktop/web/tests/api-run-assessment.test.ts"

# 合同：服务侧逐字写死的记号（引号单双都认，记号之间的空白不钉）
ASSESS_ARGV_KEY = "api.status.assess"
ASSESS_ARGV = ["status", "demo-task/attempt-001", "--json", "--assess"]
ASSESS_TIMEOUT = 120
ASSESS_LEAVES = [  # 13 条叶子路径（assessment 的九个叶子加 readings 的四个读数；两层容器不登记）
    ("assessment", "mode"),
    ("assessment", "seconds_since_new_event"),
    ("assessment", "output_is_repeating"),
    ("assessment", "status"),
    ("assessment", "reason"),
    ("assessment", "readings", "progressing"),
    ("assessment", "readings", "blocked"),
    ("assessment", "readings", "looping"),
    ("assessment", "readings", "done"),
    ("assessment", "action"),
    ("assessment", "confidence"),
    ("assessment", "overridden"),
    ("assessment", "alert"),
]
BAD_VALUE_MESSAGE = "判断参数不合格（只接受 task/attempt 一个）"

# 合同：界面逐字文案（「…」是 U+2026）
JUDGE = "判断一下"
CONFIRM = "确认"
CANCEL = "取消"
COST_HINT = "会调用决策模型、花一点钱"
LOADING = "正在判断…"
FAIL_TITLE = "没能取到判断"
NULL_TEXT = "决策没开或读不到事件"
GONE_TEXT = "这个 attempt 已经不在运行"
OVERRIDDEN_TEXT = "事实压过了模型"
ALERT_TEXT = "决策模型建议注意"
NO_SECS = "秒没有新事件"
REPEATING = "尾部在重复"
NOT_REPEATING = "尾部没有重复"
SUGGEST = "建议"
CONFIDENCE = "置信度"
NO_OPINION = "模型没有意见"
ACTIONS = ["继续等", "准备下一版合同", "收集证据"]
GROUP_LABEL = "运行健康判断"
ASSESS_BLOCK = "tasks-detail__assess"

ASSUMPTIONS = (
    "「建议 {动作}」「置信度 {0.71}」「{n} 秒没有新事件」里花括号前的空格按合同原样写；探针把空白折叠后按「词 + 可选空白 + 值」匹配，"
    "写不写那个空格都算过；「模型没有意见：{reason}」的冒号是逐字的一部分",
    "「置信度 {0.71}（两位小数）」按 toFixed(2) 的写法判：0.7 显示「置信度 0.70」、0.71 显示「置信度 0.71」",
    "桩模式 empty 给的「空样例」是空数组（与 EMPTY_STATUS 同形）",
    "「不弹窗」在 DOM 上按没有 role=dialog / alertdialog / status 判；Toast 不出现在面板的导入里",
    "面板与详情页探针都用假计时器：拿到结果之后计时器数恰为 0（没有排任何重读）",
    "流水线只跑本门禁的三份探针（整套 Vitest 由执行端的 V03、V04 跑并记录）；G01 的 600 秒里预算压在 570 秒以内",
)

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在，返回去掉 CRLF 的文本。基线上新文件到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return _read(path)


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def q(text):
    """带引号的字面量（单双引号都认）。"""
    return "[\"']" + re.escape(text) + "[\"']"


def lst(*items):
    """数组字面量：元素之间只隔逗号与空白，允许尾逗号。"""
    return r"\[\s*" + r"\s*,\s*".join(items) + r"\s*,?\s*\]"


def path_lit(*parts):
    """白名单里的路径数组：["*", "assessment", …]。"""
    return lst(*(q(part) for part in parts))


def _pos(text, pattern):
    """pattern（正则）在 text 里第一次出现的位置；找不到给 -1。"""
    m = re.search(pattern, text)
    return -1 if m is None else m.start()


def _quoted_end(text, i):
    """text[i] 是引号（' 或 " 或 `）：返回这个字面量之后的位置（转义的引号跳过；字符串到换行为止，模板串到收尾的反引号为止）。"""
    quote = text[i]
    i += 1
    while i < len(text):
        if text[i] == "\\":
            i += 2
        elif text[i] == quote or (quote != "`" and text[i] == "\n"):
            return i + 1
        else:
            i += 1
    return i


def _literal_end(text, eq):
    """text[eq] 是 `=`：返回右边字面量配平收尾之后的位置（收尾括号后紧跟的分号一并带上）；
    括号之前就遇到 `;` 的（值不是括号字面量，例如 `= undefined;`）截到分号；找不到收尾给 -1。
    三种括号合成一个深度数；字符串与模板串里的括号不算。"""
    depth = 0
    i = eq + 1
    while i < len(text):
        ch = text[i]
        if ch in "'\"`":
            i = _quoted_end(text, i)
            continue
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
            if depth == 0:
                return i + 2 if text[i + 1:i + 2] == ";" else i + 1
        elif ch == ";" and depth == 0:
            return i + 1
        i += 1
    return -1


def export_block(text, name):
    """`export const <name>` 这一条声明自己的正文：从声明起到 `=` 右边字面量配平收尾（含收尾括号）；找不到声明给空串。

    对象表（READ_ROUTE_ARGV 一类）以 `};` 收尾、数组（各张 ALLOW）以 `];` 收尾，两种都只截到自己那一条。早先按
    「下一条顶格 `];`」截：READ_ROUTE_ARGV 之后最近的顶格 `];` 是几百行后 READ_ROUTE_SPECS 的收尾，中间的 assess 分支
    全被算了进来，照合同写的实现也红（T095 一审 B1）。调用方传进来的是去过注释的源码。"""
    m = re.search(r"export\s+const\s+" + re.escape(name) + r"\b", text)
    if m is None:
        return ""
    eq = text.find("=", m.end())
    end = _literal_end(text, eq) if eq >= 0 else -1
    return "" if end < 0 else text[m.start():end]


def object_keys(block):
    """export_block 截出来的对象字面量里顶层的键（引号里的与裸标识符都认）：键只出现在花括号之后或顶层的逗号之后；
    不是对象字面量给空集合。传进来的同样是去过注释的源码。"""
    keys = set()
    depth = 0
    at_key = False
    eq = block.find("=")
    i = eq + 1
    while 0 <= eq and i < len(block):
        ch = block[i]
        if ch in "'\"`":
            if at_key and depth == 1:
                keys.add(block[i + 1:_quoted_end(block, i) - 1])
                at_key = False
            i = _quoted_end(block, i)
        elif ch in "([{":
            depth += 1
            at_key = ch == "{"
            i += 1
        elif ch in ")]}":
            depth -= 1
            at_key = False
            i += 1
            if depth == 0:
                break
        elif depth == 1 and ch == ",":
            at_key = True
            i += 1
        elif at_key and depth == 1 and (ch.isalpha() or ch in "_$"):
            start = i
            while i < len(block) and (block[i].isalnum() or block[i] in "_$"):
                i += 1
            keys.add(block[start:i])
            at_key = False
        else:
            i += 1
    return keys


def _identifiers(text):
    """text 里字符串与模板串之外出现的标识符（属性名 ``x.y`` 里的 y 不算），按出现次序。"""
    names = []
    i = 0
    while i < len(text):
        ch = text[i]
        if ch in "'\"`":
            i = _quoted_end(text, i)
            continue
        if ch.isalpha() or ch in "_$":
            start = i
            while i < len(text) and (text[i].isalnum() or text[i] in "_$"):
                i += 1
            if start == 0 or text[start - 1] != ".":
                names.append(text[start:i])
            continue
        i += 1
    return names


_STRING_LIT = re.compile(r"'(?:[^'\\\n]|\\.)*'|\"(?:[^\"\\\n]|\\.)*\"|`[^`]*`")


def _fn_plus_key_lists(code, start):
    """从 start 起的那条顶层函数声明（到顶格 ``}`` 收尾）加上它的函数体里按名字引用到的模块级键清单常量。

    本文件 ``hubTurnsData`` 的写法是把键清单放在模块级常量（``const HUB_TURNS_ROW_KEYS = ["turn_id", …] as const;``），函数体里只有
    ``projectKeys(row, HUB_TURNS_ROW_KEYS)``，没有一个带引号的行键字面量（T095 一审 B1）。要看「投影保留了哪些键」，判据落在
    函数体加上它引用的键常量上；别处的同名声明不算——键清单指元素全是字符串字面量的数组常量，白名单表（元素是 [路径, 校验器]）不算。
    调用方传进来的是去过注释的源码。"""
    end = code.find("\n}", start)
    body = code[start:] if end < 0 else code[start:end + 2]
    chunks = [body]
    for name in dict.fromkeys(_identifiers(body)):
        decl = re.search(r"(?m)^(?:export\s+)?const\s+" + re.escape(name) + r"\b(?::[^=;]*)?\s*=", code)
        if decl is None or not re.match(r"\s*\[", code[decl.end():]):
            continue
        stop = _literal_end(code, decl.end() - 1)
        if stop <= decl.end():
            continue
        if re.search(r"[^\s,\[\];]", _STRING_LIT.sub("", code[decl.end():stop])):
            continue
        chunks.append(code[decl.start():stop])
    return "\n".join(chunks)


#: TS 注释剥离（与 t005–t092 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)
_CSS_COMMENT = re.compile(r"/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def strip_css_comments(text):
    return _CSS_COMMENT.sub("", text)


def _no_skip_marks(text):
    return [f"出现 {bad}（不许 skip、only、todo）" for bad in
            (r"\.skip\b", r"\.only\b", r"\.todo\b", r"\bxit\(", r"\bxtest\(", r"\bxdescribe\(", r"\.fails\b")
            if re.search(bad, text)]


def _js(value):
    """合同文案注入探针源码：JSON 字面量（非 ASCII 原样，单双引号都不冲突）。"""
    return json.dumps(value, ensure_ascii=False)


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


def tail_text(text, max_chars=3500, max_lines=45):
    text = _ANSI.sub("", text)
    return "\n".join(text.splitlines()[-max_lines:])[-max_chars:]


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


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_readroutes_source():
    """S01 / D01、D02、D04、D05（源码层）：readroutes.ts 另立 STATUS_ASSESS_ARGV（键 api.status.assess、argv 逐字四项）、
    STATUS_ASSESS_TIMEOUT = 120、时限键 api.status.assess 走 at(name, fallback)；assess 分支取 getAll("assess")，三条 400 提示逐字；
    响应用 statusAssessData 投影、STATUS_ASSESS_ALLOW 白名单；缺省那条的 argv 与时限键照旧；READ_ROUTE_ARGV 里没有 assess。"""
    code = strip_ts_comments(read_rel(READROUTES_REL))
    problems = []
    m = re.search(r"export\s+const\s+STATUS_ASSESS_ARGV\s*:\s*Readonly<Record<string,\s*readonly\s+string\[\]>>\s*=\s*\{", code)
    if m is None:
        problems.append("应以 export const STATUS_ASSESS_ARGV: Readonly<Record<string, readonly string[]>> = { … } 另立一张 argv 登记表")
    else:
        body = code[m.start():code.find("};", m.start()) + 2]
        if re.search(q(ASSESS_ARGV_KEY) + r"\s*:\s*" + lst(*(q(item) for item in ASSESS_ARGV)), body) is None:
            problems.append(f"STATUS_ASSESS_ARGV 应含 {ASSESS_ARGV_KEY}: {ASSESS_ARGV}（逐字；位置参数在前、--json 在后、--assess 最后）")
    if re.search(r"export\s+const\s+STATUS_ASSESS_TIMEOUT\s*=\s*120\s*;", code) is None:
        problems.append("应有 export const STATUS_ASSESS_TIMEOUT = 120;（单独的时限常量）")
    if re.search(r"at\(\s*" + q(ASSESS_ARGV_KEY) + r"\s*,\s*STATUS_ASSESS_TIMEOUT\s*\)", code) is None:
        problems.append("assess 分支的时限应走 at(\"api.status.assess\", STATUS_ASSESS_TIMEOUT)（测试入口的时限覆盖照既有写法）")
    if re.search(r"\.getAll\(\s*" + q("assess") + r"\s*\)", code) is None:
        problems.append("assess 分支应取 searchParams.getAll(\"assess\")")
    if BAD_VALUE_MESSAGE not in code:
        problems.append(f"400 提示应逐字含「{BAD_VALUE_MESSAGE}」")
    if re.search(r"statusAssessData\s*\(", code) is None or re.search(r"allow\s*:\s*STATUS_ASSESS_ALLOW\b", code) is None:
        problems.append("assess 分支应照 hub turns 的写法：synthetic 用 statusAssessData(parsed)、allow 给 STATUS_ASSESS_ALLOW")
    if "--assess" not in code:
        problems.append("assess 分支的 argv 应带 --assess")
    # 缺省那条一字不改的记号照旧在
    for pattern, label in (
        (r"const\s+argv\s*=\s*" + lst(q("status"), q("--json")), "缺省 argv 仍是 [\"status\", \"--json\"]"),
        (r"at\(\s*" + q("api.status.get") + r"\s*,\s*DEFAULT_TIMEOUT\s*\)", "缺省分支的时限键仍是 api.status.get"),
        (r"statusEnvelope\(\s*outcome\s*,\s*argv\s*\)", "缺省分支仍用 statusEnvelope"),
    ):
        if re.search(pattern, code) is None:
            problems.append(label)
    read_argv = export_block(code, "READ_ROUTE_ARGV")
    read_keys = object_keys(read_argv)
    if "api.status.get" not in read_keys:
        problems.append("READ_ROUTE_ARGV 自己的键集合里取不到 api.status.get（这条声明的范围没截对，见 export_block）")
    if ASSESS_ARGV_KEY in read_keys or "assess" in read_argv:
        problems.append("STATUS_ASSESS_ARGV 不并进 READ_ROUTE_ARGV（READ_ROUTE_ARGV 里不应出现 assess）")
    fail_if(problems, "readroutes.ts（D01、D02、D04、D05）")


def test_s02_redaction_source():
    """S02 / D03（源码层）：redaction.ts 新增 statusAssessData(parsed: PyValue): PyValue 与 STATUS_ASSESS_ALLOW: AllowList；
    13 条叶子路径逐条在（assessment 的九个叶子加 readings 的四个读数），assessment 与 readings 两层容器本身不登记；
    投影只留行的 attempt、state、assessment 三个键（三个键的字面量落在函数体里，或落在函数体按名字引用的模块级键清单常量里——照 hubTurnsData 的写法）；
    两者都放在 PREVIEW_ALLOW 声明之前（v3 1.4 的硬约束）。"""
    code = strip_ts_comments(read_rel(REDACTION_REL))
    problems = []
    fn = re.search(r"export\s+function\s+statusAssessData\s*\(\s*parsed\s*:\s*PyValue\s*\)\s*:\s*PyValue\s*\{", code)
    if fn is None:
        problems.append("应新增 export function statusAssessData(parsed: PyValue): PyValue")
    else:
        region = _fn_plus_key_lists(code, fn.start())
        problems += [f"statusAssessData 的投影里看不到键 {key}（函数体与它引用的键清单常量里都没有）"
                     for key in ("attempt", "state", "assessment") if re.search(q(key), region) is None]
    allow = export_block(code, "STATUS_ASSESS_ALLOW")
    if not allow:
        problems.append("应新增 export const STATUS_ASSESS_ALLOW: AllowList（路径前缀 [\"*\", \"assessment\", …]）")
    else:
        for *prefix, leaf in ASSESS_LEAVES:
            if re.search(path_lit("*", *prefix, leaf), allow) is None:
                problems.append(f"STATUS_ASSESS_ALLOW 缺叶子路径 {['*', *prefix, leaf]}")
        for container in (path_lit("*", "assessment"), path_lit("*", "assessment", "readings")):
            if re.search(container, allow) is not None:
                problems.append(f"容器本身不登记（登记了就走不到叶子）：{container}")
        if len(allow) > 4000:
            problems.append("STATUS_ASSESS_ALLOW 只登记 13 条叶子路径，不该夹带别的表")
    preview = _pos(code, r"export\s+const\s+PREVIEW_ALLOW\b")
    for found, label in ((fn, "statusAssessData"), (re.search(r"export\s+const\s+STATUS_ASSESS_ALLOW\b", code), "STATUS_ASSESS_ALLOW")):
        if found is not None and 0 <= preview < found.start():
            problems.append(f"{label} 必须放在 export const PREVIEW_ALLOW 声明之前（t019 从 PREVIEW_ALLOW 起取到文件末尾，那一段里不许出现带引号的 state）")
    fail_if(problems, "redaction.ts（D03、D13）")


def test_s03_api_source():
    """S03 / D06（源码层）：api.ts 新增类型 RunAssessment、RunAssessmentRow 与 getRunAssessment(task, attempt)；真实模式
    client.get<RunAssessmentRow[]>('/api/v1/status', { assess: `${task}/${attempt}` }, 120)；桩模式 read(['status', `<task>/<attempt>`,
    '--json', '--assess'], …)，夹具从 './mock/run-assessment' 引入且是 .ts（不新增 src/mock 的 JSON）；getStatus() 的两处写法照旧。"""
    text = need_file(API_REL)
    code = strip_ts_comments(text)
    problems = []
    for pattern, label in (
        (r"export\s+interface\s+RunAssessment\s*\{", "export interface RunAssessment {"),
        (r"export\s+interface\s+RunAssessmentRow\s*\{", "export interface RunAssessmentRow {"),
        (r"export\s+function\s+getRunAssessment\s*\(\s*task\s*:\s*string\s*,\s*attempt\s*:\s*string\s*\)\s*:\s*Promise<Envelope<RunAssessmentRow\[\]>>",
         "export function getRunAssessment(task: string, attempt: string): Promise<Envelope<RunAssessmentRow[]>>"),
        (r"client\.get<RunAssessmentRow\[\]>\(\s*" + q("/api/v1/status") + r"\s*,\s*\{\s*assess\s*:\s*" + re.escape("`${task}/${attempt}`")
         + r"\s*\}\s*,\s*120\s*\)", "真实模式 client.get<RunAssessmentRow[]>('/api/v1/status', { assess: `${task}/${attempt}` }, 120)"),
        (r"read\(\s*" + lst(q("status"), re.escape("`${task}/${attempt}`"), q("--json"), q("--assess")),
         "桩模式 read(['status', `${task}/${attempt}`, '--json', '--assess'], …)"),
        (r"import\s*\{[^}]*\}\s*from\s*" + q("./mock/run-assessment") + r"\s*;", "夹具应从 './mock/run-assessment' 引入（引入夹具名并把它用到）"),
        (r"client\.get<StatusData>\(\s*" + q("/api/v1/status") + r"\s*,\s*undefined\s*,\s*30\s*\)", "getStatus() 的真实分支一字不改（无查询参数、30 秒）"),
        (r"okEnvelope\(\s*" + lst(q("status")) + r"\s*,\s*mode\s*===\s*" + q("empty") + r"\s*\?\s*clone\(EMPTY_STATUS\)\s*:\s*clone\(statusJson\)\s*\)",
         "getStatus() 的桩分支一字不改"),
    ):
        if re.search(pattern, code) is None:
            problems.append(label)
    if not (REPO_ROOT / MOCK_REL).is_file():
        problems.append(f"{MOCK_REL} 不存在（夹具文件应是 .ts）")
    if (REPO_ROOT / MOCK_JSON_REL).exists():
        problems.append("不新增 src/mock 的 JSON（那里的 JSON 必须恰好 14 份）")
    fail_if(problems, "api.ts（D06）")


def test_s04_panel_source():
    """S04 / D08–D10（源码层）：RunAssessmentPanel.tsx 从 '../api' 运行时引 getRunAssessment（'../../api' 解析到不存在的 desktop/web/api，编译不过）；props 是 task、attempt 两个字符串；
    合同逐字文案都在（判断一下、会调用决策模型、花一点钱、确认、取消、正在判断…、没能取到判断、决策没开或读不到事件、
    这个 attempt 已经不在运行、事实压过了模型、决策模型建议注意、秒没有新事件、尾部在重复、尾部没有重复、置信度、模型没有意见、
    三个动作的中文）；行内确认块 role="group" + aria-label="运行健康判断"；按钮用组件库 Button（secondary / sm）；
    不出现 role=status / alertdialog、Dialog、Toast、dangerouslySetInnerHTML、内联 style、setInterval、网络整词；
    样式表被它引入。确认前不发请求、四种显示的逐字形态与不轮询由面板探针在 DOM 上核对。"""
    text = need_file(PANEL_REL)
    code = strip_ts_comments(text)
    problems = []
    if re.search(r"import\s+\{[^}]*\bgetRunAssessment\b[^}]*\}\s+from\s*" + q("../api"), code) is None:
        problems.append("面板应从 '../api' 运行时引 getRunAssessment（组件目录的上一层就是 src/api.ts，'../../api' 不存在；不许写成 import type；先例 hub-TurnsPanel 运行时引 getHubTurns）")
    if re.search(r"\bimport\s+type\s*\{[^}]*\bgetRunAssessment\b", code):
        problems.append("getRunAssessment 是运行时引入，不能 import type")
    for token in ("task: string", "attempt: string"):
        if token not in code:
            problems.append(f"组件自己的 props 应含 {token}")
    for word in (JUDGE, COST_HINT, CONFIRM, CANCEL, LOADING, FAIL_TITLE, NULL_TEXT, GONE_TEXT, OVERRIDDEN_TEXT,
                 ALERT_TEXT, NO_SECS, REPEATING, NOT_REPEATING, CONFIDENCE, NO_OPINION, *ACTIONS, GROUP_LABEL):
        if word not in code:
            problems.append(f"合同钉死的文案要逐字出现在面板里：{word}")
    for pattern, label in (
        (r"role\s*=\s*[\"']group[\"']", "行内确认块用 role=\"group\""),
        (r"aria-label\s*=\s*" + q(GROUP_LABEL), "行内确认块的 aria-label 逐字「运行健康判断」"),
        (r"variant\s*=\s*[\"']secondary[\"']", "「判断一下」是组件库 Button、variant=\"secondary\""),
        (r"size\s*=\s*[\"']sm[\"']", "「判断一下」是组件库 Button、size=\"sm\""),
        (r"import\s*" + q("./RunAssessmentPanel.css") + r"\s*;", "样式表应被 RunAssessmentPanel.tsx 以 import './RunAssessmentPanel.css' 引入"),
    ):
        if re.search(pattern, code) is None:
            problems.append(label)
    for pattern, label in (
        (r"role\s*=\s*[\"']status[\"']", "role=\"status\""),
        (r"role\s*=\s*[\"']alertdialog[\"']", "role=\"alertdialog\""),
        (r"\bDialog\b", "Dialog"),
        (r"\bToast\b", "Toast"),
        (r"dangerouslySetInnerHTML", "dangerouslySetInnerHTML"),
        (r"\bstyle\s*=\s*\{", "内联 style"),
        (r"\bsetInterval\s*\(", "setInterval（不轮询）"),
    ):
        if re.search(pattern, code):
            problems.append(f"面板不许出现 {label}（合同 3.4）")
    problems += scan_forbidden(text, "RunAssessmentPanel.tsx")
    fail_if(problems, "RunAssessmentPanel.tsx（D08–D10）")


def test_s05_styles():
    """S05 / D10、D12（样式）：RunAssessmentPanel.css 至少有一条规则；注释之外没有井号十六进制与颜色函数；除 0 与 1px 外的
    px 字面量所在行带 /* 出处注释 */；被事实压过与提醒两行的醒目色调取 --tt-tone-* 一类令牌；用到的每个 --tt-* 都在 tokens.css 里有定义
    （不许自造），组件 CSS 里不自行声明 --tt-*（v3 3.4 / D12，与 npm run check:contract 规则 1 同一判法）。"""
    raw = need_file(CSS_REL)
    css = strip_css_comments(raw)
    problems = []
    if re.search(r"[^{}]+\{[^}]*\}", css) is None:
        problems.append("RunAssessmentPanel.css 里至少要有一条规则")
    if "var(--tt-" not in css:
        problems.append("样式只用 --tt-* 令牌（应出现 var(--tt-…)）")
    defined = set(re.findall(r"(--tt-[a-z0-9-]+)\s*:", strip_css_comments(read_rel(TOKENS_REL))))
    for name in sorted(set(re.findall(r"var\(\s*(--tt-[a-z0-9-]+)", css)) - defined):
        problems.append(f"令牌 {name} 在 tokens.css 里没有定义（不许自造，例如 --tt-tone-danger-text）")
    for name in sorted(set(re.findall(r"(--tt-[a-z0-9-]+)\s*:", css))):
        problems.append(f"组件 CSS 里不许自行声明 --tt-*：{name}")
    if not re.search(r"--tt-[a-z-]*(?:tone|warn|danger|alert)[a-z-]*-", css):
        problems.append("「事实压过了模型」「决策模型建议注意」两行的醒目色调应取 --tt-tone-warning-* 一类令牌")
    for m in HEX_RE.finditer(css):
        problems.append(f"注释之外出现井号十六进制 {m.group(0)}")
    for m in COLOR_FUNC_RE.finditer(css):
        problems.append(f"注释之外出现颜色函数 {m.group(0)}")
    for line in raw.splitlines():
        m = re.search(r"(?<![\w.])(\d+(?:\.\d+)?)px\b", line)
        if m and m.group(1) not in ("0", "1") and "/* 出处注释 */" not in line:
            problems.append(f"px 字面量 {m.group(0)} 所在行要带 /* 出处注释 */：{line.strip()[:80]}")
    fail_if(problems, "RunAssessmentPanel.css（D10、D12）")


def test_s06_view_wiring():
    """S06 / D07、D13（源码层）：AttemptDetailView.tsx 从 '../../components/RunAssessmentPanel' 运行时引入，恰一处渲染
    <RunAssessmentPanel task={task} attempt={attempt} />，前面是 state === 'RUNNING' 的条件；类名 tasks-detail__assess 的 div
    在 .tasks-detail__head 之后、.tasks-detail__meta 之前；.tasks-detail__next 到页签那一块里没有它；视图对 api 仍然只 import type。"""
    code = strip_ts_comments(need_file(VIEW_REL))
    problems = []
    if re.search(r"import\s+\{[^}]*\bRunAssessmentPanel\b[^}]*\}\s+from\s*" + q("../../components/RunAssessmentPanel"), code) is None:
        problems.append("应从 '../../components/RunAssessmentPanel' 运行时引入 RunAssessmentPanel")
    usages = list(re.finditer(r"<RunAssessmentPanel\b[^>]*>", code))
    if len(usages) != 1:
        problems.append(f"AttemptDetailView.tsx 应恰一处渲染 <RunAssessmentPanel … />，实际 {len(usages)} 处")
    else:
        at = usages[0].start()
        tag = usages[0].group(0)
        for pattern in (r"\btask\s*=\s*\{\s*task\s*\}", r"\battempt\s*=\s*\{\s*attempt\s*\}"):
            if re.search(pattern, tag) is None:
                problems.append(f"渲染应带 task={task} 与 attempt={attempt}：{tag}")
        if re.search(r"state\s*===\s*[\"']RUNNING[\"']", code[max(0, at - 400):at]) is None:
            problems.append("只在 state === 'RUNNING' 时渲染面板（其余状态一律不渲染）")
        head = _pos(code, q("tasks-detail__head"))
        block = _pos(code, q(ASSESS_BLOCK))
        meta = _pos(code, q("tasks-detail__meta"))
        if head < 0 or block < 0 or meta < 0:
            problems.append("页头、tasks-detail__assess、元信息三者的类名都要在")
        else:
            if not head < block < at < meta:
                problems.append("tasks-detail__assess 那一块应在 .tasks-detail__head 之后、.tasks-detail__meta 之前")
        nxt = _pos(code, q("tasks-detail__next"))
        tabs = _pos(code, q("tasks-detail__tabs"))
        if 0 <= nxt < tabs and "RunAssessmentPanel" in code[nxt:tabs]:
            problems.append("面板不进 .tasks-detail__next")
    if re.search(r"import\s+(?!type\b)[^;]*\bfrom\s*" + q("../../api"), code) or "getRunAssessment" in code:
        problems.append("AttemptDetailView.tsx 对 api 仍然只 import type，取数在面板里（视图不自己调 getRunAssessment）")
    fail_if(problems, "AttemptDetailView.tsx（D07、D13）")


def test_s07_package_tests():
    """S07 / D14、合同第 4 节：执行端的包内测试在位——status-assess-routes.test.ts（新）、tasks-run-assessment.test.tsx（新）、
    api-run-assessment.test.ts（新）都有用例、不用 skip / only / todo；argv-templates.test.ts 加了 STATUS_ASSESS_ARGV 的 describe
    （用 parseWithKernel）；夹具 run-assessment.ts 有导出。"""
    problems = []
    for rel in (ROUTES_TEST_REL, PANEL_TEST_REL, API_TEST_REL):
        text = strip_ts_comments(need_file(rel))
        if re.search(r"^\s*it\(", text, re.M) is None:
            problems.append(f"{rel} 要有用例")
        problems += [f"{rel}：{p}" for p in _no_skip_marks(text)]
    argv_test = strip_ts_comments(read_rel(ARGV_TEST_REL))
    for token in ("STATUS_ASSESS_ARGV", "parseWithKernel"):
        if token not in argv_test:
            problems.append(f"argv-templates.test.ts 里看不到「{token}」")
    if re.search(r"\bexport\b", strip_ts_comments(need_file(MOCK_REL))) is None:
        problems.append(f"{MOCK_REL} 要导出夹具样例")
    fail_if(problems, "执行端的包内测试（合同第 4 节）")


# ---------------------------------------------------------------------------
# Vitest 探针一（取数）：注入假客户端核对真实分支；桩模式按 ?mock= 五态（照 api-hub-turns.test.ts）
# ---------------------------------------------------------------------------

VITEST_PROBE_API = r'''// T095 门禁探针一（取数）：getRunAssessment 的真实分支（路径、查询、时限、信封透传）与桩分支五态；getStatus 照旧。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRunAssessment, getStatus } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

function setMock(mode: string) { location.hash = `#/overview?mock=${mode}`; }
const calls: Array<[string, unknown, unknown]> = [];
const live = { ok: true, exit_code: 0, data: [{ attempt: 't072/attempt-001', state: 'RUNNING', assessment: null }], output: [], messages: [], command: ['status', 't072/attempt-001', '--json', '--assess'], elapsed_ms: 0 };
const client = {
  get(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<unknown> {
    calls.push([path, query ?? null, timeoutSeconds ?? null]);
    return Promise.resolve(live);
  },
} as unknown as LiveClient;

beforeEach(() => { calls.length = 0; setMock('data'); });
afterEach(() => setLiveClientForTests(undefined));

describe('T095 getRunAssessment', () => {
  it('真实模式：GET /api/v1/status、查询恰是 { assess }、120 秒；信封原样透传', async () => {
    setLiveClientForTests(client);
    const out = await getRunAssessment('t072', 'attempt-001');
    expect(calls).toEqual([['/api/v1/status', { assess: 't072/attempt-001' }, 120]]);
    expect(out).toBe(live);
  });

  it('getStatus 仍无查询参数、30 秒', async () => {
    setLiveClientForTests(client);
    await getStatus();
    expect(calls).toEqual([['/api/v1/status', null, 30]]);
  });

  it('桩模式 data：命令逐字、ok 为真、给非空夹具、深拷贝（改返回值不动夹具）', async () => {
    const first = await getRunAssessment('t072', 'attempt-001');
    expect(first.ok).toBe(true);
    expect(first.command).toEqual(['status', 't072/attempt-001', '--json', '--assess']);
    expect(Array.isArray(first.data)).toBe(true);
    const rows = first.data as Array<Record<string, unknown>>;
    expect(rows.length).toBeGreaterThan(0);
    const before = JSON.stringify(first.data);
    rows[0]!['state'] = 'changed-by-test';
    const second = await getRunAssessment('t072', 'attempt-001');
    expect(JSON.stringify(second.data)).toBe(before);
  });

  it('桩模式 empty 给空样例', async () => {
    setMock('empty');
    const out = await getRunAssessment('t072', 'attempt-001');
    expect(out.ok).toBe(true);
    expect(out.data).toEqual([]);
  });

  it('桩模式 error 给错误信封', async () => {
    setMock('error');
    const out = await getRunAssessment('t072', 'attempt-001');
    expect(out.ok).toBe(false);
    expect(out.data).toBeNull();
    expect(out.messages.length).toBeGreaterThan(0);
  });

  it('桩模式 loading 永不兑现', async () => {
    setMock('loading');
    const pending = Symbol('pending');
    expect(await Promise.race([getRunAssessment('t072', 'attempt-001').then(() => 'done'), Promise.resolve(pending)])).toBe(pending);
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二（面板）：直接渲染 RunAssessmentPanel，经 setLiveClientForTests 注入按脚本兑现的假客户端；假计时器
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_PANEL = {
    "@JUDGE@": _js(JUDGE), "@CONFIRM@": _js(CONFIRM), "@CANCEL@": _js(CANCEL), "@COST_HINT@": _js(COST_HINT),
    "@LOADING@": _js(LOADING), "@FAIL_TITLE@": _js(FAIL_TITLE), "@NULL_TEXT@": _js(NULL_TEXT), "@GONE_TEXT@": _js(GONE_TEXT),
    "@OVERRIDDEN_TEXT@": _js(OVERRIDDEN_TEXT), "@ALERT_TEXT@": _js(ALERT_TEXT), "@GROUP_LABEL@": _js(GROUP_LABEL),
}

VITEST_PROBE_PANEL = r'''// T095 门禁探针二（面板）：确认之前与取消之后不发请求；确认后恰好一次；读取中逐字「正在判断…」；四种显示与出错块逐字；
// readings 不显示；不轮询；再点一次要重新确认。假客户端按脚本兑现（用例自己造 Promise），假计时器数计时器。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunAssessmentPanel } from '../src/components/RunAssessmentPanel';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

interface Call { path: string; query: Record<string, string | undefined> | undefined; timeout: number | undefined; }
const calls: Call[] = [];
let script: Array<Promise<unknown>> = [];
const fakeClient = {
  get(path: string, query?: Record<string, string | undefined>, timeoutSeconds?: number): Promise<unknown> {
    calls.push({ path, query, timeout: timeoutSeconds });
    const next = script.shift();
    return next === undefined ? Promise.reject(new Error('探针没有给脚本')) : next;
  },
  post: vi.fn(), getRaw: vi.fn(), postRaw: vi.fn(),
} as unknown as LiveClient;

const COMMAND = ['status', 't072/attempt-001', '--json', '--assess'];
const WANT_CALL = { path: '/api/v1/status', query: { assess: 't072/attempt-001' }, timeout: 120 };
const READINGS = { progressing: 0.125, blocked: 7.5, looping: 2.25, done: 11.125 };
const READINGS_TEXT = ['progressing', 'blocked', 'looping', 'done', '0.125', '7.5', '2.25', '11.125'];

const envelope = (data: unknown) => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: COMMAND, elapsed_ms: 0 });
const failed = (messages: string[]) => ({ ok: false, exit_code: 2, data: null, output: [], messages, command: COMMAND, elapsed_ms: 0 });
function deferred(): { promise: Promise<unknown>; resolve: (v: unknown) => void } {
  let resolve!: (v: unknown) => void;
  const promise = new Promise<unknown>((r) => { resolve = r; });
  return { promise, resolve };
}
function answered(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { mode: 'on', seconds_since_new_event: 137, output_is_repeating: false, status: 'answered', reason: null,
    readings: READINGS, action: 'keep_waiting', confidence: 0.71, overridden: false, alert: false, ...over };
}
function row(assessment: unknown, withKey = true, attempt = 't072/attempt-001'): Record<string, unknown> {
  const base: Record<string, unknown> = { attempt, state: 'RUNNING' };
  return withKey ? { ...base, assessment } : base;
}

const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const buttons = (r: HTMLElement) => Array.from(r.querySelectorAll('button')) as HTMLButtonElement[];
const buttonOf = (r: HTMLElement, label: string) => buttons(r).find((b) => text(b) === label);
const group = (r: HTMLElement) => r.querySelector('[role="group"]') as HTMLElement | null;
const pre = (r: HTMLElement) => r.querySelector('pre');
const allText = (r: HTMLElement) => text(r);

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
function mount(strict = false) {
  const panel = <RunAssessmentPanel task="t072" attempt="attempt-001" />;
  return strict ? render(<StrictMode>{panel}</StrictMode>) : render(panel);
}
// 点「判断一下」、再点「确认」，各等一拍
async function confirmFlow(view: ReturnType<typeof mount>) {
  fireEvent.click(buttonOf(view.container, @JUDGE@)!);
  await settle();
  fireEvent.click(buttonOf(view.container, @CONFIRM@)!);
  await settle();
}
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

beforeEach(() => {
  calls.length = 0;
  script = [];
  vi.useFakeTimers();
  setLiveClientForTests(fakeClient);
});
afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  vi.useRealTimers();
});

describe('T095 面板：确认与请求', () => {
  it('初始只有可用的「判断一下」、不发请求；点一下出现行内确认块（提示与「确认」「取消」），仍不发请求；「取消」回到初始，不发请求', async () => {
    const view = mount();
    await settle();
    expect(calls.length, '挂载不发请求').toBe(0);
    const judge = buttonOf(view.container, @JUDGE@);
    expect(judge, '初始有一枚「判断一下」').toBeDefined();
    expect(judge!.disabled).toBe(false);
    expect(allText(view.container)).not.toContain(@COST_HINT@);
    expect(buttonOf(view.container, @CONFIRM@), '初始没有「确认」').toBeUndefined();
    fireEvent.click(judge!);
    await settle();
    const g = group(view.container);
    expect(g, '点一下出现行内确认块').not.toBeNull();
    expect(g!.getAttribute('aria-label')).toBe(@GROUP_LABEL@);
    expect(text(g!)).toContain(@COST_HINT@);
    expect(text(buttonOf(g!, @CONFIRM@))).toBe(@CONFIRM@);
    expect(text(buttonOf(g!, @CANCEL@))).toBe(@CANCEL@);
    expect(calls.length, '确认之前不发任何请求').toBe(0);
    fireEvent.click(buttonOf(g!, @CANCEL@)!);
    await settle();
    expect(text(buttonOf(view.container, @JUDGE@)), '取消之后回到初始：仍有「判断一下」').toBe(@JUDGE@);
    expect(allText(view.container)).not.toContain(@COST_HINT@);
    expect(buttonOf(view.container, @CONFIRM@), '取消之后没有「确认」').toBeUndefined();
    expect(calls.length, '取消之后也不发请求').toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('确认：读取中逐字「正在判断…」；恰好一次请求（/api/v1/status、assess、120 秒）；参数是 (task, attempt)；StrictMode 下也只一次', async () => {
    const held = deferred();
    script = [held.promise];
    const view = mount(true);
    fireEvent.click(buttonOf(view.container, @JUDGE@)!);
    await settle();
    fireEvent.click(buttonOf(view.container, @CONFIRM@)!);
    await settle();
    expect(calls, '确认后恰好请求一次').toEqual([WANT_CALL]);
    expect(allText(view.container)).toContain(@LOADING@);
    await tick(30_000);
    expect(calls.length, '读取中不重发').toBe(1);
    await act(async () => { held.resolve(envelope([row(answered())])); });
    expect(allText(view.container)).not.toContain(@LOADING@);
    expect(calls.length).toBe(1);
  });

  it('不轮询：拿到结果后推进假计时器，请求数不增、计时器为 0；再点一次要重新确认', async () => {
    script = [Promise.resolve(envelope([row(answered())]))];
    const view = mount();
    await confirmFlow(view);
    expect(calls.length).toBe(1);
    expect(vi.getTimerCount(), '结果到了之后不排计时器').toBe(0);
    await tick(120_000);
    expect(calls.length, '不轮询').toBe(1);
    expect(text(buttonOf(view.container, @JUDGE@)), '结果之上仍有「判断一下」').toBe(@JUDGE@);
    fireEvent.click(buttonOf(view.container, @JUDGE@)!);
    await settle();
    expect(group(view.container), '再点一次要重新确认').not.toBeNull();
    expect(calls.length, '重新确认之前不发请求').toBe(1);
  });
});

describe('T095 面板：四种显示', () => {
  it('answered：秒数没有新事件、尾部没有重复、建议动作、置信度 0.71；readings 不显示；没有压过与提醒', async () => {
    script = [Promise.resolve(envelope([row(answered())]))];
    const view = mount();
    await confirmFlow(view);
    const t = allText(view.container);
    expect(t).toMatch(/137\s*秒没有新事件/);
    expect(t).toContain('尾部没有重复');
    expect(t).toMatch(/建议\s*继续等/);
    expect(t).toMatch(/置信度\s*0\.71/);
    expect(t).not.toContain('置信度 0.70');
    expect(t).not.toContain(@OVERRIDDEN_TEXT@);
    expect(t).not.toContain(@ALERT_TEXT@);
    for (const bad of READINGS_TEXT) expect(t, 'readings 四个读数不显示：' + bad).not.toContain(bad);
    expect(view.container.querySelector('[role="status"], [role="dialog"], [role="alertdialog"]')).toBeNull();
    expect(pre(view.container), '没有出错块').toBeNull();
  });

  it('answered 的另外几种：尾部在重复、collect、置信度 null 不显示、压过与提醒各一行', async () => {
    script = [Promise.resolve(envelope([row(answered({ seconds_since_new_event: 5, output_is_repeating: true, action: 'collect', confidence: null, overridden: true, alert: true }))]))];
    const view = mount();
    await confirmFlow(view);
    const t = allText(view.container);
    expect(t).toMatch(/5\s*秒没有新事件/);
    expect(t).toContain('尾部在重复');
    expect(t).toMatch(/建议\s*收集证据/);
    expect(t).not.toContain('置信度');
    expect(t).toContain(@OVERRIDDEN_TEXT@);
    expect(t).toContain(@ALERT_TEXT@);
    expect(view.container.querySelector('[role="dialog"], [role="alertdialog"]'), '不弹窗').toBeNull();
    expect(calls.length).toBe(1);
  });

  it('no_opinion：原因原文、空串与 null 三种写法；事实那两件与动作照常显示', async () => {
    const cases: Array<[string | null, string]> = [['http_500', '模型没有意见：http_500'], ['', '模型没有意见'], [null, '模型没有意见']];
    for (const [reason, want] of cases) {
      cleanup();
      calls.length = 0;
      script = [Promise.resolve(envelope([row(answered({ status: 'no_opinion', reason, seconds_since_new_event: 42, confidence: null, action: 'prepare_next_contract' }))]))];
      const view = mount();
      await confirmFlow(view);
      const t = allText(view.container);
      expect(t, String(reason)).toContain(want);
      if (want === '模型没有意见') expect(t, String(reason)).not.toContain('模型没有意见：');
      expect(t).toMatch(/42\s*秒没有新事件/);
      expect(t).toContain('尾部没有重复');
      expect(t).toMatch(/建议\s*准备下一版合同/);
      expect(t).not.toContain('置信度');
    }
  });

  it('assessment 为 null：逐字「决策没开或读不到事件」；行里没有 assessment 键：逐字「这个 attempt 已经不在运行」', async () => {
    for (const [data, want] of [[row(null), @NULL_TEXT@], [row(undefined, false), @GONE_TEXT@]] as const) {
      cleanup();
      calls.length = 0;
      script = [Promise.resolve(envelope([data]))];
      const view = mount();
      await confirmFlow(view);
      expect(text(view.container)).toContain(want);
      expect(text(view.container)).not.toContain('秒没有新事件');
      expect(pre(view.container)).toBeNull();
      expect(calls.length).toBe(1);
    }
  });
});

describe('T095 面板：出错块', () => {
  it('信封 ok 为假：标题逐字「没能取到判断」，pre 放 messages 逐行用换行连；不自动重试', async () => {
    script = [Promise.resolve(failed(['ERROR: a', 'ERROR: b']))];
    const view = mount();
    await confirmFlow(view);
    expect(text(view.container)).toContain(@FAIL_TITLE@);
    expect(pre(view.container), '出错块里有 pre').not.toBeNull();
    expect(pre(view.container)!.textContent).toBe('ERROR: a\nERROR: b');
    expect(vi.getTimerCount()).toBe(0);
    await tick(120_000);
    expect(calls.length, '不自动重试').toBe(1);
  });

  it('请求 reject：标题在、pre 是空的；messages 为空也是空', async () => {
    // 拒绝的 Promise 交给组件之前先挂一个空的 catch：不挂的话它在组件接到之前就是没人接的拒绝，Vitest 报未处理拒绝、进程退出 1
    const rejected = Promise.reject(new Error('网络断了'));
    rejected.catch(() => {});
    for (const reply of [rejected, Promise.resolve(failed([]))]) {
      cleanup();
      calls.length = 0;
      script = [reply];
      const view = mount();
      await confirmFlow(view);
      expect(text(view.container)).toContain(@FAIL_TITLE@);
      expect(pre(view.container)).not.toBeNull();
      expect(pre(view.container)!.textContent).toBe('');
      expect(calls.length).toBe(1);
    }
  });

  it('没找到这一行（attempt 对不上）与 data 为 null：走出错块', async () => {
    for (const data of [[row(answered(), true, 't072/attempt-009')], null]) {
      cleanup();
      calls.length = 0;
      script = [Promise.resolve(envelope(data))];
      const view = mount();
      await confirmFlow(view);
      expect(text(view.container)).toContain(@FAIL_TITLE@);
      expect(text(view.container)).not.toContain('秒没有新事件');
    }
  });

  it('卸载：挂起的请求晚到不抛错', async () => {
    const held = deferred();
    script = [held.promise];
    const view = mount();
    await confirmFlow(view);
    view.unmount();
    await act(async () => { held.resolve(envelope([row(answered())])); });
    expect(document.body.textContent).not.toContain('秒没有新事件');
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针三（接线）：直接渲染 AttemptDetailView（logs show 的 state 决定有没有面板）
# ---------------------------------------------------------------------------

PROBE_FILL_VIEW = {"@JUDGE@": _js(JUDGE), "@GROUP_LABEL@": _js(GROUP_LABEL), "@BLOCK@": _js(ASSESS_BLOCK)}

VITEST_PROBE_VIEW = r'''// T095 门禁探针三（接线）：只有 RUNNING 的 attempt 有「判断一下」；那一块在页头之后、元信息之前、不进下一步；挂载不发请求。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttemptDetailView } from '../src/pages/tasks/AttemptDetailView';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const calls: Array<[string, unknown]> = [];
// 面板不点就不发请求；别的读取（摘要页签等）拿到永不兑现的 Promise，不干扰断言
const fakeClient = {
  get(path: string, query?: unknown): Promise<unknown> { calls.push([path, query]); return new Promise(() => {}); },
  post: vi.fn(), getRaw: vi.fn(), postRaw: vi.fn(),
} as unknown as LiveClient;

function attemptEnv(state: string): never {
  return { ok: true, exit_code: 0, data: { state, state_at: '2026-12-02T10:00:00Z', evidence: [], skipped_links: 0 },
    output: [], messages: [], command: ['logs', 'show', 't072/attempt-001', '--json'], elapsed_ms: 0 } as never;
}
function mount(state: string) {
  return render(<AttemptDetailView task="t072" attempt="attempt-001" row={null} attemptEnv={attemptEnv(state)}
    tab="summary" onTabChange={() => {}} mock="" navigate={() => {}} />);
}
const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const block = () => document.querySelector('.' + @BLOCK@) as HTMLElement | null;
const judge = () => Array.from(document.querySelectorAll('button')).find((b) => text(b) === @JUDGE@);
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

beforeEach(() => { calls.length = 0; setLiveClientForTests(fakeClient); });
afterEach(() => { cleanup(); setLiveClientForTests(undefined); });

describe('T095 详情页的接线', () => {
  it('RUNNING：有可用的「判断一下」，在 .tasks-detail__assess 里、页头之后、元信息之前，与它们同层；不进下一步；挂载不发请求', async () => {
    mount('RUNNING');
    await settle();
    const b = block();
    expect(b, 'RUNNING 有 ' + @BLOCK@).not.toBeNull();
    const judgeBtn = judge();
    expect(judgeBtn, 'RUNNING 有「判断一下」').toBeDefined();
    expect(judgeBtn!.disabled).toBe(false);
    expect(b!.contains(judgeBtn!)).toBe(true);
    const head = document.querySelector('.tasks-detail__head') as HTMLElement;
    const meta = document.querySelector('.tasks-detail__meta') as HTMLElement;
    expect(head.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING, '在页头之后').toBeTruthy();
    expect(b!.compareDocumentPosition(meta) & Node.DOCUMENT_POSITION_FOLLOWING, '在元信息之前').toBeTruthy();
    expect(b!.parentElement, '单独一个 div，与页头同层').toBe(head.parentElement);
    expect(document.querySelector('.tasks-detail__next')!.contains(judgeBtn!), '不进 .tasks-detail__next').toBe(false);
    expect(document.querySelectorAll('.tt-next').length, 'RUNNING 时 .tt-next 恰为 0').toBe(0);
    expect(text(b!), '没点之前没有确认提示').not.toContain('会调用决策模型');
    expect(calls.filter((c) => c[1] && typeof c[1] === 'object' && 'assess' in (c[1] as object)).length, '挂载不发判断请求').toBe(0);
  });

  it('其余状态一律没有「判断一下」', async () => {
    for (const state of ['NEEDS_REVIEW', 'PASS', 'REVISE', 'ESCALATE', 'PREPARED', 'INTEGRATED', 'CANCELLED', 'TIMEOUT']) {
      cleanup();
      mount(state);
      await settle();
      expect(block(), state).toBeNull();
      expect(judge(), state).toBeUndefined();
    }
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


#: 本片的标记（去注释后的源码里找）：五处都在才起流水线（T042 的教训：基线上不调 npm）
MARKS = (
    (READROUTES_REL, "STATUS_ASSESS_ARGV"),
    (REDACTION_REL, "STATUS_ASSESS_ALLOW"),
    (API_REL, "getRunAssessment"),
    (PANEL_REL, JUDGE),
    (VIEW_REL, "RunAssessmentPanel"),
)


def t095_marker_present():
    marks = {}
    for rel, token in MARKS:
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and token in strip_ts_comments(_read(path))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")

# G01 的超时是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "npm ci --offline": 200, "probe": 120}

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀）
PROBES = {
    "api": ("VITEST_PROBE_API", {}, ".test.ts"),
    "panel": ("VITEST_PROBE_PANEL", PROBE_FILL_PANEL, ".test.tsx"),
    "view": ("VITEST_PROBE_VIEW", PROBE_FILL_VIEW, ".test.tsx"),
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


def _run_web_probes(pipe, npm, env, deadline):
    """三份前端探针落在 desktop/web/gate-probe/ 下（合 vite.config.ts 的 test.include），cwd 是 desktop/web；
    依赖不在才跑 npm ci（含 --offline 兜底）。"""
    if (WEB / "node_modules" / "vitest").is_dir():
        pipe.steps["npm ci"] = Step("npm ci", [], 0, False, "node_modules 已在，未重装依赖", 0.0)
    else:
        for label, argv in (("npm ci", [npm, "ci"]), ("npm ci --offline", [npm, "ci", "--offline"])):
            remaining = deadline - time.monotonic()
            if remaining <= 5:
                for key in PROBES:
                    pipe.skipped[key] = f"整体预算 {PIPELINE_BUDGET}s 已用完，{label} 未运行"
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
        name = f"probe-{uuid.uuid4().hex[:12]}-t095-{key}{PROBES[key][2]}"
        _write_and_run(pipe, key, [npm, "test", "--", f"gate-probe/{name}"], WEB, env, deadline, probe_dir / name)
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
    present, marks = t095_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T095 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 STATUS_ASSESS_ARGV、STATUS_ASSESS_ALLOW、getRunAssessment、RunAssessmentPanel（组件与详情页的渲染）"
                       "都放进去之后，流水线才会运行取数探针、面板探针与接线探针")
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
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"
    return step


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与 Vitest 探针
# ---------------------------------------------------------------------------

def test_q1_pipeline_ran_and_clean(pipeline):
    """Q1 / V03 的机械判据：依赖在位（不在就 npm ci，含 --offline 兜底）之后三份探针都跑了；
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


def test_d01_api_probe(pipeline):
    """D01 / D06：取数探针——真实模式 GET /api/v1/status、查询恰是 { assess: 't072/attempt-001' }、时限 120、信封原样透传；
    桩模式五态（data 给夹具且深拷贝、empty 给空样例、error 给错误信封、loading 永不兑现）；getStatus 仍无查询参数、30 秒。"""
    assert_probe_ok(pipeline, "api")


def test_d02_panel_probe(pipeline):
    """D02 / D08–D11：面板探针——确认前与取消后请求数为 0，确认后恰好一次（StrictMode 下也一次）、读取中逐字「正在判断…」；
    answered / no_opinion / null / 行里没有 assessment 四种显示逐字，置信度两位小数、null 不显示，readings 不显示，
    压过与提醒各一行且不弹窗；出错块标题与 pre 原文、不自动重试；不轮询、再点要重新确认。"""
    assert_probe_ok(pipeline, "panel")


def test_d03_view_probe(pipeline):
    """D03 / D07：接线探针——只有 RUNNING 的详情页有可用的「判断一下」，在 .tasks-detail__assess 里、页头之后、元信息之前、
    与它们同层，不进 .tasks-detail__next；其余八种状态没有；挂载不发请求。"""
    assert_probe_ok(pipeline, "view")



