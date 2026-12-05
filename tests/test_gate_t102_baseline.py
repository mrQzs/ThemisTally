"""T102 战前门禁（前端）：七端主任务的材料页签（路线图 C7 片 B）——抽屉里的六段切换、材料面板、纯函数、样式与用例文件
（合同 t102-desktop-hub-materials-ui.v1，基线 6c6ac882）。这里钉的记号在合同的 Behavior contract、Steps、兼容性一节里逐字找得到。

断言范围（DoD 对照）：

- S01 / D03、D04、D05：hub-reports-logic.ts 导出 HUB_REPORTS_LIMIT（204800）与十个纯函数；段名、九个阶段后缀的次序、截断行与历史行、
  变异状态中文对照逐字；阶段中文名与工人名从 ./hub-logic 引；对 ../../api 只 import type；不碰 DOM 与计时器。
- S02 / D03、D04、D05：hub-ReportsPanel.tsx 的签名逐字；运行时从 ../../api 只引 getHubReports，读一次 load(task)（不带 stage）；
  三态文案与 [重试]；报告 <pre className="hub-reports__report">{report.text}</pre> 逐字（纯文本）；截断行、历史行、文件与证据；
  基准测试表四列与变异表三列逐字有序、两张表的 aria-label、计数行；阶段块标题形如「{阶段} · {工人}」；不读 state；不加第二层页签。
- S03 / D01、D02、D07：hub-TurnsPanel.tsx 的六段 options 逐字有序、aria-label 逐字「信件、回合与材料」、默认 [信件] 与 'oracles'、
  受控 value；三个不带 class 的 <div hidden={…}>（同一个 view）；材料面板 <HubReportsPanel task={task} section={section} /> 逐字，
  在材料区的包裹层里、第一次选中才挂载；两个声明逐字不变；从 ../../api 运行时仍只引 getHubTurns。
- S04 / D04、D07、D09：hub-reports.css 由材料面板引入（材料面板由 hub-TurnsPanel.tsx 引入、它由视图引入）；十二个类名都有规则并接进面板；
  .hub-reports__report 保留换行（pre-wrap）；换行规则只有 .hub-turns-switch .tt-seg { flex-wrap: wrap; } 一条；没有 [hidden] 选择器、
  选择器不落 div；样式只用设计令牌。
- S05 / D02–D05：执行端的两份用例文件在位、不用 skip / only / todo，带着合同点名的记号（真实模式的请求逐字、夹具与桩分支、空态文案）。
- S06 / D06：兼容性清单的三处旧断言照实改——hub-turns-panel.test.tsx 两行、page-hub-status.test.tsx 一行、t090 门禁的四行代码；
  个数仍钉死「正好 6」；旧名字只从被改的那几行里消失；两份用例只改不删（条数不少于基线）。
- S07 / D09：三个新文件（连注释）不踩 t009 的网络词与注入词、t023 S11 的入口禁字；新 TS 文件不内联 style、不渲染 role="status"。

行为面（缺省不读、第一次切到材料段只读一次、段间切换与切回切来不重读、换任务复位、只认最后一次请求、卸载后不写状态、
报告按纯文本落进 DOM、真窗口下不出横向滚动条）由执行端的包内用例（V01）、站主冒烟（review）与战后白盒测试背书：
这一回合 desktop/web 下没有 node_modules，装不了依赖，本文件不起 Vitest、不用 ``pipeline`` 夹具。

基线上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误。模块级只导入标准库，
仓库文件的读取都在用例函数里；本文件不起任何子进程。
"""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

WEB_REL = "desktop/web"
SRC_REL = f"{WEB_REL}/src"
RO_REL = f"{SRC_REL}/pages/readonly1"
TURNS_REL = f"{RO_REL}/hub-TurnsPanel.tsx"
LOGIC_REL = f"{RO_REL}/hub-reports-logic.ts"
PANEL_REL = f"{RO_REL}/hub-ReportsPanel.tsx"
CSS_REL = f"{RO_REL}/hub-reports.css"
VIEW_REL = f"{RO_REL}/hub-StatusView.tsx"
LOGIC_TEST_REL = f"{WEB_REL}/tests/hub-reports-logic.test.ts"
PANEL_TEST_REL = f"{WEB_REL}/tests/hub-reports-panel.test.tsx"
TURNS_TEST_REL = f"{WEB_REL}/tests/hub-turns-panel.test.tsx"
PAGE_TEST_REL = f"{WEB_REL}/tests/page-hub-status.test.tsx"
T090_REL = "tests/test_gate_t090_baseline.py"
NEW_TS_SOURCES = (LOGIC_REL, PANEL_REL)
NEW_SOURCES = NEW_TS_SOURCES + (CSS_REL,)
NEW_TESTS = (LOGIC_TEST_REL, PANEL_TEST_REL)

# ---- S01：纯函数 ----
LOGIC_LIMIT_WANT = "export const HUB_REPORTS_LIMIT = 204800;"
LOGIC_FUNCTIONS = (
    "hubReportsSectionTitle", "hubReportsStageSuffixes", "hubReportsOracleLabel", "hubReportsShortCommit", "hubReportsMoment",
    "hubReportsCount", "hubReportsMutationStatus", "hubReportsTruncatedNote", "hubReportsHistoryNote", "hubReportsCoordinatorTitle",
)
SECTION_TITLES = (("oracles", "基准测试"), ("gates", "门禁"), ("audits", "审核"), ("rest", "其余"))
#: 九个阶段后缀（合同「材料面板」一节）；每个材料段里阶段块的先后次序
GATE_SUFFIXES = ("3-gate-pre", "6-gate-post")
AUDIT_SUFFIXES = ("4-audit-pre", "7-audit-post")
REST_SUFFIXES = ("1-plan", "2-contract", "5-exec", "3j-jev", "6j-jev")
MUTATION_STATUS = (("caught", "抓住"), ("missed", "漏掉"), ("skipped", "跳过"), ("error", "出错"))
#: 报告过长，原文 {bytes} 字节，只显示了前 204800 字节（204800 写成 HUB_REPORTS_LIMIT 也认）；历史报告 {count} 份
TRUNCATED_RE = re.compile(r"报告过长，原文\$\{\w+\}字节，只显示了前(?:204800|\$\{HUB_REPORTS_LIMIT\})字节")
HISTORY_RE = re.compile(r"历史报告\$\{\w+\}份")
#: oracle 的 ref 形状 refs/themis/oracle/<族>/v<N>：字符串写法与正则字面量里把斜杠转义的写法都认
ORACLE_MARK_RE = re.compile(r"refs(/|\\/)themis(/|\\/)oracle(/|\\/)")
#: 同一对（英文值, 中文）在 40 个字符内先后出现：case "caught": return "抓住" 与 { caught: '抓住' } 两种写法都认
def _pair(en, zh):
    return re.compile(r"(?<![\w$])" + re.escape(en) + r"(?![\w$])[^;{}]{0,40}" + re.escape(zh))

