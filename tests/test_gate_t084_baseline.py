"""T084 战前门禁：日志与用量页的「用量」页签在「按模型」之后多一节「七端各岗位」（合同 t084-desktop-usage-by-post-ui.v3，基线 841ef94abd；v2 逐字点名的数字列——「按岗位」表除「岗位」外的 7 列、「按主任务」表除「主任务」外的 5 列——由探针逐格核对 tt-num；
v3 把挂载守卫的写法逐字钉死并加了一条 StrictMode 用例，见 D12）。

被测对象（合同「Behavior contract」与「界面约定」）：

- 数据层（D01）：api.ts 新增四个类型与 ``getHubMetrics()``——真实模式逐字 GET /api/v1/hub/metrics（30 秒），桩模式走
  read()、命令是 config hub metrics --json、夹具从 ./mock/hub-metrics 引；夹具 HUB_METRICS_DATA 与 EMPTY_HUB_METRICS 照合同逐字。
- 新一节（D02–D06）：``section.r2-card`` 加 ``h2.r2-usage__heading``「七端各岗位」接在「按模型」之后；合计行（三种花费情形）、
  「按岗位」表（8 列）、默认收起的「按主任务」表（6 列，按钮「按主任务 2 个」）；读取中、出错（命令、退出码、原文、[重试]）与空态
  都有，三态都不渲染 .tt-empty；这一节没有内联 style；这一节出错时上面的执行端卡与两张旧表照常。
- 接线：LogsPage 从 ../api 引 getHubMetrics，经 LogsView 传给 UsagePanel，再交给 HubMetricsSection；岗位名用 readonly1 的
  hubLetterName；四个纯格式函数在新文件 logs-hub-metrics-logic.ts。
- 兼容（D07）：t010 的 ALLOWED_BUTTONS 只多「按主任务 2 个」，那条过渡断言不退役、不弱化。
- 挂载守卫（D12，v3）：挂载效应逐字是 setup 里先 ``mountedRef.current = true``、cleanup 里再置 ``false``（照 PageFrame.tsx:69-74）；
  探针用 ``<StrictMode>`` 包住这一节渲染，读回后合计行必须在文档里（React 18 开发版把效应跑两遍，只在 cleanup 里置 false 的旧写法
  会停在「正在读取…」）；新用例文件里也有一条 StrictMode 用例。
- 新用例文件（合同步骤 11、12）都在，各带本片的关键断言。

基线上这些都不成立，所以失败落在「文件不存在／记号不在／流水线没跑」这类断言上，不是收集失败：
模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数和夹具里。

前端流水线（npm 依赖、Vitest、探针）放在 ``pipeline`` 会话级夹具里：全量 pytest 默认跳过用到它的用例（点名运行本文件才跑）；
候选里还没有本片的文件时夹具不调 npm（照 T074、T078、T082 门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：S01 api.ts；S02 夹具；S03 纯格式函数；S04 HubMetricsSection；S05 页面接线；
  S06 两份新用例；S07 t010 的按钮白名单；S08 挂载守卫的写法（v3）。
- 流水线断言（``test_q*``／``test_d*``）：npm test 全绿、依赖文件不动、探针目录不留；一份 Vitest 探针
  ``hubmetrics``（四个格式函数、一节的结构与两张表、三种非数据态、重试、空态、合计行另外两种花费与千分位、StrictMode 下读回、整页经 ?mock=）。

只钉合同写明的部分：列头「含这几列、次序如此」、t010 的白名单「含这几项」；合同没钉死的新注释文案不比对，
禁改文件由调度器的范围检查管，这里不按字节冻结。
"""

import hashlib
import json
import math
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
MOCK_REL = "desktop/web/src/mock/hub-metrics.ts"
LOGIC_REL = "desktop/web/src/pages/readonly2/logs-hub-metrics-logic.ts"
SECTION_REL = "desktop/web/src/pages/readonly2/logs-HubMetrics.tsx"
PANEL_REL = "desktop/web/src/pages/readonly2/logs-UsagePanel.tsx"
VIEW_REL = "desktop/web/src/pages/readonly2/logs-LogsView.tsx"
PAGE_REL = "desktop/web/src/pages/LogsPage.tsx"
HUB_LOGIC_REL = "desktop/web/src/pages/readonly1/hub-logic.ts"
API_TEST_REL = "desktop/web/tests/api-hub-metrics.test.ts"
SECTION_TEST_REL = "desktop/web/tests/readonly2-hub-metrics.test.tsx"
LOGS_TEST_REL = "desktop/web/tests/readonly2-logs.test.tsx"
T010_REL = "tests/test_gate_t010_baseline.py"

# ---------------------------------------------------------------------------
# 合同逐字定下的取值
# ---------------------------------------------------------------------------

#: S01：真实模式的调用（client.get 的路径、无查询、30 秒）与桩模式交给 read() 的命令
ROUTE_CALL = 'client.get<HubMetricsData>("/api/v1/hub/metrics",undefined,30)'
STUB_COMMAND = "read(['config','hub','metrics','--json'"
COMMAND_TEXT = "config hub metrics --json"
AGENT_FIELDS = (("agent", "string"), ("turns", "number"), ("seconds", "number"), ("cost_usd", "number|null"),
                ("cost_turns", "number"), ("deliver_refusals", "number|null"), ("prompt_tokens", "number|null"),
                ("cache_read_tokens", "number|null"), ("output_tokens", "number|null"))
TASK_FIELDS = (("task", "string"), ("turns", "number"), ("seconds", "number"), ("cost_usd", "number|null"),
               ("cost_turns", "number"), ("exec_attempts", "number"), ("exec_seconds", "number"))
TOTALS_FIELDS = (("turns", "number"), ("seconds", "number"), ("cost_usd", "number|null"), ("cost_turns", "number"),
                 ("prompt_tokens", "number|null"), ("output_tokens", "number|null"), ("exec_attempts", "number"),
                 ("exec_seconds", "number"))
DATA_FIELDS = (("schema_version", "string"), ("agents", "HubMetricsAgent[]"), ("tasks", "HubMetricsTask[]"),
               ("totals", "HubMetricsTotals"))

#: S02：夹具逐字照抄（合同「正常输入」）；None 是 null
AGENT_KEYS = ("agent", "turns", "seconds", "cost_usd", "cost_turns", "deliver_refusals", "prompt_tokens",
              "cache_read_tokens", "output_tokens")
TASK_KEYS = ("task", "turns", "seconds", "cost_usd", "cost_turns", "exec_attempts", "exec_seconds")
FIXTURE_AGENTS = (
    ("womovie-c8", 18, 1263.4, 0.84, 6, 0, 1820000, 1510000, 41200),
    ("planner-opus", 3, 4120.7, 9.37, 3, 1, 0, 0, 0),
    ("contract-glm", 4, 2210.2, None, 0, 2, 2450000, 1980000, 63100),
    ("gate-sonnet", 2, 980.0, None, 0, None, None, None, None),
    ("helper-x", 1, 45.5, 0.02, 1, 0, 12000, 0, 800),
)
FIXTURE_TASKS = (
    ("T079", 20, 6400.1, 8.10, 7, 2, 3121.0),
    ("T080", 8, 2219.7, 2.13, 3, 0, 0),
)
FIXTURE_TOTALS = {"turns": 28, "seconds": 8619.8, "cost_usd": 10.23, "cost_turns": 10, "prompt_tokens": 4282000,
                  "output_tokens": 105100, "exec_attempts": 2, "exec_seconds": 3121.0}
EMPTY_TOTALS = {"turns": 0, "seconds": 0, "cost_usd": None, "cost_turns": 0, "prompt_tokens": None,
                "output_tokens": None, "exec_attempts": 0, "exec_seconds": 0}
TOTALS_KEYS = ("turns", "seconds", "cost_usd", "cost_turns", "prompt_tokens", "output_tokens", "exec_attempts", "exec_seconds")

#: 岗位名（readonly1/hub-logic.ts 的 hubLetterName）：六个工人显示岗位中文名，名册外的原样
POST_NAMES = {"womovie-c8": "协调人", "planner-opus": "规划端", "contract-glm": "合同端", "gate-sonnet": "门禁端",
              "audit-sonnet": "审核端", "exec-step": "执行端", "jev-judge": "JEV", "站主": "站主"}
POST_HEADERS = ("岗位", "回合", "分钟", "花费", "读上下文 token", "其中缓存读", "输出 token", "交差退回")
TASK_HEADERS = ("主任务", "回合", "分钟", "花费", "执行端 attempt", "执行端分钟")
OLD_HEADINGS = ("按 attempt · 执行端", "按模型")

