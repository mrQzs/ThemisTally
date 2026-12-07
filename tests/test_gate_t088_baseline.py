"""T088 战前门禁（前端）：站主操作台 D2b（界面，二）——七端与信箱页主任务行加 [追加预算…]（对话框：预览、确认号、并发保护）
（合同 t088-desktop-hub-budget-ui.v1，基线 123adcf16e）。

断言范围（DoD 对照）：

- S01 / D10：hub-logic.ts 只加不改——HUB_BUDGET_MAX_ATTEMPTS 是 20、HUB_BUDGET_MAX_CHARS 是 2000，hubBudgetAttempts（只认十进制整数串、上限取
  HUB_BUDGET_MAX_ATTEMPTS）、hubBudgetPair（「 → 」、null 写「—」）、hubWallText（「小时」「分」、null 写「—」）、hubBudgetBusy（「正在办」且不含
  「稍后再试」）、hubBudgetDoneLine（「已追加 」「（合同 」「，上限 」「 次，审计 」）的签名逐字；t085 与 t087 的既有导出一个不少；从 ../../api 只
  import type；不碰 DOM 与计时器；连注释都不出现禁用词。
- S02 / D08：api.ts 的四个类型（字段逐字；HubBudgetPreview 的字段顺序照内核 _hub_budget_preview 的键序）与三个函数（签名逐字、不写 async）；
  预览打 /api/v1/preview、顶层只有 action 与 args、action 是 'hub.budget'、args 里只有 task、attempts、reason、30 秒；映射取 body.data.preview.preview、
  body.data.preview.notes 与 body.data.confirmation，映射不出时 data 给 null；确认打 /api/v1/hub/tasks/<encodeURIComponent(task)>/budget、正文
  {task, attempts, reason, confirmation}、90 秒；回执解析取 contract、attempts、audit；WriteAction 不加 hub.budget；文件头「14 个读函数」与既有导出不动。
- S03 / D09：mock/hub-budget.ts 的两个导出、固定的预览数据（version [3, 4]、attempts_used 3、上限 [5, args.attempts]、墙钟 [21600, 32400]、sha256_12、
  43 位形状的确认号、exit3 时的 notes）、stale 与 exit3 两个分支各自的原文、成功回执的 output；只 import type；不用计时器。
- S04 / D02–D07：HubBudgetDialog.tsx 的签名、Dialog 的 open / dismissible / footer、标题「追加预算：」、TextField 的 label 与 inputMode（不设 type="number"）、
  textarea 的 aria-label「追加理由」、计数 N/2000 复用 hubReplyChars、dl 五行的标签、两枚按钮（预览、确认追加）与 disabled、[确认追加] 由预览状态守着、
  改任一栏清预览、四条错误文案与 exit_code 4 / 3 的分支、messages 为空时的固定句；禁用的写法；hub-budget-dialog.css 只用设计令牌（hb- 前缀），并由
  对话框自己 import。
- S05 / D01、D07、D11：视图声明不动；任务格的 span.hub-task-ops 里在 [停止…] 之后加第二枚 ghost、sm 的 [追加预算…]（可见文字逐字「追加预算…」、
  aria-label「给 <任务号> 追加预算」、onKeyDown、onClick），仍由 hubTaskActionsAllowed 守着、跟在任务号按钮之后；对话框挂在视图里
  （<HubBudgetDialog task=… onClose=… onDone=… />）；成功那一行 p.hub-task-done 用 hubBudgetDoneLine、两行都在「站主收件箱」按钮之后；onDone 里
  先关框、再记成功那一行、再记待聚焦的任务号、最后 reload()（不在回调体里直接 focus()）；焦点机制沿用 T087；回调用 useCallback 稳住；视图仍只 import
  ./hub-styles.css，对 ../../api 只 import type。
- S06 / D06：停止对话框的同一格——messages 为空时显示逐字「预览没有成功，内核没有给出原因，请重读七端与信箱核对」，既有签名与三条文案不动；
  hub-stop-dialog.test.tsx 只加不删、没有 skip / only / todo。
- S07 / D02–D07、D13：三份新用例文件在位（记号逐条）、四份用例都没有 skip / only / todo；page-hub-status.test.tsx 既有 23 条的标题都在、加了
  「追加预算」的用例。
- S08 / D12：联网词（整词）与三份新文件的子串扫描；「重新读取」一律写「重读」。
- S09 / D11、D12：src/mock 的 JSON 仍 14 份、src/pages 顶层仍 10 个 *Page.tsx、依赖仍是基线那几样；T087 门禁的过渡断言按合同第 10 条退役（删整个函数、
  文件头改一句注明），其余九条用例仍在。

行为面（哪些行有按钮、DOM 次序、焦点、reload 的次数、各失败分支的表现、请求正文与时限的逐字、纯函数逐值）由执行端的包内用例（V01、V03、V04）与战后
白盒测试背书：这一回合 desktop/web 下没有 node_modules，装不了依赖，本文件不起 Vitest、不用 ``pipeline`` 夹具。

基线上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：模块级只导入标准库，仓库文件的读取都在用例函数里；
本文件不起任何子进程。
"""

import ast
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
DIALOG_REL = f"{SRC_REL}/writes/HubBudgetDialog.tsx"
DIALOG_CSS_REL = f"{SRC_REL}/writes/hub-budget-dialog.css"
STOP_DIALOG_REL = f"{SRC_REL}/writes/HubStopDialog.tsx"
MOCK_REL = f"{SRC_REL}/mock/hub-budget.ts"
MOCK_DIR_REL = f"{SRC_REL}/mock"
PKG_REL = f"{WEB_REL}/package.json"
PAGE_TEST_REL = f"{WEB_REL}/tests/page-hub-status.test.tsx"
STOP_TEST_REL = f"{WEB_REL}/tests/hub-stop-dialog.test.tsx"
API_TEST_REL = f"{WEB_REL}/tests/hub-budget-api.test.ts"
LOGIC_TEST_REL = f"{WEB_REL}/tests/hub-budget-logic.test.ts"
DIALOG_TEST_REL = f"{WEB_REL}/tests/hub-budget-dialog.test.tsx"
NEW_FILES = (MOCK_REL, DIALOG_REL, DIALOG_CSS_REL)
NEW_TESTS = (API_TEST_REL, LOGIC_TEST_REL, DIALOG_TEST_REL)
GATE_T087_REL = "tests/test_gate_t087_baseline.py"

# ---- 第 4 条：纯函数（签名逐字；空白不敏感）与文案 ----
BUDGET_LOGIC_DECLS = (
    "export const HUB_BUDGET_MAX_ATTEMPTS = 20;",
    "export const HUB_BUDGET_MAX_CHARS = 2000;",
    "export function hubBudgetAttempts(raw: string): number | null",
    "export function hubBudgetPair(pair: [number | null, number]): string",
    "export function hubWallText(seconds: number | null): string",
    "export function hubBudgetBusy(messages: readonly string[]): boolean",
    "export function hubBudgetDoneLine(task: string, receipt: HubBudgetReceipt): string",
)
# 上限只认不带符号、空格、小数点与指数的十进制整数串：合同写的是 /^[0-9]+$/u（\d 在 JS 里只匹配 ASCII 数字，等价，也认）
DIGITS_ONLY_MARKS = ("/^[0-9]+$/u", "/^\\d+$/u")
DONE_LINE_BUDGET_PIECES = ("已追加 ", "（合同 ", "，上限 ", " 次，审计 ")
PAIR_PIECES = ("→", "—")
WALL_PIECES = ("小时", "分", "—")
BUSY_BUDGET_PIECES = ("正在办", "稍后再试")
# 既有导出（T072 的十一个、T073 的阶段与发信人、T079 的收件箱四个、t085 的八个、t087 的四个）：一个不少
LOGIC_KEEP = (
    "hubUnreadText", "hubUnreadAllZero", "hubOpenTasks", "hubDoneTasks", "hubStageName", "hubStageStatusText", "hubStageTone",
    "hubTaskStatusText", "hubTaskTone", "hubStageLabel", "hubLetterName", "hubLetterStage", "hubLetterTypeTone", "hubLetterTime",
    "hubLetterBodyParts", "hubLettersNewestFirst", "hubLetterTruncatedNote", "hubInboxSummary", "hubInboxButtonLabel",
    "hubInboxTaskLabel", "hubInboxEmptyText",
    "HUB_REPLY_MAX_CHARS", "HUB_REPLY_REWORK_STAGES", "hubReplyTaskId", "hubReplyAllowed", "hubReplyChars", "hubReplyDecisionText",
    "hubReplyReworkText", "hubReplySentLine",
    "HUB_STOP_MAX_CHARS", "hubTaskActionsAllowed", "hubStopDoneLine", "hubTaskBusy",
)

