# -*- coding: utf-8 -*-
"""T094 战前门禁：界面里起冒烟——先预览（--dry-run，不花钱）、确认后真跑（合同 t094-desktop-smoke-job.v3，基线 eac1903a）。

基线上 ``ts/packages/ui/src/smokeroutes.ts``、``desktop/web/src/writes/SmokeAction.tsx`` 都不存在，``api.ts`` 没有
``previewSmoke``，所以失败落在「文件不存在」「记号不在」「流水线没跑」这类断言上，不是收集失败：模块级只导入标准库，
仓库文件的读取与探针的运行都发生在用例函数里。

结构：

- 静态断言（``test_s*``，不用流水线）：服务侧的登记表、路由与常量（S01）；kind 的放宽与白名单（S02）；server.ts 的接线（S03）；
  前端数据层与作业卡（S04）；入口、对话框与样式（S05）；执行端的五份测试（S06）。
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

SERVICE_REL = "ts/packages/ui/src/smokeroutes.ts"
JOBS_REL = "ts/packages/ui/src/jobs.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
SERVER_REL = "ts/packages/ui/src/server.ts"
API_REL = "desktop/web/src/api.ts"
STORE_REL = "desktop/web/src/jobs/jobStore.ts"
CARD_REL = "desktop/web/src/jobs/JobCard.tsx"
TABLE_REL = "desktop/web/src/pages/readonly1/roles-ProfilesTable.tsx"
ACTION_REL = "desktop/web/src/writes/SmokeAction.tsx"
CSS_REL = "desktop/web/src/writes/smoke-action.css"
MOCK_REL = "desktop/web/src/mock/smoke.ts"

ROUTES_TEST_REL = "ts/packages/ui/test/smoke-routes.test.ts"
REAL_TEST_REL = "ts/packages/ui/test/smoke-real.test.ts"
FAKE_KERNEL_REL = "ts/packages/ui/test/fake-smoke-kernel.mjs"
API_TEST_REL = "desktop/web/tests/smoke-api.test.ts"
ACTION_TEST_REL = "desktop/web/tests/smoke-action.test.tsx"

# 合同钉死的两条路由路径：服务侧的路由模式与 api.ts 真实分支的调用都按整条路径判
SMOKE_PREVIEW_PATH = "/api/v1/smoke/preview"
SMOKE_RUN_PATH = "/api/v1/smoke/jobs"

# 合同「写法钉死」：两个 argv 登记表（示例值 demo-provider / demo-model / high / 300）、两个白名单、文案（「…」是 U+2026）
PREVIEW_ARGV = ["smoke", "--provider=demo-provider", "--model=demo-model", "--thinking=high", "--timeout=300", "--dry-run", "--json"]
RUN_ARGV = ["smoke", "--provider=demo-provider", "--model=demo-model", "--thinking=high", "--timeout=300", "--json"]
THINKING = ("off", "minimal", "low", "medium", "high", "xhigh", "max")
PREVIEW_KEYS = ("schema_version", "dry_run", "provider", "model", "thinking", "timeout", "steps", "credential_env", "max_seconds", "notice")
RESULT_KEYS = ("schema_version", "dry_run", "provider", "model", "thinking", "timeout", "pi_version", "ok", "exit_code", "wall_seconds",
               "cost_usd", "prompt_tokens", "cache_read_tokens", "output_tokens", "steps", "workspace")
BAD_REQUESTS = {
    "not-object": "请求体必须是 JSON 对象",
    "unknown-key": "请求体含有未知键",
    "missing-key": "请求体缺少必填键",
    "provider": "provider 不合法",
    "model": "model 不合法",
    "thinking": "thinking 不合法",
    "timeout": "timeout 不合法",
}
CONFLICT = "已经有一个冒烟在跑"
BUSY = "服务繁忙，请稍后重试"
FULL = "作业表已满，请稍后重试"
SMOKE_ENTRY = "冒烟…"
CONFIRM_LINES = ("提供方：", "模型：", "思考档位：", "每步时限：")
GIVE_TIMEOUT = "请给一个时限"
NOT_REPORTED = "未回报"
WORKSPACE_KEPT = "临时目录已保留"
SMOKING_NOW = "正在冒烟 "
CARD_FAILED = "冒烟失败"
CARD_PROGRESS = "冒烟进行中"

ASSUMPTIONS = (
    "确认框四行在 DOM 上按「标签 + 可选的冒号 + 值」判（实现可以把冒号放在 dt 或样式里）；notice 按原文整句判",
    "「改了就重新取预览」按改值之后（必要时再离开输入框）至少多一次预览请求判，只判相对增量、不钉是 change 还是 blur 触发",
    "「已用秒数」沿用 jobStore 的公式：创建回应到达是 0 秒，满 1000 毫秒是 1 秒",
    "作业卡的超时句按 timeoutSeconds = 2 × timeout + 120 判（每步 120 秒 → 360 秒）",
    "「本行显示 [取消]」按本行操作格里有一个可点的「取消」按钮判",
    "流水线不跑整套测试（合同 V01–V04 由执行端跑并记录）：只跑本门禁的两份探针；G01 的 600 秒里预算压在 570 秒以内",
)

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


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


#: TS 注释剥离（与 t005–t092 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)
_CSS_COMMENT = re.compile(r"/\*.*?\*/", re.S)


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


def _argv_pattern(name, items):
    """export const <name> … = [ "项", … ]（引号单双都认，逗号两侧空白随意）。"""
    parts = r"\s*,\s*".join(r"['\"]" + re.escape(item) + r"['\"]" for item in items)
    return r"export\s+const\s+" + name + r"\b[^=]*=\s*\[\s*" + parts + r"\s*\]"


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


#: api.ts 里一次调用：路径字面量之后到右括号为止的实参里，最后一个实参是等回应时限（等回应时限是第三个位置参数）。
#: 不跨过语句结尾的分号；实参可以换行、可以带尾逗号；这个实参是字面量或（带点号的）名字。
_TIMEOUT_ARG = r"\s*,(?:(?!;)[\s\S])*?,\s*(\d+|[A-Za-z_][\w.]*)\s*,?\s*\)"


def timeout_problems(api, path, seconds):
    """api.ts 的真实分支里 POST <path> 的每一次调用：等回应时限是 seconds 秒。写成字面量，或是 const 名 = seconds 的
    具名常量（仓库既有写法：PREVIEW_TIMEOUT_SECONDS = 30）都认；路径字面量一次都没出现在调用里也算问题。"""
    problems = []
    calls = 0
    for m in re.finditer(path + r"['\"`]", api):
        arg = re.match(_TIMEOUT_ARG, api[m.end():])
        if arg is None:
            continue
        calls += 1
        token = arg.group(1)
        if token.isdigit():
            value = token
        else:
            const = re.search(r"const\s+" + re.escape(token) + r"(?:\s*:\s*[\w.]+)?\s*=\s*(\d+)\s*;", api)
            value = const.group(1) if const else None
        if value != seconds:
            problems.append(f"api.ts 的真实分支应 POST {path}，等回应时限 {seconds} 秒（字面量，或 const 名 = {seconds} 的具名常量）")
    if calls == 0:
        problems.append(f"api.ts 的真实分支应以 {path} 为路径调用客户端（第三个实参是等回应时限 {seconds} 秒）")
    return problems


NETWORK_RE = re.compile(r"\b(?:fetch|XMLHttpRequest|EventSource|WebSocket)\b")
HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F])")
COLOR_FUNC_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)[ \t]*\(", re.I)


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_smoke_routes_source():
    """S01 / D01–D03（源码层）：smokeroutes.ts 导出 smokeRoutes(runner, table, timeouts)、SMOKE_PREVIEW_ARGV（七项，末两项 --dry-run --json）与
    SMOKE_RUN_ARGV（六项，不带 --dry-run）、SMOKE_PREVIEW_SECONDS = 30、SMOKE_STEP_COUNT = 2、SMOKE_MARGIN_SECONDS = 120；两条路由
    api.smoke.preview 与 api.smoke.jobs（POST、不标 public，路径逐字是 /api/v1/smoke/preview 与 /api/v1/smoke/jobs，正则字面量里的
    转义写法也认）；七类 400 的提示、409 与两个 503 的提示逐字；作业 kind 是 "smoke"；
    预览与真跑的时限各可由 timeouts["smoke.preview"] 与 timeouts["job.smoke"] 覆盖；投影经 smokePreviewData / smokeResultData；
    重复冒烟的判定用 JobTable.findActive。路由的行为（400 不起子进程、argv、409、投影）由服务探针核对。"""
    code = strip_ts_comments(need_file(SERVICE_REL))
    problems = []
    if re.search(r"export\s+function\s+smokeRoutes\s*\(", code) is None:
        problems.append("应导出 export function smokeRoutes(runner, table, timeouts)")
    for name, items in (("SMOKE_PREVIEW_ARGV", PREVIEW_ARGV), ("SMOKE_RUN_ARGV", RUN_ARGV)):
        if re.search(_argv_pattern(name, items), code) is None:
            problems.append(f"{name} 应逐字是 {items}（合同写法钉死；选项的值写成 --opt=值）")
    for name, value in (("SMOKE_PREVIEW_SECONDS", "30"), ("SMOKE_STEP_COUNT", "2"), ("SMOKE_MARGIN_SECONDS", "120")):
        if re.search(r"export\s+const\s+" + name + r"\s*=\s*" + value + r"\b", code) is None:
            problems.append(f"应导出 export const {name} = {value}")
    for token in ("api.smoke.preview", "api.smoke.jobs", 'timeouts\\[\\s*["\']smoke\\.preview["\']',
                  'timeouts\\[\\s*["\']job\\.smoke["\']', r"\.findActive\s*\(", r"\.create\s*\(\s*[\"']smoke[\"']", r"smokePreviewData\s*\(",
                  r"smokeResultData\s*\(", "retry-after", "3600"):
        if re.search(token, code) is None:
            problems.append(f"smokeroutes.ts 里看不到 {token}")
    # 两条路由的路径逐字是合同钉死的整条路径。Route.pattern 是 RegExp（routes.ts），仓库里两种写法都算：正则字面量把斜杠转义成
    # 反斜杠加斜杠（secretentry.ts 的 api.secrets.entry），或由路径字符串拼（routes.ts 的 literal(PING_PATH)、jobroutes.ts 的 JOBS_PATH）。
    # 所以先把正则字面量里的转义还原成斜杠再逐字找：smoke?/preview 这类错写法仍然对不上。
    for path in (SMOKE_PREVIEW_PATH, SMOKE_RUN_PATH):
        if path not in code.replace("\\/", "/"):
            problems.append(f"smokeroutes.ts 里看不到路径 {path}（正则字面量里把斜杠写成 \\/ 也认）")
    for word in list(BAD_REQUESTS.values()) + [CONFLICT, BUSY, FULL] + list(THINKING):
        if word not in code:
            problems.append(f"合同钉死的文案/档位要逐字出现在 smokeroutes.ts 里：{word}")
    if re.search(r"public\s*:\s*true", code):
        problems.append("两条冒烟路由都要会话，不许标 public")
    problems += scan_forbidden(read_rel(SERVICE_REL), "smokeroutes.ts")
    fail_if(problems, "smokeroutes.ts（D01–D03）")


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


def test_s02_kind_and_allowlists():
    """S02 / D02、D04（源码层）：jobs.ts 的 JobRecord.kind 与 JobTable.create 的 kind 参数放宽成 JobKind | "secret-entry" | "smoke"（至少两处），
    新增 findActive(kind)；redaction.ts 导出 SMOKE_PREVIEW_ALLOW（十个路径都在）、SMOKE_RESULT_ALLOW（顶层十六个路径都在）、
    smokePreviewData 与 smokeResultData；credential_env 与三项 token 逐条登记；steps.*.reasons 不登记（去注释后没有 "reasons" 这个键）；
    exit_code 用 allowEnum(0n, 1n, 0, 1)。投影与遮蔽的行为由服务探针核对。"""
    problems = []
    jobs = strip_ts_comments(need_file(JOBS_REL))
    relaxed = len(re.findall(r"JobKind\s*\|\s*[\"']secret-entry[\"']\s*\|\s*[\"']smoke[\"']", jobs))
    if relaxed < 2:
        problems.append(f"jobs.ts 里 JobKind | \"secret-entry\" | \"smoke\" 至少两处，实际 {relaxed} 处")
    if re.search(r"\bfindActive\s*\(", jobs) is None:
        problems.append("JobTable 应新增 findActive(kind)（判 409 用）")
    red = strip_ts_comments(need_file(REDACTION_REL))
    for name in ("SMOKE_PREVIEW_ALLOW", "SMOKE_RESULT_ALLOW", "smokePreviewData", "smokeResultData"):
        if not re.search(r"export\s+(?:const|function)\s+" + name + r"\b", red):
            problems.append(f"redaction.ts 应导出 {name}（合同写法钉死）")
    for key in PREVIEW_KEYS + RESULT_KEYS + ("credential_env", "prompt_tokens", "cache_read_tokens", "output_tokens", "workspace", "pi_version"):
        if not re.search(r"[\"']" + re.escape(key) + r"[\"']", red):
            problems.append(f"redaction.ts 里没有逐条登记 {key}（像凭据的键名不登记会被整片遮掉）")
    if re.search(r"[\"']reasons[\"']", "".join(re.findall(r"export const SMOKE_(?:PREVIEW|RESULT)_ALLOW[^=]*=\s*\[.*?\];", red, re.S))):
        problems.append("steps.*.reasons 不登记（登记成 allowPreviewText 会让整句在像凭据时被遮，丢原文）")
    if re.search(r"allowEnum\s*\(\s*0n\s*,\s*1n\s*,\s*0\s*,\s*1\s*\)", red) is None:
        problems.append("exit_code 应写 allowEnum(0n, 1n, 0, 1)（bigint 与 number 都收）")
    fail_if(problems, "jobs.ts 与 redaction.ts（D02、D04）")


def test_s03_server_wiring():
    """S03 / D01（接线）：server.ts 把 smokeRoutes(runner, jobs, timeouts) 同时并进 extraRoutes 与 kernelAnsweredRoutes，各在 secretEntryRoutes(...) 之后。
    没接进 server.ts 的路由谁也打不到。"""
    code = strip_ts_comments(read_rel(SERVER_REL))
    problems = []
    if len(re.findall(r"\.\.\.smokeRoutes\s*\(", code)) < 2:
        problems.append("server.ts 里 ...smokeRoutes( 应恰好出现在两批里（extraRoutes 与 kernelAnsweredRoutes）")
    extra_at = code.find("const extraRoutes = [")
    answered_at = code.find("kernelAnsweredRoutes = [")
    if extra_at < 0 or answered_at < 0:
        problems.append("server.ts 里找不到 const extraRoutes = [ 或 kernelAnsweredRoutes = [")
    else:
        for label, start, end in (("extraRoutes", extra_at, answered_at), ("kernelAnsweredRoutes", answered_at, len(code))):
            window = code[start:end]
            secret_at = window.find("secretEntryRoutes(")
            smoke_at = window.find("smokeRoutes(")
            if secret_at < 0 or smoke_at < 0 or smoke_at < secret_at:
                problems.append(f"{label} 里 smokeRoutes( 应在 secretEntryRoutes( 之后")
    if "smokeRoutes" not in code.split("const extraRoutes = [")[0]:
        problems.append("server.ts 顶部应 import smokeRoutes")
    fail_if(problems, "server.ts 的接线（D01）")


def test_s04_frontend_data_layer():
    """S04 / D06、D07（源码层）：api.ts 的 export type JobKind 末尾加 'smoke'（既有五项照旧在前）、导出 previewSmoke(params: SmokeParams) 与
    startSmokeJob(params: SmokeParams)（真实分支 POST /api/v1/smoke/preview 时限 30、POST /api/v1/smoke/jobs 时限 15；字面量或具名常量都认，见 timeout_problems）、
    新增类型 SmokeParams 与 SmokePreview；桩 src/mock/smoke.ts 导出 mockPreviewSmoke 与 mockStartSmokeJob；
    jobStore.ts 的 KINDS 末尾加 'smoke'、snaps 与 subscribers 各加一项、导出 startSmokeJob(params) 与 useSmokeJob()；
    JobCard.tsx 的失败标题「冒烟失败」、进度条「冒烟进行中」、可选属性 timeoutSeconds（时限表不加 smoke）。"""
    problems = []
    api = strip_ts_comments(need_file(API_REL))
    if re.search(r"export\s+type\s+JobKind\s*=[^;]*['\"]doctor-record['\"]\s*\|\s*['\"]smoke['\"]\s*;", api) is None:
        problems.append("api.ts 的 export type JobKind 应以 | 'smoke' 结尾（既有五项在前）")
    for signature in (r"export\s+function\s+previewSmoke\s*\(\s*params\s*:\s*SmokeParams\s*\)\s*:\s*Promise<HttpReply<SmokePreview>>",
                      r"export\s+function\s+startSmokeJob\s*\(\s*params\s*:\s*SmokeParams\s*\)\s*:\s*Promise<HttpReply<JobView>>",
                      r"export\s+(?:interface|type)\s+SmokeParams\b", r"export\s+(?:interface|type)\s+SmokePreview\b"):
        if re.search(signature, api) is None:
            problems.append(f"api.ts 里看不到 {signature}")
    for path, seconds in ((SMOKE_PREVIEW_PATH, "30"), (SMOKE_RUN_PATH, "15")):
        problems += timeout_problems(api, path, seconds)
    mock = strip_ts_comments(need_file(MOCK_REL))
    for name in ("mockPreviewSmoke", "mockStartSmokeJob"):
        if not re.search(r"export\s+(?:async\s+)?function\s+" + name + r"\b", mock):
            problems.append(f"src/mock/smoke.ts 应导出 {name}")
    store = strip_ts_comments(read_rel(STORE_REL))
    if re.search(r"['\"]doctor-record['\"]\s*,\s*['\"]smoke['\"]\s*\]", store) is None:
        problems.append("jobStore.ts 的 KINDS 末尾应加 'smoke'")
    for token in (r"smoke:\s*emptyState\(\)", r"smoke:\s*0\b",
                  r"export\s+function\s+startSmokeJob\s*\(\s*params\s*:\s*SmokeParams\s*\)\s*:\s*Promise<JobView\s*\|\s*null>",
                  r"export\s+function\s+useSmokeJob\s*\(\s*\)"):
        if re.search(token, store) is None:
            problems.append(f"jobStore.ts 里看不到 {token}")
    card = strip_ts_comments(read_rel(CARD_REL))
    for token in (r"smoke:\s*['\"]" + CARD_FAILED + r"['\"]", r"smoke:\s*['\"]" + CARD_PROGRESS + r"['\"]", r"timeoutSeconds\?:\s*number"):
        if re.search(token, card) is None:
            problems.append(f"JobCard.tsx 里看不到 {token}")
    table = re.search(r"JOB_TIMEOUT_SECONDS[^=]*=\s*\{[^}]*\}", card)
    if table is not None and "smoke" in table.group(0):
        problems.append("JobCard 的时限表不加 'smoke'（冒烟的时限是动态的，走 timeoutSeconds）")
    fail_if(problems, "前端数据层与作业卡")


def test_s05_entry_dialog_and_styles():
    """S05 / D05–D07（源码层）：profile 表的操作列引入 SmokeAction；入口按钮逐字「冒烟…」、variant=\"ghost\"、size=\"sm\"；
    SmokeAction.tsx 里确认框四行的标签、「请给一个时限」「未回报」「临时目录已保留」「正在冒烟 」、「正在取预览…」、
    「确认」「取消」「用时」「花费」「合计」「通过」「没过」逐字在；JobCard 以 kind=\"smoke\" 用、给了 timeoutSeconds；
    经 previewSmoke / startSmokeJob / useSmokeJob；时限是一个数字输入。位置、何时出现由前端探针在 DOM 上核对。
    smoke-action.css 由 SmokeAction.tsx 引入（jsdom 不加载 CSS，没接进应用的样式写得再对也不生效），只用令牌。"""
    problems = []
    table = strip_ts_comments(read_rel(TABLE_REL))
    if re.search(r"import\s*\{\s*SmokeAction\s*\}\s*from\s*['\"]\.\./\.\./writes/SmokeAction['\"]", table) is None:
        problems.append("roles-ProfilesTable.tsx 应以 import { SmokeAction } from '../../writes/SmokeAction' 引入入口")
    action = strip_ts_comments(need_file(ACTION_REL))
    for word in CONFIRM_LINES + (SMOKE_ENTRY, GIVE_TIMEOUT, NOT_REPORTED, WORKSPACE_KEPT, SMOKING_NOW, "正在取预览…", "确认", "取消",
                                 "用时", "花费", "合计", "通过", "没过"):
        if word not in table + action:
            problems.append(f"合同钉死的文案要逐字出现在入口或对话框里：{word}")
    holder = table if SMOKE_ENTRY in table else action
    at = holder.find(SMOKE_ENTRY)
    window = holder[max(0, at - 200):at + 200]
    if not re.search(r"variant\s*=\s*['\"]ghost['\"]", window) or not re.search(r"size\s*=\s*['\"]sm['\"]", window):
        problems.append("入口按钮应 variant=\"ghost\"、size=\"sm\"（照操作列里 [删除] 的写法）")
    for token in (r"kind\s*=\s*['\"]smoke['\"]", r"timeoutSeconds\s*=", r"previewSmoke\s*\(", r"startSmokeJob\s*\(", r"useSmokeJob\s*\(",
                  r"type\s*=\s*['\"]number['\"]"):
        if re.search(token, action) is None:
            problems.append(f"SmokeAction.tsx 里看不到 {token}")
    if not re.search(r"import\s*['\"]\./smoke-action\.css['\"]\s*;", action):
        problems.append("smoke-action.css 应由 SmokeAction.tsx 以 import './smoke-action.css' 引入")
    css = strip_css_comments(need_file(CSS_REL))
    if not re.search(r"\.[a-z][\w-]*\s*\{", css):
        problems.append("smoke-action.css 至少要有一条类选择器的规则")
    problems += scan_forbidden(read_rel(CSS_REL), "smoke-action.css")
    fail_if(problems, "入口、对话框与样式（D05–D07）")


def test_s06_package_tests():
    """S06 / D10、合同第八节：执行端的五份文件在位——smoke-routes.test.ts（两个登记表、409、取消、服务侧时限）、smoke-real.test.ts（只跑 --dry-run，
    不碰真跑路由）、fake-smoke-kernel.mjs、smoke-api.test.ts（两个新导出与作业库的复位）、smoke-action.test.tsx（入口、请给一个时限、未回报、
    临时目录已保留、正在冒烟）；四份测试都不用 skip / only / todo。"""
    problems = []
    routes_test = strip_ts_comments(need_file(ROUTES_TEST_REL))
    problems += [f"smoke-routes.test.ts 里看不到「{token}」" for token in ("SMOKE_PREVIEW_ARGV", "SMOKE_RUN_ARGV", "409", "cancelled", "timed_out")
                 if token not in routes_test]
    real_test = strip_ts_comments(need_file(REAL_TEST_REL))
    if "--dry-run" not in real_test:
        problems.append("smoke-real.test.ts 只许跑 --dry-run（不起 pi、不花钱）")
    if "smoke/jobs" in real_test:
        problems.append("smoke-real.test.ts 不许碰真跑路由 /api/v1/smoke/jobs（真跑会花钱，只用替身）")
    if not need_file(FAKE_KERNEL_REL).strip():
        problems.append("fake-smoke-kernel.mjs 不该是空文件")
    api_test = strip_ts_comments(need_file(API_TEST_REL))
    problems += [f"smoke-api.test.ts 里看不到「{token}」" for token in ("previewSmoke", "startSmokeJob", "resetJobStoreForTests")
                 if token not in api_test]
    action_test = strip_ts_comments(need_file(ACTION_TEST_REL))
    problems += [f"smoke-action.test.tsx 里看不到「{token}」" for token in (SMOKE_ENTRY, GIVE_TIMEOUT, NOT_REPORTED, WORKSPACE_KEPT, SMOKING_NOW)
                 if token not in action_test]
    for label, text in ((ROUTES_TEST_REL, routes_test), (REAL_TEST_REL, real_test), (API_TEST_REL, api_test), (ACTION_TEST_REL, action_test)):
        if re.search(r"^\s*it\(", text, re.M) is None:
            problems.append(f"{label} 要有用例")
        problems += [f"{label}：{p}" for p in _no_skip_marks(text)]
    fail_if(problems, "执行端的五份测试（合同第八节）")


# ---------------------------------------------------------------------------
# Vitest 探针一（服务）：登记表与常量、两条路由的形状、七类 400 不起子进程不建作业、409、预览的 argv 与信封、
# 真跑的 argv 与作业时限、投影与白名单。不起真内核：runner 是记 argv 的替身。
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_SERVICE = {
    "@PREVIEW_ARGV@": _js(PREVIEW_ARGV),
    "@RUN_ARGV@": _js(RUN_ARGV),
    "@PREVIEW_KEYS@": _js(list(PREVIEW_KEYS)),
    "@RESULT_KEYS@": _js(list(RESULT_KEYS)),
    "@CONFLICT@": _js(CONFLICT),
    "@BAD_REQUESTS@": _js(BAD_REQUESTS),
}

VITEST_PROBE_SERVICE = r'''// T094 门禁探针一（服务）：登记表、常量、两条路由、七类 400、409、预览与真跑的 argv、投影与白名单。runner 是替身（不起真内核）。
import { describe, expect, it } from 'vitest';
import { loads } from '@themis/base/pyjson';
import { redactJson } from '@themis/base/secrets';
import { JobTable } from '../src/jobs.ts';
import { SMOKE_RESULT_ALLOW, smokePreviewData, smokeResultData } from '../src/redaction.ts';
import { SMOKE_MARGIN_SECONDS, SMOKE_PREVIEW_ARGV, SMOKE_PREVIEW_SECONDS, SMOKE_RUN_ARGV, SMOKE_STEP_COUNT, smokeRoutes } from '../src/smokeroutes.ts';

interface Recorded { argv: readonly string[]; seconds: number; }

function plain(value: unknown): unknown {
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [String(k), plain(v)]));
  if (Array.isArray(value)) return value.map(plain);
  return value;
}
const keysOf = (value: unknown): string[] => Object.keys(plain(value) as object);
const field = (value: unknown, key: string): unknown => (plain(value) as Record<string, unknown>)[key];
// JSON.stringify 遇到 bigint 会抛错：写成带 n 后缀的文字，只用来查「多出的键不在」
const jsonOf = (value: unknown): string => JSON.stringify(plain(value), (_key, item) => (typeof item === 'bigint' ? `${item}n` : item));
// 不经 plain 的原值：bigint 与 number 要分得清
const raw = (value: unknown, key: string): unknown => (value instanceof Map ? value.get(key) : undefined);

const BAD = @BAD_REQUESTS@;

function makeRunner() {
  const runs: Recorded[] = [];
  const replies: Array<() => unknown> = [];
  const runner = {
    canAccept: () => true,
    run(argv: readonly string[], seconds: number): Promise<unknown> {
      runs.push({ argv, seconds });
      const next = replies.shift();
      return next ? Promise.resolve(next()) : new Promise(() => {});
    },
  };
  return { runner: runner as never, runs, replies };
}

const VALID = { provider: 'p1', model: 'm1', thinking: 'low', timeout: 120 };
const PREVIEW = {
  schema_version: 'smoke.v1', dry_run: true, provider: 'p1', model: 'm1', thinking: 'low', timeout: 120,
  steps: ['no_tools', 'tools'], credential_env: ['P1_API_KEY'], max_seconds: 240, notice: '会联网、会花钱，最长 240 秒', extra: '内核多给的',
};

const completed = (exitCode: number, stdout: string, stderr = '') => () => ({
  kind: 'completed', stdout, stderr, result: { exit_code: exitCode, wall_seconds: 0.2 },
});

async function call(route: { handle: (...args: unknown[]) => unknown }, body: unknown): Promise<Response> {
  return (await route.handle({}, [], { body, request: new Request('http://127.0.0.1/x') })) as Response;
}

describe('T094 冒烟路由（服务）', () => {
  it('两个登记表与三个常量逐字；两条路由的名字、方法、路径，都不标 public', () => {
    expect([...SMOKE_PREVIEW_ARGV]).toEqual(@PREVIEW_ARGV@);
    expect([...SMOKE_RUN_ARGV]).toEqual(@RUN_ARGV@);
    expect(SMOKE_RUN_ARGV.includes('--dry-run')).toBe(false);
    expect(SMOKE_PREVIEW_SECONDS).toBe(30);
    expect(SMOKE_STEP_COUNT).toBe(2);
    expect(SMOKE_MARGIN_SECONDS).toBe(120);
    const { runner } = makeRunner();
    const routes = smokeRoutes(runner, new JobTable());
    expect(routes.map((r) => r.name)).toEqual(['api.smoke.preview', 'api.smoke.jobs']);
    expect(routes.every((r) => r.method === 'POST')).toBe(true);
    expect(routes.every((r) => r.public !== true)).toBe(true);
    expect(routes[0]!.pattern.test('/api/v1/smoke/preview')).toBe(true);
    expect(routes[1]!.pattern.test('/api/v1/smoke/jobs')).toBe(true);
  });

  it('七类 400：两条路由都回固定的提示、不回显请求里的值、不起子进程、不建作业', async () => {
    const cases: Array<[string, unknown]> = [
      ['not-object', [VALID]], ['not-object', 'x'], ['not-object', 3], ['not-object', null],
      ['unknown-key', { ...VALID, extra: 1 }],
      ['missing-key', { provider: 'p1', model: 'm1', thinking: 'low' }],
      ['provider', { ...VALID, provider: '-bad' }], ['provider', { ...VALID, provider: 7 }],
      ['model', { ...VALID, model: 'a b' }],
      ['thinking', { ...VALID, thinking: 'ultra' }],
      ...[0, -1, 1.5, '300', true, null].map((t): [string, unknown] => ['timeout', { ...VALID, timeout: t }]),
    ];
    for (const name of ['api.smoke.preview', 'api.smoke.jobs']) {
      for (const [label, body] of cases) {
        const { runner, runs } = makeRunner();
        const table = new JobTable();
        const route = smokeRoutes(runner, table).find((r) => r.name === name)!;
        const response = await call(route, body);
        const text = await response.text();
        expect(response.status, `${name} ${label} ${JSON.stringify(body)} 应 400`).toBe(400);
        expect(text, `${name} ${label} 的提示应固定`).toContain((BAD as Record<string, string>)[label]!);
        expect(runs.length, `${name} ${label} 不起子进程`).toBe(0);
        expect(table.active(), `${name} ${label} 不建作业`).toBe(0);
      }
    }
  });

  it('预览：argv 逐字（--opt=值，末尾 --dry-run --json）、时限 30；信封七字段、data 十个键按序、credential_env 与 notice 原文在、多出的键不在', async () => {
    const { runner, runs, replies } = makeRunner();
    replies.push(completed(0, JSON.stringify(PREVIEW)));
    const route = smokeRoutes(runner, new JobTable())[0]!;
    const response = await call(route, VALID);
    expect(response.status).toBe(200);
    expect(runs.length).toBe(1);
    expect([...runs[0]!.argv]).toEqual(['smoke', '--provider=p1', '--model=m1', '--thinking=low', '--timeout=120', '--dry-run', '--json']);
    expect(runs[0]!.seconds).toBe(30);
    const env = JSON.parse(await response.text()) as Record<string, unknown>;
    expect(Object.keys(env).sort()).toEqual(['command', 'data', 'elapsed_ms', 'exit_code', 'messages', 'ok', 'output'].sort());
    expect(env['ok']).toBe(true);
    expect(keysOf(env['data'])).toEqual(@PREVIEW_KEYS@);
    expect(field(env['data'], 'credential_env')).toEqual(['P1_API_KEY']);
    expect(field(env['data'], 'notice')).toBe('会联网、会花钱，最长 240 秒');
    expect(JSON.stringify(env['data'])).not.toContain('内核多给的');
  });

  it('预览失败：内核退出 1 且 stdout 不是 JSON → ok false、data null、messages 只有 stderr 里 ERROR/WARN 开头的行', async () => {
    const { runner, replies } = makeRunner();
    replies.push(completed(1, 'oops', 'ERROR: 找不到 pi\n普通的一行\nWARN: 顺带一句\n'));
    const response = await call(smokeRoutes(runner, new JobTable())[0]!, VALID);
    const env = JSON.parse(await response.text()) as Record<string, unknown>;
    expect(env['ok']).toBe(false);
    expect(env['data']).toBeNull();
    expect(env['messages']).toEqual(['ERROR: 找不到 pi', 'WARN: 顺带一句']);
  });

  it('真跑：argv 不带 --dry-run；作业 kind 是 smoke、时限 = 2 × timeout + 120；201 正文是八键作业对象（不套信封）', async () => {
    const { runner, runs } = makeRunner();
    const table = new JobTable();
    const response = await call(smokeRoutes(runner, table)[1]!, VALID);
    expect(response.status).toBe(201);
    expect(runs.length).toBe(1);
    expect([...runs[0]!.argv]).toEqual(['smoke', '--provider=p1', '--model=m1', '--thinking=low', '--timeout=120', '--json']);
    expect(runs[0]!.seconds).toBe(2 * 120 + 120);
    const job = JSON.parse(await response.text()) as Record<string, unknown>;
    expect(Object.keys(job).sort()).toEqual(['created_ms', 'envelope', 'finished_ms', 'id', 'kind', 'reason', 'started_ms', 'state'].sort());
    expect(job['kind']).toBe('smoke');
    expect(table.findActive('smoke')?.timeoutSeconds).toBe(2 * 120 + 120);
  });

  it('表里已有未终态的 smoke 作业 → 409「已经有一个冒烟在跑」，不起子进程', async () => {
    const { runner, runs } = makeRunner();
    const table = new JobTable();
    expect(table.create('smoke', SMOKE_RUN_ARGV, 60, Date.now())).not.toBeNull();
    const response = await call(smokeRoutes(runner, table)[1]!, VALID);
    expect(response.status).toBe(409);
    expect(await response.text()).toContain(@CONFLICT@);
    expect(runs.length).toBe(0);
  });

  it('投影与白名单：预览十个键按序、多出的键被拦；结果十六个键按序、workspace 非 null 变 <redacted>、三项 token 放行 bigint、reasons 原文保留', () => {
    // 生产路径的输入是 pyjson loads 的结果（对象是 Map、整数是 bigint），探针照同一条路造输入（合同第三节：照 hubTurnsData 的写法）。
    const preview = smokePreviewData(loads(JSON.stringify(PREVIEW)) as never);
    expect(keysOf(preview)).toEqual(@PREVIEW_KEYS@);
    expect(field(preview, 'credential_env')).toEqual(['P1_API_KEY']);
    expect(jsonOf(preview)).not.toContain('内核多给的');
    const result = loads([
      '{"schema_version":"smoke.v1","dry_run":false,"provider":"p1","model":"m1","thinking":"low","timeout":120,"pi_version":"0.5.0",',
      '"ok":false,"exit_code":1,"wall_seconds":12.5,"cost_usd":0.0123,"prompt_tokens":null,"cache_read_tokens":300,"output_tokens":20,',
      '"workspace":"/Users/someone/tmp/x","extra":"内核多给的",',
      '"steps":[{"name":"no_tools","ok":true,"wall_seconds":5.5,"exit_code":0,"timed_out":false,"reasons":["模型没有回答","超时 7 秒"],',
      '"cost_usd":null,"prompt_tokens":null,"cache_read_tokens":null,"output_tokens":null}]}',
    ].join('')) as Map<string, unknown>;
    expect(typeof result.get('exit_code'), '夹具自检：整数经 loads 是 bigint').toBe('bigint');
    const out = smokeResultData(result as never);
    expect(keysOf(out)).toEqual(@RESULT_KEYS@);
    expect(jsonOf(out)).not.toContain('内核多给的');
    // 白名单跟在投影后面（合同：先投影拦下多出的键，再交给白名单）。接线放在投影函数里还是路由里合同没写（hubTurnsData 的先例是
    // 路由里接），门禁不钉：探针自己再接一次，两种接法都成立（白名单是幂等的）。
    const safe = redactJson(out, SMOKE_RESULT_ALLOW);
    expect(field(safe, 'workspace')).toBe('<redacted>');
    // 值原样放行（base 的 redactJson 命中白名单就原样保留）：bigint 进出的不该被遮；归不归一成 number 合同没说，两种都认。
    expect([300n, 300]).toContain(raw(safe, 'cache_read_tokens'));
    expect([1n, 1]).toContain(raw(safe, 'exit_code'));
    const step = (field(safe, 'steps') as Array<Record<string, unknown>>)[0]!;
    expect(step['reasons']).toEqual(['模型没有回答', '超时 7 秒']);
    expect(step['prompt_tokens']).toBeNull();
    const kept = redactJson(smokeResultData(new Map(result).set('workspace', null) as never), SMOKE_RESULT_ALLOW);
    expect(field(kept, 'workspace')).toBeNull();
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二（前端）：直接渲染 profile 表，经 setLiveClientForTests 注入按路径回话的假客户端；假计时器推进轮询。
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_WEB = {
    "@SMOKE_ENTRY@": _js(SMOKE_ENTRY),
    "@GIVE_TIMEOUT@": _js(GIVE_TIMEOUT),
    "@NOT_REPORTED@": _js(NOT_REPORTED),
    "@WORKSPACE_KEPT@": _js(WORKSPACE_KEPT),
    "@SMOKING_NOW@": _js(SMOKING_NOW),
    "@CARD_FAILED@": _js(CARD_FAILED),
    "@CARD_PROGRESS@": _js(CARD_PROGRESS),
    "@CONFIRM_LINES@": _js(list(CONFIRM_LINES)),
}

VITEST_PROBE_WEB = r'''// T094 门禁探针二（前端）：[冒烟…] 只在 provider 与 model 都有的行；点它先取预览；确认框几行与时限；确认后才起作业；
// 进行中可取消、别的行显示「正在冒烟 p/m」；结束后逐步显示；冒烟没过时同样逐步显示。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfilesTable } from '../src/pages/readonly1/roles-ProfilesTable';
import { resetJobStoreForTests } from '../src/jobs/jobStore';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

interface Raw { status: number; body: unknown; }
interface Call { via: string; path: string; body: unknown; timeout: number | undefined; }
const PREVIEW_PATH = '/api/v1/smoke/preview';
const RUN_PATH = '/api/v1/smoke/jobs';
const JOB_PATH = '/api/v1/jobs/j1';
const CANCEL_PATH = '/api/v1/jobs/j1/cancel';

const envelopeOf = (data: unknown, exit: number, messages: string[] = []) =>
  ({ ok: exit === 0, exit_code: exit, data, output: [], messages, command: ['smoke'], elapsed_ms: 0 });
const jobOf = (state: string, envelope: unknown, id = 'j1') =>
  ({ id, kind: 'smoke', state, reason: state === 'failed' ? 'exit' : null, created_ms: 1, started_ms: 2, finished_ms: 3, envelope });
const previewOf = (timeout: number) => ({
  status: 200,
  body: envelopeOf({
    schema_version: 'smoke.v1', dry_run: true, provider: 'demo-provider', model: 'demo-model', thinking: 'low', timeout,
    steps: ['no_tools', 'tools'], credential_env: ['P_API_KEY'], max_seconds: 2 * timeout, notice: `会联网、会花钱，最长 ${2 * timeout} 秒`,
  }, 0),
});

const DATA = {
  schema_version: 'smoke.v1', dry_run: false, provider: 'demo-provider', model: 'demo-model', thinking: 'low', timeout: 300, pi_version: '0.5.0',
  ok: false, exit_code: 1, wall_seconds: 12.5, cost_usd: 0.0123, prompt_tokens: null, cache_read_tokens: null, output_tokens: null, workspace: '<redacted>',
  steps: [
    { name: 'no_tools', ok: true, wall_seconds: 5.5, exit_code: 0, timed_out: false, reasons: [], cost_usd: 0.01, prompt_tokens: 100, cache_read_tokens: 0, output_tokens: 20 },
    { name: 'tools', ok: false, wall_seconds: 7, exit_code: 1, timed_out: false, reasons: ['模型没有回答', '超时 7 秒'], cost_usd: null, prompt_tokens: null, cache_read_tokens: null, output_tokens: null },
  ],
};

const PROFILES = [
  { id: 'p-full', runtime: 'pi', adapter: 'pi', provider: 'demo-provider', model: 'demo-model', options: { thinking: 'low' }, credential_env: [] },
  { id: 'p-nomodel', runtime: 'pi', adapter: 'pi', provider: 'demo-provider', model: null, options: {}, credential_env: [] },
  { id: 'p-redacted', runtime: 'pi', adapter: 'pi', provider: '<redacted>', model: 'demo-model', options: {}, credential_env: [] },
  { id: 'p-other', runtime: 'pi', adapter: 'pi', provider: 'other-provider', model: 'other-model', options: { thinking: 'high' }, credential_env: [] },
] as never[];

// 假客户端照真实传输层（live/transport.ts）的四个方法回话：合同没钉传输方法，get/getRaw（读）与 post/postRaw（写）都接。
// 读路由：查询作业走轮询脚本 polls（缺省 running）。写路由：预览走脚本 previewReplies（缺省按请求里的时限给一份完整的预览），
// 建作业 201，取消 200。post 与 get 照真实传输层把正文归成七字段信封（作业对象不是信封 → 合成失败信封）；getRaw 与 postRaw 原样交回。
const log: Call[] = [];
let polls: Raw[] = [];
let previewReplies: Raw[] = [];

const isEnv = (body: unknown): boolean => typeof body === 'object' && body !== null && typeof (body as { ok?: unknown }).ok === 'boolean';
const notEnvelope = (status: number): Raw => ({
  status,
  body: { ok: false, exit_code: null, data: null, output: [], messages: [`ERROR: 服务的响应不是合法的 JSON（HTTP ${status}）`], command: [], elapsed_ms: 0 },
});
function attempt(reply: () => Raw): Promise<Raw> {
  try {
    return Promise.resolve(reply());
  } catch (error) {
    return Promise.reject(error);
  }
}
function readReply(path: string): Raw {
  if (path === JOB_PATH) return polls.shift() ?? { status: 200, body: jobOf('running', null) };
  throw new Error('意外的读路径 ' + path);
}
function writeReply(path: string, body: unknown): Raw {
  if (path === PREVIEW_PATH) {
    const asked = (body as { timeout?: unknown } | null)?.timeout;
    return previewReplies.shift() ?? previewOf(typeof asked === 'number' ? asked : 300);
  }
  if (path === RUN_PATH) return { status: 201, body: jobOf('running', null) };
  if (path === CANCEL_PATH) return { status: 200, body: jobOf('cancelled', null) };
  throw new Error('意外的写路径 ' + path);
}
const fakeClient = {
  get: (path: string, _query?: unknown, timeout?: number): Promise<unknown> => {
    log.push({ via: 'get', path, body: undefined, timeout });
    return attempt(() => readReply(path)).then((r) => (isEnv(r.body) ? r : notEnvelope(r.status)).body);
  },
  post: (path: string, body: unknown, timeout?: number): Promise<Raw> => {
    log.push({ via: 'post', path, body, timeout });
    return attempt(() => writeReply(path, body)).then((r) => (isEnv(r.body) ? r : notEnvelope(r.status)));
  },
  getRaw: (path: string, _query?: unknown, timeout?: number): Promise<Raw> => {
    log.push({ via: 'getRaw', path, body: undefined, timeout });
    return attempt(() => readReply(path));
  },
  postRaw: (path: string, body: unknown, timeout?: number): Promise<Raw> => {
    log.push({ via: 'postRaw', path, body, timeout });
    return attempt(() => writeReply(path, body));
  },
} as unknown as LiveClient;

const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const buttons = (el: Element | Document | null) => Array.from((el ?? document).querySelectorAll('button'));
const btn = (el: Element | Document | null, label: string) => buttons(el).find((b) => text(b) === label);
const rows = () => Array.from(document.querySelectorAll('table[aria-label="profile"] tbody tr')) as HTMLElement[];
const cell = (index: number) => rows()[index]!.lastElementChild as HTMLElement;
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const numberInput = () => dialog()!.querySelector('input[type="number"]') as HTMLInputElement;
const callsTo = (path: string) => log.filter((c) => c.path === path);
const smokeCalls = () => callsTo(PREVIEW_PATH);
const runCalls = () => callsTo(RUN_PATH);
const shape = (c: Call) => ({ path: c.path, body: c.body, timeout: c.timeout });
const PARAMS = { provider: 'demo-provider', model: 'demo-model', thinking: 'low', timeout: 300 };

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function openConfirm() {
  render(<ProfilesTable profiles={PROFILES} roles={[]} />);
  await settle();
  const entry = btn(cell(0), @SMOKE_ENTRY@);
  expect(entry, '有 provider 与 model 的行应有可点的 [冒烟…]').toBeDefined();
  fireEvent.click(entry!);
  await settle();
}
function expectLines(timeout: number) {
  const shown = text(dialog());
  for (const want of ['提供方', 'demo-provider', '模型', 'demo-model', '思考档位', 'low', '每步时限', `${timeout} 秒`, `会联网、会花钱，最长 ${2 * timeout} 秒`]) {
    expect(shown, `确认框应写「${want}」`).toContain(want);
  }
}

beforeEach(() => {
  log.length = 0;
  polls = [];
  previewReplies = [];
  resetJobStoreForTests();
  vi.useFakeTimers();
  setLiveClientForTests(fakeClient);
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  vi.useRealTimers();
});

describe('T094 profile 表的 [冒烟…]', () => {
  it('操作列次序 [编辑]、[删除]、[冒烟…]；只有 provider 与 model 都有值的行有可点的 [冒烟…]（ghost/sm）；缺一个或是 <redacted> 的行没有；平时没有对话框', () => {
    render(<ProfilesTable profiles={PROFILES} roles={[]} />);
    const entry = btn(cell(0), @SMOKE_ENTRY@);
    expect(entry, '有 provider 与 model 的行应有 [冒烟…]').toBeDefined();
    // 操作列的按钮次序合同钉死：[编辑]、[删除]、[冒烟…]（新按钮排最后，既有两个按钮的次序与文案不动）
    expect(buttons(cell(0)).map(text), '操作列的按钮次序').toEqual(['编辑', '删除', @SMOKE_ENTRY@]);
    expect(entry!.disabled, '入口平时可点（不是 DisabledAction）').toBe(false);
    expect(entry!.getAttribute('data-variant')).toBe('ghost');
    expect(entry!.getAttribute('data-size')).toBe('sm');
    for (const index of [1, 2]) {
      expect(btn(cell(index), @SMOKE_ENTRY@), `第 ${index} 行不该有 [冒烟…]`).toBeUndefined();
      expect(text(cell(index)), '原有的 [编辑] 照旧').toContain('编辑');
    }
    expect(btn(cell(3), @SMOKE_ENTRY@)).toBeDefined();
    expect(dialog()).toBeNull();
    expect(smokeCalls().length).toBe(0);
  });

  it('点 [冒烟…] 先取预览（正文恰四个键、时限 30），不起作业；确认框逐字写四行与内核的 notice；两个按钮', async () => {
    await openConfirm();
    expect(smokeCalls().map(shape)).toEqual([{ path: PREVIEW_PATH, body: PARAMS, timeout: 30 }]);
    expect(runCalls().length, '确认之前不起真跑作业').toBe(0);
    expect(text(document.body)).not.toContain('正在取预览');
    expect(dialog(), '预览到了进确认框').not.toBeNull();
    expectLines(300);
    for (const label of ['确认', '取消']) {
      expect(btn(dialog(), label), `确认框应有 [${label}]`).toBeDefined();
      expect(btn(dialog(), label)!.disabled).toBe(false);
    }
    expect(numberInput().value).toBe('300');
  });

  it('时限改了重新取预览、确认框跟着更新；为空或 0 时 [确认] 禁用并写「请给一个时限」；[取消] 关掉不起作业，再点重新取预览、重新确认', async () => {
    await openConfirm();
    const opened = smokeCalls().length;
    fireEvent.change(numberInput(), { target: { value: '120' } });
    await settle();
    if (smokeCalls().length === opened) {
      fireEvent.blur(numberInput());
      await settle();
    }
    // 只判相对增量（合同：改了就重新取一次预览），不钉预览请求的绝对总数
    expect(smokeCalls().length, '改了时限要再取一次预览').toBeGreaterThan(opened);
    expect(shape(smokeCalls().at(-1)!).body).toEqual({ ...PARAMS, timeout: 120 });
    expectLines(120);
    for (const bad of ['', '0']) {
      fireEvent.change(numberInput(), { target: { value: bad } });
      await settle();
      expect(btn(dialog(), '确认')!.disabled, `时限「${bad}」时 [确认] 禁用`).toBe(true);
      expect(text(dialog())).toContain(@GIVE_TIMEOUT@);
    }
    fireEvent.change(numberInput(), { target: { value: '120' } });
    await settle();
    expect(btn(dialog(), '确认')!.disabled, '时限合格后 [确认] 可点').toBe(false);
    expect(text(dialog())).not.toContain(@GIVE_TIMEOUT@);
    fireEvent.click(btn(dialog(), '取消')!);
    await settle();
    expect(dialog(), '[取消] 关掉确认框').toBeNull();
    expect(runCalls().length, '没点 [确认] 不起作业').toBe(0);
    const closed = smokeCalls().length;
    fireEvent.click(btn(cell(0), @SMOKE_ENTRY@)!);
    await settle();
    expect(smokeCalls().length, '每次点 [冒烟…] 都重新取预览（没有记住确认）').toBeGreaterThan(closed);
    expect(dialog(), '重新进确认框').not.toBeNull();
    expect(runCalls().length).toBe(0);
  });

  it('确认后才起作业（正文恰四个键、时限 15）；进行中显示进度、已用秒数与 [取消]，别的行显示「正在冒烟 p/m」；结束后逐步显示', async () => {
    await openConfirm();
    fireEvent.click(btn(dialog(), '确认')!);
    await settle();
    expect(runCalls().map(shape)).toEqual([{ path: RUN_PATH, body: PARAMS, timeout: 15 }]);
    const bar = dialog()!.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-label')).toBe(@CARD_PROGRESS@);
    expect(text(dialog())).toContain('已用 0 秒');
    const cancel = btn(dialog(), '取消');
    expect(cancel, '作业阶段有 [取消]').toBeDefined();
    expect(cancel!.disabled).toBe(false);
    expect(text(cell(3))).toContain(@SMOKING_NOW@ + 'demo-provider/demo-model');
    expect(btn(cell(3), @SMOKE_ENTRY@), '冒烟进行中别的行不放可点的 [冒烟…]').toBeUndefined();
    expect(btn(cell(0), '取消'), '本行显示 [取消]').toBeDefined();
    // 查询的缺省回话是 running：推进 1000 毫秒后作业仍在跑（既有作业库创建后 0 毫秒先查一次、之后每 1000 毫秒一次），已用秒数走一格；
    // 终态的下一条回话放在触发下一次查询的 tick 之前
    await tick(1000);
    expect(callsTo(JOB_PATH).length, '作业阶段照既有节奏轮询作业').toBeGreaterThan(0);
    expect(btn(dialog(), '取消'), '已用秒数在作业仍在跑的时点判').toBeDefined();
    expect(text(dialog())).toContain('已用 1 秒');
    polls = [{ status: 200, body: jobOf('failed', envelopeOf(DATA, 1)) }];
    await tick(1000);
    const shown = text(dialog());
    for (const want of ['no_tools', 'tools', '通过', '没过', '模型没有回答', '超时 7 秒', '用时', '花费', @NOT_REPORTED@, '合计', @WORKSPACE_KEPT@]) {
      expect(shown, `结果应有「${want}」`).toContain(want);
    }
    expect(btn(cell(3), @SMOKE_ENTRY@)?.disabled, '作业结束后别的行恢复可点').toBe(false);
    expect(runCalls().length, '界面不自动重发真跑').toBe(1);
  });

  it('作业阶段 [取消] 走既有的取消路由，终态「已取消」；服务侧出错时照 JobCard 显示失败标题与内核报错原文；服务侧时限到显示超时句', async () => {
    await openConfirm();
    polls = [{ status: 200, body: jobOf('running', null) }];
    fireEvent.click(btn(dialog(), '确认')!);
    await settle();
    await tick(1000);
    fireEvent.click(btn(dialog(), '取消')!);
    await settle();
    expect(callsTo(CANCEL_PATH).some((c) => JSON.stringify(c.body) === '{}')).toBe(true);
    polls = [{ status: 200, body: jobOf('cancelled', null) }];
    await tick(1000);
    expect(text(dialog())).toContain('已取消');
    cleanup();
    resetJobStoreForTests();
    polls = [{ status: 200, body: jobOf('failed', { ok: false, exit_code: null, data: null, output: [], messages: ['ERROR: 起不了内核子进程'], command: [], elapsed_ms: 0 }) }];
    await openConfirm();
    fireEvent.click(btn(dialog(), '确认')!);
    await settle();
    await tick(1000);
    expect(text(dialog())).toContain(@CARD_FAILED@);
    expect(text(dialog())).toContain('ERROR: 起不了内核子进程');
    expect(text(dialog())).not.toContain('no_tools');
    cleanup();
    resetJobStoreForTests();
    polls = [{ status: 200, body: jobOf('timed_out', null) }];
    await openConfirm();
    fireEvent.click(btn(dialog(), '确认')!);
    await settle();
    await tick(1000);
    expect(text(dialog())).toContain(`超时（超过 ${2 * 300 + 120} 秒），已停止`);
  });
});
'''

# ---------------------------------------------------------------------------
# 会话级夹具：Vitest 探针（照 t091 / t092 门禁的写法；候选里还没有本片的标记时不调 npm、不起 vitest）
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
    (SERVICE_REL, "SMOKE_PREVIEW_ARGV"),
    (API_REL, "previewSmoke"),
    (ACTION_REL, GIVE_TIMEOUT),
)


def t094_marker_present():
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
    name = f"t094-gate-probe-{uuid.uuid4().hex[:12]}.test.ts"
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
    name = f"probe-{uuid.uuid4().hex[:12]}-t094-web.test.tsx"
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
    present, marks = t094_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T094 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 smokeroutes.ts 的 SMOKE_PREVIEW_ARGV、api.ts 的 previewSmoke 与 SmokeAction.tsx 的「请给一个时限」"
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
    """D01–D04 / 合同第一到三节：服务探针——两个 argv 登记表与三个常量逐字；两条路由的名字、方法、路径、不标 public；
    七类 400 在两条路由上都回固定提示、不起子进程、不建作业；预览的 argv（--opt=值、--dry-run --json）与时限 30，信封七字段、
    data 十个键按序；预览失败 data 为 null；真跑的 argv 不带 --dry-run、作业时限 2×timeout+120、201 八键；已有在跑的冒烟 409；
    投影拦下多出的键、workspace 非 null 变 <redacted>、token 与 reasons 原文保留。"""
    assert_probe_ok(pipeline, "service")


def test_d02_web_probe(pipeline):
    """D05–D07 / 合同第七节：前端探针——操作列次序 [编辑]、[删除]、[冒烟…]；[冒烟…] 只在 provider 与 model 都有的行且平时可点；点它先取预览（四个键、时限 30）；
    确认框逐字几行与 notice；改时限重新取预览；为空或 0 时 [确认] 禁用并写「请给一个时限」；[取消] 不起作业、再点重新取预览；
    确认后起作业（时限 15），进行中显示进度、已用秒数与 [取消]，别的行「正在冒烟 p/m」；结束后逐步显示、没回报写「未回报」、
    「临时目录已保留」；[取消] 走既有取消路由；服务侧出错显示「冒烟失败」与原文；服务侧时限到显示超时句（timeoutSeconds）。"""
    assert_probe_ok(pipeline, "web")
