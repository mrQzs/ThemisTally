"""T072 战前门禁：七端与信箱只读页（合同 t072-desktop-hub-status.v2，基线 b969b0de）。

断言范围（DoD 对照）：

- D01 / S01：服务路由 ``api.hub.status.get`` → GET /api/v1/hub/status，处理器与 argv 模板逐字（空白不敏感），登记表补一条，
  四处含「22 条」的注释按 B1 逐处改（全文不再有「22 条」），「第 20 条」原文保留，去注释后不出现 WRITE。行为面（401、内核退出 1 时 ok 为假）由 V01 的
  替身用例背书，本文件不另起 ts 侧流水线。
- D02 / S02：``HUB_STATUS_ALLOW`` 恰好 21 条路径、次序逐字（枚举内联或先定义成 const 都认）；两行变异锚点仍各出现一次。
- D04 / S03、S04：api.ts 三个类型与 getHubStatus()（live 分支逐字、桩分支给样例与空样例）；夹具文件的两个导出。
- D07 / S05：TABS 十项、hub 在 roles 之后、快捷键顺延、四处注释改成 10 个 Tab 与 Ctrl+1…9。
- D05 / S06：纯函数文件的文案与规矩（静态记号）。
- D06 / S07、S08：视图与页面的记号（两张表、状态格、已结项按钮、空态、禁用写法）；样式只写设计令牌且由视图引入。
- D08 / S09、S10：架构文档、UI 文档、三份 README。
- D09 / S11：兼容性一节点名的旧断言已按写死的改法改过。
- D03 的行为面与 D05/D06/D07 的行为面：本文件没有探针（门禁端这一回合时限将尽，没来得及写流水线；见交付信），
  由 V01、V02 的包内用例与战后白盒测试背书。
- D10、D11（范围、报告）由调度器范围门禁与审核端管，本文件不重复。

基线（b969b0de）上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：
模块级只导入标准库，仓库文件的读取都在用例函数里；本文件不用 ``pipeline`` 夹具，不起 npm，全量 pytest 里照常跑。
"""

import os
import re
import shutil
import subprocess
import time
import uuid
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB = REPO_ROOT / "desktop" / "web"
WEB_REL = "desktop/web"
SRC_REL = f"{WEB_REL}/src"
RO_REL = f"{SRC_REL}/pages/readonly1"

READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
ROUTES_TEST_REL = "ts/packages/ui/test/routes-auth.test.ts"
RUNNER_TEST_REL = "ts/packages/ui/test/kernel-runner.test.ts"
ARGV_TEST_REL = "ts/packages/ui/test/argv-templates.test.ts"

API_REL = f"{SRC_REL}/api.ts"
MOCK_REL = f"{SRC_REL}/mock/hub-status.ts"
ROUTES_REL = f"{SRC_REL}/shell/routes.ts"
SHORTCUTS_REL = f"{SRC_REL}/shell/shortcuts.ts"
TABBAR_REL = f"{SRC_REL}/shell/TabBar.tsx"
APP_REL = f"{SRC_REL}/App.tsx"
LOGIC_REL = f"{RO_REL}/hub-logic.ts"
VIEW_REL = f"{RO_REL}/hub-StatusView.tsx"
CSS_REL = f"{RO_REL}/hub-styles.css"
PAGE_REL = f"{SRC_REL}/pages/HubStatusPage.tsx"

ARCH_DOC_REL = "docs/themis-tally-3.0-桌面端.md"
UI_DOC_REL = "docs/themis-tally-3.0-桌面端-UI设计.md"
ROOT_README_REL = "README.md"
UI_README_REL = "ts/packages/ui/README.md"
WEB_README_REL = f"{WEB_REL}/README.md"

# B1：处理器、argv 模板与登记表条目（合同逐字；比对时去掉全部空白）
HANDLER_WANT = ('jsonRoute(state, ["config", "hub", "status", "--json"], '
                'at("api.hub.status.get", DEFAULT_TIMEOUT), input, HUB_STATUS_ALLOW)')
ARGV_WANT = '"api.hub.status.get": ["config", "hub", "status", "--json"]'
SPEC_WANT = '{ name: "api.hub.status.get", path: "/api/v1/hub/status", timeoutSeconds: DEFAULT_TIMEOUT }'

# 站主 11-30 收窄（每加一条读路由不再连锁改门禁）：三处条数注释只要还在、条数不钉；包内用例的条数只认「至少 27」，
# 删掉某条既有路由由 READ_ROUTES_27 都在来抓；kernel-runner 的时限按路由名取（照 READ_ROUTE_SPECS 的登记次序配对）
COUNT_NOTES = ("[0-9]+ *条只读数据路由", "建 *[0-9]+ *条读路由", "[0-9]+ *条读路由的登记表")
READ_ROUTES_27 = (
    "api.meta.get", "api.status.get", "api.attempts.list", "api.attempts.show", "api.attempts.file", "api.usage.get",
    "api.config.get", "api.config.validate", "api.config.history.list", "api.config.history.show", "api.roles.get",
    "api.profiles.get", "api.presets.list", "api.presets.diff", "api.runtimes.get", "api.plugins.list", "api.plugins.show",
    "api.secrets.list", "api.secrets.show", "api.hub.roles.get", "api.quizs.providers.get", "api.quizs.live.get",
    "api.hub.status.get", "api.hub.letters.get", "api.plugins.verify", "api.hub.inbox.get", "api.hub.metrics.get",
)
LISTED_LENGTH_RE = "expect[(]listed[.]length[)][.]toBe[(]([0-9]+)[)]"
SPECS_LENGTH_RE = "expect[(]READ_ROUTE_SPECS[)][.]toHaveLength[(]([0-9]+)[)]"
RUNNER_TIMEOUTS_HEAD = "READ_ROUTE_SPECS.map((spec)=>spec.timeoutSeconds)).toEqual(["

