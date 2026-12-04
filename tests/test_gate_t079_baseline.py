"""T079 战前门禁：站主收件箱——服务第 26 条只读路由、白名单、前端数据层、纯函数、共用信件行、收件箱抽屉与接线
（合同 t079-desktop-owner-inbox.v4，基线 c981e3b2）。

断言范围（DoD 对照）：

- D01 / S01（合同 B1）：服务路由 ``api.hub.inbox.get`` → GET /api/v1/hub/inbox[?unread=1]——pattern、处理器、无参 argv 模板、
  另立的 ``HUB_INBOX_ARGV`` 两条模板与登记表条目逐字（空白不敏感），追加在表末、不标 public，参数不合格的 400（badParam）在路由项的
  handle 里（文本次序不钉，不起内核由 V01 背书）；
  三处条数注释不再写「25 条」，登记表说明末尾补本片那一句；``--unread`` 不并进 READ_ROUTE_ARGV，VALUELESS_FLAGS 不扩。
  401、坏参数各例与「内核退出 1 时 ok 为假」的行为面由 V01 的替身用例背书。
- D02 / S02（合同 B2）：``HUB_INBOX_ALLOW`` 的七条顶层路径、次序与校验器逐字（last 用 200n），信件九条用
  ``HUB_LETTERS_ALLOW.filter(...)`` 复用不另抄；``HUB_LETTERS_ALLOW`` 的路径与两行变异锚点一字未动。合格值放行、越界被遮、
  未登记的键不丢的行为面由 V01 背书。
- D04 / S03、S04（合同 B3、B4）：api.ts 的类型与 getHubInbox()（live 与桩两条分支逐字）；夹具文件的三个导出与样例覆盖面。
- D05 / S05（合同 B5）：四个纯函数的签名与文案（静态记号）。
- D06 / S06、S07（合同 B6、B7）：共用信件行（或合同允许的回退写法）与收件箱抽屉的签名、文案与规矩（静态记号）。
- D07 / S08、S09、S10（合同 B8、B9、B10）：视图与页面的接线记号（按钮是未读段的兄弟元素、无障碍名称、焦点归还、
  模块级引用）；样式只写设计令牌且接进了收件箱抽屉。
- D09 / S11（合同「兼容性」一节）：点名的旧断言已按写死的改法改过；t076 S10 的三组记号换了一代（marks_new 28 系五条、
  marks_27_in 27 系两条、marks_old 27 系七条），它查 t073 用的 T073_COUNT_NEW / OLD 与 t073 的应含清单对得上（互钉链自洽）。
- D03（真内核一致）与各处行为面（四态、只认最后一次请求、互斥、焦点）：本文件没有探针（这一回合 desktop/web 下没有
  node_modules，装不了依赖；见交付信），由 V01、V02 的包内用例与战后白盒测试背书。
- D08（T073 既有行为不变）里能静态核对的部分在 S06；D10、D11（范围、报告）由调度器范围门禁与审核端管，本文件不重复。

基线（c981e3b2）上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：
模块级只导入标准库，仓库文件的读取都在用例函数里；本文件不用 ``pipeline`` 夹具，不起 npm，全量 pytest 里照常跑。
"""

import ast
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
T073_REL = "tests/test_gate_t073_baseline.py"
T076_REL = "tests/test_gate_t076_baseline.py"

API_REL = f"{SRC_REL}/api.ts"
MOCK_REL = f"{SRC_REL}/mock/hub-inbox.ts"
LOGIC_REL = f"{RO_REL}/hub-logic.ts"
VIEW_REL = f"{RO_REL}/hub-StatusView.tsx"
LETTERS_DRAWER_REL = f"{RO_REL}/hub-LettersDrawer.tsx"
INBOX_DRAWER_REL = f"{RO_REL}/hub-InboxDrawer.tsx"
CSS_REL = f"{RO_REL}/hub-styles.css"
PAGE_REL = f"{SRC_REL}/pages/HubStatusPage.tsx"

# B1：路由名、pattern、处理器、argv 模板与登记表条目（合同逐字；比对时去掉全部空白、单引号当双引号）
ROUTE = "api.hub.inbox.get"
PREV_ROUTE = "api.plugins.verify"
PATTERN_WANT = 'exact("/api/v1/hub/inbox")'
HANDLER_RE = r'jsonRoute\(state,.{1,240}?at\("api\.hub\.inbox\.get",DEFAULT_TIMEOUT\),input,HUB_INBOX_ALLOW\)'
BAD_PARAM_WANT = 'badParam("收件箱参数不合格（只接受 unread=1）")'
ARGV_WANT = '"api.hub.inbox.get": ["config", "hub", "letters", "--to=站主", "--last=200", "--json"]'
INBOX_ARGV_DECL = "export const HUB_INBOX_ARGV: Readonly<Record<string, readonly string[]>> = {"
INBOX_ARGV_UNREAD_WANT = ('"api.hub.inbox.get.unread": ["config", "hub", "letters", "--to=站主", "--last=200", "--unread", '
                          '"--json"]')
SPEC_WANT = '{ name: "api.hub.inbox.get", path: "/api/v1/hub/inbox", timeoutSeconds: DEFAULT_TIMEOUT }'
# readroutes.ts 里写「28 条」的三处（文件头、readRoutes() 说明、登记表说明）改掉之后不该再有；「29 条」的三个说法应在
OLD_COUNT_NOTES = ("// 28 条只读数据路由", "建 28 条读路由", "28 条读路由的登记表")
NEW_COUNT_NOTES = ("29 条只读数据路由", "建 29 条读路由", "29 条读路由的登记表")
LETTERS_NOTE_KEEP = ("本片加的 hub letters 读路由（第 24 条）：GET /api/v1/hub/letters/<T> → config hub letters "
                     "--task=<T> --json，时限 30 秒（DEFAULT_TIMEOUT）。")
VERIFY_NOTE_KEEP = ("本片加的 plugins verify 读路由（第 25 条）：GET /api/v1/plugins-verify?id=<插件 id> → "
                    "plugins verify [--id] --json，时限 30 秒（DEFAULT_TIMEOUT）。")
INBOX_NOTE_WANT = ("本片加的 hub inbox 读路由（第 26 条）：GET /api/v1/hub/inbox[?unread=1] → config hub letters "
                   "--to=站主 --last=200 [--unread] --json，时限 30 秒（DEFAULT_TIMEOUT）。")
VALUELESS_FLAGS_WANT = 'VALUELESS_FLAGS = new Set(["--version", "--json"])'

