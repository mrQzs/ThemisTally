# -*- coding: utf-8 -*-
"""T097 战前门禁（服务侧，D2c 片 A）：config hub recheck 与 config hub sweep 从 PENDING 挪进开放的写命令集合——登记与校验、argv、
令牌与 sweep 的写路由、recheck 的作业路由、作业 kind 与查法、预览白名单与 recheck 结果白名单、替身、被钉住的用例、README
（合同 t097-desktop-hub-unstick.v2，基线 3d556e52）。

断言范围（DoD 对照）：

- S01 / D01：``WRITE_ACTIONS`` 登记 ``hub.recheck``（必填 task、可选 attempt）与 ``hub.sweep``（无必填键），逐字；旧 17 个 action 都在；
  attempt 的形状正则是模块级常量（照 ``HUB_TASK_RE`` 的写法），``validValue`` 加 attempt 一支引它（字符串且整串过 ``^attempt-[0-9]{3}$``）。
- S02 / D02、D03：``OPEN_WRITE_COMMAND_PATHS`` 含两条新命令、旧 17 条都在；``PENDING_WRITE_COMMAND_PATHS`` 导出保留且是空数组；
  ``WRITE_ARGV`` 两行示例逐字；``buildWriteArgv`` 两条分支的记号与次序，没有四个开关；17 时代那五种条数说法一处都不留，
  条数写成 18 条写路由 / 19 个写 action / 20 条示例 / 恰好 19 条。
- S03 / D04、D05：两条带锚点的令牌正则与 scripts/kit_roles.py 同一份、都是模块级常量，``checkPreview`` 引到它们，旧的三条一字不改；
  ``executeWrite`` 补 --json 的那一句逐字、``runWrite`` 里退出 3 转 409 认 hub.sweep；写路由 ``api.hub.sweep`` 在位，旧路由名都在。
- S04 / D06、D07、D08：``hubrecheckroutes.ts`` 导出 ``hubRecheckRoutes``、``HUB_RECHECK_JOB_SECONDS = 10800``、覆盖键 job.hub-recheck；
  路由 ``api.hub.tasks.recheck``（POST、路径逐字、不标 public）；四类 400、三种 409、两个 503 的提示逐字；处理链的次序
  （findActiveTask → canAccept → create → consume）；作业 kind 是 "hub-recheck"；七种终态的记号。
- S05 / D06、D08：jobs.ts 的 kind 联合末尾加 "hub-recheck"（至少两处）、新增 ``findActiveTask``、``JobKind`` 六项不动；server.ts 两批路由各并进
  ``hubRecheckRoutes(``（在 smokeRoutes 之后）并 import。
- S06 / D09：``PREVIEW_ALLOW`` 末尾追加 recheck 与 sweep 的预览叶子（路径、校验器照合同，各恰好一条、都排在 running_turns 之后）、
  preview.task_id 仍只有一条；三个新校验器导出；``HUB_RECHECK_RESULT_ALLOW`` 八个路径与 ``hubRecheckResultData``；白名单里仍无 state / unreadable。
- S07 / D11：README 的写路由表多一行、「写操作」另起两条讲到两个 action、条数改成 18、被钉住的句子与「14 条写路由」仍在。
- S08 / D10：write-argv.test.ts 的五处改法、redaction.test.ts 追加的 describe、替身的五处（对象字面量之后新加的两行、stateFor 两支、
  预览一支的叶子、两档新计划）与它在 node 下实跑、t083 与 t086 两代门禁放开的那几行、两份新用例文件在位；这些文件里没有 skip/only/todo。
- S09：``WRITE_ARGV`` 两行示例过内核真正的解析器，解析器不收 --yes。
- 行为探针（``pipeline`` 会话级夹具下的 Vitest 探针：400 / 409 / 503、起作业的 argv 与时限、七种终态、白名单放行与遮蔽、sweep 执行的 argv）
  本版没有写进来（门禁端回合时限到点，见交付信的偏离）；合同第十节的两份替身用例（V01）先顶这一层，终审裁定是否补一轮热修补。

基线上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：模块级只导入标准库，
仓库文件的读取都在用例函数里；S01–S09 不起 vitest（S08 用 node 把替身实跑几回；S09 在进程内 import scripts/kit_config.py），
全量 pytest 里照常跑，没有用到 ``pipeline`` 夹具的用例。

门禁端按最合理读法定下的地方（交付信「下游须知」里列出，终审可改）：见 ``ASSUMPTIONS``。
"""

import contextlib
import io
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import uuid
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
TS = REPO_ROOT / "ts"

WRITEROUTES_REL = "ts/packages/ui/src/writeroutes.ts"
RECHECK_ROUTES_REL = "ts/packages/ui/src/hubrecheckroutes.ts"
JOBS_REL = "ts/packages/ui/src/jobs.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
SERVER_REL = "ts/packages/ui/src/server.ts"
README_REL = "ts/packages/ui/README.md"
ARGV_TEST_REL = "ts/packages/ui/test/write-argv.test.ts"
REDACTION_TEST_REL = "ts/packages/ui/test/redaction.test.ts"
FAKE_KERNEL_REL = "ts/packages/ui/test/fixtures/fake-write-kernel.mjs"
SWEEP_TEST_REL = "ts/packages/ui/test/hub-sweep-routes.test.ts"
RECHECK_TEST_REL = "ts/packages/ui/test/hub-recheck-routes.test.ts"
T083_GATE_REL = "tests/test_gate_t083_baseline.py"
T086_GATE_REL = "tests/test_gate_t086_baseline.py"
KIT_ROLES_REL = "scripts/kit_roles.py"

VITEST_REL = TS / "node_modules" / "vitest" / "vitest.mjs"

RECHECK = "hub.recheck"
SWEEP = "hub.sweep"
TASK = "T097"
ATTEMPT = "attempt-001"
HEAD = "a" * 40
HEX64 = "b" * 64
RECHECK_TOKEN = "v1;task=" + HEX64 + ";attempt=" + "c" * 64
SWEEP_TOKEN = "v1;sweep=" + HEX64

OLD_ACTIONS_17 = (
    "role.set", "preset.use", "preset.save", "preset.remove", "config.rollback", "plugin.enable", "plugin.disable",
    "profile.add", "profile.edit", "profile.remove", "runtime.add", "runtime.remove", "hub.set", "hub.unset", "hub.reply",
    "hub.stop", "hub.budget",
)
OPEN_17 = (
    "config role set", "config preset use", "config preset save", "config preset remove", "config rollback", "plugins enable",
    "plugins disable", "config profile add", "config profile edit", "config profile remove", "config runtime add",
    "config runtime remove", "config hub set", "config hub unset", "config hub reply", "config hub stop", "config hub budget",
)
OLD_ARGV_KEYS_18 = (
    "role.set", "role.set.profile", "preset.use", "preset.save", "preset.remove", "config.rollback", "plugin.enable",
    "plugin.disable", "profile.add", "profile.edit", "profile.remove", "runtime.add", "runtime.remove", "hub.set", "hub.unset",
    "hub.reply", "hub.stop", "hub.budget",
)
OLD_ROUTES = (
    "api.preview", "api.roles.set", "api.presets.use", "api.presets.save", "api.presets.remove", "api.config.rollback",
    "api.plugins.enable", "api.plugins.disable", "api.profiles.add", "api.profiles.edit", "api.profiles.remove",
    "api.runtimes.add", "api.runtimes.remove", "api.hub.roles.set", "api.hub.roles.unset", "api.hub.inbox.reply",
    "api.hub.tasks.stop", "api.hub.tasks.budget", "api.operations.get",
)
JOB_KIND_WANT = 'export type JobKind = "doctor" | "doctor-record" | "runtime-scan" | "runtime-probe" | "models" | "search";'

STATE_RE_WANT = "const STATE_RE = /^v1(?:;(?:config|local)=(?:[0-9a-f]{64}|absent))+$/u;"
REPLY_RE_WANT = ("const HUB_REPLY_STATE_RE = /^v1;letter=(?:[0-9a-f]{64}|absent);replies=(?:[0-9a-f]{64}|absent);"
                 "task=(?:[0-9a-f]{64}|absent)$/u;")
STOP_RE_WANT = "/^v1;task=(?:[0-9a-f]{64}|absent)$/u"
BUDGET_RE_WANT = "/^v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)$/u"
# 三条新正则：正则字面量单独留一份（传给 _uses_regex 与模块级声明检查），整条声明由它拼出（逐字钉名字与写法）
RECHECK_RE_BODY = "/^v1;task=(?:[0-9a-f]{64}|absent);attempt=(?:[0-9a-f]{64}|absent)$/u"
SWEEP_RE_BODY = "/^v1;sweep=[0-9a-f]{64}$/u"
ATTEMPT_RE_BODY = "/^attempt-[0-9]{3}$/u"
RECHECK_RE_WANT = "const HUB_RECHECK_STATE_RE = " + RECHECK_RE_BODY + ";"
SWEEP_RE_WANT = "const HUB_SWEEP_STATE_RE = " + SWEEP_RE_BODY + ";"

