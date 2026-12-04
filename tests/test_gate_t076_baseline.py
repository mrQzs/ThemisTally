"""T076 战前门禁：插件核对接通内核；新建 profile 时模型可以从列出的模型里选（合同 t076-desktop-plugins-verify-models.v2）。

断言范围（DoD 对照；全部是读源码的静态记号，不用 ``pipeline`` 夹具、不起 npm——见交付信）：

- D01 / S01（合同步骤 2）：服务第 25 条读路由 ``api.plugins.verify`` → GET /api/v1/plugins-verify——路径、处理器、两条 argv
  模板与登记表条目逐字（空白不敏感），id 不合格回「插件 ID 不合法」且在起内核之前，排在表末、不标 public，白名单接进
  处理器；三处条数注释不再写「24 条」，第 25 条那一句逐字补在「第 24 条」之后；路径不是 /api/v1/plugins/verify。
- D02 / S02（合同步骤 3）：``PLUGINS_VERIFY_ALLOW`` 恰好 8 条路径、次序逐字，校验器照合同；``allowPluginId`` 导出且三个
  条件都在；两行变异锚点仍各出现一次。合格值放行、越界被遮的行为面由 V03 与战后白盒测试背书。
- S03、S04（合同步骤 5）：api.ts 的两个类型与 verifyPlugins()（真实模式与桩模式）；夹具文件的两个导出与样例覆盖面。
- S05（合同步骤 6）：hook ``usePluginVerify`` 与三个核对纯函数的导出与写法（静态记号；``export function`` 与 ``export const``
  箭头函数都认）。
- D03、D04 / S06（合同步骤 7）：页面、视图与抽屉的接线记号（可点的 Button、正在核对、失败块与 [重试]、核对结果、只显示
  对得上的结果、模块级引用、只 import type）。接线的两种写法都认：hook 挂在页面上（合同钉死的写法，页面经 ``verifyState``
  把 hook 的返回传给视图），或 hook 挂在视图里（页面把 ``verifyPlugins`` 作为 prop 传给视图）。
- D05 / S07（合同步骤 9）：模型字段的默认状态、[列出模型] 的文案与接线记号、RuntimeModels 只加 export、ProfileForm 换用新组件。
- S08（合同步骤 4、8、10）：点名的五份服务用例与三份前端用例都在，各带本片的关键断言。
- D07 / S09（合同步骤 11）：ui README 的结构表与路由表；两句被 t042、t072 钉着的历史说法照旧。
- D06 / S10（合同「兼容性」一节）：点名的旧断言已按写死的改法改过；t042 时限数组末五位的下标、取值与消息说法逐条钉（60、150、30、30、30）。
- 行为面（并发、重试、卸载、<redacted> 行的过滤、真内核对照）：本文件没有探针，由 V01、V03 的包内用例与战后白盒测试背书。
- D08、D10（范围、报告）由调度器范围门禁与审核端管，本文件不重复。

基线（313b475875）上这些目标都还没做：失败落在「文件不存在 / 记号不在 / 形状不对」这类断言上，不是导入或收集错误：
模块级只导入标准库，仓库文件的读取都在用例函数里。
"""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
WEB_REL = "desktop/web"
SRC_REL = f"{WEB_REL}/src"
R2_REL = f"{SRC_REL}/pages/readonly2"
WRITES_REL = f"{SRC_REL}/writes"

READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
UI_README_REL = "ts/packages/ui/README.md"
ROUTES_TEST_REL = "ts/packages/ui/test/routes-auth.test.ts"
RUNNER_TEST_REL = "ts/packages/ui/test/kernel-runner.test.ts"
ARGV_TEST_REL = "ts/packages/ui/test/argv-templates.test.ts"
VERIFY_ROUTES_TEST_REL = "ts/packages/ui/test/plugins-verify-routes.test.ts"
VERIFY_REAL_TEST_REL = "ts/packages/ui/test/plugins-verify-real.test.ts"
T010_REL = "tests/test_gate_t010_baseline.py"
T022_REL = "tests/test_gate_t022_baseline.py"
T042_REL = "tests/test_gate_t042_baseline.py"
T072_REL = "tests/test_gate_t072_baseline.py"
T073_REL = "tests/test_gate_t073_baseline.py"

API_REL = f"{SRC_REL}/api.ts"
MOCK_REL = f"{SRC_REL}/mock/plugins-verify.ts"
HOOK_REL = f"{R2_REL}/plugins-verify.ts"
LOGIC_REL = f"{R2_REL}/plugins-logic.ts"
VIEW_REL = f"{R2_REL}/plugins-PluginsView.tsx"
DRAWER_REL = f"{R2_REL}/plugins-PluginDrawer.tsx"
CSS_REL = f"{R2_REL}/plugins-styles.css"
PAGE_REL = f"{SRC_REL}/pages/PluginsPage.tsx"
FIELD_REL = f"{WRITES_REL}/ProfileModelField.tsx"
FIELD_CSS_REL = f"{WRITES_REL}/profile-model-field.css"
RUNTIME_MODELS_REL = f"{WRITES_REL}/RuntimeModels.tsx"
PROFILE_FORM_REL = f"{WRITES_REL}/ProfileForm.tsx"
API_TEST_REL = f"{WEB_REL}/tests/api-plugins-verify.test.ts"
VERIFY_TEST_REL = f"{WEB_REL}/tests/plugins-verify.test.tsx"
MODELS_TEST_REL = f"{WEB_REL}/tests/writes-profile-models.test.tsx"
R2_APP_TEST_REL = f"{WEB_REL}/tests/readonly2-app.test.tsx"
R2_PLUGINS_TEST_REL = f"{WEB_REL}/tests/readonly2-plugins.test.tsx"

# ---------------------------------------------------------------------------

# S01：路由名、路径、处理器、argv 模板与登记表条目（合同逐字；比对时去掉全部空白、单引号当双引号）
ROUTE = "api.plugins.verify"
PREV_ROUTE = "api.hub.letters.get"
ROUTE_PATH = "/api/v1/plugins-verify"
ROUTE_PIECES = (
    'exact("/api/v1/plugins-verify")',
    'at("api.plugins.verify", DEFAULT_TIMEOUT)',
    'badParam("插件 ID 不合法")',
    'searchParams.get("id")',
    '["plugins", "verify", "--json"]',
    '["plugins", "verify", id, "--json"]',
)
#: 合同步骤 2 的两条 argv 模板（空白不敏感；表末一条带不带尾逗号都认）
ARGV_WANT = ('"api.plugins.verify": ["plugins", "verify", "--json"]',
             '"api.plugins.verify.id": ["plugins", "verify", "example-plugin", "--json"]')
SPEC_WANT = '{ name: "api.plugins.verify", path: "/api/v1/plugins-verify", timeoutSeconds: DEFAULT_TIMEOUT }'
# readroutes.ts 里写「24 条」的三处（文件头、readRoutes() 说明、登记表说明）改掉之后不该再有
OLD_COUNT_NOTES = ("// 24 条只读数据路由", "建 24 条读路由", "24 条读路由的登记表")
LETTERS_NOTE_KEEP = ("本片加的 hub letters 读路由（第 24 条）：GET /api/v1/hub/letters/<T> → config hub letters "
                     "--task=<T> --json，时限 30 秒（DEFAULT_TIMEOUT）。")
VERIFY_NOTE_WANT = ("本片加的 plugins verify 读路由（第 25 条）：GET /api/v1/plugins-verify?id=<插件 id> → "
                    "plugins verify [--id] --json，时限 30 秒（DEFAULT_TIMEOUT）。")

