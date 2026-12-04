"""T073 战前门禁：七端与信箱——点开主任务看信件往来（合同 t073-desktop-hub-letters.v1，基线 686986ba）。

断言范围（DoD 对照）：

- D01 / S01（合同 B1）：服务路由 ``api.hub.letters.get`` → GET /api/v1/hub/letters/<T>——pattern、处理器、argv 模板与登记表
  条目逐字（空白不敏感），任务号不合形状回「任务号不合法」且不起内核，追加在表末、不标 public；三处条数注释不再写
  「23 条」，「（第 23 条）」原文保留并补上第 24 条那一句。401 与「内核退出 1 时 ok 为假」由 V01 背书。
- D02 / S02（合同 B2）：``HUB_LETTERS_ALLOW`` 恰好 11 条路径、次序逐字，body 不登记；每条的校验器照合同；两行变异锚点
  仍各出现一次。合格值放行、越界被遮的行为面由 V01 背书。
- D04 / S03、S04（合同 B3、B4）：api.ts 两个类型与 getHubLetters()；夹具文件的两个导出与样例覆盖面。
- D05 / S05（合同 B5）：七个纯函数的导出与文案（静态记号）。
- D06 / S06（合同 B6）：抽屉组件的签名、四态文案与规矩（静态记号）。
- D07 / S07、S08（合同 B7、B8）：视图与页面的接线记号（任务号按钮、抽屉、useMemo、Enter 停止冒泡、模块级引用）。
- D08 / S09、S10（合同 B9、B10）：样式只写设计令牌且 pre-wrap 那条规则接进了抽屉；架构文档 D11 行与 UI 文档 6.11、6.13。
- D09 / S11（合同「兼容性」一节）：点名的旧断言已按写死的改法改过。
- D03（真内核一致）与 D05/D06/D07 的行为面：本文件没有探针（门禁机 fresh 工作树里没有 node_modules，这一回合也装不了
  依赖；见交付信），由 V01、V02 的包内用例与战后白盒测试背书。
- D10、D11（范围、报告）由调度器范围门禁与审核端管，本文件不重复。

基线（686986ba）上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：
模块级只导入标准库，仓库文件的读取都在用例函数里；本文件不用 ``pipeline`` 夹具，不起 npm，全量 pytest 里照常跑。
"""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB_REL = "desktop/web"
SRC_REL = f"{WEB_REL}/src"
RO_REL = f"{SRC_REL}/pages/readonly1"

READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
ROUTES_TEST_REL = "ts/packages/ui/test/routes-auth.test.ts"
RUNNER_TEST_REL = "ts/packages/ui/test/kernel-runner.test.ts"
ARGV_TEST_REL = "ts/packages/ui/test/argv-templates.test.ts"
T042_REL = "tests/test_gate_t042_baseline.py"
T072_REL = "tests/test_gate_t072_baseline.py"

API_REL = f"{SRC_REL}/api.ts"
MOCK_REL = f"{SRC_REL}/mock/hub-letters.ts"
LOGIC_REL = f"{RO_REL}/hub-logic.ts"
VIEW_REL = f"{RO_REL}/hub-StatusView.tsx"
DRAWER_REL = f"{RO_REL}/hub-LettersDrawer.tsx"
CSS_REL = f"{RO_REL}/hub-styles.css"
PAGE_REL = f"{SRC_REL}/pages/HubStatusPage.tsx"

ARCH_DOC_REL = "docs/themis-tally-3.0-桌面端.md"
UI_DOC_REL = "docs/themis-tally-3.0-桌面端-UI设计.md"

# B1：路由名、pattern、处理器、argv 模板与登记表条目（合同逐字；比对时去掉全部空白、单引号当双引号）
ROUTE = "api.hub.letters.get"
PATTERN_WANT = r"/^\/api\/v1\/hub\/letters\/([^/]+)$/u"
HANDLER_WANT = ('jsonRoute(state, ["config", "hub", "letters", `--task=${task}`, "--json"], '
                'at("api.hub.letters.get", DEFAULT_TIMEOUT), input, HUB_LETTERS_ALLOW)')
ARGV_WANT = '"api.hub.letters.get": ["config", "hub", "letters", "--task=T072", "--json"]'
SPEC_WANT = '{ name: "api.hub.letters.get", path: "/api/v1/hub/letters/T072", timeoutSeconds: DEFAULT_TIMEOUT }'
BAD_PARAM_WANT = 'badParam("任务号不合法")'
TASK_SHAPE = r"^T[0-9]{3,6}$"
# readroutes.ts 里写「23 条」的三处（文件头、readRoutes() 说明、登记表说明）改掉之后不该再有
OLD_COUNT_NOTES = ("// 23 条只读数据路由", "建 23 条读路由", "23 条读路由的登记表")
STATUS_NOTE_KEEP = "本片加的 hub status 读路由（第 23 条）"
LETTERS_NOTE_WANT = ("本片加的 hub letters 读路由（第 24 条）：GET /api/v1/hub/letters/<T> → "
                     "config hub letters --task=<T> --json，时限 30 秒（DEFAULT_TIMEOUT）。")

