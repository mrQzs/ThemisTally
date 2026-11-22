"""T071 战前门禁：Quizs 区块名额列（合同 t071-quizs-permits-ui.v1，基线 bca2d4a1dba29c999723b948f5d77e39a4044b9f）。

按站主核定（20261122T224133730177Z-owner-41aff6），本文件**只断言执行端够得着的那部分**（合同 D3–D6 与
D06 两处旧门禁）；内核 D1/D2（--provider-state-dir、名额文字行、两处替身）由站主作为独立内核提交合入，
不进本片 Scope，这里一条不断言——基线上内核还没带名额库不是本门禁的红，界面在没有 permits 时显示「—」
与内核提交谁先落无关。

断言范围（DoD 对照）：

- D01（服务透传用例在位）：``ts/packages/ui/test/quizs-routes.test.ts`` 的 LIVE_JSON 给第一套 status
  加了 permits（capacity/occupied/orphaned 与 counts 四项数字），并新增一条用例断言
  ``data.live[0].status.permits`` 的四项数字原样到达（S01，静态记号；服务源码不改由 t042/t047 的既有
  冻结与调度器范围门禁背书）。不核实 permits.scope（脱敏口径未核实）。
- D02（前端类型）：``desktop/web/src/api.ts`` 导出 ``QuizsPermits``（capacity/occupied/orphaned/counts，
  counts 四键可空），``QuizsLiveStatus.permits`` 可选可空，既有五个字段与既有导出不动，:257–258 的注释
  改成说明 permits 不在服务白名单、照默认口径透传（S02）。
- D03（纯函数）：``runtimes-quizs-logic.ts`` 末尾的 ``livePermits`` 对有名额无排队 / 有排队 / 有已退出 /
  缺 permits / 非整数兜底给出逐字 usage/queued/orphaned/label（S03 静态 + unit 探针逐值）。
- D04（区块）：``LIVE_COLUMNS`` 七列、次序逐字（名额在状态之后）；名额格 usage、「排队 N」、
  ``<Tag tone="warning">N 个已退出</Tag>``，整格可见内容包进带 aria-label 的 span（= label 全文）；
  没有 permits 显示「—」；整块没有按钮、内联 style、role=status（S04 静态 + block 探针逐值，含
  ``#/runtimes`` 桩模式整页七列）。
- D05（执行端测试补齐）：``desktop/web/tests/quizs-logic.test.ts`` 与 ``page-quizs.test.tsx`` 的
  livePermits / 七列表头记号在位（S07；行为面由本门禁的探针钉）。
- D06（两处旧门禁的写死改法）：``tests/test_gate_t043_baseline.py`` 的 :889/:909 改成七列
  （其余字不动，:146 的 LIVE_COLUMNS 常量原样保留）；``tests/test_gate_t048_baseline.py`` 删掉
  ``RUNTIMES_LOGIC_REL`` 那一条字节冻结，其余条目一字不动（S05、S06）。
- D07/D08/D09（不删测试、范围、报告）由调度器范围门禁与审核端管，本文件不重复。

基线（bca2d4a1）上这些目标都还没做：api.ts 没有 QuizsPermits、纯函数文件没有 livePermits、区块六列、
两份旧门禁仍是六列/仍冻结 4401 字节、ui 用例与前端测试没有 permits——失败落在「记号不在 / 形状不对」
这类断言上，不是导入或收集错误：模块级只导入标准库，仓库文件的读取都在用例函数里；流水线（npm、
Vitest、探针）放在 ``pipeline`` 会话级夹具（全量 pytest 默认跳过，点名运行本文件才跑；候选里纯函数文件
还没有 livePermits 时夹具不起 npm——基线上没有新东西可跑，照 T024/T040/T041/T043 门禁的写法）。

门禁端按最合理读法定下的地方（交付信「下游须知」逐条列出，终审可改）：

- t043 :909 的数组与提示语按合同写死的单引号写法断言（双引号写法也认，提取后逐项比对七列）。
- permits.scope / permits.registered 只作为 ui 用例夹具里的可选形状记号，不断言其值、不要求执行端的
  用例断言它们（脱敏口径未核实）。
- 名额格在 permits 不合格（显示「—」）时是否仍渲染带 aria-label 的 span，合同没写死：探针只断言可见
  文本是「—」，不断言那一格的无障碍名称。
- runtimes-styles.css 默认不改（合同第 6 步），本门禁不断言 CSS。
"""

import hashlib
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
WEB_REL = "desktop/web"
SRC_REL = f"{WEB_REL}/src"
RO_REL = f"{SRC_REL}/pages/readonly1"
TESTS_REL = f"{WEB_REL}/tests"

API_REL = f"{SRC_REL}/api.ts"
QUIZSBLOCK_REL = f"{RO_REL}/runtimes-QuizsBlock.tsx"
QUIZSLOGIC_REL = f"{RO_REL}/runtimes-quizs-logic.ts"
PAGE_QUIZS_TEST_REL = f"{TESTS_REL}/page-quizs.test.tsx"
QUIZS_LOGIC_TEST_REL = f"{TESTS_REL}/quizs-logic.test.ts"
UI_ROUTES_TEST_REL = "ts/packages/ui/test/quizs-routes.test.ts"
T043_GATE_REL = "tests/test_gate_t043_baseline.py"
T048_GATE_REL = "tests/test_gate_t048_baseline.py"