# ---- S02：材料面板 ----
PANEL_DECL_WANT = ("export function HubReportsPanel({ task, section, load = getHubReports }: "
                   "{ task: string; section: HubReportsSection; load?: HubReportsReader })")
READER_TYPE_WANT = "HubReportsReader = (task: string) => Promise<Envelope<HubReportsData>>"
READ_CALL_RE = re.compile(r"(?<![\w$])load\(task\)(?![\w$,])")
REPORT_PRE_WANT = '<pre className="hub-reports__report">{report.text}</pre>'
PANEL_TEXTS = ("正在读取…", "没能读到材料", "重试", "这个主任务还没有基准测试", "这个阶段没有材料", "这个阶段没有报告", "没有变异记录",
               "文件", "证据")
MSG_JOIN_RE = re.compile(r"\.messages\.join\(\s*['\"]\\n['\"]\s*\)")
ORACLE_HEADERS = ("版本", "提交", "时刻", "门禁文件")
MUTATION_HEADERS = ("编号", "名字", "结果")
ORACLE_LABEL_RE = re.compile(r"`\$\{\w+\} 的基准测试`")
MUTATION_LABEL_RE = re.compile(r"`\$\{\w+\} 的变异记录`")
#: 标题行「{阶段中文名} · {工人中文名}」（去空白、单引号当双引号之后；JSX 的 {a} · {b} 与模板串 `${a} · ${b}` 两种写法都认）
STAGE_TITLE_RE = re.compile(r"\}·\$?\{hubLetterName\(")
#: 计数行「抓住 {v} · 漏掉 {v} · 跳过 {v} · 出错 {v}」：四个值都经 hubReportsCount；每个值外面可以再包一层元素（比对形里去掉括号与引号）
_COUNT_VALUE = r"(?:<[a-z][^<>]*>)?\$?hubReportsCount\([^()]*\)(?:</[a-z]+>)?"
COUNT_LINE_RE = re.compile("抓住" + _COUNT_VALUE + r"·漏掉" + _COUNT_VALUE + r"·跳过" + _COUNT_VALUE + r"·出错" + _COUNT_VALUE)
STATE_READ_RE = re.compile(r"\.\s*state\b(?!\s*[=:])")
SECOND_LEVEL_TABS = ("SegmentedControl", "Tabs", "SafeMarkdown", "TextViewer")
HEADER_RE = re.compile(r"header:\s*['\"]([^'\"]+)['\"]")
PANEL_BANNED = ("style={{", 'role="status"', "style='", 'style="')

# ---- S03：六段切换 ----
TURN_DECLS_WANT = (
    "export function HubTurnsPanel({ task, load = getHubTurns }: { task: string; load?: HubTurnsReader })",
    "export function HubTurnsSwitch({ task, load, children }: { task: string; load?: HubTurnsReader; children: ReactNode })",
)
SWITCH_OPTIONS = (("letters", "信件"), ("turns", "回合"), ("oracles", "基准测试"), ("gates", "门禁"), ("audits", "审核"), ("rest", "其余"))
SWITCH_LABEL_RE = re.compile(r"aria-label=[\"']信件、回合与材料[\"']")
HIDDEN_RE = re.compile(r"hidden=\{(\w+)\s*!==\s*['\"](letters|turns|materials)['\"]\}")
DEFAULT_VIEW_RE = re.compile(r"useState(?:<[^>]*>)?\(\s*['\"]letters['\"]\s*\)")
DEFAULT_SECTION_RE = re.compile(r"useState(?:<[^>]*>)?\(\s*['\"]oracles['\"]\s*\)")
#: 控件的 value：view === 'materials' 时给 section，否则给 view
CONTROLLED_VALUE_RE = re.compile(r"view\s*===\s*['\"]materials['\"]\s*\?\s*section\s*:\s*view")
PANEL_USE_WANT = "<HubReportsPanel task={task} section={section} />"
TURNS_USE_WANT = "<HubTurnsPanel task={task} load={load} />"
MATERIAL_HIDDEN_WANT = "hidden={view !== 'materials'}"
#: 材料区的包裹层里：「第一次选中才挂载」的标记 && <HubReportsPanel … />（外面可以多一层括号）。锚点不钉缩进：inner 以换行与
#: 缩进开头也算（材料区的内容另起一行是常规写法），前面也可以有剥掉注释后剩下的空 {}（JSX 注释 {/* … */} 留下的）；
#: 第一个非空白的表达式必须是 标记 && <HubReportsPanel
LAZY_MOUNT_RE = re.compile(r"^\s*(?:\{\s*\}\s*)*\{\s*\w+\s*&&\s*\(?\s*<HubReportsPanel\b")
OPEN_DIV_RE = re.compile(r"<div\b[^<>]*>")
TURN_READER = "getHubTurns"
REPORT_READER = "getHubReports"

# ---- S04：样式 ----
CSS_CLASSES = ("hub-reports", "hub-reports__hint", "hub-reports__error", "hub-reports__error-title", "hub-reports__error-msg",
               "hub-reports__section", "hub-reports__stage", "hub-reports__stage-title", "hub-reports__report", "hub-reports__note",
               "hub-reports__files", "hub-reports__mutations")
