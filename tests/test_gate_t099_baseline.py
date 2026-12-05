"""T099 战前门禁（服务片 A）：第 29 条只读路由 hub reports、白名单与投影、包内用例与 README 的条数、待接名单、前端数据层

（合同 t099-desktop-hub-materials.v6；这里钉的记号在合同的 Behavior contract、Steps 与「兼容性」一节里逐字找得到。先例是
tests/test_gate_t089_baseline.py；本片把 28 系推到 29 系，六份旧门禁由执行端照合同推一代，归 R01 与审核端管。）执行基线以
合同 Identity.base_sha 为准；本文件不读任何 tests/test_gate_*.py。

断言范围（DoD 对照）：

- D01 / S01（合同 Behavior contract「正常输入」「边界输入」与 Steps 2）：readroutes.ts 加 GET /api/v1/hub/reports——路由名、
  method、pattern、不标 public；三条 badParam 提示逐字、次序是「多余的键 → task → stage」且都排在起子进程之前；argv 模板两条
  与登记表条目逐字（空白不敏感），三处都排在 api.hub.turns.get 之后（不写「末条」）；import 里带 HUB_REPORTS_ALLOW；退出 2 用
  envelopeStatusResponse(…, 404)；三处条数注释只核下限（≥ 29，不钉「正好 29」），登记表说明里第 28 条那句原文保留、它之后补上
  第 29 条那句；export const READ_ROUTE_SPECS 声明的之前一行有逐字的指引注释。
- D04 / S01：PENDING_READ_COMMAND_PATHS 只剩 "integrate"，它上面那段注释里 config hub reports 那一项删掉、integrate 那一项留着；
  pending-reads.test.ts 的 EXAMPLES 同步只剩 integrate。
- D02 / S02（合同「白名单」一节）：HUB_REPORTS_ALLOW 恰 52 条叶子路径、次序与校验器逐字，容器键本身不登记，报告正文（text）不登记；
  十个校验器有声明、形状照合同；HUB_TURNS_ALLOW 的 32 条与 HUB_METRICS_ALLOW 的 25 条一字不动。
- D02 / S03（合同「投影」一段）：redaction.ts 里有一处投影（点到顶层 6 键、基准测试 5 键、阶段 9 键及其下各层的函数或箭头函数；
  键写成模块级常量表、投影函数引用这些表的写法同样合规；合同把写法钉死成「键是带引号的字符串字面量、不要用解构式」，解构式
  按合同判缺键），readroutes.ts 从 ./redaction.ts 引入它、第 29 条路由项里调用它，
  并以 synthetic 加 HUB_REPORTS_ALLOW 交给 completedResponse；退出 0 而 stdout 不是合法 JSON 回 500 的那句在路由项里。
- D05 / S04：routes-auth、kernel-runner、argv-templates 三份包内用例加 api.hub.reports.get 一行（排在 api.hub.turns.get 之后）；
  README 的结构表两行、路由表一行；两句历史叙述照旧。这几份是共享文件：条数说法只核下限（≥ 29）且「28 条」的旧说法不在，
  kernel-runner 的时限数组按 READ_ROUTE_SPECS 的登记次序配上路由名核（hub reports 是 30），不比尾串原文；确切的条数由三份用例
  自己在 vitest 下核（V01）。
- D01 / S05：替身用例 hub-reports-routes.test.ts 与真内核用例 hub-reports-real.test.ts 就位并带着合同点名的记号；逐字段相等由 V01 背书。
- D03 / S06、S07：desktop/web 的 api.ts 有合同「前端行为」一段列出的八个类型（可空项照白名单登记的形状写 `| null`，排在 HubTurns*
  那批类型之后）与 getHubReports(task, stage?)，live 分支打 /api/v1/hub/reports（查询带 task 与可选的 stage、时限 30），桩分支的
  命令数组与两份夹具接进来；src/mock/hub-reports.ts 三份夹具；tests/api-hub-reports.test.ts 覆盖五态。

D06（范围）、D07（不弱化既有测试）由调度器范围门禁与审核端管，本文件不重复。

基线上这些目标都还没做：失败落在「记号不在 / 形状不对」这类断言上，不是导入或收集错误。模块级只导入标准库，仓库文件的读取
都在用例函数里；本文件不用 ``pipeline`` 夹具、不起 node，全量 pytest 里照常跑。本文件里出现的「28 条」只用来断言旧说法不在
（S01、S04），不是 28 系的钉子。
"""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]

READROUTES_REL = "ts/packages/ui/src/readroutes.ts"
REDACTION_REL = "ts/packages/ui/src/redaction.ts"
ROUTES_TEST_REL = "ts/packages/ui/test/routes-auth.test.ts"
RUNNER_TEST_REL = "ts/packages/ui/test/kernel-runner.test.ts"
ARGV_TEST_REL = "ts/packages/ui/test/argv-templates.test.ts"
PENDING_TEST_REL = "ts/packages/ui/test/pending-reads.test.ts"
README_REL = "ts/packages/ui/README.md"
NEW_ROUTES_TEST_REL = "ts/packages/ui/test/hub-reports-routes.test.ts"
NEW_REAL_TEST_REL = "ts/packages/ui/test/hub-reports-real.test.ts"
API_REL = "desktop/web/src/api.ts"
MOCK_REL = "desktop/web/src/mock/hub-reports.ts"
API_TEST_REL = "desktop/web/tests/api-hub-reports.test.ts"

# S01：路由名、pattern、三条提示、两条 argv 模板与登记表条目（合同逐字；比对时去掉全部空白、单引号当双引号）
ROUTE = "api.hub.reports.get"
ROUTE_STAGE = "api.hub.reports.get.stage"
PREV_ROUTE = "api.hub.turns.get"
PATTERN_WANT = 'exact("/api/v1/hub/reports")'
#: 三条 400 提示，次序照合同「边界输入」：多余的键 → task → stage
BAD_OTHERS = 'badParam("参数不合格（只接受 task 与 stage）")'
BAD_TASK = 'badParam("任务号不合法")'
BAD_STAGE = 'badParam("阶段不合法")'
ARGV_WANT = (
    '"api.hub.reports.get": ["config", "hub", "reports", "--task=T072", "--json"]',
    '"api.hub.reports.get.stage": ["config", "hub", "reports", "--task=T072", "--stage=T072-6-gate-post", "--json"]',
)
PREV_ARGV = '"api.hub.turns.get.last":'
SPEC_WANT = '{ name: "api.hub.reports.get", path: "/api/v1/hub/reports?task=T072", timeoutSeconds: DEFAULT_TIMEOUT }'
PREV_SPEC = '{ name: "api.hub.turns.get"'
#: 第 29 条读路由落地之后各处条数的下限。条数一律只核「≥ MIN_ROUTES」、不钉「正好 29」：再加一条读路由时这份门禁不跟着红；
#: 逐字的「正好 29」由六份旧门禁推到 29 系去钉；确切的数由包内用例自己在 vitest 下核。
MIN_ROUTES = 29
#: readroutes.ts 的三处条数注释（文件头、readRoutes() 说明、登记表说明）：位置照这三个正则找，条数只核下限
COUNT_NOTE_PATTERNS = (r"//\s*(\d+)\s*条只读数据路由", r"建\s*(\d+)\s*条读路由", r"(\d+)\s*条读路由的登记表")
#: 登记表说明里第 28 条（hub turns）那一句：本片一字不动；第 29 条那句补在它之后，原文照合同 Steps 2 逐字（比对时空白不敏感）
TURNS_NOTE_KEEP = ("本片加的 hub turns 读路由（第 28 条）：GET /api/v1/hub/turns?task=<T>[&last=<N>] → config hub turns "
                   "--task=<T> [--last=<N>] --json，时限 30 秒（DEFAULT_TIMEOUT）。")
REPORTS_NOTE_KEEP = ("本片加的 hub reports 读路由（第 29 条）：GET /api/v1/hub/reports?task=<T>[&stage=<S>] → config hub reports "
                     "--task=<T> [--stage=<S>] --json，时限 30 秒（DEFAULT_TIMEOUT）。")
