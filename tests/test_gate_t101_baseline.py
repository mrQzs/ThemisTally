# -*- coding: utf-8 -*-
"""T101 战前门禁：站主操作台解卡的界面（片 B）——七端页主任务行的第三枚按钮「重新核验…」与它的对话框。

合同 t101-desktop-hub-unstick-ui.v2（基线 6c6ac88）。点开对话框自动走内核预览（要核验哪个 attempt 由内核定，
界面不自己判），预览成功才可确认；确认正文逐字只有 {confirmation}；作业 kind 是 hub-recheck、时限 10800 秒、按任务号
分槽，关框照跑、重开接着显示；[再核验一次] 与 [重新预览] 先清该任务号这一个槽（store 的 clearRecheckJob）再自动重新预览；
终态四种说法（核验通过 / 核验没过 / 稍后再试 / 请重新预览）；建作业的三个 409 按服务
messages 原文显示；字段值是 <redacted> 时按未知处理、显示成「—」。

基线上 api.ts 没有 previewHubRecheck 等五个函数、hub-logic.ts 没有四个纯函数、mock/hub-recheck.ts、jobs/hubRecheckStore.ts、
writes/HubRecheckDialog.tsx、writes/hub-recheck-dialog.css 与五份包内测试都不存在，hub-StatusView.tsx 没有第三枚按钮，
所以失败落在「文件不存在 / 记号不在」这类断言上，不是收集失败：模块级只导入标准库，仓库文件的读取与探针的运行都发生在
用例函数里；被测的新模块只在 Vitest 探针源码里（运行时才落地）import。

结构：
- 静态断言（``test_s*``，不用流水线）：api.ts 数据层（S01）；hub-logic.ts 纯函数（S02）；JobCard 与 mock/jobs.ts（S03）；
  新文件：夹具、作业库、对话框与样式（S04）；hub-StatusView.tsx 接线（S05）；执行端的五份测试与 t100 的两行推代（S06）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：前端探针落在 ``desktop/web/gate-probe/`` 下跑。
  候选里没有本片的标记时不调 npm、不起 vitest。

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
WEB = REPO_ROOT / "desktop" / "web"

API_REL = "desktop/web/src/api.ts"
LOGIC_REL = "desktop/web/src/pages/readonly1/hub-logic.ts"
VIEW_REL = "desktop/web/src/pages/readonly1/hub-StatusView.tsx"
CARD_REL = "desktop/web/src/jobs/JobCard.tsx"
MOCK_JOBS_REL = "desktop/web/src/mock/jobs.ts"
MOCK_REL = "desktop/web/src/mock/hub-recheck.ts"
STORE_REL = "desktop/web/src/jobs/hubRecheckStore.ts"
DIALOG_REL = "desktop/web/src/writes/HubRecheckDialog.tsx"
CSS_REL = "desktop/web/src/writes/hub-recheck-dialog.css"
T100_GATE_REL = "tests/test_gate_t100_baseline.py"

EXECUTOR_TESTS = (
    "desktop/web/tests/hub-recheck-api.test.ts",
    "desktop/web/tests/hub-recheck-logic.test.ts",
    "desktop/web/tests/hub-recheck-store.test.ts",
    "desktop/web/tests/hub-recheck-dialog.test.tsx",
    "desktop/web/tests/hub-recheck-view.test.tsx",
)

# 合同钉死的界面文案（「…」是 U+2026）
ENTRY = "重新核验…"
ENTRY_LABEL_PREFIX = "重新核验 "
DIALOG_TITLE_PREFIX = "重新核验："
LOADING = "预览中…"
PREVIEW_LABELS = ("要核验的 attempt", "执行阶段", "attempt 状态", "执行端退出码", "接着被打断的那一次", "上次核验", "车道")
CONCLUSION_LABELS = ("核验退出码", "范围违规", "审计编号", "状态")
CONFIRM = "确认重新核验"
REPREVIEW = "重新预览"
AGAIN = "再核验一次"
PASSED = "核验通过"
FAILED_VERDICT = "核验没过"
RETRY = "稍后再试"
STALE = "预览之后 attempt 或主任务变了，请重新预览"
NO_REASON = "预览没有成功，内核没有给出原因，请重读七端与信箱核对"
UNKNOWN = "结果未知，请重读七端与信箱核对"
CARD_FAILED = "重新核验失败"
CARD_PROGRESS = "重新核验进行中"
CARD_TIMEOUT = "超时（超过 10800 秒），已停止"
DASH = "—"
# 纯函数的取值（合同第 1、4 节）
LOGIC_WORDS = ("是", "否", "没核验过", "通过", "没过", "不进重活车道", "要进重活车道", "占着", RETRY, STALE)

# 服务与夹具的原文（带服务自带的 ERROR: 前缀）
E409_EXPIRED = "ERROR: 确认号无效、已过期或已用过：请重新预览"
E409_STALE = "ERROR: 确认号与这次请求的参数不符：请重新预览"
E409_RUNNING = "ERROR: 这个主任务已经有一个重新核验在跑"
E503_BUSY = "ERROR: 服务繁忙，请稍后重试"
KERNEL_REFUSE = "ERROR: 只有执行阶段判为失败、attempt 目录还在时，或者执行被打断、停在 assigned 时，才能重新核验"
MOCK_CONFIRMATION = "cf-hub-recheck-0123456789abcdefghijklmnopqrs"
MOCK_NO_JOB = "ERROR: 没有这个作业"
MOCK_ENDED = "ERROR: 作业已经结束"
EXIT3_LINE = "ERROR: T071 的执行端正在办：等它交付再重新核验（这时确认会被拒绝，稍后再试）"
EXIT2_LINE = "ERROR: 这个主任务现在不能重新核验"
AUDIT = "aud-hub-recheck-0123456789abcdef0123456789abcdef"

JOB_SECONDS = 10800
PREVIEW_PATH = "/api/v1/preview"
START_PATH = "/api/v1/hub/tasks/T071/recheck"
KIND = "hub-recheck"

WEB_JOB_KINDS = ("runtime-scan", "runtime-probe", "models", "doctor", "doctor-record", "smoke")

#: 合同 gate_compat：旧门禁 t100 的两行推代（逐字；比对时去空白、单引号当双引号）
T100_COMPAT = (
    'if re.search(r"kindFailedEnvelope\\s*\\(\\s*kind\\s*:\\s*JobKind\\s*\\|\\s*[\'\\"]integrate-preview[\'\\"](\\s*\\|\\s*[\'\\"]hub-recheck[\'\\"])?\\s*,", strip_ts_comments(read_rel(MOCK_JOBS_REL))) is None:',
    "problems.append(\"desktop/web/src/mock/jobs.ts 的 kindFailedEnvelope 参数类型应放宽成 JobKind | 'integrate-preview' | 'hub-recheck'（合同只许改这一行）\")",
)

ASSUMPTIONS = (
    "预览成功时 footer「只有一枚 primary 确认重新核验」按 footer 里的按钮文字恰好是 [确认重新核验] 判（Dialog 头部的关闭钮不在 footer 里）",
    "关框用 Dialog 头部的关闭钮（aria-label「关闭（Esc）」）；finished 为真时视图 reload 一次并把焦点落到那一行的任务号按钮，作业还在跑时关框不 reload",
    "作业库首查在 0 毫秒还是一秒后合同没钉：探针 tick(0)、tick(1000) 之后一秒一秒推进到进度条消失为止（最多 12 秒假时间）",
    "hubRecheckVerdictText 只收结果：check_ok 为真「核验通过」、为假「核验没过」、null 或结果为 null「—」（作业的 state 与 exit_code 由对话框判）",
    "预览请求的时限是 api.ts 既有的 PREVIEW_TIMEOUT_SECONDS（数字），不钉具体秒数；建作业时限钉 15",
    "流水线只跑本门禁的一份前端探针；G01 的 600 秒里预算压在 570 秒以内",
    "清槽之后没建新作业就关框时 onClose 的 finished 取真还是假，合同没写（那时槽里已没有作业）：探针不在这一步断言 reload 次数",
    "clearRecheckJob 的函数体静态查不到三个 api 调用就算「不发请求」（界面上没有带着在跑的作业点这两枚按钮的路径，行为上测不到）",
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


def _find_any(text, forms):
    """forms 里最早出现的位置（都没有给 -1）。"""
    found = [at for at in (text.find(form) for form in forms) if at >= 0]
    return min(found) if found else -1


def _jsx_tag(flat, start):
    """flat 里从 start（某个 <名字 处）起到这个标签收尾的 > 之前的一段；花括号里的 > 不算。"""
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
                          code.find("\nconst ", start + 1), code.find("\ninterface ", start + 1)) if at >= 0]
    return code[start:min(ends) if ends else len(code)]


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


def _value_imports(code, module):
    """code 里从 module 的运行时（值）导入：import { … } from '<module>'，花括号里的名字不全是 `type X`（`import type {` 不算）。"""
    found = []
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module) + r"['\"]", code):
        names = [part.strip() for part in m.group(1).split(",") if part.strip()]
        if names and not all(re.match(r"type\b", name) for name in names):
            found.append(m.group(0))
    return found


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


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_api_data_layer():
    """S01 / D03、D08（数据层，源码层）：api.ts 文件头「14 个读函数」不动；export type JobKind 六项一字不动（不加 hub-recheck）；
    JobView.kind 与 toJobView 的 cast 放宽成 JobKind | 'integrate-preview' | 'hub-recheck'；末尾追加三个类型（字段照合同）
    与五个 export function（不写 export async function）；预览打 /api/v1/preview、正文 { action: 'hub.recheck', args: { task } }（不带 attempt）、
    时限 PREVIEW_TIMEOUT_SECONDS；建作业打 /api/v1/hub/tasks/<task>/recheck、正文逐字 { confirmation }、时限 15、201 才建成；
    查询与取消的真实分支转给 getJob / cancelJob，夹具分支转 mock/hub-recheck.ts；解析点到八个键；<redacted> 当未知；
    不出现联网词。请求与宽容解析的行为由前端探针核对。"""
    text = read_rel(API_REL)
    api = strip_ts_comments(text)
    api_flat = _flat(api)
    problems = []
    if "14个读函数" not in _flat(text.split("\n", 1)[0]):
        problems.append("api.ts 文件头的「14 个读函数」不动")
    kind_decl = re.search(r"export\s+type\s+JobKind\s*=\s*([^;]*);", api)
    if kind_decl is None:
        problems.append("api.ts 的 export type JobKind 应还在（六项一字不动）")
    else:
        for item in WEB_JOB_KINDS:
            if not re.search(r"['\"]" + re.escape(item) + r"['\"]", kind_decl.group(1)):
                problems.append(f"api.ts 的 export type JobKind 六项应一字不动：缺 '{item}'")
        if "hub-recheck" in kind_decl.group(1) or "integrate-preview" in kind_decl.group(1):
            problems.append("api.ts 的 export type JobKind 不许加 'hub-recheck'（只放宽 JobView.kind）")
        if not re.search(r"['\"]doctor-record['\"]\s*\|\s*['\"]smoke['\"]\s*$", kind_decl.group(1)):
            problems.append("api.ts 的 export type JobKind 仍应以 'doctor-record' | 'smoke' 结尾（t094 钉着）")
    relaxed = r"JobKind\s*\|\s*['\"]integrate-preview['\"]\s*\|\s*['\"]hub-recheck['\"]"
    if re.search(r"kind:\s*" + relaxed, api) is None:
        problems.append("JobView.kind 应放宽成 JobKind | 'integrate-preview' | 'hub-recheck'")
    if re.search(r"row\.kind\s+as\s+" + relaxed, api) is None:
        problems.append("toJobView 里 kind 的 cast 应放宽成 JobKind | 'integrate-preview' | 'hub-recheck'")
    if re.search(r"export\s+async\s+function", api) is not None:
        problems.append("api.ts 不许 export async function（t088 钉着；新段落一律 export function）")
    for name, fields, nested in (
        ("HubRecheckPreview", (("task_id", "string"), ("attempt", "string"), ("stage", "string | null"), ("interrupted", "boolean | null"),
                               ("attempt_state", "string | null"), ("run_exit", "number | null"), ("last_check", None), ("heavy_lane", "boolean | null"),
                               ("lane_holder", "string | null")),
         (("check_ok", "boolean | null"), ("check_exit", "number | null"), ("status", "string | null"), ("scope_violations", "number | null"))),
        ("HubRecheckPreviewData", (("preview", "HubRecheckPreview"), ("notes", "string[]"), ("confirmation", "string")), ()),
        ("HubRecheckResult", (("task_id", "string | null"), ("attempt", "string | null"), ("check_ok", "boolean | null"), ("status", "string | null"),
                              ("check_exit", "number | null"), ("scope_violations", "number | null"), ("audit", "string | null"), ("notes", "string[]")), ()),
    ):
        decl = _type_decl(api, name)
        if not decl:
            problems.append(f"api.ts 应导出类型 export interface {name}")
            continue
        body = _flat(_braced_body(api, decl.group(0)) or "")
        for field, kind in fields:
            if kind is None:
                if not re.search(field + r"\??:[^;]*\|null", body):
                    problems.append(f"{name} 里应有字段 {field}（可空）")
            elif not _field_in(body, field, kind):
                problems.append(f"{name} 里应有字段 {field}: {kind}（可空的按可空收）")
        for field, kind in nested:
            if not _field_in(body, field, kind):
                problems.append(f"{name}.last_check 里应有字段 {field}: {kind}")
    for sig in ("exportfunctionpreviewHubRecheck(task:string):Promise<HttpReply<HubRecheckPreviewData>>",
                "exportfunctionstartHubRecheckJob(task:string,confirmation:string):Promise<HttpReply<JobView>>",
                "exportfunctiongetHubRecheckJob(id:string):Promise<HttpReply<JobView>>",
                "exportfunctioncancelHubRecheckJob(id:string):Promise<HttpReply<JobView>>",
                "exportfunctionparseHubRecheckResult(data:unknown):HubRecheckResult|null"):
        if sig not in api_flat:
            problems.append(f"api.ts 应导出 {sig}")
    body = _flat(_fn_region(api, "function previewHubRecheck("))
    if not _ordered(body, ['"/api/v1/preview"', ',{action:"hub.recheck",args:{task}}', ",PREVIEW_TIMEOUT_SECONDS)"]):
        problems.append("previewHubRecheck 的真实分支应 client.post<unknown>('/api/v1/preview', { action: 'hub.recheck', args: { task } }, PREVIEW_TIMEOUT_SECONDS)（args 只有 task，不带 attempt）")
    if "mockPreviewHubRecheck(task)" not in body:
        problems.append("previewHubRecheck 的夹具分支应转给 mockPreviewHubRecheck(task)")
    body = _flat(_fn_region(api, "function startHubRecheckJob("))
    if not _ordered(body, ['"/api/v1/hub/tasks/"+encodeURIComponent(task)+"/recheck"', ",{confirmation},15)"]):
        problems.append("startHubRecheckJob 的真实分支应 postRaw<unknown>('/api/v1/hub/tasks/' + encodeURIComponent(task) + '/recheck', { confirmation }, 15)（正文逐字只有 { confirmation }）")
    for piece in ("201", "toJobView(", "mockStartHubRecheckJob(task,confirmation)"):
        if piece not in body:
            problems.append(f"startHubRecheckJob 里看不到 {piece}")
    for name, real, mock in (("getHubRecheckJob", "getJob(id)", "mockGetHubRecheckJob(id)"),
                             ("cancelHubRecheckJob", "cancelJob(id)", "mockCancelHubRecheckJob(id)")):
        body = _flat(_fn_region(api, "function " + name + "("))
        for piece in (real, mock):
            if piece not in body:
                problems.append(f"{name} 里看不到 {piece}（真实分支转给既有的 {real}，夹具分支转 {mock}）")
    body = _flat(_fn_region(api, "function parseHubRecheckResult("))
    for key in ("task_id", "attempt", "check_ok", "status", "check_exit", "scope_violations", "audit", "notes"):
        if not re.search(r"['\"]" + key + r"['\"]", body):
            problems.append(f"parseHubRecheckResult 应点到键 {key}")
    if "<redacted>" not in body:
        problems.append("parseHubRecheckResult 应把字符串 <redacted> 当未知（null）")
    problems += scan_forbidden(text, "api.ts")
    fail_if(problems, "api.ts 数据层（D03、D08）")


def test_s02_hub_logic_pure_functions():
    """S02 / D05、D07（纯函数，源码层）：hub-logic.ts 追加 HUB_RECHECK_TIMEOUT_SECONDS = 10800 与四个 export function（签名照合同）；
    对 ../../api 只 import type；新函数不碰 DOM、不引计时器；全文不出现「重新读取」与联网词；第 2、4 节的文案逐字在文件里。
    逐值由前端探针核对。"""
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if re.search(r"export\s+const\s+HUB_RECHECK_TIMEOUT_SECONDS\s*=\s*10800\s*;", code) is None:
        problems.append("hub-logic.ts 应导出 export const HUB_RECHECK_TIMEOUT_SECONDS = 10800;")
    for sig in ("exportfunctionhubRecheckPreviewRows(preview:HubRecheckPreview):{label:string;value:string}[]",
                "exportfunctionhubRecheckConclusionRows(result:HubRecheckResult):{label:string;value:string}[]",
                "exportfunctionhubRecheckVerdictText(result:HubRecheckResult|null):string",
                "exportfunctionhubRecheckExitHint(exitCode:number|null):string|null"):
        if sig not in flat:
            problems.append(f"hub-logic.ts 应导出 {sig}")
    for head in ("export function hubRecheckPreviewRows(", "export function hubRecheckConclusionRows(",
                 "export function hubRecheckVerdictText(", "export function hubRecheckExitHint("):
        region = _fn_region(code, head)
        if region and re.search(r"\b(?:document|window|setTimeout|setInterval)\b", region) is not None:
            problems.append(f"{head[:-1]} 是纯函数：不碰 DOM、不引计时器")
    if _value_imports(code, "../../api"):
        problems.append("hub-logic.ts 对 ../../api 只做类型导入（import type）")
    if "重新读取" in text:
        problems.append("hub-logic.ts 不出现「重新读取」（一律写「重读」）")
    for word in PREVIEW_LABELS + CONCLUSION_LABELS + LOGIC_WORDS + (PASSED, FAILED_VERDICT, DASH):
        if _flat(word) not in flat:
            problems.append(f"合同钉死的文案要逐字出现在 hub-logic.ts 里：{word}")
    problems += scan_forbidden(text, "hub-logic.ts")
    fail_if(problems, "hub-logic.ts 纯函数（D05、D07）")


def test_s03_job_card_and_mock_jobs():
    """S03 / D09、D10（作业卡，源码层）：JobCard 的失败标题「重新核验失败」、进度条「重新核验进行中」、kind 放宽成含 'hub-recheck'；
    时限表不加 hub-recheck（时限由 timeoutSeconds 给）；既有七项一字不动；样式表仍只引 './job-card.css'。
    mock/jobs.ts 的 kindFailedEnvelope 参数类型放宽成 JobKind | 'integrate-preview' | 'hub-recheck'（合同只许改这一行）。"""
    card = strip_ts_comments(read_rel(CARD_REL))
    problems = []
    for token in (r"['\"]hub-recheck['\"]:\s*['\"]" + CARD_FAILED + r"['\"]", r"['\"]hub-recheck['\"]:\s*['\"]" + CARD_PROGRESS + r"['\"]",
                  r"kind\?:\s*JobKind\s*\|\s*['\"]integrate-preview['\"]\s*\|\s*['\"]hub-recheck['\"]"):
        if re.search(token, card) is None:
            problems.append(f"JobCard.tsx 里看不到 {token}")
    for kind in WEB_JOB_KINDS + ("integrate-preview",):
        if len(re.findall(r"['\"]?" + re.escape(kind) + r"['\"]?\s*:", card)) < 2:
            problems.append(f"JobCard 两张标签表里既有的 {kind} 两项应在位")
    table = re.search(r"JOB_TIMEOUT_SECONDS[^=]*=\s*\{[^}]*\}", card)
    if table is not None and "hub-recheck" in table.group(0):
        problems.append("JobCard 的时限表不加 hub-recheck（时限由组件经 timeoutSeconds 给）")
    if re.findall(r"import\s*['\"]([^'\"]+\.css)['\"]", card) != ["./job-card.css"]:
        problems.append("JobCard.tsx 的样式表仍只引 './job-card.css'")
    jobs = strip_ts_comments(read_rel(MOCK_JOBS_REL))
    if re.search(r"kindFailedEnvelope\s*\(\s*kind\s*:\s*JobKind\s*\|\s*['\"]integrate-preview['\"]\s*\|\s*['\"]hub-recheck['\"]\s*,", jobs) is None:
        problems.append("desktop/web/src/mock/jobs.ts 的 kindFailedEnvelope 参数类型应放宽成 JobKind | 'integrate-preview' | 'hub-recheck'（合同只许改这一行）")
    fail_if(problems, "JobCard 与 mock/jobs.ts（D09、D10）")


def test_s04_new_files_mock_store_dialog_css():
    """S04 / D04、D05、D07、D12（新文件，源码层）：mock/hub-recheck.ts 导出四个桩函数、对 ../api 只 import type、不用计时器、不引 JSON，
    预览两档与建作业四档、终态各档的原文逐字在；jobs/hubRecheckStore.ts 导出 startRecheckJob / useRecheckJob / clearRecheckJob / resetRecheckStoreForTests，
    运行时从 ../api 引 startHubRecheckJob、getHubRecheckJob、cancelHubRecheckJob，轮询用 setTimeout 链（不用 setInterval）；clearRecheckJob 的函数体不发请求；
    writes/HubRecheckDialog.tsx 导出 HubRecheckDialog({ task, onClose })、自己 import ./hub-recheck-dialog.css、运行时引 JobCard、
    store 的函数（含 clearRecheckJob）与 hub-logic 的纯函数，对话框的逐字文案在，JobCard 传 kind=hub-recheck、timeoutSeconds=10800、suppressFailure；
    hub-recheck-dialog.css 类名统一 hr- 前缀、只用 --tt-* 令牌、不写十六进制与颜色函数、不出现 transparent / none / inherit / currentcolor，
    0 与 1px 外的 px 字面量所在行带出处注释。行为由前端探针核对。"""
    problems = []
    mock_text = need_file(MOCK_REL)
    mock_flat = _flat(strip_ts_comments(mock_text))
    for sig in ("exportfunctionmockPreviewHubRecheck(task:string)", "exportfunctionmockStartHubRecheckJob(task:string,confirmation:string)",
                "exportfunctionmockGetHubRecheckJob(id:string)", "exportfunctionmockCancelHubRecheckJob(id:string)"):
        if sig not in mock_flat:
            problems.append(f"src/mock/hub-recheck.ts 应导出 {sig}")
    mock_code = strip_ts_comments(mock_text)
    if re.search(r"import\s+['\"]\.\./api['\"]", mock_code) is not None or _value_imports(mock_code, "../api"):
        problems.append("src/mock/hub-recheck.ts 对 ../api 只做类型导入（import type），不做运行时导入")
    if re.search(r"\b(?:setTimeout|setInterval)\b", mock_code) is not None:
        problems.append("src/mock/hub-recheck.ts 不用计时器（按查询次数推进）")
    if re.search(r"['\"][^'\"]*\.json['\"]", mock_text) is not None:
        problems.append("src/mock/hub-recheck.ts 不引 JSON")
    for word in (MOCK_CONFIRMATION, KERNEL_REFUSE, E409_EXPIRED, E409_STALE, E409_RUNNING, E503_BUSY, MOCK_NO_JOB, MOCK_ENDED,
                 EXIT3_LINE, EXIT2_LINE, AUDIT):
        if _flat(word) not in mock_flat:
            problems.append(f"src/mock/hub-recheck.ts 里应逐字出现：{word}")
    for token in ('"T071"', '"T072"', '"attempt-002"', '"5-exec"', "mock-hub-recheck-", "writeScenario", '"expired"', '"stale"', '"hub-running"',
                  '"busy"', '"exit1"', '"exit2"', '"exit3"', '"timeout"', "timed_out", "cancelled", "succeeded", "failed", "201", "409", "503", "404"):
        if token not in mock_flat:
            problems.append(f"src/mock/hub-recheck.ts 里看不到 {token}")
    store_code = strip_ts_comments(need_file(STORE_REL))
    store_flat = _flat(store_code)
    for sig in ("exportfunctionstartRecheckJob(task:string,confirmation:string,request?:()=>Promise<HttpReply<JobView>>):Promise<JobView|null>",
                "exportfunctionclearRecheckJob(task:string):void",
                "exportfunctionresetRecheckStoreForTests():void"):
        if sig not in store_flat:
            problems.append(f"src/jobs/hubRecheckStore.ts 应导出 {sig}")
    clear_fn = _fn_region(store_code, "export function clearRecheckJob(")
    for call in ("cancelHubRecheckJob(", "getHubRecheckJob(", "startHubRecheckJob("):
        if call in clear_fn:
            problems.append(f"clearRecheckJob 只清该任务号这一个槽、不发任何请求：函数体里不应调用 {call}")
    hook = re.search(r"export\s+function\s+useRecheckJob\s*\(\s*task\s*:\s*string\s*\)\s*:\s*\{[^}]*\}", store_code)
    if hook is None:
        problems.append("src/jobs/hubRecheckStore.ts 应导出 useRecheckJob(task: string): { job; elapsedSeconds; createError; creating; cancel }")
    else:
        for key in ("job", "elapsedSeconds", "createError", "creating", "cancel"):
            if not re.search(r"\b" + key + r"\b", hook.group(0)):
                problems.append(f"useRecheckJob 的返回类型里应有 {key}")
    for name in ("startHubRecheckJob", "getHubRecheckJob", "cancelHubRecheckJob"):
        if re.search(r"import\s*\{[^}]*\b" + name + r"\b[^}]*\}\s*from\s*['\"]\.\./api['\"]", store_code) is None:
            problems.append(f"src/jobs/hubRecheckStore.ts 应从 ../api 运行时引入 {name}")
    if "setTimeout" not in store_code or "setInterval" in store_code:
        problems.append("src/jobs/hubRecheckStore.ts 的轮询应是 setTimeout 链（不用 setInterval）")
    dialog_text = need_file(DIALOG_REL)
    dialog_code = strip_ts_comments(dialog_text)
    dialog_flat = _flat(dialog_code)
    if "exportfunctionHubRecheckDialog({task,onClose}:{task:string;onClose:(finished:boolean)=>void})" not in dialog_flat:
        problems.append("writes/HubRecheckDialog.tsx 应导出 export function HubRecheckDialog({ task, onClose }: { task: string; onClose: (finished: boolean) => void })")
    for pattern, what in (
        (r"import\s*['\"]\./hub-recheck-dialog\.css['\"]\s*;", "HubRecheckDialog.tsx 应自己 import './hub-recheck-dialog.css'"),
        (r"import\s*\{[^}]*\bJobCard\b[^}]*\}\s*from\s*['\"]\.\./jobs/JobCard['\"]", "HubRecheckDialog.tsx 应从 '../jobs/JobCard' 运行时引 JobCard"),
        (r"import\s*\{[^}]*\}\s*from\s*['\"]\.\./jobs/hubRecheckStore['\"]", "HubRecheckDialog.tsx 应从 '../jobs/hubRecheckStore' 运行时引 store 的函数"),
        (r"import\s*\{[^}]*\}\s*from\s*['\"]\.\./pages/readonly1/hub-logic['\"]", "HubRecheckDialog.tsx 应从 '../pages/readonly1/hub-logic' 运行时引纯函数"),
    ):
        if re.search(pattern, dialog_code) is None:
            problems.append(what)
    if not any(re.search(r"(?<!type\s)clearRecheckJob\b", imp) for imp in _value_imports(dialog_code, "../jobs/hubRecheckStore")):
        problems.append("HubRecheckDialog.tsx 应从 '../jobs/hubRecheckStore' 运行时引 clearRecheckJob（写成 import type 或 type clearRecheckJob 的不算）")
    if "clearRecheckJob(task)" not in dialog_flat:
        problems.append("HubRecheckDialog.tsx 的 [再核验一次] / [重新预览] 应先调 clearRecheckJob(task) 清该任务号的槽，再自动重新预览")
    if "resetRecheckStoreForTests" in dialog_code:
        problems.append("HubRecheckDialog.tsx 不许调用 resetRecheckStoreForTests（它清所有槽；清槽只许用 clearRecheckJob(task)）")
    if not any(re.search(r"(?<!type\s)previewHubRecheck\b", imp) for imp in _value_imports(dialog_code, "../api")):
        problems.append("HubRecheckDialog.tsx 应从 '../api' 运行时引 previewHubRecheck（自动预览；写成 import type 或 type previewHubRecheck 的不算）")
    for word in ("`重新核验：${task}`", LOADING, CONFIRM, REPREVIEW, AGAIN, RETRY, STALE, NO_REASON, UNKNOWN, "suppressFailure"):
        if _flat(word) not in dialog_flat:
            problems.append(f"合同钉死的记号要逐字出现在 HubRecheckDialog.tsx 里：{word}")
    if not re.search(r"kind=(['\"]hub-recheck['\"]|\{['\"]hub-recheck['\"]\})", dialog_code):
        problems.append("HubRecheckDialog.tsx 给 JobCard 传 kind=hub-recheck")
    if not re.search(r"timeoutSeconds=\{(10800|HUB_RECHECK_TIMEOUT_SECONDS)\}", dialog_code):
        problems.append("HubRecheckDialog.tsx 给 JobCard 传 timeoutSeconds=10800（或 HUB_RECHECK_TIMEOUT_SECONDS）")
    if not re.search(r"重新核验 \$\{[^}]+\}/\$\{[^}]+\}", dialog_code):
        problems.append("作业卡标题应是「重新核验 <任务号>/<attempt>」")
    if "重新读取" in dialog_text:
        problems.append("HubRecheckDialog.tsx 不出现「重新读取」（一律写「重读」）")
    problems += scan_forbidden(dialog_text, "HubRecheckDialog.tsx")
    css_text = need_file(CSS_REL)
    css = strip_css_comments(css_text)
    if re.search(r"\.hr-[\w-]*\s*\{", css) is None:
        problems.append("hub-recheck-dialog.css 至少要有一条 .hr-… 类选择器的规则")
    stray = sorted({name for name in re.findall(r"\.([A-Za-z_][\w-]*)", css) if not name.startswith("hr-")})
    if stray:
        problems.append(f"hub-recheck-dialog.css 的类名统一 hr- 前缀，出现了别的类名：{stray[:10]}")
    if "var(--tt-" not in css:
        problems.append("hub-recheck-dialog.css 只用 --tt-* 令牌")
    keyword = re.search(r"\b(?:transparent|none|inherit|currentcolor)\b", css, re.I)
    if keyword is not None:
        problems.append(f"hub-recheck-dialog.css 不出现 {keyword.group(0)} 一类关键字")
    for line in css_text.splitlines():
        for m in re.finditer(r"(?<![\w.])(\d+(?:\.\d+)?)px", line):
            if m.group(1) not in ("0", "1") and "/*" not in line:
                problems.append(f"hub-recheck-dialog.css 的 {m.group(0)} 字面量所在行应带 /* 出处注释 */：{line.strip()[:60]}")
    problems += scan_forbidden(css_text, "hub-recheck-dialog.css")
    fail_if(problems, "新文件：夹具、作业库、对话框与样式（D04、D05、D07、D12）")


def test_s05_status_view_wiring():
    """S05 / D01、D11（视图接线，源码层）：hub-StatusView.tsx 的声明逐字不动；对 ../../api 仍只 import type；仍只 import ./hub-styles.css；
    运行时引 HubRecheckDialog；新增 recheckTask 状态与 {recheckTask !== null && <HubRecheckDialog task={recheckTask} onClose={closeRecheck} />}；
    .hub-task-ops 槽仍由 hubTaskActionsAllowed(task) 守着、不嵌套 span，[停止…] → [追加预算…] → [重新核验…] 的次序；
    新按钮 variant=ghost、size=sm、aria-label={`重新核验 ${taskNo}`}、Enter 停止冒泡；useCallback 不少于基线 10 个；
    不出现「重新读取」与联网词。位置、关框重读与焦点由前端探针核对。"""
    view_text = read_rel(VIEW_REL)
    view = strip_ts_comments(view_text)
    view_flat = _flat(view)
    problems = []
    decl = ("export function HubStatusView({ data, getLetters, getInbox, reload }: { data: HubStatusData; getLetters: HubLettersReader; "
            "getInbox: HubInboxReader; reload: () => Promise<void> })")
    if _flat(decl) not in view_flat:
        problems.append("hub-StatusView.tsx 的声明应逐字不动")
    if re.search(r"import\s+\{(?!type\b)[^}]*\}\s*from\s*['\"]\.\./\.\./api['\"]", view) is not None:
        problems.append("hub-StatusView.tsx 对 ../../api 只做类型导入（import type）")
    if re.findall(r"import\s*['\"]([^'\"]+\.css)['\"]", view) != ["./hub-styles.css"]:
        problems.append("hub-StatusView.tsx 仍只 import './hub-styles.css'（对话框样式由对话框自己引）")
    if re.search(r"import\s*\{\s*HubRecheckDialog\s*\}\s*from\s*['\"]\.\./\.\./writes/HubRecheckDialog['\"]", view) is None:
        problems.append("hub-StatusView.tsx 应以 import { HubRecheckDialog } from '../../writes/HubRecheckDialog' 运行时引入")
    for piece in ("const[recheckTask,setRecheckTask]=useState<string|null>(null);",
                  "{recheckTask!==null&&<HubRecheckDialogtask={recheckTask}onClose={closeRecheck}/>}"):
        if piece not in view_flat:
            problems.append(f"hub-StatusView.tsx 里看不到 {piece}")
    callbacks = len(re.findall(r"\buseCallback\s*\(", view))
    if callbacks < 10:
        problems.append(f"hub-StatusView.tsx 的 useCallback 不少于基线 10 个，实际 {callbacks}")
    if re.search(r"hubTaskActionsAllowed\(task\)&&\(?<spanclassName=\"hub-task-ops\">", view_flat) is None:
        problems.append(".hub-task-ops 槽仍应由 hubTaskActionsAllowed(task) 守着")
    slot_at = view_flat.find('className="hub-task-ops"')
    if slot_at >= 0:
        region = view_flat[slot_at:view_flat.find("</span>", slot_at)]
        if not _ordered(region, [">停止…</Button>", ">追加预算…</Button>", ">重新核验…</Button>"]):
            problems.append("槽内次序应是 [停止…] → [追加预算…] → [重新核验…]")
        if region.count("<span") != 0:
            problems.append(".hub-task-ops 槽内不嵌套 <span>")
    at = view_flat.find("aria-label={`重新核验${taskNo}`}")
    if at < 0:
        problems.append("新按钮的 aria-label 应是「重新核验 <任务号>」：aria-label={`重新核验 ${taskNo}`}")
    else:
        tag_start = view_flat.rfind("<Button", 0, at)
        tag = _jsx_tag(view_flat, tag_start)
        if 'variant="ghost"' not in tag or 'size="sm"' not in tag:
            problems.append("新按钮应 variant=\"ghost\"、size=\"sm\"（照既有两枚按钮的写法）")
        if 'if(e.key==="Enter")e.stopPropagation();' not in tag:
            problems.append("新按钮的 onKeyDown 遇 Enter 应停止冒泡")
        if ">重新核验…</Button>" not in view_flat[tag_start:tag_start + 700]:
            problems.append("新按钮的可见文字应是「重新核验…」")
    if "重新读取" in view_text:
        problems.append("hub-StatusView.tsx 不出现「重新读取」（一律写「重读」）")
    problems += scan_forbidden(view_text, "hub-StatusView.tsx")
    fail_if(problems, "hub-StatusView.tsx 接线（D01、D11）")


def test_s06_executor_tests_and_old_gate():
    """S06 / D10、D13、D15（合同 Steps 10、11）：执行端的五份用例在位、每份不少于 3 条 it(、不用 skip / only / todo；
    旧门禁 t100 的两行按 gate_compat 逐字推一代（新写法在）。逐项断言由 V01、V04 背书。"""
    problems = []
    for rel in EXECUTOR_TESTS:
        text = need_file(rel)
        code = strip_ts_comments(text)
        count = len(re.findall(r"^\s*it\(", code, re.M))
        if count < 3:
            problems.append(f"{rel} 不少于 3 条 it(，实际 {count}")
        problems += [f"{rel}：{p}" for p in _no_skip_marks(text)]
    gate = _flat(read_rel(T100_GATE_REL))
    for new in T100_COMPAT:
        if _flat(new) not in gate:
            problems.append(f"tests/test_gate_t100_baseline.py 应按合同 gate_compat 推一代，看不到：{new}")
    fail_if(problems, "执行端的五份用例与 t100 的两行推代（Steps 10、11）")


# ---------------------------------------------------------------------------
# Vitest 探针（前端）：直接渲染 HubStatusView（夹具数据里 T072 是 active、T071 是 blocked、T068 是 stopped、T069 是 done），
# 经 setLiveClientForTests 注入按路径回话的假客户端；假计时器推进轮询；最后一条走夹具模式（不注入客户端）。
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_WEB = {
    "@ENTRY@": _js(ENTRY),
    "@LABEL_PREFIX@": _js(ENTRY_LABEL_PREFIX),
    "@TITLE_PREFIX@": _js(DIALOG_TITLE_PREFIX),
    "@LOADING@": _js(LOADING),
    "@PREVIEW_LABELS@": _js(list(PREVIEW_LABELS)),
    "@CONCLUSION_LABELS@": _js(list(CONCLUSION_LABELS)),
    "@CONFIRM@": _js(CONFIRM),
    "@REPREVIEW@": _js(REPREVIEW),
    "@AGAIN@": _js(AGAIN),
    "@PASSED@": _js(PASSED),
    "@FAILED_VERDICT@": _js(FAILED_VERDICT),
    "@RETRY@": _js(RETRY),
    "@STALE@": _js(STALE),
    "@NO_REASON@": _js(NO_REASON),
    "@UNKNOWN@": _js(UNKNOWN),
    "@CARD_FAILED@": _js(CARD_FAILED),
    "@CARD_PROGRESS@": _js(CARD_PROGRESS),
    "@E409@": _js([E409_EXPIRED, E409_STALE, E409_RUNNING]),
    "@E503@": _js(E503_BUSY),
    "@KERNEL_REFUSE@": _js(KERNEL_REFUSE),
    "@EXIT3@": _js(EXIT3_LINE),
    "@EXIT2@": _js(EXIT2_LINE),
    "@AUDIT@": _js(AUDIT),
    "@PREVIEW_PATH@": _js(PREVIEW_PATH),
    "@START_PATH@": _js(START_PATH),
    "@CONFIRMATION@": _js("cf-hub-recheck-1"),
    "@JOB_PATH@": _js("/api/v1/jobs/j1"),
    "@CANCEL_PATH@": _js("/api/v1/jobs/j1/cancel"),
}

VITEST_PROBE_WEB = r'''// T101 门禁探针（前端）：第三枚按钮只在 active 与 blocked 的行、aria-label 与可见文字逐字、Enter 不被行吃掉；点开自动预览
// （路径、正文只有 action 与 args、args 只有 task）、七行逐字、notes；确认正文只有 { confirmation }、时限 15；作业卡；四种终态；
// 建作业的三个 409 与 503、断线；关框 reload 一次并把焦点还给任务号按钮，作业在跑时关框不 reload、重开接着显示；
// <redacted> 按未知显示成「—」；纯函数取值；夹具模式两档；[再核验一次] / [重新预览] 先清该任务号的槽（store 的 clearRecheckJob）再自动重新预览，
// 不发取消、别的任务号正在跑的作业不受影响。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HubStatusView } from '../src/pages/readonly1/hub-StatusView';
import { parseHubRecheckResult } from '../src/api';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import { resetRecheckStoreForTests, useRecheckJob } from '../src/jobs/hubRecheckStore';
import { HUB_RECHECK_TIMEOUT_SECONDS, hubRecheckExitHint, hubRecheckVerdictText } from '../src/pages/readonly1/hub-logic';
import { HUB_STATUS_DATA } from '../src/mock/hub-status';
import type { HubStatusData } from '../src/api';

interface Raw { status: number; body: unknown; }
interface Call { via: string; path: string; body: unknown; timeout: number | undefined; }
const PREVIEW_PATH = @PREVIEW_PATH@;
const START_PATH = @START_PATH@;
const JOB_PATH = @JOB_PATH@;
const CANCEL_PATH = @CANCEL_PATH@;
const START_PATH_T072 = '/api/v1/hub/tasks/T072/recheck';
const JOB_PATH_T072 = '/api/v1/jobs/j2';
const CONFIRMATION = @CONFIRMATION@;

const envOf = (data: unknown, exit: number | null, messages: string[] = []) =>
  ({ ok: exit === 0, exit_code: exit, data, output: [], messages, command: ['config', 'hub', 'recheck', '--task=T071'], elapsed_ms: 0 });
const jobOf = (state: string, envelope: unknown, id = 'j1') =>
  ({ id, kind: 'hub-recheck', state, reason: state === 'failed' ? 'exit' : null, created_ms: 1, started_ms: 2, finished_ms: state === 'queued' ? null : 3, envelope });
function nineKeys(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return { task_id: 'T071', attempt: 'attempt-002', stage: '5-exec', interrupted: false, attempt_state: 'failed', run_exit: 1,
    last_check: { check_ok: false, check_exit: 1, status: 'failed', scope_violations: 0 }, heavy_lane: true, lane_holder: null, ...patch };
}
const RESULT = { task_id: 'T071', attempt: 'attempt-002', check_ok: true, status: 'passed', check_exit: 0, scope_violations: 0, audit: @AUDIT@, notes: [] };
const previewReply = (inner: unknown, notes: string[] = ['先看一眼'], messages: string[] = []): Raw =>
  ({ status: 200, body: { ...envOf({ preview: { preview: inner, notes }, confirmation: CONFIRMATION }, messages.length === 0 ? 0 : 1, messages) } });

// 假客户端照真实传输层（live/transport.ts）的四个方法回话：预览走 post（缺省一份可核的九键预览）；建作业走 postRaw 的 startReply（缺省 201 queued）；
// 取消 200；查作业走 getRaw 的 polls（缺省 running）；别的读拿到永不兑现的 Promise，不干扰断言。
const log: Call[] = [];
let polls: Raw[] = [];
let startReply: Raw = { status: 201, body: jobOf('queued', null) };
let previewReplyNow: () => Raw = () => previewReply(nineKeys());
let rejectNext: 'none' | 'preview' | 'start' = 'none';
function readReply(path: string): Raw {
  if (path === JOB_PATH) return polls.shift() ?? { status: 200, body: jobOf('running', null) };
  if (path === JOB_PATH_T072) return { status: 200, body: jobOf('running', null, 'j2') };
  throw new Error('意外的读路径 ' + path);
}
function writeReply(path: string): Raw {
  if (path === START_PATH) return startReply;
  if (path === START_PATH_T072) return { status: 201, body: jobOf('queued', null, 'j2') };
  if (path === CANCEL_PATH) return { status: 200, body: jobOf('cancelled', null) };
  throw new Error('意外的写路径 ' + path);
}
function attempt(reply: () => Raw, reject: boolean): Promise<Raw> {
  if (reject) return Promise.reject(new Error('断线'));
  try { return Promise.resolve(reply()); } catch (error) { return Promise.reject(error); }
}
const fakeClient = {
  get: (): Promise<unknown> => new Promise(() => {}),
  post: (path: string, body: unknown, timeout?: number): Promise<Raw> => { log.push({ via: 'post', path, body, timeout }); return attempt(previewReplyNow, rejectNext === 'preview'); },
  getRaw: (path: string, _query?: unknown, timeout?: number): Promise<Raw> => { log.push({ via: 'getRaw', path, body: undefined, timeout }); return attempt(() => readReply(path), false); },
  postRaw: (path: string, body: unknown, timeout?: number): Promise<Raw> => { log.push({ via: 'postRaw', path, body, timeout }); return attempt(() => writeReply(path), rejectNext === 'start'); },
} as unknown as LiveClient;

const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const buttons = (el: Element | Document | null) => Array.from((el ?? document).querySelectorAll('button'));
const btn = (el: Element | Document | null, label: string) => buttons(el).find((b) => text(b) === label);
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const footer = () => buttons(dialog()?.querySelector('.tt-dialog__footer') ?? null).map(text);
const pairs = () => {
  const dts = Array.from(dialog()?.querySelectorAll('dt') ?? []);
  return dts.map((dt) => [text(dt), text(dt.nextElementSibling)] as [string, string]);
};
const entry = (task: string) => document.querySelector('[aria-label=' + JSON.stringify(@LABEL_PREFIX@ + task) + ']') as HTMLButtonElement | null;
const rowOf = (task: string) => document.querySelector('tbody tr[data-task=' + JSON.stringify(task) + ']') as HTMLElement | null;
const previewCalls = () => log.filter((c) => c.via === 'post' && c.path === PREVIEW_PATH);
const startCalls = () => log.filter((c) => c.path === START_PATH);

/** 视图的外壳：reload 换一份新的 data（照页面重读之后的重渲染），这样依赖 data 的焦点效果才会落位。 */
const reloadSpy = vi.fn();
function Harness() {
  const [data, setData] = useState<HubStatusData>(HUB_STATUS_DATA);
  const reload = async () => { reloadSpy(); setData({ ...HUB_STATUS_DATA }); };
  return <HubStatusView data={data} getLetters={async () => { throw new Error('不开抽屉'); }} getInbox={async () => { throw new Error('不开抽屉'); }} reload={reload} />;
}
async function settle() {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
/** 订阅某个任务号的槽并把状态打印出来（看 createError 落槽、清槽后回到初始态）。 */
function SlotProbe({ task }: { task: string }) {
  const slot = useRecheckJob(task);
  return <output data-slot={task}>{JSON.stringify({ job: slot.job, elapsedSeconds: slot.elapsedSeconds, createError: slot.createError, creating: slot.creating })}</output>;
}
const slotOf = (task: string) => JSON.parse((document.querySelector('output[data-slot=' + JSON.stringify(task) + ']') as HTMLElement).textContent ?? 'null') as Record<string, unknown>;
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
/** 推进轮询到作业落定（进度条消失）为止：首查在 0 毫秒还是一秒后合同没钉，一秒一秒推进，最多 12 秒假时间。 */
async function settled() {
  for (let i = 0; i < 14 && dialog()?.querySelector('[role="progressbar"]'); i += 1) await tick(i === 0 ? 0 : 1000);
}
async function open(task: string) {
  fireEvent.click(entry(task)!);
  await settle();
  expect(dialog(), '点「重新核验…」开对话框').not.toBeNull();
}
async function confirm() {
  fireEvent.click(btn(dialog(), @CONFIRM@)!);
  await settle();
}

beforeEach(() => {
  log.length = 0;
  polls = [];
  startReply = { status: 201, body: jobOf('queued', null) };
  previewReplyNow = () => previewReply(nineKeys());
  rejectNext = 'none';
  reloadSpy.mockClear();
  resetRecheckStoreForTests();
  vi.useFakeTimers();
  setLiveClientForTests(fakeClient);
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  vi.useRealTimers();
  window.location.hash = '';
});

describe('T101 七端页的「重新核验…」', () => {
  it('按钮只在 active（T072）与 blocked（T071）的行：可见文字与 aria-label 逐字，在 .hub-task-ops 槽里、[追加预算…] 之后；Enter 不被行吃掉；挂载不发请求', async () => {
    render(<Harness />);
    await settle();
    for (const task of ['T072', 'T071']) {
      const button = entry(task);
      expect(button, task + ' 有「重新核验…」').not.toBeNull();
      expect(text(button)).toBe(@ENTRY@);
      expect(button!.disabled).toBe(false);
      const slot = rowOf(task)!.querySelector('.hub-task-ops') as HTMLElement;
      const labels = buttons(slot).map((b) => b.getAttribute('aria-label') ?? '');
      expect(labels, task + ' 槽内次序：停止 → 追加预算 → 重新核验').toEqual(['停止 ' + task, '给 ' + task + ' 追加预算', @LABEL_PREFIX@ + task]);
    }
    for (const task of ['T068', 'T069']) expect(entry(task), task + ' 的行没有「重新核验…」').toBeNull();
    expect(document.querySelectorAll('[aria-label^=' + JSON.stringify('查看 ') + ']').length, '既有三枚「查看 」按钮不变').toBe(3);
    const row = rowOf('T071')!;
    const rowKeydown = vi.fn();
    row.addEventListener('keydown', rowKeydown);
    try {
      fireEvent.keyDown(entry('T071')!, { key: 'Enter', code: 'Enter' });
      expect(rowKeydown, '按钮的 Enter 不冒泡到行').not.toHaveBeenCalled();
    } finally {
      row.removeEventListener('keydown', rowKeydown);
    }
    expect(previewCalls().length, '挂载不预览').toBe(0);
    expect(log.filter((c) => c.path === JOB_PATH).length, '挂载不查作业').toBe(0);
  });

  it('点开自动预览：标题「重新核验：T071」；请求 POST /api/v1/preview、正文只有 action 与 args、args 只有 task；七行逐字与 notes；footer 只有「确认重新核验」', async () => {
    render(<Harness />);
    await settle();
    await open('T071');
    expect(text(dialog()!.querySelector('h2'))).toBe(@TITLE_PREFIX@ + 'T071');
    expect(previewCalls().map((c) => ({ body: c.body, timeout: c.timeout }))).toEqual([{ body: { action: 'hub.recheck', args: { task: 'T071' } }, timeout: expect.any(Number) }]);
    expect(pairs(), '七行逐字（次序照合同）').toEqual([
      [@PREVIEW_LABELS@[0], 'attempt-002'], [@PREVIEW_LABELS@[1], '5-exec'], [@PREVIEW_LABELS@[2], 'failed'], [@PREVIEW_LABELS@[3], '1'],
      [@PREVIEW_LABELS@[4], '否'], [@PREVIEW_LABELS@[5], '没过 · 退出码 1 · 范围违规 0'], [@PREVIEW_LABELS@[6], '要进重活车道'],
    ]);
    expect(text(dialog()), 'notes 原样显示').toContain('先看一眼');
    expect(footer()).toEqual([@CONFIRM@]);
    expect(startCalls().length, '预览成功还没建作业').toBe(0);
  });

  it('确认：POST /api/v1/hub/tasks/T071/recheck、正文逐字只有 { confirmation }、时限 15；作业卡标题与进度条；succeeded → 「核验通过」+ 四行；关框 reload 一次、焦点回到任务号按钮', async () => {
    polls = [{ status: 200, body: jobOf('succeeded', envOf(RESULT, 0)) }];
    render(<Harness />);
    await settle();
    await open('T071');
    await confirm();
    expect(startCalls().map((c) => ({ path: c.path, body: c.body, timeout: c.timeout }))).toEqual([{ path: START_PATH, body: { confirmation: CONFIRMATION }, timeout: 15 }]);
    expect(text(dialog()!.querySelector('.jc-title')), '作业卡标题').toBe(@LABEL_PREFIX@ + 'T071/attempt-002');
    expect(dialog()!.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(@CARD_PROGRESS@);
    await settled();
    expect(dialog()!.querySelector('[role="progressbar"]'), '终态后进度条不在').toBeNull();
    expect(text(dialog())).toContain(@PASSED@);
    expect(pairs(), '结论块四行逐字').toEqual([[@CONCLUSION_LABELS@[0], '0'], [@CONCLUSION_LABELS@[1], '0'], [@CONCLUSION_LABELS@[2], @AUDIT@], [@CONCLUSION_LABELS@[3], 'passed']]);
    expect(text(dialog())).not.toContain(@CARD_FAILED@);
    expect(footer(), '终态后给「再核验一次」').toContain(@AGAIN@);
    fireEvent.click(dialog()!.querySelector('[aria-label="关闭（Esc）"]')!);
    await settle();
    expect(dialog(), '关框').toBeNull();
    expect(reloadSpy, '作业已终态：关框重读一次').toHaveBeenCalledTimes(1);
    expect(document.activeElement, '焦点还给那一行的任务号按钮').toBe(rowOf('T071')!.querySelector('button.hub-task-button'));
  });

  it('预览被拒（200、ok 假）：服务原文显示，footer 只有「重新预览」，不渲染「确认重新核验」；点「重新预览」再预览一次', async () => {
    previewReplyNow = () => ({ status: 200, body: envOf(null, 2, [@KERNEL_REFUSE@]) });
    render(<Harness />);
    await settle();
    await open('T071');
    expect(text(dialog())).toContain(@KERNEL_REFUSE@);
    expect(footer()).toEqual([@REPREVIEW@]);
    expect(btn(dialog(), @CONFIRM@), '预览被拒不给确认').toBeUndefined();
    previewReplyNow = () => previewReply(nineKeys());
    fireEvent.click(btn(dialog(), @REPREVIEW@)!);
    await settle();
    expect(pairs().length, '重新预览后七行回来').toBe(7);
    expect(footer()).toEqual([@CONFIRM@]);
  });

  it('建作业的三个 409 与 503 按服务原文显示并给「重新预览」、不给确认；请求断开写「结果未知…」；服务没给 messages 时写「预览没有成功…」', async () => {
    for (const line of [...@E409@, @E503@]) {
      cleanup();
      resetRecheckStoreForTests();
      startReply = { status: line === @E503@ ? 503 : 409, body: envOf(null, null, [line]) };
      render(<Harness />);
      await settle();
      await open('T071');
      await confirm();
      expect(text(dialog()), line).toContain(line);
      expect(footer(), line).toEqual([@REPREVIEW@]);
      expect(btn(dialog(), @CONFIRM@), line).toBeUndefined();
    }
    cleanup();
    resetRecheckStoreForTests();
    rejectNext = 'start';
    render(<Harness />);
    await settle();
    await open('T071');
    await confirm();
    expect(text(dialog())).toContain(@UNKNOWN@);
    expect(footer()).toEqual([@REPREVIEW@]);
    cleanup();
    resetRecheckStoreForTests();
    previewReplyNow = () => ({ status: 200, body: envOf(null, 1, []) });
    render(<Harness />);
    await settle();
    await open('T071');
    expect(text(dialog())).toContain(@NO_REASON@);
    expect(footer()).toEqual([@REPREVIEW@]);
  });

  it('终态：exit 3 是内核原文加「稍后再试」；exit 4 是「预览之后 attempt 或主任务变了，请重新预览」加 [重新预览]；exit 1 是「核验没过」+ 四行；exit 2 交给作业卡的出错块', async () => {
    const cases: Array<[string, unknown, (shown: string) => void]> = [
      ['failed', envOf(null, 3, [@EXIT3@]), (shown) => { expect(shown).toContain(@EXIT3@); expect(shown).toContain(@RETRY@); expect(shown).not.toContain(@CARD_FAILED@); }],
      ['failed', envOf(null, 4, ['ERROR: 内核说确认号过期']), (shown) => { expect(shown).toContain(@STALE@); expect(shown).not.toContain(@CARD_FAILED@); }],
      ['failed', envOf({ ...RESULT, check_ok: false, check_exit: 1, status: 'failed', scope_violations: 2 }, 1), (shown) => {
        expect(shown).toContain(@FAILED_VERDICT@); expect(shown).not.toContain(@PASSED@);
        expect(pairs()).toEqual([[@CONCLUSION_LABELS@[0], '1'], [@CONCLUSION_LABELS@[1], '2'], [@CONCLUSION_LABELS@[2], @AUDIT@], [@CONCLUSION_LABELS@[3], 'failed']]);
      }],
      ['failed', envOf(null, 2, [@EXIT2@]), (shown) => { expect(shown).toContain(@EXIT2@); expect(shown).toContain(@CARD_FAILED@); }],
    ];
    for (const [state, envelope, check] of cases) {
      cleanup();
      resetRecheckStoreForTests();
      polls = [{ status: 200, body: jobOf(state, envelope) }];
      render(<Harness />);
      await settle();
      await open('T071');
      await confirm();
      await settled();
      check(text(dialog()));
      if ((envelope as { exit_code: number | null }).exit_code === 4) expect(footer(), 'exit 4 给 [重新预览]').toContain(@REPREVIEW@);
    }
  });

  it('作业在跑时关框：不 reload、作业照跑；重开接着显示进度、不再预览；[取消] 走既有取消路由，终态「已取消」', async () => {
    render(<Harness />);
    await settle();
    await open('T071');
    await confirm();
    expect(dialog()!.querySelector('[role="progressbar"]'), '作业卡占位').not.toBeNull();
    fireEvent.click(dialog()!.querySelector('[aria-label="关闭（Esc）"]')!);
    await settle();
    expect(dialog()).toBeNull();
    expect(reloadSpy, '作业还在跑：关框不重读').not.toHaveBeenCalled();
    fireEvent.click(entry('T071')!);
    await settle();
    expect(dialog()!.querySelector('[role="progressbar"]'), '重开接着显示进度').not.toBeNull();
    expect(previewCalls().length, '重开不再自动预览').toBe(1);
    fireEvent.click(btn(dialog()!.querySelector('.jc') ?? dialog(), '取消')!);
    await settle();
    expect(log.some((c) => c.path === CANCEL_PATH && JSON.stringify(c.body) === '{}'), '取消走 POST /api/v1/jobs/<id>/cancel').toBe(true);
    polls = [{ status: 200, body: jobOf('cancelled', null) }];
    await settled();
    expect(text(dialog())).toContain('已取消');
    expect(reloadSpy, '关框之前不重读').not.toHaveBeenCalled();
  });

  it('[再核验一次]：先清该任务号的槽再自动重新预览，随后可再次确认建新作业；不发取消；别的任务号（T072）正在跑的作业不受影响，重开接着显示、不再预览', async () => {
    previewReplyNow = () => previewReply(nineKeys({ task_id: 'T072' }));
    render(<Harness />);
    await settle();
    await open('T072');
    await confirm();
    expect(log.some((c) => c.path === START_PATH_T072), 'T072 建作业').toBe(true);
    fireEvent.click(dialog()!.querySelector('[aria-label="关闭（Esc）"]')!);
    await settle();
    expect(reloadSpy, 'T072 的作业在跑：关框不重读').not.toHaveBeenCalled();
    polls = [{ status: 200, body: jobOf('succeeded', envOf(RESULT, 0)) }];
    previewReplyNow = () => previewReply(nineKeys());
    await open('T071');
    await confirm();
    await settled();
    expect(footer(), '终态后给 [再核验一次]').toContain(@AGAIN@);
    const previewsBefore = previewCalls().length;
    const j2ReadsBefore = log.filter((c) => c.via === 'getRaw' && c.path === JOB_PATH_T072).length;
    fireEvent.click(btn(dialog(), @AGAIN@)!);
    await settle();
    expect(previewCalls().length, '清槽后自动重新预览一次').toBe(previewsBefore + 1);
    expect(pairs().length, '七行回来').toBe(7);
    expect(footer()).toEqual([@CONFIRM@]);
    expect(text(dialog()), '旧作业的结论不再显示').not.toContain(@PASSED@);
    expect(dialog()!.querySelector('[role="progressbar"]'), '槽里没有作业：不出作业卡').toBeNull();
    expect(log.filter((c) => c.path === CANCEL_PATH).length, '清槽不发取消').toBe(0);
    await confirm();
    expect(startCalls().length, '随后可以再次确认：建新作业').toBe(2);
    expect(dialog()!.querySelector('[role="progressbar"]'), '新作业的进度条').not.toBeNull();
    fireEvent.click(dialog()!.querySelector('[aria-label="关闭（Esc）"]')!);
    await settle();
    await open('T072');
    await tick(1500);
    expect(dialog()!.querySelector('[role="progressbar"]'), 'T072 的作业不受影响：重开接着显示进度').not.toBeNull();
    expect(previewCalls().length, 'T072 的槽还在：重开不再预览').toBe(previewsBefore + 1);
    expect(log.filter((c) => c.via === 'getRaw' && c.path === JOB_PATH_T072).length, 'T072 的轮询接着走').toBeGreaterThan(j2ReadsBefore);
    expect(reloadSpy, '两次关框时槽里的作业都在跑：不重读').not.toHaveBeenCalled();
  });

  it('[重新预览]（建作业回 409「已有一个重新核验在跑」）：先清该任务号槽里的 createError 再自动重新预览；旧报错不再显示、槽回到初始态，随后可再次确认建作业', async () => {
    startReply = { status: 409, body: envOf(null, null, [@E409@[2]]) };
    render(<><Harness /><SlotProbe task="T071" /></>);
    await settle();
    await open('T071');
    await confirm();
    expect(text(dialog())).toContain(@E409@[2]);
    expect(slotOf('T071').createError, '建作业失败落 createError').not.toBeNull();
    const previewsBefore = previewCalls().length;
    fireEvent.click(btn(dialog(), @REPREVIEW@)!);
    await settle();
    expect(previewCalls().length, '清槽后自动重新预览一次').toBe(previewsBefore + 1);
    expect(pairs().length, '七行回来').toBe(7);
    expect(footer()).toEqual([@CONFIRM@]);
    expect(text(dialog()), '槽里的旧 createError 清掉后不再显示').not.toContain(@E409@[2]);
    expect(slotOf('T071'), '该任务号回到初始态').toEqual({ job: null, elapsedSeconds: 0, createError: null, creating: false });
    startReply = { status: 201, body: jobOf('queued', null) };
    await confirm();
    expect(startCalls().length, '随后可以再次确认重新核验').toBe(2);
    expect(dialog()!.querySelector('[role="progressbar"]'), '新作业的进度条').not.toBeNull();
  });

  it('<redacted> 按未知：预览七行照常、未知显示成「—」、仍可确认；parseHubRecheckResult 把 <redacted> 当 null；纯函数取值', async () => {
    previewReplyNow = () => previewReply(nineKeys({ stage: '<redacted>', interrupted: '<redacted>', attempt_state: null, run_exit: null,
      last_check: { check_ok: '<redacted>', check_exit: null, status: '<redacted>', scope_violations: null }, heavy_lane: null }));
    render(<Harness />);
    await settle();
    await open('T071');
    expect(pairs(), '脱敏不是数据坏了：七行都在，未知显示成「—」').toEqual([
      [@PREVIEW_LABELS@[0], 'attempt-002'], [@PREVIEW_LABELS@[1], '—'], [@PREVIEW_LABELS@[2], '—'], [@PREVIEW_LABELS@[3], '—'],
      [@PREVIEW_LABELS@[4], '—'], [@PREVIEW_LABELS@[5], '— · 退出码 — · 范围违规 —'], [@PREVIEW_LABELS@[6], '—'],
    ]);
    expect(footer()).toEqual([@CONFIRM@]);
    cleanup();
    const parsed = parseHubRecheckResult({ task_id: 'T071', attempt: '<redacted>', check_ok: '<redacted>', status: '<redacted>', check_exit: '<redacted>', scope_violations: 2, audit: 'aud-1', notes: ['一条', 7] });
    expect(parsed).toEqual({ task_id: 'T071', attempt: null, check_ok: null, status: null, check_exit: null, scope_violations: 2, audit: 'aud-1', notes: ['一条'] });
    expect(parseHubRecheckResult('x'), '不是对象给 null').toBeNull();
    expect(HUB_RECHECK_TIMEOUT_SECONDS).toBe(10800);
    expect(hubRecheckExitHint(3)).toBe(@RETRY@);
    expect(hubRecheckExitHint(4)).toBe(@STALE@);
    expect(hubRecheckExitHint(1)).toBeNull();
    expect(hubRecheckExitHint(null)).toBeNull();
    expect(hubRecheckVerdictText(null)).toBe('—');
    expect(hubRecheckVerdictText({ ...RESULT, check_ok: true })).toBe(@PASSED@);
    expect(hubRecheckVerdictText({ ...RESULT, check_ok: false })).toBe(@FAILED_VERDICT@);
  });

  it('夹具模式（?mock=data）：T071 预览可核、确认后走桩到「核验通过」；T072 是内核拒绝的原文', async () => {
    setLiveClientForTests(undefined);
    window.location.hash = '#/overview?mock=data';
    render(<Harness />);
    await settle();
    await open('T071');
    expect(pairs().map((pair) => pair[0])).toEqual(@PREVIEW_LABELS@);
    await confirm();
    expect(text(dialog()!.querySelector('.jc-title'))).toBe(@LABEL_PREFIX@ + 'T071/attempt-002');
    await settled();
    expect(text(dialog())).toContain(@PASSED@);
    fireEvent.click(dialog()!.querySelector('[aria-label="关闭（Esc）"]')!);
    await settle();
    await open('T072');
    expect(text(dialog())).toContain(@KERNEL_REFUSE@);
    expect(footer()).toEqual([@REPREVIEW@]);
  });
});
'''

# ---------------------------------------------------------------------------
# 会话级夹具：Vitest 探针（照 t100 门禁的写法；候选里还没有本片的标记时不调 npm、不起 vitest）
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
    (API_REL, "startHubRecheckJob"),
    (DIALOG_REL, "export function HubRecheckDialog("),
    (VIEW_REL, ENTRY),
)


def t101_marker_present():
    marks = {}
    for rel, token in MARKS:
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and token in strip_ts_comments(_read(path))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对仓库根；依赖一个字节都不许动）
WATCHED = ("desktop/web/package.json", "desktop/web/package-lock.json")

# G01 的超时是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "npm ci --offline": 200, "probe": 180}

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀）
PROBES = {
    "web": ("VITEST_PROBE_WEB", PROBE_FILL_WEB, ".test.tsx"),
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


def _run_web_probe(pipe, node, env, deadline):
    """前端探针落在 desktop/web/gate-probe/ 下（合 vite.config.ts 的 test.include），cwd 是 desktop/web；
    依赖不在才跑 npm ci（含 --offline 兜底）。vitest 带 --maxWorkers=4 --minWorkers=1（T083 的教训）。"""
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
    name = f"probe-{uuid.uuid4().hex[:12]}-t101-web.test.tsx"
    _write_and_run(pipe, "web", [npm, "test", "--", "--maxWorkers=4", "--minWorkers=1", f"gate-probe/{name}"], WEB, env, deadline,
                   probe_dir / name)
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
    present, marks = t101_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T101 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 api.ts 的 startHubRecheckJob、HubRecheckDialog.tsx 与 hub-StatusView.tsx 的「重新核验…」都放进去之后，"
                       "流水线才会运行前端探针")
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
    """Q1 / V01、V03 的机械判据：依赖在位（web 不在就 npm ci，含 --offline 兜底）之后探针跑了；
    依赖清单与锁文件一个字节没动；探针文件没有留下。"""
    assert pipeline.ran, pipeline.reason
    for label, step in pipeline.steps.items():
        if label.startswith("npm ci"):
            assert step.code == 0, f"{label} 退出码 {step.code}：{step.tail}"
    assert pipeline.watched_before == pipeline.watched_after, "流水线不许改动 desktop/web 的 package.json、锁文件"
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


def test_d01_web_probe(pipeline):
    """D01–D07 / 合同第 4、5、6、7、8 节：前端探针——「重新核验…」只在 active 与 blocked 的行、aria-label 与可见文字逐字、槽内次序、
    Enter 不被行吃掉；点开自动预览（路径、正文只有 action 与 args、args 只有 task）、七行逐字与 notes、footer 只有「确认重新核验」；
    确认正文逐字只有 { confirmation }、时限 15；作业卡标题与进度条；succeeded「核验通过」+ 四行；关框 reload 一次、焦点回到任务号按钮；
    预览被拒给原文与「重新预览」；三个 409、503、断线、无 messages 各有说法；exit 3 / exit 4 / exit 1 / exit 2；作业在跑时关框不 reload、
    重开接着显示、取消走既有路由；[再核验一次] / [重新预览] 先清该任务号的槽（clearRecheckJob：作业、createError、计时器）再自动重新预览，
    不发取消、别的任务号正在跑的作业与进度不受影响；<redacted> 按未知；纯函数取值；夹具模式两档。"""
    assert_probe_ok(pipeline, "web")