# D04/D06：live 表七列，名额插在「状态」之后（合同逐字）
LIVE_HEADS_WANT = ["提供方", "来源", "状态", "名额", "证书到期", "档案有效期", "下一步"]

# t043 :146 的常量与注释按合同第 9 步一律不动（本文件没有别的引用，保留原样即对）
T043_LIVE_COLUMNS_LINE = 'LIVE_COLUMNS = ["提供方", "来源", "状态", "证书到期", "档案有效期", "下一步"]'

# t048 的 BASELINE_DIGESTS 里除 RUNTIMES_LOGIC_REL 外必须一字不动保留的条目（合同第 10 步）
T048_KEEP_ENTRIES = (
    'MOCK_QUIZS_REL: (5806, "cc9b0720fe104902a0511414c3cd5ee37c0b6823799a66809605858b65d9f07f")',
    'MOCK_HUB_ROLES_REL: (4414, "f5fe004b8e2a8f8d3c72f2d1f06b26c2a0cbff50b33480779039db57f5a0a320")',
    'f"{PAGES_RO}/roles-styles.css": (4282, "a81ce331e93a3ef9b06f44c76ee3c72d75c0a52f965169437bf9e9f8bd338d06")',
    'f"{TESTS_REL}/roles-hub-logic.test.ts": (3724, "039a63b960171c919681cd66ac6b59583326afda6e7d861e74aee40c6dd4bf26")',
    'f"{TESTS_REL}/roles-hub-turns.test.ts": (13207, "3926d74cbe24c0ff3bd9dd80d669c36f45bd998f8c51194a2a7db660ae3f6245")',
    'f"{TESTS_REL}/live-api.test.ts": (23661, "70beb945988f954135fc24299bcc01bd73fe68f146d094756bb263f5b2eeb84f")',
    'f"{WEB_REL}/package.json": (820, "094d3622e54097e0f50f0ab2a71a5caa22491dba9d3ac6ef83047426f8c57f5a")',
    'f"{WEB_REL}/package-lock.json": (108793, "1bc4e1fbfeb02a17280d0de1d98a5f3b2721fa91229c271c66d590d059d82d28")',
)
# 被删的那一条的识别记号（条目行与其 sha256，任一仍在就是没删干净）
T048_REMOVED_MARKS = ("RUNTIMES_LOGIC_REL: (4401,", "203845eaeb026767cc7f683572734caf6d691eebebcaeaf322b23e587f33347f")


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
    assert path.is_file(), f"{rel} 不存在"
    return rel


def _squash(text):
    """去掉全部空白后的文本（列头数组这类「含这几项、次序如此」的写法用空白不敏感比对）。"""
    return re.sub(r"\s+", "", text)


