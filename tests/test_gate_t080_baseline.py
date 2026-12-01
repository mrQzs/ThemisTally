"""T080 战前门禁（服务片）：第 27 条只读路由、hub metrics 白名单、三份包内用例与 README 的条数（五份旧门禁推一代那条 11-30 撤掉）
（合同 t080-desktop-usage-by-post.v5；v6、v7 的 Steps 第 14 步与 v5 逐字相同，v7 的 Scope 另写明 attempt-005 整份重写这份用例时删掉的两处
引入不接，由 S07 核对：v2 的断言照旧，v4 Steps 第 13 条的四处改写由 S05 钉，v5 Steps 第 14 条的三件事由
S06–S08 钉）。基线：v2–v4 是 51722cde；v5 是 attempt-004 的候选，S01–S05 在那份候选上已经绿了，只有 S06–S08 红在
「裸 ? 的判定、回归用例、两处旧注释还没改」上。

断言范围（DoD 对照）：

- D01 / S01（合同 Behavior contract「正常输入」「边界输入」与 Steps 3）：readroutes.ts 加 GET /api/v1/hub/metrics——路由名、
  method、pattern、不收参数的 badParam（提示逐字）、走 HUB_METRICS_ALLOW 的 jsonRoute（时限 DEFAULT_TIMEOUT）、argv 模板与
  登记表条目逐字（空白不敏感），三处都排在 api.hub.inbox.get 之后，不标 public；import 里带 HUB_METRICS_ALLOW；
  三处条数注释还在，登记表说明里第 20、24、25、26 条那几句原文保留，hub inbox 那句之后补上第 27 条那句。
  400 且不起子进程、401、超时 504 的行为面由 V01 的替身用例背书。
- D02 / S02（合同「白名单」一节）：HUB_METRICS_ALLOW 恰 25 条路径、次序与校验器逐字；四个校验器有声明，名册七个名字与「站主」、
  名册外的短名正则、tokenShaped 落在新代码里；说明注释写明 reported_total。校验器的行为面（合格放行、越界被遮、null 的取舍）
  由 V01 与战后白盒测试背书。HUB_INBOX_ALLOW 的七条一字不动。
- D03 / S03：两份新用例文件就位（hub-metrics-routes.test.ts、hub-metrics-real.test.ts）；内容与真内核一致性由 V01 背书。
- D04 / S03：routes-auth、kernel-runner、argv-templates 三份包内用例加 api.hub.metrics.get 一行，条数改到 27，时限数组里它是 30。
- D05 / S03：README 的结构表两行、路由表一行；两句历史叙述照旧。
- D06 / S04（合同「兼容性」一节，五份旧门禁推一代）：站主 11-30 撤掉，见 S05 之前的说明。
- 站主 11-30 收窄（每加一条读路由不再连锁改门禁）：「27」只认「至少 27」、既有 27 条路由名都在；注释里的条数不钉；hub metrics
  只要求排在 hub inbox 之后，不再要求是表末；时限按路由名取，不比数组尾串。
- D01 / S06（合同 v5 Behavior contract「边界输入」与 Steps 14.1）：readroutes.ts 第 27 条路由的查询串判定改成合同逐字的
  input.request.url.includes("?") || new URL(input.request.url).search !== ""（裸 ? 也 400）；旧判定不在了；判定仍排在
  jsonRoute 之前（起子进程之前）；它上面那行注释逐字不变；api.hub.inbox.get 的判定（? 后为空也算没有）与它上面那行注释
  不跟着改。裸 ? 实测回 400 且不起子进程的行为面由 V01 背书。
- D01 / S07（合同 v5 Steps 14.2）：hub-metrics-routes.test.ts 现有那条「带查询参数 → 400」的 it 标题改成带「与裸 ?
  （/api/v1/hub/metrics?）」的新文；三个 target 的循环不动；循环之后、原来那句「查询参数不合格不起子进程」之前，依次是合同
  逐字的七行（状态 400、ok=false、exit_code=null、messages 逐字、不起子进程）。
- Steps 14.3 / S08：两处旧注释逐字换成新文（hub-metrics-real.test.ts 里 writeMailbox 上方那行、hub-metrics-routes.test.ts
  文件头含「两种真实形态」的那行；「token 为 0」换成「token 是数字」），前者紧跟的下一行不动。两份用例的 it 标题里其余
  「claude 式 token 为 0」的说法 v5 没让改，本文件不查。
- D07、D08（范围、报告）由调度器范围门禁与审核端管，本文件不重复。

基线上这些目标都还没做：失败落在「记号不在 / 形状不对」这类断言上，不是导入或收集错误。模块级只导入标准库，仓库文件的读取
都在用例函数里；本文件不用 ``pipeline`` 夹具，不起 node，全量 pytest 里照常跑。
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
NEW_ROUTES_TEST_REL = "ts/packages/ui/test/hub-metrics-routes.test.ts"
NEW_REAL_TEST_REL = "ts/packages/ui/test/hub-metrics-real.test.ts"

# S01：路由名、pattern、提示、argv 模板与登记表条目（合同逐字；比对时去掉全部空白、单引号当双引号）
ROUTE = "api.hub.metrics.get"
PREV_ROUTE = "api.hub.inbox.get"
PATTERN_WANT = 'exact("/api/v1/hub/metrics")'
BAD_PARAM_WANT = 'badParam("这条路由不收参数")'
ARGV_WANT = '"api.hub.metrics.get": ["config", "hub", "metrics", "--json"]'
METRICS_ARGV = ('"config"', '"hub"', '"metrics"', '"--json"')
#: 处理器：jsonRoute(state, <内联的 argv 或 argv 变量>, at("api.hub.metrics.get", DEFAULT_TIMEOUT), input, HUB_METRICS_ALLOW)
HANDLER_RE = r'jsonRoute\(state,.{1,200}?at\("api\.hub\.metrics\.get",DEFAULT_TIMEOUT\),input,HUB_METRICS_ALLOW\)'
SPEC_WANT = '{ name: "api.hub.metrics.get", path: "/api/v1/hub/metrics", timeoutSeconds: DEFAULT_TIMEOUT }'
#: readroutes.ts 里写「26 条」的三处（文件头、readRoutes() 说明、登记表说明）改掉之后不该再有；三处条数注释应还在，
#: 条数不钉（站主 11-30 收窄：原来钉「27 条」，每加一条读路由就要推一代）
OLD_COUNT_NOTES = ("// 26 条只读数据路由", "建 26 条读路由", "26 条读路由的登记表")
COUNT_NOTES = ("// *[0-9]+ *条只读数据路由", "建 *[0-9]+ *条读路由", "[0-9]+ *条读路由的登记表")
LETTERS_NOTE_KEEP = ("本片加的 hub letters 读路由（第 24 条）：GET /api/v1/hub/letters/<T> → config hub letters "
                     "--task=<T> --json，时限 30 秒（DEFAULT_TIMEOUT）。")
VERIFY_NOTE_KEEP = ("本片加的 plugins verify 读路由（第 25 条）：GET /api/v1/plugins-verify?id=<插件 id> → "
                    "plugins verify [--id] --json，时限 30 秒（DEFAULT_TIMEOUT）。")
INBOX_NOTE_KEEP = ("本片加的 hub inbox 读路由（第 26 条）：GET /api/v1/hub/inbox[?unread=1] → config hub letters "
                   "--to=站主 --last=200 [--unread] --json，时限 30 秒（DEFAULT_TIMEOUT）。")
METRICS_NOTE_WANT = ("本片加的 hub metrics 读路由（第 27 条）：GET /api/v1/hub/metrics → config hub metrics --json，"
                     "时限 30 秒（DEFAULT_TIMEOUT）。")

# S02：HUB_METRICS_ALLOW 的 25 条路径（合同逐条写死的次序）
COUNT, SECONDS, COST, AGENT = "allowHubMetricsCount", "allowHubMetricsSeconds", "allowHubMetricsCost", "allowHubMetricsAgent"
SHARED = (("turns", COUNT), ("seconds", SECONDS), ("cost_usd", COST), ("cost_turns", COUNT))
EXEC = (("exec_attempts", COUNT), ("exec_seconds", SECONDS))
METRICS_ALLOW = [(["schema_version"], 'allowEnum("hub-metrics.v1")')]
METRICS_ALLOW += [(["agents", "*", key], validator) for key, validator in (("agent", AGENT),) + SHARED]
METRICS_ALLOW += [(["agents", "*", key], "allowNonNegativeInt") for key in ("deliver_refusals", "prompt_tokens", "cache_read_tokens", "output_tokens")]
METRICS_ALLOW += [(["tasks", "*", key], validator) for key, validator in (("task", "allowHubLetterTaskId"),) + SHARED + EXEC]
METRICS_ALLOW += [(["totals", key], validator) for key, validator in SHARED]
METRICS_ALLOW += [(["totals", key], "allowNonNegativeInt") for key in ("prompt_tokens", "output_tokens")]
METRICS_ALLOW += [(["totals", key], validator) for key, validator in EXEC]
VALIDATORS = (AGENT, COUNT, SECONDS, COST)
AGENT_ROSTER = ("womovie-c8", "planner-opus", "contract-glm", "gate-sonnet", "audit-sonnet", "exec-step", "jev-judge", "站主")
AGENT_SHAPE_WANT = "/^[a-z0-9-]{1,32}$/u"
# HUB_INBOX_ALLOW 逐条写的七条顶层路径（T079 S02 钉过的；本片一字不动）
INBOX_ALLOW_HEAD = [
    (["schema_version"], 'allowEnum("hub-inbox.v1")'),
    (["to"], 'allowEnum("站主")'),
    (["task"], "allowEnum(null)"),
    (["unread_only"], "allowEnum(true,false)"),
    (["last"], "allowEnum(200n)"),
    (["total"], "allowNonNegativeInt"),
    (["unread"], "allowNonNegativeInt"),
]

# S03：三份包内用例与 README
ROUTES_AUTH_ROW_WANT = '"api.hub.metrics.get": "/api/v1/hub/metrics"'
RUNNER_ROW_WANT = 'name: "api.hub.metrics.get"'
VALUELESS_FLAGS_WANT = 'VALUELESS_FLAGS = new Set(["--version", "--json"])'
README_ROUTE_ROW_WANT = ("GET /api/v1/hub/metrics", "config hub metrics --json", "30 秒")
README_KEEP = ("本片加的 23 条只读数据路由", "23 条读路由、预览、14 条写路由")
#: 站主 11-30 收窄：包内用例与 README 的条数只认「至少 27」，删掉某条既有路由由这 27 个名字都在来抓；kernel-runner 的时限按
#: 路由名取（照 READ_ROUTE_SPECS 的登记次序配对），不比注释里的数组尾串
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

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------


def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


def need_file(rel):
    """断言仓库里的文件存在，返回相对路径。"""
    assert (REPO_ROOT / rel).is_file(), f"{rel} 不存在（基线上还没有，T080 的新文件）"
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
    """从 start_marker 起到 end_marker 止的一段（数组字面量切片用；找不到给空串）。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