SECTION_TITLE = "七端各岗位"
EMPTY_TEXT = "这个仓库还没有七端的回合"
LOADING_TEXT = "正在读取…"
ERROR_HEAD = "没能读到七端各岗位：命令（config hub metrics --json）返回退出码"
RETRY_TEXT = "重试"
UNREPORTED = "未回报"
COST_UNREPORTED = "花费未回报"
PARTIAL_TAIL = "个回合回报了花费"
TOGGLE_TEXT = "按主任务 2 个"

#: S03：四个纯格式函数的导出名与签名（合同逐字）
LOGIC_SIGNATURES = (
    ("minutesText", r"minutesText\s*\(\s*seconds\s*:\s*number\s*\)\s*:\s*string"),
    ("costText", r"costText\s*\(\s*cost\s*:\s*number\s*\|\s*null\s*\)\s*:\s*string"),
    ("totalCostText", r"totalCostText\s*\(\s*cost\s*:\s*number\s*\|\s*null\s*,\s*costTurns\s*:\s*number\s*,"
                      r"\s*turns\s*:\s*number\s*\)\s*:\s*string"),
    ("countText", r"countText\s*\(\s*value\s*:\s*number\s*\|\s*null\s*\)\s*:\s*string"),
)
LOGIC_NAMES = tuple(name for name, _ in LOGIC_SIGNATURES)

#: S07：基线上 t010 的 ALLOWED_BUTTONS（第 2949-2950 行）与本片只许加的一个名字
T010_BUTTONS_BASE = ["刷新", "重新检查", "重试", "检索", "关闭（Esc）", "复制 lock_sha256", "(tab)", "启用…", "停用…",
                     "回滚到这一条之后", "取消", "核对全部", "重新核对"]
T010_BUTTON_NEW = "按主任务 2 个"
T010_TRANSITIONAL = "test_transitional_app_probe_states_fixture_values_and_write_entries"

#: 用例文件里不许出现的：跳过、独占、待办、预期失败
TEST_FILE_FORBIDDEN = (r"\.skip\s*\(", r"\.only\s*\(", r"\.todo\s*\(", r"\bxit\s*\(", r"\bxdescribe\s*\(")

# ---------------------------------------------------------------------------
# 公共辅助
# ---------------------------------------------------------------------------


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在。基线上到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T084 的新文件）"
    return rel


def flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return re.sub(r"\s+", "", text.replace("'", '"'))


#: TS 注释剥离：行注释与块注释在同一次从左往右的扫描里认（URL 里的 // 不算）。
_TS_COMMENT = re.compile(r"(?<![:'\"])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def _delim_body(text, at):
    """text[at] 是 { 或 [：返回括号里的那一截（字符串字面量里的括号不计；配不上取到末尾）。"""
    depth = 0
    quote = ""
    i = at
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = ""
        elif ch in "\"'`":
            quote = ch
        elif ch in "{[":
            depth += 1
        elif ch in "}]":
            depth -= 1
            if depth == 0:
                return text[at + 1:i]
        i += 1
    return text[at + 1:]


_RE_EXPORT = "[A-Za-z_$][\\w$]*"


def _exported(code, name):
    """导出了名为 name 的函数、类型或常量：export function / const / type / interface。"""
    if not re.fullmatch(_RE_EXPORT, name):
        return False
    return bool(re.search(r"export\s+(?:async\s+)?(?:function\s+|const\s+|type\s+|interface\s+)" + re.escape(name) + r"\b", code))


def _type_body(code, name):
    """export interface <name> { … } 或 export type <name> = { … } 的大括号里那一截（找不到给空串）。"""
    m = re.search(r"export\s+(?:interface|type)\s+" + re.escape(name) + r"\b[^{;]*\{", code)
    return _delim_body(code, m.end() - 1) if m else ""


#: 箭头函数的参数：带括号的参数表或单个参数名，后面可跟返回类型
_ARROW_PARAMS = r"(?:\([^)]*\)|[\w$]+)\s*(?::[^{};=]*)?=>"


def _function_body(code, name):
    """导出的 name 的函数体：export function <name>(…) {…} 与 export const <name> = (…) => {…}（async 也认）都认；找不到给空串。"""
    if not re.fullmatch(_RE_EXPORT, name):
        return ""
    n = re.escape(name)
    decl = re.search(
        r"export\s+(?:async\s+)?function\s+" + n + r"\s*\([^)]*\)[^{};]*\{"
        r"|export\s+const\s+" + n + r"\b[^=;\n]*=\s*(?:async\s*)?" + _ARROW_PARAMS + r"\s*\{?", code)
    if not decl:
        return ""
    if code[decl.end() - 1] == "{":
        return _delim_body(code, decl.end() - 1)
    end = code.find("\nexport ", decl.end())
    return code[decl.end():end if end >= 0 else len(code)]


def _importing(text, module_spec, names):
    """去注释后的 text 里有一条从 module_spec 的 import，且 names 都在这条 import 的大括号里。"""
    found = [False] * len(names)
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module_spec) + r"['\"]", strip_ts_comments(text)):
        for index, name in enumerate(names):
            if re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)):
                found[index] = True
    return found


def _api_imports_type_only(text, api_spec):
    """从 api_spec 引入的每一条 import 都只能是 import type；返回问题清单。"""
    problems = []
    for m in re.finditer(r"import[^;]*?from\s*['\"]" + re.escape(api_spec) + r"['\"]", text, re.S):
        stmt = m.group(0)
        if not (stmt.lstrip().startswith("import type") or re.search(r"import\s*\{\s*type\b", stmt)):
            problems.append(f"api 引入不是 import type：{stmt.splitlines()[0][:70]}")
    return problems


def _tag_end(squeezed, start, tag):
    """squeezed[start:] 以 tag 开头：返回这个开标签之后的下标（属性里的大于号——箭头函数、泛型——不算标签结束；找不到给 -1）。"""
    depth = 0
    quote = ""
    i = start + len(tag)
    while i < len(squeezed):
        ch = squeezed[i]
        if quote:
            if ch == quote:
                quote = ""
        elif ch in "\"'`":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif ch == ">" and depth == 0:
            return i + 1
        i += 1
    return -1


def _elements(code, tag):
    """去注释的 code 里每个 <tag …>…</tag> 的 (开标签, 里面那一截)，次序照出现（tag 写 Button 或 button）。"""
    out = []
    for m in re.finditer(r"<" + tag + r"(?=[\s>/])", code):
        end = _tag_end(code, m.start(), "<" + tag)
        close = code.find("</" + tag + ">", end)
        if end > 0 and close > end:
            out.append((code[m.start():end], code[end:close]))
    return out


def _button_tag(code, label, attr):
    """里面那一截以 label 开头的 Button（或原生 button）的开标签（比对形）；没有就退而取开标签带 attr 的那个；都没有给空串。"""
    for open_tag, inner in _elements(code, "Button") + _elements(code, "button"):
        if jsx_flat(inner).startswith(flat(label)):
            return jsx_flat(open_tag)
    for open_tag, _inner in _elements(code, "Button") + _elements(code, "button"):
        if flat(attr) in flat(open_tag):
            return jsx_flat(open_tag)
    return ""


def _heading_tags(code, title):
    """去注释的 code 里文字恰是 title 的 <h2 …>：它们的 开标签（比对形）。"""
    out = []
    for m in re.finditer(r"<h2(?=[\s>])", code):
        end = _tag_end(code, m.start(), "<h2")
        close = code.find("</h2>", end)
        if end > 0 and close > end and flat(code[end:close]) == flat(title):
            out.append(jsx_flat(code[m.start():end]))
    return out


def jsx_flat(code):
    """JSX 文本的比对形：去空白、单引号当双引号，再把 {"…"} 这种字符串表达式拆开（{' · '} 与 · 认成同一种写法）。"""
    return re.sub(r'\{"([^{}"]*)"\}', r"\1", flat(code))


def _ordered(squeezed, labels, after=0):
    """labels 按先后次序出现在 squeezed 里（每个都从前一个之后找起）。"""
    pos = after
    for label in labels:
        pos = squeezed.find(label, pos)
        if pos < 0:
            return False
        pos += len(label)
    return True


# ---------------------------------------------------------------------------
# 夹具解析：TS 对象字面量 → Python 值（只认合同夹具用到的形状：数字、null、字符串、对象、数组）
# ---------------------------------------------------------------------------

