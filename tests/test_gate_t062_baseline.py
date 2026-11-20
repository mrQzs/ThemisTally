"""T062 战前门禁（片 B，前端侧）：标题栏的仓库菜单在真实模式下列出宿主给的仓库、能切换和添加，
切换前弹页面内的「切换仓库」确认框（合同 t062-desktop-repo-switch.v1，基线 e6085f08——
desktop/web/src/live/hostRepos.ts 不存在，TitleBar 的真实分支只列当前仓库一项、[添加仓库…] 禁用
带「第二阶段接入」，没有确认框；tests/test_gate_t034_baseline.py 的真实模式用例还要求
「第二阶段接入」；执行端测试 live-repos.test.tsx 也没有）。

被测对象（合同「Behavior contract」的逐字语义）：

- ``desktop/web/src/live/hostRepos.ts``（新文件，``themisHost`` 的唯一读取点）：
  ``HostRepo`` / ``HostRepoResult`` / ``HostAddRepoResult`` 与 ``hostHasRepoOps`` /
  ``hostListRepos`` / ``hostSwitchRepo`` / ``hostAddRepo``，签名逐字照合同；读法照
  hostSettings.ts 的类型断言，不 ``declare global``、不 import api、不读 themisShell、
  不碰 localStorage / sessionStorage。
- ``desktop/web/src/shell/TitleBar.tsx``：真实模式菜单按清单顺序列仓库（项 id 前缀
  ``repo:``、current 打勾）、分隔线后是可用的 [添加仓库…]（不带 trailing）；清单拿不到
  （``null``）退回「只列 repoName 一项 + 禁用的 [添加仓库…]」；夹具分支与 ``addRepoItem``
  字面量逐字不变；触发钮 onClick 包一层（正要打开时读一次清单，只真实模式）。
- 确认框（``components/Dialog``）：标题「切换仓库」、正文「当前仓库的服务会停止，进行中的
  作业会被取消」、[取消]/[切换]；切换中「正在切换…」、[取消] 禁用、Esc 不关；失败在框内
  ``role="alert"`` 显示 reason 原文；[添加仓库…] 调 ``addRepo`` 恰好一次，成功后重读清单、
  新仓库不是当前时再问一次，被拒在「添加仓库」框里显示 reason，cancelled 静默。
- ``tests/test_gate_t034_baseline.py``：按合同第五步改写（头注释那一句、PROBE_SHELL 真实
  模式用例换成两条、afterEach 清 ``window.themisHost``），夹具用例与 S05 照旧。
- ``desktop/web/tests/live-repos.test.tsx``（执行端测试）：合同「前端测试的验收要点」
  14 条，每条至少一条用例，不用 skip / only / todo。

基线上这些记号与行为都不存在，所以失败落在「文件不在」「记号不在」与「流水线没跑」这类
断言上，不是收集失败：模块级只导入标准库，仓库文件的读取与探针的运行都发生在用例函数里。
前端流水线（npm 依赖、Vitest、探针）放在 ``pipeline`` 会话级夹具里：全量 pytest 默认跳过
用到它的用例（点名运行本文件才跑）；候选里还没有本片标记时夹具不调 npm（照 T057/T060/T063
门禁的写法）。

结构：

- 静态断言（``test_s*``，不用流水线）：hostRepos.ts 的导出与读法（S01）；TitleBar 的接线、
  确认框文案与夹具字面量保留（S02）；新文件与改动文件的词面禁令（S03）；T034 门禁的改写
  记号（S04）；执行端测试在位且不削弱（S05）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：npm 依赖（已在就跳过
  重装）、``npm test`` 全绿（含执行端新测试与全部既有测试）、两份 Vitest 探针逐条核对合同
  行为：
  - probe:units——hostRepos 的能力判据（三个都是函数、只判断不调用）、hostListRepos 的
    全部失败分支与过滤规则（只留非空字符串 id、name 回退 id、current 只认 === true、多余键
    剥掉、重复照列、空数组照回）、hostSwitchRepo / hostAddRepo 的回值分支与实参转交。
  - probe:menu——真实模式菜单（顺序、勾选、``repo:`` 前缀、可点的 [添加仓库…]、空清单
    不画分隔线、重复 id 与空 name 照列）、打开才读清单（关掉不读、夹具零次）、退回形状
    （宿主不在 / ok:false / 抛错）、夹具模式照旧、确认框逐字文案与 [取消] / [切换]、切换
    恰好一次与实参、失败 reason 原文与重试、切换中的「正在切换…」与禁用、添加的四条分支。

门禁端按最合理读法定下的地方（交付信「下游须知」里列出，终审可改）：

- ``hostSwitchRepo`` 的实参是仓库 id 本身（探针断言 ``'other'``），不是带前缀的菜单项 id
  ``repo:other``：宿主侧 ``switchRepo(id)`` 要拿它去对设置里的仓库，传前缀只会得到
  unknown-repo；菜单项 id 的 ``repo:`` 前缀只用于 DOM。
- ``hostSwitchRepo`` / ``hostAddRepo`` 的「调用抛错」探针只测同步抛：合同对 hostListRepos
  写明「同步抛或 promise 拒绝」，对这两个只写「抛错」，promise 拒绝怎么处理留给实现，
  不在门禁里钉。
- reason 原文断言用 ``role="alert"`` 元素的 ``textContent`` 逐字相等（不加前缀、不翻译）；
  显示载体（Banner tone="danger" 还是普通元素）合同二选一，不钉。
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

HOSTREPOS_REL = "desktop/web/src/live/hostRepos.ts"
TITLEBAR_REL = "desktop/web/src/shell/TitleBar.tsx"
EXEC_TEST_REL = "desktop/web/tests/live-repos.test.tsx"
T034_GATE_REL = "tests/test_gate_t034_baseline.py"

#: T034 S12 同口径的注入词与十六进制颜色（T007 的 SINK_WORDS）。
SINK_WORDS = ("dangerouslySetInnerHTML", "innerHTML", "outerHTML", "insertAdjacentHTML", "eval(",
              "new Function", "document.write", "srcdoc", "createContextualFragment", "DOMParser")
HEX_COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![-\w])")

#: 合同 D06 / 事实一节的词面禁令（前端读法）：系统对话框调用（小写 dialog. 一类；React 的
#: Dialog 组件不算）、系统通知、openExternal、showItemInFolder、ipcMain.on、ipcRenderer.send。
DESKTOP_FORBIDDEN = (
    (r"\bdialog\s*\.", "系统对话框调用（dialog.）"),
    (r"\bNotification\b", "系统通知 Notification"),
    (r"\bopenExternal\b", "openExternal"),
    (r"\bshowItemInFolder\b", "showItemInFolder"),
    (r"ipcMain\s*\.\s*on\b", "ipcMain.on"),
    (r"ipcRenderer\s*\.\s*send\b", "ipcRenderer.send"),
)

#: 合同「前端测试的验收要点」的条数：每条至少一条用例 → it( 至少 14 条。
EXEC_TEST_MIN_CASES = 14

#: 探针文件名里不许出现的削弱记号（T034 S10/S11 的口径）。
WEAKEN_PATTERNS = (r"\.skip\s*\(", r"\.only\s*\(", r"\.todo\s*\(", r"\bxit\s*\(", r"\bdescribe\.only")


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


#: TS 注释剥离（与 t005–t063 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def fail_if(problems, what):
    assert not problems, what + "：\n" + "\n".join(problems)


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_hostrepos_module_shape():
    """S01 / D06、合同第一节：hostRepos.ts 的导出名字与签名逐字照合同；读法照 hostSettings.ts
    （类型断言取 themisHost），不 declare global、不 import api、不读 themisShell、不碰存储。"""
    need_file(HOSTREPOS_REL)
    text = read_rel(HOSTREPOS_REL)
    repo = re.search(r"export\s+interface\s+HostRepo\s*\{(.*?)\n\}", text, re.S)
    assert repo, "hostRepos.ts 要逐字导出 export interface HostRepo"
    for field in (r"id\s*:\s*string", r"name\s*:\s*string", r"current\s*:\s*boolean"):
        assert re.search(field, repo.group(1)), f"HostRepo 的字段要含 {field}"
    for name, pattern in (
        ("HostRepoResult",
         r"export\s+type\s+HostRepoResult\s*=\s*\{\s*ok:\s*true\s*\}\s*\|\s*"
         r"\{\s*ok:\s*false;\s*reason:\s*string\s*\}"),
        ("HostAddRepoResult",
         r"export\s+type\s+HostAddRepoResult\s*=\s*\{\s*ok:\s*true;\s*id:\s*string\s*\}\s*\|\s*"
         r"\{\s*ok:\s*false;\s*reason:\s*string\s*\}"),
    ):
        assert re.search(pattern, text), f"hostRepos.ts 要逐字导出 type {name}（照合同形状）"
    for signature in (
        r"export\s+function\s+hostHasRepoOps\s*\(\s*\)\s*:\s*boolean",
        r"export\s+function\s+hostListRepos\s*\(\s*\)\s*:\s*Promise<HostRepo\[\]\s*\|\s*null>",
        r"export\s+function\s+hostSwitchRepo\s*\(\s*id\s*:\s*string\s*\)\s*:\s*Promise<HostRepoResult>",
        r"export\s+function\s+hostAddRepo\s*\(\s*\)\s*:\s*Promise<HostAddRepoResult>",
    ):
        assert re.search(signature, text), f"hostRepos.ts 缺合同定的签名：{signature}"
    # 读法照 hostSettings.ts：类型断言取 window.themisHost，别的路一律不走
    assert "themisHost" in text, "hostRepos.ts 要读 window.themisHost（themisHost 的唯一读取点）"
    assert "declare global" not in text, "不许 declare global（照 hostSettings.ts 的类型断言写法）"
    assert not re.search(r"window\s*\.\s*themisShell", text), "hostRepos.ts 不许读 window.themisShell"
    assert not re.search(r"from\s+['\"][^'\"]*\bapi['\"]", text), "hostRepos.ts 不许 import api"
    for storage in ("localStorage", "sessionStorage"):
        assert storage not in text, f"hostRepos.ts 不许碰 {storage}"
    # 能力判据：三个成员都要 typeof 判函数
    for member in ("listRepos", "switchRepo", "addRepo"):
        assert member in text, f"hostRepos.ts 要判 {member} 是不是函数才调"
    assert re.search(r"typeof\s+\w+\s*!==?\s*['\"]function['\"]", text), \
        "要用 typeof x === 'function' / !== 'function' 一类的能力判断"
    # 失败分支的 reason 字面量要在（unavailable / internal）
    assert "'unavailable'" in text or '"unavailable"' in text, "能力不在要回 unavailable"
    assert "'internal'" in text or '"internal"' in text, "形状不对要回 internal"


def test_s02_titlebar_wiring_static():
    """S02 / D01–D05、合同第二、三节：TitleBar 经 hostRepos 取数（自己不碰 themisHost）、
    仓库项带 repo: 前缀、确认框的逐字文案都在、切换中的「正在切换…」在位；夹具分支与
    addRepoItem 字面量保留（D07）。"""
    need_file(TITLEBAR_REL)
    text = read_rel(TITLEBAR_REL)
    code = strip_ts_comments(text)
    assert re.search(r"from\s+['\"]\.\./live/hostRepos['\"]", code), \
        "TitleBar 要从 ../live/hostRepos 引宿主函数（themisHost 的唯一读取点在新模块）"
    for token in ("hostListRepos", "hostSwitchRepo", "hostAddRepo"):
        assert token in code, f"TitleBar 里要用 {token}（清单 / 切换 / 添加各走各的函数）"
    assert "themisHost" not in code, "TitleBar 不许自己读 themisHost（唯一读取点是 hostRepos.ts）"
    assert "repo:" in code, "真实模式的仓库项 id 要带 repo: 前缀（避免与 add-repo 撞名）"
    assert "aria-expanded" in code, \
        "触发钮的 onClick 要包一层：先看 trigger['aria-expanded'] 是否正要打开，再读一次清单"
    # 确认框：Dialog + 逐字文案（标题、正文、按钮、切换中）
    assert re.search(r"\bDialog\b", code), "确认框要用 components/Dialog"
    for literal in ("切换仓库", "当前仓库的服务会停止，进行中的作业会被取消",
                    "正在切换…", "添加仓库", "添加仓库…"):
        assert literal in text, f"TitleBar 里要逐字出现「{literal}」（合同写死的文案）"
    # 失败显示：role=alert 由 Banner tone="danger" 或普通元素渲染，二选一，这里只钉 alert 语义在
    assert "alert" in code.lower() or "Banner" in code, \
        "失败原因要用 role=\"alert\" 的元素显示（Banner tone=\"danger\" 或普通元素）"
    # 夹具分支与 addRepoItem 字面量逐字不变（D07：T034 S05、T006 的夹具断言照旧绿）
    for legacy in ("SHELL_RECENT_REPOS", "第二阶段接入", "useShellConnection()"):
        assert legacy in code, f"夹具分支的记号 {legacy} 要保留"
    assert re.search(r"disabled:\s*true", code), "夹具模式的 [添加仓库…] 仍要禁用"


def test_s03_forbidden_words_scan():
    """S03 / D06：新文件与改动文件里没有系统对话框调用、系统通知、openExternal、
    showItemInFolder、ipcMain.on、ipcRenderer.send、T007 注入词、role=status、内联 style、
    十六进制颜色。React 的 Dialog 组件不算系统对话框（合同事实一节的读法）。"""
    targets = [HOSTREPOS_REL, TITLEBAR_REL]
    problems = []
    for rel in targets:
        code = strip_ts_comments(read_rel(rel))
        for pattern, what in DESKTOP_FORBIDDEN:
            if re.search(pattern, code):
                problems.append(f"{rel} 出现 {what}")
        for word in SINK_WORDS:
            if word in code:
                problems.append(f"{rel} 出现注入词 {word}")
        if re.search(r"role\s*=\s*['\"]status['\"]", code):
            problems.append(f"{rel} 出现 role=status")
        if re.search(r"\bstyle\s*=\s*[{\"']", code):
            problems.append(f"{rel} 出现内联 style")
        for m in HEX_COLOR_RE.finditer(code):
            problems.append(f"{rel} 出现十六进制颜色 {m.group(0)}")
    fail_if(problems, "本片文件的源码守卫扫描")


def test_s04_t034_gate_rewrite_marks():
    """S04 / D07、合同第六步：T034 门禁按合同改写——头注释换成新说法（旧句退场）、
    PROBE_SHELL 的真实模式用例换成两条（宿主清单 / 宿主不可用）、afterEach 清掉
    window.themisHost；夹具用例与 S05 的记号照旧。"""
    need_file(T034_GATE_REL)
    text = read_rel(T034_GATE_REL)
    assert "真实模式按宿主给的清单列出全部仓库" in text, \
        "T034 门禁头注释要按合同第五步换成新说法（真实模式按宿主给的清单列出全部仓库）"
    assert "退回只列当前仓库名一项" in text, "新说法要写清退回形状（退回只列当前仓库名一项）"
    assert "真实模式只列当前仓库名一项（radio 选中）" not in text, \
        "头注释的旧句「真实模式只列当前仓库名一项（radio 选中）」要被替换掉"
    assert "delete (window as any).themisHost;" in text, \
        "PROBE_SHELL 的 afterEach 要加 delete (window as any).themisHost;"
    for mark in ("other-repo", "listRepos:", "第二阶段接入"):
        assert mark in text, f"T034 门禁的改写记号 {mark} 要在（真实模式两条用例 / 夹具用例照旧）"


def test_s05_executor_test_in_place():
    """S05 / D05、合同第四步与「前端测试的验收要点」：live-repos.test.tsx 在位，14 条要点
    每条至少一条用例（it( 不少于 14），不用 skip / only / todo / xit 削弱。"""
    need_file(EXEC_TEST_REL)
    text = read_rel(EXEC_TEST_REL)
    count = len(re.findall(r"^\s*it\(", text, re.M))
    assert count >= EXEC_TEST_MIN_CASES, \
        f"live-repos.test.tsx 应至少 {EXEC_TEST_MIN_CASES} 条 it（合同验收要点 14 条，现 {count} 条）"
    bad = [pat for pat in WEAKEN_PATTERNS if re.search(pat, text)]
    assert not bad, f"live-repos.test.tsx 里出现了 {bad}（不许削弱用例）"
    for token in ("themisHost", "setLiveClientForTests", "切换仓库"):
        assert token in text, f"live-repos.test.tsx 要覆盖 {token}（真实模式注入 / 确认框文案）"


# ---------------------------------------------------------------------------
# Vitest 探针一（probe:units）：hostRepos.ts 的单元行为
# 探针自带全部辅助函数与桩，被测模块只在 it 里动态 import（照 T034/T063 门禁探针的写法）。
# ---------------------------------------------------------------------------

VITEST_PROBE_UNITS = r'''// T062 门禁探针一：hostRepos 的单元行为（合同 t062-desktop-repo-switch.v1 第一节）。
import { afterEach, describe, expect, it, vi } from 'vitest';

function install(host: Record<string, unknown> | null) {
  if (host === null) delete (window as any).themisHost;
  else (window as any).themisHost = host;
}
async function flush() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

afterEach(() => {
  delete (window as any).themisHost;
});

describe('hostHasRepoOps', () => {
  it('三个都是函数才 true；缺一个 / 一个都不是 / 不在 → false；只判断不调用', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install(null);
    expect(hr.hostHasRepoOps(), 'window.themisHost 不在').toBe(false);
    const list = vi.fn(async () => ({ ok: true, repos: [] }));
    install({ listRepos: list });
    expect(hr.hostHasRepoOps(), '只有 listRepos 不算有仓库能力').toBe(false);
    install({ listRepos: list, switchRepo: vi.fn(async () => ({ ok: true })) });
    expect(hr.hostHasRepoOps(), '缺 addRepo 也不算').toBe(false);
    install({ listRepos: list, switchRepo: 42, addRepo: vi.fn(async () => ({ ok: true, id: 'x' })) });
    expect(hr.hostHasRepoOps(), 'switchRepo 不是函数不算').toBe(false);
    install({
      listRepos: list,
      switchRepo: vi.fn(async () => ({ ok: true })),
      addRepo: vi.fn(async () => ({ ok: false, reason: 'cancelled' })),
    });
    expect(hr.hostHasRepoOps(), '三个都是函数才 true').toBe(true);
    expect(list.mock.calls.length, 'hostHasRepoOps 只判断、不调用').toBe(0);
  });
});

describe('hostListRepos', () => {
  it('没有能力（themisHost 不在 / listRepos 不是函数）→ resolve(null)', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install(null);
    expect(await hr.hostListRepos()).toBeNull();
    install({ switchRepo: vi.fn(), addRepo: vi.fn() });
    expect(await hr.hostListRepos(), 'listRepos 缺').toBeNull();
    install({ listRepos: 42, switchRepo: vi.fn(), addRepo: vi.fn() });
    expect(await hr.hostListRepos(), 'listRepos 不是函数').toBeNull();
  });

  it('同步抛 / promise 拒绝 / 回值不是对象 / ok 不为 true / repos 不是数组 → 都 resolve(null)', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install({ listRepos: () => { throw new Error('boom'); } });
    expect(await hr.hostListRepos(), '同步抛').toBeNull();
    install({ listRepos: async () => { throw new Error('later'); } });
    expect(await hr.hostListRepos(), 'promise 拒绝').toBeNull();
    for (const bad of [() => null, () => undefined, () => 5, () => 'x']) {
      install({ listRepos: bad });
      expect(await hr.hostListRepos(), '回值不是对象').toBeNull();
    }
    install({ listRepos: async () => ({ ok: false, reason: 'unavailable' }) });
    expect(await hr.hostListRepos(), 'ok 不为 true').toBeNull();
    install({ listRepos: async () => ({ ok: true }) });
    expect(await hr.hostListRepos(), 'repos 缺').toBeNull();
    install({ listRepos: async () => ({ ok: true, repos: 'no' }) });
    expect(await hr.hostListRepos(), 'repos 不是数组').toBeNull();
  });

  it('过滤：只留 id 非空字符串；name 非字符串用 id；current 只认 === true；多余键剥掉；非对象条目丢掉；重复照列；空数组照回 []', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install({
      listRepos: async () => ({
        ok: true,
        repos: [
          { id: 'a', name: '甲仓库', current: true, path: 'C:/a/.git' },
          { id: 'b', current: 'yes' },
          { id: '', name: '空 id' },
          { id: 5, name: '数字 id' },
          'junk',
          { name: '没 id' },
          { id: 'a', name: null },
          { id: 'c', name: '', current: false },
        ],
      }),
    });
    expect(await hr.hostListRepos()).toEqual([
      { id: 'a', name: '甲仓库', current: true },
      { id: 'b', name: 'b', current: false },
      { id: 'a', name: 'a', current: false },
      { id: 'c', name: '', current: false },
    ]);
    install({ listRepos: async () => ({ ok: true, repos: [] }) });
    const empty = await hr.hostListRepos();
    expect(Array.isArray(empty), '空数组照原样回（不是 null）').toBe(true);
    expect(empty).toEqual([]);
  });
});

describe('hostSwitchRepo', () => {
  it('没有能力 → {ok:false,reason:"unavailable"}；只转交 id 一个实参', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install(null);
    expect(await hr.hostSwitchRepo('a')).toEqual({ ok: false, reason: 'unavailable' });
    install({ listRepos: vi.fn(), addRepo: vi.fn() });
    expect(await hr.hostSwitchRepo('a'), 'switchRepo 缺').toEqual({ ok: false, reason: 'unavailable' });
    const calls: any[] = [];
    install({ switchRepo: (...args: any[]) => { calls.push(args); return Promise.resolve({ ok: true }); } });
    expect(await hr.hostSwitchRepo('repo-a')).toEqual({ ok: true });
    expect(calls, '恰好一次、只转交 id 一个实参').toEqual([['repo-a']]);
  });

  it('同步抛 → internal；ok:true 原样；ok:false 带非空 reason 原样；别的形状 → internal', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install({ switchRepo: () => { throw new Error('boom'); } });
    expect(await hr.hostSwitchRepo('a'), '调用抛错').toEqual({ ok: false, reason: 'internal' });
    install({ switchRepo: async () => ({ ok: true }) });
    expect(await hr.hostSwitchRepo('a')).toEqual({ ok: true });
    for (const reason of ['unknown-repo', 'current-repo', 'write-failed']) {
      install({ switchRepo: async () => ({ ok: false, reason }) });
      expect(await hr.hostSwitchRepo('a'), `reason=${reason} 原样回`).toEqual({ ok: false, reason });
    }
    for (const bad of [() => ({ ok: false, reason: '' }), () => ({ ok: false }), () => ({ ok: false, reason: 5 }),
                       () => ({ ok: 'yes' }), () => 'nope', () => null, () => undefined]) {
      install({ switchRepo: bad });
      expect(await hr.hostSwitchRepo('a'), `形状不对（${JSON.stringify(bad())}）→ internal`)
        .toEqual({ ok: false, reason: 'internal' });
    }
  });
});

describe('hostAddRepo', () => {
  it('没有能力 → unavailable；调用不带实参；ok:true 带非空 id 原样；ok:false 带非空 reason 原样', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install(null);
    expect(await hr.hostAddRepo()).toEqual({ ok: false, reason: 'unavailable' });
    install({ listRepos: vi.fn(), switchRepo: vi.fn() });
    expect(await hr.hostAddRepo(), 'addRepo 缺').toEqual({ ok: false, reason: 'unavailable' });
    const calls: any[] = [];
    install({ addRepo: (...args: any[]) => { calls.push(args); return Promise.resolve({ ok: true, id: 'r2' }); } });
    expect(await hr.hostAddRepo()).toEqual({ ok: true, id: 'r2' });
    expect(calls, 'addRepo 不收实参').toEqual([[]]);
    for (const reason of ['not-git', 'no-agent', 'write-failed', 'cancelled', 'internal']) {
      install({ addRepo: async () => ({ ok: false, reason }) });
      expect(await hr.hostAddRepo(), `reason=${reason} 原样回`).toEqual({ ok: false, reason });
    }
  });

  it('同步抛 → internal；ok:true 但 id 缺 / 空串 / 非字符串、ok:false 但 reason 空 / 非字符串、别的形状 → internal', async () => {
    const hr: any = await import('../src/live/hostRepos');
    install({ addRepo: () => { throw new Error('boom'); } });
    expect(await hr.hostAddRepo(), '调用抛错').toEqual({ ok: false, reason: 'internal' });
    for (const bad of [() => ({ ok: true }), () => ({ ok: true, id: '' }), () => ({ ok: true, id: 5 }),
                       () => ({ ok: false, reason: '' }), () => ({ ok: false, reason: 7 }),
                       () => ({ ok: 'yes' }), () => 'nope', () => null]) {
      install({ addRepo: bad });
      expect(await hr.hostAddRepo(), `形状不对（${JSON.stringify(bad())}）→ internal`)
        .toEqual({ ok: false, reason: 'internal' });
    }
  });
});
'''


# ---------------------------------------------------------------------------
# Vitest 探针二（probe:menu）：TitleBar 真实模式的仓库菜单、确认框、切换与添加
# ---------------------------------------------------------------------------

VITEST_PROBE_MENU = r'''// T062 门禁探针二：标题栏的仓库菜单与「切换仓库」确认框（合同第二、三、四、五节）。
// 真实模式照 T034 PROBE_SHELL 的口径：setLiveClientForTests(fakeClient) + window.themisHost。
import * as React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TitleBar } from '../src/shell/TitleBar';
import { SHELL_RECENT_REPOS } from '../src/mock/shell';
import { setConnectionState } from '../src/live/connection';
import { setLiveClientForTests } from '../src/live/mode';

vi.setConfig({ testTimeout: 60000 });

const fakeClient: any = {
  get: () => Promise.resolve({ ok: true, exit_code: 0, data: {}, output: [], messages: [], command: [], elapsed_ms: 0 }),
};

const LIST_TWO = [
  { id: 'live-repo', name: 'live-repo', current: true },
  { id: 'other', name: 'other-repo', current: false },
];

function installHost(list: any, sw: any, add: any) {
  const host: any = {
    listRepos: vi.fn(list),
    switchRepo: vi.fn(sw),
    addRepo: vi.fn(add),
  };
  (window as any).themisHost = host;
  return host;
}
const OK_LIST_TWO = async () => ({ ok: true, repos: LIST_TWO.map((r) => ({ ...r })) });
const OK_SWITCH = async () => ({ ok: true });
const CANCELLED_ADD = async () => ({ ok: false, reason: 'cancelled' });

function trigger(container: HTMLElement): HTMLElement {
  const hit = container.querySelector('button[title="切换仓库"]') as HTMLElement;
  expect(hit, '找不到仓库菜单的触发钮').toBeTruthy();
  return hit;
}
function radios(): HTMLElement[] {
  return Array.from(document.querySelectorAll('[role="menuitemradio"]')) as HTMLElement[];
}
function addItem(): HTMLElement | null {
  return document.querySelector('[data-id="add-repo"]');
}
function separators(): HTMLElement[] {
  return Array.from(document.querySelectorAll('[role="separator"]')) as HTMLElement[];
}
function openMenu(container: HTMLElement) {
  fireEvent.click(trigger(container));
}
function dialog(): HTMLElement | null {
  return document.querySelector('[role="dialog"]');
}
function dlgTitle(): string {
  const h = dialog()?.querySelector('.tt-dialog__title');
  return (h && h.textContent) || '';
}
function dlgButton(part: string): HTMLButtonElement | null {
  const buttons = Array.from((dialog()?.querySelectorAll('button') || []) as HTMLButtonElement[]);
  return buttons.filter((b) => (b.textContent || '').replace(/\s+/g, '').indexOf(part) !== -1)[0] || null;
}
function alertText(): string | null {
  const el = document.querySelector('[role="alert"]');
  return el ? (el.textContent || '') : null;
}
function norm(el: HTMLElement): string {
  return (el.textContent || '').replace(/\s+/g, '');
}
async function settle() {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}
async function mount(repoName: string) {
  return render(<TitleBar theme="dark" onThemeChange={() => undefined} repoName={repoName} />);
}

beforeEach(() => {
  setConnectionState('connected');
  setLiveClientForTests(undefined);
  window.location.hash = '';
  delete (window as any).themisHost;
});
afterEach(() => {
  cleanup();
  setConnectionState('connected');
  setLiveClientForTests(undefined);
  window.location.hash = '';
  delete (window as any).themisHost;
});

describe('真实模式的仓库菜单', () => {
  it('按回值顺序列出全部仓库：data-id 带 repo: 前缀、current 选中；分隔线一条；[添加仓库…] 可点、不带「第二阶段接入」', async () => {
    installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    const rs = radios();
    expect(rs.length, '两项 menuitemradio').toBe(2);
    expect(rs.map((el) => el.getAttribute('data-id'))).toEqual(['repo:live-repo', 'repo:other']);
    expect((rs[0].textContent || '').trim()).toBe('live-repo');
    expect((rs[1].textContent || '').trim()).toBe('other-repo');
    expect(rs[0].getAttribute('aria-checked')).toBe('true');
    expect(rs[1].getAttribute('aria-checked')).toBe('false');
    expect(separators().length, '仓库项之后一条分隔线').toBe(1);
    const add = addItem();
    expect(add, '[添加仓库…] 要在').toBeTruthy();
    expect(add!.getAttribute('data-id')).toBe('add-repo');
    expect(add!.hasAttribute('aria-disabled'), '真实模式的 [添加仓库…] 可点').toBe(false);
    expect(norm(add!)).toContain('添加仓库');
    expect(norm(add!), '不带「第二阶段接入」').not.toContain('第二阶段接入');
  });

  it('菜单由关变开的那一次调一次清单；关掉再开再调一次；清单未到时先按当前状态渲染', async () => {
    let release: ((v: any) => void) | null = null;
    const host = installHost(() => new Promise((res) => { release = res; }), OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    expect(host.listRepos.mock.calls.length, '正要打开时调一次').toBe(1);
    await settle();
    expect(radios().length, '清单未到先按当前状态渲染（退回形状一项）').toBe(1);
    release!({ ok: true, repos: LIST_TWO });
    await settle();
    expect(radios().length).toBe(2);
    openMenu(container); // 关掉
    await settle();
    expect(host.listRepos.mock.calls.length, '关掉不调').toBe(1);
    openMenu(container); // 再开
    await settle();
    expect(host.listRepos.mock.calls.length, '再开再调一次').toBe(2);
  });

  it('清单是空数组：菜单里只有 [添加仓库…]（可点），不画分隔线', async () => {
    installHost(async () => ({ ok: true, repos: [] }), OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    expect(radios().length).toBe(0);
    expect(separators().length, '空清单不画分隔线').toBe(0);
    const add = addItem();
    expect(add).toBeTruthy();
    expect(add!.hasAttribute('aria-disabled')).toBe(false);
    expect(norm(add!)).not.toContain('第二阶段接入');
  });

  it('重复 id 照列不去重；name 是空字符串照原样列', async () => {
    installHost(async () => ({
      ok: true,
      repos: [
        { id: 'dup', name: '第一个', current: true },
        { id: 'dup', name: '第二个', current: false },
        { id: 'e', name: '', current: false },
      ],
    }), OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    const rs = radios();
    expect(rs.length, '重复 id 照列').toBe(3);
    expect(rs.map((el) => el.getAttribute('data-id'))).toEqual(['repo:dup', 'repo:dup', 'repo:e']);
    expect(rs.map((el) => (el.textContent || '').trim())).toEqual(['第一个', '第二个', '']);
    expect(rs.map((el) => el.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
  });
});

describe('退回形状（宿主不可用 / 清单拿不到）', () => {
  it('window.themisHost 不在：只列 repoName 一项（选中）、分隔线、禁用的 [添加仓库…]（不带「第二阶段接入」）', async () => {
    delete (window as any).themisHost;
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    const rs = radios();
    expect(rs.length).toBe(1);
    expect(rs[0].getAttribute('data-id'), '退回项的 id 就是仓库名').toBe('live-repo');
    expect((rs[0].textContent || '').trim()).toBe('live-repo');
    expect(rs[0].getAttribute('aria-checked')).toBe('true');
    expect(separators().length).toBe(1);
    const add = addItem();
    expect(add).toBeTruthy();
    expect(add!.getAttribute('aria-disabled'), '退回时 [添加仓库…] 禁用').toBe('true');
    expect(norm(add!)).toContain('添加仓库');
    expect(norm(add!)).not.toContain('第二阶段接入');
    fireEvent.click(add!);
    await settle();
    expect(document.querySelector('[role="menuitemradio"]')).toBeTruthy();
    expect(dialog(), '禁用项点不出确认框').toBeNull();
  });

  it('listRepos 回 ok:false 或同步抛：同退回形状', async () => {
    setLiveClientForTests(fakeClient);
    let host = installHost(async () => ({ ok: false, reason: 'unavailable' }), OK_SWITCH, CANCELLED_ADD);
    let mounted = await mount('live-repo');
    openMenu(mounted.container);
    await settle();
    expect(radios().length, 'ok:false → 只列 repoName 一项').toBe(1);
    expect(addItem()!.getAttribute('aria-disabled')).toBe('true');
    mounted.unmount();
    host = installHost(() => { throw new Error('boom'); }, OK_SWITCH, CANCELLED_ADD);
    mounted = await mount('live-repo');
    openMenu(mounted.container);
    await settle();
    expect(radios().length, '调用抛错 → 只列 repoName 一项').toBe(1);
    expect(addItem()!.getAttribute('aria-disabled')).toBe('true');
    mounted.unmount();
  });
});

describe('夹具模式照旧', () => {
  it('列 SHELL_RECENT_REPOS、当前项选中、[添加仓库…] 禁用带「第二阶段接入」；宿主函数一次都没被调', async () => {
    window.location.hash = '#/overview';
    const host = installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    const { container } = await mount(SHELL_RECENT_REPOS[0]);
    openMenu(container);
    await settle();
    expect(radios().map((el) => (el.textContent || '').trim())).toEqual([...SHELL_RECENT_REPOS]);
    const checked = radios().find((el) => el.getAttribute('aria-checked') === 'true');
    expect((checked && checked.textContent) || '').toContain(SHELL_RECENT_REPOS[0]);
    const add = addItem();
    expect(add!.getAttribute('aria-disabled')).toBe('true');
    expect(norm(add!)).toContain('第二阶段接入');
    expect(host.listRepos.mock.calls.length, '夹具模式一次也不调宿主').toBe(0);
    expect(host.switchRepo.mock.calls.length).toBe(0);
    expect(host.addRepo.mock.calls.length).toBe(0);
  });
});

describe('「切换仓库」确认框与切换', () => {
  it('点别的仓库项：弹框（标题、正文、按钮逐字）、菜单已关；点 [取消] 框关、switchRepo 没被调', async () => {
    const host = installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    expect(document.querySelector('[role="menu"]'), '菜单已关（确认框开着时菜单项点不到）').toBeNull();
    const dlg = dialog();
    expect(dlg, '要点确认框').toBeTruthy();
    expect(dlgTitle()).toBe('切换仓库');
    expect(norm(dlg!)).toContain('当前仓库的服务会停止，进行中的作业会被取消');
    expect(dlgButton('取消'), '[取消] 要在').toBeTruthy();
    expect(dlgButton('切换'), '[切换] 要在').toBeTruthy();
    fireEvent.click(dlgButton('取消')!);
    await settle();
    expect(dialog(), '点 [取消] 框关').toBeNull();
    expect(host.switchRepo.mock.calls.length, '点 [取消] 不调 switchRepo').toBe(0);
  });

  it('点 [切换]：switchRepo 恰好一次、实参是仓库 id（不带 repo: 前缀）；ok:true 框关、没有 alert', async () => {
    const host = installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    expect(host.switchRepo.mock.calls, '恰好一次、实参是仓库 id 本身').toEqual([['other']]);
    expect(dialog(), 'ok:true 框关').toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('切换失败：框不关、role=alert 逐字显示 unknown-repo；按钮恢复后能再点 [切换] 重试', async () => {
    const host = installHost(OK_LIST_TWO, async () => ({ ok: false, reason: 'unknown-repo' }), CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    expect(dialog(), '失败框不关').toBeTruthy();
    expect(alertText(), 'reason 原文、不加前缀').toBe('unknown-repo');
    const cancel = dlgButton('取消')!;
    const confirm = dlgButton('切换')!;
    expect(cancel.disabled, '失败后 [取消] 恢复可点').toBe(false);
    expect(confirm.disabled, '失败后 [切换] 恢复可点').toBe(false);
    fireEvent.click(confirm);
    await settle();
    expect(host.switchRepo.mock.calls.length, '可以重试（共两次）').toBe(2);
    expect(alertText()).toBe('unknown-repo');
  });

  it('切换进行中：[切换] 显示「正在切换…」并禁用、[取消] 禁用、Esc 与关闭钮都不关；ok:true 后框关', async () => {
    let release: ((v: any) => void) | null = null;
    const gate = new Promise((res) => { release = res; });
    installHost(OK_LIST_TWO, () => gate, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(radios()[1]);
    await settle();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    const confirm = dlgButton('切换')!;
    const cancel = dlgButton('取消')!;
    expect(norm(confirm), '切换中文字换成「正在切换…」').toContain('正在切换…');
    expect(confirm.disabled, '切换中 [切换] 禁用').toBe(true);
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    expect(cancel.disabled, '切换中 [取消] 禁用').toBe(true);
    const closeBtn = dialog()!.querySelector('button[aria-label="关闭（Esc）"]') as HTMLButtonElement;
    expect(closeBtn.disabled, '切换中关闭钮禁用').toBe(true);
    fireEvent.keyDown(dialog()!, { key: 'Escape' });
    await settle();
    expect(dialog(), '切换中 Esc 不关').toBeTruthy();
    release!({ ok: true });
    await settle();
    expect(dialog(), 'ok:true 后框关').toBeNull();
  });

  it('点当前仓库那一项：照样弹框；宿主回 current-repo 时框内逐字显示', async () => {
    installHost(OK_LIST_TWO, async () => ({ ok: false, reason: 'current-repo' }), CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(radios()[0]);
    await settle();
    expect(dialog(), '点当前项也弹确认框').toBeTruthy();
    fireEvent.click(dlgButton('切换')!);
    await settle();
    expect(alertText(), 'current-repo 原文').toBe('current-repo');
    expect(dialog()).toBeTruthy();
  });
});

describe('添加仓库', () => {
  it('点 [添加仓库…]：addRepo 恰好一次；成功且新仓库不是当前 → 重读清单、菜单出现新仓库、再弹「切换仓库」', async () => {
    let repos: any[] = [{ id: 'live-repo', name: 'live-repo', current: true }];
    const host = installHost(async () => ({ ok: true, repos: repos.map((r) => ({ ...r })) }), OK_SWITCH,
      async () => { repos = [...repos, { id: 'r2', name: 'r2', current: false }]; return { ok: true, id: 'r2' }; });
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    expect(radios().length).toBe(1);
    fireEvent.click(addItem()!);
    await settle();
    expect(host.addRepo.mock.calls, 'addRepo 恰好一次、不带实参').toEqual([[]]);
    expect(host.listRepos.mock.calls.length, '成功后重读一次清单').toBe(2);
    expect(dialog(), '新仓库不是当前 → 再问一次').toBeTruthy();
    expect(dlgTitle()).toBe('切换仓库');
    fireEvent.click(dlgButton('取消')!);
    await settle();
    openMenu(container);
    await settle();
    expect(radios().map((el) => el.getAttribute('data-id')), '菜单按新清单刷新').toEqual(['repo:live-repo', 'repo:r2']);
  });

  it('成功且新仓库就是当前仓库：不弹框、无 alert', async () => {
    const host = installHost(async () => ({ ok: true, repos: [{ id: 'r2', name: 'r2', current: true }] }),
      OK_SWITCH, async () => ({ ok: true, id: 'r2' }));
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(addItem()!);
    await settle();
    expect(host.addRepo.mock.calls.length).toBe(1);
    expect(dialog(), '已是当前仓库就不问').toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('被拒（not-git）：框开着、标题「添加仓库」、role=alert 逐字显示 not-git', async () => {
    installHost(OK_LIST_TWO, OK_SWITCH, async () => ({ ok: false, reason: 'not-git' }));
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(addItem()!);
    await settle();
    expect(dialog(), '被拒框开着').toBeTruthy();
    expect(dlgTitle()).toBe('添加仓库');
    expect(alertText(), 'reason 原文').toBe('not-git');
  });

  it('用户取消（cancelled）：静默，无框、无 alert', async () => {
    installHost(OK_LIST_TWO, OK_SWITCH, CANCELLED_ADD);
    setLiveClientForTests(fakeClient);
    const { container } = await mount('live-repo');
    openMenu(container);
    await settle();
    fireEvent.click(addItem()!);
    await settle();
    expect(dialog(), 'cancelled 静默关掉（本来就没开）').toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});
'''


# ---------------------------------------------------------------------------
# 会话级夹具：npm 流水线 + Vitest 探针（照 T057/T060/T063 门禁的写法；候选里还没有本片标记时不调 npm）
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


def t062_marker_present():
    """候选里是否已有 T062 的标记（新模块的正式名 + 标题栏的接线）：没有就不起 npm（T042 的教训）。"""
    marks = {}
    for rel, needle in ((HOSTREPOS_REL, "hostHasRepoOps"), (TITLEBAR_REL, "hostListRepos")):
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
    "units": ("VITEST_PROBE_UNITS", ".test.ts", (HOSTREPOS_REL,)),
    "menu": ("VITEST_PROBE_MENU", ".test.tsx", (TITLEBAR_REL, HOSTREPOS_REL)),
}


@pytest.fixture(scope="session")
def pipeline():
    pipe = Pipeline()
    if not (WEB / "package.json").is_file():
        pipe.reason = "desktop/web/package.json 不存在，未调用 npm"
        return pipe
    present, marks = t062_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T062 的标记（" + "、".join(missing) +
                       "），没有东西可测，未调用 npm；候选把新模块与标题栏接线都放进去之后，"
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
                    name = f"probe-{uid}-t062-{key}{suffix}"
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
    """Q1：npm 依赖（已在就跳过重装）、npm test 全绿（含执行端的 live-repos.test.tsx 与全部既有测试）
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
    """D06 / 合同第一节：探针一——hostHasRepoOps 三个都是函数才 true 且只判断不调用；
    hostListRepos 的能力判据、同步抛 / promise 拒绝 / 形状不对都回 null、过滤规则（只留非空字符串
    id、name 回退 id、current 只认 === true、多余键剥掉、非对象条目丢掉、重复照列、空数组照回）；
    hostSwitchRepo / hostAddRepo 的回值分支、实参转交与 unavailable / internal。"""
    assert_probe_ok(pipeline, "units")


def test_d02_menu_probe(pipeline):
    """D01–D05、D07：探针二——真实模式菜单按清单顺序列仓库（repo: 前缀、current 勾选）、
    打开才读一次（夹具零次）、空清单不画分隔线、重复 id 与空 name 照列；宿主不可用 / ok:false /
    抛错的退回形状；夹具模式照旧（SHELL_RECENT_REPOS、禁用带「第二阶段接入」）；确认框逐字文案、
    [取消] 不调 switchRepo、[切换] 恰好一次且实参是仓库 id、失败 reason 原文与重试、切换中的
    「正在切换…」与 Esc 不关；添加的四条分支（重读清单再问一次 / 已是当前不问 / not-git 显示
    reason / cancelled 静默）。"""
    assert_probe_ok(pipeline, "menu")
