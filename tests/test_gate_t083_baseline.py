"""T083 战前门禁（片一，服务侧）：config hub reply 从待做路由挪进开放的写命令集合——登记与校验、argv、令牌与路由、
预览白名单、被钉住的用例、README（合同 t083-desktop-owner-reply.v3，基线 841ef94abd）。

断言范围（DoD 对照）：

- S01 / D01、D02：``WRITE_ACTIONS`` 登记 ``hub.reply``（必填 task/reply_to/text、可选 decision/rework，逐字；旧 14 个 action 的名字都还在、
  carry 与 facts_checked 不在表里）；``validValue`` 里 task 用 ``^T[0-9]{3,6}$``、reply_to 用 redaction.ts 那份信件编号正则、decision 只认布尔、
  rework 认七个阶段后缀（不给 3j-jev、6j-jev），两条新正则的注释写了出处。
- S02 / D03、D04：``OPEN_WRITE_COMMAND_PATHS`` 含 ``config hub reply`` 且旧 14 条都在；``PENDING_WRITE_COMMAND_PATHS`` 导出保留、不再含它
  （是不是空数组不钉：后续片往里记新命令是设计内行为，照 t031 的口径）；``NOT_OPEN_WRITE_COMMANDS`` 七条命令路径都在；
  ``WRITE_ARGV`` 的示例行逐字；``buildWriteArgv`` 的 hub.reply 分支里六个记号的次序，且没有 ``--decision=``、``--json``、``--yes``；
  文件里「十四条写路由」「十四个写 action」「十五条示例」「恰好 14 条」的旧说法不在了，文件头的命令名单补了 hub reply。
- S03 / D05、D06、D07：hub.reply 的令牌正则与 scripts/kit_roles.py 的 ``HUB_REPLY_STATE_RE`` 同一份、旧的 ``STATE_RE`` 一字不改、
  ``checkPreview`` 引用它；``executeWrite`` 里 ``--json`` 排在 ``--expect-state=`` 之前；写路由 ``api.hub.inbox.reply``（POST、路径正则、
  路径参数键 reply_to、不标 public）在位，旧路由名都还在。
- S04 / D08：``PREVIEW_ALLOW`` 里 8 条 ``preview.*`` 逐条（路径、校验器）排在 running_turns 那条之后；白名单里仍没有 state 与 unreadable；
  ``allowSha256_12`` 导出、正则逐字。
- S05 / D11：README 的写路由表多一行、「写操作」一节另起一条讲 hub.reply，被钉住的两句与既有段落还在。
- S06 / D10：write-argv.test.ts 的四处改法（W1 豁免、W2 的 15、W3 的示例、W4 的名单）与「两张表合起来比」的写法；替身的两处（SUBACTIONS 的对象字面量一字不动，
  ``const SUBACTIONS = {…};`` 之后另起一行 ``SUBACTIONS.hub.reply = "hub.reply";``；stateFor）；两份新用例文件在位；
  这些文件里没有 skip/only/todo。
- S07：``WRITE_ARGV`` 的示例行过内核真正的解析器（kit_config.build_parser）：--dry-run --json 与 --json --expect-state= 都解析得对，
  base64 解出来是示例正文，解析器不收 --yes。
- S08–S10（行为，Vitest 探针）：validateWriteArgs 的每一类 400（含 2000 码点按码点算、控制字符、未知键）、buildWriteArgv 逐项（含非 ASCII
  与非 BMP 的 base64）、预览 → 确认 → 执行的 argv 与信封（--json 在 --expect-state= 之前、没有 --yes）、四种 409、退出 4 转 409、
  坏令牌 500、路径参数压正文、``allowSha256_12`` 与白名单的放行/遮蔽。探针自带替身内核，只用仓库已装的 vitest（合同 S01 之后）。

基线上这些目标都还没做：失败落在「记号不在 / 形状不对 / 探针的断言」上，不是导入或收集错误：模块级只导入标准库，仓库文件的读取都在用例函数里；
S01–S07 不起任何子进程（S07 在进程内 import scripts/kit_config.py），全量 pytest 里照常跑；S08–S10 用会话级的 ``pipeline`` 夹具。
"""

import ast
import base64
import contextlib
import io
import json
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
ROUTES_TEST_REL = "ts/packages/ui/test/hub-reply-routes.test.ts"
REAL_TEST_REL = "ts/packages/ui/test/hub-reply-real.test.ts"
KIT_ROLES_REL = "scripts/kit_roles.py"

UI_TEST_REL = "ts/packages/ui/test"
VITEST_REL = "ts/node_modules/vitest/vitest.mjs"

ACTION = "hub.reply"
ROUTE = "api.hub.inbox.reply"
COMMAND = "config hub reply"
MSG_ID = "20261127T120000000000Z-planner-opus-abcdef"
OTHER_MSG_ID = "20261127T120000000001Z-owner-0a0b0c"
DEMO_TEXT = "demo reply body"
UNICODE_TEXT = "回😀信\r\n第二行"

OLD_ACTIONS = (
    "role.set", "preset.use", "preset.save", "preset.remove", "config.rollback", "plugin.enable", "plugin.disable",
    "profile.add", "profile.edit", "profile.remove", "runtime.add", "runtime.remove", "hub.set", "hub.unset",
)
OPEN_14 = (
    "config role set", "config preset use", "config preset save", "config preset remove", "config rollback", "plugins enable",
    "plugins disable", "config profile add", "config profile edit", "config profile remove", "config runtime add",
    "config runtime remove", "config hub set", "config hub unset",
)
OLD_ROUTES = (
    "api.preview", "api.roles.set", "api.presets.use", "api.presets.save", "api.presets.remove", "api.config.rollback",
    "api.plugins.enable", "api.plugins.disable", "api.profiles.add", "api.profiles.edit", "api.profiles.remove",
    "api.runtimes.add", "api.runtimes.remove", "api.hub.roles.set", "api.hub.roles.unset", "api.operations.get",
)
NOT_OPEN_7 = (
    ("config", "set"), ("config", "unset"), ("config", "init"), ("config", "decisions"), ("config", "runtime", "scan"),
    ("config", "secret"), ("prepare", "run", "verdict"),
)
REWORK_STAGES = ("1-plan", "2-contract", "3-gate-pre", "4-audit-pre", "5-exec", "6-gate-post", "7-audit-post")
STATE_RE_WANT = "const STATE_RE = /^v1(?:;(?:config|local)=(?:[0-9a-f]{64}|absent))+$/u;"

SPEC_WANT = '"hub.reply": { required: ["task", "reply_to", "text"], optional: ["decision", "rework"] }'
#: 示例行里的 base64 与解码结果都算出来，不手写
DEMO_B64 = base64.b64encode(DEMO_TEXT.encode("utf-8")).decode("ascii")
UNICODE_B64 = base64.b64encode(UNICODE_TEXT.encode("utf-8")).decode("ascii")
ARGV_WANT = ('"hub.reply": ["config", "hub", "reply", "--task=T083", "--reply-to=' + MSG_ID
             + '", "--body-b64=' + DEMO_B64 + '"]')
PATTERN_WANT = "pattern: /^\\/api\\/v1\\/hub\\/inbox\\/([^/]+)\\/reply$/u"

# S04：PREVIEW_ALLOW 末尾 8 条 preview.* 的路径与校验器（枚举按取值比，不看引号与空白）
PREVIEW_TAIL = (
    (("preview", "from"), ("enum", ("站主",))),
    (("preview", "to"), ("enum", ("womovie-c8",))),
    (("preview", "type"), ("enum", ("回复", "停止"))),
    (("preview", "task_id"), ("fn", "allowHubLetterTaskId")),
    (("preview", "in_reply_to"), ("fn", "allowHubLetterMsgId")),
    (("preview", "rework"), ("enum", (None,) + REWORK_STAGES)),
    (("preview", "carry"), ("enum", (None,))),
    (("preview", "sha256_12"), ("fn", "allowSha256_12")),
)
SHA256_12_RE_WANT = "/^[0-9a-f]{12}$/u"

# S05：README 里被钉住的两句与既有段落（t042、t076 逐字钉着；本片只核对「仍在」）
README_KEEP = (
    "23 条读路由、预览、14 条写路由", "本片加的 23 条只读数据路由", "## 日志跟随", "状态码：201 作业创建成功",
    "**作业表只在内存里**", "第 2 片加 20 条只读数据路由",
)
README_ROW_WANT = ("POST /api/v1/hub/inbox/<msg_id>/reply    " + COMMAND
                   + " --task=<task> --reply-to=<msg_id> --body-b64=<base64>（90 秒）")
README_SECTION_TOKENS = ("hub.reply", "--body-b64", "--json", "--no-decision", "--decision", "carry", "facts_checked",
                         "v1;letter=", "replies=", "task=", "reply_to", "text")

# S06：替身里 T019 点名、一个都不许少的记号
FAKE_KERNEL_MARKS = (
    "FAKE_KERNEL_REPORT", "FAKE_WRITE_PREVIEW", "FAKE_WRITE_PLAN", "FAKE_WRITE_GATE", "FAKE_WRITE_BEGIN", "--dry-run",
    "--expect-state", '"ok"', '"stale"', '"audit-fail"', '"pause"',
)
# 旧的条数说法（合同第二节：文件头与各处注释里写死的条数改成 15 / 15 / 16）
OLD_COUNT_NOTES = ("十四条写路由", "十四个写 action", "十五条示例", "恰好 14 条")

