"""T086 战前门禁（服务侧，D2b）：config hub stop 与 config hub budget 从 PENDING 挪进开放的写命令集合——登记与校验、argv、
令牌与路由、退出 3 转 409、预览白名单、被钉住的用例、README（合同 t086-desktop-hub-stop-budget.v2，基线 9d84c28c）。

断言范围（DoD 对照）：

- S01 / D01：``WRITE_ACTIONS`` 登记 ``hub.stop``（必填 task/text）与 ``hub.budget``（必填 task/attempts/reason），逐字；旧 15 个 action 都在；
  ``validValue`` 加 attempts（整数、1–20）与 reason（走 validReplyText）两支。每一类 400 的提示由 S08 的探针背书。
- S02 / D02、D03：``OPEN_WRITE_COMMAND_PATHS`` 含两条新命令、旧 15 条都在；``PENDING_WRITE_COMMAND_PATHS`` 导出保留、不再含这两条；
  ``WRITE_ARGV`` 两行示例逐字（base64 算出来）；``buildWriteArgv`` 两条分支的记号与次序，没有四个开关；15 时代那五种条数说法一处都不留，
  条数写成 17 条写路由 / 17 个写 action / 18 条示例 / 恰好 17 条。
- S03 / D04、D05、D06、D07：两条带锚点的令牌正则与 scripts/kit_roles.py 同一份，``checkPreview`` 引到它们，旧的两条一字不改；
  ``executeWrite`` 里 ``--json`` 排在 ``--expect-state=`` 之前、三个 hub action 都补；``runWrite`` 里退出 3 转 409 只认这两个 action；
  写路由 ``api.hub.tasks.stop`` / ``api.hub.tasks.budget`` 在位，旧路由名都在。
- S04 / D08：``PREVIEW_ALLOW`` 的 preview.type 放行「回复」「停止」，末尾 4 条 budget 的数值叶子；仍无 state / unreadable。
- S05 / D11：README 的写路由表多两行、「写操作」另起两条、被钉住的句子与「14 条写路由」仍在。
- S06 / D10：write-argv.test.ts 的六处改法（W1、W2 的 describe 标题 / 断言 / 注释、W2 的 it 标题、W3、W4 的名单、W4 另起的新用例）、redaction.test.ts 追加的
  describe、替身的四处（对象字面量之后新加的两行、stateFor 两支、busy 一档与它 stderr 那一行原文、「读一支」的判据收窄成「含 --json 且没有以
  --expect-state= 开头的项」）、替身在 node 下实跑（预览推出两个新 action 与各自形状的令牌；三个 hub 写命令的执行 argv 落到执行一支，busy 档可达；
  读命令照旧）、两份新用例文件在位、t083 门禁只放开那两处；这些文件里没有 skip/only/todo。
- S07：``WRITE_ARGV`` 两行示例过内核真正的解析器，解析器不收 --yes，base64 解出来是示例正文。
- S08–S10（行为，Vitest 探针）：校验的每一类 400 与不起子进程、argv 逐项、预览 → 确认 → 执行的 argv 与信封、令牌各认各的、
  退出 4 与退出 3 两条 409、别的 action 的退出 3 仍回 200、白名单的放行/遮蔽（带 ``*`` 的路径逐元素：坏的是那一个元素，好的那一个原样留着）。

基线上这些目标都还没做：失败落在「记号不在 / 形状不对 / 探针的断言」上，不是导入或收集错误：模块级只导入标准库，仓库文件的读取都在
用例函数里；S01–S07 不起 vitest（S06 用 node 把替身实跑十回，一两秒；S07 在进程内 import scripts/kit_config.py），全量 pytest 里照常跑；
S08–S10 用会话级的 ``pipeline`` 夹具。
"""

import base64
import contextlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]

WRITEROUTES_REL = "ts/packages/ui/src/writeroutes.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
README_REL = "ts/packages/ui/README.md"
ARGV_TEST_REL = "ts/packages/ui/test/write-argv.test.ts"
REDACTION_TEST_REL = "ts/packages/ui/test/redaction.test.ts"
FAKE_KERNEL_REL = "ts/packages/ui/test/fixtures/fake-write-kernel.mjs"
ROUTES_TEST_REL = "ts/packages/ui/test/hub-stop-budget-routes.test.ts"
REAL_TEST_REL = "ts/packages/ui/test/hub-stop-budget-real.test.ts"
T083_GATE_REL = "tests/test_gate_t083_baseline.py"
KIT_ROLES_REL = "scripts/kit_roles.py"

UI_TEST_REL = "ts/packages/ui/test"
VITEST_REL = "ts/node_modules/vitest/vitest.mjs"

STOP = "hub.stop"
BUDGET = "hub.budget"
TASK = "T086"
DEMO_BODY = "demo stop body"
DEMO_REASON = "demo budget reason"
UNICODE_TEXT = "停😀止\r\n第二行"
#: 示例行里的 base64 与解码结果都算出来，不手写
BODY_B64 = base64.b64encode(DEMO_BODY.encode("utf-8")).decode("ascii")
REASON_B64 = base64.b64encode(DEMO_REASON.encode("utf-8")).decode("ascii")
UNICODE_B64 = base64.b64encode(UNICODE_TEXT.encode("utf-8")).decode("ascii")
MSG_ID = "20261127T120000000000Z-planner-opus-abcdef"

OLD_ACTIONS_15 = (
    "role.set", "preset.use", "preset.save", "preset.remove", "config.rollback", "plugin.enable", "plugin.disable",
    "profile.add", "profile.edit", "profile.remove", "runtime.add", "runtime.remove", "hub.set", "hub.unset", "hub.reply",
)
OLD_ARGV_KEYS_16 = (
    "role.set", "role.set.profile", "preset.use", "preset.save", "preset.remove", "config.rollback", "plugin.enable",
    "plugin.disable", "profile.add", "profile.edit", "profile.remove", "runtime.add", "runtime.remove", "hub.set", "hub.unset",
    "hub.reply",
)
OPEN_15 = (
    "config role set", "config preset use", "config preset save", "config preset remove", "config rollback", "plugins enable",
    "plugins disable", "config profile add", "config profile edit", "config profile remove", "config runtime add",
    "config runtime remove", "config hub set", "config hub unset", "config hub reply",
)
OLD_ROUTES = (
    "api.preview", "api.roles.set", "api.presets.use", "api.presets.save", "api.presets.remove", "api.config.rollback",
    "api.plugins.enable", "api.plugins.disable", "api.profiles.add", "api.profiles.edit", "api.profiles.remove",
    "api.runtimes.add", "api.runtimes.remove", "api.hub.roles.set", "api.hub.roles.unset", "api.hub.inbox.reply",
    "api.operations.get",
)
NOT_OPEN_7 = (
    ("config", "set"), ("config", "unset"), ("config", "init"), ("config", "decisions"), ("config", "runtime", "scan"),
    ("config", "secret"), ("prepare", "run", "verdict"),
)
STATE_RE_WANT = "const STATE_RE = /^v1(?:;(?:config|local)=(?:[0-9a-f]{64}|absent))+$/u;"
REPLY_RE_WANT = ("const HUB_REPLY_STATE_RE = /^v1;letter=(?:[0-9a-f]{64}|absent);replies=(?:[0-9a-f]{64}|absent);"
                 "task=(?:[0-9a-f]{64}|absent)$/u;")
STOP_RE_WANT = "/^v1;task=(?:[0-9a-f]{64}|absent)$/u"
BUDGET_RE_WANT = "/^v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)$/u"

SPEC_STOP_WANT = '"hub.stop": { required: ["task", "text"], optional: [] }'
SPEC_BUDGET_WANT = '"hub.budget": { required: ["task", "attempts", "reason"], optional: [] }'
ARGV_STOP_WANT = ('"hub.stop": ["config", "hub", "stop", "--task=T086", "--body-b64=' + BODY_B64 + '"]')
ARGV_BUDGET_WANT = ('"hub.budget": ["config", "hub", "budget", "--task=T086", "--attempts=5", "--reason-b64=' + REASON_B64 + '"]')
PATTERN_STOP_WANT = "pattern: /^\\/api\\/v1\\/hub\\/tasks\\/([^/]+)\\/stop$/u"
PATTERN_BUDGET_WANT = "pattern: /^\\/api\\/v1\\/hub\\/tasks\\/([^/]+)\\/budget$/u"
JSON_ACTIONS_WANT = 'action === "hub.reply" || action === "hub.stop" || action === "hub.budget"'

# S04：PREVIEW_ALLOW 里本片动到的 5 条（枚举按取值比，不看引号与空白）
PREVIEW_TYPE_WANT = (("preview", "type"), ("enum", ("回复", "停止")))
BUDGET_TAIL = (
    (("preview", "version", "*"), ("fn", "allowNonNegativeInt")),
    (("preview", "attempts_used"), ("fn", "allowNonNegativeInt")),
    (("preview", "max_attempts_total", "*"), ("fn", "allowNonNegativeInt")),
    (("preview", "max_wall_seconds_total", "*"), ("fn", "allowNonNegativeInt")),
)
STOP_SHARED = ((("preview", "task_id"), ("fn", "allowHubLetterTaskId")), (("preview", "sha256_12"), ("fn", "allowSha256_12")))

# S05：README 里被钉住的句子与既有段落（t042、t076、t080、t083 逐字钉着；本片只核对「仍在」）
README_KEEP = (
    "23 条读路由、预览、14 条写路由", "本片加的 23 条只读数据路由", "## 日志跟随", "状态码：201 作业创建成功",
    "**作业表只在内存里**", "第 2 片加 20 条只读数据路由",
)
README_ROWS_WANT = (
    "POST /api/v1/hub/tasks/<task>/stop    config hub stop --task=<task> --body-b64=<base64>（90 秒）",
    "POST /api/v1/hub/tasks/<task>/budget    config hub budget --task=<task> --attempts=<n> --reason-b64=<base64>（90 秒）",
)
README_SECTION_TOKENS = (STOP, BUDGET, "--body-b64", "--reason-b64", "--json", "v1;task=", ";contract=", "exit_code", "attempts", "reason")
README_LIMIT_TOKENS = ("hub reply", "hub stop", "hub budget")

# S06：替身里 T019 点名、一个都不许少的记号
FAKE_KERNEL_MARKS = (
    "FAKE_KERNEL_REPORT", "FAKE_WRITE_PREVIEW", "FAKE_WRITE_PLAN", "FAKE_WRITE_GATE", "FAKE_WRITE_BEGIN", "--dry-run",
    "--expect-state", '"ok"', '"stale"', '"audit-fail"', '"pause"',
)
# 旧的条数说法（合同第二节：15 时代的五种一处都不许再出现，改成 17 / 17 / 18；14 时代的四种本来就不在，也不许再出现）
OLD_COUNT_NOTES = ("十五条写路由", "十五个写 action", "十五条写命令", "十六条示例", "恰好 15 条",
                   "十四条写路由", "十四个写 action", "十五条示例", "恰好 14 条")
#: 合同第二节点名的新说法（文件头与各处注释里写死的条数；空白不敏感）
NEW_COUNT_NOTES = (("17 条写路由", r"17\s*条写路由"), ("17 个写 action", r"17\s*个写\s*action"), ("18 条示例", r"18\s*条示例"),
                   ("恰好 17 条", r"恰好\s*17\s*条"))
W3_STOP_WANT = '"hub.stop": { task: "T086", text: "demo stop body" }'
W3_BUDGET_WANT = '"hub.budget": { task: "T086", attempts: 5, reason: "demo budget reason" }'

SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")

# ---------------------------------------------------------------------------

_TS_COMMENT = re.compile(r"(?<![:'\\\\\"])//[^\n]*|/\*.*?\*/", re.S)
_ALLOW_ENTRY = re.compile(r"\[\s*\[([^\]]*)\]\s*,\s*(allowEnum\s*\(([^()]*)\)|[A-Za-z_$][\w$]*)\s*\]")


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T086 的新文件）"
    return rel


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
    """去注释后的 code 里 `<marker> … = [ "a", "b" ]`（或 `"key": [ … ]`）的字符串元素；类型标注里的 [] 不算；找不到给 None。"""
    at = code.find(marker)
    if at < 0:
        return None
    found = re.search(r"[=:]\s*\[([^\]]*)\]", code[at:at + 4000])
    return None if found is None else re.findall(r'"([^"]*)"', found.group(1))