# B2：11 条路径，次序逐字（body 不登记）
ALLOW_PATHS = [
    ["schema_version"],
    ["task"],
    ["letters", "*", "msg_id"],
    ["letters", "*", "at"],
    ["letters", "*", "from"],
    ["letters", "*", "to"],
    ["letters", "*", "task_id"],
    ["letters", "*", "in_reply_to"],
    ["letters", "*", "type"],
    ["letters", "*", "unread"],
    ["letters", "*", "body_truncated"],
]
MSG_ID_SHAPE = (r"^[0-9]{8}T[0-9]{12}Z-(?:owner|kernel|womovie-c8|planner-opus|contract-glm|gate-sonnet|"
                r"jev-judge|audit-sonnet|exec-step)-[0-9a-f]{6}$")
LETTER_TASK_SHAPE = (r"^T[0-9]{3,6}(?:-(?:1-plan|2-contract|3-gate-pre|3j-jev|4-audit-pre|5-exec|6-gate-post|"
                     r"6j-jev|7-audit-post))?$")
PEOPLE_ENUM = ('allowEnum("womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", '
               '"exec-step", "jev-judge", "站主", "内核", null)')
TYPE_ENUM = ('allowEnum("交付", "返工完成", "提问", "阻塞", "交接", "进度", "开工", "返工", "通过", "等待", '
             '"停止", "汇报", "任务", "回复", "核验", null)')
BOOL_ENUM = "allowEnum(true, false)"
# redaction.ts 的两行变异锚点：全文件各只能出现一次
ANCHORS = ('[["running_turns", "*"], allowPreviewText],',
           '[["hub_changes", "*", "after", "model"], allowPreviewName],')

# B3：api.ts 的两个类型与读函数
HUB_LETTER_FIELDS = ("msg_id: string; at: string | null; from: string | null; to: string | null; "
                     "task_id: string | null; in_reply_to: string | null; type: string | null; unread: boolean; "
                     "body: string; body_truncated: boolean;")
HUB_LETTERS_DATA_FIELDS = "schema_version: string; task: string | null; letters: HubLetter[];"
READER_WANT = "export function getHubLetters(task: string): Promise<Envelope<HubLettersData>>"
LIVE_WANT = "client.get<HubLettersData>(`/api/v1/hub/letters/${encodeURIComponent(task)}`, undefined, 30)"
STUB_WANTS = ("read(['config', 'hub', 'letters', `--task=${task}`, '--json']",
              "okEnvelope(['config', 'hub', 'letters', `--task=${task}`, '--json'], mode === 'empty' ? "
              "clone(EMPTY_HUB_LETTERS) : clone(HUB_LETTERS_DATA))")

# B2 / B4：信件类型 15 个（kit_hub.py 四组的并集）
LETTER_TYPES = ("交付", "返工完成", "提问", "阻塞", "交接", "进度", "开工", "返工", "通过", "等待", "停止", "汇报", "任务", "回复", "核验")

# B5：七个纯函数（名字 → 形参名，次序照合同）
PURE_FUNCTIONS = {
    "hubLetterName": ("who",),
    "hubLetterStage": ("taskId",),
    "hubLetterTypeTone": ("type",),
    "hubLetterTime": ("at", "msgId"),
    "hubLetterBodyParts": ("body",),
    "hubLettersNewestFirst": ("letters",),
    "hubLetterTruncatedNote": ("truncated",),
}
TRUNCATED_NOTE = "正文过长，只显示了前 16000 字"

# B6：抽屉的签名与逐字文案
DRAWER_TYPE_WANT = "export type HubLettersReader = (task: string) => Promise<Envelope<HubLettersData>>;"
DRAWER_PROPS_WANT = "{ task: string; title: string | null; load: HubLettersReader }"
DRAWER_TEXTS = ("正在读取…", "没能读到信件", "这个主任务还没有信", "展开", "收起", "重试", "未读")

# 合同禁用的写法（新源码连注释都算）
BANNED_WORDS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
NEW_SOURCES = (MOCK_REL, DRAWER_REL)

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

_RE_EXPORT = "[A-Za-z_$][\\w$]*"


def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def read_rel(rel):
    return _read(REPO_ROOT / rel)


def need_file(rel):
    """断言仓库里的文件存在，返回相对路径。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T073 的新文件）"
    return rel


def _squash(text):
    """去掉全部空白后的文本（逐字写法用空白不敏感比对）。"""
    return re.sub(r"\s+", "", text)


def _one_quote(text):
    """单引号写法一律当双引号（逐字比对只看内容）。"""
    return text.replace("'", '"')


def _flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return _squash(_one_quote(text))


def _block(text, start_marker, end_marker="\n]"):
    """从 start_marker 起到 end_marker 止的一段（数组字面量切片用）。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


