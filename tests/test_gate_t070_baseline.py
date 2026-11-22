# -*- coding: utf-8 -*-
"""T070 战前门禁：凭据页的 [录入…] 接通——真实模式（liveClient() 不为 null）且宿主提供 openSecretWindow 时
每行 [录入…] 可点，点下去经服务建一次性录入作业（POST /api/v1/secrets/<name>/entry，30 秒）、调宿主开凭据小窗口、
每 1000 毫秒轮询 GET /api/v1/jobs/<id>（15 秒）到终态，终态后重取一次凭据清单并在那一行显示一句结果
（合同 t070-desktop-secret-entry.v1，基线 d7450386——凭据页每行还是 DisabledAction label="录入…"，
没有 hostSecrets.ts，也没有 secrets-entry.ts）。

被测对象（合同「Behavior contract」，不按规划报告的占位名）：

- ``desktop/web/src/live/hostSecrets.ts``（新文件，路径合同钉死）：``hostHasSecretWindow`` /
  ``hostOpenSecretWindow``（名字与形状合同钉死）；能力判据是 ``typeof …openSecretWindow === 'function'``，
  只判断不调用；开窗的同步抛错 / promise 拒绝 / 回值形状不对都收敛成 ``internal``，宿主不在回 ``unavailable``，
  ``{ok:true}`` 与 ``{ok:false,reason:非空字符串}`` 原样，只转交 url、jobId 两个实参，永不 reject；
  文件里不读 themisShell、不 declare global、不碰 storage、不从 api 引入任何东西。
- ``desktop/web/src/pages/readonly2/secrets-entry.ts``（新文件，路径合同钉死）：``canStartSecretEntry`` /
  ``runSecretEntry``（``SecretEntryOutcome`` 五态 succeeded/cancelled/failed/timed_out/error，名字与形状合同钉死）；
  只用 liveClient() 发请求（对 ../../api 只许 import type）；建作业与取消的时限 30 秒、查询 15 秒、
  正文零键 {}；非 201 与查询失败的取消息规则（七字段信封 → messages 第一条；{job:{envelope}} →
  envelope.messages 第一条；都不是 → ERROR: 服务返回 HTTP n）；201 形状不合时若取得到 job.id 先取消一次；
  开窗失败先取消一次（结果一概不管）再给「没能打开凭据窗口：…」（busy/load-failed/bad-args 三句合同写死），
  不轮询；轮询单条 setTimeout 链、第一次 1000 毫秒之后；停止信号后清计时器、不再发请求、Promise 不兑现。
- ``desktop/web/src/pages/readonly2/secrets-SecretsView.tsx``：``reload?`` 可选属性（旧的
  ``<SecretsView data={data} />`` 写法照旧可用）；四种按钮形态（判定顺序即合同顺序）：不能录入或名字是
  遮蔽占位 → DisabledAction（提示三选一：夹具模式缺省「第二阶段接入」、遮蔽「名字是遮蔽占位，不能录入」、
  真实模式无宿主「当前环境没有凭据窗口能力」）；本行录入中 → Button loading loadingText「录入中…」；
  别的行录入中 → Button disabled；其余 → 可点 Button。四种形态都保留 ExternalLinkIcon 14。结果短句只显示
  最近一次结束的那一行、在该行操作格里按钮之后、超过 40 字在代码里截断加「…」、不写 role=status、
  不用内联 style、结果用普通 span（不加新 CSS 类）；开始新的录入时清掉；卸载时 AbortController.abort()；
  终态后调一次 reload?.()。
- ``desktop/web/src/pages/SecretsPage.tsx``：children 改成 ``(data, reload) => <SecretsView data={data}
  reload={reload} />``；load=listSecrets、isEmpty、refreshLabel「重新检查」、title、description、empty 一律不动
  （readonly2-static.test.ts:62-79 与 t010 :746 盯着）。
- 执行端的两份新包内测试在位：``desktop/web/tests/live-host-secrets.test.ts`` 与
  ``desktop/web/tests/secrets-entry.test.tsx``（有用例、不 skip/only/todo）。

基线上这些文件与记号都不存在，所以失败落在「文件/记号不在」与「流水线没跑」这类断言上，不是收集失败：
模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。前端流水线（npm 依赖、Vitest、探针）放在
``pipeline`` 会话级夹具里：全量 pytest 默认跳过用到它的用例（点名运行本文件才跑）；候选里还没有本片的
标记时夹具不调 npm（照 T057/T060/T063/T069 门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：hostSecrets 的形状与禁字（S01）；secrets-entry 的导出、路径、
  文案与 api 只许 import type（S02）；视图的 reload 属性、四种形态的接线与禁字（S03）；SecretsPage 的
  children 接线与不动的旧行（S04）；两份新包内测试在位且不 skip（S05）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：npm 依赖（已在就跳过重装）、``npm test``
  全绿、三份 Vitest 探针逐条核对合同行为：
  - probe:host——能力判据（宿主不在、成员不是函数、是函数且不调用）；开窗的 unavailable/internal 收敛、
    形状不对的四种子形、{ok:true} 与 {ok:false,reason} 原样、只转交两个实参。
  - probe:entry——保存成功（路径、正文 {}、时限 30/15、第一次查询在 1000 毫秒之后、实参 url/jobId）、
    名字 encodeURIComponent；四个终态的文案与兜底；非 201 的四种取消息规则与 reject 原文；201 形状不合法
    （取消恰好一次 / 不取消）；开窗 busy（取消恰好一次、作业号对、不轮询）与 load-failed/bad-args/别的词、
    取消结果一概不管；查询非 200 / 正文不合法 / reject；停止信号（开窗后 abort、一开始就 aborted）；
    canStartSecretEntry 的三种组合。
  - probe:view——四种按钮形态（可点、遮蔽行、无宿主、夹具模式）、不传 reload 照旧可用；进行中本行
    loading「录入中…」别的行禁用；终态后本行一条结果（普通 span、无 class、无 role、按钮之后）、reload
    恰好一次且未到终态不调；超 40 字截断加「…」；开始新录入清掉旧结果；开窗失败显示一句且不轮询不重取；
    卸载后不再发请求。

门禁端按最合理读法定下的地方（交付信「下游须知」里列出，终审可改）：

- S02 的时限 30/15/30 与轮询节奏不在静态断言里钉（写法可以抽常量），由探针在假 LiveClient 上核对
  postRaw/getRaw 收到的第三个实参与第一次查询的时序。
- S03 只要求「调一次 reload」这一行为（``reload?.()`` 或 ``if (reload)`` 都认）；结果短句「普通 span、
  不加新 CSS 类」由探针在 DOM 上核对（class 与 role 都缺省），不在源码里钉 JSX 写法。
- 夹具模式下遮蔽行的提示不在本门禁钉（合同三选一的顺序把夹具模式排在遮蔽之前，但 t010:3191 只在无遮蔽
  行的夹具数据上钉「第二阶段接入」；这条留给包内测试，探针只在真实模式下核对遮蔽行的提示）。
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

HOST_REL = "desktop/web/src/live/hostSecrets.ts"
ENTRY_REL = "desktop/web/src/pages/readonly2/secrets-entry.ts"
VIEW_REL = "desktop/web/src/pages/readonly2/secrets-SecretsView.tsx"
PAGE_REL = "desktop/web/src/pages/SecretsPage.tsx"
PKG_HOST_TEST_REL = "desktop/web/tests/live-host-secrets.test.ts"
PKG_ENTRY_TEST_REL = "desktop/web/tests/secrets-entry.test.tsx"

#: 合同第二节钉死、必须出现在 secrets-entry.ts 里的文案（逐字；「已保存」「已取消」是终态短句本体）。
ENTRY_MESSAGES = (
    "没有可用的服务连接",
    "录入作业的回应不合法",
    "没能打开凭据窗口：",
    "已经开着另一个凭据窗口",
    "凭据窗口加载失败",
    "参数不对",
    "录入作业的查询回应不合法",
    "已保存",
    "已取消",
    "录入作业失败",
    "录入作业超时",
    "ERROR: 服务返回 HTTP ",
)

#: SecretEntryOutcome 的五个 kind（合同钉死的字面量写法）。
OUTCOME_KINDS = ("'succeeded'", "'cancelled'", "'failed'", "'timed_out'", "'error'")

#: 合同第三节钉死、必须出现在视图里的两句新提示（夹具模式的「第二阶段接入」由 DisabledAction 缺省提供）。
VIEW_TIPS = ("名字是遮蔽占位，不能录入", "当前环境没有凭据窗口能力")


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


#: TS 注释剥离（与 t005–t069 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_host_readpoint_shape():
    """S01 / D01：hostSecrets.ts 在位——导出名字与形状照合同钉死；能力判据是
    typeof …openSecretWindow === 'function'（themisHost 是对象才算）；文件里不读 themisShell、
    不 declare global、不碰两个 storage、不从 api 引入任何东西（连 import type 也不需要）。"""
    need_file(HOST_REL)
    text = read_rel(HOST_REL)
    code = strip_ts_comments(text)
    assert "export type HostSecretWindowResult" in text, \
        "hostSecrets.ts 要导出合同钉死的 HostSecretWindowResult（{ok:true}|{ok:false,reason}）"
    assert "export function hostHasSecretWindow" in text, "hostSecrets.ts 要导出 hostHasSecretWindow"
    assert "export function hostOpenSecretWindow" in text, "hostSecrets.ts 要导出 hostOpenSecretWindow"
    assert re.search(r"typeof\s+[A-Za-z0-9_$.?]*openSecretWindow\s*===\s*['\"]function['\"]", code), \
        "能力判据要写成 typeof <宿主>.openSecretWindow === 'function'（照 hostRepos.ts 的读法）"
    assert "themisHost" in code, "照 hostRepos.ts：用类型断言取 window.themisHost"
    for bad in ("themisShell", "declare global", "localStorage", "sessionStorage"):
        assert bad not in code, f"hostSecrets.ts 里不许出现 {bad}（合同第一节）"
    assert not re.search(r"from\s+'(?:\.\./)+api'", code), \
        "hostSecrets.ts 不 import api（合同第一节：不 import api）"


def test_s02_entry_flow_shape():
    """S02 / D01、D02：secrets-entry.ts 在位——导出 canStartSecretEntry / runSecretEntry 与
    SecretEntryOutcome 五态；只用 liveClient()（对 ../../api 只许 import type）；路径按
    /api/v1/secrets/<encodeURIComponent(name)>/entry 与 /api/v1/jobs/<id>(/cancel) 拼；
    轮询是 setTimeout 链；合同钉死的十二句文案逐字在文件里。时限与节奏由探针核对，不在源码层钉。"""
    need_file(ENTRY_REL)
    text = read_rel(ENTRY_REL)
    code = strip_ts_comments(text)
    assert "export type SecretEntryOutcome" in text, "secrets-entry.ts 要导出合同钉死的 SecretEntryOutcome"
    assert "export function canStartSecretEntry" in text, "secrets-entry.ts 要导出 canStartSecretEntry"
    assert "export function runSecretEntry" in text, "secrets-entry.ts 要导出 runSecretEntry"
    for kind in OUTCOME_KINDS:
        assert kind in code, f"SecretEntryOutcome 的 kind 要含 {kind}（五态）"
    assert "liveClient" in code, "录入流程只用 liveClient() 发请求"
    assert "hostHasSecretWindow" in code and "hostOpenSecretWindow" in code, \
        "流程要经 live/hostSecrets 的两个宿主读取点"
    assert "encodeURIComponent" in code, "名字要 encodeURIComponent 后拼路径"
    assert re.search(r"['\"]\/api\/v1\/secrets\/['\"]", code), "建作业的路径前缀 /api/v1/secrets/ 要在文件里"
    assert re.search(r"['\"]\/api\/v1\/jobs\/['\"]", code), "查作业/取消的路径前缀 /api/v1/jobs/ 要在文件里"
    assert "/entry" in code and "/cancel" in code, "路径的 /entry 与 /cancel 段都要在文件里"
    assert "isEnvelope" in code, "取消息规则要用 isEnvelope 判七字段信封（照 common-readers.ts）"
    assert "setTimeout" in code and "1000" in code, "轮询照 pollJob：单条 setTimeout 链，1000 毫秒一次"
    for message in ENTRY_MESSAGES:
        assert message in code, f"合同钉死的文案要逐字出现在 secrets-entry.ts：{message}"
    for m in re.finditer(r"""import\s+([^;]*?)\s+from\s+['"](?:\.\./)+api['"]""", code, re.S):
        spec = m.group(1).strip()
        items = [s.strip() for s in spec.strip("{} \n").split(",") if s.strip()] if spec.startswith("{") else []
        type_only = spec.startswith("type ") or (items and all(s.startswith("type ") for s in items))
        assert type_only, f"secrets-entry.ts 对 api.ts 只许 import type：{m.group(0)[:80]}"


