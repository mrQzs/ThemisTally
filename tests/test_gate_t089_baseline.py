"""T089 战前门禁（服务片）：第 28 条只读路由、hub turns 白名单与投影、三份包内用例与 README 的条数、前端数据层

（合同 t089-desktop-hub-turns.v9；Behavior contract 与 Steps 里这里钉的记号在 v9 里逐字找得到。v9 相对 v8 只重写「兼容性」一节
（逐份逐条表改按 attempt-002 候选的 diff 照抄）并改 Identity 的 plan_version 与头注释，其余各节逐字沿用 v8；v8 相对 v7 在
Behavior contract 与 Steps 3 各加的那一条——READ_ROUTE_SPECS 声明之前那一行指引注释——原样在）。执行基线以合同
Identity.base_sha 为准；本文件不读任何 tests/test_gate_*.py，六份旧门禁推不推代、怎么推都不影响它。

断言范围（DoD 对照）：

- D01 / S01（合同 Behavior contract「正常输入」「边界输入」与 Steps 3）：readroutes.ts 加 GET /api/v1/hub/turns——路由名、
  method、pattern、不标 public；三条 badParam 提示逐字、次序是「多余的键 → task → last」且都排在起子进程之前；argv 模板两条
  与登记表条目逐字（空白不敏感），三处都排在 api.hub.metrics.get 之后（不写「末条」）；import 里带 HUB_TURNS_ALLOW；三处条数
  注释只核下限（≥ 28，不钉「正好 28」），登记表说明里第 27 条那句原文保留、它之后补上第 28 条那句；export const
  READ_ROUTE_SPECS 声明的之前一行有逐字的指引注释（合同 v9）。400 且不起子进程、401、超时 504 的行为面由 V01 的替身用例与战后白盒
  测试背书。
- D02 / S02（合同「白名单」一节）：HUB_TURNS_ALLOW 恰 32 条叶子路径、次序与校验器逐字，容器键 turns 与 totals 本身不登记；
  六个校验器/常量有声明，形状照合同（turn_id 的正则、session_key 的正则与 tokenShaped、exit_code 不设下限、两个布尔的 null
  取舍、adapter 枚举不复用 HUB_ADAPTER_ENUM）；HUB_METRICS_ALLOW 的 25 条与 HUB_INBOX_ALLOW 的七条一字不动。
- D03 / S03（合同「投影」一段）：redaction.ts 里有一处投影（提到顶层 5 键、23 个行键与 totals 6 键的函数声明或箭头函数；键写成
  模块级常量表、投影函数引用这些表的写法同样合规），readroutes.ts
  从 ./redaction.ts 引入它、第 28 条路由项里调用它，并以 synthetic 加 HUB_TURNS_ALLOW 交给 completedResponse；退出 0 而 stdout
  不是合法 JSON 回 500 的那句在路由项里。多出来的键不出现的行为面由 V01 背书。
- D04 / S05：真内核用例 hub-turns-routes.test.ts、hub-turns-real.test.ts 就位并带着合同点名的记号；逐字段相等由 V01 背书。
- D05 / S04：routes-auth、kernel-runner、argv-templates 三份包内用例加 api.hub.turns.get 一行（排在 api.hub.metrics.get
  之后）；README 的结构表两行、路由表一行；两句历史叙述照旧。这几份是共享文件：条数说法只核下限（≥ 28）且「27 条」的旧说法
  不在，kernel-runner 的时限数组按 READ_ROUTE_SPECS 的登记次序配上路由名核（hub turns 是 30），不比尾串原文——再加一条读路由
  时这份门禁不跟着红（一审 B2；逐字的「正好 28」由六份旧门禁推到 28 系去钉）；确切的条数由三份用例自己在 vitest 下核（V01）。
- D06 / S06、S07：desktop/web 的 api.ts 有三个类型（可空项照合同「前端行为」一段写 `| null`）与 getHubTurns(task, last?)，live 分支打 /api/v1/hub/turns（查询带 task
  与可选的 last、时限 30），桩分支的命令数组与三份夹具接进来；src/mock/hub-turns.ts 三份夹具（全量至少五回合、截断、空样例）；
  tests/api-hub-turns.test.ts 覆盖五态。

D07–D10（范围、不弱化既有测试、执行报告、六份旧门禁推一代）由调度器范围门禁与审核端管，本文件不重复。

基线上这些目标都还没做：失败落在「记号不在 / 形状不对」这类断言上，不是导入或收集错误。模块级只导入标准库，仓库文件的读取
都在用例函数里；本文件不用 ``pipeline`` 夹具、不起 node，全量 pytest 里照常跑。六份旧门禁（t042、t072、t073、t076、t079、
t080）由执行端照合同「兼容性」一节推到 28 系，归 R01 与审核端（D10）管，本文件不核对任何 tests/test_gate_*.py。本文件里
出现的「27 条」只用来断言旧说法不在（S04），不是 27 系的钉子：按合同 Stop conditions 第一条扫 27 系记号时这一份不算。
"""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
ROUTES_TEST_REL = "ts/packages/ui/test/routes-auth.test.ts"
RUNNER_TEST_REL = "ts/packages/ui/test/kernel-runner.test.ts"
ARGV_TEST_REL = "ts/packages/ui/test/argv-templates.test.ts"
README_REL = "ts/packages/ui/README.md"
NEW_ROUTES_TEST_REL = "ts/packages/ui/test/hub-turns-routes.test.ts"
NEW_REAL_TEST_REL = "ts/packages/ui/test/hub-turns-real.test.ts"
API_REL = "desktop/web/src/api.ts"
MOCK_REL = "desktop/web/src/mock/hub-turns.ts"
API_TEST_REL = "desktop/web/tests/api-hub-turns.test.ts"

# S01：路由名、pattern、三条提示、两条 argv 模板与登记表条目（合同逐字；比对时去掉全部空白、单引号当双引号）
ROUTE = "api.hub.turns.get"
ROUTE_LAST = "api.hub.turns.get.last"
PREV_ROUTE = "api.hub.metrics.get"
PATTERN_WANT = 'exact("/api/v1/hub/turns")'
#: 三条 400 提示，次序照合同「Behavior contract」的「边界输入」：多余的键 → task → last
BAD_OTHERS = 'badParam("参数不合格（只接受 task 与 last）")'
BAD_TASK = 'badParam("任务号不合法")'
BAD_LAST = 'badParam("last 参数不合格（1 到 1000 的整数）")'
ARGV_WANT = (
    '"api.hub.turns.get": ["config", "hub", "turns", "--task=T072", "--json"]',
    '"api.hub.turns.get.last": ["config", "hub", "turns", "--task=T072", "--last=20", "--json"]',
)
PREV_ARGV = '"api.hub.metrics.get":'
SPEC_WANT = '{ name: "api.hub.turns.get", path: "/api/v1/hub/turns?task=T072", timeoutSeconds: DEFAULT_TIMEOUT }'
PREV_SPEC = '{ name: "api.hub.metrics.get"'
#: 第 28 条读路由落地之后各处条数的下限。条数一律只核「≥ MIN_ROUTES」、不钉「正好 28」：再加一条读路由时这份门禁不跟着红
#: （一审 B2；逐字的「正好 28」由六份旧门禁推到 28 系去钉）；确切的数由包内用例自己在 vitest 下核。
MIN_ROUTES = 28
#: readroutes.ts 的三处条数注释（文件头、readRoutes() 说明、登记表说明）：位置照这三个正则找，条数只核下限
COUNT_NOTE_PATTERNS = (r"//\s*(\d+)\s*条只读数据路由", r"建\s*(\d+)\s*条读路由", r"(\d+)\s*条读路由的登记表")
METRICS_NOTE_KEEP = ("本片加的 hub metrics 读路由（第 27 条）：GET /api/v1/hub/metrics → config hub metrics --json，"
                     "时限 30 秒（DEFAULT_TIMEOUT）。")
