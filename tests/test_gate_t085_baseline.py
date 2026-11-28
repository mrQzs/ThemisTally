"""T085 战前门禁（前端）：站主收件箱里回信——纯函数、数据层、夹具、对话框、信件行的 action、抽屉接线、样式与用例文件
（合同 t085-desktop-hub-reply-ui.v1，基线 9b05c07d16）。

断言范围（DoD 对照）：

- S01 / D01、D02：hub-logic.ts 新增的常量与六个纯函数（签名逐字）、文案（照内核默认 / 记为决定 / 不记 / 不要 / 已回信（信件 …，审计 …））、
  主任务号的形状 ^T[0-9]{3,6}$、字数按去首尾空白后的码点数；HUB_REPLY_REWORK_STAGES 含七个阶段后缀、中文名取 hubStageName，
  没有 3j-jev、6j-jev；既有导出一个不少。
- S02 / D06、D07：api.ts 的四个类型与三个函数（签名逐字、不写 async）；预览打 /api/v1/preview、正文 {action: 'hub.reply', args: …}、
  30 秒；确认打 /api/v1/hub/inbox/<msg>/reply（encodeURIComponent）、正文不带 reply_to、90 秒；映射取 body.data.preview.preview 与
  body.data.confirmation；WriteAction 不加 hub.reply；文件头「14 个读函数」与既有导出不动。
- S03 / D06：mock/hub-reply.ts 的两个导出、固定的预览数据、stale 的 409/exit_code 4、成功回执的 output；只 import type；不用计时器。
- S04 / D02、D03、D05：HubReplyDialog.tsx 的签名、Dialog 的 open 与 dismissible、标题、原信一行、textarea、计数、三档决定、返工下拉、
  六行预览、两枚按钮、三条错误文案；禁用的写法；hub-reply-dialog.css 只用设计令牌，并由对话框自己 import。
- S05 / D08：HubLetterRow 的新签名逐字、react 的引入一行、action 是 <li> 的最后一个子节点；t079 的 ROW_DECL_WANT 改成同一行。
- S06 / D01、D04：收件箱抽屉的声明不动；引 HubReplyDialog；回信按钮、aria-label、已回信、顶部那一行；两个新类名在 hub-styles.css 里有规则；
  从页面到对话框与样式表的 import 链是通的。
- S07 / D10：三份新用例文件在位、四份用例没有 skip / only / todo。
- S08 / D09：联网词（整词）与三份文件的子串扫描；WriteAction 不含 hub.reply。

行为面（能不能回的逐类信、入参映射、预览 → 确认、三种失败、焦点、抽屉重读）由执行端的包内用例（V01、V03）与战后白盒测试背书：
这一回合 desktop/web 下没有 node_modules，装不了依赖，本文件不起 Vitest、不用 ``pipeline`` 夹具。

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
LOGIC_REL = f"{RO_REL}/hub-logic.ts"
INBOX_DRAWER_REL = f"{RO_REL}/hub-InboxDrawer.tsx"
LETTERS_DRAWER_REL = f"{RO_REL}/hub-LettersDrawer.tsx"
CSS_REL = f"{RO_REL}/hub-styles.css"
VIEW_REL = f"{RO_REL}/hub-StatusView.tsx"
PAGE_REL = f"{SRC_REL}/pages/HubStatusPage.tsx"
DIALOG_REL = f"{SRC_REL}/writes/HubReplyDialog.tsx"
DIALOG_CSS_REL = f"{SRC_REL}/writes/hub-reply-dialog.css"
MOCK_REL = f"{SRC_REL}/mock/hub-reply.ts"
T079_REL = "tests/test_gate_t079_baseline.py"
API_TEST_REL = f"{WEB_REL}/tests/hub-reply-api.test.ts"
LOGIC_TEST_REL = f"{WEB_REL}/tests/hub-reply-logic.test.ts"
DIALOG_TEST_REL = f"{WEB_REL}/tests/hub-reply-dialog.test.tsx"
DRAWER_TEST_REL = f"{WEB_REL}/tests/hub-inbox-drawer.test.tsx"

# ---- 第 10 条：纯函数（签名逐字；空白不敏感）与文案 ----
LOGIC_DECLS = (
    "export const HUB_REPLY_MAX_CHARS = 2000;",
    "export const HUB_REPLY_REWORK_STAGES: readonly { value: string; label: string }[]",
    "export function hubReplyTaskId(taskId: string | null): string | null",
    "export function hubReplyAllowed(letter: HubLetter): boolean",
    "export function hubReplyChars(text: string): number",
    "export function hubReplyDecisionText(decision: boolean | undefined): string",
    "export function hubReplyReworkText(rework: string | undefined): string",
    "export function hubReplySentLine(delivered: string | null, audit: string | null): string",
)
REWORK_STAGES = ("1-plan", "2-contract", "3-gate-pre", "4-audit-pre", "5-exec", "6-gate-post", "7-audit-post")
STAGE_NAMES = {"1-plan": "规划", "2-contract": "合同", "3-gate-pre": "门禁（战前）", "4-audit-pre": "一审", "5-exec": "执行",
               "6-gate-post": "门禁（战后）", "7-audit-post": "终审"}
# 既有导出（T073 的七个、T079 的四个与阶段、发信人的名字）：一个不少
LOGIC_KEEP = ("hubLetterName", "hubStageName", "hubLetterStage", "hubLetterTypeTone", "hubLetterTime", "hubLetterBodyParts",
              "hubLettersNewestFirst", "hubLetterTruncatedNote", "hubInboxSummary", "hubInboxButtonLabel", "hubInboxTaskLabel",
              "hubInboxEmptyText")
SENT_LINE_PIECES = ("已回信（信件 ", "，审计 ", "）")

# ---- 第 5 条：api.ts 的类型与函数 ----
API_TYPES = (
    ("HubReplyArgs", "task: string; reply_to: string; text: string; decision?: boolean; rework?: string"),
    ("HubReplyPreview", "from: string; to: string; type: string; task_id: string; in_reply_to: string; decision: boolean; "
                        "rework: string | null; carry: string | null; facts_checked: boolean; chars: number; sha256_12: string"),
    ("HubReplyPreviewData", "preview: HubReplyPreview; confirmation: string"),
    ("HubReplyReceipt", "delivered: string | null; audit: string | null"),
)
PREVIEW_FN_WANT = "export function previewHubReply(args: HubReplyArgs): Promise<HttpReply<HubReplyPreviewData>>"
SEND_FN_WANT = "export function sendHubReply(args: HubReplyArgs, confirmation: string): Promise<HttpReply<null>>"
PARSE_FN_WANT = "export function parseHubReplyReceipt(output: readonly string[]): HubReplyReceipt"
PREVIEW_POST_HEAD = "client.post<unknown>('/api/v1/preview', { action: 'hub.reply', args: previewArgs(args) }"
PREVIEW_TIMEOUTS = ("30", "PREVIEW_TIMEOUT_SECONDS")
SEND_TIMEOUTS = ("90", "WRITE_TIMEOUT_SECONDS")
SEND_PATH_WANT = "'/api/v1/hub/inbox/' + encodeURIComponent(args.reply_to) + '/reply'"
# 既有导出（13 个读函数加其余读写函数）：仍是 `export function 名字(`（不写 async）
API_KEEP = (
    "getMeta", "getMetaNow", "getStatus", "getAttempt", "readFile", "followFile", "getRoles", "getProfiles", "getPresets",
    "getHubRoles", "getHubStatus", "getHubMetrics", "getHubLetters", "getHubInbox", "diffPresets", "getRuntimes",
    "getQuizsProviders", "getQuizsLive", "getPlugins", "getHistory", "getUsage", "listSecrets", "getHistoryEntry", "getPlugin",
    "preview", "getOperation", "startJob", "getJob", "cancelJob", "usePreset", "setPluginEnabled", "removePreset",
    "removeProfile", "removeRuntime", "rollback", "addProfile", "editProfile", "setHubRole", "unsetHubRole", "setRoleBinding",
    "addRuntime", "savePreset", "verifyPlugins",
)

# ---- 第 6 条：夹具 ----
MOCK_PREVIEW_FN_WANT = "export function mockHubReplyPreview(args: HubReplyArgs): Promise<HttpReply<HubReplyPreviewData>>"
MOCK_SEND_FN_WANT = "export function mockHubReplySend(args: HubReplyArgs, confirmation: string): Promise<HttpReply<null>>"
MOCK_DELIVERED = "20261127T120000000000Z-owner-a1b2c3"
MOCK_AUDIT = "aud-0123456789abcdef0123456789abcdef"
MOCK_STALE_MSG = "'ERROR: 被回的信 ' + args.reply_to + ' 在预览之后变了：什么也没写，重新预览'"

# ---- 第 7 条：对话框 ----
DIALOG_DECL_WANT = ("export function HubReplyDialog({ letter, task, onClose, onSent }: { letter: HubLetter; task: string; "
                    "onClose: () => void; onSent: (receipt: HubReplyReceipt) => void })")
DECISION_LABEL_WANT = 'aria-label="要不要记为站主的决定"'
DECISION_OPTIONS = (("{value:'default',label:'照内核默认'}", "default"), ("{value:'yes',label:'记为决定'}", "yes"),
                    ("{value:'no',label:'不记'}", "no"))
REWORK_LABEL_WANT = 'label="要某阶段返工"'
REWORK_NONE_WANT = "{value:'',label:'不要'}"
PREVIEW_LABELS = ("收信人", "任务", "回的是哪封", "生效的决定", "返工阶段", "字数")
DIALOG_TEXTS = ("回信正文", "原信：", "（无正文）", "预览之后这封信或任务的状态变了，请重新预览", "结果未知，请重读收件箱核对")
DIALOG_CALLS = ("hubLetterBodyParts(", "hubReplyChars(", "hubLetterName(", "hubReplyDecisionText(", "previewHubReply(",
                "sendHubReply(", "parseHubReplyReceipt(", "onSent(")
DIALOG_BANNED = ("style={{", "dangerouslySetInnerHTML", 'role="status"', "matchMedia", "scrollIntoView", "ResizeObserver",
                 "IntersectionObserver", "重新读取")

# ---- 第 8、9 条：信件行与抽屉 ----
ROW_DECL_WANT = ("export function HubLetterRow({ letter, expanded, onToggle, taskLabel, action }: { letter: HubLetter; "
                 "expanded: boolean; onToggle: () => void; taskLabel?: string | null; action?: ReactNode })")
ROW_DECL_OLD_TAIL = "taskLabel?: string | null })"
REACT_IMPORT_WANT = "import { useEffect, useState, type ReactNode } from 'react';"
INBOX_DRAWER_DECL_WANT = "export function HubInboxDrawer({ load }: { load: HubInboxReader })"
INBOX_PIECES = ("<HubReplyDialog", 'className="hub-inbox__sent"', "hubReplySentLine(", 'className="hub-letter__replied"',
                "hubReplyAllowed(", "hubReplyTaskId(", "hubLetterName(", "setRound(", "replied", "sent")
INBOX_CLASSES = ("hub-inbox__sent", "hub-letter__replied")

# ---- 第 13 条：联网词与禁用词 ----
NETWORK_WORDS = ("fetch", "XMLHttpRequest", "EventSource", "WebSocket")
BANNED_SUBSTRINGS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")
HEX_RE = re.compile(r"#[0-9a-fA-F]{3,8}\b")
COLOR_FN_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\s*\(")
PX_RE = re.compile(r"/\*.*?\*/|(?<![\w.-])(\d*\.?\d+)px", re.S)
COLOR_DECL_RE = re.compile(r"(?m)^\s*(?:color|background|background-color|border-color|fill|stroke)\s*:\s*([^;]*);")
# 不是写死颜色的取值：transparent、none 与 CSS 全局关键字（hub-styles.css 既有的 background: transparent 就是一例）
CSS_KEYWORD_RE = re.compile(r"(?:transparent|none|inherit|currentcolor|initial|unset|revert|revert-layer)", re.I)
STAGE_ENTRY_RE = re.compile(r"\{\s*value:\s*['\"]([^'\"]+)['\"]\s*,\s*label:\s*(?:hubStageName\(['\"]([^'\"]+)['\"]\)|['\"]([^'\"]+)['\"])\s*\}")
STAGE_NAME_RE = re.compile(r"'([0-9a-z-]+)':\s*'([^']+)'")
COUNT_RE = re.compile(r"\}/(?:2000|\{HUB_REPLY_MAX_CHARS\})")
ARIA_REPLY_RE = re.compile(r"回信给\s*\$\{[^}]*\}\s*（\$\{[^}]*\}）")
EXIT4_RE = re.compile(r"exit_code\s*===\s*4")
HELPER_CALL_RE = re.compile(r"([A-Za-z_$][\w$]*)\(args,confirmation\)")
CONFIRM_RE = re.compile(r"['\"]([A-Za-z0-9_-]{43})['\"]")

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------
_TS_COMMENT = re.compile(r"(?<![:'\"])//[^\n]*|/\*.*?\*/", re.S)


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在，返回相对路径。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T085 的新文件）"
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


def _block(text, start_marker, end_marker):
    """从 start_marker 起到 end_marker 止的一段（数组字面量切片用）；找不到给空串。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