SKIP_MARK = re.compile(r"\b(?:it|describe|test)\.(?:skip|only|todo)\s*\(|\b(?:xit|xdescribe|xtest)\s*\(")

# ---------------------------------------------------------------------------

_TS_COMMENT = re.compile(r"(?<![:'\\\"])//[^\n]*|/\*.*?\*/", re.S)
_ALLOW_ENTRY = re.compile(r"\[\s*\[([^\]]*)\]\s*,\s*(allowEnum\s*\(([^()]*)\)|[A-Za-z_$][\w$]*)\s*\]")


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T083 的新文件）"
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


def _after(haystack, later, earlier):
    """haystack 里 later 出现在 earlier 之后（两个都得在）。"""
    return haystack.find(earlier) >= 0 and haystack.find(later) > haystack.find(earlier)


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


_JS_KEYWORDS = frozenset("if for while switch return catch typeof await new else do with yield delete void in of case".split())


def _key_statements(region, key):
    """validValue 那一段（去过注释）里 "key" 所在的语句：从它起到下一个分号为止（比对形）。"""
    flat = _flat(region)
    out = []
    for found in re.finditer(re.escape(f'"{key}"'), flat):
        end = flat.find(";", found.end())
        out.append(flat[found.end():end if end >= 0 else len(flat)])
    return out


def _uses_regex(code, flat_text, literal_re):
    """flat_text（去过注释、去过空白的片段）用到了形状是 literal_re 的正则：直接写了字面量，或者引了以它为值的常量
    （const 名字 = 字面量），或者经本文件里另一个函数转了一道（validModel 那样，只跟一层）。code 是去过注释的全文。
    本文件既有的形状正则都是模块级常量（HISTORY_N_RE、PLUGIN_ID_RE、STATE_RE），新正则照那个写法或写进支里都认。"""
    bound = r"const(\w+)(?::[^=;]*)?=(?:" + literal_re + ")"
    spellings = [literal_re] + [r"(?<![\w$])" + re.escape(name) + r"(?![\w$])" for name in re.findall(bound, _flat(code))]
    if any(re.search(spelling, flat_text) for spelling in spellings):
        return True
    # 比对形里没有空白，return foo( 会连成一个词：把开头的关键字剥掉再找被调函数的定义
    for name in set(re.findall(r"([A-Za-z_$][\w$]*)\(", flat_text)):
        for callee in [name] + [name[len(word):] for word in _JS_KEYWORDS if name.startswith(word)]:
            if not callee or callee in _JS_KEYWORDS:
                continue
            body = _fn_region(code, "function " + callee + "(") or _fn_region(code, "const " + callee + " =")
            if body and any(re.search(spelling, _flat(body)) for spelling in spellings):
                return True
    return False


def test_s01_registry_and_validation():
    """S01 / D01、D02（合同第一节）：WRITE_ACTIONS 登记 hub.reply（必填 task/reply_to/text、可选 decision/rework，逐字、空白不敏感），
    旧 14 个 action 的名字都还在，carry 与 facts_checked 不在表里；validValue 的 task 支用 /^T[0-9]{3,6}$/u（不是 base 的 TASK_ID_RE）、
    reply_to 支用 redaction.ts 那一份信件编号正则（从 redaction.ts 读出来比，不手抄）——直接写在支里、照本文件既有写法提成常量后引名字、
    经一个小函数转一道都认；decision 只认布尔、rework 认七个阶段后缀（3j-jev、6j-jev 不给）；两条新正则旁边的注释写了出处。
    每一类 400 的提示与「不回显请求里的值」由 S08 的探针背书。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    table = _block(code, "export const WRITE_ACTIONS", "\n};")
    if not table:
        problems.append("writeroutes.ts 应有 export const WRITE_ACTIONS（既有导出）")
    else:
        table_flat = _flat(table)
        if _flat(SPEC_WANT) not in table_flat:
            problems.append(f"WRITE_ACTIONS 应登记（逐字，空白不敏感）：{SPEC_WANT}")
        for name in OLD_ACTIONS:
            if f'"{name}":{{' not in table_flat:
                problems.append(f"WRITE_ACTIONS 的旧 action「{name}」不该被改名或删掉")
        for banned in ("carry", "facts_checked"):
            if f'"{banned}"' in table_flat:
                problems.append(f"WRITE_ACTIONS 不该登记 {banned}（本片不开放；出现即 400「参数含有未知键」）")
    region = _fn_region(code, "function validValue(")
    letter_re = None
    if not region:
        problems.append("writeroutes.ts 应有 validValue（既有函数）")
    else:
        region_flat = _flat(region)
        letter_re = re.search(r"LETTER_MSG_ID_RE = (/\^[^\n]*?/u);", read_rel(REDACTION_REL))
        assert letter_re is not None, "redaction.ts 应有 const LETTER_MSG_ID_RE = /…/u（合同 Repository facts）"
        # 两条新正则：直接写在 validValue 的那一支里，或者照本文件既有的写法提成常量后在那一支里引名字（_uses_regex）
        shapes = (("task", r"/\^T\[0-9\]\{3,6\}\$/u?", "/^T[0-9]{3,6}$/u（内核 HUB_TASK_RE；不能拿 base 的 TASK_ID_RE 当主任务号）"),
                  ("reply_to", re.escape(letter_re.group(1)), letter_re.group(1) + "（与 redaction.ts 同一份）"))
        for key, shape, want in shapes:
            statements = _key_statements(region, key)
            if not statements:
                problems.append(f"validValue 应加 {key} 一支")
            elif not any(_uses_regex(code, statement, shape) for statement in statements):
                problems.append(f"validValue 的 {key} 支应按 {want} 校验（写进支里、提成常量后引名字、经一个小函数都认）")
        if '"decision"' not in region_flat or not (
                _flat('typeof value === "boolean"') in region_flat
                or (_flat("value === true") in region_flat and _flat("value === false") in region_flat)):
            problems.append("validValue 的 decision 应只认布尔（true / false）")
        if '"rework"' not in region_flat or any(f'"{stage}"' not in flat for stage in REWORK_STAGES):
            problems.append("validValue 应加 rework 一支，只认七个阶段后缀（" + "、".join(REWORK_STAGES) + "）")
        for denied in ("3j-jev", "6j-jev"):
            if f'"{denied}"' in flat:
                problems.append(f"writeroutes.ts 的代码里不该出现 {denied}（rework 不给 JEV 的阶段）")
        if '"text"' not in region_flat:
            problems.append("validValue 应加 text 一支")
    # 出处写在注释里：两条新正则旁边的注释（整份文件文本里、字面量前 600 字符到后 300 字符的一窗；注释写在前、写在后都认）
    task_at = re.search(r"/\^T\[0-9\]\{3,6\}\$/u?", text)
    if task_at is not None and not any(note in text[max(0, task_at.start() - 600):task_at.end() + 300]
                                       for note in ("HUB_TASK_RE", "kit_roles")):
        problems.append("主任务号那条正则的注释应注明出处（内核 HUB_TASK_RE / scripts/kit_roles.py）")
    if letter_re is not None:
        raw_at = text.find(letter_re.group(1))
        if raw_at >= 0 and not any(note in text[max(0, raw_at - 600):raw_at + len(letter_re.group(1)) + 300]
                                   for note in ("LETTER_MSG_ID_RE", "redaction", "new_msg_id")):
            problems.append("信件编号那条正则的注释应注明出处（redaction.ts 的 LETTER_MSG_ID_RE / kit_hub.py 的 new_msg_id）")
    fail_if(problems, "登记与校验（S01）")


def test_s02_argv_and_open_sets():
    """S02 / D03、D04（合同第二节）：OPEN_WRITE_COMMAND_PATHS 含 config hub reply 且旧 14 条都在；PENDING_WRITE_COMMAND_PATHS
    导出保留、不再含 config hub reply（是不是空数组不钉，照 t031 的口径）；NOT_OPEN_WRITE_COMMANDS 七条命令路径都在；
    WRITE_ARGV 加一行示例（逐字）且旧 15 行的键都在；buildWriteArgv 的 hub.reply 分支里 --task=、--reply-to=、--body-b64=、
    --decision / --no-decision、--rework= 的次序写死，没有 --decision=、--body-b64 拆成两项、也没有 --json / --yes；
    整个 buildWriteArgv 里没有那四个开关。base64 逐字节对得上由 S07（内核解析器）与 S08（探针）背书。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    problems = []
    listed = _array_after(code, "export const OPEN_WRITE_COMMAND_PATHS")
    if listed is None:
        problems.append("writeroutes.ts 应有 export const OPEN_WRITE_COMMAND_PATHS（既有导出）")
    else:
        if listed.count(COMMAND) != 1:
            problems.append(f"OPEN_WRITE_COMMAND_PATHS 应含恰好一条「{COMMAND}」（实际 {listed.count(COMMAND)} 条）")
        for path in OPEN_14:
            if path not in listed:
                problems.append(f"OPEN_WRITE_COMMAND_PATHS 的旧命令「{path}」不该被改名或删掉")
    pending = _array_after(code, "export const PENDING_WRITE_COMMAND_PATHS")
    if pending is None:
        problems.append("PENDING_WRITE_COMMAND_PATHS 的导出应保留（给后续片留位置）")
    elif COMMAND in pending:
        problems.append(f"PENDING_WRITE_COMMAND_PATHS 不该再含「{COMMAND}」（本片把它挪进开放集合）")
    not_open = _block(code, "export const NOT_OPEN_WRITE_COMMANDS", "\n];")
    if not not_open:
        problems.append("writeroutes.ts 应有 NOT_OPEN_WRITE_COMMANDS（既有导出）")
    else:
        for path in NOT_OPEN_7:
            if _flat("[" + ", ".join(json.dumps(part) for part in path) + "]") not in _flat(not_open):
                problems.append(f"NOT_OPEN_WRITE_COMMANDS 不动：命令路径 {path} 应仍在")
        if COMMAND in not_open:
            problems.append("NOT_OPEN_WRITE_COMMANDS 不该把 config hub reply 写进去")
    examples = _block(code, "export const WRITE_ARGV", "\n};")
    if not examples:
        problems.append("writeroutes.ts 应有 export const WRITE_ARGV（既有导出）")
    else:
        examples_flat = _flat(examples)
        if _flat(ARGV_WANT) not in examples_flat:
            problems.append("WRITE_ARGV 应加一行示例（逐字，空白不敏感）：" + ARGV_WANT)
        for key in ("role.set", "role.set.profile", "preset.use", "preset.save", "preset.remove", "config.rollback",
                    "plugin.enable", "plugin.disable", "profile.add", "profile.edit", "profile.remove", "runtime.add",
                    "runtime.remove", "hub.set", "hub.unset"):
            if f'"{key}":[' not in examples_flat:
                problems.append(f"WRITE_ARGV 的旧示例「{key}」不该被删掉")
    build = _fn_region(code, "function buildWriteArgv(")
    if not build:
        problems.append("writeroutes.ts 应有 buildWriteArgv（既有函数）")
    else:
        branch = _case_region(build, 'case "hub.reply":')
        if not branch:
            problems.append("buildWriteArgv 应加 case \"hub.reply\" 分支")
        else:
            marks = ["--task=", "--reply-to=", "--body-b64=", "--decision[\"'`]", "--no-decision[\"'`]", "--rework="]
            at = 0
            for mark in marks:
                found = re.search(mark, branch[at:])
                if found is None:
                    problems.append("buildWriteArgv 的 hub.reply 分支里记号的次序应是 --task=、--reply-to=、--body-b64=、--decision、"
                                    "--no-decision、--rework=；缺或次序不对：" + mark)
                    break
                at += found.end()
            for bad in ("--decision=", "--no-decision=", '"--body-b64",', "`--body-b64`,", "--task ", "--json", "--dry-run",
                        "--expect-state", "--yes"):
                if bad in branch:
                    problems.append(f"buildWriteArgv 的 hub.reply 分支不该出现 {bad}（开关不取值；基础 argv 不含那四个开关）")
        for bad in ("--dry-run", "--json", "--expect-state", "--yes"):
            if bad in _flat(build):
                problems.append(f"buildWriteArgv 里不该出现 {bad}（基础 argv 不含那四个开关，W3 钉着）")
    for note in OLD_COUNT_NOTES:
        if note in text:
            problems.append(f"writeroutes.ts 里写死的条数「{note}」应按合同第二节改成 15 / 15 / 16")
    if "hub reply" not in "\n".join(text.splitlines()[:10]):
        problems.append("writeroutes.ts 文件头那份命令名单应补上 hub reply")
    fail_if(problems, "argv 与开放集合（S02）")


