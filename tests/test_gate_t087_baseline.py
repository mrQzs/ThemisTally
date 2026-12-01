"""T087 战前门禁（前端）：站主操作台 D2b（87a「停止」）——纯函数、数据层、夹具、对话框、主任务行的 [停止…]、页面传 reload、样式与用例文件
（合同 t087-desktop-hub-stop-budget-ui.v2，基线 8c760c4574）。

断言范围（DoD 对照）：

- S01 / D09、D10：hub-logic.ts 只加不改——HUB_STOP_MAX_CHARS 是 2000，hubTaskActionsAllowed（认 active 与 blocked、任务号合 ^T[0-9]{3,6}$）、
  hubStopDoneLine（四种组合的片段）、hubTaskBusy（两句「正在办」原文与「稍后再试」）的签名逐字；t085 的两个常量与六个回信函数的签名逐字；
  既有导出一个不少；从 ../../api 只 import type；不碰 DOM 与计时器；连注释都不出现禁用词。
- S02 / D07、D10：api.ts 的三个类型（字段逐字）与两个函数（签名逐字、不写 async）；预览打 /api/v1/preview、顶层只有 action 与 args、
  action 是 'hub.stop'、args 里只有 task 与 text、30 秒；确认打 /api/v1/hub/tasks/<encodeURIComponent(task)>/stop、正文 {task, text, confirmation}、
  90 秒；映射取 body.data.preview.preview 与 body.data.confirmation；回执仍复用 parseHubReplyReceipt；WriteAction 不加 hub.stop；
  文件头「14 个读函数」与既有导出不动。
- S03 / D08：mock/hub-task-ops.ts 的两个导出、固定的预览数据、stale 与 exit3 两个分支各自的原文、成功回执的 output；只 import type；不用计时器。
- S04 / D02、D03、D04、D05：HubStopDialog.tsx 的签名、Dialog 的 open 与 dismissible、标题、textarea、计数、四行预览、两枚按钮、
  [确认停止] 由预览状态守着、改正文清预览、三条错误文案、exit_code 4 与 3 的分支；禁用的写法；hub-stop-dialog.css 只用设计令牌（hs- 前缀），
  并由对话框自己 import。
- S05 / D01、D06、D11：视图的新签名逐字；任务格的 span.hub-task-ops 里一枚 ghost、sm 的 [停止…]（aria-label「停止 <任务号>」、onKeyDown），
  跟在任务号按钮之后；hubTaskActionsAllowed 守着它；对话框挂在视图里；成功那一行 p.hub-task-done 用 hubStopDoneLine、放在「站主收件箱」
  按钮之后；onSent 里调 reload()（不在回调体里直接 focus），焦点放在依赖 data 的 useEffect 里、按 button.hub-task-button 找那一行的任务号按钮；
  视图仍只 import ./hub-styles.css，对 ../../api 只 import type。
- S06 / D06：页面把 reload 传给视图（children 逐字），既有写法不动。
- S07 / D12、D14：三份新用例文件在位、四份用例没有 skip / only / todo；page-hub-status.test.tsx 既有 18 条的标题都在、加了「停止」的用例。
- S08 / D11：联网词（整词）与三份文件的子串扫描。
- S09 / D10：src/mock 的 JSON 仍 14 份、src/pages 顶层仍 10 个 *Page.tsx、依赖仍是基线那几样。
- transitional：本片行内只有一枚 [停止…]（T088 加 [追加预算…] 之前成立）。

行为面（哪些行有按钮、DOM 次序、焦点、reload 的次数、各失败分支的表现、请求正文与时限的逐字）由执行端的包内用例（V01、V03）与战后白盒测试背书：
这一回合 desktop/web 下没有 node_modules，装不了依赖，本文件不起 Vitest、不用 ``pipeline`` 夹具。

基线上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：模块级只导入标准库，
仓库文件的读取都在用例函数里；本文件不起任何子进程。
"""

import json
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

WEB_REL = "desktop/web"
SRC_REL = f"{WEB_REL}/src"
RO_REL = f"{SRC_REL}/pages/readonly1"
API_REL = f"{SRC_REL}/api.ts"
LOGIC_REL = f"{RO_REL}/hub-logic.ts"
CSS_REL = f"{RO_REL}/hub-styles.css"
VIEW_REL = f"{RO_REL}/hub-StatusView.tsx"
PAGE_REL = f"{SRC_REL}/pages/HubStatusPage.tsx"
DIALOG_REL = f"{SRC_REL}/writes/HubStopDialog.tsx"
DIALOG_CSS_REL = f"{SRC_REL}/writes/hub-stop-dialog.css"
MOCK_REL = f"{SRC_REL}/mock/hub-task-ops.ts"
MOCK_DIR_REL = f"{SRC_REL}/mock"
PKG_REL = f"{WEB_REL}/package.json"
PAGE_TEST_REL = f"{WEB_REL}/tests/page-hub-status.test.tsx"
API_TEST_REL = f"{WEB_REL}/tests/hub-task-ops-api.test.ts"
LOGIC_TEST_REL = f"{WEB_REL}/tests/hub-task-ops-logic.test.ts"
DIALOG_TEST_REL = f"{WEB_REL}/tests/hub-stop-dialog.test.tsx"
NEW_FILES = (DIALOG_REL, DIALOG_CSS_REL, MOCK_REL)

# ---- 第 1、2、6 条：纯函数（签名逐字；空白不敏感）与文案 ----
STOP_LOGIC_DECLS = (
    "export const HUB_STOP_MAX_CHARS = 2000;",
    "export function hubTaskActionsAllowed(task: HubStatusTask): boolean",
    "export function hubStopDoneLine(task: string, delivered: string | null, audit: string | null): string",
    "export function hubTaskBusy(messages: readonly string[]): string[]",
)
# t085 的两个常量与六个回信函数：只加不改
REPLY_LOGIC_DECLS = (
    "export const HUB_REPLY_MAX_CHARS = 2000;",
    "export const HUB_REPLY_REWORK_STAGES: readonly { value: string; label: string }[]",
    "export function hubReplyTaskId(taskId: string | null): string | null",
    "export function hubReplyAllowed(letter: HubLetter): boolean",
    "export function hubReplyChars(text: string): number",
    "export function hubReplyDecisionText(decision: boolean | undefined): string",
    "export function hubReplyReworkText(rework: string | undefined): string",
    "export function hubReplySentLine(delivered: string | null, audit: string | null): string",
)
DONE_LINE_PIECES = ("已停止 ", "（信件 ", "，审计 ", "（审计 ")
BUSY_PIECES = ("执行端正在办", "runner 正在办", "稍后再试")
# 任务号形状 ^T[0-9]{3,6}$ 的写法：正则字面量，或引本文件 / 视图里整串匹配的常量、hubReplyTaskId（INBOX_TASK_RE 只匹配开头，不算）
TASK_SHAPE_MARKS = ("[0-9]{3,6}", "\\d{3,6}", "LETTER_TASK_RE", "hubReplyTaskId(")
# 既有导出（T072 的十一个、T073 的阶段与发信人、T079 的收件箱四个、t085 的八个）：一个不少
LOGIC_KEEP = (
    "hubUnreadText", "hubUnreadAllZero", "hubOpenTasks", "hubDoneTasks", "hubStageName", "hubStageStatusText", "hubStageTone",
    "hubTaskStatusText", "hubTaskTone", "hubStageLabel", "hubLetterName", "hubLetterStage", "hubLetterTypeTone", "hubLetterTime",
    "hubLetterBodyParts", "hubLettersNewestFirst", "hubLetterTruncatedNote", "hubInboxSummary", "hubInboxButtonLabel",
    "hubInboxTaskLabel", "hubInboxEmptyText",
    "HUB_REPLY_MAX_CHARS", "HUB_REPLY_REWORK_STAGES", "hubReplyTaskId", "hubReplyAllowed", "hubReplyChars", "hubReplyDecisionText",
    "hubReplyReworkText", "hubReplySentLine",
)

