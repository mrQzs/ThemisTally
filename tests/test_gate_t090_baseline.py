"""T090 战前门禁（前端）：七端回合记录（界面）——主任务抽屉的 [信件]/[回合] 切换、回合面板、纯函数、样式与用例文件
（合同 t090-desktop-hub-turns-ui.v1，基线 e172f21efd）。

断言范围（DoD 对照）：

- S01 / D05、D11：hub-turns-logic.ts 的九个导出（签名逐字）、HUB_TURNS_LAST 是 200；阶段按 ^T[0-9]{3,6}(?:-(.+))?$ 判；
  复用 ./hub-logic 的 hubStageName、hubLetterName 与 ../readonly2/logs-hub-metrics-logic 的四个格式函数（不抄算法）；
  结局、token 标签、载体、truncated 提示的逐字文案；对 ../../api 只 import type；不碰 DOM 与计时器；连注释都不出现禁用词。
- S02 / D01、D03、D05、D07、D08：hub-TurnsPanel.tsx 导出 HubTurnsReader、HubTurnsPanel、HubTurnsSwitch（签名逐字）；在运行时从
  ../../api 引 getHubTurns 的只有它（视图、页面与逻辑文件都不引）；切换用组件库 SegmentedControl（两段「信件」「回合」、受控、
  aria-label 逐字「信件与回合」）；两个 hidden 包裹层不带 class；三态文案与 [重试]；load(task, HUB_TURNS_LAST)；表格
  aria-label「{任务号} 的回合」、八列表头逐字有序、用时（分钟）与花费两列 numeric。
- S03 / D02、D08、D09：视图声明逐字不改；<HubTurnsSwitch key={openTask} task={openTask}> 包住逐字的信件那一行，是抽屉正文的第一项；
  视图从 ./hub-TurnsPanel 引 HubTurnsSwitch；对 ../../api 仍只 import type；仍只 import ./hub-styles.css；useCallback 个数不减。
- S04 / D10：hub-styles.css 加八个类的规则、样式只用设计令牌；没有 [hidden] 选择器，八个类的规则不落到 div 上；八个类名都接进了回合面板。
- S05 / D13：两份新用例文件在位，三份用例没有 skip / only / todo；page-hub-status.test.tsx 既有 28 条的标题都在、只加不删，
  并含页面级的回合用例。
- S06 / D11：两份新文件连子串都不出现联网词。

行为面（懒读次数、切回不重读、换任务复位、只认最后一次请求、卸载后不写状态、初始焦点与归还、合计行与逐列取值）由执行端的包内用例
（V03）与战后白盒测试背书：这一回合 desktop/web 下没有 node_modules，装不了依赖，本文件不起 Vitest、不用 ``pipeline`` 夹具。

基线上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：模块级只导入标准库，
仓库文件的读取都在用例函数里；本文件不起任何子进程。
"""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

WEB_REL = "desktop/web"
SRC_REL = f"{WEB_REL}/src"
RO_REL = f"{SRC_REL}/pages/readonly1"
API_REL = f"{SRC_REL}/api.ts"
LOGIC_REL = f"{RO_REL}/hub-turns-logic.ts"
PANEL_REL = f"{RO_REL}/hub-TurnsPanel.tsx"
VIEW_REL = f"{RO_REL}/hub-StatusView.tsx"
PAGE_REL = f"{SRC_REL}/pages/HubStatusPage.tsx"
CSS_REL = f"{RO_REL}/hub-styles.css"
LOGIC_TEST_REL = f"{WEB_REL}/tests/hub-turns-logic.test.ts"
PANEL_TEST_REL = f"{WEB_REL}/tests/hub-turns-panel.test.tsx"
PAGE_TEST_REL = f"{WEB_REL}/tests/page-hub-status.test.tsx"
NEW_SOURCES = (LOGIC_REL, PANEL_REL)
NEW_TESTS = (LOGIC_TEST_REL, PANEL_TEST_REL)