def test_s03_view_shapes():
    """S03 / D01、D03：视图——reload 是可选属性；从 './secrets-entry' 引入 canStartSecretEntry /
    runSecretEntry；遮蔽行用 isMaskedPlaceholder 判；两句新提示与「录入中…」逐字在文件里；卸载发停止信号
    （AbortController + abort）；轮询到终态后调一次 reload；ExternalLinkIcon 与 DisabledAction 都保留；
    不写 role=status、不用内联 style（合同第五节：不改任何 CSS，结果短句用普通 span）。"""
    need_file(VIEW_REL)
    text = read_rel(VIEW_REL)
    code = strip_ts_comments(text)
    assert re.search(r"reload\s*\?", text), "SecretsView 的 reload 是可选属性（旧写法 <SecretsView data/> 照旧可用）"
    assert re.search(r"""from\s+['\"]\./secrets-entry['\"]""", text), "视图要从 './secrets-entry' 引入录入流程"
    assert "canStartSecretEntry" in code, "按钮形态要经 canStartSecretEntry() 判定"
    assert "runSecretEntry" in code, "onClick 要启动 runSecretEntry"
    assert "isMaskedPlaceholder" in code, "名字是遮蔽占位的行仍走 DisabledAction"
    for tip in VIEW_TIPS:
        assert tip in code, f"合同钉死的提示要逐字出现在视图里：{tip}"
    assert "录入中…" in code, "本行录入中的 loadingText 是「录入中…」"
    assert "AbortController" in code, "卸载要经 AbortController 发停止信号"
    assert re.search(r"\.abort\(\)", code), "卸载时要调 abort()"
    assert re.search(r"reload\s*\?\.\s*\(\)|if\s*\(reload\)", code), "轮询到终态后要调一次 reload"
    assert "ExternalLinkIcon" in code, "四种形态都保留 ExternalLinkIcon 14（t014 :117）"
    assert "DisabledAction" in code, "禁用形态仍用 DisabledAction（提示经 reason 传入）"
    assert re.search(r"<Button\b", code), "可点 / loading / 别的行禁用这三种形态用 Button"
    assert not re.search(r"""role\s*=\s*["']status["']""", code), "结果短句不写 role=status（t010 :513 禁）"
    assert not re.search(r"style\s*=\s*[{\"']", code), "视图不用内联 style（合同第五节）"