# ---- 第 3 条：api.ts 的类型与函数 ----
STOP_API_TYPES = (
    ("HubStopArgs", "task: string; text: string"),
    # 字段顺序照内核 _hub_stop_preview 的键序（合同第 3 条逐字；scripts/kit_roles.py 的 from, to, task_id, type, chars, sha256_12）
    ("HubStopPreview", "from: string; to: string; task_id: string; type: string; chars: number; sha256_12: string"),
    ("HubStopPreviewData", "preview: HubStopPreview; confirmation: string"),
)
STOP_PREVIEW_FN_WANT = "export function previewHubStop(args: HubStopArgs): Promise<HttpReply<HubStopPreviewData>>"
STOP_SEND_FN_WANT = "export function sendHubStop(args: HubStopArgs, confirmation: string): Promise<HttpReply<null>>"
PARSE_FN_WANT = "export function parseHubReplyReceipt(output: readonly string[]): HubReplyReceipt"
PREVIEW_PATH_FLAT = "'/api/v1/preview',"
STOP_SEND_PATH_WANT = "'/api/v1/hub/tasks/' + encodeURIComponent(args.task) + '/stop'"
PREVIEW_TIMEOUTS = ("30", "PREVIEW_TIMEOUT_SECONDS")
SEND_TIMEOUTS = ("90", "WRITE_TIMEOUT_SECONDS")
SEND_BODY_KEYS = ("task", "text", "confirmation")
# 既有导出（t085 时的 47 个函数）：仍是 `export function 名字(`（不写 async）
API_KEEP = (
    "getMeta", "getMetaNow", "getStatus", "getAttempt", "readFile", "followFile", "getRoles", "getProfiles", "getPresets",
    "getHubRoles", "getHubStatus", "getHubMetrics", "getHubLetters", "getHubInbox", "diffPresets", "getRuntimes",
    "getQuizsProviders", "getQuizsLive", "getPlugins", "getHistory", "getUsage", "listSecrets", "getHistoryEntry", "getPlugin",
    "preview", "getOperation", "startJob", "getJob", "cancelJob", "usePreset", "setPluginEnabled", "removePreset",
    "removeProfile", "removeRuntime", "rollback", "addProfile", "editProfile", "setHubRole", "unsetHubRole", "setRoleBinding",
    "addRuntime", "savePreset", "verifyPlugins", "previewHubReply", "sendHubReply", "parseHubReplyReceipt",
)
API_TYPES_KEEP = ("Envelope", "HttpReply", "WriteAction", "WriteArgs", "PreviewData", "HubStatusTask", "HubStatusData", "HubLetter",
                  "HubLettersData", "HubInboxData", "HubReplyArgs", "HubReplyPreview", "HubReplyPreviewData", "HubReplyReceipt")

# ---- 第 4 条：夹具 ----
MOCK_PREVIEW_FN_WANT = "export function mockHubStopPreview(args: HubStopArgs): Promise<HttpReply<HubStopPreviewData>>"
MOCK_SEND_FN_WANT = "export function mockHubStopSend(args: HubStopArgs, confirmation: string): Promise<HttpReply<null>>"
MOCK_DELIVERED = "20261128T120000000000Z-owner-a1b2c3"
MOCK_AUDIT = "aud-0123456789abcdef0123456789abcdef"
MOCK_STALE_MSG = "'ERROR: 主任务 ' + args.task + ' 的状态在预览之后变了：什么也没写，重新预览'"
MOCK_EXIT3_MSG = "'ERROR: ' + args.task + ' 的执行端正在办：等它交付再追加'"
# 两个冲突分支各自的那一段里应有的片段（exit_code 的字面量另在整段里查：写成小函数交回时字面量不在这一段）
MOCK_CONFLICT_BRANCH = ("status:409", "ok:false", "data:null", "output:[]", "command:[]", "elapsed_ms:12")
MOCK_SUCCESS_PIECES = ("status:200", "ok:true", "exit_code:0", "data:null", "messages:[]", "command:[]", "elapsed_ms:20")
MOCK_PREVIEW_PIECES = ("from:'站主'", "to:'womovie-c8'", "type:'停止'", "task_id:args.task", "chars:", "sha256_12:")

# ---- 第 5、8 条：对话框 ----
STOP_DIALOG_DECL_WANT = ("export function HubStopDialog({ task, onClose, onSent }: { task: string; onClose: () => void; "
                         "onSent: (receipt: HubReplyReceipt) => void })")
STOP_PREVIEW_LABELS = ("收信人", "任务", "类型", "字数")
STOP_DIALOG_TEXTS = ("停止：", "预览之后这封信或任务的状态变了，请重新预览", "结果未知，请重读七端与信箱核对")
STOP_DIALOG_CALLS = ("hubReplyChars(", "hubLetterName(", "hubTaskBusy(reply.body.messages)", "previewHubStop(", "sendHubStop(",
                    "parseHubReplyReceipt(", "onSent(", "reply.body.messages", " 字", "HUB_STOP_MAX_CHARS", "disabled")
DIALOG_BANNED = ("style={{", "dangerouslySetInnerHTML", 'role="status"', "matchMedia", "scrollIntoView", "ResizeObserver",
                 "IntersectionObserver", "重新读取", "getOperation(")

# ---- 第 7 条：视图与页面 ----
VIEW_DECL_WANT = ("export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; "
                  "getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> })")
OPS_SPAN_WANT = '<span className="hub-task-ops">'
OPS_BUTTON_PIECES = ('variant="ghost"', 'size="sm"', "停止…", "onKeyDown")
DONE_LINE_WANT = '<p className="hub-task-done">'
TASK_FOCUS_MARK = 'tbody tr[data-task="'
PAGE_CHILDREN_WANT = ("{(data, reload) => <HubStatusView data={data} getLetters={getHubLetters} getInbox={getHubInbox} "
                      "reload={reload} />}")
PAGE_KEEP = ("PageFrame", 'title="七端与信箱"', "load={getHubStatus}", "getLetters={getHubLetters}", "getInbox={getHubInbox}",
             '"这个仓库还没有 hub 的主任务"', "hub-StatusView")