# S02：8 条路径，次序逐字
ALLOW_PATHS = [
    ["ok"],
    ["plugins_root_link"],
    ["plugins", "*", "id"],
    ["plugins", "*", "lock"],
    ["plugins", "*", "resource"],
    ["plugins", "*", "problems", "*"],
    ["not_installed", "*"],
    ["problems", "*"],
]
LOCK_ENUM = 'allowEnum("一致", "漂移", "无效", "本轮不支持")'
RESOURCE_ENUM = 'allowEnum("一致", "不一致", null)'
BOOL_ENUM = "allowEnum(true, false)"
ALLOW_VALIDATORS = [BOOL_ENUM, BOOL_ENUM, "allowPluginId", LOCK_ENUM, RESOURCE_ENUM,
                    "allowPreviewText", "allowPreviewText", "allowPreviewText"]
#: 插件 id 的形状（readroutes.ts 的 PLUGIN_ID_RE，合同要求 redaction.ts 里是同一形状）
PLUGIN_ID_SHAPE = r"/\^\[a-z\]\[a-z0-9-\]\{0,63\}\$/u"
# redaction.ts 的两行变异锚点：全文件各只能出现一次
ANCHORS = ('[["running_turns", "*"], allowPreviewText],',
           '[["hub_changes", "*", "after", "model"], allowPreviewName],')

# S03：api.ts 的两个类型与读函数（合同逐字）
VERIFY_ROW_FIELDS = "id: string; lock: string; resource: string | null; problems: string[];"
VERIFY_DATA_FIELDS = ("ok: boolean; plugins_root_link: boolean; plugins: PluginsVerifyRow[]; "
                      "not_installed: string[]; problems: string[];")
API_PIECES = ('client.get<PluginsVerifyData>("/api/v1/plugins-verify"',
              'read([\'plugins\', \'verify\', \'--json\']',
              'read([\'plugins\', \'verify\', id, \'--json\']')
#: 真实模式的时限 30 秒（client.get 的第三个实参）
LIVE_TIMEOUT = re.compile(r"client\.get<PluginsVerifyData>\(\"/api/v1/plugins-verify\"[^;]{0,80},\s*30\)")

# S05：hook 与纯函数
HOOK_TYPE_WANT = "export type PluginVerifyReader = (id?: string) => Promise<Envelope<PluginsVerifyData>>;"
HOOK_KEYS = ("running", "results", "failure", "failedId", "run", "clearFailure")
#: 判据的宽写法（函数体保留空白）：isArray 的实参以 plugins 结尾（data.plugins、env.data?.plugins、解构出来的 plugins 都认）；
#: reload 被调用或被当回调交出去
LOOSE_FORMS = {
    "按 data.plugins 是数组判有没有核对结果": r"Array\.isArray\(\s*[\w$.?]*plugins\s*\)",
    "成功后调 reload 刷新列表": r"(?<![\w$])reload\s*\)",
}
PURE_FUNCTIONS = ("verifyRowMatches", "verifyPassed", "verifyNotPassedWords")
MATCH_WANT = 'row.lock === result.lock && row.resource === (result.resource ?? "-")'
PASS_WANT = 'result.lock === "一致" && result.resource === "一致"'
NOT_PASSED_WORDS = ("锁", "资源", "未核对")

# S06：页面、视图、抽屉
COLUMN_HEADERS = ("ID", "版本", "启用", "锁", "资源", "缺的权限", "状态", "操作")
VIEW_TEXTS = ("核对通过", "核对未过", "正在核对…", "重新核对", "重试", "没能核对：命令（", "返回退出码",
              "没有收到服务的回应")
PAGE_TEXTS = ("核对全部", "正在核对…")

# S07：模型字段
FIELD_PROPS = ("runtime", "adapter", "model", "onChange", "help", "error", "validModel")
FIELD_TEXTS = ("列出模型", "正在列出模型…", "手填…", "没能列出模型")
MODEL_HELP = "手填的模型没有核实"

# 合同禁用的写法（新源码连注释都算）；api.ts 的值只能由 PluginsPage 引（readonly2 与夹具对 api.ts 只许 import type）
BANNED_WORDS = ("fetch", "EventSource", "WebSocket", "XMLHttpRequest", "innerHTML", "eval(")
NEW_SOURCES = (MOCK_REL, HOOK_REL, FIELD_REL)
TYPE_ONLY_API = (MOCK_REL, HOOK_REL, LOGIC_REL, VIEW_REL, DRAWER_REL, "desktop/web/src/pages/readonly2/common-readers.ts")
API_SPECS = {MOCK_REL: "../api", HOOK_REL: "../../api", LOGIC_REL: "../../api", VIEW_REL: "../../api",
             DRAWER_REL: "../../api", "desktop/web/src/pages/readonly2/common-readers.ts": "../../api"}

# S09：ui README
README_ROW_OLD = "28 条读路由的表"
README_ROW_NEW = "29 条读路由的表"
README_KEEP = ("本片加的 23 条只读数据路由", "23 条读路由、预览、14 条写路由")