INVALID_JSON_500 = 'errorResponse(500, "内核输出不是合法的 JSON")'
#: export const READ_ROUTE_SPECS 声明之前一行的指引注释（合同 Steps 2：位置与逐字都不动）
QUIZS_GUIDE_NOTE = "// Quizs 两条读路由的 argv 与时限见上。"
#: 待接名单（合同 Steps 2 与 D04）：只剩 integrate；它上面那段注释里 config hub reports 那一项（原文含 hub-reports.v1）删掉
PENDING_WANT_RE = r"PENDING_READ_COMMAND_PATHS:readonlystring\[\]=\[\]"
PENDING_DOC_RE = r"/\*\*.*?\*/\s*export const PENDING_READ_COMMAND_PATHS"
PENDING_ITEM_GONE = "config hub reports（hub-reports.v1"
PENDING_ITEM_ROUTED = "integrate"
EXAMPLES_BLOCK_HEAD = "EXAMPLES: Readonly<Record<string, readonly string[]>> = {"
#: 退出 2 的 404：envelopeStatusResponse(…, 404)，括号里可以嵌一层调用
EXIT2_404_RE = r"envelopeStatusResponse\((?:[^()]|\([^()]*\))*?,404\)"

# S02：HUB_REPORTS_ALLOW 的 52 条叶子路径（合同逐条写死的次序：顶层 3 + oracles 5 + coordinator 22 + stages 22）
INT, UTC, AGENT, TASK, SLUG = ("allowNonNegativeInt", "allowIsoSecondUtc", "allowHubMetricsAgent", "allowHubTaskId", "allowHubSlug")
BOOL, COUNT, LABEL = "allowHubReportsBool", "allowNullableCount", "allowNullableLabel"
REF, COMMIT, REPO_PATH, STAGE_NAME, FILE_NAME, EVIDENCE_PATH, RECORD = (
    "allowHubOracleRef", "allowHubCommit", "allowHubRepoPath", "allowHubStageName",
    "allowHubFileName", "allowHubEvidencePath", "allowHubMutationRecord")
ORACLE_KEYS = ((("ref",), REF), (("version",), INT), (("commit",), COMMIT), (("committed_at",), UTC), (("gate_file",), REPO_PATH))
STAGE_KEYS = (
    (("stage",), STAGE_NAME), (("worker",), AGENT), (("exists",), BOOL),
    (("report", "bytes"), INT), (("report", "truncated"), BOOL), (("report_history",), INT),
    (("state", "bytes"), INT), (("state", "truncated"), BOOL),
    (("files", "*", "name"), FILE_NAME), (("files", "*", "bytes"), INT), (("files", "*", "modified_at"), UTC),
    (("evidence", "*", "path"), EVIDENCE_PATH), (("evidence", "*", "bytes"), INT), (("evidence", "*", "modified_at"), UTC),
    (("mutation", "record"), RECORD), (("mutation", "caught"), COUNT), (("mutation", "missed"), COUNT),
    (("mutation", "skipped"), COUNT), (("mutation", "error"), COUNT),
    (("mutation", "results", "*", "id"), LABEL), (("mutation", "results", "*", "name"), LABEL),
    (("mutation", "results", "*", "status"), LABEL),
)
REPORTS_ALLOW = [(["schema_version"], 'allowEnum("hub-reports.v1")'), (["task"], TASK), (["slug"], SLUG)]
REPORTS_ALLOW += [(["oracles", "*"] + list(tail), validator) for tail, validator in ORACLE_KEYS]
#: coordinator 是单个对象；stages 是数组，叶子路径多一段 "*"。第 9 条 coordinator.stage 是主任务号、走 allowHubTaskId（既有校验器
#: ^T[0-9]{3,6}$）；stages[] 的 stage 仍是阶段全名、走 allowHubStageName（合同白名单第 9、31 条）
COORDINATOR_KEYS = ((("stage",), TASK),) + STAGE_KEYS[1:]
REPORTS_ALLOW += [(["coordinator"] + list(tail), validator) for tail, validator in COORDINATOR_KEYS]
REPORTS_ALLOW += [(["stages", "*"] + list(tail), validator) for tail, validator in STAGE_KEYS]
assert len(REPORTS_ALLOW) == 52 and len(ORACLE_KEYS) == 5 and len(STAGE_KEYS) == 22
#: 容器键本身不登记（登记了白名单就不再往里走到叶子；多出的键由投影拦下）
CONTAINERS = ("oracles", "coordinator", "stages", "files", "evidence", "results", "report", "state", "mutation")
VALIDATORS = (REF, COMMIT, REPO_PATH, STAGE_NAME, BOOL, COUNT, LABEL, FILE_NAME, EVIDENCE_PATH, RECORD)
#: 九个阶段的后缀（合同 Behavior contract「边界输入」与 allowHubStageName）
STAGE_SUFFIXES = ("1-plan", "2-contract", "3-gate-pre", "3j-jev", "4-audit-pre", "5-exec", "6-gate-post", "6j-jev", "7-audit-post")
#: HUB_TURNS_ALLOW 的 32 条（T089 的门禁钉过的；本片一字不动）
TURNS_ID, TURNS_KEY, TURNS_EXIT, NULL_BOOL, TURNS_BOOL, TURNS_ADAPTER = (
    "allowHubTurnsId", "allowHubTurnsSessionKey", "allowHubTurnsExitCode", "allowNullableBool", "allowHubTurnsBool", "HUB_TURNS_ADAPTER_ENUM")
TURNS_COUNT, SECONDS, COST = "allowHubMetricsCount", "allowHubMetricsSeconds", "allowHubMetricsCost"
TURNS_ROW_KEYS = (
    ("turn_id", TURNS_ID), ("session_key", TURNS_KEY), ("agent", AGENT), ("started_at", UTC), ("finished_at", UTC), ("seconds", SECONDS),
    ("exit_code", TURNS_EXIT), ("output_ok", NULL_BOOL), ("timed_out", NULL_BOOL), ("violations", INT), ("deliver_refusals", INT),
    ("cost_usd", COST), ("prompt_tokens", INT), ("cache_read_tokens", INT), ("output_tokens", INT), ("adapter", TURNS_ADAPTER),
    ("model_requested", "allowBindingName"), ("models", "allowBindingName"), ("binding_profile", "allowNullableId"),
    ("effort_requested", "allowEffortLevels"),
    ("effort_mapped", "allowEffortLevels"), ("effort_effective", "allowEffortLevels"), ("quizs_fallback", "allowNullablePreviewText"),
)
#: HUB_TURNS_ALLOW 的 32 条（T089 的门禁钉过的；本片一字不动）；models 的叶子路径是四段（逐元素挂校验器），其余 22 个行键是三段
TURNS_ALLOW = [(["schema_version"], 'allowEnum("hub-turns.v1")'), (["task"], TASK), (["truncated"], TURNS_BOOL)]
TURNS_ALLOW += [(["turns", "*", key] + (["*"] if key == "models" else []), validator) for key, validator in TURNS_ROW_KEYS]
TURNS_ALLOW += [(["totals", key], validator) for key, validator in (
    ("turns", TURNS_COUNT), ("seconds", SECONDS), ("cost_usd", COST), ("cost_turns", TURNS_COUNT),
    ("exec_attempts", TURNS_COUNT), ("exec_seconds", SECONDS))]