# 视图里 useCallback 的个数：基线四个（开、关两个抽屉各两个），本片的打开 / 关掉 / 发完至少再用一个稳住
VIEW_USE_CALLBACK_MIN = 5

# ---- 第 9、12 条：用例文件 ----
NEW_TEST_MARKS = (
    (API_TEST_REL, ("setLiveClientForTests", "/api/v1/preview", "hub.stop", "/api/v1/hub/tasks/", "/stop")),
    (LOGIC_TEST_REL, ("hubTaskActionsAllowed", "HUB_STOP_MAX_CHARS", "hubStopDoneLine", "hubTaskBusy")),
    (DIALOG_TEST_REL, ("停止：T072", "确认停止", "预览之后这封信或任务的状态变了，请重新预览", "稍后再试",
                       "结果未知，请重读七端与信箱核对")),
)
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
    "data 模式：标题是「七端与信箱」，视图渲染出来",
    "empty 模式：走空态，标题逐字",
    "error 模式：出错块带内核报错原文与「重试」按钮",
    "hub 在 roles 之后，Ctrl+4 切到它，设置仍是 Ctrl+,",
)
PAGE_TEST_IT_BASE = 18
PAGE_TEST_NEW_MARKS = ("停止…", "停止 T072", "停止：T072", "已停止 T072", "reload", "button.hub-task-button")

# ---- 兼容性：份数与依赖 ----
MOCK_JSON_COUNT = 14
PAGE_COUNT = 10
PKG_DEPS = ("react", "react-dom", "@testing-library/dom", "@testing-library/react", "@types/react", "@types/react-dom",
            "@vitejs/plugin-react", "jsdom", "typescript", "vite", "vitest")

# ---- 联网词与禁用词 ----
NETWORK_WORDS = ("fetch", "XMLHttpRequest", "EventSource", "WebSocket")
BANNED_SUBSTRINGS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")
HEX_RE = re.compile(r"#[0-9a-fA-F]{3,8}\b")
COLOR_FN_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\s*\(")
PX_RE = re.compile(r"/\*.*?\*/|(?<![\w.-])(\d*\.?\d+)px", re.S)
COLOR_DECL_RE = re.compile(r"(?m)^\s*(?:color|background|background-color|border-color|fill|stroke)\s*:\s*([^;]*);")
CSS_KEYWORD_RE = re.compile(r"(?:transparent|none|inherit|currentcolor|initial|unset|revert|revert-layer)", re.I)
# 时限是最后一个实参；多行写法里闭括号前带不带尾逗号都认（api.ts 里 usePreset 带、sendHubReply 不带）
TIMEOUT_TAIL_RE = re.compile(r",(30|90|PREVIEW_TIMEOUT_SECONDS|WRITE_TIMEOUT_SECONDS),?\)$")
# 预览的两层：data.preview.preview；写成可选链 row?.preview?.preview 也认
NESTED_PREVIEW_RE = re.compile(r"\.preview(?:\?\.|\.)preview")
# 映射不出时 data 给 null：对象字面量里的 `data: null`，或条件表达式交回的 `… : null`
DATA_NULL_RE = re.compile(r"\bdata\s*:\s*null\b|:null(?=[,})?]|$)")
CONFIRM_RE = re.compile(r"['\"][A-Za-z0-9_-]{43}['\"]")
SHA12_RE = re.compile(r"['\"][0-9a-f]{12}['\"]")
COUNT_RE = re.compile(r"\}/(?:2000|\{HUB_STOP_MAX_CHARS\})")
TEXTAREA_LABEL_RE = re.compile(r"aria-label=[\"']停止信正文[\"']")
STOP_ARIA_RE = re.compile(r"aria-label=\{(?:[`\"']停止 \$\{[^}]+\}[`\"']|[`\"']停止 [`\"']\s*\+\s*[\w$.]+)\}")
EXIT4_RE = re.compile(r"status\s*===\s*409\s*&&\s*\w+\.body\.exit_code\s*===\s*4")
EXIT3_RE = re.compile(r"status\s*===\s*409\s*&&\s*\w+\.body\.exit_code\s*===\s*3")
# 守着 [确认停止] / 对话框的条件（状态名随实现）：`{preview !== null && (`、`{preview && (`、`{preview !== null ? …`、
# `{preview === null ? null : …`、`{preview ? (…) : null}`
PREVIEW_GATE_RE = re.compile(r"\{(\w+)\s*(?:!==\s*null\s*)?&&|\{(\w+)\s*!==\s*null\s*\?|\{(\w+)\s*===\s*null\s*\?\s*null\s*:"
                            r"|\{(\w+)\s*\?")
CSS_IMPORT_RE = re.compile(r"import\s*['\"]([^'\"]+\.css)['\"]")
HS_RULE_RE = re.compile(r"\.hs-[A-Za-z_][\w-]*\s*\{")
CALLBACK_RE = re.compile(r"const\s+(\w+)\s*=\s*useCallback\(")
RE_WORD_RE = re.compile(r"\b[A-Z_]+_RE\b")
# 焦点目标（合同第 7 条）：任务号按钮既有的 class 名，焦点按 `tbody tr[data-task="<任务号>"] button.hub-task-button` 找
TASK_BUTTON_CLASS = "hub-task-button"
USE_EFFECT_RE = re.compile(r"\buseEffect\s*\(")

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
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T087 的新文件）"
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


def _call_body(flat, marker):
    """比对形 flat 里 `<marker>( … )` 括号里的内容，连同配对的闭括号；括号配不上只给到末尾；找不到给 None。"""
    at = flat.find(marker)
    if at < 0:
        return None
    paren = flat.find("(", at + len(marker))
    if paren < 0:
        return None
    inner = _balanced(flat, paren, "(", ")")
    close = paren + 1 + len(inner)
    return inner + (")" if close < len(flat) and flat[close] == ")" else "")


def _object_items(flat, open_at):
    """比对形 flat[open_at] 是 `{`：按顶层逗号拆出各项 `键:值`（三种括号配对）；返回 (各项, 闭括号的位置；配不上给末尾)。"""
    inner = _balanced(flat, open_at)
    items, depth, start = [], 0, 0
    for index, char in enumerate(inner):
        if char in "{[(":
            depth += 1
        elif char in "}])":
            depth -= 1
        elif char == "," and depth == 0:
            items.append(inner[start:index])
            start = index + 1
    if inner[start:].strip():
        items.append(inner[start:])
    return items, open_at + 1 + len(inner)


def _item_key(item):
    item = item.strip()
    return item.split(":", 1)[0].strip() if ":" in item else item


def _item_value(item):
    item = item.strip()
    return item.split(":", 1)[1].strip() if ":" in item else item


def _arg_items(code, value):
    """post 的第二个参数（比对形）：对象字面量按顶层逗号拆；写成 name(args…) 时到那个小函数里找它交回的 `{task: …}` 对象字面量。找不到给 None。"""
    value = value.strip()
    if value.startswith("{"):
        return _object_items(value, 0)[0]
    called = re.match(r"([A-Za-z_$][\w$]*)\(", value)
    if called is None:
        return None
    name = called.group(1)
    flat_code = _flat(code)
    for head in ("function " + name + "(", "const " + name + " ="):
        start = flat_code.find(head)
        brace = flat_code.find("{task:", start)
        if start >= 0 and brace >= 0:
            return _object_items(flat_code, brace)[0]
    return None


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


def _tag_block(code, open_marker, close_tag):
    """从 open_marker 起到它之后第一个 close_tag 止的一段（含两头）；找不到给空串。"""
    start = code.find(open_marker)
    if start < 0:
        return ""
    end = code.find(close_tag, start)
    return code[start:end + len(close_tag) if end >= 0 else len(code)]


def _enclosing_open(code, at):
    """code 里包住 at 的最内层 `{` 的位置（从 at 往前按大括号配对找，不管字符串里的括号）；找不到给 -1。"""
    depth = 0
    for index in range(at - 1, -1, -1):
        char = code[index]
        if char == "}":
            depth += 1
        elif char == "{":
            if depth == 0:
                return index
            depth -= 1
    return -1


def _hook_effects(code):
    """去注释后的 code 里每个 `useEffect(() => { … }, [依赖])` 的 (函数体, 依赖数组原文)；不是这个形状的那一次跳过。"""
    effects = []
    for m in USE_EFFECT_RE.finditer(code):
        inner = _balanced(code, m.end() - 1, "(", ")")
        arrow = re.search(r"=>\s*\{", inner)
        if arrow is None:
            continue
        body = _balanced(inner, arrow.end() - 1)
        rest = inner[arrow.end() + len(body) + 1:]
        deps_at = rest.find("[")
        effects.append((body, _balanced(rest, deps_at, "[", "]") if deps_at >= 0 else ""))
    return effects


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


def _imports_component(text, name):
    """从组件库引了 name（'../components' 或 '../components/<文件>' 两条路径都认）。"""
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]\.\./components(?:/[A-Za-z]+)?['\"]", strip_ts_comments(text)):
        if re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)):
            return True
    return False