_PAIR = re.compile(r"(\w+)\s*:\s*(null|-?\d+(?:\.\d+)?|'[^']*'|\"[^\"]*\")")


def _ts_value(raw):
    if raw == "null":
        return None
    if raw[0] in "'\"":
        return raw[1:-1]
    return float(raw) if "." in raw else int(raw)


def _pairs(body):
    return {key: _ts_value(value) for key, value in _PAIR.findall(body)}


def _objects(body):
    """数组字面量里那一截：每个顶层 { … } 的里面（次序照字面量）。"""
    out = []
    i = 0
    while True:
        at = body.find("{", i)
        if at < 0:
            return out
        inner = _delim_body(body, at)
        out.append(inner)
        i = at + len(inner) + 2


def _const_body(code, name):
    """export const <name> … = { … } 的大括号里那一截（类型标注、satisfies 都跳过；找不到给空串）。"""
    m = re.search(r"export\s+const\s+" + re.escape(name) + r"\b[^;=]*=", code)
    if not m:
        return ""
    at = code.find("{", m.end())
    return _delim_body(code, at) if at >= 0 else ""


def _member_list(outer, key):
    """outer 里 key: [ … ] 的数组字面量里面那一截；没有这个键给 None。"""
    m = re.search(r"(?<!\w)" + re.escape(key) + r"\s*:\s*\[", outer)
    return _delim_body(outer, m.end() - 1) if m else None


def _member_object(outer, key):
    """outer 里 key: { … } 的大括号里面那一截；没有这个键给 None。"""
    m = re.search(r"(?<!\w)" + re.escape(key) + r"\s*:\s*\{", outer)
    return _delim_body(outer, m.end() - 1) if m else None


# ---------------------------------------------------------------------------
# 期望值：照合同「界面约定」从夹具数字算出来（探针与 S02 共用，不照实现抄）
# ---------------------------------------------------------------------------


def thousands(value):
    return f"{int(value):,}"


def minutes_text(seconds):
    """秒除以 60，四舍五入到一位小数，整数部分千分位（同 JS 的 Math.round(x * 10) / 10）。"""
    value = math.floor(seconds / 60 * 10 + 0.5) / 10
    whole = int(value)
    return f"{whole:,}.{int(round((value - whole) * 10))}"


def cost_text(cost):
    return UNREPORTED if cost is None else f"${cost:,.2f}"


def total_cost_text(cost, cost_turns, turns):
    if cost is None:
        return COST_UNREPORTED
    base = f"${cost:,.2f}"
    return base if cost_turns >= turns else f"{base}（{cost_turns:,} {PARTIAL_TAIL}）"


def count_text(value):
    return UNREPORTED if value is None else f"{value:,}"


def total_row(totals):
    return (f"{totals['turns']:,} 个回合 · {minutes_text(totals['seconds'])} 分钟 · "
            f"{total_cost_text(totals['cost_usd'], totals['cost_turns'], totals['turns'])} · "
            f"执行端 {totals['exec_attempts']:,} 个 attempt")


def post_row(agent):
    name, turns, seconds, cost, _cost_turns, refusals, prompt, cache, output = agent
    return [POST_NAMES.get(name, name), thousands(turns), minutes_text(seconds), cost_text(cost),
            count_text(prompt), count_text(cache), count_text(output), count_text(refusals)]


def task_row(task):
    name, turns, seconds, cost, _cost_turns, attempts, exec_seconds = task
    return [name, thousands(turns), minutes_text(seconds), cost_text(cost), thousands(attempts), minutes_text(exec_seconds)]


def _sum(values):
    known = [v for v in values if v is not None]
    return sum(known) if known else None


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_api_reader():
    """S01 / D01（合同步骤 2）：api.ts 导出 HubMetricsAgent、HubMetricsTask、HubMetricsTotals、HubMetricsData 四个类型
    （字段与可空性照合同：可空的写 number | null）与 getHubMetrics(): Promise<Envelope<HubMetricsData>>——真实模式逐字
    client.get<HubMetricsData>("/api/v1/hub/metrics", undefined, 30)；桩模式走 read()、命令是 config hub metrics --json，
    okEnvelope 里 empty 给空样例、其余给夹具（每次 clone）；夹具从 ./mock/hub-metrics 引（真的接进了读函数）；
    既有导出 getUsage、getHubStatus、getHubLetters 还在（只增不改）。信封原样透传、五个 ?mock= 开关的行为由 V01 与探针背书。"""
    text = read_rel(need_file(API_REL))
    code = strip_ts_comments(text)
    squeezed = flat(code)
    problems = []
    for name, fields in (("HubMetricsAgent", AGENT_FIELDS), ("HubMetricsTask", TASK_FIELDS),
                         ("HubMetricsTotals", TOTALS_FIELDS), ("HubMetricsData", DATA_FIELDS)):
        body = re.sub(r"\s+", "", _type_body(code, name))
        if not body:
            problems.append(f"api.ts 应导出类型 {name}（基线上还没有）")
            continue
        for field, kind in fields:
            if not re.search(r"(?<!\w)" + re.escape(field) + ":" + re.escape(kind) + r"(?:;|$)", body):
                problems.append(f"{name} 应含字段 {field}: {kind}（实际 {body[:120]}）")
    if not re.search(r"getHubMetrics\s*\(\s*\)\s*:\s*Promise<Envelope<HubMetricsData>>", code):
        problems.append("api.ts 应导出 getHubMetrics(): Promise<Envelope<HubMetricsData>>（基线上还没有）")
    body = flat(_function_body(code, "getHubMetrics"))
    for piece in (ROUTE_CALL, STUB_COMMAND, "okEnvelope(", 'mode==="empty"', "clone(EMPTY_HUB_METRICS)",
                  "clone(HUB_METRICS_DATA)"):
        if flat(piece) not in body:
            problems.append(f"getHubMetrics 的函数体应含逐字片段「{piece}」")
    if not all(_importing(text, "./mock/hub-metrics", ("HUB_METRICS_DATA", "EMPTY_HUB_METRICS"))):
        problems.append("api.ts 应从 ./mock/hub-metrics 引 HUB_METRICS_DATA 与 EMPTY_HUB_METRICS（夹具接进读函数）")
    for keep in ("export function getUsage(", "export function getHubStatus(", "export function getHubLetters("):
        if flat(keep) not in squeezed:
            problems.append(f"api.ts 的既有导出应保留：{keep}")
    fail_if(problems, "前端数据层（S01）")


def _close(left, right):
    if left is None or right is None:
        return left is right
    return abs(left - right) < 1e-6


def test_s02_mock_fixture():
    """S02 / D01（合同步骤 3）：mock/hub-metrics.ts 导出 HUB_METRICS_DATA 与 EMPTY_HUB_METRICS；五个工人行、两个主任务行与
    totals 逐字照合同；各项自洽（回合、秒、花费、回报回合、token 的和与 totals 一致；执行端两项是各主任务之和）；
    空样例的 agents、tasks 是空数组，totals 是合同写死的八个值。"""
    code = strip_ts_comments(read_rel(need_file(MOCK_REL)))
    problems = [f"夹具应导出 export const {name}" for name in ("HUB_METRICS_DATA", "EMPTY_HUB_METRICS")
                if not re.search(r"export\s+const\s+" + name + r"\b", code)]
    data = _const_body(code, "HUB_METRICS_DATA")
    empty = _const_body(code, "EMPTY_HUB_METRICS")
    if not data:
        problems.append("找不到 HUB_METRICS_DATA 的对象字面量")
    if not empty:
        problems.append("找不到 EMPTY_HUB_METRICS 的对象字面量")
    fail_if(problems, "夹具（S02）")
    agents_body = _member_list(data, "agents")
    tasks_body = _member_list(data, "tasks")
    totals_body = _member_object(data, "totals")
    assert agents_body is not None and tasks_body is not None and totals_body, "HUB_METRICS_DATA 应含 agents、tasks 两个数组与 totals 对象"
    assert re.search(r"schema_version\s*:\s*['\"]", data), "HUB_METRICS_DATA 应含 schema_version"
    agents = [_pairs(o) for o in _objects(agents_body)]
    tasks = [_pairs(o) for o in _objects(tasks_body)]
    totals = _pairs(totals_body)
    got_agents = [tuple(a.get(k) for k in AGENT_KEYS) for a in agents]
    assert got_agents == list(FIXTURE_AGENTS), f"夹具的 agents 应逐字照合同：\n{got_agents}"
    got_tasks = [tuple(t.get(k) for k in TASK_KEYS) for t in tasks]
    assert got_tasks == list(FIXTURE_TASKS), f"夹具的 tasks 应逐字照合同：\n{got_tasks}"
    got_totals = tuple(totals.get(k) for k in TOTALS_KEYS)
    assert got_totals == tuple(FIXTURE_TOTALS[k] for k in TOTALS_KEYS), f"夹具的 totals 应逐字照合同：\n{got_totals}"
    for key in ("turns", "cost_turns"):
        assert totals[key] == sum(a[key] for a in agents) == sum(t[key] for t in tasks), f"totals.{key} 应是各行之和"
    for key in ("seconds", "cost_usd", "prompt_tokens", "output_tokens"):
        assert _close(totals[key], _sum([a[key] for a in agents])), f"totals.{key} 应是各工人之和"
    assert _close(totals["cost_usd"], _sum([t["cost_usd"] for t in tasks])), "totals.cost_usd 应是各主任务之和"
    for key in ("exec_attempts", "exec_seconds"):
        assert _close(totals[key], _sum([t[key] for t in tasks])), f"totals.{key} 应是各主任务之和"
    empty_agents = _member_list(empty, "agents")
    empty_tasks = _member_list(empty, "tasks")
    assert empty_agents is not None and _objects(empty_agents) == [], "EMPTY_HUB_METRICS 的 agents 应是空数组"
    assert empty_tasks is not None and _objects(empty_tasks) == [], "EMPTY_HUB_METRICS 的 tasks 应是空数组"
    empty_totals_body = _member_object(empty, "totals")
    assert empty_totals_body, "EMPTY_HUB_METRICS 应含 totals"
    got_empty = _pairs(empty_totals_body)
    assert {k: got_empty.get(k) for k in TOTALS_KEYS} == EMPTY_TOTALS, f"空样例的 totals 应逐字照合同：\n{got_empty}"