def _key_statements(region, key):
    """validValue 那一段（去过注释）里 "key" 所在的语句：从它起到下一个分号为止（比对形）。"""
    flat = _flat(region)
    out = []
    for found in re.finditer(re.escape(f'"{key}"'), flat):
        end = flat.find(";", found.end())
        out.append(flat[found.end():end if end >= 0 else len(flat)])
    return out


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


def _route_item(text, route):
    """writeRoutes() 里 name 是 route 的那一条路由（到下一条 name 之前的原文）；找不到给空串。"""
    routes = _block(text, "export function writeRoutes(", "\n];")
    quoted = _one_quote(routes)
    at = quoted.find(f'name: "{route}"')
    if at < 0:
        return ""
    nxt = quoted.find('name: "', at + 10)
    return quoted[at:nxt if nxt >= 0 else len(quoted)]

def test_s01_registry_and_validation():
    """S01 / D01（合同第一节）：WRITE_ACTIONS 登记 hub.stop（必填 task/text）与 hub.budget（必填 task/attempts/reason），逐字、空白不敏感，
    旧 15 个 action 的名字都还在；validValue 加 attempts 一支（整数、下限 1、上限 20）与 reason 一支（走既有的 validReplyText）；
    text 与 task 两支既有、照用。每一类 400 的提示与「不回显请求里的值」由 S08 的探针背书。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    problems = []
    table = _block(code, "export const WRITE_ACTIONS", "\n};")
    if not table:
        problems.append("writeroutes.ts 应有 export const WRITE_ACTIONS（既有导出）")
    else:
        table_flat = _flat(table)
        for want in (SPEC_STOP_WANT, SPEC_BUDGET_WANT):
            if _flat(want) not in table_flat:
                problems.append(f"WRITE_ACTIONS 应登记（逐字，空白不敏感）：{want}")
        for name in OLD_ACTIONS_15:
            if f'"{name}":{{' not in table_flat:
                problems.append(f"WRITE_ACTIONS 的旧 action「{name}」不该被改名或删掉")
    region = _fn_region(code, "function validValue(")
    if not region:
        problems.append("writeroutes.ts 应有 validValue（既有函数）")
    else:
        statements = _key_statements(region, "attempts")
        if not statements:
            problems.append("validValue 应加 attempts 一支")
        elif not any(re.search(r"Number\.isInteger\(", s) and re.search(r"(?:>=1|>0)(?![\d.])", s)
                     and re.search(r"(?:<=20|<21)(?![\d.])", s) for s in statements):
            problems.append("validValue 的 attempts 支应是整数、不小于 1、不大于 20（20 是内核写死的上限，kit_hub.py）")
        statements = _key_statements(region, "reason")
        if not statements:
            problems.append("validValue 应加 reason 一支")
        elif not any("validReplyText(" in s for s in statements):
            problems.append("validValue 的 reason 支应走既有的 validReplyText（去首尾空白后 1–2000 码点、C0 只许 \\t\\n\\r）")
        for key in ("task", "text"):
            if not _key_statements(region, key):
                problems.append(f"validValue 的 {key} 支既有，应照用")
    fail_if(problems, "登记与校验（S01）")


def test_s02_argv_and_open_sets():
    """S02 / D02、D03（合同第二节）：OPEN_WRITE_COMMAND_PATHS 含 config hub stop 与 config hub budget 各一条、旧 15 条都在；PENDING 的导出保留、
    不再含这两条（是不是空数组不钉：后续片往里记新命令是设计内行为，照 t083 的口径；开放集合与内核集合相等由 write-argv 的 W2 比）；
    NOT_OPEN_WRITE_COMMANDS 七条命令路径都在；WRITE_ARGV 两行示例逐字（base64 在本文件算出来）且旧 16 行的键都在；buildWriteArgv 两条分支的
    记号与次序写死，开关不拆成两项、分支里没有别的开关；整个 buildWriteArgv 里没有那四个开关；15 时代那五种条数说法与 14 时代那四种一处都不留，
    条数写成 17 条写路由 / 17 个写 action / 18 条示例 / 恰好 17 条；文件头补上两条命令。
    base64 逐字节对得上由 S07（内核解析器）与 S08（探针）背书。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    problems = []
    commands = ("config hub stop", "config hub budget")
    listed = _array_after(code, "export const OPEN_WRITE_COMMAND_PATHS")
    if listed is None:
        problems.append("writeroutes.ts 应有 export const OPEN_WRITE_COMMAND_PATHS（既有导出）")
    else:
        for command in commands:
            if listed.count(command) != 1:
                problems.append(f"OPEN_WRITE_COMMAND_PATHS 应含恰好一条「{command}」（实际 {listed.count(command)} 条）")
        for path in OPEN_15:
            if path not in listed:
                problems.append(f"OPEN_WRITE_COMMAND_PATHS 的旧命令「{path}」不该被改名或删掉")
    pending = _array_after(code, "export const PENDING_WRITE_COMMAND_PATHS")
    if pending is None:
        problems.append("PENDING_WRITE_COMMAND_PATHS 的导出应保留（给后续片留位置）")
    else:
        for command in commands:
            if command in pending:
                problems.append(f"PENDING_WRITE_COMMAND_PATHS 不该再含「{command}」（本片把它挪进开放集合）")
    if "挪进开放集合（r3 第 234 轮，D2b）" not in text:
        problems.append("PENDING 那段注释应改写成「config hub stop、config hub budget 已挪进开放集合（r3 第 234 轮，D2b）」")
    not_open = _block(code, "export const NOT_OPEN_WRITE_COMMANDS", "\n];")
    if not not_open:
        problems.append("writeroutes.ts 应有 NOT_OPEN_WRITE_COMMANDS（既有导出）")
    else:
        for path in NOT_OPEN_7:
            if _flat("[" + ", ".join(json.dumps(part) for part in path) + "]") not in _flat(not_open):
                problems.append(f"NOT_OPEN_WRITE_COMMANDS 不动：命令路径 {path} 应仍在")
    examples = _block(code, "export const WRITE_ARGV", "\n};")
    if not examples:
        problems.append("writeroutes.ts 应有 export const WRITE_ARGV（既有导出）")
    else:
        examples_flat = _flat(examples)
        for want in (ARGV_STOP_WANT, ARGV_BUDGET_WANT):
            if _flat(want) not in examples_flat:
                problems.append("WRITE_ARGV 应加一行示例（逐字，空白不敏感）：" + want)
        for key in OLD_ARGV_KEYS_16:
            if f'"{key}":[' not in examples_flat:
                problems.append(f"WRITE_ARGV 的旧示例「{key}」不该被删掉")
    build = _fn_region(code, "function buildWriteArgv(")
    if not build:
        problems.append("writeroutes.ts 应有 buildWriteArgv（既有函数）")
    else:
        for action, marks, extra_bad in ((STOP, ["--task=", "--body-b64="], ("--attempts=", "--reason-b64=")),
                                         (BUDGET, ["--task=", "--attempts=", "--reason-b64="], ("--body-b64=",))):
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
            for bad in ('"--body-b64",', "`--body-b64`,", '"--attempts",', "`--attempts`", '"--reason-b64",', "`--reason-b64`,",
                        "--task ", "--dry-run", "--json", "--expect-state", "--yes") + extra_bad:
                if bad in branch:
                    problems.append(f"buildWriteArgv 的 {action} 分支不该出现 {bad}（开关不取值；基础 argv 不含那四个开关）")
        for bad in ("--dry-run", "--json", "--expect-state", "--yes"):
            if bad in _flat(build):
                problems.append(f"buildWriteArgv 里不该出现 {bad}（基础 argv 不含那四个开关，W3 钉着）")
    for note in OLD_COUNT_NOTES:
        if note in text:
            problems.append(f"writeroutes.ts 里写死的条数「{note}」应按合同第二节改成 17 / 17 / 18")
    for note, pattern in NEW_COUNT_NOTES:
        if re.search(pattern, text) is None:
            problems.append(f"writeroutes.ts 里写死的条数应有「{note}」（合同第二节：17 条写路由、17 个写 action、18 条示例、恰好 17 条）")
    head = "\n".join(text.splitlines()[:10])
    for name in ("hub reply", "hub stop", "hub budget"):
        if name not in head:
            problems.append(f"writeroutes.ts 文件头那份命令名单应有 {name}")
    fail_if(problems, "argv 与开放集合（S02）")