def _block(text, start_marker, end_marker="\n}"):
    """从 start_marker 起到 end_marker 止的一段（函数体/接口切片用）。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


def _quoted_values(segment):
    """一段文本里单引号或双引号包着的字符串字面量（列头提取用）。"""
    return [a or b for a, b in re.findall(r"'([^']+)'|\"([^\"]+)\"", segment)]


#: TS 注释剥离（T043/T048 同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"]`)//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _api_imports_type_only(text):
    """从 ../../api 引入的每一条 import 都只能是 import type（纯函数文件不调 api）。"""
    problems = []
    for m in re.finditer(r"import[^;]*?from\s*['\"]\.\./\.\./api['\"]", text, re.S):
        stmt = m.group(0)
        if not (stmt.lstrip().startswith("import type") or re.search(r"import\s*\{\s*type\b", stmt)):
            problems.append(f"api 引入不是 import type：{stmt.splitlines()[0][:70]}")
    return problems


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


def tail_text(text, max_chars=3500, max_lines=45):
    text = _ANSI.sub("", text)
    lines = text.splitlines()[-max_lines:]
    joined = "\n".join(lines)
    return joined[-max_chars:]


def network_hint(text):
    if re.search(r"ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|network|socket hang up|E40[134]|E50\d",
                 text, re.I):
        return "（输出里有网络或 registry 错误的迹象，多半是网络故障，不是代码问题）"
    return ""


# G01 的超时是 600s：夹具总预算压在 575s 以内（照 T043/T048 门禁），用完就停下并在断言里写明。
PIPELINE_BUDGET = 575
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 150}

# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_service_passthrough_case():
    """S01 / D01（合同 D3）：quizs-routes.test.ts 的 LIVE_JSON 给第一套 status 加了 permits
    （capacity/occupied/orphaned 与 counts 四项数字），并新增一条 permits 透传用例（it 标题与
    四项数字的断言记号都在）。服务源码不改由 t042/t047 的既有冻结与范围门禁背书，这里不重复。"""
    need_file(UI_ROUTES_TEST_REL)
    text = read_rel(UI_ROUTES_TEST_REL)
    fixture = _block(text, "const LIVE_JSON", "\n});")
    assert fixture, "quizs-routes.test.ts 里应仍有 LIVE_JSON 替身"
    # permits 形状写在 LIVE_JSON 里、或写成独立常量再引用，都算「给第一套 status 加 permits」。
    shape_text = fixture if "permits" in fixture else text
    for token in ("permits", "capacity", "occupied", "orphaned", "counts",
                  "queued", "held", "dispatched", "unknown_remote"):
        assert token in shape_text, f"permits 的形状应带 {token}（合同第 2 步）"
    problems = []
    if not re.search(r"it\([^\n]*permits", text):
        problems.append("应新增一条用例（it 标题里提到 permits）断言 data.live[0].status.permits 原样到达")
    if text.count("permits") < 3:
        problems.append(f"permits 在文件里只出现 {text.count('permits')} 次：夹具、用例标题与断言都算上应至少 3 次")
    for token in ("capacity", "occupied", "orphaned", "counts"):
        if text.count(token) < 2:
            problems.append(f"{token} 应至少出现 2 次（LIVE_JSON 夹具一次、用例断言一次），实际 {text.count(token)}")
    fail_if(problems, "服务透传用例（S01）")


def test_s02_api_permits_types():
    """S02 / D02（合同 D4）：api.ts 导出 QuizsPermits（capacity/occupied/orphaned/counts，counts 四键
    可空；scope 与 registered 不写），QuizsLiveStatus.permits 可选可空、既有五个字段不动，:257–258 的
    注释改成说明 permits 不在服务白名单、照默认口径透传。"""
    need_file(API_REL)
    text = read_rel(API_REL)
    permits = _block(text, "export interface QuizsPermits")
    assert permits, "api.ts 应导出 export interface QuizsPermits（基线上还没有）"
    for token in ("capacity: number", "occupied: number", "orphaned: number", "counts:",
                  "queued:", "held:", "dispatched:", "unknown_remote:"):
        assert token in permits, f"QuizsPermits 应含 {token}（合同逐字）"
    assert re.search(r"counts:\s*\{[^}]*\}\s*\|\s*null", permits, re.S), "counts 应可空（| null）"
    for bad in ("scope", "registered"):
        assert bad not in permits, f"QuizsPermits 不写 {bad}（界面不用，合同 D4）"
    status = _block(text, "export interface QuizsLiveStatus")
    assert status, "api.ts 应仍有 QuizsLiveStatus"
    for token in ("state:", "problem:", "missing:", "certificate:", "profile:"):
        assert token in status, f"QuizsLiveStatus 的既有字段 {token} 不应被改掉"
    assert re.search(r"permits\?:\s*QuizsPermits\s*\|\s*null", status), \
        "QuizsLiveStatus 应加 permits?: QuizsPermits | null（可选可空）"
    head = text[:text.find("export interface QuizsLiveStatus")]
    comment_lines = [ln for ln in head.splitlines() if ln.strip().startswith("//")][-4:]
    comment = "\n".join(comment_lines)
    assert "permits" in comment, \
        "QuizsLiveStatus 上方的注释应说明 permits 不在服务白名单、照默认口径透传（合同 D4 改 :257–258）"
    assert ("白名单" in comment) or ("默认口径" in comment) or ("透传" in comment), \
        "注释应提到白名单 / 默认口径 / 透传之一"
    for token in ("QuizsLiveRow", "QuizsLiveData", "getQuizsLive", "getQuizsProviders"):
        assert token in text, f"api.ts 的既有导出 {token} 不应被改掉"


def test_s03_live_permits_pure_static():
    """S03 / D03（合同 D5）：runtimes-quizs-logic.ts 末尾加 livePermits（返回形状与非整数兜底的逐字
    文案都在），纯函数规矩不破（api 只 import type、不碰 DOM 与计时器）。行为面由 unit 探针逐值钉。"""
    need_file(QUIZSLOGIC_REL)
    text = read_rel(QUIZSLOGIC_REL)
    code = strip_ts_comments(text)
    fn = _block(text, "export function livePermits")
    assert fn, "runtimes-quizs-logic.ts 末尾应加 export function livePermits（基线上还没有）"
    assert text.find("export function livePermits") > text.find("export function liveUnavailable"), \
        "livePermits 应加在文件末尾（最后一个既有导出 liveUnavailable 之后）"
    assert re.search(r"livePermits\([^)]*\):\s*\{\s*usage:\s*string[^}]*\}", fn), \
        "livePermits 的返回形状应是 { usage: string; queued: number; orphaned: number; label: string }"
    for token in ("名额：没有数据", "名额：已占 ", " 个，共 ", "；排队 ", "；其中 ", " 个的请求进程已退出",
                  "${occupied}/${capacity}", "Number.isInteger", "usage: DASH"):
        assert token in fn, f"livePermits 的实现应含逐字片段「{token}」（合同 D5）"
    assert "QuizsPermits" in text, "纯函数文件应从 ../../api 以 import type 引 QuizsPermits"
    problems = _api_imports_type_only(text)
    for bad in ("document.", "window.", "setTimeout", "setInterval"):
        if bad in code:
            problems.append(f"纯函数文件不应出现 {bad}")
    fail_if(problems, "纯函数文件的规矩（S03）")


def test_s04_block_static():
    """S04 / D04（合同 D6）：LIVE_COLUMNS 七列、名额在状态之后；名额格接线（livePermits、
    aria-label 的 span、warning Tag、排队 与 已退出 文案）都在；整块不加按钮、内联 style、role=status。"""
    need_file(QUIZSBLOCK_REL)
    text = read_rel(QUIZSBLOCK_REL)
    code = strip_ts_comments(text)
    columns = _block(text, "const LIVE_COLUMNS", "\n];")
    assert columns, "runtimes-QuizsBlock.tsx 应仍有 LIVE_COLUMNS"
    heads = re.findall(r"header:\s*'([^']+)'", columns) or re.findall(r'header:\s*"([^"]+)"', columns)
    assert heads == LIVE_HEADS_WANT, f"LIVE_COLUMNS 应恰七列（名额在状态之后），实际 {heads}"
    row_type = _block(text, "interface LiveRowData")
    assert "名额" in row_type, "LiveRowData 应加名额键（ReactNode）"
    for token in ("livePermits", "aria-label={", 'tone="warning"', "排队", "个已退出"):
        assert token in code, f"名额格的接线应含「{token}」（合同 D6）"
    problems = []
    if re.search(r"role\s*=\s*['\"]status['\"]", code):
        problems.append("区块里不应渲染 role=status")
    if "style={{" in code:
        problems.append("区块里不应有内联 style")
    if "<button" in code.lower():
        problems.append("区块里不应有按钮")
    if "scope" in code or "registered" in code:
        problems.append("区块不使用 permits.scope / permits.registered（类型里也没写）")
    fail_if(problems, "QuizsBlock 的区块规矩（S04）")


def test_s05_old_gate_t043_seven_columns():
    """S05 / D06：tests/test_gate_t043_baseline.py 只改两处——:909 的断言改成七列（提示语
    「live 套表恰好七列」、数组恰七项）、:889 的用例标题改成「live 表恰七列两套就绪」；
    其余字不动（:146 的 LIVE_COLUMNS 六列常量与「提供方档案表恰好四列」原样保留）。"""
    need_file(T043_GATE_REL)
    text = read_rel(T043_GATE_REL)
    assert "live 套表恰好七列" in text, "t043 :909 的提示语应改成「live 套表恰好七列」"
    assert "live 套表恰好六列" not in text, "t043 :909 不应仍是「live 套表恰好六列」"
    assert "live 表恰七列两套就绪" in text, "t043 :889 的用例标题应改成「live 表恰七列两套就绪」"
    assert "live 表恰六列两套就绪" not in text, "t043 :889 的用例标题不应仍写「六列」"
    idx = text.find("live 套表恰好七列")
    segment = text[idx:text.find(");", idx)]
    rest = segment[len("live 套表恰好七列"):]
    if rest[:1] in ("'", '"'):
        rest = rest[1:]
    heads = _quoted_values(rest)
    assert heads == LIVE_HEADS_WANT, f"t043 :909 的期望应是七列（名额在状态之后），实际 {heads}"
    for keep in (T043_LIVE_COLUMNS_LINE, "'提供方档案表恰好四列'"):
        assert keep in text, f"t043 其余字不动：{keep[:48]}… 应原样保留"


def test_s06_old_gate_t048_unfrozen():
    """S06 / D06：tests/test_gate_t048_baseline.py 只删 BASELINE_DIGESTS 里 RUNTIMES_LOGIC_REL
    那一条字节冻结，其余条目一字不动。"""
    need_file(T048_GATE_REL)
    text = read_rel(T048_GATE_REL)
    for mark in T048_REMOVED_MARKS:
        assert mark not in text, f"t048 的 RUNTIMES_LOGIC_REL 字节冻结应整条删掉（仍见 {mark[:32]}…）"
    for keep in T048_KEEP_ENTRIES:
        assert keep in text, f"t048 的其余条目应一字不动：{keep[:48]}…"


def test_s07_executor_frontend_test_marks():
    """S07 / D05：执行端两份前端测试的记号在位——quizs-logic.test.ts 覆盖 livePermits 的逐字文案
    （含兜底「名额：没有数据」）；page-quizs.test.tsx 的表头断言与 :124 标题改成七列、名额形状的
    假数据用例与无障碍名称记号都在。行为面由本门禁的探针钉，这里只钉记号。"""
    need_file(QUIZS_LOGIC_TEST_REL)
    logic_test = read_rel(QUIZS_LOGIC_TEST_REL)
    for token in ("livePermits", "名额：没有数据", "名额：已占", "排队", "已退出"):
        assert token in logic_test, f"quizs-logic.test.ts 应覆盖 livePermits 的「{token}」"
    need_file(PAGE_QUIZS_TEST_REL)
    page_test = read_rel(PAGE_QUIZS_TEST_REL)
    assert "七列" in page_test, "page-quizs.test.tsx :124 的用例标题应把「六列」改成「七列」"
    assert "六列" not in page_test, "page-quizs.test.tsx 不应仍写「六列」"
    squashed = _squash(page_test)
    heads_sq = _squash(str(LIVE_HEADS_WANT))
    heads_dq = _squash(str(LIVE_HEADS_WANT).replace("'", '"'))
    assert heads_sq in squashed or heads_dq in squashed, \
        "page-quizs.test.tsx 的表头断言应逐字是七列（名额在状态之后）"
    for token in ("permits", "aria-label", "个已退出"):
        assert token in page_test, f"page-quizs.test.tsx 应有名额形状的假数据用例（含「{token}」）"


# ---------------------------------------------------------------------------
# 探针源码（每份自包含：辅助函数不跨文件共享）
# ---------------------------------------------------------------------------

# unit 探针：livePermits 的逐值断言（D03 的行为面；五种情形加 queued/orphaned 的取值口径）
PROBE_UNIT = r"""
import { describe, expect, it } from 'vitest';
import { livePermits } from '../src/pages/readonly1/runtimes-quizs-logic';

