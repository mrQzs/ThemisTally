"""T080 战前门禁（服务片）：第 27 条只读路由、hub metrics 白名单、三份包内用例与 README 的条数、五份旧门禁推一代
（合同 t080-desktop-usage-by-post.v5；v6、v7 的 Steps 第 14 步与 v5 逐字相同，v7 的 Scope 另写明 attempt-005 整份重写这份用例时删掉的两处
引入不接，由 S07 核对：v2 的断言照旧，v4 Steps 第 13 条的四处改写由 S05 钉，v5 Steps 第 14 条的三件事由
S06–S08 钉）。基线：v2–v4 是 51722cde；v5 是 attempt-004 的候选，S01–S05 在那份候选上已经绿了，只有 S06–S08 红在
「裸 ? 的判定、回归用例、两处旧注释还没改」上。

断言范围（DoD 对照）：

- D01 / S01（合同 Behavior contract「正常输入」「边界输入」与 Steps 3）：readroutes.ts 加 GET /api/v1/hub/metrics——路由名、
  method、pattern、不收参数的 badParam（提示逐字）、走 HUB_METRICS_ALLOW 的 jsonRoute（时限 DEFAULT_TIMEOUT）、argv 模板与
  登记表条目逐字（空白不敏感），三处都排在 api.hub.inbox.get 之后（表末），不标 public；import 里带 HUB_METRICS_ALLOW；
  三处条数注释改 27，登记表说明里第 20、24、25、26 条那几句原文保留，hub inbox 那句之后补上第 27 条那句。
  400 且不起子进程、401、超时 504 的行为面由 V01 的替身用例背书。
- D02 / S02（合同「白名单」一节）：HUB_METRICS_ALLOW 恰 25 条路径、次序与校验器逐字；四个校验器有声明，名册七个名字与「站主」、
  名册外的短名正则、tokenShaped 落在新代码里；说明注释写明 reported_total。校验器的行为面（合格放行、越界被遮、null 的取舍）
  由 V01 与战后白盒测试背书。HUB_INBOX_ALLOW 的七条一字不动。
- D03 / S03：两份新用例文件就位（hub-metrics-routes.test.ts、hub-metrics-real.test.ts）；内容与真内核一致性由 V01 背书。
- D04 / S03：routes-auth、kernel-runner、argv-templates 三份包内用例加 api.hub.metrics.get 一行，条数与时限数组尾串改到 27。
- D05 / S03：README 的结构表两行、路由表一行；两句历史叙述照旧。
- D06 / S04（合同「兼容性」一节）：五份旧门禁推一代——只核对这些记号（含这几项、旧值已经不在），不逐字钉整行；
  t042 的时限数组末七块按条件与消息配对核对；「不应少于 23」与「末尾补 60、150、30」不动。
- D06 / S04 的 v2 两处（站主裁定）：t079 的 T073_DIRECT_WANT 只把「三处改成 25 条」推成「三处改成 26 条」，其余四项照 t073 的
  实际内容不动（t073 的三条直查不改）；t079 的 S01 不再要求 hub inbox 是路由表里的末条（判定、提示语、docstring 三处逐字改），
  「只有一条、排在 PREV_ROUTE 之后」仍在。hub metrics 排在表末、紧接 inbox 之后，由本文件的 S01 钉。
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

import ast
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
T042_REL = "tests/test_gate_t042_baseline.py"
T072_REL = "tests/test_gate_t072_baseline.py"
T073_REL = "tests/test_gate_t073_baseline.py"
T076_REL = "tests/test_gate_t076_baseline.py"
T079_REL = "tests/test_gate_t079_baseline.py"

# S01：路由名、pattern、提示、argv 模板与登记表条目（合同逐字；比对时去掉全部空白、单引号当双引号）
ROUTE = "api.hub.metrics.get"
PREV_ROUTE = "api.hub.inbox.get"
NEXT_ROUTE = "api.hub.reports.get"
PATTERN_WANT = 'exact("/api/v1/hub/metrics")'
BAD_PARAM_WANT = 'badParam("这条路由不收参数")'
ARGV_WANT = '"api.hub.metrics.get": ["config", "hub", "metrics", "--json"]'
METRICS_ARGV = ('"config"', '"hub"', '"metrics"', '"--json"')
#: 处理器：jsonRoute(state, <内联的 argv 或 argv 变量>, at("api.hub.metrics.get", DEFAULT_TIMEOUT), input, HUB_METRICS_ALLOW)
HANDLER_RE = r'jsonRoute\(state,.{1,200}?at\("api\.hub\.metrics\.get",DEFAULT_TIMEOUT\),input,HUB_METRICS_ALLOW\)'
SPEC_WANT = '{ name: "api.hub.metrics.get", path: "/api/v1/hub/metrics", timeoutSeconds: DEFAULT_TIMEOUT }'
#: readroutes.ts 里写「26 条」的三处（文件头、readRoutes() 说明、登记表说明）改掉之后不该再有；「27 条」的三个说法应在
OLD_COUNT_NOTES = ("// 28 条只读数据路由", "建 28 条读路由", "28 条读路由的登记表")
NEW_COUNT_NOTES = ("// 29 条只读数据路由", "建 29 条读路由", "29 条读路由的登记表")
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
RUNNER_TAIL_NEW = '"60, 150, 30, 30, 30, 30, 30, 30, 30]"'
RUNNER_TAIL_OLD = '"60, 150, 30, 30, 30, 30, 30, 30]"'
VALUELESS_FLAGS_WANT = 'VALUELESS_FLAGS = new Set(["--version", "--json"])'
README_ROUTE_ROW_WANT = ("GET /api/v1/hub/metrics", "config hub metrics --json", "30 秒")
README_KEEP = ("本片加的 23 条只读数据路由", "23 条读路由、预览、14 条写路由")

# S04：五份旧门禁与三份包内用例按合同「兼容性」一节推一代之后的记号
#: t042 源码里的条数正则是原始字符串，文件文本里只有一个反斜杠：这里也用原始字符串写。
T042_COUNT_NEW = r'r"29\s*条"'
T042_COUNT_OLD = r'r"28\s*条"'
#: 时限数组末七位的条件与消息（t042 与 t076 的 T042_TAIL 都是这一组；条件逐字、空白不敏感）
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
T042_WANT = ("len(values) >= 9:", "values[-9]", "values[-8]", "values[-7]", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]",
             "values[-1]", "三处改成 29 条")
T042_OLD = ("len(values) >= 8:", "三处改成 28 条", "最后一个值应是 30（hub turns）")
T042_KEEP = ("不应少于 23", "不应少于 23", "60、150、30")
#: 28 系七条（本片的当前代）与 27 系七条（上一代；t072 里留着「上一代在」的那几条）。
#: MARKS_N_IN 是 N 系七条里配的那两条「in」，数字比 N 小一（28 系配 toBe(27) in）；合同单独说的「marks_27_in 换成 27 系两条」
#: 就是 MARKS_28_IN 这一组，不是 MARKS_27_IN。
MARKS_29 = ('text.count("29 条") < 3', 't042.count("29 条") < 2', '"toBe(29)" not in routes_auth',
            '"toHaveLength(29)" not in argv', '"60, 150, 30, 30, 30, 30, 30, 30, 30]" not in runner')
MARKS_29_IN = ('"toBe(28)" in routes_auth', '"toHaveLength(28)" in argv')
MARKS_28 = ('text.count("28 条") < 3', 't042.count("28 条") < 2', '"toBe(28)" not in routes_auth',
            '"toHaveLength(28)" not in argv', '"60, 150, 30, 30, 30, 30, 30, 30]" not in runner')
MARKS_28_IN = ('"toBe(27)" in routes_auth', '"toHaveLength(27)" in argv')
MARKS_25 = ('text.count("25 条") < 3', 't042.count("25 条") < 2', '"toBe(25)" not in routes_auth',
            '"toHaveLength(25)" not in argv', '"60, 150, 30, 30, 30]" not in runner')
MARKS_25_IN = ('"toBe(24)" in routes_auth', '"toHaveLength(24)" in argv')
#: t072 的 S01 与 S11：当前代（27 系）、「上一代在」的两条与两条消息。25 系的条数记号（text.count("25 条") < 3 等）在 t072 里
#: 本来就不在（T079 已推过一代），合同 c 族那两条无处可替，所以这里不要求 26 系的条数记号出现在 t072 里。
#: t072 里没有 25 系的禁含清单（T079 已推过一代），旧值只核对 26 系那五条写法与两条旧消息。
T072_WANT = MARKS_29 + MARKS_29_IN + ("条数注释 28 应改 29", "「29 条」应出现至少三处")
T072_OLD = MARKS_28 + MARKS_28_IN + ("条数注释 27 应改 28", "「28 条」应出现至少三处")
#: 同一个条数正则记号写在旧门禁的 Python 源码文件文本里：非原始字符串（两个反斜杠；仓库里 t073、t079 都是这一种）或原始字符串
#: （一个），两种都认（合同 a 族）。四个反斜杠的形式在仓库里零命中：当「应含」会把照合同改的正确实现判红，当「应不在」恒不命中。
T073_COUNT_NEW = (r'r"29\\s*条"', r'r"29\s*条"')
T073_COUNT_OLD = (r'r"28\\s*条"', r'r"28\s*条"')
#: 合同第 8 条的逐项对照里没有 values[-2]（-2 推成 -3、-1 不动，清单仍是六项）：只要求这六项，不替合同补第七项。
T073_WANT = ("len(values) >= 9:", "values[-9]", "values[-8]", "values[-7]", "values[-6]", "values[-5]", "values[-4]", "values[-3]", "values[-2]", "values[-1]")
T073_OLD = ("len(values) >= 8:",)
T076_COUNT_NEW = "T042_COUNT_NEW = r'" + T042_COUNT_NEW + "'"
T076_COUNT_NEW_OLD = "T042_COUNT_NEW = r'" + T042_COUNT_OLD + "'"
T076_COUNT_OLD = "T042_COUNT_OLD = r'" + T042_COUNT_OLD + "'"
T076_COUNT_OLD_OLD = "T042_COUNT_OLD = r'" + r'r"25\s*条"' + "'"
T076_WANT = ("应改成 29 条", "应写「29 条」")
T076_OLD = ("应改成 28 条", "应写「28 条」", "marks_27_in", "23 条读路由的表")
T079_OLD_NOTES = ("// 28 条只读数据路由", "建 28 条读路由", "28 条读路由的登记表")
#: t079:70 现有的 NEW_COUNT_NOTES 第一项没有「// 」前缀（:69 的 OLD_COUNT_NOTES 才有）；兼容性第 10 条只把 26 换成 27、形状不变。
T079_NEW_NOTES = ("29 条只读数据路由", "建 29 条读路由", "29 条读路由的登记表")
#: v2（站主裁定）：t073 :659-:664 的三条直查与 :660 的提示语本片不用改（改完仍然成立），所以 t079 的 T073_DIRECT_WANT 只把会失效的
#: 那一项「三处改成 26 条」推成「三处改成 27 条」（t073 :640 的禁含清单推了一代），其余四项照 t073 的实际内容不动。
T079_DIRECT_WANT = ('"toBe(25)" in routes_auth', '"60, 150, 30, 30, 30]" in runner', '"toHaveLength(25)" in argv',
                    "条数 25 应改 26", "三处改成 28 条")
T073_DIRECT_KEEP = T079_DIRECT_WANT[:4]
#: t073 的 S11 对 t042 的禁含清单（:640）：25 系推成 26 系；条数正则记号同样非原始、原始两种写法都认（用法同 T073_COUNT_NEW）
T073_FORBID_COUNT_NEW = (r'r"28\\s*条"', r'r"28\s*条"')
T073_FORBID_COUNT_OLD = (r'r"27\\s*条"', r'r"27\s*条"')
T073_T042_FORBID_WANT = ("len(values) >= 8:", "三处 28 条", "三处改成 28 条")
T073_T042_FORBID_OLD = ("len(values) >= 7:", "三处 27 条", "三处改成 27 条")
#: v2（站主裁定）：t079 的 S01 不再要求 hub inbox 是路由表里的末条——判定里删掉 or names[-1] != ROUTE、提示语改写，
#: READ_ROUTE_ARGV 那条的提示语去掉「（追加在表末）」、docstring 去掉「（路由表里是末条）」；READ_ROUTE_SPECS 那条的提示语本版不动。
T079_S01_GONE = ("or names[-1] != ROUTE", "应只有一条并追加在表末（{PREV_ROUTE} 之后）",
                 "READ_ROUTE_ARGV 里应有无参模板并排在 {PREV_ROUTE} 之后（追加在表末）", "（路由表里是末条）")
T079_S01_WANT = ("应只有一条并排在 {PREV_ROUTE} 之后", "READ_ROUTE_ARGV 里应有无参模板并排在 {PREV_ROUTE} 之后")
T079_S01_KEEP = ("names.count(ROUTE) != 1", "PREV_ROUTE not in names", "names.index(ROUTE) < names.index(PREV_ROUTE)")
#: t079 里 marks_25_in 改名 marks_26_in 的落点（:811、:813）；模块 docstring 与 :814 的提示语里还提到旧名，不能整份文件禁
T079_GROUPS_NEW = '("marks_new", "marks_28_in", "marks_old")'
T079_GROUPS_OLD = '("marks_new", "marks_27_in", "marks_old")'
RUNNER_TAIL_5 = '"60, 150, 30, 30, 30]"'
T073_COUNT_25 = (r'r"25\\s*条"', r'r"25\s*条"')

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


def _assigned(text, statement):
    """text 里有一行恰好是 statement（顶格的赋值行；注释里提到的同名记号不算）。"""
    return re.search(r"(?m)^" + re.escape(statement) + r"[ \t]*$", text) is not None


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


def _s11_required(text, read_line):
    """t073 S11 里核对某份旧门禁的应含清单：read_line 那一行起、到下一个 for old in ( 之前的那一段。"""
    start = text.find(read_line)
    if start < 0:
        return ""
    end = text.find("for old in (", start)
    return text[start:end if end >= 0 else len(text)]


def _literal_tuple(text, name):
    """Python 源码 text 里 ``name = (…)`` 那个元组各字符串字面量的值（右括号在行尾；找不到给空表）。"""
    m = re.search(r"(?<![\w])" + re.escape(name) + r"\s*=\s*\((.*?)\)\s*\n", text, re.S)
    if not m:
        return []
    values = []
    for lit in re.findall(r'''r?'[^']*'|r?"[^"]*"''', m.group(1)):
        # 原始字符串字面量直接去前缀与引号（去掉 r 前缀再求值，反斜杠数就错了）
        values.append(lit[2:-1] if lit[:2] in ("r'", 'r"', "R'", 'R"') else ast.literal_eval(lit))
    return values


def _assigned_str(text, name):
    """text 里顶格的 ``name = '…'``（右值是一个字符串字面量，单、双引号都认）的值；没有这一行给 None。
    原始字符串直接去前缀与引号（去掉 r 前缀再求值，反斜杠数就错了）。"""
    m = re.search(r"(?m)^" + re.escape(name) + r"\s*=\s*(r?'[^']*'|r?\"[^\"]*\")[ \t]*$", text)
    if not m:
        return None
    lit = m.group(1)
    return lit[2:-1] if lit[:2] in ("r'", 'r"', "R'", 'R"') else ast.literal_eval(lit)


def test_s01_service_route():
    """S01 / D01（合同 Behavior contract「正常输入」「边界输入」）：readroutes.ts 加 GET /api/v1/hub/metrics——路由名、method、
    pattern、不收参数的 badParam（提示逐字）、走 HUB_METRICS_ALLOW 的 jsonRoute（时限 DEFAULT_TIMEOUT）都在；argv 模板与登记表
    条目逐字（空白不敏感）；三处都排在 api.hub.inbox.get 之后（表末）；不标 public；import 里带 HUB_METRICS_ALLOW；三处「27 条」的
    旧说法不在了、「29 条」的三个说法应在；第 20、24、25、26 条的说明原文保留，hub inbox 那句之后补上第 27 条那句（逐字）。
    400 且不起子进程、401、超时 504 的行为面由 V01 的替身用例背书。"""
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
    routes = _block(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    names = re.findall(r'name:\s*"([^"]+)"', _one_quote(strip_ts_comments(routes)))
    if (names.count(ROUTE) != 1 or PREV_ROUTE not in names or names.index(ROUTE) < names.index(PREV_ROUTE)
            or names[-1] != NEXT_ROUTE or names.index(NEXT_ROUTE) <= names.index(ROUTE)):
        problems.append(f"readRoutes() 里 {ROUTE} 应只有一条并排在 {PREV_ROUTE} 之后，末条应是 {NEXT_ROUTE}")
    argv_block = _block(text, "export const READ_ROUTE_ARGV", "\n}")
    if _flat(ARGV_WANT) not in _flat(argv_block) or not _after(argv_block, ROUTE, PREV_ROUTE):
        problems.append(f"READ_ROUTE_ARGV 里应有逐字模板 {ARGV_WANT} 并排在 {PREV_ROUTE} 之后（追加在表末）")
    specs = _block(text, "export const READ_ROUTE_SPECS", "\n];")
    if _flat(SPEC_WANT) not in _flat(specs) or not _after(specs, ROUTE, PREV_ROUTE) or specs.count(ROUTE) != 1:
        problems.append(f"READ_ROUTE_SPECS 里应只有一条 {ROUTE} 的登记项并排在 {PREV_ROUTE} 之后（追加在表末）")
    if not re.search(r"import\s*\{[^}]*\bHUB_METRICS_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction.ts" 引入 HUB_METRICS_ALLOW')
    for old in OLD_COUNT_NOTES:
        if old in text:
            problems.append(f"readroutes.ts 的「{old}」应改成 29 条")
    for new in NEW_COUNT_NOTES:
        if new not in text:
            problems.append(f"readroutes.ts 应写「{new}」（条数 28 改 29）")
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
    数组尾串改成 "60, 150, 30, 30, 30, 30, 30]"；argv-templates 的 toHaveLength 改 27、VALUELESS_FLAGS 不扩；README 的结构表
    两行（redaction.ts 行补 hub metrics 白名单、readroutes.ts 行写 27 条）、路由表加一行 GET /api/v1/hub/metrics（30 秒），
    两句历史叙述照旧。用例内容与真内核一致性由 V01 背书。"""
    problems = []
    for rel in (NEW_ROUTES_TEST_REL, NEW_REAL_TEST_REL):
        if not (REPO_ROOT / rel).is_file():
            problems.append(f"{rel} 不存在（T080 的新用例文件，合同 allowed_new_files）")
    routes_auth = read_rel(ROUTES_TEST_REL)
    if ROUTES_AUTH_ROW_WANT not in routes_auth:
        problems.append("routes-auth.test.ts 的 READ_ROUTE_EXAMPLES 应加一行 api.hub.metrics.get → /api/v1/hub/metrics")
    if "toBe(29)" not in routes_auth or "toBe(28)" in routes_auth:
        problems.append("routes-auth.test.ts 的条数 28 应改 29")
    for old in ("28 条读路由", "27 条读路由"):
        if old in routes_auth:
            problems.append(f"routes-auth.test.ts 的「{old}」应改成「29 条读路由」")
    if "29 条读路由" not in routes_auth:
        problems.append("routes-auth.test.ts 应写「29 条读路由」")
    runner = read_rel(RUNNER_TEST_REL)
    if RUNNER_ROW_WANT not in runner:
        problems.append("kernel-runner.test.ts 的 CASES 应加一行 api.hub.metrics.get")
    if RUNNER_TAIL_NEW not in runner or RUNNER_TAIL_OLD in runner:
        problems.append(f"kernel-runner.test.ts 的时限数组尾串应是 {RUNNER_TAIL_NEW}")
    if "28 条" in runner or "29 条" not in runner:
        problems.append("kernel-runner.test.ts 说「28 条」的三处应改成「29 条」")
    argv = read_rel(ARGV_TEST_REL)
    if "toHaveLength(29)" not in argv or "toHaveLength(28)" in argv:
        problems.append("argv-templates.test.ts 的 toHaveLength 应改 29")
    if "28 条" in argv or "29 条" not in argv:
        problems.append("argv-templates.test.ts 说「28 条」的三处应改成「29 条」")
    if _flat(VALUELESS_FLAGS_WANT) not in _flat(strip_ts_comments(argv)):
        problems.append("argv-templates.test.ts 的 VALUELESS_FLAGS 不应扩（仍只有 --version 与 --json）")
    readme = read_rel(README_REL)
    redaction_row = next((line for line in readme.splitlines() if "`src/redaction.ts`" in line), "")
    for piece in ("/hub/metrics", "hub metrics"):
        if piece not in redaction_row:
            problems.append(f"README 结构表 src/redaction.ts 那一行应补上 hub metrics 白名单（缺「{piece}」；既有文字不动）")
    readroutes_row = next((line for line in readme.splitlines() if "`src/readroutes.ts`" in line), "")
    if "29 条读路由的表" not in readroutes_row or "28 条读路由的表" in readroutes_row:
        problems.append("README 结构表 src/readroutes.ts 那一行的「28 条读路由的表」应改成「29 条读路由的表」")
    rows = [line for line in readme.splitlines() if line.startswith("GET /api/v1/hub/metrics")]
    if not rows or not all(_flat(piece) in _flat(rows[0]) for piece in README_ROUTE_ROW_WANT):
        problems.append("README 路由表应加一行 GET /api/v1/hub/metrics → config hub metrics --json（30 秒）")
    for keep in README_KEEP:
        if keep not in readme:
            problems.append(f"README 的历史叙述「{keep}」应照旧不动")
    fail_if(problems, "包内用例与 README（S03）")


def test_s04_old_gates_pushed():
    """S04 / D06（合同「兼容性」一节）：点名的旧断言按写死的改法推一代——t042 的条数正则改 27、时限数组由末六位改成末七位
    （条件与消息配对；下限「不应少于 23」与消息「末尾补 60、150、30」不动）；t072 的条数、toBe / toHaveLength 与时限数组末尾；
    t073 的 S11 对 t042、t072 的应含清单；t076 的条数常量、README 两行、S10 的三组记号（值从它自己的元组字面里读出来比），
    它查 t073 用的 T073_COUNT_NEW / OLD 与 t073 的应含清单对得上；t079 的两组条数说明、条数常量、T042_TAIL 与改名后的
    marks_26_in；t079 的 T073_DIRECT_WANT 与 S01 按 v2 的两处裁定核对。只核对这些记号，不逐字钉整行。"""
    problems = []
    t042 = read_rel(T042_REL)
    for piece in (T042_COUNT_NEW,) + T042_WANT:
        if piece not in t042:
            problems.append(f"t042 应含「{piece}」")
    for old in (T042_COUNT_OLD,) + T042_OLD:
        if old in t042:
            problems.append(f"t042 的「{old}」应按兼容性一节推一代")
    if t042.count("不应少于 23") < 2 or "60、150、30" not in t042:
        problems.append("t042 的下限「不应少于 23」与消息「末尾补 60、150、30」不应改动")
    t042_flat = _flat(t042)
    for cond, label in T042_TAIL:
        at = t042_flat.find(_flat(cond))
        if at < 0:
            problems.append(f"t042 的时限数组应有条件「{cond}」")
            continue
        segment = t042_flat[at:]
        nxt = segment.find("ifvalues[", 1)
        if _flat(label) not in segment[:nxt if nxt >= 0 else len(segment)]:
            problems.append(f"t042 的「{cond}」之后应紧跟消息「{label}」（条件与消息配对）")
    t072 = read_rel(T072_REL)
    for piece in T072_WANT:
        if piece not in t072:
            problems.append(f"t072 应含「{piece}」")
    for old in T072_OLD:
        if old in t072:
            problems.append(f"t072 的「{old}」应按兼容性一节推一代")
    t073 = read_rel(T073_REL)
    t042_marks = _s11_required(t073, "t042 = read_rel(T042_REL)")
    if not t042_marks:
        problems.append("t073 的 S11 应仍有核对 t042 的应含清单（t042 = read_rel(T042_REL)）")
    else:
        for piece in T073_WANT:
            if piece not in t042_marks:
                problems.append(f"t073 的 S11 核对 t042 的应含清单里应有「{piece}」")
        if not any(mark in t042_marks for mark in T073_COUNT_NEW):
            problems.append("t073 的 S11 应把 t042 的条数记号（应含清单）改成 r\"28\\\\s*条\"")
        for old in T073_OLD + T073_COUNT_OLD:
            if old in t042_marks:
                problems.append(f"t073 的 S11 对 t042 的应含清单里「{old}」应推一代")
    t072_marks = _s11_required(t073, "t072 = read_rel(T072_REL)")
    if not t072_marks:
        problems.append("t073 的 S11 应仍有核对 t072 的应含清单（t072 = read_rel(T072_REL)）")
    else:
        for piece in MARKS_29 + MARKS_29_IN:
            if piece not in t072_marks:
                problems.append(f"t073 的 S11 核对 t072 的应含清单里应有「{piece}」")
        for old in MARKS_25 + MARKS_25_IN:
            if old in t072_marks:
                problems.append(f"t073 的 S11 对 t072 的应含清单里「{old}」应推一代")
    # 两段禁含清单（for old in ( … ) 之后）：对 t042 的 25 系推成 26 系，对 t072 的 25 系七条推成 26 系七条
    t072_read_at = t073.find("t072 = read_rel(T072_REL)")
    t042_old_at = t073.find("for old in (", t073.find("t042 = read_rel(T042_REL)"))
    t042_forbidden = t073[t042_old_at:t072_read_at] if t042_old_at >= 0 and t072_read_at > t042_old_at else ""
    if not any(mark in t042_forbidden for mark in T073_FORBID_COUNT_NEW):
        problems.append("t073 的 S11 对 t042 的禁含清单里应有条数记号 r\"27\\\\s*条\"（非原始或原始写法；25 系推成 27 系）")
    for piece in T073_T042_FORBID_WANT:
        if piece not in t042_forbidden:
            problems.append(f"t073 的 S11 对 t042 的禁含清单里应有「{piece}」（25 系推成 26 系）")
    for old in T073_FORBID_COUNT_OLD + T073_T042_FORBID_OLD:
        if old in t042_forbidden:
            problems.append(f"t073 的 S11 对 t042 的禁含清单里「{old}」应推一代")
    t072_old_at = t073.find("for old in (", t072_read_at)
    t072_forbidden = t073[t072_old_at:] if t072_old_at >= 0 else ""
    for piece in MARKS_28 + MARKS_28_IN:
        if piece not in t072_forbidden:
            problems.append(f"t073 的 S11 对 t072 的禁含清单里应有「{piece}」（25 系推成 26 系）")
    for old in MARKS_25 + MARKS_25_IN:
        if old in t072_forbidden:
            problems.append(f"t073 的 S11 对 t072 的禁含清单里「{old}」应推一代")
    # v2：t073 自己的三条直查与提示语不用改（本片改完仍然成立），t079 的 T073_DIRECT_WANT 照它们的实际内容写
    for piece in T073_DIRECT_KEEP:
        if piece not in t073:
            problems.append(f"t073 的三条直查不用改，应仍含「{piece}」")
    t076 = read_rel(T076_REL)
    for piece in ("28 条读路由的表", "29 条读路由的表", "marks_28_in") + T076_WANT:
        if piece not in t076:
            problems.append(f"t076 应含「{piece}」")
    # 条数常量按顶格的赋值行查：t076、t079 的注释里也写着上一代的同名记号，整份文件查会误伤
    for statement in (T076_COUNT_NEW, T076_COUNT_OLD):
        if not _assigned(t076, statement):
            problems.append(f"t076 应有一行赋值 {statement}")
    for old in ("len(values) >= 5:", "三处改成 25 条") + T076_OLD:
        if old in t076:
            problems.append(f"t076 的「{old}」应按兼容性一节推一代")
    for statement in (T076_COUNT_NEW_OLD, T076_COUNT_OLD_OLD):
        if _assigned(t076, statement):
            problems.append(f"t076 的赋值行 {statement} 应按兼容性一节推一代")
    t076_flat = _flat(t076)
    for cond, label in T042_TAIL:
        if _flat(cond) not in t076_flat or label not in t076:
            problems.append(f"t076 的 T042_TAIL 应按合同钉死的七条改：{cond}，消息「{label}」")
    # t076 S10 的三组记号换一代：值从 t076 自己的元组字面里读出来比（不逐字钉整行）
    groups = {name: set(_literal_tuple(t076, name)) for name in ("marks_new", "marks_28_in", "marks_old")}
    if not set(MARKS_29) <= groups["marks_new"]:
        problems.append("t076 S10 的 marks_new 应换成 29 系五条，缺：" + "、".join(sorted(set(MARKS_29) - groups["marks_new"])))
    # 改名后的 marks_28_in 装的是「in」两条 toBe(28) / toHaveLength(28)（合同第 9 条），与 29 系七条里那两条是同一组（MARKS_29_IN）
    if not set(MARKS_29_IN) <= groups["marks_28_in"]:
        problems.append("t076 S10 的 marks_27_in 应改名 marks_28_in 并换成「in」两条（toBe(28) in routes_auth、toHaveLength(28) in argv）")
    if not set(MARKS_28 + MARKS_28_IN) <= groups["marks_old"]:
        problems.append("t076 S10 的 marks_old 应换成 28 系七条，缺：" + "、".join(sorted(set(MARKS_28 + MARKS_28_IN) - groups["marks_old"])))
    # 互钉链：t076 S10 拿 T073_COUNT_NEW / OLD 到 t073 S11 对 t042 的应含清单里查——NEW 至少一条在、OLD 一条也不在
    for name, wanted in (("T073_COUNT_NEW", True), ("T073_COUNT_OLD", False)):
        marks = _literal_tuple(t076, name)
        if not marks or any(mark in t042_marks for mark in marks) is not wanted:
            problems.append(f"t076 的 {name} 应换成 {'28' if wanted else '27'} 系，与 t073 S11 对 t042 的条数记号对得上")
    t079 = read_rel(T079_REL)
    if _literal_tuple(t079, "OLD_COUNT_NOTES") != list(T079_OLD_NOTES) or _literal_tuple(t079, "NEW_COUNT_NOTES") != list(T079_NEW_NOTES):
        problems.append("t079 的 OLD_COUNT_NOTES 应换成 27 系三条、NEW_COUNT_NOTES 应换成 28 系三条")
    # 只核对落点：marks_26_in 在 t079 的模块 docstring 与 :814 的提示语里还提到，不能整份文件禁
    t079_want = (T079_GROUPS_NEW, 'groups["marks_28_in"]', "三处「28 条」的旧说法不在了",
                 "len(values) >= 9:", "三处改成 29 条", "应改成 29 条", "应写「29 条」", RUNNER_TAIL_NEW, RUNNER_TAIL_OLD)
    t079_want += MARKS_29 + MARKS_29_IN + T073_COUNT_NEW + T079_S01_WANT + T079_S01_KEEP
    for piece in t079_want:
        if piece not in t079:
            problems.append(f"t079 应含「{piece}」")
    for statement in (T076_COUNT_NEW, T076_COUNT_OLD):
        if not _assigned(t079, statement):
            problems.append(f"t079 应有一行赋值 {statement}")
    if _assigned(t079, T076_COUNT_NEW_OLD):
        problems.append(f"t079 的赋值行 {T076_COUNT_NEW_OLD} 应按兼容性一节推一代")
    t079_old = (T079_GROUPS_OLD, 'groups["marks_26_in"]', "三处「26 条」的旧说法不在了",
                "最后一个值应是 30（hub metrics）", "len(values) >= 6:", "三处改成 25 条", "应改成 26 条", "应写「26 条」")
    t079_old += MARKS_25 + MARKS_25_IN + T073_COUNT_25 + T079_S01_GONE
    for old in t079_old:
        if old in t079:
            problems.append(f"t079 的「{old}」应按兼容性一节推一代")
    # 带双引号的 5 值尾串不能整份文件禁：t079 的 T073_DIRECT_WANT 里那一项（in runner，描述的是 t073 的直查）照站主裁定
    # 一字不动。只核对落点：RUNNER_TAIL_OLD 的赋值恰是 6 值尾串；T072_OLD 与 T076_MARKS_OLD 两组字面里不再有 5 值尾串。
    if _assigned_str(t079, "RUNNER_TAIL_OLD") != RUNNER_TAIL_OLD:
        problems.append(f"t079 的 RUNNER_TAIL_OLD 应推一代成 6 值尾串 {RUNNER_TAIL_OLD}")
    for name in ("T072_OLD", "T076_MARKS_OLD"):
        if RUNNER_TAIL_5 in _literal_tuple(t079, name):
            problems.append(f"t079 的 {name} 里不应再有 5 值尾串 {RUNNER_TAIL_5}（应按兼容性一节推一代）")
    direct = _literal_tuple(t079, "T073_DIRECT_WANT")
    if not direct or set(direct) != set(T079_DIRECT_WANT):
        problems.append("t079 的 T073_DIRECT_WANT 只应把「三处改成 26 条」推成「三处改成 28 条」，其余四项照 t073 的实际内容不动"
                        f"（应是 {T079_DIRECT_WANT}；实际 {direct}）")
    t076_want = _between(t079, "T076_WANT = (", "+ T072_WANT")
    if '"marks_28_in"' not in t076_want or '"marks_27_in"' in t076_want:
        problems.append("t079 的 T076_WANT 里的 marks_27_in 应改名 marks_28_in")
    t079_flat = _flat(t079)
    for cond, label in T042_TAIL:
        if _flat(cond) not in t079_flat or label not in t079:
            problems.append(f"t079 的 T042_TAIL 应按合同钉死的七条改：{cond}，消息「{label}」")
    fail_if(problems, "旧断言（S04）")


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