def _exports_function(code, name):
    return bool(re.search(r"export\s+function\s+" + re.escape(name) + r"\s*\(", code))


def _exports_any(code, name):
    return bool(re.search(r"export\s+(?:function\s+|const\s+|type\s+|interface\s+)?(?<![A-Za-z0-9_$])" + re.escape(name) + r"\b", code))


def _css_problems(css, title):
    """样式表：注释之外不写十六进制颜色与颜色函数；颜色属性取 --tt-* 令牌（transparent、none、inherit 这类关键字不算写死的颜色）；
    除 0 与 1px 外的 px 字面量所在行带出处注释。三项与 t072 S08、t079 S10、t085 S06 同口径。"""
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
    """S01 / D09、D10（合同第 1、2、6 条与兼容性）：hub-logic.ts 只加不改——HUB_STOP_MAX_CHARS 是 2000；hubTaskActionsAllowed、hubStopDoneLine、
    hubTaskBusy 三个纯函数的签名逐字；hubTaskActionsAllowed 认 active 与 blocked、任务号按 ^T[0-9]{3,6}$ 的形状判（正则字面量，或引整串匹配的
    常量 / hubReplyTaskId）；hubStopDoneLine 里「已停止 」「（信件 」「，审计 」「（审计 」四个片段；hubTaskBusy 里两句「正在办」原文与「稍后再试」；
    t085 的两个常量与六个回信函数签名逐字不动；既有导出一个不少；从 ../../api 只 import type；不碰 DOM 与计时器；连注释都不出现禁用词。
    逐类的取值由 V03 的 hub-task-ops-logic.test.ts 背书。"""
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for decl in STOP_LOGIC_DECLS + REPLY_LOGIC_DECLS:
        if _flat(decl) not in flat:
            problems.append(f"hub-logic.ts 应含声明（合同逐字）：{decl}")
    allowed = _region(code, "export function hubTaskActionsAllowed(")
    if allowed:
        for status in ("active", "blocked"):
            if ("'" + status + "'") not in allowed and ('"' + status + '"') not in allowed:
                problems.append(f"hubTaskActionsAllowed 应认 status 是「{status}」（done、stopped、null 与未知都不行）")
        if not (any(mark in allowed for mark in TASK_SHAPE_MARKS) or RE_WORD_RE.search(allowed)):
            problems.append("hubTaskActionsAllowed 应按 ^T[0-9]{3,6}$ 判任务号（写正则，或引整串匹配的常量 / hubReplyTaskId）")
    region_pieces = (
        ("export function hubStopDoneLine(", DONE_LINE_PIECES),
        ("export function hubTaskBusy(", BUSY_PIECES),
    )
    for head, pieces in region_pieces:
        region = _region(code, head)
        if region and not all(_flat(piece) in _flat(region) for piece in pieces):
            problems.append(f"{head[:-1]} 里应含逐字片段：" + "、".join(pieces))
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
    """S02 / D07、D10（合同第 3 条与兼容性）：api.ts 另起一段——三个类型（字段逐字；HubStopPreview 的字段顺序照内核 _hub_stop_preview 的键序）、两个函数（签名逐字、不写 async）；previewHubStop 的
    live 分支打 /api/v1/preview，正文顶层只有 action 与 args 两个键、action 是 'hub.stop'、args 里只有 task: args.task 与 text: args.text、
    30 秒；映射取 body.data.preview.preview 与 body.data.confirmation，映射不出时 data 给 null；桩分支走 mockHubStopPreview(args)。
    sendHubStop 的 live 分支打 /api/v1/hub/tasks/<encodeURIComponent(task)>/stop，正文是 {task, text, confirmation}、90 秒，桩分支走
    mockHubStopSend(args, confirmation)。回执仍复用 parseHubReplyReceipt（不另抄一份）；WriteAction 不加 hub.stop；文件头「14 个读函数」与
    既有导出不动，既有函数仍是 `export function 名字(`。逐字的请求正文与时限由 V03 的 hub-task-ops-api.test.ts 背书。"""
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for name, fields in STOP_API_TYPES:
        got = _interface_body(code, name)
        if not got:
            problems.append(f"api.ts 应导出 export interface {name}（基线上还没有）")
        elif _flat(got).rstrip(";") != _flat(fields).rstrip(";"):
            problems.append(f"{name} 的字段应逐字是 {fields}")
    for decl in (STOP_PREVIEW_FN_WANT, STOP_SEND_FN_WANT, PARSE_FN_WANT):
        if _flat(decl) not in flat:
            problems.append(f"api.ts 应含声明（合同逐字）：{decl}")
    preview = _flat(_region(code, "export function previewHubStop("))
    if not preview:
        problems.append("api.ts 应有 previewHubStop（基线上还没有）")
    else:
        post = _call_body(preview, "client.post<unknown>")
        if post is None:
            problems.append("previewHubStop 的 live 分支应用 client.post<unknown>(…) 打 /api/v1/preview")
        elif not post.startswith(_flat(PREVIEW_PATH_FLAT)):
            problems.append("预览的路径应逐字是 '/api/v1/preview'")
        else:
            items, close = _object_items(post, len(_flat(PREVIEW_PATH_FLAT)))
            if [_item_key(item) for item in items] != ["action", "args"]:
                problems.append("预览正文的顶层应只有 action 与 args 两个键（多一个键服务回 400）")
            else:
                if _item_value(items[0]) != _flat("'hub.stop'"):
                    problems.append("预览正文的 action 应逐字是 'hub.stop'")
                args_items = _arg_items(code, _item_value(items[1]))
                wanted = ["task:args.task", "text:args.text"]
                if args_items is None or [_flat(item) for item in args_items] != wanted:
                    problems.append(f"预览正文的 args 里应只有 {wanted}（写成对象字面量，或经一个小函数整理）")
            tail = TIMEOUT_TAIL_RE.search(post[close:])
            if tail is None or tail.group(1) not in PREVIEW_TIMEOUTS:
                problems.append("预览的时限应是 30 秒")
        if not (NESTED_PREVIEW_RE.search(preview) and "confirmation:" in preview and DATA_NULL_RE.search(preview)):
            problems.append("预览的映射应取 body.data.preview.preview 与 body.data.confirmation；映射不出时 data 给 null")
        if "mockHubStopPreview(args)" not in preview:
            problems.append("previewHubStop 的桩分支应走 mockHubStopPreview(args)")
    send = _flat(_region(code, "export function sendHubStop("))
    if not send:
        problems.append("api.ts 应有 sendHubStop（基线上还没有）")
    else:
        post = _call_body(send, "client.post<null>")
        path = _flat(STOP_SEND_PATH_WANT)
        if post is None:
            problems.append("sendHubStop 的 live 分支应用 client.post<null>(…) 打 /api/v1/hub/tasks/<任务号>/stop")
        elif not post.startswith(path + ","):
            problems.append(f"确认的路径应逐字是 {STOP_SEND_PATH_WANT}")
        else:
            tail = TIMEOUT_TAIL_RE.search(post)
            if tail is None or tail.group(1) not in SEND_TIMEOUTS:
                problems.append("确认的时限应是 90 秒")
            items = _arg_items(code, post[len(path) + 1:tail.start()] if tail else post[len(path) + 1:])
            keys = [] if items is None else [_item_key(item) for item in items]
            if sorted(keys) != sorted(SEND_BODY_KEYS):
                problems.append(f"确认的正文应逐字是 {{task, text, confirmation}}（三个键，不多不少），实际 {keys}")
            else:
                by_key = {_item_key(item): _item_value(item) for item in items}
                if by_key.get("task") != "args.task" or by_key.get("text") != "args.text":
                    problems.append("确认的正文里 task 与 text 应取 args.task 与 args.text")
                if by_key.get("confirmation") not in ("confirmation", "confirmation:confirmation"):
                    problems.append("确认的正文里 confirmation 应是入参 confirmation")
        if "mockHubStopSend(args,confirmation)" not in send:
            problems.append("sendHubStop 的桩分支应走 mockHubStopSend(args, confirmation)")
    union = _block(code, "export type WriteAction", ";")
    if "hub.stop" in union:
        problems.append("WriteAction 不加 hub.stop（本片另起两个函数，不走既有的 preview()）")
    if re.search(r"export\s+function\s+parseHubStop\w*\s*\(", code):
        problems.append("回执解析应复用 parseHubReplyReceipt（与回信同形，不另抄一份）")
    if "14 个读函数" not in text[:800]:
        problems.append("api.ts 文件头应仍写「14 个读函数」（本片不改）")
    if "export async function" in code:
        problems.append("api.ts 不该有 export async function（既有读函数的 `export function 名字(` 写法被 t022 S02 钉着）")
    for name in API_KEEP:
        if not _exports_function(code, name):
            problems.append(f"api.ts 的既有导出 {name} 应仍是 `export function {name}(`")
    for name in API_TYPES_KEEP:
        if not _exports_any(code, name):
            problems.append(f"api.ts 的既有类型导出 {name} 不该被改名或删掉")
    fail_if(problems, "数据层（S02）")