def _region(code, head):
    """去注释后的 code 里，从 head 那个声明起、到下一个顶层声明之前的一段；找不到给空串。"""
    start = code.find(head)
    if start < 0:
        return ""
    ends = [at for at in (code.find("\nexport ", start + 1), code.find("\nfunction ", start + 1),
                          code.find("\nasync function ", start + 1), code.find("\nconst ", start + 1),
                          code.find("\nlet ", start + 1), code.find("\ntype ", start + 1), code.find("\ninterface ", start + 1))
            if at >= 0]
    return code[start:min(ends) if ends else len(code)]


def _balanced(text, open_at, open="{", close="}"):
    """text[open_at] 是开括号：按括号配对取到对应闭括号之间的内容；配不上取到末尾。"""
    depth = 0
    for index in range(open_at, len(text)):
        char = text[index]
        if char == open:
            depth += 1
        elif char == close:
            depth -= 1
            if depth == 0:
                return text[open_at + 1:index]
    return text[open_at + 1:]


def _interface_body(text, name):
    """export interface <name> { … } 大括号里那一截（写成一行或多行都认；找不到给空串）。"""
    m = re.search(r"export\s+interface\s+" + re.escape(name) + r"\s*\{", text)
    return "" if m is None else _balanced(text, m.end() - 1)