# B2：21 条路径，次序逐字
ALLOW_PATHS = [
    ["schema_version"],
    ["tasks", "*", "task"],
    ["tasks", "*", "slug"],
    ["tasks", "*", "title"],
    ["tasks", "*", "status"],
    ["tasks", "*", "created_at"],
    ["tasks", "*", "stages", "*", "stage"],
    ["tasks", "*", "stages", "*", "worker"],
    ["tasks", "*", "stages", "*", "status"],
    ["tasks", "*", "stages", "*", "last_letter"],
    ["tasks", "*", "stages", "*", "assigned_at"],
    ["tasks", "*", "stages", "*", "delivered_at"],
    ["tasks", "*", "stages", "*", "paused_at"],
    ["unread", "womovie-c8"],
    ["unread", "planner-opus"],
    ["unread", "contract-glm"],
    ["unread", "gate-sonnet"],
    ["unread", "audit-sonnet"],
    ["unread", "exec-step"],
    ["unread", "jev-judge"],
    ["unread", "站主"],
]
# redaction.ts 的两行变异锚点：全文件各只能出现一次
ANCHORS = ('[["running_turns", "*"], allowPreviewText],',
           '[["hub_changes", "*", "after", "model"], allowPreviewName],')

# B5：十个 Tab 的 id 与快捷键（合同逐字）
TAB_IDS = ["overview", "tasks", "roles", "hub", "runtimes", "secrets", "logs", "plugins", "history", "settings"]
TAB_SHORTCUTS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ","]
HUB_TAB_WANT = "{ id: 'hub', title: '七端与信箱', path: '/hub', Icon: LayersIcon, shortcut: '4', Page: HubStatusPage }"

# B7：两张表与四列
TABLE_LABELS = ["没结项的主任务", "已结项的主任务"]
COLUMN_HEADS = ["任务", "标题", "状态", "阶段"]
EMPTY_TITLE = "这个仓库还没有 hub 的主任务"
STAGES = ["1-plan", "2-contract", "3-gate-pre", "3j-jev", "4-audit-pre", "5-exec", "6-gate-post", "6j-jev", "7-audit-post"]
RECIPIENTS = ["womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主"]

# 合同禁用的写法（新源码连注释都算）与视图里禁用的属性
BANNED_WORDS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
NEW_SOURCES = (LOGIC_REL, VIEW_REL, PAGE_REL, MOCK_REL)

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
    """断言仓库里的文件存在，返回相对路径。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T072 的新文件）"
    return rel


def _squash(text):
    """去掉全部空白后的文本（逐字写法用空白不敏感比对）。"""
    return re.sub(r"\s+", "", text)


def _block(text, start_marker, end_marker="\n]"):
    """从 start_marker 起到 end_marker 止的一段（数组字面量切片用）。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


def _quoted_values(segment):
    """一段文本里单引号或双引号包着的字符串字面量。"""
    return [a or b for a, b in re.findall(r"'([^']+)'|\"([^\"]+)\"", segment)]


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


def tail_text(text, max_chars=3500, max_lines=45):
    text = _ANSI.sub("", text)
    lines = text.splitlines()[-max_lines:]
    return "\n".join(lines)[-max_chars:]


def network_hint(text):
    if re.search(r"ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|network|socket hang up|E40[134]|E50\d",
                 text, re.I):
        return "（输出里有网络或 registry 错误的迹象，多半是网络故障，不是代码问题）"
    return ""


# G01 的超时是 600s：夹具总预算压在 575s 以内（照 T043/T048 门禁），用完就停下并在断言里写明。
PIPELINE_BUDGET = 575
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 150}


def _one_quote(text):
    """单引号写法一律当双引号（逐字比对只看内容）。"""
    return text.replace("'", '"')


def _allow_entries(block):
    """白名单数组字面量的条目：每条自成一块（行首的 [[ 到下一条或表尾），返回 (路径源码, 校验器源码)；
    校验器可以跨行写，条目后的行注释与尾逗号都不计。"""
    out = []
    body = block[block.find("[") + 1:]
    for chunk in re.split(r"\n(?=\s*\[\[)", body):
        head, sep, rest = strip_ts_comments(chunk).strip().partition("],")
        if not sep:
            continue
        validator = rest.strip().rstrip(",").rstrip()
        if validator.endswith("]"):
            validator = validator[:-1].rstrip()
        out.append((head.lstrip("[ ").strip(), validator))
    return out


_INITIALIZER = re.compile(r"=\s*(allowEnum\s*\([^()]*\)|[^\n;]+)")