# ---- 第 1、2、3、4 条：纯函数 ----
LOGIC_DECLS = (
    "export const HUB_TURNS_LAST = 200;",
    "export function hubTurnStage(sessionKey: string | null): string",
    "export function hubTurnTime(startedAt: string | null): string",
    "export function hubTurnOutcome(turn: HubTurn): string",
    "export function hubTurnCost(costUsd: number | null): string",
    "export function hubTurnTokens(turn: HubTurn): { label: string; value: string }[] | null",
    "export function hubTurnCarrier(turn: HubTurn): string",
    "export function hubTurnsSummary(totals: HubTurnsTotals): { turns: string; minutes: string; cost: string; attempts: string }",
    "export function hubTurnsTruncatedNote(truncated: boolean): string",
)
# 合同第 3、4 条逐字的文案（去空白、单引号当双引号后比对）
LOGIC_TEXTS = ("协调", "—", "超时", "未记", "没交上（退出", "越权", "档位", "只显示最后 200 个回合")
TOKEN_LABELS = ("读", "缓存", "出")
# session_key 的形状 ^T[0-9]{3,6}(?:-(.+))?$：正则字面量，或引整串匹配的常量
TASK_SHAPE_MARKS = ("[0-9]{3,6}", "\\d{3,6}")
LOGIC_IMPORTS = (
    ("./hub-logic", ("hubStageName", "hubLetterName")),
    ("../readonly2/logs-hub-metrics-logic", ("minutesText", "costText", "totalCostText", "countText")),
)

# ---- 第 5、6 条：回合面板与切换 ----
PANEL_DECL_WANT = (
    "export function HubTurnsPanel({ task, load = getHubTurns }: { task: string; load?: HubTurnsReader })",
    "export function HubTurnsSwitch({ task, load, children }: { task: string; load?: HubTurnsReader; children: ReactNode })",
)
PANEL_TEXTS = ("正在读取…", "没能读到回合", "重试", "这个主任务还没有回合")
TURN_HEADERS = ("阶段", "岗位", "开始", "用时（分钟）", "结局", "花费", "token", "载体")
NUMERIC_HEADERS = ("用时（分钟）", "花费")
TURN_CLASSES = ("hub-turns-switch", "hub-turns", "hub-turns__hint", "hub-turns__error", "hub-turns__error-title",
                "hub-turns__error-msg", "hub-turns__summary", "hub-turns__note")
SWITCH_OPTIONS = (("letters", "信件"), ("turns", "回合"))
TURN_READER = "getHubTurns"
READ_CALL_WANT = "load(task,HUB_TURNS_LAST)"
MSG_JOIN_RE = re.compile(r"\.messages\.join\(\s*['\"]\\n['\"]\s*\)")
TABLE_LABEL_RE = re.compile(r"`\$\{\w+\} 的回合`")
SWITCH_LABEL_RE = re.compile(r"aria-label=[\"']信件、回合与材料[\"']")
HIDDEN_RE = re.compile(r"hidden=\{(\w+)\s*!==\s*['\"](letters|turns|materials)['\"]\}")
DEFAULT_VIEW_RE = re.compile(r"useState(?:<[^>]*>)?\(\s*['\"]letters['\"]\s*\)")
HEADER_RE = re.compile(r"header:\s*['\"]([^'\"]+)['\"]")
OBJECT_RE = re.compile(r"\{[^{}]*\}", re.S)
NUMERIC_RE = re.compile(r"numeric\s*:\s*true")

# ---- 第 7 条：视图 ----
VIEW_DECL_WANT = ("export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; "
                  "getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> })")
SWITCH_OPEN_WANT = "<HubTurnsSwitch key={openTask} task={openTask}>"
LETTERS_LINE_WANT = "<HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} />"
# 基线视图里 useCallback( 的个数（十个回调）；合同：个数不减
VIEW_USE_CALLBACK_BASE = 10

# ---- 第 8 条：样式 ----
CSS_SELECTOR_RE = re.compile(r"(?<![\w-])\.([A-Za-z_][\w-]*)")

# ---- 第 9 条：用例 ----
SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")
IT_RE = re.compile(r"\bit\(")
LOGIC_TEST_MARKS = ("hubTurnStage", "hubTurnTime", "hubTurnOutcome", "hubTurnCost", "hubTurnTokens", "hubTurnCarrier",
                    "hubTurnsSummary", "hubTurnsTruncatedNote", "协调", "超时", "越权", "未回报", "只显示最后 200 个回合", "档位")
PANEL_TEST_MARKS = ("radiogroup", "aria-checked", "没能读到回合", "这个主任务还没有回合", "重试", "只显示最后 200 个回合",
                    "用时（分钟）", "T072 的回合")