def test_s03_logic_functions():
    """S03（合同步骤 4）：logs-hub-metrics-logic.ts 导出 minutesText(seconds: number): string、costText(cost: number | null): string、
    totalCostText(cost: number | null, costTurns: number, turns: number): string、countText(value: number | null): string
    （名字与签名逐字）；不用 Intl、不用 toLocaleString（千分位手写）；不放岗位名（岗位名由 hubLetterName 给）；
    对 api.ts 的值一个不引。四个函数的取值由探针在真实文件上逐个核对。"""
    text = read_rel(need_file(LOGIC_REL))
    code = strip_ts_comments(text)
    problems = []
    for name, signature in LOGIC_SIGNATURES:
        if not _exported(code, name):
            problems.append(f"logs-hub-metrics-logic.ts 应导出 {name}（基线上还没有）")
        elif not re.search(signature, code):
            problems.append(f"{name} 的签名应照合同逐字（参数名与类型、返回 string）")
    for word in ("Intl.", "toLocaleString"):
        if word in code:
            problems.append(f"千分位手写：逻辑文件的代码里不该出现 {word}")
    for name in set(POST_NAMES.values()):
        if name in code:
            problems.append(f"逻辑文件不放岗位名（岗位名由 hubLetterName 给）：代码里不该出现「{name}」")
    for stmt in re.findall(r"import[^;]*?from\s*['\"]../../api['\"]", code, re.S):
        if not stmt.lstrip().startswith("import type"):
            problems.append(f"逻辑文件对 api.ts 只许 import type：{stmt.splitlines()[0][:70]}")
    fail_if(problems, "纯格式函数（S03）")

#: 按岗位表八列表头、按主任务表六列表头（合同逐字；比对形：去空白）
POST_HEADER_MARKS = tuple('header:"' + flat(h) + '"' for h in POST_HEADERS)
TASK_HEADER_MARKS = tuple('header:"' + flat(h) + '"' for h in TASK_HEADERS)


def test_s04_section_component():
    """S04 / D02–D06（合同步骤 5）：logs-HubMetrics.tsx 导出 HubMetricsReader 类型（逐字）与 HubMetricsSection；从 ../readonly1/hub-logic
    引 hubLetterName、从 ./logs-hub-metrics-logic 引四个纯格式函数、从 ../../components 引 Button 与 Table，对 ../../api 只 import type；
    一节的结构是 section.r2-card（aria-labelledby）加 h2.r2-usage__heading「七端各岗位」（id 用 useId）；合计行四段文字、
    「正在读取…」「这个仓库还没有七端的回合」「没能读到七端各岗位：命令（…返回退出码」「未回报」「花费未回报」「个回合回报了花费」
    「重试」都在；两张表的表头逐字、次序如此；[按主任务 N 个] 是 secondary、sm 的 Button，带 aria-expanded、不带 aria-label；
    没有内联 style、不渲染 h1、不用 EmptyState、不写 .tt-empty。四种状态与两张表的取值由探针在真实组件上核对。"""
    text = read_rel(need_file(SECTION_REL))
    code = strip_ts_comments(text)
    squeezed = flat(code)
    problems = []
    if flat("export type HubMetricsReader = () => Promise<Envelope<HubMetricsData>>") not in squeezed:
        problems.append("logs-HubMetrics.tsx 应导出 export type HubMetricsReader = () => Promise<Envelope<HubMetricsData>>（合同逐字）")
    if not _exported(code, "HubMetricsSection"):
        problems.append("logs-HubMetrics.tsx 应导出 HubMetricsSection（基线上还没有）")
    if not all(_importing(text, "../readonly1/hub-logic", ("hubLetterName",))):
        problems.append("应从 ../readonly1/hub-logic 引 hubLetterName（岗位名）")
    if not all(_importing(text, "./logs-hub-metrics-logic", LOGIC_NAMES)):
        problems.append("应从 ./logs-hub-metrics-logic 引四个纯格式函数 " + "、".join(LOGIC_NAMES) + "（不许把逻辑抄一份内联）")
    if not all(any(_importing(text, spec, (name,)) for spec in ("../../components", "../../components/" + name))
               for name in ("Button", "Table")):
        problems.append("应从 ../../components 引 Button 与 Table")
    problems += _api_imports_type_only(code, "../../api")
    for piece, what in (('className="r2-card"', "一节是 section.r2-card"),
                        ("aria-labelledby={", "这一节的 section 带 aria-labelledby，指向标题"),
                        ("useId()", "标题的 id 用 useId()"),
                        ('className="tt-num"', "合计行的数字包在 span.tt-num 里")):
        if piece not in squeezed:
            problems.append(what)
    if not re.search(r'<h2id=\{[^}]*\}className="r2-usage__heading">' + SECTION_TITLE + "</h2>", squeezed) and not [tag for tag in _heading_tags(code, SECTION_TITLE) if "id={" in tag and 'className="r2-usage__heading"' in tag]:
        problems.append("标题应是 <h2 id={…} className=\"r2-usage__heading\">七端各岗位</h2>")
    for piece in ("个回合·", "分钟·", "·执行端", "个attempt"):
        if piece not in jsx_flat(code):
            problems.append("合计行应含逐字片段「" + piece + "」（{turns} 个回合 · {分钟} 分钟 · {花费} · 执行端 {exec_attempts} 个 attempt）")
    for piece in (EMPTY_TEXT, LOADING_TEXT, "没能读到七端各岗位：命令（", "返回退出码", RETRY_TEXT, "按主任务"):
        if flat(piece) not in squeezed:
            problems.append(f"组件应含逐字文案「{piece}」")
    # 「未回报」「花费未回报」「个回合回报了花费」是 costText／countText／totalCostText 的取值：组件里直接写，或经纯格式函数给，都算
    logic_flat = flat(strip_ts_comments(read_rel(LOGIC_REL)))
    for piece in (UNREPORTED, COST_UNREPORTED, PARTIAL_TAIL):
        if flat(piece) not in squeezed and flat(piece) not in logic_flat:
            problems.append(f"组件或纯格式函数里应有逐字文案「{piece}」")
    if not _ordered(squeezed, POST_HEADER_MARKS):
        problems.append("「按岗位」表的表头应含且次序如此：" + "、".join(POST_HEADERS))
    if not _ordered(squeezed, TASK_HEADER_MARKS):
        problems.append("「按主任务」表的表头应含且次序如此：" + "、".join(TASK_HEADERS))
    if "numeric:true" not in squeezed:
        problems.append("数字列应用 numeric: true（合同 v2 逐字点名：「按岗位」表的回合、分钟、花费、读上下文 token、其中缓存读、输出 token、"
                        "交差退回 7 列，「按主任务」表的回合、分钟、花费、执行端 attempt、执行端分钟 5 列；Table 给表头与单元格加 tt-num）")
    tag = _button_tag(code, "按主任务", "aria-expanded={")
    if not tag:
        problems.append("应有文字以「按主任务」开头的 Button")
    else:
        for piece in ('variant="secondary"', 'size="sm"', "aria-expanded={"):
            if piece not in tag:
                problems.append(f"[按主任务 N 个] 的 Button 应带 {piece}")
        if "aria-label" in tag:
            problems.append("[按主任务 N 个] 不带 aria-label（可访问名就是可见文字）")
    retry = _button_tag(code, RETRY_TEXT, "onClick={")
    if not retry or "onClick={" not in retry:
        problems.append("出错块应有可点的 [重试] Button（onClick 再读一次）")
    for piece, what in (("style=", "这一节一个内联 style 都不许有"), ("<h1", "不渲染 h1"), ("EmptyState", "不用 EmptyState"),
                        (".tt-empty", "不写 .tt-empty")):
        if piece in code:
            problems.append(what)
    fail_if(problems, "七端各岗位一节（S04）")


