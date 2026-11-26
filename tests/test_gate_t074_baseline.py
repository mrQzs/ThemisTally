"""T074 战前门禁：运行中的实时性——事件页签跟随、Tab 栏计数随推送更新、窗口回到前台刷新
（合同 t074-desktop-live-follow.v8，基线 313b4758——api.ts 没有 followFile、src/live/fileFollow.ts 不存在、
tab-Events 只走桩模拟、App 的计数只在切路由时读、PageFrame 没有焦点监听）。

被测对象（合同「Behavior contract」）：

- B2 ``desktop/web/src/api.ts``：``followFile`` 的签名、真实分支（getRaw、路径、follow:'1'、时限 60）、
  夹具分支回 400、全文（连注释）不出现 T040 的 S03 禁掉的那串状态码、``readFile`` 与文件头不动。
- B3 ``desktop/web/src/live/fileFollow.ts``：``startFileFollow`` 与 ``pollDelayMs``／``retryDelayMs``／``keepRecent``
  的规则 1–10。
- B4 ``desktop/web/src/pages/tasks/tab-Events.tsx``：真实模式 ``FollowEvents`` 自己长、离开运行中即停并补读一次、
  最终失败的文案；桩模式 ``PagedEvents`` 不变。
- B5 ``desktop/web/src/pages/tasks/common-FileReader.tsx`` 的 ``ReadErrorNote``：合成信封不写「命令（…）返回退出码」。
- B6 ``desktop/web/src/App.tsx``：计数随推送更新，旧的 ``getStatus`` 响应不覆盖新计数，夹具模式不建流。
- B7 ``desktop/web/src/shell/PageFrame.tsx``：focus／visibilitychange 各读一次、5 秒冷却、在读不读、模态框不读、
  隐藏不读、卸载后不读、失败保留旧数据。

基线上这些都不存在，所以失败落在「文件不存在／记号不在」与「流水线没跑」这类断言上，不是收集失败：
模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。
前端流水线（npm 依赖、Vitest、探针）放在 ``pipeline`` 会话级夹具里：全量 pytest 默认跳过用到它的用例
（点名运行本文件才跑）；候选里还没有本片的标记时夹具不调 npm（照 T066 门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：S01 api.ts；S02 fileFollow.ts；S03 tab-Events.tsx；S04 ReadErrorNote；
  S05 App.tsx；S06 PageFrame.tsx；S07 执行端四份新测试在位且干净。
- 流水线断言（``test_q*``／``test_d*``）：npm test 全绿、依赖文件不动；五份 Vitest 探针——
  ``filefollow``（跟随链规则 1–10）、``api``（followFile 的查询形状）、``events``（事件页签）、
  ``counts``（Tab 栏计数）、``focus``（回到前台刷新）。

行为面的断言只钉合同写明的部分；合同没写清的（空页时 onPage 调不调、计数相同是否换引用、
``poll_after_ms`` 为 Infinity 时取哪个值）不写断言，列在交付信「下游须知」里。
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

API_REL = "desktop/web/src/api.ts"
FOLLOW_REL = "desktop/web/src/live/fileFollow.ts"
EVENTS_REL = "desktop/web/src/pages/tasks/tab-Events.tsx"
FILE_READER_REL = "desktop/web/src/pages/tasks/common-FileReader.tsx"
APP_REL = "desktop/web/src/App.tsx"
FRAME_REL = "desktop/web/src/shell/PageFrame.tsx"
MODE_REL = "desktop/web/src/live/mode.ts"
EVENTSTREAM_REL = "desktop/web/src/live/events.ts"
TESTS_REL = "desktop/web/tests"

EXECUTOR_TESTS = ("live-file-follow.test.ts", "live-events-tab.test.tsx",
                  "live-tab-counts.test.tsx", "live-focus-refresh.test.tsx")

# 合同逐字写死的字符串
FOLLOW_SIG = ("export function followFile(task: string, attempt: string, path: string, cursor?: string, "
              "follow: boolean = true): Promise<HttpReply<FileData>>")
ENDED_REASON = "attempt 已结束，没有新事件"
STOPPED_REASON = "跟随已停止：连续 5 次没能读到 events.jsonl"
TRIMMED_TITLE = "events.jsonl（只留最近约 2 MB）"
NOTE_PLAIN = "内核报错如下（纯文本，已脱敏）："
FRAME_KEEPS = ("keepStale", "data-stale", "可能已过期", "重新连接", "接入本机服务后可用", "返回退出码",
               "typeof actions === 'function' ? actions(reload) : actions")

# ---------------------------------------------------------------------------

_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_TS_COMMENT = re.compile(r"(?<![:'\"]`)//[^\n]*|/\*.*?\*/", re.S)


def _norm(text):
    return text.replace("\r\n", "\n")


def _read(path):
    return _norm(Path(path).read_text(encoding="utf-8"))


def read_rel(rel):
    return _read(REPO_ROOT / rel)


def need_file(rel):
    """断言仓库里的文件存在。基线上到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return rel


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _squash(text):
    """去掉全部空白后的文本。"""
    return re.sub(r"\s+", "", text)


def _flat(text):
    """去空白、单引号当双引号：逐字片段的比对形。"""
    return _squash(text.replace("'", '"'))


def _decl(text, token):
    """从 token 起（含）到下一条顶层声明止的一段；找不到给空串。"""
    at = text.find(token)
    if at < 0:
        return ""
    ends = [i for i in (text.find(mark, at + len(token)) for mark in ("\nexport ", "\nfunction ", "\nconst ")) if i >= 0]
    return text[at:min(ends) if ends else len(text)]


def _interface_body(text, name):
    """export interface <name> { … } 的大括号里那一截（找不到给空串）。"""
    m = re.search(r"export\s+interface\s+" + re.escape(name) + r"\s*\{", text)
    if not m:
        return ""
    end = text.find("\n}", m.end())
    return text[m.end():end if end >= 0 else len(text)]


def fail_if(problems, title):
    assert not problems, title + "：\n" + "\n".join(f"- {p}" for p in problems[:40])


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_api_follow_file():
    """S01 / D03、D09（合同 B2）：api.ts 导出 followFile（签名逐字，空白不敏感）；真实分支走
    client.getRaw<FileData>、路径 /api/v1/attempts/<task>/<attempt>/file、查询带 follow:'1'、时限 60；
    夹具分支回 400、全文（连注释）不出现「501」（与 T040 的 S03 同口径）；FileData 类型一字不改（合同 B11）；
    readFile 的查询与文件头「14 个读函数」不动。"""
    need_file(API_REL)
    text = read_rel(API_REL)
    code = strip_ts_comments(text)
    problems = []
    if _flat(FOLLOW_SIG) not in _flat(code):
        problems.append("api.ts 应导出（签名逐字）：" + FOLLOW_SIG)
    body = _flat(_decl(code, "export function followFile("))
    if not re.search(r"getRaw<FileData>\(`/api/v1/attempts/\$\{encodeURIComponent\(task\)\}/"
                     r"\$\{encodeURIComponent\(attempt\)\}/file`,[A-Za-z_$][\w$]*,60\)", body):
        problems.append("followFile 的真实分支应是 client.getRaw<FileData>(`/api/v1/attempts/"
                        "${encodeURIComponent(task)}/${encodeURIComponent(attempt)}/file`, <查询>, 60)")
    if not re.search(r"follow\s*[:=]\s*['\"]1['\"]", body):
        problems.append("followFile 为真时查询里应带 follow: '1'")
    if not re.search(r"status:400(?!\d)", body):
        problems.append("followFile 的夹具分支应返回 { status: 400, body: <缺数据信封> }（合同 B2）")
    if "501" in text:
        problems.append("api.ts 全文（连注释）不该出现「501」：T040 的 S03 逐字扫这个文件，夹具分支按合同 B2 回 400")
    if _flat("export type FileData = typeof fileReportJson | typeof fileEventsJson;") not in _flat(code):
        problems.append("api.ts 的 FileData 类型应一字不改（合同 B11：跟随页的形状在 fileFollow.ts 里另立局部类型）")
    read = _flat(_decl(code, "export function readFile("))
    for piece in ("client.get<FileData>(url,query,60)", "{path}", "query.cursor=cursor"):
        if piece not in read:
            problems.append(f"readFile 应原样保留片段「{piece}」")
    if "follow" in read:
        problems.append("readFile 的查询不该出现 follow")
    if "14 个读函数" not in text[:800]:
        problems.append("api.ts 文件头应仍写「14 个读函数」（本片不改）")
    fail_if(problems, "api.ts 的 followFile（S01）")