#: TS 注释剥离：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"])//[^\n]*|/\*.*?\*/", re.S)


def _between(text, head, tail):
    """text 里 head 起到 tail 之前的一段（找不到给空串）。"""
    start = text.find(head)
    if start < 0:
        return ""
    end = text.find(tail, start)
    return text[start:end if end >= 0 else len(text)]


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def _after(haystack, later, earlier):
    """haystack 里 later 出现在 earlier 之后（两个都得在）。"""
    return haystack.find(earlier) >= 0 and haystack.find(later) > haystack.find(earlier)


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


def _mask_ts(text):
    """把字符串与注释的内容抹成空格，返回（抹后的文本, 只留注释的文本）：两份都与 text 等长、换行不动。
    抹过之后按行数括号深度、找顶层声明，不会被字面量里的括号与引号搅乱。正则字面量不单独认：合同钉死的
    /^[a-z0-9-]{1,32}$/u 里没有引号、花括号配对；别的正则里带引号认错成字符串，也只错到行尾。"""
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
    """顶格的 function NAME 或 const NAME 声明（可带 export / async）。在抹掉注释与字符串的文本上用：名字在注释、
    字符串或别的声明（如白名单数组）里出现不算声明。"""
    return re.compile(r"^[ \t]*(?:export\s+)?(?:async\s+)?(?:function\s+" + re.escape(name) + r"\b|const\s+"
                      + re.escape(name) + r"\b)", re.M)