#: TS 注释剥离：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _api_imports_type_only(text, api_spec):
    """从 api_spec 引入的每一条 import 都只能是 import type。"""
    problems = []
    for m in re.finditer(r"import[^;]*?from\s*['\"]" + re.escape(api_spec) + r"['\"]", text, re.S):
        stmt = m.group(0)
        if not (stmt.lstrip().startswith("import type") or re.search(r"import\s*\{\s*type\b", stmt)):
            problems.append(f"api 引入不是 import type：{stmt.splitlines()[0][:70]}")
    return problems


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def _exports(text, name):
    """纯函数文件导出了名为 name 的函数：export function 与 export const 箭头函数都认。"""
    return bool(re.fullmatch(_RE_EXPORT, name)) and bool(
        re.search(r"export\s+(?:function\s+" + re.escape(name) + r"\b|const\s+" + re.escape(name) + r"\b)", text))


def _interface_body(text, name):
    """export interface <name> { … } 的大括号里那一截（找不到给空串）。"""
    m = re.search(r"export\s+interface\s+" + re.escape(name) + r"\s*\{", text)
    if not m:
        return ""
    end = text.find("\n}", m.end())
    return text[m.end():end if end >= 0 else len(text)]


def _allow_entries(block):
    """白名单数组字面量的条目：每条自成一块（行首的 [[ 到下一条或表尾），返回 (路径源码, 校验器源码)；
    校验器可以跨行写，条目后的行注释与尾逗号都不计。"""
    out = []
    body = block[block.find("[") + 1:]
    for chunk in re.split(r"\n(?=\s*\[\[)", body):
        head, sep, rest = strip_ts_comments(chunk).strip().partition("],")
        if not sep:
            continue
        validator = rest.strip().rstrip(",").rstrip()
        if validator.endswith("]"):
            validator = validator[:-1].rstrip()
        out.append((head.lstrip("[ ").strip(), validator))
    return out


_INITIALIZER = re.compile(r"=\s*(allowEnum\s*\([^()]*\)|[^\n;]+)")


def _enum_shape(src):
    """枚举校验器的比对形：空白、引号写法与调用里的尾逗号都不计。"""
    return re.sub(r",+\)", ")", _flat(src))


def _enum_src(text, validator):
    """枚举校验器的取值：直接写 allowEnum(...) 的照抄；引用模块级常量的（const X = allowEnum(...)）给它的初始值。"""
    if "allowEnum(" in validator:
        return validator
    decl = re.search(r"(?:export\s+)?const\s+" + re.escape(validator) + r"\b\s*(?::[^=\n]*)?", text)
    init = _INITIALIZER.match(text, decl.end()) if decl else None
    return init.group(1).strip() if init else ""


def _validator_body(text, name):
    """名为 name 的导出校验函数的函数体：从声明起到下一个顶层声明止；export function 与 export const 箭头函数都认。"""
    if not re.fullmatch(_RE_EXPORT, name):
        return ""
    decl = re.search(r"export\s+(?:function\s+" + re.escape(name) + r"\s*\([^)]*\)[^{]*\{|const\s+"
                     + re.escape(name) + r"\s*(?::[^=]*)?=)", text)
    if not decl:
        return ""
    ends = [at for at in (text.find(mark, decl.end()) for mark in ("\nexport ", "\n/**", "\nfunction ", "\nconst ")) if at >= 0]
    return text[decl.end():min(ends) if ends else len(text)]


