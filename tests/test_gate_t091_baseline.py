# -*- coding: utf-8 -*-
"""T091 战前门禁：凭据录入加「存完验证一次」的选项（服务与界面）

（合同 t091-desktop-secret-verify.v1，基线 0c087512——``secretentry.ts`` 的请求体只认零键、argv 六项、``SET_KEYS`` 四键；
``secrets-entry.ts`` 的 ``runSecretEntry`` 只有两个参数、outcome 两键；凭据视图没有复选框。）

被测对象（合同「Behavior contract」，文案与键名照合同逐字）：

- 服务 ``ts/packages/ui/src/secretentry.ts``（第一、二节）：``POST /api/v1/secrets/<name>/entry`` 只多认一个可选布尔
  ``verify``；校验次序 不是对象 → 未知键 → 「verify 必须是布尔值」→ 凭据名 → 执行器收不了 → 作业表满，任一关不过都不起
  子进程、不建作业；``verify`` 缺省或 false 与今天逐字相同（argv 六项、``data.set`` 四个基本键）；true 时 argv 七项、末尾
  ``--verify``；导出 ``SECRET_ENTRY_VERIFY_ARGV``（七项）与 ``SECRET_ENTRY_VERIFY_TEXT_MAX = 500``；验证作业的 ``data.set``
  多放行 ``verified``（true/false/null）、``verify_note``、``verify_error``（非空字符串且不超过 500 个 UTF-16 码元），键序
  name、stored、backend、error、verified、verify_note、verify_error；非验证作业一个都不放行。
- 前端流程 ``desktop/web/src/pages/readonly2/secrets-entry.ts``（第三节）：``runSecretEntry(name, signal?, verify?)``；勾了才发
  ``{verify: true}``，否则零键 ``{}``；``SecretEntryOutcome`` 多一个可选字段 ``verifyLine``（只在带了 verify 且 succeeded 时
  出现）：「验证通过」「验证没过：<原文>」「没有验证：<原文>」与两种兜底「验证没过」「没有验证」。
- 前端视图 ``desktop/web/src/pages/readonly2/secrets-SecretsView.tsx``（第四节）：用 ``../../components`` 的 ``Checkbox``，
  只在 ``canStartSecretEntry()`` 为真时渲染，缺省不勾、开始一次录入就复位、录入中禁用；表格之后、InfoNote 之前，裹在一个
  不带 class 的普通 ``div`` 里（不新加 section）；结果行是「已保存」那个 span 之后的 ``div``（不加 class、role、内联 style）。
- 执行端的三份测试（第五节）：``ts/packages/ui/test/secret-entry-verify.test.ts``（新）、``secret-entry-real.test.ts``
  （只追加：``--verify`` 的录入只得到 ``verified: null`` 与一句「没有探测」）、``desktop/web/tests/secrets-entry-verify.test.tsx``（新）。

基线上这些记号都不存在，所以失败落在「记号不在」「流水线没跑」这类断言上，不是收集失败：模块级只导入标准库，仓库文件的
读取与探针的运行都发生在用例函数里。

结构：

- 静态断言（``test_s*``，不用流水线）：服务侧的导出、argv 登记表、400 提示、三个带引号的键（S01）；流程侧的签名、
  可选字段、五种结果文案、不碰 storage（S02）；视图侧的 Checkbox 接线、复选框文字、不碰 storage（S03）；三份包内测试在位
  且不 skip/only/todo（S04）。
- 流水线断言（``test_q*`` / ``test_d*``，``pipeline`` 会话级夹具）：一份 Vitest 探针落在 ``ts/packages/ui/test/`` 下跑服务
  （自建 app + 既有替身 ``fake-secret-kernel.mjs`` 的 ``FAKE_SECRET_STDOUT``，不联网、不花钱），两份探针落在
  ``desktop/web/gate-probe/`` 下跑前端（照 t070 门禁的假 LiveClient + 假宿主）。装依赖是合同 S01/S02 的事：这里只在依赖不齐时
  才跑 ``npm ci``；候选里没有本片的标记时不调 npm、不起 vitest。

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
TS = REPO_ROOT / "ts"
WEB = REPO_ROOT / "desktop" / "web"

SERVICE_REL = "ts/packages/ui/src/secretentry.ts"
ENTRY_REL = "desktop/web/src/pages/readonly2/secrets-entry.ts"
VIEW_REL = "desktop/web/src/pages/readonly2/secrets-SecretsView.tsx"
SERVICE_TEST_REL = "ts/packages/ui/test/secret-entry-verify.test.ts"
REAL_TEST_REL = "ts/packages/ui/test/secret-entry-real.test.ts"
WEB_TEST_REL = "desktop/web/tests/secrets-entry-verify.test.tsx"

# 合同第一节：两个 argv 登记表（示例名 EXAMPLE_KEY）与新的 400 提示
ARGV_SIX = ("config", "secret", "set", "EXAMPLE_KEY", "--no-browser", "--timeout=600")
ARGV_SEVEN = ARGV_SIX + ("--verify",)
VERIFY_ARGV_NAME = "SECRET_ENTRY_VERIFY_ARGV"
NOT_OBJECT = "请求体必须是 JSON 对象"
UNKNOWN_KEY = "请求体含有未知键"
BAD_VERIFY = "verify 必须是布尔值"
BAD_NAME = "凭据名不合法"
BUSY = "服务繁忙，请稍后重试"
TABLE_FULL = "作业表已满，请稍后重试"

# 合同第二节：三个新键与长度上限常量
SET_KEYS_BASE = ("name", "stored", "backend", "error")
SET_KEYS_VERIFY = ("verified", "verify_note", "verify_error")
TEXT_MAX_NAME = "SECRET_ENTRY_VERIFY_TEXT_MAX"
TEXT_MAX = 500

# 合同第三节：outcome 的可选字段与五种结果文案（冒号是全角的「：」）
OUTCOME_FIELD = "verifyLine"
LINE_PASS = "验证通过"
LINE_FAIL = "验证没过"
LINE_NONE = "没有验证"
COLON = "："

# 合同第四节：复选框的可见文字（也是无障碍名称）
CHECK_LABEL = "下一次录入存完验证一次（会联网、会花一点钱，只对决策端的凭据有效）"

ASSUMPTIONS = (
    "「校验次序逐条固定」不在源码层按文字出现的先后判（提示可以抽成常量表）：由服务探针逐对核对——未知键先于 verify 的类型、"
    "verify 的类型先于凭据名与两种 503",
    "「复选框裹在一个不带 class 的普通 div 里」由视图探针在 DOM 上核对（role=checkbox 的父元素是 DIV、没有 class、直接挂在"
    "视图根下、排在表格之后与说明条 .r2-note 之前、不在任何 section 里），不在源码里钉 JSX 写法",
    "「verifyLine 这个键一律不出现」按 Object.keys(outcome) 恰是 kind、message 两键判（toEqual 会放过值为 undefined 的键）",
    "流水线不重跑两套包的整套测试（合同 V01、V03 由执行端跑并记录）：只跑本门禁的三份探针；G01 的 600 秒里预算压在 570 秒以内",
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
    """断言仓库里的文件存在，返回去注释后的文本。基线上新文件到这里就以断言失败。"""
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


#: TS 注释剥离（与 t005–t090 各门禁同一口径）：行注释与块注释在同一次从左往右的扫描里认。
_TS_COMMENT = re.compile(r"(?<![:'\"`])//[^\n]*|/\*.*?\*/", re.S)


def strip_ts_comments(text):
    return _TS_COMMENT.sub("", text)


def _block(text, start_marker, end_marker="};"):
    """从 start_marker 起到 end_marker 止的一段（登记表、类型体切片用）。"""
    start = text.find(start_marker)
    if start < 0:
        return ""
    end = text.find(end_marker, start)
    return text[start:end if end >= 0 else len(text)]


def _argv_written(code, *parts):
    """argv 模板片段在不在：连写（config secret set）或相邻的数组元素（"config", "secret", "set"）都算。"""
    if " ".join(parts) in code:
        return True
    for quote in ('"', "'"):
        elems = ("," + r"\s*").join(quote + re.escape(part) + quote for part in parts)
        if re.search(elems, code) is not None:
            return True
    return False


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


# ---------------------------------------------------------------------------
# S 系列：静态断言（不用流水线）
# ---------------------------------------------------------------------------

def test_s01_service_source():
    """S01 / D01–D03（源码层）：secretentry.ts 导出 SECRET_ENTRY_VERIFY_ARGV（七项、末尾 --verify）与
    SECRET_ENTRY_VERIFY_TEXT_MAX = 500；SECRET_ENTRY_ARGV 仍是六项、不带 --verify；400 提示「verify 必须是布尔值」在；
    三个带引号的键 verified、verify_note、verify_error 与请求体的键 verify 在；--tty 仍不出现（t021 门禁只禁它）。
    校验次序、argv 的实际取值与投影的运行时行为由服务探针核对（S 系列不钉写法）。"""
    code = strip_ts_comments(need_file(SERVICE_REL))
    problems = []
    verify_at = re.search(rf"export\s+const\s+{VERIFY_ARGV_NAME}\b", code)
    if verify_at is None:
        problems.append(f"secretentry.ts 应导出 {VERIFY_ARGV_NAME}（七项的验证样例，示例名 EXAMPLE_KEY）")
    else:
        block = code[verify_at.start():code.find(";", verify_at.start())]
        if not re.search(r"['\"]--verify['\"]", block):
            problems.append(f"{VERIFY_ARGV_NAME} 的块里应有 --verify（七项、末尾 --verify）")
        if not _argv_written(block, *ARGV_SIX) and "SECRET_ENTRY_ARGV" not in block:
            problems.append(f"{VERIFY_ARGV_NAME} 应是 " + " ".join(ARGV_SIX) + " 加 --verify（逐项写，或展开 SECRET_ENTRY_ARGV）")
    if not re.search(rf"export\s+const\s+{TEXT_MAX_NAME}\b\s*(?::[^=\n]+)?=\s*{TEXT_MAX}\b", code):
        problems.append(f"secretentry.ts 应导出 {TEXT_MAX_NAME} = {TEXT_MAX}")
    argv_at = re.search(r"export\s+const\s+SECRET_ENTRY_ARGV\b", code)
    if argv_at is None:
        problems.append("secretentry.ts 应仍导出 SECRET_ENTRY_ARGV（六项，逐字不变）")
    else:
        block = code[argv_at.start():code.find(";", argv_at.start())]
        if not _argv_written(block, *ARGV_SIX):
            problems.append("SECRET_ENTRY_ARGV 应恰好是 " + " ".join(ARGV_SIX))
        if "--verify" in block:
            problems.append("SECRET_ENTRY_ARGV 六项不变，不许带 --verify（另立七项的验证样例）")
    for message in (NOT_OBJECT, UNKNOWN_KEY, BAD_VERIFY, BAD_NAME, BUSY, TABLE_FULL):
        if message not in code:
            problems.append(f"校验的固定提示「{message}」不在 secretentry.ts")
    for key in ("verify",) + SET_KEYS_BASE + SET_KEYS_VERIFY:
        if f'"{key}"' not in code and f"'{key}'" not in code:
            problems.append(f"secretentry.ts 里应有带引号的键「{key}」")
    if "--tty" in code:
        problems.append("secretentry.ts 不许出现 --tty（t021 门禁仍然禁它）")
    fail_if(problems, "secretentry.ts（D01–D03）")


def test_s02_entry_flow_source():
    """S02 / D06（源码层）：secrets-entry.ts 的 runSecretEntry 签名是 (name: string, signal?: AbortSignal, verify?: boolean)；
    SecretEntryOutcome 多一个可选字段 verifyLine?: string；五种结果文案逐字在（「验证没过：」「没有验证：」带全角冒号）；
    勾了时建作业的正文是 {verify: true}；不碰 localStorage / sessionStorage / cookie。正文与键在不在的运行时行为由探针二核对。"""
    code = strip_ts_comments(need_file(ENTRY_REL))
    problems = []
    if re.search(r"export\s+function\s+runSecretEntry\s*\(\s*name\s*:\s*string\s*,\s*signal\s*\?\s*:\s*AbortSignal\s*,"
                 r"\s*verify\s*\?\s*:\s*boolean\s*\)", code) is None:
        problems.append("runSecretEntry 的签名应是 (name: string, signal?: AbortSignal, verify?: boolean)（第三个参数可选）")
    type_block = _block(code, "export type SecretEntryOutcome", "};")
    if re.search(rf"\b{OUTCOME_FIELD}\s*\?\s*:\s*string", type_block) is None:
        problems.append(f"SecretEntryOutcome 应多一个可选字段 {OUTCOME_FIELD}?: string")
    for text in (LINE_PASS, LINE_FAIL + COLON, LINE_NONE + COLON):
        if text not in code:
            problems.append(f"合同钉死的结果文案要逐字出现在 secrets-entry.ts：{text}")
    if re.search(r"\{\s*['\"]?verify['\"]?\s*:\s*true\s*\}", code) is None:
        problems.append("勾了时建作业的正文应是 {verify: true}")
    for pattern in (r"\blocalStorage\b", r"\bsessionStorage\b", r"document\s*\.\s*cookie"):
        if re.search(pattern, code):
            problems.append(f"secrets-entry.ts 不许碰 storage（出现 {pattern}）")
    fail_if(problems, "secrets-entry.ts（D06）")


def test_s03_view_source():
    """S03 / D05（源码层）：视图从 '../../components' 引入 Checkbox（运行时引入，不要自己造控件）；复选框文字逐字在；
    不碰 localStorage / sessionStorage / cookie。渲染条件、复位、禁用与结果行由探针三在 DOM 上核对。"""
    code = strip_ts_comments(need_file(VIEW_REL))
    problems = []
    if re.search(r"import\s*\{[^}]*\bCheckbox\b[^}]*\}\s*from\s*['\"]\.\./\.\./components(?:/Checkbox)?['\"]", code) is None:
        problems.append("视图要从 '../../components' 引入 Checkbox（合同第四节：不要自己造控件）")
    if CHECK_LABEL not in code:
        problems.append(f"复选框的可见文字（也是无障碍名称）要逐字出现在视图里：{CHECK_LABEL}")
    for pattern in (r"\blocalStorage\b", r"\bsessionStorage\b", r"document\s*\.\s*cookie"):
        if re.search(pattern, code):
            problems.append(f"secrets-SecretsView.tsx 不许碰 storage（勾选状态只活在组件里；出现 {pattern}）")
    fail_if(problems, "secrets-SecretsView.tsx（D05）")


def test_s04_package_tests():
    """S04 / 合同第五节：执行端的三份测试在位——secret-entry-verify.test.ts（新，引七项样例、400 提示与长度上限常量）、
    secrets-entry-verify.test.tsx（新，测录入流程或视图）、secret-entry-real.test.ts 追加的 --verify 用例（verify_note 与
    「没有探测」）；都不用 skip / only / todo。"""
    service_test = strip_ts_comments(need_file(SERVICE_TEST_REL))
    problems = []
    if re.search(r"^\s*it\(", service_test, re.M) is None:
        problems.append(f"{SERVICE_TEST_REL} 要有用例")
    for token in (VERIFY_ARGV_NAME, BAD_VERIFY, TEXT_MAX_NAME):
        if token not in service_test:
            problems.append(f"{SERVICE_TEST_REL} 里看不到「{token}」")
    web_test = strip_ts_comments(need_file(WEB_TEST_REL))
    if re.search(r"^\s*it\(", web_test, re.M) is None:
        problems.append(f"{WEB_TEST_REL} 要有用例")
    if "secrets-entry" not in web_test and "secrets-SecretsView" not in web_test:
        problems.append(f"{WEB_TEST_REL} 要测录入流程（secrets-entry）或视图（secrets-SecretsView）")
    real_test = strip_ts_comments(need_file(REAL_TEST_REL))
    for token in ("--verify", "verify_note", "没有探测"):
        if token not in real_test:
            problems.append(f"{REAL_TEST_REL} 追加的用例里看不到「{token}」（--verify 的录入只得到 verified: null 与一句「没有探测」）")
    for label, text in ((SERVICE_TEST_REL, service_test), (WEB_TEST_REL, web_test), (REAL_TEST_REL, real_test)):
        problems += [f"{label}：{p}" for p in _no_skip_marks(text)]
    fail_if(problems, "三份包内测试（合同第五节）")


# ---------------------------------------------------------------------------
# Vitest 探针一（服务）：请求体、argv、校验次序与 data.set 的投影（合同第一、二节）
# ---------------------------------------------------------------------------

#: 探针里要用到的合同文案（源码里以 @名字@ 占位，落地前换成 JSON 字面量）
PROBE_FILL_SERVICE = {
    "@UNKNOWN_KEY@": _js(UNKNOWN_KEY),
    "@BAD_VERIFY@": _js(BAD_VERIFY),
    "@TEXT_MAX@": str(TEXT_MAX),
}

VITEST_PROBE_SERVICE = r'''// T091 门禁探针一（服务）：POST /api/v1/secrets/<name>/entry 的请求体与 argv、校验次序、data.set 的投影。
// 照 secret-entry.test.ts 的写法自建 KernelRunner 与 createApp，内核子进程走既有替身 fake-secret-kernel.mjs
// （FAKE_SECRET_STDOUT 整行覆盖 secret set 的 stdout；argv 记进 FAKE_KERNEL_REPORT）。不联网、不花钱。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type App } from "../src/app.ts";
import { EventHub, eventRoutes } from "../src/events.ts";
import { jobRoutes } from "../src/jobroutes.ts";
import { jobView, type JobRecord, JobTable } from "../src/jobs.ts";
import { KernelRunner } from "../src/kernel.ts";
import { SECRET_ENTRY_ARGV, SECRET_ENTRY_VERIFY_ARGV, SECRET_ENTRY_VERIFY_TEXT_MAX, secretEntryRoutes } from "../src/secretentry.ts";
import { TS_ROOT } from "./harness.ts";
import { type ReportLine, readReport } from "./support.ts";

const FAKE_SECRET_KERNEL = join(TS_ROOT, "packages", "ui", "test", "fixtures", "fake-secret-kernel.mjs");
const TERMINAL = new Set(["succeeded", "failed", "cancelled", "timed_out"]);
const BASE_KEYS = ["name", "stored", "backend", "error"];
const VERIFY_KEYS = ["verified", "verify_note", "verify_error"];
const NAME = "THEMIS_UI_TEST_KEY";
const SIX = ["config", "secret", "set", NAME, "--no-browser", "--timeout=600"];
const SEVEN = [...SIX, "--verify"];
const UNKNOWN_KEY_MSG = "ERROR: " + @UNKNOWN_KEY@;
const BAD_VERIFY_MSG = "ERROR: " + @BAD_VERIFY@;
const TEXT_MAX = @TEXT_MAX@;
const FAKE_VARS = ["FAKE_SECRET_URL", "FAKE_SECRET_GATE", "FAKE_SECRET_CHECK_GATE", "FAKE_SECRET_SILENT", "FAKE_SECRET_STDOUT", "FAKE_KERNEL_EXIT", "FAKE_KERNEL_PIDFILE"];
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

type Row = Record<string, unknown>;

interface SecretApp {
  readonly app: App;
  readonly runner: KernelRunner;
  readonly hub: EventHub;
  readonly jobs: JobTable;
  readonly report: string;
  readonly dir: string;
  readonly cookie: string;
  postRaw(target: string, body: string): Promise<Response>;
  get(target: string): Promise<Response>;
  dispose(): Promise<void>;
}

async function startApp(overrides: { maxConcurrent?: number; maxQueue?: number } = {}): Promise<SecretApp> {
  const dir = mkdtempSync(join(tmpdir(), "themis-ui-t091-gate-"));
  const report = join(dir, "report.jsonl");
  process.env["FAKE_KERNEL_REPORT"] = report;
  const runner = new KernelRunner({
    repo: TS_ROOT,
    python: process.execPath,
    kernel: FAKE_SECRET_KERNEL,
    ...(overrides.maxConcurrent === undefined ? {} : { maxConcurrent: overrides.maxConcurrent }),
    ...(overrides.maxQueue === undefined ? {} : { maxQueue: overrides.maxQueue }),
  });
  const hub = new EventHub({ repo: TS_ROOT, runner });
  const jobs = new JobTable();
  const app = createApp({
    port: 1,
    assets: dir,
    controlToken: "t".repeat(43),
    extraRoutes: [...eventRoutes(hub), ...jobRoutes(runner, jobs, {}), ...secretEntryRoutes(runner, jobs, {})],
  });
  const nonce = app.issueBootstrap();
  const booted = await app.fetch(new Request(`http://127.0.0.1:1/bootstrap/${nonce}`, { headers: { host: "127.0.0.1:1" } }));
  const cookie = booted.headers.get("set-cookie")?.split(";")[0] ?? "";
  const headers = { host: "127.0.0.1:1", cookie, origin: "http://127.0.0.1:1", "x-themis-ui": "1", "content-type": "application/json" };
  return {
    app,
    runner,
    hub,
    jobs,
    report,
    dir,
    cookie,
    postRaw: (target, body) => app.fetch(new Request(`http://127.0.0.1:1${target}`, { method: "POST", headers, body })),
    get: (target) => app.fetch(new Request(`http://127.0.0.1:1${target}`, { headers: { host: "127.0.0.1:1", cookie } })),
    dispose: async () => {
      delete process.env["FAKE_KERNEL_REPORT"];
      hub.close();
      await runner.shutdown();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

let started: SecretApp | null = null;

beforeEach(() => {
  for (const name of FAKE_VARS) delete process.env[name];
});

afterEach(async () => {
  for (const name of FAKE_VARS) delete process.env[name];
  await started?.dispose();
  started = null;
});

function begins(report: string): ReportLine[] {
  return readReport(report).filter((line) => line.event === "begin");
}

async function waitTerminal(jobs: JobTable, id: string, timeoutMs = 30_000): Promise<Row> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const record = jobs.get(id);
    if (record !== null && TERMINAL.has(record.state)) return jobView(record) as unknown as Row;
    if (Date.now() > deadline) throw new Error(`作业没到终态：${record === null ? "不在表里" : record.state}`);
    await sleep(25);
  }
}

async function jsonOf(response: Response): Promise<Row> {
  return (await response.json()) as Row;
}

/** 发一次录入（正文原样），等到终态；返回状态码、这次子进程的 argv（begin 行）与八键作业对象。 */
async function entry(body: string, name = NAME): Promise<{ status: number; argv: readonly string[]; job: Row }> {
  const app = started as SecretApp;
  const before = begins(app.report).length;
  const response = await app.postRaw(`/api/v1/secrets/${name}/entry`, body);
  const reply = await jsonOf(response);
  if (response.status !== 201) return { status: response.status, argv: [], job: reply };
  const jobId = String((reply["job"] as Row)["id"]);
  const job = await waitTerminal(app.jobs, jobId);
  return { status: response.status, argv: begins(app.report)[before]?.argv ?? [], job };
}

function setOf(job: Row): Row {
  return ((job["envelope"] as Row)["data"] as Row)["set"] as Row;
}

function commandOf(job: Row): string[] {
  return (job["envelope"] as Row)["command"] as string[];
}

/** 替身 secret set 的 stdout 整行换成 value（其余照旧：先打握手行、停留片刻、退出 0）。 */
function withStdout(value: unknown): void {
  process.env["FAKE_SECRET_STDOUT"] = JSON.stringify(value);
}

async function ask400(app: SecretApp, target: string, body: string): Promise<string[]> {
  const response = await app.postRaw(target, body);
  expect(response.status, `${target} ${body}`).toBe(400);
  return (await jsonOf(response))["messages"] as string[];
}

describe("登记表与常量", () => {
  it("SECRET_ENTRY_ARGV 仍是六项；SECRET_ENTRY_VERIFY_ARGV 恰是七项、末尾 --verify；SECRET_ENTRY_VERIFY_TEXT_MAX 是 500", () => {
    expect([...SECRET_ENTRY_ARGV]).toEqual(["config", "secret", "set", "EXAMPLE_KEY", "--no-browser", "--timeout=600"]);
    expect([...SECRET_ENTRY_VERIFY_ARGV]).toEqual(["config", "secret", "set", "EXAMPLE_KEY", "--no-browser", "--timeout=600", "--verify"]);
    expect(SECRET_ENTRY_VERIFY_TEXT_MAX).toBe(TEXT_MAX);
  });
});

describe("请求体与 argv（合同第一节）", () => {
  it("{}：argv 六项逐字（无 --verify）、command 六项、data.set 只有基本键（三个验证键一个都不出现）", async () => {
    started = await startApp();
    const out = await entry("{}");
    expect(out.status).toBe(201);
    expect(out.argv).toEqual(SIX);
    expect(out.job["state"]).toBe("succeeded");
    expect(commandOf(out.job)).toEqual(SIX);
    const set = setOf(out.job);
    expect(Object.keys(set).every((key) => BASE_KEYS.includes(key))).toBe(true);
    expect(set["name"]).toBe(NAME);
    expect(set["stored"]).toBe(true);
    for (const key of VERIFY_KEYS) expect(key in set, key).toBe(false);
  });

  it("{verify:false} 与 {} 等价：argv、command 与 data.set 都一样", async () => {
    started = await startApp();
    const plain = await entry("{}");
    const noVerify = await entry(JSON.stringify({ verify: false }));
    expect(noVerify.status).toBe(201);
    expect(noVerify.argv).toEqual(plain.argv);
    expect(noVerify.argv).toEqual(SIX);
    expect(Object.keys(setOf(noVerify.job))).toEqual(Object.keys(setOf(plain.job)));
    expect(setOf(noVerify.job)).toEqual(setOf(plain.job));
    expect(commandOf(noVerify.job)).toEqual(SIX);
  });

  it("{verify:true}：argv 七项、末尾 --verify、逐字等于 SECRET_ENTRY_VERIFY_ARGV；command 七项；verified:null 也投影；GET 作业里读得到 envelope.data.set", async () => {
    started = await startApp();
    const out = await entry(JSON.stringify({ verify: true }));
    expect(out.status).toBe(201);
    expect(out.argv).toEqual(SEVEN);
    expect(out.argv).toEqual([...SECRET_ENTRY_VERIFY_ARGV.slice(0, 3), NAME, ...SECRET_ENTRY_VERIFY_ARGV.slice(4)]);
    expect(out.argv.at(-1)).toBe("--verify");
    expect(out.job["state"]).toBe("succeeded");
    expect(commandOf(out.job)).toEqual(SEVEN);
    expect(Object.keys(setOf(out.job))).toEqual(["name", "stored", "backend", "verified"]);
    expect(setOf(out.job)["verified"]).toBeNull();
    const queried = await jsonOf(await (started as SecretApp).get(`/api/v1/jobs/${String(out.job["id"])}`));
    const data = (queried["envelope"] as Row)["data"] as Row;
    expect(Object.keys(data)).toEqual(["set", "check"]);
    expect(data["set"]).toEqual(setOf(out.job));
  });

  it("verify 不是布尔（字符串 / 数字 / null / 对象 / 数组）→ 400「verify 必须是布尔值」，提示不回显请求里的值；不起子进程、不建作业", async () => {
    started = await startApp();
    for (const body of [JSON.stringify({ verify: "yes" }), JSON.stringify({ verify: 1 }), JSON.stringify({ verify: null }), JSON.stringify({ verify: {} }), JSON.stringify({ verify: [] })]) {
      const messages = await ask400(started, `/api/v1/secrets/${NAME}/entry`, body);
      expect(messages, body).toEqual([BAD_VERIFY_MSG]);
      expect(messages[0]).not.toContain("yes");
    }
    expect(begins(started.report), "校验不过不起子进程").toEqual([]);
    expect(started.jobs.size, "校验不过不建作业").toBe(0);
  });

  it("未知键 → 400「请求体含有未知键」（{name:X} 照旧；verify:true 加别的键也是）；不起子进程、不建作业", async () => {
    started = await startApp();
    for (const body of [JSON.stringify({ name: "X" }), JSON.stringify({ verify: true, x: 1 })]) {
      expect(await ask400(started, `/api/v1/secrets/${NAME}/entry`, body), body).toEqual([UNKNOWN_KEY_MSG]);
    }
    expect(begins(started.report)).toEqual([]);
    expect(started.jobs.size).toBe(0);
  });

  it("校验次序（前四关）：不是对象 → 未知键 → verify 的类型 → 凭据名", async () => {
    started = await startApp();
    expect(await ask400(started, `/api/v1/secrets/${NAME}/entry`, "[1]")).toEqual(["ERROR: 请求体必须是 JSON 对象"]);
    expect(await ask400(started, `/api/v1/secrets/${NAME}/entry`, JSON.stringify({ verify: "yes", x: 1 }))).toEqual([UNKNOWN_KEY_MSG]);
    expect(await ask400(started, "/api/v1/secrets/9bad/entry", JSON.stringify({ verify: "yes" }))).toEqual([BAD_VERIFY_MSG]);
    expect(await ask400(started, "/api/v1/secrets/9bad/entry", JSON.stringify({ verify: true }))).toEqual(["ERROR: 凭据名不合法"]);
    expect(begins(started.report)).toEqual([]);
  });

  it("执行器收不了排在 verify 的类型之后：名额占满时 verify 不是布尔仍回 400（同一个应用里 {} 是 503）", async () => {
    started = await startApp({ maxConcurrent: 1, maxQueue: 0 });
    process.env["FAKE_SECRET_GATE"] = join(started.dir, "busy-gate"); // 永不放行：占住唯一的名额
    expect((await started.postRaw(`/api/v1/secrets/${NAME}/entry`, "{}")).status).toBe(201);
    expect(started.runner.canAccept()).toBe(false);
    expect(await ask400(started, `/api/v1/secrets/${NAME}/entry`, JSON.stringify({ verify: "yes" }))).toEqual([BAD_VERIFY_MSG]);
    const busy = await started.postRaw(`/api/v1/secrets/${NAME}/entry`, "{}");
    expect(busy.status).toBe(503);
    expect((await jsonOf(busy))["messages"]).toEqual(["ERROR: 服务繁忙，请稍后重试"]);
  });

  it("作业表满排在 verify 的类型之后：表满时 verify 不是布尔仍回 400（同一个应用里 {} 是 503）", async () => {
    started = await startApp();
    for (let i = 0; i < 100; i += 1) expect(started.jobs.create("secret-entry", ["config"], 1, Date.now()), `第 ${i} 个应能建`).not.toBeNull();
    expect(await ask400(started, `/api/v1/secrets/${NAME}/entry`, JSON.stringify({ verify: "yes" }))).toEqual([BAD_VERIFY_MSG]);
    const full = await started.postRaw(`/api/v1/secrets/${NAME}/entry`, "{}");
    expect(full.status).toBe(503);
    expect((await jsonOf(full))["messages"]).toEqual(["ERROR: 作业表已满，请稍后重试"]);
    expect(begins(started.report)).toEqual([]);
  });
});

describe("data.set 的投影（合同第二节）", () => {
  it("verified:true 放行、stdout 里多出来的键丢掉；verified:false 加 verify_error 两个都放行", async () => {
    started = await startApp();
    withStdout({ name: NAME, stored: true, backend: "file", verified: true, secret_value: "sk-never-show" });
    const ok = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(ok.job))).toEqual(["name", "stored", "backend", "verified"]);
    expect(setOf(ok.job)["verified"]).toBe(true);
    expect(JSON.stringify(ok.job)).not.toContain("sk-never-show");
    withStdout({ name: NAME, stored: true, backend: "file", verified: false, verify_error: "probe-reason" });
    const bad = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(bad.job))).toEqual(["name", "stored", "backend", "verified", "verify_error"]);
    expect(setOf(bad.job)["verified"]).toBe(false);
    expect(setOf(bad.job)["verify_error"]).toBe("probe-reason");
  });

  it("verified:null 加 verify_note 放行；键序固定且与 stdout 的次序无关（name、stored、backend、error、verified、verify_note、verify_error）", async () => {
    started = await startApp();
    withStdout({ name: NAME, stored: true, backend: "file", verified: null, verify_note: "decisions.api_key_env 是 OTHER_KEY，不是 " + NAME + "；没有探测" });
    const noted = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(noted.job))).toEqual(["name", "stored", "backend", "verified", "verify_note"]);
    expect(setOf(noted.job)["verified"]).toBeNull();
    expect(setOf(noted.job)["verify_note"]).toBe("decisions.api_key_env 是 OTHER_KEY，不是 " + NAME + "；没有探测");
    withStdout({ verify_error: "e", verified: false, backend: "file", name: NAME, stored: false, error: "timeout", verify_note: "n" });
    const shuffled = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(shuffled.job))).toEqual(["name", "stored", "backend", "error", "verified", "verify_note", "verify_error"]);
    expect(setOf(shuffled.job)).toEqual({ name: NAME, stored: false, backend: "file", error: "timeout", verified: false, verify_note: "n", verify_error: "e" });
  });

  it("长度与类型边界：500 个码元留下、501 个丢掉、空串丢掉、非字符串丢掉；长度按 UTF-16 码元计；verified 是字符串时丢掉这个键", async () => {
    started = await startApp();
    withStdout({ name: NAME, stored: true, backend: "file", verified: null, verify_note: "n".repeat(TEXT_MAX), verify_error: "e".repeat(TEXT_MAX + 1) });
    const bounded = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(bounded.job))).toEqual(["name", "stored", "backend", "verified", "verify_note"]);
    expect((setOf(bounded.job)["verify_note"] as string).length).toBe(TEXT_MAX);
    withStdout({ name: NAME, stored: true, backend: "file", verified: null, verify_note: "", verify_error: 5 });
    const empty = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(empty.job))).toEqual(["name", "stored", "backend", "verified"]);
    withStdout({ name: NAME, stored: true, backend: "file", verified: "true", verify_note: "n" });
    const typed = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(typed.job))).toEqual(["name", "stored", "backend", "verify_note"]);
    // 250 个emoji 是 250 个码点、500 个 UTF-16 码元（留下）；251 个是 502 个码元（丢掉）
    withStdout({ name: NAME, stored: true, backend: "file", verified: null, verify_note: "😀".repeat(TEXT_MAX / 2) });
    const wide = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(wide.job))).toEqual(["name", "stored", "backend", "verified", "verify_note"]);
    withStdout({ name: NAME, stored: true, backend: "file", verified: null, verify_note: "😀".repeat(TEXT_MAX / 2 + 1) });
    const wider = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(wider.job))).toEqual(["name", "stored", "backend", "verified"]);
  });

  it("非验证作业：stdout 里有三个验证键也一个不放行（与 {verify:true} 只差这三键）；两种作业的 argv 各是六项 / 七项", async () => {
    started = await startApp();
    withStdout({ name: NAME, stored: true, backend: "file", verified: true, verify_note: "n", verify_error: "e" });
    const plain = await entry("{}");
    expect(Object.keys(setOf(plain.job))).toEqual(["name", "stored", "backend"]);
    expect(setOf(plain.job)).toEqual({ name: NAME, stored: true, backend: "file" });
    expect(commandOf(plain.job)).toEqual(SIX);
    const verify = await entry(JSON.stringify({ verify: true }));
    expect(Object.keys(setOf(verify.job))).toEqual(["name", "stored", "backend", "verified", "verify_note", "verify_error"]);
    expect(commandOf(verify.job)).toEqual(SEVEN);
  });

  it("验证作业退出非 0：作业 failed/exit，set 仍按验证规则投影（stored false、error、verified:null），别的键不外泄", async () => {
    started = await startApp();
    process.env["FAKE_KERNEL_EXIT"] = "1";
    const out = await entry(JSON.stringify({ verify: true }));
    expect(out.status).toBe(201);
    expect(out.argv).toEqual(SEVEN);
    expect(out.job["state"]).toBe("failed");
    expect(out.job["reason"]).toBe("exit");
    expect(Object.keys(setOf(out.job))).toEqual(["name", "stored", "backend", "error", "verified"]);
    expect(setOf(out.job)["stored"]).toBe(false);
    expect(setOf(out.job)["verified"]).toBeNull();
  });
});
'''


# ---------------------------------------------------------------------------
# Vitest 探针二（录入流程）：请求体、verifyLine 的算法与「键只在带了 verify 且 succeeded 时出现」（合同第三节）
# ---------------------------------------------------------------------------

#: 探针二、三共用的合同文案占位
PROBE_FILL_WEB = {
    "@CHECK_LABEL@": _js(CHECK_LABEL),
    "@LINE_PASS@": _js(LINE_PASS),
    "@LINE_FAIL@": _js(LINE_FAIL),
    "@LINE_NONE@": _js(LINE_NONE),
    "@COLON@": _js(COLON),
}

VITEST_PROBE_ENTRY = r'''// T091 门禁探针二（录入流程）：runSecretEntry(name, signal?, verify?) —— 勾了才发 {verify:true}、不勾发 {}；
// verifyLine 的算法（读终态作业的 envelope.data.set）与五种文案；verifyLine 只在「带了 verify 且 succeeded」时出现。
// 照 t070 门禁探针二的假 LiveClient 写法（按路径回数据，计时用假计时器）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runSecretEntry, type SecretEntryOutcome } from '../src/pages/readonly2/secrets-entry';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);
const NAME = 'TEST_ENTRY_NAME';
const PASS = @LINE_PASS@;
const FAIL = @LINE_FAIL@ + @COLON@;
const FAIL_BARE = @LINE_FAIL@;
const NONE = @LINE_NONE@ + @COLON@;
const NONE_BARE = @LINE_NONE@;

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
/** 成功的信封：data 是 {set, check}（照服务的投影）。 */
function envelopeWith(set: unknown): Record<string, unknown> {
  return { ok: true, exit_code: 0, data: { set, check: null }, output: [], messages: [], command: [], elapsed_ms: 1 };
}
function jobOf(state: string, envelope: unknown, id = 'job-1'): unknown {
  return { id, kind: 'secret_entry', state, reason: null, created_ms: 1, started_ms: null, finished_ms: null, envelope };
}
function created(): Script {
  return { status: 201, body: { job: jobOf('queued', null), url: FAKE_URL } };
}
function reset(step: Scenario): void {
  scenario = step;
  calls.postRaw.length = 0;
  calls.getRaw.length = 0;
}
async function drain(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}
async function tick(): Promise<void> {
  await vi.advanceTimersByTimeAsync(1000);
}
/** 发一次录入：建作业 201 → 开窗 → 1000 毫秒后第一次查询就到给定的终态。 */
async function runWith(verify: boolean | undefined, state = 'succeeded', envelope: unknown = null): Promise<SecretEntryOutcome> {
  reset({ create: created(), polls: [{ status: 200, body: jobOf(state, envelope) }] });
  const pending = runSecretEntry(NAME, undefined, verify);
  await drain();
  await tick();
  return pending;
}
function twoKeys(outcome: SecretEntryOutcome, label: string): void {
  expect(Object.keys(outcome).sort(), label + '：outcome 只有 kind、message 两键').toEqual(['kind', 'message']);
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

describe('runSecretEntry：请求体', () => {
  it('勾了：建作业正文是 {verify:true}（路径与时限 30 秒照旧）→ 开窗 → 轮询；不勾：{}；verify:false 也是 {}', async () => {
    reset({ create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeWith({ verified: true })) }] });
    const pending = runSecretEntry(NAME, new AbortController().signal, true);
    await drain();
    expect(calls.postRaw).toEqual([{ path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: { verify: true }, timeout: 30 }]);
    expect(openFn.mock.calls).toEqual([[FAKE_URL, 'job-1']]);
    expect(calls.getRaw.length, '第一次查询在 1000 毫秒之后').toBe(0);
    await tick();
    expect(calls.getRaw[0].path).toBe('/api/v1/jobs/job-1');
    expect(calls.getRaw[0].timeout).toBe(15);
    expect(await pending).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: PASS });
    const plain = await runWith(undefined);
    expect(calls.postRaw[0].body, '不勾发零键的 {}').toEqual({});
    expect(Object.keys(calls.postRaw[0].body)).toEqual([]);
    expect(plain).toEqual({ kind: 'succeeded', message: '已保存' });
    const noVerify = await runWith(false);
    expect(calls.postRaw[0].body).toEqual({});
    expect(noVerify).toEqual({ kind: 'succeeded', message: '已保存' });
  });
});

describe('verifyLine 的算法（读终态作业的 envelope.data.set）', () => {
  it('verified 是 true → 验证通过（同一条里的 note / error 不改结论）', async () => {
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: true }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: PASS });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: true, verify_note: 'n', verify_error: 'e' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: PASS });
  });

  it('verified 是 false：有 verify_error 就「验证没过：」加原文，否则「验证没过」（空串、非字符串都算没有）', async () => {
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: false, verify_error: 'R1' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: FAIL + 'R1' });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: false }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: FAIL_BARE });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: false, verify_error: '' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: FAIL_BARE });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: false, verify_error: 7 }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: FAIL_BARE });
  });

  it('其余（null、键缺失、类型不对）：有 verify_note 就「没有验证：」加原文（不截断），否则「没有验证」', async () => {
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: null, verify_note: 'N1' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: NONE + 'N1' });
    const long = '长'.repeat(120);
    const noted = await runWith(true, 'succeeded', envelopeWith({ verified: null, verify_note: long }));
    expect(noted).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: NONE + long });
    expect((noted as { verifyLine?: string }).verifyLine?.length, '说明原文不截断').toBe(NONE.length + 120);
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: null }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: NONE_BARE });
    expect(await runWith(true, 'succeeded', envelopeWith({}))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: NONE_BARE });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: 'yes', verify_note: 'N2' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: NONE + 'N2' });
    expect(await runWith(true, 'succeeded', envelopeWith({ verified: 'yes' }))).toEqual({ kind: 'succeeded', message: '已保存', verifyLine: NONE_BARE });
  });

  it('data 或 set 不是对象（信封 null、data null、set null、set 是字符串）→ 拿不到合法的 verified：没有验证', async () => {
    const bare = { kind: 'succeeded', message: '已保存', verifyLine: NONE_BARE };
    expect(await runWith(true, 'succeeded', null)).toEqual(bare);
    expect(await runWith(true, 'succeeded', { ...envelopeWith({ verified: true }), data: null })).toEqual(bare);
    expect(await runWith(true, 'succeeded', envelopeWith(null))).toEqual(bare);
    expect(await runWith(true, 'succeeded', envelopeWith('text'))).toEqual(bare);
  });
});

describe('verifyLine 只在「带了 verify 且终态 succeeded」时出现', () => {
  it('没带 verify：哪怕 data.set 里 verified 是 true，outcome 仍只有两键', async () => {
    const plain = await runWith(undefined, 'succeeded', envelopeWith({ verified: true }));
    twoKeys(plain, '不勾');
    expect(plain).toEqual({ kind: 'succeeded', message: '已保存' });
    const noVerify = await runWith(false, 'succeeded', envelopeWith({ verified: true }));
    twoKeys(noVerify, 'verify:false');
    expect(noVerify).toEqual({ kind: 'succeeded', message: '已保存' });
  });

  it('带了 verify 但作业失败 / 取消 / 超时：outcome 只有两键', async () => {
    const failed = await runWith(true, 'failed', { ...envelopeWith({ verified: true }), ok: false, messages: ['失败原因'] });
    twoKeys(failed, 'failed');
    expect(failed).toEqual({ kind: 'failed', message: '失败原因' });
    const cancelled = await runWith(true, 'cancelled', envelopeWith({ verified: true }));
    twoKeys(cancelled, 'cancelled');
    expect(cancelled).toEqual({ kind: 'cancelled', message: '已取消' });
    const timedOut = await runWith(true, 'timed_out', { ...envelopeWith({ verified: true }), ok: false, messages: ['等太久了'] });
    twoKeys(timedOut, 'timed_out');
    expect(timedOut).toEqual({ kind: 'timed_out', message: '等太久了' });
  });

  it('带了 verify 但没走到终态（非 201、开窗失败、查询非 200）：outcome 只有两键', async () => {
    reset({ create: { status: 400, body: envelopeOf(['ERROR: 名字不合法']) } });
    const rejected = await runSecretEntry(NAME, undefined, true);
    twoKeys(rejected, '非 201');
    expect(rejected).toEqual({ kind: 'error', message: 'ERROR: 名字不合法' });
    reset({ create: created(), cancel: { status: 200, body: {} } });
    openFn = installWindow(async () => ({ ok: false, reason: 'busy' }));
    const busy = await runSecretEntry(NAME, undefined, true);
    twoKeys(busy, '开窗失败');
    expect(busy).toEqual({ kind: 'error', message: '没能打开凭据窗口：已经开着另一个凭据窗口' });
    openFn = installWindow(async () => ({ ok: true })); // 换回成功宿主：上一个子场景装的 busy 宿主不带进「查询非 200」
    reset({ create: created(), polls: [{ status: 404, body: envelopeOf(['ERROR: 没有这个作业']) }] });
    const lostPending = runSecretEntry(NAME, undefined, true);
    await drain();
    await tick();
    const lost = await lostPending;
    twoKeys(lost, '查询非 200');
    expect(lost).toEqual({ kind: 'error', message: 'ERROR: 没有这个作业' });
  });
});
'''


# ---------------------------------------------------------------------------
# Vitest 探针三（凭据视图）：复选框、复位与禁用、结果行（合同第四节）
# ---------------------------------------------------------------------------

VITEST_PROBE_VIEW = r'''// T091 门禁探针三（凭据视图）：复选框只在能录入时渲染、缺省不勾、文字逐字、位置（表格之后、说明条之前，
// 裹在不带 class 的 div 里、不在 section 里）；勾了才发 {verify:true}、开始一次录入就复位、录入中禁用；
// 结果行（div，不加 class / role / 内联 style）只在勾了且成功时出现，五种文案。
// 照 t070 门禁探针三的假 LiveClient + 假宿主写法。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { SecretsView } from '../src/pages/readonly2/secrets-SecretsView';
import { setLiveClientForTests, type LiveClient } from '../src/live/mode';
import type { SecretsData } from '../src/api';

const FAKE_URL = 'http://127.0.0.1:1/' + 'a'.repeat(32);
const LABEL = @CHECK_LABEL@;
const PASS = @LINE_PASS@;
const FAIL = @LINE_FAIL@ + @COLON@;
const FAIL_BARE = @LINE_FAIL@;
const NONE = @LINE_NONE@ + @COLON@;
const NONE_BARE = @LINE_NONE@;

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
function envelopeWith(set: unknown): Record<string, unknown> {
  return { ok: true, exit_code: 0, data: { set, check: null }, output: [], messages: [], command: [], elapsed_ms: 1 };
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
  const spans = Array.from(cell.children).filter((c) => c.tagName === 'SPAN' && !c.querySelector('button')) as HTMLElement[];
  const hit = spans.filter((s) => (s.textContent || '').length > 0);
  expect(hit.length, name + ' 的结果短句至多一条').toBeLessThanOrEqual(1);
  return hit[0] || null;
}
function textOf(el: Element | null): string {
  return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}
/** 本片的复选框（role=checkbox）：页面上恰一个。 */
function checkbox(): HTMLElement {
  const all = Array.from(document.querySelectorAll('[role="checkbox"]')) as HTMLElement[];
  expect(all.length, '页面上恰一个 role=checkbox').toBe(1);
  return all[0];
}
function noCheckbox(label: string): void {
  const withLabel = Array.from(document.querySelectorAll('[role="checkbox"]')).filter((el) => (el.textContent || '').indexOf(LABEL) >= 0);
  expect(withLabel.length, label + '：没有这个复选框').toBe(0);
  expect(document.body.textContent?.indexOf(LABEL) ?? -1, label + '：文字也不出现').toBeLessThan(0);
}
/** 本片的验证结果行：操作格里按钮之后的 div（不加 class / role / 内联 style）。 */
function verifyLineIn(name: string): HTMLElement | null {
  const cell = actionOf(name);
  const divs = Array.from(cell.children).filter((c) => c.tagName === 'DIV' && !c.querySelector('button')) as HTMLElement[];
  const hit = divs.filter((d) => (d.textContent || '').length > 0);
  expect(hit.length, name + ' 的验证结果行至多一条').toBeLessThanOrEqual(1);
  return hit[0] || null;
}
/** 勾上复选框再点某一行的 [录入…]。 */
function startVerified(name: string): void {
  fireEvent.click(checkbox());
  expect(checkbox().getAttribute('aria-checked'), '点一下勾上').toBe('true');
  fireEvent.click(btnOf(name));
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

describe('凭据视图：复选框在不在、缺省、位置', () => {
  it('真实模式 + 宿主：复选框在，缺省不勾、可用、可聚焦，文字逐字（也是无障碍名称）；表格之后、说明条之前；裹在不带 class 的 div 里、不在 section 里', () => {
    mount();
    const box = checkbox();
    expect(box.getAttribute('aria-checked')).toBe('false');
    expect(box.getAttribute('aria-disabled')).not.toBe('true');
    expect(box.getAttribute('tabindex')).toBe('0');
    expect(textOf(box)).toBe(LABEL);
    const wrap = box.parentElement as HTMLElement;
    expect(wrap.tagName, '复选框裹在一个 div 里').toBe('DIV');
    expect(wrap.getAttribute('class'), '裹复选框的 div 不带 class').toBeNull();
    expect(box.closest('section'), '不新加 section').toBeNull();
    const root = document.querySelector('[data-page="secrets"]') as HTMLElement;
    const table = root.querySelector('table') as HTMLElement;
    const note = root.querySelector('.r2-note') as HTMLElement;
    expect(table).not.toBeNull();
    expect(note).not.toBeNull();
    expect(table.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_FOLLOWING, '复选框在表格之后').toBeTruthy();
    expect(note.compareDocumentPosition(wrap) & Node.DOCUMENT_POSITION_PRECEDING, '复选框在说明条之前').toBeTruthy();
  });

  it('夹具模式 / 真实模式但没有宿主：没有这个复选框（界面与今天相同）', () => {
    setLiveClientForTests(undefined);
    const first = mount();
    noCheckbox('夹具模式');
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(true);
    first.unmount();
    setLiveClientForTests(fakeClient as unknown as LiveClient);
    delete (window as any).themisHost;
    mount();
    noCheckbox('没有宿主');
    expect(btnOf('TEST_ENTRY_NAME').disabled).toBe(true);
  });
});

describe('凭据视图：勾选、复位、禁用与结果行', () => {
  it('勾了再点录入：请求体 {verify:true}；当场复位成不勾、录入中禁用（再点也不变、不多发请求）；成功后「已保存」之后多一行 div（验证通过），不加 class / role / 内联 style；之后复选框恢复可用且仍不勾', async () => {
    scenario = {
      create: created(),
      polls: [{ status: 200, body: jobOf('running', envelopeWith({ verified: true })) }, { status: 200, body: jobOf('succeeded', envelopeWith({ verified: true })) }],
    };
    mount();
    startVerified('TEST_ENTRY_NAME');
    expect(calls.postRaw).toEqual([{ path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: { verify: true }, timeout: 30 }]);
    await settle();
    const box = checkbox();
    expect(box.getAttribute('aria-checked'), '开始一次录入就复位').toBe('false');
    expect(box.getAttribute('aria-disabled'), '录入中禁用').toBe('true');
    expect(box.getAttribute('tabindex'), '禁用时不可聚焦').toBeNull();
    fireEvent.click(box);
    expect(checkbox().getAttribute('aria-checked'), '禁用时点了也不变').toBe('false');
    expect(verifyLineIn('TEST_ENTRY_NAME'), '终态之前没有验证结果行').toBeNull();
    await tick(1000);
    expect(verifyLineIn('TEST_ENTRY_NAME'), '没到终态不显示').toBeNull();
    await tick(1000);
    const span = resultIn('TEST_ENTRY_NAME') as HTMLElement;
    expect(textOf(span)).toBe('已保存');
    const line = verifyLineIn('TEST_ENTRY_NAME') as HTMLElement;
    expect(textOf(line)).toBe(PASS);
    expect(line.tagName).toBe('DIV');
    expect(line.getAttribute('class'), '验证结果行不加 class').toBeNull();
    expect(line.getAttribute('role'), '验证结果行不写 role').toBeNull();
    expect(line.getAttribute('style'), '验证结果行不用内联 style').toBeNull();
    expect(span.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING, '验证结果行在「已保存」之后').toBeTruthy();
    expect(calls.postRaw.length, '只发了那一次建作业').toBe(1);
    expect(checkbox().getAttribute('aria-disabled'), '终态后恢复可用').not.toBe('true');
    expect(checkbox().getAttribute('aria-checked')).toBe('false');
    expect(reload.mock.calls.length, '终态后重取一次清单').toBe(1);
    expect(verifyLineIn('OTHER_ENTRY_NAME')).toBeNull();
  });

  it('不勾：请求体 {}；作业成功后没有验证结果行（哪怕 data.set 里 verified 是 true）', async () => {
    scenario = { create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeWith({ verified: true })) }] };
    mount();
    expect(checkbox().getAttribute('aria-checked')).toBe('false');
    fireEvent.click(btnOf('TEST_ENTRY_NAME'));
    await settle();
    expect(calls.postRaw).toEqual([{ path: '/api/v1/secrets/TEST_ENTRY_NAME/entry', body: {}, timeout: 30 }]);
    await tick(1000);
    expect(textOf(resultIn('TEST_ENTRY_NAME'))).toBe('已保存');
    expect(verifyLineIn('TEST_ENTRY_NAME')).toBeNull();
  });

  it('勾了但作业失败 / 取消：没有验证结果行', async () => {
    const cases: Array<[string, unknown]> = [['failed', envelopeWith({ verified: true })], ['cancelled', null]];
    for (const [state, envelope] of cases) {
      calls.postRaw.length = 0;
      scenario = { create: created(), polls: [{ status: 200, body: jobOf(state, envelope) }] };
      const out = mount();
      startVerified('TEST_ENTRY_NAME');
      await settle();
      expect(calls.postRaw[0].body, state).toEqual({ verify: true });
      await tick(1000);
      expect(resultIn('TEST_ENTRY_NAME'), state + ' 的结果短句还在').not.toBeNull();
      expect(verifyLineIn('TEST_ENTRY_NAME'), state).toBeNull();
      out.unmount();
    }
  });

  it('勾了、作业成功：结果行按 data.set 给五种文案，长说明不截断', async () => {
    const long = '长'.repeat(120);
    const rows: Array<[string, unknown, string]> = [
      ['verified 是 true', { verified: true }, PASS],
      ['verified 是 false 带 verify_error', { verified: false, verify_error: 'R1' }, FAIL + 'R1'],
      ['verified 是 false 没有 verify_error', { verified: false }, FAIL_BARE],
      ['verified 是 null 带 verify_note', { verified: null, verify_note: 'N1' }, NONE + 'N1'],
      ['没有 verified', {}, NONE_BARE],
      ['长说明不截断', { verified: null, verify_note: long }, NONE + long],
    ];
    for (const [label, set, want] of rows) {
      calls.postRaw.length = 0;
      scenario = { create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeWith(set)) }] };
      const out = mount();
      startVerified('TEST_ENTRY_NAME');
      await settle();
      expect(calls.postRaw[0].body, label).toEqual({ verify: true });
      await tick(1000);
      expect(textOf(verifyLineIn('TEST_ENTRY_NAME')), label).toBe(want);
      out.unmount();
    }
  });

  it('勾了不点录入：卸载再挂载仍是缺省不勾；换一行录入时不勾就发 {}', async () => {
    scenario = { create: created(), polls: [{ status: 200, body: jobOf('succeeded', envelopeWith({ verified: true })) }] };
    const first = mount();
    fireEvent.click(checkbox());
    expect(checkbox().getAttribute('aria-checked')).toBe('true');
    first.unmount();
    mount();
    expect(checkbox().getAttribute('aria-checked'), '重新挂载是缺省不勾').toBe('false');
    fireEvent.click(btnOf('OTHER_ENTRY_NAME'));
    await settle();
    expect(calls.postRaw[0].body).toEqual({});
    await tick(1000);
    expect(verifyLineIn('OTHER_ENTRY_NAME')).toBeNull();
  });
});
'''


# ---------------------------------------------------------------------------
# 会话级夹具：Vitest 探针（照 t070 / t086 门禁的写法；候选里还没有本片的标记时不调 npm、不起 vitest）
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
    (SERVICE_REL, VERIFY_ARGV_NAME),
    (ENTRY_REL, OUTCOME_FIELD),
    (VIEW_REL, "Checkbox"),
)


def t091_marker_present():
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

#: 探针 key → （探针源码的名字，合同文案占位的替换表，落地文件名的后缀，落在哪一套工具链里）
PROBES = {
    "service": ("VITEST_PROBE_SERVICE", PROBE_FILL_SERVICE, ".test.ts", "ts"),
    "entry": ("VITEST_PROBE_ENTRY", PROBE_FILL_WEB, ".test.ts", "web"),
    "view": ("VITEST_PROBE_VIEW", PROBE_FILL_WEB, ".test.tsx", "web"),
}


def probe_source(key):
    """探针源码（合同文案占位已换成 JSON 字面量）。"""
    source_name, fill, _, _ = PROBES[key]
    source = globals()[source_name]
    for mark, value in fill.items():
        source = source.replace(mark, value)
    assert not re.search(r"@[A-Z_]+@", source), f"探针 {key} 里还有没替换的占位"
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


def _run_service_probe(pipe, node, env, deadline):
    """服务探针落在 ts/packages/ui/test/ 下（合 ts 的 vitest include），cwd 是 ts；依赖不齐就不跑（装依赖是合同 S01 的事）。"""
    vitest = TS / "node_modules" / "vitest" / "vitest.mjs"
    if not vitest.is_file():
        pipe.skipped["service"] = "ts/node_modules/vitest/vitest.mjs 不在：先在 ts 下跑 bun install --frozen-lockfile（合同 S01）"
        return
    name = f"t091-gate-probe-{uuid.uuid4().hex[:12]}.test.ts"
    path = TS / "packages" / "ui" / "test" / name
    _write_and_run(pipe, "service", [node, str(vitest), "run", f"packages/ui/test/{name}", "--maxWorkers=1", "--minWorkers=1"],
                   TS, env, deadline, path)


def _run_web_probes(pipe, node, env, deadline):
    """两份前端探针落在 desktop/web/gate-probe/ 下（合 vite.config.ts 的 test.include），cwd 是 desktop/web；
    依赖不在才跑 npm ci（含 --offline 兑底）。"""
    npm = shutil.which("npm")
    if npm is None:
        for key in ("entry", "view"):
            pipe.skipped[key] = "PATH 上找不到 npm"
        return
    if (WEB / "node_modules" / "vitest").is_dir():
        pipe.steps["npm ci"] = Step("npm ci", [], 0, False, "node_modules 已在，未重装依赖", 0.0)
    else:
        for label, argv in (("npm ci", [npm, "ci"]), ("npm ci --offline", [npm, "ci", "--offline"])):
            remaining = deadline - time.monotonic()
            if remaining <= 5:
                pipe.skipped["entry"] = pipe.skipped["view"] = f"整体预算 {PIPELINE_BUDGET}s 已用完，{label} 未运行"
                return
            code, timed_out, out, seconds = run_capture(argv, WEB, min(STEP_CAPS[label], remaining), env)
            pipe.steps[label] = Step(label, argv, code, timed_out, out, seconds)
            if code == 0:
                break
    if not any(pipe.steps.get(k) is not None and pipe.steps[k].code == 0 for k in ("npm ci", "npm ci --offline")):
        for key in ("entry", "view"):
            pipe.skipped[key] = "npm ci（含 --offline 兜底）失败，探针未运行"
        return
    probe_dir = WEB / "gate-probe"
    for key in ("entry", "view"):
        suffix = PROBES[key][2]
        name = f"probe-{uuid.uuid4().hex[:12]}-t091-{key}{suffix}"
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
    present, marks = t091_marker_present()
    if not present:
        missing = [rel for rel, ok in marks.items() if not ok]
        pipe.reason = ("候选里还没有 T091 的标记（" + "、".join(missing) + "），没有东西可测，未调 npm、未起 vitest；"
                       "候选把 secretentry.ts 的 SECRET_ENTRY_VERIFY_ARGV、secrets-entry.ts 的 verifyLine 与视图的 Checkbox "
                       "都放进去之后，流水线才会运行服务探针与两份前端探针")
        return pipe
    node = shutil.which("node")
    if node is None:
        pipe.reason = "PATH 上找不到 node（vitest 用 node 起）"
        return pipe
    pipe.ran = True
    env = _make_env()
    deadline = time.monotonic() + PIPELINE_BUDGET
    pipe.status_before = git_status_set()
    pipe.watched_before = {name: file_digest(WEB / name) for name in WATCHED}
    try:
        _run_service_probe(pipe, node, env, deadline)
        _run_web_probes(pipe, node, env, deadline)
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
    """Q1 / V01、V03 的机械判据：依赖在位（不在就 npm ci，含 --offline 兜底）之后三份探针都跑了；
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