def _decl_span(text, masked, at):
    """masked[at] 所在的那条顶格声明语句的起止偏移（text 与 masked 等长、行数相同）：起点头上的说明注释与紧挨着它的语句
    （中间没有空行）都算，止于括号深度回到 0 的那一行（以分号或右花括号收尾；没写分号就到空行或下一行顶格之前）。
    函数体里的空行、顶格的续行（如 `): boolean {`）都不影响。"""
    lines = text.split("\n")
    code = masked.split("\n")
    row = masked.count("\n", 0, at)
    first = row
    while first > 0 and lines[first - 1].strip():
        first -= 1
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
    return (sum(len(line) + 1 for line in lines[:first]),
            sum(len(line) + 1 for line in lines[:last]) + len(lines[last]))


def _prev_statement_start(text, at):
    """at 所在行的上面那一条顶层语句从哪里起（先跳过空行，再走到那一段非空行的第一行）；上面没有语句给 at。"""
    lines = text.split("\n")
    row = text.count("\n", 0, at)
    while row > 0 and not lines[row - 1].strip():
        row -= 1
    while row > 0 and lines[row - 1].strip():
        row -= 1
    return sum(len(line) + 1 for line in lines[:row])


def _spec_names(readroutes):
    """READ_ROUTE_SPECS 的路由名，按登记次序（kernel-runner 的时限数组照这个次序排）。"""
    return re.findall('name: *"([^"]+)"', _block(readroutes, "export const READ_ROUTE_SPECS"))


def _count_at_least(text, pattern, floor):
    """text 里 pattern 第一处抓到的条数不少于 floor；找不到算不够。"""
    m = re.search(pattern, text)
    return m is not None and int(m.group(1)) >= floor


def _says_at_least(text, unit, floor):
    """text 里有一处「N <unit>」（N 是数字，中间可隔空格）的 N 不少于 floor。"""
    return any(int(n) >= floor for n in re.findall("([0-9]+) *" + re.escape(unit), text))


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