function permits(over: Record<string, any> = {}): any {
  return {
    capacity: 4,
    occupied: 2,
    orphaned: 0,
    counts: { queued: 0, held: 0, dispatched: 0, unknown_remote: 0 },
    ...over,
  };
}

describe('T071 livePermits：名额的显示值', () => {
  it('有名额无排队：usage 是 已占/容量，label 不带后缀', () => {
    expect(livePermits(permits())).toEqual({ usage: '2/4', queued: 0, orphaned: 0, label: '名额：已占 2 个，共 4 个' });
  });

  it('有排队：queued 取 counts.queued，label 追加「；排队 N 个」', () => {
    expect(livePermits(permits({ occupied: 3, counts: { queued: 2, held: 1, dispatched: 0, unknown_remote: 0 } })))
      .toEqual({ usage: '3/4', queued: 2, orphaned: 0, label: '名额：已占 3 个，共 4 个；排队 2 个' });
  });

  it('有已退出：orphaned 取 permits.orphaned，label 在排队之后追加「；其中 N 个的请求进程已退出」', () => {
    expect(livePermits(permits({ occupied: 4, orphaned: 1, counts: { queued: 1, held: 0, dispatched: 0, unknown_remote: 0 } })))
      .toEqual({ usage: '4/4', queued: 1, orphaned: 1, label: '名额：已占 4 个，共 4 个；排队 1 个；其中 1 个的请求进程已退出' });
  });

  it('缺 permits：usage 是「—」、label 是「名额：没有数据」', () => {
    const none = { usage: '—', queued: 0, orphaned: 0, label: '名额：没有数据' };
    expect(livePermits(null)).toEqual(none);
    expect(livePermits(undefined)).toEqual(none);
  });

  it('counts 为 null：usage 照常，queued 取 0', () => {
    expect(livePermits(permits({ counts: null })))
      .toEqual({ usage: '2/4', queued: 0, orphaned: 0, label: '名额：已占 2 个，共 4 个' });
  });

  it('非整数兜底：occupied/capacity 是小数、负数、字符串、null 时 usage 是「—」、label 是「名额：没有数据」', () => {
    const none = { usage: '—', queued: 0, orphaned: 0, label: '名额：没有数据' };
    expect(livePermits(permits({ capacity: 4.5 }))).toEqual(none);
    expect(livePermits(permits({ occupied: -1 }))).toEqual(none);
    expect(livePermits(permits({ occupied: '3' }))).toEqual(none);
    expect(livePermits(permits({ capacity: null }))).toEqual(none);
  });

  it('queued 与 orphaned 只认非负整数：小数、字符串、负数都当 0，usage 不受影响', () => {
    expect(livePermits(permits({ counts: { queued: 1.5, held: 0, dispatched: 0, unknown_remote: 0 }, orphaned: '2' })))
      .toEqual({ usage: '2/4', queued: 0, orphaned: 0, label: '名额：已占 2 个，共 4 个' });
    expect(livePermits(permits({ counts: 'x', orphaned: -3 })))
      .toEqual({ usage: '2/4', queued: 0, orphaned: 0, label: '名额：已占 2 个，共 4 个' });
  });
});
"""

# block 探针：名额列在 QuizsBlock 与整页上的行为（D04 的行为面）
PROBE_BLOCK = r"""
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { setLiveClientForTests } from '../src/live/mode';
import { QuizsBlock } from '../src/pages/readonly1/runtimes-QuizsBlock';