def _fn_body(code, head):
    """从 head 那个函数声明起、函数体大括号里的内容；找不到给空串。"""
    start = code.find(head)
    if start < 0:
        return ""
    brace = code.find("{", start)
    return "" if brace < 0 else _balanced(code, brace)


def _call_body(flat, marker):
    """比对形 flat 里 `<marker>( … )` 括号里的内容，连同配对的闭括号（时限那一截以 `)` 收尾）；括号配不上只给到末尾；找不到给 None。"""
    at = flat.find(marker)
    if at < 0:
        return None
    paren = flat.find("(", at + len(marker))
    if paren < 0:
        return None
    inner = _balanced(flat, paren, "(", ")")
    close = paren + 1 + len(inner)
    return inner + (")" if close < len(flat) and flat[close] == ")" else "")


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


def _api_imports_type_only(text, api_spec):
    """从 api_spec 引入的每一条 import 都只能是 import type。"""
    problems = []
    for m in re.finditer(r"import[^;]*?from\s*['\"]" + re.escape(api_spec) + r"['\"]", text, re.S):
        stmt = m.group(0)
        if not (stmt.lstrip().startswith("import type") or re.search(r"import\s*\{\s*type\b", stmt)):
            problems.append(f"api 引入不是 import type：{stmt.splitlines()[0][:70]}")
    return problems


def _importing(text, module_spec, names):
    """去注释后的 text 里有没有一条从 module_spec 的 import，且 names 都在这条 import 的大括号里。"""
    found = False
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module_spec) + r"['\"]", strip_ts_comments(text)):
        if all(re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)) for name in names):
            found = True
    return found


def _exports_function(code, name):
    return bool(re.search(r"export\s+function\s+" + re.escape(name) + r"\s*\(", code))


def _exports_any(code, name):
    return bool(re.search(r"export\s+(?:function\s+|const\s+|type\s+)?" + re.escape(name) + r"\b", code))


def _css_problems(css, title):
    """样式表：注释之外不写十六进制颜色与颜色函数；颜色属性取 --tt-* 令牌（transparent、none、inherit 这类关键字不算写死的颜色）；
    除 0 与 1px 外的 px 字面量所在行带出处注释。十六进制、颜色函数、px 出处注释三项与 t072 S08、t073 S09、t079 S10 同口径。"""
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    problems = []
    if HEX_RE.search(body):
        problems.append(f"{title}不应写十六进制颜色")
    if COLOR_FN_RE.search(body):
        problems.append(f"{title}不应写颜色函数")
    if "--tt-" not in body:
        problems.append(f"{title}应取 --tt-* 设计令牌")
    for m in COLOR_DECL_RE.finditer(body):
        # 按逗号拆开逐段看：只要有一段既不取令牌、也不是 CSS 关键字，就是写死的颜色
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