def test_s05_page_wiring():
    """S05 / D02（合同步骤 6–9）：这一节真的接进了产品——UsagePanel 增加必填 prop getHubMetrics（HubMetricsReader），从 ./logs-HubMetrics
    引 HubMetricsSection 并在「按模型」那一节之后渲染 <HubMetricsSection reader={getHubMetrics} />，既有的两节标题与两张卡的标题还在；
    LogsView 把 getHubMetrics 传给 UsagePanel；LogsPage 从 ../api 引 getHubMetrics 并以 getHubMetrics={getHubMetrics} 传给 LogsView；
    readonly2-logs.test.tsx 渲染 LogsView 处补了 getHubMetrics 这个 prop。整页经 ?mock= 的落点由探针背书。"""
    panel = read_rel(need_file(PANEL_REL))
    pcode = strip_ts_comments(panel)
    pflat = flat(pcode)
    problems = []
    if not all(_importing(panel, "./logs-HubMetrics", ("HubMetricsSection",))):
        problems.append("logs-UsagePanel.tsx 应从 ./logs-HubMetrics 引 HubMetricsSection")
    if not re.search(r"getHubMetrics\s*:\s*HubMetricsReader", pcode):
        problems.append("UsagePanel 应有必填 prop getHubMetrics: HubMetricsReader")
    if flat("<HubMetricsSection reader={getHubMetrics} />") not in pflat:
        problems.append("UsagePanel 应渲染 <HubMetricsSection reader={getHubMetrics} />")
    if not (0 <= pflat.find(flat(OLD_HEADINGS[1])) < pflat.find("<HubMetricsSection")):
        problems.append("新的一节应渲染在「按模型」那一节之后")
    for keep in OLD_HEADINGS + ("执行端（Pi）", "规划端"):
        if flat(keep) not in pflat:
            problems.append(f"UsagePanel 既有的标题应保留：{keep}")
    view = read_rel(need_file(VIEW_REL))
    if not re.search(r"<UsagePanel[^>]*getHubMetrics=\{", strip_ts_comments(view)):
        problems.append("LogsView 应把 getHubMetrics 传给 UsagePanel（<UsagePanel … getHubMetrics={…} />）")
    page = read_rel(need_file(PAGE_REL))
    if not all(_importing(page, "../api", ("getHubMetrics",))):
        problems.append("LogsPage 应从 ../api 引 getHubMetrics（视图不在运行时引 api）")
    if flat("getHubMetrics={getHubMetrics}") not in flat(strip_ts_comments(page)):
        problems.append("LogsPage 应把 getHubMetrics 传给 LogsView（getHubMetrics={getHubMetrics}）")
    logs_test = read_rel(need_file(LOGS_TEST_REL))
    if not re.search(r"render\(\s*<LogsView(?:(?!>;)[\s\S])*?getHubMetrics=\{", logs_test):
        problems.append("readonly2-logs.test.tsx 渲染 LogsView 处应补 getHubMetrics 这个 prop")
    fail_if(problems, "页面接线（S05）")

#: 两份新用例至少要含的记号（合同步骤 11、12 各条的关键断言；只核对「含这几项」，不逐字钉整行）
NEW_TEST_PIECES = {
    API_TEST_REL: ("/api/v1/hub/metrics", "HUB_METRICS_DATA", "EMPTY_HUB_METRICS", "loading"),
    SECTION_TEST_REL: (TOGGLE_TEXT, EMPTY_TEXT, LOADING_TEXT, RETRY_TEXT, "没能读到七端各岗位", "返回退出码", UNREPORTED,
                       COST_UNREPORTED, PARTIAL_TAIL, "helper-x"),
}
#: v3 新增（步骤 12、D12）：这一节的用例文件里有一条用 <StrictMode>（或 <React.StrictMode>）包住这一节渲染的用例
STRICT_MODE_TAG = r"<(?:React\.)?StrictMode(?=[\s>])"


def test_s06_new_test_files():
    """S06（合同步骤 11、12）：api-hub-metrics.test.ts（数据层）与 readonly2-hub-metrics.test.tsx（这一节）都在，各带本片的关键断言
    （数据层：路径与两个夹具、loading；这一节：按钮名、三种非数据态的文案、null 与花费的三种写法、名册外的 helper-x、两张表）；
    没有 skip／only／todo／预期失败。"""
    problems = []
    for rel, pieces in NEW_TEST_PIECES.items():
        if not (REPO_ROOT / rel).is_file():
            problems.append(f"{rel} 不存在（基线上还没有，合同 allowed_new_files 里的新用例）")
            continue
        text = read_rel(rel)
        code = strip_ts_comments(text)
        squeezed = flat(code)
        for piece in pieces:
            if flat(piece) not in squeezed:
                problems.append(f"{rel} 应含「{piece}」")
        if rel == SECTION_TEST_REL and not re.search(STRICT_MODE_TAG, code):
            problems.append(f"{rel} 应有一条用 <StrictMode> 包住这一节渲染的用例（合同 v3 步骤 12、D12）")
        for pattern in TEST_FILE_FORBIDDEN:
            if re.search(pattern, code):
                problems.append(f"{rel} 里不许出现 {pattern}")
    fail_if(problems, "新用例（S06）")


def test_s07_t010_button_whitelist():
    """S07 / D07（合同「兼容性」）：t010 探针的 ALLOWED_BUTTONS 原有的名字都在、只多了「按主任务 2 个」这一个（含这几项，不逐字钉整行）；
    白名单核对那一句没有弱化（可用按钮名不在 ALLOWED_BUTTONS 里仍记为问题）；那条过渡断言 test_transitional_app_probe_states_fixture_values_and_write_entries
    不退役、不改名。"""
    t010 = read_rel(need_file(T010_REL))
    m = re.search(r"const ALLOWED_BUTTONS = \[(.*?)\];", t010, re.S)
    assert m, "t010 的探针里应有 const ALLOWED_BUTTONS = [ … ];"
    names = re.findall(r"'([^']*)'", m.group(1))
    problems = []
    for name in T010_BUTTONS_BASE:
        if name not in names:
            problems.append(f"白名单原有的名字应保留：{name}")
    if names.count(T010_BUTTON_NEW) != 1:
        problems.append(f"白名单应加上本片的按钮名「{T010_BUTTON_NEW}」（恰一次）")
    if not re.search(r"^def " + T010_TRANSITIONAL + r"\(", t010, re.M):
        problems.append(f"过渡断言 {T010_TRANSITIONAL} 不退役")
    if "if(!ALLOWED_BUTTONS.includes(n))out.push(" not in flat(t010[m.end():m.end() + 4000]):
        problems.append("白名单核对不应弱化：可用按钮名不在 ALLOWED_BUTTONS 里时仍应记为问题")
    fail_if(problems, "t010 的按钮白名单（S07）")


#: S08 / D12（合同 v3 逐字钉死）：挂载效应 setup 里先复位 true、cleanup 里再置 false（照 PageFrame.tsx:69-74）；
#: 只容忍空白与可有可无的分号，其余逐字
MOUNT_GUARD = (r"useEffect\(\(\)\s*=>\s*\{\s*mountedRef\.current\s*=\s*true\s*;\s*return\s*\(\)\s*=>\s*\{\s*"
               r"mountedRef\.current\s*=\s*false\s*;?\s*\}\s*;?\s*\}\s*,\s*\[\s*\]\s*\)")