def test_s03_token_execute_route():
    """S03 / D05、D06、D07（合同第三节）：hub.reply 的令牌正则与 scripts/kit_roles.py 的 HUB_REPLY_STATE_RE 是同一份（从内核源码
    读出来比），旧的 STATE_RE 一行一字不改，checkPreview 里引到它；executeWrite 里 --json 排在 --expect-state= 之前、--yes 仍只在
    needs_yes 为真时给；写路由 api.hub.inbox.reply（POST、路径正则逐字、路径参数键 reply_to、不标 public）只有一条，旧路由名都还在。
    两种令牌各认各的、坏令牌回 500 由 S09 的探针背书。"""
    text = read_rel(WRITEROUTES_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    kernel = read_rel(KIT_ROLES_REL)
    hub = re.search(r'HUB_REPLY_STATE_RE\s*=\s*re\.compile\("([^"]+)"\)', kernel)
    assert hub is not None, "scripts/kit_roles.py 应有 HUB_REPLY_STATE_RE = re.compile(\"…\")（合同 Repository facts）"
    # 内核那条没有锚点；服务抄过来时加 ^ 与 $ 都认
    hub_literal_re = re.compile(r"/\^?" + re.escape(hub.group(1)) + r"\$?/u")
    if hub_literal_re.search(code) is None:
        problems.append(f"writeroutes.ts 应有 hub.reply 的令牌正则（与内核同一份，可加 ^ 与 $ 锚点）：/{hub.group(1)}/u")
    check = _fn_region(code, "function checkPreview(")
    if not check:
        problems.append("writeroutes.ts 应有 checkPreview（既有函数）")
    elif not _uses_regex(code, _flat(check), hub_literal_re.pattern):
        problems.append("checkPreview 应按 action 选令牌正则：hub.reply 那一支引到新正则（直接写字面量、引常量的名字、经一个小函数都认）")
    if _flat(STATE_RE_WANT) not in flat:
        problems.append("其余 14 个 action 的令牌正则（STATE_RE 那一行）应一字不改：" + STATE_RE_WANT)
    execute = _fn_region(code, "async function executeWrite(")
    if not execute:
        problems.append("writeroutes.ts 应有 executeWrite（既有函数）")
    else:
        execute_flat = _flat(execute)
        if '"hub.reply"' not in execute_flat:
            problems.append("executeWrite 应只给 hub.reply 补 --json")
        if not _ordered(execute_flat, ['"--json"', "--expect-state="]):
            problems.append("执行 argv 里 --json 应排在 --expect-state= 之前（合同第三节写死）")
        if _flat('record.needsYes ? ["--yes"] : []') not in execute_flat:
            problems.append("--yes 仍应只在预览的 needs_yes 为真时给")
    routes = _block(text, "export function writeRoutes(", "\n];")
    if not routes:
        problems.append("writeroutes.ts 应有 writeRoutes（既有函数）")
    else:
        quoted = _one_quote(routes)
        names = re.findall(r'name:\s*"([^"]+)"', quoted)
        if names.count(ROUTE) != 1:
            problems.append(f"writeRoutes() 里应只有一条 name: \"{ROUTE}\"（实际 {names.count(ROUTE)} 条）")
        for name in OLD_ROUTES:
            if name not in names:
                problems.append(f"writeRoutes() 的旧路由「{name}」不该被改名或删掉")
        at = quoted.find(f'name: "{ROUTE}"')
        if at >= 0:
            item = quoted[at:quoted.find('name: "', at + 10) if quoted.find('name: "', at + 10) >= 0 else len(quoted)]
            item_flat = _flat(item)
            for piece in ('method: "POST"', PATTERN_WANT, 'run("hub.reply", { reply_to: params[0]'):
                if _flat(piece) not in item_flat:
                    problems.append(f"新写路由 {ROUTE} 应含逐字片段（空白不敏感）：{piece}")
            if re.search(r"\bpublic\s*:\s*true", item):
                problems.append(f"新写路由 {ROUTE} 不标 public（要会话与 CSRF）")
    fail_if(problems, "令牌、执行与路由（S03）")


def test_s04_preview_allow():
    """S04 / D08（合同第四节）：PREVIEW_ALLOW 里 8 条 preview.* 逐条（路径、校验器照合同那张表；8 条之间的先后不钉）且都排在 running_turns 那条之后
    （追加在末尾）；binding_changes 的行仍不少于 12 条；白名单里仍没有 state 与 unreadable 键；preview.decision / facts_checked /
    chars 不登记；allowSha256_12 导出、正则是 /^[0-9a-f]{12}$/u。合格值放行、越界遮成 <redacted> 由 S10 的探针背书。"""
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
    for want in PREVIEW_TAIL:
        hits = [index for index, entry in enumerate(entries) if entry == want]
        if len(hits) != 1:
            problems.append(f"PREVIEW_ALLOW 应恰好一条 {want[0]} → {want[1]}（实际 {len(hits)} 条）")
        elif hits[0] <= anchor:
            problems.append(f"{want[0]} 应追加在末尾（排在 running_turns.* 那条之后；8 条之间的先后不钉）")
    if sum(1 for (path, _) in entries if path[:1] == ("binding_changes",)) < 12:
        problems.append("PREVIEW_ALLOW 里 binding_changes.* 的行应仍有不少于 12 条（一行不动）")
    for path, _ in entries:
        if "state" in path or "unreadable" in path:
            problems.append(f"PREVIEW_ALLOW 里不该有 state / unreadable 键：{path}")
    for banned in ("decision", "facts_checked", "chars"):
        if any(path == ("preview", banned) for path, _ in entries):
            problems.append(f"preview.{banned} 是布尔与整数，不该登记进 PREVIEW_ALLOW")
    sha = _fn_region(code, "function allowSha256_12(")
    if not re.search(r"export\s+function\s+allowSha256_12\b", code):
        problems.append("redaction.ts 应导出 allowSha256_12（/^[0-9a-f]{12}$/u，只收字符串）")
    elif _flat(SHA256_12_RE_WANT) not in _flat(sha):
        problems.append(f"allowSha256_12 的正则应逐字是 {SHA256_12_RE_WANT}")
    elif "kit_roles" not in text[max(0, text.find("allowSha256_12(") - 800):text.find("allowSha256_12(")]:
        problems.append("allowSha256_12 的注释应注明出处（scripts/kit_roles.py 的 _hub_reply_preview 给出 sha256_12）")
    fail_if(problems, "预览白名单（S04）")


def test_s05_readme():
    """S05 / D11（合同第七节）：README 的写路由表多一行（逐字，空白不敏感）；「写操作」一节另起一条，讲到 hub.reply、必填与可选键、
    carry 与 facts_checked 不开放、--body-b64、--decision / --no-decision、执行这一支带 --json、令牌 v1;letter=…;replies=…;task=…；
    被钉住的「23 条读路由、预览、14 条写路由」与「本片加的 23 条只读数据路由」两句、全文的「14 条写路由」与既有段落都还在。"""
    text = read_rel(README_REL)
    problems = []
    if _flat(README_ROW_WANT) not in _flat(text):
        problems.append("README 的写路由表应多一行（空白不敏感）：" + README_ROW_WANT)
    section = _block(text, "## 写操作", "\n## ")
    if not section:
        problems.append("README 应有「## 写操作」一节")
    else:
        body = _flat(section).replace("`", "")
        for token in README_SECTION_TOKENS:
            if _flat(token) not in body:
                problems.append(f"README「写操作」一节另起的那条应讲到「{token}」")
    for piece in README_KEEP:
        if piece not in text:
            problems.append(f"README 里既有的「{piece}」应一字不动（t042 / t076 钉着）")
    if re.search(r"14\s*条写路由", text) is None:
        problems.append("README 全文应至少保留一处「14 条写路由」")
    fail_if(problems, "README（S05）")


# S06：替身的两处（合同 v3 第五节第 1、2 条、兼容性第 7 条）
FAKE_HUB_LITERAL = re.compile(r"hub\s*:\s*\{([^}]*)\}")
FAKE_REPLY_STMT = re.compile(r"^SUBACTIONS\.hub\.reply\s*=\s*[\"']hub\.reply[\"']\s*;[ \t]*$", re.M)


def _fake_kernel_problems(fake):
    """替身 fake-write-kernel.mjs 两处的检查（合同 v3 第五节第 1、2 条）。第一处：SUBACTIONS 的对象字面量一字不动——hub 那一组里
    set → hub.set、unset → hub.unset 都在（按「至少」口径：引号与次序不钉，往后的片合法加键也不挡），里面没有 reply（t031 D11 的
    正则要求 } 紧跟 "hub.unset"）；hub.reply 写在 const SUBACTIONS = {…}; 之后另起的一行 SUBACTIONS.hub.reply = "hub.reply";
    （顶格、不在任何函数或块里；注释里的不算；也不许另起第二处 hub: 字面去凑）。第二处：stateFor 里有 hub.reply 一支、派 v1;letter=
    开头的令牌。两处合起来的作用（预览把 config hub reply 推成 hub.reply）由执行端的 hub-reply-routes.test.ts（V01）证。"""
    problems = []
    code = strip_ts_comments(fake)
    literals = FAKE_HUB_LITERAL.findall(code)
    if len(literals) != 1:
        problems.append("替身的 SUBACTIONS 里 `hub: { … }` 这一处字面应恰好有一处（实际 " + str(len(literals))
                        + " 处）：不许另起第二处 hub: 字面去凑")
    else:
        members = dict(re.findall(r"([A-Za-z_]\w*)\s*:\s*[\"']([^\"']*)[\"']", literals[0]))
        for key, action in (("set", "hub.set"), ("unset", "hub.unset")):
            if members.get(key) != action:
                problems.append('替身的 SUBACTIONS.hub 对象字面量应一字不动：里头应有 ' + key + ': "' + action + '"')
        if "reply" in literals[0]:
            problems.append('替身的 SUBACTIONS.hub 对象字面量里不该出现 reply（t031 D11 的正则要求 } 紧跟 "hub.unset"）：'
                            '写在 const SUBACTIONS = {…}; 之后另起的一行')
    const_at = code.find("const SUBACTIONS = {")
    statement = FAKE_REPLY_STMT.search(code)
    if statement is None:
        problems.append('替身应在 const SUBACTIONS = {…}; 之后另起一行写 SUBACTIONS.hub.reply = "hub.reply";'
                        '（不加的话 deriveAction 推不出 hub.reply，预览的 action 是 null）')
    elif const_at < 0 or statement.start() < const_at:
        problems.append('SUBACTIONS.hub.reply = "hub.reply"; 应写在 const SUBACTIONS = {…}; 之后')
    state_for = _fn_region(code, "function stateFor(")
    if "hub.reply" not in state_for or "letter=" not in state_for:
        problems.append("替身的 stateFor 应给 hub.reply 派 v1;letter=…;replies=…;task=… 形状的令牌")
    return problems


def test_s06_locked_tests_rewritten():
    """S06 / D10（合同兼容性第 1 条与第五、六节）：write-argv.test.ts 只按点名的四处改——W1 的 --yes 用例豁免 hub.reply、W2 的 15 条
    与「两张表合起来比内核集合、互不相交」的写法保留、注释改成 config hub reply 已挪进开放集合、W3 的示例加 hub.reply 且四个禁用开关
    不变、W4 的 action 名单加 hub.reply（排在 hub.set 之前）；redaction.test.ts 追加的用例讲到 sha256_12；替身只加两处
    （SUBACTIONS 的对象字面量一字不动，const SUBACTIONS = {…}; 之后另起一行 SUBACTIONS.hub.reply = "hub.reply";；
    stateFor 的 hub.reply 一支），T019 点名的记号一个不少；两份新用例文件在位、各自不少于 4 条用例、
    没有 skip / only / todo。逐字的形状留给包内用例。"""
    problems = []
    argv_test = read_rel(ARGV_TEST_REL)
    argv_flat = _flat(argv_test)
    if SKIP_MARK.search(argv_test):
        problems.append("write-argv.test.ts 不许 skip / only / todo")
    if "expect(open).toHaveLength(14)" in argv_flat:
        problems.append("W2 的 expect(open).toHaveLength(14) 应改成 15")
    if "expect(open).toHaveLength(19)" not in argv_flat:
        problems.append("W2 应是 expect(open).toHaveLength(19)")
    if "=14条" in argv_flat:
        problems.append("W2 的 describe 标题里的「= 14 条」应改成 15")
    if "hub.reply" not in _block(argv_test, 'describe("W1', 'describe("W2'):
        problems.append("W1 的 --yes 用例应豁免 hub.reply（内核的 config hub reply 没有 --yes）")
    w2 = _block(argv_test, 'describe("W2', 'describe("W3')
    w2_flat = _flat(strip_ts_comments(w2))
    if ("...PENDING_WRITE_COMMAND_PATHS" not in w2_flat or "expect(seen).toEqual(known)" not in w2_flat
            or _flat("expect(new Set(known).size") not in w2_flat):
        problems.append("W2「两张表合起来与内核 --dry-run 集合逐条相等、互不相交」的写法应保留")
    if "config hub reply" not in w2 or "挪进开放集合" not in w2:
        problems.append("W2 的注释应改成「config hub reply 已挪进开放集合」")
    w3 = _flat(strip_ts_comments(_block(argv_test, 'describe("W3', 'describe("W4')))
    if _flat('"hub.reply": { task: "T083", reply_to: "' + MSG_ID + '", text: "' + DEMO_TEXT + '" }') not in w3:
        problems.append("W3 的 examples 表应加一条 hub.reply（合同逐字）")
    for flag in ('"--dry-run"', '"--json"', '"--expect-state"', '"--yes"'):
        if flag not in w3:
            problems.append(f"W3 的四个禁用开关不变：应有 {flag}")
    w4 = argv_test[argv_test.find('describe("W4'):] if 'describe("W4' in argv_test else ""
    names_at = w4.find("expect(Object.keys(WRITE_ACTIONS).sort()).toEqual([")
    if names_at < 0:
        problems.append("W4 的 action 名单（Object.keys(WRITE_ACTIONS).sort()）应保留")
    else:
        end = w4.find("]);", names_at)
        names = re.findall(r'"([^"]+)"', w4[names_at:end]) if end >= 0 else []
        if "hub.reply" not in names:
            problems.append('W4 的 action 名单应加 "hub.reply"')
        elif "hub.set" in names and names.index("hub.reply") > names.index("hub.set"):
            problems.append('W4 的 action 名单按字典序："hub.reply" 应排在 "hub.set" 之前')
    redaction_test = read_rel(REDACTION_TEST_REL)
    if SKIP_MARK.search(redaction_test):
        problems.append("redaction.test.ts 不许 skip / only / todo")
    for mark in ("allowSha256_12", "sha256_12"):
        if mark not in redaction_test:
            problems.append(f"redaction.test.ts 追加的 describe 应讲到 {mark}（合格值放行、越界遮成 <redacted>）")
    fake = read_rel(FAKE_KERNEL_REL)
    for mark in FAKE_KERNEL_MARKS:
        if mark not in fake:
            problems.append(f"替身 fake-write-kernel.mjs 里 T019 点名的记号「{mark}」不该少、不该改")
    problems += _fake_kernel_problems(fake)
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
    """S07（合同第二节）：WRITE_ARGV 的 hub.reply 示例行过内核真正的解析器（scripts/kit_config.py 的 build_parser，进程内 import）：
    加 --dry-run --json 解析出 dry_run 与 json 为真、task / reply_to / body_b64 逐字相同；--body-b64 是标准 base64、解出来是示例正文
    demo reply body；加 --json --expect-state=<hub 形状的令牌> 解析出 expect_state 逐字相同；--decision 与 --rework=5-exec 解析得对；
    解析器没有 --yes（加了就报用法错误）。内核解析器变了就按合同的停工条件报告，不在这里放宽。"""
    code = strip_ts_comments(read_rel(WRITEROUTES_REL))
    example = _array_after(_block(code, "export const WRITE_ARGV", "\n};"), '"hub.reply":')
    assert example is not None, 'WRITE_ARGV 应有 "hub.reply" 的示例行'
    problems = []
    if example != ["config", "hub", "reply", "--task=T083", "--reply-to=" + MSG_ID, "--body-b64=" + DEMO_B64]:
        problems.append(f"示例行应是 config hub reply --task=T083 --reply-to={MSG_ID} --body-b64={DEMO_B64}，实际 {example}")
        fail_if(problems, "示例行（S07）")
    scripts = str(REPO_ROOT / "scripts")
    sys.path.insert(0, scripts)
    try:
        import kit_config

        parser = kit_config.build_parser()

        def parse(argv):
            with contextlib.redirect_stderr(io.StringIO()):
                return parser.parse_args(argv)

        body = example[1:]
        dry = parse(body + ["--dry-run", "--json"])
        if not (dry.dry_run is True and dry.json is True and dry.task == "T083" and dry.reply_to == MSG_ID
                and dry.body_b64 == DEMO_B64):
            problems.append("示例行加 --dry-run --json 应解析出 dry_run、json 为真与 task / reply_to / body_b64 逐字相同")
        if getattr(dry, "decision", None) or getattr(dry, "no_decision", None) or getattr(dry, "rework", None):
            problems.append("示例行不该带出 decision / no_decision / rework")
        token = "v1;letter=" + "a" * 64 + ";replies=" + "b" * 64 + ";task=" + "c" * 64
        run = parse(body + ["--json", "--expect-state=" + token])
        if run.json is not True or run.expect_state != token:
            problems.append("示例行加 --json --expect-state=<令牌> 应解析出 json 为真、expect_state 逐字相同")
        flagged = parse(body + ["--decision", "--rework=5-exec"])
        if not (flagged.decision is True and flagged.no_decision is False and flagged.rework == "5-exec"):
            problems.append("示例行加 --decision --rework=5-exec 应解析出 decision 为真、no_decision 为假、rework 为 5-exec")
        try:
            parse(body + ["--yes"])
        except SystemExit:
            pass
        else:
            problems.append("内核的 config hub reply 解析器不该有 --yes（合同 Repository facts；变了就按停工条件报告）")
        try:
            decode = base64.b64decode(example[-1][len("--body-b64="):], validate=True).decode("utf-8")
        except (ValueError, UnicodeDecodeError) as exc:
            problems.append(f"--body-b64 应是标准 base64 的 UTF-8：{exc}")
        else:
            if decode != DEMO_TEXT:
                problems.append(f"--body-b64 解出来应是「{DEMO_TEXT}」，实际「{decode}」")
    finally:
        sys.path.remove(scripts)
    fail_if(problems, "内核解析器（S07）")


# ---------------------------------------------------------------------------
# S08–S10：Vitest 探针（探针与它自带的替身内核写进 ts/packages/ui/test/，跑完即删，不进仓库）
# ---------------------------------------------------------------------------

PROBE_NAME = "t083-gate-probe.test.ts"
CONFIRM_409 = "ERROR: 确认号无效、已过期或已用过：请重新预览"
ARGV_409 = "ERROR: 确认号与这次请求的参数不符：请重新预览"
PREVIEW_500 = "ERROR: 内核的预览不合格"
DELIVERED = "20261127T120000000002Z-owner-0f0e0d"

#: 探针自带的替身内核：每次调用的 argv 记进 FAKE_KERNEL_REPORT；按 --task= 的值给不同的预览与退出码（T084 令牌是 config 形状、
#: T085 预览的 action 是 hub.set、T086 执行退出 4、T087 预览退出 2）；config hub set 的预览给 hub 形状的令牌（旧 action 不该认）。
FAKE_KERNEL_JS = r'''import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";

const raw = process.argv.slice(2);
const at = raw.indexOf("--repo");
const argv = at >= 0 ? [...raw.slice(0, at), ...raw.slice(at + 2)] : [...raw];
const task = argv.find((part) => part.startsWith("--task="))?.slice("--task=".length) ?? "";
const expect = argv.find((part) => part.startsWith("--expect-state=")) ?? null;
const report = process.env["FAKE_KERNEL_REPORT"];
if (report !== undefined) {
  appendFileSync(report, JSON.stringify({ event: "begin", argv, expect_state: expect === null ? null : expect.slice("--expect-state=".length) }) + "\n");
}
const hex = (seed) => createHash("sha256").update(seed).digest("hex");
const HUB_TOKEN = "v1;letter=" + hex("letter") + ";replies=" + hex("replies") + ";task=" + hex("task");
const isHubSet = argv[0] === "config" && argv[1] === "hub" && argv[2] === "set";

if (argv.includes("--dry-run")) {
  if (task === "T087") {
    process.stderr.write("ERROR: demo kernel refusal for T087\n");
    process.exitCode = 2;
  } else {
    const preview = {
      dry_run: true,
      action: task === "T085" || isHubSet ? "hub.set" : "hub.reply",
      preview: {
        from: "站主", to: "womovie-c8", type: "回复", task_id: "T083",
        in_reply_to: @MSG_ID@, decision: true, rework: "5-exec", carry: null, facts_checked: false,
        chars: 15, sha256_12: "0123456789ab", api_key: "sk-abcdefghijklmnopqrstuvwxyz012345",
      },
      needs_yes: false, notes: ["demo note"], warnings: [],
      state: task === "T084" ? "v1;config=" + "0".repeat(64) : HUB_TOKEN,
    };
    process.stdout.write(JSON.stringify(preview) + "\n");
  }
} else {
  process.stdout.write('{\n  "delivered": @DELIVERED@,\n  "decision": true,\n  "audit": "aud-0123456789abcdef0123456789abcdef",\n  "notes": []\n}\n');
  if (task === "T086") {
    process.stderr.write("ERROR: demo stale for T086\n");
    process.exitCode = 4;
  } else if (task === "T087" || argv.includes("--rework=7-audit-post")) {
    process.stderr.write("ERROR: demo kernel refusal on execute\n");
    process.exitCode = 2;
  }
}
'''

#: 探针本体：进程内 createApp + writeRoutes（照 write-config.test.ts 的写法），内核子进程走上面那个替身；逐项结果写进 T83.log。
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

const T83 = {
  kernel: @KERNEL@, log: @LOG@, msgId: @MSG_ID@, otherMsgId: @OTHER@, demoText: @DEMO_TEXT@, demoB64: @DEMO_B64@,
  unicodeText: @UNICODE_TEXT@, unicodeB64: @UNICODE_B64@,
};
process.env["FAKE_KERNEL_REPORT"] = T83.log;

const show = (value: unknown): string => {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};
const eq = (got: unknown, want: unknown, label: string): void => {
  if (show(got) !== show(want)) throw new Error(label + "：应 " + show(want) + "，实际 " + show(got));
};
const ok = (cond: unknown, label: string): void => {
  if (!cond) throw new Error(label);
};
const CASES: Record<string, () => unknown | Promise<unknown>> = {};
const case_ = (name: string, fn: () => unknown | Promise<unknown>): void => {
  CASES[name] = fn;
};

// ---- validateWriteArgs / buildWriteArgv（S08）----
const BASE: Record<string, unknown> = { task: "T083", reply_to: T83.msgId, text: T83.demoText };
const withArg = (patch: Record<string, unknown>): Record<string, unknown> => ({ ...BASE, ...patch });
const messageOf = (action: string, args: unknown): true | string => {
  const verdict = routes.validateWriteArgs(action, args);
  return verdict.ok ? true : verdict.message;
};
const verdict = (args: unknown): true | string => messageOf("hub.reply", args);
const CONFIRM_409 = "ERROR: 确认号无效、已过期或已用过：请重新预览";
const ARGV_409 = "ERROR: 确认号与这次请求的参数不符：请重新预览";
const PREVIEW_500 = "ERROR: 内核的预览不合格";
const STAGES = ["1-plan", "2-contract", "3-gate-pre", "4-audit-pre", "5-exec", "6-gate-post", "7-audit-post"];
const SMILE = "\u{1F600}";

const BAD: [string, Record<string, unknown>, string][] = [
  ["task 短写", { task: "T83" }, "task 不合法"],
  ["task 小写", { task: "t083" }, "task 不合法"],
  ["task 七位", { task: "T0833333" }, "task 不合法"],
  ["task 带连字符", { task: "T-83" }, "task 不合法"],
  ["task 过得了 base 的 TASK_ID_RE", { task: "demo-profile" }, "task 不合法"],
  ["task 是数字", { task: 83 }, "task 不合法"],
  ["task 带阶段后缀", { task: "T083-1-plan" }, "task 不合法"],
  ["reply_to 大写十六进制", { reply_to: "20261127T120000000000Z-planner-opus-ABCDEF" }, "reply_to 不合法"],
  ["reply_to 陌生的发信人", { reply_to: "20261127T120000000000Z-nobody-abcdef" }, "reply_to 不合法"],
  ["reply_to 少一位", { reply_to: "20261127T120000000000Z-planner-opus-abcde" }, "reply_to 不合法"],
  ["reply_to 带扩展名", { reply_to: T83.msgId + ".md" }, "reply_to 不合法"],
  ["reply_to 是数字", { reply_to: 5 }, "reply_to 不合法"],
  ["text 空", { text: "" }, "text 不合法"],
  ["text 只有空白", { text: " \n\t " }, "text 不合法"],
  ["text 2001 码点", { text: "x".repeat(2001) }, "text 不合法"],
  ["text 2001 码点加首尾空白", { text: " " + "x".repeat(2001) + " " }, "text 不合法"],
  ["text 2000 个 BMP 加 1 个非 BMP（算 2001 码点）", { text: "x".repeat(2000) + SMILE }, "text 不合法"],
  ["text 含 C0（U+0001）", { text: "a\u0001b" }, "text 不合法"],
  ["text 含 C0（U+001F）", { text: "a\u001fb" }, "text 不合法"],
  ["text 含 DEL", { text: "a\u007fb" }, "text 不合法"],
  ["text 含孤立代理项", { text: "a\ud800b" }, "text 不合法"],
  ["decision 是字符串", { decision: "true" }, "decision 不合法"],
  ["decision 是 1", { decision: 1 }, "decision 不合法"],
  ["decision 是 null", { decision: null }, "decision 不合法"],
  ["rework 是 JEV 的 3j-jev", { rework: "3j-jev" }, "rework 不合法"],
  ["rework 是 JEV 的 6j-jev", { rework: "6j-jev" }, "rework 不合法"],
  ["rework 是数字", { rework: 5 }, "rework 不合法"],
  ["rework 是空串", { rework: "" }, "rework 不合法"],
  ["rework 是 null", { rework: null }, "rework 不合法"],
  ["正文带 carry", { carry: "attempt-001" }, "参数含有未知键"],
  ["正文带 facts_checked", { facts_checked: true }, "参数含有未知键"],
];
const missing = (key: string): Record<string, unknown> => {
  const args: Record<string, unknown> = { ...BASE };
  delete args[key];
  return args;
};
for (const key of ["task", "reply_to", "text"]) {
  case_("validate: 缺 " + key, () => eq(verdict(missing(key)), "参数缺少必填键", "提示"));
}
type Row = [string, Record<string, unknown>, string];
const ROUTE_BAD: Row[] = [
  ...BAD.map(([label, args, message]) => [label, withArg(args), message] as Row),
  ...(["task", "reply_to", "text"] as const).map((key) => ["缺 " + key, missing(key), "参数缺少必填键"] as Row),
];
for (const [label, args, message] of BAD) {
  case_("validate: " + label, () => eq(verdict(withArg(args)), message, "提示"));
}
const GOOD: [string, Record<string, unknown>][] = [
  ["基线", {}],
  ["task 六位", { task: "T123456" }],
  ["text 恰好 2000 码点", { text: "x".repeat(2000) }],
  ["text 1999 个 BMP 加 1 个非 BMP（算 2000 码点）", { text: "x".repeat(1999) + SMILE }],
  ["text 含 CRLF 与制表", { text: "a\r\nb\tc" }],
  ["text 首尾空白", { text: "  回信  " }],
  ["decision true", { decision: true }],
  ["decision false", { decision: false }],
  ["全给", { decision: false, rework: "7-audit-post" }],
];
for (const stage of STAGES) GOOD.push(["rework " + stage, { rework: stage }]);
for (const [label, args] of GOOD) {
  case_("validate: " + label, () => eq(verdict(withArg(args)), true, "应合法"));
}
case_("validate: 正文不是对象", () => eq(verdict("x"), "请求体必须是 JSON 对象", "提示"));
case_("validate: 旧 action 照旧校验", () => eq(messageOf("hub.set", { post: "nope", profile: "demo-profile" }), "post 不合法", "提示"));
case_("validate: 没登记的名字仍是 action 不合法", () => eq(messageOf("hub.replyx", {}), "action 不合法", "提示"));
case_("validate: 提示不回显请求里的值", () => {
  const message = String(messageOf("hub.reply", withArg({ task: "NEVER-ECHO-7f3a", reply_to: "NEVER-ECHO-9c1b" })));
  ok(!message.includes("NEVER-ECHO"), "提示不该回显请求里的值：" + message);
});

const HEAD = ["config", "hub", "reply", "--task=T083", "--reply-to=" + T83.msgId];
const B64 = "--body-b64=" + T83.demoB64;
const built = (args: Record<string, unknown>): string[] => [...routes.buildWriteArgv("hub.reply", args)];
case_("argv: 缺省", () => eq(built(BASE), [...HEAD, B64], "基础 argv"));
case_("argv: decision true", () => eq(built(withArg({ decision: true })), [...HEAD, B64, "--decision"], "基础 argv"));
case_("argv: decision false", () => eq(built(withArg({ decision: false })), [...HEAD, B64, "--no-decision"], "基础 argv"));
case_("argv: 只给 rework", () => eq(built(withArg({ rework: "5-exec" })), [...HEAD, B64, "--rework=5-exec"], "基础 argv"));
case_("argv: decision 与 rework 都给", () => eq(built(withArg({ decision: true, rework: "7-audit-post" })), [...HEAD, B64, "--decision", "--rework=7-audit-post"], "基础 argv"));
case_("argv: no-decision 与 rework 都给", () => eq(built(withArg({ decision: false, rework: "1-plan" })), [...HEAD, B64, "--no-decision", "--rework=1-plan"], "基础 argv"));
case_("argv: 非 ASCII 与非 BMP 的正文编成标准 base64", () => eq(built(withArg({ text: T83.unicodeText })), [...HEAD, "--body-b64=" + T83.unicodeB64], "基础 argv"));
case_("argv: 示例正文编成标准 base64（带补齐）", () => eq(built(withArg({ text: "foob" })), [...HEAD, "--body-b64=" + "Zm9vYg=="], "基础 argv"));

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
  get(target: string): Promise<Response>;
  tick(ms: number): void;
  dispose(): Promise<void>;
}