def test_s04_page_wiring():
    """S04 / D01：SecretsPage 的 children 接上 reload——(data, reload) => <SecretsView data={data}
    reload={reload} />；load=listSecrets、isEmpty、refreshLabel「重新检查」、title、description、empty
    这些旧行一个字不改（readonly2-static.test.ts:62-79 与 t010 :746 盯着）。"""
    need_file(PAGE_REL)
    text = read_rel(PAGE_REL)
    assert re.search(r"\{\(data,\s*reload\)\s*=>", text), "children 要收到 (data, reload) 两个参数"
    assert re.search(r"reload\s*=\s*\{\s*reload\s*\}", text), "<SecretsView … reload={reload} /> 要把 reload 传下去"
    assert "load={listSecrets}" in text, "load=listSecrets 不动"
    assert "isEmpty={isSecretsEmpty}" in text, "isEmpty={isSecretsEmpty} 不动"
    assert re.search(r"""refreshLabel\s*=\s*["']重新检查["']""", text), "刷新钮仍叫「重新检查」"
    assert "还没有要检查的凭据变量" in text, "空态标题不动"
    assert "这里只显示每个环境变量在哪一层找到，从不显示值" in text, "description 不动"


def test_s05_new_pkg_tests():
    """S05 / 合同第六节：执行端的两份新包内测试在位——live-host-secrets.test.ts（引 hostSecrets）与
    secrets-entry.test.tsx（引录入流程或视图），都有实打实的用例，不 skip/only/todo。"""
    need_file(PKG_HOST_TEST_REL)
    host_test = read_rel(PKG_HOST_TEST_REL)
    assert re.search(r"^\s*it\(", host_test, re.M), "live-host-secrets.test.ts 要有用例"
    assert "hostSecrets" in host_test, "live-host-secrets.test.ts 要从 live/hostSecrets 引被测对象"
    need_file(PKG_ENTRY_TEST_REL)
    entry_test = read_rel(PKG_ENTRY_TEST_REL)
    assert re.search(r"^\s*it\(", entry_test, re.M), "secrets-entry.test.tsx 要有用例"
    assert "secrets-entry" in entry_test or "secrets-SecretsView" in entry_test, \
        "secrets-entry.test.tsx 要测录入流程（secrets-entry）或视图（secrets-SecretsView）"
    for label, text in (("live-host-secrets.test.ts", host_test), ("secrets-entry.test.tsx", entry_test)):
        for pattern in (r"\.\s*skip\s*\(", r"\.\s*only\s*\(", r"\.\s*todo\s*\(", r"\bxit\s*\(", r"\bxdescribe\s*\("):
            assert not re.search(pattern, text), f"{label} 不许出现 {pattern}（合同第六节：不用 skip/only/todo）"


# ---------------------------------------------------------------------------
# Vitest 探针一：hostSecrets 的能力判据与 hostOpenSecretWindow 的失败收敛（合同第一节）
# ---------------------------------------------------------------------------