# B2：HUB_INBOX_ALLOW 逐条写下的七条顶层路径（信件九条由 HUB_LETTERS_ALLOW 展开而来，不在这里重复）
INBOX_ALLOW_HEAD = [
    (["schema_version"], 'allowEnum("hub-inbox.v1")'),
    (["to"], 'allowEnum("站主")'),
    (["task"], "allowEnum(null)"),
    (["unread_only"], "allowEnum(true,false)"),
    (["last"], "allowEnum(200n)"),
    (["total"], "allowNonNegativeInt"),
    (["unread"], "allowNonNegativeInt"),
]
LETTERS_REUSE_WANT = '...HUB_LETTERS_ALLOW.filter(([path]) => path[0] === "letters")'
# HUB_LETTERS_ALLOW 的 11 条路径（T073 S02 钉过的；本片一字不动）
HUB_LETTERS_PATHS = [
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
# redaction.ts 的两行变异锚点：全文件各只能出现一次
ANCHORS = ('[["running_turns", "*"], allowPreviewText],',
           '[["hub_changes", "*", "after", "model"], allowPreviewName],')

# B3：api.ts 的类型与读函数（合同逐字）
HUB_INBOX_DATA_FIELDS = ("schema_version: string; to: string; task: string | null; unread_only: boolean; last: number; "
                         "total: number; unread: number; letters: HubLetter[];")
READER_WANT = "export function getHubInbox(unreadOnly: boolean): Promise<Envelope<HubInboxData>>"
LIVE_WANT = "client.get<HubInboxData>('/api/v1/hub/inbox', unreadOnly ? { unread: '1' } : undefined, 30)"
COMMAND_WANT = ("['config', 'hub', 'letters', '--to=站主', '--last=200', ...(unreadOnly ? ['--unread'] : []), "
                "'--json']")
#: 实参表里的尾逗号不计数：api.ts 既有的 read(…, (mode) => okEnvelope(…),) 就是带尾逗号的多行写法
#: 桩分支：read(<command>, (mode) => okEnvelope(<同一个 command>, mode === 'empty' ? 空样例 : 按 unreadOnly 取样例))
STUB_RE = (r'read\((\w+),\(mode\)=>okEnvelope\(\1,mode==="empty"\?clone\(EMPTY_HUB_INBOX\):'
           r'clone\(unreadOnly\?HUB_INBOX_UNREAD:HUB_INBOX_DATA\),?\),?\)')

# B5：四个纯函数的声明（合同逐字；空白不敏感）与文案
INBOX_PURE_FUNCTIONS = (
    "export function hubInboxSummary(total: number, unread: number): string",
    "export function hubInboxButtonLabel(unread: number): string",
    "export function hubInboxTaskLabel(taskId: string | null): string",
    "export function hubInboxEmptyText(unreadOnly: boolean): string",
)
# T073 的七个纯函数：既有导出一个不改
LETTERS_PURE_FUNCTIONS = ("hubLetterName", "hubLetterStage", "hubLetterTypeTone", "hubLetterTime", "hubLetterBodyParts",
                          "hubLettersNewestFirst", "hubLetterTruncatedNote")
INBOX_TEXTS = ("共${total}封，未读${unread}封", "站主收件箱，${unread}封未读", '"站主收件箱"',
               '"没有发给站主的信"', '"没有未读的信"', '"—"')
#: 概况行在 total > 200 时接的后半句：200 写成字面量，或写成插值的常量名（同一个数），都认；措辞本身逐字
INBOX_LAST_RE = r'，显示最近(?:200|\$\{[A-Za-z_$][\w$]*\})封'

# B6：共用信件行（合同逐字）
ROW_DECL_WANT = "export function HubLetterRow({ letter, expanded, onToggle, taskLabel, action }: { letter: HubLetter; expanded: boolean; onToggle: () => void; taskLabel?: string | null; action?: ReactNode })"
LETTERS_DRAWER_PROPS_WANT = "{ task, title, load }"
LETTERS_DRAWER_TYPE_WANT = "{ task: string; title: string | null; load: HubLettersReader }"
ROW_CLASSES = ("hub-letter__head", "hub-letter__at tt-num", "hub-letter__who", "hub-letter__first", "hub-letter__rest",
               "hub-letters__hint")
ROW_TASK_LABEL_WANT = "taskLabel={hubInboxTaskLabel(letter.task_id)}"

# B7：收件箱抽屉（合同逐字）
INBOX_READER_WANT = "export type HubInboxReader = (unreadOnly: boolean) => Promise<Envelope<HubInboxData>>;"
INBOX_DRAWER_DECL_WANT = "export function HubInboxDrawer({ load }: { load: HubInboxReader })"
INBOX_RANGE_LABEL_WANT = 'aria-label="收件箱范围"'
# 文案按文本查（去空白后比）：合同 B7 没有钉引号，JSX 文本（照 hub-LettersDrawer.tsx 的写法）与字符串字面量都认
INBOX_DRAWER_TEXTS = ("正在读取…", "没能读到收件箱", "重试", "全部", "未读", "<ul")
INBOX_LOGIC_IMPORTS = ("hubInboxEmptyText", "hubInboxSummary", "hubInboxTaskLabel", "hubLettersNewestFirst")

# B8：视图接线（合同逐字）
VIEW_PROPS_WANT = ("getLetters:HubLettersReader", "getInbox:HubInboxReader")
INBOX_BUTTON_WANT = ("data-hub-inbox-button", 'variant="secondary"', 'size="sm"', "aria-label={hubInboxButtonLabel(")
FOCUS_WANT = "rootRef.current?.querySelector<HTMLButtonElement>('[data-hub-inbox-button]')?.focus()"
VIEW_KEEP = ('<pclassName="hub__unread"data-hub-unread>', "<HubLettersDrawerkey=", "load={getLetters}")

# 合同禁用的写法（新源码连注释都算）与抽屉源码里禁用的属性
BANNED_WORDS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
NEW_SOURCES = (MOCK_REL, INBOX_DRAWER_REL)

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
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T079 的新文件）"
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


def _decl_shape(text):
    """声明的比对形：_flat 之后再去掉 `}`、`)` 前面的尾逗号与尾分号（多行写法的尾逗号不算改了签名）。"""
    return _flat(re.sub(r"[,;]\s*(?=[}\)])", "", text))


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
    """文件导出了名为 name 的函数：export function 与 export const 箭头函数都认。"""
    return bool(re.fullmatch(_RE_EXPORT, name)) and bool(
        re.search(r"export\s+(?:function\s+" + re.escape(name) + r"\b|const\s+" + re.escape(name) + r"\b)", text))


def _interface_body(text, name):
    """export interface <name> { … } 的大括号里那一截，按括号配对取（写成一行或多行都认；找不到给空串）。"""
    m = re.search(r"export\s+interface\s+" + re.escape(name) + r"\s*\{", text)
    if not m:
        return ""
    depth = 1
    for index in range(m.end(), len(text)):
        depth += {"{": 1, "}": -1}.get(text[index], 0)
        if depth == 0:
            return text[m.end():index]
    return ""


def _fn_region(code, head):
    """从 head 那个声明起、到下一个顶层 export 之前的一段（顶层函数的函数体用；找不到给空串）。"""
    start = code.find(head)
    if start < 0:
        return ""
    end = code.find("\nexport ", start)
    return code[start:end if end >= 0 else len(code)]


def _importing(text, module_spec, names):
    """去注释后的 text 里有一条从 module_spec 的 import，且 names 都在这条 import 的大括号里。"""
    found = [False] * len(names)
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module_spec) + r"['\"]", strip_ts_comments(text)):
        for index, name in enumerate(names):
            if re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)):
                found[index] = True
    return found


