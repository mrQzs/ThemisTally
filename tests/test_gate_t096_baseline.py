# -*- coding: utf-8 -*-
"""T096 战前门禁：决策端（JEV）配置卡（路线图 C6，合同 t096-desktop-decisions-card.v2，基线 eac1903a）

基线上 ``/api/v1/config`` 的 decisions 只过 CONFIG_ALLOW（多出来的键照放、file_dir 被遮成 <redacted>）、前端没有任何地方读
/config、RolesView 里没有「决策端（JEV）」卡。门禁按合同「Behavior contract」钉：

- 服务 · 投影与白名单（``ts/packages/ui/src/redaction.ts``）：``configDecisionsData`` 只留 11 个键、secret 只留 4 个键、
  file_dir 不出现、其它顶层键不动、不就地删键；``CONFIG_ALLOW`` 既有条目照旧、九条追加在后；``allowDecisionModel`` 与
  ``allowDecisionBaseUrl`` 两个导出的校验器。
- 服务 · 接线（``readroutes.ts``）：只改 ``api.config.get`` 的处理器（解析 → 投影 → synthetic → completedResponse，白名单仍是
  CONFIG_ALLOW）；路由名、路径、时限、argv 一字不改。
- 前端：``api.ts`` 的三个类型与 ``getConfig()``；夹具桩 ``mock/config.ts``（只 import type）；纯函数
  ``roles-decisions-logic.ts``（文案逐字）；卡片 ``roles-DecisionsCard.tsx``（十个行标签与次序逐字、凭据四态、配置报错与
  配置读不出、没有按钮链接输入框 pre）；RolesView 只多一条 import 与一行 ``<DecisionsCard />``；两份包内测试在位。

结构：

- 静态断言（``test_s*``，不用流水线）：读源码文本。基线上新文件不存在，失败落在「文件不存在 / 记号不在」这类断言上。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：三份 Vitest 探针——前端两份落在 ``desktop/web/gate-probe/``
  下跑（纯函数探针、卡片探针：直接渲染 DecisionsCard，经 setLiveClientForTests 注入假客户端），服务一份落在
  ``ts/packages/ui/test/`` 下跑（纯函数 + 替身内核打 GET /api/v1/config）。desktop/web 的依赖不在才跑 npm ci；ts 的依赖不在
  不装（合同 Setup S01 必须先跑），探针记成未运行、用例以断言失败报出。候选里没有本片的标记时不调 npm、不起 vitest。

模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。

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
TS = REPO_ROOT / "ts"

REDACTION_REL = "ts/packages/ui/src/redaction.ts"
READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
UI_TEST_REL = "ts/packages/ui/test/config-decisions.test.ts"
API_REL = "desktop/web/src/api.ts"
MOCK_REL = "desktop/web/src/mock/config.ts"
LOGIC_REL = "desktop/web/src/pages/readonly1/roles-decisions-logic.ts"
CARD_REL = "desktop/web/src/pages/readonly1/roles-DecisionsCard.tsx"
VIEW_REL = "desktop/web/src/pages/readonly1/roles-RolesView.tsx"
WEB_TEST_REL = "desktop/web/tests/page-decisions.test.tsx"

# ---- 合同「前端 · 卡片」：标题、行标签与次序（逐字） ----
TITLE = "决策端（JEV）"
ROWS = ("模式", "配置的模式", "未生效的原因", "模型", "端点", "凭据变量", "凭据状态", "时限", "预算", "决策点")
#: 「未生效的原因」只在 reason 是这四个之一时出现
BLOCKING_REASONS = ("marker", "plugin_disabled", "permission_missing", "plugin_missing")
DASH = "—"
DEFAULT_TEXT = "缺省"
NO_POINTS = "无"

# ---- 合同「前端 · 纯函数」：文案逐字 ----
MODE_TEXT = {
    "off": "off · 关闭：不调用决策模型。",
    "shadow": "shadow · 影子：调用并记录，不改输出与退出码。",
    "on": "on · 生效：答案进入提示位置。",
}
REASON_TEXT = {
    "not_configured": "没有配置 decisions，默认关闭。",
    "configured_off": "配置里写的是 off。",
    "configured": "配置里写的就是这个模式。",
    "marker": "存在标记文件 .agent/DECISIONS_OFF，等同关闭。",
    "plugin_disabled": "插件没启用（plugins.enabled 里没有 decisions），等同关闭。",
    "permission_missing": "权限里没有 network-decisions，等同关闭。",
    "plugin_missing": "插件目录不存在，等同关闭。",
}
CREDENTIAL_TEXT = {"loading": "读取中", "error": "读不出", "missing": "未录入"}
#: secrets-logic.ts 的 sourceTag().label（凭据页同一张表）
SOURCE_LABEL = {"env": "环境变量", "credential_store": "系统凭据库", "file": "0600 文件"}
POINTS_SEP = "、"

# ---- 读函数与卡片的两条请求（合同「前端 · 读函数」与仓库事实 listSecrets 120 秒） ----
CONFIG_PATH = "/api/v1/config"
CONFIG_TIMEOUT = 30
SECRETS_PATH = "/api/v1/secrets"
SECRETS_TIMEOUT = 120
CONFIG_COMMAND = ["config", "show", "--json"]
#: 合同「配置读不出」那一行的开头（后面接退出码与句号）
FAIL_PREFIX = "没能读到决策端配置：命令 config show --json 返回退出码 "

# ---- 合同「服务侧 · 投影」：decisions 的 11 个键与 secret 的 4 个键 ----
DECISION_KEYS = ("mode", "configured_mode", "reason", "marker_present", "model", "base_url", "points",
                 "env_var_name", "battery_lock", "secret", "error")
SECRET_KEYS = ("name", "source", "store_mode", "system_backend")

# ---- 合同「服务侧 · 白名单」：CONFIG_ALLOW 末尾追加的九条（次序照合同）；既有条目一字不动 ----
CONFIG_ALLOW_KEPT = (
    '[["decisions", "env_var_name"], allowEnvName],',
    '[["decisions", "secret", "name"], allowEnvName],',
    '[["decisions", "secret", "source"], SOURCE_ENUM],',
    '[["decisions", "secret", "store_mode"], STORE_MODE_ENUM],',
    '[["decisions", "secret", "system_backend"], SYSTEM_BACKEND_ENUM],',
    '[["keys", "[key=env_remove]", "value", "*"], allowEnvName],',
    '[["keys", "[key=env_keep]", "value", "*"], allowEnvName],',
    '[["keys", "[key=decisions]", "value", "api_key_env"], allowEnvName],',
)
CONFIG_ALLOW_ADDED = (
    "[['decisions','mode'], allowEnum('off','shadow','on')]",
    "[['decisions','configured_mode'], allowEnum('off','shadow','on')]",
    "[['decisions','reason'], allowEnum('not_configured','configured_off','configured','marker','plugin_disabled',"
    "'permission_missing','plugin_missing')]",
    "[['decisions','marker_present'], allowEnum(true,false)]",
    "[['decisions','model'], allowDecisionModel]",
    "[['decisions','base_url'], allowDecisionBaseUrl]",
    "[['decisions','points','*'], allowEnum('report-screen','mutation-equivalence','run-health')]",
    "[['decisions','battery_lock'], allowEnum('ok','drift','link',null)]",
    "[['decisions','error'], allowPreviewText]",
)
#: 内核的 model 正则（scripts/codekit/decisions.py:497），合同写法钉死
MODEL_RE_LITERAL = "/^[A-Za-z0-9][A-Za-z0-9._:/~-]{0,99}$/u"

ASSUMPTIONS = (
    "CONFIG_ALLOW 的既有条目按基线实数钉八条（合同 v1 写「既有九条」是计数错，v2 已改成八条）：只钉「这八条」仍在、九条追加"
    "在后、各恰一次；引号形式不承载语义（仓库既有条目用双引号、合同写法用单引号），比对前折成同一字符",
    "「配置读不出」那一行与 messages 之间的分隔符合同没写：只钉它在同一个 <p> 里、开头逐字、messages 用「；」连接、没有 pre",
    "「mode 是 <redacted>」按模式行显示「—」判；「缺」按 null 与 undefined 两种都认",
    "凭据状态：used_by 含 decisions 的那一行优先于按名字找到的那一行；时限与预算的值不是有限数字（字符串的数字也算）显示「缺省」",
    "配置还在读取时卡片显示什么合同没写，不钉；两条请求的先后不钉，只钉路径与时限（/api/v1/config 30 秒、/api/v1/secrets 120 秒）",
    "夹具桩默认样例的导出名不钉：夹具分支的数据要与 mock/config.ts 里 decisions 不是 null 的那个导出深相等（空样例排在前面也不挑错）",
    "服务探针只在 ts/node_modules/vitest 已在时运行（不在不装：合同 Setup S01 必须先跑）；整份流水线不跑两个包的整套测试",
    "（合同 V02、V05 由执行端跑并记录）：G01 的 600 秒里预算压在 570 秒以内",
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
    joined = "\n".join(lines)
    return joined[-max_chars:]


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def _squash(text):
    """去掉全部空白，并把双引号折成单引号：合同的九条白名单在源码里可能折行、逗号后带空格；字符串的引号形式
    不承载语义（仓库既有条目用双引号、合同写法用单引号，两种都算对），折成同一字符之后再比对。"""
    return re.sub(r"\s+", "", text).replace('"', "'")


#: TS 注释剥离（与 t005–t092 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _no_skip_marks(text):
    problems = []
    for bad in (r"\.skip\b", r"\.only\b", r"\.todo\b", r"\bxit\(", r"\bxtest\(", r"\bxdescribe\(", r"\.fails\b"):
        if re.search(bad, text):
            problems.append(f"出现 {bad}（不许 skip、only、todo）")
    return problems


def _js(value):
    """合同文案注入探针源码：JSON 字面量（非 ASCII 原样，单双引号都不冲突）。"""
    return json.dumps(value, ensure_ascii=False)


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


NETWORK_RE = re.compile(r"\b(?:fetch|XMLHttpRequest|EventSource|WebSocket)\b")
HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F])")
COLOR_FUNC_RE = re.compile(r"\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)[ \t]*\(", re.I)
#: 卡片里不许有的写入口与网络词（两种引号都认）
CARD_FORBIDDEN = (
    (r"<\s*button\b", "<button>"),
    (r"<\s*a(?:\s|>)", "<a>"),
    (r"<\s*input\b", "<input>"),
    (r"<\s*select\b", "<select>"),
    (r"<\s*textarea\b", "<textarea>"),
    (r"<\s*pre\b", "<pre>"),
    (r"\bhref\s*=", "href="),
    (r"\bstyle\s*=\s*\{", "内联 style"),
)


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


def import_of(code, module, *names):
    """names 都从 module 的 import 语句（花括号形式）里引到——写在同一条里或分成几条都算；引号两种都认。"""
    pattern = (r"import\s+" + r"\{[^}]*\}" + r"\s*from\s*['\"]" + re.escape(module) + r"(?:\.tsx?)?['\"]")
    statements = [statement.group(0) for statement in re.finditer(pattern, code)]
    return bool(statements) and all(
        any(re.search(r"\b" + re.escape(name) + r"\b", statement) for statement in statements) for name in names)


def _quoted(*words):
    """word 以字符串字面量出现（单双引号都认）。"""
    return [r"['\"]" + re.escape(word) + r"['\"]" for word in words]


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_redaction_source():
    """S01 / D01、D02（源码层）：redaction.ts 导出 configDecisionsData(parsed: PyValue): PyValue，decisions 的 11 个键与
    secret 的 4 个键以字面量在；导出 allowDecisionModel 与 allowDecisionBaseUrl（内核的 model 正则逐字、都查 tokenShaped）；
    CONFIG_ALLOW 里既有八条各仍在且次序照旧，九条追加在它们之后、各恰一次、次序照合同；file_dir 不登记。
    投影与放行的行为面由服务探针（test_d01）核对。"""
    text = need_file(REDACTION_REL)
    code = strip_ts_comments(text)
    problems = []
    if re.search(r"export\s+function\s+configDecisionsData\s*\(\s*parsed\s*:\s*PyValue\s*\)\s*:\s*PyValue", code) is None:
        problems.append("redaction.ts 应导出 export function configDecisionsData(parsed: PyValue): PyValue")
    for literal in _quoted(*DECISION_KEYS, *SECRET_KEYS):
        if re.search(literal, code) is None:
            problems.append(f"投影里应以字符串字面量出现键名 {literal}")
    for name in ("allowDecisionModel", "allowDecisionBaseUrl"):
        body = re.search(r"export\s+function\s+" + name + r"\s*\(\s*value\s*:\s*PyValue\s*\)\s*:\s*boolean\s*\{(.*?)\n\}",
                         code, re.S)
        if body is None:
            problems.append(f"redaction.ts 应导出 export function {name}(value: PyValue): boolean")
        elif not re.search(r"\btokenShaped\s*\(", body.group(1)):
            problems.append(f"{name} 的函数体应查 tokenShaped(value)（不像凭据才放行）")
    if MODEL_RE_LITERAL not in code:
        problems.append(f"allowDecisionModel 应用内核的 model 正则 {MODEL_RE_LITERAL}（合同写法钉死）")
    block = re.search(r"export\s+const\s+CONFIG_ALLOW\s*:\s*AllowList\s*=\s*\[(.*?)\n\];", code, re.S)
    if block is None:
        problems.append("redaction.ts 应有 export const CONFIG_ALLOW: AllowList = [ … ];")
    else:
        if "file_dir" in block.group(1):
            problems.append("CONFIG_ALLOW 不许登记 file_dir（路径会泄露）")
        squashed = _squash(block.group(1))
        at = 0
        for kept in CONFIG_ALLOW_KEPT + CONFIG_ALLOW_ADDED:
            want = _squash(kept).rstrip(",")
            found = squashed.find(want, at)
            if found < 0:
                problems.append(f"CONFIG_ALLOW 里应有（既有条目在前、九条追加在后、次序照合同）：{want}")
            elif squashed.count(want) != 1:
                problems.append(f"CONFIG_ALLOW 里这一条应恰好出现一次：{want}")
            else:
                at = found + len(want)
    fail_if(problems, "redaction.ts（D01、D02）")


def test_s02_readroutes_source():
    """S02 / D01（接线）：只改 api.config.get 的处理器——路由名、路径、时限与 argv 照旧；处理器里解析之后
    synthetic: parsed === undefined ? null : configDecisionsData(parsed)，白名单仍是 CONFIG_ALLOW，退出 0 却解析不出回 500；
    configDecisionsData 从 ./redaction 引入；登记表那一条不动。"""
    code = strip_ts_comments(read_rel(READROUTES_REL))
    handler = re.search(r'name:\s*"api\.config\.get",(.*?)name:\s*"api\.config\.validate"', code, re.S)
    assert handler, "readroutes.ts 里应仍有 api.config.get 这条路由（排在 api.config.validate 之前）"
    body = handler.group(1)
    squashed = _squash(body)
    problems = []
    for piece in ('exact("/api/v1/config")', 'at("api.config.get",DEFAULT_TIMEOUT)', '["config","show","--json"]',
                  'synthetic:parsed===undefined?null:configDecisionsData(parsed)', 'allow:CONFIG_ALLOW',
                  '"内核输出不是合法的JSON"'):
        if _squash(piece) not in squashed:
            problems.append(f"api.config.get 的处理器应含逐字片段（空白不敏感）：{piece}")
    if not import_of(code, "./redaction", "configDecisionsData"):
        problems.append('readroutes.ts 应从 "./redaction" 引入 configDecisionsData')
    specs = _squash(code)
    for piece in ('{name:"api.config.get",path:"/api/v1/config",timeoutSeconds:DEFAULT_TIMEOUT}',
                  '"api.config.get":["config","show","--json"]'):
        if _squash(piece) not in specs:
            problems.append(f"readroutes.ts 的登记表应照旧含：{piece}")
    fail_if(problems, "readroutes.ts 的 api.config.get（D01 接线）")


def test_s03_api_source():
    """S03 / D03、D04（读取层）：api.ts 导出 ConfigDecisions、ConfigKeyRow、ConfigData 三个类型与 getConfig()；真实分支
    client.get<ConfigData>('/api/v1/config', undefined, 30) 直接交回（不回落桩；if 带不带花括号都认）；夹具分支走
    read(['config','show','--json'])、信封的 command 逐字；新桩 ./mock/config 被 api.ts 引入（没接进 api.ts 的桩，夹具分支拿不到它）。"""
    code = strip_ts_comments(read_rel(API_REL))
    problems = []
    for decl in ("export interface ConfigDecisions", "export interface ConfigKeyRow", "export interface ConfigData"):
        if decl not in code:
            problems.append(f"api.ts 应有 {decl}")
    function = re.search(r"export\s+function\s+getConfig\s*\(\s*\)\s*:\s*Promise\s*<\s*Envelope\s*<\s*ConfigData\s*>\s*>", code)
    if function is None:
        problems.append("api.ts 应导出 export function getConfig(): Promise<Envelope<ConfigData>>")
    else:
        start = function.start()
        body = _squash(code[start:code.find("\n}", start) if code.find("\n}", start) > 0 else None])
        for piece in ("returnclient.get<ConfigData>('/api/v1/config',undefined,30)",
                      "read(['config','show','--json']", "okEnvelope(['config','show','--json']"):
            if piece not in body:
                problems.append(f"getConfig() 应含逐字片段（空白不敏感）：{piece}")
    if not re.search(r"\bfrom\s*['\"]\./mock/config['\"]", code):
        problems.append("api.ts 应引入新桩 ./mock/config（夹具分支的数据来自它）")
    fail_if(problems, "api.ts 的 getConfig（D03、D04）")


def test_s04_mock_source():
    """S04（夹具桩）：mock/config.ts 只有 import type { ConfigData } from '../api'（不产生运行时循环）；默认样例照合同
    ——mode / configured_mode / reason / model / base_url / env_var_name / battery_lock / points 逐字，keys 里 key=decisions 的
    那一行带 api_key_env、model、timeout_seconds、budget_seconds、max_state_chars、points；没有 file_dir（注释里提到不算）。"""
    text = need_file(MOCK_REL)
    code = strip_ts_comments(text)
    problems = []
    statements = re.findall(r"^\s*import\s[^;]*;", code, re.M)
    if not statements:
        problems.append("mock/config.ts 应（以 import type）引入 ConfigData 类型")
    for statement in statements:
        if re.match(r"\s*import\s+type\s", statement) is None:
            problems.append(f"mock/config.ts 只许 import type（桩不许产生运行时循环）：{statement.strip()}")
    if not re.search(r"import\s+type\s*\{[^}]*\bConfigData\b[^}]*\}\s*from\s*['\"]\.\./api['\"]", code):
        problems.append("mock/config.ts 应 import type { ConfigData } from '../api'")
    if "file_dir" in code:
        problems.append("mock/config.ts 的 secret 里不许出现 file_dir")
    literals = _quoted("shadow", "configured", "jev-1.13.0", "https://api.typesafe.ai", "TYPESAFE_API_KEY", "ok",
                       "report-screen", "mutation-equivalence", "run-health", "decisions") + [
        r"\btimeout_seconds\b", r"\bbudget_seconds\b", r"\bmax_state_chars\b", r"\bapi_key_env\b", r"\bmodel\b", r"\bpoints\b"]
    for literal in literals:
        if re.search(literal, code) is None:
            problems.append(f"默认样例应含 {literal}")
    fail_if(problems, "mock/config.ts 的默认样例")


def test_s05_logic_source():
    """S05 / D03、D04（纯函数）：roles-decisions-logic.ts 导出六个函数；文案逐字（三种模式、七种原因、凭据三态、
    「—」「缺省」「无」、已录入（…））；sourceTag 从 ../readonly2/secrets-logic 引入；不出现网络整词、井号十六进制、颜色函数。"""
    text = need_file(LOGIC_REL)
    code = strip_ts_comments(text)
    problems = []
    for name in ("decisionsModeText", "decisionsReasonText", "decisionsEndpointText", "decisionsPointsText",
                 "decisionsSecondsText", "decisionsCredentialText"):
        if re.search(r"export\s+(?:function\s+" + name + r"\s*\(|const\s+" + name + r"\s*=\s*(?:\(|async\s*\())", code) is None:
            problems.append(f"roles-decisions-logic.ts 应导出 {name}")
    for literal in list(MODE_TEXT.values()) + list(REASON_TEXT.values()) + list(CREDENTIAL_TEXT.values()) + [
            DASH, DEFAULT_TEXT, NO_POINTS, "已录入（", POINTS_SEP]:
        if literal not in text:
            problems.append(f"合同钉死的文案要逐字出现在纯函数文件里：{literal}")
    if not import_of(code, "../readonly2/secrets-logic", "sourceTag"):
        problems.append("应从 '../readonly2/secrets-logic' 引入 sourceTag（凭据页同一张来源表）")
    if re.search(r"\b(new\s+URL\s*\(|URL\s*\()", code) is None:
        problems.append("decisionsEndpointText 应用 new URL(value) 取 origin")
    problems += scan_forbidden(text, "roles-decisions-logic.ts")
    fail_if(problems, "roles-decisions-logic.ts（D03、D04）")


def test_s06_card_source():
    """S06 / D03、D04（卡片）：roles-DecisionsCard.tsx 自己引 getConfig 与 listSecrets（../../api）；渲染 Section 与
    KeyValueList，标题逐字「决策端（JEV）」；十个行标签逐字在；六个纯函数都用到（业务判断不写进组件）；没有按钮、链接、
    输入框、下拉框、pre、内联 style、网络整词、井号十六进制、颜色函数。"""
    text = need_file(CARD_REL)
    code = strip_ts_comments(text)
    problems = []
    if not import_of(code, "../../api", "getConfig", "listSecrets"):
        problems.append("卡片应从 '../../api' 引入 getConfig 与 listSecrets（自己取数，不经 RolesView）")
    for token in ("<Section", "<KeyValueList"):
        if token not in code:
            problems.append(f"卡片应渲染 {token}")
    for literal in _quoted(TITLE, *ROWS):
        if re.search(literal, code) is None:
            problems.append(f"卡片里应逐字出现 {literal}")
    for name in ("decisionsModeText", "decisionsReasonText", "decisionsEndpointText", "decisionsPointsText",
                 "decisionsSecondsText", "decisionsCredentialText"):
        if not re.search(r"\b" + name + r"\s*\(", code):
            problems.append(f"卡片应调用纯函数 {name}（业务判断写在 roles-decisions-logic.ts 里）")
    for pattern, label in CARD_FORBIDDEN:
        if re.search(pattern, code):
            problems.append(f"只读卡里不许出现 {label}（没有写入口、链接与 pre）")
    problems += scan_forbidden(text, "roles-DecisionsCard.tsx")
    fail_if(problems, "roles-DecisionsCard.tsx（D03、D04）")


def test_s07_view_wiring():
    """S07 / D03、D05（接线）：RolesView 加 import { DecisionsCard } from './roles-DecisionsCard' 与恰一行 <DecisionsCard />，
    位置在 <HubPosts … /> 之后、<ProfilesTable … /> 之前；从 ../../api 仍然只 import type。"""
    code = strip_ts_comments(read_rel(VIEW_REL))
    problems = []
    if re.search(r"import\s*\{\s*DecisionsCard\s*\}\s*from\s*['\"]\./roles-DecisionsCard(?:\.tsx?)?['\"]\s*;", code) is None:
        problems.append("RolesView 应加 import { DecisionsCard } from './roles-DecisionsCard';（合同写法钉死）")
    uses = [m.start() for m in re.finditer(r"<DecisionsCard\s*/>", code)]
    if len(uses) != 1:
        problems.append(f"RolesView 里应恰有一行 <DecisionsCard />，实际 {len(uses)} 处")
    else:
        before = [m.start() for m in re.finditer(r"<HubPosts\b", code)]
        after = [m.start() for m in re.finditer(r"<ProfilesTable\b", code)]
        if not before or not after or not (before[0] < uses[0] < after[0]):
            problems.append("<DecisionsCard /> 应在 <HubPosts … /> 之后、<ProfilesTable … /> 之前")
    for statement in re.finditer(r"import\s[^;]*?from\s*['\"]\.\./\.\./api['\"]\s*;", code):
        if re.match(r"import\s+type\s", statement.group(0)) is None:
            problems.append(f"RolesView 从 ../../api 仍然只许 import type：{statement.group(0).strip()}")
    fail_if(problems, "roles-RolesView.tsx 的接线（D03、D05）")


def test_s08_package_tests():
    """S08 / D07（合同第四、第十步）：两份包内测试在位——ts/packages/ui/test/config-decisions.test.ts 打 GET /api/v1/config，
    核对 <redacted> 与 file_dir；desktop/web/tests/page-decisions.test.tsx 注入假客户端（两条路径、用完复位）；两份都不用
    skip / only / todo。文案逐字（三种模式、凭据四态、缺省、无）不在这里钉，交给两份探针（D02、D03）直接对实现核对。"""
    problems = []
    ui_test = strip_ts_comments(need_file(UI_TEST_REL))
    if re.search(r"^\s*it\(", ui_test, re.M) is None:
        problems.append(f"{UI_TEST_REL} 要有用例")
    problems += [f"{UI_TEST_REL} 里看不到「{token}」" for token in ("/api/v1/config", "<redacted>", "file_dir")
                 if token not in ui_test]
    web_test = strip_ts_comments(need_file(WEB_TEST_REL))
    if re.search(r"^\s*it\(", web_test, re.M) is None:
        problems.append(f"{WEB_TEST_REL} 要有用例")
    problems += [f"{WEB_TEST_REL} 里看不到「{token}」" for token in ("setLiveClientForTests", CONFIG_PATH, SECRETS_PATH)
                 if token not in web_test]
    if re.search(r"setLiveClientForTests\s*\(\s*(?:undefined|null)\s*\)", web_test) is None:
        problems.append(f"{WEB_TEST_REL} 用完假客户端应复位：setLiveClientForTests(undefined)")
    for label, text in ((UI_TEST_REL, ui_test), (WEB_TEST_REL, web_test)):
        problems += [f"{label}：{p}" for p in _no_skip_marks(text)]
    fail_if(problems, "两份包内测试（D07）")


# ---------------------------------------------------------------------------
# Vitest 探针一（纯函数）：直接调 roles-decisions-logic.ts 的六个纯函数
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_LOGIC = {
    "@MODE_OFF@": _js(MODE_TEXT["off"]),
    "@MODE_SHADOW@": _js(MODE_TEXT["shadow"]),
    "@MODE_ON@": _js(MODE_TEXT["on"]),
    "@REASON_NOT_CONFIGURED@": _js(REASON_TEXT["not_configured"]),
    "@REASON_CONFIGURED_OFF@": _js(REASON_TEXT["configured_off"]),
    "@REASON_CONFIGURED@": _js(REASON_TEXT["configured"]),
    "@REASON_MARKER@": _js(REASON_TEXT["marker"]),
    "@REASON_PLUGIN_DISABLED@": _js(REASON_TEXT["plugin_disabled"]),
    "@REASON_PERMISSION_MISSING@": _js(REASON_TEXT["permission_missing"]),
    "@REASON_PLUGIN_MISSING@": _js(REASON_TEXT["plugin_missing"]),
    "@DASH@": _js(DASH),
    "@DEFAULT@": _js(DEFAULT_TEXT),
    "@NO_POINTS@": _js(NO_POINTS),
    "@CRED_LOADING@": _js(CREDENTIAL_TEXT["loading"]),
    "@CRED_ERROR@": _js(CREDENTIAL_TEXT["error"]),
    "@CRED_MISSING@": _js(CREDENTIAL_TEXT["missing"]),
    "@CRED_ENV@": _js("已录入（" + SOURCE_LABEL["env"] + "）"),
    "@CRED_STORE@": _js("已录入（" + SOURCE_LABEL["credential_store"] + "）"),
    "@CRED_FILE@": _js("已录入（" + SOURCE_LABEL["file"] + "）"),
}

VITEST_PROBE_LOGIC = r'''// T096 门禁探针一（纯函数）：roles-decisions-logic.ts 的六个纯函数，文案逐字。
import { describe, expect, it } from 'vitest';
import {
  decisionsCredentialText,
  decisionsEndpointText,
  decisionsModeText,
  decisionsPointsText,
  decisionsReasonText,
  decisionsSecondsText,
} from '../src/pages/readonly1/roles-decisions-logic';

describe('T096 决策端纯函数', () => {
  it('decisionsModeText：off / shadow / on 三种说明逐字；<redacted>、别的值、空串、null、undefined 都是「—」', () => {
    expect(decisionsModeText('off')).toBe(@MODE_OFF@);
    expect(decisionsModeText('shadow')).toBe(@MODE_SHADOW@);
    expect(decisionsModeText('on')).toBe(@MODE_ON@);
    for (const mode of ['<redacted>', 'turbo', '', null, undefined]) {
      expect(decisionsModeText(mode as never), String(mode)).toBe(@DASH@);
    }
  });

  it('decisionsReasonText：七个取值逐字；别的值、null、undefined 都是「—」', () => {
    expect(decisionsReasonText('not_configured')).toBe(@REASON_NOT_CONFIGURED@);
    expect(decisionsReasonText('configured_off')).toBe(@REASON_CONFIGURED_OFF@);
    expect(decisionsReasonText('configured')).toBe(@REASON_CONFIGURED@);
    expect(decisionsReasonText('marker')).toBe(@REASON_MARKER@);
    expect(decisionsReasonText('plugin_disabled')).toBe(@REASON_PLUGIN_DISABLED@);
    expect(decisionsReasonText('permission_missing')).toBe(@REASON_PERMISSION_MISSING@);
    expect(decisionsReasonText('plugin_missing')).toBe(@REASON_PLUGIN_MISSING@);
    for (const reason of ['<redacted>', 'weird', '', null, undefined]) {
      expect(decisionsReasonText(reason as never), String(reason)).toBe(@DASH@);
    }
  });

  it('decisionsEndpointText：只留 origin（带协议与端口），路径、查询串、片段都去掉；解析不出、null、undefined 是「—」', () => {
    expect(decisionsEndpointText('https://api.typesafe.ai')).toBe('https://api.typesafe.ai');
    expect(decisionsEndpointText('https://api.typesafe.ai:8443/v1')).toBe('https://api.typesafe.ai:8443');
    expect(decisionsEndpointText('http://127.0.0.1:8080/v1?x=1#frag')).toBe('http://127.0.0.1:8080');
    expect(decisionsEndpointText('https://api.typesafe.ai/?key=abc')).toBe('https://api.typesafe.ai');
    for (const url of ['not a url', '', null, undefined]) {
      expect(decisionsEndpointText(url as never), String(url)).toBe(@DASH@);
    }
  });

  it('decisionsPointsText：用「、」连接；空数组、null、undefined 是「无」', () => {
    expect(decisionsPointsText(['report-screen', 'mutation-equivalence', 'run-health'])).toBe('report-screen、mutation-equivalence、run-health');
    expect(decisionsPointsText(['report-screen'])).toBe('report-screen');
    for (const points of [[], null, undefined]) {
      expect(decisionsPointsText(points as never), String(points)).toBe(@NO_POINTS@);
    }
  });

  it('decisionsSecondsText：有限数字是「<数字> 秒」；null、undefined、字符串、NaN、Infinity 是「缺省」', () => {
    expect(decisionsSecondsText(4)).toBe('4 秒');
    expect(decisionsSecondsText(20)).toBe('20 秒');
    expect(decisionsSecondsText(0)).toBe('0 秒');
    expect(decisionsSecondsText(4.5)).toBe('4.5 秒');
    for (const value of [null, undefined, '4', Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(decisionsSecondsText(value as never), String(value)).toBe(@DEFAULT@);
    }
  });

  it('decisionsCredentialText：读取中 / 读不出 / 未录入；found 带来源标签（凭据页同一张表）', () => {
    expect(decisionsCredentialText('loading')).toBe(@CRED_LOADING@);
    expect(decisionsCredentialText('error')).toBe(@CRED_ERROR@);
    expect(decisionsCredentialText('missing')).toBe(@CRED_MISSING@);
    expect(decisionsCredentialText('found', 'env')).toBe(@CRED_ENV@);
    expect(decisionsCredentialText('found', 'credential_store')).toBe(@CRED_STORE@);
    expect(decisionsCredentialText('found', 'file')).toBe(@CRED_FILE@);
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二（卡片）：直接渲染 DecisionsCard，真实模式靠 setLiveClientForTests 注入假客户端
# ---------------------------------------------------------------------------

#: 一份合格的 /config（reason 是 marker：「未生效的原因」出这一行）
FULL_DECISIONS = (
    "decisions: { mode: 'off', configured_mode: 'on', reason: 'marker', marker_present: true, model: 'jev-1.13.0',\n"
    "    base_url: 'https://api.typesafe.ai', points: ['report-screen', 'mutation-equivalence', 'run-health'],\n"
    "    env_var_name: 'TYPESAFE_API_KEY', battery_lock: 'ok',\n"
    "    secret: { name: 'TYPESAFE_API_KEY', source: 'credential_store', store_mode: 'system', "
    "system_backend: 'windows-credential-manager' } },\n"
    "  keys: [{ key: 'decisions',\n"
    "    value: { api_key_env: 'TYPESAFE_API_KEY', model: 'jev-1.13.0', timeout_seconds: 4, budget_seconds: 20, "
    "max_state_chars: 20000, points: ['report-screen'] },\n"
    "    source: 'config', default: null, description: '决策端' }],"
)
#: 同一份、reason 是 configured（「未生效的原因」不出这一行）
READY_DECISIONS = FULL_DECISIONS.replace("reason: 'marker'", "reason: 'configured'")

PROBE_FILL_CARD = {
    "@TITLE@": _js(TITLE),
    "@CONFIG_PATH@": _js(CONFIG_PATH),
    "@SECRETS_PATH@": _js(SECRETS_PATH),
    "@CONFIG_TIMEOUT@": str(CONFIG_TIMEOUT),
    "@SECRETS_TIMEOUT@": str(SECRETS_TIMEOUT),
    "@CONFIG_COMMAND@": _js(CONFIG_COMMAND),
    "@FAIL_PREFIX@": _js(FAIL_PREFIX),
    "@MODE_OFF@": _js(MODE_TEXT["off"]),
    "@MODE_SHADOW@": _js(MODE_TEXT["shadow"]),
    "@MODE_ON@": _js(MODE_TEXT["on"]),
    "@REASON_MARKER@": _js(REASON_TEXT["marker"]),
    "@REASON_PLUGIN_DISABLED@": _js(REASON_TEXT["plugin_disabled"]),
    "@REASON_PERMISSION_MISSING@": _js(REASON_TEXT["permission_missing"]),
    "@REASON_PLUGIN_MISSING@": _js(REASON_TEXT["plugin_missing"]),
    "@DASH@": _js(DASH),
    "@DEFAULT@": _js(DEFAULT_TEXT),
    "@NO_POINTS@": _js(NO_POINTS),
    "@CRED_LOADING@": _js(CREDENTIAL_TEXT["loading"]),
    "@CRED_ERROR@": _js(CREDENTIAL_TEXT["error"]),
    "@CRED_MISSING@": _js(CREDENTIAL_TEXT["missing"]),
    "@CRED_STORE@": _js("已录入（" + SOURCE_LABEL["credential_store"] + "）"),
    "@POINTS@": _js(POINTS_SEP.join(("report-screen", "mutation-equivalence", "run-health"))),
    "@ERROR_TEXT@": _js("decisions.model 里有疑似凭据（model）：配置里只写环境变量名，凭据的值用 config secret set 存"),
    # 两份 /config 的正文（对象字面量的源码片段，原样拼进探针的 const FULL / const READY）
    "@FULL_DECISIONS@": FULL_DECISIONS,
    "@READY_DECISIONS@": READY_DECISIONS,
}

VITEST_PROBE_CARD = r'''// T096 门禁探针二（卡片）：直接渲染 DecisionsCard。真实模式靠 setLiveClientForTests 注入假客户端——
// 假客户端记下每条请求（路径、查询串、时限），回应由用例兑现；夹具模式（liveClient 为 null）读桩。
import { StrictMode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getConfig, type Envelope } from '../src/api';
import * as mockConfig from '../src/mock/config';
import { DecisionsCard } from '../src/pages/readonly1/roles-DecisionsCard';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

interface Call { path: string; query: unknown; timeout: number | undefined; }
interface Deferred { promise: Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void; }
interface Row { label: string; value: string; }

const calls: Call[] = [];
const waiting = new Map<string, Deferred>();

function defer(): Deferred {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// 假客户端只有 get 该被调；写路由与原始读一律 reject（被调到就用例会红）。
const fakeClient = {
  get(path: string, query?: unknown, timeout?: number): Promise<unknown> {
    calls.push({ path, query, timeout });
    const slot = defer();
    waiting.set(path, slot);
    return slot.promise;
  },
  post: () => Promise.reject(new Error('只读卡不许调 client.post')),
  getRaw: () => Promise.reject(new Error('只读卡不许调 client.getRaw')),
  postRaw: () => Promise.reject(new Error('只读卡不许调 client.postRaw')),
} as unknown as LiveClient;

const ok = (data: unknown) => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: @CONFIG_COMMAND@, elapsed_ms: 0 });
const fail = (exitCode: number, messages: string[]) => ({ ok: false, exit_code: exitCode, data: null, output: [], messages, command: @CONFIG_COMMAND@, elapsed_ms: 0 });
const secretRows = (name: string, source: string, usedBy: unknown[] = [{ kind: 'decisions' }]) => ({
  secrets: [{ name, used_by: usedBy, source, store_mode: 'system', system_backend: null }],
});
const FULL = {
  @FULL_DECISIONS@
};
const READY = {
  @READY_DECISIONS@
};

const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
// 卡片 = 这次 render 挂进 document.body 的那个容器（cleanup 之后重挂载拿到的是新的）
const card = () => {
  const hosts = Array.from(document.body.children).filter((el) => el.tagName === 'DIV' && el.childElementCount > 0);
  return hosts.length === 1 ? (hosts[0] as HTMLElement) : null;
};
const rows = () => Array.from(card()?.querySelectorAll('dt') ?? [])
  .map((dt) => ({ label: text(dt), value: text(dt.nextElementSibling) }));
const labels = () => rows().map((row) => row.label);
const valueOf = (label: string) => rows().find((row) => row.label === label)?.value;

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function answer(path: string, reply: unknown) {
  await act(async () => { waiting.get(path)!.resolve(reply); });
  await settle();
}
function fresh() {
  cleanup();
  calls.length = 0;
  waiting.clear();
}

// 每条用例从干净的 calls / waiting 起步：上一条留下的请求记录不带进下一条（StrictMode 双渲染留下 4 条，
// afterEach 的 cleanup 只卸载组件、不清数组）。
beforeEach(() => {
  fresh();
  window.location.hash = '';
  setLiveClientForTests(fakeClient);
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  window.location.hash = '';
});

describe('T096 决策端（JEV）配置卡', () => {
  it('真实模式：挂载时并行发两条请求（路径与时限逐字）；凭据读慢不影响配置那几行；凭据状态先「读取中」再「已录入（…）」', async () => {
    render(<DecisionsCard />);
    expect(calls.map((c) => c.path).sort()).toEqual([@CONFIG_PATH@, @SECRETS_PATH@]);
    expect(calls.find((c) => c.path === @CONFIG_PATH@)).toMatchObject({ query: undefined, timeout: @CONFIG_TIMEOUT@ });
    expect(calls.find((c) => c.path === @SECRETS_PATH@)).toMatchObject({ query: undefined, timeout: @SECRETS_TIMEOUT@ });
    await answer(@CONFIG_PATH@, ok(FULL));
    expect(card(), '配置读回来之后卡片在').not.toBeNull();
    expect(card()!.querySelector('h2')!.textContent!.trim()).toBe(@TITLE@);
    expect(rows()).toEqual([
      { label: '模式', value: @MODE_OFF@ },
      { label: '配置的模式', value: 'on' },
      { label: '未生效的原因', value: @REASON_MARKER@ },
      { label: '模型', value: 'jev-1.13.0' },
      { label: '端点', value: 'https://api.typesafe.ai' },
      { label: '凭据变量', value: 'TYPESAFE_API_KEY' },
      { label: '凭据状态', value: @CRED_LOADING@ },
      { label: '时限', value: '4 秒' },
      { label: '预算', value: '20 秒' },
      { label: '决策点', value: @POINTS@ },
    ]);
    await answer(@SECRETS_PATH@, ok(secretRows('TYPESAFE_API_KEY', 'credential_store')));
    expect(valueOf('凭据状态')).toBe(@CRED_STORE@);
    expect(calls.length, '凭据读回来不再发请求').toBe(2);
  });

  it('reason 是 marker / plugin_disabled / permission_missing / plugin_missing 之一才出「未生效的原因」（文案逐字）；其余三个 reason 不出这一行', async () => {
    const shown: Array<[string, string]> = [
      ['marker', @REASON_MARKER@],
      ['plugin_disabled', @REASON_PLUGIN_DISABLED@],
      ['permission_missing', @REASON_PERMISSION_MISSING@],
      ['plugin_missing', @REASON_PLUGIN_MISSING@],
    ];
    for (const [reason, sentence] of shown) {
      fresh();
      render(<DecisionsCard />);
      await answer(@CONFIG_PATH@, ok({ ...READY, decisions: { ...READY.decisions, reason } }));
      expect(valueOf('未生效的原因'), reason).toBe(sentence);
      expect(labels()).toEqual(['模式', '配置的模式', '未生效的原因', '模型', '端点', '凭据变量', '凭据状态', '时限', '预算', '决策点']);
    }
    for (const reason of ['configured', 'not_configured', 'configured_off']) {
      fresh();
      render(<DecisionsCard />);
      await answer(@CONFIG_PATH@, ok({ ...READY, decisions: { ...READY.decisions, reason } }));
      expect(labels(), reason).not.toContain('未生效的原因');
    }
  });

  it('凭据状态：按 used_by 的 decisions 行找、找不到按名字找；source 是 none 或都没找到是「未录入」；找到且不是 none 是「已录入（来源标签）」', async () => {
    const cases: Array<[string, unknown, string]> = [
      ['source 是 none', secretRows('TYPESAFE_API_KEY', 'none'), @CRED_MISSING@],
      ['来源 env', secretRows('TYPESAFE_API_KEY', 'env'), '已录入（环境变量）'],
      ['来源 credential_store', secretRows('TYPESAFE_API_KEY', 'credential_store'), '已录入（系统凭据库）'],
      ['按名字找到、来源 file', secretRows('TYPESAFE_API_KEY', 'file', [{ kind: 'profile', id: 'p1' }]), '已录入（0600 文件）'],
      ['都没有', secretRows('STEP_API_KEY', 'env', [{ kind: 'profile', id: 'p1' }]), @CRED_MISSING@],
      ['decisions 行优先于同名的行', { secrets: [
        { name: 'OTHER_KEY', used_by: [{ kind: 'decisions' }], source: 'env' },
        { name: 'TYPESAFE_API_KEY', used_by: [], source: 'none' },
      ] }, '已录入（环境变量）'],
    ];
    for (const [name, secrets, want] of cases) {
      fresh();
      render(<DecisionsCard />);
      await answer(@CONFIG_PATH@, ok(READY));
      await answer(@SECRETS_PATH@, ok(secrets));
      expect(valueOf('凭据状态'), name).toBe(want);
    }
  });

  it('凭据读失败（信封 ok 为假）：只有「凭据状态」是「读不出」，其余行照常', async () => {
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, ok(READY));
    await answer(@SECRETS_PATH@, fail(2, ['ERROR: 读不到凭据']));
    expect(rows()).toEqual([
      { label: '模式', value: @MODE_OFF@ },
      { label: '配置的模式', value: 'on' },
      { label: '模型', value: 'jev-1.13.0' },
      { label: '端点', value: 'https://api.typesafe.ai' },
      { label: '凭据变量', value: 'TYPESAFE_API_KEY' },
      { label: '凭据状态', value: @CRED_ERROR@ },
      { label: '时限', value: '4 秒' },
      { label: '预算', value: '20 秒' },
      { label: '决策点', value: @POINTS@ },
    ]);
  });

  it('配置报错：decisions.error 是非空字符串时卡片只显示内核原文，一行都不显示；error 是空串不算报错', async () => {
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, ok({ decisions: { ...FULL.decisions, error: @ERROR_TEXT@ }, keys: FULL.keys }));
    expect(card()).not.toBeNull();
    // 标题「决策端（JEV）」在不在都不钉；除它之外卡片里只有内核原文（不加前缀、不加标点）
    expect(text(card()).replace(@TITLE@, '').trim()).toBe(@ERROR_TEXT@);
    expect(card()!.querySelector('dl')).toBeNull();
    expect(card()!.querySelectorAll('dt').length).toBe(0);
    fresh();
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, ok({ decisions: { error: '', mode: 'on' }, keys: [] }));
    expect(valueOf('模式')).toBe(@MODE_ON@);
  });

  it('配置读不出：只显示一行「没能读到决策端配置：命令 config show --json 返回退出码 N。」，messages 用「；」连接在同一个 <p> 里；没有 pre', async () => {
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, fail(3, ['ERROR: 配置写错了', 'WARN: 第二行']));
    const ps = Array.from(card()?.querySelectorAll('p') ?? []);
    expect(ps.length, '恰一个 <p>').toBe(1);
    const line = text(ps[0]);
    const head = @FAIL_PREFIX@ + '3。';
    const tail = 'ERROR: 配置写错了；WARN: 第二行';
    expect(line.startsWith(head)).toBe(true);
    expect(line.endsWith(tail)).toBe(true);
    expect(line.slice(head.length, line.length - tail.length).length, '报错行与 messages 之间至多一个分隔符').toBeLessThanOrEqual(1);
    expect(card()!.querySelector('pre')).toBeNull();
    expect(card()!.querySelector('dl')).toBeNull();
    fresh();
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, fail(7, []));
    expect(text(card()!.querySelector('p'))).toBe(@FAIL_PREFIX@ + '7。');
  });

  it('边界：端点只显示 origin（带端口）；mode 被遮成 <redacted> 是「—」；决策点空是「无」；keys 里没有 decisions 那一行或 value 不是对象是「缺省」；decisions 整个缺失不崩', async () => {
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, ok({
      decisions: { mode: '<redacted>', configured_mode: 'shadow', reason: 'configured', base_url: 'https://api.example.com:8443/v1?x=1',
        points: [], env_var_name: 'TYPESAFE_API_KEY' },
      keys: [{ key: 'other', value: { timeout_seconds: 9, budget_seconds: 9 } }],
    }));
    expect(labels()).toEqual(['模式', '配置的模式', '模型', '端点', '凭据变量', '凭据状态', '时限', '预算', '决策点']);
    expect(valueOf('模式')).toBe(@DASH@);
    expect(valueOf('配置的模式')).toBe('shadow');
    expect(valueOf('模型')).toBe(@DASH@);
    expect(valueOf('端点')).toBe('https://api.example.com:8443');
    expect(valueOf('决策点')).toBe(@NO_POINTS@);
    expect(valueOf('时限')).toBe(@DEFAULT@);
    expect(valueOf('预算')).toBe(@DEFAULT@);
    fresh();
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, ok({ decisions: { mode: 'on', reason: 'configured' }, keys: [
      { key: 'decisions', value: 'not-an-object' }, { key: 'plugins', value: { timeout_seconds: 30 } },
    ] }));
    expect(valueOf('时限')).toBe(@DEFAULT@);
    expect(valueOf('预算')).toBe(@DEFAULT@);
    fresh();
    render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, ok({ decisions: null, keys: [] }));
    expect(rows()).toEqual([
      { label: '模式', value: @DASH@ }, { label: '配置的模式', value: @DASH@ }, { label: '模型', value: @DASH@ },
      { label: '端点', value: @DASH@ }, { label: '凭据变量', value: @DASH@ }, { label: '凭据状态', value: @CRED_LOADING@ },
      { label: '时限', value: @DEFAULT@ }, { label: '预算', value: @DEFAULT@ }, { label: '决策点', value: @NO_POINTS@ },
    ]);
    expect(valueOf('时限')).toBe(@DEFAULT@);
  });

  it('只读卡里没有按钮、链接、输入框与 pre；卸载后到达的回应不写状态、不抛错；StrictMode 下照常显示', async () => {
    const out = render(<DecisionsCard />);
    await answer(@CONFIG_PATH@, ok(READY));
    await answer(@SECRETS_PATH@, ok(secretRows('TYPESAFE_API_KEY', 'env')));
    for (const selector of ['button', 'a', 'input', 'select', 'textarea', 'pre']) {
      expect(card()!.querySelector(selector), selector).toBeNull();
    }
    expect(text(card())).not.toContain('undefined');
    expect(text(card())).not.toContain('null');
    out.unmount();
    expect(card()).toBeNull();
    await answer(@SECRETS_PATH@, ok(secretRows('TYPESAFE_API_KEY', 'env')));
    expect(card()).toBeNull();
    fresh();
    render(<StrictMode><DecisionsCard /></StrictMode>);
    await answer(@CONFIG_PATH@, ok(READY));
    expect(valueOf('模式')).toBe(@MODE_OFF@);
    expect(valueOf('凭据状态')).toBe(@CRED_LOADING@);
  });

  it('夹具模式（liveClient 为 null）：卡片显示桩的默认样例；getConfig 的 command 逐字、数据与桩深相等；?mock=empty 给空样例；?mock=error 走报错行', async () => {
    setLiveClientForTests(null);
    render(<DecisionsCard />);
    await settle();
    expect(valueOf('模式')).toBe(@MODE_SHADOW@);
    expect(valueOf('配置的模式')).toBe('shadow');
    expect(valueOf('模型')).toBe('jev-1.13.0');
    expect(valueOf('端点')).toBe('https://api.typesafe.ai');
    expect(valueOf('凭据变量')).toBe('TYPESAFE_API_KEY');
    expect(valueOf('凭据状态')).toBe(@CRED_MISSING@);
    expect(valueOf('决策点')).toBe(@POINTS@);
    expect(labels()).not.toContain('未生效的原因');
    // 默认样例 = 导出里 decisions 是对象的那一个（空样例 { decisions: null, keys: [] } 就算排在它前面也不挑错）
    const sample = Object.values(mockConfig).find((v) => v !== null && typeof v === 'object' && 'decisions' in (v as object)
      && (v as { decisions?: unknown }).decisions !== null && typeof (v as { decisions?: unknown }).decisions === 'object') as {
      decisions: { mode: string; reason: string };
      keys: Array<{ key: string; value: { timeout_seconds: number; budget_seconds: number } }>;
    };
    expect(sample, 'mock/config.ts 导出一份带 decisions 的默认样例').toBeDefined();
    const row = sample.keys.find((item) => item.key === 'decisions');
    expect(row, '样例的 keys 里有 key=decisions 的一行').toBeDefined();
    expect(sample.decisions.mode).toBe('shadow');
    expect(sample.decisions.reason).toBe('configured');
    expect(valueOf('时限')).toBe(`${row!.value.timeout_seconds} 秒`);
    expect(valueOf('预算')).toBe(`${row!.value.budget_seconds} 秒`);
    expect(calls.length, '夹具模式不发请求').toBe(0);
    cleanup();
    const env = (await getConfig()) as Envelope<unknown>;
    expect(env.ok).toBe(true);
    expect(env.command).toEqual(@CONFIG_COMMAND@);
    expect(env.data).toEqual(sample);
    window.location.hash = '#/roles?mock=empty';
    const empty = (await getConfig()) as Envelope<unknown>;
    expect(empty.ok).toBe(true);
    expect(empty.data).toEqual({ decisions: null, keys: [] });
    window.location.hash = '#/roles?mock=error';
    const failed = (await getConfig()) as Envelope<unknown>;
    expect(failed.ok).toBe(false);
    expect(failed.command).toEqual(@CONFIG_COMMAND@);
    expect(typeof failed.exit_code).toBe('number');
    render(<DecisionsCard />);
    await settle();
    const ps = Array.from(card()?.querySelectorAll('p') ?? []);
    expect(ps.length).toBe(1);
    const line = text(ps[0]);
    expect(line.startsWith(@FAIL_PREFIX@ + String(failed.exit_code) + '。')).toBe(true);
    expect(line.endsWith(failed.messages.join('；'))).toBe(true);
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针三（服务）：configDecisionsData 的投影、两个校验器、GET /api/v1/config 的放行与遮蔽
# ---------------------------------------------------------------------------

PROBE_FILL_SERVER = {
    "@DECISION_KEYS@": _js(list(DECISION_KEYS)),
    "@SECRET_KEYS@": _js(list(SECRET_KEYS)),
    "@ADDED_PATHS@": _js(["decisions,mode", "decisions,configured_mode", "decisions,reason", "decisions,marker_present",
                          "decisions,model", "decisions,base_url", "decisions,points,*", "decisions,battery_lock",
                          "decisions,error"]),
    "@KEPT_PATHS@": _js(["decisions,env_var_name", "decisions,secret,name", "decisions,secret,source",
                         "decisions,secret,store_mode", "decisions,secret,system_backend", "keys,[key=env_remove],value,*",
                         "keys,[key=env_keep],value,*", "keys,[key=decisions],value,api_key_env"]),
    "@TOKEN@": _js("sk-abcdefghijklmnopqrstuvwxyz0123456789"),
    "@REDACTED@": _js("<redacted>"),
    "@FILE_DIR@": _js("C:/secret/dir"),
    "@ERROR_TEXT@": PROBE_FILL_CARD["@ERROR_TEXT@"],
}

VITEST_PROBE_SERVER = r'''// T096 门禁探针三（服务）：redaction.ts 的 configDecisionsData 与两个校验器；GET /api/v1/config 的投影与白名单
// （替身内核：FAKE_KERNEL_JSON 给 stdout、FAKE_KERNEL_EXIT 给退出码）。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allowDecisionBaseUrl, allowDecisionModel, CONFIG_ALLOW, configDecisionsData } from "../src/redaction.ts";
import { envelopeOf, startApp, type StartedApp } from "./support.ts";

let started: StartedApp | null = null;
const setJson = (payload: unknown): void => {
  process.env["FAKE_KERNEL_JSON"] = JSON.stringify(payload);
};

beforeEach(() => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_STDERR"];
});

afterEach(async () => {
  delete process.env["FAKE_KERNEL_JSON"];
  delete process.env["FAKE_KERNEL_EXIT"];
  delete process.env["FAKE_KERNEL_STDERR"];
  await started?.dispose();
  started = null;
});

const REDACTED = @REDACTED@;
const TOKEN = @TOKEN@;
const FILE_DIR = @FILE_DIR@;

describe("T096 configDecisionsData", () => {
  it("只留 11 个键与 secret 的 4 个键（键的次序不钉）；其它顶层键不动；不就地删键", () => {
    const decisions = new Map<string, unknown>([
      ["mode", "on"], ["surplus", "x"],
      ["secret", new Map<string, unknown>([["name", "K"], ["file_dir", FILE_DIR], ["source", "env"]])],
      ...@DECISION_KEYS@.filter((key) => key !== "secret" && key !== "mode").map((key) => [key, `v:${key}`] as const),
    ]);
    // 上面先放 mode、surplus、secret，再补其余键：Map 保留首次插入的位置
    const keys = [["decisions"]];
    const parsed = new Map<string, unknown>([["decisions", decisions], ["keys", keys], ["version", "1.2.3"]]);
    const out = configDecisionsData(parsed) as Map<string, unknown>;
    expect(out).not.toBe(parsed);
    const projected = out.get("decisions") as Map<string, unknown>;
    expect([...projected.keys()].sort()).toEqual([...@DECISION_KEYS@].sort());
    expect(projected.get("surplus")).toBeUndefined();
    expect(projected.get("mode")).toBe("on");
    expect([...(projected.get("secret") as Map<string, unknown>).keys()]).toEqual(["name", "source"]);
    expect(out.get("keys")).toBe(keys);
    expect(out.get("version")).toBe("1.2.3");
    // 内核交出来的原对象一个键都没少
    expect([...decisions.keys()]).toContain("surplus");
    expect([...(decisions.get("secret") as Map<string, unknown>).keys()]).toEqual(["name", "file_dir", "source"]);
  });

  it("缺键不补 null；decisions 里没有的键不在投影里；secret 不是 Map 时原样保留", () => {
    const parsed = new Map<string, unknown>([["decisions", new Map<string, unknown>([["mode", "off"], ["secret", "str"]])]]);
    const out = configDecisionsData(parsed) as Map<string, unknown>;
    const projected = out.get("decisions") as Map<string, unknown>;
    expect([...projected.keys()]).toEqual(["mode", "secret"]);
    expect(projected.get("secret")).toBe("str");
    expect(projected.has("error")).toBe(false);
  });

  it("parsed 不是 Map、没有 decisions 键、decisions 不是 Map（含 null）都原样返回", () => {
    const scalar = "x";
    expect(configDecisionsData(scalar)).toBe(scalar);
    const list = [1, 2];
    expect(configDecisionsData(list)).toBe(list);
    const noDecisions = new Map<string, unknown>([["keys", [1]]]);
    expect(configDecisionsData(noDecisions)).toEqual(noDecisions);
    const notMap = new Map<string, unknown>([["decisions", "str"], ["keys", [1]]]);
    expect(configDecisionsData(notMap)).toEqual(notMap);
    const nullDecisions = new Map<string, unknown>([["decisions", null]]);
    expect(configDecisionsData(nullDecisions)).toEqual(nullDecisions);
  });
});

describe("T096 两个校验器与 CONFIG_ALLOW", () => {
  it("allowDecisionModel：字母数字开头、至多 100 个字符、只含 A-Za-z0-9._:/~-；令牌形状、空串、别的类型不放行", () => {
    for (const model of ["jev-1.13.0", "a", "openai/gpt-4", "a".repeat(100)]) {
      expect(allowDecisionModel(model), model).toBe(true);
    }
    for (const model of [TOKEN, "", "-leading", "has space", "a".repeat(101), null, 7, true]) {
      expect(allowDecisionModel(model as never), String(model)).toBe(false);
    }
  });

  it("allowDecisionBaseUrl：https 的主机（可带端口、结尾斜杠）与回环地址的 http 放行；路径、查询串、片段、用户名、非回环的 http、令牌形状、解析不出不放行", () => {
    for (const url of ["https://api.typesafe.ai", "https://api.typesafe.ai:8443", "https://api.typesafe.ai/", "http://127.0.0.1:8080", "http://localhost:3000"]) {
      expect(allowDecisionBaseUrl(url), url).toBe(true);
    }
    for (const url of ["http://example.com", "https://api.typesafe.ai/v1", "https://api.typesafe.ai/?x=1", "https://api.typesafe.ai#f", "https://u:p@api.typesafe.ai", "https://" + TOKEN, "not a url", "", null, 7]) {
      expect(allowDecisionBaseUrl(url as never), String(url)).toBe(false);
    }
  });

  it("CONFIG_ALLOW：既有八条在前、九条追加在后（路径逐字）；model 与 base_url 挂新校验器；file_dir 不登记", () => {
    const paths = CONFIG_ALLOW.map(([path]) => path.join(","));
    expect(paths.slice(0, @KEPT_PATHS@.length)).toEqual(@KEPT_PATHS@);
    expect(paths.slice(@KEPT_PATHS@.length)).toEqual(@ADDED_PATHS@);
    expect(CONFIG_ALLOW.find(([path]) => path.join(",") === "decisions,model")?.[1]).toBe(allowDecisionModel);
    expect(CONFIG_ALLOW.find(([path]) => path.join(",") === "decisions,base_url")?.[1]).toBe(allowDecisionBaseUrl);
    expect(paths).not.toContain("decisions,secret,file_dir");
  });
});

describe("T096 GET /api/v1/config", () => {
  it("合格的 decisions 摘要原样放行；多出来的键与 file_dir 不出现；其它顶层键照旧；keys 那一行原样", async () => {
    started = await startApp();
    const keyRow = { key: "decisions", source: "config", default: null, description: "决策端",
      value: { api_key_env: "TYPESAFE_API_KEY", model: "jev-1.13.0", timeout_seconds: 4, budget_seconds: 20, max_state_chars: 20000, points: ["report-screen"] } };
    setJson({
      decisions: { mode: "shadow", configured_mode: "shadow", reason: "configured", marker_present: false, model: "jev-1.13.0",
        base_url: "https://api.typesafe.ai:8443", points: ["report-screen", "mutation-equivalence", "run-health"],
        env_var_name: "TYPESAFE_API_KEY", battery_lock: null, api_key: TOKEN, surplus: "x",
        secret: { name: "TYPESAFE_API_KEY", source: "credential_store", store_mode: "system", system_backend: "windows-credential-manager", file_dir: FILE_DIR } },
      keys: [keyRow],
      version: "1.2.3",
      other: { keep: "yes", note: `token=${TOKEN}` },
    });
    const response = await started.get("/api/v1/config");
    expect(response.status).toBe(200);
    const body = await envelopeOf(response);
    expect(body["ok"]).toBe(true);
    const data = body["data"] as Record<string, unknown>;
    const decisions = data["decisions"] as Record<string, unknown>;
    // 内核这份没给 error：投影缺键不补，所以是 11 个键里去掉 error 的十个
    expect(Object.keys(decisions).sort()).toEqual([...@DECISION_KEYS@].filter((key) => key !== "error").sort());
    expect(decisions).toMatchObject({ mode: "shadow", configured_mode: "shadow", reason: "configured", marker_present: false,
      model: "jev-1.13.0", base_url: "https://api.typesafe.ai:8443", points: ["report-screen", "mutation-equivalence", "run-health"],
      env_var_name: "TYPESAFE_API_KEY", battery_lock: null });
    expect(Object.keys(decisions["secret"] as object).sort()).toEqual([...@SECRET_KEYS@].sort());
    expect((data["keys"] as unknown[])[0]).toEqual(keyRow);
    expect(data["version"]).toBe("1.2.3");
    expect(data["other"]).toMatchObject({ keep: "yes", note: "token=" + REDACTED });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(FILE_DIR);
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain("surplus");
  });

  it("越界的枚举、令牌形状的 model 与 base_url 变成 <redacted>；error 的内核原文照旧；不合格的值一个都不放出来", async () => {
    started = await startApp();
    const error = @ERROR_TEXT@;
    setJson({
      decisions: { mode: "turbo", configured_mode: "Shadow", reason: "weird", marker_present: "yes", model: TOKEN,
        base_url: "https://" + TOKEN, points: ["report-screen", "nope", TOKEN], battery_lock: "nope", error,
        secret: { name: "TYPESAFE_API_KEY", source: "env", store_mode: "system", system_backend: null, file_dir: FILE_DIR } },
      keys: [{ key: "decisions", value: { api_key_env: TOKEN, timeout_seconds: 4.5, budget_seconds: 20 } }],
    });
    const response = await started.get("/api/v1/config");
    expect(response.status).toBe(200);
    const body = await envelopeOf(response);
    const raw = JSON.stringify(body);
    const decisions = (body["data"] as Record<string, unknown>)["decisions"] as Record<string, unknown>;
    expect(Object.keys(decisions).sort()).toEqual([...@DECISION_KEYS@].filter((key) => key !== "env_var_name").sort());
    expect(decisions).toMatchObject({ mode: REDACTED, configured_mode: REDACTED, reason: REDACTED, marker_present: REDACTED,
      model: REDACTED, base_url: REDACTED, points: ["report-screen", REDACTED, REDACTED], battery_lock: REDACTED, error });
    expect(JSON.parse(raw)).toBeDefined();
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain(FILE_DIR);
    const keys = (body["data"] as Record<string, unknown>)["keys"] as Array<Record<string, unknown>>;
    expect(keys[0]?.["value"]).toMatchObject({ api_key_env: REDACTED, timeout_seconds: 4.5, budget_seconds: 20 });
  });

  it("退出码不是 0 但 stdout 是合法 JSON：照旧回 200 与投影后的 JSON；退出 0 却解析不出回 500", async () => {
    started = await startApp();
    setJson({ decisions: { mode: "on", surplus: "x", secret: { name: "K", source: "none", file_dir: FILE_DIR } } });
    process.env["FAKE_KERNEL_EXIT"] = "3";
    const response = await started.get("/api/v1/config");
    expect(response.status).toBe(200);
    const decisions = ((await envelopeOf(response))["data"] as Record<string, unknown>)["decisions"] as Record<string, unknown>;
    expect(decisions).toEqual({ mode: "on", secret: { name: "K", source: "none" } });
    process.env["FAKE_KERNEL_JSON"] = "not json at all";
    delete process.env["FAKE_KERNEL_EXIT"];
    const broken = await started.get("/api/v1/config");
    expect(broken.status).toBe(500);
    expect(await broken.text()).toContain("内核输出不是合法的 JSON");
  });
});
'''

# ---------------------------------------------------------------------------
# 流水线：前端两份探针落在 desktop/web/gate-probe/ 下跑，服务探针落在 ts/packages/ui/test/ 下跑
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
    (REDACTION_REL, "configDecisionsData"),
    (CARD_REL, TITLE),
    (VIEW_REL, "DecisionsCard"),
)


def t096_marker_present():
    marks = {}
    for rel, token in MARKS:
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and token in strip_ts_comments(_read(path))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对仓库根；依赖与锁文件一个字节都不许动）
WATCHED = ("desktop/web/package.json", "desktop/web/package-lock.json", "ts/package.json", "ts/bun.lock")

# G01 的超时是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "npm ci --offline": 200, "probe": 150}

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀，落在哪个包里跑）
PROBES = {
    "logic": ("VITEST_PROBE_LOGIC", PROBE_FILL_LOGIC, ".test.ts", "web"),
    "card": ("VITEST_PROBE_CARD", PROBE_FILL_CARD, ".test.tsx", "web"),
    "server": ("VITEST_PROBE_SERVER", PROBE_FILL_SERVER, ".test.ts", "ts"),
}


def probe_source(key):
    """探针源码（合同文案占位已换成 JSON 字面量）。"""
    source_name, fill, _, _ = PROBES[key]
    source = globals()[source_name]
    for mark, value in fill.items():
        source = source.replace(mark, value)
    assert not re.search(r"@[A-Z_0-9]+@", source), f"探针 {key} 里还有没替换的占位"
    return source


def _write_and_run(pipe, key, argv, cwd, env, deadline, path):
    """把探针落到 path（写完就跑，finally 里删），结果记进 pipe.steps[f"probe:{key}"]。"""
    remaining = deadline - time.monotonic()
    if remaining <= 5:
        pipe.skipped[key] = f"整体预算 {PIPELINE_BUDGET}s 已用完，探针 {key} 未运行"
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(probe_source(key), encoding="utf-8", newline="\n")
    pipe.probe_files[key] = path.name
    try:
        code, timed_out, out, seconds = run_capture(argv, cwd, min(STEP_CAPS["probe"], remaining), env)
        pipe.steps[f"probe:{key}"] = Step(f"probe:{key}", argv, code, timed_out, out, seconds)
    finally:
        try:
            path.unlink()
        except FileNotFoundError:
            pass
        if path.exists():
            pipe.leftovers.append(str(path))


def _run_web_probes(pipe, npm, env, deadline):
    """两份前端探针落在 desktop/web/gate-probe/ 下（合 vite.config.ts 的 test.include），cwd 是 desktop/web；
    依赖不在才跑 npm ci（含 --offline 兜底）。"""
    if (WEB / "node_modules" / "vitest").is_dir():
        pipe.steps["npm ci"] = Step("npm ci", [], 0, False, "node_modules 已在，未重装依赖", 0.0)
    else:
        for label, argv in (("npm ci", [npm, "ci"]), ("npm ci --offline", [npm, "ci", "--offline"])):
            remaining = deadline - time.monotonic()
            if remaining <= 5:
                pipe.skipped["logic"] = pipe.skipped["card"] = f"整体预算 {PIPELINE_BUDGET}s 已用完，{label} 未运行"
                return
            code, timed_out, out, seconds = run_capture(argv, WEB, min(STEP_CAPS[label], remaining), env)
            pipe.steps[label] = Step(label, argv, code, timed_out, out, seconds)
            if code == 0:
                break
    if not any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0 for k in ("npm ci", "npm ci --offline")):
        for key in ("logic", "card"):
            pipe.skipped[key] = "npm ci（含 --offline 兜底）失败，探针未运行"
        return
    probe_dir = WEB / "gate-probe"
    for key in ("logic", "card"):
        suffix = PROBES[key][2]
        name = f"probe-{uuid.uuid4().hex[:12]}-t096-{key}{suffix}"
        _write_and_run(pipe, key, [npm, "test", "--", f"gate-probe/{name}"], WEB, env, deadline, probe_dir / name)
    try:
        probe_dir.rmdir()
    except OSError:
        pass
    if probe_dir.exists():
        pipe.leftovers.append(str(probe_dir))


def _run_ts_probe(pipe, node, env, deadline):
    """服务探针落在 ts/packages/ui/test/ 下（合 ts/vitest.config.ts 的 test.include），cwd 是 ts。
    ts 的依赖不在不装（合同 Setup S01 必须先跑）：探针记成未运行，由用例以断言失败报出。"""
    if not (TS / "node_modules" / "vitest").is_dir() or node is None:
        pipe.skipped["server"] = "ts 的依赖不在（ts/node_modules/vitest）或 PATH 上没有 node：先在 ts/ 下跑 bun install --frozen-lockfile（合同 Setup S01），服务探针未运行"
        return
    name = f"probe-{uuid.uuid4().hex[:12]}-t096-server{PROBES['server'][2]}"
    _write_and_run(pipe, "server", [node, "node_modules/vitest/vitest.mjs", "run", f"packages/ui/test/{name}",
                                     "--maxWorkers=4", "--minWorkers=1"], TS, env, deadline,
                   TS / "packages" / "ui" / "test" / name)


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未起 vitest"
        return pipe
    present, marks = t096_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T096 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 redaction.ts 的 configDecisionsData、roles-DecisionsCard.tsx 的「决策端（JEV）」与 RolesView 的 "
                       "<DecisionsCard /> 都放进去之后，流水线才会运行三份探针")
        return pipe
    npm = shutil.which("npm")
    node = shutil.which("node")
    if npm is None or node is None:
        pipe.reason = "PATH 上找不到 npm 或 node（vitest 用 node 起）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.status_before = git_status_set()
    pipe.watched_before = {name: file_digest(REPO_ROOT / name) for name in WATCHED}
    try:
        _run_web_probes(pipe, npm, env, deadline)
        _run_ts_probe(pipe, node, env, deadline)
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
    """Q1：依赖在位（不在就 npm ci，含 --offline 兜底）之后三份探针都跑了；依赖与锁文件一个字节没动；探针文件没有留下。"""
    # 探针源码自检（基线上也走到这一步）：合同文案的占位都替换得掉——漏一项要到候选上才在夹具里抛，五条全成夹具错误
    for key in PROBES:
        probe_source(key)
    assert pipeline.ran, pipeline.reason
    for label, step in pipeline.steps.items():
        if label.startswith("npm ci"):
            assert step.code == 0, f"{label} 退出码 {step.code}：{step.tail}"
    assert pipeline.watched_before == pipeline.watched_after, "流水线不许改动两个包的依赖文件与锁文件"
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


def test_d01_server_probe(pipeline):
    """D01、D02（服务）：投影只留 11 个键与 secret 的 4 个键、缺键不补 null、其它顶层键不动、不就地删键、非 Map 原样返回；
    两个校验器的放行与拒收；CONFIG_ALLOW 既有八条在前、九条追加在后；GET /api/v1/config 上合格值原样、越界与令牌形状
    变成 <redacted>、file_dir 与多出来的键不出现、error 原文照旧、keys 那一行原样、退出码非 0 的合法 JSON 照旧回 200。"""
    assert_probe_ok(pipeline, "server")


def test_d02_logic_probe(pipeline):
    """D03、D04（纯函数）：三种模式、七种原因的说明逐字；端点只留 origin；决策点用「、」连接、空是「无」；
    秒数是「<数字> 秒」、缺的显示「缺省」；凭据三态与带来源标签的「已录入（…）」。"""
    assert_probe_ok(pipeline, "logic")


def test_d03_card_probe(pipeline):
    """D03、D04（卡片）：真实模式挂载时并行发两条请求（路径与时限逐字）；十个行标签与次序逐字；「未生效的原因」按条件出现；
    凭据状态四态（decisions 行优先、按名字兜底）；配置报错只显示内核原文；配置读不出只显示一行、messages 用「；」连接、
    没有 pre；端点只显示 origin、<redacted> 是「—」、没配的时限预算是「缺省」；没有按钮链接输入框；卸载后不写状态；
    夹具模式读桩，getConfig 的 command 逐字、数据与桩深相等、?mock=empty 与 ?mock=error 两个开关。"""
    assert_probe_ok(pipeline, "card")