SPEC_RECHECK_WANT = '"hub.recheck": { required: ["task"], optional: ["attempt"] }'
SPEC_SWEEP_WANT = '"hub.sweep": { required: [], optional: [] }'
ARGV_RECHECK_WANT = '"hub.recheck": ["config", "hub", "recheck", "--task=T097", "--attempt=attempt-001"]'
ARGV_SWEEP_WANT = '"hub.sweep": ["config", "hub", "sweep"]'
PATTERN_SWEEP_WANT = "pattern: /^\\/api\\/v1\\/hub\\/sweep$/u"
PATTERN_RECHECK_WANT = "pattern: /^\\/api\\/v1\\/hub\\/tasks\\/([^/]+)\\/recheck$/u"
JSON_ACTIONS_WANT = 'action === "hub.reply" || action === "hub.stop" || action === "hub.budget" || action === "hub.sweep"'
EXIT3_WANT = 'op.action === "hub.stop" || op.action === "hub.budget" || op.action === "hub.sweep"'

# 合同第五节：PREVIEW_ALLOW 末尾追加的叶子（路径 → 校验器；枚举按取值比，不看引号与空白）
RECHECK_PREVIEW_LEAVES = (
    (("preview", "attempt"), ("fn", "allowAttemptName")),
    (("preview", "stage"), ("fn", "allowPreviewText")),
    (("preview", "interrupted"), ("enum", ("true", "false"))),
    (("preview", "attempt_state"), ("fn", "allowPreviewText")),
    (("preview", "run_exit"), ("fn", "allowNonNegativeInt")),
    (("preview", "last_check", "check_ok"), ("enum", ("true", "false"))),
    (("preview", "last_check", "check_exit"), ("fn", "allowNonNegativeInt")),
    (("preview", "last_check", "status"), ("fn", "allowPreviewText")),
    (("preview", "last_check", "scope_violations"), ("fn", "allowNonNegativeInt")),
    (("preview", "heavy_lane"), ("enum", ("true",))),
    (("preview", "lane_holder"), ("fn", "allowNullablePreviewText")),
)
SWEEP_PREVIEW_LEAVES = (
    (("preview", "head"), ("fn", "allowSha1_40")),
    (("preview", "last", "head"), ("fn", "allowSha1_40")),
    (("preview", "last", "at"), ("fn", "allowIsoSecondUtc")),
    (("preview", "last", "exit"), ("fn", "allowNonNegativeInt")),
    (("preview", "last", "passed"), ("enum", ("true", "false"))),
    (("preview", "last", "flaky", "*"), ("fn", "allowPreviewText")),
    (("preview", "last", "gates"), ("fn", "allowNonNegativeInt")),
    (("preview", "running"), ("enum", ("true", "false"))),
    (("preview", "pending"), ("enum", ("true", "false"))),
)
RESULT_LEAVES = (
    (("task_id",), ("fn", "allowHubTaskId")),
    (("attempt",), ("fn", "allowAttemptName")),
    (("check_ok",), ("enum", ("true", "false"))),
    (("status",), ("fn", "allowPreviewText")),
    (("check_exit",), ("fn", "allowNonNegativeInt")),
    (("scope_violations",), ("fn", "allowNonNegativeInt")),
    (("audit",), ("fn", "allowAuditId")),
    (("notes", "*"), ("fn", "allowPreviewText")),
)
TASK_ID_ENTRY = (("preview", "task_id"), ("fn", "allowHubLetterTaskId"))

# 合同第四节的提示原文
BAD_REQUESTS = {
    "not-object": "请求体必须是 JSON 对象",
    "unknown-key": "请求体含有未知键",
    "task": "task 不合法",
    "attempt": "attempt 不合法",
}
CONFIRM_409 = "确认号无效、已过期或已用过：请重新预览"
ARGV_409 = "确认号与这次请求的参数不符：请重新预览"
PREVIEW_500 = "内核的预览不合格"
CONFLICT = "这个主任务已经有一个重新核验在跑"
BUSY = "服务繁忙，请稍后重试"
FULL = "作业表已满，请稍后重试"
BUSY_LINE = "ERROR: T097 的执行端正在办：等它交付再重新核验（这时确认会被拒绝，稍后再试）"
KIND = "hub-recheck"
RESULT_KEYS = ("task_id", "attempt", "check_ok", "status", "check_exit", "scope_violations", "audit", "notes")

# S07：README 里被钉住的句子与既有段落（t042、t076、t080、t083、t086、t089 逐字钉着；本片只核对「仍在」）
README_KEEP = (
    "23 条读路由、预览、14 条写路由", "本片加的 23 条只读数据路由", "## 日志跟随", "状态码：201 作业创建成功",
    "**作业表只在内存里**", "第 2 片加 20 条只读数据路由",
)
README_ROW_WANT = "POST /api/v1/hub/sweep    config hub sweep（90 秒）"
README_SECTION_TOKENS = (SWEEP, RECHECK, "--json", "v1;sweep=", "v1;task=", ";attempt=", "10800", KIND, "check_ok", "exit_code",
                         "check --fresh", "重活车道")
README_LIMIT_TOKENS = ("hub reply", "hub stop", "hub budget", "hub sweep")

# S08：替身里 T019 点名、一个都不许少的记号
FAKE_KERNEL_MARKS = (
    "FAKE_KERNEL_REPORT", "FAKE_WRITE_PREVIEW", "FAKE_WRITE_PLAN", "FAKE_WRITE_GATE", "FAKE_WRITE_BEGIN", "--dry-run",
    "--expect-state", '"ok"', '"stale"', '"audit-fail"', '"pause"',
)
OLD_COUNT_NOTES = ("17 条写路由", "17 个写 action", "17 条写命令", "18 条示例", "恰好 17 条",
                   "十五条写路由", "十五个写 action", "十五条写命令", "十六条示例", "恰好 15 条",
                   "十四条写路由", "十四个写 action", "十五条示例", "恰好 14 条")
NEW_COUNT_NOTES = (("18 条写路由", r"18\s*条写路由"), ("19 个写 action", r"19\s*个写\s*action"), ("20 条示例", r"20\s*条示例"),
                   ("恰好 19 条", r"恰好\s*19\s*条"))
W3_RECHECK_WANT = '"hub.recheck": { task: "T097", attempt: "attempt-001" }'
W3_SWEEP_WANT = '"hub.sweep": {}'

SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")

ASSUMPTIONS = (
    "W3 里 hub.sweep 的示例写成 { }（无参数）；写成不带空格的 {} 也认（比对形去空白）",
    "buildWriteArgv 的 hub.sweep 分支按「分支里出现 [\"config\", \"hub\", \"sweep\"] 这个数组字面量」判（去空白、单引号当双引号）",
    "hubrecheckroutes.ts 的处理链次序按源码里 findActiveTask( → canAccept( → .create( → .consume( 的先后判（去注释后）",
    "作业终态里退出 2/3/4 的 data：stdout 不是 JSON 时是 null（合同第四节：解析不出来是 null）；执行端的 hub-recheck-routes.test.ts 按这一种写",
    "行为探针本版没写：合同第十节两份替身用例里的 400 / 409 / 503、七种终态、argv 逐项与白名单放行/遮蔽，终审按 V01 的结果裁定是否补热修补",
    "替身实跑时 config hub recheck / config hub sweep 的预览 argv 按 WRITE_ARGV 的示例行加 --dry-run --json 拼出",
)

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)
_ALLOW_ENTRY = re.compile(r"\[\s*\[([^\]]*)\]\s*,\s*(allowEnum\s*\(([^()]*)\)|[A-Za-z_$][\w$]*)\s*\]")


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


def _squash(text):
    return re.sub(r"\s+", "", text)


def _one_quote(text):
    return text.replace("'", '"')


def _flat(text):
    """逐字片段的比对形：去空白、单引号当双引号。"""
    return _squash(_one_quote(text))


def strip_ts_comments(text):
    """TS 的行注释与块注释（同一遍从左往右认；字符串里的 :// 不算注释）。"""
    return _TS_COMMENT.sub("", text)