def test_s08_mount_guard_writing():
    """S08 / D12（合同 v3「并发、取消与状态变化」逐字钉死）：logs-HubMetrics.tsx 的挂载效应是
    useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, [])——setup 里先把
    mountedRef.current 复位成 true、cleanup 里再置成 false（照 desktop/web/src/shell/PageFrame.tsx:69-74）。
    只在 cleanup 里置 false 的旧写法（useEffect(() => () => { mountedRef.current = false; }, [])）不算：StrictMode 把效应
    跑两遍之后它再也复位不回来，挂载那次读的回包被丢掉。读回后合计行在不在文档里，由探针在真实组件上核对。"""
    code = strip_ts_comments(read_rel(need_file(SECTION_REL)))
    assert re.search(MOUNT_GUARD, code), (
        "挂载效应应逐字是 useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, [])"
        "（setup 里先复位 true、cleanup 里再置 false，照 PageFrame.tsx:69-74；只在 cleanup 里置 false 的写法在 StrictMode 下会丢回包）")

# ---------------------------------------------------------------------------
# Vitest 探针：由夹具写进 desktop/web/gate-probe/（Vitest 的 include 覆盖它），跑完即删。
# 只经 LogsView（切到「用量」页签）与整页 App 两处挂载，期望值由上面的函数从合同夹具算出来填进 __EXPECT__。
# ---------------------------------------------------------------------------


def probe_expectations():
    """探针的期望值：合计行、两张表的行（夹具照合同逐字）、合计行另外三种花费与千分位的情形。"""
    big_totals = dict(FIXTURE_TOTALS, turns=1200, seconds=360000, cost_usd=1234.5, cost_turns=1200, exec_attempts=1234)
    big_agent = ("womovie-c8", 1200, 599.96, 1234.5, 1200, 0, 1820000, 1510000, 41200)
    return {
        "totalRow": total_row(FIXTURE_TOTALS),
        "totals": FIXTURE_TOTALS,
        "agentNames": [agent[0] for agent in FIXTURE_AGENTS],
        "taskNames": [task[0] for task in FIXTURE_TASKS],
        "postHeaders": list(POST_HEADERS),
        "taskHeaders": list(TASK_HEADERS),
        "postRows": [post_row(agent) for agent in FIXTURE_AGENTS],
        "taskRows": [task_row(task) for task in FIXTURE_TASKS],
        "bigRow": total_row(big_totals),
        "bigPostRow": post_row(big_agent),
        "unreportedRow": total_row(dict(FIXTURE_TOTALS, cost_usd=None, cost_turns=0)),
        "partialRow": total_row(dict(FIXTURE_TOTALS, cost_turns=27)),
    }