#: HUB_METRICS_ALLOW 的 25 条（T080 的门禁钉过的；本片一字不动）
METRICS_SHARED = (("turns", TURNS_COUNT), ("seconds", SECONDS), ("cost_usd", COST), ("cost_turns", TURNS_COUNT))
METRICS_EXEC = (("exec_attempts", TURNS_COUNT), ("exec_seconds", SECONDS))
METRICS_ALLOW = [(["schema_version"], 'allowEnum("hub-metrics.v1")')]
METRICS_ALLOW += [(["agents", "*", key], validator) for key, validator in (("agent", AGENT),) + METRICS_SHARED]
METRICS_ALLOW += [(["agents", "*", key], INT) for key in ("deliver_refusals", "prompt_tokens", "cache_read_tokens", "output_tokens")]
METRICS_ALLOW += [(["tasks", "*", key], validator) for key, validator in (("task", "allowHubLetterTaskId"),) + METRICS_SHARED + METRICS_EXEC]
METRICS_ALLOW += [(["totals", key], validator) for key, validator in METRICS_SHARED]
METRICS_ALLOW += [(["totals", key], INT) for key in ("prompt_tokens", "output_tokens")]
METRICS_ALLOW += [(["totals", key], validator) for key, validator in METRICS_EXEC]
assert len(TURNS_ALLOW) == 32 and len(METRICS_ALLOW) == 25
#: 十个校验器的形状（合同「新写的校验器」一节）：在「这条声明 + 它按名字引用的顶格常量」里找，正则只把一段拆进字符串常量时另按
#: 内联后的比对形核（_shapes）。合同写的是模式本身：正则字面量里的 \/ 与字符串写法里的 / 是同一个模式，比对前把 \/ 抹成 /（_unescaped）
ORACLE_REF_SHAPE = "^refs/themis/oracle/[^/]+/v[0-9]+$"
COMMIT_SHAPES = ("^[0-9a-f]{40}$", "^[0-9a-f]{64}$")
#: 两个提交号模式合成一条正则（^(?:[0-9a-f]{40}|[0-9a-f]{64})$，分组带不带 ?: 都认）与分开写两条等价
COMMIT_COMBINED_RE = r"\^\(\?:\[0-9a-f\]\{40\}\|\[0-9a-f\]\{64\}\)\$|\^\(\[0-9a-f\]\{40\}\|\[0-9a-f\]\{64\}\)\$"
#: 阶段全名的整条模式（分组写成 ( 或 (?: 都认；后缀表内联之后按它核：多一个后缀、少一个后缀、少结尾的 $ 都不认）
STAGE_FULL_RE = re.compile(r"\^T\[0-9\]\{3,6\}-\((?:\?:)?" + r"\|".join(re.escape(suffix) for suffix in STAGE_SUFFIXES) + r"\)\$")

# S03：投影要点到的键（顶层 6 + 基准测试 5 + 阶段 9 + 报告/断点 3 + 文件 3 + 证据 3 + 变异 6 + 变异结果 3）
TOP_KEYS = ("schema_version", "task", "slug", "oracles", "coordinator", "stages")
TEXT_KEYS = ("text", "bytes", "truncated")
MUTATION_KEYS = ("record", "caught", "missed", "skipped", "error", "results")
RESULT_KEYS = ("id", "name", "status")
PROJECTION_KEYS = TOP_KEYS + tuple(tail[0] for tail, _ in ORACLE_KEYS) + tuple(tail[0] for tail, _ in STAGE_KEYS[:3]) \
    + ("report_history",) + TEXT_KEYS + ("name", "bytes", "modified_at", "path") + MUTATION_KEYS + RESULT_KEYS

# S04：三份包内用例与 README。这几份是共享文件：条数只核下限（≥ MIN_ROUTES）、「28 条」的旧说法不在，不钉「正好
# 29」；时限数组不比尾串原文，按 READ_ROUTE_SPECS 的登记次序配上路由名再按名字核（追加一条读路由时次序仍对得上）。
ROUTES_AUTH_ROW_WANT = '"api.hub.reports.get": "/api/v1/hub/reports?task=T072"'
ROUTES_AUTH_PREV_ROW = '"api.hub.turns.get": "/api/v1/hub/turns?task=T072"'
ROUTES_AUTH_TOBE = r"listed\.length\)\.toBe\((\d+)\)"
RUNNER_ROW_WANT = 'name: "api.hub.reports.get", path: "/api/v1/hub/reports?task=T072"'
RUNNER_PREV_ROW = 'name: "api.hub.turns.get", path: "/api/v1/hub/turns?task=T072"'
#: kernel-runner.test.ts 里 expect(READ_ROUTE_SPECS.map((spec) => spec.timeoutSeconds)).toEqual([ … ]) 的那一串值
RUNNER_TIMEOUT_ARRAY = r"spec\.timeoutSeconds\)\)\s*\.toEqual\(\s*\[([^\]]*)\]"
#: 时限数组按名字配对之后的期望值（最后一个是本片加的那条）
RUNNER_TIMEOUTS = (
    ("api.quizs.providers.get", "60"), ("api.quizs.live.get", "150"), ("api.hub.status.get", "30"),
    ("api.hub.letters.get", "30"), ("api.plugins.verify", "30"), ("api.hub.inbox.get", "30"),
    ("api.hub.metrics.get", "30"), (PREV_ROUTE, "30"), (ROUTE, "30"),
)
#: 时限数组旁的注释续写「、hub reports」（合同 Steps 4；结尾不带右括号——以后注释在 hub reports 后面续写别的路由名时照样成立）
RUNNER_NOTE_WANT = "hub turns、hub reports"
ARGV_LENGTH = r"READ_ROUTE_SPECS\)\.toHaveLength\((\d+)\)"
VALUELESS_FLAGS_WANT = 'VALUELESS_FLAGS = new Set(["--version", "--json"])'
README_ROUTE_ROW_WANT = ("GET /api/v1/hub/reports?task=<T>", "config hub reports --task=<T>", "[--stage=<S>] --json", "30 秒")
README_ROW_COUNT = r"(\d+)\s*条读路由的表"
README_KEEP = ("本片加的 23 条只读数据路由", "23 条读路由、预览、14 条写路由")

# S05：两份新用例文件里合同点名的记号（内容与真内核一致性由 V01 背书）
NEW_ROUTES_MARKS = ('"/api/v1/hub/reports?"', "ERROR: 任务号不合法", "ERROR: 阶段不合法", "ERROR: 参数不合格（只接受 task 与 stage）",
                    "argvsOf(", "FAKE_KERNEL_JSON", "FAKE_KERNEL_EXIT", "getAnon(", "404", "--stage=", "内核输出不是合法的 JSON")
NEW_REAL_MARKS = ("refs/themis/oracle", '"--json"', "--stage=", "coordinator", "404")

# S06、S07：前端数据层（合同「前端行为」一段与 Steps 6、7、8）
#: getHubReports 的声明：export function 与 export async function 两种写法都合法，签名逐字
GET_HEADS = ("export function getHubReports", "export async function getHubReports")
GET_SIG_WANT = "(task: string, stage?: string): Promise<Envelope<HubReportsData>>"
LIVE_MARKS = ("'/api/v1/hub/reports'", ",30)")
LIVE_QUERY_SHAPES = ("{task,stage}", "stage:String(stage)", "stage:stage===undefined?undefined:String(stage)")
STUB_MARKS = ("['config','hub','reports',`--task=${task}`", "`--stage=${stage}`", "'--json']", "okEnvelope(", "read(")
MOCK_NAMES = ("EMPTY_HUB_REPORTS", "HUB_REPORTS_DATA")
STAGE_MOCK_NAME = "HUB_REPORTS_STAGE"
API_TEST_MARKS = ("getHubReports", "/api/v1/hub/reports", "setLiveClientForTests(", "HUB_REPORTS_DATA", "EMPTY_HUB_REPORTS",
                  "'empty'", "'error'", "'loading'", "6-gate-post", "30")
#: 可空性照合同「前端行为」一段（与白名单放行 null 的项一致）
TEXT_FIELDS = (("text", "string"), ("bytes", "number"), ("truncated", "boolean"))
ORACLE_FIELDS = (("ref", "string"), ("version", "number"), ("commit", "string"), ("committed_at", "string | null"), ("gate_file", "string"))
FILE_FIELDS = (("name", "string"), ("bytes", "number"), ("modified_at", "string"))
EVIDENCE_FIELDS = (("path", "string"), ("bytes", "number"), ("modified_at", "string"))
RESULT_FIELDS = (("id", "string | null"), ("name", "string | null"), ("status", "string | null"))
MUTATION_FIELDS = (("record", "string"), ("caught", "number | null"), ("missed", "number | null"), ("skipped", "number | null"),
                   ("error", "number | null"), ("results", "HubReportsMutationResult[]"))