def _importing(text, module_spec, names):
    """去注释后的 text 里有一条从 module_spec 的 import，且 names 都在这条 import 的大括号里。"""
    found = [False] * len(names)
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module_spec) + r"['\"]", strip_ts_comments(text)):
        for index, name in enumerate(names):
            if re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)):
                found[index] = True
    return found


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_service_route():
    """S01 / D01（合同 B1）：readroutes.ts 加 GET /api/v1/hub/letters/<T>——pattern、处理器、argv 模板与登记表条目逐字
    （空白不敏感），任务号不合 ^T[0-9]{3,6}$ 回「任务号不合法」且在起内核之前，路由、argv 与 SPECS 都排在
    api.hub.status.get 之后，不标 public，import 里带 HUB_LETTERS_ALLOW；三处「23 条」的旧说法不在了，「（第 23 条）」
    原文保留并补上第 24 条那一句，去注释后不出现 WRITE。401 与「内核退出 1 时 ok 为假」由 V01 背书。"""
    need_file(READROUTES_REL)
    text = read_rel(READROUTES_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    quoted = _one_quote(code)
    problems = []
    for piece in (HANDLER_WANT, ARGV_WANT, SPEC_WANT, BAD_PARAM_WANT):
        if _flat(piece) not in flat:
            problems.append(f"readroutes.ts 应含逐字片段（空白不敏感）：{piece}")
    if PATTERN_WANT not in code:
        problems.append(f"新路由的 pattern 应逐字是 {PATTERN_WANT}")
    route_at = quoted.find(f'name: "{ROUTE}"')
    if route_at < 0:
        problems.append(f'readRoutes() 的路由项应有 name: "{ROUTE}"')
    else:
        route = quoted[route_at:quoted.find("},", route_at)]
        if re.search(r"\bpublic\b", route):
            problems.append("新路由不标 public（不带会话 401）")
        if not 0 <= route.find("任务号不合法") < route.find("jsonRoute"):
            problems.append('路由项里 badParam("任务号不合法") 应在 jsonRoute 之前（不合格不起内核）')
    # 任务号的形状照本文件的房规可以写在路由项里，也可以先定义成模块级的正则常量：只要求文件里有这个形状
    if TASK_SHAPE not in code:
        problems.append(f"readroutes.ts 应按 {TASK_SHAPE} 校验路径参数里的任务号")
    routes = _block(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    names = re.findall(r'name:\s*"([^"]+)"', _one_quote(routes))
    if ROUTE not in names or "api.hub.status.get" not in names or names.index(ROUTE) < names.index("api.hub.status.get"):
        problems.append("readRoutes() 里 api.hub.letters.get 应排在 api.hub.status.get 之后（追加在表末）")
    for name, block in (("READ_ROUTE_ARGV", _block(text, "READ_ROUTE_ARGV", "\n}")),
                        ("READ_ROUTE_SPECS", _block(text, "export const READ_ROUTE_SPECS", "\n];"))):
        if not (block.find(ROUTE) > block.find("api.hub.status.get") > 0):
            problems.append(f"{name} 里 api.hub.letters.get 应排在 api.hub.status.get 之后（追加在表末）")
    if not re.search(r"import\s*\{[^}]*\bHUB_LETTERS_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction" 引入 HUB_LETTERS_ALLOW')
    for old in OLD_COUNT_NOTES:
        if old in text:
            problems.append(f"readroutes.ts 的「{old}」应改成 24 条")
    status_at = text.find(STATUS_NOTE_KEEP)
    if status_at < 0:
        problems.append("「本片加的 hub status 读路由（第 23 条）」原文应保留")
    note_at = text.find(LETTERS_NOTE_WANT)
    if note_at < 0 or note_at < status_at:
        problems.append("「（第 23 条）」之后应补上逐字的一句：" + LETTERS_NOTE_WANT)
    if "api.hub.roles.get 是第 20 条" not in text:
        problems.append("「api.hub.roles.get 是第 20 条（追加在表末）」原文应保留")
    if re.search(r"\bWRITE\b", code):
        problems.append("去注释后不应出现 WRITE")
    fail_if(problems, "服务路由（S01）")


def test_s02_whitelist_allow():
    """S02 / D02（合同 B2）：redaction.ts 导出 HUB_LETTERS_ALLOW，恰好 11 条路径、次序逐字，body 不登记；每条的校验器照合同
    （枚举取值逐字、可空枚举带 null、时刻与任务号沿用既有函数；msg_id、task_id、in_reply_to 三个是新导出的校验函数，
    正则可以写进函数，也可以照本文件的房规先定义成模块级常量）；注释里写明 body 不登记的理由与实测数字；两行变异
    锚点仍各出现一次。合格值放行、越界被遮的行为面由 V01 的替身用例背书。"""
    need_file(REDACTION_REL)
    text = read_rel(REDACTION_REL)
    block = _block(text, "export const HUB_LETTERS_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const HUB_LETTERS_ALLOW: AllowList = [ … ]（基线上还没有）"
    entries = _allow_entries(block)
    paths = [[a or b for a, b in re.findall(r"\"([^\"]+)\"|'([^']+)'", path_src)] for path_src, _ in entries]
    assert len(paths) == 11, f"HUB_LETTERS_ALLOW 应恰好 11 条路径，实际 {len(paths)}"
    assert paths == ALLOW_PATHS, f"路径或次序与合同不符（body 不登记）：\n{paths}"
    want = ['allowEnum("hub-letters.v1")', "allowHubTaskId", None, "allowIsoSecondUtc", PEOPLE_ENUM, PEOPLE_ENUM,
            None, None, TYPE_ENUM, BOOL_ENUM, BOOL_ENUM]
    assert len(want) == 11
    flat_file = _squash(text.replace("\\d", "[0-9]"))
    problems = []
    for index, (_, validator) in enumerate(entries):
        name = validator.strip()
        target = want[index]
        if target is None:
            body = _validator_body(text, name)
            if not body:
                problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器 {name} 应是新导出的函数")
                continue
            if "null" not in _squash(body):
                problems.append(f"{name} 应放行 null")
            if index == 2 and MSG_ID_SHAPE not in flat_file:
                problems.append("msg_id 的校验器应按合同的正则校验：" + MSG_ID_SHAPE)
            if index == 6 and LETTER_TASK_SHAPE not in flat_file:
                problems.append("task_id 的校验器应按合同的正则校验：" + LETTER_TASK_SHAPE)
            if index == 7:
                if not re.search(r"[\"']none[\"']", body):
                    problems.append(f"{name} 应放行字面的 none")
                if entries[2][1].strip() not in body and MSG_ID_SHAPE not in _squash(body):
                    problems.append(f"{name} 应认 msg_id 的形状（复用第 3 条的校验函数，或用同一个正则）")
        elif target.startswith("allowEnum("):
            got = _enum_src(text, name)
            if _enum_shape(got) != _enum_shape(target):
                problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器应是 {target}，"
                                f"实际 {got[:90] or name + '（找不到它的 const 定义）'}")
        elif name != target:
            problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器应是既有的 {target}，实际 {name[:60]}")
    # body 不登记的理由写在白名单自己的说明里（声明之前的那段注释；中间隔几个模块级常量也认）
    decl_at = text.find("export const HUB_LETTERS_ALLOW")
    window = text[max(0, decl_at - 6000):decl_at]
    for token in ("body", "2848", "54"):
        if token not in window:
            problems.append(f"HUB_LETTERS_ALLOW 的说明注释应写清 body 不登记的理由与实测数字（缺「{token}」）")
    for anchor in ANCHORS:
        if text.count(anchor) != 1:
            problems.append(f"变异锚点应一字不动、全文件只出现一次：{anchor}（实际 {text.count(anchor)} 次）")
    fail_if(problems, "白名单（S02）")


def test_s03_api_reader():
    """S03 / D04（合同 B3）：api.ts 导出 HubLetter、HubLettersData 两个类型与 getHubLetters(task)——live 分支逐字打
    /api/v1/hub/letters/<encodeURIComponent(task)>（30 秒），桩分支走 read() 并给样例或空样例；文件头的「14 个读函数」
    不改（t072 S03 钉着它）。"""
    need_file(API_REL)
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for name, body in (("HubLetter", HUB_LETTER_FIELDS), ("HubLettersData", HUB_LETTERS_DATA_FIELDS)):
        got = _interface_body(code, name)
        if not got:
            problems.append(f"api.ts 应导出 export interface {name}（基线上还没有）")
        elif _flat(got) != _flat(body):
            problems.append(f"{name} 的字段应逐字是 {body}")
    for piece in (READER_WANT, LIVE_WANT) + STUB_WANTS:
        if _flat(piece) not in flat:
            problems.append(f"getHubLetters 应含逐字片段「{piece}」")
    if "14 个读函数" not in text[:800]:
        problems.append("api.ts 文件头应仍写「14 个读函数」（本片不改）")
    fail_if(problems, "前端数据层（S03）")


def test_s04_mock_fixture():
    """S04 / D04（合同 B4）：mock/hub-letters.ts 导出 HUB_LETTERS_DATA 与 EMPTY_HUB_LETTERS，从 ../api 只 import type；
    样例覆盖多种信件类型（至少三种）、一封 unread 为 true、一封 at 为 null、一封 body_truncated 为 true、一封正文含
    <b>x</b>；空样例的 letters 是空数组。"""
    need_file(MOCK_REL)
    text = read_rel(MOCK_REL)
    code = strip_ts_comments(text)
    problems = [f"夹具应导出 {name}" for name in ("HUB_LETTERS_DATA", "EMPTY_HUB_LETTERS")
                if f"export const {name}" not in code]
    problems += _api_imports_type_only(text, "../api")
    types = [kind for kind in LETTER_TYPES if re.search("type\\s*:\\s*['\"]" + re.escape(kind) + "['\"]", code)]
    if len(types) < 3:
        problems.append(f"样例应覆盖多种信件类型（至少三种），实际 {types}")
    if not re.search("unread\\s*:\\s*true", code):
        problems.append("样例应有一封 unread 为 true")
    if not re.search("at\\s*:\\s*null", code):
        problems.append("样例应有一封 at 为 null")
    if not re.search("body_truncated\\s*:\\s*true", code):
        problems.append("样例应有一封 body_truncated 为 true")
    if "<b>x</b>" not in code:
        problems.append("样例应有一封正文里含 <b>x</b>")
    empty = _block(code, "export const EMPTY_HUB_LETTERS", "\n};")
    if not empty or not re.search("letters\\s*:\\s*\\[\\s*\\]", empty):
        problems.append("EMPTY_HUB_LETTERS 的 letters 应是空数组")
    fail_if(problems, "夹具（S04）")


def test_s05_logic_static():
    """S05 / D05（合同 B5）：纯函数文件导出七个函数（显示名、阶段名、类型色调、时刻、第一行与其余的拆分、最新在上的排序、
    截断提示），截断提示逐字；从 ../../api 只 import type，不碰 DOM 与计时器。行为面由 V02 的包内用例背书。"""
    need_file(LOGIC_REL)
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    problems = _api_imports_type_only(text, "../../api")
    for name in PURE_FUNCTIONS:
        if not _exports(code, name):
            problems.append(f"纯函数文件应导出 {name}（基线上还没有）")
    if TRUNCATED_NOTE not in code:
        problems.append(f"纯函数文件应含逐字片段「{TRUNCATED_NOTE}」（合同 B5）")
    for token in ("站主", "内核", "JEV", "主任务", "—"):
        if token not in code:
            problems.append(f"纯函数文件应含逐字片段「{token}」（合同 B5）")
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    fail_if(problems, "纯函数文件（S05）")


def test_s06_drawer_static():
    """S06 / D06（合同 B6）：hub-LettersDrawer.tsx 导出 HubLettersReader 类型与 HubLettersDrawer({ task, title, load })；四态
    文案（正在读取…、没能读到信件、这个主任务还没有信）、重试、展开/收起（带 aria-expanded）、未读标签都在；列表是 ul/li；
    标签用组件库的 Tag；七个纯函数都从 ./hub-logic 引（不许把逻辑抄一份内联）；不用 dangerouslySetInnerHTML、内联 style、
    role="status"；新源码连注释都不出现禁用词。四态、只认最后一次请求与卸载后不写状态的行为面由 V02 背书。"""
    need_file(DRAWER_REL)
    text = read_rel(DRAWER_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _flat(DRAWER_TYPE_WANT) not in flat:
        problems.append("抽屉文件应导出 export type HubLettersReader（合同 B6 逐字）")
    if _flat(DRAWER_PROPS_WANT) not in flat:
        problems.append(f"HubLettersDrawer 的参数类型应逐字是 {DRAWER_PROPS_WANT}")
    if not re.search("export\\s+function\\s+HubLettersDrawer\\s*\\(", code):
        problems.append("抽屉文件应导出 export function HubLettersDrawer（基线上还没有）")
    for piece in DRAWER_TEXTS + ("aria-expanded", "<ul", "<li"):
        if _squash(piece) not in flat:
            problems.append(f"抽屉应含逐字片段「{piece}」（合同 B6）")
    if not all(_importing(text, "./hub-logic", tuple(PURE_FUNCTIONS))):
        problems.append("抽屉应从 ./hub-logic 引七个纯函数：" + "、".join(PURE_FUNCTIONS))
    if not _importing(text, "../../components", ("Tag",))[0]:
        problems.append("抽屉的信件类型、阶段与未读标签应用组件库的 Tag（从 ../../components 引）")
    for bad in ("style={{", "dangerouslySetInnerHTML"):
        if bad in code:
            problems.append(f"抽屉不应出现 {bad}")
    if 'role="status"' in flat:
        problems.append('抽屉不应出现 role="status"')
    for rel in NEW_SOURCES:
        that = read_rel(rel)
        for word in BANNED_WORDS:
            if word in that:
                problems.append(f"{rel} 连注释都不应出现 {word}")
    fail_if(problems, "抽屉（S06）")


def test_s07_view_wiring():
    """S07 / D07（合同 B7）：视图新增参数 getLetters: HubLettersReader，任务号格是 ghost、sm 的 Button（无障碍名称
    「查看 <任务号> 的信件」），onKeyDown 对 Enter 停止冒泡，rows 用 useMemo 包住，抽屉里渲染 <HubLettersDrawer key=…
    load={getLetters} />；视图不在运行时引 api（t009 的规则）。data-task 仍是字符串、关闭后焦点回到按钮的行为面由 V02 背书。"""
    need_file(VIEW_REL)
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    quoted = _one_quote(code)
    problems = _api_imports_type_only(text, "../../api")
    if "getLetters:HubLettersReader" not in flat:
        problems.append("视图应新增参数 getLetters: HubLettersReader（合同 B7）")
    if not all(_importing(text, "./hub-LettersDrawer", ("HubLettersDrawer", "HubLettersReader"))):
        problems.append("视图应从 ./hub-LettersDrawer 引 HubLettersDrawer 与类型 HubLettersReader")
    if not _importing(text, "../../components", ("Drawer", "Button"))[0]:
        problems.append("视图应从 ../../components 引 Drawer")
    for piece in ("<Drawer", "<HubLettersDrawerkey=", "load={getLetters}", 'variant="ghost"', 'size="sm"',
                  "onKeyDown", "stopPropagation"):
        if _squash(piece) not in flat:
            problems.append(f"视图应含逐字片段「{piece}」（合同 B7）")
    if "Enter" not in code:
        problems.append("任务号按钮的 onKeyDown 应认 Enter（停止冒泡，别让行的 Enter 吃掉它）")
    if not re.search(r"[`\"']查看 ", quoted) or not re.search(r" 的信件[`\"']", quoted):
        problems.append("任务号按钮的 aria-label 应是「查看 <任务号> 的信件」")
    if (not re.search(r"import\s*\{[^}]*\buseMemo\b[^}]*\}\s*from\s*['\"]react['\"]", code)
            or "useMemo(" not in code):
        problems.append("视图应从 react 引 useMemo 并用它包住表格的 rows（Table 在 rows 换新数组时会把表内焦点挪到行）")
    # 任务号的形状可以写在视图里，也可以定义成模块级常量或放进 ./hub-logic 的纯函数：两份文件里有一份带这个形状即可
    if not any(re.search(r"\^T(?:\[0-9\]|\\d)\{3,6\}\$", that)
               for that in (code, strip_ts_comments(read_rel(LOGIC_REL)))):
        problems.append("视图应按 ^T[0-9]{3,6}$ 判断任务号能不能点开抽屉")
    if "data-task" not in code:
        problems.append("行上的 data-task 应保留（仍是字符串）")
    fail_if(problems, "视图接线（S07）")


def test_s08_page_wiring():
    """S08 / D07（合同 B8）：页面把 getHubLetters 以模块级引用传给视图（getLetters={getHubLetters}，从 ../api 引）；
    既有写法不动：PageFrame、title 逐字、load={getHubStatus}、isEmpty 是模块级函数标识符、empty 的 title 逐字。"""
    need_file(PAGE_REL)
    page = read_rel(PAGE_REL)
    code = strip_ts_comments(page)
    flat = _flat(code)
    problems = []
    for token in ("PageFrame", 'title="七端与信箱"', "load={getHubStatus}", "getLetters={getHubLetters}",
                  '"这个仓库还没有 hub 的主任务"', "hub-StatusView"):
        if _flat(token) not in flat:
            problems.append(f"页面应含逐字片段「{token}」（合同 B8）")
    if not re.search(r"isEmpty=\{[A-Za-z_$][\w$]*\}", code):
        problems.append("isEmpty 应仍是模块级函数标识符（不是内联箭头函数）")
    if not _importing(page, "../api", ("getHubLetters",))[0]:
        problems.append("页面应从 ../api 引 getHubLetters（视图不在运行时引 api）")
    fail_if(problems, "页面接线（S08）")


def test_s09_styles():
    """S09 / D07、D08（合同 B9）：抽屉的样式加在既有的 hub-styles.css（由视图引入）：只用设计令牌（没有十六进制颜色与颜色
    函数），除 0 与 1px 外的 px 字面量所在行带出处注释；white-space: pre-wrap 那条规则的选择器里有抽屉用到的类名
    （样式真的接进了抽屉，不是只写在文件里）。"""
    need_file(CSS_REL)
    need_file(DRAWER_REL)
    css = read_rel(CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    problems = []
    if re.search(r"#[0-9a-fA-F]{3,8}\b", body):
        problems.append("样式表不应写十六进制颜色")
    if re.search(r"\b(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\s*\(", body):
        problems.append("样式表不应写颜色函数")
    # px 字面量只在注释之外找（注释里提到的 px 不算），再回到原始 css 的同一行看有没有出处注释；0、0px 与 1px 豁免
    for m in re.finditer(r"/\*.*?\*/|(?<![\w.-])(\d*\.?\d+)px", css, re.S):
        if m.group(1) is None or float(m.group(1)) in (0.0, 1.0):
            continue
        line_end = css.find("\n", m.end())
        line = css[css.rfind("\n", 0, m.start()) + 1:line_end if line_end >= 0 else len(css)]
        if "/*" not in line:
            problems.append(f"{m.group(1)}px 所在行应带出处注释：{line.strip()[:60]}")
    # pre-wrap 那条规则要挂在抽屉用到的类名上
    classes = set()
    for rule in re.findall(r"[^{}]+\{[^{}]*\}", body):
        if re.search(r"white-space\s*:\s*pre-wrap", rule):
            classes.update(re.findall(r"\.([A-Za-z_][\w-]*)", rule.split("{", 1)[0]))
    drawer = read_rel(DRAWER_REL)
    if not any(re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", drawer) for name in classes):
        problems.append("hub-styles.css 里 white-space: pre-wrap 的规则应挂在抽屉用到的类名上（展开后的正文按原样换行显示）")
    need_file(VIEW_REL)
    if not re.search(r"import\s*['\"]\./hub-styles\.css['\"]", strip_ts_comments(read_rel(VIEW_REL))):
        problems.append("hub-styles.css 应由 hub-StatusView.tsx 引入")
    fail_if(problems, "样式（S09）")


def test_s10_docs():
    """S10 / D08（合同 B10）：架构文档 D11 的「七端与信箱」行仍是 4 列——内容列保留「未读的信」「思考档位」「只读」并改成
    信件已接入（T073）、回合记录与账本仍待接入，命令列两条旧命令都在并补 config hub letters --task <T> --json，末列仍以
    「是」开头并写到 T073；UI 文档 6.11 第一句保留、第二句改成只剩回合记录与账本待接入，6.13 加了信件抽屉的一段，那一段
    不出现 msg-id、载体、前置条件；text 与 json 代码块一个没加没改（基线 10 个 text、20 个 json）。"""
    arch = read_rel(ARCH_DOC_REL)
    rows = [line for line in arch.splitlines() if line.startswith("| 七端与信箱 |")]
    assert len(rows) == 1, "架构文档 D11 的页面表应有「七端与信箱」一行"
    cells = [cell.strip() for cell in rows[0].strip().strip("|").split("|")]
    assert len(cells) == 4, f"D11 的行仍是 4 列，实际 {len(cells)}"
    problems = []
    for piece in ("未读的信", "思考档位", "只读", "信件已接入（T073）", "回合记录与账本仍待接入"):
        if piece not in cells[1]:
            problems.append(f"D11 行的内容列应含「{piece}」")
    if "接入时补" in cells[1]:
        problems.append("D11 行内容列的「回合记录与信件的只读命令接入时补」应改成信件已接入、回合记录与账本仍待接入")
    for piece in ("config hub status --json", "config hub show --json", "config hub letters --task <T> --json"):
        if piece not in cells[2]:
            problems.append(f"D11 行的命令列应含 {piece}")
    if not cells[3].startswith("是"):
        problems.append(f"D11 行的末列应以「是」开头，实际 {cells[3][:20]}")
    if "T073" not in cells[3]:
        problems.append(f"D11 行的末列应写到 T073（合同写成「是（T072、T073）」），实际 {cells[3][:20]}")
    ui = read_rel(UI_DOC_REL)
    sec = _block(ui, "### 6.11", "\n### ")
    first = "需求与合同、反馈流、推进仍不做；七端与信箱已是一页，见 6.13，只读、不启动角色。"
    second = "接入之后七端与信箱只读回合记录与账本，不启动角色（架构文档 D1、D11）。"
    for piece in (first, second):
        if piece not in sec:
            problems.append(f"UI 文档 6.11 应含「{piece}」")
    if "接入之后七端与信箱只读信箱、回合记录与账本" in sec:
        problems.append("UI 文档 6.11 的第二句应改成只剩回合记录与账本待接入")
    hub = _block(ui, "### 6.13 七端与信箱", "\n### ")
    if not hub:
        problems.append("UI 文档应有「### 6.13 七端与信箱」")
    else:
        for piece in ("抽屉", "信件"):
            if piece not in hub:
                problems.append(f"UI 文档 6.13 应加一段信件抽屉的规格（缺「{piece}」）")
        for bad in ("msg-id", "载体", "前置条件"):
            if bad in hub:
                problems.append(f"UI 文档 6.13 不应出现「{bad}」（信件编号不写 msg-id）")
    for kind, want in (("text", 10), ("json", 20)):
        got = len(re.findall(r"^```" + kind, ui, re.M))
        if got != want:
            problems.append(f"UI 文档的 {kind} 代码块应是基线的 {want} 个（不加不改），实际 {got}")
    fail_if(problems, "文档（S10）")


def test_s11_old_assertions_rewritten():
    """S11 / D09（合同「兼容性」一节）：点名的旧断言按写死的改法改过——t042 的条数正则改 26、时限数组由末五位改成末六位
    （下限「不应少于 23」与「末尾补 60、150、30」不动）；t072 的「26 条」、t042 计数、toBe / toHaveLength 与时限数组末尾
    的 30；三份包内用例加 api.hub.letters.get 一行。只核对这些记号，不逐字钉整行。"""
    problems = []
    t042 = read_rel(T042_REL)
    for piece in ('r"29\\s*条"', "len(values) >= 9:", "values[-9]", "values[-8]", "values[-7]", "values[-6]", "values[-5]", "values[-4]",
                  "values[-3]", "values[-2]", "values[-1]"):
        if piece not in t042:
            problems.append(f"t042 应含「{piece}」")
    for old in ('r"28\\s*条"', "len(values) >= 8:", "三处 28 条", "三处改成 28 条"):
        if old in t042:
            problems.append(f"t042 的「{old}」应按兼容性一节改掉")
    if t042.count("不应少于 23") < 2 or "60、150、30" not in t042:
        problems.append("t042 的下限「不应少于 23」与消息「末尾补 60、150、30」不应改动")
    t072 = read_rel(T072_REL)
    for piece in ('text.count("29 条") < 3', 't042.count("29 条") < 2', '"toBe(29)" not in routes_auth',
                  '"toBe(28)" in routes_auth', '"60, 150, 30, 30, 30, 30, 30, 30, 30]" not in runner', '"toHaveLength(29)" not in argv',
                  '"toHaveLength(28)" in argv'):
        if piece not in t072:
            problems.append(f"t072 应含「{piece}」")
    for old in ('text.count("28 条") < 3', 't042.count("28 条") < 2', '"toBe(28)" not in routes_auth',
                '"toBe(27)" in routes_auth', '"60, 150, 30, 30, 30, 30, 30, 30]" not in runner', '"toHaveLength(28)" not in argv',
                '"toHaveLength(27)" in argv'):
        if old in t072:
            problems.append(f"t072 的「{old}」应按兼容性一节改掉")
    routes_auth = read_rel(ROUTES_TEST_REL)
    runner = read_rel(RUNNER_TEST_REL)
    argv = read_rel(ARGV_TEST_REL)
    if '"api.hub.letters.get": "/api/v1/hub/letters/T072"' not in routes_auth or "toBe(25)" in routes_auth:
        problems.append("routes-auth.test.ts 的示例表应加一行 api.hub.letters.get，条数 25 应改 26")
    if 'name: "api.hub.letters.get"' not in runner or "60, 150, 30, 30, 30]" in runner:
        problems.append("kernel-runner.test.ts 的 CASES 应加一行，时限数组末尾补 30")
    if "toHaveLength(25)" in argv:
        problems.append("argv-templates.test.ts 的 toHaveLength 应改 26")
    fail_if(problems, "旧断言（S11）")