def test_s01_service_route():
    """S01 / D01（合同 Behavior contract「正常输入」「边界输入」）：readroutes.ts 加 GET /api/v1/hub/metrics——路由名、method、
    pattern、不收参数的 badParam（提示逐字）、走 HUB_METRICS_ALLOW 的 jsonRoute（时限 DEFAULT_TIMEOUT）都在；argv 模板与登记表
    条目逐字（空白不敏感）；三处都排在 api.hub.inbox.get 之后；不标 public；import 里带 HUB_METRICS_ALLOW；三处「26 条」的
    旧说法不在了、三处条数注释还在（站主 11-30 收窄：条数不钉，也不再要求 hub metrics 是表里的末条）；第 20、24、25、26 条的
    说明原文保留，hub inbox 那句之后补上第 27 条那句（逐字）。400 且不起子进程、401、超时 504 的行为面由 V01 的替身用例背书。"""
    text = read_rel(READROUTES_REL)
    code = strip_ts_comments(text)
    quoted = _one_quote(code)
    flat = _flat(code)
    problems = []
    for label, piece in (("argv 模板", ARGV_WANT), ("登记表条目", SPEC_WANT), ("不收参数的 400", BAD_PARAM_WANT)):
        if _flat(piece) not in flat:
            problems.append(f"readroutes.ts 应含逐字片段（空白不敏感，{label}）：{piece}")
    route_at = quoted.find(f'name: "{ROUTE}"')
    if route_at < 0:
        problems.append(f'readRoutes() 的路由项应有 name: "{ROUTE}"')
    else:
        route = quoted[route_at:quoted.find("},", route_at)]
        route_flat = _flat(route)
        if _flat(PATTERN_WANT) not in route_flat:
            problems.append(f"新路由的 pattern 应逐字是 {PATTERN_WANT}")
        if 'method: "GET"' not in route:
            problems.append('新路由的 method 应是 "GET"')
        if re.search(r"\bpublic\b", route):
            problems.append("新路由不标 public（不带会话 401）")
        if _flat(BAD_PARAM_WANT) not in route_flat:
            problems.append('路由项的 handle 里应有 badParam("这条路由不收参数")（带查询串回 400、不起子进程）')
        if "new URL(input.request.url).search" not in route:
            problems.append("路由项应读 new URL(input.request.url).search 判查询串是否为空（合同 Steps 3）")
        if not re.search(HANDLER_RE, route_flat):
            problems.append('处理器应走 jsonRoute(state, argv, at("api.hub.metrics.get", DEFAULT_TIMEOUT), input, HUB_METRICS_ALLOW)')
        for piece in METRICS_ARGV:
            if piece not in route_flat:
                problems.append(f"路由项的 argv 应含 {piece}")
    # 站主 11-30 收窄：只核 hub metrics 排在 hub inbox 之后，不再要求它是表里的末条（后面还会追加读路由）
    routes = _block(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    names = re.findall(r'name:\s*"([^"]+)"', _one_quote(strip_ts_comments(routes)))
    if names.count(ROUTE) != 1 or PREV_ROUTE not in names or names.index(ROUTE) < names.index(PREV_ROUTE):
        problems.append(f"readRoutes() 里 {ROUTE} 应只有一条并排在 {PREV_ROUTE} 之后")
    argv_block = _block(text, "export const READ_ROUTE_ARGV", "\n}")
    if _flat(ARGV_WANT) not in _flat(argv_block) or not _after(argv_block, ROUTE, PREV_ROUTE):
        problems.append(f"READ_ROUTE_ARGV 里应有逐字模板 {ARGV_WANT} 并排在 {PREV_ROUTE} 之后")
    specs = _block(text, "export const READ_ROUTE_SPECS", "\n];")
    if _flat(SPEC_WANT) not in _flat(specs) or not _after(specs, ROUTE, PREV_ROUTE) or specs.count(ROUTE) != 1:
        problems.append(f"READ_ROUTE_SPECS 里应只有一条 {ROUTE} 的登记项并排在 {PREV_ROUTE} 之后")
    if not re.search(r"import\s*\{[^}]*\bHUB_METRICS_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction.ts" 引入 HUB_METRICS_ALLOW')
    for old in OLD_COUNT_NOTES:
        if old in text:
            problems.append(f"readroutes.ts 的「{old}」应改成 27 条")
    for note in COUNT_NOTES:
        if re.search(note, text) is None:
            problems.append(f"readroutes.ts 的三处条数注释（文件头、readRoutes() 说明、登记表说明）应还在，条数不钉：看不到「{note}」")
    # 登记表说明：三句既有的说明同在那一行上，基线里的先后是 letters（第 24 条）→ verify（第 25 条）→ inbox（第 26 条）。合同只说
    # 「原文保留、次序不变」并在 inbox 那句之后补第 27 条那句，所以分四件事核对：三句都在、第 27 条那句逐字在、三句的先后照基线
    # 不变、第 27 条那句排在 inbox 那句之后（不要求重排既有三句）。这里的 INBOX_NOTE_KEEP 是第 26 条那一句，不是 S06 查的那行注释。
    keep_notes = (LETTERS_NOTE_KEEP, VERIFY_NOTE_KEEP, INBOX_NOTE_KEEP)
    keep_at = [text.find(note) for note in keep_notes]
    metrics_at = text.find(METRICS_NOTE_WANT)
    missing = [note for note, at in zip(keep_notes, keep_at) if at < 0]
    if missing:
        problems.append("登记表说明里第 24、25、26 条那三句原文应一字不动地保留，找不到：" + "；".join(missing))
    if metrics_at < 0:
        problems.append("登记表说明里应在 hub inbox 那句之后补上逐字的一句：" + METRICS_NOTE_WANT)
    if min(keep_at) >= 0 and keep_at != sorted(keep_at):
        problems.append("登记表说明里第 24、25、26 条那三句的先后应照基线不变（letters（第 24 条）→ verify（第 25 条）→ "
                        "inbox（第 26 条）），不得被新工作挪位")
    if metrics_at >= 0 and keep_at[-1] >= 0 and metrics_at < keep_at[-1]:
        problems.append("第 27 条那句应补在 hub inbox 那句之后：" + METRICS_NOTE_WANT)
    for keep in ("api.hub.roles.get 是第 20 条", "（第 23 条）"):
        if keep not in text:
            problems.append(f"登记表说明里「{keep}」原文应保留")
    fail_if(problems, "服务路由（S01）")


def test_s02_whitelist_allow():
    """S02 / D02（合同「白名单」一节）：redaction.ts 导出 HUB_METRICS_ALLOW，逐条写的恰好 25 条路径、次序与校验器逐字
    （不用展开）；四个校验器（allowHubMetricsAgent / Count / Seconds / Cost）有声明；名册七个名字与「站主」、名册外的短名正则
    /^[a-z0-9-]{1,32}$/u 与 tokenShaped 落在新代码里；注释里写明 reported_total（校验器与白名单谁先谁后、注释写在哪里、
    函数体里有没有空行都不限：按声明处取语句，不按名字第一次出现的位置）；HUB_INBOX_ALLOW 的七条一字不动。
    合格值放行、越界被遮、各字段接不接 null 的行为面由 V01 与战后白盒测试背书。"""
    text = read_rel(REDACTION_REL)
    block = _block(text, "export const HUB_METRICS_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const HUB_METRICS_ALLOW: AllowList = [ … ]（基线上还没有）"
    assert len(METRICS_ALLOW) == 25
    got = [(path, _enum_shape(validator)) for path, validator in zip(_allow_paths(block), _allow_validators(block))]
    want = [(path, _flat(validator)) for path, validator in METRICS_ALLOW]
    assert got == want, ("HUB_METRICS_ALLOW 逐条写的 25 条路径与校验器应逐字是（次序照合同）：\n"
                         f"{want}\n实际：\n{got}")
    problems = []
    if "..." in strip_ts_comments(block):
        problems.append("HUB_METRICS_ALLOW 应逐条写满 25 条路径，不用展开（...）")
    inbox_block = _block(text, "export const HUB_INBOX_ALLOW", "\n];")
    inbox = [(path, _enum_shape(validator)) for path, validator in zip(_allow_paths(inbox_block), _allow_validators(inbox_block))]
    if inbox != [(path, _flat(validator)) for path, validator in INBOX_ALLOW_HEAD]:
        problems.append(f"HUB_INBOX_ALLOW 逐条写的七条顶层路径与校验器应一字不动（合同 Non-goals），实际 {inbox}")
    # 声明按「顶格的 function NAME / const NAME」找，不按名字在文件里的第一次出现（白名单数组里也写着校验器的名字）；
    # 语句的起止按括号深度算：校验器写在白名单之前还是之后、函数体里有没有空行，都不影响
    masked, comments = _mask_ts(text)
    spans = {}
    for name in VALIDATORS:
        decl = _decl_re(name).search(masked)
        if not decl:
            problems.append(f"redaction.ts 应声明校验器 {name}(value)（顶格的 function 或 const 声明；导出与否不限，合同写死名字）")
        else:
            spans[name] = _decl_span(text, masked, decl.start())
    allow_decl = _decl_re("HUB_METRICS_ALLOW").search(masked)
    if len(spans) == len(VALIDATORS) and allow_decl:
        # 新代码那一段：四个校验器与白名单的声明里最早的一条起（连它上面紧挨着的那条语句——放行集合常写成紧挨着的常量），
        # 到最晚的一条止
        allow_span = _decl_span(text, masked, allow_decl.start())
        lo = _prev_statement_start(text, min([start for start, _ in spans.values()] + [allow_span[0]]))
        hi = max([end for _, end in spans.values()] + [allow_span[1]])
        region = _one_quote(text[lo:hi])
        for name in AGENT_ROSTER:
            if f'"{name}"' not in region:
                problems.append(f"allowHubMetricsAgent 的放行集合应含名册里的「{name}」（新代码里应有这个名字的字面量）")
        if _flat(AGENT_SHAPE_WANT) not in _squash(masked[lo:hi]):
            problems.append(f"名册外的短名应按 {AGENT_SHAPE_WANT} 放行（新代码里应有这个正则，合同逐字）")
        if "tokenShaped(" not in masked[lo:hi]:
            problems.append("allowHubMetricsAgent 放行名册外的短名之前应用 tokenShaped 拒掉像凭据的名字"
                            "（在它的函数体里，或在新代码里它调用的辅助函数里）")
        if "reported_total" not in comments:
            problems.append("redaction.ts 的注释应写明理由（写在哪个位置不限）：cost_usd、三项 token 与 deliver_refusals 在内核里是"
                            " reported_total（没人回报时是 None），所以接 null（合同「白名单」一节）")
    fail_if(problems, "白名单（S02）")


def test_s03_package_tests_and_readme():
    """S03 / D03、D04、D05：两份新用例文件就位（hub-metrics-routes.test.ts、hub-metrics-real.test.ts）；routes-auth 的示例表加
    api.hub.metrics.get 一行、条数 26 改 27（「26 条读路由」「25 条读路由」的旧说法不在）；kernel-runner 的 CASES 加一行、时限
    数组里 hub metrics 是 30；argv-templates 的 toHaveLength 改 27、VALUELESS_FLAGS 不扩；README 的结构表
    两行（redaction.ts 行补 hub metrics 白名单、readroutes.ts 行写 27 条）、路由表加一行 GET /api/v1/hub/metrics（30 秒），
    两句历史叙述照旧。用例内容与真内核一致性由 V01 背书。站主 11-30 收窄：「27」都只认「至少 27」，既有 27 条路由名都在；
    时限按路由名取，不比注释里的数组尾串。"""
    problems = []
    for rel in (NEW_ROUTES_TEST_REL, NEW_REAL_TEST_REL):
        if not (REPO_ROOT / rel).is_file():
            problems.append(f"{rel} 不存在（T080 的新用例文件，合同 allowed_new_files）")
    # 站主 11-30 收窄（每加一条读路由不再连锁改门禁）：条数只认「至少 27」，删掉某条既有路由由 READ_ROUTES_27 都在来抓；
    # hub metrics 的时限按名字取（照 READ_ROUTE_SPECS 的登记次序配对），不比注释里的数组尾串
    readroutes = read_rel(READROUTES_REL)
    missing = [name for name in READ_ROUTES_27 if name not in _spec_names(readroutes)]
    if missing:
        problems.append(f"READ_ROUTE_SPECS 里应仍有既有的 27 条读路由，缺 {missing}")
    routes_auth = read_rel(ROUTES_TEST_REL)
    if ROUTES_AUTH_ROW_WANT not in routes_auth:
        problems.append("routes-auth.test.ts 的 READ_ROUTE_EXAMPLES 应加一行 api.hub.metrics.get → /api/v1/hub/metrics")
    if not _count_at_least(routes_auth, LISTED_LENGTH_RE, 27):
        problems.append("routes-auth.test.ts 的条数断言 expect(listed.length).toBe(N) 的 N 不应少于 27")
    for old in ("26 条读路由", "25 条读路由"):
        if old in routes_auth:
            problems.append(f"routes-auth.test.ts 的「{old}」应改成「27 条读路由」")
    if not _says_at_least(routes_auth, "条读路由", 27):
        problems.append("routes-auth.test.ts 应写「N 条读路由」，N 不少于 27")
    runner = read_rel(RUNNER_TEST_REL)
    if RUNNER_ROW_WANT not in runner:
        problems.append("kernel-runner.test.ts 的 CASES 应加一行 api.hub.metrics.get")
    if _runner_timeout(readroutes, runner, ROUTE) not in ("30", "DEFAULT_TIMEOUT"):
        problems.append("kernel-runner.test.ts 的时限数组里 api.hub.metrics.get（按登记次序配上名字）应是 30")
    if "26 条" in runner or not _says_at_least(runner, "条读路由", 27):
        problems.append("kernel-runner.test.ts 说「26 条」的三处应改成「N 条读路由」，N 不少于 27")
    argv = read_rel(ARGV_TEST_REL)
    if not _count_at_least(argv, SPECS_LENGTH_RE, 27):
        problems.append("argv-templates.test.ts 的 expect(READ_ROUTE_SPECS).toHaveLength(N) 的 N 不应少于 27")
    if "26 条" in argv or not _says_at_least(argv, "条读路由", 27):
        problems.append("argv-templates.test.ts 说「26 条」的三处应改成「N 条读路由」，N 不少于 27")
    if _flat(VALUELESS_FLAGS_WANT) not in _flat(strip_ts_comments(argv)):
        problems.append("argv-templates.test.ts 的 VALUELESS_FLAGS 不应扩（仍只有 --version 与 --json）")
    readme = read_rel(README_REL)
    redaction_row = next((line for line in readme.splitlines() if "`src/redaction.ts`" in line), "")
    for piece in ("/hub/metrics", "hub metrics"):
        if piece not in redaction_row:
            problems.append(f"README 结构表 src/redaction.ts 那一行应补上 hub metrics 白名单（缺「{piece}」；既有文字不动）")
    readroutes_row = next((line for line in readme.splitlines() if "`src/readroutes.ts`" in line), "")
    if not _says_at_least(readroutes_row, "条读路由的表", 27) or "25 条读路由的表" in readroutes_row:
        problems.append("README 结构表 src/readroutes.ts 那一行的「25 条读路由的表」应改成「N 条读路由的表」，N 不少于 27")
    rows = [line for line in readme.splitlines() if line.startswith("GET /api/v1/hub/metrics")]
    if not rows or not all(_flat(piece) in _flat(rows[0]) for piece in README_ROUTE_ROW_WANT):
        problems.append("README 路由表应加一行 GET /api/v1/hub/metrics → config hub metrics --json（30 秒）")
    for keep in README_KEEP:
        if keep not in readme:
            problems.append(f"README 的历史叙述「{keep}」应照旧不动")
    fail_if(problems, "包内用例与 README（S03）")


# S04（五份旧门禁推一代）站主 11-30 撤掉：它只核对 t042、t072、t073、t076、t079 的源码原文（条数正则、时限数组末七位、
# 应含与禁含清单、三组记号、互钉链），那几份门禁不再钉条数与表末，各自的路由由各自的行为断言护着，没有什么要推一代了。


# S05（v4 Steps 第 13 条）：hub-metrics-real.test.ts 的四处改写。新文照合同逐字（比对时去掉全部空白、单引号当双引号；两条长句
# 按句切开，执行端折行另起一个 // 也不影响）；旧文不在了；planner 的 cost_usd、cost_turns 两条与 contract-glm 的各条一条不动
# （不许顺手把整份断言放宽成只查类型）。
STEP13_NEW = (
    "claude 式回合（第 229 轮之前的记录，usage 只有 input_tokens 一类的 claude 键）",
    "→ 三项 token 是数字、不是 null（第 230 轮之前的内核合计为 0，第 230 轮起照 claude_usage 换算，具体值以内核为准）",
    "两种真实形态：整份 data 与内核一致（claude 式 token 是数字、pi 式 cost_usd 为 null 且 cost_turns 为 0）",
    "// claude 式（planner-opus）：回报花费、三项 token 是数字（不是 null）。",
    "本片基线在第 230 轮之前、末端在它之后，两边都要过，所以只断言类型，具体值由上面整份 data 与内核逐字段相等背书",
    'for (const key of ["prompt_tokens", "cache_read_tokens", "output_tokens"] as const) {',
    'expect(typeof planner[key], key).toBe("number");',
)
STEP13_OLD = (
    "三项 token 合计为 0（不是 null）",
    "claude 式 token 为 0、pi 式 cost_usd 为 null",
    "三项 token 为 0（不是 null）",
    'expect(planner["prompt_tokens"]).toBe(0);',
    'expect(planner["cache_read_tokens"]).toBe(0);',
    'expect(planner["output_tokens"]).toBe(0);',
)
STEP13_KEEP = ("；pi 式回合不回报",)
STEP13_KEEP += tuple(f'expect(planner["{key}"]).toBe({value});' for key, value in (("cost_usd", "0.5"), ("cost_turns", "1")))
STEP13_KEEP += tuple(f'expect(contract["{key}"]).toBe({value});' for key, value in
                     (("cost_usd", "null"), ("cost_turns", "0"), ("prompt_tokens", "1200"), ("cache_read_tokens", "200"),
                      ("output_tokens", "300")))


def test_s05_real_test_asserts_type_not_zero():
    """S05 / D03 与 Steps 第 13 条（v4）：hub-metrics-real.test.ts 的四处改写——文件头那句、第一个 it 的标题、planner 那一行注释
    换成合同逐字的新文；planner 的三条 toBe(0) 换成对三个键各断言 typeof 是 "number" 的循环；旧文不在了；planner 的 cost_usd、
    cost_turns 两条与 contract-glm 的各条一条不动。基线（第 230 轮之前，token 合计为 0）与末端（token 不是 0）两边都要过，所以
    这份用例对 claude 式的 token 只断言类型；具体值由「整份 data 与内核逐字段相等」那条背书（V01）。"""
    assert (REPO_ROOT / NEW_REAL_TEST_REL).is_file(), f"{NEW_REAL_TEST_REL} 不存在（T080 的新用例文件，合同 allowed_new_files）"
    text = _flat(read_rel(NEW_REAL_TEST_REL))
    problems = []
    for piece in STEP13_NEW:
        if _flat(piece) not in text:
            problems.append(f"hub-metrics-real.test.ts 应含 Steps 第 13 条的新文（空白不敏感）：{piece}")
    for old in STEP13_OLD:
        if _flat(old) in text:
            problems.append(f"hub-metrics-real.test.ts 的旧文应按 Steps 第 13 条改掉：{old}")
    for keep in STEP13_KEEP:
        if _flat(keep) not in text:
            problems.append(f"hub-metrics-real.test.ts 的这一条应一条不动（Steps 第 13 条）：{keep}")
    fail_if(problems, "两种真实形态的断言（S05，v4 Steps 第 13 条）")


# S06–S08（v5 Steps 第 14 条）：站在 attempt-004 的候选上要做的三件事。新文、旧文照合同逐字，比对形同 S05（去掉全部空白、
# 单引号当双引号）。两份新用例的 it 标题里其余「claude 式 token 为 0」的说法 v5 没让改：这里的旧文只取合同点名的几处，
# 不整份文件禁「claude 式 token 为 0」。
# S06（14.1）：第 27 条路由的查询串判定——裸 ? 也回 400、不起子进程
QUERY_LINE_NEW = ('if (input.request.url.includes("?") || new URL(input.request.url).search !== "") '
                  'return badParam("这条路由不收参数");')
QUERY_LINE_OLD = 'if (new URL(input.request.url).search !== "") return badParam("这条路由不收参数");'
QUERY_NOTE_KEEP = "// 这条路由不收任何参数：查询串非空（含一个光秃秃的 ?）在起子进程之前就 400"
BAD_RETURN = 'return badParam("这条路由不收参数");'
# api.hub.inbox.get 是另一条路由的口径（? 后为空也算没有）：它的判定与上面那行注释都不跟着改。
# 注释那行的常量名带 QUERY_：不能与 S01 的 INBOX_NOTE_KEEP（登记表说明里第 26 条那一句）同名，模块级后一个会把前一个盖掉。
INBOX_QUERY_KEEP = "const params = new URL(input.request.url).searchParams;"
INBOX_QUERY_NOTE_KEEP = "// 只认两种：一个参数都没有（? 后为空也算没有），或恰好一个 unread=1；其余先 badParam 再返回，不起内核"


def _route_block(text, route):
    """readRoutes() 里 name: "<route>" 那一项（到 handle 收尾的 }, 止；注释留着；没有给空串）。"""
    routes = _between(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    at = routes.find(f'name: "{route}"')
    if at < 0:
        return ""
    end = routes.find("},", at)
    return routes[at:end if end >= 0 else len(routes)]


def test_s06_bare_query_rejected_before_subprocess():
    """S06 / D01 与 Steps 14.1（v5）：readroutes.ts 第 27 条路由的查询串判定改成合同逐字的
    if (input.request.url.includes("?") || new URL(input.request.url).search !== "") return badParam("这条路由不收参数");
    （裸 ? 也 400）；旧判定不在了；判定仍排在 jsonRoute 之前（起子进程之前）；它上面那行注释逐字不变；
    api.hub.inbox.get 的判定（? 后为空也算没有）与它上面那行注释不跟着改。裸 ? 实测回 400 且不起子进程的行为面由 V01 背书。"""
    text = _one_quote(read_rel(READROUTES_REL))
    route = _route_block(text, ROUTE)
    assert route, f"readRoutes() 里应有第 27 条读路由 {ROUTE}（S01 钉的那一项）"
    route_flat = _flat(route)
    problems = []
    if _flat(QUERY_LINE_NEW) not in route_flat:
        problems.append("第 27 条路由的查询串判定应逐字是（空白不敏感）：\n" + QUERY_LINE_NEW)
    if _flat(QUERY_LINE_OLD) in route_flat:
        problems.append('只判 new URL(input.request.url).search !== "" 的旧判定应改掉（裸 ? 时 search 是空串，判不出来）')
    if _flat(QUERY_NOTE_KEEP) not in route_flat:
        problems.append("判定上面那行注释应逐字不变：" + QUERY_NOTE_KEEP)
    bad_at = route_flat.find(_flat(BAD_RETURN))
    if not 0 <= bad_at < route_flat.find("returnjsonRoute("):
        problems.append("badParam 那句应排在 jsonRoute( 之前（查询串不合格时不起子进程）")
    inbox_flat = _flat(_route_block(text, PREV_ROUTE))
    for label, piece in (("判定", INBOX_QUERY_KEEP), ("注释", INBOX_QUERY_NOTE_KEEP)):
        if _flat(piece) not in inbox_flat:
            problems.append(f"api.hub.inbox.get 的{label}是另一条路由的口径，不应跟着改；应仍含：{piece}")
    if 'input.request.url.includes("?")' in inbox_flat:
        problems.append('api.hub.inbox.get 的判定不应跟着加上 input.request.url.includes("?")（? 后为空也算没有，是它自己的口径）')
    fail_if(problems, "裸 ? 的判定（S06，v5 Steps 14.1）")


# S07（14.2）：hub-metrics-routes.test.ts 现有那条「带查询参数 → 400」的 it 里补裸 ? 这一档
BARE_TITLE_OLD = "带查询参数（?x=1、?unread=1）→ 400、提示「这条路由不收参数」、不起子进程"
BARE_TITLE_NEW = "带查询参数（?x=1、?unread=1）与裸 ?（/api/v1/hub/metrics?）→ 400、提示「这条路由不收参数」、不起子进程"
BARE_LOOP_KEEP = ('for (const target of ["/api/v1/hub/metrics?x=1", "/api/v1/hub/metrics?unread=1", '
                  '"/api/v1/hub/metrics?a=1&b=2"]) {')
#: 循环之后依次插入的七行（合同 14.2 逐字）。合同正文说「下面这六行」，列出来的是七行、后文也写「插入的这七行」：照列出来的核对。
BARE_LINES_NEW = (
    'const bare = await started.get("/api/v1/hub/metrics?");',
    "expect(bare.status).toBe(400);",
    "const bareBody = await envelopeOf(bare);",
    'expect(bareBody["ok"]).toBe(false);',
    'expect(bareBody["exit_code"]).toBe(null);',
    'expect(bareBody["messages"]).toEqual(["ERROR: 这条路由不收参数"]);',
    'expect(argvsOf(started.report), "裸 ? 不起子进程").toEqual([]);',
)
BARE_AFTER_KEEP = 'expect(argvsOf(started.report), "查询参数不合格不起子进程").toEqual([]);'


def test_s07_bare_query_regression_case():
    """S07 / D01 与 Steps 14.2（v5）：hub-metrics-routes.test.ts 现有那条 it 的标题改成带「与裸 ?
    （/api/v1/hub/metrics?）」的新文；三个 target 的循环不动；循环之后、原来那句「查询参数不合格不起子进程」之前，依次是合同
    逐字的七行（状态 400、ok=false、exit_code=null、messages 逐字、不起子进程）。这条用例跑起来的结果由 V01 背书。"""
    assert (REPO_ROOT / NEW_ROUTES_TEST_REL).is_file(), (
        f"{NEW_ROUTES_TEST_REL} 不存在（T080 的新用例文件，合同 allowed_new_files）")
    text = read_rel(NEW_ROUTES_TEST_REL)
    flat = _flat(text)
    problems = []
    # 合同 Scope（v6 起）：attempt-005 把这份用例整份重写、删了 READ_ROUTE_ARGV 与 readReport 的引入，一律不接——两处引入照候选原样保留
    code = _one_quote(strip_ts_comments(text))
    for name, source in (("READ_ROUTE_ARGV", "../src/readroutes.ts"), ("readReport", "./support.ts")):
        if not re.search(r"import\s*\{[^}]*\b" + name + r"\b[^}]*\}\s*from\s*['\"]" + re.escape(source) + r"['\"]", code):
            problems.append(f'hub-metrics-routes.test.ts 应仍从 "{source}" 引入 {name}（合同 Scope：不接整份重写，'
                            "其余内容照候选原样）")
    if _flat(BARE_TITLE_NEW) not in flat:
        problems.append("那条 it 的标题应逐字改成（空白不敏感）：" + BARE_TITLE_NEW)
    if _flat(BARE_TITLE_OLD) in flat:
        problems.append("旧标题应改掉：" + BARE_TITLE_OLD)
    # 只看那条 it 的正文：新标题起、下一条 it( 之前
    at = flat.find('"' + _flat(BARE_TITLE_NEW) + '"')
    nxt = flat.find('it("', at + 1) if at >= 0 else -1
    body = flat[at:nxt if nxt >= 0 else len(flat)] if at >= 0 else ""
    marks = (BARE_LOOP_KEEP,) + BARE_LINES_NEW + (BARE_AFTER_KEEP,)
    pos = [body.find(_flat(piece)) for piece in marks]
    missing = [piece for piece, found in zip(marks, pos) if found < 0]
    if missing:
        problems.append("那条 it 的正文里应含（循环之后、原来那句之前；逐字、空白不敏感）：\n" + "\n".join(missing))
    elif not all(earlier < later for earlier, later in zip(pos, pos[1:])):
        problems.append("那条 it 里的次序应是：三个 target 的循环 → 裸 ? 的七行 → 原来那句「查询参数不合格不起子进程」")
    fail_if(problems, "裸 ? 的回归用例（S07，v5 Steps 14.2）")


# S08（14.3）：两处旧注释统一成「token 是数字」（只改合同点名的两行，紧跟的下一行不动）
REAL_NOTE_OLD = "/** 两个回合：planner-opus 是 claude 式（回报花费、usage 只有 claude 键 → token 为 0），contract-glm 是 pi 式"
REAL_NOTE_NEW = ("/** 两个回合：planner-opus 是 claude 式（回报花费、usage 只有 claude 键 → token 是数字、不是 null），"
                 "contract-glm 是 pi 式")
REAL_NOTE_NEXT_KEEP = (" * （cost_usd 为 null、usage 带 pi 键）。session_cost_usd 都写上：turn_metrics 据此判定不是旧记录、"
                       "不做会话累计换算。 */")
ROUTES_NOTE_OLD = ("// 「?」）遮成 <redacted>、没登记的键不丢。两种真实形态（claude 式 token 为 0、pi 式 cost_usd 为 null "
                   "且 cost_turns 为 0）")
ROUTES_NOTE_NEW = ("// 「?」）遮成 <redacted>、没登记的键不丢。两种真实形态（claude 式 token 是数字、pi 式 cost_usd 为 null "
                   "且 cost_turns 为 0）")


def test_s08_old_comments_unified():
    """S08 / Steps 14.3（v5）：两处旧注释逐字换成新文——hub-metrics-real.test.ts 里 writeMailbox 上方那行注释的第一行、
    hub-metrics-routes.test.ts 文件头含「两种真实形态」的那一行（「token 为 0」换成「token 是数字」）；前者紧跟的下一行不动。
    只查这两处：两份用例的 it 标题里其余「claude 式 token 为 0」的说法 v5 没让改，这里不查。"""
    problems = [f"{rel} 不存在（T080 的新用例文件，合同 allowed_new_files）"
                for rel in (NEW_REAL_TEST_REL, NEW_ROUTES_TEST_REL) if not (REPO_ROOT / rel).is_file()]
    if problems:
        fail_if(problems, "两处旧注释（S08，v5 Steps 14.3）")
    real_flat = _flat(read_rel(NEW_REAL_TEST_REL))
    if _flat(REAL_NOTE_NEW) not in real_flat:
        problems.append("hub-metrics-real.test.ts 的 writeMailbox 上方那行注释应逐字改成（空白不敏感）：" + REAL_NOTE_NEW)
    if _flat(REAL_NOTE_OLD) in real_flat:
        problems.append("hub-metrics-real.test.ts 的 writeMailbox 上方那行注释还写着「token 为 0」，应按 Steps 14.3 改掉")
    if _flat(REAL_NOTE_NEXT_KEEP) not in real_flat:
        problems.append("writeMailbox 上方注释的下一行应一字不动：" + REAL_NOTE_NEXT_KEEP)
    routes_flat = _flat(read_rel(NEW_ROUTES_TEST_REL))
    if _flat(ROUTES_NOTE_NEW) not in routes_flat:
        problems.append("hub-metrics-routes.test.ts 文件头含「两种真实形态」的那行应逐字改成（空白不敏感）：" + ROUTES_NOTE_NEW)
    if _flat(ROUTES_NOTE_OLD) in routes_flat:
        problems.append("hub-metrics-routes.test.ts 文件头那行还写着「claude 式 token 为 0」，应按 Steps 14.3 改掉")
    fail_if(problems, "两处旧注释（S08，v5 Steps 14.3）")