const begins = (): Begin[] => {
  let text = "";
  try {
    text = readFileSync(T83.log, "utf8");
  } catch {
    return [];
  }
  return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Begin).filter((line) => line.event === "begin");
};
const runs = (): Begin[] => begins().filter((line) => line.expect_state !== null);

async function start(): Promise<Started> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-t083-gate-"));
  const runner = new KernelRunner({ repo: process.cwd(), python: process.execPath, kernel: T83.kernel });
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
    get: (target) => app.fetch(new Request("http://127.0.0.1:1" + target, { headers: { host: "127.0.0.1:1", cookie } })),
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
const executeCall = (started: Started, body: Record<string, unknown>, msgId: string = T83.msgId): Promise<Reply> =>
  call(() => started.post("/api/v1/hub/inbox/" + msgId + "/reply", body));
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

case_("route: 合法预览", async () => {
  const started = await start();
  try {
    const before = begins().length;
    const out = await previewCall(started, "hub.reply", BASE);
    eq(out.status, 200, "预览状态：" + out.text.slice(0, 200));
    const confirmation = confirmationOf(out);
    ok(/^[A-Za-z0-9_-]{43}$/u.test(confirmation), "确认号应是 43 位 base64url");
    const preview = out.data?.["preview"];
    // 服务照旧把内核整份预览 JSON（去掉 state、过白名单）放进 data.preview；内核的 preview 对象在它下面的 preview 键里
    ok(typeof preview === "object" && preview !== null, "data.preview 应是对象");
    const pv = preview as Record<string, unknown>;
    ok(!("state" in pv), "data.preview 里不该有 state 键");
    const inner = (pv["from"] === undefined ? pv["preview"] : pv) as Record<string, unknown>;
    ok(typeof inner === "object" && inner !== null, "data.preview 里应有内核的 preview 对象");
    const token = tokenOf(started, confirmation);
    ok(/^v1;letter=[0-9a-f]{64};replies=[0-9a-f]{64};task=[0-9a-f]{64}$/u.test(token), "确认号记录里的令牌应是 v1;letter=…;replies=…;task=…，实际 " + token);
    ok(segmentsOf(token).length === 3 && new Set(segmentsOf(token)).size === 3, "替身给的令牌三段应两两不同");
    NO_TOKEN(out.text, token, "预览正文");
    ok(!out.text.includes("v1;"), "预览正文不该出现令牌");
    eq(inner["from"], "站主", "预览的 from");
    eq(inner["to"], "womovie-c8", "preview.to");
    eq(inner["type"], "回复", "preview.type");
    eq(inner["task_id"], "T083", "preview.task_id");
    eq(inner["in_reply_to"], T83.msgId, "preview.in_reply_to");
    eq(inner["rework"], "5-exec", "preview.rework");
    eq(inner["carry"], null, "preview.carry");
    eq(inner["sha256_12"], "0123456789ab", "preview.sha256_12");
    eq(inner["decision"], true, "preview.decision（布尔不登记，原样放行）");
    eq(inner["facts_checked"], false, "preview.facts_checked");
    eq(Number(inner["chars"]), 15, "preview.chars");
    eq(inner["api_key"], "<redacted>", "敏感键 api_key 应遮成 <redacted>");
    eq(begins().slice(before).map((line) => line.argv), [[...HEAD, B64, "--dry-run", "--json"]], "预览 argv");
  } finally {
    await started.dispose();
  }
});