PAGE_TEST_NEW_MARKS = ("T072 的回合", "只显示最后 200 个回合")
PAGE_TEST_KEEP = (
    "页首一行未读、两张表四列、每行九个阶段格",
    "「已结项 N 个」缺省收起，点开展开第二张表",
    "状态格没有文字，aria-label 与 title 逐字相同",
    "阶段状态是 null 的格 data-status 是 none",
    "主任务为空且未读全 0：只有空态，没有表",
    "主任务为空但有未读：未读行照常，下面放同一个空态",
    "任务号是按钮：点开右侧抽屉看这个主任务的信，关掉后焦点回到那枚按钮",
    "任务号按钮上的 Enter 不被行吃掉",
    "rows 换新数组不抢焦点：展开已结项之后焦点还在那一行",
    "行上的 data-task 仍是字符串；任务号是 null 或不合形状时保持纯文本",
    "页首「站主收件箱」按钮：文案逐字，无障碍名称带未读数，是未读段的兄弟元素",
    "站主未读为 0 时按钮的无障碍名称不带数字",
    "点开站主收件箱抽屉：四封信、最新的在上，关掉后焦点回到那枚按钮",
    "两个抽屉互斥：开收件箱时关掉任务号抽屉，反之亦然",
    "active 与 blocked 的行有停止，stopped 与展开后的 done 没有",
    "点停止打开标题逐字「停止：T072」的对话框",
    "完整链路成功后 reload 一次、页首显示已停止、焦点落在任务号按钮",
    "行内第一枚 button 仍是任务号按钮，查看按钮个数不变",
    "停止按钮的 Enter 不被行吃掉",
    "active 与 blocked 的行有追加预算，stopped 与展开后的 done 没有",
    "点追加预算打开标题逐字「追加预算：T072」的对话框，焦点在数字框",
    "完整链路成功后 reload 一次、页首显示已追加、焦点落在任务号按钮",
    "追加预算按钮的 Enter 不被行吃掉",
    "data 模式：标题是「七端与信箱」，视图渲染出来",
    "empty 模式：走空态，标题逐字",
    "error 模式：出错块带内核报错原文与「重试」按钮",
    "hub 在 roles 之后，Ctrl+4 切到它，设置仍是 Ctrl+,",
)
PAGE_TEST_IT_BASE = 28

# ---- 禁用的写法 ----
BANNED_SUBSTRINGS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
PANEL_BANNED = ("style={{", "dangerouslySetInnerHTML", 'role="status"')
CSS_IMPORT_RE = re.compile(r"import\s*['\"]([^'\"]+\.css)['\"]")
CALLBACK_RE = re.compile(r"\buseCallback\s*\(")

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------
_TS_COMMENT = re.compile(r"(?<![:'\"])//[^\n]*|/\*.*?\*/", re.S)
_IMPORT_RE = re.compile(r"import\s+(type\s+)?([^;]*?)\s*from\s*['\"]([^'\"]+)['\"]", re.S)
_BRACES_RE = re.compile(r"\{([^}]*)\}")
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
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T090 的新文件）"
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


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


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


def _css_problems(css, title):
    """样式表：注释之外不写十六进制颜色与颜色函数；颜色属性取 --tt-* 令牌；除 0 与 1px 外的 px 字面量所在行带出处注释。
    三项与 t087 的 _css_problems 同口径。"""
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