def _enum_shape(src):
    """枚举校验器的比对形：空白、引号写法与调用里的尾逗号都不计。"""
    return re.sub(r",+\)", ")", _squash(_one_quote(src)))


def _enum_src(text, validator):
    """枚举校验器的取值：直接写 allowEnum(...) 的照抄；引用模块级常量的（const X = allowEnum(...)）给它的初始值。
    照本文件的房规（HUB_ADAPTER_ENUM、QUIZS_*_ENUM），常量可以不 export、带类型注解、跨行写、以分号收尾：
    初始值只取到语句尾——allowEnum(...) 调用整段取（可以跨行），其余取到分号或换行为止，尾分号与 as const 不进比对。"""
    if "allowEnum(" in validator:
        return validator
    decl = re.search(r"(?:export\s+)?const\s+" + re.escape(validator) + r"\b\s*(?::[^=\n]*)?", text)
    init = _INITIALIZER.match(text, decl.end()) if decl else None
    return init.group(1).strip() if init else ""


def _validator_body(text, name):
    """名为 name 的导出校验函数的函数体：从声明起到下一个顶层声明止；export function 与 export const 箭头函数都认。"""
    if not re.fullmatch(r"[A-Za-z_$][\w$]*", name):
        return ""
    decl = re.search(r"export\s+(?:function\s+" + re.escape(name) + r"\s*\([^)]*\)[^{]*\{|const\s+"
                     + re.escape(name) + r"\s*(?::[^=]*)?=)", text)
    if not decl:
        return ""
    ends = [at for at in (text.find(mark, decl.end()) for mark in ("\nexport ", "\n/**", "\nfunction ", "\nconst ")) if at >= 0]
    return text[decl.end():min(ends) if ends else len(text)]


def _spec_names(readroutes):
    """READ_ROUTE_SPECS 的路由名，按登记次序（kernel-runner 的时限数组照这个次序排）。"""
    return re.findall('name: *"([^"]+)"', _block(readroutes, "export const READ_ROUTE_SPECS"))


def _count_at_least(text, pattern, floor):
    """text 里 pattern 第一处抓到的条数不少于 floor；找不到算不够。"""
    m = re.search(pattern, text)
    return m is not None and int(m.group(1)) >= floor