TURNS_NOTE_WANT = ("本片加的 hub turns 读路由（第 28 条）：GET /api/v1/hub/turns?task=<T>[&last=<N>] → config hub turns "
                   "--task=<T> [--last=<N>] --json，时限 30 秒（DEFAULT_TIMEOUT）。")
INVALID_JSON_500 = 'errorResponse(500, "内核输出不是合法的 JSON")'
#: export const READ_ROUTE_SPECS 声明之前一行的指引注释（合同 v9 逐字）：第 28 条那句说明较长，这一行让 t042 的 800 字窗口里
#: 仍看得到「Quizs 读路由」那句说明
QUIZS_GUIDE_NOTE = "// Quizs 两条读路由的 argv 与时限见上。"

# S02：HUB_TURNS_ALLOW 的 32 条叶子路径（合同逐条写死的次序：顶层 3 + 每行 23 + totals 6）
ID, KEY, EXIT, NULL_BOOL, BOOL, ADAPTER = ("allowHubTurnsId", "allowHubTurnsSessionKey", "allowHubTurnsExitCode",
                                           "allowNullableBool", "allowHubTurnsBool", "HUB_TURNS_ADAPTER_ENUM")
COUNT, SECONDS, COST, AGENT = "allowHubMetricsCount", "allowHubMetricsSeconds", "allowHubMetricsCost", "allowHubMetricsAgent"
TURNS_ALLOW = [(["schema_version"], 'allowEnum("hub-turns.v1")'), (["task"], "allowHubTaskId"), (["truncated"], BOOL)]
ROW_KEYS = (
    ("turn_id", ID), ("session_key", KEY), ("agent", AGENT),
    ("started_at", "allowIsoSecondUtc"), ("finished_at", "allowIsoSecondUtc"), ("seconds", SECONDS),
    ("exit_code", EXIT), ("output_ok", NULL_BOOL), ("timed_out", NULL_BOOL),
    ("violations", "allowNonNegativeInt"), ("deliver_refusals", "allowNonNegativeInt"), ("cost_usd", COST),
    ("prompt_tokens", "allowNonNegativeInt"), ("cache_read_tokens", "allowNonNegativeInt"), ("output_tokens", "allowNonNegativeInt"),
    ("adapter", ADAPTER), ("model_requested", "allowBindingName"),
    ("models", "*", "allowBindingName"), ("binding_profile", "allowNullableId"),
    ("effort_requested", "allowEffortLevels"), ("effort_mapped", "allowEffortLevels"), ("effort_effective", "allowEffortLevels"),
    ("quizs_fallback", "allowNullablePreviewText"),
)
ROW_KEYS = [tuple(part for part in row if part != "*") for row in ROW_KEYS]
#: models 的叶子路径是四段：合同第 21 条逐字写 [["turns", "*", "models", "*"], allowBindingName]（models 逐元素挂校验器，
#: 一审 B7：去掉第四段 "*" 的期望会把合规白名单判红）；其余 22 个行键是三段
TURNS_ALLOW += [(["turns", "*", key] + (["*"] if key == "models" else []), validator) for key, validator in ROW_KEYS]
TOTALS_KEYS = (("turns", COUNT), ("seconds", SECONDS), ("cost_usd", COST), ("cost_turns", COUNT),
               ("exec_attempts", COUNT), ("exec_seconds", SECONDS))
TURNS_ALLOW += [(["totals", key], validator) for key, validator in TOTALS_KEYS]
TOP_KEYS = ("schema_version", "task", "truncated")
VALIDATORS = (ID, KEY, EXIT, NULL_BOOL, BOOL, ADAPTER)
#: 合同写的是模式本身、没写旗标：正则字面量带不带 /u 都认（一审的非阻塞建议：只认带 /u 的会把照合同字面写的实现判红）；
#: 别的旗标会改语义（i 放宽大小写、m 让 $ 认换行），不认。turn_id 那条同一条正则的 [0-9] 与 \d 两种写法都认
ID_SHAPE_RE = r"/\^(?:\[0-9\]|\\d)\{8\}T(?:\[0-9\]|\\d)\{12\}Z-\[0-9a-f\]\{4\}\$/(?:u)?(?![A-Za-z])"
KEY_SHAPE_RE = r"/\^\[A-Za-z0-9\]\[A-Za-z0-9\._-\]\{0,63\}\$/(?:u)?(?![A-Za-z])"
ADAPTER_SHAPE_WANT = 'allowEnum("claude","pi","quizs","dispatcher","jev",null)'
#: HUB_METRICS_ALLOW 的 25 条（T080 的门禁钉过的；本片一字不动）
SHARED = (("turns", COUNT), ("seconds", SECONDS), ("cost_usd", COST), ("cost_turns", COUNT))
EXEC = (("exec_attempts", COUNT), ("exec_seconds", SECONDS))
METRICS_ALLOW = [(["schema_version"], 'allowEnum("hub-metrics.v1")')]
METRICS_ALLOW += [(["agents", "*", key], validator) for key, validator in (("agent", AGENT),) + SHARED]
METRICS_ALLOW += [(["agents", "*", key], "allowNonNegativeInt") for key in ("deliver_refusals", "prompt_tokens", "cache_read_tokens", "output_tokens")]
METRICS_ALLOW += [(["tasks", "*", key], validator) for key, validator in (("task", "allowHubLetterTaskId"),) + SHARED + EXEC]
METRICS_ALLOW += [(["totals", key], validator) for key, validator in SHARED]
METRICS_ALLOW += [(["totals", key], "allowNonNegativeInt") for key in ("prompt_tokens", "output_tokens")]
METRICS_ALLOW += [(["totals", key], validator) for key, validator in EXEC]
#: HUB_INBOX_ALLOW 逐条写的七条顶层路径（T079 S02 钉过的；本片一字不动）
INBOX_ALLOW_HEAD = [
    (["schema_version"], 'allowEnum("hub-inbox.v1")'),
    (["to"], 'allowEnum("站主")'),
    (["task"], "allowEnum(null)"),
    (["unread_only"], "allowEnum(true,false)"),
    (["last"], "allowEnum(200n)"),
    (["total"], "allowNonNegativeInt"),
    (["unread"], "allowNonNegativeInt"),
]

# S04：三份包内用例与 README。这几份是共享文件（一审 B2）：条数只核下限（≥ MIN_ROUTES）、「27 条」的旧说法不在，不钉「正好
# 28」；时限数组不比尾串原文，按 READ_ROUTE_SPECS 的登记次序配上路由名再按名字核（追加一条读路由时次序仍对得上）。
ROUTES_AUTH_ROW_WANT = '"api.hub.turns.get": "/api/v1/hub/turns?task=T072"'
ROUTES_AUTH_PREV_ROW = '"api.hub.metrics.get": "/api/v1/hub/metrics"'
ROUTES_AUTH_TOBE = r"listed\.length\)\.toBe\((\d+)\)"
RUNNER_ROW_WANT = 'name: "api.hub.turns.get", path: "/api/v1/hub/turns?task=T072"'
RUNNER_PREV_ROW = 'name: "api.hub.metrics.get", path: "/api/v1/hub/metrics"'
#: kernel-runner.test.ts 里 expect(READ_ROUTE_SPECS.map((spec) => spec.timeoutSeconds)).toEqual([ … ]) 的那一串值
RUNNER_TIMEOUT_ARRAY = r"spec\.timeoutSeconds\)\)\s*\.toEqual\(\s*\[([^\]]*)\]"
#: 时限数组按名字配对之后的期望值（合同 Repository facts 的五档；最后一个是本片加的那条）
RUNNER_TIMEOUTS = (
    ("api.quizs.providers.get", "60"), ("api.quizs.live.get", "150"), ("api.hub.status.get", "30"),
    ("api.hub.letters.get", "30"), ("api.plugins.verify", "30"), ("api.hub.inbox.get", "30"),
    ("api.hub.metrics.get", "30"), (ROUTE, "30"),
)
#: 时限数组旁的注释里点名本片那一条的写法（身份记号，逐字；条数那一半不钉；结尾不带右括号——以后注释在 hub turns 后面
#: 续写别的路由名时这条照样成立）
RUNNER_NOTE_WANT = "hub inbox、hub metrics、hub turns"
ARGV_LENGTH = r"READ_ROUTE_SPECS\)\.toHaveLength\((\d+)\)"
VALUELESS_FLAGS_WANT = 'VALUELESS_FLAGS = new Set(["--version", "--json"])'
README_ROUTE_ROW_WANT = ("GET /api/v1/hub/turns?task=<T>[&last=<N>]", "config hub turns --task=<T> [--last=<N>] --json", "30 秒")
README_ROW_COUNT = r"(\d+)\s*条读路由的表"
README_KEEP = ("本片加的 23 条只读数据路由", "23 条读路由、预览、14 条写路由")