def _rules(css_body, name):
    """样式表（去注释后）里选择器含 .name 的各条规则：(选择器, 规则体)。"""
    out = []
    for m in re.finditer(r"(?<![\w-])\." + re.escape(name) + r"(?![\w-])", css_body):
        brace = css_body.find("{", m.end())
        if brace < 0 or "}" in css_body[m.end():brace]:
            continue
        close = css_body.find("}", brace)
        selector = css_body[css_body.rfind("}", 0, m.start()) + 1:brace].strip()
        out.append((selector, css_body[brace + 1:close if close >= 0 else len(css_body)]))
    return out


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def test_s01_logic_pure_functions():
    """S01 / D05、D11（合同第 1、2、3、4 条）：hub-turns-logic.ts 导出 HUB_TURNS_LAST（200）与八个纯函数（签名逐字）；
    阶段按 ^T[0-9]{3,6}(?:-(.+))?$ 判；复用 ./hub-logic 的 hubStageName、hubLetterName 与 ../readonly2/logs-hub-metrics-logic 的
    minutesText、costText、totalCostText、countText（不抄算法）；「协调」「—」「超时」「未记」「没交上（退出」、越权与档位后缀、
    token 标签「读」「缓存」「出」与「只显示最后 200 个回合」的文案逐字；对 ../../api 只 import type；不碰 DOM 与计时器；
    连注释都不出现禁用词。逐值的取值由 V03 的 hub-turns-logic.test.ts 背书。"""
    need_file(LOGIC_REL)
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for decl in LOGIC_DECLS:
        if _flat(decl) not in flat:
            problems.append(f"hub-turns-logic.ts 应含声明（合同逐字）：{decl}")
    for piece in LOGIC_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"hub-turns-logic.ts 应含逐字片段「{piece}」")
    for label in TOKEN_LABELS:
        if not re.search(r"label:\s*['\"]" + re.escape(label) + r"['\"]", code):
            problems.append(f"hubTurnTokens 的标签应有逐字「{label}」")
    if not any(mark in code for mark in TASK_SHAPE_MARKS):
        problems.append("hubTurnStage 应按 ^T[0-9]{3,6}(?:-(.+))?$ 判 session_key")
    for spec, names in LOGIC_IMPORTS:
        if not _importing(text, spec, names):
            problems.append(f"hub-turns-logic.ts 应从 {spec} 引：{'、'.join(names)}（复用，不抄算法）")
    problems += [f"hub-turns-logic.ts 对 ../../api 只能 import type：{name}" for name in sorted(_runtime_names(text, "/api"))]
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    for bad in BANNED_SUBSTRINGS:
        if bad in text:
            problems.append(f"hub-turns-logic.ts 连注释都不应出现 {bad}")
    fail_if(problems, "纯函数（S01）")


def _object_literals(code):
    """去注释后的 code 里所有不嵌套的对象字面量 `{…}` 的原文，按出现次序。"""
    return OBJECT_RE.findall(code)