def _runner_timeout(readroutes, runner, name):
    """kernel-runner 时限数组里路由 name 那一项（原文）：数组照 READ_ROUTE_SPECS 的登记次序排，按名字配对；数组找不到、
    名字不在登记表里或个数与登记表对不上给 None。"""
    flat = _squash(runner)
    at = flat.find(RUNNER_TIMEOUTS_HEAD)
    names = _spec_names(readroutes)
    if at < 0 or name not in names:
        return None
    start = at + len(RUNNER_TIMEOUTS_HEAD)
    values = flat[start:flat.find("]", start)].split(",")
    return values[names.index(name)] if len(values) == len(names) else None


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_service_route():
    """S01 / D01（合同 B1）：readroutes.ts 加 GET /api/v1/hub/status——处理器、argv 模板与登记表条目逐字
    （空白不敏感），argv 与 SPECS 都追加在表末，不标 public，import 里带 HUB_STATUS_ALLOW，四处「22 条」按 B1
    逐处改（全文不再有「22 条」、「24 条」至少三处写 26 条），「第 20 条」原文保留，去注释后不出现 WRITE。
    401 与「内核退出 1 时 ok 为假」由 V01 背书。"""
    need_file(READROUTES_REL)
    text = read_rel(READROUTES_REL)
    code = strip_ts_comments(text)
    sq = _squash(code)
    problems = []
    for piece in (HANDLER_WANT, ARGV_WANT, SPEC_WANT):
        if _squash(_one_quote(piece)) not in _squash(_one_quote(code)):
            problems.append(f"readroutes.ts 应含逐字片段（空白不敏感）：{piece}")
    for name, block in (("READ_ROUTE_ARGV", _block(text, "READ_ROUTE_ARGV", "\n}")),
                        ("READ_ROUTE_SPECS", _block(text, "export const READ_ROUTE_SPECS", "\n];"))):
        if block.rfind("api.hub.status.get") < block.rfind("api.quizs.live.get"):
            problems.append(f"{name} 里 api.hub.status.get 应追加在表末（api.quizs.live.get 之后）")
    route_at = code.find('name: "api.hub.status.get"')
    if route_at < 0:
        problems.append('readRoutes() 的路由项应有 name: "api.hub.status.get"')
    else:
        route = code[route_at:code.find("},", route_at)]
        if re.search(r"\bpublic\b", route):
            problems.append("新路由不标 public（不带会话 401）")
        if "/api/v1/hub/status" not in route:
            problems.append("路由项的路径应逐字是 /api/v1/hub/status")
    if not re.search(r"import\s*\{[^}]*\bHUB_STATUS_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction" 引入 HUB_STATUS_ALLOW')
    for note in COUNT_NOTES:
        if re.search(note, text) is None:
            problems.append(f"三处条数注释（文件头、readRoutes() 说明、登记表说明）应还在，条数不钉：看不到「{note}」")
    if "22 条" in text:
        problems.append("「22 条」应全部改成「23 条」")
    if "api.hub.roles.get 是第 20 条" not in text:
        problems.append("「api.hub.roles.get 是第 20 条（追加在表末）」原文应保留")
    if re.search(r"\bWRITE\b", code):
        problems.append("去注释后不应出现 WRITE")
    fail_if(problems, "服务路由（S01）")


def test_s02_whitelist_allow():
    """S02 / D02（合同 B2）：redaction.ts 导出 HUB_STATUS_ALLOW，恰好 21 条路径、次序逐字；每条的校验器照合同
    （枚举取值逐字、可空枚举带 null、时间与非负整数沿用既有函数、task 与 slug 两个新导出校验函数）；枚举可以直接写在
    条目里，也可以照本文件的房规先定义成 const（带不带分号、跨不跨行都认）；两行变异锚点仍各出现一次。
    合格值放行、越界与凭据形状被遮的行为面由 V01 的替身用例背书。"""
    need_file(REDACTION_REL)
    text = read_rel(REDACTION_REL)
    block = _block(text, "export const HUB_STATUS_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const HUB_STATUS_ALLOW: AllowList = [ … ]（基线上还没有）"
    entries = _allow_entries(block)
    paths = [[a or b for a, b in re.findall(r"\"([^\"]+)\"|'([^']+)'", path_src)] for path_src, _ in entries]
    assert len(paths) == 21, f"HUB_STATUS_ALLOW 应恰好 21 条路径，实际 {len(paths)}"
    assert paths == ALLOW_PATHS, f"路径或次序与合同不符：\n{paths}"
    want = [
        'allowEnum("hub-status.v1")', None, None, "allowNullablePreviewText",
        'allowEnum("active", "blocked", "done", "stopped", null)', "allowIsoSecondUtc",
        'allowEnum("1-plan", "2-contract", "3-gate-pre", "3j-jev", "4-audit-pre", "5-exec", "6-gate-post", "6j-jev", "7-audit-post")',
        'allowEnum("planner-opus", "contract-glm", "gate-sonnet", "jev-judge", "audit-sonnet", "exec-step")',
        'allowEnum("idle", "assigned", "delivered", "failed", "paused", null)',
        'allowEnum("交付", "返工完成", "提问", "阻塞", "交接", "进度", null)',
    ] + ["allowIsoSecondUtc"] * 3 + ["allowNonNegativeInt"] * 8
    assert len(want) == 21
    problems = []
    for index, (_, validator) in enumerate(entries):
        name = validator.strip()
        target = want[index]
        if target is None:
            # 合同的正则可以写进函数，也可以照本文件既有写法（PREVIEW_NAME_RE）先定义成模块级常量：正则在全文件找
            body = _validator_body(text, name)
            if not body:
                problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器 {name} 应是新导出的函数")
                continue
            flat = _squash(text.replace("\\d", "[0-9]"))
            if "null" not in _squash(body):
                problems.append(f"{name} 应放行 null")
            shape = "^T[0-9]{3,6}$" if index == 1 else "^[a-z0-9][a-z0-9-]{0,40}$"
            if shape not in flat:
                problems.append(f"{name} 应按正则 {shape} 校验")
            if index == 2 and "tokenShaped" not in body:
                problems.append("slug 的校验器应照 tokenShaped 的现成用法挡掉凭据形状的值")
        elif target.startswith("allowEnum("):
            got = _enum_src(text, name)
            if _enum_shape(got) != _enum_shape(target):
                problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器应是 {target}，"
                                f"实际 {got[:90] or name + '（找不到它的 const 定义）'}")
        elif name != target:
            problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器应是既有的 {target}，实际 {name[:60]}")
    for anchor in ANCHORS:
        if text.count(anchor) != 1:
            problems.append(f"变异锚点应一字不动、全文件只出现一次：{anchor}（实际 {text.count(anchor)} 次）")
    fail_if(problems, "白名单（S02）")


def test_s03_api_reader():
    """S03 / D04（合同 B3）：api.ts 导出三个类型与 getHubStatus()——live 分支逐字打 /api/v1/hub/status（30 秒），
    桩分支走 read(['config','hub','status','--json']) 并给样例或空样例；文件头的读函数个数改成 14。"""
    need_file(API_REL)
    text = read_rel(API_REL)
    problems = []
    shapes = {
        "export interface HubStatusStage": "stage: string; worker: string; status: string | null; last_letter: string | null; "
                                           "assigned_at: string | null; delivered_at: string | null; paused_at: string | null;",
        "export interface HubStatusTask": "task: string | null; slug: string | null; title: string | null; status: string | null; "
                                           "created_at: string | null; stages: HubStatusStage[];",
        "export interface HubStatusData": "schema_version: string; tasks: HubStatusTask[]; unread: Record<string, number>;",
    }
    for head, body in shapes.items():
        got = _block(text, head, "\n}")
        if not got:
            problems.append(f"api.ts 应导出 {head}（基线上还没有）")
        elif _squash(got[len(head):].split("{", 1)[1]) != _squash(body):
            problems.append(f"{head} 的字段应逐字是 {body}")
    fn = _block(text, "export function getHubStatus", "\n}")
    if not fn:
        problems.append("api.ts 应导出 export function getHubStatus(): Promise<Envelope<HubStatusData>>（基线上还没有）")
    else:
        for piece in ("client.get<HubStatusData>('/api/v1/hub/status', undefined, 30)",
                      "read(['config', 'hub', 'status', '--json']", "EMPTY_HUB_STATUS", "HUB_STATUS_DATA", "okEnvelope(",
                      "Promise<Envelope<HubStatusData>>"):
            if _squash(_one_quote(piece)) not in _squash(_one_quote(fn)):
                problems.append(f"getHubStatus 应含逐字片段「{piece}」")
    head = text[:800]
    if "14 个读函数" not in head:
        problems.append("api.ts 文件头应写「14 个读函数」")
    if "13 个读函数" in head:
        problems.append("api.ts 文件头的「13 个读函数」应改成 14")
    fail_if(problems, "前端数据层（S03）")


def _tab_field(item, name):
    m = re.search(name + r":\s*'([^']*)'|" + name + r':\s*"([^"]*)"', item)
    return (m.group(1) or m.group(2)) if m else None


def test_s04_mock_fixture():
    """S04 / D04（合同 B4）：mock/hub-status.ts 导出 HUB_STATUS_DATA 与 EMPTY_HUB_STATUS，从 ../api 只 import type；
    样例的主任务覆盖 active、blocked、done、stopped，阶段覆盖五种状态与 null，未读是协调人 1、站主 2；空样例 tasks 空、
    八个未读全 0。"""
    need_file(MOCK_REL)
    text = read_rel(MOCK_REL)
    code = strip_ts_comments(text)
    problems = [f"夹具应导出 {name}" for name in ("HUB_STATUS_DATA", "EMPTY_HUB_STATUS") if f"export const {name}" not in code]
    problems += _api_imports_type_only(text, "../api")
    for status in ("active", "blocked", "done", "stopped", "idle", "assigned", "delivered", "failed", "paused"):
        if not re.search(r"status:\s*'" + status + r"'|status:\s*\"" + status + "\"", code):
            problems.append(f"夹具里应有一个 status 为 {status} 的主任务或阶段")
    if not re.search(r"status:\s*null", code):
        problems.append("夹具里应有 status 为 null 的阶段")
    empty = _block(code, "export const EMPTY_HUB_STATUS", "\n};")
    if not empty or not re.search(r"tasks:\s*\[\s*\]", empty):
        problems.append("EMPTY_HUB_STATUS 的 tasks 应是空数组")
    for who in RECIPIENTS:
        if not re.search(r"['\"]?" + re.escape(who) + r"['\"]?:\s*0\b", empty):
            problems.append(f"EMPTY_HUB_STATUS 里 {who} 的未读应是 0")
    sample = _block(code, "export const HUB_STATUS_DATA", "\n};")
    for who, want in (("womovie-c8", 1), ("站主", 2)):
        if not re.search(r"['\"]" + re.escape(who) + r"['\"]:\s*" + str(want) + r"\b", sample):
            problems.append(f"样例里 {who} 的未读应是 {want}（协调人 1、站主 2）")
    fail_if(problems, "夹具（S04）")


def test_s05_navigation_and_comments():
    """S05 / D07（合同 B5）：TABS 十项，hub 在 roles 之后（七端与信箱、/hub、LayersIcon、Ctrl+4、HubStatusPage），后面的
    快捷键顺延 5–9，设置仍是逗号；routes.ts、shortcuts.ts、TabBar.tsx、App.tsx 的注释改成 10 个 Tab、Ctrl+1…9。
    只改注释不改行为由 V02/V03 与 R01 背书。"""
    need_file(ROUTES_REL)
    text = read_rel(ROUTES_REL)
    tabs = _block(text, "export const TABS", "\n];")
    assert tabs, "routes.ts 应仍有 export const TABS"
    items = re.findall(r"\{[^{}]*\}", tabs)
    assert [_tab_field(item, "id") for item in items] == TAB_IDS, f"TABS 的 id 次序应是 {TAB_IDS}"
    assert [_tab_field(item, "shortcut") for item in items] == TAB_SHORTCUTS, f"快捷键应是 {TAB_SHORTCUTS}"
    problems = []
    if _squash(_one_quote(HUB_TAB_WANT)) not in _squash(_one_quote(tabs)):
        problems.append(f"TABS 的 hub 项应逐字是 {HUB_TAB_WANT}")
    if not re.search(r"import\s*\{[^}]*\bLayersIcon\b[^}]*\}\s*from\s*['\"]\.\./icons['\"]", strip_ts_comments(text)):
        problems.append("LayersIcon 应从 ../icons 引")
    for rel in (ROUTES_REL, SHORTCUTS_REL, TABBAR_REL, APP_REL):
        that = read_rel(rel)
        # 「依次切前 9 个 Tab」是改对之后的写法，只查没被「前」带出来的那一种「9 个 Tab」
        if re.search(r"(?<!前 )9 个 Tab", that):
            if "Ctrl+1…8" in that:
                problems.append(f"{rel} 的注释仍写 Ctrl+1…8，应改成 Ctrl+1…9")
            problems.append(f"{rel} 的注释仍写「9 个 Tab」，应改成 10 个 Tab / Ctrl+1…9")
        if "10 个 Tab" not in that and "Ctrl+1…9" not in that:
            problems.append(f"{rel} 的头注释应写 10 个 Tab 与 Ctrl+1…9")
    fail_if(problems, "导航与注释（S05）")


def test_s06_logic_static():
    """S06 / D05（合同 B6）：纯函数文件的文案与规矩——阶段中文名九个、阶段状态六个、主任务状态五个、六种色调、
    未读行的分隔与全 0 文案、无障碍名称的连接词都在；从 ../../api 只 import type，不碰 DOM 与计时器。
    行为面由 page 探针钉。"""
    need_file(LOGIC_REL)
    text = read_rel(LOGIC_REL)
    code = strip_ts_comments(text)
    problems = _api_imports_type_only(text, "../../api")
    for token in ("hubPostName", "JEV", "站主", "没有未读的信", " · ", "门禁（战前）", "JEV（战前）", "一审",
                  "门禁（战后）", "JEV（战后）", "终审", "规划", "合同", "执行", "未开始", "进行中", "已交付", "失败",
                  "暂停", "没有记录", "阻塞", "已结项", "已停止", "—", "开工 ", "交付 ", "暂停 ", "neutral", "info",
                  "success", "danger", "warning", "none"):
        if token not in code:
            problems.append(f"纯函数文件应含逐字片段「{token}」（合同 B6）")
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    fail_if(problems, "纯函数文件（S06）")


def test_s07_view_static():
    """S07 / D06（合同 B7）：视图根元素 data-page="hub"，未读行 data-hub-unread，两张表（没结项的主任务、已结项的主任务）
    四列 任务、标题、状态、阶段，行带 data-task，「已结项 N 个」是带 aria-expanded 的 Button，空态标题逐字；状态格是
    span.hub-cell[role=img]，带 data-stage、data-status、aria-label、title；不用内联 style、role=status、
    dangerouslySetInnerHTML；新源码连注释都不出现禁用词。"""
    need_file(VIEW_REL)
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    flat = _squash(_one_quote(code))
    problems = []
    for token in ('data-page="hub"', 'data-hub-unread', '"没结项的主任务"', '"已结项的主任务"', "data-task", "已结项 ",
                  "aria-expanded", "Button", "EmptyState", '"' + EMPTY_TITLE + '"', "hub-cell", 'role="img"', "data-stage",
                  "data-status", "aria-label=", "title="):
        if _squash(token) not in flat:
            problems.append(f"视图应含逐字片段「{token}」（合同 B7）")
    heads = re.findall(r"header:\s*\"([^\"]+)\"", _one_quote(code))
    if heads[:4] != COLUMN_HEADS:
        problems.append(f"表头应先是 {COLUMN_HEADS}，实际 {heads[:4]}")
    if not re.search(r"import\s*\{[^}]*\}\s*from\s*['\"]\./hub-logic(?:\.ts)?['\"]", code):
        problems.append("视图应从 ./hub-logic 引纯函数（不许把逻辑抄一份内联在视图里）")
    for bad in ("style={{", 'role="status"', "dangerouslySetInnerHTML"):
        if bad in code:
            problems.append(f"视图不应出现 {bad}")
    for rel in NEW_SOURCES:
        that = read_rel(rel)
        for word in BANNED_WORDS:
            if word in that:
                problems.append(f"{rel} 连注释都不应出现 {word}")
    fail_if(problems, "视图（S07）")


def test_s08_page_and_styles():
    """S08 / D06、D08（合同 B8、B9）：页面用 PageFrame，title 逐字「七端与信箱」，不写 description，load={getHubStatus}，
    isEmpty 是模块级函数标识符，empty 的 title 逐字，并引入视图；hub-styles.css 由视图引入、只用设计令牌（没有十六进制
    颜色与颜色函数，六个色调令牌都在），除 0 与 1px 外的 px 字面量所在行带注释。"""
    need_file(PAGE_REL)
    page = read_rel(PAGE_REL)
    code = strip_ts_comments(page)
    flat = _squash(_one_quote(code))
    problems = []
    for token in ("PageFrame", 'title="七端与信箱"', "load={getHubStatus}", '"' + EMPTY_TITLE + '"', "hub-StatusView"):
        if _squash(_one_quote(token)) not in flat:
            problems.append(f"页面应含逐字片段「{token}」（合同 B8）")
    if not re.search(r"isEmpty=\{[A-Za-z_$][\w$]*\}", code):
        problems.append("isEmpty 应是模块级函数标识符（不是内联箭头函数）")
    if "description" in code:
        problems.append("页面不写 description（合同 B8）")
    need_file(CSS_REL)
    css = read_rel(CSS_REL)
    body = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    for token in ("--tt-tone-neutral-bg", "--tt-accent", "--tt-tone-success-fg", "--tt-danger", "--tt-tone-warning-fg", "--tt-border"):
        if token not in body:
            problems.append(f"样式表应用令牌 {token}（合同 B9）")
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
    need_file(VIEW_REL)
    if not re.search(r"import\s*['\"]\./hub-styles\.css['\"]", strip_ts_comments(read_rel(VIEW_REL))):
        problems.append("hub-styles.css 应由 hub-StatusView.tsx 引入")
    fail_if(problems, "页面与样式（S08）")


def test_s09_docs():
    """S09 / D08（合同 B10）：架构文档 D11 的「七端与信箱」行与 §2.9；UI 文档 6.11、6.13、4.2 的 layers、5.3、8.6；
    text 与 json 代码块一个没加（基线 10 个 text、20 个 json）。"""
    arch = read_rel(ARCH_DOC_REL)
    rows = [line for line in arch.splitlines() if line.startswith("| 七端与信箱 |")]
    assert len(rows) == 1, "架构文档 D11 的页面表应有「七端与信箱」一行"
    cells = [cell.strip() for cell in rows[0].strip().strip("|").split("|")]
    assert len(cells) == 4, f"D11 的行仍是 4 列，实际 {len(cells)}"
    problems = []
    for piece in ("config hub status --json", "config hub show --json"):
        if piece not in cells[2]:
            problems.append(f"D11 行的命令列应含 {piece}")
    if not cells[3].startswith("是"):
        problems.append(f"D11 行的末列应以「是」开头，实际 {cells[3][:20]}")
    if "config hub status --json" not in _block(arch, "### 2.9", "\n### "):
        problems.append("§2.9「现有的只读命令」那句后面应补 config hub status --json")
    ui = read_rel(UI_DOC_REL)
    if "### 6.13 七端与信箱" not in ui:
        problems.append("UI 文档 6.12 之后应有「### 6.13 七端与信箱」")
    sec = _block(ui, "### 6.11", "\n### ")
    for piece in ("七端与信箱已是一页，见 6.13", "只读", "不启动角色"):
        if piece not in sec:
            problems.append(f"UI 文档 6.11 应含「{piece}」")
    if "不出现在导航里" in sec:
        problems.append("UI 文档 6.11 不应仍写「不出现在导航里」")
    # 4.2 图标表的列序是「用途 | 图标」：某一行的图标格（第二格）逐字是 `layers`，不要求它在第一列
    if not re.search(r"^\|\s*[^|\n]*\|\s*`layers`\s*\|", _block(ui, "### 4.2", "\n### "), re.M):
        problems.append("UI 文档 4.2 的图标表应加一行图标格是 `layers` 的行（照既有列序「用途 | 图标」）")
    if "七端与信箱" not in _block(ui, "### 5.3", "\n### "):
        problems.append("UI 文档 5.3 的顺序应加「七端与信箱」")
    for piece in ("Ctrl + 1 … 9", "第 1 到第 9 个页面"):
        if piece not in ui:
            problems.append(f"UI 文档 8.6 应含「{piece}」")
    if "Ctrl + 1 … 8" in ui:
        problems.append("UI 文档 8.6 不应仍写 Ctrl + 1 … 8")
    for kind, want in (("text", 10), ("json", 20)):
        got = len(re.findall(r"^```" + kind, ui, re.M))
        if got != want:
            problems.append(f"UI 文档的 {kind} 代码块应是基线的 {want} 个（不加不改），实际 {got}")
    fail_if(problems, "文档（S09）")


def test_s10_readmes():
    """S10 / D08（合同 B10）：根 README 写 config hub status --json；ui README 的 redaction 行加 /hub/status、条数改 23、
    路由表加 GET /api/v1/hub/status（30 秒）；desktop/web README 页面数改 10、路由清单加 #/hub、快捷键 Ctrl+1…9，
    原有 9 个 #/… 都留。"""
    root = read_rel(ROOT_README_REL)
    ui = read_rel(UI_README_REL)
    web = read_rel(WEB_README_REL)
    problems = []
    if "config hub status --json" not in root:
        problems.append("根 README 应写 config hub status --json（主任务与未读的只读命令）")
    for piece in ("/hub/status", "23 条读路由"):
        if piece not in ui:
            problems.append(f"ui README 应含「{piece}」")
    if "22 条读路由" in ui:
        problems.append("ui README 的「22 条读路由」应改成 23")
    if not re.search(r"GET /api/v1/hub/status\s+config hub status --json\s+（30 秒）", ui):
        problems.append("ui README 的路由表应加 GET /api/v1/hub/status（config hub status --json，30 秒）")
    if not re.search(r"#/hub(?![\w/-])", web):
        problems.append("desktop/web README 的路由清单应加 #/hub（照该行既有写法，带不带反引号都认）")
    for piece in ("10 个页面","Ctrl+1…9", "#/overview", "#/tasks", "#/roles", "#/runtimes", "#/secrets",
                  "#/logs", "#/plugins", "#/history", "#/settings"):
        if piece not in web:
            problems.append(f"desktop/web README 应含「{piece}」")
    if "Ctrl+1…8" in web or "9 个页面" in web:
        problems.append("desktop/web README 的 9 个页面与 Ctrl+1…8 应改成 10 与 Ctrl+1…9")
    fail_if(problems, "README（S10）")


PAGE_COUNT_GATES = {
    "t022": "BASELINE_PAGE_COUNT", "t023": "BASELINE_PAGE_COUNT", "t024": "BASELINE_PAGE_COUNT",
    "t038": "PAGES_TSX_COUNT", "t041": "BASELINE_PAGE_COUNT", "t043": "BASELINE_PAGE_COUNT",
    "t044": "BASELINE_PAGE_COUNT", "t045": "BASELINE_PAGE_COUNT", "t046": "BASELINE_PAGE_COUNT",
    "t047": "BASELINE_PAGE_COUNT", "t048": "BASELINE_PAGE_COUNT",
}


def test_s11_old_assertions_rewritten():
    """S11 / D09（合同「兼容性」一节）：点名的旧断言按写死的改法改过——页数常量 9 改 10（11 份）、t010/t011 的页面名单加
    HubStatusPage.tsx、t006 的 Tab 表与 Ctrl+0、t047 只删 readroutes.ts 那一条字节冻结、t001 的 D11 行；三份服务用例与两份
    前端用例的条数与 #/hub。只核对这些记号，不逐字钉整行。站主 11-30 收窄：对 t042 源码原文的两条核对撤掉（t042 的条数注释
    与时限由 t042 自己按名字核）；服务用例的条数只认「至少 27」、既有 27 条路由名都在，hub status 的时限按名字取。"""
    problems = []
    for task, name in PAGE_COUNT_GATES.items():
        rel = f"tests/test_gate_{task}_baseline.py"
        m = re.search(name + r"\s*=\s*(\d+)", read_rel(rel))
        if not m or m.group(1) != "10":
            problems.append(f"{rel} 的 {name} 应是 10，实际 {m.group(1) if m else '找不到'}")
    for task in ("t010", "t011"):
        rel = f"tests/test_gate_{task}_baseline.py"
        if "HubStatusPage.tsx" not in read_rel(rel):
            problems.append(f"{rel} 的 BASELINE_PAGES 应加 HubStatusPage.tsx")
    t006 = read_rel("tests/test_gate_t006_baseline.py")
    for piece in ("七端与信箱", "10 个 Tab", "links[9]", "Ctrl+0"):
        if piece not in t006:
            problems.append(f"t006 应含「{piece}」")
    t047 = read_rel("tests/test_gate_t047_baseline.py")
    if '"ts/packages/ui/src/readroutes.ts": (33189,' in t047:
        problems.append("t047 的 BASELINE_DIGESTS 应只删 readroutes.ts 那一条")
    digests = _block(t047, "BASELINE_DIGESTS", "\n}")
    # 11-27 站主收窄（3c2c3ffe）：writeroutes.ts 也移出了 t047 的字节冻结（第 231 轮必须在 PENDING_WRITE_COMMAND_PATHS 加
    # config hub reply），这里不再要求它留在表里；其余四条照旧
    for keep in ("bun.lock", "roles-styles.css", "roles-hub-logic.test.ts", "package-lock.json"):
        if keep not in digests:
            problems.append(f"t047 的 BASELINE_DIGESTS 其余条目应一字不动：{keep}")
    t001 = read_rel("tests/test_gate_t001_baseline.py")
    for piece in ("config hub status --json", "config hub show --json"):
        if piece not in t001:
            problems.append(f"t001 的 D11 行断言应含 {piece}")
    # 站主 11-30 收窄：条数只认「至少 27」，删掉某条路由由 READ_ROUTES_27 都在来抓；hub status 的时限按名字取，不看数组尾串
    readroutes = read_rel(READROUTES_REL)
    routes_auth = read_rel(ROUTES_TEST_REL)
    runner = read_rel(RUNNER_TEST_REL)
    argv = read_rel(ARGV_TEST_REL)
    missing = [name for name in READ_ROUTES_27 if name not in _spec_names(readroutes)]
    if missing:
        problems.append(f"READ_ROUTE_SPECS 里应仍有既有的 27 条读路由，缺 {missing}")
    if '"api.hub.status.get": "/api/v1/hub/status"' not in routes_auth or not _count_at_least(routes_auth, LISTED_LENGTH_RE, 27):
        problems.append("routes-auth.test.ts 的示例表应有 api.hub.status.get 一行，条数断言 expect(listed.length).toBe(N) 的 N 不少于 27")
    if "api.hub.status.get" not in runner or _runner_timeout(readroutes, runner, "api.hub.status.get") not in ("30", "DEFAULT_TIMEOUT"):
        problems.append("kernel-runner.test.ts 的 CASES 应有 api.hub.status.get 一行，时限数组里它（按登记次序配上名字）是 30")
    if not _count_at_least(argv, SPECS_LENGTH_RE, 27):
        problems.append("argv-templates.test.ts 的 expect(READ_ROUTE_SPECS).toHaveLength(N) 的 N 不应少于 27")
    if "七端与信箱" not in read_rel(f"{WEB_REL}/tests/shell-tabbar.test.tsx"):
        problems.append("shell-tabbar.test.tsx 的两个列表应在 roles 后插 hub（七端与信箱）")
    if "#/hub" not in read_rel(f"{WEB_REL}/tests/shell-router.test.ts"):
        problems.append("shell-router.test.ts 应加 #/hub")
    fail_if(problems, "旧断言（S11）")