async function drain() {
  for (let i = 0; i < 2; i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}
beforeEach(async () => {
  window.location.hash = '';
  setLiveClientForTests(undefined);
  await drain();
});
afterEach(async () => {
  cleanup();
  window.location.hash = '';
  setLiveClientForTests(undefined);
  await drain();
});
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
    }
  });
}
function textOf(el: Element | null | undefined): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}
function qa(root: ParentNode, sel: string): Element[] {
  return Array.from(root.querySelectorAll(sel));
}
function headsOf(table: Element): string[] {
  return qa(table, 'thead th').map(textOf);
}
function rowsOf(table: Element): Array<Record<string, Element>> {
  const heads = qa(table, 'thead th').map(textOf);
  return qa(table, 'tbody tr').map((tr) => {
    const o: Record<string, Element> = {};
    qa(tr, 'td').forEach((td, i) => {
      o[heads[i] as string] = td;
    });
    return o;
  });
}
function rowByColumn(table: Element, column: string, value: string): Record<string, Element> {
  const hit = rowsOf(table).find((r) => textOf(r[column]) === value);
  expect(hit, '应有一行 ' + column + '=' + value).toBeTruthy();
  return hit as Record<string, Element>;
}
function okEnv(data: any): any {
  return { ok: true, exit_code: 0, data, output: [], messages: [], command: ['gate'], elapsed_ms: 0 };
}
function liveRow(provider: string, status: any): any {
  return { source: 'mailbox', provider, problem: null, status };
}
function readyStatus(permits?: any): any {
  const base: any = { state: 'ready', problem: null, missing: [], certificate: null, profile: null };
  if (permits !== undefined) base.permits = permits;
  return base;
}
function blockOf(live: any[]): HTMLElement {
  return render(<QuizsBlock quizs={{ providers: okEnv({ providers: [] }), live: okEnv({ live }) }} />).container;
}
function liveTableOf(root: ParentNode): HTMLTableElement {
  const t = root.querySelector('table[aria-label="Quizs live 套"]');
  expect(t, '应有表 aria-label=Quizs live 套').toBeTruthy();
  return t as HTMLTableElement;
}