# ---- 第 2 条：api.ts 的类型与函数 ----
BUDGET_API_TYPES = (
    ("HubBudgetArgs", "task: string; attempts: number; reason: string"),
    # 字段顺序照内核 _hub_budget_preview 的键序（合同第 2 条逐字）
    ("HubBudgetPreview", "task_id: string; version: [number, number]; attempts_used: number; max_attempts_total: [number | null, number]; "
                         "max_wall_seconds_total: [number | null, number]; chars: number; sha256_12: string"),
    ("HubBudgetPreviewData", "preview: HubBudgetPreview; notes: string[]; confirmation: string"),
    ("HubBudgetReceipt", "contract: string | null; attempts: number | null; audit: string | null; queued: boolean; notes: string[]"),
)
BUDGET_PREVIEW_FN_WANT = "export function previewHubBudget(args: HubBudgetArgs): Promise<HttpReply<HubBudgetPreviewData>>"
BUDGET_SEND_FN_WANT = "export function sendHubBudget(args: HubBudgetArgs, confirmation: string): Promise<HttpReply<null>>"
PARSE_BUDGET_FN_WANT = "export function parseHubBudgetReceipt(output: readonly string[]): HubBudgetReceipt"
PREVIEW_PATH_FLAT = "'/api/v1/preview',"
BUDGET_SEND_PATH_WANT = "'/api/v1/hub/tasks/' + encodeURIComponent(args.task) + '/budget'"
PREVIEW_TIMEOUTS = ("30", "PREVIEW_TIMEOUT_SECONDS")
SEND_TIMEOUTS = ("90", "WRITE_TIMEOUT_SECONDS")
SEND_BODY_KEYS = ("task", "attempts", "reason", "confirmation")
# 既有导出（t085 时的 47 个函数加 T087 的两个）：仍是 `export function 名字(`（不写 async）
API_KEEP = (
    "getMeta", "getMetaNow", "getStatus", "getAttempt", "readFile", "followFile", "getRoles", "getProfiles", "getPresets",
    "getHubRoles", "getHubStatus", "getHubMetrics", "getHubLetters", "getHubInbox", "diffPresets", "getRuntimes",
    "getQuizsProviders", "getQuizsLive", "getPlugins", "getHistory", "getUsage", "listSecrets", "getHistoryEntry", "getPlugin",
    "preview", "getOperation", "startJob", "getJob", "cancelJob", "usePreset", "setPluginEnabled", "removePreset",
    "removeProfile", "removeRuntime", "rollback", "addProfile", "editProfile", "setHubRole", "unsetHubRole", "setRoleBinding",
    "addRuntime", "savePreset", "verifyPlugins", "previewHubReply", "sendHubReply", "parseHubReplyReceipt",
    "previewHubStop", "sendHubStop",
)
API_TYPES_KEEP = ("Envelope", "HttpReply", "WriteAction", "WriteArgs", "PreviewData", "HubStatusTask", "HubStatusData", "HubLetter",
                  "HubLettersData", "HubInboxData", "HubReplyArgs", "HubReplyPreview", "HubReplyPreviewData", "HubReplyReceipt",
                  "HubStopArgs", "HubStopPreview", "HubStopPreviewData")

# ---- 第 3 条：夹具 ----
MOCK_PREVIEW_FN_WANT = "export function mockHubBudgetPreview(args: HubBudgetArgs): Promise<HttpReply<HubBudgetPreviewData>>"
MOCK_SEND_FN_WANT = "export function mockHubBudgetSend(args: HubBudgetArgs, confirmation: string): Promise<HttpReply<null>>"
MOCK_CONTRACT = "20261201T120000000000Z-owner-a1b2c3"
MOCK_AUDIT = "aud-0123456789abcdef0123456789abcdef"
MOCK_STALE_MSG = "'ERROR: 主任务 ' + args.task + ' 的状态在预览之后变了：什么也没写，重新预览'"
MOCK_EXIT3_MSG = "'ERROR: ' + args.task + ' 的执行端正在办：等它交付再追加'"
MOCK_BUSY_NOTE = "的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）"
MOCK_CONFLICT_BRANCH = ("status:409", "ok:false", "data:null", "output:[]", "command:[]", "elapsed_ms:12")
MOCK_SUCCESS_PIECES = ("status:200", "ok:true", "exit_code:0", "data:null", "messages:[]", "command:[]", "elapsed_ms:20")
MOCK_PREVIEW_PIECES = ("task_id:args.task", "version:[3,4]", "attempts_used:3", "max_attempts_total:[5,args.attempts]",
                       "max_wall_seconds_total:[21600,32400]", "chars:", "sha256_12:")

# ---- 第 5、7 条：对话框 ----
BUDGET_DIALOG_DECL_WANT = ("export function HubBudgetDialog({ task, onClose, onDone }: { task: string; onClose: () => void; "
                           "onDone: (receipt: HubBudgetReceipt) => void })")
BUDGET_PREVIEW_LABELS = ("合同版本", "已用 attempt", "attempt 上限", "累计墙钟", "理由字数")
NO_REASON_MESSAGE = "预览没有成功，内核没有给出原因，请重读七端与信箱核对"
BUDGET_DIALOG_TEXTS = (
    "追加预算：", "新的 attempt 上限", "追加理由", "预览之后主任务或合同变了，请重新预览", NO_REASON_MESSAGE,
    "结果未知，请重读七端与信箱核对", "稍后再试",
)
BUDGET_DIALOG_CALLS = (
    "hubBudgetAttempts(", "hubBudgetPair(", "hubWallText(", "hubBudgetBusy(reply.body.messages)", "hubReplyChars(",
    "previewHubBudget(", "sendHubBudget(", "parseHubBudgetReceipt(", "onDone(", "reply.body.messages", " 次", " 字",
    "HUB_BUDGET_MAX_CHARS", "disabled",
)
# 停止对话框（第 8 条）：签名与三条既有文案不动，只补 messages 为空那一格
STOP_DIALOG_DECL_WANT = ("export function HubStopDialog({ task, onClose, onSent }: { task: string; onClose: () => void; "
                         "onSent: (receipt: HubReplyReceipt) => void })")
STOP_DIALOG_TEXTS = ("停止：", "预览之后这封信或任务的状态变了，请重新预览", "结果未知，请重读七端与信箱核对")
DIALOG_BANNED = ("style={{", "dangerouslySetInnerHTML", "matchMedia", "scrollIntoView", "ResizeObserver", "IntersectionObserver",
                 "重新读取", "getOperation(")

# ---- 第 6 条：视图 ----
VIEW_DECL_WANT = ("export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; "
                  "getLetters: HubLettersReader; getInbox: HubInboxReader; reload: () => Promise<void> })")
OPS_SPAN_WANT = '<span className="hub-task-ops">'
DONE_LINE_WANT = '<p className="hub-task-done">'
BUDGET_BUTTON_PIECES = ('variant="ghost"', 'size="sm"', "追加预算…", "onKeyDown", "onClick")
TASK_FOCUS_MARK = 'tbody tr[data-task="'
TASK_BUTTON_CLASS = "hub-task-button"
# 视图里 useCallback 的个数：基线七个（开、关两个抽屉各两个，停止的开、关、发完），本片的打开 / 关掉 / 发完至少再用一个稳住
VIEW_USE_CALLBACK_MIN = 8

# ---- 第 9 条：用例文件 ----
NEW_TEST_MARKS = (
    (API_TEST_REL, ("setLiveClientForTests", "/api/v1/preview", "hub.budget", "/api/v1/hub/tasks/T072/budget", "parseHubBudgetReceipt",
                    "previewHubBudget", "sendHubBudget")),
    (LOGIC_TEST_REL, ("hubBudgetAttempts", "hubBudgetPair", "hubWallText", "hubBudgetBusy", "hubBudgetDoneLine", "HUB_BUDGET_MAX_ATTEMPTS",
                      "HUB_BUDGET_MAX_CHARS", "'2.5'", "'+3'", "' 3'", "'1e1'", "'03'", "'999999999999'", "14828")),
    (DIALOG_TEST_REL, ("追加预算：T072", "确认追加", "新的 attempt 上限", "追加理由") + BUDGET_PREVIEW_LABELS
     + ("预览之后主任务或合同变了，请重新预览", "稍后再试", NO_REASON_MESSAGE, "结果未知，请重读七端与信箱核对")),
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
    "active 与 blocked 的行有停止，stopped 与展开后的 done 没有",
    "点停止打开标题逐字「停止：T072」的对话框",
    "完整链路成功后 reload 一次、页首显示已停止、焦点落在任务号按钮",
    "行内第一枚 button 仍是任务号按钮，查看按钮个数不变",
    "停止按钮的 Enter 不被行吃掉",
    "data 模式：标题是「七端与信箱」，视图渲染出来",
    "empty 模式：走空态，标题逐字",
    "error 模式：出错块带内核报错原文与「重试」按钮",
    "hub 在 roles 之后，Ctrl+4 切到它，设置仍是 Ctrl+,",
)
PAGE_TEST_IT_BASE = 23
PAGE_TEST_NEW_MARKS = ("追加预算…", "给 T072 追加预算", "追加预算：T072", "已追加 T072 的预算", "button.hub-task-button")
STOP_TEST_KEEP = (
    "打开后标题「停止：T072」，焦点在 textarea，0/2000，预览禁用",
    "写一个字后 1/2000，预览可用",
    "写 2001 个字后预览禁用、计数 2001/2000",
    "预览成功出现四行，确认停止出现",
    "预览之后改正文，确认停止消失",
    "预览失败照 messages 原文，正文保留，可再次预览",
    "确认成功后 onSent 收到 delivered 与 audit，对话框关闭",
    "409 且 exit_code 4：提示重新预览，正文保留，确认停止消失",
    "409 且 exit_code 3：照原文并加稍后再试，正文保留",
    "其它失败照内核 messages 原文，正文保留",
    "连接中断显示结果未知，正文保留",
)
STOP_TEST_IT_BASE = 11