def _block(text, start_marker, end_marker):
    """从 start_marker 起到 end_marker 止的一段（声明后的数组字面量用）；找不到给空串。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


def _fn_region(code, head):
    """去注释后的 code 里，从 head 那个声明起、到下一个顶层声明之前的一段；找不到给空串。"""
    start = code.find(head)
    if start < 0:
        return ""
    ends = [at for at in (code.find("\nexport ", start + 1), code.find("\nfunction ", start + 1),
                          code.find("\nasync function ", start + 1), code.find("\nconst ", start + 1),
                          code.find("\ninterface ", start + 1), code.find("\ntype ", start + 1)) if at >= 0]
    return code[start:min(ends) if ends else len(code)]


def _case_region(code, label):
    """switch 里从 label 那个 case 起到下一个 case / default 之前的一段（比对形）；找不到给空串。"""
    flat = _flat(code)
    start = flat.find(_flat(label))
    if start < 0:
        return ""
    ends = [at for at in (flat.find('case"', start + len(label)), flat.find("default:", start + len(label))) if at >= 0]
    return flat[start:min(ends) if ends else len(flat)]


def _ordered(text, pieces):
    """pieces 按先后次序都出现在 text 里。"""
    at = -1
    for piece in pieces:
        at = text.find(piece, at + 1)
        if at < 0:
            return False
    return True


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {problem}" for problem in problems[:40])


def _allow_entries(block):
    """白名单数组字面量里逐条写的（路径, 校验器）：枚举按取值元组给（null 记 None），其余是函数名；展开（...）来的条目不计。"""
    out = []
    for m in _ALLOW_ENTRY.finditer(_one_quote(strip_ts_comments(block))):
        path = tuple(re.findall(r'"([^"]*)"', m.group(1)))
        if m.group(2).startswith("allowEnum"):
            choices = tuple(None if part.strip() == "null" else part.strip().strip('"')
                            for part in m.group(3).split(",") if part.strip())
            out.append((path, ("enum", choices)))
        else:
            out.append((path, ("fn", m.group(2))))
    return out


def _array_after(code, marker):
    """去注释后的 code 里 `<marker> … = [ "a", "b" ]`（声明，中间可夹类型标注）或 `<marker>: [ … ]`（对象属性，marker 自带冒号）的字符串元素；
    找不到给 None（空数组给空表）。"""
    at = code.find(marker)
    if at < 0:
        return None
    found = re.search(r"[=:]\s*\[([^\]]*)\]", code[at:at + 4000])
    return None if found is None else re.findall(r'"([^"]*)"', found.group(1))


def _route_item(text, route):
    """writeRoutes() 里 name 是 route 的那一条路由（到下一条 name 之前的原文）；找不到给空串。"""
    routes = _block(text, "export function writeRoutes(", "\n];")
    quoted = _one_quote(routes)
    at = quoted.find(f'name: "{route}"')
    if at < 0:
        return ""
    nxt = quoted.find('name: "', at + 10)
    return quoted[at:nxt if nxt >= 0 else len(quoted)]


def _section(text, title):
    """README 里 title 那一节（到下一个二级标题为止）；找不到给空串。"""
    at = text.find(title)
    if at < 0:
        return ""
    nxt = text.find("\n## ", at + 1)
    return text[at:nxt if nxt >= 0 else len(text)]


def _key_statements(region, key):
    """validValue 那一段（去过注释）里 "key" 所在的语句：从它起到下一个分号为止（比对形）。"""
    flat = _flat(region)
    out = []
    for found in re.finditer(re.escape(f'"{key}"'), flat):
        end = flat.find(";", found.end())
        out.append(flat[found.end():end if end >= 0 else len(flat)])
    return out


_MODULE_CONST = r"(?m)^(?:export\s+)?const\s+(\w+)(?::[^=\n;]*)?\s*=\s*(?="


def _module_regex_names(code, literal):
    """去过注释的 code 里顶格声明的 const（模块级；函数体里的声明有缩进，不算）中，值是 literal 这个正则字面量的名字。"""
    return re.findall(_MODULE_CONST + re.escape(literal) + ")", code)


def _references_any(flat_text, names):
    """flat_text（比对形）引到了 names 里的某一个常量（按整词认）。"""
    return any(re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", flat_text) for name in names)


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_registry_and_validation():
    """S01 / D01（合同第一节）：WRITE_ACTIONS 登记 hub.recheck（必填 task、可选 attempt）与 hub.sweep（无必填键），逐字、空白不敏感，
    旧 17 个 action 的名字都还在；attempt 的形状正则是模块级常量（顶格的 const，值是 ^attempt-[0-9]{3}$ 带锚点，照 HUB_TASK_RE 的写法），
    validValue 加 attempt 一支引它（typeof 字符串 && 常量.test(value)）；task 一支既有、照用。
    每一类 400 的提示与「不回显请求里的值」没有服务探针背书（见文件头）。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    problems = []
    table = _block(code, "export const WRITE_ACTIONS", "\n};")
    if not table:
        problems.append("writeroutes.ts 应有 export const WRITE_ACTIONS（既有导出）")
    else:
        table_flat = _flat(table)
        for want in (SPEC_RECHECK_WANT, SPEC_SWEEP_WANT):
            if _flat(want) not in table_flat:
                problems.append(f"WRITE_ACTIONS 应登记（逐字，空白不敏感）：{want}")
        for name in OLD_ACTIONS_17:
            if f'"{name}":{{' not in table_flat:
                problems.append(f"WRITE_ACTIONS 的旧 action「{name}」不该被改名或删掉")
    region = _fn_region(code, "function validValue(")
    if not region:
        problems.append("writeroutes.ts 应有 validValue（既有函数）")
    else:
        statements = _key_statements(region, "attempt")
        if not statements:
            problems.append("validValue 应加 attempt 一支")
        else:
            # 合同第一节钉死的写法（照 task 支，writeroutes.ts:286）：正则是模块级常量，这一支写 typeof 字符串 && 常量.test(value)，不内联第二份
            bound = _module_regex_names(code, ATTEMPT_RE_BODY)
            if not bound:
                problems.append("attempt 的形状正则应是模块级常量：顶格的 const <名字> = /^attempt-[0-9]{3}$/u;（紧跟 HUB_TASK_RE 之后；内核的 HUB_ATTEMPT_RE）")
            typed = [s for s in statements if 'typeofvalue==="string"' in s]
            if not typed:
                problems.append("validValue 的 attempt 支应是 typeof value === \"string\" 且整串过 ^attempt-[0-9]{3}$")
            elif bound and not _references_any(" ".join(typed), bound):
                problems.append("validValue 的 attempt 支应引模块级的 attempt 正则常量（typeof value === \"string\" && HUB_ATTEMPT_RE.test(value)），不内联字面量")
        if not _key_statements(region, "task"):
            problems.append("validValue 的 task 支既有，应照用")
    for word in ("请求体必须是 JSON 对象", "action 不合法", "参数含有未知键", "参数缺少必填键"):
        if word not in code:
            problems.append(f"既有的四类 400 提示应在：{word}")
    fail_if(problems, "登记与校验（S01）")