WRAP_SELECTOR = ".hub-turns-switch .tt-seg"
WRAP_BODY_WANT = "flex-wrap:wrap;"
CSS_RULE_RE = re.compile(r"([^{}]+)\{([^{}]*)\}")
DIV_SELECTOR_RE = re.compile(r"(?<![\w-])div(?![\w-])")

# ---- S05：执行端的用例 ----
SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")
IT_RE = re.compile(r"\bit\(")
LOGIC_TEST_MARKS = ("hubReportsOracleLabel", "hubReportsShortCommit", "hubReportsMoment", "hubReportsCount", "hubReportsMutationStatus",
                    "hubReportsTruncatedNote", "hubReportsHistoryNote", "hubReportsCoordinatorTitle", "refs/themis/oracle/",
                    "抓住", "漏掉", "跳过", "出错", "报告过长，原文", "历史报告", "协调")
PANEL_TEST_MARKS = ("/api/v1/hub/reports", "setLiveClientForTests(", "HUB_REPORTS_DATA", "EMPTY_HUB_REPORTS", "T094", "基准测试",
                    "这个主任务还没有基准测试", "这个阶段没有材料", "这个阶段没有报告", "没有变异记录", "报告过长，原文", "历史报告")
#: 真实模式断言的请求逐字 ['/api/v1/hub/reports', { task: 'T094', stage: undefined }, 30]（比对形：去空白、单引号当双引号）
REQUEST_WANT = '["/api/v1/hub/reports",{task:"T094",stage:undefined},30]'
MOCK_MODES = ("error", "empty", "loading")

# ---- S06：兼容性 ----
NEW_LABEL = "信件、回合与材料"
OLD_LABEL = "信件与回合"
#: expect(group.querySelectorAll('[role="radio"]')).toHaveLength(N)：N 写在第一个捕获组里
RADIO_COUNT_RE = re.compile(r"querySelectorAll\(\s*['\"]\[role=[\"']radio[\"']\]\s*['\"]\s*\)\s*\)\s*\.toHaveLength\(\s*(\d+)\s*\)")
TURNS_TEST_IT_BASE = 11
PAGE_TEST_IT_BASE = 29
T090_LABEL_VAR = "SWITCH_LABEL_RE"
T090_HIDDEN_VAR = "HIDDEN_RE"
T090_KINDS_TOKEN = "sorted(kind for _, kind in hidden)"
T090_WRAPPERS_TOKEN = "len(wrappers) !="

# ---- S07：禁用的写法（t009 的四个网络词与注入词、t023 S11 的入口禁字） ----
NET_WORDS = ("fetch", "XMLHttpRequest", "EventSource", "WebSocket")
SINK_WORDS = ("dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML", "eval(", "new Function", "document.write",
              "srcDoc", "createContextualFragment", "DOMParser")