VITEST_PROBE_HOST = r'''// T070 门禁探针一：hostSecrets 的能力判据（typeof openSecretWindow === 'function'，只判断不调用）与
// hostOpenSecretWindow 的失败收敛（unavailable / internal / 原样透传、只转交两个实参、永不 reject）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostHasSecretWindow, hostOpenSecretWindow } from '../src/live/hostSecrets';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);

function installHost(open: unknown) {
  const host: any = { openSecretWindow: open };
  (window as any).themisHost = host;
  return host;
}
function dropHost() { delete (window as any).themisHost; }

beforeEach(dropHost);
afterEach(dropHost);

describe('hostSecrets：能力判据', () => {
  it('没有宿主：hostHasSecretWindow() 为 false；openSecretWindow 回 unavailable，不 reject', async () => {
    expect(hostHasSecretWindow()).toBe(false);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('宿主在但 openSecretWindow 不是函数（数字 / 对象）：仍 false；回 unavailable', async () => {
    installHost(5);
    expect(hostHasSecretWindow(), '成员是数字').toBe(false);
    installHost({});
    expect(hostHasSecretWindow(), '成员是对象').toBe(false);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('是函数：true；hostHasSecretWindow 只判断不调用（次数 0）', () => {
    const host = installHost(vi.fn(async () => ({ ok: true })));
    expect(hostHasSecretWindow()).toBe(true);
    expect((host.openSecretWindow as any).mock.calls.length, '能力判定绝不调用').toBe(0);
  });
});

describe('hostSecrets：hostOpenSecretWindow', () => {
  it('{ok:true} 原样；只转交两个实参、url 在前 jobId 在后', async () => {
    const fn = vi.fn(async () => ({ ok: true }));
    installHost(fn);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-9')).resolves.toEqual({ ok: true });
    expect(fn.mock.calls).toEqual([[FAKE_URL, 'job-9']]);
  });

  it('同步抛错 → internal；promise 拒绝 → internal', async () => {
    installHost(() => { throw new Error('boom'); });
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(() => Promise.reject(new Error('nope')));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
  });

  it('回值形状不对（null / ok 非布尔 / ok:false 且 reason 空串 / reason 非字符串）→ internal', async () => {
    installHost(async () => null);
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(async () => ({ ok: 'true' }));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(async () => ({ ok: false, reason: '' }));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
    installHost(async () => ({ ok: false, reason: 5 }));
    await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason: 'internal' });
  });

  it('{ok:false,reason} 原样透传（外壳的三个失败词各试一次）', async () => {
    for (const reason of ['busy', 'load-failed', 'bad-args']) {
      installHost(async () => ({ ok: false, reason }));
      await expect(hostOpenSecretWindow(FAKE_URL, 'job-1')).resolves.toEqual({ ok: false, reason });
    }
  });
});
'''


# ---------------------------------------------------------------------------
# Vitest 探针二：runSecretEntry 的流程（合同第二节，用假 LiveClient 直接调）
# ---------------------------------------------------------------------------