for (const [label, args, message] of ROUTE_BAD) {
  case_("route: 400 " + label, async () => {
    const started = await start();
    try {
      const before = begins().length;
      const out = await previewCall(started, "hub.reply", args);
      eq(out.status, 400, "状态：" + out.text.slice(0, 200));
      eq(messagesOf(out), show(["ERROR: " + message]), "提示");
      eq(begins().length, before, "不合格的请求不该起子进程");
    } finally {
      await started.dispose();
    }
  });
}

const EXEC_BODY = (confirmation: string, patch: Record<string, unknown> = {}): Record<string, unknown> => ({ task: "T083", text: T83.demoText, ...patch, confirmation });

case_("route: 执行的 argv 与信封", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", BASE));
    const token = tokenOf(started, confirmation);
    const out = await executeCall(started, EXEC_BODY(confirmation));
    eq(out.status, 200, "执行状态：" + out.text.slice(0, 200));
    eq(out.body["ok"], true, "ok");
    eq(out.body["exit_code"], 0, "exit_code");
    eq(out.body["data"], null, "写命令的 data 恒为 null");
    ok(Array.isArray(out.body["output"]) && (out.body["output"] as string[]).some((line) => line.includes("\"delivered\"")), "output 应有内核 --json 的行");
    NO_TOKEN(out.text, token, "执行正文");
    const opText = await (await started.get("/api/v1/operations/" + confirmation)).text();
    const op = JSON.parse(opText) as Record<string, unknown>;
    eq(op["action"], "hub.reply", "操作记录的 action");
    eq(op["state"], "succeeded", "操作记录的 state");
    NO_TOKEN(opText, token, "操作记录正文");
    eq(runs().slice(before).map((line) => [line.argv, line.expect_state]), [[[...HEAD, B64, "--json", "--expect-state=" + token], token]], "执行 argv（--json 在 --expect-state= 之前、没有 --yes）");
  } finally {
    await started.dispose();
  }
});