def test_s02_file_follow_module():
    """S02 / D01、D02（合同 B3）：src/live/fileFollow.ts 在位，导出 startFileFollow 与三个纯函数；
    不依赖 React、不引 pages/tasks 下的文件；连注释都不出现网络接口名（read 由调用方注入）。"""
    need_file(FOLLOW_REL)
    text = read_rel(FOLLOW_REL)
    code = strip_ts_comments(text)
    problems = []
    for name in ("startFileFollow", "pollDelayMs", "retryDelayMs", "keepRecent"):
        if not re.search(r"export\s+(?:function|const)\s+" + name + r"\b", code):
            problems.append(f"fileFollow.ts 应导出 {name}")
    for name in ("setTimer", "clearTimer", "readNow", "finish", "loadMore", "stop", "onReset", "onFailure", "onPage"):
        if not re.search(r"(?<![\w$])" + name + r"(?![\w$])", code):
            problems.append(f"fileFollow.ts 里应有 {name}（合同 B3 的入参与返回值）")
    if re.search(r"from\s+['\"]react['\"]", code):
        problems.append("fileFollow.ts 不依赖 React")
    if re.search(r"pages/", code):
        problems.append("fileFollow.ts 不引 pages/tasks 下的文件")
    for pattern in (r"(?<![A-Za-z_$])fetch\s*\(", r"\bEventSource\b", r"\bXMLHttpRequest\b", r"\bWebSocket\b"):
        if re.search(pattern, text):
            problems.append(f"fileFollow.ts 连注释都不应出现网络接口名 {pattern}")
    fail_if(problems, "跟随链模块（S02）")


def _declared(code, name):
    """合同不规定声明写法（B4 末尾）：function NAME( 或 const／let／var NAME（带不带 export 都算），
    写成 const X = (…) => … 的正确实现不该被钉 function 写法的正则误红。"""
    return re.search(r"(?<![\w$])(?:function\s+" + re.escape(name) + r"\s*\(|(?:const|let|var)\s+"
                     + re.escape(name) + r"(?![\w$]))", code)


def test_s03_events_tab():
    """S03 / D01、D02、D08（合同 B4）：tab-Events.tsx 仍导出 TabEvents（props task／attempt／state），
    同一文件里拆出 FollowEvents 与 PagedEvents（声明写法不限）；从 ../../live/fileFollow 引 startFileFollow；
    三句文案逐字；四态判定里带 PREPARED；桩分支的 subscribeMockEvents 与标题照旧。"""
    need_file(EVENTS_REL)
    text = read_rel(EVENTS_REL)
    code = strip_ts_comments(text)
    problems = []
    if not (re.search(r"export\s+(?:function|const|let|var)\s+TabEvents\b|export\s*\{[^}]*\bTabEvents\b", code)
            and _declared(code, "TabEvents")):
        problems.append("tab-Events.tsx 应仍导出 TabEvents（export function TabEvents( 或 export const TabEvents = 都行）")
    props = _squash(_interface_body(code, "TabEventsProps") or code)
    for field in ("task: string", "attempt: string", "state: string"):
        if _squash(field) not in props:
            problems.append(f"TabEventsProps 应仍有 {field}")
    for name in ("FollowEvents", "PagedEvents"):
        if not _declared(code, name):
            problems.append(f"tab-Events.tsx 应在同一文件里拆出 {name}（function {name}( 或 const {name} = 都行）")
    for piece in (ENDED_REASON, STOPPED_REASON, TRIMMED_TITLE):
        if piece not in code:
            problems.append(f"tab-Events.tsx 应含逐字片段「{piece}」")
    for name in ("startFileFollow", "keepRecent", "followFile", "useLiveStatus",
                 "subscribeMockEvents", "groupOfState", "title=\"events.jsonl\""):
        if _flat(name) not in _flat(code):
            problems.append(f"tab-Events.tsx 应含 {name}")
    if not re.search(r"import\s*\{[^}]*\bstartFileFollow\b[^}]*\}\s*from\s*['\"]\.\./\.\./live/fileFollow['\"]", code):
        problems.append("tab-Events.tsx 应从 '../../live/fileFollow' 引 startFileFollow")
    if not re.search(_quoted_literal("PREPARED"), code):
        problems.append("四态判定里应有单值比较 PREPARED（groupOfState 不认它）")
    fail_if(problems, "事件页签（S03）")


def _quoted_literal(word):
    return r"['\"]" + re.escape(word) + r"['\"]"


def test_s04_read_error_note():
    """S04 / D04（合同 B5）：ReadErrorNote 在 command 为空或 exit_code 为 null 时只写「没能读到 <路径>」与
    「内核报错如下（纯文本，已脱敏）：」再列 messages；命令与退出码都在时仍写「返回退出码」。"""
    need_file(FILE_READER_REL)
    code = strip_ts_comments(read_rel(FILE_READER_REL))
    body = _decl(code, "export function ReadErrorNote(")
    assert body, "common-FileReader.tsx 应仍导出 export function ReadErrorNote("
    flat = _flat(body)
    problems = [f"ReadErrorNote 应含片段「{piece}」" for piece in (NOTE_PLAIN, "没能读到 {path}", "返回退出码")
                if _flat(piece) not in flat]
    if not re.search(r"\bmessages\b", body):
        problems.append("ReadErrorNote 应列出 messages（failure.messages 或解构出来都行）")
    fail_if(problems, "失败块文案（S04）")