def test_s02_turns_panel_and_switch():
    """S02 / D01、D03、D05、D07、D08（合同第 1、5、6 条）：hub-TurnsPanel.tsx 导出 HubTurnsReader、HubTurnsPanel、HubTurnsSwitch
    （两个签名逐字）；站主拍板的 Z 方案——它是唯一在运行时从 ../../api 引 getHubTurns 的文件（视图、页面与逻辑文件都不引），其余
    类型用 type 引入；切换用组件库 SegmentedControl（options 两段「信件」「回合」、受控 value + onChange、aria-label 逐字「信件与回合」）、
    默认 [信件]；两个区各用一个不带 class 的 <div hidden={…}> 包住；回合面板 <HubTurnsPanel task={task} load={load} /> 透传 load；
    面板读 load(task, HUB_TURNS_LAST)；三态文案与 [重试]（secondary、sm 的 Button）逐字；出错的 pre 用 messages.join('\\n')；
    表格 aria-label「{任务号} 的回合」、八列表头逐字有序、用时（分钟）与花费两列 numeric；八个类名都用上；不用内联 style、
    dangerouslySetInnerHTML、role="status"。懒读、切回不重读、换任务复位与只认最后一次请求由 V03 背书。"""
    need_file(PANEL_REL)
    text = read_rel(PANEL_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if not re.search(r"export\s+type\s+HubTurnsReader\b", code):
        problems.append("hub-TurnsPanel.tsx 应导出 export type HubTurnsReader")
    for decl in PANEL_DECL_WANT:
        if _decl_shape(decl) not in _decl_shape(code):
            problems.append(f"hub-TurnsPanel.tsx 应含声明（合同逐字）：{decl}")
    imported = _runtime_names(text, "/api")
    if TURN_READER not in imported:
        problems.append("hub-TurnsPanel.tsx 应在运行时从 ../../api 引 getHubTurns（import { getHubTurns } from '../../api'，当缺省的读取函数）")
    extra = sorted(imported - {TURN_READER})
    if extra:
        problems.append(f"hub-TurnsPanel.tsx 从 ../../api 运行时只引 getHubTurns，其余类型用 type 引入：多出 {extra}")
    for name in ("SegmentedControl", "Table", "Button"):
        if not _importing(text, "../../components", (name,)):
            problems.append(f"回合面板与切换应从 ../../components 引组件库的 {name}")
    # 切换：受控的 SegmentedControl，两段 [信件]、[回合]，aria-label 逐字
    attrs = _jsx_attrs(code, "SegmentedControl")
    if not attrs:
        problems.append("切换应用组件库的 SegmentedControl（<SegmentedControl … />）")
    else:
        attrs_flat = _flat(attrs)
        for piece in ("value={", "onChange={"):
            if piece not in attrs_flat:
                problems.append(f"<SegmentedControl …> 应受控：含 {piece[:-1]}")
        if not SWITCH_LABEL_RE.search(attrs):
            problems.append("切换的 aria-label 应逐字「信件与回合」")
    objects = _object_literals(code)
    positions = []
    for value, label in SWITCH_OPTIONS:
        found = [index for index, obj in enumerate(objects)
                 if re.search(r"value:\s*['\"]" + re.escape(value) + r"['\"]", obj) and re.search(r"label:\s*['\"]" + re.escape(label) + r"['\"]", obj)]
        if not found:
            problems.append(f"切换的 options 应含 {{value: '{value}', label: '{label}'}}")
        positions.append(found[0] if found else -1)
    if -1 not in positions and not positions[0] < positions[1]:
        problems.append("切换的两段次序应是先 [信件] 后 [回合]")
    if not DEFAULT_VIEW_RE.search(code):
        problems.append("切换应默认选中 [信件]（useState 的初值是 'letters'）")
    hidden = HIDDEN_RE.findall(code)
    if sorted(kind for _, kind in hidden) != ["letters", "materials", "turns"] or len({name for name, _ in hidden}) != 1:
        problems.append("两个区各用一个 <div hidden={…}> 包住：信件区 hidden={view !== 'letters'}，回合区 hidden={view !== 'turns'}（同一个状态）")
    wrappers = [tag for tag in re.findall(r"<[A-Za-z][^<>]*>", code) if "hidden={" in tag]
    if len(wrappers) != 3 or any(not tag.startswith("<div") or "className=" in tag or "class=" in tag for tag in wrappers):
        problems.append("两个 hidden 包裹层应是不带 class 的 <div hidden={…}>（作者样式的 display 会盖过 hidden）")
    # 回合面板：透传 load、读一次、三态、[重试]
    panel_attrs = _jsx_attrs(code, "HubTurnsPanel")
    if "task={task}" not in panel_attrs or "load={load}" not in panel_attrs:
        problems.append("切换里应渲染 <HubTurnsPanel task={task} load={load} />（load 透传给回合面板，不传就用缺省）")
    if READ_CALL_WANT not in flat:
        problems.append("回合面板挂载时读一次 load(task, HUB_TURNS_LAST)，即 load(task, 200)")
    for piece in PANEL_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"回合面板应含逐字片段「{piece}」")
    if "<pre" not in code or not MSG_JOIN_RE.search(code):
        problems.append("出错时应有一个 pre 放内核报错原文（env.messages 逐行用换行连：messages.join('\\n')）")
    if _flat(">重试</Button>") not in flat:
        problems.append("[重试] 应是组件库的 Button，文案逐字「重试」")
    if not ('variant="secondary"' in flat and 'size="sm"' in flat):
        problems.append("[重试] 应是 variant secondary、size sm 的 Button")
    if "<Table" not in code:
        problems.append("回合表应用组件库的 Table")
    if not TABLE_LABEL_RE.search(code):
        problems.append("表格的 aria-label 应逐字「{任务号} 的回合」（例如「T072 的回合」）")
    headers = [(m.group(1), obj) for obj in objects for m in [HEADER_RE.search(obj)] if m]
    got = [header for header, _ in headers]
    if tuple(got) != TURN_HEADERS:
        problems.append(f"表头应逐字有序是 {TURN_HEADERS}，实际 {got}")
    for header, obj in headers:
        if (NUMERIC_RE.search(obj) is not None) != (header in NUMERIC_HEADERS):
            problems.append(f"「{header}」列{'应' if header in NUMERIC_HEADERS else '不应'}是 numeric 列（numeric: true）")
    for name in TURN_CLASSES:
        if not re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", code):
            problems.append(f"回合面板与切换应用类名 .{name}（合同第 8 条的八个类）")
    for bad in PANEL_BANNED:
        if bad in code:
            problems.append(f"回合面板不应出现 {bad}")
    fail_if(problems, "回合面板与切换（S02）")