# S10：合同「兼容性」第 3 条写死的 t042 时限数组末七位（下标、取值与消息里的说法；真值见 kernel-runner.test.ts 的时限数组）
T042_TAIL = (
    ('if values[-9] not in ("60", "QUIZS_PROVIDERS_TIMEOUT"):', "倒数第九个值应是 60（providers），实际 {values[-9]}"),
    ('if values[-8] not in ("150", "QUIZS_LIVE_TIMEOUT"):', "倒数第八个值应是 150（live），实际 {values[-8]}"),
    ('if values[-7] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第七个值应是 30（hub status），实际 {values[-7]}"),
    ('if values[-6] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第六个值应是 30（hub letters），实际 {values[-6]}"),
    ('if values[-5] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第五个值应是 30（plugins verify），实际 {values[-5]}"),
    ('if values[-4] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第四个值应是 30（hub inbox），实际 {values[-4]}"),
    ('if values[-3] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第三个值应是 30（hub metrics），实际 {values[-3]}"),
    ('if values[-2] not in ("30", "DEFAULT_TIMEOUT"):', "倒数第二个值应是 30（hub turns），实际 {values[-2]}"),
    ('if values[-1] not in ("30", "DEFAULT_TIMEOUT"):', "最后一个值应是 30（hub reports），实际 {values[-1]}"),
)
#: t042 的条数正则记号（兼容性第 3 条）：t042 源码里是原始字符串，文件文本里只有一个反斜杠（r"27\s*条"）。
#: 这里必须用原始字符串写：非原始字符串里写四个反斜杠是两个反斜杠的字面，跟谁都比不上（T076 热修补）。
T042_COUNT_NEW = r'r"29\s*条"'
T042_COUNT_OLD = r'r"28\s*条"'
#: 同一个记号写在 t073 的 Python 源码里：非原始字符串 'r"27\\s*条"'（文件文本里两个反斜杠、值里一个）或原始字符串，两种都认
T073_COUNT_NEW = (r'r"29\\s*条"', r'r"29\s*条"')
T073_COUNT_OLD = (r'r"28\\s*条"', r'r"28\s*条"')

# ---------------------------------------------------------------------------

_RE_EXPORT = "[A-Za-z_$][\\w$]*"


def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def read_rel(rel):
    return _read(REPO_ROOT / rel)


def need_file(rel):
    """断言仓库里的文件存在，返回相对路径。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有，T076 的新文件）"
    return rel


def _squash(text):
    """去掉全部空白后的文本（逐字写法用空白不敏感比对）。"""
    return re.sub(r"\s+", "", text)


def _one_quote(text):
    """单引号写法一律当双引号（逐字比对只看内容）。"""
    return text.replace("'", '"')


def _flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return _squash(_one_quote(text))


def _block(text, start_marker, end_marker="\n]"):
    """从 start_marker 起到 end_marker 止的一段（数组字面量切片用）。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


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


def _exports(text, name):
    """文件导出了名为 name 的函数：export function 与 export const 箭头函数都认。"""
    return bool(re.fullmatch(_RE_EXPORT, name)) and bool(
        re.search(r"export\s+(?:async\s+)?(?:function\s+" + re.escape(name) + r"\b|const\s+" + re.escape(name) + r"\b)", text))


def _type_body(text, name):
    """export interface <name> { … } 或 export type <name> = { … } 的大括号里那一截（找不到给空串）。"""
    m = re.search(r"export\s+(?:interface|type)\s+" + re.escape(name) + r"\s*=?\s*\{", text)
    if not m:
        return ""
    end = text.find("\n}", m.end())
    return text[m.end():end if end >= 0 else len(text)]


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


def _enum_shape(src):
    """枚举校验器的比对形：空白、引号写法与调用里的尾逗号都不计。"""
    return re.sub(r",+\)", ")", _flat(src))


def _importing(text, module_spec, names):
    """去注释后的 text 里有一条从 module_spec 的 import，且 names 都在这条 import 的大括号里。"""
    found = [False] * len(names)
    for m in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]" + re.escape(module_spec) + r"['\"]", strip_ts_comments(text)):
        for index, name in enumerate(names):
            if re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", m.group(1)):
                found[index] = True
    return found


def _route_block(text, route):
    """readRoutes() 里名为 route 的那一项（从 name 起到收尾的 },），单引号当双引号；找不到给空串。"""
    m = re.search(r"name:\s*['\"]" + re.escape(route) + r"['\"]", text)
    if not m:
        return ""
    end = text.find("},", m.end())
    return _one_quote(text[m.start():end if end >= 0 else len(text)])


def _after(text, later, earlier):
    """later 在 text 里出现在 earlier 之后（两者都在才算）。"""
    return text.find(earlier) >= 0 and text.find(later) > text.find(earlier)


def _enum_of(text, validator):
    """枚举校验器的取值：直接写 allowEnum(...) 的照抄；引用模块级常量的给它的初始值；认不出给空串。"""
    if "allowEnum(" in validator:
        return validator
    m = re.search(r"const\s+" + re.escape(validator) + r"\b\s*(?::[^=\n]*)?=\s*(allowEnum\s*\([^;]*?\))", text)
    return m.group(1) if m else ""


def _brace_body(code, open_at):
    """code[open_at] 是函数体的左大括号：返回括号里的那一截（字符串字面量里的括号不计；配不上就取到下一个顶层 export）。"""
    depth = 0
    quote = ""
    i = open_at
    while i < len(code):
        ch = code[i]
        if quote:
            if ch == "\\":
                i += 2
                continue
            if ch == quote:
                quote = ""
        elif ch in "\"'`":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return code[open_at + 1:i]
        i += 1
    end = code.find("\nexport ", open_at)
    return code[open_at + 1:end if end >= 0 else len(code)]


#: 箭头函数的参数：带括号的参数表或单个参数名，后面可跟返回类型
_ARROW_PARAMS = r"(?:\([^)]*\)|[\w$]+)\s*(?::[^{};=]*)?=>"


def _function_body(code, name):
    """导出的 name 的函数体：export function <name>(…) {…} 与 export const <name> = (…) => {…}（async 也认）都认；
    箭头函数没有大括号时取到下一个顶层声明止；找不到给空串。"""
    if not re.fullmatch(_RE_EXPORT, name):
        return ""
    n = re.escape(name)
    decl = re.search(
        r"export\s+(?:async\s+)?function\s+" + n + r"\s*\([^)]*\)[^{};]*\{"
        r"|export\s+const\s+" + n + r"\b[^=;\n]*=\s*(?:async\s*)?" + _ARROW_PARAMS + r"\s*\{?", code)
    if not decl:
        return ""
    if code[decl.end() - 1] == "{":
        return _brace_body(code, decl.end() - 1)
    end = code.find("\nexport ", decl.end())
    return code[decl.end():end if end >= 0 else len(code)]


def _exported(code, name):
    """导出了名为 name 的函数或类型：export function / const / type / interface，或末尾的 export { … } 清单都认。"""
    if not re.fullmatch(_RE_EXPORT, name):
        return False
    n = re.escape(name)
    return bool(re.search(r"export\s+(?:async\s+)?(?:function\s+|const\s+|type\s+|interface\s+)" + n + r"\b", code)
                or re.search(r"export\s*\{[^}]*?(?<![.\w$])(?:type\s+)?" + n + r"\b", strip_ts_comments(code), re.S))


def _fields(text):
    """类型字段的比对形：空白、分号与逗号都不计（单行、多行写法都认）。"""
    return re.sub(r"[\s;,]", "", text)


def _s11_required(text, read_line):
    """旧门禁 S11 里「读出某个文件」（read_line）之后、下一条 for old in ( 之前的那一段：它核对那个文件的应含清单
    （清单之外合同没点名要改，不查）。找不到给空串。"""
    at = text.find(read_line)
    end = text.find("for old in (", at)
    return text[at:end] if at >= 0 and end > at else ""


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

#: 只许出现在 api.plugins.verify 路由项里的逐字片段（id 的校验、两种 argv、白名单）
ROUTE_BLOCK_PIECES = ('badParam("插件 ID 不合法")', 'searchParams.get("id")',
                      '["plugins", "verify", "--json"]', '["plugins", "verify", id, "--json"]')


def test_s01_service_route():
    """S01 / D01（合同步骤 2）：readroutes.ts 加 GET /api/v1/plugins-verify——路径逐字、处理器（可选查询参数 id、
    不合格回「插件 ID 不合法」且在 jsonRoute 之前、两种 argv、白名单 PLUGINS_VERIFY_ALLOW、时限 DEFAULT_TIMEOUT）、
    两条 argv 模板与登记表那一行逐字（空白不敏感）；路由、argv 两条与 SPECS 一条（一条路由一行、只加一条）都排在
    api.hub.letters.get 之后，不标 public；
    路径不是 /api/v1/plugins/verify；三处「24 条」的旧说法不在了、写 25 条，「（第 24 条）」原文保留并补上第 25 条那一句；
    去注释后不出现 WRITE。401、退出 1 时 ok 为假与不起内核的行为面由 V03 与战后白盒测试背书。"""
    need_file(READROUTES_REL)
    text = read_rel(READROUTES_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for piece in ('exact("/api/v1/plugins-verify")', 'at("api.plugins.verify", DEFAULT_TIMEOUT)') + ARGV_WANT + (SPEC_WANT,):
        if _flat(piece) not in flat:
            problems.append(f"readroutes.ts 应含逐字片段（空白不敏感）：{piece}")
    route = _route_block(text, ROUTE)
    if not route:
        problems.append(f'readRoutes() 应有 name: "{ROUTE}" 的路由项（基线上还没有）')
    else:
        route_flat = _flat(strip_ts_comments(route))
        for piece in ROUTE_BLOCK_PIECES:
            if _flat(piece) not in route_flat:
                problems.append(f"新路由项应含逐字片段（空白不敏感）：{piece}")
        if "PLUGINS_VERIFY_ALLOW" not in route_flat:
            problems.append("新路由项应把白名单 PLUGINS_VERIFY_ALLOW 交给 jsonRoute（多行写也认）")
        if re.search(r"\bpublic\b", strip_ts_comments(route)):
            problems.append("新路由不标 public（不带会话 401）")
        if not 0 <= route.find("插件 ID 不合法") < route.find("jsonRoute"):
            problems.append('路由项里 badParam("插件 ID 不合法") 应在 jsonRoute 之前（不合格不起内核）')
    if "/api/v1/plugins/verify" in code:
        problems.append("路径必须是 /api/v1/plugins-verify（/api/v1/plugins/verify 会被 api.plugins.show 的正则抢走）")
    routes = _block(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    names = re.findall(r'name:\s*"([^"]+)"', _one_quote(routes))
    if ROUTE not in names or PREV_ROUTE not in names or names.index(ROUTE) <= names.index(PREV_ROUTE):
        problems.append(f"readRoutes() 里 {ROUTE} 应排在 {PREV_ROUTE} 之后（追加在表末）")
    elif names.count(ROUTE) != 1:
        problems.append(f"readRoutes() 里 {ROUTE} 只应有一条路由（argv 模板两条、路由一条）")
    # 合同步骤 2：READ_ROUTE_ARGV 末尾加两条（api.plugins.verify 与 api.plugins.verify.id）；READ_ROUTE_SPECS 一条路由
    # 一行、只加一行（条数仍是 25，t072、t073 钉着 toHaveLength(25)）——SPECS 只查 api.plugins.verify 一条、且只有一条。
    argv_block = _flat(strip_ts_comments(_block(text, "export const READ_ROUTE_ARGV", "\n}")))
    if not all(_after(argv_block, f'"{key}":', f'"{PREV_ROUTE}":') for key in (ROUTE, ROUTE + ".id")):
        problems.append(f"READ_ROUTE_ARGV 里 api.plugins.verify 两条应排在 {PREV_ROUTE} 之后（追加在表末）")
    specs = _flat(strip_ts_comments(_block(text, "export const READ_ROUTE_SPECS", "\n];")))
    if specs.count(f'name:"{ROUTE}"') != 1 or not _after(specs, f'name:"{ROUTE}"', f'name:"{PREV_ROUTE}"'):
        problems.append(f"READ_ROUTE_SPECS 里应只有一条 {ROUTE}，且排在 {PREV_ROUTE} 之后（追加在表末）")
    if not re.search(r"import\s*\{[^}]*\bPLUGINS_VERIFY_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction" 引入 PLUGINS_VERIFY_ALLOW')
    for old in OLD_COUNT_NOTES:
        if old in text:
            problems.append(f"readroutes.ts 的「{old}」应改成 29 条")
    if text.count("29 条") < 3:
        problems.append("readroutes.ts 的三处条数注释应写「29 条」")
    squashed = _squash(text)
    letters_at = squashed.find(_squash(LETTERS_NOTE_KEEP))
    note_at = squashed.find(_squash(VERIFY_NOTE_WANT))
    if letters_at < 0:
        problems.append("「本片加的 hub letters 读路由（第 24 条）…」原文应保留")
    if note_at < 0 or note_at < letters_at:
        problems.append("「（第 24 条）」之后应补上逐字的一句：" + VERIFY_NOTE_WANT)
    for keep in ("api.hub.roles.get 是第 20 条", "本片加的 hub status 读路由（第 23 条）"):
        if keep not in text:
            problems.append(f"「{keep}」原文应保留")
    if re.search(r"\bWRITE\b", code):
        problems.append("去注释后不应出现 WRITE")
    fail_if(problems, "服务路由（S01）")


def test_s02_whitelist_allow():
    """S02 / D02（合同步骤 3）：redaction.ts 导出 PLUGINS_VERIFY_ALLOW，恰好 8 条路径、次序逐字，每条的校验器照合同
    （枚举取值逐字、可空枚举带 null、自由文字沿用 allowPreviewText）；allowPluginId 导出且三个条件都在（字符串、合插件 id 的
    形状、不像凭据）；注释里写明取值出处；两行变异锚点仍各出现一次。合格值放行、越界被遮的行为面由 V03 与战后白盒测试背书。"""
    need_file(REDACTION_REL)
    text = read_rel(REDACTION_REL)
    block = _block(text, "export const PLUGINS_VERIFY_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const PLUGINS_VERIFY_ALLOW: AllowList = [ … ]（基线上还没有）"
    entries = _allow_entries(block)
    paths = [[a or b for a, b in re.findall(r"\"([^\"]+)\"|'([^']+)'", path_src)] for path_src, _ in entries]
    assert len(paths) == 8, f"PLUGINS_VERIFY_ALLOW 应恰好 8 条路径，实际 {len(paths)}"
    assert paths == ALLOW_PATHS, f"路径或次序与合同不符：\n{paths}"
    code = strip_ts_comments(text)
    problems = []
    for index, (_, validator) in enumerate(entries):
        name = validator.strip()
        want = ALLOW_VALIDATORS[index]
        if want.startswith("allowEnum("):
            got = _enum_of(code, name)
            if _enum_shape(got) != _enum_shape(want):
                problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器应是 {want}，"
                                f"实际 {got[:90] or name + '（找不到它的 const 定义）'}")
        elif name != want:
            problems.append(f"第 {index + 1} 条 {ALLOW_PATHS[index]} 的校验器应是既有的 {want}，实际 {name[:60]}")
    if not _exports(code, "allowPluginId"):
        problems.append("redaction.ts 应导出 allowPluginId（基线上还没有）")
    else:
        body = _flat(_function_body(code, "allowPluginId"))
        for pattern, meaning in ((r"typeof\w+(?:===|!==)\"string\"", "是字符串（正写 === 与早退的 !== 都认）"),
                                 (r"!tokenShaped\(\w+\)", "不像凭据（tokenShaped 为假）"),
                                 (r"PLUGIN_ID_RE\.test\(\w+\)|" + PLUGIN_ID_SHAPE, "合插件 id 的形状")):
            if not re.search(pattern, body):
                problems.append(f"allowPluginId 应校验{meaning}，实际函数体：{body[:120]}")
    if not re.search(PLUGIN_ID_SHAPE, code):
        problems.append("redaction.ts 应有插件 id 的正则 /^[a-z][a-z0-9-]{0,63}$/u（与 readroutes.ts 同一形状）")
    decl_at = text.find("export const PLUGINS_VERIFY_ALLOW")
    if "plugins verify" not in text[max(0, decl_at - 4000):decl_at]:
        problems.append("PLUGINS_VERIFY_ALLOW 的说明注释应写明取值出处（内核 plugins verify --json 的输出形状）")
    for anchor in ANCHORS:
        if text.count(anchor) != 1:
            problems.append(f"变异锚点应一字不动、全文件只出现一次：{anchor}（实际 {text.count(anchor)} 次）")
    fail_if(problems, "白名单（S02）")


#: 桩模式交给 read() 的两条命令（写法不限，命令数组逐字）
ARGV_STUBS = ('["plugins", "verify", "--json"]', '["plugins", "verify", id, "--json"]')
#: 夹具样例的三行：两行锁与资源都「一致」，一行 docs-checks 漂移、不一致、带一句 problems
FIXTURE_ROW = 'id: "docs-checks"'


def test_s03_api_reader():
    """S03（合同步骤 5）：api.ts 导出 PluginsVerifyRow、PluginsVerifyData 两个类型与 verifyPlugins(id?)——真实模式逐字打
    /api/v1/plugins-verify、时限 30 秒；桩模式走 read()，命令是两条之一；夹具从 ./mock/plugins-verify 引（真的接进了读函数）；
    文件头的「14 个读函数」与既有读函数不动（t072 钉着文件头）。不带 id 时 URL 不带查询串由 V01 的用例背书。"""
    need_file(API_REL)
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    for name, body in (("PluginsVerifyRow", VERIFY_ROW_FIELDS), ("PluginsVerifyData", VERIFY_DATA_FIELDS)):
        got = _type_body(code, name)
        if not got:
            problems.append(f"api.ts 应导出 {name}（基线上还没有）")
        elif _fields(body) not in _fields(code):
            problems.append(f"{name} 的字段应逐字是 {body}")
    if not _exports(code, "verifyPlugins") or not re.search(
            r"verifyPlugins\s*(?:=\s*(?:async\s*)?)?\(\s*id\??\s*:\s*string", code):
        problems.append("api.ts 应导出 verifyPlugins(id?: string)（基线上还没有）")
    if _flat(API_PIECES[0]) not in flat:
        problems.append(f"verifyPlugins 的真实模式应含逐字片段「{API_PIECES[0]}」")
    elif not LIVE_TIMEOUT.search(flat):
        problems.append("verifyPlugins 真实模式的时限应是 30 秒（client.get 的第三个实参）")
    for piece in ARGV_STUBS:
        if _flat(piece) not in flat:
            problems.append(f"verifyPlugins 的桩模式应把命令「{piece}」交给 read()")
    if "read(" not in _flat(_function_body(code, "verifyPlugins")):
        problems.append("verifyPlugins 的桩模式应走 read()（命令可以先赋给变量再交给它）")
    if not _importing(text, "./mock/plugins-verify", ("PLUGINS_VERIFY_DATA", "EMPTY_PLUGINS_VERIFY")) == [True, True]:
        problems.append("api.ts 应从 ./mock/plugins-verify 引 PLUGINS_VERIFY_DATA 与 EMPTY_PLUGINS_VERIFY（夹具接进读函数）")
    mock_text = _flat(strip_ts_comments(read_rel(MOCK_REL))) if (REPO_ROOT / MOCK_REL).is_file() else ""
    # api.ts 本来就有 missingEnvelope（别的读函数在用）：要看的是 verifyPlugins 自己的函数体用没用它，或夹具里自带报缺信封
    stub = _flat(_function_body(code, "verifyPlugins"))
    if not re.search(r"missingEnvelope\s*\(", stub) and "missingEnvelope" not in mock_text \
            and "夹具里没有这份数据" not in mock_text:
        problems.append("桩按 id 过滤时不在表里的 id 应给报缺信封（照 getPlugin 的 missingEnvelope 写法）")
    if "14 个读函数" not in text[:800]:
        problems.append("api.ts 文件头应仍写「14 个读函数」（本片不改）")
    for keep in ("export function getPlugins(", "getHubLetters"):
        if _flat(keep) not in flat:
            problems.append(f"api.ts 的既有导出应保留：{keep}")
    fail_if(problems, "前端数据层（S03）")


def test_s04_mock_fixture():
    """S04（合同步骤 5）：mock/plugins-verify.ts 导出 PLUGINS_VERIFY_DATA 与 EMPTY_PLUGINS_VERIFY；样例三个字段齐全、三行里
    两行锁与资源都是「一致」、docs-checks 一行漂移且不一致并带一句 problems；空样例的 plugins 是空数组。"""
    need_file(MOCK_REL)
    text = read_rel(MOCK_REL)
    code = strip_ts_comments(text)
    problems = [f"夹具应导出 {name}" for name in ("PLUGINS_VERIFY_DATA", "EMPTY_PLUGINS_VERIFY")
                if f"export const {name}" not in code]
    data = _flat(_block(code, "export const PLUGINS_VERIFY_DATA", "};"))
    for key in ("ok:", "plugins_root_link:", "plugins:", "not_installed:", "problems:"):
        if key not in data:
            problems.append(f"PLUGINS_VERIFY_DATA 应含字段 {key[:-1]}")
    for piece in (FIXTURE_ROW, 'lock: "漂移"', 'resource: "不一致"'):
        if _flat(piece) not in data:
            problems.append(f"样例的 docs-checks 一行应含 {piece}")
    # data 是去空白的比对形：字面也得过 _flat 再去数（带着空格去数「lock: "一致"」永远数到 0，T076 热修补）
    if data.count(_flat('lock: "一致"')) < 2 or data.count(_flat('resource: "一致"')) < 2:
        problems.append("样例应有两行锁与资源都是「一致」")
    if not re.search(r'problems:\["[^"]+"', data):
        problems.append("样例应有一句 problems（不带像凭据的内容）")
    empty = _flat(_block(code, "export const EMPTY_PLUGINS_VERIFY", "};"))
    if "plugins:[]" not in empty:
        problems.append("EMPTY_PLUGINS_VERIFY 的 plugins 应是空数组")
    fail_if(problems, "夹具（S04）")


def test_s05_verify_logic_static():
    """S05（合同步骤 6）：plugins-verify.ts 导出 PluginVerifyReader 类型与 usePluginVerify(read)，返回六个键（running、results、
    failure、failedId、run、clearFailure）；判据写的是 data.plugins 是数组（不看 ok 与退出码）、成功后调 reload；plugins-logic.ts
    导出三个核对纯函数（对得上的判据、通过的判据逐字，不过的项写「锁…」「资源…」「未核对」），既有六个纯函数照旧；
    readonly2 与夹具对 api.ts 只 import type；新源码连注释都不出现禁用词。行为面由 V01 与战后白盒测试背书。"""
    need_file(HOOK_REL)
    text = read_rel(HOOK_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if _flat(HOOK_TYPE_WANT) not in flat:
        problems.append("plugins-verify.ts 应导出 export type PluginVerifyReader（合同逐字）")
    if not _exports(code, "usePluginVerify"):
        problems.append("plugins-verify.ts 应导出 usePluginVerify（基线上还没有）")
    else:
        body = _flat(_function_body(code, "usePluginVerify"))
        for key in HOOK_KEYS:
            if not re.search(r"(?<![\w$])" + re.escape(key) + r"(?![\w$])", body):
                problems.append(f"usePluginVerify 的返回里应有 {key}")
        raw = _function_body(code, "usePluginVerify")
        for pattern, meaning in ((r"Array\.isArray\(\s*\w+\.data\.plugins\)", "按 data.plugins 是数组判有没有核对结果"),
                                 (r"\breload\(", "成功后调 reload 刷新列表")):
            # 认调用时函数体要保留空白：去掉空白后 await reload() 会粘成一个词，词边界就认不出来
            if not re.search(pattern, raw) and not re.search(LOOSE_FORMS[meaning], raw):
                problems.append(f"usePluginVerify 应{meaning}，实际函数体：{body[:160]}")
    if "ReadonlyMap" not in code:
        problems.append("results 应是按插件 id 的 ReadonlyMap")
    need_file(LOGIC_REL)
    logic = read_rel(LOGIC_REL)
    lcode = strip_ts_comments(logic)
    lflat = _flat(lcode)
    for name in PURE_FUNCTIONS + ("enabledView", "lockView", "statusTone", "pluginAction", "drawerWarning", "joinList"):
        if not _exports(lcode, name):
            problems.append(f"plugins-logic.ts 应导出 {name}")
    for piece in (MATCH_WANT, PASS_WANT):
        if _flat(piece) not in lflat:
            problems.append(f"plugins-logic.ts 应含逐字片段「{piece}」")
    words = _flat(_function_body(lcode, "verifyNotPassedWords"))
    for word in NOT_PASSED_WORDS:
        if word not in words:
            problems.append(f"verifyNotPassedWords 应把不过的项写成「{word}…」")
    for rel in TYPE_ONLY_API:
        that = read_rel(rel)
        problems += [f"{rel}：{p}" for p in _api_imports_type_only(that, API_SPECS[rel])]
    for rel in NEW_SOURCES:
        that = read_rel(rel)
        for word in BANNED_WORDS:
            if word in that:
                problems.append(f"{rel} 连注释都不应出现 {word}")
    fail_if(problems, "核对逻辑（S05）")


def _tag_end(flat, start, tag):
    """flat[start:] 以 tag 开头：返回这个开标签之后的下标（属性里的大于号——箭头函数、泛型——不算标签结束；
    找不到给 -1）。"""
    depth = 0
    quote = ""
    i = start + len(tag)
    while i < len(flat):
        ch = flat[i]
        if quote:
            if ch == quote:
                quote = ""
        elif ch in "\"'`":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif ch == ">" and depth == 0:
            return i + 1
        i += 1
    return -1


def _open_tag(flat, label, tag="<Button", close="</Button>"):
    """label 所在的那个元素的开标签；找不到给空串。label 的每一处出现都试：句子里的同词（它之前最近的开标签
    已经闭合）不算，落在某个 tag 元素的属性里或开标签与闭标签之间才算——正文里先写一句「可以重试」再放
    [重试] 按钮时，取的仍是那个按钮的开标签。"""
    at = flat.find(label)
    while at >= 0:
        start = flat.rfind(tag, 0, at)
        if start >= 0 and flat.rfind(close, 0, at) <= start:
            end = _tag_end(flat, start, tag)
            if end > at or flat.find(close, end) > at:
                return flat[start:end]
        at = flat.find(label, at + 1)
    return ""


def _tag_tone_before(flat, label):
    """label 之前最近的一个 tone=… 的取值（用来认标签的色调）。"""
    at = flat.find(label)
    if at < 0:
        return ""
    tones = re.findall(r"tone=([^>]{0,80})", flat[max(0, at - 240):at])
    return tones[-1] if tones else ""


def test_s06_plugins_page_wiring():
    """S06 / D03、D04（合同步骤 7）：页面从 ../api 引 verifyPlugins；接线两种都认——hook 挂在页面上（合同钉死的写法：
    页面里 usePluginVerify(verifyPlugins)，经 verifyState={…} 把 hook 的返回传给视图），或 hook 挂在视图里（页面把
    verifyPlugins 作为 prop 传给视图）；load={getPlugins}、isEmpty 仍是
    模块级标识符；页首 [核对全部] 是 secondary、md 的 Button（图标仍是 ListChecksIcon 16），跑时写「正在核对…」并 disabled；
    空态说明能写失败。视图：不再出现 DisabledAction，抽屉底栏 [重新核对] 是 secondary、md 的 Button，顶部失败块的文字、
    messages 的 pre 与 [重试]，抽屉正文「核对结果」一节，状态格里「核对通过」success、「核对未过」danger，只显示对得上的结果
    （用 verifyRowMatches），列表的八列表头照旧。抽屉：核对结果与重试，既有读取三态照旧。"""
    for rel in (PAGE_REL, VIEW_REL, DRAWER_REL):
        need_file(rel)
    page = read_rel(PAGE_REL)
    pcode = strip_ts_comments(page)
    pflat = _flat(pcode)
    problems = []
    if not _importing(page, "../api", ("verifyPlugins",))[0]:
        problems.append("页面应从 ../api 引 verifyPlugins（视图不在运行时引 api）")
    view_code = strip_ts_comments(read_rel(VIEW_REL))
    page_hook = "usePluginVerify(" in pcode
    view_hook = "usePluginVerify(" in view_code
    if not page_hook and not view_hook:
        problems.append("页面应调用 usePluginVerify(verifyPlugins)（合同钉死的接线，从 ./readonly2/plugins-verify 引）")
    for token in ("load={getPlugins}", "ListChecksIcon") + PAGE_TEXTS:
        if _flat(token) not in pflat:
            problems.append(f"页面应含逐字片段「{token}」")
    if not re.search(r"isEmpty=\{[A-Za-z_$][\w$]*\}", pcode):
        problems.append("isEmpty 应仍是模块级函数标识符（不是内联箭头函数）")
    if "<ListChecksIconwidth={16}height={16}" not in pflat:
        problems.append("页首 [核对全部] 的图标应仍是 ListChecksIcon 16")
    if "DisabledAction" in pcode:
        problems.append("页面不再出现 DisabledAction（[核对全部] 接上了核对）")
    tag = _open_tag(pflat, "核对全部")
    for piece in ('variant="secondary"', 'size="md"'):
        if piece not in tag:
            problems.append(f"页首 [核对全部] 应是可点的 Button（{piece}）")
    if "disabled" not in pcode and "loading" not in pcode:
        problems.append("跑的时候 [核对全部] 应 disabled（或 loading）并写「正在核对…」")
    # 两种接线各查各的：hook 挂在页面上时，页面经 verifyState={…} 把 hook 的返回传给视图（合同钉死的写法）；
    # hook 挂在视图里时，页面把 verifyPlugins 作为 prop 传给视图。
    if page_hook:
        if not re.search(r"usePluginVerify\(\s*verifyPlugins\s*\)", pcode):
            problems.append("页面挂的 hook 应是 usePluginVerify(verifyPlugins)")
        if "verifyState={" not in pflat:
            problems.append("页面挂了 usePluginVerify 时，应把 hook 的返回经 verifyState={…} 传给视图")
    if view_hook and "={verifyPlugins}" not in pflat:
        problems.append("hook 挂在视图里时，页面应把 verifyPlugins 传给视图（verify={verifyPlugins} 一类）")

    view = read_rel(VIEW_REL)
    vcode = strip_ts_comments(view)
    vflat = _flat(vcode)
    if "DisabledAction" in view:
        problems.append("视图连注释都不再出现 DisabledAction（t022 钉着）")
    for piece in VIEW_TEXTS:
        if _squash(piece) not in vflat:
            problems.append(f"视图应含逐字片段「{piece}」（合同步骤 7）")
    tag = _open_tag(vflat, "重新核对")
    for piece in ('variant="secondary"', 'size="md"'):
        if piece not in tag:
            problems.append(f"抽屉底栏 [重新核对] 应是可点的 Button（{piece}）")
    if not _open_tag(vflat, "重试"):
        problems.append("核对失败的块应附 [重试] 按钮")
    for label, tone in (("核对通过", "success"), ("核对未过", "danger")):
        if tone not in _tag_tone_before(vflat, label):
            problems.append(f"状态格的「{label}」应是 tone 为 {tone} 的 Tag")
    if "<pre" not in vflat:
        problems.append("核对失败的 messages 应放在 pre 里")
    if not all(_importing(view, "./plugins-logic", ("verifyRowMatches", "verifyNotPassedWords"))):
        problems.append("视图应从 ./plugins-logic 引 verifyRowMatches 与 verifyNotPassedWords（不许把逻辑抄一份内联）")
    if "verifyRowMatches(" not in vcode or "r2-plugins__reason" not in vcode:
        problems.append("列表应只在结果与列表行对得上时显示核对结果，不过的项沿用 r2-plugins__reason")
    ats = [vflat.find('header:"' + header + '"') for header in COLUMN_HEADERS]
    if any(at < 0 for at in ats) or ats != sorted(ats):
        problems.append("列表的表头应仍是 " + "、".join(COLUMN_HEADERS) + "（次序照旧）")

    drawer = read_rel(DRAWER_REL)
    dcode = strip_ts_comments(drawer)
    # 「核对结果」一节在抽屉正文顶部：写在抽屉组件里或写在视图的抽屉正文里都认（合同两处都提到了）
    if "核对结果" not in vflat and "核对结果" not in _flat(dcode):
        problems.append("抽屉正文顶部应有一节「核对结果」（视图或抽屉里）")
    for piece in ("exporttypePluginReader", "没能读到详情", "复制 lock_sha256"):
        if _flat(piece) not in _flat(dcode):
            problems.append(f"抽屉应含逐字片段「{piece}」")
    for rel, that in ((VIEW_REL, view), (DRAWER_REL, drawer)):
        if not re.search(r"import\s*['\"]\./plugins-styles\.css['\"]", strip_ts_comments(that)):
            problems.append(f"{rel} 应仍引入 ./plugins-styles.css")
    fail_if(problems, "插件页接线（S06）")


def test_s07_model_field():
    """S07 / D05（合同步骤 9）：新建 writes/ProfileModelField.tsx 并导出 ProfileModelField，props 至少含 runtime、adapter、model、
    onChange、help、error、validModel；默认仍是 TextField「模型」+ help；只有 adapter 为 pi 时显示 [列出模型]（secondary、sm），
    先 ensureJob 再按需 restartJob（都从 ../jobs/jobStore 引），modelsData 从 ./RuntimeModels 引；文案「正在列出模型…」「手填…」
    「没能列出模型」「正在列 <id> 的模型」；去掉 <redacted> 的行；新样式表由它引入。RuntimeModels.tsx 只给 modelsData、ModelsRow、
    ModelsData 加 export；ProfileForm.tsx 非 Quizs 分支换用 <ProfileModelField>，MODEL_HELP、MODEL_ERROR 两个常量留在本文件，
    Quizs 分支（hasArchive）照旧。行为面由 V01 与战后白盒测试背书。"""
    need_file(FIELD_REL)
    need_file(FIELD_CSS_REL)
    text = read_rel(FIELD_REL)
    code = strip_ts_comments(text)
    flat = _flat(code)
    problems = []
    if not _exported(code, "ProfileModelField"):
        problems.append("ProfileModelField.tsx 应导出 ProfileModelField（基线上还没有）")
    for name in FIELD_PROPS:
        if not re.search(r"(?<![\w$])" + re.escape(name) + r"\??:", code):
            problems.append(f"ProfileModelField 的 props 应含 {name}")
    if 'adapter==="pi"' not in flat:
        problems.append("只有 adapter 为 pi 的运行时才显示 [列出模型]")
    for spec, names in (("../jobs/jobStore", ("ensureJob", "restartJob")), ("./RuntimeModels", ("modelsData",)),
                        ("../shell/DisabledAction", ("DisabledAction",))):
        if not all(_importing(text, spec, names)):
            problems.append(f"应从 {spec} 引 " + "、".join(names))
    if not re.search(r"import\s*['\"]\./profile-model-field\.css['\"]", code):
        problems.append("profile-model-field.css 应由 ProfileModelField.tsx 引入（样式真的接进了组件）")
    for piece in FIELD_TEXTS:
        if _squash(piece) not in flat:
            problems.append(f"模型字段应含逐字文案「{piece}」")
    # 「正在列 <id> 的模型」：模板字符串与字符串拼接（RuntimeModels.tsx 的既有写法）都认
    if "正在列" not in flat or "的模型" not in flat:
        problems.append("忙于别的 runtime 时应写「正在列 <id> 的模型」")
    for piece in ('variant="secondary"', 'size="sm"', '<Select', 'label="模型"', '<TextField', 'help={',
                  'error={', '"<redacted>"', 'label:"手填…"'):
        if _flat(piece) not in flat:
            problems.append(f"模型字段应含逐字片段「{piece}」")

    need_file(RUNTIME_MODELS_REL)
    rcode = strip_ts_comments(read_rel(RUNTIME_MODELS_REL))
    for name in ("modelsData", "ModelsRow", "ModelsData"):
        if not _exported(rcode, name):
            problems.append(f"RuntimeModels.tsx 应导出 {name}（只加 export）")

    need_file(PROFILE_FORM_REL)
    form = read_rel(PROFILE_FORM_REL)
    fcode = strip_ts_comments(form)
    fflat = _flat(fcode)
    for piece in ("<ProfileModelField", "constMODEL_HELP=\"手填的模型没有核实\"", "constMODEL_ERROR=", "<Selectlabel=\"模型\"",
                  "hasArchive", "constbuildArgs="):
        if _flat(piece) not in fflat:
            problems.append(f"ProfileForm.tsx 应含逐字片段「{piece}」")
    if not re.search(r"validModel=\{[^}]+\}", fflat):
        problems.append("ProfileForm 应把 validModel 的结果传给 ProfileModelField")
    if not _importing(form, "./ProfileModelField", ("ProfileModelField",))[0]:
        problems.append("ProfileForm 应从 ./ProfileModelField 引 ProfileModelField")
    fail_if(problems, "模型字段（S07）")


#: 点名的用例文件 → 至少要含的记号（合同步骤 4、8、10 各条的关键断言；只核对「含这几项」，不逐字钉整行）
NEW_TESTS = {
    VERIFY_ROUTES_TEST_REL: ("/api/v1/plugins-verify", "插件 ID 不合法", "<redacted>"),
    VERIFY_REAL_TEST_REL: ("--json", "plugins_root_link", "not_installed"),
    API_TEST_REL: ("/api/v1/plugins-verify",),
    VERIFY_TEST_REL: ("核对通过", "核对未过", "正在核对…", "重试"),
    MODELS_TEST_REL: ("列出模型", "没能列出模型"),
}


def test_s08_new_test_files():
    """S08（合同步骤 4、8、10）：服务两份（替身与真内核）、前端三份（数据层、插件页、模型字段）用例都在，各带本片的关键断言。"""
    problems = []
    for rel, pieces in NEW_TESTS.items():
        if not (REPO_ROOT / rel).is_file():
            problems.append(f"{rel} 不存在（基线上还没有，合同 allowed_new_files 里的新用例）")
            continue
        text = _squash(read_rel(rel))
        for piece in pieces:
            if _squash(piece) not in text:
                problems.append(f"{rel} 应含「{piece}」")
    fail_if(problems, "新用例（S08）")


def test_s09_ui_readme():
    """S09 / D07（合同步骤 11）：ui README 结构表的 src/readroutes.ts 行写「25 条读路由的表」、src/redaction.ts 行补上 plugins verify
    的白名单，路由表加一行 GET /api/v1/plugins-verify → plugins verify（30 秒）；「本片加的 23 条只读数据路由」与
    「23 条读路由、预览、14 条写路由」两句照旧（t042、t072 逐字钉着）。"""
    text = read_rel(UI_README_REL)
    problems = []
    for line in text.splitlines():
        if line.startswith("| `src/readroutes.ts` |"):
            if README_ROW_NEW not in line or README_ROW_OLD in line:
                problems.append(f"结构表的 src/readroutes.ts 行应写「{README_ROW_NEW}」")
        if line.startswith("| `src/redaction.ts` |") and "plugins verify" not in line and "PLUGINS_VERIFY" not in line:
            problems.append("结构表的 src/redaction.ts 行应补上 plugins verify 白名单")
    rows = [line for line in text.splitlines() if line.startswith("GET /api/v1/plugins-verify")]
    if not rows or not all("plugins verify" in row and "30" in row for row in rows):
        problems.append("路由表应加一行 GET /api/v1/plugins-verify → plugins verify --json（30 秒）")
    for keep in README_KEEP:
        if keep not in text:
            problems.append(f"ui README 的「{keep}」照旧不动（t042、t072 逐字钉着）")
    fail_if(problems, "ui README（S09）")


def test_s10_old_assertions_rewritten():
    """S10 / D06（合同「兼容性」一节）：点名的旧断言按写死的改法改过——t010 的两个按钮名、三处 it 标题与说明、disabled 为 false；
    t022 的 DisabledAction、offline 用例与说明；t042 的条数正则改 26、时限数组由末五位改成末六位（下限「不应少于 23」与
    「60、150、30」不动）；t072、t073 的「26 条」、toBe / toHaveLength 与时限数组末尾的 30（t073 只看应含清单，含 t042 的条数记号；
    它自己的被禁清单照旧，不管）；三份包内用例加 api.plugins.verify
    一行；readonly2-app.test.tsx 的 describe 标题保留、不再点名两个按钮；readonly2-plugins.test.tsx 底栏可点。只核对这些记号。"""
    problems = []
    t010 = read_rel(T010_REL)
    for piece in ("'核对全部'", "'重新核对'", "；[核对全部] 可点", "footer：[重新核对] 可点（secondary、md）",
                  "插件页 [核对全部]（抽屉开时加 [重新核对]）可用", "[核对全部] 可点", "[重新核对] 可点"):
        if piece not in t010:
            problems.append(f"t010 应含「{piece}」")
    for old in ("[核对全部] 禁用", "[重新核对] 禁用", "加 [重新核对]）禁用"):
        if old in t010:
            problems.append(f"t010 的「{old}」应按兼容性一节改掉")
    if t010.count("expect(btn.disabled).toBe(false)") < 2:
        problems.append("t010 的两处 expect(btn.disabled) 应改成 toBe(false)")

    t022 = read_rel(T022_REL)
    for piece in ('assert "DisabledAction" not in text', "插件页不再有 DisabledAction（核对全部、重新核对 已接上）",
                  "；「核对全部」也可点", "expect(check.disabled).toBe(false)", "[核对全部] 可点"):
        if piece not in t022:
            problems.append(f"t022 应含「{piece}」")
    for old in ('assert "DisabledAction" in text', "照旧禁用带提示", "expect(check.disabled).toBe(true)", "tipOf(check)"):
        if old in t022:
            problems.append(f"t022 的「{old}」应按兼容性一节改掉")

    t042 = read_rel(T042_REL)
    for piece in (T042_COUNT_NEW, "len(values) >= 9:", "values[-9]", "values[-8]", "values[-7]", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]",
                  "values[-1]", "三处改成 29 条"):
        if piece not in t042:
            problems.append(f"t042 应含「{piece}」")
    for old in (T042_COUNT_OLD, "len(values) >= 8:", "三处改成 28 条"):
        if old in t042:
            problems.append(f"t042 的「{old}」应按兼容性一节改掉")
    if t042.count("不应少于 23") < 2 or "60、150、30" not in t042:
        problems.append("t042 的下限「不应少于 23」与消息「末尾补 60、150、30」不应改动")
    # 末五位的下标与取值逐条钉：合同 v1 写错的那一处（live 与 hub status/letters 对调）光看记号在不在是放得过去的
    t042_flat = _flat(t042)
    for cond, label in T042_TAIL:
        if _flat(cond) not in t042_flat or label not in t042:
            problems.append(f"t042 的时限数组应按合同钉死的替换块改：{cond}，消息「{label}」")

    marks_new = ('text.count("29 条") < 3', 't042.count("29 条") < 2', '"toBe(29)" not in routes_auth',
                 '"toHaveLength(29)" not in argv', '"60, 150, 30, 30, 30, 30, 30, 30, 30]" not in runner')
    # 第 4 条（t072）与第 5 条（t073）点名的箭头逐字相同：应含箭头右侧（29 系五条，加 28 系两条「in」），不再出现左侧的
    # 28 系与 27 系七条。
    marks_old = ('text.count("28 条") < 3', 't042.count("28 条") < 2', '"toBe(28)" not in routes_auth',
                 '"toBe(27)" in routes_auth', '"60, 150, 30, 30, 30, 30, 30, 30]" not in runner',
                 '"toHaveLength(28)" not in argv', '"toHaveLength(27)" in argv')
    marks_28_in = ('"toBe(28)" in routes_auth', '"toHaveLength(28)" in argv')
    # t072：这些记号都写在它自己的 S11 里，整份文件查。
    t072 = read_rel(T072_REL)
    for piece in marks_new + marks_28_in:
        if piece not in t072:
            problems.append(f"t072 应含「{piece}」")
    for old in marks_old:
        if old in t072:
            problems.append(f"t072 的「{old}」应按兼容性一节改掉")
    # t073：第 5 条点名的是它 S11 里核对 t072 的那个应含清单，只在这一段里查。清单之外合同没点名要改（「其余一个字
    # 不动」）：t073 自己带 not 的被禁清单、它直接查 routes-auth 与 argv 的 "toBe(23)" in routes_auth、
    # "toHaveLength(23)" in argv，留着或顺延成 24 都不归这里管——拿整个文件去禁会误伤合同允许留着的写法（T076 热修补）。
    t073 = read_rel(T073_REL)
    t072_marks = _s11_required(t073, "t072 = read_rel(T072_REL)")
    for piece in marks_new + marks_28_in:
        if piece not in t072_marks:
            problems.append(f"t073 的 S11 核对 t072 的应含清单里应有「{piece}」")
    for old in marks_old:
        if old in t072_marks:
            problems.append(f"t073 的 S11 应按兼容性一节改掉「{old}」")
    # t073 对 t042 的条数记号同理，只看它的应含清单（被禁清单里留 r"23\s*条" 一类旧记号照旧，不归这里管）。
    required = _s11_required(t073, "t042 = read_rel(T042_REL)")
    if (not any(mark in required for mark in T073_COUNT_NEW)
            or any(mark in required for mark in T073_COUNT_OLD)):
        problems.append("t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\"28\\s*条\"")

    routes_auth = read_rel(ROUTES_TEST_REL)
    runner = read_rel(RUNNER_TEST_REL)
    argv = read_rel(ARGV_TEST_REL)
    if ('"api.plugins.verify": "/api/v1/plugins-verify",' not in routes_auth or "toBe(29)" not in routes_auth
            or "toBe(28)" in routes_auth):
        problems.append("routes-auth.test.ts 的示例表应加一行 api.plugins.verify，条数 28 应改 29")
    if ('name: "api.plugins.verify"' not in runner or "60, 150, 30, 30, 30, 30, 30, 30, 30]" not in runner
            or "60, 150, 30, 30, 30, 30, 30, 30]" in runner):
        problems.append("kernel-runner.test.ts 的 CASES 应加一行，时限数组末尾补 30")
    if "toHaveLength(29)" not in argv or "toHaveLength(28)" in argv:
        problems.append("argv-templates.test.ts 的 toHaveLength 应改 29")

    app = read_rel(R2_APP_TEST_REL)
    if "describe('夹具下的写入口（过渡）'" not in app:
        problems.append("readonly2-app.test.tsx 的 describe 标题「夹具下的写入口（过渡）」应保留")
    for old in ("'核对全部'", "'重新核对'"):
        if old in app:
            problems.append(f"readonly2-app.test.tsx 不应再把 {old} 当成禁用的写入口（应改成 toEqual([])）")
    plugins_test = read_rel(R2_PLUGINS_TEST_REL)
    if "expect(footer.disabled).toBe(false)" not in plugins_test or "expect(footer.disabled).toBe(true)" in plugins_test:
        problems.append("readonly2-plugins.test.tsx 抽屉底栏 [重新核对] 的 disabled 断言应改成 toBe(false)")
    if "文字是「第二阶段接入」（抽屉里的 [重新核对]）" in plugins_test:
        problems.append("readonly2-plugins.test.tsx 的「第二阶段接入」那条应改成断言新行为")
    fail_if(problems, "旧断言（S10）")