def test_s02_argv_and_open_sets():
    """S02 / D02、D03（合同第二节）：OPEN_WRITE_COMMAND_PATHS 含 config hub recheck 与 config hub sweep 各一条、旧 17 条都在；
    PENDING 的导出保留、不再含这两条；那段注释改写成合同原文；NOT_OPEN_WRITE_COMMANDS 七条命令路径都在；WRITE_ARGV 两行示例逐字且
    旧 18 行的键都在；buildWriteArgv 两条分支的记号与次序写死，分支里没有那四个开关，整个 buildWriteArgv 里也没有；
    17 时代那五种条数说法一处都不留，条数写成 18 / 19 / 20 / 恰好 19；文件头补上两条命令。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    problems = []
    commands = ("config hub recheck", "config hub sweep")
    listed = _array_after(code, "export const OPEN_WRITE_COMMAND_PATHS")
    if listed is None:
        problems.append("writeroutes.ts 应有 export const OPEN_WRITE_COMMAND_PATHS（既有导出）")
    else:
        for command in commands:
            if listed.count(command) != 1:
                problems.append(f"OPEN_WRITE_COMMAND_PATHS 应含恰好一条「{command}」（实际 {listed.count(command)} 条）")
        for path in OPEN_17:
            if path not in listed:
                problems.append(f"OPEN_WRITE_COMMAND_PATHS 的旧命令「{path}」不该被改名或删掉")
    pending = _array_after(code, "export const PENDING_WRITE_COMMAND_PATHS")
    if pending is None:
        problems.append("PENDING_WRITE_COMMAND_PATHS 的导出应保留")
    else:
        for command in commands:
            if command in pending:
                problems.append(f"PENDING_WRITE_COMMAND_PATHS 不该再含「{command}」（本片把它挪进开放集合）")
    if "挪进开放集合（r3 第 239 轮，D2c）" not in text:
        problems.append("PENDING 那段注释应改写成「config hub recheck、config hub sweep 已挪进开放集合（r3 第 239 轮，D2c）」")
    pending_comment = text[:text.find("export const PENDING_WRITE_COMMAND_PATHS")].rsplit("/**", 1)[-1]
    for note in ("HUB_RECHECK_STATE_RE", "HUB_SWEEP_STATE_RE"):
        if note not in pending_comment:
            problems.append(f"PENDING 那段注释应提到 {note}（两条命令的令牌）")
    not_open = _block(code, "export const NOT_OPEN_WRITE_COMMANDS", "\n];")
    if not not_open:
        problems.append("writeroutes.ts 应有 NOT_OPEN_WRITE_COMMANDS（既有导出）")
    examples = _block(code, "export const WRITE_ARGV", "\n};")
    if not examples:
        problems.append("writeroutes.ts 应有 export const WRITE_ARGV（既有导出）")
    else:
        examples_flat = _flat(examples)
        for want in (ARGV_RECHECK_WANT, ARGV_SWEEP_WANT):
            if _flat(want) not in examples_flat:
                problems.append("WRITE_ARGV 应加一行示例（逐字，空白不敏感）：" + want)
        for key in OLD_ARGV_KEYS_18:
            if f'"{key}":[' not in examples_flat:
                problems.append(f"WRITE_ARGV 的旧示例「{key}」不该被删掉")
    build = _fn_region(code, "function buildWriteArgv(")
    if not build:
        problems.append("writeroutes.ts 应有 buildWriteArgv（既有函数）")
    else:
        for action, marks, array_want in ((RECHECK, ["--task=", "--attempt="], None), (SWEEP, [], '["config", "hub", "sweep"]')):
            branch = _case_region(build, f'case "{action}":')
            if not branch:
                problems.append(f'buildWriteArgv 应加 case "{action}" 分支')
                continue
            at = 0
            for mark in marks:
                found = re.search(re.escape(mark), branch[at:])
                if found is None:
                    problems.append(f"buildWriteArgv 的 {action} 分支里记号的次序应是 " + "、".join(marks) + f"；缺或次序不对：{mark}")
                    break
                at += found.end()
            if array_want is not None and _flat(array_want) not in branch:
                problems.append(f"buildWriteArgv 的 {action} 分支应返回 {array_want}（逐项，去空白）")
            for bad in ('"--task ",', '"--dry-run"', '"--json"', '"--expect-state"', '"--yes"', "`--yes`"):
                if bad in branch:
                    problems.append(f"buildWriteArgv 的 {action} 分支不该出现 {bad}（开关不取值；基础 argv 不含那四个开关）")
        if "undefined" not in _case_region(build, f'case "{RECHECK}":'):
            # 给了 attempt 才追加：分支里要有「attempt 为 undefined 时不追加」的判断（写法不钉）
            problems.append("buildWriteArgv 的 hub.recheck 分支应是「给了 attempt 再追加 --attempt=」（没有 attempt 时不追加）")
        for bad in ("--dry-run", "--json", "--expect-state", "--yes"):
            if bad in _flat(build):
                problems.append(f"buildWriteArgv 里不该出现 {bad}（基础 argv 不含那四个开关，W3 钉着）")
    for note in OLD_COUNT_NOTES:
        if note in text:
            problems.append(f"writeroutes.ts 里写死的条数「{note}」应按合同第二节改成 18 / 19 / 20 / 恰好 19")
    for note, pattern in NEW_COUNT_NOTES:
        if re.search(pattern, text) is None:
            problems.append(f"writeroutes.ts 里写死的条数应有「{note}」（合同第二节：18 条写路由、19 个写 action、20 条示例、恰好 19 条）")
    head = "\n".join(text.splitlines()[:10])
    for name in ("hub reply", "hub stop", "hub budget", "hub recheck", "hub sweep"):
        if name not in head:
            problems.append(f"writeroutes.ts 文件头那份命令名单应有 {name}")
    fail_if(problems, "argv 与开放集合（S02）")


def test_transitional_pending_is_empty():
    """PENDING_WRITE_COMMAND_PATHS 是空数组（合同第二节、D03）。后续片往里记新的内核写命令（内核再加可预览的写命令时）会推翻这一条：
    那一片开工前由站主退役本用例。"""
    code = strip_ts_comments(read_rel(WRITEROUTES_REL))
    pending = _array_after(code, "export const PENDING_WRITE_COMMAND_PATHS")
    assert pending is not None, "PENDING_WRITE_COMMAND_PATHS 的导出应保留"
    assert pending == [], f"PENDING_WRITE_COMMAND_PATHS 应是空数组，实际 {pending}"


def test_s03_token_execute_route():
    """S03 / D04、D05（合同第三节）：hub.recheck 与 hub.sweep 的令牌正则带锚点、内容与 scripts/kit_roles.py 的 HUB_RECHECK_STATE_RE /
    HUB_SWEEP_STATE_RE 同一份（从内核源码读出来核对停工条件），注释注明出处；旧的 STATE_RE 与三条 hub 正则一字不改；checkPreview
    引到两条新正则、hub.reply 一支保留；executeWrite 补 --json 的那一句逐字（后面接 || action === "hub.sweep"）、--json 排在
    --expect-state= 之前、--yes 仍只在 needs_yes 为真时给；runWrite 里退出 3 转 409 的那一句逐字、操作仍记 failed / exit；
    写路由 api.hub.sweep 一条（POST、路径正则逐字、不标 public），旧路由名都在。各认各的令牌、坏令牌 500、两条 409 没有服务探针背书（见文件头；行为由 V01 的两份替身用例覆盖）。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    kernel = read_rel(KIT_ROLES_REL)
    literals = ((RECHECK_RE_WANT, RECHECK_RE_BODY, "HUB_RECHECK_STATE_RE", "v1;task=(?:[0-9a-f]{64}|absent);attempt=(?:[0-9a-f]{64}|absent)", "kit_roles.py:2038"),
                (SWEEP_RE_WANT, SWEEP_RE_BODY, "HUB_SWEEP_STATE_RE", "v1;sweep=[0-9a-f]{64}", "kit_roles.py:2044"))
    for declaration, regex, name, body, source in literals:
        found = re.search(name + r'\s*=\s*re\.compile\("([^"]+)"\)', kernel)
        assert found is not None and found.group(1) == body, f"scripts/kit_roles.py 的 {name} 应是 re.compile(\"{body}\")（合同 Repository facts；变了按停工条件报告）"
        if _flat(declaration) not in flat:
            problems.append(f"writeroutes.ts 应有带锚点的令牌正则（逐字）：{declaration}")
        if name not in _module_regex_names(code, regex):
            problems.append(f"令牌正则 {name} 应是模块级常量（顶格的 const {name} = {regex};，照既有的四条），不写在函数体里")
        at = text.find(declaration)
        if at >= 0 and source not in text[max(0, at - 600):at + len(declaration) + 300]:
            problems.append(f"令牌正则 {declaration} 旁的注释应注明出处（scripts/{source}）")
    for want in (STATE_RE_WANT, REPLY_RE_WANT, STOP_RE_WANT, BUDGET_RE_WANT):
        if _flat(want) not in flat:
            problems.append("既有的令牌正则应一字不改：" + want)
    check = _fn_region(code, "function checkPreview(")
    if not check:
        problems.append("writeroutes.ts 应有 checkPreview（既有函数）")
    else:
        for _declaration, regex, name, _body, _source in literals:
            # 只传正则字面量（不带「const 名字 = 」前缀）：_uses_regex 的 const 绑定分支找的是「const 名字 = <该正则>」，同 t086:444；
            # 传整条声明的话那一支永远对不上，模块级声明一定红（T097 一审阻塞项 1）
            if not _uses_regex(code, _flat(check), re.escape(regex)):
                problems.append(f"checkPreview 应按 action 选令牌正则：{name} 那一支引到新正则（引模块级常量的名字；直接写字面量、经一个小函数也认）")
        for action in ("hub.reply", "hub.stop", "hub.budget"):
            if f'"{action}"' not in _flat(check):
                problems.append(f"checkPreview 的 {action} 一支应保留")
    execute = _fn_region(code, "async function executeWrite(")
    if not execute:
        problems.append("writeroutes.ts 应有 executeWrite（既有函数）")
    else:
        execute_flat = _flat(execute)
        if _flat(JSON_ACTIONS_WANT) not in execute_flat:
            problems.append("executeWrite 补 --json 的那一句应逐字是：" + JSON_ACTIONS_WANT)
        if not _ordered(execute_flat, ["--json", "--expect-state="]):
            problems.append("执行 argv 里 --json 应排在 --expect-state= 之前（合同第三节写死）")
        if _flat('record.needsYes ? ["--yes"] : []') not in execute_flat:
            problems.append("--yes 仍应只在预览的 needs_yes 为真时给")
    run = _fn_region(code, "async function runWrite(")
    if not run:
        problems.append("writeroutes.ts 应有 runWrite（既有函数）")
    else:
        run_flat = _flat(run)
        if _flat(EXIT3_WANT) not in run_flat:
            problems.append("runWrite 里退出 3 转 409 的条件应逐字是：" + EXIT3_WANT)
        if re.search(r"===3(?![\d.])", run_flat) is None or "409" not in run_flat:
            problems.append("runWrite 里应有「退出码 3 → 409」的分支")
        if '"failed"' not in run_flat or '"exit"' not in run_flat:
            problems.append("退出 3 的操作仍记 failed、reason 是 exit（不加新的操作状态）")
        if _flat("exitCode === 4") not in run_flat or '"stale"' not in run_flat:
            problems.append("退出 4 → 409、操作记 stale 的既有分支应保留")
    routes = _block(text, "export function writeRoutes(", "\n];")
    if not routes:
        problems.append("writeroutes.ts 应有 writeRoutes（既有函数）")
    else:
        names = re.findall(r'name:\s*"([^"]+)"', _one_quote(routes))
        if names.count("api.hub.sweep") != 1:
            problems.append(f"writeRoutes() 里应只有一条 name: \"api.hub.sweep\"（实际 {names.count('api.hub.sweep')} 条）")
        item = _route_item(text, "api.hub.sweep")
        if item:
            item_flat = _flat(item)
            for piece in ('method: "POST"', PATTERN_SWEEP_WANT, 'run("hub.sweep",'):
                if _flat(piece) not in item_flat:
                    problems.append(f"新写路由 api.hub.sweep 应含逐字片段（空白不敏感）：{piece}")
            if re.search(r"\bpublic\s*:\s*true", item):
                problems.append("新写路由 api.hub.sweep 不标 public（要会话与 CSRF）")
        for name in OLD_ROUTES:
            if name not in names:
                problems.append(f"writeRoutes() 的旧路由「{name}」不该被改名或删掉")
    fail_if(problems, "令牌、执行与路由（S03）")