VITEST_PROBE_ENTRY = r'''// T070 门禁探针二：runSecretEntry——建作业（POST /api/v1/secrets/<encodeURIComponent(name)>/entry，
// 正文 {}、时限 30 秒）→ 开窗（url、jobId 两个实参）→ 每 1000 毫秒查一次（GET /api/v1/jobs/<id>，15 秒），
// 非 201 / 形状不合法 / 开窗失败 / 查询失败按合同的取消息规则与固定文案收尾；开窗失败先取消一次（30 秒，
// 结果一概不管）；停止信号后不再发任何请求、Promise 不兑现。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canStartSecretEntry, runSecretEntry } from '../src/pages/readonly2/secrets-entry';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);

interface RawReply { status: number; body: unknown; }
type Script = RawReply | Error;
interface Scenario { create?: Script; cancel?: Script; polls?: Script[]; window?: () => unknown; }

let scenario: Scenario = {};
const calls = {
  postRaw: [] as Array<{ path: string; body: unknown; timeout?: number }>,
  getRaw: [] as Array<{ path: string; query?: unknown; timeout?: number }>,
};

function take(step: Script | undefined): Promise<RawReply> {
  if (step instanceof Error) return Promise.reject(step);
  if (!step) return Promise.reject(new Error('探针脚本里没有这一步的回应'));
  return Promise.resolve(step);
}

const fakeClient = {
  get: () => Promise.reject(new Error('探针不应调用 client.get')),
  post: () => Promise.reject(new Error('探针不应调用 client.post')),
  postRaw(path: string, body: unknown, timeoutSeconds?: number): Promise<RawReply> {
    calls.postRaw.push({ path, body, timeout: timeoutSeconds });
    return take(path.indexOf('/cancel') >= 0 ? scenario.cancel : scenario.create);
  },
  getRaw(path: string, query?: unknown, timeoutSeconds?: number): Promise<RawReply> {
    calls.getRaw.push({ path, query, timeout: timeoutSeconds });
    const polls = scenario.polls ?? [];
    return take(polls.length > 0 ? polls.shift() : undefined);
  },
};

function installWindow(impl: (...args: any[]) => unknown) {
  const fn = vi.fn(impl);
  (window as any).themisHost = { openSecretWindow: fn };
  return fn;
}

function envelopeOf(messages: string[]): unknown {
  return { ok: false, exit_code: null, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}
function jobOf(state: string, envelope: unknown, id = 'job-1'): unknown {
  return { id, kind: 'secret_entry', state, reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope };
}
function created(job: unknown = jobOf('queued', null), url: unknown = FAKE_URL): Script {
  return { status: 201, body: { job, url } };
}
async function drain(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}
function reset(step: Scenario): void {
  scenario = step;
  calls.postRaw.length = 0;
  calls.getRaw.length = 0;
}

let openFn: any = null;

beforeEach(() => {
  reset({});
  openFn = installWindow(async () => ({ ok: true }));
  setLiveClientForTests(fakeClient as unknown as LiveClient);
  vi.useFakeTimers();
});
afterEach(() => {
  setLiveClientForTests(undefined);
  delete (window as any).themisHost;
  vi.useRealTimers();
});

describe('runSecretEntry：建作业 → 开窗 → 轮询', () => {
  it('保存成功：建作业（{}、30 秒）→ 开窗（url、jobId）→ 1000 毫秒后第一次查询（15 秒）→ succeeded → 「已保存」', async () => {
    reset({
      create: created(),
      polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }],
    });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    expect(calls.postRaw).toEqual([{ path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: {}, timeout: 30 }]);
    expect(openFn.mock.calls, '开窗只转交 url 与 jobId，url 在前').toEqual([[FAKE_URL, 'job-1']]);
    expect(calls.getRaw.length, '第一次查询在 1000 毫秒之后').toBe(0);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls.getRaw.length, '999 毫秒时还没查').toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.getRaw.length).toBe(1);
    expect(calls.getRaw[0].path).toBe('/api/v1/jobs/job-1');
    expect(calls.getRaw[0].timeout, '查询的时限是 15 秒').toBe(15);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'succeeded', message: '已保存' });
    expect(vi.getTimerCount(), '终态后没有挂着的计时器').toBe(0);
  });

  it('名字要 encodeURIComponent 后拼路径', async () => {
    reset({ create: { status: 400, body: envelopeOf(['ERROR: 名字不合法']) } });
    expect(await runSecretEntry('A B/C&D')).toEqual({ kind: 'error', message: 'ERROR: 名字不合法' });
    expect(calls.postRaw[0].path).toBe('/api/v1/secrets/A%20B%2FC%26D/entry');
  });

  it('四个终态的文案：cancelled → 已取消；failed 取 messages 第一条、信封不合法 → 录入作业失败；timed_out 同理', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('cancelled', null) }] });
    const a = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await a).toEqual({ kind: 'cancelled', message: '已取消' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('failed', envelopeOf(['第一条失败原因', '第二条'])) }] });
    const b = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await b).toEqual({ kind: 'failed', message: '第一条失败原因' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('failed', null) }] });
    const c = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await c).toEqual({ kind: 'failed', message: '录入作业失败' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('timed_out', envelopeOf(['等太久了'])) }] });
    const d = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await d).toEqual({ kind: 'timed_out', message: '等太久了' });

    reset({ create: created(), polls: [{ status: 200, body: jobOf('timed_out', {}) }] });
    const e = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await e).toEqual({ kind: 'timed_out', message: '录入作业超时' });
  });
});

describe('runSecretEntry：非 201 与拿不到回应（取消息规则）', () => {
  it('400 的信封 messages 第一条；不开窗、不取消、不查询', async () => {
    reset({ create: { status: 400, body: envelopeOf(['ERROR: 名字不合法']) } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: 'ERROR: 名字不合法' });
    expect(openFn.mock.calls.length).toBe(0);
    expect(calls.getRaw.length).toBe(0);
    expect(calls.postRaw.length).toBe(1);
  });

  it('503 信封 messages 为空 → ERROR: 服务返回 HTTP 503', async () => {
    reset({ create: { status: 503, body: envelopeOf([]) } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: 'ERROR: 服务返回 HTTP 503' });
  });

  it('504 的 {job:{envelope}} 正文 → envelope.messages 第一条（握手前结束的真实原因）', async () => {
    const job = jobOf('failed', envelopeOf(['用户没来得及确认']));
    reset({ create: { status: 504, body: { job, url: null } } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '用户没来得及确认' });
  });

  it('正文既不是信封也不是 {job} → ERROR: 服务返回 HTTP 502', async () => {
    reset({ create: { status: 502, body: 'gateway busy' } });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: 'ERROR: 服务返回 HTTP 502' });
  });

  it('建作业拿不到回应 → 错误对象的 message 原文', async () => {
    reset({ create: new Error('连接断了') });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '连接断了' });
  });

  it('liveClient() 为 null → 「没有可用的服务连接」', async () => {
    setLiveClientForTests(undefined);
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没有可用的服务连接' });
    expect(calls.postRaw.length).toBe(0);
  });
});

describe('runSecretEntry：201 形状不合法与开窗失败', () => {
  it('201 但 url 是空串（job.id 取得到）：先取消一次（/cancel、{}、30 秒）再回「录入作业的回应不合法」；不开窗、不查询', async () => {
    reset({ create: created(jobOf('queued', null), '') });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '录入作业的回应不合法' });
    expect(openFn.mock.calls.length).toBe(0);
    expect(calls.getRaw.length).toBe(0);
    expect(calls.postRaw).toEqual([
      { path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: {}, timeout: 30 },
      { path: '/api/v1/jobs/job-1/cancel', body: {}, timeout: 30 },
    ]);
  });

  it('201 但 job.id 取不到：不取消，直接回「录入作业的回应不合法」', async () => {
    reset({ create: created({ state: 'queued' }, FAKE_URL) });
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '录入作业的回应不合法' });
    expect(calls.postRaw.length).toBe(1);
    expect(openFn.mock.calls.length).toBe(0);
  });

  it('开窗回 busy：先取消恰好一次、作业号对、不轮询；文案「没能打开凭据窗口：已经开着另一个凭据窗口」', async () => {
    reset({ create: created(), cancel: { status: 200, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'busy' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({
      kind: 'error', message: '没能打开凭据窗口：已经开着另一个凭据窗口',
    });
    expect(openFn.mock.calls).toEqual([[FAKE_URL, 'job-1']]);
    expect(calls.getRaw.length, '开窗失败不轮询').toBe(0);
    expect(calls.postRaw.map((c) => c.path)).toEqual([
      '/api/v1/secrets/TEST_ENTRY_NAME/entry',
      '/api/v1/jobs/job-1/cancel',
    ]);
  });

  it('load-failed → 「凭据窗口加载失败」；bad-args → 「参数不对」；别的词原样；取消的结果一概不管', async () => {
    reset({ create: created(), cancel: { status: 404, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'load-failed' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没能打开凭据窗口：凭据窗口加载失败' });
    reset({ create: created(), cancel: new Error('取消也断了') });
    openFn = installWindow(async () => ({ ok: false, reason: 'bad-args' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没能打开凭据窗口：参数不对' });
    reset({ create: created(), cancel: { status: 409, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'weird' }));
    expect(await runSecretEntry('TEST_ENTRY_NAME')).toEqual({ kind: 'error', message: '没能打开凭据窗口：weird' });
    expect(calls.postRaw.length, '每个分支只取消一次').toBe(2);
  });
});

describe('runSecretEntry：查询失败与停止信号', () => {
  it('查询非 200：信封 messages 第一条并停，不再查', async () => {
    reset({ create: created(), polls: [{ status: 404, body: envelopeOf(['ERROR: 没有这个作业']) }] });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'error', message: 'ERROR: 没有这个作业' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls.getRaw.length, '停了就不再查').toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('查询 200 但正文不是作业对象 → 「录入作业的查询回应不合法」', async () => {
    reset({ create: created(), polls: [{ status: 200, body: null }] });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'error', message: '录入作业的查询回应不合法' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('查询拿不到回应 → 错误对象的 message 原文', async () => {
    reset({ create: created(), polls: [new Error('查询断了')] });
    const pending = runSecretEntry('TEST_ENTRY_NAME');
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ kind: 'error', message: '查询断了' });
  });

  it('停止信号：开窗后 abort → 不再发任何请求、Promise 不兑现、计时器清掉', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('running', null) }] });
    const ctrl = new AbortController();
    let settled = false;
    const pending = runSecretEntry('TEST_ENTRY_NAME', ctrl.signal).then((v) => { settled = true; return v; });
    await drain();
    expect(calls.getRaw.length, 'abort 之前也还没到第一次查询').toBe(0);
    ctrl.abort();
    await vi.advanceTimersByTimeAsync(10000);
    expect(calls.getRaw.length, 'abort 后一次查询也不发').toBe(0);
    expect(calls.postRaw.length, 'abort 后不发取消').toBe(1);
    expect(settled, '该 Promise 不兑现').toBe(false);
    expect(vi.getTimerCount(), '计时器清掉').toBe(0);
  });

  it('一开始就 aborted：连建作业都不发，Promise 也不兑现', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    reset({});
    let settled = false;
    runSecretEntry('TEST_ENTRY_NAME', ctrl.signal).then((v) => { settled = true; return v; });
    await drain();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls.postRaw.length).toBe(0);
    expect(settled).toBe(false);
  });
});

describe('canStartSecretEntry', () => {
  it('真实客户端 + 宿主函数才 true；缺一即 false', () => {
    expect(canStartSecretEntry(), '有客户端有宿主').toBe(true);
    delete (window as any).themisHost;
    expect(canStartSecretEntry(), '没有宿主').toBe(false);
    setLiveClientForTests(undefined);
    expect(canStartSecretEntry(), '没有客户端（夹具模式）').toBe(false);
  });
});
'''