def _after(haystack, later, earlier):
    """haystack 里 later 出现在 earlier 之后（两个都得在）。"""
    return haystack.find(earlier) >= 0 and haystack.find(later) > haystack.find(earlier)


def _allow_paths(block):
    """白名单数组字面量里逐条写的路径（[["a", "b"], 校验器] 的前半）；展开（...）来的条目不计。"""
    body = _one_quote(strip_ts_comments(block))
    return [re.findall(r'"([^"]+)"', item) for item in re.findall(r"\[(\[[^\]]*\])\s*,", body)]


def _allow_validators(block):
    """白名单数组字面量里逐条写的校验器（allowEnum(...) 原样，其余是函数名）；与 _allow_paths 的条目一一对应。"""
    body = _one_quote(strip_ts_comments(block))
    return re.findall(r"\[\s*\[[^\]]*\]\s*,\s*(allowEnum\s*\([^()]*\)|[A-Za-z_$][\w$]*)", body)


def _enum_shape(src):
    """枚举校验器的比对形：空白、引号写法与调用里的尾逗号都不计。"""
    return re.sub(r",+\)", ")", _flat(src))


def _banned_problems(rel, words=BANNED_WORDS):
    """一份源码（连注释）里不许出现的写法。"""
    that = read_rel(rel)
    return [f"{rel} 连注释都不应出现 {word}" for word in words if word in that]


def _s11_required(text, read_line):
    """t073 S11 里核对某份旧门禁的应含清单：read_line 那一行起、到下一个 for old in ( 之前的那一段。"""
    start = text.find(read_line)
    if start < 0:
        return ""
    end = text.find("for old in (", start)
    return text[start:end if end >= 0 else len(text)]


def _literal_tuple(text, name):
    """Python 源码 text 里 ``name = (…)`` 那个元组各字符串字面量的值（右括号在行尾；找不到给空表）。"""
    m = re.search(r"(?<![\w])" + re.escape(name) + r"\s*=\s*\((.*?)\)\s*\n", text, re.S)
    if not m:
        return []
    values = []
    for lit in re.findall(r'''r?'[^']*'|r?"[^"]*"''', m.group(1)):
        # 原始字符串字面量直接去前缀与引号（t076 的两条条数常量是原始字符串；去掉 r 前缀再求值，反斜杠数就错了）
        values.append(lit[2:-1] if lit[:2] in ("r'", 'r"', "R'", 'R"') else ast.literal_eval(lit))
    return values


# S11：四份旧门禁与三份包内用例按合同「兼容性」一节改过的记号（只核对「含这几项」「旧值已经不在」，不逐字钉整行）
#: t042 源码里的条数正则是原始字符串，文件文本里只有一个反斜杠：这里也用原始字符串写（T076 热修补的教训）。
T042_COUNT_NEW = r'r"29\s*条"'
T042_COUNT_OLD = r'r"28\s*条"'
T042_WANT = (T042_COUNT_NEW, "len(values) >= 9:", "values[-9]", "values[-8]", "values[-7]", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]",
             "values[-1]", "三处改成 29 条")