def test_s03_view_wiring():
    """S03 / D02、D08、D09（合同第 7 条）：视图的声明逐字不改；抽屉里 <HubTurnsSwitch key={openTask} task={openTask}> 包住逐字的
    <HubLettersDrawer key={openTask} task={openTask} title={openTitle} load={getLetters} />（作为 children，一个字不改），切换是抽屉正文的
    第一项（打开抽屉时初始焦点落在 [信件] 段上）；视图从 ./hub-TurnsPanel 引 HubTurnsSwitch；视图、页面与逻辑文件都不在运行时引
    getHubTurns，视图对 ../../api 仍只 import type、仍只 import ./hub-styles.css；useCallback 的个数不减（基线 10 个）。
    焦点最终落在哪里、关抽屉后归还、换任务复位由 V03 背书。"""
    need_file(PANEL_REL)
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(VIEW_DECL_WANT) not in _decl_shape(code):
        problems.append(f"视图的声明应逐字不改：{VIEW_DECL_WANT}")
    for piece in (SWITCH_OPEN_WANT, LETTERS_LINE_WANT, "</HubTurnsSwitch>"):
        if _flat(piece) not in flat:
            problems.append(f"视图应含逐字片段「{piece}」（合同第 7 条）")
    open_at, line_at, close_at = code.find("<HubTurnsSwitch"), code.find("<HubLettersDrawer key="), code.find("</HubTurnsSwitch>")
    if not (0 <= open_at < line_at < close_at):
        problems.append("信件那一行应包在 <HubTurnsSwitch …> 与 </HubTurnsSwitch> 之间（作为切换的 children）")
    drawer = _jsx_attrs(code, "Drawer")
    if not drawer:
        problems.append("视图应用组件库的 Drawer")
    elif not code[code.find(drawer) + len(drawer):].lstrip().startswith("<HubTurnsSwitch"):
        problems.append("切换应放在抽屉正文最上面（Drawer 的第一个子元素），打开抽屉时初始焦点才落在 [信件] 段上")
    if not _importing(text, "./hub-TurnsPanel", ("HubTurnsSwitch",)):
        problems.append("视图应从 ./hub-TurnsPanel 引 HubTurnsSwitch")
    page = strip_ts_comments(read_rel(PAGE_REL))
    logic = read_rel(LOGIC_REL)
    for rel, that in ((VIEW_REL, text), (PAGE_REL, page), (LOGIC_REL, logic)):
        if TURN_READER in _runtime_names(that, "/api"):
            problems.append(f"{rel} 不应在运行时引 getHubTurns（只有 hub-TurnsPanel.tsx 这样引）")
    problems += [f"视图对 ../../api 只能 import type：{name}" for name in sorted(_runtime_names(text, "/api"))]
    if CSS_IMPORT_RE.findall(code) != ["./hub-styles.css"]:
        problems.append("视图仍只 import ./hub-styles.css，不应另引别的样式表")
    if len(CALLBACK_RE.findall(code)) < VIEW_USE_CALLBACK_BASE:
        problems.append(f"视图 useCallback 的个数不应减少（基线 {VIEW_USE_CALLBACK_BASE} 个）")
    for bad in PANEL_BANNED:
        if bad in code:
            problems.append(f"视图不应出现 {bad}")
    fail_if(problems, "视图接线（S03）")