# ---------------------------------------------------------------------------
# Vitest 探针三：凭据视图的四种按钮形态、结果短句、重取清单与卸载停止（合同第三节）
# ---------------------------------------------------------------------------

VITEST_PROBE_VIEW = r'''// T070 门禁探针三：SecretsView 在真实模式（setLiveClientForTests + window.themisHost）下的四种按钮形态、
// 结果短句（只一条、普通 span、按钮之后、40 字截断、开始新录入时清掉）、终态后重取一次清单、
// 开窗失败不轮询不重取、卸载后不再发请求；夹具模式与无宿主时照旧禁用（提示逐字照合同）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { SecretsView } from '../src/pages/readonly2/secrets-SecretsView';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { SecretsData } from '../src/api';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);

interface RawReply { status: number; body: unknown; }
type Script = RawReply | Error;
interface Scenario { create?: Script; cancel?: Script; polls?: Script[]; }

let scenario: Scenario = {};
const calls = {
  postRaw: [] as Array<{ path: string; body: unknown; timeout?: number }>,
  getRaw: [] as Array<{ path: string; query?: unknown; timeout?: number }>,
};

function take(step: Script | undefined): Promise<RawReply> {
  if (step instanceof Error) return Promise.reject(step);
  if (!step) return Promise.reject(new Error('探针脚本里没有这一步的回应'));
  return Promise.resolve(step);
}

const fakeClient = {
  get: () => Promise.reject(new Error('探针不应调用 client.get')),
  post: () => Promise.reject(new Error('探针不应调用 client.post')),
  postRaw(path: string, body: unknown, timeoutSeconds?: number): Promise<RawReply> {
    calls.postRaw.push({ path, body, timeout: timeoutSeconds });
    return take(path.indexOf('/cancel') >= 0 ? scenario.cancel : scenario.create);
  },
  getRaw(path: string, query?: unknown, timeoutSeconds?: number): Promise<RawReply> {
    calls.getRaw.push({ path, query, timeout: timeoutSeconds });
    const polls = scenario.polls ?? [];
    return take(polls.length > 0 ? polls.shift() : undefined);
  },
};

function installWindow(impl: (...args: any[]) => unknown) {
  const fn = vi.fn(impl);
  (window as any).themisHost = { openSecretWindow: fn };
  return fn;
}
function envelopeOf(messages: string[]): unknown {
  return { ok: false, exit_code: null, data: null, output: [], messages, command: [], elapsed_ms: 0 };
}
function jobOf(state: string, envelope: unknown, id = 'job-1'): unknown {
  return { id, kind: 'secret_entry', state, reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope };
}
function created(): Script {
  return { status: 201, body: { job: jobOf('queued', null), url: FAKE_URL } };
}

const DATA: SecretsData = {
  secrets: [
    { name: 'TEST_ENTRY_NAME', used_by: [{ kind: 'decisions' }], source: 'credential_store' },
    { name: 'OTHER_ENTRY_NAME', used_by: [], source: 'none' },
    { name: '（值不显示）', used_by: [{ kind: 'profile', id: 'p1' }], source: 'env' },
  ],
} as unknown as SecretsData;

const reload = vi.fn(async () => {});

function mount() {
  return render(<SecretsView data={DATA} reload={reload} />);
}
function rowOf(name: string): HTMLElement {
  const rows = Array.from(document.querySelectorAll('table[aria-label="凭据变量"] tbody tr')) as HTMLElement[];
  const hit = rows.find((r) => ((r.querySelectorAll('td')[0] as HTMLElement).textContent || '').indexOf(name) >= 0);
  expect(hit, '找不到行 ' + name).toBeTruthy();
  return hit as HTMLElement;
}
function actionOf(name: string): HTMLElement {
  return rowOf(name).querySelectorAll('td')[3] as HTMLElement;
}
function btnOf(name: string): HTMLButtonElement {
  return actionOf(name).querySelector('button') as HTMLButtonElement;
}
function resultIn(name: string): HTMLElement | null {
  const cell = actionOf(name);
  const spans = Array.from(cell.children).filter(
    (c) => c.tagName === 'SPAN' && !c.querySelector('button'),
  ) as HTMLElement[];
  const hit = spans.filter((s) => (s.textContent || '').length > 0);
  expect(hit.length, name + ' 的结果短句至多一条').toBeLessThanOrEqual(1);
  return hit[0] || null;
}
function textOf(el: Element | null): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}
function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms); });
}
function tipOf(btn: HTMLElement): string {
  // 需要假计时器：悬停 Tooltip 的包裹元素 400ms 后出现提示；只读触发元素自己 aria-describedby 指向的那个
  const wrap = btn.closest('.tt-tooltip-wrap') as HTMLElement;
  expect(wrap, '禁用入口应被 Tooltip 的包裹元素包着').not.toBeNull();
  fireEvent.mouseEnter(wrap);
  advance(400);
  const trigger = wrap.firstElementChild as HTMLElement;
  const tipId = trigger.getAttribute('aria-describedby');
  expect(tipId, '悬停 400ms 后触发元素应带 aria-describedby').toBeTruthy();
  const tip = document.getElementById(tipId as string);
  expect(tip, 'aria-describedby 指向的提示应在文档里').not.toBeNull();
  const out = textOf(tip);
  fireEvent.mouseLeave(wrap);
  return out;
}
async function settle() {
  await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
}
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

let openFn: any = null;

beforeEach(() => {
  scenario = {};
  calls.postRaw.length = 0;
  calls.getRaw.length = 0;
  reload.mockClear();
  openFn = installWindow(async () => ({ ok: true }));
  setLiveClientForTests(fakeClient as unknown as LiveClient);
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  setLiveClientForTests(undefined);
  delete (window as any).themisHost;
  vi.useRealTimers();
});

describe('凭据视图：四种按钮形态', () => {
  it('真实模式 + 宿主有能力：普通行可点（secondary、sm、ExternalLinkIcon 14、「录入…」）；遮蔽行禁用、提示「名字是遮蔽占位，不能录入」', () => {
    mount();
    const btn = btnOf('TEST_ENTRY_NAME');
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('data-variant')).toBe('secondary');
    expect(btn.getAttribute('data-size')).toBe('sm');
    expect(btn.querySelector('svg')?.getAttribute('width')).toBe('14');
    expect(btn.querySelector('svg')?.getAttribute('height')).toBe('14');
    expect(textOf(btn)).toBe('录入…');
    const masked = btnOf('（值不显示）');
    expect(masked.disabled).toBe(true);
    expect(tipOf(masked)).toBe('名字是遮蔽占位，不能录入');
  });

  it('真实模式但没有宿主：普通行禁用、提示「当前环境没有凭据窗口能力」；遮蔽行仍是「名字是遮蔽占位，不能录入」', () => {
    delete (window as any).themisHost;
    mount();
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(true);
    expect(tipOf(btnOf('TEST_ENTRY_NAME'))).toBe('当前环境没有凭据窗口能力');
    expect(tipOf(btnOf('（值不显示）'))).toBe('名字是遮蔽占位，不能录入');
  });

  it('夹具模式（没有真实客户端，宿主在）：照旧禁用、缺省提示「第二阶段接入」；宿主函数一次都没被调', () => {
    setLiveClientForTests(undefined);
    mount();
    const btn = btnOf('TEST_ENTRY_NAME');
    expect(btn.disabled).toBe(true);
    expect(tipOf(btn)).toBe('第二阶段接入');
    expect(openFn.mock.calls.length, '夹具模式一次也不调宿主').toBe(0);
  });

  it('不传 reload 照旧可用（可选属性，向后兼容）', () => {
    const out = render(<SecretsView data={DATA} />);
    expect(btnOf('TEST_ENTRY_NAME')).toBeTruthy();
    out.unmount();
  });
});

describe('凭据视图：录入进行中与结果', () => {
  it('点下去：本行 loading「录入中…」、aria-busy；别的行禁用仍是「录入…」；终态 succeeded → 本行操作格里一条「已保存」（按钮之后的普通 span）、reload 恰好一次、按钮恢复可点', async () => {
    scenario = {
      create: created(),
      polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }],
    };
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    const busy = btnOf('TEST_ENTRY_NAME');
    expect(busy.disabled).toBe(true);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(textOf(busy)).toBe('录入中…');
    const other = btnOf('OTHER_ENTRY_NAME');
    expect(other.disabled).toBe(true);
    expect(textOf(other)).toBe('录入…');
    expect(resultIn('TEST_ENTRY_NAME'), '终态之前没有结果短句').toBeNull();
    await tick(1000);
    expect(reload.mock.calls.length, '未到终态不重取清单').toBe(0);
    await tick(1000);
    const span = resultIn('TEST_ENTRY_NAME') as HTMLElement;
    expect(textOf(span)).toBe('已保存');
    expect(span.tagName).toBe('SPAN');
    expect(span.getAttribute('class'), '结果短句不加 CSS 类（合同第五节）').toBeNull();
    expect(span.getAttribute('role'), '结果短句不写 role').toBeNull();
    expect(
      span.compareDocumentPosition(btnOf('TEST_ENTRY_NAME')) & Node.DOCUMENT_POSITION_PRECEDING,
      '结果短句在按钮之后',
    ).toBeTruthy();
    expect(reload.mock.calls.length, '终态后重取一次清单').toBe(1);
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(false);
    expect(resultIn('OTHER_ENTRY_NAME')).toBeNull();
  });

  it('结果短句超过 40 字：代码里截断成前 40 字加「…」', async () => {
    const long = '保存失败：' + '甲'.repeat(60);
    scenario = { create: created(), polls: [{ status: 200, body: jobOf('failed', envelopeOf([long])) }] };
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    await tick(1000);
    expect(textOf(resultIn('TEST_ENTRY_NAME'))).toBe(long.slice(0, 40) + '…');
  });

  it('开始新的录入时清掉旧结果；终态后只剩新一行的', async () => {
    scenario = { create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }] };
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    await tick(1000);
    expect(textOf(resultIn('TEST_ENTRY_NAME'))).toBe('已保存');
    scenario = { create: created(), polls: [{ status: 200, body: jobOf('cancelled', null) }] };
    fireEvent.click(btnOf('OTHER_ENTRY_NAME'));
    await settle();
    expect(resultIn('TEST_ENTRY_NAME'), '新的录入开始时清掉旧结果').toBeNull();
    await tick(1000);
    expect(textOf(resultIn('OTHER_ENTRY_NAME'))).toBe('已取消');
    expect(resultIn('TEST_ENTRY_NAME')).toBeNull();
  });

  it('开窗回 busy：显示「没能打开凭据窗口：已经开着另一个凭据窗口」，不轮询、不重取清单', async () => {
    scenario = { create: created(), cancel: { status: 200, body: {} } };
    openFn = installWindow(async () => ({ ok: false, reason: 'busy' }));
    mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    expect(textOf(resultIn('TEST_ENTRY_NAME'))).toBe('没能打开凭据窗口：已经开着另一个凭据窗口');
    expect(calls.getRaw.length, '开窗失败不轮询').toBe(0);
    expect(reload.mock.calls.length, '开窗失败不重取清单').toBe(0);
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(false);
  });

  it('卸载发停止信号：卸载后轮询不再发请求，也不重取清单', async () => {
    scenario = {
      create: created(),
      polls: [{ status: 200, body: jobOf('running', null) }, { status: 200, body: jobOf('succeeded', envelopeOf(['x'])) }],
    };
    const out = mount();
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    await tick(1000);
    expect(calls.getRaw.length).toBe(1);
    out.unmount();
    await tick(5000);
    expect(calls.getRaw.length, '卸载后不再查').toBe(1);
    expect(reload.mock.calls.length).toBe(0);
  });
});
'''