# ---- 兼容性：份数、依赖与 T087 过渡断言的退役 ----
MOCK_JSON_COUNT = 14
PAGE_COUNT = 10
PKG_DEPS = ("react", "react-dom", "@testing-library/dom", "@testing-library/react", "@types/react", "@types/react-dom",
            "@vitejs/plugin-react", "jsdom", "typescript", "vite", "vitest")
T087_RETIRED_TEST = "test_transitional_row_has_only_the_stop_button"
T087_OLD_HEADER_LINE = "- transitional：本片行内只有一枚 [停止…]（T088 加 [追加预算…] 之前成立）。"
T087_GATE_KEEP = (
    "test_s01_logic_pure_functions", "test_s02_api_layer", "test_s03_mock_fixture", "test_s04_stop_dialog", "test_s05_view_wiring",
    "test_s06_page_wiring", "test_s07_test_files", "test_s08_network_words", "test_s09_compatibility_counts",
)

# ---- 联网词与禁用词 ----
NETWORK_WORDS = ("fetch", "XMLHttpRequest", "EventSource", "WebSocket")
BANNED_SUBSTRINGS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
REREAD_WORD = "重新读取"
SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")
HEX_RE = re.compile(r"#[0-9a-fA-F]{3,8}\b")
COLOR_FN_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch|color)\s*\(")
PX_RE = re.compile(r"/\*.*?\*/|(?<![\w.-])(\d*\.?\d+)px", re.S)
COLOR_DECL_RE = re.compile(r"(?m)^\s*(?:color|background|background-color|border-color|fill|stroke)\s*:\s*([^;]*);")
CSS_KEYWORD_RE = re.compile(r"(?:transparent|none|inherit|currentcolor|initial|unset|revert|revert-layer)", re.I)
# 时限是最后一个实参；多行写法里闭括号前带不带尾逗号都认
TIMEOUT_TAIL_RE = re.compile(r",(30|90|PREVIEW_TIMEOUT_SECONDS|WRITE_TIMEOUT_SECONDS),?\)$")
# 预览的三样：data.preview.preview、data.preview.notes、data.confirmation（写成可选链也认）
NESTED_PREVIEW_RE = re.compile(r"\.preview(?:\?\.|\.)preview")
NESTED_NOTES_RE = re.compile(r"\.preview(?:\?\.|\.)notes")
NOTES_FALLBACK_RE = re.compile(r"Array\.isArray\(|\?\?\s*\[\]|:\s*\[\]")
# 映射不出时 data 给 null：对象字面量里的 `data: null`，或条件表达式交回的 `… : null`
DATA_NULL_RE = re.compile(r"\bdata\s*:\s*null\b|:null(?=[,})?]|$)")
# 回执里的 attempts 是整数才取：Number.isInteger(...) 或 typeof … === 'number'
INTEGER_MARK_RE = re.compile(r"Number\.isInteger\(|typeof\s+[\w$.?]+\s*===?\s*['\"]number['\"]")
CONFIRM_RE = re.compile(r"['\"][A-Za-z0-9_-]{40,}['\"]")
SHA12_RE = re.compile(r"['\"][0-9a-f]{12}['\"]")
COUNT_RE = re.compile(r"\}/(?:2000|\{HUB_BUDGET_MAX_CHARS\})")
TEXTAREA_LABEL_RE = re.compile(r"aria-label=[\"']追加理由[\"']")
NUMBER_TYPE_RE = re.compile(r"\btype\s*=\s*[\"']number[\"']")
STATUS_ROLE_RE = re.compile(r"role\s*=\s*[\"']status[\"']")
# 行内 [追加预算…] 的 aria-label「给 <任务号> 追加预算」：模板串，或 '给 ' + 变量 + ' 追加预算'（单引号、双引号都认）
BUDGET_ARIA_RE = re.compile(
    r"aria-label=\{(?:[`\"']给 \$\{[^}]+\}[`\"']\s*\+\s*[`\"'] 追加预算[`\"']"
    r"|`给 \$\{[^}]+\} 追加预算`"
    r"|[\"']给 [\"']\s*\+\s*[\w$?.]+\s*\+\s*[\"'] 追加预算[\"'])\}")
EXIT4_RE = re.compile(r"status\s*===\s*409\s*&&\s*\w+\.body\.exit_code\s*===\s*4")
EXIT3_RE = re.compile(r"status\s*===\s*409\s*&&\s*\w+\.body\.exit_code\s*===\s*3")
# 守着 [确认追加] / 对话框的条件（状态名随实现）：`{preview !== null && (`、`{preview && (`、`{preview !== null ? …`、
# `{preview === null ? null : …`、`{preview ? (…) : null}`
PREVIEW_GATE_RE = re.compile(r"\{(\w+)\s*(?:!==\s*null\s*)?&&|\{(\w+)\s*!==\s*null\s*\?|\{(\w+)\s*===\s*null\s*\?\s*null\s*:"
                            r"|\{(\w+)\s*\?")
CSS_IMPORT_RE = re.compile(r"import\s*['\"]([^'\"]+\.css)['\"]")
HB_RULE_RE = re.compile(r"\.hb-[A-Za-z_][\w-]*\s*\{")
CALLBACK_RE = re.compile(r"const\s+(\w+)\s*=\s*useCallback\(")
USE_EFFECT_RE = re.compile(r"\buseEffect\s*\(")
SET_NULL_RE = re.compile(r"set[A-Z]\w*\(\s*null\s*\)")
# messages 为空那一格的判空记号：.length、Array.isArray(、[0]、messages ?? 与展开
EMPTY_MARK_RE = re.compile(r"\.length\b|Array\.isArray\s*\(|messages\s*\?\?|\[\s*0\s*\]|\.\.\.")
# 表达式体的箭头函数 `const 名字 = (参数) => 表达式`：用来认出某个位置是不是落在这样一个表达式里
ARROW_EXPR_RE = re.compile(r"(\w+)\s*=\s*(?:\([^()]*\)|[\w$]+)\s*(?::\s*[^=]*?)?=>\s*(?:(?!\n\n)[^;])*$", re.S)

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
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T088 的新文件）"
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


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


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


def _tag_block(code, open_marker, close_tags):
    """从 open_marker 起到它之后第一个 close_tags（给几个就取最近的那个）止的一段（含两头）；找不到给空串。"""
    start = code.find(open_marker)
    if start < 0:
        return ""
    ends = [(code.find(tag, start), tag) for tag in close_tags]
    ends = [(at, tag) for at, tag in ends if at >= 0]
    if not ends:
        return code[start:]
    at, tag = min(ends, key=lambda item: item[0])
    return code[start:at + len(tag)]


def _button_block(code, mark):
    """含可见文字 mark 的那枚 `<Button …>…</Button>` 整段（含两头）；找不到给空串。"""
    at = code.find(mark)
    if at < 0:
        return ""
    start = code.rfind("<Button", 0, at)
    if start < 0:
        return ""
    end = code.find("</Button>", at)
    return code[start:end + len("</Button>")] if end >= 0 else code[start:]


def _gated_state_name(before):
    """[确认追加] 的 <Button 之前那一段里，最后一个 `{X !== null &&` / `{X &&` / `{X === null ? null :` 守着的那个状态名；找不到给 None。"""
    gates = list(PREVIEW_GATE_RE.finditer(before))
    if not gates:
        return None
    return next(group for group in gates[-1].groups() if group is not None)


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


def _it_titles(text):
    return re.findall(r"(?m)^\s*(?:it|test)(?:\.\w+)?\(\s*['\"]([^'\"]*)", text)


def _const_binding(code, sentence):
    """全文里值就是这句的常量 `const 名字 = '…'`（单引号、双引号、反引号都认，带类型标注也认）；返回 (名字, 整条定义的起止)；没有给 None。"""
    m = re.search(r"const\s+(\w+)\s*(?::\s*[^=\n]+?)?\s*=\s*['\"`]" + re.escape(sentence) + r"['\"`]", code)
    return None if m is None else (m.group(1), m.start(), m.end())


def _name_uses(code, name):
    """name 作为整词出现的位置；`const name = …` 定义里那一次不算。"""
    return [m.start() for m in re.finditer(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", code)
            if not re.search(r"\bconst\s*$", code[max(0, m.start() - 40):m.start()])]


def _exported_const_names(sentence):
    """desktop/web/src 下值就是这句的导出常量的名字（两个对话框共用一句时，常量可能提在 hub-logic.ts 这类地方再 import 进来）。"""
    pattern = re.compile(r"export\s+const\s+(\w+)\s*(?::\s*[^=\n]+?)?\s*=\s*['\"`]" + re.escape(sentence) + r"['\"`]")
    names = []
    for path in sorted((REPO_ROOT / SRC_REL).rglob("*")):
        if path.is_file() and path.suffix in (".ts", ".tsx"):
            names += pattern.findall(read_rel(path.relative_to(REPO_ROOT).as_posix()))
    return names


def _imports_name(code, name):
    """code 里有没有一条 `import { … } from '…'` 的大括号里含 name。"""
    return any(re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1))
               for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]", code))