const DECISION_ROWS: [string, Record<string, unknown>, string[]][] = [
  ["decision true → --decision", { decision: true }, ["--decision"]],
  ["decision false → --no-decision", { decision: false }, ["--no-decision"]],
  ["不给 decision → 两个开关都不在", {}, []],
  ["rework 排在 --decision 之后", { decision: true, rework: "3-gate-pre" }, ["--decision", "--rework=3-gate-pre"]],
];
for (const [label, patch, tail] of DECISION_ROWS) {
  case_("route: " + label, async () => {
    const started = await start();
    try {
      const confirmation = confirmationOf(await previewCall(started, "hub.reply", withArg(patch)));
      const token = tokenOf(started, confirmation);
      const before = runs().length;
      const out = await executeCall(started, EXEC_BODY(confirmation, patch));
      eq(out.status, 200, "执行状态：" + out.text.slice(0, 200));
      eq(runs().slice(before).map((line) => line.argv), [[...HEAD, B64, ...tail, "--json", "--expect-state=" + token]], "执行 argv");
    } finally {
      await started.dispose();
    }
  });
}

case_("route: 路径参数压过正文里的 reply_to", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", BASE));
    const out = await executeCall(started, EXEC_BODY(confirmation, { reply_to: T83.otherMsgId }));
    eq(out.status, 200, "路径里的编号压过正文，应 200：" + out.text.slice(0, 200));
    eq(runs().slice(before).map((line) => line.argv[4]), ["--reply-to=" + T83.msgId], "执行 argv 的 --reply-to= 应是路径那个");
  } finally {
    await started.dispose();
  }
});