def test_d01_service_probe(pipeline):
    """D01–D04 / 合同第一、二节：服务探针——两个 argv 登记表与长度上限常量；{} 与 {verify:false} 等价（六项）；
    {verify:true} 七项末尾 --verify；verify 不是布尔 → 400「verify 必须是布尔值」且不起子进程不建作业；未知键照旧 400；
    校验次序（不是对象 → 未知键 → verify 的类型 → 凭据名 → 执行器收不了 / 作业表满）；验证作业的 data.set 多放行三个键
    （类型与长度边界、键序与 stdout 次序无关、多出来的键丢掉）；非验证作业一个都不放行。"""
    assert_probe_ok(pipeline, "service")


def test_d02_entry_probe(pipeline):
    """D06 / 合同第三节：流程探针——勾了请求体是 {verify:true}、不勾是 {}、verify:false 也是 {}；verifyLine 的算法
    （验证通过 / 验证没过：原文 / 验证没过 / 没有验证：原文 / 没有验证，不截断，data 或 set 不是对象按没有验证）；
    verifyLine 只在带了 verify 且 succeeded 时出现（其余情形 outcome 只有两键）。"""
    assert_probe_ok(pipeline, "entry")


def test_d03_view_probe(pipeline):
    """D05、D06 / 合同第四节：视图探针——复选框只在能录入时渲染、缺省不勾、文字逐字、表格之后说明条之前、不带 class 的 div、
    不在 section 里；勾了才发 {verify:true}、开始一次录入就复位、录入中禁用；结果行是「已保存」之后的 div（不加 class / role /
    内联 style），五种文案逐字；没勾或作业没成功不显示；卸载再挂载仍是缺省不勾。"""
    assert_probe_ok(pipeline, "view")