def _call_args(code, name):
    """code 里每一次 `name(…)` 括号里的原文（定义里那一次也在内）。"""
    return [_balanced(code, m.end() - 1, "(", ")") for m in re.finditer(r"(?<![\w$.])" + re.escape(name) + r"\(", code)]


def _called_with_messages(code, at):
    """at 落在哪个小函数的正文里（函数声明或箭头函数的大括号体，一层层往外找；表达式体的箭头函数也认），而文件里有人拿 `….messages`
    调过它——把 messages 为空那一格抽成小函数的写法。找不到给 False；组件自己不算（它是当 JSX 用的，没人拿 messages 调它）。"""
    def taken(name):
        return any(".messages" in args for args in _call_args(code, name))

    before = code[max(0, at - 400):at]
    if ";" not in before:
        arrow = ARROW_EXPR_RE.search(before)
        if arrow and taken(arrow.group(1)):
            return True
    while True:
        body_at = _enclosing_open(code, at)
        if body_at < 0:
            return False
        head = code[max(0, body_at - 300):body_at]
        named = re.search(r"function\s+(\w+)\s*\([^()]*\)\s*(?::\s*[^{;]*?)?\s*$|const\s+(\w+)\s*=[^;]*?=>\s*$", head, re.S)
        if named:
            return taken(named.group(1) or named.group(2))
        at = body_at


def _empty_messages_problem(code, sentence, title):
    """messages 为空时显示的那一句：它得真的用在 messages 为空的那一格——那一格附近提到 messages 且带判空的记号（照 reply.body.messages
    原文显示、判空之后换成这句的那一段）。句子直接写在那里，或写成文件头的常量（const EMPTY_MESSAGE = '…'，HubStopDialog 的 UNKNOWN_MESSAGE
    那种写法）而常量名（连同再套一层的别名）的用处落在那里，或那一格抽成了一个小函数（文件里拿 reply.body.messages 调它）而句子写在函数体里，
    或这句是别处导出的常量、本文件 import 进来用，都认；都不在给一条问题。"""
    spots = [(m.start(), len(sentence)) for m in re.finditer(re.escape(sentence), code)]
    bound = _const_binding(code, sentence)
    if bound is not None:
        name, start, end = bound
        # 定义里那一次不算用处；常量名的用处算
        spots = [spot for spot in spots if not start <= spot[0] < end]
        names = [name]
        for m in re.finditer(r"const\s+(\w+)\s*=\s*([^\n;]*)", code):
            # 再套一层的别名（const EMPTY = [EMPTY_MESSAGE]）
            if m.group(1) not in names and re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(2)):
                names.append(m.group(1))
    elif spots:
        names = []
    else:
        names = [name for name in _exported_const_names(sentence) if _imports_name(code, name)]
        if not names:
            return f"{title}应含逐字片段「{sentence}」"
    for alias in names:
        spots += [(at, len(alias)) for at in _name_uses(code, alias)]
    for at, width in spots:
        window = code[max(0, at - 400):at + width + 150]
        if ("messages" in window and EMPTY_MARK_RE.search(window)) or _called_with_messages(code, at):
            return None
    return f"{title}的「{sentence}」应落在 messages 为空的那一格附近（照 reply.body.messages 原文显示、判空之后换成这句的那一段）"


def _css_problems(css, title):
    """样式表：注释之外不写十六进制颜色与颜色函数；颜色属性取 --tt-* 令牌（transparent、none、inherit 这类关键字不算写死的颜色）；
    除 0 与 1px 外的 px 字面量所在行带出处注释。三项与 t072 S08、t079 S10、t085 S06、t087 S04 同口径。"""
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


def test_s01_logic_pure_functions():
    """S01 / D10（合同第 4 条与兼容性）：hub-logic.ts 只加不改——HUB_BUDGET_MAX_ATTEMPTS 是 20、HUB_BUDGET_MAX_CHARS 是 2000；五个纯函数的签名逐字；
    hubBudgetAttempts 按十进制整数串判并引 HUB_BUDGET_MAX_ATTEMPTS；hubBudgetPair 与 hubWallText 里 null 写「—」、墙钟写「小时」「分」；hubBudgetBusy 里
    「正在办」与「稍后再试」；hubBudgetDoneLine 里「已追加 」「（合同 」「，上限 」「 次，审计 」；回执类型从 ../../api 以 import type 引；t085 与 t087 的
    既有导出一个不少；对 ../../api 只 import type；不碰 DOM 与计时器；连注释都不出现禁用词。逐值的取值由 V03 的 hub-budget-logic.test.ts 背书。"""
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for decl in BUDGET_LOGIC_DECLS:
        if _flat(decl) not in flat:
            problems.append(f"hub-logic.ts 应含声明（合同逐字）：{decl}")
    attempts = _region(code, "export function hubBudgetAttempts(")
    if attempts:
        if not any(mark in attempts for mark in DIGITS_ONLY_MARKS):
            problems.append("hubBudgetAttempts 应只认十进制整数串（/^[0-9]+$/u，\\d 等价）")
        if "HUB_BUDGET_MAX_ATTEMPTS" not in attempts:
            problems.append("hubBudgetAttempts 的上限应取 HUB_BUDGET_MAX_ATTEMPTS（1–20）")
    for head, pieces in (
        ("export function hubBudgetPair(", PAIR_PIECES),
        ("export function hubWallText(", WALL_PIECES),
        ("export function hubBudgetBusy(", BUSY_BUDGET_PIECES),
        ("export function hubBudgetDoneLine(", DONE_LINE_BUDGET_PIECES),
    ):
        region = _region(code, head)
        if region and not all(_flat(piece) in _flat(region) for piece in pieces):
            problems.append(f"{head[:-1]} 里应含逐字片段：" + "、".join(pieces))
    if not _importing(text, "../../api", ("HubBudgetReceipt",)):
        problems.append("hubBudgetDoneLine 的回执类型 HubBudgetReceipt 应从 ../../api 以 import type 引入")
    for name in LOGIC_KEEP:
        if not _exports_any(code, name):
            problems.append(f"hub-logic.ts 的既有导出 {name} 不该被改名或删掉")
    problems += _api_imports_type_only(text, "../../api")
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    for bad in BANNED_SUBSTRINGS + (REREAD_WORD,):
        if bad in text:
            problems.append(f"hub-logic.ts 连注释都不应出现 {bad}")
    fail_if(problems, "纯函数（S01）")


