"""T066 战前门禁：attempt 结束、等待验收时，前端经宿主弹系统通知
（合同 t066-desktop-attempt-notify.v1，基线 e6085f085c——hostSettings 没有通知入口，
src/live/attemptNotices.ts 不存在，App 没接线，所以系统通知从来没响过）。

被测对象（合同「Behavior contract」的逐字语义）：

- ``desktop/web/src/live/hostSettings.ts``：``HostBridge`` 加 ``notify?`` 成员；
  ``export type NoticeKind``（两个 kind）；``hostHasNotify()`` 只判断不调用；
  ``hostNotify(kind)`` 只转交 kind 一个实参、信封原样、没有能力或同步抛错回 ``null``。
  既有导出与 T060 S06 / T063 S05 的记号一行不动。
- ``desktop/web/src/live/attemptNotices.ts``：只导出 ``startAttemptNotices``。启动门槛
  （真实模式且有 notify 才订阅）、第一份只记不发、判定表（变成 NEEDS_REVIEW 弹
  awaiting-review；从四个进行中状态离开且新状态不在该集合也不是 NEEDS_REVIEW 弹
  attempt-finished；其余不发）、按「最近一次见到的状态」去重、有焦点不发但记录照更、
  宿主失败一律吞掉、停止函数彻底复位。
- ``desktop/web/src/App.tsx``：``ServiceApp`` 里加一行 import 与
  ``useEffect(() => startAttemptNotices(), [])``，其余一行不动。
- 执行端新测试文件 ``desktop/web/tests/attempt-notices*.test.ts(x)`` 在位、不许
  skip/only/todo。

基线上这些记号与行为都不存在，所以失败落在「记号不在」与「流水线没跑」这类断言上，
不是收集失败：模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。
前端流水线（npm 依赖、Vitest、探针）放在 ``pipeline`` 会话级夹具里：全量 pytest 默认跳过
用到它的用例（点名运行本文件才跑）；候选里还没有本片的标记时夹具不调 npm（照 T057/T060/
T063 门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：hostSettings 的通知入口（S01）；attemptNotices
  的接线记号（S02）；App 的 import 与 useEffect（S03）；执行端新测试文件在位且干净（S04）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：npm 依赖（已在就跳过
  重装）、``npm test`` 全绿（含执行端的新测试文件）、两份 Vitest 探针逐条核对合同行为：
  - probe:units——hostHasNotify/hostNotify 的能力判据与实参、信封原样、同步抛错回 null、
    拒绝原样交回；startAttemptNotices 的启动门槛（夹具模式与没有 notify 都不建流）、
    第一份只记不发、两种 kind 的判定、进行中四态互变不发、非进行中出发不发、同一状态
    只发一次、中途第一次出现只记不发、同一份 status 同一 attempt 两行按行比、有焦点不发
    但记录照更、宿主同步抛错/拒绝/ok:false 都吞掉不留未处理 rejection、停止函数退订并
    彻底复位（停止后再启动第一份照样只记）。
  - probe:app——真实模式 + 假宿主 + 假流：没焦点时恰好调 1 次、参数是 awaiting-review；
    有焦点时 0 次；夹具模式下 0 次且一次流都不建；卸载后不再有通知。

门禁端按最合理读法定下的地方（交付信「下游须知」里列出，终审可改）：

- hostHasNotify 的判据不钉 ``=== 'function'`` 还是 ``!== 'function'``（合同写的是
  「typeof 的老口径」），只钉 ``typeof`` + ``notify`` + ``'function'`` 都在函数体里，
  行为由探针一钉（有 notify 回 true 且不调用、没有回 false）。
- ``NoticeKind`` 只钉两个成员都在（不逐字钉整行）：外壳以后加第三种 kind 时这里不该红。
- attemptNotices 的状态字面量与 kind 字面量都容许单双引号；「不起计时器、不读写存储」
  钉 ``setTimeout``/``setInterval``/``localStorage``/``sessionStorage`` 不出现（合同写明）。
- App 的 useEffect 容许 ``() => startAttemptNotices()`` 与 ``() => { return …; }`` 两种
  等价写法，但依赖数组必须是 ``[]`` 且返回值就是停止函数。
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

HOSTSETTINGS_REL = "desktop/web/src/live/hostSettings.ts"
NOTICES_REL = "desktop/web/src/live/attemptNotices.ts"
APP_REL = "desktop/web/src/App.tsx"
EVENTS_REL = "desktop/web/src/live/events.ts"
MODE_REL = "desktop/web/src/live/mode.ts"

#: 合同判定表的字面量：四个进行中状态 + 待验收。
IN_PROGRESS_STATES = ("PREPARING", "PREPARED", "RUNNING", "COLLECTING")
NOTICE_KINDS = ("attempt-finished", "awaiting-review")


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
    """断言仓库里的文件存在。基线上到这里就以断言失败。"""
    path = REPO_ROOT / rel
    assert path.is_file(), f"{rel} 不存在（基线上还没有实现）"
    return path


def tail_text(text, max_chars=3500, max_lines=45):
    text = _ANSI.sub("", text)
    lines = text.splitlines()[-max_lines:]
    joined = "\n".join(lines)
    return joined[-max_chars:]


#: TS 注释剥离（与 t005 起各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"]`)//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _match_bracket(text: str, open_at: int) -> int:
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


def _block_span(text: str, token: str):
    """token 形如 "export function hostNotify("：返回那个函数（含函数体）的文本；找不到回 None。"""
    at = text.find(token)
    if at < 0:
        return None
    open_at = text.find("{", at)
    end = _match_bracket(text, open_at)
    return None if end < 0 else text[at:end + 1]


def _iter_call_spans(text: str, token: str):
    """token 形如 "useEffect("：返回每次调用（含括号）的文本。"""
    spans = []
    at = text.find(token)
    while at >= 0:
        open_at = text.find("(", at + len(token) - 1)
        if open_at < 0:
            break
        end = _match_bracket(text, open_at)
        if end < 0:
            break
        spans.append(text[at:end + 1])
        at = text.find(token, end + 1)
    return spans


def _interface_block(text: str, name: str):
    """取 ``[export ]interface <name> {`` 到行首 ``}`` 的块。"""
    start = text.find(f"interface {name} {{")
    if start < 0:
        return None
    end = text.find("\n}", start)
    return None if end < 0 else text[start:end]


def _quoted(literal: str) -> str:
    return "['\"]" + re.escape(literal) + "['\"]"


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_hostsettings_notify_api():
    """S01 / D01：hostSettings 的通知入口——HostBridge.notify? 成员、NoticeKind 两个 kind、
    hostHasNotify 只判断（typeof 老口径）、hostNotify(kind: NoticeKind)；既有导出与记号照旧。"""
    need_file(HOSTSETTINGS_REL)
    text = read_rel(HOSTSETTINGS_REL)
    # HostBridge 加 notify? 成员（合同逐字写法，空白容许差异）
    bridge = _interface_block(text, "HostBridge")
    assert bridge, "hostSettings.ts 里要能找到 interface HostBridge"
    assert re.search(
        r"notify\?\s*:\s*\([^)]*kind[^)]*\)\s*=>\s*"
        r"(?:Promise<HostEnvelope>\s*\|\s*HostEnvelope|HostEnvelope\s*\|\s*Promise<HostEnvelope>)\s*;",
        bridge), ("HostBridge 要有成员 notify?: (kind: string) => Promise<HostEnvelope> | "
                  "HostEnvelope;（联合两侧次序不作要求）")
    # NoticeKind 只钉两个成员都在（不逐字钉整行：外壳以后加第三种 kind 时不该红在这里）
    kind_decl = re.search(r"export\s+type\s+NoticeKind[^;]*;", text)
    assert kind_decl, "hostSettings.ts 要有 export type NoticeKind = …;"
    for kind in NOTICE_KINDS:
        assert re.search(_quoted(kind), kind_decl.group(0)), \
            f"NoticeKind 里要有 {kind!r} 这一项"
    # hostHasNotify：只判断、typeof 老口径；不钉 === 还是 !==（行为由探针一钉）
    has_body = _block_span(text, "export function hostHasNotify(")
    assert has_body, "hostSettings.ts 要导出 export function hostHasNotify("
    for mark, why in (("notify", "要判断的是 notify 成员"),
                      ("typeof", "判据是 typeof 的老口径"),
                      ("'function'", "要跟字符串 'function' 比")):
        assert mark in has_body, f"hostHasNotify 的函数体里{why}"
    assert "hostBridge" in has_body, "hostHasNotify 要经 hostBridge() 读宿主"
    # hostNotify：参数类型 NoticeKind，转交 kind
    assert re.search(r"export\s+function\s+hostNotify\s*\(\s*kind\s*:\s*NoticeKind\s*\)", text), \
        "hostSettings.ts 要导出 export function hostNotify(kind: NoticeKind)"
    notify_body = _block_span(text, "export function hostNotify(")
    assert notify_body, "hostNotify 的函数体找不到"
    assert "hostBridge" in notify_body, "hostNotify 要经 hostBridge() 读宿主"
    assert re.search(r"\(\s*kind\s*\)", notify_body), \
        "hostNotify 只转交 kind 一个实参（实参转交的写法 (kind) 要在函数体里）"
    # 既有导出与记号一行不动（T060 S06 / T063 S05 的口径）
    for mark in ("hostOpenSettings", "hostHasOpenSettings", "hostGetAppearance",
                 "hostOnAppearance", "hostSaveTheme"):
        assert mark in text, f"hostSettings.ts 的既有导出 {mark} 不见了"
    envelope = _interface_block(text, "HostEnvelope")
    assert envelope and "value?" in envelope, "HostEnvelope 的 value? 要照旧"
    assert "themisHost" in text and "openSettings" in text
    # 禁项照旧：declare global、themisShell、import api
    assert not re.search(r"declare\s+global", text), "hostSettings.ts 不许 declare global"
    assert not re.search(r"window\s*\.\s*themisShell", text), "hostSettings.ts 不许读 window.themisShell"
    assert not re.search(r"from\s+'\.\./api'", text), "hostSettings.ts 不许 import api"


def test_s02_attempt_notices_module():
    """S02 / D02–D07：attemptNotices 模块在位——只经 live/events、live/mode、live/hostSettings
    接线；判定表的字面量（四态 + NEEDS_REVIEW + 两个 kind）、hasFocus、订阅与 getStatus；
    不起计时器、不读写存储（合同写明）。"""
    need_file(NOTICES_REL)
    text = read_rel(NOTICES_REL)
    assert re.search(r"export\s+function\s+startAttemptNotices\s*\(", text), \
        "attemptNotices.ts 要导出 export function startAttemptNotices("
    for path in ("./events", "./mode", "./hostSettings"):
        assert f"from '{path}'" in text, f"attemptNotices.ts 要从 '{path}' 接线"
    for name in ("liveEvents", "liveModeIsReal", "hostHasNotify", "hostNotify",
                 "subscribe", "getStatus"):
        assert name in text, f"attemptNotices.ts 里要引用 {name}"
    for state in IN_PROGRESS_STATES + ("NEEDS_REVIEW",):
        assert re.search(_quoted(state), text), f"判定表里要有状态字面量 {state!r}"
    for kind in NOTICE_KINDS:
        assert re.search(_quoted(kind), text), f"attemptNotices.ts 里要有 kind 字面量 {kind!r}"
    assert re.search(r"document\s*\.\s*hasFocus\s*\(", text), \
        "attemptNotices.ts 要用 document.hasFocus() 判焦点"
    for bad, why in ((r"localStorage", "不许读写 localStorage"),
                     (r"sessionStorage", "不许读写 sessionStorage"),
                     (r"setTimeout", "不起计时器（setTimeout 不许出现）"),
                     (r"setInterval", "不起计时器（setInterval 不许出现）")):
        assert not re.search(bad, strip_ts_comments(text)), f"attemptNotices.ts {why}"


def test_s03_app_wiring():
    """S03 / D08：App 只多一行 import 与一个 useEffect——依赖数组是 []，返回值就是停止函数。
    其余禁字样由 t034/t063 门禁管，这里不重复。"""
    need_file(APP_REL)
    text = read_rel(APP_REL)
    assert re.search(
        r"import\s*\{[^{}]*startAttemptNotices[^{}]*\}\s*from\s*'\./live/attemptNotices'",
        text), "App.tsx 要有 import { startAttemptNotices } from './live/attemptNotices'"
    wired = None
    for span in _iter_call_spans(strip_ts_comments(text), "useEffect("):
        if "startAttemptNotices(" in span and re.search(r",\s*\[\s*\]\s*\)", span):
            wired = span
            break
    assert wired, ("App.tsx 的 ServiceApp 里要有 useEffect(() => startAttemptNotices(), [])"
                   "（或等价的 () => { return startAttemptNotices(); } 写法），依赖数组是 []")


def test_s04_executor_tests_present():
    """S04 / D09：执行端的新测试文件 attempt-notices*.test.ts(x) 在位、有真用例，
    不许 skip/only/todo。"""
    tests_dir = WEB / "tests"
    found = []
    if tests_dir.is_dir():
        for pattern in ("attempt-notices*.test.ts", "attempt-notices*.test.tsx"):
            found.extend(sorted(tests_dir.glob(pattern)))
    assert found, ("desktop/web/tests/ 里要有 attempt-notices*.test.ts 或 .tsx"
                   "（执行端按合同第 5 步写的模块层与 App 接线用例）")
    for path in found:
        rel = str(path.relative_to(REPO_ROOT)).replace("\\", "/")
        text = _read(path)
        assert re.search(r"\b(?:it|test)\s*\(", text), f"{rel} 里要有 it( 或 test( 的用例"
        for bad in (r"\.skip\s*\(", r"\.only\s*\(", r"\.todo\s*\(",
                    r"\bxit\s*\(", r"\bfit\s*\("):
            assert not re.search(bad, text), f"{rel} 里不许出现 {bad}"


# ---------------------------------------------------------------------------
# Vitest 探针一：attemptNotices 模块层与 hostSettings 通知入口
# （写法照仓库里已绿的 desktop/web/tests/live-events-hook.test.tsx 与 live-pages-live.test.tsx：
#   真实模式开关用 vi.mock 把 liveModeIsReal 置真/置假；假流经 setEventStreamFactoryForTests
#   注入；jsdom 里 document.hasFocus() 默认 false，用 vi.spyOn 明确设定。）
# ---------------------------------------------------------------------------

VITEST_PROBE_UNITS = r'''// T066 门禁探针一：attemptNotices 模块层与 hostSettings 通知入口（合同 Behavior contract）。
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { setConnectionState } from '../src/live/connection';
import {
  liveEvents,
  setEventStreamFactoryForTests,
  type LiveStreamEvent,
  type LiveStreamHandle,
} from '../src/live/events';
import { hostHasNotify, hostNotify } from '../src/live/hostSettings';
import { startAttemptNotices } from '../src/live/attemptNotices';

const mode = { real: false };

vi.mock('../src/live/mode', () => ({
  liveModeIsReal: () => mode.real,
  liveClient: () => null,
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

function envelope(rows: unknown, ok = true): string {
  return JSON.stringify({
    ok,
    exit_code: ok ? 0 : null,
    data: ok ? rows : null,
    output: [],
    messages: ok ? [] : ['ERROR: 读 status 超时'],
    command: ['status'],
    elapsed_ms: 3,
  });
}

function row(attempt: string, state: string): any {
  return { attempt, state };
}

let stream: FakeStream | null = null;
let created = 0;
let seq = 100;

function install() {
  stream = null;
  created = 0;
  setEventStreamFactoryForTests(() => {
    created += 1;
    stream = new FakeStream();
    return stream as unknown as LiveStreamHandle;
  });
}

function push(type: 'snapshot' | 'update', rows: unknown, ok = true) {
  seq += 1;
  stream?.emit(type, String(seq), envelope(rows, ok));
}

let notify: any;
function hostWithNotify(impl?: (kind: string) => any) {
  notify = vi.fn(impl ?? ((kind: string) => Promise.resolve({ ok: true })));
  (window as any).themisHost = { notify };
  return notify;
}

const focus = { value: false };
const unhandled: unknown[] = [];
function onUnhandled(reason: unknown) {
  unhandled.push(reason);
}

async function drain() {
  for (let i = 0; i < 6; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
}

beforeAll(() => {
  process.on('unhandledRejection', onUnhandled);
});
afterAll(async () => {
  await drain();
  process.off('unhandledRejection', onUnhandled);
  expect(unhandled.length, '不许留下未处理的 rejection').toBe(0);
});
beforeEach(() => {
  focus.value = false;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focus.value);
  setConnectionState('connected');
  window.location.hash = '';
  install();
  mode.real = false;
  hostWithNotify();
});
afterEach(async () => {
  vi.restoreAllMocks();
  setEventStreamFactoryForTests(undefined);
  delete (window as any).themisHost;
  mode.real = false;
  setConnectionState('connected');
  for (let i = 0; i < 2; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
});

describe('hostSettings 的通知入口', () => {
  it('hostHasNotify：notify 是函数回 true、宿主不在或没有 notify 回 false；只判断、不调用', () => {
    hostWithNotify();
    expect(hostHasNotify()).toBe(true);
    (window as any).themisHost = {};
    expect(hostHasNotify()).toBe(false);
    delete (window as any).themisHost;
    expect(hostHasNotify()).toBe(false);
    expect(notify.mock.calls.length).toBe(0);
  });

  it('hostNotify：只转交 kind 一个实参、信封原样；没有能力回 null；同步抛错回 null；拒绝原样交回（不吞）', async () => {
    const marker = { ok: true, reason: 'kept', value: { theme: 'dark', density: 'standard' } };
    hostWithNotify(() => marker);
    const out = hostNotify('awaiting-review');
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    expect(await Promise.resolve(out)).toBe(marker);
    hostWithNotify(() => Promise.resolve(marker));
    expect(await Promise.resolve(hostNotify('attempt-finished'))).toBe(marker);
    (window as any).themisHost = {};
    expect(hostNotify('awaiting-review')).toBe(null);
    delete (window as any).themisHost;
    expect(hostNotify('awaiting-review')).toBe(null);
    hostWithNotify(() => {
      throw new Error('sync boom');
    });
    expect(hostNotify('awaiting-review')).toBe(null);
    const boom = new Error('async boom');
    hostWithNotify(() => Promise.reject(boom));
    await expect(hostNotify('attempt-finished')).rejects.toBe(boom);
    await drain();
    expect(unhandled.length).toBe(0);
  });
});

describe('startAttemptNotices：启动门槛', () => {
  it('夹具模式：一个订阅都不建（不建流）、不调宿主；停止函数可调用、可重复调', () => {
    mode.real = false;
    const stop = startAttemptNotices();
    expect(typeof stop).toBe('function');
    stop();
    stop();
    expect(created).toBe(0);
    expect(notify.mock.calls.length).toBe(0);
  });

  it('真实模式但宿主没有 notify（或宿主不在）：不建流、不订阅、不调宿主', () => {
    mode.real = true;
    (window as any).themisHost = {};
    startAttemptNotices()();
    expect(created, '真实模式下订阅会建流；一条都没建说明一个订阅都没建').toBe(0);
    delete (window as any).themisHost;
    startAttemptNotices()();
    expect(created).toBe(0);
    expect(notify.mock.calls.length).toBe(0);
  });
});

describe('startAttemptNotices：判定表', () => {
  it('第一份只记不发；变成 NEEDS_REVIEW 弹 awaiting-review，恰好一次', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a-1', 'RUNNING')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a-1', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('启动时 status 已在：只记不发；之后的变化照常比', () => {
    mode.real = true;
    const warm = liveEvents.subscribe(() => {});
    push('snapshot', [row('t/a-2', 'RUNNING')]);
    warm();
    const before = created;
    const stop = startAttemptNotices();
    expect(created).toBe(before + 1);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a-2', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('四个进行中状态各离开到集合外的终态：各弹一次 attempt-finished（多个 attempt 各调各的）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/p', 'PREPARING'), row('t/q', 'PREPARED'), row('t/r', 'RUNNING'), row('t/c', 'COLLECTING')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/p', 'INTEGRATED'), row('t/q', 'ABANDONED'), row('t/r', 'SUPERSEDED'), row('t/c', 'FAILED')]);
    expect(notify.mock.calls.length).toBe(4);
    expect(notify.mock.calls.every((call: any[]) => call.length === 1 && call[0] === 'attempt-finished')).toBe(true);
    stop();
  });

  it('进行中四态互变不发；NEEDS_REVIEW 出发的变化也不发', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING'), row('t/b', 'NEEDS_REVIEW')]);
    push('update', [row('t/a', 'PREPARING'), row('t/b', 'INTEGRATED')]);
    push('update', [row('t/a', 'COLLECTING'), row('t/b', 'ABANDONED')]);
    expect(notify.mock.calls.length).toBe(0);
    stop();
  });

  it('推送里状态没变不算变化：同一新状态只发一次（含重连后的同状态 snapshot）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    push('snapshot', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    stop();
  });

  it('断线重连后的 snapshot 照常与记录比：断线期间变了的发一次', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    expect(notify.mock.calls.length).toBe(0);
    push('snapshot', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('中途第一次出现的 attempt 只记不发（含直接以 NEEDS_REVIEW 出现的）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/old', 'RUNNING')]);
    push('update', [row('t/new', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/new', 'INTEGRATED')]);
    expect(notify.mock.calls.length).toBe(0);
    stop();
  });

  it('同一份 status 同一 attempt 两行：按行依次比（[RUNNING, NEEDS_REVIEW] 恰好一次）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [row('t/a', 'RUNNING'), row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });

  it('缺 attempt 或 state 的行、非字符串的行：跳过，不影响别的行', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [
      { state: 'NEEDS_REVIEW' },
      { attempt: 't/x' },
      { attempt: 1, state: 'NEEDS_REVIEW' },
      row('t/a', 'NEEDS_REVIEW'),
    ]);
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    stop();
  });
});

describe('焦点与宿主失败', () => {
  it('有焦点不发，但记录照更：焦点离开后不补发，之后的变化按已更新的记录比', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING')]);
    focus.value = true;
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    focus.value = false;
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(0);
    push('update', [row('t/a', 'INTEGRATED')]);
    expect(notify.mock.calls.length, '记录已更新到 NEEDS_REVIEW：不该再弹 attempt-finished').toBe(0);
    stop();
  });

  it('宿主同步抛错、Promise 被拒、回 ok:false：都照样调、不抛到页面、不留未处理的 rejection', async () => {
    mode.real = true;
    let calls = 0;
    hostWithNotify(() => {
      calls += 1;
      if (calls === 1) throw new Error('sync boom');
      if (calls === 2) return Promise.reject(new Error('async boom'));
      return { ok: false, reason: 'bad-kind' };
    });
    const stop = startAttemptNotices();
    push('snapshot', [row('t/a', 'RUNNING'), row('t/b', 'RUNNING'), row('t/c', 'RUNNING')]);
    push('update', [row('t/a', 'NEEDS_REVIEW'), row('t/b', 'INTEGRATED'), row('t/c', 'ABANDONED')]);
    expect(notify.mock.calls.length).toBe(3);
    await drain();
    expect(unhandled.length).toBe(0);
    stop();
    stop();
  });
});

describe('停止函数', () => {
  it('停止退订（最后一个订阅者离开关流）、可重复调；再启动从头开始（第一份照样只记）', () => {
    mode.real = true;
    const stop = startAttemptNotices();
    expect(created).toBe(1);
    push('snapshot', [row('t/a', 'RUNNING')]);
    push('update', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length).toBe(1);
    stop();
    stop();
    expect((stream as FakeStream).closed).toBe(true);
    const stop2 = startAttemptNotices();
    expect(created).toBe(2);
    push('snapshot', [row('t/a', 'NEEDS_REVIEW')]);
    expect(notify.mock.calls.length, '记录已清空：新会话的第一份只记不发').toBe(1);
    push('update', [row('t/a', 'INTEGRATED')]);
    expect(notify.mock.calls.length).toBe(1);
    stop2();
  });
});
'''


# ---------------------------------------------------------------------------
# Vitest 探针二：App 接线（真实模式 + 假宿主 + 假流；夹具模式对照）
# ---------------------------------------------------------------------------

VITEST_PROBE_APP = r'''// T066 门禁探针二：ServiceApp 里 useEffect(() => startAttemptNotices(), []) 的接线
//（合同 Behavior contract 第 3 条与 D04/D06）。写法照 live-pages-live.test.tsx。
import * as React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import statusJson from '../src/mock/status.json';
import { setConnectionState } from '../src/live/connection';
import {
  setEventStreamFactoryForTests,
  type LiveStreamEvent,
  type LiveStreamHandle,
} from '../src/live/events';

const RUNNING = 'ui-readonly-api/attempt-001';
const mode = { real: true };

vi.mock('../src/live/mode', () => ({
  liveModeIsReal: () => mode.real,
  liveClient: () => null,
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

function envelope(rows: unknown, ok = true): string {
  return JSON.stringify({
    ok,
    exit_code: ok ? 0 : null,
    data: ok ? rows : null,
    output: [],
    messages: ok ? [] : ['ERROR: 读 status 超时'],
    command: ['status'],
    elapsed_ms: 3,
  });
}

function rowsWith(state: string): any[] {
  return (statusJson as any[]).map((r) => (r.attempt === RUNNING ? { ...r, state } : r));
}

let stream: FakeStream | null = null;
let created = 0;
let seq = 200;

function install() {
  stream = null;
  created = 0;
  setEventStreamFactoryForTests(() => {
    created += 1;
    stream = new FakeStream();
    return stream as unknown as LiveStreamHandle;
  });
}

function push(type: 'snapshot' | 'update', rows: unknown) {
  seq += 1;
  stream?.emit(type, String(seq), envelope(rows));
}

let notify: any;
const focus = { value: false };

async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

async function mountApp() {
  window.location.hash = '#/overview';
  const out = render(<App />);
  await settle();
  return out;
}

beforeEach(() => {
  mode.real = true;
  focus.value = false;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => focus.value);
  notify = vi.fn(() => Promise.resolve({ ok: true }));
  (window as any).themisHost = { notify };
  setConnectionState('connected');
  window.location.hash = '';
  install();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as any).themisHost;
  setEventStreamFactoryForTests(undefined);
  setConnectionState('connected');
  window.location.hash = '';
  for (let i = 0; i < 2; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
});

describe('服务窗口经宿主弹通知（App 接线）', () => {
  it('没焦点：打开时的状态只记不发；RUNNING → NEEDS_REVIEW 恰好调 1 次、实参是 awaiting-review', async () => {
    const r = await mountApp();
    expect(created).toBeGreaterThanOrEqual(1);
    push('snapshot', rowsWith('RUNNING'));
    expect(notify.mock.calls.length).toBe(0);
    push('update', rowsWith('NEEDS_REVIEW'));
    expect(notify.mock.calls.length).toBe(1);
    expect(notify.mock.calls[0]).toEqual(['awaiting-review']);
    r.unmount();
  });

  it('有焦点：一次都不调；卸载之后不再有通知', async () => {
    focus.value = true;
    const r = await mountApp();
    push('snapshot', rowsWith('RUNNING'));
    push('update', rowsWith('NEEDS_REVIEW'));
    expect(notify.mock.calls.length).toBe(0);
    // 记录被压下那次照更（NEEDS_REVIEW→RUNNING 不该弹）；把记录拨回进行中，给卸载检查留一条该发的变化
    push('update', rowsWith('RUNNING'));
    expect(notify.mock.calls.length).toBe(0);
    r.unmount();
    focus.value = false;
    push('update', rowsWith('INTEGRATED'));
    expect(notify.mock.calls.length, '卸载后退订：RUNNING → INTEGRATED 这种该发的变化也不再发').toBe(0);
  });

  it('夹具模式：一条流都不建、一次宿主都不调', async () => {
    mode.real = false;
    const r = await mountApp();
    expect(created).toBe(0);
    expect(notify.mock.calls.length).toBe(0);
    r.unmount();
  });
});
'''


# ---------------------------------------------------------------------------
# 会话级夹具：npm 流水线 + Vitest 探针（照 T057/T060/T063 门禁的写法；
# 候选里还没有本片标记时不调 npm）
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


def t066_marker_present():
    """候选里是否已有 T066 的标记（新模块与两处接线）：没有就不起 npm（T042 的教训）。"""
    marks = {}
    for rel, needle in ((NOTICES_REL, "export function startAttemptNotices"),
                        (HOSTSETTINGS_REL, "hostHasNotify"),
                        (APP_REL, "startAttemptNotices")):
        path = REPO_ROOT / rel
        marks[rel] = needle in _read(path) if path.is_file() else False
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")

# G01 的超时是 600s：夹具总预算压在 580s 以内（照 T057/T060/T063 门禁）
PIPELINE_BUDGET = 580
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 150}

#: 探针 key → （探针源码，落地文件名的后缀，要用的仓库文件）
PROBES = {
    "units": ("VITEST_PROBE_UNITS", ".test.ts", (NOTICES_REL, HOSTSETTINGS_REL, EVENTS_REL, MODE_REL)),
    "app": ("VITEST_PROBE_APP", ".test.tsx", (NOTICES_REL, APP_REL)),
}


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t066_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T066 的标记（" + "、".join(missing) +
                       "），没有东西可测，未调用 npm；候选把入口与接线都放进去之后，"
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
                    name = f"probe-{uid}-t066-{key}{suffix}"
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


def probe_count(source):
    return len(re.findall(r"^\s*it\(", source, re.M))


def assert_probe_ok(pipe, key):
    """探针 key 在候选上全部通过：退出码 0、输出里有探针文件名、通过数不少于 it( 行数、没有失败跳过待办。"""
    assert pipe.ran, pipe.reason
    assert key not in pipe.probe_skipped, pipe.probe_skipped[key]
    step = assert_step_ok(pipe, f"probe:{key}")
    name = pipe.probe_files.get(key)
    assert name and name in step.out.replace("\\", "/"), \
        f"探针输出里没有探针文件名，可能没被 Vitest 选中：\n{step.tail}"
    want = probe_count(globals()[PROBES[key][0]])
    m = re.search(r"Tests\s+(?:.*\|\s*)?(\d+) passed", step.out)
    assert m and int(m.group(1)) >= want, f"探针 {key} 应至少有 {want} 条通过：\n{step.tail}"
    assert not re.search(r"Tests\s+.*\b(failed|skipped|todo)\b", step.out), f"探针 {key} 有失败或跳过：\n{step.tail}"


# ---------------------------------------------------------------------------
# Q / D 系列：流水线断言与 Vitest 探针
# ---------------------------------------------------------------------------

def test_q1_pipeline_steps_pass(pipeline):
    """Q1 / V01：npm 依赖（已在就跳过重装）、npm test 全绿（含执行端新测试与全部既有测试）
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


def test_d01_units_probe(pipeline):
    """D01–D07 / D10：探针一——hostHasNotify/hostNotify 的能力判据、实参与信封；
    启动门槛；第一份只记；判定表（两种 kind、四态互变、非进行中出发、同一状态一次、
    中途出现、同 status 两行、坏行跳过、重连 snapshot）；焦点；宿主失败吞掉；停止与再启动。"""
    assert_probe_ok(pipeline, "units")


def test_d02_app_probe(pipeline):
    """D04、D06、D08 / D10：探针二——真实模式 + 假宿主 + 假流：没焦点恰好一次
    awaiting-review；有焦点 0 次；卸载后退订；夹具模式 0 次且一条流都不建。"""
    assert_probe_ok(pipeline, "app")