STAGE_FIELDS = (("stage", "string"), ("worker", "string"), ("exists", "boolean"), ("report", "HubReportsText"), ("state", "HubReportsText"),
                ("report_history", "number"), ("files", "HubReportsFile[]"), ("evidence", "HubReportsEvidence[]"),
                ("mutation", "HubReportsMutation | null"))
DATA_FIELDS = (("schema_version", "string"), ("task", "string"), ("slug", "string | null"), ("oracles", "HubReportsOracle[]"),
               ("coordinator", "HubReportsStage | null"), ("stages", "HubReportsStage[]"))
TYPE_FIELDS = (("HubReportsText", TEXT_FIELDS), ("HubReportsOracle", ORACLE_FIELDS), ("HubReportsFile", FILE_FIELDS),
               ("HubReportsEvidence", EVIDENCE_FIELDS), ("HubReportsMutationResult", RESULT_FIELDS), ("HubReportsMutation", MUTATION_FIELDS),
               ("HubReportsStage", STAGE_FIELDS), ("HubReportsData", DATA_FIELDS))

# ---------------------------------------------------------------------------
# 通用小工具（只读仓库文件；模块级不做任何仓库 IO）
# ---------------------------------------------------------------------------

def _norm(text):
    return text.replace("\r\n", "\n")


def read_rel(rel):
    return _norm((REPO_ROOT / rel).read_text(encoding="utf-8"))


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
    if re.search(r'typeof[\w$]+==="boolean"', shape):
        return True
    enum = re.search(r"allowEnum\(([^()]*)\)", shape)
    if enum:
        return bool(re.search(r"\btrue\b", enum.group(1)) and re.search(r"\bfalse\b", enum.group(1)))
    return bool(re.search(r"[\w$]+===true", shape) and re.search(r"[\w$]+===false", shape))


def _accepts_null(shape):
    """语句里有「x === null / x == null」或 allowEnum(…, null, …) 之一。"""
    return bool(re.search(r"[\w$]+={2,3}null|allowEnum\([^()]*\bnull\b[^()]*\)", shape))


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


def _statement_with_constants(decls, name):
    """name 那条声明加上它按名字引用的顶格常量的语句：正则可以内联在函数里，也可以写成模块级常量、函数里引用（两种都合规）。"""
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
    """类型字面量里有一行 field: kind;（可带 ?；单引号当双引号、空白不敏感；A | null 与 null | A 两种先后都认；
    末项不带分号、直接接右花括号的写法也认）。"""
    closed = body_flat + "}"
    return any(_flat(f"{field}{opt}{written}{end}") in closed
               for written in (kind, _swap_null(kind)) for opt in (": ", "?: ") for end in (";", "}"))


def _const_block(text, name):
    """``export const NAME`` 起到下一个 export const 之前的一段（文件的最后一份到文件末尾）。"""
    start = text.find(f"export const {name}")
    if start < 0:
        return ""
    end = text.find("export const ", start + 1)
    return text[start:end if end >= 0 else len(text)]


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
    """投影函数：(名字, 语句)。在全部顶格声明 decls 里找，不限于点到登记键的那几条。

    合同的两种写法都合规：键写在投影函数体里，或键写成模块级常量表、投影函数引用这些表（那时函数体里没有带引号
    的键名）。所以投影函数 = 函数声明或箭头函数，且它本身点到登记键（名字在 key_names 里），或按名字引用了点到登记键的
    声明；引用可以隔一层助手函数，所以一轮轮扩到不再有新名字为止。只有键表、没有函数时是空集。
    """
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


def _pinned_number(text, pattern):
    """text 里照 pattern（一个捕获组：数字）的第一处写法；没有给 None。"""
    found = re.search(pattern, text)
    return int(found.group(1)) if found else None


def _count_problems(text, label, floor):
    """共享文件里的条数说法：至少 floor 处「N 条」的 N ≥ MIN_ROUTES，且「28 条」的旧说法不在（不钉「正好 29」）。"""
    numbers = [int(n) for n in re.findall(r"(\d+)\s*条", text)]
    problems = []
    if "28 条" in text:
        problems.append(f"{label} 里「28 条」的旧说法应全部改掉（第 29 条读路由落地后条数至少 {MIN_ROUTES}）")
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


def _quizs_guide_problem(text):
    """READ_ROUTE_SPECS 声明之前一行（空行不计）是不是逐字的指引注释；合格给 None，否则给一条问题描述。"""
    decl = re.search(r"^export const READ_ROUTE_SPECS\b", text, re.M)
    if not decl:
        return "readroutes.ts 应有顶格的 export const READ_ROUTE_SPECS 声明"
    before = [line for line in text[:decl.start()].splitlines() if line.strip()]
    actual = before[-1].strip() if before else ""
    if actual != QUIZS_GUIDE_NOTE:
        return (f"export const READ_ROUTE_SPECS 声明的之前一行应是逐字的注释「{QUIZS_GUIDE_NOTE}」（合同 Steps 2：位置与逐字都不动），"
                f"实际是「{actual}」")
    return None


def _strings_only(shape):
    """语句里按 typeof 判了是不是字符串（参数名不限；=== "string" 与 !== "string" 两种写法都认）。"""
    return bool(re.search(r'typeof[\w$]+===?"string"|typeof[\w$]+!=="string"', shape))


def _unescaped(flat_statement):
    """正则字面量里转义的斜杠与字符串写法里的斜杠是同一个模式：比对前抹平。"""
    return flat_statement.replace("\\/", "/")


def _shape(decls, name):
    """name 那条校验器声明（连同它按名字引用的顶格常量）的去注释、去空白比对形。"""
    return _unescaped(_flat(strip_ts_comments(_statement_with_constants(decls, name))))


def _literal_of(decls, name):
    """顶格常量 NAME 的字面内容（去空白、单引号当双引号）：字符串字面量给引号里的内容，字符串数组给各项按 | 接起来的串；别的形状给 None。"""
    for decl_name, statement, _ in decls:
        if decl_name != name:
            continue
        flat = _flat(statement).rstrip(";")
        found = re.fullmatch(r"(?:export)?const" + re.escape(name) + r"(?::[^=]*)?=(.*)", flat)
        value = re.sub(r"asconst$", "", found.group(1)) if found else ""
        quoted = re.fullmatch(r'"([^"]*)"', value)
        if quoted:
            return quoted.group(1)
        items = re.findall(r'"([^"]*)"', value) if value.startswith("[") else []
        return "|".join(items) if items else None
    return None


def _inlined_shape(decls, name):
    """name 那条声明自己的比对形（去注释、去空白），其中按名字引用到的字符串常量与字符串数组常量换成字面内容（${NAME}、NAME、
    ${NAME.join("|")} 三种引用都认）：正则只把一段（例如九个阶段后缀）拆进常量时，内联之后才核得到整条模式。字符串拼接的接缝抹平。"""
    own = [statement for decl_name, statement, _ in decls if decl_name == name]
    if not own:
        return ""
    flat = _flat(strip_ts_comments(own[0]))
    for decl_name, _, _ in decls:
        literal = _literal_of(decls, decl_name)
        if literal is None:
            continue
        reference = re.compile(r"\$\{" + re.escape(decl_name) + r'(?:\.join\("[|]"\))?\}|(?<![\w$.])'
                               + re.escape(decl_name) + r"(?![\w$])")
        flat = reference.sub(lambda _match: literal, flat)
    return _unescaped(flat.replace('+"', "").replace('"+', ""))


def _shapes(decls, name):
    """name 那条校验器的两种比对形：（连同它按名字引用的顶格常量，引用到的字符串常量内联之后）。任一种合格即合格。"""
    return _shape(decls, name), _inlined_shape(decls, name)