STAGE_QUOTED_RE = re.compile(r"['\"]([0-9][a-z0-9-]*)['\"]")
TIMEOUT_TAIL_RE = re.compile(r",(30|90|PREVIEW_TIMEOUT_SECONDS|WRITE_TIMEOUT_SECONDS)\)$")
ARGS_CALL_RE = re.compile(r"([A-Za-z_$][\w$]*)\(args")


def _stage_problems(stages_block):
    """HUB_REPLY_REWORK_STAGES：七个阶段后缀按次序都在（逐条写的对象字面量时连中文名一起比），没有 3j-jev、6j-jev。"""
    problems = []
    quoted = _one_quote(stages_block)
    entries = STAGE_ENTRY_RE.findall(quoted)
    values = [entry[0] for entry in entries] if entries else STAGE_QUOTED_RE.findall(quoted)
    at = -1
    for stage in REWORK_STAGES:
        try:
            at = values.index(stage, at + 1)
        except ValueError:
            problems.append(f"HUB_REPLY_REWORK_STAGES 应含阶段后缀「{stage}」（七个按合同次序）")
            break
    if not entries and "hubStageName(" not in stages_block:
        problems.append("HUB_REPLY_REWORK_STAGES 的 label 应取 hubStageName")
    for value, via, literal in entries:
        label = literal if literal else STAGE_NAMES.get(via, "?")
        if label != STAGE_NAMES.get(value) or (not literal and via != value):
            problems.append(f"HUB_REPLY_REWORK_STAGES 的 {value} 的 label 应是 hubStageName 给的「{STAGE_NAMES.get(value)}」")
    for denied in ("3j-jev", "6j-jev"):
        if denied in stages_block:
            problems.append(f"HUB_REPLY_REWORK_STAGES 不该含 {denied}（rework 不给 JEV 的阶段）")
    return problems


def test_s01_logic_pure_functions():
    """S01 / D01、D02（合同第 10 条与第 1–4 条）：hub-logic.ts 只加不改——HUB_REPLY_MAX_CHARS 是 2000，HUB_REPLY_REWORK_STAGES 含七个
    阶段后缀、中文名取 hubStageName（没有 3j-jev、6j-jev），六个纯函数的签名逐字；hubReplyTaskId 按 ^T[0-9]{3,6}$ 取主任务号，
    hubReplyChars 是去首尾空白后的码点数，hubReplyAllowed 只认「提问」「阻塞」且要取得到主任务号，三个文案函数与那一行的三种组合
    的片段都在；既有导出一个不少；从 ../../api 只 import type；不碰 DOM 与计时器；连注释都不出现禁用词。
    逐类的取值由 V03 的 hub-reply-logic.test.ts 背书。"""
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for decl in LOGIC_DECLS:
        if _flat(decl) not in flat:
            problems.append(f"hub-logic.ts 应含声明（合同逐字）：{decl}")
    region_pieces = (
        ("export function hubReplyTaskId(", ()), 
        ("export function hubReplyAllowed(", ("提问", "阻塞", "hubReplyTaskId(")),
        ("export function hubReplyChars()", ()),
        ("export function hubReplyDecisionText(", ("照内核默认", "记为决定", "不记")),
        ("export function hubReplyReworkText(", ("不要", "hubStageName(")),
        ("export function hubReplySentLine(", SENT_LINE_PIECES),
    )
    for head, pieces in region_pieces:
        region = _region(code, head)
        if region and pieces and not all(_flat(piece) in _flat(region) for piece in pieces):
            problems.append(f"{head[:-1]} 里应含逐字片段：" + "、".join(pieces))
    task = _region(code, "export function hubReplyTaskId(")
    if task and not any(mark in task for mark in ("[0-9]{3,6}", "\\d{3,6}", "LETTER_TASK_RE", "INBOX_TASK_RE")):
        problems.append("hubReplyTaskId 应按 ^T[0-9]{3,6}$ 取事由开头的主任务号（写正则，或引本文件已有的 LETTER_TASK_RE / INBOX_TASK_RE）")
    chars = _region(code, "export function hubReplyChars(")
    if chars and _flat("[...text.trim()].length") not in _flat(chars):
        problems.append("hubReplyChars 应是 `[...text.trim()].length`（去首尾空白后的码点数）")
    stages_block = _block(code, "export const HUB_REPLY_REWORK_STAGES", "];")
    if not stages_block:
        problems.append("hub-logic.ts 应导出 export const HUB_REPLY_REWORK_STAGES（基线上还没有）")
    else:
        problems += _stage_problems(stages_block)
    for name in LOGIC_KEEP:
        if not _exports_any(code, name):
            problems.append(f"hub-logic.ts 的既有导出 {name} 不该被改名或删掉")
    problems += _api_imports_type_only(text, "../../api")
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    for bad in BANNED_SUBSTRINGS:
        if bad in text:
            problems.append(f"hub-logic.ts 连注释都不应出现 {bad}")
    fail_if(problems, "纯函数（S01）")


