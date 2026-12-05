# -*- coding: utf-8 -*-
"""T100 战前门禁：attempt 的集成预演——服务把 ``integrate <task>/<attempt> --dry-run --json`` 接成长作业
（kind ``integrate-preview``），attempt 详情页给待集成组一个「集成预演…」按钮，结果按 integration-preview.v1 投影
（合同 t100-desktop-integrate-preview.v2，基线 b10c34d6dd）。v2 相对 v1：Scope 补上 desktop/web/src/mock/jobs.ts（只改 kindFailedEnvelope 的参数类型一行）与
tests/test_gate_t094_baseline.py（推一代 1 处）；结果块写死在 Dialog 内（确认后 Dialog 不关）；投影逐键点到、能被 JSON.stringify。

基线上 ``ts/packages/ui/src/integrateroutes.ts``、``desktop/web/src/writes/IntegratePreviewAction.tsx``、
``desktop/web/src/jobs/integrateStore.ts``、``desktop/web/src/mock/integrate-preview.ts`` 都不存在，``jobs.ts`` 的 kind 联合
还没有 ``"integrate-preview"``，所以失败落在「文件不存在 / 记号不在」这类断言上，不是收集失败：模块级只导入标准库，
仓库文件的读取与探针的运行都发生在用例函数里。

结构：

- 静态断言（``test_s*``，不用流水线）：服务路由与常量（S01）；jobs.ts 的 kind 与 findActiveAttempt、投影与白名单（S02）；
  server.ts 的接线、待接名单与 pending-reads 的 EXAMPLES、旧门禁 t099 的 7 处与 t094 的 1 处推代（S03）；前端数据层、作业库与作业卡（S04）；
  详情页的接线、按钮、确认框、结果块与样式（S05）；执行端的两份测试与内核解析器（S06）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：服务探针落在 ``ts/packages/ui/test/`` 下跑，
  前端探针落在 ``desktop/web/gate-probe/`` 下跑。候选里没有本片的标记时不调 npm、不起 vitest。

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
TS = REPO_ROOT / "ts"
WEB = REPO_ROOT / "desktop" / "web"

SERVICE_REL = "ts/packages/ui/src/integrateroutes.ts"
JOBS_REL = "ts/packages/ui/src/jobs.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
SERVER_REL = "ts/packages/ui/src/server.ts"
READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
PENDING_TEST_REL = "ts/packages/ui/test/pending-reads.test.ts"
T099_GATE_REL = "tests/test_gate_t099_baseline.py"
T094_GATE_REL = "tests/test_gate_t094_baseline.py"
MOCK_JOBS_REL = "desktop/web/src/mock/jobs.ts"
SCHEMA_REL = "ts/packages/contracts/schemas/integration-preview-v1.schema.json"

API_REL = "desktop/web/src/api.ts"
STORE_REL = "desktop/web/src/jobs/integrateStore.ts"
CARD_REL = "desktop/web/src/jobs/JobCard.tsx"
VIEW_REL = "desktop/web/src/pages/tasks/AttemptDetailView.tsx"
ACTION_REL = "desktop/web/src/writes/IntegratePreviewAction.tsx"
CSS_REL = "desktop/web/src/writes/integrate-preview.css"
MOCK_REL = "desktop/web/src/mock/integrate-preview.ts"

ROUTES_TEST_REL = "ts/packages/ui/test/integrate-routes.test.ts"
ACTION_TEST_REL = "desktop/web/tests/integrate-preview.test.tsx"

# 合同钉死的路由与 argv 登记表
ROUTE = "api.attempts.integrate-preview"
PATH_HEAD = "/api/v1/attempts/"
PATH_TAIL = "/integrate-preview"
PATTERN_WANT = r"/^\/api\/v1\/attempts\/([^/]+)\/([^/]+)\/integrate-preview$/u"
INTEGRATE_ARGV = ["integrate", "demo-task/attempt-001", "--dry-run", "--json"]
KIND = "integrate-preview"
JOB_SECONDS = 10800

# 合同钉死的提示原文
BAD_BODY = "请求体必须是 JSON 对象"
BAD_KEY = "请求体含有未知键"
BAD_TASK = "任务 ID 不合法"
BAD_ATTEMPT = "attempt 编号不合法"
CONFLICT = "这个 attempt 已经有一个集成预演在跑"
BUSY = "服务繁忙，请稍后重试"
FULL = "作业表已满，请稍后重试"
INVALID_JSON = "ERROR: 内核输出不是合法的 JSON"

# 合同钉死的界面文案（「…」是 U+2026）
ENTRY = "集成预演…"
ENTRY_LABEL = "集成预演"
DIALOG_TITLE = "集成预演"
CONFIRM_LINES = ("只预演，不建分支、不落地。", "可能要排队跑检查，可能要二十分钟以上。")
CARD_TITLE = "集成预演 t072/attempt-001"
CARD_FAILED = "集成预演失败"
CARD_PROGRESS = "集成预演进行中"
CARD_TIMEOUT = f"超时（超过 {JOB_SECONDS} 秒），已停止"
CAN_LAND = "能落地"
CANNOT_LAND = "不能落地"
LANDINGS = (("ff", "快进"), ("merge", "合并"), ("cherry-pick", "挑"))
RESULT_LABELS = ("方式", "没过的原因", "冲突文件")
TABLE_LABEL = "预演检查"
TABLE_HEADS = ("编号", "必需", "结论", "用时", "沿用")
HUB_LINES = (
    "ERROR: 这个 attempt 由 hub 管，落地由 hub 做（主任务 T096）",
    "ERROR: hub 的落地锁 .agent/hub.land 有人拿着（pid 123，2026-12-04T10:00:00Z 起）：主任务结项落地与站主的 exclusive 都拿这把锁，等它放开再预演",
)

JOB_KIND_WANT = 'export type JobKind = "doctor" | "doctor-record" | "runtime-scan" | "runtime-probe" | "models" | "search";'
#: desktop/web/src/api.ts 的 JobKind 六项（合同：一字不动，不许加 'integrate-preview'；t094 钉着它以 'doctor-record' | 'smoke'; 结尾）
WEB_JOB_KINDS = ("runtime-scan", "runtime-probe", "models", "doctor", "doctor-record", "smoke")
EXAMPLES_BLOCK_HEAD = "EXAMPLES: Readonly<Record<string, readonly string[]>> = {"
PENDING_WANT_RE = r"PENDING_READ_COMMAND_PATHS:readonlystring\[\]=\[\]"
PENDING_DOC_RE = r"/\*\*.*?\*/\s*export const PENDING_READ_COMMAND_PATHS"

#: 旧门禁 t099 的 7 处推代（合同 gate_compat，逐字；比对时去空白）。合同把「…」写在断言消息里，那一条只比前缀。
T099_COMPAT = (
    (r'PENDING_WANT_RE = r"PENDING_READ_COMMAND_PATHS:readonlystring\[\]=\[\"integrate\"\]"',
     r'PENDING_WANT_RE = r"PENDING_READ_COMMAND_PATHS:readonlystring\[\]=\[\]"'),
    ('PENDING_ITEM_KEEP = "integrate"', 'PENDING_ITEM_ROUTED = "integrate"'),
    ("if PENDING_ITEM_KEEP not in block_flat:", "if PENDING_ITEM_ROUTED in block_flat:"),
    ('problems.append("PENDING_READ_COMMAND_PATHS 上面那段注释里 integrate 那一项应留着")',
     'problems.append("PENDING_READ_COMMAND_PATHS 上面那段注释里 integrate 那一项应删掉（已接成集成预演作业）")'),
    ('assert examples, "pending-reads.test.ts 应有 EXAMPLES 表',
     'assert EXAMPLES_BLOCK_HEAD in read_rel(PENDING_TEST_REL), "pending-reads.test.ts 应有 EXAMPLES 表'),
    ('if "integrate:" not in ex_flat:', 'if "integrate:" in ex_flat:'),
    ("problems.append('pending-reads.test.ts 的 EXAMPLES 里 integrate 那一项应留着（本片不接 integrate）')",
     "problems.append('pending-reads.test.ts 的 EXAMPLES 里 integrate 那一项应删掉（已接成集成预演作业）')"),
)

#: 旧门禁 t094 的 1 处推代（合同 v2 gate_compat 第 8 条，逐字；比对时去空白）：全文禁 reasons 收窄到两个 smoke 白名单，本片才能登记 integration-preview 的 reasons。
T094_COMPAT = (
    (r"""if re.search(r"[\"']reasons[\"']", red):""",
     r"""if re.search(r"[\"']reasons[\"']", "".join(re.findall(r"export const SMOKE_(?:PREVIEW|RESULT)_ALLOW[^=]*=\s*\[.*?\];", red, re.S))):"""),
)

ASSUMPTIONS = (
    "作业卡在排队与运行中只核 JobCard 既有的进度条（aria-label「集成预演进行中」）与标题：基线上 JobCard 没有「排队中」「运行中」字样，"
    "合同把它们写成「JobCard 既有文字」与基线不符，门禁不钉这两个词（见交付信的偏离）",
    "JobCard 用来在「failed 且带合格预演」时不显示失败块的那个可选属性，合同没钉名字：门禁只在前端探针里核行为（退出 1 带预览时页面没有「集成预演失败」）",
    "integrateRoutes(runner, jobs, timeouts) 的 handle 收到的 state 探针给 { runner, jobs }（与 server.ts 的应用状态同名），路由闭包里的三个参数照合同签名",
    "夹具模式的用例按合同的 URL 设 location.hash（#/tasks/status-live-json/attempt-001?mock=data）、不注入 live client：桩分支要能让「按钮 → 确认框 → 作业 → 结果块」走完（合同「桩」一段）",
    "检查表的格按 thead 的五个 th 与每行五个 td 的次序判（编号、必需、结论、用时、沿用）；「沿用」格的 title 是 reused_from 的路径；表头怎么写进源码（逐个 th 或 map）不钉",
    "合同 v2 写死结果块在 Dialog 内：探针在 Dialog 里读作业卡、结果块与 409/503 的服务原话，并核「确认后 Dialog 不关」「终态后进度条不在、页面上的按钮回来」；创建失败（409/503）之后页面上的按钮在不在合同没写，不钉",
    "夹具模式的桩要查几次才落定、首查在 0 毫秒还是一秒后，合同都没钉：探针一秒一秒推进到检查表出现为止（最多 12 秒假时间）",
    "流水线不跑整套测试（合同 V01–V05 由执行端跑并记录）：只跑本门禁的两份探针；G01 的 600 秒里预算压在 570 秒以内",
    "退出 1 带预览时「不另出一处『能落地』」的否定只认前面不带「不」的「能落地」（中文没有词边界，「不能落地」里就含着「能落地」）；"
    "不按元素逐字比，合同没钉结论行是不是独立元素",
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


def _between(text, head, tail):
    """text 里 head 起到 tail 之前的一段（找不到给空串）。"""
    start = text.find(head)
    if start < 0:
        return ""
    end = text.find(tail, start)
    return text[start:end if end >= 0 else len(text)]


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


def _jsx_attr(name, value):
    """JSX 属性写法的比对形（去空白后）：name="value" 与 name={"value"} 两种都认。"""
    return (f'{name}="{value}"', f'{name}={{"{value}"}}')


def _find_any(text, forms):
    """forms 里最早出现的位置（都没有给 -1）。"""
    found = [at for at in (text.find(form) for form in forms) if at >= 0]
    return min(found) if found else -1


def _jsx_tag(flat, start):
    """flat 里从 start（某个 <名字 处）起到这个标签收尾的 > 之前的一段；花括号里的 > 不算（onClick={() => …}）。"""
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
                          code.find("\nasync function ", start + 1), code.find("\nconst ", start + 1),
                          code.find("\ninterface ", start + 1), code.find("\ntype ", start + 1)) if at >= 0]
    return code[start:min(ends) if ends else len(code)]


def _argv_pattern(name, items):
    """export const <name> … = [ "项", … ]（引号单双都认，逗号两侧空白随意）。"""
    parts = r"\s*,\s*".join(r"['\"]" + re.escape(item) + r"['\"]" for item in items)
    return r"export\s+const\s+" + name + r"\b[^=]*=\s*\[\s*" + parts + r"\s*\]"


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


def schema_keys():
    """integration-preview.v1 的 19 个顶层必填键、checks 每项的 7 个键、checks_reused 的 2 个键（从 schema 读出来，不手写）。"""
    schema = json.loads(read_rel(SCHEMA_REL))
    return tuple(schema["required"]), tuple(schema["properties"]["checks"]["items"]["required"]), \
        tuple(schema["properties"]["checks_reused"]["anyOf"][1]["required"])


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_integrate_routes_source():
    """S01 / D01–D05（源码层）：integrateroutes.ts 导出 integrateRoutes(runner, jobs, timeouts)、INTEGRATE_PREVIEW_ARGV（四项逐字）与
    INTEGRATE_PREVIEW_JOB_SECONDS = 10800；一条路由 api.attempts.integrate-preview（POST、路径正则逐字、不标 public）；四条 400、409 与
    两个 503 的提示逐字；作业 kind 是 "integrate-preview"；时限可由 timeouts["job.integrate-preview"] 覆盖；重复预演的判定用
    findActiveAttempt；回 201 与 jobView；七种终态与服务信封的记号。行为由服务探针核对。"""
    text = need_file(SERVICE_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if re.search(r"export\s+function\s+integrateRoutes\s*\(\s*runner\b[^)]*\bjobs\b[^)]*\btimeouts\b[^)]*\)", code) is None:
        problems.append("应导出 export function integrateRoutes(runner, jobs, timeouts)")
    if re.search(_argv_pattern("INTEGRATE_PREVIEW_ARGV", INTEGRATE_ARGV), code) is None:
        problems.append(f"INTEGRATE_PREVIEW_ARGV 应逐字是 {INTEGRATE_ARGV}（合同写法钉死）")
    if re.search(r"export\s+const\s+INTEGRATE_PREVIEW_JOB_SECONDS\s*=\s*10800\b", code) is None:
        problems.append("应导出 export const INTEGRATE_PREVIEW_JOB_SECONDS = 10800")
    for token in (ROUTE, 'timeouts\\[\\s*["\']job\\.integrate-preview["\']\\s*\\]', r"\.findActiveAttempt\s*\(", r"\.canAccept\s*\(",
                  r"\.create\s*\(\s*[\"']integrate-preview[\"']", r"jobView\s*\(", "integratePreviewData", "INTEGRATE_PREVIEW_ALLOW",
                  "retry-after", r"\b201\b", '"succeeded"', '"failed"', '"timed_out"', '"cancelled"', '"spawn-error"',
                  '"output-too-large"', '"closing"', '"exit"', '"invalid-json"'):
        if re.search(token, code) is None:
            problems.append(f"integrateroutes.ts 里看不到 {token}")
    if PATTERN_WANT not in code:
        problems.append(f"integrateroutes.ts 里看不到路径正则 {PATTERN_WANT}")
    if not re.search(r"method:\s*['\"]POST['\"]", code):
        problems.append("路由应是 POST")
    if re.search(r"public\s*:\s*true", code):
        problems.append("集成预演路由要会话，不许标 public")
    for word in (BAD_BODY, BAD_KEY, BAD_TASK, BAD_ATTEMPT, CONFLICT, BUSY, FULL, INVALID_JSON):
        if word not in text:
            problems.append(f"合同钉死的文案要逐字出现在 integrateroutes.ts 里：{word}")
    # 处理链的次序：校验（400）→ 409 → canAccept → create → 起作业（合同「处理链（次序不可换）」）
    route_at = flat.find(_flat(f'name:"{ROUTE}"'))
    region = flat[route_at:] if route_at >= 0 else ""
    if not _ordered(region, [_flat(BAD_ATTEMPT), ".findActiveAttempt(", ".canAccept(", ".create("]):
        problems.append("处理链的次序应是 校验（400）→ findActiveAttempt（409）→ canAccept（503）→ create（503）→ 起作业")
    # argv 逐字：integrate、<task>/<attempt>、--dry-run、--json（顺序不可换）；<task>/<attempt> 那一项怎么拼不钉（模板字面量或先存进变量），
    # 逐项相等由服务探针核对
    if not _ordered(region, ['"integrate"', '"--dry-run"', '"--json"']):
        problems.append('作业 argv 应依次是 "integrate"、<task>/<attempt>、"--dry-run"、"--json"（次序不可换）')
    problems += scan_forbidden(text, "integrateroutes.ts")
    fail_if(problems, "integrateroutes.ts（D01–D05）")


def test_s02_jobs_kind_and_projection():
    """S02 / D01、D03、D06（源码层）：jobs.ts 的 JobRecord.kind 与 JobTable.create 的 kind 参数放宽成
    JobKind | "secret-entry" | "smoke" | "hub-recheck" | "integrate-preview"（至少两处，新项接在 "hub-recheck" 之后）；新增
    findActiveAttempt(kind, run)（按 argv 含 run 这一项判，不是 --task=）；export type JobKind 仍是六项一字不动。
    redaction.ts 导出 integratePreviewData 与 INTEGRATE_PREVIEW_ALLOW；投影点到 schema 的 19 个顶层键、checks 的 7 个键、
    checks_reused 的两个键；白名单数组里键是带引号的字符串字面量。放行与遮蔽由服务探针核对。"""
    top_keys, check_keys, reused_keys = schema_keys()
    assert len(top_keys) == 19 and len(check_keys) == 7 and reused_keys == ("record", "ended_at"), (top_keys, check_keys, reused_keys)
    problems = []
    jobs = strip_ts_comments(need_file(JOBS_REL))
    relaxed = len(re.findall(r'JobKind\s*\|\s*["\']secret-entry["\']\s*\|\s*["\']smoke["\']\s*\|\s*["\']hub-recheck["\']\s*\|\s*["\']integrate-preview["\']', jobs))
    if relaxed < 2:
        problems.append(f'jobs.ts 里 JobKind | "secret-entry" | "smoke" | "hub-recheck" | "integrate-preview" 至少两处，实际 {relaxed} 处')
    if re.search(r"\bfindActiveAttempt\s*\(\s*[^)]*\bkind\b[^)]*\brun\b", jobs) is None:
        problems.append("JobTable 应新增 findActiveAttempt(kind, run)（判 409 用）")
    if "--task=" not in jobs:
        problems.append("findActiveTask 既有的 --task= 判法应保留")
    if _flat(JOB_KIND_WANT) not in _flat(jobs):
        problems.append("export type JobKind 仍是六项，一个字不动")
    if re.search(r"\bfindActiveTask\s*\(", jobs) is None or re.search(r"\bfindActive\s*\(", jobs) is None:
        problems.append("JobTable 的 findActive(kind) 与 findActiveTask(kind, task) 既有，应保留")
    red = strip_ts_comments(need_file(REDACTION_REL))
    for name in ("INTEGRATE_PREVIEW_ALLOW", "integratePreviewData"):
        if not re.search(r"export\s+(?:const|function)\s+" + name + r"\b", red):
            problems.append(f"redaction.ts 应导出 {name}（合同写法钉死）")
    fn = _fn_region(red, "export function integratePreviewData(")
    if fn:
        fn_flat = _flat(fn)
        for key in top_keys + check_keys:
            if f'"{key}"' not in fn_flat:
                problems.append(f"integratePreviewData 应点到键 {key}（投影只留 schema 的键）")
        for key in ("record", "ended_at"):
            if fn_flat.count(f'"{key}"') < 1:
                problems.append(f"integratePreviewData 的 checks_reused 只留 record 与 ended_at：缺 {key}")
    block = _between(red, "export const INTEGRATE_PREVIEW_ALLOW", "\n];")
    if block:
        if "..." in block:
            problems.append("INTEGRATE_PREVIEW_ALLOW 应逐条写满，不用展开（...）")
        if re.search(r"\[\s*\{[^}]*\}\s*,", block):
            problems.append("INTEGRATE_PREVIEW_ALLOW 的键写成带引号的字符串字面量，不用解构式")
        if not re.search(r"\[\s*\[\s*\"checks\"\s*,\s*\"\*\"\s*,", _one_quote(block)):
            problems.append('INTEGRATE_PREVIEW_ALLOW 应登记 checks 下的叶子（路径以 ["checks", "*", … 起）')
    fail_if(problems, "jobs.ts 与 redaction.ts（D01、D03、D06）")


def test_s03_wiring_pending_list_and_old_gate():
    """S03 / D01、D07、D08（源码层）：server.ts 把 integrateRoutes(runner, jobs, timeouts) 同时并进 extraRoutes 与
    kernelAnsweredRoutes（各在 ...hubRecheckRoutes( 之后），顶部 import。readroutes.ts 的 PENDING_READ_COMMAND_PATHS 变成空数组，
    它上面那段 /** … */ 注释保留且不再出现 integrate 与 config hub reports；三处读路由条数注释仍是 29 条。
    pending-reads.test.ts 的 EXAMPLES 表头保留、表里不再有 integrate；旧门禁 t099 的 7 处与 t094 的 1 处按 gate_compat 逐字推一代、旧写法一处不留。"""
    problems = []
    code = strip_ts_comments(read_rel(SERVER_REL))
    if len(re.findall(r"\.\.\.integrateRoutes\s*\(\s*runner\s*,\s*jobs\s*,\s*timeouts\s*\)", code)) < 2:
        problems.append("server.ts 里 ...integrateRoutes(runner, jobs, timeouts) 应恰好出现在两批里（extraRoutes 与 kernelAnsweredRoutes）")
    extra_at = code.find("const extraRoutes = [")
    answered_at = code.find("kernelAnsweredRoutes = [")
    if extra_at < 0 or answered_at < 0:
        problems.append("server.ts 里找不到 const extraRoutes = [ 或 kernelAnsweredRoutes = [")
    else:
        for label, start, end in (("extraRoutes", extra_at, answered_at), ("kernelAnsweredRoutes", answered_at, len(code))):
            window = code[start:end]
            recheck_at = window.find("hubRecheckRoutes(")
            integrate_at = window.find("integrateRoutes(")
            if recheck_at < 0 or integrate_at < 0 or integrate_at < recheck_at:
                problems.append(f"{label} 里 integrateRoutes( 应在 hubRecheckRoutes( 之后")
    if "integrateRoutes" not in code.split("const extraRoutes = [")[0]:
        problems.append("server.ts 顶部应 import integrateRoutes")
    routes_text = read_rel(READROUTES_REL)
    routes_code = strip_ts_comments(routes_text)
    if re.search(PENDING_WANT_RE, _flat(routes_code)) is None:
        problems.append('PENDING_READ_COMMAND_PATHS 应变成空数组 []（integrate 已接成集成预演作业，合同 D07）')
    doc = re.search(PENDING_DOC_RE, routes_text, re.S)
    if not doc:
        problems.append("PENDING_READ_COMMAND_PATHS 上面应有它的说明注释（/** … */）")
    else:
        doc_flat = _flat(doc.group(0).rsplit("export", 1)[0])
        for word in ("integrate", "confighubreports"):
            if word in doc_flat:
                problems.append(f"PENDING_READ_COMMAND_PATHS 上面那段注释里不该再出现 {word}（不再列任何待接项）")
    for pattern in (r"//\s*(\d+)\s*条只读数据路由", r"建\s*(\d+)\s*条读路由", r"(\d+)\s*条读路由的登记表"):
        numbers = [int(n) for n in re.findall(pattern, routes_text)]
        if not numbers or min(numbers) < 29:
            problems.append(f"readroutes.ts 的条数注释（照 {pattern} 找）应仍是 29 条（本片不加读路由），实际 {numbers}")
    pending_test = read_rel(PENDING_TEST_REL)
    examples = _braced_body(pending_test, EXAMPLES_BLOCK_HEAD)
    if examples is None:
        problems.append("pending-reads.test.ts 应有 EXAMPLES 表（const EXAMPLES: Readonly<Record<string, readonly string[]>> = { … }）")
    elif "integrate" in _flat(examples):
        problems.append("pending-reads.test.ts 的 EXAMPLES 里 integrate 那一项应删掉（已接成集成预演作业）")
    gate = _flat(read_rel(T099_GATE_REL))
    for old, new in T099_COMPAT:
        if _flat(new) not in gate:
            problems.append(f"tests/test_gate_t099_baseline.py 应按合同 gate_compat 推一代，看不到：{new}")
    for old, _ in T099_COMPAT:
        if _flat(old) in gate:
            problems.append(f"tests/test_gate_t099_baseline.py 里旧写法应改掉：{old}")
    gate094 = _flat(read_rel(T094_GATE_REL))
    for old, new in T094_COMPAT:
        if _flat(new) not in gate094:
            problems.append(f"tests/test_gate_t094_baseline.py 应按合同 gate_compat 推一代（全文禁 reasons 收窄到两个 smoke 白名单），看不到：{new}")
        if _flat(old) in gate094:
            problems.append(f"tests/test_gate_t094_baseline.py 里旧写法应改掉：{old}")
    fail_if(problems, "接线、待接名单与旧门禁（D01、D07、D08）")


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


def test_s04_frontend_data_layer_store_and_card():
    """S04 / D09–D11（数据层，源码层）：api.ts 的 export type JobKind 一字不动；导出类型 IntegrationPreviewCheck（七个字段照 schema，可空的写 | null）
    与 IntegrationPreview（19 个顶层键一个不少）；startIntegratePreviewJob(task: string, attempt: string): Promise<HttpReply<JobView>> 的真实分支
    打 /api/v1/attempts/<task>/<attempt>/integrate-preview、正文 {}、时限 15；JobView.kind 放宽成 JobKind | 'integrate-preview'。
    桩 src/mock/integrate-preview.ts 给一份合格的预演（ok 为真、landing 为 ff、checks 两项）；integrateStore.ts 导出 resetIntegrateStoreForTests、
    查询与取消复用 api.ts 的 getJob / cancelJob、轮询用 setTimeout 链。JobCard 的失败标题「集成预演失败」、进度条「集成预演进行中」、
    kind 放宽；时限表不加 integrate-preview。五态的结果由前端探针核对。"""
    top_keys, check_keys, _ = schema_keys()
    problems = []
    api = strip_ts_comments(need_file(API_REL))
    api_flat = _flat(api)
    kind_decl = re.search(r"export\s+type\s+JobKind\s*=\s*([^;]*);", api)
    if kind_decl is None:
        problems.append("api.ts 的 export type JobKind 应还在（六项一字不动）")
    else:
        for item in WEB_JOB_KINDS:
            if not re.search(r"['\"]" + re.escape(item) + r"['\"]", kind_decl.group(1)):
                problems.append(f"api.ts 的 export type JobKind 六项应一字不动：缺 '{item}'")
        if "integrate-preview" in kind_decl.group(1):
            problems.append("api.ts 的 export type JobKind 不许加 'integrate-preview'（只放宽 JobView.kind）")
        if not re.search(r"['\"]doctor-record['\"]\s*\|\s*['\"]smoke['\"]\s*$", kind_decl.group(1)):
            problems.append("api.ts 的 export type JobKind 仍应以 'doctor-record' | 'smoke' 结尾（t094 钉着）")
    if re.search(r"kind:\s*JobKind\s*\|\s*['\"]integrate-preview['\"]", api) is None:
        problems.append("JobView.kind 应放宽成 JobKind | 'integrate-preview'")
    for head in ("export function startIntegratePreviewJob(", "export async function startIntegratePreviewJob("):
        if _flat(head + "task:string,attempt:string):Promise<HttpReply<JobView>>") in api_flat:
            break
    else:
        problems.append("api.ts 应导出 startIntegratePreviewJob(task: string, attempt: string): Promise<HttpReply<JobView>>")
    decl = re.search(r"export\s+(?:async\s+)?function\s+startIntegratePreviewJob\b", api)
    if decl:
        body = _flat(_fn_region(api, "function startIntegratePreviewJob("))
        if not _ordered(body, [PATH_HEAD, PATH_TAIL]):
            problems.append(f"startIntegratePreviewJob 的真实分支应打 {PATH_HEAD}<task>/<attempt>{PATH_TAIL}")
        if not _ordered(body, [PATH_TAIL, ",{}", ",15)"]):
            problems.append("startIntegratePreviewJob 的真实分支应 POST 正文 {}、等回应时限 15 秒（照 startSmokeJob 的 postRaw 写法）")
    check = _type_decl(api, "IntegrationPreviewCheck")
    if not check:
        problems.append("api.ts 应导出类型 IntegrationPreviewCheck（interface 或 type）")
    else:
        body = _flat(_braced_body(api, check.group(0)[:-1]) or "")
        for field, kind in (("id", "string"), ("required", "boolean"), ("status", "string"), ("passed", "boolean | null"),
                            ("seconds", "number | null"), ("log", "string | null"), ("reused_from", "string | null")):
            if not _field_in(body, field, kind):
                problems.append(f"IntegrationPreviewCheck 里应有字段 {field}: {kind}（可空的按可空收；可带 ?）")
    preview = _type_decl(api, "IntegrationPreview")
    if not preview:
        problems.append("api.ts 应导出类型 IntegrationPreview（interface 或 type）")
    else:
        body = _flat(_braced_body(api, preview.group(0)[:-1]) or "")
        for field, kind in ((key, kind) for key, kind in (
                ("schema_version", "string"), ("attempt", "string"), ("run_dir", "string"), ("contract", "string"), ("target", "string"),
                ("base", "string"), ("head", "string"), ("merge_base", "string"), ("candidate_tree", "string"), ("merged_tree", "string | null"),
                ("conflicts", "string[]"), ("checks", "IntegrationPreviewCheck[]"), ("modified_by_checks", "string[]"),
                ("unexpected_files_by_checks", "string[]"), ("ok", "boolean"), ("reasons", "string[]"), ("record", "string"))):
            if not _field_in(body, field, kind):
                problems.append(f"IntegrationPreview 里应有字段 {field}: {kind}（可空的按可空收；可带 ?）")
        for key in ("landing", "checks_reused"):
            if not re.search(key + r"\??:", body):
                problems.append(f"IntegrationPreview 里应有字段 {key}")
        if "checks_reused" in body and not re.search(r"checks_reused\??:[^;]*\|null", body):
            problems.append("IntegrationPreview.checks_reused 应可空（schema 允许 null）")
        if "'ff'" not in body and '"ff"' not in body:
            problems.append("IntegrationPreview.landing 的取值应含 'ff'（ff / merge / cherry-pick）")
    mock = need_file(MOCK_REL)
    mock_code = strip_ts_comments(mock)
    mock_flat = _flat(mock_code)
    for piece in ("ok:true", 'landing:"ff"'):
        if piece not in mock_flat:
            problems.append(f"src/mock/integrate-preview.ts 的桩给的预演应含「{piece}」")
    if len(re.findall(r'\bid:"', mock_flat)) < 2:
        problems.append("src/mock/integrate-preview.ts 的桩应给两项检查（checks 两项）")
    for key in top_keys:
        if f'{key}:' not in mock_flat and f'"{key}:' not in mock_flat:
            problems.append(f"src/mock/integrate-preview.ts 的桩应是合格的 integration-preview.v1：缺 {key}")
    if re.search(r"import\s+\{(?!type\b)[^}]*\}\s*from\s*['\"]\.\./api['\"]", mock_code):
        problems.append("src/mock/integrate-preview.ts 对 ../api 只做类型导入（import type），不做运行时导入")
    store = strip_ts_comments(need_file(STORE_REL))
    if re.search(r"export\s+function\s+resetIntegrateStoreForTests\s*\(", store) is None:
        problems.append("integrateStore.ts 应导出 resetIntegrateStoreForTests")
    for name in ("getJob", "cancelJob"):
        if not re.search(r"import\s*\{[^}]*\b" + name + r"\b[^}]*\}\s*from\s*['\"]\.\./api['\"]", store):
            problems.append(f"integrateStore.ts 应从 ../api 引入 {name}（查询与取消复用 api.ts）")
    if "setTimeout" not in store:
        problems.append("integrateStore.ts 的轮询应是 setTimeout 链")
    card = strip_ts_comments(read_rel(CARD_REL))
    for token in (r"['\"]integrate-preview['\"]:\s*['\"]" + CARD_FAILED + r"['\"]", r"['\"]integrate-preview['\"]:\s*['\"]" + CARD_PROGRESS + r"['\"]",
                  r"kind\?:\s*JobKind\s*\|\s*['\"]integrate-preview['\"]", r"timeoutSeconds\?:\s*number"):
        if re.search(token, card) is None:
            problems.append(f"JobCard.tsx 里看不到 {token}")
    table = re.search(r"JOB_TIMEOUT_SECONDS[^=]*=\s*\{[^}]*\}", card)
    if table is not None and "integrate-preview" in table.group(0):
        problems.append("JobCard 的时限表不加 integrate-preview（时限由组件经 timeoutSeconds 给）")
    # 合同 v2：mock/jobs.ts 只改一行——kindFailedEnvelope 的参数类型放宽（JobView.kind 放宽后 tsc 才过；V04 核行为）
    if re.search(r"kindFailedEnvelope\s*\(\s*kind\s*:\s*JobKind\s*\|\s*['\"]integrate-preview['\"](\s*\|\s*['\"]hub-recheck['\"])?\s*,", strip_ts_comments(read_rel(MOCK_JOBS_REL))) is None:
        problems.append("desktop/web/src/mock/jobs.ts 的 kindFailedEnvelope 参数类型应放宽成 JobKind | 'integrate-preview' | 'hub-recheck'（合同只许改这一行）")
    fail_if(problems, "前端数据层、作业库与作业卡（D09–D11）")


def test_s05_detail_view_action_and_styles():
    """S05 / D09–D11（界面，源码层）：AttemptDetailView 以运行时 import 引入 IntegratePreviewAction、对 ../../api 仍只 import type；
    .tasks-detail__integrate 排在 .tasks-detail__meta 之后、.tasks-detail__next 之前，里面渲染 <IntegratePreviewAction task={task} attempt={attempt} />，
    显示条件用 groupOfState(…) === 'integrate'。IntegratePreviewAction.tsx：按钮「集成预演…」（ghost/sm，aria-label「集成预演」）、
    确认框标题与两行正文、「取消」在「确认」之前、JobCard 以 kind="integrate-preview" 与 timeoutSeconds={10800} 用、经 startIntegratePreviewJob 起作业；
    结果块的「能落地」「不能落地」、三种方式的文字、「方式」「没过的原因」「冲突文件」、检查表 aria-label「预演检查」与五列表头、「是」「否」、「秒」、「—」、
    reused_from 放进格的 title。integrate-preview.css 由组件引入，只用令牌。位置与何时出现由前端探针在 DOM 上核对。"""
    problems = []
    view_text = read_rel(VIEW_REL)
    view = strip_ts_comments(view_text)
    view_flat = _flat(view)
    if re.search(r"import\s*\{\s*IntegratePreviewAction\s*\}\s*from\s*['\"]\.\./\.\./writes/IntegratePreviewAction['\"]", view) is None:
        problems.append("AttemptDetailView.tsx 应以 import { IntegratePreviewAction } from '../../writes/IntegratePreviewAction' 运行时引入")
    if re.search(r"import\s+\{(?!type\b)[^}]*\}\s*from\s*['\"]\.\./\.\./api['\"]", view):
        problems.append("AttemptDetailView.tsx 对 ../../api 只做类型导入（import type）")
    if _find_any(view_flat, _jsx_attr("className", "tasks-detail__integrate")) < 0:
        problems.append('AttemptDetailView.tsx 里看不到 <div className="tasks-detail__integrate">')
    if re.search(r"<IntegratePreviewAction\s+task=\{task\}\s+attempt=\{attempt\}\s*/?>", view) is None:
        problems.append("AttemptDetailView.tsx 里应渲染 <IntegratePreviewAction task={task} attempt={attempt} />（合同写法钉死）")
    if re.search(r"groupOfState\s*\([^)]*\)\s*===\s*['\"]integrate['\"]", view) is None:
        problems.append("显示条件应用 groupOfState(…) === 'integrate' 判定，不另写状态映射")
    positions = [_find_any(view_flat, _jsx_attr("className", name)) for name in ("tasks-detail__meta", "tasks-detail__integrate", "tasks-detail__next")]
    if min(positions) < 0 or positions != sorted(positions):
        problems.append(".tasks-detail__integrate 应排在 .tasks-detail__meta 之后、.tasks-detail__next 之前")
    action_text = need_file(ACTION_REL)
    action = strip_ts_comments(action_text)
    action_flat = _flat(action)
    for word in (ENTRY, ENTRY_LABEL, DIALOG_TITLE) + CONFIRM_LINES + RESULT_LABELS + TABLE_HEADS + (CAN_LAND, CANNOT_LAND, "确认", "取消", "秒", "—"):
        if word not in action_flat:
            problems.append(f"合同钉死的文案要逐字出现在 IntegratePreviewAction.tsx 里：{word}")
    for _code, word in LANDINGS:
        if f'"{word}"' not in action_flat:
            problems.append(f"方式的文字应逐字在：{word}")
    at = _find_any(action_flat, _jsx_attr("aria-label", ENTRY_LABEL))
    if at < 0:
        problems.append(f'按钮的 aria-label 应是「{ENTRY_LABEL}」')
    else:
        # 入口那个 <Button …> 标签自己带 variant="ghost" 与 size="sm"（属性的先后、换行不管）
        tag_start = action_flat.rfind("<Button", 0, at)
        tag = _jsx_tag(action_flat, tag_start)
        if not (at < tag_start + len(tag) and 'variant="ghost"' in tag and 'size="sm"' in tag):
            problems.append('按钮应 variant="ghost"、size="sm"（照 SmokeAction 的入口写法）')
    if _find_any(action_flat, _jsx_attr("title", DIALOG_TITLE)) < 0:
        problems.append(f'Dialog 的 title 应是「{DIALOG_TITLE}」')
    if not _ordered(action_flat, [">取消</Button>", ">确认</Button>"]):
        problems.append("footer 的「取消」应在「确认」之前")
    for piece in ('kind="integrate-preview"', "timeoutSeconds={10800}", "startIntegratePreviewJob("):
        if piece not in action_flat:
            problems.append(f"IntegratePreviewAction.tsx 里看不到 {piece}")
    if _find_any(action_flat, _jsx_attr("aria-label", TABLE_LABEL)) < 0:
        problems.append(f"检查表的 aria-label 应是「{TABLE_LABEL}」")
    if "reused_from" not in action_flat or "title=" not in action_flat:
        problems.append("沿用来源（reused_from 的路径）应放进「沿用」格的 title 属性")
    if not re.search(r"import\s*['\"]\./integrate-preview\.css['\"]\s*;", action):
        problems.append("integrate-preview.css 应由 IntegratePreviewAction.tsx 以 import './integrate-preview.css' 引入")
    css = strip_css_comments(need_file(CSS_REL))
    if not re.search(r"\.[a-z][\w-]*\s*\{", css):
        problems.append("integrate-preview.css 至少要有一条类选择器的规则")
    problems += scan_forbidden(read_rel(CSS_REL), "integrate-preview.css")
    fail_if(problems, "详情页的接线、按钮、确认框、结果块与样式（D09–D11）")


def test_s06_package_tests():
    """S06 / D01–D12（合同 Steps 7、11）：执行端的两份测试在位——integrate-routes.test.ts（登记表、409、503、七种终态、INTEGRATE_PREVIEW_ARGV 过内核
    真正的解析器且 json 与 dry_run 都为真）、integrate-preview.test.tsx（夹具模式的 URL、真实模式注入假 live client、结果块的两种结局、检查表）；
    两份都不用 skip / only / todo。逐项断言由 V01、V03 背书。"""
    problems = []
    routes_test = strip_ts_comments(need_file(ROUTES_TEST_REL))
    for token in ("INTEGRATE_PREVIEW_ARGV", "INTEGRATE_PREVIEW_JOB_SECONDS", "409", "503", "timed_out", "cancelled", "build_parser", "dry_run", "--dry-run"):
        if token not in routes_test:
            problems.append(f"integrate-routes.test.ts 里看不到「{token}」")
    action_test = strip_ts_comments(need_file(ACTION_TEST_REL))
    for token in (ENTRY, "setLiveClientForTests", CAN_LAND, CANNOT_LAND, TABLE_LABEL, "status-live-json/attempt-001", CARD_FAILED):
        if token not in action_test:
            problems.append(f"integrate-preview.test.tsx 里看不到「{token}」")
    for label, text in ((ROUTES_TEST_REL, routes_test), (ACTION_TEST_REL, action_test)):
        if re.search(r"^\s*it\(", text, re.M) is None:
            problems.append(f"{label} 要有用例")
        problems += [f"{label}：{p}" for p in _no_skip_marks(text)]
    fail_if(problems, "执行端的两份测试（Steps 7、11）")


# ---------------------------------------------------------------------------
# Vitest 探针一（服务）：登记表与常量、路由形状、四类 400 不起子进程不建作业、409 按 attempt 判、两个 503、argv 与时限、七种终态、投影。
# 不起真内核：runner 是记 argv 的替身。
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_SERVICE = {
    "@ARGV@": _js(INTEGRATE_ARGV),
    "@ROUTE@": _js(ROUTE),
    "@BAD@": _js([BAD_BODY, BAD_KEY, BAD_TASK, BAD_ATTEMPT]),
    "@CONFLICT@": _js(CONFLICT),
    "@BUSY@": _js(BUSY),
    "@FULL@": _js(FULL),
    "@INVALID@": _js(INVALID_JSON),
    "@HUB@": _js(HUB_LINES[0]),
    "@TOP_KEYS@": _js(list(schema_keys()[0])),
    "@CHECK_KEYS@": _js(list(schema_keys()[1])),
}

VITEST_PROBE_SERVICE = r'''// T100 门禁探针一（服务）：登记表、路由、四类 400、409、两个 503、argv 与时限、七种终态、投影。runner 是替身（不起真内核）。
import { describe, expect, it } from 'vitest';
import { loads } from '@themis/base/pyjson';
import { JobTable, jobView } from '../src/jobs.ts';
import { integratePreviewData } from '../src/redaction.ts';
import { INTEGRATE_PREVIEW_ARGV, INTEGRATE_PREVIEW_JOB_SECONDS, integrateRoutes } from '../src/integrateroutes.ts';

interface Recorded { argv: readonly string[]; seconds: number; }
interface Hooks { onStart?: () => void }

function plain(value: unknown): unknown {
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [String(k), plain(v)]));
  if (Array.isArray(value)) return value.map(plain);
  return value;
}
const keysOf = (value: unknown): string[] => Object.keys(plain(value) as object);
const field = (value: unknown, key: string): unknown => (plain(value) as Record<string, unknown>)[key];
const sorted = (value: unknown): string[] => keysOf(value).sort();

const TOP_KEYS: string[] = @TOP_KEYS@;
const CHECK_KEYS: string[] = @CHECK_KEYS@;
const SHA = 'a'.repeat(40);

function preview(ok: boolean): Record<string, unknown> {
  return {
    schema_version: 'integration-preview.v1', attempt: 't072/attempt-001', run_dir: '.agent/runs/t072/attempt-001', contract: 't072.v1',
    target: 'main', base: SHA, head: SHA, merge_base: SHA, landing: ok ? 'ff' : 'merge', candidate_tree: SHA, merged_tree: ok ? SHA : null,
    conflicts: ok ? [] : ['src/a.ts'], checks_reused: { record: 't072.v1', ended_at: null, extra: 1 },
    checks: [
      { id: 'contract', required: true, status: ok ? 'passed' : 'failed', passed: ok, seconds: 12, log: 'logs/contract.log', reused_from: null },
      { id: 'lint', required: false, status: 'passed', passed: true, seconds: null, log: null, reused_from: 'T099/attempt-003' },
    ],
    modified_by_checks: [], unexpected_files_by_checks: [], ok, reasons: ok ? [] : ['合同检查没过'], record: 't072.v1', extra: '内核多给的',
  };
}

function setup(accept = true, timeouts: Record<string, number> = {}) {
  const runs: Recorded[] = [];
  const replies: Array<() => unknown> = [];
  const runner = {
    canAccept: () => accept,
    run(argv: readonly string[], seconds: number, _signal?: unknown, hooks?: Hooks): Promise<unknown> {
      runs.push({ argv, seconds });
      hooks?.onStart?.();
      const next = replies.shift();
      return next ? Promise.resolve(next()) : new Promise(() => {});
    },
  };
  const jobs = new JobTable();
  const routes = integrateRoutes(runner as never, jobs, timeouts);
  const call = async (params: string[] = ['t072', 'attempt-001'], body: unknown = {}): Promise<Response> =>
    (await routes[0]!.handle({ runner, jobs }, params, { body, request: new Request('http://127.0.0.1/x') })) as Response;
  return { runs, replies, jobs, routes, call };
}

const completed = (exitCode: number, stdout: string, stderr = '') => () =>
  ({ kind: 'completed', stdout, stderr, result: { exit_code: exitCode, wall_seconds: 0.2 } });
const ended = (kind: string) => () => ({ kind, result: { exit_code: null, wall_seconds: 0.2 } });

async function settled(jobs: JobTable, id: string): Promise<Record<string, unknown>> {
  for (let i = 0; i < 50; i += 1) {
    const view = jobView(jobs.get(id)!);
    if (view['state'] !== 'queued' && view['state'] !== 'running') return view;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return jobView(jobs.get(id)!);
}

const ARGV = ['integrate', 't072/attempt-001', '--dry-run', '--json'];

describe('T100 集成预演路由（服务）', () => {
  it('登记表逐字、时限 10800；路由的名字、方法、路径，不标 public', () => {
    expect([...INTEGRATE_PREVIEW_ARGV]).toEqual(@ARGV@);
    expect(INTEGRATE_PREVIEW_JOB_SECONDS).toBe(10800);
    const { routes } = setup();
    expect(routes.map((r) => r.name)).toEqual([@ROUTE@]);
    expect(routes[0]!.method).toBe('POST');
    expect(routes[0]!.pattern.test('/api/v1/attempts/t072/attempt-001/integrate-preview')).toBe(true);
    expect(routes[0]!.pattern.test('/api/v1/attempts/t072/attempt-001/integrate-preview/x')).toBe(false);
    expect(routes[0]!.public).not.toBe(true);
  });

  it('四类 400：固定的提示、不起子进程、不建作业', async () => {
    const [BAD_BODY, BAD_KEY, BAD_TASK, BAD_ATTEMPT] = @BAD@;
    const cases: Array<[string, string[], unknown]> = [
      ['not-object', ['t072', 'attempt-001'], []], ['not-object', ['t072', 'attempt-001'], 'x'], ['not-object', ['t072', 'attempt-001'], null],
      ['unknown-key', ['t072', 'attempt-001'], { a: 1 }],
      ['bad-task', ['-bad', 'attempt-001'], {}],
      ['bad-attempt', ['t072', 'attempt-1'], {}], ['bad-attempt', ['t072', 'Attempt-001'], {}],
    ];
    const want: Record<string, string> = { 'not-object': BAD_BODY, 'unknown-key': BAD_KEY, 'bad-task': BAD_TASK, 'bad-attempt': BAD_ATTEMPT };
    for (const [label, params, body] of cases) {
      const { runs, jobs, call } = setup();
      const response = await call(params, body);
      const text = await response.text();
      expect(response.status, `${label} 应 400`).toBe(400);
      expect(text, `${label} 的提示应逐字`).toContain(want[label]!);
      expect(runs.length, `${label} 不起子进程`).toBe(0);
      expect(jobs.active(), `${label} 不建作业`).toBe(0);
    }
  });

  it('正常输入：argv 逐字、时限 10800（timeouts 可覆盖）；201 正文是八键作业对象、kind 是 integrate-preview', async () => {
    const { runs, replies, jobs, call } = setup();
    const response = await call();
    expect(response.status).toBe(201);
    expect(runs.length).toBe(1);
    expect([...runs[0]!.argv]).toEqual(ARGV);
    expect(runs[0]!.seconds).toBe(10800);
    const job = JSON.parse(await response.text()) as Record<string, unknown>;
    expect(Object.keys(job).sort()).toEqual(['created_ms', 'envelope', 'finished_ms', 'id', 'kind', 'reason', 'started_ms', 'state'].sort());
    expect(job['kind']).toBe('integrate-preview');
    expect(jobs.findActiveAttempt('integrate-preview', 't072/attempt-001')).not.toBeNull();
    expect(jobs.findActiveAttempt('integrate-preview', 't072/attempt-002')).toBeNull();
    const over = setup(true, { 'job.integrate-preview': 5 });
    over.replies.push(completed(0, JSON.stringify(preview(true))));
    await over.call();
    expect(over.runs[0]!.seconds).toBe(5);
  });

  it('同一 attempt 已有未终态的预演作业 → 409「这个 attempt 已经有一个集成预演在跑」；不同 attempt 不挡；都不起子进程', async () => {
    const { runs, replies, jobs, call } = setup();
    expect(jobs.create('integrate-preview', ARGV, 60, Date.now())).not.toBeNull();
    const response = await call();
    expect(response.status).toBe(409);
    expect(await response.text()).toContain(@CONFLICT@);
    expect(runs.length).toBe(0);
    const other = await call(['t072', 'attempt-002']);
    expect(other.status).toBe(201);
    expect([...runs[0]!.argv]).toEqual(['integrate', 't072/attempt-002', '--dry-run', '--json']);
    replies.length = 0;
  });

  it('执行器忙或作业表满 → 503（两条提示逐字，带 retry-after: 2），不起子进程', async () => {
    const busy = setup(false);
    const response = await busy.call();
    expect(response.status).toBe(503);
    expect(await response.text()).toContain(@BUSY@);
    expect(response.headers.get('retry-after')).toBe('2');
    expect(busy.runs.length).toBe(0);
    const full = setup();
    let filled = 0;
    while (full.jobs.create('smoke', ['smoke', '--json'], 60, Date.now()) !== null && filled < 2000) filled += 1;
    expect(filled, '夹具自检：作业表应被占满').toBeGreaterThan(0);
    expect(full.jobs.create('smoke', ['smoke', '--json'], 60, Date.now()), '夹具自检：再建一个应是 null').toBeNull();
    const response2 = await full.call();
    expect(response2.status).toBe(503);
    expect(await response2.text()).toContain(@FULL@);
    expect(response2.headers.get('retry-after')).toBe('2');
    expect(full.runs.length).toBe(0);
  });

  it('退出 1（ok 为假）带预览：作业 failed/exit，data 照样投影（19 键、checks 每项 7 键、checks_reused 只留 record/ended_at、多出的键不在）', async () => {
    const { replies, jobs, call } = setup();
    replies.push(completed(1, JSON.stringify(preview(false)), 'ERROR: 预演没过\n'));
    const job = JSON.parse(await (await call()).text()) as Record<string, unknown>;
    const view = await settled(jobs, String(job['id']));
    expect(view['state']).toBe('failed');
    expect(view['reason']).toBe('exit');
    const envelope = view['envelope'] as Record<string, unknown>;
    expect(envelope['ok']).toBe(false);
    expect(envelope['exit_code']).toBe(1);
    expect(sorted(field(envelope, 'data'))).toEqual([...TOP_KEYS].sort());
    const checks = field(field(envelope, 'data'), 'checks') as unknown[];
    expect(checks.length).toBe(2);
    expect(sorted(checks[0])).toEqual([...CHECK_KEYS].sort());
    expect(sorted(field(field(envelope, 'data'), 'checks_reused'))).toEqual(['ended_at', 'record']);
    expect(JSON.stringify(plain(envelope['data']))).not.toContain('内核多给的');
    expect(field(envelope, 'messages')).toEqual(['ERROR: 预演没过']);
  });

  it('退出 3（hub 两种拒绝）与退出 2（已集成）：failed/exit，data 为 null，messages 是内核原文；退出 0 而 stdout 不是 JSON → failed/invalid-json', async () => {
    for (const [exitCode, line] of [[3, @HUB@], [3, 'ERROR: hub 的落地锁 .land 有人拿着（pid 7，2026-12-04T10:00:00Z 起）：等它放开再预演'], [2, 'ERROR: attempt 已集成（ref ' + SHA + '）']] as Array<[number, string]>) {
      const { replies, jobs, call } = setup();
      replies.push(completed(exitCode, '', line + '\n'));
      const job = JSON.parse(await (await call()).text()) as Record<string, unknown>;
      const view = await settled(jobs, String(job['id']));
      expect(view['state'], `退出 ${exitCode}`).toBe('failed');
      expect(view['reason'], `退出 ${exitCode}`).toBe('exit');
      const envelope = view['envelope'] as Record<string, unknown>;
      expect(field(envelope, 'data'), `退出 ${exitCode} 的 data`).toBeNull();
      expect(field(envelope, 'messages'), `退出 ${exitCode}`).toEqual([line]);
    }
    const bad = setup();
    bad.replies.push(completed(0, 'not json'));
    const job = JSON.parse(await (await bad.call()).text()) as Record<string, unknown>;
    const view = await settled(bad.jobs, String(job['id']));
    expect(view['state']).toBe('failed');
    expect(view['reason']).toBe('invalid-json');
    expect(field(view['envelope'], 'messages')).toEqual([@INVALID@]);
  });

  it('超时 → timed_out；取消 → cancelled；起不了子进程 / 输出超限 / 关停各有服务信封；退出 0 → succeeded', async () => {
    for (const [kind, state, reason] of [['timeout', 'timed_out', null], ['interrupted', 'cancelled', null], ['spawn-error', 'failed', 'spawn-error'],
                                         ['output-too-large', 'failed', 'output-too-large'], ['closing', 'failed', 'closing'], ['completed', 'succeeded', null]] as Array<[string, string, string | null]>) {
      const { replies, jobs, call } = setup();
      replies.push(kind === 'completed' ? completed(0, JSON.stringify(preview(true))) : ended(kind));
      const job = JSON.parse(await (await call()).text()) as Record<string, unknown>;
      const view = await settled(jobs, String(job['id']));
      expect(view['state'], kind).toBe(state);
      expect(view['reason'], kind).toBe(reason);
    }
  });

  it('投影：顶层 19 键按 schema、checks 每项 7 键、checks_reused 只留 record 与 ended_at、log 只是路径串、多出的键被拦', () => {
    const out = integratePreviewData(loads(JSON.stringify(preview(false))) as never);
    expect(sorted(out)).toEqual([...TOP_KEYS].sort());
    const checks = field(out, 'checks') as unknown[];
    expect(sorted(checks[0])).toEqual([...CHECK_KEYS].sort());
    expect(field(checks[0], 'log')).toBe('logs/contract.log');
    expect(field(checks[1], 'reused_from')).toBe('T099/attempt-003');
    expect(sorted(field(out, 'checks_reused'))).toEqual(['ended_at', 'record']);
    expect(JSON.stringify(plain(out))).not.toContain('内核多给的');
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二（前端）：直接渲染 AttemptDetailView（logs show 的 state 决定有没有「集成预演…」），经 setLiveClientForTests
# 注入按路径回话的假客户端；假计时器推进轮询。夹具模式一条按合同的 URL 走桩。
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_WEB = {
    "@ENTRY@": _js(ENTRY),
    "@ENTRY_LABEL@": _js(ENTRY_LABEL),
    "@DIALOG_TITLE@": _js(DIALOG_TITLE),
    "@CONFIRM_LINES@": _js(list(CONFIRM_LINES)),
    "@CARD_TITLE@": _js(CARD_TITLE),
    "@CARD_FAILED@": _js(CARD_FAILED),
    "@CARD_PROGRESS@": _js(CARD_PROGRESS),
    "@CARD_TIMEOUT@": _js(CARD_TIMEOUT),
    "@CAN_LAND@": _js(CAN_LAND),
    "@CANNOT_LAND@": _js(CANNOT_LAND),
    "@RESULT_LABELS@": _js(list(RESULT_LABELS)),
    "@TABLE_LABEL@": _js(TABLE_LABEL),
    "@TABLE_HEADS@": _js(list(TABLE_HEADS)),
    "@HUB@": _js(list(HUB_LINES)),
    "@CONFLICT@": _js(CONFLICT),
    "@BUSY@": _js(BUSY),
    "@TOP_KEYS@": _js(list(schema_keys()[0])),
    "@PATH_HEAD@": _js(PATH_HEAD),
    "@PATH_TAIL@": _js(PATH_TAIL),
}

VITEST_PROBE_WEB = r'''// T100 门禁探针二（前端）：「集成预演…」只在待集成组（PASS、ACCEPTED_WITH_EXCEPTION）；确认框两行；确认后才起作业（正文 {}、时限 15）；
// 作业卡占位；退出 1 带预览显示结果块而不显示失败块；ok 为真「能落地」；hub 的拒绝照原文；409/503、超时、取消；夹具模式走桩。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttemptDetailView } from '../src/pages/tasks/AttemptDetailView';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { resetIntegrateStoreForTests } from '../src/jobs/integrateStore';

interface Raw { status: number; body: unknown; }
interface Call { via: string; path: string; body: unknown; timeout: number | undefined; }
const START_PATH = @PATH_HEAD@ + 't072/attempt-001' + @PATH_TAIL@;
const JOB_PATH = '/api/v1/jobs/j1';
const CANCEL_PATH = '/api/v1/jobs/j1/cancel';
const TOP_KEYS: string[] = @TOP_KEYS@;
const SHA = 'a'.repeat(40);

const envOf = (data: unknown, exit: number | null, messages: string[] = []) =>
  ({ ok: exit === 0, exit_code: exit, data, output: [], messages, command: ['integrate', 't072/attempt-001', '--dry-run', '--json'], elapsed_ms: 0 });
const jobOf = (state: string, envelope: unknown) =>
  ({ id: 'j1', kind: 'integrate-preview', state, reason: state === 'failed' ? 'exit' : null, created_ms: 1, started_ms: 2, finished_ms: state === 'queued' ? null : 3, envelope });
function preview(ok: boolean): Record<string, unknown> {
  return {
    schema_version: 'integration-preview.v1', attempt: 't072/attempt-001', run_dir: '.agent/runs/t072/attempt-001', contract: 't072.v1',
    target: 'main', base: SHA, head: SHA, merge_base: SHA, landing: ok ? 'ff' : 'merge', candidate_tree: SHA, merged_tree: ok ? SHA : null,
    conflicts: ok ? [] : ['src/a.ts', 'src/b.ts'], checks_reused: null,
    checks: [
      { id: 'contract', required: true, status: ok ? 'passed' : 'failed', passed: ok, seconds: 12, log: 'logs/contract.log', reused_from: null },
      { id: 'lint', required: false, status: 'passed', passed: true, seconds: null, log: null, reused_from: 'T099/attempt-003' },
    ],
    modified_by_checks: [], unexpected_files_by_checks: [], ok, reasons: ok ? [] : ['合同检查没过', '发布门禁没过'], record: 't072.v1',
  };
}
expect(Object.keys(preview(true)).sort(), '夹具自检：预演应是 19 键').toEqual([...TOP_KEYS].sort());

// 假客户端照真实传输层（live/transport.ts）的四个方法回话：读作业走脚本 polls（缺省 running）；建作业回 startReply（缺省 201 queued），
// 取消 200；别的读（摘要页签等）拿到永不兑现的 Promise，不干扰断言。post 与 get 照真实传输层把正文归成七字段信封；getRaw 与 postRaw 原样交回。
const log: Call[] = [];
let polls: Raw[] = [];
let startReply: Raw = { status: 201, body: jobOf('queued', null) };
function readReply(path: string): Raw {
  if (path === JOB_PATH) return polls.shift() ?? { status: 200, body: jobOf('running', null) };
  throw new Error('意外的读路径 ' + path);
}
function writeReply(path: string): Raw {
  if (path === START_PATH) return startReply;
  if (path === CANCEL_PATH) return { status: 200, body: jobOf('cancelled', null) };
  throw new Error('意外的写路径 ' + path);
}
function attempt(reply: () => Raw): Promise<Raw> {
  try { return Promise.resolve(reply()); } catch (error) { return Promise.reject(error); }
}
const fakeClient = {
  get: (path: string): Promise<unknown> => { log.push({ via: 'get', path, body: undefined, timeout: undefined }); return new Promise(() => {}); },
  post: (): Promise<unknown> => new Promise(() => {}),
  getRaw: (path: string, _query?: unknown, timeout?: number): Promise<Raw> => { log.push({ via: 'getRaw', path, body: undefined, timeout }); return attempt(() => readReply(path)); },
  postRaw: (path: string, body: unknown, timeout?: number): Promise<Raw> => { log.push({ via: 'postRaw', path, body, timeout }); return attempt(() => writeReply(path)); },
} as unknown as LiveClient;

const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const buttons = (el: Element | Document | null) => Array.from((el ?? document).querySelectorAll('button'));
const btn = (el: Element | Document | null, label: string) => buttons(el).find((b) => text(b) === label);
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const block = () => document.querySelector('.tasks-detail__integrate') as HTMLElement | null;
const entry = () => (block() === null ? undefined : btn(block(), @ENTRY@));
const table = () => (dialog() ?? document).querySelector('table[aria-label=' + JSON.stringify(@TABLE_LABEL@) + ']') as HTMLTableElement | null;
const startCalls = () => log.filter((c) => c.path === START_PATH);
const cancelCalls = () => log.filter((c) => c.path === CANCEL_PATH);

function attemptEnv(state: string): never {
  return { ok: true, exit_code: 0, data: { state, state_at: '2026-12-02T10:00:00Z', evidence: [], skipped_links: 0 },
    output: [], messages: [], command: ['logs', 'show', 't072/attempt-001', '--json'], elapsed_ms: 0 } as never;
}
function mount(state: string) {
  return render(<AttemptDetailView task="t072" attempt="attempt-001" row={null} attemptEnv={attemptEnv(state)}
    tab="summary" onTabChange={() => {}} mock="" navigate={() => {}} />);
}
async function settle() {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function openConfirm() {
  mount('PASS');
  await settle();
  fireEvent.click(entry()!);
  await settle();
  expect(dialog(), '点「集成预演…」开确认框').not.toBeNull();
}
async function confirm() {
  fireEvent.click(btn(dialog(), '确认')!);
  await settle();
  await tick(0);
}

beforeEach(() => {
  log.length = 0;
  polls = [];
  startReply = { status: 201, body: jobOf('queued', null) };
  resetIntegrateStoreForTests();
  vi.useFakeTimers();
  setLiveClientForTests(fakeClient);
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  vi.useRealTimers();
  window.location.hash = '';
});

describe('T100 attempt 详情页的「集成预演…」', () => {
  it('PASS 与 ACCEPTED_WITH_EXCEPTION：可点的「集成预演…」（aria-label「集成预演」）在 .tasks-detail__integrate 里，元信息之后、下一步之前，与它们同层；挂载不发请求', async () => {
    for (const state of ['PASS', 'ACCEPTED_WITH_EXCEPTION']) {
      cleanup();
      mount(state);
      await settle();
      const b = block();
      expect(b, state + ' 有 .tasks-detail__integrate').not.toBeNull();
      const button = entry();
      expect(button, state + ' 有「集成预演…」').toBeDefined();
      expect(button!.disabled).toBe(false);
      expect(button!.getAttribute('aria-label')).toBe(@ENTRY_LABEL@);
      const meta = document.querySelector('.tasks-detail__meta') as HTMLElement;
      const next = document.querySelector('.tasks-detail__next') as HTMLElement;
      expect(meta.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING, '在元信息之后').toBeTruthy();
      expect(b!.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING, '在下一步之前').toBeTruthy();
      expect(b!.parentElement, '单独一个 div，与元信息同层').toBe(meta.parentElement);
      expect(next.contains(b!), '不进 .tasks-detail__next').toBe(false);
    }
    expect(startCalls().length, '挂载不起作业').toBe(0);
    expect(log.filter((c) => c.path === JOB_PATH).length, '挂载不查作业').toBe(0);
  });

  it('NEEDS_REVIEW、INTEGRATED、REVISE、RUNNING 没有「集成预演…」', async () => {
    for (const state of ['NEEDS_REVIEW', 'INTEGRATED', 'REVISE', 'RUNNING']) {
      cleanup();
      mount(state);
      await settle();
      expect(block(), state).toBeNull();
      expect(entry(), state).toBeUndefined();
    }
  });

  it('点「集成预演…」：确认框标题「集成预演」、两行正文逐字、「取消」在「确认」之前；确认前不发任何请求；[取消] 关掉也不发', async () => {
    await openConfirm();
    const shown = text(dialog());
    expect(shown).toContain(@DIALOG_TITLE@);
    for (const line of @CONFIRM_LINES@) expect(shown, `确认框应写「${line}」`).toContain(line);
    const labels = buttons(dialog()).map(text);
    expect(labels).toContain('取消');
    expect(labels).toContain('确认');
    expect(labels.indexOf('取消'), '取消在左').toBeLessThan(labels.indexOf('确认'));
    expect(btn(dialog(), '确认')!.disabled).toBe(false);
    expect(log.filter((c) => c.path === START_PATH || c.path === JOB_PATH).length, '确认前不发任何请求').toBe(0);
    fireEvent.click(btn(dialog(), '取消')!);
    await settle();
    expect(dialog(), '[取消] 关掉确认框').toBeNull();
    expect(log.filter((c) => c.path === START_PATH || c.path === JOB_PATH).length, '[取消] 不起作业').toBe(0);
  });

  it('确认后起作业（路径、正文 {}、时限 15）：作业卡标题与进度条，按钮不显示；退出 1 带预览 → 结果块「不能落地」「合并」、原因、冲突、五列检查表，不出现「集成预演失败」与「内核报错（退出码 1）」；终态后按钮回来', async () => {
    polls = [{ status: 200, body: jobOf('failed', envOf(preview(false), 1, ['ERROR: 预演没过'])) }];
    await openConfirm();
    fireEvent.click(btn(dialog(), '确认')!);
    await settle();
    expect(startCalls().map((c) => ({ path: c.path, body: c.body, timeout: c.timeout }))).toEqual([{ path: START_PATH, body: {}, timeout: 15 }]);
    expect(dialog(), '确认后 Dialog 不关（合同 v2：作业卡与结果块都显示在 Dialog 内）').not.toBeNull();
    // 作业卡的三条断言放在推进计时器之前：照 jobStore「先查一次（0 毫秒）、之后每秒一次」写的话，tick(0) 就吃掉终态回话；
    // 此刻（确认的回应已到、计时器还没走）作业还是 queued，先查一次与一秒后才查两种节奏下都成立。
    expect(text(dialog()!.querySelector('.jc-title')), '作业卡标题').toBe(@CARD_TITLE@);
    expect(dialog()!.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(@CARD_PROGRESS@);
    expect(entry(), '在跑时按钮不显示，由作业卡占位').toBeUndefined();
    await tick(0);
    await tick(1000);
    const shown = text(dialog());
    for (const want of [@CANNOT_LAND@, '合并', '合同检查没过', '发布门禁没过', 'src/a.ts', 'src/b.ts', ...@RESULT_LABELS@]) {
      expect(shown, `结果块应有「${want}」`).toContain(want);
    }
    // 中文没有词边界，「不能落地」里就含着「能落地」，整段的子串否定在任何实现上都红：只否掉前面不带「不」的「能落地」。
    const bareCanLand = shown.split(@CAN_LAND@).slice(0, -1).filter((head) => !head.endsWith('不'));
    expect(bareCanLand, '结论行是「不能落地」，不另出一处「能落地」').toEqual([]);
    expect(shown, '退出 1 带预览不是失败').not.toContain(@CARD_FAILED@);
    expect(shown, '退出 1 带预览不显示内核报错').not.toContain('内核报错（退出码 1）');
    expect(dialog()!.querySelector('[role="progressbar"]'), '终态后 Dialog 内换成结果块，作业卡不再渲染').toBeNull();
    const t = table();
    expect(t, '检查表 aria-label「预演检查」').not.toBeNull();
    expect(Array.from(t!.querySelectorAll('th')).map(text), '五列表头逐字').toEqual(@TABLE_HEADS@);
    const rows = Array.from(t!.querySelectorAll('tbody tr')) as HTMLTableRowElement[];
    expect(rows.length, '两项检查两行').toBe(2);
    const cells = (row: Element) => Array.from(row.querySelectorAll('td')).map(text);
    expect(cells(rows[0]!)).toEqual(['contract', '是', 'failed', '12 秒', '否']);
    expect(cells(rows[1]!)).toEqual(['lint', '否', 'passed', '—', '是']);
    expect(rows[1]!.querySelectorAll('td')[4]!.getAttribute('title'), '沿用来源放进该格的 title').toBe('T099/attempt-003');
    expect(rows[0]!.querySelectorAll('td')[4]!.getAttribute('title'), '没沿用时 title 为空').not.toBe('T099/attempt-003');
    expect(entry(), '终态后按钮回来').toBeDefined();
    expect(startCalls().length, '界面不自动重发').toBe(1);
  });

  it('ok 为真：结果块「能落地」「快进」与检查表；没有「没过的原因」「冲突文件」两节；也不出现失败块', async () => {
    polls = [{ status: 200, body: jobOf('succeeded', envOf(preview(true), 0)) }];
    await openConfirm();
    await confirm();
    await tick(1000);
    const shown = text(dialog());
    expect(shown).toContain(@CAN_LAND@);
    expect(shown).toContain('快进');
    expect(table()).not.toBeNull();
    expect(shown).not.toContain('没过的原因');
    expect(shown).not.toContain('冲突文件');
    expect(shown).not.toContain(@CARD_FAILED@);
    expect(entry()).toBeDefined();
  });

  it('hub 的两种拒绝与「已集成」：失败块照内核原文显示，不渲染成结果块', async () => {
    for (const line of [...@HUB@, 'ERROR: attempt 已集成（ref ' + SHA + '）']) {
      cleanup();
      resetIntegrateStoreForTests();
      polls = [{ status: 200, body: jobOf('failed', envOf(null, 3, [line])) }];
      await openConfirm();
      await confirm();
      await tick(1000);
      const shown = text(dialog());
      expect(shown).toContain(@CARD_FAILED@);
      expect(shown, '内核原文').toContain(line);
      expect(shown).not.toContain(@CAN_LAND@);
      expect(shown).not.toContain(@CANNOT_LAND@);
      expect(table()).toBeNull();
    }
  });

  it('创建时 409 / 503 的服务原话显示在 Dialog 内；超时「超时（超过 10800 秒），已停止」；取消走既有取消路由、终态「已取消」、按钮回来', async () => {
    for (const [status, line] of [[409, @CONFLICT@], [503, @BUSY@]] as Array<[number, string]>) {
      cleanup();
      resetIntegrateStoreForTests();
      startReply = { status, body: envOf(null, null, ['ERROR: ' + line]) };
      await openConfirm();
      fireEvent.click(btn(dialog(), '确认')!);
      await settle();
      expect(text(dialog()), `创建回 ${status}：服务原话显示在 Dialog 内`).toContain(line);
    }
    cleanup();
    resetIntegrateStoreForTests();
    // 上面那段循环把创建响应留在 503：超时与取消两段都要先建成作业，创建响应先复位回 beforeEach 的 201，再排轮询的回话
    startReply = { status: 201, body: jobOf('queued', null) };
    polls = [{ status: 200, body: jobOf('timed_out', null) }];
    await openConfirm();
    await confirm();
    await tick(1000);
    expect(text(dialog())).toContain(@CARD_TIMEOUT@);
    expect(entry()).toBeDefined();
    cleanup();
    resetIntegrateStoreForTests();
    await openConfirm();
    await confirm();
    fireEvent.click(btn(dialog()!.querySelector('.jc') ?? dialog(), '取消')!);
    await settle();
    expect(cancelCalls().some((c) => JSON.stringify(c.body) === '{}'), '取消走 POST /api/v1/jobs/<id>/cancel').toBe(true);
    polls = [{ status: 200, body: jobOf('cancelled', null) }];
    await tick(1000);
    expect(text(dialog())).toContain('已取消');
    expect(entry(), '终态后按钮回来').toBeDefined();
  });

  it('夹具模式（#/tasks/status-live-json/attempt-001?mock=data）：确认后走桩，结果块「能落地」「快进」与检查表', async () => {
    setLiveClientForTests(undefined);
    window.location.hash = '#/tasks/status-live-json/attempt-001?mock=data';
    mount('PASS');
    await settle();
    expect(entry()).toBeDefined();
    fireEvent.click(entry()!);
    await settle();
    fireEvent.click(btn(dialog(), '确认')!);
    await settle();
    // 桩要查几次才落定、首查在 0 毫秒还是一秒后，合同都没钉：一秒一秒推进，到检查表出现为止（最多 12 秒假时间）
    for (let i = 0; i < 12 && table() === null; i += 1) await tick(1000);
    const shown = text(dialog());
    expect(dialog(), '确认后 Dialog 不关').not.toBeNull();
    expect(shown).toContain(@CAN_LAND@);
    expect(shown).toContain('快进');
    expect(table()).not.toBeNull();
  });
});
'''

# ---------------------------------------------------------------------------
# 会话级夹具：Vitest 探针（照 t094 / t095 门禁的写法；候选里还没有本片的标记时不调 npm、不起 vitest）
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
    (SERVICE_REL, "INTEGRATE_PREVIEW_ARGV"),
    (API_REL, "startIntegratePreviewJob"),
    (ACTION_REL, ENTRY),
)


def t100_marker_present():
    marks = {}
    for rel, token in MARKS:
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and token in strip_ts_comments(_read(path))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 ts 与 desktop/web；依赖一个字节都不许动）
WATCHED = ("ts/package.json", "ts/bun.lock", "desktop/web/package.json", "desktop/web/package-lock.json")

# G01 的超时是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "npm ci --offline": 200, "probe": 180}

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀，落在哪一套工具链里）
PROBES = {
    "service": ("VITEST_PROBE_SERVICE", PROBE_FILL_SERVICE, ".test.ts", "ts"),
    "web": ("VITEST_PROBE_WEB", PROBE_FILL_WEB, ".test.tsx", "web"),
}


def probe_source(key):
    """探针源码（合同文案占位已换成 JSON 字面量）。"""
    source_name, fill, _, _ = PROBES[key]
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


def _run_service_probe(pipe, node, env, deadline):
    """服务探针落在 ts/packages/ui/test/ 下（合 ts 的 vitest include），cwd 是 ts；依赖不齐就不跑（装依赖是合同 S01 的事）。"""
    vitest = TS / "node_modules" / "vitest" / "vitest.mjs"
    if not vitest.is_file():
        pipe.skipped["service"] = "ts/node_modules/vitest/vitest.mjs 不在：先在 ts 下跑 bun install --frozen-lockfile（合同 S01）"
        return
    name = f"t100-gate-probe-{uuid.uuid4().hex[:12]}.test.ts"
    path = TS / "packages" / "ui" / "test" / name
    _write_and_run(pipe, "service", [node, str(vitest), "run", f"packages/ui/test/{name}", "--maxWorkers=1", "--minWorkers=1"],
                   TS, env, deadline, path)


def _run_web_probe(pipe, node, env, deadline):
    """前端探针落在 desktop/web/gate-probe/ 下（合 vite.config.ts 的 test.include），cwd 是 desktop/web；
    依赖不在才跑 npm ci（含 --offline 兜底）。"""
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
    name = f"probe-{uuid.uuid4().hex[:12]}-t100-web.test.tsx"
    _write_and_run(pipe, "web", [npm, "test", "--", f"gate-probe/{name}"], WEB, env, deadline, probe_dir / name)
    try:
        probe_dir.rmdir()
    except OSError:
        pass
    if probe_dir.exists():
        pipe.leftovers.append(str(probe_dir))


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file() or not (TS / "package.json").is_file():
        pipe.reason = "ts/package.json 或 desktop/web/package.json 不存在，未起 vitest"
        return pipe
    present, marks = t100_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T100 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 integrateroutes.ts 的 INTEGRATE_PREVIEW_ARGV、api.ts 的 startIntegratePreviewJob 与 IntegratePreviewAction.tsx 的「集成预演…」"
                       "都放进去之后，流水线才会运行服务探针与前端探针")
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
        _run_service_probe(pipe, node, env, deadline)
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
    """Q1 / V01、V03 的机械判据：依赖在位（web 不在就 npm ci，含 --offline 兜底）之后两份探针都跑了；
    依赖清单与锁文件一个字节没动；探针文件没有留下。"""
    assert pipeline.ran, pipeline.reason
    for label, step in pipeline.steps.items():
        if label.startswith("npm ci"):
            assert step.code == 0, f"{label} 退出码 {step.code}：{step.tail}"
    assert pipeline.watched_before == pipeline.watched_after, "流水线不许改动 ts 与 desktop/web 的 package.json、锁文件"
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


def test_d01_service_probe(pipeline):
    """D01–D06 / 合同「服务」一节：服务探针——登记表逐字、时限 10800；路由的名字、方法、路径、不标 public；四类 400 不起子进程不建作业；
    argv 逐字、timeouts 可覆盖、201 八键；409 按 attempt 判、不同 attempt 不挡；两个 503 带 retry-after: 2；退出 1 带预览落 failed/exit 且 data 照投影
    （19 键、checks 7 键、checks_reused 两键）；退出 3 两种与退出 2 的 messages 是内核原文、data 为 null；invalid-json、超时、取消、三种服务信封；
    投影拦下多出的键、log 只是路径串。"""
    assert_probe_ok(pipeline, "service")


def test_d02_web_probe(pipeline):
    """D09–D12 / 合同「界面」一节：前端探针——「集成预演…」只在 PASS 与 ACCEPTED_WITH_EXCEPTION，位置在元信息之后、下一步之前；确认框标题与两行逐字、
    取消在确认之前、确认前不发请求；确认后 Dialog 不关、起作业（路径、正文 {}、时限 15），作业卡在 Dialog 内占位；退出 1 带预览显示结果块（不能落地、合并、原因、冲突、
    五列检查表、沿用来源放 title）而不显示「集成预演失败」「内核报错（退出码 1）」；ok 为真「能落地」「快进」；hub 两种拒绝照原文；409/503 的原话在 Dialog 内、超时、取消；
    夹具模式走桩。"""
    assert_probe_ok(pipeline, "web")