# S05：两份新用例文件里合同点名的记号（内容与真内核一致性由 V01 背书）
NEW_ROUTES_MARKS = ('"/api/v1/hub/turns?"', "ERROR: 任务号不合法", "ERROR: last 参数不合格（1 到 1000 的整数）",
                    "ERROR: 参数不合格（只接受 task 与 last）", "argvsOf(", "FAKE_KERNEL_JSON", "getAnon(")
NEW_REAL_MARKS = ("last=2", '"--json"', "truncated")

# S06、S07：前端数据层
#: getHubTurns 的声明：export function 与 export async function 两种写法都合法（合同 Steps 10；与下面定位声明用的正则同一口径，
#: 一审 B4），签名逐字
GET_HEADS = ("export function getHubTurns", "export async function getHubTurns")
GET_SIG_WANT = "(task: string, last?: number): Promise<Envelope<HubTurnsData>>"
#: 可空性照合同「前端行为」一段（与白名单放行 null 的项一致）：session_key、started_at、finished_at、model_requested 等写 `| null`
HUB_TURN_FIELDS = (
    ("turn_id", "string"), ("session_key", "string | null"), ("agent", "string"), ("started_at", "string | null"),
    ("finished_at", "string | null"), ("seconds", "number"),
    ("exit_code", "number | null"), ("violations", "number | null"), ("deliver_refusals", "number | null"),
    ("cost_usd", "number | null"), ("prompt_tokens", "number | null"), ("cache_read_tokens", "number | null"),
    ("output_tokens", "number | null"), ("output_ok", "boolean | null"), ("timed_out", "boolean | null"),
    ("adapter", "string | null"), ("model_requested", "string | null"), ("binding_profile", "string | null"),
    ("effort_requested", "string | null"), ("effort_mapped", "string | null"), ("effort_effective", "string | null"),
    ("quizs_fallback", "string | null"), ("models", "string[] | null"),
)
TOTALS_FIELDS = (("turns", "number"), ("seconds", "number"), ("cost_usd", "number | null"), ("cost_turns", "number"),
                 ("exec_attempts", "number"), ("exec_seconds", "number"))
DATA_FIELDS = (("schema_version", "string"), ("task", "string"), ("turns", "HubTurn[]"),
               ("totals", "HubTurnsTotals"), ("truncated", "boolean"))
LIVE_MARKS = ("'/api/v1/hub/turns'", "{ task,", "last === undefined ? undefined : String(last)", "30)")
#: 桩分支的命令数组（合同逐字；read(command, …) 里 command 可以是变量，所以只钉数组字面量）
STUB_MARKS = ("['config', 'hub', 'turns', `--task=${task}`", "`--last=${last}`", "'--json']", "okEnvelope(", "read(")
MOCK_NAMES = ("HUB_TURNS_DATA", "HUB_TURNS_TRUNCATED", "EMPTY_HUB_TURNS")
API_TEST_MARKS = ("getHubTurns", "/api/v1/hub/turns", "setLiveClientForTests(", "EMPTY_HUB_TURNS", "HUB_TURNS_TRUNCATED",
                  "'empty'", "'error'", "'loading'", "'20'")


# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在，返回读出的文本。"""
    assert (REPO_ROOT / rel).is_file(), f"{rel} 不存在（基线上还没有，T089 的新文件）"
    return read_rel(rel)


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
    """从 start_marker 起到 end_marker 止的一段（数组字面量切片用；找不到给空串）。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


def _between(text, head, tail):
    """text 里 head 起到 tail 之前的一段（找不到给空串）。"""
    start = text.find(head)
    if start < 0:
        return ""
    end = text.find(tail, start)
    return text[start:end if end >= 0 else len(text)]


def _after(haystack, later, earlier):
    """haystack 里 later 出现在 earlier 之后（两个都得在）。"""
    return haystack.find(earlier) >= 0 and haystack.find(later) > haystack.find(earlier)


def _ordered(flat, pieces):
    """flat 里 pieces 按先后次序各出现一次（返回是否成立）。"""
    pos = -1
    for piece in pieces:
        nxt = flat.find(piece, pos + 1)
        if nxt < 0:
            return False
        pos = nxt
    return True


#: TS 注释剥离：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def _allow_paths(block):
    """白名单数组字面量里逐条写的路径（[["a", "b"], 校验器] 的前半）；展开（...）来的条目不计。"""
    body = _one_quote(strip_ts_comments(block))
    return [re.findall(r'"([^"]+)"', item) for item in re.findall(r"\[(\[[^\]]*\])\s*,", body)]


def _allow_validators(block):
    """白名单数组字面量里逐条写的校验器（allowEnum(...) 原样，其余是函数名）；与 _allow_paths 的条目一一对应。"""
    body = _one_quote(strip_ts_comments(block))
    return re.findall(r"\[\s*\[[^\]]*\]\s*,\s*(allowEnum\s*\([^()]*\)|[A-Za-z_$][\w$]*)", body)


def _enum_shape(src):
    """枚举校验器的比对形：空白、引号写法与调用里的尾逗号都不计。"""
    return re.sub(r",+\)", ")", _flat(src))


def _bool_shape(statement):
    """布尔校验器声明语句的比对形（去注释、去空白；调用里的尾逗号不计）。"""
    return _enum_shape(strip_ts_comments(statement))


def _is_bool_only(shape):
    """只放行 true/false 的写法都认：typeof x === "boolean"、allowEnum(…, true, …, false, …)、x === true 与 x === false。"""
    if re.search(r"typeof[\w$]+===\"boolean\"", shape):
        return True
    enum = re.search(r"allowEnum\(([^()]*)\)", shape)
    if enum:
        return bool(re.search(r"\btrue\b", enum.group(1)) and re.search(r"\bfalse\b", enum.group(1)))
    return bool(re.search(r"[\w$]+===true", shape) and re.search(r"[\w$]+===false", shape))


def _accepts_null(shape):
    """语句里有「x === null / x == null」或 allowEnum(…, null, …) 之一。"""
    return bool(re.search(r"[\w$]+={2,3}null|allowEnum\([^()]*\bnull\b[^()]*\)", shape))


def _prop_expr(block_flat, name):
    """去空白的对象字面量里 name 那一项的写法：字面量给 name:{各对键值}、简写给 name、其余给 name:表达式（没有给 None）。"""
    found = re.search(name + r":\{[^{}]*\}", block_flat) or re.search(name + r":([^,}]+)", block_flat)
    if found:
        if found.group(0).startswith(name + ":{"):
            return name + ":{" + ",".join(sorted(re.findall(r"[\w$]+:[^,{}]+", found.group(0)))) + "}"
        return found.group(0)
    return name if re.search(name + r"[,}]", block_flat) else None


def _mask_ts(text):
    """把字符串与注释的内容抹成空格，返回（抹后的文本, 只留注释的文本）：两份都与 text 等长、换行不动。"""
    masked = list(text)
    comments = ["\n" if c == "\n" else " " for c in text]
    state = ""  # ""：代码；"//"、"/*"：注释；其余是所在字符串的引号
    i = 0
    while i < len(text):
        c = text[i]
        if not state:
            if text.startswith("//", i):
                state = "//"
            elif text.startswith("/*", i):
                state = "/*"
            elif c in "'\"`":
                state = c
        elif state == "//":
            if c == "\n":
                state = ""
            else:
                comments[i] = c
        elif state == "/*":
            comments[i] = c
            if text.startswith("*/", i):
                comments[i + 1] = "/"
                masked[i] = masked[i + 1] = " "
                state = ""
                i += 2
                continue
        elif c == "\\" and i + 1 < len(text):
            masked[i] = " "
            if text[i + 1] != "\n":
                masked[i + 1] = " "
            i += 2
            continue
        elif c == state or (c == "\n" and state in "'\""):  # 单、双引号的串不跨行
            state = ""
        if state and c != "\n":
            masked[i] = " "
        i += 1
    return "".join(masked), "".join(comments)


def _decl_re(name):
    """顶格的 function NAME 或 const NAME 声明（可带 export / async）。在抹掉注释与字符串的文本上用。"""
    return re.compile(r"^[ \t]*(?:export\s+)?(?:async\s+)?(?:function\s+" + re.escape(name) + r"\b|const\s+"
                      + re.escape(name) + r"\b)", re.M)


def _decl_span(text, masked, at):
    """masked[at] 所在的那条顶格声明语句的起止偏移（text 与 masked 等长）：止于括号深度回到 0 的那一行。"""
    lines = text.split("\n")
    code = masked.split("\n")
    row = masked.count("\n", 0, at)
    depth = 0
    last = row
    while last < len(code):
        for c in code[last]:
            if c in "([{":
                depth += 1
            elif c in ")]}":
                depth -= 1
        if depth <= 0 and (code[last].rstrip().endswith((";", "}")) or last + 1 == len(lines)
                           or not lines[last + 1].strip() or not lines[last + 1][:1].isspace()):
            break
        last += 1
    return (sum(len(line) + 1 for line in lines[:row]),
            sum(len(line) + 1 for line in lines[:last]) + len(lines[last]))


def _route_block(text, route):
    """readRoutes() 里 name: "<route>" 那一项（到 handle 收尾的 }, 止；注释留着；没有给空串）。"""
    routes = _between(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    at = routes.find(f'name: "{route}"')
    if at < 0:
        return ""
    end = routes.find("},", at)
    return routes[at:end if end >= 0 else len(routes)]


def _quizs_guide_problem(text):
    """READ_ROUTE_SPECS 声明之前一行（空行不计）是不是逐字的指引注释；合格给 None，否则给一条问题描述。"""
    decl = re.search(r"^export const READ_ROUTE_SPECS\b", text, re.M)
    if not decl:
        return "readroutes.ts 应有顶格的 export const READ_ROUTE_SPECS 声明"
    before = [line for line in text[:decl.start()].splitlines() if line.strip()]
    actual = before[-1].strip() if before else ""
    if actual != QUIZS_GUIDE_NOTE:
        return (f"export const READ_ROUTE_SPECS 声明的之前一行应是逐字的注释「{QUIZS_GUIDE_NOTE}」（合同 v9：第 28 条那句说明较长，"
                f"这一行让 t042 的 800 字窗口里仍看得到「Quizs 读路由」那句），实际是「{actual}」")
    return None


def _statement_with_constants(decls, name):
    """name 那条声明加上它按名字引用的顶格常量的语句：正则可以内联在函数里，也可以照 ISO_MS_UTC_RE 的既有写法写成模块级
    常量、函数里引用（合同没规定写法，两种都合规）。没有这条声明时给空串。"""
    masked_own = [masked_statement for decl_name, _, masked_statement in decls if decl_name == name]
    if not masked_own:
        return ""
    return "".join(statement for decl_name, statement, _ in decls
                   if decl_name == name or _references(masked_own[0], decl_name))


def _braced_body(text, head):
    """text 里 head 之后第一对花括号里的正文（类型与对象的字面量用；找不到给空串）。"""
    start = text.find(head)
    if start < 0:
        return ""
    open_at = text.find("{", start)
    if open_at < 0:
        return ""
    depth = 0
    for index in range(open_at, len(text)):
        if text[index] == "{":
            depth += 1
        elif text[index] == "}":
            depth -= 1
            if depth == 0:
                return text[open_at + 1:index]
    return ""


def _swap_null(kind):
    """「number | null」换成「null | number」（没有 | 的原样）。"""
    left, _, right = kind.partition(" | ")
    return f"{right} | {left}" if right else kind


def _field_in(body_flat, field, kind):
    """类型字面量里有一行 field: kind;（可带 ?；单引号当双引号、空白不敏感；A | null 与 null | A 两种先后都认）。"""
    return any(_flat(f"{field}{opt}{written};") in body_flat
               for written in (kind, _swap_null(kind)) for opt in (": ", "?: "))


def _const_block(text, name):
    """``export const NAME`` 起到下一个 export const 之前的一段（文件的最后一份到文件末尾）。"""
    start = text.find(f"export const {name}")
    if start < 0:
        return ""
    end = text.find("export const ", start + 1)
    return text[start:end if end >= 0 else len(text)]


def test_s01_service_route():
    """S01 / D01（合同 Behavior contract「正常输入」「边界输入」与 Steps 3）：readroutes.ts 加 GET /api/v1/hub/turns——路由名、
    method、pattern、不标 public；三条 badParam 提示逐字、次序是「多余的键 → task → last」且都排在起子进程之前；时限
    at("api.hub.turns.get", DEFAULT_TIMEOUT)、以 HUB_TURNS_ALLOW 交出；argv 模板两条与登记表条目逐字（空白不敏感），三处都排在
    api.hub.metrics.get 之后；import 里带 HUB_TURNS_ALLOW；三处条数注释只核下限（≥ 28）；第 27 条那句
    说明原文保留、它之后补上第 28 条那句（逐字）；READ_ROUTE_SPECS 声明的之前一行是逐字的指引注释（合同 v9）。
    400 且不起子进程、401、超时 504 的行为面由 V01 的替身用例背书。"""
    text = read_rel(READROUTES_REL)
    code = strip_ts_comments(text)
    flat_all = _flat(text)
    problems = []
    for label, piece in (("无 last 的 argv 模板", ARGV_WANT[0]), ("带 last 的 argv 模板", ARGV_WANT[1]), ("登记表条目", SPEC_WANT)):
        if _flat(piece) not in _flat(code):
            problems.append(f"readroutes.ts 应含逐字片段（空白不敏感，{label}）：{piece}")
    route = _route_block(_one_quote(code), ROUTE)
    if not route:
        problems.append(f'readRoutes() 的路由项应有 name: "{ROUTE}"')
    else:
        route_flat = _flat(route)
        if _flat(PATTERN_WANT) not in route_flat:
            problems.append(f"新路由的 pattern 应逐字是 {PATTERN_WANT}")
        if 'method: "GET"' not in route:
            problems.append('新路由的 method 应是 "GET"')
        if re.search(r"\bpublic\b", route):
            problems.append("新路由不标 public（不带会话 401）")
        for piece in (BAD_OTHERS, BAD_TASK, BAD_LAST):
            if _flat(piece) not in route_flat:
                problems.append(f"路由项的 handle 里应含 {piece}（提示逐字照合同）")
        if not _ordered(route_flat, [_flat(piece) for piece in (BAD_OTHERS, BAD_TASK, BAD_LAST)]):
            problems.append("三条 badParam 的次序应是「多余的键 → task → last」（合同「边界输入」）")
        run_at = route_flat.find("runner.run(")
        first_bad = min(route_flat.find(_flat(piece)) for piece in (BAD_OTHERS, BAD_TASK, BAD_LAST))
        if run_at < 0:
            problems.append("路由项应以 state.runner.run( 起内核子进程")
        elif not 0 <= first_bad < run_at:
            problems.append("三条 badParam 都应排在 runner.run( 之前（参数不合格不起子进程）")
        for piece in ("--task=", "--last=", 'at("api.hub.turns.get",DEFAULT_TIMEOUT)', "HUB_TURNS_ALLOW", "synthetic"):
            if _flat(piece) not in route_flat:
                problems.append(f"路由项里应有 {piece}")
        if _flat(INVALID_JSON_500) not in route_flat:
            problems.append("路由项里应有退出 0 而 stdout 不是合法 JSON 时的 500：errorResponse(500, \"内核输出不是合法的 JSON\")")
    routes = _between(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    names = re.findall(r'name:\s*"([^"]+)"', _one_quote(strip_ts_comments(routes)))
    if (names.count(ROUTE) != 1 or PREV_ROUTE not in names or ROUTE not in names
            or names.index(ROUTE) < names.index(PREV_ROUTE)):
        problems.append(f"readRoutes() 里 {ROUTE} 应只有一条并排在 {PREV_ROUTE} 之后")
    argv_block = _block(text, "export const READ_ROUTE_ARGV", "\n}")
    for want in ARGV_WANT:
        key = want.split(":", 1)[0]
        if argv_block.count(key) != 1 or _flat(want) not in _flat(argv_block) or not _after(argv_block, key, PREV_ARGV):
            problems.append(f"READ_ROUTE_ARGV 里应只有一条逐字模板 {want} 并排在 {PREV_ROUTE} 的模板之后")
    specs = _block(text, "export const READ_ROUTE_SPECS", "\n];")
    if (specs.count(ROUTE) != 1 or ROUTE_LAST in specs or _flat(SPEC_WANT) not in _flat(specs)
            or not _after(specs, ROUTE, PREV_SPEC)):
        problems.append(f"READ_ROUTE_SPECS 里应只有一条 {ROUTE} 的登记项（逐字 {SPEC_WANT}）并排在 {PREV_ROUTE} 之后；"
                        f"{ROUTE_LAST} 不并进登记表")
    if not re.search(r"import\s*\{[^}]*\bHUB_TURNS_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction.ts" 引入 HUB_TURNS_ALLOW')
    for pattern in COUNT_NOTE_PATTERNS:
        numbers = [int(n) for n in re.findall(pattern, text)]
        if not numbers:
            problems.append(f"readroutes.ts 的三处条数注释应都还在（照 {pattern} 找不到）")
        elif min(numbers) < MIN_ROUTES:
            problems.append(f"readroutes.ts 的条数注释（照 {pattern}）应至少是 {MIN_ROUTES} 条，实际 {numbers}")
    metrics_at = flat_all.find(_flat(METRICS_NOTE_KEEP))
    turns_at = flat_all.find(_flat(TURNS_NOTE_WANT))
    if metrics_at < 0:
        problems.append("登记表说明里第 27 条（hub metrics）那一句原文应一字不动：" + METRICS_NOTE_KEEP)
    if turns_at < 0:
        problems.append("登记表说明里应补上逐字的一句：" + TURNS_NOTE_WANT)
    if metrics_at >= 0 and turns_at >= 0 and turns_at < metrics_at:
        problems.append("第 28 条那句应补在 hub metrics 那句之后")
    guide = _quizs_guide_problem(text)
    if guide:
        problems.append(guide)
    fail_if(problems, "服务路由（S01）")


def test_s02_whitelist_and_validators():
    """S02 / D02（合同「白名单」一节）：redaction.ts 导出 HUB_TURNS_ALLOW，逐条写的恰好 32 条叶子路径、次序与校验器逐字
    （不用展开），容器键 turns 与 totals 本身不登记；六个校验器/常量有声明，形状照合同；HUB_METRICS_ALLOW 的 25 条与
    HUB_INBOX_ALLOW 的七条一字不动。合格值放行、越界被遮的行为面由 V01 与战后白盒测试背书。"""
    text = read_rel(REDACTION_REL)
    block = _block(text, "export const HUB_TURNS_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const HUB_TURNS_ALLOW: AllowList = [ … ]（基线上还没有）"
    assert len(TURNS_ALLOW) == 32 and len(ROW_KEYS) == 23 and len(TOTALS_KEYS) == 6
    got = [(path, _enum_shape(validator)) for path, validator in zip(_allow_paths(block), _allow_validators(block))]
    want = [(path, _flat(validator)) for path, validator in TURNS_ALLOW]
    assert got == want, ("HUB_TURNS_ALLOW 逐条写的 32 条叶子路径与校验器应逐字是（次序照合同）：\n"
                         f"{want}\n实际：\n{got}")
    problems = []
    if "..." in strip_ts_comments(block):
        problems.append("HUB_TURNS_ALLOW 应逐条写满 32 条路径，不用展开（...）")
    for container in ("turns", "totals"):
        if [container] in _allow_paths(block):
            problems.append(f"容器键 {container} 本身不登记（登记了白名单就不再往里走到叶子；多出的键由投影拦下）")
    for name, start, expected in (("HUB_METRICS_ALLOW", "export const HUB_METRICS_ALLOW", METRICS_ALLOW),
                                  ("HUB_INBOX_ALLOW", "export const HUB_INBOX_ALLOW", INBOX_ALLOW_HEAD)):
        old_block = _block(text, start, "\n];")
        kept = [(path, _enum_shape(validator))
                for path, validator in zip(_allow_paths(old_block), _allow_validators(old_block))]
        if kept != [(path, _flat(validator)) for path, validator in expected]:
            problems.append(f"{name} 逐条写的路径与校验器应一字不动（合同 Non-goals），实际 {kept}")
    # 声明按「顶格的 function NAME / const NAME」找，不按名字在文件里的第一次出现；语句的起止按括号深度算
    masked, comments = _mask_ts(text)
    decls = _non_allow_decls(text, masked)

    def slices(name):
        lo, hi = spans[name]
        return slice(lo, hi)

    spans = {}
    for name in VALIDATORS:
        decl = _decl_re(name).search(masked)
        if not decl:
            problems.append(f"redaction.ts 应声明 {name}（顶格的 function 或 const 声明；导出与否不限，合同写死名字）")
        else:
            spans[name] = _decl_span(text, masked, decl.start())
    # 两个正则在「这条声明 + 它按名字引用的顶格常量」里找：内联与模块级常量（ISO_MS_UTC_RE 的写法）都认
    if ID in spans and not re.search(ID_SHAPE_RE, strip_ts_comments(_statement_with_constants(decls, ID))):
        problems.append(f"allowHubTurnsId 应按 ^[0-9]{{8}}T[0-9]{{12}}Z-[0-9a-f]{{4}}$ 放行字符串"
                        "（正则字面量，带不带 /u 都认；内联或模块级常量都行）")
    if KEY in spans:
        pattern_in = re.search(KEY_SHAPE_RE, _flat(strip_ts_comments(_statement_with_constants(decls, KEY))))
        if not pattern_in or "tokenShaped(" not in _flat(strip_ts_comments(text[slices(KEY)])):
            problems.append("allowHubTurnsSessionKey 应过 ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$（正则字面量，带不带 /u 都认；"
                            "内联或模块级常量都行）且用 tokenShaped 拒掉像凭据的串")
    if EXIT in spans:
        body = _flat(strip_ts_comments(text[slices(EXIT)]))
        if "bigint" not in body or "isInteger" not in body:
            problems.append("allowHubTurnsExitCode 应接 bigint 与「是整数的 number」（Number.isInteger）")
        if ">=0" in body or ">0" in body:
            problems.append("allowHubTurnsExitCode 不设下限（POSIX 上可能是负数）")
    if NULL_BOOL in spans:
        shape = _bool_shape(text[slices(NULL_BOOL)])
        if not _accepts_null(shape) or not _is_bool_only(shape):
            problems.append("allowNullableBool 应放行 null，否则 typeof value === \"boolean\"（参数名与写法不限）")
    if BOOL in spans:
        shape = _bool_shape(text[slices(BOOL)])
        if _accepts_null(shape) or not _is_bool_only(shape):
            problems.append("allowHubTurnsBool 只放行 true/false，不接 null")
    if ADAPTER in spans:
        statement = strip_ts_comments(text[slices(ADAPTER)])
        enum = re.search(r"allowEnum\s*\([^()]*\)", statement)
        if not enum or _enum_shape(enum.group(0)) != ADAPTER_SHAPE_WANT:
            problems.append(f"HUB_TURNS_ADAPTER_ENUM 应逐字是 {ADAPTER_SHAPE_WANT}（载体名，不是绑定名）")
        if "HUB_ADAPTER_ENUM" in statement:
            problems.append("HUB_TURNS_ADAPTER_ENUM 不应复用 HUB_ADAPTER_ENUM（那是 claude-code 那一套）")
    if len(spans) == len(VALIDATORS):
        # 新代码那一段（连每个声明上面紧挨着的说明注释）：理由里要写明 exit_code 在 POSIX 上可能是负数
        lo = max(0, min(start for start, _ in spans.values()) - 800)
        hi = max(end for _, end in spans.values())
        if "POSIX" not in comments[lo:hi]:
            problems.append("redaction.ts 的注释应写明理由（写在哪个位置不限）：exit_code 在 POSIX 上可能是负数（合同 Steps 2）")
    fail_if(problems, "白名单与校验器（S02）")


def _non_allow_decls(text, masked):
    """redaction.ts 里不是白名单数组的顶格声明：(名字, 语句文本, 语句抹掉注释与字符串后的文本)。白名单（语句里带
    AllowList）本身也点到那些键，要排掉。"""
    out = []
    pattern = r"^[ \t]*(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][\w$]*)|const\s+([A-Za-z_$][\w$]*))"
    for decl in re.finditer(pattern, masked, re.M):
        lo, hi = _decl_span(text, masked, decl.start())
        if "AllowList" in masked[lo:hi]:
            continue
        out.append((decl.group(1) or decl.group(2), text[lo:hi], masked[lo:hi]))
    return out


#: 函数声明或箭头函数（在抹掉注释与字符串的语句文本上认：键表旁边的注释里写了 => 不算）
FUNCTION_LIKE = re.compile(r"^\s*(?:export\s+)?(?:async\s+)?function\b|=\s*(?:async\s+)?function\b|=>")


def _references(masked_statement, name):
    """抹掉注释与字符串的语句里按名字引用了 name（整个标识符，不是别的名字的一部分，也不是注释里提到的）。"""
    return re.search(r"(?<![\w$])" + re.escape(name) + r"(?![\w$])", masked_statement) is not None


def _projection_functions(decls, key_names):
    """投影函数：(名字, 语句)。在全部顶格声明 decls 里找，不限于点到登记键的那几条（一审 B3）。

    合同 Steps 2 的两种写法都合规：键写在投影函数体里，或键写成模块级常量表、投影函数引用这些表（那时函数体里没有带引号
    的键名）。所以投影函数 = 函数声明或箭头函数，且它本身点到登记键（名字在 key_names 里），或按名字引用了点到登记键的
    声明；引用可以隔一层助手函数（助手引用键表、投影引用助手），所以一轮轮扩到不再有新名字为止。只有键表、没有函数时是空集。"""
    linked = set(key_names)
    functions = {}
    while True:
        new = [(name, statement) for name, statement, masked_statement in decls
               if name not in functions and FUNCTION_LIKE.search(masked_statement)
               and (name in linked or any(_references(masked_statement, other) for other in linked))]
        if not new:
            return list(functions.items())
        functions.update(new)
        linked.update(name for name, _ in new)


def test_s03_projection_wired_into_route():
    """S03 / D03（合同「投影」一段）：redaction.ts 里有一处投影（点到顶层 5 键、23 个行键与 totals 6 键的函数声明或箭头
    函数；键写成模块级常量表、函数引用这些表的写法同样合规）；readroutes.ts 从 ./redaction.ts 引入它、第 28 条路由项里
    调用它，并以 synthetic 加 HUB_TURNS_ALLOW 交给响应。多出来的键不出现、键序照内核的行为面由 V01 背书。"""
    text = read_rel(REDACTION_REL)
    masked, _ = _mask_ts(text)
    decls = _non_allow_decls(text, masked)
    quoted = [(name, _one_quote(statement)) for name, statement, _ in decls]
    row_decls = [item for item in quoted if '"quizs_fallback"' in item[1] or ('"turn_id"' in item[1] and '"session_key"' in item[1])]
    top_decls = [item for item in quoted if '"truncated"' in item[1] or ('"exec_seconds"' in item[1] and '"cost_turns"' in item[1])]
    problems = []
    if not row_decls:
        problems.append("redaction.ts 里应有投影函数（或它用的行键表）：点到行键 quizs_fallback、turn_id、session_key")
    if not top_decls:
        problems.append("redaction.ts 里应有投影函数：点到顶层的 truncated 与 totals 的 exec_seconds、cost_turns")
    combined = "".join(statement for _, statement in row_decls + top_decls)
    missing = [f'"{key}"' for key in TOP_KEYS + tuple(key for key, _ in ROW_KEYS) + tuple(key for key, _ in TOTALS_KEYS)
               if f'"{key}"' not in combined]
    if missing:
        problems.append("投影只留登记过的键，函数里应点到这些键：" + "、".join(missing))
    # 投影函数在全部顶格声明里找，不限于点到登记键的那几条（一审 B3：键表提到模块级时，函数体里没有带引号的键名）
    functions = _projection_functions(decls, {name for name, _ in row_decls + top_decls})
    if (row_decls or top_decls) and not functions:
        problems.append("投影应是一个函数声明或箭头函数，不是只有键表：函数体里点到登记键，或引用点到登记键的键表")
    routes_text = read_rel(READROUTES_REL)
    code = strip_ts_comments(routes_text)
    imported = set()
    for group in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        imported |= {part.strip() for part in group.group(1).split(",")}
    # 已接线：readroutes.ts 从 ./redaction.ts 引入的名字里，有一个对应的声明是投影函数（与上一条同一口径）
    wired = {name for name, _ in functions} & imported
    if not wired:
        problems.append('readroutes.ts 应从 "./redaction.ts" 引入投影函数（名字不限，合同建议 hubTurnsData）')
    route = _flat(_route_block(_one_quote(code), ROUTE))
    # 「先投影、再以 synthetic 交给响应」两种写法都认：投影结果先存进变量（name( 在 synthetic 之前），或内联写 synthetic: name(…)
    if wired and not any(_ordered(route, [f"{name}(", "synthetic"]) or re.search(r"synthetic:[^;]*" + re.escape(name) + r"\(", route)
                         for name in wired):
        problems.append(f"第 28 条路由项里应先调用投影（{sorted(wired)} 之一）、再以 synthetic 交给响应")
    if _flat(INVALID_JSON_500) not in route:
        problems.append("第 28 条路由项里应有退出 0 而 stdout 不是合法 JSON 时的 500：errorResponse(500, \"内核输出不是合法的 JSON\")")
    fail_if(problems, "投影（S03）")


def _pinned_number(text, pattern):
    """text 里照 pattern（一个捕获组：数字）的第一处写法；没有给 None。"""
    found = re.search(pattern, text)
    return int(found.group(1)) if found else None


def _count_problems(text, label, floor):
    """共享文件里的条数说法：至少 floor 处「N 条」的 N ≥ MIN_ROUTES，且「27 条」的旧说法不在（不钉「正好 28」）。"""
    numbers = [int(n) for n in re.findall(r"(\d+)\s*条", text)]
    problems = []
    if "27 条" in text:
        problems.append(f"{label} 里「27 条」的旧说法应全部改掉（第 28 条读路由落地后条数至少 {MIN_ROUTES}）")
    if sum(1 for n in numbers if n >= MIN_ROUTES) < floor:
        problems.append(f"{label} 说条数的「N 条」里至少 {floor} 处应不小于 {MIN_ROUTES}（实际 {numbers}）")
    return problems


def _runner_timeout_problems(runner):
    """kernel-runner.test.ts 的时限数组：值照 READ_ROUTE_SPECS 的登记次序配上路由名，再按名字核（不比尾串、不按倒数下标）。"""
    found = re.search(RUNNER_TIMEOUT_ARRAY, strip_ts_comments(runner))
    values = [value.strip() for value in found.group(1).split(",") if value.strip()] if found else []
    if not values:
        return ["kernel-runner.test.ts 应有 expect(READ_ROUTE_SPECS.map((spec) => spec.timeoutSeconds)).toEqual([…]) 这条时限数组"]
    specs = _block(read_rel(READROUTES_REL), "export const READ_ROUTE_SPECS", "\n];")
    names = re.findall(r'name:\s*"([^"]+)"', strip_ts_comments(specs))
    if len(values) != len(names) or len(set(names)) != len(names):
        return [f"kernel-runner.test.ts 的时限数组应与 READ_ROUTE_SPECS 的登记次序一一对应（登记 {len(names)} 条、"
                f"数组 {len(values)} 项），配上路由名才能按名字核"]
    by_name = dict(zip(names, values))
    return [f"kernel-runner.test.ts 的时限数组里 {name} 应是 {want}，实际 {by_name.get(name)}"
            for name, want in RUNNER_TIMEOUTS if by_name.get(name) != want]


def test_s04_package_tests_and_readme():
    """S04 / D05：routes-auth 的示例表加 api.hub.turns.get 一行（排在 api.hub.metrics.get 之后），toBe(N) 的 N ≥ 28；kernel-runner
    的 CASES 加一行（排在 api.hub.metrics.get 之后）、时限数组按 READ_ROUTE_SPECS 的登记次序配上路由名核（hub turns 是 30，
    不比尾串原文）、注释点名 hub turns；argv-templates 的 toHaveLength(N) 的 N ≥ 28、VALUELESS_FLAGS 不扩；三份用例与 README
    里「27 条」的旧说法不在、条数说法至少到 28（只核下限，不钉「正好 28」）；README 的结构表两行、路由表加一行（30 秒），
    两句历史叙述照旧。确切的条数由三份用例自己在 vitest 下核（V01）。"""
    problems = []
    # routes-auth：示例表加一行（排在 api.hub.metrics.get 之后）；条数只核下限。基线上这份文件说条数的地方有七处，下限只设五处
    routes_auth = read_rel(ROUTES_TEST_REL)
    if not _after(routes_auth, ROUTES_AUTH_ROW_WANT, ROUTES_AUTH_PREV_ROW):
        problems.append("routes-auth.test.ts 的 READ_ROUTE_EXAMPLES 应加一行 api.hub.turns.get → /api/v1/hub/turns?task=T072，"
                        "排在 api.hub.metrics.get 之后")
    listed = _pinned_number(routes_auth, ROUTES_AUTH_TOBE)
    if listed is None or listed < MIN_ROUTES:
        problems.append(f"routes-auth.test.ts 的 expect(listed.length).toBe(N)：N 应至少是 {MIN_ROUTES}（实际 {listed}）")
    problems += _count_problems(routes_auth, "routes-auth.test.ts", 5)
    # kernel-runner：CASES 加一行（排在 api.hub.metrics.get 之后）；时限数组按 READ_ROUTE_SPECS 的登记次序配上路由名再按名字核
    runner = read_rel(RUNNER_TEST_REL)
    if not _after(runner, RUNNER_ROW_WANT, RUNNER_PREV_ROW):
        problems.append("kernel-runner.test.ts 的 CASES 应加一行 { name: \"api.hub.turns.get\", path: \"/api/v1/hub/turns?task=T072\" }，"
                        "排在 api.hub.metrics.get 之后")
    if RUNNER_NOTE_WANT not in runner:
        problems.append(f"kernel-runner.test.ts 时限数组旁的注释应点名本片那一条：「{RUNNER_NOTE_WANT}」")
    problems += _count_problems(runner, "kernel-runner.test.ts", 3)
    problems += _runner_timeout_problems(runner)
    # argv-templates：toHaveLength 只核下限；VALUELESS_FLAGS 不扩
    argv = read_rel(ARGV_TEST_REL)
    length = _pinned_number(argv, ARGV_LENGTH)
    if length is None or length < MIN_ROUTES:
        problems.append(f"argv-templates.test.ts 的 expect(READ_ROUTE_SPECS).toHaveLength(N)：N 应至少是 {MIN_ROUTES}（实际 {length}）")
    problems += _count_problems(argv, "argv-templates.test.ts", 3)
    if _flat(VALUELESS_FLAGS_WANT) not in _flat(strip_ts_comments(argv)):
        problems.append("argv-templates.test.ts 的 VALUELESS_FLAGS 不应扩（仍只有 --version 与 --json）")
    readme = read_rel(README_REL)
    redaction_row = next((line for line in readme.splitlines() if "`src/redaction.ts`" in line), "")
    for piece in ("/hub/turns", "hub turns"):
        if piece not in redaction_row:
            problems.append(f"README 结构表 src/redaction.ts 那一行应补上 hub turns 白名单（缺「{piece}」；既有文字不动）")
    readroutes_row = next((line for line in readme.splitlines() if "`src/readroutes.ts`" in line), "")
    # README：结构表 readroutes.ts 那一行的条数只核下限；路由表加一行（30 秒）；两句历史叙述照旧
    row_count = _pinned_number(readroutes_row, README_ROW_COUNT)
    if row_count is None or row_count < MIN_ROUTES:
        problems.append(f"README 结构表 src/readroutes.ts 那一行应写「N 条读路由的表」且 N 至少是 {MIN_ROUTES}（实际 {row_count}）")
    problems += _count_problems(readme, "ts/packages/ui/README.md", 1)
    rows = [line for line in readme.splitlines() if line.startswith("GET /api/v1/hub/turns")]
    if not rows or not all(_flat(piece) in _flat(rows[0]) for piece in README_ROUTE_ROW_WANT):
        problems.append("README 路由表应加一行 GET /api/v1/hub/turns?task=<T>[&last=<N>] → config hub turns --task=<T> [--last=<N>] --json（30 秒）")
    for keep in README_KEEP:
        if keep not in readme:
            problems.append(f"README 的历史叙述「{keep}」应照旧不动")
    fail_if(problems, "包内用例与 README（S04）")


def test_s05_new_test_files():
    """S05 / D04：两份新用例文件就位（hub-turns-routes.test.ts、hub-turns-real.test.ts）并带着合同点名的记号——替身用例
    查 argv、三条 400 提示、不起子进程与 401；真内核用例带 --last=2、--json 与 truncated。逐字段相等由 V01 背书。"""
    problems = []
    for rel, marks in ((NEW_ROUTES_TEST_REL, NEW_ROUTES_MARKS), (NEW_REAL_TEST_REL, NEW_REAL_MARKS)):
        if not (REPO_ROOT / rel).is_file():
            problems.append(f"{rel} 不存在（T089 的新用例文件，合同 allowed_new_files）")
            continue
        flat = _flat(read_rel(rel))
        for piece in marks:
            if _flat(piece) not in flat:
                problems.append(f"{rel} 应含合同点名的记号：{piece}")
    fail_if(problems, "两份新用例（S05）")


def test_s06_frontend_api():
    """S06 / D06（合同「前端行为」一段与 Steps 10）：api.ts 有 HubTurn / HubTurnsTotals / HubTurnsData 三个类型（字段与可空性
    照合同「前端行为」一段：白名单放行 null 的项写 `| null`）与 getHubTurns(task: string, last?: number)（export function 或 export async
    function 都认）；live 分支打 /api/v1/hub/turns（查询带 task 与可选的 last、时限 30）；
    桩分支的命令数组逐字、三份夹具从 ./mock/hub-turns 引入并在函数体里用到。五态的结果由 V03 背书。"""
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    problems = []
    if not any(_flat(head + GET_SIG_WANT) in _flat(code) for head in GET_HEADS):
        problems.append("api.ts 应导出 getHubTurns(task: string, last?: number): Promise<Envelope<HubTurnsData>>"
                        "（export function 或 export async function）")
    assert len(HUB_TURN_FIELDS) == 23
    for name, fields in (("HubTurn", HUB_TURN_FIELDS), ("HubTurnsTotals", TOTALS_FIELDS), ("HubTurnsData", DATA_FIELDS)):
        decl = re.search(r"export\s+(?:interface|type)\s+" + name + r"\b[^{]*\{", code)
        if not decl:
            problems.append(f"api.ts 应导出类型 {name}（interface 或 type）")
            continue
        body = _flat(_braced_body(code, decl.group(0)[:-1]))
        for field, kind in fields:
            if not _field_in(body, field, kind):
                problems.append(f"类型 {name} 里应有字段 {field}: {kind}（可空的按可空收；可带 ?）")
    decl = re.search(r"export\s+(?:async\s+)?function\s+getHubTurns\b", code)
    if decl:
        masked, _ = _mask_ts(text)
        lo, hi = _decl_span(text, masked, masked.find("function getHubTurns"))
        body = _flat(strip_ts_comments(text[lo:hi]))
        for piece in LIVE_MARKS + STUB_MARKS:
            if _flat(piece) not in body:
                problems.append(f"getHubTurns 里应有（空白不敏感）：{piece}")
        for name in MOCK_NAMES:
            if name not in body:
                problems.append(f"getHubTurns 的桩分支应用到夹具 {name}")
            if not re.search(r"import\s*\{[^}]*\b" + name + r"\b[^}]*\}\s*from\s*['\"]\./mock/hub-turns['\"]", code):
                problems.append(f'api.ts 应从 "./mock/hub-turns" 引入 {name}')
    fail_if(problems, "前端数据层（S06）")


def test_s07_frontend_fixture_and_tests():
    """S07 / D06：src/mock/hub-turns.ts 导出三份夹具——HUB_TURNS_DATA（truncated 为假，至少五回合，含没交上的 output_ok 假、
    Quizs 式 cost_usd 为 null、超时的 timed_out 真、协调人的 session_key 是主任务号本身）、HUB_TURNS_TRUNCATED（truncated 为真、
    只留最后几条、totals 仍是全部的合计）、EMPTY_HUB_TURNS（turns 空、合计 0、cost_usd 为 null）；文件头标「示意数据」、只做
    类型导入；tests/api-hub-turns.test.ts 覆盖 live 与桩分支五态。行可以逐字写在导出里，也可以先写进共享的行表、导出时只
    引用它（attempt-001 的写法）：五种情形的记号在整份文件里找，截断那份按条数、或按 turns 的写法与全量那份不同来认。"""
    problems = [f"{rel} 不存在（T089 的新文件，合同 allowed_new_files）"
                for rel in (MOCK_REL, API_TEST_REL) if not (REPO_ROOT / rel).is_file()]
    if problems:
        fail_if(problems, "前端夹具与用例（S07）")
    mock = read_rel(MOCK_REL)
    code = strip_ts_comments(mock)
    data = _const_block(mock, "HUB_TURNS_DATA")
    truncated = _const_block(mock, "HUB_TURNS_TRUNCATED")
    empty = _const_block(mock, "EMPTY_HUB_TURNS")
    for name, block in (("HUB_TURNS_DATA", data), ("HUB_TURNS_TRUNCATED", truncated), ("EMPTY_HUB_TURNS", empty)):
        if not block:
            problems.append(f"src/mock/hub-turns.ts 应导出 export const {name}")
    mock_flat = _flat(mock)
    data_flat = _flat(data)
    if "truncated:false" not in data_flat:
        problems.append("HUB_TURNS_DATA 的 truncated 应为假")
    # 行可以逐字写在 HUB_TURNS_DATA 里，也可以先写进共享的行表、导出时只引用它（attempt-001 的写法）：情形记号在整份文件里找
    for piece in ("output_ok:false", "cost_usd:null", "timed_out:true"):
        if piece not in mock_flat:
            problems.append(f"HUB_TURNS_DATA 应含「{piece}」（五种情形里的一种）")
    rows = len(re.findall(r'turn_id:"', data_flat)) or len(re.findall(r'turn_id:"', mock_flat))
    if rows < 5:
        problems.append(f"HUB_TURNS_DATA 至少含五种情形（五回合），实际 {rows} 个回合")
    task = re.search(r'\btask:"(T[0-9]{3,6})"', data_flat)
    if task and f'session_key:"{task.group(1)}"' not in mock_flat:
        problems.append("HUB_TURNS_DATA 应有一个协调人回合：session_key 是主任务号本身")
    truncated_flat = _flat(truncated)
    if "truncated:true" not in truncated_flat:
        problems.append("HUB_TURNS_TRUNCATED 的 truncated 应为真")
    kept = len(re.findall(r'turn_id:"', truncated_flat))
    # 截断那份逐字写行时按条数比；只引用行表时（切片或另一份更短的表）按 turns 那一项的写法与全量那份不同来认
    if kept and not 0 < kept < rows:
        problems.append(f"HUB_TURNS_TRUNCATED 只留最后几条（少于全量的 {rows} 条），实际 {kept} 条")
    if not kept and _prop_expr(truncated_flat, "turns") == _prop_expr(data_flat, "turns"):
        problems.append("HUB_TURNS_TRUNCATED 只留最后几条：turns 应是行表的切片或另一份更短的行表，不该与 HUB_TURNS_DATA 同一个写法")
    totals = [_prop_expr(block_flat, "totals") for block_flat in (data_flat, truncated_flat)]
    if totals[0] and totals[1] and totals[0] != totals[1]:
        problems.append("HUB_TURNS_TRUNCATED 的 totals 仍应是全部回合的合计（与 HUB_TURNS_DATA 的 totals 是同一份）")
    empty_flat = _flat(empty)
    for piece in ("turns:[]", "truncated:false", "turns:0", "cost_usd:null"):
        if piece not in empty_flat:
            problems.append(f"EMPTY_HUB_TURNS 应含「{piece}」")
    if "示意数据" not in mock:
        problems.append("src/mock/hub-turns.ts 的文件头应标「示意数据」（照 src/mock/hub-metrics.ts 的写法）")
    if re.search(r"import\s*\{(?!type\b)[^}]*\}\s*from\s*['\"]\.\./api['\"]", code):
        problems.append("src/mock/hub-turns.ts 对 ../api 只做类型导入（import type），不做运行时导入")
    api_test = _flat(read_rel(API_TEST_REL))
    for piece in API_TEST_MARKS:
        if _flat(piece) not in api_test:
            problems.append(f"tests/api-hub-turns.test.ts 应含（live 分支与五态的记号）：{piece}")
    fail_if(problems, "前端夹具与用例（S07）")