def test_s03_mock_fixture():
    """S03 / D08（合同第 4 条）：mock/hub-task-ops.ts 导出 mockHubStopPreview 与 mockHubStopSend（签名逐字）；预览给固定的一份数据
    （站主 → womovie-c8、停止、task_id 取入参、chars 按去首尾空白后的码点数、sha256_12 是 12 位小写十六进制），确认号是一个 43 位 base64url 的
    固定串；确认时 writeScenario() 是 'stale' 那一段回 409 与内核那一句原文、是 'exit3' 那一段回 409 与「执行端正在办」那一句原文，
    两个 409 的信封都是 ok 假、data null、output 空、elapsed_ms 12；exit_code 4 与 3 的字面量都在；其余回 200、output 是回执 JSON
    （delivered 与 audit）用 JSON.stringify 生成后按行拆开；不用计时器；对 ../api 只 import type；从 ./writes 引 writeScenario；
    文件里不写 JSON 字面量。三种情景逐值的回放由 V03 与战后白盒测试背书。"""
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
    preview = _flat(_region(code, "export function mockHubStopPreview("))
    if not preview:
        problems.append("夹具应有 mockHubStopPreview")
    else:
        for piece in MOCK_PREVIEW_PIECES:
            if _flat(piece) not in preview:
                problems.append(f"夹具的预览数据应含「{piece}」")
        if "[...args.text.trim()].length" not in preview and "hubReplyChars(" not in preview:
            problems.append("夹具的 chars 应是去首尾空白后的码点数")
        if not SHA12_RE.search(preview):
            problems.append("夹具的 sha256_12 应是一个 12 位小写十六进制的固定串")
    if not CONFIRM_RE.search(code):
        problems.append("夹具应有一个 43 位 base64url 字符的固定确认号（照 mock/hub-reply.ts 那一个的形状与长度）")
    send = _flat(_region(code, "export function mockHubStopSend("))
    if not send:
        problems.append("夹具应有 mockHubStopSend")
    else:
        if "writeScenario()" not in send:
            problems.append("确认应看 writeScenario()")
        labels = {"stale": (send.find(_flat("'stale'")), MOCK_STALE_MSG), "exit3": (send.find(_flat("'exit3'")), MOCK_EXIT3_MSG)}
        if any(at < 0 for at, _ in labels.values()):
            problems.append("确认应分 'stale' 与 'exit3' 两种情景")
        else:
            # 每个标签到自己之后另一个标签之前是它那一支（谁先谁后都认）；原文必须落在自己那一支里
            for name, (own, message) in labels.items():
                other = [at for key, (at, _) in labels.items() if key != name][0]
                branch = send[own:other if other > own else len(send)]
                for piece in MOCK_CONFLICT_BRANCH + (_flat(message),):
                    if _flat(piece) not in branch:
                        problems.append(f"{name} 那一支应含「{piece}」")
        for piece, code_value in (("stale", "exit_code:4"), ("exit3", "exit_code:3")):
            if code_value not in send:
                problems.append(f"夹具的 {piece} 那一支应含「{code_value}」")
        receipt = _flat("JSON.stringify({delivered: '" + MOCK_DELIVERED + "', audit: '" + MOCK_AUDIT + "', notes: []}, null, 2).split('\\n')")
        for piece in MOCK_SUCCESS_PIECES + (receipt,):
            if piece not in send:
                problems.append(f"成功那一支应含「{piece}」")
    for bad in ("setTimeout", "setInterval", "export async function"):
        if bad in code:
            problems.append(f"夹具不用计时器、不写 async，不应出现 {bad}")
    if '{"' in text:
        problems.append("夹具里不应出现 JSON 形状的正文（output 用 JSON.stringify 生成）")
    for bad in BANNED_SUBSTRINGS:
        if bad in text:
            problems.append(f"夹具连注释都不应出现 {bad}")
    fail_if(problems, "夹具（S03）")