def test_s01_service_route_and_pending_list():
    """S01 / D01、D04（合同 Behavior contract「正常输入」「边界输入」与 Steps 2）：readroutes.ts 加 GET /api/v1/hub/reports——
    路由名、method、pattern、不标 public；三条 badParam 提示逐字、次序是「多余的键 → task → stage」且都排在起子进程之前；
    时限 at("api.hub.reports.get", DEFAULT_TIMEOUT)、以 HUB_REPORTS_ALLOW 交出；退出 2 用 envelopeStatusResponse(…, 404)；argv
    模板两条与登记表条目逐字（空白不敏感），三处都排在 api.hub.turns.get 之后；import 里带 HUB_REPORTS_ALLOW；三处条数注释只核
    下限（≥ 29）；第 28 条那句说明原文保留、它之后补上第 29 条那句；READ_ROUTE_SPECS 声明的之前一行是逐字的指引注释。
    PENDING_READ_COMMAND_PATHS 只剩 integrate（它上面的注释删掉 config hub reports 那一项），pending-reads 的 EXAMPLES 同步。
    400 且不起子进程、401、超时 504 的行为面由 V01 的替身用例背书。"""
    text = read_rel(READROUTES_REL)
    code = strip_ts_comments(text)
    flat_code = _flat(code)
    flat_all = _flat(text)
    problems = []
    for label, piece in (("无 stage 的 argv 模板", ARGV_WANT[0]), ("带 stage 的 argv 模板", ARGV_WANT[1]), ("登记表条目", SPEC_WANT)):
        if _flat(piece) not in flat_code:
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
        for piece in (BAD_OTHERS, BAD_TASK, BAD_STAGE):
            if _flat(piece) not in route_flat:
                problems.append(f"路由项的 handle 里应含 {piece}（提示逐字照合同）")
        if not _ordered(route_flat, [_flat(piece) for piece in (BAD_OTHERS, BAD_TASK, BAD_STAGE)]):
            problems.append("三条 badParam 的次序应是「多余的键 → task → stage」（合同「边界输入」）")
        run_at = route_flat.find("runner.run(")
        first_bad = min(route_flat.find(_flat(piece)) for piece in (BAD_OTHERS, BAD_TASK, BAD_STAGE))
        if run_at < 0:
            problems.append("路由项应以 state.runner.run( 起内核子进程")
        elif not 0 <= first_bad < run_at:
            problems.append("三条 badParam 都应排在 runner.run( 之前（参数不合格不起子进程）")
        for piece in ("--task=", "--stage=", 'at("api.hub.reports.get",DEFAULT_TIMEOUT)', "HUB_REPORTS_ALLOW", "synthetic", "===2"):
            if _flat(piece) not in route_flat:
                problems.append(f"路由项里应有 {piece}")
        if not re.search(EXIT2_404_RE, route_flat):
            problems.append("内核退出 2 应回 404 且正文是信封原样：路由项里应有 envelopeStatusResponse(…, 404)")
        if _flat(INVALID_JSON_500) not in route_flat:
            problems.append("路由项里应有退出 0 而 stdout 不是合法 JSON 时的 500：errorResponse(500, \"内核输出不是合法的 JSON\")")
    routes = _between(text, "export function readRoutes", "export const READ_ROUTE_SPECS")
    names = re.findall(r'name:\s*"([^"]+)"', _one_quote(strip_ts_comments(routes)))
    if names.count(ROUTE) != 1 or PREV_ROUTE not in names or ROUTE not in names or names.index(ROUTE) < names.index(PREV_ROUTE):
        problems.append(f"readRoutes() 里 {ROUTE} 应只有一条并排在 {PREV_ROUTE} 之后")
    argv_block = _block(text, "export const READ_ROUTE_ARGV", "\n}")
    for want in ARGV_WANT:
        key = want.split(":", 1)[0]
        if argv_block.count(key) != 1 or _flat(want) not in _flat(argv_block) or not _after(argv_block, key, PREV_ARGV):
            problems.append(f"READ_ROUTE_ARGV 里应只有一条逐字模板 {want} 并排在 {PREV_ARGV[:-1]} 的模板之后")
    specs = _block(text, "export const READ_ROUTE_SPECS", "\n];")
    if specs.count(ROUTE) != 1 or ROUTE_STAGE in specs or _flat(SPEC_WANT) not in _flat(specs) or not _after(specs, ROUTE, PREV_SPEC):
        problems.append(f"READ_ROUTE_SPECS 里应只有一条 {ROUTE} 的登记项（逐字 {SPEC_WANT}）并排在 {PREV_ROUTE} 之后；"
                        f"{ROUTE_STAGE} 不并进登记表")
    if not re.search(r"import\s*\{[^}]*\bHUB_REPORTS_ALLOW\b[^}]*\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        problems.append('readroutes.ts 应从 "./redaction.ts" 引入 HUB_REPORTS_ALLOW')
    for pattern in COUNT_NOTE_PATTERNS:
        numbers = [int(n) for n in re.findall(pattern, text)]
        if not numbers:
            problems.append(f"readroutes.ts 的三处条数注释应都还在（照 {pattern} 找不到）")
        elif min(numbers) < MIN_ROUTES:
            problems.append(f"readroutes.ts 的条数注释（照 {pattern}）应至少是 {MIN_ROUTES} 条，实际 {numbers}")
    turns_at = flat_all.find(_flat(TURNS_NOTE_KEEP))
    specs_at = flat_all.find("exportconstREAD_ROUTE_SPECS", max(turns_at, 0))
    if turns_at < 0:
        problems.append("登记表说明里第 28 条（hub turns）那一句原文应一字不动：" + TURNS_NOTE_KEEP)
    elif specs_at < 0:
        problems.append("readroutes.ts 应有顶格的 export const READ_ROUTE_SPECS 声明")
    else:
        tail = flat_all[turns_at + len(_flat(TURNS_NOTE_KEEP)):specs_at]
        if _flat(REPORTS_NOTE_KEEP) not in tail:
            problems.append("登记表说明里应补上第 29 条那句（逐字照合同 Steps 2），排在 hub turns 那句之后、"
                            "READ_ROUTE_SPECS 声明之前")
    guide = _quizs_guide_problem(text)
    if guide:
        problems.append(guide)
    if not re.search(PENDING_WANT_RE, flat_code):
        problems.append('PENDING_READ_COMMAND_PATHS 应只剩 ["integrate"]（config hub reports 接了路由要挪走，合同 D04）')
    doc = re.search(PENDING_DOC_RE, text, re.S)
    if not doc:
        problems.append("PENDING_READ_COMMAND_PATHS 上面应有它的说明注释（/** … */）")
    else:
        block_flat = _flat(doc.group(0))
        if PENDING_ITEM_ROUTED in block_flat:
            problems.append("PENDING_READ_COMMAND_PATHS 上面那段注释里 integrate 那一项应删掉（已接成集成预演作业）")
        if _flat(PENDING_ITEM_GONE) in block_flat:
            problems.append("PENDING_READ_COMMAND_PATHS 上面那段注释里 config hub reports 那一项应删掉（已接路由）")
    fail_if(problems, "服务路由与待接名单（S01）")


def test_s01b_pending_reads_examples():
    """D04（合同 Steps 4 的 pending-reads）：待接名单挪走 config hub reports 之后，pending-reads.test.ts 的 EXAMPLES 里
    那一项同步删掉、integrate 那一项留着（它的第一条用例核 EXAMPLES 的键与名单相等）。"""
    examples = _braced_body(read_rel(PENDING_TEST_REL), EXAMPLES_BLOCK_HEAD)
    assert EXAMPLES_BLOCK_HEAD in read_rel(PENDING_TEST_REL), "pending-reads.test.ts 应有 EXAMPLES 表（const EXAMPLES: Readonly<Record<string, readonly string[]>> = { … }）"
    problems = []
    ex_flat = _flat(examples)
    if '"confighubreports"' in ex_flat:
        problems.append('pending-reads.test.ts 的 EXAMPLES 应删掉 "config hub reports" 那一项（它已经接了路由）')
    if "integrate:" in ex_flat:
        problems.append('pending-reads.test.ts 的 EXAMPLES 里 integrate 那一项应删掉（已接成集成预演作业）')
    fail_if(problems, "待接名单的包内用例（D04）")


def test_s02_whitelist_and_validators():
    """S02 / D02（合同「白名单」与「新写的校验器」两节）：redaction.ts 导出 HUB_REPORTS_ALLOW，逐条写的恰好 52 条叶子路径、
    次序与校验器逐字（不用展开），容器键本身不登记、报告正文（text）不登记；十个校验器有声明，形状照合同（只放行字符串的写
    typeof、两个正则、九个阶段后缀、布尔不接 null、可空计数接 bigint 与整数、长度上限）；HUB_TURNS_ALLOW 的 32 条与
    HUB_METRICS_ALLOW 的 25 条一字不动。合格值放行、越界被遮的行为面由 V01 与战后白盒测试背书。"""
    text = read_rel(REDACTION_REL)
    block = _block(text, "export const HUB_REPORTS_ALLOW", "\n];")
    assert block, "redaction.ts 应导出 export const HUB_REPORTS_ALLOW: AllowList = [ … ]（基线上还没有）"
    got = [(path, _enum_shape(validator)) for path, validator in zip(_allow_paths(block), _allow_validators(block))]
    want = [(path, _flat(validator)) for path, validator in REPORTS_ALLOW]
    assert got == want, ("HUB_REPORTS_ALLOW 逐条写的 52 条叶子路径与校验器应逐字是（次序照合同）：\n"
                         f"{want}\n实际：\n{got}")
    problems = []
    if "..." in strip_ts_comments(block):
        problems.append("HUB_REPORTS_ALLOW 应逐条写满 52 条路径，不用展开（...）")
    paths = _allow_paths(block)
    for container in CONTAINERS:
        if [container] in paths:
            problems.append(f"容器键 {container} 本身不登记（登记了白名单就不再往里走到叶子；多出的键由投影拦下）")
    if any(path[-1] == "text" for path in paths):
        problems.append("报告正文（report.text、state.text）不登记白名单：登记成 allowPreviewText 会把整份报告遮掉")
    for name, start, expected in (("HUB_TURNS_ALLOW", "export const HUB_TURNS_ALLOW", TURNS_ALLOW),
                                  ("HUB_METRICS_ALLOW", "export const HUB_METRICS_ALLOW", METRICS_ALLOW)):
        old_block = _block(text, start, "\n];")
        kept = [(path, _enum_shape(validator)) for path, validator in zip(_allow_paths(old_block), _allow_validators(old_block))]
        if kept != [(path, _flat(validator)) for path, validator in expected]:
            problems.append(f"{name} 逐条写的路径与校验器应一字不动（合同 Non-goals），实际 {kept}")
    # 声明按「顶格的 function NAME / const NAME」找，不按名字在文件里的第一次出现；语句的起止按括号深度算
    masked, _ = _mask_ts(text)
    decls = _non_allow_decls(text, masked)
    spans = {}
    for name in VALIDATORS:
        decl = _decl_re(name).search(masked)
        if not decl:
            problems.append(f"redaction.ts 应声明 {name}（顶格的 function 或 const 声明；导出与否不限，合同写死名字）")
        else:
            spans[name] = _decl_span(text, masked, decl.start())
    # 正则在「这条声明 + 它按名字引用的顶格常量」里找：内联与模块级常量（ISO_MS_UTC_RE 的写法）都认；正则只把一段拆进字符串常量时
    # （例如九个阶段后缀单独成表）另按内联后的比对形核。两种比对形任一合格即合格。
    if REF in spans:
        if not any(ORACLE_REF_SHAPE in shape and _strings_only(shape) for shape in _shapes(decls, REF)):
            problems.append(f"allowHubOracleRef 应只放行字符串并逐字匹配 {ORACLE_REF_SHAPE}（正则字面量或字符串写法都行）")
    if COMMIT in spans:
        if not any(_strings_only(shape) and (all(piece in shape for piece in COMMIT_SHAPES) or re.search(COMMIT_COMBINED_RE, shape))
                   for shape in _shapes(decls, COMMIT)):
            problems.append(f"allowHubCommit 应只放行字符串并匹配 {' 与 '.join(COMMIT_SHAPES)}（分开写两条、合成一条 (?:…|…) 都行）")
    if REPO_PATH in spans:
        shape = _shape(decls, REPO_PATH)
        if not _strings_only(shape) or "1024" not in shape or '".."' not in shape:
            problems.append('allowHubRepoPath 应只放行字符串、不含 .. 段、长度 1 到 1024')
    if STAGE_NAME in spans:
        if not any(STAGE_FULL_RE.search(shape) and _strings_only(shape) for shape in _shapes(decls, STAGE_NAME)):
            problems.append("allowHubStageName 应只放行字符串并逐字匹配 ^T[0-9]{3,6}-(九个阶段后缀)$"
                            "（整条内联、整条写在常量里、后缀拆进字符串常量或数组都行）")
    if BOOL in spans:
        shape = _bool_shape(text[spans[BOOL][0]:spans[BOOL][1]])
        if _accepts_null(shape) or not _is_bool_only(shape):
            problems.append("allowHubReportsBool 只放行 true/false，不接 null")
    if COUNT in spans:
        shape = _flat(strip_ts_comments(text[spans[COUNT][0]:spans[COUNT][1]]))
        if not _accepts_null(shape) or "bigint" not in shape or "isInteger" not in shape:
            problems.append("allowNullableCount 应放行 null，否则接 bigint 与「是整数的 number」（Number.isInteger）")
    if LABEL in spans:
        shape = _flat(strip_ts_comments(text[spans[LABEL][0]:spans[LABEL][1]]))
        if not _accepts_null(shape) or not _strings_only(shape) or "512" not in shape:
            problems.append("allowNullableLabel 应放行 null，否则是字符串（不空、至多 512 字符）")
    if FILE_NAME in spans:
        shape = _shape(decls, FILE_NAME)
        if not _strings_only(shape) or "255" not in shape:
            problems.append("allowHubFileName 应只放行字符串、长度 1 到 255")
    if EVIDENCE_PATH in spans:
        shape = _shape(decls, EVIDENCE_PATH)
        if not _strings_only(shape) or "1024" not in shape or '".."' not in shape:
            problems.append("allowHubEvidencePath 应只放行字符串、不含 .. 段、长度 1 到 1024")
    if RECORD in spans:
        if not any(_strings_only(shape) and "1024" in shape and re.search(r"mutations\\?\.json", shape)
                   for shape in _shapes(decls, RECORD)):
            problems.append("allowHubMutationRecord 应只放行字符串（evidence/<目录>/mutations.json 形状）、长度 1 到 1024")
    fail_if(problems, "白名单与校验器（S02）")


def test_s03_projection_wired_into_route():
    """S03 / D02（合同「投影」一段）：redaction.ts 里有一处投影（点到顶层 6 键、基准测试 5 键、阶段 9 键及其下报告、断点、
    文件、证据、变异、变异结果的函数声明或箭头函数；键写成模块级常量表、函数引用这些表的写法同样合规；合同钉死键是带引号的
    字符串字面量，解构式按合同判缺键）；readroutes.ts 从
    ./redaction.ts 引入它、第 29 条路由项里调用它，并以 synthetic 加 HUB_REPORTS_ALLOW 交给响应。多出来的键不出现、缺键不补
    null 的行为面由 V01 背书。"""
    text = read_rel(REDACTION_REL)
    masked, _ = _mask_ts(text)
    decls = _non_allow_decls(text, masked)
    quoted = [(name, _one_quote(statement)) for name, statement, _ in decls]
    leaf_decls = [item for item in quoted if '"gate_file"' in item[1] or ('"report_history"' in item[1] and '"mutation"' in item[1])]
    top_decls = [item for item in quoted if '"oracles"' in item[1] and '"coordinator"' in item[1]]
    problems = []
    if not leaf_decls:
        problems.append("redaction.ts 里应有投影函数（或它用的键表）：点到 gate_file 与 report_history、mutation")
    if not top_decls:
        problems.append("redaction.ts 里应有投影函数（或它用的顶层键表）：点到 oracles 与 coordinator")
    combined = "".join(statement for _, statement in leaf_decls + top_decls)
    # 键表可以拆成好几份（顶层、基准测试、阶段、报告、文件、证据、变异各一份），下一层的键表多半由助手函数引用：从点到的几份
    # 出发，用到它们的声明（投影函数与助手）和被投影函数按名字引用的声明（下一层的键表）都算，一轮轮扩到不再有新声明
    linked = {name for name, _ in leaf_decls + top_decls}
    while True:
        users = [masked_statement for name, _, masked_statement in decls
                 if name in linked and FUNCTION_LIKE.search(masked_statement)]
        new = [name for name, _, masked_statement in decls
               if name not in linked
               and (any(_references(masked_statement, other) for other in linked)
                    or any(_references(user, name) for user in users))]
        if not new:
            break
        linked.update(new)
    combined += "".join(statement for name, statement, _ in decls if name in linked)
    missing = [f'"{key}"' for key in PROJECTION_KEYS if f'"{key}"' not in combined]
    if missing:
        problems.append("投影只留登记过的键，函数或键表里应点到这些键：" + "、".join(missing))
    # 投影函数在全部顶格声明里找，不限于点到登记键的那几条（键表提到模块级时，函数体里没有带引号的键名）
    functions = _projection_functions(decls, {name for name, _ in leaf_decls + top_decls})
    if (leaf_decls or top_decls) and not functions:
        problems.append("投影应是一个函数声明或箭头函数，不是只有键表：函数体里点到登记键，或引用点到登记键的键表")
    routes_text = read_rel(READROUTES_REL)
    code = strip_ts_comments(routes_text)
    imported = set()
    for group in re.finditer(r"import\s*\{([^}]*)\}\s*from\s*['\"]\./redaction(?:\.ts)?['\"]", code):
        imported |= {part.strip() for part in group.group(1).split(",")}
    # 已接线：readroutes.ts 从 ./redaction.ts 引入的名字里，有一个对应的声明是投影函数（与上一条同一口径）
    wired = {name for name, _ in functions} & imported
    if not wired:
        problems.append('readroutes.ts 应从 "./redaction.ts" 引入投影函数（名字不限，合同建议 hubReportsData）')
    route = _flat(_route_block(_one_quote(code), ROUTE))
    # 「先投影、再以 synthetic 交给响应」两种写法都认：投影结果先存进变量（name( 在 synthetic 之前），或内联写 synthetic: name(…)
    if wired and not any(_ordered(route, [f"{name}(", "synthetic"]) or re.search(r"synthetic:[^;]*" + re.escape(name) + r"\(", route)
                         for name in wired):
        problems.append(f"第 29 条路由项里应先调用投影（{sorted(wired)} 之一）、再以 synthetic 交给响应")
    if _flat(INVALID_JSON_500) not in route:
        problems.append("第 29 条路由项里应有退出 0 而 stdout 不是合法 JSON 时的 500：errorResponse(500, \"内核输出不是合法的 JSON\")")
    fail_if(problems, "投影（S03）")


def test_s04_package_tests_and_readme():
    """S04 / D05（合同 Steps 4）：routes-auth 的示例表加 api.hub.reports.get 一行（排在 api.hub.turns.get 之后），toBe(N) 的
    N ≥ 29；kernel-runner 的 CASES 加一行（排在 api.hub.turns.get 之后）、时限数组按 READ_ROUTE_SPECS 的登记次序配上路由名核
    （hub reports 是 30，不比尾串原文）、注释续写「、hub reports」；argv-templates 的 toHaveLength(N) 的 N ≥ 29、VALUELESS_FLAGS
    不扩；三份用例与 README 里「28 条」的旧说法不在、条数说法至少到 29（只核下限，不钉「正好 29」）；README 的结构表两行、
    路由表加一行（30 秒），两句历史叙述照旧。确切的条数由三份用例自己在 vitest 下核（V01）。"""
    problems = []
    # routes-auth：示例表加一行（排在 api.hub.turns.get 之后）；条数只核下限
    routes_auth = read_rel(ROUTES_TEST_REL)
    if not _after(routes_auth, ROUTES_AUTH_ROW_WANT, ROUTES_AUTH_PREV_ROW):
        problems.append("routes-auth.test.ts 的 READ_ROUTE_EXAMPLES 应加一行 api.hub.reports.get → /api/v1/hub/reports?task=T072，"
                        "排在 api.hub.turns.get 之后")
    listed = _pinned_number(routes_auth, ROUTES_AUTH_TOBE)
    if listed is None or listed < MIN_ROUTES:
        problems.append(f"routes-auth.test.ts 的 expect(listed.length).toBe(N)：N 应至少是 {MIN_ROUTES}（实际 {listed}）")
    problems += _count_problems(routes_auth, "routes-auth.test.ts", 5)
    # kernel-runner：CASES 加一行（排在 api.hub.turns.get 之后）；时限数组按 READ_ROUTE_SPECS 的登记次序配上路由名再按名字核
    runner = read_rel(RUNNER_TEST_REL)
    if not _after(runner, RUNNER_ROW_WANT, RUNNER_PREV_ROW):
        problems.append("kernel-runner.test.ts 的 CASES 应加一行 { name: \"api.hub.reports.get\", path: \"/api/v1/hub/reports?task=T072\" }，"
                        "排在 api.hub.turns.get 之后")
    if RUNNER_NOTE_WANT not in runner:
        problems.append(f"kernel-runner.test.ts 时限数组旁的注释应续写本片那一条：「{RUNNER_NOTE_WANT}」")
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
    for piece in ("/hub/reports", "hub reports"):
        if piece not in redaction_row:
            problems.append(f"README 结构表 src/redaction.ts 那一行应补上 hub reports 白名单（缺「{piece}」；既有文字不动）")
    readroutes_row = next((line for line in readme.splitlines() if "`src/readroutes.ts`" in line), "")
    # README：结构表 readroutes.ts 那一行的条数只核下限；路由表加一行（30 秒）；两句历史叙述照旧
    row_count = _pinned_number(readroutes_row, README_ROW_COUNT)
    if row_count is None or row_count < MIN_ROUTES:
        problems.append(f"README 结构表 src/readroutes.ts 那一行应写「N 条读路由的表」且 N 至少是 {MIN_ROUTES}（实际 {row_count}）")
    problems += _count_problems(readme, "ts/packages/ui/README.md", 1)
    rows = [line for line in readme.splitlines() if line.startswith("GET /api/v1/hub/reports")]
    if not rows or not all(_flat(piece) in _flat(rows[0]) for piece in README_ROUTE_ROW_WANT):
        problems.append("README 路由表应加一行 GET /api/v1/hub/reports?task=<T>[&stage=<S>] → config hub reports --task=<T> "
                        "[--stage=<S>] --json（30 秒）")
    for keep in README_KEEP:
        if keep not in readme:
            problems.append(f"README 的历史叙述「{keep}」应照旧不动")
    fail_if(problems, "包内用例与 README（S04）")


def test_s05_new_test_files():
    """S05 / D01（合同 Steps 4）：两份新用例文件就位（hub-reports-routes.test.ts、hub-reports-real.test.ts）并带着合同点名的记号——
    替身用例查 argv（含 --stage=）、三类 400 提示、不起子进程、401、退出 2 回 404、坏 JSON 回 500；真内核用例造 oracle 引用、
    带 --stage、核 coordinator、不存在的主任务回 404。逐字段相等由 V01 背书。"""
    problems = []
    for rel, marks in ((NEW_ROUTES_TEST_REL, NEW_ROUTES_MARKS), (NEW_REAL_TEST_REL, NEW_REAL_MARKS)):
        if not (REPO_ROOT / rel).is_file():
            problems.append(f"{rel} 不存在（T099 的新用例文件，合同 allowed_new_files）")
            continue
        flat = _flat(read_rel(rel))
        for piece in marks:
            if _flat(piece) not in flat:
                problems.append(f"{rel} 应含合同点名的记号：{piece}")
    fail_if(problems, "两份新用例（S05）")


def test_s06_frontend_api():
    """S06 / D03（合同「前端行为」一段与 Steps 6）：api.ts 有 HubReportsText、HubReportsOracle、HubReportsFile、HubReportsEvidence、
    HubReportsMutationResult、HubReportsMutation、HubReportsStage、HubReportsData 八个类型（字段与可空性照合同：白名单放行 null 的项写
    `| null`；HubReportsText 是可空别名）排在 HubTurns* 那批类型之后，与 getHubReports(task: string, stage?: string)（export
    function 或 export async function 都认）；live 分支打 /api/v1/hub/reports（查询带 task 与可选的 stage、时限 30）；桩分支的命令
    数组逐字、两份夹具从 ./mock/hub-reports 引入并在函数体里用到。五态的结果由 V03 背书。"""
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    flat_code = _flat(code)
    problems = []
    if not any(_flat(head + GET_SIG_WANT) in flat_code for head in GET_HEADS):
        problems.append("api.ts 应导出 getHubReports(task: string, stage?: string): Promise<Envelope<HubReportsData>>"
                        "（export function 或 export async function）")
    assert len(TYPE_FIELDS) == 8
    for name, fields in TYPE_FIELDS:
        decl = re.search(r"export\s+(?:interface|type)\s+" + name + r"\b[^{]*\{", code)
        if not decl:
            problems.append(f"api.ts 应导出类型 {name}（interface 或 type）")
            continue
        body = _flat(_braced_body(code, decl.group(0)[:-1]))
        for field, kind in fields:
            if not _field_in(body, field, kind):
                problems.append(f"类型 {name} 里应有字段 {field}: {kind}（可空的按可空收；可带 ?）")
    if not re.search(r"exporttypeHubReportsText=\{[^{}]*\}\|null", flat_code):
        problems.append("HubReportsText 应是 { text; bytes; truncated } | null（可空别名，照合同「前端行为」一段）")
    turns_at = re.search(r"export(?:interface|type)HubTurnsData\b", flat_code)
    reports_at = re.search(r"export(?:interface|type)HubReportsData\b", flat_code)
    if not turns_at or not reports_at or reports_at.start() < turns_at.start():
        problems.append("HubReports* 那批类型应排在 HubTurns* 那批类型之后（合同「前端行为」一段）")
    decl = re.search(r"export\s+(?:async\s+)?function\s+getHubReports\b", code)
    if not decl:
        if not any(_flat(head) in flat_code for head in GET_HEADS):
            problems.append("api.ts 应导出 getHubReports 函数")
    else:
        masked, _ = _mask_ts(text)
        lo, hi = _decl_span(text, masked, masked.find("function getHubReports"))
        body = _flat(strip_ts_comments(text[lo:hi]))
        for piece in LIVE_MARKS + STUB_MARKS:
            if _flat(piece) not in body:
                problems.append(f"getHubReports 里应有（空白不敏感）：{piece}")
        if not any(shape in body for shape in LIVE_QUERY_SHAPES):
            problems.append("live 分支的查询应带 task 与 stage（给了才带）")
        for name in MOCK_NAMES:
            if name not in body:
                problems.append(f"getHubReports 的桩分支应用到夹具 {name}")
            if not re.search(r"import\s*\{[^}]*\b" + name + r"\b[^}]*\}\s*from\s*['\"]\./mock/hub-reports['\"]", code):
                problems.append(f'api.ts 应从 "./mock/hub-reports" 引入 {name}')
    fail_if(problems, "前端数据层（S06）")


def test_s07_frontend_fixture_and_tests():
    """S07 / D03（合同 Steps 7、8）：src/mock/hub-reports.ts 导出三份夹具——HUB_REPORTS_DATA（三版基准测试、战后门禁有变异记录、
    战前报告有历史份数、一份 truncated 为真的报告、一个 exists 为假的阶段）、EMPTY_HUB_REPORTS（oracles 空、九个阶段都在、
    mutation 是 null）、HUB_REPORTS_STAGE（阶段样例）；文件头标「示意数据」、只做类型导入；tests/api-hub-reports.test.ts 覆盖 live
    与桩分支五态。阶段行可以逐字写在导出里，也可以先写进共享的行表、导出时只引用它：情形记号在整份文件里找。"""
    problems = [f"{rel} 不存在（T099 的新文件，合同 allowed_new_files）"
                for rel in (MOCK_REL, API_TEST_REL) if not (REPO_ROOT / rel).is_file()]
    if problems:
        fail_if(problems, "前端夹具与用例（S07）")
    mock = read_rel(MOCK_REL)
    code = strip_ts_comments(mock)
    mock_flat = _flat(mock)
    data = _const_block(mock, "HUB_REPORTS_DATA")
    empty = _const_block(mock, "EMPTY_HUB_REPORTS")
    stage = _const_block(mock, STAGE_MOCK_NAME)
    for name, block in (("HUB_REPORTS_DATA", data), ("EMPTY_HUB_REPORTS", empty), (STAGE_MOCK_NAME, stage)):
        if not block:
            problems.append(f"src/mock/hub-reports.ts 应导出 export const {name}")
    # 行可以逐字写在 HUB_REPORTS_DATA 里，也可以先写进共享的行表、导出时只引用它：情形记号在整份文件里找
    oracles = len(re.findall(r'ref:"', mock_flat))
    if oracles < 3:
        problems.append(f"HUB_REPORTS_DATA 至少含三版基准测试（oracles 三项），实际 {oracles} 项")
    if not re.search(r'record:"[^"]*mutations\.json"', mock_flat) or not re.search(r"caught:[0-9]", mock_flat):
        problems.append("HUB_REPORTS_DATA 的战后门禁应有变异记录（record 指向 mutations.json、caught 是整数）")
    if not re.search(r"report_history:[1-9]", mock_flat):
        problems.append("HUB_REPORTS_DATA 的战前报告应有历史份数（report_history 大于 0）")
    for piece in ("truncated:true", "exists:false"):
        if piece not in mock_flat:
            problems.append(f"HUB_REPORTS_DATA 应含「{piece}」（合同 Steps 7 点名的情形之一）")
    empty_flat = _flat(empty)
    if "oracles:[]" not in empty_flat:
        problems.append("EMPTY_HUB_REPORTS 应含「oracles:[]」（没有基准测试）")
    # 阶段名可以写成整串字面量（"T072-1-plan"），也可以由后缀字面量拼出来（['1-plan', …] 再套阶段号）：两种都认
    missing = [suffix for suffix in STAGE_SUFFIXES if f'{suffix}"' not in mock_flat]
    if missing:
        problems.append(f"EMPTY_HUB_REPORTS 九个阶段都在（exists 都是假），缺阶段：{missing}")
    if "mutation:null" not in mock_flat:
        problems.append("EMPTY_HUB_REPORTS 的 mutation 应是 null")
    if "示意数据" not in mock:
        problems.append("src/mock/hub-reports.ts 的文件头应标「示意数据」（照 src/mock/hub-metrics.ts 的写法）")
    if re.search(r"import\s+\{(?!type\b)[^}]*\}\s*from\s*['\"]\.\./api['\"]", code):
        problems.append("src/mock/hub-reports.ts 对 ../api 只做类型导入（import type），不做运行时导入")
    api_test = _flat(read_rel(API_TEST_REL))
    for piece in API_TEST_MARKS:
        if _flat(piece) not in api_test:
            problems.append(f"tests/api-hub-reports.test.ts 应含（live 分支与五态的记号）：{piece}")
    fail_if(problems, "前端夹具与用例（S07）")