T042_OLD = (T042_COUNT_OLD, "len(values) >= 8:", "三处改成 28 条")
#: 时限数组末九位的条件与消息（t042 与 t076 的 T042_TAIL 都是这一组；条件逐字、空白不敏感）
T042_TAIL = (
    ('if values[-9] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):', "倒数第九个值应是 60（providers），实际 {values[-9]}"),
    ('if values[-8] not in ("150", "QUIZS_LIVE_TIMEOUT"):', "倒数第八个值应是 150（live），实际 {values[-8]}"),
    ('if values[-7] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第七个值应是 30（hub status），实际 {values[-7]}"),
    ('if values[-6] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第六个值应是 30（hub letters），实际 {values[-6]}"),
    ('if values[-5] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第五个值应是 30（plugins verify），实际 {values[-5]}"),
    ('if values[-4] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第四个值应是 30（hub inbox），实际 {values[-4]}"),
    ('if values[-3] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第三个值应是 30（hub metrics），实际 {values[-3]}"),
    ('if values[-2] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第二个值应是 30（hub turns），实际 {values[-2]}"),
    ('if values[-1] not in ("30", "DEFAULT_TIMEOUT"):', "最后一个值应是 30（hub reports），实际 {values[-1]}"),
)
# t072：这些记号都写在它自己的 S11 里，整份文件查（与 t076 S10 对 t072 的应含、禁含清单同一组）
T072_WANT = ('text.count("29 条") < 3', 't042.count("29 条") < 2', '"toBe(29)" not in routes_auth',
             '"toBe(28)" in routes_auth', '"60, 150, 30, 30, 30, 30, 30, 30, 30]" not in runner', '"toHaveLength(29)" not in argv',
             '"toHaveLength(28)" in argv')
T072_OLD = ('text.count("28 条") < 3', 't042.count("28 条") < 2', '"toBe(28)" not in routes_auth',
            '"toBe(27)" in routes_auth', '"60, 150, 30, 30, 30, 30, 30, 30]" not in runner', '"toHaveLength(28)" not in argv',
            '"toHaveLength(27)" in argv')
#: 同一个条数正则记号写在 t073 的 Python 源码里：非原始字符串（文件文本里两个反斜杠）或原始字符串（一个），两种都认。
T073_COUNT_NEW = (r'r"29\\s*条"', r'r"29\s*条"')
T073_T042_WANT = ("len(values) >= 9:", "values[-9]", "values[-8]", "values[-7]", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]", "values[-1]")
#: t073 自己的三条直查与对 t042 的禁含清单（26 系留在禁含清单里）
T073_DIRECT_WANT = ('"toBe(25)" in routes_auth', '"60, 150, 30, 30, 30]" in runner', '"toHaveLength(25)" in argv',
                    "条数 25 应改 26", "三处改成 28 条")
# t076：条数常量、T042_TAIL、S01 的两处与 S10 的应含清单
#: t076 的源码里这两条常量是单引号原始字符串（T042_COUNT_NEW = r'r"26\s*条"'），外层的 r'…' 也是记号的一部分
T076_T042_COUNT_NEW = "T042_COUNT_NEW = r'" + T042_COUNT_NEW + "'"
T076_T042_COUNT_OLD = "T042_COUNT_OLD = r'" + T042_COUNT_OLD + "'"
T076_WANT = (T076_T042_COUNT_NEW, T076_T042_COUNT_OLD, "三处改成 29 条",
             "marks_28_in", "应改成 29 条", "应写「29 条」") + T072_WANT
#: t076 S10 的 marks_old 换成 27 系七条（照 T073→T076 的先例：上一代的 marks_new 五条与 marks_<旧>_in 两条搬进 marks_old）。
#: 这七条基线的 t076 里就有（在 marks_new 与 marks_26_in 里），不能整份文件禁，只核对它们落在了 marks_old 里。
T076_MARKS_OLD = ('text.count("28 条") < 3', 't042.count("28 条") < 2', '"toBe(28)" not in routes_auth',
                  '"toBe(27)" in routes_auth', '"60, 150, 30, 30, 30, 30, 30, 30]" not in runner', '"toHaveLength(28)" not in argv',
                  '"toHaveLength(27)" in argv')
#: t076 里整份文件禁的只有这几条（S01 的两条消息、T042_COUNT_NEW 与改名了的 marks_26_in），合同都改成 28 系或新名
T076_OLD = ("应改成 28 条", "应写「28 条」", "marks_27_in", "T042_COUNT_NEW = r'" + T042_COUNT_OLD + "'")
# 三份包内用例
ROUTES_AUTH_ROW_WANT = '"api.hub.inbox.get": "/api/v1/hub/inbox"'
RUNNER_ROW_WANT = 'name: "api.hub.inbox.get"'
RUNNER_TAIL_NEW = '"60, 150, 30, 30, 30, 30, 30, 30, 30]"'
RUNNER_TAIL_OLD = '"60, 150, 30, 30, 30, 30, 30, 30]"'


def test_s01_service_route():
    """S01 / D01（合同 B1）：readroutes.ts 加 GET /api/v1/hub/inbox——pattern、处理器、无参 argv 模板、另立的 HUB_INBOX_ARGV
    与登记表条目逐字（空白不敏感），四处都排在 api.plugins.verify 之后，不标 public，参数不合格的 400
    （badParam）在路由项的 handle 里（文本次序不钉）；--unread 不并进 READ_ROUTE_ARGV；import 里带 HUB_INBOX_ALLOW；三处「28 条」的旧说法不在了，
    第 24、25 条与「第 20 条」的说明原文保留，末尾补本片那一句，去注释后不出现 WRITE；argv-templates 的 VALUELESS_FLAGS
    不扩并带上 HUB_INBOX_ARGV。401 与「内核退出 1 时 ok 为假」由 V01 背书。"""
    need_file(READROUTES_REL)
    text = read_rel(READROUTES_REL)
    code = strip_ts_comments(text)
    quoted = _one_quote(code)
    flat = _flat(code)
    problems = []
    for label, piece in (("无参 argv 模板", ARGV_WANT), ("另立表的带 --unread 模板", INBOX_ARGV_UNREAD_WANT),
                         ("登记表条目", SPEC_WANT), ("参数不合格的 400", BAD_PARAM_WANT), ("另立的 argv 表", INBOX_ARGV_DECL)):
        if _flat(piece) not in flat:
            problems.append(f"readroutes.ts 应含逐字片段（空白不敏感，{label}）：{piece}")
    route_at = quoted.find(f'name: "{ROUTE}"')
    if route_at < 0:
        problems.append(f'readRoutes() 的路由项应有 name: "{ROUTE}"')
    else:
        route = quoted[route_at:quoted.find("},", route_at)]
        route_flat = _flat(route)
        if _flat(PATTERN_WANT) not in route_flat:
            problems.append(f"新路由的 pattern 应逐字是 {PATTERN_WANT}")
        if re.search(r"\bpublic\b", route):
            problems.append("新路由不标 public（不带会话 401）")
        if _flat(BAD_PARAM_WANT) not in route_flat:
            problems.append('路由项的 handle 里应有 badParam("收件箱参数不合格（只接受 unread=1）")（不合格回 400；先判坏参数'
                            '还是先给合格分支不看文本次序，不起内核由 V01 背书）')
        if not re.search(HANDLER_RE, route_flat):
            problems.append("处理器应走 jsonRoute(state, argv, at(\"api.hub.inbox.get\", DEFAULT_TIMEOUT), input, HUB_INBOX_ALLOW)")
        if "searchParams" not in route:
            problems.append("路由项应读查询参数（只认没有参数或恰好一个 unread=1）")
        for piece in ('"--to=站主"', '"--last=200"', '"--unread"', '"--json"'):
            if piece not in route_flat:
                problems.append(f"路由项的 argv 应含 {piece}")
        if "--task" in route:
            problems.append("收件人不开放成参数：路由项的 argv 不应带 --task")
    routes = _block(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    names = re.findall(r'name:\s*"([^"]+)"', _one_quote(routes))
    if (names.count(ROUTE) != 1 or PREV_ROUTE not in names or names.index(ROUTE) < names.index(PREV_ROUTE)):
        problems.append(f"readRoutes() 里 {ROUTE} 应只有一条并排在 {PREV_ROUTE} 之后")
    argv_block = _block(text, "export const READ_ROUTE_ARGV", "\n}")
    if _flat(ARGV_WANT) not in _flat(argv_block) or not _after(argv_block, ROUTE, PREV_ROUTE):
        problems.append(f"READ_ROUTE_ARGV 里应有无参模板并排在 {PREV_ROUTE} 之后")
    if "--unread" in strip_ts_comments(argv_block):
        problems.append("--unread 不含 =，不应并进 READ_ROUTE_ARGV（照 FOLLOW_ARGV 另立一张表）")
    inbox_argv = _block(text, "export const HUB_INBOX_ARGV", "\n}")
    if (not inbox_argv or _flat(ARGV_WANT) not in _flat(inbox_argv)
            or _flat(INBOX_ARGV_UNREAD_WANT) not in _flat(inbox_argv)
            or _one_quote(strip_ts_comments(inbox_argv)).count('"api.hub.inbox.get') != 2):
        problems.append("应另立 export const HUB_INBOX_ARGV，恰好两条模板：无参与带 --unread 的（合同 B1 逐字）")
    specs = _block(text, "export const READ_ROUTE_SPECS", "\n];")
    if _flat(SPEC_WANT) not in _flat(specs) or not _after(specs, ROUTE, PREV_ROUTE) or specs.count(ROUTE) != 1:
        problems.append(f"READ_ROUTE_SPECS 里应只有一条 {ROUTE} 的登记项并排在 {PREV_ROUTE} 之后（追加在表末）")
    if not re.search(r"import\s*\{[^}]*\bHUB_INBOX_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction" 引入 HUB_INBOX_ALLOW')
    for old in OLD_COUNT_NOTES:
        if old in text:
            problems.append(f"readroutes.ts 的「{old}」应改成 29 条")
    for new in NEW_COUNT_NOTES:
        if new not in text:
            problems.append(f"readroutes.ts 应写「{new}」（条数 28 改 29）")
    notes_at = [text.find(note) for note in (LETTERS_NOTE_KEEP, VERIFY_NOTE_KEEP, INBOX_NOTE_WANT)]
    if min(notes_at) < 0 or notes_at != sorted(notes_at):
        problems.append("登记表说明里第 24、25 条那两句原文保留，并在其后补上逐字的一句：" + INBOX_NOTE_WANT)
    if "api.hub.roles.get 是第 20 条" not in text:
        problems.append("「api.hub.roles.get 是第 20 条（追加在表末）」原文应保留")
    if re.search(r"\bWRITE\b", code):
        problems.append("去注释后不应出现 WRITE")
    argv_test = read_rel(ARGV_TEST_REL)
    if _flat(VALUELESS_FLAGS_WANT) not in _flat(strip_ts_comments(argv_test)):
        problems.append("argv-templates.test.ts 的 VALUELESS_FLAGS 不应扩（仍只有 --version 与 --json）")
    if "HUB_INBOX_ARGV" not in argv_test or "--unread" not in argv_test:
        problems.append("argv-templates.test.ts 应加一个独立 describe 让 HUB_INBOX_ARGV 的两条模板过内核真正的解析器")
    fail_if(problems, "服务路由（S01）")


def test_s02_whitelist_allow():
    """S02 / D02（合同 B2）：redaction.ts 导出 HUB_INBOX_ALLOW，逐条写的恰好七条顶层路径、次序与校验器逐字（last 是
    allowEnum(200n)），信件九条由 ...HUB_LETTERS_ALLOW.filter(...) 展开而来、不另抄一份，合计 16 条；说明注释写明出处与
    「last 是 bigint」；HUB_LETTERS_ALLOW 的 11 条路径与两行变异锚点一字未动。合格值放行、越界被遮、未登记的键不丢的行为面
    由 V01 的替身用例背书。"""
    need_file(REDACTION_REL)
    text = read_rel(REDACTION_REL)
    block = _block(text, "export const HUB_INBOX_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const HUB_INBOX_ALLOW: AllowList = [ … ]（基线上还没有）"
    body = _flat(strip_ts_comments(block))
    got = [(path, _enum_shape(validator)) for path, validator in zip(_allow_paths(block), _allow_validators(block))]
    want = [(path, _flat(validator)) for path, validator in INBOX_ALLOW_HEAD]
    assert got == want, ("HUB_INBOX_ALLOW 逐条写的七条顶层路径与校验器应逐字是（次序照合同；last 必须写 allowEnum(200n)，"
                         f"内核的 200 经 pyjson 解析成 bigint）：\n{want}\n实际：\n{got}")
    problems = []
    if _flat(LETTERS_REUSE_WANT) not in body:
        problems.append("信件九条应写成 " + LETTERS_REUSE_WANT + "（复用 HUB_LETTERS_ALLOW，不抄一份）")
    rest = body.replace(_flat(LETTERS_REUSE_WANT), "")
    if '"letters"' in rest:
        problems.append("信件的路径不应在 HUB_INBOX_ALLOW 里另抄一份（合同：复用，不抄）")
    letters_block = _block(text, "export const HUB_LETTERS_ALLOW", "\n];")
    letter_paths = _allow_paths(letters_block)
    if letter_paths != HUB_LETTERS_PATHS:
        problems.append(f"HUB_LETTERS_ALLOW 的 11 条路径应一字不动，实际 {letter_paths}")
    letter_count = sum(1 for path in letter_paths if path and path[0] == "letters")
    if len(got) + letter_count != 16 or rest.count("[[") != len(got):
        problems.append(f"HUB_INBOX_ALLOW 应恰好 16 条路径（7 条顶层 + HUB_LETTERS_ALLOW 里 {letter_count} 条 letters.* 展开），"
                        f"实际 {rest.count('[[') + letter_count}")
    decl_at = text.find("export const HUB_INBOX_ALLOW")
    window = text[max(0, decl_at - 6000):decl_at]
    for token in ("bigint", "hub letters", "--to"):
        if token not in window:
            problems.append(f"HUB_INBOX_ALLOW 的说明注释应写清取值出处与「last 是 bigint」的理由（缺「{token}」）")
    for anchor in ANCHORS:
        if text.count(anchor) != 1:
            problems.append(f"变异锚点应一字不动、全文件只出现一次：{anchor}（实际 {text.count(anchor)} 次）")
    fail_if(problems, "白名单（S02）")


def test_s03_api_reader():
    """S03 / D04（合同 B3）：api.ts 导出 HubInboxData 与 getHubInbox(unreadOnly)——live 分支逐字打 /api/v1/hub/inbox
    （未读时带 unread=1，30 秒），桩分支走 read()、command 与参数一致并给样例或空样例；HubInboxData 的字段摊平后逐字相等
    （字段名、次序、类型不改；末项的分号写不写都认，写成一行或多行都认）；文件头的「14 个读函数」不改（t072 S03 钉着它）。"""
    need_file(API_REL)
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    problems = []
    got = _interface_body(code, "HubInboxData")
    if not got:
        problems.append("api.ts 应导出 export interface HubInboxData（基线上还没有）")
    elif _flat(got).rstrip(";") != _flat(HUB_INBOX_DATA_FIELDS).rstrip(";"):
        problems.append(f"HubInboxData 的字段应逐字是 {HUB_INBOX_DATA_FIELDS}")
    fn = _fn_region(code, "export function getHubInbox(")
    if not fn:
        problems.append(f"api.ts 应含 {READER_WANT}（基线上还没有）")
    else:
        flat = _flat(fn)
        if _flat(READER_WANT) not in flat:
            problems.append(f"api.ts 应含逐字片段「{READER_WANT}」")
        if _flat(LIVE_WANT) not in flat:
            problems.append(f"getHubInbox 的 live 分支应含逐字片段「{LIVE_WANT}」")
        if _flat(COMMAND_WANT) not in flat:
            problems.append(f"桩分支的 command 应逐字是 {COMMAND_WANT}")
        if not re.search(STUB_RE, flat):
            problems.append("桩分支应是 read(command, (mode) => okEnvelope(command, mode === 'empty' ? clone(EMPTY_HUB_INBOX) : "
                            "clone(unreadOnly ? HUB_INBOX_UNREAD : HUB_INBOX_DATA)))")
    if "14 个读函数" not in text[:800]:
        problems.append("api.ts 文件头应仍写「14 个读函数」（本片不改）")
    fail_if(problems, "前端数据层（S03）")


def test_s04_mock_fixture():
    """S04 / D04（合同 B4）：mock/hub-inbox.ts 导出 HUB_INBOX_DATA、HUB_INBOX_UNREAD、EMPTY_HUB_INBOX，从 ../api 只
    import type；样例有未读与已读、至少一封多行正文、一封 body_truncated 为 true、一封正文含 <b>x</b> 与链接文字、事由跨
    几个主任务，total 与 unread 和信件对得上；未读那份 unread_only 为 true；空样例的 letters 是空数组且 total/unread 为 0。
    条数从夹具本身数出来（信件的 msg_id 个数、unread 为 true 的个数）。"""
    need_file(MOCK_REL)
    text = read_rel(MOCK_REL)
    code = strip_ts_comments(text)
    problems = [f"夹具应导出 {name}" for name in ("HUB_INBOX_DATA", "HUB_INBOX_UNREAD", "EMPTY_HUB_INBOX")
                if not re.search(r"export const " + name + r"\b", code)]
    problems += _api_imports_type_only(text, "../api")
    problems += _banned_problems(MOCK_REL)
    if '{"' in text:
        problems.append("夹具里不应出现 JSON 形状的正文")
    data = _fn_region(code, "export const HUB_INBOX_DATA")
    unread = _fn_region(code, "export const HUB_INBOX_UNREAD")
    empty = _fn_region(code, "export const EMPTY_HUB_INBOX")
    if data:
        for pattern, label in ((r"unread\s*:\s*true", "未读"), (r"unread\s*:\s*false", "已读")):
            if not re.search(pattern, data):
                problems.append(f"HUB_INBOX_DATA 的样例应有一封{label}的信")
        if not (re.search(r"\\n", data) or re.search(r"`[^`]*\n[^`]*`", data)):
            problems.append("HUB_INBOX_DATA 的样例应至少有一封多行正文")
        if not re.search(r"body_truncated\s*:\s*true", data):
            problems.append("HUB_INBOX_DATA 的样例应有一封 body_truncated 为 true")
        if "<b>x</b>" not in data:
            problems.append("HUB_INBOX_DATA 的样例应有一封正文里含 <b>x</b>")
        if not re.search(r"https?://", data):
            problems.append("HUB_INBOX_DATA 的样例应有一封正文里带链接文字")
        tasks = set(re.findall(r"task_id\s*:\s*['\"](T[0-9]{3,6})", data))
        if len(tasks) < 2:
            problems.append(f"HUB_INBOX_DATA 的事由应跨几个主任务，实际 {sorted(tasks)}")
        total = re.search(r"(?m)^\s*total\s*:\s*([0-9]+)", data)
        unread_total = re.search(r"(?m)^\s*unread\s*:\s*([0-9]+)", data)
        letters_n = len(re.findall(r"msg_id\s*:", data))
        unread_n = len(re.findall(r"unread\s*:\s*true", data))
        if total is None or int(total.group(1)) != letters_n:
            problems.append(f"HUB_INBOX_DATA 的 total 应等于信件的封数（{letters_n}），实际 {total.group(1) if total else '找不到'}")
        if unread_total is None or int(unread_total.group(1)) != unread_n:
            problems.append(f"HUB_INBOX_DATA 的 unread 应等于未读信件的封数（{unread_n}），"
                            f"实际 {unread_total.group(1) if unread_total else '找不到'}")
    if unread and not re.search(r"unread_only\s*:\s*true", unread):
        problems.append("HUB_INBOX_UNREAD 对应 --unread 那一次读取，unread_only 应是 true")
    if not empty or not re.search(r"letters\s*:\s*\[\s*\]", empty) or not re.search(r"total\s*:\s*0\b", empty) \
            or not re.search(r"unread\s*:\s*0\b", empty):
        problems.append("EMPTY_HUB_INBOX 的 letters 应是空数组，total 与 unread 应是 0")
    fail_if(problems, "夹具（S04）")


def test_s05_logic_static():
    """S05 / D05（合同 B5）：纯函数文件导出四个收件箱函数（签名逐字），概况行、按钮名称、两种空态文案与主任务号的形状都在；
    T073 的七个纯函数仍导出；从 ../../api 只 import type，不碰 DOM 与计时器。行为面由 V02 的包内用例背书。"""
    need_file(LOGIC_REL)
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = _api_imports_type_only(text, "../../api")
    for decl in INBOX_PURE_FUNCTIONS:
        if _flat(decl) not in flat:
            problems.append(f"纯函数文件应含声明（合同 B5 逐字）：{decl}")
    for piece in INBOX_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"纯函数文件应含逐字片段「{piece}」（合同 B5）")
    if not re.search(INBOX_LAST_RE, flat):
        problems.append("hubInboxSummary 在 total > 200 时应接「，显示最近 200 封」（200 写成字面量或插值的常量名都认，合同 B5）")
    if not re.search(r"\^T\(?(?:\[0-9\]|\\+d)\{3,6\}", code):
        problems.append("hubInboxTaskLabel 应按 ^T[0-9]{3,6} 取 task_id 开头的主任务号")
    for name in LETTERS_PURE_FUNCTIONS:
        if not _exports(code, name):
            problems.append(f"T073 的纯函数 {name} 仍应导出（既有导出一个不改）")
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    fail_if(problems, "纯函数文件（S05）")


def test_s06_shared_letter_row():
    """S06 / D06、D08（合同 B6）：hub-LettersDrawer.tsx 里那一段 <li> 抽成同一文件里导出的 HubLetterRow（签名逐字），
    HubLettersDrawer 的 props 逐字不改、展开状态仍由父组件持有、类名与 Tag 都还在，收件箱抽屉引用它并传
    taskLabel={hubInboxTaskLabel(letter.task_id)}；若按合同的回退条件走第二条路，收件箱抽屉自己写 <li className="hub-letter">
    的行也算。两种写法下信件行都不用 dangerouslySetInnerHTML、内联 style、role="status"。逐字相同的 DOM 由 V02 背书。"""
    need_file(LETTERS_DRAWER_REL)
    need_file(INBOX_DRAWER_REL)
    text = read_rel(LETTERS_DRAWER_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    inbox_code = strip_ts_comments(read_rel(INBOX_DRAWER_REL))
    inbox_flat = _flat(inbox_code)
    problems = []
    if _flat("export type HubLettersReader = (task: string) => Promise<Envelope<HubLettersData>>;") not in flat:
        problems.append("HubLettersReader 类型应仍在 hub-LettersDrawer.tsx 里导出（T073 的记号）")
    for piece in (LETTERS_DRAWER_PROPS_WANT, LETTERS_DRAWER_TYPE_WANT, "hub-letter", "aria-expanded", "<ul") + ROW_CLASSES:
        if _flat(piece) not in flat:
            problems.append(f"hub-LettersDrawer.tsx 应仍含逐字片段「{piece}」")
    if not all(_importing(text, "./hub-logic", LETTERS_PURE_FUNCTIONS)):
        problems.append("信件抽屉应仍从 ./hub-logic 引 T073 的七个纯函数")
    if not _importing(text, "../../components", ("Tag",))[0]:
        problems.append("信件行的标签仍应用组件库的 Tag（hub-LettersDrawer.tsx 从 ../../components 引）")
    if "setExpanded" not in code:
        problems.append("信件的展开状态（Set）仍应由 HubLettersDrawer 持有")
    shared = (_decl_shape(ROW_DECL_WANT) in _decl_shape(code)
              and all(_importing(inbox_code, "./hub-LettersDrawer", ("HubLetterRow",))) and "<HubLetterRow" in inbox_flat)
    own = 'className="hub-letter"' in inbox_flat and "<li" in inbox_flat
    if not shared and not own:
        problems.append("信件行应抽成 hub-LettersDrawer.tsx 里导出的 HubLetterRow（签名逐字）并由收件箱抽屉引用；"
                        "触发合同的回退条件时，收件箱抽屉应自己写 <li className=\"hub-letter\"> 的行")
    if _flat(ROW_TASK_LABEL_WANT) not in inbox_flat:
        problems.append(f"收件箱抽屉的信件行应传 {ROW_TASK_LABEL_WANT}")
    for bad in ("style={{", "dangerouslySetInnerHTML"):
        if bad in code or bad in inbox_code:
            problems.append(f"信件行与收件箱抽屉不应出现 {bad}")
    if 'role="status"' in flat or 'role="status"' in inbox_flat:
        problems.append('信件行与收件箱抽屉不应出现 role="status"')
    fail_if(problems, "共用信件行（S06）")


def test_s07_inbox_drawer_static():
    """S07 / D06（合同 B7）：hub-InboxDrawer.tsx 导出 HubInboxReader 类型与 HubInboxDrawer({ load })；顶部用组件库的
    SegmentedControl（aria-label 逐字「收件箱范围」，两段「全部」「未读」）；读取中、出错与重试的文案逐字；概况行、空态文案、
    最新的在上都用 ./hub-logic 的纯函数；从 ../../api 只 import type；不用 dangerouslySetInnerHTML、内联 style、
    role="status"；新源码连注释都不出现禁用词。四态、切换重读、只认最后一次请求与卸载后不写状态的行为面由 V02 背书。"""
    need_file(INBOX_DRAWER_REL)
    text = read_rel(INBOX_DRAWER_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for piece in (INBOX_READER_WANT, INBOX_DRAWER_DECL_WANT, INBOX_RANGE_LABEL_WANT, "<SegmentedControl") + INBOX_DRAWER_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"收件箱抽屉应含逐字片段「{piece}」（合同 B7）")
    if not _importing(text, "../../components", ("SegmentedControl",))[0]:
        problems.append("范围切换应用组件库的 SegmentedControl（从 ../../components 引）")
    if not all(_importing(text, "./hub-logic", INBOX_LOGIC_IMPORTS)):
        problems.append("收件箱抽屉应从 ./hub-logic 引：" + "、".join(INBOX_LOGIC_IMPORTS))
    for call in ("hubInboxSummary(", "hubInboxEmptyText(", "hubLettersNewestFirst("):
        if call not in code:
            problems.append(f"收件箱抽屉应调用纯函数 {call}")
    problems += _api_imports_type_only(text, "../../api")
    for bad in ("style={{", "dangerouslySetInnerHTML"):
        if bad in code:
            problems.append(f"收件箱抽屉不应出现 {bad}")
    if 'role="status"' in flat:
        problems.append('收件箱抽屉不应出现 role="status"')
    problems += _banned_problems(INBOX_DRAWER_REL)
    fail_if(problems, "收件箱抽屉（S07）")


def test_s08_view_wiring():
    """S08 / D07（合同 B8）：视图新增必填参数 getInbox: HubInboxReader，从 ./hub-InboxDrawer 引 HubInboxDrawer 与类型；
    「站主收件箱」按钮是组件库 secondary、sm 的 Button，带 data-hub-inbox-button，无障碍名称用 hubInboxButtonLabel；按钮是
    未读段 <p data-hub-unread> 的兄弟元素、紧跟在那一段之后（不放进那一段）；关抽屉后按 data-hub-inbox-button 找回焦点；
    抽屉里渲染 <HubInboxDrawer … load={getInbox} />；既有的未读段与任务号抽屉的接线不变；视图不在运行时引 api。
    两个抽屉互斥与焦点归还的行为面由 V02 背书。"""
    need_file(VIEW_REL)
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = _api_imports_type_only(text, "../../api")
    for piece in VIEW_PROPS_WANT + INBOX_BUTTON_WANT + (FOCUS_WANT, "<HubInboxDrawer", "load={getInbox}", "<Drawer") + VIEW_KEEP:
        if _flat(piece) not in flat:
            problems.append(f"视图应含逐字片段「{piece}」（合同 B8）")
    if not all(_importing(text, "./hub-InboxDrawer", ("HubInboxDrawer", "HubInboxReader"))):
        problems.append("视图应从 ./hub-InboxDrawer 引 HubInboxDrawer 与类型 HubInboxReader")
    if not _importing(text, "./hub-logic", ("hubInboxButtonLabel",))[0]:
        problems.append("视图应从 ./hub-logic 引 hubInboxButtonLabel（按钮的无障碍名称）")
    p_at = code.find("data-hub-unread")
    close = code.find("</p>", p_at) if p_at >= 0 else -1
    if p_at < 0 or close < 0:
        problems.append("既有的未读段 <p className=\"hub__unread\" data-hub-unread> 应保留")
    else:
        if "data-hub-inbox-button" in code[p_at:close]:
            problems.append("「站主收件箱」按钮不应放进未读段 <p data-hub-unread> 里面（那一段的 textContent 有逐字断言）")
        after = code[close + len("</p>"):]
        button_at = after.find("data-hub-inbox-button")
        segment = after[:button_at] if button_at >= 0 else ""
        if button_at < 0 or not re.search(r"<[A-Za-z]", segment) or "</" in segment or "/>" in segment:
            problems.append("「站主收件箱」按钮应是未读段的兄弟元素：同一父容器内、紧跟在那一段之后")
    fail_if(problems, "视图接线（S08）")


def test_s09_page_wiring():
    """S09 / D07（合同 B9）：页面把 getHubInbox 以模块级引用传给视图（getInbox={getHubInbox}，从 ../api 引）；
    既有写法不动：PageFrame、title 逐字、load={getHubStatus}、getLetters={getHubLetters}、isEmpty 是模块级函数标识符、
    empty 的 title 逐字。"""
    need_file(PAGE_REL)
    page = read_rel(PAGE_REL)
    code = strip_ts_comments(page)
    flat = _flat(code)
    problems = []
    for token in ("PageFrame", 'title="七端与信箱"', "load={getHubStatus}", "getLetters={getHubLetters}",
                  "getInbox={getHubInbox}", '"这个仓库还没有 hub 的主任务"', "hub-StatusView"):
        if _flat(token) not in flat:
            problems.append(f"页面应含逐字片段「{token}」（合同 B9）")
    if not re.search(r"isEmpty=\{[A-Za-z_$][\w$]*\}", code):
        problems.append("isEmpty 应仍是模块级函数标识符（不是内联箭头函数）")
    if not _importing(page, "../api", ("getHubInbox",))[0]:
        problems.append("页面应从 ../api 引 getHubInbox（视图不在运行时引 api）")
    fail_if(problems, "页面接线（S09）")


def test_s10_styles():
    """S10 / D07（合同 B10）：新样式只加在既有的 hub-styles.css（收件箱抽屉用到至少一个 hub- 开头、样式表里有规则的类名；
    抽屉不另引别的 CSS 文件）：只用设计令牌（没有十六进制颜色与颜色函数），除 0 与 1px 外的 px 字面量所在行带出处注释。"""
    need_file(CSS_REL)
    need_file(INBOX_DRAWER_REL)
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
    drawer = _one_quote(strip_ts_comments(read_rel(INBOX_DRAWER_REL)))
    used = {name for value in re.findall(r'className="([^"]+)"', drawer) for name in value.split() if name.startswith("hub-")}
    if not used:
        problems.append("收件箱抽屉应使用 hub- 开头的类名（样式接在既有的 hub-styles.css 上）")
    elif not any(re.search(r"\." + re.escape(name) + r"(?![\w-])", body) for name in used):
        problems.append("hub-styles.css 应有收件箱抽屉用到的类名的规则（新样式只加在这份样式表里）：" + "、".join(sorted(used)))
    for spec in re.findall(r"import\s*['\"]([^'\"]+\.css)['\"]", drawer):
        if spec != "./hub-styles.css":
            problems.append(f"新样式只加在既有的 hub-styles.css，收件箱抽屉不应另引 {spec}")
    fail_if(problems, "样式（S10）")


def test_s11_old_assertions_rewritten():
    """S11 / D09（合同「兼容性」一节）：点名的旧断言按写死的改法改过——t042 的条数正则改 27、时限数组由末六位改成末七位
    （下限「不应少于 23」与消息「末尾补 60、150、30」不动）；t072 的条数、t042 计数、toBe / toHaveLength 与时限数组末尾；
    t073 的 S11 对 t042、t072 的应含清单与自己那三条直查；t076 的条数常量、T042_TAIL、S01 的记号与 S10 的三组记号（值从 t076 自己的元组字面里读出来比），它查 t073 用的
    T073_COUNT_NEW / OLD 与 t073 的应含清单对得上；三份包内用例加
    api.hub.inbox.get 一行并把条数与时限数组改到位。只核对这些记号，不逐字钉整行。"""
    problems = []
    t042 = read_rel(T042_REL)
    for piece in T042_WANT:
        if piece not in t042:
            problems.append(f"t042 应含「{piece}」")
    for old in T042_OLD:
        if old in t042:
            problems.append(f"t042 的「{old}」应按兼容性一节改掉")
    if t042.count("不应少于 23") < 2 or "60、150、30" not in t042:
        problems.append("t042 的下限「不应少于 23」与消息「末尾补 60、150、30」不应改动")
    t042_flat = _flat(t042)
    for cond, label in T042_TAIL:
        if _flat(cond) not in t042_flat or label not in t042:
            problems.append(f"t042 的时限数组应按合同钉死的替换块改：{cond}，消息「{label}」")
    t072 = read_rel(T072_REL)
    for piece in T072_WANT:
        if piece not in t072:
            problems.append(f"t072 应含「{piece}」")
    for old in T072_OLD:
        if old in t072:
            problems.append(f"t072 的「{old}」应按兼容性一节改掉")
    t073 = read_rel(T073_REL)
    for read_line, pieces, title in (("t042 = read_rel(T042_REL)", T073_T042_WANT, "t042"),
                                     ("t072 = read_rel(T072_REL)", T072_WANT, "t072")):
        marks = _s11_required(t073, read_line)
        if not marks:
            problems.append(f"t073 的 S11 应仍有核对 {title} 的应含清单（{read_line}）")
            continue
        for piece in pieces:
            if piece not in marks:
                problems.append(f"t073 的 S11 核对 {title} 的应含清单里应有「{piece}」")
    t042_marks = _s11_required(t073, "t042 = read_rel(T042_REL)")
    if "t042 = read_rel(T042_REL)" in t073 and not any(mark in t042_marks for mark in T073_COUNT_NEW):
        problems.append("t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\"29\\\\s*条\"")
    for piece in T073_DIRECT_WANT:
        if piece not in t073:
            problems.append(f"t073 应含「{piece}」")
    t076 = read_rel(T076_REL)
    for piece in T076_WANT + ("len(values) >= 8:", "values[-7]", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]",
                              "values[-1]"):
        if piece not in t076:
            problems.append(f"t076 应含「{piece}」")
    for old in T076_OLD:
        if old in t076:
            problems.append(f"t076 的「{old}」应按兼容性一节改掉")
    t076_flat = _flat(t076)
    for cond, label in T042_TAIL:
        if _flat(cond) not in t076_flat or label not in t076:
            problems.append(f"t076 的 T042_TAIL 应按合同钉死的七条改：{cond}，消息「{label}」")
    # t076 S10 的三组记号换一代：值从 t076 自己的元组字面里读出来比（不逐字钉整行）
    groups = {name: set(_literal_tuple(t076, name)) for name in ("marks_new", "marks_28_in", "marks_old")}
    new_marks = groups["marks_new"]
    if not new_marks or new_marks & set(T072_OLD) or set(T072_WANT) - new_marks - groups["marks_28_in"]:
        problems.append("t076 S10 的 marks_new 应换成 29 系五条，marks_27_in 应改名 marks_28_in 并换成 28 系两条")
    if not set(T076_MARKS_OLD) <= groups["marks_old"]:
        problems.append("t076 S10 的 marks_old 应换成 28 系七条，缺："
                        + "、".join(sorted(set(T076_MARKS_OLD) - groups["marks_old"])))
    # 互钉链：t076 S10 拿 T073_COUNT_NEW / OLD 到 t073 S11 对 t042 的应含清单里查——NEW 至少一条在、OLD 一条也不在
    for name, wanted in (("T073_COUNT_NEW", True), ("T073_COUNT_OLD", False)):
        marks = _literal_tuple(t076, name)
        if not marks or any(mark in t042_marks for mark in marks) is not wanted:
            problems.append(f"t076 的 {name} 应换成 {'28' if wanted else '27'} 系，与 t073 S11 对 t042 的条数记号（应含清单）"
                            "对得上；不改则 t076 S10 红、R01 红")
    routes_auth = read_rel(ROUTES_TEST_REL)
    if ROUTES_AUTH_ROW_WANT not in routes_auth or "toBe(29)" not in routes_auth or "toBe(28)" in routes_auth:
        problems.append("routes-auth.test.ts 的示例表应加一行 api.hub.inbox.get，条数 28 应改 29")
    runner = read_rel(RUNNER_TEST_REL)
    if RUNNER_ROW_WANT not in runner or RUNNER_TAIL_NEW not in runner or RUNNER_TAIL_OLD in runner:
        problems.append("kernel-runner.test.ts 的 CASES 应加一行，时限数组末尾补 30")
    argv = read_rel(ARGV_TEST_REL)
    if "toHaveLength(29)" not in argv or "toHaveLength(28)" in argv:
        problems.append("argv-templates.test.ts 的 toHaveLength 应改 29")
    fail_if(problems, "旧断言（S11）")