describe('T071 名额列：QuizsBlock 直挂', () => {
  it('七列表头，名额在「状态」之后', () => {
    const lt = liveTableOf(blockOf([liveRow('p', readyStatus())]));
    expect(headsOf(lt)).toEqual(['提供方', '来源', '状态', '名额', '证书到期', '档案有效期', '下一步']);
  });

  it('有名额无排队：格内只有 usage，整格可见内容包在带 aria-label 的 span 里（= label 全文）', () => {
    const lt = liveTableOf(blockOf([liveRow('plain', readyStatus({
      capacity: 4, occupied: 2, orphaned: 0,
      counts: { queued: 0, held: 0, dispatched: 0, unknown_remote: 0 },
    }))]));
    const cell = rowByColumn(lt, '提供方', 'plain')['名额'];
    expect(textOf(cell)).toBe('2/4');
    const span = cell.querySelector('span[aria-label]');
    expect(span, '名额格应把整格可见内容包进带 aria-label 的 span').toBeTruthy();
    expect((span as Element).getAttribute('aria-label')).toBe('名额：已占 2 个，共 4 个');
    expect(cell.querySelector('[data-tone]'), '没有已退出时名额格不应有 Tag').toBeNull();
  });

  it('有排队无已退出：格内多一段「排队 N」，label 追加「；排队 N 个」，不出现「已退出」', () => {
    const lt = liveTableOf(blockOf([liveRow('queued', readyStatus({
      capacity: 4, occupied: 2, orphaned: 0,
      counts: { queued: 3, held: 0, dispatched: 0, unknown_remote: 0 },
    }))]));
    const cell = rowByColumn(lt, '提供方', 'queued')['名额'];
    expect(textOf(cell)).toContain('2/4');
    expect(textOf(cell)).toContain('排队 3');
    expect(textOf(cell)).not.toContain('已退出');
    const span = cell.querySelector('span[aria-label]');
    expect(span, '名额格应带 aria-label').toBeTruthy();
    expect((span as Element).getAttribute('aria-label')).toBe('名额：已占 2 个，共 4 个；排队 3 个');
  });

  it('有已退出：usage、「排队 N」与 warning Tag「N 个已退出」，label 全文含两个后缀（先排队，后已退出）', () => {
    const lt = liveTableOf(blockOf([liveRow('busy', readyStatus({
      capacity: 4, occupied: 4, orphaned: 1,
      counts: { queued: 1, held: 0, dispatched: 0, unknown_remote: 0 },
    }))]));
    const cell = rowByColumn(lt, '提供方', 'busy')['名额'];
    expect(textOf(cell)).toContain('4/4');
    expect(textOf(cell)).toContain('排队 1');
    expect(textOf(cell)).toContain('1 个已退出');
    const tag = cell.querySelector('[data-tone="warning"]');
    expect(tag, '已退出应是 warning 色调的 Tag').toBeTruthy();
    expect(textOf(tag)).toBe('1 个已退出');
    const span = cell.querySelector('span[aria-label]');
    expect(span, '名额格应带 aria-label').toBeTruthy();
    expect((span as Element).getAttribute('aria-label'))
      .toBe('名额：已占 4 个，共 4 个；排队 1 个；其中 1 个的请求进程已退出');
  });

  it('没有 permits 或 permits 不合格或整份 status 为 null：名额格显示「—」', () => {
    const lt = liveTableOf(blockOf([
      liveRow('none', readyStatus()),
      liveRow('bad', readyStatus({ capacity: 4, occupied: 'x', orphaned: 0, counts: null })),
      liveRow('nullstatus', null),
    ]));
    expect(textOf(rowByColumn(lt, '提供方', 'none')['名额'])).toBe('—');
    expect(textOf(rowByColumn(lt, '提供方', 'bad')['名额'])).toBe('—');
    expect(textOf(rowByColumn(lt, '提供方', 'nullstatus')['名额'])).toBe('—');
  });

  it('整块没有按钮、没有 role=status、没有内联 style', () => {
    const container = blockOf([
      liveRow('busy', readyStatus({
        capacity: 4, occupied: 4, orphaned: 1,
        counts: { queued: 1, held: 0, dispatched: 0, unknown_remote: 0 },
      })),
    ]);
    expect(qa(container, 'button'), '区块里不放任何按钮').toEqual([]);
    expect(qa(container, '[role="status"]')).toEqual([]);
    expect(qa(container, '[style]')).toEqual([]);
  });
});