PROBE_HUB = r'''
// T084 门禁探针（七端各岗位）：由 tests/test_gate_t084_baseline.py 写进 gate-probe/，跑完即删。
import { cleanup, fireEvent, render, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StrictMode } from 'react';
import { LogsView } from '../src/pages/readonly2/logs-LogsView';
import { HubMetricsSection } from '../src/pages/readonly2/logs-HubMetrics';
import { costText, countText, minutesText, totalCostText } from '../src/pages/readonly2/logs-hub-metrics-logic';
import { EMPTY_HUB_METRICS, HUB_METRICS_DATA } from '../src/mock/hub-metrics';

// 期望值由门禁按合同钉死的夹具数字算出来（不是照实现抄的）
const EXPECT = __EXPECT__;
const CMD = ['config', 'hub', 'metrics', '--json'];
const ERROR_PREFIX = '没能读到七端各岗位：命令（config hub metrics --json）返回退出码';

vi.setConfig({ testTimeout: 60000 });
// 排空 jsdom 里待决的 hashchange（宏任务里触发），使用例之间不互相泄漏（照 t010 探针的 drainNav）
async function drainNav() {
  for (let i = 0; i < 2; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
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

const text = (el: Element | null) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
const ok = (data: unknown) => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: CMD, elapsed_ms: 0 });
const bad = (code: number, messages: string[]) => ({ ok: false, exit_code: code, data: null, output: [], messages, command: CMD, elapsed_ms: 0 });
const panel = () => document.querySelector('[role="tabpanel"]') as HTMLElement;
const sections = (root: ParentNode) => Array.from(root.querySelectorAll('section.r2-card')) as HTMLElement[];
const sectionOf = (root: ParentNode, title: string) =>
  sections(root).find((s) => text(s.querySelector('h2')) === title) as HTMLElement | undefined;
const headers = (table: Element) => Array.from(table.querySelectorAll('thead th')).map((th) => text(th));
const tableByHeaders = (root: ParentNode, want: string[]) => Array.from(root.querySelectorAll('table'))
  .find((t) => JSON.stringify(headers(t)) === JSON.stringify(want)) as HTMLTableElement | undefined;
const rowsOf = (table: Element) => Array.from(table.querySelectorAll('tbody tr'));
const cellsOf = (row: Element) => Array.from(row.querySelectorAll('td')).map((td) => text(td));
const buttonsOf = (root: ParentNode) => Array.from(root.querySelectorAll('button')) as HTMLButtonElement[];
const toggleOf = (section: Element) => buttonsOf(section).find((b) => text(b).startsWith('按主任务'));
const sectionNow = () => {
  const s = sectionOf(panel(), '七端各岗位');
  expect(s, '用量页签里应有「七端各岗位」一节（section.r2-card + h2）').toBeTruthy();
  return s as HTMLElement;
};
const numericCells = (row: Element) => Array.from(row.querySelectorAll('td')).slice(1)
  .every((td) => td.classList.contains('tt-num') || td.querySelector('.tt-num') !== null);
const totalLine = (section: Element) => Array.from(section.querySelectorAll('*'))
  .filter((el) => text(el) === EXPECT.totalRow)
  .sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length)[0] as HTMLElement | undefined;
function expectOldTablesIntact(p: HTMLElement) {
  for (const title of ['按 attempt · 执行端', '按模型']) {
    const s = sectionOf(p, title);
    expect(s, '旧的一节「' + title + '」应还在').toBeTruthy();
    expect(s!.querySelector('table'), '「' + title + '」的表应照常显示').toBeTruthy();
  }
  expect(text(p)).toContain('执行端（Pi）');
  expect(text(p)).toContain('规划端');
}

// 用量页签自己的数据（logs usage）：一行 attempt、一行模型，规划端非 null
const USAGE = {
  executor: {
    attempts: [
      { task: 't-one', attempt: 'attempt-001', requested_model: 'm/one', status: 'known', usage: { input: 1234567, output: 7, cacheRead: 1000, cacheWrite: 0, totalTokens: 1235574 } },
    ],
    counts: { known: 1, partial: 0, unknown: 0 },
    skipped_links: 0,
    totals: { input: 1234567, output: 7, cacheRead: 1000, cacheWrite: 0, totalTokens: 1235574 },
    by_model: [
      { requested_model: 'm/one', known: 1, partial: 0, unknown: 0, usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 250000 } },
    ],
  },
  planner: {},
};
async function openUsageTab() {
  const tab = Array.from(document.querySelectorAll('[role="tab"]')).find((t) => text(t) === '用量') as HTMLElement;
  expect(tab, '日志与用量页应有「用量」页签').toBeTruthy();
  fireEvent.click(tab);
  await settle();
}
async function mountLogs(reader: () => Promise<unknown>) {
  const spy = vi.fn(reader);
  render(<LogsView data={USAGE as never} searchLogs={vi.fn() as never} getHubMetrics={spy as never} />);
  await settle();
  await openUsageTab();
  return { spy };
}

describe('T084 门禁探针：格式函数', () => {
  it('minutesText：秒除以 60、四舍五入到一位小数、整数部分千分位', () => {
    expect(minutesText(8619.8)).toBe('143.7');
    expect(minutesText(1263.4)).toBe('21.1');
    expect(minutesText(980)).toBe('16.3');
    expect(minutesText(45.5)).toBe('0.8');
    expect(minutesText(3121)).toBe('52.0');
    expect(minutesText(360000)).toBe('6,000.0');
    expect(minutesText(0)).toBe('0.0');
  });
  it('costText：两位小数加 $、过千带千分位；null 写「未回报」', () => {
    expect(costText(null)).toBe('未回报');
    expect(costText(0.84)).toBe('$0.84');
    expect(costText(10.23)).toBe('$10.23');
    expect(costText(1234.5)).toBe('$1,234.50');
    expect(costText(0)).toBe('$0.00');
  });
  it('totalCostText：全回报只写 $X.XX；部分回报紧接「（N 个回合回报了花费）」；null 写「花费未回报」', () => {
    expect(totalCostText(10.23, 10, 28)).toBe('$10.23（10 个回合回报了花费）');
    expect(totalCostText(0.84, 6, 6)).toBe('$0.84');
    expect(totalCostText(2, 7, 6)).toBe('$2.00');
    expect(totalCostText(null, 0, 28)).toBe('花费未回报');
  });
  it('countText：整数千分位；null 写「未回报」，0 写 0', () => {
    expect(countText(null)).toBe('未回报');
    expect(countText(0)).toBe('0');
    expect(countText(28)).toBe('28');
    expect(countText(1820000)).toBe('1,820,000');
  });
});

describe('T084 门禁探针：七端各岗位一节', () => {
  it('夹具自检：合同钉死的五个工人、两个主任务与合计', () => {
    expect(HUB_METRICS_DATA.agents.map((a) => a.agent)).toEqual(EXPECT.agentNames);
    expect(HUB_METRICS_DATA.tasks.map((t) => t.task)).toEqual(EXPECT.taskNames);
    expect(HUB_METRICS_DATA.totals).toEqual(EXPECT.totals);
  });

  it('结构：接在「按模型」之后，section.r2-card 的 aria-labelledby 指向 h2.r2-usage__heading「七端各岗位」；这一节没有内联 style、没有 .tt-empty', async () => {
    await mountLogs(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const p = panel();
    const order = sections(p).map((s) => text(s.querySelector('h2')));
    expect(order.indexOf('按模型'), '「按模型」那一节还在').toBeGreaterThanOrEqual(0);
    expect(order.indexOf('七端各岗位'), '「七端各岗位」接在「按模型」之后').toBeGreaterThan(order.indexOf('按模型'));
    const s = sectionNow();
    const h2 = s.querySelector('h2') as HTMLElement;
    expect(text(h2)).toBe('七端各岗位');
    expect(h2.classList.contains('r2-usage__heading')).toBe(true);
    const labelledBy = s.getAttribute('aria-labelledby');
    expect(labelledBy, 'section 的 aria-labelledby 指向标题').toBeTruthy();
    expect(document.getElementById(labelledBy as string)).toBe(h2);
    expect(s.querySelectorAll('[style]').length, '这一节不许有内联 style').toBe(0);
    expect(s.querySelectorAll('.tt-empty').length, '这一节不许渲染 .tt-empty').toBe(0);
  });

  it('StrictMode（开发模式把效应跑两遍）：读回后合计行与「按岗位」表在文档里，不停在「正在读取…」；读取次数不钉死', async () => {
    const spy = vi.fn(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    render(
      <StrictMode>
        <HubMetricsSection reader={spy as never} />
      </StrictMode>,
    );
    await settle();
    expect(spy.mock.calls.length, '读取函数被调用过').toBeGreaterThanOrEqual(1);
    const s = sectionOf(document.body, '七端各岗位');
    expect(s, '应有「七端各岗位」一节（section.r2-card + h2）').toBeTruthy();
    expect(text(s!), '读回后不停在「正在读取…」').not.toContain('正在读取…');
    expect(text(s!)).toContain(EXPECT.totalRow);
    expect(tableByHeaders(s!, EXPECT.postHeaders), '读回后「按岗位」表在文档里').toBeTruthy();
    expect(toggleOf(s!)?.getAttribute('aria-expanded'), '按主任务默认收起').toBe('false');
  });

  it('合计行：回合 · 分钟 · 花费（部分回报带尾巴）· 执行端 attempt，数字包在 span.tt-num 里', async () => {
    await mountLogs(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const line = totalLine(sectionNow());
    expect(line, '应有一行文字恰是合同逐字的合计行').toBeTruthy();
    const nums = Array.from(line!.querySelectorAll('span.tt-num')).map((el) => text(el));
    // 包的是数字；单位（个回合、分钟）跟着进了同一个 span 也认
    const wrapped = (prefix: string) => nums.some((n) => n === prefix || n.startsWith(prefix + ' '));
    expect(nums.length, '回合、分钟、花费、attempt 四个数都包在 span.tt-num 里').toBeGreaterThanOrEqual(4);
    expect(wrapped('28'), '回合数包在 span.tt-num 里').toBe(true);
    expect(nums.some((n) => n.startsWith('143.7')), '分钟包在 span.tt-num 里').toBe(true);
    expect(nums.some((n) => n.includes('$10.23')), '花费包在 span.tt-num 里').toBe(true);
    expect(wrapped('2'), '执行端 attempt 数包在 span.tt-num 里').toBe(true);
    for (const n of nums) expect(EXPECT.totalRow.includes(n), 'tt-num 里只有合计行的数字').toBe(true);
  });

  it('按岗位表：八列表头逐字、五行照夹具次序（岗位中文名、helper-x 原样、null 写「未回报」、0 写 0）；数字列是 tt-num', async () => {
    await mountLogs(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const table = tableByHeaders(sectionNow(), EXPECT.postHeaders);
    expect(table, '应有表头为 岗位/回合/分钟/花费/读上下文 token/其中缓存读/输出 token/交差退回 的表').toBeTruthy();
    expect(rowsOf(table!).map(cellsOf)).toEqual(EXPECT.postRows);
    for (const row of rowsOf(table!)) expect(numericCells(row), '数字列的单元格带 tt-num').toBe(true);
  });

  it('按主任务：默认收起、按钮文字「按主任务 2 个」不带 aria-label；展开出六列表，再点收起；文字不变', async () => {
    await mountLogs(() => Promise.resolve(ok(HUB_METRICS_DATA)));
    const btn = toggleOf(sectionNow());
    expect(btn, '应有文字以「按主任务」开头的按钮').toBeTruthy();
    expect(text(btn)).toBe('按主任务 2 个');
    expect(btn!.getAttribute('aria-label')).toBeNull();
    expect(btn!.getAttribute('aria-expanded'), '默认收起').toBe('false');
    expect(tableByHeaders(sectionNow(), EXPECT.taskHeaders), '收起时表不在文档里').toBeUndefined();
    fireEvent.click(btn!);
    await settle();
    const table = tableByHeaders(sectionNow(), EXPECT.taskHeaders);
    expect(table, '展开后出表').toBeTruthy();
    expect(rowsOf(table!).map(cellsOf)).toEqual(EXPECT.taskRows);
    expect(text(btn)).toBe('按主任务 2 个');
    expect(btn!.getAttribute('aria-expanded')).toBe('true');
    for (const row of rowsOf(table!)) expect(numericCells(row)).toBe(true);
    fireEvent.click(btn!);
    await settle();
    expect(tableByHeaders(sectionNow(), EXPECT.taskHeaders), '再点收起').toBeUndefined();
    expect(btn!.getAttribute('aria-expanded')).toBe('false');
  });

  it('读取中：写「正在读取…」，没有 .tt-empty、没有表；上面的执行端卡与两张旧表照常', async () => {
    const { spy } = await mountLogs(() => new Promise(() => undefined));
    expect(spy).toHaveBeenCalledTimes(1);
    const s = sectionNow();
    expect(text(s)).toContain('正在读取…');
    expect(Array.from(s.querySelectorAll('p.r2-dim')).some((p) => text(p).includes('正在读取…')), '读取中是 p.r2-dim').toBe(true);
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
    expectOldTablesIntact(panel());
  });

  it('出错：命令、退出码与原文（pre，多条换行连）、[重试]；这一节出错不影响上面；点 [重试] 再读一次并换成数据', async () => {
    const answers: unknown[] = [bad(3, ['Permission denied', '第二行']), ok(HUB_METRICS_DATA)];
    let call = 0;
    const { spy } = await mountLogs(() => Promise.resolve(answers[call++]));
    const s = sectionNow();
    expect(text(s)).toMatch(new RegExp(ERROR_PREFIX + '\\s*3。'));
    const pre = s.querySelector('pre');
    expect(pre, 'messages 原文放在 pre 里').toBeTruthy();
    expect((pre!.textContent ?? '').replace(/\s+$/, '')).toBe('Permission denied\n第二行');
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
    const retry = buttonsOf(s).find((b) => text(b) === '重试');
    expect(retry, '出错块应有 [重试]').toBeTruthy();
    expectOldTablesIntact(panel());
    fireEvent.click(retry!);
    await settle();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(text(sectionNow())).not.toContain('没能读到七端各岗位');
    expect(text(sectionNow())).toContain(EXPECT.totalRow);
  });

  it('读取函数 reject：按退出码 2、空原文处理，仍有 [重试]', async () => {
    await mountLogs(() => Promise.reject(new Error('boom')));
    const s = sectionNow();
    expect(text(s)).toMatch(new RegExp(ERROR_PREFIX + '\\s*2。'));
    expect(text(s)).not.toContain('boom');
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
    expect(buttonsOf(s).some((b) => text(b) === '重试')).toBe(true);
  });

  it('空态：没有回合（空样例，或有工人但合计回合为 0）写「这个仓库还没有七端的回合」的 p.r2-dim，没有 .tt-empty', async () => {
    await mountLogs(() => Promise.resolve(ok(EMPTY_HUB_METRICS)));
    let s = sectionNow();
    expect(Array.from(s.querySelectorAll('p.r2-dim')).some((p) => text(p).includes('这个仓库还没有七端的回合')),
      '空样例：p.r2-dim 写「这个仓库还没有七端的回合」').toBe(true);
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
    expect(s.querySelectorAll('table').length, '空样例：不渲染表').toBe(0);
    expect(toggleOf(s), '空样例：不渲染「按主任务 N 个」按钮').toBeUndefined();
    cleanup();
    const zero = { ...HUB_METRICS_DATA, totals: { ...HUB_METRICS_DATA.totals, turns: 0 } };
    await mountLogs(() => Promise.resolve(ok(zero)));
    s = sectionNow();
    expect(Array.from(s.querySelectorAll('p.r2-dim')).some((p) => text(p).includes('这个仓库还没有七端的回合')),
      '合计回合为 0 也是空态').toBe(true);
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
    expect(s.querySelectorAll('table').length, '合计回合为 0：不渲染表').toBe(0);
    expect(toggleOf(s), '合计回合为 0：不渲染「按主任务 N 个」按钮').toBeUndefined();
  });

  it('合计行另外两种花费与千分位：全回报只写 $X.XX；未回报写「花费未回报」；过千的分钟与花费带千分位', async () => {
    const big = {
      ...HUB_METRICS_DATA,
      agents: [{ ...HUB_METRICS_DATA.agents[0], turns: 1200, seconds: 599.96, cost_usd: 1234.5, cost_turns: 1200 }],
      totals: { turns: 1200, seconds: 360000, cost_usd: 1234.5, cost_turns: 1200, prompt_tokens: 4282000,
        output_tokens: 105100, exec_attempts: 1234, exec_seconds: 3121 },
    };
    await mountLogs(() => Promise.resolve(ok(big)));
    expect(text(sectionNow())).toContain(EXPECT.bigRow);
    const table = tableByHeaders(sectionNow(), EXPECT.postHeaders);
    expect(table, '按岗位表仍在').toBeTruthy();
    expect(cellsOf(rowsOf(table!)[0])).toEqual(EXPECT.bigPostRow);
    cleanup();
    const none = { ...HUB_METRICS_DATA, totals: { ...HUB_METRICS_DATA.totals, cost_usd: null, cost_turns: 0 } };
    await mountLogs(() => Promise.resolve(ok(none)));
    expect(text(sectionNow())).toContain(EXPECT.unreportedRow);
    expect(text(sectionNow())).not.toContain('花费未回报（');
    cleanup();
    const partial = { ...HUB_METRICS_DATA, totals: { ...HUB_METRICS_DATA.totals, cost_turns: 27 } };
    await mountLogs(() => Promise.resolve(ok(partial)));
    expect(text(sectionNow())).toContain(EXPECT.partialRow);
  });
});

describe('T084 门禁探针：整页经 ?mock=', () => {
  async function openUsage(mock: string) {
    window.location.hash = '#/logs?mock=' + mock;
    const mod: any = await import('../src/App');
    const App = mod.default ?? mod.App;
    render(<App />);
    await settle();
    await openUsageTab();
  }
  it('data 与 offline：用量页签里有「七端各岗位」一节与合计行，按钮「按主任务 2 个」可用、不带 aria-label', async () => {
    for (const mock of ['data', 'offline']) {
      await openUsage(mock);
      const s = sectionNow();
      expect(text(s), mock).toContain(EXPECT.totalRow);
      const btn = toggleOf(s);
      expect(btn, mock).toBeTruthy();
      expect(btn!.disabled, mock).toBe(false);
      expect(text(btn)).toBe('按主任务 2 个');
      expect(btn!.getAttribute('aria-label')).toBeNull();
      expect(s.querySelectorAll('[style]').length, mock).toBe(0);
      expect(s.querySelectorAll('.tt-empty').length, mock).toBe(0);
      cleanup();
      await drainNav();
    }
  }, 60000);
  it('empty：这一节写「这个仓库还没有七端的回合」，没有 .tt-empty', async () => {
    await openUsage('empty');
    const s = sectionNow();
    expect(text(s)).toContain('这个仓库还没有七端的回合');
    expect(s.querySelectorAll('.tt-empty').length).toBe(0);
  }, 60000);
});
'''