def _match_bracket(text, open_at):
    """open_at 处是 '(' 或 '{'：返回与之配平的闭括号下标；配不上回 -1。跳过注释和字符串。"""
    opener = text[open_at]
    closer = {"(": ")", "{": "}"}[opener]
    depth = 0
    i = open_at
    n = len(text)
    while i < n:
        c = text[i]
        if c == "/" and text[i + 1:i + 2] == "/":
            j = text.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if c == "/" and text[i + 1:i + 2] == "*":
            j = text.find("*/", i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in "'\"`":
            j = i + 1
            while j < n and text[j] != c:
                j += 2 if text[j] == "\\" else 1
            i = j + 1
            continue
        if c == opener:
            depth += 1
        elif c == closer:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _iter_call_spans(text, token):
    """token 形如 "useEffect("：返回每次调用（含括号）的文本。"""
    spans = []
    at = text.find(token)
    while at >= 0:
        end = _match_bracket(text, at + len(token) - 1)
        if end < 0:
            break
        spans.append(text[at:end + 1])
        at = text.find(token, end + 1)
    return spans


def test_s05_app_tab_counts():
    """S05 / D05（合同 B6）：App.tsx 从 ./live/events 引 liveEvents；恰有一处 useEffect 订阅它、依赖数组 []，
    订阅的回调里读 getStatus 并经 countByGroup 计数；route.query 变化时的 setCounts(null) 照旧。"""
    need_file(APP_REL)
    code = strip_ts_comments(read_rel(APP_REL))
    problems = []
    if not re.search(r"import\s*\{[^}]*\bliveEvents\b[^}]*\}\s*from\s*['\"]\./live/events['\"]", code):
        problems.append("App.tsx 应有 import { … liveEvents … } from './live/events'")
    wired = [span for span in _iter_call_spans(code, "useEffect(") if "liveEvents.subscribe(" in span]
    if len(wired) != 1:
        problems.append(f"App.tsx 应恰有一处 useEffect(() => liveEvents.subscribe(…), [])，实际 {len(wired)} 处")
    else:
        span = wired[0]
        for name in ("getStatus", "countByGroup"):
            if not re.search(r"(?<![\w$])" + name + r"\s*\(", span):
                problems.append(f"订阅的回调里应调 {name}()")
        if not re.search(r",\s*\[\s*\]\s*,?\s*\)\s*$", span):
            problems.append("这处订阅的依赖数组应是 []")
    if "setCounts(null)" not in _squash(code):
        problems.append("route.query 变化时的 setCounts(null) 应照旧")
    fail_if(problems, "Tab 栏计数（S05）")


def test_s06_page_frame_focus():
    """S06 / D06、D07（合同 B7）：PageFrame 给 window 加 focus、给 document 加 visibilitychange 监听
    （挂载加、卸载移除）；可见才处理；5 秒冷却；模态框判定照 shortcuts 的选择器；既有写法一处不少。"""
    need_file(FRAME_REL)
    code = strip_ts_comments(read_rel(FRAME_REL))
    flat = _flat(code)
    problems = []
    for pattern in (r"window\s*\.\s*addEventListener\s*\(\s*['\"]focus['\"]",
                    r"window\s*\.\s*removeEventListener\s*\(\s*['\"]focus['\"]",
                    r"document\s*\.\s*addEventListener\s*\(\s*['\"]visibilitychange['\"]",
                    r"document\s*\.\s*removeEventListener\s*\(\s*['\"]visibilitychange['\"]"):
        if not re.search(pattern, code):
            problems.append(f"PageFrame 应有 {pattern}")
    for piece in ("document.visibilityState", "hidden", "5000", '[role="dialog"][aria-modal="true"]'):
        if _flat(piece) not in flat:
            problems.append(f"PageFrame 应含片段「{piece}」")
    for piece in FRAME_KEEPS:
        if _flat(piece) not in flat:
            problems.append(f"PageFrame 的既有写法应保留「{piece}」")
    fail_if(problems, "焦点刷新（S06）")


def test_s07_executor_tests_present():
    """S07 / D08：执行端的四份新测试在位、有真用例，不许 skip/only/todo。"""
    problems = []
    for name in EXECUTOR_TESTS:
        path = WEB / "tests" / name
        if not path.is_file():
            problems.append(f"desktop/web/tests/ 下应有 {name}（合同 allowed_new_files 点名）")
            continue
        text = _read(path)
        if not re.search(r"\b(?:it|test)\s*\(", text):
            problems.append(f"{name} 里要有 it( 或 test( 的用例")
        for bad in (r"\.skip\s*\(", r"\.only\s*\(", r"\.todo\s*\(", r"\bxit\s*\(", r"\bfit\s*\("):
            if re.search(bad, text):
                problems.append(f"{name} 里不许出现 {bad}")
    fail_if(problems, "执行端的新测试（S07）")


# ---------------------------------------------------------------------------
# Vitest 探针一：跟随链 startFileFollow 与三个纯函数（合同 B3 规则 1–10）
# ---------------------------------------------------------------------------
VITEST_PROBE_FILEFOLLOW = r'''// T074 门禁探针一：跟随链 startFileFollow 与三个纯函数（合同 B3 规则 1–10）。
// 计时器全部由探针注入：什么时候排、排多久、还排没排都由探针看；read 也由探针注入，按调用次序给答复。
import { describe, expect, it } from 'vitest';
import { keepRecent, pollDelayMs, retryDelayMs, startFileFollow } from '../src/live/fileFollow';

type Line = { n: number; text: string };

function envelope(data: unknown, ok = true, messages: string[] = []) {
  return { ok, exit_code: ok ? 0 : null, data, output: [], messages, command: [], elapsed_ms: 0 };
}
const ok = (data: unknown) => ({ status: 200, body: envelope(data) });
const fail = (status: number, messages: string[] = ['ERROR: 读不到']) => ({ status, body: envelope(null, false, messages) });
const conflict = () => fail(409, ['ERROR: 游标无效或文件已变化，请从头读取']);
const line = (n: number, text: string): Line => ({ n, text });
const page = (lines: Line[], next_cursor: string | null, extra: Record<string, unknown> = {}) => ({
  path: 'events.jsonl', mode: 'jsonl', lines, next_cursor, done: false, poll_after_ms: 2000, ...extra,
});
const plain = (lines: Line[], next_cursor: string | null, done: boolean) =>
  ({ status: 200, body: envelope({ path: 'events.jsonl', mode: 'jsonl', lines, next_cursor, done }) });

async function flush() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

function timers() {
  const pending = new Map<number, { fn: () => void; delay: number }>();
  let seq = 0;
  return {
    pending,
    setTimer: (fn: () => void, delayMs: number): unknown => {
      seq += 1;
      pending.set(seq, { fn, delay: delayMs });
      return seq;
    },
    clearTimer: (handle: unknown) => { pending.delete(handle as number); },
    fire(): number {
      const next = pending.entries().next().value as [number, { fn: () => void; delay: number }] | undefined;
      if (next === undefined) throw new Error('没有挂起的计时器');
      pending.delete(next[0]);
      next[1].fn();
      return next[1].delay;
    },
  };
}

function harness(reply: () => unknown) {
  const reads: Array<[string | null, boolean]> = [];
  const pages: any[] = [];
  const tails: boolean[] = [];
  const resets: number[] = [];
  const failures: any[] = [];
  const t = timers();
  const follow = startFileFollow({
    read: (cursor, follow) => { reads.push([cursor, follow]); return Promise.resolve().then(() => reply()); },
    onPage: (p, info) => { pages.push(p); tails.push(info.atTail); },
    onReset: () => { resets.push(1); },
    onFailure: (f) => { failures.push(f); },
    setTimer: t.setTimer,
    clearTimer: t.clearTimer,
  });
  return { follow, reads, pages, tails, resets, failures, t };
}

const withLines = (pages: any[]) => pages.filter((p) => p.mode !== 'jsonl' || p.lines.length > 0);

describe('三个纯函数', () => {
  it('pollDelayMs：缺省、NaN、≤0 取 2000；有限正数夹到 [1000, 30000]', () => {
    for (const value of [undefined, NaN, 0, -5]) expect(pollDelayMs(value as number)).toBe(2000);
    expect(pollDelayMs(500)).toBe(1000);
    expect(pollDelayMs(1000)).toBe(1000);
    expect(pollDelayMs(2500)).toBe(2500);
    expect(pollDelayMs(30000)).toBe(30000);
    expect(pollDelayMs(99999)).toBe(30000);
  });

  it('retryDelayMs：2、4、8、16、30 秒，之后封顶 30 秒', () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => retryDelayMs(n))).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
  });

  it('keepRecent：按整页丢最旧，至少留一页', () => {
    const p = (c: string, size: number) => ({ mode: 'jsonl', lines: [line(1, c.repeat(size))] });
    expect(keepRecent([], 100)).toEqual([]);
    expect(keepRecent([p('a', 100), p('b', 100), p('c', 100)], 100).map((x) => x.lines[0].text[0])).toEqual(['c']);
    expect(keepRecent([p('a', 100), p('b', 100), p('c', 100)], 1e9).length).toBe(3);
    expect(keepRecent([p('x', 5000)], 100).length).toBe(1);
  });
});

describe('startFileFollow', () => {
  it('规则 1–3：挂载即读第一页（无 cursor、follow）；下一次间隔取 poll_after_ms；带句柄续读；空页不追加；拿不到游标就停（不算失败）', async () => {
    let reply = () => ok(page([line(1, 'l1')], 'h1', { poll_after_ms: 1500 }));
    const h = harness(() => reply());
    await flush();
    expect(h.reads).toEqual([[null, true]]);
    expect(h.pages.length).toBe(1);
    expect(h.tails).toEqual([false]);
    expect(h.t.pending.size).toBe(1);
    expect(h.t.fire()).toBe(1500);
    reply = () => ok(page([], 'h1'));
    await flush();
    expect(h.reads).toEqual([[null, true], ['h1', true]]);
    expect(h.t.pending.size, '空页带句柄：接着轮询').toBe(1);
    expect(withLines(h.pages).length, '空页不追加').toBe(1);
    expect(h.tails.slice(1).every((tail) => tail === true), '空页之后算到尾').toBe(true);
    expect(h.t.fire()).toBe(2000);
    reply = () => ok(page([line(2, 'l2')], null, { done: true }));
    await flush();
    expect(withLines(h.pages).length).toBe(2);
    expect(h.tails[h.tails.length - 1]).toBe(true);
    expect(h.t.pending.size, '拿不到可接续的游标：停轮询').toBe(0);
    expect(h.failures.length).toBe(0);
  });

  it('规则 4：失败后按 2/4/8/16/30 秒退避、带同一个句柄重试；重试 5 次仍失败就停并报最终失败；失败的读不追加页', async () => {
    let reply = () => ok(page([line(1, 'l1')], 'h1'));
    const h = harness(() => reply());
    await flush();
    h.t.fire();
    reply = () => fail(503, ['ERROR: 服务忙']);
    const delays: number[] = [];
    for (let n = 0; n < 5; n += 1) {
      await flush();
      delays.push(h.t.fire());
    }
    await flush();
    expect(delays).toEqual([2000, 4000, 8000, 16000, 30000]);
    expect(h.reads.length).toBe(7);
    expect(h.reads.slice(1).every(([cursor, follow]) => cursor === 'h1' && follow === true)).toBe(true);
    expect(h.t.pending.size, '最终失败后不再排计时器').toBe(0);
    expect(h.failures.length).toBe(1);
    expect(h.failures[0].reason).toBe('read');
    expect(h.failures[0].status).toBe(503);
    expect(h.failures[0].messages).toEqual(['ERROR: 服务忙']);
    expect(h.pages.length, '失败的读不追加页').toBe(1);
  });

  it('规则 4：一次成功就清零失败计数（下一次失败又从 2 秒起）', async () => {
    let reply = () => fail(500, ['ERROR: 第一次']);
    const h = harness(() => reply());
    await flush();
    expect(h.t.fire()).toBe(2000);
    await flush();
    expect(h.t.fire()).toBe(4000);
    reply = () => ok(page([line(1, 'l1')], 'h1'));
    await flush();
    expect(h.t.fire()).toBe(2000);
    reply = () => fail(500, ['ERROR: 第二次']);
    await flush();
    expect(h.t.fire(), '成功之后失败计数清零').toBe(2000);
    expect(h.failures.length).toBe(0);
  });

  it('规则 4：正文不是信封、Promise 被拒、状态码 ≥400 且 ok 为假，都按失败退避', async () => {
    let reply = () => ({ status: 200, body: { hello: 1 } });
    const h = harness(() => reply());
    await flush();
    expect(h.pages.length).toBe(0);
    expect(h.t.pending.size).toBe(1);
    expect(h.t.fire()).toBe(2000);
    reply = () => { throw new Error('网络断了'); };
    await flush();
    expect(h.t.fire()).toBe(4000);
    reply = () => ({ status: 404, body: envelope(null, false, ['ERROR: 没有这个文件']) });
    await flush();
    expect(h.t.fire()).toBe(8000);
    expect(h.pages.length).toBe(0);
    expect(h.failures.length).toBe(0);
  });

  it('规则 5：409 时丢游标、清掉已显示的页（onReset）、等 2000 毫秒从头读；最多 3 次，第 4 次按最终失败（conflict）', async () => {
    let n = 0;
    const h = harness(() => { n += 1; return n % 2 === 1 ? ok(page([line(1, 'l1')], 'h1')) : conflict(); });
    await flush();
    for (let i = 0; i < 7; i += 1) {
      expect(h.t.fire()).toBe(2000);
      await flush();
    }
    expect(h.reads.map((r) => r[0])).toEqual([null, 'h1', null, 'h1', null, 'h1', null, 'h1']);
    expect(h.reads.every((r) => r[1] === true)).toBe(true);
    expect(h.resets.length).toBe(3);
    expect(h.t.pending.size).toBe(0);
    expect(h.failures.length).toBe(1);
    expect(h.failures[0].reason).toBe('conflict');
    expect(h.failures[0].status).toBe(409);
    expect(h.failures[0].messages).toEqual(['ERROR: 游标无效或文件已变化，请从头读取']);
  });

  it('规则 7：stop() 清计时器；在途的结果作废（不写状态、不排下一次）', async () => {
    const idle = harness(() => ok(page([line(1, 'l1')], 'h1')));
    await flush();
    expect(idle.t.pending.size).toBe(1);
    idle.follow.stop();
    expect(idle.t.pending.size).toBe(0);
    let slow = true;
    let release = (_v: unknown) => {};
    const busy = harness(() => (slow ? new Promise((resolve) => { release = resolve; }) : ok(page([line(1, 'l1')], 'h1'))));
    busy.follow.stop();
    expect(busy.t.pending.size).toBe(0);
    slow = false;
    release(ok(page([line(9, 'late')], 'h9')));
    await flush();
    expect(busy.pages.length, '停了之后在途的结果作废').toBe(0);
    expect(busy.t.pending.size).toBe(0);
  });

  it('规则 8：finish() 清计时器；有游标再读一次不带 follow 的，之后没有自动请求与计时器；之后 [继续加载] 一次一页、不带 follow', async () => {
    let reply = () => ok(page([line(1, 'l1')], 'h1'));
    const h = harness(() => reply());
    await flush();
    expect(h.t.pending.size).toBe(1);
    reply = () => plain([line(2, 'l2-末尾那行')], 'h2', false);
    h.follow.finish();
    expect(h.t.pending.size).toBe(0);
    await flush();
    expect(h.reads).toEqual([[null, true], ['h1', false]]);
    expect(h.pages.length).toBe(2);
    expect(h.tails[h.tails.length - 1]).toBe(false);
    expect(h.t.pending.size).toBe(0);
    reply = () => plain([line(3, 'l3')], null, true);
    h.follow.loadMore();
    await flush();
    expect(h.reads[2]).toEqual(['h2', false]);
    expect(h.pages.length).toBe(3);
    expect(h.tails[h.tails.length - 1]).toBe(true);
    h.follow.loadMore();
    await flush();
    expect(h.reads.length, '没有下一页就不读').toBe(3);
    expect(h.t.pending.size).toBe(0);
    const never = harness(() => fail(500, ['ERROR: 读不到']));
    await flush();
    never.follow.finish();
    await flush();
    expect(never.reads.length, '没有游标（从没读到过）不补读').toBe(1);
    expect(never.t.pending.size).toBe(0);
  });

  it('规则 9：活动中点 [继续加载] 等于 readNow()——没有在途就立即读下一页，有在途就忽略', async () => {
    let slow = false;
    let release = (_v: unknown) => {};
    const h = harness(() => (slow ? new Promise((resolve) => { release = resolve; }) : ok(page([line(1, 'l1')], 'h1'))));
    await flush();
    expect(h.reads).toEqual([[null, true]]);
    h.follow.readNow();
    await flush();
    expect(h.reads.map((r) => r[0])).toEqual([null, 'h1']);
    expect(withLines(h.pages).length).toBe(2);
    slow = true;
    h.follow.readNow();
    await flush();
    expect(h.reads.length).toBe(3);
    h.follow.readNow();
    h.follow.readNow();
    await flush();
    expect(h.reads.length, '有在途就忽略').toBe(3);
    slow = false;
    release(ok(page([line(2, 'l2')], null, { done: true })));
    await flush();
    expect(withLines(h.pages).length).toBe(3);
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针二：api.ts 的 followFile（合同 B2）
# ---------------------------------------------------------------------------
VITEST_PROBE_API = r'''// T074 门禁探针二：api.ts 的 followFile（合同 B2）。只换 liveClient() 的返回，api.ts 其余照原样跑。
import { beforeEach, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({ client: null as any }));
vi.mock('../src/live/mode', () => ({
  liveModeIsReal: () => false,
  liveClient: () => hoisted.client,
  setLiveClientForTests: () => {},
}));
import { followFile, readFile } from '../src/api';

const CURSOR_409 = 'ERROR: 游标无效或文件已变化，请从头读取';
const fileUrl = (task: string, attempt: string) =>
  `/api/v1/attempts/${encodeURIComponent(task)}/${encodeURIComponent(attempt)}/file`;
const missing = { ok: false, exit_code: 2, data: null, output: [], messages: ['ERROR: 夹具里没有这份数据'], command: [], elapsed_ms: 0 };
const data = { path: 'events.jsonl', mode: 'jsonl', lines: [], next_cursor: 'h', done: false, poll_after_ms: 2000 };

function fakeClient(raw: () => unknown, get: () => unknown = () => missing) {
  return {
    getRaw: vi.fn(() => Promise.resolve().then(raw)),
    get: vi.fn(() => Promise.resolve().then(get)),
    post: vi.fn(),
    postRaw: vi.fn(),
  } as any;
}
const env = (body: unknown, ok = true) => ({ ok, exit_code: ok ? 0 : null, data: body, output: [], messages: [], command: ['logs', 'cat'], elapsed_ms: 1 });

beforeEach(() => { hoisted.client = null; });

it('真实模式：GET …/file，查询 path + follow:\'1\'（带 cursor 才有 cursor），时限 60；follow 为假不带 follow 键；不走 get', async () => {
  const client = fakeClient(() => ({ status: 200, body: env(data) }));
  hoisted.client = client;
  const task = 't x';
  const attempt = 'a/1';
  const out = await followFile(task, attempt, 'events.jsonl');
  expect(out.body.data).toBe(data);
  expect(fileUrl(task, attempt)).toBe('/api/v1/attempts/t%20x/a%2F1/file');
  expect(client.getRaw.mock.calls[0].slice(0, 3)).toEqual([fileUrl(task, attempt), { path: 'events.jsonl', follow: '1' }, 60]);
  await followFile(task, attempt, 'events.jsonl', 'h1');
  expect(client.getRaw.mock.calls[1][1]).toEqual({ path: 'events.jsonl', cursor: 'h1', follow: '1' });
  await followFile(task, attempt, 'events.jsonl', undefined, false);
  expect(client.getRaw.mock.calls[2][1]).toEqual({ path: 'events.jsonl' });
  await followFile(task, attempt, 'events.jsonl', 'h2', false);
  expect(client.getRaw.mock.calls[3][1]).toEqual({ path: 'events.jsonl', cursor: 'h2' });
  expect(client.getRaw.mock.calls.every((call: any[]) => call[0] === fileUrl(task, attempt) && call[2] === 60)).toBe(true);
  expect(client.get.mock.calls.length).toBe(0);
});

it('夹具模式：400 + 失败信封，不调客户端', async () => {
  const client = fakeClient(() => ({ status: 200, body: env(data) }));
  hoisted.client = null;
  const out = await followFile('a', 'b', 'events.jsonl');
  expect(out.status).toBe(400);
  expect(out.body.ok).toBe(false);
  expect(out.body.data).toBe(null);
  expect(out.body.messages.length).toBeGreaterThan(0);
  expect(client.getRaw.mock.calls.length).toBe(0);
});

it('传输层 reject：按失败处理，不 reject 到界面', async () => {
  hoisted.client = fakeClient(() => { throw new Error('断线'); });
  const out = await followFile('a', 'b', 'events.jsonl', 'h1');
  expect(out.body.ok).toBe(false);
  expect(out.body.data).toBe(null);
});

it('正文不是七字段信封：按失败信封处理', async () => {
  hoisted.client = fakeClient(() => ({ status: 200, body: { hello: 1 } }));
  const out = await followFile('a', 'b', 'events.jsonl');
  expect(out.body).toEqual({ ok: false, exit_code: null, data: null, output: [], messages: [expect.any(String)], command: [], elapsed_ms: 0 });
});

it('409：状态码与正文原样交回（认得出游标失效）', async () => {
  const body = { ok: false, exit_code: null, data: null, output: [], messages: [CURSOR_409], command: [], elapsed_ms: 0 };
  hoisted.client = fakeClient(() => ({ status: 409, body }));
  const out = await followFile('a', 'b', 'events.jsonl', 'h1');
  expect(out.status).toBe(409);
  expect(out.body).toEqual(body);
});

it('readFile 不受影响：查询只有 path（与 cursor），不带 follow，时限 60，走 get', async () => {
  const text = { path: 'executor-report.md', mode: 'text', text: '# 报告', done: true, next_cursor: null };
  const client = fakeClient(() => ({ status: 200, body: env(data) }), () => env(text));
  hoisted.client = client;
  await readFile('a', 'b', 'executor-report.md');
  await readFile('a', 'b', 'executor-report.md', 'c1');
  expect(client.get.mock.calls[0].slice(0, 3)).toEqual([fileUrl('a', 'b'), { path: 'executor-report.md' }, 60]);
  expect(client.get.mock.calls[1][1]).toEqual({ path: 'executor-report.md', cursor: 'c1' });
  expect(client.getRaw.mock.calls.length).toBe(0);
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针三：事件页签在真实模式下跟随（合同 B4、B5）
# ---------------------------------------------------------------------------
VITEST_PROBE_EVENTS = r'''// T074 门禁探针三：事件页签在真实模式下跟随（合同 B4、B5）。真实模式开关用 vi.mock 置真，
// 假的 liveClient 只接 getRaw／get，假流经 setEventStreamFactoryForTests 注入（jsdom 没有 EventSource）。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabEvents } from '../src/pages/tasks/tab-Events';
import { setConnectionState } from '../src/live/connection';
import { setEventStreamFactoryForTests, type LiveStreamEvent, type LiveStreamHandle } from '../src/live/events';

const hoisted = vi.hoisted(() => ({ real: true, client: null as any }));
vi.mock('../src/live/mode', () => ({
  liveModeIsReal: () => hoisted.real,
  liveClient: () => hoisted.client,
  setLiveClientForTests: () => {},
}));

class FakeStream {
  listeners = new Map<string, Set<(event: LiveStreamEvent) => void>>();
  closed = false;
  addEventListener(type: string, listener: (event: LiveStreamEvent) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: LiveStreamEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  close(): void {
    this.closed = true;
  }
  emit(type: string, lastEventId: string, data: string): void {
    const event = { type, lastEventId, data } as unknown as LiveStreamEvent;
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

const env = (data: unknown, ok = true, messages: string[] = []) =>
  ({ ok, exit_code: ok ? 0 : null, data, output: [], messages, command: [], elapsed_ms: 0 });
const followPage = (lines: Array<[number, string]>, next_cursor: string | null) => ({
  path: 'events.jsonl', mode: 'jsonl', lines: lines.map(([n, text]) => ({ n, text })), next_cursor, done: false, poll_after_ms: 2000,
});
const plainPage = (lines: Array<[number, string]>, next_cursor: string | null) => ({
  path: 'events.jsonl', mode: 'jsonl', lines: lines.map(([n, text]) => ({ n, text })), next_cursor, done: next_cursor === null,
});
const busy = env(null, false, ['ERROR: 服务忙']);
const missing = env(null, false, ['ERROR: 夹具里没有这份数据']);
const FILE = '/api/v1/attempts/t1/a1/file';

function client(answers: Array<() => unknown>) {
  return {
    getRaw: vi.fn(() => {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      return Promise.resolve().then(answer);
    }),
    get: vi.fn(() => Promise.resolve({ ...missing, exit_code: 2 })),
    post: vi.fn(),
    postRaw: vi.fn(),
  } as any;
}

let stream: FakeStream | null = null;
let seq = 300;
function push(type: 'snapshot' | 'update', rows: unknown[]) {
  seq += 1;
  stream?.emit(type, String(seq), JSON.stringify(env(rows)));
}

const rows = () => document.querySelectorAll('.tt-log .tt-viewer__row').length;
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ');
const logText = () => clean(document.querySelector('.tt-log')?.textContent);
const bodyText = () => clean(document.body.textContent);
const disabled = () => {
  const sw = document.querySelector('.tt-log [role="switch"]') as HTMLElement | null;
  return sw !== null && (sw.getAttribute('aria-disabled') === 'true' || sw.hasAttribute('disabled'));
};
const queries = (c: any) => c.getRaw.mock.calls.map((call: any[]) => [call[0], call[1], call[2]]);
async function tick(ms: number) {
  await act(async () => { vi.advanceTimersByTime(ms); for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.location.hash = '';
  hoisted.real = true;
  hoisted.client = null;
  setConnectionState('connected');
  stream = null;
  setEventStreamFactoryForTests(() => {
    stream = new FakeStream();
    return stream as unknown as LiveStreamHandle;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setEventStreamFactoryForTests(undefined);
  hoisted.client = null;
  hoisted.real = false;
  setConnectionState('connected');
});

describe('事件页签（真实模式）', () => {
  it('运行中：挂载即读第一页（follow=1），行自己长；间隔取 poll_after_ms、带句柄续读；空页不追加；卸载后没有挂起的计时器', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-one'], [2, 'ev-two']], 'h1')) }),
      () => ({ status: 200, body: env(followPage([[3, 'ev-three']], 'h2')) }),
      () => ({ status: 200, body: env(followPage([], 'h2')) }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(queries(c)).toEqual([[FILE, { path: 'events.jsonl', follow: '1' }, 60]]);
    expect(rows()).toBe(2);
    expect(logText()).toContain('ev-one');
    expect(logText()).toContain('ev-two');
    expect(disabled()).toBe(false);
    expect(logText()).toContain('正在跟随最新内容');
    await tick(1999);
    expect(c.getRaw.mock.calls.length, '间隔没到不读').toBe(1);
    await tick(1);
    expect(queries(c)[1]).toEqual([FILE, { path: 'events.jsonl', cursor: 'h1', follow: '1' }, 60]);
    expect(rows()).toBe(3);
    expect(logText()).toContain('ev-three');
    await tick(2000);
    expect(c.getRaw.mock.calls.length).toBe(3);
    expect(rows(), '空页不追加').toBe(3);
    cleanup();
    expect(vi.getTimerCount(), '卸载后没有挂起的计时器').toBe(0);
    await tick(120000);
    expect(c.getRaw.mock.calls.length, '卸载后不再读').toBe(3);
  });

  it('离开运行中（props.state 变了）：补读一次不带 follow 的、补上末尾那行，之后没有自动请求；跟随禁用，原因逐字', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-one']], 'h1')) }),
      () => ({ status: 200, body: env(plainPage([[2, 'ev-last-没换行的那一行']], null)) }),
    ]);
    hoisted.client = c;
    const r = render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(rows()).toBe(1);
    r.rerender(<TabEvents task="t1" attempt="a1" state="NEEDS_REVIEW" />);
    await tick(0);
    expect(c.getRaw.mock.calls.length).toBe(2);
    expect(c.getRaw.mock.calls[1][1]).toEqual({ path: 'events.jsonl', cursor: 'h1' });
    expect(rows()).toBe(2);
    expect(logText()).toContain('ev-last-没换行的那一行');
    expect(disabled()).toBe(true);
    expect(logText()).toContain('attempt 已结束，没有新事件');
    expect(vi.getTimerCount(), '离开运行中之后没有挂起的计时器').toBe(0);
    await tick(120000);
    expect(c.getRaw.mock.calls.length).toBe(2);
  });

  it('推送里这个 attempt 离开四态（props.state 没变）：照样离开运行中——补读一次、跟随禁用', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-one']], 'h1')) }),
      () => ({ status: 200, body: env(plainPage([[2, 'ev-last']], null)) }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(c.getRaw.mock.calls.length).toBe(1);
    await act(async () => { push('snapshot', [{ task_id: 't1', attempt: 't1/a1', state: 'NEEDS_REVIEW' }]); });
    await tick(0);
    expect(c.getRaw.mock.calls.length).toBe(2);
    expect(c.getRaw.mock.calls[1][1]).toEqual({ path: 'events.jsonl', cursor: 'h1' });
    expect(disabled()).toBe(true);
    expect(logText()).toContain('attempt 已结束，没有新事件');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('PREPARED 也算运行中；已结束的 attempt 挂载时不发 follow=1 的轮询请求（至多一次不带 follow 的读，之后没有请求）', async () => {
    const prepared = client([() => ({ status: 200, body: env(followPage([[1, 'ev-prepared']], 'h1')) })]);
    hoisted.client = prepared;
    const r = render(<TabEvents task="t1" attempt="a1" state="PREPARED" />);
    await tick(0);
    expect(prepared.getRaw.mock.calls.length).toBe(1);
    expect(rows()).toBe(1);
    r.unmount();
    const ended = client([() => ({ status: 200, body: env(plainPage([[1, 'ev-ended']], null)) })]);
    hoisted.client = ended;
    render(<TabEvents task="t1" attempt="a1" state="NEEDS_REVIEW" />);
    await tick(0);
    const first = ended.getRaw.mock.calls.length;
    expect(first, '挂载时已结束：至多一次不带 follow 的读').toBeLessThanOrEqual(1);
    for (const call of ended.getRaw.mock.calls) {
      expect(call[0]).toBe(FILE);
      expect(call[1], '不带 follow 键、不带 cursor').toEqual({ path: 'events.jsonl' });
    }
    if (first > 0) {
      expect(rows(), '读了的那一页照普通页显示').toBe(1);
      expect(logText()).toContain('ev-ended');
    }
    expect(disabled()).toBe(true);
    expect(logText()).toContain('attempt 已结束，没有新事件');
    await tick(120000);
    expect(ended.getRaw.mock.calls.length, '之后没有任何请求').toBe(first);
  });

  it('一直读不到：先显示行内出错块（不写「返回退出码」），后台按 2/4/8/16/30 秒重试；第 5 次重试仍失败后停止、原因逐字', async () => {
    const c = client([() => ({ status: 503, body: busy })]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    expect(bodyText()).toContain('没能读到 events.jsonl');
    expect(bodyText()).toContain('内核报错如下（纯文本，已脱敏）：');
    expect(bodyText()).toContain('ERROR: 服务忙');
    expect(bodyText()).not.toContain('返回退出码');
    expect(disabled(), '非最终失败：跟随开关不禁用').toBe(false);
    for (const ms of [2000, 4000, 8000, 16000, 30000]) await tick(ms);
    expect(c.getRaw.mock.calls.length).toBe(6);
    expect(logText()).toContain('跟随已停止：连续 5 次没能读到 events.jsonl');
    expect(disabled()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await tick(120000);
    expect(c.getRaw.mock.calls.length).toBe(6);
  });

  it('读到过数据之后：非最终失败不打扰；最终失败在日志上方加出错块，已显示的行保留', async () => {
    const c = client([
      () => ({ status: 200, body: env(followPage([[1, 'ev-kept']], 'h1')) }),
      () => ({ status: 500, body: busy }),
    ]);
    hoisted.client = c;
    render(<TabEvents task="t1" attempt="a1" state="RUNNING" />);
    await tick(0);
    await tick(2000);
    expect(c.getRaw.mock.calls.length).toBe(2);
    expect(bodyText(), '读到过数据：非最终失败不打扰').not.toContain('没能读到');
    expect(rows()).toBe(1);
    for (const ms of [2000, 4000, 8000, 16000, 30000]) await tick(ms);
    expect(c.getRaw.mock.calls.length).toBe(7);
    expect(bodyText()).toContain('没能读到 events.jsonl');
    expect(rows(), '已显示的行保留').toBe(1);
    expect(logText()).toContain('ev-kept');
    expect(logText()).toContain('跟随已停止：连续 5 次没能读到 events.jsonl');
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针四：Tab 栏计数随推送更新（合同 B6）
# ---------------------------------------------------------------------------
VITEST_PROBE_COUNTS = r'''// T074 门禁探针四：Tab 栏计数随推送更新（合同 B6）。写法照 live-pages-live.test.tsx 与 T066 的探针二：
// 真实模式开关用 vi.mock 置真，假流经 setEventStreamFactoryForTests 注入。
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { setConnectionState } from '../src/live/connection';
import { setEventStreamFactoryForTests, type LiveStreamEvent, type LiveStreamHandle } from '../src/live/events';

const hoisted = vi.hoisted(() => ({ real: true, client: null as any }));
vi.mock('../src/live/mode', () => ({
  liveModeIsReal: () => hoisted.real,
  liveClient: () => hoisted.client,
  setLiveClientForTests: () => {},
}));

class FakeStream {
  listeners = new Map<string, Set<(event: LiveStreamEvent) => void>>();
  closed = false;
  addEventListener(type: string, listener: (event: LiveStreamEvent) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: LiveStreamEvent) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  close(): void {
    this.closed = true;
  }
  emit(type: string, lastEventId: string, data: string): void {
    const event = { type, lastEventId, data } as unknown as LiveStreamEvent;
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

const env = (rows: unknown) => ({ ok: true, exit_code: 0, data: rows, output: [], messages: [], command: ['status'], elapsed_ms: 0 });
const FAILED = { ok: false, exit_code: 2, data: null, output: [], messages: ['ERROR: 夹具里没有这份数据'], command: [], elapsed_ms: 0 };
const rowsOf = (...states: string[]) => states.map((state) => ({ task_id: 'x', attempt: 'x/a1', state }));

let stream: FakeStream | null = null;
let created = 0;
let seq = 400;
function install() {
  stream = null;
  created = 0;
  setEventStreamFactoryForTests(() => {
    created += 1;
    stream = new FakeStream();
    return stream as unknown as LiveStreamHandle;
  });
}
async function pushNow(type: 'snapshot' | 'update', rows: unknown[]) {
  await act(async () => {
    seq += 1;
    stream?.emit(type, String(seq), JSON.stringify(env(rows)));
  });
}
const nums = () => Array.from(document.querySelectorAll('.tt-tabbar__status .tt-num')).map((el) => el.textContent);
const DIGIT = /^\d+$/;
async function settle() {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function mountApp() {
  window.location.hash = '#/overview';
  const out = render(<App />);
  await settle();
  return out;
}

beforeEach(() => {
  hoisted.real = true;
  hoisted.client = null;
  setConnectionState('connected');
  window.location.hash = '';
  install();
});

afterEach(async () => {
  cleanup();
  setEventStreamFactoryForTests(undefined);
  hoisted.client = null;
  hoisted.real = false;
  setConnectionState('connected');
  window.location.hash = '';
  for (let i = 0; i < 2; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

describe('Tab 栏计数', () => {
  it('推来新状态：两个计数跟着变（快照与增量都算）', async () => {
    const r = await mountApp();
    expect(nums().length).toBe(2);
    expect(nums().every((n) => DIGIT.test(n ?? '')), `挂载后两个计数都读到：${nums().join(',')}`).toBe(true);
    await pushNow('snapshot', rowsOf('RUNNING', 'COLLECTING', 'BLOCKED'));
    expect(nums()).toEqual(['2', '1']);
    await pushNow('update', rowsOf('PREPARING', 'ESCALATE', 'NEEDS_REVIEW', 'TIMEOUT'));
    expect(nums()).toEqual(['1', '3']);
    await pushNow('snapshot', []);
    expect(nums()).toEqual(['0', '0']);
    r.unmount();
  });

  it('getStatus 的旧响应回来之前到过推送：旧响应丢掉，不覆盖推送得到的计数', async () => {
    let release = (_v: unknown) => {};
    const hanging = new Promise((resolve) => { release = resolve; });
    hoisted.client = {
      get: vi.fn((path: string) => (path === '/api/v1/status' ? hanging : Promise.resolve(FAILED))),
      getRaw: vi.fn(),
      post: vi.fn(),
      postRaw: vi.fn(),
    } as any;
    const r = await mountApp();
    expect(nums(), 'getStatus 还没回：显示 —').toEqual(['—', '—']);
    await pushNow('snapshot', rowsOf('RUNNING', 'RUNNING', 'ESCALATE'));
    expect(nums()).toEqual(['2', '1']);
    await act(async () => {
      release({ ok: true, exit_code: 0, data: rowsOf('BLOCKED', 'BLOCKED'), output: [], messages: [], command: ['status'], elapsed_ms: 0 });
    });
    expect(nums(), '旧响应不覆盖推送得到的计数').toEqual(['2', '1']);
    await pushNow('update', rowsOf('RUNNING'));
    expect(nums()).toEqual(['1', '0']);
    r.unmount();
  });

  it('夹具模式：一条流都不建', async () => {
    hoisted.real = false;
    const r = await mountApp();
    expect(created).toBe(0);
    expect(nums().every((n) => DIGIT.test(n ?? ''))).toBe(true);
    r.unmount();
  });
});
'''

# ---------------------------------------------------------------------------
# Vitest 探针五：窗口回到前台时当前页重读一次（合同 B7）
# ---------------------------------------------------------------------------
VITEST_PROBE_FOCUS = r'''// T074 门禁探针五：窗口回到前台时当前页重读一次（合同 B7）。vi.useFakeTimers() 缺省伪造 Date，
// 5 秒冷却用推进时间来过；隐藏态给 document.visibilityState 的取值打桩（照合同下游须知）。
import * as React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageFrame } from '../src/shell/PageFrame';
import { ShellStatusProvider, type PageReport } from '../src/shell/ShellStatusContext';
import { setLiveClientForTests } from '../src/live/mode';
import { setConnectionState } from '../src/live/connection';

function Harness({ load }: { load: () => Promise<any> }) {
  const [reports, setReports] = React.useState<string[]>([]);
  const report = React.useCallback((r: PageReport) => setReports((xs) => [...xs, r.phase]), []);
  return (
    <ShellStatusProvider value={report}>
      <PageFrame title="示例页" load={load}>{(data: any) => <p data-testid="row">{data.name}</p>}</PageFrame>
      <p data-testid="reports">{reports.join(',')}</p>
    </ShellStatusProvider>
  );
}

const ok = (name: string) => ({ ok: true, exit_code: 0, data: { name }, output: [], messages: [], command: ['status'], elapsed_ms: 0 });
const bad = () => ({ ok: false, exit_code: null, data: null, output: [], messages: ['ERROR: 内核没回应'], command: [], elapsed_ms: 0 });
const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ');
const row = () => document.querySelector('[data-testid="row"]')?.textContent ?? null;
const pageState = () => document.querySelector('.tt-page')?.getAttribute('data-page-state') ?? null;
const frameText = () => clean(document.querySelector('.tt-page')?.textContent);
const reportsText = () => document.querySelector('[data-testid="reports"]')?.textContent ?? '';
const actionsText = () => clean(document.querySelector('.tt-page__actions')?.textContent);
async function tick(ms: number) {
  await act(async () => { vi.advanceTimersByTime(ms); for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function focusWindow() {
  await act(async () => { fireEvent(window, new FocusEvent('focus')); });
}
async function visibility() {
  await act(async () => { fireEvent(document, new Event('visibilitychange')); });
}
function overlay(ariaModal: string) {
  const el = document.createElement('div');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', ariaModal);
  document.body.appendChild(el);
  return el;
}

beforeEach(() => {
  vi.useFakeTimers();
  setConnectionState('connected');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setLiveClientForTests(undefined);
  setConnectionState('connected');
});

describe('回到前台刷新', () => {
  it('挂载 5 秒内的 focus 与 visibilitychange 不多读；过了 5 秒各读一次', async () => {
    const load = vi.fn(() => Promise.resolve(ok('a')));
    const r = render(<Harness load={load} />);
    await tick(0);
    expect(load.mock.calls.length).toBe(1);
    expect(row()).toBe('a');
    await tick(1000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '距上一次读开始不足 5 秒：不读').toBe(1);
    await tick(5000);
    await focusWindow();
    expect(load.mock.calls.length).toBe(2);
    await tick(6000);
    await visibility();
    expect(load.mock.calls.length).toBe(3);
    r.unmount();
  });

  it('在读时不读（按钮进「刷新中…」、旧数据保留）；隐藏不读；模态框打开不读、抽屉不算；卸载后不读', async () => {
    let slow = false;
    let release = (_v: unknown) => {};
    const load = vi.fn(() => (slow ? new Promise((resolve) => { release = resolve; }) : Promise.resolve(ok('a'))));
    const r = render(<Harness load={load} />);
    await tick(0);
    await tick(6000);
    slow = true;
    await focusWindow();
    expect(load.mock.calls.length).toBe(2);
    expect(actionsText()).toContain('刷新中…');
    expect(row(), '刷新时旧数据保留').toBe('a');
    await tick(6000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '正在读：不重复发').toBe(2);
    slow = false;
    await act(async () => { release(ok('b')); });
    expect(row()).toBe('b');
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await tick(6000);
    await visibility();
    await focusWindow();
    expect(load.mock.calls.length, '隐藏：不读').toBe(2);
    hidden.mockReturnValue('visible');
    const modal = overlay('true');
    await tick(6000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '模态框打开：不读').toBe(2);
    modal.setAttribute('aria-modal', 'false');
    await focusWindow();
    expect(load.mock.calls.length, '抽屉（aria-modal=false）不算模态框').toBe(3);
    modal.remove();
    r.unmount();
    await tick(6000);
    await focusWindow();
    await visibility();
    expect(load.mock.calls.length, '卸载后不读').toBe(3);
  });

  it('焦点触发的那一次失败（信封 ok 为假、或 Promise 被拒）：保留旧数据与原 phase、不上报 error', async () => {
    let reply = () => ok('a');
    const load = vi.fn(() => Promise.resolve().then(reply));
    const r = render(<Harness load={load} />);
    await tick(0);
    expect(pageState()).toBe('data');
    await tick(6000);
    reply = bad;
    await focusWindow();
    expect(pageState()).toBe('data');
    expect(row()).toBe('a');
    expect(frameText()).not.toContain('没能读到数据');
    await tick(6000);
    reply = () => { throw new Error('断线'); };
    await visibility();
    expect(pageState()).toBe('data');
    expect(row()).toBe('a');
    expect(frameText()).not.toContain('没能读到数据');
    expect(reportsText()).not.toContain('error');
    r.unmount();
  });

  it('没有旧数据时照常进 error（挂载那一次就失败）', async () => {
    const load = vi.fn(() => Promise.resolve(bad()));
    const r = render(<Harness load={load} />);
    await tick(0);
    expect(pageState()).toBe('error');
    expect(frameText()).toContain('没能读到数据');
    r.unmount();
  });

  it('真实模式（接了 liveClient）也一样刷新', async () => {
    setLiveClientForTests({ get: vi.fn(), getRaw: vi.fn(), post: vi.fn(), postRaw: vi.fn() } as any);
    const load = vi.fn(() => Promise.resolve(ok('a')));
    const r = render(<Harness load={load} />);
    await tick(0);
    await tick(6000);
    await visibility();
    expect(load.mock.calls.length).toBe(2);
    r.unmount();
  });
});
'''

# ---------------------------------------------------------------------------
# 会话级夹具：npm 流水线 + Vitest 探针（照 T066 门禁的写法；候选里还没有本片标记时不调 npm）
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
        text = self.out
        lines = text.splitlines()[-45:]
        return "\n".join(lines)[-3500:]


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


def t074_marker_present():
    """候选里是否已有 T074 的标记（新模块与四处接线）：没有就不起 npm（T042 的教训）。"""
    # 合同不规定 startFileFollow 的声明写法：export function startFileFollow( 或 export const startFileFollow = 都算标记。
    marks = {}
    for rel, needle in ((FOLLOW_REL, r"export\s+(?:function|const)\s+startFileFollow\b"),
                        (API_REL, "followFile"),
                        (EVENTS_REL, "FollowEvents"),
                        (APP_REL, "liveEvents"),
                        (FRAME_REL, "visibilitychange")):
        path = REPO_ROOT / rel
        marks[rel] = bool(path.is_file() and re.search(needle, _read(path)))
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")

# G01 的超时是 600s：夹具总预算压在 580s 以内（照 T066 门禁）
PIPELINE_BUDGET = 580
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 150}

#: 探针 key → （探针源码，落地文件名的后缀，要用的仓库文件）
PROBES = {
    "filefollow": ("VITEST_PROBE_FILEFOLLOW", ".test.ts", (FOLLOW_REL,)),
    "api": ("VITEST_PROBE_API", ".test.ts", (API_REL, MODE_REL)),
    "events": ("VITEST_PROBE_EVENTS", ".test.tsx", (EVENTS_REL, FOLLOW_REL, API_REL, EVENTSTREAM_REL)),
    "counts": ("VITEST_PROBE_COUNTS", ".test.tsx", (APP_REL, EVENTSTREAM_REL)),
    "focus": ("VITEST_PROBE_FOCUS", ".test.tsx", (FRAME_REL,)),
}


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t074_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T074 的标记（" + "、".join(missing) +
                       "），没有东西可测，未调用 npm；候选把跟随链与四处接线都放进去之后，"
                       "流水线才会运行 npm ci、Vitest 与探针")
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
                for key, (source_name, suffix, needed) in PROBES.items():
                    missing = [rel for rel in needed if not (REPO_ROOT / rel).is_file()]
                    if missing:
                        pipe.probe_skipped[key] = f"探针 {key} 要用的文件不存在，未运行：{missing}"
                        continue
                    uid = uuid.uuid4().hex[:12]
                    name = f"probe-{uid}-t074-{key}{suffix}"
                    probe_dir.mkdir(exist_ok=True)
                    path = probe_dir / name
                    written.append(path)
                    path.write_text(globals()[source_name], encoding="utf-8", newline="\n")
                    pipe.probe_files[key] = name
                    run_step("probe", [npm, "test", "--", f"gate-probe/{name}"], label=f"probe:{key}")
        else:
            pipe.stopped_reason = "npm ci（含 --offline 兑底）失败，后续步骤未运行"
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
        f"\n--- 输出尾部 ---\n{step.tail}")
    return step


def assert_probe_ok(pipe, key):
    """探针 key 在候选上全部通过：退出码 0、输出里有探针文件名、通过数不少于 it( 行数、没有失败跳过待办。"""
    assert pipe.ran, pipe.reason
    assert key not in pipe.probe_skipped, pipe.probe_skipped[key]
    step = assert_step_ok(pipe, f"probe:{key}")
    name = pipe.probe_files.get(key)
    assert name and name in step.out.replace("\\", "/"), \
        f"探针输出里没有探针文件名，可能没被 Vitest 选中：\n{step.tail}"
    want = len(re.findall(r"^\s*it\(", globals()[PROBES[key][0]], re.M))
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与 Vitest 探针
# ---------------------------------------------------------------------------

def test_q1_pipeline_steps_pass(pipeline):
    """Q1 / V01：npm 依赖（已在就跳过重装）、npm test 全绿（含执行端的新测试与全部既有测试）
    都退出 0；依赖文件一个字节没动；gate-probe/ 没有留下。"""
    assert any(pipeline.steps.get(k) is not None and pipeline.steps[k].code == 0
               for k in ("npm ci", "npm ci --offline")), \
        f"npm ci（含 --offline 兑底）未成功：{pipeline.stopped_reason or pipeline.reason}"
    step = assert_step_ok(pipeline, "npm test")
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m, f"npm test 输出里没有通过计数：\n{step.tail}"
    assert int(m.group(1)) > 0
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), \
        f"npm test 有失败、跳过或待办的用例：\n{step.tail}"
    assert pipeline.digests_before == pipeline.digests_after, \
        "npm 流水线不许改动 desktop/web/package.json 与 package-lock.json"
    assert not pipeline.gate_probe_left, "gate-probe/ 目录在探针后应清掉"


def test_q2_worktree_unchanged_by_pipeline(pipeline):
    """Q2（守卫）：流水线与探针前后 git status 相同；gate-probe/ 没有留下。"""
    assert pipeline.ran, pipeline.reason
    assert pipeline.status_before is not None and pipeline.status_after is not None
    appeared = sorted(pipeline.status_after - pipeline.status_before)
    gone = sorted(pipeline.status_before - pipeline.status_after)
    assert not appeared and not gone, f"git status 前后不同：新增 {appeared[:20]}，消失 {gone[:20]}"


def test_d01_filefollow_probe(pipeline):
    """D01、D02（合同 B3 规则 1–10）：探针一——首读、间隔取 poll_after_ms（含夹值）、句柄续读、空页、
    无游标即停、退避 2/4/8/16/30 秒共 5 次与成功清零、409 从头最多 3 次、stop／finish／loadMore／readNow、keepRecent。"""
    assert_probe_ok(pipeline, "filefollow")


def test_d02_api_probe(pipeline):
    """D03、D09（合同 B2）：探针二——followFile 的路径、查询（follow:'1'、cursor、follow 为假不带键）、时限 60、
    走 getRaw；夹具模式 400；reject 与非信封正文按失败信封；409 原样；readFile 不受影响。"""
    assert_probe_ok(pipeline, "api")


def test_d03_events_probe(pipeline):
    """D01、D02、D04、D08（合同 B4、B5）：探针三——真实模式下事件页签自己长、间隔与句柄、空页不追加、
    卸载无遗留计时器；离开运行中（props 或推送）补读一次不带 follow、跟随禁用、原因逐字；PREPARED 算运行中、
    已结束挂载不发 follow=1 的请求（至多一次不带 follow 的读、之后没有请求）；读不到时的出错块不写「返回退出码」、
    退避到最终失败「跟随已停止：…」、已显示的行保留。"""
    assert_probe_ok(pipeline, "events")


def test_d04_counts_probe(pipeline):
    """D05（合同 B6）：探针四——推来新状态两个计数跟着变（快照与增量）；旧的 getStatus 响应不覆盖推送得到的计数；
    夹具模式一条流都不建。"""
    assert_probe_ok(pipeline, "counts")


def test_d05_focus_probe(pipeline):
    """D06（合同 B7）：探针五——5 秒冷却、focus 与 visibilitychange 各读一次、在读不读（刷新中、旧数据保留）、
    隐藏不读、模态框不读、抽屉不算、卸载后不读、失败保留旧数据与原 phase 且不上报 error、真实模式一样生效。"""
    assert_probe_ok(pipeline, "focus")