case_("route: 换了参数 → 409 参数不符", async () => {
  const started = await start();
  try {
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", withArg({ reply_to: T83.otherMsgId })));
    const before = runs().length;
    const out = await executeCall(started, EXEC_BODY(confirmation));
    eq(out.status, 409, "状态");
    eq(messagesOf(out), show([ARGV_409]), "提示");
    eq(runs().length, before, "参数不符不该起子进程");
  } finally {
    await started.dispose();
  }
});

case_("route: 缺确认号 → 409", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const out = await executeCall(started, { task: "T083", text: T83.demoText });
    eq(out.status, 409, "状态");
    eq(messagesOf(out), show([CONFIRM_409]), "提示");
    eq(runs().slice(before), [], "缺号不该起子进程");
  } finally {
    await started.dispose();
  }
});

case_("route: 用第二次 → 409", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", BASE));
    eq((await executeCall(started, EXEC_BODY(confirmation))).status, 200, "第一次应 200");
    const out = await executeCall(started, EXEC_BODY(confirmation));
    eq(out.status, 409, "第二次的状态");
    eq(messagesOf(out), show([CONFIRM_409]), "提示");
    eq(runs().length, before + 1, "第二次不该再起子进程");
  } finally {
    await started.dispose();
  }
});

case_("route: 过期 → 409", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", BASE));
    started.tick(61_000);
    const out = await executeCall(started, EXEC_BODY(confirmation));
    eq(out.status, 409, "状态");
    eq(messagesOf(out), show([CONFIRM_409]), "提示");
    eq(runs().slice(before), [], "过期不该起子进程");
  } finally {
    await started.dispose();
  }
});

case_("route: 退出 4 → 409、操作记 stale", async () => {
  const started = await start();
  try {
    const before = runs().length;
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", withArg({ task: "T086" })));
    const out = await executeCall(started, EXEC_BODY(confirmation, { task: "T086" }));
    eq(out.status, 409, "状态");
    eq(out.body["exit_code"], 4, "exit_code");
    eq(out.body["data"], null, "data");
    const op = JSON.parse(await (await started.get("/api/v1/operations/" + confirmation)).text()) as Record<string, unknown>;
    eq(op["state"], "stale", "操作记录的 state");
    eq(runs().length, before + 1, "带 --expect-state= 的执行只应起一次");
  } finally {
    await started.dispose();
  }
});

case_("route: 坏令牌（config 形状）→ 500、不发号", async () => {
  const started = await start();
  try {
    const out = await previewCall(started, "hub.reply", withArg({ task: "T084" }));
    eq(out.status, 500, "状态");
    eq(messagesOf(out), show([PREVIEW_500]), "提示");
    eq(out.data, null, "不该发确认号");
  } finally {
    await started.dispose();
  }
});

case_("route: 预览的 action 与请求不同 → 500", async () => {
  const started = await start();
  try {
    const out = await previewCall(started, "hub.reply", withArg({ task: "T085" }));
    eq(out.status, 500, "状态");
    eq(messagesOf(out), show([PREVIEW_500]), "提示");
    eq(out.data, null, "不该发确认号");
  } finally {
    await started.dispose();
  }
});

case_("route: 旧 action 不认 hub 形状的令牌 → 500", async () => {
  const started = await start();
  try {
    const out = await previewCall(started, "hub.set", { post: "coordinator", profile: "demo-profile" });
    eq(out.status, 500, "状态");
    eq(messagesOf(out), show([PREVIEW_500]), "提示");
    eq(out.data, null, "不该发确认号");
  } finally {
    await started.dispose();
  }
});

case_("route: 预览时内核退出 2 → 200、ok 为假、messages 是内核原文、不发号", async () => {
  const started = await start();
  try {
    const out = await previewCall(started, "hub.reply", withArg({ task: "T087" }));
    eq(out.status, 200, "状态：" + out.text.slice(0, 200));
    eq(out.body["ok"], false, "ok");
    eq(out.body["exit_code"], 2, "exit_code");
    eq(messagesOf(out), show(["ERROR: demo kernel refusal for T087"]), "提示");
    eq(out.data, null, "不该发确认号");
  } finally {
    await started.dispose();
  }
});

case_("route: 执行时内核退出 2 → 200、ok 为假、操作记 failed", async () => {
  const started = await start();
  try {
    const confirmation = confirmationOf(await previewCall(started, "hub.reply", withArg({ rework: "7-audit-post" })));
    const out = await executeCall(started, EXEC_BODY(confirmation, { rework: "7-audit-post" }));
    eq(out.status, 200, "状态：" + out.text.slice(0, 200));
    eq(out.body["ok"], false, "ok");
    eq(out.body["exit_code"], 2, "exit_code");
    eq(messagesOf(out), show(["ERROR: demo kernel refusal on execute"]), "提示");
    const op = JSON.parse(await (await started.get("/api/v1/operations/" + confirmation)).text()) as Record<string, unknown>;
    eq(op["state"], "failed", "操作记录的 state");
  } finally {
    await started.dispose();
  }
});