def test_s02_api_layer():
    """S02 / D08（合同第 2 条与兼容性）：api.ts 另起一段——四个类型（字段逐字；HubBudgetPreview 的字段顺序照内核 _hub_budget_preview 的键序）、
    三个函数（签名逐字、不写 async）；previewHubBudget 的 live 分支打 /api/v1/preview，正文顶层只有 action 与 args 两个键、action 是 'hub.budget'、
    args 里只有 task、attempts、reason 三个键、30 秒；映射取 body.data.preview.preview、body.data.preview.notes（缺了或不是数组给 []）与
    body.data.confirmation，映射不出时 data 给 null；桩分支走 mockHubBudgetPreview(args)。sendHubBudget 的 live 分支打
    /api/v1/hub/tasks/<encodeURIComponent(task)>/budget，正文是 {task, attempts, reason, confirmation}、90 秒，桩分支走 mockHubBudgetSend(args, confirmation)。
    parseHubBudgetReceipt 用换行拼起来 JSON.parse 取 contract、attempts（整数）、audit。WriteAction 不加 hub.budget；文件头「14 个读函数」与既有导出不动。
    逐字的请求正文与时限由 V03 的 hub-budget-api.test.ts 背书。"""
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for name, fields in BUDGET_API_TYPES:
        got = _interface_body(code, name)
        if not got:
            problems.append(f"api.ts 应导出 export interface {name}（基线上还没有）")
        elif _flat(got).rstrip(";") != _flat(fields).rstrip(";"):
            problems.append(f"{name} 的字段应逐字是 {fields}")
    for decl in (BUDGET_PREVIEW_FN_WANT, BUDGET_SEND_FN_WANT, PARSE_BUDGET_FN_WANT):
        if _flat(decl) not in flat:
            problems.append(f"api.ts 应含声明（合同逐字）：{decl}")
    preview = _flat(_region(code, "export function previewHubBudget("))
    if not preview:
        problems.append("api.ts 应有 previewHubBudget（基线上还没有）")
    else:
        post = _call_body(preview, "client.post<unknown>")
        if post is None:
            problems.append("previewHubBudget 的 live 分支应用 client.post<unknown>(…) 打 /api/v1/preview")
        elif not post.startswith(_flat(PREVIEW_PATH_FLAT)):
            problems.append("预览的路径应逐字是 '/api/v1/preview'")
        else:
            items, close = _object_items(post, len(_flat(PREVIEW_PATH_FLAT)))
            if [_item_key(item) for item in items] != ["action", "args"]:
                problems.append("预览正文的顶层应只有 action 与 args 两个键（多一个键服务回 400）")
            else:
                if _item_value(items[0]) != _flat("'hub.budget'"):
                    problems.append("预览正文的 action 应逐字是 'hub.budget'")
                args_items = _arg_items(code, _item_value(items[1]))
                wanted = ["task:args.task", "attempts:args.attempts", "reason:args.reason"]
                if args_items is None or [_flat(item) for item in args_items] != wanted:
                    problems.append(f"预览正文的 args 里应只有 {wanted}（写成对象字面量，或经一个小函数整理）")
            tail = TIMEOUT_TAIL_RE.search(post[close:])
            if tail is None or tail.group(1) not in PREVIEW_TIMEOUTS:
                problems.append("预览的时限应是 30 秒")
        if not (NESTED_PREVIEW_RE.search(preview) and NESTED_NOTES_RE.search(preview) and "confirmation:" in preview
                and DATA_NULL_RE.search(preview)):
            problems.append("预览的映射应取 body.data.preview.preview、body.data.preview.notes 与 body.data.confirmation；映射不出时 data 给 null")
        if not NOTES_FALLBACK_RE.search(preview):
            problems.append("notes 缺了或不是数组时应给 []")
        if "mockHubBudgetPreview(args)" not in preview:
            problems.append("previewHubBudget 的桩分支应走 mockHubBudgetPreview(args)")
    send = _flat(_region(code, "export function sendHubBudget("))
    if not send:
        problems.append("api.ts 应有 sendHubBudget（基线上还没有）")
    else:
        post = _call_body(send, "client.post<null>")
        path = _flat(BUDGET_SEND_PATH_WANT)
        if post is None:
            problems.append("sendHubBudget 的 live 分支应用 client.post<null>(…) 打 /api/v1/hub/tasks/<任务号>/budget")
        elif not post.startswith(path + ","):
            problems.append(f"确认的路径应逐字是 {BUDGET_SEND_PATH_WANT}")
        else:
            tail = TIMEOUT_TAIL_RE.search(post)
            if tail is None or tail.group(1) not in SEND_TIMEOUTS:
                problems.append("确认的时限应是 90 秒")
            items = _arg_items(code, post[len(path) + 1:tail.start()] if tail else post[len(path) + 1:])
            keys = [] if items is None else [_item_key(item) for item in items]
            if sorted(keys) != sorted(SEND_BODY_KEYS):
                problems.append(f"确认的正文应逐字是 {{task, attempts, reason, confirmation}}（四个键，不多不少），实际 {keys}")
            else:
                by_key = {_item_key(item): _item_value(item) for item in items}
                for key in ("task", "attempts", "reason"):
                    if by_key.get(key) != "args." + key:
                        problems.append(f"确认的正文里 {key} 应取 args.{key}")
                if by_key.get("confirmation") not in ("confirmation", "confirmation:confirmation"):
                    problems.append("确认的正文里 confirmation 应是入参 confirmation")
        if "mockHubBudgetSend(args,confirmation)" not in send:
            problems.append("sendHubBudget 的桩分支应走 mockHubBudgetSend(args, confirmation)")
    parse = _region(code, "export function parseHubBudgetReceipt(")
    if not parse:
        problems.append("api.ts 应有 parseHubBudgetReceipt（基线上还没有）")
    else:
        for piece in ("JSON.parse(", "output.join('\\n')", "contract", "attempts", "audit"):
            if _flat(piece) not in _flat(parse):
                problems.append(f"parseHubBudgetReceipt 应含「{piece}」")
        if not INTEGER_MARK_RE.search(parse):
            problems.append("parseHubBudgetReceipt 的 attempts 应是整数才取（Number.isInteger 或 typeof … === 'number'），否则 null")
    union = _tag_block(code, "export type WriteAction", (";",))
    if "hub.budget" in union:
        problems.append("WriteAction 不加 hub.budget（本片另起两个函数，不走既有的 preview()）")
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
    """S03 / D09（合同第 3 条）：mock/hub-budget.ts 导出 mockHubBudgetPreview 与 mockHubBudgetSend（签名逐字）；预览给固定的一份数据
    （task_id 取入参、version [3, 4]、attempts_used 3、上限 [5, args.attempts]、墙钟 [21600, 32400]、chars 是去首尾空白后的码点数、sha256_12 是
    12 位小写十六进制），确认号是一个 base64url 形状的固定串，writeScenario() 是 'exit3' 时 notes 给「执行端正在办」那一句；确认时 writeScenario() 是
    'stale' 那一段回 409 与内核那一句原文、是 'exit3' 那一段回 409 与「执行端正在办」那一句原文，两个 409 的信封都是 ok 假、data null、output 空、
    elapsed_ms 12；其余回 200、output 是回执 JSON（contract、attempts、audit）用 JSON.stringify 生成后按行拆开；不用计时器；对 ../api 只 import type；
    从 ./writes 引 writeScenario；文件里不写 JSON 字面量。三种情景逐值的回放由 V03 与战后白盒测试背书。"""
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
    preview = _flat(_region(code, "export function mockHubBudgetPreview("))
    if not preview:
        problems.append("夹具应有 mockHubBudgetPreview")
    else:
        for piece in MOCK_PREVIEW_PIECES:
            if _flat(piece) not in preview:
                problems.append(f"夹具的预览数据应含「{piece}」")
        if "[...args.reason.trim()].length" not in preview and "hubReplyChars(" not in preview:
            problems.append("夹具的 chars 应是去首尾空白后的码点数")
        if not SHA12_RE.search(preview):
            problems.append("夹具的 sha256_12 应是一个 12 位小写十六进制的固定串")
        if "writeScenario()" not in preview or _flat("'exit3'") not in preview:
            problems.append("夹具的 notes 应看 writeScenario() 是不是 'exit3'")
        if _flat(MOCK_BUSY_NOTE) not in preview or "notes:[]" not in preview:
            problems.append("夹具在 exit3 时应给「执行端正在办…稍后再试）」那条 note，其余给 []")
    if not CONFIRM_RE.search(code):
        problems.append("夹具应有一个 base64url 字符的固定确认号（照 mock/hub-task-ops.ts 那一个的形状与长度）")
    send = _flat(_region(code, "export function mockHubBudgetSend("))
    if not send:
        problems.append("夹具应有 mockHubBudgetSend")
    else:
        if "writeScenario()" not in send:
            problems.append("确认应看 writeScenario()")
        labels = {"stale": (send.find(_flat("'stale'")), MOCK_STALE_MSG), "exit3": (send.find(_flat("'exit3'")), MOCK_EXIT3_MSG)}
        if any(at < 0 for at, _ in labels.values()):
            problems.append("确认应分 'stale' 和 'exit3' 两种情景")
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
        receipt = _flat("JSON.stringify({contract: '" + MOCK_CONTRACT + "', attempts: args.attempts, audit: '" + MOCK_AUDIT
                        + "', notes: []}, null, 2).split('\\n')")
        for piece in MOCK_SUCCESS_PIECES + (receipt,):
            if piece not in send:
                problems.append(f"成功那一支应含「{piece}」")
    for bad in ("setTimeout", "setInterval", "export async function"):
        if bad in code:
            problems.append(f"夹具不用计时器、不写 async，不应出现 {bad}")
    if '{"' in text:
        problems.append("夹具里不应出现 JSON 形状的正文（output 用 JSON.stringify 生成）")
    for bad in BANNED_SUBSTRINGS + (REREAD_WORD,):
        if bad in text:
            problems.append(f"夹具连注释都不应出现 {bad}")
    fail_if(problems, "夹具（S03）")


