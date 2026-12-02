# -*- coding: utf-8 -*-
"""T092 战前门禁：日志检索的进度卡与 [取消]（路线图 A6 片 A）

（合同 t092-desktop-log-search-progress.v1，基线 4714b449——``searchLogs`` 只收三个参数、作业号不交给面板；
``logs-SearchPanel.tsx`` 没有进度卡与 [取消]；``SearchState`` 只有 idle / error / ok 三态。片 B（命中可点）属 T093，不在本门禁。）

被测对象（合同「Behavior contract」，文案、类名与写法照合同逐字）：

- 读取层 ``desktop/web/src/pages/readonly2/common-readers.ts``：``searchLogs(q, task, max, onJob?)``，句柄类型以
  ``import type { SearchJob } from './logs-SearchPanel'`` 引入；真实分支 201 之后恰好调一次 ``onJob({ cancel })``；``cancel`` 已绑定作业号，
  发 ``POST /api/v1/jobs/<id>/cancel``（id 走 encodeURIComponent(String(id))、正文 ``{}``、时限 30 秒）；200 兑现 true、其余状态兑现 false、
  拿不到回应 reject；不传 onJob 全程不发取消；取消不改轮询节奏。
- 面板 ``logs-SearchPanel.tsx``：导出 ``SearchJob``；``SearchLogsReader`` 加可选第 4 个参数；只在 ``liveClient() !== null`` 时传第 4 个参数；
  进度卡（``r2-search__progress``，逐字「检索中…」「已用 N 秒」，客户端计时 setInterval + Date.now()）在表单与结果区之间；
  [取消]（secondary / sm、逐字「取消」、点击后逐字「正在取消…」）的三种结局：true 作废本次请求并显示「已取消」，false / reject 照常等结果。
- 结果区 ``logs-SearchResults.tsx``：``{ kind: 'cancelled' }``，结果头下一行逐字「已取消」，没有 pre、没有按钮。
- 样式 ``logs-styles.css``：进度卡三个类的规则，只用令牌。
- 执行端的三份测试（合同第六步）：``live-readers.test.ts``、``readonly2-logs.test.tsx`` 只追加，``logs-search-progress.test.tsx`` 新增。

基线上这些记号都不在，所以失败落在「记号不在」「流水线没跑」这类断言上，不是收集失败：模块级只导入标准库，仓库文件的读取与
探针的运行都发生在用例函数里。

结构：

- 静态断言（``test_s*``，不用流水线）：读取层的签名、类型导入与取消闭包（S01）；面板的导出、读取函数类型、真实模式判据、
  进度卡类名、计时与 [取消] 的写法、禁字（S02）；结果区的 cancelled 态（S03）；样式与接线（S04）；三份包内测试（S05）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：两份 Vitest 探针落在 ``desktop/web/gate-probe/`` 下跑
  （读取层探针照 t059 的假客户端 + 假计时器，不挂组件；面板探针直接渲染 SearchPanel，经 setLiveClientForTests 注入假客户端）。
  依赖不在才跑 ``npm ci``；候选里没有本片的标记时不调 npm、不起 vitest。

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

READERS_REL = "desktop/web/src/pages/readonly2/common-readers.ts"
PANEL_REL = "desktop/web/src/pages/readonly2/logs-SearchPanel.tsx"
RESULTS_REL = "desktop/web/src/pages/readonly2/logs-SearchResults.tsx"
CSS_REL = "desktop/web/src/pages/readonly2/logs-styles.css"
READERS_TEST_REL = "desktop/web/tests/live-readers.test.ts"
LOGS_TEST_REL = "desktop/web/tests/readonly2-logs.test.tsx"
PROGRESS_TEST_REL = "desktop/web/tests/logs-search-progress.test.tsx"

# 合同：进度卡与 [取消] 的文案与类名（逐字；「…」是 U+2026）
SEARCHING = "检索中…"
ELAPSED = "已用"
ELAPSED_0 = ELAPSED + " 0 秒"
ELAPSED_1 = ELAPSED + " 1 秒"
ELAPSED_4 = ELAPSED + " 4 秒"
CANCEL = "取消"
CANCELLING = "正在取消…"
CANCELLED = "已取消"
CARD = "r2-search__progress"
CARD_TEXT = "r2-search__progress-text"
CARD_TIME = "r2-search__progress-time"

# 合同：取消请求的形状与读取层的固定文案（t059 钉住的句子，取消之后轮询照常收尾时交回）
CANCEL_PATH = "/api/v1/jobs/j1/cancel"
CANCEL_TIMEOUT = 30
MSG_CANCELLED = "ERROR: 检索作业已取消"

ASSUMPTIONS = (
    "「已取消」态与 error 态同形：按结果区的全部文字去掉空白后恰是「结果已取消」判（结果头加一行；没有说明行 NOTE、没有提示行、"
    "没有命中分组、没有计数）",
    "「每 1000 毫秒刷新一次」按假计时器推进 999 毫秒仍是「已用 0 秒」、满 1000 毫秒是「已用 1 秒」判；检索进行中恰一条计时器",
    "（setInterval 一条），检索结束与卸载后为 0",
    "「面板只在真实模式传第 4 个参数」由面板探针在两种情形下核对读取函数收到的实参个数（注入假客户端四个、注入 null 三个）；"
    "源码只查判据 liveClient() !== null 在，不钉条件表达式的写法",
    "「文件头注释与真实分支注释按新行为改写」不按文字钉（由终审看）",
    "流水线不跑整套测试（合同 V01、V02 由执行端跑并记录）：只跑本门禁的两份探针；G01 的 600 秒里预算压在 570 秒以内",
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


#: TS 注释剥离（与 t005–t091 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)
_CSS_COMMENT = re.compile(r"/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def strip_css_comments(text):
    return _CSS_COMMENT.sub("", text)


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
# readonly2-static 的禁字：进度卡与面板里都不许出现（role="status" 两种引号都认）
PANEL_FORBIDDEN = (
    (r"role\s*=\s*['\"]status['\"]", "role=\"status\""),
    (r"\bscrollIntoView\b", "scrollIntoView"),
    (r"\bmatchMedia\b", "matchMedia"),
    (r"\bResizeObserver\b", "ResizeObserver"),
    (r"\bIntersectionObserver\b", "IntersectionObserver"),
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


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_readers_source():
    """S01 / D01（源码层）：common-readers.ts 以 import type { SearchJob } from './logs-SearchPanel' 引入句柄类型（类型导入，
    不在这里导出 SearchJob）；searchLogs 的签名是 (q, task, max, onJob?: (job: SearchJob) => void)；代码里恰一处调用 onJob
    （真实分支 201 之后，调用次数与「不是 201 不调」由读取层探针核对）；取消经 client.postRaw 发 /api/v1/jobs/<id>/cancel
    （encodeURIComponent(String(id)) 拼路径）、正文 {}、时限 30。探针另核对 200 / 其余状态 / reject 的兑现。"""
    code = strip_ts_comments(need_file(READERS_REL))
    problems = []
    if re.search(r"import\s+type\s*\{\s*SearchJob\s*\}\s*from\s*['\"]\./logs-SearchPanel['\"]\s*;", code) is None:
        problems.append("应以 import type { SearchJob } from './logs-SearchPanel'; 引入句柄类型（类型导入，编译后擦除）")
    if re.search(r"\bexport\s+type\s+SearchJob\b", code):
        problems.append("SearchJob 应在 logs-SearchPanel.tsx 里导出，common-readers.ts 只引入（模块仍恰好两个 export 语句）")
    if re.search(r"export\s+function\s+searchLogs\s*\(\s*q\s*:\s*string\s*,\s*task\s*:\s*string\s*\|\s*null\s*,\s*max\s*:\s*number\s*,"
                 r"\s*onJob\s*\?\s*:\s*\(\s*job\s*:\s*SearchJob\s*\)\s*=>\s*void\s*\)", code) is None:
        problems.append("searchLogs 的签名应是 (q: string, task: string | null, max: number, onJob?: (job: SearchJob) => void)")
    calls = re.findall(r"\bonJob\s*(?:\?\.)?\(", code)
    if len(calls) != 1:
        problems.append(f"真实分支里应恰好一处调用 onJob（201 之后恰好调一次），实际 {len(calls)} 处")
    if re.search(r"['\"]/api/v1/jobs/['\"]\s*\+\s*encodeURIComponent\(String\(\s*\w+\s*\)\)\s*\+\s*['\"]/cancel['\"]", code) is None:
        problems.append("取消路径应按 '/api/v1/jobs/' + encodeURIComponent(String(id)) + '/cancel' 拼接（合同写法钉死）")
    if re.search(r"postRaw\s*<[^>]*>\s*\((?s:.*?)\{\s*\}\s*,\s*30\s*\)", code) is None:
        problems.append("取消应经 client.postRaw(路径, {}, 30) 发出：正文恰好 {}、时限 30 秒")
    problems += scan_forbidden(read_rel(READERS_REL), "common-readers.ts")
    fail_if(problems, "common-readers.ts（D01）")


def test_s02_panel_source():
    """S02 / D02–D04（源码层）：logs-SearchPanel.tsx 导出 export type SearchJob = { cancel: () => Promise<boolean> }；
    SearchLogsReader 加上可选的第 4 个参数 onJob?: (job: SearchJob) => void；从 ../../live/mode 运行时引入 liveClient，
    判据写 liveClient() !== null；进度卡三个类名与「检索中…」「已用」「正在取消…」在；计时用 setInterval( / clearInterval( /
    Date.now( / Math.floor(；[取消] 是 variant="secondary"、size="sm"；aria-keyshortcuts= 恰好一个；不出现 role=status、
    scrollIntoView、matchMedia、ResizeObserver、IntersectionObserver、内联 style、网络整词、井号十六进制、颜色函数。
    位置、文案的逐字形态、第 4 个参数的实参个数与取消的三种结局由面板探针在 DOM 上核对。"""
    text = need_file(PANEL_REL)
    code = strip_ts_comments(text)
    problems = []
    if re.search(r"export\s+type\s+SearchJob\s*=\s*\{\s*cancel\s*:\s*\(\s*\)\s*=>\s*Promise<boolean>\s*\}\s*;", code) is None:
        problems.append("logs-SearchPanel.tsx 应导出 export type SearchJob = { cancel: () => Promise<boolean> };（合同写法钉死）")
    if re.search(r"export\s+type\s+SearchLogsReader\s*=\s*\(\s*q\s*:\s*string\s*,\s*task\s*:\s*string\s*\|\s*null\s*,\s*max\s*:\s*number\s*,"
                 r"\s*onJob\s*\?\s*:\s*\(\s*job\s*:\s*SearchJob\s*\)\s*=>\s*void\s*\)\s*=>\s*Promise<Envelope<SearchData>>\s*;", code) is None:
        problems.append("SearchLogsReader 应是 (q: string, task: string | null, max: number, onJob?: (job: SearchJob) => void) => "
                        "Promise<Envelope<SearchData>>（可选的第 4 个参数）")
    if re.search(r"import\s*\{[^}]*\bliveClient\b[^}]*\}\s*from\s*['\"]\.\./\.\./live/mode['\"]", code) is None:
        problems.append("面板应从 '../../live/mode' 运行时引入 liveClient（与 secrets-entry.ts 同一口径）")
    if re.search(r"\bliveClient\s*\(\s*\)\s*!==\s*null", code) is None:
        problems.append("传第 4 个参数的判据应写 liveClient() !== null（与 common-readers 真实分支同一个信号）")
    for cls in (CARD, CARD_TEXT, CARD_TIME):
        if cls not in code:
            problems.append(f"进度卡的类名 {cls} 不在面板里")
    for word in (SEARCHING, ELAPSED, CANCELLING):
        if word not in code:
            problems.append(f"合同钉死的文案要逐字出现在面板里：{word}")
    for token in ("setInterval(", "clearInterval(", "Date.now(", "Math.floor("):
        if token not in code:
            problems.append(f"已用秒数的客户端计时应使用 {token}（合同写法钉死）")
    if re.search(r"variant\s*=\s*['\"]secondary['\"]", code) is None or re.search(r"size\s*=\s*['\"]sm['\"]", code) is None:
        problems.append("[取消] 按钮应是 variant=\"secondary\"、size=\"sm\"（用 components 的 Button）")
    if len(re.findall(r"aria-keyshortcuts\s*=", code)) != 1:
        problems.append("logs-SearchPanel.tsx 里 aria-keyshortcuts= 应恰好一个（检索框那个；[取消] 不许再加，t078 S09）")
    for pattern, label in PANEL_FORBIDDEN:
        if re.search(pattern, code):
            problems.append(f"logs-SearchPanel.tsx 不许出现 {label}（readonly2-static 的禁字）")
    problems += scan_forbidden(text, "logs-SearchPanel.tsx")
    fail_if(problems, "logs-SearchPanel.tsx（D02–D04）")


def test_s03_results_source():
    """S03 / D05（源码层）：logs-SearchResults.tsx 的 SearchState 增加 { kind: 'cancelled' }，结果区按这一态分支，
    逐字「已取消」在。渲染形状（结果头下一行、没有 pre、没有按钮）由面板探针在 DOM 上核对。"""
    code = strip_ts_comments(need_file(RESULTS_REL))
    problems = []
    if re.search(r"\|\s*\{\s*kind\s*:\s*['\"]cancelled['\"]\s*\}", code) is None:
        problems.append("SearchState 应增加成员 { kind: 'cancelled' }")
    if re.search(r"kind\s*===\s*['\"]cancelled['\"]", code) is None:
        problems.append("结果区应按 state.kind === 'cancelled' 分支渲染")
    if CANCELLED not in code:
        problems.append(f"结果区应有逐字「{CANCELLED}」")
    fail_if(problems, "logs-SearchResults.tsx（D05）")


def test_s04_styles_and_wiring():
    """S04 / D03（样式）：logs-styles.css 里进度卡三个类各有规则；这三个类的规则体里只用令牌（没有井号十六进制、颜色函数）；
    样式表被 logs-SearchPanel.tsx 引入（jsdom 不加载 CSS，没接进应用的样式写得再对也不生效）。"""
    css = strip_css_comments(read_rel(CSS_REL))
    problems = []
    for cls in (CARD, CARD_TEXT, CARD_TIME):
        m = re.search(r"\." + re.escape(cls) + r"\s*\{([^}]*)\}", css)
        if m is None:
            problems.append(f"logs-styles.css 应有 .{cls} {{ … }} 规则")
            continue
        body = m.group(1)
        if HEX_RE.search(body):
            problems.append(f".{cls} 的规则里出现井号十六进制（只用现有令牌）")
        if COLOR_FUNC_RE.search(body):
            problems.append(f".{cls} 的规则里出现颜色函数（只用现有令牌）")
    if re.search(r"import\s*['\"]\./logs-styles\.css['\"]\s*;", strip_ts_comments(read_rel(PANEL_REL))) is None:
        problems.append("logs-styles.css 应被 logs-SearchPanel.tsx 以 import './logs-styles.css' 引入")
    fail_if(problems, "logs-styles.css 的进度卡样式（D03）")


def test_s05_package_tests():
    """S05 / D08、合同第六步：执行端的三份测试在位——live-readers.test.ts 追加句柄与取消的用例（onJob、/cancel）；
    readonly2-logs.test.tsx 注入假客户端（setLiveClientForTests，用完复位）并覆盖「检索中…」「正在取消…」「已取消」，
    既有三参断言照旧；logs-search-progress.test.tsx（新）用假计时器与 StrictMode、断言「已用 1 秒」与计时器归零；
    三份都不用 skip / only / todo。"""
    readers_test = strip_ts_comments(read_rel(READERS_TEST_REL))
    problems = [f"live-readers.test.ts 追加的用例里看不到「{token}」" for token in ("onJob", "/cancel") if token not in readers_test]
    logs_test = strip_ts_comments(read_rel(LOGS_TEST_REL))
    problems += [f"readonly2-logs.test.tsx 里看不到「{token}」" for token in ("setLiveClientForTests", SEARCHING, CANCELLING, CANCELLED)
                 if token not in logs_test]
    if re.search(r"setLiveClientForTests\(\s*(?:undefined|null)\s*\)", logs_test) is None:
        problems.append("readonly2-logs.test.tsx 用完假客户端应复位：setLiveClientForTests(undefined)（写进 afterEach）")
    if "['logs[_ ]cat', null, 50]" not in logs_test:
        problems.append("readonly2-logs.test.tsx 的三参断言（['logs[_ ]cat', null, 50]）应照旧在（既有断言的期望值不改）")
    progress_test = strip_ts_comments(need_file(PROGRESS_TEST_REL))
    if re.search(r"^\s*it\(", progress_test, re.M) is None:
        problems.append(f"{PROGRESS_TEST_REL} 要有用例")
    problems += [f"{PROGRESS_TEST_REL} 里看不到「{token}」" for token in ("useFakeTimers", "StrictMode", "getTimerCount", ELAPSED_1)
                 if token not in progress_test]
    for label, text in ((READERS_TEST_REL, readers_test), (LOGS_TEST_REL, logs_test), (PROGRESS_TEST_REL, progress_test)):
        problems += [f"{label}：{p}" for p in _no_skip_marks(text)]
    fail_if(problems, "三份包内测试（合同第六步）")


# ---------------------------------------------------------------------------
# Vitest 探针一（读取层）：不挂组件，直接调 searchLogs + 注入假客户端（照 t059 门禁的探针）
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_READERS = {
    "@CANCEL_PATH@": _js(CANCEL_PATH),
    "@CANCEL_TIMEOUT@": str(CANCEL_TIMEOUT),
    "@MSG_CANCELLED@": _js(MSG_CANCELLED),
}

VITEST_PROBE_READERS = r'''// T092 门禁探针一（读取层）：searchLogs 的第 4 个参数——201 之后恰好调一次 onJob、句柄只有 cancel；
// cancel 发 POST /api/v1/jobs/<id>/cancel、正文 {}、时限 30；200 兑现 true、其余状态 false、拿不到回应 reject；
// 不传 onJob 全程不发取消；取消不改轮询。假客户端记请求，假计时器推进轮询。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchLogs } from '../src/pages/readonly2/common-readers';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

interface RawReply { status: number; body: unknown; }
interface Script { create?: RawReply | Error; cancels: Array<RawReply | Error>; polls: Array<RawReply | Error>; }
interface Handle { cancel: () => Promise<boolean>; }

const log = {
  postRaw: [] as Array<{ path: string; body: unknown; timeout?: number }>,
  getRaw: [] as Array<{ path: string }>,
};
let script: Script = { cancels: [], polls: [] };

function take(list: Array<RawReply | Error>): RawReply | Error | undefined {
  return list.length > 0 ? list.shift() : undefined;
}

function next(reply: RawReply | Error | undefined): Promise<RawReply> {
  if (reply instanceof Error) return Promise.reject(reply);
  return Promise.resolve(reply as RawReply);
}

function envelopeOf(messages: string[]): unknown {
  return { ok: false, exit_code: null, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}

function jobOf(state: string, envelope: unknown, id = 'j1'): unknown {
  return { id, kind: 'search', state, reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope };
}

// 假客户端写全四个方法：postRaw 按路径分脚本（/cancel 取消消脚本，其余是建作业），getRaw 走轮询脚本；get/post 不该被调。
const fakeClient = {
  get(): Promise<unknown> { return Promise.reject(new Error('不应调用 client.get')); },
  post(): Promise<unknown> { return Promise.reject(new Error('不应调用 client.post')); },
  postRaw(path: string, body: unknown, timeoutSeconds?: number): Promise<RawReply> {
    log.postRaw.push({ path, body, timeout: timeoutSeconds });
    return next(path.endsWith('/cancel') ? take(script.cancels) : script.create);
  },
  getRaw(path: string): Promise<RawReply> {
    log.getRaw.push({ path });
    return next(take(script.polls));
  },
};

async function drain(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

// 起检索、201 之后收句柄、调一次 cancel：返回兑现的结果（reject 记成 'rejected'）与取消请求的记录。
async function cancelOutcome(reply: RawReply | Error): Promise<{ outcome: unknown; request: unknown }> {
  const seen: Handle[] = [];
  script = { create: { status: 201, body: jobOf('running', null) }, cancels: [reply], polls: [] };
  searchLogs('q1', null, 5, (job) => { seen.push(job as Handle); });
  await drain();
  expect(seen.length, '201 之后恰好调一次 onJob').toBe(1);
  let outcome: unknown = 'unsettled';
  seen[0].cancel().then((v) => { outcome = v; }, () => { outcome = 'rejected'; });
  await drain();
  expect(log.postRaw.length, 'cancel 恰好发一次 postRaw').toBe(2);
  return { outcome, request: log.postRaw[1] };
}

beforeEach(() => {
  log.postRaw = [];
  log.getRaw = [];
  vi.useFakeTimers();
  setLiveClientForTests(fakeClient as unknown as LiveClient);
});

afterEach(() => {
  setLiveClientForTests(undefined);
  vi.useRealTimers();
});

describe('T092 searchLogs 的作业句柄', () => {
  it('201 之后恰好调一次 onJob；句柄里只有 cancel（不给裸作业号）；cancel 的请求逐字；200 兑现 true；取消之后轮询照常收尾', async () => {
    const seen: Array<Record<string, unknown>> = [];
    script = {
      create: { status: 201, body: jobOf('queued', null) },
      cancels: [{ status: 200, body: jobOf('cancelled', null) }],
      polls: [{ status: 200, body: jobOf('cancelled', null) }],
    };
    const pending = searchLogs('q1', null, 5, (job) => { seen.push(job as Record<string, unknown>); });
    await drain();
    expect(seen.length, '201 之后恰好调一次 onJob').toBe(1);
    expect(Object.keys(seen[0]), '句柄里只有 cancel').toEqual(['cancel']);
    expect(typeof seen[0]['cancel']).toBe('function');
    expect(log.postRaw.length, '拿到句柄时只发了建作业').toBe(1);
    expect(log.getRaw.length, '到 1000 毫秒之前不查询').toBe(0);
    let outcome: unknown = 'unsettled';
    (seen[0]['cancel'] as () => Promise<boolean>)().then((v) => { outcome = v; });
    expect(log.postRaw.length, '调 cancel 恰好发一次 postRaw').toBe(2);
    expect(log.postRaw[1]).toEqual({ path: @CANCEL_PATH@, body: {}, timeout: @CANCEL_TIMEOUT@ });
    await drain();
    expect(outcome, '200 兑现 true').toBe(true);
    expect(log.getRaw.length, '取消不改轮询节奏：仍到 1000 毫秒才首查').toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(log.getRaw.length, '取消之后下一次查询照常发出').toBe(1);
    expect(log.getRaw[0].path).toBe('/api/v1/jobs/j1');
    const env = (await pending) as { ok: boolean; messages: string[] };
    expect(env.ok, '作业落 cancelled 且没有信封：交回固定文案的报错信封').toBe(false);
    expect(env.messages).toEqual([@MSG_CANCELLED@]);
    expect(vi.getTimerCount(), '终态之后不再排计时器').toBe(0);
    expect(log.postRaw.filter((r) => r.path.endsWith('/cancel')).length, '全程只发一次取消').toBe(1);
  });

  it('409（作业已经结束）与 500：cancel 兑现 false；请求形状相同', async () => {
    for (const status of [409, 500]) {
      log.postRaw = [];
      const out = await cancelOutcome({ status, body: jobOf('succeeded', null) });
      expect(out.request, String(status)).toEqual({ path: @CANCEL_PATH@, body: {}, timeout: @CANCEL_TIMEOUT@ });
      expect(out.outcome, `${status} 兑现 false`).toBe(false);
    }
  });

  it('拿不到回应（postRaw reject）：cancel reject（不吞、不改写成 false）', async () => {
    const out = await cancelOutcome(new Error('网络断了'));
    expect(out.request).toEqual({ path: @CANCEL_PATH@, body: {}, timeout: @CANCEL_TIMEOUT@ });
    expect(out.outcome, 'reject').toBe('rejected');
  });

  it('建作业不是 201：不调 onJob，也不发取消', async () => {
    const seen: unknown[] = [];
    script = { create: { status: 503, body: envelopeOf(['ERROR: 作业表已满']) }, cancels: [], polls: [] };
    const env = (await searchLogs('q1', null, 5, (job) => { seen.push(job); })) as { ok: boolean };
    expect(env.ok).toBe(false);
    expect(seen.length, '不是 201 不调 onJob').toBe(0);
    expect(log.postRaw.length).toBe(1);
    expect(log.getRaw.length).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('夹具分支（liveClient 为 null）永远不调 onJob', async () => {
    setLiveClientForTests(null);
    const seen: unknown[] = [];
    await searchLogs('q1', null, 5, (job) => { seen.push(job); });
    expect(seen.length).toBe(0);
    expect(log.postRaw.length).toBe(0);
  });

  it('不传第 4 个参数：全程不发取消（postRaw 恰好一次），轮询照旧', async () => {
    const kernel = {
      ok: true, exit_code: 0, data: { matches: [], truncated: false, skipped_links: 0, skipped_large: 0 },
      output: [], messages: [], command: ['logs', 'search', 'q1', '--max', '5'], elapsed_ms: 1,
    };
    script = { create: { status: 201, body: jobOf('running', null) }, cancels: [], polls: [{ status: 200, body: jobOf('succeeded', kernel) }] };
    const pending = searchLogs('q1', null, 5);
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual(kernel);
    expect(log.postRaw.length, '只有建作业那一次').toBe(1);
    expect(log.postRaw[0].path).toBe('/api/v1/jobs');
    expect(vi.getTimerCount()).toBe(0);
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二（面板）：直接渲染 SearchPanel，读取函数是假函数；真实模式靠 setLiveClientForTests 注入假客户端
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_PANEL = {
    "@SEARCHING@": _js(SEARCHING),
    "@ELAPSED_0@": _js(ELAPSED_0),
    "@ELAPSED_1@": _js(ELAPSED_1),
    "@ELAPSED_4@": _js(ELAPSED_4),
    "@CANCEL@": _js(CANCEL),
    "@CANCELLING@": _js(CANCELLING),
    "@CANCELLED@": _js(CANCELLED),
}

VITEST_PROBE_PANEL = r'''// T092 门禁探针二（面板）：进度卡、已用秒数、[取消] 的三种结局；只在真实模式传第 4 个参数。
// 直接渲染 SearchPanel：读取函数是假函数（记实参、由用例兑现，句柄由用例经第 4 个参数交给面板）；
// 真实模式靠 setLiveClientForTests 注入假客户端；假计时器推进秒数。
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SearchPanel } from '../src/pages/readonly2/logs-SearchPanel';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

interface Call { args: unknown[]; resolve: (v: unknown) => void; }
interface Handle { cancel: () => Promise<boolean>; }

const calls: Call[] = [];
const reader = (...args: unknown[]) => new Promise<unknown>((resolve) => { calls.push({ args, resolve }); });

const USAGE = {
  executor: {
    attempts: [],
    counts: { known: 0, partial: 0, unknown: 0 },
    skipped_links: 0,
    totals: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
    by_model: [],
  },
  planner: null,
} as never;

const RESULT = {
  matches: [{ task: 'ta', attempt: 'attempt-001', path: 'a/x.md', line: 3, text: 'first hit' }],
  truncated: false,
  skipped_links: 0,
  skipped_large: 0,
};
const ok = (data: unknown) => ({ ok: true, exit_code: 0, data, output: [], messages: [], command: ['logs', 'search', 'q1'], elapsed_ms: 0 });
// 被取消的那次请求迟到时读取层交回的报错信封（作业落 cancelled、没有信封）
const cancelledEnvelope = { ok: false, exit_code: null, data: null, output: [], messages: ['ERROR: 检索作业已取消'], command: ['logs', 'search', 'q1'], elapsed_ms: 0 };

// 面板只用 liveClient() 判模式，不发请求；四个方法写全是为了合 LiveClient 的形状。
const fakeClient = { get: vi.fn(), post: vi.fn(), getRaw: vi.fn(), postRaw: vi.fn() } as unknown as LiveClient;

const text = (el: Element | null | undefined) => ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
const root = () => document.querySelector('.r2-search') as HTMLElement;
const results = () => root().querySelector('.r2-results') as HTMLElement;
const form = () => root().querySelector('form') as HTMLFormElement;
const qBox = () => form().querySelector('input:not([type="number"])') as HTMLInputElement;
const submitBtn = () => form().querySelector('button[type="submit"]') as HTMLButtonElement;
const card = () => root().querySelector('.r2-search__progress') as HTMLElement | null;
const cardText = () => text(card()?.querySelector('.r2-search__progress-text'));
const cardTime = () => text(card()?.querySelector('.r2-search__progress-time'));
const cancelBtn = () => Array.from(root().querySelectorAll('button'))
  .find((b) => text(b) === @CANCEL@ || text(b) === @CANCELLING@) as HTMLButtonElement | undefined;
const last = () => calls[calls.length - 1];

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
async function submit(q: string) {
  fireEvent.change(qBox(), { target: { value: q } });
  fireEvent.submit(form());
  await settle();
}
// 读取函数把句柄交给面板（真实模式里是 201 之后调 onJob）
function handOver(cancel: () => Promise<boolean>): void {
  expect(calls.length).toBeGreaterThan(0);
  const onJob = last().args[3] as ((job: Handle) => void) | undefined;
  expect(typeof onJob, '真实模式下读取函数应收到第 4 个参数').toBe('function');
  act(() => { onJob!({ cancel }); });
}
function mountPanel(strict = false) {
  const panel = <SearchPanel usage={USAGE} searchLogs={reader as never} />;
  return strict ? render(<StrictMode>{panel}</StrictMode>) : render(panel);
}

beforeEach(() => {
  calls.length = 0;
  vi.useFakeTimers();
  setLiveClientForTests(fakeClient);
});

afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  vi.useRealTimers();
});

describe('T092 面板：进度卡与 [取消]', () => {
  it('真实模式：读取函数收到第 4 个参数；进度卡在表单与结果区之间，逐字「检索中…」「已用 0 秒」，每 1000 毫秒涨一秒；拿到句柄之前没有 [取消]；检索结束后卡消失、计时器清掉', async () => {
    mountPanel();
    await submit('q1');
    expect(calls.length).toBe(1);
    expect(calls[0].args.slice(0, 3)).toEqual(['q1', null, 50]);
    expect(calls[0].args.length, '真实模式（liveClient() 不为 null）下传第 4 个参数').toBe(4);
    expect(typeof calls[0].args[3]).toBe('function');
    expect(card(), '检索进行中出现进度卡').not.toBeNull();
    expect(cardText()).toBe(@SEARCHING@);
    expect(cardTime()).toBe(@ELAPSED_0@);
    expect(form().nextElementSibling, '进度卡在 <form> 之后').toBe(card());
    expect(card()!.nextElementSibling, '进度卡在结果区之前').toBe(results());
    expect(card()!.querySelector('pre'), '进度卡里不许有 pre').toBeNull();
    expect(root().querySelector('[role="status"]')).toBeNull();
    expect(cancelBtn(), '拿到作业句柄之前没有 [取消]').toBeUndefined();
    expect(vi.getTimerCount(), '进行中恰一条计时器').toBe(1);
    await tick(999);
    expect(cardTime(), '999 毫秒时还不满一秒').toBe(@ELAPSED_0@);
    await tick(1);
    expect(cardTime()).toBe(@ELAPSED_1@);
    await tick(3000);
    expect(cardTime()).toBe(@ELAPSED_4@);
    await act(async () => { last().resolve(ok(RESULT)); });
    expect(card(), '检索结束后进度卡消失').toBeNull();
    expect(vi.getTimerCount(), '检索结束后计时器清掉').toBe(0);
    expect(text(results().querySelector('.r2-results__count'))).toBe('1 条 · 上限 50');
    expect(cancelBtn()).toBeUndefined();
  });

  it('拿到句柄后出现 [取消]（逐字「取消」、secondary/sm、不带 aria-keyshortcuts）；点击后逐字「正在取消…」；兑现 true：作废本次请求、面板复位、结果区逐字「已取消」，迟到的结果不显示', async () => {
    mountPanel();
    await submit('q1');
    let settleCancel!: (v: boolean) => void;
    const cancel = vi.fn(() => new Promise<boolean>((r) => { settleCancel = r; }));
    handOver(cancel);
    const btn = cancelBtn();
    expect(btn, '拿到句柄后出现 [取消]').toBeDefined();
    expect(text(btn)).toBe(@CANCEL@);
    expect(btn!.dataset['variant']).toBe('secondary');
    expect(btn!.dataset['size']).toBe('sm');
    expect(btn!.getAttribute('aria-keyshortcuts')).toBeNull();
    expect(card()!.contains(btn), '[取消] 在进度卡里').toBe(true);
    fireEvent.click(btn!);
    await settle();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel.mock.calls[0].length, '调 job.cancel() 不带参数').toBe(0);
    const busy = cancelBtn();
    expect(busy, '等取消回应时按钮仍在').toBeDefined();
    expect(text(busy)).toBe(@CANCELLING@);
    expect(busy!.getAttribute('aria-busy')).toBe('true');
    expect(card(), '等取消回应时进度卡照旧').not.toBeNull();
    await act(async () => { settleCancel(true); });
    expect(card(), '取消成功后进度卡消失').toBeNull();
    expect(vi.getTimerCount(), '取消成功后计时器清掉').toBe(0);
    expect(text(submitBtn())).toBe('检索');
    expect(submitBtn().disabled).toBe(false);
    expect(submitBtn().getAttribute('aria-busy')).toBeNull();
    expect(text(results()).replace(/\s+/g, ''), '结果区只有结果头与一行「已取消」').toBe('结果' + @CANCELLED@);
    expect(results().querySelector('pre')).toBeNull();
    expect(results().querySelector('button')).toBeNull();
    expect(root().querySelector('.r2-search__error')).toBeNull();
    expect(cancelBtn()).toBeUndefined();
    // 被取消的那次请求迟到的结果不显示（界面只显示「已取消」）
    await act(async () => { last().resolve(cancelledEnvelope); });
    expect(text(root())).not.toContain('ERROR: 检索作业已取消');
    expect(text(results()).replace(/\s+/g, '')).toBe('结果' + @CANCELLED@);
    expect(card()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('兑现 false（409）与 reject：按钮退出 loading、句柄保留、照常等检索结果；秒数继续走；不显示错误块与「已取消」', async () => {
    for (const outcome of ['false', 'reject'] as const) {
      cleanup();
      calls.length = 0;
      mountPanel();
      await submit('q1');
      let settleCancel!: (v: boolean) => void;
      let failCancel!: (e: unknown) => void;
      const cancel = vi.fn(() => new Promise<boolean>((res, rej) => { settleCancel = res; failCancel = rej; }));
      handOver(cancel);
      fireEvent.click(cancelBtn()!);
      await settle();
      expect(text(cancelBtn()), `${outcome}：点击后先转圈`).toBe(@CANCELLING@);
      await act(async () => { if (outcome === 'false') settleCancel(false); else failCancel(new Error('网络断了')); });
      await settle();
      const again = cancelBtn();
      expect(again, `${outcome}：按钮仍在（句柄保留）`).toBeDefined();
      expect(text(again)).toBe(@CANCEL@);
      expect(again!.getAttribute('aria-busy')).toBeNull();
      expect(again!.disabled).toBe(false);
      expect(card(), '进度卡照旧').not.toBeNull();
      await tick(1000);
      expect(cardTime(), '秒数继续走').toBe(@ELAPSED_1@);
      expect(text(root())).not.toContain(@CANCELLED@);
      expect(root().querySelector('.r2-search__error')).toBeNull();
      await act(async () => { last().resolve(ok(RESULT)); });
      expect(text(results().querySelector('.r2-results__count'))).toBe('1 条 · 上限 50');
      expect(text(root())).not.toContain(@CANCELLED@);
      expect(root().querySelector('.r2-search__error')).toBeNull();
      expect(card()).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      expect(cancel).toHaveBeenCalledTimes(1);
    }
  });

  it('夹具/离线模式（liveClient 为 null）：读取函数只收到三个参数；有进度卡、没有 [取消]', async () => {
    setLiveClientForTests(null);
    mountPanel();
    await submit('q1');
    expect(calls.length).toBe(1);
    expect(calls[0].args, '只传三个参数').toEqual(['q1', null, 50]);
    expect(card()).not.toBeNull();
    expect(cardText()).toBe(@SEARCHING@);
    expect(cardTime()).toBe(@ELAPSED_0@);
    expect(cancelBtn(), '夹具模式没有 [取消]').toBeUndefined();
    await act(async () => { last().resolve(ok(RESULT)); });
    expect(card()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('卸载：计时器清掉，卸载后不再涨秒数、回应到达不抛错', async () => {
    const out = mountPanel();
    await submit('q1');
    handOver(vi.fn(() => new Promise<boolean>(() => {})));
    expect(vi.getTimerCount()).toBe(1);
    out.unmount();
    expect(vi.getTimerCount(), '卸载时清计时器').toBe(0);
    await tick(5000);
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { last().resolve(ok(RESULT)); });
    expect(document.querySelector('.r2-search')).toBeNull();
  });

  it('StrictMode：计时与句柄回调照旧——读取函数只调一次、恰一条计时器、[取消] 出现、取消后显示「已取消」', async () => {
    mountPanel(true);
    await submit('q1');
    expect(calls.length, '读取函数只调一次').toBe(1);
    expect(calls[0].args.length).toBe(4);
    expect(cardTime()).toBe(@ELAPSED_0@);
    expect(vi.getTimerCount(), 'StrictMode 下恰一条计时器').toBe(1);
    await tick(1000);
    expect(cardTime()).toBe(@ELAPSED_1@);
    handOver(vi.fn(() => Promise.resolve(true)));
    expect(text(cancelBtn())).toBe(@CANCEL@);
    fireEvent.click(cancelBtn()!);
    await settle();
    await settle();
    expect(text(results()).replace(/\s+/g, '')).toBe('结果' + @CANCELLED@);
    expect(vi.getTimerCount()).toBe(0);
  });
});
'''

# ---------------------------------------------------------------------------
# 流水线：两份前端探针落在 desktop/web/gate-probe/ 下跑（合 vite.config.ts 的 test.include）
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
    (READERS_REL, "SearchJob"),
    (PANEL_REL, CARD),
    (RESULTS_REL, "cancelled"),
)


def t092_marker_present():
    marks = {}
    for rel, token in MARKS:
        path = REPO_ROOT / rel
        marks[rel] = path.is_file() and token in strip_ts_comments(_read(path))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")

# G01 的超时是 600s：夹具总预算压在 570s 以内
PIPELINE_BUDGET = 570
STEP_CAPS = {"npm ci": 200, "npm ci --offline": 200, "probe": 180}

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀）
PROBES = {
    "readers": ("VITEST_PROBE_READERS", PROBE_FILL_READERS, ".test.ts"),
    "panel": ("VITEST_PROBE_PANEL", PROBE_FILL_PANEL, ".test.tsx"),
}


def probe_source(key):
    """探针源码（合同文案占位已换成 JSON 字面量）。"""
    source_name, fill, _ = PROBES[key]
    source = globals()[source_name]
    for mark, value in fill.items():
        source = source.replace(mark, value)
    assert not re.search(r"@[A-Z_0-9]+@", source), f"探针 {key} 里还有没替换的占位"
    return source


def _write_and_run(pipe, key, argv, cwd, env, deadline, *paths):
    """把探针落到 paths（写完就跑，finally 里删），结果记进 pipe.steps[f"probe:{key}"]。"""
    remaining = deadline - time.monotonic()
    if remaining <= 5:
        pipe.skipped[key] = f"整体预算 {PIPELINE_BUDGET}s 已用完，探针 {key} 未运行"
        return
    for path in paths:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(probe_source(key), encoding="utf-8", newline="\n")
    pipe.probe_files[key] = paths[0].name
    try:
        code, timed_out, out, seconds = run_capture(argv, cwd, min(STEP_CAPS["probe"], remaining), env)
        pipe.steps[f"probe:{key}"] = Step(f"probe:{key}", argv, code, timed_out, out, seconds)
    finally:
        for path in paths:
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
                pipe.skipped["readers"] = pipe.skipped["panel"] = f"整体预算 {PIPELINE_BUDGET}s 已用完，{label} 未运行"
                return
            code, timed_out, out, seconds = run_capture(argv, WEB, min(STEP_CAPS[label], remaining), env)
            pipe.steps[label] = Step(label, argv, code, timed_out, out, seconds)
            if code == 0:
                break
    if not any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0 for k in ("npm ci", "npm ci --offline")):
        for key in PROBES:
            pipe.skipped[key] = "npm ci（含 --offline 兜底）失败，探针未运行"
        return
    probe_dir = WEB / "gate-probe"
    for key in PROBES:
        suffix = PROBES[key][2]
        name = f"probe-{uuid.uuid4().hex[:12]}-t092-{key}{suffix}"
        _write_and_run(pipe, key, [npm, "test", "--", f"gate-probe/{name}"], WEB, env, deadline, probe_dir / name)
    try:
        probe_dir.rmdir()
    except OSError:
        pass
    if probe_dir.exists():
        pipe.leftovers.append(str(probe_dir))


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未起 vitest"
        return pipe
    present, marks = t092_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T092 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 common-readers.ts 的 SearchJob 引入、logs-SearchPanel.tsx 的进度卡与 logs-SearchResults.tsx 的 "
                       "cancelled 态都放进去之后，流水线才会运行读取层探针与面板探针")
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
    pipe.watched_before = {name: file_digest(WEB / name) for name in WATCHED}
    try:
        _run_web_probes(pipe, npm, env, deadline)
    finally:
        pipe.status_after = git_status_set()
        pipe.watched_after = {name: file_digest(WEB / name) for name in WATCHED}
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
    """Q1 / V01 的机械判据：依赖在位（不在就 npm ci，含 --offline 兜底）之后两份探针都跑了；
    依赖文件一个字节没动；探针文件与 gate-probe/ 没有留下。"""
    assert pipeline.ran, pipeline.reason
    for label, step in pipeline.steps.items():
        if label.startswith("npm ci"):
            assert step.code == 0, f"{label} 退出码 {step.code}：{step.tail}"
    assert pipeline.watched_before == pipeline.watched_after, "流水线不许改动 desktop/web/package.json 与 package-lock.json"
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


def test_d01_readers_probe(pipeline):
    """D01 / 合同「作业句柄怎样交给界面」：读取层探针——201 之后恰好调一次 onJob、句柄只有 cancel；cancel 的请求逐字是
    { path: '/api/v1/jobs/j1/cancel', body: {}, timeout: 30 }；200 兑现 true、409 与 500 兑现 false、postRaw reject 时 cancel reject；
    建作业不是 201 不调 onJob；夹具分支永远不调 onJob；不传第 4 个参数全程不发取消；取消之后轮询照常收尾（固定文案的报错信封）。"""
    assert_probe_ok(pipeline, "readers")


def test_d02_panel_probe(pipeline):
    """D02–D05 / 合同「面板什么时候把第 4 个参数传出去」「进度卡」「[取消] 按钮」「已取消态」：面板探针——真实模式传第 4 个参数、
    夹具模式只传三个；进度卡在表单与结果区之间、逐字「检索中…」「已用 0 秒」、每 1000 毫秒涨一秒、没有 pre 与 role=status；
    拿到句柄之前没有 [取消]，拿到后出现（逐字「取消」、secondary/sm、不带 aria-keyshortcuts），点击后逐字「正在取消…」；
    兑现 true：作废本次请求、面板复位、结果区只有「结果」与「已取消」、迟到的结果不显示；兑现 false 与 reject：照常等结果、秒数继续走、
    不显示错误块与「已取消」；卸载清计时器、卸载后回应不抛错；StrictMode 下照旧。"""
    assert_probe_ok(pipeline, "panel")