ENTRY_FRAGMENTS = ("删除方案", "删除 profile", "删除运行时", "回滚配置", "已删除", "已回滚", "先改这些绑定或方案",
                   "先改或删这些 profile", "config unset active_preset")

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------
_TS_COMMENT = re.compile(r"(?<![:'\"])//[^\n]*|/\*.*?\*/", re.S)
_IMPORT_RE = re.compile(r"import\s+(type\s+)?([^;]*?)\s*from\s*['\"]([^'\"]+)['\"]", re.S)
_BRACES_RE = re.compile(r"\{([^}]*)\}")
OBJECT_RE = re.compile(r"\{[^{}]*\}", re.S)
HEX_RE = re.compile(r"#[0-9a-fA-F]{3,8}\b")
COLOR_FN_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\s*\(")
PX_RE = re.compile(r"/\*.*?\*/|(?<![\w.-])(\d*\.?\d+)px", re.S)
COLOR_DECL_RE = re.compile(r"(?m)^\s*(?:color|background|background-color|border-color|fill|stroke)\s*:\s*([^;]*);")
CSS_KEYWORD_RE = re.compile(r"(?:transparent|none|inherit|currentcolor|initial|unset|revert|revert-layer)", re.I)


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在，返回相对路径。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T102 的新文件）"
    return rel


def _squash(text):
    return re.sub(r"\s+", "", text)


def _one_quote(text):
    return text.replace("'", '"')


def _flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return _squash(_one_quote(text))


def _decl_shape(text):
    """声明的比对形：_flat 之后再去掉 `}`、`)` 前面的尾逗号与尾分号。"""
    return _flat(re.sub(r"[,;]\s*(?=[}\)])", "", text))


def _plain(flat):
    """JSX 文字的比对形：_flat 之后再去掉括号、花括号与引号（{'抓住 '} 与 抓住 两种写法归一）。"""
    return re.sub(r"[{}'\"]", "", flat)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _object_literals(code):
    """去注释后的 code 里所有不嵌套的对象字面量 `{…}` 的原文，按出现次序。"""
    return OBJECT_RE.findall(code)


def _imports(text):
    """去注释后的 text 里每一条 import：(模块路径, 名字列表[(名字, 是否 type 引入)])。import type 的整条都算 type。"""
    found = []
    for m in _IMPORT_RE.finditer(text):
        whole_type = m.group(1) is not None
        clause = m.group(2).strip()
        names = []
        if not clause.startswith("{"):
            head = re.match(r"([A-Za-z_$][\w$]*)", clause)
            if head:
                names.append((head.group(1), whole_type))
        for item in _BRACES_RE.findall(clause):
            for part in item.split(","):
                part = part.strip()
                if not part:
                    continue
                is_type = whole_type or part.startswith("type ")
                name = part[5:].strip() if part.startswith("type ") else part
                names.append((name.split(" as ")[0].strip(), is_type))
        found.append((m.group(3), names))
    return found


def _importing(text, module_spec, names):
    """去注释后的 text 里有一条从 module_spec 的 import，且 names 都在这条 import 的大括号里（type 引入也算）。"""
    for spec, imported in _imports(text):
        if spec == module_spec and all(any(name == wanted for name, _ in imported) for wanted in names):
            return True
    return False


def _runtime_names(text, spec_suffix):
    """去注释后的 text 里从路径以 spec_suffix 结尾的模块运行时引入（不是 import type）的名字集合。"""
    return {name for spec, imported in _imports(text) if spec.endswith(spec_suffix) for name, is_type in imported if not is_type}


def _jsx_attrs(code, tag):
    """去注释后的 code 里第一个 `<Tag …>` 的开标签原文（大括号里的 > 不算）；找不到给空串。"""
    at = code.find("<" + tag)
    while at >= 0:
        after = at + len(tag) + 1
        if after < len(code) and code[after] in " \n\r\t/>":
            break
        at = code.find("<" + tag, at + 1)
    if at < 0:
        return ""
    depth = 0
    for index in range(at + len(tag) + 1, len(code)):
        char = code[index]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
        elif char == ">" and depth == 0:
            return code[at:index + 1]
    return code[at:]


def _braced_body(text, head):
    """text 里 head 之后第一对花括号里的正文（函数体用；找不到给空串）。"""
    start = text.find(head)
    if start < 0:
        return ""
    open_at = text.find("{", start)
    if open_at < 0:
        return ""
    depth = 0
    for index in range(open_at, len(text)):
        if text[index] == "{":
            depth += 1
        elif text[index] == "}":
            depth -= 1
            if depth == 0:
                return text[open_at + 1:index]
    return ""


def _ordered(flat, pieces):
    """flat 里 pieces 按先后次序各出现一次（返回是否成立）。"""
    pos = -1
    for piece in pieces:
        nxt = flat.find(piece, pos + 1)
        if nxt < 0:
            return False
        pos = nxt
    return True


def _line_with(code, token):
    """code 里第一处含 token 的那一行（找不到给空串）。"""
    for line in code.splitlines():
        if token in line:
            return line
    return ""


def _word_hit(text, word):
    """t009 的口径：带点号、括号、空格或 @ 的词按子串，其余按整词（前后不是字母、数字、下划线）。"""
    if word.startswith(".") or "(" in word or " " in word or "@" in word:
        return word in text
    return re.search(r"(?<![A-Za-z0-9_])" + re.escape(word) + r"(?![A-Za-z0-9_])", text) is not None


def _css_problems(css, title):
    """样式表：注释之外不写十六进制颜色与颜色函数；颜色属性取 --tt-* 令牌；除 0 与 1px 外的 px 字面量所在行带出处注释。
    三项与 t087、t090 的 _css_problems 同口径。"""
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    problems = []
    if HEX_RE.search(body):
        problems.append(f"{title}不应写十六进制颜色")
    if COLOR_FN_RE.search(body):
        problems.append(f"{title}不应写颜色函数")
    if "--tt-" not in body:
        problems.append(f"{title}应取 --tt-* 设计令牌")
    for m in COLOR_DECL_RE.finditer(body):
        parts = [part.strip() for part in m.group(1).split(",")]
        if any(part and "var(--tt-" not in part and not CSS_KEYWORD_RE.fullmatch(part) for part in parts):
            problems.append(f"{title}的颜色属性应取 --tt-* 令牌：{m.group(0).strip()[:60]}")
    for m in PX_RE.finditer(css):
        if m.group(1) is None or float(m.group(1)) in (0.0, 1.0):
            continue
        line_end = css.find("\n", m.end())
        line = css[css.rfind("\n", 0, m.start()) + 1:line_end if line_end >= 0 else len(css)]
        if "/*" not in line:
            problems.append(f"{title}的 {m.group(1)}px 所在行应带出处注释：{line.strip()[:60]}")
    return problems


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def test_s01_logic_pure_functions():
    """S01 / D03、D04、D05（合同「纯函数文件 hub-reports-logic.ts」一节）：导出 HUB_REPORTS_LIMIT = 204800 与十个纯函数；段名
    「基准测试」「门禁」「审核」「其余」；九个阶段后缀在每个材料段里的先后次序（门禁：战前 → 战后；审核：一审 → 终审；
    其余：规划 → 合同 → 执行 → JEV 战前 → JEV 战后）；截断行「报告过长，原文 {bytes} 字节，只显示了前 204800 字节」与历史行
    「历史报告 {count} 份」；变异状态 caught/missed/skipped/error → 抓住/漏掉/跳过/出错；null 写「—」的至少三处；oracle 的 ref 形状、
    短提交取前 8 位、任务号形状判协调；阶段中文名与工人名从 ./hub-logic 引（不抄一份）；对 ../../api 只 import type；不碰 DOM 与计时器。
    逐值的取值由 V01 的 hub-reports-logic.test.ts 背书。"""
    need_file(LOGIC_REL)
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _flat(LOGIC_LIMIT_WANT) not in flat:
        problems.append(f"hub-reports-logic.ts 应含逐字声明 {LOGIC_LIMIT_WANT}")
    for name in LOGIC_FUNCTIONS:
        if not re.search(r"export\s+function\s+" + name + r"\s*\(", code):
            problems.append(f"hub-reports-logic.ts 应导出 function {name}(…)（合同点名的纯函数）")
    for section, title in SECTION_TITLES:
        if not _pair(section, title).search(flat):
            problems.append(f"hubReportsSectionTitle 应把 {section} 写成「{title}」")
    # 九个阶段后缀的次序：先在 hubReportsStageSuffixes 的函数体里找，后缀拆到模块级常量时在全文里找
    body = _flat(_braced_body(code, "function hubReportsStageSuffixes("))
    where = body if all(f'"{suffix}"' in body for suffix in REST_SUFFIXES) else flat
    for label, group in (("门禁", GATE_SUFFIXES), ("审核", AUDIT_SUFFIXES), ("其余", REST_SUFFIXES)):
        if not _ordered(where, [f'"{suffix}"' for suffix in group]):
            problems.append(f"「{label}」这一段的阶段块次序应是 {' → '.join(group)}（后缀字面量的先后）")
    if not TRUNCATED_RE.search(flat):
        problems.append("hubReportsTruncatedNote 应逐字「报告过长，原文 {bytes} 字节，只显示了前 204800 字节」")
    if not HISTORY_RE.search(flat):
        problems.append("hubReportsHistoryNote 应逐字「历史报告 {count} 份」")
    for status, label in MUTATION_STATUS:
        if not _pair(status, label).search(flat):
            problems.append(f"hubReportsMutationStatus 应把 {status} 写成「{label}」")
    if flat.count('"—"') < 3:
        problems.append("时刻、计数、变异状态为 null 时都写「—」（hub-reports-logic.ts 里至少三处「—」）")
    if not ORACLE_MARK_RE.search(code):
        problems.append("hubReportsOracleLabel 应按 refs/themis/oracle/<族>/v<N> 的形状取「<族> v<N>」")
    if not re.search(r"\.(?:slice|substring|substr)\(\s*0\s*,\s*8\s*\)", code):
        problems.append("hubReportsShortCommit 应取前 8 个字符（slice(0, 8)）")
    if not re.search(r"\[0-9\]\{3,6\}|\\d\{3,6\}", code):
        problems.append("hubReportsCoordinatorTitle 应按任务号形状 ^T[0-9]{3,6}$ 判")
    for spec, names in (("./hub-logic", ("hubStageName", "hubLetterName")),):
        if not _importing(text, spec, names):
            problems.append(f"hub-reports-logic.ts 应从 {spec} 引：{'、'.join(names)}（复用，不抄一份）")
    problems += [f"hub-reports-logic.ts 对 ../../api 只能 import type：{name}" for name in sorted(_runtime_names(text, "/api"))]
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    fail_if(problems, "纯函数（S01）")


def test_s02_reports_panel():
    """S02 / D03、D04、D05（合同「材料面板」一节）：hub-ReportsPanel.tsx 的签名逐字，导出 HubReportsReader 与 HubReportsSection；
    运行时从 ../../api 只引 getHubReports；挂载时读一次 load(task)（不带 stage），alive 守卫照 HubTurnsPanel；三态文案与 [重试]
    （secondary、sm 的 Button）；报告 <pre className="hub-reports__report">{report.text}</pre> 逐字；截断行、历史行、协调人那一块与
    变异状态都走纯函数；阶段块标题形如「{阶段} · {工人}」；文件与证据每项「{名字}（{bytes} 字节）」；基准测试表四列、变异表三列
    逐字有序、两张表的 aria-label、计数行；不读阶段的 state；材料面板里不放第二层页签（SegmentedControl、Tabs），不用 SafeMarkdown。
    空态何时出现、null 写「—」、纯文本落进 DOM 由 V01 的 hub-reports-panel.test.tsx 背书。"""
    need_file(PANEL_REL)
    text = read_rel(PANEL_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    plain = _plain(flat)
    both = code + strip_ts_comments(read_rel(LOGIC_REL))
    both_flat = _flat(both)
    problems = []
    if _decl_shape(PANEL_DECL_WANT) not in _decl_shape(code):
        problems.append(f"hub-ReportsPanel.tsx 应含声明（合同逐字）：{PANEL_DECL_WANT}")
    for decl in (r"export\s+type\s+HubReportsReader\b", r"export\s+type\s+HubReportsSection\b"):
        if not re.search(decl, both):
            problems.append(f"材料面板或纯函数文件应导出 {decl}")
    if _flat(READER_TYPE_WANT) not in _flat(both):
        problems.append(f"HubReportsReader 应逐字是 {READER_TYPE_WANT}")
    imported = _runtime_names(text, "/api")
    if REPORT_READER not in imported:
        problems.append("hub-ReportsPanel.tsx 应在运行时从 ../../api 引 getHubReports（import { getHubReports } from '../../api'，当缺省的读取函数）")
    extra = sorted(imported - {REPORT_READER})
    if extra:
        problems.append(f"hub-ReportsPanel.tsx 从 ../../api 运行时只引 getHubReports，其余类型用 type 引入：多出 {extra}")
    for name in ("Table", "Button"):
        if not _importing(text, "../../components", (name,)):
            problems.append(f"材料面板应从 ../../components 引组件库的 {name}")
    tabs = sorted(_runtime_names(text, "/components") & set(SECOND_LEVEL_TABS))
    if tabs:
        problems.append(f"材料面板不加第二层页签、不渲染 Markdown：不应从组件库运行时引 {tabs}")
    if not READ_CALL_RE.search(flat):
        problems.append("材料面板挂载时读一次 load(task)，不带 stage（四个材料段共用这一份数据）")
    if re.search(r"(?<![\w$])load\(task,", flat):
        problems.append("读取不应带 stage：出现了 load(task, …)")
    for piece in ("letalive=true", "alive=false"):
        if piece not in flat:
            problems.append(f"卸载后不写状态应照 HubTurnsPanel 的 alive 写法（应含 {piece}）")
    for piece in PANEL_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"材料面板应含逐字片段「{piece}」")
    if "<pre" not in code or not MSG_JOIN_RE.search(code):
        problems.append("出错时应有一个 pre 放内核报错原文（env.messages 逐行用换行连：messages.join('\\\\n')）")
    if _flat(">重试</Button>") not in flat:
        problems.append("[重试] 应是组件库的 Button，文案逐字「重试」")
    if not ('variant="secondary"' in flat and 'size="sm"' in flat):
        problems.append("[重试] 应是 variant secondary、size sm 的 Button")
    if _flat(REPORT_PRE_WANT) not in flat:
        problems.append(f"报告应按纯文本显示，逐字 {REPORT_PRE_WANT}")
    # 标题行、协调人那一块的「协调」与变异状态的中文：在面板里拼，或收进纯函数文件里的块标题助手，都算
    for call in ("hubReportsTruncatedNote(", "hubReportsHistoryNote(", "hubReportsCoordinatorTitle(", "hubReportsMutationStatus("):
        if call not in both:
            problems.append(f"材料面板应调用纯函数 {call[:-1]}")
    if ".coordinator" not in code:
        problems.append("「其余」这一段应有协调人那一块（data.coordinator）")
    if not STAGE_TITLE_RE.search(both_flat):
        problems.append("阶段块的标题行应形如「{阶段中文名} · {工人中文名}」（工人名走 hubLetterName）")
    if not re.search(r"（\$?\{[^{}]*\}字节）", flat):
        problems.append("文件与证据每项应逐字「{名字}（{bytes} 字节）」")
    shown_state = STATE_READ_RE.search(code)
    if shown_state:
        problems.append(f"材料面板不显示 state（不读阶段对象的 state 字段）：{code[max(0, shown_state.start() - 30):shown_state.end() + 20]!r}")
    for label_re, label in ((ORACLE_LABEL_RE, "的基准测试"), (MUTATION_LABEL_RE, "的变异记录")):
        if not label_re.search(code):
            problems.append(f"表格的 aria-label 应逐字「{{任务号}} {label}」")
    headers = HEADER_RE.findall(code)
    for group in (ORACLE_HEADERS, MUTATION_HEADERS):
        got = [header for header in headers if header in group]
        if got != list(group):
            problems.append(f"表头应含这几列且次序如此 {group}，实际 {got}")
    if sorted(set(headers)) != sorted(set(ORACLE_HEADERS + MUTATION_HEADERS)):
        problems.append(f"材料面板的表头只应是基准测试表与变异表这两张表的七列，实际 {headers}")
    if not COUNT_LINE_RE.search(plain):
        problems.append("计数行应逐字「抓住 {v} · 漏掉 {v} · 跳过 {v} · 出错 {v}」，四个值都经 hubReportsCount")
    for bad in PANEL_BANNED:
        if bad in code:
            problems.append(f"材料面板不应出现 {bad}")
    fail_if(problems, "材料面板（S02）")


def test_s03_switch_six_sections():
    """S03 / D01、D02、D07（合同「页签与切换」一节）：hub-TurnsPanel.tsx 的两个声明逐字不变；切换仍是同一个组件库 SegmentedControl
    （全文件只有一个），六段 options 逐字有序「信件、回合、基准测试、门禁、审核、其余」、受控 value + onChange、aria-label 逐字
    「信件、回合与材料」；默认选中 [信件]、材料段初值 'oracles'；控件的 value 在 view === 'materials' 时给 section、否则给 view；
    三个区各用一个不带 class 的 <div hidden={…}> 包住（同一个 view）；材料区里渲染逐字的 <HubReportsPanel task={task} section={section} />
    且第一次选中才挂载（{标记 && …}）；回合面板与材料面板各有一个初值 false 的标记；<HubTurnsPanel task={task} load={load} /> 照旧；
    从 ../../api 运行时仍只引 getHubTurns。缺省不读、只读一次、切换不重读、换任务复位由 V01 的抽屉层面用例背书。"""
    need_file(PANEL_REL)
    text = read_rel(TURNS_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for decl in TURN_DECLS_WANT:
        if _decl_shape(decl) not in _decl_shape(code):
            problems.append(f"hub-TurnsPanel.tsx 应含声明（合同逐字）：{decl}")
    if code.count("<SegmentedControl") != 1:
        problems.append("六段应排在同一个组件库 SegmentedControl 里（hub-TurnsPanel.tsx 只有一个 <SegmentedControl），不加第二层页签")
    attrs = _jsx_attrs(code, "SegmentedControl")
    if not attrs:
        problems.append("切换应用组件库的 SegmentedControl（<SegmentedControl … />）")
    else:
        attrs_flat = _flat(attrs)
        for piece in ("value={", "onChange={"):
            if piece not in attrs_flat:
                problems.append(f"<SegmentedControl …> 应受控：含 {piece[:-1]}")
        if not SWITCH_LABEL_RE.search(attrs):
            problems.append(f"切换的 aria-label 应逐字「{NEW_LABEL}」")
    objects = _object_literals(code)
    positions = []
    for value, label in SWITCH_OPTIONS:
        found = [index for index, obj in enumerate(objects)
                 if re.search(r"value:\s*['\"]" + re.escape(value) + r"['\"]", obj)
                 and re.search(r"label:\s*['\"]" + re.escape(label) + r"['\"]", obj)]
        if not found:
            problems.append(f"切换的 options 应含 {{value: '{value}', label: '{label}'}}")
        positions.append(found[0] if found else -1)
    if all(at >= 0 for at in positions) and not all(before < after for before, after in zip(positions, positions[1:])):
        problems.append("六段的次序应是 " + "、".join(label for _, label in SWITCH_OPTIONS))
    if not DEFAULT_VIEW_RE.search(code):
        problems.append("切换应默认选中 [信件]（view 的初值是 'letters'）")
    if not DEFAULT_SECTION_RE.search(code):
        problems.append("材料段的初值应是 'oracles'（section 的初值）")
    if not CONTROLLED_VALUE_RE.search(code):
        problems.append("控件的 value 应在 view === 'materials' 时给 section、否则给 view")
    hidden = HIDDEN_RE.findall(code)
    if sorted(kind for _, kind in hidden) != ["letters", "materials", "turns"] or len({name for name, _ in hidden}) != 1:
        problems.append("三个区各用一个 <div hidden={…}> 包住：信件区、回合区、材料区（同一个状态）")
    wrappers = [tag for tag in re.findall(r"<[A-Za-z][^<>]*>", code) if "hidden={" in tag]
    if len(wrappers) != 3 or any(not tag.startswith("<div") or "className=" in tag or "class=" in tag for tag in wrappers):
        problems.append("三个 hidden 包裹层应是不带 class 的 <div hidden={…}>（作者样式的 display 会盖过 hidden）")
    inner = ""
    for m in OPEN_DIV_RE.finditer(code):
        if _flat(m.group(0)) == _flat("<div " + MATERIAL_HIDDEN_WANT + ">"):
            close = code.find("</div>", m.end())
            inner = code[m.end():close if close >= 0 else len(code)]
            break
    if not inner:
        problems.append(f"材料区应由 <div {MATERIAL_HIDDEN_WANT}> 包住")
    else:
        if _flat(PANEL_USE_WANT) not in _flat(inner):
            problems.append(f"材料区里应渲染 {PANEL_USE_WANT}（不传 load，用缺省）")
        if not LAZY_MOUNT_RE.match(inner):
            problems.append("材料面板应第一次选中才挂载：材料区里是 {标记 && <HubReportsPanel … />}，切换只改 hidden 与 section")
    if len(re.findall(r"useState(?:<[^>]*>)?\(\s*false\s*\)", code)) != 2:
        problems.append("回合面板与材料面板各有一个「第一次选中才挂载」的标记（两个初值 false 的状态）")
    if _flat(TURNS_USE_WANT) not in flat:
        problems.append(f"切换里仍应渲染 {TURNS_USE_WANT}")
    if not re.search(r"import\s*\{[^}]*\bHubReportsPanel\b[^}]*\}\s*from\s*['\"]\./hub-ReportsPanel['\"]", code):
        problems.append("切换应从 ./hub-ReportsPanel 引 HubReportsPanel")
    imported = sorted(_runtime_names(text, "/api"))
    if imported != [TURN_READER]:
        problems.append(f"hub-TurnsPanel.tsx 从 ../../api 运行时只引 {TURN_READER}（getHubReports 由新面板文件自己引），实际 {imported}")
    fail_if(problems, "六段切换（S03）")


def test_s04_styles():
    """S04 / D04、D07、D09（合同「宽度规则」与 Steps 4）：hub-reports.css 由材料面板引入，材料面板由 hub-TurnsPanel.tsx 引入、
    它由视图引入（样式真的接进了产品；整条链路由 t013 D09 在 R01 里核）；合同点名的十二个类名都有规则并接进材料面板；
    .hub-reports__report 保留换行（white-space: pre-wrap）；换行规则只有 .hub-turns-switch .tt-seg { flex-wrap: wrap; } 一条
    （不缩短段名、不改 components/SegmentedControl.css）；没有 [hidden] 选择器，选择器不落 div；样式只用设计令牌。"""
    for rel in (PANEL_REL, TURNS_REL) + NEW_SOURCES:
        need_file(rel)
    css = read_rel(CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    rules = [(selector.strip(), rule) for selector, rule in CSS_RULE_RE.findall(body)]
    panel_code = strip_ts_comments(read_rel(PANEL_REL))
    problems = []
    for name in CSS_CLASSES:
        mark = re.compile(r"(?<![\w-])\." + re.escape(name) + r"(?![\w-])")
        mine = [rule for selector, rule in rules if mark.search(selector)]
        if not mine:
            problems.append(f"hub-reports.css 应有 .{name} 的规则（合同 Steps 4 的十二个类）")
        elif not all(rule.strip() for rule in mine):
            problems.append(f".{name} 的规则不应是空的")
        if not re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", panel_code):
            problems.append(f"材料面板应用类名 .{name}（hub-reports.css 的规则要接进面板）")
    if not any("white-space:pre-wrap" in _flat(rule) for selector, rule in rules if ".hub-reports__report" in selector):
        problems.append(".hub-reports__report 应声明 white-space: pre-wrap（报告按纯文本保留换行、自动折行）")
    switch_rules = [(selector, rule) for selector, rule in rules if "hub-turns-switch" in selector]
    if len(switch_rules) != 1 or switch_rules[0][0] != WRAP_SELECTOR or _flat(switch_rules[0][1]) != WRAP_BODY_WANT:
        problems.append(f"换行规则只写这一条：{WRAP_SELECTOR} {{ flex-wrap: wrap; }}，实际 {switch_rules}")
    if "[hidden]" in body:
        problems.append("hub-reports.css 不应出现 [hidden] 选择器（靠浏览器默认样式生效）")
    for selector, _ in rules:
        if DIV_SELECTOR_RE.search(selector):
            problems.append(f"不给 hidden 包裹层写规则：选择器「{selector}」落到了 div 上")
    problems += _css_problems(css, "hub-reports.css")
    if not re.search(r"import\s*['\"]\./hub-reports\.css['\"]\s*;?", panel_code):
        problems.append("hub-reports.css 应由 hub-ReportsPanel.tsx 以 import './hub-reports.css' 引入")
    turns_code = strip_ts_comments(read_rel(TURNS_REL))
    if not re.search(r"import\s*\{[^}]*\bHubReportsPanel\b[^}]*\}\s*from\s*['\"]\./hub-ReportsPanel['\"]", turns_code):
        problems.append("hub-ReportsPanel 应由 ./hub-TurnsPanel 引入")
    if not _importing(read_rel(VIEW_REL), "./hub-TurnsPanel", ("HubTurnsSwitch",)):
        problems.append("视图仍应从 ./hub-TurnsPanel 引 HubTurnsSwitch")
    fail_if(problems, "样式（S04）")


def test_s05_executor_test_files():
    """S05 / D02–D05（合同 Steps 7、8）：两份新用例文件在位、不用 skip / only / todo、各不少于 3 条，并带着合同点名的记号——
    hub-reports-logic.test.ts 点到十个纯函数、oracle 的 ref 形状、四个状态中文、截断行与历史行、协调；hub-reports-panel.test.tsx 点到
    真实模式（setLiveClientForTests、请求逐字 ['/api/v1/hub/reports', { task: 'T094', stage: undefined }, 30]）、夹具数据、桩分支
    （?mock=error / empty / loading，照 api-hub-reports.test.ts 的写法）、切到「基准测试」与四个空态文案。逐值的断言由 V01 自己核，
    这里只钉用例覆盖到了什么，不钉用例怎么写。"""
    problems = []
    for rel, marks in ((LOGIC_TEST_REL, LOGIC_TEST_MARKS), (PANEL_TEST_REL, PANEL_TEST_MARKS)):
        need_file(rel)
        that = read_rel(rel)
        code = strip_ts_comments(that)
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
        if len(IT_RE.findall(that)) < 3:
            problems.append(f"{rel} 的用例应不少于 3 条")
        for mark in marks:
            if mark not in code:
                problems.append(f"{rel} 应含「{mark}」")
    panel_test = read_rel(PANEL_TEST_REL)
    if _flat(REQUEST_WANT) not in _flat(strip_ts_comments(panel_test)):
        problems.append(f"{PANEL_TEST_REL} 的真实模式用例应断言请求逐字是 {REQUEST_WANT}")
    for mode in MOCK_MODES:
        if not re.search(r"mock=" + mode + r"\b|['\"]" + mode + r"['\"]", panel_test):
            problems.append(f"{PANEL_TEST_REL} 应经 ?mock={mode} 走桩分支（照 api-hub-reports.test.ts 的写法）")
    fail_if(problems, "用例文件（S05）")


def test_s06_compat_old_assertions():
    """S06 / D06（合同「兼容性」一节与站主 12-05 的决定）：需求变了只改被推翻的那几处、其余一条不删不放宽——
    hub-turns-panel.test.tsx 与 page-hub-status.test.tsx 里钉旧 aria-label 的那一行逐字换成「信件、回合与材料」（旧名字不再被断言；
    describe 的名字不动），radio 个数仍钉死 toHaveLength(6)（不改成「至少」、不删检查）；两份用例的条数不少于基线（11、29）；
    t090 门禁的 S02 四行代码照 gate_compat 改：SWITCH_LABEL_RE 换新名、HIDDEN_RE 的取值集合加 materials、hidden 种类表三项、
    包裹层个数 3。这三处照实改之后 t090 S02 与两份用例照不照旧通过，由 R01 与 V01 核；内核另拿候选对 gate_compat 逐条对账。"""
    problems = []
    turns_test = read_rel(TURNS_TEST_REL)
    page_test = read_rel(PAGE_TEST_REL)
    for rel, that, base in ((TURNS_TEST_REL, turns_test, TURNS_TEST_IT_BASE), (PAGE_TEST_REL, page_test, PAGE_TEST_IT_BASE)):
        code = strip_ts_comments(that)
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
        if f"toBe('{NEW_LABEL}')" not in code:
            problems.append(f"{rel} 里切换 aria-label 的断言应逐字改成 toBe('{NEW_LABEL}')")
        if f"toBe('{OLD_LABEL}')" in code:
            problems.append(f"{rel} 里钉着旧 aria-label「{OLD_LABEL}」的那一行应照实改（需求变了）")
        count = len(IT_RE.findall(that))
        if count < base:
            problems.append(f"{rel} 只改不删：用例应不少于基线 {base} 条，实际 {count}")
    counts = RADIO_COUNT_RE.findall(turns_test)
    if counts != ["6"]:
        problems.append(f"{TURNS_TEST_REL} 的 radio 个数仍钉死正好 6：expect(group.querySelectorAll('[role=\"radio\"]')).toHaveLength(6)，实际 {counts}")
    t090 = read_rel(T090_REL)
    label_line = _line_with(t090, T090_LABEL_VAR + " =")
    if NEW_LABEL not in label_line or OLD_LABEL in label_line:
        problems.append(f"{T090_REL} 的 {T090_LABEL_VAR} 字面量应由「{OLD_LABEL}」换成「{NEW_LABEL}」")
    hidden_line = _line_with(t090, T090_HIDDEN_VAR + " =").replace(" ", "")
    if "(letters|turns|materials)" not in hidden_line or re.search(r"\(letters\|turns\)['\"]", hidden_line):
        problems.append(f"{T090_REL} 的 {T090_HIDDEN_VAR} 取值集合应为 (letters|turns|materials)")
    kinds_flat = _flat(_line_with(t090, T090_KINDS_TOKEN))
    if '["letters","materials","turns"]' not in kinds_flat or '["letters","turns"]' in kinds_flat:
        problems.append(f"{T090_REL} 期望的 hidden 种类表应是 [\"letters\", \"materials\", \"turns\"]")
    wrappers_flat = _flat(_line_with(t090, T090_WRAPPERS_TOKEN))
    if "len(wrappers)!=3" not in wrappers_flat or "len(wrappers)!=2" in wrappers_flat:
        problems.append(f"{T090_REL} 带 hidden={{ 的包裹层个数应是 3")
    fail_if(problems, "兼容性：照实改的旧断言（S06）")


def test_s07_new_files_have_no_forbidden_words():
    """S07 / D09（合同「其他必须守住的既有约束」）：三个新文件（hub-reports-logic.ts、hub-ReportsPanel.tsx、hub-reports.css）连注释
    都不出现 t009 整 src 扫描的四个网络词与注入词（按 t009 的口径：带点号、括号、空格的按子串，其余按整词）；readonly1 下的两份
    新 TS 文件不出现 t023 S11 的入口禁字；新 TS 文件不内联 style、不渲染 role="status"。这几条 R01 也会扫，先在这里挡下，
    免得执行端跑完 50 分钟才在回归上红。"""
    for rel in NEW_SOURCES:
        need_file(rel)
    problems = []
    for rel in NEW_SOURCES:
        that = read_rel(rel)
        for word in NET_WORDS + SINK_WORDS:
            if _word_hit(that, word):
                problems.append(f"{rel} 连注释都不应出现 {word}")
        if rel not in NEW_TS_SOURCES:
            continue
        for frag in ENTRY_FRAGMENTS:
            if frag in that:
                problems.append(f"{rel} 出现「{frag}」（入口文件里不许有确认框标题、轻提示与内核原文）")
        code = strip_ts_comments(that)
        if re.search(r"\bstyle\s*=\s*(?:\{|['\"])", code):
            problems.append(f"{rel} 不许内联 style")
        if re.search(r"role\s*[=:]\s*\{?\s*['\"]status['\"]", code):
            problems.append(f"{rel} 不许渲染 role=\"status\"")
    fail_if(problems, "禁用词与写法（S07）")