def test_s04_budget_dialog():
    """S04 / D02–D07（合同第 5、7 条）：HubBudgetDialog 的签名逐字；用组件库的 Dialog（open 恒为 true、dismissible 随请求在途变、按钮放 footer），
    标题「追加预算：<task>」；数字框用组件库的 TextField（label「新的 attempt 上限」、inputMode "numeric"、不设 type="number"）；原生 textarea 的
    aria-label「追加理由」；计数 N/2000 复用 hubReplyChars、不另抄一份码点计数；预览区用 dl、五行标签逐字；notes 逐条列出；两枚 Button（预览、确认追加）与
    disabled；[确认追加] 由 `preview !== null` 这类条件守着；改数字框或理由都清掉预览；四条错误文案与 409 且 exit_code 4 / 3 的分支、正在办那一句用
    hubBudgetBusy(reply.body.messages) 判；messages 为空时显示固定句；不查操作表；不用内联 style、dangerouslySetInnerHTML、role="status"、matchMedia 等；
    hub-budget-dialog.css 只用设计令牌（hb- 前缀的类），由对话框自己 import。焦点、计数与各分支的表现由 V03 的 hub-budget-dialog.test.tsx 背书。"""
    need_file(DIALOG_REL)
    need_file(DIALOG_CSS_REL)
    text = read_rel(DIALOG_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(BUDGET_DIALOG_DECL_WANT) not in _decl_shape(code):
        problems.append(f"HubBudgetDialog 的签名应逐字是 {BUDGET_DIALOG_DECL_WANT}")
    for piece in BUDGET_DIALOG_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"对话框应含逐字片段「{piece}」")
    for label in BUDGET_PREVIEW_LABELS:
        if label not in code:
            problems.append(f"预览区应有标签「{label}」")
    for call in BUDGET_DIALOG_CALLS:
        if _flat(call) not in flat:
            problems.append(f"对话框应含「{call}」")
    for tag in ("<dl", "<dt", "<dd", "</dl>"):
        if tag not in code:
            problems.append(f"预览区应用 dl（应含 {tag}）")
    if not re.search(r"\.notes\b", code):
        problems.append("预览成功后应把 notes 逐条照原文列出（读 preview.notes）")
    if not COUNT_RE.search(code):
        problems.append("计数应逐字 `N/2000`（N 是 hubReplyChars(reason)；2000 写成字面量或 HUB_BUDGET_MAX_CHARS 都认）")
    if "[..." in code and ".trim()]" in code:
        problems.append("理由计数应复用 hubReplyChars，不另抄一份码点计数")
    if _flat(">预览</Button>") not in flat:
        problems.append("[预览] 的文案应逐字「预览」")
    if _flat(">确认追加</Button>") not in flat:
        problems.append("对话框应有文案逐字「确认追加」的按钮")
    if code.count("<Button") < 2:
        problems.append("[预览] 与 [确认追加] 都应用组件库的 Button")
    if "409" not in code or not EXIT4_RE.search(code):
        problems.append("确认失败应按 status 409 且 body.exit_code === 4 分出「请重新预览」那一支")
    if not EXIT3_RE.search(code):
        problems.append("确认失败应按 status 409 且 body.exit_code === 3 分出「正在办」那一支")
    for title, sentence in (("追加预算对话框", NO_REASON_MESSAGE),):
        problem = _empty_messages_problem(code, sentence, title)
        if problem:
            problems.append(problem)
    # [确认追加] 由预览状态守着；改数字框或理由都把那个状态设回 null
    confirm_at = code.find("确认追加")
    state = None
    if confirm_at >= 0:
        button_at = code.rfind("<Button", 0, confirm_at)
        prev_close = code.rfind("</Button>", 0, button_at)
        before = code[prev_close + len("</Button>"):button_at] if button_at >= 0 and prev_close >= 0 else ""
        state = _gated_state_name(before)
        if state is None:
            problems.append("[确认追加] 应只在预览成功之后出现（写成 `{preview !== null && (<Button …>确认追加</Button>)}` 这类）")
        else:
            setter = "set" + state[0].upper() + state[1:] + "(null)"
            field = _tag_block(code, "<TextField", ("/>", "</TextField>"))
            area = _tag_block(code, "<textarea", ("/>", "</textarea>"))
            for name, block in (("数字框", field), ("理由", area)):
                if not block:
                    problems.append(f"对话框应有{name}那一栏（TextField / 原生 textarea）")
                elif setter not in _squash(block):
                    problems.append(f"改{name}应清掉守着 [确认追加] 的那个预览状态（{setter}）")
    field = _tag_block(code, "<TextField", ("/>", "</TextField>"))
    if not field:
        problems.append("数字框应用组件库的 TextField")
    else:
        field_flat = _flat(field)
        if _flat('label="新的 attempt 上限"') not in field_flat:
            problems.append("数字框的 label 应逐字「新的 attempt 上限」")
        if _flat('inputMode="numeric"') not in field_flat:
            problems.append("数字框的 inputMode 应逐字 \"numeric\"")
        if NUMBER_TYPE_RE.search(field):
            problems.append("数字框不设 type=\"number\"（原样字符串交给 hubBudgetAttempts）")
        if "onChange" not in field:
            problems.append("数字框应有 onChange")
    area = _tag_block(code, "<textarea", ("/>", "</textarea>"))
    if "<textarea" not in area:
        problems.append("理由应是原生 textarea")
    else:
        if not TEXTAREA_LABEL_RE.search(area):
            problems.append("textarea 的 aria-label 应逐字「追加理由」")
        if "onChange" not in area:
            problems.append("textarea 应有 onChange")
    for name, label in (("预览", ">预览</Button>"), ("确认追加", ">确认追加</Button>")):
        block = _button_block(code, _flat(label))
        if block and "disabled=" not in _jsx_attrs(block, "Button"):
            problems.append(f"[{name}] 应用 disabled（不合法、没预览或请求在途时禁用）")
    attrs = _jsx_attrs(code, "Dialog")
    if not attrs:
        problems.append("对话框应用组件库的 Dialog")
    else:
        attrs_flat = _flat(attrs)
        if not ("<Dialogopen" in attrs_flat or "open={true}" in attrs_flat or "open=true" in attrs_flat):
            problems.append("Dialog 的 open 应恒为 true（由父组件控制挂载）")
        if "dismissible=" not in attrs_flat:
            problems.append("Dialog 应传 dismissible（请求在途时为 false）")
        if "追加预算：" not in attrs or "task" not in attrs:
            problems.append("Dialog 的 title 应逐字「追加预算：<task>」")
        if "footer=" not in attrs_flat:
            problems.append("两枚按钮应放在 Dialog 的 footer 里")
    for name in ("Dialog", "Button", "TextField"):
        if not _imports_component(text, name):
            problems.append(f"对话框应从 ../components 引组件库的 {name}")
    if CSS_IMPORT_RE.findall(code) != ["./hub-budget-dialog.css"]:
        problems.append("hub-budget-dialog.css 应由 HubBudgetDialog.tsx 自己 import，且不另引别的样式表")
    for bad in DIALOG_BANNED:
        if bad in text:
            problems.append(f"对话框文件里不应出现 {bad}（注释与字符串也算）")
    for pattern in (STATUS_ROLE_RE,):
        if pattern.search(text):
            problems.append(f"对话框文件里不应出现 {pattern.pattern}")
    for word in NETWORK_WORDS:
        if re.search(r"\b" + re.escape(word) + r"\b", text):
            problems.append(f"对话框文件里不应出现整词 {word}（注释与字符串也算）")
    css = read_rel(DIALOG_CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    if not HB_RULE_RE.search(body):
        problems.append("hub-budget-dialog.css 应有 hb- 前缀的类选择器的规则（与 hr-dialog、hs-dialog 区分开）")
    problems += _css_problems(css, "hub-budget-dialog.css")
    fail_if(problems, "对话框（S04）")


def test_s05_view_wiring():
    """S05 / D01、D07、D11（合同第 6 条）：视图的声明不动；预算对话框由一个 useState<string | null> 守着挂在视图里（<HubBudgetDialog task=… onClose=…
    onDone=… />，从 ../../writes/HubBudgetDialog 引）；任务格的 span.hub-task-ops 仍跟在任务号按钮之后、由 hubTaskActionsAllowed 守着，里面在 [停止…] 之后
    加第二枚 ghost、sm 的 Button：可见文字逐字「追加预算…」、aria-label「给 <任务号> 追加预算」、带 onClick 与 onKeyDown（Enter 停止冒泡）、不以「查看 」
    开头；成功那一行 <p className="hub-task-done"> 用 hubBudgetDoneLine，两行都在「站主收件箱」按钮之后；onDone 里先关框、再记成功那一行、再记待聚焦的
    任务号、最后 reload()，且不在那个回调体里直接 focus()（Dialog 卸载时浮层会把焦点抢回去）；焦点机制沿用 T087（依赖 data 的 useEffect，按
    tbody tr[data-task="…"] button.hub-task-button 找那一行的任务号按钮）；回调用 useCallback 稳住；视图仍只 import ./hub-styles.css、对 ../../api 只
    import type。哪些行有按钮、reload 的次数与焦点最终落在哪里由 V01 背书。"""
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(VIEW_DECL_WANT) not in _decl_shape(code):
        problems.append(f"视图的声明应逐字是 {VIEW_DECL_WANT}")
    for piece in ("hubBudgetDoneLine(", "hubTaskActionsAllowed(", "useState<string | null>"):
        if _flat(piece) not in flat:
            problems.append(f"视图应含逐字片段「{piece}」")
    if not re.search(r"\breload\s*\(\s*\)", code):
        problems.append("成功之后应调 reload()（页面传进来的重读）")
    dialog_at = code.find("<HubBudgetDialog")
    if dialog_at >= 0:
        attrs = _jsx_attrs(code, "HubBudgetDialog")
        for piece in ("task={", "onClose=", "onDone="):
            if piece not in attrs:
                problems.append(f"<HubBudgetDialog …> 应传 {piece[:-1]}")
        prev_end = code.rfind(")}", 0, dialog_at)
        before = code[prev_end + 2:dialog_at] if prev_end >= 0 else code[max(0, dialog_at - 200):dialog_at]
        if _gated_state_name(before) is None:
            problems.append("<HubBudgetDialog> 应由预算状态守着（写成 `{budgetTask !== null && (<HubBudgetDialog … />)}` 这类）")
    else:
        problems.append("对话框应挂在视图里：<HubBudgetDialog task={…} onClose={…} onDone={…} />")
    span = _tag_block(code, OPS_SPAN_WANT, ("</span>",))
    if not span:
        problems.append('任务格应在任务号按钮之后放一个 <span className="hub-task-ops">')
    else:
        span_flat = _flat(span)
        span_at = code.find(OPS_SPAN_WANT)
        if "hubTaskActionsAllowed(" not in code[max(0, span_at - 120):span_at]:
            problems.append(".hub-task-ops 整个槽仍应由 hubTaskActionsAllowed(task) 守着（stopped、done 与不合形状任务号的行没有入口）")
        if span.count("<Button") < 2:
            problems.append(".hub-task-ops 里应有第二枚 Button（[追加预算…]）")
        for piece in BUDGET_BUTTON_PIECES:
            if _flat(piece) not in span_flat:
                problems.append(f".hub-task-ops 里的 [追加预算…] 应含「{piece}」")
        if not BUDGET_ARIA_RE.search(span):
            problems.append("[追加预算…] 的 aria-label 应逐字「给 <任务号> 追加预算」（模板串或 '给 ' + 任务号 + ' 追加预算'）")
        if "查看 " in span:
            problems.append("[追加预算…] 的 aria-label 不以「查看 」开头（既有用例数的是这些按钮的个数）")
        stop_at, budget_at = span.find("停止…"), span.find("追加预算…")
        if not (0 <= stop_at < budget_at):
            problems.append("[追加预算…] 应在 [停止…] 之后（源码先后与渲染先后一致）")
        block = _button_block(span, "追加预算…")
        if "stopPropagation" not in block:
            problems.append("[追加预算…] 的 onKeyDown 应对 Enter 停止冒泡（照既有按钮的写法；行的 keydown 会把 Enter preventDefault 掉）")
        # 次序按整份视图源码的先后判断：任务号按钮在前、槽在后（行内第一枚 button 仍是任务号按钮由 V01 的 page 用例证明）
        task_btn_end = -1
        for m in re.finditer(r"<Button\b", code):
            if TASK_BUTTON_CLASS in _jsx_attrs(code[m.start():], "Button"):
                task_btn_end = code.find("</Button>", m.start())
                break
        if task_btn_end < 0:
            problems.append(f"任务号按钮既有的 class 名 {TASK_BUTTON_CLASS} 不该改（合同第 6 条：焦点按它找那一行的任务号按钮）")
        elif not (task_btn_end < span_at):
            problems.append(".hub-task-ops 应跟在任务号按钮之后（按整份视图源码的先后次序）")
    # 两套成功那一行各自渲染，都放在「站主收件箱」按钮之后（t079 S08 要求那枚按钮紧跟未读段）
    inbox = re.search(r"<Button\b[^>]*data-hub-inbox-button", code, re.S)
    inbox_at = inbox.start() if inbox else -1
    done_lines = [m.start() for m in re.finditer(re.escape(DONE_LINE_WANT), code)]
    if len(done_lines) < 2:
        problems.append("停止与追加预算两套成功那一行应各自渲染 <p className=\"hub-task-done\">（基线只有停止那一行）")
    if not done_lines or not all(inbox_at < at for at in done_lines):
        problems.append('成功那一行 <p className="hub-task-done"> 应放在「站主收件箱」按钮之后')
    # onDone（合同第 6 条，顺序固定）：关框 → 记成功那一行 → 记待聚焦的任务号 → reload()
    line_at = code.find("hubBudgetDoneLine(")
    if line_at >= 0:
        body_at = _enclosing_open(code, line_at)
        body = code[body_at + 1:] if body_at >= 0 else ""
        closes = [m.start() for m in SET_NULL_RE.finditer(body) if m.start() < body.find("hubBudgetDoneLine(")]
        reload_at = body.find("reload()")
        if body_at < 0 or not closes:
            problems.append("onDone 里应先关掉对话框（把预算状态设回 null），再记成功那一行")
        elif reload_at < 0 or reload_at < body.find("hubBudgetDoneLine("):
            problems.append("onDone 里记下成功那一行之后应调 reload()")
        elif not re.search(r"set[A-Z]\w*\(|Ref\b", body[body.find("hubBudgetDoneLine("):reload_at]):
            problems.append("onDone 里应在记下成功那一行之后、reload() 之前记下待聚焦的任务号（状态或 ref）")
    if not _importing(text, "../../writes/HubBudgetDialog", ("HubBudgetDialog",)):
        problems.append("视图应从 ../../writes/HubBudgetDialog 引 HubBudgetDialog")
    if not _importing(text, "./hub-logic", ("hubTaskActionsAllowed", "hubBudgetDoneLine")):
        problems.append("视图应从 ./hub-logic 引 hubTaskActionsAllowed 与 hubBudgetDoneLine")
    # 打开、关掉对话框的回调用 useCallback 稳住（toRows 的 useMemo 依赖它们，不然 rows 每次渲染换新数组、Table 会把表内焦点挪到行）
    bodies = {}
    for m in CALLBACK_RE.finditer(code):
        brace = code.find("{", m.end())
        if brace >= 0:
            bodies[m.group(1)] = _balanced(code, brace)
    if len(bodies) < VIEW_USE_CALLBACK_MIN:
        problems.append(f"打开、关掉追加预算对话框的回调应用 useCallback 稳住（基线 {VIEW_USE_CALLBACK_MIN - 1} 个，本片至少再加一个）")
    # 焦点（合同第 6 条）：不在调 reload() 的回调体里直接 focus()；放在依赖 data 的 useEffect 里，按 button.hub-task-button 找那一行的任务号按钮
    for m in re.finditer(r"\breload\s*\(\s*\)", code):
        body_at = _enclosing_open(code, m.start())
        if body_at >= 0 and re.search(r"\.focus\s*\(\s*\)", _balanced(code, body_at)):
            problems.append("不能在调 reload() 的回调体里直接 focus()（Dialog 卸载时会被浮层的焦点归还抢回去）；焦点放到依赖 data 的 useEffect 里")
            break
    focus_effects = [(body, deps) for body, deps in _hook_effects(code) if TASK_FOCUS_MARK in body]
    if not focus_effects:
        problems.append("焦点机制应沿用 T087：一个 useEffect 按 tbody tr[data-task=\"<任务号>\"] button.hub-task-button 找那一行的任务号按钮并聚焦")
    for body, deps in focus_effects:
        if TASK_BUTTON_CLASS not in body or not re.search(r"\.focus\s*\(\s*\)", body):
            problems.append(f"那个 useEffect 应找 tbody tr[data-task=\"<任务号>\"] button.{TASK_BUTTON_CLASS} 并 focus()")
        if not re.search(r"(?<![\w$])data(?![\w$])", deps):
            problems.append("那个 useEffect 的依赖里应有 data（重读会让 data 换新对象：新 data 到位后再给一次焦点）")
    problems += _api_imports_type_only(text, "../../api")
    for pattern in (re.compile(r"style\{\{"), re.compile(r"dangerouslySetInnerHTML"), STATUS_ROLE_RE):
        if pattern.search(code):
            problems.append(f"视图不应出现 {pattern.pattern}")
    if CSS_IMPORT_RE.findall(code) != ["./hub-styles.css"]:
        problems.append("视图仍只 import ./hub-styles.css，不应另引别的样式表")
    for bad in BANNED_SUBSTRINGS + (REREAD_WORD,):
        if bad in text:
            problems.append(f"视图连注释都不应出现 {bad}")
    css = read_rel(CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    for name in ("hub-task-ops", "hub-task-done"):
        if not re.search(r"\." + re.escape(name) + r"(?![\w-])", body):
            problems.append(f"hub-styles.css 应有 .{name} 的规则")
    problems += _css_problems(css, "hub-styles.css")
    fail_if(problems, "视图接线（S05）")


def test_s06_stop_dialog_same_cell():
    """S06 / D06（合同第 8 条，站主裁定）：停止对话框只补「messages 为空」那一格——预览失败且 reply.body.messages 为空时显示逐字
    「预览没有成功，内核没有给出原因，请重读七端与信箱核对」，与追加预算对话框同一句；既有签名、标题「停止：」与三条既有文案、409 且 exit_code 4 / 3 的
    分支都不动。hub-stop-dialog.test.tsx 只加不删：基线 11 条的标题都在、总数加了、含那一句，没有 skip / only / todo。"""
    text = read_rel(STOP_DIALOG_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _decl_shape(STOP_DIALOG_DECL_WANT) not in _decl_shape(code):
        problems.append(f"HubStopDialog 的既有签名不该改：{STOP_DIALOG_DECL_WANT}")
    for piece in STOP_DIALOG_TEXTS:
        if _flat(piece) not in flat:
            problems.append(f"停止对话框的既有文案不该改，应含逐字片段「{piece}」")
    if not EXIT4_RE.search(code) or not EXIT3_RE.search(code):
        problems.append("停止对话框 409 且 exit_code 4 / 3 的既有分支不该改")
    problem = _empty_messages_problem(code, NO_REASON_MESSAGE, "停止对话框")
    if problem:
        problems.append(problem)
    need_file(STOP_TEST_REL)
    that = read_rel(STOP_TEST_REL)
    if SKIP_MARK.search(that):
        problems.append(f"{STOP_TEST_REL} 不许 skip / only / todo")
    for title in STOP_TEST_KEEP:
        if ("'" + title + "'") not in that:
            problems.append(f"{STOP_TEST_REL} 的既有用例「{title}」不该被删或改名")
    if len(_it_titles(that)) < STOP_TEST_IT_BASE + 1:
        problems.append(f"{STOP_TEST_REL} 应加「messages 为空」那一条用例（基线 {STOP_TEST_IT_BASE} 条，只加不删）")
    if NO_REASON_MESSAGE not in that:
        problems.append(f"{STOP_TEST_REL} 应含逐字「{NO_REASON_MESSAGE}」")
    fail_if(problems, "停止对话框的同一格（S06）")


def test_s07_test_files():
    """S07 / D02–D07、D13（合同第 9 条）：三份新用例文件在位（api 用例注入假客户端、点到 previewHubBudget / sendHubBudget / parseHubBudgetReceipt 与两条路由；
    逻辑用例点到五个纯函数、两个常量与合同逐值钉住的那些取值；对话框用例点到标题、数字框、理由、五行标签、确认追加与四条文案），都没有 skip / only / todo，
    各不少于 3 条；page-hub-status.test.tsx 只加不删：基线 23 条的标题都在、总数加了，并含「追加预算…」「给 T072 追加预算」「追加预算：T072」
    「已追加 T072 的预算」与 button.hub-task-button。"""
    problems = []
    for rel, marks in NEW_TEST_MARKS:
        need_file(rel)
        that = read_rel(rel)
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
        if len(_it_titles(that)) < 3:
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
    if len(_it_titles(page_test)) < PAGE_TEST_IT_BASE + 1:
        problems.append(f"{PAGE_TEST_REL} 应加「追加预算」的用例（基线 {PAGE_TEST_IT_BASE} 条，只加不删）")
    for mark in PAGE_TEST_NEW_MARKS:
        if mark not in page_test:
            problems.append(f"{PAGE_TEST_REL} 应含「{mark}」")
    fail_if(problems, "用例文件（S07）")


def test_s08_network_words():
    """S08 / D12（合同第 9.1 条与兼容性一节）：desktop/web/src 下（src/live 除外）的 .ts / .tsx / .css / .json 任何文字都不出现整词 fetch、
    XMLHttpRequest、EventSource、WebSocket（注释与字符串也算；照 t085 S08、t087 S08 的写法）；hub-logic.ts 与本片三份新文件按子串扫，连 refetch、fetchX、
    innerHTML、eval( 都不行；视图与这几份文件里「重新读取」一律写「重读」。"""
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
        for bad in BANNED_SUBSTRINGS + (REREAD_WORD,):
            if bad in that:
                problems.append(f"{rel} 连注释都不应出现 {bad}")
    fail_if(problems, "联网词（S08）")


def test_s09_compatibility_and_t087_retirement():
    """S09 / D11、D12（合同 Non-goals 与第 10 条）：夹具只加 .ts（src/mock/hub-budget.ts 在位）；src/mock 的 JSON 仍恰好 14 份、src/pages 顶层仍恰好
    10 个 *Page.tsx（不加页面文件、不加 JSON 夹具）；desktop/web/package.json 的依赖仍含基线那 11 样（不删依赖）。T087 门禁里那条过渡断言
    test_transitional_row_has_only_the_stop_button 按合同第 10 条退役：整个函数删掉、文件头那一行换成注明（写出用例名、T088 与退役的理由），其余九条用例
    （S01–S09）一条不动。旧门禁钉住的其它逐字片段由 R01 里那些门禁自己查，范围由调度器的范围检查管。"""
    need_file(MOCK_REL)
    jsons = sorted(p.name for p in (REPO_ROOT / MOCK_DIR_REL).glob("*.json"))
    assert len(jsons) == MOCK_JSON_COUNT, f"src/mock 应仍恰 {MOCK_JSON_COUNT} 份 JSON，现在 {len(jsons)} 份：{jsons}"
    pages = sorted(p.name for p in (REPO_ROOT / f"{SRC_REL}/pages").glob("*Page.tsx"))
    assert len(pages) == PAGE_COUNT, f"src/pages 顶层应仍恰 {PAGE_COUNT} 个 *Page.tsx，现在 {len(pages)} 个：{pages}"
    pkg = json.loads(read_rel(PKG_REL))
    declared = set(pkg.get("dependencies", {})) | set(pkg.get("devDependencies", {}))
    missing = [name for name in PKG_DEPS if name not in declared]
    assert not missing, f"desktop/web/package.json 的既有依赖不该被删：{missing}"
    source = read_rel(GATE_T087_REL)
    problems = []
    if ("def " + T087_RETIRED_TEST + "(") in source:
        problems.append(f"{GATE_T087_REL} 的过渡断言 {T087_RETIRED_TEST} 应按合同第 10 条整个函数删掉（T088 在 .hub-task-ops 里加了第二枚 [追加预算…]）")
    if T087_OLD_HEADER_LINE in source:
        problems.append(f"{GATE_T087_REL} 文件头那一行「{T087_OLD_HEADER_LINE}」应换成注明这条过渡断言已由 T088 的合同退役")
    doc = ast.get_docstring(ast.parse(source)) or ""
    if T087_RETIRED_TEST not in doc or "T088" not in doc or "退役" not in doc:
        problems.append(f"{GATE_T087_REL} 的文件头应注明：{T087_RETIRED_TEST} 已由 T088 的合同退役（写出用例名与理由）")
    for name in T087_GATE_KEEP:
        if ("def " + name + "(") not in source:
            problems.append(f"{GATE_T087_REL} 的其余断言 {name} 一条不动（不该被删或改名）")
    fail_if(problems, "T087 过渡断言的退役（S09）")