PROBES = {"hubmetrics": "PROBE_HUB"}

# ---------------------------------------------------------------------------
# 会话级夹具 pipeline：npm 依赖、npm test（V01）、Vitest 探针
# G01 的超时是 600s：夹具总预算压在 580s 以内（照 T074、T078、T082 门禁）
# ---------------------------------------------------------------------------

PIPELINE_BUDGET = 580
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 180}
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


def probe_source(key):
    """探针源码：把期望值（按合同夹具算出来）填进 __EXPECT__。"""
    return globals()[PROBES[key]].replace("__EXPECT__", json.dumps(probe_expectations(), ensure_ascii=False, indent=2))


def t084_marker_present():
    """新组件文件在、UsagePanel 也接上了 getHubMetrics，才算候选带着本片的东西。"""
    section_path = REPO_ROOT / SECTION_REL
    panel_path = REPO_ROOT / PANEL_REL
    marks = {"logs-HubMetrics.tsx": section_path.is_file(),
             "logs-UsagePanel.tsx 接上 getHubMetrics": panel_path.is_file() and "getHubMetrics" in panel_path.read_text(encoding="utf-8")}
    return all(marks.values()), marks


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t084_marker_present()
    if not present:
        pipe.reason = ("候选里还没有 T084 的东西（" + "、".join(name for name, ok in marks.items() if not ok)
                       + "），没有东西可测，未调用 npm；候选把 HubMetricsSection 接进 UsagePanel 之后，流水线才会运行 npm ci、Vitest 与探针")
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
            # npm test 没全绿时探针照跑：探针把四种状态与两张表逐条摆出来，报告里好定位是哪一条不成立
            if run_step("npm test", [npm, "test"], WEB) is None:
                pipe.stopped_reason = pipe.stopped_reason or "npm test 未运行"
            for key, source_name in PROBES.items():
                name = f"probe-{uuid.uuid4().hex[:12]}-t084-{key}.test.tsx"
                probe_dir.mkdir(exist_ok=True)
                path = probe_dir / name
                written.append(path)
                path.write_text(probe_source(key), encoding="utf-8", newline="\n")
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
    want = len(re.findall(r"^\s*it\(", probe_source(key), re.M))
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与探针
# ---------------------------------------------------------------------------

def test_q1_npm_test_green(pipeline):
    """Q1 / V01（D01–D06 的证据）：npm 依赖（已在就不重装）、npm test 全绿（含执行端补过 prop 的 readonly2-logs 与两份新用例、全部既有用例）
    都退出 0；没有失败、跳过、待办；package.json 与 package-lock.json 一个字节没动；gate-probe/ 没有留下。"""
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


def test_d01_section_probe(pipeline):
    """D01–D06：探针——四个格式函数的取值；这一节的结构（接在「按模型」之后、section.r2-card + h2.r2-usage__heading、没有内联 style 与
    .tt-empty）；合计行（数字包在 span.tt-num 里）；按岗位表八列与五行；按主任务默认收起、按钮「按主任务 2 个」、展开出六列表、再点收起；
    读取中、出错（命令、退出码、原文、[重试]）与空态，这一节出错时旧的两节照常；reject 按退出码 2；合计行另外两种花费与千分位；
    StrictMode 下读回后合计行在文档里（v3 / D12）；
    整页经 ?mock= 的 data、offline、empty。基线上这一节不存在，这些条都红。"""
    assert_probe_ok(pipeline, "hubmetrics")