def _gated_state_name(before):
    """[确认停止] 的 <Button 之前那一段里，最后一个 `{X !== null &&` / `{X &&` / `{X === null ? null :` 守着的那个状态名；找不到给 None。"""
    gates = list(PREVIEW_GATE_RE.finditer(before))
    if not gates:
        return None
    return next(group for group in gates[-1].groups() if group is not None)


def test_s04_stop_dialog():
    """S04 / D02、D03、D04、D05（合同第 5、8 条）：HubStopDialog 的签名逐字；用组件库的 Dialog（open 恒为 true、dismissible 随发送中变）、
    标题「停止：<task>」；原生 textarea 的 aria-label「停止信正文」、onChange 里清掉预览；计数 N/2000；预览区四行的标签与「 字」；
    两枚 Button（预览、确认停止）与 disabled、字数上限取 HUB_STOP_MAX_CHARS；[确认停止] 由 `preview !== null` 这类条件守着；
    三条错误文案与 409 且 exit_code 4 / 3 的分支、正在办那一句用 hubTaskBusy(reply.body.messages) 判；失败照 reply.body.messages 原文；
    不查操作表；不用内联 style、dangerouslySetInnerHTML、role="status"、matchMedia 等；hub-stop-dialog.css 只用设计令牌（hs- 前缀的类），
    由对话框自己 import。焦点、计数与各分支的表现由 V03 的 hub-stop-dialog.test.tsx 背书。"""
    need_file(DIALOG_REL)
    need_file(DIALOG_CSS_REL)
    text = read_rel(DIALOG_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(STOP_DIALOG_DECL_WANT) not in _decl_shape(code):
        problems.append(f"HubStopDialog 的签名应逐字是 {STOP_DIALOG_DECL_WANT}")
    for piece in STOP_DIALOG_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"对话框应含逐字片段「{piece}」")
    for label in STOP_PREVIEW_LABELS:
        if label not in code:
            problems.append(f"预览区应有标签「{label}」")
    for call in STOP_DIALOG_CALLS:
        if _flat(call) not in flat:
            problems.append(f"对话框应含「{call}」")
    if not COUNT_RE.search(code):
        problems.append("计数应逐字 `N/2000`（N 是 hubReplyChars(text)；2000 写成字面量或 HUB_STOP_MAX_CHARS 都认）")
    if _flat(">预览</Button>") not in flat:
        problems.append("[预览] 的文案应逐字「预览」")
    if code.count("<Button") < 2:
        problems.append("[预览] 与 [确认停止] 都应用组件库的 Button")
    if "409" not in code or not EXIT4_RE.search(code):
        problems.append("确认失败应按 status 409 且 body.exit_code === 4 分出「请重新预览」那一支")
    if not EXIT3_RE.search(code):
        problems.append("确认失败应按 status 409 且 body.exit_code === 3 分出「正在办」那一支")
    confirm_at = code.find("确认停止")
    state = None
    if confirm_at < 0:
        problems.append("对话框应有文案逐字「确认停止」的按钮")
    else:
        button_at = code.rfind("<Button", 0, confirm_at)
        prev_close = code.rfind("</Button>", 0, button_at)
        before = code[prev_close + len("</Button>"):button_at] if button_at >= 0 and prev_close >= 0 else ""
        state = _gated_state_name(before)
        if state is None:
            problems.append("[确认停止] 应只在预览成功之后出现（写成 `{preview !== null && (<Button …>确认停止</Button>)}` 这类）")
    area = _tag_block(code, "<textarea", "/>")
    if "<textarea" not in area:
        problems.append("正文应是原生 textarea")
    else:
        if not TEXTAREA_LABEL_RE.search(area):
            problems.append("textarea 的 aria-label 应逐字「停止信正文」")
        if "onChange" not in area:
            problems.append("textarea 应有 onChange")
        clears = re.search(r"set[A-Z]\w*\(\s*null\s*\)", area)
        if clears is None:
            problems.append("改正文应清掉预览（onChange 里把预览状态设回 null）")
        elif state is not None and clears.group(0).replace(" ", "") != "set" + state[0].upper() + state[1:] + "(null)":
            problems.append(f"改正文清掉的应是守着 [确认停止] 的那个预览状态（{state}）")
    attrs = _jsx_attrs(code, "Dialog")
    if not attrs:
        problems.append("对话框应用组件库的 Dialog")
    else:
        attrs_flat = _flat(attrs)
        if not ("<Dialogopen" in attrs_flat or "open={true}" in attrs_flat or "open=true" in attrs_flat):
            problems.append("Dialog 的 open 应恒为 true（由父组件控制挂载）")
        if "dismissible=" not in attrs_flat:
            problems.append("Dialog 应传 dismissible（发送中为 false）")
        if "停止：" not in attrs or "task" not in attrs:
            problems.append("Dialog 的 title 应逐字「停止：<task>」")
    for name in ("Dialog", "Button"):
        if not _imports_component(text, name):
            problems.append(f"对话框应从 ../components 引组件库的 {name}")
    if CSS_IMPORT_RE.findall(code) != ["./hub-stop-dialog.css"]:
        problems.append("hub-stop-dialog.css 应由 HubStopDialog.tsx 自己 import，且不另引别的样式表")
    for bad in DIALOG_BANNED:
        if bad in text:
            problems.append(f"对话框文件里不应出现 {bad}（注释与字符串也算）")
    for word in NETWORK_WORDS:
        if re.search(r"\b" + re.escape(word) + r"\b", text):
            problems.append(f"对话框文件里不应出现整词 {word}（注释与字符串也算）")
    css = read_rel(DIALOG_CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    if not HS_RULE_RE.search(body):
        problems.append("hub-stop-dialog.css 应有 hs- 前缀的类选择器的规则（与 hr-dialog 区分开）")
    problems += _css_problems(css, "hub-stop-dialog.css")
    fail_if(problems, "对话框（S04）")


def test_s05_view_wiring():
    """S05 / D01、D06、D11（合同第 7 条）：视图的新签名逐字（多一个 reload: () => Promise<void>）；停止状态是 useState<string | null>，
    对话框由它守着挂在视图里（<HubStopDialog task=… onClose=… onSent=… />，从 ../../writes/HubStopDialog 引）；任务格在任务号按钮之后放
    <span className="hub-task-ops">，里面一枚 ghost、sm 的 Button：文案逐字「停止…」、aria-label「停止 <任务号>」、带 onKeyDown、不以「查看 」
    开头；span 由 hubTaskActionsAllowed 守着（从 ./hub-logic 引）；成功那一行 <p className="hub-task-done"> 用 hubStopDoneLine，放在
    「站主收件箱」按钮之后（t079 S08 要求那枚按钮紧跟未读段）；成功之后调 reload()，但不在那个回调体里直接 focus()（Dialog 卸载时浮层会把焦点
    抢回去）；焦点放在依赖 data 的 useEffect 里，按 tbody tr[data-task="…"] button.hub-task-button 找那一行的任务号按钮并聚焦；打开、关掉对话框的
    回调用 useCallback 稳住；视图仍只 import ./hub-styles.css、对 ../../api 只 import type；.hub-task-ops 与 .hub-task-done 在
    hub-styles.css 里有规则、样式只用设计令牌。哪些行有按钮、reload 的次数与焦点最终落在哪里由 V01 背书。"""
    need_file(DIALOG_REL)
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(VIEW_DECL_WANT) not in _decl_shape(code):
        problems.append(f"视图的声明应逐字是 {VIEW_DECL_WANT}")
    for piece in ("reload: () => Promise<void>", "useState<string | null>", DONE_LINE_WANT, "<HubStopDialog", "hubTaskActionsAllowed(",
                  "hubStopDoneLine("):
        if _flat(piece) not in flat:
            problems.append(f"视图应含逐字片段「{piece}」")
    if not re.search(r"\breload\s*\(\s*\)", code):
        problems.append("成功之后应调 reload()（页面传进来的重读）")
    dialog_at = code.find("<HubStopDialog")
    if dialog_at >= 0:
        attrs = _jsx_attrs(code, "HubStopDialog")
        for piece in ("task={", "onClose=", "onSent="):
            if piece not in attrs:
                problems.append(f"<HubStopDialog …> 应传 {piece[:-1]}")
        prev_end = code.rfind(")}", 0, dialog_at)
        before = code[prev_end + 2:dialog_at] if prev_end >= 0 else code[max(0, dialog_at - 200):dialog_at]
        if _gated_state_name(before) is None:
            problems.append("<HubStopDialog> 应由停止状态守着（写成 `{stopTask !== null && (<HubStopDialog … />)}` 这类）")
    else:
        problems.append("对话框应挂在视图里：<HubStopDialog task={…} onClose={…} onSent={…} />")
    span = _tag_block(code, OPS_SPAN_WANT, "</span>")
    if not span:
        problems.append('任务格应在任务号按钮之后放一个 <span className="hub-task-ops">')
    else:
        span_flat = _flat(span)
        for piece in OPS_BUTTON_PIECES:
            if _flat(piece) not in span_flat:
                problems.append(f".hub-task-ops 里的 Button 应含「{piece}」")
        if "<Button" not in span:
            problems.append(".hub-task-ops 里的 [停止…] 应用组件库的 Button")
        if not STOP_ARIA_RE.search(span):
            problems.append("[停止…] 的 aria-label 应逐字「停止 <任务号>」")
        if "查看 " in span:
            problems.append("[停止…] 的 aria-label 不以「查看 」开头（既有用例数的是这些按钮的个数）")
        # 次序按整份视图源码的先后判断，不限定 span 必须写在 taskCell 里（合同第 7 条的写法是同一个 taskCell 里任务号按钮在前；
        # 写在 toRows 里拼在任务号按钮之后也认）。渲染次序、行内第一枚 button 仍是任务号按钮，由 V01 的 page 用例证明。
        span_at = code.find(OPS_SPAN_WANT)
        task_btn_end = -1
        for m in re.finditer(r"<Button\b", code):
            if TASK_BUTTON_CLASS in _jsx_attrs(code[m.start():], "Button"):
                task_btn_end = code.find("</Button>", m.start())
                break
        if task_btn_end < 0:
            problems.append(f"任务号按钮既有的 class 名 {TASK_BUTTON_CLASS} 不该改（合同第 7 条：焦点按它找那一行的任务号按钮）")
        elif not (task_btn_end < span_at):
            problems.append(".hub-task-ops 应跟在任务号按钮之后（按整份视图源码的先后次序；行内第一枚 button 仍是任务号按钮）")
    # 「站主收件箱」按钮取 JSX 里那枚 <Button … data-hub-inbox-button>（回调里的选择器字符串不算）
    inbox = re.search(r"<Button\b[^>]*data-hub-inbox-button", code, re.S)
    inbox_at, done_at = (inbox.start() if inbox else -1), code.find(DONE_LINE_WANT)
    if not (0 <= inbox_at < done_at):
        problems.append("成功那一行 <p className=\"hub-task-done\"> 应放在「站主收件箱」按钮之后")
    if not _importing(text, "../../writes/HubStopDialog", ("HubStopDialog",)):
        problems.append("视图应从 ../../writes/HubStopDialog 引 HubStopDialog")
    if not _importing(text, "./hub-logic", ("hubTaskActionsAllowed", "hubStopDoneLine")):
        problems.append("视图应从 ./hub-logic 引 hubTaskActionsAllowed 与 hubStopDoneLine")
    # 打开、关掉对话框的回调用 useCallback 稳住（toRows 的 useMemo 依赖它们，不然 rows 每次渲染换新数组、Table 会把表内焦点挪到行）
    bodies = {}
    for m in CALLBACK_RE.finditer(code):
        brace = code.find("{", m.end())
        if brace >= 0:
            bodies[m.group(1)] = _balanced(code, brace)
    if len(bodies) < VIEW_USE_CALLBACK_MIN:
        problems.append(f"打开、关掉对话框的回调应用 useCallback 稳住（基线 {VIEW_USE_CALLBACK_MIN - 1} 个，本片至少再加一个）")
    # 焦点（合同第 7 条，顺序固定）：不在调 reload() 的回调体里直接 focus()（Dialog 卸载时浮层把焦点还给打开前的那枚 [停止…] 按钮，
    # 同步 focus 会被抢回去）；放在一个依赖 data 的 useEffect 里，按 tbody tr[data-task="<任务号>"] button.hub-task-button 找那一行的
    # 任务号按钮并聚焦（对话框卸载之后、重读落地之后）。最终 document.activeElement 是那一行的任务号按钮由 V01 的 page 用例证明。
    for m in re.finditer(r"\breload\s*\(\s*\)", code):
        body_at = _enclosing_open(code, m.start())
        if body_at >= 0 and re.search(r"\.focus\s*\(\s*\)", _balanced(code, body_at)):
            problems.append("不能在调 reload() 的回调体里直接 focus()（Dialog 卸载时会被浮层的焦点归还抢回去）；焦点放到依赖 data 的 useEffect 里")
            break
    focus_effects = [(body, deps) for body, deps in _hook_effects(code) if TASK_FOCUS_MARK in body]
    if not focus_effects:
        problems.append("焦点应放在一个 useEffect 里：按 tbody tr[data-task=\"<任务号>\"] button.hub-task-button 找那一行的任务号按钮并聚焦"
                        "（对话框卸载之后、重读落地之后）")
    for body, deps in focus_effects:
        if TASK_BUTTON_CLASS not in body or not re.search(r"\.focus\s*\(\s*\)", body):
            problems.append(f"那个 useEffect 应找 tbody tr[data-task=\"<任务号>\"] button.{TASK_BUTTON_CLASS} 并 focus()"
                            "（不按「行内第一枚 button」找，免得误取 span 里的 [停止…]）")
        if not re.search(r"(?<![\w$])data(?![\w$])", deps):
            problems.append("那个 useEffect 的依赖里应有 data（重读会让 data 换新对象、rows 换新数组，Table 会把表内焦点挪到行：新 data 到位后再给一次）")
    problems += _api_imports_type_only(text, "../../api")
    for bad in ("style={{", "dangerouslySetInnerHTML", 'role="status"'):
        if bad in code:
            problems.append(f"视图不应出现 {bad}")
    if CSS_IMPORT_RE.findall(code) != ["./hub-styles.css"]:
        problems.append("视图仍只 import ./hub-styles.css，不应另引别的样式表")
    css = read_rel(CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    for name in ("hub-task-ops", "hub-task-done"):
        if not re.search(r"\." + re.escape(name) + r"(?![\w-])", body):
            problems.append(f"hub-styles.css 应有 .{name} 的规则")
    problems += _css_problems(css, "hub-styles.css")
    fail_if(problems, "视图接线（S05）")


def test_s06_page_wiring():
    """S06 / D06（合同第 7 条）：页面的 children 改成逐字 {(data, reload) => <HubStatusView data={data} getLetters={getHubLetters}
    getInbox={getHubInbox} reload={reload} />}；既有写法不动：PageFrame、title 逐字、load={getHubStatus}、isEmpty 是模块级函数标识符、
    empty 的 title 逐字。"""
    page = read_rel(PAGE_REL)
    code = strip_ts_comments(page)
    flat = _flat(code)
    problems = []
    if _flat(PAGE_CHILDREN_WANT) not in flat:
        problems.append(f"页面应把 reload 传给视图，children 逐字是 {PAGE_CHILDREN_WANT}")
    for token in PAGE_KEEP:
        if _flat(token) not in flat:
            problems.append(f"页面应含逐字片段「{token}」")
    if not re.search(r"isEmpty=\{[A-Za-z_$][\w$]*\}", code):
        problems.append("isEmpty 应仍是模块级函数标识符（不是内联箭头函数）")
    if not _importing(page, "../api", ("getHubInbox",)):
        problems.append("页面应仍从 ../api 引 getHubInbox（视图不在运行时引 api）")
    fail_if(problems, "页面接线（S06）")


def test_s07_test_files():
    """S07 / D12、D14（合同第 9、12 条）：三份新用例文件在位（api 用例注入假客户端、逻辑用例点到四个纯函数、对话框用例点到预览、确认停止、
    稍后再试与连接中断的文案），四份都没有 skip / only / todo，三份新的各不少于 3 条；page-hub-status.test.tsx 只加不删：基线 18 条的标题
    都还在、总数加了，并含「停止…」「停止 T072」「停止：T072」「已停止 T072」、reload 与 button.hub-task-button（用例③断言成功后
    document.activeElement 是那一行的任务号按钮）。"""
    problems = []
    for rel, marks in NEW_TEST_MARKS:
        need_file(rel)
        that = read_rel(rel)
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
        if len(re.findall(r"\bit\(", that)) < 3:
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
    if len(re.findall(r"\bit\(", page_test)) < PAGE_TEST_IT_BASE + 1:
        problems.append(f"{PAGE_TEST_REL} 应加「停止」的用例（基线 {PAGE_TEST_IT_BASE} 条，只加不删）")
    for mark in PAGE_TEST_NEW_MARKS:
        if mark not in page_test:
            problems.append(f"{PAGE_TEST_REL} 应含「{mark}」")
    fail_if(problems, "用例文件（S07）")


def test_s08_network_words():
    """S08 / D11（合同兼容性一节）：desktop/web/src 下（src/live 除外）的 .ts / .tsx / .css / .json 任何文字都不出现整词 fetch、
    XMLHttpRequest、EventSource、WebSocket（注释与字符串也算；照 t085 S08 的写法）；hub-logic.ts 与本片三份新文件按子串扫，
    连 refetch、fetchX、innerHTML、eval( 都不行。"""
    for rel in NEW_FILES:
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
    for rel in (LOGIC_REL,) + NEW_FILES:
        that = read_rel(rel)
        for bad in BANNED_SUBSTRINGS:
            if bad in that:
                problems.append(f"{rel} 连注释都不应出现 {bad}")
    fail_if(problems, "联网词（S08）")


def test_s09_compatibility_counts():
    """S09 / D10（合同 Non-goals 与兼容性）：夹具只加 .ts（src/mock/hub-task-ops.ts 在位）；src/mock 的 JSON 仍恰好 14 份、src/pages 顶层仍恰好
    10 个 *Page.tsx（不加页面文件、不加 JSON 夹具）；desktop/web/package.json 的依赖仍含基线那 11 样（不删依赖）。
    旧门禁钉住的逐字片段由 R01 里那些门禁自己查，范围由调度器的范围检查管。"""
    need_file(MOCK_REL)
    jsons = sorted(p.name for p in (REPO_ROOT / MOCK_DIR_REL).glob("*.json"))
    assert len(jsons) == MOCK_JSON_COUNT, f"src/mock 应仍恰 {MOCK_JSON_COUNT} 份 JSON，现在 {len(jsons)} 份：{jsons}"
    pages = sorted(p.name for p in (REPO_ROOT / f"{SRC_REL}/pages").glob("*Page.tsx"))
    assert len(pages) == PAGE_COUNT, f"src/pages 顶层应仍恰 {PAGE_COUNT} 个 *Page.tsx，现在 {len(pages)} 个：{pages}"
    pkg = json.loads(read_rel(PKG_REL))
    declared = set(pkg.get("dependencies", {})) | set(pkg.get("devDependencies", {}))
    missing = [name for name in PKG_DEPS if name not in declared]
    assert not missing, f"desktop/web/package.json 的既有依赖不该被删：{missing}"


def test_transitional_row_has_only_the_stop_button():
    """T088（追加预算）会在 .hub-task-ops 里加第二枚 [追加预算…] 并推翻本条：T088 开工的合同落地之前退役本用例。
    本片（87a）只做「停止」：行内只有一枚 [停止…]——span.hub-task-ops 里恰一枚 Button，视图里没有「追加预算」。"""
    need_file(DIALOG_REL)
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    span = _tag_block(code, OPS_SPAN_WANT, "</span>")
    assert span, '任务格应有 <span className="hub-task-ops">'
    assert span.count("<Button") == 1, "本片行内只有一枚 [停止…]（.hub-task-ops 里恰一枚 Button）"
    assert "追加预算" not in text, "「追加预算」归 T088：本片的视图里不该出现它"