// ---- allowSha256_12 与白名单的放行 / 遮蔽（S10）----
const sha = (value: unknown): boolean => (redaction as unknown as { allowSha256_12: (item: unknown) => boolean }).allowSha256_12(value);
const SHA_ROWS: [string, unknown, boolean][] = [
  ["12 位小写十六进制", "0123456789ab", true],
  ["另一组合法的", "abcdef012345", true],
  ["null", null, false],
  ["数字", 123, false],
  ["大写十六进制", "0123456789AB", false],
  ["11 位", "0123456789a", false],
  ["13 位", "0123456789abc", false],
  ["带空格", "0123456789ab ", false],
  ["非十六进制字符", "0123456789ag", false],
];
for (const [label, value, want] of SHA_ROWS) {
  case_("allow: allowSha256_12 " + label, () => eq(sha(value), want, "allowSha256_12"));
}

const PV_BASE: Record<string, unknown> = {
  from: "站主", to: "womovie-c8", type: "回复", task_id: "T083", in_reply_to: T83.msgId, rework: "5-exec", carry: null,
  sha256_12: "0123456789ab", decision: true, facts_checked: false, chars: 15n,
};
const redactedPreview = (patch: Record<string, unknown>): Map<string, unknown> => {
  const out = redactJson(new Map([["preview", new Map(Object.entries({ ...PV_BASE, ...patch }))]]), redaction.PREVIEW_ALLOW);
  return (out as Map<string, unknown>).get("preview") as Map<string, unknown>;
};
const ALLOW_ROWS: [string, Record<string, unknown>, string, unknown][] = [
  ["合格的 from 原样放行", {}, "from", "站主"],
  ["合格的 to 原样放行", {}, "to", "womovie-c8"],
  ["合格的 type 原样放行", {}, "type", "回复"],
  ["合格的主任务号原样放行", {}, "task_id", "T083"],
  ["带阶段后缀的主任务号也放行", { task_id: "T083-3-gate-pre" }, "task_id", "T083-3-gate-pre"],
  ["合格的 in_reply_to 原样放行", {}, "in_reply_to", T83.msgId],
  ["合格的 rework 原样放行", {}, "rework", "5-exec"],
  ["rework 是 null 时放行", { rework: null }, "rework", null],
  ["carry 是 null 时放行", {}, "carry", null],
  ["合格的 sha256_12 原样放行", {}, "sha256_12", "0123456789ab"],
  ["布尔与整数原样放行", {}, "chars", 15n],
  ["from 不是站主", { from: "别人" }, "from", "<redacted>"],
  ["to 不是协调人", { to: "站主" }, "to", "<redacted>"],
  ["type 不是回复", { type: "提问" }, "type", "<redacted>"],
  ["task_id 是小写 id", { task_id: "demo-profile" }, "task_id", "<redacted>"],
  ["in_reply_to 是字面的 none", { in_reply_to: "none" }, "in_reply_to", "<redacted>"],
  ["rework 是 JEV 的阶段", { rework: "3j-jev" }, "rework", "<redacted>"],
  ["rework 多带一个词", { rework: "5-exec extra" }, "rework", "<redacted>"],
  ["carry 不是 null", { carry: "attempt-001" }, "carry", "<redacted>"],
  ["sha256_12 大写", { sha256_12: "0123456789AB" }, "sha256_12", "<redacted>"],
  ["sha256_12 是 null", { sha256_12: null }, "sha256_12", "<redacted>"],
];
for (const [label, patch, key, want] of ALLOW_ROWS) {
  case_("allow: " + label, () => eq(redactedPreview(patch).get(key), want, key + " 过白名单之后"));
}

describe("T083 gate probe", () => {
  for (const [name, fn] of Object.entries(CASES)) {
    it(name, async () => {
      try {
        await fn();
        appendFileSync(T83.log, JSON.stringify({ name, status: "PASS", detail: "" }) + "\n");
      } catch (error) {
        appendFileSync(T83.log, JSON.stringify({ name, status: "FAIL", detail: error instanceof Error ? error.message : String(error) }) + "\n");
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


@pytest.fixture(scope="session")
def pipeline(tmp_path_factory):
    """S08–S10 共用的那一次探针运行。装依赖是合同 S01 的事（ts 下 bun install --frozen-lockfile）：这里不装任何东西，
    只检查 node 与 ts/node_modules/vitest/vitest.mjs 在不在。探针与替身内核：替身放系统临时目录，探针必须落在
    ts/packages/ui/test/ 下才合 vitest 的 include（packages/*/test/**/*.test.ts），跑完在 finally 里删掉。"""
    pipe = _ProbeRun()
    node = shutil.which("node")
    vitest = REPO_ROOT / VITEST_REL
    if node is None or not vitest.is_file():
        pipe.reason = "找不到 node 或 ts/node_modules/vitest/vitest.mjs：先在 ts 下跑 bun install --frozen-lockfile（合同 S01）"
        return pipe
    work = tmp_path_factory.mktemp("t083-gate")
    log = work / "gate.log"
    kernel = work / "t083-gate-fake-kernel.mjs"
    fill = {"@MSG_ID@": _js(MSG_ID), "@DELIVERED@": _js(DELIVERED), "@KERNEL@": _js(str(kernel)), "@LOG@": _js(str(log)),
            "@OTHER@": _js(OTHER_MSG_ID), "@DEMO_TEXT@": _js(DEMO_TEXT), "@DEMO_B64@": _js(DEMO_B64),
            "@UNICODE_TEXT@": _js(UNICODE_TEXT), "@UNICODE_B64@": _js(UNICODE_B64)}
    source = FAKE_KERNEL_JS
    probe_source = PROBE_TS
    for mark, value in fill.items():
        source = source.replace(mark, value)
        probe_source = probe_source.replace(mark, value)
    assert not re.search(r"@[A-Z_]+@", probe_source + source), "探针或替身里还有没替换的占位"
    kernel.write_text(source, encoding="utf-8", newline="\n")
    probe = REPO_ROOT / UI_TEST_REL / PROBE_NAME
    assert not probe.exists(), f"{probe} 已存在（上一次探针没删掉）"
    probe.write_text(probe_source, encoding="utf-8", newline="\n")
    try:
        pipe.done = subprocess.run([node, str(vitest), "run", "packages/ui/test/" + PROBE_NAME], cwd=str(REPO_ROOT / "ts"),
                                   capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=900)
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
        problems.append("探针进程退出码 " + str(pipe.done.returncode) + "，输出尾巴：\n"
                        + (pipe.done.stdout + "\n" + pipe.done.stderr)[-3000:])
    return problems


def test_s08_validate_and_argv_behavior(pipeline):
    """S08 / D01、D02、D03（探针）：validateWriteArgs("hub.reply", …) 的每一类不合格回固定提示（task 七种、reply_to 五种、text 九种——含
    2000 码点按码点算、C0 只许 \\t\\n\\r、DEL、孤立代理项——decision 三种、rework 五种、carry 与 facts_checked、缺必填键三种），提示不回显
    请求里的值；合法的取值都放行（含 1999 个 BMP 加 1 个非 BMP、恰好 2000 码点、七个阶段）；buildWriteArgv 逐项与次序（--decision /
    --no-decision 是不取值的开关、--rework= 在最后），--body-b64 是标准 base64（期望值在 Python 里另算，含非 ASCII 与非 BMP、带 = 补齐）。"""
    problems = _probe_problems(pipeline, "validate:", 50) + _probe_problems(pipeline, "argv:", 8)
    fail_if(problems, "校验与 argv（S08）")


def test_s09_routes_behavior(pipeline):
    """S09 / D05、D06、D07（探针，自带替身内核）：预览 200、43 位确认号、data.preview 没有 state 键、令牌与令牌段不出现在三份正文里、
    8 个键合格值原样放行而敏感键 api_key 遮成 <redacted>、预览 argv 是基础 argv 加 --dry-run --json；每一类 400 都不起子进程；
    执行 argv = 基础 argv + --json + --expect-state=<令牌>（没有 --yes），data 恒为 null、output 有内核 --json 的行、操作记 succeeded；
    decision 三种写法与 rework 的次序；路径参数压过正文、换了参数 409 参数不符；缺号 / 用第二次 / 过期三种 409；退出 4 → 409 且操作记
    stale；坏令牌与 action 不同 → 500 不发号；旧 action 不认 hub 形状的令牌；内核退出 2 → 200、ok 为假、messages 是内核原文。"""
    problems = _probe_problems(pipeline, "route:", 45)
    fail_if(problems, "预览与执行（S09）")


def test_s10_allow_behavior(pipeline):
    """S10 / D08（探针）：allowSha256_12 只收 12 位小写十六进制的字符串（null、数字、大写、11 位、13 位都不收）；一份合法的预览过
    PREVIEW_ALLOW 之后 8 个键与布尔、整数原样放行，越界的值（from / to / type 不在枚举里、task_id 是小写 id、in_reply_to 是 none、
    rework 是 JEV 的阶段、carry 不是 null、sha256_12 大写或 null）遮成 <redacted>。"""
    problems = _probe_problems(pipeline, "allow:", 25)
    fail_if(problems, "白名单（S10）")