def test_s04_styles():
    """S04 / D10（合同第 8 条）：hub-styles.css 加八个类的规则（.hub-turns-switch、.hub-turns、.hub-turns__hint、.hub-turns__error、
    .hub-turns__error-title、.hub-turns__error-msg、.hub-turns__summary、.hub-turns__note），每条规则至少有一项声明；样式只用设计令牌
    （与 t087 的 _css_problems 同口径）；没有 [hidden] 选择器，这八个类的规则不落到 div 上（hidden 包裹层不带 class，写了 display
    规则 hidden 就失效）；八个类名都在回合面板里用上，样式表仍由视图引入（样式真的接进了产品）。"""
    need_file(PANEL_REL)
    css = read_rel(CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    problems = []
    for name in TURN_CLASSES:
        rules = _rules(body, name)
        if not rules:
            problems.append(f"hub-styles.css 应有 .{name} 的规则（合同第 8 条的八个类）")
        for selector, rule in rules:
            if not rule.strip():
                problems.append(f".{name} 的规则不应是空的")
            if "div" in selector:
                problems.append(f"不给 hidden 包裹层写规则：选择器「{selector}」落到了 div 上")
    if "[hidden]" in body:
        problems.append("hub-styles.css 不应出现 [hidden] 选择器（靠浏览器默认样式生效）")
    problems += _css_problems(css, "hub-styles.css")
    panel = strip_ts_comments(read_rel(PANEL_REL))
    for name in TURN_CLASSES:
        if not re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", panel):
            problems.append(f"回合面板与切换应用类名 .{name}（hub-styles.css 的规则要接进回合面板）")
    view = strip_ts_comments(read_rel(VIEW_REL))
    if not re.search(r"import\s*['\"]\./hub-styles\.css['\"]", view):
        problems.append("hub-styles.css 应仍由 hub-StatusView.tsx 引入")
    fail_if(problems, "样式（S04）")


def test_s05_test_files():
    """S05 / D13（合同第 9 条）：两份新用例文件在位——hub-turns-logic.test.ts 点到八个纯函数与逐值文案（协调、超时、越权、未回报、
    档位、truncated 提示），hub-turns-panel.test.tsx 点到切换语义（radiogroup、aria-checked）、出错与空的文案、[重试]、
    「只显示最后 200 个回合」、表头里的「用时（分钟）」与表格 aria-label「T072 的回合」；三份用例都没有 skip / only / todo，
    两份新的各不少于 3 条；page-hub-status.test.tsx 只加不删：基线 28 条的标题都在、总数加了，并含页面级回合用例的记号
    （「T072 的回合」「只显示最后 200 个回合」）。三态里「正在读取…」与切换的 aria-label 由 V03 自己的用例背书，这里不钉用例的写法。"""
    problems = []
    for rel, marks in ((LOGIC_TEST_REL, LOGIC_TEST_MARKS), (PANEL_TEST_REL, PANEL_TEST_MARKS)):
        need_file(rel)
        that = read_rel(rel)
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
        if len(IT_RE.findall(that)) < 3:
            problems.append(f"{rel} 的用例应不少于 3 条")
        for mark in marks:
            if mark not in that:
                problems.append(f"{rel} 应含「{mark}」")
    need_file(PAGE_TEST_REL)
    page_test = read_rel(PAGE_TEST_REL)
    if SKIP_MARK.search(page_test):
        problems.append(f"{PAGE_TEST_REL} 不许 skip / only / todo")
    for title in PAGE_TEST_KEEP:
        if ("'" + title + "'") not in page_test:
            problems.append(f"{PAGE_TEST_REL} 的既有用例「{title}」不该被删或改名")
    if len(IT_RE.findall(page_test)) < PAGE_TEST_IT_BASE + 1:
        problems.append(f"{PAGE_TEST_REL} 应加回合的页面级用例（基线 {PAGE_TEST_IT_BASE} 条，只加不删）")
    for mark in PAGE_TEST_NEW_MARKS:
        if mark not in page_test:
            problems.append(f"{PAGE_TEST_REL} 应含「{mark}」（页面级：切到 [回合] 看到表、合计行与 truncated 提示）")
    fail_if(problems, "用例文件（S05）")


def test_s06_network_words():
    """S06 / D11（合同第 1 条与兼容性一节）：两份新文件（hub-turns-logic.ts、hub-TurnsPanel.tsx）连子串都不出现 fetch、EventSource、
    WebSocket、XMLHttpRequest、innerHTML、eval(，注释里也不行。整个 desktop/web/src 的整词扫描由 t087 S08（R01）背书。"""
    for rel in NEW_SOURCES:
        need_file(rel)
    problems = []
    for rel in NEW_SOURCES:
        that = read_rel(rel)
        for bad in BANNED_SUBSTRINGS:
            if bad in that:
                problems.append(f"{rel} 连注释都不应出现 {bad}")
    fail_if(problems, "联网词（S06）")