_JS_KEYWORDS = frozenset("if for while switch return catch typeof await new else do with yield delete void in of case".split())


def _uses_regex(code, flat_text, literal_re):
    """flat_text（去过注释、去过空白的片段）用到了形状是 literal_re 的正则：直接写了字面量，或者引了以它为值的常量
    （const 名字 = 字面量），或者经本文件里另一个函数转了一道（只跟一层）。code 是去过注释的全文。"""
    bound = r"const(\w+)(?::[^=;]*)?=(?:" + literal_re + r")"
    spellings = [literal_re] + [r"(?<![\w$])" + re.escape(name) + r"(?![\w$])" for name in re.findall(bound, _flat(code))]
    if any(re.search(spelling, flat_text) for spelling in spellings):
        return True
    for name in set(re.findall(r"([A-Za-z_$][\w$]*)\(", flat_text)):
        for callee in [name] + [name[len(word):] for word in _JS_KEYWORDS if name.startswith(word)]:
            if not callee or callee in _JS_KEYWORDS:
                continue
            body = _fn_region(code, "function " + callee + "(") or _fn_region(code, "const " + callee + " =")
            if body and any(re.search(spelling, _flat(body)) for spelling in spellings):
                return True
    return False


def test_s04_recheck_job_routes_source():
    """S04 / D06、D07、D08（源码层，合同第四节）：hubrecheckroutes.ts 导出 hubRecheckRoutes(state, timeouts)、HUB_RECHECK_JOB_SECONDS = 10800、
    覆盖键 job.hub-recheck；一条路由 api.hub.tasks.recheck（POST、路径正则逐字、不标 public）；四类 400、确认号两种 409、同主任务的 409、
    两个 503 的提示逐字；处理链的次序 findActiveTask → canAccept → create → consume；作业 kind 是 "hub-recheck"；执行 argv 的 --json 排在
    --expect-state= 之前；回 201 与 jobView；七种终态的记号；结果经 hubRecheckResultData 与 HUB_RECHECK_RESULT_ALLOW。行为由服务探针核对。"""
    text = need_file(RECHECK_ROUTES_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if re.search(r"export\s+function\s+hubRecheckRoutes\s*\(", code) is None:
        problems.append("应导出 export function hubRecheckRoutes(state, timeouts)")
    if re.search(r"export\s+const\s+HUB_RECHECK_JOB_SECONDS\s*=\s*10800\b", code) is None:
        problems.append("应导出 export const HUB_RECHECK_JOB_SECONDS = 10800")
    for token in ("api.hub.tasks.recheck", 'timeouts\\[\\s*["\']job\\.hub-recheck["\']\\s*\\]', r"\.findActiveTask\s*\(", r"\.consume\s*\(",
                  r"\.create\s*\(\s*[\"']hub-recheck[\"']", r"jobView\s*\(", "hubRecheckResultData", "HUB_RECHECK_RESULT_ALLOW",
                  "retry-after", "--json", "--expect-state=", "--task=", "--attempt=", "201",
                  '"succeeded"', '"failed"', '"timed_out"', '"cancelled"', '"spawn-error"', '"output-too-large"', '"closing"', '"exit"'):
        if re.search(token, code) is None:
            problems.append(f"hubrecheckroutes.ts 里看不到 {token}")
    # 两侧都不归一：合同钉死的写法带 \/（JS 正则字面量里的斜杠只能这样转义），常量里也是 \/；
    # 只把代码一侧的 \/ 换成 / 再搜，任何实现都搜不到（T097 热修补）
    if PATTERN_RECHECK_WANT not in code:
        problems.append(f"hubrecheckroutes.ts 里看不到路径正则 {PATTERN_RECHECK_WANT}")
    if 'method: "POST"' not in _flat(code) and "method: 'POST'" not in code:
        problems.append("路由 api.hub.tasks.recheck 应是 POST")
    for word in list(BAD_REQUESTS.values()) + [CONFIRM_409, ARGV_409, CONFLICT, BUSY, FULL, PREVIEW_500]:
        if word not in text:
            problems.append(f"合同钉死的文案要逐字出现在 hubrecheckroutes.ts 里：{word}")
    if re.search(r"public\s*:\s*true", code):
        problems.append("recheck 路由要会话，不许标 public")
    handle_at = code.find('name: "api.hub.tasks.recheck"')
    region = flat[flat.find('name:"api.hub.tasks.recheck"'):] if handle_at >= 0 else ""
    if not _ordered(region, [".findActiveTask(", "canAccept(", ".create(", ".consume("]):
        problems.append("处理链的次序应是 findActiveTask（同主任务 409）→ canAccept（503）→ create（503）→ consume → 起作业")
    if not _ordered(region, ["--json", "--expect-state="]):
        problems.append("作业 argv 里 --json 应排在 --expect-state= 之前（合同第四节写死）")
    fail_if(problems, "hubrecheckroutes.ts（D06–D08）")


def test_s05_jobs_kind_and_server_wiring():
    """S05 / D06、D08（源码层，合同第四节）：jobs.ts 的 JobRecord.kind 与 JobTable.create 的 kind 参数放宽成
    JobKind | "secret-entry" | "smoke" | "hub-recheck"（至少两处，新 kind 接在 "smoke" 之后）；新增 findActiveTask(kind, task)；
    export type JobKind 仍是六项、一字不动。server.ts 把 hubRecheckRoutes(...) 同时并进 extraRoutes 与 kernelAnsweredRoutes
    （各在 smokeRoutes(...) 之后），顶部 import。没接进 server.ts 的路由谁也打不到。"""
    problems = []
    jobs = strip_ts_comments(need_file(JOBS_REL))
    relaxed = len(re.findall(r'JobKind\s*\|\s*["\']secret-entry["\']\s*\|\s*["\']smoke["\']\s*\|\s*["\']hub-recheck["\']', jobs))
    if relaxed < 2:
        problems.append(f'jobs.ts 里 JobKind | "secret-entry" | "smoke" | "hub-recheck" 至少两处，实际 {relaxed} 处')
    if re.search(r"\bfindActiveTask\s*\(", jobs) is None:
        problems.append("JobTable 应新增 findActiveTask(kind, task)（按主任务号查未终态的作业，判 409 用）")
    if "--task=" not in jobs:
        problems.append("findActiveTask 应按 argv 里的 --task=<task> 这一项判")
    if _flat(JOB_KIND_WANT) not in _flat(jobs):
        problems.append("export type JobKind 仍是六项，一个字不动")
    if re.search(r"\bfindActive\s*\(", jobs) is None:
        problems.append("JobTable.findActive(kind) 既有，应保留")
    code = strip_ts_comments(read_rel(SERVER_REL))
    if len(re.findall(r"\.\.\.hubRecheckRoutes\s*\(", code)) < 2:
        problems.append("server.ts 里 ...hubRecheckRoutes( 应恰好出现在两批里（extraRoutes 与 kernelAnsweredRoutes）")
    extra_at = code.find("const extraRoutes = [")
    answered_at = code.find("kernelAnsweredRoutes = [")
    if extra_at < 0 or answered_at < 0:
        problems.append("server.ts 里找不到 const extraRoutes = [ 或 kernelAnsweredRoutes = [")
    else:
        for label, start, end in (("extraRoutes", extra_at, answered_at), ("kernelAnsweredRoutes", answered_at, len(code))):
            window = code[start:end]
            smoke_at = window.find("smokeRoutes(")
            recheck_at = window.find("hubRecheckRoutes(")
            if smoke_at < 0 or recheck_at < 0 or recheck_at < smoke_at:
                problems.append(f"{label} 里 hubRecheckRoutes( 应在 smokeRoutes( 之后")
    if "hubRecheckRoutes" not in code.split("const extraRoutes = [")[0]:
        problems.append("server.ts 顶部应 import hubRecheckRoutes")
    fail_if(problems, "jobs.ts 与 server.ts（D06、D08）")


def test_s06_allowlists():
    """S06 / D09（源码层，合同第五节）：PREVIEW_ALLOW 末尾追加 recheck 的 11 条与 sweep 的 9 条预览叶子（路径、校验器照合同，各恰好一条、
    都排在 running_turns 那条之后）；preview.task_id 仍只有既有的那一条（不许加第二条）；binding_changes 的行仍不少于 12 条；
    白名单里仍没有 state 与 unreadable 键。导出 allowAttemptName、allowSha1_40、allowAuditId、HUB_RECHECK_RESULT_ALLOW（八个路径）与
    hubRecheckResultData；allowAttemptName 与 allowSha1_40 整串匹配。放行与遮蔽由服务探针背书。"""
    text = read_rel(REDACTION_REL)
    code = strip_ts_comments(text)
    block = _block(code, "export const PREVIEW_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const PREVIEW_ALLOW（既有导出）"
    entries = _allow_entries(block)
    problems = []
    running = [index for index, (path, _) in enumerate(entries) if path == ("running_turns", "*")]
    anchor = running[0] if running else -1
    if not running:
        problems.append("PREVIEW_ALLOW 里既有的 running_turns.* 那条应仍在")
    for want in RECHECK_PREVIEW_LEAVES + SWEEP_PREVIEW_LEAVES:
        hits = [index for index, entry in enumerate(entries) if entry == want]
        if len(hits) != 1:
            problems.append(f"PREVIEW_ALLOW 应恰好一条 {want[0]} → {want[1]}（实际 {len(hits)} 条）")
        elif hits[0] <= anchor:
            problems.append(f"{want[0]} 应追加在末尾（排在 running_turns.* 那条之后）")
    task_rules = [entry for entry in entries if entry[0] == ("preview", "task_id")]
    if task_rules != [TASK_ID_ENTRY]:
        problems.append(f"preview.task_id 应复用既有的那一条、不加第二条：{TASK_ID_ENTRY}（实际 {task_rules}）")
    for want in ((( "preview", "from"), ("enum", ("站主",))), (("preview", "to"), ("enum", ("womovie-c8",))),
                 (("preview", "type"), ("enum", ("回复", "停止")))):
        if want not in entries:
            problems.append(f"{want[0]} 的既有规则应仍在（一行不动）：{want[1]}")
    if sum(1 for (path, _) in entries if path[:1] == ("binding_changes",)) < 12:
        problems.append("PREVIEW_ALLOW 里 binding_changes.* 的行应仍有不少于 12 条（一行不动）")
    for path, _ in entries:
        if "state" in path or "unreadable" in path:
            problems.append(f"PREVIEW_ALLOW 里不该有 state / unreadable 键：{path}")
    for name in ("allowAttemptName", "allowSha1_40", "allowAuditId"):
        region = _fn_region(code, "export function " + name + "(")
        if not region:
            problems.append(f"redaction.ts 应导出 {name}（合同写法钉死）")
    if re.search(r"\^attempt-\[0-9\]\{3\}\$", _fn_region(code, "export function allowAttemptName(")) is None:
        problems.append("allowAttemptName 应整串过 ^attempt-[0-9]{3}$")
    if re.search(r"\^\[0-9a-f\]\{40\}\$", _fn_region(code, "export function allowSha1_40(")) is None:
        problems.append("allowSha1_40 应整串过 ^[0-9a-f]{40}$")
    result = _block(code, "export const HUB_RECHECK_RESULT_ALLOW", "\n];")
    if not result:
        problems.append("redaction.ts 应导出 export const HUB_RECHECK_RESULT_ALLOW")
    else:
        result_entries = _allow_entries(result)
        for want in RESULT_LEAVES:
            if result_entries.count(want) != 1:
                problems.append(f"HUB_RECHECK_RESULT_ALLOW 应恰好一条 {want[0]} → {want[1]}（实际 {result_entries.count(want)} 条）")
        if len(result_entries) != len(RESULT_LEAVES):
            problems.append(f"HUB_RECHECK_RESULT_ALLOW 应只有这八个路径（实际 {len(result_entries)} 条）")
    if re.search(r"export\s+function\s+hubRecheckResultData\s*\(", code) is None:
        problems.append("redaction.ts 应导出 hubRecheckResultData(parsed)")
    else:
        for key in RESULT_KEYS:
            if f'"{key}"' not in _flat(_fn_region(code, "export function hubRecheckResultData(")):
                problems.append(f"hubRecheckResultData 应先按八个键投影：缺 {key}")
    fail_if(problems, "白名单与投影（D09）")


def test_s07_readme():
    """S07 / D11（合同第七节）：README 的写路由表多一行（逐字，空白不敏感）；「写操作」一节另起两条，讲到 hub.sweep / hub.recheck、--json、
    两种令牌、attempt、10800 与 hub-recheck、check --fresh 与重活车道、check_ok、exit_code，条数改成 18；「已知限制」里的条数改成 18、
    名单补上 hub reply / hub stop / hub budget / hub sweep；被钉住的句子、全文的「14 条写路由」与既有段落都还在。"""
    text = read_rel(README_REL)
    problems = []
    flat_all = _flat(text)
    if _flat(README_ROW_WANT) not in flat_all:
        problems.append("README 的写路由表应多一行（空白不敏感）：" + README_ROW_WANT)
    section = _section(text, "## 写操作")
    if not section:
        problems.append("README 应有「## 写操作」一节")
    else:
        body = _flat(section).replace("`", "")
        for token in README_SECTION_TOKENS:
            if _flat(token) not in body:
                problems.append(f"README「写操作」一节另起的那条应讲到「{token}」")
        if re.search(r"18条写路由", body) is None:
            problems.append("README「写操作」一节里没被钉住的条数应改成「18 条写路由」")
    limits = _section(text, "## 已知限制")
    if not limits:
        problems.append("README 应有「## 已知限制」一节")
    else:
        limits_flat = _flat(limits)
        if re.search(r"写路由覆盖18条", limits_flat) is None:
            problems.append("README「已知限制」里的「写路由覆盖 N 条」应改成 18")
        for token in README_LIMIT_TOKENS:
            if _flat(token) not in limits_flat:
                problems.append(f"README「已知限制」里写路由覆盖的那份名单应补上「{token}」")
    for piece in README_KEEP:
        if piece not in text:
            problems.append(f"README 里既有的「{piece}」应一字不动（t042 / t076 / t080 / t083 / t086 钉着）")
    if re.search(r"14\s*条写路由", text) is None:
        problems.append("README 全文应至少保留一处「14 条写路由」")
    fail_if(problems, "README（S07）")


# S08：替身的五处（合同第六节第 1–5 条、兼容性第 9 条）
FAKE_HUB_LITERAL = re.compile(r"hub\s*:\s*\{([^}]*)\}")
FAKE_RECHECK_STMT = re.compile(r"^SUBACTIONS\.hub\.recheck\s*=\s*[\"']hub\.recheck[\"']\s*;[ \t]*$", re.M)
FAKE_SWEEP_STMT = re.compile(r"^SUBACTIONS\.hub\.sweep\s*=\s*[\"']hub\.sweep[\"']\s*;[ \t]*$", re.M)
FAKE_CHECK_FAIL_EXIT = re.compile(r"plan===\"check-fail\".{0,400}?(?:process\.exit\(1\)|process\.exitCode=1)(?![\d.])")
FAKE_RECHECK_BUSY_EXIT = re.compile(r"plan===\"recheck-busy\".{0,400}?(?:process\.exit\(3\)|process\.exitCode=3)(?![\d.])")


def _fake_kernel_problems(fake):
    """替身 fake-write-kernel.mjs 五处的静态检查。SUBACTIONS 的对象字面量一字不动（t031 D11 的正则要求 } 紧跟 "hub.unset"）：hub 那一组里
    set / unset 都在，里面没有 reply、stop、budget、recheck、sweep；两条新命令写在 const SUBACTIONS = {…}; 之后另起的两行。stateFor 有
    hub.recheck 一支（派 v1;task=…;attempt=…）与 hub.sweep 一支（派 v1;sweep=…）。FAKE_WRITE_PLAN 加 check-fail（退出 1）与
    recheck-busy（退出 3，stderr 一行原文）两档；既有的五档记号都在。"""
    problems = []
    code = strip_ts_comments(fake)
    literals = FAKE_HUB_LITERAL.findall(code)
    if len(literals) != 1:
        problems.append("替身的 SUBACTIONS 里 `hub: { … }` 这一处字面应恰好有一处（实际 " + str(len(literals)) + " 处）")
    else:
        members = dict(re.findall(r"([A-Za-z_]\w*)\s*:\s*[\"']([^\"']*)[\"']", literals[0]))
        for key, action in (("set", "hub.set"), ("unset", "hub.unset")):
            if members.get(key) != action:
                problems.append('替身的 SUBACTIONS.hub 对象字面量应一字不动：里头应有 ' + key + ': "' + action + '"')
        for key in ("reply", "stop", "budget", "recheck", "sweep"):
            if re.search(r"\b" + key + r"\s*:", literals[0]):
                problems.append("替身的 SUBACTIONS.hub 对象字面量里不该出现 " + key + "：写在 const SUBACTIONS = {…}; 之后另起的一行")
    const_at = code.find("const SUBACTIONS = {")
    for action, pattern in ((RECHECK, FAKE_RECHECK_STMT), (SWEEP, FAKE_SWEEP_STMT)):
        statement = pattern.search(code)
        if statement is None:
            problems.append(f'替身应在 const SUBACTIONS = {{…}}; 之后另起一行写 SUBACTIONS.hub.{action} = "{action}";'
                            f'（不加的话 deriveAction 推不出 {action}，预览的 action 是 null）')
        elif const_at < 0 or statement.start() < const_at:
            problems.append(f'SUBACTIONS.hub.{action} = "{action}"; 应写在 const SUBACTIONS = {{…}}; 之后')
    state_for = _fn_region(code, "function stateFor(")
    for action, segment in ((RECHECK, "attempt="), (SWEEP, "sweep=")):
        if f'"{action}"' not in state_for or segment not in state_for:
            problems.append(f"替身的 stateFor 应给 {action} 派 v1;{segment}… 形状的令牌")
    flat = _flat(code)
    for plan, pattern, code_want in (("check-fail", FAKE_CHECK_FAIL_EXIT, 1), ("recheck-busy", FAKE_RECHECK_BUSY_EXIT, 3)):
        if f'"{plan}"' not in flat:
            problems.append(f"替身的 FAKE_WRITE_PLAN 应加一档 {plan}（退出 {code_want}）")
        elif pattern.search(flat) is None:
            problems.append(f"替身的 {plan} 一档应退出 {code_want}（process.exit({code_want}) 或 process.exitCode = {code_want}）")
    if BUSY_LINE not in fake:
        problems.append("替身的 recheck-busy 一档应往 stderr 写这一行原文：" + BUSY_LINE)
    return problems


def _fake_kernel_behavior_problems():
    """替身在 node 下实跑（合同第六节第 1–5 处的作用；只看行为）。预览一支：两条命令的预览 JSON 里 action 是 hub.recheck / hub.sweep、
    state 是各自形状的令牌、preview 带本片白名单的叶子。执行一支：recheck 的执行 argv（带 --json 与 --expect-state=）配 FAKE_WRITE_PLAN=check-fail
    退出 1、stderr 空、stdout 是内核结果形状的 JSON（check_ok 为假）；配 recheck-busy 退出 3、stdout 空、stderr 恰是那一行原文；
    sweep 的执行配 stale 退出 4。读一支：只带 --json 的读命令仍打 {}。"""
    node = shutil.which("node")
    if node is None:
        return ["找不到 node：替身实跑不了（与服务探针同一个前提）"]
    env = {key: value for key, value in os.environ.items() if not key.startswith("FAKE_")}

    def run(argv, extra=None):
        return subprocess.run([node, str(REPO_ROOT / FAKE_KERNEL_REL), "--repo", "demo-repo", *argv], cwd=str(REPO_ROOT),
                              env={**env, **(extra or {})}, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)

    problems = []
    recheck_base = ["config", "hub", "recheck", "--task=" + TASK, "--attempt=" + ATTEMPT]
    sweep_base = ["config", "hub", "sweep"]
    for label, base, action, shape, leaves in (
        ("hub.recheck 的预览 argv", recheck_base, RECHECK, r"v1;task=[0-9a-f]{64};attempt=[0-9a-f]{64}",
         ("attempt", "stage", "interrupted", "attempt_state", "run_exit", "last_check", "heavy_lane", "lane_holder", "task_id")),
        ("hub.sweep 的预览 argv", sweep_base, SWEEP, r"v1;sweep=[0-9a-f]{64}", ("head", "last", "running", "pending")),
    ):
        done = run([*base, "--dry-run", "--json"])
        try:
            preview = json.loads(done.stdout)
        except ValueError:
            preview = None
        inner = preview.get("preview") if isinstance(preview, dict) else None
        state = preview.get("state") if isinstance(preview, dict) else None
        missing = [leaf for leaf in leaves if not (isinstance(inner, dict) and leaf in inner)]
        if (done.returncode != 0 or not isinstance(preview, dict) or preview.get("action") != action or preview.get("dry_run") is not True
                or not (isinstance(state, str) and re.fullmatch(shape, state)) or missing):
            problems.append("替身实跑「" + label + "」：应退出 0、打出 dry_run 为真、action 是 " + action + "、state 合 ^" + shape
                            + "$ 的预览 JSON、preview 带叶子 " + "、".join(leaves) + "（缺 " + "、".join(missing) + "），实际退出 "
                            + str(done.returncode) + "、stdout " + repr(done.stdout[:300]) + "、stderr " + repr(done.stderr[:300]))
    last = inner.get("last") if isinstance(inner, dict) else None
    if not (isinstance(last, dict) and {"head", "at", "exit", "passed", "flaky", "gates"} <= set(last)):
        problems.append("替身实跑「hub.sweep 的预览 argv」：preview.last 应带 head、at、exit、passed、flaky、gates")
    check = run([*recheck_base, "--json", "--expect-state=" + RECHECK_TOKEN], {"FAKE_WRITE_PLAN": "check-fail"})
    try:
        result = json.loads(check.stdout)
    except ValueError:
        result = None
    if check.returncode != 1 or check.stderr != "" or not (isinstance(result, dict) and set(RESULT_KEYS) <= set(result) and result.get("check_ok") is False):
        problems.append("替身实跑「check-fail 档、hub.recheck 的执行 argv」：应退出 1、stderr 空、stdout 是含八个键且 check_ok 为假的 JSON，实际退出 "
                        + str(check.returncode) + "、stdout " + repr(check.stdout[:300]) + "、stderr " + repr(check.stderr[:300]))
    busy = run([*recheck_base, "--json", "--expect-state=" + RECHECK_TOKEN], {"FAKE_WRITE_PLAN": "recheck-busy"})
    if busy.returncode != 3 or busy.stdout != "" or busy.stderr != BUSY_LINE + "\n":
        problems.append("替身实跑「recheck-busy 档、hub.recheck 的执行 argv」：应退出 3、stdout 空、stderr " + repr(BUSY_LINE + "\n")
                        + "，实际退出 " + str(busy.returncode) + "、stdout " + repr(busy.stdout) + "、stderr " + repr(busy.stderr))
    stale = run([*sweep_base, "--json", "--expect-state=" + SWEEP_TOKEN], {"FAKE_WRITE_PLAN": "stale"})
    if stale.returncode != 4:
        problems.append("替身实跑「stale 档、hub.sweep 的执行 argv」：应退出 4，实际 " + str(stale.returncode))
    read = run(["config", "hub", "inbox", "--json"])
    if read.returncode != 0 or read.stdout != "{}\n":
        problems.append("替身实跑「读命令（只带 --json）」：应退出 0、打 {}，实际退出 " + str(read.returncode) + "、stdout " + repr(read.stdout))
    return problems


def _w4_names(argv_test):
    """write-argv.test.ts 的 W4 里 Object.keys(WRITE_ACTIONS).sort() 那份名单；找不到给 None。"""
    w4 = argv_test[argv_test.find('describe("W4'):] if 'describe("W4' in argv_test else ""
    names_at = w4.find("expect(Object.keys(WRITE_ACTIONS).sort()).toEqual([")
    if names_at < 0:
        return None
    end = w4.find("]);", names_at)
    return re.findall(r'"([^"]+)"', w4[names_at:end]) if end >= 0 else []


def _w4_rest(argv_test):
    """write-argv.test.ts 的 W4 里，action 名单之后的部分：去注释、比对形。"""
    w4 = argv_test[argv_test.find('describe("W4'):] if 'describe("W4' in argv_test else ""
    names_at = w4.find("expect(Object.keys(WRITE_ACTIONS).sort()).toEqual([")
    end = w4.find("]);", names_at) if names_at >= 0 else -1
    return _flat(strip_ts_comments(w4[end + 3:])) if end >= 0 else ""


def test_s08_locked_tests_and_fake_kernel():
    """S08 / D10（合同兼容性第 1、7、8、9 条与第六、十节）：write-argv.test.ts 只按点名的五处改——W1 的 --yes 用例豁免 hub.recheck 与 hub.sweep；
    W2 的 describe 标题「= 19 条」、expect(open).toHaveLength(19)、「两张表合起来比内核集合、互不相交」的写法保留、注释另加一句
    「config hub recheck、config hub sweep 已挪进开放集合」；W2 那个 it 的标题「恰好 19 条」；W3 的示例加两条且四个禁用开关不变；W4 的 action 名单
    加两条（字典序 hub.budget < hub.recheck < hub.reply < hub.set < hub.stop < hub.sweep）；W4 另起两个 action 的取值用例与 buildWriteArgv 的逐项断言；
    redaction.test.ts 追加的用例讲到结果投影与几个新叶子；替身只加五处，T019 点名的记号一个不少，在 node 下实跑；tests/test_gate_t083_baseline.py
    与 tests/test_gate_t086_baseline.py 按合同 gate_compat 放开那几行；两份新用例文件在位、各自不少于 4 条用例；这些文件里没有 skip / only / todo。"""
    problems = []
    argv_test = read_rel(ARGV_TEST_REL)
    argv_flat = _flat(argv_test)
    if SKIP_MARK.search(argv_test):
        problems.append("write-argv.test.ts 不许 skip / only / todo")
    if "expect(open).toHaveLength(17)" in argv_flat:
        problems.append("W2 的 expect(open).toHaveLength(17) 应改成 19")
    if "expect(open).toHaveLength(19)" not in argv_flat:
        problems.append("W2 应是 expect(open).toHaveLength(19)")
    if "=17条" in argv_flat:
        problems.append("W2 的 describe 标题里的「= 17 条」应改成 19")
    if "=19条" not in argv_flat:
        problems.append("W2 的 describe 标题应是「= 19 条」")
    w1 = _block(argv_test, 'describe("W1', 'describe("W2')
    for action in (RECHECK, SWEEP):
        if action not in w1:
            problems.append(f"W1 的 --yes 用例应豁免 {action}（内核的 config hub recheck / sweep 没有 --yes）")
    w2 = _block(argv_test, 'describe("W2', 'describe("W3')
    w2_flat = _flat(strip_ts_comments(w2))
    if "恰好17条" in w2_flat:
        problems.append("W2 那个 it 的标题「OPEN_WRITE_COMMAND_PATHS 恰好 17 条」应改成「恰好 19 条」")
    if "恰好19条" not in w2_flat:
        problems.append("W2 那个 it 的标题应是「OPEN_WRITE_COMMAND_PATHS 恰好 19 条」")
    if "...PENDING_WRITE_COMMAND_PATHS" not in w2_flat or "expect(seen).toEqual(known)" not in w2_flat \
            or _flat("expect(new Set(known).size") not in w2_flat:
        problems.append("W2「两张表合起来与内核 --dry-run 集合逐条相等、互不相交」的写法应保留")
    for note in ("config hub reply", "config hub stop", "config hub budget", "config hub recheck、config hub sweep 已挪进开放集合"):
        if note not in w2:
            problems.append(f"W2 的注释应保留旧句并另加一句含「{note}」")
    w3 = _flat(strip_ts_comments(_block(argv_test, 'describe("W3', 'describe("W4')))
    for want in (W3_RECHECK_WANT, W3_SWEEP_WANT):
        if _flat(want) not in w3:
            problems.append("W3 的 examples 表应加一条（合同逐字）：" + want)
    for flag in ('"--dry-run"', '"--json"', '"--expect-state"', '"--yes"'):
        if flag not in w3:
            problems.append(f"W3 的四个禁用开关不变：应有 {flag}")
    names = _w4_names(argv_test)
    if names is None:
        problems.append("W4 的 action 名单（Object.keys(WRITE_ACTIONS).sort()）应保留")
    else:
        order = [name for name in ("hub.budget", "hub.recheck", "hub.reply", "hub.set", "hub.stop", "hub.sweep") if name in names]
        if order != ["hub.budget", "hub.recheck", "hub.reply", "hub.set", "hub.stop", "hub.sweep"]:
            problems.append("W4 的 action 名单按字典序：hub.budget < hub.recheck < hub.reply < hub.set < hub.stop < hub.sweep")
    rest = _w4_rest(argv_test)
    for action in (RECHECK, SWEEP):
        if f'"{action}"' not in rest:
            problems.append(f"W4 应另起 {action} 的取值用例（先合法基线，再只改受测条件）")
        elif not any(f'"{action}"' in part for part in rest.split("it(") if "buildWriteArgv(" in part):
            problems.append(f"W4 应另起 buildWriteArgv 的 {action} 逐项断言")
    redaction_test = read_rel(REDACTION_TEST_REL)
    if SKIP_MARK.search(redaction_test):
        problems.append("redaction.test.ts 不许 skip / only / todo")
    for mark in ("hubRecheckResultData", "last_check", "lane_holder", "scope_violations", "flaky", "head"):
        if mark not in redaction_test:
            problems.append(f"redaction.test.ts 追加的用例应讲到 {mark}（合格值放行、越界遮成 <redacted>）")
    fake = read_rel(FAKE_KERNEL_REL)
    for mark in FAKE_KERNEL_MARKS:
        if mark not in fake:
            problems.append(f"替身 fake-write-kernel.mjs 里 T019 点名的记号「{mark}」不该少、不该改")
    problems += _fake_kernel_problems(fake)
    problems += _fake_kernel_behavior_problems()
    gate083 = read_rel(T083_GATE_REL)
    if "expect(open).toHaveLength(19)" not in gate083 or "expect(open).toHaveLength(17)" in gate083:
        problems.append("tests/test_gate_t083_baseline.py 应按合同 gate_compat 把 W2 断言与提示语改成 19")
    gate086 = read_rel(T086_GATE_REL)
    for want in ("18 条写路由", "19 个写 action", "20 条示例", "恰好 19 条", "18条写路由", "写路由覆盖18条", "恰好19条", "=19条",
                 "expect(open).toHaveLength(19)"):
        if want not in gate086:
            problems.append(f"tests/test_gate_t086_baseline.py 应按合同 gate_compat 含「{want}」")
    for old in ("17 条写路由", "17 个写 action", "18 条示例", "恰好 17 条", "17条写路由", "写路由覆盖17条", "恰好17条", "=17条",
                "expect(open).toHaveLength(17)"):
        if old in gate086:
            problems.append(f"tests/test_gate_t086_baseline.py 里 17 时代的「{old}」应改成新条数")
    for rel, marks in ((SWEEP_TEST_REL, ("writeRoutes", "fake-write-kernel.mjs")), (RECHECK_TEST_REL, ("hubRecheckRoutes", "fake-write-kernel.mjs"))):
        that = strip_ts_comments(need_file(rel))
        if len(re.findall(r"\bit\(", that)) < 4:
            problems.append(f"{rel} 的用例应不少于 4 条（合同第十节的清单）")
        for mark in marks:
            if mark not in that:
                problems.append(f"{rel} 应含「{mark}」（合同第十节写明的写法）")
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
    fail_if(problems, "被钉住的用例（S08）")


def test_s09_kernel_parser_accepts_example_argv():
    """S09（合同第二节）：WRITE_ARGV 的两行示例过内核真正的解析器（scripts/kit_config.py 的 build_parser，进程内 import；示例行去掉打头的 config）：
    加 --dry-run --json 解析出 dry_run 与 json 为真、task / attempt 逐字相同；加 --json --expect-state=<各自形状的令牌> 解析出 expect_state 逐字相同；
    两条解析器都没有 --yes（加了就报用法错误）。内核解析器变了就按合同的停工条件报告，不在这里放宽。"""
    code = strip_ts_comments(read_rel(WRITEROUTES_REL))
    examples = _block(code, "export const WRITE_ARGV", "\n};")
    problems = []
    rows = ((RECHECK, ["config", "hub", "recheck", "--task=T097", "--attempt=attempt-001"]),
            (SWEEP, ["config", "hub", "sweep"]))
    parsed = {}
    for action, want in rows:
        example = _array_after(examples, f'"{action}":') if examples else None
        if example != want:
            problems.append(f"WRITE_ARGV 的 {action} 示例行应是 {want}，实际 {example}")
        else:
            parsed[action] = example
    if problems:
        fail_if(problems, "示例行（S09）")
    scripts = str(REPO_ROOT / "scripts")
    sys.path.insert(0, scripts)
    try:
        import kit_config

        parser = kit_config.build_parser()

        def parse(argv):
            with contextlib.redirect_stderr(io.StringIO()):
                return parser.parse_args(argv)

        recheck_body = parsed[RECHECK][1:]
        dry = parse(recheck_body + ["--dry-run", "--json"])
        if not (dry.dry_run is True and dry.json is True and dry.task == TASK and dry.attempt == ATTEMPT):
            problems.append("recheck 示例行加 --dry-run --json 应解析出 dry_run、json 为真与 task / attempt 逐字相同")
        run = parse(recheck_body + ["--json", "--expect-state=" + RECHECK_TOKEN])
        if run.json is not True or run.expect_state != RECHECK_TOKEN:
            problems.append("recheck 示例行加 --json --expect-state=<令牌> 应解析出 json 为真、expect_state 逐字相同")
        sweep_body = parsed[SWEEP][1:]
        sdry = parse(sweep_body + ["--dry-run", "--json"])
        if not (sdry.dry_run is True and sdry.json is True):
            problems.append("sweep 示例行加 --dry-run --json 应解析出 dry_run、json 为真")
        srun = parse(sweep_body + ["--json", "--expect-state=" + SWEEP_TOKEN])
        if srun.json is not True or srun.expect_state != SWEEP_TOKEN:
            problems.append("sweep 示例行加 --json --expect-state=<令牌> 应解析出 json 为真、expect_state 逐字相同")
        for action, body in ((RECHECK, recheck_body), (SWEEP, sweep_body)):
            try:
                parse(body + ["--yes"])
            except SystemExit:
                pass
            else:
                problems.append(f"内核的 config {action.replace('.', ' ')} 解析器不该有 --yes（合同 Repository facts；变了就按停工条件报告）")
    finally:
        sys.path.remove(scripts)
    fail_if(problems, "内核解析器（S09）")