def test_s03_token_execute_route():
    """S03 / D04、D05、D06、D07（合同第三节）：hub.stop 与 hub.budget 的令牌正则带锚点、内容与 scripts/kit_roles.py 的 HUB_STOP_STATE_RE /
    HUB_BUDGET_STATE_RE 同一份（从内核源码读出来核对停工条件），注释注明出处；旧的 STATE_RE 与 HUB_REPLY_STATE_RE 一字不改；checkPreview
    引到两条新正则；executeWrite 里三个 hub action 都补 --json（写成合同那一句）、--json 排在 --expect-state= 之前、--yes 仍只在 needs_yes 为真时给；
    runWrite 里退出 3 转 409 只认 hub.stop 与 hub.budget、操作仍记 failed / exit；写路由 api.hub.tasks.stop 与 api.hub.tasks.budget 各一条
    （POST、路径正则逐字、路径参数键 task、不标 public），旧路由名都在。各认各的令牌、坏令牌 500、两条 409 由 S09 的探针背书。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    kernel = read_rel(KIT_ROLES_REL)
    literals = ((STOP_RE_WANT, "HUB_STOP_STATE_RE", "v1;task=(?:[0-9a-f]{64}|absent)"),
                (BUDGET_RE_WANT, "HUB_BUDGET_STATE_RE", "v1;task=(?:[0-9a-f]{64}|absent);contract=(?:[0-9a-f]{64}|absent)"))
    for literal, name, body in literals:
        found = re.search(name + r'\s*=\s*re\.compile\("([^"]+)"\)', kernel)
        assert found is not None and found.group(1) == body, f"scripts/kit_roles.py 的 {name} 应是 re.compile(\"{body}\")（合同 Repository facts；变了按停工条件报告）"
        if _flat(literal) not in flat:
            problems.append(f"writeroutes.ts 应有带锚点的令牌正则（逐字）：{literal}")
        at = text.find(literal)
        if at >= 0 and "kit_roles" not in text[max(0, at - 600):at + len(literal) + 300]:
            problems.append(f"令牌正则 {literal} 旁的注释应注明出处（scripts/kit_roles.py）")
    for want in (STATE_RE_WANT, REPLY_RE_WANT):
        if _flat(want) not in flat:
            problems.append("既有的令牌正则应一字不改：" + want)
    check = _fn_region(code, "function checkPreview(")
    if not check:
        problems.append("writeroutes.ts 应有 checkPreview（既有函数）")
    else:
        for literal, name, _body in literals:
            if not _uses_regex(code, _flat(check), re.escape(literal)):
                problems.append(f"checkPreview 应按 action 选令牌正则：{name} 那一支引到新正则（直接写字面量、引常量的名字、经一个小函数都认）")
        if '"hub.reply"' not in _flat(check):
            problems.append("checkPreview 的 hub.reply 一支应保留")
    execute = _fn_region(code, "async function executeWrite(")
    if not execute:
        problems.append("writeroutes.ts 应有 executeWrite（既有函数）")
    else:
        execute_flat = _flat(execute)
        if _flat(JSON_ACTIONS_WANT) not in execute_flat:
            problems.append("executeWrite 补 --json 的那一句应逐字是：" + JSON_ACTIONS_WANT)
        if not _ordered(execute_flat, ['"--json"', '"--expect-state="']):
            problems.append("执行 argv 里 --json 应排在 --expect-state= 之前（合同第三节写死）")
        if _flat('record.needsYes ? ["--yes"] : []') not in execute_flat:
            problems.append("--yes 仍应只在预览的 needs_yes 为真时给")
    run = _fn_region(code, "async function runWrite(")
    if not run:
        problems.append("writeroutes.ts 应有 runWrite（既有函数）")
    else:
        run_flat = _flat(run)
        for action in (STOP, BUDGET):
            if f'"{action}"' not in run_flat:
                problems.append(f"runWrite 里退出 3 转 409 的那一支应认 {action}")
        if re.search(r"===3(?![\d.])", run_flat) is None or "409" not in run_flat:
            problems.append("runWrite 里应有「退出码 3 → 409」的分支（hub.stop 与 hub.budget）")
        if '"failed"' not in run_flat or '"exit"' not in run_flat:
            problems.append("退出 3 的操作仍记 failed、reason 是 exit（不加新的操作状态）")
        if _flat('exitCode === 4') not in run_flat or '"stale"' not in run_flat:
            problems.append("退出 4 → 409、操作记 stale 的既有分支应保留")
    routes = _block(text, "export function writeRoutes(", "\n];")
    if not routes:
        problems.append("writeroutes.ts 应有 writeRoutes（既有函数）")
    else:
        names = re.findall(r'name:\s*"([^"]+)"', _one_quote(routes))
        for route, pattern, action in (("api.hub.tasks.stop", PATTERN_STOP_WANT, STOP),
                                       ("api.hub.tasks.budget", PATTERN_BUDGET_WANT, BUDGET)):
            if names.count(route) != 1:
                problems.append(f"writeRoutes() 里应只有一条 name: \"{route}\"（实际 {names.count(route)} 条）")
            item = _route_item(text, route)
            if not item:
                continue
            item_flat = _flat(item)
            for piece in ('method: "POST"', pattern, f'run("{action}", {{ task: params[0]'):
                if _flat(piece) not in item_flat:
                    problems.append(f"新写路由 {route} 应含逐字片段（空白不敏感）：{piece}")
            if re.search(r"\bpublic\s*:\s*true", item):
                problems.append(f"新写路由 {route} 不标 public（要会话与 CSRF）")
        for name in OLD_ROUTES:
            if name not in names:
                problems.append(f"writeRoutes() 的旧路由「{name}」不该被改名或删掉")
    fail_if(problems, "令牌、执行与路由（S03）")


def test_s04_preview_allow():
    """S04 / D08（合同第四节）：PREVIEW_ALLOW 里 preview.type 恰好一条、放行「回复」与「停止」（同一路径命中的规则要全部通过，不许再加第二条）；
    末尾追加 4 条 budget 的数值叶子（路径、校验器照合同；4 条之间的先后不钉）且都排在 running_turns 那条之后；stop 复用的 task_id 与 sha256_12
    两条仍在；binding_changes 的行仍不少于 12 条；白名单里仍没有 state 与 unreadable 键；preview.chars / decision / facts_checked 不登记。
    合格值放行、越界遮成 <redacted> 由 S10 的探针背书。"""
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
    type_rules = [entry for entry in entries if entry[0] == ("preview", "type")]
    if type_rules != [PREVIEW_TYPE_WANT]:
        problems.append(f"PREVIEW_ALLOW 的 preview.type 应恰好一条、放行「回复」「停止」：{PREVIEW_TYPE_WANT}（实际 {type_rules}）")
    for want in BUDGET_TAIL:
        hits = [index for index, entry in enumerate(entries) if entry == want]
        if len(hits) != 1:
            problems.append(f"PREVIEW_ALLOW 应恰好一条 {want[0]} → {want[1]}（实际 {len(hits)} 条）")
        elif hits[0] <= anchor:
            problems.append(f"{want[0]} 应追加在末尾（排在 running_turns.* 那条之后；4 条之间的先后不钉）")
    for want in STOP_SHARED:
        if want not in entries:
            problems.append(f"{want[0]} 应仍在（stop 的预览复用，一行不动）")
    if sum(1 for (path, _) in entries if path[:1] == ("binding_changes",)) < 12:
        problems.append("PREVIEW_ALLOW 里 binding_changes.* 的行应仍有不少于 12 条（一行不动）")
    for path, _ in entries:
        if "state" in path or "unreadable" in path:
            problems.append(f"PREVIEW_ALLOW 里不该有 state / unreadable 键：{path}")
    for banned in ("chars", "decision", "facts_checked"):
        if any(path == ("preview", banned) for path, _ in entries):
            problems.append(f"preview.{banned} 是布尔与整数，不该登记进 PREVIEW_ALLOW")
    fail_if(problems, "预览白名单（S04）")


def _section(text, title):
    """README 里 title 那一节（到下一个二级标题为止）；找不到给空串。"""
    at = text.find(title)
    if at < 0:
        return ""
    nxt = text.find("\n## ", at + 1)
    return text[at:nxt if nxt >= 0 else len(text)]


def test_s05_readme():
    """S05 / D11（合同第七节）：README 的写路由表多两行（逐字，空白不敏感）；「写操作」一节另起两条，讲到 hub.stop / hub.budget、必填键、--body-b64 /
    --reason-b64、执行这一支带 --json、两种令牌、退出 3 转 409 与 exit_code，条数改成 17；「已知限制」里的条数改成 17、名单补上 hub reply /
    hub stop / hub budget；被钉住的「23 条读路由、预览、14 条写路由」与「本片加的 23 条只读数据路由」两句、全文的「14 条写路由」与既有段落都还在。"""
    text = read_rel(README_REL)
    problems = []
    flat_all = _flat(text)
    for row in README_ROWS_WANT:
        if _flat(row) not in flat_all:
            problems.append("README 的写路由表应多一行（空白不敏感）：" + row)
    section = _section(text, "## 写操作")
    if not section:
        problems.append("README 应有「## 写操作」一节")
    else:
        body = _flat(section).replace("`", "")
        for token in README_SECTION_TOKENS:
            if _flat(token) not in body:
                problems.append(f"README「写操作」一节另起的那条应讲到「{token}」")
        if re.search(r"17条写路由", body) is None:
            problems.append("README「写操作」一节里没被钉住的条数应改成「17 条写路由」")
    limits = _section(text, "## 已知限制")
    if not limits:
        problems.append("README 应有「## 已知限制」一节")
    else:
        limits_flat = _flat(limits)
        if re.search(r"写路由覆盖17条", limits_flat) is None:
            problems.append("README「已知限制」里的「写路由覆盖 N 条」应改成 17")
        for token in README_LIMIT_TOKENS:
            if _flat(token) not in limits_flat:
                problems.append(f"README「已知限制」里写路由覆盖的那份名单应补上「{token}」")
    for piece in README_KEEP:
        if piece not in text:
            problems.append(f"README 里既有的「{piece}」应一字不动（t042 / t076 / t080 / t083 钉着）")
    if re.search(r"14\s*条写路由", text) is None:
        problems.append("README 全文应至少保留一处「14 条写路由」")
    fail_if(problems, "README（S05）")


# S06：替身的四处（合同第五节第 1–4 条、兼容性第 6 条）
FAKE_HUB_LITERAL = re.compile(r"hub\s*:\s*\{([^}]*)\}")
FAKE_STOP_STMT = re.compile(r"^SUBACTIONS\.hub\.stop\s*=\s*[\"']hub\.stop[\"']\s*;[ \t]*$", re.M)
FAKE_BUDGET_STMT = re.compile(r"^SUBACTIONS\.hub\.budget\s*=\s*[\"']hub\.budget[\"']\s*;[ \t]*$", re.M)
FAKE_BUSY_EXIT = re.compile(r"plan===\"busy\".{0,400}?(?:process\.exit\(3\)|process\.exitCode=3)(?![\d.])")


def _fake_kernel_problems(fake):
    """替身 fake-write-kernel.mjs 四处的检查。第一处：SUBACTIONS 的对象字面量一字不动（t031 D11 的正则要求 } 紧跟 "hub.unset"）——hub 那一组里
    set / unset 都在，里面没有 reply、stop、budget，也不许另起第二处 hub: 字面去凑；hub.stop 与 hub.budget 写在 const SUBACTIONS = {…}; 之后
    另起的两行。第二处：stateFor 有 hub.stop 一支（派 v1;task=…）与 hub.budget 一支（派 v1;task=…;contract=…）。第三处：FAKE_WRITE_PLAN 加 busy 一档
    （退出 3、stdout 空、stderr 一行原文，逐字钉住：D06 的 messages 就是它）。第四处：「读一支」的 if 判据收窄成「argv 里含 --json 且没有以
    --expect-state= 开头的项」——写命令的执行带 --json 与 --expect-state=，要落到 FAKE_WRITE_PLAN 那一支，busy 档才可达；读命令那一支照旧。
    四处合起来的作用由 _fake_kernel_behavior_problems（替身实跑）与执行端的 hub-stop-budget-routes.test.ts（V01）证。"""
    problems = []
    code = strip_ts_comments(fake)
    flat = _flat(code)
    literals = FAKE_HUB_LITERAL.findall(code)
    if len(literals) != 1:
        problems.append("替身的 SUBACTIONS 里 `hub: { … }` 这一处字面应恰好有一处（实际 " + str(len(literals))
                        + " 处）：不许另起第二处 hub: 字面去凑")
    else:
        members = dict(re.findall(r"([A-Za-z_]\w*)\s*:\s*[\"']([^\"']*)[\"']", literals[0]))
        for key, action in (("set", "hub.set"), ("unset", "hub.unset")):
            if members.get(key) != action:
                problems.append('替身的 SUBACTIONS.hub 对象字面量应一字不动：里头应有 ' + key + ': "' + action + '"')
        for key in ("reply", "stop", "budget"):
            if re.search(r"\b" + key + r"\s*:", literals[0]):
                problems.append("替身的 SUBACTIONS.hub 对象字面量里不该出现 " + key + "（t031 D11 的正则要求 } 紧跟 \"hub.unset\"）：写在 const SUBACTIONS = {…}; 之后另起的一行")
    const_at = code.find("const SUBACTIONS = {")
    for action, pattern in ((STOP, FAKE_STOP_STMT), (BUDGET, FAKE_BUDGET_STMT)):
        statement = pattern.search(code)
        if statement is None:
            problems.append(f'替身应在 const SUBACTIONS = {{…}}; 之后另起一行写 SUBACTIONS.hub.{action} = "{action}";'
                            f'（不加的话 deriveAction 推不出 {action}，预览的 action 是 null）')
        elif const_at < 0 or statement.start() < const_at:
            problems.append(f'SUBACTIONS.hub.{action} = "{action}"; 应写在 const SUBACTIONS = {{…}}; 之后')
    state_for = _fn_region(code, "function stateFor(")
    for action, segment in ((STOP, "task="), (BUDGET, "contract=")):
        if f'"{action}"' not in state_for or segment not in state_for:
            problems.append(f"替身的 stateFor 应给 {action} 派 v1;{segment}… 形状的令牌")
    if '"busy"' not in flat:
        problems.append("替身的 FAKE_WRITE_PLAN 应加一档 busy（退出 3，stderr 一行 ERROR）")
    else:
        busy = FAKE_BUSY_EXIT.search(flat)
        if busy is None:
            problems.append("替身的 busy 一档应退出 3（process.exit(3) 或 process.exitCode = 3）")
        else:
            # 比对形：单引号当双引号、去空白；换行是源码里那两个字符
            if _flat('process.stderr.write("' + BUSY_LINE + '\\n");') not in busy.group(0):
                problems.append("替身的 busy 一档应往 stderr 写这一行原文（逐字，D06 的 messages 就是它）：" + BUSY_LINE)
            if "stdout.write(" in busy.group(0):
                problems.append("替身的 busy 一档 stdout 应为空（合同第五节第 3 处）")
    # 第四处：打 {} 的那个 if（读一支）的判据——合同第五节第 4 处：includes 配 some，「--json」「--expect-state=」两个参数逐字；&& 两侧的先后不钉
    # （替身里写的是 stdout.write("{}\n")：锚点是引号加两个花括号，别把 \n 当成已经闭合的引号）
    read_at = code.find('"{}')
    cond_at = body_at = -1
    if read_at >= 0:
        ifs = [found.start() for found in re.finditer(r"\bif\s*\(", code[:read_at])]
        cond_at = ifs[-1] if ifs else -1
        body_at = code.rfind("{", 0, read_at)
    cond = _flat(code[cond_at:body_at]) if 0 <= cond_at < body_at else ""
    narrowed = (cond.startswith("if(") and 'argv.includes("--json")' in cond
                and re.search(r"!argv\.(?:some|every)\(", cond) is not None and 'startswith("--expect-state=")' in cond.lower())
    if not narrowed:
        problems.append('替身「读一支」的判据应收窄成「argv 里含 --json 且没有以 --expect-state= 开头的项」（合同第五节第 4 处，includes 配 some）：'
                        "写命令的执行带 --json 与 --expect-state=，要落到 FAKE_WRITE_PLAN 那一支，busy 档才可达；读命令那一支照旧打 {}")
    return problems


def _fake_kernel_behavior_problems():
    """替身在 node 下实跑（合同第五节第 1–4 处的作用；只看行为，不钉分支在源码里的先后）。
    预览一支：config hub stop / config hub budget 的预览 argv（不带 FAKE_WRITE_PREVIEW）打出的 JSON 里 action 是 hub.stop / hub.budget（第 1 处：deriveAction
    查得到）、state 是各自形状的令牌（第 2 处：stateFor）。执行一支：三个 hub 写命令的执行 argv（带 --json 与 --expect-state=）配 FAKE_WRITE_PLAN=busy
    应退出 3、stdout 空、stderr 恰是那一行原文（第 3、4 处），配 stale 应退出 4。读一支：只带 --json 的读命令仍打 {} 并按 FAKE_KERNEL_EXIT 退出。
    基线上「读一支」把带 --json 的执行也接走：写命令的执行拿到的都是 {} 与退出码 0，busy 档是死代码；deriveAction 也还推不出 hub.stop / hub.budget。"""
    node = shutil.which("node")
    if node is None:
        return ["找不到 node：替身实跑不了（与 S08–S10 同一个前提）"]
    env = {key: value for key, value in os.environ.items() if not key.startswith("FAKE_")}

    def run(argv, extra=None):
        return subprocess.run([node, str(REPO_ROOT / FAKE_KERNEL_REL), "--repo", "demo-repo", *argv], cwd=str(REPO_ROOT),
                              env={**env, **(extra or {})}, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)

    problems = []
    token = "v1;task=" + "a" * 64
    executions = (
        (STOP, ["config", "hub", "stop", "--task=T086", "--body-b64=" + BODY_B64], token),
        (BUDGET, ["config", "hub", "budget", "--task=T086", "--attempts=5", "--reason-b64=" + REASON_B64], token + ";contract=" + "b" * 64),
        ("hub.reply", ["config", "hub", "reply", "--task=T086", "--reply-to=" + MSG_ID, "--body-b64=" + BODY_B64],
         "v1;letter=" + "c" * 64 + ";replies=" + "d" * 64 + ";task=" + "e" * 64),
    )
    rows = []
    for action, base, state in executions:
        execution = [*base, "--json", "--expect-state=" + state]
        rows.append(("busy 档、" + action + " 的执行 argv", {"FAKE_WRITE_PLAN": "busy"}, execution, 3, "", BUSY_LINE + "\n"))
        rows.append(("stale 档、" + action + " 的执行 argv", {"FAKE_WRITE_PLAN": "stale"}, execution, 4, "", None))
    read = ["config", "hub", "inbox", "--json"]
    rows.append(("读命令（只带 --json）", {}, read, 0, "{}\n", ""))
    rows.append(("读命令（只带 --json）、FAKE_KERNEL_EXIT=4", {"FAKE_KERNEL_EXIT": "4"}, read, 4, "{}\n", ""))
    for label, extra, argv, code_want, out_want, err_want in rows:
        done = run(argv, extra)
        want_err = "" if err_want is None else "、stderr " + repr(err_want)
        if done.returncode != code_want or done.stdout != out_want or (err_want is not None and done.stderr != err_want):
            problems.append("替身实跑「" + label + "」：应退出 " + str(code_want) + "、stdout " + repr(out_want) + want_err
                            + "，实际退出 " + str(done.returncode) + "、stdout " + repr(done.stdout) + "、stderr " + repr(done.stderr))
    for action, base, shape in ((STOP, executions[0][1], r"v1;task=[0-9a-f]{64}"),
                                (BUDGET, executions[1][1], r"v1;task=[0-9a-f]{64};contract=[0-9a-f]{64}")):
        done = run([*base, "--dry-run", "--json"])
        try:
            preview = json.loads(done.stdout)
        except ValueError:
            preview = None
        state = preview.get("state") if isinstance(preview, dict) else None
        if (done.returncode != 0 or not isinstance(preview, dict) or preview.get("action") != action or preview.get("dry_run") is not True
                or not (isinstance(state, str) and re.fullmatch(shape, state))):
            problems.append("替身实跑「" + action + " 的预览 argv」：应退出 0、打出 dry_run 为真、action 是 " + action + "、state 合 ^" + shape + "$ 的预览 JSON，实际退出 "
                            + str(done.returncode) + "、stdout " + repr(done.stdout[:300]) + "、stderr " + repr(done.stderr[:300]))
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
    """write-argv.test.ts 的 W4 里，Object.keys(WRITE_ACTIONS).sort() 那份名单之后的部分：去注释、比对形，再按 it( 切成一块块（找不到给空表）。"""
    w4 = argv_test[argv_test.find('describe("W4'):] if 'describe("W4' in argv_test else ""
    names_at = w4.find("expect(Object.keys(WRITE_ACTIONS).sort()).toEqual([")
    end = w4.find("]);", names_at) if names_at >= 0 else -1
    return [_flat(strip_ts_comments(part)) for part in re.split(r"\n\s{2}it\(", w4[end + 3:])] if end >= 0 else []


def test_s06_locked_tests_rewritten():
    """S06 / D10（合同兼容性第 1、5、6 条与第五节）：write-argv.test.ts 只按点名的六处改——W1 的 --yes 用例豁免 hub.stop 与 hub.budget；W2 的 describe
    标题改成「= 17 条」、expect(open).toHaveLength(17)、「两张表合起来比内核集合、互不相交」的写法保留、注释补「config hub stop、config hub budget 已挪进开放集合」；
    W2 那个 it 的标题改成「恰好 17 条」；W3 的示例加两条且四个禁用开关不变；W4 的 action 名单加两条（字典序 hub.budget < hub.reply < hub.set < hub.stop）；
    W4 另起 hub.stop 与 hub.budget 的取值用例与 buildWriteArgv 的逐项断言；redaction.test.ts 追加的用例讲到 budget 的四个叶子与「停止」；
    替身只加四处（对象字面量之后新加的两行、stateFor 两支、busy 一档与它 stderr 那一行原文、「读一支」的判据收窄：含 --json 且没有以 --expect-state= 开头的项），
    T019 点名的记号一个不少，也不钉分支在源码里的先后；替身在 node 下实跑：预览推出 hub.stop / hub.budget 与各自形状的令牌，三个 hub 写命令的执行 argv
    （带 --json 与 --expect-state=）落到执行一支，busy 档退出 3、stderr 恰是那一行，读命令照旧打 {}；
    tests/test_gate_t083_baseline.py 放开站主点名的两处；两份新用例文件在位、各自不少于 4 条用例、
    没有 skip / only / todo。逐字的形状留给包内用例。"""
    problems = []
    argv_test = read_rel(ARGV_TEST_REL)
    argv_flat = _flat(argv_test)
    if SKIP_MARK.search(argv_test):
        problems.append("write-argv.test.ts 不许 skip / only / todo")
    if "expect(open).toHaveLength(15)" in argv_flat or "expect(open).toHaveLength(14)" in argv_flat:
        problems.append("W2 的 expect(open).toHaveLength(15) 应改成 17")
    if "expect(open).toHaveLength(17)" not in argv_flat:
        problems.append("W2 应是 expect(open).toHaveLength(17)")
    if "=15条" in argv_flat or "=14条" in argv_flat:
        problems.append("W2 的 describe 标题里的「= 15 条」应改成 17")
    if "=17条" not in argv_flat:
        problems.append("W2 的 describe 标题应是「= 17 条」")
    w1 = _block(argv_test, 'describe("W1', 'describe("W2')
    for action in (STOP, BUDGET):
        if action not in w1:
            problems.append(f"W1 的 --yes 用例应豁免 {action}（内核的 config hub stop / budget 没有 --yes）")
    w2 = _block(argv_test, 'describe("W2', 'describe("W3')
    w2_flat = _flat(strip_ts_comments(w2))
    if "恰好15条" in w2_flat or "恰好14条" in w2_flat:
        problems.append("W2 那个 it 的标题「OPEN_WRITE_COMMAND_PATHS 恰好 15 条」应改成「恰好 17 条」（标题与断言不许打架）")
    if "恰好17条" not in w2_flat:
        problems.append("W2 那个 it 的标题应是「OPEN_WRITE_COMMAND_PATHS 恰好 17 条」")
    if "...PENDING_WRITE_COMMAND_PATHS" not in w2_flat or "expect(seen).toEqual(known)" not in w2_flat \
            or _flat("expect(new Set(known).size") not in w2_flat:
        problems.append("W2「两张表合起来与内核 --dry-run 集合逐条相等、互不相交」的写法应保留")
    for note in ("config hub reply", "config hub stop", "config hub budget", "挪进开放集合"):
        if note not in w2:
            problems.append(f"W2 的注释应保留「config hub reply 已挪进开放集合」并另加一句含「{note}」")
    w3 = _flat(strip_ts_comments(_block(argv_test, 'describe("W3', 'describe("W4')))
    for want in (W3_STOP_WANT, W3_BUDGET_WANT):
        if _flat(want) not in w3:
            problems.append("W3 的 examples 表应加一条（合同逐字）：" + want)
    for flag in ('"--dry-run"', '"--json"', '"--expect-state"', '"--yes"'):
        if flag not in w3:
            problems.append(f"W3 的四个禁用开关不变：应有 {flag}")
    names = _w4_names(argv_test)
    if names is None:
        problems.append("W4 的 action 名单（Object.keys(WRITE_ACTIONS).sort()）应保留")
    else:
        for action in (STOP, BUDGET):
            if action not in names:
                problems.append(f'W4 的 action 名单应加 "{action}"')
        order = [name for name in ("hub.budget", "hub.reply", "hub.set", "hub.stop") if name in names]
        if len(order) == 4 and order != ["hub.budget", "hub.reply", "hub.set", "hub.stop"]:
            problems.append("W4 的 action 名单按字典序：hub.budget < hub.reply < hub.set < hub.stop")
    rest = _w4_rest(argv_test)
    for action in (STOP, BUDGET):
        if f'"{action}"' not in "".join(rest):
            problems.append(f"W4 应另起 {action} 的取值用例（名单之外也要讲到它：先合法基线，再只改受测条件）")
        elif not any(f'"{action}"' in part for part in rest if "buildWriteArgv(" in part):
            problems.append(f"W4 应另起 buildWriteArgv 的 {action} 逐项断言（与取值用例写在同一个 it 里或另起一个都认）")
    redaction_test = read_rel(REDACTION_TEST_REL)
    if SKIP_MARK.search(redaction_test):
        problems.append("redaction.test.ts 不许 skip / only / todo")
    for mark in ("attempts_used", "max_attempts_total", "max_wall_seconds_total", "version", "停止"):
        if mark not in redaction_test:
            problems.append(f"redaction.test.ts 追加的 describe 应讲到 {mark}（合格值放行、越界遮成 <redacted>）")
    fake = read_rel(FAKE_KERNEL_REL)
    for mark in FAKE_KERNEL_MARKS:
        if mark not in fake:
            problems.append(f"替身 fake-write-kernel.mjs 里 T019 点名的记号「{mark}」不该少、不该改")
    problems += _fake_kernel_problems(fake)
    problems += _fake_kernel_behavior_problems()
    gate083 = read_rel(T083_GATE_REL)
    for piece in ('(("preview", "type"), ("enum", ("回复", "停止")))', "expect(open).toHaveLength(17)"):
        if piece not in gate083:
            problems.append("tests/test_gate_t083_baseline.py 应按合同 Scope 末尾放开这一处：" + piece)
    for rel, marks in ((ROUTES_TEST_REL, ("writeRoutes", "fake-write-kernel.mjs")), (REAL_TEST_REL, ("pi_dispatch.py",))):
        need_file(rel)
        that = read_rel(rel)
        if len(re.findall(r"\bit\(", that)) < 4:
            problems.append(f"{rel} 的用例应不少于 4 条（合同第五、六节的清单）")
        for mark in marks:
            if mark not in that:
                problems.append(f"{rel} 应含「{mark}」（合同第五、六节写明的写法）")
        if SKIP_MARK.search(that):
            problems.append(f"{rel} 不许 skip / only / todo")
    fail_if(problems, "被钉住的用例（S06）")


def test_s07_kernel_parser_accepts_example_argv():
    """S07（合同第二节）：WRITE_ARGV 的两行示例过内核真正的解析器（scripts/kit_config.py 的 build_parser，进程内 import）：加 --dry-run --json 解析出
    dry_run 与 json 为真、task / body_b64 / attempts / reason_b64 逐字相同；加 --json --expect-state=<各自形状的令牌> 解析出 expect_state 逐字相同；
    两条解析器都没有 --yes（加了就报用法错误）；base64 是标准 base64、解出来是示例正文。内核解析器变了就按合同的停工条件报告，不在这里放宽。"""
    code = strip_ts_comments(read_rel(WRITEROUTES_REL))
    examples = _block(code, "export const WRITE_ARGV", "\n};")
    problems = []
    rows = ((STOP, ["config", "hub", "stop", "--task=T086", "--body-b64=" + BODY_B64]),
            (BUDGET, ["config", "hub", "budget", "--task=T086", "--attempts=5", "--reason-b64=" + REASON_B64]))
    parsed = {}
    for action, want in rows:
        example = _array_after(examples, f'"{action}":') if examples else None
        if example != want:
            problems.append(f"WRITE_ARGV 的 {action} 示例行应是 {want}，实际 {example}")
        else:
            parsed[action] = example
    if problems:
        fail_if(problems, "示例行（S07）")
    scripts = str(REPO_ROOT / "scripts")
    sys.path.insert(0, scripts)
    try:
        import kit_config

        parser = kit_config.build_parser()

        def parse(argv):
            with contextlib.redirect_stderr(io.StringIO()):
                return parser.parse_args(argv)

        stop_body = parsed[STOP][1:]
        dry = parse(stop_body + ["--dry-run", "--json"])
        if not (dry.dry_run is True and dry.json is True and dry.task == "T086" and dry.body_b64 == BODY_B64):
            problems.append("stop 示例行加 --dry-run --json 应解析出 dry_run、json 为真与 task / body_b64 逐字相同")
        token = "v1;task=" + "a" * 64
        run = parse(stop_body + ["--json", "--expect-state=" + token])
        if run.json is not True or run.expect_state != token:
            problems.append("stop 示例行加 --json --expect-state=<令牌> 应解析出 json 为真、expect_state 逐字相同")
        budget_body = parsed[BUDGET][1:]
        bdry = parse(budget_body + ["--dry-run", "--json"])
        if not (bdry.dry_run is True and bdry.json is True and bdry.task == "T086" and bdry.attempts == 5
                and bdry.reason_b64 == REASON_B64):
            problems.append("budget 示例行加 --dry-run --json 应解析出 dry_run、json 为真与 task / attempts / reason_b64 相同")
        btoken = token + ";contract=" + "b" * 64
        brun = parse(budget_body + ["--json", "--expect-state=" + btoken])
        if brun.json is not True or brun.expect_state != btoken:
            problems.append("budget 示例行加 --json --expect-state=<令牌> 应解析出 json 为真、expect_state 逐字相同")
        for action, body in ((STOP, stop_body), (BUDGET, budget_body)):
            try:
                parse(body + ["--yes"])
            except SystemExit:
                pass
            else:
                problems.append(f"内核的 config {action.replace('.', ' ')} 解析器不该有 --yes（合同 Repository facts；变了就按停工条件报告）")
        for encoded, want in ((BODY_B64, DEMO_BODY), (REASON_B64, DEMO_REASON)):
            try:
                decode = base64.b64decode(encoded, validate=True).decode("utf-8")
            except (ValueError, UnicodeDecodeError) as exc:
                problems.append(f"示例里的 base64 应是标准 base64 的 UTF-8：{exc}")
            else:
                if decode != want:
                    problems.append(f"示例里的 base64 解出来应是「{want}」，实际「{decode}」")
    finally:
        sys.path.remove(scripts)
    fail_if(problems, "内核解析器（S07）")


# ---------------------------------------------------------------------------
# S08–S10：Vitest 探针（探针与它自带的替身内核写进 ts/packages/ui/test/，跑完即删，不进仓库）
# ---------------------------------------------------------------------------

PROBE_NAME = "t086-gate-probe.test.ts"
CONFIRM_409 = "ERROR: 确认号无效、已过期或已用过：请重新预览"
ARGV_409 = "ERROR: 确认号与这次请求的参数不符：请重新预览"
PREVIEW_500 = "ERROR: 内核的预览不合格"
BUSY_LINE = "ERROR: T086 的执行端正在办：等它交付再追加（这时确认会被拒绝，稍后再试）"

#: 探针自带的替身内核：每次调用的 argv 记进 FAKE_KERNEL_REPORT；按 --task= 的值给不同的令牌与退出码——T084 config 形状、T085 reply 形状、
#: T087 budget 缺 contract 段、T088 stop 给了 budget 形状、T089 预览退出 3、T090 预览的 action 是 hub.set；正文或理由含 STALE 执行退出 4、
#: 含 BUSY 执行退出 3；hub.reply 执行一律退出 3。
FAKE_KERNEL_JS = r'''import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";

const raw = process.argv.slice(2);
const at = raw.indexOf("--repo");
const argv = at >= 0 ? [...raw.slice(0, at), ...raw.slice(at + 2)] : [...raw];
const task = argv.find((part) => part.startsWith("--task="))?.slice("--task=".length) ?? "";
const expect = argv.find((part) => part.startsWith("--expect-state=")) ?? null;
const encoded = argv.find((part) => part.startsWith("--body-b64="))?.slice("--body-b64=".length)
  ?? argv.find((part) => part.startsWith("--reason-b64="))?.slice("--reason-b64=".length) ?? "";
const words = Buffer.from(encoded, "base64").toString("utf8");
const sub = argv[2] ?? "";
const report = process.env["FAKE_KERNEL_REPORT"];
if (report !== undefined) {
  appendFileSync(report, JSON.stringify({ event: "begin", argv, expect_state: expect === null ? null : expect.slice("--expect-state=".length) }) + "\n");
}
const hex = (seed) => createHash("sha256").update(seed).digest("hex");
const TOKEN = {
  stop: "v1;task=" + hex("task:" + task),
  budget: "v1;task=" + hex("task:" + task) + ";contract=" + hex("contract:" + task),
  reply: "v1;letter=" + hex("letter") + ";replies=" + hex("replies") + ";task=" + hex("task"),
};

if (argv.includes("--dry-run")) {
  if (task === "T089") {
    process.stderr.write("ERROR: demo busy preview\n");
    process.exit(3);
  }
  let action = "hub." + sub;
  let state = TOKEN[sub] ?? "v1;config=" + "0".repeat(64);
  if (task === "T084") state = "v1;config=" + "0".repeat(64);
  if (task === "T085") state = TOKEN.reply;
  if (sub === "budget" && task === "T087") state = "v1;task=" + hex("only-task");
  if (sub === "stop" && task === "T088") state = TOKEN.budget;
  if (task === "T090") action = "hub.set";
  const inner = sub === "stop"
    ? { from: "站主", to: "womovie-c8", type: "停止", task_id: task, chars: [...words.trim()].length, sha256_12: "0123456789ab", api_key: "sk-abcdefghijklmnopqrstuvwxyz012345" }
    : sub === "budget"
      ? { task_id: task, version: [3, 4], attempts_used: 2, max_attempts_total: [6, 9], max_wall_seconds_total: [21600, 32400], chars: 5, sha256_12: "0123456789ab" }
      : { from: "站主", to: "womovie-c8", type: "回复", task_id: task, in_reply_to: @MSG_ID@, carry: null, sha256_12: "0123456789ab" };
  process.stdout.write(JSON.stringify({ dry_run: true, action, preview: inner, needs_yes: false, notes: ["demo note"], state }) + "\n");
  process.exit(0);
}

process.stdout.write(JSON.stringify({ delivered: @MSG_ID@, audit: "aud-0123456789abcdef0123456789abcdef", notes: [] }) + "\n");
if (words.includes("STALE")) {
  process.stderr.write("ERROR: demo stale\n");
  process.exit(4);
}
if (words.includes("BUSY") || sub === "reply") {
  process.stderr.write(@BUSY_LINE@ + "\n");
  process.exit(3);
}
process.exit(0);
'''

#: 探针本体：进程内 createApp + writeRoutes（照 write-config.test.ts 的写法），内核子进程走上面那个替身；逐项结果写进 gate.log。
PROBE_TS = r'''import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { createApp } from "../src/app.ts";
import { KernelRunner } from "../src/kernel.ts";
import { ConfirmationTable } from "../src/confirmations.ts";
import { OperationTable } from "../src/operations.ts";
import * as routes from "../src/writeroutes.ts";
import * as redaction from "../src/redaction.ts";
import { redactJson } from "@themis/base/secrets";

const T86 = {
  kernel: @KERNEL@, log: @LOG@, msgId: @MSG_ID@, demoBody: @DEMO_BODY@, bodyB64: @BODY_B64@,
  demoReason: @DEMO_REASON@, reasonB64: @REASON_B64@, unicodeText: @UNICODE_TEXT@, unicodeB64: @UNICODE_B64@,
};
process.env["FAKE_KERNEL_REPORT"] = T86.log;

const show = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};
const nums = (value: unknown): unknown => Array.isArray(value) ? value.map(nums) : typeof value === "bigint" ? Number(value) : value;
const eq = (got: unknown, want: unknown, label: string): void => {
  if (show(nums(got)) !== show(nums(want))) throw new Error(label + "：应 " + show(nums(want)) + "，实际 " + show(nums(got)));
};
const ok = (cond: unknown, label: string): void => {
  if (!cond) throw new Error(label);
};
const CASES: Record<string, () => unknown | Promise<unknown>> = {};
const case_ = (name: string, fn: () => unknown | Promise<unknown>): void => {
  CASES[name] = fn;
};

// ---- validateWriteArgs / buildWriteArgv（S08）----
const STOP_BASE: Record<string, unknown> = { task: "T086", text: T86.demoBody };
const BUDGET_BASE: Record<string, unknown> = { task: "T086", attempts: 5, reason: T86.demoReason };
const messageOf = (action: string, args: unknown): true | string => {
  const verdict = routes.validateWriteArgs(action, args);
  return verdict.ok ? true : verdict.message;
};
const SMILE = "\u{1F600}";
const TEXT_BAD: [string, unknown, string][] = [
  ["空", "", "text 不合法"],
  ["只有空白", " \n\t ", "text 不合法"],
  ["2001 码点", "x".repeat(2001), "text 不合法"],
  ["2000 个 BMP 加 1 个非 BMP", "x".repeat(2000) + SMILE, "text 不合法"],
  ["含 C0（U+0001）", "a\u0001b", "text 不合法"],
  ["含 DEL", "a\u007fb", "text 不合法"],
  ["含孤立代理项", "a\ud800b", "text 不合法"],
  ["是数字", 5, "text 不合法"],
  ["是 null", null, "text 不合法"],
];
const REASON_BAD: [string, unknown, string][] = [
  ["空", "", "reason 不合法"],
  ["2001 码点", "x".repeat(2001), "reason 不合法"],
  ["含 C0（U+0001）", "a\u0001b", "reason 不合法"],
  ["含 DEL", "a\u007fb", "reason 不合法"],
  ["是数字", 5, "reason 不合法"],
];
const ATTEMPTS_BAD: [string, unknown][] = [["0", 0], ["21", 21], ["1.5", 1.5], ["字符串 5", "5"], ["true", true], ["-1", -1], ["null", null], ["NaN", NaN]];
const TASK_BAD: [string, unknown][] = [["短写 T86", "T86"], ["小写 t086", "t086"], ["七位", "T0866666"], ["带连字符", "T-86"], ["过得了 base 的 TASK_ID_RE", "demo-task"], ["是数字", 86]];
for (const [label, value, message] of TEXT_BAD) {
  case_("validate: stop 的 text " + label, () => eq(messageOf("hub.stop", { ...STOP_BASE, text: value }), message, "提示"));
}
for (const [label, value, message] of REASON_BAD) {
  case_("validate: budget 的 reason " + label, () => eq(messageOf("hub.budget", { ...BUDGET_BASE, reason: value }), message, "提示"));
}
for (const [label, value] of ATTEMPTS_BAD) {
  case_("validate: budget 的 attempts " + label, () => eq(messageOf("hub.budget", { ...BUDGET_BASE, attempts: value }), "attempts 不合法", "提示"));
}
for (const [label, value] of TASK_BAD) {
  case_("validate: task " + label, () => {
    eq(messageOf("hub.stop", { ...STOP_BASE, task: value }), "task 不合法", "stop 的提示");
    eq(messageOf("hub.budget", { ...BUDGET_BASE, task: value }), "task 不合法", "budget 的提示");
  });
}
const missing = (base: Record<string, unknown>, key: string): Record<string, unknown> => {
  const args: Record<string, unknown> = { ...base };
  delete args[key];
  return args;
};
for (const key of ["task", "text"]) {
  case_("validate: stop 缺 " + key, () => eq(messageOf("hub.stop", missing(STOP_BASE, key)), "参数缺少必填键", "提示"));
}
for (const key of ["task", "attempts", "reason"]) {
  case_("validate: budget 缺 " + key, () => eq(messageOf("hub.budget", missing(BUDGET_BASE, key)), "参数缺少必填键", "提示"));
}
for (const [label, patch] of [["attempts", { attempts: 5 }], ["reason", { reason: "x" }]] as [string, Record<string, unknown>][]) {
  case_("validate: stop 带未知键 " + label, () => eq(messageOf("hub.stop", { ...STOP_BASE, ...patch }), "参数含有未知键", "提示"));
}
for (const [label, patch] of [["text", { text: "x" }], ["decision", { decision: true }]] as [string, Record<string, unknown>][]) {
  case_("validate: budget 带未知键 " + label, () => eq(messageOf("hub.budget", { ...BUDGET_BASE, ...patch }), "参数含有未知键", "提示"));
}
const GOOD: [string, string, Record<string, unknown>][] = [
  ["stop 基线", "hub.stop", {}],
  ["stop text 恰好 2000 码点", "hub.stop", { text: "x".repeat(2000) }],
  ["stop text 非 ASCII、非 BMP 与 CRLF", "hub.stop", { text: T86.unicodeText }],
  ["stop task 六位", "hub.stop", { task: "T123456" }],
  ["budget 基线", "hub.budget", {}],
  ["budget attempts 1", "hub.budget", { attempts: 1 }],
  ["budget attempts 20", "hub.budget", { attempts: 20 }],
  ["budget reason 首尾空白与非 ASCII", "hub.budget", { reason: "  追加理由  " }],
];
for (const [label, action, patch] of GOOD) {
  case_("validate: " + label, () => eq(messageOf(action, { ...(action === "hub.stop" ? STOP_BASE : BUDGET_BASE), ...patch }), true, "应合法"));
}
case_("validate: 正文不是对象", () => {
  eq(messageOf("hub.stop", "x"), "请求体必须是 JSON 对象", "stop 的提示");
  eq(messageOf("hub.budget", [1]), "请求体必须是 JSON 对象", "budget 的提示");
});
case_("validate: 提示不回显请求里的值", () => {
  const message = String(messageOf("hub.stop", { ...STOP_BASE, task: "NEVER-ECHO-7f3a" })) + String(messageOf("hub.budget", { ...BUDGET_BASE, reason: "NEVER-ECHO-9c1b" }));
  ok(!message.includes("NEVER-ECHO"), "提示不该回显请求里的值：" + message);
});

const STOP_HEAD = ["config", "hub", "stop", "--task=T086"];
const BUDGET_HEAD = ["config", "hub", "budget", "--task=T086"];
const B64 = "--body-b64=" + T86.bodyB64;
const RB64 = "--reason-b64=" + T86.reasonB64;
case_("argv: stop 缺省", () => eq([...routes.buildWriteArgv("hub.stop", STOP_BASE)], [...STOP_HEAD, B64], "基础 argv"));
case_("argv: stop 非 ASCII 与非 BMP 的正文编成标准 base64", () => eq([...routes.buildWriteArgv("hub.stop", { ...STOP_BASE, text: T86.unicodeText })], [...STOP_HEAD, "--body-b64=" + T86.unicodeB64], "基础 argv"));
case_("argv: stop 带补齐的 base64", () => eq([...routes.buildWriteArgv("hub.stop", { ...STOP_BASE, text: "foob" })], [...STOP_HEAD, "--body-b64=Zm9vYg=="], "基础 argv"));
case_("argv: budget 缺省", () => eq([...routes.buildWriteArgv("hub.budget", BUDGET_BASE)], [...BUDGET_HEAD, "--attempts=5", RB64], "基础 argv"));
case_("argv: budget attempts 20", () => eq([...routes.buildWriteArgv("hub.budget", { ...BUDGET_BASE, attempts: 20 })], [...BUDGET_HEAD, "--attempts=20", RB64], "基础 argv"));
case_("argv: budget 理由编成标准 base64", () => eq([...routes.buildWriteArgv("hub.budget", { ...BUDGET_BASE, reason: T86.unicodeText })], [...BUDGET_HEAD, "--attempts=5", "--reason-b64=" + T86.unicodeB64], "基础 argv"));

// ---- 预览 → 确认 → 执行（S09）----
interface Begin {
  event: string;
  argv: string[];
  expect_state: string | null;
}
interface Reply {
  status: number;
  text: string;
  body: Record<string, unknown>;
  data: Record<string, unknown> | null;
}
interface Started {
  confirmations: ConfirmationTable;
  post(target: string, body: unknown): Promise<Response>;
  get(target: string): Promise<string>;
  tick(ms: number): void;
  dispose(): Promise<void>;
}

const begins = (): Begin[] => {
  let text = "";
  try {
    text = readFileSync(T86.log, "utf8");
  } catch {
    return [];
  }
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Begin).filter((line) => line.event === "begin");
};
const runs = (): Begin[] => begins().filter((line) => line.expect_state !== null);

async function start(): Promise<Started> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-t086-gate-"));
  const runner = new KernelRunner({ repo: process.cwd(), python: process.execPath, kernel: T86.kernel });
  let clock = 1_000_000;
  const confirmations = new ConfirmationTable({ now: () => clock });
  const app = createApp({
    port: 1,
    assets: dir,
    controlToken: "t".repeat(43),
    extraRoutes: routes.writeRoutes({ runner, confirmations, operations: new OperationTable() }),
  });
  const nonce = app.issueBootstrap();
  const booted = await app.fetch(new Request("http://127.0.0.1:1/bootstrap/" + nonce, { headers: { host: "127.0.0.1:1" } }));
  const cookie = booted.headers.get("set-cookie")?.split(";")[0] ?? "";
  return {
    confirmations,
    post: (target, body) =>
      app.fetch(
        new Request("http://127.0.0.1:1" + target, {
          method: "POST",
          headers: { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    get: async (target) => (await app.fetch(new Request("http://127.0.0.1:1" + target, { headers: { host: "127.0.0.1:1", cookie } }))).text(),
    tick: (ms) => {
      clock += ms;
    },
    dispose: async () => {
      await runner.shutdown();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function call(send: () => Promise<Response>): Promise<Reply> {
  const res = await send();
  const text = await res.text();
  const body = JSON.parse(text) as Record<string, unknown>;
  const data = typeof body["data"] === "object" && body["data"] !== null ? (body["data"] as Record<string, unknown>) : null;
  return { status: res.status, text, body, data };
}
const previewCall = (started: Started, action: string, args: Record<string, unknown>): Promise<Reply> =>
  call(() => started.post("/api/v1/preview", { action, args }));
type Kind = "stop" | "budget" | "reply";
const pathOf = (kind: Kind, task = "T086"): string =>
  kind === "stop" ? "/api/v1/hub/tasks/" + task + "/stop" : kind === "budget" ? "/api/v1/hub/tasks/" + task + "/budget" : "/api/v1/hub/inbox/" + T86.msgId + "/reply";
const executeCall = (started: Started, kind: Kind, body: Record<string, unknown>, task?: string): Promise<Reply> =>
  call(() => started.post(pathOf(kind, task), body));
const argsOf = (kind: Kind): Record<string, unknown> => (kind === "stop" ? STOP_BASE : kind === "budget" ? BUDGET_BASE : { task: "T086", reply_to: T86.msgId, text: "x" });
const execBodyOf = (kind: Kind, confirmation: string, patch: Record<string, unknown> = {}): Record<string, unknown> => {
  // hub.reply 的必填键是 task、reply_to、text（WRITE_ACTIONS 既有登记，合同 Non-goals 不改它）：路径参数只给 reply_to，task 得由正文给，与 argsOf("reply") 凑出同一条基础 argv
  const base: Record<string, unknown> = kind === "budget" ? { attempts: 5, reason: T86.demoReason } : kind === "stop" ? { text: T86.demoBody } : { task: "T086", reply_to: T86.msgId, text: "x" };
  return { ...base, ...patch, confirmation };
};
const confirmationOf = (reply: Reply): string => {
  const id = reply.data?.["confirmation"];
  ok(typeof id === "string", "预览应 200 并给确认号：" + reply.text.slice(0, 200));
  return id as string;
};
const tokenOf = (started: Started, confirmation: string): string => started.confirmations.get(confirmation)?.state ?? "";
const messagesOf = (reply: Reply): string => show(reply.body["messages"]);
const segmentsOf = (token: string): string[] => token.split(/[;=]/).filter((part) => /^[0-9a-f]{64}$/u.test(part));
const NO_TOKEN = (text: string, token: string, label: string): void => {
  ok(!text.includes(token), label + "不该出现整条令牌");
  for (const segment of segmentsOf(token)) ok(!text.includes(segment), label + "不该出现令牌段");
};
const innerOf = (reply: Reply): Record<string, unknown> => {
  const preview = reply.data?.["preview"];
  ok(typeof preview === "object" && preview !== null, "data.preview 应是对象");
  const outer = preview as Record<string, unknown>;
  ok(!("state" in outer), "data.preview 里不该有 state 键");
  const inner = (outer["from"] === undefined && outer["task_id"] === undefined ? outer["preview"] : outer) as Record<string, unknown>;
  ok(typeof inner === "object" && inner !== null, "data.preview 里应有内核的 preview 对象");
  return inner;
};
const opOf = async (started: Started, confirmation: string): Promise<Record<string, unknown>> =>
  JSON.parse(await started.get("/api/v1/operations/" + confirmation)) as Record<string, unknown>;
const CONFIRM_409 = @CONFIRM_409@;
const ARGV_409 = @ARGV_409@;
const PREVIEW_500 = @PREVIEW_500@;
const BUSY_LINE = @BUSY_LINE@;

case_("route: stop 合法预览", async () => {
  const started = await start();
  try {
    const before = begins().length;
    const out = await previewCall(started, "hub.stop", STOP_BASE);
    eq(out.status, 200, "预览状态：" + out.text.slice(0, 200));
    const confirmation = confirmationOf(out);
    ok(/^[A-Za-z0-9_-]{43}$/u.test(confirmation), "确认号应是 43 位 base64url");
    const inner = innerOf(out);
    const token = tokenOf(started, confirmation);
    ok(/^v1;task=[0-9a-f]{64}$/u.test(token), "确认号记录里的令牌应是 v1;task=…，实际 " + token);
    NO_TOKEN(out.text, token, "预览正文");
    ok(!out.text.includes("v1;"), "预览正文不该出现令牌");
    eq(inner["from"], "站主", "preview.from");
    eq(inner["to"], "womovie-c8", "preview.to");
    eq(inner["type"], "停止", "preview.type（停止应原样放行）");
    eq(inner["task_id"], "T086", "preview.task_id");
    eq(inner["chars"], [...T86.demoBody].length, "preview.chars");
    eq(inner["sha256_12"], "0123456789ab", "preview.sha256_12");
    eq(inner["api_key"], "<redacted>", "敏感键 api_key 应遮成 <redacted>");
    eq(begins().slice(before).map((line) => line.argv), [[...STOP_HEAD, B64, "--dry-run", "--json"]], "预览 argv");
  } finally {
    await started.dispose();
  }
});
case_("route: budget 合法预览", async () => {
  const started = await start();
  try {
    const before = begins().length;
    const out = await previewCall(started, "hub.budget", BUDGET_BASE);
    eq(out.status, 200, "预览状态：" + out.text.slice(0, 200));
    const confirmation = confirmationOf(out);
    const inner = innerOf(out);
    const token = tokenOf(started, confirmation);
    ok(/^v1;task=[0-9a-f]{64};contract=[0-9a-f]{64}$/u.test(token), "确认号记录里的令牌应是 v1;task=…;contract=…，实际 " + token);
    NO_TOKEN(out.text, token, "预览正文");
    eq(inner["task_id"], "T086", "preview.task_id");
    eq(inner["version"], [3, 4], "preview.version");
    eq(inner["attempts_used"], 2, "preview.attempts_used");
    eq(inner["max_attempts_total"], [6, 9], "preview.max_attempts_total");
    eq(inner["max_wall_seconds_total"], [21600, 32400], "preview.max_wall_seconds_total");
    eq(begins().slice(before).map((line) => line.argv), [[...BUDGET_HEAD, "--attempts=5", RB64, "--dry-run", "--json"]], "预览 argv");
  } finally {
    await started.dispose();
  }
});

const ROUTE_400: [Kind, string, Record<string, unknown>, string][] = [
  ["stop", "未知键", { ...STOP_BASE, attempts: 5 }, "参数含有未知键"],
  ["stop", "缺 text", missing(STOP_BASE, "text"), "参数缺少必填键"],
  ["stop", "task 不合法", { ...STOP_BASE, task: "T86" }, "task 不合法"],
  ["budget", "attempts 0", { ...BUDGET_BASE, attempts: 0 }, "attempts 不合法"],
  ["budget", "reason 空", { ...BUDGET_BASE, reason: "" }, "reason 不合法"],
  ["budget", "未知键", { ...BUDGET_BASE, text: "x" }, "参数含有未知键"],
];
for (const [kind, label, args, message] of ROUTE_400) {
  case_("route: 400 " + kind + " " + label, async () => {
    const started = await start();
    try {
      const before = begins().length;
      const out = await previewCall(started, "hub." + kind, args);
      eq(out.status, 400, "状态：");
      eq(messagesOf(out), show(["ERROR: " + message]), "提示");
      eq(begins().length, before, "不合格的请求不该起子进程");
    } finally {
      await started.dispose();
    }
  });
}

const markerPatch = (kind: Kind, marker: string): Record<string, unknown> => (kind === "budget" ? { reason: marker } : { text: marker });
for (const kind of ["stop", "budget"] as Kind[]) {
  const head = kind === "stop" ? STOP_HEAD : BUDGET_HEAD;
  const mid = kind === "stop" ? [B64] : ["--attempts=5", RB64];
  case_("route: " + kind + " 执行的 argv 与信封", async () => {
    const started = await start();
    try {
      const before = runs().length;
      const confirmation = confirmationOf(await previewCall(started, "hub." + kind, argsOf(kind)));
      const token = tokenOf(started, confirmation);
      const out = await executeCall(started, kind, execBodyOf(kind, confirmation));
      eq(out.status, 200, "执行状态：" + out.text.slice(0, 200));
      eq(out.body["ok"], true, "ok");
      eq(out.body["exit_code"], 0, "exit_code");
      eq(out.body["data"], null, "写命令的 data 恒为 null");
      ok(Array.isArray(out.body["output"]) && (out.body["output"] as string[]).some((line) => line.includes("\"delivered\"")), "output 应有内核 --json 的行");
      NO_TOKEN(out.text, token, "执行正文");
      const opText = await started.get("/api/v1/operations/" + confirmation);
      const op = JSON.parse(opText) as Record<string, unknown>;
      eq(op["action"], "hub." + kind, "操作记录的 action");
      eq(op["state"], "succeeded", "操作记录的 state");
      NO_TOKEN(opText, token, "操作记录正文");
      eq(runs().slice(before).map((line) => [line.argv, line.expect_state]), [[[...head, ...mid, "--json", "--expect-state=" + token], token]],
         "执行 argv（--json 在 --expect-state= 之前、没有 --yes）");
    } finally {
      await started.dispose();
    }
  });
  case_("route: " + kind + " 退出 4 → 409、操作记 stale", async () => {
    const started = await start();
    try {
      const patch = markerPatch(kind, "STALE demo");
      const confirmation = confirmationOf(await previewCall(started, "hub." + kind, { ...argsOf(kind), ...patch }));
      const out = await executeCall(started, kind, execBodyOf(kind, confirmation, patch));
      eq(out.status, 409, "状态");
      eq(out.body["exit_code"], 4, "exit_code");
      eq(out.body["data"], null, "data");
      eq((await opOf(started, confirmation))["state"], "stale", "操作记录的 state");
    } finally {
      await started.dispose();
    }
  });
  case_("route: " + kind + " 退出 3 → 409、exit_code 3、操作记 failed/exit", async () => {
    const started = await start();
    try {
      const patch = markerPatch(kind, "BUSY demo");
      const confirmation = confirmationOf(await previewCall(started, "hub." + kind, { ...argsOf(kind), ...patch }));
      const out = await executeCall(started, kind, execBodyOf(kind, confirmation, patch));
      eq(out.status, 409, "状态：" + out.text.slice(0, 200));
      eq(out.body["ok"], false, "ok");
      eq(out.body["exit_code"], 3, "exit_code");
      eq(messagesOf(out), show([BUSY_LINE]), "messages 应是内核那一行原文");
      const op = await opOf(started, confirmation);
      eq(op["state"], "failed", "操作记录的 state");
      eq(op["reason"], "exit", "操作记录的 reason");
    } finally {
      await started.dispose();
    }
  });
  case_("route: " + kind + " 预览时内核退出 3 → 200、ok 为假、不发号", async () => {
    const started = await start();
    try {
      const out = await previewCall(started, "hub." + kind, { ...argsOf(kind), task: "T089" });
      eq(out.status, 200, "状态：");
      eq(out.body["ok"], false, "ok");
      eq(out.body["exit_code"], 3, "exit_code");
      eq(out.data, null, "不该发确认号");
    } finally {
      await started.dispose();
    }
  });
}

case_("route: 路径参数压过正文里的 task（stop）", async () => {
  const started = await start();
  try {
    const confirmation = confirmationOf(await previewCall(started, "hub.stop", STOP_BASE));
    const before = runs().length;
    const out = await executeCall(started, "stop", execBodyOf("stop", confirmation, { task: "T087" }));
    eq(out.status, 200, "路径里的主任务号压过正文，应 200：" + out.text.slice(0, 200));
    eq(runs().slice(before).map((line) => line.argv[3]), ["--task=T086"], "执行 argv 的 --task= 应是路径那个");
  } finally {
    await started.dispose();
  }
});
case_("route: 换了参数 → 409 参数不符（budget）", async () => {
  const started = await start();
  try {
    const confirmation = confirmationOf(await previewCall(started, "hub.budget", BUDGET_BASE));
    const before = runs().length;
    const out = await executeCall(started, "budget", execBodyOf("budget", confirmation, { attempts: 6 }));
    eq(out.status, 409, "状态");
    eq(messagesOf(out), show([ARGV_409]), "提示");
    eq(runs().length, before, "参数不符不该起子进程");
  } finally {
    await started.dispose();
  }
});
case_("route: 缺确认号 → 409（stop）", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const out = await executeCall(started, "stop", { text: T86.demoBody });
    eq(out.status, 409, "状态");
    eq(messagesOf(out), show([CONFIRM_409]), "提示");
    eq(runs().slice(before), [], "缺号不该起子进程");
  } finally {
    await started.dispose();
  }
});
case_("route: 用第二次 → 409（budget）", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const confirmation = confirmationOf(await previewCall(started, "hub.budget", BUDGET_BASE));
    eq((await executeCall(started, "budget", execBodyOf("budget", confirmation))).status, 200, "第一次应 200");
    const out = await executeCall(started, "budget", execBodyOf("budget", confirmation));
    eq(out.status, 409, "第二次的状态");
    eq(messagesOf(out), show([CONFIRM_409]), "提示");
    eq(runs().length, before + 1, "第二次不该再起子进程");
  } finally {
    await started.dispose();
  }
});
case_("route: 过期 → 409（stop）", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const confirmation = confirmationOf(await previewCall(started, "hub.stop", STOP_BASE));
    started.tick(61_000);
    const out = await executeCall(started, "stop", execBodyOf("stop", confirmation));
    eq(out.status, 409, "状态");
    eq(messagesOf(out), show([CONFIRM_409]), "提示");
    eq(runs().slice(before), [], "过期不该起子进程");
  } finally {
    await started.dispose();
  }
});
case_("route: hub.reply 的退出 3 仍回 200、ok 为假", async () => {
  const started = await start();
  try {
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", argsOf("reply")));
    ok(/^v1;letter=[0-9a-f]{64};replies=[0-9a-f]{64};task=[0-9a-f]{64}$/u.test(tokenOf(started, confirmation)), "hub.reply 的令牌照旧是 letter/replies/task 三段");
    const out = await executeCall(started, "reply", execBodyOf("reply", confirmation));
    eq(out.status, 200, "状态：退出 3 转 409 只对 hub.stop 与 hub.budget");
    eq(out.body["ok"], false, "ok");
    eq(out.body["exit_code"], 3, "exit_code");
    eq(messagesOf(out), show([BUSY_LINE]), "提示");
  } finally {
    await started.dispose();
  }
});

const BAD_TOKENS: [string, Kind, string][] = [
  ["stop 坏令牌（config 形状）", "stop", "T084"],
  ["budget 坏令牌（config 形状）", "budget", "T084"],
  ["stop 坏令牌（reply 形状）", "stop", "T085"],
  ["budget 坏令牌（reply 形状）", "budget", "T085"],
  ["budget 坏令牌（缺 contract 段）", "budget", "T087"],
  ["stop 坏令牌（budget 形状）", "stop", "T088"],
];
for (const [label, kind, task] of BAD_TOKENS) {
  case_("route: " + label + " → 500、不发号", async () => {
    const started = await start();
    try {
      const out = await previewCall(started, "hub." + kind, { ...argsOf(kind), task });
      eq(out.status, 500, "状态");
      eq(messagesOf(out), show([PREVIEW_500]), "提示");
      eq(out.data, null, "不该发确认号");
    } finally {
      await started.dispose();
    }
  });
}
case_("route: 预览的 action 与请求不同 → 500（budget）", async () => {
  const started = await start();
  try {
    const out = await previewCall(started, "hub.budget", { ...BUDGET_BASE, task: "T090" });
    eq(out.status, 500, "状态");
    eq(messagesOf(out), show([PREVIEW_500]), "提示");
    eq(out.data, null, "不该发确认号");
  } finally {
    await started.dispose();
  }
});

// ---- 白名单的放行 / 遮蔽（S10）----
const PV_BASE: Record<string, unknown> = {
  task_id: "T086", type: "停止", version: [3n, 4n], attempts_used: 2n, max_attempts_total: [6n, 9n],
  max_wall_seconds_total: [21600n, 32400n], chars: 14n, sha256_12: "0123456789ab",
};
const redactedPreview = (patch: Record<string, unknown>): Map<string, unknown> => {
  const out = redactJson(new Map([["preview", new Map(Object.entries({ ...PV_BASE, ...patch }))]]), redaction.PREVIEW_ALLOW);
  return (out as Map<string, unknown>).get("preview") as Map<string, unknown>;
};
const ALLOW_ROWS: [string, Record<string, unknown>, string, unknown][] = [
  ["type 停止 原样放行", {}, "type", "停止"],
  ["type 回复 仍放行", { type: "回复" }, "type", "回复"],
  ["type 不是枚举里的 遮", { type: "提问" }, "type", "<redacted>"],
  ["version 合格 原样放行", {}, "version", [3n, 4n]],
  ["version 现在那项是 null 放行", { version: [null, 4n] }, "version", [null, 4n]],
  ["version 负数 只遮那一个元素", { version: [-1n, 4n] }, "version", ["<redacted>", 4n]],
  ["version 小数 只遮那一个元素", { version: [1.5, 4n] }, "version", ["<redacted>", 4n]],
  ["version 字符串 只遮那一个元素", { version: ["3", 4n] }, "version", ["<redacted>", 4n]],
  ["attempts_used 合格 原样放行", {}, "attempts_used", 2n],
  ["attempts_used 是 null 放行", { attempts_used: null }, "attempts_used", null],
  ["attempts_used 字符串 遮", { attempts_used: "2" }, "attempts_used", "<redacted>"],
  ["attempts_used 负数 遮", { attempts_used: -1n }, "attempts_used", "<redacted>"],
  ["max_attempts_total 合格 原样放行", {}, "max_attempts_total", [6n, 9n]],
  ["max_attempts_total 第二项是字符串 只遮那一个元素", { max_attempts_total: [6n, "9"] }, "max_attempts_total", [6n, "<redacted>"]],
  ["max_attempts_total 负数 只遮那一个元素", { max_attempts_total: [-1, 3n] }, "max_attempts_total", ["<redacted>", 3n]],
  ["max_wall_seconds_total 合格 原样放行", {}, "max_wall_seconds_total", [21600n, 32400n]],
  ["max_wall_seconds_total 负数 只遮那一个元素", { max_wall_seconds_total: [-1n, 3n] }, "max_wall_seconds_total", ["<redacted>", 3n]],
  ["max_wall_seconds_total 小数 只遮那一个元素", { max_wall_seconds_total: [1.5, 3n] }, "max_wall_seconds_total", ["<redacted>", 3n]],
  ["chars 不登记、整数照默认口径放行", {}, "chars", 14n],
  ["sha256_12 复用既有那条", {}, "sha256_12", "0123456789ab"],
  ["task_id 复用既有那条", {}, "task_id", "T086"],
];
for (const [label, patch, key, want] of ALLOW_ROWS) {
  case_("allow: " + label, () => eq(redactedPreview(patch).get(key), want, key + " 过白名单之后"));
}

describe("T086 gate probe", () => {
  for (const [name, fn] of Object.entries(CASES)) {
    it(name, async () => {
      try {
        await fn();
        appendFileSync(T86.log, JSON.stringify({ name, status: "PASS", detail: "" }) + "\n");
      } catch (error) {
        appendFileSync(T86.log, JSON.stringify({ name, status: "FAIL", detail: error instanceof Error ? error.message : String(error) }) + "\n");
        throw error;
      }
    });
  }
});
'''


class _ProbeRun:
    """一次探针运行：reason 不是 None 表示没跑（缺 node 或 vitest）；跑过时 lines 是逐项结果、done 是 vitest 的退出信息。"""

    def __init__(self):
        self.reason = None
        self.done = None
        self.lines = {}


def _js(value):
    return json.dumps(value, ensure_ascii=False)


def _probe_path():
    return REPO_ROOT / UI_TEST_REL / PROBE_NAME


@pytest.fixture(scope="session", autouse=True)
def _probe_swept():
    """finally 之外的第二道：会话结束时再清一次探针，中途哪一步抛出都不把它留在 ts/packages/ui/test/ 下（被杀的情况由 pipeline 开头那一次清）。"""
    yield
    _probe_path().unlink(missing_ok=True)


@pytest.fixture(scope="session")
def pipeline(tmp_path_factory):
    """S08–S10 共用的那一次探针运行。装依赖是合同 S01 的事（ts 下 bun install --frozen-lockfile）：这里不装任何东西，只检查 node 与
    ts/node_modules/vitest/vitest.mjs 在不在。替身放系统临时目录；探针必须落在 ts/packages/ui/test/ 下才合 vitest 的 include
    （packages/*/test/**/*.test.ts），跑完在 finally 里删掉，会话结束再清一次。"""
    pipe = _ProbeRun()
    node = shutil.which("node")
    vitest = REPO_ROOT / VITEST_REL
    if node is None or not vitest.is_file():
        pipe.reason = "找不到 node 或 ts/node_modules/vitest/vitest.mjs：先在 ts 下跑 bun install --frozen-lockfile（合同 S01）"
        return pipe
    work = tmp_path_factory.mktemp("t086-gate")
    log = work / "gate.log"
    kernel = work / "t086-gate-fake-kernel.mjs"
    fill = {"@MSG_ID@": _js(MSG_ID), "@KERNEL@": _js(str(kernel)), "@LOG@": _js(str(log)), "@CONFIRM_409@": _js(CONFIRM_409),
            "@ARGV_409@": _js(ARGV_409), "@PREVIEW_500@": _js(PREVIEW_500), "@BUSY_LINE@": _js(BUSY_LINE),
            "@DEMO_BODY@": _js(DEMO_BODY), "@BODY_B64@": _js(BODY_B64), "@DEMO_REASON@": _js(DEMO_REASON),
            "@REASON_B64@": _js(REASON_B64), "@UNICODE_TEXT@": _js(UNICODE_TEXT), "@UNICODE_B64@": _js(UNICODE_B64)}
    source = FAKE_KERNEL_JS
    probe_source = PROBE_TS
    for mark, value in fill.items():
        source = source.replace(mark, value)
        probe_source = probe_source.replace(mark, value)
    assert not re.search(r"@[A-Z_]+@", probe_source + source), "探针或替身里还有没替换的占位"
    kernel.write_text(source, encoding="utf-8", newline="\n")
    probe = _probe_path()
    # 上一次被杀（检查超时、Ctrl+C）时 finally 跑不到，探针会留在 ts/packages/ui/test/ 下；这个名字只可能是本文件写的，先清掉再写，
    # 不然下一次 G01 一进门就红
    probe.unlink(missing_ok=True)
    probe.write_text(probe_source, encoding="utf-8", newline="\n")
    try:
        pipe.done = subprocess.run([node, str(vitest), "run", "packages/ui/test/" + PROBE_NAME, "--maxWorkers=1", "--minWorkers=1"],
                                   cwd=str(REPO_ROOT / "ts"), capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
    finally:
        probe.unlink(missing_ok=True)
    for line in log.read_text(encoding="utf-8").split("\n") if log.is_file() else ():
        if line.strip() == "":
            continue
        row = json.loads(line)
        if "name" in row:
            pipe.lines[row["name"]] = (row["status"], row["detail"])
    return pipe


def _probe_problems(pipe, prefix, least):
    """探针里 prefix 那一组的结果：条数不足（探针中途崩了）、每一条 FAIL 的详情、退出码非 0 却没有 FAIL 行时的输出尾巴。"""
    if pipe.reason is not None:
        return [pipe.reason]
    problems = []
    names = sorted(name for name in pipe.lines if name.startswith(prefix))
    if len(names) < least:
        problems.append(f"探针里「{prefix}」一组只留下 {len(names)} 条结果（应不少于 {least} 条）：探针可能中途崩了")
    for name in names:
        status, detail = pipe.lines[name]
        if status != "PASS":
            problems.append(f"{name}：{detail}")
    if pipe.done.returncode != 0 and not any(status != "PASS" for status, _ in pipe.lines.values()):
        problems.append("探针进程退出码 " + str(pipe.done.returncode) + "，输出尾巴：\n" + (pipe.done.stdout + "\n" + pipe.done.stderr)[-3000:])
    return problems


def test_s08_validate_and_argv_behavior(pipeline):
    """S08 / D01、D02（探针）：validateWriteArgs 的每一类不合格回固定提示（hub.stop 的 text 九种、hub.budget 的 reason 五种与 attempts 八种、task 六种、
    缺必填键五种、未知键四种、正文不是对象），提示不回显请求里的值；合法的取值都放行（含恰好 2000 码点、非 ASCII 与非 BMP、attempts 1 与 20）；
    buildWriteArgv 两条分支逐项与次序，base64 是标准 base64（期望值在 Python 里另算，含非 ASCII 与非 BMP、带 = 补齐）。"""
    problems = _probe_problems(pipeline, "validate:", 40) + _probe_problems(pipeline, "argv:", 6)
    fail_if(problems, "校验与 argv（S08）")


def test_s09_routes_behavior(pipeline, request):
    """S09 / D04–D07（探针，自带替身内核）：预览 200、43 位确认号、data.preview 没有 state 键、令牌各认各的（stop 是 v1;task=…、budget 是 v1;task=…;contract=…）、
    令牌与令牌段不出现在正文里、预览 argv 是基础 argv 加 --dry-run --json；每一类 400 都不起子进程；执行 argv = 基础 argv + --json + --expect-state=<令牌>
    （没有 --yes），data 恒为 null、output 有内核 --json 的行、操作记 succeeded；路径参数压过正文、换了参数 409 参数不符；缺号 / 用第二次 / 过期三种 409；
    退出 4 → 409 且操作记 stale；退出 3 → 409、exit_code 3、messages 是内核原文、操作记 failed / exit；hub.reply 的退出 3 仍回 200；预览退出 3 → 200、
    ok 为假、不发号；坏令牌（config 形状、reply 形状、缺 contract 段、stop 拿到 budget 形状）与 action 不同 → 500 不发号。"""
    problems = _probe_problems(pipeline, "route:", 28)
    fail_if(problems, "预览与执行（S09）")


def _probe_rows(marker):
    """探针里 `<marker> … ];` 那张行表的行数（每行以「  [」起头）：从探针本身数出来，不手数。"""
    block = _block(PROBE_TS, marker, "\n];")
    return block.count("\n  [") if block else 0


def test_s10_allow_behavior(pipeline):
    """S10 / D08（探针）：一份 budget 的预览过 PREVIEW_ALLOW 之后 type「停止」与「回复」、version / attempts_used / 两个上限（含「现在」为 null）、chars、
    sha256_12、task_id 原样放行；越界的值遮成 <redacted>：type 不在枚举里、attempts_used 字符串 / 负数是整个值遮。
    带 * 的三条（version、max_attempts_total、max_wall_seconds_total）是逐元素——* 是逐元素，坏的是那一个：不合格的那一个元素换成 <redacted>，好的
    那一个原样留着（version=[-1,4] → [<redacted>, 4]、max_attempts_total=[6,"9"] → [6, <redacted>]），不是整个数组一起遮（合同第四节、兼容性第 9 条；
    base 的 redactJsonAllowing 对路径末段是 * 的规则逐元素校验，仓库自己的 redaction.test.ts 钉着同一语义，S04 钉的白名单形状也是这条）。"""
    problems = _probe_problems(pipeline, "allow:", _probe_rows("const ALLOW_ROWS"))
    fail_if(problems, "白名单（S10）")