def test_s02_api_layer():
    """S02 / D06、D07（合同第 5 条与兼容性）：api.ts 另起一段——四个类型（字段逐字）、三个函数（签名逐字、不写 async）；
    previewHubReply 的 live 分支打 /api/v1/preview、正文 {action: 'hub.reply', args: previewArgs(args)}、30 秒，映射取
    body.data.preview.preview 与 body.data.confirmation、映射不出时 data 给 null，桩分支走 mockHubReplyPreview(args)；
    sendHubReply 的 live 分支打 /api/v1/hub/inbox/<encodeURIComponent(reply_to)>/reply、正文带 task、text、confirmation 且不带
    reply_to（经一层小函数整理正文时也查）、90 秒，桩分支走 mockHubReplySend(args, confirmation)；parseHubReplyReceipt 把 output
    用 '\\n' 拼起来 JSON.parse，取 delivered 与 audit，解析不出给 null。WriteAction 不加 hub.reply；文件头「14 个读函数」与既有
    导出一个不改，既有函数仍是 `export function 名字(`。逐字的请求正文与时限由 V03 的 hub-reply-api.test.ts 背书。"""
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for name, fields in API_TYPES:
        got = _interface_body(code, name)
        if not got:
            problems.append(f"api.ts 应导出 export interface {name}（基线上还没有）")
        elif _flat(got).rstrip(";") != _flat(fields).rstrip(";"):
            problems.append(f"{name} 的字段应逐字是 {fields}")
    for decl in (PREVIEW_FN_WANT, SEND_FN_WANT, PARSE_FN_WANT):
        if _flat(decl) not in flat:
            problems.append(f"api.ts 应含声明（合同逐字）：{decl}")
    preview = _flat(_region(code, "export function previewHubReply("))
    if preview:
        post = _call_body(preview, "client.post<unknown>")
        if post is None:
            problems.append("previewHubReply 的 live 分支应用 client.post<unknown>(…) 打 /api/v1/preview")
        else:
            if not post.startswith(_flat("'/api/v1/preview', { action: 'hub.reply', args: previewArgs(args) }")):
                problems.append("预览的路径与正文应逐字是 '/api/v1/preview', { action: 'hub.reply', args: previewArgs(args) }")
            tail = TIMEOUT_TAIL_RE.search(post)
            if tail is None or tail.group(1) not in PREVIEW_TIMEOUTS:
                problems.append("预览的时限应是 30 秒")
        if not (".preview.preview" in preview and "confirmation:" in preview and "data:null" in preview):
            problems.append("预览的映射应取 body.data.preview.preview 与 body.data.confirmation；映射不出时 data 给 null")
        if "mockHubReplyPreview(args)" not in preview:
            problems.append("previewHubReply 的桩分支应走 mockHubReplyPreview(args)")
    send = _flat(_region(code, "export function sendHubReply("))
    if send:
        post = _call_body(send, "client.post<null>")
        if post is None:
            problems.append("sendHubReply 的 live 分支应用 client.post<null>(…) 打 /api/v1/hub/inbox/<msg>/reply")
        else:
            if not post.startswith(_flat(SEND_PATH_WANT) + ","):
                problems.append(f"确认的路径应逐字是 {SEND_PATH_WANT}（正文里不带 reply_to）")
            tail = TIMEOUT_TAIL_RE.search(post)
            if tail is None or tail.group(1) not in SEND_TIMEOUTS:
                problems.append("确认的时限应是 90 秒")
            inner = post[len(_flat(SEND_PATH_WANT)) + 1:tail.start()] if tail else post
            targets = [inner] + [_flat(_fn_body(code, "function " + name + "(")) for name in set(ARGS_CALL_RE.findall(inner))]
            for target in targets:
                if re.search(r"reply_to\s*:", target):
                    problems.append("确认的正文里不应带 reply_to（路径参数带，服务会压进正文）")
            joined = "\n".join(targets)
            for piece in ("task:args.task", "text:args.text", "confirmation"):
                if piece not in joined:
                    problems.append(f"确认的正文应含 {piece}")
        if "mockHubReplySend(args,confirmation)" not in send:
            problems.append("sendHubReply 的桩分支应走 mockHubReplySend(args, confirmation)")
    parse = _flat(_region(code, "export function parseHubReplyReceipt("))
    for piece in ("JSON.parse", ".join('\\n')", "delivered", "audit", "delivered:null", "audit:null"):
        if parse and _flat(piece) not in parse:
            problems.append(f"parseHubReplyReceipt 应含「{piece}」（output 用 '\\n' 拼起来 JSON.parse，取不到给 null）")
    union = _block(code, "export type WriteAction", ";")
    if "hub.reply" in union:
        problems.append("WriteAction 不加 hub.reply（本片另起两个函数，不走既有的 preview()）")
    if "14 个读函数" not in text[:800]:
        problems.append("api.ts 文件头应仍写「14 个读函数」（本片不改）")
    if "export async function" in code:
        problems.append("api.ts 不该有 export async function（既有读函数的 `export function 名字(` 写法被 t022 S02 钉着）")
    for name in API_KEEP:
        if not _exports_function(code, name):
            problems.append(f"api.ts 的既有导出 {name} 应仍是 `export function {name}(`")
    fail_if(problems, "数据层（S02）")


def _imports_component(text, name):
    """从组件库引了 name（'../components' 或 '../components/<文件>' 两条路径都认）。"""
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]\.\./components(?:/[A-Za-z]+)?['\"]", strip_ts_comments(text)):
        if re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)):
            return True
    return False