describe('T071 运行时页（桩模式）也带名额列', () => {
  it('#/runtimes 的 live 表是七列；桩没有 permits 时每格名额显示「—」；提供方档案表仍四列', async () => {
    window.location.hash = '#/runtimes';
    const mod: any = await import('../src/App');
    const App = mod.default ?? mod.App;
    expect(App, 'src/App.tsx 应导出 App').toBeTruthy();
    render(<App />);
    await settle();
    const frameEl = document.querySelector('[data-page-state]');
    expect(frameEl && frameEl.getAttribute('data-page-state'), '运行时页应到 data 态').toBe('data');
    const sec = qa(document, 'section').find((s) => {
      const id = s.getAttribute('aria-labelledby');
      return textOf(id ? document.getElementById(id) : null) === 'Quizs';
    });
    expect(sec, '应有「Quizs」区块').toBeTruthy();
    const root = sec as Element;
    const lt = root.querySelector('table[aria-label="Quizs live 套"]');
    expect(lt, '应有 live 表').toBeTruthy();
    expect(headsOf(lt as Element)).toEqual(['提供方', '来源', '状态', '名额', '证书到期', '档案有效期', '下一步']);
    const rows = rowsOf(lt as Element);
    expect(rows.length, '桩模式 live 表应有数据行').toBeGreaterThan(0);
    rows.forEach((r) => {
      expect(textOf(r['名额']), '桩夹具没有 permits，名额格显示「—」').toBe('—');
    });
    const pt = root.querySelector('table[aria-label="Quizs 提供方档案"]');
    expect(pt, '应有提供方档案表').toBeTruthy();
    expect(headsOf(pt as Element)).toEqual(['提供方', '模型', '思考档位', '计费']);
  });
});
"""

PROBE_SPECS = {
    "unit": (PROBE_UNIT, (QUIZSLOGIC_REL, API_REL)),
    "block": (PROBE_BLOCK, (QUIZSBLOCK_REL, QUIZSLOGIC_REL, API_REL)),
}
PROBE_ORDER = ("unit", "block")


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


# ---------------------------------------------------------------------------
# 会话级夹具：npm 流水线 + 探针（照 T043 门禁的写法）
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
        self.status_before = None
        self.status_after = None
        self.digests_before = {}
        self.digests_after = {}
        self.stopped_reason = ""
        self.probe_files = {}
        self.probe_skipped = {}
        self.gate_probe_left = None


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
    # 这台机器上线用的 QUIZS_* 不进 vitest 子进程（与 tests/conftest.py 的 no_ambient_quizs 同一口径）。
    for name in ("QUIZS_CMD", "QUIZS_LIVE_PLAN", "QUIZS_PROVIDER_PROFILE", "QUIZS_QUALIFICATION"):
        env.pop(name, None)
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


def t071_marker_present():
    """候选里纯函数文件是否已有 T071 的标记（livePermits）或区块已带名额列：没有就不起 npm。"""
    try:
        if "livePermits" in _read(REPO_ROOT / QUIZSLOGIC_REL):
            return True
        return "名额" in _read(REPO_ROOT / QUIZSBLOCK_REL)
    except OSError:
        return False


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = f"{WEB_REL}/package.json 不存在，未调用 npm"
        return pipe
    if not t071_marker_present():
        pipe.reason = ("候选里 runtimes-quizs-logic.ts 还没有 T071 的标记（livePermits）、区块也还没有名额列，"
                       "没有东西可测，未调用 npm；候选把名额列接上之后，流水线才会运行 npm ci、Vitest 与探针")
        return pipe
    npm = shutil.which("npm")
    node = shutil.which("node")
    if not npm or not node:
        pipe.reason = f"找不到 npm 或 node（shutil.which：npm={npm}，node={node}）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.status_before = git_status_set()
    pipe.digests_before = {name: file_digest(WEB / name) for name in WATCHED}

    def run_step(name, argv, label=None):
        remaining = deadline - time.monotonic()
        if remaining <= 5:
            pipe.stopped_reason = f"{label or name} 之前整体预算 {PIPELINE_BUDGET}s 已用完，未运行"
            return None
        timeout = min(STEP_CAPS[name], remaining)
        code, timed_out, out, seconds = run_capture(argv, WEB, timeout, env)
        step = Step(label or name, argv, code, timed_out, out, seconds)
        pipe.steps[label or name] = step
        return step

    probe_dir = WEB / "gate-probe"
    written = []
    try:
        # 依赖已在（执行端 Setup 装过）就不重装：省下的时间留给 Vitest 与探针。
        if (WEB / "node_modules" / "vitest").is_dir():
            pipe.steps["npm ci"] = Step("npm ci", [], 0, False, "node_modules 已在，未重装依赖", 0.0)
        else:
            ci = run_step("npm ci", [npm, "ci"])
            if ci is not None and ci.code != 0:
                run_step("npm ci --offline", [npm, "ci", "--offline"])
        ci_ok = any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0
                    for k in ("npm ci", "npm ci --offline"))
        if ci_ok:
            run_step("npm test", [npm, "test"])
            if pipe.steps.get("npm test") is not None and pipe.steps["npm test"].code == 0:
                uid = uuid.uuid4().hex[:12]
                for key in PROBE_ORDER:
                    missing = [rel for rel in PROBE_SPECS[key][1] if not (REPO_ROOT / rel).is_file()]
                    if missing:
                        pipe.probe_skipped[key] = f"探针 {key} 要用的文件不存在，未运行：{missing}"
                        continue
                    name = f"probe-{uid}-t071-{key}.test.tsx"
                    probe_dir.mkdir(exist_ok=True)
                    path = probe_dir / name
                    written.append(path)
                    path.write_text(PROBE_SPECS[key][0], encoding="utf-8", newline="\n")
                    pipe.probe_files[key] = name
                    run_step("probe", [npm, "test", "--", f"gate-probe/{name}"], label=f"probe:{key}")
        else:
            pipe.stopped_reason = "npm ci（含 --offline 兜底）失败，后续步骤未运行"
    finally:
        for path in written:
            try:
                path.unlink()
            except FileNotFoundError:
                pass
        try:
            probe_dir.rmdir()
        except OSError:
            pass
        pipe.gate_probe_left = probe_dir.exists()
        pipe.status_after = git_status_set()
        pipe.digests_after = {name: file_digest(WEB / name) for name in WATCHED}
    return pipe


def assert_step_ok(pipe, name):
    assert pipe.ran, pipe.reason
    step = pipe.steps.get(name)
    assert step is not None, f"{name} 未运行：{pipe.stopped_reason or '前置步骤失败'}"
    assert step.code == 0, (
        f"{name} 退出码 {step.code}{'（超时被杀）' if step.timed_out else ''}，用时 {step.seconds:.0f}s"
        f"{network_hint(step.out)}\n--- 输出尾部 ---\n{step.tail}")
    return step


def assert_probe_ok(pipe, key):
    """探针 key 在候选上全部通过：退出码 0、输出里有探针文件名、通过数不少于 it( 行数、没有失败跳过待办。"""
    assert pipe.ran, pipe.reason
    assert key not in pipe.probe_skipped, pipe.probe_skipped[key]
    step = assert_step_ok(pipe, f"probe:{key}")
    name = pipe.probe_files.get(key)
    assert name and name in step.out.replace("\\", "/"), \
        f"探针输出里没有探针文件名，可能没被 Vitest 选中：\n{step.tail}"
    want = probe_count(PROBE_SPECS[key][0])
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"


# ---------------------------------------------------------------------------
# P / D 系列：流水线断言
# ---------------------------------------------------------------------------

def test_p1_pipeline_steps_pass(pipeline):
    """P1 / D05、D07：npm 依赖（已在就跳过）、npm test（全绿，含执行端补过的前端测试）都退出 0；
    依赖文件一个字节没动；gate-probe/ 没有留下。"""
    assert any(pipeline.steps.get(k) is not None and pipeline.steps[k].code == 0
               for k in ("npm ci", "npm ci --offline")), \
        f"npm ci（含 --offline 兜底）未成功：{pipeline.stopped_reason or pipeline.reason}"
    step = assert_step_ok(pipeline, "npm test")
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m, f"npm test 输出里没有通过计数：\n{step.tail}"
    assert int(m.group(1)) > 0
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), \
        f"npm test 有失败、跳过或待办的用例：\n{step.tail}"
    assert pipeline.digests_before == pipeline.digests_after, \
        "npm 流水线不许改动 desktop/web/package.json 与 package-lock.json"
    assert not pipeline.gate_probe_left, "gate-probe/ 目录在探针后应清掉"


def test_p2_worktree_unchanged_by_pipeline(pipeline):
    """P2（守卫）：流水线与探针前后 git status 相同；gate-probe/ 没有留下。"""
    assert pipeline.ran, pipeline.reason
    assert pipeline.status_before is not None and pipeline.status_after is not None
    appeared = sorted(pipeline.status_after - pipeline.status_before)
    gone = sorted(pipeline.status_before - pipeline.status_after)
    assert not appeared and not gone, f"git status 前后不同：新增 {appeared[:20]}，消失 {gone[:20]}"


def test_d03_probe_unit(pipeline):
    """unit 探针 / D03：livePermits 对有名额无排队、有排队、有已退出、缺 permits、counts 为 null 与
    非整数兜底给出逐字的 usage/queued/orphaned/label。"""
    assert_probe_ok(pipeline, "unit")


def test_d04_probe_block(pipeline):
    """block 探针 / D04：七列表头、名额格 usage/排队 N/warning Tag「N 个已退出」、整格 aria-label
    等于 label 全文、没有 permits 显示「—」、整块没有按钮/role=status/内联 style、#/runtimes 桩模式
    整页也带名额列。"""
    assert_probe_ok(pipeline, "block")