# ---------------------------------------------------------------------------
# 会话级夹具：npm 流水线 + Vitest 探针（照 T057/T060/T063/T069 门禁的写法；候选里还没有本片标记时不调 npm）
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


def t070_marker_present():
    """候选里是否已有 T070 的标记（两个新源码文件、视图接线）：没有就不起 npm（T042 的教训）。"""
    marks = {}
    marks[HOST_REL] = (REPO_ROOT / HOST_REL).is_file() and "export" in _read(REPO_ROOT / HOST_REL)
    marks[ENTRY_REL] = (REPO_ROOT / ENTRY_REL).is_file() and "export" in _read(REPO_ROOT / ENTRY_REL)
    marks[VIEW_REL] = (REPO_ROOT / VIEW_REL).is_file() and "secrets-entry" in read_rel(VIEW_REL)
    return all(marks.values()), marks


# 流水线前后不该变的文件（相对 desktop/web；依赖一个字节都不许动）
WATCHED = ("package.json", "package-lock.json")

# G01 的超时是 600s：夹具总预算压在 580s 以内（照 T057/T060/T063/T069 门禁）
PIPELINE_BUDGET = 580
STEP_CAPS = {"npm ci": 240, "npm ci --offline": 240, "npm test": 300, "probe": 150}

#: 探针 key → （探针源码，落地文件名的后缀，要用的仓库文件）
PROBES = {
    "host": ("VITEST_PROBE_HOST", ".test.ts", (HOST_REL,)),
    "entry": ("VITEST_PROBE_ENTRY", ".test.ts", (HOST_REL, ENTRY_REL)),
    "view": ("VITEST_PROBE_VIEW", ".test.tsx", (HOST_REL, ENTRY_REL, VIEW_REL)),
}


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t070_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T070 的标记（" + "、".join(missing) +
                       "），没有东西可测，未调用 npm；候选把 hostSecrets.ts、secrets-entry.ts 与视图接线都放进去"
                       "之后，流水线才会运行 npm ci、Vitest 与探针")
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
                    name = f"probe-{uid}-t070-{key}{suffix}"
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
    """Q1 / V01：npm 依赖（已在就跳过重装）、npm test 全绿（含执行端两份新测试与全部既有测试）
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


def test_d01_host_probe(pipeline):
    """D01 / 合同第一节：探针一——能力判据（宿主不在、成员不是函数、是函数且不调用）；开窗的
    unavailable/internal 收敛、四种回值形状不对、{ok:true} 与 {ok:false,reason} 原样、只转交两个实参。"""
    assert_probe_ok(pipeline, "host")


def test_d02_entry_probe(pipeline):
    """D01、D02 / 合同第二节：探针二——建作业（路径、正文 {}、30 秒）、开窗实参、第一次查询在 1000 毫秒后
    （15 秒）、四个终态的文案、非 201 的取消息规则、201 形状不合法、开窗失败先取消一次且不轮询、
    查询失败三种、停止信号、canStartSecretEntry。"""
    assert_probe_ok(pipeline, "entry")


def test_d03_view_probe(pipeline):
    """D01、D03 / 合同第三节：探针三——四种按钮形态（可点 / 遮蔽行 / 无宿主 / 夹具模式）、不传 reload 照旧
    可用、进行中本行 loading 别的行禁用、终态后一条结果（普通 span、按钮之后、40 字截断、新录入清掉旧结果）、
    reload 恰好一次、开窗失败不轮询不重取、卸载后不再发请求。"""
    assert_probe_ok(pipeline, "view")