def test_s03_mock_fixture():
    """S03 / D06（合同第 6 条）：mock/hub-reply.ts 导出 mockHubReplyPreview 与 mockHubReplySend（签名逐字）；预览给固定的一份数据
    （站主 → womovie-c8、回复、task_id 与 in_reply_to 取入参、decision / rework 取入参、carry null、facts_checked false、chars 按码点数、
    sha256_12 是 12 位小写十六进制），确认号是一个 43 位 base64url 的固定串（照 mock/writes.ts 成功情景的形状与长度）；
    确认时 writeScenario() 是 'stale' 回 409、exit_code 4 与那一句原文，否则回 200、output 是回执 JSON 按行拆开；不用计时器；
    对 ../api 只 import type；从 ./writes 引 writeScenario；文件里不写 JSON 字面量。"""
    need_file(MOCK_REL)
    text = read_rel(MOCK_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for decl in (MOCK_PREVIEW_FN_WANT, MOCK_SEND_FN_WANT):
        if _flat(decl) not in flat:
            problems.append(f"夹具应含声明（合同逐字）：{decl}")
    if not _importing(text, "./writes", ("writeScenario",)):
        problems.append("夹具应从 ./writes 引 writeScenario")
    problems += _api_imports_type_only(text, "../api")
    preview = _flat(_region(code, "export function mockHubReplyPreview("))
    if not preview:
        problems.append("夹具应有 mockHubReplyPreview")
    else:
        for piece in ("from:'站主'", "to:'womovie-c8'", "type:'回复'", "task_id:args.task", "in_reply_to:args.reply_to", "rework:",
                      "args.rework", "args.decision", "carry:null", "facts_checked:false", "chars:", "sha256_12:",
                      "[...args.text.trim()].length"):
            if _flat(piece) not in preview:
                problems.append(f"夹具的预览数据应含「{piece}」")
        if not re.search(r"['\"][0-9a-f]{12}['\"]", preview):
            problems.append("夹具的 sha256_12 应是一个 12 位小写十六进制的固定串")
    if not CONFIRM_RE.search(code):
        problems.append("夹具应有一个 43 位 base64url 字符的固定确认号（照 mock/writes.ts 成功情景的形状与长度）")
    send = _flat(_region(code, "export function mockHubReplySend("))
    if not send:
        problems.append("夹具应有 mockHubReplySend")
    else:
        if "writeScenario()" not in send or _flat("'stale'") not in send:
            problems.append("确认应看 writeScenario() 是不是 'stale'")
        for piece in ("status:409", "exit_code:4", "data:null", "output:[]", _flat(MOCK_STALE_MSG), "command:[]", "elapsed_ms:12"):
            if piece not in send:
                problems.append(f"stale 那一支应含「{piece}」")
        receipt = _flat("JSON.stringify({delivered: '" + MOCK_DELIVERED + "', decision: true, audit: '" + MOCK_AUDIT + "', notes: []}, null, 2).split('\\n')")
        for piece in ("status:200", "ok:true", "exit_code:0", "messages:[]", "command:[]", "elapsed_ms:20", receipt):
            if piece not in send:
                problems.append(f"成功那一支应含「{piece}」")
    for bad in ("setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"夹具不用计时器，不应出现 {bad}")
    if '{"' in text:
        problems.append("夹具里不应出现 JSON 形状的正文（output 用 JSON.stringify 生成）")
    for bad in BANNED_SUBSTRINGS:
        if bad in text:
            problems.append(f"夹具连注释都不应出现 {bad}")
    fail_if(problems, "夹具（S03）")


def test_s04_reply_dialog():
    """S04 / D02、D03、D05（合同第 7、11 条）：HubReplyDialog 的签名逐字；用组件库的 Dialog（open 恒为 true、dismissible 随发送中变）、
    标题「回信：<task>」；顶部一行原信（hubLetterBodyParts(letter.body).first，正文为空写「（无正文）」）；原生 textarea 的
    aria-label「回信正文」；计数 N/2000；SegmentedControl 的 aria-label「要不要记为站主的决定」与三档（default / yes / no）；Select 的
    label「要某阶段返工」、第一项「不要」、选项取 HUB_REPLY_REWORK_STAGES；预览区六行的标签与「 字」；两枚 Button（预览、确认回信）
    与 disabled；三条错误文案与 exit_code === 4 的分支；不用内联 style、dangerouslySetInnerHTML、role="status"、matchMedia 等；
    hub-reply-dialog.css 只用设计令牌，由对话框自己 import。焦点、入参映射与各失败分支的行为面由 V03 的 hub-reply-dialog.test.tsx 背书。"""
    need_file(DIALOG_REL)
    need_file(DIALOG_CSS_REL)
    text = read_rel(DIALOG_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(DIALOG_DECL_WANT) not in _decl_shape(code):
        problems.append(f"HubReplyDialog 的签名应逐字是 {DIALOG_DECL_WANT}")
    for piece in DIALOG_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"对话框应含逐字片段「{piece}」")
    if "<textarea" not in code or 'aria-label="回信正文"' not in code:
        problems.append("正文应是原生 textarea，aria-label 逐字「回信正文」")
    if not COUNT_RE.search(code):
        problems.append("计数应逐字 `N/2000`（N 是 hubReplyChars(text)；2000 写成字面量或 HUB_REPLY_MAX_CHARS 都认）")
    if "<SegmentedControl" not in code or DECISION_LABEL_WANT not in code:
        problems.append("三档决定应用组件库的 SegmentedControl，aria-label 逐字「要不要记为站主的决定」")
    for piece, value in DECISION_OPTIONS:
        if _flat(piece) not in flat:
            problems.append(f"三档决定应有一项（合同逐字）：{piece}")
    if "<Select" not in code or REWORK_LABEL_WANT not in code or _flat(REWORK_NONE_WANT) not in flat \
            or "HUB_REPLY_REWORK_STAGES" not in code:
        problems.append("返工下拉应用组件库的 Select（label 逐字「要某阶段返工」，第一项 value '' 标签「不要」，选项取 HUB_REPLY_REWORK_STAGES）")
    for label in PREVIEW_LABELS:
        if label not in code:
            problems.append(f"预览区应有标签「{label}」")
    if " 字" not in code:
        problems.append("预览区的字数应是 preview.chars 加上「 字」")
    for call in DIALOG_CALLS:
        if call not in code:
            problems.append(f"对话框应调用 {call}")
    if code.count("<Button") < 2:
        problems.append("[预览] 与 [确认回信] 都应用组件库的 Button")
    if "disabled" not in code:
        problems.append("两枚按钮应按状态 disabled")
    if "409" not in code or not EXIT4_RE.search(code):
        problems.append("确认失败应按 status 409 且 body.exit_code === 4 分出「请重新预览」那一支")
    attrs = _jsx_attrs(code, "Dialog")
    if not attrs:
        problems.append("对话框应用组件库的 Dialog")
    else:
        attrs_flat = _flat(attrs)
        if not ("<Dialogopen" in attrs_flat or "open={true}" in attrs_flat or "open=true" in attrs_flat):
            problems.append("Dialog 的 open 应恒为 true（由父组件控制挂载）")
        if "dismissible=" not in attrs_flat:
            problems.append("Dialog 应传 dismissible（发送中为 false）")
        if "回信：" not in attrs or "task" not in attrs:
            problems.append("Dialog 的 title 应逐字「回信：<task>」")
    for name in ("Dialog", "Button", "SegmentedControl", "Select"):
        if not _imports_component(text, name):
            problems.append(f"对话框应从 ../components 引组件库的 {name}")
    if not re.search(r"import\s*['\"]\./hub-reply-dialog\.css['\"]", code):
        problems.append("hub-reply-dialog.css 应由 HubReplyDialog.tsx 自己 import")
    for bad in DIALOG_BANNED:
        if bad in text:
            problems.append(f"对话框文件里不应出现 {bad}（注释与字符串也算）")
    for word in NETWORK_WORDS:
        if re.search(r"\b" + re.escape(word) + r"\b", text):
            problems.append(f"对话框文件里不应出现整词 {word}（注释与字符串也算）")
    css = read_rel(DIALOG_CSS_REL)
    problems += _css_problems(css, "hub-reply-dialog.css")
    if not re.search(r"\.[A-Za-z_][\w-]*\s*\{", re.sub(r"/\*.*?\*/", "", css, flags=re.S)):
        problems.append("hub-reply-dialog.css 应至少有一条类选择器的规则")
    fail_if(problems, "对话框（S04）")


def test_s05_shared_letter_row_action():
    """S05 / D08（合同第 8 条与兼容性）：hub-LettersDrawer.tsx 里 HubLetterRow 的新签名逐字（多一个可选的 action?: ReactNode），react 的引入
    改成一行 `import { useEffect, useState, type ReactNode } from 'react';`，{action} 渲染在 <li> 里且是最后一个子节点（不传时 DOM 不变）；
    t079 的 ROW_DECL_WANT 改成同一行原文，INBOX_DRAWER_DECL_WANT 不动；文件里连注释都不出现禁用词。
    「HubLetterRow 之外的东西一个不改」由调度器的范围检查与审核端看差异。"""
    need_file(LETTERS_DRAWER_REL)
    need_file(T079_REL)
    text = read_rel(LETTERS_DRAWER_REL)
    code = strip_ts_comments(text)
    problems = []
    shape = _decl_shape(code)
    if _decl_shape(ROW_DECL_WANT) not in shape:
        problems.append(f"HubLetterRow 的签名应逐字是 {ROW_DECL_WANT}")
    if _flat(REACT_IMPORT_WANT) not in _flat(code):
        problems.append(f"react 的引入应改成一行：{REACT_IMPORT_WANT}")
    row = _region(code, "export function HubLetterRow(")
    if row:
        li_open, action_at, li_close = row.find("<li"), row.find("{action}"), row.find("</li>")
        if not (0 <= li_open < action_at < li_close):
            problems.append("action 应渲染在 HubLetterRow 的 <li> 里（写成 {action}）")
        elif row[action_at + len("{action}"):li_close].strip():
            problems.append("action 应是 <li> 的最后一个子节点")
    t079 = read_rel(T079_REL)
    if ('ROW_DECL_WANT = "' + ROW_DECL_WANT + '"') not in t079:
        problems.append("t079 的 ROW_DECL_WANT 应改成新签名的原文（合同「兼容性」一节逐字）")
    if ('INBOX_DRAWER_DECL_WANT = "' + INBOX_DRAWER_DECL_WANT + '"') not in t079:
        problems.append("t079 的 INBOX_DRAWER_DECL_WANT 不该动（收件箱抽屉的声明不变）")
    for bad in BANNED_SUBSTRINGS:
        if bad in text:
            problems.append(f"hub-LettersDrawer.tsx 连注释都不应出现 {bad}")
    fail_if(problems, "信件行（S05）")


def test_s06_inbox_drawer_wiring():
    """S06 / D01、D04（合同第 9 条）：HubInboxDrawer 的声明逐字不变；从 ../../writes/HubReplyDialog 引对话框；按 hubReplyAllowed 与
    hubReplyTaskId 给出 action——Button 的文案逐字「回信…」、aria-label「回信给 <发信人显示名>（<主任务号>）」，回过的写
    <span className="hub-letter__replied">已回信</span>；两个状态 replied 与 sent；顶部 <p className="hub-inbox__sent"> 那一行用
    hubReplySentLine(sent.delivered, sent.audit)，onSent 之后 setRound 重读；对 ../../api 仍只 import type；抽屉只 import ./hub-styles.css，
    .hub-inbox__sent 与 .hub-letter__replied 在里面有规则、样式只用设计令牌；页面 → 视图 → 抽屉 → 对话框 → 样式表的 import 链是通的。
    哪些信有按钮、重读的次数、焦点归还由 V03 的 hub-inbox-drawer.test.tsx 背书。"""
    need_file(INBOX_DRAWER_REL)
    need_file(DIALOG_REL)
    need_file(CSS_REL)
    text = read_rel(INBOX_DRAWER_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(INBOX_DRAWER_DECL_WANT) not in _decl_shape(code):
        problems.append("HubInboxDrawer 的声明应逐字不变：export function HubInboxDrawer({ load }: { load: HubInboxReader })")
    for piece in INBOX_PIECES:
        if _flat(piece) not in flat:
            problems.append(f"收件箱抽屉应含逐字片段「{piece}」")
    if "回信…" not in text:
        problems.append("[回信…] 的文案应逐字「回信…」（省略号是 U+2026）")
    if "已回信" not in text:
        problems.append("回过的那一行应显示「已回信」")
    if not ARIA_REPLY_RE.search(code):
        problems.append("回信按钮的 aria-label 应是「回信给 <发信人显示名>（<主任务号>）」")
    if "hubReplySentLine(sent.delivered,sent.audit)" not in flat:
        problems.append("顶部那一行应是 hubReplySentLine(sent.delivered, sent.audit)")
    if not _importing(text, "../../writes/HubReplyDialog", ("HubReplyDialog",)):
        problems.append("收件箱抽屉应从 ../../writes/HubReplyDialog 引 HubReplyDialog")
    problems += _api_imports_type_only(text, "../../api")
    for bad in ("style={{", "dangerouslySetInnerHTML", 'role="status"'):
        if bad in code:
            problems.append(f"收件箱抽屉不应出现 {bad}")
    for bad in BANNED_SUBSTRINGS:
        if bad in text:
            problems.append(f"hub-InboxDrawer.tsx 连注释都不应出现 {bad}")
    for spec in re.findall(r"import\s*['\"]([^'\"]+\.css)['\"]", code):
        if spec != "./hub-styles.css":
            problems.append(f"收件箱抽屉只 import ./hub-styles.css，不应另引 {spec}")
    css = read_rel(CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    for name in INBOX_CLASSES:
        if not re.search(r"\." + re.escape(name) + r"(?![\w-])", body):
            problems.append(f"hub-styles.css 应有 .{name} 的规则")
    problems += _css_problems(css, "hub-styles.css")
    if not _importing(read_rel(VIEW_REL), "./hub-InboxDrawer", ("HubInboxDrawer",)):
        problems.append("视图应仍从 ./hub-InboxDrawer 引 HubInboxDrawer（既有接线）")
    if not _importing(read_rel(PAGE_REL), "./readonly1/hub-StatusView", ("HubStatusView",)):
        problems.append("页面应仍从 ./readonly1/hub-StatusView 引视图（既有接线）")
    fail_if(problems, "抽屉接线（S06）")


def test_s07_test_files():
    """S07 / D10（合同第 12 条）：三份新用例文件在位（api 用例注入假客户端、逻辑用例点到六个纯函数与七个阶段、对话框用例点到预览、
    确认回信与连接中断的文案），收件箱抽屉的既有用例补了回信的部分；四份都没有 skip / only / todo，三份新的各不少于 3 条。"""
    problems = []
    wanted = (
        (API_TEST_REL, ("setLiveClientForTests", "/api/v1/preview", "hub.reply", "/reply")),
        (LOGIC_TEST_REL, ("hubReplyAllowed", "hubReplyTaskId", "hubReplyChars", "hubReplyDecisionText", "hubReplySentLine",
                          "HUB_REPLY_REWORK_STAGES")),
        (DIALOG_TEST_REL, ("预览", "确认回信", "结果未知，请重读收件箱核对")),
        (DRAWER_TEST_REL, ("回信…", "已回信")),
    )
    for rel, marks in wanted:
        need_file(rel)
        that = read_rel(rel)
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
        if rel != DRAWER_TEST_REL and len(re.findall(r"\bit\(", that)) < 3:
            problems.append(f"{rel} 的用例应不少于 3 条")
        for mark in marks:
            if mark not in that:
                problems.append(f"{rel} 应含「{mark}」")
    fail_if(problems, "用例文件（S07）")


def test_s08_network_words():
    """S08 / D09（合同兼容性一节）：desktop/web/src 下（src/live 除外）的 .ts / .tsx / .css / .json 任何文字都不出现整词 fetch、
    XMLHttpRequest、EventSource、WebSocket（注释与字符串也算；照 t022 S04 的写法）；hub-InboxDrawer.tsx、hub-LettersDrawer.tsx、
    hub-logic.ts 与本片三份新文件按子串扫，连 refetch、fetchX、innerHTML、eval( 都不行。"""
    for rel in (DIALOG_REL, MOCK_REL, DIALOG_CSS_REL):
        need_file(rel)
    src = REPO_ROOT / SRC_REL
    problems = []
    for path in sorted(src.rglob("*")):
        if not path.is_file() or path.suffix not in (".ts", ".tsx", ".css", ".json") or (src / "live") in path.parents:
            continue
        rel = path.relative_to(REPO_ROOT).as_posix()
        that = read_rel(rel)
        for word in NETWORK_WORDS:
            if re.search(r"\b" + re.escape(word) + r"\b", that):
                problems.append(f"{rel} 出现整词 {word}")
    for rel in (LOGIC_REL, INBOX_DRAWER_REL, LETTERS_DRAWER_REL, DIALOG_REL, MOCK_REL, DIALOG_CSS_REL):
        that = read_rel(rel)
        for bad in BANNED_SUBSTRINGS:
            if bad in that:
                problems.append(f"{rel} 连注释都不应出现 {bad}")
    fail_if(problems, "联网词（S08）")
